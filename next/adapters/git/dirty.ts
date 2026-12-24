import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseNumstatZ } from "../../kernel/git-output.js";
import type { ChangedFileStat } from "../../kernel/policy.js";
import { resolveHeadSha } from "./refs.js";
import { runGitRaw } from "./run.js";

/** What a checkout holds beyond its last commit. */

/** True when HEAD moved or the worktree has changes, or when neither can be read. `headOnly` skips the slow `git status` scan. */
export function isWorktreeTampered(repoRoot: string, expectedHeadSha: string, opts: { readonly headOnly?: boolean } = {}): boolean {
  try {
    if (resolveHeadSha(repoRoot) !== expectedHeadSha) return true;
    return !opts.headOnly && runGitRaw(repoRoot, ["--no-optional-locks", "status", "--porcelain"]).trim().length > 0;
  } catch { return true; }
}

/** The number of lines of a text file. Zero for a binary or unreadable one. */
export function countFileLines(filePath: string): number {
  try {
    const bytes = readFileSync(filePath);
    if (bytes.length === 0 || bytes.includes(0)) return 0;
    let newlines = 0;
    for (const byte of bytes) if (byte === 0x0a) newlines += 1;
    return bytes.at(-1) === 0x0a ? newlines : newlines + 1;
  } catch { return 0; }
}

/** A new repository has no HEAD to compare with, so its index is compared with nothing. */
function diffTracked(repoRoot: string, options: readonly string[]): string {
  for (const against of ["HEAD", "--cached"]) try { return runGitRaw(repoRoot, ["diff", "-z", ...options, against]); } catch {}
  return "";
}

function listUntracked(repoRoot: string): readonly string[] {
  try { return runGitRaw(repoRoot, ["ls-files", "-z", "--others", "--exclude-standard"]).split("\0").filter(Boolean); }
  catch { return []; }
}

export function collectDirtyFileStats(repoRoot: string): readonly ChangedFileStat[] {
  const stats = new Map<string, ChangedFileStat>();
  for (const { path, added, deleted } of parseNumstatZ(diffTracked(repoRoot, ["--numstat"]))) {
    const before = stats.get(path);
    stats.set(path, { path, added: (before?.added ?? 0) + added, deleted: (before?.deleted ?? 0) + deleted });
  }
  for (const path of listUntracked(repoRoot)) {
    if (!stats.has(path)) stats.set(path, { path, added: countFileLines(join(repoRoot, path)), deleted: 0 });
  }
  return [...stats.values()];
}

export const collectDirtySurvivingPaths = (repoRoot: string): readonly string[] =>
  [...new Set([...diffTracked(repoRoot, ["--name-only", "--diff-filter=ACMRT"]).split("\0").filter(Boolean), ...listUntracked(repoRoot)])];
