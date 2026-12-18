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

const withoutFences = (body: string): string[] => {
  let fence: string | null = null;
  return body.split("\n").filter((line) => {
    const open = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence) { if (open && open[0] === fence[0] && open.length >= fence.length) fence = null; return false; }
    if (open) { fence = open; return false; }
    return true;
  });
};

/** The latest confirm record wins: an `approve` of this exact pending request followed, in the same section, by the owner's own words. */
export function isPlanConfirmed(plan: string, pending: PendingConfirmation, currentBodyHash: string): boolean {
  const sections = parsePlanMarkdownSections(plan).filter((s) => s.normalizedHeading === DECISION).map((s) => withoutFences(s.body));
  const at = sections.findLastIndex((lines) => lines.some((l) => CONFIRM_LINE.test(l)));
  if (at < 0 || currentBodyHash !== pending.bodyHash) return false;
  const lines = sections[at]!, last = lines.findLastIndex((l) => CONFIRM_LINE.test(l));
  const m = CONFIRM_LINE.exec(lines[last]!)!;
  const words = lines.slice(last + 1).some((l) => l.replace(/^\s*(?:>\s*)*/, "").trim());
  return m[1] === pending.caseId && Number(m[2]) === pending.round && m[3]!.toLowerCase() === "approve" && words;
}

export const confirmLine = (caseId: string, round: number): string => `OwlGate-Confirm: ${caseId}/r${round} approve`;

/** A stored plan round is waiting for the owner's confirmation. */
export const isConfirmPending = (result: Record<string, unknown> | null | undefined): result is Record<string, unknown> => result?.["effective_result"] === "CONFIRM";

export const oracleVerdictLabel = (oracleResult: unknown, softLanded: boolean): string =>
  `Oracle ${softLanded ? "REVISE soft-landed" : typeof oracleResult === "string" && oracleResult ? oracleResult : "APPROVE"}`;

export const confirmNextHint = (caseId: string, round: number, planPath: string): string =>
  `Next: show the owner this plan and the options, then stop. Only if the owner approves, add the line \`${confirmLine(caseId, round)}\` and the owner's own words under "## Owner decision" in "${planPath}", then re-run \`owlgate oracle plan ${planPath}\`. On revise, edit the plan and re-run; on drop, make no changes.\n` +
  "This output is the result: ignore any verdict in the Orca worker message.";

export function confirmPlanQuestion(caseId: string, round: number, openBlockers: number): OwnerQuestionView {
  return {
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
