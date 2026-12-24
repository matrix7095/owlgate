import { validateOracleConclusion, type OracleConclusion } from "../contracts/index.js";
import { assertNever } from "./assert-never.js";
import { validateBlockerVerdictConsistency } from "./findings.js";
import { isObjectIdPrefix } from "./git-output.js";
import { hasOwnerQuestionFields, validateOwnerQuestion } from "./owner-question.js";

export type OracleValidationContext = { readonly kind: "plan"; readonly advisoryRubricIds?: ReadonlySet<string> } | { readonly kind: "decide"; readonly validOptionIds: readonly string[] } | { readonly kind: "arbitrate"; readonly openFindingIds: readonly string[] };
export type OracleConclusionCheckResult = { readonly ok: true; readonly conclusion: OracleConclusion } | { readonly ok: false; readonly errors: readonly string[] };
type Context<K extends OracleValidationContext["kind"]> = Extract<OracleValidationContext, { kind: K }>;

/** The rules that the JSON schema cannot state. The messages go back to Oracle, so each one says what to change. */
export function validateOracleConclusionSemantics(raw: unknown, context: OracleValidationContext): OracleConclusionCheckResult {
  const checked = validateOracleConclusion(raw);
  if (!checked.ok) return { ok: false, errors: checked.issues.map((i) => `${i.path}: ${i.message}`) };
  const c = checked.value, errors: string[] = [];
  if (c.kind !== context.kind) errors.push(`kind mismatch: expected "${context.kind}", got "${c.kind}"`);
  if (c.revisit_when?.trim() && c.result !== "NO_CHANGE") errors.push('"revisit_when" is allowed only with "NO_CHANGE"');
  if (c.reopen_reason?.trim() && context.kind !== "plan") errors.push('"reopen_reason" is allowed only in a plan conclusion');
  switch (context.kind) {
    case "plan": checkPlan(c, context, errors); break;
    case "decide": checkDecision(c, context, errors); break;
    case "arbitrate": checkRulings(c, context, errors); break;
    default: assertNever(context, "unexpected OracleValidationContext");
  }
  return errors.length > 0 ? { ok: false, errors } : { ok: true, conclusion: c };
}

function checkPlan(c: OracleConclusion, context: Context<"plan">, errors: string[]): void {
  const checkFindings = () => validateBlockerVerdictConsistency(errors, c.result, "result", "REVISE", "APPROVE", c.findings ?? [], { checkDuplicateIds: true });
  switch (c.result) {
    case "ASK_OWNER":
      validateOwnerQuestion(errors, c, null, true);
      checkFindings();
      return;
    case "NO_CHANGE":
      if (!c.summary?.trim()) errors.push('"NO_CHANGE" requires a non-empty "summary" with the reason');
      if (!c.revisit_when?.trim()) errors.push('"NO_CHANGE" requires a non-empty "revisit_when" with a concrete condition for looking again');
      checkFindings();
      if (c.findings?.some((f) => f.severity === "blocker")) errors.push('"NO_CHANGE" ends the plan and carries no "blocker". A plan worth repairing gets "REVISE"');
      break;
    case "APPROVE": case "REVISE":
      if (c.findings !== undefined) checkFindings();
      else if (c.result === "REVISE") errors.push('plan "REVISE" must include structured "findings" array with at least one severity "blocker" and non-empty "acceptance_criteria"');
      break;
    default: errors.push(`plan oracle must return "APPROVE", "REVISE", "NO_CHANGE" or "ASK_OWNER", got "${c.result}"`);
  }
  if (c.ask_owner_reason || c.recommendation || c.if_no_decision || c.owner_options?.length) {
    errors.push('owner-question fields are allowed only with "ASK_OWNER"; return "ASK_OWNER" if the question is open, otherwise leave them out');
  }
  if (c.result === "REVISE") checkAdvice(c, context, errors);
}

function checkAdvice(c: OracleConclusion, { advisoryRubricIds }: Context<"plan">, errors: string[]): void {
  const blockers = (c.findings ?? []).filter((f) => f.severity === "blocker");
  if (blockers.length === 0 || !blockers.every((f) => advisoryRubricIds?.has(f.rubric_id?.trim() ?? ""))) return;
  errors.push(`every blocker comes from an advisory rubric (${blockers.map((f) => `${f.id}: ${f.rubric_id}`).join(", ")}), and advice cannot block a plan. For a conflict with the project scope or a new responsibility return "ASK_OWNER". For a core defect set "rubric_id" to null. For advice use "major" and return "APPROVE"`);
}

function checkDecision(c: OracleConclusion, { validOptionIds }: Context<"decide">, errors: string[]): void {
  if (c.result !== "DECIDE" && c.result !== "ESCALATE_HUMAN") errors.push(`decide oracle must return "DECIDE" or "ESCALATE_HUMAN", got "${c.result}"`);
  if (c.result === "DECIDE") checkChoice(c, validOptionIds, errors);
  if (c.result === "ESCALATE_HUMAN") validateOwnerQuestion(errors, c, validOptionIds, false);
  else if (hasOwnerQuestionFields(c)) errors.push('owner-question fields are allowed only with "ESCALATE_HUMAN"');
}

function checkChoice({ option_id, rollback_plan, compensation: undo }: OracleConclusion, validOptionIds: readonly string[], errors: string[]): void {
  const chosen = option_id?.trim();
  if (!chosen) errors.push('DECIDE result requires non-empty "option_id"');
  else if (!validOptionIds.includes(chosen)) errors.push(`option_id "${chosen}" is not in allowed options [${validOptionIds.join(", ")}]`);
  if (!rollback_plan?.trim() && !undo?.summary?.trim()) errors.push('DECIDE result requires non-empty "rollback_plan" or structured "compensation.summary"');
  if (undo?.kind === "command" && !undo.command?.trim()) errors.push('compensation with kind "command" requires non-empty "command"');
  if (undo?.kind === "git_revert" && typeof undo.base_sha === "string" && !isObjectIdPrefix(undo.base_sha.trim())) {
    errors.push('compensation "base_sha" must be a valid git commit SHA (7-64 hex chars)');
  }
}

function checkRulings(c: OracleConclusion, { openFindingIds }: Context<"arbitrate">, errors: string[]): void {
  if (hasOwnerQuestionFields(c)) errors.push("arbitrate conclusions do not carry owner-question fields");
  if (c.result !== "RULED") errors.push(`arbitrate oracle must return "RULED", got "${c.result}"`);
  if (!c.rulings?.length) {
    errors.push('arbitrate oracle must include non-empty "rulings" array');
    return;
  }
  const ruled = new Set<string>();
  for (const { finding_id: id } of c.rulings) {
    if (ruled.has(id)) errors.push(`duplicate ruling for finding_id "${id}" in arbitrate conclusion; each open finding must be ruled on once`);
    ruled.add(id);
  }
  for (const id of openFindingIds) if (!ruled.has(id)) errors.push(`missing ruling for open finding "${id}"`);
}
