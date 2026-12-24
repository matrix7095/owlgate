import type { RunOrcaJson } from "../../../adapters/orca-cli/async.js";
import { isExecTimeoutError } from "../../../adapters/orca-cli/failure.js";
import { terminalArgs } from "./open-terminals.js";
import { sleep } from "./wait.js";

/** Reads a terminal with `orca terminal read` until the command in it is done. Orca numbers the lines, so each read asks only for the new ones. */
const MAX_LINES = 20_000, READ_LINES = "2000", MAX_READ_MS = 12_000, MIN_READ_MS = 1_000, MAX_TIMEOUTS_IN_A_ROW = 2;

interface Page { readonly status?: string; readonly tail?: readonly string[]; readonly limited?: boolean; readonly nextCursor?: unknown; readonly oldestCursor?: unknown; readonly latestCursor?: unknown }
export function parseTerminalCursor(value: unknown): number | null {
  const number = typeof value === "string" && /^\d+$/.test(value.trim()) ? Number(value.trim()) : value;
  return typeof number === "number" && Number.isSafeInteger(number) && number >= 0 ? number : null;
}
export const pageOf = (reply: Readonly<Record<string, unknown>>): Page | undefined => (reply["result"] as { terminal?: Page } | undefined)?.terminal;

export interface ReadRequest {
  readonly orcaBin: string; readonly envName: string; readonly id: string; readonly runJson: RunOrcaJson;
  /** The line to start from. */
  readonly cursor: number | null;
  /** 0 when the output must be complete, so that a missing line is noticed. Null when only the last lines matter. */
  readonly firstLine: 0 | null;
  readonly isDone: (lines: readonly string[]) => boolean; readonly deadline: number; readonly pollIntervalMs: number;
  readonly pause: (attempt: number) => number; readonly assertActive: () => void; readonly onRead?: (elapsedMs: number) => void;
}
export interface ReadOutcome { readonly done: boolean; readonly timedOut: boolean; /** False for an Orca that does not number the lines. */ readonly hasCursors: boolean; readonly truncated: boolean }

export class CliOutputReader {
  readonly lines: string[] = [];
  cursor: number | null;
  private hasRewound = false;
  private hasCursors = false;
  private truncated = false;
  private timeouts = 0;
  private attempt = 0;

  constructor(private readonly request: ReadRequest) { this.cursor = request.cursor; }

  /** Throws when the terminal cannot be read or has ended. */
  async read(): Promise<ReadOutcome> {
    const { deadline, assertActive, isDone, pollIntervalMs } = this.request;
    const outcome = (done: boolean, timedOut: boolean): ReadOutcome => ({ done, timedOut, hasCursors: this.hasCursors, truncated: this.truncated });
    for (;;) {
      assertActive();
      if (deadline - Date.now() <= 0) return outcome(false, true);
      const page = await this.readPage();
      if (!page) continue;
      if (this.rewind(page)) continue;
      const hasMore = this.take(page);
      if (isDone(this.lines)) return outcome(true, false);
      if (page.status === "exited" && !page.limited && this.isAtEnd(page)) throw new Error("Remote sync terminal exited");
      if (Date.now() >= deadline) return outcome(false, true);
      if (hasMore) continue;
      if (pollIntervalMs <= 0) return outcome(false, false);
      await sleep(this.request.pause(this.attempt++));
    }
  }

  /** Null after a read that took too long. Only a few of them in a row are forgiven. */
  private async readPage(): Promise<Page | null> {
    const { orcaBin, envName, id, runJson, deadline, assertActive, onRead, pause } = this.request, startedMs = Date.now();
    const from = this.cursor === null ? [] : ["--cursor", String(this.cursor)];
    let reply: Record<string, unknown>;
    try {
      reply = await runJson(orcaBin, terminalArgs("read", envName, id, ...from, "--limit", READ_LINES), Math.min(MAX_READ_MS, Math.max(MIN_READ_MS, deadline - startedMs)));
    } catch (err) {
      assertActive();
      if (!isExecTimeoutError(err) || this.timeouts >= MAX_TIMEOUTS_IN_A_ROW || Date.now() >= deadline) throw err;
      this.timeouts += 1;
      const waitMs = Math.min(pause(this.attempt++), deadline - Date.now());
      if (waitMs > 0) await sleep(waitMs);
      return null;
    } finally { onRead?.(Date.now() - startedMs); }
    this.timeouts = 0;
    assertActive();
    if (reply?.["ok"] === false) throw new Error("terminal read failed");
    return pageOf(reply) ?? {};
  }

  /** The first page of a long output is not its start. Then the reading begins again at the oldest line that is left. */
  private rewind(page: Page): boolean {
    const { firstLine, deadline } = this.request, oldest = parseTerminalCursor(page.oldestCursor);
    if (this.hasRewound || this.cursor !== firstLine || !page.limited || oldest === null || (firstLine === 0 && oldest === 0) || Date.now() >= deadline) return false;
    if (firstLine === 0) this.truncated = true;
    this.hasRewound = true;
    this.hasCursors = parseTerminalCursor(page.nextCursor) !== null;
    this.lines.length = 0;
    this.cursor = oldest;
    return true;
  }

  /** Adds the lines of a page. True when the terminal has more of them now. */
  private take(page: Page): boolean {
    const { firstLine } = this.request, before = this.cursor, tail = page.tail ?? [];
    const next = parseTerminalCursor(page.nextCursor), oldest = parseTerminalCursor(page.oldestCursor), latest = parseTerminalCursor(page.latestCursor), start = before ?? oldest;
    this.hasCursors = next !== null;
    if (oldest !== null && ((before !== null && oldest > before) || (firstLine === 0 && oldest > 0 && !this.hasRewound))) this.truncated = true;
    if (next === null) this.lines.length = 0; // Such an Orca sends the whole screen each time.
    const count = firstLine === 0 && next !== null && start !== null && next >= start ? Math.min(tail.length, next - start) : tail.length;
    this.lines.push(...tail.slice(0, Math.min(count, MAX_LINES - this.lines.length)));
    if (next !== null) this.cursor = next;
    return next !== null && Boolean(page.limited) && latest !== null && next !== latest && next !== before;
  }
  private isAtEnd(page: Page): boolean {
    const latest = parseTerminalCursor(page.latestCursor);
    return latest === null || this.cursor === latest;
  }
}
