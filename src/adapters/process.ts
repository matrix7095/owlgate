import { execFileSync, spawn, spawnSync, type StdioOptions } from "node:child_process";
import { StringDecoder } from "node:string_decoder";

/** The only place that starts other programs. Every call has a deadline and ends with a kill. */

const MAX_OUTPUT_BYTES = 16 * 1024 * 1024, KILL_GRACE_MS = 2_000;

interface RunOptions {
  readonly timeoutMs: number;
  readonly cwd?: string | undefined;
  readonly env?: NodeJS.ProcessEnv | undefined;
  readonly input?: string | undefined;
  readonly maxOutputBytes?: number | undefined;
  /** Only for a blocking call. An asynchronous one always escalates to SIGKILL. */
  readonly killSignal?: NodeJS.Signals;
}
export interface AsyncRunOptions extends RunOptions { readonly signal?: AbortSignal | undefined; readonly killGraceMs?: number | undefined }

export interface ProcessOutcome {
  readonly stdout: string; readonly stderr: string; readonly exitCode: number | string | null; readonly signal: NodeJS.Signals | null; readonly timedOut: boolean;
  /** Why the program did not start or was aborted. `exitCode` is then the error code. */
  readonly startError?: string;
}

const stdioFor = (input: string | undefined): StdioOptions => [input === undefined ? "ignore" : "pipe", "pipe", "pipe"];
const syncOptions = ({ timeoutMs, cwd, env, input, maxOutputBytes = MAX_OUTPUT_BYTES, killSignal }: RunOptions) =>
  ({ cwd, env, input, timeout: timeoutMs, killSignal, maxBuffer: maxOutputBytes, encoding: "utf8", windowsHide: true, stdio: stdioFor(input) }) as const;

/** The standard output. Throws when the program fails, with its error output in the message. */
export const runSync = (file: string, args: readonly string[], options: RunOptions): string => execFileSync(file, [...args], syncOptions(options));

/** For a program whose exit code is an answer. Null when it did not run to its end. */
export function runSyncWithStatus(file: string, args: readonly string[], options: RunOptions): { readonly status: number; readonly stdout: string } | null {
  const res = spawnSync(file, [...args], syncOptions(options));
  return res.error || res.status === null ? null : { status: res.status, stdout: res.stdout };
}

/** The standard output as bytes, for a program that prints file contents. */
export function runSyncBytes(file: string, args: readonly string[], options: RunOptions): Buffer {
  const { encoding: _text, ...rest } = syncOptions(options);
  return execFileSync(file, [...args], rest);
}

/** Starts a program that outlives this one. It shares no stream or terminal with the caller, so nobody waits for it and it can ask nobody anything. */
export function startDetached(file: string, args: readonly string[], options: { readonly cwd: string; readonly env: NodeJS.ProcessEnv }): void {
  spawn(file, [...args], { ...options, stdio: "ignore", detached: true, windowsHide: true }).on("error", () => {}).unref();
}

export interface LineSession { readonly send: (line: string) => void; readonly close: () => void }

/** Starts a program that answers line by line, in a process group of its own so that a kill also ends its children. It ends at the deadline or on `close`. */
export function openLineSession(
  file: string, args: readonly string[], options: { readonly cwd: string; readonly env: NodeJS.ProcessEnv; readonly timeoutMs: number },
  on: { readonly line: (line: string) => void; readonly end: (reason: Error | "timeout" | "exit") => void },
): LineSession {
  const child = spawn(file, [...args], { cwd: options.cwd, env: options.env, stdio: ["pipe", "pipe", "ignore"], detached: true });
  const kill = () => { try { if (child.pid) process.kill(-child.pid, "SIGKILL"); } catch { child.kill("SIGKILL"); } };
  const deadline = setTimeout(() => { on.end("timeout"); kill(); }, options.timeoutMs).unref();
  let rest = "";
  child.on("error", on.end);
  child.on("close", () => on.end("exit"));
  child.stdin.on("error", on.end);
  child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
    const lines = (rest + chunk).split("\n");
    rest = lines.pop()!;
    lines.forEach(on.line);
  });
  return { send: (line) => { child.stdin.write(`${line}\n`); }, close: () => { clearTimeout(deadline); kill(); } };
}

/** Collects text up to a limit of bytes. `take` returns false for output over it. */
function collector(limit: number): { take: (chunk: Buffer) => boolean; text: () => string } {
  const decoder = new StringDecoder("utf8");
  let text = "", bytes = 0;
  return {
    take: (chunk) => {
      text += decoder.write(chunk.subarray(0, limit - bytes));
      bytes += chunk.length;
      return bytes <= limit;
    },
    text: () => text,
  };
}

/** Runs a program to its end and never rejects. After the deadline it gets SIGTERM, and SIGKILL if it stays. Programs that it started are not waited for. */
export function runAsync(file: string, args: readonly string[], options: AsyncRunOptions): Promise<ProcessOutcome> {
  const { timeoutMs, cwd, env, input, signal, maxOutputBytes = MAX_OUTPUT_BYTES, killGraceMs = KILL_GRACE_MS } = options;
  return new Promise((resolve) => {
    const out = collector(maxOutputBytes), err = collector(maxOutputBytes);
    let timedOut = false, overflowed = false, isStopping = false, killTimer: NodeJS.Timeout | undefined;
    const child = spawn(file, [...args], { cwd, env, signal, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
    // A program that the child started can hold the output open after the child is gone. "close" would then wait for that program.
    const dropOutput = () => { child.stdout.destroy(); child.stderr.destroy(); };
    const stop = () => {
      isStopping = true;
      if (child.exitCode !== null || child.signalCode !== null) return dropOutput();
      child.kill("SIGTERM");
      killTimer ??= setTimeout(() => child.kill("SIGKILL"), killGraceMs).unref();
    };
    const deadline = setTimeout(() => { timedOut = true; stop(); }, timeoutMs);
    const finish = (outcome: ProcessOutcome) => {
      clearTimeout(deadline);
      resolve(outcome);
    };
    const receive = (into: typeof out) => (chunk: Buffer) => {
      if (overflowed || into.take(chunk)) return;
      overflowed = true;
      stop();
    };
    child.stdout.on("data", receive(out));
    child.stderr.on("data", receive(err));
    child.stdin.on("error", () => {}); // The program can end before it reads its input.
    child.on("error", (e: NodeJS.ErrnoException) => {
      if (child.pid !== undefined) stop(); // An aborted program can ignore the signal that Node sent.
      finish({ stdout: out.text(), stderr: err.text(), exitCode: e.code ?? 1, signal: null, timedOut, startError: e.message });
    });
    child.on("exit", () => { if (isStopping) dropOutput(); });
    child.on("close", (code, killedBy) => {
      clearTimeout(killTimer);
      finish(overflowed
        ? { stdout: "", stderr: err.text().trim() || `Output exceeded ${maxOutputBytes} byte maxBuffer`, exitCode: 1, signal: killedBy, timedOut }
        : { stdout: out.text(), stderr: err.text(), exitCode: code, signal: killedBy, timedOut });
    });
    child.stdin.end(input ?? "", "utf8");
  });
}
