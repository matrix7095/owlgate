import { decodeRoundOutcome } from "../../kernel/round-outcome.js";
import { workerFailure } from "../worker/poll.js";
import { ORCA_TERMINAL_REQUIRED_MSG } from "../desk.js";
import { prepareAssignment } from "./assignment.js";
import { readReviewBasis, type ReviewDesk, type ReviewRequest, type ReviewBasis } from "./basis.js";
import { settleByPolicy, type OwnerRequired, type Skipped } from "./instant.js";
import { OwnedReview } from "./owned.js";
import { findApprovedPlan } from "./prior.js";
import { claimReview } from "./queue.js";
import { refuseReview, type ReviewRefusal } from "./refusal.js";
import { reuseEarlierPass, type AlreadyPassed, type CarriedForward } from "./reuse.js";
import { askReviewer, closePreviousReviewer } from "./round.js";
import { settleVerdict, type ReviewVerdict } from "./verdict.js";

export type ReviewResult = Skipped | OwnerRequired | AlreadyPassed | CarriedForward | ReviewVerdict | ReviewRefusal;

/** Reviews the current commit. The policy or an earlier PASS can answer first; otherwise an independent reviewer does. */
export async function review(desk: ReviewDesk, request: ReviewRequest): Promise<ReviewResult> {
  const basis = await readReviewBasis(desk, request);
  if (basis.kind === "refused") return basis;
  const settled = await settleByPolicy(desk, request, basis) ?? await reuseEarlierPass(desk, request, basis);
  if (settled) return settled;
  if (!desk.canDispatch) return refuseReview("NO_ORCA_TERMINAL", ORCA_TERMINAL_REQUIRED_MSG);
  const waiting = await pendingQuestion(desk, request, basis);
  if (waiting) return waiting;
  const forge = await desk.forge(), plan = findApprovedPlan(desk, basis), claim = await claimReview(desk, basis, plan);
  if ("kind" in claim) return claim;
  const owned = new OwnedReview(desk, basis, claim, forge);
  try {
    await closePreviousReviewer(owned);
    const work = prepareAssignment(desk, request, basis, claim, plan), session = await askReviewer(owned, request, work);
    return "kind" in session ? session : await settleVerdict(owned, request, work, plan, session);
  } finally {
    await owned.close();
  }
}

/** Leave a live question in place. Only the normal review path can judge its answer. */
async function pendingQuestion(desk: ReviewDesk, request: ReviewRequest, basis: ReviewBasis): Promise<ReviewRefusal | null> {
  const { observed, headSha, baseSha } = basis;
  if (request.isForced || request.pr || basis.hasExplicitBase || observed?.status !== "human" || observed.baseSha !== baseSha || observed.round !== 1) return null;
  const { caseId, round } = observed, source = desk.ledger.open().getRound(caseId, round);
  const checkpoint = decodeRoundOutcome(source?.result)?.questionCheckpoint, dispatchId = source?.orcaDispatchId;
  if (!dispatchId || !checkpoint || source.headSha !== headSha || Date.now() >= checkpoint.deadlineMs) return null;
  const read = await desk.orca.workerRead({ dispatchId, limit: 1 }).catch(() => null);
  if (!read?.ok || read.dispatchId !== dispatchId || workerFailure(read) || Date.now() >= checkpoint.deadlineMs) return null;
  if (!read.attention.includes("input") && read.outcome !== "in_progress" && read.workerState !== "running") return null;
  return refuseReview("REVIEWER_QUESTION", "The original reviewer has not finished yet.", 3, { caseId, round, dispatchId, runId: source.orcaRunId });
}
