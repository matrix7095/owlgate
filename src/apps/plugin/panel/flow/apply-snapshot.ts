import { read, set } from "orca";
import { calibrateCachedSnapshot } from "../../snapshot-persist.js";
import { isValidPolicySummary } from "../../views/checks.js";
import type { PolicySummaryView } from "../../views/policy.js";
import type { V1PanelSnapshot } from "../../views/snapshot.js";
import { canonicalizeScopeKey, GLOBAL_SCOPE, sameScopePath } from "../policy/draft.js";
import { draftAtom, fetchErrorAtom, knownHostsAtom, leaseDrawerAtom, liveSnapshotAtom, loadingAtom, overlaySnapshotAtom, pendingScopeAtom, scopedLoadingAtom, scopedPolicyAtom, selectedRepoAtom, settingsScopeAtom, staleSnapshotAtom } from "../state/atoms.js";
import { cachedPolicyRaw, findPolicy, forgetPolicy, rememberPolicy, snapshotCache, writeSnapshot } from "../state/caches.js";
import { autoUpdateSwitch, badgeSwitch, outdatedRepoPolicies, pauseSwitch, policyBeingSaved } from "../state/pending-writes.js";
import { curHost, curScope, isGoodSnap, isInSettings, isScopedPolicy, shownSnapshot, snapshotTime } from "../state/reads.js";
import { timers, visibility } from "../state/timers.js";
import { traceSwitch } from "../state/trace.js";
import { markReceived, runClock } from "./countdown.js";
import { globalIn, resetDraft, resolveScope, showPolicy } from "./draft.js";
import { syncEmptyPreview } from "./empty-preview.js";
import { syncKeepAlive } from "./keep-alive.js";

/** Takes in a snapshot: keeps it for its host, and shows it if it is about the selected host. */
export interface SnapshotOrigin {
  /** The worker sent it without a question from the panel, so it can be about any host and older than a choice of the owner. */ readonly isPush?: boolean;
  /** Absent when the host itself answered now. */ readonly cache?: "panel" | "worker";
  readonly isStale?: boolean;
}

const PLACEHOLDER_POLICY: PolicySummaryView = {
  source: "default", path: "", crossFamily: { reviewer: "prefer_cross", oracle: "prefer_cross" }, review: { arbitrate_after: 3, max_rounds: 6, rotate_after_rounds: 3, rotate_after_tokens: 400_000, timeout_minutes: 30 },
  quota: { agents: {} }, oracleCandidates: [], reviewerCandidates: [], rules: [],
};
/** Shows what is known of a host for a project that the snapshot is not about. */
export function snapshotForRepo(hostId: string, snap: V1PanelSnapshot, repoRoot: string | null): V1PanelSnapshot {
  if (!repoRoot || (snap.repoRoot && sameScopePath(snap.repoRoot, repoRoot))) return snap;
  const known = findPolicy(hostId, repoRoot);
  return known && known.policy.source !== "error" ? { ...snap, repoRoot, policy: known.policy, overlay: true } : { ...snap, repoRoot, policy: PLACEHOLDER_POLICY, overlay: true, policyPlaceholder: true };
}

const savedPolicies = (hostId: string, { repoRoot }: V1PanelSnapshot) => ({ global: policyBeingSaved(hostId, GLOBAL_SCOPE), repo: repoRoot ? policyBeingSaved(hostId, repoRoot) : null });
/** A push can be older than what the owner just changed. */
function keepOwnChanges(hostId: string, snap: V1PanelSnapshot): V1PanelSnapshot {
  const { global, repo } = savedPolicies(hostId, snap);
  return { ...badgeSwitch.keepChoice(hostId, pauseSwitch.keepChoice(hostId, snap)), ...(global ? { globalPolicy: global } : {}), ...(repo ? { policy: repo } : {}) };
}
const hashesOf = ({ hashes }: PolicySummaryView): string => JSON.stringify([hashes?.repo ?? null, hashes?.global ?? null]);
/** Drops the kept policy of a project if its files changed since. */
function checkKeptPolicies(hostId: string, snap: V1PanelSnapshot, readAtMs: number): void {
  const { repoRoot, policy, globalPolicy, repos, hiddenRepoPaths } = snap, { global, repo } = savedPolicies(hostId, snap);
  if (globalPolicy && !global) rememberPolicy(hostId, GLOBAL_SCOPE, globalPolicy, readAtMs);
  if (snap.policyPlaceholder || !repoRoot || !policy || global || repo) return;
  for (const scope of [repoRoot, canonicalizeScopeKey(repoRoot, repos ?? [], hiddenRepoPaths)]) {
    const kept = scope === GLOBAL_SCOPE ? undefined : cachedPolicyRaw(hostId, scope);
    if (kept && (!isValidPolicySummary(kept.policy) || hashesOf(kept.policy) !== hashesOf(policy))) forgetPolicy(hostId, scope);
  }
}
function keepSnapshot(hostId: string, snap: V1PanelSnapshot, isLive: boolean, isStale: boolean): void {
  const old = snapshotCache.get(hostId), isUsable = !isStale && isGoodSnap(snap), readAt = snapshotTime(snap);
  if (snap.hostDiscoveryIssue) snapshotCache.drop((key) => key === hostId);
  // A failed refresh leaves the last good rows available for browsing, but no longer actionable.
  else if (isLive && (isStale || snap.cliMissing)) snapshotCache.set(hostId, { snapshot: old?.snapshot ?? snap, liveAtMs: 0 });
  else if (snap.overlay || snap.policyPlaceholder) return;
  else if (isLive && isUsable) snapshotCache.set(hostId, { snapshot: snap, liveAtMs: Date.now() });
  // The host answered with data this plugin cannot use, so its older rows are obsolete. A failed connection is stale and keeps them.
  else if (isLive && !isStale && !snap.cliMissing && snap.hostError) snapshotCache.set(hostId, { snapshot: snap, liveAtMs: null });
  else if (!old || (old.liveAtMs === null && (!snap.persistPruned || old.snapshot.persistPruned))) snapshotCache.set(hostId, { snapshot: snap, liveAtMs: !isLive && isUsable && Number.isFinite(readAt) ? readAt : null });
}

/** True when the policy in the snapshot is the one of the open scope. */
function hasPolicyOf(scopeKey: string, { repoRoot, policyPlaceholder }: V1PanelSnapshot, hostId: string): boolean {
  if (policyPlaceholder) return false;
  if (scopeKey === GLOBAL_SCOPE) return false;
  return Boolean(!outdatedRepoPolicies.has(hostId) && repoRoot && sameScopePath(repoRoot, scopeKey));
}
/** Makes the settings follow the snapshot, but never replaces what the owner typed. */
function followSnapshot(hostId: string, snap: V1PanelSnapshot, hostChanged: boolean, repoChanged: boolean): void {
  const rawScope = curScope(), { scopeKey, isEdited } = resolveScope(rawScope, snap, hostId, hostChanged), isRenamed = scopeKey !== rawScope, isMoved = hostChanged || repoChanged || isRenamed;
  if (isRenamed) set(settingsScopeAtom, scopeKey);
  if (policyBeingSaved(hostId, scopeKey)) return;
  if (isMoved && !isScopedPolicy(read(scopedPolicyAtom), hostId, scopeKey)) {
    const known = findPolicy(hostId, scopeKey);
    set(scopedPolicyAtom, known ? { hostId, scopeKey, policy: known.policy } : null);
  }
  if (isMoved && !isEdited) set(pendingScopeAtom, null);
  const global = scopeKey === GLOBAL_SCOPE && !(isInSettings() && read(scopedLoadingAtom) && !snap.globalPolicy) ? globalIn(snap) : undefined;
  if (global) {
    showPolicy(hostId, GLOBAL_SCOPE, global, !hostChanged && !isRenamed);
    return;
  }
  const scoped = read(scopedPolicyAtom), isDirty = read(draftAtom).dirty;
  if (isScopedPolicy(scoped, hostId, scopeKey)) {
    if (!isEdited && (hostChanged || isRenamed || !isDirty)) resetDraft(scoped.policy, scopeKey, hostId);
    return;
  }
  if (hasPolicyOf(scopeKey, snap, hostId) && !isEdited && (isMoved || !isDirty)) resetDraft(snap.policy, scopeKey, hostId);
}

function closeInvalidDrawer(snap: V1PanelSnapshot, moved: boolean, isStale: boolean): void {
  const { repoRoot } = snap;
  const drawer = read(leaseDrawerAtom);
  if (drawer.isOpen && (moved || isStale || snap.hostError || snap.cliMissing ||
      (snap.delegation?.presence ?? snap.presence) === "resting" ||
      (drawer.scope === "repo" ? !repoRoot || snap.delegation?.enabled === false || snap.delegation?.reasonCode === "disabled_in_repo" : snap.globalPolicy?.delegation?.enabled === false))) {
    set(leaseDrawerAtom, { ...drawer, isOpen: false });
  }
}

function show(hostId: string, snap: V1PanelSnapshot, isLive: boolean, isStale: boolean): void {
  const before = shownSnapshot(), hostChanged = before?.hostId !== hostId, { hosts, repoRoot } = snap, isOverlay = Boolean(snap.overlay || snap.policyPlaceholder);
  closeInvalidDrawer(snap, hostChanged || before?.repoRoot !== repoRoot, isStale);
  timers.loading.stop();
  set(overlaySnapshotAtom, isOverlay ? snap : null);
  if (!isOverlay) writeSnapshot(snap);
  set(staleSnapshotAtom, isStale);
  set(liveSnapshotAtom, isLive && !isStale && !snap.policyPlaceholder);
  if (isLive || !isStale) set(fetchErrorAtom, null);
  markReceived();
  runClock(snap, isStale);
  if (Array.isArray(hosts) && hosts.length > 0) set(knownHostsAtom, hosts);
  if (repoRoot || hostChanged) set(selectedRepoAtom, repoRoot || "");
  set(loadingAtom, false);
  if (visibility.atom) syncKeepAlive();
  syncEmptyPreview();
  followSnapshot(hostId, snap, hostChanged, before?.repoRoot !== repoRoot);
}

function stale(snap: V1PanelSnapshot, hostId: string, isOld?: boolean): boolean {
  return Boolean(snap.persistPruned || (isOld ?? (!snap.cliMissing && (snap.dataStale || snap.hosts?.find((host) => host.hostId === hostId)?.stale))));
}
function keepRows(hostId: string, snap: V1PanelSnapshot): V1PanelSnapshot {
  const previous = snap.dataStale && snap.pipelines?.length === 0 ? snapshotCache.get(hostId)?.snapshot : null;
  return previous && previous.repoRoot === snap.repoRoot ? { ...snap, pipelines: previous.pipelines } : snap;
}
export function applySnapshot(next: V1PanelSnapshot, { isPush = false, cache, isStale: isOld }: SnapshotOrigin = {}): void {
  const raw = autoUpdateSwitch.keepChoice("*", cache === "panel" ? calibrateCachedSnapshot(next) : next, !cache), hostId = raw.hostId || "local", isLive = !cache, readAt = snapshotTime(raw);
  const selected = read(selectedRepoAtom);
  if (isPush && hostId === curHost() && selected && raw.repoRoot && !sameScopePath(selected, raw.repoRoot)) return;
  const isStale = stale(raw, hostId, isOld), isUsable = !isStale && isGoodSnap(raw);
  const snap = isPush && isUsable ? keepOwnChanges(hostId, raw) : keepRows(hostId, raw);
  if (isLive && isUsable && !snap.overlay && !snap.policyPlaceholder && !policyBeingSaved(hostId, GLOBAL_SCOPE)) outdatedRepoPolicies.delete(hostId);
  if (isUsable) checkKeptPolicies(hostId, snap, isLive || !Number.isFinite(readAt) ? Date.now() : readAt);
  if (cache) traceSwitch(hostId, `display source=${cache} pruned=${Boolean(snap.persistPruned)} stale=${isStale} ageMs=${Number.isFinite(readAt) ? Date.now() - readAt : "-"}`);
  keepSnapshot(hostId, snap, isLive, isStale);
  if (!isPush || hostId === curHost()) show(hostId, snap, isLive, isStale);
}
