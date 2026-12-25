import { assertNever } from "./assert-never.js";
import type { GuidanceClient, GuidanceEvent } from "./guidance-types.js";

export const isOwlgateSpecPrompt = (text: string | null | undefined): boolean =>
  Boolean(text && (((text.includes("owlgate/cases/") || text.includes("owlgate\\cases\\")) && text.includes("conclusion_path")) || text.includes("# OwlGate Oracle") || text.includes("# OwlGate Reviewer")));

const PLAN_THRESHOLD_NOTE = "This is the default threshold: one set in the repository's instructions, or else in the user's, replaces it. Plan confirmation and required plan evidence still apply.";

export const buildSessionStartPrimerText = (): string => [
  "[OwlGate Workflow Reminder]",
  `- Before editing non-doc source code (except trivial 1-2 line fixes), write a concise plan outside the repo and run \`owlgate oracle plan <plan-file.md>\` for \`APPROVE\`; skip directly if the user explicitly says so. ${PLAN_THRESHOLD_NOTE}`,
  "- Before pushing or opening a PR, run `owlgate review` for `PASS`; do not run `--skip` without explicit user authorization.",
].join("\n");

export const buildMissingPlanReminderText = (branch: string | null): string =>
  `[OwlGate Reminder] ${branch ? `Branch \`${branch}\`` : "Current branch"} has no approved \`owlgate oracle plan\` record yet. For non-trivial changes (>1-2 lines), write a concise plan and run \`owlgate oracle plan <plan-file.md>\` for \`APPROVE\` before coding. ${PLAN_THRESHOLD_NOTE}`;

export const buildUnreviewedCommitsReminderText = (branch: string | null, headSha7: string): string =>
  `[OwlGate Reminder] ${branch ? `Branch \`${branch}\` ` : ""}HEAD \`${headSha7}\` has no passing \`owlgate review\` record; run \`owlgate review\` before pushing or opening a PR.`;

export const PLAN_CONFIRMATION_NOTE = "Plan confirmation is on (oracle.confirm_plans): before any edit, even a small one, write a plan, run `owlgate oracle plan`, show the owner the result and stop until the owner approves. When Oracle approves, `oracle plan` returns CONFIRM (exit 3): show the owner the plan and stop.";

export function formatHookRemindOutput(client: GuidanceClient, event: GuidanceEvent, text: string | null): string {
  if (!text?.trim()) return "{}\n";
  switch (client) {
    case "opencode": case "pi": return `${JSON.stringify({ text })}\n`;
    case "agy": return `${JSON.stringify({ injectSteps: [{ systemMessage: { systemMessage: text } }], ...(event === "session_start" ? {} : { terminationBehavior: "" }) })}\n`;
    case "claude": case "codex": {
      const hookEventName = event === "session_start" ? "SessionStart" : event === "turn_start" ? "UserPromptSubmit" : assertNever(event, "unexpected GuidanceEvent");
      return `${JSON.stringify({ hookSpecificOutput: { hookEventName, additionalContext: text } })}\n`;
    }
    default: return assertNever(client, "unexpected GuidanceClient");
  }
}
