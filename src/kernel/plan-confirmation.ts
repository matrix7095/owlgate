import { normalizePlanSectionHeading, parsePlanMarkdownSections, stepMarkdownFence } from "./plan-sections.js";
import type { OwnerQuestionView } from "./owner-question.js";

const DECISION = "owner decision";
const CONFIRM_LINE = /^\s*OwlGate-Confirm:\s*(plan-[0-9a-f]{8})\/r(\d+)\s+(approve|revise|drop)\s*$/im;

const lines = (text: string): string[] => text.replace(/\r\n/g, "\n").trimEnd().split("\n");

/** The text of every `## Owner decision` section with its subheadings, in order. */
export const ownerDecisions = (plan: string): string =>
  parsePlanMarkdownSections(plan).filter((s) => s.pathKey.split(" > ").some((p) => p.replace(/#\d+$/, "") === DECISION))
    .map((s) => s.normalizedHeading === DECISION ? s.body : `${"#".repeat(s.level)} ${s.heading}\n${s.body}`).join("\n").trim();

/** True when `plan` still has the earlier decisions, line by line, and at most adds lines after them. */
export function keepsOwnerDecisions(earlier: string, plan: string): boolean {
  const before = ownerDecisions(earlier);
  return !before || `${ownerDecisions(plan)}\n`.startsWith(`${before}\n`);
}

/** The last earlier line can have gained trailing space. */
const startsWithLines = (after: readonly string[], before: readonly string[]): boolean => before.every((line, i) => (i === before.length - 1 ? after[i]?.trimEnd() : after[i]) === line);

/** Evidence for the handoff report only. A quoted choice never grants approval. */
export function answersOwnerQuestion(snapshot: string, plan: string, pending: { readonly caseId: string; readonly round: number }, question: OwnerQuestionView): boolean {
  const before = lines(snapshot), after = lines(plan);
  if (!startsWithLines(after, before) || before.reduce<string | null>(stepMarkdownFence, null)) return false;
  const added = after.slice(before.length), sections = parsePlanMarkdownSections(added.join("\n")), [section] = sections;
  if (!section || sections.length !== 1 || (section.level !== 0 && section.normalizedHeading !== DECISION)) return false;
  const answer = ownerDecisions(plan).slice(ownerDecisions(snapshot).length).trim();
  if (!answer || answer !== section.body || added.some((line) => stepMarkdownFence(null, line)) || CONFIRM_LINE.test(answer)) return false;
  const { caseId, round } = pending, refs = answer.match(/(?:plan|dec|rev|arb)-[0-9a-f]{8}(?:\/r\d+)?/gi) ?? [];
  if (refs.some((ref) => ref !== caseId && ref !== `${caseId}/r${round}`)) return false;
  return recordsOneChoice(answer.replace(/^>\s*/, ""), caseId, question);
}

/** Match the whole decision or a complete panel reply. Even a quoted ID can be part of a question. */
function recordsOneChoice(answer: string, caseId: string, question: OwnerQuestionView): boolean {
  const choice = answer.replace(/^(?:Owner|负责人)\s*[:：]\s*/iu, "").replace(/[.。]$/u, "").trim();
  const markers = ['""', "''", "“”", "‘’", "「」", "()", "（）", "[]", "``"];
  return question.options.filter(({ id, label }) =>
    answer === id || choice === id || markers.some(([left, right]) => choice === `${left}${id}${right}`) ||
    answer === `On the question of ${caseId}: I choose “${label}” (${id}).` ||
    answer === `${caseId} 的提问，我选「${label}」（${id}）。`
  ).length === 1;
}

const approves = (record: RegExpExecArray, pending: { readonly caseId: string; readonly round: number }): boolean =>
  record[1] === pending.caseId && Number(record[2]) === pending.round && record[3]!.toLowerCase() === "approve";

/**
 * Compares a plan file with the exact snapshot that waits for the owner. `changed`: earlier text was edited, or more than
 * one plain answer was added, so the plan needs a full review. `confirmed`: one approval of this case and round was appended, with the
 * owner's own words. `waiting`: the plan is the same and nothing valid was added.
 */
export function confirmationState(snapshot: string, plan: string, pending: { readonly caseId: string; readonly round: number }): "confirmed" | "waiting" | "changed" {
  const before = lines(snapshot), after = lines(plan);
  if (!startsWithLines(after, before)) return "changed";
  const records: RegExpExecArray[] = [];
  let fence: string | null = null, decisionLevel = 0, other = false, words = false;
  for (const [i, line] of after.entries()) {
    const inFence = fence !== null, added = i >= before.length;
    fence = stepMarkdownFence(fence, line);
    if (added && line.trim() && !decisionLevel && !/^#{1,6}\s/.test(line)) return "changed";
    if (inFence || fence) { other ||= added; continue; }
    const heading = /^(#{1,6})\s+(.+?)(?:\s+#+)?\s*$/.exec(line);
    if (heading) {
      const level = heading[1]!.length;
      if (normalizePlanSectionHeading(heading[2]!) === DECISION) decisionLevel = level;
      else if (added) return "changed";
      else if (level <= decisionLevel) decisionLevel = 0;
      if (added && !decisionLevel) return "changed";
      if (records.length && !words) return "waiting";
      continue;
    }
    if (!added) continue;
    const record = CONFIRM_LINE.exec(line);
    if (record) records.push(record);
    else if (line.replace(/^\s*(?:>\s*)*/, "").trim()) { if (records.length) words = true; else other = true; }
  }
  const [record] = records;
  if (!record || records.length > 1 || !words || !approves(record, pending)) return "waiting";
  return other ? "changed" : "confirmed";
}

export const confirmLine = (caseId: string, round: number): string => `OwlGate-Confirm: ${caseId}/r${round} approve`;

export const oracleVerdictLabel = (oracleResult: unknown, softLanded: boolean): string =>
  `Oracle ${typeof oracleResult === "string" && oracleResult ? oracleResult : softLanded ? "REVISE" : "APPROVE"}${softLanded ? " soft-landed" : ""}`;

export const confirmNextHint = (caseId: string, round: number, planPath: string): string =>
  `Next: show the owner this plan and the options, then stop. Only if the owner approves, append exactly one line \`${confirmLine(caseId, round)}\` and the owner's own words under "## Owner decision" at the end of "${planPath}" without editing the text above it, then re-run \`owlgate oracle plan ${planPath}\`. On revise, edit the plan and re-run; on drop, make no changes.\n` +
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
