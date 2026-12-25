import type { InstalledOwlGatePlugin, PluginUpdateOutcome } from "../../../adapters/orca-cli/plugin.js";
import { compareSemver, normalizeVersion } from "../../../kernel/utils.js";
import { m, type SupportedLocale } from "../i18n/index.js";
import { PLUGIN_VERSION } from "../plugin-version.js";
import type { SnapshotBoard } from "../snapshots/board.js";
import type { SnapshotReader } from "../snapshots/reader.js";
import type { V1CheckUpdateResponse, V1UpdatePluginResult } from "../views/replies.js";
import type { DiagnosticsLog } from "../worker/diagnostics-log.js";
import type { HostRequest } from "../worker/presence.js";
import type { WorkerSession } from "../worker/session.js";
import type { UpdateState } from "./state.js";

interface Parts {
  readonly session: WorkerSession; readonly updates: UpdateState; readonly reader: SnapshotReader; readonly board: SnapshotBoard; readonly log: DiagnosticsLog; readonly now: () => number;
  readonly fetchTag: () => Promise<{ readonly ok: boolean; readonly tag?: string; readonly error?: string }>; readonly inspect: () => Promise<InstalledOwlGatePlugin | null>; readonly update: (key: string) => Promise<PluginUpdateOutcome>;
}

const HOUR_MS = 60 * 60_000;

/** Looks for a new version of the plugin, and has Orca install it. */
export class PluginUpdater {
  private running: Promise<V1UpdatePluginResult> | null = null;
  private timer: NodeJS.Timeout | undefined;
  /** The newer version that the panel shows already. */
  private told: string | null = null;
  constructor(private readonly parts: Parts) {}

  /** Orca can stay open for days, so looking once at the start is not enough. The answer of GitHub is used for six hours. */
  async watch(): Promise<void> {
    this.timer = setInterval(() => void this.tellIfNewer().catch(() => {}), HOUR_MS).unref();
    await this.tellIfNewer();
  }
  stop(): void { clearInterval(this.timer); }
  private async tellIfNewer(): Promise<void> {
    const { session, updates, board } = this.parts;
    if (!updates.isLatestFresh) await this.lookUp().catch(() => {});
    const { targetVersion } = updates;
    if (session.isDisposed || targetVersion === PLUGIN_VERSION || targetVersion === this.told) return;
    this.told = targetVersion;
    await this.learnPlugin();
    board.repost(session.activeHost);
  }
  private async lookUp(): Promise<{ readonly ok: boolean; readonly error?: string }> {
    const { session, updates, fetchTag } = this.parts, { ok, tag, error } = await fetchTag(), version = ok && tag ? normalizeVersion(tag) : null;
    if (version && !session.isDisposed) updates.setLatest(version);
    return { ok, ...(error ? { error } : {}) };
  }
  private async learnPlugin(): Promise<InstalledOwlGatePlugin | null> {
    const { updates, inspect } = this.parts;
    return updates.plugin ??= await inspect().catch(() => null);
  }

  async check(request: HostRequest): Promise<V1CheckUpdateResponse> {
    const { session, updates, reader, log, now } = this.parts, hostId = session.hostOf(request.hostId), lo = { locale: session.localeOf(request) }, startedAt = now(), { ok, error } = await this.lookUp();
    if (ok && updates.targetVersion !== PLUGIN_VERSION) await this.learnPlugin();
    const snapshot = await reader.read({ hostId, repoRoot: request.repoRoot, force: true }), latestVersion = updates.targetVersion, { cliVersion: currentVersion, cliMissing } = snapshot, plugin = PLUGIN_VERSION;
    const updateAvailable = Boolean(currentVersion && compareSemver(latestVersion, currentVersion) > 0);
    const describe = () => {
      if (!ok) return m.worker_cli_check_failed({ error: error ?? "network error" }, lo);
      if (cliMissing) return m.worker_cli_check_missing({ plugin }, lo);
      if (latestVersion !== plugin) return m.worker_cli_check_newer({ latest: latestVersion, plugin }, lo);
      return updateAvailable ? m.worker_cli_check_sync({ plugin, current: currentVersion ?? "" }, lo) : m.worker_cli_check_up_to_date({ version: currentVersion ?? plugin }, lo);
    };
    log.add({ level: ok ? "info" : "warn", event: "v1.checkUpdate", hostId, durationMs: now() - startedAt, detail: `latest=${latestVersion} current=${currentVersion ?? "missing"} updateAvailable=${updateAvailable}${error ? ` err=${error}` : ""}` });
    return { ok, latestVersion, currentVersion, updateAvailable, message: describe(), snapshot };
  }

  update(request: HostRequest): Promise<V1UpdatePluginResult> {
    const { session } = this.parts;
    return this.running ??= this.run(session.hostOf(request.hostId), session.localeOf(request)).finally(() => { this.running = null; });
  }
  private async run(hostId: string, locale: SupportedLocale): Promise<V1UpdatePluginResult> {
    const { updates, board, log, now, update } = this.parts, startedAt = now(), lo = { locale }, installed = await this.learnPlugin(), key = installed?.key ?? "owlgate";
    const note = (level: "info" | "warn", detail: string) => log.add({ level, event: "v1.updatePlugin", hostId: "local", durationMs: now() - startedAt, detail });
    if (installed?.isDev) {
      note("info", `dev_install key=${key}`);
      return { ok: false, status: "dev_install", pluginKey: key, command: `orca plugin update ${key}`, error: m.worker_plugin_update_dev_install({}, lo) };
    }
    const outcome = await update(key).catch((err: unknown): PluginUpdateOutcome => ({ status: "error", pluginKey: key, command: `orca plugin update ${key}`, detail: err instanceof Error ? err.message : String(err) }));
    const { status, pluginKey, command, approvalCommand, detail } = outcome, told = { status, pluginKey, command }, isDone = status === "updated" || status === "up_to_date";
    note(isDone ? "info" : "warn", `status=${status} key=${pluginKey}${detail ? ` detail=${detail}` : ""}`);
    if (isDone) {
      updates.approvalCommand = null;
      return { ok: true, ...told, message: status === "updated" ? m.worker_plugin_updated({}, lo) : m.worker_plugin_up_to_date({}, lo) };
    }
    if (status !== "approval_required") return { ok: false, ...told, error: status === "unsupported" ? m.worker_plugin_update_unsupported({ cmd: command }, lo) : m.worker_plugin_update_failed({ detail: detail ?? "unknown error" }, lo) };
    updates.approvalCommand = approvalCommand ?? `${command} --approve <fingerprint>`;
    const snapshot = board.repost(hostId);
    return { ok: false, ...told, ...(approvalCommand ? { approvalCommand } : {}), error: m.worker_plugin_update_approval_required({}, lo), ...(snapshot ? { snapshot } : {}) };
  }
}
