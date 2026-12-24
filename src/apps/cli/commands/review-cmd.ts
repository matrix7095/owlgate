import { ReviewTiming } from "./review-timing.js";
import { createHash, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { CliOutput, ReviewerConclusion } from "../../../contracts/index.js";
import { formatReviewStatusDescription } from "../../../adapters/forge/status-port.js";
import { PicomatchGlobMatcher } from "../../../adapters/fs/l2-rules.js";
import { loadBundledL2Rules } from "../../../adapters/fs/policy.js";
import { loadRubricCatalog } from "../../../adapters/fs/rubrics.js";
import { isCommitAncestor, resolveCurrentBranch, resolveHeadSha, runGitRaw } from "../../../adapters/git/index.js";
import { defaultV1DbPath, resolveV1StateDir, SqliteV1Store, type CaseChange, type RecoveredInterruptedRound } from "../../../adapters/sqlite/store.js";
import { isOrcaSessionHandle, resolveOrcaCallerHandle } from "../../../kernel/orca-handle.js";
import { decodeRoundOutcome, encodeRoundResult } from "../../../kernel/round-outcome.js";
import { decide, resolveReviewConfig } from "../../../kernel/policy.js";
import { DEFAULT_WORKER_LIVENESS_MARGIN_MS, stepReviewLoop, type ReviewState } from "../../../kernel/review-loop.js";
import {
  assessRisk, collectUniqueMatchedPaths, formatRiskMatchesCompact, formatRiskMatchesInline, formatRiskRuleMatchInline,
  type RiskRuleMatch,
} from "../../../kernel/risk.js";
import { countNonGeneratedAddedLines, evaluateRubricPrechecks } from "../../../kernel/rubric-precheck.js";
import { enforceReviewerRubricSeverityCap, resolveEffectiveRubrics } from "../../../kernel/rubrics.js";
import { normalizeRepoPath } from "../../../kernel/utils.js";
import { formatWorkerTerminalTitle, reviewTabName } from "../../../kernel/worktree-badge.js";
import { acquireWorktreeBadge, settleWorktreeBadge } from "../worktree-badge-service.js";
import {
  buildReviewerSpec, reviewDiffMode, enforceRoundConvergenceFreeze, filterAlreadyOverruledFindings, formatFindingsForDisplay,
  hydratePriorBlockerAcceptanceCriteria, resolveFindingPathForDiff, validateReviewerConclusionSemantics, type OverruledFindingContext,
} from "../../../kernel/roles.js";
import type { ForgePort } from "../../../ports/forge.js";
import type { CaseRecord, RoundRecord } from "../../../ports/store.js";
import { boolFlag, errorOutput, okOutput, stringFlag, type ParsedArgs } from "../args.js";
import type { CliRuntimeContext } from "../context.js";
import { ORCA_TERMINAL_REQUIRED_MSG } from "../text-format.js";
import { computeIncrementalDeltaSinceReviewed, findCleanSyncPassedCase, findEffectiveLatestReviewCase, isRenamedWorktreeLineage, runPinnedDiff } from "../../shared/clean-sync.js";
import { findNamedPlan, inspectPlanGate, verifyPlanCommits, hasPlanReceipt, ownerRequired, planStillHolds, PLAN_RECOVERY, PLAN_UNAVAILABLE } from "../../shared/plan-evidence.js";
import { judgedUnderScope, readProjectScope, scopeBasis, scopeProblem } from "../../shared/project-scope.js";
import { checkGateInitiationWithDb } from "./guidance-cmd.js";
import { arbitrationPublishNote, failReview, FIX_BLOCKERS, publishNote, reviewProgress, trackingLine, SKIP_ESCAPE_COMMAND, withSkipFooter } from "./review-output.js";
import { runOracleArbitration } from "./oracle-cmd.js";
import {
  closeCaseTerminals, collectRangeChangedFiles, collectRangeSurvivingPaths, collectTerminalDispatchIds, countDecidedArbitrations,
  discoverAvailableModels, resolveApprovedPlanPath, hashPromptTemplate, isWorkerHandleAlive, isWorktreeTampered, loadPolicyForRef, loadReviewerPromptTemplate, makeCaseRecord,
  makeRoundRecord, mergeFindings, parseTimeoutFlag, PAUSED, resolveAuthor, resolveForgeSafe, resolveModelCatalogStateDir, resolveOrcaPort, resolvePolicyDiffForRange,
  resolveReviewBaseDetails, runWorkerSessionLoop, stopRecoveredInterruptedWorkers, teardownAndDrainWorker, teardownWorker, tryResolveRepoContext, type SessionBase, writeCommitStatusSafe,
} from "./review-helpers.js";

export interface ReviewCommandResult { readonly exitCode: number; readonly output: CliOutput; readonly plainText?: string; }

const OVERRULED_LOOKBACK_MS = 14 * 24 * 60 * 60 * 1000;
/** Reviewers may write a finding's file as `src/a.ts`, `./src/a.ts` or an absolute path; compare all of them as one repo path. */
const findingPath = (repoRoot: string, file: string | null): string | null => {
  const resolved = resolveFindingPathForDiff(file, repoRoot);
  return resolved.status === "relative" ? resolved.path : resolved.status === "empty" ? null : normalizeRepoPath(file!);
};

function formatRiskMatchDetailLines(heading: string, matches: readonly RiskRuleMatch[]): readonly string[] {
  if (matches.length === 0) return [];
  return [
    heading,
    ...matches.map((m) => `  - ${m.id}: ${m.reason}${m.matchedPaths.length > 0 ? ` [${m.matchedPaths.join(", ")}]` : ""}`),
  ];
}

function collectOverruledContext(
  store: SqliteV1Store, repoRoot: string, repo: string, branch: string, worktreePath: string,
  baseSha: string, headSha: string, hasExplicitBase: boolean, reusableCaseId: string | null, changedPathSet: ReadonlySet<string>,
  sameScope: (c: CaseRecord) => boolean,
) {
  const caseOverruledIds = new Set<string>(), caseOverruledById = new Map<string, OverruledFindingContext>();
  const seenKeys = new Set<string>(), out: OverruledFindingContext[] = [], cutoffMs = Date.now() - OVERRULED_LOOKBACK_MS;
  const toCtx = (f: ReturnType<SqliteV1Store["listFindings"]>[number]): OverruledFindingContext =>
    ({ id: f.findingId, severity: f.severity, file: f.file, line: f.line, claim: f.claim, rulingReason: f.rulingReason });
  const push = (ctx: OverruledFindingContext) => {
    if (out.length >= 30) return;
    const key = `${findingPath(repoRoot, ctx.file) ?? ""}::${ctx.claim.trim().toLowerCase()}`;
    if (!seenKeys.has(key)) { seenKeys.add(key); out.push(ctx); }
  };
  if (reusableCaseId) {
    for (const f of store.listFindings(reusableCaseId, "overruled")) { const c = toCtx(f); caseOverruledIds.add(f.findingId); caseOverruledById.set(f.findingId, c); push(c); }
  }
  const byBr = store.listCases({ role: "reviewer", kind: "review", repo, branch, limit: 5 });
  const seenIds = new Set(byBr.map((c) => c.caseId));
  const renamed = store.listCases({ role: "reviewer", kind: "review", repo, worktreePath, limit: 5 }).filter((c) => !seenIds.has(c.caseId) && isRenamedWorktreeLineage(repoRoot, c, headSha));
  for (const prev of [...byBr, ...renamed]) {
    const sameOrAnc = prev.baseSha === baseSha || (!hasExplicitBase && Boolean(prev.baseSha && isCommitAncestor(repoRoot, prev.baseSha, baseSha)));
    const updatedMs = Date.parse(prev.updatedAt);
    if (prev.caseId === reusableCaseId || !sameOrAnc || !sameScope(prev) || (Number.isFinite(updatedMs) && updatedMs < cutoffMs)) continue;
    for (const f of store.listFindings(prev.caseId, "overruled")) { const nf = findingPath(repoRoot, f.file); if (nf === null || changedPathSet.has(nf)) push(toCtx(f)); }
  }
  return { overruledContext: out, caseOverruledIds, caseOverruledById };
}

const reviewChanged = (caseId: string, message = "Review state changed while its result was being saved. Inspect the latest case before retrying.", details: Record<string, unknown> = {}) =>
  errorOutput("review", "REVIEW_CHANGED", message, 2, `owlgate why ${caseId}`, { caseId, ...details });

export async function handleReview(args: ParsedArgs, ctx: CliRuntimeContext): Promise<ReviewCommandResult> {
  const progress = reviewProgress(args.json ? undefined : (ctx.progress ?? ctx.reviewProgress));
  progress("Checking review prerequisites");
  const gate = checkGateInitiationWithDb(ctx);
  if (!gate.allowed) return failReview("RECURSIVE_GATE_BLOCKED", gate.reason, 2);
  const parsedTimeout = parseTimeoutFlag(args.flags.get("timeout"));
  if (!parsedTimeout.ok) return failReview("INVALID_TIMEOUT", parsedTimeout.message, 2);
  const syncOnly = boolFlag(args.flags, "sync-only");
  const syncMiss = (reason: string, next = "owlgate why HEAD") => errorOutput("review", "SYNC_UNAVAILABLE",
    "Cannot publish an existing PASS (" + reason + "). No review started.", 2, next, { reason });
  if (args.flags.has("sync-only") && (!syncOnly || ["skip", "force", "reason"].some(k => args.flags.has(k)) ||
      (args.flags.has("pr") && args.flags.has("base")) ||
      ["base", "pr"].some(k => args.flags.has(k) && !stringFlag(args.flags, k)?.trim()))) {
    return errorOutput("review", "INVALID_ARGUMENT", "Use --sync-only with at most one of --base or --pr and without --skip, --reason or --force.", 2, "owlgate review --help");
  }
  const isSkip = boolFlag(args.flags, "skip"), skipReason = isSkip ? stringFlag(args.flags, "reason")?.trim() : undefined;
  if (isSkip && !skipReason) return failReview("SKIP_REASON_REQUIRED", "`owlgate review --skip` requires non-empty `--reason <text>`.", 2);
  const repoCtx = tryResolveRepoContext(stringFlag(args.flags, "repo-root") ?? ctx.cwd);
  if (!repoCtx.ok) return failReview("COMMAND_ERROR", repoCtx.message, 10);
  const { repoRoot, worktreePath, repo, branch } = repoCtx;
  const dbPath = ctx.v1DbPath ?? defaultV1DbPath();
  let lazyStore = null as SqliteV1Store | null, storeRecovered = false;
  const recoveredOrphans: RecoveredInterruptedRound[] = [];
  const getStore = (): SqliteV1Store => (lazyStore ??= new SqliteV1Store(dbPath, { readOnly: syncOnly }));
  const ensureRecoveredStore = (): SqliteV1Store => {
    const s = getStore();
    if (!storeRecovered) {
      recoveredOrphans.push(...s.recoverInterruptedCases());
      storeRecovered = true;
    }
    return s;
  };
  const { orca, isFake } = resolveOrcaPort(ctx, repoRoot);
  const flushRecoveredOrphans = (): Promise<void> =>
    recoveredOrphans.length > 0 ? stopRecoveredInterruptedWorkers(orca, recoveredOrphans.splice(0)) : Promise.resolve();
  let forgePromise: Promise<ForgePort> | null = null;
  const getForge = (): Promise<ForgePort> => (forgePromise ??= resolveForgeSafe(ctx, repoRoot));
  const cliVersion = ctx.cliVersion ?? null;

  const recordInstant = (
    caseId: string, status: CaseRecord["status"], round: number, headSha: string, reason: string,
    opts: { baseSha?: string | null; lastReviewedSha?: string | null; from?: CaseRecord | null; now?: string; ruleIndex?: number | null; result?: string | null } = {},
  ): boolean => {
    const s = ensureRecoveredStore(), now = opts.now ?? new Date().toISOString();
    const next = makeCaseRecord({
      caseId, role: "reviewer", kind: "review", repo, branch, worktreePath, status, round,
      baseSha: opts.baseSha !== undefined ? opts.baseSha : (opts.from?.baseSha ?? null),
      lastReviewedSha: opts.lastReviewedSha !== undefined ? opts.lastReviewedSha : headSha,
      planPath: opts.from?.planPath ?? null, planHash: opts.from?.planHash ?? null,
      createdAt: opts.from?.createdAt ?? now, updatedAt: now,
    });
    return s.commitCase({ expected: opts.from ?? null, next, round: makeRoundRecord({
      caseId, round, headSha, trigger: "manual", ruleIndex: opts.ruleIndex ?? null, reason, cliVersion,
      result: opts.result ?? null, startedAt: now, endedAt: now,
    }) });
  };

  try {
    const headSha = resolveHeadSha(repoRoot);
    const planGate = inspectPlanGate(repoRoot, headSha);
    if (planGate.kind === "unknown") return errorOutput("review", "PLAN_POLICY_UNAVAILABLE", PLAN_UNAVAILABLE, 2, "owlgate doctor");
    if (planGate.kind === "owner") return errorOutput("review", "SCOPE_OWNER_REQUIRED", ownerRequired(planGate), 3, "owlgate why HEAD");
    if (isSkip) {
      if (planGate.kind === "required") return errorOutput("review", "PLAN_REVIEW_REQUIRED", PLAN_RECOVERY, 2, "owlgate review");
      const s = getStore();
      const skipDesc = `User skipped: ${skipReason!}`, result = encodeRoundResult({ skipped: true, reason: skipReason });
      let existing: CaseRecord | null, caseId: string;
      // The owner's skip always wins: if the case moved on in between, skip what it is now.
      do {
        existing = s.findLatestCase({ role: "reviewer", kind: "review", repo, branch });
        caseId = existing?.caseId ?? `rev-${randomUUID().slice(0, 8)}`;
      } while (!recordInstant(caseId, "skipped", (existing?.round ?? 0) + 1, headSha, skipDesc, { from: existing, result }));
      if (existing) await closeCaseTerminals(s, orca, existing.caseId);
      const forgeStatus = await writeCommitStatusSafe(await getForge(), headSha, "success", skipDesc);
      return { ...okOutput("review", { caseId, status: "skipped", headSha, description: skipDesc, forgeStatus }), plainText: `owlgate review: ${skipDesc} (${caseId}, ${headSha.slice(0, 7)})\n` };
    }

    const hasDb = existsSync(dbPath);
    if (syncOnly && !hasDb) return syncMiss("no_history");
    if (hasDb && getStore().getSetting("paused") === "1") return failReview("PAUSED", "OwlGate dispatches are paused.", 2);
    if (runGitRaw(repoRoot, ["status", "--porcelain"]).trim().length > 0) return failReview("DIRTY_WORKTREE", "Working tree is not clean.", 2);
    let explicitBase = stringFlag(args.flags, "base");
    const prRef = stringFlag(args.flags, "pr");
    if (!explicitBase && prRef) {
      if (syncOnly && !/^[1-9]\d*$/.test(prRef)) return syncMiss("invalid_pr_number");
      const pr = await (await getForge()).getPullRequest(prRef).catch(() => null);
      if (syncOnly && (!pr || pr.number !== prRef || pr.state !== "open" || pr.headSha !== headSha ||
          !pr.baseBranch || !pr.baseSha || !/^[0-9a-f]{40}(?:[0-9a-f]{24})?$/.test(pr.baseSha))) return syncMiss("unverified_pr");
      explicitBase = syncOnly ? pr?.baseSha : pr?.baseBranch;
    }
    const derived = resolveReviewBaseDetails(repoRoot, headSha, explicitBase, branch);
    const { baseSha: resolvedBaseSha, usedRollingParentFallback } = planGate.kind === "required" && !explicitBase
      ? { baseSha: planGate.baseSha, usedRollingParentFallback: false } : derived;
    if (!resolvedBaseSha) return failReview("BASE_UNRESOLVABLE", "Cannot determine the base commit for the diff.", 2);

    if (planGate.kind === "required" && resolvedBaseSha !== planGate.baseSha) {
      return errorOutput("review", "PLAN_BASE_MISMATCH", "Review the full default-branch range without --base or --pr.", 2, "owlgate review", { expectedBase: planGate.baseSha });
    }
    const envOpt = ctx.env ? { env: ctx.env } : undefined;
    const loadedPolicy = loadPolicyForRef(repoRoot, headSha, envOpt);
    if (!loadedPolicy.ok) return failReview("POLICY_CONFIG_ERROR", loadedPolicy.error, 2, { path: loadedPolicy.path, issues: loadedPolicy.issues });
    const policy = loadedPolicy.policy;
    const reviewCfg = resolveReviewConfig(policy);
    const timeoutMinutes = parsedTimeout.minutes ?? reviewCfg.timeout_minutes;
    const explicitFrom = stringFlag(args.flags, "from"), fromTerminal = resolveOrcaCallerHandle(ctx.env ?? process.env, explicitFrom);
    const canDispatch = isFake || Boolean(fromTerminal);

    if (hasDb && canDispatch && !syncOnly) ensureRecoveredStore();
    const observed = hasDb ? getStore().findLatestCase({ repo, branch, worktreePath, kind: "review" }) : null;
    const latestBranchCase = hasDb ? findEffectiveLatestReviewCase(getStore(), repoRoot, { repo, branch, worktreePath, headSha }) : null;
    const hasExplicitBase = Boolean(explicitBase);
    const identity = { repoRoot, repo, branch, stateDir: resolveV1StateDir(ctx), ...(ctx.env ? { env: ctx.env } : {}) }, projectScope = readProjectScope(repoRoot);
    const priorHolds = latestBranchCase !== null && judgedUnderScope(identity, getStore().getRound(latestBranchCase.caseId, latestBranchCase.round), projectScope);
    let reusableCase: CaseRecord | null = null, baseSha = resolvedBaseSha;
    if (planGate.kind !== "required" && priorHolds && latestBranchCase?.status === "block" && latestBranchCase.baseSha) {
      if (latestBranchCase.baseSha === resolvedBaseSha) reusableCase = latestBranchCase;
      else if (!hasExplicitBase && latestBranchCase.lastReviewedSha && isCommitAncestor(repoRoot, latestBranchCase.baseSha, resolvedBaseSha) && isCommitAncestor(repoRoot, latestBranchCase.lastReviewedSha, headSha)) {
        reusableCase = latestBranchCase; baseSha = usedRollingParentFallback ? latestBranchCase.baseSha : resolvedBaseSha;
      }
    }

    const changedFiles = collectRangeChangedFiles(repoRoot, baseSha, headSha), changedPaths = changedFiles.map((f) => f.path);
    const changedPathSet = new Set(changedPaths.map(normalizeRepoPath).filter(Boolean));
    const glob = new PicomatchGlobMatcher(), policyDiff = resolvePolicyDiffForRange(repoRoot, baseSha, headSha, undefined, envOpt);
    const basePolicyForRef = loadPolicyForRef(repoRoot, baseSha, envOpt);
    const trustedGeneratedPaths = basePolicyForRef.ok ? resolveReviewConfig(basePolicyForRef.policy).generated_paths : [];
    let l2Rules: ReturnType<typeof loadBundledL2Rules>;
    try { l2Rules = loadBundledL2Rules(repoRoot); }
    catch (err) { return failReview("L2_RULES_INVALID", err instanceof Error ? err.message : String(err), 2); }
    const risk = assessRisk({ changedPaths, ...(policyDiff ? { policyDiff } : {}) }, l2Rules, glob);
    const preDecision = decide(policy, {
      event: "manual", changedFiles, planRequired: planGate.kind === "required", risk: risk.tier, riskAssessment: risk, authorAgent: null, authorFamily: null, available: [], reviewState: null,
      extraGeneratedPaths: trustedGeneratedPaths,
    }, glob);
    const proof = planGate.kind === "required" && preDecision.action !== "human" ? verifyPlanCommits(identity, getStore(), planGate) : null;
    if (planGate.kind === "required" && preDecision.action !== "human" && (!proof || preDecision.action === "skip")) {
      return errorOutput("review", "PLAN_REQUIRED", PLAN_RECOVERY, 2, "owlgate oracle plan <file>", { headSha, policySha: planGate.policySha });
    }
    if (proof && priorHolds && planGate.kind === "required" && latestBranchCase?.status === "block" && latestBranchCase.lastReviewedSha &&
      latestBranchCase.planHash === proof.receipt.planHash && isCommitAncestor(repoRoot, latestBranchCase.lastReviewedSha, headSha) &&
      hasPlanReceipt(identity, getStore(), { ...planGate, headSha: latestBranchCase.lastReviewedSha }, latestBranchCase)) {
      reusableCase = latestBranchCase;
    }
    const now = new Date().toISOString(), caseId = reusableCase?.caseId ?? `rev-${randomUUID().slice(0, 8)}`;

    if (preDecision.action === "skip" || preDecision.action === "human") {
      if (syncOnly) return preDecision.action === "human"
        ? errorOutput("review", "SYNC_OWNER_REQUIRED", "The current policy requires human review.", 3, "owlgate policy test --explain")
        : syncMiss("policy_skip");
      const s = ensureRecoveredStore(), nextRound = (reusableCase?.round ?? 0) + 1;
      if (latestBranchCase?.status === "block") await closeCaseTerminals(s, orca, latestBranchCase.caseId);
      if (preDecision.action === "skip") {
        const desc = `Policy skip: ${preDecision.reason}`;
        if (!recordInstant(caseId, "skipped", nextRound, headSha, desc, { baseSha, from: reusableCase, now, ruleIndex: preDecision.ruleIndex, result: encodeRoundResult({ skipped: true, policySkip: true }) })) return reviewChanged(caseId);
        const forgeStatus = await writeCommitStatusSafe(await getForge(), headSha, "success", desc);
        return { ...okOutput("review", { caseId, status: "skipped", headSha, reason: preDecision.reason, forgeStatus }), plainText: `owlgate review: ${desc}\n` };
      }
      const blockingMatches = preDecision.riskMatches?.length
        ? preDecision.riskMatches
        : (risk.blockingMatches.length > 0 ? risk.blockingMatches : risk.matches);
      const matchedRuleIds = blockingMatches.map((m) => m.id);
      const matchedFiles = collectUniqueMatchedPaths(blockingMatches);
      const riskReasons = blockingMatches.length > 0 ? blockingMatches.map(formatRiskRuleMatchInline) : risk.reasons;
      const riskSummary = blockingMatches.length > 0 ? formatRiskMatchesInline(blockingMatches) : preDecision.reason;
      if (!recordInstant(caseId, "human", nextRound, headSha, preDecision.reason, {
        baseSha, lastReviewedSha: reusableCase?.lastReviewedSha ?? null, from: reusableCase, now, ruleIndex: preDecision.ruleIndex,
        result: encodeRoundResult({
          result: "ESCALATE_HUMAN",
          summary: riskSummary,
          risk: risk.tier,
          review_blocking: true,
          matched_rule_ids: matchedRuleIds,
          risk_reasons: riskReasons,
          risk_matches: blockingMatches,
          matched_files: matchedFiles,
        }),
      })) return reviewChanged(caseId);
      await settleWorktreeBadge(s, orca, { repoRoot, worktreePath, caseId, outcome: "human", round: nextRound }).catch(() => {});
      const statusDetail = matchedRuleIds.length > 0
        ? `Human review required (${matchedRuleIds.join(", ")}): ${matchedFiles.length > 0 ? matchedFiles.join(", ") : riskSummary}`
        : `Human review required: ${preDecision.reason}`;
      const forgeStatus = await writeCommitStatusSafe(await getForge(), headSha, "pending", formatReviewStatusDescription(statusDetail, caseId));
      return failReview(
        "ESCALATE_HUMAN",
        `Requires human review: ${preDecision.reason}`,
        3,
        {
          caseId, ruleIndex: preDecision.ruleIndex, risk: risk.tier, reviewBlocking: true,
          matchedRuleIds, riskRuleIds: matchedRuleIds, riskReasons, riskMatches: blockingMatches, matchedFiles, forgeStatus,
        },
        formatRiskMatchDetailLines("Matched L2 rules (hard block):", blockingMatches),
      );
    }

    const riskWarnings = risk.warningMatches;
    const riskWarningRuleIds = riskWarnings.map((m) => m.id);
    const riskWarningFiles = collectUniqueMatchedPaths(riskWarnings);
    const riskWarningReasons = riskWarnings.map(formatRiskRuleMatchInline);
    const riskWarningJsonFields = riskWarnings.length > 0
      ? {
          risk: risk.tier, reviewBlocking: false,
          riskRuleIds: riskWarningRuleIds, matchedRuleIds: riskWarningRuleIds,
          riskReasons: riskWarningReasons, riskWarnings, riskMatches: riskWarnings, matchedFiles: riskWarningFiles,
        }
      : {};
    const persistedRiskWarningFields = riskWarnings.length > 0
      ? {
          risk: risk.tier, review_blocking: false,
          matched_rule_ids: riskWarningRuleIds, risk_reasons: riskWarningReasons,
          risk_warnings: riskWarnings, risk_matches: riskWarnings, matched_files: riskWarningFiles,
        }
      : {};
    const riskWarningLines = formatRiskMatchDetailLines(
      `High-risk review warning (${risk.tier}: ${riskWarningRuleIds.join(", ")}):`,
      riskWarnings,
    );
    const riskWarningTextBlock = riskWarningLines.length > 0 ? `\n${riskWarningLines.join("\n")}` : "";
    const riskCliWarnings = [...(scopeProblem(projectScope) ? [scopeProblem(projectScope)!] : []), ...riskWarnings.map((m) => `High-risk review warning [${m.id}]: ${m.reason}${m.matchedPaths.length > 0 ? ` (${m.matchedPaths.join(", ")})` : ""}`)];
    const withRiskStatusPrefix = (summary: string): string =>
      riskWarningRuleIds.length > 0 ? `[Risk: ${riskWarningRuleIds.join(",")}] ${summary}` : summary;

    const syncFingerprint = (template: string, docs: ReturnType<typeof loadRubricCatalog>["docs"]) =>
      createHash("sha256").update(JSON.stringify([cliVersion, policy, basePolicyForRef.ok ? basePolicyForRef.policy : null,
        l2Rules, template, docs, proof?.receipt])).digest("hex");
    const forceReview = boolFlag(args.flags, "force");
    const trySyncExisting = async (ruleIndex: number | null): Promise<ReviewCommandResult | null> => {
      if (!forceReview && priorHolds && (!hasExplicitBase || syncOnly) && latestBranchCase?.status === "pass" && latestBranchCase.lastReviewedSha === headSha && latestBranchCase.baseSha === baseSha &&
        (planGate.kind !== "required" || hasPlanReceipt(identity, getStore(), planGate, latestBranchCase))) {
        const forge = await getForge();
        if (syncOnly) {
          const c = latestBranchCase, db = getStore();
          const latest = db.findLatestCase({ repo, branch, kind: "review" });
          if (!branch || branch === "HEAD" || c.worktreePath !== worktreePath || latest?.caseId !== c.caseId ||
              latest.round !== c.round || latest.status !== "pass" || latest.updatedAt !== c.updatedAt ||
              observed?.caseId !== c.caseId || isWorktreeTampered(repoRoot, headSha) || resolveCurrentBranch(repoRoot) !== branch)
            return syncMiss("scope_changed");
          const r = db.getRound(c.caseId, c.round), outcome = decodeRoundOutcome(r?.result);
          if (!r?.endedAt || !r.agent || r.headSha !== headSha || !outcome || outcome.baseSha !== baseSha ||
              outcome.skipped || outcome.carriedForwardFrom || outcome.verdict !== "PASS" ||
              !validateReviewerConclusionSemantics(outcome.reviewerConclusion, headSha).ok)
            return syncMiss("unverified_round", c.status === "pass" && outcome?.verdict === "BLOCK" ? "owlgate review" : undefined);
          const catalog = loadRubricCatalog({ repoRoot, repoMode: "git_ref", gitRef: baseSha, ...(ctx.env ? { env: ctx.env } : {}) });
          if (!basePolicyForRef.ok || outcome.syncFingerprint !== syncFingerprint(loadReviewerPromptTemplate(repoRoot, projectScope), catalog.docs))
            return syncMiss("policy_or_evidence_changed");
        }
        const scope = { kind: "already_passed", priorSha: headSha, fileCount: 0, reason: "The same commit and base already passed. No new review is needed." };
        progress(scope.reason);
        const forgeStatus = await writeCommitStatusSafe(forge, headSha, "success", formatReviewStatusDescription(withRiskStatusPrefix("Review passed (status synced)"), latestBranchCase.caseId));
        if (syncOnly && !forgeStatus.written) return errorOutput("review", "SYNC_PUBLISH_FAILED",
          "Local PASS verified. Commit status not published.", 10, "owlgate doctor", { caseId: latestBranchCase.caseId, headSha, forgeStatus });
        const shortSha = headSha.slice(0, 7);
        return {
          ...okOutput("review", { caseId: latestBranchCase.caseId, round: latestBranchCase.round, verdict: "PASS", headSha, scope, alreadyPassed: true, ...(proof ? { planEvidence: proof.receipt } : {}), ...riskWarningJsonFields, summary: `Commit ${shortSha} already passed review (${latestBranchCase.caseId}).${forgeStatus.written ? " Synced forge status." : " " + publishNote(forgeStatus).trim()}`, findings: [], resolvedPriorIds: [], forgeStatus }, riskCliWarnings.length > 0 ? riskCliWarnings : undefined),
          plainText: `owlgate review: PASS (${latestBranchCase.caseId}, already reviewed ${shortSha})${riskWarningTextBlock}${publishNote(forgeStatus)}\n`,
        };
      }
      if (syncOnly) return syncMiss(!latestBranchCase ? "no_review" : latestBranchCase.status !== "pass" ? "latest_not_pass"
        : latestBranchCase.lastReviewedSha !== headSha ? "head_changed" : latestBranchCase.baseSha !== baseSha ? "base_changed" : !priorHolds ? "project_scope_changed" : "plan_receipt_invalid");
      if (proof || !hasDb || forceReview || reusableCase || !priorHolds) return null;
      const carry = findCleanSyncPassedCase({
        repoRoot, store: getStore(), repo, branch, worktreePath, baseSha, headSha, riskTier: risk.tier,
        usedRollingParentFallback, hasExplicitBase, policy, event: "manual", extraGeneratedPaths: trustedGeneratedPaths, glob,
      });
      if (!carry?.passedCase.lastReviewedSha) return null;
      ensureRecoveredStore();
      const fromCase = carry.passedCase, fromId = fromCase.caseId, fromSha = carry.passedCase.lastReviewedSha, fromSha7 = fromSha.slice(0, 7);
      const carryRound = fromCase.round + 1;
      const carrySummary = carry.reason === "clean_sync_empty_diff_landed"
        ? `Carried forward PASS from ${fromId} (${fromSha7}); branch diff against base is empty (already landed).`
        : carry.reason === "clean_sync_incremental_policy_skip"
          ? `Carried forward PASS from ${fromId} (${fromSha7}); incremental delta (${carry.sourceFileCount} file(s)) matches policy skip rule.`
          : carry.reason === "clean_sync_pure_additive_conflict"
            ? `Carried forward PASS from ${fromId} (${fromSha7}); pure-additive test/doc conflict verified across ${carry.sourceFileCount} non-generated file(s).`
            : `Carried forward PASS from ${fromId} (${fromSha7}); ${carry.sourceFileCount} non-generated file(s) identical.`;
      const carryReason = carry.reason === "clean_sync_empty_diff_landed"
        ? `Branch diff empty after sync; carried forward pass from ${fromId} (${fromSha7})`
        : carry.reason === "clean_sync_incremental_policy_skip"
          ? `Incremental delta matched policy skip rule; carried forward pass from ${fromId} (${fromSha7})`
          : carry.reason === "clean_sync_pure_additive_conflict"
            ? `Pure-additive test/doc conflict verified; carried forward pass from ${fromId} (${fromSha7})`
            : `Source patch unchanged after sync; carried forward pass from ${fromId} (${fromSha7})`;
      const scope = { kind: "carried_forward", priorSha: fromSha, fileCount: 0, reason: carrySummary };
      progress(scope.reason);
      if (!recordInstant(fromId, "pass", carryRound, headSha, carryReason, {
        baseSha, from: fromCase, now, ruleIndex,
        result: encodeRoundResult({
          verdict: "PASS", head_sha: headSha, summary: carrySummary, findings: [], resolved_prior_ids: [],
          carried_forward_from: fromId, carried_forward_from_sha: fromSha, carry_reason: carry.reason,
          project_scope: scopeBasis(projectScope),
        }),
      })) return reviewChanged(fromId);
      const forgeStatus = await writeCommitStatusSafe(await getForge(), headSha, "success", formatReviewStatusDescription(`carried forward from ${fromSha7}`, fromId));
      return {
        ...okOutput("review", { caseId: fromId, round: carryRound, verdict: "PASS", headSha, scope, carriedForward: true, carriedForwardFrom: fromId, carriedForwardFromSha: fromSha, carryReason: carry.reason, sourceFileCount: carry.sourceFileCount, summary: carrySummary, findings: [], resolvedPriorIds: [], forgeStatus }),
        plainText: `owlgate review: PASS (${fromId}, round ${carryRound}, ${headSha.slice(0, 7)} carried forward from ${fromSha7})${publishNote(forgeStatus, true)}\n`,
      };
    };

    const fastSynced = await trySyncExisting("ruleIndex" in preDecision ? preDecision.ruleIndex : null);
    if (fastSynced) return fastSynced;
    if (!canDispatch) return failReview("NO_ORCA_TERMINAL", ORCA_TERMINAL_REQUIRED_MSG, 2);

    const store = ensureRecoveredStore();
    await flushRecoveredOrphans();
    if (latestBranchCase?.status === "block" && !reusableCase) await closeCaseTerminals(store, orca, latestBranchCase.caseId);
    progress(`Checking models for ${changedPaths.length} changed file(s) at ${headSha.slice(0, 7)}`);
    const [discovery, { authorAgent, authorFamily }] = await Promise.all([
      discoverAvailableModels(orca, { stateDir: resolveModelCatalogStateDir(ctx), supportedOnly: !isFake }),
      resolveAuthor({ ...ctx, orca }, explicitFrom),
    ]);
    const lastRound = reusableCase ? (store.listRounds(reusableCase.caseId).at(-1) ?? null) : null;
    const prevTerminalHandle = lastRound?.terminalHandle ?? null;
    const reviewerAlive = prevTerminalHandle ? await isWorkerHandleAlive(orca, prevTerminalHandle) : false;
    const maxConcurrentPerAgent = reviewCfg.max_concurrent_per_agent;
    const slotFreshWindowMs = timeoutMinutes * 60_000 + DEFAULT_WORKER_LIVENESS_MARGIN_MS;
    const freshCutoffIso = () => new Date(Date.now() - slotFreshWindowMs).toISOString();
    const getBusyAgents = (): ReadonlySet<string> => {
      recoveredOrphans.push(...store.recoverInterruptedCases());
      const active = store.countActiveRunningAgents(freshCutoffIso(), caseId);
      const busy = new Set<string>();
      for (const [ag, cnt] of active) if (cnt >= maxConcurrentPerAgent) busy.add(ag);
      return busy;
    };
    const decideWithBusy = (busyAgents: ReadonlySet<string>) => decide(policy, {
      event: "manual", changedFiles, planRequired: planGate.kind === "required", risk: risk.tier, riskAssessment: risk, authorAgent, authorFamily, available: discovery.available,
      unavailableAgents: discovery.unavailableAgents,
      reviewState: reusableCase ? { round: reusableCase.round, reviewerAlive, totalTokens: null, agent: lastRound?.agent ?? null, model: lastRound?.model ?? null } : null,
      busyAgents, extraGeneratedPaths: trustedGeneratedPaths,
    }, glob);
    let decision = decideWithBusy(getBusyAgents());
    await flushRecoveredOrphans();
    if (decision.action === "no_model" || decision.action !== "review") return failReview("NO_AVAILABLE_MODEL", decision.reason, 4, { role: decision.action === "no_model" ? decision.role : "reviewer" });
    if (decision.pick.catalogNote) progress(decision.pick.catalogNote);
    const forge = await getForge();

    const allReusable = reusableCase ? store.listFindings(reusableCase.caseId) : [];
    const activePrior = allReusable.filter((f) => f.status === "open" || f.status === "upheld");
    const { overruledContext, caseOverruledIds, caseOverruledById } = collectOverruledContext(
      store, repoRoot, repo, branch, worktreePath, baseSha, headSha, hasExplicitBase, reusableCase?.caseId ?? null, changedPathSet,
      (c) => judgedUnderScope(identity, store.getRound(c.caseId, c.round), projectScope),
    );
    const named = proof ? proof.plan : findNamedPlan(identity, store, baseSha, headSha);
    const latestApproved = named !== undefined ? named : store.findLatestCase({ role: "oracle", kind: "plan", repo, branch, worktreePath, status: "approve" }) ??
      store.listCases({ role: "oracle", kind: "plan", repo, worktreePath, status: "approve", limit: 10 }).find((c) => isRenamedWorktreeLineage(repoRoot, c, headSha)) ?? null;
    const approvedPlan = proof || (latestApproved && planStillHolds(identity, store, latestApproved, headSha)) ? latestApproved : null;
    const planAdvisoryWatchpoints = approvedPlan
      ? store.listFindings(approvedPlan.caseId, "open").filter((f) => f.severity === "blocker")
          .map((f) => ({ id: f.findingId, section: f.file, claim: f.claim, acceptanceCriteria: f.acceptanceCriteria ?? null }))
      : [];

    const { stateDir } = identity, template = loadReviewerPromptTemplate(repoRoot, projectScope);
    const approvedPlanPath = approvedPlan ? resolveApprovedPlanPath(stateDir, approvedPlan) : null;

    const pollIntervalMs = ctx.pollIntervalMs ?? 2_000;
    const loopCfg = { arbitrateAfter: reviewCfg.arbitrate_after, maxRounds: reviewCfg.max_rounds, rotateAfterRounds: reviewCfg.rotate_after_rounds, rotateAfterTokens: reviewCfg.rotate_after_tokens };
    const totalBudgetMs = Math.round(timeoutMinutes * 60_000);
    const slotDeadlineMs = Date.now() + totalBudgetMs;
    const timing = new ReviewTiming();
    timing.enter("queue");
    let waitedForSlot = false;
    let lastSlotProgressAt = 0;
    let lastSlotStatus: { readonly activeCount: number; readonly limit: number } | null = null;
    let loopState: ReviewState;
    let startStep: ReturnType<typeof stepReviewLoop>;
    let caseBaseRecord: CaseRecord;
    let round: number;
    while (true) {
      if (waitedForSlot && Date.now() >= slotDeadlineMs) {
        const suffix = lastSlotStatus ? ` (${lastSlotStatus.activeCount}/${lastSlotStatus.limit} active across worktrees)` : "";
        return failReview("REVIEW_TIMEOUT", `Timed out waiting for ${decision.pick.agent} concurrency slot${suffix}.`, 10, { caseId, agent: decision.pick.agent });
      }
      const candidateLoopState: ReviewState = {
        caseId, repo, branch, worktreePath, round: reusableCase?.round ?? 0, lastReviewedSha: reusableCase?.lastReviewedSha ?? null,
        lastVerdict: reusableCase ? "BLOCK" : null,
        openFindings: activePrior.map((f) => ({ id: f.findingId, severity: f.severity, file: f.file, line: f.line, claim: f.claim, status: f.status })),
        reviewer: prevTerminalHandle ? {
          agent: lastRound?.agent ?? decision.pick.agent, model: lastRound?.model ?? decision.pick.model,
          family: lastRound?.family ?? decision.pick.family, terminalHandle: prevTerminalHandle,
          sessionId: lastRound?.sessionId ?? null, dispatchId: lastRound?.orcaDispatchId ?? null,
        } : null,
        arbitrations: reusableCase ? countDecidedArbitrations(store, repo, reusableCase.caseId) : 0,
      };
      const nextStep = stepReviewLoop(candidateLoopState, { type: "start_round", headSha, reviewerAlive, totalTokens: null, selectedAgent: decision.pick.agent, selectedModel: decision.pick.model }, loopCfg);
      const nextRound = nextStep.nextState.round;
      const attemptNow = new Date().toISOString();
      const attemptRecord = makeCaseRecord({
        caseId, role: "reviewer", kind: "review", repo, branch, worktreePath, status: "running", round: nextRound, baseSha,
        lastReviewedSha: reusableCase?.lastReviewedSha ?? null,
        planPath: approvedPlan?.planPath ?? null,
        planHash: approvedPlan?.planHash ?? null,
        createdAt: reusableCase?.createdAt ?? now, updatedAt: attemptNow,
      });
      const slot = store.tryBeginRunningCaseWithSlot(attemptRecord, {
        agent: decision.pick.agent, maxConcurrentPerAgent, freshCutoffIso: freshCutoffIso(), observed,
      });
      if (slot.acquired) {
        loopState = nextStep.nextState;
        startStep = nextStep;
        round = nextRound;
        caseBaseRecord = attemptRecord;
        break;
      }
      waitedForSlot = true;
      if (slot.changedCaseId) return errorOutput("review", "REVIEW_CHANGED", "Review state changed while waiting. Inspect the latest case before retrying.", 2,
        `owlgate why ${slot.changedCaseId}`, { caseId: slot.changedCaseId });
      if (slot.busyCaseId) return errorOutput("review", "REVIEW_IN_PROGRESS", "A review is already running in this worktree.", 2,
        `owlgate why ${slot.busyCaseId}`, { caseId: slot.busyCaseId });
      lastSlotStatus = { activeCount: slot.activeCount, limit: slot.limit };
      if (isWorktreeTampered(repoRoot, headSha)) {
        return failReview("WORKTREE_TAMPERED", "Working tree or HEAD changed while waiting for review concurrency slot.", 5, { caseId, headSha });
      }
      const remainingMs = slotDeadlineMs - Date.now();
      if (remainingMs <= 0) {
        return failReview("REVIEW_TIMEOUT", `Timed out waiting for ${decision.pick.agent} concurrency slot (${slot.activeCount}/${slot.limit} active across worktrees).`, 10, { caseId, agent: decision.pick.agent });
      }
      const nowMs = Date.now();
      if (nowMs - lastSlotProgressAt >= 15_000) {
        progress(`Waiting for ${decision.pick.agent} review slot (${slot.activeCount}/${slot.limit} active across worktrees)`);
        lastSlotProgressAt = nowMs;
      }
      await new Promise<void>((r) => setTimeout(r, Math.min(pollIntervalMs, remainingMs)));
      const nextDecision = decideWithBusy(getBusyAgents());
      await flushRecoveredOrphans();
      if (nextDecision.action === "review") decision = nextDecision;
    }
    timing.enter();
    let badgeSettled = false, forgeFinalized = false, caseSettled = false;
    // A skip or another command can settle this case while the reviewer runs. Its result stands; ours is dropped.
    const settleCase = (next: CaseRecord, result: Pick<CaseChange, "round" | "findings"> = {}): boolean => {
      caseSettled = true;
      return store.commitCase({ expected: caseBaseRecord, next, ...result });
    };
    const releaseAcquiredSlot = (): boolean =>
      caseSettled || settleCase({ ...(reusableCase ?? { ...caseBaseRecord, status: "error" }), updatedAt: new Date().toISOString() });
    const superseded = async (record?: RoundRecord) => {
      caseSettled = badgeSettled = forgeFinalized = true;
      if (record) store.closeRound(record, " [superseded]");
      if (store.getCase(caseId)?.status !== "running") await settleWorktreeBadge(store, orca, { repoRoot, worktreePath, caseId, outcome: "clear", round }).catch(() => {});
      return reviewChanged(caseId, "This review was replaced while the reviewer was running. Its result was not recorded or published.", { round, headSha });
    };
    try {
      if (startStep.action.kind === "dispatch_new" && startStep.action.closePreviousTerminal) {
        await teardownWorker(orca, { dispatchIds: reusableCase ? collectTerminalDispatchIds(store, reusableCase.caseId, startStep.action.closePreviousTerminal) : [], terminalHandle: startStep.action.closePreviousTerminal, settled: false });
      }

    let initialDiff: string | null = null, incrementalDiff: string | null = null, incrementalChangedFiles: readonly string[] = [];
    let incrementalScope = false, effectiveLastReviewedSha: string | null = reusableCase?.lastReviewedSha ?? null;
    if (reusableCase?.lastReviewedSha && reusableCase.lastReviewedSha !== headSha) {
      const delta = reusableCase.baseSha && reusableCase.baseSha !== baseSha
        ? computeIncrementalDeltaSinceReviewed(repoRoot, reusableCase.baseSha, reusableCase.lastReviewedSha, baseSha, headSha, trustedGeneratedPaths, glob) : null;
      if (delta?.ok) { incrementalDiff = delta.diff; incrementalChangedFiles = delta.nonGeneratedFiles; }
      else { incrementalDiff = runPinnedDiff(repoRoot, reusableCase.lastReviewedSha, headSha); incrementalChangedFiles = collectRangeChangedFiles(repoRoot, reusableCase.lastReviewedSha, headSha).map((f) => f.path); }
    } else if (!proof && !reusableCase && priorHolds && !forceReview && !hasExplicitBase && !usedRollingParentFallback && !risk.reviewBlocking &&
      latestBranchCase?.status === "pass" && latestBranchCase.baseSha && latestBranchCase.lastReviewedSha && latestBranchCase.lastReviewedSha !== headSha &&
      isCommitAncestor(repoRoot, latestBranchCase.baseSha, baseSha) && isCommitAncestor(repoRoot, latestBranchCase.lastReviewedSha, headSha)) {
      const delta = computeIncrementalDeltaSinceReviewed(repoRoot, latestBranchCase.baseSha, latestBranchCase.lastReviewedSha, baseSha, headSha, trustedGeneratedPaths, glob);
      if (delta.ok && delta.nonGeneratedFiles.length > 0 && delta.diff.trim().length > 0) {
        incrementalScope = true; effectiveLastReviewedSha = latestBranchCase.lastReviewedSha; incrementalDiff = delta.diff; incrementalChangedFiles = delta.nonGeneratedFiles;
      }
    }
    if (!reusableCase && !incrementalScope) { try { initialDiff = runPinnedDiff(repoRoot, baseSha, headSha); } catch {} }

    const kind = reviewDiffMode({ round, lastReviewedSha: effectiveLastReviewedSha, incrementalScope });
    const previous = effectiveLastReviewedSha?.slice(0, 7);
    const scope = {
      kind, priorSha: kind === "full" ? null : effectiveLastReviewedSha,
      fileCount: kind === "full" ? changedPaths.length : incrementalChangedFiles.length,
      reason: kind === "re_review" ? `Re-review · verify prior blockers and changes since ${previous}.`
        : kind === "incremental" ? `Incremental review · ${previous} passed. Only subsequent changes need review.`
        : forceReview ? "Full review · requested with --force."
        : hasExplicitBase ? "Full review · an explicit comparison base was supplied."
        : "Full review · no eligible prior review covers this range.",
    };
    const trustedRubricPolicy = basePolicyForRef.ok ? basePolicyForRef.policy : policy;
    const rubricCatalog = loadRubricCatalog({ repoRoot, repoMode: "git_ref", gitRef: baseSha, ...(ctx.env ? { env: ctx.env } : {}) });
    const rawDiffForPrecheck = incrementalDiff ?? initialDiff;
    const unifiedDiffForPrecheck = rawDiffForPrecheck !== null ? rawDiffForPrecheck : undefined;
    const survivingCompanionPaths = collectRangeSurvivingPaths(repoRoot, baseSha, headSha);
    const prechecks = evaluateRubricPrechecks({
      docs: rubricCatalog.docs,
      stage: "review",
      ...(unifiedDiffForPrecheck !== undefined
        ? { unifiedDiff: unifiedDiffForPrecheck }
        : { addedLines: countNonGeneratedAddedLines(changedFiles, trustedGeneratedPaths, glob) }),
      companionPaths: survivingCompanionPaths,
      extraGeneratedPaths: trustedGeneratedPaths,
    }, glob);
    const resolvedRubrics = resolveEffectiveRubrics({
      policy: trustedRubricPolicy,
      catalog: rubricCatalog.docs,
      role: "reviewer",
      stage: "review",
      changedPaths: incrementalScope || reusableCase ? (incrementalChangedFiles.length > 0 ? incrementalChangedFiles : changedPaths) : changedPaths,
      round,
      precheckSkippedIds: prechecks.skippedIds,
      precheckSections: prechecks.sections,
    }, glob);
    const effectivePromptHash = hashPromptTemplate(resolvedRubrics.fingerprintSource ? `${template}\n<!--rubrics-->\n${resolvedRubrics.fingerprintSource}` : template);

    const previousPass = kind === "full" && latestBranchCase?.status === "pass" &&
      latestBranchCase.lastReviewedSha === headSha && latestBranchCase.baseSha === baseSha &&
      latestBranchCase.branch === branch && latestBranchCase.worktreePath === worktreePath &&
      latestBranchCase.planHash === caseBaseRecord.planHash ? latestBranchCase : null;
    const earlierCase = previousPass ?? (latestBranchCase?.status === "block" && !priorHolds ? latestBranchCase : null);
    const earlierFindings = earlierCase ? store.listFindings(earlierCase.caseId)
      .filter(f => f.status !== "overruled" && f.file && changedPathSet.has(findingPath(repoRoot, f.file) ?? ""))
      .slice(0, 12).map(f => ({ source: earlierCase.caseId, id: f.findingId, severity: f.severity,
        status: f.status, file: f.file, line: f.line, claim: f.claim.slice(0, 300) })) : [];
    const priorOpenBlockers = activePrior.filter((f) => f.severity === "blocker").map((f) => ({
      id: f.findingId, severity: f.severity, file: f.file, line: f.line, claim: f.claim,
      acceptanceCriteria: f.acceptanceCriteria ?? null, status: (f.status === "upheld" ? "upheld" : "open") as "open" | "upheld", rulingReason: f.rulingReason,
    }));
    const priorNonBlockers = allReusable.filter((f) => f.severity !== "blocker").map((f) => ({
      id: f.findingId, severity: f.severity, file: f.file, line: f.line, claim: f.claim, acceptanceCriteria: f.acceptanceCriteria ?? null,
    }));
    const reservedFindingIds = [...new Set([...allReusable.map((f) => f.findingId), ...caseOverruledIds])];

    const isReuse = startStep.action.kind === "dispatch_reuse";
    progress(`Round ${round} · ${decision.pick.agent}/${decision.pick.model} · ${isReuse ? "reuse session" : "new session"}`);
    progress(`${scope.reason} ${scope.fileCount} file(s) in the diff.`);
    if (riskWarnings.length > 0) progress(`High-risk review warning (${risk.tier}): ${formatRiskMatchesCompact(riskWarnings)}`);
    progress(trackingLine(caseId));
    const tab = reviewTabName(repo, caseId, store.listCases({ kind: "review", status: "running", sinceIso: freshCutoffIso() })
      .filter(c => c.caseId !== caseId).map(c => c.repo));
    const workerTitle = formatWorkerTerminalTitle("review", round, undefined, tab);
      const retainReviewer = async (dispatchId: string) => {
        if (orca.workerKeepOpen && !await orca.workerKeepOpen(dispatchId).catch(() => false)) {
          progress("Orca could not keep the reviewer tab open. A later review may start a new session.");
        }
      };
      const sessionDeadlineMs = waitedForSlot ? slotDeadlineMs : (Date.now() + totalBudgetMs);
      const failUnstarted = async (code: string, message: string, text: string, details: Record<string, unknown>, exitCode = 10) => {
        if (!releaseAcquiredSlot()) return await superseded();
        await settleWorktreeBadge(store, orca, { repoRoot, worktreePath, caseId, outcome: "clear", round }).catch(() => {});
        badgeSettled = true;
        await writeCommitStatusSafe(forge, headSha, "error", formatReviewStatusDescription(text, caseId)).catch(() => {});
        forgeFinalized = true;
        return failReview(code, message, exitCode, { caseId, round, ...details });
      };
      const timedOut = () => failUnstarted("REVIEW_TIMEOUT", `Reviewer timed out after ${timeoutMinutes}m.`, `Review timed out (${timeoutMinutes}m)`, { dispatchId: "" });
      if (waitedForSlot && Date.now() >= sessionDeadlineMs) return await timedOut();
      await acquireWorktreeBadge(store, orca, {
        repoRoot, worktreePath, caseId, stage: "review", round,
        timeoutMinutes: Math.max(1, Math.ceil((sessionDeadlineMs - Date.now()) / 60_000)),
      }).catch(() => {});
      await writeCommitStatusSafe(
        forge, headSha, "pending",
        formatReviewStatusDescription(`Reviewing R${round} · ${decision.pick.agent}/${decision.pick.model}`, caseId, decision.pick.crossFamily),
      );

      const renderSpec = (conclusionPath: string, retryErrors?: readonly string[], specId = caseId) => buildReviewerSpec({
          template, caseId: specId, round, baseSha, headSha, lastReviewedSha: effectiveLastReviewedSha,
          ...(incrementalScope ? { incrementalScope: true } : {}), changedFiles: changedPaths,
          ...(effectiveLastReviewedSha ? { incrementalChangedFiles } : {}), conclusionPath, approvedPlanPath,
          ...(planAdvisoryWatchpoints.length ? { planAdvisoryWatchpoints } : {}), priorFindings: priorOpenBlockers,
          earlierFindings, ...(reusableCase ? { reservedFindingIds } : {}), overruledFindings: overruledContext, initialDiff, incrementalDiff,
          extraGeneratedPaths: trustedGeneratedPaths, glob,
          ...(riskWarnings.length > 0 ? { riskWarnings } : {}),
          ...(resolvedRubrics.renderedSection ? { rubricsSection: resolvedRubrics.renderedSection } : {}),
          ...(retryErrors ? { retryErrors } : {}),
        });
      const session = await runWorkerSessionLoop<ReviewerConclusion>({
        orca, startWorker: async (req) => await orca.workerStart(req), store, repoRoot,
        roundDir: join(stateDir, "cases", caseId, `round-${round}`), caseId, round, headSha,
        trigger: "manual", ruleIndex: decision.ruleIndex, reason: decision.reason, pick: decision.pick,
        cliVersion, promptHash: effectivePromptHash, startedAt: now, fromTerminal, checkTamper: true,
        timeoutMinutes, deadlineMs: sessionDeadlineMs, pollIntervalMs, retrySeedPrefix: `${caseId}:${round}:${randomUUID().slice(0, 8)}`,
        workerTitle, progress, keepOpen: false, timing,
        initialTerminal: startStep.action.kind === "dispatch_reuse" ? startStep.action.terminalHandle : null,
        initialRunId: isReuse ? (lastRound?.orcaRunId ?? undefined) : undefined,
        initialSessionId: isReuse ? (lastRound?.sessionId ?? null) : null,
        missingConclusionError: (p) => `conclusion file missing at ${p}`,
        invalidJsonError: (msg) => `conclusion file is not valid JSON: ${msg}`,
        renderSpec,
        ...(kind === "full" && !forceReview && !hasExplicitBase && !prRef && round === 1 && !usedRollingParentFallback ? {
          recovery: {
            current: caseBaseRecord, stateDir, policy: JSON.stringify([policy, proof?.receipt, decision.pick]),
            render: (id, path) => renderSpec(path, undefined, id),
            clean: () => resolveCurrentBranch(repoRoot) === branch && !isWorktreeTampered(repoRoot, headSha),
          },
        } : {}),
        validateConclusion: (parsed) => validateReviewerConclusionSemantics(hydratePriorBlockerAcceptanceCriteria(parsed, priorOpenBlockers), headSha),
        canRetryInvalid: (retryCount, errors) => stepReviewLoop(loopState, { type: "conclusion_invalid", retryCount, errors }, loopCfg).action.kind === "retry_same_round",
      });

      const publish = async (state: "success" | "failure" | "error" | "pending", description: string) => {
        timing.enter("publish");
        const status = state === "success" && store.getSetting("paused") === "1"
          ? { written: false, kind: forge.kind, state, message: "OwlGate is paused. Run owlgate resume, then owlgate review --sync-only." } : await writeCommitStatusSafe(forge, headSha, state, description);
        timing.enter();
        forgeFinalized = true;
        try { store.recordPublishTime(caseId, round, timing.ms.publish!); } catch {}
        return status;
      };
      const stopOwnReviewer = (own: SessionBase, settled: boolean, dispatchIds = own.ownedDispatchIds) => teardownAndDrainWorker(orca, {
        dispatchIds, activeDispatchId: own.dispatchId, terminalHandle: own.terminalHandle, settled,
        runId: own.runId, fromTerminal, ownedDispatchIds: own.ownedDispatchIds, pollIntervalMs,
      });
      if (!session.ok) {
        timing.enter();
        const endIso = new Date().toISOString();
        if (session.kind === "budget_exhausted") return await timedOut();
        if (session.kind === "paused") return await failUnstarted("PAUSED", PAUSED, "OwlGate is paused", {}, 2);
        if (session.kind === "dispatch_failed") return await failUnstarted("ORCA_DISPATCH_FAILED",
          session.errorMessage ?? `Failed to start reviewer worker (${session.notes.join("; ")})`, "Review dispatch failed", { notes: session.notes });
        const tamperedStep = session.kind === "tampered" ? stepReviewLoop(loopState, { type: "tampered" }, loopCfg) : null;
        const workerMessage = session.kind === "worker_failed" ? `Reviewer ${session.failure} in Orca.` : "";
        const fail = {
          worker_failed: { status: "error" as const, reason: `${session.roundRecord.reason} [${workerMessage}]`, close: true, code: "ORCA_WORKER_FAILED", message: workerMessage, exitCode: 10, details: { caseId, round, dispatchId: session.dispatchId }, forgeState: "error" as const, forgeDesc: workerMessage },
          tampered: { status: "tampered" as const, reason: `${decision.reason} [tampered]`, close: Boolean(tamperedStep?.action.kind === "tampered" && tamperedStep.action.closeTerminal), code: "WORKTREE_TAMPERED", message: "Working tree or HEAD changed during review; round voided.", exitCode: 5, details: { caseId, round, headSha }, forgeState: "error" as const, forgeDesc: "Worktree modified during review; round voided" },
          timeout: { status: "error" as const, reason: session.roundRecord.reason, close: true, code: "REVIEW_TIMEOUT", message: `Reviewer timed out after ${timeoutMinutes}m.`, exitCode: 10, details: { caseId, round, dispatchId: session.kind === "timeout" ? session.dispatchId : "" }, forgeState: "error" as const, forgeDesc: `Review timed out (${timeoutMinutes}m)` },
          question: { status: "human" as const, reason: session.roundRecord.reason, close: false, code: "REVIEWER_QUESTION", message: `Reviewer asked a question requiring human input: ${session.kind === "question" ? session.questionBody : ""}`, exitCode: 3, details: { caseId, round, dispatchId: session.kind === "question" ? session.dispatchId : "", runId: session.kind === "question" ? session.runId : undefined }, forgeState: "pending" as const, forgeDesc: "Review requires human input" },
          invalid: { status: "human" as const, reason: session.roundRecord.reason, close: true, code: "INVALID_CONCLUSION", message: `Reviewer conclusion invalid after retry: ${session.kind === "invalid" ? session.errors.join("; ") : ""}`, exitCode: 3, details: { caseId, round, errors: session.kind === "invalid" ? session.errors : [] }, forgeState: "pending" as const, forgeDesc: "Invalid review conclusion; human required" },
        }[session.kind];
        const attention = session.kind === "question" ? "reviewer_question" : session.kind === "invalid" ? "invalid_conclusion" : null;
        const failResultPayload = encodeRoundResult({ ...(attention ? { attention } : {}), ...persistedRiskWarningFields,
          timing_ms: timing.ms, attempts: timing.attempts });
        if (!settleCase(
          reusableCase && (session.kind === "timeout" || session.kind === "worker_failed") ? { ...reusableCase, updatedAt: endIso } : { ...caseBaseRecord, status: fail.status, updatedAt: endIso },
          { round: { ...session.roundRecord, endedAt: endIso, reason: fail.reason, result: failResultPayload } },
        )) {
          await stopOwnReviewer(session, session.kind === "invalid" || session.kind === "worker_failed");
          return await superseded(session.roundRecord);
        }
        if (!fail.close) await retainReviewer(session.dispatchId);
        await settleWorktreeBadge(store, orca, {
          repoRoot, worktreePath, caseId, outcome: fail.status === "human" ? "human" : "clear", round,
        }).catch(() => {});
        badgeSettled = true;
        await publish(fail.forgeState, formatReviewStatusDescription(fail.forgeDesc, caseId)).catch(() => {});
        if (fail.close) {
          await stopOwnReviewer(session, session.kind === "invalid" || session.kind === "worker_failed",
            collectTerminalDispatchIds(store, caseId, session.terminalHandle, session.ownedDispatchIds));
        } else if (fail.status === "human" && orca.renameTerminal && !isOrcaSessionHandle(session.terminalHandle)) {
          await orca.renameTerminal(session.terminalHandle, formatWorkerTerminalTitle("review", round, "human", tab)).catch(() => {});
        }
        return failReview(fail.code, fail.message, fail.exitCode, fail.details);
      }

      const lostCase = async () => {
        if (!session.recoveredFrom) await stopOwnReviewer(session, true);
        return await superseded(session.roundRecord);
      };
      const recoveryNote = session.recoveredFrom ? `Recovered from ${session.recoveredFrom} after revalidation.\n` : "";
      const activeTerminal = session.terminalHandle, sameReviewedSha = effectiveLastReviewedSha === headSha;
      const filtered = filterAlreadyOverruledFindings(session.conclusion, caseOverruledIds, priorOpenBlockers, { sameReviewedSha, overruledById: caseOverruledById });
      const frozen = enforceRoundConvergenceFreeze(filtered.conclusion, {
        round, lastReviewedSha: effectiveLastReviewedSha, ...(incrementalScope ? { incrementalScope: true } : {}),
        sameReviewedSha, incrementalDiff, incrementalChangedFiles, repoRoot, priorFindings: priorOpenBlockers,
        priorNonBlockers, reservedFindingIds: new Set(reservedFindingIds), overruledIds: caseOverruledIds,
      });
      const capped = enforceReviewerRubricSeverityCap(frozen.conclusion, resolvedRubrics.active);
      const conclusion = capped.conclusion, endIso = new Date().toISOString();
      const verdictStep = stepReviewLoop(loopState, {
        type: "conclusion_valid", conclusion,
        reviewer: { agent: decision.pick.agent, model: decision.pick.model, family: decision.pick.family, terminalHandle: activeTerminal, sessionId: session.sessionId, dispatchId: session.dispatchId },
      }, loopCfg);
      const findings = mergeFindings(store.listFindings(caseId), caseId, round, conclusion.resolved_prior_ids, conclusion.findings);
      timing.enter();
      const persisted = {
        ...conclusion,
        ...(session.recoveredFrom ? { recovered_from: session.recoveredFrom } : {}),
        timing_ms: timing.ms, attempts: timing.attempts,
        base_sha: baseSha, project_scope: scopeBasis(projectScope), sync_fingerprint: syncFingerprint(template, rubricCatalog.docs),
        review_scope: { kind, earlierCaseId: previousPass?.caseId ?? null, priorSha: scope.priorSha, fileCount: scope.fileCount, force: forceReview,
          baseSource: args.flags.has("base") ? "explicit" : prRef ? "pr" : "default", previousCaseId: latestBranchCase?.caseId ?? null },
        ...(frozen.downgraded.length ? { convergence_downgrades: frozen.downgraded } : {}),
        ...(frozen.rekeyedIds.length ? { rekeyed_finding_ids: frozen.rekeyedIds } : {}),
        ...(capped.downgraded.length ? { rubric_downgrades: capped.downgraded } : {}),
        ...persistedRiskWarningFields,
        ...(proof ? { plan_evidence: proof.receipt } : {}),
      };
      const result = { round: { ...session.roundRecord, result: encodeRoundResult(persisted), endedAt: endIso }, findings };

      const baseData = {
        ...(proof ? { planEvidence: proof.receipt } : {}),
        caseId, round, headSha, summary: conclusion.summary, findings: conclusion.findings, resolvedPriorIds: conclusion.resolved_prior_ids,
        agent: decision.pick.agent, model: decision.pick.model, family: decision.pick.family, crossFamily: decision.pick.crossFamily,
        terminalHandle: session.recoveredFrom ? null : activeTerminal, reusedSession: isReuse, scope,
        ...(session.recoveredFrom ? { recoveredFrom: session.recoveredFrom } : {}),
        ...riskWarningJsonFields,
      };
      const closeSettled = () => session.recoveredFrom ? Promise.resolve() : closeCaseTerminals(store, orca, caseId, session.ownedDispatchIds);

      const verdict = verdictStep.action.kind === "pass" ? "pass" : verdictStep.action.kind === "escalate_human" ? "human" : "block";
      const nowScope = readProjectScope(repoRoot), scopeMoved = nowScope.sha !== projectScope.sha && (!projectScope.key || nowScope.key !== projectScope.key);
      if (scopeMoved || (verdict === "pass" && !proof && !["off", "clear"].includes(inspectPlanGate(repoRoot, headSha).kind))) {
        const what = scopeMoved ? "project scope" : "plan rules";
        const message = `The ${what} on the default branch changed during the review. Its verdict was not recorded. Run owlgate review again.`;
        if (!settleCase({ ...(reusableCase ?? { ...caseBaseRecord, status: "error" }), updatedAt: endIso }, { round: { ...session.roundRecord, endedAt: endIso, result: encodeRoundResult({ summary: message }) } })) return await lostCase();
        await closeSettled();
        await publish("error", formatReviewStatusDescription(`The ${what} changed during review`, caseId)).catch(() => {});
        return errorOutput("review", scopeMoved ? "SCOPE_CHANGED" : "PLAN_EVIDENCE_CHANGED", message, 2, "owlgate review", { caseId, round });
      }
      const planGone = !proof && approvedPlan !== null && !planStillHolds(identity, store, approvedPlan, headSha);
      if (verdict === "pass" && proof) {
        // The receipt is checked against the stored round, so the round is recorded before the case is settled.
        if (!store.commitCase({ expected: caseBaseRecord, next: caseBaseRecord, ...result })) return await lostCase();
        const current = inspectPlanGate(repoRoot, headSha);
        if (current.kind !== "required" || !hasPlanReceipt(identity, store, current, { ...caseBaseRecord, lastReviewedSha: headSha })) {
          return errorOutput("review", "PLAN_EVIDENCE_CHANGED", "Plan evidence changed during review. Recheck the plan before retrying.", 2, "owlgate review", { caseId });
        }
      }
      if (!settleCase({ ...caseBaseRecord, ...(planGone ? { planPath: null, planHash: null } : {}), status: verdict, lastReviewedSha: headSha, updatedAt: endIso }, result)) return await lostCase();
      if (verdictStep.action.kind === "pass") {
        progress("Publishing review result");
        const forgeStatus = await publish("success", formatReviewStatusDescription(withRiskStatusPrefix(conclusion.summary), caseId, decision.pick.crossFamily));
        await settleWorktreeBadge(store, orca, { repoRoot, worktreePath, caseId, outcome: "clear", round }).catch(() => {});
        badgeSettled = true;
        if (verdictStep.action.closeTerminal) await closeSettled();
        const extra = frozen.downgraded.length && conclusion.findings.length ? `\n${formatFindingsForDisplay(conclusion.findings)}` : "";
        const nonBlockerHint = conclusion.findings.length > 0
          ? `\n${conclusion.findings.length} non-blocking note${conclusion.findings.length === 1 ? "" : "s"}.`
          : "";
        return { ...okOutput("review", { ...baseData, verdict: "PASS", forgeStatus }, riskCliWarnings.length > 0 ? riskCliWarnings : undefined), plainText: `${recoveryNote}owlgate review: PASS (${caseId}, round ${round}, ${headSha.slice(0, 7)}, ${decision.pick.agent}/${decision.pick.model})\n${conclusion.summary}${riskWarningTextBlock}${extra}${nonBlockerHint}${publishNote(forgeStatus)}\n` };
      }
      if (verdictStep.action.kind === "escalate_human") {
        progress("Publishing review result");
        const forgeStatus = await publish("failure", formatReviewStatusDescription(withRiskStatusPrefix(conclusion.summary), caseId));
        await settleWorktreeBadge(store, orca, { repoRoot, worktreePath, caseId, outcome: "human", round }).catch(() => {});
        badgeSettled = true;
        if (verdictStep.action.closeTerminal) await closeSettled();
        else if (!session.recoveredFrom && orca.renameTerminal && !isOrcaSessionHandle(activeTerminal)) await orca.renameTerminal(activeTerminal, formatWorkerTerminalTitle("review", round, "human", tab)).catch(() => {});
        return failReview("MAX_ROUNDS_REACHED", verdictStep.action.reason, 3, { caseId, round, scope, verdict: "BLOCK", findings: conclusion.findings, ...riskWarningJsonFields, forgeStatus }, [conclusion.summary, ...riskWarningLines, formatFindingsForDisplay(conclusion.findings)]);
      }

      if (verdictStep.action.kind === "trigger_arbitration") {
        progress("Requesting Oracle arbitration");
        if (verdictStep.action.closeTerminal) await closeSettled();
        const arb = await runOracleArbitration({
          reviewCaseId: caseId, repoRoot, trigger: "auto_arbitrate", store, orca, forge, isFakeOrca: isFake,
          fromTerminal, stateDir, authorFamily, cliVersion, ...(ctx.env ? { env: ctx.env } : {}), timeoutMinutes,
          ...(ctx.pollIntervalMs !== undefined ? { pollIntervalMs: ctx.pollIntervalMs } : {}), progress,
        });
        if (!arb.oracleCaseId) {
          await settleWorktreeBadge(store, orca, { repoRoot, worktreePath, caseId, outcome: "clear", round }).catch(() => {});
        }
        badgeSettled = true;
        forgeFinalized = true;
        if (arb.outcome === "pass_by_arbitration") {
          return { ...okOutput("review", { caseId, round, scope, verdict: "PASS", overruledByOracle: true, ...(proof ? { planEvidence: proof.receipt } : {}), oracleCaseId: arb.oracleCaseId, rulings: arb.rulings, headSha, summary: arb.message, ...(arb.forgeStatus ? { forgeStatus: arb.forgeStatus } : {}), ...riskWarningJsonFields }, riskCliWarnings.length > 0 ? riskCliWarnings : undefined), plainText: `owlgate review: PASS (${headSha.slice(0, 7)}, ${arb.message})${riskWarningTextBlock}${arbitrationPublishNote(arb)}\n` };
        }
        if (arb.outcome === "escalate_human") {
          return failReview("ARBITRATION_ESCALATE_HUMAN", arb.message, 3, { caseId, round, scope, oracleCaseId: arb.oracleCaseId, rulings: arb.rulings, ...riskWarningJsonFields }, [conclusion.summary, ...riskWarningLines, formatFindingsForDisplay(conclusion.findings)]);
        }
        const recovery = arb.outcome === "error" ? "Check the arbitration result with `owlgate status`." : FIX_BLOCKERS;
        return {
          exitCode: arb.exitCode === 0 ? 1 : arb.exitCode,
          output: okOutput("review", { caseId, round, scope, verdict: "BLOCK", recovery, headSha, summary: conclusion.summary, findings: conclusion.findings, oracleCaseId: arb.oracleCaseId, arbitrationOutcome: arb.outcome, rulings: arb.rulings, ...riskWarningJsonFields, skipCommand: SKIP_ESCAPE_COMMAND }, riskCliWarnings.length > 0 ? riskCliWarnings : undefined).output,
          plainText: withSkipFooter([`owlgate review: BLOCK after Oracle arbitration (${arb.oracleCaseId})`, arb.message, ...riskWarningLines, formatFindingsForDisplay(conclusion.findings)], recovery),
        };
      }

      progress("Publishing review result");
      const forgeStatus = await publish("failure", formatReviewStatusDescription(withRiskStatusPrefix(conclusion.summary), caseId));
      await settleWorktreeBadge(store, orca, { repoRoot, worktreePath, caseId, outcome: "clear", round }).catch(() => {});
      badgeSettled = true;
      if ("closeTerminal" in verdictStep.action && verdictStep.action.closeTerminal) await closeSettled();
      return {
        exitCode: 1,
        output: okOutput("review", { ...baseData, verdict: "BLOCK", arbitrationPending: false, forgeStatus, recovery: FIX_BLOCKERS, skipCommand: SKIP_ESCAPE_COMMAND }, riskCliWarnings.length > 0 ? riskCliWarnings : undefined).output,
        plainText: withSkipFooter([`${recoveryNote}owlgate review: BLOCK (${caseId}, round ${round}, ${decision.pick.agent}/${decision.pick.model})`, conclusion.summary, ...riskWarningLines, formatFindingsForDisplay(conclusion.findings)], FIX_BLOCKERS),
      };
    } finally {
      if (!caseSettled) {
        try { forgeFinalized = !releaseAcquiredSlot() || forgeFinalized; } catch {}
      }
      if (!badgeSettled) {
        await settleWorktreeBadge(store, orca, { repoRoot, worktreePath, caseId, outcome: "clear", round }).catch(() => {});
      }
      if (!forgeFinalized) {
        await writeCommitStatusSafe(forge, headSha, "error", formatReviewStatusDescription("Review interrupted unexpectedly", caseId)).catch(() => {});
      }
    }
  } finally {
    await flushRecoveredOrphans().catch(() => {});
    lazyStore?.close();
  }
}
