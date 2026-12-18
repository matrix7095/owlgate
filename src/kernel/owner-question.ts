import type { OracleConclusion } from "../contracts/index.js";

export const hasOwnerQuestionFields = (c: OracleConclusion): boolean =>
  (c.ask_owner_reason ?? null) !== null || (c.recommendation ?? null) !== null || c.owner_options !== undefined || (c.if_no_decision ?? null) !== null || (c.ledger ?? null) !== null;

export function validateOwnerQuestion(errors: string[], c: OracleConclusion, allowedIds: readonly string[] | null, required: boolean): void {
  if (!required && !hasOwnerQuestionFields(c)) return;
  const options = c.owner_options ?? [], ids = options.map((o) => o.id.trim());
  if (required && !c.ask_owner_reason) errors.push('ASK_OWNER requires "ask_owner_reason"');
  if (required && !c.summary?.trim()) errors.push('ASK_OWNER requires a non-empty "summary"');
  if (required && !c.if_no_decision?.trim()) errors.push('ASK_OWNER requires a non-empty "if_no_decision"');
  if (required ? options.length < 2 : options.length === 1) errors.push('"owner_options" must list at least 2 options');
  if (ids.some((id) => !id)) errors.push('"owner_options" ids must not be blank');
  if (new Set(ids).size !== ids.length) errors.push('"owner_options" ids must be unique');
  if (allowedIds) for (const id of ids) if (!allowedIds.includes(id)) errors.push(`owner option "${id}" is not in allowed options [${allowedIds.join(", ")}]`);
  const rec = c.recommendation?.trim();
  if (required && !rec) errors.push('ASK_OWNER requires "recommendation"');
  if (rec && !ids.includes(rec)) errors.push(`recommendation "${rec}" is not one of the owner options`);
}

export interface OwnerQuestionView {
  /** `confirm_plan`: the plan-confirmation switch is waiting for the owner; `owner_question`: Oracle raised an owner-level question. */
  readonly kind: "owner_question" | "confirm_plan";
  readonly reason: string | null;
  readonly recommendation: string | null;
  readonly confidence: string | null;
  readonly options: readonly { readonly id: string; readonly label: string; readonly tradeoffs: string; readonly reversible: boolean }[];
  readonly ifNoDecision: string | null;
  readonly ledger: string | null;
}

export function ownerQuestionView(c: OracleConclusion): OwnerQuestionView | null {
  if ((c.result !== "ASK_OWNER" && c.result !== "ESCALATE_HUMAN") || !hasOwnerQuestionFields(c)) return null;
  return {
    kind: "owner_question", reason: c.ask_owner_reason ?? null, recommendation: c.recommendation?.trim() || null, confidence: c.confidence ?? null,
    options: (c.owner_options ?? []).map((o) => ({ id: o.id.trim(), label: o.label, tradeoffs: o.tradeoffs, reversible: o.reversible })),
    ifNoDecision: c.if_no_decision?.trim() || null, ledger: c.ledger?.trim() || null,
  };
}

export function formatOwnerQuestion(view: OwnerQuestionView, summary: string | null): string {
  const lines = [...(summary ? [`Summary: ${summary}`] : []), ...(view.reason ? [`Why the owner: ${view.reason}`] : [])];
  view.options.forEach((o, i) => lines.push(`${i + 1}. [${o.id}]${o.id === view.recommendation ? " (recommended)" : ""} ${o.label}`, `   ${o.tradeoffs}${o.reversible ? "" : " (not reversible)"}`));
  if (view.recommendation) lines.push(`Recommendation: ${view.recommendation}${view.confidence ? ` (confidence: ${view.confidence})` : ""}`);
  if (view.ledger) lines.push(`Responsibilities: ${view.ledger}`);
  if (view.ifNoDecision) lines.push(`If no decision: ${view.ifNoDecision}`);
  return lines.join("\n");
}

export const ownerQuestionExample = (result: string, options: readonly { readonly id: string }[]) => ({
  ask_owner_reason: `scope_change | new_responsibility | user_cost | low_confidence | red_line (${result} only, else null)`,
  recommendation: `Option id you recommend to the owner (${result} only, else null)`,
  owner_options: options.map((opt) => ({ id: opt.id, label: "What this option does", tradeoffs: "Benefits and costs in plain sentences", reversible: true })),
  if_no_decision: `What happens if the owner does not decide (${result} only, else null)`,
});
