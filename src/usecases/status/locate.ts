import { canonicalProjectPathKey } from "../../adapters/fs/project-path.js";
import { parseRepoSlugFromUrl, readRegisteredLinkedWorktreePaths, remoteIdentity, resolveEffectivePrimaryRoot, resolveOriginUrl, resolvePrimaryRepoName, resolveRepoRoot } from "../../adapters/git/index.js";
import { isVerifiedRepoSlug, type ReportProjectScope } from "./same-project.js";

/** What has to be known about a folder to find the cases of its project. Tests replace it to stand for another system. */
export interface ProjectGit {
  readonly resolveRepoRoot: (dir: string) => string; readonly resolveOriginUrl: (repoRoot: string) => string | null; readonly resolvePrimaryRepoName: (repoRoot: string) => string;
  readonly resolveEffectivePrimaryRoot: (checkoutPath: string) => string | null; readonly readRegisteredLinkedWorktreePaths: (primaryRoot: string) => readonly string[];
}
export const REAL_GIT: ProjectGit = { resolveRepoRoot, resolveOriginUrl, resolvePrimaryRepoName, resolveEffectivePrimaryRoot, readRegisteredLinkedWorktreePaths };
export interface LocatedProject { readonly repoRoot: string; readonly repo: string; readonly localRepo: string; readonly verifiedOrigin: boolean; readonly origin: string | null }

/** Throws outside a repository. */
export function locateProject(dir: string, git: ProjectGit = REAL_GIT): LocatedProject {
  const repoRoot = git.resolveRepoRoot(dir), origin = git.resolveOriginUrl(repoRoot), name = git.resolvePrimaryRepoName(repoRoot), repo = parseRepoSlugFromUrl(origin, name);
  return { repoRoot, repo, localRepo: parseRepoSlugFromUrl(null, name), verifiedOrigin: Boolean(origin && isVerifiedRepoSlug(repo)), origin: remoteIdentity(origin) };
}

export function projectScope({ repoRoot, repo, verifiedOrigin, origin }: LocatedProject, primaryRoot: string, git: ProjectGit = REAL_GIT): ReportProjectScope {
  const registeredWorktreeKeys = new Set(git.readRegisteredLinkedWorktreePaths(primaryRoot).map(canonicalProjectPathKey).filter(Boolean));
  return { repo, verifiedOrigin, origin, repoRoot: canonicalProjectPathKey(repoRoot), primaryRoot: canonicalProjectPathKey(primaryRoot), registeredWorktreeKeys };
}
