import type { FindingView, PipelineStepView, PipelineTotals } from "./types.js";

export interface BlockerFindingCounts { readonly blockers: number; readonly resolved: number; readonly open: number; readonly advisories: number }
export const isSettled = ({ status }: Pick<FindingView, "status">): boolean => status === "resolved" || status === "overruled";
export const isOpen = ({ status }: Pick<FindingView, "status">): boolean => status === "open" || status === "upheld";

/** An open blocker of a plan that was approved all the same is only advice for the review. */
export function countBlockers(findings: readonly FindingView[], approvedPlans: ReadonlySet<string>): BlockerFindingCounts {
  const blockers = findings.filter((f) => f.severity === "blocker" && !(f.status === "open" && approvedPlans.has(f.caseId)));
  return { blockers: blockers.length, resolved: blockers.filter(isSettled).length, open: blockers.filter(isOpen).length, advisories: findings.length - blockers.length };
}

/** The status of an older host has no counts, so they are taken from its findings, or else from its totals. */
export function resolveBlockerCounts(totals: PipelineTotals, findings?: readonly FindingView[], steps: readonly PipelineStepView[] = []): BlockerFindingCounts {
  const { blockers, blockersResolved = 0, blockersOpen = 0, advisories = 0 } = totals;
  if (typeof blockers === "number") return { blockers, resolved: blockersResolved, open: blockersOpen, advisories };
  if (findings?.length) return countBlockers(findings, new Set(steps.filter((s) => s.kind === "plan" && s.verdict === "approve").map((s) => s.caseId)));
  return { blockers: totals.findings, resolved: totals.resolved, open: totals.open, advisories: 0 };
}
export const blockerTotals = ({ blockers, resolved, open, advisories }: BlockerFindingCounts) => ({ blockers, blockersResolved: resolved, blockersOpen: open, advisories });
