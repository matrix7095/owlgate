import { realpathSync } from "node:fs";
import type { OrcaWorkerApi } from "orca/worker";
import { normalizeWorktreePathKey } from "../../../kernel/path-key.js";
import { stripManagedWorktreeBadgePrefix } from "../../../kernel/worktree-badge.js";
import { callHost } from "../host-rpc.js";
import type { OrcaCliHostEntry, PairedEnvWorktreeEntry } from "../hosts/types.js";
import { withCallTimeout } from "../hosts/wait.js";
import type { V1WorkspaceHostResponse } from "../views/replies.js";
import { extractPathFromWorktreeId, extractRepoIdFromWorktreeId } from "../worktree-path.js";
import type { DiagnosticsLog } from "./diagnostics-log.js";
import { type HostDirectory, hostKeyOf } from "./host-directory.js";
import type { WorkerSession } from "./session.js";
import type { WorkspaceIndex } from "./workspace-index.js";

const CALL_MS = 5_000;
const SUPERSEDED: V1WorkspaceHostResponse = { hostId: null, workspaceId: null, repoRoot: null, unresolved: true };

type Hosts = readonly OrcaCliHostEntry[];
interface Focus { readonly id: string; readonly displayName: string | null; readonly branch: string | null }
interface Place { readonly hostId: string | null; readonly repoRoot: string | null }
export interface LocateOptions { /** The list of workspaces has just been read. */ readonly isListFresh?: boolean; /** Do not ask the paired hosts when the owner is unknown. */ readonly isFinal?: boolean; readonly hosts?: Hosts }
interface Parts {
  readonly orca: OrcaWorkerApi; readonly session: WorkerSession; readonly directory: HostDirectory; readonly index: WorkspaceIndex; readonly log: DiagnosticsLog;
  readonly whenRead: () => Promise<void>; readonly listWorktrees: (envName: string, force: boolean) => Promise<readonly PairedEnvWorktreeEntry[]>; readonly exists: (path: string) => boolean;
}

/** Finds the host and the repository of the workspace that has the focus in Orca. */
export class WorkspaceLocator {
  private readonly warming = new Set<string>();
  private readonly searching = new Set<string>();
  onResolved?: (focus: V1WorkspaceHostResponse) => Promise<void>;
  constructor(private readonly parts: Parts) {}

  /** Reads Orca's list of workspaces. */
  async refresh(timeoutMs?: number): Promise<void> {
    const { orca, index, log } = this.parts;
    try {
      const call = callHost(orca.host, "workspace.list", {}), listed = await (timeoutMs === undefined ? call : withCallTimeout(call, timeoutMs, "workspace.list"));
      if (Array.isArray(listed?.workspaces)) index.loadWorkspaces(listed.workspaces.filter(Boolean));
    } catch (err) { log.add({ level: "warn", event: "workspace.list", hostId: "local", detail: err instanceof Error ? err.message : String(err) }); }
  }

  async locate(options: LocateOptions = {}): Promise<V1WorkspaceHostResponse> {
    const { session, index } = this.parts, seq = session.focusSeq, isLate = () => session.isDisposed || session.isOutdated(seq);
    try {
      const focus = await this.readFocus();
      if (isLate()) return SUPERSEDED;
      session.focusedWorkspaceId = focus.id || null;
      const { id, displayName, branch } = focus;
      if (!id) return { hostId: session.activeHost, workspaceId: null, repoRoot: null, ...(branch ? { branch } : {}) };
      if (!index.isListed(id)) await this.learn(id, options);
      const place = await this.placeOf(id, options.hosts), { hostId, repoRoot } = place ?? { hostId: null, repoRoot: extractPathFromWorktreeId(id) };
      if (!place && !options.isFinal) void this.search(id, displayName);
      if (isLate()) return SUPERSEDED;
      if (hostId && repoRoot) session.focusRepo(hostId, repoRoot);
      const worktreePath = hostId === "local" ? realPath(repoRoot) : repoRoot;
      return { hostId, workspaceId: id, repoRoot, ...(worktreePath ? { worktreePath } : {}), ...(displayName ? { displayName } : {}), ...(branch ? { branch } : {}), ...(hostId === null ? { unresolved: true } : {}) };
    } catch { return { hostId: session.activeHost, workspaceId: null, repoRoot: null }; }
  }
  /** The repository on this machine that has the focus. */
  async localRepo(): Promise<string | null> {
    const { hostId, repoRoot } = await this.locate({ isFinal: true });
    return hostId === "local" ? repoRoot : null;
  }
  /** The repository that a request is about when it can leave it out. */
  async repoFor(hostId: string, asked: string | null | undefined): Promise<string | null> { return asked ?? this.parts.session.chosenRepo(hostId) ?? (hostId === "local" ? this.localRepo() : null); }

  private async readFocus(): Promise<Focus> {
    const context = await withCallTimeout(callHost(this.parts.orca.host, "workspace.readContext", {}), CALL_MS, "workspace.readContext"), text = (value: unknown) => (typeof value === "string" ? value.trim() : "");
    const name = text(context?.displayName);
    return { id: context?.workspaceId?.trim() ?? "", displayName: name ? stripManagedWorktreeBadgePrefix(name) : null, branch: text(context?.branch) || null };
  }
  private async learn(id: string, { isListFresh }: LocateOptions): Promise<void> {
    const { index, whenRead } = this.parts;
    await whenRead();
    const isKnown = index.hostOfWorktree(id) ?? index.hostOfRepo(extractRepoIdFromWorktreeId(id));
    if (!isListFresh && !(index.isLoaded && isKnown)) await this.refresh(CALL_MS);
  }

  /** From the surest sign to the weakest. Null when nothing says whose workspace it is. */
  private async placeOf(id: string, hosts: Hosts | undefined): Promise<Place | null> {
    const { index, directory, exists } = this.parts, path = extractPathFromWorktreeId(id), repoId = extractRepoIdFromWorktreeId(id), named = async (raw: string) => hostKeyOf(raw, hosts ?? await directory.discover());
    const rawHost = index.rawHostOf(id);
    if (rawHost) {
      const repoRoot = index.pathOf(id) ?? path, hostId = rawHost === "local" ? rawHost : await named(rawHost);
      // OwlGate cannot reach a host over SSH, so nobody else is asked for its workspace.
      if (hostId || rawHost.startsWith("ssh:")) return { hostId, repoRoot };
    }
    if (index.isLocalRepo(repoId)) return { hostId: "local", repoRoot: path };
    const byWorktree = index.hostOfWorktree(id);
    if (byWorktree) return { hostId: byWorktree, repoRoot: path ?? index.worktreePathOf(id) ?? null };
    const byRepo = index.hostOfRepo(repoId);
    if (byRepo) return { hostId: byRepo, repoRoot: path };
    const prefix = hostPrefixOf(id) || repoId, byName = prefix ? await named(prefix) : null;
    if (byName && byName !== "local") return { hostId: byName, repoRoot: path };
    const owners = index.hostsWithPath(path), [owner] = owners;
    if (owner && owners.length === 1) return { hostId: owner, repoRoot: path };
    return path && exists(path) && (owners.length === 0 || owners.includes("local")) ? { hostId: "local", repoRoot: path } : null;
  }

  /** Asks every paired host for its worktrees, and tells the panel when one of them has the workspace. */
  private async search(id: string, displayName: string | null): Promise<void> {
    const { orca, directory, listWorktrees } = this.parts;
    if (this.searching.has(id)) return;
    this.searching.add(id);
    try {
      const hosts = await directory.discover();
      await Promise.all(hosts.map(({ kind, envName }) => (kind === "environment" && envName ? listWorktrees(envName, true).catch(() => []) : null)));
      const { id: now } = await this.readFocus();
      if (now !== id) return;
      const found = await this.locate({ isFinal: true, hosts });
      if (found.hostId && !found.unresolved && found.workspaceId === id) {
        const focus = { ...(displayName ? { displayName } : {}), ...found };
        if (this.onResolved) await this.onResolved(focus);
        else orca.panels.post("v1.workspaceHost.changed", focus);
      }
    } catch {} finally { this.searching.delete(id); }
  }

  /** Learns the worktrees of the hosts that were never asked, so that a later focus change is quick. */
  async warm(hosts: Hosts): Promise<void> {
    const { index, whenRead, listWorktrees } = this.parts;
    await whenRead();
    for (const { kind, envName, hostId } of hosts) {
      if (kind !== "environment" || !envName || index.isIndexed(hostId) || this.warming.has(hostId)) continue;
      this.warming.add(hostId);
      void listWorktrees(envName, false).catch(() => {}).finally(() => this.warming.delete(hostId));
    }
  }

  /** The workspace in a folder of a host, in Orca's list. `hint` wins when it fits. */
  async workspaceAt(hostId: string, path: string, hint?: string | null): Promise<string | null> {
    const { index, directory, whenRead } = this.parts, isLocal = hostId === "local";
    if (!normalizeWorktreePathKey(path)) return null;
    await whenRead();
    const find = (hosts: Hosts) => {
      const ids = index.workspacesAt(path).filter((id) => {
        const rawHost = index.rawHostOf(id);
        return rawHost !== undefined && (isLocal ? rawHost === "local" : hostKeyOf(rawHost, hosts) === hostId);
      });
      return ids.find((id) => id === hint?.trim()) ?? ids[0] ?? null;
    };
    const isKnown = isLocal || directory.find(hostId) !== undefined, known = isLocal ? [] : directory.known();
    const early = isKnown ? find(known) ?? (await this.refresh(), find(known)) : null;
    if (early || isLocal) return early;
    const hosts = await directory.discover(), found = find(hosts);
    if (found || isKnown) return found;
    await this.refresh();
    return find(hosts);
  }

  /** The host of an event, from what is known now. An event is never worth a question to a host. */
  hostOfEvent(ids: readonly (string | null)[]): string | null {
    const { index, directory } = this.parts;
    for (const id of ids) {
      if (!id) continue;
      const rawHost = index.rawHostOf(id), repoId = extractRepoIdFromWorktreeId(id), prefix = hostPrefixOf(id), byName = prefix === null ? null : hostKeyOf(prefix, directory.entries);
      const host = (rawHost ? hostKeyOf(rawHost, directory.entries) : null) ?? index.hostOfWorktree(id) ?? (index.isLocalRepo(repoId) ? "local" : index.hostOfRepo(repoId)) ?? (byName === "local" ? null : byName);
      if (host) return host;
    }
    return null;
  }
}

/** Some ids begin with the host: `host|…`. */
const hostPrefixOf = (id: string): string | null => (id.includes("|") ? id.slice(0, id.indexOf("|")).trim() : null);
const realPath = (path: string | null): string | null => { try { return path && realpathSync.native(path); } catch { return path; } };
