import type { OraclePlanFinding } from "../contracts/index.js";

export function formatPlanFindingsForDisplay(
  findings: readonly OraclePlanFinding[],
  options?: { readonly softLanded?: boolean; readonly summary?: string | null; readonly notes?: readonly string[] },
): string {
  const summaryLine = typeof options?.summary === "string" && options.summary.trim() ? options.summary.trim() : null;
  const noteLines = (options?.notes ?? []).map((n) => `- ${n}`);
  if (findings.length === 0) return [...(summaryLine ? [`Summary: ${summaryLine}`] : []), ...noteLines].join("\n");
  const blockers = findings.filter((f) => f.severity === "blocker"), nonBlockers = findings.filter((f) => f.severity !== "blocker"), sections: string[] = [];
  if (summaryLine) sections.push(`Summary: ${summaryLine}`);
  const fmt = (f: OraclePlanFinding, withCriteria: boolean) => `  - [${f.id}] (${f.severity}, ${f.rubric_id ?? "core"})${f.section ? ` [${f.section}]` : ""}: ${f.claim}${withCriteria && f.acceptance_criteria?.trim() ? `\n    acceptance_criteria: ${f.acceptance_criteria.trim()}` : ""}`;
  if (blockers.length > 0) sections.push(...(sections.length > 0 ? [""] : []), options?.softLanded ? "Advisory watchpoints (unresolved at round cap — auto soft-landed; review during coding & forwarded to owlgate review):" : "Blockers (address ONLY these before re-running `owlgate oracle plan`):", ...blockers.map((f) => fmt(f, true)));
  if (nonBlockers.length > 0) sections.push(...(sections.length > 0 ? [""] : []), blockers.length > 0 && !options?.softLanded ? "Non-blocking notes (major/minor — DO NOT expand the plan to chase these; keep edits scoped to blockers):" : "Non-blocking advisory notes (major/minor — optional reference during implementation):", ...nonBlockers.map((f) => fmt(f, false)));
  if (noteLines.length > 0) sections.push("", ...noteLines);
  return sections.join("\n");
}
