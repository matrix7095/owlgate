import { stripManagedWorktreeBadgePrefix } from "../../../kernel/worktree-badge.js";
import { parseHostKey, toHostKey } from "../host-key.js";
import { callHost } from "../host-rpc.js";
import type { SupportedLocale } from "../i18n/index.js";
import { listPairedEnvWorktreesAsync, type OrcaCliHostEntry, type PairedEnvWorktreeEntry } from "../orca-env.js";
import { withCallTimeout } from "../orca-env/state.js";
import type { CliHostsRes } from "../orca-env/types.js";
import type { RemoteHostOps } from "../remote-host-service.js";
import type { V1WorkspaceHostResponse } from "../v1-panel-service.js";
import { extractPathFromWorktreeId, extractRepoIdFromWorktreeId, normalizeWorktreePath } from "../worktree-path.js";
import type { WorkerContext, WorkerHostHelpers } from "./types.js";
import { buildHostOptions, canonicalLocalPath, canonicalizeWorkspaceHost, errText } from "./utils.js";

export function createHostHelpers(ctx: WorkerContext): WorkerHostHelpers {
  const effectiveRemoteOps: RemoteHostOps = {
    ...ctx.deps.remoteOps,
    get locale(): SupportedLocale { return ctx.state.currentLocale; },
    hostApi: ctx.deps.remoteOps?.hostApi ?? ctx.orca.host,
    resolveEnvId: ctx.deps.remoteOps?.resolveEnvId ?? ((e) => ctx.envIdByName.get(e.toLowerCase()) ?? null),
    resolveRuntimeId: ctx.deps.remoteOps?.resolveRuntimeId ?? ((e) => ctx.runtimeIdByName.get(e.toLowerCase()) ?? null),
    onDiag: (level, event, hostId, detail) => { ctx.deps.remoteOps?.onDiag?.(level, event, hostId, detail); ctx.storage.logDiag({ level, event, hostId, detail }); },
    onWorktrees: (envName, worktrees) => { ctx.deps.remoteOps?.onWorktrees?.(envName, worktrees); ctx.wtIdx.recordPairedWorktrees(toHostKey(`env:${envName}`), worktrees); },
    watch: (name, root) => {
      const host = toHostKey(`env:${name}`);
      const current = () => !ctx.state.workerDisposed && ctx.state.activeHostId === host &&
        (ctx.selectedRepoByHost.get(host) ?? ctx.activeWorkspaceByHost.get(host) ?? root) === root;
      if (!current()) return undefined;
      return () => {
        if (!current()) return;
        ctx.hostBackoff.delete(host);
        const cached = ctx.goodHostSnap.get(host);
        if (cached) ctx.goodHostSnap.set(host, { snap: cached.snap });
        for (const [key, entry] of ctx.goodRepoSnap) {
          if (key.startsWith(host + "\0")) ctx.goodRepoSnap.set(key, { snap: entry.snap });
        }
        ctx.storage.logDiag({ level: "info", event: "status.changed", hostId: host, detail: "transport=forward" });
        ctx.orca.panels.post("v1.status.changed", { hostId: host });
      };
    },
    onExecDiag: (diag) => {
      ctx.deps.remoteOps?.onExecDiag?.(diag);
      const diagHostId = toHostKey(`env:${diag.envName}`);
      ctx.execDiagSeqByHost.set(diagHostId, (ctx.execDiagSeqByHost.get(diagHostId) ?? 0) + 1);
      ctx.timingTracker.record(diagHostId, { durationMs: diag.totalMs, spawns: diag.spawns, ok: diag.ok, atMs: ctx.nowFn(), transport: diag.transport, ...(diag.error ? { error: diag.error } : {}) });
      ctx.storage.logDiag({
        level: diag.ok ? "info" : "warn", event: "remote.exec", hostId: diagHostId, durationMs: diag.totalMs,
        detail: `cmd=${diag.command} transport=${diag.transport} mode=${diag.mode} queueMs=${diag.queueMs ?? 0} stageMs=${diag.stageMs} readPolls=${diag.readPolls} readMs=${diag.readMs} spawns=${diag.spawns}${diag.bytes === undefined ? "" : ` bytes=${diag.bytes} computeMs=${diag.computeMs} delta=${diag.delta}`} ok=${diag.ok}${diag.error ? ` err=${diag.error}` : ""}`,
      });
    },
  };

  const remoteOpsFor = (locale: SupportedLocale): RemoteHostOps => ({ ...effectiveRemoteOps, locale });

  let discovering: Promise<CliHostsRes> | undefined;
  const fetchHostEntries = async (force: boolean): Promise<CliHostsRes> => {
    try {
      const result = await ctx.discoverHostsFn({ force });
      const { hosts } = result;
      ctx.state.cachedHostEntries = hosts;
      if (hosts.length > 0) ctx.knownHostEntryByKey.clear();
      for (const h of hosts) {
        ctx.knownHostEntryByKey.set(h.hostId.toLowerCase(), h);
        if (h.kind !== "environment" || !h.envName) continue;
        const key = h.envName.toLowerCase();
        ctx.discoveredEnvNames.add(key);
        if (h.envId) ctx.envIdByName.set(key, h.envId);
        if (h.runtimeId) ctx.runtimeIdByName.set(key, h.runtimeId);
      }
      return result;
    } catch {
      return { hosts: [], error: "host_list_failed" };
    }
  };

  const discoverHostEntries = (force = false) => {
    if (!force && discovering) return discovering;
    const pending = fetchHostEntries(force);
    discovering = pending;
    const clear = () => { if (discovering === pending) discovering = undefined; };
    void pending.then(clear, clear);
    return pending;
  };

  const loadHostsWithEntries = async (force = false) => {
    const { hosts: entries, error: issue } = await discoverHostEntries(force);
    if (issue) ctx.storage.logDiag({ level: "warn", event: "hosts.discover", hostId: "local", detail: issue });
    return { hosts: buildHostOptions(entries, ctx.state.activeHostId, ctx.state.currentLocale), entries, ...(issue ? { issue } : {}) };
  };

  const ensurePairedHostIdentity = async (parsed: ReturnType<typeof parseHostKey>): Promise<void> => {
    if (parsed.kind !== "paired") return;
    const key = parsed.envName.toLowerCase();
    if (!ctx.runtimeIdByName.has(key) && !ctx.discoveredEnvNames.has(key)) await loadHostsWithEntries(false);
  };

  const refreshWorkspaceIndex = async (timeoutMs?: number): Promise<void> => {
    try {
      const req = callHost(ctx.orca.host, "workspace.list", {});
      const listed = timeoutMs !== undefined ? await withCallTimeout(req, timeoutMs, "workspace.list") : await req;
      if (!Array.isArray(listed?.workspaces)) return;
      ctx.wtIdx.workspaceLoaded = true;
      ctx.wtIdx.workspacePathById.clear(); ctx.wtIdx.workspaceHostById.clear(); ctx.wtIdx.localRepoIdSet.clear();
      const localNormPaths: string[] = [];
      for (const ws of listed.workspaces) {
        const host = ws?.hostId?.trim() || "local";
        if (ws?.id && ws.path) ctx.wtIdx.workspacePathById.set(ws.id, ws.path);
        if (ws?.id) ctx.wtIdx.workspaceHostById.set(ws.id, host);
        if (host !== "local") continue;
        const norm = normalizeWorktreePath(ws?.path);
        if (norm) localNormPaths.push(norm);
        const projId = typeof ws?.projectId === "string" && ws.projectId.trim() ? ws.projectId.trim() : null;
        if (projId) ctx.wtIdx.localRepoIdSet.add(projId);
        const idRepo = extractRepoIdFromWorktreeId(ws?.id);
        if (idRepo) ctx.wtIdx.localRepoIdSet.add(idRepo);
      }
      ctx.wtIdx.replaceHostPaths("local", localNormPaths);
    } catch (err) { ctx.storage.logDiag({ level: "warn", event: "workspace.list", hostId: "local", detail: errText(err) }); }
  };

  const listWorktreesForEnv = async (envName: string, force = false): Promise<readonly PairedEnvWorktreeEntry[]> => {
    const list = ctx.deps.remoteOps?.listWorktrees
      ? await ctx.deps.remoteOps.listWorktrees(envName, { force })
      : (ctx.deps.remoteOps?.listRepos || ctx.deps.remoteOps?.runRemote) ? []
      : await listPairedEnvWorktreesAsync(envName, undefined, undefined, {
          hostApi: ctx.orca.host, envId: ctx.envIdByName.get(envName.toLowerCase()) ?? null,
          runtimeId: ctx.runtimeIdByName.get(envName.toLowerCase()) ?? null,
          ...(effectiveRemoteOps.onWorktrees ? { onWorktrees: effectiveRemoteOps.onWorktrees } : {}),
        }, { force });
    if (list.length > 0) ctx.wtIdx.recordPairedWorktrees(toHostKey(`env:${envName}`), list);
    return list;
  };

  const warmUnindexedPairedHosts = async (entries: readonly OrcaCliHostEntry[]): Promise<void> => {
    await ctx.storage.ensureCacheHydrated();
    for (const h of entries) {
      if (h.kind !== "environment" || !h.envName || ctx.wtIdx.indexedPairedHosts.has(h.hostId) || ctx.wtIdx.warmingPairedHosts.has(h.hostId)) continue;
      ctx.wtIdx.warmingPairedHosts.add(h.hostId);
      void listWorktreesForEnv(h.envName, false).catch(() => {}).finally(() => { ctx.wtIdx.warmingPairedHosts.delete(h.hostId); });
    }
  };

  const scheduleUnresolvedIndexRefresh = (unresolvedWsId: string, displayName: string | null): void => {
    if (ctx.wtIdx.unresolvedRefreshInFlight.has(unresolvedWsId)) return;
    ctx.wtIdx.unresolvedRefreshInFlight.set(unresolvedWsId, (async () => {
      try {
        const { hosts: entries } = await discoverHostEntries(false);
        await Promise.all(entries.filter((h) => h.kind === "environment" && h.envName).map((h) => listWorktreesForEnv(h.envName!, true).catch(() => [])));
        const cur = await withCallTimeout(callHost(ctx.orca.host, "workspace.readContext", {}), 5_000, "workspace.readContext").catch(() => null);
        if (cur?.workspaceId?.trim() !== unresolvedWsId) return;
        const resolved = await resolveActiveWorkspaceHost({ skipUnresolvedRefresh: true, preloadedHosts: entries });
        if (resolved.hostId && !resolved.unresolved && resolved.workspaceId === unresolvedWsId) {
          ctx.orca.panels.post("v1.workspaceHost.changed", { ...resolved, ...(displayName && !resolved.displayName ? { displayName } : {}) });
        }
      } catch {} finally { ctx.wtIdx.unresolvedRefreshInFlight.delete(unresolvedWsId); }
    })());
  };

  const resolveActiveWorkspaceHost = async (opts: { readonly skipWorkspaceListRefresh?: boolean; readonly skipUnresolvedRefresh?: boolean; readonly preloadedHosts?: readonly OrcaCliHostEntry[] } = {}): Promise<V1WorkspaceHostResponse> => {
    const workspaceSeq = ctx.state.workspaceChangedSeq;
    const obsolete = () => ctx.state.workerDisposed || ctx.state.workspaceChangedSeq !== workspaceSeq;
    const superseded = { hostId: null, workspaceId: null, repoRoot: null, unresolved: true };
    try {
      const wsCtx = await withCallTimeout(callHost(ctx.orca.host, "workspace.readContext", {}), 5_000, "workspace.readContext");
      if (obsolete()) return superseded;
      const wsId = wsCtx?.workspaceId?.trim() || null;
      ctx.state.lastFocusedWorkspaceId = wsId;
      const displayName = typeof wsCtx?.displayName === "string" && wsCtx.displayName.trim() ? stripManagedWorktreeBadgePrefix(wsCtx.displayName.trim()) : null;
      const branch = typeof wsCtx?.branch === "string" && wsCtx.branch.trim() ? wsCtx.branch.trim() : null;
      if (!wsId) return { hostId: ctx.state.activeHostId, workspaceId: null, repoRoot: null, ...(branch ? { branch } : {}) };
      const parsedRepoId = extractRepoIdFromWorktreeId(wsId), parsedRawPath = extractPathFromWorktreeId(wsId), normRawPath = normalizeWorktreePath(parsedRawPath);
      if (!ctx.wtIdx.workspaceHostById.has(wsId)) {
        if (!ctx.state.cacheHydrated) await ctx.storage.ensureCacheHydrated();
        const knownInPaired = ctx.wtIdx.byWorktreeId.has(wsId) || Boolean(parsedRepoId && ctx.wtIdx.byRepoId.has(parsedRepoId));
        if (!opts.skipWorkspaceListRefresh && (!ctx.wtIdx.workspaceLoaded || (!ctx.wtIdx.workspaceHostById.has(wsId) && !knownInPaired))) await refreshWorkspaceIndex(5_000);
      }
      const makeRes = (hostId: string | null, repoRoot: string | null, worktreePath: string | null, unresolved?: boolean): V1WorkspaceHostResponse => {
        if (obsolete()) return superseded;
        if (hostId && repoRoot) ctx.activeWorkspaceByHost.set(hostId, repoRoot);
        return { hostId, workspaceId: wsId, repoRoot, ...(worktreePath ? { worktreePath } : {}), ...(displayName ? { displayName } : {}), ...(branch ? { branch } : {}), ...(unresolved ? { unresolved: true } : {}) };
      };
      let hostEntriesCache: readonly OrcaCliHostEntry[] | undefined = opts.preloadedHosts;
      const rawWsHost = ctx.wtIdx.workspaceHostById.get(wsId);
      if (rawWsHost) {
        const wsPath = ctx.wtIdx.workspacePathById.get(wsId) ?? parsedRawPath;
        if (rawWsHost === "local") return makeRes("local", wsPath, canonicalLocalPath(wsPath));
        const resolvedHost = canonicalizeWorkspaceHost(rawWsHost, (hostEntriesCache ??= (await discoverHostEntries(false)).hosts));
        if (resolvedHost) return makeRes(resolvedHost, wsPath, wsPath);
        if (rawWsHost.startsWith("ssh:")) return makeRes(null, wsPath, wsPath, true);
      }
      if (parsedRepoId && ctx.wtIdx.localRepoIdSet.has(parsedRepoId)) return makeRes("local", parsedRawPath, canonicalLocalPath(parsedRawPath));
      const indexedById = ctx.wtIdx.byWorktreeId.get(wsId);
      if (indexedById) { const wtPath = parsedRawPath ?? ctx.wtIdx.pathByWorktreeId.get(wsId) ?? null; return makeRes(indexedById, wtPath, wtPath); }
      const indexedByRepo = parsedRepoId ? ctx.wtIdx.byRepoId.get(parsedRepoId) : undefined;
      if (indexedByRepo) return makeRes(indexedByRepo, parsedRawPath, parsedRawPath);
      const explicitHost = (wsId.includes("|") ? wsId.slice(0, wsId.indexOf("|")).trim() : null) || parsedRepoId;
      if (explicitHost) {
        const resolvedHost = canonicalizeWorkspaceHost(explicitHost, (hostEntriesCache ??= (await discoverHostEntries(false)).hosts));
        if (resolvedHost && resolvedHost !== "local") return makeRes(resolvedHost, parsedRawPath, parsedRawPath);
      }
      const uniqueOwner = normRawPath ? ctx.wtIdx.byPath.get(normRawPath) : undefined;
      if (uniqueOwner) return makeRes(uniqueOwner, parsedRawPath, parsedRawPath);
      if (parsedRawPath && ctx.existsSyncFn(parsedRawPath)) {
        const owners = normRawPath ? ctx.wtIdx.pathOwnersByNorm.get(normRawPath) : undefined;
        if (!owners || owners.size === 0 || owners.has("local")) return makeRes("local", parsedRawPath, canonicalLocalPath(parsedRawPath) ?? parsedRawPath);
      }
      if (!opts.skipUnresolvedRefresh) scheduleUnresolvedIndexRefresh(wsId, displayName);
      return makeRes(null, parsedRawPath, parsedRawPath, true);
    } catch { return { hostId: ctx.state.activeHostId, workspaceId: null, repoRoot: null }; }
  };

  const resolveCurrentRepoRoot = async (): Promise<string | null> => {
    const ws = await resolveActiveWorkspaceHost({ skipUnresolvedRefresh: true });
    return ws.hostId === "local" ? ws.repoRoot : null;
  };

  const resolveWorkspaceIdForHost = async (targetHost: string, worktreePath: string, workspaceIdHint?: string | null): Promise<string | null> => {
    const targetNorm = normalizeWorktreePath(worktreePath);
    if (!targetNorm) return null;
    await ctx.storage.ensureCacheHydrated();
    const matchesHost = (id: string, entries: readonly OrcaCliHostEntry[]): boolean => {
      const rawWsHost = ctx.wtIdx.workspaceHostById.get(id);
      if (targetHost === "local") return rawWsHost === "local";
      return Boolean(rawWsHost) && canonicalizeWorkspaceHost(rawWsHost, entries) === targetHost;
    };
    const matchesRow = (id: string, entries: readonly OrcaCliHostEntry[]): boolean => {
      const rawPath = ctx.wtIdx.workspacePathById.get(id);
      return Boolean(rawPath && normalizeWorktreePath(rawPath) === targetNorm && matchesHost(id, entries));
    };
    const scan = (entries: readonly OrcaCliHostEntry[]): string | null => {
      const hint = workspaceIdHint?.trim() || "";
      if (hint && matchesRow(hint, entries)) return hint;
      for (const [id, rawPath] of ctx.wtIdx.workspacePathById) {
        if (normalizeWorktreePath(rawPath) === targetNorm && matchesHost(id, entries)) return id;
      }
      return null;
    };
    const hasKnownTarget = targetHost === "local" || ctx.knownHostEntryByKey.has(targetHost.toLowerCase());
    let entries: readonly OrcaCliHostEntry[] = targetHost === "local" ? [] : hasKnownTarget ? [...ctx.knownHostEntryByKey.values()] : [];
    if (hasKnownTarget) {
      const fastHit = scan(entries);
      if (fastHit) return fastHit;
      await refreshWorkspaceIndex();
      const afterRefresh = scan(entries);
      if (afterRefresh) return afterRefresh;
    }
    if (targetHost !== "local") {
      entries = (await discoverHostEntries(false)).hosts;
      const afterDiscover = scan(entries);
      if (afterDiscover) return afterDiscover;
      if (!hasKnownTarget) {
        await refreshWorkspaceIndex();
        return scan(entries);
      }
    }
    return null;
  };

  return {
    effectiveRemoteOps, remoteOpsFor, discoverHostEntries, loadHostsWithEntries, ensurePairedHostIdentity,
    refreshWorkspaceIndex, listWorktreesForEnv, warmUnindexedPairedHosts, scheduleUnresolvedIndexRefresh,
    resolveActiveWorkspaceHost, resolveCurrentRepoRoot, resolveWorkspaceIdForHost,
  };
}
