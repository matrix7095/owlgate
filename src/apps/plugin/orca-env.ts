import { execFile, spawn } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { resolveOrcaCliBin } from "../../adapters/orca-cli/index.js";
import { validateCliOutput, type CliOutput } from "../../contracts/index.js";
import { inferModelFamily, isSupportedGateAgent } from "../../kernel/model-family.js";
import { PAIRED_ENV_PREFIX } from "./host-key.js";

export const DEFAULT_RELEASE_TAG = "v1.1.0";
export const PLUGIN_VERSION = DEFAULT_RELEASE_TAG.replace(/^v/, "");

const RELEASE_TAG_RE = /^v\d+\.\d+\.\d+(?:-[0-9A-Za-z]+(?:\.[0-9A-Za-z]+)*)?$/;
const VERSION_RE = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z]+(?:\.[0-9A-Za-z]+)*))?$/;
const ANSI_ESCAPE_RE = /\x1B(?:\[[0-9;?]*[ -/]*[@-~]|\][^\x07\x1B]*(?:\x07|\x1B\\))/g;
const GATE_EFFORTS = new Set(["low", "medium", "high", "xhigh"]);
const FALLBACK_GATE_AGENTS = ["claude", "codex"] as const;
const CLI_HOSTS_CACHE_TTL_MS = 2 * 60_000;

export interface OrcaCliHostEntry {
  readonly hostId: string;
  readonly label: string;
  readonly kind: "local" | "environment";
  readonly envName?: string;
  readonly envId?: string;
  readonly platform?: string;
}

export interface RepoOptionView {
  readonly path: string;
  readonly name: string;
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

export interface OrcaModelListRaw {
  readonly ok?: boolean;
  readonly error?: unknown;
  readonly result?: { readonly models?: ReadonlyArray<Record<string, unknown>> };
}

interface PersistedEnvWorktree {
  readonly selector: string;
  readonly isWindows: boolean;
  readonly repos: readonly RepoOptionView[];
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

export function clipboardCommands(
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

export function ensureLocalCliAutoInstalled(
  pluginRoot = resolvePluginRoot(),
  homeDir = homedir(),
  platform: NodeJS.Platform = process.platform,
  nodeExec = process.execPath,
): { readonly installedPath: string | null; readonly created: boolean; readonly error?: string } {
  const entry = resolveBundledCliEntry(pluginRoot);
  if (!entry) return { installedPath: null, created: false, error: "未找到插件内置的 CLI 入口文件。" };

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

function execFileAsync(
  file: string,
  args: readonly string[],
  opts: { readonly encoding: "utf8"; readonly timeout: number },
): Promise<{ readonly stdout: string; readonly stderr: string }> {
  return new Promise((resolvePromise, reject) => {
    const child = execFile(file, [...args], { maxBuffer: 16 * 1024 * 1024, ...opts }, (err, stdout, stderr) => {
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

function extractExecErrorDetail(err: unknown): string {
  if (!err || typeof err !== "object") return String(err);
  const e = err as { message?: string; stderr?: string | Buffer; stdout?: string | Buffer };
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
  if (first) return first.trim();
  return (typeof e.message === "string" ? e.message.split("\n")[0]?.trim() : "") || String(err);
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

function environmentsFileStamp(): string | null {
  try {
    const st = statSync(orcaEnvironmentsFile());
    return `${st.mtimeMs}:${st.size}`;
  } catch {
    return null;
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
    }
  }
  return out;
}

type CliHostsRes = { readonly hosts: readonly OrcaCliHostEntry[]; readonly error?: string };
let cacheEpoch = 0;
let cliHostsCache: { readonly atMs: number; readonly stamp: string | null; readonly epoch: number; readonly result: CliHostsRes } | null = null;
const envWorktreeCache = new Map<string, PersistedEnvWorktree>();

export function clearOrcaEnvCaches(): void {
  cacheEpoch += 1;
  cliHostsCache = null;
  envWorktreeCache.clear();
}

export async function discoverOrcaCliHostsAsync(
  orcaBin = resolveOrcaCliBin(),
  opts: { readonly force?: boolean } = {},
): Promise<CliHostsRes> {
  if (opts.force) cacheEpoch += 1;
  const stamp = environmentsFileStamp();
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
    const hosts = [...parseOrcaHostListJson(stdout)];
    const seen = new Set(hosts.map((h) => h.hostId));
    try {
      const envRes = (await runOrcaJsonAsync(orcaBin, ["environment", "list"], 6_000)) as {
        readonly result?: {
          readonly environments?: ReadonlyArray<{ readonly id?: string; readonly name?: string }>;
        };
      };
      for (const env of envRes.result?.environments ?? []) {
        const name = typeof env?.name === "string" ? env.name.trim() : "";
        if (!name) continue;
        const hostId = `${PAIRED_ENV_PREFIX}${name}`;
        if (seen.has(hostId)) continue;
        seen.add(hostId);
        hosts.push({
          hostId,
          label: name,
          kind: "environment",
          envName: name,
          ...(typeof env.id === "string" && env.id ? { envId: env.id } : {}),
        });
      }
    } catch {
    }
    const result: CliHostsRes = { hosts };
    if (cacheEpoch === epoch && environmentsFileStamp() === stamp) {
      cliHostsCache = { atMs: Date.now(), stamp, epoch, result };
    }
    return result;
  } catch (err) {
    return { hosts: [], error: extractExecErrorDetail(err) };
  }
}

function formatPairedWorktreeLabel(w: {
  readonly path: string;
  readonly displayName?: string;
  readonly project?: string | null;
  readonly repoName?: string | null;
  readonly branch?: string | null;
}): string {
  const parts = w.path.replace(/[\\/]+$/, "").split(/[\\/]/).filter(Boolean);
  const leaf = parts[parts.length - 1] || w.path;
  const parent = parts.length >= 2 ? parts[parts.length - 2]! : "";
  const grandParent = parts.length >= 3 ? parts[parts.length - 3]!.toLowerCase() : "";
  const explicitProject = (w.project ?? w.repoName ?? "").trim();
  const inferredProject =
    explicitProject ||
    (parent && (grandParent === "workspaces" || grandParent === "worktrees" || grandParent === "projects")
      ? parent
      : "");
  const wtName = (w.displayName ?? "").trim() || leaf;
  if (inferredProject && wtName.toLowerCase() !== inferredProject.toLowerCase()) {
    return `${inferredProject} / ${wtName}`;
  }
  if (inferredProject) return inferredProject;
  if (parent && leaf && parent.toLowerCase() !== leaf.toLowerCase() && !/^(home|users|root|var|opt|tmp)$/i.test(parent)) {
    return `${parent} / ${leaf}`;
  }
  return wtName;
}

function parsePairedEnvWorktrees(
  parsed: {
    readonly result?: {
      readonly worktrees?: ReadonlyArray<{
        readonly id?: string;
        readonly path?: string;
        readonly isArchived?: boolean;
        readonly displayName?: string;
        readonly project?: string | null;
        readonly repoName?: string | null;
        readonly branch?: string | null;
      }>;
    };
  },
  stamp: string | null,
): PersistedEnvWorktree | null {
  const wts = parsed?.result?.worktrees ?? [];
  const active = wts.filter((w) => w.id && w.path && !w.isArchived);
  const target = active[0] ?? wts.find((w) => w.id);
  if (!target?.id) return null;
  const seen = new Set<string>();
  const rawRepos: Array<{ readonly path: string; readonly baseName: string; readonly branch: string }> = [];
  for (const w of active) {
    if (!w.path || seen.has(w.path)) continue;
    seen.add(w.path);
    rawRepos.push({
      path: w.path,
      baseName: formatPairedWorktreeLabel({
        path: w.path,
        ...(w.displayName ? { displayName: w.displayName } : {}),
        ...(w.project !== undefined ? { project: w.project } : {}),
        ...(w.repoName !== undefined ? { repoName: w.repoName } : {}),
        ...(w.branch !== undefined ? { branch: w.branch } : {}),
      }),
      branch: (w.branch ?? "").trim(),
    });
  }
  const counts = new Map<string, number>();
  for (const r of rawRepos) counts.set(r.baseName, (counts.get(r.baseName) ?? 0) + 1);
  const repos: RepoOptionView[] = rawRepos.map((r) => {
    if ((counts.get(r.baseName) ?? 0) <= 1) return { path: r.path, name: r.baseName };
    const leaf = r.path.replace(/[\\/]+$/, "").split(/[\\/]/).filter(Boolean).pop() ?? r.path;
    const suffix = r.branch || leaf;
    return { path: r.path, name: suffix ? `${r.baseName} (${suffix})` : r.baseName };
  });
  return {
    selector: `id:${target.id}`,
    isWindows: Boolean(target.path && /^[A-Za-z]:[\\/]/.test(target.path)),
    repos,
    stamp,
  };
}

async function resolvePairedEnvWorktreeAsync(
  orcaBin: string,
  envName: string,
): Promise<PersistedEnvWorktree | null> {
  const stamp = environmentsFileStamp();
  const cached = envWorktreeCache.get(envName);
  if (cached && cached.selector && (stamp === null || cached.stamp === stamp)) return cached;
  try {
    const raw = (await runOrcaJsonAsync(
      orcaBin,
      ["worktree", "list", "--environment", envName],
      10_000,
    )) as Parameters<typeof parsePairedEnvWorktrees>[0];
    const info = parsePairedEnvWorktrees(raw, stamp);
    if (info) envWorktreeCache.set(envName, info);
    return info;
  } catch {
    return null;
  }
}

export async function listPairedEnvReposAsync(
  envName: string,
  orcaBin = resolveOrcaCliBin(),
): Promise<readonly RepoOptionView[]> {
  return (await resolvePairedEnvWorktreeAsync(orcaBin, envName))?.repos ?? [];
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

export async function listModelsViaOrca(
  environment: string | null,
  orcaBin = resolveOrcaCliBin(),
  runJson: (bin: string, args: readonly string[], timeoutMs: number) => Promise<Record<string, unknown>> = runOrcaJsonAsync,
): Promise<{
  readonly models: readonly ModelOptionView[];
  readonly warnings?: readonly string[];
  readonly error?: string;
}> {
  const envArgs = environment ? ["--environment", environment] : [];
  let targetAgents: readonly string[] = FALLBACK_GATE_AGENTS;
  try {
    const installed = (await runJson(orcaBin, ["agent", "installed", ...envArgs], 15_000)) as {
      readonly ok?: boolean;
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
    }
  } catch {
  }
  if (targetAgents.length === 0) return { models: [] };

  const warnings: string[] = [];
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

export function buildPairedEnvCommand(args: readonly string[], isWindows: boolean): string {
  const fullArgs = args.includes("--json") ? [...args] : [...args, "--json"];
  if (isWindows) {
    const psArgs = fullArgs
      .map((a) => `'${a.replace(/(\\*)"/g, '$1$1\\"').replace(/'/g, "''")}'`)
      .join(" ");
    return (
      `$env:PATH="$env:LOCALAPPDATA\\owlgate;$env:PATH"; $env:ELECTRON_RUN_AS_NODE="1"; ` +
      `Write-Output ("@@OG" + "-BEGIN-B64"); ` +
      `if (Get-Command owlgate -ErrorAction SilentlyContinue) { ` +
      `$raw = (& owlgate ${psArgs} | Out-String); $rc = $LASTEXITCODE; ` +
      `$b64 = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($raw)); ` +
      `for ($i = 0; $i -lt $b64.Length; $i += 100) { Write-Output $b64.Substring($i, [Math]::Min(100, $b64.Length - $i)) }; ` +
      `Write-Output ("@@OG" + "-END " + $rc) ` +
      `} else { Write-Output ("@@OG" + "-ERR 127") }`
    );
  }
  const shArgs = fullArgs.map((a) => `'${a.replace(/'/g, "'\\''")}'`).join(" ");
  return (
    `PATH="$HOME/.local/bin:$PATH"; printf '%s%s\\n' '@@OG' '-BEGIN-B64'; ` +
    `if command -v owlgate >/dev/null 2>&1; then ` +
    `_OG_T=$(mktemp 2>/dev/null || echo "/tmp/owlgate-sync-$$"); ` +
    `owlgate ${shArgs} >"$_OG_T"; _OG_RC=$?; ` +
    `base64 <"$_OG_T" | tr -d '\\r\\n' | fold -w 100; ` +
    `rm -f "$_OG_T"; printf '\\n%s%s %s\\n' '@@OG' '-END' "$_OG_RC"; ` +
    `else printf '%s%s 127\\n' '@@OG' '-ERR'; fi`
  );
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

export function extractMarkedCliJson(
  rawLines: readonly string[],
):
  | { readonly ok: true; readonly jsonText: string; readonly exitCode: number }
  | { readonly ok: false; readonly cliMissing?: boolean; readonly error: string } {
  const lines = rawLines.map(cleanTerminalLine);
  const missingLine = lines.find((l) => /^@@OG-ERR\s+127\b/.test(l.trim()));
  if (missingLine) {
    return { ok: false, cliMissing: true, error: "远端主机尚未安装 owlgate CLI。" };
  }
  let endIdx = -1;
  let exitCode = 0;
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const m = /^@@OG-END\s+(-?\d+)\b/.exec(lines[i]!.trim());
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
    if (trimmed === "@@OG-BEGIN-B64") {
      beginIdx = i;
      isBase64 = true;
      break;
    }
    if (trimmed === "@@OG-BEGIN") {
      beginIdx = i;
      isBase64 = false;
      break;
    }
  }
  if (beginIdx < 0) {
    return { ok: false, error: "未收到远端 CLI 起始标记。" };
  }
  const bodyLines = lines.slice(beginIdx + 1, endIdx);
  if (isBase64) {
    const b64 = bodyLines.join("").replace(/[^A-Za-z0-9+/=]/g, "");
    if (b64.length > 0) {
      const decoded = Buffer.from(b64, "base64").toString("utf8").trim();
      const jsonText = tryExtractJsonObject(decoded);
      if (jsonText) return { ok: true, jsonText, exitCode };
    }
    return { ok: false, error: `远端 CLI Base64 输出未包含有效 JSON（exit=${exitCode}）。` };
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

async function runPairedTerminalCommand(
  orcaBin: string,
  envName: string,
  wt: PersistedEnvWorktree,
  title: string,
  command: string,
  opts: {
    readonly timeoutMs: number;
    readonly pollIntervalMs: number;
    readonly isDone: (lines: readonly string[]) => boolean;
  },
): Promise<{ readonly ok: true; readonly lines: readonly string[] } | { readonly ok: false; readonly error: string }> {
  let handle = "";
  try {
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
        title,
        "--keep-open",
        ...(wt.isWindows ? ["--shell", "powershell.exe"] : []),
        "--command",
        command,
      ],
      12_000,
    )) as { readonly result?: { readonly terminal?: { readonly handle?: string } } };
    handle = created?.result?.terminal?.handle ?? "";
  } catch (err) {
    envWorktreeCache.delete(envName);
    return {
      ok: false,
      error: `无法在 ${envName} 打开终端: ${err instanceof Error ? err.message : String(err)}`,
    };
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

      if (
        cursor === null &&
        !rewound &&
        term?.limited &&
        typeof term.oldestCursor === "number" &&
        Date.now() < deadline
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
      if (opts.isDone(accumulated) || Date.now() >= deadline) {
        return { ok: true, lines: accumulated };
      }
      if (
        hasCursors &&
        term?.limited &&
        typeof term.latestCursor === "number" &&
        cursor !== term.latestCursor &&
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
        return { ok: true, lines: accumulated };
      }
    }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  } finally {
    void runOrcaJsonAsync(
      orcaBin,
      ["terminal", "close", "--environment", envName, "--terminal", handle, "--tab"],
      6_000,
    ).catch(() => {});
  }
}

export async function runCliOnPairedEnv(
  envName: string,
  args: readonly string[],
  opts: { readonly orcaBin?: string; readonly timeoutMs?: number; readonly pollIntervalMs?: number } = {},
): Promise<RemoteCliResult> {
  const orcaBin = opts.orcaBin ?? resolveOrcaCliBin();
  const wt = await resolvePairedEnvWorktreeAsync(orcaBin, envName);
  if (!wt) {
    return { ok: false, output: null, error: `主机 ${envName} 上未找到可用工作区或未连通。` };
  }

  const run = await runPairedTerminalCommand(
    orcaBin,
    envName,
    wt,
    "[owlgate · sync]",
    buildPairedEnvCommand(args, wt.isWindows),
    {
      timeoutMs: opts.timeoutMs ?? 20_000,
      pollIntervalMs: opts.pollIntervalMs ?? 250,
      isDone: (lines) =>
        lines.some((raw) => {
          const t = cleanTerminalLine(raw).trim();
          return /^@@OG-END\s+-?\d+\b/.test(t) || /^@@OG-ERR\b/.test(t);
        }),
    },
  );
  if (!run.ok) return { ok: false, output: null, error: run.error };

  const extracted = extractMarkedCliJson(run.lines);
  if (!extracted.ok) {
    return {
      ok: false,
      output: null,
      ...(extracted.cliMissing ? { cliMissing: true } : {}),
      error: extracted.error,
    };
  }
  const checked = validateCliOutput(JSON.parse(extracted.jsonText) as unknown);
  if (!checked.ok) {
    return { ok: false, output: null, error: "远端 JSON 未通过 schema 校验。" };
  }
  return {
    ok: checked.value.ok,
    output: checked.value,
    ...(checked.value.ok ? {} : { error: checked.value.error?.message ?? "远端命令执行失败" }),
  };
}

const INSTALL_OK_MARKER = "@@OG-INSTALL-OK";
const INSTALL_ERR_RE = /^@@OG-INSTALL-ERR\b/;

export function buildCliInstallCommand(isWindows: boolean, versionTag: string): string {
  const raw = `https://raw.githubusercontent.com/matrix7095/owlgate/${versionTag}`;
  if (isWindows) {
    return (
      `try { $ErrorActionPreference = "Stop"; ` +
      `$nodeMaj = [int](node -p "process.versions.node.split('.')[0]"); if ($nodeMaj -lt 24) { throw "Node >= 24 required (found $nodeMaj)" }; ` +
      `$r = "$env:LOCALAPPDATA\\owlgate"; $d = "$r\\bin"; $s = "$r\\.staging-$PID-$(Get-Random)"; ` +
      `New-Item -ItemType Directory -Force -Path $s, $d, "$r\\policy" | Out-Null; ` +
      `try { ` +
      `Invoke-WebRequest -UseBasicParsing "${raw}/bin/owlgate.mjs" -OutFile "$s\\owlgate.mjs"; ` +
      `Invoke-WebRequest -UseBasicParsing "${raw}/bin/owlgate.bundle.mjs" -OutFile "$s\\owlgate.bundle.mjs"; ` +
      `Invoke-WebRequest -UseBasicParsing "${raw}/policy/default.yaml" -OutFile "$s\\default.yaml"; ` +
      `Invoke-WebRequest -UseBasicParsing "${raw}/policy/l2-rules.yaml" -OutFile "$s\\l2-rules.yaml"; ` +
      `Move-Item -Force "$s\\default.yaml" "$r\\policy\\default.yaml"; ` +
      `Move-Item -Force "$s\\l2-rules.yaml" "$r\\policy\\l2-rules.yaml"; ` +
      `Move-Item -Force "$s\\owlgate.bundle.mjs" "$d\\owlgate.bundle.mjs"; ` +
      `Move-Item -Force "$s\\owlgate.mjs" "$d\\owlgate.mjs"; ` +
      `Set-Content -Path "$r\\owlgate.cmd" -Value "@echo off\`r\`nnode \`"$d\\owlgate.mjs\`" %*\`r\`n" ` +
      `} finally { Remove-Item -Recurse -Force -ErrorAction SilentlyContinue $s }; ` +
      `Write-Output ("@@OG" + "-INSTALL-OK") } catch { Write-Output ("@@OG" + "-INSTALL-ERR " + $_.Exception.Message) }`
    );
  }
  return (
    `( R="$HOME/.local/share/owlgate"; D="$R/bin"; S="$R/.staging.$$.$RANDOM"; ` +
    `trap 'rm -rf "$S"' EXIT; ` +
    `NODE_BIN=""; for cand in "$(command -v node 2>/dev/null)" $(find "$HOME/.local/orca-server" -maxdepth 4 -name node -type f 2>/dev/null); do ` +
    `[ -n "$cand" ] && [ -x "$cand" ] && "$cand" -e 'process.exit(Number(process.versions.node.split(".")[0])>=24?0:1)' 2>/dev/null && { NODE_BIN="$cand"; break; }; done; ` +
    `[ -n "$NODE_BIN" ] || exit 1; ` +
    `mkdir -p "$S" "$D" "$R/policy" "$HOME/.local/bin" && ` +
    `curl -fsSL "${raw}/bin/owlgate.mjs" -o "$S/owlgate.mjs" && ` +
    `curl -fsSL "${raw}/bin/owlgate.bundle.mjs" -o "$S/owlgate.bundle.mjs" && ` +
    `curl -fsSL "${raw}/policy/default.yaml" -o "$S/default.yaml" && ` +
    `curl -fsSL "${raw}/policy/l2-rules.yaml" -o "$S/l2-rules.yaml" && ` +
    `mv -f "$S/default.yaml" "$R/policy/default.yaml" && ` +
    `mv -f "$S/l2-rules.yaml" "$R/policy/l2-rules.yaml" && ` +
    `mv -f "$S/owlgate.bundle.mjs" "$D/owlgate.bundle.mjs" && ` +
    `mv -f "$S/owlgate.mjs" "$D/owlgate.mjs" && chmod +x "$D/owlgate.mjs" && ` +
    `rm -f "$HOME/.local/bin/owlgate" && ` +
    `printf '#!/bin/sh\\nexec "%s" "%s/owlgate.mjs" "$@"\\n' "$NODE_BIN" "$D" > "$HOME/.local/bin/owlgate" && ` +
    `chmod +x "$HOME/.local/bin/owlgate" ) && printf '%s%s\\n' '@@OG' '-INSTALL-OK' || printf '%s%s %s\\n' '@@OG' '-INSTALL-ERR' "$?"`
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

  const run = await runPairedTerminalCommand(
    orcaBin,
    envName,
    wt,
    "[owlgate · install]",
    buildCliInstallCommand(wt.isWindows, versionTag),
    {
      timeoutMs: opts.timeoutMs ?? 60_000,
      pollIntervalMs: 400,
      isDone: (lines) =>
        lines.some((raw) => {
          const t = cleanTerminalLine(raw).trim();
          return t === INSTALL_OK_MARKER || INSTALL_ERR_RE.test(t);
        }),
    },
  );
  if (run.ok && run.lines.some((raw) => cleanTerminalLine(raw).trim() === INSTALL_OK_MARKER)) {
    return { ok: true, message: `${envName} CLI 已更新至 ${versionTag}` };
  }
  const errLine = run.ok
    ? run.lines.map(cleanTerminalLine).find((l) => INSTALL_ERR_RE.test(l.trim()))
    : undefined;
  return {
    ok: false,
    message: errLine
      ? `${envName} 安装失败：${errLine.trim()}`
      : run.ok
        ? `${envName} 安装超时，请检查网络与 Node >= 24。`
        : run.error,
  };
}
