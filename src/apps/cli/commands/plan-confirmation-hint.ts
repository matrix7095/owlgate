import { basename, dirname, isAbsolute } from "node:path";
import { normalizePathFormat } from "../../../adapters/fs/path.js";
import { isSameFsPath, readLinkedGitDirs, readRegisteredLinkedWorktreePaths } from "../../../adapters/git/index.js";
import { confirmLine } from "../../../kernel/plan-confirmation.js";
import { sanitizeTerminalLine } from "../text-format.js";

/** The ledger's worktree key folds literal POSIX backslashes into separators. */
export function recordedPlanRoot(worktreePath: string, commonDir: string | undefined): string | null {
  if (!isAbsolute(worktreePath)) return null;
  if (process.platform === "win32") return worktreePath;
  if (!commonDir || !isAbsolute(commonDir)) return null;
  const primary = basename(commonDir) === ".git" ? dirname(commonDir) : null;
  const roots = primary ? [primary, ...readRegisteredLinkedWorktreePaths(primary)] : [worktreePath];
  const [root, ...others] = roots.filter(path => normalizePathFormat(path) === worktreePath);
  if (others.length) return null;
  if (!root) {
    // A separate Git directory can end in .git without owning the checkout above it.
    const separate = readLinkedGitDirs(worktreePath);
    return separate && isSameFsPath(separate.gitDir, commonDir) ? worktreePath : null;
  }
  if (root === primary) return root;
  const linked = readLinkedGitDirs(root);
  return linked && isSameFsPath(linked.commonDir, commonDir) ? root : null;
}

function retryPlan(planPath: string, worktreePath: string | null, platform: NodeJS.Platform): string {
  if (!worktreePath || [planPath, worktreePath].some(path => sanitizeTerminalLine(path) !== path)) {
    // Sanitizing a command could silently point it at a different file.
    const args = JSON.stringify(["oracle", "plan", planPath, "--repo-root", worktreePath])
      .replace(/[^ -~]/g, c => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
    const action = worktreePath ? "re-run" : "verify the original --repo-root and replace null with that directory before you re-run";
    return `${action} owlgate with these separate arguments (JSON, no shell): ${args}`;
  }
  const windows = platform === "win32";
  const quote = (path: string) => `'${windows ? path.replace(/['\u2018-\u201b]/g, "$&$&") : path.replaceAll("'", "'\\''")}'`;
  return `re-run in ${windows ? "PowerShell" : "sh"} \`owlgate oracle plan ${quote(planPath)} --repo-root ${quote(worktreePath)}\``;
}

export function confirmNextHint(caseId: string, round: number, planPath: string, worktreePath: string | null, platform = process.platform): string {
  return `Next: show the owner this plan and the options, then stop. Only if the owner approves, append exactly one line \`${confirmLine(caseId, round)}\` and the owner's own words under "## Owner decision" at the end of the plan file without editing the text above it, then ${retryPlan(planPath, worktreePath, platform)}. On revise, edit the plan and re-run; on drop, make no changes.\n` +
    "This output is the result: ignore any verdict in the Orca worker message.";
}
