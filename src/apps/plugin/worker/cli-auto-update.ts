import { compareSemver, isPlainObject } from "../../../kernel/utils.js";
import { parseHostKey } from "../host-key.js";
import { m } from "../i18n/index.js";
import { PLUGIN_VERSION } from "../orca-env.js";
import { installRemoteCli } from "../remote-host-service.js";
import type { V1ActionResult } from "../v1-panel-service.js";
import type { WorkerContext } from "./types.js";
import { errText } from "./utils.js";

export const CLI_AUTO_UPDATE_ENV_KEY = "OWLGATE_AUTO_UPDATE_CLI";
export const CLI_AUTO_UPDATE_COOLDOWN_MS = 60_000;
export const CLI_AUTO_UPDATE_MAX_FAILURES = 2;
export const LATEST_RELEASE_TTL_MS = 6 * 60 * 60 * 1000;

export type CliAutoUpdateStatus = "idle" | "syncing" | "deferred_busy" | "skipped_unmanaged" | "tripped";

export interface CliAutoUpdateBreakerEntry {
  readonly targetVersion: string;
  readonly failures: number;
  readonly nextRetryAtMs: number;
  readonly tripped: boolean;
  readonly permanent?: boolean;
  readonly unmanaged?: boolean;
  readonly reason?: string;
}

export interface CliAutoUpdateHostState {
  readonly status: CliAutoUpdateStatus;
  readonly detail?: string;
}

export type CliAutoUpdateDecision =
  | { readonly action: "sync" }
  | { readonly action: "defer"; readonly reason: "running_pipeline" }
  | {
      readonly action: "skip";
      readonly reason:
        | "disabled"
        | "env_disabled"
        | "missing_cli"
        | "up_to_date"
        | "newer_cli"
        | "unreachable"
        | "in_flight"
        | "cooldown"
        | "tripped";
    };

export interface CliAutoUpdateEvalInput {
  readonly enabled: boolean;
  readonly envDisabled: boolean;
  readonly reachable: boolean;
  readonly inFlight: boolean;
  readonly cliMissing: boolean;
  readonly cliVersion: string | null;
  readonly pluginVersion: string;
  readonly hasRunningPipeline: boolean;
  readonly breaker: CliAutoUpdateBreakerEntry | undefined;
  readonly nowMs: number;
}

export interface InstalledOwlGatePlugin {
  readonly key: string;
  readonly version?: string | null;
  readonly isDev: boolean;
  readonly source?: string | null;
  readonly status?: string | null;
}

export interface PluginUpdateOutcome {
  readonly status: "updated" | "up_to_date" | "approval_required" | "dev_install" | "unsupported" | "error";
  readonly pluginKey: string;
  readonly command: string;
  readonly approvalCommand?: string;
  readonly detail?: string;
}

const PERMANENT_ERROR_RE =
  /node\s*>=\s*24|shim-preserved|unmanaged|no usable.*workspace|no workspace|工作区|not a regular file|not a directory/i;
const SAFE_PLUGIN_KEY_RE = /^[A-Za-z0-9._-]+$/;

export function isEnvCliAutoUpdateDisabled(env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  const raw = env[CLI_AUTO_UPDATE_ENV_KEY]?.trim().toLowerCase();
  return raw === "0" || raw === "false" || raw === "off" || raw === "no";
}

export function isPermanentCliAutoUpdateError(detail: string): boolean {
  return PERMANENT_ERROR_RE.test(detail);
}

export function evaluateCliAutoUpdate(input: CliAutoUpdateEvalInput): CliAutoUpdateDecision {
  if (input.envDisabled) return { action: "skip", reason: "env_disabled" };
  if (!input.enabled) return { action: "skip", reason: "disabled" };
  if (input.inFlight) return { action: "skip", reason: "in_flight" };
  if (!input.reachable) return { action: "skip", reason: "unreachable" };
  if (input.cliMissing || !input.cliVersion) return { action: "skip", reason: "missing_cli" };
  const cmp = compareSemver(input.pluginVersion, input.cliVersion);
  if (cmp === 0) return { action: "skip", reason: "up_to_date" };
  if (cmp < 0) return { action: "skip", reason: "newer_cli" };
  const breaker = input.breaker && input.breaker.targetVersion === input.pluginVersion ? input.breaker : undefined;
  if (breaker?.tripped) return { action: "skip", reason: "tripped" };
  if (breaker && input.nowMs < breaker.nextRetryAtMs) return { action: "skip", reason: "cooldown" };
  if (input.hasRunningPipeline) return { action: "defer", reason: "running_pipeline" };
  return { action: "sync" };
}

export function recordCliAutoUpdateFailure(
  prev: CliAutoUpdateBreakerEntry | undefined,
  targetVersion: string,
  nowMs: number,
  detail: string,
  opts: { readonly forceTrip?: boolean; readonly unmanaged?: boolean } = {},
): CliAutoUpdateBreakerEntry {
  const prevFailures = prev && prev.targetVersion === targetVersion ? prev.failures : 0;
  const failures = prevFailures + 1;
  const permanent = Boolean(opts.forceTrip || opts.unmanaged || isPermanentCliAutoUpdateError(detail));
  const tripped = permanent || failures >= CLI_AUTO_UPDATE_MAX_FAILURES;
  return {
    targetVersion,
    failures,
    nextRetryAtMs: tripped ? Number.POSITIVE_INFINITY : nowMs + CLI_AUTO_UPDATE_COOLDOWN_MS,
    tripped,
    ...(permanent ? { permanent: true } : {}),
    ...(opts.unmanaged ? { unmanaged: true } : {}),
    reason: detail,
  };
}

export function deriveCliAutoUpdateHostState(
  breaker: CliAutoUpdateBreakerEntry | undefined,
  pluginVersion: string,
  inFlight: boolean,
  deferredBusy: boolean,
): CliAutoUpdateHostState {
  if (inFlight) return { status: "syncing" };
  if (deferredBusy) return { status: "deferred_busy" };
  if (breaker && breaker.targetVersion === pluginVersion && breaker.tripped) {
    return {
      status: breaker.unmanaged ? "skipped_unmanaged" : "tripped",
      ...(breaker.reason ? { detail: breaker.reason } : {}),
    };
  }
  return { status: "idle" };
}

export function parseInstalledOwlGatePlugin(raw: unknown): InstalledOwlGatePlugin | null {
  const list = Array.isArray(raw)
    ? raw
    : isPlainObject(raw) && Array.isArray(raw["plugins"])
      ? raw["plugins"]
      : isPlainObject(raw) && isPlainObject(raw["result"]) && Array.isArray(raw["result"]["plugins"])
        ? raw["result"]["plugins"]
        : [];
  for (const item of list) {
    if (!isPlainObject(item)) continue;
    const id = typeof item["id"] === "string" ? item["id"].trim() : typeof item["pluginId"] === "string" ? item["pluginId"].trim() : "";
    const key = typeof item["key"] === "string" ? item["key"].trim() : typeof item["pluginKey"] === "string" ? item["pluginKey"].trim() : id;
    const name = typeof item["name"] === "string" ? item["name"].trim() : "";
    const matched =
      id.toLowerCase() === "owlgate"
      || key.toLowerCase() === "owlgate"
      || key.toLowerCase().endsWith(".owlgate")
      || name.toLowerCase() === "owlgate";
    if (!matched || !key || !SAFE_PLUGIN_KEY_RE.test(key)) continue;
    const source = typeof item["source"] === "string" ? item["source"].trim()
      : typeof item["installKind"] === "string" ? item["installKind"].trim() : null;
    const status = typeof item["status"] === "string" ? item["status"].trim() : null;
    const version = typeof item["version"] === "string" ? item["version"].trim() : null;
    const isDev = Boolean(
      item["dev"] === true
      || item["isDev"] === true
      || source?.toLowerCase() === "dev"
      || status?.toLowerCase() === "dev",
    );
    return { key, version, isDev, source, status };
  }
  return null;
}

function extractApproveCommand(
  pluginKey: string,
  parsed: Record<string, unknown> | null,
  combinedText: string,
): string | undefined {
  const errObj = parsed && isPlainObject(parsed["error"]) ? parsed["error"] : null;
  const errData = errObj && isPlainObject(errObj["data"]) ? errObj["data"] : null;
  const directCmd =
    (typeof errData?.["approveCommand"] === "string" && errData["approveCommand"].trim())
    || (typeof errData?.["command"] === "string" && errData["command"].includes("--approve") && errData["command"].trim())
    || null;
  if (directCmd) return directCmd;
  const fp =
    (typeof errData?.["fingerprint"] === "string" && errData["fingerprint"].trim())
    || (typeof errData?.["approvalFingerprint"] === "string" && errData["approvalFingerprint"].trim())
    || (/--approve\s+([A-Za-z0-9._:-]+)/.exec(combinedText)?.[1] ?? null)
    || (/\b(ap1-[A-Za-z0-9._-]+)\b/.exec(combinedText)?.[1] ?? null);
  return fp ? `orca plugin update ${pluginKey} --approve ${fp}` : undefined;
}

export function parsePluginUpdateOutcome(
  exitCode: number,
  stdout: string,
  stderr: string,
  pluginKey: string,
): PluginUpdateOutcome {
  const command = `orca plugin update ${pluginKey}`;
  const trimmedOut = stdout.trim();
  let parsed: Record<string, unknown> | null = null;
  if (trimmedOut.startsWith("{")) {
    try {
      const candidate: unknown = JSON.parse(trimmedOut);
      if (isPlainObject(candidate)) parsed = candidate;
    } catch {}
  }
  const errObj = parsed && isPlainObject(parsed["error"]) ? parsed["error"] : null;
  const errCode = typeof errObj?.["code"] === "string" ? errObj["code"].trim() : "";
  const errMsg = typeof errObj?.["message"] === "string" ? errObj["message"].trim() : "";
  const combined = `${errMsg}\n${stderr}\n${stdout}`;

  if (
    exitCode === 3
    || errCode === "approval_required"
    || errCode === "approval_stale"
    || /approval_required|approval_stale|--approve\s+/i.test(combined)
  ) {
    const approvalCommand = extractApproveCommand(pluginKey, parsed, combined);
    return {
      status: "approval_required",
      pluginKey,
      command,
      ...(approvalCommand ? { approvalCommand } : {}),
      detail: errMsg || stderr.trim() || "Additional plugin approval required.",
    };
  }

  if (/plugin service is not available|unknown command/i.test(combined)) {
    return { status: "unsupported", pluginKey, command, detail: errMsg || stderr.trim() || "Plugin update command unavailable." };
  }

  if (exitCode === 0 && parsed?.["ok"] !== false) {
    const resObj = parsed && isPlainObject(parsed["result"]) ? parsed["result"] : null;
    const alreadyUpToDate = resObj?.["updated"] === false || resObj?.["alreadyUpToDate"] === true || /already up to date/i.test(trimmedOut);
    return { status: alreadyUpToDate ? "up_to_date" : "updated", pluginKey, command };
  }

  const firstErrLine = errMsg || stderr.split(/\r?\n/).find((l) => l.trim().length > 0)?.trim() || `orca plugin update exited with code ${exitCode}`;
  return { status: "error", pluginKey, command, detail: firstErrLine };
}

export function createCliAutoUpdateController(
  ctx: WorkerContext,
): Pick<WorkerContext, "runInstallCliSingleflight" | "maybeTriggerCliAutoUpdate" | "maybeRepairLocalCliShim" | "schedulePairedAutoUpdateChecks"> {
  const MAX_BOOT_PAIRED_CHECKS = 8;
  let localShimRepairInFlight: Promise<void> | null = null;
  const pairedBootCheckInFlight = new Set<string>();
  const postHostDecoratedIfActive = (targetHost: string): void => {
    if (ctx.state.workerDisposed || ctx.state.activeHostId !== targetHost) return;
    const base = ctx.lastSnapshotByHost.get(targetHost) ?? ctx.goodHostSnap.get(targetHost)?.snap;
    if (!base) return;
    ctx.orca.panels.post("v1.snapshot.updated", ctx.snapshots.decorateSnapshot(base, false, false));
  };

  const runInstallCliSingleflight: WorkerContext["runInstallCliSingleflight"] = (targetHost, opts = {}) => {
    const existing = ctx.inFlightCliInstall.get(targetHost);
    if (existing) return existing;
    const locale = opts.locale ?? ctx.state.currentLocale;
    const trigger = opts.trigger ?? "manual";
    const parsed = parseHostKey(targetHost);
    const startedAt = ctx.nowFn();
    const diagEvent = trigger === "auto" ? "cli.autoUpdate" : "v1.installCli";

    const task = (async (): Promise<V1ActionResult> => {
      ctx.cliAutoUpdateDeferredHosts.delete(targetHost);
      if (trigger === "auto") postHostDecoratedIfActive(targetHost);

      if (parsed.kind === "local") {
        const inst = ctx.installLocalCliFn();
        ctx.storage.logDiag({
          level: inst.installedPath ? "info" : "error",
          event: diagEvent,
          hostId: "local",
          durationMs: ctx.nowFn() - startedAt,
          detail: inst.installedPath ? `local cli ready at ${inst.installedPath}` : (inst.error ?? "install failed"),
        });
        if (!inst.installedPath) {
          const err = inst.error ?? m.worker_cli_install_failed({}, ctx.lo(locale));
          if (trigger === "auto") {
            ctx.cliAutoUpdateBreakerByHost.set("local", recordCliAutoUpdateFailure(ctx.cliAutoUpdateBreakerByHost.get("local"), PLUGIN_VERSION, ctx.nowFn(), err));
            postHostDecoratedIfActive("local");
          }
          return { ok: false, error: err };
        }
        const refreshed = await ctx.snapshots.buildSnapshotForHost({
          hostId: "local",
          ...(opts.repoRoot !== undefined ? { repoRoot: opts.repoRoot } : {}),
          force: true,
          skipAutoSync: true,
        });
        const stillOutdated = Boolean(refreshed.cliVersion && compareSemver(PLUGIN_VERSION, refreshed.cliVersion) > 0);
        if (trigger === "auto" && (inst.preserved || stillOutdated)) {
          ctx.cliAutoUpdateBreakerByHost.set(
            "local",
            recordCliAutoUpdateFailure(
              ctx.cliAutoUpdateBreakerByHost.get("local"),
              PLUGIN_VERSION,
              ctx.nowFn(),
              inst.preserved ? `SHIM-PRESERVED (${inst.installedPath})` : `unmanaged CLI shadowed (v${refreshed.cliVersion})`,
              { forceTrip: true, unmanaged: true },
            ),
          );
        } else {
          ctx.cliAutoUpdateBreakerByHost.delete("local");
        }
        const finalSnap = ctx.snapshots.decorateSnapshot(refreshed, true, true);
        if (trigger === "auto" && ctx.state.activeHostId === "local") ctx.orca.panels.post("v1.snapshot.updated", finalSnap);
        return {
          ok: true,
          message: inst.preserved ? m.worker_cli_preserved({ path: inst.installedPath }, ctx.lo(locale)) : m.worker_cli_ready({ path: inst.installedPath }, ctx.lo(locale)),
          snapshot: finalSnap,
        };
      }

      const res = await installRemoteCli(parsed.envName, ctx.hosts.remoteOpsFor(locale));
      ctx.storage.logDiag({
        level: res.ok ? "info" : "error",
        event: diagEvent,
        hostId: targetHost,
        durationMs: ctx.nowFn() - startedAt,
        detail: `v${PLUGIN_VERSION}: ${res.message}`,
      });
      if (!res.ok) {
        if (trigger === "auto") {
          ctx.cliAutoUpdateBreakerByHost.set(targetHost, recordCliAutoUpdateFailure(ctx.cliAutoUpdateBreakerByHost.get(targetHost), PLUGIN_VERSION, ctx.nowFn(), res.message));
          postHostDecoratedIfActive(targetHost);
        }
        return { ok: false, error: res.message };
      }

      if (trigger === "manual" && ctx.nowFn() - startedAt >= 85_000) {
        ctx.cliAutoUpdateBreakerByHost.delete(targetHost);
        void ctx.snapshots.refreshAndPost(targetHost, opts.repoRoot, { skipAutoSync: true }).catch(() => {});
        return { ok: true, message: res.message };
      }

      const refreshed = await ctx.snapshots.buildSnapshotForHost({
        hostId: targetHost,
        ...(opts.repoRoot !== undefined ? { repoRoot: opts.repoRoot } : {}),
        force: true,
        skipAutoSync: true,
      });
      const preserved = /preserved|已保留/i.test(res.message);
      const stillOutdated = Boolean(refreshed.cliVersion && compareSemver(PLUGIN_VERSION, refreshed.cliVersion) > 0);
      if (trigger === "auto" && (preserved || stillOutdated)) {
        ctx.cliAutoUpdateBreakerByHost.set(
          targetHost,
          recordCliAutoUpdateFailure(
            ctx.cliAutoUpdateBreakerByHost.get(targetHost),
            PLUGIN_VERSION,
            ctx.nowFn(),
            preserved ? "SHIM-PRESERVED" : `unmanaged CLI shadowed (v${refreshed.cliVersion})`,
            { forceTrip: true, unmanaged: true },
          ),
        );
      } else {
        ctx.cliAutoUpdateBreakerByHost.delete(targetHost);
      }
      const finalSnap = ctx.snapshots.decorateSnapshot(refreshed, !refreshed.dataStale, true);
      if (trigger === "manual" || ctx.state.activeHostId === targetHost) ctx.orca.panels.post("v1.snapshot.updated", finalSnap);
      return { ok: true, message: res.message, snapshot: finalSnap };
    })();

    ctx.inFlightCliInstall.set(targetHost, task);
    void task.finally(() => {
      if (ctx.inFlightCliInstall.get(targetHost) === task) ctx.inFlightCliInstall.delete(targetHost);
      if (trigger === "auto") postHostDecoratedIfActive(targetHost);
    });
    return task;
  };

  const maybeTriggerCliAutoUpdate: WorkerContext["maybeTriggerCliAutoUpdate"] = (targetHost, snap, opts = {}) => {
    if (ctx.state.workerDisposed || !ctx.deps.autoSyncCli || targetHost === "local") return;
    const hostEntry = snap.hosts.find((h) => h.hostId === targetHost);
    const reachable = opts.reachable ?? Boolean(!snap.dataStale && hostEntry?.reachable !== false && !hostEntry?.stale);
    const hasRunningPipeline = snap.pipelines.some((p) => p.state === "running");
    const decision = evaluateCliAutoUpdate({
      enabled: ctx.state.cliAutoUpdateEnabled,
      envDisabled: ctx.state.cliAutoUpdateEnvDisabled,
      reachable,
      inFlight: ctx.inFlightCliInstall.has(targetHost),
      cliMissing: snap.cliMissing,
      cliVersion: snap.cliVersion,
      pluginVersion: PLUGIN_VERSION,
      hasRunningPipeline,
      breaker: ctx.cliAutoUpdateBreakerByHost.get(targetHost),
      nowMs: ctx.nowFn(),
    });
    if (decision.action === "defer") {
      if (!ctx.cliAutoUpdateDeferredHosts.has(targetHost)) {
        ctx.cliAutoUpdateDeferredHosts.add(targetHost);
        ctx.storage.logDiag({ level: "info", event: "cli.autoUpdate", hostId: targetHost, detail: "deferred while pipeline is running" });
        postHostDecoratedIfActive(targetHost);
      }
      return;
    }
    if (decision.action !== "sync") {
      if (ctx.cliAutoUpdateDeferredHosts.delete(targetHost)) postHostDecoratedIfActive(targetHost);
      return;
    }
    ctx.cliAutoUpdateDeferredHosts.delete(targetHost);
    void runInstallCliSingleflight(targetHost, { repoRoot: snap.repoRoot, locale: ctx.state.currentLocale, trigger: "auto" }).catch((err) => {
      const msg = errText(err);
      ctx.cliAutoUpdateBreakerByHost.set(targetHost, recordCliAutoUpdateFailure(ctx.cliAutoUpdateBreakerByHost.get(targetHost), PLUGIN_VERSION, ctx.nowFn(), msg));
      ctx.storage.logDiag({ level: "warn", event: "cli.autoUpdate", hostId: targetHost, detail: msg });
      postHostDecoratedIfActive(targetHost);
    });
  };

  const maybeRepairLocalCliShim: WorkerContext["maybeRepairLocalCliShim"] = async (opts = {}) => {
    if (!ctx.repairLocalCliShimFn) return;
    if (ctx.state.workerDisposed || ctx.state.cliAutoUpdateEnvDisabled || !ctx.state.cliAutoUpdateEnabled) {
      ctx.state.localShimRepairPending = false;
      if (ctx.cliAutoUpdateDeferredHosts.delete("local")) postHostDecoratedIfActive("local");
      return;
    }
    if (localShimRepairInFlight) {
      ctx.state.localShimRepairPending = true;
      return;
    }
    const run = (async () => {
      let snap = opts.liveSnap;
      if (!snap) {
        try {
          snap = await ctx.snapshots.buildSnapshotForHost({
            hostId: "local",
            force: true,
            updateActiveHost: false,
            rememberRepo: false,
            skipAutoSync: true,
          });
        } catch (err) {
          ctx.state.localShimRepairPending = true;
          ctx.storage.logDiag({ level: "warn", event: "localCli.repair", hostId: "local", detail: errText(err) });
          return;
        }
      }
      if (ctx.state.workerDisposed || ctx.state.cliAutoUpdateEnvDisabled || !ctx.state.cliAutoUpdateEnabled) {
        ctx.state.localShimRepairPending = false;
        if (ctx.cliAutoUpdateDeferredHosts.delete("local")) postHostDecoratedIfActive("local");
        return;
      }
      const hasRunningPipeline = snap.pipelines.some((p) => p.state === "running");
      if (hasRunningPipeline) {
        ctx.state.localShimRepairPending = true;
        if (!ctx.cliAutoUpdateDeferredHosts.has("local")) {
          ctx.cliAutoUpdateDeferredHosts.add("local");
          ctx.storage.logDiag({ level: "info", event: "localCli.repair", hostId: "local", detail: "deferred local shim repair while pipeline is running" });
          postHostDecoratedIfActive("local");
        }
        return;
      }
      ctx.state.localShimRepairPending = false;
      const wasDeferred = ctx.cliAutoUpdateDeferredHosts.delete("local");
      try {
        const res = ctx.repairLocalCliShimFn!();
        if (res.repaired) ctx.storage.logDiag({ level: "info", event: "localCli.repair", hostId: "local", detail: `repaired stale managed shim at ${res.installedPath ?? "default"}` });
        else if (res.reason === "error" && res.error) ctx.storage.logDiag({ level: "warn", event: "localCli.repair", hostId: "local", detail: res.error });
      } catch (err) {
        ctx.storage.logDiag({ level: "warn", event: "localCli.repair", hostId: "local", detail: errText(err) });
      }
      if (wasDeferred) postHostDecoratedIfActive("local");
    })();
    localShimRepairInFlight = run;
    try {
      await run;
    } finally {
      if (localShimRepairInFlight === run) localShimRepairInFlight = null;
    }
  };

  const schedulePairedAutoUpdateChecks: WorkerContext["schedulePairedAutoUpdateChecks"] = (entries) => {
    if (ctx.state.workerDisposed || !ctx.deps.autoSyncCli || ctx.state.cliAutoUpdateEnvDisabled || !ctx.state.cliAutoUpdateEnabled) return;
    const targets = entries
      .filter((h) => h.kind === "environment" && h.hostId !== "local" && Boolean(h.envName))
      .slice(0, MAX_BOOT_PAIRED_CHECKS)
      .map((h) => h.hostId)
      .filter((hostId) => !pairedBootCheckInFlight.has(hostId));
    if (targets.length === 0) return;
    for (const hostId of targets) pairedBootCheckInFlight.add(hostId);
    void (async () => {
      try {
        for (const hostId of targets) {
          if (ctx.state.workerDisposed || ctx.state.cliAutoUpdateEnvDisabled || !ctx.state.cliAutoUpdateEnabled) break;
          try {
            if (ctx.snapshots.findInFlightSnapshotForHost(hostId)) continue;
            await ctx.snapshots.buildSnapshotForHost({
              hostId,
              force: true,
              updateActiveHost: false,
              rememberRepo: false,
            });
          } catch {}
        }
      } finally {
        for (const hostId of targets) pairedBootCheckInFlight.delete(hostId);
      }
    })();
  };

  return { runInstallCliSingleflight, maybeTriggerCliAutoUpdate, maybeRepairLocalCliShim, schedulePairedAutoUpdateChecks };
}
