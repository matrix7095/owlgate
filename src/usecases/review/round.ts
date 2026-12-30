import { randomUUID } from "node:crypto";
import { isWorktreeTampered, resolveCurrentBranch } from "../../adapters/git/index.js";
import type { ReviewerConclusion } from "../../contracts/index.js";
import { isOrcaSessionHandle } from "../../kernel/orca-handle.js";
import { stepReviewLoop } from "../../kernel/review-loop.js";
import { formatRiskMatchesCompact } from "../../kernel/risk.js";
import { hydrateBlockerAcceptanceCriteria as hydratePriorBlockerAcceptanceCriteria } from "../../kernel/findings.js";
import { validateReviewerConclusionSemantics } from "../../kernel/review-check.js";
import { encodeRoundResult } from "../../kernel/round-outcome.js";
import { formatWorkerTerminalTitle, reviewTabName } from "../../kernel/worktree-badge.js";
import { acquireWorktreeBadge } from "../badge.js";
import { trackingLine } from "../desk.js";
import { caseRoundDir } from "../evidence/case-files.js";
import { checkpointQuestion, type ReviewRecovery } from "../worker/recovery.js";
import { collectTerminalDispatchIds, teardownAndDrainWorker, teardownWorker } from "../worker/release.js";
import { PAUSED, runWorker, type Answered, type SessionBase, type Stopped, type Unstarted } from "../worker/run.js";
import type { Assignment } from "./assignment.js";
import type { ReviewRequest } from "./basis.js";
import type { OwnedReview } from "./owned.js";
import { freshSince } from "./queue.js";
import { refuseReview, type ReviewRefusal } from "./refusal.js";
import { storedWarnings } from "./risk.js";

/** Runs the reviewer of an owned round. A round without a valid answer is settled here. */
export async function askReviewer(owned: OwnedReview, request: ReviewRequest, work: Assignment): Promise<Answered<ReviewerConclusion> | ReviewRefusal> {
  const { desk, basis, claim, caseId, round } = owned, { choice: { pick }, step: { action } } = claim, isReuse = action.kind === "dispatch_reuse", { warningMatches, tier } = basis.risk;
  desk.progress(`Round ${round} · ${pick.agent}/${pick.model} · ${isReuse ? "reuse session" : "new session"}`);
  desk.progress(`${work.scope.reason} ${work.scope.fileCount} file(s) in the diff.`);
  if (warningMatches.length > 0) desk.progress(`High-risk review warning (${tier}): ${formatRiskMatchesCompact(warningMatches)}`);
  desk.progress(trackingLine(caseId));
  const tab = nameTab(owned), deadlineMs = claim.hasWaited ? claim.deadlineMs : Date.now() + Math.round(basis.timeoutMinutes * 60_000);
  if (Date.now() >= deadlineMs) return abandon(owned, { ok: false, kind: "budget_exhausted" });
  const { repoRoot, worktreePath } = desk;
  await acquireWorktreeBadge(owned.store, desk.orca, { repoRoot, worktreePath, caseId, stage: "review", round, timeoutMinutes: Math.max(1, Math.ceil((deadlineMs - Date.now()) / 60_000)) }).catch(() => {});
  await owned.announce("pending", `Reviewing R${round} · ${pick.agent}/${pick.model}`, pick.crossFamily);
  const recovery = recoveryOf(owned, request, work);
  const session = await startReviewer(owned, recovery, work, { deadlineMs, title: formatWorkerTerminalTitle("review", round, undefined, tab) });
  if (session.ok) return session;
  return "roundRecord" in session ? recordFailure(owned, session, tab, recovery, deadlineMs) : abandon(owned, session);
}

/** Two reviews of different repositories can run side by side, so the tab says which one it is. */
function nameTab({ desk, basis, store, caseId }: OwnedReview): string | undefined {
  return reviewTabName(desk.repo, caseId, store.listCases({ kind: "review", status: "running", sinceIso: freshSince(basis) }).filter((c) => c.caseId !== caseId).map((c) => c.repo));
}

/** Stops the previous reviewer when this round starts a new session. */
export async function closePreviousReviewer({ desk, basis, claim, store }: OwnedReview): Promise<void> {
  const { action } = claim.step, terminalHandle = action.kind === "dispatch_new" ? action.closePreviousTerminal : null;
  if (terminalHandle && basis.rework) await teardownWorker(desk.orca, { dispatchIds: collectTerminalDispatchIds(store, basis.rework.caseId, terminalHandle), settled: false });
}

function startReviewer(owned: OwnedReview, recovery: ReviewRecovery | null, work: Assignment, { deadlineMs, title }: { readonly deadlineMs: number; readonly title: string }) {
  const { desk, basis, claim, caseId, round } = owned, { choice, lastRound, loop, step: { action, nextState } } = claim;
  return runWorker<ReviewerConclusion>({
    orca: desk.orca, store: owned.store, repoRoot: desk.repoRoot, roundDir: caseRoundDir(desk.stateDir, caseId, round), retrySeed: `${caseId}:${round}:${randomUUID().slice(0, 8)}`,
    identity: { caseId, round, headSha: basis.headSha, trigger: "manual", ruleIndex: choice.ruleIndex, reason: choice.reason, pick: choice.pick, cliVersion: desk.ctx.cliVersion ?? null, promptHash: work.promptHash, startedAt: basis.startedAt },
    from: desk.from, checkTamper: true, timeoutMinutes: basis.timeoutMinutes, deadlineMs, pollIntervalMs: desk.pollIntervalMs, label: "reviewer", title, keepOpen: false, correctByDispatch: true, timing: claim.timing, progress: desk.progress,
    recordOpeningEffort: Boolean(basis.rework),
    ...(action.kind === "dispatch_reuse" ? { resume: { terminal: action.terminalHandle, runId: lastRound?.orcaRunId ?? undefined, sessionId: lastRound?.sessionId ?? null } } : {}), ...(recovery ? { recovery } : {}),
    missing: (path) => `conclusion file missing at ${path}`, malformed: (error) => `conclusion file is not valid JSON: ${error}`, render: (path, retryErrors) => work.render(path, retryErrors),
    check: (parsed) => validateReviewerConclusionSemantics(hydratePriorBlockerAcceptanceCriteria(parsed, work.prior.blockers), basis.headSha),
    mayRetry: (retryCount, errors) => stepReviewLoop(nextState, { type: "conclusion_invalid", retryCount, errors }, loop).action.kind === "retry_same_round",
  });
}

/** Only a first full review with the default base can take over the answer of an interrupted one. */
function recoveryOf({ desk, basis, claim, round }: OwnedReview, request: ReviewRequest, work: Assignment): ReviewRecovery | null {
  if (work.scope.kind !== "full" || request.isForced || basis.hasExplicitBase || request.pr || round !== 1 || basis.isRollingParent) return null;
  return {
    current: claim.record, stateDir: desk.stateDir, policy: JSON.stringify([basis.policy, basis.proof?.receipt, claim.choice.pick]), render: (id, path) => work.render(path, undefined, id),
    clean: () => resolveCurrentBranch(desk.repoRoot) === desk.branch && !isWorktreeTampered(desk.repoRoot, basis.headSha),
  };
}

/** No reviewer started. The case is given back. */
async function abandon(owned: OwnedReview, session: Unstarted): Promise<ReviewRefusal> {
  if (!owned.giveBack()) return owned.drop();
  const { caseId, round, basis: { timeoutMinutes } } = owned, fail = async (code: string, message: string, status: string, exitCode: number, details: Record<string, unknown>) => {
    await owned.badge("clear");
    await owned.announce("error", status);
    owned.leaveStatus();
    return refuseReview(code, message, exitCode, { caseId, round, ...details });
  };
  if (session.kind === "dispatch_failed") return fail("ORCA_DISPATCH_FAILED", session.errorMessage ?? `Failed to start reviewer worker (${session.notes.join("; ")})`, "Review dispatch failed", 10, { notes: session.notes });
  return session.kind === "paused" ? fail("PAUSED", PAUSED, "OwlGate is paused", 2, {})
    : fail("REVIEW_TIMEOUT", `Reviewer timed out after ${timeoutMinutes}m.`, `Review timed out (${timeoutMinutes}m)`, 10, { dispatchId: "" });
}

interface Failure {
  readonly status: "error" | "tampered" | "human"; readonly code: string; readonly message: string; readonly exitCode: number; readonly statusText: string; readonly note?: string;
  readonly attention?: "reviewer_question" | "invalid_conclusion"; readonly details: Readonly<Record<string, unknown>>;
}

function describeFailure({ basis: { timeoutMinutes, headSha }, claim }: OwnedReview, s: Stopped): Failure {
  const { dispatchId } = s;
  switch (s.kind) {
    case "worker_failed": {
      const message = `Reviewer ${s.failure} in Orca.`;
      return { status: "error", code: "ORCA_WORKER_FAILED", message, exitCode: 10, statusText: message, note: `${s.roundRecord.reason} [${message}]`, details: { dispatchId } };
    }
    case "tampered":
      return { status: "tampered", code: "WORKTREE_TAMPERED", message: "Working tree or HEAD changed during review; round voided.", exitCode: 5, statusText: "Worktree modified during review; round voided", note: `${claim.choice.reason} [tampered]`, details: { headSha } };
    case "timeout": return { status: "error", code: "REVIEW_TIMEOUT", message: `Reviewer timed out after ${timeoutMinutes}m.`, exitCode: 10, statusText: `Review timed out (${timeoutMinutes}m)`, details: { dispatchId } };
    case "question":
      return { status: "human", code: "REVIEWER_QUESTION", message: `Reviewer asked a question requiring human input: ${s.questionBody}`, exitCode: 3, statusText: "Review requires human input", attention: "reviewer_question", details: { dispatchId, runId: s.runId } };
    case "invalid":
      return { status: "human", code: "INVALID_CONCLUSION", message: `Reviewer conclusion invalid after retry: ${s.errors.join("; ")}`, exitCode: 3, statusText: "Invalid review conclusion; human required", attention: "invalid_conclusion", details: { errors: s.errors } };
  }
}

async function recordFailure(owned: OwnedReview, session: Stopped, tab: string | undefined, recovery: ReviewRecovery | null, deadlineMs: number): Promise<ReviewRefusal> {
  const { basis, claim: { timing }, store, caseId, round, desk } = owned, { status, attention, note, ...fail } = describeFailure(owned, session), hasEnded = session.kind === "invalid" || session.kind === "worker_failed";
  timing.enter();
  const endedAt = new Date().toISOString();
  const checkpoint = session.kind === "question" && recovery && timing.attempts === 1 && checkpointQuestion(recovery, session.roundRecord, endedAt, deadlineMs);
  const result = encodeRoundResult({ ...session.opening, ...(owned.claim.sequence ? { review_scope: { blockedCaseId: owned.claim.sequence.source.caseId } } : {}),
    ...(checkpoint ? { question_checkpoint: checkpoint } : {}), ...(attention ? { attention } : {}), ...storedWarnings(basis.risk), timing_ms: timing.ms, attempts: timing.attempts });
  const end = { round: { ...session.roundRecord, endedAt, ...(note ? { reason: note } : {}), result } };
  const isOwned = basis.rework && (session.kind === "timeout" || session.kind === "worker_failed") ? owned.giveBack(end) : owned.settle({ status }, end);
  if (!isOwned) {
    await stopReviewer(owned, session, hasEnded);
    return owned.drop(session.roundRecord);
  }
  // The owner answers a question in the reviewer's own tab.
  if (session.kind === "question") await keepReviewerOpen(owned, session.dispatchId);
  await owned.badge(status === "human" ? "human" : "clear");
  await owned.publish(status === "human" ? "pending" : "error", fail.statusText);
  if (session.kind !== "question") await stopReviewer(owned, session, hasEnded, collectTerminalDispatchIds(store, caseId, session.terminalHandle, session.ownedDispatchIds));
  else if (!isOrcaSessionHandle(session.terminalHandle)) await desk.orca.renameTerminal?.(session.terminalHandle, formatWorkerTerminalTitle("review", round, "human", tab)).catch(() => {});
  const refusal = refuseReview(fail.code, fail.message, fail.exitCode, { caseId, round, ...fail.details });
  return session.kind === "question" && !checkpoint ? { ...refusal, needsFreshReview: true } : refusal;
}

async function keepReviewerOpen({ desk }: OwnedReview, dispatchId: string): Promise<void> {
  if (desk.orca.workerKeepOpen && !await desk.orca.workerKeepOpen(dispatchId).catch(() => false)) desk.progress("Orca could not keep the reviewer tab open. A later review may start a new session.");
}

export function stopReviewer({ desk }: OwnedReview, { ownedDispatchIds, dispatchId, runId }: SessionBase, settled: boolean, dispatchIds = ownedDispatchIds): Promise<void> {
  return teardownAndDrainWorker(desk.orca, { dispatchIds, activeDispatchId: dispatchId, settled, runId, fromTerminal: desk.from, ownedDispatchIds, pollIntervalMs: desk.pollIntervalMs });
}
