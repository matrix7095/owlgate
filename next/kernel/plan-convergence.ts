import type { OracleConclusion, OraclePlanFinding } from "../contracts/index.js";
import type { FindingSeverity } from "../ports/store.js";
import { allocateFreshId, restoreUnresolvedBlockers, runConvergenceFreezeCore } from "./findings.js";
import { normalizePlanSectionHeading, type PlanSectionDiff } from "./plan-sections.js";

export interface PriorPlanFindingContext { readonly id: string; readonly severity: FindingSeverity; readonly section: string | null; readonly claim: string; readonly acceptanceCriteria?: string | null; }
export type PlanConvergenceDowngradeReason = "promoted_non_blocker";
export interface PlanDowngradedFindingNote { readonly id: string; readonly reason: PlanConvergenceDowngradeReason; }
export interface PlanConvergenceFreezeInput { readonly round: number; readonly planDiff: PlanSectionDiff | null; readonly priorOpenBlockers: readonly PriorPlanFindingContext[]; readonly priorNonBlockers: readonly PriorPlanFindingContext[]; readonly reservedFindingIds?: ReadonlySet<string>; }
export interface PlanConvergenceFreezeResult { readonly conclusion: OracleConclusion; readonly downgraded: readonly PlanDowngradedFindingNote[]; readonly rekeyedIds: readonly { readonly from: string; readonly to: string }[]; }
type Rekeyed = PlanConvergenceFreezeResult["rekeyedIds"][number];

/** The prior blocker that a finding continues. A matching id, heading or text alone does not make it the same problem. */
const continuesBlocker = (f: OraclePlanFinding, resolvedIds: readonly string[] | undefined, isOpen: (id: string) => boolean): string | null =>
  f.prior_id && !resolvedIds?.includes(f.prior_id) && isOpen(f.prior_id) ? f.prior_id : null;

const OUTSTANDING_NOTE = " [outstanding prior blocker not listed in resolved_prior_ids]";
export const outstandingBlocker = (b: PriorPlanFindingContext): OraclePlanFinding =>
  ({ id: b.id, severity: "blocker", section: b.section, claim: `${b.claim}${OUTSTANDING_NOTE}`, acceptance_criteria: b.acceptanceCriteria ?? "Address the prior blocker in the plan.", prior_id: b.id });
type RaisedFinding = { readonly id?: unknown; readonly severity?: unknown; readonly claim?: unknown; readonly prior_id?: unknown };

/**
 * The earlier blockers that are still open although this answer neither resolved, continued nor lowered them. A lowered blocker keeps its
 * ID and names it in `prior_id`. A finding that only has the same ID is another problem.
 */
export function omittedBlockers<T extends { readonly id: string }>(conclusion: { readonly findings?: readonly RaisedFinding[]; readonly resolved_prior_ids?: readonly string[] }, open: readonly T[]): readonly T[] {
  const answered = new Set<unknown>([...(conclusion.resolved_prior_ids ?? []), ...(conclusion.findings ?? []).filter((f) => f.severity === "blocker" || f.prior_id === f.id).map((f) => f.prior_id)]);
  return open.filter((b) => !answered.has(b.id));
}

/** Follows the blockers of a case through its stored answers, oldest first: the open ones, and those that the last answer left out. */
export function replayBlockers(answers: readonly { readonly findings: readonly RaisedFinding[] | null; readonly resolvedPriorIds: readonly string[] | null }[]): { readonly open: readonly string[]; readonly unanswered: readonly string[] } {
  let open: readonly string[] = [], unanswered: readonly string[] = [];
  for (const { findings, resolvedPriorIds } of answers) {
    unanswered = omittedBlockers({ findings: findings ?? [], resolved_prior_ids: resolvedPriorIds ?? [] }, open.map((id) => ({ id }))).map((b) => b.id);
    open = [...new Set([...unanswered, ...(findings ?? []).filter((f) => f.severity === "blocker").map((f) => String(f.id))])];
  }
  return { open, unanswered };
}

/**
 * True when Oracle itself raised every blocker in `planMaxRounds` rounds, followed back through `prior_id`. A round that left the blocker
 * out does not count, but an `open` blocker that this answer left out must have reached the limit too. `earlier` holds the stored findings
 * of the judged rounds, oldest first; the freeze has removed their invalid links.
 */
export function blockersReachedRoundCap(conclusion: OracleConclusion, input: { readonly earlier: readonly (readonly RaisedFinding[])[]; readonly open: readonly { readonly id: string }[]; readonly planMaxRounds: number }): boolean {
  const raised = (f: RaisedFinding) => f.severity === "blocker" && !String(f.claim).endsWith(OUTSTANDING_NOTE);
  const omitted = omittedBlockers(conclusion, input.open).map((b) => ({ severity: "blocker", claim: OUTSTANDING_NOTE, prior_id: b.id }));
  return [...(conclusion.findings ?? []).filter((f) => f.severity === "blocker"), ...omitted].every((f) => {
    let prior: unknown = f.prior_id, rounds = raised(f) ? 1 : 0;
    for (const findings of input.earlier.toReversed()) {
      const link = prior ? findings.find((g) => g.id === prior && raised(g)) : undefined;
      if (link) { rounds += 1; prior = link.prior_id; }
    }
    return rounds >= input.planMaxRounds;
  });
}

/** True for a section that the rework did not touch. Without a usable diff nothing is known to be unchanged. */
function isUnchanged(diff: PlanSectionDiff | null, section: string | null): boolean {
  const key = section && diff?.hasChanges && diff.hasStructuredHeadings ? normalizePlanSectionHeading(section) : "";
  return Boolean(key) && !diff!.changedHeadingKeys.has(key) && diff!.unchangedHeadingKeys.has(key);
}

/** Gives a continued blocker its first ID back, and a new problem that took the ID of an open blocker a fresh one. */
function settleIds(conclusion: OracleConclusion, input: PlanConvergenceFreezeInput, open: ReadonlySet<string>, reserved: ReadonlySet<string>): { readonly findings: readonly OraclePlanFinding[]; readonly rekeyed: readonly Rekeyed[] } {
  const given = conclusion.findings ?? [], used = new Set([...reserved, ...given.map((f) => f.id)]), rekeyed: Rekeyed[] = [];
  const priorOf = (f: OraclePlanFinding) => continuesBlocker(f, conclusion.resolved_prior_ids, (id) => open.has(id));
  const claimed = new Set(given.filter((f) => f.id === priorOf(f)).map((f) => f.id)), nonBlockers = new Set(input.priorNonBlockers.map((nb) => nb.id));
  const rename = (f: OraclePlanFinding, id: string, change: Partial<OraclePlanFinding> = {}) => {
    rekeyed.push({ from: f.id, to: id });
    return { ...f, ...change, id };
  };
  const findings = given.map((f) => {
    const prior = priorOf(f), blocks = f.severity === "blocker", takesOpenId = open.has(f.id);
    if (prior === f.id || (!blocks && !takesOpenId)) return f;
    if (blocks && prior && !claimed.has(prior)) {
      claimed.add(prior);
      return rename(f, prior);
    }
    if (takesOpenId) return rename(f, allocateFreshId(f.id, input.round, used), { prior_id: null });
    return !f.prior_id || nonBlockers.has(f.prior_id) ? f : { ...f, prior_id: null };
  });
  return { findings, rekeyed };
}

/** In a re-review an earlier note becomes a blocker only if the plan changed there, and an open blocker keeps its ID until it is resolved. */
export function enforcePlanConvergenceFreeze(conclusion: OracleConclusion, input: PlanConvergenceFreezeInput): PlanConvergenceFreezeResult {
  if (input.round < 2 || !conclusion.findings?.length) return { conclusion, downgraded: [], rekeyedIds: [] };
  const { planDiff } = input, open = new Set(input.priorOpenBlockers.filter((b) => b.severity === "blocker").map((b) => b.id));
  const reservedIds = new Set<string>([...(input.reservedFindingIds ?? []), ...input.priorNonBlockers.map((nb) => nb.id)]);
  const { findings, rekeyed } = settleIds(conclusion, input, open, reservedIds);
  const { downgraded, ...core } = runConvergenceFreezeCore<OraclePlanFinding, PriorPlanFindingContext, PlanConvergenceDowngradeReason>({
    round: input.round, findings, activePriorBlockerIds: open, priorNonBlockers: input.priorNonBlockers, reservedIds,
    classifyPromoted: (f, prior) => (planDiff?.hasChanges === false || isUnchanged(planDiff, f.section ?? prior.section ?? null) ? "promoted_non_blocker" : null),
    classifyNew: () => null,
    applyDowngrade: (f) => ({ ...f, severity: "major", claim: `${f.claim} [downgraded: prior non-blocker cannot escalate to blocker on plan re-review]` }),
    withId: (f, id) => ({ ...f, id }),
  });
  const next = core.nextFindings.map((f) => f.severity === "blocker" && f.prior_id && !open.has(f.prior_id) ? { ...f, prior_id: null } : f), rekeyedIds = [...rekeyed, ...core.rekeyedIds];
  if (downgraded.length === 0 && rekeyedIds.length === 0) return { conclusion: { ...conclusion, findings: next }, downgraded, rekeyedIds };
  const kept = restoreUnresolvedBlockers(next, input.priorOpenBlockers, new Set(conclusion.resolved_prior_ids ?? []), null, downgraded.length > 0, outstandingBlocker);
  const ends = conclusion.result === "ASK_OWNER" || conclusion.result === "NO_CHANGE", result = ends ? conclusion.result : kept.some((f) => f.severity === "blocker") ? "REVISE" : "APPROVE";
  return { conclusion: { ...conclusion, result, findings: kept }, downgraded, rekeyedIds };
}
