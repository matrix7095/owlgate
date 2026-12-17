import { registerReviewDiagnostics } from "./review-diagnostics.js";
import { mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { OrcaCliPort } from "../../../adapters/orca-cli/index.js";
import { buildGuidanceStatus, executeGuidanceAction } from "../../shared/guidance-ops.js";
import { redactSecrets } from "../diagnostics.js";
import { parseHostKey } from "../host-key.js";
import { detectRuntimeLocale, isLocalePreference, m, resolveLocale, type LocalePreference, type SupportedLocale } from "../i18n/index.js";
import { getRuntimePluginVersion } from "../orca-env/state.js";
import { compareSemver, normalizeVersion, PLUGIN_VERSION } from "../orca-env.js";
import { flipGuidanceStatusEnabled, isHooksOnlyCli } from "../policy-utils.js";
import {
  defaultRunRemote, loadRemoteGuidanceStatus, loadRemoteQuotas, runRemoteGuidanceAction,
} from "../remote-host-service.js";
import type {
  V1ActionResult, V1CheckUpdateResponse, V1DiagnosticsExportResponse, V1DiagnosticsListResponse,
  V1GuidanceActionResponse, V1GuidanceStatusResponse, V1ModelsListResponse, V1PanelSnapshot,
  V1PingResult, V1QuotasListResponse, V1UpdatePluginResult, V1WorkspaceHostResponse,
} from "../v1-panel-service.js";
import { DIAG_COPY_MAX_CHARS, GUIDANCE_TTL_MS, QUOTA_TTL_MS, STORAGE, type WorkerContext } from "./types.js";
import { errText, formatLocalizedGuidanceActionMessage, withLocalStore } from "./utils.js";

export function createQuotaFetcher(ctx: WorkerContext): WorkerContext["fetchHostQuotas"] {
  return async (targetHost: string, force: boolean, cachedOnly = false): Promise<V1QuotasListResponse> => {
    const cached = ctx.quotaCacheByHost.get(targetHost);
    if (cachedOnly) {
      return cached
        ? { ok: true, hostId: targetHost, agents: cached.agents, ...(cached.installedAgents ? { installedAgents: cached.installedAgents } : {}), ...(cached.fetchedAt ? { fetchedAt: cached.fetchedAt } : {}), cached: true }
        : { ok: false, hostId: targetHost, agents: [], cached: false };
    }
    if (!force && cached && ctx.isFresh(cached.atMs, QUOTA_TTL_MS)) {
      return { ok: true, hostId: targetHost, agents: cached.agents, ...(cached.installedAgents ? { installedAgents: cached.installedAgents } : {}), ...(cached.fetchedAt ? { fetchedAt: cached.fetchedAt } : {}), cached: true };
    }
    if (force) ctx.storage.invalidatePolicyTestCache(targetHost);
    const parsed = parseHostKey(targetHost);
    return ctx.snapshots.dedupeInFlight(ctx.inFlightQuotas, targetHost, force, async () => {
      if (parsed.kind === "local") {
        try {
          const [agents, installedRaw] = await Promise.all([
            ctx.deps.listRateLimits ? ctx.deps.listRateLimits() : new OrcaCliPort().listRateLimits(),
            ctx.storage.resolveLocalInstalledAgentsAsync(force, { allowModelDerived: false }).catch(() => [] as readonly { readonly id: string }[]),
          ]);
          const installedAgents = Array.from(new Set(installedRaw.map((a) => a.id.trim().toLowerCase()).filter(Boolean)));
          const fetchedAt = new Date(ctx.nowFn()).toISOString();
          ctx.quotaCacheByHost.set(targetHost, { atMs: ctx.nowFn(), agents, installedAgents, fetchedAt });
          return { ok: true, hostId: targetHost, agents, installedAgents, fetchedAt };
        } catch (err) {
          return { ok: false, hostId: targetHost, agents: [], error: errText(err, m.worker_quotas_read_failed({}, ctx.lo())) };
        }
      }
      await ctx.hosts.ensurePairedHostIdentity(parsed);
      const r = await loadRemoteQuotas(parsed.envName, ctx.hosts.effectiveRemoteOps);
      if (r.ok) {
        ctx.quotaCacheByHost.set(targetHost, {
          atMs: ctx.nowFn(), agents: r.agents,
          ...(r.installedAgents ? { installedAgents: r.installedAgents } : {}),
          ...(r.fetchedAt ? { fetchedAt: r.fetchedAt } : {}),
        });
      }
      return {
        ok: r.ok, hostId: targetHost, agents: r.agents,
        ...(r.installedAgents ? { installedAgents: r.installedAgents } : {}),
        ...(r.fetchedAt ? { fetchedAt: r.fetchedAt } : {}),
        ...(r.error ? { error: r.error } : {}),
      };
    });
  };
}

export function registerOpsHandlers(ctx: WorkerContext): void {
  registerReviewDiagnostics(ctx);
  ctx.on<Record<string, never>, V1WorkspaceHostResponse>("v1.workspaceHost", () => ctx.hosts.resolveActiveWorkspaceHost());
  ctx.on<{ readonly hostId?: string; readonly repoRoot?: string | null }, { readonly ok: boolean; readonly hostId: string }>(
    "v1.activeHost.set", async (req) => ({ ok: true, hostId: ctx.storage.setActiveHost(req?.hostId, req?.repoRoot) }),
  );
  ctx.on<{ readonly preference?: LocalePreference; readonly locale?: string | null }, { readonly ok: boolean; readonly locale: SupportedLocale }>(
    "v1.setLocale",
    async (req) => {
      const pref: LocalePreference = isLocalePreference(req?.preference) ? req.preference : "auto";
      const nextLocale = resolveLocale(pref, req?.locale ?? detectRuntimeLocale());
      ctx.state.localeExplicitlySet = true;
      ctx.state.currentLocale = nextLocale;
      void ctx.orca.storage.set(STORAGE.locale, { preference: pref, locale: nextLocale }).catch(() => {});
      ctx.storage.syncStatusBar(ctx.lastSnapshotByHost.get(ctx.state.activeHostId) ?? ctx.goodHostSnap.get(ctx.state.activeHostId)?.snap ?? null);
      return { ok: true, locale: nextLocale };
    },
  );
  ctx.on<{ readonly hostId?: string; readonly repoRoot?: string | null; readonly force?: boolean; readonly cachedOnly?: boolean; readonly previewId?: number; readonly maxAgeMs?: number }, V1PanelSnapshot | null>(
    "v1.snapshot",
    async (req) => {
      if (!req?.cachedOnly) return ctx.snapshots.buildSnapshotForHost({ ...(req ?? {}), updateActiveHost: true });
      await ctx.storage.ensureCacheHydrated();
      const targetHost = ctx.resolveTargetHost(req.hostId);
      if (req.repoRoot) {
        const exact = ctx.goodRepoSnap.get(`${targetHost}\0${req.repoRoot}`)?.snap;
        if (exact) return exact;
        const base = ctx.goodHostSnap.get(targetHost)?.snap ?? ctx.lastSnapshotByHost.get(targetHost);
        return base ? ctx.snapshots.applyCachedRepoOverlay(targetHost, base, req.repoRoot).snapshot : null;
      }
      return ctx.goodHostSnap.get(targetHost)?.snap ?? ctx.lastSnapshotByHost.get(targetHost) ?? null;
    },
  );

  ctx.on<{ readonly hostId?: string }, V1PingResult>("v1.ping", async (req) => {
    const targetHost = ctx.resolveTargetHost(req?.hostId), parsed = parseHostKey(targetHost), prevSnap = ctx.lastSnapshotByHost.get(targetHost);
    if (parsed.kind === "local") {
      return { ok: true, durationMs: 0, cliVersion: prevSnap?.cliVersion ?? null, connectionStats: ctx.storage.buildConnectionStats("local", prevSnap?.hosts ?? []) };
    }
    await ctx.hosts.ensurePairedHostIdentity(parsed);
    const startedAt = ctx.nowFn(), beforeSeq = ctx.execDiagSeqByHost.get(targetHost) ?? 0;
    const res = await defaultRunRemote(ctx.hosts.effectiveRemoteOps)(parsed.envName, ["version"]).catch((err) => ({ ok: false as const, output: null, error: errText(err) }));
    const durationMs = Math.max(0, Math.round(ctx.nowFn() - startedAt));
    const rawVer = res.ok && res.output?.data ? res.output.data["version"] : null;
    const cliVersion = typeof rawVer === "string" ? normalizeVersion(rawVer) : null;
    if ((ctx.execDiagSeqByHost.get(targetHost) ?? 0) === beforeSeq) {
      ctx.timingTracker.record(targetHost, { durationMs, spawns: null, ok: res.ok, atMs: ctx.nowFn(), ...(res.error ? { error: res.error } : {}) });
    }
    ctx.storage.logDiag({ level: res.ok ? "info" : "warn", event: "v1.ping", hostId: targetHost, durationMs, detail: res.ok ? `version=${cliVersion ?? "ok"}` : (res.error ?? "ping failed") });
    if (res.ok) ctx.hostBackoff.delete(targetHost);
    const latestSnap = ctx.lastSnapshotByHost.get(targetHost), connectionStats = ctx.storage.buildConnectionStats(targetHost, latestSnap?.hosts ?? prevSnap?.hosts ?? []);
    if (latestSnap) ctx.lastSnapshotByHost.set(targetHost, { ...latestSnap, connectionStats });
    const lastGood = ctx.goodHostSnap.get(targetHost);
    if (lastGood) ctx.goodHostSnap.set(targetHost, { ...lastGood, snap: { ...lastGood.snap, connectionStats } });
    return { ok: res.ok, durationMs, cliVersion, ...(res.error ? { error: res.error } : {}), connectionStats };
  });

  ctx.on<{ readonly hostId?: string; readonly force?: boolean; readonly cachedOnly?: boolean }, V1ModelsListResponse>("v1.models.list", async (req) => {
    await ctx.storage.ensureCacheHydrated();
    const targetHost = ctx.resolveTargetHost(req?.hostId), force = Boolean(req?.force), cached = ctx.modelCacheByHost.get(targetHost);
    if (req?.cachedOnly) return cached ? ctx.storage.formatModelsRes(targetHost, cached, true) : { ok: true, hostId: targetHost, models: [], cached: false };
    if (!force && cached && cached.ttlMs > 0 && ctx.nowFn() - cached.atMs < cached.ttlMs) return ctx.storage.formatModelsRes(targetHost, cached, true);
    return ctx.snapshots.dedupeInFlight(ctx.inFlightModels, targetHost, force, async () => {
      const parsed = parseHostKey(targetHost);
      await ctx.hosts.ensurePairedHostIdentity(parsed);
      const startedAt = ctx.nowFn(), res = await ctx.listModelsFn(parsed.kind === "paired" ? parsed.envName : null);
      const stored = ctx.storage.storeModelCache(targetHost, res);
      ctx.storage.logDiag({ level: stored.warnings?.length ? "warn" : "info", event: "v1.models.list", hostId: targetHost, durationMs: ctx.nowFn() - startedAt, detail: `models=${stored.models.length}${stored.error ? ` warnings=${stored.error}` : ""}` });
      return ctx.storage.formatModelsRes(targetHost, stored);
    });
  });

  ctx.on<{ readonly hostId?: string; readonly force?: boolean; readonly cachedOnly?: boolean }, V1QuotasListResponse>("v1.quotas.list", async (req) => {
    return ctx.fetchHostQuotas(ctx.resolveTargetHost(req?.hostId), Boolean(req?.force), Boolean(req?.cachedOnly));
  });

  ctx.on<{ readonly hostId?: string; readonly force?: boolean; readonly cachedOnly?: boolean }, V1GuidanceStatusResponse>("v1.guidance.status", async (req) => {
    await ctx.storage.ensureCacheHydrated();
    const targetHost = ctx.resolveTargetHost(req?.hostId), cached = ctx.guidanceCacheByHost.get(targetHost), force = Boolean(req?.force);
    if (req?.cachedOnly) return cached ? { ok: true, hostId: targetHost, status: cached.status, cached: true } : { ok: false, hostId: targetHost, cached: false };
    if (!force && cached && ctx.isFresh(cached.atMs, GUIDANCE_TTL_MS)) return { ok: true, hostId: targetHost, status: cached.status, cached: true };
    const parsed = parseHostKey(targetHost);
    return ctx.snapshots.dedupeInFlight(ctx.inFlightGuidance, targetHost, force, async () => {
      if (parsed.kind === "local") {
        try {
          const status = buildGuidanceStatus({ ...ctx.localDbOpts, cliVersion: getRuntimePluginVersion(), installedAgents: await ctx.storage.resolveLocalInstalledAgentsAsync(force) });
          ctx.storage.setGuidanceCache(targetHost, status);
          return { ok: true, hostId: targetHost, status };
        } catch (err) { return { ok: false, hostId: targetHost, error: errText(err, m.worker_guidance_read_failed({}, ctx.lo())) }; }
      }
      await ctx.hosts.ensurePairedHostIdentity(parsed);
      const r = await loadRemoteGuidanceStatus(parsed.envName, ctx.hosts.effectiveRemoteOps);
      if (r.ok && r.status) ctx.storage.setGuidanceCache(targetHost, r.status);
      return { ok: r.ok, hostId: targetHost, ...(r.status ? { status: r.status } : {}), ...(r.error ? { error: r.error } : {}) };
    });
  });

  ctx.on<{ readonly hostId?: string; readonly action: "install" | "uninstall" | "on" | "off"; readonly agent?: string; readonly locale?: SupportedLocale }, V1GuidanceActionResponse>("v1.guidance.action", async (req) => {
    const locale = ctx.reqLocale(req);
    const targetHost = ctx.resolveTargetHost(req?.hostId), action = req?.action;
    const agent = typeof req?.agent === "string" && req.agent.trim() ? req.agent.trim() : undefined;
    if (action !== "install" && action !== "uninstall" && action !== "on" && action !== "off") return { ok: false, hostId: targetHost, error: m.worker_guidance_invalid_action({}, ctx.lo(locale)) };
    const okLabel = {
      install: agent ? m.worker_guidance_install_agent({ agent }, ctx.lo(locale)) : m.worker_guidance_install_all({}, ctx.lo(locale)),
      uninstall: agent ? m.worker_guidance_uninstall_agent({ agent }, ctx.lo(locale)) : m.worker_guidance_uninstall_all({}, ctx.lo(locale)),
      on: m.guidance_on_ok({}, ctx.lo(locale)),
      off: m.guidance_off_ok({}, ctx.lo(locale)),
    }[action];
    const parsed = parseHostKey(targetHost);
    if (parsed.kind === "local") {
      try {
        await ctx.storage.ensureCacheHydrated();
        if (action === "on" || action === "off") {
          withLocalStore(ctx.deps.v1DbPath, (store) => store.setSetting("guidance", action === "on" ? "1" : "0"));
          const existing = ctx.guidanceCacheByHost.get(targetHost);
          const status = existing ? flipGuidanceStatusEnabled(existing.status, action === "on", locale) : buildGuidanceStatus({ ...ctx.localDbOpts, cliVersion: getRuntimePluginVersion(), installedAgents: await ctx.storage.resolveLocalInstalledAgentsAsync(false) });
          ctx.storage.setGuidanceCache(targetHost, status);
          return { ok: true, hostId: targetHost, status, message: okLabel };
        }
        const installedAgents = await ctx.storage.resolveLocalInstalledAgentsAsync(false);
        const res = await executeGuidanceAction({ action, ...(agent ? { agent } : {}), ...ctx.localDbOpts, cliVersion: getRuntimePluginVersion(), installedAgents });
        if (!res.ok) return { ok: false, hostId: targetHost, error: res.message || m.guidance_update_failed({}, ctx.lo(locale)) };
        const { warnings, status } = res;
        ctx.storage.setGuidanceCache(targetHost, status);
        return { ok: true, hostId: targetHost, status, message: formatLocalizedGuidanceActionMessage(okLabel, res.codexTrust ?? null, warnings, locale), ...(warnings.length ? { warnings } : {}) };
      } catch (err) { return { ok: false, hostId: targetHost, error: errText(err, m.guidance_update_failed({}, ctx.lo(locale))) }; }
    }
    await ctx.hosts.ensurePairedHostIdentity(parsed);
    const r = await runRemoteGuidanceAction(parsed.envName, action, agent, ctx.hosts.remoteOpsFor(locale));
    if (!r.ok) return { ok: false, hostId: targetHost, error: r.error ?? m.worker_guidance_remote_failed({}, ctx.lo(locale)) };
    ctx.storage.setGuidanceCache(targetHost, r.status ?? null);
    const warnings = r.warnings ?? [];
    return { ok: true, hostId: targetHost, ...(r.status ? { status: r.status } : {}), message: formatLocalizedGuidanceActionMessage(action === "install" && isHooksOnlyCli(r.status) ? m.worker_guidance_install_hooks_only({}, ctx.lo(locale)) : okLabel, r.codexTrust ?? null, warnings, locale), ...(warnings.length ? { warnings } : {}) };
  });

  ctx.on<{ readonly hostId?: string; readonly reinstall?: boolean; readonly repoRoot?: string | null; readonly locale?: SupportedLocale }, V1ActionResult>("v1.installCli", async (req) => {
    const locale = ctx.reqLocale(req);
    const targetHost = ctx.resolveTargetHost(req?.hostId);
    ctx.cliAutoUpdateBreakerByHost.delete(targetHost);
    ctx.cliAutoUpdateDeferredHosts.delete(targetHost);
    return ctx.runInstallCliSingleflight(targetHost, {
      ...(req?.repoRoot !== undefined ? { repoRoot: req.repoRoot } : {}),
      locale,
      trigger: "manual",
    });
  });

  ctx.on<{ readonly enabled?: boolean; readonly hostId?: string; readonly locale?: SupportedLocale }, V1ActionResult>("v1.cliAutoUpdate.set", async (req) => {
    const locale = ctx.reqLocale(req);
    const targetHost = ctx.resolveTargetHost(req?.hostId);
    if (ctx.state.cliAutoUpdateEnvDisabled) {
      return { ok: false, error: m.worker_cli_auto_update_env_disabled({}, ctx.lo(locale)) };
    }
    const enabled = Boolean(req?.enabled);
    ctx.state.cliAutoUpdateExplicitlySet = true;
    ctx.state.cliAutoUpdateEnabled = enabled;
    await ctx.orca.storage.set(STORAGE.cliAutoUpdate, enabled).catch(() => {});
    if (enabled) {
      for (const [h, b] of ctx.cliAutoUpdateBreakerByHost) {
        if (b.targetVersion === PLUGIN_VERSION) ctx.cliAutoUpdateBreakerByHost.delete(h);
      }
      if (ctx.repairLocalCliShimFn) void ctx.maybeRepairLocalCliShim().catch(() => {});
    } else {
      ctx.state.localShimRepairPending = false;
      ctx.cliAutoUpdateDeferredHosts.clear();
    }
    ctx.storage.logDiag({ level: "info", event: "v1.cliAutoUpdate.set", hostId: targetHost, detail: `enabled=${String(enabled)}` });
    const prevSnap = ctx.lastSnapshotByHost.get(targetHost) ?? ctx.goodHostSnap.get(targetHost)?.snap ?? null;
    const snapshot = prevSnap ? ctx.snapshots.decorateSnapshot(prevSnap, false, false) : undefined;
    if (snapshot && ctx.state.activeHostId === targetHost) ctx.orca.panels.post("v1.snapshot.updated", snapshot);
    if (enabled && ctx.deps.autoSyncCli && targetHost !== "local") {
      void ctx.snapshots.buildSnapshotForHost({
        hostId: targetHost,
        force: true,
        updateActiveHost: false,
        rememberRepo: false,
      }).catch(() => {});
    }
    return {
      ok: true,
      message: enabled ? m.worker_cli_auto_update_on({}, ctx.lo(locale)) : m.worker_cli_auto_update_off({}, ctx.lo(locale)),
      ...(snapshot ? { snapshot } : {}),
    };
  });

  ctx.on<{ readonly hostId?: string; readonly locale?: SupportedLocale }, V1UpdatePluginResult>("v1.updatePlugin", async (req) => {
    const existing = ctx.inFlightPluginUpdate.get("local");
    if (existing) return existing;
    const locale = ctx.reqLocale(req);
    const targetHost = ctx.resolveTargetHost(req?.hostId);
    const startedAt = ctx.nowFn();
    const task = (async (): Promise<V1UpdatePluginResult> => {
      const installed = ctx.state.installedPluginInfo ?? (await ctx.inspectLocalPluginFn().catch(() => null));
      if (installed) ctx.state.installedPluginInfo = installed;
      const pluginKey = installed?.key ?? "owlgate";
      const command = `orca plugin update ${pluginKey}`;
      if (installed?.isDev) {
        const msg = m.worker_plugin_update_dev_install({}, ctx.lo(locale));
        ctx.storage.logDiag({ level: "info", event: "v1.updatePlugin", hostId: "local", durationMs: ctx.nowFn() - startedAt, detail: `dev_install key=${pluginKey}` });
        return { ok: false, status: "dev_install", pluginKey, command, error: msg };
      }
      const outcome = await ctx.updateLocalPluginFn(pluginKey).catch((err) => ({
        status: "error" as const,
        pluginKey,
        command,
        detail: errText(err),
      }));
      ctx.storage.logDiag({
        level: outcome.status === "updated" || outcome.status === "up_to_date" ? "info" : "warn",
        event: "v1.updatePlugin",
        hostId: "local",
        durationMs: ctx.nowFn() - startedAt,
        detail: `status=${outcome.status} key=${outcome.pluginKey}${outcome.detail ? ` detail=${outcome.detail}` : ""}`,
      });
      if (outcome.status === "updated" || outcome.status === "up_to_date") {
        ctx.state.pluginApprovalCommand = null;
        return {
          ok: true,
          status: outcome.status,
          pluginKey: outcome.pluginKey,
          command: outcome.command,
          message: outcome.status === "updated"
            ? m.worker_plugin_updated({}, ctx.lo(locale))
            : m.worker_plugin_up_to_date({}, ctx.lo(locale)),
        };
      }
      if (outcome.status === "approval_required") {
        ctx.state.pluginApprovalCommand = outcome.approvalCommand ?? `${outcome.command} --approve <fingerprint>`;
        const baseSnap = ctx.lastSnapshotByHost.get(targetHost) ?? ctx.goodHostSnap.get(targetHost)?.snap;
        const snapshot = baseSnap ? ctx.snapshots.decorateSnapshot(baseSnap, false, false) : undefined;
        if (snapshot && ctx.state.activeHostId === targetHost) ctx.orca.panels.post("v1.snapshot.updated", snapshot);
        return {
          ok: false,
          status: "approval_required",
          pluginKey: outcome.pluginKey,
          command: outcome.command,
          ...(outcome.approvalCommand ? { approvalCommand: outcome.approvalCommand } : {}),
          error: m.worker_plugin_update_approval_required({}, ctx.lo(locale)),
          ...(snapshot ? { snapshot } : {}),
        };
      }
      const errMsg = outcome.status === "unsupported"
        ? m.worker_plugin_update_unsupported({ cmd: outcome.command }, ctx.lo(locale))
        : m.worker_plugin_update_failed({ detail: outcome.detail ?? "unknown error" }, ctx.lo(locale));
      return {
        ok: false,
        status: outcome.status,
        pluginKey: outcome.pluginKey,
        command: outcome.command,
        error: errMsg,
      };
    })();
    ctx.inFlightPluginUpdate.set("local", task);
    void task.finally(() => {
      if (ctx.inFlightPluginUpdate.get("local") === task) ctx.inFlightPluginUpdate.delete("local");
    });
    return task;
  });

  ctx.on<{ readonly hostId?: string; readonly repoRoot?: string | null; readonly locale?: SupportedLocale }, V1CheckUpdateResponse>("v1.checkUpdate", async (req) => {
    const locale = ctx.reqLocale(req);
    const targetHost = ctx.resolveTargetHost(req?.hostId), startedAt = ctx.nowFn(), latestRes = await ctx.fetchLatestTagFn();
    const parsedLatest = latestRes.ok && latestRes.tag ? normalizeVersion(latestRes.tag) : null;
    if (parsedLatest) {
      ctx.state.latestRemoteVersion = parsedLatest;
      ctx.state.latestRemoteCheckedAtMs = ctx.nowFn();
      void ctx.orca.storage.set(STORAGE.latestReleaseCache, { version: parsedLatest, checkedAtMs: ctx.state.latestRemoteCheckedAtMs }).catch(() => {});
      if (compareSemver(parsedLatest, PLUGIN_VERSION) > 0 && !ctx.state.installedPluginInfo) {
        const info = await ctx.inspectLocalPluginFn().catch(() => null);
        if (info) ctx.state.installedPluginInfo = info;
      }
    }
    const snapshot = await ctx.snapshots.buildSnapshotForHost({ hostId: targetHost, ...(req?.repoRoot !== undefined ? { repoRoot: req.repoRoot } : {}), force: true });
    const latestVersion = ctx.latestCliVer(), currentVersion = snapshot.cliVersion;
    const updateAvailable = Boolean(currentVersion && compareSemver(latestVersion, currentVersion) > 0);
    const message = !latestRes.ok ? m.worker_cli_check_failed({ error: latestRes.error ?? "network error" }, ctx.lo(locale))
      : snapshot.cliMissing ? m.worker_cli_check_missing({ plugin: PLUGIN_VERSION }, ctx.lo(locale))
        : compareSemver(latestVersion, PLUGIN_VERSION) > 0 ? m.worker_cli_check_newer({ latest: latestVersion, plugin: PLUGIN_VERSION }, ctx.lo(locale))
          : updateAvailable ? m.worker_cli_check_sync({ plugin: PLUGIN_VERSION, current: currentVersion ?? "" }, ctx.lo(locale))
            : m.worker_cli_check_up_to_date({ version: currentVersion ?? PLUGIN_VERSION }, ctx.lo(locale));
    ctx.storage.logDiag({ level: latestRes.ok ? "info" : "warn", event: "v1.checkUpdate", hostId: targetHost, durationMs: ctx.nowFn() - startedAt, detail: `latest=${latestVersion} current=${currentVersion ?? "missing"} updateAvailable=${String(updateAvailable)}${latestRes.error ? ` err=${latestRes.error}` : ""}` });
    return { ok: latestRes.ok, latestVersion, currentVersion, updateAvailable, message, snapshot };
  });

  ctx.on<{ readonly hostId?: string }, V1DiagnosticsListResponse>("diagnostics.list", async (req) => { await ctx.storage.ensureDiagHydrated(); const hostId = ctx.resolveTargetHost(req?.hostId); return { hostId, ...ctx.storage.buildHostDiagReport(hostId) }; });
  ctx.on<{ readonly text?: string }, { readonly ok: boolean }>("diagnostics.copy", async (req) => {
    const text = typeof req?.text === "string" ? req.text : "";
    return { ok: text.length > 0 && text.length <= DIAG_COPY_MAX_CHARS ? await ctx.copyClipboardFn(redactSecrets(text)) : false };
  });
  ctx.on<{ readonly hostId?: string; readonly text?: string }, V1DiagnosticsExportResponse>("diagnostics.export", async (req) => {
    await ctx.storage.ensureDiagHydrated();
    try {
      const targetHost = ctx.resolveTargetHost(req?.hostId);
      const content = typeof req?.text === "string" && req.text.trim() ? redactSecrets(req.text) : ctx.storage.buildHostDiagReport(targetHost).reportText;
      const logsDir = ctx.deps.exportLogsDir ?? join(homedir(), ".local", "state", "owlgate", "logs");
      mkdirSync(logsDir, { recursive: true });
      const filePath = join(logsDir, `owlgate-diag-${new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19)}.log`);
      writeFileSync(filePath, content, "utf8");
      ctx.storage.logDiag({ level: "info", event: "diagnostics.export", hostId: targetHost, detail: `exported to ${filePath}` });
      return { ok: true, path: filePath };
    } catch (err) { return { ok: false, error: errText(err) }; }
  });
  ctx.on<{ readonly hostId?: string }, { readonly ok: boolean }>("diagnostics.clear", async (req) => {
    await ctx.storage.ensureDiagHydrated();
    if (req?.hostId) ctx.diagBuffer.clearHost(req.hostId); else ctx.diagBuffer.clear();
    if (ctx.state.diagFlushTimer !== null) { clearTimeout(ctx.state.diagFlushTimer); ctx.state.diagFlushTimer = null; }
    ctx.state.diagDirty = false;
    void ctx.orca.storage.set(STORAGE.diagLogs, ctx.diagBuffer.list()).catch(() => {});
    return { ok: true };
  });
}
