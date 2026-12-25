import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { callHost } from "../../src/apps/plugin/host-rpc.js";
import { activateSyncTerminals } from "../../src/apps/plugin/hosts/lifetime.js";
import { buildPairedBatchConfigPathCommand, buildPairedEnvCommand, chunkBatchConfigPathPaths, parseBatchConfigPathResults, wrapWindowsHostApiCommand } from "../../src/apps/plugin/hosts/scripts/index.js";
import { clearOrcaEnvCaches, clearSyncTerminals, enqueueEnvCommand } from "../../src/apps/plugin/hosts/connections.js";
import { computePollSleepMs } from "../../src/apps/plugin/hosts/wait.js";
import { extractMarkedCliJson } from "../../src/apps/plugin/hosts/frames.js";
import { runCliOnPairedEnv } from "../../src/apps/plugin/hosts/run-cli.js";
import { type HostApiBridge, type RemoteCliResult, type RemoteExecDiag } from "../../src/apps/plugin/hosts/types.js";
import { buildPairedEnvSnapshot, clearRemoteRootProbeCache } from "../helpers/paired-host.js";
import { latestBundle } from "../helpers/bundles.js";

function initGitRepo(dir: string): void {
  mkdirSync(dir, { recursive: true });
  for (const args of [["init", "-b", "main"], ["config", "user.name", "Test"], ["config", "user.email", "test@owlgate.local"]]) {
    execFileSync("git", args, { cwd: dir, stdio: "ignore" });
  }
  writeFileSync(join(dir, "index.ts"), "export const x = 1;\n", "utf8");
  execFileSync("git", ["add", "."], { cwd: dir, stdio: "ignore" });
  execFileSync("git", ["commit", "-m", "init"], { cwd: dir, stdio: "ignore" });
}

function makeMockPairedHostApi(opts: {
  readonly workspaces: readonly { readonly id: string; readonly repoId?: string; readonly name?: string; readonly isMainWorktree?: boolean; readonly path: string; readonly hostId: string; readonly platform?: string }[];
  readonly onCmd: (cmd: string, nonce: string) => Promise<unknown> | unknown;
}) {
  let nextId = 0, sendCalls = 0;
  const termLines = new Map<string, string[]>();
  const wrap = (nonce: string, obj: unknown) => [nonce ? `@@OG-BEGIN-B64:${nonce}` : "@@OG-BEGIN-B64", Buffer.from(JSON.stringify(obj), "utf8").toString("base64"), nonce ? `@@OG-END:${nonce} 0` : "@@OG-END 0"];
  const hostApi: HostApiBridge = {
    has: (m) => m !== "project.list",
    call: async (method, params) => {
      if (method === "workspace.list") return { workspaces: opts.workspaces };
      if (method === "terminal.create") {
        const tid = `t-${++nextId}`;
        if (typeof params?.["command"] === "string") {
          sendCalls += 1;
          const cmd = String(params["command"]), nonce = /-BEGIN-(?:GZ)?B64:([0-9a-f]+)/.exec(cmd)?.[1] ?? "";
          termLines.set(tid, wrap(nonce, await opts.onCmd(cmd, nonce)));
        } else termLines.set(tid, []);
        return { terminalId: tid };
      }
      if (method === "terminal.sendText") {
        sendCalls += 1;
        const tid = String(params?.["terminalId"] ?? ""), cmd = String(params?.["text"] ?? ""), nonce = /-BEGIN-(?:GZ)?B64:([0-9a-f]+)/.exec(cmd)?.[1] ?? "";
        termLines.set(tid, wrap(nonce, await opts.onCmd(cmd, nonce)));
        return { accepted: true };
      }
      if (method === "terminal.read") return { lines: termLines.get(String(params?.["terminalId"] ?? "")) ?? [], truncated: false };
      return method === "terminal.close" ? {} : null;
    },
  };
  return { hostApi, getSendCalls: () => sendCalls };
}

describe("W5 paired remote transport, batch root probes, coalescing & typed callHost", () => {
  const cleanups: Array<() => void> = [];
  beforeEach(() => { activateSyncTerminals(); clearOrcaEnvCaches(); clearRemoteRootProbeCache(); });
  afterEach(async () => {
    await clearSyncTerminals({ close: false }); activateSyncTerminals(); clearOrcaEnvCaches(); clearRemoteRootProbeCache();
    while (cleanups.length > 0) cleanups.pop()!();
  });

  it("matches single-path config path parity on POSIX, validates Windows batch chunking, and collapses fallback probes (P1/P11/P12)", async () => {
    const tmp = realpathSync.native(mkdtempSync(join(tmpdir(), "owlgate-w5-batch-")));
    cleanups.push(() => rmSync(tmp, { recursive: true, force: true }));
    const gitRoot = join(tmp, "repo-a"), nestedDir = join(gitRoot, "packages", "sub"), nonGit = join(tmp, "plain-dir");
    initGitRepo(gitRoot); mkdirSync(nestedDir, { recursive: true }); mkdirSync(nonGit, { recursive: true });

    if (process.platform !== "win32") {
      const binDir = join(tmp, "bin"); mkdirSync(binDir, { recursive: true });
      const shim = join(binDir, "owlgate");
      writeFileSync(shim, `#!/bin/sh\nexec "${process.execPath}" "${latestBundle("owlgate")}" "$@"\n`, "utf8"); chmodSync(shim, 0o755);
      const probePaths = [gitRoot, nestedDir, nonGit];
      const cmd = buildPairedBatchConfigPathCommand(probePaths, false, { nonce: "a1b2c3d4" });
      const rawOut = execFileSync("sh", ["-c", cmd], { env: { ...process.env, HOME: tmp, PATH: `${binDir}:${process.env["PATH"] ?? ""}` }, encoding: "utf8" });
      const ext = extractMarkedCliJson(rawOut.split(/\r?\n/), { nonce: "a1b2c3d4", truncated: false });
      expect(ext.ok).toBe(true);
      const batchMap = parseBatchConfigPathResults(probePaths, JSON.parse(ext.ok ? ext.jsonText : "{}"));
      for (const p of probePaths) {
        let singleRc = 0, singleOut = "";
        try { singleOut = execFileSync(process.execPath, [latestBundle("owlgate"), "config", "path", "--scope", "repo", "--repo-root", p, "--json"], { env: { ...process.env, HOME: tmp }, encoding: "utf8" }); }
        catch (err) { singleRc = 1; singleOut = String((err as { stdout?: unknown }).stdout ?? ""); }
        const expectedJson = JSON.parse(singleOut.trim()) as { ok?: boolean; data?: Record<string, unknown> };
        const got = batchMap!.get(p)!;
        expect([got.ok, got.output?.ok, got.output?.data?.["repoRoot"]]).toEqual([singleRc === 0 && expectedJson.ok !== false, expectedJson.ok, expectedJson.data?.["repoRoot"]]);
      }
    }

    const singlePs = parseBatchConfigPathResults(["C:\\repo"], { data: { results: { i: 0, rc: 0, raw: JSON.stringify({ schema_version: 1, ok: true, command: "config", protocol_version: 1, data: { repoRoot: "C:\\repo" } }) } } });
    expect(singlePs?.get("C:\\repo")?.ok).toBe(true);
    expect(parseBatchConfigPathResults(["/bad"], { data: { results: [{ i: 0, rc: 1, raw: "not-json" }] } })?.get("/bad")).toEqual({ ok: false, output: null });

    const winCmd = buildPairedBatchConfigPathCommand(["C:\\work\\a'b", "C:\\work\\c"], true, { nonce: "deadbeef" });
    expect([winCmd.includes("-BEGIN-GZB64:deadbeef"), winCmd.includes("-END:deadbeef 0"), winCmd.includes("'C:\\work\\a''b'"), winCmd.includes("[int]$Matches[1] -ge 24")]).toEqual([true, true, true, true]);
    const winChunks = chunkBatchConfigPathPaths(Array.from({ length: 8 }, (_, i) => `C:\\Users\\alice\\repos\\project-name-${i}`), true);
    expect(winChunks.length).toBeGreaterThanOrEqual(2);
    for (const ch of winChunks) expect(wrapWindowsHostApiCommand(buildPairedBatchConfigPathCommand(ch, true, { nonce: "00000000" }))).not.toBeNull();
    expect(wrapWindowsHostApiCommand(buildPairedBatchConfigPathCommand([`C:\\${"x".repeat(900)}`], true, { nonce: "00000000" }))).toBeNull();

    const workspaces = Array.from({ length: 6 }, (_, i) => ({ id: `ws-${i}`, repoId: `r-${i}`, name: `r-${i}`, isMainWorktree: true, path: `/srv/r-${i}`, hostId: "env-b", platform: "linux" }));
    const mock = makeMockPairedHostApi({
      workspaces,
      onCmd: (cmd) => {
        if (cmd.includes("JSON.parse(Buffer.from(process.argv[1]")) {
          const ps = JSON.parse(Buffer.from(/'([A-Za-z0-9+/=]+)'\s*;\s*(?:elif|else)/.exec(cmd)?.[1] ?? "", "base64").toString("utf8")) as string[];
          return { schema_version: 1, ok: true, command: "config", protocol_version: 1, data: { results: ps.map((p, i) => ({ i, rc: 0, raw: JSON.stringify({ schema_version: 1, ok: true, command: "config", protocol_version: 1, data: { repoRoot: p === "/srv/r-4" ? "/srv" : p } }) })) } };
        }
        return { schema_version: 1, ok: true, command: "status", protocol_version: 1, data: { cliVersion: "4.1.2", repoRoot: "/srv/r-0", presence: "online", paused: false, pipelines: [], delegation: { presence: "online", route: "online", enabled: true, activeLease: null, remainingLeaseMs: null, remainingBudget: null, pendingDecisions: [] } } };
      },
    });
    const hostList = [{ hostId: "env:BatchEnv", label: "BatchEnv", kind: "environment" as const, reachable: true, stale: false }];
    const snap = await buildPairedEnvSnapshot("BatchEnv", { hostId: "env:BatchEnv", hosts: hostList, repoRoot: "/srv/r-0", ops: { hostApi: mock.hostApi, resolveEnvId: () => "env-b" } });
    expect([snap.repos.length, mock.getSendCalls()]).toEqual([5, 2]);

    clearRemoteRootProbeCache();
    let perPathCalls = 0;
    const fallbackSnap = await buildPairedEnvSnapshot("BatchEnv", {
      hostId: "env:BatchEnv", hosts: hostList, repoRoot: "/srv/r-0",
      ops: {
        hostApi: mock.hostApi, resolveEnvId: () => "env-b", probeRepoRoots: async () => null,
        runRemote: async (_e, args): Promise<RemoteCliResult> => args[0] === "config" && args[1] === "path"
          ? ((perPathCalls += 1), { ok: true, output: { schema_version: 1, ok: true, command: "config", protocol_version: 1, data: { repoRoot: args[5] === "/srv/r-4" ? "/srv" : args[5] } } })
          : { ok: true, output: { schema_version: 1, ok: true, command: "status", protocol_version: 1, data: { cliVersion: "4.1.2", repoRoot: "/srv/r-0", presence: "online", paused: false, pipelines: [], delegation: { presence: "online", route: "online", enabled: true, activeLease: null, remainingLeaseMs: null, remainingBudget: null, pendingDecisions: [] } } } },
      },
    });
    expect([fallbackSnap.repos.length, perPathCalls]).toEqual([5, 5]);

    // F1 regression: older Node 20 on PATH + bundle present + pinned owlgate launcher -> batch & subsequent cmd in same shell both succeed
    if (process.platform !== "win32") {
      const f1Home = join(tmp, "f1-home"), f1Bin = join(tmp, "f1-bin");
      mkdirSync(join(f1Home, ".local", "share", "owlgate", "bin"), { recursive: true }); mkdirSync(f1Bin, { recursive: true });
      writeFileSync(join(f1Home, ".local", "share", "owlgate", "bin", "owlgate.bundle.mjs"), "throw new Error('bundle must not run under node 20');\n", "utf8");
      writeFileSync(join(f1Bin, "node"), `#!/bin/sh\nif [ "$1" = "-e" ] && printf '%s' "$2" | grep -q 'versions.node'; then exit 1; fi\nfor a in "$@"; do case "$a" in *owlgate.bundle.mjs) exit 99 ;; esac; done\nexec "${process.execPath}" "$@"\n`, "utf8");
      writeFileSync(join(f1Bin, "owlgate"), `#!/bin/sh\nexec "${process.execPath}" "${latestBundle("owlgate")}" "$@"\n`, "utf8");
      chmodSync(join(f1Bin, "node"), 0o755); chmodSync(join(f1Bin, "owlgate"), 0o755);
      const probePaths = [gitRoot, nestedDir, nonGit];
      const seqCmd = `${buildPairedBatchConfigPathCommand(probePaths, false, { nonce: "f1a1b2c3" })}\n${buildPairedEnvCommand(["config", "path", "--scope", "repo", "--repo-root", gitRoot], false, { nonce: "f1d4e5f6" })}`;
      const seqOut = execFileSync("sh", ["-c", seqCmd], { env: { ...process.env, HOME: f1Home, PATH: `${f1Bin}:${process.env["PATH"] ?? ""}` }, encoding: "utf8" }).split(/\r?\n/);
      const bExt = extractMarkedCliJson(seqOut, { nonce: "f1a1b2c3", truncated: false });
      const sExt = extractMarkedCliJson(seqOut, { nonce: "f1d4e5f6", truncated: false });
      expect([bExt.ok, sExt.ok]).toEqual([true, true]);
      const bMap = parseBatchConfigPathResults(probePaths, JSON.parse(bExt.ok ? bExt.jsonText : "{}"));
      expect([bMap?.get(gitRoot)?.ok, bMap?.get(nestedDir)?.ok, bMap?.get(nestedDir)?.output?.error?.code, bMap?.get(nonGit)?.ok]).toEqual([true, false, "NOT_A_GIT_ROOT", false]);
      expect((JSON.parse(sExt.ok ? sExt.jsonText : "{}") as { data?: Record<string, unknown> }).data?.["repoRoot"]).toBe(gitRoot);
    }

    // F2 regression: mixed batch (valid, structured CLI error, omitted, malformed/empty) retries ONLY unresolved paths and hides+caches nested fallback
    clearRemoteRootProbeCache();
    const retriedPaths: string[] = [];
    const mixedOps = {
      hostApi: mock.hostApi, resolveEnvId: () => "env-b",
      probeRepoRoots: async (): Promise<ReadonlyMap<string, RemoteCliResult>> => new Map<string, RemoteCliResult>([
        ["/srv/r-1", { ok: true, output: { schema_version: 1, ok: true, command: "config", protocol_version: 1, data: { repoRoot: "/srv/r-1" } } }],
        ["/srv/r-2", { ok: false, output: { schema_version: 1, ok: false, command: "config", protocol_version: 1, error: { code: "NOT_A_GIT_REPO", message: "not git" } } }],
        ["/srv/r-4", { ok: false, output: null }],
        ["/srv/r-5", { ok: true, output: { schema_version: 1, ok: true, command: "config", protocol_version: 1, data: { repoRoot: "/srv/r-5" } } }],
      ]),
      runRemote: async (_e: string, args: readonly string[]): Promise<RemoteCliResult> => {
        if (args[0] === "config" && args[1] === "path") {
          const p = args[5] ?? "";
          retriedPaths.push(p);
          return { ok: true, output: { schema_version: 1, ok: true, command: "config", protocol_version: 1, data: { repoRoot: p === "/srv/r-4" ? "/srv" : p } } };
        }
        return { ok: true, output: { schema_version: 1, ok: true, command: "status", protocol_version: 1, data: { cliVersion: "4.1.2", repoRoot: "/srv/r-0", presence: "online", paused: false, pipelines: [], delegation: { presence: "online", route: "online", enabled: true, activeLease: null, remainingLeaseMs: null, remainingBudget: null, pendingDecisions: [] } } } };
      },
    };
    const mixed1 = await buildPairedEnvSnapshot("BatchEnv", { hostId: "env:BatchEnv", hosts: hostList, repoRoot: "/srv/r-0", ops: mixedOps });
    expect([retriedPaths, mixed1.repos.map((r) => r.path)]).toEqual([["/srv/r-3", "/srv/r-4"], ["/srv/r-0", "/srv/r-1", "/srv/r-3", "/srv/r-5"]]);
    retriedPaths.length = 0;
    const mixed2 = await buildPairedEnvSnapshot("BatchEnv", { hostId: "env:BatchEnv", hosts: hostList, repoRoot: "/srv/r-0", ops: mixedOps });
    expect([retriedPaths, mixed2.repos.map((r) => r.path)]).toEqual([[], ["/srv/r-0", "/srv/r-1", "/srv/r-3", "/srv/r-5"]]);
  });

  it("coalesces concurrent identical read-only commands, forwards diagnostics, and enforces per-env write barriers (P2/P3/P10)", async () => {
    let rev = 1;
    const mock = makeMockPairedHostApi({
      workspaces: [{ id: "ws-0", repoId: "r-0", name: "r-0", isMainWorktree: true, path: "/srv/r-0", hostId: "env-c", platform: "linux" }],
      onCmd: async (cmd) => {
        await new Promise((r) => setTimeout(r, 25));
        if (cmd.includes("'config' 'set'")) rev += 1;
        return { schema_version: 1, ok: true, command: "config", protocol_version: 1, data: { hash: `h-${rev}` } };
      },
    });
    const diags: RemoteExecDiag[] = [];
    const results = await Promise.all(Array.from({ length: 4 }, () => runCliOnPairedEnv("CoalEnv", ["config", "show", "--scope", "effective"], { hostApi: mock.hostApi, envId: "env-c", onExecDiag: (d) => diags.push(d) })));
    expect([results.every((r) => r.ok && r.output?.data?.["hash"] === "h-1"), mock.getSendCalls(), diags.length]).toEqual([true, 1, 4]);

    const shared = (d: RemoteExecDiag) => diags.push(d);
    await Promise.all([1, 2].map(() => runCliOnPairedEnv("CoalEnv", ["config", "show", "--scope", "effective"], {
      hostApi: mock.hostApi, envId: "env-c", onExecDiag: shared,
    })));
    expect(diags).toHaveLength(5);
    const sendsBefore = mock.getSendCalls();
    const [resA, resW, resB] = await Promise.all([
      runCliOnPairedEnv("CoalEnv", ["config", "show", "--scope", "effective"], { hostApi: mock.hostApi, envId: "env-c" }),
      runCliOnPairedEnv("CoalEnv", ["config", "set", "--scope", "global", "--key", "paused", "--value", "true"], { hostApi: mock.hostApi, envId: "env-c" }),
      runCliOnPairedEnv("CoalEnv", ["config", "show", "--scope", "effective"], { hostApi: mock.hostApi, envId: "env-c" }),
    ]);
    expect([resA.output?.data?.["hash"], resW.output?.data?.["hash"], resB.output?.data?.["hash"], mock.getSendCalls() - sendsBefore]).toEqual(["h-1", "h-2", "h-2", 3]);

    const sendsBefore2 = mock.getSendCalls();
    const [r1, , r2] = await Promise.all([
      runCliOnPairedEnv("CoalEnv", ["config", "show", "--scope", "effective"], { hostApi: mock.hostApi, envId: "env-c" }),
      enqueueEnvCommand("CoalEnv", async () => { rev += 1; }, "high"),
      runCliOnPairedEnv("CoalEnv", ["config", "show", "--scope", "effective"], { hostApi: mock.hostApi, envId: "env-c" }),
    ]);
    expect([r1.output?.data?.["hash"], r2.output?.data?.["hash"], mock.getSendCalls() - sendsBefore2]).toEqual(["h-2", "h-3", 2]);
  });

  it("backs off terminal read polls within 2s latency bound, aborts pre-epoch subprocesses on deactivate, and degrades callHost leniently (P3/P4/P5)", async () => {
    expect([computePollSleepMs(0, 0, 250), computePollSleepMs(1, 80, 250), computePollSleepMs(2, 600, 250), computePollSleepMs(3, 1_200, 250), computePollSleepMs(6, 3_600, 250), computePollSleepMs(2, 5_000, 20)]).toEqual([80, 150, 300, 600, 1_000, 20]);
    let readPolls = 0, cmdStart = 0, nonce = "";
    const runJson = async (_bin: string, args: readonly string[]) => {
      if (args[0] === "worktree" && args[1] === "list") return { ok: true, result: { worktrees: [{ id: "w1", path: "/srv/r", platform: "linux" }] } };
      if (args[0] === "terminal" && args[1] === "create") {
        nonce = /-BEGIN-(?:GZ)?B64:([0-9a-f]+)/.exec(String(args[args.indexOf("--command") + 1] ?? ""))?.[1] ?? "";
        cmdStart = Date.now();
        return { ok: true, result: { terminal: { handle: "h1" } } };
      }
      if (args[0] === "terminal" && args[1] === "read") {
        readPolls += 1;
        if (Date.now() - cmdStart < 2_000) return { ok: true, result: { terminal: { tail: [], nextCursor: 1 } } };
        return { ok: true, result: { terminal: { tail: [`@@OG-BEGIN-B64:${nonce}`, Buffer.from(JSON.stringify({ schema_version: 1, ok: true, command: "quotas", protocol_version: 1, data: { agents: [] } }), "utf8").toString("base64"), `@@OG-END:${nonce} 0`], nextCursor: 4 } } };
      }
      return { ok: true, result: {} };
    };
    const t0 = Date.now();
    const res = await runCliOnPairedEnv("BackoffEnv", ["quotas", "--json"], { orcaBin: "/bin/false", runJson, sweepOrphans: false });
    expect([res.ok, readPolls <= 9, Date.now() - t0 <= 2_850]).toEqual([true, true, true]);

    if (process.platform !== "win32") {
      const tmpBin = realpathSync.native(mkdtempSync(join(tmpdir(), "owlgate-w5-abort-")));
      cleanups.push(() => rmSync(tmpBin, { recursive: true, force: true }));
      const slowOrca = join(tmpBin, "orca");
      writeFileSync(slowOrca, "#!/bin/sh\nsleep 15\n", "utf8"); chmodSync(slowOrca, 0o755);
      const tAbort = Date.now();
      const slowP = runCliOnPairedEnv("AbortEnv", ["quotas", "--json"], { orcaBin: slowOrca, sweepOrphans: false });
      await new Promise((r) => setTimeout(r, 80));
      await clearSyncTerminals({ deactivate: true, close: false });
      expect([(await slowP).ok, Date.now() - tAbort < 2_500]).toEqual([false, true]);
      activateSyncTerminals();
    }

    const mockHost: HostApiBridge = { call: async (method) => (method === "workspace.list" ? null : method === "terminal.focus" ? { focused: false } : null) };
    expect([await callHost(mockHost, "workspace.list", {}), await callHost(mockHost, "terminal.focus", { terminalId: "t1" })]).toEqual([null, { focused: false }]);
  });
});
