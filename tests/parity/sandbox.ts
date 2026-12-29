import { execFileSync, fork, spawn, spawnSync, type ChildProcess } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, readlinkSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { canonicalizer, RANDOM_ID } from "./compare.js";
import { closeAllTerminals } from "./fakes/terminals.mjs";

const FAKES = join(import.meta.dirname, "fakes");
const CLI = "bin/owlgate.mjs", BUNDLE = "bin/owlgate.bundle.mjs", WORKER = "bin/owlgate-worker.bundle.mjs";
const FIXED_DATE = "2026-01-01T00:00:00Z";
const STEP_TIMEOUT_MS = 60_000;

/** A directory laid out like an installed OwlGate. */
export type Build = string;
export interface RemoteBuilds { readonly [version: string]: Build }

export interface HostProfile {
  readonly agents?: readonly object[]; readonly models?: Readonly<Record<string, readonly object[]>>; readonly rateLimits?: object;
  readonly worktrees?: readonly object[]; readonly projects?: readonly object[]; readonly worktreeAgents?: readonly object[]; readonly plugins?: readonly object[];
}
export interface WorkerAnswer {
  readonly answer?: object | string; readonly start?: "failed" | "unknown" | "mail"; readonly outcome?: string; readonly question?: string;
  readonly receipt?: Readonly<Record<string, unknown>>;
  readonly duringCli?: readonly (readonly string[])[]; readonly duringSql?: string; readonly duringShell?: string;
}
export interface OrcaScript {
  readonly version: string; readonly hosts: Readonly<Record<string, HostProfile>>; readonly answers: Readonly<Record<string, readonly WorkerAnswer[]>>;
  readonly supervised?: boolean;
  readonly unreachable?: readonly string[]; readonly foreignMessages?: readonly object[]; readonly garbled?: string;
}
export interface HttpRule { readonly method?: string; readonly url: string; readonly status?: number; readonly hangs?: boolean; readonly body?: unknown; readonly headers?: Record<string, string> }
export interface StepResult { readonly exit: number | null; readonly out: any; readonly err: string }

const model = (id: string, efforts = ["low", "medium", "high", "xhigh"]) => ({ id, resolvedModel: id, efforts: efforts.map((value) => ({ value })) });
const DEFAULT_HOST: HostProfile = {
  agents: [{ id: "claude", name: "Claude" }, { id: "codex", name: "Codex" }],
  models: { claude: [model("claude-opus-5-5"), model("claude-sonnet-5-6")], codex: [model("gpt-6.2-astra"), model("gpt-6.2-mini", ["low", "medium"])] },
  rateLimits: { claude: { provider: "claude", status: "ok", session: { usedPercent: 20, windowMinutes: 300 }, weekly: { usedPercent: 35, windowMinutes: 10_080 } }, codex: { provider: "codex", status: "ok", session: { usedPercent: 10, windowMinutes: 300 }, weekly: { usedPercent: 40, windowMinutes: 10_080 } } },
  worktreeAgents: [{ agent: "claude", state: "working" }],
};

/** Calls that change something outside OwlGate. Their order and number matter. Other calls are reads, and only their set matters. */
const ORCA_EFFECTS = /^(orchestration (worker-start|worker-stop|worker-release|worker-keep-open|send)|terminal rename|worktree (set|activate)|plugin update)$/;

const lines = (path: string): any[] => (existsSync(path) ? readFileSync(path, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
const unique = (items: readonly unknown[]) => [...new Set(items.map((i) => JSON.stringify(i)))].sort().map((s) => JSON.parse(s) as unknown);

export class Sandbox {
  readonly repo: string;
  readonly startedAt = Date.now();
  readonly #log: object[] = [];
  readonly #seen = new Map<string, number>();
  readonly #remotes = new Set<string>();
  readonly #random: string[] = [];
  #randomHistory = false;
  #script: OrcaScript = { version: "1.4.316", hosts: { local: DEFAULT_HOST }, answers: {} };
  #plugin: { child: ChildProcess; pending: Map<number, (m: { value?: unknown; error?: string }) => void> } | null = null;
  #calls = 0;
  clockOffsetMs = 0;
  env: Record<string, string> = {};

  constructor(readonly box: string, readonly build: Build, readonly remoteBuilds: RemoteBuilds, readonly samples: Build) {
    this.repo = join(box, "work", "repo");
    mkdirSync(this.repo, { recursive: true });
    cpSync(build, join(box, "install"), { recursive: true });
    this.#prepareHome("local");
    const shim = join(this.home(), ".local", "bin", "owlgate");
    writeFileSync(shim, `#!/bin/sh\nexec node "${join(box, "install", CLI)}" "$@"\n`);
    chmodSync(shim, 0o755);
    this.orca({});
    this.http([]);
  }

  home(host = "local"): string { return join(this.box, "hosts", host); }
  ledger(host = "local"): string { return join(this.home(host), ".local/state/owlgate/owlgate.v1.sqlite"); }

  #prepareHome(host: string): void {
    const home = this.home(host);
    for (const dir of ["bin", "tmp", ".local/bin"]) mkdirSync(join(home, dir), { recursive: true });
    symlinkSync(process.execPath, join(home, "bin", "node"));
    const orca = `#!/bin/sh\nexec node "${join(FAKES, "orca.mjs")}" "$@"\n`;
    for (const path of [join(home, ".local/bin/orca"), join(home, "bin/orca")]) { writeFileSync(path, orca); chmodSync(path, 0o755); }
    writeFileSync(join(home, "bin/gh"), "#!/bin/sh\nexit 1\n"); chmodSync(join(home, "bin/gh"), 0o755);
    writeFileSync(join(home, ".gitconfig"), "[user]\n\tname = Parity\n\temail = parity@example.com\n[init]\n\tdefaultBranch = main\n[commit]\n\tgpgsign = false\n[gc]\n\tauto = 0\n");
  }

  /** Changes what the fake Orca knows. Hosts are merged, the rest is replaced. */
  orca(change: Partial<OrcaScript>): void {
    this.#script = { ...this.#script, ...change, hosts: Object.fromEntries([...new Set([...Object.keys(this.#script.hosts), ...Object.keys(change.hosts ?? {})])].map((h) => [h, { ...this.#script.hosts[h], ...change.hosts?.[h] }])) };
    writeFileSync(join(this.box, "orca.json"), JSON.stringify(this.#script));
  }

  http(rules: readonly HttpRule[]): void { writeFileSync(join(this.box, "http.json"), JSON.stringify(rules)); }

  /** Adds a paired host. `version` names the OwlGate CLI installed there: the build under test, a release, or none. */
  pair(name: string, version: "same" | "none" | (string & {}), files: Record<string, string> = { "a.ts": "a\n" }, dir = "remote-repo"): string {
    this.#prepareHome(name);
    this.#remotes.add(name);
    const repo = join(this.home(name), "work", dir);
    if (version !== "none") {
      const from = version === "same" ? this.build : this.remoteBuilds[version];
      if (!from) throw new Error(`Unknown remote build ${version}`);
      mkdirSync(join(this.home(name), ".local/share/owlgate/bin"), { recursive: true });
      cpSync(join(from, BUNDLE), join(this.home(name), ".local/share/owlgate", BUNDLE));
      const { name: id, version: release, type } = JSON.parse(readFileSync(join(from, "package.json"), "utf8"));
      writeFileSync(join(this.home(name), ".local/share/owlgate/package.json"), JSON.stringify({ name: id, version: release, type }));
    }
    this.git(["init", "-q", "--template="], repo);
    this.commit(files, "init", repo);
    this.orca({ hosts: { [name]: { ...DEFAULT_HOST, worktrees: [{ id: `wt-${name}`, path: repo, kind: "git", displayName: "remote-repo", repoName: "remote-repo", repoId: `repo-${name}`, projectId: `project-${name}`, project: "remote-repo", branch: "main", isMainWorktree: true }] } } });
    return repo;
  }

  #env(host = "local"): Record<string, string> {
    const home = this.home(host);
    return {
      HOME: home, PATH: `${join(home, ".local/bin")}:${join(home, "bin")}:/usr/bin:/bin`, TMPDIR: join(home, "tmp"), TZ: "UTC", LANG: "C.UTF-8", GIT_CONFIG_NOSYSTEM: "1", GIT_AUTHOR_DATE: FIXED_DATE, GIT_COMMITTER_DATE: FIXED_DATE,
      ...(process.env["NODE_COMPILE_CACHE"] ? { NODE_COMPILE_CACHE: process.env["NODE_COMPILE_CACHE"] } : {}),
      PARITY_BOX: this.box, PARITY_HOST: host, PARITY_CLI: join(this.box, "install", CLI), PARITY_CLOCK_OFFSET_MS: String(this.clockOffsetMs),
      NODE_OPTIONS: `--import=${join(FAKES, "preload.mjs")}`, ORCA_TERMINAL_HANDLE: "term_caller", OWLGATE_AUTO_UPDATE_CLI: "0", ...this.env,
    };
  }

  git(args: readonly string[], cwd = this.repo): string {
    mkdirSync(cwd, { recursive: true });
    const { NODE_OPTIONS: _, ...env } = this.#env();
    return execFileSync("git", [...args], { cwd, encoding: "utf8", env, stdio: ["ignore", "pipe", "ignore"] }).trim();
  }
  write(files: Record<string, string | null>, root = this.repo): void {
    for (const [path, text] of Object.entries(files)) {
      const full = join(root, path);
      if (text === null) { rmSync(full, { force: true }); continue; }
      mkdirSync(dirname(full), { recursive: true });
      writeFileSync(full, text);
    }
  }
  commit(files: Record<string, string | null>, message = "change", root = this.repo): string {
    this.write(files, root);
    this.git(["add", "-A"], root);
    this.git(["commit", "-q", "--allow-empty", "-m", message], root);
    const sha = this.git(["rev-parse", "HEAD"], root);
    if (this.#randomHistory ||= message.search(RANDOM_ID) >= 0) this.random(sha);
    return sha;
  }
  /** Marks a hash that covers a random ID, so it differs on every run. */
  random(hash: string): void { this.#random.push(hash); }
  /** A repository with a `main` on origin and a `feature` branch checked out. */
  project(files: Record<string, string> = {}, remote = "https://github.com/acme/app.git"): void {
    this.git(["init", "-q", "--template="]);
    this.git(["remote", "add", "origin", remote]);
    this.commit({ "src/a.ts": "a\n", "AGENTS.md": "# Rules\n\n## Project Scope\n\nShow results.\n", ...files }, "init");
    this.git(["update-ref", "refs/remotes/origin/main", "HEAD"]);
    this.git(["symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main"]);
    this.git(["switch", "-qc", "feature"]);
    this.orca({ hosts: { local: { worktrees: [{ id: "wt-local", path: this.repo, kind: "git", displayName: "repo", repoName: "app", repoId: "repo-local", projectId: "project-local", project: "app", branch: "feature" }], projects: [{ id: "project-local", name: "app", kind: "git", path: this.repo }] } } });
  }

  #since(file: string): any[] {
    const all = lines(join(this.box, file)), from = this.#seen.get(file) ?? 0;
    this.#seen.set(file, all.length);
    return all.slice(from);
  }
  #effects(): object {
    const orca = this.#since("orca.jsonl"), runs = this.#since("runs.jsonl").filter((r) => r.host !== "local");
    const isWrite = (r: { argv: string[] }) => !/^(status|config (show|path)|quotas|version|guidance status|policy|report|presence status|--)/.test(r.argv.join(" "));
    return {
      orca: orca.filter((c) => ORCA_EFFECTS.test(c.op)).map(({ op, argv, spec, body, ok }) => ({ op, argv, ok, ...(spec ? { spec } : {}), ...(body ? { body } : {}) })),
      mail: orca.flatMap((c) => c.collected ?? []).sort((a, b) => (a.id < b.id ? -1 : 1)),
      http: this.#since("http.jsonl"),
      remoteWrites: runs.filter(isWrite), remoteReads: unique(runs.filter((r) => !isWrite(r) && !r.argv[0]?.startsWith("--"))),
    };
  }

  async cli(args: readonly string[], opts: { stdin?: string; cwd?: string; host?: string; text?: boolean } = {}): Promise<StepResult> {
    const host = opts.host ?? "local", argv = opts.text ? args : [...args, "--json"];
    const entry = host === "local" ? join(this.box, "install", CLI) : join(this.home(host), ".local/share/owlgate", BUNDLE);
    const child = spawn(process.execPath, [entry, ...argv], { cwd: opts.cwd ?? this.repo, env: this.#env(host), stdio: ["pipe", "pipe", "pipe"], timeout: STEP_TIMEOUT_MS });
    let stdout = "", err = "";
    child.stdout.setEncoding("utf8").on("data", (d) => { stdout += d; });
    child.stderr.setEncoding("utf8").on("data", (d) => { err += d; });
    child.stdin.on("error", () => {}).end(opts.stdin ?? "");
    const exit = await new Promise<number | null>((done) => child.on("close", done));
    let out: any = stdout;
    if (!opts.text) try { out = JSON.parse(stdout); } catch {}
    // One or two mails can arrive per check.
    err = err.replace(/^(.*reviewer mail \()([^)]+)(\).*)$/gm, (_, before: string, ids: string, after: string) => ids.split(", ").map((id) => `${before}${id}${after}`).join("\n"));
    this.#log.push({ cli: args, host, exit, out, err, ...this.#effects() });
    return { exit, out, err };
  }

  async #start(api: string): Promise<void> {
    const child = fork(join(FAKES, "plugin-host.mjs"), [join(this.box, "install", WORKER), api], { cwd: this.repo, env: this.#env(), stdio: ["ignore", "ignore", "pipe", "ipc"], execArgv: [] });
    const pending = new Map<number, (m: { value?: unknown; error?: string }) => void>();
    let stderr = "";
    child.stderr!.setEncoding("utf8").on("data", (d) => { stderr += d; });
    await new Promise<void>((ready, fail) => {
      child.on("message", (m: { id: number | "ready"; value?: unknown; error?: string }) => { if (m.id === "ready") ready(); else { pending.get(m.id)?.(m); pending.delete(m.id); } });
      // "disconnect" comes after the last message, "exit" can come before it.
      child.on("disconnect", () => { const error = `Plugin host exited: ${stderr}`; fail(new Error(error)); for (const p of pending.values()) p({ error }); });
    });
    this.#plugin = { child, pending };
  }
  #ask(action: string, input: object = {}): Promise<{ value?: unknown; error?: string }> {
    const { child, pending } = this.#plugin!, id = ++this.#calls;
    return new Promise((done) => {
      const timer = setTimeout(() => { pending.delete(id); done({ error: `No reply to ${action} ${JSON.stringify(input)}` }); }, STEP_TIMEOUT_MS);
      pending.set(id, (m) => { clearTimeout(timer); done(m); });
      child.send({ id, action, ...input });
    });
  }
  /** Loads the plugin. With `host-terminals` it reaches paired hosts through Orca's plugin API, otherwise through the Orca CLI. */
  plugin(api: "cli-terminals" | "host-terminals" = "cli-terminals"): Promise<void> { return this.#start(api); }
  async rpc(method: string, request: object = {}): Promise<any> {
    const { value, error } = await this.#ask("rpc", { method, request });
    this.#log.push({ rpc: method, request, value, error, ...this.#effects() });
    return value;
  }
  /** Asks without recording, to wait for background work. */
  async peek(method: string, request: object): Promise<any> { return (await this.#ask("rpc", { method, request })).value; }
  /** Sends requests without waiting for the earlier ones. Which one ends first varies, so only errors and effects are recorded. */
  async together(...requests: (readonly [string, object])[]): Promise<void> {
    const replies = await Promise.all(requests.map(([method, request]) => this.#ask("rpc", { method, request })));
    this.#log.push({ together: requests, errors: replies.map((r) => r.error ?? null), ...this.#effects() });
  }
  panelViews(): void {
    const run = spawnSync(process.execPath, ["--import", "tsx", join(FAKES, "panel-views.ts"), this.build, this.samples], { encoding: "utf8", maxBuffer: 1 << 28, cwd: join(FAKES, "../../..") });
    if (run.status !== 0) throw new Error(`The panel did not draw: ${run.stderr}`);
    this.#log.push({ panel: JSON.parse(run.stdout) });
  }
  async hook(event: object): Promise<any> { const res = await this.#ask("hook", { event }); this.#log.push({ hook: event, ...res }); return res.value; }
  async event(name: string, payload: object): Promise<void> { this.#log.push({ event: name, payload, ...(await this.#ask("event", { name, payload })) }); }
  async pluginState(): Promise<any> { return (await this.#ask("state")).value; }

  sql(statement: string, host = "local"): void { const db = new DatabaseSync(this.ledger(host)); try { db.exec(statement); } finally { db.close(); } }
  /** Goes back to a release and keeps the home directory, the ledger and the repository. */
  installRelease(version: string): void {
    const install = join(this.box, "install");
    rmSync(install, { recursive: true });
    cpSync(this.remoteBuilds[version]!, install, { recursive: true });
  }
  installedVersion(host: string): string {
    const run = spawnSync(process.execPath, [join(this.home(host), ".local/share/owlgate", BUNDLE), "version", "--json"], { encoding: "utf8" });
    try { return JSON.parse(run.stdout).data.version as string; } catch { return "none"; }
  }
  /** Waits for work that the plugin does in the background. */
  async until(done: () => boolean | Promise<boolean>): Promise<void> {
    const deadline = Date.now() + STEP_TIMEOUT_MS;
    while (!await done()) { if (Date.now() > deadline) throw new Error("Background work did not finish."); await new Promise((next) => setTimeout(next, 100)); }
  }
  /** Waits until the plugin has written no log for two seconds. */
  async quiet(): Promise<void> {
    let last = "", since = 0;
    await this.until(async () => { const now = JSON.stringify((await this.peek("diagnostics.list", {}))?.entries); if (now !== last) { last = now; since = Date.now(); } return Date.now() - since > 2000; });
  }
  note(value: object): void { this.#log.push(value); }

  /** Everything a user or another program could see after the scenario. */
  async observe(): Promise<object> {
    let plugin: any = null;
    if (this.#plugin) {
      const { child } = this.#plugin, exited = new Promise((done) => child.once("exit", done)), { value, error } = await this.#ask("stop");
      if (!value) throw new Error(`The plugin did not stop: ${error}`);
      const { hostCalls, ...state } = value as any;
      plugin = { ...state, notices: hostCalls.filter((c: { method: string }) => /^(notifications|workspace\.open|editor|agent\.resume|terminal\.focus)/.test(c.method)) };
      await exited;
      this.#plugin = null;
    }
    closeAllTerminals(this.box);
    const canonical = canonicalizer(this.#random);
    const seen = { steps: canonical(this.#log), ledgers: canonical(this.#ledgers()), plugin: canonical(plugin) as any, files: canonical(this.#files()) };
    // Background work logs in any order, and a slow machine retries more often.
    const logs = seen.plugin?.storage?.diagnosticLogs;
    if (Array.isArray(logs)) seen.plugin.storage.diagnosticLogs = Object.fromEntries(logs.map(({ at: _at, durationMs: _ms, ...entry }) => [JSON.stringify(entry), true]));
    return seen;
  }
  async dispose(): Promise<void> { this.#plugin?.child.kill("SIGKILL"); closeAllTerminals(this.box); }

  #ledgers(): object {
    return Object.fromEntries(["local", ...this.#remotes].map((host) => {
      const path = this.ledger(host);
      if (!existsSync(path)) return [host, null];
      const db = new DatabaseSync(path, { readOnly: true });
      try {
        const tables = db.prepare("SELECT name, sql FROM sqlite_master WHERE type IN ('table','index') AND name NOT LIKE 'sqlite_%' ORDER BY name").all() as { name: string; sql: string }[];
        return [host, Object.fromEntries(tables.map((t) => [t.name, { sql: t.sql, rows: t.sql.startsWith("CREATE TABLE") ? db.prepare(`SELECT * FROM "${t.name}" ORDER BY rowid`).all().map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, parsed(v)]))) : [] }]))];
      } finally { db.close(); }
    }));
  }
  #files(): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    const walk = (root: string, dir: string, skip: RegExp) => {
      for (const entry of existsSync(dir) ? readdirSync(dir, { withFileTypes: true }) : []) {
        const full = join(dir, entry.name), rel = relative(root, full);
        if (skip.test(rel)) continue;
        if (entry.isSymbolicLink()) out[relative(this.box, full)] = { link: readlinkSync(full) };
        else if (entry.isDirectory()) walk(root, full, skip);
        else out[relative(this.box, full)] = { mode: (statSync(full).mode & 0o777).toString(8), text: parsed(readFileSync(full, "utf8")) };
      }
    };
    for (const host of ["local", ...this.#remotes]) walk(this.home(host), this.home(host), /(^|\/)(owlgate\.v1\.sqlite.*|tmp|work|\.gitconfig|\.og-sync-runner-v1\.sh)(\/|$)|^bin\/|^\.local\/(bin\/orca|share\/owlgate\/bin\/)/);
    if (existsSync(this.repo)) walk(this.repo, this.repo, /^\.git\/(?!hooks|config|info)/);
    return out;
  }
}

/** JSON text is compared as data, so a different key order is not a difference. */
function parsed(value: unknown): unknown {
  if (typeof value !== "string" || !/^\s*[[{]/.test(value)) return value;
  try { return JSON.parse(value) as unknown; } catch { return value; }
}
