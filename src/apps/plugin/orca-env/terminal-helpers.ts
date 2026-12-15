import { resolveOrcaCliBin } from "../../../adapters/orca-cli/index.js";
import { isPlainObject } from "../../../kernel/utils.js";
import { extractExecErrorDetail, isExecTimeoutError, runOrcaJsonAsync } from "./local-cli.js";
import {
  envState, envStatusTerminals, envSyncTerminals, hostStatusTerminals, inFlightCreatePromises,
  inFlightHostApiTerminals, inFlightSyncTerminals, isSyncAborted, sleep, subTermArgs, trackClose,
  trackCreate, trimOpt, withCallTimeout,
} from "./state.js";
import {
  HANDLE_GONE_CODE_RE, HANDLE_GONE_MSG_RE, INSTALL_ERR_RE, INSTALL_OK_RE, INSTALL_TITLE, MANAGED_SYNC_TITLES, MAX_TERMINAL_LINES,
  type PersistedEnvWorktree, type RunOrcaJsonFn, type TerminalReadResult,
} from "./types.js";

export async function sweepOrphanSyncTerminals(
  envName: string,
  opts: {
    readonly activeHandle?: string;
    readonly orcaBin?: string;
    readonly runJson?: RunOrcaJsonFn;
    readonly startEpoch?: number;
  } = {},
): Promise<number> {
  const epoch = opts.startEpoch ?? envState.syncTerminalEpoch;
  if (isSyncAborted(epoch)) return 0;
  const [orcaBin, runJson] = [opts.orcaBin ?? resolveOrcaCliBin(), opts.runJson ?? runOrcaJsonAsync];
  try {
    const listed = await runJson(orcaBin, ["terminal", "list", "--environment", envName], 8_000);
    if (inFlightCreatePromises.size > 0) {
      await withCallTimeout(Promise.all([...inFlightCreatePromises]), 4_000, "inFlightCreatePromises").catch(() => {});
    }
    if (isSyncAborted(epoch) || listed?.["ok"] === false) return 0;
    const resObj = isPlainObject(listed["result"]) ? listed["result"] : null;
    const rows = resObj && Array.isArray(resObj["terminals"]) ? resObj["terminals"] : null;
    if (!rows || rows.length === 0) return 0;
    const keepHandle = opts.activeHandle ?? envSyncTerminals.get(envName)?.handle ?? "";
    const curActive = envSyncTerminals.get(envName)?.handle ?? "";
    const staleHandles: string[] = [];
    for (const item of rows) {
      if (!isPlainObject(item)) continue;
      const [h, title] = [trimOpt(item["handle"]) ?? "", trimOpt(item["title"]) ?? ""];
      const installDone = title === INSTALL_TITLE && typeof item["preview"] === "string"
        && item["preview"].split(/\r?\n/).some((l) => INSTALL_OK_RE.test(l.trim()) || INSTALL_ERR_RE.test(l.trim()));
      if (!h || !(MANAGED_SYNC_TITLES.has(title) || installDone)) continue;
      if (h === keepHandle || h === curActive || inFlightSyncTerminals.has(h)) continue;
      if (h === envStatusTerminals.get(envName)?.handle || h === hostStatusTerminals.get(envName)?.terminalId || inFlightHostApiTerminals.has(h)) continue;
      staleHandles.push(h);
    }
    if (staleHandles.length === 0) return 0;
    await Promise.all(
      staleHandles.map((h) => trackClose(runJson(orcaBin, subTermArgs("close", envName, h), 6_000))),
    );
    return staleHandles.length;
  } catch {
    return 0;
  }
}

export const parseTerminalCursor = (v: unknown): number | null => {
  if (typeof v === "number" && Number.isSafeInteger(v) && v >= 0) return v;
  if (typeof v === "string" && /^\d+$/.test(v.trim())) { const n = Number.parseInt(v.trim(), 10); return Number.isSafeInteger(n) ? n : null; }
  return null;
};

export function isConfirmedHandleGoneError(err: unknown): boolean {
  if (!err || typeof err !== "object" || err instanceof SyntaxError) return false;
  const e = err as { code?: unknown; killed?: unknown; signal?: unknown; stdout?: unknown };
  if (e.killed === true || e.signal != null || e.code === "ETIMEDOUT" || e.code === "ECONNRESET" || e.code === "EPIPE") return false;
  const out = typeof e.stdout === "string" ? e.stdout.trim() : Buffer.isBuffer(e.stdout) ? e.stdout.toString("utf8").trim() : "";
  if (!out.startsWith("{")) return false;
  try {
    const p: unknown = JSON.parse(out);
    if (!isPlainObject(p) || !isPlainObject(p["error"])) return false;
    const d = p["error"]["data"];
    if (!isPlainObject(d) || (d["orchestrationRequestId"] != null && String(d["orchestrationRequestId"]).trim() !== "")) return false;
    if ((d["effectsApplied"] !== undefined && d["effectsApplied"] !== false) || (d["retrySafe"] !== undefined && d["retrySafe"] !== true)) return false;
    const outcome = d["deliveryOutcome"] !== undefined ? String(d["deliveryOutcome"]).trim().toLowerCase() : undefined;
    if ((outcome !== undefined && outcome !== "not_delivered") || !(d["effectsApplied"] === false || d["retrySafe"] === true || outcome === "not_delivered")) return false;
    const msg = String(p["error"]["message"] ?? "");
    return !/--retry-request\b/i.test(msg) && (HANDLE_GONE_CODE_RE.test(String(p["error"]["code"] ?? "")) || HANDLE_GONE_MSG_RE.test(msg));
  } catch { return false; }
}

export const isHostApiUnsupportedError = (err: unknown): boolean => /not_permitted|method_not_found|unsupported|unknown method|invalid_params|capability|permission|not supported|unavailable/.test(extractExecErrorDetail(err).toLowerCase());
export const isPermanentHostApiMethodUnsupportedError = (err: unknown): boolean => /not_permitted|method_not_found|unsupported|unknown method|capability|permission|not supported/.test(extractExecErrorDetail(err).toLowerCase());
export const isConfirmedHostApiHandleGoneError = (err: unknown): boolean => {
  if (!err || typeof err !== "object") return false;
  const e = err as { code?: unknown; data?: { code?: unknown } };
  const [code, detail] = [String(e.code ?? e.data?.code ?? "").trim().toLowerCase(), extractExecErrorDetail(err).toLowerCase()];
  return !/timed out|etimedout|econnreset|epipe/.test(code) && !/timed out|etimedout|econnreset|epipe/.test(detail) && (HANDLE_GONE_CODE_RE.test(code) || HANDLE_GONE_MSG_RE.test(detail));
};
export const extractRateLimitRetryAfterMs = (err: unknown): number | null => {
  if (!err || typeof err !== "object") return null;
  const e = err as { code?: unknown; retryAfterMs?: unknown; data?: { code?: unknown; retryAfterMs?: unknown } };
  const code = String(e.code ?? e.data?.code ?? "").trim().toLowerCase();
  if (code !== "rate_limited" && !/\brate_limited\b/.test(extractExecErrorDetail(err).toLowerCase())) return null;
  const raw = typeof e.retryAfterMs === "number" ? e.retryAfterMs : typeof e.data?.retryAfterMs === "number" ? e.data.retryAfterMs : 500;
  return Number.isFinite(raw) ? Math.min(5_000, Math.max(50, Math.round(raw))) : 500;
};

export const createTrackedSubprocessTerminal = (opts: { readonly orcaBin: string; readonly envName: string; readonly wt: PersistedEnvWorktree; readonly title: string; readonly command: string; readonly timeoutMs: number; readonly runJson: RunOrcaJsonFn }): Promise<string> =>
  trackCreate((async () => {
    const res = await opts.runJson(
      opts.orcaBin,
      ["terminal", "create", "--environment", opts.envName, "--worktree", opts.wt.selector, "--title", opts.title, "--keep-open", ...(opts.wt.isWindows ? ["--shell", "powershell.exe"] : []), "--command", opts.command],
      opts.timeoutMs,
    );
    if (res?.["ok"] === false) throw new Error(extractExecErrorDetail(res["error"] ?? "terminal create failed"));
    const resultObj = isPlainObject(res["result"]) ? res["result"] : null;
    const termObj = resultObj && isPlainObject(resultObj["terminal"]) ? resultObj["terminal"] : null;
    const h = typeof termObj?.["handle"] === "string" ? termObj["handle"] : "";
    if (h) inFlightSyncTerminals.set(h, { envName: opts.envName, handle: h, orcaBin: opts.orcaBin, runJson: opts.runJson });
    return h;
  })());

export async function pollSubprocessTerminal(opts: {
  readonly orcaBin: string; readonly envName: string; readonly handle: string; readonly runJson: RunOrcaJsonFn;
  readonly accumulated: string[]; readonly state: { cursor: number | null; rewound: boolean }; readonly rewindInitialCursor: number | null;
  readonly isDone: (lines: readonly string[]) => boolean; readonly deadline: number; readonly pollIntervalMs: number;
  readonly sleepStep: (attempt: number) => number; readonly checkAborted?: () => void; readonly onRead?: (elapsedMs: number) => void;
}): Promise<{ readonly done: boolean; readonly timedOut: boolean; readonly hasCursors: boolean; readonly truncated: boolean }> {
  let pollAttempt = 0;
  let consecutiveReadTimeouts = 0;
  let lastHasCursors = false;
  let truncated = false;
  while (true) {
    opts.checkAborted?.();
    const remainingMs = opts.deadline - Date.now();
    if (remainingMs <= 0) return { done: false, timedOut: true, hasCursors: lastHasCursors, truncated };
    const readTimeoutMs = Math.min(12_000, Math.max(1_000, remainingMs));
    const tRead = Date.now();
    let readRes: TerminalReadResult;
    try {
      readRes = (await opts.runJson(opts.orcaBin, subTermArgs("read", opts.envName, opts.handle, ...(opts.state.cursor !== null ? ["--cursor", String(opts.state.cursor)] : []), "--limit", "2000"), readTimeoutMs)) as TerminalReadResult;
    } catch (err) {
      opts.checkAborted?.();
      if (isExecTimeoutError(err) && consecutiveReadTimeouts < 2 && Date.now() < opts.deadline) {
        consecutiveReadTimeouts += 1;
        const retryWaitMs = Math.min(opts.sleepStep(pollAttempt++), Math.max(0, opts.deadline - Date.now()));
        if (retryWaitMs > 0) await sleep(retryWaitMs);
        continue;
      }
      throw err;
    } finally { opts.onRead?.(Date.now() - tRead); }
    consecutiveReadTimeouts = 0;
    opts.checkAborted?.();
    if (readRes?.ok === false) throw new Error("terminal read failed");
    const term = readRes?.result?.terminal;
    const tail = term?.tail ?? [];
    const [nextCur, oldestCur, latestCur] = [parseTerminalCursor(term?.nextCursor), parseTerminalCursor(term?.oldestCursor), parseTerminalCursor(term?.latestCursor)];
    const hasCursors = nextCur !== null;
    lastHasCursors = hasCursors;
    if (opts.state.cursor === opts.rewindInitialCursor && !opts.state.rewound && term?.limited && oldestCur !== null && (opts.rewindInitialCursor === null || oldestCur > 0) && Date.now() < opts.deadline) {
      if (opts.rewindInitialCursor === 0 && oldestCur > 0) truncated = true;
      opts.state.rewound = true; opts.accumulated.length = 0; opts.state.cursor = oldestCur; continue;
    }
    const prevCursor = opts.state.cursor;
    if (oldestCur !== null && ((prevCursor !== null && oldestCur > prevCursor) || (opts.rewindInitialCursor === 0 && oldestCur > 0 && !opts.state.rewound))) {
      truncated = true;
    }
    if (!hasCursors) opts.accumulated.length = 0;
    const base = prevCursor ?? oldestCur;
    const sliceCount = opts.rewindInitialCursor === 0 && hasCursors && base !== null && nextCur >= base && tail.length > nextCur - base ? nextCur - base : tail.length;
    for (let i = 0; i < sliceCount && opts.accumulated.length < MAX_TERMINAL_LINES; i += 1) opts.accumulated.push(tail[i]!);
    if (hasCursors) opts.state.cursor = nextCur;
    if (opts.isDone(opts.accumulated)) return { done: true, timedOut: false, hasCursors, truncated };
    if (term?.status === "exited" && !term?.limited && (latestCur === null || opts.state.cursor === latestCur)) {
      throw new Error("Remote sync terminal exited");
    }
    if (Date.now() >= opts.deadline) return { done: false, timedOut: true, hasCursors, truncated };
    if (hasCursors && term?.limited && latestCur !== null && opts.state.cursor !== latestCur && opts.state.cursor !== prevCursor) continue;
    if (opts.pollIntervalMs <= 0) return { done: false, timedOut: false, hasCursors, truncated };
    await sleep(opts.sleepStep(pollAttempt++));
  }
}
