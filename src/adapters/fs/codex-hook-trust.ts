import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { basename, delimiter, dirname, isAbsolute, join, sep } from "node:path";
import { fileURLToPath } from "node:url";
import {
  isPosixSafeLauncherPath,
  parseCodexHookTrustState,
  type CodexHookSlot,
  type CodexTrustReceipt,
  type GuidanceHookLauncher,
} from "../../kernel/guidance.js";

export function hashCodexHookIdentity(identity: string): string {
  return `sha256:${createHash("sha256").update(identity).digest("hex")}`;
}

/** The hooks.json path Codex uses in trust keys: realpath of its directory plus the file name. */
export function canonicalCodexHooksJsonPath(hooksJsonPath: string): string {
  try {
    return join(realpathSync(dirname(hooksJsonPath)), basename(hooksJsonPath));
  } catch {
    return hooksJsonPath;
  }
}

function realFile(p: string): string | null {
  try {
    const r = realpathSync(p);
    return statSync(r).isFile() ? r : null;
  } catch {
    return null;
  }
}

function isWithin(child: string, parent: string): boolean {
  return child === parent || child.startsWith(parent.endsWith(sep) ? parent : parent + sep);
}

/** Nearest directory at or above `start` holding a `.git` entry (a checkout or worktree), if any. */
export function findGitRoot(start: string): string | null {
  let dir = start;
  for (;;) {
    if (existsSync(join(dir, ".git"))) return dir;
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

export interface LauncherResolveInput {
  readonly platform: NodeJS.Platform;
  readonly execPath: string;
  readonly electron: boolean;
  /** File of the OwlGate code that is running (`import.meta.url` path). */
  readonly moduleFile: string;
  readonly homeDir: string;
  readonly orcaUserDataDir: string;
  /** Caller PATH and cwd: git for the reminder is resolved from PATH outside the caller's checkout. */
  readonly pathEnv: string | undefined;
  readonly cwd: string;
}

export type LauncherResolveResult =
  | { readonly ok: true; readonly launcher: GuidanceHookLauncher }
  | { readonly ok: false; readonly reason: string };

/**
 * Pin a Codex hook to the interpreter and OwlGate entry of an installation fit for user-wide trust:
 * an installed Orca plugin, the managed `~/.local/share/owlgate` install, or a global npm install.
 * Checkouts, dev plugins, project-local installs and Windows are refused (manual `/hooks` remains).
 */
export function resolveGuidanceLauncher(input: LauncherResolveInput): LauncherResolveResult {
  const no = (reason: string): LauncherResolveResult => ({ ok: false, reason });
  if (input.platform === "win32") return no("Windows 暂不支持自动信任");

  const interp = realFile(input.execPath);
  if (!interp || !isPosixSafeLauncherPath(interp)) return no("无法确认 node 解释器路径");
  if (findGitRoot(dirname(interp))) return no("node 解释器位于代码仓库内");

  const moduleFile = realFile(input.moduleFile);
  if (!moduleFile) return no("无法确定本次运行的 owlgate 入口");
  const modDir = dirname(moduleFile);
  const modBase = basename(moduleFile);
  let entryCandidate: string;
  if (modBase === "owlgate-worker.bundle.mjs") entryCandidate = join(modDir, "owlgate.bundle.mjs");
  else if (modBase === "owlgate.bundle.mjs" || modBase === "owlgate.mjs") entryCandidate = moduleFile;
  else return no("无法确定本次运行的 owlgate 入口");
  const entry = realFile(entryCandidate);
  if (!entry || !isPosixSafeLauncherPath(entry)) return no("无法确定本次运行的 owlgate 入口");
  const entryDirName = basename(dirname(entry));
  if (entryDirName !== "bin" && entryDirName !== "dist") return no("无法确定本次运行的 owlgate 入口");

  const root = dirname(dirname(entry));
  if (findGitRoot(root)) return no("owlgate 入口位于代码仓库内（开发版本）");

  const sameDir = (a: string, b: string): boolean => {
    try {
      return realpathSync(a) === realpathSync(b);
    } catch {
      return false;
    }
  };
  const isOrcaPlugin =
    basename(entry) === "owlgate.bundle.mjs" && sameDir(dirname(root), join(input.orcaUserDataDir, "plugins"));
  const isManagedInstall = sameDir(root, join(input.homeDir, ".local", "share", "owlgate"));
  const isGlobalNpm = (() => {
    if (basename(root) !== "owlgate" || basename(dirname(root)) !== "node_modules") return false;
    if (!sameDir(dirname(root), join(dirname(dirname(interp)), "lib", "node_modules"))) return false;
    try {
      const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { name?: unknown };
      return pkg.name === "owlgate";
    } catch {
      return false;
    }
  })();
  if (!isOrcaPlugin && !isManagedInstall && !isGlobalNpm) return no("owlgate 不是用户级安装（插件、托管安装或 npm 全局）");

  const git = resolveExecutable(filterTrustedPath(input.pathEnv, input.cwd), input.cwd, "git");
  if (!git) return no("未找到仓库外的 git");
  const path = [...new Set([dirname(git), "/usr/bin", "/bin"])].join(":");
  if (!path.split(":").every((d) => isPosixSafeLauncherPath(d))) return no("git 路径无法安全引用");

  return { ok: true, launcher: { interp, entry, electron: input.electron, path } };
}

export function defaultLauncherInput(homeDir: string, orcaUserDataDir: string, platform: NodeJS.Platform): LauncherResolveInput {
  return {
    platform,
    execPath: process.execPath,
    electron: Boolean(process.versions["electron"]),
    moduleFile: fileURLToPath(import.meta.url),
    homeDir,
    orcaUserDataDir,
    pathEnv: process.env["PATH"],
    cwd: process.cwd(),
  };
}

/** PATH entries that are absolute and not inside the caller's checkout (also after realpath). */
export function filterTrustedPath(pathValue: string | undefined, cwd: string): string[] {
  const repo = findGitRoot(cwd);
  const out: string[] = [];
  const seen = new Set<string>();
  for (const entry of (pathValue ?? "").split(delimiter)) {
    if (!entry || !isAbsolute(entry)) continue;
    let real: string;
    try {
      real = realpathSync(entry);
    } catch {
      continue;
    }
    if (repo && (isWithin(entry, repo) || isWithin(real, repo))) continue;
    if (seen.has(real)) continue;
    seen.add(real);
    out.push(entry);
  }
  return out;
}

export function resolveCodexExecutable(trustedPath: readonly string[], cwd: string): string | null {
  return resolveExecutable(trustedPath, cwd, "codex");
}

function resolveExecutable(trustedPath: readonly string[], cwd: string, name: string): string | null {
  const repo = findGitRoot(cwd);
  for (const dir of trustedPath) {
    const real = realFile(join(dir, name));
    if (!real) continue;
    if (repo && isWithin(real, repo)) continue;
    try {
      if ((statSync(real).mode & 0o111) === 0) continue;
    } catch {
      continue;
    }
    return real;
  }
  return null;
}

export interface CodexRpcSession {
  request(method: string, params: unknown): Promise<unknown>;
  close(): void;
}

/** JSON-RPC over stdio with `codex app-server` (the API Codex's own `/hooks` trust uses). */
export async function openCodexAppServerSession(opts: {
  readonly codexPath: string;
  readonly codexHome: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly timeoutMs: number;
}): Promise<CodexRpcSession> {
  const child = spawn(opts.codexPath, ["app-server"], {
    cwd: opts.codexHome,
    env: { ...opts.env, CODEX_HOME: opts.codexHome },
    stdio: ["pipe", "pipe", "ignore"],
    detached: true,
  });
  const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  let nextId = 0;
  let dead: Error | null = null;
  const failAll = (err: Error) => {
    dead ??= err;
    for (const p of pending.values()) p.reject(err);
    pending.clear();
  };
  const kill = () => {
    try {
      if (child.pid) process.kill(-child.pid, "SIGKILL");
    } catch {
      child.kill("SIGKILL");
    }
  };
  const timer = setTimeout(() => {
    failAll(new Error(`codex app-server 超时（${opts.timeoutMs}ms）`));
    kill();
  }, opts.timeoutMs);
  timer.unref();
  child.on("error", (e) => failAll(e));
  child.on("close", () => failAll(new Error("codex app-server 已退出")));
  child.stdin.on("error", (e) => failAll(e));
  let buf = "";
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk: string) => {
    buf += chunk;
    let nl: number;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, nl);
      buf = buf.slice(nl + 1);
      let msg: { id?: unknown; result?: unknown; error?: { message?: unknown } };
      try {
        msg = JSON.parse(line) as typeof msg;
      } catch {
        continue;
      }
      if (typeof msg.id !== "number") continue;
      const p = pending.get(msg.id);
      if (!p) continue;
      pending.delete(msg.id);
      if (msg.error) p.reject(new Error(String(msg.error.message ?? "codex app-server 返回错误")));
      else p.resolve(msg.result);
    }
  });
  const send = (obj: unknown) => child.stdin.write(`${JSON.stringify(obj)}\n`);
  const session: CodexRpcSession = {
    request(method, params) {
      if (dead) return Promise.reject(dead);
      const id = ++nextId;
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        send({ id, method, params });
      });
    },
    close() {
      clearTimeout(timer);
      kill();
    },
  };
  try {
    await session.request("initialize", { clientInfo: { name: "owlgate", version: "1" } });
    send({ method: "initialized" });
  } catch (err) {
    session.close();
    throw err;
  }
  return session;
}

interface ListedHook {
  readonly key: string;
  readonly currentHash: string;
  readonly trustStatus: string;
  readonly enabled: boolean;
}

async function listHooks(session: CodexRpcSession, cwd: string): Promise<ListedHook[]> {
  const res = (await session.request("hooks/list", { cwds: [cwd] })) as { data?: { hooks?: unknown[] }[] } | null;
  const out: ListedHook[] = [];
  for (const group of res?.data ?? []) {
    for (const h of group.hooks ?? []) {
      const r = h as Record<string, unknown>;
      if (typeof r["key"] !== "string" || typeof r["currentHash"] !== "string") continue;
      if (r["isManaged"] === true) continue;
      out.push({
        key: r["key"],
        currentHash: r["currentHash"],
        trustStatus: typeof r["trustStatus"] === "string" ? r["trustStatus"] : "",
        enabled: r["enabled"] !== false,
      });
    }
  }
  return out;
}

/**
 * Ask Codex to trust exactly the slots this install wrote. Codex computes, writes and verifies the
 * `[hooks.state]` entries itself (`hooks/list` + `config/batchWrite`), as Orca does; OwlGate never
 * edits config.toml. Only slots whose Codex hash equals the hash of what OwlGate wrote are touched.
 */
export async function grantCodexHookTrust(input: {
  readonly hooksJsonPath: string;
  readonly codexHome: string;
  readonly slots: readonly CodexHookSlot[];
  readonly openSession: () => Promise<CodexRpcSession>;
}): Promise<CodexTrustReceipt> {
  const canon = canonicalCodexHooksJsonPath(input.hooksJsonPath);
  const expected = input.slots.map((s) => ({
    key: `${canon}:${s.trustEvent}:${s.groupIdx}:${s.hookIdx}`,
    hash: hashCodexHookIdentity(s.identity),
  }));
  const empty = { confirmed: [], disabled: [], unresolved: [], persistedOnly: [] };
  const skipped = (reason: string): CodexTrustReceipt => ({ state: "skipped", reason, ...empty });

  let session: CodexRpcSession;
  try {
    session = await input.openSession();
  } catch (err) {
    return skipped(`无法启动 codex app-server：${err instanceof Error ? err.message : String(err)}`);
  }
  let sent = false;
  const configPath = join(input.codexHome, "config.toml");
  try {
    const listed = await listHooks(session, input.codexHome);
    const byKey = new Map(listed.map((h) => [h.key, h]));
    for (const e of expected) {
      const h = byKey.get(e.key);
      if (!h) return skipped(`Codex 未列出 OwlGate 写入的钩子 ${e.key}`);
      if (h.currentHash !== e.hash) return skipped(`Codex 计算的钩子哈希与 OwlGate 写入的内容不一致：${e.key}`);
    }
    const disabled = expected.filter((e) => byKey.get(e.key)!.enabled === false).map((e) => e.key);
    const toSend = expected.filter((e) => byKey.get(e.key)!.enabled !== false && byKey.get(e.key)!.trustStatus !== "trusted");
    if (toSend.length > 0) {
      sent = true;
      const res = (await session.request("config/batchWrite", {
        edits: [
          {
            keyPath: "hooks.state",
            value: Object.fromEntries(toSend.map((e) => [e.key, { trusted_hash: e.hash }])),
            mergeStrategy: "upsert",
          },
        ],
        reloadUserConfig: true,
      })) as { filePath?: unknown } | null;
      const fp = res?.filePath;
      const relisted = new Map((await listHooks(session, input.codexHome)).map((h) => [h.key, h]));
      const confirmed: string[] = [];
      const reDisabled: string[] = [];
      const unresolved: string[] = [];
      for (const e of expected) {
        const h = relisted.get(e.key);
        if (h?.enabled === false) reDisabled.push(e.key);
        else if (h && h.currentHash === e.hash && h.trustStatus === "trusted") confirmed.push(e.key);
        else unresolved.push(e.key);
      }
      return {
        state: unresolved.length === 0 ? "granted" : "unconfirmed",
        ...(unresolved.length > 0 ? { reason: "复查时部分钩子未处于信任状态" } : {}),
        configPath: typeof fp === "string" ? fp : configPath,
        confirmed,
        disabled: reDisabled,
        unresolved,
        persistedOnly: [],
      };
    }
    return {
      state: "unchanged",
      configPath,
      confirmed: expected.filter((e) => !disabled.includes(e.key)).map((e) => e.key),
      disabled,
      unresolved: [],
      persistedOnly: [],
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (!sent) return skipped(msg);
    // The write may or may not have landed: report only what the file proves.
    let state: ReadonlyMap<string, { enabled?: boolean; trustedHash?: string }> = new Map();
    try {
      state = parseCodexHookTrustState(readFileSync(configPath, "utf8"));
    } catch {
      // unreadable: everything stays unresolved
    }
    const persistedOnly: string[] = [];
    const disabled: string[] = [];
    const unresolved: string[] = [];
    for (const e of expected) {
      const st = state.get(e.key);
      if (st?.enabled === false) disabled.push(e.key);
      else if (st?.trustedHash === e.hash) persistedOnly.push(e.key);
      else unresolved.push(e.key);
    }
    return { state: "unconfirmed", reason: msg, configPath, confirmed: [], disabled, unresolved, persistedOnly };
  } finally {
    session.close();
  }
}
