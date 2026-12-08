import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { transformSync } from "esbuild";
import type { OrcaWorkerApi } from "orca/worker";
import { describe, expect, it, vi } from "vitest";
import { computeRoundsDurationMs, LocalTranscriptTokenResolver } from "../../src/adapters/fs/session-tokens.js";
import { loadPolicy } from "../../src/adapters/fs/policy.js";
import { promotePolicyKeys, unsetPolicyKeys } from "../../src/adapters/fs/policy-writer.js";
import { SqliteV1Store } from "../../src/adapters/sqlite/store.js";
import { formatModelCatalogWarning } from "../../src/apps/plugin/orca-env.js";
import { formatPolicyRuleZh } from "../../src/apps/plugin/policy-format.js";
import { buildPairedEnvSnapshot } from "../../src/apps/plugin/remote-host-service.js";
import {
  buildV1PanelSnapshot,
  jumpToV1Session,
  SESSION_MISSING_MESSAGE,
  type V1PanelSnapshot,
} from "../../src/apps/plugin/v1-panel-service.js";
import { createPluginWorker } from "../../src/apps/plugin/worker.js";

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

function loadV1PanelHarness(
  requests: Record<string, (payload?: unknown) => unknown>,
  opts: {
    readonly colorScheme?: "dark" | "light";
    readonly saveAsAvailable?: boolean;
    readonly initialStorage?: Readonly<Record<string, unknown>>;
  } = {},
) {
  const src = readFileSync(join(process.cwd(), "src/apps/plugin/panel.tsx"), "utf8");
  const { code } = transformSync(src, {
    loader: "tsx",
    format: "cjs",
    jsxFactory: "h",
    jsxFragment: "Fragment",
    target: "es2022",
  });
  const atoms = new Map<string, { value: unknown }>();
  const eventListeners = new Map<string, Set<(payload: unknown) => void>>();
  const fakeOrca = {
    atom: <T,>(kOrInit: unknown, init?: T) => {
      const hasInitialStorage =
        typeof kOrInit === "string" &&
        opts.initialStorage !== undefined &&
        Object.prototype.hasOwnProperty.call(opts.initialStorage, kOrInit);
      const a = {
        value: hasInitialStorage
          ? opts.initialStorage![kOrInit as string]
          : init === undefined
            ? kOrInit
            : init,
      };
      if (typeof kOrInit === "string") atoms.set(kOrInit, a);
      return a;
    },
    read: <T,>(a: { value: T }) => a.value,
    set: <T,>(a: { value: T }, v: T) => {
      a.value = v;
    },
    env: { locale: "zh-CN", theme: { colorScheme: opts.colorScheme ?? "dark" }, client: "desktop" },
    files: opts.saveAsAvailable
      ? { saveAs: async () => ({ status: "saved" }) }
      : undefined,
    plugin: {
      request: async (method: string, payload?: unknown, reqOpts?: { readonly timeoutMs?: number }) => {
        if (reqOpts?.timeoutMs !== undefined && reqOpts.timeoutMs > 120_000) {
          throw new Error(`Orca plugin.request timeoutMs ${reqOpts.timeoutMs} exceeds 120000 limit`);
        }
        const fn = requests[method];
        return fn ? fn(payload) : null;
      },
      on: (event: string, listener: (payload: unknown) => void) => {
        let set = eventListeners.get(event);
        if (!set) {
          set = new Set();
          eventListeners.set(event, set);
        }
        set.add(listener);
        return { dispose() { set!.delete(listener); } };
      },
    },
    Badge: "Badge",
    Box: "Box",
    Button: "Button",
    Callout: "Callout",
    CodeView: "CodeView",
    Collapsible: "Collapsible",
    EmptyState: "EmptyState",
    Field: "Field",
    Heading: "Heading",
    IconButton: "IconButton",
    Image: "Image",
    Input: "Input",
    KeyValue: "KeyValue",
    List: "List",
    ListItem: "ListItem",
    RelativeTime: "RelativeTime",
    Row: "Row",
    Select: "Select",
    Separator: "Separator",
    Skeleton: "Skeleton",
    Spinner: "Spinner",
    Stack: "Stack",
    Switch: "Switch",
    Tab: "Tab",
    Tabs: "Tabs",
    Text: "Text",
    Toolbar: "Toolbar",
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
    (type: unknown, props: Record<string, unknown> | null, ...children: unknown[]) => {
      if (typeof type === "function") {
        return (type as (p: Record<string, unknown>) => unknown)({
          ...(props ?? {}),
          children: children.flat(),
        });
      }
      return {
        type,
        props: props ?? {},
        children: children.flat(),
      };
    },
    Symbol.for("Fragment"),
  );
  const Panel = mod.exports["default"] as () => RenderedNode;
  const setup = mod.exports["setup"] as (ctx: { subscriptions: unknown[] }) => void;
  const emit = (event: string, payload: unknown): void => {
    for (const fn of eventListeners.get(event) ?? []) fn(payload);
  };
  return { Panel, setup, emit, atoms, exports: mod.exports };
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

describe("Phase 6+: V1 2-tab main + bottom-right Settings (Models / Policy / System) panel rendering", () => {
  it("formats policy rules in plain Chinese and deduplicates model catalog warnings", () => {
    expect(formatPolicyRuleZh({ when: { risk: "L2" }, then: { action: "human" } })).toEqual({
      title: "高风险改动（L2 红线）",
      actionLabel: "人工确认",
      actionTone: "warning",
    });
    expect(
      formatPolicyRuleZh({
        when: { paths: ["docs/**", "**/*.md", ".changeset/**"], only: true },
        then: { action: "skip" },
      }),
    ).toEqual({
      title: "仅改动文档或变更记录",
      subtitle: "docs/** · **/*.md · .changeset/**",
      actionLabel: "跳过审查",
      actionTone: "neutral",
    });
    expect(
      formatPolicyRuleZh({
        when: { paths: ["src/kernel/**", "schemas/**"] },
        then: { action: "review", effort: "xhigh" },
      }),
    ).toEqual({
      title: "涉及关键路径",
      subtitle: "src/kernel/** · schemas/**",
      actionLabel: "深度审查 · 超高",
      actionTone: "accent",
    });
    expect(
      formatPolicyRuleZh({
        when: { lines_changed: ">800" },
        then: { action: "review", effort: "xhigh" },
      }),
    ).toEqual({
      title: "单次改动超过 800 行",
      actionLabel: "深度审查 · 超高",
      actionTone: "accent",
    });
    expect(formatPolicyRuleZh({ default: true, then: { action: "review" } })).toEqual({
      title: "其余代码改动（兜底）",
      actionLabel: "标准审查",
      actionTone: "success",
    });

    expect(
      formatModelCatalogWarning(
        "claude",
        "claude: The provider did not return a model listing. (model_catalog_unavailable)",
      ),
    ).toBe("claude: The provider did not return a model listing. (model_catalog_unavailable)");
    expect(formatModelCatalogWarning("claude", "Claude: claude: failed")).toBe("claude: failed");
  });

  it("renders 2-tab main view with PNG brand icons, bottom-right Settings (Models/Policy/System), dry-run, diagnostics copy/export, and host switching", async () => {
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
      rules: [
        {
          index: 0,
          when: "risk=L2",
          then: "human",
          title: "高风险改动（L2 红线）",
          actionLabel: "人工确认",
          actionTone: "warning" as const,
        },
        {
          index: 1,
          when: 'paths=["docs/**","**/*.md"] (only)',
          then: "skip",
          title: "仅改动文档或变更记录",
          subtitle: "docs/** · **/*.md",
          actionLabel: "跳过审查",
          actionTone: "neutral" as const,
        },
        {
          index: 2,
          when: "default",
          then: "review",
          title: "其余代码改动（兜底）",
          actionLabel: "标准审查",
          actionTone: "success" as const,
        },
      ],
    };

    const hosts = [
      { hostId: "local", label: "本地", kind: "local" as const, reachable: true, stale: false },
      { hostId: "env:Gcp", label: "Gcp", kind: "environment" as const, reachable: true, stale: false },
    ];

    let currentSnap: V1PanelSnapshot = {
      hostId: "local",
      hosts,
      repos: [{ path: "/repo", name: "owlgate / main" }],
      repoRoot: "/repo",
      pluginVersion: "1.1.0",
      cliVersion: "1.1.0",
      cliMissing: false,
      cliUpdateAvailable: false,
      localCliPath: "/home/dev/.local/bin/owlgate",
      connection: "本机 CLI",
      presence: "online",
      paused: false,
      reviewers: [],
      oracles: [],
      policy: basePolicy,
      refreshedAt: "2026-12-08T02:30:00Z",
    };

    const savedPayloads: unknown[] = [];
    const presenceCalls: unknown[] = [];
    const pauseCalls: unknown[] = [];
    const installCalls: unknown[] = [];
    const checkUpdateCalls: unknown[] = [];
    const diagCopyCalls: unknown[] = [];
    const diagExportCalls: unknown[] = [];
    const diagClearCalls: unknown[] = [];
    const snapshotRequests: unknown[] = [];

    const { Panel, setup, exports: panelExports } = loadV1PanelHarness({
      "v1.workspaceHost": () => ({ hostId: "local", workspaceId: null, repoRoot: "/repo" }),
      "v1.snapshot": (payload) => {
        snapshotRequests.push(payload);
        const req = (payload ?? {}) as { hostId?: string };
        if (req.hostId === "env:Gcp") {
          return {
            ...currentSnap,
            hostId: "env:Gcp",
            repoRoot: "/remote/owlgate",
            repos: [{ path: "/remote/owlgate", name: "owlgate / main" }],
            cliVersion: "1.0.1",
            latestCliVersion: "1.2.0",
            cliUpdateAvailable: true,
            localCliPath: null,
            connection: "配对环境 Gcp",
            presence: "resting",
          };
        }
        return currentSnap;
      },
      "v1.models.list": (payload) => ({
        ok: true,
        hostId: ((payload as { hostId?: string })?.hostId) ?? "local",
        warnings: ["claude: claude: The provider did not return a model listing. (model_catalog_unavailable)"],
        error: "claude: claude: The provider did not return a model listing. (model_catalog_unavailable)",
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
        return { ok: true, message: "配置已保存", snapshot: currentSnap };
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
        return { ok: true, message: "CLI 已更新", snapshot: currentSnap };
      },
      "v1.checkUpdate": (payload) => {
        checkUpdateCalls.push(payload);
        return { ok: true, message: "当前已是最新版本（v1.1.0）", snapshot: currentSnap };
      },
      "diagnostics.list": () => ({
        entries: [
          {
            at: "2026-12-08T02:29:00Z",
            level: "warn",
            source: "worker",
            event: "v1.models.list",
            hostId: "local",
            detail: "claude: The provider did not return a model listing. (model_catalog_unavailable)",
          },
        ],
        reportText:
          "=== OwlGate Diagnostics ===\nclaude: The provider did not return a model listing. (model_catalog_unavailable)\n",
      }),
      "diagnostics.copy": (payload) => {
        diagCopyCalls.push(payload);
        return { ok: true };
      },
      "diagnostics.export": (payload) => {
        diagExportCalls.push(payload);
        return { ok: true, path: "/home/dev/.local/state/owlgate/logs/owlgate-diag.log" };
      },
      "diagnostics.clear": (payload) => {
        diagClearCalls.push(payload);
        return { ok: true };
      },
      "v1.jump": () => ({ ok: false, mode: "workspace_fallback", message: SESSION_MISSING_MESSAGE }),
      "v1.policyTest": () => ({
        ok: true,
        action: "review",
        ruleIndex: 2,
        reason: "命中兜底审查规则",
        agent: "codex",
        model: "gpt-6.2-astra",
        effort: "high",
        family: "openai",
        crossFamily: true,
      }),
    });

    // Verify theme-aware PNG brand icons all exist on disk
    const modelIconPath = panelExports["modelIconPath"] as (a: string, m: string, dark: boolean) => string | null;
    for (const [agent, model] of [
      ["claude", "claude-opus-5-5"],
      ["codex", "gpt-6.2-astra"],
      ["antigravity", "gemini-3.5-pro"],
      ["opencode", "deepseek-r1"],
      ["opencode", "qwen-3"],
      ["opencode", "grok-3"],
      ["opencode", "custom-model"],
    ] as const) {
      for (const isDark of [true, false]) {
        const iconPath = modelIconPath(agent, model, isDark);
        expect(iconPath, `${agent}/${model} dark=${String(isDark)}`).toBeTruthy();
        expect(existsSync(join(process.cwd(), iconPath!)), iconPath!).toBe(true);
      }
    }

    // 1. Main view has ONLY 2 tabs (Reviewer, Oracle) — NO Policy/Config top-level tab
    setup({ subscriptions: [] });
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    const emptyTree = Panel();
    const mainTabs = findNodes(emptyTree, (n) => n.type === "Tab");
    expect(mainTabs.map((t) => t.props["value"])).toEqual(["reviewer", "oracle"]);
    const emptyText = collectText(emptyTree);
    expect(emptyText).toContain("暂无审查记录");
    expect(emptyText).toContain("暂无 Oracle 记录");
    expect(emptyText).toContain("运行中");
    // Bottom-right Settings gear button exists in footer
    const settingsGearBtn = findNodes(
      emptyTree,
      (n) => n.type === "IconButton" && n.props["icon"] === "settings" && n.props["label"] === "设置",
    )[0];
    expect(settingsGearBtn).toBeDefined();

    // 2. Populate Reviewer & Oracle records -> verify plain Chinese badges & PNG brand icons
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
        {
          caseId: "rev-skip",
          repo: "matrix7095/owlgate",
          branch: "fix/docs-skip",
          worktreePath: "/repo",
          status: "skipped",
          verdictLabel: "用户跳过",
          round: 2,
          arbitrated: false,
          sameFamily: false,
          userSkipped: true,
          modelLabel: "—",
          agent: null,
          totalTokens: null,
          running: false,
          sessionId: null,
          terminalHandle: null,
          startedAt: "2026-12-07T09:06:00Z",
          updatedAt: "2026-12-07T09:06:00Z",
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
    await (refreshBtn!.props["onPress"] as () => Promise<void>)();
    await Promise.resolve();
    const populatedTree = Panel();
    // Verify pinned footer layout: root height=100%, scrollable middle box, non-shrinking footer with Settings button
    expect(populatedTree.type).toBe("Box");
    expect(populatedTree.props["height"]).toBe("100%");
    expect(populatedTree.props["minHeight"]).toBe(0);
    const scrollBodies = findNodes(
      populatedTree,
      (n) => n.type === "Box" && n.props["grow"] === true && n.props["scroll"] === "y" && n.props["minHeight"] === 0,
    );
    expect(scrollBodies.length).toBeGreaterThanOrEqual(1);
    const popText = collectText(populatedTree);
    expect(popText).toContain("feat/ui");
    expect(popText).toContain("R2·仲裁");
    expect(popText).toContain("5m");
    expect(popText).toContain("18.4k tok");
    expect(popText).toContain("通过");
    expect(popText).toContain("fix/docs-skip");
    expect(popText).toContain("用户跳过");
    expect(popText).toContain("[方案] v1-oracle-reviewer.md");
    expect(popText).toContain("25.6k tok");
    // Verify brand PNG icons rendered on Reviewer & Oracle rows, and OwlGate icon on skipped row
    const mainImages = findNodes(populatedTree, (n) => n.type === "Image");
    expect(mainImages.map((img) => img.props["src"])).toEqual(
      expect.arrayContaining(["assets/icons/openai-dark.png", "assets/icons/claude.png", "assets/icon.png"]),
    );
    // Verify compact xs title font on list items
    const rowTitleTexts = findNodes(
      populatedTree,
      (n) => n.type === "Text" && (collectText(n) === "feat/ui" || collectText(n) === "[方案] v1-oracle-reviewer.md"),
    );
    expect(rowTitleTexts.length).toBeGreaterThanOrEqual(2);
    for (const t of rowTitleTexts) expect(t.props["size"]).toBe("xs");

    // 3. Click Reviewer row -> missing session appears in unified top notice bar
    const revItem = findNodes(populatedTree, (n) => n.type === "ListItem" && collectText(n).includes("feat/ui"))[0];
    await (revItem!.props["onPress"] as () => Promise<void>)();
    await Promise.resolve();
    expect(collectText(Panel())).toContain(SESSION_MISSING_MESSAGE);
    // Dismiss unified notice
    const dismissBtn = findNodes(Panel(), (n) => n.type === "Button" && collectText(n).includes("关闭"))[0];
    expect(dismissBtn).toBeDefined();
    (dismissBtn!.props["onPress"] as () => void)();

    // 4. Open Settings via bottom-right gear button -> Toolbar with 2 segmented buttons (审查 / 系统)
    const gearBtn = findNodes(
      Panel(),
      (n) => n.type === "IconButton" && n.props["icon"] === "settings",
    )[0]!;
    (gearBtn.props["onPress"] as () => void)();
    await Promise.resolve();
    const settingsTree = Panel();
    const settingsToolbar = findNodes(settingsTree, (n) => n.type === "Toolbar" && n.props["label"] === "设置项")[0];
    expect(settingsToolbar).toBeDefined();
    expect(findNodes(settingsTree, (n) => n.type === "Tabs" && n.props["label"] === "设置项")).toHaveLength(0);
    const settingsBtns = findNodes(settingsToolbar, (n) => n.type === "Button");
    expect(settingsBtns.map((b) => collectText(b))).toEqual(["审查", "系统"]);
    expect(settingsBtns[0]!.props["variant"]).toBe("solid");
    expect(settingsBtns[1]!.props["variant"]).toBe("ghost");
    const settingsText = collectText(settingsTree);
    expect(settingsText).toContain("← 设置");
    expect(settingsText).toContain("3 个模型");
    expect(settingsText).toContain("高级：循环控制");
    // No read-only matching rules or dry-run button, no enable-candidate toggle
    expect(settingsText).not.toContain("匹配规则");
    expect(settingsText).not.toContain("试跑当前改动");
    expect(findNodes(settingsTree, (n) => n.type === "Switch" && String(n.props["label"] ?? "").includes("启用"))).toHaveLength(0);
    // ZERO yellow Callouts inside Review view even when partial model catalog warning existed!
    expect(findNodes(settingsTree, (n) => n.type === "Callout")).toHaveLength(0);
    expect(settingsText).not.toContain("模型目录读取提示");
    expect(settingsText).not.toContain("claude: claude:");

    // 5. Open Oracle candidate 1 picker in Review view -> verify PNG icons & plain Chinese effort
    const oracleCandItem = findNodes(
      settingsTree,
      (n) => n.type === "ListItem" && collectText(n).includes("Claude Opus 5.5") && collectText(n).includes("切换"),
    )[0];
    expect(oracleCandItem).toBeDefined();
    (oracleCandItem!.props["onPress"] as () => void)();
    const pickerTree = Panel();
    const pickerImages = findNodes(pickerTree, (n) => n.type === "Image");
    expect(pickerImages.length).toBeGreaterThan(2);
    const effortSel = findNodes(
      pickerTree,
      (n) => n.type === "Select" && String(n.props["label"]).includes("Oracle 候选 1 思考强度"),
    )[0];
    expect(effortSel).toBeDefined();
    (effortSel!.props["onChange"] as (v: string) => void)("high");

    const enforceSwitch = findNodes(
      Panel(),
      (n) => n.type === "Switch" && String(n.props["label"]).includes("未过审禁止推送"),
    )[0];
    expect(enforceSwitch).toBeDefined();
    (enforceSwitch!.props["onChange"] as (checked: boolean) => void)(false);

    const familySel = findNodes(
      Panel(),
      (n) => n.type === "Select" && n.props["label"] === "Reviewer 跨家族",
    )[0];
    expect(familySel).toBeDefined();
    (familySel!.props["onChange"] as (v: string) => void)("require_cross");

    const saveBtn = findNodes(Panel(), (n) => n.type === "Button" && collectText(n) === "保存")[0];
    expect(saveBtn).toBeDefined();
    await (saveBtn!.props["onPress"] as () => Promise<void>)();
    await Promise.resolve();
    expect(savedPayloads).toHaveLength(1);
    expect(savedPayloads[0]).toEqual(
      expect.objectContaining({
        hostId: "local",
        scope: "global",
        patch: expect.objectContaining({
          enforce: false,
          cross_family: expect.objectContaining({ reviewer: "require_cross" }),
        }),
      }),
    );
    // Unedited inherited review scalars & roles.reviewer must NOT be included in the save patch
    const sentPatch = (savedPayloads[0] as { patch: Record<string, unknown> }).patch;
    expect((sentPatch["review"] as Record<string, unknown>)?.["max_rounds"]).toBeUndefined();
    expect((sentPatch["roles"] as Record<string, unknown>)?.["reviewer"]).toBeUndefined();

    const pauseBtn = findNodes(Panel(), (n) => n.type === "IconButton" && n.props["label"] === "暂停派发")[0];
    await (pauseBtn!.props["onPress"] as () => Promise<void>)();
    expect(pauseCalls[0]).toEqual(expect.objectContaining({ hostId: "local", paused: true }));

    // 6. System view inside Settings: 3 clean modules (主机连接, 运行模式, 版本与维护) + 排查日志 & 环境详情; no 作用范围 or read-only 提示词模板
    const sysSegBtn = findNodes(Panel(), (n) => n.type === "Button" && collectText(n) === "系统")[0]!;
    (sysSegBtn.props["onPress"] as () => void)();
    await Promise.resolve();
    await Promise.resolve();
    const sysTree = Panel();
    const sysText = collectText(sysTree);
    expect(sysText).toContain("主机连接");
    expect(sysText).toContain("本机");
    expect(sysText).toContain("运行模式");
    expect(sysText).toContain("暂停自动派发");
    expect(sysText).toContain("版本与维护");
    expect(sysText).toContain("检查更新");
    expect(sysText).toContain("重装");
    expect(sysText).toContain("排查日志");
    expect(sysText).toContain("环境详情");
    expect(sysText).not.toContain("提示词模板");
    expect(findNodes(sysTree, (n) => n.type === "Select" && n.props["label"] === "作用范围")).toHaveLength(0);

    const presenceSel = findNodes(sysTree, (n) => n.type === "Select" && n.props["label"] === "休息托管")[0];
    expect(presenceSel).toBeDefined();
    await (presenceSel!.props["onChange"] as (v: string) => Promise<void>)("resting");
    expect(presenceCalls[0]).toEqual(expect.objectContaining({ hostId: "local", mode: "resting" }));

    const checkBtn = findNodes(sysTree, (n) => n.type === "Button" && collectText(n).includes("检查更新"))[0]!;
    await (checkBtn.props["onPress"] as () => Promise<void>)();
    expect(checkUpdateCalls).toHaveLength(1);

    const copyBtn = findNodes(sysTree, (n) => n.type === "Button" && collectText(n) === "复制")[0]!;
    (copyBtn.props["onPress"] as () => void)();
    await Promise.resolve();
    expect(diagCopyCalls).toHaveLength(1);

    const exportBtn = findNodes(sysTree, (n) => n.type === "Button" && collectText(n) === "导出")[0]!;
    (exportBtn.props["onPress"] as () => void)();
    await Promise.resolve();
    expect(diagExportCalls).toHaveLength(1);

    const clearBtn = findNodes(sysTree, (n) => n.type === "IconButton" && n.props["label"] === "清空日志")[0]!;
    (clearBtn.props["onPress"] as () => void)();
    await Promise.resolve();
    expect(diagClearCalls).toHaveLength(1);

    // Assert strict Orca 1.4.294 component props across rendered settings tree
    for (const tree of [populatedTree, pickerTree, sysTree]) {
      for (const item of findNodes(tree, (n) => n.type === "ListItem")) {
        expect(item.props["label"]).toBeUndefined();
        expect(item.props["trailing"]).toBeUndefined();
      }
      for (const stack of findNodes(tree, (n) => n.type === "Stack")) {
        expect(stack.props["padding"]).toBeUndefined();
      }
      for (const btn of findNodes(tree, (n) => n.type === "Button")) {
        expect(["solid", "outline", "ghost", undefined]).toContain(btn.props["variant"]);
        // Button must only contain text children (never nested JSX elements like Row/Image)
        for (const child of btn.children) {
          expect(typeof child === "string" || typeof child === "number" || child == null).toBe(true);
        }
      }
      for (const img of findNodes(tree, (n) => n.type === "Image")) {
        expect(img.props["size"]).toBe("full");
        expect(img.props["fit"]).toBe("contain");
        expect(img.props["width"]).toBeUndefined();
        expect(img.props["height"]).toBeUndefined();
      }
      const iconBoxes = findNodes(
        tree,
        (n) =>
          n.type === "Box" &&
          typeof n.props["width"] === "number" &&
          n.props["width"] === n.props["height"] &&
          n.props["width"] >= 14 &&
          n.props["width"] <= 18 &&
          n.props["shrink"] === false,
      );
      expect(iconBoxes.length).toBe(findNodes(tree, (n) => n.type === "Image").length);
      for (const heading of findNodes(tree, (n) => n.type === "Heading")) {
        expect([1, 2, 3, undefined]).toContain(heading.props["level"]);
      }
    }

    // 8. Host switching to paired environment env:Gcp shows compact upgrade button targeting bundled pluginVersion (1.1.0) & triggers v1.installCli without arbitrary versionTag
    const hostSel = findNodes(Panel(), (n) => n.type === "Select" && n.props["label"] === "服务器主机")[0]!;
    await (hostSel.props["onChange"] as (v: string) => Promise<void>)("env:Gcp");
    await Promise.resolve();
    await Promise.resolve();
    expect(snapshotRequests.some((r) => (r as { hostId?: string })?.hostId === "env:Gcp")).toBe(true);
    const remoteTree = Panel();
    expect(collectText(remoteTree)).toContain("升级至 v1.1.0");
    const upgradeBtn = findNodes(
      remoteTree,
      (n) => n.type === "Button" && String(n.props["tooltip"] ?? "").includes("升级 CLI 至 v1.1.0"),
    )[0]!;
    expect(upgradeBtn).toBeDefined();
    expect(collectText(upgradeBtn)).toBe("升级");
    await (upgradeBtn.props["onPress"] as () => Promise<void>)();
    expect(installCalls[0]).toEqual(expect.objectContaining({ hostId: "env:Gcp" }));
    expect((installCalls[0] as Record<string, unknown>)["versionTag"]).toBeUndefined();
  });

  it("shows cached snapshot immediately on switchHost without full-page loading, disables writes while stale, shows >1m red banner, and defers loadModels until Models tab", async () => {
    const staleIso = new Date(Date.now() - 120_000).toISOString();
    const freshIso = new Date().toISOString();
    const hosts = [
      { hostId: "local", label: "本地", kind: "local" as const, reachable: true, stale: false },
      { hostId: "env:Gcp", label: "Gcp", kind: "environment" as const, reachable: true, stale: false },
    ];
    const basePolicy = {
      source: "default" as const,
      path: "/repo/policy/default.yaml",
      enforce: true,
      reviewerFamily: "prefer_cross" as const,
      review: { reviewer_family: "prefer_cross" as const, arbitrate_after: 3, max_rounds: 6, rotate_after_rounds: 3, rotate_after_tokens: 400_000, timeout_minutes: 30 },
      oracleCandidates: [{ agent: "claude", model: "claude-opus-5-5", effort: "xhigh" }],
      reviewerCandidates: [{ agent: "codex", model: "gpt-6.2-astra", effort: "high" }],
      rules: [{ index: 0, when: "default", then: "review", title: "其余代码改动（兜底）", actionLabel: "标准审查", actionTone: "success" as const }],
    };
    const localSnap: V1PanelSnapshot = {
      hostId: "local", hosts, repos: [{ path: "/repo", name: "owlgate" }], repoRoot: "/repo",
      pluginVersion: "1.1.1", cliVersion: "1.1.1", cliMissing: false, cliUpdateAvailable: false,
      presence: "online", paused: false, reviewers: [], oracles: [], policy: basePolicy, refreshedAt: freshIso,
    };
    const cachedGcpSnap: V1PanelSnapshot = {
      ...localSnap,
      hostId: "env:Gcp",
      cliVersion: "1.0.0",
      cliUpdateAvailable: true,
      latestCliVersion: "1.1.1",
      refreshedAt: staleIso,
      lastSuccessAt: staleIso,
      reviewers: [{
        caseId: "gcp-cached-1", repo: "owlgate", branch: "feat/cached-gcp", worktreePath: "/remote/owlgate",
        status: "pass", verdictLabel: "PASS", round: 1, arbitrated: false, sameFamily: false, userSkipped: false,
        modelLabel: "codex/gpt-6.2-astra", agent: "codex", totalTokens: null, running: false,
        sessionId: null, terminalHandle: null, startedAt: staleIso, updatedAt: staleIso,
      }],
    };

    let resolveLiveGcp: ((snap: V1PanelSnapshot) => void) | null = null;
    let modelListCalls = 0;
    const { Panel, setup } = loadV1PanelHarness({
      "v1.workspaceHost": () => ({ hostId: "local", workspaceId: null, repoRoot: "/repo" }),
      "v1.models.list": () => {
        modelListCalls += 1;
        return { ok: true, hostId: "env:Gcp", models: [] };
      },
      "v1.snapshot": (payload) => {
        const req = (payload ?? {}) as { hostId?: string; cachedOnly?: boolean };
        if (req.hostId === "env:Gcp" && req.cachedOnly) return cachedGcpSnap;
        if (req.hostId === "env:Gcp") {
          return new Promise<V1PanelSnapshot>((r) => { resolveLiveGcp = r; });
        }
        return localSnap;
      },
    });

    setup({ subscriptions: [] });
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(modelListCalls).toBe(0); // Deferred on main view!

    // Switch to env:Gcp -> cached snapshot renders immediately while live fetch is pending
    const hostSel = findNodes(Panel(), (n) => n.type === "Select" && n.props["label"] === "服务器主机")[0]!;
    void (hostSel.props["onChange"] as (v: string) => void)("env:Gcp");
    await Promise.resolve();
    await Promise.resolve();
    expect(modelListCalls).toBe(0); // Still deferred!

    const midTree = Panel();
    expect(findNodes(midTree, (n) => n.type === "Spinner")).toHaveLength(0); // No full-page loading!
    const midText = collectText(midTree);
    expect(midText).toContain("feat/cached-gcp");
    expect(midText).toContain("连接中…");
    // >1m stale red banner shown at top
    const redCallout = findNodes(midTree, (n) => n.type === "Callout" && n.props["tone"] === "danger")[0];
    expect(redCallout).toBeDefined();
    expect(collectText(redCallout)).toContain("超过 1 分钟未更新");
    // Write button (upgrade CLI) is disabled while displaying stale cached snapshot
    const upgradeWhileStale = findNodes(midTree, (n) => n.type === "Button" && String(n.props["tooltip"] ?? "").includes("升级 CLI"))[0]!;
    expect(upgradeWhileStale.props["disabled"]).toBe(true);

    // Live snapshot resolves with failure retaining old data -> still shows data + red danger banner
    resolveLiveGcp!({ ...cachedGcpSnap, dataStale: true, hostError: "ssh timeout" });
    await Promise.resolve();
    await Promise.resolve();
    const errTree = Panel();
    expect(collectText(errTree)).toContain("feat/cached-gcp");
    expect(collectText(errTree)).toContain("ssh timeout");
    expect(collectText(errTree)).toContain("未更新 · 最后成功");
    expect(findNodes(errTree, (n) => n.type === "Callout" && n.props["tone"] === "danger")).toHaveLength(1);

    // Never-succeeded host (lastSuccessAt: null) never claims "最后成功"
    const { Panel: NeverPanel, setup: neverSetup } = loadV1PanelHarness(
      {
        "v1.workspaceHost": () => ({ hostId: "env:Gcp", workspaceId: "ws-gcp", repoRoot: null }),
        "v1.snapshot": () => ({ ...cachedGcpSnap, reviewers: [], dataStale: true, lastSuccessAt: null, refreshedAt: freshIso, hostError: "host unreachable" }),
      },
      { initialStorage: { activeHost: "env:Gcp" } },
    );
    neverSetup({ subscriptions: [] });
    await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
    const neverText = collectText(NeverPanel());
    expect(neverText).toContain("未更新 · 尚未连接成功");
    expect(neverText).not.toContain("最后成功");

    // Opening Settings -> Models tab triggers deferred loadModels
    const gearBtn = findNodes(errTree, (n) => n.type === "IconButton" && n.props["icon"] === "settings")[0]!;
    (gearBtn.props["onPress"] as () => void)();
    await Promise.resolve();
    expect(modelListCalls).toBe(1);
  });

  it("renders System tab cards (Connection stats/ping/RelativeTime/failure, Version outdated cmd, Policy layers ~, Model catalog) for remote and local hosts", async () => {
    const copied: string[] = [];
    let pingCount = 0;
    const okAt = Date.parse("2026-12-08T05:00:00.000Z");
    const remoteSnap: V1PanelSnapshot = {
      hostId: "env:Gcp",
      hosts: [
        { hostId: "local", label: "本地", kind: "local", reachable: true, stale: false, platform: "darwin" },
        { hostId: "env:Gcp", label: "Gcp", kind: "environment", reachable: true, stale: false, platform: "linux" },
      ],
      repos: [{ path: "/home/alice/work/owlgate", name: "owlgate" }],
      repoRoot: "/home/alice/work/owlgate",
      pluginVersion: "1.1.3", cliVersion: "1.0.0", cliMissing: false, cliUpdateAvailable: true,
      presence: "online", paused: false, reviewers: [], oracles: [],
      policy: {
        source: "repo", path: "/home/alice/work/owlgate/.owlgate/policy.yaml",
        layers: { global: "/home/alice/.config/owlgate/policy.yaml", repo: "/home/alice/work/owlgate/.owlgate/policy.yaml" },
        enforce: true, reviewerFamily: "prefer_cross",
        review: { reviewer_family: "prefer_cross", arbitrate_after: 3, max_rounds: 6, rotate_after_rounds: 3, rotate_after_tokens: 400_000, timeout_minutes: 30 },
        oracleCandidates: [], reviewerCandidates: [], rules: [],
      },
      connectionStats: { lastRoundTripMs: 1_800, medianRoundTripMs: 2_100, lastOkAt: okAt, lastError: null, spawnsPerCall: 2, platform: "linux", transport: "orca_subprocess" },
      modelCatalog: { count: 4, fetchedAt: okAt, warningCount: 1 },
      lastSuccessAt: "2026-12-08T05:00:00.000Z", refreshedAt: "2026-12-08T05:00:00.000Z",
    };

    const openSys = async (snap: V1PanelSnapshot, extra: Record<string, (p?: unknown) => unknown> = {}) => {
      const h = loadV1PanelHarness(
        {
          "v1.workspaceHost": () => ({ hostId: snap.hostId, workspaceId: "ws", repoRoot: snap.repoRoot }),
          "v1.snapshot": () => snap,
          "diagnostics.list": () => ({ entries: [], reportText: "" }),
          ...extra,
        },
        { initialStorage: { activeHost: snap.hostId } },
      );
      h.setup({ subscriptions: [] });
      await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
      (findNodes(h.Panel(), (n) => n.type === "IconButton" && n.props["icon"] === "settings")[0]!.props["onPress"] as () => void)();
      await Promise.resolve();
      (findNodes(h.Panel(), (n) => n.type === "Button" && collectText(n) === "系统")[0]!.props["onPress"] as () => void)();
      await Promise.resolve(); await Promise.resolve();
      return h;
    };

    const hRemote = await openSys(remoteSnap, {
      "v1.models.list": () => ({ ok: true, hostId: "env:Gcp", models: [1, 2, 3, 4].map((i) => ({ id: `codex/m${i}`, agent: "codex", model: `m${i}`, family: "openai", efforts: ["high"] })), warnings: ["codex timeout"] }),
      "v1.ping": () => { pingCount += 1; return { ok: true, durationMs: 900, cliVersion: "1.0.0", connectionStats: { ...remoteSnap.connectionStats!, lastRoundTripMs: 900, medianRoundTripMs: 1_500 } }; },
      "diagnostics.copy": (p) => { copied.push(String((p as { text?: string })?.text ?? "")); return { ok: true }; },
    });
    const tree = hRemote.Panel();
    const txt = collectText(tree);
    for (const expected of ["Gcp（linux）", "最近 1.8 s · 中位 2.1 s", "orca 子进程（2 进程/次）", "版本过旧", "npm install -g owlgate@1.1.3", "~/.config/owlgate/policy.yaml", "~/work/owlgate/.owlgate/policy.yaml", "4 个", "1 条"]) {
      expect(txt).toContain(expected);
    }
    expect(findNodes(tree, (n) => n.type === "RelativeTime" && n.props["at"] === okAt).length).toBeGreaterThanOrEqual(1);
    expect(findNodes(tree, (n) => n.type === "RelativeTime").length).toBeGreaterThanOrEqual(2);

    await (findNodes(tree, (n) => n.type === "Button" && collectText(n).includes("测速"))[0]!.props["onPress"] as () => Promise<void>)();
    expect(pingCount).toBe(1);
    expect(collectText(hRemote.Panel())).toContain("最近 900 ms · 中位 1.5 s");
    (findNodes(tree, (n) => n.type === "IconButton" && n.props["label"] === "复制升级命令")[0]!.props["onPress"] as () => void)();
    (findNodes(tree, (n) => n.type === "IconButton" && n.props["label"] === "复制全局策略路径")[0]!.props["onPress"] as () => void)();
    await Promise.resolve();
    expect(copied[0]).toContain("npm install -g owlgate@1.1.3 && ");
    expect(copied[1]).toBe("/home/alice/.config/owlgate/policy.yaml");

    const failTxt = collectText((await openSys({ ...remoteSnap, dataStale: true, hostError: "ssh reset", connectionStats: { ...remoteSnap.connectionStats!, lastError: "ssh reset" } })).Panel());
    for (const s of ["失败", "未更新 · 最后成功", "ssh reset", "最近 1.8 s · 中位 2.1 s"]) expect(failTxt).toContain(s);

    const noDataTxt = collectText((await openSys({ ...remoteSnap, connectionStats: { lastRoundTripMs: null, medianRoundTripMs: null, lastOkAt: null, lastError: null, spawnsPerCall: null, platform: "linux", transport: "orca_subprocess" }, lastSuccessAt: null })).Panel());
    expect(noDataTxt).toContain("—");
    expect(noDataTxt).not.toContain("最近 ");

    const { layers: _omitted, ...baseNoLayers } = remoteSnap.policy;
    const localTree = (await openSys({
      ...remoteSnap, hostId: "local", cliVersion: "1.1.3", cliUpdateAvailable: false,
      policy: { ...baseNoLayers, source: "default", path: "policy/default.yaml" },
      connectionStats: { lastRoundTripMs: null, medianRoundTripMs: null, lastOkAt: null, lastError: null, spawnsPerCall: null, platform: "darwin" },
      modelCatalog: { count: 0, fetchedAt: null, warningCount: 0 }, lastSuccessAt: null,
    })).Panel();
    const localTxt = collectText(localTree);
    for (const s of ["本地（darwin）", "本机", "无覆盖"]) expect(localTxt).toContain(s);
    expect(localTxt).not.toContain("最近 ");
    expect(localTxt).not.toContain("版本过旧");
    expect(findNodes(localTree, (n) => n.type === "Button" && collectText(n).includes("测速"))).toHaveLength(0);

    const hostApiTxt = collectText((await openSys({ ...remoteSnap, connectionStats: { ...remoteSnap.connectionStats!, transport: "host_api", spawnsPerCall: 0 } })).Panel());
    expect(hostApiTxt).toContain("进程内调用（0 进程/次）");

    // Windows paired host upgrade command must verify the installed CLI via `& $g version`,
    // check `rem owlgate-plugin-shim` before touching %LOCALAPPDATA%\owlgate\owlgate.cmd,
    // and never unconditionally remove user-owned owlgate.cmd.
    const winCopied: string[] = [];
    const hWin = await openSys(
      { ...remoteSnap, connectionStats: { ...remoteSnap.connectionStats!, platform: "win32" } },
      { "diagnostics.copy": (p) => { winCopied.push(String((p as { text?: string })?.text ?? "")); return { ok: true }; } },
    );
    (findNodes(hWin.Panel(), (n) => n.type === "IconButton" && n.props["label"] === "复制升级命令")[0]!.props["onPress"] as () => void)();
    await Promise.resolve();
    expect(winCopied[0]).toContain("npm install -g owlgate@1.1.3;");
    expect(winCopied[0]).toContain("& $g version");
    expect(winCopied[0]).toContain("rem owlgate-plugin-shim");
    expect(winCopied[0]).toContain('set `"PATH=$nd;%PATH%`"');
    expect(winCopied[0]).toContain('call `"$g`" %*');
    expect(winCopied[0]).toContain('$env:LOCALAPPDATA\\owlgate;$env:SystemRoot\\System32');
    expect(winCopied[0]).not.toMatch(/Remove-Item[^}]+owlgate\.cmd/i);
  });

  it("supports Settings scope grouping, dirty guard, candidate cards, inheritance actions, and POLICY_CONFLICT reload", async () => {
    const unsetCalls: unknown[] = [];
    const promoteCalls: unknown[] = [];
    const saveCalls: unknown[] = [];
    const globalPol = {
      source: "global" as const, path: "/home/dev/.config/owlgate/policy.yaml", enforce: true, reviewerFamily: "prefer_cross" as const,
      crossFamily: { reviewer: "prefer_cross" as const, oracle: "any" as const },
      fieldSources: { enforce: "global" as const, "cross_family.reviewer": "global" as const, "cross_family.oracle": "global" as const, "roles.reviewer": "global" as const, "roles.oracle": "global" as const, "review.max_rounds": "global" as const },
      hashes: { global: "hash-g1", repo: null },
      review: { reviewer_family: "prefer_cross" as const, arbitrate_after: 3, max_rounds: 6, rotate_after_rounds: 3, rotate_after_tokens: 400_000, timeout_minutes: 30 },
      oracleCandidates: [{ agent: "claude", model: "claude-opus-5-5", effort: "xhigh" }],
      reviewerCandidates: [{ agent: "claude", model: "missing-model", effort: "high" }, { agent: "codex", model: "gpt-6.2-astra", effort: "high", enabled: false }],
      rules: [{ index: 0, when: "default", then: "review", title: "其余代码改动（兜底）", actionLabel: "标准审查", actionTone: "success" as const }],
    };
    const repoPol = {
      ...globalPol, source: "repo" as const, path: "/repo-ov/.owlgate/policy.yaml", enforce: false,
      fieldSources: { ...globalPol.fieldSources, enforce: "repo" as const, "cross_family.reviewer": "repo" as const },
      hashes: { global: "hash-g1", repo: "hash-r1" },
    };
    const snap: V1PanelSnapshot = {
      hostId: "local", hosts: [{ hostId: "local", label: "本地", kind: "local", reachable: true, stale: false }],
      repos: [{ path: "/repo-plain", name: "plain", hasOverride: false }, { path: "/repo-ov", name: "overridden", hasOverride: true }],
      repoRoot: "/repo-ov", pluginVersion: "1.1.3", cliVersion: "1.1.3", cliMissing: false, cliUpdateAvailable: false,
      localCliPath: "/bin/owlgate", connection: "本机 CLI", presence: "online", paused: false,
      reviewers: [{ caseId: "r1", repo: "x", branch: "main", worktreePath: "/repo-ov", status: "pass", verdictLabel: "PASS", round: 1, arbitrated: false, sameFamily: false, userSkipped: false, modelLabel: "codex/gpt-6.2-astra", agent: "codex", totalTokens: 1000, running: false, sessionId: null, terminalHandle: null, startedAt: "2026-12-08T00:00:00Z", updatedAt: "2026-12-08T00:00:00Z" }],
      oracles: [], policy: globalPol, refreshedAt: "2026-12-08T00:00:00Z",
    };
    const h = loadV1PanelHarness({
      "v1.workspaceHost": () => ({ hostId: "local", workspaceId: "ws", repoRoot: "/repo-ov" }),
      "v1.snapshot": () => snap,
      "v1.models.list": () => ({ ok: true, hostId: "local", models: [{ id: "codex/gpt-6.2-astra", agent: "codex", model: "gpt-6.2-astra", family: "openai", efforts: ["high"] }] }),
      "v1.config.show": (p) => {
        const req = p as { scope?: string };
        return { ok: true, scope: req.scope ?? "global", policy: req.scope === "repo" ? repoPol : globalPol };
      },
      "v1.config.save": (p) => {
        saveCalls.push(p);
        return { ok: false, conflict: true, error: "文件已被其他地方修改，已重新读取", policy: { ...repoPol, enforce: true, hashes: { global: "hash-g1", repo: "hash-r2" } } };
      },
      "v1.config.unset": (p) => { unsetCalls.push(p); return { ok: true, message: "已恢复继承全局设置", policy: globalPol }; },
      "v1.config.promote": (p) => { promoteCalls.push(p); return { ok: true, message: "已设为全局默认并清理仓库覆盖", policy: globalPol }; },
    });
    h.setup({ subscriptions: [] });
    await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
    (findNodes(h.Panel(), (n) => n.type === "IconButton" && n.props["icon"] === "settings")[0]!.props["onPress"] as () => void)();
    await Promise.resolve(); await Promise.resolve();

    // Grouped scope options: 全局默认 first, overridden repos next with （有覆盖）, then other repos
    const tree1 = h.Panel();
    const scopeSel = findNodes(tree1, (n) => n.type === "Select" && n.props["label"] === "作用范围")[0]!;
    expect((scopeSel.props["options"] as { label: string }[]).map((o) => o.label)).toEqual(["全局默认", "overridden（有覆盖）", "plain"]);
    // Compact previous-version candidate rows: no #1/enable toggle/上次使用 clutter, inline move-up & delete IconButtons
    const txt1 = collectText(tree1);
    expect(txt1).toContain("当前主机未安装");
    expect(txt1).not.toContain("已停用");
    expect(txt1).not.toContain("上次使用：");
    expect(findNodes(tree1, (n) => n.type === "Switch" && String(n.props["label"] ?? "").includes("启用"))).toHaveLength(0);
    expect(findNodes(tree1, (n) => n.type === "IconButton" && n.props["icon"] === "delete").length).toBeGreaterThanOrEqual(2);
    expect(findNodes(tree1, (n) => n.type === "IconButton" && n.props["icon"] === "collapse").length).toBeGreaterThanOrEqual(2);

    // Dirty scope switch prompts 放弃修改？
    const oracleFamSel = findNodes(tree1, (n) => n.type === "Select" && n.props["label"] === "Oracle 跨家族")[0]!;
    (oracleFamSel.props["onChange"] as (v: string) => void)("require_cross");
    (findNodes(h.Panel(), (n) => n.type === "Select" && n.props["label"] === "作用范围")[0]!.props["onChange"] as (v: string) => void)("/repo-ov");
    expect(collectText(h.Panel())).toContain("放弃修改？");
    (findNodes(h.Panel(), (n) => n.type === "Button" && collectText(n) === "放弃修改")[0]!.props["onPress"] as () => void)();
    await Promise.resolve(); await Promise.resolve();

    // Repo scope shows Field source descriptions + 恢复继承 / 设为全局默认
    const repoTree = h.Panel();
    const repoTxt = collectText(repoTree);
    expect(repoTxt).toContain("仓库覆盖");
    expect(repoTxt).toContain("继承全局");
    await (findNodes(repoTree, (n) => n.type === "Button" && collectText(n) === "恢复继承")[0]!.props["onPress"] as () => Promise<void>)();
    expect(unsetCalls[0]).toEqual(expect.objectContaining({ scope: "repo", repoRoot: "/repo-ov", expectHash: "hash-r1" }));

    // Re-switch to /repo-ov, test promote + changed-only save with POLICY_CONFLICT reload
    (findNodes(h.Panel(), (n) => n.type === "Select" && n.props["label"] === "作用范围")[0]!.props["onChange"] as (v: string) => void)("/repo-plain");
    await Promise.resolve();
    (findNodes(h.Panel(), (n) => n.type === "Select" && n.props["label"] === "作用范围")[0]!.props["onChange"] as (v: string) => void)("/repo-ov");
    await Promise.resolve(); await Promise.resolve();
    await (findNodes(h.Panel(), (n) => n.type === "Button" && collectText(n) === "设为全局默认")[0]!.props["onPress"] as () => Promise<void>)();
    expect(promoteCalls[0]).toEqual(expect.objectContaining({ repoRoot: "/repo-ov", expectRepoHash: "hash-r1", expectGlobalHash: "hash-g1" }));

    (findNodes(h.Panel(), (n) => n.type === "Select" && n.props["label"] === "作用范围")[0]!.props["onChange"] as (v: string) => void)("/repo-plain");
    await Promise.resolve();
    (findNodes(h.Panel(), (n) => n.type === "Select" && n.props["label"] === "作用范围")[0]!.props["onChange"] as (v: string) => void)("/repo-ov");
    await Promise.resolve(); await Promise.resolve();
    (findNodes(h.Panel(), (n) => n.type === "Switch" && String(n.props["label"]).includes("未过审禁止推送"))[0]!.props["onChange"] as (v: boolean) => void)(true);
    await (findNodes(h.Panel(), (n) => n.type === "Button" && collectText(n) === "保存")[0]!.props["onPress"] as () => Promise<void>)();
    await Promise.resolve();
    expect(saveCalls[0]).toEqual(expect.objectContaining({ scope: "repo", repoRoot: "/repo-ov", expectHash: "hash-r1", patch: { enforce: true } }));
    expect(collectText(h.Panel())).toContain("文件已被其他地方修改，已重新读取");

    // Regression: omit expectHash when policy.hashes is undefined, and guard scope-switch race during in-flight save
    const noHashCalls: Record<string, unknown>[] = [];
    let releaseSave!: () => void;
    const { hashes: _dropHashes, ...polWithoutHashes } = globalPol;
    const hRace = loadV1PanelHarness({
      "v1.workspaceHost": () => ({ hostId: "local", workspaceId: "ws", repoRoot: "/repo-ov" }),
      "v1.snapshot": () => ({ ...snap, policy: polWithoutHashes }),
      "v1.models.list": () => ({ ok: true, hostId: "local", models: [] }),
      "v1.config.show": (p) => ({ ok: true, scope: (p as { scope?: string }).scope ?? "global", policy: (p as { scope?: string }).scope === "repo" ? { ...repoPol, enforce: false } : polWithoutHashes }),
      "v1.config.save": (p) => {
        noHashCalls.push(p as Record<string, unknown>);
        return new Promise((resolve) => {
          releaseSave = () => resolve({ ok: true, message: "ok", policy: { ...polWithoutHashes, enforce: false } });
        });
      },
    });
    hRace.setup({ subscriptions: [] });
    await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
    (findNodes(hRace.Panel(), (n) => n.type === "IconButton" && n.props["icon"] === "settings")[0]!.props["onPress"] as () => void)();
    await Promise.resolve(); await Promise.resolve();
    (findNodes(hRace.Panel(), (n) => n.type === "Switch" && String(n.props["label"]).includes("未过审禁止推送"))[0]!.props["onChange"] as (v: boolean) => void)(false);
    const saveP = (findNodes(hRace.Panel(), (n) => n.type === "Button" && collectText(n) === "保存")[0]!.props["onPress"] as () => Promise<void>)();
    await Promise.resolve();
    expect("expectHash" in noHashCalls[0]!).toBe(false);
    // Switch scope to /repo-ov while global save is still in flight; then change repo enforce=true before global save resolves
    (findNodes(hRace.Panel(), (n) => n.type === "Select" && n.props["label"] === "作用范围")[0]!.props["onChange"] as (v: string) => void)("/repo-ov");
    (findNodes(hRace.Panel(), (n) => n.type === "Button" && collectText(n) === "放弃修改")[0]!.props["onPress"] as () => void)();
    await Promise.resolve(); await Promise.resolve();
    (findNodes(hRace.Panel(), (n) => n.type === "Switch" && String(n.props["label"]).includes("未过审禁止推送"))[0]!.props["onChange"] as (v: boolean) => void)(true);
    releaseSave();
    await saveP;
    const afterRaceSwitch = findNodes(hRace.Panel(), (n) => n.type === "Switch" && String(n.props["label"]).includes("未过审禁止推送"))[0]!;
    expect(afterRaceSwitch.props["checked"]).toBe(true);

    // Regressions F1/F2/F3/F9:
    // F1: switching scope while v1.config.show is still loading locks editors/save;
    // F2: 设为全局默认 / 恢复继承 are disabled while dirty;
    // F3: closing & reopening Settings preserves dirty draft in same scope;
    // F9: partial/failed model catalog shows 模型目录暂不可用 instead of 当前主机未安装此模型
    const hGuard = loadV1PanelHarness({
      "v1.workspaceHost": () => ({ hostId: "local", workspaceId: "ws", repoRoot: "/repo-ov" }),
      "v1.snapshot": () => ({ ...snap, policy: repoPol }),
      "v1.models.list": () => ({ ok: true, hostId: "local", models: [], warnings: ["claude: timeout"], error: "claude: timeout" }),
      "v1.config.show": (p) => (p as { scope?: string }).scope === "repo" ? new Promise(() => {}) : { ok: true, scope: "global", policy: globalPol },
    });
    hGuard.setup({ subscriptions: [] });
    await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
    const toggleSettings = () => (findNodes(hGuard.Panel(), (n) => n.type === "IconButton" && n.props["icon"] === "settings")[0]!.props["onPress"] as () => void)();
    toggleSettings();
    await Promise.resolve(); await Promise.resolve();
    expect(collectText(hGuard.Panel())).toContain("模型目录暂不可用");
    // F3: edit enforce switch, close & reopen Settings -> dirty draft preserved
    (findNodes(hGuard.Panel(), (n) => n.type === "Switch" && String(n.props["label"]).includes("未过审禁止推送"))[0]!.props["onChange"] as (v: boolean) => void)(false);
    toggleSettings();
    toggleSettings();
    await Promise.resolve(); await Promise.resolve();
    expect(findNodes(hGuard.Panel(), (n) => n.type === "Switch" && String(n.props["label"]).includes("未过审禁止推送"))[0]!.props["checked"]).toBe(false);
    // F1: switch to /repo-ov while v1.config.show never resolves -> editors locked
    (findNodes(hGuard.Panel(), (n) => n.type === "Select" && n.props["label"] === "作用范围")[0]!.props["onChange"] as (v: string) => void)("/repo-ov");
    (findNodes(hGuard.Panel(), (n) => n.type === "Button" && collectText(n) === "放弃修改")[0]!.props["onPress"] as () => void)();
    expect(findNodes(hGuard.Panel(), (n) => n.type === "Select" && n.props["label"] === "Oracle 跨家族")[0]!.props["disabled"]).toBe(true);
    // F2: on loaded repo scope with override, editing makes 设为全局默认 disabled
    const hF2 = loadV1PanelHarness({
      "v1.workspaceHost": () => ({ hostId: "local", workspaceId: "ws", repoRoot: "/repo-ov" }),
      "v1.snapshot": () => ({ ...snap, policy: repoPol }),
      "v1.models.list": () => ({ ok: true, hostId: "local", models: [] }),
      "v1.config.show": (p) => ({ ok: true, scope: (p as { scope?: string }).scope ?? "global", policy: (p as { scope?: string }).scope === "repo" ? repoPol : globalPol }),
    });
    hF2.setup({ subscriptions: [] });
    await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
    (findNodes(hF2.Panel(), (n) => n.type === "IconButton" && n.props["icon"] === "settings")[0]!.props["onPress"] as () => void)();
    await Promise.resolve(); await Promise.resolve();
    (findNodes(hF2.Panel(), (n) => n.type === "Select" && n.props["label"] === "作用范围")[0]!.props["onChange"] as (v: string) => void)("/repo-ov");
    await Promise.resolve(); await Promise.resolve();
    (findNodes(hF2.Panel(), (n) => n.type === "Switch" && String(n.props["label"]).includes("未过审禁止推送"))[0]!.props["onChange"] as (v: boolean) => void)(true);
    expect(findNodes(hF2.Panel(), (n) => n.type === "Button" && collectText(n) === "设为全局默认")[0]!.props["disabled"]).toBe(true);
    expect(findNodes(hF2.Panel(), (n) => n.type === "Button" && collectText(n) === "恢复继承")[0]!.props["disabled"]).toBe(true);
  });

  it("consumes snapshot.globalPolicy on switchHost with zero redundant v1.config.show RPCs, runs snapshot before loadModels, and restores cached models without flashing empty", async () => {
    const callOrder: string[] = [];
    let configShowCalls = 0;
    const globalPolLocal = {
      source: "global" as const, path: "/Users/me/.config/owlgate/policy.yaml", enforce: true, reviewerFamily: "prefer_cross" as const,
      crossFamily: { reviewer: "prefer_cross" as const, oracle: "prefer_cross" as const },
      hashes: { global: "h-loc", repo: null },
      review: { reviewer_family: "prefer_cross" as const, arbitrate_after: 3, max_rounds: 6, rotate_after_rounds: 3, rotate_after_tokens: 400_000, timeout_minutes: 30 },
      oracleCandidates: [{ agent: "claude", model: "claude-opus-5-5", effort: "xhigh" }],
      reviewerCandidates: [{ agent: "codex", model: "gpt-6.2-astra", effort: "high" }],
      rules: [],
    };
    const globalPolGcp = {
      ...globalPolLocal,
      path: "/home/Administrator/.config/owlgate/policy.yaml",
      enforce: false,
      hashes: { global: "h-gcp", repo: null },
    };
    const hosts = [
      { hostId: "local", label: "本地", kind: "local" as const, reachable: true, stale: false, platform: "darwin" },
      { hostId: "env:Gcp", label: "Gcp", kind: "environment" as const, reachable: true, stale: false, platform: "linux" },
    ];
    const localSnap: V1PanelSnapshot = {
      hostId: "local", hosts, repos: [{ path: "/repo", name: "repo" }], repoRoot: "/repo",
      pluginVersion: "1.7.0", cliVersion: "1.7.0", cliMissing: false, cliUpdateAvailable: false,
      presence: "online", paused: false, reviewers: [], oracles: [],
      policy: globalPolLocal, globalPolicy: globalPolLocal, refreshedAt: "2026-12-08T10:00:00Z",
    };
    const gcpSnap: V1PanelSnapshot = {
      hostId: "env:Gcp", hosts, repos: [{ path: "/home/Administrator/owlgate", name: "owlgate" }], repoRoot: "/home/Administrator/owlgate",
      pluginVersion: "1.7.0", cliVersion: "1.7.0", cliMissing: false, cliUpdateAvailable: false,
      presence: "online", paused: false, reviewers: [], oracles: [],
      policy: globalPolGcp, globalPolicy: globalPolGcp,
      connectionStats: { lastRoundTripMs: 420, medianRoundTripMs: 510, lastOkAt: Date.parse("2026-12-08T10:00:00Z"), lastError: null, spawnsPerCall: 0, platform: "linux", transport: "host_api" },
      refreshedAt: "2026-12-08T10:00:00Z",
    };
    const gcpModels = [{ id: "codex/gpt-6.2-astra", agent: "codex", model: "gpt-6.2-astra", family: "openai", efforts: ["high" as const] }];

    const h = loadV1PanelHarness({
      "v1.workspaceHost": () => ({ hostId: "local", workspaceId: "ws-1", repoRoot: "/repo" }),
      "v1.snapshot": (p) => {
        const req = (p ?? {}) as { hostId?: string; cachedOnly?: boolean };
        if (req.cachedOnly) {
          callOrder.push(`snapshot:cached:${req.hostId}`);
          return req.hostId === "env:Gcp" ? gcpSnap : localSnap;
        }
        callOrder.push(`snapshot:live:${req.hostId}`);
        return req.hostId === "env:Gcp" ? gcpSnap : localSnap;
      },
      "v1.models.list": (p) => {
        const req = (p ?? {}) as { hostId?: string; cachedOnly?: boolean };
        if (req.cachedOnly) {
          callOrder.push(`models:cached:${req.hostId}`);
          return { ok: true, hostId: req.hostId ?? "local", models: req.hostId === "env:Gcp" ? gcpModels : [], cached: req.hostId === "env:Gcp" };
        }
        callOrder.push(`models:live:${req.hostId}`);
        return { ok: true, hostId: req.hostId ?? "local", models: req.hostId === "env:Gcp" ? gcpModels : [] };
      },
      "v1.config.show": () => {
        configShowCalls += 1;
        return { ok: true, scope: "global", policy: globalPolGcp };
      },
    });
    h.setup({ subscriptions: [] });
    await Promise.resolve(); await Promise.resolve(); await Promise.resolve();

    // Open Settings -> uses localSnap.globalPolicy directly with 0 v1.config.show calls
    (findNodes(h.Panel(), (n) => n.type === "IconButton" && n.props["icon"] === "settings")[0]!.props["onPress"] as () => void)();
    await Promise.resolve(); await Promise.resolve();
    expect(configShowCalls).toBe(0);

    // Switch host to env:Gcp while in Settings -> 0 v1.config.show calls, live snapshot runs BEFORE live models, cached models restored immediately!
    callOrder.length = 0;
    const hostSel = findNodes(h.Panel(), (n) => n.type === "Select" && n.props["label"] === "服务器主机")[0]!;
    (hostSel.props["onChange"] as (v: string) => void)("env:Gcp");
    for (let i = 0; i < 8; i += 1) await Promise.resolve();
    expect(configShowCalls).toBe(0);
    expect(callOrder.indexOf("snapshot:live:env:Gcp")).toBeGreaterThanOrEqual(0);
    expect(callOrder.indexOf("models:live:env:Gcp")).toBeGreaterThan(callOrder.indexOf("snapshot:live:env:Gcp"));
    const switchEl = findNodes(h.Panel(), (n) => n.type === "Switch" && String(n.props["label"]).includes("未过审禁止推送"))[0]!;
    expect(switchEl.props["checked"]).toBe(false);

    // System tab shows in-process channel with 0 spawns/call
    (findNodes(h.Panel(), (n) => n.type === "Button" && collectText(n) === "系统")[0]!.props["onPress"] as () => void)();
    await Promise.resolve(); await Promise.resolve();
    expect(collectText(h.Panel())).toContain("进程内调用（0 进程/次）");

    // Regression: switching to offline remote host (live snapshot fails/throws) MUST NOT fire doomed v1.config.show or clobber cached globalPolicy
    let offlineConfigShowCalls = 0;
    const hOff = loadV1PanelHarness({
      "v1.workspaceHost": () => ({ hostId: "local", workspaceId: "ws-1", repoRoot: "/repo" }),
      "v1.snapshot": (p) => {
        const req = (p ?? {}) as { hostId?: string; cachedOnly?: boolean };
        if (req.hostId === "env:Gcp" && req.cachedOnly) return gcpSnap;
        if (req.hostId === "env:Gcp") throw new Error("network unreachable");
        return localSnap;
      },
      "v1.models.list": () => ({ ok: true, hostId: "env:Gcp", models: gcpModels, cached: true }),
      "v1.config.show": () => {
        offlineConfigShowCalls += 1;
        return { ok: false, scope: "global", policy: globalPolGcp, error: "unreachable" };
      },
    });
    hOff.setup({ subscriptions: [] });
    for (let i = 0; i < 4; i += 1) await Promise.resolve();
    (findNodes(hOff.Panel(), (n) => n.type === "IconButton" && n.props["icon"] === "settings")[0]!.props["onPress"] as () => void)();
    await Promise.resolve();
    const hostSelOff = findNodes(hOff.Panel(), (n) => n.type === "Select" && n.props["label"] === "服务器主机")[0]!;
    (hostSelOff.props["onChange"] as (v: string) => void)("env:Gcp");
    for (let i = 0; i < 8; i += 1) await Promise.resolve();
    expect(offlineConfigShowCalls).toBe(0);
    const offSwitch = findNodes(hOff.Panel(), (n) => n.type === "Switch" && String(n.props["label"]).includes("未过审禁止推送"))[0]!;
    expect(offSwitch.props["checked"]).toBe(false); // cached globalPolicy preserved!

    // Regression: cold panel startup focused on remote env:Gcp hydrates cached snapshot before live refresh finishes
    let resolveInitLive: ((s: V1PanelSnapshot) => void) | null = null;
    const hInit = loadV1PanelHarness(
      {
        "v1.workspaceHost": () => ({ hostId: "env:Gcp", workspaceId: "ws-gcp", repoRoot: "/home/Administrator/owlgate" }),
        "v1.snapshot": (p) => {
          const req = (p ?? {}) as { hostId?: string; cachedOnly?: boolean };
          if (req.cachedOnly) return gcpSnap;
          return new Promise<V1PanelSnapshot>((r) => { resolveInitLive = r; });
        },
      },
      { initialStorage: { followWorkspace: true } },
    );
    hInit.setup({ subscriptions: [] });
    for (let i = 0; i < 5; i += 1) await Promise.resolve();
    expect(findNodes(hInit.Panel(), (n) => n.type === "Spinner")).toHaveLength(0);
    expect(collectText(hInit.Panel())).toContain("连接中…");
    resolveInitLive!(gcpSnap);
    for (let i = 0; i < 4; i += 1) await Promise.resolve();
    expect(collectText(hInit.Panel())).toContain("运行中");
  });

  it("computes multi-round duration, extracts Claude/Codex transcript tokens, and hydrates remote rows", async () => {
    const dur = computeRoundsDurationMs(
      [
        { startedAt: "2026-12-08T10:00:00.000Z", endedAt: "2026-12-08T10:01:30.000Z", agent: "codex", result: null },
        { startedAt: "2026-12-08T10:05:00.000Z", endedAt: "2026-12-08T10:06:15.000Z", agent: "codex", result: null },
      ],
      { running: false },
    );
    expect(dur).toBe(165_000);

    const home = mkdtempSync(join(tmpdir(), "owlgate-tok-"));
    try {
      const wt = "/work/demo";
      const claudeDir = join(home, ".claude", "projects", "-work-demo");
      mkdirSync(claudeDir, { recursive: true });
      writeFileSync(
        join(claudeDir, "sess-a.jsonl"),
        [
          JSON.stringify({ timestamp: "2026-12-08T10:00:03.000Z", type: "user" }),
          JSON.stringify({ message: { id: "m1", usage: { input_tokens: 1000, output_tokens: 200 } } }),
          JSON.stringify({ message: { id: "m1", usage: { input_tokens: 1000, output_tokens: 500 } } }),
          JSON.stringify({ message: { id: "m2", usage: { input_tokens: 400, output_tokens: 100, cache_read_input_tokens: 2000 } } }),
        ].join("\n"),
        "utf8",
      );

      const startIso = "2026-12-08T10:00:00.000Z";
      const d = new Date(startIso);
      const codexDir = join(
        home,
        ".codex",
        "sessions",
        String(d.getFullYear()),
        String(d.getMonth() + 1).padStart(2, "0"),
        String(d.getDate()).padStart(2, "0"),
      );
      mkdirSync(codexDir, { recursive: true });
      writeFileSync(
        join(codexDir, "rollout-1.jsonl"),
        [
          JSON.stringify({ timestamp: "2026-12-08T10:00:05.000Z", type: "session_meta", payload: { cwd: wt } }),
          JSON.stringify({ type: "event_msg", payload: { type: "token_count", info: { total_token_usage: { total_tokens: 42_500 } } } }),
        ].join("\n"),
        "utf8",
      );

      const resolver = new LocalTranscriptTokenResolver(home);
      expect(
        resolver.resolveCaseTokens(wt, [
          { agent: "claude", startedAt: startIso, endedAt: "2026-12-08T10:02:00.000Z", sessionId: null, terminalHandle: null },
        ]),
      ).toBe(4_000);
      expect(
        resolver.resolveCaseTokens(wt, [
          { agent: "codex", startedAt: startIso, endedAt: "2026-12-08T10:02:00.000Z", sessionId: null, terminalHandle: null },
        ]),
      ).toBe(42_500);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }

    const remoteSnap = await buildPairedEnvSnapshot("Gcp", {
      hostId: "env:Gcp",
      hosts: [{ hostId: "env:Gcp", label: "Gcp", kind: "environment", reachable: true, stale: false }],
      ops: {
        listRepos: async () => [{ path: "/remote/repo", name: "repo" }],
        hostApi: {
          call: async (method) =>
            method === "agent.listSessions"
              ? [{ sessionId: "sess-old-cli", totalTokens: 31_200 }]
              : null,
        },
        runRemote: async () => ({
          ok: true,
          output: {
            schema_version: 1,
            ok: true,
            command: "status",
            protocol_version: 1,
            data: {
              cliVersion: "1.7.0",
              presence: "online",
              paused: false,
              reviewers: [
                {
                  caseId: "rev-new",
                  repo: "r",
                  branch: "feat/new",
                  worktreePath: "/remote/repo",
                  status: "pass",
                  round: 2,
                  agent: "codex",
                  model: "codex/gpt-6.2-astra",
                  durationMs: 95_000,
                  totalTokens: 55_000,
                  startedAt: "2026-12-08T10:00:00.000Z",
                  updatedAt: "2026-12-08T10:01:35.000Z",
                },
                {
                  caseId: "rev-old",
                  repo: "r",
                  branch: "feat/old",
                  worktreePath: "/remote/repo",
                  status: "pass",
                  round: 1,
                  agent: "claude",
                  model: "claude/claude-opus-5-5",
                  sessionId: "sess-old-cli",
                  startedAt: "2026-12-08T09:00:00.000Z",
                  updatedAt: "2026-12-08T09:03:00.000Z",
                },
              ],
              oracles: [],
            },
          },
        }),
      },
    });
    expect(remoteSnap.reviewers[0]?.durationMs).toBe(95_000);
    expect(remoteSnap.reviewers[0]?.totalTokens).toBe(55_000);
    expect(remoteSnap.reviewers[1]?.durationMs).toBe(180_000);
    expect(remoteSnap.reviewers[1]?.totalTokens).toBe(31_200);
  });

  it("targets roles.<role> and cross_family.<role> independently for restore/promote on local and paired hosts (F1 regression)", async () => {
    for (const hostId of ["local", "env:Gcp"] as const) {
      const unsetPayloads: Array<{ readonly keys: readonly string[]; readonly hostId: string }> = [];
      const promotePayloads: Array<{ readonly keys: readonly string[]; readonly hostId: string }> = [];
      const bothOverriddenPol = {
        source: "repo" as const,
        path: "/repo-ov/.owlgate/policy.yaml",
        enforce: true,
        reviewerFamily: "require_cross" as const,
        crossFamily: { reviewer: "require_cross" as const, oracle: "require_cross" as const },
        fieldSources: {
          enforce: "global" as const,
          "roles.reviewer": "repo" as const,
          "cross_family.reviewer": "repo" as const,
          "roles.oracle": "repo" as const,
          "cross_family.oracle": "repo" as const,
        },
        hashes: { global: "hash-g1", repo: "hash-r1" },
        review: {
          reviewer_family: "require_cross" as const,
          arbitrate_after: 3,
          max_rounds: 6,
          rotate_after_rounds: 3,
          rotate_after_tokens: 400_000,
          timeout_minutes: 30,
        },
        oracleCandidates: [{ agent: "claude", model: "claude-opus-5-5", effort: "xhigh" }],
        reviewerCandidates: [{ agent: "codex", model: "gpt-6.2-astra", effort: "high" }],
        rules: [],
      };
      const snap: V1PanelSnapshot = {
        hostId,
        hosts: [
          { hostId: "local", label: "本地", kind: "local", reachable: true, stale: false },
          { hostId: "env:Gcp", label: "Gcp", kind: "environment", reachable: true, stale: false },
        ],
        repos: [{ path: "/repo-ov", name: "overridden", hasOverride: true }],
        repoRoot: "/repo-ov",
        pluginVersion: "1.7.0",
        cliVersion: "1.7.0",
        cliMissing: false,
        cliUpdateAvailable: false,
        presence: "online",
        paused: false,
        reviewers: [],
        oracles: [],
        policy: bothOverriddenPol,
        refreshedAt: "2026-12-08T00:00:00Z",
      };
      const h = loadV1PanelHarness(
        {
          "v1.workspaceHost": () => ({ hostId, workspaceId: "ws", repoRoot: "/repo-ov" }),
          "v1.snapshot": () => snap,
          "v1.models.list": () => ({ ok: true, hostId, models: [] }),
          "v1.config.show": () => ({ ok: true, scope: "repo", policy: bothOverriddenPol }),
          "v1.config.unset": (p) => {
            const req = p as { hostId: string; keys: readonly string[] };
            unsetPayloads.push({ hostId: req.hostId, keys: req.keys });
            return { ok: true, message: "已恢复继承全局设置", policy: bothOverriddenPol };
          },
          "v1.config.promote": (p) => {
            const req = p as { hostId: string; keys: readonly string[] };
            promotePayloads.push({ hostId: req.hostId, keys: req.keys });
            return { ok: true, message: "已设为全局默认并清理仓库覆盖", policy: bothOverriddenPol };
          },
        },
        { initialStorage: { activeHost: hostId } },
      );
      h.setup({ subscriptions: [] });
      await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
      (findNodes(h.Panel(), (n) => n.type === "IconButton" && n.props["icon"] === "settings")[0]!.props["onPress"] as () => void)();
      await Promise.resolve(); await Promise.resolve();
      (findNodes(h.Panel(), (n) => n.type === "Select" && n.props["label"] === "作用范围")[0]!.props["onChange"] as (v: string) => void)("/repo-ov");
      await Promise.resolve(); await Promise.resolve();

      const tree = h.Panel();
      const restoreBtns = findNodes(tree, (n) => n.type === "Button" && collectText(n) === "恢复继承");
      const promoteBtns = findNodes(tree, (n) => n.type === "Button" && collectText(n) === "设为全局默认");
      expect(restoreBtns).toHaveLength(4);
      expect(promoteBtns).toHaveLength(4);

      for (const btn of restoreBtns) await (btn.props["onPress"] as () => Promise<void>)();
      for (const btn of promoteBtns) await (btn.props["onPress"] as () => Promise<void>)();

      const expectedKeys = [["roles.reviewer"], ["cross_family.reviewer"], ["roles.oracle"], ["cross_family.oracle"]];
      expect(unsetPayloads).toEqual(expectedKeys.map((keys) => ({ hostId, keys })));
      expect(promotePayloads).toEqual(expectedKeys.map((keys) => ({ hostId, keys })));
    }

    // End-to-end disk check: restoring roles.reviewer preserves repo require_cross; promoting roles.reviewer leaves global any unchanged
    const base = mkdtempSync(join(tmpdir(), "owlgate-f1-disk-"));
    try {
      const globalPath = join(base, "global-policy.yaml");
      const repoRoot = join(base, "repo");
      mkdirSync(join(repoRoot, ".owlgate"), { recursive: true });
      const env = { ...process.env, OWLGATE_GLOBAL_POLICY_PATH: globalPath };
      writeFileSync(
        globalPath,
        [
          "version: 1",
          "cross_family:",
          "  reviewer: any",
          "roles:",
          "  reviewer:",
          "    - agent: claude",
          "      model: claude-opus-5-5",
          "      effort: high",
          "",
        ].join("\n"),
        "utf8",
      );
      const repoYaml = [
        "version: 1",
        "cross_family:",
        "  reviewer: require_cross",
        "roles:",
        "  reviewer:",
        "    - agent: codex",
        "      model: gpt-6.2-astra",
        "      effort: high",
        "",
      ].join("\n");
      const repoPolicyPath = join(repoRoot, ".owlgate", "policy.yaml");
      writeFileSync(repoPolicyPath, repoYaml, "utf8");

      const unsetRes = unsetPolicyKeys({ repoRoot, scope: "repo", keys: ["roles.reviewer"], env });
      expect(unsetRes.ok).toBe(true);
      const afterUnset = loadPolicy(repoRoot, { env });
      expect(afterUnset.ok).toBe(true);
      if (afterUnset.ok) {
        expect(afterUnset.policy.cross_family?.reviewer).toBe("require_cross");
        expect(afterUnset.fieldSources["cross_family.reviewer"]).toBe("repo");
        expect(afterUnset.fieldSources["roles.reviewer"]).toBe("global");
      }

      // Restore repo fixture and verify promoting roles.reviewer keeps global cross_family.reviewer = any
      writeFileSync(repoPolicyPath, repoYaml, "utf8");
      const promoteRes = promotePolicyKeys({ repoRoot, keys: ["roles.reviewer"], env });
      expect(promoteRes.ok).toBe(true);
      const globalRaw = readFileSync(globalPath, "utf8");
      expect(globalRaw).toContain("gpt-6.2-astra");
      expect(globalRaw).toContain("reviewer: any");
      expect(globalRaw).not.toContain("require_cross");
      const afterPromote = loadPolicy(repoRoot, { env });
      expect(afterPromote.ok).toBe(true);
      if (afterPromote.ok) {
        expect(afterPromote.policy.cross_family?.reviewer).toBe("require_cross");
        expect(afterPromote.fieldSources["cross_family.reviewer"]).toBe("repo");
      }
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });

  it("keeps dirty draft baseline and expectHash pinned across pushed snapshots, refreshes, and scoped reloads on local and paired hosts while clean drafts accept H2 (F1 regression)", async () => {
    const hosts = [
      { hostId: "local", label: "本地", kind: "local" as const, reachable: true, stale: false, platform: "darwin" },
      { hostId: "env:Gcp", label: "Gcp", kind: "environment" as const, reachable: true, stale: false, platform: "linux" },
    ];
    const makeGlobalPol = (hash: string, maxRounds: number, enforce = true) => ({
      source: "global" as const,
      path: "/home/dev/.config/owlgate/policy.yaml",
      enforce,
      reviewerFamily: "prefer_cross" as const,
      crossFamily: { reviewer: "prefer_cross" as const, oracle: "prefer_cross" as const },
      hashes: { global: hash, repo: null },
      review: {
        reviewer_family: "prefer_cross" as const,
        arbitrate_after: 3,
        max_rounds: maxRounds,
        rotate_after_rounds: 3,
        rotate_after_tokens: 400_000,
        timeout_minutes: 30,
      },
      oracleCandidates: [{ agent: "claude", model: "claude-opus-5-5", effort: "xhigh" }],
      reviewerCandidates: [{ agent: "codex", model: "gpt-6.2-astra", effort: "high" }],
      rules: [],
    });
    const makeSnap = (
      hostId: string,
      pol: ReturnType<typeof makeGlobalPol>,
      opts: { readonly includeGlobalPolicy?: boolean } = {},
    ): V1PanelSnapshot => ({
      hostId,
      hosts,
      repos: [{ path: "/repo", name: "repo" }],
      repoRoot: "/repo",
      pluginVersion: "1.7.1",
      cliVersion: "1.7.1",
      cliMissing: false,
      cliUpdateAvailable: false,
      presence: "online",
      paused: false,
      reviewers: [],
      oracles: [],
      policy: pol,
      ...(opts.includeGlobalPolicy === false ? {} : { globalPolicy: pol }),
      refreshedAt: "2026-12-08T10:00:00Z",
    });

    type UpdateMode = "push" | "refresh" | "scopedReload";
    for (const hostId of ["local", "env:Gcp"] as const) {
      for (const mode of ["push", "refresh", "scopedReload"] as readonly UpdateMode[]) {
        const polH1 = makeGlobalPol("H1", 6, true);
        const polH2 = makeGlobalPol("H2", 8, true);
        let serverPol = polH1;
        const includeGlobalPolicy = mode !== "scopedReload";
        const savedPayloads: Array<{ expectHash?: string; patch?: Record<string, unknown> }> = [];

        const h = loadV1PanelHarness(
          {
            "v1.workspaceHost": () => ({ hostId, workspaceId: "ws-1", repoRoot: "/repo" }),
            "v1.snapshot": (p) => {
              const req = (p ?? {}) as { cachedOnly?: boolean };
              if (req.cachedOnly) return null;
              return makeSnap(hostId, serverPol, { includeGlobalPolicy });
            },
            "v1.models.list": () => ({ ok: true, hostId, models: [] }),
            "v1.config.show": () => ({ ok: true, scope: "global", policy: serverPol }),
            "v1.config.save": (p) => {
              const req = p as { expectHash?: string; patch?: Record<string, unknown> };
              savedPayloads.push(req);
              if (req.expectHash !== serverPol.hashes.global) {
                return {
                  ok: false,
                  conflict: true,
                  error: "POLICY_CONFLICT",
                  policy: serverPol,
                  snapshot: makeSnap(hostId, serverPol, { includeGlobalPolicy }),
                };
              }
              return {
                ok: true,
                policy: serverPol,
                snapshot: makeSnap(hostId, serverPol, { includeGlobalPolicy }),
              };
            },
          },
          { initialStorage: { activeHost: hostId } },
        );
        h.setup({ subscriptions: [] });
        for (let i = 0; i < 6; i += 1) await Promise.resolve();

        // Open Settings (global scope with H1, max_rounds=6)
        (findNodes(h.Panel(), (n) => n.type === "IconButton" && n.props["icon"] === "settings")[0]!.props["onPress"] as () => void)();
        for (let i = 0; i < 6; i += 1) await Promise.resolve();

        // Edit ONLY enforce (true -> false)
        (findNodes(h.Panel(), (n) => n.type === "Switch" && String(n.props["label"]).includes("未过审禁止推送"))[0]!.props["onChange"] as (v: boolean) => void)(false);

        // Concurrent external writer updates disk to H2 with max_rounds=8
        serverPol = polH2;
        if (mode === "push") {
          h.emit("v1.snapshot.updated", makeSnap(hostId, polH2, { includeGlobalPolicy }));
        } else if (mode === "refresh") {
          (findNodes(h.Panel(), (n) => n.type === "IconButton" && n.props["icon"] === "refresh")[0]!.props["onPress"] as () => void)();
        } else {
          // Force refresh without snapshot.globalPolicy triggers loadScopedPolicy(GLOBAL_SCOPE, { preserveDirty: true })
          (findNodes(h.Panel(), (n) => n.type === "IconButton" && n.props["icon"] === "refresh")[0]!.props["onPress"] as () => void)();
        }
        for (let i = 0; i < 8; i += 1) await Promise.resolve();

        // Click Save -> MUST send expectHash=H1 and ONLY { enforce: false } (NEVER max_rounds: 6!)
        (findNodes(h.Panel(), (n) => n.type === "Button" && collectText(n) === "保存")[0]!.props["onPress"] as () => void)();
        for (let i = 0; i < 8; i += 1) await Promise.resolve();

        expect(savedPayloads).toHaveLength(1);
        expect(savedPayloads[0]?.expectHash).toBe("H1");
        expect(savedPayloads[0]?.patch).toEqual({ enforce: false });
        // Conflict response reconciled the draft to H2 (max_rounds=8, enforce=true)
        const maxRoundsInput = findNodes(h.Panel(), (n) => n.type === "Input" && String(n.props["label"]).includes("轮数上限"))[0]!;
        expect(maxRoundsInput.props["value"]).toBe("8");
        expect(collectText(h.Panel())).toContain("POLICY_CONFLICT");

        // Now with a CLEAN draft, receiving H3 (max_rounds=10) updates both the draft and expected hash!
        const polH3 = makeGlobalPol("H3", 10, true);
        serverPol = polH3;
        if (mode === "push") {
          h.emit("v1.snapshot.updated", makeSnap(hostId, polH3, { includeGlobalPolicy }));
        } else {
          (findNodes(h.Panel(), (n) => n.type === "IconButton" && n.props["icon"] === "refresh")[0]!.props["onPress"] as () => void)();
        }
        for (let i = 0; i < 8; i += 1) await Promise.resolve();

        const cleanMaxRounds = findNodes(h.Panel(), (n) => n.type === "Input" && String(n.props["label"]).includes("轮数上限"))[0]!;
        expect(cleanMaxRounds.props["value"]).toBe("10");

        // Editing enforce on the clean H3 draft sends expectHash=H3 and only { enforce: false }
        (findNodes(h.Panel(), (n) => n.type === "Switch" && String(n.props["label"]).includes("未过审禁止推送"))[0]!.props["onChange"] as (v: boolean) => void)(false);
        (findNodes(h.Panel(), (n) => n.type === "Button" && collectText(n) === "保存")[0]!.props["onPress"] as () => void)();
        for (let i = 0; i < 8; i += 1) await Promise.resolve();

        expect(savedPayloads).toHaveLength(2);
        expect(savedPayloads[1]?.expectHash).toBe("H3");
        expect(savedPayloads[1]?.patch).toEqual({ enforce: false });
      }
    }

    // Also verify discarding ("撤销") a dirty H1 draft after H2 arrives reconciles to H2 (max_rounds=8)
    const polH1 = makeGlobalPol("H1", 6, true);
    const polH2 = makeGlobalPol("H2", 8, true);
    const hDiscard = loadV1PanelHarness({
      "v1.workspaceHost": () => ({ hostId: "local", workspaceId: "ws-1", repoRoot: "/repo" }),
      "v1.snapshot": (p) => ((p as { cachedOnly?: boolean } | undefined)?.cachedOnly ? null : makeSnap("local", polH1)),
      "v1.models.list": () => ({ ok: true, hostId: "local", models: [] }),
    });
    hDiscard.setup({ subscriptions: [] });
    for (let i = 0; i < 6; i += 1) await Promise.resolve();
    (findNodes(hDiscard.Panel(), (n) => n.type === "IconButton" && n.props["icon"] === "settings")[0]!.props["onPress"] as () => void)();
    for (let i = 0; i < 4; i += 1) await Promise.resolve();
    (findNodes(hDiscard.Panel(), (n) => n.type === "Switch" && String(n.props["label"]).includes("未过审禁止推送"))[0]!.props["onChange"] as (v: boolean) => void)(false);
    hDiscard.emit("v1.snapshot.updated", makeSnap("local", polH2));
    for (let i = 0; i < 4; i += 1) await Promise.resolve();
    (findNodes(hDiscard.Panel(), (n) => n.type === "Button" && collectText(n) === "撤销")[0]!.props["onPress"] as () => void)();
    for (let i = 0; i < 4; i += 1) await Promise.resolve();
    const afterDiscardInput = findNodes(hDiscard.Panel(), (n) => n.type === "Input" && String(n.props["label"]).includes("轮数上限"))[0]!;
    expect(afterDiscardInput.props["value"]).toBe("8");
  });

  it("preserves explicit paired repoRoot /B on panel startup, after worker restart, and on workspace-driven host switch without leaking /A policy from cache (F1 regression)", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "owlgate-panel-repo-cache-"));
    try {
      const sharedStorage = new Map<string, unknown>();
      const pairedHosts = [
        { hostId: "local", label: "本地", kind: "local" as const, platform: "darwin" },
        { hostId: "env:Gcp", label: "Gcp", kind: "environment" as const, envName: "Gcp", envId: "env-gcp", runtimeId: "rt-gcp", platform: "linux" },
      ];
      const makeRemotePolicy = (repoRoot: string, enforce: boolean, maxRounds: number) => ({
        ok: true,
        source: "repo",
        path: `${repoRoot}/.owlgate/policy.yaml`,
        hashes: { global: "h-global", repo: `h-${repoRoot}` },
        policy: {
          version: 1,
          enforce,
          review: { reviewer_family: "prefer_cross", arbitrate_after: 3, max_rounds: maxRounds, rotate_after_rounds: 3, rotate_after_tokens: 400_000, timeout_minutes: 30 },
          roles: { oracle: [], reviewer: [] },
          rules: [{ default: null, then: { action: "review" } }],
        },
      });
      const globalPolPayload = {
        ok: true,
        scope: "global",
        path: "/home/dev/.config/owlgate/policy.yaml",
        exists: true,
        hash: "h-global",
        hashes: { global: "h-global", repo: null },
        layer: { enforce: true },
      };

      const startWorker = (opts: {
        readonly activeWorkspaceId: string;
        readonly activeRepoRoot: string;
        readonly liveGate?: () => Promise<void>;
      }) => {
        const handlers = new Map<string, (req?: unknown) => Promise<unknown>>();
        const liveRepoRequests: Array<string | null> = [];
        const presenceRequests: Array<Record<string, unknown>> = [];
        createPluginWorker({
          v1DbPath: join(tmpDir, "v1.sqlite"),
          discoverHosts: async () => ({ hosts: pairedHosts }),
          remoteOps: {
            listRepos: async () => [
              { path: "/A", name: "A" },
              { path: "/B", name: "B" },
            ],
            runRemote: async (_env, args) => {
              if (args[0] === "presence") {
                presenceRequests.push({ args: [...args] });
                return { ok: true, output: { schema_version: 1, ok: true, command: "presence", protocol_version: 1, data: { mode: "resting" } } };
              }
              if (opts.liveGate) await opts.liveGate();
              const rrIdx = args.indexOf("--repo-root");
              const reqRepo = rrIdx >= 0 ? (args[rrIdx + 1] ?? null) : null;
              liveRepoRequests.push(reqRepo);
              const targetRepo = reqRepo ?? "/A";
              return {
                ok: true,
                output: {
                  schema_version: 1,
                  ok: true,
                  command: "status",
                  protocol_version: 1,
                  data: {
                    cliVersion: "1.7.1",
                    presence: "online",
                    paused: false,
                    reviewers: [],
                    oracles: [],
                    policy: makeRemotePolicy(targetRepo, targetRepo === "/B", targetRepo === "/B" ? 9 : 4),
                    globalPolicy: globalPolPayload,
                  },
                },
              };
            },
          },
        })({
          log: () => {},
          host: {
            call: async (method) => {
              if (method === "workspace.list") {
                return {
                  workspaces: [
                    { id: "ws-local", path: "/local-repo", hostId: "local" },
                    { id: "ws-a", path: "/A", hostId: "runtime:rt-gcp" },
                    { id: "ws-b", path: "/B", hostId: "runtime:rt-gcp" },
                  ],
                };
              }
              if (method === "workspace.readContext") {
                return { workspaceId: opts.activeWorkspaceId };
              }
              return null;
            },
          },
          panels: {
            handle: (m, fn) => {
              handlers.set(m, fn as (req?: unknown) => Promise<unknown>);
            },
            post: () => {},
          },
          hooks: { on: () => {} },
          storage: {
            get: async (k) => sharedStorage.get(k) ?? null,
            set: async (k, v) => { sharedStorage.set(k, v); },
          },
        });
        return { handlers, liveRepoRequests, presenceRequests };
      };

      const flushMicrotasks = async (n = 16) => {
        for (let i = 0; i < n; i += 1) await Promise.resolve();
      };

      // 1. Prime host cache (both in-memory and persisted storage) with /A on env:Gcp
      const worker1 = startWorker({ activeWorkspaceId: "ws-a", activeRepoRoot: "/A" });
      await worker1.handlers.get("v1.snapshot")!({ hostId: "env:Gcp", repoRoot: "/A" });
      await flushMicrotasks();
      worker1.liveRepoRequests.length = 0;

      // 2. First open in /B while host cache holds /A -> must NOT leak /A's policy, MUST request /B live, and MUST retain /B on repo-specific actions
      let releaseFirstLive: (() => void) | null = null;
      const liveFirstSnapRequests: Array<{ hostId?: string; repoRoot?: string | null; cachedOnly?: boolean }> = [];
      const firstOpenPresencePayloads: Array<Record<string, unknown>> = [];
      const hFirstOpen = loadV1PanelHarness(
        {
          "v1.workspaceHost": () => ({ hostId: "env:Gcp", workspaceId: "ws-b", repoRoot: "/B" }),
          "v1.snapshot": async (p) => {
            const req = (p ?? {}) as { hostId?: string; repoRoot?: string | null; cachedOnly?: boolean };
            liveFirstSnapRequests.push(req);
            if (req.cachedOnly) {
              // Even if a cache layer returns /A's snapshot, panel MUST ignore it for /B!
              return (await worker1.handlers.get("v1.snapshot")!({ hostId: "env:Gcp", cachedOnly: true })) as V1PanelSnapshot | null;
            }
            await new Promise<void>((r) => { releaseFirstLive = r; });
            return worker1.handlers.get("v1.snapshot")!(req);
          },
          "v1.presence.set": async (p) => {
            firstOpenPresencePayloads.push((p ?? {}) as Record<string, unknown>);
            return { ok: true, snapshot: await worker1.handlers.get("v1.snapshot")!({ hostId: "env:Gcp", repoRoot: "/B" }) };
          },
        },
        { initialStorage: { followWorkspace: true } },
      );
      hFirstOpen.setup({ subscriptions: [] });
      await flushMicrotasks();
      // While live /B request is pending, /A's cached snapshot MUST NOT have been applied
      expect(findNodes(hFirstOpen.Panel(), (n) => n.type === "Spinner").length).toBeGreaterThan(0);
      expect(liveFirstSnapRequests.find((r) => !r.cachedOnly)?.repoRoot).toBe("/B");
      releaseFirstLive!();
      await flushMicrotasks();
      expect(worker1.liveRepoRequests[0]).toBe("/B");
      // Repo-specific action (v1.presence.set) retains /B
      (findNodes(hFirstOpen.Panel(), (n) => n.type === "Button" && collectText(n) === "托管")[0]!.props["onPress"] as () => void)();
      await flushMicrotasks();
      expect(firstOpenPresencePayloads[0]?.["repoRoot"]).toBe("/B");

      // 3. Worker restart with persisted storage containing /A -> panel startup in /B still requests /B and does NOT supply /A's policy
      // Re-seed storage with /A as the persisted snapshot for env:Gcp
      const wSeed = startWorker({ activeWorkspaceId: "ws-a", activeRepoRoot: "/A" });
      await wSeed.handlers.get("v1.snapshot")!({ hostId: "env:Gcp", repoRoot: "/A" });
      await flushMicrotasks();

      let releaseRestartLive: (() => void) | null = null;
      const workerRestart = startWorker({
        activeWorkspaceId: "ws-b",
        activeRepoRoot: "/B",
        liveGate: () => new Promise<void>((r) => { releaseRestartLive = r; }),
      });
      const restartSnapCalls: Array<{ hostId?: string; repoRoot?: string | null; cachedOnly?: boolean }> = [];
      const hRestart = loadV1PanelHarness(
        {
          "v1.workspaceHost": () => workerRestart.handlers.get("v1.workspaceHost")!(),
          "v1.snapshot": (p) => {
            const req = (p ?? {}) as { hostId?: string; repoRoot?: string | null; cachedOnly?: boolean };
            restartSnapCalls.push(req);
            return workerRestart.handlers.get("v1.snapshot")!(req);
          },
        },
        { initialStorage: { followWorkspace: true } },
      );
      hRestart.setup({ subscriptions: [] });
      await flushMicrotasks();
      // Worker cachedOnly for /B rejected persisted /A -> panel stays loading, live call explicitly requests /B
      expect(findNodes(hRestart.Panel(), (n) => n.type === "Spinner").length).toBeGreaterThan(0);
      expect(restartSnapCalls.find((r) => r.cachedOnly)?.repoRoot).toBe("/B");
      expect(restartSnapCalls.find((r) => !r.cachedOnly)?.repoRoot).toBe("/B");
      releaseRestartLive!();
      await flushMicrotasks();
      expect(workerRestart.liveRepoRequests).toEqual(["/B"]);

      // 4. Cache HIT for /B after worker restart -> displays immediately with 0 Spinner while live /B refresh is pending
      let releaseHitLive: (() => void) | null = null;
      const workerHit = startWorker({
        activeWorkspaceId: "ws-b",
        activeRepoRoot: "/B",
        liveGate: () => new Promise<void>((r) => { releaseHitLive = r; }),
      });
      const hHit = loadV1PanelHarness(
        {
          "v1.workspaceHost": () => workerHit.handlers.get("v1.workspaceHost")!(),
          "v1.snapshot": (p) => workerHit.handlers.get("v1.snapshot")!(p),
        },
        { initialStorage: { followWorkspace: true } },
      );
      hHit.setup({ subscriptions: [] });
      await flushMicrotasks();
      // Cache hit for /B hydrated immediately -> NO Spinner!
      expect(findNodes(hHit.Panel(), (n) => n.type === "Spinner")).toHaveLength(0);
      expect(collectText(hHit.Panel())).toContain("连接中…");
      releaseHitLive!();
      await flushMicrotasks();
      expect(workerHit.liveRepoRequests).toEqual(["/B"]);
      expect(collectText(hHit.Panel())).toContain("运行中");

      // 5. Workspace-driven host switching (local -> env:Gcp with explicit repoRoot /B while cache holds /A) preserves /B and does NOT leak /A's policy
      const wSeedA2 = startWorker({ activeWorkspaceId: "ws-a", activeRepoRoot: "/A" });
      await wSeedA2.handlers.get("v1.snapshot")!({ hostId: "env:Gcp", repoRoot: "/A" });
      await flushMicrotasks();

      let releaseSwitchLive: (() => void) | null = null;
      const switchWorker = startWorker({
        activeWorkspaceId: "ws-local",
        activeRepoRoot: "/local-repo",
        liveGate: () => new Promise<void>((r) => { releaseSwitchLive = r; }),
      });
      const switchSnapCalls: Array<{ hostId?: string; repoRoot?: string | null; cachedOnly?: boolean }> = [];
      const hSwitch = loadV1PanelHarness(
        {
          "v1.workspaceHost": () => ({ hostId: "local", workspaceId: "ws-local", repoRoot: "/local-repo" }),
          "v1.snapshot": (p) => {
            const req = (p ?? {}) as { hostId?: string; repoRoot?: string | null; cachedOnly?: boolean };
            switchSnapCalls.push(req);
            if (req.hostId === "local") {
              return switchWorker.handlers.get("v1.snapshot")!(req);
            }
            return switchWorker.handlers.get("v1.snapshot")!(req);
          },
        },
        { initialStorage: { followWorkspace: true } },
      );
      hSwitch.setup({ subscriptions: [] });
      await flushMicrotasks();
      switchSnapCalls.length = 0;
      switchWorker.liveRepoRequests.length = 0;

      // Focus shifts to paired workspace /B on env:Gcp (auto-follow debounces background live sync by 600ms)
      hSwitch.emit("v1.workspaceHost.changed", { hostId: "env:Gcp", workspaceId: "ws-b", repoRoot: "/B" });
      await flushMicrotasks();
      expect(findNodes(hSwitch.Panel(), (n) => n.type === "Spinner").length).toBeGreaterThan(0);
      expect(switchSnapCalls.find((r) => r.cachedOnly && r.hostId === "env:Gcp")?.repoRoot).toBe("/B");
      await new Promise((r) => setTimeout(r, 650));
      await flushMicrotasks();
      expect(switchSnapCalls.find((r) => !r.cachedOnly && r.hostId === "env:Gcp")?.repoRoot).toBe("/B");
      releaseSwitchLive!();
      await flushMicrotasks();
      expect(switchWorker.liveRepoRequests).toEqual(["/B"]);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("avoids duplicate diagnostics.list on cached System-tab host switches, refreshes cold-hydrated models on Review tab return, and preserves saved draft when post-save snapshot is stale", async () => {
    const basePol = {
      source: "global" as const,
      path: "/home/dev/.config/owlgate/policy.yaml",
      enforce: true,
      reviewerFamily: "prefer_cross" as const,
      crossFamily: { reviewer: "prefer_cross" as const, oracle: "prefer_cross" as const },
      hashes: { global: "h-1", repo: null },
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
      rules: [],
    };
    const hosts = [
      { hostId: "local", label: "本地", kind: "local" as const, reachable: true, stale: false, platform: "darwin" },
      { hostId: "env:Gcp", label: "Gcp", kind: "environment" as const, reachable: true, stale: false, platform: "linux" },
    ];
    const mkSnap = (hostId: string, repoRoot: string, pol = basePol): V1PanelSnapshot => ({
      hostId,
      hosts,
      repos: [{ path: repoRoot, name: "repo" }],
      repoRoot,
      pluginVersion: "1.7.1",
      cliVersion: "1.7.1",
      cliMissing: false,
      cliUpdateAvailable: false,
      presence: "online",
      paused: false,
      reviewers: [],
      oracles: [],
      policy: pol,
      globalPolicy: pol,
      refreshedAt: "2026-12-08T10:00:00Z",
    });
    const diagCalls: string[] = [];
    const liveModelCalls: string[] = [];
    const h = loadV1PanelHarness({
      "v1.workspaceHost": () => ({ hostId: "local", workspaceId: "ws-loc", repoRoot: "/loc" }),
      "v1.snapshot": (p) => {
        const req = (p ?? {}) as { hostId?: string };
        return req.hostId === "env:Gcp" ? mkSnap("env:Gcp", "/gcp") : mkSnap("local", "/loc");
      },
      "diagnostics.list": (p) => {
        const hostId = String((p as { hostId?: string } | undefined)?.hostId ?? "local");
        diagCalls.push(hostId);
        return { hostId, entries: [{ at: "2026-12-08T10:00:00Z", level: "info", event: "ping", hostId, detail: "ok" }], reportText: `log:${hostId}` };
      },
      "v1.models.list": (p) => {
        const req = (p ?? {}) as { hostId?: string; cachedOnly?: boolean };
        const hostId = req.hostId ?? "local";
        if (req.cachedOnly) {
          return { ok: true, hostId, models: [{ id: "codex/old-model", agent: "codex", model: "old-model", family: "openai", efforts: ["high"] }], cached: true };
        }
        liveModelCalls.push(hostId);
        return { ok: true, hostId, models: [{ id: "codex/fresh-model", agent: "codex", model: "fresh-model", family: "openai", efforts: ["high"] }] };
      },
      "v1.config.save": () => ({
        ok: true,
        message: "保存成功",
        // Post-save snapshot failed -> stale pre-save snapshot without fresh policy
        snapshot: { ...mkSnap("env:Gcp", "/gcp", basePol), dataStale: true, hostError: "snapshot timeout", globalPolicy: undefined },
      }),
    });
    const flush = async () => {
      for (let i = 0; i < 8; i += 1) await Promise.resolve();
    };
    h.setup({ subscriptions: [] });
    await flush();

    // Open Settings -> switch to System tab -> switch to env:Gcp (first visit populates cachedDiagByHost)
    (findNodes(h.Panel(), (n) => n.type === "IconButton" && n.props["icon"] === "settings")[0]!.props["onPress"] as () => void)();
    await flush();
    (findNodes(h.Panel(), (n) => n.type === "Button" && collectText(n) === "系统")[0]!.props["onPress"] as () => void)();
    await flush();
    (findNodes(h.Panel(), (n) => n.type === "Select" && n.props["label"] === "服务器主机")[0]!.props["onChange"] as (v: string) => void)("env:Gcp");
    await flush();

    // Switch local -> env:Gcp again while System tab is open & cachedDiagByHost["env:Gcp"] is warm -> ONLY 1 diagnostics.list for env:Gcp!
    (findNodes(h.Panel(), (n) => n.type === "Select" && n.props["label"] === "服务器主机")[0]!.props["onChange"] as (v: string) => void)("local");
    await flush();
    diagCalls.length = 0;
    (findNodes(h.Panel(), (n) => n.type === "Select" && n.props["label"] === "服务器主机")[0]!.props["onChange"] as (v: string) => void)("env:Gcp");
    await flush();
    expect(diagCalls).toEqual(["env:Gcp"]);

    // Returning to Review tab on env:Gcp when models were never live-fetched triggers loadModels(false)
    liveModelCalls.length = 0;
    (findNodes(h.Panel(), (n) => n.type === "Button" && collectText(n) === "审查")[0]!.props["onPress"] as () => void)();
    await flush();
    expect(liveModelCalls).toEqual(["env:Gcp"]);

    // Edit enforce -> false and Save when worker returns stale snapshot without fresh policy -> draft MUST NOT revert back to true!
    (findNodes(h.Panel(), (n) => n.type === "Switch" && String(n.props["label"]).includes("未过审禁止推送"))[0]!.props["onChange"] as (v: boolean) => void)(false);
    await flush();
    (findNodes(h.Panel(), (n) => n.type === "Button" && collectText(n) === "保存")[0]!.props["onPress"] as () => void)();
    await flush();
    const afterSaveSwitch = findNodes(h.Panel(), (n) => n.type === "Switch" && String(n.props["label"]).includes("未过审禁止推送"))[0]!;
    expect(afterSaveSwitch.props["checked"]).toBe(false);
  });

  it("renders Settings -> System Agent auto-reminder card across all 6 states, triggers actions, handles old remote CLI, and resets cleanly on switchHost", async () => {
    const basePol: V1PanelSnapshot["policy"] = {
      source: "global",
      path: "/home/dev/.config/owlgate/policy.yaml",
      enforce: true,
      reviewerFamily: "prefer_cross",
      crossFamily: { reviewer: "prefer_cross", oracle: "prefer_cross" },
      review: { reviewer_family: "prefer_cross", arbitrate_after: 3, max_rounds: 6, rotate_after_rounds: 3, rotate_after_tokens: 400_000, timeout_minutes: 30 },
      oracleCandidates: [],
      reviewerCandidates: [],
      rules: [],
    };
    const mkSnap = (hostId: string, repoRoot: string): V1PanelSnapshot => ({
      hostId,
      hosts: [
        { hostId: "local", label: "本地", kind: "local", reachable: true, stale: false, platform: "darwin" },
        { hostId: "env:Gcp", label: "Gcp", kind: "environment", reachable: true, stale: false, platform: "linux" },
      ],
      repos: [{ path: repoRoot, name: "owlgate" }],
      repoRoot,
      pluginVersion: "1.8.0",
      cliVersion: "1.8.0",
      cliMissing: false,
      cliUpdateAvailable: false,
      presence: "online",
      paused: false,
      reviewers: [],
      oracles: [],
      policy: basePol,
      globalPolicy: basePol,
      lastSuccessAt: "2026-12-08T05:00:00.000Z",
      refreshedAt: "2026-12-08T05:00:00.000Z",
    });

    const actionCalls: Array<{ hostId?: string; action?: string; agent?: string }> = [];
    const localAgents = [
      { id: "claude", name: "Claude", supported: true, state: "active", reason: "已生效", actionHint: null, configPaths: [] },
      { id: "codex", name: "Codex", supported: true, state: "needs_trust", reason: "待确认信任", actionHint: "请在 Codex 会话中运行 /hooks 启用 owlgate 钩子。", configPaths: [] },
      { id: "antigravity", name: "Antigravity", supported: true, state: "partial", reason: "部分生效", actionHint: "点击补齐以安装缺失配置。", configPaths: [] },
      { id: "gemini", name: "Gemini", supported: true, state: "not_installed", reason: "未安装", actionHint: "点击安装启用提醒。", configPaths: [] },
      { id: "qwen", name: "Qwen", supported: true, state: "paused_by_switch", reason: "全局开关已关闭", actionHint: "打开启用开关即可恢复。", configPaths: [] },
      { id: "cursor", name: "Cursor", supported: false, state: "unsupported", reason: "当前版本暂不支持该 Agent 的自动提醒钩子", actionHint: "请通过 owlgate skill 手动执行方案评审与代码审查。", configPaths: [] },
    ];
    let enabled = true;

    const h = loadV1PanelHarness({
      "v1.workspaceHost": () => ({ hostId: "local", workspaceId: "ws", repoRoot: "/local" }),
      "v1.snapshot": (p) => {
        const hostId = (p as { hostId?: string } | undefined)?.hostId ?? "local";
        return hostId === "env:Gcp" ? mkSnap("env:Gcp", "/gcp") : mkSnap("local", "/local");
      },
      "v1.models.list": (p) => ({ ok: true, hostId: (p as { hostId?: string })?.hostId ?? "local", models: [] }),
      "diagnostics.list": () => ({ entries: [], reportText: "" }),
      "v1.guidance.status": (p) => {
        const hostId = (p as { hostId?: string })?.hostId ?? "local";
        if (hostId === "env:Gcp") {
          return {
            ok: false,
            hostId,
            error: "远端 Gcp CLI 版本过旧，请先在下方升级 CLI 后使用 Agent 自动提醒。",
          };
        }
        return {
          ok: true,
          hostId,
          status: { enabled, agents: localAgents },
        };
      },
      "v1.guidance.action": (p) => {
        const req = (p ?? {}) as { hostId?: string; action?: string; agent?: string };
        actionCalls.push(req);
        if (req.action === "off") enabled = false;
        if (req.action === "on") enabled = true;
        return {
          ok: true,
          hostId: req.hostId ?? "local",
          message: `已执行 ${req.action}`,
          status: { enabled, agents: localAgents },
        };
      },
    });
    const flush = async () => {
      for (let i = 0; i < 8; i += 1) await Promise.resolve();
    };

    h.setup({ subscriptions: [] });
    await flush();
    (findNodes(h.Panel(), (n) => n.type === "IconButton" && n.props["icon"] === "settings")[0]!.props["onPress"] as () => void)();
    await flush();
    (findNodes(h.Panel(), (n) => n.type === "Button" && collectText(n) === "系统")[0]!.props["onPress"] as () => void)();
    await flush();

    const tree = h.Panel();
    const txt = collectText(tree);
    for (const expected of [
      "Agent 自动提醒",
      "已生效",
      "待确认信任",
      "部分生效",
      "未安装",
      "已关闭",
      "暂不支持",
      "Cursor",
      "请在 Codex 会话中运行 /hooks 启用 owlgate 钩子。",
    ]) {
      expect(txt).toContain(expected);
    }

    // Toggle global switch -> calls v1.guidance.action { action: "off" }
    const toggle = findNodes(tree, (n) => n.type === "Switch" && String(n.props["label"]) === "启用自动提醒")[0]!;
    await (toggle.props["onChange"] as (v: boolean) => void)(false);
    await flush();
    expect(actionCalls[0]).toEqual(expect.objectContaining({ hostId: "local", action: "off" }));

    // Click "补齐" for Antigravity -> calls v1.guidance.action { action: "install", agent: "antigravity" }
    const repairBtn = findNodes(h.Panel(), (n) => n.type === "Button" && collectText(n) === "补齐")[0]!;
    await (repairBtn.props["onPress"] as () => void)();
    await flush();
    expect(actionCalls).toContainEqual(expect.objectContaining({ hostId: "local", action: "install", agent: "antigravity" }));

    // Click "一键安装" -> calls v1.guidance.action { action: "install" } without agent
    const installAllBtn = findNodes(h.Panel(), (n) => n.type === "Button" && collectText(n) === "一键安装")[0]!;
    await (installAllBtn.props["onPress"] as () => void)();
    await flush();
    expect(actionCalls).toContainEqual({ hostId: "local", action: "install" });

    // Switch host to env:Gcp -> clears local state and shows old remote CLI fallback error
    (findNodes(h.Panel(), (n) => n.type === "Select" && n.props["label"] === "服务器主机")[0]!.props["onChange"] as (v: string) => void)("env:Gcp");
    await flush();
    const gcpTxt = collectText(h.Panel());
    expect(gcpTxt).toContain("远端 Gcp CLI 版本过旧");
    expect(gcpTxt).not.toContain("Cursor");
  });

  it("supports followWorkspace (default off), auto host+worktree filtering, temporary expand+reset, empty worktree CTA, non-locking manual host dropdown, 600ms debounce, 45s freshness TTL, optimistic switches, and conflict overwrite", async () => {
    const basePol: V1PanelSnapshot["policy"] = {
      source: "global",
      path: "/home/dev/.config/owlgate/policy.yaml",
      enforce: true,
      reviewerFamily: "prefer_cross",
      crossFamily: { reviewer: "prefer_cross", oracle: "prefer_cross" },
      hashes: { global: "h-1", repo: null },
      review: { reviewer_family: "prefer_cross", arbitrate_after: 3, max_rounds: 6, rotate_after_rounds: 3, rotate_after_tokens: 400_000, timeout_minutes: 30 },
      oracleCandidates: [{ agent: "claude", model: "claude-opus-5-5", effort: "xhigh" }],
      reviewerCandidates: [{ agent: "codex", model: "gpt-6.2-astra", effort: "high" }],
      rules: [],
    };
    const hosts = [
      { hostId: "local", label: "本地", kind: "local" as const, reachable: true, stale: false, platform: "darwin" },
      { hostId: "env:Gcp", label: "Gcp", kind: "environment" as const, reachable: true, stale: false, platform: "linux" },
      { hostId: "env:WinNas", label: "WinNas", kind: "environment" as const, reachable: true, stale: false, platform: "win32" },
    ];
    const mkRev = (caseId: string, branch: string, worktreePath: string) => ({
      caseId,
      repo: "owlgate",
      branch,
      worktreePath,
      status: "pass" as const,
      verdictLabel: "PASS",
      round: 1,
      arbitrated: false,
      sameFamily: false,
      userSkipped: false,
      modelLabel: "codex/gpt-6.2-astra",
      agent: "codex",
      totalTokens: 1_000,
      durationMs: 5_000,
      running: false,
      sessionId: null,
      terminalHandle: null,
      startedAt: "2026-12-08T10:00:00Z",
      updatedAt: "2026-12-08T10:01:00Z",
    });
    const mkOra = (caseId: string, title: string, worktreePath: string) => ({
      caseId,
      title,
      kind: "plan" as const,
      kindLabel: "方案" as const,
      conclusion: "APPROVE",
      status: "approve" as const,
      worktreePath,
      modelLabel: "claude/claude-opus-5-5",
      agent: "claude",
      totalTokens: 2_000,
      durationMs: 6_000,
      running: false,
      sessionId: null,
      terminalHandle: null,
      startedAt: "2026-12-08T10:00:00Z",
      updatedAt: "2026-12-08T10:01:00Z",
    });
    const localSnap: V1PanelSnapshot = {
      hostId: "local",
      hosts,
      repos: [{ path: "/Users/lin/repo-a", name: "repo-a" }, { path: "/Users/lin/repo-b", name: "repo-b" }],
      repoRoot: "/Users/lin/repo-a",
      pluginVersion: "1.9.0",
      cliVersion: "1.9.0",
      cliMissing: false,
      cliUpdateAvailable: false,
      presence: "online",
      paused: false,
      reviewers: [
        mkRev("loc-1", "feat/local-a", "/Users/lin/repo-a"),
        mkRev("loc-2", "feat/local-b", "/Users/lin/repo-b"),
        mkRev("loc-empty-wt", "feat/no-wt", ""),
      ],
      oracles: [
        mkOra("ora-loc-1", "Plan Local A", "/Users/lin/repo-a"),
        mkOra("ora-loc-2", "Plan Local B", "/Users/lin/repo-b"),
      ],
      policy: basePol,
      globalPolicy: basePol,
      lastSuccessAt: "2026-12-08T10:00:00Z",
      refreshedAt: "2026-12-08T10:00:00Z",
    };
    const gcpSnap: V1PanelSnapshot = {
      ...localSnap,
      hostId: "env:Gcp",
      repos: [{ path: "/home/dev/wt1", name: "wt1" }, { path: "/home/dev/wt2", name: "wt2" }, { path: "/home/dev/wt-empty", name: "wt-empty" }],
      repoRoot: "/home/dev/wt1",
      reviewers: [
        mkRev("gcp-1", "feat/gcp-wt1", "/home/dev/wt1/"),
        mkRev("gcp-2", "feat/gcp-wt2", "/home/dev/wt2"),
        mkRev("gcp-3", "feat/gcp-orphan", ""),
      ],
      oracles: [
        mkOra("ora-gcp-1", "Plan Gcp WT1", "/home/dev/wt1"),
        mkOra("ora-gcp-2", "Plan Gcp WT2", "/home/dev/wt2"),
      ],
    };
    const winSnap: V1PanelSnapshot = {
      ...localSnap,
      hostId: "env:WinNas",
      repos: [{ path: "C:\\Work\\OwlGate", name: "OwlGate" }],
      repoRoot: "C:\\Work\\OwlGate",
      reviewers: [
        mkRev("win-1", "feat/win-case", "c:/work/owlgate/"),
        mkRev("win-2", "feat/win-other", "D:\\Other\\Repo"),
      ],
      oracles: [],
    };

    const flush = async () => {
      for (let i = 0; i < 8; i += 1) await Promise.resolve();
    };

    // 1. Default OFF (followWorkspace = false): ignores v1.workspaceHost on init and v1.workspaceHost.changed, shows full host list
    let liveSnapCalls: string[] = [];
    let presenceFail = false;
    let resolvePresence: ((r: unknown) => void) | null = null;
    const h = loadV1PanelHarness({
      "v1.workspaceHost": () => ({ hostId: "env:Gcp", workspaceId: "gcp::/home/dev/wt1", repoRoot: "/home/dev/wt1", worktreePath: "/home/dev/wt1", displayName: "GCP WT1" }),
      "v1.snapshot": (p) => {
        const req = (p ?? {}) as { hostId?: string; cachedOnly?: boolean };
        const hid = req.hostId ?? "local";
        if (!req.cachedOnly) liveSnapCalls.push(hid);
        if (hid === "env:Gcp") return gcpSnap;
        if (hid === "env:WinNas") return winSnap;
        return localSnap;
      },
      "v1.config.show": (p) => ({ ok: true, scope: (p as { scope?: string })?.scope ?? "global", policy: basePol }),
      "v1.presence.set": () => new Promise((r) => { resolvePresence = r; }),
      "diagnostics.list": () => ({ entries: [], reportText: "" }),
      "v1.guidance.status": () => ({ ok: true, hostId: "local", status: { enabled: true, agents: [] } }),
    });
    const normFn = h.exports["normalizeWorktreePath"] as (p: string | null | undefined) => string;
    expect(normFn("  C:\\Users\\Lin\\Repo\\  ")).toBe("c:/users/lin/repo");
    expect(normFn("C:\\")).toBe("c:/");
    expect(normFn("/")).toBe("/");
    expect(normFn("/home/dev/wt1///")).toBe("/home/dev/wt1");
    expect(normFn(null)).toBe("");

    h.setup({ subscriptions: [] });
    await flush();
    expect(h.atoms.get("activeHost")?.value).toBe("local");
    expect(h.atoms.get("followWorkspace")?.value).toBe(false);
    const defaultText = collectText(h.Panel());
    expect(defaultText).toContain("feat/local-a");
    expect(defaultText).toContain("feat/local-b");
    expect(defaultText).not.toContain("当前：");

    // Emitting v1.workspaceHost.changed while OFF does NOT change host or filter list
    h.emit("v1.workspaceHost.changed", { hostId: "env:Gcp", workspaceId: "gcp::/home/dev/wt1", repoRoot: "/home/dev/wt1", worktreePath: "/home/dev/wt1", displayName: "GCP WT1" });
    await flush();
    expect(h.atoms.get("activeHost")?.value).toBe("local");

    // Optimistic presence update + rollback on failure
    const restBtn = findNodes(h.Panel(), (n) => n.type === "Button" && collectText(n) === "托管")[0]!;
    (restBtn.props["onPress"] as () => void)();
    expect(collectText(h.Panel())).toContain("托管中"); // Immediate optimistic update before RPC resolves!
    presenceFail = true;
    resolvePresence!({ ok: false, error: "remote offline" });
    await flush();
    expect(presenceFail).toBe(true);
    expect(collectText(h.Panel())).toContain("运行中"); // Rolled back!
    expect(collectText(h.Panel())).toContain("remote offline");

    // 2. Open Settings -> System, verify "跟随左侧工作区" switch & description, turn it ON
    vi.useFakeTimers();
    try {
      (findNodes(h.Panel(), (n) => n.type === "IconButton" && n.props["icon"] === "settings")[0]!.props["onPress"] as () => void)();
      await flush();
      (findNodes(h.Panel(), (n) => n.type === "Button" && collectText(n) === "系统")[0]!.props["onPress"] as () => void)();
      await flush();
      const sysTree = h.Panel();
      expect(collectText(sysTree)).toContain("关闭时保持手动切换；开启后点击左侧工作区自动切主机，列表仅展示当前 worktree 记录");
      const followSwitch = findNodes(sysTree, (n) => n.type === "Switch" && n.props["label"] === "跟随左侧工作区")[0]!;
      expect(followSwitch.props["checked"]).toBe(false);

      // Toggle ON -> immediately syncs to v1.workspaceHost (env:Gcp, wt1)
      liveSnapCalls = [];
      (followSwitch.props["onChange"] as (v: boolean) => void)(true);
      await flush();
      expect(h.atoms.get("activeHost")?.value).toBe("env:Gcp");
      vi.advanceTimersByTime(650);
      await flush();
      expect(liveSnapCalls).toEqual(["env:Gcp"]);

      // Return to main list -> filtered to GCP WT1 only, with context bar "当前：GCP WT1" + "查看全部（3）"
      (findNodes(h.Panel(), (n) => n.type === "Button" && collectText(n) === "← 设置")[0]!.props["onPress"] as () => void)();
      await flush();
      const wt1Tree = h.Panel();
      const wt1Text = collectText(wt1Tree);
      expect(wt1Text).toContain("当前：GCP WT1");
      expect(wt1Text).toContain("查看全部（3）");
      expect(wt1Text).toContain("feat/gcp-wt1");
      expect(wt1Text).not.toContain("feat/gcp-wt2");
      expect(wt1Text).not.toContain("feat/gcp-orphan"); // empty worktreePath excluded from filtered view but counted in (3)!

      // Click "查看全部（3）" -> shows all 3 records & toggles button to "仅看当前"
      const expandBtn = findNodes(wt1Tree, (n) => n.type === "Button" && collectText(n) === "查看全部（3）")[0]!;
      (expandBtn.props["onPress"] as () => void)();
      await flush();
      const expandedText = collectText(h.Panel());
      expect(expandedText).toContain("仅看当前");
      expect(expandedText).toContain("feat/gcp-wt1");
      expect(expandedText).toContain("feat/gcp-wt2");
      expect(expandedText).toContain("feat/gcp-orphan");

      // Same-host worktree switch (wt1 -> wt2): 0 v1.snapshot calls AND auto-resets "查看全部" back to "仅看当前"!
      liveSnapCalls = [];
      h.emit("v1.workspaceHost.changed", { hostId: "env:Gcp", workspaceId: "gcp::/home/dev/wt2", repoRoot: "/home/dev/wt2", worktreePath: "/home/dev/wt2", displayName: "GCP WT2" });
      await flush();
      vi.advanceTimersByTime(700);
      await flush();
      expect(liveSnapCalls).toHaveLength(0); // 0 remote calls for same-host worktree switch!
      const wt2Text = collectText(h.Panel());
      expect(wt2Text).toContain("当前：GCP WT2");
      expect(wt2Text).toContain("查看全部（3）");
      expect(wt2Text).toContain("feat/gcp-wt2");
      expect(wt2Text).not.toContain("feat/gcp-wt1");

      // Empty worktree on host with other records -> shows empty state CTA "查看该主机全部（3）"
      h.emit("v1.workspaceHost.changed", { hostId: "env:Gcp", workspaceId: "gcp::/home/dev/wt-empty", repoRoot: "/home/dev/wt-empty", worktreePath: "/home/dev/wt-empty", displayName: "Empty WT" });
      await flush();
      const emptyWtTree = h.Panel();
      const emptyWtText = collectText(emptyWtTree);
      expect(emptyWtText).toContain("当前工作区暂无审查记录（该主机共有 3 条其他记录）");
      expect(emptyWtText).toContain("查看该主机全部（3）");
      const showAllHostBtn = findNodes(emptyWtTree, (n) => n.type === "Button" && collectText(n) === "查看该主机全部（3）")[0]!;
      (showAllHostBtn.props["onPress"] as () => void)();
      await flush();
      expect(collectText(h.Panel())).toContain("feat/gcp-wt1");

      // Manual host dropdown switch shows full list on target host AND does NOT permanently lock auto-follow!
      (findNodes(h.Panel(), (n) => n.type === "Select" && n.props["label"] === "服务器主机")[0]!.props["onChange"] as (v: string) => void)("env:WinNas");
      await flush();
      const winManualText = collectText(h.Panel());
      expect(winManualText).toContain("feat/win-case");
      expect(winManualText).toContain("feat/win-other");
      expect(winManualText).not.toContain("当前：");

      // Next left-sidebar click resumes auto-follow (and tests Windows path case/backslash normalization!)
      h.emit("v1.workspaceHost.changed", { hostId: "env:WinNas", workspaceId: "win::C:\\Work\\OwlGate", repoRoot: "C:\\Work\\OwlGate", worktreePath: "C:\\Work\\OwlGate", displayName: "OwlGate Win" });
      await flush();
      const winFilteredText = collectText(h.Panel());
      expect(winFilteredText).toContain("当前：OwlGate Win");
      expect(winFilteredText).toContain("feat/win-case");
      expect(winFilteredText).not.toContain("feat/win-other");

      // 3. Rapid 5 clicks across hosts -> UI follows immediately, background sync debounced (600ms) + 45s Freshness TTL!
      // Advance > 45s so caches are past Freshness TTL
      vi.advanceTimersByTime(50_000);
      liveSnapCalls = [];
      const rapidSeq = [
        { hostId: "local", repoRoot: "/Users/lin/repo-a", worktreePath: "/Users/lin/repo-a", displayName: "A" },
        { hostId: "env:Gcp", repoRoot: "/home/dev/wt1", worktreePath: "/home/dev/wt1", displayName: "G1" },
        { hostId: "env:WinNas", repoRoot: "C:\\Work\\OwlGate", worktreePath: "C:\\Work\\OwlGate", displayName: "W1" },
        { hostId: "local", repoRoot: "/Users/lin/repo-b", worktreePath: "/Users/lin/repo-b", displayName: "B" },
        { hostId: "env:Gcp", repoRoot: "/home/dev/wt2", worktreePath: "/home/dev/wt2", displayName: "G2" },
      ];
      for (const ev of rapidSeq) {
        h.emit("v1.workspaceHost.changed", { workspaceId: `id::${ev.worktreePath}`, ...ev });
        await flush();
        expect(h.atoms.get("activeHost")?.value).toBe(ev.hostId);
        vi.advanceTimersByTime(100);
      }
      expect(liveSnapCalls).toHaveLength(0); // Still debouncing!
      vi.advanceTimersByTime(650);
      await flush();
      expect(liveSnapCalls).toEqual(["env:Gcp"]); // Only the final host synced!

      // Switching back to env:Gcp (even a DIFFERENT worktree wt1 after wt2!) within 45s TTL -> 0 live requests!
      h.emit("v1.workspaceHost.changed", { hostId: "local", workspaceId: "loc::/Users/lin/repo-a", repoRoot: "/Users/lin/repo-a", worktreePath: "/Users/lin/repo-a", displayName: "A" });
      await flush();
      vi.advanceTimersByTime(650);
      await flush();
      liveSnapCalls = [];
      h.emit("v1.workspaceHost.changed", { hostId: "env:Gcp", workspaceId: "gcp::/home/dev/wt1", repoRoot: "/home/dev/wt1", worktreePath: "/home/dev/wt1", displayName: "G1" });
      await flush();
      vi.advanceTimersByTime(700);
      await flush();
      expect(liveSnapCalls).toHaveLength(0); // Served fresh within 45s TTL!

      // 4. Oracle tab empty-worktree CTA
      const oracleTab = findNodes(h.Panel(), (n) => n.type === "Tabs")[0]!;
      (oracleTab.props["onChange"] as (v: string) => void)("oracle");
      h.emit("v1.workspaceHost.changed", { hostId: "env:Gcp", workspaceId: "gcp::/home/dev/wt-empty", repoRoot: "/home/dev/wt-empty", worktreePath: "/home/dev/wt-empty", displayName: "Empty Ora" });
      await flush();
      const emptyOraText = collectText(h.Panel());
      expect(emptyOraText).toContain("当前工作区暂无 Oracle 记录（该主机共有 2 条其他记录）");
      expect(emptyOraText).toContain("查看该主机全部（2）");

      // 5. Settings scope auto-sync on same-host worktree change + dirty draft protection (same-host AND cross-host)
      (findNodes(h.Panel(), (n) => n.type === "IconButton" && n.props["icon"] === "settings")[0]!.props["onPress"] as () => void)();
      await flush();
      (findNodes(h.Panel(), (n) => n.type === "Button" && collectText(n) === "审查")[0]!.props["onPress"] as () => void)();
      await flush();
      (findNodes(h.Panel(), (n) => n.type === "Select" && n.props["label"] === "作用范围")[0]!.props["onChange"] as (v: string) => void)("/home/dev/wt1");
      await flush();
      expect(h.atoms.get("settingsScope")?.value).toBe("/home/dev/wt1");
      // Clean draft -> auto-syncs to wt2
      h.emit("v1.workspaceHost.changed", { hostId: "env:Gcp", workspaceId: "gcp::/home/dev/wt2", repoRoot: "/home/dev/wt2", worktreePath: "/home/dev/wt2", displayName: "G2" });
      await flush();
      expect(h.atoms.get("settingsScope")?.value).toBe("/home/dev/wt2");
      // Make draft dirty -> neither same-host nor cross-host auto-follow discards edits!
      (findNodes(h.Panel(), (n) => n.type === "Switch" && String(n.props["label"]).includes("未过审禁止推送"))[0]!.props["onChange"] as (v: boolean) => void)(false);
      await flush();
      h.emit("v1.workspaceHost.changed", { hostId: "env:Gcp", workspaceId: "gcp::/home/dev/wt1", repoRoot: "/home/dev/wt1", worktreePath: "/home/dev/wt1", displayName: "G1" });
      await flush();
      expect(h.atoms.get("settingsScope")?.value).toBe("/home/dev/wt2"); // Preserved dirty draft!
      h.emit("v1.workspaceHost.changed", { hostId: "local", workspaceId: "loc::/Users/lin/repo-a", repoRoot: "/Users/lin/repo-a", worktreePath: "/Users/lin/repo-a", displayName: "A" });
      await flush();
      expect(h.atoms.get("activeHost")?.value).toBe("env:Gcp"); // Cross-host blocked while dirty!
      expect(collectText(h.Panel())).toContain("未保存修改");

      // 6. Conflict retry action button ("用我的修改覆盖") + visible keep-alive timer pause/resume
      const conflictSaves: Array<{ expectHash?: string; patch?: Record<string, unknown> }> = [];
      let keepAliveSnaps = 0;
      const visibleAtom = { value: true };
      const hKeep = loadV1PanelHarness(
        {
          "v1.workspaceHost": () => ({ hostId: "env:Gcp", workspaceId: "gcp::/home/dev/wt1", repoRoot: "/home/dev/wt1" }),
          "v1.snapshot": (p) => {
            if (!(p as { cachedOnly?: boolean })?.cachedOnly) keepAliveSnaps += 1;
            return gcpSnap;
          },
          "v1.config.save": (p) => {
            const req = p as { expectHash?: string; patch?: Record<string, unknown> };
            conflictSaves.push(req);
            if (conflictSaves.length === 1) {
              return { ok: false, conflict: true, error: "文件已被其他地方修改，已重新读取", policy: { ...basePol, hashes: { global: "h-2", repo: null } }, snapshot: gcpSnap };
            }
            return { ok: true, message: "配置已覆盖保存", policy: { ...basePol, enforce: false, hashes: { global: "h-3", repo: null } }, snapshot: gcpSnap };
          },
        },
        { initialStorage: { activeHost: "env:Gcp" } },
      );
      const keepSubs: Array<{ dispose(): void }> = [];
      (hKeep.setup as (ctx: { visible: unknown; subscriptions: unknown[] }) => void)({ visible: visibleAtom, subscriptions: keepSubs });
      await flush();
      hKeep.Panel(); // Starts keep-alive timer while visible=true
      const baseKeepSnaps = keepAliveSnaps;
      vi.advanceTimersByTime(61_000);
      await flush();
      expect(keepAliveSnaps).toBe(baseKeepSnaps + 1);
      // Hide panel -> pauses keep-alive timer
      visibleAtom.value = false;
      hKeep.Panel();
      vi.advanceTimersByTime(125_000);
      await flush();
      expect(keepAliveSnaps).toBe(baseKeepSnaps + 1);
      // Open Settings, trigger conflict, click "用我的修改覆盖" -> submits patch with latest hash h-2!
      (findNodes(hKeep.Panel(), (n) => n.type === "IconButton" && n.props["icon"] === "settings")[0]!.props["onPress"] as () => void)();
      await flush();
      (findNodes(hKeep.Panel(), (n) => n.type === "Switch" && String(n.props["label"]).includes("未过审禁止推送"))[0]!.props["onChange"] as (v: boolean) => void)(false);
      (findNodes(hKeep.Panel(), (n) => n.type === "Button" && collectText(n) === "保存")[0]!.props["onPress"] as () => void)();
      await flush();
      const overwriteBtn = findNodes(hKeep.Panel(), (n) => n.type === "Button" && collectText(n) === "用我的修改覆盖")[0]!;
      expect(overwriteBtn).toBeDefined();
      (overwriteBtn.props["onPress"] as () => void)();
      await flush();
      expect(conflictSaves).toHaveLength(2);
      expect(conflictSaves[1]?.expectHash).toBe("h-2");
      expect(conflictSaves[1]?.patch).toEqual({ enforce: false });
      for (const s of keepSubs) s.dispose();

      // 7. Regression: cross-host dirty-draft guard preserves activeWorktreeAtom (doesn't wipe filter on Settings close)
      (findNodes(h.Panel(), (n) => n.type === "Button" && collectText(n) === "← 设置")[0]!.props["onPress"] as () => void)();
      await flush();
      expect(collectText(h.Panel())).toContain("当前：G1"); // Preserved env:Gcp worktree filter even after blocked cross-host event!

      // 8. Regression: rapid double-toggle optimistic presence rollback restores confirmed server baseline ("online"), NOT uncommitted ("resting")!
      const presenceResolvers: Array<(r: unknown) => void> = [];
      const hDoubleToggle = loadV1PanelHarness({
        "v1.snapshot": () => localSnap,
        "v1.presence.set": () => new Promise((r) => { presenceResolvers.push(r); }),
      });
      hDoubleToggle.setup({ subscriptions: [] });
      await flush();
      // Click 1: online -> resting (optimistic)
      (findNodes(hDoubleToggle.Panel(), (n) => n.type === "Button" && collectText(n) === "托管")[0]!.props["onPress"] as () => void)();
      expect(collectText(hDoubleToggle.Panel())).toContain("托管中");
      // Click 2 while #1 in flight: resting -> online (optimistic)
      (findNodes(hDoubleToggle.Panel(), (n) => n.type === "Button" && collectText(n) === "托管中")[0]!.props["onPress"] as () => void)();
      expect(collectText(hDoubleToggle.Panel())).toContain("运行中");
      // Both fail -> must stay/roll back to confirmed "online" ("运行中"), NOT uncommitted "resting"!
      presenceResolvers[0]!({ ok: false, error: "err1" });
      presenceResolvers[1]!({ ok: false, error: "err2" });
      await flush();
      expect(collectText(hDoubleToggle.Panel())).toContain("运行中");
      expect(collectText(hDoubleToggle.Panel())).not.toContain("托管中");

      // 9. Regression: cold initPanel with followWorkspace=true + settingsOpen=true + stale repo scope from local syncs scope to focused env:Gcp repo!
      const initConfigShowScopes: Array<{ hostId?: string; scope?: string; repoRoot?: string }> = [];
      const hInitSettings = loadV1PanelHarness(
        {
          "v1.workspaceHost": () => ({ hostId: "env:Gcp", workspaceId: "gcp::/home/dev/wt2", repoRoot: "/home/dev/wt2", worktreePath: "/home/dev/wt2", displayName: "GCP WT2" }),
          "v1.snapshot": () => gcpSnap,
          "v1.config.show": (p) => {
            initConfigShowScopes.push((p ?? {}) as { hostId?: string; scope?: string; repoRoot?: string });
            return { ok: true, scope: "repo", policy: basePol };
          },
          "v1.models.list": () => ({ ok: true, hostId: "env:Gcp", models: [] }),
        },
        {
          initialStorage: {
            activeHost: "local",
            followWorkspace: true,
            settingsOpen: true,
            settingsTab: "review",
            settingsScope: "/Users/lin/repo-a",
          },
        },
      );
      hInitSettings.setup({ subscriptions: [] });
      await flush();
      expect(hInitSettings.atoms.get("activeHost")?.value).toBe("env:Gcp");
      expect(hInitSettings.atoms.get("settingsScope")?.value).toBe("/home/dev/wt2");
      expect(initConfigShowScopes.some((c) => c.repoRoot === "/Users/lin/repo-a")).toBe(false);
      expect(initConfigShowScopes.some((c) => c.hostId === "env:Gcp" && c.repoRoot === "/home/dev/wt2")).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});
