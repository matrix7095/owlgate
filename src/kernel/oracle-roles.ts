import {
  validateOracleConclusion,
  type OracleConclusion,
} from "../contracts/index.js";

export type OracleValidationContext =
  | { readonly kind: "plan" }
  | { readonly kind: "decide"; readonly validOptionIds: readonly string[] }
  | { readonly kind: "arbitrate"; readonly openFindingIds: readonly string[] };

export type OracleConclusionCheckResult =
  | { readonly ok: true; readonly conclusion: OracleConclusion }
  | { readonly ok: false; readonly errors: readonly string[] };

export function validateOracleConclusionSemantics(
  raw: unknown,
  context: OracleValidationContext,
): OracleConclusionCheckResult {
  const checked = validateOracleConclusion(raw);
  if (!checked.ok) {
    return {
      ok: false,
      errors: checked.issues.map((i) => `${i.path}: ${i.message}`),
    };
  }

  const c = checked.value;
  const errors: string[] = [];

  if (c.kind !== context.kind) {
    errors.push(`kind mismatch: expected "${context.kind}", got "${c.kind}"`);
  }

  if (context.kind === "plan") {
    if (c.result !== "APPROVE" && c.result !== "REVISE") {
      errors.push(`plan oracle must return "APPROVE" or "REVISE", got "${c.result}"`);
    }
  } else if (context.kind === "decide") {
    if (c.result !== "DECIDE" && c.result !== "ESCALATE_HUMAN") {
      errors.push(`decide oracle must return "DECIDE" or "ESCALATE_HUMAN", got "${c.result}"`);
    }
    if (c.result === "DECIDE") {
      const optId = typeof c.option_id === "string" ? c.option_id.trim() : "";
      if (!optId) {
        errors.push('DECIDE result requires non-empty "option_id"');
      } else if (!context.validOptionIds.includes(optId)) {
        errors.push(
          `option_id "${optId}" is not in allowed options [${context.validOptionIds.join(", ")}]`,
        );
      }
      const rb = typeof c.rollback_plan === "string" ? c.rollback_plan.trim() : "";
      if (!rb) {
        errors.push('DECIDE result requires non-empty "rollback_plan"');
      }
    }
  } else if (context.kind === "arbitrate") {
    if (c.result !== "RULED") {
      errors.push(`arbitrate oracle must return "RULED", got "${c.result}"`);
    }
    const rulings = c.rulings ?? [];
    if (rulings.length === 0) {
      errors.push('arbitrate oracle must include non-empty "rulings" array');
    } else {
      const ruledIds = new Set(rulings.map((r) => r.finding_id));
      for (const expectedId of context.openFindingIds) {
        if (!ruledIds.has(expectedId)) {
          errors.push(`missing ruling for open finding "${expectedId}"`);
        }
      }
    }
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }
  return { ok: true, conclusion: c };
}

export interface OraclePlanSpecInput {
  readonly template: string;
  readonly caseId: string;
  readonly planPath: string;
  readonly planHash: string;
  readonly repo: string;
  readonly branch: string;
  readonly conclusionPath: string;
  readonly retryErrors?: readonly string[];
}

export function buildOraclePlanSpec(input: OraclePlanSpecInput): string {
  const lines: string[] = [
    input.template.trim(),
    "",
    "---",
    "",
    "## Plan Review Task",
    `- case_id: \`${input.caseId}\``,
    `- repo: \`${input.repo}\` (branch \`${input.branch}\`)`,
    `- plan_path: \`${input.planPath}\``,
    `- plan_hash: \`${input.planHash}\``,
    `- conclusion_path: \`${input.conclusionPath}\``,
    "",
    `Read the full plan document at \`${input.planPath}\` and inspect relevant repository context (read-only).`,
  ];

  if (input.retryErrors && input.retryErrors.length > 0) {
    lines.push("", "## Previous Format Errors (Fix and Re-Write)");
    for (const err of input.retryErrors) lines.push(`- ${err}`);
  }

  lines.push(
    "",
    "## Required Conclusion JSON Format",
    `Write valid JSON to \`${input.conclusionPath}\`:`,
    "```json",
    JSON.stringify(
      {
        kind: "plan",
        result: "APPROVE | REVISE",
        points: ["Optional notes or required revisions"],
      },
      null,
      2,
    ),
    "```",
  );
  return `${lines.join("\n")}\n`;
}

export interface DecisionOptionInput {
  readonly id: string;
  readonly label?: string;
  readonly description?: string;
}

export interface OracleDecideSpecInput {
  readonly template: string;
  readonly caseId: string;
  readonly question: string;
  readonly context?: string;
  readonly options: readonly DecisionOptionInput[];
  readonly conclusionPath: string;
  readonly retryErrors?: readonly string[];
}

export function buildOracleDecideSpec(input: OracleDecideSpecInput): string {
  const lines: string[] = [
    input.template.trim(),
    "",
    "---",
    "",
    "## L1 Decision Request",
    `- case_id: \`${input.caseId}\``,
    `- conclusion_path: \`${input.conclusionPath}\``,
    "",
    `### Question`,
    input.question,
  ];
  if (input.context) {
    lines.push("", "### Context", input.context);
  }
  lines.push("", "### Options");
  for (const opt of input.options) {
    const detail = [opt.label, opt.description].filter(Boolean).join(" — ");
    lines.push(`- \`${opt.id}\`${detail ? `: ${detail}` : ""}`);
  }
  if (input.retryErrors && input.retryErrors.length > 0) {
    lines.push("", "## Previous Format Errors (Fix and Re-Write)");
    for (const err of input.retryErrors) lines.push(`- ${err}`);
  }
  lines.push(
    "",
    "## Required Conclusion JSON Format",
    `Write valid JSON to \`${input.conclusionPath}\`:`,
    "```json",
    JSON.stringify(
      {
        kind: "decide",
        result: "DECIDE | ESCALATE_HUMAN",
        option_id: input.options[0]?.id ?? "opt_a",
        rollback_plan: "Concrete reversible rollback steps (REQUIRED and non-empty when DECIDE)",
      },
      null,
      2,
    ),
    "```",
  );
  return `${lines.join("\n")}\n`;
}

export interface ArbitrationFindingContext {
  readonly id: string;
  readonly severity: string;
  readonly file: string | null;
  readonly line: number | null;
  readonly claim: string;
  readonly dispute: string | null;
}

export interface OracleArbitrateSpecInput {
  readonly template: string;
  readonly oracleCaseId: string;
  readonly reviewCaseId: string;
  readonly baseSha: string | null;
  readonly headSha: string | null;
  readonly findings: readonly ArbitrationFindingContext[];
  readonly diffExcerpt: string | null;
  readonly conclusionPath: string;
  readonly retryErrors?: readonly string[];
}

export function buildOracleArbitrateSpec(input: OracleArbitrateSpecInput): string {
  const lines: string[] = [
    input.template.trim(),
    "",
    "---",
    "",
    "## Arbitration Task",
    `- oracle_case_id: \`${input.oracleCaseId}\``,
    `- review_case_id: \`${input.reviewCaseId}\``,
    `- base_sha: \`${input.baseSha ?? "unknown"}\``,
    `- head_sha: \`${input.headSha ?? "unknown"}\``,
    `- conclusion_path: \`${input.conclusionPath}\``,
    "",
    "## Open Findings to Rule On",
  ];

  for (const f of input.findings) {
    const loc = f.file ? (f.line ? `${f.file}:${f.line}` : f.file) : "general";
    lines.push(`- [${f.id}] (${f.severity}) \`${loc}\`: ${f.claim}`);
    if (f.dispute) {
      lines.push(`  - Author dispute: ${f.dispute}`);
    }
  }

  if (input.diffExcerpt && input.diffExcerpt.trim().length > 0) {
    const trimmed =
      input.diffExcerpt.length > 16_000
        ? `${input.diffExcerpt.slice(0, 16_000)}\n... (truncated; run git diff for full changes)`
        : input.diffExcerpt;
    lines.push(
      "",
      "## Relevant Diff",
      "<<<UNTRUSTED_DIFF>>>",
      "```diff",
      trimmed,
      "```",
      "<<<END_UNTRUSTED_DIFF>>>",
    );
  }

  if (input.retryErrors && input.retryErrors.length > 0) {
    lines.push("", "## Previous Format Errors (Fix and Re-Write)");
    for (const err of input.retryErrors) lines.push(`- ${err}`);
  }

  lines.push(
    "",
    "## Required Conclusion JSON Format",
    `Write valid JSON to \`${input.conclusionPath}\` with a ruling for EVERY finding ID listed above:`,
    "```json",
    JSON.stringify(
      {
        kind: "arbitrate",
        result: "RULED",
        rulings: input.findings.map((f) => ({
          finding_id: f.id,
          ruling: "upheld | overruled",
          reason: "Concise evidence-based reason",
        })),
      },
      null,
      2,
    ),
    "```",
  );
  return `${lines.join("\n")}\n`;
}
