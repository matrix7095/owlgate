import { isOver } from "./lifetime.js";
import type { TerminalMode, TermMetrics } from "./types.js";

/** Runs one command in a terminal of another host: in the one that is still open, or else in a new one. How that is done depends on the driver. */
export interface Failure { readonly ok: false; readonly error: string; readonly timedOut?: boolean; /** Nothing has happened on the host, so another way may be tried. */ readonly fallback: boolean }
export const failure = (error: string, { fallback = false, timedOut = false }: { readonly fallback?: boolean; readonly timedOut?: boolean } = {}): Failure => ({ ok: false, error, fallback, ...(timedOut ? { timedOut } : {}) });

export interface Output { readonly ok: true; readonly lines: readonly string[]; readonly truncated: boolean; readonly timedOut?: boolean }
export type TerminalResult = (Output | Failure) & { readonly metrics: TermMetrics };

export interface TerminalCommand {
  readonly title: string;
  /** Starts the command in a new terminal. */
  readonly create: string;
  /** The lines that start it in a terminal that is already open, when they differ. */
  readonly send?: readonly string[];
  /** Asks the status process in an open terminal for the next status, in place of a command. */
  readonly statusToken?: string;
  readonly isDone: (lines: readonly string[]) => boolean;
}
/** `timeoutMs` is for the reading. `deadlineMs` ends the whole run. */
export interface TerminalLimits { readonly timeoutMs: number; readonly deadlineMs?: number | undefined; readonly createTimeoutMs?: number | undefined; readonly pollIntervalMs: number }

/** `retry` means that the command did not reach the terminal. */
export type Sent = "sent" | "retry" | Failure;
export interface TerminalDriver {
  /** Set when this way does not exist here. */
  unavailable(): Failure | null;
  /** The id of the open terminal, when it still fits. One that does not fit is closed. */
  takeCached(): string | null;
  send(id: string): Promise<Sent>;
  create(): Promise<{ readonly ok: true; readonly id: string; readonly canReuse: boolean } | Failure>;
  read(id: string, canReuse: boolean): Promise<(Output & { readonly keepOpen: boolean }) | Failure>;
  keep(id: string): void;
  /** Closes the terminal of a command that did not end well. */
  discard(id: string): void;
  readonly notOpened: string;
  readonly closedAgain: string;
}

/** Counts what a run costs. The diagnostics show it. */
export class RunMeter {
  mode: TerminalMode = "create";
  stageMs = 0; readPolls = 0; readMs = 0; spawns = 0;
  private readonly startedMs = Date.now();
  addRead(ms: number): void { this.readPolls += 1; this.readMs += ms; }
  read(): TermMetrics { return { mode: this.mode, stageMs: this.stageMs, readPolls: this.readPolls, readMs: this.readMs, totalMs: Date.now() - this.startedMs, spawns: this.spawns }; }
}
export const NO_RUN: TermMetrics = { mode: "create", stageMs: 0, readPolls: 0, readMs: 0, totalMs: 0, spawns: 0 };

export async function runInTerminal(startEpoch: number, driver: TerminalDriver, meter: RunMeter): Promise<TerminalResult> {
  const result = await run(startEpoch, driver, meter);
  return { ...result, metrics: meter.read() };
}

async function run(startEpoch: number, driver: TerminalDriver, meter: RunMeter): Promise<Output | Failure> {
  const missing = driver.unavailable();
  if (missing) return missing;
  if (isOver(startEpoch)) return failure(driver.notOpened);
  const cached = driver.takeCached();
  if (cached) {
    meter.mode = "send";
    const sent = await driver.send(cached);
    if (sent === "sent") return readOutput(driver, cached, true);
    if (sent !== "retry") return sent;
    meter.mode = "recreate";
    if (isOver(startEpoch)) return failure(driver.notOpened);
  }
  const created = await driver.create();
  if (!created.ok) return created;
  if (isOver(startEpoch)) {
    driver.discard(created.id);
    return failure(driver.closedAgain);
  }
  return readOutput(driver, created.id, created.canReuse);
}

async function readOutput(driver: TerminalDriver, id: string, canReuse: boolean): Promise<Output | Failure> {
  let isKept = false;
  try {
    const read = await driver.read(id, canReuse);
    if (!read.ok) return read;
    const { keepOpen, ...output } = read;
    if (keepOpen) driver.keep(id);
    isKept = keepOpen;
    return output;
  } finally { if (!isKept) driver.discard(id); }
}
