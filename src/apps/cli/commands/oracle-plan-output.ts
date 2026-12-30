import { formatPlanFindingsForDisplay } from "../../../kernel/plan-findings-text.js";
import { formatOwnerQuestion, ownerQuestionView } from "../../../kernel/owner-question.js";
import { confirmLine, confirmPlanQuestion, oracleVerdictLabel } from "../../../kernel/plan-confirmation.js";
import { nonEmptyString } from "../../../kernel/round-outcome.js";
import type { ModelPick } from "../../../kernel/policy.js";
import { familyTag } from "../../../usecases/oracle/model.js";
import type { JudgedPlan, PlanAnswer } from "../../../usecases/oracle/plan.js";
import { okOutput, type CommandResult } from "../output.js";
import { confirmNextHint } from "./plan-confirmation-hint.js";

/** How `oracle plan` shows its answer, as data and as text. */
type Question = NonNullable<ReturnType<typeof ownerQuestionView>>;

const paragraphs = (...parts: readonly (string | null | undefined)[]): string => parts.filter(Boolean).join("\n\n");
const stopText = (summary: string | null, revisitWhen: string | null): string =>
  `Stopped: ${summary ?? "no reason recorded"}\nLook again when: ${revisitWhen ?? "not recorded"}\nNext: do not implement or resubmit this plan. Report the reason and the condition.`;
export const pickFields = ({ agent, model, effort, family, crossFamily, catalogNote, quotaNote }: ModelPick) =>
  ({ agent, model, effort, family, crossFamily, ...(catalogNote ? { catalogNote } : {}), ...(quotaNote ? { quotaNote } : {}) });

interface PlanLocation { readonly planPath: string; readonly target: string; readonly worktreePath: string }

export function showPlanAnswer(answer: PlanAnswer, location: PlanLocation): CommandResult {
  const { planPath, worktreePath } = location;
  const { caseId, round, planHash, summary, warnings } = answer, commitTrailer = `OwlGate-Plan: ${caseId}`, said = summary ? `\nSummary: ${summary}` : "";
  const show = (exitCode: number, data: Record<string, unknown>, text: string): CommandResult => ({
    exitCode, output: okOutput("oracle plan", { caseId, round, planPath, planHash, summary, ...data }, warnings).output, plainText: `${text}\n${warnings.map((w) => `Warning: ${w}\n`).join("")}`,
  });
  switch (answer.kind) {
    case "approved_before": return show(0, { result: "APPROVE", alreadyApproved: true, commitTrailer }, `APPROVE (${caseId}, already approved unchanged plan)\n${commitTrailer}${said}`);
    case "stopped_before":
      return show(1, { result: "NO_CHANGE", reused: true, revisitWhen: answer.revisitWhen }, `NO_CHANGE (${caseId}, same plan and conditions as before)\n${stopText(summary, answer.revisitWhen)}`);
    case "confirmed": {
      const { from: confirmedFrom, softLanded, watchpoints: advisoryWatchpointIds } = answer;
      return show(0, { result: "APPROVE", confirmed: true, confirmedFrom, commitTrailer, softLanded, advisoryWatchpointIds }, `APPROVE (owner confirmed ${confirmedFrom})\n${commitTrailer}${said}`);
    }
    case "waiting": {
      const { rawResult, softLanded, findings, watchpoints } = answer, question = confirmPlanQuestion(caseId, round, watchpoints.length);
      const text = paragraphs(formatOwnerQuestion(question, summary), formatPlanFindingsForDisplay(findings, { softLanded }));
      return show(3, { result: "CONFIRM", rawResult, softLanded, findings, advisoryWatchpointIds: watchpoints, ...confirmFields(question, caseId, round) },
        `CONFIRM (${oracleVerdictLabel(rawResult, softLanded)}, ${caseId}, round ${round})\n${text}\n${confirmNextHint(caseId, round, planPath, worktreePath)}`);
    }
    case "judged": {
      const question = answer.result === "CONFIRM" ? confirmPlanQuestion(caseId, round, answer.verdict.watchpoints.length) : answer.result === "ASK_OWNER" ? ownerQuestionView(answer.verdict.conclusion) : null;
      return show(EXIT_CODES[answer.result], { ...judgedFields(answer, question), ...(answer.result === "APPROVE" ? { commitTrailer } : {}) }, judgedText(answer, location, question));
    }
  }
}

const EXIT_CODES = { CONFIRM: 3, ASK_OWNER: 3, APPROVE: 0, NO_CHANGE: 1, REVISE: 1 } as const;
const confirmFields = ({ recommendation, options }: Question, caseId: string, round: number) => ({ recommendation, options, confirmLine: confirmLine(caseId, round) });

function judgedFields({ caseId, round, maxRounds: planMaxRounds, recoveredFrom, result, verdict, choice }: JudgedPlan, question: Question | null): Record<string, unknown> {
  const { conclusion, findings, softLanded, stillOpen, watchpoints, downgraded, rubricDowngrades } = verdict;
  return {
    planMaxRounds, ...(recoveredFrom ? { recoveredFrom } : {}), result, rawResult: conclusion.result, softLanded, ...(result === "NO_CHANGE" ? { revisitWhen: nonEmptyString(conclusion.revisit_when) } : {}),
    findings, ...(stillOpen.length ? { stillOpen } : {}), resolvedPriorIds: conclusion.resolved_prior_ids ?? [], advisoryWatchpointIds: watchpoints, downgraded, ...(rubricDowngrades.length ? { rubricDowngrades } : {}),
    ...(question && result === "ASK_OWNER" ? { askOwner: question } : {}), ...(question && result === "CONFIRM" ? confirmFields(question, caseId, round) : {}), ...pickFields(choice.pick),
  };
}

function judgedText(answer: JudgedPlan, { planPath, target, worktreePath }: PlanLocation, question: Question | null): string {
  const { caseId, round, maxRounds, result, verdict, choice, recoveredFrom } = answer, { pick } = choice, body = judgedBody(answer, question);
  const head = `${result} (${causeOf(answer)}${caseId}, ${verdict.softLanded ? "soft-landed at " : ""}round ${round}/${maxRounds}, ${pick.agent}/${pick.model}${familyTag(choice)})`;
  const next = result === "CONFIRM" ? confirmNextHint(caseId, round, planPath, worktreePath)
    : result === "ASK_OWNER" ? `Next: Check whether the owner has already answered this question for the same object, action, and time period. Ask only about what remains unresolved. Append any missing answer verbatim under "## Owner decision" at the end of "${target}", including all conditions. After adding the answer, run \`owlgate oracle plan ${target}\` again. Stop the affected action until the question is resolved.`
    : result === "REVISE" ? `Next: address ONLY blockers in "${target}" and re-run \`owlgate oracle plan ${target}\` (optionally pass \`--note "<rationale>"\`).` : "";
  return [recoveredFrom && `Recovered from ${recoveredFrom} after revalidation.`, head, result === "APPROVE" && `OwlGate-Plan: ${caseId}`, body, next].filter(Boolean).join("\n");
}

function judgedBody({ result, summary, verdict }: JudgedPlan, question: Question | null): string {
  const { conclusion, findings, softLanded, stillOpen, rubricDowngrades: capped } = verdict;
  const notes = [
    ...stillOpen.map((b) => `Still open from an earlier round, not repeated by Oracle: [${b.id}]${b.section ? ` [${b.section}]` : ""}: ${b.claim}${b.acceptanceCriteria ? `\n    acceptance_criteria: ${b.acceptanceCriteria}` : ""}`),
    ...(capped.length ? [`Downgraded ${capped.length} advisory rubric finding(s) from blocker to major: ${capped.map((d) => `${d.id}(${d.rubricId})`).join(", ")}`] : []),
  ];
  if (result === "NO_CHANGE") return paragraphs(stopText(summary, nonEmptyString(conclusion.revisit_when)), formatPlanFindingsForDisplay(findings, { notes }));
  if (question && result === "CONFIRM") return paragraphs(formatOwnerQuestion(question, summary), formatPlanFindingsForDisplay(findings, { softLanded, notes }));
  return question ? formatOwnerQuestion(question, summary) : formatPlanFindingsForDisplay(findings, { softLanded, summary, notes });
}

/** Why the plan did not simply pass: the owner's turn, or how many blockers came from which rubric. */
function causeOf({ result, verdict }: JudgedPlan): string {
  if (result === "CONFIRM") return `${oracleVerdictLabel(verdict.conclusion.result, false)}, `;
  if (result === "ASK_OWNER") return "owner question, ";
  const sources = new Map<string, number>(), blockers = verdict.findings.filter((f) => f.severity === "blocker");
  if (result === "APPROVE" || blockers.length === 0) return "";
  for (const { rubric_id } of blockers) sources.set(rubric_id ?? "core", (sources.get(rubric_id ?? "core") ?? 0) + 1);
  return `${blockers.length} blocker(s): ${[...sources].map(([source, n]) => `${n} ${source}`).join(", ")}; `;
}
