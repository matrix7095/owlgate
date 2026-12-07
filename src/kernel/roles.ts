import {
  validateReviewerConclusion,
  type ReviewerConclusion,
  type ReviewerFinding,
} from "../contracts/index.js";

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
}

export interface ReviewerSpecInput {
  readonly template: string;
  readonly caseId: string;
  readonly round: number;
  readonly baseSha: string;
  readonly headSha: string;
  readonly changedFiles: readonly string[];
  readonly conclusionPath: string;
  readonly approvedPlanPath?: string | null;
  readonly priorFindings?: readonly PriorFindingContext[];
  readonly incrementalDiff?: string | null;
  readonly retryErrors?: readonly string[];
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
      lines.push(`- [${f.id}] (${f.severity}) \`${loc}\`: ${f.claim}`);
    }
  }

  if (input.incrementalDiff && input.incrementalDiff.trim().length > 0) {
    const trimmed =
      input.incrementalDiff.length > 16_000
        ? `${input.incrementalDiff.slice(0, 16_000)}\n... (truncated; run git diff for full changes)`
        : input.incrementalDiff;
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
