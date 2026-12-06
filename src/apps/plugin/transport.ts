import { execFileSync } from "node:child_process";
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
  DEFAULT_RELEASE_TAG,
  execFileAsync,
  INSTALL_ERR,
  INSTALL_OK,
  isValidReleaseTag,
  PAIRED_ENV_PREFIX,
  resolveBundledCliEntry,
  runCliOnPairedEnv,
} from "./orca-env.js";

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
  try {
    const projRes = (await orca.host.call("project.list", {})) as {
      readonly projects?: readonly OrcaProjectInfo[];
    } | null;
    rawProjects = Array.isArray(projRes?.projects) ? projRes.projects : [];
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
  return { workspaces, hostIds, labelByHost, diagnostic: diagParts.join(" · "), ...(notes.length > 0 || wsTruncated ? { failed: true } : {}) };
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

export function isSshCliMissingError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as { code?: unknown; stderr?: unknown; message?: unknown };
  if (e.code === 127 || e.code === "127") return true;
  const stderr = typeof e.stderr === "string" ? e.stderr : Buffer.isBuffer(e.stderr) ? e.stderr.toString("utf8") : "";
  return /\bowlgate\b.*(?:not found|not recognized)|command not found/i.test(`${stderr}\n${typeof e.message === "string" ? e.message : ""}`);
}

export async function runDirectSshCliAsync(sshTarget: string, args: readonly string[], requestId?: string): Promise<CliTransportResult> {
  if (!isValidSshTarget(sshTarget)) return { ok: false, output: null, stale: true, error: `Invalid SSH target: "${sshTarget}"` };
  try {
    const { stdout } = await execFileAsync("ssh", ["-n", "-o", "BatchMode=yes", "-o", "ConnectTimeout=8", sshTarget, formatRemoteCliCommand(args, requestId)], { encoding: "utf8", timeout: 20_000 });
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
      { encoding: "utf8", timeout: 20_000, stdio: ["ignore", "pipe", "pipe"] },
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
    const { stdout } = await execFileAsync("ssh", ["-n", "-o", "BatchMode=yes", "-o", "ConnectTimeout=8", sshTarget, buildCliInstallCommand(false, versionTag)], { encoding: "utf8", timeout: 60_000 });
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

export async function runRemoteCliViaOrca(
  orca: OrcaWorkerApi,
  hostId: string,
  args: readonly string[],
  requestId?: string,
  opts: RemoteCliOptions = {},
): Promise<CliTransportResult> {
  if (hostId.startsWith(PAIRED_ENV_PREFIX)) {
    return runCliOnPairedEnv(hostId.slice(PAIRED_ENV_PREFIX.length), args, requestId, opts);
  }
  if (hostId.startsWith(DIRECT_SSH_PREFIX)) {
    return runDirectSshCliAsync(hostId.slice(DIRECT_SSH_PREFIX.length), args, requestId);
  }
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
    try {
      await orca.host.call("terminal.close", { terminalId });
    } catch {
    }
  }
}
