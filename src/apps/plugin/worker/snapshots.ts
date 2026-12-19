import { clearDelegationProbeCache } from "../../../adapters/probe/index.js";
import { parseHostKey } from "../host-key.js";
import { m } from "../i18n/index.js";
import { compareSemver, invalidatePairedEnvRepos, normRepoPathKey, PLUGIN_VERSION, resolveLocalCliPath } from "../orca-env.js";
import { loadLocalScopedPolicy, type PolicyScope } from "../policy-scope-store.js";
import { buildPairedEnvSnapshot, loadRemoteScopedPolicy } from "../remote-host-service.js";
import {
  buildV1PanelSnapshot, emptyPolicySummary, type PluginUpdateView, type V1PanelSnapshot, type V1WorkspaceHostResponse,
} from "../v1-panel-service.js";
import { deriveCliAutoUpdateHostState } from "./cli-auto-update.js";
import {
  FAIL_COOLDOWN_MS, MAX_FAIL_BACKOFF_MS, MODEL_TTL_MS, REMOTE_BG_STATUS_COOLDOWN_MS,
  type GoodSnapEntry, type WorkerContext, type WorkerSnapshotHelpers,
} from "./types.js";
import { isCliOutdated, scopedPolicyKey, unrefTimer } from "./utils.js";

export function createSnapshotHelpers(ctx: WorkerContext): WorkerSnapshotHelpers {
  const withDiscoveryIssue = (snap: V1PanelSnapshot): V1PanelSnapshot =>
    ctx.state.hostDiscoveryIssue ? { ...snap, hostDiscoveryIssue: ctx.state.hostDiscoveryIssue } : snap;

  const decorateSnapshot = (snap: V1PanelSnapshot, persist = true, updateStatusBar = persist): V1PanelSnapshot => {
    ctx.storage.recordRepoOverride(snap.hostId, snap.repoRoot, snap.policy);
    const ovMap = ctx.repoOverrideByHost.get(snap.hostId), cm = ctx.modelCacheByHost.get(snap.hostId);
    const autoHostState = deriveCliAutoUpdateHostState(
      ctx.cliAutoUpdateBreakerByHost.get(snap.hostId),
      PLUGIN_VERSION,
      ctx.inFlightCliInstall.has(snap.hostId),
      ctx.cliAutoUpdateDeferredHosts.has(snap.hostId),
    );
    const cliAutoUpdate = {
      enabled: !ctx.state.cliAutoUpdateEnvDisabled && ctx.state.cliAutoUpdateEnabled,
      ...(ctx.state.cliAutoUpdateEnvDisabled ? { envDisabled: true } : {}),
      status: autoHostState.status,
      ...(autoHostState.detail ? { detail: autoHostState.detail } : {}),
    };
    const newerCliVer = !snap.cliMissing && snap.cliVersion && compareSemver(snap.cliVersion, PLUGIN_VERSION) > 0 ? snap.cliVersion : null;
    const remoteLatestVer = ctx.state.latestRemoteVersion && compareSemver(ctx.state.latestRemoteVersion, PLUGIN_VERSION) > 0 ? ctx.state.latestRemoteVersion : null;
    const pluginTargetVer =
      newerCliVer && remoteLatestVer
        ? (compareSemver(remoteLatestVer, newerCliVer) >= 0 ? remoteLatestVer : newerCliVer)
        : (remoteLatestVer ?? newerCliVer);
    const pluginUpdate: PluginUpdateView | undefined = pluginTargetVer
      ? (() => {
          const pluginKey = ctx.state.installedPluginInfo?.key ?? "owlgate";
          return {
            latestVersion: pluginTargetVer,
            updateAvailable: true,
            pluginKey,
            ...(ctx.state.installedPluginInfo?.isDev ? { isDevInstall: true } : {}),
            command: `orca plugin update ${pluginKey}`,
            ...(ctx.state.pluginApprovalCommand ? { approvalCommand: ctx.state.pluginApprovalCommand } : {}),
          };
        })()
      : undefined;
    const { hostDiscoveryIssue: _previousIssue, ...cacheable } = snap;
    const decorated: V1PanelSnapshot = {
      ...cacheable,
      pluginVersion: PLUGIN_VERSION,
      repos: ovMap ? snap.repos.map((r) => (r.hasOverride === undefined && ovMap.has(r.path) ? { ...r, hasOverride: ovMap.get(r.path)! } : r)) : snap.repos,
      cliUpdateAvailable: isCliOutdated(snap.cliVersion, snap.cliMissing)
        || Boolean(!snap.cliMissing && !snap.dataStale && snap.hostError && snap.cliUpdateAvailable),
      cliAutoUpdate,
      ...(pluginUpdate ? { pluginUpdate } : {}),
      localCliPath: snap.localCliPath ?? (snap.hostId === "local" ? resolveLocalCliPath() : null),
      connection: snap.connection ?? ctx.storage.describeHostConnection(snap.hostId),
      connectionStats: ctx.storage.buildConnectionStats(snap.hostId, snap.hosts, snap),
      modelCatalog: cm ? { count: cm.models.length, fetchedAt: cm.atMs, warningCount: cm.warnings?.length ?? (cm.error ? 1 : 0) } : { count: 0, fetchedAt: null, warningCount: 0 },
    };
    if (persist) {
      ctx.lastSnapshotByHost.set(decorated.hostId, decorated);
      const hostEntry = decorated.hosts.find((h) => h.hostId === decorated.hostId);
      if (!decorated.dataStale && !hostEntry?.stale && !decorated.cliMissing) {
        const okAt = ctx.nowFn();
        ctx.goodHostSnap.delete(decorated.hostId);
        ctx.goodHostSnap.set(decorated.hostId, { snap: decorated, liveAt: okAt });
        if (decorated.hostError) {
          for (const k of ctx.goodRepoSnap.keys()) if (k.startsWith(`${decorated.hostId}\0`)) ctx.goodRepoSnap.delete(k);
        } else if (decorated.repoRoot) {
          ctx.goodRepoSnap.set(`${decorated.hostId}\0${decorated.repoRoot}`, { snap: decorated, liveAt: okAt });
        }
        let scopedUpdated = false;
        if (decorated.globalPolicy && decorated.globalPolicy.source !== "error") { ctx.storage.storeScopedPolicyCache(decorated.hostId, "global", null, decorated.globalPolicy, false); scopedUpdated = true; }
        if (decorated.repoRoot && decorated.policy && decorated.policy.source !== "error" && !ctx.storage.isRepoFamilyWriteInFlight(decorated.hostId, decorated.repoRoot, decorated.repos)) {
          ctx.storage.storeScopedPolicyCache(decorated.hostId, "repo", decorated.repoRoot, decorated.policy, false);
          const normDecorated = normRepoPathKey(decorated.repoRoot);
          const ownerRepo = decorated.repos.find(
            (r) => normRepoPathKey(r.path) !== normDecorated && r.aliasPaths?.some((a) => normRepoPathKey(a) === normDecorated),
          );
          if (ownerRepo && !ctx.storage.isRepoFamilyWriteInFlight(decorated.hostId, ownerRepo.path, decorated.repos)) {
            const repoLayer = decorated.policy.layers?.repo ?? (decorated.policy.source === "repo" ? decorated.policy.path : null);
            const ownerLayer = normRepoPathKey(`${ownerRepo.path.replace(/[\\/]+$/, "")}/.owlgate/policy.yaml`);
            const sharesOwnerLayer = repoLayer ? normRepoPathKey(repoLayer) === ownerLayer : ownerRepo.hasOverride !== true;
            const ownerKey = scopedPolicyKey(decorated.hostId, "repo", ownerRepo.path);
            const existingOwner = ownerKey ? ctx.lastScopedPolicyByHostRepo.get(ownerKey) : undefined;
            if (sharesOwnerLayer && (!existingOwner || !ctx.isFresh(existingOwner.fetchedAtMs, 15_000))) {
              ctx.storage.storeScopedPolicyCache(decorated.hostId, "repo", ownerRepo.path, decorated.policy, false);
            }
          }
          scopedUpdated = true;
        }
        if (scopedUpdated) ctx.storage.persistScopedPolicyCache();
        ctx.storage.persistSnapshotCache(decorated.hostId);
      }
    }
    if (updateStatusBar && decorated.hostId === ctx.state.activeHostId) ctx.storage.syncStatusBar(decorated);
    return withDiscoveryIssue(decorated);
  };

  const knownCliVersionFor = (hostId: string): string | null =>
    ctx.lastSnapshotByHost.get(hostId)?.cliVersion ?? ctx.goodHostSnap.get(hostId)?.snap.cliVersion ?? null;

  const dedupeInFlight = async <T>(map: Map<string, Promise<T>>, key: string, force: boolean, run: () => Promise<T>): Promise<T> => {
    const existing = !force ? map.get(key) : undefined;
    if (existing) return existing;
    const task = run();
    map.set(key, task);
    try { return await task; } finally { if (map.get(key) === task) map.delete(key); }
  };

  const matchCachedRepoSnap = (targetHost: string, base: V1PanelSnapshot, repo: string | null) =>
    repo && base.repoRoot !== repo ? ctx.goodRepoSnap.get(`${targetHost}\0${repo}`)?.snap : base;

  const applyCachedRepoOverlay = (targetHost: string, base: V1PanelSnapshot, requestedRepo: string | null, opts: { readonly maxPolicyAgeMs?: number } = {}) => {
    if (!requestedRepo || base.repoRoot === requestedRepo) return { exact: true, snapshot: base };
    const scopedEntry = ctx.lastScopedPolicyByHostRepo.get(`${targetHost}\0${requestedRepo}`);
    if (scopedEntry && scopedEntry.policy.source !== "error" && (opts.maxPolicyAgeMs === undefined || ctx.isFresh(scopedEntry.fetchedAtMs, opts.maxPolicyAgeMs))) {
      return { exact: true, snapshot: { ...base, repoRoot: requestedRepo, policy: scopedEntry.policy, overlay: true } };
    }
    return { exact: false, snapshot: { ...base, repoRoot: requestedRepo, policy: emptyPolicySummary("default", ""), overlay: true, policyPlaceholder: true } };
  };

  const loadScopedPolicyForHost = async (parsed: ReturnType<typeof parseHostKey>, scope: PolicyScope, repoRoot: string | null) => {
    if (parsed.kind === "local") return { ok: true, policy: loadLocalScopedPolicy(scope, repoRoot, { locale: ctx.state.currentLocale }) };
    await ctx.hosts.ensurePairedHostIdentity(parsed);
    return loadRemoteScopedPolicy(parsed.envName, scope, repoRoot, ctx.hosts.effectiveRemoteOps);
  };

  const resolveOverlayPolicyForRepo = async (
    targetHost: string, parsed: ReturnType<typeof parseHostKey>, hostSnap: V1PanelSnapshot, effectiveRepo: string,
  ): Promise<V1PanelSnapshot | null> => {
    const res = await loadScopedPolicyForHost(parsed, "repo", effectiveRepo).catch(() => null);
    if (!res?.ok || !res.policy || res.policy.source === "error") return null;
    ctx.storage.storeScopedPolicyCache(targetHost, "repo", effectiveRepo, res.policy);
    return { ...hostSnap, repoRoot: effectiveRepo, policy: res.policy, overlay: true };
  };

  const retainLastGoodOnFailure = (targetHost: string, requestedRepo: string | null, rawSnap: V1PanelSnapshot, errMsg: string): V1PanelSnapshot => {
    const prevGood = ctx.goodHostSnap.get(targetHost)?.snap;
    if (!prevGood || rawSnap.cliMissing) return rawSnap;
    const repoMatch = matchCachedRepoSnap(targetHost, prevGood, requestedRepo);
    const resolvedCliVersion = rawSnap.cliVersion ?? prevGood.cliVersion;
    return {
      ...prevGood, pluginVersion: PLUGIN_VERSION, repoRoot: requestedRepo ?? prevGood.repoRoot, policy: repoMatch ? repoMatch.policy : rawSnap.policy,
      hosts: rawSnap.hosts, cliVersion: resolvedCliVersion, cliMissing: rawSnap.cliMissing,
      cliUpdateAvailable: isCliOutdated(resolvedCliVersion, rawSnap.cliMissing),
      hostError: errMsg, dataStale: true, lastSuccessAt: prevGood.lastSuccessAt ?? prevGood.refreshedAt,
    };
  };

  const findInFlightSnapshotForHost = (targetHost: string): Promise<V1PanelSnapshot> | null => {
    const exact = ctx.inFlightSnapshot.get(targetHost);
    if (exact) return exact;
    const prefix = `${targetHost}\0`;
    for (const [k, p] of ctx.inFlightSnapshot) if (k.startsWith(prefix)) return p;
    return null;
  };

  const fetchSnapshotForHost = async (
    targetHost: string,
    parsed: ReturnType<typeof parseHostKey>,
    req: { readonly previewId?: number; readonly repoRoot?: string | null; readonly preloadedWsHost?: V1WorkspaceHostResponse; readonly workspaceSeq?: number; readonly originLocalWsSeq?: number; readonly skipAutoSync?: boolean; readonly bypassScriptCache?: boolean },
    fetchSeq: number,
  ): Promise<V1PanelSnapshot> => {
    const originLocalWs = req.originLocalWsSeq ?? ctx.state.localWorkspaceSeq;
    const isLocalWsStale = () => ctx.isObsoleteWsReq(req.workspaceSeq) || (parsed.kind === "local" && ctx.state.localWorkspaceSeq !== originLocalWs);
    const startedAt = ctx.nowFn();
    const { hosts, entries: hostEntries } = await ctx.hosts.loadHostsWithEntries(false);
    const discoveredAt = ctx.nowFn();
    const wsHost = req.preloadedWsHost ?? await ctx.hosts.resolveActiveWorkspaceHost({ preloadedHosts: hostEntries });
    const isLatest = () => fetchSeq > 0 && ctx.hostFetchSeq.get(targetHost) === fetchSeq;
    const liveWsRepo = wsHost.hostId === targetHost && !isLocalWsStale() ? wsHost.repoRoot : null;
    if (liveWsRepo) ctx.activeWorkspaceByHost.set(targetHost, liveWsRepo);
    else if (parsed.kind === "paired" && !ctx.activeWorkspaceByHost.has(targetHost) && req.repoRoot) ctx.activeWorkspaceByHost.set(targetHost, req.repoRoot);
    const activeWorkspaceRepo = liveWsRepo ?? ctx.activeWorkspaceByHost.get(targetHost) ?? (!isLocalWsStale() ? req.repoRoot : null) ?? ctx.selectedRepoByHost.get(targetHost) ?? null;
    const repoRoot = req.repoRoot ?? activeWorkspaceRepo ?? ctx.selectedRepoByHost.get(targetHost) ?? null;

    if (parsed.kind === "local") {
      const rawLocal = await buildV1PanelSnapshot(ctx.orca, {
        repoRoot, activeWorkspaceRepo, hosts, nowMs: ctx.nowFn(), locale: ctx.state.currentLocale,
        ...(req.bypassScriptCache ? { bypassScriptCache: true } : {}),
        ...ctx.localDbOpts,
      });
      const authLocalRepo = ctx.activeWorkspaceByHost.get(targetHost) ?? ctx.selectedRepoByHost.get(targetHost) ?? null;
      const canCommitLocal = isLatest() && !isLocalWsStale() && (!authLocalRepo || !rawLocal.repoRoot || req.repoRoot === rawLocal.repoRoot || normRepoPathKey(rawLocal.repoRoot) === normRepoPathKey(authLocalRepo));
      const snap = decorateSnapshot(rawLocal, canCommitLocal);
      ctx.storage.logDiag({ level: snap.policy.error ? "warn" : "info", event: "v1.snapshot", hostId: targetHost, durationMs: ctx.nowFn() - startedAt, detail: `pipelines=${snap.pipelines.length} repo=${snap.repoRoot ?? "none"}${snap.policy.error ? ` policyErr=${snap.policy.error}` : ""}` });
      if (canCommitLocal && !req.skipAutoSync && ctx.state.localShimRepairPending) {
        void ctx.maybeRepairLocalCliShim({ liveSnap: snap }).catch(() => {});
      }
      return snap;
    }
    const statusAt = ctx.nowFn();
    const activeWsWriting = ctx.storage.isRepoFamilyWriteInFlight(targetHost, activeWorkspaceRepo);
    const activeWsCachedKey = !activeWsWriting && activeWorkspaceRepo ? scopedPolicyKey(targetHost, "repo", activeWorkspaceRepo) : null;
    const activeWsCachedEntry = activeWsCachedKey ? ctx.lastScopedPolicyByHostRepo.get(activeWsCachedKey) : undefined;
    const cachedActiveWorkspacePolicy =
      activeWsCachedEntry && activeWsCachedEntry.policy.source !== "error" && ctx.isFresh(activeWsCachedEntry.fetchedAtMs, MODEL_TTL_MS)
        ? activeWsCachedEntry.policy
        : null;
    const rawSnap = await buildPairedEnvSnapshot(parsed.envName, {
      hostId: targetHost,
      hosts,
      repoRoot,
      activeWorkspaceRepo,
      knownCliVersion: knownCliVersionFor(targetHost),
      ...(req.previewId !== undefined && req.repoRoot ? { onPreview: (preview: V1PanelSnapshot) => {
        if (!isLatest() || ctx.state.workerDisposed || ctx.state.activeHostId !== targetHost ||
            ctx.selectedRepoByHost.get(targetHost) !== preview.repoRoot) return;
        ctx.storage.logDiag({ level: "info", event: "snapshot.preview", hostId: targetHost,
          durationMs: ctx.nowFn() - startedAt, detail: `seq=${fetchSeq} transport=forward` });
        ctx.orca.panels.post("v1.snapshot.preview", { id: req.previewId, preview });
      } } : {}),
      cachedActiveWorkspacePolicy,
      onActiveWorkspacePolicy: (wsRepo, pol) => {
        if (!ctx.storage.isRepoFamilyWriteInFlight(targetHost, wsRepo)) {
          ctx.storage.storeScopedPolicyCache(targetHost, "repo", wsRepo, pol, false);
        }
      },
      ops: ctx.hosts.effectiveRemoteOps,
    });
    const latestNow = isLatest(), hostEntry = rawSnap.hosts.find((h) => h.hostId === targetHost);
    const failed = Boolean(rawSnap.dataStale || (hostEntry?.stale && rawSnap.hostError));
    let snap: V1PanelSnapshot;
    if (failed) {
      const msg = rawSnap.hostError ?? m.worker_host_unreachable({ envName: parsed.envName }, ctx.lo());
      if (latestNow) {
        const fails = (ctx.hostBackoff.get(targetHost)?.consecutiveFailures ?? 0) + 1;
        ctx.hostBackoff.set(targetHost, { consecutiveFailures: fails, nextRetryAtMs: ctx.nowFn() + Math.min(MAX_FAIL_BACKOFF_MS, FAIL_COOLDOWN_MS * 2 ** (fails - 1)), lastError: msg, reachableOutdatedCli: Boolean(rawSnap.cliUpdateAvailable && hostEntry?.reachable && !hostEntry.stale) });
      }
      snap = decorateSnapshot(retainLastGoodOnFailure(targetHost, repoRoot, rawSnap, msg), latestNow);
    } else {
      if (latestNow) ctx.hostBackoff.delete(targetHost);
      snap = decorateSnapshot(rawSnap, latestNow);
    }
    ctx.storage.logDiag({ level: snap.hostError || snap.cliMissing ? "warn" : "info", event: "v1.snapshot", hostId: targetHost, durationMs: ctx.nowFn() - startedAt, detail: `seq=${fetchSeq} source=live discoverMs=${discoveredAt-startedAt} workspaceMs=${statusAt-discoveredAt} statusMs=${ctx.nowFn()-statusAt} pipelines=${snap.pipelines.length} stale=${failed} ${snap.hostError ?? ""}` });
    if (latestNow && !req.skipAutoSync) {
      const reachable = Boolean(!failed || (rawSnap.cliUpdateAvailable && hostEntry?.reachable && !hostEntry.stale));
      ctx.maybeTriggerCliAutoUpdate(targetHost, snap, { reachable });
    }
    return snap;
  };

  const buildSnapshotForHost = async (req: { readonly previewId?: number; readonly hostId?: string; readonly repoRoot?: string | null; readonly force?: boolean; readonly bypassScriptCache?: boolean; readonly maxAgeMs?: number; readonly updateActiveHost?: boolean; readonly rememberRepo?: boolean; readonly preloadedWsHost?: V1WorkspaceHostResponse; readonly workspaceSeq?: number; readonly skipAutoSync?: boolean }): Promise<V1PanelSnapshot> => {
    if (ctx.isObsoleteWsReq(req.workspaceSeq)) throw new Error("OBSOLETE_WORKSPACE_REQ");
    const entryLocalWsSeq = ctx.state.localWorkspaceSeq;
    const targetHost = req.updateActiveHost ? ctx.storage.setActiveHost(req.hostId, req.repoRoot) : ctx.resolveTargetHost(req.hostId);
    if (!req.updateActiveHost && req.repoRoot && req.rememberRepo !== false) ctx.selectedRepoByHost.set(targetHost, req.repoRoot);
    if (req.force) ctx.storage.invalidatePolicyTestCache(targetHost);
    if ((req.force || req.bypassScriptCache) && targetHost === "local") clearDelegationProbeCache();
    if (!ctx.state.cacheHydrated) await ctx.storage.ensureCacheHydrated();
    if (ctx.isObsoleteWsReq(req.workspaceSeq)) throw new Error("OBSOLETE_WORKSPACE_REQ");
    const parsed = parseHostKey(targetHost);
    const resolveEffectiveRepo = (): string | null => {
      if (req.repoRoot) return req.repoRoot;
      if (parsed.kind === "local" && req.workspaceSeq === undefined && ctx.state.localWorkspaceSeq !== entryLocalWsSeq) {
        return ctx.activeWorkspaceByHost.get(targetHost) ?? ctx.selectedRepoByHost.get(targetHost) ?? null;
      }
      if (req.preloadedWsHost?.hostId === targetHost && req.preloadedWsHost.repoRoot) return req.preloadedWsHost.repoRoot;
      return ctx.selectedRepoByHost.get(targetHost) ?? (parsed.kind === "local" ? ctx.activeWorkspaceByHost.get(targetHost) ?? null : null);
    };
    const adoptLocalSnap = (snap: V1PanelSnapshot): V1PanelSnapshot => {
      if (parsed.kind !== "local" || ctx.isObsoleteWsReq(req.workspaceSeq) || ctx.state.localWorkspaceSeq !== entryLocalWsSeq) return snap;
      const authRepo = ctx.activeWorkspaceByHost.get(targetHost) ?? ctx.selectedRepoByHost.get(targetHost) ?? null;
      if (authRepo && normRepoPathKey(snap.repoRoot ?? "") !== normRepoPathKey(authRepo)) return snap;
      return ctx.lastSnapshotByHost.get(targetHost) === snap ? snap : decorateSnapshot(snap, true);
    };
    let effectiveRepo = resolveEffectiveRepo(), dedupeKey = `${targetHost}\0${effectiveRepo ?? ""}`;
    const isUsable = (e: GoodSnapEntry | undefined, maxAgeMs: number): e is GoodSnapEntry =>
      Boolean(e && !e.snap.dataStale && !e.snap.cliMissing && !e.snap.hostError && ctx.isFresh(e.liveAt, maxAgeMs));

    if (!req.force && typeof req.maxAgeMs === "number" && req.maxAgeMs > 0) {
      const exact = effectiveRepo ? ctx.goodRepoSnap.get(dedupeKey) : ctx.goodHostSnap.get(targetHost);
      if (isUsable(exact, req.maxAgeMs)) return withDiscoveryIssue(adoptLocalSnap(exact.snap));
      if (effectiveRepo) {
        const hostCached = ctx.goodHostSnap.get(targetHost);
        if (isUsable(hostCached, req.maxAgeMs)) {
          const overlaid = applyCachedRepoOverlay(targetHost, hostCached.snap, effectiveRepo, { maxPolicyAgeMs: req.maxAgeMs });
          if (overlaid.exact) return withDiscoveryIssue(adoptLocalSnap(overlaid.snapshot));
          const resolved = await resolveOverlayPolicyForRepo(targetHost, parsed, hostCached.snap, effectiveRepo);
          if (ctx.isObsoleteWsReq(req.workspaceSeq)) throw new Error("OBSOLETE_WORKSPACE_REQ");
          if (resolved) return withDiscoveryIssue(adoptLocalSnap(resolved));
        }
      }
    }

    if (parsed.kind === "paired" && !req.force) {
      const bo = ctx.hostBackoff.get(targetHost), prevGood = ctx.goodHostSnap.get(targetHost)?.snap, latestSnap = ctx.lastSnapshotByHost.get(targetHost);
      const cached = prevGood ?? latestSnap;
      if (bo && ctx.nowFn() < bo.nextRetryAtMs && cached) {
        ctx.storage.logDiag({ level: "info", event: "snapshot.cache", hostId: targetHost, detail: `source=backoff failures=${bo.consecutiveFailures} retryMs=${bo.nextRetryAtMs - ctx.nowFn()}` });
        const repoMatch = matchCachedRepoSnap(targetHost, cached, effectiveRepo);
        const liveOutdated = Boolean(bo.reachableOutdatedCli && latestSnap?.cliUpdateAvailable);
        const resolvedCliVersion = liveOutdated && latestSnap?.cliVersion ? latestSnap.cliVersion : cached.cliVersion;
        return decorateSnapshot({
          ...cached, pluginVersion: PLUGIN_VERSION, repoRoot: effectiveRepo ?? cached.repoRoot,
          policy: repoMatch ? repoMatch.policy : emptyPolicySummary("error", "", bo.lastError),
          cliVersion: resolvedCliVersion,
          cliUpdateAvailable: isCliOutdated(resolvedCliVersion, cached.cliMissing),
          hosts: cached.hosts.map((h) => (h.hostId === targetHost ? { ...h, reachable: liveOutdated, stale: !liveOutdated, errorMessage: bo.lastError } : h)),
          hostError: bo.lastError, dataStale: true,
          lastSuccessAt: prevGood ? (prevGood.lastSuccessAt ?? prevGood.refreshedAt) : (cached.lastSuccessAt ?? null),
        }, false, true);
      }
    }

    const runFetch = (key: string, force: boolean, originLocalWsSeq = entryLocalWsSeq) => dedupeInFlight(ctx.inFlightSnapshot, key, force, () => {
      const supersededLocal = ctx.isObsoleteWsReq(req.workspaceSeq) || (parsed.kind === "local" && ctx.state.localWorkspaceSeq !== originLocalWsSeq);
      const fetchSeq = supersededLocal ? -1 : (ctx.hostFetchSeq.get(targetHost) ?? 0) + 1;
      if (fetchSeq > 0) ctx.hostFetchSeq.set(targetHost, fetchSeq);
      return fetchSnapshotForHost(targetHost, parsed, { ...req, ...(req.force || req.bypassScriptCache ? { bypassScriptCache: true } : {}), originLocalWsSeq }, fetchSeq);
    });

    if (parsed.kind === "paired") {
      if (req.force) invalidatePairedEnvRepos(parsed.envName);
      else {
        const existingHostTask = ctx.inFlightSnapshot.get(targetHost);
        if (existingHostTask) {
          ctx.storage.logDiag({ level: "info", event: "snapshot.cache", hostId: targetHost, detail: "source=inflight" });
          const baseSnap = await existingHostTask;
          const overlaid = applyCachedRepoOverlay(targetHost, baseSnap, effectiveRepo);
          if (overlaid.exact || !effectiveRepo) return overlaid.snapshot;
          return (await resolveOverlayPolicyForRepo(targetHost, parsed, baseSnap, effectiveRepo)) ?? runFetch(dedupeKey, false);
        }
      }
      return runFetch(targetHost, Boolean(req.force));
    }
    if (!req.force) {
      const existingLocal = findInFlightSnapshotForHost(targetHost);
      if (existingLocal) {
        const baseSnap = await existingLocal;
        if (ctx.isObsoleteWsReq(req.workspaceSeq)) throw new Error("OBSOLETE_WORKSPACE_REQ");
        const currentLocalWsSeq = !req.repoRoot && req.workspaceSeq === undefined ? ctx.state.localWorkspaceSeq : entryLocalWsSeq;
        effectiveRepo = resolveEffectiveRepo();
        dedupeKey = `${targetHost}\0${effectiveRepo ?? ""}`;
        const targetDiffWt = req.preloadedWsHost?.hostId === targetHost ? (req.preloadedWsHost.repoRoot ?? req.preloadedWsHost.worktreePath) : effectiveRepo;
        const baseDiffWt = baseSnap.worktreeDiff?.worktreePath ?? baseSnap.repoRoot;
        if ((!effectiveRepo || normRepoPathKey(baseSnap.repoRoot ?? "") === normRepoPathKey(effectiveRepo)) && (!req.preloadedWsHost || !targetDiffWt || normRepoPathKey(baseDiffWt ?? "") === normRepoPathKey(targetDiffWt))) {
          if (currentLocalWsSeq === ctx.state.localWorkspaceSeq) {
            const authRepo = ctx.activeWorkspaceByHost.get(targetHost) ?? ctx.selectedRepoByHost.get(targetHost) ?? null;
            if (!authRepo || normRepoPathKey(baseSnap.repoRoot ?? "") === normRepoPathKey(authRepo)) {
              return ctx.lastSnapshotByHost.get(targetHost) === baseSnap ? baseSnap : decorateSnapshot(baseSnap, true);
            }
          }
          return baseSnap;
        }
        return runFetch(dedupeKey, false, currentLocalWsSeq);
      }
    }
    if (ctx.isObsoleteWsReq(req.workspaceSeq)) throw new Error("OBSOLETE_WORKSPACE_REQ");
    return runFetch(dedupeKey, Boolean(req.force));
  };

  const refreshAndPost = async (hostId: string, repoRoot?: string | null, opts?: { readonly skipAutoSync?: boolean }): Promise<V1PanelSnapshot> => {
    const snapshot = await buildSnapshotForHost({
      hostId,
      ...(repoRoot !== undefined ? { repoRoot } : {}),
      ...(opts?.skipAutoSync ? { skipAutoSync: true } : {}),
      force: true,
    });
    ctx.orca.panels.post("v1.snapshot.updated", snapshot);
    return snapshot;
  };

  const schedulePairedBackgroundStatusRefresh = (targetHost: string): void => {
    if (targetHost === "local" || ctx.state.activeHostId !== targetHost || !ctx.orca.host.has?.("statusBar.update")) {
      ctx.pendingRemoteBgRefreshHosts.delete(targetHost);
      const oldTimer = ctx.remoteBgRefreshTimers.get(targetHost);
      if (oldTimer !== undefined) { clearTimeout(oldTimer); ctx.remoteBgRefreshTimers.delete(targetHost); }
      return;
    }
    const inFlight = findInFlightSnapshotForHost(targetHost);
    if (inFlight) {
      ctx.pendingRemoteBgRefreshHosts.add(targetHost);
      if (!ctx.watchedInFlightHosts.has(targetHost)) {
        ctx.watchedInFlightHosts.add(targetHost);
        void inFlight.finally(() => {
          ctx.watchedInFlightHosts.delete(targetHost);
          if (ctx.pendingRemoteBgRefreshHosts.has(targetHost)) schedulePairedBackgroundStatusRefresh(targetHost);
        });
      }
      return;
    }
    const nowMs = ctx.nowFn();
    const lastBgAt = ctx.lastRemoteBgRefreshAtByHost.get(targetHost) ?? 0;
    const remaining = REMOTE_BG_STATUS_COOLDOWN_MS - (nowMs - lastBgAt);
    if (remaining > 0) {
      ctx.pendingRemoteBgRefreshHosts.add(targetHost);
      if (!ctx.remoteBgRefreshTimers.has(targetHost)) {
        const t = setTimeout(() => {
          ctx.remoteBgRefreshTimers.delete(targetHost);
          if (ctx.pendingRemoteBgRefreshHosts.has(targetHost)) schedulePairedBackgroundStatusRefresh(targetHost);
        }, remaining);
        unrefTimer(t);
        ctx.remoteBgRefreshTimers.set(targetHost, t);
      }
      return;
    }
    ctx.pendingRemoteBgRefreshHosts.delete(targetHost);
    const oldTimer = ctx.remoteBgRefreshTimers.get(targetHost);
    if (oldTimer !== undefined) { clearTimeout(oldTimer); ctx.remoteBgRefreshTimers.delete(targetHost); }
    ctx.lastRemoteBgRefreshAtByHost.set(targetHost, nowMs);
    const workspaceSeq = ctx.state.workspaceChangedSeq;
    void buildSnapshotForHost({ hostId: targetHost })
      .then((snap) => {
        if (!ctx.state.workerDisposed && ctx.state.activeHostId === targetHost && workspaceSeq === ctx.state.workspaceChangedSeq) {
          ctx.orca.panels.post("v1.snapshot.updated", snap);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (ctx.pendingRemoteBgRefreshHosts.has(targetHost)) schedulePairedBackgroundStatusRefresh(targetHost);
      });
  };

  const pushSnapshotUpdate = async (opts: { readonly preloadedWsHost?: V1WorkspaceHostResponse; readonly maxAgeMs?: number; readonly workspaceSeq?: number; readonly bypassScriptCache?: boolean } = {}): Promise<void> => {
    if (ctx.state.workerDisposed || ctx.state.activeHostId !== "local" || ctx.isObsoleteWsReq(opts.workspaceSeq)) return;
    const localWsSeqAtPush = ctx.state.localWorkspaceSeq;
    if (!opts.maxAgeMs && ctx.state.agentStatusTimer !== null) { clearTimeout(ctx.state.agentStatusTimer); ctx.state.agentStatusTimer = null; }
    try {
      const snap = await buildSnapshotForHost({
        hostId: "local",
        ...(opts.preloadedWsHost ? { preloadedWsHost: opts.preloadedWsHost } : {}),
        ...(opts.maxAgeMs !== undefined ? { maxAgeMs: opts.maxAgeMs } : {}),
        ...(opts.workspaceSeq !== undefined ? { workspaceSeq: opts.workspaceSeq } : {}),
        ...(opts.bypassScriptCache ? { bypassScriptCache: true } : {}),
      });
      if (!ctx.state.workerDisposed && ctx.state.activeHostId === "local" && !ctx.isObsoleteWsReq(opts.workspaceSeq) && (opts.workspaceSeq !== undefined || ctx.state.localWorkspaceSeq === localWsSeqAtPush)) {
        ctx.orca.panels.post("v1.snapshot.updated", snap);
      }
    } catch {}
  };

  return {
    withDiscoveryIssue, decorateSnapshot, dedupeInFlight, matchCachedRepoSnap, applyCachedRepoOverlay, loadScopedPolicyForHost,
    buildSnapshotForHost, refreshAndPost, findInFlightSnapshotForHost, schedulePairedBackgroundStatusRefresh, pushSnapshotUpdate,
  };
}
