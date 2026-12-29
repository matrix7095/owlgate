import type { OrcaWorkerApi } from "orca/worker";
import type { WorkerSession } from "../worker/session.js";
import type { SnapshotBoard } from "./board.js";
import type { SnapshotReader, SnapshotRequest } from "./reader.js";

/** A paired host is asked at most this often for the sake of the status bar. */
const PAIRED_PAUSE_MS = 5_000;
interface Parts { readonly orca: OrcaWorkerApi; readonly session: WorkerSession; readonly board: SnapshotBoard; readonly reader: SnapshotReader; readonly now: () => number }

/** Reads the host in use again after something happened there, and shows the result if the owner still looks at that host. */
export class LiveUpdates {
  private readonly pairedAt = new Map<string, number>();
  private readonly watched = new Set<string>();
  /** The paired host that has to be read once more. */
  private pending: string | null = null;
  private pairedTimer: NodeJS.Timeout | undefined;
  private eventTimer: NodeJS.Timeout | undefined;

  constructor(private readonly parts: Parts) { parts.session.onHostChange(() => this.dropPaired()); }

  refresh(hostId: string): void {
    if (hostId === "local") void this.pushLocal({ bypassScriptCache: true });
    else this.refreshPaired(hostId);
  }

  async pushLocal(options: Pick<SnapshotRequest, "focus" | "focusSeq" | "skipUpdate" | "maxAgeMs" | "bypassScriptCache"> = {}): Promise<void> {
    const { session, board, reader } = this.parts, localSeq = session.localFocusSeq, isShown = () => !session.isDisposed && session.activeHost === "local" && !session.isOutdated(options.focusSeq);
    if (!isShown()) return;
    // This read already covers the events that are waiting.
    if (!options.maxAgeMs) this.cancelEvent();
    try {
      const snap = await reader.read({ hostId: "local", ...options });
      if (isShown() && (options.focusSeq !== undefined || session.localFocusSeq === localSeq)) board.post(snap);
    } catch {}
  }

  /** Only the status bar needs this: an open panel asks by itself. */
  refreshPaired(hostId: string): void {
    const { orca, session, reader, now } = this.parts;
    if (session.isDisposed || hostId === "local" || session.activeHost !== hostId || !orca.host.has?.("statusBar.update")) return;
    const running = reader.running(hostId), waitMs = PAIRED_PAUSE_MS - (now() - (this.pairedAt.get(hostId) ?? 0));
    if (!running && waitMs <= 0) return this.readPaired(hostId);
    this.pending = hostId;
    if (!running) this.pairedTimer ??= setTimeout(() => {
      this.pairedTimer = undefined;
      this.refreshPending(hostId);
    }, waitMs).unref();
    else if (!this.watched.has(hostId)) {
      this.watched.add(hostId);
      const done = () => {
        this.watched.delete(hostId);
        this.refreshPending(hostId);
      };
      running.then(done, done);
    }
  }
  private refreshPending(hostId: string): void { if (this.pending === hostId) this.refreshPaired(hostId); }
  private readPaired(hostId: string): void {
    const { session, board, reader, now } = this.parts, { focusSeq } = session;
    this.dropPaired();
    this.pairedAt.set(hostId, now());
    void reader.read({ hostId }).then((snap) => { if (!session.isDisposed && session.activeHost === hostId && !session.isOutdated(focusSeq)) board.post(snap); }).catch(() => {}).finally(() => this.refreshPending(hostId));
  }
  private dropPaired(): void {
    clearTimeout(this.pairedTimer);
    this.pairedTimer = undefined;
    this.pending = null;
  }

  /** Events come in groups. Only the last one of a group counts. */
  afterEvents(delayMs: number, run: () => void): void {
    this.cancelEvent();
    this.eventTimer = setTimeout(run, delayMs).unref();
  }
  private cancelEvent(): void { clearTimeout(this.eventTimer); }
  stop(): void {
    this.cancelEvent();
    this.dropPaired();
  }
}
