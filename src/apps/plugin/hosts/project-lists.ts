import { rowsIn, type RunOrcaJson } from "../../../adapters/orca-cli/async.js";
import { environmentsConfigFingerprint } from "../../../adapters/orca-cli/environments.js";
import { extractExecErrorDetail } from "../../../adapters/orca-cli/failure.js";
import { resolveOrcaCliBin } from "../../../adapters/orca-cli/index.js";
import { forwardDirectory } from "../../../adapters/host-status/client.js";
import { type HostTarget, projectList, workspaceList } from "./host-api-lists.js";
import { runOrcaJson } from "./lifetime.js";
import { currentListEpoch, pairedHost, type PairedHost, type ProjectList } from "./paired-host.js";
import { enrichProjectsWithWorktrees, toWorktreeEntries } from "./project-worktrees.js";
import type { ProjectRow } from "./projects.js";
import type { HostApiBridge, HostApiRemoteContext, PairedEnvWorktreeEntry } from "./types.js";
import { findWorkspace, isWorkspaceKnown, LOOKUP_MS, readHostList, resolvePairedEnvViaHostApi } from "./workspaces.js";

/** The projects and worktrees of another host, for the lists in the panel. */
export type HostApiProjects =
  | { readonly ok: true; readonly repos: ProjectList["repos"]; readonly hiddenPaths: readonly string[]; readonly ambiguousNames: readonly string[]; readonly worktrees: readonly PairedEnvWorktreeEntry[]; readonly authoritative: true }
  | { readonly ok: false; readonly reason: string };

export async function listPairedEnvProjectsViaHostApi(hostApi: HostApiBridge, envName: string, envId?: string | null, timeoutMs = LOOKUP_MS, { runtimeId, force }: Pick<HostTarget, "runtimeId"> & { readonly force?: boolean } = {}): Promise<HostApiProjects> {
  const target = { envName, envId, runtimeId }, failed = (reason: string): HostApiProjects => ({ ok: false, reason: `project.list ${reason}` });
  if (!projectList.isSupported(hostApi)) return failed("not supported by host");
  try {
    const { rows: projects } = await projectList.read(hostApi, target, { timeoutMs, force });
    if (!projects) return failed("has no paired host projects");
    if (projects.length === 0) return failed(`returned no projects for ${envName}`);
    const listed = workspaceList.isSupported(hostApi) ? await workspaceList.read(hostApi, target, { timeoutMs, force }).catch(() => null) : null, worktrees = listed?.rows ?? [];
    const { repos, hiddenPaths, ambiguousNames } = enrichProjectsWithWorktrees(projects, worktrees);
    return { ok: true, repos, hiddenPaths, ambiguousNames, worktrees: toWorktreeEntries(worktrees, true), authoritative: true };
  } catch (err) { return failed(`failed: ${extractExecErrorDetail(err)}`); }
}

export async function listPairedEnvWorktreesAsync(
  envName: string, orcaBin = resolveOrcaCliBin(), runJson: RunOrcaJson = runOrcaJson, { hostApi, envId, runtimeId, onWorktrees }: HostApiRemoteContext = {}, { force = false }: { readonly force?: boolean } = {},
): Promise<readonly PairedEnvWorktreeEntry[]> {
  const found = hostApi ? await resolvePairedEnvViaHostApi(hostApi, envName, envId, LOOKUP_MS, { runtimeId, force }) : null;
  if (found?.ok) {
    if (found.wt.worktrees.length > 0) onWorktrees?.(envName, found.wt.worktrees);
    return found.wt.worktrees;
  }
  const { workspace } = await findWorkspace(envName, { orcaBin, runJson, refresh: force || takeStale(pairedHost(envName)), onWorktrees });
  return workspace?.worktrees ?? [];
}

export async function listPairedEnvReposWithMetaAsync(envName: string, orcaBin = resolveOrcaCliBin(), runJson: RunOrcaJson = runOrcaJson, context: HostApiRemoteContext = {}): Promise<ProjectList> {
  const { hostApi, onWorktrees } = context, viaHostApi = hostApi ? await listViaHostApi(hostApi, envName, context) : null;
  if (viaHostApi) return viaHostApi;
  const host = pairedHost(envName), refresh = takeStale(host), stamp = environmentsConfigFingerprint(), { projects: known } = host;
  if (!refresh && known && (stamp === null || known.stamp === stamp)) {
    if (host.workspace?.worktrees.length) onWorktrees?.(envName, host.workspace.worktrees);
    const { stamp: _known, ...list } = known;
    return list;
  }
  const epoch = currentListEpoch(), store = (list: ProjectList) => {
    if (epoch === currentListEpoch() && environmentsConfigFingerprint() === stamp) host.projects = { ...list, stamp };
    return list;
  };
  const finding = findWorkspace(envName, { orcaBin, runJson, refresh, onWorktrees }), setups = await readSetups(host, orcaBin, runJson, stamp), { workspace } = await finding;
  if (setups.length === 0) {
    const list: ProjectList = { repos: workspace?.repos ?? [], hiddenPaths: workspace?.hiddenPaths ?? [], ambiguousNames: [], fromWorkspaceFallback: true };
    return workspace ? store(list) : list;
  }
  const { repos, hiddenPaths, ambiguousNames } = enrichProjectsWithWorktrees(setups, workspace?.projectWorktrees ?? [], { extraHiddenPaths: workspace?.hiddenPaths ?? [] });
  return store({ repos, hiddenPaths, ambiguousNames, fromWorkspaceFallback: false });
}

async function listViaHostApi(hostApi: HostApiBridge, envName: string, { envId, runtimeId, onWorktrees }: HostApiRemoteContext): Promise<ProjectList | null> {
  const report = (worktrees: readonly PairedEnvWorktreeEntry[]) => { if (worktrees.length > 0) onWorktrees?.(envName, worktrees); };
  const listed = await listPairedEnvProjectsViaHostApi(hostApi, envName, envId, LOOKUP_MS, { runtimeId });
  if (listed.ok) {
    report(listed.worktrees);
    return { repos: listed.repos, hiddenPaths: listed.hiddenPaths, ambiguousNames: listed.ambiguousNames, fromWorkspaceFallback: false };
  }
  const found = await resolvePairedEnvViaHostApi(hostApi, envName, envId, LOOKUP_MS, { runtimeId });
  if (!found.ok) return null;
  report(found.wt.worktrees);
  return { repos: found.wt.repos, hiddenPaths: found.wt.hiddenPaths ?? [], ambiguousNames: [], fromWorkspaceFallback: true };
}

/** What Orca calls a setup is a project on one host. An older Orca has no such list. */
async function readSetups(host: PairedHost, orcaBin: string, runJson: RunOrcaJson, stamp: string | null): Promise<readonly ProjectRow[]> {
  const reply = await readHostList(host, "project", { orcaBin, runJson }, stamp).catch(() => null);
  const rows = (rowsIn(reply, "setups") ?? []) as readonly { readonly id?: string; readonly projectId?: string; readonly hostId?: string | null; readonly path?: string; readonly displayName?: string; readonly kind?: string; readonly projectKind?: string; readonly hidden?: boolean; readonly setupState?: string }[];
  return rows.filter(({ path, hostId, setupState }) => path && (!hostId || hostId === "local") && setupState !== "missing").map(({ id, projectId, displayName, kind, projectKind, hidden, path }) => {
    const project = projectId ?? id, form = kind ?? projectKind;
    return { path: path!, ...(project ? { id: project } : {}), ...(displayName ? { name: displayName } : {}), ...(form ? { kind: form } : {}), ...(hidden !== undefined ? { hidden } : {}) };
  });
}
function takeStale(host: PairedHost): boolean {
  const { isStale } = host;
  host.isStale = false;
  return isStale;
}

/** True when a status can be read before the projects of the host are known, because it needs no lookup of its own. */
export function canOverlapPairedStatus(envName: string, { hostApi, envId, runtimeId }: HostApiRemoteContext): boolean {
  if (envId && forwardDirectory(runtimeId)) return true;
  const host = pairedHost(envName), viaHostApi = hostApi ? workspaceList.hasNow(hostApi, { envName, envId, runtimeId }) : null;
  return viaHostApi ?? (!host.isStale && isWorkspaceKnown(host));
}
