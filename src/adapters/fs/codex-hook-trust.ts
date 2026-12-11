import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { closeSync, existsSync, openSync, readdirSync, readFileSync, readSync, realpathSync, statSync } from "node:fs";
import { basename, delimiter, dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { isPosixSafeLauncherPath, parseCodexHookTrustState, type CodexHookSlot, type CodexTrustReceipt, type GuidanceHookLauncher } from "../../kernel/guidance.js";

const HOMEBREW_GIT_ROOTS = ["/opt/homebrew", "/usr/local/Homebrew", "/home/linuxbrew/.linuxbrew/Homebrew"] as const;

export const hashCodexHookIdentity = (identity: string): string => `sha256:${createHash("sha256").update(identity).digest("hex")}`;

export function canonicalCodexHooksJsonPath(hooksJsonPath: string): string {
  try { return join(realpathSync(dirname(hooksJsonPath)), basename(hooksJsonPath)); } catch { return hooksJsonPath; }
}

function realFile(p: string): string | null {
  try { const r = realpathSync(p); return statSync(r).isFile() ? r : null; } catch { return null; }
}

function expandCanonicalRoots(roots: readonly string[]): Set<string> {
  const out = new Set<string>();
  for (const r of roots) {
    if (!r || !isAbsolute(r)) continue;
    const norm = resolve(r);
    out.add(norm);
    try { out.add(realpathSync(norm)); } catch {}
  }
  return out;
}

export function defaultTrustedGitRoots(homeDir: string, extraRoots: readonly string[] = []): ReadonlySet<string> {
  return expandCanonicalRoots([
    ...HOMEBREW_GIT_ROOTS,
    join(homeDir, ".nvm"),
    join(homeDir, ".asdf"),
    join(homeDir, ".linuxbrew", "Homebrew"),
    ...extraRoots,
  ]);
}

export function findUntrustedGitRoot(start: string, trustedRoots?: ReadonlySet<string>): string | null {
  for (let dir = resolve(start); ; ) {
    if (existsSync(join(dir, ".git"))) {
      let realDir = dir;
      try { realDir = realpathSync(dir); } catch {}
      if (!trustedRoots?.has(dir) && !trustedRoots?.has(realDir)) return dir;
    }
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

export const findGitRoot = (start: string): string | null => findUntrustedGitRoot(start);

export interface LauncherResolveInput {
  readonly platform: NodeJS.Platform; readonly execPath: string; readonly electron: boolean;
  readonly moduleFile: string; readonly homeDir: string; readonly orcaUserDataDir: string; readonly pathEnv: string | undefined;
  readonly trustedGitRoots?: readonly string[];
}
export type LauncherResolveResult = { readonly ok: true; readonly launcher: GuidanceHookLauncher } | { readonly ok: false; readonly reason: string };

export function resolveGuidanceLauncher(input: LauncherResolveInput): LauncherResolveResult {
  const no = (reason: string): LauncherResolveResult => ({ ok: false, reason });
  if (input.platform === "win32") return no("Auto-trust is not supported on Windows yet");
  const trustedRoots = defaultTrustedGitRoots(input.homeDir, input.trustedGitRoots);
  const interp = realFile(input.execPath);
  if (!interp || !isPosixSafeLauncherPath(interp)) return no("Cannot verify node interpreter path");
  if (findUntrustedGitRoot(dirname(interp), trustedRoots)) return no("node interpreter resides inside a git repository");
  const moduleFile = realFile(input.moduleFile);
  if (!moduleFile) return no("Cannot resolve current owlgate entrypoint");
  const modDir = dirname(moduleFile), modBase = basename(moduleFile);
  const entryCandidate = modBase === "owlgate-worker.bundle.mjs" ? join(modDir, "owlgate.bundle.mjs")
    : (modBase === "owlgate.bundle.mjs" || modBase === "owlgate.mjs") ? moduleFile : null;
  if (!entryCandidate) return no("Cannot resolve current owlgate entrypoint");
  const entry = realFile(entryCandidate);
  if (!entry || !isPosixSafeLauncherPath(entry)) return no("Cannot resolve current owlgate entrypoint");
  const entryDirName = basename(dirname(entry));
  if (entryDirName !== "bin" && entryDirName !== "dist") return no("Cannot resolve current owlgate entrypoint");
  const root = dirname(dirname(entry));
  if (findUntrustedGitRoot(root, trustedRoots)) return no("owlgate entrypoint resides inside a git repository (dev build)");
  const sameDir = (a: string, b: string): boolean => { try { return realpathSync(a) === realpathSync(b); } catch { return false; } };
  const pluginsDir = join(input.orcaUserDataDir, "plugins");
  const isOrcaPlugin = basename(entry) === "owlgate.bundle.mjs" && (sameDir(dirname(root), pluginsDir) || sameDir(dirname(dirname(root)), pluginsDir));
  const isManagedInstall = sameDir(root, join(input.homeDir, ".local", "share", "owlgate"));
  let isGlobalNpm = false;
  if (basename(root) === "owlgate" && basename(dirname(root)) === "node_modules") {
    const matchesInterpPrefix = sameDir(dirname(root), join(dirname(dirname(interp)), "lib", "node_modules"));
    const matchesHomebrewPrefix = [...HOMEBREW_GIT_ROOTS, ...(input.trustedGitRoots ?? [])].some((hb) => {
      let hbReal: string;
      try { hbReal = realpathSync(hb); } catch { return false; }
      return interp.startsWith(`${hbReal}/`) && sameDir(dirname(root), join(hbReal, "lib", "node_modules"));
    });
    if (matchesInterpPrefix || matchesHomebrewPrefix) {
      try { isGlobalNpm = (JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { name?: unknown }).name === "owlgate"; } catch {}
    }
  }
  if (!isOrcaPlugin && !isManagedInstall && !isGlobalNpm) return no("owlgate is not a user-level install (plugin, managed install, or global npm)");
  const git = resolveExecutable(filterTrustedPath(input.pathEnv, trustedRoots), "git", { trustedRoots });
  if (!git) return no("No git executable found outside git repositories");
  const path = [...new Set([dirname(git), "/usr/bin", "/bin"])].join(":");
  if (!path.split(":").every(isPosixSafeLauncherPath)) return no("git path cannot be safely quoted");
  return { ok: true, launcher: { interp, entry, electron: input.electron, path } };
}

export const defaultLauncherInput = (homeDir: string, orcaUserDataDir: string, platform: NodeJS.Platform): LauncherResolveInput => ({
  platform, execPath: process.execPath, electron: Boolean(process.versions["electron"]),
  moduleFile: fileURLToPath(import.meta.url), homeDir, orcaUserDataDir, pathEnv: process.env["PATH"],
});

export function filterTrustedDirs(dirs: readonly string[], trustedRoots?: ReadonlySet<string>): string[] {
  const out: string[] = [], seen = new Set<string>();
  for (const entry of dirs) {
    if (!entry || !isAbsolute(entry)) continue;
    let real: string;
    try { real = realpathSync(entry); } catch { continue; }
    if (findUntrustedGitRoot(entry, trustedRoots) || findUntrustedGitRoot(real, trustedRoots) || seen.has(real)) continue;
    seen.add(real); out.push(entry);
  }
  return out;
}

export const filterTrustedPath = (pathValue: string | undefined, trustedRoots?: ReadonlySet<string>): string[] =>
  filterTrustedDirs((pathValue ?? "").split(delimiter), trustedRoots);

// Return the validated invocation path rather than realpathSync() so multi-call shims
// (mise, volta) keep argv[0] = "codex". Target file, executable bit, and untrusted
// git-root checks still run on the realpath immediately before returning.
export const resolveCodexExecutable = (trustedPath: readonly string[], trustedRoots?: ReadonlySet<string>): string | null =>
  resolveExecutable(trustedPath, "codex", { ...(trustedRoots ? { trustedRoots } : {}), preserveInvocationPath: true });

function resolveExecutable(
  trustedPath: readonly string[],
  name: string,
  opts?: { readonly trustedRoots?: ReadonlySet<string>; readonly preserveInvocationPath?: boolean },
): string | null {
  const trustedRoots = opts?.trustedRoots;
  for (const dir of trustedPath) {
    const candidate = join(dir, name);
    const real = realFile(candidate);
    if (!real || findUntrustedGitRoot(dir, trustedRoots) || findUntrustedGitRoot(dirname(real), trustedRoots)) continue;
    try { if ((statSync(real).mode & 0o111) !== 0) return opts?.preserveInvocationPath ? candidate : real; } catch {}
  }
  return null;
}

function parseSemverTuple(name: string): readonly [number, number, number] | null {
  const m = /^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?/.exec(name);
  return m ? [Number(m[1]), Number(m[2] ?? 0), Number(m[3] ?? 0)] : null;
}

function listNvmNodeBins(homeDir: string): string[] {
  const versionsDir = join(homeDir, ".nvm", "versions", "node");
  let entries: string[];
  try { entries = readdirSync(versionsDir); } catch { return []; }
  return entries
    .map((name) => ({ name, ver: parseSemverTuple(name) }))
    .sort((a, b) => {
      if (a.ver && b.ver) {
        for (let i = 0; i < 3; i += 1) if (a.ver[i] !== b.ver[i]) return b.ver[i]! - a.ver[i]!;
      } else if (a.ver || b.ver) return a.ver ? -1 : 1;
      return b.name.localeCompare(a.name);
    })
    .map((e) => join(versionsDir, e.name, "bin"));
}

export function defaultCodexFallbackDirs(platform: NodeJS.Platform, homeDir: string): string[] {
  if (platform === "win32") return [];
  const userDirs = [
    join(homeDir, ".local", "bin"),
    join(homeDir, ".local", "share", "mise", "shims"),
    join(homeDir, ".volta", "bin"),
    join(homeDir, ".npm-global", "bin"),
    join(homeDir, ".bun", "bin"),
    join(homeDir, ".asdf", "shims"),
    ...listNvmNodeBins(homeDir),
  ];
  if (platform === "darwin") {
    return [
      "/Applications/Codex.app/Contents/Resources",
      join(homeDir, "Applications", "Codex.app", "Contents", "Resources"),
      "/opt/homebrew/bin",
      "/usr/local/bin",
      ...userDirs,
    ];
  }
  return ["/usr/local/bin", "/home/linuxbrew/.linuxbrew/bin", ...userDirs];
}

function findSkippedCodexGitRoot(pathValue: string | undefined, trustedRoots: ReadonlySet<string>): string | null {
  for (const entry of (pathValue ?? "").split(delimiter)) {
    if (!entry || !isAbsolute(entry)) continue;
    const real = realFile(join(entry, "codex"));
    if (!real) continue;
    try { if ((statSync(real).mode & 0o111) === 0) continue; } catch { continue; }
    const gitRoot = findUntrustedGitRoot(entry, trustedRoots) ?? findUntrustedGitRoot(dirname(real), trustedRoots);
    if (gitRoot) return gitRoot;
  }
  return null;
}

const ENV_NODE_SHEBANG_RE = /^#!\s*\/(?:usr\/)?bin\/env\b(?:\s+-\S+)*\s+node(?:\s|$)/;

function isEnvNodeScript(filePath: string): boolean {
  try {
    const fd = openSync(filePath, "r");
    try {
      const buf = Buffer.alloc(256);
      const n = readSync(fd, buf, 0, 256, 0);
      const firstLine = buf.subarray(0, n).toString("utf8").split(/\r?\n/, 1)[0] ?? "";
      return ENV_NODE_SHEBANG_RE.test(firstLine);
    } finally { closeSync(fd); }
  } catch { return false; }
}

function hasUntrustedBinary(dir: string, name: string, trustedRoots: ReadonlySet<string>): boolean {
  const real = realFile(join(dir, name));
  if (!real) return false;
  try { if ((statSync(real).mode & 0o111) === 0) return false; } catch { return false; }
  return findUntrustedGitRoot(dirname(real), trustedRoots) !== null;
}

export interface CodexLaunchSpec {
  readonly codexPath: string;
  readonly trustedPath: readonly string[];
}

export function resolveCodexLaunchSpec(input: {
  readonly pathEnv: string | undefined;
  readonly platform: NodeJS.Platform;
  readonly homeDir: string;
  readonly trustedGitRoots?: readonly string[];
  readonly fallbackDirs?: readonly string[];
}): { readonly ok: true; readonly spec: CodexLaunchSpec } | { readonly ok: false; readonly reason: string } {
  const trustedRoots = defaultTrustedGitRoots(input.homeDir, input.trustedGitRoots);
  const trustedPath = filterTrustedPath(input.pathEnv, trustedRoots);
  const fallbackCandidates = input.fallbackDirs ?? defaultCodexFallbackDirs(input.platform, input.homeDir);
  const trustedFallback = filterTrustedDirs(fallbackCandidates, trustedRoots);
  const searchDirs = filterTrustedDirs([...trustedPath, ...trustedFallback], trustedRoots);
  const codexPath = resolveCodexExecutable(searchDirs, trustedRoots);
  if (!codexPath) {
    const skippedRoot = findSkippedCodexGitRoot(input.pathEnv, trustedRoots);
    return {
      ok: false,
      reason: skippedRoot ? `codex executable not found (skipped candidate inside git repository: ${skippedRoot})` : "codex executable not found",
    };
  }
  const sessionPath = filterTrustedDirs([dirname(codexPath), ...trustedPath, ...trustedFallback], trustedRoots)
    .filter((dir) => !hasUntrustedBinary(dir, "node", trustedRoots));
  const realCodex = realFile(codexPath);
  if (realCodex && isEnvNodeScript(realCodex) && !resolveExecutable(sessionPath, "node", { trustedRoots })) {
    return { ok: false, reason: "trusted node executable not found for Codex launcher" };
  }
  return { ok: true, spec: { codexPath, trustedPath: sessionPath } };
}

export interface CodexRpcSession { request(method: string, params: unknown): Promise<unknown>; close(): void; }

export async function openCodexAppServerSession(opts: {
  readonly codexPath: string; readonly codexHome: string; readonly env: Readonly<Record<string, string | undefined>>; readonly timeoutMs: number;
}): Promise<CodexRpcSession> {
  const child = spawn(opts.codexPath, ["app-server"], {
    cwd: opts.codexHome, env: { ...opts.env, CODEX_HOME: opts.codexHome }, stdio: ["pipe", "pipe", "ignore"], detached: true,
  });
  const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  let nextId = 0, dead: Error | null = null, buf = "";
  const failAll = (err: Error) => { dead ??= err; for (const p of pending.values()) p.reject(err); pending.clear(); };
  const kill = () => { try { if (child.pid) process.kill(-child.pid, "SIGKILL"); } catch { child.kill("SIGKILL"); } };
  const timer = setTimeout(() => { failAll(new Error(`codex app-server timed out (${opts.timeoutMs}ms)`)); kill(); }, opts.timeoutMs);
  timer.unref();
  child.on("error", failAll);
  child.on("close", () => failAll(new Error("codex app-server exited")));
  child.stdin.on("error", failAll);
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk: string) => {
    buf += chunk;
    for (let nl: number; (nl = buf.indexOf("\n")) >= 0; ) {
      const line = buf.slice(0, nl); buf = buf.slice(nl + 1);
      try {
        const msg = JSON.parse(line) as { id?: unknown; result?: unknown; error?: { message?: unknown } };
        const p = typeof msg.id === "number" ? pending.get(msg.id) : undefined;
        if (!p) continue;
        pending.delete(msg.id as number);
        if (msg.error) p.reject(new Error(String(msg.error.message ?? "codex app-server returned an error")));
        else p.resolve(msg.result);
      } catch {}
    }
  });
  const send = (obj: unknown) => child.stdin.write(`${JSON.stringify(obj)}\n`);
  const session: CodexRpcSession = {
    request(method, params) {
      if (dead) return Promise.reject(dead);
      const id = ++nextId;
      return new Promise((resolve, reject) => { pending.set(id, { resolve, reject }); send({ id, method, params }); });
    },
    close() { clearTimeout(timer); kill(); },
  };
  try {
    await session.request("initialize", { clientInfo: { name: "owlgate", version: "1" } });
    send({ method: "initialized" });
  } catch (err) { session.close(); throw err; }
  return session;
}

interface ListedHook { readonly key: string; readonly currentHash: string; readonly trustStatus: string; readonly enabled: boolean; }

async function listHooks(session: CodexRpcSession, cwd: string): Promise<ListedHook[]> {
  const res = (await session.request("hooks/list", { cwds: [cwd] })) as { data?: { hooks?: unknown[] }[] } | null;
  const out: ListedHook[] = [];
  for (const group of res?.data ?? []) {
    for (const h of group.hooks ?? []) {
      const r = h as Record<string, unknown>;
      if (typeof r["key"] !== "string" || typeof r["currentHash"] !== "string" || r["isManaged"] === true) continue;
      out.push({ key: r["key"], currentHash: r["currentHash"], trustStatus: typeof r["trustStatus"] === "string" ? r["trustStatus"] : "", enabled: r["enabled"] !== false });
    }
  }
  return out;
}

export async function grantCodexHookTrust(input: {
  readonly hooksJsonPath: string; readonly codexHome: string; readonly slots: readonly CodexHookSlot[]; readonly openSession: () => Promise<CodexRpcSession>;
}): Promise<CodexTrustReceipt> {
  const canon = canonicalCodexHooksJsonPath(input.hooksJsonPath);
  const expected = input.slots.map((s) => ({ key: `${canon}:${s.trustEvent}:${s.groupIdx}:${s.hookIdx}`, hash: hashCodexHookIdentity(s.identity) }));
  const skipped = (reason: string): CodexTrustReceipt => ({ state: "skipped", reason, confirmed: [], disabled: [], unresolved: [], persistedOnly: [] });
  const classify = <T,>(lookup: ReadonlyMap<string, T>, isDisabled: (v: T | undefined) => boolean, isMatched: (v: T | undefined, hash: string) => boolean) => {
    const matched: string[] = [], disabled: string[] = [], unresolved: string[] = [];
    for (const e of expected) {
      const v = lookup.get(e.key);
      if (isDisabled(v)) disabled.push(e.key);
      else if (isMatched(v, e.hash)) matched.push(e.key);
      else unresolved.push(e.key);
    }
    return { matched, disabled, unresolved };
  };
  let session: CodexRpcSession;
  try { session = await input.openSession(); } catch (err) { return skipped(`Failed to start codex app-server: ${err instanceof Error ? err.message : String(err)}`); }
  let sent = false;
  const configPath = join(input.codexHome, "config.toml");
  try {
    const byKey = new Map((await listHooks(session, input.codexHome)).map((h) => [h.key, h]));
    for (const e of expected) {
      const h = byKey.get(e.key);
      if (!h) return skipped(`Codex did not list OwlGate hook ${e.key}`);
      if (h.currentHash !== e.hash) return skipped(`Codex hook hash does not match OwlGate content: ${e.key}`);
    }
    const disabled = expected.filter((e) => byKey.get(e.key)!.enabled === false).map((e) => e.key);
    const toSend = expected.filter((e) => byKey.get(e.key)!.enabled !== false && byKey.get(e.key)!.trustStatus !== "trusted");
    if (toSend.length > 0) {
      sent = true;
      const res = (await session.request("config/batchWrite", {
        edits: [{ keyPath: "hooks.state", value: Object.fromEntries(toSend.map((e) => [e.key, { trusted_hash: e.hash }])), mergeStrategy: "upsert" }],
        reloadUserConfig: true,
      })) as { filePath?: unknown } | null;
      const relisted = new Map((await listHooks(session, input.codexHome)).map((h) => [h.key, h]));
      const { matched: confirmed, disabled: reDisabled, unresolved } = classify(relisted, (h) => h?.enabled === false, (h, hash) => Boolean(h && h.currentHash === hash && h.trustStatus === "trusted"));
      return {
        state: unresolved.length === 0 ? "granted" : "unconfirmed",
        ...(unresolved.length > 0 ? { reason: "Some hooks were not trusted on re-check" } : {}),
        configPath: typeof res?.filePath === "string" ? res.filePath : configPath,
        confirmed, disabled: reDisabled, unresolved, persistedOnly: [],
      };
    }
    return { state: "unchanged", configPath, confirmed: expected.filter((e) => !disabled.includes(e.key)).map((e) => e.key), disabled, unresolved: [], persistedOnly: [] };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (!sent) return skipped(msg);
    let state: ReadonlyMap<string, { enabled?: boolean; trustedHash?: string }> = new Map();
    try { state = parseCodexHookTrustState(readFileSync(configPath, "utf8")); } catch {}
    const { matched: persistedOnly, disabled, unresolved } = classify(state, (st) => st?.enabled === false, (st, hash) => st?.trustedHash === hash);
    return { state: "unconfirmed", reason: msg, configPath, confirmed: [], disabled, unresolved, persistedOnly };
  } finally { session.close(); }
}
