import { randomBytes } from "node:crypto";
import { decodeEncodedCliJson, extractChunkedManifest, extractChunkSlice, extractMarkedCliJson, type Frame, isMarkedCommandDone, type RemoteChunkManifest } from "./frames.js";
import type { RemoteShell } from "./remote-shell.js";
import { buildChunkCleanupCommand, buildChunkSliceCommand } from "./scripts/index.js";
import { SYNC_TITLE } from "./sweep.js";
import type { TerminalCommand, TerminalLimits, TerminalResult } from "./terminal-run.js";

/** Runs a command that prints its answer between markers, and puts the answer together again when it is too large for a terminal. */
const SLICE_CHARS = 90_000, MAX_SLICES = 40, CLEANUP_MS = 4_000;

export interface CommandText { readonly create: string; readonly send?: readonly string[] }
export type BuildCommand = (nonce: string) => CommandText;
/** `run` failed when `frame` is null: then nothing can be said about the answer. */
export interface MarkedResult { readonly run: TerminalResult; readonly frame: Frame | null }

const newNonce = (): string => randomBytes(4).toString("hex");
/** A part of the time for one step, for work that makes no sense with less. */
export const shareOf = (stepMs: number, share: number, minMs: number, maxMs: number): number => Math.min(maxMs, Math.max(minMs, Math.floor(stepMs * share)));

interface OnceOptions { readonly title?: string; readonly nonce?: string }
/** One try, without fetching a large answer. Null when the command is too long. */
export async function runMarkedOnce(shell: RemoteShell, build: BuildCommand, limits: TerminalLimits, { title = SYNC_TITLE, nonce = newNonce() }: OnceOptions = {}): Promise<MarkedResult | null> {
  const command: TerminalCommand = { ...build(nonce), title, isDone: (lines) => isMarkedCommandDone(lines, nonce) }, run = await shell.run(command, limits);
  if (!run) return null;
  if (!run.ok) return { run, frame: null };
  return { run, frame: run.timedOut ? { ok: false, error: "Remote command timed out." } : extractMarkedCliJson(run.lines, { nonce, truncated: run.truncated }) };
}

/** Tries again when that is safe. `mayRepeat` is for commands that change nothing. Null when the command is too long. */
export async function runMarked(shell: RemoteShell, build: BuildCommand, limits: TerminalLimits, mayRepeat: boolean): Promise<MarkedResult | null> {
  const { host } = shell, { timeoutMs, deadlineMs = Infinity } = limits, first = await runWhole(shell, build, limits);
  if (!first?.frame || first.frame.ok || first.frame.cliMissing) return first;
  host.closeTerminals();
  const { run, frame: { reinitRequired, truncated, timedOut } } = first, isSafe = reinitRequired || (mayRepeat && !timedOut && (truncated || run.metrics.mode === "send"));
  if (!isSafe || deadlineMs - Date.now() < shareOf(timeoutMs, 0.4, 200, 8_000)) return first;
  const second = await runWhole(shell, build, limits);
  return second && { ...second, run: addSpawns(second.run, run.metrics.spawns) };
}
const addSpawns = (run: TerminalResult, spawns: number): TerminalResult => ({ ...run, metrics: { ...run.metrics, spawns: run.metrics.spawns + spawns } });

async function runWhole(shell: RemoteShell, build: BuildCommand, limits: TerminalLimits): Promise<MarkedResult | null> {
  const nonce = newNonce(), result = await runMarkedOnce(shell, build, limits, { nonce }), run = result?.run;
  const manifest = run?.ok && !run.timedOut ? extractChunkedManifest(run.lines, { nonce }) : null;
  if (!run || !manifest) return result;
  const slices = new SliceReader(shell, manifest, limits), frame = await slices.read();
  return { run: addSpawns(run, slices.spawns), frame };
}

/** Fetches an answer that the host has kept in a file. The host deletes the file with the last part, or in a step of its own when something went wrong. */
class SliceReader {
  spawns = 0;
  constructor(private readonly shell: RemoteShell, private readonly manifest: RemoteChunkManifest, private readonly limits: TerminalLimits) {}

  async read(): Promise<Frame> {
    const { totalChars, exitCode, encoding } = this.manifest, count = Math.ceil(totalChars / SLICE_CHARS), parts: string[] = [];
    let isDeleted = false;
    try {
      if (count > MAX_SLICES) return { ok: false, error: `Remote output too large (${totalChars} chars, exceeds ${MAX_SLICES} chunk limit).` };
      for (let i = 0; i < count; i += 1) {
        const isLast = i === count - 1, slice = await this.readSlice(i * SLICE_CHARS, Math.min(SLICE_CHARS, totalChars - i * SLICE_CHARS), isLast);
        isDeleted = isLast && slice.hasRun;
        if (!slice.ok) return { ok: false, error: slice.error, ...(slice.timedOut ? { timedOut: true } : {}) };
        parts.push(slice.data);
      }
    } finally { if (!isDeleted) await this.deleteFile(); }
    const encoded = parts.join("");
    return encoded.length === totalChars ? decodeEncodedCliJson(encoded, encoding, exitCode) : { ok: false, error: `Remote paginated output length mismatch (expected ${totalChars}, got ${encoded.length}).` };
  }

  private async readSlice(offset: number, length: number, isLast: boolean): Promise<({ readonly ok: true; readonly data: string } | { readonly ok: false; readonly error: string; readonly timedOut?: boolean }) & { readonly hasRun: boolean }> {
    const nonce = newNonce(), run = await this.step(buildChunkSliceCommand(this.manifest.token, offset, length, this.shell.isWindows, { nonce, cleanup: isLast }), nonce, this.limits);
    if (!run) return { ok: false, hasRun: false, error: "Remote chunk read command exceeded length limit." };
    if (!run.ok) return { ok: false, hasRun: false, error: run.error, timedOut: run.timedOut ?? false };
    return run.timedOut ? { ok: false, hasRun: false, error: "Remote chunk read timed out.", timedOut: true } : { ...extractChunkSlice(run.lines, { nonce }), hasRun: true };
  }
  /** Not worth a new terminal, nor the last seconds: the host deletes old files by itself. */
  private async deleteFile(): Promise<void> {
    const { shell, manifest: { token }, limits } = this, { timeoutMs, deadlineMs = Infinity } = limits, nonce = newNonce();
    if (!shell.isOpen(shell.host.sync) || deadlineMs - Date.now() < shareOf(timeoutMs, 0.2, 200, CLEANUP_MS)) return;
    await this.step(buildChunkCleanupCommand(token, shell.isWindows, { nonce }), nonce, { ...limits, timeoutMs: Math.min(timeoutMs, CLEANUP_MS), deadlineMs: Math.min(Date.now() + CLEANUP_MS, deadlineMs) }).catch(() => {});
  }
  private async step(create: string, nonce: string, limits: TerminalLimits): Promise<TerminalResult | null> {
    const run = await this.shell.run({ title: SYNC_TITLE, create, isDone: (lines) => isMarkedCommandDone(lines, nonce) }, limits);
    this.spawns += run?.metrics.spawns ?? 0;
    return run;
  }
}
