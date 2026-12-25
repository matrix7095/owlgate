import { getMergeBase, resolveCurrentBranch, resolveDefaultBranchAndTarget, runGit } from "../../adapters/git/index.js";

/** `usedRollingParentFallback` is set when only the last commit can be compared, because no other base is known. */
export interface ResolvedReviewBase { readonly baseSha: string | null; readonly usedRollingParentFallback: boolean }

/** The commit that a review of `headSha` compares with. */
export function resolveReviewBaseDetails(repoRoot: string, headSha: string, explicitBase?: string, knownBranch?: string): ResolvedReviewBase {
  const mergeBase = (ref: string): string | null => { try { return getMergeBase(repoRoot, ref, headSha); } catch { return null; } };
  const use = (baseSha: string | null): ResolvedReviewBase => ({ baseSha, usedRollingParentFallback: false });
  if (explicitBase) return use(mergeBase(explicitBase));
  const branch = knownBranch || resolveCurrentBranch(repoRoot), { defaultBranch, targetRef, fallback } = resolveDefaultBranchAndTarget(repoRoot, branch);
  const isOnTarget = targetRef === branch;
  // On the default branch, every commit the remote does not have yet belongs to the review.
  const compareRef = !isOnTarget ? targetRef : branch === defaultBranch && !fallback ? `refs/remotes/origin/${defaultBranch}` : null;
  const base = compareRef && mergeBase(compareRef);
  if (base && base !== headSha) return use(base);
  if (!isOnTarget && targetRef !== defaultBranch) return use(mergeBase(targetRef));
  try { return { baseSha: runGit(repoRoot, ["rev-parse", "--verify", "-q", `${headSha}~1`]), usedRollingParentFallback: true }; }
  catch { return use(null); }
}
