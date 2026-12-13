import { mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { OrcaCliPort } from "../../../adapters/orca-cli/index.js";
import { buildGuidanceStatus, executeGuidanceAction } from "../../shared/guidance-ops.js";
import { redactSecrets } from "../diagnostics.js";
import { parseHostKey } from "../host-key.js";
import { detectRuntimeLocale, isLocalePreference, m, resolveLocale, type LocalePreference, type SupportedLocale } from "../i18n/index.js";
import { compareSemver, normalizeVersion, PLUGIN_VERSION } from "../orca-env.js";
import { flipGuidanceStatusEnabled } from "../policy-utils.js";
import {
  defaultRunRemote, installRemoteCli, loadRemoteGuidanceStatus, loadRemoteQuotas, runRemoteGuidanceAction,
} from "../remote-host-service.js";
import type {
  V1ActionResult, V1CheckUpdateResponse, V1DiagnosticsExportResponse, V1DiagnosticsListResponse,
  V1GuidanceActionResponse, V1GuidanceStatusResponse, V1ModelsListResponse, V1PanelSnapshot,
  V1PingResult, V1QuotasListResponse, V1WorkspaceHostResponse,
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
  ctx.on<{ readonly hostId?: string; readonly repoRoot?: string | null; readonly force?: boolean; readonly cachedOnly?: boolean; readonly maxAgeMs?: number }, V1PanelSnapshot | null>(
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
          const status = buildGuidanceStatus({ ...ctx.localDbOpts, installedAgents: await ctx.storage.resolveLocalInstalledAgentsAsync(force) });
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
          const status = existing ? flipGuidanceStatusEnabled(existing.status, action === "on", locale) : buildGuidanceStatus({ ...ctx.localDbOpts, installedAgents: await ctx.storage.resolveLocalInstalledAgentsAsync(false) });
          ctx.storage.setGuidanceCache(targetHost, status);
          return { ok: true, hostId: targetHost, status, message: okLabel };
        }
        const installedAgents = await ctx.storage.resolveLocalInstalledAgentsAsync(false);
        const res = await executeGuidanceAction({ action, ...(agent ? { agent } : {}), ...ctx.localDbOpts, installedAgents });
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
    return { ok: true, hostId: targetHost, ...(r.status ? { status: r.status } : {}), message: formatLocalizedGuidanceActionMessage(okLabel, r.codexTrust ?? null, warnings, locale), ...(warnings.length ? { warnings } : {}) };
  });

  ctx.on<{ readonly hostId?: string; readonly reinstall?: boolean; readonly repoRoot?: string | null; readonly locale?: SupportedLocale }, V1ActionResult>("v1.installCli", async (req) => {
    const locale = ctx.reqLocale(req);
    const targetHost = ctx.resolveTargetHost(req?.hostId), parsed = parseHostKey(targetHost), startedAt = Date.now();
    if (parsed.kind === "local") {
      const inst = ctx.installLocalCliFn();
      ctx.storage.logDiag({ level: inst.installedPath ? "info" : "error", event: "v1.installCli", hostId: "local", durationMs: Date.now() - startedAt, detail: inst.installedPath ? `local cli ready at ${inst.installedPath}` : (inst.error ?? "install failed") });
      if (!inst.installedPath) return { ok: false, error: inst.error ?? m.worker_cli_install_failed({}, ctx.lo(locale)) };
      const snapshot = await ctx.snapshots.buildSnapshotForHost({ hostId: "local", ...(req?.repoRoot !== undefined ? { repoRoot: req.repoRoot } : {}), force: true });
      return { ok: true, message: inst.preserved ? m.worker_cli_preserved({ path: inst.installedPath }, ctx.lo(locale)) : m.worker_cli_ready({ path: inst.installedPath }, ctx.lo(locale)), snapshot };
    }
    const res = await installRemoteCli(parsed.envName, ctx.hosts.remoteOpsFor(locale));
    ctx.storage.logDiag({ level: res.ok ? "info" : "error", event: "v1.installCli", hostId: targetHost, durationMs: Date.now() - startedAt, detail: `v${PLUGIN_VERSION}: ${res.message}` });
    if (!res.ok) return { ok: false, error: res.message };
    if (Date.now() - startedAt >= 85_000) { void ctx.snapshots.refreshAndPost(targetHost, req?.repoRoot).catch(() => {}); return { ok: true, message: res.message }; }
    return { ok: true, message: res.message, snapshot: await ctx.snapshots.refreshAndPost(targetHost, req?.repoRoot) };
  });

  ctx.on<{ readonly hostId?: string; readonly repoRoot?: string | null; readonly locale?: SupportedLocale }, V1CheckUpdateResponse>("v1.checkUpdate", async (req) => {
    const locale = ctx.reqLocale(req);
    const targetHost = ctx.resolveTargetHost(req?.hostId), startedAt = ctx.nowFn(), latestRes = await ctx.fetchLatestTagFn();
    const parsedLatest = latestRes.ok && latestRes.tag ? normalizeVersion(latestRes.tag) : null;
    if (parsedLatest) ctx.state.latestRemoteVersion = parsedLatest;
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

  ctx.on<{ readonly hostId?: string }, V1DiagnosticsListResponse>("diagnostics.list", async (req) => { await ctx.storage.ensureDiagHydrated(); return ctx.storage.buildHostDiagReport(ctx.resolveTargetHost(req?.hostId)); });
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
