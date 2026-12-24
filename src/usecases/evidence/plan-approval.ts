import { normalizeWorktreePath } from "../../adapters/fs/path.js";
import { isCommitAncestor, readProjectSource } from "../../adapters/git/index.js";
import { isObjectId } from "../../kernel/git-output.js";
import { replayBlockers } from "../../kernel/plan-convergence.js";
import { confirmationState } from "../../kernel/plan-confirmation.js";
import { samePlanReceipt, selectDeliveryPlan, type PlanReceipt } from "../../kernel/plan-evidence.js";
import { decodeRoundOutcome, isJudgedPlan, type RoundOutcome } from "../../kernel/round-outcome.js";
import type { CaseRecord, RoundRecord, StorePort } from "../../ports/store.js";
import { readPlanSnapshot } from "./case-files.js";
import { isRenamedWorktreeLineage } from "./lineage.js";
import { PLAN_UNAVAILABLE, planGlob, readGitStrictly, type RequiredPlan } from "./plan-gate.js";
import { caseProject } from "./plan-history.js";
import { judgedUnderRules, planConfirmationOn, readPlanRules } from "./plan-rules.js";
import { judgedUnderScope, readProjectScope } from "./project-scope.js";

/** Whether an earlier answer to a plan still counts, and for which commits. */
type Ledger = Pick<StorePort, "getCase" | "getRound" | "listCases" | "listRounds">;
export interface PlanIdentity { readonly repo: string; readonly repoRoot: string; readonly branch: string; readonly stateDir: string; readonly env?: NodeJS.ProcessEnv }
interface JudgedRound { readonly record: RoundRecord; readonly answer: RoundOutcome }

/**
 * The latest answer to `plan`, or null unless it can be used again at `headSha`. Its rounds must show that Oracle answered every open
 * blocker. It was given for this project on a commit that is still in the history, it has its snapshot, its scope and its plan rules, and no
 * later version of the same file was judged. A confirmed answer is checked through the round that waited for the owner.
 */
export function heldPlanAnswer(input: PlanIdentity, db: Ledger, plan: CaseRecord, headSha: string | null): RoundOutcome | null {
  const round = db.getRound(plan.caseId, plan.round), outcome = decodeRoundOutcome(round?.result);
  const text = readPlanSnapshot(input.stateDir, plan, plan.round, plan.planHash);
  if (!round?.endedAt || !outcome?.planHash || outcome.planHash !== plan.planHash || text === null) return null;
  const last = findLastAnswer(db, plan);
  if (!last || !(outcome.confirmed ? isConfirmationOf(input, plan, last, outcome, text) : last.record.round === plan.round)) return null;
  const isInHistory = (sha: string | null) => sha === headSha || (!!sha && !!headSha && isCommitAncestor(input.repoRoot, sha, headSha));
  if (!isInHistory(round.headSha) || !isInHistory(last.record.headSha)) return null;
  if (caseProject(input.repoRoot, readProjectSource(input.repoRoot), [last.record]) !== "here") return null;
  const scope = readProjectScope(input.repoRoot);
  if (!judgedUnderScope(input, round, scope) || !judgedUnderRules(outcome, readPlanRules(input.repoRoot, scope, input.env))) return null;
  return isLatestVersion(input, db, plan, last.record) ? outcome : null;
}

/** The last round that Oracle judged, unless an open blocker was left unanswered on the way. */
function findLastAnswer(db: Ledger, plan: CaseRecord): JudgedRound | null {
  const judged = db.listRounds(plan.caseId).flatMap((record): JudgedRound[] => {
    const answer = decodeRoundOutcome(record.result);
    return isJudgedPlan(answer) && !answer.confirmed ? [{ record, answer }] : [];
  });
  return replayBlockers(judged.map((j) => j.answer)).unanswered.length > 0 ? null : judged.at(-1) ?? null;
}

/** True when the owner confirmed exactly the version that Oracle asked about. */
function isConfirmationOf({ stateDir }: PlanIdentity, plan: CaseRecord, { record, answer }: JudgedRound, outcome: RoundOutcome, text: string): boolean {
  const { caseId } = plan, { round } = record, asked = readPlanSnapshot(stateDir, plan, round, answer.planHash);
  return Boolean(answer.confirmPending) && outcome.confirmedFrom === `${caseId}/r${round}` && asked !== null && confirmationState(asked, text, { caseId, round }) === "confirmed";
}

function isLatestVersion({ repo }: PlanIdentity, db: Ledger, plan: CaseRecord, judged: RoundRecord): boolean {
  const judgedAt = Date.parse(judged.endedAt ?? ""), path = plan.planPath && normalizeWorktreePath(plan.planPath);
  if (!Number.isFinite(judgedAt)) return false;
  return !db.listCases({ role: "oracle", kind: "plan", repo, worktreePath: plan.worktreePath }).some((other) =>
    other.caseId !== plan.caseId && other.planPath && normalizeWorktreePath(other.planPath) === path &&
    db.listRounds(other.caseId).some((r) => isJudgedPlan(decodeRoundOutcome(r.result)) && Date.parse(r.endedAt ?? "") > judgedAt));
}

/** True while the approval of `plan` can be used at `headSha`. While the owner confirms plans, only a confirmed one can. */
export function planStillHolds(input: PlanIdentity, db: Ledger, plan: CaseRecord, headSha: string | null): boolean {
  if (plan.status !== "approve") return false;
  const outcome = heldPlanAnswer(input, db, plan, headSha);
  return outcome?.effectiveResult === "APPROVE" && (Boolean(outcome.confirmed) || !planConfirmationOn(input.repoRoot, input.env));
}

interface ApprovedPlan { readonly plan: CaseRecord; readonly planHash: string; readonly planHead: string }

/** The approved plan `id` of this repository and worktree line, with the commit it was approved at, while it still holds. */
function findApprovedPlan(input: PlanIdentity, db: Ledger, headSha: string, id: string): ApprovedPlan | null {
  const plan = /^plan-[0-9a-f]{8}$/.test(id) ? db.getCase(id) : null;
  if (!plan?.planPath || !plan.planHash || plan.kind !== "plan" || plan.role !== "oracle") return null;
  if (plan.repo !== input.repo || plan.worktreePath !== normalizeWorktreePath(input.repoRoot)) return null;
  if (plan.branch !== input.branch && !isRenamedWorktreeLineage(input.repoRoot, plan, headSha)) return null;
  const planHead = db.getRound(id, plan.round)?.headSha;
  if (!isObjectId(planHead) || planHead !== planHead.toLowerCase() || plan.lastReviewedSha !== planHead || !planStillHolds(input, db, plan, headSha)) return null;
  return { plan, planHash: plan.planHash, planHead };
}

function findProof(input: PlanIdentity, db: Ledger, gate: RequiredPlan, id: string): { readonly plan: CaseRecord; readonly receipt: PlanReceipt } | null {
  const found = findApprovedPlan(input, db, gate.headSha, id);
  return found && { plan: found.plan, receipt: { caseId: id, planHash: found.planHash, planHead: found.planHead, policySha: gate.policySha, baseSha: gate.baseSha, headSha: gate.headSha } };
}

/**
 * The plan named by the newest commit in `baseSha..headSha` that names one. Commits that passed review in this worktree do not count.
 * Undefined when no commit names a plan. Null when the named plan does not hold: another plan would be the wrong one.
 * A hint for the reviewer, never evidence for a required plan. So the line may stand in any paragraph:
 * Git reads trailers only in the last one, and authors often add a separate Co-Authored-By paragraph.
 */
export function findNamedPlan(input: PlanIdentity, db: Ledger, baseSha: string, headSha: string): CaseRecord | null | undefined {
  try {
    const passed = db.listCases({ role: "reviewer", kind: "review", repo: input.repo, worktreePath: normalizeWorktreePath(input.repoRoot), status: "pass" })
      .find((c) => c.lastReviewedSha && c.lastReviewedSha !== headSha && isCommitAncestor(input.repoRoot, c.lastReviewedSha, headSha));
    const messages = readGitStrictly(input.repoRoot, "log", "--no-show-signature", "--format=%B", `${baseSha}..${headSha}`, ...(passed ? [`^${passed.lastReviewedSha}`] : []), "--");
    const id = /^OwlGate-Plan:[ \t]*(plan-[0-9a-f]{8})\s*$/m.exec(messages)?.[1];
    return id ? findApprovedPlan(input, db, headSha, id)?.plan ?? null : undefined;
  } catch { return undefined; }
}

interface CommitChange { readonly sha: string; readonly trailer: string; readonly paths: readonly string[] }

/** Each commit of the range with its plan trailer and files. In `-z` output Git puts a line feed before the first file of an ordinary commit, and an empty field before those of a merge. */
function readCommitChanges(root: string, gate: RequiredPlan): readonly CommitChange[] {
  const fields = readGitStrictly(root, "log", "-c", "--no-color", "--no-decorate", "--no-renames", "--no-notes", "--no-show-signature", "--name-only", "-z",
    "--pretty=tformat:%x00%H%x00%P%x00%(trailers:key=OwlGate-Plan,valueonly,separator=%x2C)", `${gate.baseSha}..${gate.headSha}`, "--").split("\0");
  const changes: CommitChange[] = [];
  for (let i = 0; i < fields.length - 1;) {
    if (fields[i] !== "") throw new Error(PLAN_UNAVAILABLE);
    const sha = fields[i + 1]!, isMerge = fields[i + 2]!.includes(" "), trailer = fields[i + 3]!, paths: string[] = [];
    i += 4;
    if (isMerge && fields[i] === "") i += 1;
    for (; fields[i]; i += 1) paths.push(isMerge || paths.length > 0 ? fields[i]! : fields[i]!.replace(/^\n/, ""));
    changes.push({ sha, trailer, paths });
  }
  return changes;
}

/** The plan that covers every commit which needs one, approved before the first of them. Null when there is no such plan. */
export function verifyPlanCommits(input: PlanIdentity, db: Ledger, gate: RequiredPlan) {
  try {
    const selected = selectDeliveryPlan(readCommitChanges(input.repoRoot, gate), gate.patterns, planGlob), proof = selected && findProof(input, db, gate, selected.caseId);
    if (!proof) return null;
    const { planHead } = proof.receipt;
    // Git fails when the plan is not an ancestor. Replaced objects must not count here, so this is not `isCommitAncestor`.
    for (const commit of selected.commits) {
      if (commit === planHead) return null;
      readGitStrictly(input.repoRoot, "merge-base", "--is-ancestor", planHead, commit);
    }
    return proof;
  } catch { return null; }
}

/** True when the stored review was made with the plan evidence that is valid now. */
export function hasPlanReceipt(input: PlanIdentity, db: Ledger, gate: RequiredPlan, review: CaseRecord): boolean {
  try {
    if (review.kind !== "review" || review.role !== "reviewer" || review.repo !== input.repo || review.worktreePath !== normalizeWorktreePath(input.repoRoot)) return false;
    if (review.baseSha !== gate.baseSha || review.lastReviewedSha !== gate.headSha) return false;
    const round = db.getRound(review.caseId, review.round), stored = decodeRoundOutcome(round?.result)?.planEvidence, id = stored?.["caseId"];
    const proof = round?.headSha === gate.headSha && typeof id === "string" ? findProof(input, db, gate, id) : null;
    return proof !== null && review.planHash === proof.receipt.planHash && samePlanReceipt(stored, proof.receipt);
  } catch { return false; }
}
