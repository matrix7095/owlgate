import { execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { lookup } from "node:dns/promises";
import { homedir, tmpdir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { decodeFrame } from "../../adapters/frame/codec.js";
import { resolveOrcaCliBin } from "../../adapters/orca-cli/index.js";
import { inferModelFamily, isSupportedGateAgent } from "../../kernel/model-family.js";
import type { ModelOptionView } from "./protocol.js";
import { validateCliOutput, type CliOutput } from "../../contracts/index.js";
import type { CliTransportResult, RemoteCliOptions } from "./transport.js";

export { resolveOrcaCliBin };

export const PAIRED_ENV_PREFIX = "env:";
export const DEFAULT_RELEASE_TAG = "v0.5.0";
export const PLUGIN_VERSION = DEFAULT_RELEASE_TAG.replace(/^v/, "");

const RELEASE_TAG_RE = /^v\d+\.\d+\.\d+(?:-[0-9A-Za-z]+(?:\.[0-9A-Za-z]+)*)?$/;
const VERSION_RE = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z]+(?:\.[0-9A-Za-z]+)*))?$/;

export function isValidReleaseTag(tag: string): boolean {
  return RELEASE_TAG_RE.test(tag.trim());
}

export function normalizeVersion(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!VERSION_RE.test(trimmed)) return null;
  return trimmed.startsWith("v") ? trimmed.slice(1) : trimmed;
}

export function compareSemver(a: string, b: string): number {
  const ma = VERSION_RE.exec(a.trim()), mb = VERSION_RE.exec(b.trim());
  if (!ma || !mb) return a.localeCompare(b);
  for (let i = 1; i <= 3; i += 1) {
    const diff = Number.parseInt(ma[i]!, 10) - Number.parseInt(mb[i]!, 10);
    if (diff !== 0) return diff;
  }
  const pa = ma[4], pb = mb[4];
  if (!pa && !pb) return 0;
  if (!pa) return 1;
  if (!pb) return -1;
  const partsA = pa.split("."), partsB = pb.split(".");
  for (let i = 0; i < Math.max(partsA.length, partsB.length); i += 1) {
    const xa = partsA[i], xb = partsB[i];
    if (xa === undefined) return -1;
    if (xb === undefined) return 1;
    const na = /^\d+$/.test(xa) ? Number.parseInt(xa, 10) : null;
    const nb = /^\d+$/.test(xb) ? Number.parseInt(xb, 10) : null;
    if (na !== null && nb !== null) { if (na !== nb) return na - nb; }
    else if (na !== null) return -1;
    else if (nb !== null) return 1;
    else { const cmp = xa.localeCompare(xb); if (cmp !== 0) return cmp; }
  }
  return 0;
}

function parseNextLinkHeader(linkHeader: string | null): string | null {
  if (!linkHeader) return null;
  for (const part of linkHeader.split(",")) {
    const m = /<([^>]+)>\s*;\s*rel=["']?next["']?/i.exec(part);
    if (m?.[1]?.startsWith("https://api.github.com/")) return m[1];
  }
  return null;
}

function extractGitHubTagName(row: unknown): string {
  if (!row || typeof row !== "object") return "";
  const { name, ref } = row as { name?: unknown; ref?: unknown };
  if (typeof name === "string") return name.trim();
  return typeof ref === "string" ? ref.replace(/^refs\/tags\//, "").trim() : "";
}

export async function fetchLatestReleaseTag(fetcher: typeof fetch = fetch): Promise<{ readonly ok: boolean; readonly tag?: string; readonly error?: string }> {
  const headers = { Accept: "application/vnd.github+json", "User-Agent": "owlgate" };
  try {
    const validTags: string[] = [];
    let nextUrl: string | null = "https://api.github.com/repos/matrix7095/owlgate/git/matching-refs/tags/v";
    let fellBackToTags = false;
    const deadline = Date.now() + 8_000;
    for (let page = 0; page < 10 && nextUrl; page += 1) {
      const res = await fetcher(nextUrl, { headers, signal: AbortSignal.timeout(Math.min(5_000, Math.max(1_000, deadline - Date.now()))) });
      if (res.status === 404 && !fellBackToTags) { fellBackToTags = true; nextUrl = "https://api.github.com/repos/matrix7095/owlgate/tags?per_page=100"; continue; }
      if (!res.ok) return { ok: false, error: `GitHub HTTP ${res.status}` };
      const rows = (await res.json()) as unknown;
      if (!Array.isArray(rows)) return { ok: false, error: "GitHub 返回格式无效" };
      for (const row of rows) { const name = extractGitHubTagName(row); if (isValidReleaseTag(name)) validTags.push(name); }
      nextUrl = parseNextLinkHeader(res.headers?.get?.("link") ?? null);
      if (Date.now() >= deadline) break;
    }
    if (nextUrl) return { ok: false, error: "版本标签分页未读完，请稍后重试" };
    if (validTags.length === 0) return { ok: false, error: "未找到可用版本标签" };
    validTags.sort((x, y) => compareSemver(y, x));
    return { ok: true, tag: validTags[0]! };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export interface OrcaCliHostEntry {
  readonly hostId: string;
  readonly label: string;
  readonly kind: "local" | "environment" | "ssh";
  readonly envName?: string;
  readonly envId?: string;
  readonly platform?: string;
}

export interface PairedEnvironmentMeta {
  readonly id: string;
  readonly name: string;
  readonly runtimeId: string;
}

export function resolvePluginRoot(): string {
  return dirname(dirname(dirname(dirname(fileURLToPath(import.meta.url)))));
}

export function resolveBundledCliEntry(pluginRoot = resolvePluginRoot()): string | null {
  const entry = join(pluginRoot, "bin", "owlgate.mjs");
  if (existsSync(entry) && (existsSync(join(pluginRoot, "dist", "owlgate.mjs")) || existsSync(join(pluginRoot, "bin", "owlgate.bundle.mjs")))) {
    return entry;
  }
  return null;
}

export function ensureLocalCliAutoInstalled(
  pluginRoot = resolvePluginRoot(),
  homeDir = homedir(),
  platform: NodeJS.Platform = process.platform,
  nodeExec = process.execPath,
): { readonly installedPath: string | null; readonly created: boolean; readonly error?: string } {
  const entry = resolveBundledCliEntry(pluginRoot);
  if (!entry) return { installedPath: null, created: false, error: "Bundled CLI entry not found." };

  try {
    if (platform === "win32") {
      const binDir = join(process.env["LOCALAPPDATA"] ?? join(homeDir, "AppData", "Local"), "owlgate");
      mkdirSync(binDir, { recursive: true });
      const shimPath = join(binDir, "owlgate.cmd");
      const desired = `@echo off\r\nsetlocal\r\nset "ELECTRON_RUN_AS_NODE=1"\r\n"${nodeExec}" "${entry}" %*\r\n`;
      if (existsSync(shimPath) && readFileSync(shimPath, "utf8") === desired) {
        return { installedPath: shimPath, created: false };
      }
      writeFileSync(shimPath, desired, "utf8");
      return { installedPath: shimPath, created: true };
    }

    const binDir = join(homeDir, ".local", "bin");
    mkdirSync(binDir, { recursive: true });
    const shimPath = join(binDir, "owlgate");
    if (existsSync(shimPath) && !readFileSync(shimPath, "utf8").includes("# owlgate-plugin-shim")) {
      return { installedPath: shimPath, created: false };
    }
    const q = (s: string) => `'${s.replace(/'/g, "'\\''")}'`;
    const desired = `#!/bin/sh\n# owlgate-plugin-shim\nELECTRON_RUN_AS_NODE=1 exec ${q(nodeExec)} ${q(entry)} "$@"\n`;
    if (existsSync(shimPath) && readFileSync(shimPath, "utf8") === desired) {
      return { installedPath: shimPath, created: false };
    }
    writeFileSync(shimPath, desired, { encoding: "utf8", mode: 0o755 });
    chmodSync(shimPath, 0o755);
    return { installedPath: shimPath, created: true };
  } catch (err) {
    return { installedPath: null, created: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export function parseOrcaHostListJson(rawJson: string): readonly OrcaCliHostEntry[] {
  const parsed = JSON.parse(rawJson) as {
    readonly result?: {
      readonly hosts?: ReadonlyArray<{
        readonly kind?: string;
        readonly name?: string;
        readonly id?: string;
        readonly machineName?: string;
        readonly platform?: string;
      }>;
    };
  };
  const out: OrcaCliHostEntry[] = [];
  for (const row of parsed?.result?.hosts ?? []) {
    if (row.kind === "local") {
      out.push({
        hostId: "local",
        label: row.machineName ? `本地 (${row.machineName})` : "本地",
        kind: "local",
        ...(row.platform ? { platform: row.platform } : {}),
      });
    } else if (row.kind === "environment" && row.name) {
      out.push({
        hostId: `${PAIRED_ENV_PREFIX}${row.name}`,
        label: row.name,
        kind: "environment",
        envName: row.name,
        ...(row.id ? { envId: row.id } : {}),
        ...(row.platform ? { platform: row.platform } : {}),
      });
    } else if (row.kind === "ssh" && row.id) {
      out.push({
        hostId: row.id.startsWith("ssh:") ? row.id : `ssh:${row.id}`,
        label: row.name ?? row.id,
        kind: "ssh",
        ...(row.platform ? { platform: row.platform } : {}),
      });
    }
  }
  return out;
}

const CLI_HOSTS_CACHE_TTL_MS = 2 * 60_000;
type CliHostsRes = { readonly hosts: readonly OrcaCliHostEntry[]; readonly error?: string };
let discoveryCacheEpoch = 0;
let cliHostsCache: { readonly atMs: number; readonly stamp: string | null; readonly epoch: number; readonly result: CliHostsRes } | null = null;
let cliHostsInFlight: { readonly stamp: string | null; readonly epoch: number; readonly promise: Promise<CliHostsRes> } | null = null;
export const clearOrcaCliHostsCache = (): void => {
  discoveryCacheEpoch += 1;
  cliHostsCache = null;
  cliHostsInFlight = null;
  pairedEnvsCache = null;
  pairedEnvsInFlight = null;
  envWorktreeCache.clear();
  envWorktreeInFlight.clear();
};

export async function discoverOrcaCliHostsAsync(orcaBin = resolveOrcaCliBin(), opts: { readonly force?: boolean } = {}): Promise<CliHostsRes> {
  if (opts.force) discoveryCacheEpoch += 1;
  const stamp = environmentsFileStamp();
  const epoch = discoveryCacheEpoch;
  const stampMatches = cliHostsCache !== null && cliHostsCache.epoch === epoch && (stamp === null ? cliHostsCache.stamp === null : cliHostsCache.stamp === stamp);
  if (!opts.force && cliHostsCache && stampMatches && Date.now() - cliHostsCache.atMs < CLI_HOSTS_CACHE_TTL_MS) return cliHostsCache.result;
  if (!opts.force && cliHostsInFlight && cliHostsInFlight.epoch === epoch && stamp !== null && cliHostsInFlight.stamp === stamp) {
    return cliHostsInFlight.promise;
  }
  const run = (async () => {
    try {
      const { stdout } = await execFileAsync(orcaBin, ["host", "list", "--json"], { encoding: "utf8", timeout: 6_000 });
      const result = { hosts: parseOrcaHostListJson(stdout) };
      if (discoveryCacheEpoch === epoch && environmentsFileStamp() === stamp) {
        cliHostsCache = { atMs: Date.now(), stamp, epoch, result };
      }
      return result;
    } catch (err) {
      const error = extractExecErrorDetail(err);
      if (cliHostsCache && cliHostsCache.epoch === epoch && stamp !== null && cliHostsCache.stamp === stamp && cliHostsCache.result.hosts.length > 0) {
        return { hosts: cliHostsCache.result.hosts, error };
      }
      if (discoveryCacheEpoch === epoch) cliHostsCache = null;
      return { hosts: [] as readonly OrcaCliHostEntry[], error };
    }
  })().finally(() => { if (cliHostsInFlight?.promise === run) cliHostsInFlight = null; });
  cliHostsInFlight = { stamp, epoch, promise: run };
  return run;
}

export interface PersistedEnvWorktree {
  readonly selector: string;
  readonly isWindows: boolean;
  readonly repos: readonly { readonly path: string; readonly name: string }[];
  readonly stamp?: string | null;
  readonly identity?: string;
}

export interface PersistedSshAlias {
  readonly alias: string | null;
  readonly isWindows: boolean;
  readonly atMs: number;
  readonly targetHash: string;
}

export interface EnvCacheListeners {
  readonly onEnvWorktree?: (envName: string, info: PersistedEnvWorktree) => void;
  readonly onSshAlias?: (envName: string, entry: PersistedSshAlias) => void;
}

const envWorktreeCache = new Map<string, PersistedEnvWorktree>();
const envWorktreeInFlight = new Map<string, Promise<PersistedEnvWorktree | null>>();
let envCacheListeners: EnvCacheListeners = {};

export function setEnvCacheListeners(listeners: EnvCacheListeners): void {
  envCacheListeners = listeners;
}

export function seedEnvWorktreeCache(envName: string, info: PersistedEnvWorktree): void {
  if (!envName || !info || typeof info !== "object" || !Array.isArray(info.repos)) return;
  const sanitized: PersistedEnvWorktree = {
    selector: typeof info.selector === "string" ? info.selector : "",
    isWindows: Boolean(info.isWindows),
    repos: info.repos
      .filter((r): r is { path: string; name: string } => Boolean(r) && typeof r.path === "string" && typeof r.name === "string")
      .map((r) => ({ path: r.path, name: r.name })),
    stamp: environmentsFileStamp(),
    ...(typeof info.identity === "string" && info.identity ? { identity: info.identity } : {}),
  };
  envWorktreeCache.set(envName, sanitized);
}

export function getCachedEnvWorktree(envName: string): PersistedEnvWorktree | null {
  return envWorktreeCache.get(envName) ?? null;
}

export function clearEnvWorktreeCache(envName?: string): void {
  if (envName) envWorktreeCache.delete(envName);
  else envWorktreeCache.clear();
}

export function extractExecErrorDetail(err: unknown): string {
  if (!err || typeof err !== "object") return String(err);
  const e = err as { message?: string; stderr?: string | Buffer; stdout?: string | Buffer };
  const s = (v?: string | Buffer) => (typeof v === "string" ? v.trim() : Buffer.isBuffer(v) ? v.toString("utf8").trim() : "");
  const out = s(e.stdout);
  if (out.startsWith("{")) {
    try {
      const p = JSON.parse(out) as { error?: string | { message?: string; code?: string } };
      if (typeof p.error === "string" && p.error) return p.error;
      if (p.error && typeof p.error === "object" && typeof p.error.message === "string") return p.error.code ? `${p.error.message} (${p.error.code})` : p.error.message;
    } catch {}
  }
  const first = s(e.stderr).split(/\r?\n/).find((l) => l.trim().length > 0);
  if (first) return first.trim();
  return (typeof e.message === "string" ? e.message.split("\n")[0]?.trim() : "") || String(err);
}

export function execFileAsync(
  file: string,
  args: readonly string[],
  opts: { readonly encoding: "utf8"; readonly timeout: number; readonly maxBuffer?: number; readonly env?: NodeJS.ProcessEnv },
): Promise<{ readonly stdout: string; readonly stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = execFile(file, [...args], { maxBuffer: 16 * 1024 * 1024, ...opts }, (err, stdout, stderr) => {
      if (err) {
        const enriched = err as Error & { stdout?: string; stderr?: string };
        if (enriched.stdout === undefined && stdout) enriched.stdout = String(stdout);
        if (enriched.stderr === undefined && stderr) enriched.stderr = String(stderr);
        reject(enriched);
      } else {
        resolve({ stdout: String(stdout), stderr: String(stderr) });
      }
    });
    child.stdin?.end();
  });
}

async function runOrcaJsonAsync(orcaBin: string, args: readonly string[], timeoutMs: number): Promise<Record<string, unknown>> {
  const { stdout } = await execFileAsync(orcaBin, [...args, "--json"], { encoding: "utf8", timeout: timeoutMs });
  return JSON.parse(stdout) as Record<string, unknown>;
}

/** Orca's plugin worker on Windows has no PROGRAMDATA, and Windows OpenSSH then exits 255 without a word. */
export function sshEnv(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): NodeJS.ProcessEnv {
  if (platform !== "win32" || env["PROGRAMDATA"] || env["ProgramData"]) return env;
  return { ...env, PROGRAMDATA: `${env["SystemDrive"] ?? env["SYSTEMDRIVE"] ?? "C:"}\\ProgramData` };
}

/** ControlMaster multiplexing args for one-shot SSH commands; omitted on Windows or if the socket dir cannot be verified private. */
export function sshMuxArgs(platform: NodeJS.Platform = process.platform, routeKey?: string | null): readonly string[] {
  if (platform === "win32" || routeKey === null) return [];
  const dir = join(tmpdir(), "owlgate-ssh");
  try {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const st = lstatSync(dir);
    if (st.isSymbolicLink() || !st.isDirectory()) return [];
    if (typeof process.getuid === "function" && st.uid !== process.getuid()) return [];
    chmodSync(dir, 0o700);
    const verified = lstatSync(dir);
    if (verified.isSymbolicLink() || !verified.isDirectory()) return [];
    if (process.platform !== "win32" && (verified.mode & 0o077) !== 0) return [];
  } catch {
    return [];
  }
  const routePrefix = routeKey ? `${createHash("sha256").update(routeKey).digest("hex").slice(0, 12)}-` : "";
  return [
    "-o", "ControlMaster=auto",
    "-o", "ControlPersist=10m",
    "-o", `ControlPath=${join(dir, `${routePrefix}%C`)}`,
  ];
}

/** Programs that put stdin on the system clipboard, in the order to try them. */
export function clipboardCommands(platform: NodeJS.Platform = process.platform): ReadonlyArray<readonly [string, readonly string[]]> {
  if (platform === "win32") {
    // clip.exe reads stdin in the console code page and garbles UTF-8; PowerShell can be told to read UTF-8.
    return [["powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", "[Console]::InputEncoding=[Text.Encoding]::UTF8; Set-Clipboard -Value ([Console]::In.ReadToEnd())"]]];
  }
  if (platform === "darwin") return [["pbcopy", []]];
  return [["wl-copy", []], ["xclip", ["-selection", "clipboard"]], ["xsel", ["--clipboard", "--input"]]];
}

/** Puts `text` on the clipboard of the machine the worker runs on; the panel API has no clipboard. */
export async function copyToSystemClipboard(text: string, platform: NodeJS.Platform = process.platform): Promise<boolean> {
  for (const [cmd, args] of clipboardCommands(platform)) {
    const ok = await new Promise<boolean>((resolve) => {
      const child = spawn(cmd, [...args], { stdio: ["pipe", "ignore", "ignore"], windowsHide: true });
      const timer = setTimeout(() => { child.kill(); resolve(false); }, 5_000);
      child.on("error", () => { clearTimeout(timer); resolve(false); });
      child.on("close", (code) => { clearTimeout(timer); resolve(code === 0); });
      child.stdin.on("error", () => {});
      child.stdin.end(text, "utf8");
    });
    if (ok) return true;
  }
  return false;
}

const SSH_ALIAS_RE = /^[A-Za-z0-9_][A-Za-z0-9._@-]*$/;
const MAX_SSH_INCLUDE_DEPTH = 4;
const MAX_SSH_INCLUDE_FILES = 32;
const MAX_FALLBACK_SSH_PROBES = 8;

/** Concrete `Host` aliases of an ssh config; patterns (`*`, `?`, `!`) name no single host. */
export function parseSshConfigAliases(text: string): string[] {
  const out = new Set<string>();
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*Host(?:\s+|\s*=\s*)(.+)$/i.exec(line.replace(/#.*/, ""));
    for (const alias of m ? m[1]!.trim().split(/\s+/) : []) if (SSH_ALIAS_RE.test(alias)) out.add(alias);
  }
  return [...out];
}

/** `Include` patterns declared in an ssh config file. */
export function parseSshConfigIncludes(text: string): string[] {
  const out: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*Include(?:\s+|\s*=\s*)(.+)$/i.exec(line.replace(/#.*/, ""));
    if (!m) continue;
    const raw = m[1]!.trim();
    const parts = raw.match(/"[^"]+"|\S+/g) ?? [];
    for (const part of parts) {
      const cleaned = part.replace(/^"|"$/g, "").trim();
      if (cleaned) out.push(cleaned);
    }
  }
  return out;
}

function expandSshIncludePattern(pattern: string, sshDir: string, homeDir: string): string[] {
  const expanded = pattern.startsWith("~/") || pattern.startsWith("~\\")
    ? join(homeDir, pattern.slice(2))
    : isAbsolute(pattern)
      ? pattern
      : resolve(sshDir, pattern);
  if (!/[*?]/.test(expanded)) return existsSync(expanded) ? [expanded] : [];
  const dir = dirname(expanded);
  const base = expanded.slice(dir.length).replace(/^[\\/]+/, "");
  if (/[*?]/.test(dir) || !existsSync(dir)) return [];
  const re = new RegExp(`^${base.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".")}$`);
  try {
    return readdirSync(dir)
      .filter((name) => re.test(name))
      .sort()
      .map((name) => join(dir, name));
  } catch {
    return [];
  }
}

/** Reads concrete `Host` aliases from `~/.ssh/config` and any `Include`d files. */
export function readSshConfigAliasesFromFile(configPath: string, sshDir = dirname(configPath), homeDir = homedir()): string[] {
  const out = new Set<string>();
  const visited = new Set<string>();
  const walk = (filePath: string, depth: number): void => {
    if (depth > MAX_SSH_INCLUDE_DEPTH || visited.size >= MAX_SSH_INCLUDE_FILES) return;
    let key = filePath;
    try { key = realpathSync(filePath); } catch {}
    if (visited.has(key)) return;
    visited.add(key);
    let text: string;
    try { text = readFileSync(filePath, "utf8"); } catch { return; }
    for (const alias of parseSshConfigAliases(text)) out.add(alias);
    for (const pattern of parseSshConfigIncludes(text)) {
      for (const target of expandSshIncludePattern(pattern, sshDir, homeDir)) walk(target, depth + 1);
    }
  };
  walk(configPath, 0);
  return [...out];
}

function isLoopbackHost(host: string): boolean {
  return !host || host === "localhost" || host === "::1" || host.startsWith("127.");
}

/** Addresses and runtime id of a paired environment's endpoints (preferred first); null when loopback-only, unknown or without a runtime id. */
export function pairedEnvTarget(envs: unknown, envName: string): { readonly host: string; readonly hosts: readonly string[]; readonly runtimeId: string } | null {
  const list = Array.isArray(envs) ? (envs as Array<Record<string, unknown>>) : [];
  const env = list.find((e) => e["name"] === envName || e["id"] === envName);
  const runtimeId = typeof env?.["runtimeId"] === "string" ? env["runtimeId"] : "";
  if (!runtimeId) return null;
  const endpoints = Array.isArray(env?.["endpoints"]) ? (env["endpoints"] as Array<Record<string, unknown>>) : [];
  const preferredId = env?.["preferredEndpointId"];
  const ordered = [
    ...endpoints.filter((e) => e["id"] === preferredId),
    ...endpoints.filter((e) => e["id"] !== preferredId),
  ];
  const hosts: string[] = [];
  for (const ep of ordered) {
    try {
      const h = new URL(String(ep?.["endpoint"] ?? "")).hostname.replace(/^\[|\]$/g, "").toLowerCase();
      if (!isLoopbackHost(h) && !hosts.includes(h)) hosts.push(h);
    } catch {}
  }
  return hosts.length > 0 ? { host: hosts[0]!, hosts, runtimeId } : null;
}

function normalizeHostToken(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]/g, "");
}

/**
 * The first alias whose account runs that same Orca runtime (verified by `runtimeId`).
 * Checks address-matching aliases first, then aliases matching `envName`, then up to `maxFallbackProbes` remaining aliases
 * so multi-homed / Tailscale / DDNS / ProxyJump / relay pairings still resolve without trusting address alone.
 */
export async function pickSshAliasForPairedEnv(
  target: { readonly host: string; readonly hosts?: readonly string[]; readonly runtimeId: string; readonly envName?: string },
  aliases: readonly string[],
  resolveHostName: (alias: string) => Promise<string | null>,
  readRuntimeId: (alias: string) => Promise<string | null>,
  sameHost: (hostName: string, host: string) => Promise<boolean> = async (a, b) => a.toLowerCase() === b,
  opts: { readonly maxFallbackProbes?: number; readonly onAttempt?: (alias: string, detail: string) => void } = {},
): Promise<string | null> {
  const targetHosts = target.hosts && target.hosts.length > 0 ? target.hosts : [target.host];
  const names = await Promise.all(aliases.map((a) => resolveHostName(a).catch(() => null)));
  const matches = await Promise.all(
    names.map(async (n) => {
      if (!n) return false;
      for (const th of targetHosts) {
        if (await sameHost(n, th).catch(() => false)) return true;
      }
      return false;
    }),
  );

  const probe = async (alias: string): Promise<boolean> => {
    try {
      const id = await readRuntimeId(alias);
      if (id === target.runtimeId) return true;
      opts.onAttempt?.(alias, id ? `rt=${id.slice(0, 8)}!=${target.runtimeId.slice(0, 8)}` : "no-orca");
      return false;
    } catch (err) {
      const msg = extractExecErrorDetail(err).slice(0, 60);
      opts.onAttempt?.(alias, msg || "ssh-err");
      return false;
    }
  };

  const probed = new Set<string>();
  const tier1 = aliases.filter((_, i) => matches[i]);
  for (const alias of tier1) {
    probed.add(alias);
    if (await probe(alias)) return alias;
  }

  const normEnv = target.envName ? normalizeHostToken(target.envName) : "";
  const tier2 = normEnv
    ? aliases.filter((a) => !probed.has(a) && normalizeHostToken(a) === normEnv)
    : [];
  for (const alias of tier2) {
    probed.add(alias);
    if (await probe(alias)) return alias;
  }

  const maxFallback = opts.maxFallbackProbes ?? MAX_FALLBACK_SSH_PROBES;
  const tier3 = aliases.filter((a) => !probed.has(a)).slice(0, Math.max(0, maxFallback));
  if (tier3.length > 0) {
    const results = await Promise.all(tier3.map(async (alias) => ((await probe(alias)) ? alias : null)));
    const winner = results.find((a): a is string => a !== null);
    if (winner) return winner;
  }
  return null;
}

async function sshConfigHostName(alias: string): Promise<string | null> {
  // `ssh -G` only prints the resolved config; it does not connect.
  const { stdout } = await execFileAsync("ssh", ["-G", alias], { encoding: "utf8", timeout: 5_000, env: sshEnv() });
  return /^hostname\s+(\S+)/m.exec(stdout)?.[1] ?? null;
}

export function parseSshGDestinationSpec(stdout: string): string {
  const hostName = /^hostname\s+(\S+)/mi.exec(stdout)?.[1] ?? "";
  const user = /^user\s+(\S+)/mi.exec(stdout)?.[1] ?? "";
  const port = /^port\s+(\S+)/mi.exec(stdout)?.[1] ?? "";
  const proxyJump = /^proxyjump\s+(.+)$/mi.exec(stdout)?.[1]?.trim() ?? "";
  const proxyCommand = /^proxycommand\s+(.+)$/mi.exec(stdout)?.[1]?.trim() ?? "";
  return `${hostName}\0${user}\0${port}\0${proxyJump}\0${proxyCommand}`;
}

export async function sshConfigDestinationSpec(alias: string): Promise<string | null> {
  try {
    const { stdout } = await execFileAsync("ssh", ["-G", alias], { encoding: "utf8", timeout: 5_000, env: sshEnv() });
    return parseSshGDestinationSpec(stdout);
  } catch {
    return null;
  }
}

async function resolveAddresses(name: string): Promise<string[]> {
  try {
    return (await lookup(name, { all: true })).map((a) => a.address);
  } catch {
    return [name.toLowerCase()];
  }
}

/** Same machine when the names match or resolve to a shared address (a DNS name in one place, its IP in the other). */
export async function sameHostAddress(hostName: string, host: string, resolve: (name: string) => Promise<string[]> = resolveAddresses): Promise<boolean> {
  if (hostName.toLowerCase() === host) return true;
  const [a, b] = await Promise.all([resolve(hostName), resolve(host)]);
  return a.some((x) => b.includes(x));
}

/**
 * SSH hosts this Orca knows, by the names `orca host list` shows; ssh resolves each through ~/.ssh/config or as a host name.
 * The list gives no address or account, so a name ssh cannot take (a label with spaces) is only counted as skipped.
 */
async function orcaSshHostNames(orcaBin: string): Promise<{ readonly names: string[]; readonly skipped: number }> {
  try {
    const listed = (await runOrcaJsonAsync(orcaBin, ["host", "list"], 10_000)) as { result?: { hosts?: Array<{ kind?: unknown; name?: unknown }> } };
    const ssh = (listed.result?.hosts ?? []).filter((h) => h.kind === "ssh" && typeof h.name === "string").map((h) => h.name as string);
    const names = ssh.filter((n) => SSH_ALIAS_RE.test(n));
    return { names, skipped: ssh.length - names.length };
  } catch {
    return { names: [], skipped: 0 };
  }
}

function readSshConfigAliases(): string[] {
  const sshDir = join(homedir(), ".ssh");
  return readSshConfigAliasesFromFile(join(sshDir, "config"), sshDir, homedir());
}

// Where Orca puts its CLI for the account that runs it; a non-interactive SSH shell has none of these on PATH.
const REMOTE_ORCA_STATUS = `PATH="$HOME/.config/orca/cli/bin:$HOME/Library/Application Support/orca/cli/bin:$HOME/.local/bin:$LOCALAPPDATA/Programs/orca/resources/bin:$PATH"; orca status --json </dev/null 2>/dev/null`;
const WINDOWS_REMOTE_ORCA_STATUS = `cmd /d /c "set PATH=%LOCALAPPDATA%\\Programs\\orca\\resources\\bin;%APPDATA%\\orca\\cli\\bin;%PATH%&& orca status --json <nul 2>nul"`;

function parseOrcaRuntimeIdJson(stdout: string): string | null {
  const trimmed = stdout.trim();
  const candidates: string[] = [];
  if (trimmed.startsWith("{")) candidates.push(trimmed);
  const first = trimmed.indexOf("{");
  const last = trimmed.lastIndexOf("}");
  if (first >= 0 && last > first) {
    const sliced = trimmed.slice(first, last + 1);
    if (sliced !== trimmed) candidates.push(sliced);
  }
  for (const raw of candidates) {
    try {
      const parsed = JSON.parse(raw) as { _meta?: { runtimeId?: unknown }; result?: { runtime?: { runtimeId?: unknown } } };
      const id = parsed.result?.runtime?.runtimeId ?? parsed._meta?.runtimeId;
      if (typeof id === "string" && id !== "local") return id;
    } catch {}
  }
  return null;
}

const sshAliasIsWindows = new Map<string, boolean>();

async function sshOrcaRuntimeId(alias: string): Promise<string | null> {
  const destSpec = await sshConfigDestinationSpec(alias);
  const sshArgs = ["-n", "-o", "BatchMode=yes", "-o", "ConnectTimeout=5", ...sshMuxArgs(process.platform, destSpec), alias];
  try {
    const { stdout } = await execFileAsync("ssh", [...sshArgs, REMOTE_ORCA_STATUS], { encoding: "utf8", timeout: 12_000, env: sshEnv() });
    const id = parseOrcaRuntimeIdJson(stdout);
    if (id) { sshAliasIsWindows.set(alias, false); return id; }
  } catch (err) {
    const code = (err as { code?: unknown; killed?: boolean })?.code;
    const killed = (err as { killed?: boolean })?.killed === true;
    // Exit 255 or timeout means SSH itself failed to connect/auth; retrying with a Windows shell command cannot help.
    if (code === 255 || code === "255" || killed) throw err;
  }
  const { stdout } = await execFileAsync("ssh", [...sshArgs, WINDOWS_REMOTE_ORCA_STATUS], { encoding: "utf8", timeout: 12_000, env: sshEnv() });
  const id = parseOrcaRuntimeIdJson(stdout);
  if (id) sshAliasIsWindows.set(alias, true);
  return id;
}

type PairedEnvTarget = { readonly host: string; readonly hosts: readonly string[]; readonly runtimeId: string };

/** Where Orca keeps its paired servers; it rewrites the file whenever a pairing changes. */
export function orcaEnvironmentsFile(platform: NodeJS.Platform = process.platform, env: NodeJS.ProcessEnv = process.env, home = homedir()): string {
  const customUserData = env["ORCA_USER_DATA_PATH"]?.trim();
  if (customUserData) return join(customUserData, "orca-environments.json");
  if (platform === "win32") return join(env["APPDATA"] ?? join(home, "AppData", "Roaming"), "orca", "orca-environments.json");
  if (platform === "darwin") return join(home, "Library", "Application Support", "orca", "orca-environments.json");
  return join(env["XDG_CONFIG_HOME"] ?? join(home, ".config"), "orca", "orca-environments.json");
}

function environmentsFileStamp(): string | null {
  try {
    const st = statSync(orcaEnvironmentsFile());
    return `${st.mtimeMs}:${st.size}`;
  } catch {
    return null;
  }
}

// The pairing is re-read whenever Orca's environments file changes, so a re-paired name never reaches its old server.
// Without the file, every lookup re-reads it.
const envTargetCache = new Map<string, { readonly stamp: string | null; readonly target: PairedEnvTarget | null }>();
const envTargetInFlight = new Map<string, Promise<PairedEnvTarget | null>>();
let pairedEnvsCache: { readonly stamp: string | null; readonly epoch: number; readonly envs: readonly PairedEnvironmentMeta[] } | null = null;
let pairedEnvsInFlight: { readonly stamp: string | null; readonly epoch: number; readonly promise: Promise<readonly PairedEnvironmentMeta[]> } | null = null;

export function parsePairedEnvironments(envs: unknown): readonly PairedEnvironmentMeta[] {
  const list = Array.isArray(envs) ? (envs as Array<Record<string, unknown>>) : [];
  const out: PairedEnvironmentMeta[] = [];
  for (const e of list) {
    const name = typeof e?.["name"] === "string" ? e["name"].trim() : "";
    const id = typeof e?.["id"] === "string" ? e["id"].trim() : "";
    const runtimeId = typeof e?.["runtimeId"] === "string" ? e["runtimeId"].trim() : "";
    if (!name && !id) continue;
    out.push({ id, name: name || id, runtimeId });
  }
  return out;
}

export async function listPairedEnvironmentsAsync(
  orcaBin = resolveOrcaCliBin(),
  opts: { readonly force?: boolean } = {},
): Promise<readonly PairedEnvironmentMeta[]> {
  if (opts.force) discoveryCacheEpoch += 1;
  const stamp = environmentsFileStamp();
  const epoch = discoveryCacheEpoch;
  if (!opts.force && pairedEnvsCache && pairedEnvsCache.epoch === epoch && stamp !== null && pairedEnvsCache.stamp === stamp) {
    return pairedEnvsCache.envs;
  }
  if (!opts.force && pairedEnvsInFlight && pairedEnvsInFlight.epoch === epoch && stamp !== null && pairedEnvsInFlight.stamp === stamp) {
    return pairedEnvsInFlight.promise;
  }
  const run = runOrcaJsonAsync(orcaBin, ["environment", "list"], 6_000)
    .then((listed) => {
      const envs = parsePairedEnvironments((listed as { result?: { environments?: unknown } }).result?.environments);
      if (discoveryCacheEpoch === epoch && environmentsFileStamp() === stamp) {
        pairedEnvsCache = { stamp, epoch, envs };
      }
      return envs;
    })
    .catch(() => {
      if (pairedEnvsCache && pairedEnvsCache.epoch === epoch && stamp !== null && pairedEnvsCache.stamp === stamp) {
        return pairedEnvsCache.envs;
      }
      if (discoveryCacheEpoch === epoch) pairedEnvsCache = null;
      return [];
    })
    .finally(() => {
      if (pairedEnvsInFlight?.promise === run) pairedEnvsInFlight = null;
    });
  pairedEnvsInFlight = { stamp, epoch, promise: run };
  return run;
}

function currentPairedEnvTarget(envName: string, orcaBin: string): Promise<PairedEnvTarget | null> {
  const stamp = environmentsFileStamp();
  const hit = envTargetCache.get(envName);
  if (hit && stamp !== null && hit.stamp === stamp) return Promise.resolve(hit.target);
  const key = `${envName}|${stamp ?? ""}`;
  const running = envTargetInFlight.get(key);
  if (running) return running;
  const p = runOrcaJsonAsync(orcaBin, ["environment", "list"], 10_000)
    .then((listed) => pairedEnvTarget((listed as { result?: { environments?: unknown } }).result?.environments, envName))
    .catch(() => null)
    .then((target) => { envTargetCache.set(envName, { stamp, target }); return target; })
    .finally(() => { if (envTargetInFlight.get(key) === p) envTargetInFlight.delete(key); });
  envTargetInFlight.set(key, p);
  return p;
}

export const SSH_ALIAS_HIT_TTL_MS = 60 * 60_000;
export const SSH_ALIAS_MISS_TTL_MS = 10 * 60_000;
const sshAliasCache = new Map<string, { readonly atMs: number; readonly targetHash: string; readonly destSpec?: string; readonly alias: string | null; readonly isWindows: boolean; readonly checked: number; readonly skipped: number; readonly detail: string }>();
const sshAliasInFlight = new Map<string, Promise<string | null>>();

export function pairedTargetFingerprint(
  target: { readonly host: string; readonly runtimeId: string },
  sshDestSpec = "",
): string {
  return createHash("sha256").update(`${target.host}\0${target.runtimeId}\0${sshDestSpec}`).digest("hex").slice(0, 16);
}

export function seedSshAliasCache(envName: string, entry: PersistedSshAlias, nowMs = Date.now()): boolean {
  if (!envName || !entry || typeof entry !== "object" || typeof entry.atMs !== "number" || typeof entry.targetHash !== "string" || !entry.targetHash) return false;
  const alias = typeof entry.alias === "string" && entry.alias ? entry.alias : null;
  const ttl = alias ? SSH_ALIAS_HIT_TTL_MS : SSH_ALIAS_MISS_TTL_MS;
  if (nowMs - entry.atMs >= ttl || entry.atMs > nowMs + 60_000) return false;
  sshAliasCache.set(envName, {
    atMs: entry.atMs,
    targetHash: entry.targetHash,
    alias,
    isWindows: Boolean(entry.isWindows),
    checked: 0,
    skipped: 0,
    detail: "",
  });
  return true;
}

export function cachedSshAliasForPairedEnv(envName: string, nowMs = Date.now()): string | null {
  const hit = sshAliasCache.get(envName);
  if (!hit || !hit.alias) return null;
  return nowMs - hit.atMs < SSH_ALIAS_HIT_TTL_MS ? hit.alias : null;
}

export function clearSshAliasCache(envName?: string): void {
  if (envName) sshAliasCache.delete(envName);
  else sshAliasCache.clear();
}

function lookupSshAlias(envName: string, target: PairedEnvTarget, orcaBin: string): Promise<string | null> {
  const running = sshAliasInFlight.get(envName);
  if (running) return running;
  const p = (async () => {
    let alias: string | null = null;
    const orcaHosts = await orcaSshHostNames(orcaBin);
    const candidates = [...new Set([...readSshConfigAliases(), ...orcaHosts.names])];
    const attempts: string[] = [];
    try {
      alias = await pickSshAliasForPairedEnv(
        { ...target, envName },
        candidates,
        sshConfigHostName,
        sshOrcaRuntimeId,
        sameHostAddress,
        { onAttempt: (a, d) => { if (attempts.length < 4) attempts.push(`${a}: ${d}`); } },
      );
    } catch {
      alias = null;
    }
    const detail = attempts.length > 0 ? attempts.join("; ") : "";
    const atMs = Date.now();
    const isWindows = alias ? sshAliasIsWindows.get(alias) === true : false;
    const destSpec = alias ? ((await sshConfigDestinationSpec(alias)) ?? "") : "";
    const targetHash = pairedTargetFingerprint(target, destSpec);
    sshAliasCache.set(envName, { atMs, targetHash, destSpec, alias, isWindows, checked: candidates.length, skipped: orcaHosts.skipped, detail });
    try {
      envCacheListeners.onSshAlias?.(envName, { alias, isWindows, atMs, targetHash });
    } catch {}
    return alias;
  })().finally(() => { if (sshAliasInFlight.get(envName) === p) sshAliasInFlight.delete(envName); });
  sshAliasInFlight.set(envName, p);
  return p;
}

/**
 * An `~/.ssh/config` alias proven to reach paired environment `envName`'s current pairing as the account running it.
 * null while none is proven; a missing, expired or outdated answer is then looked up in the background, so no command waits for SSH probes.
 */
export async function sshAliasForPairedEnv(envName: string, orcaBin = resolveOrcaCliBin()): Promise<string | null> {
  const target = await currentPairedEnvTarget(envName, orcaBin);
  if (!target) return null;
  const hit = sshAliasCache.get(envName);
  if (hit && Date.now() - hit.atMs < (hit.alias ? SSH_ALIAS_HIT_TTL_MS : SSH_ALIAS_MISS_TTL_MS)) {
    const destSpec = hit.alias ? await sshConfigDestinationSpec(hit.alias) : "";
    if (destSpec !== null && hit.targetHash === pairedTargetFingerprint(target, destSpec)) {
      if (hit.destSpec !== destSpec) sshAliasCache.set(envName, { ...hit, destSpec });
      return hit.alias;
    }
  }
  void lookupSshAlias(envName, target, orcaBin);
  return null;
}

/** Why a paired environment has no SSH alias yet, for Settings → System. */
export function pairedEnvSshNote(envName: string): string {
  if (sshAliasInFlight.has(envName)) return "正在查找可用的 SSH 主机";
  const hit = sshAliasCache.get(envName);
  if (!hit) return "未配置 SSH，或配对信息不可读";
  if (hit.alias) return `已找到 SSH 主机 ${hit.alias}，下一次请求起改走 SSH`;
  const skipped = hit.skipped > 0 ? `${hit.skipped} 个 Orca SSH 主机的名字不能直接给 ssh 用，可在 ~/.ssh/config 为它加一个 Host` : "";
  if (hit.checked === 0) return skipped || "本机没有可用的 SSH 主机";
  const base = `检查了 ${hit.checked} 个 SSH 主机，没有能以同一账号登录这台 Orca 服务器的`;
  const detail = hit.detail ? `（${hit.detail}）` : "";
  return skipped ? `${base}${detail}；另有 ${skipped}` : `${base}${detail}`;
}

export function pairedEnvSshIsWindows(envName: string): boolean {
  return sshAliasCache.get(envName)?.isWindows === true;
}

export function pairedEnvSshDestinationKey(envName: string): string | undefined {
  return sshAliasCache.get(envName)?.destSpec || undefined;
}

export function forgetSshAliasForPairedEnv(envName: string): string | null {
  const alias = sshAliasCache.get(envName)?.alias ?? null;
  sshAliasCache.delete(envName);
  envTargetCache.delete(envName);
  envWorktreeCache.delete(envName);
  return alias;
}

function parsePairedEnvWorktrees(
  parsed: { readonly result?: { readonly worktrees?: ReadonlyArray<{ readonly id?: string; readonly path?: string; readonly isArchived?: boolean; readonly displayName?: string }> } },
  stamp: string | null,
): PersistedEnvWorktree | null {
  const wts = parsed?.result?.worktrees ?? [], active = wts.filter((w) => w.id && w.path && !w.isArchived), target = active[0] ?? wts.find((w) => w.id);
  if (!target?.id) return null;
  const seen = new Set<string>(), repos: Array<{ path: string; name: string }> = [];
  for (const w of active) {
    if (!w.path || seen.has(w.path)) continue;
    seen.add(w.path);
    const parts = w.path.replace(/[\\/]+$/, "").split(/[\\/]/);
    repos.push({ path: w.path, name: parts[parts.length - 1] || w.displayName || w.path });
  }
  return { selector: `id:${target.id}`, isWindows: Boolean(target.path && /^[A-Za-z]:[\\/]/.test(target.path)), repos, stamp };
}

async function resolvePairedEnvWorktreeAsync(orcaBin: string, envName: string): Promise<PersistedEnvWorktree | null> {
  const stamp = environmentsFileStamp();
  const epoch = discoveryCacheEpoch;
  const cached = envWorktreeCache.get(envName);
  if (cached && cached.selector && (stamp === null || cached.stamp === stamp)) return cached;
  const key = `${envName}|${epoch}|${stamp ?? ""}`;
  const running = stamp !== null ? envWorktreeInFlight.get(key) : undefined;
  if (running) return running;
  const p = (async () => {
    try {
      const info = parsePairedEnvWorktrees(
        (await runOrcaJsonAsync(orcaBin, ["worktree", "list", "--environment", envName], 10_000)) as Parameters<typeof parsePairedEnvWorktrees>[0],
        stamp,
      );
      if (info && discoveryCacheEpoch === epoch && (stamp === null || environmentsFileStamp() === stamp)) {
        envWorktreeCache.set(envName, info);
        try {
          envCacheListeners.onEnvWorktree?.(envName, {
            selector: info.selector,
            isWindows: info.isWindows,
            repos: info.repos,
          });
        } catch {}
      }
      return info;
    } catch { return null; }
  })().finally(() => { if (envWorktreeInFlight.get(key) === p) envWorktreeInFlight.delete(key); });
  if (stamp !== null) envWorktreeInFlight.set(key, p);
  return p;
}

const FALLBACK_GATE_AGENTS = ["claude", "codex"] as const;
const GATE_EFFORTS = new Set(["low", "medium", "high", "xhigh"]);

export interface OrcaModelListRaw {
  readonly ok?: boolean;
  readonly error?: unknown;
  readonly result?: { readonly models?: ReadonlyArray<Record<string, unknown>> };
}

interface OrcaAgentInstalledRaw {
  readonly ok?: boolean;
  readonly result?: { readonly agents?: ReadonlyArray<{ readonly id?: unknown }> };
}

export async function listModelsViaOrca(
  environment: string | null,
  orcaBin = resolveOrcaCliBin(),
  runJson: (bin: string, args: readonly string[], timeoutMs: number) => Promise<Record<string, unknown>> = runOrcaJsonAsync,
): Promise<{ readonly models: readonly ModelOptionView[]; readonly error?: string }> {
  const envArgs = environment ? ["--environment", environment] : [];
  let targetAgents: readonly string[] = FALLBACK_GATE_AGENTS;
  try {
    const installed = (await runJson(orcaBin, ["agent", "installed", ...envArgs], 15_000)) as OrcaAgentInstalledRaw;
    if (installed?.ok && Array.isArray(installed.result?.agents)) {
      targetAgents = Array.from(
        new Set(
          installed.result.agents
            .map((a) => (typeof a?.id === "string" ? a.id.trim() : ""))
            .filter((id) => isSupportedGateAgent(id)),
        ),
      );
    }
  } catch {
  }
  if (targetAgents.length === 0) return { models: [] };

  const errors: string[] = [];
  const perAgent = await Promise.all(
    targetAgents.map(async (agent) => {
      try {
        const res = (await runJson(
          orcaBin,
          ["agent", "models", "--agent", agent, ...envArgs],
          45_000,
        )) as OrcaModelListRaw;
        if (!res.ok) {
          const msg =
            typeof res.error === "string"
              ? res.error
              : res.error && typeof res.error === "object" && typeof (res.error as { message?: unknown }).message === "string"
                ? (res.error as { message: string }).message
                : "orca agent models failed";
          errors.push(`${agent}: ${msg}`);
          return [];
        }
        return parseOrcaModelList(agent, res);
      } catch (err) {
        errors.push(`${agent}: ${extractExecErrorDetail(err)}`);
        return [];
      }
    }),
  );
  const models = perAgent.flat();
  return errors.length === 0 ? { models } : { models, error: errors.join("; ") };
}

export function parseOrcaModelList(agent: string, res: OrcaModelListRaw): ModelOptionView[] {
  if (!res.ok) return [];
  const out: ModelOptionView[] = [];
  const seen = new Set<string>();
  for (const m of res.result?.models ?? []) {
    const rawId = typeof m["id"] === "string" ? m["id"].trim() : "";
    const rawResolved = typeof m["resolvedModel"] === "string" ? m["resolvedModel"].trim() : "";
    const model = rawId || rawResolved;
    if (!model || model === "default" || seen.has(model)) continue;
    seen.add(model);
    const hasEffortsArray = Array.isArray(m["efforts"]);
    const efforts = hasEffortsArray
      ? Array.from(
          new Set(
            (m["efforts"] as unknown[])
              .map((e) => (e && typeof e === "object" ? (e as { value?: unknown }).value : undefined))
              .filter((v): v is "low" | "medium" | "high" | "xhigh" => typeof v === "string" && GATE_EFFORTS.has(v)),
          ),
        )
      : undefined;
    out.push({
      id: `${agent}/${model}`,
      agent,
      model,
      family: inferModelFamily(model),
      ...(typeof m["label"] === "string" ? { label: m["label"] } : {}),
      ...(efforts !== undefined ? { efforts } : {}),
    });
  }
  return out;
}

export async function listPairedEnvReposAsync(
  envName: string,
  orcaBin = resolveOrcaCliBin(),
): Promise<readonly { readonly path: string; readonly name: string }[]> {
  return (await resolvePairedEnvWorktreeAsync(orcaBin, envName))?.repos ?? [];
}

export function buildPairedEnvCommand(args: readonly string[], requestId: string | undefined, isWindows: boolean): string {
  const fullArgs = [...args, "--json", "--frame", ...(requestId ? ["--request-id", requestId] : [])];
  if (isWindows) {
    // Windows PowerShell 5.1 strips unescaped double quotes when calling native executables / .cmd shims.
    const psArgs = fullArgs.map((a) => `'${a.replace(/(\\*)"/g, '$1$1\\"').replace(/'/g, "''")}'`).join(" ");
    return `$env:PATH="$env:LOCALAPPDATA\\owlgate;$env:PATH"; $env:ELECTRON_RUN_AS_NODE="1"; if (Get-Command owlgate -ErrorAction SilentlyContinue) { & owlgate ${psArgs}; if ($LASTEXITCODE -ne 0) { Write-Output "@@OG-ERR $LASTEXITCODE" } } else { Write-Output "@@OG-ERR 127" }`;
  }
  const shArgs = fullArgs.map((a) => `'${a.replace(/'/g, "'\\''")}'`).join(" ");
  return `PATH="$HOME/.local/bin:$PATH" owlgate ${shArgs} || echo "@@OG-ERR $?"`;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function runPairedTerminalCommand(
  orcaBin: string,
  envName: string,
  wt: PersistedEnvWorktree,
  title: string,
  command: string,
  opts: { readonly timeoutMs: number; readonly pollIntervalMs: number; readonly isDone: (lines: readonly string[]) => boolean },
): Promise<{ readonly ok: true; readonly lines: readonly string[] } | { readonly ok: false; readonly error: string }> {
  let handle = "";
  try {
    const created = (await runOrcaJsonAsync(
      orcaBin,
      [
        "terminal", "create", "--environment", envName, "--worktree", wt.selector,
        "--title", title, "--keep-open",
        ...(wt.isWindows ? ["--shell", "powershell.exe"] : []),
        "--command", command,
      ],
      12_000,
    )) as { readonly result?: { readonly terminal?: { readonly handle?: string } } };
    handle = created?.result?.terminal?.handle ?? "";
  } catch (err) {
    envWorktreeCache.delete(envName);
    return { ok: false, error: `无法在 ${envName} 打开终端: ${err instanceof Error ? err.message : String(err)}` };
  }
  if (!handle) {
    envWorktreeCache.delete(envName);
    return { ok: false, error: `主机 ${envName} 未返回终端句柄。` };
  }

  const deadline = Date.now() + opts.timeoutMs;
  try {
    const accumulated: string[] = [];
    let cursor: number | null = null;
    let rewound = false;
    let pollAttempt = 0;
    const MAX_LINES = 20_000;
    while (true) {
      const readArgs = [
        "terminal",
        "read",
        "--environment",
        envName,
        "--terminal",
        handle,
        ...(cursor !== null ? ["--cursor", String(cursor)] : []),
        "--limit",
        "2000",
      ];
      const readRes = (await runOrcaJsonAsync(orcaBin, readArgs, 8_000)) as {
        readonly result?: {
          readonly terminal?: {
            readonly tail?: readonly string[];
            readonly limited?: boolean;
            readonly oldestCursor?: number | null;
            readonly nextCursor?: number | null;
            readonly latestCursor?: number | null;
          };
        };
      };
      const term = readRes?.result?.terminal;
      const tail = term?.tail ?? [];
      const hasCursors = typeof term?.nextCursor === "number";

      if (cursor === null && !rewound && term?.limited && typeof term.oldestCursor === "number" && Date.now() < deadline) {
        rewound = true; accumulated.length = 0; cursor = term.oldestCursor; continue;
      }
      const prevCursor: number | null = cursor;
      if (!hasCursors) accumulated.length = 0;
      for (const line of tail) if (accumulated.length < MAX_LINES) accumulated.push(line);
      if (hasCursors) cursor = term.nextCursor as number;
      if (opts.isDone(accumulated) || Date.now() >= deadline) return { ok: true, lines: accumulated };
      if (hasCursors && term?.limited && typeof term.latestCursor === "number" && cursor !== term.latestCursor && cursor !== prevCursor) continue;
      if (opts.pollIntervalMs > 0) {
        await sleep(pollAttempt === 0 ? Math.min(80, opts.pollIntervalMs) : pollAttempt === 1 ? Math.min(150, opts.pollIntervalMs) : opts.pollIntervalMs);
        pollAttempt += 1;
      } else return { ok: true, lines: accumulated };
    }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  } finally {
    // Each `orca --environment` call reconnects (~1.5-2s over a WAN); the output is already read, so do not wait for the close.
    void runOrcaJsonAsync(orcaBin, ["terminal", "close", "--environment", envName, "--terminal", handle, "--tab"], 6_000).catch(() => {});
  }
}

export async function runCliOnPairedEnv(
  envName: string,
  args: readonly string[],
  requestId?: string,
  opts: RemoteCliOptions & { readonly orcaBin?: string } = {},
): Promise<CliTransportResult> {
  const orcaBin = opts.orcaBin ?? resolveOrcaCliBin();
  const wt = await resolvePairedEnvWorktreeAsync(orcaBin, envName);
  if (!wt) return { ok: false, output: null, stale: true, error: `主机 ${envName} 上未找到可用工作区或未连通。` };

  const run = await runPairedTerminalCommand(
    orcaBin, envName, wt, "[owlgate · sync]",
    buildPairedEnvCommand(args, requestId, wt.isWindows),
    {
      timeoutMs: opts.timeoutMs ?? 15_000,
      pollIntervalMs: opts.pollIntervalMs ?? 250,
      isDone: (lines) => lines.some((l) => l.trim().startsWith("@@OG-END ") || /^@@OG-ERR\b/.test(l.trim())),
    },
  );
  if (!run.ok) return { ok: false, output: null, stale: true, error: run.error };

  const errLine = run.lines.find((l) => /^@@OG-ERR\b/.test(l.trim()));
  if (errLine && !run.lines.some((l) => l.trim().startsWith("@@OG-END "))) {
    const missing = /\b127\b/.test(errLine) || run.lines.some((l) => /command not found|not recognized/i.test(l));
    return {
      ok: false,
      output: null,
      stale: true,
      ...(missing ? { cliMissing: true } : {}),
      error: missing ? `主机 ${envName} 尚未安装 owlgate CLI。` : `远端执行失败 (${errLine.trim()})`,
    };
  }

  try {
    const decoded = decodeFrame(run.lines.join("\n"));
    const checked = validateCliOutput(JSON.parse(decoded.payload) as unknown);
    if (!checked.ok) return { ok: false, output: null, stale: true, error: "远端 JSON 未通过 schema 校验。" };
    return { ok: checked.value.ok, output: checked.value as CliOutput };
  } catch (err) {
    return { ok: false, output: null, stale: true, error: err instanceof Error ? err.message : String(err) };
  }
}

export const INSTALL_OK = "@@OG-INSTALL-OK";
export const INSTALL_ERR = /^@@OG-INSTALL-ERR\b/;

const VERSION_GUARD_EXIT = {
  INSTALL: 0,
  SKIP_NEWER_INSTALLED: 1,
  PROBE_FAILED: 2,
} as const;

const INSTALL_VERSION_GUARD_JS =
  'const {execFileSync}=require("node:child_process");' +
  'const p=s=>{const m=String(s||"").trim().replace(/^v/i,"").match(/^(\\d+)\\.(\\d+)\\.(\\d+)(?:-([0-9A-Za-z.-]+))?/);return m?[+m[1],+m[2],+m[3],m[4]?m[4].split("."):[]]:null};' +
  'const cmp=(a,b)=>{for(let i=0;i<3;i++)if(a[i]!==b[i])return a[i]-b[i];const x=a[3],y=b[3];if(!x.length&&!y.length)return 0;if(!x.length)return 1;if(!y.length)return -1;for(let i=0;i<Math.max(x.length,y.length);i++){if(i>=x.length)return -1;if(i>=y.length)return 1;const nx=/^\\d+$/.test(x[i]),ny=/^\\d+$/.test(y[i]);if(nx&&ny&&+x[i]!==+y[i])return +x[i]-+y[i];if(nx!==ny)return nx?-1:1;if(x[i]!==y[i])return x[i]<y[i]?-1:1}return 0};' +
  `try{const out=JSON.parse(execFileSync(process.execPath,[process.argv[1],"version","--json"],{encoding:"utf8",timeout:10000}));const cur=p(out?.data?.version),tgt=p(process.argv[2]);if(!cur||!tgt)process.exit(${VERSION_GUARD_EXIT.PROBE_FAILED});if(cmp(cur,tgt)>0)process.exit(${VERSION_GUARD_EXIT.SKIP_NEWER_INSTALLED});process.exit(${VERSION_GUARD_EXIT.INSTALL})}catch{process.exit(${VERSION_GUARD_EXIT.PROBE_FAILED})}`;

export function buildCliInstallCommand(isWindows: boolean, versionTag: string): string {
  const raw = `https://raw.githubusercontent.com/matrix7095/owlgate/${versionTag}`;
  if (isWindows) {
    return (
      `try { $ErrorActionPreference = "Stop"; ` +
      `$nodeMaj = [int](node -p "process.versions.node.split('.')[0]"); if ($nodeMaj -lt 24) { throw "Node >= 24 required (found $nodeMaj)" }; ` +
      `$r = "$env:LOCALAPPDATA\\owlgate"; $d = "$r\\bin"; $s = "$r\\.staging-$PID-$(Get-Random)"; ` +
      `New-Item -ItemType Directory -Force -Path $r | Out-Null; ` +
      `$lk = $null; for ($i = 0; $i -lt 120; $i++) { try { $lk = [System.IO.File]::Open("$r\\.install.lock", 'OpenOrCreate', 'ReadWrite', 'None'); break } catch { Start-Sleep -Milliseconds 250 } }; ` +
      `if (-not $lk) { throw "Another install is in progress" }; ` +
      `try { ` +
      `$rc = ${VERSION_GUARD_EXIT.INSTALL}; ` +
      `if (Test-Path "$d\\owlgate.mjs") { & node -e '${INSTALL_VERSION_GUARD_JS}' "$d\\owlgate.mjs" "${versionTag}"; $rc = $LASTEXITCODE }; ` +
      `if ($rc -eq ${VERSION_GUARD_EXIT.PROBE_FAILED}) { throw "Failed to verify existing CLI version before overwrite" }; ` +
      `if ($rc -eq ${VERSION_GUARD_EXIT.INSTALL}) { ` +
      `Remove-Item -Recurse -Force -ErrorAction SilentlyContinue $s; ` +
      `New-Item -ItemType Directory -Force -Path $s, $d, "$r\\policy" | Out-Null; ` +
      `Invoke-WebRequest -UseBasicParsing "${raw}/bin/owlgate.mjs" -OutFile "$s\\owlgate.mjs"; ` +
      `Invoke-WebRequest -UseBasicParsing "${raw}/bin/owlgate.bundle.mjs" -OutFile "$s\\owlgate.bundle.mjs"; ` +
      `Invoke-WebRequest -UseBasicParsing "${raw}/policy/l2-rules.yaml" -OutFile "$s\\l2-rules.yaml"; ` +
      `Move-Item -Force "$s\\l2-rules.yaml" "$r\\policy\\l2-rules.yaml"; ` +
      `Move-Item -Force "$s\\owlgate.bundle.mjs" "$d\\owlgate.bundle.mjs"; ` +
      `Move-Item -Force "$s\\owlgate.mjs" "$d\\owlgate.mjs"; ` +
      `Set-Content -Path "$r\\owlgate.cmd" -Value "@echo off\`r\`nnode \`"$d\\owlgate.mjs\`" %*\`r\`n" ` +
      `} ` +
      `} finally { if ($lk) { $lk.Close() }; Remove-Item -Recurse -Force -ErrorAction SilentlyContinue $s }; ` +
      `Write-Output "${INSTALL_OK}" } catch { Write-Output "@@OG-INSTALL-ERR $($_.Exception.Message)" }`
    );
  }
  return (
    `( R="$HOME/.local/share/owlgate"; D="$R/bin"; S="$R/.staging.$$.$RANDOM"; L="$R/.install.lock"; GOT_LOCK=0; ` +
    `trap 'rm -rf "$S"; [ "$GOT_LOCK" = 1 ] && rm -rf "$L"' EXIT; ` +
    `NODE_BIN=""; for cand in "$(command -v node 2>/dev/null)" $(find "$HOME/.local/orca-server" -maxdepth 4 -name node -type f 2>/dev/null); do ` +
    `[ -n "$cand" ] && [ -x "$cand" ] && "$cand" -e 'process.exit(Number(process.versions.node.split(".")[0])>=24?0:1)' 2>/dev/null && { NODE_BIN="$cand"; break; }; done; ` +
    `[ -n "$NODE_BIN" ] || exit 1; ` +
    `mkdir -p "$R" || exit 1; ` +
    `i=0; while ! mkdir "$L" 2>/dev/null; do i=$((i+1)); [ "$i" -ge 120 ] && exit 75; ` +
    `"$NODE_BIN" -e 'const fs=require("node:fs");try{if(Date.now()-fs.statSync(process.argv[1]).mtimeMs>180000)fs.rmSync(process.argv[1],{recursive:true,force:true})}catch{}' "$L" 2>/dev/null; ` +
    `sleep 0.25; done; GOT_LOCK=1; ` +
    `RC=${VERSION_GUARD_EXIT.INSTALL}; if [ -f "$D/owlgate.mjs" ]; then "$NODE_BIN" -e '${INSTALL_VERSION_GUARD_JS}' "$D/owlgate.mjs" "${versionTag}"; RC=$?; fi; ` +
    `if [ "$RC" -eq ${VERSION_GUARD_EXIT.PROBE_FAILED} ]; then exit ${VERSION_GUARD_EXIT.PROBE_FAILED}; fi; ` +
    `if [ "$RC" -eq ${VERSION_GUARD_EXIT.INSTALL} ]; then ` +
    `mkdir -p "$S" "$D" "$R/policy" "$HOME/.local/bin" && ` +
    `curl -fsSL "${raw}/bin/owlgate.mjs" -o "$S/owlgate.mjs" && ` +
    `curl -fsSL "${raw}/bin/owlgate.bundle.mjs" -o "$S/owlgate.bundle.mjs" && ` +
    `curl -fsSL "${raw}/policy/l2-rules.yaml" -o "$S/l2-rules.yaml" && ` +
    `mv -f "$S/l2-rules.yaml" "$R/policy/l2-rules.yaml" && ` +
    `mv -f "$S/owlgate.bundle.mjs" "$D/owlgate.bundle.mjs" && ` +
    `mv -f "$S/owlgate.mjs" "$D/owlgate.mjs" && chmod +x "$D/owlgate.mjs" && ` +
    `rm -f "$HOME/.local/bin/owlgate" && ` +
    `printf '#!/bin/sh\\nexec "%s" "%s/owlgate.mjs" "$@"\\n' "$NODE_BIN" "$D" > "$HOME/.local/bin/owlgate" && ` +
    `chmod +x "$HOME/.local/bin/owlgate"; ` +
    `fi ) && echo "${INSTALL_OK}" || echo "@@OG-INSTALL-ERR $?"`
  );
}

export async function installCliOnPairedEnv(
  envName: string,
  versionTag = DEFAULT_RELEASE_TAG,
  opts: { readonly orcaBin?: string; readonly timeoutMs?: number } = {},
): Promise<{ readonly ok: boolean; readonly message: string }> {
  if (!isValidReleaseTag(versionTag)) {
    return { ok: false, message: `版本标签无效：${versionTag}` };
  }
  const orcaBin = opts.orcaBin ?? resolveOrcaCliBin();
  const wt = await resolvePairedEnvWorktreeAsync(orcaBin, envName);
  if (!wt) return { ok: false, message: `主机 ${envName} 上未找到可用工作区。` };

  const cmd = buildCliInstallCommand(wt.isWindows, versionTag);
  const run = await runPairedTerminalCommand(orcaBin, envName, wt, "[owlgate · install]", cmd, {
    timeoutMs: opts.timeoutMs ?? 60_000,
    pollIntervalMs: 400,
    isDone: (lines) => lines.some((l) => l.trim() === INSTALL_OK || INSTALL_ERR.test(l.trim())),
  });
  if (run.ok && run.lines.some((l) => l.trim() === INSTALL_OK)) {
    return { ok: true, message: `${envName} CLI 已更新至 ${versionTag}` };
  }
  const errLine = run.ok ? run.lines.find((l) => INSTALL_ERR.test(l.trim())) : undefined;
  return {
    ok: false,
    message: errLine
      ? `${envName} 安装失败：${errLine.trim()}`
      : run.ok
        ? `${envName} 安装超时，请检查网络与 Node >= 24。`
        : run.error,
  };
}
