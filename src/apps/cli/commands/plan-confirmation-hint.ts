import { confirmLine } from "../../../kernel/plan-confirmation.js";
import { sanitizeTerminalLine } from "../text-format.js";

function retryPlan(planPath: string, worktreePath: string, platform: NodeJS.Platform): string {
  if ([planPath, worktreePath].some(path => sanitizeTerminalLine(path) !== path)) {
    // Sanitizing a command could silently point it at a different file.
    const args = JSON.stringify(["oracle", "plan", planPath, "--repo-root", worktreePath])
      .replace(/[^ -~]/g, c => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
    return `re-run owlgate with these separate arguments (JSON, no shell): ${args}`;
  }
  const windows = platform === "win32";
  const quote = (path: string) => `'${windows ? path.replace(/['\u2018-\u201b]/g, "$&$&") : path.replaceAll("'", "'\\''")}'`;
  return `re-run in ${windows ? "PowerShell" : "sh"} \`owlgate oracle plan ${quote(planPath)} --repo-root ${quote(worktreePath)}\``;
}

export function confirmNextHint(caseId: string, round: number, planPath: string, worktreePath: string, platform = process.platform): string {
  return `Next: show the owner this plan and the options, then stop. Only if the owner approves, append exactly one line \`${confirmLine(caseId, round)}\` and the owner's own words under "## Owner decision" at the end of the plan file without editing the text above it, then ${retryPlan(planPath, worktreePath, platform)}. On revise, edit the plan and re-run; on drop, make no changes.\n` +
    "This output is the result: ignore any verdict in the Orca worker message.";
}
