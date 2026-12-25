import { existsSync, realpathSync } from "node:fs";
import { resolveEffectiveRepoPolicyPath } from "../../../../adapters/fs/policy.js";
import { BoundedMap } from "../../../../adapters/fs/stat-cache.js";
import { readRegisteredLinkedWorktreePaths, resolveRepoRoot } from "../../../../adapters/git/index.js";
import { repoSlugOf } from "../../../../usecases/repo.js";
import type { CaseEntry } from "../../../../usecases/status/rows.js";
import { rootOrSelf } from "../../policy/scoped.js";
import { HiddenPaths } from "../hidden-paths.js";
import { reconcileActiveRepoIntoProjects } from "../projects.js";
import type { RepoOptionView } from "../types.js";
import type { LocalSnapshotRequest } from "./snapshot.js";
import { diskPathKey, isNoRepoRoot, type LocalProjects } from "./workspaces.js";

/** Which repository the panel shows, and the list to choose another one from. */
type PrimaryOf = (path: string) => string | null;
interface Settled { readonly repos: readonly RepoOptionView[]; readonly hiddenPaths: readonly string[] }

export function chooseProjects({ repoRoot: asked, activeWorkspaceRepo, repos }: Pick<LocalSnapshotRequest, "repoRoot" | "activeWorkspaceRepo" | "repos">, projects: LocalProjects, history: readonly CaseEntry[], primaryOf: PrimaryOf) {
  const base = repos ?? projects.repos, repoRoot = asked ?? activeWorkspaceRepo ?? base[0]?.path ?? history[0]?.c.worktreePath ?? null, active = activeWorkspaceRepo !== undefined ? activeWorkspaceRepo : repoRoot;
  return { repoRoot, active, ...settleProjects({ ...projects, repos: base }, repoRoot, active, primaryOf) };
}

/** The project list with the active repository in it. A folder that is no root of a repository is left out. */
function settleProjects({ repos, coveredPaths, hiddenPaths, ambiguousNames }: LocalProjects, repoRoot: string | null, active: string | null, primaryOf: PrimaryOf): Settled {
  const hidden = new HiddenPaths(hiddenPaths), primary = diskPathKey((active && primaryOf(active)) || "");
  for (const path of [active, repoRoot]) if (path && isNoRepoRoot(path)) hidden.add(path);
  if (primary && (hidden.keys.has(primary) || hidden.paths.some((path) => diskPathKey(path) === primary))) hidden.add(active);
  const linked = active && primary ? repos.map((repo) => (diskPathKey(repo.path) === primary ? { ...repo, aliasPaths: [...new Set([...(repo.aliasPaths ?? []), active])] } : repo)) : repos;
  const policyPath = active ? resolveEffectiveRepoPolicyPath(active) : null, hasPolicy = policyPath !== null && existsSync(policyPath);
  const settled = reconcileActiveRepoIntoProjects(linked, active, { activePolicyRepoPath: hasPolicy ? policyPath : null, activeRepoOverride: active ? hasPolicy : undefined, coveredPaths, hiddenPaths: hidden.keys, ambiguousNames });
  return { repos: settled.map(describeProject), hiddenPaths: hidden.paths };
}
function describeProject(repo: RepoOptionView): RepoOptionView {
  const aliasPaths = [...new Set([...(repo.aliasPaths ?? []), ...otherPathsOf(repo.path)])];
  return { ...repo, ...(aliasPaths.length > 0 ? { aliasPaths } : {}), hasOverride: repo.hasOverride ?? existsSync(resolveEffectiveRepoPolicyPath(repo.path)) };
}
function otherPathsOf(path: string): readonly string[] {
  try {
    const real = realpathSync.native(path);
    return [real, ...readRegisteredLinkedWorktreePaths(real)].filter((other) => other && other !== path);
  } catch { return []; }
}

const SLUG_MS = 30_000, SLUGS = new BoundedMap<string, { readonly slug: string | null; readonly atMs: number }>(64);
/** The name of a repository in the ledger. It comes from Git's files, so it is kept for a while. */
export function slugOf(repoRoot: string, history: readonly CaseEntry[]): string | null {
  const root = rootOrSelf(repoRoot), key = diskPathKey(root), nowMs = Date.now(), known = SLUGS.get(key), isFresh = known && nowMs >= known.atMs && nowMs - known.atMs < SLUG_MS;
  if (key && !isFresh) SLUGS.set(key, { slug: tryReadSlug(root), atMs: nowMs });
  return SLUGS.get(key)?.slug ?? history.find(({ c }) => diskPathKey(c.worktreePath) === diskPathKey(repoRoot))?.c.repo ?? null;
}
/** Null for a folder that Git does not know, such as a removed worktree. Its bare name could be the name of another repository. */
function tryReadSlug(root: string): string | null { try { return repoSlugOf(resolveRepoRoot(root)); } catch { return null; } }
