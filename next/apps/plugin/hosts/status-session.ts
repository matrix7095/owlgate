import { randomBytes } from "node:crypto";
import { STATUS_SESSION_FLAG, STATUS_SESSION_IDLE_MS } from "../../../kernel/panel-status.js";
import { PLUGIN_VERSION } from "../plugin-version.js";
import { toCliResult } from "./cli-result.js";
import { cleanTerminalLine, extractMarkedCliJson, isMarkedCommandDone } from "./frames.js";
import { isOver } from "./lifetime.js";
import { shareOf } from "./marked-command.js";
import type { PairedHost } from "./paired-host.js";
import type { RemoteShell } from "./remote-shell.js";
import { MAX_LINE_BYTES } from "./scripts/posix.js";
import { STATUS_TITLE } from "./sweep.js";
import type { TerminalLimits, TerminalResult } from "./terminal-run.js";
import type { RemoteCliResult, TermMetrics } from "./types.js";

/**
 * Keeps one `owlgate status` process open on another host. Each time the panel asks, the process answers at once, where a new
 * process would first have to start. Whatever goes wrong here, the caller runs the command in the usual way.
 */
const WARM_MS = 4_000, COLD_MS = 8_000, RETRY_MS = 60_000;
/** The status there is too large for this way, and it will not get smaller soon. */
const OVERSIZE_RETRY_MS = 5 * 60_000, OVERSIZE_EXIT = 97;
/** The process ends by itself after a time without questions. The terminal is closed before that. */
const HEAD_START_MS = 30_000;

export interface SessionRequest { readonly identity: string; readonly args: readonly string[]; readonly startEpoch: number; readonly limits: TerminalLimits }
/** `result` is null when the usual way must be used. */
export interface SessionAnswer { readonly result: RemoteCliResult | null; readonly metrics: TermMetrics }

/** Remembers from an ordinary status whether the CLI there can keep a process open. Both sides must have the same version. */
export function noteSessionSupport(host: PairedHost, identity: string, data: Readonly<Record<string, unknown>> | null | undefined): void {
  if (!supportsSession(data)) {
    host.sessionSupport = null;
    host.closeSession();
  } else if (host.sessionSupport?.identity !== identity) host.sessionSupport = { identity, retryAt: 0 };
}
const supportsSession = (data: Readonly<Record<string, unknown>> | null | undefined): boolean => data?.["panelStatusSession"] === 1 && data["cliVersion"] === PLUGIN_VERSION;

/** Null when it was not tried. */
export async function askStatusSession(shell: RemoteShell, { identity, args, startEpoch, limits }: SessionRequest): Promise<SessionAnswer | null> {
  const { host } = shell, support = host.sessionSupport, { timeoutMs, deadlineMs = Infinity, pollIntervalMs } = limits;
  if (support?.identity !== identity || support.retryAt > Date.now() || shell.isWindows || !shell.canReuse || deadlineMs - Date.now() < shareOf(timeoutMs, 0.3, 200, 6_000)) return null;
  const scope = JSON.stringify([identity, shell.place, args]), isWarm = host.session?.scope === scope && shell.isOpen(host.status);
  if (!isWarm) host.closeSession();
  const nonce = randomBytes(8).toString("hex"), create = startCommand(nonce, args[5]);
  if (create.length > MAX_LINE_BYTES) return null;
  host.dropSession();
  const run = await shell.run(
    { title: STATUS_TITLE, create, statusToken: `: og-status-${nonce}`, isDone: (lines) => isMarkedCommandDone(lines, nonce) },
    { timeoutMs: Math.min(timeoutMs, shell.via === "host_api" && isWarm ? WARM_MS : COLD_MS), deadlineMs, pollIntervalMs },
  );
  if (!run) return null;
  const { metrics } = run;
  if (isOver(startEpoch)) return { result: null, metrics };
  const result = readStatus(run, nonce);
  if (result) {
    const expiry = setTimeout(() => { if (host.session?.expiry === expiry) host.closeSession(); }, STATUS_SESSION_IDLE_MS - HEAD_START_MS).unref();
    host.session = { scope, expiry };
    return { result, metrics };
  }
  host.closeSession();
  support.retryAt = Date.now() + (run.ok && isOversize(run.lines, nonce) ? OVERSIZE_RETRY_MS : RETRY_MS);
  return { result: null, metrics };
}
const startCommand = (nonce: string, root: string | undefined): string => `PATH="$HOME/.local/bin:$PATH"; exec owlgate ${STATUS_SESSION_FLAG} ${nonce}${root ? ` ${Buffer.from(root).toString("base64url")}` : ""}`;
function readStatus(run: TerminalResult, nonce: string): RemoteCliResult | null {
  if (!run.ok || run.timedOut) return null;
  const result = toCliResult(extractMarkedCliJson(run.lines, { nonce, panelSession: true, truncated: run.truncated }));
  return result.output?.command === "status" && supportsSession(result.output.data) ? result : null;
}
const isOversize = (lines: readonly string[], nonce: string): boolean => lines.some((line) => cleanTerminalLine(line).trim() === `@@OG-END:${nonce} ${OVERSIZE_EXIT}`);
