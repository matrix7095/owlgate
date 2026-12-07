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
    Button: "Button",
    Callout: "Callout",
    EmptyState: "EmptyState",
    Heading: "Heading",
    List: "List",
    ListItem: "ListItem",
    Row: "Row",
    Separator: "Separator",
    Spinner: "Spinner",
    Stack: "Stack",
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
});

describe("Phase 6: V1 3-tab panel rendering (empty, populated, policy test button, jump error)", () => {
  it("renders empty states, populated 3 tabs, policy test callout, and missing-session jump notice", async () => {
    let currentSnap: V1PanelSnapshot = {
      repoRoot: "/repo",
      reviewers: [],
      oracles: [],
      policy: {
        source: "default",
        path: "/repo/policy/default.yaml",
        enforce: true,
        reviewerFamily: "prefer_cross",
        oracleCandidates: [{ agent: "claude", model: "claude-opus-5-5", effort: "xhigh" }],
        reviewerCandidates: [{ agent: "codex", model: "gpt-6.2-astra", effort: "high" }],
        rules: [{ index: 0, when: "default", then: "review" }],
      },
      refreshedAt: "2026-12-07T09:50:30Z",
    };

    const { Panel, setup } = loadV1PanelHarness({
      "v1.snapshot": () => currentSnap,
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

    // Render empty states across all 3 tabs
    setup({ subscriptions: [] });
    await Promise.resolve();
    const emptyTree = Panel();
    const emptyText = collectText(emptyTree);
    expect(emptyText).toContain("暂无 Reviewer 记录");
    expect(emptyText).toContain("暂无 Oracle 记录");
    expect(emptyText).toContain("用当前改动试跑");

    // Populate Reviewer & Oracle data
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

    const refreshBtn = findNodes(emptyTree, (n) => n.type === "Button" && collectText(n).includes("刷新"))[0];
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

    // Click Reviewer row -> jump returns workspace_fallback -> Callout shows "会话已不在 Orca 历史中"
    const revItem = findNodes(populatedTree, (n) => n.type === "ListItem" && String(n.props["label"]).includes("feat/ui"))[0];
    expect(revItem).toBeDefined();
    await (revItem!.props["onPress"] as () => Promise<void>)();
    await Promise.resolve();
    const afterJumpText = collectText(Panel());
    expect(afterJumpText).toContain(SESSION_MISSING_MESSAGE);

    // Click "用当前改动试跑" button -> Callout renders policy test result
    const testBtn = findNodes(populatedTree, (n) => n.type === "Button" && collectText(n).includes("用当前改动试跑"))[0];
    expect(testBtn).toBeDefined();
    await (testBtn!.props["onPress"] as () => Promise<void>)();
    await Promise.resolve();
    const afterPolicyText = collectText(Panel());
    expect(afterPolicyText).toContain("codex/gpt-6.2-astra");
    expect(afterPolicyText).toContain("跨家族");
  });
});
