import { reviewDecision, type DecisionReviewData } from "../../../usecases/delegation/review-decision.js";
import { boolFlag, type ParsedArgs } from "../args.js";
import type { CliRuntimeContext } from "../context.js";
import { errorOutput, okOutput, type CommandResult } from "../output.js";

/** `owlgate decide-review`. */
export function handleDecideReview({ positionals, flags }: ParsedArgs, ctx: CliRuntimeContext): CommandResult {
  const result = reviewDecision({
    caseId: positionals[1] ?? "", accept: boolFlag(flags, "accept"), rollback: boolFlag(flags, "rollback"), confirmManual: boolFlag(flags, "confirm-manual"), ...(ctx.v1DbPath ? { v1DbPath: ctx.v1DbPath } : {}),
  });
  if (!result.ok) return errorOutput("decide-review", result.code, result.message, result.exitCode, result.nextCommand);
  return { exitCode: result.exitCode, output: okOutput("decide-review", { ...result.data }).output, plainText: describeDecisionReview(result.data) };
}

export function describeDecisionReview({ caseId, decision, alreadyAccepted, alreadyRolledBack, revertedCommits, reason, compensation, nextCommand }: DecisionReviewData): string {
  if (alreadyAccepted) return `Decision ${caseId} is already accepted; no action needed.\n`;
  if (alreadyRolledBack && revertedCommits) return `Recorded the earlier Git rollback for ${caseId} without reverting any more commits.\n`;
  if (alreadyRolledBack) return `Decision ${caseId} is already rolled back; no action taken.\n`;
  if (!compensation) return `Accepted decision ${caseId} (${decision?.optionId ?? "-"}).\n`;
  if (revertedCommits) return `Executed compensation rollback for ${caseId} (reverted attributed commit(s): ${revertedCommits.map((sha) => sha.slice(0, 7)).join(", ")}).\n`;
  const { command, summary } = compensation;
  if (!nextCommand) return `Marked decision ${caseId} as manually rolled back: ${command ?? summary}\n`;
  return `Compensation requires manual execution (${reason}):\n  Summary: ${summary}${command ? `\n  Command: ${command}` : ""}\nAfter completing, run: ${nextCommand}\n`;
}
