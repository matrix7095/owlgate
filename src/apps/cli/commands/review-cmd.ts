import { randomUUID } from "node:crypto";
import { join } from "node:path";
import type { CliOutput, ReviewerConclusion } from "../../../contracts/index.js";
import { formatReviewStatusDescription } from "../../../adapters/forge/status-port.js";
import { PicomatchGlobMatcher } from "../../../adapters/fs/l2-rules.js";
import { loadBundledL2Rules } from "../../../adapters/fs/policy.js";
import { loadRubricCatalog } from "../../../adapters/fs/rubrics.js";
import { isCommitAncestor, resolveHeadSha, runGitRaw } from "../../../adapters/git/index.js";
import { defaultV1DbPath, defaultV1StateDir, SqliteV1Store } from "../../../adapters/sqlite/store.js";
import { isOrcaSessionHandle, resolveOrcaCallerHandle } from "../../../kernel/orca-handle.js";
import { decide, resolveReviewConfig } from "../../../kernel/policy.js";
import { stepReviewLoop, type ReviewState } from "../../../kernel/review-loop.js";
import { assessRisk } from "../../../kernel/risk.js";
import { countNonGeneratedAddedLines, evaluateRubricPrechecks } from "../../../kernel/rubric-precheck.js";
import { enforceReviewerRubricSeverityCap, resolveEffectiveRubrics } from "../../../kernel/rubrics.js";
import { formatWorkerTerminalTitle } from "../../../kernel/worktree-badge.js";
import { acquireWorktreeBadge, settleWorktreeBadge } from "../worktree-badge-service.js";
import {
  buildReviewerSpec, reviewDiffMode, enforceRoundConvergenceFreeze, filterAlreadyOverruledFindings, formatFindingsForDisplay,
  hydratePriorBlockerAcceptanceCriteria, validateReviewerConclusionSemantics, type OverruledFindingContext,
} from "../../../kernel/roles.js";
import type { CaseRecord } from "../../../ports/store.js";
import { boolFlag, okOutput, stringFlag, type ParsedArgs } from "../args.js";
import type { CliRuntimeContext } from "../context.js";
import { computeIncrementalDeltaSinceReviewed, findCleanSyncPassedCase, findEffectiveLatestReviewCase, isRenamedWorktreeLineage, runPinnedDiff } from "../../shared/clean-sync.js";
import { checkGateInitiationWithDb } from "./guidance-cmd.js";
import { failReview, FIX_BLOCKERS, reviewProgress, SKIP_ESCAPE_COMMAND, withSkipFooter } from "./review-output.js";
import { runOracleArbitration } from "./oracle-cmd.js";
import {
  closeCaseLastTerminal, collectRangeChangedFiles, collectRangeSurvivingPaths, collectTerminalDispatchIds, countDecidedArbitrations,
  resolveApprovedPlanPath, hashPromptTemplate, isWorkerHandleAlive, listAvailableModels, loadPolicyForRef, loadReviewerPromptTemplate, makeCaseRecord,
  makeRoundRecord, resolveAuthor, resolveForgeSafe, resolveOrcaPort, resolvePolicyDiffForRange,
  resolveRepoContext, resolveReviewBaseDetails, runWorkerSessionLoop,
  teardownAndDrainWorker, teardownWorker, writeCommitStatusSafe,
} from "./review-helpers.js";

export interface ReviewCommandResult { readonly exitCode: number; readonly output: CliOutput; readonly plainText?: string; }

const OVERRULED_LOOKBACK_MS = 14 * 24 * 60 * 60 * 1000;
const normPath = (p: string | null): string | null => (p ? p.replace(/^\/+/, "").replace(/\\/g, "/") : null);

function collectOverruledContext(
  store: SqliteV1Store, repoRoot: string, repo: string, branch: string, worktreePath: string,
  baseSha: string, headSha: string, hasExplicitBase: boolean, reusableCaseId: string | null, changedPathSet: ReadonlySet<string>,
) {
  const caseOverruledIds = new Set<string>(), caseOverruledById = new Map<string, OverruledFindingContext>();
  const seenKeys = new Set<string>(), out: OverruledFindingContext[] = [], cutoffMs = Date.now() - OVERRULED_LOOKBACK_MS;
  const toCtx = (f: ReturnType<SqliteV1Store["listFindings"]>[number]): OverruledFindingContext =>
    ({ id: f.findingId, severity: f.severity, file: f.file, line: f.line, claim: f.claim, rulingReason: f.rulingReason });
  const push = (ctx: OverruledFindingContext) => {
    if (out.length >= 30) return;
    const key = `${normPath(ctx.file) ?? ""}::${ctx.claim.trim().toLowerCase()}`;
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
    if (prev.caseId === reusableCaseId || !sameOrAnc || (Number.isFinite(updatedMs) && updatedMs < cutoffMs)) continue;
    for (const f of store.listFindings(prev.caseId, "overruled")) { const nf = normPath(f.file); if (nf === null || changedPathSet.has(nf)) push(toCtx(f)); }
  }
  return { overruledContext: out, caseOverruledIds, caseOverruledById };
}

function persistFindings(store: SqliteV1Store, caseId: string, round: number, c: ReviewerConclusion): void {
  for (const id of c.resolved_prior_ids) {
    const prev = store.getFinding(caseId, id);
    if (prev && prev.status !== "overruled") store.upsertFinding({ ...prev, lastRound: round, status: "resolved" });
  }
  for (const f of c.findings) {
    const prev = store.getFinding(caseId, f.id);
    if (prev?.status === "overruled") continue;
    store.upsertFinding({
      caseId, findingId: f.id, firstRound: prev?.firstRound ?? round, lastRound: round,
      severity: prev?.status === "upheld" && prev.severity === "blocker" ? "blocker" : f.severity,
      file: f.file, line: f.line, claim: f.claim, acceptanceCriteria: f.acceptance_criteria ?? prev?.acceptanceCriteria ?? null,
      rubricId: f.rubric_id ?? prev?.rubricId ?? null,
      status: prev?.status === "upheld" ? "upheld" : "open", dispute: prev?.dispute ?? null, rulingReason: prev?.rulingReason ?? null,
    });
  }
}

export async function handleReview(args: ParsedArgs, ctx: CliRuntimeContext): Promise<ReviewCommandResult> {
  const progress = reviewProgress(args.json ? undefined : ctx.reviewProgress);
  progress("Checking review prerequisites");
  const gate = checkGateInitiationWithDb(ctx);
  if (!gate.allowed) return failReview("RECURSIVE_GATE_BLOCKED", gate.reason, 2);
  const { repoRoot, worktreePath, repo, branch } = resolveRepoContext(stringFlag(args.flags, "repo-root") ?? ctx.cwd);
  const store = new SqliteV1Store(ctx.v1DbPath ?? defaultV1DbPath());
  const { orca, isFake } = resolveOrcaPort(ctx, repoRoot);
  const forge = await resolveForgeSafe(ctx, repoRoot);
  const cliVersion = ctx.cliVersion ?? null;

  const recordInstant = (
    caseId: string, status: CaseRecord["status"], round: number, headSha: string, reason: string,
    opts: { baseSha?: string | null; lastReviewedSha?: string | null; from?: CaseRecord | null; now?: string; ruleIndex?: number | null; result?: string | null } = {},
  ) => {
    const now = opts.now ?? new Date().toISOString();
    store.upsertCase(makeCaseRecord({
      caseId, role: "reviewer", kind: "review", repo, branch, worktreePath, status, round,
      baseSha: opts.baseSha !== undefined ? opts.baseSha : (opts.from?.baseSha ?? null),
      lastReviewedSha: opts.lastReviewedSha !== undefined ? opts.lastReviewedSha : headSha,
      planPath: opts.from?.planPath ?? null, planHash: opts.from?.planHash ?? null,
      createdAt: opts.from?.createdAt ?? now, updatedAt: now,
    }));
    store.upsertRound(makeRoundRecord({
      caseId, round, headSha, trigger: "manual", ruleIndex: opts.ruleIndex ?? null, reason, cliVersion,
      result: opts.result ?? null, startedAt: now, endedAt: now,
    }));
  };

  try {
    if (boolFlag(args.flags, "skip")) {
      const reason = stringFlag(args.flags, "reason")?.trim();
      if (!reason) return failReview("SKIP_REASON_REQUIRED", "`owlgate review --skip` requires non-empty `--reason <text>`.", 2);
      const headSha = resolveHeadSha(repoRoot), existing = store.findLatestCase({ role: "reviewer", kind: "review", repo, branch });
      const caseId = existing?.caseId ?? `rev-${randomUUID().slice(0, 8)}`, skipDesc = `User skipped: ${reason}`;
      recordInstant(caseId, "skipped", (existing?.round ?? 0) + 1, headSha, skipDesc, { from: existing, result: JSON.stringify({ skipped: true, reason }) });
      if (existing) await closeCaseLastTerminal(store, orca, existing.caseId);
      const forgeStatus = await writeCommitStatusSafe(forge, headSha, "success", skipDesc);
      return { ...okOutput("review", { caseId, status: "skipped", headSha, description: skipDesc, forgeStatus }), plainText: `owlgate review: ${skipDesc} (${caseId}, ${headSha.slice(0, 7)})\n` };
    }

    if (store.getSetting("paused") === "1") return failReview("PAUSED", "OwlGate dispatches are paused.", 2);
    if (runGitRaw(repoRoot, ["status", "--porcelain"]).trim().length > 0) return failReview("DIRTY_WORKTREE", "Working tree is not clean.", 2);
    const headSha = resolveHeadSha(repoRoot);
    let explicitBase = stringFlag(args.flags, "base");
    const prRef = stringFlag(args.flags, "pr");
    if (!explicitBase && prRef) explicitBase = (await forge.getPullRequest(prRef).catch(() => null))?.baseBranch ?? explicitBase;
    const { baseSha: resolvedBaseSha, usedRollingParentFallback } = resolveReviewBaseDetails(repoRoot, headSha, explicitBase, branch);
    if (!resolvedBaseSha) return failReview("BASE_UNRESOLVABLE", "Cannot determine the base commit for the diff.", 2);

    const envOpt = ctx.env ? { env: ctx.env } : undefined;
    const loadedPolicy = loadPolicyForRef(repoRoot, headSha, envOpt);
    if (!loadedPolicy.ok) return failReview("POLICY_CONFIG_ERROR", loadedPolicy.error, 2, { path: loadedPolicy.path, issues: loadedPolicy.issues });
    const policy = loadedPolicy.policy, reviewCfg = resolveReviewConfig(policy);
    const timeoutRaw = stringFlag(args.flags, "timeout");
    const timeoutMinutes = timeoutRaw ? Number.parseFloat(timeoutRaw) : reviewCfg.timeout_minutes;
    if (!Number.isFinite(timeoutMinutes) || timeoutMinutes <= 0) return failReview("INVALID_TIMEOUT", `Invalid --timeout "${timeoutRaw ?? ""}".`, 2);

    store.recoverInterruptedCases();
    const latestBranchCase = findEffectiveLatestReviewCase(store, repoRoot, { repo, branch, worktreePath, headSha });
    const hasExplicitBase = Boolean(explicitBase);
    let reusableCase: CaseRecord | null = null, baseSha = resolvedBaseSha;
    if (latestBranchCase?.status === "block" && latestBranchCase.baseSha) {
      if (latestBranchCase.baseSha === resolvedBaseSha) reusableCase = latestBranchCase;
      else if (!hasExplicitBase && latestBranchCase.lastReviewedSha && isCommitAncestor(repoRoot, latestBranchCase.baseSha, resolvedBaseSha) && isCommitAncestor(repoRoot, latestBranchCase.lastReviewedSha, headSha)) {
        reusableCase = latestBranchCase; baseSha = usedRollingParentFallback ? latestBranchCase.baseSha : resolvedBaseSha;
      }
    }
    if (latestBranchCase?.status === "block" && !reusableCase) await closeCaseLastTerminal(store, orca, latestBranchCase.caseId);

    const changedFiles = collectRangeChangedFiles(repoRoot, baseSha, headSha), changedPaths = changedFiles.map((f) => f.path);
    const changedPathSet = new Set(changedPaths.map(normPath).filter((p): p is string => Boolean(p)));
    const glob = new PicomatchGlobMatcher(), policyDiff = resolvePolicyDiffForRange(repoRoot, baseSha, headSha, undefined, envOpt);
    let l2Rules: ReturnType<typeof loadBundledL2Rules>;
    try {
      l2Rules = loadBundledL2Rules(repoRoot);
    } catch (err) {
      return failReview("L2_RULES_INVALID", err instanceof Error ? err.message : String(err), 2);
    }
    const risk = assessRisk({ changedPaths, ...(policyDiff ? { policyDiff } : {}) }, l2Rules, glob);
    progress(`Checking models for ${changedPaths.length} changed file(s) at ${headSha.slice(0, 7)}`);
    const available = await listAvailableModels(orca), explicitFrom = stringFlag(args.flags, "from");
    const fromTerminal = resolveOrcaCallerHandle(ctx.env ?? process.env, explicitFrom);
    const { authorAgent, authorFamily } = await resolveAuthor({ ...ctx, orca }, explicitFrom);

    const lastRound = reusableCase ? (store.listRounds(reusableCase.caseId).at(-1) ?? null) : null;
    const prevTerminalHandle = lastRound?.terminalHandle ?? null;
    const reviewerAlive = prevTerminalHandle ? await isWorkerHandleAlive(orca, prevTerminalHandle) : false;
    const decision = decide(policy, {
      event: "manual", changedFiles, risk: risk.tier, authorAgent, authorFamily, available,
      reviewState: reusableCase ? { round: reusableCase.round, reviewerAlive, totalTokens: null, agent: lastRound?.agent ?? null, model: lastRound?.model ?? null } : null,
    }, glob);

    const now = new Date().toISOString(), caseId = reusableCase?.caseId ?? `rev-${randomUUID().slice(0, 8)}`;

    if (decision.action === "skip") {
      const desc = `Policy skip: ${decision.reason}`;
      recordInstant(caseId, "skipped", (reusableCase?.round ?? 0) + 1, headSha, desc, { baseSha, from: reusableCase, now, ruleIndex: decision.ruleIndex, result: JSON.stringify({ skipped: true, policySkip: true }) });
      const forgeStatus = await writeCommitStatusSafe(forge, headSha, "success", desc);
      return { ...okOutput("review", { caseId, status: "skipped", headSha, reason: decision.reason, forgeStatus }), plainText: `owlgate review: ${desc}\n` };
    }
    if (decision.action === "human") {
      const humanRound = (reusableCase?.round ?? 0) + 1;
      recordInstant(caseId, "human", humanRound, headSha, decision.reason, { baseSha, lastReviewedSha: reusableCase?.lastReviewedSha ?? null, from: reusableCase, now, ruleIndex: decision.ruleIndex });
      await settleWorktreeBadge(store, orca, { repoRoot, worktreePath, caseId, outcome: "human", round: humanRound }).catch(() => {});
      const forgeStatus = await writeCommitStatusSafe(forge, headSha, "pending", formatReviewStatusDescription(`Human review required: ${decision.reason}`, caseId));
      return failReview("ESCALATE_HUMAN", `Requires human review: ${decision.reason}`, 3, { caseId, ruleIndex: decision.ruleIndex, risk: risk.tier, forgeStatus });
    }
    if (decision.action === "no_model" || decision.action !== "review") return failReview("NO_AVAILABLE_MODEL", decision.reason, 4, { role: decision.role });

    const forceReview = boolFlag(args.flags, "force");
    if (!forceReview && !hasExplicitBase && latestBranchCase?.status === "pass" && latestBranchCase.lastReviewedSha === headSha && latestBranchCase.baseSha === baseSha) {
      const scope = { kind: "already_passed", priorSha: headSha, fileCount: 0, reason: "The same commit and base already passed. No new review is needed." };
      progress(scope.reason);
      const forgeStatus = await writeCommitStatusSafe(forge, headSha, "success", formatReviewStatusDescription("Review passed (status synced)", latestBranchCase.caseId));
      const shortSha = headSha.slice(0, 7);
      return {
        ...okOutput("review", {
          caseId: latestBranchCase.caseId, round: latestBranchCase.round, verdict: "PASS", headSha, scope, alreadyPassed: true,
          summary: `Commit ${shortSha} already passed review (${latestBranchCase.caseId}); synced forge status.`, findings: [], resolvedPriorIds: [], forgeStatus,
        }),
        plainText: `owlgate review: PASS (${latestBranchCase.caseId}, already reviewed ${shortSha}, synced status)\n`,
      };
    }

    if (!forceReview && !reusableCase) {
      const carry = findCleanSyncPassedCase({ repoRoot, store, repo, branch, worktreePath, baseSha, headSha, riskTier: risk.tier, usedRollingParentFallback, hasExplicitBase });
      if (carry?.passedCase.lastReviewedSha) {
        const fromId = carry.passedCase.caseId, fromSha = carry.passedCase.lastReviewedSha, fromSha7 = fromSha.slice(0, 7);
        const carrySummary = `Carried forward PASS from ${fromId} (${fromSha7}); ${carry.sourceFileCount} non-generated file(s) identical.`;
        const scope = { kind: "carried_forward", priorSha: fromSha, fileCount: 0, reason: carrySummary };
        progress(scope.reason);
        recordInstant(caseId, "pass", 1, headSha, `Source patch unchanged after sync; carried forward pass from ${fromId} (${fromSha7})`, {
          baseSha, from: { ...carry.passedCase, createdAt: now }, now, ruleIndex: decision.ruleIndex,
          result: JSON.stringify({ verdict: "PASS", head_sha: headSha, summary: carrySummary, findings: [], resolved_prior_ids: [], carried_forward_from: fromId, carried_forward_from_sha: fromSha }),
        });
        for (const f of store.listFindings(fromId, "overruled")) { const nf = normPath(f.file); if (nf === null || changedPathSet.has(nf)) store.upsertFinding({ ...f, caseId, firstRound: 1, lastRound: 1 }); }
        const forgeStatus = await writeCommitStatusSafe(forge, headSha, "success", formatReviewStatusDescription(`carried forward from ${fromSha7}`, caseId));
        return {
          ...okOutput("review", {
            caseId, round: 1, verdict: "PASS", headSha, scope, carriedForward: true, carriedForwardFrom: fromId,
            carriedForwardFromSha: fromSha, sourceFileCount: carry.sourceFileCount, summary: carrySummary, findings: [], resolvedPriorIds: [], forgeStatus,
          }),
          plainText: `owlgate review: PASS (${caseId}, carried forward from ${fromId} ${fromSha7})\n`,
        };
      }
    }

    if (!isFake && !fromTerminal) return failReview("NO_ORCA_TERMINAL", "Must run inside an Orca terminal or chat session (ORCA_TERMINAL_HANDLE or ORCA_AGENT_SESSION_ID) or pass `--from <handle>`.", 2);

    const allReusable = reusableCase ? store.listFindings(reusableCase.caseId) : [];
    const activePrior = allReusable.filter((f) => f.status === "open" || f.status === "upheld");
    const { overruledContext, caseOverruledIds, caseOverruledById } = collectOverruledContext(
      store, repoRoot, repo, branch, worktreePath, baseSha, headSha, hasExplicitBase, reusableCase?.caseId ?? null, changedPathSet,
    );
    const approvedPlan = store.findLatestCase({ role: "oracle", kind: "plan", repo, branch, status: "approve" }) ??
      store.listCases({ role: "oracle", kind: "plan", repo, worktreePath, status: "approve", limit: 10 }).find((c) => isRenamedWorktreeLineage(repoRoot, c, headSha)) ?? null;
    const planAdvisoryWatchpoints = approvedPlan
      ? store.listFindings(approvedPlan.caseId, "open").filter((f) => f.severity === "blocker")
          .map((f) => ({ id: f.findingId, section: f.file, claim: f.claim, acceptanceCriteria: f.acceptanceCriteria ?? null }))
      : [];

    let loopState: ReviewState = {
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
    const loopCfg = { arbitrateAfter: reviewCfg.arbitrate_after, maxRounds: reviewCfg.max_rounds, rotateAfterRounds: reviewCfg.rotate_after_rounds, rotateAfterTokens: reviewCfg.rotate_after_tokens };
    const startStep = stepReviewLoop(loopState, { type: "start_round", headSha, reviewerAlive, totalTokens: null, selectedAgent: decision.pick.agent, selectedModel: decision.pick.model }, loopCfg);
    loopState = startStep.nextState;
    const round = loopState.round;
    if (startStep.action.kind === "dispatch_new" && startStep.action.closePreviousTerminal) {
      await teardownWorker(orca, { dispatchIds: reusableCase ? collectTerminalDispatchIds(store, reusableCase.caseId, startStep.action.closePreviousTerminal) : [], terminalHandle: startStep.action.closePreviousTerminal, settled: false });
    }

    const stateDir = ctx.stateDir ?? defaultV1StateDir(), template = loadReviewerPromptTemplate(repoRoot);
    let initialDiff: string | null = null, incrementalDiff: string | null = null, incrementalChangedFiles: readonly string[] = [];
    let incrementalScope = false, effectiveLastReviewedSha: string | null = reusableCase?.lastReviewedSha ?? null;
    if (reusableCase?.lastReviewedSha && reusableCase.lastReviewedSha !== headSha) {
      const delta = reusableCase.baseSha && reusableCase.baseSha !== baseSha
        ? computeIncrementalDeltaSinceReviewed(repoRoot, reusableCase.baseSha, reusableCase.lastReviewedSha, baseSha, headSha) : null;
      if (delta?.ok) { incrementalDiff = delta.diff; incrementalChangedFiles = delta.nonGeneratedFiles; }
      else { incrementalDiff = runPinnedDiff(repoRoot, reusableCase.lastReviewedSha, headSha); incrementalChangedFiles = collectRangeChangedFiles(repoRoot, reusableCase.lastReviewedSha, headSha).map((f) => f.path); }
    } else if (!reusableCase && !forceReview && !hasExplicitBase && !usedRollingParentFallback && risk.tier !== "L2" &&
      latestBranchCase?.status === "pass" && latestBranchCase.baseSha && latestBranchCase.lastReviewedSha && latestBranchCase.lastReviewedSha !== headSha &&
      isCommitAncestor(repoRoot, latestBranchCase.baseSha, baseSha) && isCommitAncestor(repoRoot, latestBranchCase.lastReviewedSha, headSha)) {
      const delta = computeIncrementalDeltaSinceReviewed(repoRoot, latestBranchCase.baseSha, latestBranchCase.lastReviewedSha, baseSha, headSha);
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
    const basePolicyForRubrics = loadPolicyForRef(repoRoot, baseSha, envOpt);
    const trustedRubricPolicy = basePolicyForRubrics.ok ? basePolicyForRubrics.policy : policy;
    const rubricCatalog = loadRubricCatalog({ repoRoot, repoMode: "git_ref", gitRef: baseSha, ...(ctx.env ? { env: ctx.env } : {}) });
    const rawDiffForPrecheck = incrementalDiff ?? initialDiff;
    const unifiedDiffForPrecheck = rawDiffForPrecheck !== null ? rawDiffForPrecheck : undefined;
    const survivingCompanionPaths = collectRangeSurvivingPaths(repoRoot, baseSha, headSha);
    const prechecks = evaluateRubricPrechecks({
      docs: rubricCatalog.docs,
      stage: "review",
      ...(unifiedDiffForPrecheck !== undefined
        ? { unifiedDiff: unifiedDiffForPrecheck }
        : { addedLines: countNonGeneratedAddedLines(changedFiles) }),
      companionPaths: survivingCompanionPaths,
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

    const priorOpenBlockers = activePrior.filter((f) => f.severity === "blocker").map((f) => ({
      id: f.findingId, severity: f.severity, file: f.file, line: f.line, claim: f.claim,
      acceptanceCriteria: f.acceptanceCriteria ?? null, status: (f.status === "upheld" ? "upheld" : "open") as "open" | "upheld", rulingReason: f.rulingReason,
    }));
    const priorNonBlockers = allReusable.filter((f) => f.severity !== "blocker").map((f) => ({
      id: f.findingId, severity: f.severity, file: f.file, line: f.line, claim: f.claim, acceptanceCriteria: f.acceptanceCriteria ?? null,
    }));
    const reservedFindingIds = [...new Set([...allReusable.map((f) => f.findingId), ...caseOverruledIds])];

    const caseBaseRecord = makeCaseRecord({
      caseId, role: "reviewer", kind: "review", repo, branch, worktreePath, status: "running", round, baseSha,
      lastReviewedSha: reusableCase?.lastReviewedSha ?? null,
      planPath: approvedPlan?.planPath ?? reusableCase?.planPath ?? null,
      planHash: approvedPlan?.planHash ?? reusableCase?.planHash ?? null,
      createdAt: reusableCase?.createdAt ?? now, updatedAt: now,
    });
    const attachedPlan = approvedPlan ?? (caseBaseRecord.planHash
      ? store.listCases({ role: "oracle", kind: "plan", repo, status: "approve" })
        .find((p) => p.planHash === caseBaseRecord.planHash && p.planPath === caseBaseRecord.planPath)
      : undefined);
    const approvedPlanPath = resolveApprovedPlanPath(stateDir, attachedPlan ?? caseBaseRecord);
    store.beginRunningCase(caseBaseRecord);

    const isReuse = startStep.action.kind === "dispatch_reuse", pollIntervalMs = ctx.pollIntervalMs ?? 2_000;
    progress(`Round ${round} · ${decision.pick.agent}/${decision.pick.model} · ${isReuse ? "reuse session" : "new session"}`);
    progress(`${scope.reason} ${scope.fileCount} file(s) in the diff.`);
    const workerTitle = formatWorkerTerminalTitle("review", round);
    const retainReviewer = async (dispatchId: string) => {
      if (orca.workerKeepOpen && !await orca.workerKeepOpen(dispatchId).catch(() => false)) {
        progress("Orca could not keep the reviewer tab open. A later review may start a new session.");
      }
    };
    let badgeSettled = false, forgeFinalized = false;
    try {
      await acquireWorktreeBadge(store, orca, { repoRoot, worktreePath, caseId, stage: "review", round, timeoutMinutes }).catch(() => {});
      await writeCommitStatusSafe(
        forge, headSha, "pending",
        formatReviewStatusDescription(`Reviewing R${round} · ${decision.pick.agent}/${decision.pick.model}`, caseId, decision.pick.crossFamily),
      );

      const session = await runWorkerSessionLoop<ReviewerConclusion>({
        orca, startWorker: async (req) => await orca.workerStart(req), store, repoRoot,
        roundDir: join(stateDir, "cases", caseId, `round-${round}`), caseId, round, headSha,
        trigger: "manual", ruleIndex: decision.ruleIndex, reason: decision.reason, pick: decision.pick,
        cliVersion, promptHash: effectivePromptHash, startedAt: now, fromTerminal, checkTamper: true,
        timeoutMinutes, pollIntervalMs, retrySeedPrefix: `${caseId}:${round}:${randomUUID().slice(0, 8)}`,
        workerTitle, progress, keepOpen: false,
        initialTerminal: isReuse ? startStep.action.terminalHandle : null,
        initialRunId: isReuse ? (lastRound?.orcaRunId ?? undefined) : undefined,
        initialSessionId: isReuse ? (lastRound?.sessionId ?? null) : null,
        missingConclusionError: (p) => `conclusion file missing at ${p}`,
        invalidJsonError: (msg) => `conclusion file is not valid JSON: ${msg}`,
        renderSpec: (conclusionPath, retryErrors) => buildReviewerSpec({
          template, caseId, round, baseSha, headSha, lastReviewedSha: effectiveLastReviewedSha,
          ...(incrementalScope ? { incrementalScope: true } : {}), changedFiles: changedPaths,
          ...(effectiveLastReviewedSha ? { incrementalChangedFiles } : {}), conclusionPath, approvedPlanPath,
          ...(planAdvisoryWatchpoints.length ? { planAdvisoryWatchpoints } : {}), priorFindings: priorOpenBlockers,
          ...(reusableCase ? { reservedFindingIds } : {}), overruledFindings: overruledContext, initialDiff, incrementalDiff,
          ...(resolvedRubrics.renderedSection ? { rubricsSection: resolvedRubrics.renderedSection } : {}),
          ...(retryErrors ? { retryErrors } : {}),
        }),
        validateConclusion: (parsed) => validateReviewerConclusionSemantics(hydratePriorBlockerAcceptanceCriteria(parsed, priorOpenBlockers), headSha),
        canRetryInvalid: (retryCount, errors) => stepReviewLoop(loopState, { type: "conclusion_invalid", retryCount, errors }, loopCfg).action.kind === "retry_same_round",
      });

      if (!session.ok) {
        const endIso = new Date().toISOString();
        if (session.kind === "dispatch_failed") {
          store.upsertCase(reusableCase ? { ...reusableCase, updatedAt: endIso } : { ...caseBaseRecord, status: "error", updatedAt: endIso });
          await settleWorktreeBadge(store, orca, { repoRoot, worktreePath, caseId, outcome: "clear", round }).catch(() => {});
          badgeSettled = true;
          await writeCommitStatusSafe(forge, headSha, "error", formatReviewStatusDescription("Review dispatch failed", caseId)).catch(() => {});
          forgeFinalized = true;
          return failReview("ORCA_DISPATCH_FAILED", session.errorMessage ?? `Failed to start reviewer worker (${session.notes.join("; ")})`, 10, { caseId, round, notes: session.notes });
        }
        const tamperedStep = session.kind === "tampered" ? stepReviewLoop(loopState, { type: "tampered" }, loopCfg) : null;
        const fail = {
          tampered: { status: "tampered" as const, reason: `${decision.reason} [tampered]`, close: Boolean(tamperedStep?.action.kind === "tampered" && tamperedStep.action.closeTerminal), code: "WORKTREE_TAMPERED", message: "Working tree or HEAD changed during review; round voided.", exitCode: 5, details: { caseId, round, headSha }, forgeState: "error" as const, forgeDesc: "Worktree modified during review; round voided" },
          timeout: { status: "error" as const, reason: session.roundRecord.reason, close: true, code: "REVIEW_TIMEOUT", message: `Reviewer timed out after ${timeoutMinutes}m.`, exitCode: 10, details: { caseId, round, dispatchId: session.kind === "timeout" ? session.dispatchId : "" }, forgeState: "error" as const, forgeDesc: `Review timed out (${timeoutMinutes}m)` },
          question: { status: "human" as const, reason: session.roundRecord.reason, close: false, code: "REVIEWER_QUESTION", message: `Reviewer asked a question requiring human input: ${session.kind === "question" ? session.questionBody : ""}`, exitCode: 3, details: { caseId, round, dispatchId: session.kind === "question" ? session.dispatchId : "", runId: session.kind === "question" ? session.runId : undefined }, forgeState: "pending" as const, forgeDesc: "Review requires human input" },
          invalid: { status: "human" as const, reason: session.roundRecord.reason, close: true, code: "INVALID_CONCLUSION", message: `Reviewer conclusion invalid after retry: ${session.kind === "invalid" ? session.errors.join("; ") : ""}`, exitCode: 3, details: { caseId, round, errors: session.kind === "invalid" ? session.errors : [] }, forgeState: "pending" as const, forgeDesc: "Invalid review conclusion; human required" },
        }[session.kind];
        store.upsertCase(reusableCase && session.kind === "timeout" ? { ...reusableCase, updatedAt: endIso } : { ...caseBaseRecord, status: fail.status, updatedAt: endIso });
        const attention = session.kind === "question" ? "reviewer_question" : session.kind === "invalid" ? "invalid_conclusion" : null;
        store.upsertRound({
          ...session.roundRecord, endedAt: endIso, reason: fail.reason,
          ...(attention ? { result: JSON.stringify({ attention }) } : {}),
        });
        if (!fail.close) await retainReviewer(session.dispatchId);
        await settleWorktreeBadge(store, orca, {
          repoRoot, worktreePath, caseId, outcome: fail.status === "human" ? "human" : "clear", round,
        }).catch(() => {});
        badgeSettled = true;
        await writeCommitStatusSafe(forge, headSha, fail.forgeState, formatReviewStatusDescription(fail.forgeDesc, caseId)).catch(() => {});
        forgeFinalized = true;
        if (fail.close) {
          await teardownAndDrainWorker(orca, {
            dispatchIds: collectTerminalDispatchIds(store, caseId, session.terminalHandle, session.ownedDispatchIds),
            activeDispatchId: session.dispatchId, terminalHandle: session.terminalHandle, settled: session.kind === "invalid",
            runId: session.runId, fromTerminal, ownedDispatchIds: session.ownedDispatchIds, pollIntervalMs,
          });
        } else if (fail.status === "human" && orca.renameTerminal && !isOrcaSessionHandle(session.terminalHandle)) {
          await orca.renameTerminal(session.terminalHandle, formatWorkerTerminalTitle("review", round, "human")).catch(() => {});
        }
        return failReview(fail.code, fail.message, fail.exitCode, fail.details);
      }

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
      persistFindings(store, caseId, round, conclusion);
      const persisted = frozen.downgraded.length || frozen.rekeyedIds.length || capped.downgraded.length
        ? {
            ...conclusion,
            ...(frozen.downgraded.length ? { convergence_downgrades: frozen.downgraded } : {}),
            ...(frozen.rekeyedIds.length ? { rekeyed_finding_ids: frozen.rekeyedIds } : {}),
            ...(capped.downgraded.length ? { rubric_downgrades: capped.downgraded } : {}),
          }
        : conclusion;
      store.upsertRound({ ...session.roundRecord, result: JSON.stringify(persisted), endedAt: endIso });
      if ("closeTerminal" in verdictStep.action && !verdictStep.action.closeTerminal) await retainReviewer(session.dispatchId);

      const baseData = {
        caseId, round, headSha, summary: conclusion.summary, findings: conclusion.findings, resolvedPriorIds: conclusion.resolved_prior_ids,
        agent: decision.pick.agent, model: decision.pick.model, family: decision.pick.family, crossFamily: decision.pick.crossFamily,
        terminalHandle: activeTerminal, reusedSession: isReuse, scope,
      };
      const closeSettled = () => teardownWorker(orca, { dispatchIds: collectTerminalDispatchIds(store, caseId, activeTerminal, session.ownedDispatchIds), terminalHandle: activeTerminal, settled: true });

      if (verdictStep.action.kind === "pass") {
        store.upsertCase({ ...caseBaseRecord, status: "pass", lastReviewedSha: headSha, updatedAt: endIso });
        progress("Publishing review result");
        const forgeStatus = await writeCommitStatusSafe(forge, headSha, "success", formatReviewStatusDescription(conclusion.summary, caseId, decision.pick.crossFamily));
        forgeFinalized = true;
        await settleWorktreeBadge(store, orca, { repoRoot, worktreePath, caseId, outcome: "clear", round }).catch(() => {});
        badgeSettled = true;
        if (verdictStep.action.closeTerminal) await closeSettled();
        const extra = frozen.downgraded.length && conclusion.findings.length ? `\n${formatFindingsForDisplay(conclusion.findings)}` : "";
        return { ...okOutput("review", { ...baseData, verdict: "PASS", forgeStatus }), plainText: `owlgate review: PASS (${caseId}, round ${round}, ${decision.pick.agent}/${decision.pick.model})\n${conclusion.summary}${extra}\n` };
      }
      if (verdictStep.action.kind === "escalate_human") {
        store.upsertCase({ ...caseBaseRecord, status: "human", lastReviewedSha: headSha, updatedAt: endIso });
        progress("Publishing review result");
        const forgeStatus = await writeCommitStatusSafe(forge, headSha, "failure", formatReviewStatusDescription(conclusion.summary, caseId));
        forgeFinalized = true;
        await settleWorktreeBadge(store, orca, { repoRoot, worktreePath, caseId, outcome: "human", round }).catch(() => {});
        badgeSettled = true;
        if (verdictStep.action.closeTerminal) await closeSettled();
        else if (orca.renameTerminal && !isOrcaSessionHandle(activeTerminal)) await orca.renameTerminal(activeTerminal, formatWorkerTerminalTitle("review", round, "human")).catch(() => {});
        return failReview("MAX_ROUNDS_REACHED", verdictStep.action.reason, 3, { caseId, round, scope, verdict: "BLOCK", findings: conclusion.findings, forgeStatus }, [conclusion.summary, formatFindingsForDisplay(conclusion.findings)]);
      }

      store.upsertCase({ ...caseBaseRecord, status: "block", lastReviewedSha: headSha, updatedAt: endIso });
      if (verdictStep.action.kind === "trigger_arbitration") {
        progress("Requesting Oracle arbitration");
        const arb = await runOracleArbitration({
          reviewCaseId: caseId, repoRoot, trigger: "auto_arbitrate", store, orca, forge, isFakeOrca: isFake,
          fromTerminal, stateDir, authorFamily, cliVersion, ...(ctx.env ? { env: ctx.env } : {}), timeoutMinutes,
          ...(ctx.pollIntervalMs !== undefined ? { pollIntervalMs: ctx.pollIntervalMs } : {}),
        });
        if (!arb.oracleCaseId) {
          await settleWorktreeBadge(store, orca, { repoRoot, worktreePath, caseId, outcome: "clear", round }).catch(() => {});
        }
        badgeSettled = true;
        forgeFinalized = true;
        if (arb.outcome === "pass_by_arbitration") {
          return { ...okOutput("review", { caseId, round, scope, verdict: "PASS", overruledByOracle: true, oracleCaseId: arb.oracleCaseId, rulings: arb.rulings, headSha, summary: arb.message }), plainText: `owlgate review: PASS (${arb.message})\n` };
        }
        if (arb.outcome === "escalate_human") {
          return failReview("ARBITRATION_ESCALATE_HUMAN", arb.message, 3, { caseId, round, scope, oracleCaseId: arb.oracleCaseId, rulings: arb.rulings }, [conclusion.summary, formatFindingsForDisplay(conclusion.findings)]);
        }
        const recovery = arb.outcome === "error" ? "Check the arbitration result with `owlgate status`." : FIX_BLOCKERS;
        return {
          exitCode: arb.exitCode === 0 ? 1 : arb.exitCode,
          output: okOutput("review", { caseId, round, scope, verdict: "BLOCK", recovery, headSha, summary: conclusion.summary, findings: conclusion.findings, oracleCaseId: arb.oracleCaseId, arbitrationOutcome: arb.outcome, rulings: arb.rulings, skipCommand: SKIP_ESCAPE_COMMAND }).output,
          plainText: withSkipFooter([`owlgate review: BLOCK after Oracle arbitration (${arb.oracleCaseId})`, arb.message, formatFindingsForDisplay(conclusion.findings)], recovery),
        };
      }

      progress("Publishing review result");
      const forgeStatus = await writeCommitStatusSafe(forge, headSha, "failure", formatReviewStatusDescription(conclusion.summary, caseId));
      forgeFinalized = true;
      await settleWorktreeBadge(store, orca, { repoRoot, worktreePath, caseId, outcome: "clear", round }).catch(() => {});
      badgeSettled = true;
      if (orca.renameTerminal && !isOrcaSessionHandle(activeTerminal)) await orca.renameTerminal(activeTerminal, formatWorkerTerminalTitle("review", round, "block")).catch(() => {});
      return {
        exitCode: 1,
        output: okOutput("review", { ...baseData, verdict: "BLOCK", arbitrationPending: false, forgeStatus, recovery: FIX_BLOCKERS, skipCommand: SKIP_ESCAPE_COMMAND }).output,
        plainText: withSkipFooter([`owlgate review: BLOCK (${caseId}, round ${round}, ${decision.pick.agent}/${decision.pick.model})`, conclusion.summary, formatFindingsForDisplay(conclusion.findings)], FIX_BLOCKERS),
      };
    } finally {
      if (!badgeSettled) {
        await settleWorktreeBadge(store, orca, { repoRoot, worktreePath, caseId, outcome: "clear", round }).catch(() => {});
      }
      if (!forgeFinalized) {
        await writeCommitStatusSafe(forge, headSha, "error", formatReviewStatusDescription("Review interrupted unexpectedly", caseId)).catch(() => {});
      }
    }
  } finally { store.close(); }
}
