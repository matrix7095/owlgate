import {
  validateReviewerConclusion,
  type ReviewerConclusion,
  type ReviewerFinding,
} from "../contracts/index.js";
import { isGeneratedArtifactPath } from "./policy.js";

export interface ReviewerConclusionValidation {
  readonly ok: true;
  readonly conclusion: ReviewerConclusion;
}

export interface ReviewerConclusionInvalid {
  readonly ok: false;
  readonly errors: readonly string[];
}

export type ReviewerConclusionCheckResult =
  | ReviewerConclusionValidation
  | ReviewerConclusionInvalid;

export function validateReviewerConclusionSemantics(
  raw: unknown,
  expectedHeadSha: string,
): ReviewerConclusionCheckResult {
  const checked = validateReviewerConclusion(raw);
  if (!checked.ok) {
    return {
      ok: false,
      errors: checked.issues.map((i) => `${i.path}: ${i.message}`),
    };
  }

  const conclusion = checked.value;
  const errors: string[] = [];

  if (conclusion.head_sha.toLowerCase() !== expectedHeadSha.toLowerCase()) {
    errors.push(
      `head_sha mismatch: expected "${expectedHeadSha}", got "${conclusion.head_sha}"`,
    );
  }

  const hasBlocker = conclusion.findings.some((f) => f.severity === "blocker");
  if (conclusion.verdict === "BLOCK" && !hasBlocker) {
    errors.push(
      'verdict is "BLOCK" but no finding has severity "blocker"; findings with only major/minor must return "PASS"',
    );
  }
  if (conclusion.verdict === "PASS" && hasBlocker) {
    errors.push(
      'verdict is "PASS" but findings contain severity "blocker"; blocker findings must return "BLOCK"',
    );
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }
  return { ok: true, conclusion };
}

export interface PriorFindingContext {
  readonly id: string;
  readonly severity: "blocker" | "major" | "minor";
  readonly file: string | null;
  readonly line: number | null;
  readonly claim: string;
  readonly status?: "open" | "upheld";
  readonly rulingReason?: string | null;
}

export interface OverruledFindingContext {
  readonly id: string;
  readonly severity: "blocker" | "major" | "minor";
  readonly file: string | null;
  readonly line: number | null;
  readonly claim: string;
  readonly rulingReason?: string | null;
}

export interface ReviewerSpecInput {
  readonly template: string;
  readonly caseId: string;
  readonly round: number;
  readonly baseSha: string;
  readonly headSha: string;
  readonly lastReviewedSha?: string | null;
  readonly changedFiles: readonly string[];
  readonly conclusionPath: string;
  readonly approvedPlanPath?: string | null;
  readonly priorFindings?: readonly PriorFindingContext[];
  readonly overruledFindings?: readonly OverruledFindingContext[];
  readonly incrementalDiff?: string | null;
  readonly retryErrors?: readonly string[];
}

export interface FilterOverruledResult {
  readonly conclusion: ReviewerConclusion;
  readonly ignoredOverruledIds: readonly string[];
}

function normalizeComparePath(p: string | null): string {
  return p ? p.replace(/^\/+/, "").replace(/\\/g, "/").trim() : "";
}

function isUnchangedOverruledDuplicate(
  finding: ReviewerFinding,
  overruled: OverruledFindingContext,
): boolean {
  return (
    normalizeComparePath(finding.file) === normalizeComparePath(overruled.file) &&
    finding.line === overruled.line &&
    finding.claim.trim().toLowerCase() === overruled.claim.trim().toLowerCase()
  );
}

/**
 * Enforce binding Oracle `overruled` rulings within a review case:
 * - Always strips exact re-emissions of an already-overruled finding ID.
 * - On a same-SHA retry (`sameReviewedSha === true`), also strips renamed duplicates
 *   whose `prior_id` references an overruled finding with identical file/line/claim.
 * - Preserves fresh finding IDs on new commits so genuine regressions are never discarded.
 * - Never lowers BLOCK -> PASS while any prior open/upheld blocker remains unresolved
 *   (including if the reviewer repeated it at a lower severity), and includes outstanding
 *   blockers in `findings` so the resulting conclusion stays semantically valid.
 */
export function filterAlreadyOverruledFindings(
  conclusion: ReviewerConclusion,
  overruledIds: ReadonlySet<string>,
  priorOpenBlockers: readonly PriorFindingContext[] = [],
  options?: {
    readonly sameReviewedSha?: boolean;
    readonly overruledById?: ReadonlyMap<string, OverruledFindingContext>;
  },
): FilterOverruledResult {
  const resolvedSet = new Set(conclusion.resolved_prior_ids);
  const unresolvedUpheldById = new Map(
    priorOpenBlockers
      .filter(
        (b) =>
          b.severity === "blocker" &&
          b.status === "upheld" &&
          !overruledIds.has(b.id) &&
          !resolvedSet.has(b.id),
      )
      .map((b) => [b.id, b]),
  );

  if (
    (overruledIds.size === 0 && unresolvedUpheldById.size === 0) ||
    conclusion.findings.length === 0
  ) {
    return { conclusion, ignoredOverruledIds: [] };
  }

  const sameReviewedSha = options?.sameReviewedSha === true;
  const overruledById = options?.overruledById;
  const kept: ReviewerFinding[] = [];
  const ignoredIds: string[] = [];
  let restoredUpheldSeverity = false;

  for (const f of conclusion.findings) {
    if (overruledIds.has(f.id)) {
      ignoredIds.push(f.id);
      continue;
    }
    if (sameReviewedSha && f.prior_id && overruledIds.has(f.prior_id)) {
      const priorOverruled = overruledById?.get(f.prior_id);
      if (priorOverruled && isUnchangedOverruledDuplicate(f, priorOverruled)) {
        ignoredIds.push(f.prior_id);
        continue;
      }
    }
    if (f.severity !== "blocker" && unresolvedUpheldById.has(f.id)) {
      restoredUpheldSeverity = true;
      kept.push({ ...f, severity: "blocker" });
      continue;
    }
    kept.push(f);
  }

  if (ignoredIds.length === 0 && !restoredUpheldSeverity) {
    return { conclusion, ignoredOverruledIds: [] };
  }

  const keptBlockerIds = new Set(
    kept.filter((f) => f.severity === "blocker").map((f) => f.id),
  );
  const unresolvedPriorBlockers = priorOpenBlockers.filter(
    (b) =>
      b.severity === "blocker" &&
      !overruledIds.has(b.id) &&
      !resolvedSet.has(b.id) &&
      !keptBlockerIds.has(b.id),
  );
  let effectiveFindings: ReviewerFinding[] = [...kept];
  if (
    ignoredIds.length > 0 &&
    !effectiveFindings.some((f) => f.severity === "blocker") &&
    unresolvedPriorBlockers.length > 0
  ) {
    const unresolvedIds = new Set(unresolvedPriorBlockers.map((b) => b.id));
    effectiveFindings = effectiveFindings.filter((f) => !unresolvedIds.has(f.id));
    for (const b of unresolvedPriorBlockers) {
      effectiveFindings.push({
        id: b.id,
        severity: "blocker",
        file: b.file,
        line: b.line,
        claim: b.claim,
        evidence: b.rulingReason
          ? `Outstanding prior blocker (${b.status ?? "open"}): ${b.rulingReason}`
          : `Outstanding prior blocker (${b.status ?? "open"}) not listed in resolved_prior_ids.`,
        repro: null,
        prior_id: b.id,
      });
    }
  }
  const hasRemainingBlocker = effectiveFindings.some((f) => f.severity === "blocker");
  const summarySuffix =
    ignoredIds.length > 0
      ? ` [ignored ${ignoredIds.length} already-overruled finding(s): ${ignoredIds.join(", ")}]`
      : "";
  return {
    conclusion: {
      ...conclusion,
      verdict: hasRemainingBlocker ? "BLOCK" : "PASS",
      findings: effectiveFindings,
      summary: `${conclusion.summary}${summarySuffix}`,
    },
    ignoredOverruledIds: ignoredIds,
  };
}

function extractDiffSectionPath(section: string): string | null {
  const lines = section.split("\n", 8).map((l) => l.replace(/\r$/, ""));
  let minusPath: string | null = null;
  for (const line of lines) {
    if (line.startsWith("+++ b/")) return line.slice(6).trim();
    if (line.startsWith('+++ "b/') && line.endsWith('"')) return line.slice(7, -1);
    if (line.startsWith("rename to ")) return line.slice(10).trim();
    if (line.startsWith("--- a/")) minusPath = line.slice(6).trim();
    if (line.startsWith('--- "a/') && line.endsWith('"')) minusPath = line.slice(7, -1);
  }
  if (minusPath) return minusPath;
  const header = lines[0] ?? "";
  const m = /^diff --git (?:"a\/(.+?)"|a\/(.+?)) (?:"b\/(.+?)"|b\/(.+))$/.exec(header);
  return m?.[3] ?? m?.[4] ?? m?.[1] ?? m?.[2] ?? null;
}

/**
 * Omit generated artifact hunks (bundles, lockfiles, codegen) from unified diffs
 * whenever non-generated source hunks are present, so source changes are not truncated out.
 */
export function filterGeneratedUnifiedDiff(rawDiff: string): string {
  const trimmed = rawDiff.trim();
  if (!trimmed) return "";
  if (!trimmed.startsWith("diff --git ")) return rawDiff;

  const sections = rawDiff.split(/(?=^diff --git )/m).filter((s) => s.length > 0);
  const kept: string[] = [];
  const omitted: string[] = [];
  for (const section of sections) {
    const path = extractDiffSectionPath(section);
    if (path && isGeneratedArtifactPath(path)) {
      omitted.push(path);
    } else {
      kept.push(section);
    }
  }
  if (omitted.length === 0 || kept.length === 0) {
    return rawDiff;
  }
  const body = kept.join("").trimEnd();
  return `${body}\n# Omitted generated artifact diff(s): ${omitted.join(", ")}\n`;
}

export function buildReviewerSpec(input: ReviewerSpecInput): string {
  const lines: string[] = [
    input.template.trim(),
    "",
    "---",
    "",
    "## Review Task Metadata",
    `- case_id: \`${input.caseId}\``,
    `- round: \`${input.round}\``,
    `- base_sha: \`${input.baseSha}\``,
    `- head_sha: \`${input.headSha}\``,
    ...(input.lastReviewedSha ? [`- last_reviewed_sha: \`${input.lastReviewedSha}\``] : []),
    `- conclusion_path: \`${input.conclusionPath}\``,
  ];

  if (input.approvedPlanPath) {
    lines.push(`- approved_plan_path: \`${input.approvedPlanPath}\``);
  }

  lines.push("", "## Changed Files");
  if (input.changedFiles.length === 0) {
    lines.push("- (none)");
  } else {
    for (const file of input.changedFiles) {
      lines.push(`- \`${file}\``);
    }
  }

  if (input.priorFindings && input.priorFindings.length > 0) {
    lines.push("", "## Prior Round Open Findings (Re-Review)");
    for (const f of input.priorFindings) {
      const loc = f.file ? (f.line ? `${f.file}:${f.line}` : f.file) : "general";
      const statusTag = f.status === "upheld" ? ", upheld by Oracle" : "";
      const rulingNote = f.rulingReason ? ` — Oracle ruling: ${f.rulingReason}` : "";
      lines.push(`- [${f.id}] (${f.severity}${statusTag}) \`${loc}\`: ${f.claim}${rulingNote}`);
    }
  }

  if (input.overruledFindings && input.overruledFindings.length > 0) {
    const scopeNote = input.lastReviewedSha
      ? "unless the new incremental diff introduces a materially new regression"
      : "unless this commit introduces a materially new regression";
    lines.push(
      "",
      "## Oracle Overruled Findings (Do Not Re-Raise)",
      `The following findings were already arbitrated and ruled non-blocking (\`overruled\`) by Oracle on this branch against the same base commit. Do NOT re-raise them ${scopeNote}:`,
    );
    for (const f of input.overruledFindings) {
      const loc = f.file ? (f.line ? `${f.file}:${f.line}` : f.file) : "general";
      const rulingNote = f.rulingReason ? ` — Oracle ruling: ${f.rulingReason}` : "";
      lines.push(`- [${f.id}] (${f.severity}) \`${loc}\`: ${f.claim}${rulingNote}`);
    }
  }

  if (input.incrementalDiff && input.incrementalDiff.trim().length > 0) {
    const filtered = filterGeneratedUnifiedDiff(input.incrementalDiff);
    const diffHint = input.lastReviewedSha
      ? `git diff ${input.lastReviewedSha}..${input.headSha}`
      : `git diff ${input.baseSha}..${input.headSha}`;
    const trimmed =
      filtered.length > 16_000
        ? `${filtered.slice(0, 16_000)}\n... (truncated; run \`${diffHint}\` for full changes)`
        : filtered;
    lines.push(
      "",
      "## Incremental Diff Since Last Reviewed Commit",
      "<<<UNTRUSTED_DIFF>>>",
      "```diff",
      trimmed,
      "```",
      "<<<END_UNTRUSTED_DIFF>>>",
    );
  }

  if (input.retryErrors && input.retryErrors.length > 0) {
    lines.push("", "## Previous Conclusion Format Errors (Fix and Re-Write)");
    for (const err of input.retryErrors) {
      lines.push(`- ${err}`);
    }
  }

  lines.push(
    "",
    "## Required Conclusion JSON Format",
    `Write a single valid JSON object to \`${input.conclusionPath}\` (do NOT modify any repository files):`,
    "```json",
    JSON.stringify(
      {
        verdict: "PASS | BLOCK",
        head_sha: input.headSha,
        summary: "One-sentence verdict summary",
        findings: [
          {
            id: "F1",
            severity: "blocker | major | minor",
            file: "src/example.ts",
            line: 42,
            claim: "What the defect is",
            evidence: "Why it is broken",
            repro: null,
            prior_id: null,
          },
        ],
        resolved_prior_ids: [],
      },
      null,
      2,
    ),
    "```",
    "",
    "Rules: `verdict` MUST be `BLOCK` iff at least one finding has `severity: \"blocker\"`; if only `major`/`minor` or empty findings, `verdict` MUST be `PASS`. `head_sha` MUST equal `" +
      input.headSha +
      "`.",
  );

  return `${lines.join("\n")}\n`;
}

export * from "./oracle-roles.js";

export function formatFindingsForDisplay(findings: readonly ReviewerFinding[]): string {
  if (findings.length === 0) return "No findings.";
  return findings
    .map((f) => {
      const loc = f.file ? (f.line ? `${f.file}:${f.line}` : f.file) : "general";
      const repro = f.repro ? `\n    repro: ${f.repro}` : "";
      return `  - [${f.id}] (${f.severity}) ${loc}: ${f.claim}\n    evidence: ${f.evidence}${repro}`;
    })
    .join("\n");
}
