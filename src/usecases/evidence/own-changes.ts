import { isCommitAncestor, readRawDiff, runMergeTreeWriteTree, runPinnedDiff, tryGetCommitMergeBase, type MergeTreeWriteResult } from "../../adapters/git/index.js";
import { isGeneratedArtifactPath } from "../../kernel/policy.js";
import type { GlobMatcher } from "../../kernel/risk.js";

/** A branch as it was reviewed, and as it is now. The base may have moved in between. */
export interface ReviewedRange { readonly oldBase: string; readonly oldHead: string; readonly newBase: string; readonly newHead: string }
interface ChangedFrom { readonly from: string; readonly paths: readonly string[] }
export interface OwnChanges { readonly mode: "same_base" | "merge_tree_delta"; readonly conflicted: ChangedFrom; readonly clean: ChangedFrom }

const unique = (paths: readonly string[]): readonly string[] => [...new Set(paths)];

/** The reviewed commit merged with the new base, as Git would do it. Undefined unless the branch only went on from the reviewed commit and took in that base. */
export function mergeReviewedWithBase(repoRoot: string, r: ReviewedRange, options?: { readonly conflictStyle: "diff3" }): MergeTreeWriteResult | undefined {
  const wentOn = isCommitAncestor(repoRoot, r.oldHead, r.newHead) && isCommitAncestor(repoRoot, r.newBase, r.newHead);
  return wentOn && tryGetCommitMergeBase(repoRoot, r.oldHead, r.newBase) === r.oldBase ? runMergeTreeWriteTree(repoRoot, r.oldHead, r.newBase, options) : undefined;
}

/**
 * What the branch itself changed since its review, without what the new base brought. A file whose merge had a conflict is compared with
 * the new base as a whole, because nobody has reviewed how it was resolved. Null when Git cannot tell the two apart.
 */
export function findOwnChanges(repoRoot: string, r: ReviewedRange, isIgnored: (path: string) => boolean, merged?: MergeTreeWriteResult): OwnChanges | null {
  const pathsSince = (from: string) => unique(readRawDiff(repoRoot, from, r.newHead).map((row) => row.path).filter((path) => !isIgnored(path)));
  if (r.oldBase === r.newBase) return { mode: "same_base", conflicted: { from: r.newBase, paths: [] }, clean: { from: r.oldHead, paths: pathsSince(r.oldHead) } };
  const tree = merged ?? mergeReviewedWithBase(repoRoot, r);
  if (!tree?.ok) return null;
  const conflicted = unique(tree.conflictedPaths.filter((path) => !isIgnored(path))), known = new Set(conflicted);
  return {
    mode: "merge_tree_delta", conflicted: { from: r.newBase, paths: conflicted },
    clean: { from: tree.treeOid, paths: pathsSince(tree.treeOid).filter((path) => !known.has(path)) },
  };
}

export interface IncrementalDeltaResult { readonly ok: boolean; readonly mode: OwnChanges["mode"] | "fallback_full_diff"; readonly nonGeneratedFiles: readonly string[]; readonly diff: string }

/** The diff for a reviewer who has already seen `oldHeadSha`. */
export function computeIncrementalDeltaSinceReviewed(
  repoRoot: string, oldBaseSha: string, oldHeadSha: string, newBaseSha: string, newHeadSha: string, extraGeneratedPaths?: readonly string[], glob?: GlobMatcher,
): IncrementalDeltaResult {
  try {
    const own = findOwnChanges(repoRoot, { oldBase: oldBaseSha, oldHead: oldHeadSha, newBase: newBaseSha, newHead: newHeadSha }, (path) => isGeneratedArtifactPath(path, extraGeneratedPaths, glob));
    if (own) {
      const parts = [own.clean, own.conflicted].filter((c) => c.paths.length > 0).map((c) => runPinnedDiff(repoRoot, c.from, newHeadSha, c.paths));
      return { ok: true, mode: own.mode, nonGeneratedFiles: [...own.conflicted.paths, ...own.clean.paths], diff: parts.filter((part) => part.trim()).join("\n") };
    }
  } catch {}
  return { ok: false, mode: "fallback_full_diff", nonGeneratedFiles: [], diff: "" };
}
