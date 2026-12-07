import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import type {
  OrcaProjectInfo,
  OrcaToolBeforeEvent,
  OrcaWorkerApi,
  OrcaWorkspaceInfo,
} from "orca/worker";
import { decodeFrame } from "../../adapters/frame/codec.js";
import { validateCliOutput, type CliOutput } from "../../contracts/index.js";
import { PROTOCOL_VERSION } from "../../kernel/ports.js";
import {
  buildCliInstallCommand,
  cachedSshAliasForPairedEnv,
  DEFAULT_RELEASE_TAG,
  execFileAsync,
  forgetSshAliasForPairedEnv,
  pairedEnvSshDestinationKey,
  pairedEnvSshIsWindows,
  pairedEnvSshNote,
  sshAliasForPairedEnv,
  sshConfigDestinationSpec,
  INSTALL_ERR,
  INSTALL_OK,
  isValidReleaseTag,
  PAIRED_ENV_PREFIX,
  resolveBundledCliEntry,
  runCliOnPairedEnv,
  sshEnv,
  sshMuxArgs,
} from "./orca-env.js";

export { sshEnv, sshMuxArgs };

export const DIRECT_SSH_PREFIX = "direct-ssh:";

export interface CliTransportResult {
  readonly ok: boolean;
  readonly output: CliOutput | null;
  readonly error?: string;
  readonly stale?: boolean;
  readonly cliMissing?: boolean;
}

export interface RemoteCliOptions {
  readonly timeoutMs?: number;
  readonly pollIntervalMs?: number;
}

export interface DiscoveredHostWorkspace extends OrcaWorkspaceInfo {
  readonly effectiveHostId: string | null;
}

export interface HostDiscoveryResult {
  readonly workspaces: readonly DiscoveredHostWorkspace[];
  readonly hostIds: readonly string[];
  readonly labelByHost: ReadonlyMap<string, string>;
  readonly diagnostic: string;
  readonly failed?: boolean;
}

export function isProtocolVersionCompatible(protocolRange: string, expected = PROTOCOL_VERSION): boolean {
  const m = /^>=(\d+)\s+<(\d+)$/.exec(protocolRange.trim());
  if (!m) return false;
  const min = Number.parseInt(m[1]!, 10);
  const max = Number.parseInt(m[2]!, 10);
  return expected >= min && expected < max;
}

export function isValidSshTarget(target: string): boolean {
  const t = target.trim();
  if (!t || t.startsWith("-")) return false;
  return /^[A-Za-z0-9][A-Za-z0-9._@:-]{0,127}$/.test(t);
}

export function formatRemoteCliCommand(args: readonly string[], requestId?: string): string {
  const fullArgs = [...args, "--json", "--frame", ...(requestId ? ["--request-id", requestId] : [])];
  const quoted = fullArgs.map((a) => `'${a.replace(/'/g, "'\\''")}'`).join(" ");
  return `PATH="$HOME/.local/bin:$PATH" owlgate ${quoted}`;
}

export function formatCliErrorHint(rawError: string | undefined, hostId: string): string {
  const msg = rawError ?? "CLI unreachable";
  if (hostId === "local" && /ENOENT/i.test(msg)) {
    return "本机未装 owlgate CLI；请切到远程主机，或在「设置」添加 SSH 主机。";
  }
  return msg;
}

const BLOCKED_TOOL_PATTERNS: readonly { readonly re: RegExp; readonly reason: string }[] = [
  {
    re: /\bgit\s+push\b[^\n]*--no-verify\b/i,
    reason: "Blocked `git push --no-verify`; run `owlgate submit` to issue a signed attestation.",
  },
  {
    re: /\bgit\s+push\b[^\n]*(--force|-f\b|--force-with-lease)[^\n]*\b(main|master)\b/i,
    reason: "Blocked force push to default branch (L2 protection).",
  },
  {
    re: /\bgit\s+config\b[^\n]*core\.hooksPath\b/i,
    reason: "Blocked modifying `core.hooksPath` to bypass client hooks.",
  },
];

export function evaluateToolBeforeHook(
  event: OrcaToolBeforeEvent,
): { readonly deny: string } | undefined {
  const cmdText =
    typeof event.command === "string"
      ? event.command
      : typeof event.input?.["command"] === "string"
        ? String(event.input["command"])
        : "";
  if (!cmdText) return undefined;

  for (const rule of BLOCKED_TOOL_PATTERNS) {
    if (rule.re.test(cmdText)) {
      return { deny: rule.reason };
    }
  }
  return undefined;
}

function shortHostLabel(hostId: string): string {
  if (hostId === "local") return "local";
  if (hostId.startsWith(DIRECT_SSH_PREFIX)) return hostId.slice(DIRECT_SSH_PREFIX.length);
  if (hostId.startsWith("ssh:")) {
    try {
      return decodeURIComponent(hostId.slice(4));
    } catch {
      return hostId.slice(4);
    }
  }
  if (hostId.startsWith("runtime:")) {
    const id = hostId.slice(8);
    return `remote:${id.slice(0, 8)}`;
  }
  return hostId;
}

export async function discoverOrcaHosts(orca: OrcaWorkerApi): Promise<HostDiscoveryResult> {
  const noteSlots: [string | null, string | null] = [null, null];
  let rawWorkspaces: readonly OrcaWorkspaceInfo[] = [];
  let rawProjects: readonly OrcaProjectInfo[] = [];
  let wsTruncated = false;
  let projectListOk = false;
  let projectTruncated = false;

  await Promise.all([
    Promise.resolve()
      .then(() => orca.host.call("workspace.list", {}))
      .then((wsRes) => {
        const typed = wsRes as {
          readonly workspaces?: readonly OrcaWorkspaceInfo[];
          readonly truncated?: boolean;
        } | null;
        rawWorkspaces = Array.isArray(typed?.workspaces) ? typed.workspaces : [];
        wsTruncated = Boolean(typed?.truncated);
      })
      .catch((err: unknown) => {
        noteSlots[0] = `workspace.list: ${err instanceof Error ? err.message : String(err)}`;
      }),
    Promise.resolve()
      .then(() => orca.host.call("project.list", {}))
      .then((projRes) => {
        const typed = projRes as {
          readonly projects?: readonly OrcaProjectInfo[];
          readonly truncated?: boolean;
        } | null;
        rawProjects = Array.isArray(typed?.projects) ? typed.projects : [];
        projectTruncated = Boolean(typed?.truncated);
        projectListOk = true;
      })
      .catch((err: unknown) => {
        noteSlots[1] = `project.list: ${err instanceof Error ? err.message : String(err)}`;
      }),
  ]);
  const notes: string[] = noteSlots.filter((n): n is string => n !== null);

  const projectById = new Map<string, OrcaProjectInfo>();
  for (const p of rawProjects) {
    projectById.set(p.id, p);
  }

  const labelByHost = new Map<string, string>([["local", "local"]]);
  const hostSet = new Set<string>(["local"]);

  const workspaces: DiscoveredHostWorkspace[] = rawWorkspaces.map((w) => {
    const parentProj = w.projectId ? projectById.get(w.projectId) : undefined;
    let effectiveHostId: string | null;
    if (typeof w.hostId === "string" && w.hostId.length > 0) {
      effectiveHostId = w.hostId;
    } else if (parentProj) {
      effectiveHostId = parentProj.hostId ?? "local";
    } else if (!w.projectId && projectListOk) {
      effectiveHostId = "local";
    } else {
      effectiveHostId = null;
    }
    if (effectiveHostId) {
      hostSet.add(effectiveHostId);
      if (!labelByHost.has(effectiveHostId)) {
        labelByHost.set(effectiveHostId, shortHostLabel(effectiveHostId));
      }
    }
    return { ...w, effectiveHostId };
  });

  for (const p of rawProjects) {
    const hid = p.hostId ?? "local";
    hostSet.add(hid);
    if (!labelByHost.has(hid)) {
      labelByHost.set(hid, shortHostLabel(hid));
    }
  }

  const hostIds = Array.from(hostSet);
  const diagParts = [
    `ws=${workspaces.length}`,
    `proj=${rawProjects.length}`,
    `hosts=${hostIds.join(",")}`,
    ...notes,
  ];
  return { workspaces, hostIds, labelByHost, diagnostic: diagParts.join(" · "), ...(notes.length > 0 || wsTruncated || projectTruncated ? { failed: true } : {}) };
}

export async function runLocalCliAsync(args: readonly string[], cliBin?: string, platform: NodeJS.Platform = process.platform): Promise<CliTransportResult> {
  const execOpts = { encoding: "utf8" as const, timeout: 15_000 };
  try {
    let stdout: string;
    if (cliBin) {
      const isWinBatch = platform === "win32" && /\.(?:cmd|bat)$/i.test(cliBin);
      ({ stdout } = isWinBatch
        ? await execFileAsync(process.env["ComSpec"] ?? "cmd.exe", ["/d", "/c", cliBin, ...args, "--json"], execOpts)
        : await execFileAsync(cliBin, [...args, "--json"], execOpts));
    } else {
      const bundled = resolveBundledCliEntry();
      ({ stdout } = bundled ? await execFileAsync(process.execPath, [bundled, ...args, "--json"], execOpts) : await execFileAsync("owlgate", [...args, "--json"], execOpts));
    }
    const checked = validateCliOutput(JSON.parse(stdout) as unknown);
    if (!checked.ok) return { ok: false, output: null, error: "CLI output failed schema validation." };
    return { ok: checked.value.ok, output: checked.value };
  } catch (err) {
    return { ok: false, output: null, error: err instanceof Error ? err.message : String(err) };
  }
}

/** Orca starts plugin workers without PROGRAMDATA, and Windows OpenSSH then exits 255 before printing anything. */

export function isSshCliMissingError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as { code?: unknown; stderr?: unknown; message?: unknown };
  if (e.code === 127 || e.code === "127") return true;
  const stderr = typeof e.stderr === "string" ? e.stderr : Buffer.isBuffer(e.stderr) ? e.stderr.toString("utf8") : "";
  return /\bowlgate\b.*(?:not found|not recognized)|command not found/i.test(`${stderr}\n${typeof e.message === "string" ? e.message : ""}`);
}

// Asks the remote CLI whether it has `serve` without touching stdin, which an older CLI would block on.
const SERVE_COMMAND = `PATH="$HOME/.local/bin:$PATH"; owlgate version --json </dev/null 2>/dev/null | grep -q '"serve"' && exec owlgate serve; echo '{"serve":false}'`;
const WINDOWS_SERVE_COMMAND = `cmd /d /c "set PATH=%LOCALAPPDATA%\\owlgate;%PATH%&& set ELECTRON_RUN_AS_NODE=1&& owlgate version --json <nul 2>nul | findstr /C:serve >nul && owlgate serve"`;
const SERVE_CONNECT_TIMEOUT_MS = 20_000;
const SERVE_IDLE_CLOSE_MS = 10 * 60_000;

export function sshServeCommand(isWindows: boolean): string {
  return isWindows ? WINDOWS_SERVE_COMMAND : SERVE_COMMAND;
}

export type SpawnLike = (cmd: string, args: readonly string[]) => ChildProcessWithoutNullStreams;
export type ServeEventPayload = { readonly event: string; readonly [key: string]: unknown };
export type ServeEventCallback = (target: string, event: ServeEventPayload) => void;

const CONSECUTIVE_TIMEOUT_CLOSE_THRESHOLD = 3;

/** One long-lived `ssh target owlgate serve`: each request then costs one round trip instead of a connect and a Node start. */
export class SshServeChannel {
  private readonly child: ChildProcessWithoutNullStreams;
  private readonly pending = new Map<string, { readonly resolve: (r: CliTransportResult) => void; readonly timer: NodeJS.Timeout }>();
  private readonly ready: Promise<boolean>;
  private settleReady!: (ok: boolean) => void;
  private buf = "";
  private seq = 0;
  private idleTimer: NodeJS.Timeout | null = null;
  private consecutiveTimeouts = 0;
  private readyOk = false;
  private watchUnavailable = false;
  serveUnsupported = false;
  closed = false;

  constructor(
    readonly target: string,
    spawnFn: SpawnLike = (c, a) => spawn(c, [...a], { stdio: ["pipe", "pipe", "pipe"], env: sshEnv() }),
    isWindows = false,
    private readonly onEvent?: ServeEventCallback,
    private readonly onClose?: (target: string) => void,
    readonly destinationKey?: string,
  ) {
    this.ready = new Promise((r) => { this.settleReady = r; });
    this.child = spawnFn("ssh", ["-T", "-o", "BatchMode=yes", "-o", "ConnectTimeout=8", "-o", "ServerAliveInterval=5", "-o", "ServerAliveCountMax=3", this.target, sshServeCommand(isWindows)]);
    this.child.stdout.setEncoding("utf8");
    this.child.stdout.on("data", (chunk: string) => this.onData(chunk));
    this.child.stderr.resume();
    this.child.stdin.on("error", () => this.close());
    this.child.on("error", () => this.close());
    this.child.on("close", () => this.close());
    const connectTimer = setTimeout(() => this.close(), SERVE_CONNECT_TIMEOUT_MS);
    void this.ready.then(() => clearTimeout(connectTimer));
  }

  get isLive(): boolean {
    return this.readyOk && !this.closed && !this.watchUnavailable;
  }

  /** null: the channel never came up (no `serve` on the host, or no connection), so the caller should use per-call SSH. */
  async request(args: readonly string[], timeoutMs: number): Promise<CliTransportResult | null> {
    if (!(await this.ready) || this.closed) return null;
    this.touch();
    const id = String(++this.seq);
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        const entry = this.pending.get(id);
        if (!entry) return;
        this.pending.delete(id);
        this.consecutiveTimeouts += 1;
        // Cancel queued writes on the server so a timed-out request cannot execute later.
        try { this.child.stdin.write(`${JSON.stringify({ cancel: id })}\n`); } catch {}
        entry.resolve({ ok: false, output: null, stale: true, error: `SSH serve timeout after ${timeoutMs}ms` });
        if (this.consecutiveTimeouts >= CONSECUTIVE_TIMEOUT_CLOSE_THRESHOLD) {
          this.close();
        }
      }, timeoutMs);
      this.pending.set(id, { resolve, timer });
      this.child.stdin.write(`${JSON.stringify({ id, args })}\n`);
    });
  }

  close(): void {
    if (this.closed) return;
    const wasLive = this.readyOk;
    this.closed = true;
    this.settleReady(false);
    if (this.idleTimer) clearTimeout(this.idleTimer);
    for (const { resolve, timer } of this.pending.values()) { clearTimeout(timer); resolve({ ok: false, output: null, stale: true, error: `SSH connection to ${this.target} closed.` }); }
    this.pending.clear();
    try { this.child.kill(); } catch {}
    if (wasLive) {
      try { this.onClose?.(this.target); } catch {}
    }
  }

  private touch(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => this.close(), SERVE_IDLE_CLOSE_MS);
    this.idleTimer.unref?.();
  }

  private onData(chunk: string): void {
    if (chunk.length > 0) this.consecutiveTimeouts = 0;
    this.buf += chunk;
    let nl: number;
    while ((nl = this.buf.indexOf("\n")) >= 0) {
      const line = this.buf.slice(0, nl).trim();
      this.buf = this.buf.slice(nl + 1);
      if (line) this.onLine(line);
    }
  }

  private onLine(line: string): void {
    let msg: { ready?: unknown; serve?: unknown; event?: unknown; id?: unknown; output?: unknown; error?: unknown; [key: string]: unknown };
    try { msg = JSON.parse(line) as typeof msg; } catch { return; }
    this.consecutiveTimeouts = 0;
    if (msg.ready === true) {
      this.readyOk = true;
      if (msg.events !== true) this.watchUnavailable = true;
      this.settleReady(true);
      return;
    }
    if (msg.serve === false) { this.serveUnsupported = true; this.close(); return; }
    if (typeof msg.event === "string") {
      this.touch();
      if (msg.event === "ledger.watch.unavailable") {
        this.watchUnavailable = true;
        try { this.onClose?.(this.target); } catch {}
        return;
      }
      try { this.onEvent?.(this.target, msg as ServeEventPayload); } catch {}
      return;
    }
    if (typeof msg.id !== "string") return;
    const entry = this.pending.get(msg.id);
    if (!entry) return;
    this.pending.delete(msg.id);
    clearTimeout(entry.timer);
    if (typeof msg.error === "string") { entry.resolve({ ok: false, output: null, stale: true, error: msg.error }); return; }
    const checked = validateCliOutput(msg.output);
    entry.resolve(checked.ok ? { ok: checked.value.ok, output: checked.value } : { ok: false, output: null, stale: true, error: "Remote SSH JSON failed schema validation." });
  }
}

interface ServeBackoffState {
  failures: number;
  retryAtMs: number;
  longCooldown: boolean;
  connectedOnce: boolean;
  reconnects: number;
  fallbacks: number;
}

const SERVE_BACKOFF_INITIAL_MS = 1_000;
const SERVE_BACKOFF_MAX_MS = 30_000;
const SERVE_LONG_COOLDOWN_MS = 5 * 60_000;

const sshChannels = new Map<string, SshServeChannel>();
const sshBackoffByTarget = new Map<string, ServeBackoffState>();
const hostsBySshTarget = new Map<string, Set<string>>();
const hostStatsByHostId = new Map<string, { reconnects: number; fallbacks: number }>();
let hostServeEventHandler: ((hostId: string, event: ServeEventPayload) => void) | null = null;
let hostServeCloseHandler: ((hostId: string) => void) | null = null;

function getBackoffState(target: string): ServeBackoffState {
  let state = sshBackoffByTarget.get(target);
  if (!state) {
    state = { failures: 0, retryAtMs: 0, longCooldown: false, connectedOnce: false, reconnects: 0, fallbacks: 0 };
    sshBackoffByTarget.set(target, state);
  }
  return state;
}

function getHostStats(hostId: string): { reconnects: number; fallbacks: number } {
  let st = hostStatsByHostId.get(hostId);
  if (!st) {
    st = { reconnects: 0, fallbacks: 0 };
    hostStatsByHostId.set(hostId, st);
  }
  return st;
}

function bindHostToSshTarget(hostId: string, sshTarget: string): void {
  let set = hostsBySshTarget.get(sshTarget);
  if (!set) {
    set = new Set<string>();
    hostsBySshTarget.set(sshTarget, set);
  }
  set.add(hostId);
}

function dispatchServeEvent(target: string, event: ServeEventPayload): void {
  if (!hostServeEventHandler) return;
  const hostIds = hostsBySshTarget.get(target);
  if (!hostIds || hostIds.size === 0) return;
  for (const hostId of hostIds) {
    try {
      hostServeEventHandler(hostId, event);
    } catch {}
  }
}

export function setServeEventHandler(handler: ((hostId: string, event: ServeEventPayload) => void) | null): void {
  hostServeEventHandler = handler;
}

export function setServeCloseHandler(handler: ((hostId: string) => void) | null): void {
  hostServeCloseHandler = handler;
}

function dispatchServeClose(target: string): void {
  if (!hostServeCloseHandler) return;
  const hostIds = hostsBySshTarget.get(target);
  if (!hostIds || hostIds.size === 0) return;
  for (const hostId of hostIds) {
    try {
      hostServeCloseHandler(hostId);
    } catch {}
  }
}

export function isRemoteServeChannelLive(hostId: string): boolean {
  if (hostId.startsWith(DIRECT_SSH_PREFIX)) {
    return sshChannels.get(hostId.slice(DIRECT_SSH_PREFIX.length))?.isLive === true;
  }
  if (hostId.startsWith(PAIRED_ENV_PREFIX)) {
    const alias = cachedSshAliasForPairedEnv(hostId.slice(PAIRED_ENV_PREFIX.length));
    return alias ? sshChannels.get(alias)?.isLive === true : false;
  }
  return false;
}

export function recordServeLongCooldown(sshTarget: string): void {
  const state = getBackoffState(sshTarget);
  state.longCooldown = true;
  state.retryAtMs = Date.now() + SERVE_LONG_COOLDOWN_MS;
}

/** After a CLI install on a paired server: look the SSH alias up again and retry its channel now. */
export function resetPairedEnvChannel(envName: string): void {
  const alias = forgetSshAliasForPairedEnv(envName);
  if (alias) resetDirectSshChannel(alias);
}

export function resetDirectSshChannel(sshTarget: string): void {
  sshChannels.get(sshTarget)?.close();
  sshChannels.delete(sshTarget);
  sshBackoffByTarget.delete(sshTarget);
}

/** null: no `serve` channel to this target right now; the caller picks a slower path. */
export async function trySshServe(
  sshTarget: string,
  args: readonly string[],
  requestId: string | undefined,
  opts: RemoteCliOptions & { readonly spawnFn?: SpawnLike; readonly hostId?: string; readonly destinationKey?: string | null } = {},
  isWindows = false,
): Promise<CliTransportResult | null> {
  if (!isValidSshTarget(sshTarget)) return null;
  const state = getBackoffState(sshTarget);
  if (Date.now() < state.retryAtMs) return null;
  if (opts.hostId) bindHostToSshTarget(opts.hostId, sshTarget);
  let channel = sshChannels.get(sshTarget);
  if (opts.destinationKey === null) {
    if (channel && !channel.closed) {
      channel.close();
      sshChannels.delete(sshTarget);
    }
    return null;
  }
  if (channel && !channel.closed && opts.destinationKey !== undefined && channel.destinationKey !== opts.destinationKey) {
    channel.close();
    sshChannels.delete(sshTarget);
    channel = undefined;
  }
  let spawnedFresh = false;
  if (!channel || channel.closed) {
    if (state.connectedOnce || state.failures > 0) {
      state.reconnects += 1;
      if (opts.hostId) getHostStats(opts.hostId).reconnects += 1;
    }
    spawnedFresh = true;
    channel = new SshServeChannel(sshTarget, opts.spawnFn, isWindows, dispatchServeEvent, dispatchServeClose, opts.destinationKey);
    sshChannels.set(sshTarget, channel);
  }
  const res = await channel.request([...args, ...(requestId ? ["--request-id", requestId] : [])], opts.timeoutMs ?? 20_000);
  if (res && !channel.closed) {
    if (res.ok || res.output !== null) {
      state.failures = 0;
      state.retryAtMs = 0;
      state.longCooldown = false;
      state.connectedOnce = true;
    }
    return res;
  }
  if (sshChannels.get(sshTarget) === channel) sshChannels.delete(sshTarget);
  if (channel.serveUnsupported) {
    state.longCooldown = true;
    state.retryAtMs = Date.now() + SERVE_LONG_COOLDOWN_MS;
  } else if (spawnedFresh || Date.now() >= state.retryAtMs) {
    state.longCooldown = false;
    state.failures += 1;
    const delayMs = Math.min(SERVE_BACKOFF_MAX_MS, SERVE_BACKOFF_INITIAL_MS * 2 ** (state.failures - 1));
    state.retryAtMs = Date.now() + delayMs;
  }
  return null;
}

export async function runDirectSshCliAsync(sshTarget: string, args: readonly string[], requestId?: string, opts: RemoteCliOptions = {}): Promise<CliTransportResult> {
  const destKey = await sshConfigDestinationSpec(sshTarget);
  const fast = await trySshServe(sshTarget, args, requestId, { ...opts, destinationKey: destKey });
  if (fast) return fast;
  const res = await runSshOnce(sshTarget, args, requestId, destKey);
  if (res.cliMissing) recordServeLongCooldown(sshTarget);
  return res;
}

async function runSshOnce(sshTarget: string, args: readonly string[], requestId?: string, routeKey?: string | null): Promise<CliTransportResult> {
  if (!isValidSshTarget(sshTarget)) return { ok: false, output: null, stale: true, error: `Invalid SSH target: "${sshTarget}"` };
  try {
    const resolvedRoute = routeKey === undefined ? await sshConfigDestinationSpec(sshTarget) : routeKey;
    const { stdout } = await execFileAsync(
      "ssh",
      ["-n", "-o", "BatchMode=yes", "-o", "ConnectTimeout=8", ...sshMuxArgs(process.platform, resolvedRoute), sshTarget, formatRemoteCliCommand(args, requestId)],
      { encoding: "utf8", timeout: 20_000, env: sshEnv() },
    );
    const checked = validateCliOutput(JSON.parse(decodeFrame(stdout).payload) as unknown);
    if (!checked.ok) return { ok: false, output: null, stale: true, error: "Remote SSH JSON failed schema validation." };
    return { ok: checked.value.ok, output: checked.value };
  } catch (err) {
    const missing = isSshCliMissingError(err);
    return { ok: false, output: null, stale: true, ...(missing ? { cliMissing: true } : {}), error: missing ? `主机 ${sshTarget} 尚未安装 owlgate CLI。` : (err instanceof Error ? err.message : String(err)) };
  }
}

export async function installCliOverSsh(sshTarget: string, versionTag = DEFAULT_RELEASE_TAG): Promise<{ readonly ok: boolean; readonly message: string }> {
  if (!isValidSshTarget(sshTarget)) return { ok: false, message: `SSH 目标无效：${sshTarget}` };
  if (!isValidReleaseTag(versionTag)) return { ok: false, message: `版本标签无效：${versionTag}` };
  try {
    const { stdout } = await execFileAsync("ssh", ["-n", "-o", "BatchMode=yes", "-o", "ConnectTimeout=8", sshTarget, buildCliInstallCommand(false, versionTag)], { encoding: "utf8", timeout: 60_000, env: sshEnv() });
    const lines = stdout.split(/\r?\n/);
    if (lines.some((l) => l.trim() === INSTALL_OK)) return { ok: true, message: `${sshTarget} CLI 已更新至 ${versionTag}` };
    const errLine = lines.find((l) => INSTALL_ERR.test(l.trim()));
    return { ok: false, message: errLine ? `${sshTarget} 安装失败：${errLine.trim()}` : `${sshTarget} 安装未完成` };
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : String(err) };
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const connectionByHost = new Map<string, string>();

/** How the last command reached `hostId`, for Settings → System and the diagnostics report. */
export function describeHostConnection(hostId: string): string | null {
  if (hostId === "local") return "本机 CLI";
  const base = connectionByHost.get(hostId);
  if (!base) return null;
  const st = hostStatsByHostId.get(hostId);
  if (!st || (st.reconnects === 0 && st.fallbacks === 0)) return base;
  return `${base} · 重连 ${st.reconnects} 次 · 退回单次 ${st.fallbacks} 次`;
}

export async function runRemoteCliViaOrca(
  orca: OrcaWorkerApi,
  hostId: string,
  args: readonly string[],
  requestId?: string,
  opts: RemoteCliOptions = {},
): Promise<CliTransportResult> {
  const startedAt = Date.now();
  const note = (how: string): void => { connectionByHost.set(hostId, `${how} · 最近一次 ${((Date.now() - startedAt) / 1000).toFixed(2)}s`); };
  if (hostId.startsWith(PAIRED_ENV_PREFIX)) {
    const envName = hostId.slice(PAIRED_ENV_PREFIX.length);
    // A paired server that is also an ~/.ssh/config host gets the one-round-trip channel; Orca's terminal path stays the fallback.
    const alias = await sshAliasForPairedEnv(envName);
    const destKey = alias ? pairedEnvSshDestinationKey(envName) : undefined;
    const fast = alias
      ? await trySshServe(alias, args, requestId, { ...opts, hostId, ...(destKey ? { destinationKey: destKey } : {}) }, pairedEnvSshIsWindows(envName))
      : null;
    if (fast) { note(`SSH 长连接 · ${alias}（按配对地址自动匹配）`); return fast; }
    if (alias) getHostStats(hostId).fallbacks += 1;
    const res = await runCliOnPairedEnv(envName, args, requestId, opts);
    if (alias && res.cliMissing) recordServeLongCooldown(alias);
    note(`Orca 配对终端 · ${alias ? `SSH ${alias} 暂不可用，退避重连中` : pairedEnvSshNote(envName)}`);
    return res;
  }
  if (hostId.startsWith(DIRECT_SSH_PREFIX)) {
    const target = hostId.slice(DIRECT_SSH_PREFIX.length);
    const destKey = await sshConfigDestinationSpec(target);
    const fast = await trySshServe(target, args, requestId, { ...opts, hostId, destinationKey: destKey });
    if (fast) { note(`SSH 长连接 · ${target}`); return fast; }
    getHostStats(hostId).fallbacks += 1;
    const res = await runSshOnce(target, args, requestId, destKey);
    if (res.cliMissing) recordServeLongCooldown(target);
    note(`SSH 单次连接 · ${target}（远端 CLI 无 serve 或连接失败）`);
    return res;
  }
  connectionByHost.set(hostId, "Orca SSH 终端");
  if (!orca.host) {
    return { ok: false, output: null, stale: true, error: "Orca Host API unavailable." };
  }
  const discovered = await discoverOrcaHosts(orca);
  const targetWs = discovered.workspaces.find((w) => w.effectiveHostId === hostId);
  if (!targetWs) {
    return { ok: false, output: null, stale: true, error: "该主机无工作区，不可达" };
  }

  const cmd = formatRemoteCliCommand(args, requestId);
  const created = (await orca.host.call("terminal.create", {
    workspaceId: targetWs.id,
    title: "[owlgate · sync]",
    command: cmd,
  })) as { readonly terminalId?: string };

  const terminalId = created?.terminalId;
  if (!terminalId) {
    return { ok: false, output: null, stale: true, error: "terminal.create returned no terminalId." };
  }

  const timeoutMs = opts.timeoutMs ?? 15_000;
  const pollIntervalMs = opts.pollIntervalMs ?? 200;
  const deadline = Date.now() + timeoutMs;

  try {
    let text = "";
    while (true) {
      const readRes = (await orca.host.call("terminal.read", {
        terminalId,
        maxLines: 2000,
      })) as { readonly lines?: readonly string[] } | string;
      text =
        typeof readRes === "string"
          ? readRes
          : Array.isArray(readRes?.lines)
            ? readRes.lines.join("\n")
            : "";
      if (text.includes("@@OG-END ") || Date.now() >= deadline) {
        break;
      }
      if (pollIntervalMs > 0) {
        await sleep(pollIntervalMs);
      } else {
        break;
      }
    }

    const decoded = decodeFrame(text);
    const parsed = JSON.parse(decoded.payload) as unknown;
    const checked = validateCliOutput(parsed);
    if (!checked.ok) {
      return { ok: false, output: null, stale: true, error: "Remote framed JSON failed schema validation." };
    }
    return { ok: checked.value.ok, output: checked.value };
  } catch (err) {
    return {
      ok: false,
      output: null,
      stale: true,
      error: err instanceof Error ? err.message : String(err),
    };
  } finally {
    // The output is already read; waiting for the close only adds a round trip.
    void Promise.resolve().then(() => orca.host.call("terminal.close", { terminalId })).catch(() => {});
  }
}
