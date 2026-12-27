import { assertNever } from "./assert-never.js";
import type { GuidanceClient, GuidanceEvent } from "./guidance-types.js";

export const isOwlgateSpecPrompt = (text: string | null | undefined): boolean =>
  Boolean(text && (((text.includes("owlgate/cases/") || text.includes("owlgate\\cases\\")) && text.includes("conclusion_path")) || text.includes("# OwlGate Oracle") || text.includes("# OwlGate Reviewer")));

export const buildMissingPlanReminderText = (branch: string | null): string =>
  `[OwlGate Reminder] ${branch ? `Branch \`${branch}\`` : "Current branch"} has no approved \`owlgate oracle plan\` record. Check the applicable plan requirements.`;

export const buildUnreviewedCommitsReminderText = (branch: string | null, headSha7: string): string =>
  `[OwlGate Reminder] ${branch ? `Branch \`${branch}\` ` : ""}HEAD \`${headSha7}\` has no passing \`owlgate review\` record.`;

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
