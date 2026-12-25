import { existsSync } from "node:fs";
import { join } from "node:path";
import { collectRangeChangedFiles, getMergeBase, hasLocalChanges, readDirtyFileStats, resolveDefaultBranchAndTarget } from "../../adapters/git/index.js";
import type { WorktreeDiffSummaryView } from "../../kernel/pipeline/types.js";
import type { ChangedFileStat } from "../../kernel/policy.js";

/** The size of the change in a worktree: its local edits, or else its commits since the default branch. Null when Git cannot tell. */
export function readWorktreeDiff(worktreePath: string): WorktreeDiffSummaryView | null {
  if (!existsSync(join(worktreePath, ".git"))) return null;
  try {
    if (hasLocalChanges(worktreePath)) return sumChanges(worktreePath, "working", readDirtyFileStats(worktreePath));
    const { defaultBranch, targetRef, fallback } = resolveDefaultBranchAndTarget(worktreePath);
    if (fallback) return null;
    // The full name, because a tag can have the same short name as the branch.
    const base = getMergeBase(worktreePath, targetRef === defaultBranch ? `refs/heads/${defaultBranch}` : `refs/remotes/${targetRef}`), files = collectRangeChangedFiles(worktreePath, base, "HEAD");
    return sumChanges(worktreePath, files.length > 0 ? "branch" : "clean", files);
  } catch { return null; }
}

export const sumChanges = (worktreePath: string, scope: WorktreeDiffSummaryView["scope"], files: readonly ChangedFileStat[]): WorktreeDiffSummaryView =>
  ({ worktreePath, scope, files: files.length, added: files.reduce((n, f) => n + f.added, 0), deleted: files.reduce((n, f) => n + f.deleted, 0) });
