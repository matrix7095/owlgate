import { normRepoPathKey } from "../../../kernel/path-key.js";
import { stripManagedWorktreeBadgePrefix } from "../../../kernel/worktree-badge.js";
import { extractRepoIdFromWorktreeId } from "../worktree-path.js";
import { dedupeAliasPaths, inferWorktreeProjectName, isNestedWorktreePath, leafOf, normalizeProjectListToRepos, type ProjectRow, trimmed } from "./projects.js";
import type { PairedEnvWorktreeEntry, RepoOptionView } from "./types.js";

/** Puts each worktree under its project. A worktree of a hidden project is hidden as well. */
export interface ListedWorktree { readonly path?: string; readonly projectId?: string | null; readonly project?: string | null }
export interface EnrichOptions {
  readonly extraHiddenPaths?: readonly string[];
  /** For a path that only looks like a worktree. */
  readonly isInvalidWorktree?: (path: string) => boolean;
  readonly resolvePrimaryRoot?: (path: string) => string | null;
}
export interface EnrichedProjects { readonly repos: readonly RepoOptionView[]; readonly hiddenPaths: readonly string[]; readonly ambiguousNames: readonly string[]; readonly coveredPaths: ReadonlySet<string> }

const nameOf = ({ name, path }: ProjectRow): string => (trimmed(name) || leafOf(path ?? "")).toLowerCase();
const isHidden = ({ hidden, kind }: ProjectRow): boolean => hidden === true || kind === "folder";
const idKey = (id: string | null | undefined): readonly string[] => (trimmed(id) ? [`id:${trimmed(id)}`] : []);

export function enrichProjectsWithWorktrees(projects: readonly ProjectRow[], worktrees: readonly ListedWorktree[], { extraHiddenPaths = [], isInvalidWorktree = () => false, resolvePrimaryRoot = () => null }: EnrichOptions = {}): EnrichedProjects {
  const uses = countNames(projects), hidden = new Map<string, string>(), hiddenOwners = new Set<string>(), paths = new Map<string, string[]>();
  // A name says whose a worktree is only when no other project has it.
  const nameKey = (name: string) => (uses.get(name) === 1 ? [`name:${name}`] : []), hide = (path: string | undefined) => {
    const key = normRepoPathKey(path?.trim() ? path : "");
    if (key && !hidden.has(key)) hidden.set(key, path!);
  };
  for (const project of projects.filter(isHidden)) {
    [...idKey(project.id), ...nameKey(nameOf(project))].forEach((key) => hiddenOwners.add(key));
    hide(project.path);
  }
  extraHiddenPaths.forEach(hide);
  for (const worktree of worktrees) {
    const { path } = worktree;
    if (!path) continue;
    const root = normRepoPathKey(resolvePrimaryRoot(path) ?? ""), name = trimmed(worktree.projectId) || root ? "" : projectNameOf(path, worktree.project);
    const owners = [...idKey(worktree.projectId), ...(root ? [`root:${root}`] : []), ...nameKey(name)], isInHidden = owners.some((key) => hiddenOwners.has(key)) || hidden.has(root) || hidden.has(normRepoPathKey(path));
    if (isInHidden || isInvalidWorktree(path)) hide(path);
    else for (const key of owners) paths.set(key, [...(paths.get(key) ?? []), path]);
  }
  const owners = ownersByPath(projects, nameKey), repos = normalizeProjectListToRepos(projects).map((repo) => {
    const aliasPaths = dedupeAliasPaths(repo.path, (owners.get(normRepoPathKey(repo.path)) ?? []).flatMap((key) => paths.get(key) ?? []));
    return aliasPaths ? { ...repo, aliasPaths } : repo;
  });
  const covered = [...owners.keys(), ...repos.flatMap(({ aliasPaths = [] }) => aliasPaths.map(normRepoPathKey))].filter(Boolean);
  return { repos, hiddenPaths: [...hidden.values()], ambiguousNames: [...uses].flatMap(([name, count]) => (count > 1 ? [name] : [])), coveredPaths: new Set([...hidden.keys(), ...covered]) };
}

function countNames(projects: readonly ProjectRow[]): ReadonlyMap<string, number> {
  const uses = new Map<string, number>();
  for (const name of projects.map(nameOf).filter(Boolean)) uses.set(name, (uses.get(name) ?? 0) + 1);
  return uses;
}
const projectNameOf = (path: string, project: string | null | undefined): string => (trimmed(project) || (isNestedWorktreePath(path) ? inferWorktreeProjectName({ path }) : "")).toLowerCase();

/** What a worktree may name to belong to the project at a path. A path may be listed twice, with the id in one row and the name in the other. */
function ownersByPath(projects: readonly ProjectRow[], nameKey: (name: string) => readonly string[]): ReadonlyMap<string, readonly string[]> {
  const owners = new Map<string, readonly string[]>(), last = (keys: readonly (readonly string[])[]) => keys.findLast((key) => key.length > 0) ?? [];
  const rows = Map.groupBy(projects.filter((row) => row.path && !isHidden(row)), ({ path }) => normRepoPathKey(path!));
  for (const [root, same] of rows) owners.set(root, [...last(same.map(({ id }) => idKey(id))), `root:${root}`, ...last(same.map((row) => nameKey(nameOf(row))))]);
  return owners;
}

export function toWorktreeEntries(
  rows: readonly { readonly id?: string; readonly path?: string; readonly repoId?: string | null; readonly displayName?: string; readonly name?: string; readonly branch?: string | null }[], preferRowRepoId = false,
): PairedEnvWorktreeEntry[] {
  const entries = new Map<string, PairedEnvWorktreeEntry>();
  for (const { id, path, repoId: listed, displayName, name, branch } of rows) {
    if (!id || !path || entries.has(id)) continue;
    const inId = extractRepoIdFromWorktreeId(id), repoId = (preferRowRepoId ? trimmed(listed) || inId : inId ?? trimmed(listed)) || null, shown = displayName ?? name, title = typeof shown === "string" ? stripManagedWorktreeBadgePrefix(shown) : "";
    entries.set(id, { id, repoId, path, ...(title ? { displayName: title } : {}), ...(branch !== undefined ? { branch } : {}) });
  }
  return [...entries.values()];
}
