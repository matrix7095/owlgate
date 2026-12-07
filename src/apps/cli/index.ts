import { existsSync, readFileSync, realpathSync, statSync, watch, type FSWatcher } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath, pathToFileURL } from "node:url";
import { defaultStateDir } from "../../adapters/fs/config.js";
import { boolFlag, parseCliArgs } from "./args.js";
import type { CliRuntimeContext } from "./commands/init-doctor.js";
import {
  CLI_COMMANDS,
  CLI_VERSION,
  dispatchCli,
  formatCliStdout,
  type CliExecutionResult,
} from "./dispatch.js";

export { CLI_COMMANDS, CLI_VERSION, formatCliStdout, type CliExecutionResult };

export async function runCli(
  argv: readonly string[],
  ctx: CliRuntimeContext = { cwd: process.cwd() },
): Promise<CliExecutionResult> {
  return dispatchCli(argv, ctx, false);
}

function readOptionalStdin(): string | undefined {
  if (process.stdin.isTTY) return undefined;
  try {
    return readFileSync(0, "utf8");
  } catch {
    return undefined;
  }
}

const READONLY_SERVE_COMMANDS = new Set([
  "version",
  "status",
  "trail",
  "insights",
]);
const LEDGER_WATCH_FILES = new Set(["ledger.v1.sqlite", "ledger.v1.sqlite-wal"]);
const LEDGER_EVENT_DEBOUNCE_MS = 500;
const LEDGER_EVENT_MAX_WAIT_MS = 1_500;

export function isReadOnlyServeCommand(args: readonly string[]): boolean {
  const parsed = parseCliArgs(args);
  const cmd = parsed.positionals[0];
  if (!cmd) return false;
  if (READONLY_SERVE_COMMANDS.has(cmd)) return true;
  if (cmd === "config" && parsed.positionals[1] === "show") return true;
  if (cmd === "show") return !boolFlag(parsed.flags, "open");
  if (cmd === "doctor") return !boolFlag(parsed.flags, "probe-remote") && !boolFlag(parsed.flags, "reprobe");
  return false;
}

export interface ServeCliOptions {
  readonly run?: (args: readonly string[], ctx: CliRuntimeContext) => Promise<CliExecutionResult>;
  readonly watchDir?: string | null;
  readonly debounceMs?: number;
}

/**
 * `owlgate serve`: prints `{"ready":true}`, then answers each stdin line `{"id","args"}` with one `{"id","output"}` line.
 * Read-only commands execute concurrently; write commands stay serialized. Also emits `{"event":"ledger.changed"}` on ledger changes.
 */
export async function serveCli(
  input: NodeJS.ReadableStream,
  write: (line: string) => void,
  ctx: CliRuntimeContext = { cwd: process.cwd() },
  opts: ServeCliOptions = {},
): Promise<void> {
  const exec = opts.run ?? runCli;
  const emit = (payload: Record<string, unknown>): void => {
    write(`${JSON.stringify(payload)}\n`);
  };
  let closed = false;
  let watcher: FSWatcher | null = null;
  let debounceTimer: NodeJS.Timeout | null = null;
  let maxWaitTimer: NodeJS.Timeout | null = null;
  const watchDir =
    opts.watchDir !== undefined ? opts.watchDir : (ctx.ledgerPath ? dirname(ctx.ledgerPath) : defaultStateDir());
  const debounceMs = opts.debounceMs ?? LEDGER_EVENT_DEBOUNCE_MS;
  const maxWaitMs = Math.max(debounceMs, Math.min(LEDGER_EVENT_MAX_WAIT_MS, debounceMs * 3));

  const fireLedgerChanged = (): void => {
    if (debounceTimer) { clearTimeout(debounceTimer); debounceTimer = null; }
    if (maxWaitTimer) { clearTimeout(maxWaitTimer); maxWaitTimer = null; }
    if (!closed) emit({ event: "ledger.changed" });
  };

  let watchUnavailableAtStart = false;
  if (watchDir !== null) {
    if (watchDir && existsSync(watchDir)) {
      const statStamp = (file: string): { readonly size: number; readonly stamp: string } | null => {
        try {
          const st = statSync(join(watchDir, file));
          return { size: st.size, stamp: `${st.mtimeMs}:${st.size}` };
        } catch {
          return null;
        }
      };
      let lastDbStamp = statStamp("ledger.v1.sqlite")?.stamp ?? "";
      let lastWalStamp = statStamp("ledger.v1.sqlite-wal")?.stamp ?? "";
      try {
        watcher = watch(watchDir, (_eventType, filename) => {
          if (closed) return;
          const name = typeof filename === "string" ? filename : filename ? String(filename) : "";
          if (!name || !LEDGER_WATCH_FILES.has(basename(name))) return;
          const db = statStamp("ledger.v1.sqlite");
          const wal = statStamp("ledger.v1.sqlite-wal");
          const dbStamp = db?.stamp ?? "";
          const walStamp = wal?.stamp ?? "";
          // Ignore transient 0-byte WAL open/close from read-only connections when the main DB is untouched.
          const walHasData = Boolean(wal && wal.size > 0 && walStamp !== lastWalStamp);
          const dbChanged = dbStamp !== lastDbStamp;
          if (!walHasData && !dbChanged) return;
          lastDbStamp = dbStamp;
          lastWalStamp = walStamp;
          if (debounceTimer) clearTimeout(debounceTimer);
          debounceTimer = setTimeout(fireLedgerChanged, debounceMs);
          debounceTimer.unref?.();
          if (!maxWaitTimer) {
            maxWaitTimer = setTimeout(fireLedgerChanged, maxWaitMs);
            maxWaitTimer.unref?.();
          }
        });
        watcher.on("error", () => {
          if (!closed) emit({ event: "ledger.watch.unavailable" });
        });
      } catch {
        watcher = null;
        watchUnavailableAtStart = true;
      }
    } else {
      watchUnavailableAtStart = true;
    }
  }

  emit(watcher ? { ready: true, events: true } : { ready: true });
  if (watchUnavailableAtStart) emit({ event: "ledger.watch.unavailable" });

  const queuedWriteIds = new Set<string>();
  const cancelledIds = new Set<string>();

  const executeRequest = async (id: unknown, args: readonly string[], isWrite: boolean): Promise<void> => {
    if (isWrite && typeof id === "string") {
      queuedWriteIds.delete(id);
      if (cancelledIds.delete(id)) return;
    }
    try {
      const res = await exec(args, ctx);
      emit({ id, output: res.output });
    } catch (err) {
      emit({ id, error: err instanceof Error ? err.message : String(err) });
    }
  };

  let chain = Promise.resolve();
  let pendingWrites = 0;
  const inFlight = new Set<Promise<void>>();

  try {
    for await (const line of createInterface({ input, crlfDelay: Infinity })) {
      if (!line.trim()) continue;
      let id: unknown = null;
      let args: string[] | null = null;
      let parseErr: string | null = null;
      let isCancel = false;
      try {
        const req = JSON.parse(line) as { id?: unknown; args?: unknown; cancel?: unknown };
        if (typeof req.cancel === "string" && req.cancel && req.args === undefined) {
          if (queuedWriteIds.has(req.cancel)) cancelledIds.add(req.cancel);
          isCancel = true;
        } else {
          id = req.id ?? null;
          if (!Array.isArray(req.args) || !req.args.every((a): a is string => typeof a === "string") || req.args[0] === "serve") {
            parseErr = "args must be a string array of one owlgate command";
          } else {
            args = req.args;
          }
        }
      } catch (err) {
        parseErr = err instanceof Error ? err.message : String(err);
      }

      if (isCancel) continue;

      if (parseErr !== null || !args) {
        const errId = id;
        const errMsg = parseErr ?? "invalid request";
        chain = chain.then(() => {
          emit({ id: errId, error: errMsg });
        });
      } else if (isReadOnlyServeCommand(args)) {
        const reqId = id;
        const reqArgs = args;
        const barrier = pendingWrites > 0 ? chain : null;
        const runRead = () => executeRequest(reqId, reqArgs, false);
        const p = (barrier ? barrier.then(runRead) : runRead()).finally(() => {
          inFlight.delete(p);
        });
        inFlight.add(p);
      } else {
        const reqId = id;
        const reqArgs = args;
        if (typeof reqId === "string") queuedWriteIds.add(reqId);
        pendingWrites += 1;
        chain = chain
          .then(() => executeRequest(reqId, reqArgs, true))
          .finally(() => {
            pendingWrites -= 1;
          });
      }
    }
    await Promise.allSettled([...inFlight]);
    await chain;
  } finally {
    closed = true;
    if (debounceTimer) clearTimeout(debounceTimer);
    if (maxWaitTimer) clearTimeout(maxWaitTimer);
    try {
      watcher?.close();
    } catch {}
  }
}

export async function runCliMain(): Promise<void> {
  if (process.argv[2] === "serve") {
    await serveCli(process.stdin, (l) => process.stdout.write(l));
    // process.exit drops what a slow reader has not taken yet; exit once stdout has flushed.
    await new Promise<void>((done) => process.stdout.write("", () => done()));
    process.exit(0);
  }
  const stdinText = readOptionalStdin();
  const res = await runCli(process.argv.slice(2), {
    cwd: process.cwd(),
    ...(stdinText !== undefined ? { stdinText } : {}),
  });
  process.stdout.write(formatCliStdout(res));
  process.exit(res.exitCode);
}

function isDirectEntrypoint(entryArg: string | undefined, moduleUrl: string): boolean {
  if (!entryArg) return false;
  try {
    return realpathSync(resolve(entryArg)) === realpathSync(fileURLToPath(moduleUrl));
  } catch {
    return pathToFileURL(resolve(entryArg)).href === moduleUrl;
  }
}

if (isDirectEntrypoint(process.argv[1], import.meta.url)) {
  await runCliMain();
}
