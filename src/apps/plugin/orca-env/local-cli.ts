import { execFile, spawn } from "node:child_process";
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { resolveOrcaCliBin } from "../../../adapters/orca-cli/index.js";
import { compareSemver, isPlainObject } from "../../../kernel/utils.js";
import {
  parseInstalledOwlGatePlugin, parsePluginUpdateOutcome,
  type InstalledOwlGatePlugin, type PluginUpdateOutcome,
} from "../worker/cli-auto-update.js";
import { activeExecControllers, envState, normalizeWinPath, resolvePluginRoot } from "./state.js";
import {
  DNS_RESULT_ORDER_FLAG, HAPPY_EYEBALLS_TIMEOUT_FLAG, ORCA_PLUGINS_DIR_RE, RELEASE_TAG_RE,
  UNIX_SHIM_MARKER, WIN_SHIM_MARKER, type RunOrcaJsonFn,
} from "./types.js";

const localShimDir = (homeDir: string, platform: NodeJS.Platform): string => platform === "win32" ? join(process.env["LOCALAPPDATA"] ?? join(homeDir, "AppData", "Local"), "owlgate") : join(homeDir, ".local", "bin");
const localShimPath = (homeDir: string, platform: NodeJS.Platform): string => join(localShimDir(homeDir, platform), platform === "win32" ? "owlgate.cmd" : "owlgate");

export function withHappyEyeballsEnv(baseEnv: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const existing = baseEnv["NODE_OPTIONS"]?.trim() ?? "";
  return /(?:^|\s)--network-family-autoselection-attempt-timeout(?:=|\s|$)/.test(existing)
    ? baseEnv
    : { ...baseEnv, NODE_OPTIONS: existing ? `${existing} ${HAPPY_EYEBALLS_TIMEOUT_FLAG}` : HAPPY_EYEBALLS_TIMEOUT_FLAG };
}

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
      const rows: unknown = await res.json();
      if (!Array.isArray(rows)) return { ok: false, error: "Invalid GitHub response format." };
      for (const row of rows) {
        if (!isPlainObject(row)) continue;
        const tag = typeof row["name"] === "string" ? row["name"].trim() : typeof row["ref"] === "string" ? row["ref"].replace(/^refs\/tags\//, "").trim() : "";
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
    const code = isPlainObject(err) ? err["code"] : undefined;
    return code === "ENOENT" ? { exists: false, managed: true } : { exists: true, managed: false };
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
    const tmpPath = join(localShimDir(homeDir, platform), `.owlgate-shim-${process.pid}-${Math.random().toString(36).slice(2, 10)}`);
    try {
      if (isWin) writeFileSync(tmpPath, desired, "utf8");
      else { writeFileSync(tmpPath, desired, { encoding: "utf8", mode: 0o755 }); chmodSync(tmpPath, 0o755); }
      renameSync(tmpPath, shimPath);
    } catch (writeErr) {
      try { rmSync(tmpPath, { force: true }); } catch {}
      throw writeErr;
    }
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
    const raw = await runJson(orcaBin, ["agent", "installed"], 10_000);
    const result = isPlainObject(raw["result"]) ? raw["result"] : null;
    const agents = result && Array.isArray(result["agents"]) ? result["agents"] : null;
    return raw["ok"] && agents
      ? agents
          .filter((a): a is { readonly id: string; readonly name: string } => isPlainObject(a) && typeof a["id"] === "string" && typeof a["name"] === "string" && a["id"].trim().length > 0)
          .map((a) => ({ id: a.id.trim(), name: a.name.trim() || a.id.trim() }))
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

export function execFileAsync(file: string, args: readonly string[], opts: { readonly encoding: "utf8"; readonly timeout: number }): Promise<{ readonly stdout: string; readonly stderr: string }> {
  const spec = resolveOrcaExecSpec(file, args);
  const controller = new AbortController();
  const entry = { controller, epoch: envState.syncTerminalEpoch };
  activeExecControllers.add(entry);
  return new Promise((res, rej) => {
    let settled = false;
    let killTimer: ReturnType<typeof setTimeout> | null = null;
    let settleTimer: ReturnType<typeof setTimeout> | null = null;
    const clearWatchdogs = () => {
      if (killTimer !== null) { clearTimeout(killTimer); killTimer = null; }
      if (settleTimer !== null) { clearTimeout(settleTimer); settleTimer = null; }
    };
    const finish = (err: unknown, stdout?: string, stderr?: string) => {
      if (settled) return;
      settled = true;
      clearWatchdogs();
      activeExecControllers.delete(entry);
      if (err) {
        const enriched = err as Error & { stdout?: string; stderr?: string };
        if (enriched.stdout === undefined && stdout) enriched.stdout = String(stdout);
        if (enriched.stderr === undefined && stderr) enriched.stderr = String(stderr);
        rej(enriched);
      } else res({ stdout: String(stdout ?? ""), stderr: String(stderr ?? "") });
    };
    const child = execFile(spec.file, [...spec.args], { maxBuffer: 16 * 1024 * 1024, env: spec.env, signal: controller.signal, windowsHide: true, ...opts }, (err, stdout, stderr) => {
      finish(err, stdout, stderr);
    });
    if (Number.isFinite(opts.timeout) && opts.timeout > 0) {
      const hardKill = () => { try { child.kill(process.platform === "win32" ? undefined : "SIGKILL"); } catch {} };
      killTimer = setTimeout(() => { if (!settled) hardKill(); }, opts.timeout + 1_500);
      killTimer.unref?.();
      settleTimer = setTimeout(() => {
        if (settled) return;
        try { child.stdout?.destroy(); child.stderr?.destroy(); } catch {}
        hardKill();
        finish(Object.assign(new Error(`Command timed out after ${opts.timeout}ms`), { killed: true, code: "ETIMEDOUT", signal: "SIGKILL" }));
      }, opts.timeout + 3_000);
      settleTimer.unref?.();
    }
    child.stdin?.end();
  });
}

export const isExecTimeoutError = (err: unknown): boolean => {
  if (!err || typeof err !== "object") return false;
  const e = err as { killed?: boolean; signal?: string | null; code?: string | number | null };
  return Boolean(e.killed || e.code === "ETIMEDOUT" || e.signal === "SIGTERM" || e.signal === "SIGKILL");
};

export const isTimeoutErrorDetail = (err: unknown): boolean =>
  isExecTimeoutError(err) || /\b(?:timed?\s*out|etimedout)\b/i.test(extractExecErrorDetail(err));

export function sanitizeExecMessage(message: string): string {
  const firstLine = message.split(/\r?\n/)[0]?.trim() ?? "";
  if (!firstLine) return "";
  const redacted = firstLine.replace(firstLine.startsWith("Command failed:") ? /(--(?:text|command)\s+)\S+/g : /(--(?:text|command)\s+)\S{80,}/g, "$1<omitted>");
  return redacted.length > 240 ? `${redacted.slice(0, 237)}...` : redacted;
}

export function extractExecErrorDetail(err: unknown): string {
  if (!err || typeof err !== "object") return String(err);
  const e = err as { message?: string; stderr?: string | Buffer; stdout?: string | Buffer; killed?: boolean; signal?: string | null; code?: string | number | null };
  const s = (v?: string | Buffer) => (typeof v === "string" ? v.trim() : Buffer.isBuffer(v) ? v.toString("utf8").trim() : "");
  const out = s(e.stdout);
  if (out.startsWith("{")) {
    try {
      const p: unknown = JSON.parse(out);
      if (isPlainObject(p)) {
        const pe = p["error"];
        if (typeof pe === "string" && pe) return pe;
        if (isPlainObject(pe) && typeof pe["message"] === "string") {
          return typeof pe["code"] === "string" && pe["code"] ? `${pe["message"]} (${pe["code"]})` : pe["message"];
        }
      }
    } catch {}
  }
  const first = s(e.stderr).split(/\r?\n/).find((l) => l.trim().length > 0);
  if (first) return sanitizeExecMessage(first);
  if (isExecTimeoutError(e)) return `Command timed out (${e.signal ?? (typeof e.code === "string" ? e.code : "timeout")})`;
  return sanitizeExecMessage(typeof e.message === "string" ? e.message : "") || String(err);
}

export const runOrcaJsonAsync = async (orcaBin: string, args: readonly string[], timeoutMs: number): Promise<Record<string, unknown>> =>
  JSON.parse((await execFileAsync(orcaBin, [...args, "--json"], { encoding: "utf8", timeout: timeoutMs })).stdout) as Record<string, unknown>;

function execOrcaUnboundAsync(
  file: string,
  args: readonly string[],
  timeoutMs: number,
): Promise<{ readonly exitCode: number; readonly stdout: string; readonly stderr: string }> {
  const spec = resolveOrcaExecSpec(file, args);
  return new Promise((res) => {
    const child = execFile(spec.file, [...spec.args], { encoding: "utf8", maxBuffer: 4 * 1024 * 1024, env: spec.env, timeout: timeoutMs, windowsHide: true }, (err, stdout, stderr) => {
      const code = err && typeof (err as { code?: unknown }).code === "number"
        ? ((err as { code: number }).code)
        : err ? 1 : 0;
      res({ exitCode: code, stdout: String(stdout ?? ""), stderr: String(stderr ?? (err && !stdout ? err.message : "")) });
    });
    child.stdin?.end();
  });
}

export async function inspectLocalOwlGatePluginAsync(orcaBin = resolveOrcaCliBin()): Promise<InstalledOwlGatePlugin | null> {
  try {
    const res = await execOrcaUnboundAsync(orcaBin, ["plugin", "list", "--environment", "local", "--json"], 8_000);
    if (res.exitCode !== 0 || !res.stdout.trim().startsWith("{")) return null;
    const parsed: unknown = JSON.parse(res.stdout);
    if (!isPlainObject(parsed) || parsed["ok"] === false) return null;
    return parseInstalledOwlGatePlugin(parsed);
  } catch {
    return null;
  }
}

export async function updateLocalOwlGatePluginAsync(
  pluginKey: string,
  orcaBin = resolveOrcaCliBin(),
): Promise<PluginUpdateOutcome> {
  const cleanKey = pluginKey.trim();
  const res = await execOrcaUnboundAsync(orcaBin, ["plugin", "update", cleanKey, "--environment", "local", "--json"], 60_000);
  return parsePluginUpdateOutcome(res.exitCode, res.stdout, res.stderr, cleanKey);
}
