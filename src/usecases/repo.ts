import { normalizeWorktreePath } from "../adapters/fs/path.js";
import { parseRepoSlugFromUrl, resolveCurrentBranch, resolveOriginUrl, resolvePrimaryRepoName, resolveRepoRoot } from "../adapters/git/index.js";

/** The checkout that a command works on. */
export interface RepoContext { readonly repoRoot: string; readonly worktreePath: string; readonly repo: string; readonly branch: string }
type NotARepo = { readonly ok: false; readonly message: string };

export const repoSlugOf = (repoRoot: string): string => parseRepoSlugFromUrl(resolveOriginUrl(repoRoot), resolvePrimaryRepoName(repoRoot));
export const describeRepo = (repoRoot: string, branch?: string): RepoContext => ({
  repoRoot, worktreePath: normalizeWorktreePath(repoRoot), branch: branch ?? resolveCurrentBranch(repoRoot), repo: repoSlugOf(repoRoot),
});

export const resolveRepoContext = (dir: string): RepoContext => describeRepo(resolveRepoRoot(dir));
export const notAGitRepoMessage = (dir: string): string => `Not a Git repository (or any parent directory): "${dir}". Run inside a Git checkout or pass \`--repo-root <dir>\`.`;

export function tryResolveRepoRoot(dir: string): { readonly ok: true; readonly repoRoot: string } | NotARepo {
  try { return { ok: true, repoRoot: resolveRepoRoot(dir) }; }
  catch { return { ok: false, message: notAGitRepoMessage(dir) }; }
}

export function tryResolveRepoContext(dir: string): ({ readonly ok: true } & RepoContext) | NotARepo {
  const root = tryResolveRepoRoot(dir);
  return root.ok ? { ok: true, ...describeRepo(root.repoRoot) } : root;
}
