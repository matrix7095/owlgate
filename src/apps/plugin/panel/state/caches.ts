import { type Atom, read, set } from "orca";
import { normRepoPathKey } from "../../../../kernel/path-key.js";
import { calibrateCachedSnapshot, isPluginVersionMismatched, pruneSnapshotForPersistence } from "../../snapshot-persist.js";
import { isValidPanelSnap, isValidPolicySummary } from "../../views/checks.js";
import type { PolicySummaryView } from "../../views/policy.js";
import type { V1PanelSnapshot } from "../../views/snapshot.js";
import { GLOBAL_SCOPE } from "../policy/draft.js";
import { type CachedPolicy, guidanceCacheAtom, modelsCacheAtom, oldSnapshotCacheAtom, overlaySnapshotAtom, policyCacheAtom, quotasCacheAtom, snapshotAtom, snapshotCacheAtom, storedSnapshotAtom } from "./atoms.js";
import { curHost, isHostSnap, snapshotTime } from "./reads.js";

const MAX_HOSTS = 6, MAX_POLICIES = 16;

/** Keeps the entries that were written last. */
class Cache<V> {
  constructor(private readonly store: Atom<Record<string, V>>, private readonly max: number, private readonly isUsable: (value: V) => boolean = () => true) {}
  get(key: string): V | undefined {
    const value = read(this.store)[key];
    return value && this.isUsable(value) ? value : undefined;
  }
  set(key: string, value: V): void { set(this.store, Object.fromEntries([...Object.entries(read(this.store)).filter(([other]) => other !== key), [key, value] as const].slice(-this.max))); }
  drop(matches: (key: string) => boolean): void {
    const entries = Object.entries(read(this.store)), kept = entries.filter(([key]) => !matches(key));
    if (kept.length !== entries.length) set(this.store, Object.fromEntries(kept));
  }
}
export const snapshotCache = new Cache(snapshotCacheAtom, MAX_HOSTS, ({ snapshot }) => isValidPanelSnap(snapshot));
export const guidanceCache = new Cache(guidanceCacheAtom, MAX_HOSTS);
export const modelsCache = new Cache(modelsCacheAtom, MAX_HOSTS);
export const quotasCache = new Cache(quotasCacheAtom, MAX_HOSTS);
const policyCache = new Cache(policyCacheAtom, MAX_POLICIES, ({ policy }) => isValidPolicySummary(policy));

/** Names the policy of a scope on a host. */
export const scopedCacheKey = (hostId: string, scopeKey: string): string => `${hostId}\0${scopeKey === GLOBAL_SCOPE ? GLOBAL_SCOPE : normRepoPathKey(scopeKey)}`;
export const forgetPolicy = (hostId: string, scopeKey: string): void => policyCache.drop((key) => key === scopedCacheKey(hostId, scopeKey));
/** The policy of every project contains values of the global one. */
export const forgetRepoPolicies = (hostId: string): void => policyCache.drop((key) => key.startsWith(`${hostId}\0`) && key !== scopedCacheKey(hostId, GLOBAL_SCOPE));
export function rememberPolicy(hostId: string, scopeKey: string, policy: PolicySummaryView | undefined, fetchedAtMs = Date.now()): void {
  if (policy && policy.source !== "error") policyCache.set(scopedCacheKey(hostId, scopeKey), { policy, fetchedAtMs });
}
export const cachedPolicyRaw = (hostId: string, scopeKey: string): CachedPolicy | undefined => read(policyCacheAtom)[scopedCacheKey(hostId, scopeKey)];
/** The policy that is known for a scope. The snapshot has the global one too. */
export function findPolicy(hostId: string, scopeKey: string, snap: V1PanelSnapshot | null = null): CachedPolicy | null {
  const known = policyCache.get(scopedCacheKey(hostId, scopeKey)), policy = scopeKey === GLOBAL_SCOPE && isHostSnap(snap, hostId) ? snap.globalPolicy : undefined;
  if (known) return known;
  return snap && policy && policy.source !== "error" && isValidPolicySummary(policy) ? { policy, fetchedAtMs: snapshotTime(snap) || 0 } : null;
}

/** Writes what the panel shows, and a small copy for the next start. */
export function writeSnapshot(snap: V1PanelSnapshot): void {
  set(snapshotAtom, { value: snap });
  set(storedSnapshotAtom, pruneSnapshotForPersistence(snap));
}
/** Older versions stored whole snapshots there. Orca limits the size of the store. */
export function dropOldStores(): void {
  const old = read(oldSnapshotCacheAtom), stored = read(storedSnapshotAtom), memory = read(snapshotAtom)?.value;
  if (old && typeof old === "object" && Object.keys(old).length > 0) set(oldSnapshotCacheAtom, {});
  if (stored && (!isValidPanelSnap(stored) || isPluginVersionMismatched(stored))) set(storedSnapshotAtom, null);
  if (memory && !isValidPanelSnap(memory)) set(snapshotAtom, { value: null });
}
/** Changes a value in every copy of the snapshot of a host. */
export function patchSnapshots(hostId: string, patch: (snap: V1PanelSnapshot) => V1PanelSnapshot, isShown = curHost() === hostId): void {
  const overlay = read(overlaySnapshotAtom), memory = read(snapshotAtom), stored = read(storedSnapshotAtom), cached = snapshotCache.get(hostId);
  if (isShown && isHostSnap(overlay, hostId)) set(overlaySnapshotAtom, patch(overlay));
  if (isShown && isHostSnap(memory?.value, hostId)) writeSnapshot(patch(memory.value));
  else if (isShown && !memory && isHostSnap(stored, hostId) && !isPluginVersionMismatched(stored)) set(storedSnapshotAtom, pruneSnapshotForPersistence(patch(calibrateCachedSnapshot(stored))));
  if (cached) snapshotCache.set(hostId, { ...cached, snapshot: patch(cached.snapshot) });
}
