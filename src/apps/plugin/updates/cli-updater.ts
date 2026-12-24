import type { SupportedLocale } from "../i18n/index.js";
import type { OrcaCliHostEntry } from "../hosts/types.js";
import { PLUGIN_VERSION } from "../plugin-version.js";
import type { SnapshotBoard } from "../snapshots/board.js";
import type { SnapshotReader } from "../snapshots/reader.js";
import type { V1ActionResult } from "../views/replies.js";
import type { V1PanelSnapshot } from "../views/snapshot.js";
import type { DiagnosticsLog } from "../worker/diagnostics-log.js";
import type { HostClients } from "../worker/host-clients.js";
import type { WorkerSession } from "../worker/session.js";
import { isCliOutdated, type UpdateState } from "./state.js";

/** The panel stops waiting for an answer soon after this. */
const REPLY_MS = 85_000, MAX_HOSTS_AT_START = 8;
interface Parts { readonly session: WorkerSession; readonly updates: UpdateState; readonly clients: HostClients; readonly reader: SnapshotReader; readonly board: SnapshotBoard; readonly log: DiagnosticsLog; readonly now: () => number }
interface Install { readonly repoRoot?: string | null | undefined; readonly locale?: SupportedLocale }

/** Installs the CLI of this plugin on a host: when the owner asks for it, and by itself on paired hosts that have an older one. */
export class CliUpdater {
  private readonly running = new Map<string, Promise<V1ActionResult>>();
  constructor(private readonly parts: Parts) {}

  install(hostId: string, options: Install = {}): Promise<V1ActionResult> {
    this.parts.updates.succeed(hostId);
    this.parts.updates.setDeferred(hostId, false);
    return this.runOnce(hostId, options, false);
  }
  private runOnce(hostId: string, options: Install, isAuto: boolean): Promise<V1ActionResult> {
    const { updates, board } = this.parts, running = this.running.get(hostId);
    if (running) return running;
    updates.setDeferred(hostId, false);
    updates.setInstalling(hostId, true);
    if (isAuto) board.repost(hostId);
    const task = this.run(hostId, options, isAuto).finally(() => {
      this.running.delete(hostId);
      updates.setInstalling(hostId, false);
      if (isAuto) board.repost(hostId);
    });
    this.running.set(hostId, task);
    return task;
  }

  private async run(hostId: string, { repoRoot, locale }: Install, isAuto: boolean): Promise<V1ActionResult> {
    const { session, updates, clients, reader, board, log, now } = this.parts, startedAt = now(), res = await (await clients.for(hostId, locale)).installCli(), durationMs = now() - startedAt;
    log.add({ level: res.ok ? "info" : "error", event: isAuto ? "cli.autoUpdate" : "v1.installCli", hostId, durationMs, detail: `v${PLUGIN_VERSION}: ${res.ok ? res.message : res.error}` });
    if (!res.ok) {
      if (isAuto) updates.fail(hostId, res.error);
      return res;
    }
    const { ok, message, isPreserved } = res, read = () => reader.read({ hostId, repoRoot, force: true, skipUpdate: true });
    if (!isAuto && durationMs >= REPLY_MS) {
      void read().then((snap) => board.post(snap)).catch(() => {});
      return { ok, message };
    }
    const snap = await read();
    // The owner has another CLI on that host, and it is found first. Trying again would not change that.
    if (isAuto && (isPreserved || isCliOutdated(snap.cliVersion))) updates.fail(hostId, isPreserved ? "SHIM-PRESERVED" : `unmanaged CLI shadowed (v${snap.cliVersion})`, { unmanaged: true });
    else updates.succeed(hostId);
    // BUG(port): the answer to an install by hand still says `syncing`, because `runOnce` clears the mark only after it.
    const snapshot = snap.dataStale ? board.describe(snap) : board.commit(snap);
    if (!isAuto || session.activeHost === hostId) board.post(snapshot);
    return { ok, message, snapshot };
  }

  /** Decides from a new state of a paired host whether its CLI has to be updated now. */
  consider(snap: V1PanelSnapshot, isReachable: boolean): void {
    const { session, updates, board, log } = this.parts, { hostId, repoRoot } = snap;
    if (session.isDisposed || hostId === "local") return;
    const { action } = updates.decide(hostId, snap, isReachable), isDeferred = action === "defer";
    if (action === "sync") {
      void this.runOnce(hostId, { repoRoot, locale: session.locale }, true).catch((err: unknown) => {
        const detail = err instanceof Error ? err.message : String(err);
        updates.fail(hostId, detail);
        log.add({ level: "warn", event: "cli.autoUpdate", hostId, detail });
        board.repost(hostId);
      });
    } else if (updates.setDeferred(hostId, isDeferred)) {
      if (isDeferred) log.add({ level: "info", event: "cli.autoUpdate", hostId, detail: "deferred while pipeline is running" });
      board.repost(hostId);
    }
  }

  /** Reads the paired hosts one after another, so that `consider` sees each of them once. */
  async checkAll(hosts: readonly OrcaCliHostEntry[]): Promise<void> {
    const { session, updates, reader } = this.parts;
    for (const { hostId } of hosts.filter(({ kind, envName }) => kind === "environment" && envName).slice(0, MAX_HOSTS_AT_START)) {
      if (session.isDisposed || !updates.isAllowed) return;
      if (!reader.running(hostId)) await reader.read({ hostId, force: true, isProbe: true }).catch(() => {});
    }
  }
}
export const isReviewRunning = ({ pipelines }: V1PanelSnapshot): boolean => pipelines.some(({ state }) => state === "running");
