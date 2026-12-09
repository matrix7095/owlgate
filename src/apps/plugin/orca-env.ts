import { execFile, spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync, gzipSync } from "node:zlib";
import { parseWorktreeAgents, resolveOrcaCliBin } from "../../adapters/orca-cli/index.js";
import { validateCliOutput, type CliOutput } from "../../contracts/index.js";
import { inferModelFamily, isSupportedGateAgent } from "../../kernel/model-family.js";
import type { OrcaWorktreeAgent } from "../../ports/orca.js";
import { PAIRED_ENV_PREFIX } from "./host-key.js";
import { extractRepoIdFromWorktreeId } from "./worktree-path.js";

export const DEFAULT_RELEASE_TAG = "v1.11.0";
export const PLUGIN_VERSION = DEFAULT_RELEASE_TAG.replace(/^v/, "");

const RELEASE_TAG_RE = /^v\d+\.\d+\.\d+(?:-[0-9A-Za-z]+(?:\.[0-9A-Za-z]+)*)?$/;
const VERSION_RE = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z]+(?:\.[0-9A-Za-z]+)*))?$/;
const ANSI_ESCAPE_RE = /\x1B(?:\[[0-9;?]*[ -/]*[@-~]|\][^\x07\x1B]*(?:\x07|\x1B\\))/g;
const GATE_EFFORTS = new Set(["low", "medium", "high", "xhigh"]);
const FALLBACK_GATE_AGENTS = ["claude", "codex"] as const;
const CLI_HOSTS_CACHE_TTL_MS = 2 * 60_000;
const HOST_API_WORKSPACES_TTL_MS = 60_000;
const HOST_API_SCROLLBACK_ROTATE_LINES = 1_800;
const MAX_WIN_ENCODED_CMD_CHARS = 3_500;
const MAX_TERMINAL_LINES = 20_000;
const CHUNK_INLINE_MAX_B64_CHARS = 100_000;
const CHUNK_SLICE_CHARS = 90_000;
const CHUNK_MAX_SLICES = 40;
const CHUNK_TOKEN_RE = /^[a-f0-9]{16,32}$/;
const LARGE_OUTPUT_COMMANDS = new Set(["status", "report"]);

export const DNS_RESULT_ORDER_FLAG = "--dns-result-order=ipv4first";
export const HAPPY_EYEBALLS_TIMEOUT_FLAG = "--network-family-autoselection-attempt-timeout=2000";

const UNIX_SHIM_MARKER = "# owlgate-plugin-shim";
const WIN_SHIM_MARKER = "rem owlgate-plugin-shim";
const SHA256_HEX_RE = /^[0-9a-f]{64}$/;
const LEGACY_WIN_LOCAL_SHIM_CMD_RE = /^"([A-Za-z]:[\\/][^"%*?]+)"\s+"([A-Za-z]:[\\/][^"%*?]+[\\/]bin[\\/]owlgate\.mjs)"\s+%\*$/i;
const LEGACY_WIN_REMOTE_SHIM_CMD_RE = /^node\s+"([^"]+)"\s+%\*$/i;
const ORCA_PLUGINS_DIR_RE =
  /[\\/](?:appdata[\\/](?:roaming|local)|\.config|library[\\/]application support)[\\/]orca[\\/]plugins[\\/][^\\/]*owlgate[^\\/]*(?:[\\/][^\\/]+)?[\\/]bin[\\/]owlgate\.mjs$/i;
const BUNDLED_CLI_REQUIRED_FILES = [
  "bin/owlgate.mjs",
  "bin/owlgate.bundle.mjs",
  "policy/default.yaml",
  "policy/l2-rules.yaml",
] as const;
const BUNDLED_CLI_OPTIONAL_FILES = [
  "prompts/reviewer.md",
  "prompts/oracle-plan.md",
  "prompts/oracle-decide.md",
  "prompts/oracle-arbitrate.md",
] as const;

const INSTALL_READY_MARKER = "@@OG-INSTALL-READY";
const INSTALL_OK_RE = /^@@OG-INSTALL-OK(?:\s+(.*))?$/;
const INSTALL_ERR_RE = /^@@OG-INSTALL-ERR\b/;
const PAYLOAD_BEGIN_MARKER = "@@OG-PAYLOAD-BEGIN";
const PAYLOAD_END_MARKER = "@@OG-PAYLOAD-END";
const HANDLE_GONE_CODE_RE = /^(?:terminal_handle_stale|terminal_not_found|not_found|unknown_terminal)$/i;
const HANDLE_GONE_MSG_RE =
  /\b(?:terminal_handle_stale|terminal_not_found|no such terminal|terminal (?:not found|does not exist|is closed|already closed)|unknown terminal)\b/i;

export interface OrcaCliHostEntry {
  readonly hostId: string;
  readonly label: string;
  readonly kind: "local" | "environment";
  readonly envName?: string;
  readonly envId?: string;
  readonly runtimeId?: string;
  readonly platform?: string;
}

export interface RepoOptionView {
  readonly path: string;
  readonly name: string;
  readonly hasOverride?: boolean;
  readonly aliasPaths?: readonly string[];
}

export interface PairedEnvWorktreeEntry {
  readonly id: string;
  readonly repoId: string | null;
  readonly path: string;
  readonly displayName?: string;
  readonly branch?: string | null;
}

export interface ModelOptionView {
  readonly id: string;
  readonly agent: string;
  readonly model: string;
  readonly family: string;
  readonly label?: string;
  readonly efforts?: readonly ("low" | "medium" | "high" | "xhigh")[];
}

export interface RemoteCliResult {
  readonly ok: boolean;
  readonly output: CliOutput | null;
  readonly error?: string;
  readonly cliMissing?: boolean;
}

export type RunOrcaJsonFn = (bin: string, args: readonly string[], timeoutMs: number) => Promise<Record<string, unknown>>;

export interface HostApiBridge {
  readonly call: (method: string, params?: Record<string, unknown>) => Promise<unknown>;
  readonly has?: (method: string) => boolean;
}

export interface HostApiRemoteContext {
  readonly hostApi?: HostApiBridge;
  readonly envId?: string | null;
  readonly runtimeId?: string | null;
  readonly onWorktrees?: (envName: string, worktrees: readonly PairedEnvWorktreeEntry[]) => void;
}

export interface RemoteExecDiag {
  readonly envName: string;
  readonly command: string;
  readonly transport: "host_api" | "orca_subprocess";
  readonly mode: "create" | "send" | "recreate";
  readonly stageMs: number;
  readonly readPolls: number;
  readonly readMs: number;
  readonly totalMs: number;
  readonly spawns: number;
  readonly ok: boolean;
  readonly error?: string;
}

export interface OrcaModelListRaw {
  readonly ok?: boolean;
  readonly error?: unknown;
  readonly result?: { readonly models?: ReadonlyArray<Record<string, unknown>> };
}

export interface BundledCliPayload {
  readonly version: string;
  readonly sha256: string;
  readonly base64: string;
  readonly fileNames: readonly string[];
}

interface PersistedEnvWorktreeEntry {
  readonly path: string;
  readonly project?: string | null;
  readonly projectId?: string | null;
  readonly repoId?: string | null;
}

interface PersistedEnvWorktree {
  readonly selector: string;
  readonly isWindows: boolean;
  readonly repos: readonly RepoOptionView[];
  readonly hiddenPaths?: readonly string[];
  readonly projectWorktrees?: readonly PersistedEnvWorktreeEntry[];
  readonly worktrees: readonly PairedEnvWorktreeEntry[];
  readonly stamp: string | null;
}

interface OrcaEnvironmentRecord {
  readonly id?: string;
  readonly name?: string;
  readonly runtimeId?: string;
}

type CliHostsRes = { readonly hosts: readonly OrcaCliHostEntry[]; readonly error?: string };

interface SyncTerminalHandle {
  readonly handle: string;
  readonly selector: string;
  readonly isWindows: boolean;
  readonly orcaBin: string;
  readonly runJson: RunOrcaJsonFn;
  cursor: number | null;
}

interface HostApiSyncTerminalHandle {
  readonly terminalId: string;
  readonly workspaceId: string;
  readonly isWindows: boolean;
  readonly hostApi: HostApiBridge;
}

interface HostApiWorkspaceRow {
  readonly id?: string;
  readonly name?: string;
  readonly kind?: "git" | "folder" | string;
  readonly projectKind?: "git" | "folder" | string;
  readonly project?: string | null;
  readonly projectId?: string | null;
  readonly repoId?: string | null;
  readonly repoName?: string | null;
  readonly isMainWorktree?: boolean;
  readonly path?: string;
  readonly branch?: string | null;
  readonly hostId?: string | null;
}

interface HostApiProjectRow {
  readonly id?: string;
  readonly name?: string;
  readonly kind?: "git" | "folder" | string;
  readonly hostId?: string | null;
  readonly path?: string;
  readonly hidden?: boolean;
}

interface HostApiPairedWorktree extends PersistedEnvWorktree {
  readonly workspaceId: string;
}

interface TermMetrics {
  readonly mode: "create" | "send" | "recreate";
  readonly stageMs: number;
  readonly readPolls: number;
  readonly readMs: number;
  readonly totalMs: number;
  readonly spawns: number;
}

type PairedTermOpts = {
  readonly timeoutMs: number;
  readonly pollIntervalMs: number;
  readonly isDone: (lines: readonly string[]) => boolean;
  readonly reuse?: boolean;
  readonly runJson?: RunOrcaJsonFn;
  readonly startEpoch?: number;
};

interface CachedHostList<T> {
  readonly epoch: number;
  readonly atMs: number;
  readonly rows: readonly T[];
}

interface TerminalReadResult {
  readonly ok?: boolean;
  readonly result?: {
    readonly terminal?: {
      readonly tail?: readonly string[];
      readonly limited?: boolean;
      readonly oldestCursor?: number | null;
      readonly nextCursor?: number | null;
      readonly latestCursor?: number | null;
    };
  };
}

type CliHostsCacheEntry = {
  readonly atMs: number;
  readonly stamp: string | null;
  readonly epoch: number;
  readonly result: CliHostsRes;
};
type InFlightSyncTerminal = {
  readonly envName: string;
  readonly handle: string;
  readonly orcaBin: string;
  readonly runJson: RunOrcaJsonFn;
};

let cacheEpoch = 0;
let hostApiWorkspaceCacheEpoch = 0;
let cliHostsCache: CliHostsCacheEntry | null = null;
const envWorktreeCache = new Map<string, PersistedEnvWorktree>();
const envProjectSetupsCache = new Map<
  string,
  {
    readonly repos: readonly RepoOptionView[];
    readonly hiddenPaths: readonly string[];
    readonly ambiguousNames: readonly string[];
    readonly fromWorkspaceFallback: boolean;
    readonly stamp: string | null;
  }
>();
const envReposStale = new Set<string>();
const hostApiWorkspaceCache = new WeakMap<HostApiBridge, CachedHostList<HostApiWorkspaceRow>>();
const hostApiNoPairedWorkspaces = new WeakMap<
  HostApiBridge,
  { readonly epoch: number; readonly hostIdsSummary: string; logged: boolean }
>();
const hostApiProjectCache = new WeakMap<HostApiBridge, CachedHostList<HostApiProjectRow>>();
const hostApiNoPairedProjects = new WeakMap<
  HostApiBridge,
  { readonly epoch: number; readonly hostIdsSummary: string; logged: boolean }
>();
const hostApiSendTextUnsupported = new WeakSet<HostApiBridge>();
const envSyncTerminals = new Map<string, SyncTerminalHandle>();
const hostApiSyncTerminals = new Map<string, HostApiSyncTerminalHandle>();
const inFlightSyncTerminals = new Map<string, InFlightSyncTerminal>();
const inFlightHostApiTerminals = new Map<string, { readonly terminalId: string; readonly hostApi: HostApiBridge }>();
const inFlightCreatePromises = new Set<Promise<void>>();
const inFlightClosePromises = new Set<Promise<void>>();
const envCommandChains = new Map<string, Promise<unknown>>();
let syncTerminalEpoch = 0;
let syncTransportDeactivated = false;

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const cleanTerminalLine = (line: string): string => line.replace(ANSI_ESCAPE_RE, "").replace(/\r/g, "");
const escapeRegExp = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const pathSegments = (p: string): string[] => p.replace(/[\\/]+$/, "").split(/[\\/]/).filter(Boolean);
const normalizeWinPath = (p: string): string => p.replace(/[\\/]+/g, "\\").replace(/\\$/, "").toLowerCase();
const trimOpt = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v.trim() : undefined);
const isSyncAborted = (startEpoch: number): boolean => syncTransportDeactivated || syncTerminalEpoch !== startEpoch;
const subTermArgs = (op: string, envName: string, handle: string, ...extra: string[]): string[] => [
  "terminal",
  op,
  "--environment",
  envName,
  "--terminal",
  handle,
  ...extra,
];
const nestedWorktreeParent = (p: string): string => {
  const parts = pathSegments(p);
  const gp = parts.length >= 3 ? parts[parts.length - 3]!.toLowerCase() : "";
  return gp === "workspaces" || gp === "worktrees" ? (parts[parts.length - 2] ?? "") : "";
};

function trackClose(p: Promise<unknown>): Promise<void> {
  const settled = p.then(() => undefined, () => undefined);
  inFlightClosePromises.add(settled);
  void settled.finally(() => inFlightClosePromises.delete(settled));
  return settled;
}

function trackCreate<T>(p: Promise<T>): Promise<T> {
  const settled = p.then(() => undefined, () => undefined);
  inFlightCreatePromises.add(settled);
  return p.finally(() => inFlightCreatePromises.delete(settled));
}

export function withHappyEyeballsEnv(baseEnv: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const existing = baseEnv["NODE_OPTIONS"]?.trim() ?? "";
  if (/(?:^|\s)--network-family-autoselection-attempt-timeout(?:=|\s|$)/.test(existing)) return baseEnv;
  return {
    ...baseEnv,
    NODE_OPTIONS: existing ? `${existing} ${HAPPY_EYEBALLS_TIMEOUT_FLAG}` : HAPPY_EYEBALLS_TIMEOUT_FLAG,
  };
}

export function normalizeVersion(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!VERSION_RE.test(trimmed)) return null;
  return trimmed.startsWith("v") ? trimmed.slice(1) : trimmed;
}

export function compareSemver(a: string, b: string): number {
  const ma = VERSION_RE.exec(a.trim());
  const mb = VERSION_RE.exec(b.trim());
  if (!ma || !mb) return a.localeCompare(b);
  for (let i = 1; i <= 3; i += 1) {
    const diff = Number.parseInt(ma[i]!, 10) - Number.parseInt(mb[i]!, 10);
    if (diff !== 0) return diff;
  }
  const pa = ma[4];
  const pb = mb[4];
  if (!pa || !pb) return pa ? -1 : pb ? 1 : 0;
  const partsA = pa.split(".");
  const partsB = pb.split(".");
  for (let i = 0; i < Math.max(partsA.length, partsB.length); i += 1) {
    const xa = partsA[i];
    const xb = partsB[i];
    if (xa === undefined) return -1;
    if (xb === undefined) return 1;
    const na = /^\d+$/.test(xa) ? Number.parseInt(xa, 10) : null;
    const nb = /^\d+$/.test(xb) ? Number.parseInt(xb, 10) : null;
    if (na !== null && nb !== null) {
      if (na !== nb) return na - nb;
    } else if (na !== null) return -1;
    else if (nb !== null) return 1;
    else {
      const cmp = xa.localeCompare(xb);
      if (cmp !== 0) return cmp;
    }
  }
  return 0;
}

function resolvePluginRoot(): string {
  const current = fileURLToPath(import.meta.url);
  return current.endsWith(".ts") ? resolve(dirname(current), "..", "..", "..") : resolve(dirname(current), "..");
}

function resolveBundledCliEntry(pluginRoot = resolvePluginRoot()): string | null {
  const entry = join(pluginRoot, "bin", "owlgate.mjs");
  return existsSync(entry) &&
    (existsSync(join(pluginRoot, "dist", "owlgate.mjs")) || existsSync(join(pluginRoot, "bin", "owlgate.bundle.mjs")))
    ? entry
    : null;
}

export function resolveLocalCliPath(
  pluginRoot = resolvePluginRoot(),
  homeDir = homedir(),
  platform: NodeJS.Platform = process.platform,
): string | null {
  const shimPath =
    platform === "win32"
      ? join(process.env["LOCALAPPDATA"] ?? join(homeDir, "AppData", "Local"), "owlgate", "owlgate.cmd")
      : join(homeDir, ".local", "bin", "owlgate");
  return existsSync(shimPath) ? shimPath : resolveBundledCliEntry(pluginRoot);
}

function parseNextLinkHeader(linkHeader: string | null): string | null {
  if (!linkHeader) return null;
  for (const part of linkHeader.split(",")) {
    const m = /<([^>]+)>\s*;\s*rel=["']?next["']?/i.exec(part);
    if (m?.[1]?.startsWith("https://api.github.com/")) return m[1];
  }
  return null;
}

export async function fetchLatestReleaseTag(
  fetcher: typeof fetch = fetch,
): Promise<{ readonly ok: boolean; readonly tag?: string; readonly error?: string }> {
  const headers = { Accept: "application/vnd.github+json", "User-Agent": "owlgate" };
  try {
    const validTags: string[] = [];
    let nextUrl: string | null = "https://api.github.com/repos/matrix7095/owlgate/git/matching-refs/tags/v";
    let fellBackToTags = false;
    const deadline = Date.now() + 8_000;
    for (let page = 0; page < 10 && nextUrl; page += 1) {
      const res = await fetcher(nextUrl, {
        headers,
        signal: AbortSignal.timeout(Math.min(5_000, Math.max(1_000, deadline - Date.now()))),
      });
      if (res.status === 404 && !fellBackToTags) {
        fellBackToTags = true;
        nextUrl = "https://api.github.com/repos/matrix7095/owlgate/tags?per_page=100";
        continue;
      }
      if (!res.ok) return { ok: false, error: `GitHub HTTP ${res.status}` };
      const rows = (await res.json()) as unknown;
      if (!Array.isArray(rows)) return { ok: false, error: "GitHub 返回格式无效" };
      for (const row of rows) {
        if (!row || typeof row !== "object") continue;
        const { name, ref } = row as { name?: unknown; ref?: unknown };
        const tag =
          typeof name === "string"
            ? name.trim()
            : typeof ref === "string"
              ? ref.replace(/^refs\/tags\//, "").trim()
              : "";
        if (RELEASE_TAG_RE.test(tag)) validTags.push(tag);
      }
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

export async function copyToSystemClipboard(
  text: string,
  platform: NodeJS.Platform = process.platform,
): Promise<boolean> {
  const cmds: ReadonlyArray<readonly [string, readonly string[]]> =
    platform === "win32"
      ? [
          [
            "powershell.exe",
            [
              "-NoProfile",
              "-NonInteractive",
              "-Command",
              "[Console]::InputEncoding=[Text.Encoding]::UTF8; Set-Clipboard -Value ([Console]::In.ReadToEnd())",
            ],
          ],
        ]
      : platform === "darwin"
        ? [["pbcopy", []]]
        : [
            ["wl-copy", []],
            ["xclip", ["-selection", "clipboard"]],
            ["xsel", ["--clipboard", "--input"]],
          ];
  for (const [cmd, args] of cmds) {
    const ok = await new Promise<boolean>((resolvePromise) => {
      const child = spawn(cmd, [...args], { stdio: ["pipe", "ignore", "ignore"], windowsHide: true });
      const finish = (v: boolean) => {
        clearTimeout(timer);
        resolvePromise(v);
      };
      const timer = setTimeout(() => {
        child.kill();
        resolvePromise(false);
      }, 5_000);
      child.on("error", () => finish(false));
      child.on("close", (code) => finish(code === 0));
      child.stdin.on("error", () => {});
      child.stdin.end(text, "utf8");
    });
    if (ok) return true;
  }
  return false;
}

function hasExactShimMarkerLine(content: string, marker: string, caseInsensitive = false): boolean {
  const expected = caseInsensitive ? marker.toLowerCase() : marker;
  return content
    .split(/\r?\n/)
    .some((line) => (caseInsensitive ? line.trim().toLowerCase() : line.trim()) === expected);
}

function isLegacyManagedWindowsShim(
  content: string,
  opts: { readonly expectedLocalEntry?: string; readonly expectedRemoteEntry?: string } = {},
): boolean {
  const lines = content.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (
    lines.length === 4 &&
    lines[0]!.toLowerCase() === "@echo off" &&
    lines[1]!.toLowerCase() === "setlocal" &&
    lines[2] === 'set "ELECTRON_RUN_AS_NODE=1"'
  ) {
    const target = LEGACY_WIN_LOCAL_SHIM_CMD_RE.exec(lines[3]!)?.[2];
    if (
      target &&
      (ORCA_PLUGINS_DIR_RE.test(target) ||
        (opts.expectedLocalEntry && normalizeWinPath(target) === normalizeWinPath(opts.expectedLocalEntry)))
    ) {
      return true;
    }
  }
  if (lines.length === 2 && lines[0]!.toLowerCase() === "@echo off" && opts.expectedRemoteEntry) {
    const target = LEGACY_WIN_REMOTE_SHIM_CMD_RE.exec(lines[1]!)?.[1];
    if (target && !target.includes("%") && normalizeWinPath(target) === normalizeWinPath(opts.expectedRemoteEntry)) {
      return true;
    }
  }
  return false;
}

function inspectExistingShim(
  shimPath: string,
  platform: "unix" | "win32",
  winOpts: { readonly expectedLocalEntry?: string; readonly expectedRemoteEntry?: string } = {},
): { readonly exists: boolean; readonly managed: boolean; readonly content?: string } {
  try {
    const st = lstatSync(shimPath);
    if (st.isSymbolicLink() || !st.isFile()) return { exists: true, managed: false };
    const content = readFileSync(shimPath, "utf8");
    const managed =
      platform === "win32"
        ? hasExactShimMarkerLine(content, WIN_SHIM_MARKER, true) || isLegacyManagedWindowsShim(content, winOpts)
        : hasExactShimMarkerLine(content, UNIX_SHIM_MARKER, false);
    return { exists: true, managed, content };
  } catch (err) {
    return (err as NodeJS.ErrnoException)?.code === "ENOENT"
      ? { exists: false, managed: true }
      : { exists: true, managed: false };
  }
}

export function ensureLocalCliAutoInstalled(
  pluginRoot = resolvePluginRoot(),
  homeDir = homedir(),
  platform: NodeJS.Platform = process.platform,
  nodeExec = process.execPath,
): { readonly installedPath: string | null; readonly created: boolean; readonly preserved?: boolean; readonly error?: string } {
  const entry = resolveBundledCliEntry(pluginRoot);
  if (!entry) return { installedPath: null, created: false, error: "未找到插件内置的 CLI 入口文件。" };
  try {
    const isWin = platform === "win32";
    const binDir = isWin
      ? join(process.env["LOCALAPPDATA"] ?? join(homeDir, "AppData", "Local"), "owlgate")
      : join(homeDir, ".local", "bin");
    mkdirSync(binDir, { recursive: true });
    const shimPath = join(binDir, isWin ? "owlgate.cmd" : "owlgate");
    const existing = inspectExistingShim(
      shimPath,
      isWin ? "win32" : "unix",
      isWin ? { expectedLocalEntry: entry, expectedRemoteEntry: join(binDir, "bin", "owlgate.mjs") } : {},
    );
    if (existing.exists && !existing.managed) return { installedPath: shimPath, created: false, preserved: true };
    const q = (s: string) => `'${s.replace(/'/g, "'\\''")}'`;
    const desired = isWin
      ? `@echo off\r\n${WIN_SHIM_MARKER}\r\nsetlocal\r\nset "ELECTRON_RUN_AS_NODE=1"\r\n"${nodeExec}" "${entry}" %*\r\n`
      : `#!/bin/sh\n${UNIX_SHIM_MARKER}\nELECTRON_RUN_AS_NODE=1 exec ${q(nodeExec)} ${q(entry)} "$@"\n`;
    if (existing.exists && existing.content === desired) return { installedPath: shimPath, created: false };
    if (isWin) {
      writeFileSync(shimPath, desired, "utf8");
    } else {
      writeFileSync(shimPath, desired, { encoding: "utf8", mode: 0o755 });
      chmodSync(shimPath, 0o755);
    }
    return { installedPath: shimPath, created: true };
  } catch (err) {
    return { installedPath: null, created: false, error: err instanceof Error ? err.message : String(err) };
  }
}

function unquotePosixArg(raw: string): string {
  if (raw.startsWith("'") && raw.endsWith("'") && raw.length >= 2) {
    return raw.slice(1, -1).replace(/'\\''/g, "'");
  }
  if (raw.startsWith('"') && raw.endsWith('"') && raw.length >= 2) {
    return raw.slice(1, -1).replace(/\\(["\\])/g, "$1");
  }
  return raw;
}

function extractManagedShimEntry(content: string, isWin: boolean): string | null {
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    if (isWin) {
      const localMatch = /^"([^"]+)"\s+"([^"]+)"\s+%\*$/i.exec(line);
      if (localMatch?.[2]) return localMatch[2];
      const remoteMatch = /^node\s+"([^"]+)"\s+%\*$/i.exec(line);
      if (remoteMatch?.[1]) return remoteMatch[1];
      continue;
    }
    const unixMatch =
      /(?:^|\s)exec\s+('(?:[^']|'\\'')*'|"(?:[^"\\]|\\.)*"|\S+)\s+('(?:[^']|'\\'')*'|"(?:[^"\\]|\\.)*"|\S+)\s+"\$@"$/.exec(
        line,
      );
    if (unixMatch?.[2]) return unquotePosixArg(unixMatch[2]);
  }
  return null;
}

export function repairStaleManagedLocalCliShim(
  pluginRoot = resolvePluginRoot(),
  homeDir = homedir(),
  platform: NodeJS.Platform = process.platform,
  nodeExec = process.execPath,
): {
  readonly repaired: boolean;
  readonly installedPath: string | null;
  readonly reason: "absent" | "unmanaged" | "up_to_date" | "no_entry" | "repaired" | "error";
  readonly error?: string;
} {
  const entry = resolveBundledCliEntry(pluginRoot);
  if (!entry) return { repaired: false, installedPath: null, reason: "no_entry" };
  const isWin = platform === "win32";
  const binDir = isWin
    ? join(process.env["LOCALAPPDATA"] ?? join(homeDir, "AppData", "Local"), "owlgate")
    : join(homeDir, ".local", "bin");
  const shimPath = join(binDir, isWin ? "owlgate.cmd" : "owlgate");
  const existing = inspectExistingShim(
    shimPath,
    isWin ? "win32" : "unix",
    isWin ? { expectedLocalEntry: entry, expectedRemoteEntry: join(binDir, "bin", "owlgate.mjs") } : {},
  );
  if (!existing.exists) return { repaired: false, installedPath: null, reason: "absent" };
  const hasExplicitMarker = Boolean(
    existing.content &&
      hasExactShimMarkerLine(existing.content, isWin ? WIN_SHIM_MARKER : UNIX_SHIM_MARKER, isWin),
  );
  if (!existing.managed || !hasExplicitMarker || !existing.content) {
    return { repaired: false, installedPath: shimPath, reason: "unmanaged" };
  }
  const targetEntry = extractManagedShimEntry(existing.content, isWin);
  const norm = (p: string) => (isWin ? normalizeWinPath(p) : p.replace(/\/+$/, ""));
  const targetMissing = !targetEntry || !existsSync(targetEntry);
  const targetStalePlugin = Boolean(
    targetEntry && ORCA_PLUGINS_DIR_RE.test(targetEntry) && norm(targetEntry) !== norm(entry),
  );
  if (!targetMissing && !targetStalePlugin) {
    return { repaired: false, installedPath: shimPath, reason: "up_to_date" };
  }
  const res = ensureLocalCliAutoInstalled(pluginRoot, homeDir, platform, nodeExec);
  if (!res.installedPath || res.error) {
    return {
      repaired: false,
      installedPath: res.installedPath,
      reason: "error",
      ...(res.error ? { error: res.error } : {}),
    };
  }
  return { repaired: res.created, installedPath: res.installedPath, reason: res.created ? "repaired" : "up_to_date" };
}

export async function listInstalledOrcaAgentsAsync(
  orcaBin = resolveOrcaCliBin(),
  runJson: RunOrcaJsonFn = runOrcaJsonAsync,
): Promise<readonly { readonly id: string; readonly name: string }[]> {
  try {
    const raw = (await runJson(orcaBin, ["agent", "installed"], 10_000)) as {
      readonly ok?: boolean;
      readonly result?: { readonly agents?: ReadonlyArray<{ readonly id?: unknown; readonly name?: unknown }> };
    };
    if (!raw?.ok || !Array.isArray(raw.result?.agents)) return [];
    const out: { readonly id: string; readonly name: string }[] = [];
    for (const a of raw.result.agents) {
      if (typeof a?.id === "string" && typeof a?.name === "string" && a.id.trim()) {
        out.push({ id: a.id.trim(), name: a.name.trim() || a.id.trim() });
      }
    }
    return out;
  } catch {
    return [];
  }
}

export function resolveOrcaExecSpec(
  file: string,
  args: readonly string[],
  baseEnv: NodeJS.ProcessEnv = process.env,
): { readonly file: string; readonly args: readonly string[]; readonly env: NodeJS.ProcessEnv } {
  if (process.platform !== "win32" && existsSync(file)) {
    let resolvedFile = file;
    try {
      resolvedFile = realpathSync(file);
    } catch {
    }
    try {
      const normalized = resolvedFile.replace(/\\/g, "/");
      const appContentsMatch = /^(.*\/[^/]+\.app\/Contents)\/Resources\/bin\/[^/]+$/.exec(normalized);
      if (appContentsMatch?.[1]) {
        const contentsDir = appContentsMatch[1];
        const cliJs = join(contentsDir, "Resources", "app.asar.unpacked", "out", "cli", "index.js");
        const helperNode = join(contentsDir, "Helpers", "Orca Agents.app", "Contents", "MacOS", "Orca Agents");
        const appBin = join(contentsDir, "MacOS", "Orca");
        const useHelper = existsSync(helperNode);
        if (existsSync(cliJs) && (useHelper || existsSync(appBin))) {
          const cleanEnv: NodeJS.ProcessEnv = { ...baseEnv };
          delete cleanEnv["NODE_OPTIONS"];
          delete cleanEnv["NODE_REPL_EXTERNAL_MODULE"];
          delete cleanEnv["BUN_OPTIONS"];
          if (!useHelper) cleanEnv["ELECTRON_RUN_AS_NODE"] = "1";
          return {
            file: useHelper ? helperNode : appBin,
            args: [DNS_RESULT_ORDER_FLAG, HAPPY_EYEBALLS_TIMEOUT_FLAG, cliJs, ...args],
            env: cleanEnv,
          };
        }
      }
      const st = statSync(resolvedFile);
      if (st.isFile() && st.size > 0 && st.size <= 4_096) {
        const script = readFileSync(resolvedFile, "utf8");
        const unsetMatch = /^\s*unset\s+([^\n]+)$/m.exec(script);
        const execMatch = /^\s*exec\s+'([^']+)'\s+'([^']+)'\s+"\$@"\s*$/m.exec(script);
        if (
          script.startsWith("#!") &&
          unsetMatch &&
          /\bNODE_OPTIONS\b/.test(unsetMatch[1]!) &&
          execMatch?.[1] &&
          execMatch[2] &&
          existsSync(execMatch[1]) &&
          existsSync(execMatch[2])
        ) {
          const cleanEnv: NodeJS.ProcessEnv = { ...baseEnv };
          for (const token of unsetMatch[1]!.trim().split(/\s+/)) {
            if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(token)) delete cleanEnv[token];
          }
          const userDataMatch = /^\s*export\s+ORCA_USER_DATA_PATH='([^']+)'\s*$/m.exec(script);
          if (userDataMatch?.[1] && !cleanEnv["ORCA_USER_DATA_PATH"]) {
            cleanEnv["ORCA_USER_DATA_PATH"] = userDataMatch[1];
          }
          return { file: execMatch[1], args: [HAPPY_EYEBALLS_TIMEOUT_FLAG, execMatch[2], ...args], env: cleanEnv };
        }
      }
    } catch {
    }
  }
  return { file, args, env: withHappyEyeballsEnv(baseEnv) };
}

function execFileAsync(
  file: string,
  args: readonly string[],
  opts: { readonly encoding: "utf8"; readonly timeout: number },
): Promise<{ readonly stdout: string; readonly stderr: string }> {
  const spec = resolveOrcaExecSpec(file, args);
  return new Promise((resolvePromise, reject) => {
    const child = execFile(
      spec.file,
      [...spec.args],
      { maxBuffer: 16 * 1024 * 1024, env: spec.env, ...opts },
      (err, stdout, stderr) => {
        if (err) {
          const enriched = err as Error & { stdout?: string; stderr?: string };
          if (enriched.stdout === undefined && stdout) enriched.stdout = String(stdout);
          if (enriched.stderr === undefined && stderr) enriched.stderr = String(stderr);
          reject(enriched);
        } else {
          resolvePromise({ stdout: String(stdout), stderr: String(stderr) });
        }
      },
    );
    child.stdin?.end();
  });
}

function isExecTimeoutError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as { killed?: boolean; signal?: string | null; code?: string | number | null };
  return Boolean(e.killed || e.code === "ETIMEDOUT" || e.signal === "SIGTERM" || e.signal === "SIGKILL");
}

function sanitizeExecMessage(message: string): string {
  const firstLine = message.split(/\r?\n/)[0]?.trim() ?? "";
  if (!firstLine) return "";
  const redacted = firstLine.startsWith("Command failed:")
    ? firstLine.replace(/(--(?:text|command)\s+)\S+/g, "$1<omitted>")
    : firstLine.replace(/(--(?:text|command)\s+)\S{80,}/g, "$1<omitted>");
  return redacted.length > 240 ? `${redacted.slice(0, 237)}...` : redacted;
}

function extractExecErrorDetail(err: unknown): string {
  if (!err || typeof err !== "object") return String(err);
  const e = err as {
    message?: string;
    stderr?: string | Buffer;
    stdout?: string | Buffer;
    killed?: boolean;
    signal?: string | null;
    code?: string | number | null;
  };
  const s = (v?: string | Buffer) =>
    typeof v === "string" ? v.trim() : Buffer.isBuffer(v) ? v.toString("utf8").trim() : "";
  const out = s(e.stdout);
  if (out.startsWith("{")) {
    try {
      const p = JSON.parse(out) as { error?: string | { message?: string; code?: string } };
      if (typeof p.error === "string" && p.error) return p.error;
      if (p.error && typeof p.error === "object" && typeof p.error.message === "string") {
        return p.error.code ? `${p.error.message} (${p.error.code})` : p.error.message;
      }
    } catch {
    }
  }
  const first = s(e.stderr).split(/\r?\n/).find((l) => l.trim().length > 0);
  if (first) return sanitizeExecMessage(first);
  if (isExecTimeoutError(e)) return `命令执行超时 (${e.signal ?? (typeof e.code === "string" ? e.code : "timeout")})`;
  return sanitizeExecMessage(typeof e.message === "string" ? e.message : "") || String(err);
}

async function runOrcaJsonAsync(
  orcaBin: string,
  args: readonly string[],
  timeoutMs: number,
): Promise<Record<string, unknown>> {
  const { stdout } = await execFileAsync(orcaBin, [...args, "--json"], { encoding: "utf8", timeout: timeoutMs });
  return JSON.parse(stdout) as Record<string, unknown>;
}

function orcaEnvironmentsFile(
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  home = homedir(),
): string {
  const customUserData = env["ORCA_USER_DATA_PATH"]?.trim();
  if (customUserData) return join(customUserData, "orca-environments.json");
  if (platform === "win32") return join(env["APPDATA"] ?? join(home, "AppData", "Roaming"), "orca", "orca-environments.json");
  if (platform === "darwin") return join(home, "Library", "Application Support", "orca", "orca-environments.json");
  return join(env["XDG_CONFIG_HOME"] ?? join(home, ".config"), "orca", "orca-environments.json");
}

export function environmentsConfigFingerprint(filePath = orcaEnvironmentsFile()): string | null {
  try {
    if (!existsSync(filePath)) return null;
    const parsed = JSON.parse(readFileSync(filePath, "utf8")) as {
      readonly environments?: ReadonlyArray<{
        readonly id?: unknown;
        readonly name?: unknown;
        readonly runtimeId?: unknown;
        readonly preferredEndpointId?: unknown;
        readonly endpoints?: ReadonlyArray<{ readonly endpoint?: unknown } | null>;
      } | null>;
    };
    if (!Array.isArray(parsed?.environments)) return null;
    const normalized = parsed.environments
      .filter((row): row is NonNullable<typeof row> => Boolean(row && typeof row === "object"))
      .map((row) => ({
        id: typeof row.id === "string" ? row.id.trim() : "",
        name: typeof row.name === "string" ? row.name.trim() : "",
        runtimeId: typeof row.runtimeId === "string" ? row.runtimeId.trim() : "",
        preferredEndpointId: typeof row.preferredEndpointId === "string" ? row.preferredEndpointId.trim() : "",
        endpoints: Array.isArray(row.endpoints)
          ? row.endpoints
              .map((e: { readonly endpoint?: unknown } | null) =>
                e && typeof e === "object" && typeof e.endpoint === "string" ? e.endpoint.trim() : "",
              )
              .filter(Boolean)
              .sort()
          : [],
      }))
      .sort((a, b) => a.id.localeCompare(b.id) || a.name.localeCompare(b.name));
    return createHash("sha256").update(JSON.stringify(normalized)).digest("hex");
  } catch {
    return null;
  }
}

export function readOrcaEnvironmentsFile(filePath = orcaEnvironmentsFile()): readonly OrcaEnvironmentRecord[] {
  try {
    if (!existsSync(filePath)) return [];
    const parsed = JSON.parse(readFileSync(filePath, "utf8")) as {
      readonly environments?: ReadonlyArray<Record<string, unknown>>;
    };
    if (!Array.isArray(parsed?.environments)) return [];
    const out: OrcaEnvironmentRecord[] = [];
    for (const row of parsed.environments) {
      if (!row || typeof row !== "object") continue;
      const name = trimOpt(row["name"]);
      if (!name) continue;
      const id = trimOpt(row["id"]);
      const runtimeId = trimOpt(row["runtimeId"]);
      out.push({ name, ...(id ? { id } : {}), ...(runtimeId ? { runtimeId } : {}) });
    }
    return out;
  } catch {
    return [];
  }
}

export function parseOrcaHostListJson(rawJson: string): readonly OrcaCliHostEntry[] {
  const parsed = JSON.parse(rawJson) as {
    readonly result?: {
      readonly hosts?: ReadonlyArray<{
        readonly kind?: string;
        readonly name?: string;
        readonly id?: string;
        readonly runtimeId?: string;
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
        ...(row.runtimeId ? { runtimeId: row.runtimeId } : {}),
        ...(row.platform ? { platform: row.platform } : {}),
      });
    }
  }
  return out;
}

export function activateSyncTerminals(): void {
  syncTransportDeactivated = false;
}

export async function clearSyncTerminals(
  opts: { readonly close?: boolean; readonly deactivate?: boolean; readonly timeoutMs?: number } = {},
): Promise<void> {
  syncTerminalEpoch += 1;
  if (opts.deactivate) syncTransportDeactivated = true;
  const closeTimeoutMs = opts.timeoutMs ?? (opts.deactivate ? 1_200 : 6_000);
  const deadline = Date.now() + closeTimeoutMs;
  const remaining = () => Math.max(50, deadline - Date.now());
  if (inFlightCreatePromises.size > 0) {
    const budget = opts.deactivate ? Math.min(Math.max(50, Math.floor(closeTimeoutMs / 2)), remaining()) : remaining();
    await withCallTimeout(Promise.all([...inFlightCreatePromises]), budget, "inFlightCreatePromises").catch(() => {});
  }
  const targets = new Map<string, InFlightSyncTerminal>();
  for (const [envName, h] of envSyncTerminals) {
    targets.set(h.handle, { envName, handle: h.handle, orcaBin: h.orcaBin, runJson: h.runJson });
  }
  for (const [h, info] of inFlightSyncTerminals) targets.set(h, info);
  const hostTargets = new Map<string, { readonly terminalId: string; readonly hostApi: HostApiBridge }>();
  for (const h of hostApiSyncTerminals.values()) {
    hostTargets.set(h.terminalId, { terminalId: h.terminalId, hostApi: h.hostApi });
  }
  for (const [tid, info] of inFlightHostApiTerminals) hostTargets.set(tid, info);
  envSyncTerminals.clear();
  hostApiSyncTerminals.clear();
  inFlightSyncTerminals.clear();
  inFlightHostApiTerminals.clear();
  if (opts.close !== false) {
    const closeBudget = remaining();
    await withCallTimeout(
      Promise.all([
        ...[...targets.values()].map((t) =>
          t.runJson(t.orcaBin, subTermArgs("close", t.envName, t.handle), closeBudget).catch(() => {}),
        ),
        ...[...hostTargets.values()].map((t) =>
          withCallTimeout(t.hostApi.call("terminal.close", { terminalId: t.terminalId }), closeBudget, "terminal.close").catch(() => {}),
        ),
        ...[...inFlightClosePromises],
      ]),
      closeBudget,
      "clearSyncTerminals",
    ).catch(() => {});
  }
}

export function closeSyncTerminalForEnv(envName: string): void {
  const h = envSyncTerminals.get(envName);
  if (h) {
    envSyncTerminals.delete(envName);
    trackClose(h.runJson(h.orcaBin, subTermArgs("close", envName, h.handle), 6_000));
  }
  const hh = hostApiSyncTerminals.get(envName);
  if (hh) {
    hostApiSyncTerminals.delete(envName);
    trackClose(withCallTimeout(hh.hostApi.call("terminal.close", { terminalId: hh.terminalId }), 6_000, "terminal.close"));
  }
}

export function invalidateHostApiWorkspaceCache(): void {
  hostApiWorkspaceCacheEpoch += 1;
}

export function clearOrcaEnvCaches(): void {
  cacheEpoch += 1;
  hostApiWorkspaceCacheEpoch += 1;
  cliHostsCache = null;
  envWorktreeCache.clear();
  envProjectSetupsCache.clear();
  envReposStale.clear();
}

export function invalidatePairedEnvRepos(envName?: string): void {
  hostApiWorkspaceCacheEpoch += 1;
  if (envName) {
    envReposStale.add(envName);
  } else {
    for (const k of envWorktreeCache.keys()) envReposStale.add(k);
    for (const k of envProjectSetupsCache.keys()) envReposStale.add(k);
  }
}

export function enqueueEnvCommand<T>(envName: string, fn: () => Promise<T>): Promise<T> {
  const next = (envCommandChains.get(envName) ?? Promise.resolve()).catch(() => {}).then(fn);
  const tail = next.then(() => undefined, () => undefined);
  envCommandChains.set(envName, tail);
  void tail.then(() => {
    if (envCommandChains.get(envName) === tail) envCommandChains.delete(envName);
  });
  return next;
}

export function mergeOrcaEnvironmentsIntoHosts(
  baseHosts: readonly OrcaCliHostEntry[],
  environments: readonly OrcaEnvironmentRecord[],
): OrcaCliHostEntry[] {
  const hosts = [...baseHosts];
  const indexByHostId = new Map<string, number>();
  const indexByEnvId = new Map<string, number>();
  for (let i = 0; i < hosts.length; i += 1) {
    const h = hosts[i]!;
    indexByHostId.set(h.hostId.toLowerCase(), i);
    if (h.envId) indexByEnvId.set(h.envId, i);
  }
  for (const env of environments) {
    const name = trimOpt(env?.name);
    if (!name) continue;
    const hostId = `${PAIRED_ENV_PREFIX}${name}`;
    const envId = trimOpt(env.id);
    const runtimeId = trimOpt(env.runtimeId);
    const existingIdx = indexByHostId.get(hostId.toLowerCase()) ?? (envId ? indexByEnvId.get(envId) : undefined);
    if (existingIdx !== undefined) {
      const prev = hosts[existingIdx]!;
      const merged: OrcaCliHostEntry = {
        ...prev,
        ...(envId && !prev.envId ? { envId } : {}),
        ...(runtimeId && !prev.runtimeId ? { runtimeId } : {}),
      };
      hosts[existingIdx] = merged;
      if (merged.envId) indexByEnvId.set(merged.envId, existingIdx);
      continue;
    }
    const nextIdx = hosts.length;
    indexByHostId.set(hostId.toLowerCase(), nextIdx);
    if (envId) indexByEnvId.set(envId, nextIdx);
    hosts.push({
      hostId,
      label: name,
      kind: "environment",
      envName: name,
      ...(envId ? { envId } : {}),
      ...(runtimeId ? { runtimeId } : {}),
    });
  }
  return hosts;
}

export async function discoverOrcaCliHostsAsync(
  orcaBin = resolveOrcaCliBin(),
  opts: { readonly force?: boolean } = {},
): Promise<CliHostsRes> {
  if (opts.force) cacheEpoch += 1;
  const stamp = environmentsConfigFingerprint();
  const epoch = cacheEpoch;
  if (
    !opts.force &&
    cliHostsCache &&
    cliHostsCache.epoch === epoch &&
    cliHostsCache.stamp === stamp &&
    Date.now() - cliHostsCache.atMs < CLI_HOSTS_CACHE_TTL_MS
  ) {
    return cliHostsCache.result;
  }
  try {
    const { stdout } = await execFileAsync(orcaBin, ["host", "list", "--json"], { encoding: "utf8", timeout: 6_000 });
    let hosts = [...parseOrcaHostListJson(stdout)];
    const fileEnvs = readOrcaEnvironmentsFile();
    if (fileEnvs.length > 0) hosts = mergeOrcaEnvironmentsIntoHosts(hosts, fileEnvs);
    if (fileEnvs.length === 0 || hosts.some((h) => h.kind === "environment" && (!h.runtimeId || !h.envId))) {
      try {
        const envRes = (await runOrcaJsonAsync(orcaBin, ["environment", "list"], 6_000)) as {
          readonly result?: { readonly environments?: readonly OrcaEnvironmentRecord[] };
        };
        hosts = mergeOrcaEnvironmentsIntoHosts(hosts, envRes.result?.environments ?? []);
      } catch {
      }
    }
    const result: CliHostsRes = { hosts };
    if (cacheEpoch === epoch && environmentsConfigFingerprint() === stamp) {
      cliHostsCache = { atMs: Date.now(), stamp, epoch, result };
    }
    return result;
  } catch (err) {
    return { hosts: [], error: extractExecErrorDetail(err) };
  }
}

export function normRepoPathKey(p: string): string {
  const trimmed = p.replace(/[\\/]+$/, "");
  const isWin = /^[A-Za-z]:[\\/]/.test(trimmed) || trimmed.startsWith("\\\\") || trimmed.startsWith("//");
  return isWin ? trimmed.replace(/\//g, "\\").toLowerCase() : trimmed;
}

function disambiguateRepoNames(items: readonly RepoOptionView[]): RepoOptionView[] {
  const counts = new Map<string, number>();
  for (const item of items) counts.set(item.name, (counts.get(item.name) ?? 0) + 1);
  return items.map((item) => {
    if ((counts.get(item.name) ?? 0) <= 1) return item;
    const parts = pathSegments(item.path);
    const parent = parts.length >= 2 ? parts[parts.length - 2]! : "";
    const leaf = parts[parts.length - 1] ?? "";
    const hint = parent && !/^(home|users|root|var|opt|tmp)$/i.test(parent) ? parent : leaf;
    return hint && hint.toLowerCase() !== item.name.toLowerCase() ? { ...item, name: `${item.name} (${hint})` } : item;
  });
}

export function normalizeProjectListToRepos(
  projects: ReadonlyArray<{
    readonly id?: string;
    readonly name?: string;
    readonly kind?: "git" | "folder" | string;
    readonly path?: string;
    readonly hidden?: boolean;
  }>,
): RepoOptionView[] {
  const seenPaths = new Set<string>();
  const seenIds = new Set<string>();
  const raw: RepoOptionView[] = [];
  for (const p of projects) {
    if (p.hidden === true || p.kind === "folder" || !p.path?.trim()) continue;
    const pathKey = normRepoPathKey(p.path);
    const idKey = p.id?.trim() ?? "";
    if (seenPaths.has(pathKey) || (idKey && seenIds.has(idKey))) continue;
    seenPaths.add(pathKey);
    if (idKey) seenIds.add(idKey);
    const name = p.name?.trim() || pathSegments(p.path).pop() || p.path;
    raw.push({ path: p.path, name });
  }
  return disambiguateRepoNames(raw);
}

export function inferWorktreeProjectName(w: {
  readonly path: string;
  readonly displayName?: string;
  readonly name?: string;
  readonly project?: string | null;
  readonly repoName?: string | null;
}): string {
  const explicit = (w.project ?? w.repoName ?? "").trim();
  if (explicit) return explicit;
  const nested = nestedWorktreeParent(w.path);
  if (nested) return nested;
  return (w.displayName ?? w.name ?? "").trim() || pathSegments(w.path).pop() || w.path;
}

export const isNestedWorktreePath = (p: string): boolean => nestedWorktreeParent(p).length > 0;

function worktreeRankForProject(w: { readonly path: string; readonly isMainWorktree?: boolean }, projectName: string): number {
  let score = 0;
  if (w.isMainWorktree === true) score -= 1000;
  if (!isNestedWorktreePath(w.path)) score -= 200;
  if ((pathSegments(w.path).pop() ?? "").toLowerCase() === projectName.toLowerCase()) score -= 50;
  return score + Math.min(w.path.length, 400) / 1000;
}

function extractRepoIdFromWorkspaceId(id?: string): string {
  if (!id) return "";
  const sep = id.indexOf("::");
  return sep > 0 ? id.slice(0, sep).trim() : "";
}

function parentDirOfPath(p: string): string {
  const trimmed = p.replace(/[\\/]+$/, "");
  const lastSep = Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\"));
  return lastSep > 0 ? trimmed.slice(0, lastSep) : "";
}

function dedupeAliasPaths(primaryPath: string, candidates: readonly string[]): readonly string[] | undefined {
  const seen = new Set<string>([normRepoPathKey(primaryPath)]);
  const out: string[] = [];
  for (const c of candidates) {
    if (!c?.trim()) continue;
    const k = normRepoPathKey(c);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(c);
  }
  return out.length > 0 ? out : undefined;
}

export function collapseWorktreesToProjects(
  worktrees: ReadonlyArray<{
    readonly id?: string;
    readonly path: string;
    readonly displayName?: string;
    readonly name?: string;
    readonly project?: string | null;
    readonly projectId?: string | null;
    readonly repoId?: string | null;
    readonly repoName?: string | null;
    readonly isMainWorktree?: boolean;
  }>,
  opts: { readonly resolvePrimaryRoot?: (path: string) => string | null } = {},
): RepoOptionView[] {
  const projectIdByRepoId = new Map<string, string>();
  for (const w of worktrees) {
    const repoId = (w.repoId ?? "").trim() || extractRepoIdFromWorkspaceId(w.id);
    const projectId = (w.projectId ?? "").trim();
    if (repoId && projectId && !projectIdByRepoId.has(repoId)) projectIdByRepoId.set(repoId, projectId);
  }

  interface GroupAcc {
    explicitName: string;
    nestedProjectName: string;
    confirmedPrimaryPath: string | null;
    best: { readonly path: string; readonly rank: number; readonly fallbackName: string };
    readonly memberPaths: string[];
  }
  const groups = new Map<string, GroupAcc>();
  const order: string[] = [];

  for (const w of worktrees) {
    if (!w.path?.trim()) continue;
    const repoId = (w.repoId ?? "").trim() || extractRepoIdFromWorkspaceId(w.id);
    const projectId = (w.projectId ?? "").trim();
    const canonicalId = projectId || (repoId ? (projectIdByRepoId.get(repoId) ?? repoId) : "");
    const explicitName = (w.project ?? w.repoName ?? "").trim();
    const parts = pathSegments(w.path);
    const leaf = parts[parts.length - 1] || w.path;
    const parent = parts.length >= 2 ? parts[parts.length - 2]! : "";
    const nestedProjectName = nestedWorktreeParent(w.path);
    const fallbackName = explicitName || nestedProjectName || leaf || (w.displayName ?? w.name ?? "").trim();
    const localPrimary = opts.resolvePrimaryRoot ? opts.resolvePrimaryRoot(w.path) : null;

    let key: string;
    if (canonicalId) key = `id:${canonicalId}`;
    else if (localPrimary) key = `path:${normRepoPathKey(localPrimary)}`;
    else {
      const parentDir = parentDirOfPath(w.path);
      const parentMatchesExplicit = Boolean(
        parentDir && explicitName && parent.toLowerCase() === explicitName.toLowerCase() && leaf.toLowerCase() !== explicitName.toLowerCase(),
      );
      key = parentDir && (nestedProjectName || parentMatchesExplicit) ? `parent:${normRepoPathKey(parentDir)}` : `path:${normRepoPathKey(w.path)}`;
    }

    const rank = worktreeRankForProject(w, explicitName || nestedProjectName || leaf);
    const existing = groups.get(key);
    if (!existing) {
      groups.set(key, {
        explicitName,
        nestedProjectName,
        confirmedPrimaryPath: localPrimary ?? null,
        best: { path: w.path, rank, fallbackName },
        memberPaths: [w.path],
      });
      order.push(key);
    } else {
      existing.memberPaths.push(w.path);
      if (!existing.explicitName && explicitName) existing.explicitName = explicitName;
      if (!existing.nestedProjectName && nestedProjectName) existing.nestedProjectName = nestedProjectName;
      if (!existing.confirmedPrimaryPath && localPrimary) existing.confirmedPrimaryPath = localPrimary;
      if (rank < existing.best.rank) existing.best = { path: w.path, rank, fallbackName };
    }
  }

  const mergedByPrimaryKey = new Map<
    string,
    {
      readonly path: string;
      explicitName: string;
      nestedProjectName: string;
      fallbackName: string;
      readonly memberPaths: string[];
    }
  >();
  const mergedOrder: string[] = [];
  for (const k of order) {
    const g = groups.get(k)!;
    const confirmedKey = g.confirmedPrimaryPath ? normRepoPathKey(g.confirmedPrimaryPath) : null;
    const primaryPath =
      (confirmedKey ? g.memberPaths.find((p) => normRepoPathKey(p) === confirmedKey) : undefined) ??
      g.confirmedPrimaryPath ??
      g.best.path;
    const primaryKey = normRepoPathKey(primaryPath);
    const existing = mergedByPrimaryKey.get(primaryKey);
    if (!existing) {
      mergedByPrimaryKey.set(primaryKey, {
        path: primaryPath,
        explicitName: g.explicitName,
        nestedProjectName: g.nestedProjectName,
        fallbackName: g.best.fallbackName,
        memberPaths: [...g.memberPaths],
      });
      mergedOrder.push(primaryKey);
    } else {
      existing.memberPaths.push(...g.memberPaths);
      if (!existing.explicitName && g.explicitName) existing.explicitName = g.explicitName;
      if (!existing.nestedProjectName && g.nestedProjectName) existing.nestedProjectName = g.nestedProjectName;
    }
  }

  return disambiguateRepoNames(
    mergedOrder.map((pk) => {
      const g = mergedByPrimaryKey.get(pk)!;
      const name = g.explicitName || g.nestedProjectName || pathSegments(g.path).pop() || g.path || g.fallbackName;
      const aliasPaths = dedupeAliasPaths(g.path, g.memberPaths);
      return { path: g.path, name, ...(aliasPaths ? { aliasPaths } : {}) };
    }),
  );
}

export function reconcileActiveRepoIntoProjects(
  repos: readonly RepoOptionView[],
  effectiveRepo: string | null,
  opts: {
    readonly activePolicyRepoPath?: string | null;
    readonly activeRepoOverride?: boolean | undefined;
    readonly coveredPaths?: ReadonlySet<string>;
    readonly hiddenPaths?: ReadonlySet<string>;
    readonly ambiguousNames?: ReadonlySet<string>;
  } = {},
): RepoOptionView[] {
  const visibleRepos = opts.hiddenPaths?.size
    ? repos.filter((r) => !opts.hiddenPaths!.has(normRepoPathKey(r.path)))
    : [...repos];
  if (!effectiveRepo?.trim()) return visibleRepos;
  const normEff = normRepoPathKey(effectiveRepo);
  if (opts.hiddenPaths?.has(normEff)) return visibleRepos;

  const matchesPolicyPath = (rootPath: string, policyPath: string | null | undefined): boolean => {
    if (!policyPath?.trim()) return false;
    const normPol = normRepoPathKey(policyPath);
    const normRoot = normRepoPathKey(rootPath);
    return normPol === normRoot || normPol.startsWith(`${normRoot}/`) || normPol.startsWith(`${normRoot}\\`);
  };

  let matchIdx = visibleRepos.findIndex(
    (r) => normRepoPathKey(r.path) === normEff || r.aliasPaths?.some((a) => normRepoPathKey(a) === normEff),
  );
  if (matchIdx === -1 && isNestedWorktreePath(effectiveRepo)) {
    const inferred = inferWorktreeProjectName({ path: effectiveRepo }).toLowerCase();
    if (!opts.ambiguousNames?.has(inferred)) {
      const cands = visibleRepos
        .map((r, i) => (r.name.toLowerCase() === inferred || (pathSegments(r.path).pop() ?? "").toLowerCase() === inferred ? i : -1))
        .filter((i) => i >= 0);
      if (cands.length === 1) matchIdx = cands[0]!;
    }
  }
  if (matchIdx === -1 && opts.activePolicyRepoPath?.trim()) {
    const normActivePol = normRepoPathKey(opts.activePolicyRepoPath);
    const cands = visibleRepos
      .map((r, i) => (normRepoPathKey(`${r.path.replace(/[\\/]+$/, "")}/.owlgate/policy.yaml`) === normActivePol ? i : -1))
      .filter((i) => i >= 0);
    if (cands.length === 1) matchIdx = cands[0]!;
  }

  if (matchIdx >= 0) {
    return visibleRepos.map((r, i) => {
      if (i !== matchIdx) return r;
      const childOwnsOwnPolicy = normRepoPathKey(r.path) !== normEff && matchesPolicyPath(effectiveRepo, opts.activePolicyRepoPath);
      const nextPath = childOwnsOwnPolicy ? effectiveRepo : r.path;
      const nextAliases = dedupeAliasPaths(nextPath, [...(r.aliasPaths ?? []), r.path, effectiveRepo]);
      const overrideApplies =
        opts.activeRepoOverride !== undefined &&
        (normRepoPathKey(nextPath) === normEff || !opts.activePolicyRepoPath || matchesPolicyPath(nextPath, opts.activePolicyRepoPath));
      return {
        ...r,
        path: nextPath,
        ...(nextAliases ? { aliasPaths: nextAliases } : {}),
        ...(overrideApplies ? { hasOverride: opts.activeRepoOverride } : {}),
      };
    });
  }
  if (opts.coveredPaths?.has(normEff)) return visibleRepos;
  return [
    {
      path: effectiveRepo,
      name: pathSegments(effectiveRepo).pop() || effectiveRepo,
      ...(opts.activeRepoOverride !== undefined ? { hasOverride: opts.activeRepoOverride } : {}),
    },
    ...visibleRepos,
  ];
}

function parsePairedEnvWorktrees(
  parsed: {
    readonly result?: {
      readonly worktrees?: ReadonlyArray<{
        readonly id?: string;
        readonly path?: string;
        readonly kind?: "git" | "folder" | string;
        readonly projectKind?: "git" | "folder" | string;
        readonly isArchived?: boolean;
        readonly isMainWorktree?: boolean;
        readonly displayName?: string;
        readonly project?: string | null;
        readonly projectId?: string | null;
        readonly repoId?: string | null;
        readonly repoName?: string | null;
        readonly branch?: string | null;
      }>;
    };
  },
  stamp: string | null,
): PersistedEnvWorktree | null {
  const wts = parsed?.result?.worktrees ?? [];
  const active = wts.filter((w) => w.id && w.path && !w.isArchived);
  const target = active.find((w) => w.kind !== "folder" && w.projectKind !== "folder") ?? active[0] ?? wts.find((w) => w.id);
  if (!target?.id) return null;
  const seen = new Set<string>();
  const hiddenPaths: string[] = [];
  const projectWorktrees: PersistedEnvWorktreeEntry[] = [];
  const deduped: Array<Parameters<typeof collapseWorktreesToProjects>[0][number]> = [];
  for (const w of active) {
    if (!w.path || seen.has(w.path)) continue;
    seen.add(w.path);
    if (w.kind === "folder" || w.projectKind === "folder") {
      hiddenPaths.push(w.path);
      continue;
    }
    projectWorktrees.push({
      path: w.path,
      ...(w.project !== undefined ? { project: w.project } : {}),
      ...(w.projectId !== undefined ? { projectId: w.projectId } : {}),
      ...(w.repoId !== undefined ? { repoId: w.repoId } : {}),
    });
    deduped.push({ ...w, path: w.path });
  }
  const worktrees: PairedEnvWorktreeEntry[] = [];
  const seenWtIds = new Set<string>();
  for (const w of wts) {
    if (!w.id || !w.path || seenWtIds.has(w.id)) continue;
    seenWtIds.add(w.id);
    worktrees.push({
      id: w.id,
      repoId: extractRepoIdFromWorktreeId(w.id) ?? ((w.repoId ?? "").trim() || null),
      path: w.path,
      ...(w.displayName ? { displayName: w.displayName } : {}),
      ...(w.branch !== undefined ? { branch: w.branch } : {}),
    });
  }
  return {
    selector: `id:${target.id}`,
    isWindows: Boolean(target.path && /^[A-Za-z]:[\\/]/.test(target.path)),
    repos: collapseWorktreesToProjects(deduped),
    ...(hiddenPaths.length > 0 ? { hiddenPaths } : {}),
    projectWorktrees,
    worktrees,
    stamp,
  };
}

async function resolvePairedEnvWorktreeAsync(
  orcaBin: string,
  envName: string,
  runJson: RunOrcaJsonFn = runOrcaJsonAsync,
  refreshRepos = false,
  onWorktrees?: (envName: string, worktrees: readonly PairedEnvWorktreeEntry[]) => void,
): Promise<PersistedEnvWorktree | null> {
  const stamp = environmentsConfigFingerprint();
  const cached = envWorktreeCache.get(envName);
  if (!refreshRepos && cached?.selector && (stamp === null || cached.stamp === stamp)) {
    if (cached.worktrees.length > 0) onWorktrees?.(envName, cached.worktrees);
    return cached;
  }
  try {
    const raw = (await runJson(orcaBin, ["worktree", "list", "--environment", envName], 10_000)) as Parameters<
      typeof parsePairedEnvWorktrees
    >[0] & { readonly ok?: boolean };
    const info = parsePairedEnvWorktrees(raw, stamp);
    if (info) {
      const worktrees = raw?.result?.worktrees ?? [];
      const keepSel = Boolean(cached && refreshRepos && worktrees.some((w) => w?.id && `id:${w.id}` === cached.selector));
      const next = keepSel ? { ...info, selector: cached!.selector, isWindows: cached!.isWindows } : info;
      envWorktreeCache.set(envName, next);
      if (next.worktrees.length > 0) onWorktrees?.(envName, next.worktrees);
      return next;
    }
    if (raw?.ok !== false && Array.isArray(raw?.result?.worktrees)) {
      envWorktreeCache.delete(envName);
      return null;
    }
    return refreshRepos ? (cached ?? null) : null;
  } catch {
    return refreshRepos ? (cached ?? null) : null;
  }
}

function matchesPairedHostIdByExactId(rawHostId: string | null | undefined, envId?: string | null, runtimeId?: string | null): boolean {
  const raw = (rawHostId ?? "").trim();
  if (!raw || raw === "local") return false;
  return [runtimeId, envId].some((c) => {
    const id = (c ?? "").trim();
    return Boolean(id) && (raw === `runtime:${id}` || raw === `env:${id}` || raw === id);
  });
}

function matchesPairedHostIdByName(rawHostId: string | null | undefined, envName: string, allowSsh = true): boolean {
  const raw = (rawHostId ?? "").trim().toLowerCase();
  const envLow = envName.trim().toLowerCase();
  if (!raw || !envLow || raw === "local") return false;
  return raw === `env:${envLow}` || raw === `runtime:${envLow}` || raw === envLow || (allowSsh && raw === `ssh:${envLow}`);
}

async function withCallTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  const ms = Math.max(50, Math.round(timeoutMs));
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
        if (typeof timer === "object" && timer !== null && "unref" in timer) (timer as { unref?: () => void }).unref?.();
      }),
    ]);
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}

export function isReadOnlyRemoteArgs(args: readonly string[]): boolean {
  const [cmd = "", sub = ""] = args;
  return (
    cmd === "status" ||
    cmd === "version" ||
    (cmd === "policy" && sub === "test") ||
    (cmd === "config" && (sub === "show" || sub === "path"))
  );
}

function isPairedHostApiWorkspaceHost(rawHostId: string | null | undefined): boolean {
  const h = (rawHostId ?? "").trim().toLowerCase();
  if (!h || h === "local") return false;
  if (h.startsWith("ssh:")) return false;
  return true;
}

function summarizeRowHostIds(rows: readonly { readonly hostId?: string | null }[]): string {
  const counts = new Map<string, number>();
  for (const r of rows) {
    const key = (r.hostId ?? "").trim() || "local";
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return Array.from(counts.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([k, n]) => `${k}:${n}`)
    .join(", ");
}

type NoPairedCache = WeakMap<HostApiBridge, { readonly epoch: number; readonly hostIdsSummary: string; logged: boolean }>;

async function fetchHostApiMatchedRows<T extends { readonly hostId?: string | null }>(opts: {
  readonly hostApi: HostApiBridge;
  readonly cache: WeakMap<HostApiBridge, CachedHostList<T>>;
  readonly noPairedCache: NoPairedCache;
  readonly method: "workspace.list" | "project.list";
  readonly listKey: "workspaces" | "projects";
  readonly isValid: (row: T) => boolean;
  readonly envName: string;
  readonly envId?: string | null | undefined;
  readonly runtimeId?: string | null | undefined;
  readonly timeoutMs: number;
  readonly force?: boolean | undefined;
  readonly markShortCircuitLogged?: boolean | undefined;
}): Promise<
  | { readonly matched: readonly T[]; readonly shortCircuited?: false }
  | { readonly matched: readonly []; readonly shortCircuited: true; readonly firstShortCircuit: boolean; readonly hostIdsSummary: string }
> {
  const consumeShortCircuit = () => {
    const entry = opts.noPairedCache.get(opts.hostApi);
    if (!entry || entry.epoch !== hostApiWorkspaceCacheEpoch) return null;
    const first = !entry.logged;
    if (opts.markShortCircuitLogged) entry.logged = true;
    return {
      matched: [] as const,
      shortCircuited: true as const,
      firstShortCircuit: first,
      hostIdsSummary: entry.hostIdsSummary,
    };
  };
  if (!opts.force) {
    const existing = consumeShortCircuit();
    if (existing) return existing;
  }
  const hasExplicitId = Boolean((opts.envId ?? "").trim() || (opts.runtimeId ?? "").trim());
  const match = (rows: readonly T[]) => {
    const exact = hasExplicitId
      ? rows.filter((r) => matchesPairedHostIdByExactId(r.hostId, opts.envId, opts.runtimeId))
      : [];
    return exact.length > 0
      ? exact
      : rows.filter((r) => matchesPairedHostIdByName(r.hostId, opts.envName, !hasExplicitId));
  };
  const fetchFresh = async (): Promise<readonly T[]> => {
    const epochBefore = hostApiWorkspaceCacheEpoch;
    const listed = (await withCallTimeout(
      opts.hostApi.call(opts.method, {}),
      opts.timeoutMs,
      opts.method,
    )) as Record<string, readonly T[] | undefined> | null;
    const rows = (listed?.[opts.listKey] ?? []).filter(opts.isValid);
    if (hostApiWorkspaceCacheEpoch === epochBefore) {
      opts.cache.set(opts.hostApi, { epoch: epochBefore, atMs: Date.now(), rows });
      if (rows.length > 0 && !rows.some((r) => isPairedHostApiWorkspaceHost(r.hostId))) {
        opts.noPairedCache.set(opts.hostApi, {
          epoch: epochBefore,
          hostIdsSummary: summarizeRowHostIds(rows),
          logged: false,
        });
      } else {
        opts.noPairedCache.delete(opts.hostApi);
      }
    }
    return rows;
  };
  const cached = !opts.force ? opts.cache.get(opts.hostApi) : undefined;
  const cacheValid = Boolean(
    cached &&
      cached.epoch === hostApiWorkspaceCacheEpoch &&
      Date.now() - cached.atMs < HOST_API_WORKSPACES_TTL_MS,
  );
  const initialRows = cacheValid ? cached!.rows : await fetchFresh();
  const afterInitial = consumeShortCircuit();
  if (afterInitial) return afterInitial;
  let matched = match(initialRows);
  if (matched.length === 0 && cacheValid) {
    const refreshed = await fetchFresh();
    const afterRefresh = consumeShortCircuit();
    if (afterRefresh) return afterRefresh;
    matched = match(refreshed);
  }
  return { matched };
}

export function enrichProjectsWithWorktrees(
  projects: ReadonlyArray<{
    readonly id?: string;
    readonly name?: string;
    readonly kind?: string;
    readonly path?: string;
    readonly hidden?: boolean;
  }>,
  worktrees: readonly { readonly path?: string; readonly projectId?: string | null; readonly project?: string | null }[],
  opts: {
    readonly extraHiddenPaths?: readonly string[];
    readonly isInvalidWorktree?: (path: string) => boolean;
    readonly resolvePrimaryRoot?: (path: string) => string | null;
  } = {},
): {
  readonly repos: readonly RepoOptionView[];
  readonly hiddenPaths: readonly string[];
  readonly ambiguousNames: readonly string[];
  readonly coveredPaths: ReadonlySet<string>;
} {
  const rawName = (p: { readonly name?: string; readonly path?: string }) =>
    p.name?.trim().toLowerCase() || (p.path ? (pathSegments(p.path).pop() ?? "").toLowerCase() : "");
  const nameCounts = new Map<string, number>();
  for (const p of projects) {
    const rn = rawName(p);
    if (rn) nameCounts.set(rn, (nameCounts.get(rn) ?? 0) + 1);
  }
  const hiddenIds = new Set<string>();
  const hiddenUniqueNames = new Set<string>();
  const hiddenPathsRaw: string[] = [];
  const seenHiddenKeys = new Set<string>();
  const coveredPaths = new Set<string>();
  const addHidden = (rawPath: string | undefined) => {
    if (!rawPath?.trim()) return;
    const k = normRepoPathKey(rawPath);
    if (!k) return;
    coveredPaths.add(k);
    if (seenHiddenKeys.has(k)) return;
    seenHiddenKeys.add(k);
    hiddenPathsRaw.push(rawPath);
  };
  const idByPath = new Map<string, string>();
  const uniqueNameByPath = new Map<string, string>();
  for (const p of projects) {
    const rn = rawName(p);
    const isUnique = Boolean(rn && nameCounts.get(rn) === 1);
    const pid = (p.id ?? "").trim();
    if (p.hidden === true || p.kind === "folder") {
      if (pid) hiddenIds.add(pid);
      addHidden(p.path);
      if (isUnique) hiddenUniqueNames.add(rn);
    } else if (p.path) {
      const pk = normRepoPathKey(p.path);
      if (pk) coveredPaths.add(pk);
      if (pid) idByPath.set(pk, pid);
      if (isUnique) uniqueNameByPath.set(pk, rn);
    }
  }
  for (const hp of opts.extraHiddenPaths ?? []) addHidden(hp);

  const wsByProjectId = new Map<string, string[]>();
  const wsByPrimaryNorm = new Map<string, string[]>();
  const wsByUniqueName = new Map<string, string[]>();
  const pushTo = (map: Map<string, string[]>, key: string, val: string) => {
    const list = map.get(key) ?? [];
    list.push(val);
    map.set(key, list);
  };
  for (const w of worktrees) {
    if (!w.path) continue;
    if (opts.isInvalidWorktree?.(w.path)) {
      addHidden(w.path);
      continue;
    }
    const normW = normRepoPathKey(w.path);
    const pid = (w.projectId ?? "").trim();
    const primary = opts.resolvePrimaryRoot ? opts.resolvePrimaryRoot(w.path) : null;
    const normPrimary = primary ? normRepoPathKey(primary) : "";
    const explicitPname = (w.project ?? "").trim().toLowerCase();
    const effectiveName =
      explicitPname || (!pid && !normPrimary && isNestedWorktreePath(w.path) ? inferWorktreeProjectName({ path: w.path }).toLowerCase() : "");
    if (
      (pid && hiddenIds.has(pid)) ||
      (normPrimary && seenHiddenKeys.has(normPrimary)) ||
      seenHiddenKeys.has(normW) ||
      (!pid && !normPrimary && effectiveName && hiddenUniqueNames.has(effectiveName))
    ) {
      addHidden(w.path);
      continue;
    }
    if (pid) pushTo(wsByProjectId, pid, w.path);
    if (normPrimary) pushTo(wsByPrimaryNorm, normPrimary, w.path);
    if (!pid && !normPrimary && effectiveName && nameCounts.get(effectiveName) === 1) {
      pushTo(wsByUniqueName, effectiveName, w.path);
    }
  }

  const baseRepos = normalizeProjectListToRepos(projects);
  const repos = baseRepos.map((r) => {
    const rk = normRepoPathKey(r.path);
    const pid = idByPath.get(rk);
    const uniqueName = uniqueNameByPath.get(rk);
    const aliases = dedupeAliasPaths(r.path, [
      ...(r.aliasPaths ?? []),
      ...(pid ? (wsByProjectId.get(pid) ?? []) : []),
      ...(rk ? (wsByPrimaryNorm.get(rk) ?? []) : []),
      ...(uniqueName ? (wsByUniqueName.get(uniqueName) ?? []) : []),
    ]);
    for (const a of aliases ?? []) {
      const na = normRepoPathKey(a);
      if (na) coveredPaths.add(na);
    }
    return aliases ? { ...r, aliasPaths: aliases } : r;
  });
  const ambiguousNames = Array.from(nameCounts.entries())
    .filter(([, count]) => count > 1)
    .map(([name]) => name);
  return { repos, hiddenPaths: hiddenPathsRaw, ambiguousNames, coveredPaths };
}

const fetchHostApiWorkspaces = (
  hostApi: HostApiBridge,
  envName: string,
  envId: string | null | undefined,
  timeoutMs: number,
  opts: { readonly runtimeId?: string | null; readonly force?: boolean; readonly markShortCircuitLogged?: boolean },
) =>
  fetchHostApiMatchedRows({
    hostApi,
    cache: hostApiWorkspaceCache,
    noPairedCache: hostApiNoPairedWorkspaces,
    method: "workspace.list",
    listKey: "workspaces",
    isValid: (w) => Boolean(w?.id && w.path),
    envName,
    envId,
    runtimeId: opts.runtimeId,
    timeoutMs,
    force: opts.force,
    markShortCircuitLogged: opts.markShortCircuitLogged,
  });

export async function resolvePairedEnvViaHostApi(
  hostApi: HostApiBridge,
  envName: string,
  envId?: string | null,
  timeoutMs = 10_000,
  opts: { readonly runtimeId?: string | null; readonly force?: boolean } = {},
): Promise<
  | { readonly ok: true; readonly wt: HostApiPairedWorktree }
  | { readonly ok: false; readonly reason: string; readonly shortCircuited?: boolean; readonly firstShortCircuit?: boolean }
> {
  if (hostApi.has && !hostApi.has("workspace.list")) return { ok: false, reason: "workspace.list not supported by host" };
  try {
    const fetched = await fetchHostApiWorkspaces(hostApi, envName, envId, timeoutMs, {
      ...opts,
      markShortCircuitLogged: true,
    });
    if (fetched.shortCircuited) {
      return {
        ok: false,
        reason: `workspace.list has no paired host workspaces (hostIds: ${fetched.hostIdsSummary})`,
        shortCircuited: true,
        firstShortCircuit: fetched.firstShortCircuit,
      };
    }
    const { matched } = fetched;
    if (matched.length === 0) return { ok: false, reason: `workspace.list returned no workspaces for ${envName}` };
    const parsed = parsePairedEnvWorktrees(
      {
        result: {
          worktrees: matched.map((w) => ({
            ...w,
            id: w.id!,
            path: w.path!,
            ...(w.name ? { displayName: w.name } : {}),
            project: w.project ?? null,
            branch: w.branch ?? null,
          })),
        },
      },
      null,
    );
    if (!parsed) return { ok: false, reason: `workspace.list workspaces for ${envName} missing id/path` };
    return { ok: true, wt: { ...parsed, workspaceId: parsed.selector.replace(/^id:/, "") } };
  } catch (err) {
    return { ok: false, reason: `workspace.list failed: ${extractExecErrorDetail(err)}` };
  }
}

export async function listPairedEnvProjectsViaHostApi(
  hostApi: HostApiBridge,
  envName: string,
  envId?: string | null,
  timeoutMs = 10_000,
  opts: { readonly runtimeId?: string | null; readonly force?: boolean } = {},
): Promise<
  | {
      readonly ok: true;
      readonly repos: readonly RepoOptionView[];
      readonly hiddenPaths: readonly string[];
      readonly ambiguousNames: readonly string[];
      readonly worktrees: readonly PairedEnvWorktreeEntry[];
      readonly authoritative: boolean;
    }
  | { readonly ok: false; readonly reason: string }
> {
  if (hostApi.has && !hostApi.has("project.list")) return { ok: false, reason: "project.list not supported by host" };
  try {
    const fetched = await fetchHostApiMatchedRows({
      hostApi,
      cache: hostApiProjectCache,
      noPairedCache: hostApiNoPairedProjects,
      method: "project.list",
      listKey: "projects",
      isValid: (p) => Boolean(p?.path),
      envName,
      envId,
      runtimeId: opts.runtimeId,
      timeoutMs,
      force: opts.force,
    });
    if (fetched.shortCircuited) return { ok: false, reason: "project.list has no paired host projects" };
    const { matched } = fetched;
    if (matched.length === 0) return { ok: false, reason: `project.list returned no projects for ${envName}` };
    let hostWorkspaces: readonly HostApiWorkspaceRow[] = [];
    if (!hostApi.has || hostApi.has("workspace.list")) {
      hostWorkspaces = (await fetchHostApiWorkspaces(hostApi, envName, envId, timeoutMs, opts).catch(() => ({ matched: [] as const }))).matched;
    }
    const { repos, hiddenPaths, ambiguousNames } = enrichProjectsWithWorktrees(matched, hostWorkspaces);
    const worktrees: PairedEnvWorktreeEntry[] = [];
    const seenWtIds = new Set<string>();
    for (const w of hostWorkspaces) {
      if (!w.id || !w.path || seenWtIds.has(w.id)) continue;
      seenWtIds.add(w.id);
      worktrees.push({
        id: w.id,
        repoId: (w.repoId ?? "").trim() || extractRepoIdFromWorktreeId(w.id),
        path: w.path,
        ...(w.name ? { displayName: w.name } : {}),
        ...(w.branch !== undefined ? { branch: w.branch } : {}),
      });
    }
    return { ok: true, repos, hiddenPaths, ambiguousNames, worktrees, authoritative: true };
  } catch (err) {
    return { ok: false, reason: `project.list failed: ${extractExecErrorDetail(err)}` };
  }
}

export async function listPairedEnvWorktreesAsync(
  envName: string,
  orcaBin = resolveOrcaCliBin(),
  runJson: RunOrcaJsonFn = runOrcaJsonAsync,
  hostCtx: HostApiRemoteContext = {},
  opts: { readonly force?: boolean } = {},
): Promise<readonly PairedEnvWorktreeEntry[]> {
  if (hostCtx.hostApi) {
    const viaHost = await resolvePairedEnvViaHostApi(hostCtx.hostApi, envName, hostCtx.envId, 10_000, {
      runtimeId: hostCtx.runtimeId ?? null,
      ...(opts.force ? { force: true } : {}),
    });
    if (viaHost.ok) {
      if (viaHost.wt.worktrees.length > 0) hostCtx.onWorktrees?.(envName, viaHost.wt.worktrees);
      return viaHost.wt.worktrees;
    }
  }
  const refresh = Boolean(opts.force) || envReposStale.delete(envName);
  return (await resolvePairedEnvWorktreeAsync(orcaBin, envName, runJson, refresh, hostCtx.onWorktrees))?.worktrees ?? [];
}

export async function listPairedEnvReposWithMetaAsync(
  envName: string,
  orcaBin = resolveOrcaCliBin(),
  runJson: RunOrcaJsonFn = runOrcaJsonAsync,
  hostCtx: HostApiRemoteContext = {},
): Promise<{
  readonly repos: readonly RepoOptionView[];
  readonly hiddenPaths: readonly string[];
  readonly ambiguousNames: readonly string[];
  readonly fromWorkspaceFallback: boolean;
}> {
  if (hostCtx.hostApi) {
    const viaProjects = await listPairedEnvProjectsViaHostApi(hostCtx.hostApi, envName, hostCtx.envId, 10_000, {
      runtimeId: hostCtx.runtimeId ?? null,
    });
    if (viaProjects.ok && viaProjects.authoritative) {
      if (viaProjects.worktrees.length > 0) hostCtx.onWorktrees?.(envName, viaProjects.worktrees);
      return {
        repos: viaProjects.repos,
        hiddenPaths: viaProjects.hiddenPaths,
        ambiguousNames: viaProjects.ambiguousNames,
        fromWorkspaceFallback: false,
      };
    }
    const viaHost = await resolvePairedEnvViaHostApi(hostCtx.hostApi, envName, hostCtx.envId, 10_000, {
      runtimeId: hostCtx.runtimeId ?? null,
    });
    if (viaHost.ok) {
      if (viaHost.wt.worktrees.length > 0) hostCtx.onWorktrees?.(envName, viaHost.wt.worktrees);
      return { repos: viaHost.wt.repos, hiddenPaths: viaHost.wt.hiddenPaths ?? [], ambiguousNames: [], fromWorkspaceFallback: true };
    }
  }
  const refresh = envReposStale.delete(envName);
  const stamp = environmentsConfigFingerprint();
  const cachedMeta = !refresh ? envProjectSetupsCache.get(envName) : undefined;
  if (cachedMeta && (stamp === null || cachedMeta.stamp === stamp)) {
    const cachedWt = envWorktreeCache.get(envName);
    if (cachedWt && cachedWt.worktrees.length > 0) {
      hostCtx.onWorktrees?.(envName, cachedWt.worktrees);
    }
    return {
      repos: cachedMeta.repos,
      hiddenPaths: cachedMeta.hiddenPaths,
      ambiguousNames: cachedMeta.ambiguousNames,
      fromWorkspaceFallback: cachedMeta.fromWorkspaceFallback,
    };
  }
  try {
    const setupRaw = (await runJson(orcaBin, ["project", "setups", "--environment", envName], 10_000)) as {
      readonly result?: {
        readonly setups?: ReadonlyArray<{
          readonly id?: string;
          readonly projectId?: string;
          readonly hostId?: string | null;
          readonly path?: string;
          readonly displayName?: string;
          readonly kind?: string;
          readonly projectKind?: string;
          readonly hidden?: boolean;
          readonly setupState?: string;
        }>;
      };
    };
    const setups = (setupRaw?.result?.setups ?? []).filter(
      (s) => Boolean(s?.path) && (!s.hostId || s.hostId === "local") && s.setupState !== "missing",
    );
    if (setups.length > 0) {
      const wtInfo = await resolvePairedEnvWorktreeAsync(orcaBin, envName, runJson, refresh, hostCtx.onWorktrees);
      const normalizedProjects = setups.map((s) => ({
        ...(s.projectId || s.id ? { id: s.projectId ?? s.id! } : {}),
        ...(s.displayName ? { name: s.displayName } : {}),
        ...(s.kind || s.projectKind ? { kind: s.kind ?? s.projectKind! } : {}),
        ...(s.hidden !== undefined ? { hidden: s.hidden } : {}),
        ...(s.path ? { path: s.path } : {}),
      }));
      const { repos, hiddenPaths, ambiguousNames } = enrichProjectsWithWorktrees(
        normalizedProjects,
        wtInfo?.projectWorktrees ?? [],
        { extraHiddenPaths: wtInfo?.hiddenPaths ?? [] },
      );
      const setupsMeta = { repos, hiddenPaths, ambiguousNames, fromWorkspaceFallback: false };
      envProjectSetupsCache.set(envName, { ...setupsMeta, stamp });
      return setupsMeta;
    }
  } catch {
  }
  const wtFallback = await resolvePairedEnvWorktreeAsync(orcaBin, envName, runJson, refresh, hostCtx.onWorktrees);
  const fallbackMeta = {
    repos: wtFallback?.repos ?? [],
    hiddenPaths: wtFallback?.hiddenPaths ?? [],
    ambiguousNames: [] as readonly string[],
    fromWorkspaceFallback: true,
  };
  if (wtFallback) {
    envProjectSetupsCache.set(envName, { ...fallbackMeta, stamp });
  }
  return fallbackMeta;
}

export async function listPairedEnvReposAsync(
  envName: string,
  orcaBin = resolveOrcaCliBin(),
  runJson: RunOrcaJsonFn = runOrcaJsonAsync,
  hostCtx: HostApiRemoteContext = {},
): Promise<readonly RepoOptionView[]> {
  return (await listPairedEnvReposWithMetaAsync(envName, orcaBin, runJson, hostCtx)).repos;
}

export async function listWorktreeAgentsAsync(
  worktree = "current",
  orcaBin = resolveOrcaCliBin(),
  runJson: RunOrcaJsonFn = runOrcaJsonAsync,
): Promise<readonly OrcaWorktreeAgent[]> {
  try {
    return parseWorktreeAgents(JSON.stringify(await runJson(orcaBin, ["agent", "list", "--worktree", worktree], 10_000)));
  } catch {
    return [];
  }
}

export function parseOrcaModelList(agent: string, res: OrcaModelListRaw): ModelOptionView[] {
  if (!res.ok) return [];
  const out: ModelOptionView[] = [];
  const seen = new Set<string>();
  for (const m of res.result?.models ?? []) {
    const model =
      (typeof m["id"] === "string" ? m["id"].trim() : "") ||
      (typeof m["resolvedModel"] === "string" ? m["resolvedModel"].trim() : "");
    if (!model || model === "default" || model.split("/").includes("group") || seen.has(model)) continue;
    seen.add(model);
    const efforts = Array.isArray(m["efforts"])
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

export function formatModelCatalogWarning(agent: string, rawMessage: string): string {
  const prefix = agent.trim();
  let cleaned = rawMessage.trim();
  if (prefix) {
    const dupPrefixRe = new RegExp(`^${escapeRegExp(prefix)}\\s*[:：]\\s*`, "i");
    while (dupPrefixRe.test(cleaned)) cleaned = cleaned.replace(dupPrefixRe, "").trim();
  }
  return prefix ? `${prefix}: ${cleaned || "model_catalog_unavailable"}` : cleaned;
}

function rawModelErrorText(err: unknown): string {
  if (typeof err === "string") return err;
  if (err && typeof err === "object" && typeof (err as { message?: unknown }).message === "string") {
    return (err as { message: string }).message;
  }
  return "orca agent models failed";
}

function buildRemoteModelsProbeCommand(isWindows: boolean, nonce: string): string {
  const beginTag = `-BEGIN-B64:${nonce}`;
  const endTag = `-END:${nonce}`;
  const errTag = `-ERR:${nonce}`;
  if (isWindows) {
    return [
      `$ErrorActionPreference="SilentlyContinue";`,
      `if(!(gcm orca)){Write-Output("@@OG"+"${errTag} 127");exit 0};`,
      `$r=(& orca agent installed --json|Out-String);$rc=$LASTEXITCODE;$ag=@();$ie=$null;`,
      `try{$j=$r|ConvertFrom-Json;if($rc -eq 0 -and $j.ok -and $null -ne $j.result.agents){$ag=@($j.result.agents|%{$_.id}|?{$_ -in @('claude','codex','antigravity','opencode')}|select -u)}else{$ie=if($j.error.message){"$($j.error.message)"}elseif($j.error){"$($j.error)"}else{'agent_installed_failed'};$ag=@('claude','codex')}}catch{$ie='agent_installed_failed';$ag=@('claude','codex')};`,
      `$m=@{};foreach($a in $ag){try{$m[$a]=(& orca agent models --agent $a --json|Out-String|ConvertFrom-Json)}catch{$m[$a]=@{ok=$false;error='parse_failed'}}};`,
      `$b=[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes((@{ok=$true;agents=$ag;instErr=$ie;modelsByAgent=$m}|ConvertTo-Json -Depth 10 -Compress)));`,
      `Write-Output("@@OG"+"${beginTag}");for($i=0;$i -lt $b.Length;$i+=100){Write-Output $b.Substring($i,[Math]::Min(100,$b.Length-$i))};Write-Output("@@OG"+"${endTag} 0")`,
    ].join("");
  }
  const probeJs = [
    'const {execFileSync}=require("child_process"),S=new Set(["claude","codex","antigravity","opencode"]),run=(a,t)=>{try{return JSON.parse(execFileSync("orca",[...a,"--json"],{encoding:"utf8",timeout:t,maxBuffer:16*1024*1024}))}catch(e){return{ok:false,error:String(e.message||e)}}};',
    'const inst=run(["agent","installed"],15000);let agents=[],instErr=null;',
    'if(inst&&inst.ok&&inst.result&&Array.isArray(inst.result.agents)){agents=[...new Set(inst.result.agents.map(x=>typeof x.id==="string"?x.id.trim():"").filter(x=>S.has(x)))]}else{instErr=inst&&inst.error?String(inst.error.message||inst.error):"agent_installed_failed";agents=["claude","codex"]}',
    'const modelsByAgent={};for(const a of agents){modelsByAgent[a]=run(["agent","models","--agent",a],45000)}',
    'process.stdout.write(JSON.stringify({ok:true,agents,instErr,modelsByAgent}));',
  ].join("");
  const qJs = probeJs.replace(/'/g, "'\\''");
  return [
    `case "$PATH" in "$HOME/.local/bin:"*|"$HOME/.local/bin") ;; *) PATH="$HOME/.local/bin:$PATH" ;; esac`,
    `if ! command -v orca >/dev/null 2>&1; then printf '\\n%s%s 127\\n' '@@OG' '${errTag}'; else`,
    `if [ -n "\${_OG_N:-}" ] && [ -x "$_OG_N" ]; then _OG_M="$_OG_N"; elif [ -z "\${_OG_M:-}" ] || [ ! -x "$_OG_M" ]; then _OG_M=""; for c in "$(command -v node 2>/dev/null)" $(find "$HOME/.local/orca-server" -maxdepth 4 -name node -type f 2>/dev/null); do [ -x "$c" ] && { _OG_M="$c"; break; }; done; fi`,
    `if [ -z "$_OG_M" ]; then printf '\\n%s%s 127\\n' '@@OG' '${errTag}'; else _OG_T=$(mktemp 2>/dev/null || echo "/tmp/owlgate-models-$$"); "$_OG_M" -e '${qJs}' >"$_OG_T"; _OG_RC=$?; printf '\\n%s%s\\n' '@@OG' '${beginTag}'; base64 <"$_OG_T" | tr -d '\\r\\n' | fold -w 100; rm -f "$_OG_T"; printf '\\n%s%s %s\\n' '@@OG' '${endTag}' "$_OG_RC"; fi; fi`,
  ].join("\n");
}

function parseRemoteModelsProbeJson(
  jsonText: string,
): { readonly models: readonly ModelOptionView[]; readonly warnings?: readonly string[]; readonly error?: string } | null {
  try {
    const parsed = JSON.parse(jsonText) as {
      readonly agents?: readonly string[];
      readonly instErr?: string | null;
      readonly modelsByAgent?: Readonly<Record<string, OrcaModelListRaw>>;
    };
    if (!parsed || typeof parsed !== "object") return null;
    const warnings: string[] = parsed.instErr ? [formatModelCatalogWarning("orca", parsed.instErr)] : [];
    const models: ModelOptionView[] = [];
    for (const agent of parsed.agents ?? []) {
      const raw = parsed.modelsByAgent?.[agent];
      if (!raw?.ok) warnings.push(formatModelCatalogWarning(agent, rawModelErrorText(raw?.error)));
      else models.push(...parseOrcaModelList(agent, raw));
    }
    return warnings.length === 0 ? { models } : { models, warnings, error: warnings.join("; ") };
  } catch {
    return null;
  }
}

export async function listModelsViaOrca(
  environment: string | null,
  orcaBin = resolveOrcaCliBin(),
  runJson: RunOrcaJsonFn = runOrcaJsonAsync,
  hostCtx: HostApiRemoteContext = {},
): Promise<{ readonly models: readonly ModelOptionView[]; readonly warnings?: readonly string[]; readonly error?: string }> {
  const startEpoch = syncTerminalEpoch;
  if (environment && hostCtx.hostApi) {
    if (syncTransportDeactivated) return { models: [] };
    const viaHost = await resolvePairedEnvViaHostApi(hostCtx.hostApi, environment, hostCtx.envId, 10_000, {
      runtimeId: hostCtx.runtimeId ?? null,
    });
    if (isSyncAborted(startEpoch)) return { models: [] };
    if (viaHost.ok) {
      const probed = await runMarkedHostApiCommand({
        hostApi: hostCtx.hostApi,
        envName: environment,
        wt: viaHost.wt,
        buildCmd: (nonce) => buildRemoteModelsProbeCommand(viaHost.wt.isWindows, nonce),
        timeoutMs: 60_000,
        pollIntervalMs: 200,
        startEpoch,
        isReadOnly: true,
        enqueue: true,
        abortMsg: "插件已卸载，取消探测模型。",
      });
      if (probed) {
        if (!probed.hostRun.ok && !probed.hostRun.fallback && isSyncAborted(startEpoch)) return { models: [] };
        if (probed.hostRun.ok && probed.extracted?.ok) {
          const parsedRes = parseRemoteModelsProbeJson(probed.extracted.jsonText);
          if (parsedRes) return parsedRes;
        }
      }
    }
  }
  if (syncTransportDeactivated || isSyncAborted(startEpoch)) return { models: [] };

  if (environment) {
    const probedSub = await enqueueEnvCommand(environment, async () => {
      if (isSyncAborted(startEpoch)) return null;
      const wt = await resolvePairedEnvWorktreeAsync(orcaBin, environment, runJson);
      if (!wt || isSyncAborted(startEpoch)) return null;
      const nonce = randomBytes(4).toString("hex");
      const cmd = buildRemoteModelsProbeCommand(wt.isWindows, nonce);
      const run = await runPairedTerminalOnce(orcaBin, environment, wt, "[owlgate · sync]", cmd, {
        timeoutMs: 60_000,
        pollIntervalMs: 250,
        reuse: true,
        runJson,
        startEpoch,
        isDone: (lines) => isMarkedCommandDone(lines, nonce),
      });
      if (!run.ok) return null;
      const extracted = extractMarkedCliJson(run.lines, { nonce });
      if (!extracted.ok) {
        if (!extracted.cliMissing) closeSyncTerminalForEnv(environment);
        return null;
      }
      return parseRemoteModelsProbeJson(extracted.jsonText);
    }).catch(() => null);
    if (isSyncAborted(startEpoch)) return { models: [] };
    if (probedSub) return probedSub;
  }
  if (syncTransportDeactivated || isSyncAborted(startEpoch)) return { models: [] };

  const envArgs = environment ? ["--environment", environment] : [];
  let targetAgents: readonly string[] = FALLBACK_GATE_AGENTS;
  const warnings: string[] = [];
  try {
    const installed = (await runJson(orcaBin, ["agent", "installed", ...envArgs], environment ? 25_000 : 15_000)) as {
      readonly ok?: boolean;
      readonly error?: unknown;
      readonly result?: { readonly agents?: ReadonlyArray<{ readonly id?: unknown }> };
    };
    if (installed?.ok && Array.isArray(installed.result?.agents)) {
      targetAgents = Array.from(
        new Set(
          installed.result.agents
            .map((a) => (typeof a?.id === "string" ? a.id.trim() : ""))
            .filter(isSupportedGateAgent),
        ),
      );
    } else if (installed?.ok === false) {
      warnings.push(formatModelCatalogWarning("orca", extractExecErrorDetail(installed.error ?? "agent installed failed")));
    }
  } catch (err) {
    warnings.push(formatModelCatalogWarning("orca", extractExecErrorDetail(err)));
  }
  if (targetAgents.length === 0) return warnings.length === 0 ? { models: [] } : { models: [], warnings, error: warnings.join("; ") };

  const perAgent = await Promise.all(
    targetAgents.map(async (agent) => {
      try {
        const res = (await runJson(
          orcaBin,
          ["agent", "models", "--agent", agent, ...envArgs],
          environment ? 60_000 : 45_000,
        )) as OrcaModelListRaw;
        if (!res.ok) {
          warnings.push(formatModelCatalogWarning(agent, rawModelErrorText(res.error)));
          return [];
        }
        return parseOrcaModelList(agent, res);
      } catch (err) {
        warnings.push(formatModelCatalogWarning(agent, extractExecErrorDetail(err)));
        return [];
      }
    }),
  );
  const models = perAgent.flat();
  return warnings.length === 0 ? { models } : { models, warnings, error: warnings.join("; ") };
}

export function wrapWindowsHostApiCommand(psScript: string): string | null {
  const cmd = `powershell.exe -NoProfile -NonInteractive -EncodedCommand ${Buffer.from(psScript, "utf16le").toString("base64")}`;
  return cmd.length <= MAX_WIN_ENCODED_CMD_CHARS ? cmd : null;
}

export function buildPairedEnvCommand(args: readonly string[], isWindows: boolean, opts: { readonly nonce?: string } = {}): string {
  const fullArgs = args.includes("--json") ? [...args] : [...args, "--json"];
  const suffix = opts.nonce ? `:${opts.nonce}` : "";
  const beginSuffix = `-BEGIN-B64${suffix}`;
  const beginGzSuffix = `-BEGIN-GZB64${suffix}`;
  const chunkedSuffix = `-CHUNKED${suffix}`;
  const endSuffix = `-END${suffix}`;
  const errSuffix = `-ERR${suffix}`;
  if (isWindows) {
    const psArgs = fullArgs.map((a) => `'${a.replace(/(\\*)"/g, '$1$1\\"').replace(/'/g, "''")}'`).join(",");
    const allowChunk = LARGE_OUTPUT_COMMANDS.has(args[0] ?? "");
    const emitBlock = allowChunk
      ? `if($z.Length -le ${CHUNK_INLINE_MAX_B64_CHARS}){"@@OG"+"${beginGzSuffix}";$z -split "(.{100})" -ne "";"@@OG"+"${endSuffix} $rc"}` +
        `else{$k=[Guid]::NewGuid().ToString("N");[IO.File]::WriteAllText("$env:TEMP\\og-c-$k.b64",$z);"@@OG"+"${chunkedSuffix} $($z.Length) $rc gzb64 $k";"@@OG"+"${endSuffix} $rc"}`
      : `"@@OG"+"${beginGzSuffix}";$z -split "(.{100})" -ne "";"@@OG"+"${endSuffix} $rc"`;
    return [
      `$p="$env:LOCALAPPDATA\\owlgate";$b="$p\\bin\\owlgate.bundle.mjs";$env:ELECTRON_RUN_AS_NODE=1;$env:NODE_USE_ENV_PROXY=1;if(!$script:_ogP){$env:PATH="$p;$env:PATH";$script:_ogP=1};`,
      `$a=@(${psArgs});$x=Test-Path $b;$r=$null;$rc=127;`,
      `if($x -and !$script:_ogN){$n=(gcm node -EA 0).Source;if($n -and ((& $n -v 2>$null) -match "^v(\\d+)" -and [int]$Matches[1] -ge 24)){$script:_ogN=$n}};`,
      `if($x -and $script:_ogN){$r=& $script:_ogN $b @a|Out-String;$rc=$LASTEXITCODE}elseif(gcm owlgate -EA 0){$r=& owlgate @a|Out-String;$rc=$LASTEXITCODE};`,
      `if($null -eq $r){"@@OG"+"${errSuffix} 127";return};`,
      `$m=[IO.MemoryStream]::new();$g=[IO.Compression.GZipStream]::new($m,1);$u=[Text.Encoding]::UTF8.GetBytes($r);$g.Write($u,0,$u.Length);$g.Close();$z=[Convert]::ToBase64String($m.ToArray());`,
      emitBlock,
    ].join("");
  }
  const shArgs = fullArgs.map((a) => `'${a.replace(/'/g, "'\\''")}'`).join(" ");
  return [
    `case "$PATH" in "$HOME/.local/bin:"*|"$HOME/.local/bin") ;; *) PATH="$HOME/.local/bin:$PATH" ;; esac; _OG_B="$HOME/.local/share/owlgate/bin/owlgate.bundle.mjs"`,
    `if [ -f "$_OG_B" ] && { [ -z "\${_OG_N:-}" ] || [ ! -x "$_OG_N" ]; }; then _OG_N=""; for c in "$(command -v node 2>/dev/null)" $(find "$HOME/.local/orca-server" -maxdepth 4 -name node -type f 2>/dev/null); do [ -x "$c" ] && "$c" -e 'process.exit(parseInt(process.versions.node)<24?1:0)' </dev/null 2>/dev/null && { _OG_N="$c"; break; }; done; fi`,
    `if [ -f "$_OG_B" ] && [ -n "\${_OG_N:-}" ]; then _OG_H=1; elif command -v owlgate >/dev/null 2>&1; then _OG_H=2; else _OG_H=0; fi`,
    `if [ "$_OG_H" -gt 0 ]; then _OG_T=$(mktemp 2>/dev/null || echo "/tmp/owlgate-sync-$$"); _OG_F=$(mktemp 2>/dev/null || echo "/tmp/owlgate-b64-$$"); set -- ${shArgs}`,
    `if [ "$_OG_H" -eq 1 ]; then NODE_USE_ENV_PROXY=1 "$_OG_N" "$_OG_B" "$@" >"$_OG_T"; _OG_RC=$?; else hash -r 2>/dev/null || true; owlgate "$@" >"$_OG_T"; _OG_RC=$?; fi`,
    `if command -v gzip >/dev/null 2>&1; then gzip -c <"$_OG_T" | base64 | tr -d '\\r\\n' >"$_OG_F"; _OG_ENC=gzb64; _OG_BG='${beginGzSuffix}'; else base64 <"$_OG_T" | tr -d '\\r\\n' >"$_OG_F"; _OG_ENC=b64; _OG_BG='${beginSuffix}'; fi; rm -f "$_OG_T"`,
    `_OG_LEN=$(wc -c <"$_OG_F" | tr -d ' \\t\\r\\n')`,
    `if [ "\${_OG_LEN:-0}" -le ${CHUNK_INLINE_MAX_B64_CHARS} ]; then printf '\\n%s%s\\n' '@@OG' "$_OG_BG"; fold -w 100 <"$_OG_F"; rm -f "$_OG_F"; printf '\\n%s%s %s\\n' '@@OG' '${endSuffix}' "$_OG_RC"`,
    `else _OG_D="\${TMPDIR:-/tmp}"; find "$_OG_D" -maxdepth 1 -name 'og-c-*.b64' -mmin +10 -delete 2>/dev/null || true; _OG_K=$(od -An -tx1 -N8 /dev/urandom 2>/dev/null | tr -d ' \\n'); [ -n "$_OG_K" ] || _OG_K=$(printf '%08x%08x' "$$" "$(date +%s 2>/dev/null || echo 1)"); if mv -f "$_OG_F" "$_OG_D/og-c-$_OG_K.b64"; then printf '\\n%s%s %s %s %s %s\\n%s%s %s\\n' '@@OG' '${chunkedSuffix}' "$_OG_LEN" "$_OG_RC" "$_OG_ENC" "$_OG_K" '@@OG' '${endSuffix}' "$_OG_RC"; else rm -f "$_OG_F"; printf '\\n%s%s %s\\n' '@@OG' '${endSuffix}' "$_OG_RC"; fi; fi`,
    `else printf '\\n%s%s 127\\n' '@@OG' '${errSuffix}'; fi`,
  ].join("\n");
}

export function buildChunkSliceCommand(
  token: string,
  offset: number,
  length: number,
  isWindows: boolean,
  opts: { readonly nonce?: string; readonly cleanup?: boolean } = {},
): string {
  if (!CHUNK_TOKEN_RE.test(token)) throw new Error(`Invalid chunk token: ${token}`);
  const safeOff = Math.max(0, Math.floor(offset));
  const safeLen = Math.max(1, Math.floor(length));
  const suffix = opts.nonce ? `:${opts.nonce}` : "";
  const sliceSuffix = `-SLICE${suffix}`;
  const endSuffix = `-END${suffix}`;
  const errSuffix = `-ERR${suffix}`;
  if (isWindows) {
    const clean = opts.cleanup
      ? `;Remove-Item $f -Force -EA 0;Get-ChildItem "$env:TEMP\\og-c-*.b64" -EA 0|Where-Object{$_.LastWriteTime -lt (Get-Date).AddMinutes(-10)}|Remove-Item -Force -EA 0`
      : "";
    return (
      `$f="$env:TEMP\\og-c-${token}.b64";if(!(Test-Path $f)){"@@OG"+"${errSuffix} 404";return};` +
      `$s=[IO.File]::ReadAllText($f);$c=$s.Substring(${safeOff},[Math]::Min(${safeLen},[Math]::Max(0,$s.Length-${safeOff})));` +
      `"@@OG"+"${sliceSuffix}";$c -split "(.{100})" -ne "";"@@OG"+"${endSuffix} 0"${clean}`
    );
  }
  const clean = opts.cleanup ? 'rm -f "$_OG_F"; ' : "";
  return [
    `_OG_F="\${TMPDIR:-/tmp}/og-c-${token}.b64"`,
    `if [ ! -f "$_OG_F" ]; then printf '\\n%s%s 404\\n' '@@OG' '${errSuffix}'; else printf '\\n%s%s\\n' '@@OG' '${sliceSuffix}'; tail -c +${safeOff + 1} "$_OG_F" | head -c ${safeLen} | fold -w 100; ${clean}printf '\\n%s%s 0\\n' '@@OG' '${endSuffix}'; fi`,
  ].join("\n");
}

export function buildChunkCleanupCommand(
  token: string,
  isWindows: boolean,
  opts: { readonly nonce?: string } = {},
): string {
  if (!CHUNK_TOKEN_RE.test(token)) throw new Error(`Invalid chunk token: ${token}`);
  const suffix = opts.nonce ? `:${opts.nonce}` : "";
  const endSuffix = `-END${suffix}`;
  if (isWindows) {
    return `Remove-Item "$env:TEMP\\og-c-${token}.b64" -Force -EA 0;"@@OG"+"${endSuffix} 0"`;
  }
  return `rm -f "\${TMPDIR:-/tmp}/og-c-${token}.b64"; printf '\\n%s%s 0\\n' '@@OG' '${endSuffix}'`;
}

function tryExtractJsonObject(rawText: string): string | null {
  const start = rawText.indexOf("{");
  const end = rawText.lastIndexOf("}");
  if (start >= 0 && end > start) {
    const slice = rawText.slice(start, end + 1);
    try {
      JSON.parse(slice);
      return slice;
    } catch {
    }
  }
  return null;
}

function isMarkedCommandDone(rawLines: readonly string[], nonce?: string): boolean {
  const suffix = nonce ? `:${escapeRegExp(nonce)}` : "";
  const endRe = new RegExp(`^@@OG-END${suffix}\\s+-?\\d+\\b`);
  const errRe = new RegExp(`^@@OG-ERR${suffix}\\b`);
  return rawLines.some((raw) => {
    const t = cleanTerminalLine(raw).trim();
    return endRe.test(t) || errRe.test(t);
  });
}

export interface RemoteChunkManifest {
  readonly totalChars: number;
  readonly exitCode: number;
  readonly encoding: "gzb64" | "b64";
  readonly token: string;
}

export function extractChunkedManifest(
  rawLines: readonly string[],
  opts: { readonly nonce?: string } = {},
): RemoteChunkManifest | null {
  const lines = rawLines.map(cleanTerminalLine);
  const suffix = opts.nonce ? `:${opts.nonce}` : "";
  const escSuffix = escapeRegExp(suffix);
  const re = new RegExp(`^@@OG-CHUNKED${escSuffix}\\s+(\\d+)\\s+(-?\\d+)\\s+(gzb64|b64)\\s+([a-f0-9]{16,32})\\b`);
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const m = re.exec(lines[i]!.trim());
    if (!m) continue;
    const totalChars = Number.parseInt(m[1]!, 10);
    const exitCode = Number.parseInt(m[2]!, 10);
    const encoding = m[3] as "gzb64" | "b64";
    const token = m[4]!;
    if (Number.isSafeInteger(totalChars) && totalChars > 0 && CHUNK_TOKEN_RE.test(token)) {
      return { totalChars, exitCode, encoding, token };
    }
  }
  return null;
}

export function extractChunkSlice(
  rawLines: readonly string[],
  opts: { readonly nonce?: string } = {},
): { readonly ok: true; readonly data: string } | { readonly ok: false; readonly error: string } {
  const lines = rawLines.map(cleanTerminalLine);
  const suffix = opts.nonce ? `:${opts.nonce}` : "";
  const escSuffix = escapeRegExp(suffix);
  const errRe = new RegExp(`^@@OG-ERR${escSuffix}\\s+(\\d+)\\b`);
  const endRe = new RegExp(`^@@OG-END${escSuffix}\\s+(-?\\d+)\\b`);
  const sliceMarker = `@@OG-SLICE${suffix}`;

  if (lines.some((l) => errRe.test(l.trim()))) {
    return { ok: false, error: "远端分页临时文件已丢失，无法读取分片。" };
  }
  let endIdx = -1;
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    if (endRe.test(lines[i]!.trim())) {
      endIdx = i;
      break;
    }
  }
  if (endIdx < 0) return { ok: false, error: "未收到远端分片结束标记。" };
  let startIdx = -1;
  for (let i = endIdx - 1; i >= 0; i -= 1) {
    if (lines[i]!.trim() === sliceMarker) {
      startIdx = i;
      break;
    }
  }
  if (startIdx < 0) return { ok: false, error: "未收到远端分片起始标记。" };
  const data = lines.slice(startIdx + 1, endIdx).join("").replace(/[^A-Za-z0-9+/=]/g, "");
  return { ok: true, data };
}

export function decodeEncodedCliJson(
  rawB64: string,
  encoding: "gzb64" | "b64",
  exitCode: number,
  truncated = false,
):
  | { readonly ok: true; readonly jsonText: string; readonly exitCode: number }
  | { readonly ok: false; readonly truncated?: boolean; readonly error: string } {
  const b64 = rawB64.replace(/[^A-Za-z0-9+/=]/g, "");
  if (b64.length > 0) {
    try {
      const buf = Buffer.from(b64, "base64");
      const text = (encoding === "gzb64" ? gunzipSync(buf) : buf).toString("utf8").trim();
      const jsonText = tryExtractJsonObject(text);
      if (jsonText) return { ok: true, jsonText, exitCode };
    } catch {
      // Fall through to structured error below.
    }
  }
  return {
    ok: false,
    ...(truncated ? { truncated: true } : {}),
    error: truncated
      ? `远端输出超过 2000 行上限被截断，无法完整解析 JSON（exit=${exitCode}）。`
      : encoding === "gzb64"
        ? `远端 CLI 压缩输出解压或解析失败（exit=${exitCode}）。`
        : `远端 CLI Base64 输出未包含有效 JSON（exit=${exitCode}）。`,
  };
}

export function extractMarkedCliJson(
  rawLines: readonly string[],
  opts: { readonly nonce?: string; readonly truncated?: boolean } = {},
):
  | { readonly ok: true; readonly jsonText: string; readonly exitCode: number }
  | { readonly ok: false; readonly cliMissing?: boolean; readonly truncated?: boolean; readonly error: string } {
  const lines = rawLines.map(cleanTerminalLine);
  const suffix = opts.nonce ? `:${opts.nonce}` : "";
  const escSuffix = escapeRegExp(suffix);
  const errRe = new RegExp(`^@@OG-ERR${escSuffix}\\s+127\\b`);
  const endRe = new RegExp(`^@@OG-END${escSuffix}\\s+(-?\\d+)\\b`);
  const beginGzB64 = `@@OG-BEGIN-GZB64${suffix}`;
  const beginB64 = `@@OG-BEGIN-B64${suffix}`;
  const beginPlain = `@@OG-BEGIN${suffix}`;

  if (lines.some((l) => errRe.test(l.trim()))) {
    return { ok: false, cliMissing: true, error: "远端主机尚未安装 owlgate CLI。" };
  }
  let endIdx = -1;
  let exitCode = 0;
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const m = endRe.exec(lines[i]!.trim());
    if (m) {
      endIdx = i;
      exitCode = Number.parseInt(m[1]!, 10);
      break;
    }
  }
  if (endIdx < 0) {
    const hasNotFound = lines.some((l) => /command not found|not recognized/i.test(l));
    return {
      ok: false,
      ...(hasNotFound ? { cliMissing: true } : {}),
      error: hasNotFound ? "远端主机尚未安装 owlgate CLI。" : "未收到远端 CLI 结束标记。",
    };
  }
  let beginIdx = -1;
  let mode: "gzb64" | "b64" | "plain" = "plain";
  for (let i = endIdx - 1; i >= 0; i -= 1) {
    const trimmed = lines[i]!.trim();
    if (trimmed === beginGzB64 || trimmed === beginB64 || trimmed === beginPlain) {
      beginIdx = i;
      mode = trimmed === beginGzB64 ? "gzb64" : trimmed === beginB64 ? "b64" : "plain";
      break;
    }
  }
  if (beginIdx < 0) {
    return {
      ok: false,
      ...(opts.truncated ? { truncated: true } : {}),
      error: opts.truncated
        ? "远端输出超过 2000 行上限被截断，起始标记丢失，无法解析 JSON。"
        : "未收到远端 CLI 起始标记（输出可能已被截断）。",
    };
  }
  const bodyLines = lines.slice(beginIdx + 1, endIdx);
  if (mode === "gzb64" || mode === "b64") {
    return decodeEncodedCliJson(bodyLines.join(""), mode, exitCode, Boolean(opts.truncated));
  }
  for (const cand of [bodyLines.join("\n").trim(), bodyLines.join("").trim()]) {
    const jsonText = tryExtractJsonObject(cand);
    if (jsonText) return { ok: true, jsonText, exitCode };
  }
  return { ok: false, error: `远端 CLI 未返回有效 JSON（exit=${exitCode}）。` };
}

function parseTerminalCursor(v: unknown): number | null {
  if (typeof v === "number" && Number.isSafeInteger(v) && v >= 0) return v;
  if (typeof v === "string" && /^\d+$/.test(v.trim())) {
    const n = Number.parseInt(v.trim(), 10);
    return Number.isSafeInteger(n) ? n : null;
  }
  return null;
}

function isConfirmedHandleGoneError(err: unknown): boolean {
  if (!err || typeof err !== "object" || err instanceof SyntaxError) return false;
  const e = err as {
    code?: unknown;
    killed?: unknown;
    signal?: unknown;
    stdout?: unknown;
  };
  if (
    e.killed === true ||
    e.signal != null ||
    e.code === "ETIMEDOUT" ||
    e.code === "ECONNRESET" ||
    e.code === "EPIPE"
  ) {
    return false;
  }
  const out =
    typeof e.stdout === "string"
      ? e.stdout.trim()
      : Buffer.isBuffer(e.stdout)
        ? e.stdout.toString("utf8").trim()
        : "";
  if (!out.startsWith("{")) return false;
  try {
    const p = JSON.parse(out) as {
      error?: {
        code?: unknown;
        message?: unknown;
        data?: {
          effectsApplied?: unknown;
          deliveryOutcome?: unknown;
          retrySafe?: unknown;
          orchestrationRequestId?: unknown;
        };
      };
    };
    const d = p.error?.data;
    if (!d || typeof d !== "object") return false;
    if (d.orchestrationRequestId != null && String(d.orchestrationRequestId).trim() !== "") return false;
    if (d.effectsApplied !== undefined && d.effectsApplied !== false) return false;
    if (d.retrySafe !== undefined && d.retrySafe !== true) return false;
    const outcome = d.deliveryOutcome !== undefined ? String(d.deliveryOutcome).trim().toLowerCase() : undefined;
    if (outcome !== undefined && outcome !== "not_delivered") return false;
    if (!(d.effectsApplied === false || d.retrySafe === true || outcome === "not_delivered")) return false;
    const code = String(p.error?.code ?? "");
    const msg = String(p.error?.message ?? "");
    if (/--retry-request\b/i.test(msg)) return false;
    return HANDLE_GONE_CODE_RE.test(code) || HANDLE_GONE_MSG_RE.test(msg);
  } catch {
    return false;
  }
}

async function createTrackedSubprocessTerminal(opts: {
  readonly orcaBin: string;
  readonly envName: string;
  readonly wt: PersistedEnvWorktree;
  readonly title: string;
  readonly command: string;
  readonly timeoutMs: number;
  readonly runJson: RunOrcaJsonFn;
}): Promise<string> {
  return trackCreate(
    (async () => {
      const res = (await opts.runJson(
        opts.orcaBin,
        [
          "terminal",
          "create",
          "--environment",
          opts.envName,
          "--worktree",
          opts.wt.selector,
          "--title",
          opts.title,
          "--keep-open",
          ...(opts.wt.isWindows ? ["--shell", "powershell.exe"] : []),
          "--command",
          opts.command,
        ],
        opts.timeoutMs,
      )) as { readonly ok?: boolean; readonly error?: unknown; readonly result?: { readonly terminal?: { readonly handle?: string } } };
      if (res?.ok === false) throw new Error(extractExecErrorDetail(res.error ?? "terminal create failed"));
      const h = res?.result?.terminal?.handle ?? "";
      if (h) inFlightSyncTerminals.set(h, { envName: opts.envName, handle: h, orcaBin: opts.orcaBin, runJson: opts.runJson });
      return h;
    })(),
  );
}

async function pollSubprocessTerminal(opts: {
  readonly orcaBin: string;
  readonly envName: string;
  readonly handle: string;
  readonly runJson: RunOrcaJsonFn;
  readonly accumulated: string[];
  readonly state: { cursor: number | null; rewound: boolean };
  readonly rewindInitialCursor: number | null;
  readonly isDone: (lines: readonly string[]) => boolean;
  readonly deadline: number;
  readonly pollIntervalMs: number;
  readonly sleepStep: (attempt: number) => number;
  readonly checkAborted?: () => void;
  readonly onRead?: (elapsedMs: number) => void;
}): Promise<{ readonly done: boolean; readonly hasCursors: boolean; readonly truncated: boolean }> {
  let pollAttempt = 0;
  let truncated = false;
  while (true) {
    opts.checkAborted?.();
    const readArgs = [
      "terminal",
      "read",
      "--environment",
      opts.envName,
      "--terminal",
      opts.handle,
      ...(opts.state.cursor !== null ? ["--cursor", String(opts.state.cursor)] : []),
      "--limit",
      "2000",
    ];
    const tRead = Date.now();
    let readRes: TerminalReadResult;
    try {
      readRes = (await opts.runJson(opts.orcaBin, readArgs, 8_000)) as TerminalReadResult;
    } finally {
      opts.onRead?.(Date.now() - tRead);
    }
    opts.checkAborted?.();
    if (readRes?.ok === false) throw new Error("terminal read failed");
    const term = readRes?.result?.terminal;
    const tail = term?.tail ?? [];
    const nextCur = parseTerminalCursor(term?.nextCursor);
    const oldestCur = parseTerminalCursor(term?.oldestCursor);
    const latestCur = parseTerminalCursor(term?.latestCursor);
    const hasCursors = nextCur !== null;

    if (
      opts.state.cursor === opts.rewindInitialCursor &&
      !opts.state.rewound &&
      term?.limited &&
      oldestCur !== null &&
      (opts.rewindInitialCursor === null || oldestCur > 0) &&
      Date.now() < opts.deadline
    ) {
      opts.state.rewound = true;
      opts.accumulated.length = 0;
      opts.state.cursor = oldestCur;
      continue;
    }
    const prevCursor = opts.state.cursor;
    if (
      oldestCur !== null &&
      ((prevCursor !== null && oldestCur > prevCursor) || (opts.rewindInitialCursor === 0 && oldestCur > 0 && !opts.state.rewound))
    ) {
      truncated = true;
    }
    if (!hasCursors) opts.accumulated.length = 0;
    const completedBase = prevCursor !== null ? prevCursor : oldestCur;
    const sliceCount =
      opts.rewindInitialCursor === 0 &&
      hasCursors &&
      completedBase !== null &&
      nextCur >= completedBase &&
      tail.length > nextCur - completedBase
        ? nextCur - completedBase
        : tail.length;
    for (let i = 0; i < sliceCount; i += 1) {
      if (opts.accumulated.length < MAX_TERMINAL_LINES) opts.accumulated.push(tail[i]!);
    }
    if (hasCursors) opts.state.cursor = nextCur;
    if (opts.isDone(opts.accumulated)) return { done: true, hasCursors, truncated };
    if (Date.now() >= opts.deadline) return { done: false, hasCursors, truncated };
    if (hasCursors && term?.limited && latestCur !== null && opts.state.cursor !== latestCur && opts.state.cursor !== prevCursor) {
      continue;
    }
    if (opts.pollIntervalMs <= 0) return { done: false, hasCursors, truncated };
    await sleep(opts.sleepStep(pollAttempt));
    pollAttempt += 1;
  }
}

async function runPairedTerminalOnce(
  orcaBin: string,
  envName: string,
  wt: PersistedEnvWorktree,
  title: string,
  command: string,
  opts: PairedTermOpts,
): Promise<
  (
    | { readonly ok: true; readonly lines: readonly string[]; readonly truncated: boolean }
    | { readonly ok: false; readonly error: string }
  ) & { readonly metrics: TermMetrics }
> {
  const runJson = opts.runJson ?? runOrcaJsonAsync;
  const tStart = Date.now();
  const startEpoch = opts.startEpoch ?? syncTerminalEpoch;
  let mode: "create" | "send" | "recreate" = "create";
  let stageMs = 0;
  let readPolls = 0;
  let readMs = 0;
  let spawns = 0;
  const snapMetrics = (): TermMetrics => ({ mode, stageMs, readPolls, readMs, totalMs: Date.now() - tStart, spawns });
  const closeHandle = (h: string) => {
    inFlightSyncTerminals.delete(h);
    spawns += 1;
    trackClose(runJson(orcaBin, subTermArgs("close", envName, h), 6_000));
  };
  const fail = (error: string, m = mode) => ({ ok: false as const, error, metrics: { ...snapMetrics(), mode: m } });

  let handle = "";
  const pollState: { cursor: number | null; rewound: boolean } = { cursor: 0, rewound: false };
  let reusing = false;
  const cached = opts.reuse ? envSyncTerminals.get(envName) : undefined;
  if (cached && (cached.selector !== wt.selector || cached.isWindows !== wt.isWindows)) {
    envSyncTerminals.delete(envName);
    closeHandle(cached.handle);
  } else if (cached) {
    let sendAttempted = false;
    try {
      pollState.cursor = cached.cursor;
      if (pollState.cursor === null) {
        spawns += 1;
        const p = (await runJson(orcaBin, subTermArgs("read", envName, cached.handle, "--limit", "1"), 8_000)) as TerminalReadResult;
        if (p?.ok === false) throw new Error("probe");
        pollState.cursor = parseTerminalCursor(p?.result?.terminal?.latestCursor) ?? parseTerminalCursor(p?.result?.terminal?.nextCursor);
      }
      const tSend = Date.now();
      spawns += 1;
      sendAttempted = true;
      let sent: Record<string, unknown>;
      try {
        // Send raw trailing CR instead of --enter to bypass Orca's Agent prompt-submission pipeline (~2.86s saved/call).
        const sendText = `${command}\r`;
        sent = await runJson(orcaBin, subTermArgs("send", envName, cached.handle, "--text", sendText), 12_000);
      } finally {
        stageMs = Date.now() - tSend;
      }
      if (sent?.["ok"] === false) {
        throw Object.assign(new Error(extractExecErrorDetail(sent["error"] ?? "terminal send failed")), { stdout: JSON.stringify(sent) });
      }
      handle = cached.handle;
      reusing = true;
      mode = "send";
    } catch (err) {
      envSyncTerminals.delete(envName);
      if (sendAttempted && !isConfirmedHandleGoneError(err)) {
        closeHandle(cached.handle);
        return fail(`向 ${envName} 复用终端发送命令失败: ${extractExecErrorDetail(err)}`, "send");
      }
      pollState.cursor = 0;
      mode = "recreate";
    }
  }

  if (!reusing) {
    if (isSyncAborted(startEpoch)) return fail(`插件已卸载，取消在 ${envName} 打开终端。`);
    const tCreate = Date.now();
    spawns += 1;
    try {
      handle = await createTrackedSubprocessTerminal({ orcaBin, envName, wt, title, command, timeoutMs: 12_000, runJson });
    } catch (err) {
      envWorktreeCache.delete(envName);
      envProjectSetupsCache.delete(envName);
      return fail(`无法在 ${envName} 打开终端: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      stageMs = Date.now() - tCreate;
    }
    if (!handle) {
      envWorktreeCache.delete(envName);
      envProjectSetupsCache.delete(envName);
      return fail(`主机 ${envName} 未返回终端句柄。`);
    }
    if (isSyncAborted(startEpoch)) {
      if (inFlightSyncTerminals.has(handle)) closeHandle(handle);
      return fail(`插件已卸载，已关闭 ${envName} 终端。`);
    }
  }

  const accumulated: string[] = [];
  let keepReusable = false;
  try {
    const { done, hasCursors, truncated } = await pollSubprocessTerminal({
      orcaBin,
      envName,
      handle,
      runJson,
      accumulated,
      state: pollState,
      rewindInitialCursor: 0,
      isDone: opts.isDone,
      deadline: Date.now() + opts.timeoutMs,
      pollIntervalMs: opts.pollIntervalMs,
      sleepStep: (a) => (a === 0 ? Math.min(80, opts.pollIntervalMs) : a === 1 ? Math.min(150, opts.pollIntervalMs) : opts.pollIntervalMs),
      onRead: (ms) => {
        spawns += 1;
        readPolls += 1;
        readMs += ms;
      },
    });
    if (opts.reuse && done && hasCursors && pollState.cursor !== null && !isSyncAborted(startEpoch)) {
      inFlightSyncTerminals.delete(handle);
      envSyncTerminals.set(envName, { handle, selector: wt.selector, isWindows: wt.isWindows, orcaBin, runJson, cursor: pollState.cursor });
      keepReusable = true;
    } else {
      if (opts.reuse) envSyncTerminals.delete(envName);
      if (inFlightSyncTerminals.has(handle) || reusing) closeHandle(handle);
      keepReusable = true;
    }
    return { ok: true, lines: accumulated, truncated, metrics: snapMetrics() };
  } catch (err) {
    if (reusing) envSyncTerminals.delete(envName);
    closeHandle(handle);
    keepReusable = true;
    return fail(err instanceof Error ? err.message : String(err));
  } finally {
    if (!keepReusable) closeHandle(handle);
  }
}

const isHostApiUnsupportedError = (err: unknown): boolean =>
  /not_permitted|method_not_found|unsupported|unknown method|invalid_params|capability|permission|not supported|unavailable/.test(
    extractExecErrorDetail(err).toLowerCase(),
  );

const isPermanentHostApiMethodUnsupportedError = (err: unknown): boolean =>
  /not_permitted|method_not_found|unsupported|unknown method|capability|permission|not supported/.test(
    extractExecErrorDetail(err).toLowerCase(),
  );

function isConfirmedHostApiHandleGoneError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as { code?: unknown; data?: { code?: unknown } };
  const code = String(e.code ?? e.data?.code ?? "").trim().toLowerCase();
  const detail = extractExecErrorDetail(err).toLowerCase();
  if (/timed out|etimedout|econnreset|epipe/.test(code) || /timed out|etimedout|econnreset|epipe/.test(detail)) return false;
  return HANDLE_GONE_CODE_RE.test(code) || HANDLE_GONE_MSG_RE.test(detail);
}

function extractRateLimitRetryAfterMs(err: unknown): number | null {
  if (!err || typeof err !== "object") return null;
  const e = err as { code?: unknown; retryAfterMs?: unknown; data?: { code?: unknown; retryAfterMs?: unknown } };
  const code = String(e.code ?? e.data?.code ?? "").trim().toLowerCase();
  if (code !== "rate_limited" && !/\brate_limited\b/.test(extractExecErrorDetail(err).toLowerCase())) return null;
  const raw = typeof e.retryAfterMs === "number" ? e.retryAfterMs : typeof e.data?.retryAfterMs === "number" ? e.data.retryAfterMs : 500;
  return Number.isFinite(raw) ? Math.min(5_000, Math.max(50, Math.round(raw))) : 500;
}

async function runPairedTerminalViaHostApi(
  hostApi: HostApiBridge,
  envName: string,
  wt: HostApiPairedWorktree,
  title: string,
  command: string,
  opts: {
    readonly timeoutMs: number;
    readonly pollIntervalMs: number;
    readonly isDone: (lines: readonly string[]) => boolean;
    readonly startEpoch: number;
    readonly isReadOnly: boolean;
    readonly reuse?: boolean;
    readonly createTimeoutMs?: number;
  },
): Promise<
  (
    | { readonly ok: true; readonly lines: readonly string[]; readonly truncated: boolean }
    | { readonly ok: false; readonly fallback: boolean; readonly error: string }
  ) & { readonly metrics: TermMetrics }
> {
  const tStart = Date.now();
  let mode: "create" | "send" | "recreate" = "create";
  let stageMs = 0;
  let readPolls = 0;
  let readMs = 0;
  const snapMetrics = (): TermMetrics => ({ mode, stageMs, readPolls, readMs, totalMs: Date.now() - tStart, spawns: 0 });
  const isAborted = () => isSyncAborted(opts.startEpoch);
  const fail = (error: string, fallback: boolean, m = mode) => ({
    ok: false as const,
    fallback,
    error,
    metrics: { ...snapMetrics(), mode: m },
  });

  if (hostApi.has && (!hostApi.has("terminal.create") || !hostApi.has("terminal.read") || !hostApi.has("terminal.close"))) {
    return fail("Host API terminal methods unavailable", true);
  }
  if (isAborted()) return fail("插件已卸载，取消打开远端终端。", false);

  const closeTerm = (id: string) => {
    inFlightHostApiTerminals.delete(id);
    trackClose(withCallTimeout(hostApi.call("terminal.close", { terminalId: id }), 6_000, "terminal.close"));
  };
  const canUseSendText = () =>
    Boolean(opts.reuse && !hostApiSendTextUnsupported.has(hostApi) && (!hostApi.has || hostApi.has("terminal.sendText")));

  const attemptSendText = async (
    tid: string,
    isCachedReuse: boolean,
  ): Promise<{ readonly status: "accepted" | "retry" } | { readonly status: "fail"; readonly fallback: boolean; readonly error: string }> => {
    const sendDeadline = Date.now() + (opts.createTimeoutMs ?? 12_000);
    const tSend = Date.now();
    try {
      let sent: { readonly accepted?: unknown } | null = null;
      for (let attempt = 0; attempt < 3; attempt += 1) {
        try {
          sent = (await withCallTimeout(
            hostApi.call("terminal.sendText", { terminalId: tid, text: command, enter: true }),
            Math.max(50, sendDeadline - Date.now()),
            "terminal.sendText",
          )) as { readonly accepted?: unknown } | null;
          break;
        } catch (err) {
          const retryAfterMs = extractRateLimitRetryAfterMs(err);
          if (retryAfterMs !== null && attempt < 2 && Date.now() < sendDeadline && !isAborted()) {
            await sleep(Math.min(retryAfterMs, Math.max(50, sendDeadline - Date.now())));
            continue;
          }
          throw err;
        }
      }
      stageMs += Date.now() - tSend;
      if (sent && typeof sent === "object" && sent.accepted === true) return { status: "accepted" };
      invalidateHostApiWorkspaceCache();
      if (isCachedReuse) hostApiSyncTerminals.delete(envName);
      closeTerm(tid);
      if ((sent && typeof sent === "object" && sent.accepted === false) || opts.isReadOnly) return { status: "retry" };
      return { status: "fail", fallback: false, error: "Host API terminal.sendText 返回异常状态，为避免写操作重复执行已中止。" };
    } catch (err) {
      stageMs += Date.now() - tSend;
      invalidateHostApiWorkspaceCache();
      if (isCachedReuse) hostApiSyncTerminals.delete(envName);
      if (isConfirmedHostApiHandleGoneError(err)) {
        if (!isCachedReuse) closeTerm(tid);
        return { status: "retry" };
      }
      closeTerm(tid);
      if (isPermanentHostApiMethodUnsupportedError(err)) {
        hostApiSendTextUnsupported.add(hostApi);
        return { status: "retry" };
      }
      if (isCachedReuse && opts.isReadOnly) return { status: "retry" };
      return {
        status: "fail",
        fallback: !isCachedReuse && opts.isReadOnly,
        error: `Host API terminal.sendText 失败: ${extractExecErrorDetail(err)}`,
      };
    }
  };

  const createHostTerminal = async (
    params: Record<string, unknown>,
  ): Promise<{ readonly ok: true; readonly terminalId: string } | { readonly ok: false; readonly fallback: boolean; readonly error: string }> => {
    let createTimedOut = false;
    const tCreate = Date.now();
    try {
      const rawCreateP = hostApi.call("terminal.create", params) as Promise<{ readonly terminalId?: string } | null>;
      void rawCreateP.then((late) => {
        const lateId = trimOpt(late?.terminalId);
        if (createTimedOut && lateId) closeTerm(lateId);
      }, () => {});
      const tid = await trackCreate(
        (async () => {
          const created = await withCallTimeout(rawCreateP, opts.createTimeoutMs ?? 12_000, "terminal.create");
          const id = trimOpt(created?.terminalId) ?? "";
          if (id) inFlightHostApiTerminals.set(id, { terminalId: id, hostApi });
          return id;
        })(),
      );
      stageMs += Date.now() - tCreate;
      if (!tid) {
        invalidateHostApiWorkspaceCache();
        return { ok: false, fallback: opts.isReadOnly, error: "Host API terminal.create 未返回 terminalId" };
      }
      return { ok: true, terminalId: tid };
    } catch (err) {
      stageMs += Date.now() - tCreate;
      createTimedOut = err instanceof Error && err.message.includes("timed out");
      invalidateHostApiWorkspaceCache();
      return {
        ok: false,
        fallback: opts.isReadOnly ? true : isHostApiUnsupportedError(err),
        error: `Host API terminal.create 失败: ${extractExecErrorDetail(err)}`,
      };
    }
  };

  let terminalId = "";
  let reusing = false;
  let reusableSession = false;

  const cached = opts.reuse ? hostApiSyncTerminals.get(envName) : undefined;
  if (cached && (cached.hostApi !== hostApi || cached.workspaceId !== wt.workspaceId || cached.isWindows !== wt.isWindows || !canUseSendText())) {
    hostApiSyncTerminals.delete(envName);
    closeTerm(cached.terminalId);
  } else if (cached) {
    const sent = await attemptSendText(cached.terminalId, true);
    if (sent.status === "accepted") {
      terminalId = cached.terminalId;
      reusing = true;
      reusableSession = true;
      mode = "send";
    } else if (sent.status === "fail") {
      return fail(sent.error, sent.fallback, "send");
    } else {
      mode = "recreate";
    }
  }

  if (!reusing) {
    if (isAborted()) return fail("插件已卸载，取消打开远端终端。", false);
    let needOneShot = !canUseSendText();
    if (!needOneShot) {
      const created = await createHostTerminal({ workspaceId: wt.workspaceId, title });
      if (!created.ok) return fail(created.error, created.fallback);
      if (isAborted()) {
        if (inFlightHostApiTerminals.has(created.terminalId)) closeTerm(created.terminalId);
        return fail("插件已卸载，已关闭远端终端。", false);
      }
      const sent = await attemptSendText(created.terminalId, false);
      if (sent.status === "accepted") {
        terminalId = created.terminalId;
        reusableSession = true;
      } else if (sent.status === "fail") {
        return fail(sent.error, sent.fallback);
      } else {
        needOneShot = true;
      }
    }
    if (needOneShot) {
      const oneShot = await createHostTerminal({ workspaceId: wt.workspaceId, title, command });
      if (!oneShot.ok) return fail(oneShot.error, oneShot.fallback);
      terminalId = oneShot.terminalId;
      reusableSession = false;
    }
    if (isAborted()) {
      if (inFlightHostApiTerminals.has(terminalId)) closeTerm(terminalId);
      return fail("插件已卸载，已关闭远端终端。", false);
    }
  }

  const deadline = Date.now() + opts.timeoutMs;
  let pollAttempt = 0;
  let keepReusable = false;
  try {
    while (true) {
      const tRead = Date.now();
      readPolls += 1;
      let res: { readonly lines?: readonly string[]; readonly truncated?: boolean } | null;
      try {
        res = (await withCallTimeout(
          hostApi.call("terminal.read", { terminalId, maxLines: 2000 }),
          Math.min(8_000, Math.max(1_000, deadline - Date.now())),
          "terminal.read",
        )) as typeof res;
      } catch (err) {
        const retryAfterMs = extractRateLimitRetryAfterMs(err);
        if (retryAfterMs !== null && Date.now() < deadline && !isAborted()) {
          await sleep(Math.min(retryAfterMs, Math.max(50, deadline - Date.now())));
          continue;
        }
        return fail(
          `Host API terminal.read 失败: ${extractExecErrorDetail(err)}`,
          opts.isReadOnly && readPolls === 1 && isHostApiUnsupportedError(err),
        );
      } finally {
        readMs += Date.now() - tRead;
      }
      const lastLines = Array.isArray(res?.lines) ? res.lines : [];
      const lastTruncated = Boolean(res?.truncated);
      const done = opts.isDone(lastLines);
      if (done || Date.now() >= deadline) {
        if (done && reusableSession && !lastTruncated && lastLines.length < HOST_API_SCROLLBACK_ROTATE_LINES && !isAborted()) {
          inFlightHostApiTerminals.delete(terminalId);
          hostApiSyncTerminals.set(envName, { terminalId, workspaceId: wt.workspaceId, isWindows: wt.isWindows, hostApi });
          keepReusable = true;
        }
        return { ok: true, lines: lastLines, truncated: lastTruncated, metrics: snapMetrics() };
      }
      if (isAborted()) return fail("插件已卸载，已中止远端读取。", false);
      if (opts.pollIntervalMs <= 0) return { ok: true, lines: lastLines, truncated: lastTruncated, metrics: snapMetrics() };
      const step = pollAttempt === 0 ? 40 : pollAttempt === 1 ? 80 : pollAttempt === 2 ? 120 : 200;
      await sleep(Math.min(step, opts.pollIntervalMs));
      pollAttempt += 1;
    }
  } finally {
    if (!keepReusable) {
      if (hostApiSyncTerminals.get(envName)?.terminalId === terminalId) hostApiSyncTerminals.delete(envName);
      if (terminalId && (inFlightHostApiTerminals.has(terminalId) || (reusing && !isAborted()))) closeTerm(terminalId);
    }
  }
}

async function fetchChunkedRemotePayload(
  manifest: RemoteChunkManifest,
  isWindows: boolean,
  runStep: (
    rawCmd: string,
    nonce: string,
  ) => Promise<{ readonly ok: true; readonly lines: readonly string[] } | { readonly ok: false; readonly error: string }>,
): Promise<ReturnType<typeof extractMarkedCliJson>> {
  const totalSlices = Math.ceil(manifest.totalChars / CHUNK_SLICE_CHARS);
  if (totalSlices > CHUNK_MAX_SLICES) {
    const cleanNonce = randomBytes(4).toString("hex");
    await runStep(buildChunkCleanupCommand(manifest.token, isWindows, { nonce: cleanNonce }), cleanNonce).catch(() => {});
    return {
      ok: false,
      error: `远端输出过大（${manifest.totalChars} 字符，超出 ${CHUNK_MAX_SLICES} 分片上限）。`,
    };
  }
  const parts: string[] = [];
  let cleaned = false;
  try {
    for (let idx = 0; idx < totalSlices; idx += 1) {
      const offset = idx * CHUNK_SLICE_CHARS;
      const len = Math.min(CHUNK_SLICE_CHARS, manifest.totalChars - offset);
      const isLast = idx === totalSlices - 1;
      const sliceNonce = randomBytes(4).toString("hex");
      const cmd = buildChunkSliceCommand(manifest.token, offset, len, isWindows, { nonce: sliceNonce, cleanup: isLast });
      const stepRes = await runStep(cmd, sliceNonce);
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
    return {
      ok: false,
      error: `远端分页输出长度不一致（预期 ${manifest.totalChars}，实际 ${combined.length}）。`,
    };
  }
  return decodeEncodedCliJson(combined, manifest.encoding, manifest.exitCode, false);
}

async function runMarkedHostApiCommand(opts: {
  readonly hostApi: HostApiBridge;
  readonly envName: string;
  readonly wt: HostApiPairedWorktree;
  readonly buildCmd: (nonce: string) => string;
  readonly timeoutMs: number;
  readonly createTimeoutMs?: number | undefined;
  readonly pollIntervalMs: number;
  readonly startEpoch: number;
  readonly isReadOnly: boolean;
  readonly enqueue?: boolean;
  readonly abortMsg?: string;
}): Promise<{
  readonly hostRun: Awaited<ReturnType<typeof runPairedTerminalViaHostApi>>;
  readonly extracted: ReturnType<typeof extractMarkedCliJson> | null;
} | null> {
  const runSingleHostStep = async (rawCmd: string, nonce: string) => {
    const hostCmd = opts.wt.isWindows ? wrapWindowsHostApiCommand(rawCmd) : rawCmd;
    if (!hostCmd) return null;
    const run = () => {
      if (opts.enqueue && isSyncAborted(opts.startEpoch)) {
        return Promise.resolve({
          ok: false as const,
          fallback: false,
          error: opts.abortMsg ?? "插件已卸载，取消远端命令。",
          metrics: { mode: "create" as const, stageMs: 0, readPolls: 0, readMs: 0, totalMs: 0, spawns: 0 },
        });
      }
      return runPairedTerminalViaHostApi(opts.hostApi, opts.envName, opts.wt, "[owlgate · sync]", hostCmd, {
        timeoutMs: opts.timeoutMs,
        ...(opts.createTimeoutMs !== undefined ? { createTimeoutMs: opts.createTimeoutMs } : {}),
        pollIntervalMs: opts.pollIntervalMs,
        startEpoch: opts.startEpoch,
        isReadOnly: opts.isReadOnly,
        reuse: true,
        isDone: (lines) => isMarkedCommandDone(lines, nonce),
      });
    };
    return opts.enqueue ? enqueueEnvCommand(opts.envName, run) : run();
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
        if (!sRun) return { ok: false as const, error: "远端分片读取命令超出长度上限。" };
        return sRun.ok ? { ok: true as const, lines: sRun.lines } : { ok: false as const, error: sRun.error };
      });
      return { hostRun, extracted };
    }
    const extracted = extractMarkedCliJson(hostRun.lines, { nonce, truncated: hostRun.truncated });
    return { hostRun, extracted };
  };
  let res = await attempt();
  if (!res) return null;
  if (res.hostRun.ok && res.extracted && !res.extracted.ok && !res.extracted.cliMissing) {
    closeSyncTerminalForEnv(opts.envName);
    if (opts.isReadOnly && (res.extracted.truncated || res.hostRun.metrics.mode === "send")) {
      const retry = await attempt();
      if (retry) res = retry;
    }
  }
  return res;
}

function finalizeRemoteCliOutput(
  extracted: ReturnType<typeof extractMarkedCliJson>,
  report: (ok: boolean, error?: string) => void,
): RemoteCliResult {
  if (!extracted.ok) {
    report(false, extracted.error);
    return { ok: false, output: null, ...(extracted.cliMissing ? { cliMissing: true } : {}), error: extracted.error };
  }
  const checked = validateCliOutput(JSON.parse(extracted.jsonText) as unknown);
  if (!checked.ok) {
    report(false, "远端 JSON 未通过 schema 校验。");
    return { ok: false, output: null, error: "远端 JSON 未通过 schema 校验。" };
  }
  const errMsg = checked.value.ok ? undefined : (checked.value.error?.message ?? "远端命令执行失败");
  report(checked.value.ok, errMsg);
  return { ok: checked.value.ok, output: checked.value, ...(errMsg ? { error: errMsg } : {}) };
}

export async function runCliOnPairedEnv(
  envName: string,
  args: readonly string[],
  opts: {
    readonly orcaBin?: string;
    readonly timeoutMs?: number;
    readonly createTimeoutMs?: number;
    readonly pollIntervalMs?: number;
    readonly runJson?: RunOrcaJsonFn;
    readonly hostApi?: HostApiBridge;
    readonly envId?: string | null;
    readonly runtimeId?: string | null;
    readonly onExecDiag?: (diag: RemoteExecDiag) => void;
    readonly onDiag?: (level: "info" | "warn" | "error", detail: string) => void;
    readonly onWorktrees?: (envName: string, worktrees: readonly PairedEnvWorktreeEntry[]) => void;
  } = {},
): Promise<RemoteCliResult> {
  const tTotal = Date.now();
  const startEpoch = syncTerminalEpoch;
  if (syncTransportDeactivated) return { ok: false, output: null, error: `插件已卸载，取消在 ${envName} 执行远端命令。` };
  return enqueueEnvCommand(envName, async () => {
    if (syncTransportDeactivated || syncTerminalEpoch !== startEpoch) {
      return { ok: false, output: null, error: `插件已卸载，取消在 ${envName} 执行远端命令。` };
    }
    const cmdLabel = args.slice(0, 2).join(" ") || "cli";
    const isReadOnly = isReadOnlyRemoteArgs(args);

    if (opts.hostApi) {
      const viaHost = await resolvePairedEnvViaHostApi(opts.hostApi, envName, opts.envId, 10_000, {
        runtimeId: opts.runtimeId ?? null,
      });
      if (viaHost.ok) {
        if (viaHost.wt.worktrees.length > 0) opts.onWorktrees?.(envName, viaHost.wt.worktrees);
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
          const reportHost = (ok: boolean, error?: string) =>
            opts.onExecDiag?.({
              envName,
              command: cmdLabel,
              transport: "host_api",
              ...hostRun.metrics,
              totalMs: Date.now() - tTotal,
              spawns: 0,
              ok,
              ...(error ? { error } : {}),
            });
          if (hostRun.ok && extracted) return finalizeRemoteCliOutput(extracted, reportHost);
          if (!hostRun.ok) {
            if (!hostRun.fallback) {
              reportHost(false, hostRun.error);
              return { ok: false, output: null, error: hostRun.error };
            }
            opts.onDiag?.("warn", `Host API fallback to CLI for ${envName} (${cmdLabel}): ${hostRun.error}`);
          }
        } else {
          opts.onDiag?.("info", `Host API Windows command too long for ${envName} (${cmdLabel}); falling back to CLI`);
        }
      } else if (viaHost.shortCircuited) {
        if (viaHost.firstShortCircuit) {
          opts.onDiag?.("info", `Host API paired workspace probe skipped (${viaHost.reason}); using CLI transport`);
        }
      } else {
        opts.onDiag?.("warn", `Host API workspace lookup fallback for ${envName} (${cmdLabel}): ${viaHost.reason}`);
      }
    }

    const orcaBin = opts.orcaBin ?? resolveOrcaCliBin();
    const runJson = opts.runJson ?? runOrcaJsonAsync;
    const cachedWt = envWorktreeCache.get(envName);
    const curStamp = environmentsConfigFingerprint();
    const hadWtCache = Boolean(cachedWt && cachedWt.selector && (curStamp === null || cachedWt.stamp === curStamp));
    const wt = await resolvePairedEnvWorktreeAsync(orcaBin, envName, runJson, false, opts.onWorktrees);
    const wtSpawns = hadWtCache ? 0 : 1;
    if (!wt) {
      const error = `主机 ${envName} 上未找到可用工作区或未连通。`;
      opts.onExecDiag?.({
        envName,
        command: cmdLabel,
        transport: "orca_subprocess",
        mode: "create",
        stageMs: 0,
        readPolls: 0,
        readMs: 0,
        totalMs: Date.now() - tTotal,
        spawns: wtSpawns,
        ok: false,
        error,
      });
      return { ok: false, output: null, error };
    }

    const subNonce = randomBytes(4).toString("hex");
    let extraSpawns = 0;
    const runSubStep = (stepCmd: string, stepNonce: string) =>
      runPairedTerminalOnce(orcaBin, envName, wt, "[owlgate · sync]", stepCmd, {
        timeoutMs: opts.timeoutMs ?? 20_000,
        pollIntervalMs: opts.pollIntervalMs ?? 250,
        reuse: true,
        runJson,
        startEpoch,
        isDone: (lines) => isMarkedCommandDone(lines, stepNonce),
      });
    const run = await runSubStep(buildPairedEnvCommand(args, wt.isWindows, { nonce: subNonce }), subNonce);
    const report = (ok: boolean, error?: string) =>
      opts.onExecDiag?.({
        envName,
        command: cmdLabel,
        transport: "orca_subprocess",
        ...run.metrics,
        totalMs: Date.now() - tTotal,
        spawns: run.metrics.spawns + wtSpawns + extraSpawns,
        ok,
        ...(error ? { error } : {}),
      });
    if (!run.ok) {
      report(false, run.error);
      return { ok: false, output: null, error: run.error };
    }
    const manifest = extractChunkedManifest(run.lines, { nonce: subNonce });
    const extracted = manifest
      ? await fetchChunkedRemotePayload(manifest, wt.isWindows, async (sliceCmd, sliceNonce) => {
          const sRun = await runSubStep(sliceCmd, sliceNonce);
          extraSpawns += sRun.metrics.spawns;
          return sRun.ok ? { ok: true as const, lines: sRun.lines } : { ok: false as const, error: sRun.error };
        })
      : extractMarkedCliJson(run.lines, { nonce: subNonce, truncated: run.truncated });
    return finalizeRemoteCliOutput(extracted, report);
  });
}

export function resolveInstallChunkSize(
  orcaBin: string,
  explicitChunkSize?: number,
  platform: NodeJS.Platform = process.platform,
): number {
  if (explicitChunkSize !== undefined) return Math.max(256, explicitChunkSize);
  if (platform === "win32") return /\.(?:cmd|bat)$/i.test(orcaBin.trim()) ? 6_000 : 24_000;
  return 32_000;
}

const REMOTE_BUNDLED_INSTALLER_JS = String.raw`const fs = require("node:fs"), path = require("node:path"), os = require("node:os");
const payloadFile = process.argv[2], nodeBin = process.execPath, isWin = process.platform === "win32";
const installRoot = isWin
  ? path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local"), "owlgate")
  : path.join(os.homedir(), ".local", "share", "owlgate");
const suffix = process.pid + "-" + Math.random().toString(36).slice(2, 10);
const staging = path.join(installRoot, ".staging-" + suffix);
const backup = path.join(installRoot, ".backup-" + suffix);
const lockFile = path.join(installRoot, ".install.lock");
const allowed = new Set([
  "bin/owlgate.mjs", "bin/owlgate.bundle.mjs", "policy/default.yaml", "policy/l2-rules.yaml",
  "prompts/reviewer.md", "prompts/oracle-plan.md", "prompts/oracle-decide.md", "prompts/oracle-arbitrate.md",
]);
const required = ["bin/owlgate.mjs", "bin/owlgate.bundle.mjs", "policy/default.yaml", "policy/l2-rules.yaml"];
const LEGACY_WIN_LOCAL_RE = /^"([A-Za-z]:[\\/][^"%*?]+)"\s+"([A-Za-z]:[\\/][^"%*?]+[\\/]bin[\\/]owlgate\.mjs)"\s+%\*$/i;
const LEGACY_WIN_REMOTE_RE = /^node\s+"([^"]+)"\s+%\*$/i;
const LEGACY_POSIX_REMOTE_RE = /^exec\s+"[^"]+"\s+"([^"]+)"\s+"\$@"$/;
const ORCA_PLUGINS_RE =
  /[\\/](?:appdata[\\/](?:roaming|local)|\.config|library[\\/]application support)[\\/]orca[\\/]plugins[\\/][^\\/]*owlgate[^\\/]*[\\/]bin[\\/]owlgate\.mjs$/i;
const normWin = (p) => p.replace(/[\\/]+/g, "\\").replace(/\\$/, "").toLowerCase();
const rm = (p, rec) => { try { fs.rmSync(p, rec ? { recursive: true, force: true } : { force: true }); } catch {} };
const hasMarkerLine = (t, m, ci) => t.split(/\r?\n/).some((l) => (ci ? l.trim().toLowerCase() : l.trim()) === (ci ? m.toLowerCase() : m));
const isLegacyShim = (text, expectedRemoteEntry) => {
  const ls = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (!isWin) {
    const m = ls.length === 2 && ls[0] === "#!/bin/sh" ? LEGACY_POSIX_REMOTE_RE.exec(ls[1]) : null;
    return Boolean(m && m[1] === expectedRemoteEntry);
  }
  if (ls.length === 4 && ls[0].toLowerCase() === "@echo off" &&
      ls[1].toLowerCase() === "setlocal" && ls[2] === 'set "ELECTRON_RUN_AS_NODE=1"') {
    const m = LEGACY_WIN_LOCAL_RE.exec(ls[3]);
    if (m && m[2] && ORCA_PLUGINS_RE.test(m[2])) return true;
  }
  if (ls.length === 2 && ls[0].toLowerCase() === "@echo off" && expectedRemoteEntry) {
    const m = LEGACY_WIN_REMOTE_RE.exec(ls[1]);
    if (m && m[1] && !m[1].includes("%") && normWin(m[1]) === normWin(expectedRemoteEntry)) return true;
  }
  return false;
};
const assertNotSymlink = (target, kind, msg) => {
  try {
    const st = fs.lstatSync(target);
    if (st.isSymbolicLink() || (kind === "dir" ? !st.isDirectory() : !st.isFile())) throw new Error(msg);
  } catch (e) { if (!e || e.code !== "ENOENT") throw e; }
};
const swapped = [];
let committed = false, restoreFailed = false, lockAcquired = false;
let shimTmp = null, shimBakPath = null, shimPreserved = false;
const cleanup = (keepBackup) => {
  if (shimTmp) rm(shimTmp, false);
  if (!keepBackup) { rm(backup, true); if (shimBakPath) rm(shimBakPath, false); }
  rm(staging, true);
  if (lockAcquired) { lockAcquired = false; rm(lockFile, false); }
};
const swapIn = (src, dst, bak, isShim) => {
  let hadPrev = false;
  if (fs.existsSync(dst)) {
    if (!isShim) fs.mkdirSync(path.dirname(bak), { recursive: true });
    fs.renameSync(dst, bak);
    hadPrev = true;
    if (isShim) shimBakPath = bak;
  }
  try {
    fs.renameSync(src, dst);
    if (isShim) shimTmp = null;
    swapped.push({ dst, bak, hadPrev });
  } catch (err) {
    if (hadPrev) {
      try { fs.renameSync(bak, dst); if (isShim) shimBakPath = null; }
      catch { restoreFailed = true; }
    }
    throw err;
  }
};
try {
  const parsed = JSON.parse(fs.readFileSync(payloadFile, "utf8"));
  if (!parsed || typeof parsed !== "object" || !parsed.files || typeof parsed.files !== "object")
    throw new Error("Invalid bundle payload");
  for (const req of required) if (typeof parsed.files[req] !== "string") throw new Error("Missing " + req);
  const entries = Object.entries(parsed.files);
  for (const [rel, content] of entries) {
    if (!allowed.has(rel) || typeof content !== "string") throw new Error("Unexpected file " + rel);
  }
  const topDirs = [...new Set(entries.map(([rel]) => rel.split("/")[0]))];
  assertNotSymlink(installRoot, "dir", "Install root is not a directory");
  fs.mkdirSync(installRoot, { recursive: true });
  if (fs.existsSync(lockFile)) {
    let stale = false;
    try {
      const rawPid = fs.readFileSync(lockFile, "utf8").trim(), lp = Number.parseInt(rawPid, 10);
      if (!rawPid || !Number.isFinite(lp) || lp <= 0) stale = true;
      else { try { process.kill(lp, 0); } catch (ke) { if (ke && ke.code === "ESRCH") stale = true; } }
      if (!stale) {
        const lst = fs.lstatSync(lockFile);
        if (lst && typeof lst.mtimeMs === "number" && Date.now() - lst.mtimeMs > 10 * 60_000) stale = true;
      }
    } catch { stale = true; }
    if (stale) rm(lockFile, false);
    else throw new Error("Another OwlGate install is already in progress");
  }
  try {
    fs.writeFileSync(lockFile, String(process.pid), { encoding: "utf8", flag: "wx" });
    lockAcquired = true;
  } catch (le) {
    if (!le || le.code !== "EEXIST") rm(lockFile, false);
    throw le;
  }
  for (const sub of topDirs) assertNotSymlink(path.join(installRoot, sub), "dir", "Target path is not a directory: " + sub);
  for (const [rel] of entries) assertNotSymlink(path.join(installRoot, ...rel.split("/")), "file", "Target file is not a regular file: " + rel);
  fs.mkdirSync(staging, { recursive: true });
  for (const [rel, content] of entries) {
    const stg = path.join(staging, ...rel.split("/"));
    fs.mkdirSync(path.dirname(stg), { recursive: true });
    fs.writeFileSync(stg, content, "utf8");
  }
  if (!isWin) fs.chmodSync(path.join(staging, "bin", "owlgate.mjs"), 0o755);
  fs.mkdirSync(backup, { recursive: true });
  for (const [rel] of entries) {
    const parts = rel.split("/"), dst = path.join(installRoot, ...parts);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    swapIn(path.join(staging, ...parts), dst, path.join(backup, ...parts), false);
  }
  const legacyEntry = path.join(installRoot, "bin", "owlgate.mjs");
  const bundle = path.join(installRoot, "bin", "owlgate.bundle.mjs");
  const shimDir = isWin ? installRoot : path.join(os.homedir(), ".local", "bin");
  if (!isWin) fs.mkdirSync(shimDir, { recursive: true });
  const shim = path.join(shimDir, isWin ? "owlgate.cmd" : "owlgate");
  const marker = isWin ? "rem owlgate-plugin-shim" : "# owlgate-plugin-shim";
  let exists = false, managed = true;
  try {
    const st = fs.lstatSync(shim);
    exists = true;
    managed = !st.isSymbolicLink() && st.isFile() && (() => {
      const cur = fs.readFileSync(shim, "utf8");
      return hasMarkerLine(cur, marker, isWin) || isLegacyShim(cur, legacyEntry);
    })();
  } catch (e) { if (!e || e.code !== "ENOENT") { exists = true; managed = false; } }
  if (exists && !managed) shimPreserved = true;
  else {
    const q = (s) => "'" + s.replace(/'/g, "'\\''") + "'";
    const desired = isWin
      ? "@echo off\r\n" + marker + "\r\nsetlocal\r\nset \"NODE_USE_ENV_PROXY=1\"\r\n\"" + nodeBin + "\" \"" + bundle + "\" %*\r\n"
      : "#!/bin/sh\n" + marker + "\nNODE_USE_ENV_PROXY=1 exec " + q(nodeBin) + " " + q(bundle) + " \"$@\"\n";
    shimTmp = path.join(shimDir, ".owlgate-shim-" + suffix);
    if (!isWin) { fs.writeFileSync(shimTmp, desired, { encoding: "utf8", mode: 0o755 }); fs.chmodSync(shimTmp, 0o755); }
    else fs.writeFileSync(shimTmp, desired, "utf8");
    swapIn(shimTmp, shim, path.join(shimDir, ".owlgate-shim-bak-" + suffix), true);
  }
  committed = true;
} catch (err) {
  if (!committed) for (let i = swapped.length - 1; i >= 0; i -= 1) {
    const step = swapped[i];
    if (step.hadPrev) {
      try { fs.renameSync(step.bak, step.dst); }
      catch { try { fs.rmSync(step.dst, { force: true }); fs.renameSync(step.bak, step.dst); } catch { restoreFailed = true; } }
    } else rm(step.dst, false);
  }
  cleanup(restoreFailed);
  const msg = (err && err.message ? err.message : String(err)) + (restoreFailed ? " (backup retained at " + backup + ")" : "");
  process.stdout.write("\n@@OG" + "-INSTALL-ERR " + msg.replace(/[\r\n]+/g, " ") + "\n");
  process.exit(1);
}
cleanup(false);
process.stdout.write("\n@@OG" + "-INSTALL-OK" + (shimPreserved ? " SHIM-PRESERVED" : "") + "\n");
process.exit(0);`;

const REMOTE_BOOTSTRAP_LINES = [
  'const R=require,f=R("fs"),H=process.argv.at(-1),B="@@OG"+"-PAYLOAD-BEGIN",E="@@OG"+"-PAYLOAD-END";',
  'let b="",d=0,F=e=>{if(!d){d=1;process.stdout.write("\\n@@OG"+"-INSTALL-ERR "+String(e&&e.message||e).replace(/\\s+/g," ")+"\\n");process.exit(1)}};',
  "try{if(process.stdin.isTTY&&process.stdin.setRawMode)process.stdin.setRawMode(true)}catch{}",
  'process.stdin.setEncoding("utf8").on("data",k=>{if(d)return;b+=k;if(b.length>1e7)return F("limit");const j=b.indexOf(E);if(j<0)return;d=1;let t="",r=1;',
  'try{const i=b.indexOf(B);if(i<0||i>j)throw"delims";const g=Buffer.from(b.slice(i+B.length,j).replace(/\\x1b\\[[0-9;?]*[ -/]*[@-~]/g,"").replace(/[^A-Za-z0-9+/=]/g,""),"base64");',
  'if(R("crypto").createHash("sha256").update(g).digest("hex")!==H)throw"Payload SHA-256 mismatch";',
  'const u=R("zlib").gunzipSync(g);t=f.mkdtempSync(R("os").tmpdir()+"/og-");f.writeFileSync(t+"/i.cjs",JSON.parse(u).installer);f.writeFileSync(t+"/p.json",u);',
  'r=R("child_process").spawnSync(process.execPath,[t+"/i.cjs",t+"/p.json"],{stdio:"inherit"}).status??1}catch(e){d=0;return F(e)}finally{if(t)f.rmSync(t,{recursive:true,force:true})}process.exit(r)}).on("end",()=>F("eof"));',
  'process.stdout.write("\\n@@OG"+"-INSTALL-READY\\n");',
] as const;

export function packBundledCliPayload(
  pluginRoot = resolvePluginRoot(),
): { readonly ok: true; readonly payload: BundledCliPayload } | { readonly ok: false; readonly error: string } {
  const files: Record<string, string> = {};
  const fileNames: string[] = [];
  for (const [list, req] of [
    [BUNDLED_CLI_REQUIRED_FILES, true],
    [BUNDLED_CLI_OPTIONAL_FILES, false],
  ] as const) {
    for (const rel of list) {
      const abs = join(pluginRoot, ...rel.split("/"));
      if (!existsSync(abs)) {
        if (req) return { ok: false, error: `未找到插件内置的 CLI 文件：${rel}` };
        continue;
      }
      files[rel] = readFileSync(abs, "utf8");
      fileNames.push(rel);
    }
  }
  const gz = gzipSync(Buffer.from(JSON.stringify({ installer: REMOTE_BUNDLED_INSTALLER_JS, files }), "utf8"), { level: 9 });
  return {
    ok: true,
    payload: {
      version: PLUGIN_VERSION,
      sha256: createHash("sha256").update(gz).digest("hex"),
      base64: gz.toString("base64"),
      fileNames,
    },
  };
}

export function buildCliInstallCommand(isWindows: boolean, expectedSha256: string): string {
  const sha = expectedSha256.trim().toLowerCase();
  if (!SHA256_HEX_RE.test(sha)) throw new Error(`Invalid payload SHA-256 digest: ${expectedSha256}`);
  if (isWindows) {
    return [
      `try { $ErrorActionPreference = "Stop"; `,
      `$nodeCmd = Get-Command node -ErrorAction Stop; $nodeBin = $nodeCmd.Source; `,
      `$nodeMaj = [int](& $nodeBin -p "process.versions.node.split('.')[0]"); `,
      `if ($nodeMaj -lt 24) { throw "Node >= 24 required (found $nodeMaj)" }; `,
      `$r = "$env:LOCALAPPDATA\\owlgate"; $boot = "$r\\.boot-$PID-$(Get-Random)"; `,
      `New-Item -ItemType Directory -Force -Path $boot | Out-Null; `,
      `try { $code = '${REMOTE_BOOTSTRAP_LINES.join(" ")}'; `,
      `Set-Content -LiteralPath "$boot\\boot.cjs" -Value $code -Encoding Ascii; `,
      `& $nodeBin "$boot\\boot.cjs" "${sha}"; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE } `,
      `} finally { Remove-Item -Recurse -Force -ErrorAction SilentlyContinue $boot } `,
      `} catch { Write-Output ("@@OG" + "-INSTALL-ERR " + $_.Exception.Message) }`,
    ].join("");
  }
  return [
    `N=""; for c in "$(command -v node 2>/dev/null)" $(find "$HOME/.local/orca-server" -maxdepth 4 -name node -type f 2>/dev/null); do [ -x "$c" ] && "$c" -e 'process.exit(parseInt(process.versions.node)<24?1:0)' </dev/null 2>/dev/null && { N="$c"; break; }; done`,
    `if [ -z "$N" ]; then printf '\\n%s%s Node >= 24 required\\n' '@@OG' '-INSTALL-ERR'; else`,
    `stty -echo -icanon 2>/dev/null || true`,
    `"$N" -e '${REMOTE_BOOTSTRAP_LINES.join("\n")}' "${sha}"`,
    `fi`,
  ].join("\n");
}

export async function installCliOnPairedEnv(
  envName: string,
  opts: { readonly orcaBin?: string; readonly timeoutMs?: number; readonly pluginRoot?: string; readonly chunkSize?: number } = {},
): Promise<{ readonly ok: boolean; readonly message: string }> {
  const packed = packBundledCliPayload(opts.pluginRoot);
  if (!packed.ok) return { ok: false, message: packed.error };
  const { payload } = packed;
  const deadline = Date.now() + (opts.timeoutMs ?? 90_000);
  const startEpoch = syncTerminalEpoch;
  if (syncTransportDeactivated) return { ok: false, message: `插件已卸载，取消在 ${envName} 安装 CLI。` };
  return enqueueEnvCommand(envName, async () => {
    const isDeactivated = () => syncTransportDeactivated || syncTerminalEpoch !== startEpoch;
    const assertActive = () => {
      if (isDeactivated()) throw new Error(`插件已卸载，取消在 ${envName} 安装 CLI。`);
    };
    if (isDeactivated()) return { ok: false, message: `插件已卸载，取消在 ${envName} 安装 CLI。` };
    const orcaBin = opts.orcaBin ?? resolveOrcaCliBin();
    const chunkSize = resolveInstallChunkSize(orcaBin, opts.chunkSize);
    const wt = await resolvePairedEnvWorktreeAsync(orcaBin, envName);
    if (isDeactivated()) return { ok: false, message: `插件已卸载，取消在 ${envName} 安装 CLI。` };
    if (!wt) return { ok: false, message: `主机 ${envName} 上未找到可用工作区。` };

    let handle = "";
    try {
      const createBudget = deadline - Date.now();
      if (createBudget <= 0) return { ok: false, message: `${envName} 安装超时，请检查配对主机连通性。` };
      handle = await createTrackedSubprocessTerminal({
        orcaBin,
        envName,
        wt,
        title: "[owlgate · install]",
        command: buildCliInstallCommand(wt.isWindows, payload.sha256),
        timeoutMs: Math.min(12_000, createBudget),
        runJson: runOrcaJsonAsync,
      });
    } catch (err) {
      envWorktreeCache.delete(envName);
      return { ok: false, message: `无法在 ${envName} 打开终端: ${extractExecErrorDetail(err)}` };
    }
    if (!handle) {
      envWorktreeCache.delete(envName);
      return { ok: false, message: `主机 ${envName} 未返回终端句柄。` };
    }

    const accumulated: string[] = [];
    const pollState: { cursor: number | null; rewound: boolean } = { cursor: null, rewound: false };
    const pollFor = (pred: (line: string) => boolean, pollDeadline: number) =>
      pollSubprocessTerminal({
        orcaBin,
        envName,
        handle,
        runJson: runOrcaJsonAsync,
        accumulated,
        state: pollState,
        rewindInitialCursor: null,
        isDone: (lines) => lines.some((raw) => pred(cleanTerminalLine(raw).trim())),
        deadline: pollDeadline,
        pollIntervalMs: 350,
        sleepStep: (a) => (a === 0 ? 100 : a === 1 ? 200 : 350),
        checkAborted: assertActive,
      });

    try {
      assertActive();
      const { done: ready } = await pollFor(
        (t) => t === INSTALL_READY_MARKER || INSTALL_ERR_RE.test(t),
        Math.min(deadline, Date.now() + 20_000),
      );
      const earlyErr = accumulated.map(cleanTerminalLine).find((l) => INSTALL_ERR_RE.test(l.trim()));
      if (earlyErr) return { ok: false, message: `${envName} 安装失败：${earlyErr.trim()}` };
      if (!ready) return { ok: false, message: `${envName} 安装器启动超时，请检查配对主机 Node >= 24。` };

      const framedPayload = `${PAYLOAD_BEGIN_MARKER}${payload.base64}${PAYLOAD_END_MARKER}`;
      const totalChunks = Math.ceil(framedPayload.length / chunkSize);
      for (let i = 0, chunkIdx = 1; i < framedPayload.length; i += chunkSize, chunkIdx += 1) {
        assertActive();
        const remainingMs = deadline - Date.now();
        if (remainingMs <= 0) {
          throw new Error(`${envName} 安装包传输超时（第 ${chunkIdx}/${totalChunks} 段），请检查配对主机连通性。`);
        }
        let sent: Record<string, unknown>;
        try {
          sent = await runOrcaJsonAsync(
            orcaBin,
            ["terminal", "send", "--environment", envName, "--terminal", handle, "--text", framedPayload.slice(i, i + chunkSize)],
            Math.min(25_000, remainingMs),
          );
        } catch (err) {
          if (isExecTimeoutError(err) || Date.now() >= deadline) {
            throw new Error(`${envName} 安装包传输超时（第 ${chunkIdx}/${totalChunks} 段），请检查配对主机连通性。`);
          }
          throw new Error(`向 ${envName} 传输安装包失败（第 ${chunkIdx}/${totalChunks} 段）：${extractExecErrorDetail(err)}`);
        }
        if (sent?.["ok"] === false) {
          throw new Error(`向 ${envName} 传输安装包失败（第 ${chunkIdx}/${totalChunks} 段）：${extractExecErrorDetail(sent["error"] ?? "terminal send failed")}`);
        }
        if (Date.now() >= deadline) throw new Error(`${envName} 安装超时，请检查配对主机连通性。`);
      }

      await pollFor((t) => INSTALL_OK_RE.test(t) || INSTALL_ERR_RE.test(t), deadline);
      const okLine = accumulated.map((l) => cleanTerminalLine(l).trim()).find((l) => INSTALL_OK_RE.test(l));
      if (okLine) {
        closeSyncTerminalForEnv(envName);
        return {
          ok: true,
          message: okLine.includes("SHIM-PRESERVED")
            ? `${envName} CLI 已同步为插件内置版本 v${payload.version}（已保留现有的非插件管理 shim）`
            : `${envName} CLI 已同步为插件内置版本 v${payload.version}`,
        };
      }
      const errLine = accumulated.map(cleanTerminalLine).find((l) => INSTALL_ERR_RE.test(l.trim()));
      return {
        ok: false,
        message: errLine ? `${envName} 安装失败：${errLine.trim()}` : `${envName} 安装超时，请检查配对主机连通性与 Node >= 24。`,
      };
    } catch (err) {
      return { ok: false, message: extractExecErrorDetail(err) };
    } finally {
      if (inFlightSyncTerminals.delete(handle)) {
        await trackClose(runOrcaJsonAsync(orcaBin, subTermArgs("close", envName, handle), 6_000));
      }
    }
  });
}

const SAFE_RESUME_SESSION_ID_RE = /^[A-Za-z0-9._:-]{1,160}$/;

function buildRemoteAgentResumeCommand(agent: string, sessionId: string): string | null {
  const cleanId = sessionId.trim();
  if (!SAFE_RESUME_SESSION_ID_RE.test(cleanId)) return null;
  const a = agent.trim().toLowerCase();
  if (a === "claude") return `claude --resume ${cleanId}`;
  if (a === "codex") return `codex resume ${cleanId}`;
  return null;
}

function normJumpPath(p: string | null | undefined): string {
  if (typeof p !== "string") return "";
  let s = p.trim().replace(/\\/g, "/");
  if (!s) return "";
  if (/^\/+$/.test(s)) return "/";
  if (/^[A-Za-z]:\/+$/.test(s)) return `${s[0]!.toLowerCase()}:/`;
  s = s.replace(/\/+$/, "");
  if (/^[A-Za-z]:(\/|$)/.test(s)) s = s.toLowerCase();
  return s;
}

export async function jumpPairedEnvViaCli(
  envName: string,
  req: {
    readonly sessionId?: string | null;
    readonly terminalHandle?: string | null;
    readonly worktreePath: string;
    readonly agent?: string | null;
    readonly running?: boolean;
    readonly allowResume?: boolean;
  },
  opts: {
    readonly orcaBin?: string;
    readonly runJson?: RunOrcaJsonFn;
  } = {},
): Promise<{
  readonly ok: boolean;
  readonly mode: "focused" | "resumed" | "workspace_focused" | "workspace_fallback" | "error";
  readonly message?: string;
}> {
  const orcaBin = opts.orcaBin ?? resolveOrcaCliBin();
  const runJson = opts.runJson ?? runOrcaJsonAsync;
  const wtPath = req.worktreePath.trim();
  const targetNorm = normJumpPath(wtPath);
  const targetAgent = (req.agent ?? "").trim().toLowerCase();
  const targetSession = (req.sessionId ?? "").trim();
  const isOpenOnly = req.allowResume === false || req.running === true;
  const canResume = !isOpenOnly;

  const trySwitchTerminal = async (handle: string): Promise<boolean> => {
    try {
      const res = await runJson(orcaBin, ["terminal", "switch", "--environment", envName, "--terminal", handle], 8_000);
      if (res?.["ok"] !== true) return false;
      const result = res["result"] as { readonly focus?: { readonly navigated?: boolean } } | undefined;
      return result?.focus?.navigated !== false;
    } catch {
      return false;
    }
  };

  const directHandle = req.terminalHandle?.trim() || "";
  if (directHandle && (await trySwitchTerminal(directHandle))) {
    return { ok: true, mode: "focused" };
  }

  interface RemoteTermItem {
    readonly handle: string;
    readonly title: string;
    readonly agent: string;
    readonly sessionId: string;
    readonly worktreePath: string;
  }
  const liveTerms: RemoteTermItem[] = [];
  if (wtPath) {
    try {
      const listRes = await runJson(
        orcaBin,
        ["terminal", "list", "--environment", envName, "--worktree", `path:${wtPath}`],
        8_000,
      );
      const rawList = (listRes?.["result"] as { readonly terminals?: ReadonlyArray<Record<string, unknown>> } | undefined)?.terminals;
      if (Array.isArray(rawList)) {
        for (const item of rawList) {
          if (!item || typeof item !== "object") continue;
          const handle = typeof item["handle"] === "string" ? item["handle"].trim() : "";
          if (!handle) continue;
          const title = typeof item["title"] === "string" ? item["title"].trim() : "";
          if (/^\[owlgate\b/i.test(title)) continue;
          const itemPath = typeof item["worktreePath"] === "string" ? normJumpPath(item["worktreePath"]) : "";
          if (targetNorm && itemPath && itemPath !== targetNorm) continue;
          const agent = typeof item["agentIdentity"] === "string" ? item["agentIdentity"].trim().toLowerCase() : "";
          const rawSess =
            typeof item["sessionId"] === "string" && item["sessionId"].trim()
              ? item["sessionId"].trim()
              : typeof item["agentSessionId"] === "string" && item["agentSessionId"].trim()
                ? item["agentSessionId"].trim()
                : typeof item["externalSessionId"] === "string" && item["externalSessionId"].trim()
                  ? item["externalSessionId"].trim()
                  : "";
          liveTerms.push({ handle, title, agent, sessionId: rawSess, worktreePath: itemPath });
        }
      }
    } catch {
    }
  }

  if (targetSession && liveTerms.length > 0) {
    const bySession = liveTerms.filter((t) => t.sessionId === targetSession);
    if (bySession.length === 1 && (await trySwitchTerminal(bySession[0]!.handle))) {
      return { ok: true, mode: "focused" };
    }
  }

  let resumeError: string | null = null;
  if (canResume && wtPath && targetAgent && targetSession) {
    const resumeCmd = buildRemoteAgentResumeCommand(targetAgent, targetSession);
    if (resumeCmd) {
      try {
        const created = await runJson(
          orcaBin,
          [
            "terminal",
            "create",
            "--environment",
            envName,
            "--worktree",
            `path:${wtPath}`,
            "--title",
            `OwlGate · ${targetAgent}`,
            "--command",
            resumeCmd,
            "--focus",
          ],
          12_000,
        );
        if (created?.["ok"] === true) {
          const r = created["result"] as { readonly terminal?: { readonly handle?: string }; readonly handle?: string } | undefined;
          const createdHandle = (r?.terminal?.handle ?? r?.handle ?? "").trim();
          if (createdHandle) await trySwitchTerminal(createdHandle);
          return { ok: true, mode: "resumed" };
        }
        resumeError = extractExecErrorDetail(created?.["error"] ?? "terminal create failed");
      } catch (err) {
        resumeError = extractExecErrorDetail(err);
      }
    }
  }

  if (wtPath) {
    try {
      const act = await runJson(
        orcaBin,
        ["worktree", "activate", "--environment", envName, "--worktree", `path:${wtPath}`],
        8_000,
      );
      const hw = (act?.["result"] as { readonly hostWindow?: string } | undefined)?.hostWindow;
      if (act?.["ok"] === true && hw && hw !== "none") {
        return {
          ok: true,
          mode: "workspace_focused",
          message: isOpenOnly
            ? `会话运行中，已切换到 ${envName} 对应工作区`
            : resumeError
              ? `已切换到 ${envName} 对应工作区（未能直接恢复会话：${resumeError}）`
              : `已切换到 ${envName} 对应工作区`,
        };
      }
    } catch {
    }
  }

  return {
    ok: false,
    mode: "workspace_fallback",
    message: resumeError
      ? `远端主机 ${envName} 无法自动聚焦会话（${resumeError}），请在 Orca 左侧打开对应远端项目`
      : `远端主机 ${envName} 未找到对应活跃终端，请在 Orca 左侧点击打开对应远端项目`,
  };
}
