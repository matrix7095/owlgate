import type { ReviewerConclusion } from "../../contracts/index.js";
import { mergeFindings } from "../../kernel/findings.js";
import type { ModelPick } from "../../kernel/policy.js";
import { stepReviewLoop } from "../../kernel/review-loop.js";
import { enforceRoundConvergenceFreeze, filterAlreadyOverruledFindings } from "../../kernel/review-convergence.js";
import { encodeRoundResult } from "../../kernel/round-outcome.js";
import { enforceReviewerRubricSeverityCap } from "../../kernel/rubrics.js";
import type { CaseRecord, FindingRecord } from "../../ports/store.js";
import { hasPlanReceipt, planStillHolds } from "../evidence/plan-approval.js";
import { inspectPlanGate } from "../evidence/plan-gate.js";
import { hasScopeMoved, readProjectScope, scopeBasis } from "../evidence/project-scope.js";
import { arbitrate, type ArbitrationResult } from "../oracle/arbitrate.js";
import type { ForgeStatusWriteSummary } from "../publish.js";
import { closeCaseTerminals, teardownWorker } from "../worker/release.js";
import type { Answered } from "../worker/run.js";
import type { Assignment } from "./assignment.js";
import type { ReviewBasis, ReviewRequest } from "./basis.js";
import type { OwnedReview } from "./owned.js";
import { refuseReview, type ReviewRefusal } from "./refusal.js";
import { syncFingerprint, type ReviewScope } from "./reuse.js";
import { storedWarnings, withRiskPrefix } from "./risk.js";
import { earlierBlocks } from "../records.js";
import { stopReviewer } from "./round.js";

/** What the reviewer's answer counts for, and everything that follows from it. */
interface Judged {
  readonly basis: ReviewBasis; readonly caseId: string; readonly round: number; readonly scope: ReviewScope; readonly conclusion: ReviewerConclusion; readonly pick: ModelPick;
  readonly terminalHandle: string | null; readonly isReusedSession: boolean; readonly recoveredFrom: string | undefined; readonly hasDowngrades: boolean;
  readonly unverifiedPriorNoteCount: number;
}
export type ReviewVerdict =
  | (Judged & { readonly kind: "judged"; readonly verdict: "pass" | "block"; readonly forgeStatus: ForgeStatusWriteSummary })
  /** The rounds are used up, and the owner has to look at the rest. */
  | (Judged & { readonly kind: "exhausted"; readonly reason: string; readonly forgeStatus: ForgeStatusWriteSummary })
  | (Judged & { readonly kind: "arbitrated"; readonly arbitration: ArbitrationResult });

export async function settleVerdict(owned: OwnedReview, request: ReviewRequest, work: Assignment, plan: CaseRecord | null, session: Answered<ReviewerConclusion>): Promise<ReviewVerdict | ReviewRefusal> {
  const { basis, claim, caseId, round } = owned, { choice: { pick }, step: { action, nextState }, loop } = claim, { terminalHandle, sessionId, dispatchId, recoveredFrom } = session;
  const weighed = weigh(owned, work, session.conclusion), { conclusion } = weighed;
  const blocked = claim.sequence?.blocks ?? (basis.rework ? earlierBlocks(owned.store, caseId) : 0);
  const next = stepReviewLoop({ ...nextState, round: round + blocked }, { type: "conclusion_valid", conclusion, reviewer: { agent: pick.agent, model: pick.model, effort: pick.effort, family: pick.family, terminalHandle, sessionId, dispatchId } }, loop).action;
  const end = {
    round: { ...session.roundRecord, result: encodeAnswer(owned, request, work, weighed, session, plan?.caseId ?? null), endedAt: new Date().toISOString() },
    findings: mergeFindings(owned.store.listFindings(caseId), caseId, round, conclusion.resolved_prior_ids, conclusion.findings),
  };
  const lost = async () => {
    if (!recoveredFrom) await stopReviewer(owned, session, true);
    return owned.drop(session.roundRecord);
  };
  const verdict = next.kind === "pass" ? "pass" : next.kind === "escalate_human" ? "human" : "block", moved = findMovedRules(owned, verdict);
  if (moved) return dropVerdict(owned, session, moved, lost);
  if (verdict === "pass" && basis.proof) {
    // The receipt is checked against the stored round, so the round is recorded before the case is settled.
    if (!owned.saveRound(end)) return lost();
    if (!isPlanStillProven(owned)) return refuseReview("PLAN_EVIDENCE_CHANGED", "Plan evidence changed during review. Recheck the plan before retrying.", 2, { caseId });
  }
  const isPlanGone = !basis.proof && plan !== null && !planStillHolds(owned.desk, owned.store, plan, basis.headSha);
  if (!owned.settle({ ...(isPlanGone ? { planPath: null, planHash: null } : {}), status: verdict, lastReviewedSha: basis.headSha }, end)) return lost();

  const unverifiedPriorNoteCount = countUnverifiedPriorNotes(claim.priorFindings, conclusion);
  const judged: Judged = { basis, caseId, round, scope: work.scope, conclusion, pick, terminalHandle: recoveredFrom ? null : terminalHandle, isReusedSession: action.kind === "dispatch_reuse", recoveredFrom, hasDowngrades: weighed.downgraded.length > 0, unverifiedPriorNoteCount };
  if (next.kind === "trigger_arbitration") return { ...judged, kind: "arbitrated", arbitration: await askArbiter(owned, session) };
  owned.desk.progress("Publishing review result");
  const forgeStatus = await owned.publish(verdict === "pass" ? "success" : "failure", withRiskPrefix(basis.risk, conclusion.summary), verdict === "pass" ? pick.crossFamily : undefined);
  await owned.badge(verdict === "human" ? "human" : "clear");
  await closeReviewer(owned, session);
  return next.kind === "escalate_human" ? { ...judged, kind: "exhausted", reason: next.reason, forgeStatus } : { ...judged, kind: "judged", verdict: verdict === "pass" ? "pass" : "block", forgeStatus };
}

function countUnverifiedPriorNotes(prior: readonly FindingRecord[], conclusion: ReviewerConclusion): number {
  if (!prior.length) return 0;
  const addressed = new Set(conclusion.resolved_prior_ids);
  for (const finding of conclusion.findings) {
    addressed.add(finding.id);
    if (finding.prior_id) addressed.add(finding.prior_id);
  }
  return prior.filter((f) => f.status === "open" && f.severity !== "blocker" && !addressed.has(f.findingId)).length;
}

const closeReviewer = async ({ store, desk, caseId }: OwnedReview, { recoveredFrom, ownedDispatchIds }: Answered<ReviewerConclusion>): Promise<void> => {
  if (!recoveredFrom) await closeCaseTerminals(store, desk.orca, caseId, ownedDispatchIds);
  else if (ownedDispatchIds.length) await teardownWorker(desk.orca, { dispatchIds: ownedDispatchIds, settled: true });
};

/** Overruled findings do not count again, later rounds converge, and advisory rubrics cannot block. */
function weigh({ desk, basis, round }: OwnedReview, { prior, rubrics, since, isIncremental, newDiff, newFiles }: Assignment, answer: ReviewerConclusion) {
  const overruledIds = new Set(prior.overruledById.keys()), sameReviewedSha = since === basis.headSha;
  const filtered = filterAlreadyOverruledFindings(answer, overruledIds, prior.blockers, { sameReviewedSha, overruledById: prior.overruledById });
  const frozen = enforceRoundConvergenceFreeze(filtered.conclusion, {
    round, lastReviewedSha: since, ...(isIncremental ? { incrementalScope: true } : {}), sameReviewedSha, incrementalDiff: newDiff, incrementalChangedFiles: newFiles, repoRoot: desk.repoRoot,
    priorFindings: prior.blockers, priorNonBlockers: prior.nonBlockers, reservedFindingIds: new Set(prior.ids), overruledIds,
  });
  const capped = enforceReviewerRubricSeverityCap(frozen.conclusion, rubrics.active);
  return { conclusion: capped.conclusion, downgraded: frozen.downgraded, rekeyedIds: frozen.rekeyedIds, rubricDowngrades: capped.downgraded };
}

function encodeAnswer({ desk, basis, claim: { timing, choice, sequence } }: OwnedReview, request: ReviewRequest, { scope, template, rubricDocs, replaced }: Assignment, weighed: ReturnType<typeof weigh>, { recoveredFrom, opening }: Answered<ReviewerConclusion>, planId: string | null): string {
  const { conclusion, downgraded, rekeyedIds, rubricDowngrades } = weighed, { proof } = basis;
  timing.enter();
  return encodeRoundResult({
    ...conclusion, ...opening, ...(recoveredFrom ? { recovered_from: recoveredFrom } : {}), timing_ms: timing.ms, attempts: timing.attempts,
    base_sha: basis.baseSha, project_scope: scopeBasis(basis.scope), sync_fingerprint: syncFingerprint(desk, basis, template, rubricDocs),
    ...(conclusion.verdict === "PASS" ? { status_same_family: choice.pick.crossFamily === false } : {}),
    review_scope: {
      ...(conclusion.verdict === "BLOCK" ? { rollingParent: basis.isRollingParent, planId,
        ...(sequence ? { earlierBlocks: sequence.blocks, earlierArbitrations: sequence.arbitrations } : {}) } : {}),
      kind: scope.kind, earlierCaseId: replaced?.caseId ?? null, priorSha: scope.priorSha, fileCount: scope.fileCount, force: request.isForced, baseSource: request.baseSource, previousCaseId: basis.latest?.caseId ?? null },
    ...(downgraded.length ? { convergence_downgrades: downgraded } : {}), ...(rekeyedIds.length ? { rekeyed_finding_ids: rekeyedIds } : {}), ...(rubricDowngrades.length ? { rubric_downgrades: rubricDowngrades } : {}),
    ...storedWarnings(basis.risk), ...(proof ? { plan_evidence: proof.receipt } : {}),
  });
}

/** What changed on the default branch meanwhile and makes the verdict worthless. */
function findMovedRules({ desk, basis }: OwnedReview, verdict: string): "project scope" | "plan rules" | null {
  if (hasScopeMoved(basis.scope, readProjectScope(desk.repoRoot))) return "project scope";
  return verdict === "pass" && !basis.proof && !["off", "clear"].includes(inspectPlanGate(desk.repoRoot, basis.headSha).kind) ? "plan rules" : null;
}

async function dropVerdict(owned: OwnedReview, session: Answered<ReviewerConclusion>, what: "project scope" | "plan rules", lost: () => Promise<ReviewRefusal>): Promise<ReviewRefusal> {
  const { caseId, round } = owned, message = `The ${what} on the default branch changed during the review. Its verdict was not recorded. Run owlgate review again.`;
  if (!owned.giveBack({ round: { ...session.roundRecord, endedAt: new Date().toISOString(), result: encodeRoundResult({ ...session.opening, summary: message }) } })) return lost();
  await closeReviewer(owned, session);
  await owned.publish("error", `The ${what} changed during review`);
  return refuseReview(what === "project scope" ? "SCOPE_CHANGED" : "PLAN_EVIDENCE_CHANGED", message, 2, { caseId, round });
}

function isPlanStillProven({ desk, basis: { headSha }, store, claim }: OwnedReview): boolean {
  const gate = inspectPlanGate(desk.repoRoot, headSha);
  return gate.kind === "required" && hasPlanReceipt(desk, store, gate, { ...claim.record, lastReviewedSha: headSha });
}

/** Too many rounds ended with a block, so Oracle rules on what is left. It takes over the icon and the commit status. */
async function askArbiter(owned: OwnedReview, session: Answered<ReviewerConclusion>): Promise<ArbitrationResult> {
  const { desk, basis: { timeoutMinutes }, claim: { authorFamily }, forge, caseId: reviewCaseId } = owned;
  desk.progress("Requesting Oracle arbitration");
  await closeReviewer(owned, session);
  const result = await arbitrate(desk, { reviewCaseId, trigger: "auto_arbitrate", forge, authorFamily, timeoutMinutes });
  owned.leaveStatus();
  if (result.oracleCaseId) owned.leaveBadge(); else await owned.badge("clear");
  return result;
}
