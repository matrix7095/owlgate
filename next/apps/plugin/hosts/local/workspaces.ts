import { existsSync, realpathSync } from "node:fs";
import { normalizeWorktreePath } from "../../../../adapters/fs/path.js";
import { resolvePrimaryRepoRoot, resolveRepoRoot } from "../../../../adapters/git/index.js";
import { normRepoPathKey } from "../../../../kernel/path-key.js";
import { callHost, hasHostMethod, type HostRpcTarget, type OrcaHostWorkspaceRow } from "../../host-rpc.js";
import { enrichProjectsWithWorktrees } from "../project-worktrees.js";
import { collapseWorktreesToProjects } from "../projects.js";
import type { RepoOptionView } from "../types.js";
import type { WorkspacePaths } from "./sessions.js";

/** The projects of this machine, as Orca lists them. Git says which of the folders are the root of a repository. */
export interface LocalProjects {
  readonly paths: WorkspacePaths; readonly repos: readonly RepoOptionView[]; readonly hiddenPaths: readonly string[];
  /** Keys of the paths that a listed or hidden project already stands for. */
  readonly coveredPaths: ReadonlySet<string>; readonly ambiguousNames: ReadonlySet<string>;
}
export const NO_PROJECTS: LocalProjects = { paths: new Map(), repos: [], hiddenPaths: [], coveredPaths: new Set(), ambiguousNames: new Set() };
type LocalWorkspace = OrcaHostWorkspaceRow & { readonly path: string };

const isLocal = (hostId: string | null | undefined): boolean => !hostId || hostId === "local";
/** One key for each folder on this disk, also when a link leads to it. */
export function diskPathKey(path: string): string {
  if (!path.trim()) return "";
  try { return normRepoPathKey(realpathSync.native(path)); } catch { return normRepoPathKey(path); }
}
/** True for a folder that exists and is not itself the root of a checkout. */
export function isNoRepoRoot(path: string): boolean {
  if (!path.trim() || !existsSync(path)) return false;
  try { return diskPathKey(resolveRepoRoot(path)) !== diskPathKey(path); } catch { return true; }
}

async function listWorkspaces(host: HostRpcTarget): Promise<readonly LocalWorkspace[]> {
  const reply = await callHost(host, "workspace.list", {}).catch(() => null);
  return (reply?.workspaces ?? []).filter((row): row is LocalWorkspace => Boolean(row?.path) && isLocal(typeof row.hostId === "string" ? row.hostId.trim() : null));
}
const pathsById = (rows: readonly LocalWorkspace[]): WorkspacePaths => new Map(rows.flatMap(({ id, path }) => (id && normalizeWorktreePath(path) ? [[id, normalizeWorktreePath(path)] as const] : [])));
export const listWorkspacePaths = async (host: HostRpcTarget): Promise<WorkspacePaths> => pathsById(await listWorkspaces(host));

export async function listLocalProjects(host: HostRpcTarget): Promise<LocalProjects> {
  const [rows, listed] = await Promise.all([listWorkspaces(host), hasHostMethod(host, "project.list") ? callHost(host, "project.list", {}).catch(() => null) : null]);
  const paths = pathsById(rows), worktrees = [...Map.groupBy(rows, ({ path }) => path).values()].map(([first]) => first!), projects = (listed?.projects ?? []).filter((row) => row?.path && isLocal(row.hostId));
  if (projects.length === 0) return { paths, ...groupWorktrees(worktrees) };
  const found = enrichProjectsWithWorktrees(projects.map((row) => (row.kind !== "folder" && isNoRepoRoot(row.path!) ? { ...row, kind: "folder" as const } : row)), worktrees, { isInvalidWorktree: isNoRepoRoot, resolvePrimaryRoot: resolvePrimaryRepoRoot });
  return { ...found, paths, ambiguousNames: new Set(found.ambiguousNames) };
}
/** For an Orca that lists no projects. */
function groupWorktrees(worktrees: readonly LocalWorkspace[]): Omit<LocalProjects, "paths"> {
  const { hidden = [], checkouts = [] } = Object.groupBy(worktrees, ({ path }) => (isNoRepoRoot(path) ? "hidden" : "checkouts")), repos = collapseWorktreesToProjects(checkouts, { resolvePrimaryRoot: resolvePrimaryRepoRoot });
  const hiddenPaths = [...Map.groupBy(hidden.map(({ path }) => path).filter(normRepoPathKey), normRepoPathKey).values()].map(([first]) => first!);
  return { repos, hiddenPaths, coveredPaths: new Set([...hiddenPaths, ...repos.flatMap(({ path, aliasPaths = [] }) => [path, ...aliasPaths])].map(normRepoPathKey).filter(Boolean)), ambiguousNames: new Set() };
}
