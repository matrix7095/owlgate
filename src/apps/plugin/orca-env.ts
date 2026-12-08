import { execFile, spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { parseWorktreeAgents, resolveOrcaCliBin } from "../../adapters/orca-cli/index.js";
import { validateCliOutput, type CliOutput } from "../../contracts/index.js";
import { inferModelFamily, isSupportedGateAgent } from "../../kernel/model-family.js";
import type { OrcaWorktreeAgent } from "../../ports/orca.js";
import { PAIRED_ENV_PREFIX } from "./host-key.js";
import { extractRepoIdFromWorktreeId } from "./worktree-path.js";

export const DEFAULT_RELEASE_TAG = "v1.9.1";
export const PLUGIN_VERSION = DEFAULT_RELEASE_TAG.replace(/^v/, "");

const RELEASE_TAG_RE = /^v\d+\.\d+\.\d+(?:-[0-9A-Za-z]+(?:\.[0-9A-Za-z]+)*)?$/;
const VERSION_RE = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z]+(?:\.[0-9A-Za-z]+)*))?$/;
const ANSI_ESCAPE_RE = /\x1B(?:\[[0-9;?]*[ -/]*[@-~]|\][^\x07\x1B]*(?:\x07|\x1B\\))/g;
const GATE_EFFORTS = new Set(["low", "medium", "high", "xhigh"]);
const FALLBACK_GATE_AGENTS = ["claude", "codex"] as const;
const CLI_HOSTS_CACHE_TTL_MS = 2 * 60_000;
const HOST_API_WORKSPACES_TTL_MS = 60_000;
const HOST_API_SCROLLBACK_ROTATE_LINES = 1_800;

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

export const DNS_RESULT_ORDER_FLAG = "--dns-result-order=ipv4first";
export const HAPPY_EYEBALLS_TIMEOUT_FLAG = "--network-family-autoselection-attempt-timeout=2000";

export function withHappyEyeballsEnv(baseEnv: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const existing = baseEnv["NODE_OPTIONS"]?.trim() ?? "";
  if (/(?:^|\s)--network-family-autoselection-attempt-timeout(?:=|\s|$)/.test(existing)) {
    return baseEnv;
  }
  return {
    ...baseEnv,
    NODE_OPTIONS: existing ? `${existing} ${HAPPY_EYEBALLS_TIMEOUT_FLAG}` : HAPPY_EYEBALLS_TIMEOUT_FLAG,
  };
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

function isValidReleaseTag(tag: string): boolean {
  return RELEASE_TAG_RE.test(tag.trim());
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
  if (!pa && !pb) return 0;
  if (!pa) return 1;
  if (!pb) return -1;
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
    } else if (na !== null) {
      return -1;
    } else if (nb !== null) {
      return 1;
    } else {
      const cmp = xa.localeCompare(xb);
      if (cmp !== 0) return cmp;
    }
  }
  return 0;
}

function resolvePluginRoot(): string {
  const current = fileURLToPath(import.meta.url);
  return current.endsWith(".ts")
    ? resolve(dirname(current), "..", "..", "..")
    : resolve(dirname(current), "..");
}

function resolveBundledCliEntry(pluginRoot = resolvePluginRoot()): string | null {
  const entry = join(pluginRoot, "bin", "owlgate.mjs");
  if (
    existsSync(entry) &&
    (existsSync(join(pluginRoot, "dist", "owlgate.mjs")) ||
      existsSync(join(pluginRoot, "bin", "owlgate.bundle.mjs")))
  ) {
    return entry;
  }
  return null;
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
  if (existsSync(shimPath)) return shimPath;
  return resolveBundledCliEntry(pluginRoot);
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

export async function fetchLatestReleaseTag(
  fetcher: typeof fetch = fetch,
): Promise<{ readonly ok: boolean; readonly tag?: string; readonly error?: string }> {
  const headers = { Accept: "application/vnd.github+json", "User-Agent": "owlgate" };
  try {
    const validTags: string[] = [];
    let nextUrl: string | null =
      "https://api.github.com/repos/matrix7095/owlgate/git/matching-refs/tags/v";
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
        const name = extractGitHubTagName(row);
        if (isValidReleaseTag(name)) validTags.push(name);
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

function clipboardCommands(
  platform: NodeJS.Platform = process.platform,
): ReadonlyArray<readonly [string, readonly string[]]> {
  if (platform === "win32") {
    return [
      [
        "powershell.exe",
        [
          "-NoProfile",
          "-NonInteractive",
          "-Command",
          "[Console]::InputEncoding=[Text.Encoding]::UTF8; Set-Clipboard -Value ([Console]::In.ReadToEnd())",
        ],
      ],
    ];
  }
  if (platform === "darwin") return [["pbcopy", []]];
  return [
    ["wl-copy", []],
    ["xclip", ["-selection", "clipboard"]],
    ["xsel", ["--clipboard", "--input"]],
  ];
}

export async function copyToSystemClipboard(
  text: string,
  platform: NodeJS.Platform = process.platform,
): Promise<boolean> {
  for (const [cmd, args] of clipboardCommands(platform)) {
    const ok = await new Promise<boolean>((resolvePromise) => {
      const child = spawn(cmd, [...args], { stdio: ["pipe", "ignore", "ignore"], windowsHide: true });
      const timer = setTimeout(() => {
        child.kill();
        resolvePromise(false);
      }, 5_000);
      child.on("error", () => {
        clearTimeout(timer);
        resolvePromise(false);
      });
      child.on("close", (code) => {
        clearTimeout(timer);
        resolvePromise(code === 0);
      });
      child.stdin.on("error", () => {});
      child.stdin.end(text, "utf8");
    });
    if (ok) return true;
  }
  return false;
}

const UNIX_SHIM_MARKER = "# owlgate-plugin-shim";
const WIN_SHIM_MARKER = "rem owlgate-plugin-shim";
const SHA256_HEX_RE = /^[0-9a-f]{64}$/;
const LEGACY_WIN_LOCAL_SHIM_CMD_RE = /^"([A-Za-z]:[\\/][^"%*?]+)"\s+"([A-Za-z]:[\\/][^"%*?]+[\\/]bin[\\/]owlgate\.mjs)"\s+%\*$/i;
const LEGACY_WIN_REMOTE_SHIM_CMD_RE = /^node\s+"([^"]+)"\s+%\*$/i;
const ORCA_PLUGINS_DIR_RE =
  /[\\/](?:appdata[\\/](?:roaming|local)|\.config|library[\\/]application support)[\\/]orca[\\/]plugins[\\/][^\\/]*owlgate[^\\/]*[\\/]bin[\\/]owlgate\.mjs$/i;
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

function hasExactShimMarkerLine(content: string, marker: string, caseInsensitive = false): boolean {
  const expected = caseInsensitive ? marker.toLowerCase() : marker;
  return content
    .split(/\r?\n/)
    .some((line) => (caseInsensitive ? line.trim().toLowerCase() : line.trim()) === expected);
}

function normalizeWinPath(p: string): string {
  return p.replace(/[\\/]+/g, "\\").replace(/\\$/, "").toLowerCase();
}

function isLegacyManagedWindowsShim(
  content: string,
  opts: { readonly expectedLocalEntry?: string; readonly expectedRemoteEntry?: string } = {},
): boolean {
  const lines = content
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  if (
    lines.length === 4 &&
    lines[0]!.toLowerCase() === "@echo off" &&
    lines[1]!.toLowerCase() === "setlocal" &&
    lines[2] === 'set "ELECTRON_RUN_AS_NODE=1"'
  ) {
    const m = LEGACY_WIN_LOCAL_SHIM_CMD_RE.exec(lines[3]!);
    if (m?.[2]) {
      const target = m[2];
      if (
        ORCA_PLUGINS_DIR_RE.test(target) ||
        (opts.expectedLocalEntry && normalizeWinPath(target) === normalizeWinPath(opts.expectedLocalEntry))
      ) {
        return true;
      }
    }
  }
  if (lines.length === 2 && lines[0]!.toLowerCase() === "@echo off" && opts.expectedRemoteEntry) {
    const m = LEGACY_WIN_REMOTE_SHIM_CMD_RE.exec(lines[1]!);
    if (
      m?.[1] &&
      !m[1].includes("%") &&
      normalizeWinPath(m[1]) === normalizeWinPath(opts.expectedRemoteEntry)
    ) {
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
    if (st.isSymbolicLink() || !st.isFile()) {
      return { exists: true, managed: false };
    }
    const content = readFileSync(shimPath, "utf8");
    const managed =
      platform === "win32"
        ? hasExactShimMarkerLine(content, WIN_SHIM_MARKER, true) || isLegacyManagedWindowsShim(content, winOpts)
        : hasExactShimMarkerLine(content, UNIX_SHIM_MARKER, false);
    return { exists: true, managed, content };
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === "ENOENT") {
      return { exists: false, managed: true };
    }
    return { exists: true, managed: false };
  }
}

export function ensureLocalCliAutoInstalled(
  pluginRoot = resolvePluginRoot(),
  homeDir = homedir(),
  platform: NodeJS.Platform = process.platform,
  nodeExec = process.execPath,
): {
  readonly installedPath: string | null;
  readonly created: boolean;
  readonly preserved?: boolean;
  readonly error?: string;
} {
  const entry = resolveBundledCliEntry(pluginRoot);
  if (!entry) return { installedPath: null, created: false, error: "未找到插件内置的 CLI 入口文件。" };

  try {
    if (platform === "win32") {
      const binDir = join(process.env["LOCALAPPDATA"] ?? join(homeDir, "AppData", "Local"), "owlgate");
      mkdirSync(binDir, { recursive: true });
      const shimPath = join(binDir, "owlgate.cmd");
      const existing = inspectExistingShim(shimPath, "win32", {
        expectedLocalEntry: entry,
        expectedRemoteEntry: join(binDir, "bin", "owlgate.mjs"),
      });
      if (existing.exists && !existing.managed) {
        return { installedPath: shimPath, created: false, preserved: true };
      }
      const desired = `@echo off\r\n${WIN_SHIM_MARKER}\r\nsetlocal\r\nset "ELECTRON_RUN_AS_NODE=1"\r\n"${nodeExec}" "${entry}" %*\r\n`;
      if (existing.exists && existing.content === desired) {
        return { installedPath: shimPath, created: false };
      }
      writeFileSync(shimPath, desired, "utf8");
      return { installedPath: shimPath, created: true };
    }

    const binDir = join(homeDir, ".local", "bin");
    mkdirSync(binDir, { recursive: true });
    const shimPath = join(binDir, "owlgate");
    const existing = inspectExistingShim(shimPath, "unix");
    if (existing.exists && !existing.managed) {
      return { installedPath: shimPath, created: false, preserved: true };
    }
    const q = (s: string) => `'${s.replace(/'/g, "'\\''")}'`;
    const desired = `#!/bin/sh\n${UNIX_SHIM_MARKER}\nELECTRON_RUN_AS_NODE=1 exec ${q(nodeExec)} ${q(entry)} "$@"\n`;
    if (existing.exists && existing.content === desired) {
      return { installedPath: shimPath, created: false };
    }
    writeFileSync(shimPath, desired, { encoding: "utf8", mode: 0o755 });
    chmodSync(shimPath, 0o755);
    return { installedPath: shimPath, created: true };
  } catch (err) {
    return { installedPath: null, created: false, error: err instanceof Error ? err.message : String(err) };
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
          if (!useHelper) {
            cleanEnv["ELECTRON_RUN_AS_NODE"] = "1";
          }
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
        if (script.startsWith("#!") && unsetMatch && /\bNODE_OPTIONS\b/.test(unsetMatch[1]!)) {
          const execMatch = /^\s*exec\s+'([^']+)'\s+'([^']+)'\s+"\$@"\s*$/m.exec(script);
          if (execMatch?.[1] && execMatch[2] && existsSync(execMatch[1]) && existsSync(execMatch[2])) {
            const cleanEnv: NodeJS.ProcessEnv = { ...baseEnv };
            for (const token of unsetMatch[1]!.trim().split(/\s+/)) {
              if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(token)) delete cleanEnv[token];
            }
            const userDataMatch = /^\s*export\s+ORCA_USER_DATA_PATH='([^']+)'\s*$/m.exec(script);
            if (userDataMatch?.[1] && !cleanEnv["ORCA_USER_DATA_PATH"]) {
              cleanEnv["ORCA_USER_DATA_PATH"] = userDataMatch[1];
            }
            return {
              file: execMatch[1],
              args: [HAPPY_EYEBALLS_TIMEOUT_FLAG, execMatch[2], ...args],
              env: cleanEnv,
            };
          }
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
    const child = execFile(spec.file, [...spec.args], { maxBuffer: 16 * 1024 * 1024, env: spec.env, ...opts }, (err, stdout, stderr) => {
      if (err) {
        const enriched = err as Error & { stdout?: string; stderr?: string };
        if (enriched.stdout === undefined && stdout) enriched.stdout = String(stdout);
        if (enriched.stderr === undefined && stderr) enriched.stderr = String(stderr);
        reject(enriched);
      } else {
        resolvePromise({ stdout: String(stdout), stderr: String(stderr) });
      }
    });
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
  const first = s(e.stderr)
    .split(/\r?\n/)
    .find((l) => l.trim().length > 0);
  if (first) return sanitizeExecMessage(first);
  if (isExecTimeoutError(e)) {
    const tag = e.signal ?? (typeof e.code === "string" ? e.code : "timeout");
    return `命令执行超时 (${tag})`;
  }
  return sanitizeExecMessage(typeof e.message === "string" ? e.message : "") || String(err);
}

async function runOrcaJsonAsync(
  orcaBin: string,
  args: readonly string[],
  timeoutMs: number,
): Promise<Record<string, unknown>> {
  const { stdout } = await execFileAsync(orcaBin, [...args, "--json"], {
    encoding: "utf8",
    timeout: timeoutMs,
  });
  return JSON.parse(stdout) as Record<string, unknown>;
}

function orcaEnvironmentsFile(
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  home = homedir(),
): string {
  const customUserData = env["ORCA_USER_DATA_PATH"]?.trim();
  if (customUserData) return join(customUserData, "orca-environments.json");
  if (platform === "win32") {
    return join(env["APPDATA"] ?? join(home, "AppData", "Roaming"), "orca", "orca-environments.json");
  }
  if (platform === "darwin") {
    return join(home, "Library", "Application Support", "orca", "orca-environments.json");
  }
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

interface OrcaEnvironmentRecord {
  readonly id?: string;
  readonly name?: string;
  readonly runtimeId?: string;
}

export function readOrcaEnvironmentsFile(
  filePath = orcaEnvironmentsFile(),
): readonly OrcaEnvironmentRecord[] {
  try {
    if (!existsSync(filePath)) return [];
    const parsed = JSON.parse(readFileSync(filePath, "utf8")) as {
      readonly environments?: ReadonlyArray<{
        readonly id?: unknown;
        readonly name?: unknown;
        readonly runtimeId?: unknown;
      }>;
    };
    if (!Array.isArray(parsed?.environments)) return [];
    const out: OrcaEnvironmentRecord[] = [];
    for (const row of parsed.environments) {
      if (!row || typeof row !== "object") continue;
      const name = typeof row.name === "string" ? row.name.trim() : "";
      if (!name) continue;
      const id = typeof row.id === "string" && row.id.trim() ? row.id.trim() : undefined;
      const runtimeId = typeof row.runtimeId === "string" && row.runtimeId.trim() ? row.runtimeId.trim() : undefined;
      out.push({
        name,
        ...(id ? { id } : {}),
        ...(runtimeId ? { runtimeId } : {}),
      });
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
  readonly kind?: "git" | "folder";
  readonly hostId?: string | null;
  readonly path?: string;
  readonly hidden?: boolean;
}
let cacheEpoch = 0;
let hostApiWorkspaceCacheEpoch = 0;
let cliHostsCache: { readonly atMs: number; readonly stamp: string | null; readonly epoch: number; readonly result: CliHostsRes } | null = null;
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
const hostApiWorkspaceCache = new WeakMap<
  HostApiBridge,
  { readonly epoch: number; readonly atMs: number; readonly workspaces: readonly HostApiWorkspaceRow[] }
>();
const hostApiNoPairedWorkspaces = new WeakMap<
  HostApiBridge,
  { readonly epoch: number; readonly hostIdsSummary: string; logged: boolean }
>();
const hostApiNoPairedProjects = new WeakMap<HostApiBridge, { readonly epoch: number }>();
const hostApiProjectCache = new WeakMap<
  HostApiBridge,
  { readonly epoch: number; readonly atMs: number; readonly projects: readonly HostApiProjectRow[] }
>();
const hostApiSendTextUnsupported = new WeakSet<HostApiBridge>();
const envSyncTerminals = new Map<string, SyncTerminalHandle>();
const hostApiSyncTerminals = new Map<string, HostApiSyncTerminalHandle>();
const inFlightSyncTerminals = new Map<string, { readonly envName: string; readonly handle: string; readonly orcaBin: string; readonly runJson: RunOrcaJsonFn }>();
const inFlightHostApiTerminals = new Map<string, { readonly terminalId: string; readonly hostApi: HostApiBridge }>();
const inFlightCreatePromises = new Set<Promise<void>>();
const inFlightClosePromises = new Set<Promise<void>>();
const envCommandChains = new Map<string, Promise<unknown>>();
let syncTerminalEpoch = 0;
let syncTransportDeactivated = false;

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
    const createWaitBudget = opts.deactivate ? Math.min(Math.max(50, Math.floor(closeTimeoutMs / 2)), remaining()) : remaining();
    await withCallTimeout(Promise.all([...inFlightCreatePromises]), createWaitBudget, "inFlightCreatePromises").catch(() => {});
  }
  const targets = new Map<string, { readonly envName: string; readonly handle: string; readonly orcaBin: string; readonly runJson: RunOrcaJsonFn }>();
  for (const [envName, h] of envSyncTerminals.entries()) targets.set(h.handle, { envName, handle: h.handle, orcaBin: h.orcaBin, runJson: h.runJson });
  for (const [h, info] of inFlightSyncTerminals.entries()) targets.set(h, info);
  const hostTargetMap = new Map<string, { readonly terminalId: string; readonly hostApi: HostApiBridge }>();
  for (const h of hostApiSyncTerminals.values()) hostTargetMap.set(h.terminalId, { terminalId: h.terminalId, hostApi: h.hostApi });
  for (const [tid, info] of inFlightHostApiTerminals.entries()) hostTargetMap.set(tid, info);
  envSyncTerminals.clear();
  hostApiSyncTerminals.clear();
  inFlightSyncTerminals.clear();
  inFlightHostApiTerminals.clear();
  if (opts.close !== false) {
    const closeBudget = remaining();
    await withCallTimeout(
      Promise.all([
        ...[...targets.values()].map((t) =>
          t.runJson(t.orcaBin, ["terminal", "close", "--environment", t.envName, "--terminal", t.handle], closeBudget).catch(() => {}),
        ),
        ...[...hostTargetMap.values()].map((t) =>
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
    const p = h.runJson(h.orcaBin, ["terminal", "close", "--environment", envName, "--terminal", h.handle], 6_000).then(() => undefined, () => undefined);
    inFlightClosePromises.add(p);
    void p.finally(() => inFlightClosePromises.delete(p));
  }
  const hh = hostApiSyncTerminals.get(envName);
  if (hh) {
    hostApiSyncTerminals.delete(envName);
    const p = withCallTimeout(hh.hostApi.call("terminal.close", { terminalId: hh.terminalId }), 6_000, "terminal.close").then(() => undefined, () => undefined);
    inFlightClosePromises.add(p);
    void p.finally(() => inFlightClosePromises.delete(p));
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
  void tail.then(() => { if (envCommandChains.get(envName) === tail) envCommandChains.delete(envName); });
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
    const name = typeof env?.name === "string" ? env.name.trim() : "";
    if (!name) continue;
    const hostId = `${PAIRED_ENV_PREFIX}${name}`;
    const envId = typeof env.id === "string" && env.id.trim() ? env.id.trim() : undefined;
    const runtimeId = typeof env.runtimeId === "string" && env.runtimeId.trim() ? env.runtimeId.trim() : undefined;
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
  const stampMatches =
    cliHostsCache !== null &&
    cliHostsCache.epoch === epoch &&
    (stamp === null ? cliHostsCache.stamp === null : cliHostsCache.stamp === stamp);
  if (!opts.force && cliHostsCache && stampMatches && Date.now() - cliHostsCache.atMs < CLI_HOSTS_CACHE_TTL_MS) {
    return cliHostsCache.result;
  }

  try {
    const { stdout } = await execFileAsync(orcaBin, ["host", "list", "--json"], {
      encoding: "utf8",
      timeout: 6_000,
    });
    let hosts = [...parseOrcaHostListJson(stdout)];
    const fileEnvs = readOrcaEnvironmentsFile();
    if (fileEnvs.length > 0) {
      hosts = mergeOrcaEnvironmentsIntoHosts(hosts, fileEnvs);
    }
    const needsCliEnvFallback =
      fileEnvs.length === 0 ||
      hosts.some((h) => h.kind === "environment" && (!h.runtimeId || !h.envId));
    if (needsCliEnvFallback) {
      try {
        const envRes = (await runOrcaJsonAsync(orcaBin, ["environment", "list"], 6_000)) as {
          readonly result?: {
            readonly environments?: ReadonlyArray<{
              readonly id?: string;
              readonly name?: string;
              readonly runtimeId?: string;
            }>;
          };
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

function pathSegments(p: string): string[] {
  return p.replace(/[\\/]+$/, "").split(/[\\/]/).filter(Boolean);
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
    return hint && hint.toLowerCase() !== item.name.toLowerCase()
      ? { ...item, name: `${item.name} (${hint})` }
      : item;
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
    const parts = pathSegments(p.path);
    const name = p.name?.trim() || parts[parts.length - 1] || p.path;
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
  const parts = pathSegments(w.path);
  const leaf = parts[parts.length - 1] || w.path;
  const parent = parts.length >= 2 ? parts[parts.length - 2]! : "";
  const grandParent = parts.length >= 3 ? parts[parts.length - 3]!.toLowerCase() : "";
  if (parent && (grandParent === "workspaces" || grandParent === "worktrees")) {
    return parent;
  }
  return (w.displayName ?? w.name ?? "").trim() || leaf;
}

export function isNestedWorktreePath(p: string): boolean {
  const parts = pathSegments(p);
  const grandParent = parts.length >= 3 ? parts[parts.length - 3]!.toLowerCase() : "";
  return grandParent === "workspaces" || grandParent === "worktrees";
}

function worktreeRankForProject(
  w: { readonly path: string; readonly isMainWorktree?: boolean },
  projectName: string,
): number {
  let score = 0;
  if (w.isMainWorktree === true) score -= 1000;
  if (!isNestedWorktreePath(w.path)) score -= 200;
  const leaf = pathSegments(w.path).pop() ?? "";
  if (leaf.toLowerCase() === projectName.toLowerCase()) score -= 50;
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
  const primaryKey = normRepoPathKey(primaryPath);
  const seen = new Set<string>([primaryKey]);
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
  // Pass 1: unify repoId <-> projectId when main worktrees carry only repoId while children carry both.
  const projectIdByRepoId = new Map<string, string>();
  for (const w of worktrees) {
    const repoId = (w.repoId ?? "").trim() || extractRepoIdFromWorkspaceId(w.id);
    const projectId = (w.projectId ?? "").trim();
    if (repoId && projectId && !projectIdByRepoId.has(repoId)) {
      projectIdByRepoId.set(repoId, projectId);
    }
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
    const grandParent = parts.length >= 3 ? parts[parts.length - 3]!.toLowerCase() : "";
    const nestedProjectName =
      parent && (grandParent === "workspaces" || grandParent === "worktrees")
        ? parent
        : "";
    const fallbackName = explicitName || nestedProjectName || leaf || (w.displayName ?? w.name ?? "").trim();
    const localPrimary = opts.resolvePrimaryRoot ? opts.resolvePrimaryRoot(w.path) : null;

    let key: string;
    if (canonicalId) {
      key = `id:${canonicalId}`;
    } else if (localPrimary) {
      key = `path:${normRepoPathKey(localPrimary)}`;
    } else {
      const parentDir = parentDirOfPath(w.path);
      const parentMatchesExplicit =
        Boolean(parentDir && explicitName && parent.toLowerCase() === explicitName.toLowerCase() && leaf.toLowerCase() !== explicitName.toLowerCase());
      const isNestedBucket = Boolean(parentDir && (nestedProjectName || parentMatchesExplicit));
      key = isNestedBucket
        ? `parent:${normRepoPathKey(parentDir)}`
        : `path:${normRepoPathKey(w.path)}`;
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
      if (rank < existing.best.rank) {
        existing.best = { path: w.path, rank, fallbackName };
      }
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
    const matchedPrimaryMember = confirmedKey
      ? g.memberPaths.find((p) => normRepoPathKey(p) === confirmedKey)
      : undefined;
    const primaryPath = matchedPrimaryMember ?? g.confirmedPrimaryPath ?? g.best.path;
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
      const bestLeaf = pathSegments(g.path).pop() || g.path;
      const name = g.explicitName || g.nestedProjectName || bestLeaf || g.fallbackName;
      const aliasPaths = dedupeAliasPaths(g.path, g.memberPaths);
      return {
        path: g.path,
        name,
        ...(aliasPaths ? { aliasPaths } : {}),
      };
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
  if (opts.hiddenPaths?.has(normEff)) {
    return visibleRepos;
  }
  const matchesPolicyPath = (rootPath: string, policyPath: string | null | undefined): boolean => {
    if (!policyPath?.trim()) return false;
    const normPol = normRepoPathKey(policyPath);
    const normRoot = normRepoPathKey(rootPath);
    return normPol === normRoot || normPol.startsWith(`${normRoot}/`) || normPol.startsWith(`${normRoot}\\`);
  };

  let matchIdx = visibleRepos.findIndex((r) => normRepoPathKey(r.path) === normEff);
  if (matchIdx === -1) {
    matchIdx = visibleRepos.findIndex((r) => r.aliasPaths?.some((a) => normRepoPathKey(a) === normEff));
  }
  if (matchIdx === -1 && isNestedWorktreePath(effectiveRepo)) {
    const inferred = inferWorktreeProjectName({ path: effectiveRepo }).toLowerCase();
    if (!opts.ambiguousNames?.has(inferred)) {
      const candidates: number[] = [];
      for (let i = 0; i < visibleRepos.length; i += 1) {
        const r = visibleRepos[i]!;
        const leaf = (pathSegments(r.path).pop() ?? "").toLowerCase();
        if (r.name.toLowerCase() === inferred || leaf === inferred) candidates.push(i);
      }
      if (candidates.length === 1) matchIdx = candidates[0]!;
    }
  }
  if (matchIdx === -1 && opts.activePolicyRepoPath?.trim()) {
    const normActivePol = normRepoPathKey(opts.activePolicyRepoPath);
    const candidates: number[] = [];
    for (let i = 0; i < visibleRepos.length; i += 1) {
      const r = visibleRepos[i]!;
      const rBase = r.path.replace(/[\\/]+$/, "");
      if (normRepoPathKey(`${rBase}/.owlgate/policy.yaml`) === normActivePol) {
        candidates.push(i);
      }
    }
    if (candidates.length === 1) matchIdx = candidates[0]!;
  }

  if (matchIdx >= 0) {
    return visibleRepos.map((r, i) => {
      if (i !== matchIdx) return r;
      const childOwnsOwnPolicy =
        normRepoPathKey(r.path) !== normEff &&
        matchesPolicyPath(effectiveRepo, opts.activePolicyRepoPath);
      const nextPath = childOwnsOwnPolicy ? effectiveRepo : r.path;
      const nextAliases = dedupeAliasPaths(nextPath, [
        ...(r.aliasPaths ?? []),
        r.path,
        effectiveRepo,
      ]);
      const overrideApplies =
        opts.activeRepoOverride !== undefined &&
        (normRepoPathKey(nextPath) === normEff ||
          !opts.activePolicyRepoPath ||
          matchesPolicyPath(nextPath, opts.activePolicyRepoPath));
      return {
        ...r,
        path: nextPath,
        ...(nextAliases ? { aliasPaths: nextAliases } : {}),
        ...(overrideApplies ? { hasOverride: opts.activeRepoOverride } : {}),
      };
    });
  }

  if (opts.coveredPaths?.has(normEff)) {
    return visibleRepos;
  }

  const leaf = pathSegments(effectiveRepo).pop() || effectiveRepo;
  return [
    {
      path: effectiveRepo,
      name: leaf,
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
  const deduped: Array<{
    readonly id?: string;
    readonly path: string;
    readonly displayName?: string;
    readonly project?: string | null;
    readonly projectId?: string | null;
    readonly repoId?: string | null;
    readonly repoName?: string | null;
    readonly isMainWorktree?: boolean;
  }> = [];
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
    deduped.push({
      ...(w.id ? { id: w.id } : {}),
      path: w.path,
      ...(w.displayName ? { displayName: w.displayName } : {}),
      ...(w.project !== undefined ? { project: w.project } : {}),
      ...(w.projectId !== undefined ? { projectId: w.projectId } : {}),
      ...(w.repoId !== undefined ? { repoId: w.repoId } : {}),
      ...(w.repoName !== undefined ? { repoName: w.repoName } : {}),
      ...(w.isMainWorktree !== undefined ? { isMainWorktree: w.isMainWorktree } : {}),
    });
  }
  const repos = collapseWorktreesToProjects(deduped);
  const worktrees: PairedEnvWorktreeEntry[] = [];
  const seenWtIds = new Set<string>();
  for (const w of wts) {
    if (!w.id || !w.path || seenWtIds.has(w.id)) continue;
    seenWtIds.add(w.id);
    worktrees.push({
      id: w.id,
      repoId: extractRepoIdFromWorktreeId(w.id),
      path: w.path,
      ...(w.displayName ? { displayName: w.displayName } : {}),
      ...(w.branch !== undefined ? { branch: w.branch } : {}),
    });
  }
  return {
    selector: `id:${target.id}`,
    isWindows: Boolean(target.path && /^[A-Za-z]:[\\/]/.test(target.path)),
    repos,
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
  if (!refreshRepos && cached && cached.selector && (stamp === null || cached.stamp === stamp)) {
    if (cached.worktrees.length > 0) onWorktrees?.(envName, cached.worktrees);
    return cached;
  }
  try {
    const raw = (await runJson(
      orcaBin,
      ["worktree", "list", "--environment", envName],
      10_000,
    )) as Parameters<typeof parsePairedEnvWorktrees>[0] & { readonly ok?: boolean };
    const info = parsePairedEnvWorktrees(raw, stamp);
    if (info) {
      const worktrees = raw?.result?.worktrees ?? [];
      const keepSelector = Boolean(cached && refreshRepos && worktrees.some((w) => w?.id && `id:${w.id}` === cached.selector));
      const next = keepSelector ? { ...info, selector: cached!.selector, isWindows: cached!.isWindows } : info;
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

interface HostApiPairedWorktree extends PersistedEnvWorktree {
  readonly workspaceId: string;
}

function matchesPairedHostIdByExactId(
  rawHostId: string | null | undefined,
  envId?: string | null,
  runtimeId?: string | null,
): boolean {
  const raw = (rawHostId ?? "").trim();
  if (!raw || raw === "local") return false;
  for (const candidate of [runtimeId, envId]) {
    const id = (candidate ?? "").trim();
    if (!id) continue;
    if (raw === `runtime:${id}` || raw === `env:${id}` || raw === id) return true;
  }
  return false;
}

function matchesPairedHostIdByName(rawHostId: string | null | undefined, envName: string, allowSsh = true): boolean {
  const raw = (rawHostId ?? "").trim();
  const envLow = envName.trim().toLowerCase();
  if (!raw || !envLow || raw === "local") return false;
  const low = raw.toLowerCase();
  if (low === `env:${envLow}` || low === `runtime:${envLow}` || low === envLow) return true;
  if (allowSsh && low === `ssh:${envLow}`) return true;
  return false;
}

async function withCallTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  const ms = Math.max(50, Math.round(timeoutMs));
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
        if (typeof timer === "object" && timer !== null && "unref" in timer) {
          (timer as { unref?: () => void }).unref?.();
        }
      }),
    ]);
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}

export function isReadOnlyRemoteArgs(args: readonly string[]): boolean {
  const cmd = args[0] ?? "";
  const sub = args[1] ?? "";
  if (cmd === "status" || cmd === "version") return true;
  if (cmd === "policy" && sub === "test") return true;
  if (cmd === "config" && (sub === "show" || sub === "path")) return true;
  return false;
}

function isPairedHostApiWorkspaceHost(rawHostId: string | null | undefined): boolean {
  const h = (rawHostId ?? "").trim().toLowerCase();
  if (!h || h === "local") return false;
  if (h.startsWith("ssh:")) return false;
  return true;
}

function summarizeWorkspaceHostIds(workspaces: readonly HostApiWorkspaceRow[]): string {
  const counts = new Map<string, number>();
  for (const w of workspaces) {
    const key = (w.hostId ?? "").trim() || "local";
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return Array.from(counts.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([k, n]) => `${k}:${n}`)
    .join(", ");
}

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
  if (hostApi.has && !hostApi.has("workspace.list")) {
    return { ok: false, reason: "workspace.list not supported by host" };
  }
  const existingShortCircuit = !opts.force ? hostApiNoPairedWorkspaces.get(hostApi) : undefined;
  if (existingShortCircuit && existingShortCircuit.epoch === hostApiWorkspaceCacheEpoch) {
    const first = !existingShortCircuit.logged;
    existingShortCircuit.logged = true;
    return {
      ok: false,
      reason: `workspace.list has no paired host workspaces (hostIds: ${existingShortCircuit.hostIdsSummary})`,
      shortCircuited: true,
      firstShortCircuit: first,
    };
  }
  const runtimeId = opts.runtimeId ?? null;
  const hasExplicitId = Boolean((envId ?? "").trim() || (runtimeId ?? "").trim());
  const matchWorkspaces = (allWorkspaces: readonly HostApiWorkspaceRow[]) => {
    const exactMatches = hasExplicitId
      ? allWorkspaces.filter((w) => matchesPairedHostIdByExactId(w.hostId, envId, runtimeId))
      : [];
    return exactMatches.length > 0
      ? exactMatches
      : allWorkspaces.filter((w) => matchesPairedHostIdByName(w.hostId, envName, !hasExplicitId));
  };
  const fetchFreshWorkspaces = async (): Promise<readonly HostApiWorkspaceRow[]> => {
    const epochBefore = hostApiWorkspaceCacheEpoch;
    const listed = (await withCallTimeout(hostApi.call("workspace.list", {}), timeoutMs, "workspace.list")) as {
      readonly workspaces?: readonly HostApiWorkspaceRow[];
    } | null;
    const allWorkspaces = (listed?.workspaces ?? []).filter((w) => Boolean(w?.id && w.path));
    if (hostApiWorkspaceCacheEpoch === epochBefore) {
      hostApiWorkspaceCache.set(hostApi, { epoch: epochBefore, atMs: Date.now(), workspaces: allWorkspaces });
      if (allWorkspaces.length > 0 && !allWorkspaces.some((w) => isPairedHostApiWorkspaceHost(w.hostId))) {
        hostApiNoPairedWorkspaces.set(hostApi, {
          epoch: epochBefore,
          hostIdsSummary: summarizeWorkspaceHostIds(allWorkspaces),
          logged: false,
        });
      } else {
        hostApiNoPairedWorkspaces.delete(hostApi);
      }
    }
    return allWorkspaces;
  };
  try {
    const cached = !opts.force ? hostApiWorkspaceCache.get(hostApi) : undefined;
    const cacheValid = Boolean(
      cached &&
        cached.epoch === hostApiWorkspaceCacheEpoch &&
        Date.now() - cached.atMs < HOST_API_WORKSPACES_TTL_MS,
    );
    let allWorkspaces = cacheValid ? cached!.workspaces : await fetchFreshWorkspaces();
    const freshShortCircuit = hostApiNoPairedWorkspaces.get(hostApi);
    if (freshShortCircuit && freshShortCircuit.epoch === hostApiWorkspaceCacheEpoch) {
      const first = !freshShortCircuit.logged;
      freshShortCircuit.logged = true;
      return {
        ok: false,
        reason: `workspace.list has no paired host workspaces (hostIds: ${freshShortCircuit.hostIdsSummary})`,
        shortCircuited: true,
        firstShortCircuit: first,
      };
    }
    let matched = matchWorkspaces(allWorkspaces);
    if (matched.length === 0 && cacheValid) {
      allWorkspaces = await fetchFreshWorkspaces();
      const postRefreshShortCircuit = hostApiNoPairedWorkspaces.get(hostApi);
      if (postRefreshShortCircuit && postRefreshShortCircuit.epoch === hostApiWorkspaceCacheEpoch) {
        const first = !postRefreshShortCircuit.logged;
        postRefreshShortCircuit.logged = true;
        return {
          ok: false,
          reason: `workspace.list has no paired host workspaces (hostIds: ${postRefreshShortCircuit.hostIdsSummary})`,
          shortCircuited: true,
          firstShortCircuit: first,
        };
      }
      matched = matchWorkspaces(allWorkspaces);
    }
    if (matched.length === 0) return { ok: false, reason: `workspace.list returned no workspaces for ${envName}` };
    const parsed = parsePairedEnvWorktrees(
      {
        result: {
          worktrees: matched.map((w) => ({
            id: w.id!,
            path: w.path!,
            ...(w.kind ? { kind: w.kind } : {}),
            ...(w.projectKind ? { projectKind: w.projectKind } : {}),
            ...(w.name ? { displayName: w.name } : {}),
            project: w.project ?? null,
            ...(w.projectId !== undefined ? { projectId: w.projectId } : {}),
            ...(w.repoId !== undefined ? { repoId: w.repoId } : {}),
            ...(w.repoName !== undefined ? { repoName: w.repoName } : {}),
            ...(w.isMainWorktree !== undefined ? { isMainWorktree: w.isMainWorktree } : {}),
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

async function fetchPairedHostWorkspacesViaHostApi(
  hostApi: HostApiBridge,
  envName: string,
  envId: string | null | undefined,
  timeoutMs: number,
  opts: { readonly runtimeId?: string | null; readonly force?: boolean } = {},
): Promise<readonly HostApiWorkspaceRow[]> {
  if (hostApi.has && !hostApi.has("workspace.list")) return [];
  const runtimeId = opts.runtimeId ?? null;
  const hasExplicitId = Boolean((envId ?? "").trim() || (runtimeId ?? "").trim());
  const matchWorkspaces = (allWorkspaces: readonly HostApiWorkspaceRow[]) => {
    const exactMatches = hasExplicitId
      ? allWorkspaces.filter((w) => matchesPairedHostIdByExactId(w.hostId, envId, runtimeId))
      : [];
    return exactMatches.length > 0
      ? exactMatches
      : allWorkspaces.filter((w) => matchesPairedHostIdByName(w.hostId, envName, !hasExplicitId));
  };
  const fetchFresh = async (): Promise<readonly HostApiWorkspaceRow[]> => {
    const epochBefore = hostApiWorkspaceCacheEpoch;
    const listed = (await withCallTimeout(hostApi.call("workspace.list", {}), timeoutMs, "workspace.list")) as {
      readonly workspaces?: readonly HostApiWorkspaceRow[];
    } | null;
    const allWorkspaces = (listed?.workspaces ?? []).filter((w) => Boolean(w?.id && w.path));
    if (hostApiWorkspaceCacheEpoch === epochBefore) {
      hostApiWorkspaceCache.set(hostApi, { epoch: epochBefore, atMs: Date.now(), workspaces: allWorkspaces });
    }
    return allWorkspaces;
  };
  try {
    const cached = !opts.force ? hostApiWorkspaceCache.get(hostApi) : undefined;
    const cacheValid = Boolean(
      cached &&
        cached.epoch === hostApiWorkspaceCacheEpoch &&
        Date.now() - cached.atMs < HOST_API_WORKSPACES_TTL_MS,
    );
    let allWorkspaces = cacheValid ? cached!.workspaces : await fetchFresh();
    let matched = matchWorkspaces(allWorkspaces);
    if (matched.length === 0 && cacheValid) {
      allWorkspaces = await fetchFresh();
      matched = matchWorkspaces(allWorkspaces);
    }
    return matched;
  } catch {
    return [];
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
  if (hostApi.has && !hostApi.has("project.list")) {
    return { ok: false, reason: "project.list not supported by host" };
  }
  const existingNoPairedProjects = !opts.force ? hostApiNoPairedProjects.get(hostApi) : undefined;
  if (existingNoPairedProjects && existingNoPairedProjects.epoch === hostApiWorkspaceCacheEpoch) {
    return { ok: false, reason: "project.list has no paired host projects" };
  }
  const runtimeId = opts.runtimeId ?? null;
  const hasExplicitId = Boolean((envId ?? "").trim() || (runtimeId ?? "").trim());
  const matchProjects = (allProjects: readonly HostApiProjectRow[]) => {
    const exactMatches = hasExplicitId
      ? allProjects.filter((p) => matchesPairedHostIdByExactId(p.hostId, envId, runtimeId))
      : [];
    return exactMatches.length > 0
      ? exactMatches
      : allProjects.filter((p) => matchesPairedHostIdByName(p.hostId, envName, !hasExplicitId));
  };
  const fetchFreshProjects = async (): Promise<readonly HostApiProjectRow[]> => {
    const epochBefore = hostApiWorkspaceCacheEpoch;
    const listed = (await withCallTimeout(hostApi.call("project.list", {}), timeoutMs, "project.list")) as {
      readonly projects?: readonly HostApiProjectRow[];
    } | null;
    const allProjects = (listed?.projects ?? []).filter((p) => Boolean(p?.path));
    if (hostApiWorkspaceCacheEpoch === epochBefore) {
      hostApiProjectCache.set(hostApi, { epoch: epochBefore, atMs: Date.now(), projects: allProjects });
      if (allProjects.length > 0 && !allProjects.some((p) => isPairedHostApiWorkspaceHost(p.hostId))) {
        hostApiNoPairedProjects.set(hostApi, { epoch: epochBefore });
      } else {
        hostApiNoPairedProjects.delete(hostApi);
      }
    }
    return allProjects;
  };
  try {
    const cached = !opts.force ? hostApiProjectCache.get(hostApi) : undefined;
    const cacheValid = Boolean(
      cached &&
        cached.epoch === hostApiWorkspaceCacheEpoch &&
        Date.now() - cached.atMs < HOST_API_WORKSPACES_TTL_MS,
    );
    let allProjects = cacheValid ? cached!.projects : await fetchFreshProjects();
    const freshNoPaired = hostApiNoPairedProjects.get(hostApi);
    if (freshNoPaired && freshNoPaired.epoch === hostApiWorkspaceCacheEpoch) {
      return { ok: false, reason: "project.list has no paired host projects" };
    }
    let matched = matchProjects(allProjects);
    if (matched.length === 0 && cacheValid) {
      allProjects = await fetchFreshProjects();
      const postRefreshNoPaired = hostApiNoPairedProjects.get(hostApi);
      if (postRefreshNoPaired && postRefreshNoPaired.epoch === hostApiWorkspaceCacheEpoch) {
        return { ok: false, reason: "project.list has no paired host projects" };
      }
      matched = matchProjects(allProjects);
    }
    if (matched.length === 0) {
      return { ok: false, reason: `project.list returned no projects for ${envName}` };
    }
    const baseRepos = normalizeProjectListToRepos(matched);
    const projectRawName = (p: { readonly name?: string; readonly path?: string }): string => {
      const explicit = p.name?.trim();
      if (explicit) return explicit.toLowerCase();
      const parts = p.path ? pathSegments(p.path) : [];
      return (parts[parts.length - 1] ?? "").toLowerCase();
    };
    const projectNameCounts = new Map<string, number>();
    for (const p of matched) {
      const rn = projectRawName(p);
      if (rn) projectNameCounts.set(rn, (projectNameCounts.get(rn) ?? 0) + 1);
    }
    const hiddenIds = new Set<string>();
    const hiddenNormPaths = new Set<string>();
    const hiddenUniqueNames = new Set<string>();
    const hiddenPathsRaw: string[] = [];
    const seenHiddenKeys = new Set<string>();
    const addHiddenPath = (rawPath: string | undefined) => {
      if (!rawPath?.trim()) return;
      const k = normRepoPathKey(rawPath);
      if (seenHiddenKeys.has(k)) return;
      seenHiddenKeys.add(k);
      hiddenNormPaths.add(k);
      hiddenPathsRaw.push(rawPath);
    };
    const idByPath = new Map<string, string>();
    const uniqueNameByPath = new Map<string, string>();
    for (const p of matched) {
      const rn = projectRawName(p);
      const isUniqueName = Boolean(rn && projectNameCounts.get(rn) === 1);
      if (p.hidden === true || p.kind === "folder") {
        if (p.id) hiddenIds.add(p.id);
        addHiddenPath(p.path);
        if (isUniqueName) hiddenUniqueNames.add(rn);
      } else if (p.path) {
        const pk = normRepoPathKey(p.path);
        if (p.id) idByPath.set(pk, p.id);
        if (isUniqueName) uniqueNameByPath.set(pk, rn);
      }
    }

    const hostWorkspaces = await fetchPairedHostWorkspacesViaHostApi(hostApi, envName, envId, timeoutMs, opts);
    const wsByProjectId = new Map<string, string[]>();
    const wsByUniqueName = new Map<string, string[]>();
    for (const w of hostWorkspaces) {
      if (!w.path) continue;
      const normW = normRepoPathKey(w.path);
      const pid = (w.projectId ?? "").trim();
      const explicitPname = (w.project ?? "").trim().toLowerCase();
      const inferredBucket =
        !pid && !explicitPname && isNestedWorktreePath(w.path)
          ? inferWorktreeProjectName({ path: w.path }).toLowerCase()
          : "";
      const effectiveName = explicitPname || inferredBucket;
      if (
        (pid && hiddenIds.has(pid)) ||
        hiddenNormPaths.has(normW) ||
        (!pid && effectiveName && hiddenUniqueNames.has(effectiveName))
      ) {
        addHiddenPath(w.path);
        continue;
      }
      if (pid) {
        const list = wsByProjectId.get(pid) ?? [];
        list.push(w.path);
        wsByProjectId.set(pid, list);
      } else if (effectiveName && projectNameCounts.get(effectiveName) === 1) {
        const list = wsByUniqueName.get(effectiveName) ?? [];
        list.push(w.path);
        wsByUniqueName.set(effectiveName, list);
      }
    }
    const enriched = baseRepos.map((r) => {
      const rk = normRepoPathKey(r.path);
      const pid = idByPath.get(rk);
      const uniqueName = uniqueNameByPath.get(rk);
      const aliases = dedupeAliasPaths(r.path, [
        ...(pid ? (wsByProjectId.get(pid) ?? []) : []),
        ...(uniqueName ? (wsByUniqueName.get(uniqueName) ?? []) : []),
      ]);
      return aliases ? { ...r, aliasPaths: aliases } : r;
    });
    const ambiguousNames = Array.from(projectNameCounts.entries())
      .filter(([, count]) => count > 1)
      .map(([name]) => name);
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
    return { ok: true, repos: enriched, hiddenPaths: hiddenPathsRaw, ambiguousNames, worktrees, authoritative: true };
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
      return {
        repos: viaHost.wt.repos,
        hiddenPaths: viaHost.wt.hiddenPaths ?? [],
        ambiguousNames: [],
        fromWorkspaceFallback: true,
      };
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
      readonly ok?: boolean;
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
    const allLocalSetups = (setupRaw?.result?.setups ?? []).filter(
      (s) => Boolean(s?.path) && (!s.hostId || s.hostId === "local") && s.setupState !== "missing",
    );
    if (allLocalSetups.length > 0) {
      const setupHiddenPaths: string[] = [];
      const seenSetupHidden = new Set<string>();
      const addSetupHidden = (rawPath: string | undefined) => {
        if (!rawPath?.trim()) return;
        const k = normRepoPathKey(rawPath);
        if (seenSetupHidden.has(k)) return;
        seenSetupHidden.add(k);
        setupHiddenPaths.push(rawPath);
      };
      const setupNameCounts = new Map<string, number>();
      const rawSetupName = (s: { readonly displayName?: string; readonly path?: string }) => {
        const explicit = s.displayName?.trim();
        if (explicit) return explicit.toLowerCase();
        const segs = s.path ? pathSegments(s.path) : [];
        return (segs[segs.length - 1] ?? "").toLowerCase();
      };
      for (const s of allLocalSetups) {
        const rn = rawSetupName(s);
        if (rn) setupNameCounts.set(rn, (setupNameCounts.get(rn) ?? 0) + 1);
      }
      const hiddenSetupIds = new Set<string>();
      const hiddenSetupUniqueNames = new Set<string>();
      const visibleSetupIdByPath = new Map<string, string>();
      const visibleSetupUniqueNameByPath = new Map<string, string>();
      for (const s of allLocalSetups) {
        const kind = s.kind ?? s.projectKind;
        const rn = rawSetupName(s);
        const isUniqueName = Boolean(rn && setupNameCounts.get(rn) === 1);
        const sid = (s.projectId ?? s.id ?? "").trim();
        if (s.hidden === true || kind === "folder") {
          if (sid) hiddenSetupIds.add(sid);
          addSetupHidden(s.path);
          if (isUniqueName) hiddenSetupUniqueNames.add(rn);
        } else if (s.path) {
          const pk = normRepoPathKey(s.path);
          if (sid) visibleSetupIdByPath.set(pk, sid);
          if (isUniqueName) visibleSetupUniqueNameByPath.set(pk, rn);
        }
      }
      const setupRepos = normalizeProjectListToRepos(
        allLocalSetups.map((s) => ({
          ...(s.projectId || s.id ? { id: s.projectId ?? s.id! } : {}),
          ...(s.displayName ? { name: s.displayName } : {}),
          ...(s.kind || s.projectKind ? { kind: s.kind ?? s.projectKind! } : {}),
          ...(s.hidden !== undefined ? { hidden: s.hidden } : {}),
          ...(s.path ? { path: s.path } : {}),
        })),
      );
      const ambiguousNames = Array.from(setupNameCounts.entries())
        .filter(([, count]) => count > 1)
        .map(([name]) => name);

      const wtInfo = await resolvePairedEnvWorktreeAsync(orcaBin, envName, runJson, refresh, hostCtx.onWorktrees);
      for (const hp of wtInfo?.hiddenPaths ?? []) addSetupHidden(hp);
      const rawWts = wtInfo?.projectWorktrees ?? [];
      const wsByProjectId = new Map<string, string[]>();
      const wsByUniqueName = new Map<string, string[]>();
      for (const wt of rawWts) {
        const normW = normRepoPathKey(wt.path);
        const pid = (wt.projectId ?? "").trim();
        const explicitPname = (wt.project ?? "").trim().toLowerCase();
        const inferredBucket =
          !pid && !explicitPname && isNestedWorktreePath(wt.path)
            ? inferWorktreeProjectName({ path: wt.path }).toLowerCase()
            : "";
        const effectiveName = explicitPname || inferredBucket;
        if (
          (pid && hiddenSetupIds.has(pid)) ||
          seenSetupHidden.has(normW) ||
          (!pid && effectiveName && hiddenSetupUniqueNames.has(effectiveName))
        ) {
          addSetupHidden(wt.path);
          continue;
        }
        if (pid) {
          const list = wsByProjectId.get(pid) ?? [];
          list.push(wt.path);
          wsByProjectId.set(pid, list);
        } else if (effectiveName && setupNameCounts.get(effectiveName) === 1) {
          const list = wsByUniqueName.get(effectiveName) ?? [];
          list.push(wt.path);
          wsByUniqueName.set(effectiveName, list);
        }
      }
      const enrichedSetups = setupRepos.map((r) => {
        const rk = normRepoPathKey(r.path);
        const pid = visibleSetupIdByPath.get(rk);
        const uniqueName = visibleSetupUniqueNameByPath.get(rk);
        const aliases = dedupeAliasPaths(r.path, [
          ...(r.aliasPaths ?? []),
          ...(pid ? (wsByProjectId.get(pid) ?? []) : []),
          ...(uniqueName ? (wsByUniqueName.get(uniqueName) ?? []) : []),
        ]);
        return aliases ? { ...r, aliasPaths: aliases } : r;
      });
      const setupsMeta = {
        repos: enrichedSetups,
        hiddenPaths: setupHiddenPaths,
        ambiguousNames,
        fromWorkspaceFallback: false,
      };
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
    const res = await runJson(orcaBin, ["agent", "list", "--worktree", worktree], 10_000);
    return parseWorktreeAgents(JSON.stringify(res));
  } catch {
    return [];
  }
}

export function parseOrcaModelList(agent: string, res: OrcaModelListRaw): ModelOptionView[] {
  if (!res.ok) return [];
  const out: ModelOptionView[] = [];
  const seen = new Set<string>();
  for (const m of res.result?.models ?? []) {
    const rawId = typeof m["id"] === "string" ? m["id"].trim() : "";
    const rawResolved = typeof m["resolvedModel"] === "string" ? m["resolvedModel"].trim() : "";
    const model = rawId || rawResolved;
    if (!model || model === "default" || model.split("/").includes("group") || seen.has(model)) continue;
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

export function formatModelCatalogWarning(agent: string, rawMessage: string): string {
  const prefix = agent.trim();
  let cleaned = rawMessage.trim();
  if (prefix) {
    const escaped = prefix.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const dupPrefixRe = new RegExp(`^${escaped}\\s*[:：]\\s*`, "i");
    while (dupPrefixRe.test(cleaned)) {
      cleaned = cleaned.replace(dupPrefixRe, "").trim();
    }
  }
  return prefix ? `${prefix}: ${cleaned || "model_catalog_unavailable"}` : cleaned;
}

function buildRemoteModelsProbeCommand(isWindows: boolean, nonce: string): string {
  const beginTag = `-BEGIN-B64:${nonce}`;
  const endTag = `-END:${nonce}`;
  const errTag = `-ERR:${nonce}`;
  if (isWindows) {
    return (
      `$ErrorActionPreference="SilentlyContinue";` +
      `if(!(gcm orca)){Write-Output("@@OG"+"${errTag} 127");exit 0};` +
      `$r=(& orca agent installed --json|Out-String);$rc=$LASTEXITCODE;$ag=@();$ie=$null;` +
      `try{$j=$r|ConvertFrom-Json;if($rc -eq 0 -and $j.ok -and $null -ne $j.result.agents){$ag=@($j.result.agents|%{$_.id}|?{$_ -in @('claude','codex','antigravity','opencode')}|select -u)}else{$ie=if($j.error.message){"$($j.error.message)"}elseif($j.error){"$($j.error)"}else{'agent_installed_failed'};$ag=@('claude','codex')}}catch{$ie='agent_installed_failed';$ag=@('claude','codex')};` +
      `$m=@{};foreach($a in $ag){try{$m[$a]=(& orca agent models --agent $a --json|Out-String|ConvertFrom-Json)}catch{$m[$a]=@{ok=$false;error='parse_failed'}}};` +
      `$b=[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes((@{ok=$true;agents=$ag;instErr=$ie;modelsByAgent=$m}|ConvertTo-Json -Depth 10 -Compress)));` +
      `Write-Output("@@OG"+"${beginTag}");for($i=0;$i -lt $b.Length;$i+=100){Write-Output $b.Substring($i,[Math]::Min(100,$b.Length-$i))};Write-Output("@@OG"+"${endTag} 0")`
    );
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

export async function listModelsViaOrca(
  environment: string | null,
  orcaBin = resolveOrcaCliBin(),
  runJson: (bin: string, args: readonly string[], timeoutMs: number) => Promise<Record<string, unknown>> = runOrcaJsonAsync,
  hostCtx: HostApiRemoteContext = {},
): Promise<{
  readonly models: readonly ModelOptionView[];
  readonly warnings?: readonly string[];
  readonly error?: string;
}> {
  if (environment && hostCtx.hostApi) {
    if (syncTransportDeactivated) return { models: [] };
    const startEpoch = syncTerminalEpoch;
    const viaHost = await resolvePairedEnvViaHostApi(hostCtx.hostApi, environment, hostCtx.envId, 10_000, {
      runtimeId: hostCtx.runtimeId ?? null,
    });
    if (syncTransportDeactivated || syncTerminalEpoch !== startEpoch) return { models: [] };
    if (viaHost.ok) {
      const attemptProbe = async (reuse: boolean) => {
        const nonce = randomBytes(4).toString("hex");
        const rawCmd = buildRemoteModelsProbeCommand(viaHost.wt.isWindows, nonce);
        const hostCmd = viaHost.wt.isWindows ? wrapWindowsHostApiCommand(rawCmd) : rawCmd;
        if (!hostCmd) return null;
        const res = await enqueueEnvCommand(environment, () => {
          if (syncTransportDeactivated || syncTerminalEpoch !== startEpoch) {
            return Promise.resolve({
              ok: false as const,
              fallback: false,
              error: "插件已卸载，取消探测模型。",
              metrics: { mode: "create" as const, stageMs: 0, readPolls: 0, readMs: 0, totalMs: 0, spawns: 0 },
            });
          }
          return runPairedTerminalViaHostApi(hostCtx.hostApi!, environment, viaHost.wt, "[owlgate · sync]", hostCmd, {
            timeoutMs: 60_000,
            pollIntervalMs: 200,
            startEpoch,
            isReadOnly: true,
            reuse,
            isDone: (lines) => isMarkedCommandDone(lines, nonce),
          });
        });
        if (!res.ok) return !res.fallback && (syncTransportDeactivated || syncTerminalEpoch !== startEpoch) ? ({ aborted: true } as const) : null;
        const ext = extractMarkedCliJson(res.lines, { nonce, truncated: res.truncated });
        if (!ext.ok) {
          if (!ext.cliMissing) closeSyncTerminalForEnv(environment);
          return { retryBroken: Boolean(!ext.cliMissing && reuse && (ext.truncated || res.metrics.mode === "send")) } as const;
        }
        try {
          const parsed = JSON.parse(ext.jsonText) as {
            readonly agents?: readonly string[];
            readonly instErr?: string | null;
            readonly modelsByAgent?: Readonly<Record<string, OrcaModelListRaw>>;
          };
          const warnings: string[] = [];
          if (parsed.instErr) warnings.push(formatModelCatalogWarning("orca", parsed.instErr));
          const models: ModelOptionView[] = [];
          for (const agent of parsed.agents ?? []) {
            const raw = parsed.modelsByAgent?.[agent];
            if (!raw || !raw.ok) {
              const msg = typeof raw?.error === "string" ? raw.error : raw?.error && typeof raw.error === "object" && typeof (raw.error as { message?: unknown }).message === "string" ? (raw.error as { message: string }).message : "orca agent models failed";
              warnings.push(formatModelCatalogWarning(agent, msg));
            } else {
              models.push(...parseOrcaModelList(agent, raw));
            }
          }
          return { result: warnings.length === 0 ? { models } : { models, warnings, error: warnings.join("; ") } } as const;
        } catch {
          return null;
        }
      };
      const first = await attemptProbe(true);
      if (first && "aborted" in first && first.aborted) return { models: [] };
      if (first && "result" in first && first.result) return first.result;
      if (first && "retryBroken" in first && first.retryBroken) {
        const second = await attemptProbe(true);
        if (second && "aborted" in second && second.aborted) return { models: [] };
        if (second && "result" in second && second.result) return second.result;
      }
    }
  }
  if (syncTransportDeactivated) return { models: [] };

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
            .filter((id) => isSupportedGateAgent(id)),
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
          const msg =
            typeof res.error === "string"
              ? res.error
              : res.error && typeof res.error === "object" && typeof (res.error as { message?: unknown }).message === "string"
                ? (res.error as { message: string }).message
                : "orca agent models failed";
          warnings.push(formatModelCatalogWarning(agent, msg));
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
  return warnings.length === 0
    ? { models }
    : { models, warnings, error: warnings.join("; ") };
}

const MAX_WIN_ENCODED_CMD_CHARS = 3_500;

export function wrapWindowsHostApiCommand(psScript: string): string | null {
  const encoded = Buffer.from(psScript, "utf16le").toString("base64");
  const cmd = `powershell.exe -NoProfile -NonInteractive -EncodedCommand ${encoded}`;
  return cmd.length <= MAX_WIN_ENCODED_CMD_CHARS ? cmd : null;
}

export function buildPairedEnvCommand(args: readonly string[], isWindows: boolean, opts: { readonly nonce?: string } = {}): string {
  const fullArgs = args.includes("--json") ? [...args] : [...args, "--json"];
  const suffix = opts.nonce ? `:${opts.nonce}` : "";
  const beginSuffix = `-BEGIN-B64${suffix}`;
  const endSuffix = `-END${suffix}`;
  const errSuffix = `-ERR${suffix}`;
  if (isWindows) {
    const psArgs = fullArgs
      .map((a) => `'${a.replace(/(\\*)"/g, '$1$1\\"').replace(/'/g, "''")}'`)
      .join(", ");
    return (
      `$og="$env:LOCALAPPDATA\\owlgate";if(($env:PATH -split ';')[0] -ne $og){$env:PATH="$og;$env:PATH"};$env:ELECTRON_RUN_AS_NODE="1";$env:NODE_USE_ENV_PROXY="1";` +
      `$ogArgs=@(${psArgs});` +
      `Write-Output("@@OG"+"${beginSuffix}");` +
      `$b="$og\\bin\\owlgate.bundle.mjs";$ok=$false;` +
      `if(Test-Path -LiteralPath $b){if($script:_ogN -and (Test-Path -LiteralPath $script:_ogN)){$ok=$true}elseif($nc=Get-Command node -ErrorAction SilentlyContinue){try{if([int](& $nc.Source -p "process.versions.node.split('.')[0]" 2>$null) -ge 24){$script:_ogN=$nc.Source;$ok=$true}}catch{}}};` +
      `$raw=$null;$rc=127;` +
      `if($ok){$raw=(& $script:_ogN $b @ogArgs|Out-String);$rc=$LASTEXITCODE}` +
      `elseif(Get-Command owlgate -ErrorAction SilentlyContinue){$raw=(& owlgate @ogArgs|Out-String);$rc=$LASTEXITCODE};` +
      `if($null -ne $raw){` +
      `$b64=[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($raw));` +
      `for($i=0;$i -lt $b64.Length;$i+=100){Write-Output $b64.Substring($i,[Math]::Min(100,$b64.Length-$i))};` +
      `Write-Output("@@OG"+"${endSuffix} "+$rc)` +
      `}else{Write-Output("@@OG"+"${errSuffix} 127")}`
    );
  }
  const shArgs = fullArgs.map((a) => `'${a.replace(/'/g, "'\\''")}'`).join(" ");
  return [
    `case "$PATH" in "$HOME/.local/bin:"*|"$HOME/.local/bin") ;; *) PATH="$HOME/.local/bin:$PATH" ;; esac; _OG_B="$HOME/.local/share/owlgate/bin/owlgate.bundle.mjs"`,
    `if [ -f "$_OG_B" ] && { [ -z "\${_OG_N:-}" ] || [ ! -x "$_OG_N" ]; }; then _OG_N=""; for c in "$(command -v node 2>/dev/null)" $(find "$HOME/.local/orca-server" -maxdepth 4 -name node -type f 2>/dev/null); do [ -x "$c" ] && "$c" -e 'process.exit(parseInt(process.versions.node)<24?1:0)' </dev/null 2>/dev/null && { _OG_N="$c"; break; }; done; fi`,
    `if [ -f "$_OG_B" ] && [ -n "\${_OG_N:-}" ]; then _OG_H=1; elif command -v owlgate >/dev/null 2>&1; then _OG_H=2; else _OG_H=0; fi`,
    `if [ "$_OG_H" -gt 0 ]; then _OG_T=$(mktemp 2>/dev/null || echo "/tmp/owlgate-sync-$$"); set -- ${shArgs}`,
    `if [ "$_OG_H" -eq 1 ]; then NODE_USE_ENV_PROXY=1 "$_OG_N" "$_OG_B" "$@" >"$_OG_T"; _OG_RC=$?; else hash -r 2>/dev/null || true; owlgate "$@" >"$_OG_T"; _OG_RC=$?; fi`,
    `printf '\\n%s%s\\n' '@@OG' '${beginSuffix}'; base64 <"$_OG_T" | tr -d '\\r\\n' | fold -w 100; rm -f "$_OG_T"; printf '\\n%s%s %s\\n' '@@OG' '${endSuffix}' "$_OG_RC"; else printf '\\n%s%s 127\\n' '@@OG' '${errSuffix}'; fi`,
  ].join("\n");
}

function cleanTerminalLine(line: string): string {
  return line.replace(ANSI_ESCAPE_RE, "").replace(/\r/g, "");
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

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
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
  let isBase64 = false;
  for (let i = endIdx - 1; i >= 0; i -= 1) {
    const trimmed = lines[i]!.trim();
    if (trimmed === beginB64) {
      beginIdx = i;
      isBase64 = true;
      break;
    }
    if (trimmed === beginPlain) {
      beginIdx = i;
      isBase64 = false;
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
  if (isBase64) {
    const b64 = bodyLines.join("").replace(/[^A-Za-z0-9+/=]/g, "");
    if (b64.length > 0) {
      const decoded = Buffer.from(b64, "base64").toString("utf8").trim();
      const jsonText = tryExtractJsonObject(decoded);
      if (jsonText) return { ok: true, jsonText, exitCode };
    }
    return {
      ok: false,
      ...(opts.truncated ? { truncated: true } : {}),
      error: opts.truncated
        ? `远端输出超过 2000 行上限被截断，无法完整解析 JSON（exit=${exitCode}）。`
        : `远端 CLI Base64 输出未包含有效 JSON（exit=${exitCode}）。`,
    };
  }
  const candidates = [bodyLines.join("\n").trim(), bodyLines.join("").trim()];
  for (const cand of candidates) {
    const jsonText = tryExtractJsonObject(cand);
    if (jsonText) return { ok: true, jsonText, exitCode };
  }
  return { ok: false, error: `远端 CLI 未返回有效 JSON（exit=${exitCode}）。` };
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

interface TermMetrics {
  readonly mode: "create" | "send" | "recreate";
  readonly stageMs: number;
  readonly readPolls: number;
  readonly readMs: number;
  readonly totalMs: number;
  readonly spawns: number;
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
  const e = err as { code?: unknown; killed?: unknown; signal?: unknown; stdout?: unknown };
  if (e.killed === true || e.signal != null || e.code === "ETIMEDOUT" || e.code === "ECONNRESET" || e.code === "EPIPE") return false;
  const out = typeof e.stdout === "string" ? e.stdout.trim() : Buffer.isBuffer(e.stdout) ? e.stdout.toString("utf8").trim() : "";
  if (!out.startsWith("{")) return false;
  try {
    const p = JSON.parse(out) as {
      error?: {
        code?: unknown;
        message?: unknown;
        data?: { effectsApplied?: unknown; deliveryOutcome?: unknown; retrySafe?: unknown; orchestrationRequestId?: unknown };
      };
    };
    if (!p.error || typeof p.error !== "object") return false;
    const d = p.error.data;
    if (!d || typeof d !== "object") return false;
    if (d.orchestrationRequestId != null && String(d.orchestrationRequestId).trim() !== "") return false;
    if (d.effectsApplied !== undefined && d.effectsApplied !== false) return false;
    if (d.retrySafe !== undefined && d.retrySafe !== true) return false;
    const outcome = d.deliveryOutcome !== undefined ? String(d.deliveryOutcome).trim().toLowerCase() : undefined;
    if (outcome !== undefined && outcome !== "not_delivered") return false;
    if (!(d.effectsApplied === false || d.retrySafe === true || outcome === "not_delivered")) return false;
    const code = String(p.error.code ?? "");
    const msg = String(p.error.message ?? "");
    if (/--retry-request\b/i.test(msg)) return false;
    return (
      /^(?:terminal_handle_stale|terminal_not_found|not_found|unknown_terminal)$/i.test(code) ||
      /\b(?:terminal_handle_stale|terminal_not_found|no such terminal|terminal (?:not found|does not exist|is closed|already closed)|unknown terminal)\b/i.test(msg)
    );
  } catch {
    return false;
  }
}

type PairedTermOpts = {
  readonly timeoutMs: number;
  readonly pollIntervalMs: number;
  readonly isDone: (lines: readonly string[]) => boolean;
  readonly reuse?: boolean;
  readonly runJson?: RunOrcaJsonFn;
  readonly startEpoch?: number;
};

async function runPairedTerminalOnce(
  orcaBin: string,
  envName: string,
  wt: PersistedEnvWorktree,
  title: string,
  command: string,
  opts: PairedTermOpts,
): Promise<({ readonly ok: true; readonly lines: readonly string[] } | { readonly ok: false; readonly error: string }) & { readonly metrics: TermMetrics }> {
  const runJson = opts.runJson ?? runOrcaJsonAsync;
  const tStart = Date.now();
  const startEpoch = opts.startEpoch ?? syncTerminalEpoch;
  let mode: "create" | "send" | "recreate" = "create", stageMs = 0, readPolls = 0, readMs = 0, spawns = 0;
  const snapMetrics = (): TermMetrics => ({ mode, stageMs, readPolls, readMs, totalMs: Date.now() - tStart, spawns });
  const closeHandle = (h: string) => {
    inFlightSyncTerminals.delete(h);
    spawns += 1;
    const p = runJson(orcaBin, ["terminal", "close", "--environment", envName, "--terminal", h], 6_000).then(() => undefined, () => undefined);
    inFlightClosePromises.add(p);
    void p.finally(() => inFlightClosePromises.delete(p));
  };

  let handle = "";
  let cursor: number | null = 0;
  let reusing = false;
  const cached = opts.reuse ? envSyncTerminals.get(envName) : undefined;
  if (cached && (cached.selector !== wt.selector || cached.isWindows !== wt.isWindows)) {
    envSyncTerminals.delete(envName);
    closeHandle(cached.handle);
  } else if (cached) {
    let sendAttempted = false;
    try {
      cursor = cached.cursor;
      if (cursor === null) {
        spawns += 1;
        const p = (await runJson(orcaBin, ["terminal", "read", "--environment", envName, "--terminal", cached.handle, "--limit", "1"], 8_000)) as { readonly ok?: boolean; readonly result?: { readonly terminal?: { readonly latestCursor?: unknown; readonly nextCursor?: unknown } } };
        if (p?.ok === false) throw new Error("probe");
        cursor = parseTerminalCursor(p?.result?.terminal?.latestCursor) ?? parseTerminalCursor(p?.result?.terminal?.nextCursor);
      }
      const tSend = Date.now();
      spawns += 1;
      sendAttempted = true;
      let sent: Record<string, unknown>;
      try {
        // Send raw trailing CR instead of --enter to bypass Orca's Agent prompt-submission pipeline (~2.86s saved/call).
        const sendText = `${command}\r`;
        sent = await runJson(orcaBin, ["terminal", "send", "--environment", envName, "--terminal", cached.handle, "--text", sendText], 12_000);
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
        return { ok: false, error: `向 ${envName} 复用终端发送命令失败: ${extractExecErrorDetail(err)}`, metrics: { ...snapMetrics(), mode: "send" } };
      }
      cursor = 0;
      mode = "recreate";
    }
  }

  if (!reusing) {
    if (syncTransportDeactivated || syncTerminalEpoch !== startEpoch) {
      return { ok: false, error: `插件已卸载，取消在 ${envName} 打开终端。`, metrics: snapMetrics() };
    }
    try {
      const tCreate = Date.now();
      spawns += 1;
      const createAndRegisterP = (async () => {
        const res = (await runJson(
          orcaBin,
          ["terminal", "create", "--environment", envName, "--worktree", wt.selector, "--title", title, "--keep-open", ...(wt.isWindows ? ["--shell", "powershell.exe"] : []), "--command", command],
          12_000,
        )) as { readonly ok?: boolean; readonly error?: unknown; readonly result?: { readonly terminal?: { readonly handle?: string } } };
        if (res?.ok === false) throw new Error(extractExecErrorDetail(res.error ?? "terminal create failed"));
        const h = res?.result?.terminal?.handle ?? "";
        if (h) inFlightSyncTerminals.set(h, { envName, handle: h, orcaBin, runJson });
        return h;
      })();
      const trackP = createAndRegisterP.then(() => undefined, () => undefined);
      inFlightCreatePromises.add(trackP);
      try {
        handle = await createAndRegisterP;
      } finally {
        inFlightCreatePromises.delete(trackP);
        stageMs = Date.now() - tCreate;
      }
    } catch (err) {
      envWorktreeCache.delete(envName);
      envProjectSetupsCache.delete(envName);
      return {
        ok: false,
        error: `无法在 ${envName} 打开终端: ${err instanceof Error ? err.message : String(err)}`,
        metrics: snapMetrics(),
      };
    }
    if (!handle) {
      envWorktreeCache.delete(envName);
      envProjectSetupsCache.delete(envName);
      return { ok: false, error: `主机 ${envName} 未返回终端句柄。`, metrics: snapMetrics() };
    }
    if (syncTransportDeactivated || syncTerminalEpoch !== startEpoch) {
      if (inFlightSyncTerminals.has(handle)) closeHandle(handle);
      return { ok: false, error: `插件已卸载，已关闭 ${envName} 终端。`, metrics: snapMetrics() };
    }
  }

  const deadline = Date.now() + opts.timeoutMs;
  let keepReusable = false;
  try {
    const accumulated: string[] = [];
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
      const tRead = Date.now();
      spawns += 1;
      readPolls += 1;
      let readRes: {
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
      };
      try {
        readRes = (await runJson(orcaBin, readArgs, 8_000)) as typeof readRes;
      } finally {
        readMs += Date.now() - tRead;
      }
      if (readRes?.ok === false) throw new Error("terminal read failed");
      const term = readRes?.result?.terminal;
      const tail = term?.tail ?? [];
      const nextCur = parseTerminalCursor(term?.nextCursor);
      const oldestCur = parseTerminalCursor(term?.oldestCursor);
      const latestCur = parseTerminalCursor(term?.latestCursor);
      const hasCursors = nextCur !== null;

      if (
        cursor === 0 &&
        !rewound &&
        term?.limited &&
        oldestCur !== null &&
        oldestCur > 0 &&
        Date.now() < deadline
      ) {
        rewound = true;
        accumulated.length = 0;
        cursor = oldestCur;
        continue;
      }
      const prevCursor: number | null = cursor;
      if (!hasCursors) accumulated.length = 0;
      const completedBase = prevCursor !== null ? prevCursor : oldestCur;
      const sliceCount =
        hasCursors && completedBase !== null && nextCur >= completedBase && tail.length > nextCur - completedBase
          ? nextCur - completedBase
          : tail.length;
      for (let i = 0; i < sliceCount; i += 1) {
        if (accumulated.length < MAX_LINES) accumulated.push(tail[i]!);
      }
      if (hasCursors) cursor = nextCur;
      const done = opts.isDone(accumulated);
      if (done || Date.now() >= deadline) {
        if (opts.reuse && done && hasCursors && cursor !== null && !syncTransportDeactivated && syncTerminalEpoch === startEpoch) {
          inFlightSyncTerminals.delete(handle);
          envSyncTerminals.set(envName, { handle, selector: wt.selector, isWindows: wt.isWindows, orcaBin, runJson, cursor });
          keepReusable = true;
        } else {
          if (opts.reuse) envSyncTerminals.delete(envName);
          if (inFlightSyncTerminals.has(handle) || reusing) closeHandle(handle);
          keepReusable = true;
        }
        return { ok: true, lines: accumulated, metrics: snapMetrics() };
      }
      if (
        hasCursors &&
        term?.limited &&
        latestCur !== null &&
        cursor !== latestCur &&
        cursor !== prevCursor
      ) {
        continue;
      }
      if (opts.pollIntervalMs > 0) {
        await sleep(
          pollAttempt === 0
            ? Math.min(80, opts.pollIntervalMs)
            : pollAttempt === 1
              ? Math.min(150, opts.pollIntervalMs)
              : opts.pollIntervalMs,
        );
        pollAttempt += 1;
      } else {
        closeHandle(handle);
        keepReusable = true;
        return { ok: true, lines: accumulated, metrics: snapMetrics() };
      }
    }
  } catch (err) {
    if (reusing) envSyncTerminals.delete(envName);
    closeHandle(handle);
    keepReusable = true;
    return { ok: false, error: err instanceof Error ? err.message : String(err), metrics: snapMetrics() };
  } finally {
    if (!keepReusable) closeHandle(handle);
  }
}

function isHostApiUnsupportedError(err: unknown): boolean {
  const detail = extractExecErrorDetail(err).toLowerCase();
  return /not_permitted|method_not_found|unsupported|unknown method|invalid_params|capability|permission|not supported|unavailable/.test(detail);
}

function isPermanentHostApiMethodUnsupportedError(err: unknown): boolean {
  const detail = extractExecErrorDetail(err).toLowerCase();
  return /not_permitted|method_not_found|unsupported|unknown method|capability|permission|not supported/.test(detail);
}

function isConfirmedHostApiHandleGoneError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as { code?: unknown; message?: unknown; data?: { code?: unknown } };
  const code = String(e.code ?? e.data?.code ?? "").trim().toLowerCase();
  const detail = extractExecErrorDetail(err).toLowerCase();
  if (/timed out|etimedout|econnreset|epipe/.test(code) || /timed out|etimedout|econnreset|epipe/.test(detail)) {
    return false;
  }
  return (
    /^(?:terminal_handle_stale|terminal_not_found|not_found|unknown_terminal)$/.test(code) ||
    /\b(?:terminal_handle_stale|terminal_not_found|no such terminal|terminal (?:not found|does not exist|is closed|already closed)|unknown terminal)\b/.test(detail)
  );
}

function extractRateLimitRetryAfterMs(err: unknown): number | null {
  if (!err || typeof err !== "object") return null;
  const e = err as {
    code?: unknown;
    retryAfterMs?: unknown;
    data?: { code?: unknown; retryAfterMs?: unknown };
  };
  const code = String(e.code ?? e.data?.code ?? "").trim().toLowerCase();
  const detail = extractExecErrorDetail(err).toLowerCase();
  if (code !== "rate_limited" && !/\brate_limited\b/.test(detail)) return null;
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
  let mode: "create" | "send" | "recreate" = "create", stageMs = 0, readPolls = 0, readMs = 0;
  const snapMetrics = (): TermMetrics => ({ mode, stageMs, readPolls, readMs, totalMs: Date.now() - tStart, spawns: 0 });
  if (hostApi.has && (!hostApi.has("terminal.create") || !hostApi.has("terminal.read") || !hostApi.has("terminal.close"))) {
    return { ok: false, fallback: true, error: "Host API terminal methods unavailable", metrics: snapMetrics() };
  }
  if (syncTransportDeactivated || syncTerminalEpoch !== opts.startEpoch) {
    return { ok: false, fallback: false, error: "插件已卸载，取消打开远端终端。", metrics: snapMetrics() };
  }

  const closeTerm = (id: string) => {
    inFlightHostApiTerminals.delete(id);
    const p = withCallTimeout(hostApi.call("terminal.close", { terminalId: id }), 6_000, "terminal.close").then(() => undefined, () => undefined);
    inFlightClosePromises.add(p);
    void p.finally(() => inFlightClosePromises.delete(p));
  };

  let terminalId = "";
  let reusing = false;
  let reusableSession = false;
  const canUseSendText = () =>
    Boolean(opts.reuse && !hostApiSendTextUnsupported.has(hostApi) && (!hostApi.has || hostApi.has("terminal.sendText")));

  const sendTextWithRateLimitRetry = async (
    tid: string,
    budgetMs: number,
  ): Promise<{ readonly accepted?: unknown } | null> => {
    const sendDeadline = Date.now() + budgetMs;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const rem = Math.max(50, sendDeadline - Date.now());
      try {
        return (await withCallTimeout(
          hostApi.call("terminal.sendText", { terminalId: tid, text: command, enter: true }),
          rem,
          "terminal.sendText",
        )) as { readonly accepted?: unknown } | null;
      } catch (err) {
        const retryAfterMs = extractRateLimitRetryAfterMs(err);
        if (
          retryAfterMs !== null &&
          attempt < 2 &&
          Date.now() < sendDeadline &&
          !syncTransportDeactivated &&
          syncTerminalEpoch === opts.startEpoch
        ) {
          await sleep(Math.min(retryAfterMs, Math.max(50, sendDeadline - Date.now())));
          continue;
        }
        throw err;
      }
    }
    return null;
  };

  const cached = opts.reuse ? hostApiSyncTerminals.get(envName) : undefined;
  if (cached && (cached.hostApi !== hostApi || cached.workspaceId !== wt.workspaceId || cached.isWindows !== wt.isWindows || !canUseSendText())) {
    hostApiSyncTerminals.delete(envName);
    closeTerm(cached.terminalId);
  } else if (cached) {
    const tSend = Date.now();
    try {
      const sent = await sendTextWithRateLimitRetry(cached.terminalId, opts.createTimeoutMs ?? 12_000);
      stageMs = Date.now() - tSend;
      if (sent && typeof sent === "object" && sent.accepted === true) {
        terminalId = cached.terminalId;
        reusing = true;
        reusableSession = true;
        mode = "send";
      } else if ((sent && typeof sent === "object" && sent.accepted === false) || opts.isReadOnly) {
        invalidateHostApiWorkspaceCache();
        hostApiSyncTerminals.delete(envName);
        closeTerm(cached.terminalId);
        mode = "recreate";
      } else {
        invalidateHostApiWorkspaceCache();
        hostApiSyncTerminals.delete(envName);
        closeTerm(cached.terminalId);
        return {
          ok: false,
          fallback: false,
          error: "Host API terminal.sendText 返回异常状态，为避免写操作重复执行已中止。",
          metrics: { ...snapMetrics(), mode: "send" },
        };
      }
    } catch (err) {
      stageMs = Date.now() - tSend;
      invalidateHostApiWorkspaceCache();
      hostApiSyncTerminals.delete(envName);
      if (isConfirmedHostApiHandleGoneError(err)) {
        mode = "recreate";
      } else if (isPermanentHostApiMethodUnsupportedError(err)) {
        hostApiSendTextUnsupported.add(hostApi);
        closeTerm(cached.terminalId);
        mode = "recreate";
      } else if (opts.isReadOnly) {
        closeTerm(cached.terminalId);
        mode = "recreate";
      } else {
        closeTerm(cached.terminalId);
        return {
          ok: false,
          fallback: false,
          error: `Host API terminal.sendText 失败: ${extractExecErrorDetail(err)}`,
          metrics: { ...snapMetrics(), mode: "send" },
        };
      }
    }
  }

  const createHostTerminal = async (
    params: Record<string, unknown>,
  ): Promise<{ readonly ok: true; readonly terminalId: string } | { readonly ok: false; readonly fallback: boolean; readonly error: string }> => {
    let createTimedOut = false;
    const tCreate = Date.now();
    try {
      const rawCreateP = hostApi.call("terminal.create", params) as Promise<{ readonly terminalId?: string } | null>;
      void rawCreateP.then((late) => {
        const lateId = typeof late?.terminalId === "string" ? late.terminalId.trim() : "";
        if (createTimedOut && lateId) closeTerm(lateId);
      }, () => {});
      const createP = (async () => {
        const created = await withCallTimeout(rawCreateP, opts.createTimeoutMs ?? 12_000, "terminal.create");
        const tid = typeof created?.terminalId === "string" ? created.terminalId.trim() : "";
        if (tid) inFlightHostApiTerminals.set(tid, { terminalId: tid, hostApi });
        return tid;
      })();
      const trackP = createP.then(() => undefined, () => undefined);
      inFlightCreatePromises.add(trackP);
      let tid = "";
      try {
        tid = await createP;
      } finally {
        inFlightCreatePromises.delete(trackP);
        stageMs += Date.now() - tCreate;
      }
      if (!tid) {
        invalidateHostApiWorkspaceCache();
        return { ok: false, fallback: opts.isReadOnly, error: "Host API terminal.create 未返回 terminalId" };
      }
      return { ok: true, terminalId: tid };
    } catch (err) {
      createTimedOut = err instanceof Error && err.message.includes("timed out");
      invalidateHostApiWorkspaceCache();
      const shouldFallback = opts.isReadOnly ? true : isHostApiUnsupportedError(err);
      return { ok: false, fallback: shouldFallback, error: `Host API terminal.create 失败: ${extractExecErrorDetail(err)}` };
    }
  };

  if (!reusing) {
    if (syncTransportDeactivated || syncTerminalEpoch !== opts.startEpoch) {
      return { ok: false, fallback: false, error: "插件已卸载，取消打开远端终端。", metrics: snapMetrics() };
    }
    if (canUseSendText()) {
      const created = await createHostTerminal({ workspaceId: wt.workspaceId, title });
      if (!created.ok) {
        return { ok: false, fallback: created.fallback, error: created.error, metrics: snapMetrics() };
      }
      if (syncTransportDeactivated || syncTerminalEpoch !== opts.startEpoch) {
        if (inFlightHostApiTerminals.has(created.terminalId)) closeTerm(created.terminalId);
        return { ok: false, fallback: false, error: "插件已卸载，已关闭远端终端。", metrics: snapMetrics() };
      }
      const tSend = Date.now();
      let needOneShotFallback = false;
      try {
        const sent = await sendTextWithRateLimitRetry(created.terminalId, opts.createTimeoutMs ?? 12_000);
        stageMs += Date.now() - tSend;
        if (sent && typeof sent === "object" && sent.accepted === true) {
          terminalId = created.terminalId;
          reusableSession = true;
        } else if ((sent && typeof sent === "object" && sent.accepted === false) || opts.isReadOnly) {
          invalidateHostApiWorkspaceCache();
          closeTerm(created.terminalId);
          needOneShotFallback = true;
        } else {
          invalidateHostApiWorkspaceCache();
          closeTerm(created.terminalId);
          return {
            ok: false,
            fallback: false,
            error: "Host API terminal.sendText 返回异常状态，为避免写操作重复执行已中止。",
            metrics: snapMetrics(),
          };
        }
      } catch (err) {
        stageMs += Date.now() - tSend;
        invalidateHostApiWorkspaceCache();
        closeTerm(created.terminalId);
        if (isPermanentHostApiMethodUnsupportedError(err)) {
          hostApiSendTextUnsupported.add(hostApi);
          needOneShotFallback = true;
        } else if (isConfirmedHostApiHandleGoneError(err)) {
          needOneShotFallback = true;
        } else {
          return {
            ok: false,
            fallback: opts.isReadOnly,
            error: `Host API terminal.sendText 失败: ${extractExecErrorDetail(err)}`,
            metrics: snapMetrics(),
          };
        }
      }
      if (needOneShotFallback) {
        const oneShot = await createHostTerminal({ workspaceId: wt.workspaceId, title, command });
        if (!oneShot.ok) {
          return { ok: false, fallback: oneShot.fallback, error: oneShot.error, metrics: snapMetrics() };
        }
        terminalId = oneShot.terminalId;
        reusableSession = false;
      }
    } else {
      const oneShot = await createHostTerminal({ workspaceId: wt.workspaceId, title, command });
      if (!oneShot.ok) {
        return { ok: false, fallback: oneShot.fallback, error: oneShot.error, metrics: snapMetrics() };
      }
      terminalId = oneShot.terminalId;
      reusableSession = false;
    }
    if (syncTransportDeactivated || syncTerminalEpoch !== opts.startEpoch) {
      if (inFlightHostApiTerminals.has(terminalId)) closeTerm(terminalId);
      return { ok: false, fallback: false, error: "插件已卸载，已关闭远端终端。", metrics: snapMetrics() };
    }
  }

  const deadline = Date.now() + opts.timeoutMs;
  let pollAttempt = 0;
  let lastLines: readonly string[] = [];
  let lastTruncated = false;
  let keepReusable = false;
  try {
    while (true) {
      const tRead = Date.now();
      readPolls += 1;
      const readBudget = Math.min(8_000, Math.max(1_000, deadline - Date.now()));
      let res: { readonly lines?: readonly string[]; readonly truncated?: boolean } | null;
      try {
        res = (await withCallTimeout(hostApi.call("terminal.read", { terminalId, maxLines: 2000 }), readBudget, "terminal.read")) as typeof res;
      } catch (err) {
        const retryAfterMs = extractRateLimitRetryAfterMs(err);
        if (retryAfterMs !== null && Date.now() < deadline && !syncTransportDeactivated && syncTerminalEpoch === opts.startEpoch) {
          await sleep(Math.min(retryAfterMs, Math.max(50, deadline - Date.now())));
          continue;
        }
        const shouldFallback = opts.isReadOnly && readPolls === 1 && isHostApiUnsupportedError(err);
        return { ok: false, fallback: shouldFallback, error: `Host API terminal.read 失败: ${extractExecErrorDetail(err)}`, metrics: snapMetrics() };
      } finally {
        readMs += Date.now() - tRead;
      }
      lastLines = Array.isArray(res?.lines) ? res.lines : [];
      lastTruncated = Boolean(res?.truncated);
      const done = opts.isDone(lastLines);
      if (done || Date.now() >= deadline) {
        if (
          done &&
          reusableSession &&
          !lastTruncated &&
          lastLines.length < HOST_API_SCROLLBACK_ROTATE_LINES &&
          !syncTransportDeactivated &&
          syncTerminalEpoch === opts.startEpoch
        ) {
          inFlightHostApiTerminals.delete(terminalId);
          hostApiSyncTerminals.set(envName, { terminalId, workspaceId: wt.workspaceId, isWindows: wt.isWindows, hostApi });
          keepReusable = true;
        }
        return { ok: true, lines: lastLines, truncated: lastTruncated, metrics: snapMetrics() };
      }
      if (syncTransportDeactivated || syncTerminalEpoch !== opts.startEpoch) {
        return { ok: false, fallback: false, error: "插件已卸载，已中止远端读取。", metrics: snapMetrics() };
      }
      if (opts.pollIntervalMs > 0) {
        const step = pollAttempt === 0 ? 40 : pollAttempt === 1 ? 80 : pollAttempt === 2 ? 120 : 200;
        await sleep(Math.min(step, opts.pollIntervalMs));
        pollAttempt += 1;
      } else {
        return { ok: true, lines: lastLines, truncated: lastTruncated, metrics: snapMetrics() };
      }
    }
  } finally {
    if (!keepReusable) {
      if (hostApiSyncTerminals.get(envName)?.terminalId === terminalId) {
        hostApiSyncTerminals.delete(envName);
      }
      if (
        terminalId &&
        (inFlightHostApiTerminals.has(terminalId) ||
          (reusing && !syncTransportDeactivated && syncTerminalEpoch === opts.startEpoch))
      ) {
        closeTerm(terminalId);
      }
    }
  }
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
  if (syncTransportDeactivated) {
    return { ok: false, output: null, error: `插件已卸载，取消在 ${envName} 执行远端命令。` };
  }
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
        const executeHostApiAttempt = async (reuse: boolean) => {
          const nonce = randomBytes(4).toString("hex");
          const rawCmd = buildPairedEnvCommand(args, viaHost.wt.isWindows, { nonce });
          const hostCmd = viaHost.wt.isWindows ? wrapWindowsHostApiCommand(rawCmd) : rawCmd;
          if (!hostCmd) return null;
          const hostRun = await runPairedTerminalViaHostApi(opts.hostApi!, envName, viaHost.wt, "[owlgate · sync]", hostCmd, {
            timeoutMs: opts.timeoutMs ?? 20_000,
            ...(opts.createTimeoutMs !== undefined ? { createTimeoutMs: opts.createTimeoutMs } : {}),
            pollIntervalMs: opts.pollIntervalMs ?? 200,
            startEpoch,
            isReadOnly,
            reuse,
            isDone: (lines) => isMarkedCommandDone(lines, nonce),
          });
          return { nonce, hostRun };
        };
        let attempt = await executeHostApiAttempt(true);
        if (attempt) {
          let { nonce, hostRun } = attempt;
          if (hostRun.ok) {
            let extracted = extractMarkedCliJson(hostRun.lines, { nonce, truncated: hostRun.truncated });
            if (!extracted.ok && !extracted.cliMissing) {
              closeSyncTerminalForEnv(envName);
              if (isReadOnly && (extracted.truncated || hostRun.metrics.mode === "send")) {
                const retry = await executeHostApiAttempt(true);
                if (retry) {
                  nonce = retry.nonce;
                  hostRun = retry.hostRun;
                  if (hostRun.ok) {
                    extracted = extractMarkedCliJson(hostRun.lines, { nonce, truncated: hostRun.truncated });
                  }
                }
              }
            }
            const reportHost = (ok: boolean, error?: string) =>
              opts.onExecDiag?.({ envName, command: cmdLabel, transport: "host_api", ...hostRun.metrics, totalMs: Date.now() - tTotal, spawns: 0, ok, ...(error ? { error } : {}) });
            if (hostRun.ok) {
              if (!extracted.ok) {
                reportHost(false, extracted.error);
                return { ok: false, output: null, ...(extracted.cliMissing ? { cliMissing: true } : {}), error: extracted.error };
              }
              const checked = validateCliOutput(JSON.parse(extracted.jsonText) as unknown);
              if (!checked.ok) {
                reportHost(false, "远端 JSON 未通过 schema 校验。");
                return { ok: false, output: null, error: "远端 JSON 未通过 schema 校验。" };
              }
              const errMsg = checked.value.ok ? undefined : (checked.value.error?.message ?? "远端命令执行失败");
              reportHost(checked.value.ok, errMsg);
              return { ok: checked.value.ok, output: checked.value, ...(errMsg ? { error: errMsg } : {}) };
            }
            if (!hostRun.fallback) {
              reportHost(false, hostRun.error);
              return { ok: false, output: null, error: hostRun.error };
            }
            opts.onDiag?.("warn", `Host API fallback to CLI for ${envName} (${cmdLabel}): ${hostRun.error}`);
          } else {
            const reportHost = (ok: boolean, error?: string) =>
              opts.onExecDiag?.({ envName, command: cmdLabel, transport: "host_api", ...hostRun.metrics, totalMs: Date.now() - tTotal, spawns: 0, ok, ...(error ? { error } : {}) });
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
      opts.onExecDiag?.({ envName, command: cmdLabel, transport: "orca_subprocess", mode: "create", stageMs: 0, readPolls: 0, readMs: 0, totalMs: Date.now() - tTotal, spawns: wtSpawns, ok: false, error });
      return { ok: false, output: null, error };
    }

    const run = await runPairedTerminalOnce(
      orcaBin,
      envName,
      wt,
      "[owlgate · sync]",
      buildPairedEnvCommand(args, wt.isWindows),
      {
        timeoutMs: opts.timeoutMs ?? 20_000,
        pollIntervalMs: opts.pollIntervalMs ?? 250,
        reuse: true,
        runJson,
        startEpoch,
        isDone: (lines) => isMarkedCommandDone(lines),
      },
    );
    const report = (ok: boolean, error?: string) =>
      opts.onExecDiag?.({ envName, command: cmdLabel, transport: "orca_subprocess", ...run.metrics, totalMs: Date.now() - tTotal, spawns: run.metrics.spawns + wtSpawns, ok, ...(error ? { error } : {}) });
    if (!run.ok) {
      report(false, run.error);
      return { ok: false, output: null, error: run.error };
    }

    const extracted = extractMarkedCliJson(run.lines);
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
  });
}

const INSTALL_READY_MARKER = "@@OG-INSTALL-READY";
const INSTALL_OK_RE = /^@@OG-INSTALL-OK(?:\s+(.*))?$/;
const INSTALL_ERR_RE = /^@@OG-INSTALL-ERR\b/;
const PAYLOAD_BEGIN_MARKER = "@@OG-PAYLOAD-BEGIN";
const PAYLOAD_END_MARKER = "@@OG-PAYLOAD-END";
const DEFAULT_INSTALL_CHUNK_SIZE_POSIX = 32_000;
const DEFAULT_INSTALL_CHUNK_SIZE_WIN_EXE = 24_000;
const DEFAULT_INSTALL_CHUNK_SIZE_WIN_CMD = 6_000;

export function resolveInstallChunkSize(
  orcaBin: string,
  explicitChunkSize?: number,
  platform: NodeJS.Platform = process.platform,
): number {
  if (explicitChunkSize !== undefined) return Math.max(256, explicitChunkSize);
  if (platform === "win32") {
    return /\.(?:cmd|bat)$/i.test(orcaBin.trim())
      ? DEFAULT_INSTALL_CHUNK_SIZE_WIN_CMD
      : DEFAULT_INSTALL_CHUNK_SIZE_WIN_EXE;
  }
  return DEFAULT_INSTALL_CHUNK_SIZE_POSIX;
}

export interface BundledCliPayload {
  readonly version: string;
  readonly sha256: string;
  readonly base64: string;
  readonly fileNames: readonly string[];
}

// Static, reviewed Node >= 24 installer script packed inside the SHA-256-verified payload.
// Performs allowlist validation, per-destination lock serialization, per-file transactional staging
// & swap (preserving any non-manifest user files inside bin/policy/prompts) with full rollback on
// error (including atomic staged launcher replacement), best-effort post-commit backup cleanup,
// exact-line shim ownership checks (plus exact-path legacy launcher migration), and symlink guards.
const REMOTE_BUNDLED_INSTALLER_JS = [
  'const fs = require("node:fs");',
  'const path = require("node:path");',
  'const os = require("node:os");',
  "const payloadFile = process.argv[2];",
  "const nodeBin = process.execPath;",
  'const isWin = process.platform === "win32";',
  'const installRoot = isWin ? path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local"), "owlgate") : path.join(os.homedir(), ".local", "share", "owlgate");',
  'const suffix = process.pid + "-" + Math.random().toString(36).slice(2, 10);',
  'const staging = path.join(installRoot, ".staging-" + suffix);',
  'const backup = path.join(installRoot, ".backup-" + suffix);',
  'const lockFile = path.join(installRoot, ".install.lock");',
  'const allowed = new Set(["bin/owlgate.mjs", "bin/owlgate.bundle.mjs", "policy/default.yaml", "policy/l2-rules.yaml", "prompts/reviewer.md", "prompts/oracle-plan.md", "prompts/oracle-decide.md", "prompts/oracle-arbitrate.md"]);',
  'const required = ["bin/owlgate.mjs", "bin/owlgate.bundle.mjs", "policy/default.yaml", "policy/l2-rules.yaml"];',
  'const LEGACY_WIN_LOCAL_RE = /^"([A-Za-z]:[\\\\/][^"%*?]+)"\\s+"([A-Za-z]:[\\\\/][^"%*?]+[\\\\/]bin[\\\\/]owlgate\\.mjs)"\\s+%\\*$/i;',
  'const LEGACY_WIN_REMOTE_RE = /^node\\s+"([^"]+)"\\s+%\\*$/i;',
  'const LEGACY_POSIX_REMOTE_RE = /^exec\\s+"[^"]+"\\s+"([^"]+)"\\s+"\\$@"$/;',
  'const ORCA_PLUGINS_RE = /[\\\\/](?:appdata[\\\\/](?:roaming|local)|\\.config|library[\\\\/]application support)[\\\\/]orca[\\\\/]plugins[\\\\/][^\\\\/]*owlgate[^\\\\/]*[\\\\/]bin[\\\\/]owlgate\\.mjs$/i;',
  'const normWin = (p) => p.replace(/[\\\\/]+/g, "\\\\").replace(/\\\\$/, "").toLowerCase();',
  "const hasMarkerLine = (text, marker, ci) => text.split(/\\r?\\n/).some((l) => (ci ? l.trim().toLowerCase() : l.trim()) === (ci ? marker.toLowerCase() : marker));",
  "const isLegacyWinShim = (text, expectedRemoteEntry) => {",
  "  const ls = text.split(/\\r?\\n/).map((l) => l.trim()).filter(Boolean);",
  '  if (ls.length === 4 && ls[0].toLowerCase() === "@echo off" && ls[1].toLowerCase() === "setlocal" && ls[2] === \'set "ELECTRON_RUN_AS_NODE=1"\') {',
  "    const m = LEGACY_WIN_LOCAL_RE.exec(ls[3]);",
  "    if (m && m[2] && ORCA_PLUGINS_RE.test(m[2])) return true;",
  "  }",
  '  if (ls.length === 2 && ls[0].toLowerCase() === "@echo off" && expectedRemoteEntry) {',
  "    const m = LEGACY_WIN_REMOTE_RE.exec(ls[1]);",
  '    if (m && m[1] && !m[1].includes("%") && normWin(m[1]) === normWin(expectedRemoteEntry)) return true;',
  "  }",
  "  return false;",
  "};",
  "const isLegacyPosixShim = (text, expectedRemoteEntry) => {",
  "  const ls = text.split(/\\r?\\n/).map((l) => l.trim()).filter(Boolean);",
  '  if (ls.length !== 2 || ls[0] !== "#!/bin/sh") return false;',
  "  const m = LEGACY_POSIX_REMOTE_RE.exec(ls[1]);",
  "  return Boolean(m && m[1] && m[1] === expectedRemoteEntry);",
  "};",
  "const swapped = [];",
  "let committed = false;",
  "let restoreFailed = false;",
  "let lockAcquired = false;",
  "let shimTmp = null;",
  "let shimBakPath = null;",
  "const rollback = () => {",
  "  for (let i = swapped.length - 1; i >= 0; i -= 1) {",
  "    const step = swapped[i];",
  "    if (step.hadPrev) {",
  "      try { fs.renameSync(step.bak, step.dst); } catch {",
  "        try { fs.rmSync(step.dst, { force: true }); fs.renameSync(step.bak, step.dst); } catch { restoreFailed = true; }",
  "      }",
  "    } else {",
  "      try { fs.rmSync(step.dst, { force: true }); } catch {}",
  "    }",
  "  }",
  "};",
  "const releaseLock = () => {",
  "  if (!lockAcquired) return;",
  "  lockAcquired = false;",
  "  try { fs.rmSync(lockFile, { force: true }); } catch {}",
  "};",
  "let shimPreserved = false;",
  "try {",
  '  const parsed = JSON.parse(fs.readFileSync(payloadFile, "utf8"));',
  '  if (!parsed || typeof parsed !== "object" || !parsed.files || typeof parsed.files !== "object") throw new Error("Invalid bundle payload");',
  '  for (const req of required) { if (typeof parsed.files[req] !== "string") throw new Error("Missing " + req); }',
  "  const entries = Object.entries(parsed.files);",
  '  for (const [rel, content] of entries) { if (!allowed.has(rel) || typeof content !== "string") throw new Error("Unexpected file " + rel); }',
  '  const topDirs = [...new Set(entries.map(([rel]) => rel.split("/")[0]))];',
  "  try {",
  "    const rootSt = fs.lstatSync(installRoot);",
  '    if (rootSt.isSymbolicLink() || !rootSt.isDirectory()) throw new Error("Install root is not a directory");',
  '  } catch (e) { if (!e || e.code !== "ENOENT") throw e; }',
  "  fs.mkdirSync(installRoot, { recursive: true });",
  "  if (fs.existsSync(lockFile)) {",
  "    let stale = false;",
  "    try {",
  '      const rawPid = fs.readFileSync(lockFile, "utf8").trim();',
  "      const lp = Number.parseInt(rawPid, 10);",
  "      if (!rawPid || !Number.isFinite(lp) || lp <= 0) { stale = true; }",
  '      else { try { process.kill(lp, 0); } catch (ke) { if (ke && ke.code === "ESRCH") stale = true; } }',
  "      if (!stale) {",
  "        const lst = fs.lstatSync(lockFile);",
  "        if (lst && typeof lst.mtimeMs === \"number\" && Date.now() - lst.mtimeMs > 10 * 60_000) stale = true;",
  "      }",
  "    } catch { stale = true; }",
  "    if (stale) { try { fs.rmSync(lockFile, { force: true }); } catch {} }",
  '    else throw new Error("Another OwlGate install is already in progress");',
  "  }",
  "  try {",
  '    fs.writeFileSync(lockFile, String(process.pid), { encoding: "utf8", flag: "wx" });',
  "    lockAcquired = true;",
  "  } catch (le) {",
  '    if (!le || le.code !== "EEXIST") { try { fs.rmSync(lockFile, { force: true }); } catch {} }',
  "    throw le;",
  "  }",
  "  for (const sub of topDirs) {",
  "    const dstDir = path.join(installRoot, sub);",
  "    try {",
  "      const st = fs.lstatSync(dstDir);",
  '      if (st.isSymbolicLink() || !st.isDirectory()) throw new Error("Target path is not a directory: " + sub);',
  '    } catch (e) { if (!e || e.code !== "ENOENT") throw e; }',
  "  }",
  "  for (const [rel] of entries) {",
  '    const dstFile = path.join(installRoot, ...rel.split("/"));',
  "    try {",
  "      const st = fs.lstatSync(dstFile);",
  '      if (st.isSymbolicLink() || !st.isFile()) throw new Error("Target file is not a regular file: " + rel);',
  '    } catch (e) { if (!e || e.code !== "ENOENT") throw e; }',
  "  }",
  "  fs.mkdirSync(staging, { recursive: true });",
  "  for (const [rel, content] of entries) {",
  '    const stg = path.join(staging, ...rel.split("/"));',
  "    fs.mkdirSync(path.dirname(stg), { recursive: true });",
  '    fs.writeFileSync(stg, content, "utf8");',
  "  }",
  '  if (!isWin) fs.chmodSync(path.join(staging, "bin", "owlgate.mjs"), 0o755);',
  "  fs.mkdirSync(backup, { recursive: true });",
  "  for (const [rel] of entries) {",
  '    const parts = rel.split("/");',
  "    const stg = path.join(staging, ...parts);",
  "    const dst = path.join(installRoot, ...parts);",
  "    const bak = path.join(backup, ...parts);",
  "    fs.mkdirSync(path.dirname(dst), { recursive: true });",
  "    let hadPrev = false;",
  "    if (fs.existsSync(dst)) {",
  "      fs.mkdirSync(path.dirname(bak), { recursive: true });",
  "      fs.renameSync(dst, bak);",
  "      hadPrev = true;",
  "    }",
  "    try {",
  "      fs.renameSync(stg, dst);",
  "      swapped.push({ dst, bak, hadPrev });",
  "    } catch (err) {",
  "      if (hadPrev) { try { fs.renameSync(bak, dst); } catch { restoreFailed = true; } }",
  "      throw err;",
  "    }",
  "  }",
  "  const legacyEntry = path.join(installRoot, \"bin\", \"owlgate.mjs\");",
  "  const bundle = path.join(installRoot, \"bin\", \"owlgate.bundle.mjs\");",
  "  const stageAndSwapShim = (shim, desired, mode) => {",
  '    shimTmp = path.join(path.dirname(shim), ".owlgate-shim-" + suffix);',
  '    const shimBak = path.join(path.dirname(shim), ".owlgate-shim-bak-" + suffix);',
  "    if (mode !== undefined) { fs.writeFileSync(shimTmp, desired, { encoding: \"utf8\", mode }); fs.chmodSync(shimTmp, mode); }",
  '    else { fs.writeFileSync(shimTmp, desired, "utf8"); }',
  "    let hadPrev = false;",
  "    if (fs.existsSync(shim)) { fs.renameSync(shim, shimBak); hadPrev = true; shimBakPath = shimBak; }",
  "    try {",
  "      fs.renameSync(shimTmp, shim);",
  "      shimTmp = null;",
  "      swapped.push({ dst: shim, bak: shimBak, hadPrev });",
  "    } catch (err) {",
  "      if (hadPrev) { try { fs.renameSync(shimBak, shim); shimBakPath = null; } catch { restoreFailed = true; } }",
  "      throw err;",
  "    }",
  "  };",
  "  if (isWin) {",
  '    const shim = path.join(installRoot, "owlgate.cmd");',
  '    const marker = "rem owlgate-plugin-shim";',
  '    const desired = "@echo off\\r\\n" + marker + "\\r\\nsetlocal\\r\\nset \\"NODE_USE_ENV_PROXY=1\\"\\r\\n\\"" + nodeBin + "\\" \\"" + bundle + "\\" %*\\r\\n";',
  "    let exists = false; let managed = true;",
  "    try {",
  "      const st = fs.lstatSync(shim); exists = true;",
  '      if (st.isSymbolicLink() || !st.isFile()) { managed = false; } else { const cur = fs.readFileSync(shim, "utf8"); managed = hasMarkerLine(cur, marker, true) || isLegacyWinShim(cur, legacyEntry); }',
  '    } catch (e) { if (!e || e.code !== "ENOENT") { exists = true; managed = false; } }',
  "    if (exists && !managed) { shimPreserved = true; }",
  "    else { stageAndSwapShim(shim, desired); }",
  "  } else {",
  '    const binDir = path.join(os.homedir(), ".local", "bin");',
  "    fs.mkdirSync(binDir, { recursive: true });",
  '    const shim = path.join(binDir, "owlgate");',
  '    const marker = "# owlgate-plugin-shim";',
  "    let exists = false; let managed = true;",
  "    try {",
  "      const st = fs.lstatSync(shim); exists = true;",
  '      if (st.isSymbolicLink() || !st.isFile()) { managed = false; } else { const cur = fs.readFileSync(shim, "utf8"); managed = hasMarkerLine(cur, marker, false) || isLegacyPosixShim(cur, legacyEntry); }',
  '    } catch (e) { if (!e || e.code !== "ENOENT") { exists = true; managed = false; } }',
  "    if (exists && !managed) { shimPreserved = true; }",
  "    else {",
  '      const q = (s) => "\'" + s.replace(/\'/g, "\'\\\\\'\'") + "\'";',
  '      const desired = "#!/bin/sh\\n" + marker + "\\nNODE_USE_ENV_PROXY=1 exec " + q(nodeBin) + " " + q(bundle) + " \\"$@\\"\\n";',
  "      stageAndSwapShim(shim, desired, 0o755);",
  "    }",
  "  }",
  "  committed = true;",
  "} catch (err) {",
  "  if (!committed) rollback();",
  "  if (shimTmp) { try { fs.rmSync(shimTmp, { force: true }); } catch {} }",
  "  if (!restoreFailed) {",
  "    try { fs.rmSync(backup, { recursive: true, force: true }); } catch {}",
  "    if (shimBakPath) { try { fs.rmSync(shimBakPath, { force: true }); } catch {} }",
  "  }",
  "  try { fs.rmSync(staging, { recursive: true, force: true }); } catch {}",
  "  releaseLock();",
  '  const msg = (err && err.message ? err.message : String(err)) + (restoreFailed ? " (backup retained at " + backup + ")" : "");',
  '  process.stdout.write("\\n@@OG" + "-INSTALL-ERR " + msg.replace(/[\\r\\n]+/g, " ") + "\\n");',
  "  process.exit(1);",
  "}",
  "try { fs.rmSync(backup, { recursive: true, force: true }); } catch {}",
  "if (shimBakPath) { try { fs.rmSync(shimBakPath, { force: true }); } catch {} }",
  "try { fs.rmSync(staging, { recursive: true, force: true }); } catch {}",
  "releaseLock();",
  'process.stdout.write("\\n@@OG" + "-INSTALL-OK" + (shimPreserved ? " SHIM-PRESERVED" : "") + "\\n");',
  "process.exit(0);",
].join("\n");

// Compact, single-quote-free bootstrap (< 260 bytes per line on POSIX to stay well under both
// Linux 4095-byte and macOS 1024-byte canonical PTY MAX_CANON limits). Verifies SHA-256 of the
// streamed gzipped bundle before extracting and running the bundled installer script.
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
  for (const rel of BUNDLED_CLI_REQUIRED_FILES) {
    const abs = join(pluginRoot, ...rel.split("/"));
    if (!existsSync(abs)) {
      return { ok: false, error: `未找到插件内置的 CLI 文件：${rel}` };
    }
    files[rel] = readFileSync(abs, "utf8");
    fileNames.push(rel);
  }
  for (const rel of BUNDLED_CLI_OPTIONAL_FILES) {
    const abs = join(pluginRoot, ...rel.split("/"));
    if (existsSync(abs)) {
      files[rel] = readFileSync(abs, "utf8");
      fileNames.push(rel);
    }
  }
  const gz = gzipSync(
    Buffer.from(JSON.stringify({ installer: REMOTE_BUNDLED_INSTALLER_JS, files }), "utf8"),
    { level: 9 },
  );
  const sha256 = createHash("sha256").update(gz).digest("hex");
  return {
    ok: true,
    payload: {
      version: PLUGIN_VERSION,
      sha256,
      base64: gz.toString("base64"),
      fileNames,
    },
  };
}

export function buildCliInstallCommand(isWindows: boolean, expectedSha256: string): string {
  const sha = expectedSha256.trim().toLowerCase();
  if (!SHA256_HEX_RE.test(sha)) {
    throw new Error(`Invalid payload SHA-256 digest: ${expectedSha256}`);
  }
  if (isWindows) {
    const winBoot = REMOTE_BOOTSTRAP_LINES.join(" ");
    return (
      `try { $ErrorActionPreference = "Stop"; ` +
      `$nodeCmd = Get-Command node -ErrorAction Stop; $nodeBin = $nodeCmd.Source; ` +
      `$nodeMaj = [int](& $nodeBin -p "process.versions.node.split('.')[0]"); ` +
      `if ($nodeMaj -lt 24) { throw "Node >= 24 required (found $nodeMaj)" }; ` +
      `$r = "$env:LOCALAPPDATA\\owlgate"; $boot = "$r\\.boot-$PID-$(Get-Random)"; ` +
      `New-Item -ItemType Directory -Force -Path $boot | Out-Null; ` +
      `try { ` +
      `$code = '${winBoot}'; ` +
      `Set-Content -LiteralPath "$boot\\boot.cjs" -Value $code -Encoding Ascii; ` +
      `& $nodeBin "$boot\\boot.cjs" "${sha}"; ` +
      `if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE } ` +
      `} finally { Remove-Item -Recurse -Force -ErrorAction SilentlyContinue $boot } ` +
      `} catch { Write-Output ("@@OG" + "-INSTALL-ERR " + $_.Exception.Message) }`
    );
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
  opts: {
    readonly orcaBin?: string;
    readonly timeoutMs?: number;
    readonly pluginRoot?: string;
    readonly chunkSize?: number;
  } = {},
): Promise<{ readonly ok: boolean; readonly message: string }> {
  const packed = packBundledCliPayload(opts.pluginRoot);
  if (!packed.ok) {
    return { ok: false, message: packed.error };
  }
  const { payload } = packed;
  const timeoutMs = opts.timeoutMs ?? 90_000;
  const deadline = Date.now() + timeoutMs;
  const startEpoch = syncTerminalEpoch;
  if (syncTransportDeactivated) {
    return { ok: false, message: `插件已卸载，取消在 ${envName} 安装 CLI。` };
  }
  return enqueueEnvCommand(envName, async () => {
    const isDeactivated = () => syncTransportDeactivated || syncTerminalEpoch !== startEpoch;
    if (isDeactivated()) {
      return { ok: false, message: `插件已卸载，取消在 ${envName} 安装 CLI。` };
    }
    const orcaBin = opts.orcaBin ?? resolveOrcaCliBin();
    const chunkSize = resolveInstallChunkSize(orcaBin, opts.chunkSize);
    const wt = await resolvePairedEnvWorktreeAsync(orcaBin, envName);
    if (isDeactivated()) {
      return { ok: false, message: `插件已卸载，取消在 ${envName} 安装 CLI。` };
    }
    if (!wt) return { ok: false, message: `主机 ${envName} 上未找到可用工作区。` };

    let handle = "";
    try {
      const createBudget = deadline - Date.now();
      if (createBudget <= 0) {
        return { ok: false, message: `${envName} 安装超时，请检查配对主机连通性。` };
      }
      const createAndRegisterP = (async () => {
        const created = (await runOrcaJsonAsync(
          orcaBin,
          [
            "terminal",
            "create",
            "--environment",
            envName,
            "--worktree",
            wt.selector,
            "--title",
            "[owlgate · install]",
            "--keep-open",
            ...(wt.isWindows ? ["--shell", "powershell.exe"] : []),
            "--command",
            buildCliInstallCommand(wt.isWindows, payload.sha256),
          ],
          Math.min(12_000, createBudget),
        )) as { readonly result?: { readonly terminal?: { readonly handle?: string } } };
        const h = created?.result?.terminal?.handle ?? "";
        if (h) inFlightSyncTerminals.set(h, { envName, handle: h, orcaBin, runJson: runOrcaJsonAsync });
        return h;
      })();
      const trackP = createAndRegisterP.then(() => undefined, () => undefined);
      inFlightCreatePromises.add(trackP);
      try {
        handle = await createAndRegisterP;
      } finally {
        inFlightCreatePromises.delete(trackP);
      }
    } catch (err) {
      envWorktreeCache.delete(envName);
      return {
        ok: false,
        message: `无法在 ${envName} 打开终端: ${extractExecErrorDetail(err)}`,
      };
    }
    if (!handle) {
      envWorktreeCache.delete(envName);
      return { ok: false, message: `主机 ${envName} 未返回终端句柄。` };
    }

    const accumulated: string[] = [];
    let cursor: number | null = null;
    let rewound = false;
    const MAX_LINES = 20_000;

    const pollUntil = async (
      isDone: (lines: readonly string[]) => boolean,
      pollDeadline: number,
    ): Promise<boolean> => {
      let pollAttempt = 0;
      while (true) {
        if (isDeactivated()) throw new Error(`插件已卸载，取消在 ${envName} 安装 CLI。`);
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
        if (isDeactivated()) throw new Error(`插件已卸载，取消在 ${envName} 安装 CLI。`);
        const term = readRes?.result?.terminal;
        const tail = term?.tail ?? [];
        const hasCursors = typeof term?.nextCursor === "number";
        if (
          cursor === null &&
          !rewound &&
          term?.limited &&
          typeof term.oldestCursor === "number" &&
          Date.now() < pollDeadline
        ) {
          rewound = true;
          accumulated.length = 0;
          cursor = term.oldestCursor;
          continue;
        }
        const prevCursor: number | null = cursor;
        if (!hasCursors) accumulated.length = 0;
        for (const line of tail) {
          if (accumulated.length < MAX_LINES) accumulated.push(line);
        }
        if (hasCursors) cursor = term.nextCursor as number;
        if (isDone(accumulated)) return true;
        if (Date.now() >= pollDeadline) return false;
        if (
          hasCursors &&
          term?.limited &&
          typeof term.latestCursor === "number" &&
          cursor !== term.latestCursor &&
          cursor !== prevCursor
        ) {
          continue;
        }
        await sleep(pollAttempt === 0 ? 100 : pollAttempt === 1 ? 200 : 350);
        pollAttempt += 1;
      }
    };

    try {
      if (isDeactivated()) {
        return { ok: false, message: `插件已卸载，取消在 ${envName} 安装 CLI。` };
      }
      const ready = await pollUntil(
        (lines) =>
          lines.some((raw) => {
            const t = cleanTerminalLine(raw).trim();
            return t === INSTALL_READY_MARKER || INSTALL_ERR_RE.test(t);
          }),
        Math.min(deadline, Date.now() + 20_000),
      );
      const earlyErr = accumulated.map(cleanTerminalLine).find((l) => INSTALL_ERR_RE.test(l.trim()));
      if (earlyErr) {
        return { ok: false, message: `${envName} 安装失败：${earlyErr.trim()}` };
      }
      if (!ready) {
        return { ok: false, message: `${envName} 安装器启动超时，请检查配对主机 Node >= 24。` };
      }

      const framedPayload = `${PAYLOAD_BEGIN_MARKER}${payload.base64}${PAYLOAD_END_MARKER}`;
      const totalChunks = Math.ceil(framedPayload.length / chunkSize);

      const sendChunk = async (text: string, chunkIndex: number): Promise<void> => {
        if (isDeactivated()) {
          throw new Error(`插件已卸载，取消在 ${envName} 安装 CLI。`);
        }
        const remainingMs = deadline - Date.now();
        if (remainingMs <= 0) {
          throw new Error(`${envName} 安装包传输超时（第 ${chunkIndex}/${totalChunks} 段），请检查配对主机连通性。`);
        }
        let sent: Record<string, unknown>;
        try {
          // Omit --enter so Orca writes raw bytes directly to the non-canonical PTY without
          // triggering prompt-submission observation on every payload chunk.
          sent = await runOrcaJsonAsync(
            orcaBin,
            ["terminal", "send", "--environment", envName, "--terminal", handle, "--text", text],
            Math.min(25_000, remainingMs),
          );
        } catch (err) {
          if (isExecTimeoutError(err) || Date.now() >= deadline) {
            throw new Error(`${envName} 安装包传输超时（第 ${chunkIndex}/${totalChunks} 段），请检查配对主机连通性。`);
          }
          throw new Error(
            `向 ${envName} 传输安装包失败（第 ${chunkIndex}/${totalChunks} 段）：${extractExecErrorDetail(err)}`,
          );
        }
        if (sent?.["ok"] === false) {
          throw new Error(
            `向 ${envName} 传输安装包失败（第 ${chunkIndex}/${totalChunks} 段）：${extractExecErrorDetail(sent["error"] ?? "terminal send failed")}`,
          );
        }
        if (Date.now() >= deadline) {
          throw new Error(`${envName} 安装超时，请检查配对主机连通性。`);
        }
      };

      for (let i = 0, chunkIdx = 1; i < framedPayload.length; i += chunkSize, chunkIdx += 1) {
        await sendChunk(framedPayload.slice(i, i + chunkSize), chunkIdx);
      }

      await pollUntil(
        (lines) =>
          lines.some((raw) => {
            const t = cleanTerminalLine(raw).trim();
            return INSTALL_OK_RE.test(t) || INSTALL_ERR_RE.test(t);
          }),
        deadline,
      );

      const okLine = accumulated
        .map((l) => cleanTerminalLine(l).trim())
        .find((l) => INSTALL_OK_RE.test(l));
      if (okLine) {
        closeSyncTerminalForEnv(envName);
        const preserved = okLine.includes("SHIM-PRESERVED");
        return {
          ok: true,
          message: preserved
            ? `${envName} CLI 已同步为插件内置版本 v${payload.version}（已保留现有的非插件管理 shim）`
            : `${envName} CLI 已同步为插件内置版本 v${payload.version}`,
        };
      }
      const errLine = accumulated.map(cleanTerminalLine).find((l) => INSTALL_ERR_RE.test(l.trim()));
      return {
        ok: false,
        message: errLine
          ? `${envName} 安装失败：${errLine.trim()}`
          : `${envName} 安装超时，请检查配对主机连通性与 Node >= 24。`,
      };
    } catch (err) {
      return { ok: false, message: extractExecErrorDetail(err) };
    } finally {
      if (inFlightSyncTerminals.delete(handle)) {
        const closeP = runOrcaJsonAsync(
          orcaBin,
          ["terminal", "close", "--environment", envName, "--terminal", handle],
          6_000,
        ).then(() => undefined, () => undefined);
        inFlightClosePromises.add(closeP);
        try {
          await closeP;
        } finally {
          inFlightClosePromises.delete(closeP);
        }
      }
    }
  });
}
