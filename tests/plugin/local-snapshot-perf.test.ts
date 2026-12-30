import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { OrcaDisposable, OrcaWorkerApi } from "orca/worker";
import { SqliteV1Store } from "../../src/adapters/sqlite/store.js";
import type { RemoteCliResult } from "../../src/apps/plugin/hosts/types.js";
import { loadLocalScopedPolicy } from "../../src/apps/plugin/policy/scoped.js";
import { buildV1PanelSnapshot } from "../helpers/local-host.js";
import { readWorktreeDiff as collectWorktreeDiffSummaryAsync } from "../../src/apps/plugin/hosts/local/snapshot.js";
import { testLocalPolicy as runV1PolicyTest } from "../../src/apps/plugin/hosts/local/policy-test.js";
import { type V1DelegationLeaseActionResult } from "../../src/apps/plugin/views/replies.js";
import { type V1PanelSnapshot } from "../../src/apps/plugin/views/snapshot.js";
import { normalizeWorktreePath } from "../../src/apps/plugin/worktree-path.js";
import { createPluginWorker, deactivate } from "../../src/apps/plugin/worker.js";

function initGitRepo(dir: string): string {
  mkdirSync(dir, { recursive: true });
  for (const args of [["init", "-b", "main"], ["config", "user.name", "Test"], ["config", "user.email", "test@owlgate.local"]]) {
    execFileSync("git", args, { cwd: dir, stdio: "ignore" });
  }
  writeFileSync(join(dir, "index.ts"), "export const ok = 1;\n", "utf8");
  execFileSync("git", ["add", "."], { cwd: dir, stdio: "ignore" });
  execFileSync("git", ["commit", "-m", "init"], { cwd: dir, stdio: "ignore" });
  return execFileSync("git", ["rev-parse", "HEAD"], { cwd: dir, encoding: "utf8" }).trim();
}

describe("Local plugin snapshot performance & worker invariants (W4)", () => {
  const cleanups: Array<() => void> = [];
  afterEach(async () => { await deactivate(); while (cleanups.length > 0) cleanups.pop()!(); });

  function useGlobalPolicyPath(path: string) {
    const key = "OWLGATE_GLOBAL_POLICY_PATH", previous = process.env[key];
    cleanups.push(() => {
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    });
    process.env[key] = path;
  }

  it("matches loadLocalScopedPolicy across scopes and invalidates transcript memo on round transitions", async () => {
    const tmp = realpathSync.native(mkdtempSync(join(tmpdir(), "owlgate-w4-pol-")));
    cleanups.push(() => rmSync(tmp, { recursive: true, force: true }));
    const home = join(tmp, "home"), repo = join(tmp, "repo"), sub = join(repo, "packages", "sub"), dbPath = join(tmp, "v1.sqlite");
    const globalPolPath = join(home, ".config", "owlgate", "policy.yaml");
    for (const d of [join(home, ".config", "owlgate"), join(repo, ".owlgate"), sub]) mkdirSync(d, { recursive: true });
    useGlobalPolicyPath(globalPolPath);
    writeFileSync(globalPolPath, "version: 1\ncross_family:\n  oracle: any\n", "utf8");
    writeFileSync(join(repo, ".owlgate", "policy.yaml"), "version: 1\nreview:\n  max_rounds: 8\n", "utf8");
    const sha = initGitRepo(repo);
    const api: OrcaWorkerApi = { log: () => {}, host: { call: async () => null }, panels: { handle: () => {}, post: () => {} }, hooks: { on: () => {} }, storage: { get: async () => null, set: async () => {} } };
    const subSnap = await buildV1PanelSnapshot(api, { repoRoot: sub, activeWorkspaceRepo: sub, repos: [], v1DbPath: dbPath });
    expect([subSnap.policy, subSnap.globalPolicy]).toEqual([loadLocalScopedPolicy("repo", sub), loadLocalScopedPolicy("global", null)]);
    const nullSnap = await buildV1PanelSnapshot(api, { repoRoot: null, activeWorkspaceRepo: null, repos: [], v1DbPath: dbPath });
    expect([nullSnap.policy, nullSnap.globalPolicy]).toEqual([loadLocalScopedPolicy("global", null), nullSnap.policy]);

    const claudeDir = join(home, ".claude", "projects", normalizeWorktreePath(repo).replace(/[^a-zA-Z0-9-]/g, "-"));
    mkdirSync(claudeDir, { recursive: true });
    const mkJsonl = (sid: string, ts: string, inTok: number, outTok: number) =>
      `${JSON.stringify({ sessionId: sid, timestamp: ts })}\n${JSON.stringify({ message: { id: sid, usage: { input_tokens: inTok, output_tokens: outTok } } })}`;
    writeFileSync(join(claudeDir, "s1.jsonl"), mkJsonl("s1", "2026-12-10T10:00:01Z", 1200, 300), "utf8");
    writeFileSync(join(claudeDir, "s2.jsonl"), mkJsonl("s2", "2026-12-10T10:05:01Z", 2000, 500), "utf8");

    const baseCase = { caseId: "rev-t1", role: "reviewer" as const, kind: "review" as const, repo: "local/repo", branch: "main", worktreePath: repo, baseSha: sha, lastReviewedSha: sha, planPath: null, planHash: null, createdAt: "2026-12-10T10:00:00Z" };
    const baseRound = { caseId: "rev-t1", headSha: sha, trigger: "push" as const, ruleIndex: 0, agent: "claude", model: "sonnet", effort: "high", family: "anthropic", orcaRunId: null, orcaTaskId: null, orcaDispatchId: null, result: null };
    const store = new SqliteV1Store(dbPath);
    store.upsertCase({ ...baseCase, status: "block", round: 1, updatedAt: "2026-12-10T10:01:00Z" });
    store.upsertRound({ ...baseRound, round: 1, reason: "r1", terminalHandle: "t1", sessionId: "s1", startedAt: "2026-12-10T10:00:00Z", endedAt: "2026-12-10T10:01:00Z" });
    store.close();
    expect((await buildV1PanelSnapshot(api, { repoRoot: repo, homeDir: home, repos: [{ path: repo, name: "repo" }], v1DbPath: dbPath })).pipelines[0]?.totals.tokens).toBe(1_500);

    const store2 = new SqliteV1Store(dbPath);
    store2.upsertCase({ ...baseCase, status: "pass", round: 2, updatedAt: "2026-12-10T10:06:00Z" });
    store2.upsertRound({ ...baseRound, round: 2, reason: "r2", terminalHandle: "t2", sessionId: "s2", startedAt: "2026-12-10T10:05:00Z", endedAt: "2026-12-10T10:06:00Z" });
    store2.close();
    expect((await buildV1PanelSnapshot(api, { repoRoot: repo, homeDir: home, repos: [{ path: repo, name: "repo" }], v1DbPath: dbPath })).pipelines[0]?.totals.tokens).toBe(4_000);
  });

  it("caps snapshot diff untracked reads without altering runV1PolicyTest lines_changed evaluation", async () => {
    const tmp = realpathSync.native(mkdtempSync(join(tmpdir(), "owlgate-w4-diff-")));
    cleanups.push(() => rmSync(tmp, { recursive: true, force: true }));
    initGitRepo(tmp);
    mkdirSync(join(tmp, ".owlgate"), { recursive: true });
    writeFileSync(join(tmp, ".owlgate", "policy.yaml"), "version: 1\nroles:\n  reviewer:\n    - agent: codex\n      model: gpt\nrules:\n  - when:\n      risk: L2\n    then:\n      action: human\n  - when:\n      lines_changed: '>= 70'\n    then:\n      action: review\n  - default: null\n    then:\n      action: skip\n", "utf8");
    execFileSync("git", ["add", ".owlgate/policy.yaml"], { cwd: tmp, stdio: "ignore" });
    execFileSync("git", ["commit", "-m", "policy"], { cwd: tmp, stdio: "ignore" });
    for (let i = 0; i < 70; i += 1) writeFileSync(join(tmp, `u-${String(i).padStart(3, "0")}.ts`), "export const a = 1;\n", "utf8");
    expect(await collectWorktreeDiffSummaryAsync(tmp)).toMatchObject({ files: 70, added: 64 });
    expect(await runV1PolicyTest(tmp, { availableModels: [{ id: "codex:gpt", agent: "codex", model: "gpt", family: "openai" }], listWorktreeAgents: async () => [{ agent: "claude", state: "working" }] })).toMatchObject({ ok: true, action: "review" });
  });

  it("preserves local activeHost across local grantLease without contacting remotes, dedupes same-repo snapshots, coalesces persists, and disposes listeners", async () => {
    const tmp = realpathSync.native(mkdtempSync(join(tmpdir(), "owlgate-w4-worker-")));
    cleanups.push(() => rmSync(tmp, { recursive: true, force: true }));
    useGlobalPolicyPath(join(tmp, "global.yaml"));
    const repoA = join(tmp, "repoA"), repoB = join(tmp, "repoB"), dbPath = join(tmp, "v1.sqlite");
    initGitRepo(repoA); initGitRepo(repoB);
    const handlers = new Map<string, (req?: unknown) => Promise<unknown>>(), events = new Map<string, (ev?: unknown) => Promise<void> | void>();
    const posted: Array<{ event: string; payload: unknown }> = [], storage = new Map<string, unknown>(), setCounts = new Map<string, number>();
    let disposedCount = 0, listSessionsCalls = 0, remoteCalls = 0;
    const api: OrcaWorkerApi = {
      log: () => {},
      host: {
        has: () => true,
        call: async (method) => {
          if (method === "agent.listSessions") { listSessionsCalls += 1; await new Promise((r) => setTimeout(r, 15)); return { sessions: [] }; }
          if (method === "workspace.list") return { workspaces: [{ id: "ws::a", path: repoA, hostId: "local" }, { id: "ws::b", path: repoB, hostId: "local" }] };
          if (method === "workspace.readContext") return { workspaceId: "ws::a", branch: "main", displayName: "repoA", terminals: [] };
          return null;
        },
      },
      panels: { handle: (m, fn) => { handlers.set(m, fn as (req?: unknown) => Promise<unknown>); }, post: (event, payload) => { posted.push({ event, payload }); } },
      hooks: { on: () => ({ dispose: () => { disposedCount += 1; } }) as unknown as void },
      events: { on: (ev, fn): OrcaDisposable => { events.set(ev, fn as (p?: unknown) => Promise<void> | void); return { dispose: () => { disposedCount += 1; events.delete(ev); } }; } },
      storage: { get: async (k) => storage.get(k) ?? null, set: async (k, v) => { setCounts.set(k, (setCounts.get(k) ?? 0) + 1); await new Promise((r) => setTimeout(r, 20)); storage.set(k, v); } },
    };
    const okEnv = (command: string, data: Record<string, unknown>): RemoteCliResult => ({ ok: true, output: { schema_version: 1, ok: true, command, protocol_version: 1, data } });
    createPluginWorker({
      v1DbPath: dbPath, agentDebounceMs: 15,
      discoverHosts: async () => ({ hosts: [{ hostId: "local", label: "Local", kind: "local" }, { hostId: "env:Gcp", label: "Gcp", kind: "environment", envName: "Gcp" }] }),
      remoteOps: {
        listRepos: async () => { remoteCalls += 1; return []; },
        runRemote: async (_env, args) => {
          remoteCalls += 1;
          return args[0] === "status"
            ? okEnv("status", { cliVersion: "4.1.0", presence: "online", paused: false, pipelines: [], delegation: { presence: "online", route: "online", enabled: true, activeLease: null, remainingLeaseMs: null, pendingDecisions: [] } })
            : args[0] === "presence" && args[1] === "delegate"
              ? okEnv("presence", { lease: { leaseId: "l-rem", scopeType: "global", repo: null, grantedAt: "2026-12-12T00:00:00Z", expiresAt: "2026-12-12T04:00:00Z" } })
              : { ok: false, output: null, error: "unexpected" };
        },
      },
    })(api);

    await handlers.get("v1.snapshot")!({ hostId: "local", repoRoot: repoA, force: true });
    await handlers.get("v1.activeHost.set")!({ hostId: "local", repoRoot: repoA });
    listSessionsCalls = 0;
    const [s1, s2, sB] = (await Promise.all([handlers.get("v1.snapshot")!({ hostId: "local" }), handlers.get("v1.snapshot")!({ hostId: "local", repoRoot: repoA }), handlers.get("v1.snapshot")!({ hostId: "local", repoRoot: repoB })])) as [V1PanelSnapshot, V1PanelSnapshot, V1PanelSnapshot];
    expect([s1.repoRoot, s2.repoRoot, sB.repoRoot, listSessionsCalls]).toEqual([repoA, repoA, repoB, 2]);

    const leaseRes = (await handlers.get("v2.delegation.grantLease")!({ hostId: "local", scopeType: "global", forDuration: "2h" })) as V1DelegationLeaseActionResult;
    expect([leaseRes.ok, storage.get("activeHost") !== "env:Gcp", remoteCalls, "skippedHosts" in leaseRes]).toEqual([true, true, 0, false]);

    posted.length = 0;
    const savedAgentHandler = events.get("agent.status.changed")!;
    savedAgentHandler({ workspaceId: "ws::a", state: "done" });
    await vi.waitFor(() => {
      expect(posted.some((p) => p.event === "v1.snapshot.updated" && (p.payload as V1PanelSnapshot).hostId === "local")).toBe(true);
    }, { interval: 25, timeout: 5_000 });

    const setsBeforeBurst = setCounts.get("snapshotCache:v1:local") ?? 0;
    await Promise.all([handlers.get("v1.pause.set")!({ hostId: "local", paused: true }), handlers.get("v1.pause.set")!({ hostId: "local", paused: false }), handlers.get("v1.pause.set")!({ hostId: "local", paused: true })]);
    await deactivate();
    expect([disposedCount, events.size]).toEqual([5, 0]);
    expect((setCounts.get("snapshotCache:v1:local") ?? 0) - setsBeforeBurst).toBeLessThanOrEqual(2);
    expect((storage.get("snapshotCache:v1:local") as V1PanelSnapshot | undefined)?.paused).toBe(true);
    expect(storage.get("snapshotCache:index:v1")).toContain("local");
    posted.length = 0;
    savedAgentHandler({ workspaceId: "ws::a", state: "working" });
    await new Promise((r) => setTimeout(r, 35));
    expect(posted).toHaveLength(0);
  });

  it("keeps newest local workspace A authoritative across A -> B -> A workspace.changed while initial A lookup is held open (F1)", async () => {
    const tmp = realpathSync.native(mkdtempSync(join(tmpdir(), "owlgate-w4-f1-")));
    cleanups.push(() => rmSync(tmp, { recursive: true, force: true }));
    useGlobalPolicyPath(join(tmp, "global.yaml"));
    const repoA = join(tmp, "repoA"), repoB = join(tmp, "repoB"), dbPath = join(tmp, "v1.sqlite");
    const shaA = initGitRepo(repoA), shaB = initGitRepo(repoB);
    const store = new SqliteV1Store(dbPath);
    store.upsertCase({ caseId: "rev-a", role: "reviewer", kind: "review", repo: "local/repoA", branch: "main", worktreePath: repoA, baseSha: shaA, lastReviewedSha: null, planPath: null, planHash: null, status: "running", round: 1, createdAt: "2026-12-12T10:00:00Z", updatedAt: "2026-12-12T10:01:00Z" });
    store.upsertRound({ caseId: "rev-a", round: 1, headSha: shaA, trigger: "push", ruleIndex: 0, reason: "r1", agent: "codex", model: "gpt", effort: "high", family: "openai", terminalHandle: "ta", sessionId: "sa", orcaRunId: null, orcaTaskId: null, orcaDispatchId: null, startedAt: "2026-12-12T10:00:00Z", endedAt: null, result: null });
    store.upsertCase({ caseId: "plan-b", role: "oracle", kind: "plan", repo: "local/repoB", branch: "main", worktreePath: repoB, baseSha: shaB, lastReviewedSha: null, planPath: "plan.md", planHash: "h1", status: "running", round: 2, createdAt: "2026-12-12T10:02:00Z", updatedAt: "2026-12-12T10:03:00Z" });
    store.upsertRound({ caseId: "plan-b", round: 2, headSha: shaB, trigger: "manual", ruleIndex: 0, reason: "r2", agent: "codex", model: "gpt", effort: "high", family: "openai", terminalHandle: "tb", sessionId: "sb", orcaRunId: null, orcaTaskId: null, orcaDispatchId: null, startedAt: "2026-12-12T10:02:00Z", endedAt: null, result: null });
    store.close();

    const handlers = new Map<string, (req?: unknown) => Promise<unknown>>(), events = new Map<string, (ev?: unknown) => Promise<void> | void>();
    const posted: Array<{ event: string; payload: unknown }> = [], statusBars: Array<Record<string, unknown>> = [], storage = new Map<string, unknown>();
    let activeWs: "ws::a" | "ws::b" = "ws::a", listSessionsCalls = 0, releaseInitialA: (() => void) | null = null;
    const holdInitialA = new Promise<void>((res) => { releaseInitialA = res; });

    createPluginWorker({ v1DbPath: dbPath, discoverHosts: async () => ({ hosts: [{ hostId: "local", label: "Local", kind: "local" }] }) })({
      log: () => {},
      host: {
        has: () => true,
        call: async (method, params) => {
          if (method === "agent.listSessions") { listSessionsCalls += 1; if (listSessionsCalls === 1) await holdInitialA; return { sessions: [] }; }
          if (method === "workspace.list") return { workspaces: [{ id: "ws::a", path: repoA, hostId: "local" }, { id: "ws::b", path: repoB, hostId: "local" }] };
          if (method === "workspace.readContext") return activeWs === "ws::a" ? { workspaceId: "ws::a", branch: "main", displayName: "repoA", terminals: [] } : { workspaceId: "ws::b", branch: "main", displayName: "repoB", terminals: [] };
          if (method === "statusBar.update") { statusBars.push(params as Record<string, unknown>); return null; }
          return null;
        },
      },
      panels: { handle: (m, fn) => { handlers.set(m, fn as (req?: unknown) => Promise<unknown>); }, post: (event, payload) => { posted.push({ event, payload }); } },
      hooks: { on: () => {} },
      events: { on: (ev, fn): OrcaDisposable => { events.set(ev, fn as (p?: unknown) => Promise<void> | void); return { dispose: () => { events.delete(ev); } }; } },
      storage: { get: async (k) => storage.get(k) ?? null, set: async (k, v) => { storage.set(k, v); } },
    });

    for (let i = 0; i < 40 && listSessionsCalls === 0; i += 1) await new Promise((r) => setTimeout(r, 10));
    expect(listSessionsCalls).toBe(1);

    const wsChanged = events.get("workspace.changed")!;
    activeWs = "ws::b";
    const pB = Promise.resolve(wsChanged({ context: { workspaceId: "ws::b" } }));
    for (let i = 0; i < 40 && !posted.some((p) => p.event === "v1.workspaceHost.changed" && (p.payload as { workspaceId?: string }).workspaceId === "ws::b"); i += 1) {
      await new Promise((r) => setTimeout(r, 10));
    }
    activeWs = "ws::a";
    const pA = Promise.resolve(wsChanged({ context: { workspaceId: "ws::a" } }));
    for (let i = 0; i < 40 && !posted.some((p) => p.event === "v1.workspaceHost.changed" && (p.payload as { workspaceId?: string }).workspaceId === "ws::a"); i += 1) {
      await new Promise((r) => setTimeout(r, 10));
    }
    expect(posted.filter((p) => p.event === "v1.workspaceHost.changed").map((p) => (p.payload as { repoRoot?: string }).repoRoot)).toEqual([repoB, repoA]);
    expect(listSessionsCalls).toBe(1);

    statusBars.length = 0;
    releaseInitialA!();
    await Promise.all([pB, pA]);
    await new Promise((r) => setTimeout(r, 40));

    const snapUpdates = posted.filter((p) => p.event === "v1.snapshot.updated").map((p) => p.payload as V1PanelSnapshot);
    expect(snapUpdates.length).toBeGreaterThanOrEqual(1);
    expect(snapUpdates.map((s) => s.repoRoot)).toEqual(snapUpdates.map(() => repoA));
    const cachedSnap = (await handlers.get("v1.snapshot")!({ hostId: "local", cachedOnly: true })) as V1PanelSnapshot;
    expect(cachedSnap.repoRoot).toBe(repoA);
    expect(listSessionsCalls).toBe(1);
    expect(statusBars.length).toBeGreaterThanOrEqual(1);
    expect(String(statusBars.at(-1)?.["text"] ?? "")).toMatch(/^OwlGate · (?:Not delegated|未托管)/);
    const tip = String(statusBars.at(-1)?.["tooltip"] ?? "");
    expect(tip).toMatch(/2 (?:running|进行中)/);
    await deactivate();
    expect((storage.get("snapshotCache:v1:local") as V1PanelSnapshot | undefined)?.repoRoot).toBe(repoA);
  });
});
