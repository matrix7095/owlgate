import { assertNever } from "./assert-never.js";
import type { GuidanceClient, GuidanceEvent } from "./guidance-types.js";

export const isOwlgateSpecPrompt = (text: string | null | undefined): boolean =>
  Boolean(text && (((text.includes("owlgate/cases/") || text.includes("owlgate\\cases\\")) && text.includes("conclusion_path")) || text.includes("# OwlGate Oracle") || text.includes("# OwlGate Reviewer")));

const PLAN_DEFAULT = "Before code edits except trivial 1-2 line fixes, get APPROVE via `owlgate oracle plan <file>` (file outside repo). Threshold priority: repo > user > default. Explicit user waivers preserve required confirmation or evidence.";
const REVIEW_DEFAULT = "Before push or PR, get PASS via `owlgate review`. Only explicit user authorization permits `--skip`.";

export function startupRules(covered: string | null, confirmPlans: boolean): string[] {
  const rules = [];
  if (!confirmPlans && covered !== "plan" && covered !== "both") rules.push(PLAN_DEFAULT);
  if (covered !== "review" && covered !== "both") rules.push(REVIEW_DEFAULT);
  return rules;
}

export const buildMissingPlanReminderText = (branch: string | null): string =>
  `[OwlGate Reminder] ${branch ? `Branch \`${branch}\`` : "Current branch"} has no approved \`owlgate oracle plan\` record. Check the applicable plan requirements.`;

export const buildUnreviewedCommitsReminderText = (branch: string | null, headSha7: string): string =>
  `[OwlGate Reminder] ${branch ? `Branch \`${branch}\` ` : ""}HEAD \`${headSha7}\` has no passing \`owlgate review\` record.`;

export const PLAN_CONFIRMATION_NOTE = "Plan confirmation is on (oracle.confirm_plans): before any edit, even a small one, run `owlgate oracle plan` with a plan file outside the repo. When Oracle approves, `oracle plan` returns CONFIRM (exit 3). Show the owner the plan and result and wait for explicit approval.";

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
