import type { OrcaWorkerApi } from "orca/worker";
import { type DiagnosticLogEntry, DiagnosticRingBuffer, HostTimingTracker } from "../diagnostics.js";
import type { RemoteExecDiag } from "../hosts/types.js";
import { STORAGE } from "./storage-keys.js";

const FLUSH_MS = 1_000, MAX_ENTRIES = 150, MAX_TIMINGS = 20;
export type NewLogEntry = Omit<DiagnosticLogEntry, "at" | "source"> & { readonly source?: DiagnosticLogEntry["source"] };

/** What the owner can read when a host does not answer: the last events, and how long the commands took. */
export class DiagnosticsLog {
  readonly timings = new HostTimingTracker(MAX_TIMINGS);
  private readonly buffer = new DiagnosticRingBuffer(MAX_ENTRIES);
  private readonly commands = new Map<string, number>();
  private timer: NodeJS.Timeout | undefined;
  private isDirty = false;
  private stored: Promise<void> | undefined;

  constructor(private readonly orca: OrcaWorkerApi, private readonly now: () => number) {}

  add(entry: NewLogEntry): void {
    this.buffer.record({ source: "worker", ...entry });
    this.isDirty = true;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.flush(), FLUSH_MS).unref();
  }

  addCommand(hostId: string, diag: RemoteExecDiag): void {
    const { totalMs: durationMs, ok, error } = diag;
    this.commands.set(hostId, this.commandCount(hostId) + 1);
    this.timings.record(hostId, { durationMs, spawns: diag.spawns, ok, atMs: this.now(), transport: diag.transport, ...(error ? { error } : {}) });
    const size = diag.bytes === undefined ? "" : ` bytes=${diag.bytes} computeMs=${diag.computeMs} delta=${diag.delta}`;
    this.add({
      level: ok ? "info" : "warn", event: "remote.exec", hostId, durationMs,
      detail: `cmd=${diag.command} transport=${diag.transport} mode=${diag.mode} queueMs=${diag.queueMs ?? 0} stageMs=${diag.stageMs} readPolls=${diag.readPolls} readMs=${diag.readMs} spawns=${diag.spawns}${size} ok=${ok}${error ? ` err=${error}` : ""}`,
    });
  }
  /** Tells a caller whether its command was counted already. */
  commandCount(hostId: string): number { return this.commands.get(hostId) ?? 0; }

  async entriesFor(hostId: string): Promise<readonly DiagnosticLogEntry[]> {
    await this.readStored();
    return this.buffer.list().filter((entry) => !entry.hostId || entry.hostId === hostId);
  }
  async clear(hostId: string | undefined): Promise<void> {
    await this.readStored();
    if (hostId) this.buffer.clearHost(hostId);
    else this.buffer.clear();
    this.isDirty = true;
    void this.flush();
  }

  async flush(): Promise<void> {
    clearTimeout(this.timer);
    if (!this.isDirty) return;
    await this.readStored();
    if (!this.isDirty) return;
    this.isDirty = false;
    await this.orca.storage.set(STORAGE.diagLogs, this.buffer.list()).catch((err) => {
      this.orca.log(`[owlgate] storage.set failed key=${STORAGE.diagLogs}: ${err instanceof Error ? err.message : String(err)}`);
    });
  }

  private readStored(): Promise<void> {
    return this.stored ??= this.orca.storage.get(STORAGE.diagLogs).then((stored) => {
      if (Array.isArray(stored)) this.buffer.seed([...stored, ...this.buffer.list()]);
    }, () => {});
  }
}
