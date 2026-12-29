import { type ForwardMetrics, type ForwardTarget, forwardDirectory, readForwardedStatus } from "../../../adapters/host-status/client.js";
import type { RunOrcaJson } from "../../../adapters/orca-cli/async.js";
import { readOrcaEnvironmentsFile } from "../../../adapters/orca-cli/environments.js";
import { resolveOrcaCliBin } from "../../../adapters/orca-cli/index.js";
import { isPanelStatus } from "../../../kernel/panel-status.js";
import { PLUGIN_VERSION } from "../plugin-version.js";
import { toCliResult } from "./cli-result.js";
import { currentEpoch, isOver, isTransportOff, runOrcaJson } from "./lifetime.js";
import { type BuildCommand, runMarked, runMarkedOnce, shareOf } from "./marked-command.js";
import { objectId, type PairedHost, pairedHost } from "./paired-host.js";
import { cliShell, hostApiShell, type RemoteShell } from "./remote-shell.js";
import { buildPairedBatchConfigPathCommand, buildPairedEnvCommand, buildPairedEnvSendCommands, chunkBatchConfigPathPaths, parseBatchConfigPathResults } from "./scripts/index.js";
import { askStatusSession, noteSessionSupport } from "./status-session.js";
import { NO_RUN, type TerminalLimits } from "./terminal-run.js";
import type { EnvCommandPriority, HostApiBridge, HostApiRemoteContext, RemoteCliResult, RemoteExecDiag } from "./types.js";
import { findWorkspace, isWorkspaceKnown, resolvePairedEnvViaHostApi } from "./workspaces.js";

/**
 * Runs the OwlGate CLI on another host. There are three ways, and the first one that works is taken: a forwarded port (for a
 * status only), Orca's plugin interface, and the `orca` command.
 */
const STEP_MS = 20_000, MAX_TOTAL_MS = 45_000, LOOKUP_MS = 10_000, MIN_LOOKUP_MS = 500, FORWARD_MS = 6_000, CLI_POLL_MS = 250, HOST_API_POLL_MS = 200, BATCH_PATH_MS = 6_000;

export interface RemoteCliOptions extends HostApiRemoteContext {
  readonly orcaBin?: string; readonly runJson?: RunOrcaJson; readonly timeoutMs?: number; readonly createTimeoutMs?: number; readonly pollIntervalMs?: number; readonly sweepOrphans?: boolean;
  /** Panel status reads share a command only within the same visit to a workspace. */
  readonly statusVisit?: number;
  readonly priority?: EnvCommandPriority; readonly watch?: ForwardTarget["watch"];
  readonly onExecDiag?: (diag: RemoteExecDiag) => void; readonly onDiag?: (level: "info" | "warn" | "error", detail: string) => void;
}

/** Commands that change nothing. Only these may run twice, or be shared by two callers. */
export function isReadOnlyRemoteArgs([command = "", sub = ""]: readonly string[]): boolean {
  return ["status", "version"].includes(command) || (command === "policy" && sub === "test") || (command === "config" && ["show", "path"].includes(sub));
}
/** What the panel asks by itself waits behind what the owner has asked for. */
export function classifyRemoteCommandPriority(args: readonly string[]): EnvCommandPriority {
  const [command = "", sub = ""] = args, isBackground = isPanelStatus(args) || command === "quotas" || (command === "policy" && sub === "test") || (command === "guidance" && ["", "status"].includes(sub)) || (command === "config" && sub === "path");
  return isBackground ? "low" : "high";
}

export function runCliOnPairedEnv(envName: string, args: readonly string[], options: RemoteCliOptions = {}): Promise<RemoteCliResult> {
  const { hostApi, orcaBin, runJson, timeoutMs, createTimeoutMs, pollIntervalMs, sweepOrphans, onExecDiag, priority = classifyRemoteCommandPriority(args) } = options;
  if (isTransportOff()) return Promise.resolve(cancelled(` remote command on ${envName}`));
  const host = pairedHost(envName), call = new RemoteCall(host, args, options), run = () => host.enqueue(() => call.run(), priority, call.isReadOnly);
  if (!call.isReadOnly) return run();
  const key = JSON.stringify([call.startEpoch, call.identity, objectId(hostApi), orcaBin, objectId(runJson), priority, timeoutMs, createTimeoutMs, pollIntervalMs, sweepOrphans, args, isPanelStatus(args) ? options.statusVisit : null]), known = host.reads.get(key);
  if (known) {
    if (onExecDiag && !known.listeners.includes(onExecDiag)) known.listeners.push(onExecDiag);
    return known.promise;
  }
  const reading = { promise: run(), listeners: call.listeners };
  host.reads.set(key, reading);
  void reading.promise.finally(() => { if (host.reads.get(key) === reading) host.reads.delete(key); }).catch(() => {});
  return reading.promise;
}
const cancelled = (what: string): RemoteCliResult => ({ ok: false, output: null, error: `Plugin unloaded; cancelled${what}.` });

class RemoteCall {
  readonly startEpoch = currentEpoch();
  readonly identity: string;
  readonly isReadOnly: boolean;
  readonly listeners: Array<(diag: RemoteExecDiag) => void>;
  private readonly startedMs = Date.now();
  private readonly stepMs: number;
  private readonly deadlineMs: number;
  private readonly label: string;
  private queueMs = 0;
  /** What a status session has cost before it was given up. */
  private sessionSpawns = 0;

  constructor(private readonly host: PairedHost, private readonly args: readonly string[], private readonly options: RemoteCliOptions) {
    const { envId = null, runtimeId = null, timeoutMs = STEP_MS, onExecDiag } = options;
    this.identity = JSON.stringify([envId, runtimeId]);
    this.isReadOnly = isReadOnlyRemoteArgs(args);
    this.listeners = onExecDiag ? [onExecDiag] : [];
    this.stepMs = timeoutMs;
    this.deadlineMs = this.startedMs + Math.max(timeoutMs, Math.min(MAX_TOTAL_MS, timeoutMs * 2));
    this.label = args.slice(0, 2).join(" ") || "cli";
  }

  async run(): Promise<RemoteCliResult> {
    this.queueMs = Date.now() - this.startedMs;
    if (isOver(this.startEpoch)) return cancelled(` remote command on ${this.host.name}`);
    if (this.isLate()) return this.fail(`Remote command timed out waiting in queue on ${this.host.name}.`, { ...NO_RUN, mode: "send" });
    return await this.viaForward() ?? await this.viaHostApi() ?? await this.viaCli();
  }

  private async viaForward(): Promise<RemoteCliResult | null> {
    const { envId, runtimeId, timeoutMs = FORWARD_MS, watch, onDiag } = this.options, root = this.args[5], dir = isPanelStatus(this.args) && root && envId ? forwardDirectory(runtimeId) : null;
    if (!dir || !root || !envId || !runtimeId) return null;
    let metrics: ForwardMetrics | undefined;
    const output = await readForwardedStatus(dir, {
      name: this.host.name, envId, runtimeId, root, version: PLUGIN_VERSION, environments: readOrcaEnvironmentsFile, onMetrics: (sample) => { metrics = sample; }, ...(watch ? { watch } : {}),
    }, Math.min(timeoutMs, this.lookupMs(Infinity)), (detail) => onDiag?.("warn", detail));
    if (isOver(this.startEpoch)) return cancelled(" status");
    if (!output) return null;
    this.report({ ...NO_RUN, ...metrics, command: "status forward", transport: "forward", mode: "send", readMs: Date.now() - this.startedMs - this.queueMs, ok: true });
    return { ok: true, output, forwarded: true };
  }

  private async viaHostApi(): Promise<RemoteCliResult | null> {
    const { hostApi, envId, runtimeId, onWorktrees, onDiag } = this.options, { name } = this.host;
    if (!hostApi) return null;
    const found = await resolvePairedEnvViaHostApi(hostApi, name, envId, this.lookupMs(), { runtimeId });
    if (!found.ok) {
      if (!found.shortCircuited) onDiag?.("warn", `Host API workspace lookup fallback for ${name} (${this.label}): ${found.reason}`);
      else if (found.firstShortCircuit) onDiag?.("info", `Host API paired workspace probe skipped (${found.reason}); using CLI transport`);
      return null;
    }
    if (found.wt.worktrees.length > 0) onWorktrees?.(name, found.wt.worktrees);
    const shell = hostApiShell(this.host, hostApi, found.wt, this), session = await this.askSession(shell, 0);
    if (session) return session;
    const result = await runMarked(shell, (nonce) => ({ create: buildPairedEnvCommand(this.args, shell.isWindows, { nonce }) }), this.limits(HOST_API_POLL_MS), this.isReadOnly);
    if (!result) {
      onDiag?.("info", `Host API Windows command too long for ${name} (${this.label}); falling back to CLI`);
      return null;
    }
    const { run, frame } = result, cost = { ...run.metrics, transport: shell.via };
    if (frame) return this.finish(toCliResult(frame), cost);
    if (run.ok) return null;
    if (!run.fallback || this.isLate()) return this.fail(run.error, cost);
    onDiag?.("warn", `Host API fallback to CLI for ${name} (${this.label}): ${run.error}`);
    return null;
  }

  private async viaCli(): Promise<RemoteCliResult> {
    const { orcaBin = resolveOrcaCliBin(), runJson = runOrcaJson, sweepOrphans, onWorktrees } = this.options, { host, startEpoch } = this;
    const lookups = isWorkspaceKnown(host) ? 0 : 1, found = await findWorkspace(host.name, { orcaBin, runJson, onWorktrees, timeoutMs: this.lookupMs() });
    if (!found.workspace) return this.fail(found.error ? `Unable to query workspaces on ${host.name}: ${found.error}` : `No usable workspace found on ${host.name}.`, { ...NO_RUN, spawns: lookups });
    const shell = cliShell(host, found.workspace, { orcaBin, runJson, startEpoch, sweepOrphans }), session = await this.askSession(shell, lookups);
    if (session) return session;
    const build: BuildCommand = (nonce) => ({ create: buildPairedEnvCommand(this.args, shell.isWindows, { nonce }), send: buildPairedEnvSendCommands(this.args, shell.isWindows, { nonce }) });
    const { run, frame } = (await runMarked(shell, build, this.limits(CLI_POLL_MS), this.isReadOnly))!, cost = { ...run.metrics, spawns: run.metrics.spawns + lookups + this.sessionSpawns };
    return frame ? this.finish(toCliResult(frame), cost) : this.fail(run.ok ? "Remote command failed." : run.error, cost);
  }

  private async askSession(shell: RemoteShell, lookups: number): Promise<RemoteCliResult | null> {
    const { host, identity, args, startEpoch } = this;
    if (!isPanelStatus(args) || !host.sessionSupport) return null;
    const answer = await askStatusSession(shell, { identity, args, startEpoch, limits: this.limits(HOST_API_POLL_MS) });
    if (isOver(startEpoch)) return cancelled(" status");
    if (!answer) return null;
    const { result, metrics } = answer;
    if (!result) {
      this.sessionSpawns += metrics.spawns;
      return null;
    }
    this.report({ ...metrics, command: "status session", transport: shell.via, spawns: metrics.spawns + lookups, ok: result.ok });
    return { ...result, statusSessionMs: Date.now() - this.startedMs };
  }

  private finish(result: RemoteCliResult, cost: Cost): RemoteCliResult {
    this.report({ ...cost, ok: result.ok, ...(result.error ? { error: result.error } : {}) });
    if (result.ok && isPanelStatus(this.args) && !isOver(this.startEpoch)) noteSessionSupport(this.host, this.identity, result.output?.data);
    return result;
  }
  private fail(error: string, cost: Cost): RemoteCliResult {
    this.report({ ...cost, ok: false, error });
    return { ok: false, output: null, error };
  }
  private report(diag: Cost & Pick<RemoteExecDiag, "ok" | "error" | "bytes" | "computeMs" | "delta"> & { readonly command?: string }): void {
    for (const listener of this.listeners) listener({ envName: this.host.name, command: this.label, transport: "orca_subprocess", ...diag, totalMs: Date.now() - this.startedMs, queueMs: this.queueMs });
  }

  private limits(pollIntervalMs: number): TerminalLimits {
    const { createTimeoutMs, pollIntervalMs: wanted } = this.options;
    return { timeoutMs: this.stepMs, deadlineMs: this.deadlineMs, createTimeoutMs, pollIntervalMs: wanted ?? pollIntervalMs };
  }
  private lookupMs(maxMs = LOOKUP_MS): number { return Math.min(maxMs, Math.max(MIN_LOOKUP_MS, this.deadlineMs - Date.now())); }
  private isLate(): boolean { return Math.max(0, this.deadlineMs - Date.now()) < shareOf(this.stepMs, 0.1, 50, 1_000); }
}
type Cost = Pick<RemoteExecDiag, "mode" | "stageMs" | "readPolls" | "readMs" | "spawns"> & { readonly transport?: RemoteExecDiag["transport"] };

/** Asks where the settings of many projects are, in as few commands as fit. Returns what it got before a failure, or null for nothing. */
export async function runBatchConfigPathOnPairedEnv(envName: string, paths: readonly string[], options: RemoteCliOptions = {}): Promise<ReadonlyMap<string, RemoteCliResult> | null> {
  if (paths.length === 0 || isTransportOff()) return null;
  const { hostApi, envId, runtimeId, orcaBin = resolveOrcaCliBin(), runJson = runOrcaJson, sweepOrphans, onWorktrees, timeoutMs = STEP_MS, createTimeoutMs, pollIntervalMs } = options;
  const startEpoch = currentEpoch(), host = pairedHost(envName);
  return host.enqueue(async () => {
    if (isOver(startEpoch)) return null;
    const found = hostApi ? await resolvePairedEnvViaHostApi(hostApi, envName, envId, LOOKUP_MS, { runtimeId }) : null, first = found?.ok ? hostApiShell(host, hostApi as HostApiBridge, found.wt, { startEpoch, isReadOnly: true }) : null, all = new Map<string, RemoteCliResult>();
    const ask = async (shell: RemoteShell, group: readonly string[]) => {
      const build: BuildCommand = (nonce) => ({ create: buildPairedBatchConfigPathCommand(group, shell.isWindows, { nonce }) }), isFirst = shell === first;
      const limits = { timeoutMs: Math.max(timeoutMs, group.length * BATCH_PATH_MS), createTimeoutMs, pollIntervalMs: pollIntervalMs ?? (isFirst ? HOST_API_POLL_MS : CLI_POLL_MS) };
      const frame = (await (isFirst ? runMarked(shell, build, limits, true) : runMarkedOnce(shell, build, limits)))?.frame;
      return frame?.ok ? parseBatchConfigPathResults(group, JSON.parse(frame.jsonText)) : null;
    };
    const askViaCli = async (group: readonly string[]) => {
      const { workspace } = await findWorkspace(envName, { orcaBin, runJson, onWorktrees });
      return workspace ? ask(cliShell(host, workspace, { orcaBin, runJson, startEpoch, sweepOrphans }), group) : null;
    };
    for (const group of chunkBatchConfigPathPaths(paths, first?.isWindows ?? false)) {
      if (isOver(startEpoch)) return null;
      const results = (first ? await ask(first, group) : null) ?? await askViaCli(group);
      if (!results) return all.size > 0 ? all : null;
      results.forEach((result, path) => all.set(path, result));
    }
    return all;
  }, "low", true);
}
