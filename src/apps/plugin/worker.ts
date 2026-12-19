import { existsSync } from "node:fs";
import type { OrcaWorkerApi } from "orca/worker";
import { clearDelegationProbeCache } from "../../adapters/probe/index.js";
import { isPlainObject as isObj } from "../../kernel/utils.js";
import type { WorktreeBadgeConfig } from "../../kernel/worktree-badge.js";
import { DiagnosticRingBuffer, HostTimingTracker } from "./diagnostics.js";
import { toHostKey } from "./host-key.js";
import { detectRuntimeLocale, isLocalePreference, isSupportedLocale, resolveLocale, type SupportedLocale } from "./i18n/index.js";
import {
  activateSyncTerminals, clearSyncTerminals, compareSemver, copyToSystemClipboard, discoverOrcaCliHostsAsync,
  ensureLocalCliAutoInstalled, fetchLatestReleaseTag, inspectLocalOwlGatePluginAsync, listInstalledOrcaAgentsAsync,
  listModelsViaOrca, normalizeVersion, PLUGIN_VERSION, repairStaleManagedLocalCliShim, updateLocalOwlGatePluginAsync,
  type OrcaCliHostEntry,
} from "./orca-env.js";
import type {
  PolicyTestView, V1ActionResult, V1GuidanceStatusResponse, V1ModelsListResponse, V1PanelSnapshot,
  V1QuotasListResponse, V1UpdatePluginResult,
} from "./v1-panel-service.js";
import { createWorktreeIndex } from "./worktree-index.js";
import {
  createCliAutoUpdateController, isEnvCliAutoUpdateDisabled, LATEST_RELEASE_TTL_MS, type CliAutoUpdateBreakerEntry,
} from "./worker/cli-auto-update.js";
import { registerConfigHandlers } from "./worker/handlers-config.js";
import { registerDelegationHandlers } from "./worker/handlers-delegation.js";
import { registerNavigationAndEventHandlers, registerToolBeforeHook } from "./worker/handlers-events.js";
import { createQuotaFetcher, registerOpsHandlers } from "./worker/handlers-ops.js";
import { createHostHelpers } from "./worker/hosts.js";
import { createSnapshotHelpers } from "./worker/snapshots.js";
import { createStorageHelpers } from "./worker/storage.js";
import {
  activeWorkerCleanups, STORAGE,
  type CachedGuidanceEntry, type CachedModelEntry, type CachedQuotaEntry, type CachedScopedPolicy,
  type CoalescedPersistSlot, type ConfigWriteLane, type GoodSnapEntry, type PluginWorkerDeps,
  type SwitchWriteLane, type WorkerContext, type WorkerHostHelpers, type WorkerMutableState,
  type WorkerSnapshotHelpers, type WorkerStorageHelpers,
} from "./worker/types.js";
import { errText, mergeGlobalIntoRepoPolicy, mergeModelCatalogWithCache } from "./worker/utils.js";

export { mergeGlobalIntoRepoPolicy, mergeModelCatalogWithCache, type PluginWorkerDeps };

export function createPluginWorker(deps: PluginWorkerDeps = {}): (orca: OrcaWorkerApi) => void {
  return (orca: OrcaWorkerApi): void => {
    activateSyncTerminals();

    const envIdByName = new Map<string, string>(), runtimeIdByName = new Map<string, string>();
    const hostFetchSeq = new Map<string, number>();
    const workerDisposables: Array<{ dispose(): void }> = [];
    const nowFn = deps.now ?? Date.now;
    const state: WorkerMutableState = {
      workspaceChangedSeq: 0,
      localWorkspaceSeq: 0,
      workerDisposed: false,
      diagDirty: false,
      cacheHydrated: false,
      activeHostExplicitlySet: false,
      diagFlushTimer: null,
      agentStatusTimer: null,
      wsIndexRefreshTimer: null,
      statusBarTickTimer: null,
      localAgentsCache: null,
      cacheHydratePromise: null,
      latestRemoteVersion: null,
      latestRemoteCheckedAtMs: null,
      installedPluginInfo: null,
      pluginApprovalCommand: null,
      cliAutoUpdateEnabled: true,
      cliAutoUpdateExplicitlySet: false,
      cliAutoUpdateEnvDisabled: isEnvCliAutoUpdateDisabled(deps.env ?? process.env),
      localShimRepairPending: false,
      activeHostId: "local",
      lastStatusBarKey: "",
      lastFocusedWorkspaceId: null,
      cachedHostEntries: [],
      hostDiscoveryIssue: undefined,
      currentLocale: detectRuntimeLocale(),
      localeExplicitlySet: false,
    };

    let storage!: WorkerStorageHelpers;
    let hosts!: WorkerHostHelpers;
    let snapshots!: WorkerSnapshotHelpers;
    let fetchHostQuotas!: WorkerContext["fetchHostQuotas"];
    let cliAutoUpdateCtrl!: Pick<WorkerContext, "runInstallCliSingleflight" | "maybeTriggerCliAutoUpdate" | "maybeRepairLocalCliShim" | "schedulePairedAutoUpdateChecks">;

    const ctx: WorkerContext = {
      orca,
      deps,
      on: orca.panels.handle.bind(orca.panels),
      state,
      localDbOpts: deps.v1DbPath ? { v1DbPath: deps.v1DbPath } : {},
      envIdByName,
      runtimeIdByName,
      discoveredEnvNames: new Set<string>(),
      knownHostEntryByKey: new Map<string, OrcaCliHostEntry>(),
      repoOverrideByHost: new Map<string, Map<string, boolean>>(),
      selectedRepoByHost: new Map<string, string>(),
      activeWorkspaceByHost: new Map<string, string>(),
      configWriteLanes: new Map<string, ConfigWriteLane>(),
      pauseWriteLanes: new Map<string, SwitchWriteLane<boolean>>(),
      badgeWriteLanes: new Map<string, SwitchWriteLane<WorktreeBadgeConfig>>(),
      lastRemoteBgRefreshAtByHost: new Map<string, number>(),
      pendingRemoteBgRefreshHosts: new Set<string>(),
      remoteBgRefreshTimers: new Map<string, ReturnType<typeof setTimeout>>(),
      watchedInFlightHosts: new Set<string>(),
      modelCacheByHost: new Map<string, CachedModelEntry>(),
      guidanceCacheByHost: new Map<string, CachedGuidanceEntry>(),
      quotaCacheByHost: new Map<string, CachedQuotaEntry>(),
      inFlightQuotas: new Map<string, Promise<V1QuotasListResponse>>(),
      lastSnapshotByHost: new Map<string, V1PanelSnapshot>(),
      goodHostSnap: new Map<string, GoodSnapEntry>(),
      goodRepoSnap: new Map<string, GoodSnapEntry>(),
      lastScopedPolicyByHostRepo: new Map<string, CachedScopedPolicy>(),
      inFlightSnapshot: new Map<string, Promise<V1PanelSnapshot>>(),
      inFlightModels: new Map<string, Promise<V1ModelsListResponse>>(),
      inFlightGuidance: new Map<string, Promise<V1GuidanceStatusResponse>>(),
      inFlightPolicyTest: new Map<string, Promise<PolicyTestView>>(),
      inFlightCliInstall: new Map<string, Promise<V1ActionResult>>(),
      inFlightPluginUpdate: new Map<string, Promise<V1UpdatePluginResult>>(),
      cliAutoUpdateBreakerByHost: new Map<string, CliAutoUpdateBreakerEntry>(),
      cliAutoUpdateDeferredHosts: new Set<string>(),
      policyTestCache: new Map<string, { readonly atMs: number; readonly result: PolicyTestView }>(),
      policyTestCacheGenByHost: new Map<string, number>(),
      hostFetchSeq,
      hostPlatformById: new Map<string, string>(),
      execDiagSeqByHost: new Map<string, number>(),
      hostBackoff: new Map(),
      persistSlots: new Map<string, CoalescedPersistSlot>(),
      workerDisposables,
      liveTerminalBySessionId: new Map(),
      diagBuffer: new DiagnosticRingBuffer(150),
      timingTracker: new HostTimingTracker(20),
      wtIdx: createWorktreeIndex(() => ctx.storage.enqueuePersist(STORAGE.wtIndex, () => ctx.wtIdx.toPayload())),
      nowFn,
      existsSyncFn: deps.existsSync ?? existsSync,
      discoverHostsFn: deps.discoverHosts ?? ((opts) => discoverOrcaCliHostsAsync(undefined, opts)),
      listModelsFn: deps.listModels ?? ((env) => listModelsViaOrca(env, undefined, undefined, {
        hostApi: orca.host,
        envId: env ? (envIdByName.get(env.toLowerCase()) ?? null) : null,
        runtimeId: env ? (runtimeIdByName.get(env.toLowerCase()) ?? null) : null,
      })),
      installLocalCliFn: deps.installLocalCli ?? (() => ensureLocalCliAutoInstalled()),
      repairLocalCliShimFn: deps.repairLocalCliShim ?? (deps.autoRepairLocalCliShim ? () => repairStaleManagedLocalCliShim() : null),
      listInstalledAgentsFn: deps.listInstalledAgents ?? (() => listInstalledOrcaAgentsAsync()),
      fetchLatestTagFn: deps.fetchLatestReleaseTag ?? (() => fetchLatestReleaseTag()),
      inspectLocalPluginFn: deps.inspectLocalPlugin ?? (() => inspectLocalOwlGatePluginAsync()),
      updateLocalPluginFn: deps.updateLocalPlugin ?? ((pluginKey) => updateLocalOwlGatePluginAsync(pluginKey)),
      copyClipboardFn: deps.copyToClipboard ?? ((text) => copyToSystemClipboard(text)),
      trackDisposable: (d: unknown): void => {
        if (d && typeof d === "object" && typeof (d as { dispose?: unknown }).dispose === "function") workerDisposables.push(d as { dispose(): void });
      },
      isObsoleteWsReq: (wsSeq?: number): boolean => wsSeq !== undefined && wsSeq !== state.workspaceChangedSeq,
      bumpLocalFetchSeq: (): void => { hostFetchSeq.set("local", (hostFetchSeq.get("local") ?? 0) + 1); },
      resolveTargetHost: (hostId?: string) => toHostKey(hostId ?? state.activeHostId),
      isFresh: (atMs: number | undefined, ttlMs: number): boolean => atMs !== undefined && nowFn() - atMs >= 0 && nowFn() - atMs < ttlMs,
      freshMeta: (nowIso: string) => ({ refreshedAt: nowIso, lastSuccessAt: nowIso, dataStale: false, hostError: null }),
      latestCliVer: () => (state.latestRemoteVersion && compareSemver(state.latestRemoteVersion, PLUGIN_VERSION) > 0 ? state.latestRemoteVersion : PLUGIN_VERSION),
      lo: (locale: SupportedLocale = state.currentLocale) => ({ locale }),
      reqLocale: (req?: { readonly locale?: string | null }): SupportedLocale => (isSupportedLocale(req?.locale) ? req.locale : state.currentLocale),
      get storage() { return storage; },
      get hosts() { return hosts; },
      get snapshots() { return snapshots; },
      get fetchHostQuotas() { return fetchHostQuotas; },
      get runInstallCliSingleflight() { return cliAutoUpdateCtrl.runInstallCliSingleflight; },
      get maybeTriggerCliAutoUpdate() { return cliAutoUpdateCtrl.maybeTriggerCliAutoUpdate; },
      get maybeRepairLocalCliShim() { return cliAutoUpdateCtrl.maybeRepairLocalCliShim; },
      get schedulePairedAutoUpdateChecks() { return cliAutoUpdateCtrl.schedulePairedAutoUpdateChecks; },
    };

    // Attach all helpers synchronously before registering cleanups, boot tasks, hooks, handlers, or events.
    storage = createStorageHelpers(ctx);
    hosts = createHostHelpers(ctx);
    snapshots = createSnapshotHelpers(ctx);
    fetchHostQuotas = createQuotaFetcher(ctx);
    cliAutoUpdateCtrl = createCliAutoUpdateController(ctx);

    activeWorkerCleanups.add(async () => {
      if (state.agentStatusTimer !== null) { clearTimeout(state.agentStatusTimer); state.agentStatusTimer = null; }
      if (state.wsIndexRefreshTimer !== null) { clearTimeout(state.wsIndexRefreshTimer); state.wsIndexRefreshTimer = null; }
      if (state.statusBarTickTimer !== null) { clearTimeout(state.statusBarTickTimer); state.statusBarTickTimer = null; }
      clearDelegationProbeCache();
      for (const timer of ctx.remoteBgRefreshTimers.values()) clearTimeout(timer);
      ctx.remoteBgRefreshTimers.clear();
      ctx.pendingRemoteBgRefreshHosts.clear();
      while (workerDisposables.length > 0) {
        try { workerDisposables.pop()!.dispose(); } catch {}
      }
      await Promise.all([ctx.storage.flushDiagToStorage(), ctx.storage.flushPendingPersists()]);
      state.workerDisposed = true;
    });

    const cliAutoUpdateReady = orca.storage.get(STORAGE.cliAutoUpdate).then((saved) => {
      if (!state.cliAutoUpdateExplicitlySet && typeof saved === "boolean") state.cliAutoUpdateEnabled = saved;
    }).catch(() => {});
    const latestReleaseReady = orca.storage.get(STORAGE.latestReleaseCache).then((saved) => {
      if (isObj(saved)) {
        const ver = typeof saved["version"] === "string" ? normalizeVersion(saved["version"]) : null;
        const checkedAt = typeof saved["checkedAtMs"] === "number" && Number.isFinite(saved["checkedAtMs"]) ? saved["checkedAtMs"] : null;
        if (ver && !state.latestRemoteVersion) state.latestRemoteVersion = ver;
        if (checkedAt !== null && state.latestRemoteCheckedAtMs === null) state.latestRemoteCheckedAtMs = checkedAt;
      }
    }).catch(() => {});
    void ctx.hosts.refreshWorkspaceIndex();
    void Promise.all([ctx.storage.ensureCacheHydrated(), cliAutoUpdateReady]).then(async () => {
      if (state.workerDisposed) return;
      const entries = await ctx.hosts.discoverHostEntries(false);
      if (state.workerDisposed) return;
      void ctx.hosts.warmUnindexedPairedHosts(entries);
      if (deps.autoSyncCli && !state.cliAutoUpdateEnvDisabled && state.cliAutoUpdateEnabled) {
        ctx.schedulePairedAutoUpdateChecks(entries);
      }
    }).catch(() => {});
    if (ctx.repairLocalCliShimFn) {
      void cliAutoUpdateReady.then(() => {
        if (state.workerDisposed || state.cliAutoUpdateEnvDisabled || !state.cliAutoUpdateEnabled) return;
        return ctx.maybeRepairLocalCliShim();
      }).catch((err) => ctx.storage.logDiag({ level: "warn", event: "localCli.repair", hostId: "local", detail: errText(err) }));
    }
    if (deps.autoCheckLatestRelease) {
      void latestReleaseReady.then(async () => {
        if (state.workerDisposed) return;
        const fresh = state.latestRemoteCheckedAtMs !== null && ctx.isFresh(state.latestRemoteCheckedAtMs, LATEST_RELEASE_TTL_MS);
        let latestVer = state.latestRemoteVersion;
        if (!fresh) {
          const latestRes = await ctx.fetchLatestTagFn().catch(() => ({ ok: false as const }));
          const parsed = latestRes.ok && latestRes.tag ? normalizeVersion(latestRes.tag) : null;
          if (parsed && !state.workerDisposed) {
            latestVer = parsed;
            state.latestRemoteVersion = parsed;
            state.latestRemoteCheckedAtMs = nowFn();
            void orca.storage.set(STORAGE.latestReleaseCache, { version: parsed, checkedAtMs: state.latestRemoteCheckedAtMs }).catch(() => {});
          }
        }
        if (latestVer && compareSemver(latestVer, PLUGIN_VERSION) > 0 && !state.workerDisposed) {
          if (!state.installedPluginInfo) {
            const info = await ctx.inspectLocalPluginFn().catch(() => null);
            if (info) state.installedPluginInfo = info;
          }
          const activeSnap = ctx.lastSnapshotByHost.get(state.activeHostId) ?? ctx.goodHostSnap.get(state.activeHostId)?.snap;
          if (activeSnap && !state.workerDisposed) {
            ctx.orca.panels.post("v1.snapshot.updated", ctx.snapshots.decorateSnapshot(activeSnap, false, false));
          }
        }
      }).catch(() => {});
    }
    const activeHostReady = orca.storage.get(STORAGE.activeHost).then((saved) => {
      if (!state.activeHostExplicitlySet && typeof saved === "string" && saved.trim()) state.activeHostId = toHostKey(saved);
    }).catch(() => {});
    const localeReady = orca.storage.get(STORAGE.locale).then((saved) => {
      if (state.localeExplicitlySet) return;
      if (isObj(saved)) {
        const pref = isLocalePreference(saved["preference"]) ? saved["preference"] : "auto";
        const savedResolved = typeof saved["locale"] === "string" ? saved["locale"] : undefined;
        state.currentLocale = resolveLocale(pref, savedResolved ?? detectRuntimeLocale());
      } else if (typeof saved === "string" && saved.trim()) {
        state.currentLocale = resolveLocale(saved, detectRuntimeLocale());
      }
    }).catch(() => {});
    if (orca.host.has?.("statusBar.update")) {
      void Promise.all([activeHostReady, localeReady, ctx.storage.ensureCacheHydrated()]).then(async () => {
        if (state.workerDisposed) return;
        ctx.storage.syncStatusBar(ctx.lastSnapshotByHost.get(state.activeHostId) ?? ctx.goodHostSnap.get(state.activeHostId)?.snap ?? null);
        if (state.activeHostId === "local") await ctx.snapshots.buildSnapshotForHost({ maxAgeMs: 1_500 }).catch(() => {});
      });
    }

    registerToolBeforeHook(ctx);
    registerOpsHandlers(ctx);
    registerConfigHandlers(ctx);
    registerDelegationHandlers(ctx);
    registerNavigationAndEventHandlers(ctx);
  };
}

export async function deactivate(): Promise<void> {
  const cleanups = [...activeWorkerCleanups];
  activeWorkerCleanups.clear();
  await Promise.allSettled(cleanups.map((fn) => Promise.resolve(fn())));
  await clearSyncTerminals({ deactivate: true });
}

export default createPluginWorker({ autoRepairLocalCliShim: true, autoSyncCli: true, autoCheckLatestRelease: true });
