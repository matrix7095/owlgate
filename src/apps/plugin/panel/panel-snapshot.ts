import { read, set } from "orca";
import { isValidPolicySummary } from "../policy-utils.js";
import { calibrateCachedSnapshot } from "../snapshot-persist.js";
import type { V1PanelSnapshot } from "../v1-panel-service.js";
import {
  clearRepoFallbackInvalidated, getOptimisticLanePolicy, hasOptimisticLanePolicy,
  isRepoFallbackInvalidated, scopedCacheKey,
} from "./config-save.js";
import { DEFAULT_BADGE_CFG } from "./guidance-card.js";
import {
  applyScopedHit, clearTimer, curHost, curScopeRaw, deleteRecordKey,
  displayOverlaySnapshotAtom, draftAtom, hostCache, isPanelVisible,
  isSettingsTabActive, isSnapValid, knownHostsAtom, lastFetchErrorAtom,
  liveSnapshotAtom, loadingAtom, lookupCachedScopedPolicy, parseSnapMs,
  pauseTrack, pendingScopeAtom, readDisplayedSnapshot, rememberScopedPolicy,
  resolveActiveScope, scheduleDelegationCountdownTick, scopedLoadingAtom, scopedMatches,
  scopedPolicyAtom, scopedPolicyCacheAtom, selectedRepoAtom, settingsScopeAtom,
  staleSnapshotAtom, syncDraftFromPolicy, syncEmptyWorktreePreview,
  syncKeepAliveTimer, timerRuntime, worktreeBadgeTrack, writeSnapshotAtoms,
} from "./panel-store.js";
import { traceSwitch } from "./sync-trace.js";
import { canonicalizeScopeKey, GLOBAL_SCOPE, sameScopePath } from "./policy-draft.js";

export function applySnapshot(
  next: V1PanelSnapshot,
  fromPush = false,
  opts: { readonly stale?: boolean; readonly fromCache?: boolean; readonly fromWorkerCache?: boolean } = {},
): void {
  let effectiveNext = opts.fromCache && !opts.fromWorkerCache ? calibrateCachedSnapshot(next) : next;
  const nextHost = effectiveNext.hostId || "local", hostEntry = effectiveNext.hosts?.find((h) => h.hostId === nextHost);
  const isPruned = Boolean(effectiveNext.persistPruned);
  const isStale = isPruned || (opts.stale ?? Boolean(!effectiveNext.cliMissing && (effectiveNext.dataStale || hostEntry?.stale)));
  const optGlobalPol = getOptimisticLanePolicy(scopedCacheKey(nextHost, GLOBAL_SCOPE));
  const optRepoPol = effectiveNext.repoRoot ? getOptimisticLanePolicy(scopedCacheKey(nextHost, effectiveNext.repoRoot)) : undefined;
  if (fromPush && !isStale && isSnapValid(effectiveNext)) {
    const pu = pauseTrack.optimistic.get(nextHost), pb = worktreeBadgeTrack.optimistic.get(nextHost);
    if (pu !== undefined) pauseTrack.rollback.set(nextHost, effectiveNext.paused);
    if (pb !== undefined) worktreeBadgeTrack.rollback.set(nextHost, effectiveNext.worktreeBadge ?? DEFAULT_BADGE_CFG);
    if (pu !== undefined || pb !== undefined || optGlobalPol || optRepoPol) {
      effectiveNext = {
        ...effectiveNext, ...(pu !== undefined ? { paused: pu } : {}),
        ...(pb !== undefined ? { worktreeBadge: pb } : {}),
        ...(optGlobalPol ? { globalPolicy: optGlobalPol } : {}), ...(optRepoPol ? { policy: optRepoPol } : {}),
      };
    }
  }
  const isOverlaySnap = Boolean(effectiveNext.overlay || effectiveNext.policyPlaceholder), snapIsValid = !isStale && isSnapValid(effectiveNext);
  if (!opts.fromCache && !isOverlaySnap && snapIsValid && !optGlobalPol) clearRepoFallbackInvalidated(nextHost);
  const parsedSnapAtMs = parseSnapMs(effectiveNext);
  const effectiveSnapAtMs = !opts.fromCache ? Date.now() : Number.isFinite(parsedSnapAtMs) ? parsedSnapAtMs : Date.now();
  if (snapIsValid) {
    if (effectiveNext.globalPolicy && !optGlobalPol) rememberScopedPolicy(nextHost, GLOBAL_SCOPE, effectiveNext.globalPolicy, effectiveSnapAtMs);
    if (!effectiveNext.policyPlaceholder && effectiveNext.repoRoot && effectiveNext.policy && !optGlobalPol && !optRepoPol) {
      const canonicalRepo = canonicalizeScopeKey(effectiveNext.repoRoot, effectiveNext.repos ?? [], effectiveNext.hiddenRepoPaths);
      for (const candidateScope of [effectiveNext.repoRoot, canonicalRepo]) {
        if (!candidateScope || candidateScope === GLOBAL_SCOPE) continue;
        const cKey = scopedCacheKey(nextHost, candidateScope), ex = read(scopedPolicyCacheAtom)[cKey];
        if (ex && (!isValidPolicySummary(ex.policy) || (ex.policy.hashes?.repo ?? null) !== (effectiveNext.policy.hashes?.repo ?? null) || (ex.policy.hashes?.global ?? null) !== (effectiveNext.policy.hashes?.global ?? null))) {
          deleteRecordKey(scopedPolicyCacheAtom, cKey);
        }
      }
    }
  }
  const prevCache = hostCache.get(nextHost);
  if (opts.fromCache) traceSwitch(nextHost, `display source=${opts.fromWorkerCache ? "worker" : "panel"} pruned=${isPruned} stale=${isStale} ageMs=${Number.isFinite(parsedSnapAtMs) ? Date.now() - parsedSnapAtMs : "-"}`);
  if (effectiveNext.hostDiscoveryIssue) hostCache.del(nextHost);
  else if (!isOverlaySnap) {
    if (!opts.fromCache && snapIsValid && !isPruned) hostCache.set(nextHost, { snapshot: effectiveNext, liveAtMs: Date.now() });
    // The host answered with data this plugin cannot use, so its older rows are obsolete. A failed connection is `isStale` and keeps them.
    else if (!opts.fromCache && !isStale && !effectiveNext.cliMissing && effectiveNext.hostError) hostCache.set(nextHost, { snapshot: effectiveNext, liveAtMs: null });
    else if (!prevCache || prevCache.liveAtMs === null) {
      const nextLiveAt = prevCache?.liveAtMs ?? (opts.fromCache && snapIsValid && !isPruned && Number.isFinite(parsedSnapAtMs) ? parsedSnapAtMs : null);
      if (!prevCache || !isPruned || prevCache.snapshot.persistPruned) {
        hostCache.set(nextHost, { snapshot: effectiveNext, liveAtMs: nextLiveAt });
      }
    }
  }
  if (fromPush && nextHost !== curHost()) return;
  clearTimer("loading");
  const prevSnap = readDisplayedSnapshot(), hostChanged = !prevSnap || prevSnap.hostId !== nextHost;
  const contextChanged = hostChanged || prevSnap.repoRoot !== effectiveNext.repoRoot;
  if (isOverlaySnap) set(displayOverlaySnapshotAtom, effectiveNext);
  else { set(displayOverlaySnapshotAtom, null); writeSnapshotAtoms(effectiveNext); }
  set(staleSnapshotAtom, isStale);
  set(liveSnapshotAtom, !isStale && !isPruned && opts.fromCache !== true && !effectiveNext.policyPlaceholder);
  if (!opts.fromCache || !isStale) set(lastFetchErrorAtom, null);
  timerRuntime.snapshotReceivedAtMs = Date.now();
  scheduleDelegationCountdownTick(effectiveNext, isStale);
  if (Array.isArray(effectiveNext.hosts) && effectiveNext.hosts.length > 0) set(knownHostsAtom, effectiveNext.hosts);
  if (effectiveNext.repoRoot) set(selectedRepoAtom, effectiveNext.repoRoot); else if (hostChanged) set(selectedRepoAtom, "");
  set(loadingAtom, false);
  if (timerRuntime.panelVisibleAtom) syncKeepAliveTimer(isPanelVisible());
  syncEmptyWorktreePreview();

  const rawScope = curScopeRaw(), { scopeKey: curScope, dirtyForRawScope } = resolveActiveScope(rawScope, effectiveNext, nextHost, hostChanged);
  const scopeRebound = curScope !== rawScope;
  if (scopeRebound) set(settingsScopeAtom, curScope);
  if (hasOptimisticLanePolicy(scopedCacheKey(nextHost, curScope))) return;
  if (contextChanged || scopeRebound) {
    if (!scopedMatches(read(scopedPolicyAtom), nextHost, curScope)) {
      const hit = lookupCachedScopedPolicy(nextHost, curScope, null);
      set(scopedPolicyAtom, hit ? { hostId: nextHost, scopeKey: curScope, policy: hit.policy } : null);
    }
    if (!dirtyForRawScope) set(pendingScopeAtom, null);
  }
  const draft = read(draftAtom);
  if (curScope === GLOBAL_SCOPE && effectiveNext.globalPolicy) {
    applyScopedHit(nextHost, GLOBAL_SCOPE, effectiveNext.globalPolicy, !hostChanged && !scopeRebound);
    return;
  }
  const curScoped = read(scopedPolicyAtom);
  if (scopedMatches(curScoped, nextHost, curScope)) {
    if (!dirtyForRawScope && (hostChanged || scopeRebound || !draft.dirty)) syncDraftFromPolicy(curScoped.policy, curScope, nextHost);
    return;
  }
  if (effectiveNext.policyPlaceholder) return;
  const repoMatches = curScope === GLOBAL_SCOPE || Boolean(!isRepoFallbackInvalidated(nextHost) && effectiveNext.repoRoot && sameScopePath(effectiveNext.repoRoot, curScope));
  if (repoMatches && !dirtyForRawScope && (contextChanged || scopeRebound || !draft.dirty) && !(isSettingsTabActive() && curScope === GLOBAL_SCOPE && read(scopedLoadingAtom))) {
    syncDraftFromPolicy(effectiveNext.policy, curScope, nextHost);
  }
}
