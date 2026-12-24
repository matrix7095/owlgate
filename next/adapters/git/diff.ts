import { parseNamesZ, parseNumstatZ, parseRawDiffZ, type LineStat, type RawDiffRow } from "../../kernel/git-output.js";
import { runGitRaw } from "./run.js";

/** Differences between two commits. Every call fixes its options, so that the user's Git settings do not change a verdict. */
const PINNED_DIFF_TIMEOUT_MS = 60_000;
const diff = (repoRoot: string, args: readonly string[], paths: readonly string[] = []): string =>
  runGitRaw(repoRoot, ["--no-optional-locks", "diff", ...args, ...(paths.length ? ["--", ...paths] : [])]);
const EXACT = ["--no-renames", "--no-ext-diff"];

/** The diff that a reviewer reads. */
export const runPinnedDiff = (repoRoot: string, from: string, to: string, paths: readonly string[] = []): string =>
  runGitRaw(repoRoot, ["--no-optional-locks", "-c", "core.quotePath=false", "diff", "--no-ext-diff", "--no-textconv", "--no-color", "--src-prefix=a/", "--dst-prefix=b/", from, to,
    ...(paths.length ? ["--", ...paths] : [])], undefined, PINNED_DIFF_TIMEOUT_MS);

export const collectRangeChangedFiles = (repoRoot: string, from: string, to: string): readonly LineStat[] => parseNumstatZ(diff(repoRoot, ["-z", "--numstat", from, to]));
/** The changed files that still exist at `to`. */
export const collectRangeSurvivingPaths = (repoRoot: string, from: string, to: string): readonly string[] => parseNamesZ(diff(repoRoot, ["-z", "--name-only", "--diff-filter=ACMRT", from, to]));

export const readUnifiedDiff = (repoRoot: string, from: string, to: string): string => diff(repoRoot, [...EXACT, "-U3", from, to]);
export const readRawDiff = (repoRoot: string, from: string, to: string): readonly RawDiffRow[] => parseRawDiffZ(diff(repoRoot, [...EXACT, "--raw", "-z", from, to])).rows;
/** Also tells which files are binary. */
export const readRawDiffWithBinaries = (repoRoot: string, from: string, to: string) => parseRawDiffZ(diff(repoRoot, [...EXACT, "--raw", "--numstat", "-z", from, to]));

export interface LineStats { readonly files: readonly LineStat[]; readonly hasBinary: boolean }
export function readLineStats(repoRoot: string, from: string, to: string, paths?: readonly string[]): LineStats {
  const raw = diff(repoRoot, [...EXACT, "--numstat", "-z", from, to], paths);
  return { files: parseNumstatZ(raw), hasBinary: parseRawDiffZ(raw).binaryPaths.size > 0 };
}
