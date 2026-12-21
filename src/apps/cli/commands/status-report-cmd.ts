import { existsSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { computePolicyFileHash, loadPolicy, parsePolicyOverlayFile, resolveEffectiveRepoPolicyPath, resolveGlobalPolicyPath } from "../../../adapters/fs/policy.js";
import { formatRubricCatalogViews, loadRubricCatalog } from "../../../adapters/fs/rubrics.js";
import { getSharedTranscriptTokenResolver } from "../../../adapters/fs/session-tokens.js";
import {
  getMergeBase, inspectCheckoutRoots, parseRepoSlugFromUrl, readRegisteredLinkedWorktreePaths, resolveDefaultBranchAndTarget,
  resolveEffectivePrimaryRoot, resolveOriginUrl, resolvePrimaryRepoName, resolveRepoRoot, runGitRaw,
} from "../../../adapters/git/index.js";
import type { CaseRecord } from "../../../ports/store.js";
import { buildWorktreePipelines, compactWorktreePipelines, type WorktreeDiffSummaryView } from "../../shared/pipeline-view.js";
import { COMPACT_MAX_PIPELINES, normalizeWorktreePathKey, selectCompactPipelines } from "../../shared/pipeline-compact.js";
import {
  buildProjectQualityReportViews, canonicalProjectPathKey, computeReviewerQualitySummary,
  isVerifiedRepoSlug, matchesReportProjectScope, type ReportProjectScope,
} from "../../shared/project-report.js";
import { handleBriefStatus } from "./status-brief.js";
import { buildReportOracleSummary, computeReportPlanCoverage, partitionReportAttention, summarizeActivity } from "./report-activity.js";
import { buildStatusRows, formatReportPlainText, formatStatusPlainText, type ReportSummaryData } from "./status-report-format.js";
import { isRenamedWorktreeLineage } from "../../shared/clean-sync.js";
import { readForwardedDelegation, syncAndResolveDelegationSync } from "../../shared/delegation-state.js";
import { boolFlag, errorOutput, okOutput, stringFlag, type ParsedArgs } from "../args.js";
import { defaultV1DbPath, SqliteV1Store } from "../../../adapters/sqlite/store.js";
import type { CliRuntimeContext } from "../context.js";
import type { CliExecutionResult } from "../dispatch.js";
import { isPlainRecord } from "../text-format.js";
import { loadWorktreeBadgeConfig } from "../worktree-badge-service.js";
import { countFileLines, parseNumstatZ } from "./review-helpers.js";

const tryRunGitRaw = (cwd: string, args: readonly string[]): string | null => { try { return runGitRaw(cwd, args); } catch { return null; } };

function collectWorktreeDiffSummarySync(worktreePath: string | null): WorktreeDiffSummaryView | null {
  if (!worktreePath || !existsSync(join(worktreePath, ".git"))) return null;
  const porcelain = tryRunGitRaw(worktreePath, ["status", "--porcelain"]);
  if (porcelain === null) return null;
  const sum = (xs: Iterable<{ added: number; deleted: number }>) => { let added = 0, deleted = 0; for (const v of xs) { added += v.added; deleted += v.deleted; } return { added, deleted }; };
  if (porcelain.trim().length > 0) {
    const byPath = new Map<string, { added: number; deleted: number }>();
    const hasHead = tryRunGitRaw(worktreePath, ["rev-parse", "--verify", "--quiet", "HEAD"]) !== null;
    const diff = tryRunGitRaw(worktreePath, ["diff", "-z", "--numstat", hasHead ? "HEAD" : "--cached"]);
    const other = tryRunGitRaw(worktreePath, ["ls-files", "-z", "--others", "--exclude-standard"]);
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
  const diff = tryRunGitRaw(worktreePath, ["diff", "-z", "--numstat", baseSha, "HEAD"]);
  if (diff === null) return null;
  const stats = parseNumstatZ(diff);
  return stats.length === 0 ? { worktreePath, scope: "clean", files: 0, added: 0, deleted: 0 } : { worktreePath, scope: "branch", files: stats.length, ...sum(stats) };
}

function buildGlobalPolicyPayload(globalPath: string, targetRoot: string | null): Record<string, unknown> {
  const repoHash = computePolicyFileHash(targetRoot ? resolveEffectiveRepoPolicyPath(targetRoot) : null), base = { scope: "global", path: globalPath };
  if (!existsSync(globalPath)) return { ok: true, ...base, exists: false, hash: null, hashes: { global: null, repo: repoHash }, layer: {} };
  const p = parsePolicyOverlayFile(globalPath, "global");
  return p.ok
    ? { ok: true, ...base, exists: true, hash: p.sha256, hashes: { global: p.sha256, repo: repoHash }, layer: p.overlay }
    : { ok: false, ...base, exists: true, hashes: { global: computePolicyFileHash(globalPath), repo: repoHash }, error: p.err.error };
}

function readLedger<T>(ctx: CliRuntimeContext, query: (store: SqliteV1Store) => T): T {
  const file = ctx.v1DbPath ?? defaultV1DbPath(ctx.env);
  const store = existsSync(file) ? new SqliteV1Store(file, { readOnly: true }) : new SqliteV1Store(":memory:");
  try { return query(store); } finally { store.close(); }
}

export function handleV1Status(
  args: ParsedArgs, ctx: CliRuntimeContext, cliVersion?: string, existingStore?: SqliteV1Store, forwarded = false,
): CliExecutionResult {
  const run = (store: SqliteV1Store): CliExecutionResult => {
    const includeAll = boolFlag(args.flags, "all"), includePolicy = boolFlag(args.flags, "include-policy"), compact = boolFlag(args.flags, "compact");
    const pathArg = stringFlag(args.flags, "repo-root");
    const requestedRepoRoot = pathArg?.trim() ? resolve(ctx.cwd, pathArg) : undefined;
    const warnings: string[] = [];
    if (args.flags.has("repo-root") && !requestedRepoRoot?.trim()) {
      return errorOutput("status", "INVALID_REPO_ROOT", "Expected a path after --repo-root.", 2);
    }
    let resolvedRepoRoot: string | null = null, resolvedRepoSlug: string | null = null, repoFilter: string | null = null, verifiedOriginRepo: string | null = null;
    try {
      if (requestedRepoRoot && !statSync(requestedRepoRoot).isDirectory()) throw new Error("Expected a directory");
      resolvedRepoRoot = resolveRepoRoot(requestedRepoRoot ?? ctx.cwd);
      const originUrl = resolveOriginUrl(resolvedRepoRoot);
      const slug = parseRepoSlugFromUrl(originUrl, resolvePrimaryRepoName(resolvedRepoRoot));
      resolvedRepoSlug = slug;
      if (!includeAll) repoFilter = slug;
      if (originUrl && /^[^/\s]+\/[^/\s]+$/.test(slug) && !/^local\//i.test(slug)) {
        verifiedOriginRepo = slug;
      }
    } catch {
      resolvedRepoRoot = null; resolvedRepoSlug = null; repoFilter = null; verifiedOriginRepo = null;
      if (requestedRepoRoot) {
        const msg = `Cannot resolve repository at "${requestedRepoRoot}".`;
        if (!includeAll) return errorOutput("status", "INVALID_REPO_ROOT", msg, 2);
        warnings.push(msg + " Showing all repositories without a selected repository.");
      }
    }

    const textOnly = ctx.statusTextOnly && !args.json && !forwarded && !includePolicy;
    const history = store.readStatusHistory(repoFilter);
    const tokenResolver = getSharedTranscriptTokenResolver(ctx.env?.["HOME"] || ctx.env?.["USERPROFILE"] || undefined, ctx.env);
    const checkoutRootsCache = new Map<string, ReturnType<typeof inspectCheckoutRoots>>();
    const cachedCheckoutRoots = (wt: string) => {
      let hit = checkoutRootsCache.get(wt);
      if (!hit) {
        hit = inspectCheckoutRoots(wt);
        checkoutRootsCache.set(wt, hit);
      }
      return hit;
    };
    const preselect = compact && !textOnly && new Set(history.map(({ c }) => normalizeWorktreePathKey(c.worktreePath))).size > COMPACT_MAX_PIPELINES;
    const { pipelineInputs, reviewers, oracles } = buildStatusRows(
      history, tokenResolver, (wt) => textOnly ? null : cachedCheckoutRoots(wt).linkedPrimary, preselect || textOnly ? { skipTokens: true } : undefined,
    );

    const targetRootForPolicy = resolvedRepoRoot ?? (!requestedRepoRoot ? (history[0]?.c.worktreePath ?? null) : null);
    const loadedForDelegation = targetRootForPolicy
      ? loadPolicy(targetRootForPolicy, ctx.env ? { env: ctx.env } : undefined)
      : loadPolicy(ctx.cwd, { ...(ctx.env ? { env: ctx.env } : {}), repoPolicyOverride: null });
    const delegation = forwarded
      ? readForwardedDelegation(store, loadedForDelegation.ok ? loadedForDelegation.policy : null, resolvedRepoSlug)
      : syncAndResolveDelegationSync({
        store,
        policy: loadedForDelegation.ok ? loadedForDelegation.policy : null,
        repo: resolvedRepoSlug,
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

    const worktreeDiff = collectWorktreeDiffSummarySync(resolvedRepoRoot);
    if (resolvedRepoRoot && !worktreeDiff) warnings.push("Cannot compute worktree changes. Check Git and the default branch.");
    const rawPipelines = textOnly ? [] : buildWorktreePipelines(pipelineInputs);
    let pipelines: ReturnType<typeof buildWorktreePipelines>;
    if (preselect) {
      const skeleton = selectCompactPipelines(rawPipelines, { activeRepoRoot: resolvedRepoRoot });
      const keptWtKeys = new Set(skeleton.map((p) => normalizeWorktreePathKey(p.worktreePath)));
      const keptHistory = history.filter(({ c }) => keptWtKeys.has(normalizeWorktreePathKey(c.worktreePath)));
      const { pipelineInputs: hydratedInputs } = buildStatusRows(keptHistory, tokenResolver, (wt) => cachedCheckoutRoots(wt).linkedPrimary);
      pipelines = compactWorktreePipelines(buildWorktreePipelines(hydratedInputs), { activeRepoRoot: resolvedRepoRoot });
    } else {
      pipelines = compact ? compactWorktreePipelines(rawPipelines, { activeRepoRoot: resolvedRepoRoot }) : rawPipelines;
    }
    const cachedEffectivePrimary = (wt: string): string | null => cachedCheckoutRoots(wt).effectivePrimary;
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
    const registeredLinkedCache = new Map<string, readonly string[]>();
    const cachedRegisteredLinked = (prim: string): readonly string[] => {
      const k = canonicalProjectPathKey(prim) || prim;
      const hit = registeredLinkedCache.get(k);
      if (hit) return hit;
      const paths = readRegisteredLinkedWorktreePaths(prim);
      registeredLinkedCache.set(k, paths);
      return paths;
    };
    const registeredPrimaryByWorktreeKey = new Map<string, string>();
    for (const prim of livePrimarySet) {
      for (const linked of cachedRegisteredLinked(prim)) {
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
          registeredWorktreeKeys: new Set(cachedRegisteredLinked(statusPrimaryRoot).map(canonicalProjectPathKey).filter(Boolean)),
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
      plainText: formatStatusPlainText({ repoFilter, presence, delegation, paused, reviewers, oracles, worktreeDiff, projectReports, warnings }),
    };
  };
  return existingStore ? run(existingStore) : readLedger(ctx, run);
}

export async function handleV1StatusAsync(
  args: ParsedArgs, ctx: CliRuntimeContext, cliVersion?: string,
): Promise<CliExecutionResult> {
  if (boolFlag(args.flags, "short") || boolFlag(args.flags, "attention")) return handleBriefStatus(args, ctx);
  if (args.flags.has("limit")) return errorOutput("status", "INVALID_ARGUMENT", "Use --limit with --short or --attention.", 2, "owlgate status --help");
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
): CliExecutionResult {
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

  return readLedger(ctx, (store) => {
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
    const successRounds = store.reportCompletedSuccessRounds(sinceIso);
    const priorVerdicts = store.reportPriorVerdicts(sinceIso);
    const watchpoints = store.reportWatchpoints(sinceIso);
    const reviews = cases.filter((c) => c.role === "reviewer"), oracles = cases.filter((c) => c.role === "oracle");
    const passed = reviews.filter((c) => c.status === "pass"), blocked = reviews.filter((c) => c.status === "block");
    const skipped = reviews.filter((c) => c.status === "skipped"), tampered = reviews.filter((c) => c.status === "tampered");
    const humanNeeded = cases.filter((c) => c.status === "human");

    const { reviewPlanCoverage, sameFamilyCases, skipDetails } = computeReportPlanCoverage({
      reviews, approvedPlanCases: store.listCases({ role: "oracle", kind: "plan", status: "approve" }).filter(inScope),
      rounds, priorVerdicts, scopeRepo: projectScope ? projectScope.repo : null, isRenamedWorktreeLineage: renamedLineageFn,
    });
    const plannedCount = reviewPlanCoverage.filter((r) => r.planCaseId !== null).length;
    const unconfirmed = reviewPlanCoverage.filter((r) => r.unconfirmed).length;
    const oracleSummary = buildReportOracleSummary(oracles, rounds, watchpoints);

    const decisionCases = store.reportDecisionCases(sinceIso);
    const delegationDecisions = store.listDelegationDecisions({ sinceIso })
      .filter((d) => {
        const c = decisionCases.get(d.caseId);
        return !projectScope || (c !== undefined && inScope(c));
      })
      .map((d) => {
        const c = decisionCases.get(d.caseId);
        let compensation: Record<string, unknown> | null = null;
        if (d.compensationJson) try { const p: unknown = JSON.parse(d.compensationJson); if (isPlainRecord(p)) compensation = p; } catch {}
        return {
          caseId: d.caseId, repo: c?.repo ?? null, branch: c?.branch ?? null, route: d.route, optionId: d.optionId,
          confidence: d.confidence, rationale: d.rationale, compensation, reviewStatus: d.reviewStatus,
          reviewedAt: d.reviewedAt, createdAt: d.createdAt,
        };
      });

    const rubricStats = projectScope
      ? store.listRubricStatsForCases(cases.map((c) => c.caseId))
      : store.listRubricStats(sinceIso);
    const { attention, supersededErrors, errorSummary } = partitionReportAttention(cases, delegationDecisions, { rounds, successRounds });
    const includeUsage = boolFlag(args.flags, "usage");
    const activityRows = store.reportActivity(sinceIso, includeUsage).filter((row) => inScope({ repo: row.repo, worktreePath: row.worktreePath }));
    const { activity, usage } = summarizeActivity(activityRows, includeUsage, ctx.env?.["HOME"] || ctx.env?.["USERPROFILE"]);
    const reviewerHistory = store.readReviewerCasesHistory({ sinceIso }).filter(({ c }) => inScope(c));
    const quality = computeReviewerQualitySummary(reviewerHistory);
    const warnings = unprovenRemovedPaths.size > 0 && projectScope
      ? [`Excluded ${unprovenRemovedPaths.size} removed worktree path(s) under "${projectScope.repo}" without verified worktree ancestry.`]
      : [];

    const summary: ReportSummaryData = {
      since: sinceIso, totalCases: cases.length,
      scope: projectScope
        ? { mode: "project" as const, repo: projectScope.repo, repoRoot: displayPrimaryRoot ?? projectScope.primaryRoot, days: effectiveDays }
        : { mode: "all" as const, days: effectiveDays },
      windows: { cases: "updatedAt", activity: "startedAt", delegationDecisions: "createdAt" },
      unconfirmed: cases.flatMap(c => {
        const since = store.unconfirmedSince(c);
        return since ? [{ caseId: c.caseId, kind: c.kind, since }] : [];
      }),
      attention, supersededErrors, errorSummary, activity, ...(usage ? { usage } : {}),
      reviews: { total: reviews.length, passed: passed.length, blocked: blocked.length, skipped: skipped.length, tampered: tampered.length, sameFamilyFallbacks: sameFamilyCases.length, withApprovedPlan: plannedCount, withoutApprovedPlan: reviews.length - plannedCount, unconfirmed },
      quality,
      planCoverage: reviewPlanCoverage,
      oracles: { total: oracles.length, plans: oracles.filter((c) => c.kind === "plan").length, decisions: oracles.filter((c) => c.kind === "decide").length, arbitrations: oracles.filter((c) => c.kind === "arbitrate").length },
      delegationDecisions,
      rubricStats,
      humanNeeded: humanNeeded.map((c) => ({ caseId: c.caseId, role: c.role, kind: c.kind, branch: c.branch, updatedAt: c.updatedAt })),
      skips: skipDetails, oracleItems: oracleSummary,
    };
    return { ...okOutput("report", { ...summary }, warnings), plainText: formatReportPlainText(summary, warnings) };
  });
}
