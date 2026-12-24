import type { SnapshotBoard } from "../snapshots/board.js";
import type { SnapshotReader } from "../snapshots/reader.js";
import type { V1PanelSnapshot } from "../views/snapshot.js";
import type { DiagnosticsLog } from "../worker/diagnostics-log.js";
import type { WorkerSession } from "../worker/session.js";
import { isReviewRunning } from "./cli-updater.js";
import type { UpdateState } from "./state.js";

export interface ShimRepaired { readonly repaired: boolean; readonly installedPath: string | null; readonly reason: string; readonly error?: string }
interface Parts { readonly session: WorkerSession; readonly updates: UpdateState; readonly reader: SnapshotReader; readonly board: SnapshotBoard; readonly log: DiagnosticsLog; /** Absent when this installation leaves the command alone. */ readonly repair: (() => ShimRepaired) | null }

/** The `owlgate` command on this machine names the folder of the plugin. After an update of the plugin it names the old folder. A running review still uses that, so the repair waits for it. */
export class ShimRepair {
  private isPending = false;
  private running: Promise<void> | null = null;
  constructor(private readonly parts: Parts) {}

  cancel(): void { this.isPending = false; }
  /** A new state of this machine can show that the review is over. */
  async consider(snap: V1PanelSnapshot): Promise<void> { if (this.isPending) await this.run(snap); }

  async run(known?: V1PanelSnapshot): Promise<void> {
    if (!this.parts.repair || this.isOff()) return;
    if (this.running) {
      this.isPending = true;
      return;
    }
    this.running = this.repairWhenIdle(this.parts.repair, known).finally(() => { this.running = null; });
    await this.running;
  }
  private isOff(): boolean {
    const { session, updates } = this.parts;
    if (!session.isDisposed && updates.isAllowed) return false;
    this.isPending = false;
    this.setDeferred(false);
    return true;
  }
  private async repairWhenIdle(repair: () => ShimRepaired, known: V1PanelSnapshot | undefined): Promise<void> {
    let snap: V1PanelSnapshot;
    try { snap = known ?? await this.parts.reader.read({ hostId: "local", force: true, isProbe: true, skipUpdate: true }); } catch (err) {
      this.isPending = true;
      return this.note("warn", err instanceof Error ? err.message : String(err));
    }
    if (this.isOff()) return;
    this.isPending = isReviewRunning(snap);
    if (this.isPending) return this.setDeferred(true, "deferred local shim repair while pipeline is running");
    try {
      const { repaired, installedPath, reason, error } = repair();
      if (repaired) this.note("info", `repaired stale managed shim at ${installedPath ?? "default"}`);
      else if (reason === "error" && error) this.note("warn", error);
    } catch (err) { this.note("warn", err instanceof Error ? err.message : String(err)); }
    this.setDeferred(false);
  }
  private setDeferred(isDeferred: boolean, note?: string): void {
    if (!this.parts.updates.setDeferred("local", isDeferred)) return;
    if (note) this.note("info", note);
    this.parts.board.repost("local");
  }
  private note(level: "info" | "warn", detail: string): void { this.parts.log.add({ level, event: "localCli.repair", hostId: "local", detail }); }
}
