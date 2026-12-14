import { randomBytes } from "node:crypto";
import { resolveOrcaCliBin } from "../../../adapters/orca-cli/index.js";
import { validateCliOutput } from "../../../contracts/index.js";
import { isPanelStatus, STATUS_SESSION_FLAG, STATUS_SESSION_IDLE_MS } from "../../shared/panel-status.js";
import { hasHostMethod } from "../host-capabilities.js";
import {
  decodeEncodedCliJson, extractChunkedManifest, extractChunkSlice, extractMarkedCliJson,
  isMarkedCommandDone, type RemoteChunkManifest,
} from "../terminal-frames.js";
import {
  buildChunkCleanupCommand, buildChunkSliceCommand, buildPairedBatchConfigPathCommand,
  buildPairedEnvCommand, buildPairedEnvSendCommands, chunkBatchConfigPathPaths,
  parseBatchConfigPathResults, wrapWindowsHostApiCommand,
} from "./commands.js";
import { forwardDirectory, readForwardedStatus, type ForwardMetrics, type ForwardTarget } from "./status-forward.js";
import { environmentsConfigFingerprint, readOrcaEnvironmentsFile } from "./hosts.js";
import { runOrcaJsonAsync } from "./local-cli.js";
import {
  classifyRemoteCommandPriority, clearReadOnlyCoalesceForEnv, closeStatusSession, closeSyncTerminalForEnv,
  coalesceObjKey, enqueueEnvCommand, envState, envStatusTerminals, envWorktreeCache, getRuntimePluginVersion,
  hostApiSendTextUnsupported, hostStatusTerminals, inFlightReadOnlyEnvCommands, isSyncAborted,
  statusCapabilities, statusSessions,
} from "./state.js";
import { runPairedTerminalOnce, runPairedTerminalViaHostApi } from "./terminal-driver.js";
import {
  CHUNK_MAX_SLICES, CHUNK_SLICE_CHARS, POSIX_SEND_MAX_INLINE_BYTES, STATUS_TITLE,
  type CoalescedReadOnlyEntry, type EnvCommandPriority, type HostApiBridge, type HostApiPairedWorktree,
  type PairedEnvWorktreeEntry, type PersistedEnvWorktree, type RemoteCliResult, type RemoteExecDiag,
  type RunOrcaJsonFn, type TermMetrics, type UnifiedTermResult,
} from "./types.js";
import { isReadOnlyRemoteArgs, resolvePairedEnvViaHostApi, resolvePairedEnvWorktreeAsync } from "./worktrees.js";

async function fetchChunkedRemotePayload(
  manifest: RemoteChunkManifest, isWindows: boolean,
  runStep: (rawCmd: string, nonce: string) => Promise<{ readonly ok: true; readonly lines: readonly string[] } | { readonly ok: false; readonly error: string }>,
): Promise<ReturnType<typeof extractMarkedCliJson>> {
  const totalSlices = Math.ceil(manifest.totalChars / CHUNK_SLICE_CHARS);
  if (totalSlices > CHUNK_MAX_SLICES) {
    const cleanNonce = randomBytes(4).toString("hex");
    await runStep(buildChunkCleanupCommand(manifest.token, isWindows, { nonce: cleanNonce }), cleanNonce).catch(() => {});
    return { ok: false, error: `Remote output too large (${manifest.totalChars} chars, exceeds ${CHUNK_MAX_SLICES} chunk limit).` };
  }
  const parts: string[] = [];
  let cleaned = false;
  try {
    for (let idx = 0; idx < totalSlices; idx += 1) {
      const offset = idx * CHUNK_SLICE_CHARS, len = Math.min(CHUNK_SLICE_CHARS, manifest.totalChars - offset), isLast = idx === totalSlices - 1;
      const sliceNonce = randomBytes(4).toString("hex");
      const stepRes = await runStep(buildChunkSliceCommand(manifest.token, offset, len, isWindows, { nonce: sliceNonce, cleanup: isLast }), sliceNonce);
      if (!stepRes.ok) return { ok: false, error: stepRes.error };
      if (isLast) cleaned = true;
      const slice = extractChunkSlice(stepRes.lines, { nonce: sliceNonce });
      if (!slice.ok) return { ok: false, error: slice.error };
      parts.push(slice.data);
    }
  } finally {
    if (!cleaned) {
      const cleanNonce = randomBytes(4).toString("hex");
      await runStep(buildChunkCleanupCommand(manifest.token, isWindows, { nonce: cleanNonce }), cleanNonce).catch(() => {});
    }
  }
  const combined = parts.join("");
  if (combined.length !== manifest.totalChars) {
    return { ok: false, error: `Remote paginated output length mismatch (expected ${manifest.totalChars}, got ${combined.length}).` };
  }
  return decodeEncodedCliJson(combined, manifest.encoding, manifest.exitCode, false);
}

export async function runMarkedHostApiCommand(opts: {
  readonly hostApi: HostApiBridge; readonly envName: string; readonly wt: HostApiPairedWorktree; readonly buildCmd: (nonce: string) => string;
  readonly timeoutMs: number; readonly createTimeoutMs?: number | undefined; readonly pollIntervalMs: number;
  readonly startEpoch: number; readonly isReadOnly: boolean; readonly enqueue?: boolean; readonly abortMsg?: string;
}): Promise<{ readonly hostRun: UnifiedTermResult; readonly extracted: ReturnType<typeof extractMarkedCliJson> | null } | null> {
  const runSingleHostStep = async (rawCmd: string, nonce: string): Promise<UnifiedTermResult | null> => {
    const hostCmd = opts.wt.isWindows ? wrapWindowsHostApiCommand(rawCmd) : rawCmd;
    if (!hostCmd) return null;
    const run = (): Promise<UnifiedTermResult> =>
      opts.enqueue && isSyncAborted(opts.startEpoch)
        ? Promise.resolve({ ok: false, fallback: false, error: opts.abortMsg ?? "Plugin unloaded; remote command cancelled.", metrics: { mode: "create", stageMs: 0, readPolls: 0, readMs: 0, totalMs: 0, spawns: 0 } })
        : runPairedTerminalViaHostApi(opts.hostApi, opts.envName, opts.wt, "[owlgate · sync]", hostCmd, {
            timeoutMs: opts.timeoutMs, ...(opts.createTimeoutMs !== undefined ? { createTimeoutMs: opts.createTimeoutMs } : {}),
            pollIntervalMs: opts.pollIntervalMs, startEpoch: opts.startEpoch, isReadOnly: opts.isReadOnly, reuse: true, isDone: (lines) => isMarkedCommandDone(lines, nonce),
          });
    return opts.enqueue ? enqueueEnvCommand(opts.envName, run, "high", { isReadOnly: opts.isReadOnly }) : run();
  };
  const attempt = async () => {
    const nonce = randomBytes(4).toString("hex");
    const hostRun = await runSingleHostStep(opts.buildCmd(nonce), nonce);
    if (!hostRun) return null;
    if (!hostRun.ok) return { hostRun, extracted: null };
    const manifest = extractChunkedManifest(hostRun.lines, { nonce });
    if (manifest) {
      const extracted = await fetchChunkedRemotePayload(manifest, opts.wt.isWindows, async (sliceRawCmd, sliceNonce) => {
        const sRun = await runSingleHostStep(sliceRawCmd, sliceNonce);
        if (!sRun) return { ok: false as const, error: "Remote chunk read command exceeded length limit." };
        return sRun.ok ? { ok: true as const, lines: sRun.lines } : { ok: false as const, error: sRun.error };
      });
      return { hostRun, extracted };
    }
    return { hostRun, extracted: extractMarkedCliJson(hostRun.lines, { nonce, truncated: hostRun.truncated }) };
  };
  let res = await attempt();
  if (!res) return null;
  if (res.hostRun.ok && res.extracted && !res.extracted.ok && !res.extracted.cliMissing) {
    closeSyncTerminalForEnv(opts.envName);
    if (opts.isReadOnly && (res.extracted.truncated || res.hostRun.metrics.mode === "send")) { const retry = await attempt(); if (retry) res = retry; }
  }
  return res;
}

function finalizeRemoteCliOutput(extracted: ReturnType<typeof extractMarkedCliJson>, report: (ok: boolean, error?: string) => void): RemoteCliResult {
  if (!extracted.ok) { report(false, extracted.error); return { ok: false, output: null, ...(extracted.cliMissing ? { cliMissing: true } : {}), error: extracted.error }; }
  const checked = validateCliOutput(JSON.parse(extracted.jsonText));
  if (!checked.ok) { report(false, "Remote JSON failed schema validation."); return { ok: false, output: null, error: "Remote JSON failed schema validation." }; }
  const errMsg = checked.value.ok ? undefined : (checked.value.error?.message ?? "Remote command failed.");
  report(checked.value.ok, errMsg);
  return { ok: checked.value.ok, output: checked.value, ...(errMsg ? { error: errMsg } : {}) };
}

interface StatusTransport {
  readonly hostApi?: HostApiBridge;
  readonly orcaBin: string;
  readonly runJson: RunOrcaJsonFn;
  readonly timeoutMs?: number | undefined;
  readonly pollIntervalMs?: number | undefined;
  readonly sweepOrphans?: boolean | undefined;
  readonly startEpoch: number;
}

async function runPanelStatusSession(
  envName: string, identity: string, args: readonly string[], wt: PersistedEnvWorktree | HostApiPairedWorktree,
  transport: StatusTransport,
): Promise<{ result: RemoteCliResult; metrics: TermMetrics } | null> {
  const capability = statusCapabilities.get(envName);
  if (!capability || capability.identity !== identity || capability.retryAt > Date.now() || wt.isWindows) return null;
  const { hostApi, startEpoch } = transport;
  const viaHost = hostApi && "workspaceId" in wt;
  if (viaHost && (!hasHostMethod(hostApi, "terminal.sendText") || hostApiSendTextUnsupported.has(hostApi))) return null;
  const scope = JSON.stringify([identity, viaHost ? "host" : "cli", viaHost ? wt.workspaceId : wt.selector, wt.stamp, args]);
  const previous = statusSessions.get(envName);
  const warm = previous?.scope === scope
    && (viaHost ? hostStatusTerminals.has(envName) : envStatusTerminals.has(envName));
  if (!warm) closeStatusSession(envName);

  const nonce = randomBytes(8).toString("hex");
  const root = args[5] ? " " + Buffer.from(args[5]).toString("base64url") : "";
  const command = `PATH="$HOME/.local/bin:$PATH"; exec owlgate ${STATUS_SESSION_FLAG} ${nonce}${root}`;
  if (command.length > POSIX_SEND_MAX_INLINE_BYTES) return null;
  clearTimeout(previous?.expiry);
  statusSessions.delete(envName);
  const opts = {
    startEpoch, reuse: true, statusToken: `: og-status-${nonce}`,
    timeoutMs: Math.min(transport.timeoutMs ?? 20_000, viaHost && warm ? 4_000 : 8_000),
    pollIntervalMs: transport.pollIntervalMs ?? 200,
    isDone: (lines: readonly string[]) => isMarkedCommandDone(lines, nonce),
  };
  const run = viaHost
    ? await runPairedTerminalViaHostApi(hostApi, envName, wt, STATUS_TITLE, command, { ...opts, isReadOnly: true })
    : await runPairedTerminalOnce(transport.orcaBin, envName, wt, STATUS_TITLE, command, {
        ...opts, runJson: transport.runJson, sweepOrphans: transport.sweepOrphans ?? true,
      });
  if (run.ok && !isSyncAborted(startEpoch)) {
    const frame = extractMarkedCliJson(run.lines, { nonce, panelSession: true, truncated: run.truncated });
    if (frame.ok) {
      const result = finalizeRemoteCliOutput(frame, () => {});
      if (result.output?.command === "status" && result.output.data?.["cliVersion"] === getRuntimePluginVersion() && result.output.data["panelStatusSession"] === 1) {
        const expiry = setTimeout(() => {
          if (statusSessions.get(envName)?.expiry === expiry) closeStatusSession(envName);
        }, STATUS_SESSION_IDLE_MS - 30_000);
        expiry.unref?.();
        statusSessions.set(envName, { scope, expiry });
        return { result, metrics: run.metrics };
      }
    }
  }
  if (!isSyncAborted(startEpoch)) {
    closeStatusSession(envName);
    capability.retryAt = Date.now() + 60_000;
  }
  return null;
}

export async function runCliOnPairedEnv(
  envName: string, args: readonly string[],
  opts: {
    readonly orcaBin?: string; readonly timeoutMs?: number; readonly createTimeoutMs?: number; readonly pollIntervalMs?: number;
    readonly watch?: ForwardTarget["watch"];
    readonly priority?: EnvCommandPriority; readonly sweepOrphans?: boolean;
    readonly runJson?: RunOrcaJsonFn; readonly hostApi?: HostApiBridge; readonly envId?: string | null; readonly runtimeId?: string | null;
    readonly onExecDiag?: (diag: RemoteExecDiag) => void; readonly onDiag?: (level: "info" | "warn" | "error", detail: string) => void;
    readonly onWorktrees?: (envName: string, worktrees: readonly PairedEnvWorktreeEntry[]) => void;
  } = {},
): Promise<RemoteCliResult> {
  const [tTotal, startEpoch] = [Date.now(), envState.syncTerminalEpoch];
  if (envState.syncTransportDeactivated) return { ok: false, output: null, error: `Plugin unloaded; cancelled remote command on ${envName}.` };
  const [priority, isReadOnly] = [opts.priority ?? classifyRemoteCommandPriority(args), isReadOnlyRemoteArgs(args)];
  const identity = JSON.stringify([opts.envId ?? null, opts.runtimeId ?? null]);
  if (!isReadOnly) clearReadOnlyCoalesceForEnv(envName);
  const coalesceKey = isReadOnly
    ? JSON.stringify([startEpoch, envName, identity, coalesceObjKey(opts.hostApi), opts.orcaBin ?? "", coalesceObjKey(opts.runJson), priority, opts.timeoutMs ?? 20_000, opts.createTimeoutMs ?? 12_000, opts.pollIntervalMs ?? null, opts.sweepOrphans ?? null, args])
    : null;
  if (coalesceKey) {
    const existing = inFlightReadOnlyEnvCommands.get(coalesceKey);
    if (existing) {
      if (opts.onExecDiag && !existing.diagListeners.includes(opts.onExecDiag)) existing.diagListeners.push(opts.onExecDiag);
      return existing.promise;
    }
  }
  const diagListeners: Array<(diag: RemoteExecDiag) => void> = opts.onExecDiag ? [opts.onExecDiag] : [];
  const execPromise = enqueueEnvCommand(envName, async () => {
    const queueMs = Date.now() - tTotal;
    const emitExecDiag = (diag: RemoteExecDiag): void => { for (const fn of diagListeners) fn({ ...diag, queueMs }); };
    if (isSyncAborted(startEpoch)) return { ok: false, output: null, error: `Plugin unloaded; cancelled remote command on ${envName}.` };
    const cmdLabel = args.slice(0, 2).join(" ") || "cli";
    const panelStatus = isPanelStatus(args);
    const [orcaBin, runJson] = [opts.orcaBin ?? resolveOrcaCliBin(), opts.runJson ?? runOrcaJsonAsync];
    const directory = panelStatus && args[5] && opts.envId && forwardDirectory(opts.runtimeId);
    if (directory && opts.envId && opts.runtimeId && args[5]) {
      let metrics: ForwardMetrics | undefined;
      const output = await readForwardedStatus(directory, {
        onMetrics: (sample) => { metrics = sample; }, ...(opts.watch ? { watch: opts.watch } : {}),
        name: envName, envId: opts.envId, runtimeId: opts.runtimeId, root: args[5],
        version: getRuntimePluginVersion(), environments: readOrcaEnvironmentsFile,
      }, opts.timeoutMs ?? 6000, (detail) => opts.onDiag?.("warn", detail));
      if (isSyncAborted(startEpoch)) return { ok: false, output: null, error: "Plugin unloaded; cancelled status." };
      if (output) {
        const totalMs = Date.now() - tTotal;
        emitExecDiag({ envName, command: "status forward", transport: "forward", mode: "send",
          ...metrics, stageMs: 0, readPolls: 0, readMs: totalMs - queueMs, totalMs, spawns: 0, ok: true });
        return { ok: true, output, forwarded: true };
      }
    }
    const observeStatus = (result: RemoteCliResult) => {
      if (panelStatus && !isSyncAborted(startEpoch) && result.ok) {
        const data = result.output?.data;
        const prev = statusCapabilities.get(envName);
        if (data?.["panelStatusSession"] === 1 && data["cliVersion"] === getRuntimePluginVersion()) {
          if (prev?.identity !== identity) statusCapabilities.set(envName, { identity, retryAt: 0 });
        } else {
          statusCapabilities.delete(envName);
          closeStatusSession(envName);
        }
      }
      return result;
    };
    const trySession = async (wt: PersistedEnvWorktree | HostApiPairedWorktree, wtSpawns = 0) => {
      if (!panelStatus || !statusCapabilities.has(envName)) return null;
      const response = await runPanelStatusSession(envName, identity, args, wt, {
        ...opts, orcaBin, runJson, startEpoch,
      });
      if (isSyncAborted(startEpoch)) return { ok: false, output: null, error: "Plugin unloaded; cancelled status." };
      if (!response) return null;
      const { metrics, result } = response;
      const totalMs = Date.now() - tTotal;
      emitExecDiag({
        envName, command: "status session", transport: "workspaceId" in wt ? "host_api" : "orca_subprocess",
        ...metrics, totalMs, spawns: metrics.spawns + wtSpawns, ok: result.ok,
      });
      return { ...result, statusSessionMs: totalMs };
    };
    if (opts.hostApi) {
      const viaHost = await resolvePairedEnvViaHostApi(opts.hostApi, envName, opts.envId, 10_000, { runtimeId: opts.runtimeId ?? null });
      if (viaHost.ok) {
        if (viaHost.wt.worktrees.length > 0) opts.onWorktrees?.(envName, viaHost.wt.worktrees);
        const session = await trySession(viaHost.wt);
        if (session) return session;
        const res = await runMarkedHostApiCommand({
          hostApi: opts.hostApi,
          envName,
          wt: viaHost.wt,
          buildCmd: (nonce) => buildPairedEnvCommand(args, viaHost.wt.isWindows, { nonce }),
          timeoutMs: opts.timeoutMs ?? 20_000,
          createTimeoutMs: opts.createTimeoutMs,
          pollIntervalMs: opts.pollIntervalMs ?? 200,
          startEpoch,
          isReadOnly,
        });
        if (res) {
          const { hostRun, extracted } = res;
          const reportHost = (ok: boolean, error?: string) => emitExecDiag({ envName, command: cmdLabel, transport: "host_api", ...hostRun.metrics, totalMs: Date.now() - tTotal, spawns: 0, ok, ...(error ? { error } : {}) });
          if (hostRun.ok && extracted) return observeStatus(finalizeRemoteCliOutput(extracted, reportHost));
          if (!hostRun.ok) {
            if (!hostRun.fallback) { reportHost(false, hostRun.error); return { ok: false, output: null, error: hostRun.error }; }
            opts.onDiag?.("warn", `Host API fallback to CLI for ${envName} (${cmdLabel}): ${hostRun.error}`);
          }
        } else opts.onDiag?.("info", `Host API Windows command too long for ${envName} (${cmdLabel}); falling back to CLI`);
      } else if (viaHost.shortCircuited) {
        if (viaHost.firstShortCircuit) opts.onDiag?.("info", `Host API paired workspace probe skipped (${viaHost.reason}); using CLI transport`);
      } else opts.onDiag?.("warn", `Host API workspace lookup fallback for ${envName} (${cmdLabel}): ${viaHost.reason}`);
    }
    const [cachedWt, curStamp] = [envWorktreeCache.get(envName), environmentsConfigFingerprint()];
    const wtSpawns = cachedWt?.selector && (curStamp === null || cachedWt.stamp === curStamp) ? 0 : 1;
    const wt = await resolvePairedEnvWorktreeAsync(orcaBin, envName, runJson, false, opts.onWorktrees);
    if (!wt) {
      const error = `No usable workspace found or host unreachable on ${envName}.`;
      emitExecDiag({ envName, command: cmdLabel, transport: "orca_subprocess", mode: "create", stageMs: 0, readPolls: 0, readMs: 0, totalMs: Date.now() - tTotal, spawns: wtSpawns, ok: false, error });
      return { ok: false, output: null, error };
    }
    const session = await trySession(wt, wtSpawns);
    if (session) return session;
    let extraSpawns = 0;
    const runSubStep = (stepCmd: string, stepNonce: string, sendCmds?: readonly string[]) =>
      runPairedTerminalOnce(orcaBin, envName, wt, "[owlgate · sync]", stepCmd, {
        timeoutMs: opts.timeoutMs ?? 20_000,
        pollIntervalMs: opts.pollIntervalMs ?? 250,
        reuse: true,
        ...(sendCmds ? { sendCommands: sendCmds } : {}),
        ...(opts.sweepOrphans !== undefined ? { sweepOrphans: opts.sweepOrphans } : {}),
        runJson,
        startEpoch,
        isDone: (lines) => isMarkedCommandDone(lines, stepNonce),
      });
    const runAttempt = async () => {
      const nonce = randomBytes(4).toString("hex");
      const createCmd = buildPairedEnvCommand(args, wt.isWindows, { nonce });
      const sendCmds = buildPairedEnvSendCommands(args, wt.isWindows, { nonce });
      const stepRun = await runSubStep(createCmd, nonce, sendCmds);
      if (!stepRun.ok) return { stepRun, extracted: null as ReturnType<typeof extractMarkedCliJson> | null };
      const manifest = extractChunkedManifest(stepRun.lines, { nonce });
      const stepExtracted = manifest
        ? await fetchChunkedRemotePayload(manifest, wt.isWindows, async (sliceCmd, sliceNonce) => {
            const sRun = await runSubStep(sliceCmd, sliceNonce, [sliceCmd]);
            extraSpawns += sRun.metrics.spawns;
            return sRun.ok ? { ok: true as const, lines: sRun.lines } : { ok: false as const, error: sRun.error };
          })
        : extractMarkedCliJson(stepRun.lines, { nonce, truncated: stepRun.truncated });
      return { stepRun, extracted: stepExtracted };
    };
    let { stepRun: run, extracted } = await runAttempt();
    if (run.ok && extracted && !extracted.ok && !extracted.cliMissing) {
      closeSyncTerminalForEnv(envName);
      if (extracted.reinitRequired || (isReadOnly && (extracted.truncated || run.metrics.mode === "send"))) {
        extraSpawns += run.metrics.spawns;
        const retried = await runAttempt();
        run = retried.stepRun;
        extracted = retried.extracted;
      }
    }
    const report = (ok: boolean, error?: string) =>
      emitExecDiag({
        envName, command: cmdLabel, transport: "orca_subprocess", ...run.metrics,
        totalMs: Date.now() - tTotal, spawns: run.metrics.spawns + wtSpawns + extraSpawns, ok, ...(error ? { error } : {}),
      });
    if (!run.ok || !extracted) { report(false, !run.ok ? run.error : "Remote command failed."); return { ok: false, output: null, error: !run.ok ? run.error : "Remote command failed." }; }
    return observeStatus(finalizeRemoteCliOutput(extracted, report));
  }, priority, { isReadOnly });
  if (coalesceKey) {
    const entry: CoalescedReadOnlyEntry = { envName, promise: execPromise, diagListeners };
    inFlightReadOnlyEnvCommands.set(coalesceKey, entry);
    void execPromise.finally(() => { if (inFlightReadOnlyEnvCommands.get(coalesceKey) === entry) inFlightReadOnlyEnvCommands.delete(coalesceKey); });
  }
  return execPromise;
}

export async function runBatchConfigPathOnPairedEnv(
  envName: string,
  paths: readonly string[],
  opts: {
    readonly orcaBin?: string; readonly timeoutMs?: number; readonly createTimeoutMs?: number; readonly pollIntervalMs?: number;
    readonly sweepOrphans?: boolean; readonly runJson?: RunOrcaJsonFn; readonly hostApi?: HostApiBridge;
    readonly envId?: string | null; readonly runtimeId?: string | null;
    readonly onExecDiag?: (diag: RemoteExecDiag) => void; readonly onDiag?: (level: "info" | "warn" | "error", detail: string) => void;
    readonly onWorktrees?: (envName: string, worktrees: readonly PairedEnvWorktreeEntry[]) => void;
  } = {},
): Promise<ReadonlyMap<string, RemoteCliResult> | null> {
  if (paths.length === 0 || envState.syncTransportDeactivated) return null;
  const startEpoch = envState.syncTerminalEpoch;
  return enqueueEnvCommand(envName, async () => {
    if (isSyncAborted(startEpoch)) return null;
    const [orcaBin, runJson] = [opts.orcaBin ?? resolveOrcaCliBin(), opts.runJson ?? runOrcaJsonAsync];
    const combined = new Map<string, RemoteCliResult>();
    const viaHost = opts.hostApi ? await resolvePairedEnvViaHostApi(opts.hostApi, envName, opts.envId, 10_000, { runtimeId: opts.runtimeId ?? null }) : null;
    const isWin = viaHost?.ok ? viaHost.wt.isWindows : false;
    const runSubBatch = async (chunk: readonly string[]): Promise<Map<string, RemoteCliResult> | null> => {
      const wt = await resolvePairedEnvWorktreeAsync(orcaBin, envName, runJson, false, opts.onWorktrees);
      if (!wt) return null;
      const nonce = randomBytes(4).toString("hex");
      const cmd = buildPairedBatchConfigPathCommand(chunk, wt.isWindows, { nonce });
      const run = await runPairedTerminalOnce(orcaBin, envName, wt, "[owlgate · sync]", cmd, {
        timeoutMs: Math.max(opts.timeoutMs ?? 20_000, chunk.length * 6_000), pollIntervalMs: opts.pollIntervalMs ?? 250,
        reuse: true, sendCommands: [cmd], ...(opts.sweepOrphans !== undefined ? { sweepOrphans: opts.sweepOrphans } : {}),
        runJson, startEpoch, isDone: (lines) => isMarkedCommandDone(lines, nonce),
      });
      if (!run.ok) return null;
      const ext = extractMarkedCliJson(run.lines, { nonce, truncated: run.truncated });
      if (!ext.ok) return null;
      try { return parseBatchConfigPathResults(chunk, JSON.parse(ext.jsonText)); } catch { return null; }
    };
    const chunks = chunkBatchConfigPathPaths(paths, isWin);
    for (const chunk of chunks) {
      if (isSyncAborted(startEpoch)) return null;
      let chunkMap: Map<string, RemoteCliResult> | null = null;
      if (opts.hostApi && viaHost?.ok) {
        const res = await runMarkedHostApiCommand({
          hostApi: opts.hostApi, envName, wt: viaHost.wt,
          buildCmd: (nonce) => buildPairedBatchConfigPathCommand(chunk, viaHost.wt.isWindows, { nonce }),
          timeoutMs: Math.max(opts.timeoutMs ?? 20_000, chunk.length * 6_000), createTimeoutMs: opts.createTimeoutMs,
          pollIntervalMs: opts.pollIntervalMs ?? 200, startEpoch, isReadOnly: true,
        });
        if (res?.hostRun.ok && res.extracted?.ok) {
          try { chunkMap = parseBatchConfigPathResults(chunk, JSON.parse(res.extracted.jsonText)); } catch { chunkMap = null; }
        }
      }
      if (!chunkMap) chunkMap = await runSubBatch(chunk);
      if (!chunkMap) return combined.size > 0 ? combined : null;
      for (const [k, v] of chunkMap) combined.set(k, v);
    }
    return combined;
  }, "low", { isReadOnly: true });
}
