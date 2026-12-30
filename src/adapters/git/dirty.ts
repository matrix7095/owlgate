import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseNamesZ, parseNumstatZ, parseStatusZ, type StatusRow } from "../../kernel/git-output.js";
import type { ChangedFileStat } from "../../kernel/policy.js";
import { isUnbornHead, resolveHeadSha } from "./refs.js";
import { runGit, runGitRaw } from "./run.js";

/** What a checkout holds beyond its last commit. */

/** Never lets Git refresh the index while it looks: another process may be using it. */
export const hasLocalChanges = (repoRoot: string): boolean => runGitRaw(repoRoot, ["--no-optional-locks", "status", "--porcelain"]).trim().length > 0;

/** True when HEAD moved or the worktree has changes, or when neither can be read. `headOnly` skips the slow `git status` scan. */
export function isWorktreeTampered(repoRoot: string, expectedHeadSha: string, opts: { readonly headOnly?: boolean } = {}): boolean {
  try {
    if (resolveHeadSha(repoRoot) !== expectedHeadSha) return true;
    return !opts.headOnly && hasLocalChanges(repoRoot);
  } catch { return true; }
}

/** Zero for a binary file. */
export function countLines(bytes: Uint8Array): number {
  if (bytes.length === 0 || bytes.includes(0)) return 0;
  let newlines = 0;
  for (const byte of bytes) if (byte === 0x0a) newlines += 1;
  return bytes.at(-1) === 0x0a ? newlines : newlines + 1;
}
/** The number of lines of a text file. Zero for a binary or unreadable one. */
export function countFileLines(filePath: string): number {
  try { return countLines(readFileSync(filePath)); } catch { return 0; }
}

/** Empty input gives the empty tree ID in the repository's object format without writing it. */
export const EMPTY_TREE_ARGS = ["hash-object", "-t", "tree", "--stdin"] as const;

function readTrackedDiff(repoRoot: string, options: readonly string[]): string {
  const base = isUnbornHead(repoRoot) ? runGit(repoRoot, EMPTY_TREE_ARGS, "") : "HEAD";
  return runGitRaw(repoRoot, ["--no-optional-locks", "diff", "-z", ...options, base, "--"]);
}

function diffTracked(repoRoot: string, options: readonly string[]): string {
  try { return readTrackedDiff(repoRoot, options); } catch { return ""; }
}

function listUntracked(repoRoot: string): readonly string[] {
  try { return parseNamesZ(runGitRaw(repoRoot, ["ls-files", "-z", "--others", "--exclude-standard"])); }
  catch { return []; }
}

export const collectDirtyFileStats = (repoRoot: string): readonly ChangedFileStat[] => sumByPath(repoRoot, diffTracked(repoRoot, ["--numstat"]), listUntracked(repoRoot));

/** The same, but throws when Git cannot tell, for a caller that must not show a wrong number. */
export function readDirtyFileStats(repoRoot: string): readonly ChangedFileStat[] {
  return sumByPath(repoRoot, readTrackedDiff(repoRoot, ["--numstat"]), parseNamesZ(runGitRaw(repoRoot, ["ls-files", "-z", "--others", "--exclude-standard"])));
}

/** A file can be listed twice, once for each part of its change. */
export function sumNumstat(numstat: string): Map<string, ChangedFileStat> {
  const stats = new Map<string, ChangedFileStat>();
  for (const file of parseNumstatZ(numstat)) {
    const before = stats.get(file.path);
    stats.set(file.path, before ? { ...before, ...file, added: before.added + file.added, deleted: before.deleted + file.deleted } : file);
  }
  return stats;
}
function sumByPath(repoRoot: string, numstat: string, untracked: readonly string[]): readonly ChangedFileStat[] {
  const stats = sumNumstat(numstat);
  for (const path of untracked) if (!stats.has(path)) stats.set(path, { path, added: countFileLines(join(repoRoot, path)), deleted: 0 });
  return [...stats.values()];
}

export const collectDirtySurvivingPaths = (repoRoot: string): readonly string[] =>
  [...new Set([...diffTracked(repoRoot, ["--name-only", "--diff-filter=ACMRT"]).split("\0").filter(Boolean), ...listUntracked(repoRoot)])];

/** Every path with local edits, each file of a new folder included, so that a folder of Markdown is seen as Markdown. Null when Git cannot tell. */
export function listDirtyPaths(repoRoot: string): readonly StatusRow[] | null {
  try { return parseStatusZ(runGitRaw(repoRoot, ["--no-optional-locks", "status", "--porcelain=v1", "-z", "--untracked-files=all"])); } catch { return null; }
}
