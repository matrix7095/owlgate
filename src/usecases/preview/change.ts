import { collectDirtyFileStats, collectDirtySurvivingPaths, collectRangeChangedFiles, collectRangeSurvivingPaths, getMergeBase, hasLocalChanges, resolveDefaultBranchAndTarget } from "../../adapters/git/index.js";
import type { ChangedFileStat } from "../../kernel/policy.js";

/** The change that a preview is about: paths that the caller names, local edits, or else the commits since the default branch. */
export type PreviewSource =
  | { readonly kind: "paths" } | { readonly kind: "working" } | { readonly kind: "unknown" }
  /** `isGuess` is set when no default branch was found, so that the base proves nothing. */
  | { readonly kind: "branch"; readonly baseSha: string; readonly isGuess: boolean };
export interface PreviewedChange { readonly source: PreviewSource; readonly files: readonly ChangedFileStat[]; readonly survivingPaths: readonly string[] }

export function readPreviewedChange(repoRoot: string, paths?: readonly string[]): PreviewedChange {
  if (paths) return { source: { kind: "paths" }, files: paths.map((path) => ({ path, added: 1, deleted: 0 })), survivingPaths: paths };
  if (hasLocalChanges(repoRoot)) return { source: { kind: "working" }, files: collectDirtyFileStats(repoRoot), survivingPaths: collectDirtySurvivingPaths(repoRoot) };
  const base = findBase(repoRoot);
  if (!base) return { source: { kind: "unknown" }, files: [], survivingPaths: [] };
  return { source: { kind: "branch", ...base }, files: orNone(() => collectRangeChangedFiles(repoRoot, base.baseSha, "HEAD")), survivingPaths: orNone(() => collectRangeSurvivingPaths(repoRoot, base.baseSha, "HEAD")) };
}

function findBase(repoRoot: string): { readonly baseSha: string; readonly isGuess: boolean } | null {
  try {
    const { targetRef, fallback } = resolveDefaultBranchAndTarget(repoRoot);
    return { baseSha: getMergeBase(repoRoot, targetRef, "HEAD"), isGuess: Boolean(fallback) };
  } catch { return null; }
}
const orNone = <T>(read: () => readonly T[]): readonly T[] => { try { return read(); } catch { return []; } };
