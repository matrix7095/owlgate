import type { OracleConclusion } from "../../contracts/index.js";
import { blockersReachedRoundCap, enforcePlanConvergenceFreeze, omittedBlockers, outstandingBlocker, type PriorPlanFindingContext } from "../../kernel/plan-convergence.js";
import { hydrateBlockerAcceptanceCriteria as hydratePriorPlanBlockerAcceptanceCriteria } from "../../kernel/findings.js";
import { validateOracleConclusionSemantics } from "../../kernel/oracle-check.js";
import type { computePlanSectionDiff } from "../../kernel/plan-sections.js";
import { nonEmptyString, type RoundOutcome } from "../../kernel/round-outcome.js";
import { advisoryRubricIds, enforcePlanRubricSeverityCap } from "../../kernel/rubrics.js";
import type { FindingRecord } from "../../ports/store.js";
import type { Checked } from "../worker/run.js";

/** What Oracle's answer to a plan must say, and what it counts for. */
const SAME_PLAN_REQUIRED = 'a re-review must state "same_plan": true only if the goal, beneficiaries, actor, external effects and long-term duties are unchanged from the previous version, otherwise false';
export const REOPEN_REASON_REQUIRED = 'an earlier stop is linked to this plan, so "reopen_reason" must say which condition changed, which fact was wrong or how this approach differs';

type Rubrics = Parameters<typeof enforcePlanRubricSeverityCap>[1];
/** What the earlier rounds of this case left behind. */
export interface PriorRounds {
  readonly open: readonly PriorPlanFindingContext[]; readonly nonBlockers: readonly PriorPlanFindingContext[]; readonly ids: readonly string[];
  readonly diff: ReturnType<typeof computePlanSectionDiff> | null; readonly findings: readonly NonNullable<RoundOutcome["findings"]>[];
}
export const toPriorFinding = (f: FindingRecord): PriorPlanFindingContext => ({ id: f.findingId, severity: f.severity, section: f.file, claim: f.claim, acceptanceCriteria: f.acceptanceCriteria ?? null });
export const blockerIds = (findings: readonly { readonly id: string; readonly severity: string }[]): readonly string[] => findings.filter((f) => f.severity === "blocker").map((f) => f.id);

interface Demands { readonly isRework: boolean; readonly isLinked: boolean; readonly rubrics: Rubrics }

/** Checks an answer. A valid one that leaves out a required statement goes back to Oracle once. */
export function planAnswerCheck(open: readonly PriorPlanFindingContext[], demands: Demands): (parsed: unknown) => Checked<OracleConclusion> {
  let wasCorrected = false;
  return (parsed) => {
    const checked = validateOracleConclusionSemantics(hydratePriorPlanBlockerAcceptanceCriteria(parsed, open), { kind: "plan", advisoryRubricIds: advisoryRubricIds(demands.rubrics) });
    const errors = !checked.ok ? checked.errors : wasCorrected ? [] : missingStatements(checked.conclusion, open, demands);
    if (checked.ok && errors.length === 0) return checked;
    wasCorrected = true;
    return { ok: false, errors };
  };
}

function missingStatements(c: OracleConclusion, open: readonly PriorPlanFindingContext[], { isRework, isLinked }: Demands): readonly string[] {
  const unanswered = c.result === "APPROVE" && c.same_plan !== false ? omittedBlockers(c, open) : [], errors: string[] = [];
  if (unanswered.length > 0) errors.push(`an approval must answer every prior open blocker, but ${unanswered.map((b) => b.id).join(", ")} is missing: list it in "resolved_prior_ids" if the plan resolves it, otherwise return "REVISE" and repeat it`);
  if (isRework && typeof c.same_plan !== "boolean") errors.push(SAME_PLAN_REQUIRED);
  if (isLinked && ["APPROVE", "REVISE"].includes(c.result) && !nonEmptyString(c.reopen_reason)) errors.push(REOPEN_REASON_REQUIRED);
  return errors;
}

export type PlanVerdict = ReturnType<typeof weighPlanAnswer>;

/** Rounds converge, advisory rubrics cannot block, and the round limit ends blockers that Oracle keeps repeating. */
export function weighPlanAnswer(answer: OracleConclusion, prior: PriorRounds, at: { readonly round: number; readonly maxRounds: number; readonly rubrics: Rubrics }) {
  const frozen = enforcePlanConvergenceFreeze(answer, { round: at.round, planDiff: prior.diff, priorOpenBlockers: prior.open, priorNonBlockers: prior.nonBlockers, reservedFindingIds: new Set(prior.ids) });
  const { conclusion: capped, downgraded: rubricDowngrades } = enforcePlanRubricSeverityCap(frozen.conclusion, at.rubrics);
  const isRuling = capped.result === "APPROVE" || capped.result === "REVISE", omitted = isRuling ? omittedBlockers(capped, prior.open) : [], isUnfinished = capped.result === "REVISE" || omitted.length > 0;
  const isSoftLanded = isUnfinished && blockersReachedRoundCap(capped, { earlier: prior.findings, open: prior.open, planMaxRounds: at.maxRounds });
  const conclusion = isSoftLanded && omitted.length > 0 ? { ...capped, findings: [...(capped.findings ?? []), ...omitted.map(outstandingBlocker)] } : capped, findings = conclusion.findings ?? [];
  const isApproved = isSoftLanded || (capped.result === "APPROVE" && !isUnfinished);
  return {
    conclusion, findings, softLanded: isSoftLanded,
    result: isApproved ? "APPROVE" : capped.result === "ASK_OWNER" || capped.result === "NO_CHANGE" ? capped.result : "REVISE",
    watchpoints: isSoftLanded ? blockerIds(findings) : [], stillOpen: isSoftLanded ? [] : omitted,
    downgraded: frozen.downgraded, rekeyedIds: frozen.rekeyedIds, rubricDowngrades,
  } as const;
}
