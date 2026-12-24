import { canonicalProjectPathKey } from "../../adapters/fs/project-path.js";
import { decodeRoundOutcome } from "../../kernel/round-outcome.js";
import type { CaseRecord, RoundRecord } from "../../ports/store.js";

/** Which reviews had a plan that was approved before the reviewed work was judged. */
export type IsRenamedLineage = (repoRoot: string, c: Pick<CaseRecord, "branch" | "lastReviewedSha">, headSha: string | null) => boolean;
export interface PlanCoverageInput {
  readonly reviews: readonly CaseRecord[]; readonly approvedPlans: readonly CaseRecord[]; readonly rounds: ReadonlyMap<string, RoundRecord>;
  /** The last round with a verdict, for a review whose own last round has none. */
  readonly priorVerdicts: ReadonlyMap<string, RoundRecord>;
  /** The name that all cases of the project get, because an old case can have another one. */
  readonly scopeRepo: string | null; readonly isRenamedWorktreeLineage: IsRenamedLineage;
}
interface Approval { readonly plan: CaseRecord; readonly approvedMs: number }

export function computeReportPlanCoverage({ reviews, approvedPlans, rounds, priorVerdicts, scopeRepo, isRenamedWorktreeLineage }: PlanCoverageInput) {
  const planKey = (c: CaseRecord): string => JSON.stringify([(scopeRepo ?? c.repo).toLowerCase(), c.planPath ? canonicalProjectPathKey(c.planPath) || c.planPath : null, c.planHash]);
  const approvals = Map.groupBy(approvedPlans.flatMap((plan) => readApproval(plan, rounds.get(plan.caseId))).sort((a, b) => b.approvedMs - a.approvedMs), (a) => planKey(a.plan));
  return reviews.map((c) => {
    const evidence = findVerdict(c, rounds.get(c.caseId), priorVerdicts), judgedMs = Date.parse(evidence?.startedAt ?? ""), earlier = approvals.get(planKey(c))?.filter((a) => a.approvedMs <= judgedMs);
    const approval = earlier?.find(({ plan }) => c.branch && plan.branch === c.branch)
      ?? earlier?.find(({ plan }) => canonicalProjectPathKey(plan.worktreePath) === canonicalProjectPathKey(c.worktreePath) && isRenamedWorktreeLineage(c.worktreePath, plan, evidence?.headSha ?? null));
    return { caseId: c.caseId, branch: c.branch, planCaseId: approval?.plan.caseId ?? null, unconfirmed: !approval && Boolean(c.planHash || c.planPath || !rounds.has(c.caseId)) };
  });
}

function readApproval(plan: CaseRecord, last: RoundRecord | undefined): readonly Approval[] {
  const outcome = decodeRoundOutcome(last?.result);
  return plan.planHash && plan.planPath && last?.endedAt && outcome?.effectiveResult === "APPROVE" && outcome.planHash === plan.planHash ? [{ plan, approvedMs: Date.parse(last.endedAt) }] : [];
}

/** A skip, or a stop that asks for the owner, keeps the verdict of the round before it. */
function findVerdict(c: CaseRecord, last: RoundRecord | undefined, priorVerdicts: ReadonlyMap<string, RoundRecord>): RoundRecord | undefined {
  if (!last?.endedAt) return undefined;
  const outcome = decodeRoundOutcome(last.result), isStop = c.status === "human" && !last.agent && (last.result === null || outcome?.result === "ESCALATE_HUMAN");
  return isStop || (c.status === "skipped" && outcome?.skipped) ? priorVerdicts.get(c.caseId) : outcome?.verdict ? last : undefined;
}
