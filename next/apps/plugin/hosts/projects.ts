import { normRepoPathKey } from "../../../kernel/path-key.js";
import { stripManagedWorktreeBadgePrefix } from "../../../kernel/worktree-badge.js";
import type { RepoOptionView } from "./types.js";

/** The projects of a host, from what Orca lists. An older Orca lists only the worktrees, and then the project of each one is worked out here. */
type Text = string | null | undefined;
export interface ProjectRow { readonly id?: string; readonly name?: string; readonly kind?: string; readonly path?: string; readonly hidden?: boolean }
export interface WorktreeRow {
  readonly id?: string; readonly path: string; readonly displayName?: string; readonly name?: string; readonly project?: string | null; readonly projectId?: string | null;
  readonly repoId?: string | null; readonly repoName?: string | null; readonly isMainWorktree?: boolean;
}

export const trimmed = (text: Text): string => text?.trim() ?? "";
export const pathSegments = (path: string): string[] => path.split(/[\\/]/).filter(Boolean);
export const leafOf = (path: string): string => pathSegments(path).at(-1) ?? "";
const same = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();
export const samePath = (a: string, b: string): boolean => normRepoPathKey(a) === normRepoPathKey(b);
const parentPath = (path: string): string => /^(.+)[\\/]/.exec(path.replace(/[\\/]+$/, ""))?.[1] ?? "";

/** Orca puts worktrees at `workspaces/<project>/<name>`. Returns the project, or nothing for a path of another form. */
function nestedProject(path: string): string {
  const [root = "", project = "", leaf] = pathSegments(path).slice(-3);
  return leaf !== undefined && /^(?:workspaces|worktrees)$/i.test(root) ? project : "";
}
export const isNestedWorktreePath = (path: string): boolean => nestedProject(path) !== "";
export const inferWorktreeProjectName = ({ path, displayName, name, project, repoName }: Omit<WorktreeRow, "id">): string =>
  trimmed(project ?? repoName) || nestedProject(path) || stripManagedWorktreeBadgePrefix(trimmed(displayName ?? name)) || leafOf(path) || path;

/** The other paths of a project, each once. Undefined when there are none. */
export function dedupeAliasPaths(primaryPath: string, candidates: readonly string[]): readonly string[] | undefined {
  const seen = new Set([normRepoPathKey(primaryPath)]), aliases: string[] = [];
  for (const path of candidates) {
    if (!path?.trim() || seen.has(normRepoPathKey(path))) continue;
    seen.add(normRepoPathKey(path));
    aliases.push(path);
  }
  return aliases.length > 0 ? aliases : undefined;
}

const isShownProject = ({ hidden, kind, path }: ProjectRow): boolean => hidden !== true && kind !== "folder" && Boolean(path?.trim());
export function normalizeProjectListToRepos(projects: readonly ProjectRow[]): RepoOptionView[] {
  const seen = new Set<string>(), repos: RepoOptionView[] = [];
  for (const project of projects.filter(isShownProject)) {
    const path = project.path!, keys = [`path:${normRepoPathKey(path)}`, ...(trimmed(project.id) ? [`id:${trimmed(project.id)}`] : [])];
    if (keys.some((key) => seen.has(key))) continue;
    keys.forEach((key) => seen.add(key));
    repos.push({ path, name: trimmed(project.name) || leafOf(path) || path });
  }
  return tellApart(repos);
}

/** Adds a part of the path to names that occur more than once. */
function tellApart(repos: readonly RepoOptionView[]): RepoOptionView[] {
  const counts = new Map<string, number>();
  for (const { name } of repos) counts.set(name, (counts.get(name) ?? 0) + 1);
  return repos.map((repo) => {
    if (counts.get(repo.name) === 1) return repo;
    const [parent, leaf] = [pathSegments(repo.path).at(-2) ?? "", leafOf(repo.path)], hint = parent && !/^(home|users|root|var|opt|tmp)$/i.test(parent) ? parent : leaf;
    return hint && !same(hint, repo.name) ? { ...repo, name: `${repo.name} (${hint})` } : repo;
  });
}

interface Group { explicitName: string; nestedName: string; /** The main worktree, when Git says which one it is. */ confirmedPath: string | null; best: { readonly path: string; readonly rank: number }; readonly paths: string[] }

/** Groups the worktrees of the same project, and takes the most likely main one for its root. */
export function collapseWorktreesToProjects(worktrees: readonly WorktreeRow[], { resolvePrimaryRoot = () => null }: { readonly resolvePrimaryRoot?: (path: string) => string | null } = {}): RepoOptionView[] {
  const repoIdOf = ({ repoId, id }: WorktreeRow) => trimmed(repoId) || trimmed(/^(.+?)::/.exec(id ?? "")?.[1]);
  const projectIds = new Map(worktrees.flatMap((row) => (repoIdOf(row) && trimmed(row.projectId) ? [[repoIdOf(row), trimmed(row.projectId)] as const] : [])).reverse());
  const groups = new Map<string, Group>();
  for (const row of worktrees) {
    if (!row.path?.trim()) continue;
    const confirmedPath = resolvePrimaryRoot(row.path), explicitName = trimmed(row.project ?? row.repoName), nestedName = nestedProject(row.path);
    const id = trimmed(row.projectId) || (projectIds.get(repoIdOf(row)) ?? repoIdOf(row));
    addTo(groups, id ? `id:${id}` : keyByPath(row.path, confirmedPath, explicitName), { explicitName, nestedName, confirmedPath, best: { path: row.path, rank: rankAsRoot(row, explicitName || nestedName) }, paths: [row.path] });
  }
  const byRoot = new Map<string, Group>();
  for (const group of groups.values()) {
    const { confirmedPath, paths, best } = group, root = confirmedPath ? paths.find((path) => samePath(path, confirmedPath)) ?? confirmedPath : best.path;
    addTo(byRoot, normRepoPathKey(root), { ...group, best: { path: root, rank: 0 } });
  }
  return tellApart([...byRoot.values()].map(({ best: { path }, explicitName, nestedName, paths }) => {
    const aliasPaths = dedupeAliasPaths(path, paths);
    return { path, name: explicitName || nestedName || leafOf(path) || path, ...(aliasPaths ? { aliasPaths } : {}) };
  }));
}
function keyByPath(path: string, confirmedPath: string | null, explicitName: string): string {
  if (confirmedPath) return `path:${normRepoPathKey(confirmedPath)}`;
  const parent = parentPath(path), parentName = pathSegments(path).at(-2) ?? "", isInsideProject = explicitName && same(parentName, explicitName) && !same(leafOf(path) || path, explicitName);
  return parent && (nestedProject(path) || isInsideProject) ? `parent:${normRepoPathKey(parent)}` : `path:${normRepoPathKey(path)}`;
}
function addTo(groups: Map<string, Group>, key: string, item: Group): void {
  const group = groups.get(key);
  if (!group) return void groups.set(key, item);
  group.paths.push(...item.paths);
  group.explicitName ||= item.explicitName;
  group.nestedName ||= item.nestedName;
  group.confirmedPath ||= item.confirmedPath;
  if (item.best.rank < group.best.rank) group.best = item.best;
}
/** The lowest number is the most likely main worktree. */
function rankAsRoot({ path, isMainWorktree }: WorktreeRow, projectName: string): number {
  const leaf = leafOf(path);
  return (isMainWorktree === true ? -1000 : 0) + (isNestedWorktreePath(path) ? 0 : -200) + (same(leaf, projectName || leaf || path) ? -50 : 0) + Math.min(path.length, 400) / 1000;
}

export interface ActiveRepoOptions {
  readonly activePolicyRepoPath?: string | null; readonly activeRepoOverride?: boolean | undefined;
  /** Paths that already belong to a listed project, paths of hidden projects, and names that several projects share. */
  readonly coveredPaths?: ReadonlySet<string>; readonly hiddenPaths?: ReadonlySet<string>; readonly ambiguousNames?: ReadonlySet<string>;
}
/** Makes sure that the list holds the project that the panel shows now, without listing the same project twice. */
export function reconcileActiveRepoIntoProjects(repos: readonly RepoOptionView[], effectiveRepo: string | null, options: ActiveRepoOptions = {}): RepoOptionView[] {
  const { activePolicyRepoPath, activeRepoOverride: hasOverride, coveredPaths, hiddenPaths } = options, shown = repos.filter((repo) => !hiddenPaths?.has(normRepoPathKey(repo.path)));
  const active = effectiveRepo?.trim() ? effectiveRepo : null, key = normRepoPathKey(active ?? "");
  if (!active || hiddenPaths?.has(key)) return shown;
  const index = findProjectOf(active, shown, options), found = shown[index];
  if (!found) return coveredPaths?.has(key) ? shown : [{ path: active, name: leafOf(active) || active, ...(hasOverride !== undefined ? { hasOverride } : {}) }, ...shown];
  const isInside = (root: string) => {
    const policy = normRepoPathKey(activePolicyRepoPath ?? ""), base = normRepoPathKey(root);
    return Boolean(activePolicyRepoPath?.trim()) && (policy === base || policy.startsWith(`${base}/`) || policy.startsWith(`${base}\\`));
  };
  const path = !samePath(found.path, active) && isInside(active) ? active : found.path, aliasPaths = dedupeAliasPaths(path, [...(found.aliasPaths ?? []), found.path, active]);
  const isOverrideKnown = hasOverride !== undefined && (samePath(path, active) || !activePolicyRepoPath || isInside(path));
  return shown.with(index, { ...found, path, ...(aliasPaths ? { aliasPaths } : {}), ...(isOverrideKnown ? { hasOverride } : {}) });
}
/** By its path, else by the name in the path of the worktree, else by the policy file. The last two count only for a single match. */
function findProjectOf(active: string, repos: readonly RepoOptionView[], { activePolicyRepoPath, ambiguousNames }: ActiveRepoOptions): number {
  const byPath = repos.findIndex(({ path, aliasPaths }) => [path, ...(aliasPaths ?? [])].some((other) => samePath(other, active)));
  if (byPath >= 0) return byPath;
  const only = (matches: (repo: RepoOptionView) => boolean) => { const found = repos.flatMap((repo, i) => (matches(repo) ? [i] : [])); return found.length === 1 ? found[0]! : -1; };
  const name = nestedProject(active).toLowerCase(), byName = name && !ambiguousNames?.has(name) ? only((repo) => same(repo.name, name) || same(leafOf(repo.path), name)) : -1;
  if (byName >= 0 || !activePolicyRepoPath?.trim()) return byName;
  return only(({ path }) => samePath(`${path.replace(/[\\/]+$/, "")}/.owlgate/policy.yaml`, activePolicyRepoPath));
}
