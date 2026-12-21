import type {
  OrcaAgentStatusChangedEvent, OrcaToolBeforeEvent, OrcaWorkspaceChangedEvent,
  OrcaWorkspaceCreatedEvent, OrcaWorkspaceRemovedEvent,
} from "orca/worker";
import { createStarterRubricFile } from "../../../adapters/fs/rubrics.js";
import { defaultV1DbPath } from "../../../adapters/sqlite/store.js";
import { isPlainObject as isObj } from "../../../kernel/utils.js";
import { checkGateInitiationWithDb } from "../../shared/guidance-ops.js";
import { normalizeFindingPathForEditor, supportsHostApiMinor } from "../host-capabilities.js";
import { parseHostKey } from "../host-key.js";
import { callHost } from "../host-rpc.js";
import { evaluateToolBeforeHook } from "../hook.js";
import { m, type SupportedLocale } from "../i18n/index.js";
import { invalidateHostApiWorkspaceCache, jumpPairedEnvViaCli, listWorktreeAgentsAsync } from "../orca-env.js";
import { runRemotePolicyTest } from "../remote-host-service.js";
import {
  jumpToV1Session, runV1PolicyTest,
  type PolicyTestView, type V1JumpRequest, type V1JumpResult, type V1OpenFileRequest,
  type V1OpenFileResponse, type V1PanelSnapshot,
} from "../v1-panel-service.js";
import { extractRepoIdFromWorktreeId, normalizeWorktreePath } from "../worktree-path.js";
import {
  AGENT_DEBOUNCE_MS, MAX_LIVE_TERMINAL_ENTRIES, POLICY_TEST_TTL_MS, WORKSPACE_INDEX_REFRESH_DEBOUNCE_MS,
  type WorkerContext,
} from "./types.js";
import { canonicalizeWorkspaceHost, errText, nonEmptyStr, policyTestCacheKey, unrefTimer } from "./utils.js";

export function registerToolBeforeHook(ctx: WorkerContext): void {
  ctx.trackDisposable(ctx.orca.hooks.on("agent.tool.before", (event: OrcaToolBeforeEvent) => {
    if (ctx.state.workerDisposed) return undefined;
    const res = evaluateToolBeforeHook(event, {
      ...ctx.localDbOpts,
      locale: ctx.state.currentLocale,
      resolveWorkspacePath: (wsId) => ctx.wtIdx.workspacePathById.get(wsId),
      onNotify: (title, body) => { void ctx.orca.host.call("notifications.show", { title, body }).catch(() => {}); },
    });
    if (res?.deny) ctx.storage.logDiag({ level: "warn", event: "agent.tool.before", hostId: "local", detail: `denied ${event.tool ?? event.toolName ?? "tool"}: ${res.deny}` });
    return res;
  }));
}

export function registerNavigationAndEventHandlers(ctx: WorkerContext): void {
  ctx.on<V1JumpRequest & { readonly hostId?: string; readonly locale?: SupportedLocale }, V1JumpResult>("v1.jump", async (req) => {
    const locale = ctx.reqLocale(req);
    const startedAt = ctx.nowFn(), targetHost = ctx.resolveTargetHost(req?.hostId), parsed = parseHostKey(targetHost);
    const fallbackTid = !req?.terminalHandle && req?.running !== false && req?.sessionId
      ? (ctx.liveTerminalBySessionId.get(`${targetHost}\0${req.sessionId}`)?.terminalId ?? null)
      : null;
    const effectiveReq = fallbackTid ? { ...req, terminalHandle: fallbackTid } : req;
    const workspaceIdHint = await ctx.hosts.resolveWorkspaceIdForHost(targetHost, effectiveReq?.worktreePath ?? "", effectiveReq?.workspaceId);
    const resolveWsMs = Math.max(0, Math.round(ctx.nowFn() - startedAt));
    const via = parsed.kind === "paired" && !workspaceIdHint ? "cli_fallback" : "host_api";
    const res = via === "cli_fallback" && parsed.kind === "paired"
      ? await (ctx.deps.jumpPairedEnv ?? ((e, r, o) => jumpPairedEnvViaCli(e, r, o)))(parsed.envName, effectiveReq, { locale })
      : await jumpToV1Session(ctx.orca, effectiveReq, { hostId: targetHost, workspaceIdHint, locale });
    ctx.storage.logDiag({
      level: res.ok ? "info" : "warn", event: "v1.jump", hostId: targetHost, durationMs: Math.max(0, Math.round(ctx.nowFn() - startedAt)),
      detail: `via=${via} mode=${res.mode} resolveWsMs=${resolveWsMs} running=${Boolean(effectiveReq?.running)} allowResume=${effectiveReq?.allowResume !== false}${res.message ? ` msg=${res.message}` : ""}`,
    });
    return res;
  });

  ctx.on<V1OpenFileRequest & { readonly locale?: SupportedLocale }, V1OpenFileResponse>("v1.openFile", async (req) => {
    const locale = ctx.reqLocale(req);
    if (ctx.orca.host.has && !ctx.orca.host.has("editor.open")) {
      return { ok: false, message: m.worker_open_file_unsupported({}, ctx.lo(locale)) };
    }
    const targetHost = ctx.resolveTargetHost(req?.hostId);
    const worktreePath = typeof req?.worktreePath === "string" ? req.worktreePath : "";
    const rawFile = typeof req?.file === "string" ? req.file : "";
    const relPath = normalizeFindingPathForEditor(worktreePath, rawFile);
    if (!relPath) return { ok: false, message: m.worker_open_file_invalid_path({}, ctx.lo(locale)) };
    const workspaceId = await ctx.hosts.resolveWorkspaceIdForHost(targetHost, worktreePath);
    if (!workspaceId) return { ok: false, message: m.worker_open_file_no_ws({}, ctx.lo(locale)) };
    try {
      await ctx.orca.host.call("editor.open", { workspaceId, path: relPath });
      if (ctx.state.lastFocusedWorkspaceId !== workspaceId && (!ctx.orca.host.has || ctx.orca.host.has("workspace.open"))) {
        await ctx.orca.host.call("workspace.open", { workspaceId }).catch(() => {});
      }
      return { ok: true };
    } catch (err) {
      const detail = errText(err);
      ctx.storage.logDiag({ level: "warn", event: "v1.openFile", hostId: targetHost, detail: `${relPath}: ${detail}` });
      return { ok: false, message: m.worker_open_file_failed({ detail }, ctx.lo()) };
    }
  });

  ctx.on<{ readonly hostId?: string; readonly repoRoot?: string; readonly slug: string; readonly locale?: SupportedLocale }, { readonly ok: boolean; readonly id?: string; readonly path?: string; readonly error?: string; readonly snapshot?: V1PanelSnapshot }>("v1.rubrics.createTemplate", async (req) => {
    const locale = ctx.reqLocale(req);
    const targetHost = ctx.resolveTargetHost(req?.hostId), parsed = parseHostKey(targetHost);
    if (parsed.kind !== "local") {
      return { ok: false, error: m.rubrics_remote_create_unsupported({}, ctx.lo(locale)) };
    }
    const gate = checkGateInitiationWithDb({ cwd: req?.repoRoot ?? process.cwd(), v1DbPath: defaultV1DbPath() });
    if (!gate.allowed) return { ok: false, error: gate.reason };
    const repoRoot = req?.repoRoot ?? ctx.selectedRepoByHost.get(targetHost) ?? (await ctx.hosts.resolveCurrentRepoRoot());
    if (!repoRoot) return { ok: false, error: m.worker_config_missing_repo({}, ctx.lo(locale)) };
    const created = createStarterRubricFile(repoRoot, typeof req?.slug === "string" ? req.slug : "");
    if (!created.ok) return { ok: false, error: created.error };
    if (!ctx.orca.host.has || ctx.orca.host.has("editor.open")) {
      const wsId = await ctx.hosts.resolveWorkspaceIdForHost(targetHost, repoRoot);
      const relPath = normalizeFindingPathForEditor(repoRoot, created.path);
      if (wsId && relPath) await ctx.orca.host.call("editor.open", { workspaceId: wsId, path: relPath }).catch(() => {});
    }
    const snapshot = await ctx.snapshots.buildSnapshotForHost({ hostId: targetHost, repoRoot, force: true }).catch(() => undefined);
    if (snapshot) ctx.orca.panels.post("v1.snapshot.updated", snapshot);
    return { ok: true, id: created.id, path: created.path, ...(snapshot ? { snapshot } : {}) };
  });

  ctx.on<{ readonly hostId?: string; readonly repoRoot?: string; readonly force?: boolean }, PolicyTestView>("v1.policyTest", async (req) => {
    const targetHost = ctx.resolveTargetHost(req?.hostId), parsed = parseHostKey(targetHost);
    const repoRoot = req?.repoRoot ?? ctx.selectedRepoByHost.get(targetHost) ?? (parsed.kind === "local" ? await ctx.hosts.resolveCurrentRepoRoot() : null);
    if (!repoRoot) return { ok: false, error: m.worker_config_missing_repo({}, ctx.lo()) };
    const force = Boolean(req?.force);
    const cacheKey = policyTestCacheKey(targetHost, repoRoot);
    if (!force) {
      const cachedEntry = ctx.policyTestCache.get(cacheKey);
      if (cachedEntry && cachedEntry.result.ok && ctx.isFresh(cachedEntry.atMs, POLICY_TEST_TTL_MS)) {
        return cachedEntry.result;
      }
    } else {
      ctx.policyTestCache.delete(cacheKey);
      ctx.policyTestCacheGenByHost.set(targetHost, (ctx.policyTestCacheGenByHost.get(targetHost) ?? 0) + 1);
    }
    return ctx.snapshots.dedupeInFlight(ctx.inFlightPolicyTest, cacheKey, force, async () => {
      const startGen = ctx.policyTestCacheGenByHost.get(targetHost) ?? 0;
      let res: PolicyTestView;
      if (parsed.kind === "paired") {
        await ctx.hosts.ensurePairedHostIdentity(parsed);
        res = await runRemotePolicyTest(parsed.envName, repoRoot, ctx.hosts.effectiveRemoteOps);
      } else {
        const cached = ctx.modelCacheByHost.get("local");
        const freshModels = cached && cached.ttlMs > 0 && ctx.nowFn() - cached.atMs < cached.ttlMs && !cached.error && !cached.warnings?.length ? cached.models : undefined;
        res = await runV1PolicyTest(repoRoot, {
          ...(freshModels ? { availableModels: freshModels } : {}),
          listModels: async () => { const r = await ctx.listModelsFn(null); ctx.storage.storeModelCache("local", r); return r.models; },
          listRateLimits: async () => (await ctx.fetchHostQuotas("local", false)).agents,
          listWorktreeAgents: async () => {
            const targetWsId = [...ctx.wtIdx.workspacePathById].find(([id, p]) => p === repoRoot && (ctx.wtIdx.workspaceHostById.get(id) ?? "local") === "local")?.[0];
            if (targetWsId && (!ctx.orca.host.has || ctx.orca.host.has("agents.list"))) {
              try {
                const raw = await callHost(ctx.orca.host, "agents.list", supportsHostApiMinor(ctx.orca.api, 10) ? { workspaceId: targetWsId } : {});
                const mapped = (raw?.agents ?? [])
                  .filter((a) => typeof a?.agent === "string" && a.agent.trim().length > 0 && (!a.workspaceId || a.workspaceId === targetWsId) && (!a.worktreePath || a.worktreePath === repoRoot))
                  .map((a) => ({ agent: a.agent!.trim(), ...(a.state ? { state: a.state } : {}) }));
                if (mapped.length > 0) return mapped;
              } catch {}
            }
            return listWorktreeAgentsAsync(`path:${repoRoot}`);
          },
        });
      }
      if (res.ok && (ctx.policyTestCacheGenByHost.get(targetHost) ?? 0) === startGen) {
        ctx.policyTestCache.set(cacheKey, { atMs: ctx.nowFn(), result: res });
      }
      return res;
    });
  });

  const setLiveTerminal = (hostId: string, sessionId: string, terminalId: string, workspaceId?: string): void => {
    const key = `${hostId}\0${sessionId}`;
    if (ctx.liveTerminalBySessionId.has(key)) ctx.liveTerminalBySessionId.delete(key);
    ctx.liveTerminalBySessionId.set(key, { terminalId, ...(workspaceId ? { workspaceId } : {}) });
    while (ctx.liveTerminalBySessionId.size > MAX_LIVE_TERMINAL_ENTRIES) {
      const oldest = ctx.liveTerminalBySessionId.keys().next().value;
      if (oldest !== undefined) ctx.liveTerminalBySessionId.delete(oldest);
      else break;
    }
  };

  const resolveKnownHostToken = (rawHostId: string): string | null => canonicalizeWorkspaceHost(rawHostId, ctx.state.cachedHostEntries);

  const resolveKnownEventHost = (wsListId: string | null, wsId: string | null): string | null => {
    for (const id of [wsListId, wsId]) {
      if (!id) continue;
      const rawWsHost = ctx.wtIdx.workspaceHostById.get(id);
      if (rawWsHost) {
        const resolved = resolveKnownHostToken(rawWsHost);
        if (resolved) return resolved;
      }
      const byId = ctx.wtIdx.byWorktreeId.get(id);
      if (byId) return byId;
      const repoId = extractRepoIdFromWorktreeId(id);
      if (repoId) {
        if (ctx.wtIdx.localRepoIdSet.has(repoId)) return "local";
        const byRepo = ctx.wtIdx.byRepoId.get(repoId);
        if (byRepo) return byRepo;
      }
      if (id.includes("|")) {
        const resolved = resolveKnownHostToken(id.slice(0, id.indexOf("|")));
        if (resolved && resolved !== "local") return resolved;
      }
    }
    return null;
  };

  const scheduleWorkspaceIndexRefresh = (): void => {
    if (ctx.state.wsIndexRefreshTimer !== null) clearTimeout(ctx.state.wsIndexRefreshTimer);
    ctx.state.wsIndexRefreshTimer = setTimeout(() => {
      ctx.state.wsIndexRefreshTimer = null;
      void ctx.hosts.refreshWorkspaceIndex();
    }, WORKSPACE_INDEX_REFRESH_DEBOUNCE_MS);
    unrefTimer(ctx.state.wsIndexRefreshTimer);
  };

  ctx.trackDisposable(ctx.orca.events?.on("agent.status.changed", (raw) => {
    if (ctx.state.workerDisposed) return;
    const ev = isObj(raw) ? (raw as Partial<OrcaAgentStatusChangedEvent>) : null;
    const evWsId = nonEmptyStr(ev?.workspaceId);
    const evWsListId = nonEmptyStr(ev?.workspaceListId);
    const evState = nonEmptyStr(ev?.state);
    const evSessionId = nonEmptyStr(ev?.sessionId);
    const evTerminalId = nonEmptyStr(ev?.terminalId);
    const sourceHost = resolveKnownEventHost(evWsListId, evWsId);

    if (sourceHost !== null && evSessionId) {
      if (evState === "done") ctx.liveTerminalBySessionId.delete(`${sourceHost}\0${evSessionId}`);
      else if ((evState === "working" || evState === "blocked" || evState === "waiting") && evTerminalId) {
        setLiveTerminal(sourceHost, evSessionId, evTerminalId, evWsListId ?? evWsId ?? undefined);
      }
    }

    if (sourceHost !== null && sourceHost !== ctx.state.activeHostId) return;

    if (ctx.state.agentStatusTimer !== null) clearTimeout(ctx.state.agentStatusTimer);
    ctx.state.agentStatusTimer = setTimeout(() => {
      ctx.state.agentStatusTimer = null;
      if (ctx.state.workerDisposed) return;
      if (ctx.state.activeHostId === "local") {
        void ctx.snapshots.pushSnapshotUpdate();
      } else {
        ctx.orca.panels.post("v1.agentStatus.changed", {
          activeHostId: ctx.state.activeHostId,
          ...(evWsId ? { workspaceId: evWsId } : {}),
          ...(evWsListId ? { workspaceListId: evWsListId } : {}),
          ...(evState ? { state: evState } : {}),
          ...(evTerminalId ? { terminalId: evTerminalId } : {}),
          ...(evSessionId ? { sessionId: evSessionId } : {}),
        });
        if (ctx.orca.host.has?.("statusBar.update") && (evState === "working" || evState === "blocked" || evState === "waiting" || evState === "done")) {
          ctx.snapshots.schedulePairedBackgroundStatusRefresh(ctx.state.activeHostId);
        }
      }
    }, ctx.deps.agentDebounceMs ?? AGENT_DEBOUNCE_MS);
    unrefTimer(ctx.state.agentStatusTimer);
  }));

  ctx.trackDisposable(ctx.orca.events?.on("workspace.created", (raw) => {
    if (ctx.state.workerDisposed) return;
    invalidateHostApiWorkspaceCache();
    const ev = isObj(raw) ? (raw as Partial<OrcaWorkspaceCreatedEvent>) : null;
    const wsPath = nonEmptyStr(ev?.path);
    const hasHostField = Boolean(ev && "hostId" in ev);
    const wsHost = hasHostField ? (nonEmptyStr(ev?.hostId) ?? "local") : null;
    for (const id of [nonEmptyStr(ev?.workspaceListId), nonEmptyStr(ev?.workspaceId)]) {
      if (!id) continue;
      if (wsPath) ctx.wtIdx.workspacePathById.set(id, wsPath);
      if (wsHost) ctx.wtIdx.workspaceHostById.set(id, wsHost);
    }
    scheduleWorkspaceIndexRefresh();
  }));

  ctx.trackDisposable(ctx.orca.events?.on("workspace.removed", (raw) => {
    if (ctx.state.workerDisposed) return;
    invalidateHostApiWorkspaceCache();
    const ev = isObj(raw) ? (raw as Partial<OrcaWorkspaceRemovedEvent>) : null;
    const removedIds = new Set([nonEmptyStr(ev?.workspaceListId), nonEmptyStr(ev?.workspaceId)].filter((x): x is string => Boolean(x)));
    for (const id of removedIds) {
      ctx.wtIdx.workspacePathById.delete(id);
      ctx.wtIdx.workspaceHostById.delete(id);
    }
    if (removedIds.size > 0) {
      for (const [key, entry] of ctx.liveTerminalBySessionId) {
        if (entry.workspaceId && removedIds.has(entry.workspaceId)) ctx.liveTerminalBySessionId.delete(key);
      }
      if (ctx.state.lastFocusedWorkspaceId && removedIds.has(ctx.state.lastFocusedWorkspaceId)) ctx.state.lastFocusedWorkspaceId = null;
    }
    scheduleWorkspaceIndexRefresh();
  }));

  ctx.trackDisposable(ctx.orca.events?.on("workspace.changed", async (raw) => {
    if (ctx.state.workerDisposed) return;
    const ev = isObj(raw) ? (raw as Partial<OrcaWorkspaceChangedEvent>) : null;
    if (ev && "context" in ev) ctx.state.lastFocusedWorkspaceId = nonEmptyStr(ev.context?.workspaceId);
    const seq = ++ctx.state.workspaceChangedSeq, startedAt = ctx.nowFn();
    await ctx.hosts.refreshWorkspaceIndex();
    if (ctx.state.workerDisposed || seq !== ctx.state.workspaceChangedSeq) return;
    const wsHost = await ctx.hosts.resolveActiveWorkspaceHost({ skipWorkspaceListRefresh: true });
    if (ctx.state.workerDisposed || seq !== ctx.state.workspaceChangedSeq) return;
    const hostId = wsHost.hostId ?? ctx.state.activeHostId;
    ctx.storage.logDiag({
      level: wsHost.unresolved ? "warn" : "info", event: "workspace.changed", hostId,
      durationMs: ctx.nowFn() - startedAt,
      detail: `seq=${seq} resolved=${!wsHost.unresolved} hostChanged=${hostId !== ctx.state.activeHostId} repoChanged=${Boolean(wsHost.repoRoot && ctx.selectedRepoByHost.get(hostId) !== wsHost.repoRoot)}`,
    });
    if (wsHost.workspaceId) ctx.state.lastFocusedWorkspaceId = wsHost.workspaceId;
    if (wsHost.hostId === "local") { ctx.state.localWorkspaceSeq += 1; ctx.bumpLocalFetchSeq(); }
    if (wsHost.hostId && wsHost.repoRoot) { ctx.activeWorkspaceByHost.set(wsHost.hostId, wsHost.repoRoot); ctx.selectedRepoByHost.set(wsHost.hostId, wsHost.repoRoot); }
    if (wsHost.workspaceId) ctx.orca.panels.post("v1.workspaceHost.changed", wsHost);
    if (wsHost.hostId === "local" && ctx.state.activeHostId === "local") {
      const targetWtNorm = normalizeWorktreePath(wsHost.repoRoot ?? wsHost.worktreePath);
      const cachedLocal = ctx.goodHostSnap.get("local")?.snap;
      const cachedDiffNorm = normalizeWorktreePath(cachedLocal?.worktreeDiff?.worktreePath ?? cachedLocal?.repoRoot);
      const sameFreshTarget = !ctx.snapshots.findInFlightSnapshotForHost("local") && Boolean(targetWtNorm && cachedDiffNorm === targetWtNorm);
      await ctx.snapshots.pushSnapshotUpdate({ preloadedWsHost: wsHost, workspaceSeq: seq, ...(sameFreshTarget ? { maxAgeMs: 1_500 } : {}) });
    }
  }));
}
