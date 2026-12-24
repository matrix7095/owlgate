import { normalizeWorktreePathKey } from "../../../kernel/path-key.js";
import { isPlainObject } from "../../../kernel/utils.js";
import { toHostKey } from "../host-key.js";
import type { OrcaHostWorkspaceRow } from "../host-rpc.js";
import type { PairedEnvWorktreeEntry } from "../hosts/types.js";
import { extractRepoIdFromWorktreeId } from "../worktree-path.js";

/**
 * Which host a workspace belongs to. Orca's list of workspaces says it for most of them. For the others it is known from the lists of
 * worktrees that the paired hosts sent, by worktree, by repository, or by a path that only one host has.
 */
export class WorkspaceIndex {
  /** From Orca's list. The host is as Orca names it. */
  private readonly paths = new Map<string, string>();
  private readonly rawHosts = new Map<string, string>();
  private readonly localRepoIds = new Set<string>();
  /** From the paired hosts. */
  private readonly hostByWorktree = new Map<string, string>();
  private readonly pathByWorktree = new Map<string, string>();
  private readonly hostByRepo = new Map<string, string>();
  private readonly pathsByHost = new Map<string, ReadonlySet<string>>();
  private readonly indexedHosts = new Set<string>();
  isLoaded = false;

  constructor(private readonly onChange: () => void) {}

  loadWorkspaces(rows: readonly OrcaHostWorkspaceRow[]): void {
    this.isLoaded = true;
    for (const map of [this.paths, this.rawHosts, this.localRepoIds]) map.clear();
    const localPaths = new Set<string>();
    for (const row of rows) {
      const { id, path, projectId } = row, host = row.hostId?.trim() || "local";
      if (id && path) this.paths.set(id, path);
      if (id) this.rawHosts.set(id, host);
      if (host !== "local") continue;
      localPaths.add(normalizeWorktreePathKey(path));
      for (const repoId of [typeof projectId === "string" ? projectId.trim() : "", extractRepoIdFromWorktreeId(id)]) if (repoId) this.localRepoIds.add(repoId);
    }
    this.setPaths("local", localPaths);
  }
  addWorkspace(ids: readonly string[], path: string | null, rawHost: string | null): void {
    for (const id of ids) {
      if (path) this.paths.set(id, path);
      if (rawHost) this.rawHosts.set(id, rawHost);
    }
  }
  removeWorkspaces(ids: ReadonlySet<string>): void {
    for (const id of ids) {
      this.paths.delete(id);
      this.rawHosts.delete(id);
    }
  }

  addWorktrees(hostId: string, worktrees: readonly PairedEnvWorktreeEntry[]): void {
    if (!hostId || hostId === "local" || worktrees.length === 0) return;
    this.indexedHosts.add(hostId);
    const set = (map: Map<string, string>, id: string | null) => {
      if (!id || map.get(id) === hostId) return false;
      map.set(id, hostId);
      return true;
    };
    let isChanged = false;
    for (const { id, path, repoId } of worktrees) {
      if (id && path) this.pathByWorktree.set(id, path);
      isChanged = [set(this.hostByWorktree, id), set(this.hostByRepo, extractRepoIdFromWorktreeId(id)), set(this.hostByRepo, repoId)].includes(true) || isChanged;
    }
    if (this.setPaths(hostId, new Set(worktrees.map(({ path }) => normalizeWorktreePathKey(path)))) || isChanged) this.onChange();
  }

  isIndexed(hostId: string): boolean { return this.indexedHosts.has(hostId); }
  /** Whether Orca's list has this workspace. */
  isListed(id: string): boolean { return this.rawHosts.has(id); }
  pathOf(id: string): string | undefined { return this.paths.get(id); }
  rawHostOf(id: string): string | undefined { return this.rawHosts.get(id); }
  worktreePathOf(id: string): string | undefined { return this.pathByWorktree.get(id); }
  hostOfWorktree(id: string): string | undefined { return this.hostByWorktree.get(id); }
  hostOfRepo(repoId: string | null): string | undefined { return repoId === null ? undefined : this.hostByRepo.get(repoId); }
  isLocalRepo(repoId: string | null): boolean { return repoId !== null && this.localRepoIds.has(repoId); }
  hostsWithPath(path: string | null): readonly string[] {
    const key = normalizeWorktreePathKey(path);
    return key ? [...this.pathsByHost].filter(([, paths]) => paths.has(key)).map(([host]) => host) : [];
  }
  /** The workspaces in a folder. */
  workspacesAt(path: string): readonly string[] {
    const key = normalizeWorktreePathKey(path);
    return key ? [...this.paths].filter(([, known]) => normalizeWorktreePathKey(known) === key).map(([id]) => id) : [];
  }

  private setPaths(hostId: string, paths: Set<string>): boolean {
    paths.delete("");
    const before = this.pathsByHost.get(hostId);
    if (before && before.size === paths.size && [...paths].every((path) => before.has(path))) return false;
    this.pathsByHost.set(hostId, paths);
    return true;
  }

  toStored(): Record<string, Record<string, string>> {
    const owned = new Map<string, string | null>();
    for (const [host, paths] of this.pathsByHost) for (const path of paths) owned.set(path, owned.has(path) ? null : host);
    const byPath = [...owned].filter((entry): entry is [string, string] => entry[1] !== null && entry[1] !== "local");
    return { byWorktreeId: Object.fromEntries(this.hostByWorktree), byRepoId: Object.fromEntries(this.hostByRepo), byPath: Object.fromEntries(byPath) };
  }
  /** What a host sent since the start is newer. */
  readStored(stored: unknown): void {
    if (!isPlainObject(stored)) return;
    const hostsIn = (raw: unknown) => Object.entries(isPlainObject(raw) ? raw : {}).flatMap(([key, host]) => (typeof host === "string" && host.trim() ? [[key, toHostKey(host)] as const] : []));
    const seed = (raw: unknown, map: Map<string, string>) => {
      for (const [id, host] of hostsIn(raw)) {
        if (map.has(id)) continue;
        map.set(id, host);
        if (host !== "local") this.indexedHosts.add(host);
      }
    };
    seed(stored["byWorktreeId"], this.hostByWorktree);
    seed(stored["byRepoId"], this.hostByRepo);
    const paths = hostsIn(stored["byPath"]).map(([path, host]) => ({ path: normalizeWorktreePathKey(path), host })).filter(({ path, host }) => path && host !== "local");
    for (const [host, rows] of Map.groupBy(paths, ({ host }) => host)) {
      this.indexedHosts.add(host);
      if (!this.pathsByHost.has(host)) this.setPaths(host, new Set(rows.map(({ path }) => path)));
    }
  }
}
