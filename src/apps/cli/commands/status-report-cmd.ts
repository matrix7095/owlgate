import { execFileSync } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import type { CliOutput } from "../../../contracts/index.js";
import { computePolicyFileHash, loadPolicy, parsePolicyOverlayFile, resolveEffectiveRepoPolicyPath, resolveGlobalPolicyPath } from "../../../adapters/fs/policy.js";
import { formatRubricCatalogViews, loadRubricCatalog } from "../../../adapters/fs/rubrics.js";
import { computeRoundsDurationMs, LocalTranscriptTokenResolver } from "../../../adapters/fs/session-tokens.js";
import {
  getMergeBase, parseRepoSlugFromUrl, readRegisteredLinkedWorktreePaths, resolveDefaultBranchAndTarget,
  resolveEffectivePrimaryRoot, resolveOriginUrl, resolvePrimaryRepoName, resolvePrimaryRepoRoot, resolveRepoRoot,
} from "../../../adapters/git/index.js";
import { extractOracleSummary, extractReviewerSummary, parseRoundResultJson } from "../../../kernel/case-summary.js";
import type { CaseRecord, RoundRecord } from "../../../ports/store.js";
import { buildWorktreePipelines, compactWorktreePipelines, type PipelineCaseInput, type WorktreeDiffSummaryView } from "../../shared/pipeline-view.js";
import {
  buildProjectQualityReportViews, canonicalProjectPathKey, computeReviewerQualitySummary,
  isVerifiedRepoSlug, matchesReportProjectScope, type ReportProjectScope,
} from "../../shared/project-report.js";
import { actionList, summarizeActivity } from "./report-activity.js";
import { isRenamedWorktreeLineage } from "../../shared/clean-sync.js";
import { syncAndResolveDelegationSync } from "../../shared/delegation-state.js";
import { boolFlag, errorOutput, okOutput, stringFlag, type ParsedArgs } from "../args.js";
import { defaultV1DbPath, SqliteV1Store } from "../../../adapters/sqlite/store.js";
import type { CliRuntimeContext } from "../context.js";
import { hasReconcilableWorktreeBadgeLeases, loadWorktreeBadgeConfig, reconcileWorktreeBadges } from "../worktree-badge-service.js";
import { countFileLines, parseNumstatZ, resolveOrcaPort, withV1Store } from "./review-helpers.js";

const isSameFamily = (reason: string | null | undefined) => Boolean(reason && /same[- ]family/i.test(reason));
const runGitQuiet = (cwd: string, args: readonly string[]): string | null => {
  try { return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 2_000, maxBuffer: 8 * 1024 * 1024 }); }
  catch { return null; }
};

function collectWorktreeDiffSummarySync(worktreePath: string | null): WorktreeDiffSummaryView | null {
  if (!worktreePath || !existsSync(join(worktreePath, ".git"))) return null;
  const porcelain = runGitQuiet(worktreePath, ["status", "--porcelain"]);
  if (porcelain === null) return null;
  const sum = (xs: Iterable<{ added: number; deleted: number }>) => { let added = 0, deleted = 0; for (const v of xs) { added += v.added; deleted += v.deleted; } return { added, deleted }; };
  if (porcelain.trim().length > 0) {
    const byPath = new Map<string, { added: number; deleted: number }>();
    const hasHead = runGitQuiet(worktreePath, ["rev-parse", "--verify", "--quiet", "HEAD"]) !== null;
    const diff = runGitQuiet(worktreePath, ["diff", "-z", "--numstat", hasHead ? "HEAD" : "--cached"]);
    const other = runGitQuiet(worktreePath, ["ls-files", "-z", "--others", "--exclude-standard"]);
    if (diff === null || other === null) return null;
    for (const s of parseNumstatZ(diff)) {
      const prev = byPath.get(s.path);
      byPath.set(s.path, { added: (prev?.added ?? 0) + s.added, deleted: (prev?.deleted ?? 0) + s.deleted });
    }
    for (const rel of other.split("\0").filter(Boolean)) {
      if (!byPath.has(rel)) byPath.set(rel, { added: countFileLines(join(worktreePath, rel)), deleted: 0 });
    }
    return { worktreePath, scope: "working", files: byPath.size, ...sum(byPath.values()) };
  }
  const target = resolveDefaultBranchAndTarget(worktreePath);
  if (target.fallback) return null;
  let baseSha: string;
  const branchRef = target.targetRef === target.defaultBranch
    ? `refs/heads/${target.defaultBranch}` : `refs/remotes/${target.targetRef}`;
  try { baseSha = getMergeBase(worktreePath, branchRef); } catch { return null; }
  const diff = runGitQuiet(worktreePath, ["diff", "-z", "--numstat", baseSha, "HEAD"]);
  if (diff === null) return null;
  const stats = parseNumstatZ(diff);
  return stats.length === 0 ? { worktreePath, scope: "clean", files: 0, added: 0, deleted: 0 } : { worktreePath, scope: "branch", files: stats.length, ...sum(stats) };
}

function oracleConclusion(c: CaseRecord, last: RoundRecord | null): string {
  const p = parseRoundResultJson(last?.result);
  if (p?.["result"] === "DECIDE" && typeof p["option_id"] === "string" && p["option_id"]) return `DECIDE ${p["option_id"]}`;
  return typeof p?.["result"] === "string" && p["result"] ? p["result"] : c.status.toUpperCase();
}

function buildGlobalPolicyPayload(globalPath: string, targetRoot: string | null): Record<string, unknown> {
  const repoHash = computePolicyFileHash(targetRoot ? resolveEffectiveRepoPolicyPath(targetRoot) : null), base = { scope: "global", path: globalPath };
  if (!existsSync(globalPath)) return { ok: true, ...base, exists: false, hash: null, hashes: { global: null, repo: repoHash }, layer: {} };
  const p = parsePolicyOverlayFile(globalPath, "global");
  return p.ok
    ? { ok: true, ...base, exists: true, hash: p.sha256, hashes: { global: p.sha256, repo: repoHash }, layer: p.overlay }
    : { ok: false, ...base, exists: true, hashes: { global: computePolicyFileHash(globalPath), repo: repoHash }, error: p.err.error };
}

export function handleV1Status(
  args: ParsedArgs, ctx: CliRuntimeContext, cliVersion?: string,
): { readonly exitCode: number; readonly output: CliOutput; readonly plainText?: string } {
  return withV1Store(ctx, (store) => {
    const includeAll = boolFlag(args.flags, "all"), includePolicy = boolFlag(args.flags, "include-policy"), compact = boolFlag(args.flags, "compact");
    const pathArg = stringFlag(args.flags, "repo-root");
    const requestedRepoRoot = pathArg?.trim() ? resolve(ctx.cwd, pathArg) : undefined;
    const warnings: string[] = [];
    if (args.flags.has("repo-root") && !requestedRepoRoot?.trim()) {
      return errorOutput("status", "INVALID_REPO_ROOT", "Expected a path after --repo-root.", 2);
    }
    let resolvedRepoRoot: string | null = null, repoFilter: string | null = null, verifiedOriginRepo: string | null = null;
    try {
      if (requestedRepoRoot && !statSync(requestedRepoRoot).isDirectory()) throw new Error("Expected a directory");
      resolvedRepoRoot = resolveRepoRoot(requestedRepoRoot ?? ctx.cwd);
      const originUrl = resolveOriginUrl(resolvedRepoRoot);
      const slug = parseRepoSlugFromUrl(originUrl, resolvePrimaryRepoName(resolvedRepoRoot));
      if (!includeAll) repoFilter = slug;
      if (originUrl && /^[^/\s]+\/[^/\s]+$/.test(slug) && !/^local\//i.test(slug)) {
        verifiedOriginRepo = slug;
      }
    } catch {
      resolvedRepoRoot = null; repoFilter = null; verifiedOriginRepo = null;
      if (requestedRepoRoot) {
        const msg = `Cannot resolve repository at "${requestedRepoRoot}".`;
        if (!includeAll) return errorOutput("status", "INVALID_REPO_ROOT", msg, 2);
        warnings.push(msg + " Showing all repositories without a selected repository.");
      }
    }

    const history = store.readStatusHistory(repoFilter);
    const tokenResolver = new LocalTranscriptTokenResolver(ctx.env?.["HOME"] || ctx.env?.["USERPROFILE"] || undefined);
    const arbReviewIds = new Set(history.filter(({ c }) => c.role === "oracle" && c.kind === "arbitrate" && c.planPath).map(({ c }) => c.planPath!));
    const linkedPrimaryCache = new Map<string, string | null>();
    const cachedLinkedPrimary = (wt: string): string | null => {
      const k = canonicalProjectPathKey(wt);
      if (!linkedPrimaryCache.has(k)) linkedPrimaryCache.set(k, resolvePrimaryRepoRoot(wt));
      return linkedPrimaryCache.get(k) ?? null;
    };
    const pipelineInputs: PipelineCaseInput[] = [], reviewers: Array<Record<string, unknown>> = [], oracles: Array<Record<string, unknown>> = [];

    for (const { c, rounds, findings } of history) {
      const last = rounds.at(-1) ?? null;
      const isSkippedRev = c.role === "reviewer" && c.status === "skipped";
      const durationMs = isSkippedRev ? null : computeRoundsDurationMs(rounds, { running: c.status === "running" });
      const tok = isSkippedRev
        ? { caseTokens: null, roundTokens: rounds.map(() => null), roundSessionIds: rounds.map(() => null) }
        : tokenResolver.resolveCaseRoundTranscripts(c.worktreePath, rounds);
      const resolvedLastSessionId = tok.roundSessionIds.at(-1) ?? last?.sessionId ?? null;
      pipelineInputs.push({
        caseRecord: c, rounds, findings, caseTokens: tok.caseTokens, roundTokens: tok.roundTokens,
        sessionAliveByRound: rounds.map((r, i) => i === rounds.length - 1 && c.status === "running" && !r.endedAt),
        matchedSessionIdByRound: tok.roundSessionIds,
        repoRoot: cachedLinkedPrimary(c.worktreePath),
      });
      const common = {
        caseId: c.caseId, repo: c.repo, branch: c.branch, worktreePath: c.worktreePath, status: c.status,
        agent: last?.agent ?? null, model: last?.agent && last?.model ? `${last.agent}/${last.model}` : null,
        sameFamily: isSameFamily(last?.reason), sessionId: resolvedLastSessionId, terminalHandle: last?.terminalHandle ?? null,
        startedAt: last?.startedAt ?? c.createdAt, endedAt: last?.endedAt ?? null, durationMs, totalTokens: tok.caseTokens, updatedAt: c.updatedAt,
      };
      if (c.role === "reviewer") {
        reviewers.push({
          ...common, round: c.round, arbitrated: arbReviewIds.has(c.caseId), lastReviewedSha: c.lastReviewedSha,
          userSkipped: isSkippedRev && (last?.reason ?? "").startsWith("User skipped"),
          openFindings: findings.filter((f) => f.status === "open" || f.status === "upheld").length,
          summary: extractReviewerSummary(last), reason: last?.reason?.trim() || null,
        });
      } else {
        const title = c.kind === "plan" && c.planPath ? basename(c.planPath) : c.kind === "arbitrate" && c.planPath ? `Arbitrate ${c.planPath}` : last?.reason || c.caseId;
        oracles.push({ ...common, kind: c.kind, title, conclusion: oracleConclusion(c, last), planPath: c.planPath, round: c.round, summary: extractOracleSummary(last, findings) });
      }
    }

    const targetRootForPolicy = resolvedRepoRoot ?? (!requestedRepoRoot ? (history[0]?.c.worktreePath ?? null) : null);
    const loadedForDelegation = targetRootForPolicy
      ? loadPolicy(targetRootForPolicy, ctx.env ? { env: ctx.env } : undefined)
      : loadPolicy(ctx.cwd, { ...(ctx.env ? { env: ctx.env } : {}), repoPolicyOverride: null });
    const delegation = syncAndResolveDelegationSync({
      store,
      policy: loadedForDelegation.ok ? loadedForDelegation.policy : null,
      repo: repoFilter,
      ...(ctx.env ? { env: ctx.env } : {}),
    });
    const presence = delegation.presence, paused = store.getSetting("paused") === "1";
    const worktreeBadge = loadWorktreeBadgeConfig(store);
    let policyPayload: Record<string, unknown> | undefined, globalPolicyPayload: Record<string, unknown> | undefined;
    let rubricsCatalogPayload: readonly Record<string, unknown>[] | undefined;
    let rubricsWarningsPayload: readonly string[] | undefined;
    if (includePolicy) {
      policyPayload = loadedForDelegation.ok
        ? { ok: true, source: loadedForDelegation.source, path: loadedForDelegation.path, layers: loadedForDelegation.layers, fieldSources: loadedForDelegation.fieldSources, hashes: loadedForDelegation.hashes, ...(loadedForDelegation.warnings.length ? { warnings: loadedForDelegation.warnings } : {}), policy: loadedForDelegation.policy }
        : { ok: false, source: loadedForDelegation.source, path: loadedForDelegation.path, error: loadedForDelegation.error };
      const gp = resolveGlobalPolicyPath(ctx.env);
      if (gp) globalPolicyPayload = buildGlobalPolicyPayload(gp, targetRootForPolicy);
      const cat = loadRubricCatalog({ repoRoot: targetRootForPolicy, repoMode: targetRootForPolicy ? "worktree" : "none", ...(ctx.env ? { env: ctx.env } : {}) });
      rubricsCatalogPayload = formatRubricCatalogViews(cat.docs);
      if (cat.warnings.length > 0) rubricsWarningsPayload = cat.warnings;
    }

    const lines = [
      `OwlGate status (${repoFilter ?? "all repos"}) | presence=${presence} (${delegation.route}) | paused=${paused}`, "", `Reviewer (${reviewers.length}):`,
      ...(reviewers.length ? reviewers.map((r) => `  - ${(r["branch"] as string | null) ?? "-"} [${r["status"]}${r["sameFamily"] ? ", same-family" : ""}] r${r["round"]} ${(r["model"] as string | null) ?? "-"} (${r["caseId"]})`) : ["  (none)"]),
      "", `Oracle (${oracles.length}):`,
      ...(oracles.length ? oracles.map((o) => `  - [${o["kind"]}] ${(o["planPath"] as string | null) ?? (o["branch"] as string | null) ?? o["caseId"]} -> ${o["status"]} ${(o["model"] as string | null) ?? "-"} (${o["caseId"]})`) : ["  (none)"]),
    ];
    const worktreeDiff = collectWorktreeDiffSummarySync(resolvedRepoRoot);
    if (resolvedRepoRoot && !worktreeDiff) warnings.push("Cannot compute worktree changes. Check Git and the default branch.");
    for (const warning of warnings) lines.push(`Warning: ${warning}`);
    const rawPipelines = buildWorktreePipelines(pipelineInputs);
    const pipelines = compact ? compactWorktreePipelines(rawPipelines, { activeRepoRoot: resolvedRepoRoot }) : rawPipelines;
    const effectivePrimaryCache = new Map<string, string | null>();
    const cachedEffectivePrimary = (wt: string): string | null => {
      const k = canonicalProjectPathKey(wt);
      if (!effectivePrimaryCache.has(k)) effectivePrimaryCache.set(k, resolveEffectivePrimaryRoot(wt));
      return effectivePrimaryCache.get(k) ?? null;
    };
    const since30d = new Date(Date.now() - 30 * 86_400_000).toISOString();
    const entries30d = store.readReviewerCasesHistory({ sinceIso: since30d });
    const livePrimarySet = new Set<string>();
    if (resolvedRepoRoot) {
      const p = cachedEffectivePrimary(resolvedRepoRoot);
      if (p) livePrimarySet.add(p);
    }
    for (const { c } of entries30d) {
      const p = cachedEffectivePrimary(c.worktreePath);
      if (p) livePrimarySet.add(p);
    }
    const registeredPrimaryByWorktreeKey = new Map<string, string>();
    for (const prim of livePrimarySet) {
      for (const linked of readRegisteredLinkedWorktreePaths(prim)) {
        const lk = canonicalProjectPathKey(linked);
        if (lk && !registeredPrimaryByWorktreeKey.has(lk)) registeredPrimaryByWorktreeKey.set(lk, prim);
      }
    }
    const allProjectReports = buildProjectQualityReportViews(entries30d, {
      windowDays: 30,
      resolveEffectivePrimary: cachedEffectivePrimary,
      registeredPrimaryByWorktreeKey,
    });
    const statusPrimaryRoot = resolvedRepoRoot ? (cachedEffectivePrimary(resolvedRepoRoot) ?? resolvedRepoRoot) : null;
    const statusScope: ReportProjectScope | null = !includeAll && repoFilter && resolvedRepoRoot && statusPrimaryRoot
      ? {
          repo: repoFilter,
          verifiedOrigin: Boolean(verifiedOriginRepo),
          repoRoot: canonicalProjectPathKey(resolvedRepoRoot),
          primaryRoot: canonicalProjectPathKey(statusPrimaryRoot),
          registeredWorktreeKeys: new Set(readRegisteredLinkedWorktreePaths(statusPrimaryRoot).map(canonicalProjectPathKey).filter(Boolean)),
        }
      : null;
    const projectReports = statusScope
      ? allProjectReports.filter((r) => matchesReportProjectScope({ repo: r.repo, worktreePath: r.worktreePath }, statusScope, { resolveEffectivePrimary: cachedEffectivePrimary, pathExists: existsSync }))
      : allProjectReports;
    return {
      ...okOutput("status", {
        ...(compact && includeAll && includePolicy && process.platform !== "win32" ? { panelStatusSession: 1 } : {}),
        ...(cliVersion ? { cliVersion } : {}), repo: repoFilter, verifiedOriginRepo, repoRoot: resolvedRepoRoot, presence, paused, delegation, worktreeBadge,
        reviewers: compact ? [] : reviewers, oracles: compact ? [] : oracles, pipelines,
        ...(projectReports.length > 0 ? { projectReports } : {}),
        ...(worktreeDiff ? { worktreeDiff } : {}), ...(policyPayload ? { policy: policyPayload } : {}),
        ...(globalPolicyPayload ? { globalPolicy: globalPolicyPayload } : {}),
        ...(rubricsCatalogPayload ? { rubricsCatalog: rubricsCatalogPayload } : {}),
        ...(rubricsWarningsPayload ? { rubricsWarnings: rubricsWarningsPayload } : {}),
      }, warnings),
      plainText: `${lines.join("\n")}\n`,
    };
  });
}

export async function handleV1StatusAsync(
  args: ParsedArgs, ctx: CliRuntimeContext, cliVersion?: string,
): Promise<{ readonly exitCode: number; readonly output: CliOutput; readonly plainText?: string }> {
  const store = new SqliteV1Store(ctx.v1DbPath ?? defaultV1DbPath());
  try {
    if (hasReconcilableWorktreeBadgeLeases(store)) {
      const { orca } = resolveOrcaPort(ctx, ctx.cwd);
      await reconcileWorktreeBadges(store, orca).catch(() => {});
    }
  } finally {
    store.close();
  }
  return handleV1Status(args, ctx, cliVersion);
}

export interface ReportGitDeps {
  readonly isDirectory?: (dir: string) => boolean;
  readonly pathExists?: (dir: string) => boolean;
  readonly resolveRepoRoot?: (dir: string) => string;
  readonly resolveOriginUrl?: (repoRoot: string) => string | null;
  readonly resolvePrimaryRepoName?: (repoRoot: string) => string;
  readonly resolveEffectivePrimaryRoot?: (checkoutPath: string) => string | null;
  readonly readRegisteredLinkedWorktreePaths?: (primaryRoot: string) => readonly string[];
  readonly isRenamedWorktreeLineage?: (repoRoot: string, c: Pick<CaseRecord, "branch" | "lastReviewedSha">, headSha: string | null) => boolean;
}

export function handleV1Report(
  args: ParsedArgs, ctx: CliRuntimeContext, deps: ReportGitDeps = {},
): { readonly exitCode: number; readonly output: CliOutput; readonly plainText?: string } {
  const sinceRaw = stringFlag(args.flags, "since"), daysRaw = stringFlag(args.flags, "days");
  const projectFlag = boolFlag(args.flags, "project"), repoRootFlag = stringFlag(args.flags, "repo-root");
  if (sinceRaw && daysRaw) return errorOutput("report", "INVALID_ARGUMENT", "Cannot combine --since and --days.", 2);
  let daysWindow: number | null = null;
  if (daysRaw !== undefined) {
    if (!/^[1-9]\d*$/.test(daysRaw.trim()) || Number(daysRaw.trim()) > 3650) {
      return errorOutput("report", "INVALID_DAYS", `Invalid --days "${daysRaw}" (expected integer 1..3650).`, 2);
    }
    daysWindow = Number(daysRaw.trim());
  }
  const isDirFn = deps.isDirectory ?? ((d: string) => statSync(d).isDirectory());
  const pathExistsFn = deps.pathExists ?? existsSync;
  const resolveRootFn = deps.resolveRepoRoot ?? resolveRepoRoot;
  const resolveOriginFn = deps.resolveOriginUrl ?? resolveOriginUrl;
  const resolveNameFn = deps.resolvePrimaryRepoName ?? resolvePrimaryRepoName;
  const resolveEffPrimFn = deps.resolveEffectivePrimaryRoot ?? resolveEffectivePrimaryRoot;
  const readRegWorktreesFn = deps.readRegisteredLinkedWorktreePaths ?? readRegisteredLinkedWorktreePaths;
  const renamedLineageFn = deps.isRenamedWorktreeLineage ?? isRenamedWorktreeLineage;

  const wantProject = projectFlag || args.flags.has("repo-root");
  let projectScope: ReportProjectScope | null = null;
  let displayPrimaryRoot: string | null = null;
  if (wantProject) {
    if (args.flags.has("repo-root") && !repoRootFlag?.trim()) {
      return errorOutput("report", "INVALID_REPO_ROOT", "Expected a directory path after --repo-root.", 2);
    }
    const rawTarget = repoRootFlag?.trim() ?? "";
    const targetDir = rawTarget
      ? (/^[A-Za-z]:[\\/]/.test(rawTarget) || rawTarget.startsWith("//") || rawTarget.startsWith("\\\\") ? rawTarget : resolve(ctx.cwd, rawTarget))
      : ctx.cwd;
    try {
      if (!isDirFn(targetDir)) throw new Error("Not a directory");
      const resolvedRoot = resolveRootFn(targetDir);
      const originUrl = resolveOriginFn(resolvedRoot);
      const slug = parseRepoSlugFromUrl(originUrl, resolveNameFn(resolvedRoot));
      const verifiedOrigin = Boolean(originUrl && isVerifiedRepoSlug(slug));
      const primary = resolveEffPrimFn(resolvedRoot) ?? resolvedRoot;
      displayPrimaryRoot = primary;
      const registeredWorktreeKeys = new Set(
        readRegWorktreesFn(primary).map(canonicalProjectPathKey).filter(Boolean),
      );
      projectScope = {
        repo: slug,
        verifiedOrigin,
        repoRoot: canonicalProjectPathKey(resolvedRoot),
        primaryRoot: canonicalProjectPathKey(primary),
        registeredWorktreeKeys,
      };
    } catch {
      return errorOutput("report", "INVALID_REPO_ROOT", `Cannot resolve Git repository at "${targetDir}".`, 2);
    }
  }
  const defaultWindowDays = wantProject && !sinceRaw ? 30 : null;
  const effectiveDays = daysWindow ?? defaultWindowDays;
  const sinceMs = sinceRaw
    ? Date.parse(sinceRaw)
    : Date.now() - (effectiveDays !== null ? effectiveDays * 86_400_000 : 24 * 60 * 60 * 1000);
  if (sinceRaw && Number.isNaN(sinceMs)) return errorOutput("report", "INVALID_SINCE", `Invalid --since ISO timestamp: "${sinceRaw}".`, 2);
  const sinceIso = new Date(sinceMs).toISOString();

  return withV1Store(ctx, (store) => {
    const effectivePrimaryCache = new Map<string, string | null>();
    const cachedEffectivePrimary = (wt: string): string | null => {
      const k = canonicalProjectPathKey(wt);
      if (!effectivePrimaryCache.has(k)) effectivePrimaryCache.set(k, resolveEffPrimFn(wt));
      return effectivePrimaryCache.get(k) ?? null;
    };
    const unprovenRemovedPaths = new Set<string>();
    const inScope = (target: { readonly repo: string; readonly worktreePath: string }): boolean =>
      !projectScope || matchesReportProjectScope(target, projectScope, {
        resolveEffectivePrimary: cachedEffectivePrimary,
        pathExists: pathExistsFn,
        onUnprovenRemovedWorktree: (wt) => { unprovenRemovedPaths.add(canonicalProjectPathKey(wt) || wt); },
      });

    const cases = store.listCases({ sinceIso }).filter(inScope);
    const rounds = store.reportRounds(sinceIso);
    const priorVerdicts = store.reportPriorVerdicts(sinceIso);
    const watchpoints = store.reportWatchpoints(sinceIso);
    const reviews = cases.filter((c) => c.role === "reviewer"), oracles = cases.filter((c) => c.role === "oracle");
    const passed = reviews.filter((c) => c.status === "pass"), blocked = reviews.filter((c) => c.status === "block");
    const skipped = reviews.filter((c) => c.status === "skipped"), tampered = reviews.filter((c) => c.status === "tampered");
    const humanNeeded = cases.filter((c) => c.status === "human");

    const planKey = (c: CaseRecord) => JSON.stringify([
      projectScope ? projectScope.repo.toLowerCase() : c.repo.toLowerCase(),
      c.planPath ? (canonicalProjectPathKey(c.planPath) || c.planPath) : null,
      c.planHash,
    ]);
    const plans = new Map<string, Array<{ plan: CaseRecord; approvedAt: number }>>();
    for (const c of store.listCases({ role: "oracle", kind: "plan", status: "approve" }).filter(inScope)) {
      const last = rounds.get(c.caseId);
      if (!c.planHash || !c.planPath || !last?.endedAt) continue;
      const result = parseRoundResultJson(last.result);
      if ((result?.["effective_result"] ?? result?.["result"]) !== "APPROVE" || result?.["plan_hash"] !== c.planHash) continue;
      const key = planKey(c), list = plans.get(key) ?? [];
      list.push({ plan: c, approvedAt: Date.parse(last.endedAt) });
      plans.set(key, list);
    }
    for (const list of plans.values()) list.sort((a, b) => b.approvedAt - a.approvedAt);

    const sameFamilyCases: string[] = [], skipDetails: Array<{ readonly caseId: string; readonly branch: string | null; readonly reason: string }> = [];
    const reviewPlanCoverage = reviews.map((c) => {
      const last = rounds.get(c.caseId) ?? null;
      if (isSameFamily(last?.reason)) sameFamilyCases.push(c.caseId);
      if (c.status === "skipped") skipDetails.push({ caseId: c.caseId, branch: c.branch, reason: last?.reason ?? "User skipped" });
      const result = parseRoundResultJson(last?.result);
      const retained = last?.endedAt && ((c.status === "skipped" && result?.["skipped"] === true) ||
        (c.status === "human" && last.result === null && !last.agent));
      const evidence = retained ? priorVerdicts.get(c.caseId) :
        last?.endedAt && (result?.["verdict"] === "PASS" || result?.["verdict"] === "BLOCK") ? last : null;
      const startedAt = evidence ? Date.parse(evidence.startedAt) : NaN;
      const eligible = plans.get(planKey(c))?.filter((p) => p.approvedAt <= startedAt);
      const sameBranch = eligible?.find(({ plan }) => c.branch && plan.branch === c.branch);
      const approval = sameBranch ?? eligible?.find(({ plan }) =>
        canonicalProjectPathKey(plan.worktreePath) === canonicalProjectPathKey(c.worktreePath) &&
        renamedLineageFn(c.worktreePath, plan, evidence?.headSha ?? null));
      const planCaseId = approval?.plan.caseId ?? null;
      const unconfirmed = !planCaseId && Boolean(c.planHash || c.planPath || !last);
      return { caseId: c.caseId, branch: c.branch, planCaseId, unconfirmed };
    });
    const plannedCount = reviewPlanCoverage.filter((r) => r.planCaseId !== null).length;

    const unconfirmed = reviewPlanCoverage.filter((r) => r.unconfirmed).length;
    const oracleSummary = oracles.map((c) => {
      const last = rounds.get(c.caseId) ?? null, parsed = parseRoundResultJson(last?.result);
      const softLanded = parsed?.["soft_landed"] === true, rawMax = parsed?.["plan_max_rounds"];
      const planMaxRounds = typeof rawMax === "number" && Number.isInteger(rawMax) ? rawMax : null;
      const wp = c.kind === "plan" && softLanded
        ? (watchpoints.get(c.caseId) ?? []).map((f) => ({ id: f.findingId, section: f.file, claim: f.claim })) : [];
      return {
        caseId: c.caseId, kind: c.kind, status: c.status, round: c.round, planMaxRounds, softLanded,
        advisoryWatchpointIds: wp.map((w) => w.id), advisoryWatchpoints: wp, target: c.planPath ?? c.branch ?? c.caseId,
        model: last?.agent && last?.model ? `${last.agent}/${last.model}` : null, updatedAt: c.updatedAt,
      };
    });

    const decisionCases = store.reportDecisionCases(sinceIso);
    const delegationDecisions = store.listDelegationDecisions({ sinceIso })
      .filter((d) => {
        const c = decisionCases.get(d.caseId);
        return !projectScope || (c !== undefined && inScope(c));
      })
      .map((d) => {
        const c = decisionCases.get(d.caseId);
        let compensation: Record<string, unknown> | null = null;
        if (d.compensationJson) try { compensation = JSON.parse(d.compensationJson) as Record<string, unknown>; } catch {}
        return {
          caseId: d.caseId, repo: c?.repo ?? null, branch: c?.branch ?? null, route: d.route, optionId: d.optionId,
          confidence: d.confidence, rationale: d.rationale, compensation, reviewStatus: d.reviewStatus,
          reviewedAt: d.reviewedAt, createdAt: d.createdAt,
        };
      });

    const rubricStats = projectScope
      ? store.listRubricStatsForCases(cases.map((c) => c.caseId))
      : store.listRubricStats(sinceIso);
    const ranked = [...rubricStats].sort((a, b) => b.overruled - a.overruled || b.total - a.total);
    const attention = actionList(cases, delegationDecisions);
    const includeUsage = boolFlag(args.flags, "usage");
    const activityRows = store.reportActivity(sinceIso, includeUsage).filter((row) => inScope({ repo: row.repo, worktreePath: row.worktreePath }));
    const { activity, usage } = summarizeActivity(activityRows, includeUsage, ctx.env?.["HOME"] || ctx.env?.["USERPROFILE"]);
    const reviewerHistory = store.readReviewerCasesHistory({ sinceIso }).filter(({ c }) => inScope(c));
    const quality = computeReviewerQualitySummary(reviewerHistory);
    const warnings = unprovenRemovedPaths.size > 0 && projectScope
      ? [`Excluded ${unprovenRemovedPaths.size} removed worktree path(s) under "${projectScope.repo}" without verified worktree ancestry.`]
      : [];

    const summary = {
      since: sinceIso, totalCases: cases.length,
      scope: projectScope
        ? { mode: "project" as const, repo: projectScope.repo, repoRoot: displayPrimaryRoot ?? projectScope.primaryRoot, days: effectiveDays }
        : { mode: "all" as const, days: effectiveDays },
      windows: { cases: "updatedAt", activity: "startedAt", delegationDecisions: "createdAt" },
      attention, activity, ...(usage ? { usage } : {}),
      reviews: { total: reviews.length, passed: passed.length, blocked: blocked.length, skipped: skipped.length, tampered: tampered.length, sameFamilyFallbacks: sameFamilyCases.length, withApprovedPlan: plannedCount, withoutApprovedPlan: reviews.length - plannedCount, unconfirmed },
      quality,
      planCoverage: reviewPlanCoverage,
      oracles: { total: oracles.length, plans: oracles.filter((c) => c.kind === "plan").length, decisions: oracles.filter((c) => c.kind === "decide").length, arbitrations: oracles.filter((c) => c.kind === "arbitrate").length },
      delegationDecisions,
      rubricStats,
      humanNeeded: humanNeeded.map((c) => ({ caseId: c.caseId, role: c.role, kind: c.kind, branch: c.branch, updatedAt: c.updatedAt })),
      skips: skipDetails, oracleItems: oracleSummary,
    };

    const lines = [
      `OwlGate Report (${projectScope ? `${projectScope.repo}, ` : ""}since ${sinceIso})`,
      `- Needs attention: ${attention.length} (cases updated and decisions created since cutoff)`,
      ...attention.map((item) => `  · [${item.status}] ${item.repo ?? "-"} / ${item.branch ?? "-"} · ${item.next}`),
      `- Rounds started since cutoff: ${activity.dispatchedReviewerRounds} dispatched reviewer rounds, ${activity.reusedSessions} inferred session reuses, ${activity.carriedForward} carried passes, ${activity.manualSkips} manual skips, ${activity.policySkips} policy skips`,
      ...activity.repeatedBlocks.map((item) => `  · ${item.caseId} blocked ${item.blocks} times · now ${item.status}`),
      ...activity.models.map((m) => `  · ${m.model} · ${m.durationMs === null ? "unknown" : (m.durationMs / 1000).toFixed(1) + "s"} total · ${m.timedRounds}/${m.rounds} timed rounds`),
      ...(usage ? [
        `- Whole-session estimates for rounds started since cutoff: ${usage.totalTokens ?? "unknown"} tokens · ${usage.sessions} matched sessions`,
        ...usage.models.map((m) => `  · ${m.model} · ${m.tokens} tokens across ${m.sessions} sessions`),
        `  · Excluded: ${usage.ambiguousModelSessions} sessions with mixed or missing models, ${usage.unmatchedSessions} unmatched sessions, ${usage.unidentifiedRounds} rounds without a session ID`,
      ] : []),
      `- Reviewer: ${reviews.length} total (PASS ${passed.length} / BLOCK ${blocked.length} / skipped ${skipped.length} / tampered ${tampered.length} / same-family ${sameFamilyCases.length})`,
      ...(quality.reviewedCases > 0 ? [
        `- Review quality: ${quality.firstPassCount}/${quality.reviewedCases} first-pass, avg ${quality.averageRounds} round(s)${quality.medianRoundDurationMs !== null ? `, median ${(quality.medianRoundDurationMs / 1000).toFixed(1)}s/round` : ""}, ${quality.multiRoundBlockers} multi-round blocker(s)`,
        ...quality.hotspotFiles.map((hf) => `  · hotspot ${hf.file}: ${hf.casesCount} reviews, ${hf.findingsCount} finding(s) (${hf.blockerCount} blocker)`),
      ] : []),
      `- Plan coverage: planned ${plannedCount} / unplanned ${reviews.length - plannedCount} (including ${unconfirmed} unconfirmed)`,
      `- Oracle: ${oracles.length} total (plans ${summary.oracles.plans} / decisions ${summary.oracles.decisions} / arbitrations ${summary.oracles.arbitrations})`,
      ...(rubricStats.length > 0 ? [
        `- Rubric effectiveness: ${rubricStats.length} active rubric(s)`,
        ...ranked.map((rs) => `  · ${rs.rubricId}: ${rs.total} finding(s), ${rs.overruled} overruled (${Math.round(rs.effectiveFalsePositiveRate * 100)}% overruled)`),
      ] : []),
      ...(delegationDecisions.length > 0 ? [
        `- Delegated decisions handoff: ${delegationDecisions.length} total (${delegationDecisions.filter((d) => d.reviewStatus === "pending").length} pending review)`,
        ...delegationDecisions.map((d) => {
          const compText = typeof d.compensation?.["command"] === "string"
            ? d.compensation["command"]
            : typeof d.compensation?.["base_sha"] === "string"
              ? `Attributed commit revert (base ${String(d.compensation["base_sha"]).slice(0, 7)} · decision commits only)`
              : typeof d.compensation?.["summary"] === "string" ? d.compensation["summary"] : "none";
          return `  · [${d.reviewStatus}] ${d.caseId} (${d.branch ?? d.repo ?? "-"}) chose ${d.optionId ?? "-"} · compensation: ${compText}`;
        }),
      ] : []),
      ...oracleSummary.filter((o) => o.kind === "plan" && o.softLanded).flatMap((o) => [
        `  · Soft-landed plan ${o.caseId} (${o.target}, round ${o.planMaxRounds !== null ? `${o.round}/${o.planMaxRounds}` : `${o.round}`}, ${o.advisoryWatchpoints.length} open watchpoint(s))`,
        ...o.advisoryWatchpoints.map((w) => `    - [${w.id}]${w.section ? ` (${w.section})` : ""}: ${w.claim}`),
      ]),
      `- Human attention needed: ${humanNeeded.length}`,
      ...reviewPlanCoverage.map((r) => `  · ${r.branch ?? r.caseId}: ${r.planCaseId ? `planned ${r.planCaseId}` : r.unconfirmed ? "unconfirmed" : "unplanned"}`),
      ...skipDetails.map((s) => `  · Skipped ${s.branch ?? s.caseId}: ${s.reason}`),
      ...humanNeeded.map((h) => `  · Human needed [${h.role}/${h.kind}] ${h.branch ?? h.caseId} (${h.caseId})`),
      ...warnings.map((w) => `Warning: ${w}`),
    ];
    return { ...okOutput("report", summary, warnings), plainText: `${lines.join("\n")}\n` };
  });
}
