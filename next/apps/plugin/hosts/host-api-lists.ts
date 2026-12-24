import { callHost, hasHostMethod, type OrcaHostProjectRow, type OrcaHostWorkspaceRow } from "../host-rpc.js";
import { currentListEpoch } from "./paired-host.js";
import type { HostApiBridge } from "./types.js";
import { withCallTimeout } from "./wait.js";

/** The lists of Orca's plugin interface. They hold the rows of every host together, so one call serves all of them. */
const TTL_MS = 60_000;

export interface HostTarget { readonly envName: string; readonly envId?: string | null | undefined; readonly runtimeId?: string | null | undefined }
interface HostRow { readonly hostId?: string | null }
/** This Orca lists no paired host at all, so asking again is of no use until the lists are read anew. */
interface NoPairedHosts { readonly hostIds: string; wasReported: boolean }
interface Known<T> { readonly epoch: number; readonly atMs: number; readonly rows: readonly T[]; readonly noPaired: NoPairedHosts | null }
export type HostRows<T> = { readonly rows: readonly T[] } | { readonly rows: null; readonly hostIds: string; /** False when the caller has been told before. */ readonly isFirst: boolean };
export interface ReadOptions { readonly timeoutMs: number; readonly force?: boolean | undefined; readonly report?: boolean }

class HostApiList<T extends HostRow> {
  private readonly known = new WeakMap<HostApiBridge, Known<T>>();
  constructor(readonly method: "workspace.list" | "project.list", private readonly fetchRows: (hostApi: HostApiBridge) => Promise<readonly T[]>) {}

  isSupported(hostApi: HostApiBridge): boolean { return hasHostMethod(hostApi, this.method); }

  /** The rows of one host. */
  async read(hostApi: HostApiBridge, target: HostTarget, { timeoutMs, force = false, report = false }: ReadOptions): Promise<HostRows<T>> {
    const without = (): HostRows<T> | null => {
      const { noPaired } = this.current(hostApi) ?? {};
      if (!noPaired) return null;
      const isFirst = !noPaired.wasReported;
      noPaired.wasReported ||= report;
      return { rows: null, hostIds: noPaired.hostIds, isFirst };
    };
    const known = force ? null : without() ?? this.fresh(hostApi);
    if (known && known.rows === null) return known;
    if (known) {
      const rows = rowsOfHost(known.rows, target);
      if (rows.length > 0) return { rows };
    }
    const all = await this.fetch(hostApi, timeoutMs);
    return without() ?? { rows: rowsOfHost(all, target) };
  }

  /** Whether the list is known now and has this host. Null when Orca cannot tell about this host. */
  hasNow(hostApi: HostApiBridge, target: HostTarget): boolean | null {
    if (!this.isSupported(hostApi) || this.current(hostApi)?.noPaired) return null;
    return rowsOfHost(this.fresh(hostApi)?.rows ?? [], target).length > 0;
  }

  private current(hostApi: HostApiBridge): Known<T> | null {
    const known = this.known.get(hostApi);
    return known?.epoch === currentListEpoch() ? known : null;
  }
  private fresh(hostApi: HostApiBridge): Known<T> | null {
    const known = this.current(hostApi);
    return known && Date.now() - known.atMs < TTL_MS ? known : null;
  }
  private async fetch(hostApi: HostApiBridge, timeoutMs: number): Promise<readonly T[]> {
    const epoch = currentListEpoch(), rows = await withCallTimeout(this.fetchRows(hostApi), timeoutMs, this.method);
    if (epoch === currentListEpoch()) {
      const hasPaired = rows.length === 0 || rows.some(({ hostId }) => !/^(?:local$|ssh:|$)/.test((hostId ?? "").trim().toLowerCase()));
      this.known.set(hostApi, { epoch, atMs: Date.now(), rows, noPaired: hasPaired ? null : { hostIds: countHostIds(rows), wasReported: false } });
    }
    return rows;
  }
}

export const workspaceList = new HostApiList<OrcaHostWorkspaceRow>("workspace.list", async (hostApi) => ((await callHost(hostApi, "workspace.list", {}))?.workspaces ?? []).filter((row) => row?.id && row.path));
export const projectList = new HostApiList<OrcaHostProjectRow>("project.list", async (hostApi) => ((await callHost(hostApi, "project.list", {}))?.projects ?? []).filter((row) => row?.path));

/** By an id of the host, which stays the same when the host is renamed, and else by its name. */
function rowsOfHost<T extends HostRow>(rows: readonly T[], { envName, envId, runtimeId }: HostTarget): readonly T[] {
  const ids = [runtimeId, envId].flatMap((id) => (id?.trim() ? [id.trim()] : [])), name = envName.trim().toLowerCase();
  const forms = (word: string) => [`runtime:${word}`, `env:${word}`, word], wanted = (row: T, words: readonly string[], text: (id: string) => string) => {
    const id = text((row.hostId ?? "").trim());
    return Boolean(id) && id !== "local" && words.includes(id);
  };
  const byId = rows.filter((row) => wanted(row, ids.flatMap(forms), (id) => id));
  if (byId.length > 0 || !name) return byId;
  return rows.filter((row) => wanted(row, [...forms(name), ...(ids.length === 0 ? [`ssh:${name}`] : [])], (id) => id.toLowerCase()));
}
function countHostIds(rows: readonly HostRow[]): string {
  const counts = Map.groupBy(rows, ({ hostId }) => (hostId ?? "").trim() || "local");
  return [...counts].sort(([a], [b]) => a.localeCompare(b)).map(([id, same]) => `${id}:${same.length}`).join(", ");
}
