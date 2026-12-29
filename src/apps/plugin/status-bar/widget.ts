import type { OrcaWorkerApi } from "orca/worker";
import { callHost } from "../host-rpc.js";
import { normRepoPathKey } from "../../../kernel/path-key.js";
import type { LiveUpdates } from "../snapshots/live-updates.js";
import type { V1PanelSnapshot } from "../views/snapshot.js";
import type { WorkerSession } from "../worker/session.js";
import type { SnapshotCache } from "../worker/snapshot-cache.js";
import { hasConfiguredDelegationScript, type StatusBarDelegationKind } from "./delegation.js";
import { describeStatusBar } from "./text.js";
import { computeNextStatusBarTick, STATUSBAR_SCRIPT_POLL_MS } from "./tick.js";

interface Parts { readonly orca: OrcaWorkerApi; readonly session: WorkerSession; readonly snapshots: SnapshotCache; readonly live: LiveUpdates; readonly now: () => number }

/** The entry in Orca's status bar. It counts down by itself, and has the host read again when only the host knows what comes next. */
export class StatusBar {
  private shown = "";
  awaitingFocus = false;
  private timer: NodeJS.Timeout | undefined;
  /** The hosts for which the panel waits now, one entry for each request. */
  private readonly waiting: string[] = [];
  constructor(private readonly parts: Parts) {}

  draw(snap: V1PanelSnapshot | null = this.known(this.parts.session.activeHost)): void {
    const { orca, session, now } = this.parts, nowMs = now();
    this.stop();
    if (!orca.host.has?.("statusBar.update")) return;
    const target = session.chosenRepo(session.activeHost);
    if (this.awaitingFocus || (snap && target && normRepoPathKey(snap.repoRoot ?? "") !== normRepoPathKey(target))) snap = null;
    const entry = describeStatusBar(snap, session.locale, nowMs, this.awaitingFocus || this.waiting.includes(session.activeHost)), key = JSON.stringify(entry);
    if (key !== this.shown) void callHost(orca.host, "statusBar.update", entry).catch(() => {});
    this.shown = key;
    const { delayMs, kind, refreshScript } = computeNextStatusBarTick(snap, nowMs);
    if (delayMs !== null && !session.isDisposed) this.timer = setTimeout(() => this.tick({ hostId: snap?.hostId ?? session.activeHost, kind, asksScript: refreshScript === true, atMs: nowMs }), delayMs).unref();
  }
  stop(): void { clearTimeout(this.timer); }
  /** The header of the panel says that it syncs until this answer arrives. */
  async during<T>(hostId: string, answer: Promise<T>): Promise<T> {
    this.waiting.push(hostId);
    this.draw();
    try { return await answer; } finally {
      this.waiting.splice(this.waiting.indexOf(hostId), 1);
      this.draw();
    }
  }

  private known(hostId: string): V1PanelSnapshot | null { return this.parts.snapshots.current(hostId) ?? null; }
  private tick({ hostId, kind, asksScript, atMs }: { readonly hostId: string; readonly kind: StatusBarDelegationKind | null; readonly asksScript: boolean; readonly atMs: number }): void {
    const { session, snapshots, live, now } = this.parts, nowMs = now();
    if (session.isDisposed || nowMs <= atMs || session.activeHost !== hostId) return;
    const snap = this.known(hostId), next = computeNextStatusBarTick(snap, nowMs).kind;
    this.draw(snap);
    if (!snap || next === null) return;
    const readAtMs = [snapshots.good(hostId)?.liveAt, Date.parse(snap.refreshedAt)].find((ms) => ms !== undefined && Number.isFinite(ms)) ?? atMs, isChanged = kind !== null && next !== kind;
    const isScriptDue = asksScript && hasConfiguredDelegationScript(snap) && nowMs - readAtMs >= STATUSBAR_SCRIPT_POLL_MS;
    // The end of a quiet window follows from the clock. What comes after a lease or a script is known only to the host.
    const isUnknown = hostId === "local" || kind === "delegated_lease" || kind === "lease_requires_renewal" || kind === "online_override" || hasConfiguredDelegationScript(snap);
    if (isScriptDue || (isChanged && isUnknown)) live.refresh(hostId);
  }
}
