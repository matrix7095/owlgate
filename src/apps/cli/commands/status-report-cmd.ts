import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import type { CliOutput } from "../../../contracts/index.js";
import {
  computePolicyFileHash,
  loadPolicy,
  parsePolicyOverlayFile,
  resolveEffectiveRepoPolicyPath,
  resolveGlobalPolicyPath,
} from "../../../adapters/fs/policy.js";
import { computeRoundsDurationMs, LocalTranscriptTokenResolver } from "../../../adapters/fs/session-tokens.js";
import { parseRepoSlugFromUrl, resolveOriginUrl, resolvePrimaryRepoName, resolveRepoRoot } from "../../../adapters/git/index.js";
import { defaultV1DbPath, SqliteV1Store } from "../../../adapters/sqlite/store.js";
import { extractOracleSummary, extractReviewerSummary, parseRoundResultJson } from "../../../kernel/case-summary.js";
import type { CaseRecord, RoundRecord } from "../../../ports/store.js";
import {
  buildWorktreePipelines,
  compactWorktreePipelines,
  type PipelineCaseInput,
  type WorktreeDiffSummaryView,
} from "../../shared/pipeline-view.js";
import { boolFlag, errorOutput, okOutput, stringFlag, type ParsedArgs } from "../args.js";
import type { CliRuntimeContext } from "../context.js";

const latestRound = (rounds: readonly RoundRecord[]): RoundRecord | null => rounds.at(-1) ?? null;
const isSameFamilyReason = (reason: string | null | undefined): boolean => Boolean(reason?.includes("同家族"));

function runGitSyncQuiet(cwd: string, args: readonly string[]): string | null {
  try {
    return execFileSync("git", args, {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 2_000,
      maxBuffer: 8 * 1024 * 1024,
    });
  } catch {
    return null;
  }
}

function parseNumstatZSync(raw: string): Array<{ readonly path: string; readonly added: number; readonly deleted: number }> {
  const out: Array<{ readonly path: string; readonly added: number; readonly deleted: number }> = [];
  const parts = raw.split("\0");
  for (let i = 0; i < parts.length; i += 1) {
    const entry = parts[i];
    if (!entry) continue;
    const match = /^(-|\d+)\t(-|\d+)\t(.*)$/.exec(entry);
    if (!match) continue;
    const added = match[1] === "-" ? 0 : Number.parseInt(match[1]!, 10);
    const deleted = match[2] === "-" ? 0 : Number.parseInt(match[2]!, 10);
    let path = match[3]!;
    if (path === "") {
      i += 2;
      path = parts[i] ?? "";
    }
    if (path) out.push({ path, added, deleted });
  }
  return out;
}

function countBufLinesSync(buf: Buffer): number {
  if (buf.length === 0) return 0;
  let count = 1;
  for (let i = 0; i < buf.length; i += 1) {
    if (buf[i] === 0) return 0;
    if (buf[i] === 0x0a) count += 1;
  }
  return buf[buf.length - 1] === 0x0a ? count - 1 : count;
}

function collectWorktreeDiffSummarySync(worktreePath: string | null): WorktreeDiffSummaryView | null {
  if (!worktreePath || !existsSync(join(worktreePath, ".git"))) return null;
  const porcelain = runGitSyncQuiet(worktreePath, ["status", "--porcelain"]);
  if (porcelain === null) return null;
  if (porcelain.trim().length > 0) {
    const byPath = new Map<string, { added: number; deleted: number }>();
    const hasHead = runGitSyncQuiet(worktreePath, ["rev-parse", "--verify", "--quiet", "HEAD"]) !== null;
    const trackedRaw = runGitSyncQuiet(worktreePath, ["diff", "-z", "--numstat", hasHead ? "HEAD" : "--cached"]) ?? "";
    for (const s of parseNumstatZSync(trackedRaw)) {
      const prev = byPath.get(s.path);
      byPath.set(s.path, { added: (prev?.added ?? 0) + s.added, deleted: (prev?.deleted ?? 0) + s.deleted });
    }
    const untrackedRaw = runGitSyncQuiet(worktreePath, ["ls-files", "-z", "--others", "--exclude-standard"]) ?? "";
    for (const rel of untrackedRaw.split("\0").filter(Boolean)) {
      if (byPath.has(rel)) continue;
      try {
        const buf = readFileSync(join(worktreePath, rel));
        byPath.set(rel, { added: countBufLinesSync(buf), deleted: 0 });
      } catch {
        byPath.set(rel, { added: 0, deleted: 0 });
      }
    }
    let added = 0;
    let deleted = 0;
    for (const v of byPath.values()) {
      added += v.added;
      deleted += v.deleted;
    }
    return { worktreePath, scope: "working", files: byPath.size, added, deleted };
  }
  const baseRef =
    runGitSyncQuiet(worktreePath, ["rev-parse", "--verify", "--quiet", "refs/remotes/origin/main"]) !== null
      ? "refs/remotes/origin/main"
      : runGitSyncQuiet(worktreePath, ["rev-parse", "--verify", "--quiet", "refs/heads/main"]) !== null
        ? "refs/heads/main"
        : runGitSyncQuiet(worktreePath, ["rev-parse", "--verify", "--quiet", "refs/remotes/origin/master"]) !== null
          ? "refs/remotes/origin/master"
          : runGitSyncQuiet(worktreePath, ["rev-parse", "--verify", "--quiet", "refs/heads/master"]) !== null
            ? "refs/heads/master"
            : null;
  const baseSha = baseRef ? (runGitSyncQuiet(worktreePath, ["merge-base", baseRef, "HEAD"]) ?? "").trim() : "";
  const stats = baseSha ? parseNumstatZSync(runGitSyncQuiet(worktreePath, ["diff", "-z", "--numstat", baseSha, "HEAD"]) ?? "") : [];
  if (stats.length === 0) return { worktreePath, scope: "clean", files: 0, added: 0, deleted: 0 };
  let added = 0;
  let deleted = 0;
  for (const s of stats) {
    added += s.added;
    deleted += s.deleted;
  }
  return { worktreePath, scope: "branch", files: stats.length, added, deleted };
}

function oracleConclusion(c: CaseRecord, last: RoundRecord | null): string {
  const parsed = parseRoundResultJson(last?.result);
  if (parsed?.["result"] === "DECIDE" && typeof parsed["option_id"] === "string" && parsed["option_id"]) {
    return `DECIDE ${parsed["option_id"]}`;
  }
  return typeof parsed?.["result"] === "string" && parsed["result"] ? parsed["result"] : c.status.toUpperCase();
}

function buildGlobalPolicyPayload(
  globalPolicyPath: string,
  targetRoot: string | null,
): Record<string, unknown> {
  const repoHash = computePolicyFileHash(targetRoot ? resolveEffectiveRepoPolicyPath(targetRoot) : null);
  const base = { scope: "global", path: globalPolicyPath };
  if (!existsSync(globalPolicyPath)) {
    return { ok: true, ...base, exists: false, hash: null, hashes: { global: null, repo: repoHash }, layer: {} };
  }
  const parsed = parsePolicyOverlayFile(globalPolicyPath, "global");
  return parsed.ok
    ? {
        ok: true,
        ...base,
        exists: true,
        hash: parsed.sha256,
        hashes: { global: parsed.sha256, repo: repoHash },
        layer: parsed.overlay,
      }
    : {
        ok: false,
        ...base,
        exists: true,
        hashes: { global: computePolicyFileHash(globalPolicyPath), repo: repoHash },
        error: parsed.err.error,
      };
}

export function handleV1Status(
  args: ParsedArgs,
  ctx: CliRuntimeContext,
  cliVersion?: string,
): { readonly exitCode: number; readonly output: CliOutput; readonly plainText?: string } {
  const store = new SqliteV1Store(ctx.v1DbPath ?? defaultV1DbPath());
  try {
    const includeAll = boolFlag(args.flags, "all");
    const includePolicy = boolFlag(args.flags, "include-policy");
    const compact = boolFlag(args.flags, "compact");
    const requestedRepoRoot = stringFlag(args.flags, "repo-root");
    let resolvedRepoRoot: string | null = null;
    let repoFilter: string | null = null;
    try {
      resolvedRepoRoot = resolveRepoRoot(requestedRepoRoot ?? ctx.cwd);
      if (!includeAll) {
        repoFilter = parseRepoSlugFromUrl(
          resolveOriginUrl(resolvedRepoRoot),
          resolvePrimaryRepoName(resolvedRepoRoot),
        );
      }
    } catch {
      resolvedRepoRoot = null;
      repoFilter = null;
    }

    const allCases = store.listCases(repoFilter ? { repo: repoFilter, limit: 100 } : { limit: 100 });
    const tokenResolver = new LocalTranscriptTokenResolver();
    const arbitratedReviewIds = new Set(
      allCases
        .filter((c) => c.role === "oracle" && c.kind === "arbitrate" && c.planPath)
        .map((c) => c.planPath!),
    );
    const buildCommonCaseFields = (
      c: CaseRecord,
      last: RoundRecord | null,
      durationMs: number | null,
      totalTokens: number | null,
    ) => ({
      caseId: c.caseId,
      repo: c.repo,
      branch: c.branch,
      worktreePath: c.worktreePath,
      status: c.status,
      agent: last?.agent ?? null,
      model: last?.agent && last?.model ? `${last.agent}/${last.model}` : null,
      sameFamily: isSameFamilyReason(last?.reason),
      sessionId: last?.sessionId ?? null,
      terminalHandle: last?.terminalHandle ?? null,
      startedAt: last?.startedAt ?? c.createdAt,
      endedAt: last?.endedAt ?? null,
      durationMs,
      totalTokens,
      updatedAt: c.updatedAt,
    });

    const pipelineInputs: PipelineCaseInput[] = [];
    const reviewers = allCases
      .filter((c) => c.role === "reviewer")
      .map((c) => {
        const rounds = store.listRounds(c.caseId);
        const last = latestRound(rounds);
        const findings = store.listFindings(c.caseId);
        const reason = last?.reason ?? "";
        const isSkipped = c.status === "skipped";
        const durationMs = isSkipped ? null : computeRoundsDurationMs(rounds, { running: c.status === "running" });
        const tokInfo = isSkipped
          ? { caseTokens: null, roundTokens: rounds.map(() => null) }
          : tokenResolver.resolveCaseRoundTokens(c.worktreePath, rounds);
        const totalTokens = tokInfo.caseTokens;
        pipelineInputs.push({
          caseRecord: c,
          rounds,
          findings,
          caseTokens: totalTokens,
          roundTokens: tokInfo.roundTokens,
          sessionAliveByRound: rounds.map((r, idx) => idx === rounds.length - 1 && c.status === "running" && !r.endedAt),
        });
        return {
          ...buildCommonCaseFields(c, last, durationMs, totalTokens),
          round: c.round,
          arbitrated: arbitratedReviewIds.has(c.caseId),
          lastReviewedSha: c.lastReviewedSha,
          userSkipped: isSkipped && reason.startsWith("用户跳过"),
          openFindings: findings.filter((f) => f.status === "open" || f.status === "upheld").length,
          summary: extractReviewerSummary(last),
          reason: last?.reason?.trim() || null,
        };
      });

    const oracles = allCases
      .filter((c) => c.role === "oracle")
      .map((c) => {
        const rounds = store.listRounds(c.caseId);
        const last = latestRound(rounds);
        const findings = store.listFindings(c.caseId);
        const durationMs = computeRoundsDurationMs(rounds, { running: c.status === "running" });
        const tokInfo = tokenResolver.resolveCaseRoundTokens(c.worktreePath, rounds);
        const totalTokens = tokInfo.caseTokens;
        pipelineInputs.push({
          caseRecord: c,
          rounds,
          findings,
          caseTokens: totalTokens,
          roundTokens: tokInfo.roundTokens,
          sessionAliveByRound: rounds.map((r, idx) => idx === rounds.length - 1 && c.status === "running" && !r.endedAt),
        });
        const title =
          c.kind === "plan" && c.planPath
            ? basename(c.planPath)
            : c.kind === "arbitrate" && c.planPath
              ? `仲裁 ${c.planPath}`
              : last?.reason || c.caseId;
        return {
          ...buildCommonCaseFields(c, last, durationMs, totalTokens),
          kind: c.kind,
          title,
          conclusion: oracleConclusion(c, last),
          planPath: c.planPath,
          round: c.round,
          summary: extractOracleSummary(last, findings),
        };
      });
    const rawPipelines = buildWorktreePipelines(pipelineInputs);
    const pipelines = compact
      ? compactWorktreePipelines(rawPipelines, { activeRepoRoot: resolvedRepoRoot })
      : rawPipelines;

    const presence = store.getSetting("presence") === "resting" ? "resting" : "online";
    const paused = store.getSetting("paused") === "1";

    let policyPayload: Record<string, unknown> | undefined;
    let globalPolicyPayload: Record<string, unknown> | undefined;
    if (includePolicy) {
      const targetRoot = resolvedRepoRoot ?? (!requestedRepoRoot ? (allCases[0]?.worktreePath ?? null) : null);
      const loaded = targetRoot
        ? loadPolicy(targetRoot, ctx.env ? { env: ctx.env } : undefined)
        : loadPolicy(ctx.cwd, { ...(ctx.env ? { env: ctx.env } : {}), repoPolicyOverride: null });
      policyPayload = loaded.ok
        ? {
            ok: true,
            source: loaded.source,
            path: loaded.path,
            layers: loaded.layers,
            fieldSources: loaded.fieldSources,
            hashes: loaded.hashes,
            ...(loaded.warnings.length > 0 ? { warnings: loaded.warnings } : {}),
            policy: loaded.policy,
          }
        : { ok: false, source: loaded.source, path: loaded.path, error: loaded.error };
      const globalPolicyPath = resolveGlobalPolicyPath(ctx.env);
      if (globalPolicyPath) globalPolicyPayload = buildGlobalPolicyPayload(globalPolicyPath, targetRoot);
    }

    const lines: string[] = [
      `OwlGate status (${repoFilter ?? "all repos"}) | presence=${presence} | paused=${paused}`,
      "",
      `Reviewer (${reviewers.length}):`,
      ...(reviewers.length === 0
        ? ["  (none)"]
        : reviewers.map(
            (r) =>
              `  - ${r.branch ?? "-"} [${r.status}${r.sameFamily ? ", 同家族" : ""}] r${r.round} ${r.model ?? "-"} (${r.caseId})`,
          )),
      "",
      `Oracle (${oracles.length}):`,
      ...(oracles.length === 0
        ? ["  (none)"]
        : oracles.map(
            (o) => `  - [${o.kind}] ${o.planPath ?? o.branch ?? o.caseId} -> ${o.status} ${o.model ?? "-"} (${o.caseId})`,
          )),
    ];

    const worktreeDiff = collectWorktreeDiffSummarySync(resolvedRepoRoot);

    const res = okOutput("status", {
      ...(cliVersion ? { cliVersion } : {}),
      repo: repoFilter,
      repoRoot: resolvedRepoRoot,
      presence,
      paused,
      reviewers: compact ? [] : reviewers,
      oracles: compact ? [] : oracles,
      pipelines,
      ...(worktreeDiff ? { worktreeDiff } : {}),
      ...(policyPayload ? { policy: policyPayload } : {}),
      ...(globalPolicyPayload ? { globalPolicy: globalPolicyPayload } : {}),
    });
    return { ...res, plainText: `${lines.join("\n")}\n` };
  } finally {
    store.close();
  }
}

export function handleV1Report(
  args: ParsedArgs,
  ctx: CliRuntimeContext,
): { readonly exitCode: number; readonly output: CliOutput; readonly plainText?: string } {
  const sinceRaw = stringFlag(args.flags, "since");
  const sinceMs = sinceRaw ? Date.parse(sinceRaw) : Date.now() - 24 * 60 * 60 * 1000;
  if (sinceRaw && Number.isNaN(sinceMs)) {
    return errorOutput("report", "INVALID_SINCE", `Invalid --since ISO timestamp: "${sinceRaw}".`, 2);
  }
  const sinceIso = new Date(sinceMs).toISOString();

  const store = new SqliteV1Store(ctx.v1DbPath ?? defaultV1DbPath());
  try {
    const cases: readonly CaseRecord[] = store
      .listCases({ limit: 500 })
      .filter((c) => Date.parse(c.updatedAt) >= sinceMs);

    const reviews = cases.filter((c) => c.role === "reviewer");
    const oracles = cases.filter((c) => c.role === "oracle");

    const passed = reviews.filter((c) => c.status === "pass");
    const blocked = reviews.filter((c) => c.status === "block");
    const skipped = reviews.filter((c) => c.status === "skipped");
    const humanNeeded = cases.filter((c) => c.status === "human");
    const tampered = reviews.filter((c) => c.status === "tampered");

    const approvedPlanByBranch = new Map<string, string>();
    for (const c of store.listCases({ role: "oracle", kind: "plan", limit: 500 })) {
      if (c.status !== "approve" || !c.branch) continue;
      const key = `${c.repo}::${c.branch}`;
      if (!approvedPlanByBranch.has(key)) approvedPlanByBranch.set(key, c.caseId);
    }

    const sameFamilyCases: string[] = [];
    const skipDetails: Array<{ readonly caseId: string; readonly branch: string | null; readonly reason: string }> = [];
    const reviewPlanCoverage: Array<{
      readonly caseId: string;
      readonly branch: string | null;
      readonly planCaseId: string | null;
    }> = [];
    for (const c of reviews) {
      const rounds = store.listRounds(c.caseId);
      const last = latestRound(rounds);
      if (isSameFamilyReason(last?.reason)) sameFamilyCases.push(c.caseId);
      const planCaseId = c.branch ? (approvedPlanByBranch.get(`${c.repo}::${c.branch}`) ?? null) : null;
      reviewPlanCoverage.push({ caseId: c.caseId, branch: c.branch, planCaseId });
      if (c.status === "skipped") {
        skipDetails.push({
          caseId: c.caseId,
          branch: c.branch,
          reason: last?.reason ?? "用户跳过",
        });
      }
    }
    const plannedReviewsCount = reviewPlanCoverage.filter((r) => r.planCaseId !== null).length;

    const oracleSummary = oracles.map((c) => {
      const last = latestRound(store.listRounds(c.caseId));
      const parsed = parseRoundResultJson(last?.result);
      const softLanded = parsed?.["soft_landed"] === true;
      const rawMax = parsed?.["plan_max_rounds"];
      const planMaxRounds = typeof rawMax === "number" && Number.isInteger(rawMax) ? rawMax : null;
      const openWatchpoints =
        c.kind === "plan" && softLanded
          ? store
              .listFindings(c.caseId, "open")
              .filter((f) => f.severity === "blocker")
              .map((f) => ({ id: f.findingId, section: f.file, claim: f.claim }))
          : [];
      return {
        caseId: c.caseId,
        kind: c.kind,
        status: c.status,
        round: c.round,
        planMaxRounds,
        softLanded,
        advisoryWatchpointIds: openWatchpoints.map((w) => w.id),
        advisoryWatchpoints: openWatchpoints,
        target: c.planPath ?? c.branch ?? c.caseId,
        model: last?.agent && last?.model ? `${last.agent}/${last.model}` : null,
        updatedAt: c.updatedAt,
      };
    });

    const summary = {
      since: sinceIso,
      totalCases: cases.length,
      reviews: {
        total: reviews.length,
        passed: passed.length,
        blocked: blocked.length,
        skipped: skipped.length,
        tampered: tampered.length,
        sameFamilyFallbacks: sameFamilyCases.length,
        withApprovedPlan: plannedReviewsCount,
        withoutApprovedPlan: reviews.length - plannedReviewsCount,
      },
      planCoverage: reviewPlanCoverage,
      oracles: {
        total: oracles.length,
        plans: oracles.filter((c) => c.kind === "plan").length,
        decisions: oracles.filter((c) => c.kind === "decide").length,
        arbitrations: oracles.filter((c) => c.kind === "arbitrate").length,
      },
      humanNeeded: humanNeeded.map((c) => ({
        caseId: c.caseId,
        role: c.role,
        kind: c.kind,
        branch: c.branch,
        updatedAt: c.updatedAt,
      })),
      skips: skipDetails,
      oracleItems: oracleSummary,
    };

    const lines = [
      `OwlGate 简报（自 ${sinceIso}）`,
      `- Reviewer: 共 ${reviews.length} 次（PASS ${passed.length} / BLOCK ${blocked.length} / 跳过 ${skipped.length} / 篡改 ${tampered.length} / 同家族降级 ${sameFamilyCases.length}）`,
      `- 方案覆盖: 已审方案 ${plannedReviewsCount} / 未审方案 ${reviews.length - plannedReviewsCount}`,
      `- Oracle: 共 ${oracles.length} 次（方案 ${summary.oracles.plans} / 决策 ${summary.oracles.decisions} / 仲裁 ${summary.oracles.arbitrations}）`,
      ...oracleSummary
        .filter((o) => o.kind === "plan" && o.softLanded)
        .flatMap((o) => {
          const capLabel = o.planMaxRounds !== null ? `${o.round}/${o.planMaxRounds}` : `${o.round}`;
          return [
            `  · 软着陆方案 ${o.caseId}（${o.target}，第 ${capLabel} 轮，未闭环观察点 ${o.advisoryWatchpoints.length} 项）`,
            ...o.advisoryWatchpoints.map((w) => `    - [${w.id}]${w.section ? ` (${w.section})` : ""}: ${w.claim}`),
          ];
        }),
      `- 需人工介入: ${humanNeeded.length} 项`,
      ...reviewPlanCoverage.map((r) =>
        `  · ${r.branch ?? r.caseId}: ${r.planCaseId ? `已审方案 ${r.planCaseId}` : "未审方案"}`,
      ),
      ...skipDetails.map((s) => `  · 跳过 ${s.branch ?? s.caseId}: ${s.reason}`),
      ...humanNeeded.map((h) => `  · 待人处理 [${h.role}/${h.kind}] ${h.branch ?? h.caseId} (${h.caseId})`),
    ];

    const res = okOutput("report", summary);
    return { ...res, plainText: `${lines.join("\n")}\n` };
  } finally {
    store.close();
  }
}
