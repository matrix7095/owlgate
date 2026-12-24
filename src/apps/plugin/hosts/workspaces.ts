import { rowsIn, type RunOrcaJson } from "../../../adapters/orca-cli/async.js";
import { environmentsConfigFingerprint } from "../../../adapters/orca-cli/environments.js";
import { extractExecErrorDetail } from "../../../adapters/orca-cli/failure.js";
import { type HostTarget, workspaceList } from "./host-api-lists.js";
import { runOrcaJson } from "./lifetime.js";
import { currentListEpoch, objectId, type PairedHost, pairedHost, type PersistedEnvWorktree } from "./paired-host.js";
import { toWorktreeEntries } from "./project-worktrees.js";
import { collapseWorktreesToProjects, type WorktreeRow } from "./projects.js";
import type { HostApiBridge, HostApiRemoteContext } from "./types.js";

/** Finds a folder on another host in which a terminal can be opened. Orca opens a terminal only inside a workspace. */
export const LOOKUP_MS = 10_000;
const MIN_LOOKUP_MS = 500;

interface OrcaWorktreeRow extends Omit<WorktreeRow, "path"> { readonly path?: string; readonly kind?: string; readonly projectKind?: string; readonly isArchived?: boolean; readonly branch?: string | null }
export type Lookup = { readonly workspace: PersistedEnvWorktree } | { readonly workspace: null; readonly error?: string };
export interface LookupOptions { readonly orcaBin: string; readonly runJson?: RunOrcaJson | undefined; /** Reads the list again, also when it is known. */ readonly refresh?: boolean; readonly onWorktrees?: HostApiRemoteContext["onWorktrees"] | undefined; readonly timeoutMs?: number }

const isFolder = ({ kind, projectKind }: OrcaWorktreeRow): boolean => kind === "folder" || projectKind === "folder";
/** Prefers a Git worktree over a plain folder, and a folder over an archived worktree. */
function describe(rows: readonly OrcaWorktreeRow[], stamp: string | null): PersistedEnvWorktree | null {
  const active = rows.filter((row): row is OrcaWorktreeRow & { readonly path: string } => Boolean(row.id && row.path && !row.isArchived)), target = active.find((row) => !isFolder(row)) ?? active[0] ?? rows.find(({ id }) => id);
  if (!target) return null;
  const listed = [...Map.groupBy(active, ({ path }) => path).values()].map(([first]) => first!), folders = listed.filter(isFolder), worktrees = listed.filter((row) => !isFolder(row));
  return {
    selector: `id:${target.id}`, isWindows: /^[A-Za-z]:[\\/]/.test(target.path ?? ""), stamp, repos: collapseWorktreesToProjects(worktrees), hiddenPaths: folders.map(({ path }) => path),
    projectWorktrees: worktrees, worktrees: toWorktreeEntries(rows),
  };
}

const isUpToDate = ({ stamp }: { readonly stamp: string | null }, now: string | null): boolean => now === null || stamp === now;
/** True when the workspace of the host is known, so that a command there needs no lookup first. */
export const isWorkspaceKnown = ({ workspace }: PairedHost): boolean => workspace !== null && isUpToDate(workspace, environmentsConfigFingerprint());

/** Asks the `orca` command for a list. Several callers that ask at the same time share one answer. */
export function readHostList(host: PairedHost, kind: "worktree" | "project", { orcaBin, runJson = runOrcaJson, timeoutMs = LOOKUP_MS }: LookupOptions, stamp: string | null): Promise<Record<string, unknown>> {
  const key = JSON.stringify([orcaBin, objectId(runJson), stamp, currentListEpoch(), kind]), known = host.lookups.get(key);
  if (known) return known;
  const reading = runJson(orcaBin, [kind, kind === "worktree" ? "list" : "setups", "--environment", host.name], Math.max(MIN_LOOKUP_MS, timeoutMs)).finally(() => host.lookups.delete(key));
  host.lookups.set(key, reading);
  return reading;
}

export async function findWorkspace(envName: string, options: LookupOptions): Promise<Lookup> {
  const host = pairedHost(envName), { refresh = false, onWorktrees } = options, stamp = environmentsConfigFingerprint(), epoch = currentListEpoch(), known = host.workspace;
  const report = (workspace: PersistedEnvWorktree): Lookup => {
    if (workspace.worktrees.length > 0) onWorktrees?.(envName, workspace.worktrees);
    return { workspace };
  };
  if (!refresh && known && isUpToDate(known, stamp)) return report(known);
  /** While the list is only read again, the old one is better than nothing. */
  const failed = (error: string): Lookup => (refresh && known ? { workspace: known } : { workspace: null, error });
  try {
    const reply = await readHostList(host, "worktree", options, stamp), rows = rowsIn(reply, "worktrees") as readonly OrcaWorktreeRow[] | null, isStillCurrent = epoch === currentListEpoch();
    if (stamp !== environmentsConfigFingerprint()) return { workspace: null, error: "Orca environment configuration changed during workspace lookup." };
    const found = describe(rows ?? [], stamp);
    if (!found) {
      if (reply["ok"] === false || !rows) return failed(reply["ok"] === false ? extractExecErrorDetail(reply["error"] ?? "worktree list failed") : "worktree list returned no result");
      if (isStillCurrent) host.workspace = null;
      return { workspace: null };
    }
    // The open terminal belongs to the workspace that was chosen before.
    const isKept = known !== null && refresh && rows!.some(({ id }) => id && `id:${id}` === known.selector), workspace = isKept ? { ...found, selector: known.selector, isWindows: known.isWindows } : found;
    if (!isStillCurrent) return { workspace };
    host.workspace = workspace;
    return report(workspace);
  } catch (err) { return failed(extractExecErrorDetail(err)); }
}

export interface HostApiPairedWorktree extends PersistedEnvWorktree { readonly workspaceId: string }
export type HostApiLookup =
  | { readonly ok: true; readonly wt: HostApiPairedWorktree }
  | { readonly ok: false; readonly reason: string; /** This Orca lists no paired hosts, which is not worth a warning each time. */ readonly shortCircuited?: true; readonly firstShortCircuit?: boolean };

export async function resolvePairedEnvViaHostApi(hostApi: HostApiBridge, envName: string, envId?: string | null, timeoutMs = LOOKUP_MS, { runtimeId, force }: Pick<HostTarget, "runtimeId"> & { readonly force?: boolean } = {}): Promise<HostApiLookup> {
  const failed = (reason: string): HostApiLookup => ({ ok: false, reason: `workspace.list ${reason}` });
  if (!workspaceList.isSupported(hostApi)) return failed("not supported by host");
  try {
    const found = await workspaceList.read(hostApi, { envName, envId, runtimeId }, { timeoutMs, force, report: true });
    if (!found.rows) return { ok: false, reason: `workspace.list has no paired host workspaces (hostIds: ${found.hostIds})`, shortCircuited: true, firstShortCircuit: found.isFirst };
    if (found.rows.length === 0) return failed(`returned no workspaces for ${envName}`);
    const workspace = describe(found.rows.map((row) => ({ ...(row as OrcaWorktreeRow), ...(row.name ? { displayName: row.name } : {}), project: (row as OrcaWorktreeRow).project ?? null, branch: row.branch ?? null })), null);
    return workspace ? { ok: true, wt: { ...workspace, workspaceId: workspace.selector.slice("id:".length) } } : failed(`workspaces for ${envName} missing id/path`);
  } catch (err) { return failed(`failed: ${extractExecErrorDetail(err)}`); }
}
