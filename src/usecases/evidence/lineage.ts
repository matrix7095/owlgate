import { isCommitAncestor, localBranchExists } from "../../adapters/git/index.js";
import type { SqliteV1Store } from "../../adapters/sqlite/store.js";
import type { CaseRecord } from "../../ports/store.js";

/** True when the case belongs to this worktree under an earlier branch name: that branch is gone, and its reviewed commit is in this history. */
export const isRenamedWorktreeLineage = (repoRoot: string, c: Pick<CaseRecord, "branch" | "lastReviewedSha">, headSha: string | null): boolean =>
  Boolean(headSha && c.branch && c.branch !== "HEAD" && c.lastReviewedSha && !localBranchExists(repoRoot, c.branch) && isCommitAncestor(repoRoot, c.lastReviewedSha, headSha));

/** A run that failed before it judged anything says nothing about the branch. */
const saysSomething = (c: CaseRecord): boolean => c.status !== "error" || Boolean(c.lastReviewedSha);

export function findEffectiveLatestReviewCase(
  store: SqliteV1Store, repoRoot: string, q: { readonly repo: string; readonly branch: string; readonly worktreePath?: string; readonly headSha: string },
): CaseRecord | null {
  const latest = (where: { readonly branch: string } | { readonly worktreePath: string }) =>
    store.listCases({ role: "reviewer", kind: "review", repo: q.repo, ...where, limit: 10 }).find(saysSomething);
  const own = latest({ branch: q.branch });
  if (own || !q.worktreePath) return own ?? null;
  const here = latest({ worktreePath: q.worktreePath });
  return here && isRenamedWorktreeLineage(repoRoot, here, q.headSha) ? here : null;
}
