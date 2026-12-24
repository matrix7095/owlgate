import type { OracleConclusion, OraclePlanFinding, ReviewerConclusion, ReviewerFinding } from "../contracts/index.js";
import type { ResolvedRubricItem } from "./rubrics.js";

export interface RubricDowngradeNote {
  readonly id: string;
  readonly rubricId: string;
  readonly fromSeverity: "blocker";
}

export const advisoryRubricIds = (active: readonly ResolvedRubricItem[]): ReadonlySet<string> =>
  new Set(active.filter((r) => r.enforcement === "advisory").map((r) => r.doc.id));

function capAdvisoryFindings<T extends { readonly id: string; readonly severity: string; readonly rubric_id?: string | null }>(
  findings: readonly T[],
  activeRubrics: readonly ResolvedRubricItem[],
  annotate: (finding: T, rubricId: string) => T,
): { readonly findings: T[]; readonly downgraded: readonly RubricDowngradeNote[] } {
  const advisoryIds = advisoryRubricIds(activeRubrics);
  if (advisoryIds.size === 0 || findings.length === 0) return { findings: [...findings], downgraded: [] };
  const downgraded: RubricDowngradeNote[] = [];
  const next = findings.map((f) => {
    const rid = typeof f.rubric_id === "string" ? f.rubric_id.trim() : "";
    if (f.severity !== "blocker" || !rid || !advisoryIds.has(rid)) return f;
    downgraded.push({ id: f.id, rubricId: rid, fromSeverity: "blocker" });
    return annotate(f, rid);
  });
  return { findings: next, downgraded };
}

export function enforceReviewerRubricSeverityCap(
  conclusion: ReviewerConclusion,
  activeRubrics: readonly ResolvedRubricItem[],
): { readonly conclusion: ReviewerConclusion; readonly downgraded: readonly RubricDowngradeNote[] } {
  const { findings, downgraded } = capAdvisoryFindings(conclusion.findings, activeRubrics, (f: ReviewerFinding, rid) => ({
    ...f, severity: "major" as const, evidence: `${f.evidence} [downgraded from blocker: advisory rubric ${rid}]`,
  }));
  if (downgraded.length === 0) return { conclusion, downgraded };
  const hasBlocker = findings.some((f) => f.severity === "blocker");
  const note = ` [downgraded ${downgraded.length} advisory rubric finding(s) from blocker to major: ${downgraded.map((d) => `${d.id}(${d.rubricId})`).join(", ")}]`;
  return { conclusion: { ...conclusion, verdict: hasBlocker ? "BLOCK" : "PASS", findings, summary: `${conclusion.summary}${note}` }, downgraded };
}

export function enforcePlanRubricSeverityCap(
  conclusion: OracleConclusion,
  activeRubrics: readonly ResolvedRubricItem[],
): { readonly conclusion: OracleConclusion; readonly downgraded: readonly RubricDowngradeNote[] } {
  const { findings, downgraded } = capAdvisoryFindings(conclusion.findings ?? [], activeRubrics, (f: OraclePlanFinding, rid) => ({
    ...f, severity: "major" as const, claim: `${f.claim} [downgraded from blocker: advisory rubric ${rid}]`,
  }));
  if (downgraded.length === 0) return { conclusion, downgraded };
  const hasBlocker = findings.some((f) => f.severity === "blocker");
  const result = conclusion.result === "ASK_OWNER" || conclusion.result === "NO_CHANGE" ? conclusion.result : hasBlocker ? "REVISE" : "APPROVE";
  return { conclusion: { ...conclusion, result, findings }, downgraded };
}
