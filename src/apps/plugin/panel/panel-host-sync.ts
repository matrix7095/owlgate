import { env, plugin, read, set } from "orca";
import { m, resolveLocale } from "../i18n/index.js";
import { isValidPanelSnap as isValidCachedSnap } from "../policy-utils.js";
import { isPluginVersionMismatched } from "../snapshot-persist.js";
import type { V1ModelsListResponse, V1PanelSnapshot, V1WorkspaceHostResponse } from "../v1-panel-service.js";
import { CLOSED_PICKER } from "./candidate-editor.js";
import { IDLE_SCRIPT_TEST } from "./delegation-section.js";
import {
  hydrateScopeFromCache, hydrateSettingsAfterLiveSnap, hydrateSettingsSubTab,
  loadDiagnostics, loadGuidanceStatus, loadScopedPolicy, parseCatalogWarnings,
  refreshSnapshot, resolveWorktreeDisplayName, scheduleDelayedLoading, syncWorkerActiveHost,
} from "./panel-loaders.js";
import { closeReviewDrawer, drawerHost, toggleReviewDrawer } from "./review-drawer.js";
import { alias, traceSwitch } from "./sync-trace.js";
import { applySnapshot } from "./panel-snapshot.js";
import {
  activeWorktreeAtom, applyScopedHit, AUTO_FOLLOW_DEBOUNCE_MS,
  cachedDiagByHost, checkSeedAtom, clearAutoFollowRefresh, clearMemorySnapshotAtom, clearRemoteAgentRefresh,
  conflictRetryAtom, curHost, curLocale, curLocalePref, curScopeRaw, customTzModeAtom,
  diagStateAtom, displayOverlaySnapshotAtom, draftAtom, expandedStepAtom,
  followWorkspaceAtom, guidanceCache, guidanceStateAtom, hostCache, hostMenuOpenAtom, isFreshAge,
  invalidateNavigation, isHostSnap, isSettingsTabActive, isSnapValid, knownHostsAtom, lastFetchErrorAtom,
  leaseDrawerOpenAtom, liveSnapshotAtom, loadingAtom, lookupCachedScopedPolicy,
  modelsAtom, modelsCache, modelsStateAtom, noticeAtom, normalizeSettingsTab,
  overlayHostCacheForRepo, parseSnapMs, pendingHostAtom, pendingScopeAtom, returnScopeAtom, focusScopeAtom, persistedSnapshotAtom, pickerAtom,
  purgeLegacyPersistedHostCache, quotasCache, quotasStateAtom, readDisplayedSnapshot,
  readPersistedSnapshot, refreshingAtom, scopedLoadingAtom,
  scopedMatches, scopedPolicyAtom, scriptTestStateAtom, selectedHostAtom,
  selectedRepoAtom, selectedWorktreeAtom, seqs, setTimer, settingsScopeAtom,
  settingsTabAtom, SNAPSHOT_FRESHNESS_TTL_MS, snapshotAtom, staleSnapshotAtom,
  syncDraftFromPolicy, syncEmptyWorktreePreview, syncWorkerLocale, timerRuntime,
  type SettingsTab,
} from "./panel-store.js";
import { buildDraftFromPolicy, GLOBAL_SCOPE, sameScopePath } from "./policy-draft.js";

const CACHE_LOOKUP_MS = 800;

async function runPostHostSwitchSync(target: string, switchSeq: number, repoRoot: string | null, silent: boolean): Promise<void> {
  if (switchSeq !== seqs.hostSwitch || curHost() !== target) return;
  const liveSnap = await refreshSnapshot(repoRoot, false, { maxAgeMs: SNAPSHOT_FRESHNESS_TTL_MS, ...(silent ? { silent: true } : {}) });
  if (switchSeq !== seqs.hostSwitch || curHost() !== target || (repoRoot && !sameScopePath(read(selectedRepoAtom), repoRoot))) return;
  if (!isSettingsTabActive()) { if (read(scopedLoadingAtom)) set(scopedLoadingAtom, false); return; }
  const curScope = curScopeRaw(), liveReady = Boolean(liveSnap && !liveSnap.cliMissing && !liveSnap.dataStale);
  if (!liveReady) set(scopedLoadingAtom, false);
  else if (!(curScope === GLOBAL_SCOPE && liveSnap?.globalPolicy)) {
    const hit = lookupCachedScopedPolicy(target, curScope, liveSnap);
    const hasLoaded = curScope !== GLOBAL_SCOPE && scopedMatches(read(scopedPolicyAtom), target, curScope);
    if (!hit || !isFreshAge(hit.fetchedAtMs)) void loadScopedPolicy(curScope, { silent: Boolean(hit || hasLoaded), preserveDirty: true });
    else if (curScope !== GLOBAL_SCOPE) applyScopedHit(target, curScope, hit.policy, true);
    else set(scopedLoadingAtom, false);
  }
  hydrateSettingsSubTab(normalizeSettingsTab(read(settingsTabAtom)), target, false);
}

function scheduleAutoFollowRefresh(target: string, switchSeq: number, repoRoot: string | null, silent: boolean): void {
  clearAutoFollowRefresh();
  timerRuntime.pendingAutoFollowRefresh = { hostId: target, switchSeq, repoRoot, silent, awaitingCache: false };
  setTimer("autoFollow", () => {
    const pending = timerRuntime.pendingAutoFollowRefresh;
    timerRuntime.pendingAutoFollowRefresh = null;
    if (pending) void runPostHostSwitchSync(pending.hostId, pending.switchSeq, pending.repoRoot, pending.silent);
  }, AUTO_FOLLOW_DEBOUNCE_MS);
}

function setActiveWorktree(
  hostId: string, wtPath: string | null,
  info: { readonly workspaceId?: string | null; readonly repoRoot?: string | null; readonly displayName?: string | null; readonly branch?: string | null },
  curSnap?: V1PanelSnapshot | null,
): void {
  if (!wtPath) { set(activeWorktreeAtom, null); syncEmptyWorktreePreview(); return; }
  const snap = curSnap !== undefined ? curSnap : readDisplayedSnapshot();
  const hintSnap = snap?.hostId === hostId ? snap : (hostCache.get(hostId)?.snapshot ?? null);
  set(activeWorktreeAtom, {
    hostId, workspaceId: info.workspaceId ?? null, path: wtPath, repoRoot: info.repoRoot ?? null,
    displayName: resolveWorktreeDisplayName(wtPath, info.displayName, hintSnap),
    branch: info.branch ?? null,
  });
  syncEmptyWorktreePreview();
}

export function applyPassiveWorktree(wsHost: V1WorkspaceHostResponse | null | undefined): void {
  if (!wsHost?.hostId || wsHost.unresolved) return;
  const wtPath = wsHost.worktreePath ?? wsHost.repoRoot ?? null;
  if (wtPath) setActiveWorktree(wsHost.hostId, wtPath, wsHost);
}

function hydrateHostSubCaches(target: string, resetOnMiss: boolean): { readonly hasModels: boolean; readonly hasDiag: boolean } {
  const cModels = modelsCache.get(target);
  if (cModels) {
    if (resetOnMiss || read(modelsStateAtom).hostId !== target) {
      set(modelsAtom, cModels.models);
      set(modelsStateAtom, { hostId: target, loading: false, fetchedAt: cModels.fetchedAt, warnings: cModels.warnings, error: cModels.error });
    }
  } else if (resetOnMiss) {
    set(modelsAtom, []);
    set(modelsStateAtom, { hostId: null, loading: false, fetchedAt: null, warnings: [], error: null });
  }
  const cDiag = cachedDiagByHost.get(target);
  if (resetOnMiss) set(diagStateAtom, cDiag ? { hostId: target, loading: false, ...cDiag } : { hostId: target, loading: false, count: 0, warnCount: 0, reportText: "" });
  const cGuidance = guidanceCache.get(target);
  if (cGuidance) {
    if (resetOnMiss || read(guidanceStateAtom).hostId !== target) set(guidanceStateAtom, { hostId: target, loading: false, status: cGuidance.status, error: null });
  } else if (resetOnMiss) set(guidanceStateAtom, { hostId: null, loading: false, status: null, error: null });
  const cQuotas = quotasCache.get(target);
  if (cQuotas) {
    if (resetOnMiss || read(quotasStateAtom).hostId !== target) {
      set(quotasStateAtom, { hostId: target, loading: false, fetchedAt: cQuotas.fetchedAt, agents: cQuotas.agents, installedAgents: cQuotas.installedAgents ?? [], error: null });
    }
  } else if (resetOnMiss) {
    set(quotasStateAtom, { hostId: null, loading: false, fetchedAt: null, agents: [], installedAgents: [], error: null });
  }
  return { hasModels: Boolean(cModels), hasDiag: Boolean(cDiag) };
}

function finishFreshCacheHit(target: string, snap: V1PanelSnapshot, repoRoot: string | null | undefined, inSettings: boolean, sTab: SettingsTab, preserveDirty: boolean): void {
  if (repoRoot) set(selectedRepoAtom, repoRoot);
  set(loadingAtom, false);
  set(refreshingAtom, false);
  if (inSettings) { hydrateScopeFromCache(target, curScopeRaw(), snap, { preserveDirty }); hydrateSettingsSubTab(sTab, target, false); }
  else syncEmptyWorktreePreview();
}

export async function switchHost(
  nextHost: string,
  opts: {
    readonly manual?: boolean; readonly auto?: boolean; readonly workspaceId?: string | null;
    readonly repoRoot?: string | null; readonly worktreePath?: string | null;
    readonly displayName?: string | null; readonly branch?: string | null; readonly expectedLookupSeq?: number;
  } = {},
): Promise<void> {
  if (opts.expectedLookupSeq !== undefined && opts.expectedLookupSeq !== seqs.workspaceLookup) return;
  seqs.workspaceLookup += 1;
  const target = nextHost.trim() || "local", wtPath = opts.worktreePath ?? opts.repoRoot ?? null;
  const activeHost = curHost(), curSnap = readDisplayedSnapshot();
  const oldRepo = read(selectedRepoAtom) || curSnap?.repoRoot;
  const moved = Boolean(opts.auto && opts.repoRoot && (!oldRepo || !sameScopePath(opts.repoRoot, oldRepo)));
  const oldWt = read(activeWorktreeAtom);
  traceSwitch(target, `switch #${seqs.hostSwitchApplied + 1} via=${opts.auto ? "workspace" : "picker"} host=${activeHost === target ? "same" : "changed"} from=${oldWt ? alias(oldWt.hostId, oldWt.path) : "-"} to=${alias(target, wtPath)} repo=${alias(target, opts.repoRoot)}`);
  if (opts.auto && target !== activeHost && read(draftAtom).dirty) {
    set(noticeAtom, { tone: "warning", text: m.notice_host_switch_paused({}, { locale: curLocale() }) });
    return;
  }
  seqs.hostSwitchApplied += 1;
  if (target !== activeHost) { closeReviewDrawer(); invalidateNavigation(); }
  const prevPendingRefresh = timerRuntime.pendingAutoFollowRefresh;
  clearAutoFollowRefresh();
  if (opts.auto) setActiveWorktree(target, wtPath, opts, curSnap);

  if (target === activeHost && curSnap?.hostId === target) {
    const hasPendingRefresh = Boolean(prevPendingRefresh && prevPendingRefresh.hostId === target && prevPendingRefresh.switchSeq === seqs.hostSwitch);
    const superseded = moved && read(refreshingAtom) && !hasPendingRefresh;
    if (superseded) {
      ++seqs.snapshot;
      set(refreshingAtom, false);
    }
    const readSeq = seqs.snapshot;
    let handledPendingRefresh = false;
    const preservePendingRefresh = (repoRootForSync: string | null): void => {
      if (!prevPendingRefresh) return;
      if (opts.manual) void runPostHostSwitchSync(target, prevPendingRefresh.switchSeq, repoRootForSync, prevPendingRefresh.silent);
      else if (prevPendingRefresh.awaitingCache) timerRuntime.pendingAutoFollowRefresh = { hostId: target, switchSeq: prevPendingRefresh.switchSeq, repoRoot: repoRootForSync, silent: prevPendingRefresh.silent, awaitingCache: true };
      else scheduleAutoFollowRefresh(target, prevPendingRefresh.switchSeq, repoRootForSync, prevPendingRefresh.silent);
    };
    const resetScopePending = (nextSc: string) => { set(pendingScopeAtom, null); set(settingsScopeAtom, nextSc); set(scopedPolicyAtom, null); set(scopedLoadingAtom, true); };
    const deferOrRun = (repoRoot: string, run: () => void) => {
      if (hasPendingRefresh && prevPendingRefresh) { ++seqs.scoped; preservePendingRefresh(repoRoot); handledPendingRefresh = true; }
      else run();
    };
    if (opts.auto && opts.repoRoot) {
      set(selectedRepoAtom, opts.repoRoot);
      const curScope = curScopeRaw();
      if (isSettingsTabActive() && curScope !== GLOBAL_SCOPE && !read(draftAtom).dirty) {
        const isHiddenTarget = Boolean(curSnap.hiddenRepoPaths?.some((h) => sameScopePath(h, opts.repoRoot!)));
        const aliasedRepo = curSnap.repos?.find((r) => r.aliasPaths?.some((a) => sameScopePath(a, opts.repoRoot!)));
        if (isHiddenTarget) {
          set(pendingScopeAtom, null); set(settingsScopeAtom, GLOBAL_SCOPE);
          if (curSnap.globalPolicy) applyScopedHit(target, GLOBAL_SCOPE, curSnap.globalPolicy);
          else { set(scopedPolicyAtom, null); set(scopedLoadingAtom, true); if (!hasPendingRefresh) void loadScopedPolicy(GLOBAL_SCOPE); else ++seqs.scoped; }
        } else if (aliasedRepo) {
          const sameProj = sameScopePath(curScope, aliasedRepo.path) || Boolean(aliasedRepo.aliasPaths?.some((a) => sameScopePath(a, curScope)));
          const curScoped = read(scopedPolicyAtom);
          const loaded = Boolean(sameProj && !read(scopedLoadingAtom) && curScoped?.hostId === target && sameScopePath(curScoped.scopeKey, aliasedRepo.path));
          if (hasPendingRefresh && prevPendingRefresh) {
            if (!loaded) { resetScopePending(opts.repoRoot); ++seqs.scoped; }
            preservePendingRefresh(opts.repoRoot); handledPendingRefresh = true;
          } else if (!loaded) {
            resetScopePending(opts.repoRoot);
            const reqScopedSeq = ++seqs.scoped;
            void refreshSnapshot(opts.repoRoot, false).then((liveSnap) => {
              if (curHost() !== target || reqScopedSeq !== seqs.scoped) return;
              const rs = curScopeRaw();
              if (liveSnap && !liveSnap.cliMissing && !liveSnap.dataStale && isSettingsTabActive()) {
                if (rs === GLOBAL_SCOPE) { if (!liveSnap.globalPolicy) void loadScopedPolicy(GLOBAL_SCOPE); else set(scopedLoadingAtom, false); }
                else void loadScopedPolicy(rs);
              } else set(scopedLoadingAtom, false);
            });
          } else void refreshSnapshot(opts.repoRoot, false);
        } else if (!sameScopePath(curScope, opts.repoRoot)) {
          set(pendingScopeAtom, null); set(settingsScopeAtom, opts.repoRoot);
          const hit = lookupCachedScopedPolicy(target, opts.repoRoot, curSnap);
          if (hit) {
            applyScopedHit(target, opts.repoRoot, hit.policy);
            deferOrRun(opts.repoRoot, () => { if (!isFreshAge(hit.fetchedAtMs)) void loadScopedPolicy(opts.repoRoot!, { silent: true, preserveDirty: true }); });
          } else {
            set(scopedPolicyAtom, null); set(scopedLoadingAtom, true);
            deferOrRun(opts.repoRoot, () => void loadScopedPolicy(opts.repoRoot!));
          }
        }
      }
    }
    if (hasPendingRefresh && prevPendingRefresh && !handledPendingRefresh) preservePendingRefresh(opts.repoRoot ?? prevPendingRefresh.repoRoot ?? null);
    if (target !== "local" && !hasPendingRefresh && readSeq === seqs.snapshot && !read(refreshingAtom)) {
      const stale = read(staleSnapshotAtom) || curSnap.persistPruned || curSnap.dataStale || curSnap.hostError;
      if (stale || superseded || (moved && !isFreshAge(hostCache.get(target)?.liveAtMs ?? null))) {
        set(refreshingAtom, true);
        if (opts.manual) await runPostHostSwitchSync(target, seqs.hostSwitch, opts.repoRoot ?? oldRepo ?? null, true);
        else scheduleAutoFollowRefresh(target, seqs.hostSwitch, opts.repoRoot ?? oldRepo ?? null, true);
      }
    }
    return;
  }

  const switchSeq = ++seqs.hostSwitch, seq = ++seqs.snapshot;
  const inSettings = isSettingsTabActive(), sTab = normalizeSettingsTab(read(settingsTabAtom));
  const syncAutoRepoScope = Boolean(opts.auto && inSettings && curScopeRaw() !== GLOBAL_SCOPE && !read(draftAtom).dirty && opts.repoRoot);
  const nextScope = syncAutoRepoScope && opts.repoRoot ? opts.repoRoot : GLOBAL_SCOPE;
  set(pendingHostAtom, null); set(returnScopeAtom, null); set(focusScopeAtom, null);
  set(selectedHostAtom, target); set(displayOverlaySnapshotAtom, null); set(selectedRepoAtom, opts.repoRoot ?? "");
  clearRemoteAgentRefresh(); timerRuntime.lastRemoteRefreshAtMs = 0;
  syncWorkerActiveHost(target, opts.repoRoot);
  set(settingsScopeAtom, nextScope); set(pendingScopeAtom, null); set(scopedLoadingAtom, syncAutoRepoScope);
  set(scopedPolicyAtom, null); set(noticeAtom, null); set(conflictRetryAtom, null); set(lastFetchErrorAtom, null);
  set(draftAtom, { ...read(draftAtom), dirty: false, baseline: null }); set(pickerAtom, CLOSED_PICKER);
  set(expandedStepAtom, null); set(selectedWorktreeAtom, null);
  set(leaseDrawerOpenAtom, false); set(scriptTestStateAtom, IDLE_SCRIPT_TEST); set(customTzModeAtom, false);
  syncEmptyWorktreePreview();
  const { hasModels, hasDiag } = hydrateHostSubCaches(target, true);

  const panelCachedEntry = hostCache.get(target);
  traceSwitch(target, `cache #${switchSeq} source=panel hit=${Boolean(panelCachedEntry)} ageMs=${panelCachedEntry?.liveAtMs ? Date.now() - panelCachedEntry.liveAtMs : "-"}`);
  const repoPolicyMustMatch = Boolean(inSettings && nextScope !== GLOBAL_SCOPE && opts.repoRoot);
  const repoScopeOk = (s: V1PanelSnapshot) => !repoPolicyMustMatch || s.repoRoot === opts.repoRoot || Boolean(lookupCachedScopedPolicy(target, nextScope, null));
  const panelEntryFresh = Boolean(
    panelCachedEntry
    && !panelCachedEntry.snapshot.persistPruned
    && isFreshAge(panelCachedEntry.liveAtMs)
    && isSnapValid(panelCachedEntry.snapshot),
  );
  if (panelCachedEntry && panelEntryFresh && repoScopeOk(panelCachedEntry.snapshot)) {
    const displayedFresh = overlayHostCacheForRepo(target, panelCachedEntry.snapshot, opts.repoRoot);
    applySnapshot(displayedFresh, false, { stale: false, fromCache: true });
    finishFreshCacheHit(target, displayedFresh, opts.repoRoot, inSettings, sTab, false);
    return;
  }

  const warmSnap = panelCachedEntry && isSnapValid(panelCachedEntry.snapshot) ? panelCachedEntry.snapshot : null;
  const warmFresh = Boolean(warmSnap && panelEntryFresh);
  if (warmSnap) {
    const displayedWarm = overlayHostCacheForRepo(target, warmSnap, opts.repoRoot);
    applySnapshot(displayedWarm, false, { stale: !warmFresh, fromCache: true });
    if (opts.repoRoot) set(selectedRepoAtom, opts.repoRoot);
    set(loadingAtom, false); set(refreshingAtom, true);
    if (inSettings) hydrateScopeFromCache(target, curScopeRaw(), displayedWarm, { deferLoad: true });
  } else {
    set(staleSnapshotAtom, true); set(liveSnapshotAtom, false); set(refreshingAtom, true);
  }
  let effectiveSilentSync = Boolean(warmSnap);
  if (opts.auto) timerRuntime.pendingAutoFollowRefresh = { hostId: target, switchSeq, repoRoot: opts.repoRoot ?? null, silent: effectiveSilentSync, awaitingCache: true };

  const cacheStarted = Date.now();
  const needWorkerCache = !warmSnap || !warmFresh;
  const wantCachedModels = inSettings && sTab === "review" && !hasModels;
  const cachedReq = { hostId: target, ...(opts.repoRoot ? { repoRoot: opts.repoRoot } : {}), cachedOnly: true };
  let workerCached: V1PanelSnapshot | null = null, cachedModelsRes: V1ModelsListResponse | null = null;
  try {
    if (needWorkerCache && wantCachedModels) {
      [workerCached, cachedModelsRes] = await Promise.all([
        plugin.request<V1PanelSnapshot | null>("v1.snapshot", cachedReq, { timeoutMs: CACHE_LOOKUP_MS }).catch(() => null),
        plugin.request<V1ModelsListResponse | null>("v1.models.list", { hostId: target, cachedOnly: true }, { timeoutMs: CACHE_LOOKUP_MS }).catch(() => null),
      ]);
    } else if (needWorkerCache) {
      workerCached = await plugin.request<V1PanelSnapshot | null>("v1.snapshot", cachedReq, { timeoutMs: CACHE_LOOKUP_MS });
    } else if (wantCachedModels) {
      cachedModelsRes = await plugin.request<V1ModelsListResponse | null>("v1.models.list", { hostId: target, cachedOnly: true }, { timeoutMs: CACHE_LOOKUP_MS }).catch(() => null);
    }
  } catch { workerCached = null; }
  if (switchSeq !== seqs.hostSwitch || seq !== seqs.snapshot || curHost() !== target) return;
  traceSwitch(target, `cache #${switchSeq} source=worker hit=${Boolean(workerCached)} cacheMs=${Date.now() - cacheStarted}`);
  if (opts.auto && timerRuntime.pendingAutoFollowRefresh?.repoRoot && timerRuntime.pendingAutoFollowRefresh.repoRoot !== opts.repoRoot) {
    const pending = timerRuntime.pendingAutoFollowRefresh;
    scheduleAutoFollowRefresh(target, switchSeq, pending.repoRoot, pending.silent);
    return;
  }

  if (cachedModelsRes?.cached && Array.isArray(cachedModelsRes.models)) {
    const warnings = parseCatalogWarnings(cachedModelsRes), error = warnings.length > 0 ? warnings.join("; ") : null;
    modelsCache.set(target, { models: cachedModelsRes.models, fetchedAt: null, warnings, error });
    set(modelsAtom, cachedModelsRes.models);
    set(modelsStateAtom, { hostId: target, loading: false, fetchedAt: null, warnings, error });
  }
  if (needWorkerCache) {
    if (isHostSnap(workerCached, target)) {
      const warmMs = warmSnap ? (panelCachedEntry?.liveAtMs ?? parseSnapMs(warmSnap)) : Number.NaN;
      const workerMs = parseSnapMs(workerCached);
      const preferWorker = !warmSnap
        || Boolean(warmSnap.persistPruned && !workerCached.persistPruned)
        || !Number.isFinite(warmMs)
        || (Number.isFinite(workerMs) && workerMs >= warmMs);
      if (preferWorker) {
        const workerValid = isSnapValid(workerCached);
        const workerFresh = Boolean(workerValid && !workerCached.persistPruned && isFreshAge(workerMs));
        applySnapshot(workerCached, false, { stale: !workerFresh, fromCache: true, fromWorkerCache: true });
        if (workerFresh && !workerCached.overlay && !workerCached.policyPlaceholder && repoScopeOk(workerCached)) {
          clearAutoFollowRefresh();
          finishFreshCacheHit(target, workerCached, opts.repoRoot, inSettings, sTab, false);
          return;
        }
        if (opts.repoRoot) set(selectedRepoAtom, opts.repoRoot);
        set(loadingAtom, false);
        if (workerValid) { effectiveSilentSync = true; if (inSettings) hydrateScopeFromCache(target, curScopeRaw(), workerCached, { deferLoad: true }); }
      }
    } else if (!warmSnap) {
      set(displayOverlaySnapshotAtom, null); clearMemorySnapshotAtom(); scheduleDelayedLoading(seq, target);
    }
  }
  if (inSettings && sTab === "system") { if (!hasDiag) void loadDiagnostics(); void loadGuidanceStatus(); }
  if (opts.auto) {
    const finalRepo = timerRuntime.pendingAutoFollowRefresh?.hostId === target && timerRuntime.pendingAutoFollowRefresh.switchSeq === switchSeq
      ? timerRuntime.pendingAutoFollowRefresh.repoRoot : (opts.repoRoot ?? null);
    scheduleAutoFollowRefresh(target, switchSeq, finalRepo, effectiveSilentSync);
    return;
  }
  await runPostHostSwitchSync(target, switchSeq, opts.repoRoot ?? null, effectiveSilentSync);
}

export async function syncFollowWorkspaceNow(): Promise<void> {
  if (!read(followWorkspaceAtom)) return;
  const lookupSeq = ++seqs.workspaceLookup;
  try {
    const wsHost = await plugin.request<V1WorkspaceHostResponse | null>("v1.workspaceHost", {}, { timeoutMs: 5_000 });
    if (lookupSeq !== seqs.workspaceLookup || !read(followWorkspaceAtom)) return;
    if (wsHost?.hostId && !wsHost.unresolved && wsHost.workspaceId) {
      await switchHost(wsHost.hostId, {
        manual: false, auto: true, workspaceId: wsHost.workspaceId, repoRoot: wsHost.repoRoot, worktreePath: wsHost.worktreePath ?? wsHost.repoRoot ?? null,
        displayName: wsHost.displayName ?? null, branch: wsHost.branch ?? null, expectedLookupSeq: lookupSeq,
      });
    }
  } catch {}
}

function hydrateHostViewFromPluginCaches(hostId: string): void {
  purgeLegacyPersistedHostCache();
  const rawPersisted = read(persistedSnapshotAtom);
  if (rawPersisted && (!isValidCachedSnap(rawPersisted) || isPluginVersionMismatched(rawPersisted))) {
    set(persistedSnapshotAtom, null);
  }
  const memSnap = read(snapshotAtom);
  if (memSnap && !isValidCachedSnap(memSnap)) set(snapshotAtom, null);
  const persistedSnap = readPersistedSnapshot();
  const existingSnap = isHostSnap(memSnap, hostId)
    ? memSnap
    : isHostSnap(persistedSnap, hostId)
      ? persistedSnap
      : null;
  if (!existingSnap) {
    const cachedHost = hostCache.get(hostId);
    if (cachedHost) {
      const entryFresh = Boolean(
        !cachedHost.snapshot.persistPruned
        && isFreshAge(cachedHost.liveAtMs ?? parseSnapMs(cachedHost.snapshot))
        && isSnapValid(cachedHost.snapshot),
      );
      applySnapshot(cachedHost.snapshot, false, { stale: !entryFresh, fromCache: true });
    }
  } else {
    const existingFresh = Boolean(!existingSnap.persistPruned && isFreshAge(parseSnapMs(existingSnap)) && isSnapValid(existingSnap));
    if (!existingFresh) {
      set(staleSnapshotAtom, true);
      set(liveSnapshotAtom, false);
    }
    if (existingSnap.repoRoot && !read(selectedRepoAtom)) set(selectedRepoAtom, existingSnap.repoRoot);
    if (Array.isArray(existingSnap.hosts) && existingSnap.hosts.length > 0) set(knownHostsAtom, existingSnap.hosts);
    const curScope = curScopeRaw();
    if (!scopedMatches(read(scopedPolicyAtom), hostId, curScope)) {
      const hit = lookupCachedScopedPolicy(hostId, curScope, existingSnap);
      if (hit) {
        set(scopedPolicyAtom, { hostId, scopeKey: curScope, policy: hit.policy });
        if (!read(draftAtom).dirty) syncDraftFromPolicy(hit.policy, curScope, hostId);
      }
    }
  }
  hydrateHostSubCaches(hostId, false);
}

function applyCheckSeed(snap: V1PanelSnapshot | null): void {
  const seed = read(checkSeedAtom);
  if (!seed) return;
  if (seed.reviewDrawerOpen && snap && !drawerHost()) void toggleReviewDrawer(snap.hostId);
  if (seed.leaseDrawerOpen) set(leaseDrawerOpenAtom, true);
  if (seed.hostMenuOpen) set(hostMenuOpenAtom, true);
  if (seed.draftPatch) {
    const h = curHost(), sc = curScopeRaw(), cur = read(draftAtom);
    const pol = cur.baseline?.policy ?? (sc === GLOBAL_SCOPE ? (snap?.globalPolicy ?? snap?.policy) : snap?.policy) ?? null;
    const base = cur.baseline ? cur : (pol ? buildDraftFromPolicy(pol, sc, h) : cur);
    set(draftAtom, { ...base, ...seed.draftPatch, dirty: true, scope: sc });
  }
}

export async function initPanel(): Promise<void> {
  const initPref = curLocalePref();
  void syncWorkerLocale(initPref, resolveLocale(initPref, env?.locale));
  const initLookupSeq = ++seqs.workspaceLookup, initSwitchSeq = seqs.hostSwitchApplied;
  hydrateHostViewFromPluginCaches(curHost());
  let initRepoRoot: string | null = null;
  if (read(followWorkspaceAtom)) {
    try {
      const wsHost = await plugin.request<V1WorkspaceHostResponse | null>("v1.workspaceHost", {}, { timeoutMs: 5_000 });
      if (initSwitchSeq !== seqs.hostSwitchApplied) return;
      if (initLookupSeq === seqs.workspaceLookup && wsHost?.hostId && !wsHost.unresolved && wsHost.workspaceId) {
        if (read(followWorkspaceAtom)) {
          const hostChanged = wsHost.hostId !== curHost();
          if (hostChanged) { set(selectedHostAtom, wsHost.hostId); hydrateHostViewFromPluginCaches(wsHost.hostId); }
          if (wsHost.repoRoot) { initRepoRoot = wsHost.repoRoot; set(selectedRepoAtom, wsHost.repoRoot); }
          if (curScopeRaw() !== GLOBAL_SCOPE) { if (wsHost.repoRoot) set(settingsScopeAtom, wsHost.repoRoot); else if (hostChanged) set(settingsScopeAtom, GLOBAL_SCOPE); }
        }
        applyPassiveWorktree(wsHost);
      }
    } catch { if (initSwitchSeq !== seqs.hostSwitchApplied) return; }
  } else {
    void plugin.request<V1WorkspaceHostResponse | null>("v1.workspaceHost", {}, { timeoutMs: 5_000 })
      .then((wsHost) => { if (initLookupSeq === seqs.workspaceLookup) applyPassiveWorktree(wsHost); }).catch(() => {});
  }
  if (initSwitchSeq !== seqs.hostSwitchApplied) return;
  const initHost = curHost(), hostCached = hostCache.get(initHost);
  const persistedForHost = !hostCached ? (() => {
    const p = readPersistedSnapshot();
    return isHostSnap(p, initHost) ? p : null;
  })() : null;
  let cachedSnap: V1PanelSnapshot | null = hostCached?.snapshot ?? persistedForHost;
  let cachedFromWorker = false;
  const ageOf = (refMs: number) => (Number.isFinite(refMs) ? Date.now() - refMs : Number.POSITIVE_INFINITY);
  let cachedAgeMs = hostCached
    ? ageOf(hostCached.liveAtMs ?? parseSnapMs(hostCached.snapshot))
    : persistedForHost
      ? ageOf(parseSnapMs(persistedForHost))
      : Number.POSITIVE_INFINITY;
  const localCacheFresh = Boolean(
    cachedSnap
    && !cachedSnap.persistPruned
    && !cachedSnap.policyPlaceholder
    && isSnapValid(cachedSnap)
    && cachedAgeMs >= 0
    && cachedAgeMs < SNAPSHOT_FRESHNESS_TTL_MS,
  );
  if (cachedSnap && initRepoRoot && (!cachedSnap.repoRoot || !sameScopePath(cachedSnap.repoRoot, initRepoRoot))) {
    const preOverlay = overlayHostCacheForRepo(initHost, cachedSnap, initRepoRoot);
    applySnapshot(preOverlay, false, { stale: !localCacheFresh, fromCache: true });
    set(selectedRepoAtom, initRepoRoot);
  }
  if (!localCacheFresh) {
    try {
      const wc = await plugin.request<V1PanelSnapshot | null>("v1.snapshot", { hostId: initHost, ...(initRepoRoot ? { repoRoot: initRepoRoot } : {}), cachedOnly: true }, { timeoutMs: CACHE_LOOKUP_MS });
      if (initSwitchSeq !== seqs.hostSwitchApplied) return;
      if (curHost() === initHost && isHostSnap(wc, initHost)) {
        const wcAgeMs = ageOf(parseSnapMs(wc));
        const preferWorker = !cachedSnap
          || Boolean(cachedSnap.persistPruned && !wc.persistPruned)
          || !isSnapValid(cachedSnap)
          || wcAgeMs <= cachedAgeMs;
        if (preferWorker) {
          cachedSnap = wc;
          cachedAgeMs = wcAgeMs;
          cachedFromWorker = true;
        }
      }
    } catch { if (initSwitchSeq !== seqs.hostSwitchApplied) return; }
  }
  if (initSwitchSeq !== seqs.hostSwitchApplied || curHost() !== initHost) return;
  let silent = false;
  if (cachedSnap) {
    const displaySnap = overlayHostCacheForRepo(initHost, cachedSnap, initRepoRoot);
    const cachedValid = isSnapValid(displaySnap);
    const cachedIsFresh = Boolean(
      cachedValid && !displaySnap.persistPruned && cachedAgeMs >= 0 && cachedAgeMs < SNAPSHOT_FRESHNESS_TTL_MS,
    );
    applySnapshot(displaySnap, false, { stale: !cachedIsFresh, fromCache: true, ...(cachedFromWorker ? { fromWorkerCache: true } : {}) });
    if (initRepoRoot) set(selectedRepoAtom, initRepoRoot);
    if (cachedValid) {
      const repoPolicyMissing = Boolean(initRepoRoot && cachedSnap.repoRoot !== initRepoRoot && !lookupCachedScopedPolicy(initHost, initRepoRoot, null));
      if (cachedIsFresh && !cachedSnap.overlay && !displaySnap.policyPlaceholder && !repoPolicyMissing) {
        syncWorkerActiveHost(initHost, initRepoRoot ?? (read(selectedRepoAtom) || displaySnap.repoRoot || null));
        if (isSettingsTabActive()) { hydrateScopeFromCache(initHost, curScopeRaw(), displaySnap, { preserveDirty: true }); hydrateSettingsSubTab(normalizeSettingsTab(read(settingsTabAtom)), initHost, false); }
        applyCheckSeed(displaySnap);
        return;
      }
      silent = true;
    }
  }
  const liveSnap = await refreshSnapshot(curHost() === initHost ? (initRepoRoot ?? undefined) : undefined, false, silent ? { silent: true, maxAgeMs: SNAPSHOT_FRESHNESS_TTL_MS } : {});
  if (initSwitchSeq === seqs.hostSwitchApplied) {
    hydrateSettingsAfterLiveSnap(curHost(), liveSnap);
    applyCheckSeed(liveSnap ?? readDisplayedSnapshot());
  }
}
