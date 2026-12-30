import { getSharedTranscriptTokenResolver } from "../../adapters/fs/session-tokens.js";
import { isWorktreeTampered } from "../../adapters/git/index.js";
import { decide, type PolicyDecision } from "../../kernel/policy.js";
import { DEFAULT_WORKER_LIVENESS_MARGIN_MS, stepReviewLoop, type ReviewLoopConfig, type ReviewLoopStep, type ReviewState } from "../../kernel/review-loop.js";
import type { CaseRecord, FindingRecord, RoundRecord } from "../../ports/store.js";
import { resolveAuthor } from "../author.js";
import { discoverPolicyModels } from "../models.js";
import { countDecidedArbitrations, makeCaseRecord } from "../records.js";
import { closeCaseTerminals } from "../worker/release.js";
import { inspectWorkerTerminal } from "../worker/terminal.js";
import { ReviewTiming } from "../worker/timing.js";
import { policyInput, type ReviewBasis, type ReviewDesk, type ReviewRequest } from "./basis.js";
import { priorBlocks, type BlockSequence } from "./continuity.js";
import { newReviewId } from "./instant.js";
import { refuseReview, type ReviewRefusal } from "./refusal.js";
import { shortSha } from "./reuse.js";

/** Picks a reviewer and waits until that agent has a free slot. Then this process owns the round. */
export interface ReviewClaim {
  readonly sequence: BlockSequence | null;
  readonly record: CaseRecord; readonly step: ReviewLoopStep; readonly loop: ReviewLoopConfig; readonly choice: ReviewerChoice; readonly authorFamily: string | null;
  /** The round before this one in the same case. */
  readonly lastRound: RoundRecord | null; readonly priorFindings: readonly FindingRecord[];
  readonly timing: ReviewTiming; readonly deadlineMs: number; readonly hasWaited: boolean;
}
export type ReviewerChoice = Extract<PolicyDecision, { action: "review" }>;
type ApprovedPlan = Pick<CaseRecord, "planPath" | "planHash"> | null;
interface Slot { readonly activeCount: number; readonly limit: number }

const PROGRESS_EVERY_MS = 15_000;
export const isUnsettled = (f: FindingRecord): boolean => f.status === "open" || f.status === "upheld";
/** Age cutoff for tab labels and older reservations without a recorded deadline. */
export const freshSince = ({ timeoutMinutes }: ReviewBasis): string => new Date(Date.now() - timeoutMinutes * 60_000 - DEFAULT_WORKER_LIVENESS_MARGIN_MS).toISOString();

export async function claimReview(desk: ReviewDesk, basis: ReviewBasis, plan: CaseRecord | null, request: ReviewRequest): Promise<ReviewClaim | ReviewRefusal> {
  const { rework, config, headSha, observed } = basis, caseId = rework?.caseId ?? newReviewId(), store = desk.ledger.openForWork();
  const sequence = priorBlocks(desk, basis, request, plan);
  const pool = await findReviewers(desk, basis, caseId);
  let choice = await pool.choose();
  if (choice.action !== "review") return refuseReview("NO_AVAILABLE_MODEL", choice.reason, 4, { role: choice.action === "no_model" ? choice.role : "reviewer" });
  if (choice.pick.catalogNote) desk.progress(choice.pick.catalogNote);
  const priorFindings = rework ? store.listFindings(rework.caseId) : [], loop = { arbitrateAfter: config.arbitrate_after, maxRounds: config.max_rounds, rotateAfterRounds: config.rotate_after_rounds, rotateAfterTokens: config.rotate_after_tokens };
  const deadlineMs = Date.now() + Math.round(basis.timeoutMinutes * 60_000), timing = new ReviewTiming(), { lastRound, session } = pool;
  timing.enter("queue");
  let full: Slot | null = null, toldAt = 0;
  for (;;) {
    const { agent, model } = choice.pick;
    if (full && Date.now() >= deadlineMs) return refuseReview("REVIEW_TIMEOUT", `Timed out waiting for ${agent} concurrency slot (${full.activeCount}/${full.limit} active across worktrees).`, 10, { caseId, agent });
    const state = describeState(desk, basis, caseId, { lastRound, priorFindings, choice, sequence }, pool.previousEffort);
    const step = stepReviewLoop(state, { type: "start_round", headSha, ...session, selectedAgent: agent, selectedModel: model, selectedEffort: choice.pick.effort }, loop);
    const record = recordOf(desk, basis, caseId, step.nextState.round, plan);
    const slot = store.tryBeginRunningCaseWithSlot(record, { agent, maxConcurrentPerAgent: config.max_concurrent_per_agent, freshCutoffIso: freshSince(basis), deadlineMs, observed });
    if (slot.acquired) {
      timing.enter();
      return { sequence, record, step, loop, choice, authorFamily: pool.authorFamily, lastRound, priorFindings, timing, deadlineMs, hasWaited: full !== null };
    }
    if (slot.changedCaseId) return refuseReview("REVIEW_CHANGED", "Review state changed while waiting. Inspect the latest case before retrying.", 2, { caseId: slot.changedCaseId });
    if (slot.busyCaseId) return refuseReview("REVIEW_IN_PROGRESS", "A review is already running in this worktree.", 2, { caseId: slot.busyCaseId });
    full = slot;
    if (isWorktreeTampered(desk.repoRoot, headSha)) return refuseReview("WORKTREE_TAMPERED", "Working tree or HEAD changed while waiting for review concurrency slot.", 5, { caseId, headSha });
    const nowMs = Date.now();
    if (nowMs >= deadlineMs) continue;
    if (nowMs - toldAt >= PROGRESS_EVERY_MS) {
      desk.progress(`Waiting for ${agent} review slot (${slot.activeCount}/${slot.limit} active across worktrees)`);
      toldAt = nowMs;
    }
    await new Promise<void>((done) => { setTimeout(done, Math.min(desk.pollIntervalMs, deadlineMs - nowMs)); });
    const next = await pool.choose();
    if (next.action === "review") choice = next;
  }
}

/** The models that can review now, and the reviewer of the last round if it still runs. */
async function findReviewers(desk: ReviewDesk, basis: ReviewBasis, caseId: string) {
  const { ctx, orca, ledger } = desk, { rework, latest, config } = basis, store = ledger.openForWork();
  await ledger.stopOrphans();
  if (latest?.status === "block" && !rework) await closeCaseTerminals(store, orca, latest.caseId);
  desk.progress(`Checking models for ${basis.changedPaths.length} changed file(s) at ${shortSha(basis.headSha)}`);
  const [{ available, unavailableAgents }, { authorAgent, authorFamily }] = await Promise.all([
    discoverPolicyModels(desk, basis.policy.roles), resolveAuthor({ ...ctx, orca }, desk.namedAuthor),
  ]);
  const rounds = rework ? store.listRounds(rework.caseId) : [], lastRound = rounds.at(-1) ?? null;
  const worker = lastRound?.terminalHandle ? await inspectWorkerTerminal(orca, lastRound.terminalHandle) : null;
  const session = {
    reviewerAlive: worker?.alive ?? false,
    totalTokens: worker?.alive && rework ? retainedTokens(desk, rework.worktreePath, rounds, worker.sessionId) : null,
  };
  // Older sessions could record a new selection without requesting it on the retained handle.
  const previousEffort = lastRound && rounds.every(r => r.terminalHandle !== lastRound.terminalHandle || r.effort === lastRound.effort) ? lastRound.effort : null;
  const reviewState = rework && { round: rework.round, ...session, agent: lastRound?.agent ?? null, model: lastRound?.model ?? null, effort: previousEffort };
  const choose = async (): Promise<PolicyDecision> => {
    ledger.recoverOrphans();
    const active = store.countActiveRunningAgents(freshSince(basis), caseId), busyAgents = new Set([...active].filter(([, count]) => count >= config.max_concurrent_per_agent).map(([agent]) => agent));
    const decision = decide(basis.policy, policyInput(basis, { authorAgent, authorFamily, available, unavailableAgents, reviewState, busyAgents }), basis.glob);
    await ledger.stopOrphans();
    return decision;
  };
  return { choose, authorFamily, lastRound, session, previousEffort };
}

/** A stored ID can come from timing alone. Without a live ID, verify a task or dispatch from this session's transcript prefix. */
function retainedTokens({ env }: ReviewDesk, worktreePath: string, rounds: readonly RoundRecord[], liveId: string | null): number | null {
  const last = rounds.at(-1), sessionId = liveId?.trim() || null, storedId = last?.sessionId?.trim(), expectedId = sessionId || storedId;
  if (!last || !expectedId || (sessionId && storedId && sessionId !== storedId)) return null;
  // Later turns in a long session may be beyond the prefix. Only the same uninterrupted session can supply earlier evidence.
  const previous = rounds.findLastIndex(r => r.agent !== last.agent || r.terminalHandle !== last.terminalHandle || r.sessionId !== last.sessionId);
  const inputs = rounds.slice(previous + 1).map(({ agent, startedAt, endedAt, orcaTaskId, orcaDispatchId }) => ({
    agent, startedAt, endedAt, sessionId, terminalHandle: null, ...(sessionId ? {} : { orcaTaskId, orcaDispatchId }),
  }));
  try {
    const transcripts = getSharedTranscriptTokenResolver(env?.["HOME"] || env?.["USERPROFILE"] || undefined, env);
    const { roundSessionIds, roundTokens } = transcripts.resolveCaseRoundTranscripts(worktreePath, inputs, { requireVerifiedMatch: true });
    return roundTokens[roundSessionIds.indexOf(expectedId)] ?? null;
  } catch { return null; }
}

function describeState(desk: ReviewDesk, { rework }: ReviewBasis, caseId: string, { lastRound, priorFindings, sequence, choice: { pick } }: Pick<ReviewClaim, "sequence" | "lastRound" | "priorFindings" | "choice">, previousEffort: string | null): ReviewState {
  const { repo, branch, worktreePath } = desk, terminalHandle = lastRound?.terminalHandle;
  return {
    caseId, repo, branch, worktreePath, round: rework?.round ?? 0, lastReviewedSha: rework?.lastReviewedSha ?? null, lastVerdict: rework ? "BLOCK" : null,
    openFindings: priorFindings.filter(isUnsettled).map(({ findingId: id, severity, file, line, claim, status }) => ({ id, severity, file, line, claim, status })),
    reviewer: lastRound && terminalHandle ? {
      agent: lastRound.agent ?? pick.agent, model: lastRound.model ?? pick.model, family: lastRound.family ?? pick.family, effort: previousEffort,
      terminalHandle, sessionId: lastRound.sessionId, dispatchId: lastRound.orcaDispatchId,
    } : null,
    arbitrations: rework ? countDecidedArbitrations(desk.ledger.open(), repo, rework.caseId) : sequence?.arbitrations ?? 0,
  };
}

const recordOf = ({ repo, branch, worktreePath }: ReviewDesk, { rework, baseSha, startedAt }: ReviewBasis, caseId: string, round: number, plan: ApprovedPlan): CaseRecord => makeCaseRecord({
  caseId, role: "reviewer", kind: "review", repo, branch, worktreePath, status: "running", round, baseSha, lastReviewedSha: rework?.lastReviewedSha ?? null,
  planPath: plan?.planPath ?? null, planHash: plan?.planHash ?? null, createdAt: rework?.createdAt ?? startedAt, updatedAt: new Date().toISOString(),
});
