import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { basename, delimiter, dirname, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  isPosixSafeLauncherPath,
  parseCodexHookTrustState,
  type CodexHookSlot,
  type CodexTrustReceipt,
  type GuidanceHookLauncher,
} from "../../kernel/guidance.js";

export const hashCodexHookIdentity = (identity: string): string =>
  `sha256:${createHash("sha256").update(identity).digest("hex")}`;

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

export function findGitRoot(start: string): string | null {
  for (let dir = start; ; ) {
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
  /** Caller PATH: git for the reminder is resolved from it, outside every checkout. */
  readonly pathEnv: string | undefined;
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
  let isGlobalNpm = false;
  if (
    basename(root) === "owlgate" &&
    basename(dirname(root)) === "node_modules" &&
    sameDir(dirname(root), join(dirname(dirname(interp)), "lib", "node_modules"))
  ) {
    try {
      isGlobalNpm = (JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { name?: unknown }).name === "owlgate";
    } catch {
    }
  }
  if (!isOrcaPlugin && !isManagedInstall && !isGlobalNpm) {
    return no("owlgate 不是用户级安装（插件、托管安装或 npm 全局）");
  }

  const git = resolveExecutable(filterTrustedPath(input.pathEnv), "git");
  if (!git) return no("未找到仓库外的 git");
  const path = [...new Set([dirname(git), "/usr/bin", "/bin"])].join(":");
  if (!path.split(":").every(isPosixSafeLauncherPath)) return no("git 路径无法安全引用");

  return { ok: true, launcher: { interp, entry, electron: input.electron, path } };
}

export const defaultLauncherInput = (
  homeDir: string,
  orcaUserDataDir: string,
  platform: NodeJS.Platform,
): LauncherResolveInput => ({
  platform,
  execPath: process.execPath,
  electron: Boolean(process.versions["electron"]),
  moduleFile: fileURLToPath(import.meta.url),
  homeDir,
  orcaUserDataDir,
  pathEnv: process.env["PATH"],
});

export function filterTrustedPath(pathValue: string | undefined): string[] {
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
    if (findGitRoot(entry) || findGitRoot(real) || seen.has(real)) continue;
    seen.add(real);
    out.push(entry);
  }
  return out;
}

export const resolveCodexExecutable = (trustedPath: readonly string[]): string | null =>
  resolveExecutable(trustedPath, "codex");

function resolveExecutable(trustedPath: readonly string[], name: string): string | null {
  for (const dir of trustedPath) {
    const real = realFile(join(dir, name));
    if (!real || findGitRoot(dirname(real))) continue;
    try {
      if ((statSync(real).mode & 0o111) !== 0) return real;
    } catch {
    }
  }
  return null;
}

export interface CodexRpcSession {
  request(method: string, params: unknown): Promise<unknown>;
  close(): void;
}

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
  child.on("error", failAll);
  child.on("close", () => failAll(new Error("codex app-server 已退出")));
  child.stdin.on("error", failAll);
  let buf = "";
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk: string) => {
    buf += chunk;
    for (let nl: number; (nl = buf.indexOf("\n")) >= 0; ) {
      const line = buf.slice(0, nl);
      buf = buf.slice(nl + 1);
      try {
        const msg = JSON.parse(line) as { id?: unknown; result?: unknown; error?: { message?: unknown } };
        if (typeof msg.id !== "number") continue;
        const p = pending.get(msg.id);
        if (!p) continue;
        pending.delete(msg.id);
        if (msg.error) p.reject(new Error(String(msg.error.message ?? "codex app-server 返回错误")));
        else p.resolve(msg.result);
      } catch {
      }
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
  const classify = <T,>(
    lookup: ReadonlyMap<string, T>,
    isDisabled: (v: T | undefined) => boolean,
    isMatched: (v: T | undefined, hash: string) => boolean,
  ) => {
    const matched: string[] = [];
    const disabled: string[] = [];
    const unresolved: string[] = [];
    for (const e of expected) {
      const v = lookup.get(e.key);
      if (isDisabled(v)) disabled.push(e.key);
      else if (isMatched(v, e.hash)) matched.push(e.key);
      else unresolved.push(e.key);
    }
    return { matched, disabled, unresolved };
  };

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
    const toSend = expected.filter(
      (e) => byKey.get(e.key)!.enabled !== false && byKey.get(e.key)!.trustStatus !== "trusted",
    );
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
      const relisted = new Map((await listHooks(session, input.codexHome)).map((h) => [h.key, h]));
      const { matched: confirmed, disabled: reDisabled, unresolved } = classify(
        relisted,
        (h) => h?.enabled === false,
        (h, hash) => Boolean(h && h.currentHash === hash && h.trustStatus === "trusted"),
      );
      return {
        state: unresolved.length === 0 ? "granted" : "unconfirmed",
        ...(unresolved.length > 0 ? { reason: "复查时部分钩子未处于信任状态" } : {}),
        configPath: typeof res?.filePath === "string" ? res.filePath : configPath,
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
    let state: ReadonlyMap<string, { enabled?: boolean; trustedHash?: string }> = new Map();
    try {
      state = parseCodexHookTrustState(readFileSync(configPath, "utf8"));
    } catch {
    }
    const { matched: persistedOnly, disabled, unresolved } = classify(
      state,
      (st) => st?.enabled === false,
      (st, hash) => st?.trustedHash === hash,
    );
    return { state: "unconfirmed", reason: msg, configPath, confirmed: [], disabled, unresolved, persistedOnly };
  } finally {
    session.close();
  }
}
