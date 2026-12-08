import { existsSync } from "node:fs";
import { basename } from "node:path";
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
import type { CaseRecord, RoundRecord } from "../../../ports/store.js";
import { boolFlag, errorOutput, okOutput, stringFlag, type ParsedArgs } from "../args.js";
import type { CliRuntimeContext } from "../context.js";

function latestRound(rounds: readonly RoundRecord[]): RoundRecord | null {
  return rounds.length > 0 ? (rounds[rounds.length - 1] ?? null) : null;
}

function isSameFamilyReason(reason: string | null | undefined): boolean {
  return Boolean(reason && reason.includes("同家族"));
}

function oracleConclusion(c: CaseRecord, last: RoundRecord | null): string {
  if (last?.result) {
    try {
      const parsed = JSON.parse(last.result) as { result?: string; option_id?: string };
      if (parsed.result === "DECIDE" && parsed.option_id) {
        return `DECIDE ${parsed.option_id}`;
      }
      if (parsed.result) return parsed.result;
    } catch {
    }
  }
  return c.status.toUpperCase();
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
    const reviewers = allCases
      .filter((c) => c.role === "reviewer")
      .map((c) => {
        const rounds = store.listRounds(c.caseId);
        const last = latestRound(rounds);
        const findings = store.listFindings(c.caseId);
        const reason = last?.reason ?? "";
        const sameFamily = isSameFamilyReason(reason);
        const userSkipped = c.status === "skipped" && reason.startsWith("用户跳过");
        const running = c.status === "running";
        const durationMs =
          c.status === "skipped" ? null : computeRoundsDurationMs(rounds, { running });
        const totalTokens =
          c.status === "skipped" ? null : tokenResolver.resolveCaseTokens(c.worktreePath, rounds);
        return {
          caseId: c.caseId,
          repo: c.repo,
          branch: c.branch,
          worktreePath: c.worktreePath,
          status: c.status,
          round: c.round,
          arbitrated: arbitratedReviewIds.has(c.caseId),
          lastReviewedSha: c.lastReviewedSha,
          agent: last?.agent ?? null,
          model: last?.agent && last?.model ? `${last.agent}/${last.model}` : null,
          sameFamily,
          userSkipped,
          sessionId: last?.sessionId ?? null,
          terminalHandle: last?.terminalHandle ?? null,
          startedAt: last?.startedAt ?? c.createdAt,
          endedAt: last?.endedAt ?? null,
          durationMs,
          totalTokens,
          openFindings: findings.filter((f) => f.status === "open" || f.status === "upheld").length,
          updatedAt: c.updatedAt,
        };
      });

    const oracles = allCases
      .filter((c) => c.role === "oracle")
      .map((c) => {
        const rounds = store.listRounds(c.caseId);
        const last = latestRound(rounds);
        const running = c.status === "running";
        const durationMs = computeRoundsDurationMs(rounds, { running });
        const totalTokens = tokenResolver.resolveCaseTokens(c.worktreePath, rounds);
        const title =
          c.kind === "plan" && c.planPath
            ? basename(c.planPath)
            : c.kind === "arbitrate" && c.planPath
              ? `仲裁 ${c.planPath}`
              : last?.reason || c.caseId;
        return {
          caseId: c.caseId,
          repo: c.repo,
          kind: c.kind,
          title,
          conclusion: oracleConclusion(c, last),
          branch: c.branch,
          worktreePath: c.worktreePath,
          status: c.status,
          planPath: c.planPath,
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
        };
      });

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
      if (globalPolicyPath) {
        const repoPolicyPath = targetRoot ? resolveEffectiveRepoPolicyPath(targetRoot) : null;
        const repoHash = computePolicyFileHash(repoPolicyPath);
        const exists = existsSync(globalPolicyPath);
        if (!exists) {
          globalPolicyPayload = {
            ok: true,
            scope: "global",
            path: globalPolicyPath,
            exists: false,
            hash: null,
            hashes: { global: null, repo: repoHash },
            layer: {},
          };
        } else {
          const parsedGlobal = parsePolicyOverlayFile(globalPolicyPath, "global");
          globalPolicyPayload = parsedGlobal.ok
            ? {
                ok: true,
                scope: "global",
                path: globalPolicyPath,
                exists: true,
                hash: parsedGlobal.sha256,
                hashes: { global: parsedGlobal.sha256, repo: repoHash },
                layer: parsedGlobal.overlay,
              }
            : {
                ok: false,
                scope: "global",
                path: globalPolicyPath,
                exists: true,
                hashes: { global: computePolicyFileHash(globalPolicyPath), repo: repoHash },
                error: parsedGlobal.err.error,
              };
        }
      }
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

    const res = okOutput("status", {
      ...(cliVersion ? { cliVersion } : {}),
      repo: repoFilter,
      repoRoot: resolvedRepoRoot,
      presence,
      paused,
      reviewers,
      oracles,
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
      let softLanded = false;
      let planMaxRounds: number | null = null;
      if (last?.result) {
        try {
          const parsed = JSON.parse(last.result) as {
            soft_landed?: unknown;
            plan_max_rounds?: unknown;
          };
          softLanded = parsed.soft_landed === true;
          if (typeof parsed.plan_max_rounds === "number" && Number.isInteger(parsed.plan_max_rounds)) {
            planMaxRounds = parsed.plan_max_rounds;
          }
        } catch {
          softLanded = false;
          planMaxRounds = null;
        }
      }
      const openWatchpoints =
        c.kind === "plan" && softLanded
          ? store
              .listFindings(c.caseId, "open")
              .filter((f) => f.severity === "blocker")
              .map((f) => ({
                id: f.findingId,
                section: f.file,
                claim: f.claim,
              }))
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
