import { isPlainObject } from "../../../kernel/utils.js";
import type { RepoOptionView } from "../hosts/types.js";
import { PLUGIN_VERSION } from "../plugin-version.js";
import { calibrateCachedSnapshot, pruneSnapshotForPersistence } from "../snapshot-persist.js";
import { isValidCachedSnap } from "../views/checks.js";
import type { V1PanelSnapshot } from "../views/snapshot.js";
import { KEEP_STORED, type PersistQueue, REMOVE_STORED } from "./persist-queue.js";
import { MAX_PERSISTED_HOSTS, snapshotHostStorageKey, STORAGE } from "./storage-keys.js";

/** `liveAt` is missing when the snapshot comes from storage or is known to be out of date. */
export interface GoodSnapshot { readonly snap: V1PanelSnapshot; readonly liveAt?: number }
type Switches = Partial<Pick<V1PanelSnapshot, "presence" | "paused" | "worktreeBadge">>;
interface StoredState { get(key: string): Promise<unknown> }

/**
 * The snapshots that were read, by host. `last` is what the panel saw, perhaps with an error. `good` came from a host that answered, and
 * the panel falls back to it. `repos` holds the good ones for each repository.
 */
export class SnapshotCache {
  private readonly lastByHost = new Map<string, V1PanelSnapshot>();
  private readonly goodByHost = new Map<string, GoodSnapshot>();
  private readonly reposByHost = new Map<string, Map<string, GoodSnapshot>>();
  /** What the index in storage lists, and the hosts that so far exist only in the single entry of old versions. */
  private storedHosts: readonly string[] = [];
  private oldFormatHosts = new Set<string>();
  private hasOldFormat = false;

  constructor(private readonly queue: PersistQueue, private readonly now: () => number, private readonly onTooLarge: (hostId: string) => void) {}

  last(hostId: string): V1PanelSnapshot | undefined { return this.lastByHost.get(hostId); }
  good(hostId: string): GoodSnapshot | undefined { return this.goodByHost.get(hostId); }
  goodRepo(hostId: string, repoRoot: string): GoodSnapshot | undefined { return this.reposByHost.get(hostId)?.get(repoRoot); }
  /** The best that is known about a host. */
  current(hostId: string): V1PanelSnapshot | undefined { return this.last(hostId) ?? this.good(hostId)?.snap; }
  knownRepos(hostId: string): readonly RepoOptionView[] { return [...(this.last(hostId)?.repos ?? []), ...(this.good(hostId)?.snap.repos ?? [])]; }

  /** Returns whether the host answered, so that the snapshot is good. An error in the data makes those of the repositories worthless. */
  put(snap: V1PanelSnapshot): boolean {
    const { hostId, repoRoot } = snap;
    this.lastByHost.set(hostId, snap);
    if (snap.dataStale || snap.cliMissing || snap.hosts.find((host) => host.hostId === hostId)?.stale) {
      this.expire(hostId);
      return false;
    }
    const entry = { snap, liveAt: this.now() };
    this.goodByHost.delete(hostId);
    this.goodByHost.set(hostId, entry);
    if (snap.hostError) this.reposByHost.delete(hostId);
    else if (repoRoot) this.repos(hostId).set(repoRoot, entry);
    this.save(hostId);
    return true;
  }
  putRepo(hostId: string, repoRoot: string, snap: V1PanelSnapshot): void { this.repos(hostId).set(repoRoot, { snap, liveAt: this.now() }); }
  /** Changes what is remembered, without a new answer from the host. */
  update(hostId: string, change: Partial<V1PanelSnapshot>): void {
    const last = this.last(hostId), good = this.good(hostId);
    if (last) this.lastByHost.set(hostId, { ...last, ...change });
    if (good) this.goodByHost.set(hostId, { ...good, snap: { ...good.snap, ...change } });
  }
  /** A switch belongs to the host, so each repository shows it. */
  updateRepos(hostId: string, switches: Switches, atIso: string): void {
    const repos = this.repos(hostId);
    for (const [repoRoot, entry] of repos) repos.set(repoRoot, { ...entry, snap: { ...entry.snap, ...switches, refreshedAt: atIso, lastSuccessAt: atIso } });
  }
  dropRepo(hostId: string, repoRoot: string): void { this.reposByHost.get(hostId)?.delete(repoRoot); }
  dropRepos(hostId: string, except: string | null): void {
    const repos = this.repos(hostId);
    for (const repoRoot of repos.keys()) if (repoRoot !== except) repos.delete(repoRoot);
  }
  /** The host reported a change: nothing counts as live any more. */
  expire(hostId: string): void {
    const good = this.good(hostId), repos = this.repos(hostId);
    if (good) this.goodByHost.set(hostId, { snap: good.snap });
    for (const [repoRoot, { snap }] of repos) repos.set(repoRoot, { snap });
  }

  /** One entry for each host, because storage limits the size of an entry. The index lists them, and the others are removed. */
  private save(hostId: string): void {
    this.saveHost(hostId);
    this.oldFormatHosts.delete(hostId);
    this.queue.add(STORAGE.snapshotIndex, () => {
      const known = [...this.goodByHost.keys()], kept = known.slice(-MAX_PERSISTED_HOSTS);
      for (const gone of new Set([...this.storedHosts, ...known])) if (!kept.includes(gone)) this.queue.add(snapshotHostStorageKey(gone), () => REMOVE_STORED);
      for (const old of this.oldFormatHosts) if (kept.includes(old)) this.saveHost(old);
      this.oldFormatHosts.clear();
      if (this.hasOldFormat) this.queue.add(STORAGE.snapshot, () => REMOVE_STORED);
      this.hasOldFormat = false;
      return this.storedHosts = kept;
    });
  }
  private saveHost(hostId: string): void {
    this.queue.add(snapshotHostStorageKey(hostId), () => {
      const good = this.good(hostId), pruned = good && pruneSnapshotForPersistence(good.snap);
      if (pruned === null) this.onTooLarge(hostId);
      return pruned === undefined ? KEEP_STORED : (pruned ?? REMOVE_STORED);
    });
  }

  async readStored(storage: StoredState): Promise<void> {
    const read = (key: string) => storage.get(key).catch(() => null);
    const [index, oldFormat] = await Promise.all([read(STORAGE.snapshotIndex), read(STORAGE.snapshot)]);
    const hosts = Array.isArray(index) ? [...new Set(index.filter((host): host is string => typeof host === "string" && host.trim() !== ""))].slice(-MAX_PERSISTED_HOSTS) : [];
    this.storedHosts = hosts;
    const stored = await Promise.all(hosts.map(async (host) => [host, await read(snapshotHostStorageKey(host))] as const));
    const seeded = new Set(stored.filter(([host, raw]) => this.seed(host, raw)).map(([host]) => host));
    this.hasOldFormat = isPlainObject(oldFormat);
    for (const [host, raw] of Object.entries(isPlainObject(oldFormat) ? oldFormat : {})) if (!seeded.has(host) && this.seed(host, raw)) this.oldFormatHosts.add(host);
  }
  private seed(hostId: string, raw: unknown): boolean {
    if (!isPlainObject(raw) || !isValidCachedSnap(raw)) return false;
    const snap: V1PanelSnapshot = { ...calibrateCachedSnapshot(raw, PLUGIN_VERSION), persistPruned: true }, repos = this.repos(hostId);
    if (!this.last(hostId)) this.lastByHost.set(hostId, snap);
    if (!this.good(hostId)) this.goodByHost.set(hostId, { snap });
    if (snap.repoRoot && !repos.has(snap.repoRoot)) repos.set(snap.repoRoot, { snap });
    return true;
  }

  private repos(hostId: string): Map<string, GoodSnapshot> {
    const repos = this.reposByHost.get(hostId) ?? new Map<string, GoodSnapshot>();
    this.reposByHost.set(hostId, repos);
    return repos;
  }
}
