import type { ReviewerFinding } from "../contracts/index.js";
import { parseUnifiedDiffChangedRanges, type OverruledFindingContext, type PriorFindingContext } from "./review-convergence.js";
import { appendEarlierFindings, appendFullReviewDiff, filterGeneratedUnifiedDiff, INLINE_DIFF_LIMIT } from "./review-diff.js";
import type { GlobMatcher, RiskRuleMatch } from "./risk.js";
import { appendJsonFormatSection, appendRetryErrorsSection, appendSpecMetaHeader, appendUntrustedBlock, formatFindingLoc } from "./spec-text.js";

export interface PlanAdvisoryWatchpoint { readonly id: string; readonly section: string | null; readonly claim: string; readonly acceptanceCriteria?: string | null; }
export interface ReviewerSpecInput {
  readonly template: string; readonly caseId: string; readonly round: number; readonly baseSha: string; readonly headSha: string;
  readonly lastReviewedSha?: string | null; readonly incrementalScope?: boolean; readonly changedFiles: readonly string[];
  readonly incrementalChangedFiles?: readonly string[]; readonly conclusionPath: string; readonly approvedPlanPath?: string | null;
  readonly planAdvisoryWatchpoints?: readonly PlanAdvisoryWatchpoint[]; readonly priorFindings?: readonly PriorFindingContext[];
  readonly earlierFindings?: readonly (Pick<PriorFindingContext, "id" | "severity" | "file" | "line" | "claim"> & { source: string; status: string })[];
  readonly reservedFindingIds?: readonly string[]; readonly overruledFindings?: readonly OverruledFindingContext[];
  readonly initialDiff?: string | null; readonly incrementalDiff?: string | null; readonly rubricsSection?: string | null;
  readonly riskWarnings?: readonly RiskRuleMatch[]; readonly retryErrors?: readonly string[];
  readonly extraGeneratedPaths?: readonly string[]; readonly glob?: GlobMatcher;
}

export function reviewDiffMode(input: Pick<ReviewerSpecInput, "round" | "lastReviewedSha" | "incrementalScope">) {
  if (!input.lastReviewedSha) return "full";
  if (input.round >= 2) return "re_review";
  return input.incrementalScope ? "incremental" : "full";
}

export function buildReviewerSpec(input: ReviewerSpecInput): string {
  const mode = reviewDiffMode(input), useInc = mode !== "full";
  const fullDiff = !useInc && input.initialDiff?.trim()
    ? filterGeneratedUnifiedDiff(input.initialDiff, input.extraGeneratedPaths, input.glob) : null;
  const lines = appendSpecMetaHeader(input.template, "## Review Task Metadata", [
    `- case_id: \`${input.caseId}\``, `- round: \`${input.round}\``, `- base_sha: \`${input.baseSha}\``, `- head_sha: \`${input.headSha}\``,
    ...(input.lastReviewedSha ? [`- last_reviewed_sha: \`${input.lastReviewedSha}\``] : []), `- conclusion_path: \`${input.conclusionPath}\``,
    ...(input.approvedPlanPath ? [`- approved_plan_path: \`${input.approvedPlanPath}\``] : []),
  ]);
  if (useInc) appendIncrementalScope(lines, input, mode === "re_review");
  else appendFullScope(lines, input, fullDiff);
  appendRiskFocus(lines, input, useInc);
  appendKnownFindings(lines, input);
  if (fullDiff) appendFullReviewDiff(lines, input, fullDiff);
  if (input.incrementalDiff?.trim()) {
    const filtered = filterGeneratedUnifiedDiff(input.incrementalDiff, input.extraGeneratedPaths, input.glob);
    const trimmed = filtered.length > 16_000 ? `${filtered.slice(0, 16_000)}\n... (truncated; run \`git diff ${input.lastReviewedSha ?? input.baseSha}..${input.headSha}\` for full changes)` : filtered;
    appendUntrustedBlock(lines, "## Incremental Diff Since Last Reviewed Commit", "DIFF", trimmed, "diff");
  }
  if (!useInc) appendEarlierFindings(lines, input);
  if (input.rubricsSection?.trim()) lines.push("", input.rubricsSection.trim());
  appendRetryErrorsSection(lines, input.retryErrors, "## Previous Conclusion Format Errors (Fix and Re-Write)");
  appendJsonFormatSection(lines, `Write a single valid JSON object to \`${input.conclusionPath}\` (do NOT modify any repository files):`, {
    verdict: "PASS | BLOCK", head_sha: input.headSha, summary: "One-sentence verdict summary",
    findings: [{ id: "F1", severity: "blocker | major | minor", file: "src/example.ts", line: 42, claim: "What the defect is", evidence: "Why it is broken", repro: null, acceptance_criteria: "Exact pass condition, all sibling entry points to update, and required regression test(s) (REQUIRED non-empty for blocker; null allowed for major/minor)", prior_id: null, rubric_id: null }],
    resolved_prior_ids: [],
  }, `Rules: \`verdict\` MUST be \`BLOCK\` iff at least one finding has \`severity: "blocker"\`; if only \`major\`/\`minor\` or empty findings, \`verdict\` MUST be \`PASS\`. Every \`blocker\` MUST provide non-empty \`acceptance_criteria\`. \`file\` MUST be a repository-relative path (e.g. \`src/example.ts\`, no leading \`./\` or absolute path) or \`null\`. \`head_sha\` MUST equal \`${input.headSha}\`. Set \`rubric_id\` ONLY when a finding comes specifically from an active rubric (leave \`null\` for core defects).`);
  return `${lines.join("\n")}\n`;
}

export function formatFindingsForDisplay(findings: readonly ReviewerFinding[]): string {
  if (findings.length === 0) return "No findings.";
  const blockers = findings.filter((f) => f.severity === "blocker"), nonBlockers = findings.filter((f) => f.severity !== "blocker");
  const fmt = (f: ReviewerFinding, withCriteria: boolean): string =>
    `  - [${f.id}] (${f.severity}, ${f.rubric_id ?? "core"}) ${formatFindingLoc(f.file, f.line)}: ${f.claim}\n    evidence: ${f.evidence}${withCriteria && f.acceptance_criteria?.trim() ? `\n    acceptance_criteria: ${f.acceptance_criteria.trim()}` : ""}${f.repro ? `\n    repro: ${f.repro}` : ""}`;
  return blockers.length > 0
    ? ["Blockers (must fix — satisfy acceptance_criteria and add regression tests):", ...blockers.map((f) => fmt(f, true)),
        ...(nonBlockers.length > 0 ? ["", "Non-blocking notes (major/minor — DO NOT modify in this fix commit; extra edits widen the incremental diff and can trigger extra review rounds):", ...nonBlockers.map((f) => `  - [${f.id}] (${f.severity}, ${f.rubric_id ?? "core"}) ${formatFindingLoc(f.file, f.line)}: ${f.claim}`)] : [])].join("\n")
    : findings.map((f) => fmt(f, false)).join("\n");
}

function appendFullScope(lines: string[], input: ReviewerSpecInput, fullDiff: string | null): void {
  if (input.planAdvisoryWatchpoints?.length) {
    lines.push("", "## Plan Advisory Watchpoints (Non-Binding)", "The following items remained open when pre-coding plan review soft-landed at its round cap. Inspect them only as hints against the actual diff; apply the normal Blocker Admission Gate with concrete code evidence and NEVER block solely because a watchpoint was raised during planning:");
    for (const w of input.planAdvisoryWatchpoints) {
      lines.push(`- [${w.id}]${w.section ? ` \`${w.section}\`` : ""}: ${w.claim}`);
      if (w.acceptanceCriteria?.trim()) lines.push(`  - expected_check: ${w.acceptanceCriteria.trim()}`);
    }
  }
  lines.push("", "## Changed Files");
  if (!input.changedFiles.length) lines.push("- (none)");
  for (const file of input.changedFiles) {
    const label = fullDiff && fullDiff.length > INLINE_DIFF_LIMIT
      ? JSON.stringify(file).slice(1, -1).replaceAll("`", "\\u0060").replaceAll("<", "\\u003c") : file;
    lines.push(`- \`${label}\``);
  }
}

function appendIncrementalScope(lines: string[], input: ReviewerSpecInput, isReReview: boolean): void {
  lines.push("", ...(isReReview ? [
    `## Re-Review Mode (Round ${input.round} — Strict Checklist)`,
    "- Verify ONLY the listed prior open/upheld blockers against their `acceptance_criteria` and the incremental diff below.",
    "- For each repair, follow its changed output or side effect to the direct consumer. Check sibling entry points sharing that contract for regressions caused by the repair. Keep the incremental line as the anchor.",
    "- Do NOT re-scan `base_sha..head_sha` or untouched files/hunks.",
    "- Do NOT promote prior `major`/`minor` findings to `blocker` unless the incremental diff materially worsened them (in which case report them under a NEW finding ID anchored at the incremental line).",
    "- If the incremental diff introduces a real regression (including breaking an untouched caller), anchor `file`/`line` at the incremental-diff line that introduced it and cite affected callers in `evidence` and `acceptance_criteria`.",
    "- Out-of-scope new blockers and promoted prior non-blockers are automatically downgraded to `major` by OwlGate.",
  ] : [
    `## Incremental Follow-Up Review (Since \`${input.lastReviewedSha!.slice(0, 7)}\`)`,
    "- This branch already passed review at `last_reviewed_sha`; review EVERY incremental hunk below in full because these new changes or conflict resolutions have not been reviewed yet.",
    "- Report every genuine blocker introduced by the incremental changes (including breaking an untouched caller: anchor `file`/`line` at the incremental-diff line that introduced it and cite affected callers in `evidence` and `acceptance_criteria`).",
    "- Do NOT re-scan untouched files or unchanged hunks from `base_sha..last_reviewed_sha` that already passed review.",
    "- Out-of-scope blockers targeting untouched files or lines outside the incremental hunks are automatically downgraded to `major` by OwlGate.",
  ]));
  if (input.reservedFindingIds?.length) lines.push("", "## Reserved Finding IDs (Do Not Reuse for New Findings)", `These IDs already exist on this case (including resolved, non-blocking, and overruled findings): ${input.reservedFindingIds.map((id) => `\`${id}\``).join(", ")}. Assign a fresh ID not in this list for any new finding.`);
  const incFiles = input.incrementalChangedFiles?.length ? input.incrementalChangedFiles : input.incrementalDiff ? Array.from(parseUnifiedDiffChangedRanges(input.incrementalDiff, 0).keys()) : [];
  lines.push("", "## Incremental Changed Files", ...(incFiles.length === 0 ? ["- (none — same commit or empty incremental diff)"] : incFiles.map((f) => `- \`${f}\``)));
}

function appendRiskFocus(lines: string[], input: ReviewerSpecInput, useInc: boolean): void {
  if (input.riskWarnings?.length) {
    lines.push("", "## High-Risk Focus Areas (L2 Review Warning)", useInc
      ? "Deterministic risk rules matched high-risk business code paths on this branch. Pay extra attention to correctness, data safety, locking/compatibility, authorization boundaries, and payment/billing invariants for any changes in the incremental diff that touch or interact with these files (respect incremental scope rules and apply the normal Blocker Admission Gate with concrete code evidence):"
      : "Deterministic risk rules matched high-risk business code paths on this branch. Pay extra attention to correctness, data safety, locking/compatibility, authorization boundaries, and payment/billing invariants in these files (apply the normal Blocker Admission Gate with concrete code evidence):");
    const escFile = (f: string) => f.replaceAll("`", "\\u0060").replaceAll("<", "\\u003c");
    for (const w of input.riskWarnings) {
      lines.push(`- [${w.id}] ${w.reason}`);
      if (w.matchedPaths.length > 0) lines.push(`  - files: ${w.matchedPaths.map((f) => `\`${escFile(f)}\``).join(", ")}`);
    }
  }
}

function appendKnownFindings(lines: string[], input: ReviewerSpecInput): void {
  if (input.priorFindings?.length) {
    lines.push("", "## Prior Round Open Findings (Re-Review)");
    for (const f of input.priorFindings) {
      lines.push(`- [${f.id}] (${f.severity}${f.status === "upheld" ? ", upheld by Oracle" : ""}) \`${formatFindingLoc(f.file, f.line)}\`: ${f.claim}${f.rulingReason ? ` — Oracle ruling: ${f.rulingReason}` : ""}`);
      if (f.acceptanceCriteria?.trim()) lines.push(`  - acceptance_criteria: ${f.acceptanceCriteria.trim()}`);
    }
  }
  if (input.overruledFindings?.length) {
    lines.push("", "## Oracle Overruled Findings (Do Not Re-Raise)",
      `The following findings were already arbitrated and ruled non-blocking (\`overruled\`) by Oracle on this branch against the same base commit. Do NOT re-raise them ${input.lastReviewedSha ? "unless the new incremental diff introduces a materially new regression" : "unless this commit introduces a materially new regression"}:`,
      ...input.overruledFindings.map((f) => `- [${f.id}] (${f.severity}) \`${formatFindingLoc(f.file, f.line)}\`: ${f.claim}${f.rulingReason ? ` — Oracle ruling: ${f.rulingReason}` : ""}`));
  }
}
