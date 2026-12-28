import { getMergeBase, resolveCurrentBranch, resolveDefaultBranchAndTarget, tryRunGit } from "../../adapters/git/index.js";
import { readRefs } from "../../adapters/git/run.js";

export interface ResolvedReviewBase { readonly baseSha: string | null; readonly usedRollingParentFallback: boolean }

const use = (baseSha: string | null): ResolvedReviewBase => ({ baseSha, usedRollingParentFallback: false });

/** The commit that a review of `headSha` compares with. */
export function resolveReviewBaseDetails(repoRoot: string, headSha: string, explicitBase?: string, knownBranch?: string): ResolvedReviewBase {
  return resolveBase(repoRoot, headSha, explicitBase, knownBranch, "review");
}

/** Oracle reads rules from the parent even when it cannot prove a complete review range. */
export function resolveOracleRulesRef(repoRoot: string, headSha: string, branch?: string): string | null {
  return resolveBase(repoRoot, headSha, undefined, branch, "oracle").baseSha;
}

function resolveBase(repoRoot: string, headSha: string, explicitBase: string | undefined, knownBranch: string | undefined, purpose: "review" | "oracle"): ResolvedReviewBase {
  const mergeBase = (ref: string): string | null => { try { return getMergeBase(repoRoot, ref, headSha); } catch { return null; } };
  if (explicitBase) return use(mergeBase(explicitBase));
  const branch = knownBranch || resolveCurrentBranch(repoRoot), { defaultBranch, targetRef, fallback } = resolveDefaultBranchAndTarget(repoRoot, branch);
  const isOnTarget = targetRef === branch;
  const compareRef = !isOnTarget ? targetRef : branch === defaultBranch && !fallback ? `refs/remotes/origin/${defaultBranch}` : null;
  const base = compareRef && mergeBase(compareRef);
  if (purpose === "review" && (fallback || !base)) {
    const remotes = tryRunGit(repoRoot, ["remote"]);
    if (remotes === null) return use(null);
    if (remotes) {
      // A feature's own tracking branch proves nothing about the intended default.
      if (remotes.includes("\n") || remotes === "origin") return use(null);
      const prefix = `refs/remotes/${remotes}/`;
      const target = remoteDefault(repoRoot, prefix);
      if (!target?.startsWith(prefix)) return use(null);
      const remoteBase = mergeBase(target);
      if (remoteBase !== headSha || target !== prefix + branch) return use(remoteBase);
    }
  } else {
    if (base && base !== headSha) return use(base);
    if (!isOnTarget && targetRef !== defaultBranch) return use(base);
  }
  const parent = tryRunGit(repoRoot, ["rev-parse", "--verify", "-q", `${headSha}~1`]);
  return parent ? { baseSha: parent, usedRollingParentFallback: true } : use(null);
}

function remoteDefault(repoRoot: string, prefix: string): string | null {
  const names = [prefix + "main", prefix + "master"];
  const refs = readRefs(repoRoot, [prefix + "HEAD", ...names]);
  const head = refs?.get(prefix + "HEAD");
  if (head) return head.target;
  const candidates = names.filter(name => refs?.get(name)?.target === "");
  return candidates.length === 1 ? candidates[0]! : null;
}
