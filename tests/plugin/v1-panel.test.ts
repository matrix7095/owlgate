import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { transformSync } from "esbuild";
import type { OrcaWorkerApi } from "orca/worker";
import { describe, expect, it } from "vitest";
import { SqliteV1Store } from "../../src/adapters/sqlite/store.js";
import {
  buildV1PanelSnapshot,
  jumpToV1Session,
  SESSION_MISSING_MESSAGE,
  type V1PanelSnapshot,
} from "../../src/apps/plugin/v1-panel-service.js";

interface RenderedNode {
  readonly type: unknown;
  readonly props: Record<string, unknown>;
  readonly children: readonly unknown[];
}

function collectText(node: unknown): string {
  if (node == null || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(collectText).join(" ");
  if (typeof node === "object") {
    const n = node as RenderedNode;
    const parts: string[] = [];
    for (const key of ["label", "title", "description"]) {
      if (typeof n.props?.[key] === "string") parts.push(n.props[key] as string);
    }
    if (n.props?.["trailing"]) parts.push(collectText(n.props["trailing"]));
    if (Array.isArray(n.children)) parts.push(n.children.map(collectText).join(" "));
    return parts.filter(Boolean).join(" ");
  }
  return "";
}

function findNodes(node: unknown, predicate: (n: RenderedNode) => boolean): RenderedNode[] {
  const out: RenderedNode[] = [];
  const walk = (cur: unknown): void => {
    if (!cur || typeof cur !== "object") return;
    if (Array.isArray(cur)) {
      for (const item of cur) walk(item);
      return;
    }
    const n = cur as RenderedNode;
    if (predicate(n)) out.push(n);
    if (n.props?.["trailing"]) walk(n.props["trailing"]);
    if (Array.isArray(n.children)) {
      for (const c of n.children) walk(c);
    }
  };
  walk(node);
  return out;
}

function loadV1PanelHarness(requests: Record<string, (payload?: unknown) => unknown>) {
  const src = readFileSync(join(process.cwd(), "src/apps/plugin/panel.tsx"), "utf8");
  const { code } = transformSync(src, {
    loader: "tsx",
    format: "cjs",
    jsxFactory: "h",
    jsxFragment: "Fragment",
    target: "es2022",
  });
  const atoms = new Map<string, { value: unknown }>();
  const fakeOrca = {
    atom: <T,>(kOrInit: unknown, init?: T) => {
      const a = { value: init === undefined ? kOrInit : init };
      if (typeof kOrInit === "string") atoms.set(kOrInit, a);
      return a;
    },
    read: <T,>(a: { value: T }) => a.value,
    set: <T,>(a: { value: T }, v: T) => {
      a.value = v;
    },
    env: { locale: "zh-CN", theme: { colorScheme: "dark" }, client: "desktop" },
    plugin: {
      request: async (method: string, payload?: unknown) => {
        const fn = requests[method];
        return fn ? fn(payload) : null;
      },
      on: () => ({ dispose() {} }),
    },
    Badge: "Badge",
    Box: "Box",
    Button: "Button",
    Callout: "Callout",
    EmptyState: "EmptyState",
    Heading: "Heading",
    IconButton: "IconButton",
    Input: "Input",
    List: "List",
    ListItem: "ListItem",
    Row: "Row",
    Select: "Select",
    Separator: "Separator",
    Spinner: "Spinner",
    Stack: "Stack",
    Switch: "Switch",
    Tab: "Tab",
    Tabs: "Tabs",
    Text: "Text",
  };

  const mod = { exports: {} as Record<string, unknown> };
  const fn = new Function("require", "module", "exports", "h", "Fragment", code);
  fn(
    (id: string) => {
      if (id === "orca") return fakeOrca;
      throw new Error(`Unexpected runtime import in panel.tsx: ${id}`);
    },
    mod,
    mod.exports,
    (type: unknown, props: Record<string, unknown> | null, ...children: unknown[]) => ({
      type,
      props: props ?? {},
      children: children.flat(),
    }),
    Symbol.for("Fragment"),
  );
  const Panel = mod.exports["default"] as () => RenderedNode;
  const setup = mod.exports["setup"] as (ctx: { subscriptions: unknown[] }) => void;
  return { Panel, setup, atoms, exports: mod.exports };
}

function makeFakeOrcaApi(hostCall: (method: string, params?: Record<string, unknown>) => Promise<unknown>): OrcaWorkerApi {
  return {
    log: () => {},
    host: { call: hostCall },
    panels: { handle: () => {}, post: () => {} },
    hooks: { on: () => {} },
    storage: { get: async () => null, set: async () => {} },
  };
}

describe("Phase 6: V1 Panel service (SQLite + agent.listSessions totalTokens + 3 jump paths)", () => {
  it("enriches Reviewer and Oracle rows with totalTokens from agent.listSessions (exact + S5 fallback)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "owlgate-phase6-svc-"));
    const dbPath = join(dir, "owlgate.v1.sqlite");
    const store = new SqliteV1Store(dbPath);
    try {
      store.upsertCase({
        caseId: "rev-1",
        role: "reviewer",
        kind: "review",
        repo: "matrix7095/owlgate",
        branch: "feat/panel",
        worktreePath: "/wt/repo",
        status: "pass",
        round: 2,
        baseSha: "aaa",
        lastReviewedSha: "bbb",
        planPath: null,
        planHash: null,
        createdAt: "2026-12-07T09:00:00Z",
        updatedAt: "2026-12-07T09:05:00Z",
      });
      store.upsertRound({
        caseId: "rev-1",
        round: 2,
        headSha: "bbb",
        trigger: "manual",
        ruleIndex: 2,
        reason: "命中规则 #2；无可用跨家族模型，已用同家族 claude-opus-5-5",
        agent: "claude",
        model: "claude-opus-5-5",
        effort: "high",
        family: "claude",
        orcaRunId: "run_1",
        orcaTaskId: "task_1",
        orcaDispatchId: "ctx_1",
        terminalHandle: "term_rev_1",
        sessionId: "sess-exact-1",
        result: '{"verdict":"PASS"}',
        startedAt: "2026-12-07T09:01:00Z",
        endedAt: "2026-12-07T09:05:00Z",
      });
      store.upsertCase({
        caseId: "arb-1",
        role: "oracle",
        kind: "arbitrate",
        repo: "matrix7095/owlgate",
        branch: "feat/panel",
        worktreePath: "/wt/repo",
        status: "decided",
        round: 1,
        baseSha: "aaa",
        lastReviewedSha: "bbb",
        planPath: "rev-1",
        planHash: null,
        createdAt: "2026-12-07T09:06:00Z",
        updatedAt: "2026-12-07T09:08:00Z",
      });
      store.upsertRound({
        caseId: "arb-1",
        round: 1,
        headSha: "bbb",
        trigger: "auto_arbitrate",
        ruleIndex: null,
        reason: "Oracle arbitration",
        agent: "codex",
        model: "gpt-6.2-astra",
        effort: "xhigh",
        family: "openai",
        orcaRunId: "run_2",
        orcaTaskId: "task_2",
        orcaDispatchId: "ctx_2",
        terminalHandle: "term_ora_1",
        sessionId: null, // forces S5 fallback match by workspaceId + agent + createdAt
        result: '{"kind":"arbitrate","result":"RULED"}',
        startedAt: "2026-12-07T09:06:00Z",
        endedAt: "2026-12-07T09:08:00Z",
      });
    } finally {
      store.close();
    }

    const orca = makeFakeOrcaApi(async (method) => {
      if (method === "agent.listSessions") {
        return {
          sessions: [
            {
              sessionId: "sess-exact-1",
              agent: "claude",
              workspaceId: "ws::/wt/repo",
              totalTokens: 32_500,
              running: false,
            },
            {
              sessionId: "sess-fallback-2",
              agent: "codex",
              workspaceId: "ws::/wt/repo",
              totalTokens: 14_800,
              running: true,
              createdAt: Date.parse("2026-12-07T09:06:05Z"),
              updatedAt: Date.parse("2026-12-07T09:07:00Z"),
            },
            {
              sessionId: "sess-wrong-time",
              agent: "codex",
              workspaceId: "ws::/wt/repo",
              totalTokens: 99_999,
              running: false,
              createdAt: null,
              updatedAt: Date.parse("2026-12-07T12:00:00Z"),
            },
          ],
        };
      }
      return null;
    });

    const snap = await buildV1PanelSnapshot(orca, { repoRoot: process.cwd(), v1DbPath: dbPath });
    expect(snap.reviewers).toHaveLength(1);
    expect(snap.reviewers[0]).toEqual(
      expect.objectContaining({
        branch: "feat/panel",
        verdictLabel: "PASS (同家族)",
        round: 2,
        arbitrated: true,
        sameFamily: true,
        totalTokens: 32_500,
        sessionId: "sess-exact-1",
      }),
    );
    expect(snap.oracles).toHaveLength(1);
    expect(snap.oracles[0]).toEqual(
      expect.objectContaining({
        kindLabel: "仲裁",
        conclusion: "RULED",
        totalTokens: 14_800,
        running: true,
        sessionId: "sess-fallback-2",
      }),
    );

    rmSync(dir, { recursive: true, force: true });
  });

  it("executes all 3 jump paths with strict Orca 1.4.292 Host API params: running -> terminal.focus; ended -> agent.resume({workspaceId,agent,sessionId}) + terminal.focus; missing -> workspace.open({workspaceId}) + notice", async () => {
    const calls: Array<{ method: string; params?: Record<string, unknown> }> = [];
    const orca = makeFakeOrcaApi(async (method, params) => {
      calls.push({ method, ...(params ? { params } : {}) });
      if (method === "agent.listSessions") {
        return {
          sessions: [
            { sessionId: "sess-live", agent: "codex", running: true, terminalId: "term-live-9" },
            { sessionId: "sess-done", agent: "claude", running: false, workspaceId: "ws-1" },
            { sessionId: "sess-done-no-ws", agent: "codex", running: false },
          ],
        };
      }
      if (method === "workspace.list") {
        return {
          workspaces: [
            { id: "ws-1", path: "/repo" },
            { id: "ws-wt-2", path: "/repo/wt" },
          ],
        };
      }
      if (method === "agent.resume") {
        return { terminalId: "term-resumed-7" };
      }
      return { ok: true };
    });

    // 1. Running session -> terminal.focus directly
    const rLive = await jumpToV1Session(orca, {
      sessionId: "sess-live",
      terminalHandle: "term-live-9",
      worktreePath: "/repo",
    });
    expect(rLive).toEqual({ ok: true, mode: "focused" });
    expect(calls.some((c) => c.method === "terminal.focus" && c.params?.["terminalId"] === "term-live-9")).toBe(true);

    // 2a. Ended session with workspaceId -> strict agent.resume({workspaceId, agent, sessionId}) + terminal.focus
    calls.length = 0;
    const rDone = await jumpToV1Session(orca, {
      sessionId: "sess-done",
      worktreePath: "/repo",
    });
    expect(rDone).toEqual({ ok: true, mode: "resumed" });
    expect(calls.map((c) => c.method)).toEqual(["agent.listSessions", "agent.resume", "terminal.focus"]);
    expect(calls[1]?.params).toEqual({
      workspaceId: "ws-1",
      agent: "claude",
      sessionId: "sess-done",
    });
    expect(calls[2]?.params).toEqual({ terminalId: "term-resumed-7" });

    // 2b. Ended session missing workspaceId -> resolves workspaceId via workspace.list, still strict params
    calls.length = 0;
    const rDoneNoWs = await jumpToV1Session(orca, {
      sessionId: "sess-done-no-ws",
      worktreePath: "/repo/wt",
    });
    expect(rDoneNoWs).toEqual({ ok: true, mode: "resumed" });
    expect(calls.map((c) => c.method)).toEqual([
      "agent.listSessions",
      "workspace.list",
      "agent.resume",
      "terminal.focus",
    ]);
    expect(calls[2]?.params).toEqual({
      workspaceId: "ws-wt-2",
      agent: "codex",
      sessionId: "sess-done-no-ws",
    });

    // 3. Missing session -> resolves workspaceId via workspace.list, calls strict workspace.open({workspaceId}) + notification
    calls.length = 0;
    const rMiss = await jumpToV1Session(orca, {
      sessionId: "sess-gone",
      worktreePath: "/repo/wt",
    });
    expect(rMiss).toEqual({
      ok: false,
      mode: "workspace_fallback",
      message: SESSION_MISSING_MESSAGE,
    });
    const openCall = calls.find((c) => c.method === "workspace.open");
    expect(openCall?.params).toEqual({ workspaceId: "ws-wt-2" });
    expect(
      calls.some(
        (c) => c.method === "notifications.show" && c.params?.["body"] === "会话已不在 Orca 历史中",
      ),
    ).toBe(true);
  });

  it("matches fallback sessions by opaque Orca 1.4.294 workspaceId via workspace.list map", async () => {
    const dir = mkdtempSync(join(tmpdir(), "owlgate-opaque-ws-"));
    const dbPath = join(dir, "owlgate.v1.sqlite");
    const store = new SqliteV1Store(dbPath);
    try {
      store.upsertCase({
        caseId: "rev-opaque-1",
        role: "reviewer",
        kind: "review",
        repo: "matrix7095/owlgate",
        branch: "feat/opaque",
        worktreePath: "/wt/target-repo",
        status: "pass",
        round: 1,
        baseSha: "111",
        lastReviewedSha: "222",
        planPath: null,
        planHash: null,
        createdAt: "2026-12-07T10:00:00Z",
        updatedAt: "2026-12-07T10:03:00Z",
      });
      store.upsertRound({
        caseId: "rev-opaque-1",
        round: 1,
        headSha: "222",
        trigger: "manual",
        ruleIndex: 0,
        reason: "default",
        agent: "codex",
        model: "gpt-6.2-astra",
        effort: "high",
        family: "openai",
        orcaRunId: "run_opaque",
        orcaTaskId: "task_opaque",
        orcaDispatchId: "ctx_opaque",
        terminalHandle: null,
        sessionId: null,
        result: '{"verdict":"PASS"}',
        startedAt: "2026-12-07T10:00:10Z",
        endedAt: "2026-12-07T10:03:00Z",
      });
    } finally {
      store.close();
    }

    let workspaceListCalls = 0;
    const orca = makeFakeOrcaApi(async (method) => {
      if (method === "workspace.list") {
        workspaceListCalls += 1;
        return {
          workspaces: [
            { id: "identity:wt2:local:11111111-aaaa-bbbb-cccc-000000000001", path: "/wt/other-repo" },
            { id: "identity:wt2:local:22222222-aaaa-bbbb-cccc-000000000002", path: "/wt/target-repo" },
          ],
        };
      }
      if (method === "agent.listSessions") {
        return {
          sessions: [
            {
              sessionId: "sess-wrong-ws",
              agent: "codex",
              workspaceId: "identity:wt2:local:11111111-aaaa-bbbb-cccc-000000000001",
              totalTokens: 99_000,
              running: false,
              createdAt: Date.parse("2026-12-07T10:00:10Z"),
            },
            {
              sessionId: "sess-opaque-hit",
              agent: "codex",
              workspaceId: "identity:wt2:local:22222222-aaaa-bbbb-cccc-000000000002",
              totalTokens: 45_678,
              running: false,
              createdAt: Date.parse("2026-12-07T10:00:15Z"),
            },
          ],
        };
      }
      return null;
    });

    const snap = await buildV1PanelSnapshot(orca, { repoRoot: process.cwd(), v1DbPath: dbPath });
    expect(workspaceListCalls).toBe(1);
    expect(snap.reviewers).toHaveLength(1);
    expect(snap.reviewers[0]).toEqual(
      expect.objectContaining({
        caseId: "rev-opaque-1",
        sessionId: "sess-opaque-hit",
        totalTokens: 45_678,
      }),
    );

    rmSync(dir, { recursive: true, force: true });
  });

  it("handles v1.jump edge cases: running without terminalHandle (terminal.list or workspace.open) and disabled agent.resume error", async () => {
    // Case A: running without terminalHandle -> terminal.list finds active terminal -> terminal.focus
    const callsA: Array<{ method: string; params?: Record<string, unknown> }> = [];
    const orcaA = makeFakeOrcaApi(async (method, params) => {
      callsA.push({ method, ...(params ? { params } : {}) });
      if (method === "agent.listSessions") {
        return {
          sessions: [
            {
              sessionId: "sess-run-no-handle",
              agent: "codex",
              workspaceId: "identity:wt2:local:run-1",
              running: true,
            },
          ],
        };
      }
      if (method === "terminal.list") {
        return {
          terminals: [
            {
              handle: "term_live_resolved",
              workspaceId: "identity:wt2:local:run-1",
              agentIdentity: "codex",
            },
          ],
        };
      }
      return { ok: true };
    });

    const resA = await jumpToV1Session(orcaA, {
      sessionId: "sess-run-no-handle",
      terminalHandle: null,
      worktreePath: "/wt/run",
      agent: "codex",
    });
    expect(resA).toEqual({ ok: true, mode: "focused" });
    expect(
      callsA.some((c) => c.method === "terminal.focus" && c.params?.["terminalId"] === "term_live_resolved"),
    ).toBe(true);

    // Case B: running without terminalHandle & terminal.list unavailable -> workspace.open (NOT SESSION_MISSING_MESSAGE)
    const callsB: Array<{ method: string; params?: Record<string, unknown> }> = [];
    const orcaB = makeFakeOrcaApi(async (method, params) => {
      callsB.push({ method, ...(params ? { params } : {}) });
      if (method === "agent.listSessions") {
        return {
          sessions: [
            {
              sessionId: "sess-run-open-ws",
              agent: "claude",
              workspaceId: "identity:wt2:local:run-2",
              running: true,
            },
          ],
        };
      }
      if (method === "terminal.list") {
        throw new Error("method_not_found");
      }
      return { ok: true };
    });

    const resB = await jumpToV1Session(orcaB, {
      sessionId: "sess-run-open-ws",
      terminalHandle: null,
      worktreePath: "/wt/run-2",
      agent: "claude",
    });
    expect(resB.ok).toBe(true);
    expect(resB.mode).toBe("workspace_focused");
    expect(resB.message).not.toBe(SESSION_MISSING_MESSAGE);
    expect(
      callsB.some((c) => c.method === "workspace.open" && c.params?.["workspaceId"] === "identity:wt2:local:run-2"),
    ).toBe(true);

    // Case C: ended session with disabled agent -> agent.resume throws -> returns structured error, never throws
    const callsC: Array<{ method: string; params?: Record<string, unknown> }> = [];
    const orcaC = makeFakeOrcaApi(async (method, params) => {
      callsC.push({ method, ...(params ? { params } : {}) });
      if (method === "agent.listSessions") {
        return {
          sessions: [
            {
              sessionId: "sess-disabled-agent",
              agent: "opencode2",
              workspaceId: "identity:wt2:local:ws-3",
              running: false,
            },
          ],
        };
      }
      if (method === "agent.resume") {
        throw new Error("action_failed: Selected agent is disabled");
      }
      return { ok: true };
    });

    const resC = await jumpToV1Session(orcaC, {
      sessionId: "sess-disabled-agent",
      worktreePath: "/wt/ws-3",
      agent: "opencode2",
    });
    expect(resC.ok).toBe(false);
    expect(resC.mode).toBe("error");
    expect(resC.message).toContain("Selected agent is disabled");
    expect(callsC.some((c) => c.method === "notifications.show")).toBe(true);
  });
});

describe("Phase 6+: V1 4-tab panel rendering (host switching, model picker, config editing, policy test, jump error)", () => {
  it("renders empty states, populated tabs, host switching, model picker, config save, policy test, and missing-session jump notice", async () => {
    const basePolicy = {
      source: "default" as const,
      path: "/repo/policy/default.yaml",
      enforce: true,
      reviewerFamily: "prefer_cross" as const,
      review: {
        reviewer_family: "prefer_cross" as const,
        arbitrate_after: 3,
        max_rounds: 6,
        rotate_after_rounds: 3,
        rotate_after_tokens: 400_000,
        timeout_minutes: 30,
      },
      oracleCandidates: [{ agent: "claude", model: "claude-opus-5-5", effort: "xhigh" }],
      reviewerCandidates: [{ agent: "codex", model: "gpt-6.2-astra", effort: "high" }],
      rules: [{ index: 0, when: "default", then: "review" }],
    };

    const hosts = [
      { hostId: "local", label: "本地", kind: "local" as const, reachable: true, stale: false },
      { hostId: "env:Gcp", label: "Gcp", kind: "environment" as const, reachable: true, stale: false },
    ];

    let currentSnap: V1PanelSnapshot = {
      hostId: "local",
      hosts,
      repos: [{ path: "/repo", name: "owlgate" }],
      repoRoot: "/repo",
      pluginVersion: "1.0.1",
      cliVersion: "1.0.1",
      cliMissing: false,
      cliUpdateAvailable: false,
      presence: "online",
      paused: false,
      reviewers: [],
      oracles: [],
      policy: basePolicy,
      refreshedAt: "2026-12-07T09:50:30Z",
    };

    const savedPayloads: unknown[] = [];
    const presenceCalls: unknown[] = [];
    const pauseCalls: unknown[] = [];
    const installCalls: unknown[] = [];
    const snapshotRequests: unknown[] = [];

    const { Panel, setup } = loadV1PanelHarness({
      "v1.snapshot": (payload) => {
        snapshotRequests.push(payload);
        const req = (payload ?? {}) as { hostId?: string };
        if (req.hostId === "env:Gcp") {
          return {
            ...currentSnap,
            hostId: "env:Gcp",
            repoRoot: "/remote/owlgate",
            repos: [{ path: "/remote/owlgate", name: "owlgate" }],
            cliVersion: "1.0.0",
            cliUpdateAvailable: true,
            presence: "resting",
          };
        }
        return currentSnap;
      },
      "v1.models.list": (payload) => ({
        ok: true,
        hostId: ((payload as { hostId?: string })?.hostId) ?? "local",
        models: [
          {
            id: "claude/claude-opus-5-5",
            agent: "claude",
            model: "claude-opus-5-5",
            family: "claude",
            label: "Claude Opus 5.5",
            efforts: ["low", "medium", "high", "xhigh"],
          },
          {
            id: "codex/gpt-6.2-astra",
            agent: "codex",
            model: "gpt-6.2-astra",
            family: "openai",
            label: "GPT-6.2 Astra",
            efforts: ["low", "medium", "high", "xhigh"],
          },
          {
            id: "antigravity/gemini-3.5-pro",
            agent: "antigravity",
            model: "gemini-3.5-pro",
            family: "gemini",
            label: "Gemini 3.5 Pro",
            efforts: ["low", "medium", "high"],
          },
        ],
      }),
      "v1.config.save": (payload) => {
        savedPayloads.push(payload);
        return { ok: true, message: "策略配置已保存", snapshot: currentSnap };
      },
      "v1.presence.set": (payload) => {
        presenceCalls.push(payload);
        const mode = (payload as { mode: "online" | "resting" }).mode;
        currentSnap = { ...currentSnap, presence: mode };
        return { ok: true, message: "已切换托管模式", snapshot: currentSnap };
      },
      "v1.pause.set": (payload) => {
        pauseCalls.push(payload);
        const paused = (payload as { paused: boolean }).paused;
        currentSnap = { ...currentSnap, paused };
        return { ok: true, message: "已切换暂停状态", snapshot: currentSnap };
      },
      "v1.installCli": (payload) => {
        installCalls.push(payload);
        return { ok: true, message: "CLI 已更新" };
      },
      "v1.jump": () => ({ ok: false, mode: "workspace_fallback", message: SESSION_MISSING_MESSAGE }),
      "v1.policyTest": () => ({
        ok: true,
        action: "review",
        ruleIndex: 0,
        reason: "命中默认规则 #0",
        agent: "codex",
        model: "gpt-6.2-astra",
        effort: "high",
        family: "openai",
        crossFamily: true,
      }),
    });

    // Render empty states across all 4 tabs
    setup({ subscriptions: [] });
    await Promise.resolve();
    await Promise.resolve();
    const emptyTree = Panel();
    const emptyText = collectText(emptyTree);
    expect(emptyText).toContain("暂无 Reviewer 记录");
    expect(emptyText).toContain("暂无 Oracle 记录");
    expect(emptyText).toContain("用当前改动试跑");
    expect(emptyText).toContain("工作区与运行状态");
    expect(emptyText).toContain("模型候选表");

    // Populate Reviewer & Oracle data and press refresh IconButton
    currentSnap = {
      ...currentSnap,
      reviewers: [
        {
          caseId: "rev-9",
          repo: "matrix7095/owlgate",
          branch: "feat/ui",
          worktreePath: "/repo",
          status: "pass",
          verdictLabel: "PASS",
          round: 2,
          arbitrated: true,
          sameFamily: false,
          userSkipped: false,
          modelLabel: "codex/gpt-6.2-astra",
          agent: "codex",
          totalTokens: 18_400,
          running: false,
          sessionId: "sess-1",
          terminalHandle: "term-1",
          startedAt: "2026-12-07T09:00:00Z",
          updatedAt: "2026-12-07T09:05:00Z",
        },
      ],
      oracles: [
        {
          caseId: "plan-9",
          title: "v1-oracle-reviewer.md",
          kind: "plan",
          kindLabel: "方案",
          conclusion: "APPROVE",
          status: "approve",
          worktreePath: "/repo",
          modelLabel: "claude/claude-opus-5-5",
          agent: "claude",
          totalTokens: 25_600,
          running: false,
          sessionId: "sess-2",
          terminalHandle: "term-2",
          startedAt: "2026-12-07T09:00:00Z",
          updatedAt: "2026-12-07T09:05:00Z",
        },
      ],
    };

    const refreshBtn = findNodes(
      emptyTree,
      (n) => n.type === "IconButton" && n.props["label"] === "刷新",
    )[0];
    expect(refreshBtn).toBeDefined();
    await (refreshBtn!.props["onPress"] as () => Promise<void>)();
    await Promise.resolve();
    const populatedTree = Panel();
    const popText = collectText(populatedTree);
    expect(popText).toContain("feat/ui · PASS");
    expect(popText).toContain("已仲裁");
    expect(popText).toContain("18.4k tokens");
    expect(popText).toContain("[方案] v1-oracle-reviewer.md");
    expect(popText).toContain("25.6k tokens");

    // Assert strict Orca 1.4.294 component props across rendered tree
    const allListItems = findNodes(populatedTree, (n) => n.type === "ListItem");
    expect(allListItems.length).toBeGreaterThan(0);
    for (const item of allListItems) {
      expect(item.props["label"]).toBeUndefined();
      expect(item.props["trailing"]).toBeUndefined();
    }
    for (const stack of findNodes(populatedTree, (n) => n.type === "Stack")) {
      expect(stack.props["padding"]).toBeUndefined();
    }
    for (const btn of findNodes(populatedTree, (n) => n.type === "Button")) {
      expect(["solid", "outline", "ghost", undefined]).toContain(btn.props["variant"]);
    }
    for (const heading of findNodes(populatedTree, (n) => n.type === "Heading")) {
      expect([1, 2, 3, undefined]).toContain(heading.props["level"]);
    }

    // Click Reviewer row -> jump returns workspace_fallback -> Callout shows "会话已不在 Orca 历史中"
    const revItem = findNodes(populatedTree, (n) => n.type === "ListItem" && collectText(n).includes("feat/ui"))[0];
    expect(revItem).toBeDefined();
    await (revItem!.props["onPress"] as () => Promise<void>)();
    await Promise.resolve();
    expect(collectText(Panel())).toContain(SESSION_MISSING_MESSAGE);

    // Click "用当前改动试跑" button -> Callout renders policy test result
    const testBtn = findNodes(populatedTree, (n) => n.type === "Button" && collectText(n).includes("用当前改动试跑"))[0];
    expect(testBtn).toBeDefined();
    await (testBtn!.props["onPress"] as () => Promise<void>)();
    await Promise.resolve();
    const afterPolicyText = collectText(Panel());
    expect(afterPolicyText).toContain("codex/gpt-6.2-astra");
    expect(afterPolicyText).toContain("跨家族");

    // Interactive model picker & config edits: open Oracle candidate 1, switch model & effort, toggle enforce, save
    const oracleCandItem = findNodes(
      Panel(),
      (n) => n.type === "ListItem" && collectText(n).includes("claude/claude-opus-5-5") && collectText(n).includes("切换"),
    )[0];
    expect(oracleCandItem).toBeDefined();
    (oracleCandItem!.props["onPress"] as () => void)();
    const pickerTree = Panel();
    expect(collectText(pickerTree)).toContain("Claude Opus 5.5");

    const effortSel = findNodes(
      pickerTree,
      (n) => n.type === "Select" && String(n.props["label"]).includes("Oracle 候选模型 候选 1 思考强度"),
    )[0];
    expect(effortSel).toBeDefined();
    (effortSel!.props["onChange"] as (v: string) => void)("high");

    const enforceSwitch = findNodes(
      Panel(),
      (n) => n.type === "Switch" && String(n.props["label"]).includes("enforce"),
    )[0];
    expect(enforceSwitch).toBeDefined();
    (enforceSwitch!.props["onChange"] as (checked: boolean) => void)(false);

    const familySel = findNodes(
      Panel(),
      (n) => n.type === "Select" && n.props["label"] === "Reviewer 家族策略",
    )[0];
    expect(familySel).toBeDefined();
    (familySel!.props["onChange"] as (v: string) => void)("require_cross");

    const saveBtn = findNodes(
      Panel(),
      (n) => n.type === "Button" && collectText(n).includes("保存配置"),
    )[0];
    expect(saveBtn).toBeDefined();
    await (saveBtn!.props["onPress"] as () => Promise<void>)();
    await Promise.resolve();
    expect(savedPayloads).toHaveLength(1);
    expect(savedPayloads[0]).toEqual(
      expect.objectContaining({
        hostId: "local",
        repoRoot: "/repo",
        patch: expect.objectContaining({
          enforce: false,
          review: expect.objectContaining({ reviewer_family: "require_cross" }),
        }),
      }),
    );

    // Presence & Pause switches call v1.presence.set and v1.pause.set
    const presenceSel = findNodes(Panel(), (n) => n.type === "Select" && n.props["label"] === "托管模式")[0];
    await (presenceSel!.props["onChange"] as (v: string) => Promise<void>)("resting");
    expect(presenceCalls[0]).toEqual(expect.objectContaining({ hostId: "local", mode: "resting" }));

    const pauseSwitch = findNodes(Panel(), (n) => n.type === "Switch" && String(n.props["label"]).includes("暂停新派发"))[0];
    await (pauseSwitch!.props["onChange"] as (checked: boolean) => Promise<void>)(true);
    expect(pauseCalls[0]).toEqual(expect.objectContaining({ hostId: "local", paused: true }));

    // Host switching to paired environment env:Gcp shows CLI update button & triggers v1.installCli
    const hostSel = findNodes(Panel(), (n) => n.type === "Select" && n.props["label"] === "服务器主机")[0];
    expect(hostSel).toBeDefined();
    await (hostSel!.props["onChange"] as (v: string) => Promise<void>)("env:Gcp");
    await Promise.resolve();
    await Promise.resolve();
    expect(snapshotRequests.some((r) => (r as { hostId?: string })?.hostId === "env:Gcp")).toBe(true);
    const remoteTree = Panel();
    expect(collectText(remoteTree)).toContain("升级 v1.0.1");
    const upgradeBtn = findNodes(remoteTree, (n) => n.type === "Button" && collectText(n).includes("升级 v1.0.1"))[0];
    expect(upgradeBtn).toBeDefined();
    await (upgradeBtn!.props["onPress"] as () => Promise<void>)();
    expect(installCalls[0]).toEqual(expect.objectContaining({ hostId: "env:Gcp", versionTag: "v1.0.1" }));
  });
});
