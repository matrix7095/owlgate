import { execFileSync, spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { existsSync } from "node:fs";
import type {
  OrcaProjectInfo,
  OrcaToolBeforeEvent,
  OrcaWorkerApi,
  OrcaWorkspaceInfo,
} from "orca/worker";
import { decodeFrame } from "../../adapters/frame/codec.js";
import { validateCliOutput, type CliOutput } from "../../contracts/index.js";
import { matchGatedShellCommand } from "../../kernel/hook-match.js";
import { PROTOCOL_VERSION } from "../../kernel/ports.js";
import { evaluateLocalReviewGate } from "../shared/review-gate.js";
import {
  buildCliInstallCommand,
  DEFAULT_RELEASE_TAG,
  execFileAsync,
  forgetSshAliasForPairedEnv,
  pairedEnvSshIsWindows,
  pairedEnvSshNote,
  sshAliasForPairedEnv,
  INSTALL_ERR,
  INSTALL_OK,
  isValidReleaseTag,
  PAIRED_ENV_PREFIX,
  resolveBundledCliEntry,
  runCliOnPairedEnv,
  sshEnv,
} from "./orca-env.js";

export { sshEnv };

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

export interface ToolBeforeHookOptions {
  readonly repoRoot?: string;
  readonly v1DbPath?: string;
  readonly resolveWorkspacePath?: (workspaceId: string) => string | undefined;
  readonly onNotify?: (title: string, body: string) => void;
}

function extractRepoPathFromEvent(
  event: OrcaToolBeforeEvent,
  options?: ToolBeforeHookOptions,
): string | null {
  if (options?.repoRoot) return options.repoRoot;
  if (typeof event.input?.["cwd"] === "string" && existsSync(event.input["cwd"])) {
    return event.input["cwd"];
  }
  if (event.workspaceId) {
    const resolved = options?.resolveWorkspacePath?.(event.workspaceId);
    if (resolved && existsSync(resolved)) return resolved;
    const sep = event.workspaceId.indexOf("::");
    if (sep !== -1) {
      const maybePath = event.workspaceId.slice(sep + 2);
      if (maybePath && existsSync(maybePath)) return maybePath;
    }
  }
  return null;
}

export function evaluateToolBeforeHook(
  event: OrcaToolBeforeEvent,
  options?: ToolBeforeHookOptions,
): { readonly deny: string } | undefined {
  try {
    const cmdText =
      typeof event.command === "string"
        ? event.command
        : typeof event.input?.["command"] === "string"
          ? String(event.input["command"])
          : "";
    if (!cmdText) return undefined;

    const repoRoot = extractRepoPathFromEvent(event, options);
    if (repoRoot) {
      const matched = matchGatedShellCommand(cmdText);
      if (!matched) return undefined;
      const gate = evaluateLocalReviewGate({
        repoRoot,
        event: matched.event,
        ...(options?.v1DbPath ? { v1DbPath: options.v1DbPath } : {}),
      });
      if (gate.notifyTitle && gate.notifyBody && options?.onNotify) {
        options.onNotify(gate.notifyTitle, gate.notifyBody);
      }
      if (gate.decision === "deny" && gate.denyMessage) {
        return { deny: gate.denyMessage };
      }
      return undefined;
    }

    for (const rule of BLOCKED_TOOL_PATTERNS) {
      if (rule.re.test(cmdText)) {
        return { deny: rule.reason };
      }
    }
    return undefined;
  } catch {
    return undefined;
  }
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
  const notes: string[] = [];
  let rawWorkspaces: readonly OrcaWorkspaceInfo[] = [];
  let rawProjects: readonly OrcaProjectInfo[] = [];

  let wsTruncated = false;
  try {
    const wsRes = (await orca.host.call("workspace.list", {})) as {
      readonly workspaces?: readonly OrcaWorkspaceInfo[];
      readonly truncated?: boolean;
    } | null;
    rawWorkspaces = Array.isArray(wsRes?.workspaces) ? wsRes.workspaces : [];
    wsTruncated = Boolean(wsRes?.truncated);
  } catch (err) {
    notes.push(`workspace.list: ${err instanceof Error ? err.message : String(err)}`);
  }

  let projectListOk = false;
  let projectTruncated = false;
  try {
    const projRes = (await orca.host.call("project.list", {})) as {
      readonly projects?: readonly OrcaProjectInfo[];
      readonly truncated?: boolean;
    } | null;
    rawProjects = Array.isArray(projRes?.projects) ? projRes.projects : [];
    projectTruncated = Boolean(projRes?.truncated);
    projectListOk = true;
  } catch (err) {
    notes.push(`project.list: ${err instanceof Error ? err.message : String(err)}`);
  }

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

export function runLocalCli(args: readonly string[], cliBin?: string): CliTransportResult {
  const execOpts = {
    encoding: "utf8" as const,
    timeout: 15_000,
    stdio: ["ignore", "pipe", "pipe"] as ["ignore", "pipe", "pipe"],
  };
  try {
    let raw: string;
    if (cliBin) {
      raw = execFileSync(cliBin, [...args, "--json"], execOpts);
    } else {
      const bundled = resolveBundledCliEntry();
      raw = bundled
        ? execFileSync(process.execPath, [bundled, ...args, "--json"], execOpts)
        : execFileSync("owlgate", [...args, "--json"], execOpts);
    }
    const parsed = JSON.parse(raw) as unknown;
    const checked = validateCliOutput(parsed);
    if (!checked.ok) {
      return { ok: false, output: null, error: "CLI output failed schema validation." };
    }
    return { ok: checked.value.ok, output: checked.value };
  } catch (err) {
    return { ok: false, output: null, error: err instanceof Error ? err.message : String(err) };
  }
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

/** One long-lived `ssh target owlgate serve`: each request then costs one round trip instead of a connect and a Node start. */
export class SshServeChannel {
  private readonly child: ChildProcessWithoutNullStreams;
  // The server answers one request at a time, in order; only the oldest request's deadline is running.
  private readonly pending = new Map<string, { readonly resolve: (r: CliTransportResult) => void; readonly timeoutMs: number; timer: NodeJS.Timeout | null }>();
  private readonly ready: Promise<boolean>;
  private settleReady!: (ok: boolean) => void;
  private buf = "";
  private seq = 0;
  private idleTimer: NodeJS.Timeout | null = null;
  closed = false;

  constructor(
    readonly target: string,
    spawnFn: SpawnLike = (c, a) => spawn(c, [...a], { stdio: ["pipe", "pipe", "pipe"], env: sshEnv() }),
    isWindows = false,
  ) {
    this.ready = new Promise((r) => { this.settleReady = r; });
    this.child = spawnFn("ssh", ["-T", "-o", "BatchMode=yes", "-o", "ConnectTimeout=8", "-o", "ServerAliveInterval=15", "-o", "ServerAliveCountMax=3", this.target, sshServeCommand(isWindows)]);
    this.child.stdout.setEncoding("utf8");
    this.child.stdout.on("data", (chunk: string) => this.onData(chunk));
    this.child.stderr.resume();
    this.child.stdin.on("error", () => this.close());
    this.child.on("error", () => this.close());
    this.child.on("close", () => this.close());
    const connectTimer = setTimeout(() => this.close(), SERVE_CONNECT_TIMEOUT_MS);
    void this.ready.then(() => clearTimeout(connectTimer));
  }

  /** null: the channel never came up (no `serve` on the host, or no connection), so the caller should use per-call SSH. */
  async request(args: readonly string[], timeoutMs: number): Promise<CliTransportResult | null> {
    if (!(await this.ready) || this.closed) return null;
    this.touch();
    const id = String(++this.seq);
    return new Promise((resolve) => {
      this.pending.set(id, { resolve, timeoutMs, timer: null });
      this.startHeadTimer();
      this.child.stdin.write(`${JSON.stringify({ id, args })}\n`);
    });
  }

  /** Requests behind the oldest one have not started yet, so their deadlines start when they reach the front. */
  private startHeadTimer(): void {
    const head = this.pending.entries().next().value;
    if (!head || head[1].timer) return;
    const [id, entry] = head;
    // The server is stuck on this command and cannot reach the ones queued behind it: drop the channel.
    entry.timer = setTimeout(() => {
      this.pending.delete(id);
      entry.resolve({ ok: false, output: null, stale: true, error: `SSH serve timeout after ${entry.timeoutMs}ms` });
      this.close();
    }, entry.timeoutMs);
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.settleReady(false);
    if (this.idleTimer) clearTimeout(this.idleTimer);
    for (const { resolve, timer } of this.pending.values()) { if (timer) clearTimeout(timer); resolve({ ok: false, output: null, stale: true, error: `SSH connection to ${this.target} closed.` }); }
    this.pending.clear();
    try { this.child.kill(); } catch {}
  }

  private touch(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => this.close(), SERVE_IDLE_CLOSE_MS);
    this.idleTimer.unref?.();
  }

  private onData(chunk: string): void {
    this.buf += chunk;
    let nl: number;
    while ((nl = this.buf.indexOf("\n")) >= 0) {
      const line = this.buf.slice(0, nl).trim();
      this.buf = this.buf.slice(nl + 1);
      if (line) this.onLine(line);
    }
  }

  private onLine(line: string): void {
    let msg: { ready?: unknown; serve?: unknown; id?: unknown; output?: unknown; error?: unknown };
    try { msg = JSON.parse(line) as typeof msg; } catch { return; }
    if (msg.ready === true) { this.settleReady(true); return; }
    if (msg.serve === false) { this.close(); return; }
    const entry = typeof msg.id === "string" ? this.pending.get(msg.id) : undefined;
    if (!entry) return;
    this.pending.delete(msg.id as string);
    if (entry.timer) clearTimeout(entry.timer);
    this.startHeadTimer();
    if (typeof msg.error === "string") { entry.resolve({ ok: false, output: null, stale: true, error: msg.error }); return; }
    const checked = validateCliOutput(msg.output);
    entry.resolve(checked.ok ? { ok: checked.value.ok, output: checked.value } : { ok: false, output: null, stale: true, error: "Remote SSH JSON failed schema validation." });
  }
}

const sshChannels = new Map<string, SshServeChannel>();
// Hosts whose channel never came up use per-call SSH until this time (or until their CLI is reinstalled).
const sshServeRetryAt = new Map<string, number>();
const SERVE_RETRY_MS = 5 * 60_000;

/** After a CLI install on a paired server: look the SSH alias up again and retry its channel now. */
export function resetPairedEnvChannel(envName: string): void {
  const alias = forgetSshAliasForPairedEnv(envName);
  if (alias) resetDirectSshChannel(alias);
}

export function resetDirectSshChannel(sshTarget: string): void {
  sshChannels.get(sshTarget)?.close();
  sshChannels.delete(sshTarget);
  sshServeRetryAt.delete(sshTarget);
}

/** null: no `serve` channel to this target right now; the caller picks a slower path. */
async function trySshServe(sshTarget: string, args: readonly string[], requestId: string | undefined, opts: RemoteCliOptions, isWindows = false): Promise<CliTransportResult | null> {
  if (!isValidSshTarget(sshTarget) || Date.now() < (sshServeRetryAt.get(sshTarget) ?? 0)) return null;
  let channel = sshChannels.get(sshTarget);
  if (!channel || channel.closed) sshChannels.set(sshTarget, (channel = new SshServeChannel(sshTarget, undefined, isWindows)));
  const res = await channel.request([...args, ...(requestId ? ["--request-id", requestId] : [])], opts.timeoutMs ?? 20_000);
  if (res) return res;
  if (sshChannels.get(sshTarget) === channel) sshChannels.delete(sshTarget);
  sshServeRetryAt.set(sshTarget, Date.now() + SERVE_RETRY_MS);
  return null;
}

export async function runDirectSshCliAsync(sshTarget: string, args: readonly string[], requestId?: string, opts: RemoteCliOptions = {}): Promise<CliTransportResult> {
  return (await trySshServe(sshTarget, args, requestId, opts)) ?? runSshOnce(sshTarget, args, requestId);
}

async function runSshOnce(sshTarget: string, args: readonly string[], requestId?: string): Promise<CliTransportResult> {
  if (!isValidSshTarget(sshTarget)) return { ok: false, output: null, stale: true, error: `Invalid SSH target: "${sshTarget}"` };
  try {
    const { stdout } = await execFileAsync("ssh", ["-n", "-o", "BatchMode=yes", "-o", "ConnectTimeout=8", sshTarget, formatRemoteCliCommand(args, requestId)], { encoding: "utf8", timeout: 20_000, env: sshEnv() });
    const checked = validateCliOutput(JSON.parse(decodeFrame(stdout).payload) as unknown);
    if (!checked.ok) return { ok: false, output: null, stale: true, error: "Remote SSH JSON failed schema validation." };
    return { ok: checked.value.ok, output: checked.value };
  } catch (err) {
    const missing = isSshCliMissingError(err);
    return { ok: false, output: null, stale: true, ...(missing ? { cliMissing: true } : {}), error: missing ? `主机 ${sshTarget} 尚未安装 owlgate CLI。` : (err instanceof Error ? err.message : String(err)) };
  }
}

export function runDirectSshCli(
  sshTarget: string,
  args: readonly string[],
  requestId?: string,
): CliTransportResult {
  if (!isValidSshTarget(sshTarget)) {
    return { ok: false, output: null, stale: true, error: `Invalid SSH target: "${sshTarget}"` };
  }
  const cmd = formatRemoteCliCommand(args, requestId);
  try {
    const raw = execFileSync(
      "ssh",
      ["-o", "BatchMode=yes", "-o", "ConnectTimeout=8", sshTarget, cmd],
      { encoding: "utf8", timeout: 20_000, stdio: ["ignore", "pipe", "pipe"], env: sshEnv() },
    );
    const decoded = decodeFrame(raw);
    const parsed = JSON.parse(decoded.payload) as unknown;
    const checked = validateCliOutput(parsed);
    if (!checked.ok) {
      return { ok: false, output: null, stale: true, error: "Remote SSH JSON failed schema validation." };
    }
    return { ok: checked.value.ok, output: checked.value };
  } catch (err) {
    return {
      ok: false,
      output: null,
      stale: true,
      error: err instanceof Error ? err.message : String(err),
    };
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
  return hostId === "local" ? "本机 CLI" : (connectionByHost.get(hostId) ?? null);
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
    const fast = alias ? await trySshServe(alias, args, requestId, opts, pairedEnvSshIsWindows(envName)) : null;
    if (fast) { note(`SSH 长连接 · ${alias}（按配对地址自动匹配）`); return fast; }
    const res = await runCliOnPairedEnv(envName, args, requestId, opts);
    note(`Orca 配对终端 · ${alias ? `SSH ${alias} 暂不可用，5 分钟后重试` : pairedEnvSshNote(envName)}`);
    return res;
  }
  if (hostId.startsWith(DIRECT_SSH_PREFIX)) {
    const target = hostId.slice(DIRECT_SSH_PREFIX.length);
    const fast = await trySshServe(target, args, requestId, opts);
    if (fast) { note(`SSH 长连接 · ${target}`); return fast; }
    const res = await runSshOnce(target, args, requestId);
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
