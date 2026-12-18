import { parsePlanMarkdownSections } from "./oracle-roles.js";
import type { OwnerQuestionView } from "./owner-question.js";

const DECISION = "owner decision";
const CONFIRM_LINE = /^\s*OwlGate-Confirm:\s*(plan-[0-9a-f]{8})\/r(\d+)\s+(approve|revise|drop)\s*$/im;

export interface PendingConfirmation { readonly caseId: string; readonly round: number; readonly bodyHash: string }

/** The plan without its `## Owner decision` section, so recording the answer does not change what was confirmed. Callers hash it. */
export function planBody(plan: string): string {
  const kept = parsePlanMarkdownSections(plan).filter((s) => !s.pathKey.split(" > ").some((p) => p.replace(/#\d+$/, "") === DECISION));
  return JSON.stringify(kept.map((s) => [s.level, s.heading, s.body]));
}

/** True only for an explicit `approve` of this exact pending request, with the owner's words beside it. */
export function isPlanConfirmed(plan: string, pending: PendingConfirmation, currentBodyHash: string): boolean {
  const decisions = parsePlanMarkdownSections(plan).filter((s) => s.normalizedHeading === DECISION);
  return decisions.some((s) => {
    const m = CONFIRM_LINE.exec(s.body);
    const words = s.body.split("\n").filter((l) => l.trim() && !CONFIRM_LINE.test(l));
    return m !== null && m[1] === pending.caseId && Number(m[2]) === pending.round && m[3]!.toLowerCase() === "approve" && words.length > 0;
  }) && currentBodyHash === pending.bodyHash;
}

export const confirmLine = (caseId: string, round: number): string => `OwlGate-Confirm: ${caseId}/r${round} approve`;

export function confirmPlanQuestion(caseId: string, round: number, openBlockers: number): OwnerQuestionView {
  return {
    kind: "confirm_plan",
    reason: "Plan confirmation is on (oracle.confirm_plans): every plan waits for the owner before any edit.",
    recommendation: openBlockers > 0 ? "revise" : "approve", confidence: null,
    options: [
      { id: "approve", label: "Approve this plan as written", tradeoffs: `The agent records \`${confirmLine(caseId, round)}\` and the owner's words under "## Owner decision", then implements.`, reversible: true },
      { id: "revise", label: "Revise the plan first", tradeoffs: "The agent edits the plan and runs `owlgate oracle plan` again; the owner is asked again.", reversible: true },
      { id: "drop", label: "Drop this change", tradeoffs: "No code changes.", reversible: true },
    ],
    ifNoDecision: "No code changes.", ledger: null,
  };
}
