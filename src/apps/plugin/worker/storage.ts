import { isPlainObject as isObj } from "../../../kernel/utils.js";
import { formatDiagnosticReport, type DiagnosticLogEntry } from "../diagnostics.js";
import {
  computeNextStatusBarTick, deriveStatusBarUpdate, hasConfiguredDelegationScript, STATUSBAR_SCRIPT_POLL_MS,
} from "../host-capabilities.js";
import { stopStatusWatch } from "../orca-env/status-forward.js";
import { parseHostKey } from "../host-key.js";
import { callHost } from "../host-rpc.js";
import { m } from "../i18n/index.js";
import { normRepoPathKey, normalizeVersion, PLUGIN_VERSION, type ModelOptionView } from "../orca-env.js";
import type { PolicyScope } from "../policy-scope-store.js";
import { AGENT_LABELS as LOCAL_AGENT_NAMES, isValidCachedSnap, isValidPolicySummary } from "../policy-utils.js";
import { calibrateCachedSnapshot, pruneSnapshotForPersistence, utf8ByteLength } from "../snapshot-persist.js";
import {
  policyHasRepoOverride,
  type GuidanceStatusPayload, type HostOptionView, type PolicySummaryView, type V1ModelsListResponse, type V1PanelSnapshot,
} from "../v1-panel-service.js";
import {
  DIAG_FLUSH_MS, GLOBAL_SCOPE_KEY, MAX_PERSISTED_HOSTS, MAX_SCOPED_REPOS, MODEL_TTL_MS,
  STORAGE, type CachedModelEntry, type CachedScopedPolicy, type CoalescedPersistSlot, type ModelsFetchRes,
  type PersistedHostPolicies, type WorkerContext, type WorkerStorageHelpers,
} from "./types.js";
import { eachObj, mergeModelCatalogWithCache, policyTestCacheKey, scopedPolicyKey, unrefTimer } from "./utils.js";

const SKIP_PERSIST = Symbol("SKIP_PERSIST");
const CLEAR_PERSIST = Symbol("CLEAR_PERSIST");
export const snapshotHostStorageKey = (hostId: string): string => `${STORAGE.snapshotHostPrefix}${hostId}`;

export function createStorageHelpers(ctx: WorkerContext): WorkerStorageHelpers {
  let legacySnapshotBlobPresent = false;
  const migratedLegacyHosts = new Set<string>();
  let persistedHostIndex: string[] = [];
  const clearStatusBarTickTimer = (): void => {
    if (ctx.state.statusBarTickTimer !== null) {
      clearTimeout(ctx.state.statusBarTickTimer);
      ctx.state.statusBarTickTimer = null;
    }
  };
  const syncStatusBar = (snap: V1PanelSnapshot | null): void => {
    clearStatusBarTickTimer();
    if (!ctx.orca.host.has?.("statusBar.update")) return;
    const nowMs = ctx.nowFn();
    const activeWtPath = snap ? (ctx.activeWorkspaceByHost.get(snap.hostId) ?? snap.repoRoot) : null;
    const payload = deriveStatusBarUpdate(snap, activeWtPath, ctx.state.currentLocale, nowMs);
    const key = `${payload.text ?? ""}\0${payload.tone ?? ""}\0${payload.tooltip ?? ""}\0${payload.icon ?? ""}\0${payload.visible ?? ""}`;
    if (key !== ctx.state.lastStatusBarKey) {
      ctx.state.lastStatusBarKey = key;
      void callHost(ctx.orca.host, "statusBar.update", payload).catch(() => {});
    }
    if (ctx.state.workerDisposed) return;
    const tick = computeNextStatusBarTick(snap, nowMs);
    if (tick.delayMs !== null) {
      const scheduledKind = tick.kind;
      const scheduledRefreshScript = tick.refreshScript === true;
      const scheduledHostId = snap?.hostId ?? ctx.state.activeHostId;
      ctx.state.statusBarTickTimer = setTimeout(() => {
        ctx.state.statusBarTickTimer = null;
        if (ctx.state.workerDisposed) return;
        const tickNowMs = ctx.nowFn();
        if (tickNowMs <= nowMs) return;
        if (ctx.state.activeHostId !== scheduledHostId) return;
        const curSnap = ctx.lastSnapshotByHost.get(scheduledHostId) ?? ctx.goodHostSnap.get(scheduledHostId)?.snap ?? null;
        const nextKind = computeNextStatusBarTick(curSnap, tickNowMs).kind;
        syncStatusBar(curSnap);
        if (!curSnap || nextKind === null) return;
        const kindChanged = scheduledKind !== null && nextKind !== scheduledKind;
        const liveAt = ctx.goodHostSnap.get(scheduledHostId)?.liveAt;
        const refMs = typeof curSnap.refreshedAt === "string" ? Date.parse(curSnap.refreshedAt) : Number.NaN;
        const lastRefreshMs = typeof liveAt === "number" && Number.isFinite(liveAt)
          ? liveAt
          : (Number.isFinite(refMs) ? refMs : nowMs);
        const scriptRefreshDue = scheduledRefreshScript
          && hasConfiguredDelegationScript(curSnap)
          && tickNowMs - lastRefreshMs >= STATUSBAR_SCRIPT_POLL_MS;
        if (curSnap.hostId === "local") {
          if (kindChanged || scriptRefreshDue) {
            void ctx.snapshots.pushSnapshotUpdate({ bypassScriptCache: true }).catch(() => {});
          }
        } else {
          const pairedNeedsRefresh =
            scriptRefreshDue
            || (kindChanged && (
              scheduledKind === "delegated_lease"
              || scheduledKind === "online_override"
              || hasConfiguredDelegationScript(curSnap)
            ));
          if (pairedNeedsRefresh) {
            ctx.snapshots.schedulePairedBackgroundStatusRefresh(curSnap.hostId);
          }
        }
      }, tick.delayMs);
      unrefTimer(ctx.state.statusBarTickTimer);
    }
  };

  const setActiveHost = (hostId?: string, repoRoot?: string | null): string => {
    const targetHost = ctx.resolveTargetHost(hostId);
    if (hostId !== undefined) ctx.state.activeHostExplicitlySet = true;
    if (targetHost !== ctx.state.activeHostId) {
      stopStatusWatch();
      const prevHost = ctx.state.activeHostId;
      ctx.state.activeHostId = targetHost;
      ctx.pendingRemoteBgRefreshHosts.delete(prevHost);
      const prevTimer = ctx.remoteBgRefreshTimers.get(prevHost);
      if (prevTimer !== undefined) { clearTimeout(prevTimer); ctx.remoteBgRefreshTimers.delete(prevHost); }
      void ctx.orca.storage.set(STORAGE.activeHost, targetHost).catch(() => {});
    }
    if (repoRoot) ctx.selectedRepoByHost.set(targetHost, repoRoot);
    syncStatusBar(ctx.lastSnapshotByHost.get(targetHost) ?? ctx.goodHostSnap.get(targetHost)?.snap ?? null);
    return targetHost;
  };

  const clearStorageKey = async (key: string): Promise<void> => {
    if (typeof ctx.orca.storage.delete === "function") {
      await ctx.orca.storage.delete(key);
    } else {
      await ctx.orca.storage.set(key, null);
    }
  };

  const drainPersistSlot = (key: string, slot: CoalescedPersistSlot): void => {
    if (slot.inFlight || !slot.pendingBuilder) return;
    const builder = slot.pendingBuilder;
    slot.pendingBuilder = null;
    const task = ensureCacheHydrated()
      .then(async () => {
        const payload = builder();
        if (payload === SKIP_PERSIST) return;
        try {
          if (payload === CLEAR_PERSIST) {
            await clearStorageKey(key);
          } else {
            await ctx.orca.storage.set(key, payload);
          }
        } catch (err) {
          let bytes = -1;
          try { bytes = payload === CLEAR_PERSIST ? 0 : utf8ByteLength(JSON.stringify(payload) ?? ""); } catch {}
          const msg = err instanceof Error ? err.message : String(err);
          logDiag({ level: "warn", event: "storage.persist.error", detail: `key=${key} bytes=${bytes} err=${msg}` });
          ctx.orca.log(`[owlgate] storage.set failed key=${key} bytes=${bytes}: ${msg}`);
        }
      })
      .catch((err) => {
        const msg = err instanceof Error ? err.message : String(err);
        logDiag({ level: "warn", event: "storage.persist.error", detail: `key=${key} err=${msg}` });
        ctx.orca.log(`[owlgate] storage persist failed key=${key}: ${msg}`);
      })
      .finally(() => {
        slot.inFlight = null;
        if (slot.pendingBuilder && !ctx.state.workerDisposed) drainPersistSlot(key, slot);
      });
    slot.inFlight = task;
  };

  const enqueuePersist = (key: string, buildPayload: () => unknown): void => {
    if (ctx.state.workerDisposed) return;
    let slot = ctx.persistSlots.get(key);
    if (!slot) ctx.persistSlots.set(key, (slot = { pendingBuilder: null, scheduled: false, inFlight: null }));
    slot.pendingBuilder = buildPayload;
    if (slot.scheduled || slot.inFlight) return;
    slot.scheduled = true;
    void Promise.resolve().then(() => {
      slot!.scheduled = false;
      if (!ctx.state.workerDisposed) drainPersistSlot(key, slot!);
    });
  };

  const flushPendingPersists = async (): Promise<void> => {
    for (const [key, slot] of ctx.persistSlots) {
      slot.scheduled = false;
      drainPersistSlot(key, slot);
    }
    while ([...ctx.persistSlots.values()].some((s) => s.inFlight !== null)) {
      await Promise.allSettled([...ctx.persistSlots.values()].map((s) => s.inFlight).filter((p): p is Promise<void> => p !== null));
    }
  };

  const boundedRecord = <V, O>(map: Map<string, V>, mapVal: (v: V) => O | null): Record<string, O> => {
    const out: Record<string, O> = {};
    let n = 0;
    for (const [k, v] of map) {
      if (n >= MAX_PERSISTED_HOSTS) break;
      const mapped = mapVal(v);
      if (mapped !== null) { out[k] = mapped; n += 1; }
    }
    return out;
  };

  const enqueueHostSnapshotPersist = (targetHostId: string): void => {
    enqueuePersist(snapshotHostStorageKey(targetHostId), () => {
      const entry = ctx.goodHostSnap.get(targetHostId);
      if (!entry) return SKIP_PERSIST;
      const pruned = pruneSnapshotForPersistence(entry.snap);
      if (pruned === null) {
        logDiag({ level: "warn", event: "storage.persist.skipped", hostId: targetHostId, detail: `key=${snapshotHostStorageKey(targetHostId)} reason=exceeds_byte_budget` });
        return CLEAR_PERSIST;
      }
      return pruned;
    });
  };

  const persistSnapshotCache = (hostId?: string): void => {
    if (hostId) {
      enqueueHostSnapshotPersist(hostId);
      migratedLegacyHosts.delete(hostId);
    } else {
      const keys = [...ctx.goodHostSnap.keys()].slice(-MAX_PERSISTED_HOSTS);
      for (const k of keys) {
        enqueueHostSnapshotPersist(k);
        migratedLegacyHosts.delete(k);
      }
    }
    enqueuePersist(STORAGE.snapshotIndex, () => {
      const allKeys = [...ctx.goodHostSnap.keys()];
      const kept = allKeys.slice(-MAX_PERSISTED_HOSTS);
      const keptSet = new Set(kept);
      const evicted = new Set<string>();
      for (const prev of persistedHostIndex) if (!keptSet.has(prev)) evicted.add(prev);
      for (const overflow of allKeys.slice(0, Math.max(0, allKeys.length - MAX_PERSISTED_HOSTS))) {
        if (!keptSet.has(overflow)) evicted.add(overflow);
      }
      for (const evictedId of evicted) {
        enqueuePersist(snapshotHostStorageKey(evictedId), () => CLEAR_PERSIST);
      }
      if (migratedLegacyHosts.size > 0) {
        for (const legacyHost of [...migratedLegacyHosts]) {
          migratedLegacyHosts.delete(legacyHost);
          if (keptSet.has(legacyHost)) enqueueHostSnapshotPersist(legacyHost);
        }
      }
      if (legacySnapshotBlobPresent) {
        legacySnapshotBlobPresent = false;
        enqueuePersist(STORAGE.snapshot, () => CLEAR_PERSIST);
      }
      persistedHostIndex = kept;
      return kept;
    });
  };
  const persistModelCache = () => enqueuePersist(STORAGE.model, () => boundedRecord(ctx.modelCacheByHost, (e) => (e.models.length === 0 && (e.error || e.warnings?.length) ? null : e)));
  const persistGuidanceCache = () => enqueuePersist(STORAGE.guidance, () => boundedRecord(ctx.guidanceCacheByHost, (e) => e));

  const persistScopedPolicyCache = () => enqueuePersist(STORAGE.scopedPolicy, () => {
    const byHost = new Map<string, { global?: CachedScopedPolicy; repos: Array<readonly [string, CachedScopedPolicy]> }>();
    for (const [k, entry] of ctx.lastScopedPolicyByHostRepo) {
      const sep = k.indexOf("\0");
      if (sep <= 0) continue;
      const hostId = k.slice(0, sep), scopePart = k.slice(sep + 1);
      let bucket = byHost.get(hostId);
      if (!bucket) { if (byHost.size >= MAX_PERSISTED_HOSTS) continue; byHost.set(hostId, (bucket = { repos: [] })); }
      if (scopePart === GLOBAL_SCOPE_KEY) bucket.global = entry;
      else if (scopePart) bucket.repos.push([scopePart, entry]);
    }
    const out: Record<string, PersistedHostPolicies> = {};
    for (const [hostId, b] of byHost) {
      const repos = Object.fromEntries(b.repos.sort((a, c) => c[1].fetchedAtMs - a[1].fetchedAtMs).slice(0, MAX_SCOPED_REPOS));
      out[hostId] = { ...(b.global ? { global: b.global } : {}), ...(Object.keys(repos).length ? { repos } : {}) };
    }
    return out;
  });

  const storeScopedPolicyCache = (hostId: string, scope: PolicyScope, repoRoot: string | null, policy: PolicySummaryView | undefined, persist = true): void => {
    if (!policy || policy.source === "error") return;
    const key = scopedPolicyKey(hostId, scope, repoRoot);
    if (!key) return;
    ctx.lastScopedPolicyByHostRepo.set(key, { policy, fetchedAtMs: ctx.nowFn() });
    if (persist) persistScopedPolicyCache();
  };

  const ensureCacheHydrated = (): Promise<void> =>
    (ctx.state.cacheHydratePromise ??= (async () => {
      try {
        const [storedIndex, storedLegacySnaps, storedModels, storedWtIndex, storedScoped, storedGuidance, storedAutoUpdate, storedLatestRelease] = await Promise.all(
          [
            STORAGE.snapshotIndex, STORAGE.snapshot, STORAGE.model, STORAGE.wtIndex, STORAGE.scopedPolicy, STORAGE.guidance,
            STORAGE.cliAutoUpdate, STORAGE.latestReleaseCache,
          ].map((k) => ctx.orca.storage.get(k).catch(() => null)),
        );
        if (!ctx.state.cliAutoUpdateExplicitlySet && typeof storedAutoUpdate === "boolean") {
          ctx.state.cliAutoUpdateEnabled = storedAutoUpdate;
        }
        if (isObj(storedLatestRelease)) {
          const ver = typeof storedLatestRelease["version"] === "string" ? normalizeVersion(storedLatestRelease["version"]) : null;
          const checkedAt = typeof storedLatestRelease["checkedAtMs"] === "number" && Number.isFinite(storedLatestRelease["checkedAtMs"]) ? storedLatestRelease["checkedAtMs"] : null;
          if (ver && !ctx.state.latestRemoteVersion) ctx.state.latestRemoteVersion = ver;
          if (checkedAt !== null && ctx.state.latestRemoteCheckedAtMs === null) ctx.state.latestRemoteCheckedAtMs = checkedAt;
        }
        ctx.wtIdx.hydrate(storedWtIndex);
        const hydrateSnap = (hostId: string, raw: unknown): boolean => {
          if (!isObj(raw)) return false;
          const s = raw as Partial<V1PanelSnapshot>;
          if (!isValidCachedSnap(s)) return false;
          const typed: V1PanelSnapshot = {
            ...calibrateCachedSnapshot(s, PLUGIN_VERSION),
            persistPruned: true,
          };
          if (!ctx.lastSnapshotByHost.has(hostId)) ctx.lastSnapshotByHost.set(hostId, typed);
          if (!ctx.goodHostSnap.has(hostId)) ctx.goodHostSnap.set(hostId, { snap: typed });
          if (typed.repoRoot && !ctx.goodRepoSnap.has(`${hostId}\0${typed.repoRoot}`)) ctx.goodRepoSnap.set(`${hostId}\0${typed.repoRoot}`, { snap: typed });
          return true;
        };
        const indexedHosts = Array.isArray(storedIndex)
          ? [...new Set(storedIndex.filter((h): h is string => typeof h === "string" && h.trim().length > 0))].slice(-MAX_PERSISTED_HOSTS)
          : [];
        persistedHostIndex = [...indexedHosts];
        const hydratedFromPerHost = new Set<string>();
        if (indexedHosts.length > 0) {
          const perHostValues = await Promise.all(
            indexedHosts.map((hostId) => ctx.orca.storage.get(snapshotHostStorageKey(hostId)).catch(() => null)),
          );
          indexedHosts.forEach((hostId, i) => {
            if (hydrateSnap(hostId, perHostValues[i])) hydratedFromPerHost.add(hostId);
          });
        }
        if (isObj(storedLegacySnaps)) {
          legacySnapshotBlobPresent = true;
          eachObj(storedLegacySnaps, (hostId, raw) => {
            if (hydratedFromPerHost.has(hostId)) return;
            if (hydrateSnap(hostId, raw)) migratedLegacyHosts.add(hostId);
          });
        }
        eachObj(storedModels, (hostId, raw) => {
          if (ctx.modelCacheByHost.has(hostId) || typeof raw["atMs"] !== "number" || !Array.isArray(raw["models"])) return;
          const warnings = Array.isArray(raw["warnings"]) ? raw["warnings"].filter((w): w is string => typeof w === "string") : undefined;
          const error = typeof raw["error"] === "string" ? raw["error"] : undefined;
          ctx.modelCacheByHost.set(hostId, {
            atMs: raw["atMs"], ttlMs: typeof raw["ttlMs"] === "number" ? raw["ttlMs"] : MODEL_TTL_MS,
            models: raw["models"] as readonly ModelOptionView[], ...(warnings?.length ? { warnings } : {}), ...(error ? { error } : {}),
          });
        });
        const isValidScoped = (v: unknown): v is CachedScopedPolicy => isObj(v) && typeof v["fetchedAtMs"] === "number" && isValidPolicySummary(v["policy"]);
        eachObj(storedScoped, (hostId, rawHost) => {
          const h = rawHost as Partial<PersistedHostPolicies>, gKey = `${hostId}\0${GLOBAL_SCOPE_KEY}`;
          if (isValidScoped(h.global) && !ctx.lastScopedPolicyByHostRepo.has(gKey)) {
            ctx.lastScopedPolicyByHostRepo.set(gKey, h.global);
          }
          if (isObj(h.repos)) for (const [rr, e] of Object.entries(h.repos)) {
            const rKey = `${hostId}\0${rr}`;
            if (rr && isValidScoped(e) && !ctx.lastScopedPolicyByHostRepo.has(rKey)) {
              ctx.lastScopedPolicyByHostRepo.set(rKey, e);
            }
          }
        });
        eachObj(storedGuidance, (hostId, raw) => {
          if (!ctx.guidanceCacheByHost.has(hostId) && typeof raw["atMs"] === "number" && isObj(raw["status"])) {
            ctx.guidanceCacheByHost.set(hostId, { atMs: raw["atMs"], status: raw["status"] as unknown as GuidanceStatusPayload });
          }
        });
      } catch {} finally { ctx.state.cacheHydrated = true; }
    })());

  const storeModelCache = (targetHost: string, res: ModelsFetchRes): CachedModelEntry => {
    const merged = mergeModelCatalogWithCache(ctx.modelCacheByHost.get(targetHost)?.models ?? [], res);
    const hasWarn = Boolean(merged.error || merged.warnings?.length);
    const ttlMs = merged.models.length === 0 ? (hasWarn ? 0 : 15_000) : hasWarn ? 60_000 : MODEL_TTL_MS;
    const entry: CachedModelEntry = {
      atMs: ctx.nowFn(), ttlMs, models: merged.models,
      ...(merged.warnings?.length ? { warnings: merged.warnings } : {}),
      ...(merged.error ? { error: merged.error } : {}),
    };
    ctx.modelCacheByHost.set(targetHost, entry);
    if (merged.models.length > 0 || !hasWarn) persistModelCache();
    return entry;
  };

  const formatModelsRes = (hostId: string, res: ModelsFetchRes, cached?: boolean): V1ModelsListResponse => ({
    ok: res.models.length > 0 || !res.error, hostId, models: res.models,
    ...(cached !== undefined ? { cached } : {}), ...(res.warnings?.length ? { warnings: res.warnings } : {}), ...(res.error ? { error: res.error } : {}),
  });

  let hydration: Promise<void> | undefined;
  const ensureDiagHydrated = (): Promise<void> => hydration ??= (async () => {
    try {
      const stored = await ctx.orca.storage.get(STORAGE.diagLogs);
      if (Array.isArray(stored)) ctx.diagBuffer.seed([...stored, ...ctx.diagBuffer.list()]);
    } catch {}
  })();

  const flushDiagToStorage = async (): Promise<void> => {
    if (ctx.state.diagFlushTimer !== null) { clearTimeout(ctx.state.diagFlushTimer); ctx.state.diagFlushTimer = null; }
    if (!ctx.state.diagDirty) return;
    await ensureDiagHydrated();
    if (!ctx.state.diagDirty) return;
    ctx.state.diagDirty = false;
    await ctx.orca.storage.set(STORAGE.diagLogs, ctx.diagBuffer.list()).catch((err) => {
      const msg = err instanceof Error ? err.message : String(err);
      ctx.orca.log(`[owlgate] storage.set failed key=${STORAGE.diagLogs}: ${msg}`);
    });
  };

  const logDiag = (entry: Omit<DiagnosticLogEntry, "at" | "source"> & { readonly source?: DiagnosticLogEntry["source"] }): void => {
    ctx.diagBuffer.record({ source: entry.source ?? "worker", ...entry });
    ctx.state.diagDirty = true;
    if (ctx.state.diagFlushTimer !== null) clearTimeout(ctx.state.diagFlushTimer);
    ctx.state.diagFlushTimer = setTimeout(() => { ctx.state.diagFlushTimer = null; void flushDiagToStorage(); }, DIAG_FLUSH_MS);
    unrefTimer(ctx.state.diagFlushTimer);
  };

  const resolveLocalInstalledAgentsAsync = async (
    force = false,
    opts?: { readonly allowModelDerived?: boolean },
  ): Promise<readonly { readonly id: string; readonly name: string }[]> => {
    const allowModelDerived = opts?.allowModelDerived ?? true;
    if (
      !force
      && ctx.state.localAgentsCache
      && ctx.isFresh(ctx.state.localAgentsCache.atMs, MODEL_TTL_MS)
      && (allowModelDerived || !ctx.state.localAgentsCache.fromModelCatalog)
    ) {
      return ctx.state.localAgentsCache.agents;
    }
    if (!force && allowModelDerived) {
      const mc = ctx.modelCacheByHost.get("local");
      if (mc && mc.ttlMs > 0 && ctx.isFresh(mc.atMs, mc.ttlMs) && mc.models.length > 0 && !mc.error && !mc.warnings?.length) {
        const seen = new Set<string>(), derived: { readonly id: string; readonly name: string }[] = [];
        for (const mod of mc.models) {
          const id = mod.agent.trim().toLowerCase();
          if (id && !seen.has(id)) { seen.add(id); derived.push({ id, name: LOCAL_AGENT_NAMES[id] ?? mod.agent }); }
        }
        if (derived.length > 0) return (ctx.state.localAgentsCache = { atMs: ctx.nowFn(), agents: derived, fromModelCatalog: true }).agents;
      }
    }
    const agents = await ctx.listInstalledAgentsFn().catch(() => [] as readonly { readonly id: string; readonly name: string }[]);
    return (ctx.state.localAgentsCache = { atMs: ctx.nowFn(), agents, fromModelCatalog: false }).agents;
  };

  const describeHostConnection = (hostId: string): string => {
    const p = parseHostKey(hostId);
    return p.kind === "paired" ? m.common_paired_env({ envName: p.envName }, ctx.lo()) : m.common_local_cli({}, ctx.lo());
  };

  const buildHostDiagReport = (targetHost: string) => {
    const snap = ctx.lastSnapshotByHost.get(targetHost) ?? null;
    const entries = ctx.diagBuffer.list().filter((e) => !e.hostId || e.hostId === targetHost);
    return {
      entries,
      reportText: formatDiagnosticReport({
        generatedAt: new Date().toISOString(), pluginVersion: PLUGIN_VERSION, platform: process.platform, nodeVersion: process.version,
        activeHostId: targetHost, cliVersion: snap?.cliVersion ?? null,
        lastSuccessAt: snap?.timelineSyncedAt ?? snap?.lastSuccessAt ?? null,
        ...(snap ? { stale: Boolean(snap.dataStale || snap.persistPruned) } : {}),
        retryMs: Math.max(0, (ctx.hostBackoff.get(targetHost)?.nextRetryAtMs ?? 0) - ctx.nowFn()), entries,
      }),
    };
  };

  const buildConnectionStats = (hostId: string, hosts: readonly HostOptionView[], snap?: Pick<V1PanelSnapshot, "dataStale" | "hostError" | "lastSuccessAt" | "refreshedAt">) => {
    const hostEntry = hosts.find((h) => h.hostId === hostId);
    const platform = hostEntry?.platform ?? ctx.hostPlatformById.get(hostId) ?? (hostId === "local" ? process.platform : null);
    if (hostEntry?.platform) ctx.hostPlatformById.set(hostId, hostEntry.platform);
    if (hostId === "local") {
      const okMs = snap ? Date.parse(snap.lastSuccessAt ?? snap.refreshedAt) : ctx.nowFn();
      return { lastRoundTripMs: null, medianRoundTripMs: null, lastOkAt: Number.isFinite(okMs) ? okMs : null, lastError: snap?.hostError ?? null, spawnsPerCall: null, platform };
    }
    const stats = ctx.timingTracker.snapshot(hostId, { platform, transport: "orca_subprocess" });
    const snapHealthy = Boolean(snap && !snap.dataStale && !snap.hostError);
    const fallbackOk = stats.lastOkAt === null && snapHealthy ? Date.parse(snap!.lastSuccessAt ?? snap!.refreshedAt) : Number.NaN;
    return { ...stats, lastOkAt: stats.lastOkAt ?? (Number.isFinite(fallbackOk) ? fallbackOk : null), lastError: snapHealthy ? null : (stats.lastError ?? snap?.hostError ?? null) };
  };

  const recordRepoOverride = (hostId: string, repoRoot: string | null | undefined, pol?: PolicySummaryView) => {
    const hasOv = repoRoot ? policyHasRepoOverride(pol) : undefined;
    if (repoRoot && hasOv !== undefined) (ctx.repoOverrideByHost.get(hostId) ?? ctx.repoOverrideByHost.set(hostId, new Map()).get(hostId)!).set(repoRoot, hasOv);
  };

  const relatedRepoRootsFor = (hostId: string, repoRoot: string | null | undefined, extraRepos?: readonly { readonly path: string; readonly aliasPaths?: readonly string[] }[]): string[] => {
    if (!repoRoot) return [];
    const normTarget = normRepoPathKey(repoRoot);
    if (!normTarget) return [repoRoot];
    const out = new Set<string>([repoRoot]);
    const sources = [...(extraRepos ?? []), ...(ctx.lastSnapshotByHost.get(hostId)?.repos ?? []), ...(ctx.goodHostSnap.get(hostId)?.snap.repos ?? [])];
    for (const r of sources) {
      const matchesOwner = normRepoPathKey(r.path) === normTarget;
      const matchesAlias = Boolean(r.aliasPaths?.some((a) => normRepoPathKey(a) === normTarget));
      if (!matchesOwner && !matchesAlias) continue;
      out.add(r.path);
      for (const a of r.aliasPaths ?? []) out.add(a);
    }
    return [...out];
  };

  const isRepoFamilyWriteInFlight = (hostId: string, repoRoot: string | null | undefined, extraRepos?: readonly { readonly path: string; readonly aliasPaths?: readonly string[] }[]): boolean =>
    Boolean(ctx.configWriteLanes.get(`${hostId}\0global\0`)?.inFlight) ||
    relatedRepoRootsFor(hostId, repoRoot, extraRepos).some((p) => Boolean(ctx.configWriteLanes.get(`${hostId}\0repo\0${p}`)?.inFlight));

  const invalidatePolicyTestCache = (hostId: string, repoRoot?: string | null): void => {
    ctx.policyTestCacheGenByHost.set(hostId, (ctx.policyTestCacheGenByHost.get(hostId) ?? 0) + 1);
    if (repoRoot) {
      for (const p of relatedRepoRootsFor(hostId, repoRoot)) ctx.policyTestCache.delete(policyTestCacheKey(hostId, p));
      return;
    }
    const prefix = `${hostId}\0`;
    for (const k of [...ctx.policyTestCache.keys()]) if (k.startsWith(prefix)) ctx.policyTestCache.delete(k);
  };

  const invalidateRelatedRepoPolicyCaches = (hostId: string, targetRepoRoot: string | null | undefined, keepExact = false): void => {
    if (!targetRepoRoot) return;
    invalidatePolicyTestCache(hostId, targetRepoRoot);
    for (const p of relatedRepoRootsFor(hostId, targetRepoRoot)) {
      if (keepExact && p === targetRepoRoot) continue;
      ctx.goodRepoSnap.delete(`${hostId}\0${p}`);
      const k = scopedPolicyKey(hostId, "repo", p);
      if (k) ctx.lastScopedPolicyByHostRepo.delete(k);
    }
  };

  const setGuidanceCache = (hostId: string, status: GuidanceStatusPayload | null): void => {
    if (status) ctx.guidanceCacheByHost.set(hostId, { atMs: ctx.nowFn(), status });
    else ctx.guidanceCacheByHost.delete(hostId);
    persistGuidanceCache();
  };

  return {
    syncStatusBar, setActiveHost, enqueuePersist, flushPendingPersists, persistSnapshotCache, persistModelCache,
    persistGuidanceCache, persistScopedPolicyCache, storeScopedPolicyCache, ensureCacheHydrated, storeModelCache,
    formatModelsRes, ensureDiagHydrated, flushDiagToStorage, logDiag, resolveLocalInstalledAgentsAsync,
    describeHostConnection, buildHostDiagReport, buildConnectionStats, recordRepoOverride, relatedRepoRootsFor,
    isRepoFamilyWriteInFlight, invalidatePolicyTestCache, invalidateRelatedRepoPolicyCaches, setGuidanceCache,
  };
}
