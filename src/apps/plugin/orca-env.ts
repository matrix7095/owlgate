import { execFile, spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import {
  CHUNK_TOKEN_RE, cleanTerminalLine, decodeEncodedCliJson, escapeRegExp, extractChunkedManifest,
  extractChunkSlice, extractMarkedCliJson, isMarkedCommandDone, type RemoteChunkManifest,
} from "./terminal-frames.js";
export { decodeEncodedCliJson, extractChunkedManifest, extractChunkSlice, extractMarkedCliJson, type RemoteChunkManifest };
import { parseWorktreeAgents, resolveOrcaCliBin } from "../../adapters/orca-cli/index.js";
import { validateCliOutput, type CliOutput } from "../../contracts/index.js";
import { inferModelFamily, isSupportedGateAgent } from "../../kernel/model-family.js";
import { compareSemver, normalizeVersion } from "../../kernel/utils.js";
import { stripManagedWorktreeBadgePrefix } from "../../kernel/worktree-badge.js";
import type { OrcaWorktreeAgent } from "../../ports/orca.js";
import { isPanelStatus, STATUS_FRAME_LIMIT, STATUS_SESSION_FLAG, STATUS_SESSION_IDLE_MS } from "../shared/panel-status.js";
import { hasHostMethod } from "./host-capabilities.js";
import { callHost } from "./host-rpc.js";
import { PAIRED_ENV_PREFIX } from "./host-key.js";
import { DEFAULT_LOCALE, m, type SupportedLocale } from "./i18n/index.js";
import { normRepoPathKey } from "./policy-utils.js";
import { extractRepoIdFromWorktreeId } from "./worktree-path.js";

export { compareSemver, normalizeVersion, normRepoPathKey };

export const DEFAULT_RELEASE_TAG = "v4.1.2";
export const PLUGIN_VERSION = DEFAULT_RELEASE_TAG.replace(/^v/, "");
export const DNS_RESULT_ORDER_FLAG = "--dns-result-order=ipv4first";
export const HAPPY_EYEBALLS_TIMEOUT_FLAG = "--network-family-autoselection-attempt-timeout=2000";

const RELEASE_TAG_RE = /^v\d+\.\d+\.\d+(?:-[0-9A-Za-z]+(?:\.[0-9A-Za-z]+)*)?$/;
const GATE_EFFORTS = new Set(["low", "medium", "high", "xhigh"]);
const FALLBACK_GATE_AGENTS = ["claude", "codex"] as const;
const [CLI_HOSTS_CACHE_TTL_MS, HOST_API_WORKSPACES_TTL_MS, HOST_API_SCROLLBACK_ROTATE_LINES, MAX_WIN_ENCODED_CMD_CHARS, MAX_TERMINAL_LINES] = [120_000, 60_000, 1_800, 3_500, 20_000];
const [CHUNK_INLINE_MAX_B64_CHARS, CHUNK_SLICE_CHARS, CHUNK_MAX_SLICES] = [STATUS_FRAME_LIMIT, 90_000, 40];
const [POSIX_SEND_MAX_INLINE_BYTES, POSIX_SEND_B64_CHUNK_CHARS] = [768, 384];
const LARGE_OUTPUT_COMMANDS = new Set(["status", "report"]);
const STATUS_TITLE = "[owlgate · status]";
const MANAGED_SYNC_TITLES = new Set(["[owlgate · sync]", "[owlgate · models]", STATUS_TITLE]);
const [UNIX_SHIM_MARKER, WIN_SHIM_MARKER, INSTALL_READY_MARKER, PAYLOAD_BEGIN_MARKER, PAYLOAD_END_MARKER] = ["# owlgate-plugin-shim", "rem owlgate-plugin-shim", "@@OG-INSTALL-READY", "@@OG-PAYLOAD-BEGIN", "@@OG-PAYLOAD-END"];
const [SHA256_HEX_RE, INSTALL_OK_RE, INSTALL_ERR_RE, SAFE_RESUME_SESSION_ID_RE] = [/^[0-9a-f]{64}$/, /^@@OG-INSTALL-OK(?:\s+(.*))?$/, /^@@OG-INSTALL-ERR\b/, /^[A-Za-z0-9_.:-]{1,160}$/];
const ORCA_PLUGINS_DIR_RE = /[\\/](?:appdata[\\/](?:roaming|local)|\.config|library[\\/]application support)[\\/]orca[\\/]plugins[\\/][^\\/]*owlgate[^\\/]*(?:[\\/][^\\/]+)?[\\/]bin[\\/]owlgate\.mjs$/i;
const BUNDLED_CLI_REQUIRED_FILES = ["bin/owlgate.mjs", "bin/owlgate.bundle.mjs", "policy/default.yaml", "policy/l2-rules.yaml"] as const;
const BUNDLED_CLI_OPTIONAL_FILES = [
  "prompts/reviewer.md", "prompts/oracle-plan.md", "prompts/oracle-decide.md", "prompts/oracle-arbitrate.md",
  "policy/rubrics/reviewer-lean-diff.md", "policy/rubrics/reviewer-new-comments.md",
  "policy/rubrics/oracle-plan-sharpen.md", "policy/rubrics/oracle-decide-premortem.md",
] as const;
const HANDLE_GONE_CODE_RE = /^(?:terminal_handle_stale|terminal_not_found|not_found|unknown_terminal)$/i;
const HANDLE_GONE_MSG_RE = /\b(?:terminal_handle_stale|terminal_not_found|no such terminal|terminal (?:not found|does not exist|is closed|already closed)|unknown terminal)\b/i;

export interface OrcaCliHostEntry { readonly hostId: string; readonly label: string; readonly kind: "local" | "environment"; readonly envName?: string; readonly envId?: string; readonly runtimeId?: string; readonly platform?: string }
export interface RepoOptionView { readonly path: string; readonly name: string; readonly hasOverride?: boolean; readonly aliasPaths?: readonly string[] }
export interface PairedEnvWorktreeEntry { readonly id: string; readonly repoId: string | null; readonly path: string; readonly displayName?: string; readonly branch?: string | null }
export interface ModelOptionView { readonly id: string; readonly agent: string; readonly model: string; readonly family: string; readonly label?: string; readonly efforts?: readonly ("low" | "medium" | "high" | "xhigh")[] }
export interface RemoteCliResult { readonly ok: boolean; readonly output: CliOutput | null; readonly error?: string; readonly cliMissing?: boolean; readonly statusSessionMs?: number }
export type RunOrcaJsonFn = (bin: string, args: readonly string[], timeoutMs: number) => Promise<Record<string, unknown>>;
export type EnvCommandPriority = "high" | "low";
export interface HostApiBridge { readonly call: (method: string, params?: Record<string, unknown>) => Promise<unknown>; readonly has?: (method: string) => boolean; readonly api?: { readonly major: number; readonly minor: number } }
export interface HostApiRemoteContext { readonly hostApi?: HostApiBridge; readonly envId?: string | null; readonly runtimeId?: string | null; readonly onWorktrees?: (envName: string, worktrees: readonly PairedEnvWorktreeEntry[]) => void }
export interface RemoteExecDiag {
  readonly envName: string; readonly command: string; readonly transport: "host_api" | "orca_subprocess"; readonly mode: "create" | "send" | "recreate";
  readonly stageMs: number; readonly readPolls: number; readonly readMs: number; readonly totalMs: number; readonly spawns: number; readonly ok: boolean; readonly error?: string;
}
export interface OrcaModelListRaw { readonly ok?: boolean; readonly error?: unknown; readonly result?: { readonly models?: ReadonlyArray<Record<string, unknown>> } }
export interface BundledCliPayload { readonly version: string; readonly sha256: string; readonly base64: string; readonly fileNames: readonly string[] }

interface PersistedEnvWorktree {
  readonly selector: string; readonly isWindows: boolean; readonly repos: readonly RepoOptionView[]; readonly hiddenPaths?: readonly string[];
  readonly projectWorktrees?: readonly { readonly path: string; readonly project?: string | null; readonly projectId?: string | null; readonly repoId?: string | null }[];
  readonly worktrees: readonly PairedEnvWorktreeEntry[]; readonly stamp: string | null;
}
interface OrcaEnvironmentRecord { readonly id?: string; readonly name?: string; readonly runtimeId?: string }
interface SyncTerminalHandle { readonly handle: string; readonly selector: string; readonly isWindows: boolean; readonly orcaBin: string; readonly runJson: RunOrcaJsonFn; cursor: number | null }
interface HostApiSyncTerminalHandle { readonly terminalId: string; readonly workspaceId: string; readonly isWindows: boolean; readonly hostApi: HostApiBridge }
interface HostApiWorkspaceRow {
  readonly id?: string; readonly name?: string; readonly kind?: "git" | "folder" | string; readonly projectKind?: "git" | "folder" | string;
  readonly project?: string | null; readonly projectId?: string | null; readonly repoId?: string | null; readonly repoName?: string | null;
  readonly isMainWorktree?: boolean; readonly path?: string; readonly branch?: string | null; readonly hostId?: string | null;
}
interface HostApiProjectRow { readonly id?: string; readonly name?: string; readonly kind?: "git" | "folder" | string; readonly hostId?: string | null; readonly path?: string; readonly hidden?: boolean }
interface HostApiPairedWorktree extends PersistedEnvWorktree { readonly workspaceId: string }
interface TermMetrics { readonly mode: "create" | "send" | "recreate"; readonly stageMs: number; readonly readPolls: number; readonly readMs: number; readonly totalMs: number; readonly spawns: number }
interface CachedHostList<T> { readonly epoch: number; readonly atMs: number; readonly rows: readonly T[] }
interface TerminalReadResult { readonly ok?: boolean; readonly result?: { readonly terminal?: { readonly status?: string; readonly tail?: readonly string[]; readonly limited?: boolean; readonly oldestCursor?: number | null; readonly nextCursor?: number | null; readonly latestCursor?: number | null } } }
type CliHostsRes = { readonly hosts: readonly OrcaCliHostEntry[]; readonly error?: string };
type InFlightSyncTerminal = { readonly envName: string; readonly handle: string; readonly orcaBin: string; readonly runJson: RunOrcaJsonFn };
type NoPairedCache = WeakMap<HostApiBridge, { readonly epoch: number; readonly hostIdsSummary: string; logged: boolean }>;

let cacheEpoch = 0, hostApiWorkspaceCacheEpoch = 0, syncTerminalEpoch = 0, syncTransportDeactivated = false;
let cliHostsCache: { readonly atMs: number; readonly stamp: string | null; readonly epoch: number; readonly result: CliHostsRes } | null = null;
const envWorktreeCache = new Map<string, PersistedEnvWorktree>();
const envProjectSetupsCache = new Map<string, { readonly repos: readonly RepoOptionView[]; readonly hiddenPaths: readonly string[]; readonly ambiguousNames: readonly string[]; readonly fromWorkspaceFallback: boolean; readonly stamp: string | null }>();
const envReposStale = new Set<string>();
const hostApiWorkspaceCache = new WeakMap<HostApiBridge, CachedHostList<HostApiWorkspaceRow>>();
const hostApiNoPairedWorkspaces: NoPairedCache = new WeakMap();
const hostApiProjectCache = new WeakMap<HostApiBridge, CachedHostList<HostApiProjectRow>>();
const hostApiNoPairedProjects: NoPairedCache = new WeakMap();
const hostApiSendTextUnsupported = new WeakSet<HostApiBridge>();
const envSyncTerminals = new Map<string, SyncTerminalHandle>();
const hostApiSyncTerminals = new Map<string, HostApiSyncTerminalHandle>();
const envStatusTerminals = new Map<string, SyncTerminalHandle>();
const hostStatusTerminals = new Map<string, HostApiSyncTerminalHandle>();
interface StatusSession { readonly scope: string; readonly expiry: ReturnType<typeof setTimeout> }
const statusSessions = new Map<string, StatusSession>();
const statusCapabilities = new Map<string, { identity: string; retryAt: number }>();
const inFlightSyncTerminals = new Map<string, InFlightSyncTerminal>();
const inFlightHostApiTerminals = new Map<string, { readonly terminalId: string; readonly hostApi: HostApiBridge }>();
interface EnvQueueState {
  running: boolean;
  readonly high: Array<() => void>;
  readonly low: Array<() => void>;
}
const inFlightCreatePromises = new Set<Promise<void>>();
const inFlightClosePromises = new Set<Promise<void>>();
const envCommandQueues = new Map<string, EnvQueueState>();
const sweptOrphanEpochs = new Map<string, number>();
const activeExecControllers = new Set<{ readonly controller: AbortController; readonly epoch: number }>();
interface CoalescedReadOnlyEntry {
  readonly envName: string;
  readonly promise: Promise<RemoteCliResult>;
  readonly diagListeners: Array<(diag: RemoteExecDiag) => void>;
}
const inFlightReadOnlyEnvCommands = new Map<string, CoalescedReadOnlyEntry>();
const coalesceObjIds = new WeakMap<object, number>();
let nextCoalesceObjId = 1;
const coalesceObjKey = (obj: object | undefined): string => {
  if (!obj) return "0";
  let id = coalesceObjIds.get(obj);
  if (!id) { id = nextCoalesceObjId++; coalesceObjIds.set(obj, id); }
  return String(id);
};
const clearReadOnlyCoalesceForEnv = (envName: string): void => {
  for (const [k, entry] of inFlightReadOnlyEnvCommands) if (entry.envName === envName) inFlightReadOnlyEnvCommands.delete(k);
};

export function computePollSleepMs(attempt: number, elapsedMs: number, baseIntervalMs: number): number {
  if (baseIntervalMs <= 0) return 0;
  if (baseIntervalMs < 100) return baseIntervalMs;
  if (attempt <= 0) return Math.min(80, baseIntervalMs);
  if (attempt === 1) return Math.min(150, baseIntervalMs);
  if (elapsedMs < 1_100) return 300;
  if (elapsedMs < 3_500) return 600;
  return 1_000;
}

const sleep = (ms: number, opts?: { readonly unref?: boolean }): Promise<void> =>
  new Promise((r) => { const t = setTimeout(r, ms); if (opts?.unref) t.unref?.(); });
const pathSegments = (p: string): string[] => p.replace(/[\\/]+$/, "").split(/[\\/]/).filter(Boolean);
const normalizeWinPath = (p: string): string => p.replace(/[\\/]+/g, "\\").replace(/\\$/, "").toLowerCase();
const trimOpt = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v.trim() : undefined);
const isSyncAborted = (startEpoch: number): boolean => syncTransportDeactivated || syncTerminalEpoch !== startEpoch;
const subTermArgs = (op: string, envName: string, handle: string, ...extra: string[]): string[] => ["terminal", op, "--environment", envName, "--terminal", handle, ...extra];
const nestedWorktreeParent = (p: string): string => { const parts = pathSegments(p); const gp = parts.length >= 3 ? parts[parts.length - 3]!.toLowerCase() : ""; return gp === "workspaces" || gp === "worktrees" ? (parts[parts.length - 2] ?? "") : ""; };
const trackClose = (p: Promise<unknown>): Promise<void> => { const s = p.then(() => undefined, () => undefined); inFlightClosePromises.add(s); void s.finally(() => inFlightClosePromises.delete(s)); return s; };
const trackCreate = <T,>(p: Promise<T>): Promise<T> => { const s = p.then(() => undefined, () => undefined); inFlightCreatePromises.add(s); return p.finally(() => inFlightCreatePromises.delete(s)); };
const localShimDir = (homeDir: string, platform: NodeJS.Platform): string => platform === "win32" ? join(process.env["LOCALAPPDATA"] ?? join(homeDir, "AppData", "Local"), "owlgate") : join(homeDir, ".local", "bin");
const localShimPath = (homeDir: string, platform: NodeJS.Platform): string => join(localShimDir(homeDir, platform), platform === "win32" ? "owlgate.cmd" : "owlgate");

export function withHappyEyeballsEnv(baseEnv: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const existing = baseEnv["NODE_OPTIONS"]?.trim() ?? "";
  return /(?:^|\s)--network-family-autoselection-attempt-timeout(?:=|\s|$)/.test(existing)
    ? baseEnv
    : { ...baseEnv, NODE_OPTIONS: existing ? `${existing} ${HAPPY_EYEBALLS_TIMEOUT_FLAG}` : HAPPY_EYEBALLS_TIMEOUT_FLAG };
}

const resolvePluginRoot = (): string => { const c = fileURLToPath(import.meta.url); return c.endsWith(".ts") ? resolve(dirname(c), "..", "..", "..") : resolve(dirname(c), ".."); };
const resolveBundledCliEntry = (pluginRoot = resolvePluginRoot()): string | null => {
  const entry = join(pluginRoot, "bin", "owlgate.mjs");
  return existsSync(entry) && (existsSync(join(pluginRoot, "dist", "owlgate.mjs")) || existsSync(join(pluginRoot, "bin", "owlgate.bundle.mjs"))) ? entry : null;
};
export const resolveLocalCliPath = (pluginRoot = resolvePluginRoot(), homeDir = homedir(), platform: NodeJS.Platform = process.platform): string | null => {
  const shimPath = localShimPath(homeDir, platform);
  return existsSync(shimPath) ? shimPath : resolveBundledCliEntry(pluginRoot);
};

function parseNextLinkHeader(linkHeader: string | null): string | null {
  for (const part of (linkHeader ?? "").split(",")) {
    const m = /<([^>]+)>\s*;\s*rel=["']?next["']?/i.exec(part);
    if (m?.[1]?.startsWith("https://api.github.com/")) return m[1];
  }
  return null;
}

export async function fetchLatestReleaseTag(fetcher: typeof fetch = fetch): Promise<{ readonly ok: boolean; readonly tag?: string; readonly error?: string }> {
  const headers = { Accept: "application/vnd.github+json", "User-Agent": "owlgate" };
  try {
    const validTags: string[] = [];
    let nextUrl: string | null = "https://api.github.com/repos/matrix7095/owlgate/git/matching-refs/tags/v";
    let fellBack = false;
    const deadline = Date.now() + 8_000;
    for (let page = 0; page < 10 && nextUrl; page += 1) {
      const res = await fetcher(nextUrl, { headers, signal: AbortSignal.timeout(Math.min(5_000, Math.max(1_000, deadline - Date.now()))) });
      if (res.status === 404 && !fellBack) { fellBack = true; nextUrl = "https://api.github.com/repos/matrix7095/owlgate/tags?per_page=100"; continue; }
      if (!res.ok) return { ok: false, error: `GitHub HTTP ${res.status}` };
      const rows = (await res.json()) as unknown;
      if (!Array.isArray(rows)) return { ok: false, error: "Invalid GitHub response format." };
      for (const row of rows) {
        if (!row || typeof row !== "object") continue;
        const { name, ref } = row as { name?: unknown; ref?: unknown };
        const tag = typeof name === "string" ? name.trim() : typeof ref === "string" ? ref.replace(/^refs\/tags\//, "").trim() : "";
        if (RELEASE_TAG_RE.test(tag)) validTags.push(tag);
      }
      nextUrl = parseNextLinkHeader(res.headers?.get?.("link") ?? null);
      if (Date.now() >= deadline) break;
    }
    if (nextUrl) return { ok: false, error: "Version tag pagination did not complete; retry later." };
    if (validTags.length === 0) return { ok: false, error: "No usable version tags found." };
    validTags.sort((x, y) => compareSemver(y, x));
    return { ok: true, tag: validTags[0]! };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function copyToSystemClipboard(text: string, platform: NodeJS.Platform = process.platform): Promise<boolean> {
  const cmds: ReadonlyArray<readonly [string, readonly string[]]> = platform === "win32"
    ? [["powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", "[Console]::InputEncoding=[Text.Encoding]::UTF8; Set-Clipboard -Value ([Console]::In.ReadToEnd())"]]]
    : platform === "darwin" ? [["pbcopy", []]] : [["wl-copy", []], ["xclip", ["-selection", "clipboard"]], ["xsel", ["--clipboard", "--input"]]];
  for (const [cmd, args] of cmds) {
    const ok = await new Promise<boolean>((res) => {
      const child = spawn(cmd, [...args], { stdio: ["pipe", "ignore", "ignore"], windowsHide: true });
      const finish = (v: boolean) => { clearTimeout(timer); res(v); };
      const timer = setTimeout(() => { child.kill(); res(false); }, 5_000);
      child.on("error", () => finish(false));
      child.on("close", (code) => finish(code === 0));
      child.stdin.on("error", () => {});
      child.stdin.end(text, "utf8");
    });
    if (ok) return true;
  }
  return false;
}

const hasExactShimMarkerLine = (content: string, marker: string, ci = false): boolean =>
  content.split(/\r?\n/).some((line) => (ci ? line.trim().toLowerCase() : line.trim()) === (ci ? marker.toLowerCase() : marker));

function inspectExistingShim(shimPath: string, isWin: boolean): { readonly exists: boolean; readonly managed: boolean; readonly content?: string } {
  try {
    const st = lstatSync(shimPath);
    if (st.isSymbolicLink() || !st.isFile()) return { exists: true, managed: false };
    const content = readFileSync(shimPath, "utf8");
    return { exists: true, managed: hasExactShimMarkerLine(content, isWin ? WIN_SHIM_MARKER : UNIX_SHIM_MARKER, isWin), content };
  } catch (err) {
    return (err as NodeJS.ErrnoException)?.code === "ENOENT" ? { exists: false, managed: true } : { exists: true, managed: false };
  }
}

export function ensureLocalCliAutoInstalled(
  pluginRoot = resolvePluginRoot(), homeDir = homedir(), platform: NodeJS.Platform = process.platform, nodeExec = process.execPath,
): { readonly installedPath: string | null; readonly created: boolean; readonly preserved?: boolean; readonly error?: string } {
  const entry = resolveBundledCliEntry(pluginRoot);
  if (!entry) return { installedPath: null, created: false, error: "Bundled CLI entry file not found in plugin." };
  try {
    const isWin = platform === "win32";
    mkdirSync(localShimDir(homeDir, platform), { recursive: true });
    const shimPath = localShimPath(homeDir, platform);
    const existing = inspectExistingShim(shimPath, isWin);
    if (existing.exists && !existing.managed) return { installedPath: shimPath, created: false, preserved: true };
    const q = (s: string) => `'${s.replace(/'/g, "'\\''")}'`;
    const desired = isWin
      ? `@echo off\r\n${WIN_SHIM_MARKER}\r\nsetlocal\r\nset "ELECTRON_RUN_AS_NODE=1"\r\n"${nodeExec}" "${entry}" %*\r\n`
      : `#!/bin/sh\n${UNIX_SHIM_MARKER}\nELECTRON_RUN_AS_NODE=1 exec ${q(nodeExec)} ${q(entry)} "$@"\n`;
    if (existing.exists && existing.content === desired) return { installedPath: shimPath, created: false };
    if (isWin) writeFileSync(shimPath, desired, "utf8");
    else { writeFileSync(shimPath, desired, { encoding: "utf8", mode: 0o755 }); chmodSync(shimPath, 0o755); }
    return { installedPath: shimPath, created: true };
  } catch (err) {
    return { installedPath: null, created: false, error: err instanceof Error ? err.message : String(err) };
  }
}

const unquotePosixArg = (raw: string): string =>
  raw.startsWith("'") && raw.endsWith("'") && raw.length >= 2 ? raw.slice(1, -1).replace(/'\\''/g, "'")
    : raw.startsWith('"') && raw.endsWith('"') && raw.length >= 2 ? raw.slice(1, -1).replace(/\\(["\\])/g, "$1") : raw;

function extractManagedShimEntry(content: string, isWin: boolean): string | null {
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    if (isWin) {
      const m = /^"([^"]+)"\s+"([^"]+)"\s+%\*$/i.exec(line) ?? /^node\s+"([^"]+)"\s+%\*$/i.exec(line);
      if (m) return m[2] ?? m[1] ?? null;
      continue;
    }
    const u = /(?:^|\s)exec\s+('(?:[^']|'\\'')*'|"(?:[^"\\]|\\.)*"|\S+)\s+('(?:[^']|'\\'')*'|"(?:[^"\\]|\\.)*"|\S+)\s+"\$@"$/.exec(line);
    if (u?.[2]) return unquotePosixArg(u[2]);
  }
  return null;
}

export function repairStaleManagedLocalCliShim(
  pluginRoot = resolvePluginRoot(), homeDir = homedir(), platform: NodeJS.Platform = process.platform, nodeExec = process.execPath,
): { readonly repaired: boolean; readonly installedPath: string | null; readonly reason: "absent" | "unmanaged" | "up_to_date" | "no_entry" | "repaired" | "error"; readonly error?: string } {
  const entry = resolveBundledCliEntry(pluginRoot);
  if (!entry) return { repaired: false, installedPath: null, reason: "no_entry" };
  const isWin = platform === "win32";
  const shimPath = localShimPath(homeDir, platform);
  const existing = inspectExistingShim(shimPath, isWin);
  if (!existing.exists) return { repaired: false, installedPath: null, reason: "absent" };
  if (!existing.managed || !existing.content) return { repaired: false, installedPath: shimPath, reason: "unmanaged" };
  const targetEntry = extractManagedShimEntry(existing.content, isWin);
  const norm = (p: string) => (isWin ? normalizeWinPath(p) : p.replace(/\/+$/, ""));
  if (targetEntry && existsSync(targetEntry) && !(ORCA_PLUGINS_DIR_RE.test(targetEntry) && norm(targetEntry) !== norm(entry))) {
    return { repaired: false, installedPath: shimPath, reason: "up_to_date" };
  }
  const res = ensureLocalCliAutoInstalled(pluginRoot, homeDir, platform, nodeExec);
  if (!res.installedPath || res.error) return { repaired: false, installedPath: res.installedPath, reason: "error", ...(res.error ? { error: res.error } : {}) };
  return { repaired: res.created, installedPath: res.installedPath, reason: res.created ? "repaired" : "up_to_date" };
}

export async function listInstalledOrcaAgentsAsync(orcaBin = resolveOrcaCliBin(), runJson: RunOrcaJsonFn = runOrcaJsonAsync): Promise<readonly { readonly id: string; readonly name: string }[]> {
  try {
    const raw = (await runJson(orcaBin, ["agent", "installed"], 10_000)) as { readonly ok?: boolean; readonly result?: { readonly agents?: ReadonlyArray<{ readonly id?: unknown; readonly name?: unknown }> } };
    return raw?.ok && Array.isArray(raw.result?.agents)
      ? raw.result.agents.filter((a): a is { readonly id: string; readonly name: string } => typeof a?.id === "string" && typeof a?.name === "string" && a.id.trim().length > 0).map((a) => ({ id: a.id.trim(), name: a.name.trim() || a.id.trim() }))
      : [];
  } catch { return []; }
}

export function resolveOrcaExecSpec(file: string, args: readonly string[], baseEnv: NodeJS.ProcessEnv = process.env): { readonly file: string; readonly args: readonly string[]; readonly env: NodeJS.ProcessEnv } {
  if (process.platform !== "win32" && existsSync(file)) {
    let resolvedFile = file;
    try { resolvedFile = realpathSync(file); } catch {}
    try {
      const appMatch = /^(.*\/[^/]+\.app\/Contents)\/Resources\/bin\/[^/]+$/.exec(resolvedFile.replace(/\\/g, "/"));
      if (appMatch?.[1]) {
        const cDir = appMatch[1];
        const [cliJs, helperNode, appBin] = [join(cDir, "Resources", "app.asar.unpacked", "out", "cli", "index.js"), join(cDir, "Helpers", "Orca Agents.app", "Contents", "MacOS", "Orca Agents"), join(cDir, "MacOS", "Orca")];
        const useHelper = existsSync(helperNode);
        if (existsSync(cliJs) && (useHelper || existsSync(appBin))) {
          const cleanEnv: NodeJS.ProcessEnv = { ...baseEnv };
          delete cleanEnv["NODE_OPTIONS"]; delete cleanEnv["NODE_REPL_EXTERNAL_MODULE"]; delete cleanEnv["BUN_OPTIONS"];
          if (!useHelper) cleanEnv["ELECTRON_RUN_AS_NODE"] = "1";
          return { file: useHelper ? helperNode : appBin, args: [DNS_RESULT_ORDER_FLAG, HAPPY_EYEBALLS_TIMEOUT_FLAG, cliJs, ...args], env: cleanEnv };
        }
      }
      const st = statSync(resolvedFile);
      if (st.isFile() && st.size > 0 && st.size <= 4_096) {
        const script = readFileSync(resolvedFile, "utf8");
        const [unsetMatch, execMatch] = [/^\s*unset\s+([^\n]+)$/m.exec(script), /^\s*exec\s+'([^']+)'\s+'([^']+)'\s+"\$@"\s*$/m.exec(script)];
        if (script.startsWith("#!") && unsetMatch && /\bNODE_OPTIONS\b/.test(unsetMatch[1]!) && execMatch?.[1] && execMatch[2] && existsSync(execMatch[1]) && existsSync(execMatch[2])) {
          const cleanEnv: NodeJS.ProcessEnv = { ...baseEnv };
          for (const token of unsetMatch[1]!.trim().split(/\s+/)) if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(token)) delete cleanEnv[token];
          const userDataMatch = /^\s*export\s+ORCA_USER_DATA_PATH='([^']+)'\s*$/m.exec(script);
          if (userDataMatch?.[1] && !cleanEnv["ORCA_USER_DATA_PATH"]) cleanEnv["ORCA_USER_DATA_PATH"] = userDataMatch[1];
          return { file: execMatch[1], args: [HAPPY_EYEBALLS_TIMEOUT_FLAG, execMatch[2], ...args], env: cleanEnv };
        }
      }
    } catch {}
  }
  return { file, args, env: withHappyEyeballsEnv(baseEnv) };
}

function execFileAsync(file: string, args: readonly string[], opts: { readonly encoding: "utf8"; readonly timeout: number }): Promise<{ readonly stdout: string; readonly stderr: string }> {
  const spec = resolveOrcaExecSpec(file, args);
  const controller = new AbortController();
  const entry = { controller, epoch: syncTerminalEpoch };
  activeExecControllers.add(entry);
  return new Promise((res, rej) => {
    const child = execFile(spec.file, [...spec.args], { maxBuffer: 16 * 1024 * 1024, env: spec.env, signal: controller.signal, windowsHide: true, ...opts }, (err, stdout, stderr) => {
      activeExecControllers.delete(entry);
      if (err) {
        const enriched = err as Error & { stdout?: string; stderr?: string };
        if (enriched.stdout === undefined && stdout) enriched.stdout = String(stdout);
        if (enriched.stderr === undefined && stderr) enriched.stderr = String(stderr);
        rej(enriched);
      } else res({ stdout: String(stdout), stderr: String(stderr) });
    });
    child.stdin?.end();
  });
}

const isExecTimeoutError = (err: unknown): boolean => {
  if (!err || typeof err !== "object") return false;
  const e = err as { killed?: boolean; signal?: string | null; code?: string | number | null };
  return Boolean(e.killed || e.code === "ETIMEDOUT" || e.signal === "SIGTERM" || e.signal === "SIGKILL");
};

function sanitizeExecMessage(message: string): string {
  const firstLine = message.split(/\r?\n/)[0]?.trim() ?? "";
  if (!firstLine) return "";
  const redacted = firstLine.replace(firstLine.startsWith("Command failed:") ? /(--(?:text|command)\s+)\S+/g : /(--(?:text|command)\s+)\S{80,}/g, "$1<omitted>");
  return redacted.length > 240 ? `${redacted.slice(0, 237)}...` : redacted;
}

function extractExecErrorDetail(err: unknown): string {
  if (!err || typeof err !== "object") return String(err);
  const e = err as { message?: string; stderr?: string | Buffer; stdout?: string | Buffer; killed?: boolean; signal?: string | null; code?: string | number | null };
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
  if (first) return sanitizeExecMessage(first);
  if (isExecTimeoutError(e)) return `Command timed out (${e.signal ?? (typeof e.code === "string" ? e.code : "timeout")})`;
  return sanitizeExecMessage(typeof e.message === "string" ? e.message : "") || String(err);
}

const runOrcaJsonAsync = async (orcaBin: string, args: readonly string[], timeoutMs: number): Promise<Record<string, unknown>> =>
  JSON.parse((await execFileAsync(orcaBin, [...args, "--json"], { encoding: "utf8", timeout: timeoutMs })).stdout) as Record<string, unknown>;

function orcaEnvironmentsFile(platform: NodeJS.Platform = process.platform, env: NodeJS.ProcessEnv = process.env, home = homedir()): string {
  const custom = env["ORCA_USER_DATA_PATH"]?.trim();
  if (custom) return join(custom, "orca-environments.json");
  if (platform === "win32") return join(env["APPDATA"] ?? join(home, "AppData", "Roaming"), "orca", "orca-environments.json");
  if (platform === "darwin") return join(home, "Library", "Application Support", "orca", "orca-environments.json");
  return join(env["XDG_CONFIG_HOME"] ?? join(home, ".config"), "orca", "orca-environments.json");
}

export function environmentsConfigFingerprint(filePath = orcaEnvironmentsFile()): string | null {
  try {
    if (!existsSync(filePath)) return null;
    const parsed = JSON.parse(readFileSync(filePath, "utf8")) as { readonly environments?: ReadonlyArray<Record<string, unknown> | null> };
    if (!Array.isArray(parsed?.environments)) return null;
    const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
    const normalized = parsed.environments.filter((row): row is Record<string, unknown> => Boolean(row && typeof row === "object")).map((row) => ({
      id: str(row["id"]), name: str(row["name"]), runtimeId: str(row["runtimeId"]), preferredEndpointId: str(row["preferredEndpointId"]),
      endpoints: Array.isArray(row["endpoints"]) ? (row["endpoints"] as ReadonlyArray<{ readonly endpoint?: unknown } | null>).map((e) => (e && typeof e === "object" ? str(e.endpoint) : "")).filter(Boolean).sort() : [],
    })).sort((a, b) => a.id.localeCompare(b.id) || a.name.localeCompare(b.name));
    return createHash("sha256").update(JSON.stringify(normalized)).digest("hex");
  } catch { return null; }
}

export function readOrcaEnvironmentsFile(filePath = orcaEnvironmentsFile()): readonly OrcaEnvironmentRecord[] {
  try {
    if (!existsSync(filePath)) return [];
    const parsed = JSON.parse(readFileSync(filePath, "utf8")) as { readonly environments?: ReadonlyArray<Record<string, unknown>> };
    if (!Array.isArray(parsed?.environments)) return [];
    const out: OrcaEnvironmentRecord[] = [];
    for (const row of parsed.environments) {
      if (!row || typeof row !== "object") continue;
      const name = trimOpt(row["name"]);
      if (!name) continue;
      const [id, runtimeId] = [trimOpt(row["id"]), trimOpt(row["runtimeId"])];
      out.push({ name, ...(id ? { id } : {}), ...(runtimeId ? { runtimeId } : {}) });
    }
    return out;
  } catch { return []; }
}

export function parseOrcaHostListJson(rawJson: string): readonly OrcaCliHostEntry[] {
  const parsed = JSON.parse(rawJson) as { readonly result?: { readonly hosts?: ReadonlyArray<{ readonly kind?: string; readonly name?: string; readonly id?: string; readonly runtimeId?: string; readonly machineName?: string; readonly platform?: string }> } };
  const out: OrcaCliHostEntry[] = [];
  for (const row of parsed?.result?.hosts ?? []) {
    if (row.kind === "local") out.push({ hostId: "local", label: row.machineName ? `Local (${row.machineName})` : "Local", kind: "local", ...(row.platform ? { platform: row.platform } : {}) });
    else if (row.kind === "environment" && row.name) {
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

export function activateSyncTerminals(): void { syncTransportDeactivated = false; }

export async function clearSyncTerminals(opts: { readonly close?: boolean; readonly deactivate?: boolean; readonly timeoutMs?: number } = {}): Promise<void> {
  const prevEpoch = syncTerminalEpoch;
  syncTerminalEpoch += 1;
  inFlightReadOnlyEnvCommands.clear();
  for (const session of statusSessions.values()) clearTimeout(session.expiry);
  statusSessions.clear();
  if (opts.deactivate) {
    syncTransportDeactivated = true;
    for (const entry of activeExecControllers) if (entry.epoch <= prevEpoch) entry.controller.abort();
  }
  const closeTimeoutMs = opts.timeoutMs ?? (opts.deactivate ? 1_800 : 6_000);
  const deadline = Date.now() + closeTimeoutMs;
  const remaining = () => Math.max(50, deadline - Date.now());
  if (inFlightCreatePromises.size > 0) {
    const budget = opts.deactivate ? Math.min(Math.max(50, Math.floor(closeTimeoutMs / 2)), remaining()) : remaining();
    await withCallTimeout(Promise.all([...inFlightCreatePromises]), budget, "inFlightCreatePromises").catch(() => {});
  }
  const targets = new Map<string, InFlightSyncTerminal>(inFlightSyncTerminals);
  for (const [envName, h] of [...envSyncTerminals, ...envStatusTerminals]) targets.set(h.handle, { envName, handle: h.handle, orcaBin: h.orcaBin, runJson: h.runJson });
  const hostTargets = new Map<string, { readonly terminalId: string; readonly hostApi: HostApiBridge }>(inFlightHostApiTerminals);
  for (const h of [...hostApiSyncTerminals.values(), ...hostStatusTerminals.values()]) hostTargets.set(h.terminalId, { terminalId: h.terminalId, hostApi: h.hostApi });
  envStatusTerminals.clear(); hostStatusTerminals.clear(); statusCapabilities.clear();
  envSyncTerminals.clear(); hostApiSyncTerminals.clear(); inFlightSyncTerminals.clear(); inFlightHostApiTerminals.clear(); sweptOrphanEpochs.clear();
  if (opts.close !== false) {
    const closeBudget = remaining();
    await withCallTimeout(Promise.all([
      ...[...targets.values()].map((t) => t.runJson(t.orcaBin, subTermArgs("close", t.envName, t.handle), closeBudget).catch(() => {})),
      ...[...hostTargets.values()].map((t) => withCallTimeout(callHost(t.hostApi, "terminal.close", { terminalId: t.terminalId }), closeBudget, "terminal.close").catch(() => {})),
      ...[...inFlightClosePromises],
    ]), closeBudget, "clearSyncTerminals").catch(() => {});
  }
}

export async function sweepOrphanSyncTerminals(
  envName: string,
  opts: {
    readonly activeHandle?: string;
    readonly orcaBin?: string;
    readonly runJson?: RunOrcaJsonFn;
    readonly startEpoch?: number;
  } = {},
): Promise<number> {
  const epoch = opts.startEpoch ?? syncTerminalEpoch;
  if (isSyncAborted(epoch)) return 0;
  const [orcaBin, runJson] = [opts.orcaBin ?? resolveOrcaCliBin(), opts.runJson ?? runOrcaJsonAsync];
  try {
    const listed = await runJson(orcaBin, ["terminal", "list", "--environment", envName], 8_000);
    if (inFlightCreatePromises.size > 0) {
      await withCallTimeout(Promise.all([...inFlightCreatePromises]), 4_000, "inFlightCreatePromises").catch(() => {});
    }
    if (isSyncAborted(epoch) || listed?.["ok"] === false) return 0;
    const rows = (listed?.["result"] as { readonly terminals?: ReadonlyArray<Record<string, unknown>> } | undefined)?.terminals;
    if (!Array.isArray(rows) || rows.length === 0) return 0;
    const keepHandle = opts.activeHandle ?? envSyncTerminals.get(envName)?.handle ?? "";
    const curActive = envSyncTerminals.get(envName)?.handle ?? "";
    const staleHandles: string[] = [];
    for (const item of rows) {
      if (!item || typeof item !== "object") continue;
      const [h, title] = [trimOpt(item["handle"]) ?? "", trimOpt(item["title"]) ?? ""];
      if (!h || !MANAGED_SYNC_TITLES.has(title)) continue;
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

function closeTerminals(envName: string, cli: Map<string, SyncTerminalHandle>, host: Map<string, HostApiSyncTerminalHandle>): void {
  const h = cli.get(envName);
  if (h) { cli.delete(envName); trackClose(h.runJson(h.orcaBin, subTermArgs("close", envName, h.handle), 6_000)); }
  const hh = host.get(envName);
  if (hh) { host.delete(envName); trackClose(withCallTimeout(callHost(hh.hostApi, "terminal.close", { terminalId: hh.terminalId }), 6_000, "terminal.close")); }
}

function closeStatusSession(envName: string): void {
  clearTimeout(statusSessions.get(envName)?.expiry);
  statusSessions.delete(envName);
  closeTerminals(envName, envStatusTerminals, hostStatusTerminals);
}

export function closeSyncTerminalForEnv(envName: string): void {
  closeStatusSession(envName);
  statusCapabilities.delete(envName);
  closeTerminals(envName, envSyncTerminals, hostApiSyncTerminals);
}

export function invalidateHostApiWorkspaceCache(): void { hostApiWorkspaceCacheEpoch += 1; }
export function clearOrcaEnvCaches(): void { cacheEpoch += 1; hostApiWorkspaceCacheEpoch += 1; cliHostsCache = null; envWorktreeCache.clear(); envProjectSetupsCache.clear(); envReposStale.clear(); inFlightReadOnlyEnvCommands.clear(); }
export function invalidatePairedEnvRepos(envName?: string): void {
  hostApiWorkspaceCacheEpoch += 1;
  if (envName) envReposStale.add(envName);
  else { for (const k of envWorktreeCache.keys()) envReposStale.add(k); for (const k of envProjectSetupsCache.keys()) envReposStale.add(k); }
}

export function classifyRemoteCommandPriority(args: readonly string[]): EnvCommandPriority {
  if (isPanelStatus(args)) return "low";
  const [cmd = "", sub = ""] = args;
  if (cmd === "quotas") return "low";
  if (cmd === "policy" && sub === "test") return "low";
  if (cmd === "guidance" && (sub === "" || sub === "status")) return "low";
  if (cmd === "config" && sub === "path") return "low";
  return "high";
}

export function enqueueEnvCommand<T>(
  envName: string,
  fn: () => Promise<T>,
  priority: EnvCommandPriority = "high",
  opts: { readonly isReadOnly?: boolean } = {},
): Promise<T> {
  if (!opts.isReadOnly) clearReadOnlyCoalesceForEnv(envName);
  let state = envCommandQueues.get(envName);
  if (!state) {
    state = { running: false, high: [], low: [] };
    envCommandQueues.set(envName, state);
  }
  const q = state;
  const pump = () => {
    if (q.running) return;
    const nextJob = q.high.shift() ?? q.low.shift();
    if (!nextJob) {
      if (envCommandQueues.get(envName) === q) envCommandQueues.delete(envName);
      return;
    }
    q.running = true;
    nextJob();
  };
  return new Promise<T>((resolve, reject) => {
    const runJob = () => {
      Promise.resolve()
        .then(fn)
        .then(resolve, reject)
        .finally(() => {
          q.running = false;
          pump();
        });
    };
    (priority === "low" ? q.low : q.high).push(runJob);
    pump();
  });
}

export function mergeOrcaEnvironmentsIntoHosts(baseHosts: readonly OrcaCliHostEntry[], environments: readonly OrcaEnvironmentRecord[]): OrcaCliHostEntry[] {
  const hosts = [...baseHosts];
  const [indexByHostId, indexByEnvId] = [new Map<string, number>(), new Map<string, number>()];
  hosts.forEach((h, i) => { indexByHostId.set(h.hostId.toLowerCase(), i); if (h.envId) indexByEnvId.set(h.envId, i); });
  for (const env of environments) {
    const name = trimOpt(env?.name);
    if (!name) continue;
    const hostId = `${PAIRED_ENV_PREFIX}${name}`;
    const [envId, runtimeId] = [trimOpt(env.id), trimOpt(env.runtimeId)];
    const existingIdx = indexByHostId.get(hostId.toLowerCase()) ?? (envId ? indexByEnvId.get(envId) : undefined);
    if (existingIdx !== undefined) {
      const prev = hosts[existingIdx]!;
      hosts[existingIdx] = { ...prev, ...(envId && !prev.envId ? { envId } : {}), ...(runtimeId && !prev.runtimeId ? { runtimeId } : {}) };
      if (hosts[existingIdx]!.envId) indexByEnvId.set(hosts[existingIdx]!.envId!, existingIdx);
      continue;
    }
    const nextIdx = hosts.length;
    indexByHostId.set(hostId.toLowerCase(), nextIdx);
    if (envId) indexByEnvId.set(envId, nextIdx);
    hosts.push({ hostId, label: name, kind: "environment", envName: name, ...(envId ? { envId } : {}), ...(runtimeId ? { runtimeId } : {}) });
  }
  return hosts;
}

export async function discoverOrcaCliHostsAsync(orcaBin = resolveOrcaCliBin(), opts: { readonly force?: boolean } = {}): Promise<CliHostsRes> {
  if (opts.force) cacheEpoch += 1;
  const [stamp, epoch] = [environmentsConfigFingerprint(), cacheEpoch];
  if (!opts.force && cliHostsCache && cliHostsCache.epoch === epoch && cliHostsCache.stamp === stamp && Date.now() - cliHostsCache.atMs < CLI_HOSTS_CACHE_TTL_MS) return cliHostsCache.result;
  try {
    const { stdout } = await execFileAsync(orcaBin, ["host", "list", "--json"], { encoding: "utf8", timeout: 6_000 });
    let hosts = [...parseOrcaHostListJson(stdout)];
    const fileEnvs = readOrcaEnvironmentsFile();
    if (fileEnvs.length > 0) hosts = mergeOrcaEnvironmentsIntoHosts(hosts, fileEnvs);
    if (fileEnvs.length === 0 || hosts.some((h) => h.kind === "environment" && (!h.runtimeId || !h.envId))) {
      try {
        const envRes = (await runOrcaJsonAsync(orcaBin, ["environment", "list"], 6_000)) as { readonly result?: { readonly environments?: readonly OrcaEnvironmentRecord[] } };
        hosts = mergeOrcaEnvironmentsIntoHosts(hosts, envRes.result?.environments ?? []);
      } catch {}
    }
    const result: CliHostsRes = { hosts };
    if (cacheEpoch === epoch && environmentsConfigFingerprint() === stamp) cliHostsCache = { atMs: Date.now(), stamp, epoch, result };
    return result;
  } catch (err) {
    return { hosts: [], error: extractExecErrorDetail(err) };
  }
}

function disambiguateRepoNames(items: readonly RepoOptionView[]): RepoOptionView[] {
  const counts = new Map<string, number>();
  for (const item of items) counts.set(item.name, (counts.get(item.name) ?? 0) + 1);
  return items.map((item) => {
    if ((counts.get(item.name) ?? 0) <= 1) return item;
    const parts = pathSegments(item.path);
    const parent = parts.length >= 2 ? parts[parts.length - 2]! : "";
    const hint = parent && !/^(home|users|root|var|opt|tmp)$/i.test(parent) ? parent : (parts[parts.length - 1] ?? "");
    return hint && hint.toLowerCase() !== item.name.toLowerCase() ? { ...item, name: `${item.name} (${hint})` } : item;
  });
}

export function normalizeProjectListToRepos(projects: ReadonlyArray<{ readonly id?: string; readonly name?: string; readonly kind?: "git" | "folder" | string; readonly path?: string; readonly hidden?: boolean }>): RepoOptionView[] {
  const [seenPaths, seenIds, raw] = [new Set<string>(), new Set<string>(), [] as RepoOptionView[]];
  for (const p of projects) {
    if (p.hidden === true || p.kind === "folder" || !p.path?.trim()) continue;
    const [pathKey, idKey] = [normRepoPathKey(p.path), p.id?.trim() ?? ""];
    if (seenPaths.has(pathKey) || (idKey && seenIds.has(idKey))) continue;
    seenPaths.add(pathKey);
    if (idKey) seenIds.add(idKey);
    raw.push({ path: p.path, name: p.name?.trim() || pathSegments(p.path).pop() || p.path });
  }
  return disambiguateRepoNames(raw);
}

export const inferWorktreeProjectName = (w: { readonly path: string; readonly displayName?: string; readonly name?: string; readonly project?: string | null; readonly repoName?: string | null }): string =>
  (w.project ?? w.repoName ?? "").trim() || nestedWorktreeParent(w.path) || stripManagedWorktreeBadgePrefix((w.displayName ?? w.name ?? "").trim()) || pathSegments(w.path).pop() || w.path;
export const isNestedWorktreePath = (p: string): boolean => nestedWorktreeParent(p).length > 0;
const worktreeRankForProject = (w: { readonly path: string; readonly isMainWorktree?: boolean }, projectName: string): number =>
  (w.isMainWorktree === true ? -1000 : 0) + (!isNestedWorktreePath(w.path) ? -200 : 0) + ((pathSegments(w.path).pop() ?? "").toLowerCase() === projectName.toLowerCase() ? -50 : 0) + Math.min(w.path.length, 400) / 1000;
const extractRepoIdFromWorkspaceId = (id?: string): string => { const sep = id ? id.indexOf("::") : -1; return sep > 0 ? id!.slice(0, sep).trim() : ""; };
const parentDirOfPath = (p: string): string => { const t = p.replace(/[\\/]+$/, ""); const s = Math.max(t.lastIndexOf("/"), t.lastIndexOf("\\")); return s > 0 ? t.slice(0, s) : ""; };

function dedupeAliasPaths(primaryPath: string, candidates: readonly string[]): readonly string[] | undefined {
  const [seen, out] = [new Set<string>([normRepoPathKey(primaryPath)]), [] as string[]];
  for (const c of candidates) { if (!c?.trim()) continue; const k = normRepoPathKey(c); if (!seen.has(k)) { seen.add(k); out.push(c); } }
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
    const [repoId, projectId] = [(w.repoId ?? "").trim() || extractRepoIdFromWorkspaceId(w.id), (w.projectId ?? "").trim()];
    if (repoId && projectId && !projectIdByRepoId.has(repoId)) projectIdByRepoId.set(repoId, projectId);
  }
  const groups = new Map<string, { explicitName: string; nestedProjectName: string; confirmedPrimaryPath: string | null; best: { readonly path: string; readonly rank: number; readonly fallbackName: string }; readonly memberPaths: string[] }>();
  const order: string[] = [];
  for (const w of worktrees) {
    if (!w.path?.trim()) continue;
    const repoId = (w.repoId ?? "").trim() || extractRepoIdFromWorkspaceId(w.id);
    const canonicalId = (w.projectId ?? "").trim() || (repoId ? (projectIdByRepoId.get(repoId) ?? repoId) : "");
    const explicitName = (w.project ?? w.repoName ?? "").trim();
    const parts = pathSegments(w.path);
    const [leaf, parent, nestedProjectName] = [parts[parts.length - 1] || w.path, parts.length >= 2 ? parts[parts.length - 2]! : "", nestedWorktreeParent(w.path)];
    const fallbackName = explicitName || nestedProjectName || leaf || stripManagedWorktreeBadgePrefix((w.displayName ?? w.name ?? "").trim());
    const localPrimary = opts.resolvePrimaryRoot ? opts.resolvePrimaryRoot(w.path) : null;
    const parentDir = parentDirOfPath(w.path);
    const parentMatchesExplicit = Boolean(parentDir && explicitName && parent.toLowerCase() === explicitName.toLowerCase() && leaf.toLowerCase() !== explicitName.toLowerCase());
    const key = canonicalId ? `id:${canonicalId}` : localPrimary ? `path:${normRepoPathKey(localPrimary)}` : parentDir && (nestedProjectName || parentMatchesExplicit) ? `parent:${normRepoPathKey(parentDir)}` : `path:${normRepoPathKey(w.path)}`;
    const rank = worktreeRankForProject(w, explicitName || nestedProjectName || leaf);
    const ex = groups.get(key);
    if (!ex) { groups.set(key, { explicitName, nestedProjectName, confirmedPrimaryPath: localPrimary ?? null, best: { path: w.path, rank, fallbackName }, memberPaths: [w.path] }); order.push(key); }
    else {
      ex.memberPaths.push(w.path);
      if (!ex.explicitName && explicitName) ex.explicitName = explicitName;
      if (!ex.nestedProjectName && nestedProjectName) ex.nestedProjectName = nestedProjectName;
      if (!ex.confirmedPrimaryPath && localPrimary) ex.confirmedPrimaryPath = localPrimary;
      if (rank < ex.best.rank) ex.best = { path: w.path, rank, fallbackName };
    }
  }
  const merged = new Map<string, { readonly path: string; explicitName: string; nestedProjectName: string; fallbackName: string; readonly memberPaths: string[] }>();
  const mergedOrder: string[] = [];
  for (const k of order) {
    const g = groups.get(k)!;
    const ck = g.confirmedPrimaryPath ? normRepoPathKey(g.confirmedPrimaryPath) : null;
    const primaryPath = (ck ? g.memberPaths.find((p) => normRepoPathKey(p) === ck) : undefined) ?? g.confirmedPrimaryPath ?? g.best.path;
    const pk = normRepoPathKey(primaryPath);
    const ex = merged.get(pk);
    if (!ex) { merged.set(pk, { path: primaryPath, explicitName: g.explicitName, nestedProjectName: g.nestedProjectName, fallbackName: g.best.fallbackName, memberPaths: [...g.memberPaths] }); mergedOrder.push(pk); }
    else { ex.memberPaths.push(...g.memberPaths); if (!ex.explicitName && g.explicitName) ex.explicitName = g.explicitName; if (!ex.nestedProjectName && g.nestedProjectName) ex.nestedProjectName = g.nestedProjectName; }
  }
  return disambiguateRepoNames(mergedOrder.map((pk) => {
    const g = merged.get(pk)!;
    const aliasPaths = dedupeAliasPaths(g.path, g.memberPaths);
    return { path: g.path, name: g.explicitName || g.nestedProjectName || pathSegments(g.path).pop() || g.path || g.fallbackName, ...(aliasPaths ? { aliasPaths } : {}) };
  }));
}

export function reconcileActiveRepoIntoProjects(
  repos: readonly RepoOptionView[],
  effectiveRepo: string | null,
  opts: { readonly activePolicyRepoPath?: string | null; readonly activeRepoOverride?: boolean | undefined; readonly coveredPaths?: ReadonlySet<string>; readonly hiddenPaths?: ReadonlySet<string>; readonly ambiguousNames?: ReadonlySet<string> } = {},
): RepoOptionView[] {
  const visibleRepos = opts.hiddenPaths?.size ? repos.filter((r) => !opts.hiddenPaths!.has(normRepoPathKey(r.path))) : [...repos];
  if (!effectiveRepo?.trim()) return visibleRepos;
  const normEff = normRepoPathKey(effectiveRepo);
  if (opts.hiddenPaths?.has(normEff)) return visibleRepos;
  const matchesPolicyPath = (rootPath: string, policyPath: string | null | undefined): boolean => {
    if (!policyPath?.trim()) return false;
    const [normPol, normRoot] = [normRepoPathKey(policyPath), normRepoPathKey(rootPath)];
    return normPol === normRoot || normPol.startsWith(`${normRoot}/`) || normPol.startsWith(`${normRoot}\\`);
  };
  let matchIdx = visibleRepos.findIndex((r) => normRepoPathKey(r.path) === normEff || r.aliasPaths?.some((a) => normRepoPathKey(a) === normEff));
  if (matchIdx === -1 && isNestedWorktreePath(effectiveRepo)) {
    const inferred = inferWorktreeProjectName({ path: effectiveRepo }).toLowerCase();
    if (!opts.ambiguousNames?.has(inferred)) {
      const cands = visibleRepos.map((r, i) => (r.name.toLowerCase() === inferred || (pathSegments(r.path).pop() ?? "").toLowerCase() === inferred ? i : -1)).filter((i) => i >= 0);
      if (cands.length === 1) matchIdx = cands[0]!;
    }
  }
  if (matchIdx === -1 && opts.activePolicyRepoPath?.trim()) {
    const normActivePol = normRepoPathKey(opts.activePolicyRepoPath);
    const cands = visibleRepos.map((r, i) => (normRepoPathKey(`${r.path.replace(/[\\/]+$/, "")}/.owlgate/policy.yaml`) === normActivePol ? i : -1)).filter((i) => i >= 0);
    if (cands.length === 1) matchIdx = cands[0]!;
  }
  if (matchIdx >= 0) {
    return visibleRepos.map((r, i) => {
      if (i !== matchIdx) return r;
      const nextPath = normRepoPathKey(r.path) !== normEff && matchesPolicyPath(effectiveRepo, opts.activePolicyRepoPath) ? effectiveRepo : r.path;
      const nextAliases = dedupeAliasPaths(nextPath, [...(r.aliasPaths ?? []), r.path, effectiveRepo]);
      const overrideApplies = opts.activeRepoOverride !== undefined && (normRepoPathKey(nextPath) === normEff || !opts.activePolicyRepoPath || matchesPolicyPath(nextPath, opts.activePolicyRepoPath));
      return { ...r, path: nextPath, ...(nextAliases ? { aliasPaths: nextAliases } : {}), ...(overrideApplies ? { hasOverride: opts.activeRepoOverride } : {}) };
    });
  }
  if (opts.coveredPaths?.has(normEff)) return visibleRepos;
  return [{ path: effectiveRepo, name: pathSegments(effectiveRepo).pop() || effectiveRepo, ...(opts.activeRepoOverride !== undefined ? { hasOverride: opts.activeRepoOverride } : {}) }, ...visibleRepos];
}

function toWorktreeEntries(
  rows: ReadonlyArray<{ readonly id?: string; readonly path?: string; readonly repoId?: string | null; readonly displayName?: string; readonly name?: string; readonly branch?: string | null }>,
  preferRowRepoId = false,
): PairedEnvWorktreeEntry[] {
  const [out, seen] = [[] as PairedEnvWorktreeEntry[], new Set<string>()];
  for (const w of rows) {
    if (!w.id || !w.path || seen.has(w.id)) continue;
    seen.add(w.id);
    const rawDisplayName = w.displayName ?? w.name;
    const displayName = typeof rawDisplayName === "string" ? stripManagedWorktreeBadgePrefix(rawDisplayName) : undefined;
    const repoId = preferRowRepoId ? ((w.repoId ?? "").trim() || extractRepoIdFromWorktreeId(w.id)) : (extractRepoIdFromWorktreeId(w.id) ?? ((w.repoId ?? "").trim() || null));
    out.push({ id: w.id, repoId, path: w.path, ...(displayName ? { displayName } : {}), ...(w.branch !== undefined ? { branch: w.branch } : {}) });
  }
  return out;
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
  const [seen, hiddenPaths, projectWorktrees, deduped] = [new Set<string>(), [] as string[], [] as NonNullable<PersistedEnvWorktree["projectWorktrees"]>[number][], [] as Array<Parameters<typeof collapseWorktreesToProjects>[0][number]>];
  for (const w of active) {
    if (!w.path || seen.has(w.path)) continue;
    seen.add(w.path);
    if (w.kind === "folder" || w.projectKind === "folder") { hiddenPaths.push(w.path); continue; }
    projectWorktrees.push({ path: w.path, ...(w.project !== undefined ? { project: w.project } : {}), ...(w.projectId !== undefined ? { projectId: w.projectId } : {}), ...(w.repoId !== undefined ? { repoId: w.repoId } : {}) });
    deduped.push({ ...w, path: w.path });
  }
  return {
    selector: `id:${target.id}`, isWindows: Boolean(target.path && /^[A-Za-z]:[\\/]/.test(target.path)),
    repos: collapseWorktreesToProjects(deduped), ...(hiddenPaths.length > 0 ? { hiddenPaths } : {}), projectWorktrees, worktrees: toWorktreeEntries(wts, false), stamp,
  };
}

async function resolvePairedEnvWorktreeAsync(
  orcaBin: string, envName: string, runJson: RunOrcaJsonFn = runOrcaJsonAsync, refreshRepos = false, onWorktrees?: (envName: string, worktrees: readonly PairedEnvWorktreeEntry[]) => void,
): Promise<PersistedEnvWorktree | null> {
  const [stamp, cached] = [environmentsConfigFingerprint(), envWorktreeCache.get(envName)];
  if (!refreshRepos && cached?.selector && (stamp === null || cached.stamp === stamp)) { if (cached.worktrees.length > 0) onWorktrees?.(envName, cached.worktrees); return cached; }
  try {
    const raw = (await runJson(orcaBin, ["worktree", "list", "--environment", envName], 10_000)) as Parameters<typeof parsePairedEnvWorktrees>[0] & { readonly ok?: boolean };
    const info = parsePairedEnvWorktrees(raw, stamp);
    if (info) {
      const keepSel = Boolean(cached && refreshRepos && (raw?.result?.worktrees ?? []).some((w) => w?.id && `id:${w.id}` === cached.selector));
      const next = keepSel ? { ...info, selector: cached!.selector, isWindows: cached!.isWindows } : info;
      envWorktreeCache.set(envName, next);
      if (next.worktrees.length > 0) onWorktrees?.(envName, next.worktrees);
      return next;
    }
    if (raw?.ok !== false && Array.isArray(raw?.result?.worktrees)) { envWorktreeCache.delete(envName); return null; }
    return refreshRepos ? (cached ?? null) : null;
  } catch { return refreshRepos ? (cached ?? null) : null; }
}

const matchesPairedHostIdByExactId = (rawHostId: string | null | undefined, envId?: string | null, runtimeId?: string | null): boolean => {
  const raw = (rawHostId ?? "").trim();
  return Boolean(raw && raw !== "local") && [runtimeId, envId].some((c) => { const id = (c ?? "").trim(); return Boolean(id) && (raw === `runtime:${id}` || raw === `env:${id}` || raw === id); });
};
const matchesPairedHostIdByName = (rawHostId: string | null | undefined, envName: string, allowSsh = true): boolean => {
  const [raw, envLow] = [(rawHostId ?? "").trim().toLowerCase(), envName.trim().toLowerCase()];
  return Boolean(raw && envLow && raw !== "local") && (raw === `env:${envLow}` || raw === `runtime:${envLow}` || raw === envLow || (allowSsh && raw === `ssh:${envLow}`));
};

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
  } finally { if (timer !== null) clearTimeout(timer); }
}

export const isReadOnlyRemoteArgs = (args: readonly string[]): boolean => {
  const [cmd = "", sub = ""] = args;
  return cmd === "status" || cmd === "version" || (cmd === "policy" && sub === "test") || (cmd === "config" && (sub === "show" || sub === "path"));
};
const isPairedHostApiWorkspaceHost = (rawHostId: string | null | undefined): boolean => { const h = (rawHostId ?? "").trim().toLowerCase(); return Boolean(h && h !== "local" && !h.startsWith("ssh:")); };
const summarizeRowHostIds = (rows: readonly { readonly hostId?: string | null }[]): string => {
  const counts = new Map<string, number>();
  for (const r of rows) { const k = (r.hostId ?? "").trim() || "local"; counts.set(k, (counts.get(k) ?? 0) + 1); }
  return Array.from(counts.entries()).sort((a, b) => a[0].localeCompare(b[0])).map(([k, n]) => `${k}:${n}`).join(", ");
};

async function fetchHostApiMatchedRows<T extends { readonly hostId?: string | null }>(opts: {
  readonly hostApi: HostApiBridge; readonly cache: WeakMap<HostApiBridge, CachedHostList<T>>; readonly noPairedCache: NoPairedCache;
  readonly method: "workspace.list" | "project.list"; readonly listKey: "workspaces" | "projects"; readonly isValid: (row: T) => boolean;
  readonly envName: string; readonly envId?: string | null | undefined; readonly runtimeId?: string | null | undefined;
  readonly timeoutMs: number; readonly force?: boolean | undefined; readonly markShortCircuitLogged?: boolean | undefined;
}): Promise<{ readonly matched: readonly T[]; readonly shortCircuited?: false } | { readonly matched: readonly []; readonly shortCircuited: true; readonly firstShortCircuit: boolean; readonly hostIdsSummary: string }> {
  const consumeShortCircuit = () => {
    const entry = opts.noPairedCache.get(opts.hostApi);
    if (!entry || entry.epoch !== hostApiWorkspaceCacheEpoch) return null;
    const firstShortCircuit = !entry.logged;
    if (opts.markShortCircuitLogged) entry.logged = true;
    return { matched: [] as const, shortCircuited: true as const, firstShortCircuit, hostIdsSummary: entry.hostIdsSummary };
  };
  if (!opts.force) { const existing = consumeShortCircuit(); if (existing) return existing; }
  const hasExplicitId = Boolean((opts.envId ?? "").trim() || (opts.runtimeId ?? "").trim());
  const match = (rows: readonly T[]) => {
    const exact = hasExplicitId ? rows.filter((r) => matchesPairedHostIdByExactId(r.hostId, opts.envId, opts.runtimeId)) : [];
    return exact.length > 0 ? exact : rows.filter((r) => matchesPairedHostIdByName(r.hostId, opts.envName, !hasExplicitId));
  };
  const fetchFresh = async (): Promise<readonly T[]> => {
    const epochBefore = hostApiWorkspaceCacheEpoch;
    const listed = await withCallTimeout(callHost(opts.hostApi, opts.method, {}), opts.timeoutMs, opts.method);
    const rawList = listed && opts.listKey in listed ? (listed as Record<string, readonly T[] | undefined>)[opts.listKey] : undefined;
    const rows = (rawList ?? []).filter(opts.isValid);
    if (hostApiWorkspaceCacheEpoch === epochBefore) {
      opts.cache.set(opts.hostApi, { epoch: epochBefore, atMs: Date.now(), rows });
      if (rows.length > 0 && !rows.some((r) => isPairedHostApiWorkspaceHost(r.hostId))) opts.noPairedCache.set(opts.hostApi, { epoch: epochBefore, hostIdsSummary: summarizeRowHostIds(rows), logged: false });
      else opts.noPairedCache.delete(opts.hostApi);
    }
    return rows;
  };
  const cached = !opts.force ? opts.cache.get(opts.hostApi) : undefined;
  const cacheValid = Boolean(cached && cached.epoch === hostApiWorkspaceCacheEpoch && Date.now() - cached.atMs < HOST_API_WORKSPACES_TTL_MS);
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
  projects: ReadonlyArray<{ readonly id?: string; readonly name?: string; readonly kind?: string; readonly path?: string; readonly hidden?: boolean }>,
  worktrees: readonly { readonly path?: string; readonly projectId?: string | null; readonly project?: string | null }[],
  opts: { readonly extraHiddenPaths?: readonly string[]; readonly isInvalidWorktree?: (path: string) => boolean; readonly resolvePrimaryRoot?: (path: string) => string | null } = {},
): { readonly repos: readonly RepoOptionView[]; readonly hiddenPaths: readonly string[]; readonly ambiguousNames: readonly string[]; readonly coveredPaths: ReadonlySet<string> } {
  const rawName = (p: { readonly name?: string; readonly path?: string }) => p.name?.trim().toLowerCase() || (p.path ? (pathSegments(p.path).pop() ?? "").toLowerCase() : "");
  const nameCounts = new Map<string, number>();
  for (const p of projects) { const rn = rawName(p); if (rn) nameCounts.set(rn, (nameCounts.get(rn) ?? 0) + 1); }
  const [hiddenIds, hiddenUniqueNames, seenHiddenKeys, coveredPaths, hiddenPathsRaw] = [new Set<string>(), new Set<string>(), new Set<string>(), new Set<string>(), [] as string[]];
  const addHidden = (rawPath: string | undefined) => {
    if (!rawPath?.trim()) return;
    const k = normRepoPathKey(rawPath);
    if (!k) return;
    coveredPaths.add(k);
    if (!seenHiddenKeys.has(k)) { seenHiddenKeys.add(k); hiddenPathsRaw.push(rawPath); }
  };
  const [idByPath, uniqueNameByPath] = [new Map<string, string>(), new Map<string, string>()];
  for (const p of projects) {
    const [rn, pid] = [rawName(p), (p.id ?? "").trim()];
    const isUnique = Boolean(rn && nameCounts.get(rn) === 1);
    if (p.hidden === true || p.kind === "folder") { if (pid) hiddenIds.add(pid); addHidden(p.path); if (isUnique) hiddenUniqueNames.add(rn); }
    else if (p.path) { const pk = normRepoPathKey(p.path); if (pk) coveredPaths.add(pk); if (pid) idByPath.set(pk, pid); if (isUnique) uniqueNameByPath.set(pk, rn); }
  }
  for (const hp of opts.extraHiddenPaths ?? []) addHidden(hp);
  const [wsByProjectId, wsByPrimaryNorm, wsByUniqueName] = [new Map<string, string[]>(), new Map<string, string[]>(), new Map<string, string[]>()];
  const pushTo = (map: Map<string, string[]>, key: string, val: string) => { const list = map.get(key) ?? []; list.push(val); map.set(key, list); };
  for (const w of worktrees) {
    if (!w.path) continue;
    if (opts.isInvalidWorktree?.(w.path)) { addHidden(w.path); continue; }
    const [normW, pid, primary] = [normRepoPathKey(w.path), (w.projectId ?? "").trim(), opts.resolvePrimaryRoot ? opts.resolvePrimaryRoot(w.path) : null];
    const normPrimary = primary ? normRepoPathKey(primary) : "";
    const effectiveName = (w.project ?? "").trim().toLowerCase() || (!pid && !normPrimary && isNestedWorktreePath(w.path) ? inferWorktreeProjectName({ path: w.path }).toLowerCase() : "");
    if ((pid && hiddenIds.has(pid)) || (normPrimary && seenHiddenKeys.has(normPrimary)) || seenHiddenKeys.has(normW) || (!pid && !normPrimary && effectiveName && hiddenUniqueNames.has(effectiveName))) { addHidden(w.path); continue; }
    if (pid) pushTo(wsByProjectId, pid, w.path);
    if (normPrimary) pushTo(wsByPrimaryNorm, normPrimary, w.path);
    if (!pid && !normPrimary && effectiveName && nameCounts.get(effectiveName) === 1) pushTo(wsByUniqueName, effectiveName, w.path);
  }
  const repos = normalizeProjectListToRepos(projects).map((r) => {
    const rk = normRepoPathKey(r.path);
    const [pid, uniqueName] = [idByPath.get(rk), uniqueNameByPath.get(rk)];
    const aliases = dedupeAliasPaths(r.path, [...(r.aliasPaths ?? []), ...(pid ? (wsByProjectId.get(pid) ?? []) : []), ...(rk ? (wsByPrimaryNorm.get(rk) ?? []) : []), ...(uniqueName ? (wsByUniqueName.get(uniqueName) ?? []) : [])]);
    for (const a of aliases ?? []) { const na = normRepoPathKey(a); if (na) coveredPaths.add(na); }
    return aliases ? { ...r, aliasPaths: aliases } : r;
  });
  return { repos, hiddenPaths: hiddenPathsRaw, ambiguousNames: Array.from(nameCounts.entries()).filter(([, c]) => c > 1).map(([n]) => n), coveredPaths };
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
  hostApi: HostApiBridge, envName: string, envId?: string | null, timeoutMs = 10_000, opts: { readonly runtimeId?: string | null; readonly force?: boolean } = {},
): Promise<{ readonly ok: true; readonly wt: HostApiPairedWorktree } | { readonly ok: false; readonly reason: string; readonly shortCircuited?: boolean; readonly firstShortCircuit?: boolean }> {
  if (!hasHostMethod(hostApi, "workspace.list")) return { ok: false, reason: "workspace.list not supported by host" };
  try {
    const fetched = await fetchHostApiWorkspaces(hostApi, envName, envId, timeoutMs, { ...opts, markShortCircuitLogged: true });
    if (fetched.shortCircuited) return { ok: false, reason: `workspace.list has no paired host workspaces (hostIds: ${fetched.hostIdsSummary})`, shortCircuited: true, firstShortCircuit: fetched.firstShortCircuit };
    if (fetched.matched.length === 0) return { ok: false, reason: `workspace.list returned no workspaces for ${envName}` };
    const parsed = parsePairedEnvWorktrees({ result: { worktrees: fetched.matched.map((w) => ({ ...w, id: w.id!, path: w.path!, ...(w.name ? { displayName: w.name } : {}), project: w.project ?? null, branch: w.branch ?? null })) } }, null);
    return parsed ? { ok: true, wt: { ...parsed, workspaceId: parsed.selector.replace(/^id:/, "") } } : { ok: false, reason: `workspace.list workspaces for ${envName} missing id/path` };
  } catch (err) { return { ok: false, reason: `workspace.list failed: ${extractExecErrorDetail(err)}` }; }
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
  if (!hasHostMethod(hostApi, "project.list")) return { ok: false, reason: "project.list not supported by host" };
  try {
    const fetched = await fetchHostApiMatchedRows({ hostApi, cache: hostApiProjectCache, noPairedCache: hostApiNoPairedProjects, method: "project.list", listKey: "projects", isValid: (p) => Boolean(p?.path), envName, envId, runtimeId: opts.runtimeId, timeoutMs, force: opts.force });
    if (fetched.shortCircuited) return { ok: false, reason: "project.list has no paired host projects" };
    if (fetched.matched.length === 0) return { ok: false, reason: `project.list returned no projects for ${envName}` };
    const hostWorkspaces = hasHostMethod(hostApi, "workspace.list") ? (await fetchHostApiWorkspaces(hostApi, envName, envId, timeoutMs, opts).catch(() => ({ matched: [] as const }))).matched : [];
    const { repos, hiddenPaths, ambiguousNames } = enrichProjectsWithWorktrees(fetched.matched, hostWorkspaces);
    return { ok: true, repos, hiddenPaths, ambiguousNames, worktrees: toWorktreeEntries(hostWorkspaces, true), authoritative: true };
  } catch (err) { return { ok: false, reason: `project.list failed: ${extractExecErrorDetail(err)}` }; }
}

export async function listPairedEnvWorktreesAsync(
  envName: string, orcaBin = resolveOrcaCliBin(), runJson: RunOrcaJsonFn = runOrcaJsonAsync, hostCtx: HostApiRemoteContext = {}, opts: { readonly force?: boolean } = {},
): Promise<readonly PairedEnvWorktreeEntry[]> {
  if (hostCtx.hostApi) {
    const viaHost = await resolvePairedEnvViaHostApi(hostCtx.hostApi, envName, hostCtx.envId, 10_000, { runtimeId: hostCtx.runtimeId ?? null, ...(opts.force ? { force: true } : {}) });
    if (viaHost.ok) { if (viaHost.wt.worktrees.length > 0) hostCtx.onWorktrees?.(envName, viaHost.wt.worktrees); return viaHost.wt.worktrees; }
  }
  const refresh = Boolean(opts.force) || envReposStale.delete(envName);
  return (await resolvePairedEnvWorktreeAsync(orcaBin, envName, runJson, refresh, hostCtx.onWorktrees))?.worktrees ?? [];
}

export function canOverlapPairedStatus(envName: string, ctx: HostApiRemoteContext): boolean {
  const { hostApi, envId, runtimeId } = ctx;
  if (hostApi && hasHostMethod(hostApi, "workspace.list") && hostApiNoPairedWorkspaces.get(hostApi)?.epoch !== hostApiWorkspaceCacheEpoch) {
    const cached = hostApiWorkspaceCache.get(hostApi);
    if (!cached || cached.epoch !== hostApiWorkspaceCacheEpoch || Date.now() - cached.atMs >= HOST_API_WORKSPACES_TTL_MS) return false;
    return cached.rows.some((row) => envId || runtimeId
      ? matchesPairedHostIdByExactId(row.hostId, envId, runtimeId)
      : matchesPairedHostIdByName(row.hostId, envName));
  }
  if (envReposStale.has(envName)) return false;
  const cached = envWorktreeCache.get(envName);
  if (!cached?.selector) return false;
  const stamp = environmentsConfigFingerprint();
  return stamp === null || stamp === cached.stamp;
}

export async function listPairedEnvReposWithMetaAsync(
  envName: string, orcaBin = resolveOrcaCliBin(), runJson: RunOrcaJsonFn = runOrcaJsonAsync, hostCtx: HostApiRemoteContext = {},
): Promise<{ readonly repos: readonly RepoOptionView[]; readonly hiddenPaths: readonly string[]; readonly ambiguousNames: readonly string[]; readonly fromWorkspaceFallback: boolean }> {
  if (hostCtx.hostApi) {
    const viaProjects = await listPairedEnvProjectsViaHostApi(hostCtx.hostApi, envName, hostCtx.envId, 10_000, { runtimeId: hostCtx.runtimeId ?? null });
    if (viaProjects.ok && viaProjects.authoritative) {
      if (viaProjects.worktrees.length > 0) hostCtx.onWorktrees?.(envName, viaProjects.worktrees);
      return { repos: viaProjects.repos, hiddenPaths: viaProjects.hiddenPaths, ambiguousNames: viaProjects.ambiguousNames, fromWorkspaceFallback: false };
    }
    const viaHost = await resolvePairedEnvViaHostApi(hostCtx.hostApi, envName, hostCtx.envId, 10_000, { runtimeId: hostCtx.runtimeId ?? null });
    if (viaHost.ok) {
      if (viaHost.wt.worktrees.length > 0) hostCtx.onWorktrees?.(envName, viaHost.wt.worktrees);
      return { repos: viaHost.wt.repos, hiddenPaths: viaHost.wt.hiddenPaths ?? [], ambiguousNames: [], fromWorkspaceFallback: true };
    }
  }
  const [refresh, stamp] = [envReposStale.delete(envName), environmentsConfigFingerprint()];
  const cachedMeta = !refresh ? envProjectSetupsCache.get(envName) : undefined;
  if (cachedMeta && (stamp === null || cachedMeta.stamp === stamp)) {
    const cachedWt = envWorktreeCache.get(envName);
    if (cachedWt && cachedWt.worktrees.length > 0) hostCtx.onWorktrees?.(envName, cachedWt.worktrees);
    return { repos: cachedMeta.repos, hiddenPaths: cachedMeta.hiddenPaths, ambiguousNames: cachedMeta.ambiguousNames, fromWorkspaceFallback: cachedMeta.fromWorkspaceFallback };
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
    const setups = (setupRaw?.result?.setups ?? []).filter((s) => Boolean(s?.path) && (!s.hostId || s.hostId === "local") && s.setupState !== "missing");
    if (setups.length > 0) {
      const wtInfo = await resolvePairedEnvWorktreeAsync(orcaBin, envName, runJson, refresh, hostCtx.onWorktrees);
      const { repos, hiddenPaths, ambiguousNames } = enrichProjectsWithWorktrees(
        setups.map((s) => ({
          ...(s.projectId || s.id ? { id: s.projectId ?? s.id! } : {}),
          ...(s.displayName ? { name: s.displayName } : {}),
          ...(s.kind || s.projectKind ? { kind: s.kind ?? s.projectKind! } : {}),
          ...(s.hidden !== undefined ? { hidden: s.hidden } : {}),
          ...(s.path ? { path: s.path } : {}),
        })),
        wtInfo?.projectWorktrees ?? [],
        { extraHiddenPaths: wtInfo?.hiddenPaths ?? [] },
      );
      const setupsMeta = { repos, hiddenPaths, ambiguousNames, fromWorkspaceFallback: false };
      envProjectSetupsCache.set(envName, { ...setupsMeta, stamp });
      return setupsMeta;
    }
  } catch {}
  const wtFallback = await resolvePairedEnvWorktreeAsync(orcaBin, envName, runJson, refresh, hostCtx.onWorktrees);
  const fallbackMeta = { repos: wtFallback?.repos ?? [], hiddenPaths: wtFallback?.hiddenPaths ?? [], ambiguousNames: [] as readonly string[], fromWorkspaceFallback: true };
  if (wtFallback) envProjectSetupsCache.set(envName, { ...fallbackMeta, stamp });
  return fallbackMeta;
}

export async function listWorktreeAgentsAsync(worktree = "current", orcaBin = resolveOrcaCliBin(), runJson: RunOrcaJsonFn = runOrcaJsonAsync): Promise<readonly OrcaWorktreeAgent[]> {
  try { return parseWorktreeAgents(JSON.stringify(await runJson(orcaBin, ["agent", "list", "--worktree", worktree], 10_000))); } catch { return []; }
}

export function parseOrcaModelList(agent: string, res: OrcaModelListRaw): ModelOptionView[] {
  if (!res.ok) return [];
  const [out, seen] = [[] as ModelOptionView[], new Set<string>()];
  for (const m of res.result?.models ?? []) {
    const model = (typeof m["id"] === "string" ? m["id"].trim() : "") || (typeof m["resolvedModel"] === "string" ? m["resolvedModel"].trim() : "");
    if (!model || model === "default" || model.split("/").includes("group") || seen.has(model)) continue;
    seen.add(model);
    const efforts = Array.isArray(m["efforts"])
      ? Array.from(new Set((m["efforts"] as unknown[]).map((e) => (e && typeof e === "object" ? (e as { value?: unknown }).value : undefined)).filter((v): v is "low" | "medium" | "high" | "xhigh" => typeof v === "string" && GATE_EFFORTS.has(v))))
      : undefined;
    out.push({ id: `${agent}/${model}`, agent, model, family: inferModelFamily(model), ...(typeof m["label"] === "string" ? { label: m["label"] } : {}), ...(efforts !== undefined ? { efforts } : {}) });
  }
  return out;
}

export function formatModelCatalogWarning(agent: string, rawMessage: string): string {
  const prefix = agent.trim();
  let cleaned = rawMessage.trim();
  if (prefix) { const dupRe = new RegExp(`^${escapeRegExp(prefix)}\\s*[:：]\\s*`, "i"); while (dupRe.test(cleaned)) cleaned = cleaned.replace(dupRe, "").trim(); }
  return prefix ? `${prefix}: ${cleaned || "model_catalog_unavailable"}` : cleaned;
}

const rawModelErrorText = (err: unknown): string =>
  typeof err === "string" ? err : err && typeof err === "object" && typeof (err as { message?: unknown }).message === "string" ? (err as { message: string }).message : "orca agent models failed";

function buildRemoteModelsProbeCommand(isWindows: boolean, nonce: string): string {
  const [beginTag, endTag, errTag] = [`-BEGIN-B64:${nonce}`, `-END:${nonce}`, `-ERR:${nonce}`];
  if (isWindows) {
    return [
      `$ErrorActionPreference="SilentlyContinue";`,
      `if(!(gcm orca)){Write-Output("@@OG"+"${errTag} 127");exit 0};`,
      `$r=(& orca agent installed --json|Out-String);$rc=$LASTEXITCODE;$ag=@();$ie=$null;`,
      `try{$j=$r|ConvertFrom-Json;if($rc -eq 0 -and $j.ok -and $null -ne $j.result.agents){`,
      `$ag=@($j.result.agents|%{$_.id}|?{$_ -in @('claude','codex','antigravity','opencode','pi')}|select -u)`,
      `}else{$ie=if($j.error.message){"$($j.error.message)"}elseif($j.error){"$($j.error)"}else{'agent_installed_failed'};`,
      `$ag=@('claude','codex')}}catch{$ie='agent_installed_failed';$ag=@('claude','codex')};`,
      `$m=@{};foreach($a in $ag){try{$m[$a]=(& orca agent models --agent $a --json|Out-String|ConvertFrom-Json)}`,
      `catch{$m[$a]=@{ok=$false;error='parse_failed'}}};`,
      `$b=[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes((@{ok=$true;agents=$ag;instErr=$ie;modelsByAgent=$m}`,
      `|ConvertTo-Json -Depth 10 -Compress)));`,
      `Write-Output("@@OG"+"${beginTag}");`,
      `for($i=0;$i -lt $b.Length;$i+=100){Write-Output $b.Substring($i,[Math]::Min(100,$b.Length-$i))};`,
      `Write-Output("@@OG"+"${endTag} 0")`,
    ].join("");
  }
  const qJs = [
    'const {execFile}=require("child_process"),S=new Set(["claude","codex","antigravity","opencode","pi"]),',
    'run=(a,t)=>new Promise(r=>execFile("orca",[...a,"--json"],{encoding:"utf8",timeout:t,maxBuffer:16*1024*1024},',
    '(e,o)=>{if(e)return r({ok:false,error:String(e.message||e)});',
    'try{r(JSON.parse(o))}catch(p){r({ok:false,error:String(p.message||p)})}}));',
    '(async()=>{const inst=await run(["agent","installed"],15000);let agents=[],instErr=null;',
    'if(inst&&inst.ok&&inst.result&&Array.isArray(inst.result.agents)){',
    'agents=[...new Set(inst.result.agents.map(x=>typeof x.id==="string"?x.id.trim():"").filter(x=>S.has(x)))]}',
    'else{instErr=inst&&inst.error?String(inst.error.message||inst.error):"agent_installed_failed";agents=["claude","codex"]}',
    'const entries=await Promise.all(agents.map(async a=>[a,await run(["agent","models","--agent",a],25000)]));',
    'process.stdout.write(JSON.stringify({ok:true,agents,instErr,modelsByAgent:Object.fromEntries(entries)}))})()',
  ].join("").replace(/'/g, "'\\''");
  return [
    `case "$PATH" in "$HOME/.local/bin:"*|"$HOME/.local/bin") ;; *) PATH="$HOME/.local/bin:$PATH" ;; esac`,
    `if ! command -v orca >/dev/null 2>&1; then printf '\\n%s%s 127\\n' '@@OG' '${errTag}'; else`,
    [
      `if [ -n "\${_OG_N:-}" ] && [ -x "$_OG_N" ]; then _OG_M="$_OG_N";`,
      `elif [ -z "\${_OG_M:-}" ] || [ ! -x "$_OG_M" ]; then _OG_M="";`,
      `for c in "$(command -v node 2>/dev/null)" $(find "$HOME/.local/orca-server" -maxdepth 4 -name node -type f 2>/dev/null);`,
      `do [ -x "$c" ] && { _OG_M="$c"; break; }; done; fi`,
    ].join(" "),
    [
      `if [ -z "$_OG_M" ]; then printf '\\n%s%s 127\\n' '@@OG' '${errTag}';`,
      `else _OG_T=$(mktemp 2>/dev/null || echo "/tmp/owlgate-models-$$");`,
      `"$_OG_M" -e '${qJs}' >"$_OG_T"; _OG_RC=$?;`,
      `printf '\\n%s%s\\n' '@@OG' '${beginTag}';`,
      `base64 <"$_OG_T" | tr -d '\\r\\n' | fold -w 100; rm -f "$_OG_T";`,
      `printf '\\n%s%s %s\\n' '@@OG' '${endTag}' "$_OG_RC"; fi; fi`,
    ].join(" "),
  ].join("\n");
}

function parseRemoteModelsProbeJson(jsonText: string): { readonly models: readonly ModelOptionView[]; readonly warnings?: readonly string[]; readonly error?: string } | null {
  try {
    const parsed = JSON.parse(jsonText) as { readonly agents?: readonly string[]; readonly instErr?: string | null; readonly modelsByAgent?: Readonly<Record<string, OrcaModelListRaw>> };
    if (!parsed || typeof parsed !== "object") return null;
    const [warnings, models] = [parsed.instErr ? [formatModelCatalogWarning("orca", parsed.instErr)] : ([] as string[]), [] as ModelOptionView[]];
    for (const agent of parsed.agents ?? []) {
      const raw = parsed.modelsByAgent?.[agent];
      if (!raw?.ok) warnings.push(formatModelCatalogWarning(agent, rawModelErrorText(raw?.error)));
      else models.push(...parseOrcaModelList(agent, raw));
    }
    return warnings.length === 0 ? { models } : { models, warnings, error: warnings.join("; ") };
  } catch { return null; }
}

export async function listModelsViaOrca(
  environment: string | null, orcaBin = resolveOrcaCliBin(), runJson: RunOrcaJsonFn = runOrcaJsonAsync, hostCtx: HostApiRemoteContext = {},
): Promise<{ readonly models: readonly ModelOptionView[]; readonly warnings?: readonly string[]; readonly error?: string }> {
  const startEpoch = syncTerminalEpoch;
  if (environment && hostCtx.hostApi) {
    if (syncTransportDeactivated) return { models: [] };
    const viaHost = await resolvePairedEnvViaHostApi(hostCtx.hostApi, environment, hostCtx.envId, 10_000, { runtimeId: hostCtx.runtimeId ?? null });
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
        abortMsg: "Plugin unloaded; model discovery cancelled.",
      });
      if (probed) {
        if (!probed.hostRun.ok && !probed.hostRun.fallback && isSyncAborted(startEpoch)) return { models: [] };
        if (probed.hostRun.ok && probed.extracted?.ok) { const parsedRes = parseRemoteModelsProbeJson(probed.extracted.jsonText); if (parsedRes) return parsedRes; }
      }
    }
  }
  if (isSyncAborted(startEpoch)) return { models: [] };
  if (environment) {
    const probedSub = await enqueueEnvCommand(
      `${environment}\0models`,
      async () => {
        if (isSyncAborted(startEpoch)) return null;
        const wt = await resolvePairedEnvWorktreeAsync(orcaBin, environment, runJson);
        if (!wt || isSyncAborted(startEpoch)) return null;
        const nonce = randomBytes(4).toString("hex");
        const probeCmd = buildRemoteModelsProbeCommand(wt.isWindows, nonce);
        const run = await runPairedTerminalOnce(orcaBin, environment, wt, "[owlgate · models]", probeCmd, {
          timeoutMs: 60_000,
          pollIntervalMs: 250,
          reuse: false,
          runJson,
          startEpoch,
          isDone: (lines) => isMarkedCommandDone(lines, nonce),
        });
        if (!run.ok) return null;
        const extracted = extractMarkedCliJson(run.lines, { nonce });
        if (!extracted.ok) return null;
        return parseRemoteModelsProbeJson(extracted.jsonText);
      },
      "low",
    ).catch(() => null);
    if (isSyncAborted(startEpoch)) return { models: [] };
    if (probedSub) return probedSub;
  }
  if (isSyncAborted(startEpoch)) return { models: [] };

  const envArgs = environment ? ["--environment", environment] : [];
  let targetAgents: readonly string[] = FALLBACK_GATE_AGENTS;
  const warnings: string[] = [];
  try {
    const installed = (await runJson(orcaBin, ["agent", "installed", ...envArgs], environment ? 25_000 : 15_000)) as { readonly ok?: boolean; readonly error?: unknown; readonly result?: { readonly agents?: ReadonlyArray<{ readonly id?: unknown }> } };
    if (installed?.ok && Array.isArray(installed.result?.agents)) targetAgents = Array.from(new Set(installed.result.agents.map((a) => (typeof a?.id === "string" ? a.id.trim() : "")).filter(isSupportedGateAgent)));
    else if (installed?.ok === false) warnings.push(formatModelCatalogWarning("orca", extractExecErrorDetail(installed.error ?? "agent installed failed")));
  } catch (err) { warnings.push(formatModelCatalogWarning("orca", extractExecErrorDetail(err))); }
  if (targetAgents.length === 0) return warnings.length === 0 ? { models: [] } : { models: [], warnings, error: warnings.join("; ") };

  const models = (await Promise.all(targetAgents.map(async (agent) => {
    try {
      const res = (await runJson(orcaBin, ["agent", "models", "--agent", agent, ...envArgs], environment ? 60_000 : 45_000)) as OrcaModelListRaw;
      if (!res.ok) { warnings.push(formatModelCatalogWarning(agent, rawModelErrorText(res.error))); return []; }
      return parseOrcaModelList(agent, res);
    } catch (err) { warnings.push(formatModelCatalogWarning(agent, extractExecErrorDetail(err))); return []; }
  }))).flat();
  return warnings.length === 0 ? { models } : { models, warnings, error: warnings.join("; ") };
}

export const wrapWindowsHostApiCommand = (psScript: string): string | null => {
  const cmd = `powershell.exe -NoProfile -NonInteractive -EncodedCommand ${Buffer.from(psScript, "utf16le").toString("base64")}`;
  return cmd.length <= MAX_WIN_ENCODED_CMD_CHARS ? cmd : null;
};

const POSIX_SYNC_RUNNER_LINES = [
  'case "$PATH" in "$HOME/.local/bin:"*|"$HOME/.local/bin") ;; *) PATH="$HOME/.local/bin:$PATH" ;; esac',
  '_OG_B="$HOME/.local/share/owlgate/bin/owlgate.bundle.mjs"',
  '_OG_B64="$1"; _OG_END="$2"; _OG_SFX="${2#-END}"',
  '_OG_GZB64="-BEGIN-GZB64$_OG_SFX"; _OG_CHK="-CHUNKED$_OG_SFX"; _OG_ERR="-ERR$_OG_SFX"; _OG_REINIT="-REINIT$_OG_SFX"',
  'if [ -f "$_OG_B" ] && { [ -z "${_OG_N:-}" ] || [ ! -x "$_OG_N" ]; }; then _OG_N=""',
  '  for c in "$(command -v node 2>/dev/null)" $(find "$HOME/.local/orca-server" -maxdepth 4 -name node -type f 2>/dev/null); do',
  '    [ -x "$c" ] && "$c" -e "process.exit(parseInt(process.versions.node)<24?1:0)" </dev/null 2>/dev/null && { _OG_N="$c"; break; }',
  '  done',
  'fi',
  'if [ "${3:-}" = "--og-eval-b64" ]; then',
  '  _OG_AF="${4:-}"; _OG_ALEN_EXP="${5:-}"; _OG_ASHA_EXP="${6:-}"; _OG_AOK=0; _OG_AS=""',
  '  if [ -n "$_OG_AF" ] && [ -f "$_OG_AF" ] && [ ! -L "$_OG_AF" ] && [ -n "$_OG_ALEN_EXP" ] && [ -n "$_OG_ASHA_EXP" ]; then',
  '    _OG_ALEN=$(wc -c <"$_OG_AF" 2>/dev/null | tr -d " \\t\\r\\n")',
  '    if [ "$_OG_ALEN" = "$_OG_ALEN_EXP" ]; then',
  `      if command -v sha256sum >/dev/null 2>&1; then _OG_ACS=$(sha256sum <"$_OG_AF" 2>/dev/null | awk '{print $1}')`,
  `      elif command -v shasum >/dev/null 2>&1; then _OG_ACS=$(shasum -a 256 <"$_OG_AF" 2>/dev/null | awk '{print $1}')`,
  `      elif [ -n "\${_OG_N:-}" ] && [ -x "$_OG_N" ]; then _OG_ACS=$("$_OG_N" -e 'const fs=require("fs"),c=require("crypto");process.stdout.write(c.createHash("sha256").update(fs.readFileSync(process.argv[1])).digest("hex"))' "$_OG_AF" 2>/dev/null)`,
  '      else _OG_ACS=""; fi',
  '      [ "$_OG_ACS" = "$_OG_ASHA_EXP" ] && _OG_AS=$(base64 -d <"$_OG_AF" 2>/dev/null || base64 -D <"$_OG_AF" 2>/dev/null) && [ -n "$_OG_AS" ] && _OG_AOK=1',
  '    fi',
  '  fi',
  '  [ -n "$_OG_AF" ] && [ ! -L "$_OG_AF" ] && rm -f "$_OG_AF" 2>/dev/null || true',
  '  if [ "$_OG_AOK" -ne 1 ]; then printf "\\n%s%s\\n%s%s 97\\n" "@@OG" "$_OG_REINIT" "@@OG" "$_OG_END"; exit 0; fi',
  '  eval "$_OG_AS"',
  'else',
  '  shift 2',
  'fi',
  'if [ -f "$_OG_B" ] && [ -n "${_OG_N:-}" ]; then _OG_H=1; elif command -v owlgate >/dev/null 2>&1; then _OG_H=2; else _OG_H=0; fi',
  'if [ "$_OG_H" -gt 0 ]; then',
  '  _OG_T=$(mktemp 2>/dev/null || echo "/tmp/owlgate-sync-$$"); _OG_F=$(mktemp 2>/dev/null || echo "/tmp/owlgate-b64-$$")',
  '  if [ "$_OG_H" -eq 1 ]; then NODE_USE_ENV_PROXY=1 "$_OG_N" "$_OG_B" "$@" >"$_OG_T"; _OG_RC=$?',
  '  else hash -r 2>/dev/null || true; owlgate "$@" >"$_OG_T"; _OG_RC=$?; fi',
  '  if command -v gzip >/dev/null 2>&1; then gzip -c <"$_OG_T" | base64 | tr -d "\\r\\n" >"$_OG_F"; _OG_ENC=gzb64; _OG_BG="$_OG_GZB64"',
  '  else base64 <"$_OG_T" | tr -d "\\r\\n" >"$_OG_F"; _OG_ENC=b64; _OG_BG="$_OG_B64"; fi; rm -f "$_OG_T"',
  '  _OG_LEN=$(wc -c <"$_OG_F" | tr -d " \\t\\r\\n")',
  `  if [ "\${_OG_LEN:-0}" -le ${CHUNK_INLINE_MAX_B64_CHARS} ]; then`,
  '    printf "\\n%s%s\\n" "@@OG" "$_OG_BG"; fold -w 100 <"$_OG_F"; rm -f "$_OG_F"; printf "\\n%s%s %s\\n" "@@OG" "$_OG_END" "$_OG_RC"',
  '  else',
  '    _OG_D="${TMPDIR:-/tmp}"; find "$_OG_D" -maxdepth 1 -name "og-c-*.b64" -mmin +10 -delete 2>/dev/null || true',
  '    _OG_K=$(od -An -tx1 -N8 /dev/urandom 2>/dev/null | tr -d " \\n")',
  '    [ -n "$_OG_K" ] || _OG_K=$(printf "%08x%08x" "$$" "$(date +%s 2>/dev/null || echo 1)")',
  '    if mv -f "$_OG_F" "$_OG_D/og-c-$_OG_K.b64"; then',
  '      printf "\\n%s%s %s %s %s %s\\n%s%s %s\\n" "@@OG" "$_OG_CHK" "$_OG_LEN" "$_OG_RC" "$_OG_ENC" "$_OG_K" "@@OG" "$_OG_END" "$_OG_RC"',
  '    else rm -f "$_OG_F"; printf "\\n%s%s %s\\n" "@@OG" "$_OG_END" "$_OG_RC"; fi',
  '  fi',
  'else printf "\\n%s%s 127\\n" "@@OG" "$_OG_ERR"; fi',
];

export function buildPairedEnvCommand(args: readonly string[], isWindows: boolean, opts: { readonly nonce?: string } = {}): string {
  const fullArgs = args.includes("--json") ? [...args] : [...args, "--json"];
  const suffix = opts.nonce ? `:${opts.nonce}` : "";
  const [beginSuffix, beginGzSuffix, chunkedSuffix, endSuffix, errSuffix] = [
    `-BEGIN-B64${suffix}`, `-BEGIN-GZB64${suffix}`, `-CHUNKED${suffix}`, `-END${suffix}`, `-ERR${suffix}`,
  ];
  if (isWindows) {
    const psArgs = fullArgs.map((a) => `'${a.replace(/(\\*)"/g, '$1$1\\"').replace(/'/g, "''")}'`).join(",");
    const allowChunk = LARGE_OUTPUT_COMMANDS.has(args[0] ?? "");
    const emitBlock = allowChunk
      ? [
          `if($z.Length -le ${CHUNK_INLINE_MAX_B64_CHARS}){`,
          `"@@OG"+"${beginGzSuffix}";($z -split "(.{100})") -ne "";"@@OG"+"${endSuffix} $rc"`,
          `}else{$k=[Guid]::NewGuid().ToString("N");`,
          `[IO.File]::WriteAllText("$env:TEMP\\og-c-$k.b64",$z);`,
          `"@@OG"+"${chunkedSuffix} $($z.Length) $rc gzb64 $k";"@@OG"+"${endSuffix} $rc"}`,
        ].join("")
      : `"@@OG"+"${beginGzSuffix}";($z -split "(.{100})") -ne "";"@@OG"+"${endSuffix} $rc"`;
    return [
      `$p="$env:LOCALAPPDATA\\owlgate";$b="$p\\bin\\owlgate.bundle.mjs";$env:ELECTRON_RUN_AS_NODE=1;$env:NODE_USE_ENV_PROXY=1;if(!$script:_ogP){$env:PATH="$p;$env:PATH";$script:_ogP=1};`,
      `$a=@(${psArgs});$x=Test-Path $b;$r=$null;$rc=127;`,
      `if($x -and !$script:_ogN){$n=(gcm node -EA 0).Source;if($n -and ((& $n -v 2>$null) -match "^v(\\d+)" -and [int]$Matches[1] -ge 24)){$script:_ogN=$n}};`,
      `if($x -and $script:_ogN){$r=& $script:_ogN $b @a|Out-String;$rc=$LASTEXITCODE}elseif(gcm owlgate -EA 0){$r=& owlgate @a|Out-String;$rc=$LASTEXITCODE};`,
      `if($null -eq $r){"@@OG"+"${errSuffix} 127";return};`,
      `$m=[IO.MemoryStream]::new();$g=[IO.Compression.GZipStream]::new($m,[IO.Compression.CompressionMode]::Compress);$u=[Text.Encoding]::UTF8.GetBytes($r);$g.Write($u,0,$u.Length);$g.Close();$z=[Convert]::ToBase64String($m.ToArray());`,
      emitBlock,
    ].join("");
  }
  const shArgs = fullArgs.map((a) => `'${a.replace(/'/g, "'\\''")}'`).join(" ");
  return [
    `case "$PATH" in "$HOME/.local/bin:"*|"$HOME/.local/bin") ;; *) PATH="$HOME/.local/bin:$PATH" ;; esac; _OG_B="$HOME/.local/share/owlgate/bin/owlgate.bundle.mjs"`,
    [
      `if [ -f "$_OG_B" ] && { [ -z "\${_OG_N:-}" ] || [ ! -x "$_OG_N" ]; }; then _OG_N="";`,
      `for c in "$(command -v node 2>/dev/null)" $(find "$HOME/.local/orca-server" -maxdepth 4 -name node -type f 2>/dev/null);`,
      `do [ -x "$c" ] && "$c" -e 'process.exit(parseInt(process.versions.node)<24?1:0)' </dev/null 2>/dev/null && { _OG_N="$c"; break; }; done; fi`,
    ].join(" "),
    [
      `if [ -z "\${_OG_S:-}" ] || [ ! -f "$_OG_S" ] || [ -L "$_OG_S" ]; then _OG_SD="$HOME/.local/state/owlgate"; _OG_ST=""; _OG_DEST="";`,
      `if [ ! -L "$_OG_SD" ] && mkdir -p "$_OG_SD" 2>/dev/null && [ ! -L "$_OG_SD/.og-sync-runner-v1.sh" ]; then`,
      `_OG_ST=$(umask 077; mktemp "$_OG_SD/.og-sync.XXXXXX" 2>/dev/null || true);`,
      `[ -n "$_OG_ST" ] && _OG_DEST="$_OG_SD/.og-sync-runner-v1.sh"; fi;`,
      `[ -n "$_OG_ST" ] || _OG_ST=$(umask 077; mktemp "\${TMPDIR:-/tmp}/og-sync.XXXXXXXX" 2>/dev/null || true);`,
      `if [ -n "$_OG_ST" ] && [ ! -L "$_OG_ST" ]; then cat <<'__OG_SYNC_EOF__' >"$_OG_ST"`,
    ].join(" "),
    ...POSIX_SYNC_RUNNER_LINES,
    `__OG_SYNC_EOF__`,
    [
      `chmod 600 "$_OG_ST" 2>/dev/null || true;`,
      `if [ -n "$_OG_DEST" ] && [ ! -L "$_OG_DEST" ] && mv -f "$_OG_ST" "$_OG_DEST" 2>/dev/null; then _OG_S="$_OG_DEST"; else _OG_S="$_OG_ST"; fi;`,
      `else _OG_S=""; fi; fi`,
    ].join(" "),
    [
      `export _OG_S _OG_N;`,
      `if [ -n "\${_OG_S:-}" ] && [ -f "$_OG_S" ] && [ ! -L "$_OG_S" ]; then sh "$_OG_S" '${beginSuffix}' '${endSuffix}' ${shArgs};`,
      `else printf '\\n%s%s 127\\n' '@@OG' '${errSuffix}'; fi`,
    ].join(" "),
  ].join("\n");
}

export function buildPairedEnvSendCommands(
  args: readonly string[],
  isWindows: boolean,
  opts: { readonly nonce?: string } = {},
): readonly string[] {
  if (isWindows) return [buildPairedEnvCommand(args, true, opts)];
  const fullArgs = args.includes("--json") ? [...args] : [...args, "--json"];
  const suffix = opts.nonce ? `:${opts.nonce}` : "";
  const [beginSuffix, endSuffix, reinitSuffix] = [`-BEGIN-B64${suffix}`, `-END${suffix}`, `-REINIT${suffix}`];
  const shArgs = fullArgs.map((a) => `'${a.replace(/'/g, "'\\''")}'`).join(" ");
  const inlineCmd = [
    `if [ -n "\${_OG_S:-}" ] && [ -f "$_OG_S" ] && [ ! -L "$_OG_S" ]; then`,
    `sh "$_OG_S" '${beginSuffix}' '${endSuffix}' ${shArgs};`,
    `else printf '\\n%s%s\\n%s%s 97\\n' '@@OG' '${reinitSuffix}' '@@OG' '${endSuffix}'; fi`,
  ].join(" ");
  if (
    !inlineCmd.includes("\n") &&
    !inlineCmd.includes("\r") &&
    Buffer.byteLength(inlineCmd, "utf8") <= POSIX_SEND_MAX_INLINE_BYTES
  ) {
    return [inlineCmd];
  }

  const evalB64 = Buffer.from(`set -- ${shArgs}\n`, "utf8").toString("base64");
  const evalB64Len = evalB64.length;
  const evalB64Sha = createHash("sha256").update(evalB64, "utf8").digest("hex");
  const lines: string[] = [];
  for (let off = 0; off < evalB64.length; off += POSIX_SEND_B64_CHUNK_CHARS) {
    const slice = evalB64.slice(off, off + POSIX_SEND_B64_CHUNK_CHARS);
    if (off === 0) {
      lines.push(
        `_OG_A=$(umask 077; mktemp "\${TMPDIR:-/tmp}/og-a.XXXXXXXX" 2>/dev/null || true); [ -n "$_OG_A" ] && [ ! -L "$_OG_A" ] && printf '%s' '${slice}' >>"$_OG_A"`,
      );
    } else {
      lines.push(`[ -n "\${_OG_A:-}" ] && [ -f "$_OG_A" ] && [ ! -L "$_OG_A" ] && printf '%s' '${slice}' >>"$_OG_A"`);
    }
  }
  lines.push(
    [
      `if [ -n "\${_OG_S:-}" ] && [ -f "$_OG_S" ] && [ ! -L "$_OG_S" ] && [ -n "\${_OG_A:-}" ] && [ -f "$_OG_A" ] && [ ! -L "$_OG_A" ]; then`,
      `sh "$_OG_S" '${beginSuffix}' '${endSuffix}' --og-eval-b64 "$_OG_A" ${evalB64Len} ${evalB64Sha};`,
      `else rm -f "\${_OG_A:-}" 2>/dev/null || true;`,
      `printf '\\n%s%s\\n%s%s 97\\n' '@@OG' '${reinitSuffix}' '@@OG' '${endSuffix}'; fi`,
    ].join(" "),
  );
  return lines;
}

export function buildChunkSliceCommand(
  token: string, offset: number, length: number, isWindows: boolean,
  opts: { readonly nonce?: string; readonly cleanup?: boolean } = {},
): string {
  if (!CHUNK_TOKEN_RE.test(token)) throw new Error(`Invalid chunk token: ${token}`);
  const [safeOff, safeLen] = [Math.max(0, Math.floor(offset)), Math.max(1, Math.floor(length))];
  const suffix = opts.nonce ? `:${opts.nonce}` : "";
  const [sliceSuffix, endSuffix, errSuffix] = [`-SLICE${suffix}`, `-END${suffix}`, `-ERR${suffix}`];
  if (isWindows) {
    const clean = opts.cleanup
      ? `;Remove-Item $f -Force -EA 0;Get-ChildItem "$env:TEMP\\og-c-*.b64" -EA 0|Where-Object{$_.LastWriteTime -lt (Get-Date).AddMinutes(-10)}|Remove-Item -Force -EA 0`
      : "";
    return [
      `$f="$env:TEMP\\og-c-${token}.b64";if(!(Test-Path $f)){"@@OG"+"${errSuffix} 404";return};`,
      `$s=[IO.File]::ReadAllText($f);$c=$s.Substring(${safeOff},[Math]::Min(${safeLen},[Math]::Max(0,$s.Length-${safeOff})));`,
      `"@@OG"+"${sliceSuffix}";($c -split "(.{100})") -ne "";"@@OG"+"${endSuffix} 0"${clean}`,
    ].join("");
  }
  const clean = opts.cleanup ? 'rm -f "$_OG_F"; ' : "";
  return [
    `_OG_F="\${TMPDIR:-/tmp}/og-c-${token}.b64"`,
    `if [ ! -f "$_OG_F" ]; then printf '\\n%s%s 404\\n' '@@OG' '${errSuffix}'; else printf '\\n%s%s\\n' '@@OG' '${sliceSuffix}'; tail -c +${safeOff + 1} "$_OG_F" | head -c ${safeLen} | fold -w 100; ${clean}printf '\\n%s%s 0\\n' '@@OG' '${endSuffix}'; fi`,
  ].join("; ");
}

export function buildChunkCleanupCommand(token: string, isWindows: boolean, opts: { readonly nonce?: string } = {}): string {
  if (!CHUNK_TOKEN_RE.test(token)) throw new Error(`Invalid chunk token: ${token}`);
  const endSuffix = `-END${opts.nonce ? `:${opts.nonce}` : ""}`;
  return isWindows
    ? `Remove-Item "$env:TEMP\\og-c-${token}.b64" -Force -EA 0;"@@OG"+"${endSuffix} 0"`
    : `rm -f "\${TMPDIR:-/tmp}/og-c-${token}.b64"; printf '\\n%s%s 0\\n' '@@OG' '${endSuffix}'`;
}

const parseTerminalCursor = (v: unknown): number | null => {
  if (typeof v === "number" && Number.isSafeInteger(v) && v >= 0) return v;
  if (typeof v === "string" && /^\d+$/.test(v.trim())) { const n = Number.parseInt(v.trim(), 10); return Number.isSafeInteger(n) ? n : null; }
  return null;
};

function isConfirmedHandleGoneError(err: unknown): boolean {
  if (!err || typeof err !== "object" || err instanceof SyntaxError) return false;
  const e = err as { code?: unknown; killed?: unknown; signal?: unknown; stdout?: unknown };
  if (e.killed === true || e.signal != null || e.code === "ETIMEDOUT" || e.code === "ECONNRESET" || e.code === "EPIPE") return false;
  const out = typeof e.stdout === "string" ? e.stdout.trim() : Buffer.isBuffer(e.stdout) ? e.stdout.toString("utf8").trim() : "";
  if (!out.startsWith("{")) return false;
  try {
    const p = JSON.parse(out) as { error?: { code?: unknown; message?: unknown; data?: { effectsApplied?: unknown; deliveryOutcome?: unknown; retrySafe?: unknown; orchestrationRequestId?: unknown } } };
    const d = p.error?.data;
    if (!d || typeof d !== "object" || (d.orchestrationRequestId != null && String(d.orchestrationRequestId).trim() !== "")) return false;
    if ((d.effectsApplied !== undefined && d.effectsApplied !== false) || (d.retrySafe !== undefined && d.retrySafe !== true)) return false;
    const outcome = d.deliveryOutcome !== undefined ? String(d.deliveryOutcome).trim().toLowerCase() : undefined;
    if ((outcome !== undefined && outcome !== "not_delivered") || !(d.effectsApplied === false || d.retrySafe === true || outcome === "not_delivered")) return false;
    const msg = String(p.error?.message ?? "");
    return !/--retry-request\b/i.test(msg) && (HANDLE_GONE_CODE_RE.test(String(p.error?.code ?? "")) || HANDLE_GONE_MSG_RE.test(msg));
  } catch { return false; }
}

const isHostApiUnsupportedError = (err: unknown): boolean => /not_permitted|method_not_found|unsupported|unknown method|invalid_params|capability|permission|not supported|unavailable/.test(extractExecErrorDetail(err).toLowerCase());
const isPermanentHostApiMethodUnsupportedError = (err: unknown): boolean => /not_permitted|method_not_found|unsupported|unknown method|capability|permission|not supported/.test(extractExecErrorDetail(err).toLowerCase());
const isConfirmedHostApiHandleGoneError = (err: unknown): boolean => {
  if (!err || typeof err !== "object") return false;
  const e = err as { code?: unknown; data?: { code?: unknown } };
  const [code, detail] = [String(e.code ?? e.data?.code ?? "").trim().toLowerCase(), extractExecErrorDetail(err).toLowerCase()];
  return !/timed out|etimedout|econnreset|epipe/.test(code) && !/timed out|etimedout|econnreset|epipe/.test(detail) && (HANDLE_GONE_CODE_RE.test(code) || HANDLE_GONE_MSG_RE.test(detail));
};
const extractRateLimitRetryAfterMs = (err: unknown): number | null => {
  if (!err || typeof err !== "object") return null;
  const e = err as { code?: unknown; retryAfterMs?: unknown; data?: { code?: unknown; retryAfterMs?: unknown } };
  const code = String(e.code ?? e.data?.code ?? "").trim().toLowerCase();
  if (code !== "rate_limited" && !/\brate_limited\b/.test(extractExecErrorDetail(err).toLowerCase())) return null;
  const raw = typeof e.retryAfterMs === "number" ? e.retryAfterMs : typeof e.data?.retryAfterMs === "number" ? e.data.retryAfterMs : 500;
  return Number.isFinite(raw) ? Math.min(5_000, Math.max(50, Math.round(raw))) : 500;
};

const createTrackedSubprocessTerminal = (opts: { readonly orcaBin: string; readonly envName: string; readonly wt: PersistedEnvWorktree; readonly title: string; readonly command: string; readonly timeoutMs: number; readonly runJson: RunOrcaJsonFn }): Promise<string> =>
  trackCreate((async () => {
    const res = (await opts.runJson(
      opts.orcaBin,
      ["terminal", "create", "--environment", opts.envName, "--worktree", opts.wt.selector, "--title", opts.title, "--keep-open", ...(opts.wt.isWindows ? ["--shell", "powershell.exe"] : []), "--command", opts.command],
      opts.timeoutMs,
    )) as { readonly ok?: boolean; readonly error?: unknown; readonly result?: { readonly terminal?: { readonly handle?: string } } };
    if (res?.ok === false) throw new Error(extractExecErrorDetail(res.error ?? "terminal create failed"));
    const h = res?.result?.terminal?.handle ?? "";
    if (h) inFlightSyncTerminals.set(h, { envName: opts.envName, handle: h, orcaBin: opts.orcaBin, runJson: opts.runJson });
    return h;
  })());

async function pollSubprocessTerminal(opts: {
  readonly orcaBin: string; readonly envName: string; readonly handle: string; readonly runJson: RunOrcaJsonFn;
  readonly accumulated: string[]; readonly state: { cursor: number | null; rewound: boolean }; readonly rewindInitialCursor: number | null;
  readonly isDone: (lines: readonly string[]) => boolean; readonly deadline: number; readonly pollIntervalMs: number;
  readonly sleepStep: (attempt: number) => number; readonly checkAborted?: () => void; readonly onRead?: (elapsedMs: number) => void;
}): Promise<{ readonly done: boolean; readonly hasCursors: boolean; readonly truncated: boolean }> {
  let pollAttempt = 0;
  let consecutiveReadTimeouts = 0;
  let lastHasCursors = false;
  let truncated = false;
  while (true) {
    opts.checkAborted?.();
    const remainingMs = opts.deadline - Date.now();
    if (remainingMs <= 0) return { done: false, hasCursors: lastHasCursors, truncated };
    const readTimeoutMs = Math.min(12_000, Math.max(2_000, remainingMs));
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
    if (opts.isDone(opts.accumulated)) return { done: true, hasCursors, truncated };
    if (term?.status === "exited" && !term?.limited && (latestCur === null || opts.state.cursor === latestCur)) {
      throw new Error("Remote sync terminal exited");
    }
    if (Date.now() >= opts.deadline) return { done: false, hasCursors, truncated };
    if (hasCursors && term?.limited && latestCur !== null && opts.state.cursor !== latestCur && opts.state.cursor !== prevCursor) continue;
    if (opts.pollIntervalMs <= 0) return { done: false, hasCursors, truncated };
    await sleep(opts.sleepStep(pollAttempt++));
  }
}

interface PairedTerminalDriver {
  readonly checkAvailable?: () => { readonly error: string; readonly fallback: boolean } | null;
  readonly getCached: () => { readonly id: string; readonly compatible: boolean } | null;
  readonly evictCached: (id: string) => void;
  readonly sendCached: (id: string) => Promise<{ readonly status: "ok" | "retry" } | { readonly status: "fail"; readonly error: string; readonly fallback: boolean }>;
  readonly create: () => Promise<{ readonly ok: true; readonly id: string; readonly reusable: boolean } | { readonly ok: false; readonly error: string; readonly fallback: boolean }>;
  readonly poll: (id: string, reusable: boolean) => Promise<{ readonly ok: true; readonly lines: readonly string[]; readonly truncated: boolean; readonly keepReusable: boolean } | { readonly ok: false; readonly error: string; readonly fallback: boolean }>;
  readonly saveReusable: (id: string) => void;
  readonly cleanup: (id: string, reusing: boolean, aborted: boolean) => void;
  readonly closeIfInFlight: (id: string) => void;
  readonly abortBeforeCreateMsg: string;
  readonly abortAfterCreateMsg: string;
}
type UnifiedTermResult = ({ readonly ok: true; readonly lines: readonly string[]; readonly truncated: boolean } | { readonly ok: false; readonly fallback: boolean; readonly error: string }) & { readonly metrics: TermMetrics };

async function runOnPairedTerminal(
  startEpoch: number,
  buildDriver: (ctx: { readonly isAborted: () => boolean; readonly addStageMs: (ms: number) => void; readonly setStageMs: (ms: number) => void; readonly addRead: (ms: number) => void; readonly addSpawn: (n?: number) => void; readonly getReadPolls: () => number }) => PairedTerminalDriver,
): Promise<UnifiedTermResult> {
  const tStart = Date.now();
  let mode: "create" | "send" | "recreate" = "create", stageMs = 0, readPolls = 0, readMs = 0, spawns = 0;
  const isAborted = () => isSyncAborted(startEpoch);
  const snapMetrics = (): TermMetrics => ({ mode, stageMs, readPolls, readMs, totalMs: Date.now() - tStart, spawns });
  const fail = (error: string, fallback: boolean, m = mode): UnifiedTermResult => ({ ok: false, fallback, error, metrics: { ...snapMetrics(), mode: m } });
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
    else if (sent.status === "fail") return fail(sent.error, sent.fallback, "send");
    else mode = "recreate";
  }
  if (!reusing) {
    if (isAborted()) return fail(driver.abortBeforeCreateMsg, false);
    const created = await driver.create();
    if (!created.ok) return fail(created.error, created.fallback);
    [id, reusable] = [created.id, created.reusable];
    if (isAborted()) { driver.closeIfInFlight(id); return fail(driver.abortAfterCreateMsg, false); }
  }
  let keepReusable = false;
  try {
    const polled = await driver.poll(id, reusable);
    if (!polled.ok) return fail(polled.error, polled.fallback);
    if (polled.keepReusable) { driver.saveReusable(id); keepReusable = true; }
    return { ok: true, lines: polled.lines, truncated: polled.truncated, metrics: snapMetrics() };
  } finally { if (!keepReusable) driver.cleanup(id, reusing, isAborted()); }
}

function runPairedTerminalOnce(
  orcaBin: string, envName: string, wt: PersistedEnvWorktree, title: string, command: string,
  opts: {
    readonly timeoutMs: number;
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
  const startEpoch = opts.startEpoch ?? syncTerminalEpoch;
  const pollState: { cursor: number | null; rewound: boolean } = { cursor: 0, rewound: false };
  return runOnPairedTerminal(startEpoch, (ctx) => {
    const closeHandle = (h: string) => { inFlightSyncTerminals.delete(h); ctx.addSpawn(); trackClose(runJson(orcaBin, subTermArgs("close", envName, h), 6_000)); };
    return {
      abortBeforeCreateMsg: `Plugin unloaded; cancelled opening terminal on ${envName}.`,
      abortAfterCreateMsg: `Plugin unloaded; closed terminal on ${envName}.`,
      getCached: () => { const c = opts.reuse ? cache.get(envName) : undefined; return c ? { id: c.handle, compatible: c.selector === wt.selector && c.isWindows === wt.isWindows } : null; },
      evictCached: (h) => { cache.delete(envName); closeHandle(h); },
      sendCached: async (h) => {
        let sendAttempted = false;
        try {
          pollState.cursor = cache.get(envName)!.cursor;
          if (pollState.cursor === null) {
            ctx.addSpawn();
            const p = (await runJson(orcaBin, subTermArgs("read", envName, h, "--limit", "1"), 12_000)) as TerminalReadResult;
            if (p?.ok === false) throw new Error("probe");
            pollState.cursor = parseTerminalCursor(p?.result?.terminal?.latestCursor) ?? parseTerminalCursor(p?.result?.terminal?.nextCursor);
          }
          const commands = opts.sendCommands?.length ? opts.sendCommands : [command];
          const sendLines = opts.statusToken ? [opts.statusToken] : commands;
          const tSend = Date.now();
          try {
            for (let i = 0; i < sendLines.length; i += 1) {
              ctx.addSpawn();
              sendAttempted = true;
              // Raw trailing CR bypasses Orca's Agent prompt-submission pipeline (~2.86s saved/call).
              const sending = runJson(orcaBin, subTermArgs("send", envName, h, "--text", `${sendLines[i]!}\r`), 12_000);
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
          if (sendAttempted && !isConfirmedHandleGoneError(err)) { closeHandle(h); return { status: "fail", fallback: false, error: `Failed to send command to reused terminal on ${envName}: ${extractExecErrorDetail(err)}` }; }
          pollState.cursor = 0;
          return { status: "retry" };
        }
      },
      create: async () => {
        const tCreate = Date.now(); ctx.addSpawn();
        try {
          const handle = await createTrackedSubprocessTerminal({ orcaBin, envName, wt, title, command, timeoutMs: 12_000, runJson });
          if (!handle) { envWorktreeCache.delete(envName); envProjectSetupsCache.delete(envName); return { ok: false, fallback: false, error: `Host ${envName} did not return a terminal handle.` }; }
          return { ok: true, id: handle, reusable: Boolean(opts.reuse) };
        } catch (err) {
          envWorktreeCache.delete(envName); envProjectSetupsCache.delete(envName);
          return { ok: false, fallback: false, error: `Unable to open terminal on ${envName}: ${extractExecErrorDetail(err)}` };
        } finally { ctx.setStageMs(Date.now() - tCreate); }
      },
      poll: async (handle) => {
        const accumulated: string[] = [];
        const pollStartedAt = Date.now();
        try {
          const polling = pollSubprocessTerminal({
            orcaBin, envName, handle, runJson, accumulated, state: pollState, rewindInitialCursor: 0, isDone: opts.isDone,
            deadline: Date.now() + opts.timeoutMs, pollIntervalMs: opts.pollIntervalMs,
            sleepStep: (a) => opts.statusToken
              ? (a === 0 ? Math.min(80, opts.pollIntervalMs) : a === 1 ? Math.min(150, opts.pollIntervalMs) : opts.pollIntervalMs)
              : computePollSleepMs(a, Date.now() - pollStartedAt, opts.pollIntervalMs),
            checkAborted: () => { if (ctx.isAborted()) throw new Error("Plugin unloaded; remote read aborted."); },
            onRead: (ms) => { ctx.addSpawn(); ctx.addRead(ms); },
          });
          const [polled, receipt] = await Promise.all([polling, pendingRefresh]);
          if (receipt?.["ok"] === false) return { ok: false, fallback: false, error: "Remote status refresh was rejected." };
          const { done, hasCursors, truncated } = polled;
          return { ok: true, lines: accumulated, truncated, keepReusable: Boolean(opts.reuse && done && hasCursors && pollState.cursor !== null && !ctx.isAborted()) };
        } catch (err) { return { ok: false, fallback: false, error: extractExecErrorDetail(err) }; }
      },
      saveReusable: (handle) => {
        inFlightSyncTerminals.delete(handle);
        cache.set(envName, { handle, selector: wt.selector, isWindows: wt.isWindows, orcaBin, runJson, cursor: pollState.cursor });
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

function runPairedTerminalViaHostApi(
  hostApi: HostApiBridge, envName: string, wt: HostApiPairedWorktree, title: string, command: string,
  opts: { readonly statusToken?: string; readonly timeoutMs: number; readonly pollIntervalMs: number; readonly isDone: (lines: readonly string[]) => boolean; readonly startEpoch: number; readonly isReadOnly: boolean; readonly reuse?: boolean; readonly createTimeoutMs?: number },
): Promise<UnifiedTermResult> {
  const cache = opts.statusToken ? hostStatusTerminals : hostApiSyncTerminals;
  return runOnPairedTerminal(opts.startEpoch, (ctx) => {
    const closeTerm = (id: string) => { inFlightHostApiTerminals.delete(id); trackClose(withCallTimeout(callHost(hostApi, "terminal.close", { terminalId: id }), 6_000, "terminal.close")); };
    const canUseSendText = () => Boolean(opts.reuse && !hostApiSendTextUnsupported.has(hostApi) && hasHostMethod(hostApi, "terminal.sendText"));
    const attemptSendText = async (tid: string, isCachedReuse: boolean): Promise<{ readonly status: "ok" | "retry" } | { readonly status: "fail"; readonly fallback: boolean; readonly error: string }> => {
      const [sendDeadline, tSend] = [Date.now() + (opts.createTimeoutMs ?? 12_000), Date.now()];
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
        if (isCachedReuse && opts.isReadOnly) return { status: "retry" };
        return { status: "fail", fallback: !isCachedReuse && opts.isReadOnly, error: `Host API terminal.sendText failed: ${extractExecErrorDetail(err)}` };
      }
    };
    const createHostTerminal = async (params: { readonly workspaceId: string; readonly title?: string; readonly command?: string }): Promise<{ readonly ok: true; readonly terminalId: string } | { readonly ok: false; readonly fallback: boolean; readonly error: string }> => {
      let createTimedOut = false; const tCreate = Date.now();
      try {
        const rawCreateP = callHost(hostApi, "terminal.create", params);
        void rawCreateP.then((late) => { const lateId = trimOpt(late?.terminalId); if (createTimedOut && lateId) closeTerm(lateId); }, () => {});
        const tid = await trackCreate((async () => {
          const id = trimOpt((await withCallTimeout(rawCreateP, opts.createTimeoutMs ?? 12_000, "terminal.create"))?.terminalId) ?? "";
          if (id) inFlightHostApiTerminals.set(id, { terminalId: id, hostApi });
          return id;
        })());
        ctx.addStageMs(Date.now() - tCreate);
        if (!tid) { invalidateHostApiWorkspaceCache(); return { ok: false, fallback: opts.isReadOnly, error: "Host API terminal.create did not return terminalId." }; }
        return { ok: true, terminalId: tid };
      } catch (err) {
        ctx.addStageMs(Date.now() - tCreate); createTimedOut = err instanceof Error && err.message.includes("timed out"); invalidateHostApiWorkspaceCache();
        return { ok: false, fallback: opts.isReadOnly ? true : isHostApiUnsupportedError(err), error: `Host API terminal.create failed: ${extractExecErrorDetail(err)}` };
      }
    };
    return {
      abortBeforeCreateMsg: "Plugin unloaded; cancelled opening remote terminal.", abortAfterCreateMsg: "Plugin unloaded; closed remote terminal.",
      checkAvailable: () => (!hasHostMethod(hostApi, "terminal.create") || !hasHostMethod(hostApi, "terminal.read") || !hasHostMethod(hostApi, "terminal.close") ? { error: "Host API terminal methods unavailable", fallback: true } : null),
      getCached: () => { const c = opts.reuse ? cache.get(envName) : undefined; return c ? { id: c.terminalId, compatible: c.hostApi === hostApi && c.workspaceId === wt.workspaceId && c.isWindows === wt.isWindows && canUseSendText() } : null; },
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
        const pollStartedAt = Date.now(), deadline = pollStartedAt + opts.timeoutMs; let pollAttempt = 0; let consecutiveReadTimeouts = 0;
        let lastLines: readonly string[] = [], lastTruncated = false;
        while (true) {
          if (ctx.isAborted()) return { ok: false, fallback: false, error: "Plugin unloaded; remote read aborted." };
          const remainingMs = deadline - Date.now();
          if (remainingMs <= 0) return { ok: true, lines: lastLines, truncated: lastTruncated, keepReusable: false };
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
            return { ok: false, fallback: opts.isReadOnly && ctx.getReadPolls() === 1 && isHostApiUnsupportedError(err), error: `Host API terminal.read failed: ${extractExecErrorDetail(err)}` };
          }
          consecutiveReadTimeouts = 0;
          ctx.addRead(Date.now() - tRead);
          lastLines = Array.isArray(res?.lines) ? res.lines : [];
          lastTruncated = Boolean(res?.truncated);
          const done = opts.isDone(lastLines);
          if (done || Date.now() >= deadline) return { ok: true, lines: lastLines, truncated: lastTruncated, keepReusable: Boolean(done && reusable && !lastTruncated && lastLines.length < HOST_API_SCROLLBACK_ROTATE_LINES && !ctx.isAborted()) };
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
      saveReusable: (terminalId) => { inFlightHostApiTerminals.delete(terminalId); cache.set(envName, { terminalId, workspaceId: wt.workspaceId, isWindows: wt.isWindows, hostApi }); },
      cleanup: (terminalId, reusing, aborted) => { if (cache.get(envName)?.terminalId === terminalId) cache.delete(envName); if (terminalId && (inFlightHostApiTerminals.has(terminalId) || (reusing && !aborted))) closeTerm(terminalId); },
      closeIfInFlight: (terminalId) => { if (inFlightHostApiTerminals.has(terminalId)) closeTerm(terminalId); },
    };
  });
}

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

async function runMarkedHostApiCommand(opts: {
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
  const checked = validateCliOutput(JSON.parse(extracted.jsonText) as unknown);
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
    const frame = extractMarkedCliJson(run.lines, { nonce, truncated: run.truncated });
    if (frame.ok) {
      const result = finalizeRemoteCliOutput(frame, () => {});
      if (result.output?.command === "status" && result.output.data?.["cliVersion"] === PLUGIN_VERSION && result.output.data["panelStatusSession"] === 1) {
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
    readonly priority?: EnvCommandPriority; readonly sweepOrphans?: boolean;
    readonly runJson?: RunOrcaJsonFn; readonly hostApi?: HostApiBridge; readonly envId?: string | null; readonly runtimeId?: string | null;
    readonly onExecDiag?: (diag: RemoteExecDiag) => void; readonly onDiag?: (level: "info" | "warn" | "error", detail: string) => void;
    readonly onWorktrees?: (envName: string, worktrees: readonly PairedEnvWorktreeEntry[]) => void;
  } = {},
): Promise<RemoteCliResult> {
  const [tTotal, startEpoch] = [Date.now(), syncTerminalEpoch];
  if (syncTransportDeactivated) return { ok: false, output: null, error: `Plugin unloaded; cancelled remote command on ${envName}.` };
  const [priority, isReadOnly] = [opts.priority ?? classifyRemoteCommandPriority(args), isReadOnlyRemoteArgs(args)];
  const identity = JSON.stringify([opts.envId ?? null, opts.runtimeId ?? null]);
  if (!isReadOnly) clearReadOnlyCoalesceForEnv(envName);
  const coalesceKey = isReadOnly
    ? JSON.stringify([startEpoch, envName, identity, coalesceObjKey(opts.hostApi), opts.orcaBin ?? "", coalesceObjKey(opts.runJson), priority, opts.timeoutMs ?? 20_000, opts.createTimeoutMs ?? 12_000, opts.pollIntervalMs ?? null, opts.sweepOrphans ?? null, args])
    : null;
  if (coalesceKey) {
    const existing = inFlightReadOnlyEnvCommands.get(coalesceKey);
    if (existing) {
      if (opts.onExecDiag) existing.diagListeners.push(opts.onExecDiag);
      return existing.promise;
    }
  }
  const diagListeners: Array<(diag: RemoteExecDiag) => void> = opts.onExecDiag ? [opts.onExecDiag] : [];
  const emitExecDiag = (diag: RemoteExecDiag): void => { for (const fn of diagListeners) fn(diag); };
  const execPromise = enqueueEnvCommand(envName, async () => {
    if (isSyncAborted(startEpoch)) return { ok: false, output: null, error: `Plugin unloaded; cancelled remote command on ${envName}.` };
    const cmdLabel = args.slice(0, 2).join(" ") || "cli";
    const panelStatus = isPanelStatus(args);
    const [orcaBin, runJson] = [opts.orcaBin ?? resolveOrcaCliBin(), opts.runJson ?? runOrcaJsonAsync];
    const observeStatus = (result: RemoteCliResult) => {
      if (panelStatus && !isSyncAborted(startEpoch) && result.ok) {
        const data = result.output?.data;
        const prev = statusCapabilities.get(envName);
        if (data?.["panelStatusSession"] === 1 && data["cliVersion"] === PLUGIN_VERSION) {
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

const MAX_POSIX_BATCH_ROOT_PATHS = 8;

export function buildPairedBatchConfigPathCommand(
  paths: readonly string[], isWindows: boolean, opts: { readonly nonce?: string } = {},
): string {
  const suffix = opts.nonce ? `:${opts.nonce}` : "";
  const [beginSuffix, beginGzSuffix, endSuffix, errSuffix] = [`-BEGIN-B64${suffix}`, `-BEGIN-GZB64${suffix}`, `-END${suffix}`, `-ERR${suffix}`];
  if (isWindows) {
    const psPaths = paths.map((p) => `'${p.replace(/'/g, "''")}'`).join(",");
    return [
      `$p="$env:LOCALAPPDATA\\owlgate";$b="$p\\bin\\owlgate.bundle.mjs";$env:ELECTRON_RUN_AS_NODE=1;$env:NODE_USE_ENV_PROXY=1;if(!$script:_ogP){$env:PATH="$p;$env:PATH";$script:_ogP=1};`,
      `$x=Test-Path $b;if($x -and !$script:_ogN){$n=(gcm node -EA 0).Source;if($n -and ((& $n -v 2>$null) -match "^v(\\d+)" -and [int]$Matches[1] -ge 24)){$script:_ogN=$n}};`,
      `$ps=@(${psPaths});$o=@();for($i=0;$i -lt $ps.Count;$i++){$a=@('config','path','--scope','repo','--repo-root',$ps[$i],'--json');$r=$null;$rc=127;`,
      `if($x -and $script:_ogN){$r=& $script:_ogN $b @a|Out-String;$rc=$LASTEXITCODE}elseif(gcm owlgate -EA 0){$r=& owlgate @a|Out-String;$rc=$LASTEXITCODE};`,
      `$o+=@{i=$i;rc=$rc;raw=if($null -eq $r){''}else{$r}}};`,
      `$j=@{schema_version=1;ok=$true;command='config';protocol_version=1;data=@{results=@($o)}}|ConvertTo-Json -Compress -Depth 6;`,
      `$m=[IO.MemoryStream]::new();$g=[IO.Compression.GZipStream]::new($m,[IO.Compression.CompressionMode]::Compress);$u=[Text.Encoding]::UTF8.GetBytes($j);$g.Write($u,0,$u.Length);$g.Close();$z=[Convert]::ToBase64String($m.ToArray());`,
      `"@@OG"+"${beginGzSuffix}";($z -split "(.{100})") -ne "";"@@OG"+"${endSuffix} 0"`,
    ].join("");
  }
  const pathsB64 = Buffer.from(JSON.stringify(paths), "utf8").toString("base64");
  const nodeScript = [
    `const fs=require('fs'),cp=require('child_process');`,
    `const b=process.env._OG_B||'',useB=process.env._OG_USE_B==='1'&&Boolean(b&&fs.existsSync(b));`,
    `const ps=JSON.parse(Buffer.from(process.argv[1],'base64').toString('utf8'));`,
    `const res=ps.map((p,i)=>{const a=[...(useB?[b]:[]),'config','path','--scope','repo','--repo-root',p,'--json'];const r=cp.spawnSync(useB?process.execPath:'owlgate',a,{encoding:'utf8',env:{...process.env,NODE_USE_ENV_PROXY:'1'},timeout:8000});return{i,rc:r.status===null?1:r.status,raw:r.stdout||''};});`,
    `const out=Buffer.from(JSON.stringify({schema_version:1,ok:true,command:'config',protocol_version:1,data:{results:res}})).toString('base64');`,
    `process.stdout.write('\\n@@OG${beginSuffix}\\n'+out.replace(/(.{100})/g,'$1\\n')+'\\n@@OG${endSuffix} 0\\n');`,
  ].join("");
  const escapedJs = nodeScript.replace(/'/g, "'\\''");
  return [
    `case "$PATH" in "$HOME/.local/bin:"*|"$HOME/.local/bin") ;; *) PATH="$HOME/.local/bin:$PATH" ;; esac; _OG_B="$HOME/.local/share/owlgate/bin/owlgate.bundle.mjs"; export _OG_B;`,
    `if [ -f "$_OG_B" ] && { [ -z "\${_OG_N:-}" ] || [ ! -x "$_OG_N" ]; }; then _OG_N=""; for c in "$(command -v node 2>/dev/null)" $(find "$HOME/.local/orca-server" -maxdepth 4 -name node -type f 2>/dev/null); do [ -x "$c" ] && "$c" -e 'process.exit(parseInt(process.versions.node)<24?1:0)' </dev/null 2>/dev/null && { _OG_N="$c"; break; }; done; fi;`,
    `if [ -f "$_OG_B" ] && [ -n "\${_OG_N:-}" ] && [ -x "$_OG_N" ]; then _OG_USE_B=1 "$_OG_N" -e '${escapedJs}' '${pathsB64}';`,
    `elif command -v owlgate >/dev/null 2>&1; then _OG_BN="\${_OG_N:-}"; if [ -z "$_OG_BN" ] || [ ! -x "$_OG_BN" ]; then _OG_BN=""; for c in "$(command -v node 2>/dev/null)" $(find "$HOME/.local/orca-server" -maxdepth 4 -name node -type f 2>/dev/null); do [ -x "$c" ] && { _OG_BN="$c"; break; }; done; fi;`,
    `if [ -n "$_OG_BN" ] && [ -x "$_OG_BN" ]; then _OG_USE_B=0 "$_OG_BN" -e '${escapedJs}' '${pathsB64}'; else printf '\\n%s%s 127\\n' '@@OG' '${errSuffix}'; fi;`,
    `else printf '\\n%s%s 127\\n' '@@OG' '${errSuffix}'; fi`,
  ].join(" ");
}

export function chunkBatchConfigPathPaths(paths: readonly string[], isWindows: boolean): readonly (readonly string[])[] {
  if (paths.length === 0) return [];
  if (!isWindows) {
    const out: string[][] = [];
    for (let i = 0; i < paths.length; i += MAX_POSIX_BATCH_ROOT_PATHS) out.push(paths.slice(i, i + MAX_POSIX_BATCH_ROOT_PATHS));
    return out;
  }
  const out: string[][] = [];
  let cur: string[] = [];
  for (const p of paths) {
    const cand = [...cur, p];
    if (cur.length > 0 && (cand.length > MAX_POSIX_BATCH_ROOT_PATHS || !wrapWindowsHostApiCommand(buildPairedBatchConfigPathCommand(cand, true, { nonce: "00000000" })))) {
      out.push(cur);
      cur = [p];
    } else cur = cand;
  }
  if (cur.length > 0) out.push(cur);
  return out;
}

export function parseBatchConfigPathResults(paths: readonly string[], payload: unknown): Map<string, RemoteCliResult> | null {
  if (!payload || typeof payload !== "object") return null;
  const data = (payload as { readonly data?: unknown }).data;
  if (!data || typeof data !== "object") return null;
  const rawResults = (data as { readonly results?: unknown }).results;
  const rows = Array.isArray(rawResults) ? rawResults : rawResults && typeof rawResults === "object" ? [rawResults] : null;
  if (!rows) return null;
  const out = new Map<string, RemoteCliResult>();
  for (const row of rows) {
    if (!row || typeof row !== "object") continue;
    const r = row as { readonly i?: unknown; readonly rc?: unknown; readonly raw?: unknown; readonly output?: unknown };
    const idx = typeof r.i === "number" && Number.isInteger(r.i) ? r.i : -1;
    const path = idx >= 0 && idx < paths.length ? paths[idx] : undefined;
    if (!path) continue;
    let parsed: unknown = r.output ?? null;
    if (parsed === null && typeof r.raw === "string" && r.raw.trim()) {
      try { parsed = JSON.parse(r.raw.trim()) as unknown; } catch { parsed = null; }
    }
    if (parsed === null) { out.set(path, { ok: false, output: null }); continue; }
    const checked = validateCliOutput(parsed);
    if (!checked.ok) { out.set(path, { ok: false, output: null }); continue; }
    const rc = typeof r.rc === "number" ? r.rc : (checked.value.ok ? 0 : 1);
    const ok = rc === 0 && checked.value.ok;
    out.set(path, { ok, output: checked.value, ...(ok ? {} : { error: checked.value.error?.message ?? "Remote command failed." }) });
  }
  return out;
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
  if (paths.length === 0 || syncTransportDeactivated) return null;
  const startEpoch = syncTerminalEpoch;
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

export const resolveInstallChunkSize = (orcaBin: string, explicitChunkSize?: number, platform: NodeJS.Platform = process.platform): number =>
  explicitChunkSize !== undefined ? Math.max(256, explicitChunkSize) : platform === "win32" ? (/\.(?:cmd|bat)$/i.test(orcaBin.trim()) ? 6_000 : 24_000) : 32_000;

const REMOTE_BUNDLED_INSTALLER_JS = [
  String.raw`const fs=require("node:fs"),path=require("node:path"),os=require("node:os"),payloadFile=process.argv[2],nodeBin=process.execPath,isWin=process.platform==="win32";`,
  String.raw`const installRoot=isWin?path.join(process.env.LOCALAPPDATA||path.join(os.homedir(),"AppData","Local"),"owlgate"):path.join(os.homedir(),".local","share","owlgate");`,
  String.raw`const suffix=process.pid+"-"+Math.random().toString(36).slice(2,10),staging=path.join(installRoot,".staging-"+suffix),backup=path.join(installRoot,".backup-"+suffix),lockFile=path.join(installRoot,".install.lock");`,
  String.raw`const allowed=new Set(["bin/owlgate.mjs","bin/owlgate.bundle.mjs","policy/default.yaml","policy/l2-rules.yaml",` +
    String.raw`"prompts/reviewer.md","prompts/oracle-plan.md","prompts/oracle-decide.md","prompts/oracle-arbitrate.md",` +
    String.raw`"policy/rubrics/reviewer-lean-diff.md","policy/rubrics/reviewer-new-comments.md","policy/rubrics/oracle-plan-sharpen.md","policy/rubrics/oracle-decide-premortem.md"]),` +
    String.raw`required=["bin/owlgate.mjs","bin/owlgate.bundle.mjs","policy/default.yaml","policy/l2-rules.yaml"];`,
  String.raw`const rm=(p,rec)=>{try{fs.rmSync(p,rec?{recursive:true,force:true}:{force:true})}catch{}},hasMarkerLine=(t,m,ci)=>t.split(/\r?\n/).some(l=>(ci?l.trim().toLowerCase():l.trim())===(ci?m.toLowerCase():m));`,
  String.raw`const assertNotSymlink=(target,kind,msg)=>{try{const st=fs.lstatSync(target);if(st.isSymbolicLink()||(kind==="dir"?!st.isDirectory():!st.isFile()))throw new Error(msg)}catch(e){if(!e||e.code!=="ENOENT")throw e}};`,
  String.raw`const swapped=[];let committed=false,restoreFailed=false,lockAcquired=false,shimTmp=null,shimBakPath=null,shimPreserved=false;`,
  String.raw`const cleanup=k=>{if(shimTmp)rm(shimTmp,false);if(!k){rm(backup,true);if(shimBakPath)rm(shimBakPath,false)}rm(staging,true);if(lockAcquired){lockAcquired=false;rm(lockFile,false)}};`,
  String.raw`const swapIn=(src,dst,bak,isShim)=>{let hadPrev=false;if(fs.existsSync(dst)){if(!isShim)fs.mkdirSync(path.dirname(bak),{recursive:true});` +
    String.raw`fs.renameSync(dst,bak);hadPrev=true;if(isShim)shimBakPath=bak}try{fs.renameSync(src,dst);if(isShim)shimTmp=null;` +
    String.raw`swapped.push({dst,bak,hadPrev})}catch(err){if(hadPrev){try{fs.renameSync(bak,dst);if(isShim)shimBakPath=null}catch{restoreFailed=true}}throw err}};`,
  String.raw`try{`,
  String.raw`const parsed=JSON.parse(fs.readFileSync(payloadFile,"utf8"));if(!parsed||typeof parsed!=="object"||!parsed.files||typeof parsed.files!=="object")throw new Error("Invalid bundle payload");`,
  String.raw`for(const req of required)if(typeof parsed.files[req]!=="string")throw new Error("Missing "+req);`,
  String.raw`const entries=Object.entries(parsed.files);for(const[rel,content]of entries)if(!allowed.has(rel)||typeof content!=="string")throw new Error("Unexpected file "+rel);`,
  String.raw`assertNotSymlink(installRoot,"dir","Install root is not a directory");fs.mkdirSync(installRoot,{recursive:true});`,
  String.raw`if(fs.existsSync(lockFile)){let stale=false;try{const rawPid=fs.readFileSync(lockFile,"utf8").trim(),lp=Number.parseInt(rawPid,10);` +
    String.raw`if(!rawPid||!Number.isFinite(lp)||lp<=0)stale=true;else{try{process.kill(lp,0)}catch(ke){if(ke&&ke.code==="ESRCH")stale=true}}` +
    String.raw`if(!stale){const lst=fs.lstatSync(lockFile);if(lst&&typeof lst.mtimeMs==="number"&&Date.now()-lst.mtimeMs>600000)stale=true}}` +
    String.raw`catch{stale=true}if(stale)rm(lockFile,false);else throw new Error("Another OwlGate install is already in progress")}`,
  String.raw`try{fs.writeFileSync(lockFile,String(process.pid),{encoding:"utf8",flag:"wx"});lockAcquired=true}catch(le){if(!le||le.code!=="EEXIST")rm(lockFile,false);throw le}`,
  String.raw`for(const sub of new Set(entries.map(([rel])=>rel.split("/")[0])))assertNotSymlink(path.join(installRoot,sub),"dir","Target path is not a directory: "+sub);`,
  String.raw`for(const[rel]of entries)assertNotSymlink(path.join(installRoot,...rel.split("/")),"file","Target file is not a regular file: "+rel);`,
  String.raw`fs.mkdirSync(staging,{recursive:true});for(const[rel,content]of entries){const stg=path.join(staging,...rel.split("/"));fs.mkdirSync(path.dirname(stg),{recursive:true});fs.writeFileSync(stg,content,"utf8")}`,
  String.raw`if(!isWin)fs.chmodSync(path.join(staging,"bin","owlgate.mjs"),0o755);`,
  String.raw`fs.mkdirSync(backup,{recursive:true});for(const[rel]of entries){const parts=rel.split("/"),dst=path.join(installRoot,...parts);fs.mkdirSync(path.dirname(dst),{recursive:true});swapIn(path.join(staging,...parts),dst,path.join(backup,...parts),false)}`,
  String.raw`const bundle=path.join(installRoot,"bin","owlgate.bundle.mjs"),shimDir=isWin?installRoot:path.join(os.homedir(),".local","bin"),shim=path.join(shimDir,isWin?"owlgate.cmd":"owlgate"),marker=isWin?"rem owlgate-plugin-shim":"# owlgate-plugin-shim";`,
  String.raw`if(!isWin)fs.mkdirSync(shimDir,{recursive:true});`,
  String.raw`let exists=false,managed=true;try{const st=fs.lstatSync(shim);exists=true;managed=!st.isSymbolicLink()&&st.isFile()&&hasMarkerLine(fs.readFileSync(shim,"utf8"),marker,isWin)}catch(e){if(!e||e.code!=="ENOENT"){exists=true;managed=false}}`,
  String.raw`if(exists&&!managed)shimPreserved=true;else{const q=s=>"'"+s.replace(/'/g,"'\\''")+"'",` +
    String.raw`desired=isWin?"@echo off\r\n"+marker+"\r\nsetlocal\r\nset \"NODE_USE_ENV_PROXY=1\"\r\n\""+nodeBin+"\" \""+bundle+"\" %*\r\n":` +
    String.raw`"#!/bin/sh\n"+marker+"\nNODE_USE_ENV_PROXY=1 exec "+q(nodeBin)+" "+q(bundle)+" \"$@\"\n";` +
    String.raw`shimTmp=path.join(shimDir,".owlgate-shim-"+suffix);if(!isWin){fs.writeFileSync(shimTmp,desired,{encoding:"utf8",mode:0o755});` +
    String.raw`fs.chmodSync(shimTmp,0o755)}else fs.writeFileSync(shimTmp,desired,"utf8");swapIn(shimTmp,shim,path.join(shimDir,".owlgate-shim-bak-"+suffix),true)}`,
  String.raw`committed=true;}catch(err){if(!committed)for(let i=swapped.length-1;i>=0;i-=1){const s=swapped[i];` +
    String.raw`if(s.hadPrev){try{fs.renameSync(s.bak,s.dst)}catch{try{fs.rmSync(s.dst,{force:true});fs.renameSync(s.bak,s.dst)}catch{restoreFailed=true}}}else rm(s.dst,false)}` +
    String.raw`cleanup(restoreFailed);const msg=(err&&err.message?err.message:String(err))+(restoreFailed?" (backup retained at "+backup+")":"");` +
    String.raw`process.stdout.write("\n@@OG"+"-INSTALL-ERR "+msg.replace(/[\r\n]+/g," ")+"\n");process.exit(1)}`,
  String.raw`cleanup(false);process.stdout.write("\n@@OG"+"-INSTALL-OK"+(shimPreserved?" SHIM-PRESERVED":"")+"\n");process.exit(0);`,
].join("\n");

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

export function packBundledCliPayload(pluginRoot = resolvePluginRoot()): { readonly ok: true; readonly payload: BundledCliPayload } | { readonly ok: false; readonly error: string } {
  const [files, fileNames] = [{} as Record<string, string>, [] as string[]];
  for (const [list, req] of [[BUNDLED_CLI_REQUIRED_FILES, true], [BUNDLED_CLI_OPTIONAL_FILES, false]] as const) {
    for (const rel of list) {
      const abs = join(pluginRoot, ...rel.split("/"));
      if (!existsSync(abs)) { if (req) return { ok: false, error: `Bundled CLI file not found in plugin: ${rel}` }; continue; }
      files[rel] = readFileSync(abs, "utf8"); fileNames.push(rel);
    }
  }
  const gz = gzipSync(Buffer.from(JSON.stringify({ installer: REMOTE_BUNDLED_INSTALLER_JS, files }), "utf8"), { level: 9 });
  return { ok: true, payload: { version: PLUGIN_VERSION, sha256: createHash("sha256").update(gz).digest("hex"), base64: gz.toString("base64"), fileNames } };
}

export function buildCliInstallCommand(isWindows: boolean, expectedSha256: string): string {
  const sha = expectedSha256.trim().toLowerCase();
  if (!SHA256_HEX_RE.test(sha)) throw new Error(`Invalid payload SHA-256 digest: ${expectedSha256}`);
  if (isWindows) {
    return [
      `try { $ErrorActionPreference = "Stop";`,
      `$nodeCmd = Get-Command node -ErrorAction Stop; $nodeBin = $nodeCmd.Source;`,
      `$nodeMaj = [int](& $nodeBin -p "process.versions.node.split('.')[0]");`,
      `if ($nodeMaj -lt 24) { throw "Node >= 24 required (found $nodeMaj)" };`,
      `$r = "$env:LOCALAPPDATA\\owlgate"; $boot = "$r\\.boot-$PID-$(Get-Random)";`,
      `New-Item -ItemType Directory -Force -Path $boot | Out-Null;`,
      `try { $code = '${REMOTE_BOOTSTRAP_LINES.join(" ")}';`,
      `Set-Content -LiteralPath "$boot\\boot.cjs" -Value $code -Encoding Ascii;`,
      `& $nodeBin "$boot\\boot.cjs" "${sha}";`,
      `if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }`,
      `} finally { Remove-Item -Recurse -Force -ErrorAction SilentlyContinue $boot }`,
      `} catch { Write-Output ("@@OG" + "-INSTALL-ERR " + $_.Exception.Message) }`,
    ].join(" ");
  }
  return [
    `N=""; for c in "$(command -v node 2>/dev/null)" $(find "$HOME/.local/orca-server" -maxdepth 4 -name node -type f 2>/dev/null); do [ -x "$c" ] && "$c" -e 'process.exit(parseInt(process.versions.node)<24?1:0)' </dev/null 2>/dev/null && { N="$c"; break; }; done`,
    `if [ -z "$N" ]; then printf '\\n%s%s Node >= 24 required\\n' '@@OG' '-INSTALL-ERR'; else`,
    `stty -echo -icanon 2>/dev/null || true`, `"$N" -e '${REMOTE_BOOTSTRAP_LINES.join("\n")}' "${sha}"`, `fi`,
  ].join("\n");
}

export async function installCliOnPairedEnv(
  envName: string, opts: { readonly orcaBin?: string; readonly timeoutMs?: number; readonly pluginRoot?: string; readonly chunkSize?: number; readonly locale?: SupportedLocale } = {},
): Promise<{ readonly ok: boolean; readonly message: string }> {
  const o = { locale: opts.locale ?? DEFAULT_LOCALE };
  const packed = packBundledCliPayload(opts.pluginRoot);
  if (!packed.ok) return { ok: false, message: packed.error };
  const [{ payload }, deadline, startEpoch, abortMsg] = [packed, Date.now() + (opts.timeoutMs ?? 90_000), syncTerminalEpoch, `Plugin unloaded; cancelled CLI installation on ${envName}.`];
  if (syncTransportDeactivated) return { ok: false, message: abortMsg };
  return enqueueEnvCommand(envName, async () => {
    const assertActive = () => { if (isSyncAborted(startEpoch)) throw new Error(abortMsg); };
    if (isSyncAborted(startEpoch)) return { ok: false, message: abortMsg };
    closeSyncTerminalForEnv(envName);
    const [orcaBin, wt] = [opts.orcaBin ?? resolveOrcaCliBin(), await resolvePairedEnvWorktreeAsync(opts.orcaBin ?? resolveOrcaCliBin(), envName)];
    const chunkSize = resolveInstallChunkSize(orcaBin, opts.chunkSize);
    if (isSyncAborted(startEpoch)) return { ok: false, message: abortMsg };
    if (!wt) return { ok: false, message: m.worker_remote_cli_no_workspace({ envName }, o) };

    let handle = "";
    try {
      const createBudget = deadline - Date.now();
      if (createBudget <= 0) return { ok: false, message: m.worker_remote_cli_install_timeout({ envName }, o) };
      handle = await createTrackedSubprocessTerminal({ orcaBin, envName, wt, title: "[owlgate · install]", command: buildCliInstallCommand(wt.isWindows, payload.sha256), timeoutMs: Math.min(12_000, createBudget), runJson: runOrcaJsonAsync });
    } catch (err) { envWorktreeCache.delete(envName); return { ok: false, message: m.worker_remote_cli_open_term_failed({ envName, detail: extractExecErrorDetail(err) }, o) }; }
    if (!handle) { envWorktreeCache.delete(envName); return { ok: false, message: m.worker_remote_cli_no_handle({ envName }, o) }; }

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
      const { done: ready } = await pollFor((t) => t === INSTALL_READY_MARKER || INSTALL_ERR_RE.test(t), Math.min(deadline, Date.now() + 20_000));
      const earlyErr = accumulated.map(cleanTerminalLine).find((l) => INSTALL_ERR_RE.test(l.trim()));
      if (earlyErr) return { ok: false, message: m.worker_remote_cli_install_failed({ envName, detail: earlyErr.trim() }, o) };
      if (!ready) return { ok: false, message: m.worker_remote_cli_installer_timeout({ envName }, o) };

      const framedPayload = `${PAYLOAD_BEGIN_MARKER}${payload.base64}${PAYLOAD_END_MARKER}`;
      const totalChunks = Math.ceil(framedPayload.length / chunkSize);
      for (let i = 0, chunkIdx = 1; i < framedPayload.length; i += chunkSize, chunkIdx += 1) {
        assertActive();
        const [remainingMs, timeoutErr] = [deadline - Date.now(), m.worker_remote_cli_transfer_timeout({ envName, chunk: String(chunkIdx), total: String(totalChunks) }, o)];
        if (remainingMs <= 0) return { ok: false, message: timeoutErr };
        let sent: Record<string, unknown>;
        try { sent = await runOrcaJsonAsync(orcaBin, subTermArgs("send", envName, handle, "--text", framedPayload.slice(i, i + chunkSize)), Math.min(25_000, remainingMs)); }
        catch (err) {
          if (isExecTimeoutError(err) || Date.now() >= deadline) return { ok: false, message: timeoutErr };
          return { ok: false, message: m.worker_remote_cli_transfer_failed({ envName, chunk: String(chunkIdx), total: String(totalChunks), detail: extractExecErrorDetail(err) }, o) };
        }
        if (sent?.["ok"] === false) return { ok: false, message: m.worker_remote_cli_transfer_failed({ envName, chunk: String(chunkIdx), total: String(totalChunks), detail: extractExecErrorDetail(sent["error"] ?? "terminal send failed") }, o) };
        if (Date.now() >= deadline) return { ok: false, message: m.worker_remote_cli_install_timeout({ envName }, o) };
      }

      await pollFor((t) => INSTALL_OK_RE.test(t) || INSTALL_ERR_RE.test(t), deadline);
      const okLine = accumulated.map((l) => cleanTerminalLine(l).trim()).find((l) => INSTALL_OK_RE.test(l));
      if (okLine) {
        closeSyncTerminalForEnv(envName);
        return { ok: true, message: okLine.includes("SHIM-PRESERVED") ? m.worker_remote_cli_synced_preserved({ envName, version: payload.version }, o) : m.worker_remote_cli_synced({ envName, version: payload.version }, o) };
      }
      const errLine = accumulated.map(cleanTerminalLine).find((l) => INSTALL_ERR_RE.test(l.trim()));
      return { ok: false, message: errLine ? m.worker_remote_cli_install_failed({ envName, detail: errLine.trim() }, o) : m.worker_remote_cli_install_timeout({ envName }, o) };
    } catch (err) { return { ok: false, message: extractExecErrorDetail(err) }; }
    finally { if (inFlightSyncTerminals.delete(handle)) await trackClose(runOrcaJsonAsync(orcaBin, subTermArgs("close", envName, handle), 6_000)); }
  });
}

const buildRemoteAgentResumeCommand = (agent: string, sessionId: string): string | null => {
  const [cleanId, a] = [sessionId.trim(), agent.trim().toLowerCase()];
  if (!SAFE_RESUME_SESSION_ID_RE.test(cleanId)) return null;
  if (a === "claude") return `claude --resume ${cleanId}`;
  if (a === "codex") return `codex resume ${cleanId}`;
  if (a === "antigravity" || a === "agy") return `agy --resume ${cleanId}`;
  if (a === "opencode") return `opencode --session ${cleanId}`;
  if (a === "pi") return `pi --session ${cleanId}`;
  return null;
};

function normJumpPath(p: string | null | undefined): string {
  if (typeof p !== "string") return "";
  let s = p.trim().replace(/\\/g, "/");
  if (!s) return "";
  if (/^\/+$/.test(s)) return "/";
  if (/^[A-Za-z]:\/+$/.test(s)) return `${s[0]!.toLowerCase()}:/`;
  s = s.replace(/\/+$/, "");
  return /^[A-Za-z]:(\/|$)/.test(s) ? s.toLowerCase() : s;
}

export async function jumpPairedEnvViaCli(
  envName: string,
  req: { readonly sessionId?: string | null; readonly terminalHandle?: string | null; readonly worktreePath: string; readonly agent?: string | null; readonly running?: boolean; readonly allowResume?: boolean },
  opts: { readonly orcaBin?: string; readonly runJson?: RunOrcaJsonFn; readonly locale?: SupportedLocale } = {},
): Promise<{ readonly ok: boolean; readonly mode: "focused" | "resumed" | "workspace_focused" | "workspace_fallback" | "error"; readonly message?: string }> {
  const o = { locale: opts.locale ?? DEFAULT_LOCALE };
  const [orcaBin, runJson, wtPath] = [opts.orcaBin ?? resolveOrcaCliBin(), opts.runJson ?? runOrcaJsonAsync, req.worktreePath.trim()];
  const [targetNorm, targetAgent, targetSession, isOpenOnly] = [normJumpPath(wtPath), (req.agent ?? "").trim().toLowerCase(), (req.sessionId ?? "").trim(), req.allowResume === false || req.running === true];
  const isExplicitResume = req.running === false && req.allowResume === true;
  const resumeCmd = !isOpenOnly && wtPath && targetAgent && targetSession ? buildRemoteAgentResumeCommand(targetAgent, targetSession) : null;
  const trySwitchTerminal = async (handle: string): Promise<boolean> => {
    try { const res = await runJson(orcaBin, subTermArgs("switch", envName, handle), 8_000); return res?.["ok"] === true && (res["result"] as { readonly focus?: { readonly navigated?: boolean } } | undefined)?.focus?.navigated !== false; }
    catch { return false; }
  };
  const directHandle = req.terminalHandle?.trim() || "";
  if (!(isExplicitResume && resumeCmd)) {
    if (directHandle && (await trySwitchTerminal(directHandle))) return { ok: true, mode: "focused" };

    const liveTerms: { readonly handle: string; readonly sessionId: string }[] = [];
    if (wtPath) {
      try {
        const listRes = await runJson(orcaBin, ["terminal", "list", "--environment", envName, "--worktree", `path:${wtPath}`], 8_000);
        const rawList = (listRes?.["result"] as { readonly terminals?: ReadonlyArray<Record<string, unknown>> } | undefined)?.terminals;
        for (const item of Array.isArray(rawList) ? rawList : []) {
          if (!item || typeof item !== "object") continue;
          const [handle, title] = [trimOpt(item["handle"]) ?? "", trimOpt(item["title"]) ?? ""];
          if (!handle || /^\[owlgate\b/i.test(title)) continue;
          const itemPath = typeof item["worktreePath"] === "string" ? normJumpPath(item["worktreePath"]) : "";
          if (targetNorm && itemPath && itemPath !== targetNorm) continue;
          liveTerms.push({ handle, sessionId: trimOpt(item["sessionId"]) ?? trimOpt(item["agentSessionId"]) ?? trimOpt(item["externalSessionId"]) ?? "" });
        }
      } catch {}
    }
    if (targetSession && liveTerms.length > 0) {
      const bySession = liveTerms.filter((t) => t.sessionId === targetSession);
      if (bySession.length === 1 && (await trySwitchTerminal(bySession[0]!.handle))) return { ok: true, mode: "focused" };
    }
  }

  let resumeError: string | null = null;
  if (resumeCmd) {
    try {
      const created = await runJson(orcaBin, ["terminal", "create", "--environment", envName, "--worktree", `path:${wtPath}`, "--title", `OwlGate · ${targetAgent}`, "--command", resumeCmd, "--focus"], 12_000);
      if (created?.["ok"] === true) {
        const r = created["result"] as { readonly terminal?: { readonly handle?: string }; readonly handle?: string; readonly focus?: { readonly navigated?: boolean } } | undefined;
        const createdHandle = (r?.terminal?.handle ?? r?.handle ?? "").trim();
        if (createdHandle && r?.focus?.navigated !== true) await trySwitchTerminal(createdHandle);
        return { ok: true, mode: "resumed" };
      }
      resumeError = extractExecErrorDetail(created?.["error"] ?? "terminal create failed");
    } catch (err) { resumeError = extractExecErrorDetail(err); }
  }
  if (wtPath) {
    try {
      const act = await runJson(orcaBin, ["worktree", "activate", "--environment", envName, "--worktree", `path:${wtPath}`], 8_000);
      const hw = (act?.["result"] as { readonly hostWindow?: string } | undefined)?.hostWindow;
      if (act?.["ok"] === true && hw && hw !== "none") {
        return {
          ok: true,
          mode: "workspace_focused",
          message: isOpenOnly
            ? m.worker_remote_jump_running_focused({ envName }, o)
            : resumeError
              ? m.worker_remote_jump_focused_resume_err({ envName, detail: resumeError }, o)
              : m.worker_remote_jump_focused({ envName }, o),
        };
      }
    } catch {}
  }
  return {
    ok: false, mode: "workspace_fallback",
    message: resumeError
      ? m.worker_remote_jump_fallback_err({ envName, detail: resumeError }, o)
      : m.worker_remote_jump_fallback({ envName }, o),
  };
}
