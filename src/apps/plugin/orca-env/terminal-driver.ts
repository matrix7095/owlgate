import { hasHostMethod } from "../host-capabilities.js";
import { callHost } from "../host-rpc.js";
import { extractExecErrorDetail, isExecTimeoutError, isTimeoutErrorDetail, runOrcaJsonAsync } from "./local-cli.js";
import {
  computePollSleepMs, envProjectSetupsCache, envState, envStatusTerminals, envSyncTerminals,
  envWorktreeCache, hostApiSendTextUnsupported, hostApiSyncTerminals, hostStatusTerminals,
  inFlightHostApiTerminals, inFlightSyncTerminals, invalidateHostApiWorkspaceCache, isSyncAborted,
  sleep, subTermArgs, sweptOrphanEpochs, touchSyncTerminalIdle, trackClose, trackCreate, trimOpt, withCallTimeout,
} from "./state.js";
import {
  createTrackedSubprocessTerminal, extractRateLimitRetryAfterMs, isConfirmedHandleGoneError,
  isConfirmedHostApiHandleGoneError, isHostApiUnsupportedError, isPermanentHostApiMethodUnsupportedError,
  parseTerminalCursor, pollSubprocessTerminal, sweepOrphanSyncTerminals,
} from "./terminal-helpers.js";
import {
  HOST_API_SCROLLBACK_ROTATE_LINES, type HostApiBridge, type HostApiPairedWorktree,
  type PersistedEnvWorktree, type RunOrcaJsonFn, type TermMetrics, type TerminalReadResult,
  type UnifiedTermResult,
} from "./types.js";

interface PairedTerminalDriver {
  readonly checkAvailable?: () => { readonly error: string; readonly fallback: boolean } | null;
  readonly getCached: () => { readonly id: string; readonly compatible: boolean } | null;
  readonly evictCached: (id: string) => void;
  readonly sendCached: (id: string) => Promise<{ readonly status: "ok" | "retry" } | { readonly status: "fail"; readonly error: string; readonly fallback: boolean; readonly timedOut?: boolean }>;
  readonly create: () => Promise<{ readonly ok: true; readonly id: string; readonly reusable: boolean } | { readonly ok: false; readonly error: string; readonly fallback: boolean; readonly timedOut?: boolean }>;
  readonly poll: (id: string, reusable: boolean) => Promise<{ readonly ok: true; readonly lines: readonly string[]; readonly truncated: boolean; readonly timedOut?: boolean; readonly keepReusable: boolean } | { readonly ok: false; readonly error: string; readonly fallback: boolean; readonly timedOut?: boolean }>;
  readonly saveReusable: (id: string) => void;
  readonly cleanup: (id: string, reusing: boolean, aborted: boolean) => void;
  readonly closeIfInFlight: (id: string) => void;
  readonly abortBeforeCreateMsg: string;
  readonly abortAfterCreateMsg: string;
}

async function runOnPairedTerminal(
  startEpoch: number,
  buildDriver: (ctx: { readonly isAborted: () => boolean; readonly addStageMs: (ms: number) => void; readonly setStageMs: (ms: number) => void; readonly addRead: (ms: number) => void; readonly addSpawn: (n?: number) => void; readonly getReadPolls: () => number }) => PairedTerminalDriver,
): Promise<UnifiedTermResult> {
  const tStart = Date.now();
  let mode: "create" | "send" | "recreate" = "create", stageMs = 0, readPolls = 0, readMs = 0, spawns = 0;
  const isAborted = () => isSyncAborted(startEpoch);
  const snapMetrics = (): TermMetrics => ({ mode, stageMs, readPolls, readMs, totalMs: Date.now() - tStart, spawns });
  const fail = (error: string, fallback: boolean, m = mode, timedOut?: boolean): UnifiedTermResult => ({
    ok: false, fallback, error, ...(timedOut ? { timedOut: true } : {}), metrics: { ...snapMetrics(), mode: m },
  });
  const driver = buildDriver({ isAborted, addStageMs: (ms) => { stageMs += ms; }, setStageMs: (ms) => { stageMs = ms; }, addRead: (ms) => { readPolls += 1; readMs += ms; }, addSpawn: (n = 1) => { spawns += n; }, getReadPolls: () => readPolls });

  const availErr = driver.checkAvailable?.();
  if (availErr) return fail(availErr.error, availErr.fallback);
  if (isAborted()) return fail(driver.abortBeforeCreateMsg, false);

  let [id, reusing, reusable] = ["", false, false];
  const cached = driver.getCached();
  if (cached && !cached.compatible) driver.evictCached(cached.id);
  else if (cached) {
    const sent = await driver.sendCached(cached.id);
    if (sent.status === "ok") { id = cached.id; reusing = true; reusable = true; mode = "send"; }
    else if (sent.status === "fail") return fail(sent.error, sent.fallback, "send", sent.timedOut);
    else mode = "recreate";
  }
  if (!reusing) {
    if (isAborted()) return fail(driver.abortBeforeCreateMsg, false);
    const created = await driver.create();
    if (!created.ok) return fail(created.error, created.fallback, mode, created.timedOut);
    [id, reusable] = [created.id, created.reusable];
    if (isAborted()) { driver.closeIfInFlight(id); return fail(driver.abortAfterCreateMsg, false); }
  }
  let keepReusable = false;
  try {
    const polled = await driver.poll(id, reusable);
    if (!polled.ok) return fail(polled.error, polled.fallback, mode, polled.timedOut);
    if (polled.keepReusable) { driver.saveReusable(id); keepReusable = true; }
    return { ok: true, lines: polled.lines, truncated: polled.truncated, ...(polled.timedOut ? { timedOut: true } : {}), metrics: snapMetrics() };
  } finally { if (!keepReusable) driver.cleanup(id, reusing, isAborted()); }
}

export function runPairedTerminalOnce(
  orcaBin: string, envName: string, wt: PersistedEnvWorktree, title: string, command: string,
  opts: {
    readonly timeoutMs: number;
    readonly deadlineMs?: number;
    readonly pollIntervalMs: number;
    readonly isDone: (lines: readonly string[]) => boolean;
    readonly reuse?: boolean;
    readonly sendCommands?: readonly string[];
    readonly statusToken?: string;
    readonly sweepOrphans?: boolean;
    readonly runJson?: RunOrcaJsonFn;
    readonly startEpoch?: number;
  },
): Promise<UnifiedTermResult> {
  const runJson = opts.runJson ?? runOrcaJsonAsync;
  const cache = opts.statusToken ? envStatusTerminals : envSyncTerminals;
  let pendingRefresh: Promise<Record<string, unknown>> | undefined;
  const startEpoch = opts.startEpoch ?? envState.syncTerminalEpoch;
  const pollState: { cursor: number | null; rewound: boolean } = { cursor: 0, rewound: false };
  const budgetLeft = () => (opts.deadlineMs === undefined ? opts.timeoutMs : opts.deadlineMs - Date.now());
  const stepCap = (cap: number) => (opts.deadlineMs === undefined ? cap : Math.min(cap, Math.max(500, opts.deadlineMs - Date.now())));
  return runOnPairedTerminal(startEpoch, (ctx) => {
    const closeHandle = (h: string) => { inFlightSyncTerminals.delete(h); ctx.addSpawn(); trackClose(runJson(orcaBin, subTermArgs("close", envName, h), 6_000)); };
    return {
      abortBeforeCreateMsg: `Plugin unloaded; cancelled opening terminal on ${envName}.`,
      abortAfterCreateMsg: `Plugin unloaded; closed terminal on ${envName}.`,
      getCached: () => { const c = opts.reuse ? cache.get(envName) : undefined; if (c && !opts.statusToken) touchSyncTerminalIdle(envName); return c ? { id: c.handle, compatible: c.selector === wt.selector && c.isWindows === wt.isWindows } : null; },
      evictCached: (h) => { cache.delete(envName); closeHandle(h); },
      sendCached: async (h) => {
        if (opts.deadlineMs !== undefined && budgetLeft() <= 0) return { status: "fail", fallback: false, timedOut: true, error: `Remote command timed out on ${envName}.` };
        let sendAttempted = false;
        try {
          pollState.cursor = cache.get(envName)!.cursor;
          if (pollState.cursor === null) {
            ctx.addSpawn();
            const p = (await runJson(orcaBin, subTermArgs("read", envName, h, "--limit", "1"), stepCap(12_000))) as TerminalReadResult;
            if (p?.ok === false) throw new Error("probe");
            pollState.cursor = parseTerminalCursor(p?.result?.terminal?.latestCursor) ?? parseTerminalCursor(p?.result?.terminal?.nextCursor);
          }
          const commands = opts.sendCommands?.length ? opts.sendCommands : [command];
          const sendLines = opts.statusToken ? [opts.statusToken] : commands;
          const tSend = Date.now();
          try {
            for (let i = 0; i < sendLines.length; i += 1) {
              if (opts.deadlineMs !== undefined && budgetLeft() <= 0) {
                throw Object.assign(new Error("Command timed out"), { killed: true, code: "ETIMEDOUT" });
              }
              ctx.addSpawn();
              sendAttempted = true;
              // Raw trailing CR bypasses Orca's Agent prompt-submission pipeline (~2.86s saved/call).
              const sending = runJson(orcaBin, subTermArgs("send", envName, h, "--text", `${sendLines[i]!}\r`), stepCap(12_000));
              const sent = opts.statusToken ? await Promise.race([sending, sleep(1_000, { unref: true })]) : await sending;
              if (!sent) { pendingRefresh = sending; break; }
              if (sent?.["ok"] === false) {
                throw Object.assign(new Error(extractExecErrorDetail(sent["error"] ?? "terminal send failed")), { stdout: JSON.stringify(sent) });
              }
              if (i + 1 < sendLines.length) await sleep(25);
            }
          } finally { ctx.setStageMs(Date.now() - tSend); }
          return { status: "ok" };
        } catch (err) {
          cache.delete(envName);
          const timedOut = isExecTimeoutError(err);
          if (sendAttempted && !isConfirmedHandleGoneError(err)) {
            closeHandle(h);
            return { status: "fail", fallback: false, ...(timedOut ? { timedOut: true } : {}), error: `Failed to send command to reused terminal on ${envName}: ${extractExecErrorDetail(err)}` };
          }
          if (timedOut && opts.deadlineMs !== undefined && budgetLeft() <= 0) {
            return { status: "fail", fallback: false, timedOut: true, error: `Remote command timed out on ${envName}.` };
          }
          pollState.cursor = 0;
          return { status: "retry" };
        }
      },
      create: async () => {
        if (opts.deadlineMs !== undefined && budgetLeft() <= 0) return { ok: false, fallback: false, timedOut: true, error: `Remote command timed out on ${envName}.` };
        const tCreate = Date.now(); ctx.addSpawn();
        try {
          const handle = await createTrackedSubprocessTerminal({ orcaBin, envName, wt, title, command, timeoutMs: stepCap(12_000), runJson });
          if (!handle) { envWorktreeCache.delete(envName); envProjectSetupsCache.delete(envName); return { ok: false, fallback: false, error: `Host ${envName} did not return a terminal handle.` }; }
          return { ok: true, id: handle, reusable: Boolean(opts.reuse) };
        } catch (err) {
          const timedOut = isTimeoutErrorDetail(err);
          if (!timedOut) { envWorktreeCache.delete(envName); envProjectSetupsCache.delete(envName); }
          return { ok: false, fallback: false, ...(timedOut ? { timedOut: true } : {}), error: `Unable to open terminal on ${envName}: ${extractExecErrorDetail(err)}` };
        } finally { ctx.setStageMs(Date.now() - tCreate); }
      },
      poll: async (handle) => {
        const accumulated: string[] = [];
        const pollStartedAt = Date.now();
        const deadline = opts.deadlineMs !== undefined ? Math.min(pollStartedAt + opts.timeoutMs, opts.deadlineMs) : pollStartedAt + opts.timeoutMs;
        try {
          const polling = pollSubprocessTerminal({
            orcaBin, envName, handle, runJson, accumulated, state: pollState, rewindInitialCursor: 0, isDone: opts.isDone,
            deadline, pollIntervalMs: opts.pollIntervalMs,
            sleepStep: (a) => opts.statusToken
              ? (a === 0 ? Math.min(80, opts.pollIntervalMs) : a === 1 ? Math.min(150, opts.pollIntervalMs) : opts.pollIntervalMs)
              : computePollSleepMs(a, Date.now() - pollStartedAt, opts.pollIntervalMs),
            checkAborted: () => { if (ctx.isAborted()) throw new Error("Plugin unloaded; remote read aborted."); },
            onRead: (ms) => { ctx.addSpawn(); ctx.addRead(ms); },
          });
          const [polled, receipt] = await Promise.all([polling, pendingRefresh]);
          if (receipt?.["ok"] === false) return { ok: false, fallback: false, error: "Remote status refresh was rejected." };
          const { done, timedOut, hasCursors, truncated } = polled;
          return { ok: true, lines: accumulated, truncated, ...(timedOut ? { timedOut: true } : {}), keepReusable: Boolean(opts.reuse && done && hasCursors && pollState.cursor !== null && !ctx.isAborted()) };
        } catch (err) {
          const timedOut = isExecTimeoutError(err);
          return { ok: false, fallback: false, ...(timedOut ? { timedOut: true } : {}), error: extractExecErrorDetail(err) };
        }
      },
      saveReusable: (handle) => {
        inFlightSyncTerminals.delete(handle);
        cache.set(envName, { handle, selector: wt.selector, isWindows: wt.isWindows, orcaBin, runJson, cursor: pollState.cursor });
        if (!opts.statusToken) touchSyncTerminalIdle(envName);
        const shouldSweep = opts.sweepOrphans ?? true;
        if (shouldSweep && sweptOrphanEpochs.get(envName) !== startEpoch) {
          sweptOrphanEpochs.set(envName, startEpoch);
          void sweepOrphanSyncTerminals(envName, { activeHandle: handle, orcaBin, runJson, startEpoch });
        }
      },
      cleanup: (handle, reusing) => { if (opts.reuse || reusing) cache.delete(envName); if (handle && (inFlightSyncTerminals.has(handle) || reusing)) closeHandle(handle); },
      closeIfInFlight: (handle) => { if (inFlightSyncTerminals.has(handle)) closeHandle(handle); },
    };
  });
}

export function runPairedTerminalViaHostApi(
  hostApi: HostApiBridge, envName: string, wt: HostApiPairedWorktree, title: string, command: string,
  opts: { readonly statusToken?: string; readonly timeoutMs: number; readonly deadlineMs?: number; readonly pollIntervalMs: number; readonly isDone: (lines: readonly string[]) => boolean; readonly startEpoch: number; readonly isReadOnly: boolean; readonly reuse?: boolean; readonly createTimeoutMs?: number },
): Promise<UnifiedTermResult> {
  const cache = opts.statusToken ? hostStatusTerminals : hostApiSyncTerminals;
  const hostCap = (cap: number) => (opts.deadlineMs === undefined ? cap : Math.min(cap, Math.max(50, opts.deadlineMs - Date.now())));
  return runOnPairedTerminal(opts.startEpoch, (ctx) => {
    const closeTerm = (id: string) => { inFlightHostApiTerminals.delete(id); trackClose(withCallTimeout(callHost(hostApi, "terminal.close", { terminalId: id }), 6_000, "terminal.close")); };
    const canUseSendText = () => Boolean(opts.reuse && !hostApiSendTextUnsupported.has(hostApi) && hasHostMethod(hostApi, "terminal.sendText"));
    const attemptSendText = async (tid: string, isCachedReuse: boolean): Promise<{ readonly status: "ok" | "retry" } | { readonly status: "fail"; readonly fallback: boolean; readonly error: string; readonly timedOut?: boolean }> => {
      if (opts.deadlineMs !== undefined && Date.now() >= opts.deadlineMs) return { status: "fail", fallback: false, timedOut: true, error: `Host API terminal.sendText timed out on ${envName}.` };
      const [sendDeadline, tSend] = [Date.now() + hostCap(opts.createTimeoutMs ?? 12_000), Date.now()];
      try {
        let sent: { readonly accepted?: unknown } | null = null;
        for (let attempt = 0; attempt < 3; attempt += 1) {
          try { sent = await withCallTimeout(callHost(hostApi, "terminal.sendText", { terminalId: tid, text: isCachedReuse && opts.statusToken ? opts.statusToken : command, enter: true }), Math.max(50, sendDeadline - Date.now()), "terminal.sendText"); break; }
          catch (err) {
            const retryAfterMs = extractRateLimitRetryAfterMs(err);
            if (retryAfterMs !== null && attempt < 2 && Date.now() < sendDeadline && !ctx.isAborted()) { await sleep(Math.min(retryAfterMs, Math.max(50, sendDeadline - Date.now()))); continue; }
            throw err;
          }
        }
        ctx.addStageMs(Date.now() - tSend);
        if (sent && typeof sent === "object" && sent.accepted === true) return { status: "ok" };
        invalidateHostApiWorkspaceCache(); if (isCachedReuse) cache.delete(envName); closeTerm(tid);
        if ((sent && typeof sent === "object" && sent.accepted === false) || opts.isReadOnly) return { status: "retry" };
        return { status: "fail", fallback: false, error: "Host API terminal.sendText returned an unexpected state; aborted to avoid duplicating write operations." };
      } catch (err) {
        ctx.addStageMs(Date.now() - tSend); invalidateHostApiWorkspaceCache(); if (isCachedReuse) cache.delete(envName);
        if (isConfirmedHostApiHandleGoneError(err)) { if (!isCachedReuse) closeTerm(tid); return { status: "retry" }; }
        closeTerm(tid);
        if (isPermanentHostApiMethodUnsupportedError(err)) { hostApiSendTextUnsupported.add(hostApi); return { status: "retry" }; }
        const timedOut = (err instanceof Error && err.message.includes("timed out")) || isExecTimeoutError(err);
        if (isCachedReuse && opts.isReadOnly && (opts.deadlineMs === undefined || opts.deadlineMs - Date.now() >= 4_000)) return { status: "retry" };
        return { status: "fail", fallback: !isCachedReuse && opts.isReadOnly && !timedOut, ...(timedOut ? { timedOut: true } : {}), error: `Host API terminal.sendText failed: ${extractExecErrorDetail(err)}` };
      }
    };
    const createHostTerminal = async (params: { readonly workspaceId: string; readonly title?: string; readonly command?: string }): Promise<{ readonly ok: true; readonly terminalId: string } | { readonly ok: false; readonly fallback: boolean; readonly error: string; readonly timedOut?: boolean }> => {
      if (opts.deadlineMs !== undefined && Date.now() >= opts.deadlineMs) return { ok: false, fallback: false, timedOut: true, error: `Host API terminal.create timed out on ${envName}.` };
      let createTimedOut = false; const tCreate = Date.now();
      try {
        const rawCreateP = callHost(hostApi, "terminal.create", params);
        void rawCreateP.then((late) => { const lateId = trimOpt(late?.terminalId); if (createTimedOut && lateId) closeTerm(lateId); }, () => {});
        const tid = await trackCreate((async () => {
          const id = trimOpt((await withCallTimeout(rawCreateP, hostCap(opts.createTimeoutMs ?? 12_000), "terminal.create"))?.terminalId) ?? "";
          if (id) inFlightHostApiTerminals.set(id, { terminalId: id, hostApi });
          return id;
        })());
        ctx.addStageMs(Date.now() - tCreate);
        if (!tid) { invalidateHostApiWorkspaceCache(); return { ok: false, fallback: opts.isReadOnly, error: "Host API terminal.create did not return terminalId." }; }
        return { ok: true, terminalId: tid };
      } catch (err) {
        ctx.addStageMs(Date.now() - tCreate); createTimedOut = err instanceof Error && err.message.includes("timed out"); invalidateHostApiWorkspaceCache();
        return { ok: false, fallback: opts.isReadOnly ? true : isHostApiUnsupportedError(err), ...(createTimedOut ? { timedOut: true } : {}), error: `Host API terminal.create failed: ${extractExecErrorDetail(err)}` };
      }
    };
    return {
      abortBeforeCreateMsg: "Plugin unloaded; cancelled opening remote terminal.", abortAfterCreateMsg: "Plugin unloaded; closed remote terminal.",
      checkAvailable: () => (!hasHostMethod(hostApi, "terminal.create") || !hasHostMethod(hostApi, "terminal.read") || !hasHostMethod(hostApi, "terminal.close") ? { error: "Host API terminal methods unavailable", fallback: true } : null),
      getCached: () => { const c = opts.reuse ? cache.get(envName) : undefined; if (c && !opts.statusToken) touchSyncTerminalIdle(envName); return c ? { id: c.terminalId, compatible: c.hostApi === hostApi && c.workspaceId === wt.workspaceId && c.isWindows === wt.isWindows && canUseSendText() } : null; },
      evictCached: (tid) => { cache.delete(envName); closeTerm(tid); },
      sendCached: (tid) => attemptSendText(tid, true),
      create: async () => {
        let needOneShot = !canUseSendText();
        if (!needOneShot) {
          const created = await createHostTerminal({ workspaceId: wt.workspaceId, title });
          if (!created.ok) return created;
          if (ctx.isAborted()) { if (inFlightHostApiTerminals.has(created.terminalId)) closeTerm(created.terminalId); return { ok: false, fallback: false, error: "Plugin unloaded; closed remote terminal." }; }
          const sent = await attemptSendText(created.terminalId, false);
          if (sent.status === "ok") return { ok: true, id: created.terminalId, reusable: true };
          if (sent.status === "fail") return { ok: false, fallback: sent.fallback, error: sent.error };
          needOneShot = true;
        }
        const oneShot = await createHostTerminal({ workspaceId: wt.workspaceId, title, command });
        return oneShot.ok ? { ok: true, id: oneShot.terminalId, reusable: false } : oneShot;
      },
      poll: async (terminalId, reusable) => {
        const pollStartedAt = Date.now();
        const deadline = opts.deadlineMs !== undefined ? Math.min(pollStartedAt + opts.timeoutMs, opts.deadlineMs) : pollStartedAt + opts.timeoutMs;
        let pollAttempt = 0; let consecutiveReadTimeouts = 0;
        let lastLines: readonly string[] = [], lastTruncated = false;
        while (true) {
          if (ctx.isAborted()) return { ok: false, fallback: false, error: "Plugin unloaded; remote read aborted." };
          const remainingMs = deadline - Date.now();
          if (remainingMs <= 0) return { ok: true, lines: lastLines, truncated: lastTruncated, timedOut: true, keepReusable: false };
          const tRead = Date.now(); let res: { readonly lines?: readonly string[]; readonly truncated?: boolean } | null;
          try { res = await withCallTimeout(callHost(hostApi, "terminal.read", { terminalId, maxLines: 2000 }), Math.min(12_000, Math.max(1_000, remainingMs)), "terminal.read"); }
          catch (err) {
            ctx.addRead(Date.now() - tRead);
            const retryAfterMs = extractRateLimitRetryAfterMs(err);
            if (retryAfterMs !== null && Date.now() < deadline && !ctx.isAborted()) { await sleep(Math.min(retryAfterMs, Math.max(50, deadline - Date.now()))); continue; }
            const isReadTimeout = err instanceof Error && (err.message.startsWith("terminal.read timed out") || isExecTimeoutError(err));
            if (isReadTimeout && consecutiveReadTimeouts < 2 && Date.now() < deadline && !ctx.isAborted()) {
              consecutiveReadTimeouts += 1;
              const stepMs = opts.statusToken
                ? Math.min(pollAttempt === 0 ? 40 : pollAttempt === 1 ? 80 : pollAttempt === 2 ? 120 : 200, opts.pollIntervalMs)
                : computePollSleepMs(pollAttempt, Date.now() - pollStartedAt, opts.pollIntervalMs);
              const retryWaitMs = Math.min(stepMs, Math.max(0, deadline - Date.now()));
              if (retryWaitMs > 0) await sleep(retryWaitMs);
              pollAttempt += 1;
              continue;
            }
            return { ok: false, fallback: opts.isReadOnly && ctx.getReadPolls() === 1 && isHostApiUnsupportedError(err), ...(isReadTimeout ? { timedOut: true } : {}), error: `Host API terminal.read failed: ${extractExecErrorDetail(err)}` };
          }
          consecutiveReadTimeouts = 0;
          ctx.addRead(Date.now() - tRead);
          lastLines = Array.isArray(res?.lines) ? res.lines : [];
          lastTruncated = Boolean(res?.truncated);
          const done = opts.isDone(lastLines);
          if (done || Date.now() >= deadline) return { ok: true, lines: lastLines, truncated: lastTruncated, ...(!done ? { timedOut: true } : {}), keepReusable: Boolean(done && reusable && !lastTruncated && lastLines.length < HOST_API_SCROLLBACK_ROTATE_LINES && !ctx.isAborted()) };
          if (ctx.isAborted()) return { ok: false, fallback: false, error: "Plugin unloaded; remote read aborted." };
          if (opts.pollIntervalMs <= 0) return { ok: true, lines: lastLines, truncated: lastTruncated, keepReusable: false };
          const waitMs = Math.min(
            opts.statusToken
              ? Math.min(pollAttempt === 0 ? 40 : pollAttempt === 1 ? 80 : pollAttempt === 2 ? 120 : 200, opts.pollIntervalMs)
              : computePollSleepMs(pollAttempt, Date.now() - pollStartedAt, opts.pollIntervalMs),
            Math.max(0, deadline - Date.now()),
          );
          if (waitMs > 0) await sleep(waitMs);
          pollAttempt += 1;
        }
      },
      saveReusable: (terminalId) => { inFlightHostApiTerminals.delete(terminalId); cache.set(envName, { terminalId, workspaceId: wt.workspaceId, isWindows: wt.isWindows, hostApi }); if (!opts.statusToken) touchSyncTerminalIdle(envName); },
      cleanup: (terminalId, reusing, aborted) => { if (cache.get(envName)?.terminalId === terminalId) cache.delete(envName); if (terminalId && (inFlightHostApiTerminals.has(terminalId) || (reusing && !aborted))) closeTerm(terminalId); },
      closeIfInFlight: (terminalId) => { if (inFlightHostApiTerminals.has(terminalId)) closeTerm(terminalId); },
    };
  });
}
