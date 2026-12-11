import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { OrcaApiVersion, OrcaWorkerApi } from "orca/worker";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  deriveStatusBarUpdate,
  hasHostMethod,
  normalizeFindingPathForEditor,
  supportsHostApiMinor,
} from "../../src/apps/plugin/host-capabilities.js";
import {
  clearOrcaEnvCaches,
  resolvePairedEnvViaHostApi,
  type HostApiBridge,
} from "../../src/apps/plugin/orca-env.js";
import type {
  V1DiagnosticsListResponse,
  V1JumpResult,
  V1OpenFileResponse,
  V1PanelSnapshot,
  WorktreePipelineView,
} from "../../src/apps/plugin/v1-panel-service.js";
import { createPluginWorker, deactivate } from "../../src/apps/plugin/worker.js";

function makeSnap(overrides: Partial<V1PanelSnapshot> = {}): V1PanelSnapshot {
  return {
    hostId: "local",
    hosts: [
      { hostId: "local", label: "本地", kind: "local", reachable: true, stale: false },
      { hostId: "env:Gcp", label: "Gcp", kind: "environment", reachable: true, stale: false },
    ],
    repos: [],
    repoRoot: "/repo",
    pluginVersion: "2.0.0",
    cliVersion: "2.0.0",
    cliMissing: false,
    cliUpdateAvailable: false,
    presence: "online",
    paused: false,
    pipelines: [],
    policy: {
      source: "default",
      path: "policy/default.yaml",
      crossFamily: { reviewer: "prefer_cross", oracle: "prefer_cross" },
      review: {
        arbitrate_after: 3,
        max_rounds: 6,
        rotate_after_rounds: 3,
        rotate_after_tokens: 400_000,
        timeout_minutes: 30,
      },
      oracleCandidates: [],
      reviewerCandidates: [],
      rules: [],
    },
    refreshedAt: "2026-12-09T00:00:00.000Z",
    ...overrides,
  };
}

function makePipe(worktreePath: string, state: WorktreePipelineView["state"]): WorktreePipelineView {
  return {
    worktreePath,
    repo: "/repo",
    branch: "main",
    updatedAt: "2026-12-09T00:00:00.000Z",
    state,
    totals: { durationMs: 1000, tokens: 100, findings: 0, resolved: 0, open: 0 },
    steps: [],
    findings: [],
  };
}

function createMockWorkerOrca(opts: {
  readonly api?: OrcaApiVersion;
  readonly supportedMethods?: ReadonlySet<string> | null;
  readonly workspaces?: Array<{ readonly id: string; readonly path: string; readonly hostId?: string | null; readonly projectId?: string | null }>;
  readonly activeWorkspaceId?: string | null;
  readonly storage?: Map<string, unknown>;
  readonly onHostCall?: (method: string, params?: Record<string, unknown>) => Promise<unknown> | unknown;
}) {
  const handlers = new Map<string, (req?: unknown) => Promise<unknown> | unknown>();
  const events = new Map<string, (payload?: unknown) => Promise<void> | void>();
  const posted: Array<{ readonly event: string; readonly payload: unknown }> = [];
  const hostCalls: Array<{ readonly method: string; readonly params?: Record<string, unknown> }> = [];
  const storage = opts.storage ?? new Map<string, unknown>();
  let workspaces = opts.workspaces ?? [];

  const host: OrcaWorkerApi["host"] = {
    call: async (method, params) => {
      hostCalls.push({ method, ...(params !== undefined ? { params } : {}) });
      if (opts.onHostCall) {
        const custom = await opts.onHostCall(method, params);
        if (custom !== undefined) return custom;
      }
      if (method === "workspace.list") return { workspaces };
      if (method === "workspace.readContext") {
        return opts.activeWorkspaceId ? { workspaceId: opts.activeWorkspaceId, branch: "main", displayName: "wt", terminals: [] } : null;
      }
      if (method === "agent.listSessions") return { sessions: [] };
      return { ok: true };
    },
    ...(opts.supportedMethods !== undefined && opts.supportedMethods !== null
      ? { has: (method: string) => opts.supportedMethods!.has(method) }
      : {}),
  };

  const api: OrcaWorkerApi = {
    ...(opts.api ? { api: opts.api } : {}),
    log: () => {},
    host,
    panels: {
      handle: (method, fn) => {
        handlers.set(method, fn as (req?: unknown) => Promise<unknown> | unknown);
      },
      post: (event, payload) => {
        posted.push({ event, payload });
      },
    },
    hooks: { on: () => {} },
    events: {
      on: (event, fn) => {
        events.set(event, fn as (payload?: unknown) => Promise<void> | void);
      },
    },
    storage: {
      get: async (k) => storage.get(k) ?? null,
      set: async (k, v) => {
        storage.set(k, v);
      },
    },
  };

  return {
    api,
    handlers,
    events,
    posted,
    hostCalls,
    setWorkspaces: (next: typeof workspaces) => {
      workspaces = next;
    },
  };
}

afterEach(async () => {
  vi.useRealTimers();
  clearOrcaEnvCaches();
  await deactivate();
});

describe("host-capabilities pure helpers", () => {
  it("evaluates hasHostMethod with defaultIfMissing semantics", () => {
    expect(hasHostMethod(null, "workspace.list")).toBe(false);
    expect(hasHostMethod({}, "workspace.list")).toBe(true);
    expect(hasHostMethod({}, "statusBar.update", { defaultIfMissing: false })).toBe(false);
    expect(hasHostMethod({ has: (m) => m === "editor.open" }, "editor.open")).toBe(true);
    expect(hasHostMethod({ has: (m) => m === "editor.open" }, "statusBar.update")).toBe(false);
  });

  it("evaluates supportsHostApiMinor across major/minor versions and missing api", () => {
    expect(supportsHostApiMinor(undefined, 10)).toBe(true);
    expect(supportsHostApiMinor({ major: 1, minor: 9 }, 10)).toBe(false);
    expect(supportsHostApiMinor({ major: 1, minor: 10 }, 10)).toBe(true);
    expect(supportsHostApiMinor({ major: 1, minor: 12 }, 10)).toBe(true);
    expect(supportsHostApiMinor({ major: 2, minor: 0 }, 10)).toBe(true);
  });

  it("maps snapshot states to statusBar.update payloads with design-system tones and strict priority", () => {
    expect(deriveStatusBarUpdate(null)).toEqual({
      id: "owlgate",
      icon: "gauge",
      text: "OwlGate",
      tone: "neutral",
      tooltip: "OwlGate: click to toggle sidebar",
    });

    // cliMissing beats offline, human, running, paused, resting
    expect(
      deriveStatusBarUpdate(
        makeSnap({
          cliMissing: true,
          dataStale: true,
          paused: true,
          presence: "resting",
          pipelines: [makePipe("/repo/a", "human"), makePipe("/repo/b", "running")],
        }),
      ),
    ).toMatchObject({ id: "owlgate", icon: "gauge", text: "OwlGate · Disconnected", tone: "danger" });

    // dataStale offline beats human/running
    expect(
      deriveStatusBarUpdate(
        makeSnap({
          dataStale: true,
          pipelines: [makePipe("/repo/a", "human")],
        }),
      ),
    ).toMatchObject({ text: "OwlGate · Offline", tone: "warning" });

    // [P1] currentHost.stale offline even when snap.dataStale is false
    expect(
      deriveStatusBarUpdate(
        makeSnap({
          hostId: "env:Gcp",
          hosts: [
            { hostId: "local", label: "本地", kind: "local", reachable: true, stale: false },
            { hostId: "env:Gcp", label: "Gcp", kind: "environment", reachable: false, stale: true },
          ],
          dataStale: false,
          pipelines: [makePipe("/repo/a", "running")],
        }),
      ),
    ).toMatchObject({ text: "OwlGate · Offline", tone: "warning" });

    // human beats running/paused/resting (single and plural)
    expect(
      deriveStatusBarUpdate(
        makeSnap({
          paused: true,
          presence: "resting",
          pipelines: [makePipe("/repo/a", "human"), makePipe("/repo/b", "running")],
        }),
      ),
    ).toMatchObject({ text: "OwlGate · Human", tone: "danger" });
    expect(
      deriveStatusBarUpdate(
        makeSnap({
          pipelines: [makePipe("/repo/a", "human"), makePipe("/repo/b", "human")],
        }),
      ),
    ).toMatchObject({ text: "OwlGate · 2 Human", tone: "danger" });

    // running uses neutral tone (never accent), co-displays resting mode, single and plural
    expect(
      deriveStatusBarUpdate(
        makeSnap({
          paused: true,
          presence: "resting",
          pipelines: [makePipe("/repo/a", "running")],
        }),
      ),
    ).toMatchObject({ text: "OwlGate · Running · Delegated", tone: "neutral" });
    expect(
      deriveStatusBarUpdate(
        makeSnap({
          pipelines: [makePipe("/repo/a", "running"), makePipe("/repo/b", "running")],
        }),
      ),
    ).toMatchObject({ text: "OwlGate · 2 running", tone: "neutral" });

    // Concrete running stages: plan, review R2, active worktree priority (+N), resting co-display, and progressive tooltip
    const mkStep = (kind: string, role: "oracle" | "reviewer", round: number, durationMs: number | null) => ({
      key: `${kind}#${round}`, caseId: `${kind}-1`, role, kind, label: kind, round,
      agent: "claude", model: "claude-opus", effort: "high", family: "anthropic",
      startedAt: "2026-12-09T00:00:00.000Z", endedAt: null, durationMs, tokens: null,
      verdict: "running" as const, conclusion: "RUNNING", summary: null,
      trigger: { kind: "manual", ruleIndex: null, reason: "", headSha: null },
      findings: [], raised: [], resolved: [], resolvedCount: 0, rulings: [], sessionId: null, terminalHandle: null,
      sessionAlive: true, sessionResumable: false,
    });
    expect(
      deriveStatusBarUpdate(
        makeSnap({
          pipelines: [{ ...makePipe("/repo/handfish", "running"), steps: [mkStep("plan", "oracle", 1, 18_000)] }],
        }),
      ),
    ).toMatchObject({
      text: "OwlGate · Planning",
      tone: "neutral",
      tooltip: expect.stringContaining("handfish · Planning · 18s"),
    });
    expect(
      deriveStatusBarUpdate(
        makeSnap({
          presence: "resting",
          pipelines: [
            { ...makePipe("/repo/api-auth", "running"), steps: [mkStep("plan", "oracle", 1, 24_000)] },
            { ...makePipe("/repo/handfish", "running"), steps: [mkStep("review", "reviewer", 2, 72_000)] },
          ],
        }),
        "/repo/handfish",
      ),
    ).toMatchObject({
      text: "OwlGate · Reviewing R2 (+1) · Delegated",
      tone: "neutral",
      tooltip: expect.stringContaining("Delegated"),
    });

    // zh-CN locale returns localized status bar text and tooltip
    expect(
      deriveStatusBarUpdate(
        makeSnap({
          presence: "resting",
          pipelines: [
            { ...makePipe("/repo/api-auth", "running"), steps: [mkStep("plan", "oracle", 1, 24_000)] },
            { ...makePipe("/repo/handfish", "running"), steps: [mkStep("review", "reviewer", 2, 72_000)] },
          ],
        }),
        "/repo/handfish",
        "zh-CN",
      ),
    ).toMatchObject({
      text: "OwlGate · 审核中 R2 (+1) · 托管",
      tone: "neutral",
      tooltip: expect.stringContaining("休息托管中"),
    });

    // paused beats resting
    expect(
      deriveStatusBarUpdate(makeSnap({ paused: true, presence: "resting" })),
    ).toMatchObject({ text: "OwlGate · Paused", tone: "warning" });

    // resting uses neutral tone (panel-design-system §3.3)
    expect(
      deriveStatusBarUpdate(makeSnap({ presence: "resting" })),
    ).toMatchObject({ text: "OwlGate · Delegated", tone: "neutral" });

    // idle / healthy
    expect(deriveStatusBarUpdate(makeSnap())).toMatchObject({
      text: "OwlGate",
      tone: "neutral",
    });
  });

  it("sanitizes finding file paths and blocks traversal / out-of-worktree / control chars", () => {
    expect(normalizeFindingPathForEditor("/repo/wt", "src/apps/plugin/panel.tsx")).toBe("src/apps/plugin/panel.tsx");
    expect(normalizeFindingPathForEditor("/repo/wt", ".\\src//foo\\..\\bar.ts")).toBe("src/bar.ts");
    expect(normalizeFindingPathForEditor("/repo/wt", "/repo/wt/src/a.ts")).toBe("src/a.ts");
    expect(normalizeFindingPathForEditor("C:\\repo\\wt", "c:\\repo\\wt\\src\\App.tsx")).toBe("src/App.tsx");

    // Reject traversal, prefix collision, worktree root itself, drive mismatch, empty, null byte
    expect(normalizeFindingPathForEditor("/repo/wt", "../secret.ts")).toBeNull();
    expect(normalizeFindingPathForEditor("/repo/wt", "src/../../secret.ts")).toBeNull();
    expect(normalizeFindingPathForEditor("/repo/wt", "/repo/wt/../other/a.ts")).toBeNull();
    expect(normalizeFindingPathForEditor("/repo/wt", "/repo/wt-other/a.ts")).toBeNull();
    expect(normalizeFindingPathForEditor("/repo/wt", "/repo/wt")).toBeNull();
    expect(normalizeFindingPathForEditor("C:\\repo\\wt", "D:\\repo\\wt\\a.ts")).toBeNull();
    expect(normalizeFindingPathForEditor("C:\\repo\\wt", "C:foo.ts")).toBeNull();
    expect(normalizeFindingPathForEditor("/repo/wt", "   ")).toBeNull();
    expect(normalizeFindingPathForEditor("/repo/wt", ".")).toBeNull();
    expect(normalizeFindingPathForEditor("/repo/wt", "src/a.ts\0.png")).toBeNull();
  });
});

describe("worker Host API 1.10 integrations", () => {
  it("syncs statusBar.update with deduplication, switch updates, error resilience, and capability gating", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "owlgate-sb-"));
    try {
      const dbPath = join(tmpDir, "v1.sqlite");
      // 1. Supported host: updates, deduplicates, reacts to pause/presence/activeHost, and catches errors
      let failStatusBar = false;
      const mock = createMockWorkerOrca({
        supportedMethods: new Set(["statusBar.update", "workspace.list"]),
        workspaces: [{ id: "ws::local", path: tmpDir, hostId: "local" }],
        activeWorkspaceId: "ws::local",
        onHostCall: (method) => {
          if (method === "statusBar.update" && failStatusBar) {
            return Promise.reject(new Error("desktop unavailable"));
          }
          return undefined;
        },
      });
      const discoverHosts = async () => ({
        hosts: [{ hostId: "local", label: "本地", kind: "local" as const }],
      });
      createPluginWorker({ v1DbPath: dbPath, discoverHosts })(mock.api);
      await mock.handlers.get("v1.snapshot")!({ hostId: "local", repoRoot: tmpDir, force: true });

      const statusCalls = () => mock.hostCalls.filter((c) => c.method === "statusBar.update");
      expect(statusCalls().length).toBeGreaterThanOrEqual(1);
      expect(statusCalls().at(-1)?.params).toMatchObject({ id: "owlgate", text: "OwlGate", tone: "neutral" });

      // Identical snapshot does not emit duplicate statusBar.update
      const countBefore = statusCalls().length;
      await mock.handlers.get("v1.snapshot")!({ hostId: "local", repoRoot: tmpDir, force: true });
      expect(statusCalls().length).toBe(countBefore);

      // Pause updates to warning; presence resting updates to neutral after unpause
      await mock.handlers.get("v1.pause.set")!({ hostId: "local", paused: true });
      expect(statusCalls().at(-1)?.params).toMatchObject({ text: "OwlGate · Paused", tone: "warning" });

      await mock.handlers.get("v1.delegation.grantLease")!({ hostId: "local", scopeType: "global", forDuration: "2h" });
      // paused takes precedence over resting
      expect(statusCalls().at(-1)?.params).toMatchObject({ text: "OwlGate · Paused", tone: "warning" });

      await mock.handlers.get("v1.pause.set")!({ hostId: "local", paused: false });
      expect(statusCalls().at(-1)?.params).toMatchObject({ text: "OwlGate · Delegated", tone: "neutral" });

      // Switching activeHost without cached snapshot resets to neutral default
      await mock.handlers.get("v1.activeHost.set")!({ hostId: "env:Gcp" });
      expect(statusCalls().at(-1)?.params).toMatchObject({ text: "OwlGate", tone: "neutral" });

      // Host error on statusBar.update does not break v1.snapshot
      failStatusBar = true;
      const snap = (await mock.handlers.get("v1.snapshot")!({ hostId: "local", repoRoot: tmpDir, force: true })) as V1PanelSnapshot;
      expect(snap.hostId).toBe("local");
      expect(snap.presence).toBe("resting");

      // 2. Startup with paired activeHost syncs cached/default status bar without triggering remote RPCs
      const runRemote = vi.fn();
      const pairedStorage = new Map<string, unknown>([["activeHost", "env:Gcp"]]);
      const pairedStartupMock = createMockWorkerOrca({
        supportedMethods: new Set(["statusBar.update", "workspace.list"]),
        storage: pairedStorage,
      });
      createPluginWorker({ v1DbPath: dbPath, discoverHosts, remoteOps: { runRemote } })(pairedStartupMock.api);
      await new Promise((r) => setTimeout(r, 20));
      expect(pairedStartupMock.hostCalls.filter((c) => c.method === "statusBar.update").length).toBe(1);
      expect(runRemote).not.toHaveBeenCalled();

      // 3. Unsupported host or missing host.has: never calls statusBar.update
      const noHasMock = createMockWorkerOrca({ supportedMethods: null });
      createPluginWorker({ v1DbPath: dbPath, discoverHosts })(noHasMock.api);
      await noHasMock.handlers.get("v1.snapshot")!({ hostId: "local", repoRoot: tmpDir, force: true });
      expect(noHasMock.hostCalls.filter((c) => c.method === "statusBar.update")).toHaveLength(0);

      const falseHasMock = createMockWorkerOrca({ supportedMethods: new Set(["workspace.list"]) });
      createPluginWorker({ v1DbPath: dbPath, discoverHosts })(falseHasMock.api);
      await falseHasMock.handlers.get("v1.snapshot")!({ hostId: "local", repoRoot: tmpDir, force: true });
      expect(falseHasMock.hostCalls.filter((c) => c.method === "statusBar.update")).toHaveLength(0);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("filters cross-host agent.status.changed, forwards metadata on paired hosts, and scopes liveTerminalBySessionId by host", async () => {
    vi.useFakeTimers();
    const tmpDir = mkdtempSync(join(tmpdir(), "owlgate-agent-ev-"));
    try {
      const dbPath = join(tmpDir, "v1.sqlite");
      const mock = createMockWorkerOrca({
        workspaces: [
          { id: "ws::local", path: tmpDir, hostId: "local" },
          { id: "ws::gcp", path: "/srv/app", hostId: "env:Gcp" },
        ],
        activeWorkspaceId: "ws::gcp",
      });
      createPluginWorker({
        v1DbPath: dbPath,
        discoverHosts: async () => ({
          hosts: [
            { hostId: "local", label: "本地", kind: "local" },
            { hostId: "env:Gcp", label: "Gcp", kind: "environment", envName: "Gcp" },
          ],
        }),
      })(mock.api);
      await vi.advanceTimersByTimeAsync(10);

      await mock.handlers.get("v1.activeHost.set")!({ hostId: "env:Gcp" });
      mock.posted.length = 0;

      // Event for active paired host schedules debounced post with structured metadata
      mock.events.get("agent.status.changed")!({
        workspaceId: "ws::gcp",
        workspaceListId: "ws::gcp",
        state: "working",
        sessionId: "sess-1",
        terminalId: "term-gcp-99",
      });

      // Unrelated local event arrives mid-debounce: must NOT cancel the pending paired-host timer
      mock.events.get("agent.status.changed")!({
        workspaceId: "ws::local",
        workspaceListId: "ws::local",
        state: "working",
        sessionId: "sess-local-only",
        terminalId: "term-local-1",
      });

      await vi.advanceTimersByTimeAsync(600);
      expect(mock.posted.filter((p) => p.event === "v1.agentStatus.changed")).toEqual([
        {
          event: "v1.agentStatus.changed",
          payload: {
            hostId: "env:Gcp",
            workspaceId: "ws::gcp",
            workspaceListId: "ws::gcp",
            state: "working",
            terminalId: "term-gcp-99",
            sessionId: "sess-1",
          },
        },
      ]);

      // v1.jump on env:Gcp reuses host-scoped liveTerminalBySessionId fallback ("term-gcp-99")
      mock.hostCalls.length = 0;
      const jumpGcp = (await mock.handlers.get("v1.jump")!({
        hostId: "env:Gcp",
        worktreePath: "/srv/app",
        sessionId: "sess-1",
        running: true,
      })) as V1JumpResult;
      expect(jumpGcp).toEqual({ ok: true, mode: "focused" });
      expect(mock.hostCalls.some((c) => c.method === "terminal.focus" && c.params?.["terminalId"] === "term-gcp-99")).toBe(true);

      // Local session handle MUST NOT leak to paired host jump
      mock.hostCalls.length = 0;
      await mock.handlers.get("v1.jump")!({
        hostId: "env:Gcp",
        worktreePath: "/srv/app",
        sessionId: "sess-local-only",
        running: true,
      });
      expect(mock.hostCalls.some((c) => c.method === "terminal.focus" && c.params?.["terminalId"] === "term-local-1")).toBe(false);

      // "done" clears liveTerminalBySessionId
      mock.events.get("agent.status.changed")!({
        workspaceId: "ws::gcp",
        state: "done",
        sessionId: "sess-1",
        terminalId: "term-gcp-99",
      });
      mock.hostCalls.length = 0;
      await mock.handlers.get("v1.jump")!({
        hostId: "env:Gcp",
        worktreePath: "/srv/app",
        sessionId: "sess-1",
        running: true,
      });
      expect(mock.hostCalls.some((c) => c.method === "terminal.focus" && c.params?.["terminalId"] === "term-gcp-99")).toBe(false);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("handles workspace.created and workspace.removed by invalidating Host API cache and coalescing index refresh without remote RPCs", async () => {
    vi.useFakeTimers();
    const tmpDir = mkdtempSync(join(tmpdir(), "owlgate-ws-ev-"));
    try {
      const dbPath = join(tmpDir, "v1.sqlite");
      const runRemote = vi.fn();
      const mock = createMockWorkerOrca({
        workspaces: [{ id: "ws::existing", path: tmpDir, hostId: "local" }],
      });
      createPluginWorker({
        v1DbPath: dbPath,
        remoteOps: { runRemote },
      })(mock.api);
      await vi.advanceTimersByTimeAsync(10);

      // Seed Host API paired workspace cache so we can verify invalidation
      let hostApiListCount = 0;
      const bridge: HostApiBridge = {
        call: async (method) => {
          if (method === "workspace.list") {
            hostApiListCount += 1;
            return { workspaces: [{ id: "ws::p1", path: "/srv/p1", hostId: "env:Gcp" }] };
          }
          return { ok: true };
        },
      };
      await resolvePairedEnvViaHostApi(bridge, "Gcp");
      await resolvePairedEnvViaHostApi(bridge, "Gcp");
      expect(hostApiListCount).toBe(1);

      const wsListBefore = mock.hostCalls.filter((c) => c.method === "workspace.list").length;
      const newPath = join(tmpDir, "wt-new");
      mock.setWorkspaces([
        { id: "ws::existing", path: tmpDir, hostId: "local" },
        { id: "ws::new", path: newPath, hostId: "local" },
      ]);
      // Rapid create + remove burst coalesces into one workspace.list refresh
      mock.events.get("workspace.created")!({ workspaceId: "ws::new", path: newPath, hostId: "local" });
      mock.events.get("workspace.removed")!({ workspaceId: "ws::existing", hostId: "local" });

      // Cache was invalidated immediately so paired Host API list refetches
      await resolvePairedEnvViaHostApi(bridge, "Gcp");
      expect(hostApiListCount).toBe(2);

      await vi.advanceTimersByTimeAsync(250);
      expect(mock.hostCalls.filter((c) => c.method === "workspace.list").length).toBe(wsListBefore + 1);
      expect(runRemote).not.toHaveBeenCalled();
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("handles v1.openFile with strict 2-field editor.open, workspace.open focus rules, traversal guard, and capability fallback", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "owlgate-openfile-"));
    try {
      const dbPath = join(tmpDir, "v1.sqlite");
      const wsDir = join(tmpDir, "repo-a");
      mkdirSync(wsDir, { recursive: true });
      const callOrder: string[] = [];
      let failEditorOpen = false;

      const mock = createMockWorkerOrca({
        supportedMethods: new Set(["workspace.list", "workspace.readContext", "editor.open", "workspace.open"]),
        workspaces: [{ id: "ws::a", path: wsDir, hostId: "local" }],
        activeWorkspaceId: "ws::other",
        onHostCall: (method) => {
          if (method === "editor.open" || method === "workspace.open") callOrder.push(method);
          if (method === "editor.open" && failEditorOpen) return Promise.reject(new Error("file not found"));
          return undefined;
        },
      });
      createPluginWorker({ v1DbPath: dbPath })(mock.api);
      await new Promise((r) => setTimeout(r, 20));

      // 1. Unfocused workspace: calls editor.open FIRST with strictly { workspaceId, path }, then workspace.open
      const okRes = (await mock.handlers.get("v1.openFile")!({
        hostId: "local",
        worktreePath: wsDir,
        file: "./src\\panel.tsx",
        line: 42,
      })) as V1OpenFileResponse;
      expect(okRes).toEqual({ ok: true });
      expect(callOrder).toEqual(["editor.open", "workspace.open"]);
      const openCall = mock.hostCalls.find((c) => c.method === "editor.open");
      expect(openCall?.params).toEqual({ workspaceId: "ws::a", path: "src/panel.tsx" });
      expect(Object.keys(openCall?.params ?? {}).sort()).toEqual(["path", "workspaceId"]);

      // 2. When workspace is already focused via workspace.changed, skip workspace.open
      callOrder.length = 0;
      await mock.events.get("workspace.changed")!({ context: { workspaceId: "ws::a", branch: "main", displayName: "a", terminals: [] } });
      // Also set activeWorkspaceId for workspace.readContext inside workspace.changed
      const focusedMock = createMockWorkerOrca({
        supportedMethods: new Set(["workspace.list", "workspace.readContext", "editor.open", "workspace.open"]),
        workspaces: [{ id: "ws::a", path: wsDir, hostId: "local" }],
        activeWorkspaceId: "ws::a",
        onHostCall: (method) => {
          if (method === "editor.open" || method === "workspace.open") callOrder.push(method);
          return undefined;
        },
      });
      createPluginWorker({ v1DbPath: dbPath })(focusedMock.api);
      await focusedMock.handlers.get("v1.workspaceHost")!({});
      callOrder.length = 0;
      expect(await focusedMock.handlers.get("v1.openFile")!({ worktreePath: wsDir, file: "src/a.ts", line: 10 })).toEqual({ ok: true });
      expect(callOrder).toEqual(["editor.open"]);

      // 3. Traversal rejected without calling editor.open
      mock.hostCalls.length = 0;
      const travRes = (await mock.handlers.get("v1.openFile")!({
        worktreePath: wsDir,
        file: "../outside.ts",
        line: 1,
      })) as V1OpenFileResponse;
      expect(travRes.ok).toBe(false);
      expect(mock.hostCalls.some((c) => c.method === "editor.open")).toBe(false);

      // 4. Missing workspace returns clean error
      const missingWs = (await mock.handlers.get("v1.openFile")!({
        worktreePath: join(tmpDir, "untracked-wt"),
        file: "src/a.ts",
      })) as V1OpenFileResponse;
      expect(missingWs.ok).toBe(false);
      expect(missingWs.message).toContain("workspace");

      // 5. editor.open error does NOT call workspace.open and logs a warning diagnostic
      callOrder.length = 0;
      failEditorOpen = true;
      const errRes = (await mock.handlers.get("v1.openFile")!({
        worktreePath: wsDir,
        file: "src/missing.ts",
      })) as V1OpenFileResponse;
      expect(errRes.ok).toBe(false);
      expect(errRes.message).toContain("file not found");
      expect(callOrder).toEqual(["editor.open"]);
      const diag = (await mock.handlers.get("diagnostics.list")!({ hostId: "local" })) as V1DiagnosticsListResponse;
      expect(diag.entries.some((e) => e.level === "warn" && e.event === "v1.openFile")).toBe(true);

      // 6. Unsupported capability returns clean error without calling editor.open
      const noEditorMock = createMockWorkerOrca({
        supportedMethods: new Set(["workspace.list"]),
        workspaces: [{ id: "ws::a", path: wsDir, hostId: "local" }],
      });
      createPluginWorker({ v1DbPath: dbPath })(noEditorMock.api);
      const unsupported = (await noEditorMock.handlers.get("v1.openFile")!({
        worktreePath: wsDir,
        file: "src/a.ts",
      })) as V1OpenFileResponse;
      expect(unsupported.ok).toBe(false);
      expect(noEditorMock.hostCalls.some((c) => c.method === "editor.open")).toBe(false);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("gates agents.list({ workspaceId }) on Host API >= 1.10 and host.has('agents.list')", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "owlgate-agents-list-"));
    try {
      const repoDir = join(tmpDir, "repo");
      mkdirSync(repoDir, { recursive: true });
      const realRepo = realpathSync.native(repoDir);
      execFileSync("git", ["init", "-b", "main"], { cwd: realRepo, stdio: "ignore" });
      execFileSync("git", ["config", "user.name", "OwlGate Test"], { cwd: realRepo, stdio: "ignore" });
      execFileSync("git", ["config", "user.email", "test@owlgate.local"], { cwd: realRepo, stdio: "ignore" });
      writeFileSync(join(realRepo, "a.ts"), "export const a = 1;\n", "utf8");
      execFileSync("git", ["add", "."], { cwd: realRepo, stdio: "ignore" });
      execFileSync("git", ["commit", "-m", "init"], { cwd: realRepo, stdio: "ignore" });
      writeFileSync(join(realRepo, "a.ts"), "export const a = 2;\n", "utf8");

      const runWith = async (api: OrcaApiVersion | undefined, supported: ReadonlySet<string> | null) => {
        const mock = createMockWorkerOrca({
          ...(api ? { api } : {}),
          supportedMethods: supported,
          workspaces: [{ id: "ws::repo", path: realRepo, hostId: "local" }],
          activeWorkspaceId: "ws::repo",
          onHostCall: (method) => (method === "agents.list" ? { agents: [{ agent: "claude", workspaceId: "ws::repo" }] } : undefined),
        });
        createPluginWorker({
          v1DbPath: join(tmpDir, "v1.sqlite"),
          listModels: async () => ({
            models: [{ id: "codex/gpt-5", agent: "codex", model: "gpt-5", family: "openai" }],
          }),
        })(mock.api);
        await new Promise((r) => setTimeout(r, 20));
        await mock.handlers.get("v1.policyTest")!({ hostId: "local", repoRoot: realRepo });
        return mock.hostCalls.filter((c) => c.method === "agents.list");
      };

      // API 1.9 omits workspaceId param
      const calls19 = await runWith({ major: 1, minor: 9 }, new Set(["workspace.list", "agents.list"]));
      expect(calls19).toHaveLength(1);
      expect(calls19[0]?.params).toEqual({});

      // API 1.10 sends workspaceId param
      const calls110 = await runWith({ major: 1, minor: 10 }, new Set(["workspace.list", "agents.list"]));
      expect(calls110).toHaveLength(1);
      expect(calls110[0]?.params).toEqual({ workspaceId: "ws::repo" });

      // Missing host.has("agents.list") skips agents.list call
      const callsNoCap = await runWith({ major: 1, minor: 10 }, new Set(["workspace.list"]));
      expect(callsNoCap).toHaveLength(0);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("never opens or jumps to a paired runtime workspace for local findings when both hosts share a path", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "owlgate-host-isolation-"));
    try {
      const dbPath = join(tmpDir, "v1.sqlite");
      const sharedPath = "/srv/app";
      const mock = createMockWorkerOrca({
        supportedMethods: new Set(["workspace.list", "workspace.readContext", "editor.open", "workspace.open"]),
        // Paired runtime row FIRST, local row SECOND at the identical path
        workspaces: [
          { id: "ws::remote", path: sharedPath, hostId: "runtime:paired" },
          { id: "ws::local", path: sharedPath, hostId: "local" },
        ],
        activeWorkspaceId: "ws::other",
      });
      createPluginWorker({
        v1DbPath: dbPath,
        discoverHosts: async () => ({
          hosts: [
            { hostId: "local", label: "本地", kind: "local" },
            { hostId: "env:Paired", label: "Paired", kind: "environment", envName: "Paired", runtimeId: "paired" },
          ],
        }),
      })(mock.api);
      await new Promise((r) => setTimeout(r, 20));

      // 1. Local v1.openFile must open the local workspace (both editor.open and workspace.open), never the paired row
      mock.hostCalls.length = 0;
      const localOpen = (await mock.handlers.get("v1.openFile")!({
        hostId: "local",
        worktreePath: sharedPath,
        file: "src/app.ts",
        line: 10,
      })) as V1OpenFileResponse;
      expect(localOpen).toEqual({ ok: true });
      expect(mock.hostCalls.find((c) => c.method === "editor.open")?.params).toEqual({ workspaceId: "ws::local", path: "src/app.ts" });
      expect(mock.hostCalls.find((c) => c.method === "workspace.open")?.params).toEqual({ workspaceId: "ws::local" });

      // 2. Paired v1.openFile must open its own paired workspace
      mock.hostCalls.length = 0;
      const pairedOpen = (await mock.handlers.get("v1.openFile")!({
        hostId: "env:Paired",
        worktreePath: sharedPath,
        file: "src/app.ts",
        line: 10,
      })) as V1OpenFileResponse;
      expect(pairedOpen).toEqual({ ok: true });
      expect(mock.hostCalls.find((c) => c.method === "editor.open")?.params).toEqual({ workspaceId: "ws::remote", path: "src/app.ts" });
      expect(mock.hostCalls.find((c) => c.method === "workspace.open")?.params).toEqual({ workspaceId: "ws::remote" });

      // 3. Local v1.jump fallback must open the local workspace, never the paired row
      mock.hostCalls.length = 0;
      await mock.handlers.get("v1.jump")!({
        hostId: "local",
        worktreePath: sharedPath,
        sessionId: "missing-sess",
        running: false,
      });
      expect(mock.hostCalls.filter((c) => c.method === "workspace.open").map((c) => c.params)).toEqual([{ workspaceId: "ws::local" }]);

      // 4. Remove the local row (leaving only the paired runtime row at /srv/app)
      mock.setWorkspaces([{ id: "ws::remote", path: sharedPath, hostId: "runtime:paired" }]);
      mock.events.get("workspace.removed")!({ workspaceId: "ws::local", hostId: "local" });

      // Local v1.openFile must return an error without calling editor.open or workspace.open on the paired workspace
      mock.hostCalls.length = 0;
      const localMissing = (await mock.handlers.get("v1.openFile")!({
        hostId: "local",
        worktreePath: sharedPath,
        file: "src/app.ts",
        line: 10,
      })) as V1OpenFileResponse;
      expect(localMissing.ok).toBe(false);
      expect(mock.hostCalls.some((c) => c.method === "editor.open")).toBe(false);
      expect(mock.hostCalls.some((c) => c.method === "workspace.open")).toBe(false);

      // Local v1.jump fallback in v1-panel-service.ts must also NOT open the paired workspace
      mock.hostCalls.length = 0;
      const localJumpMissing = (await mock.handlers.get("v1.jump")!({
        hostId: "local",
        worktreePath: sharedPath,
        sessionId: "missing-sess",
        running: false,
      })) as V1JumpResult;
      expect(localJumpMissing.ok).toBe(false);
      expect(mock.hostCalls.some((c) => c.method === "workspace.open")).toBe(false);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("handles v1.worktreeBadge.set, strips managed prefixes on workspaceHost displayName, and throttles paired background statusBar refresh", async () => {
    vi.useFakeTimers();
    const tmpDir = mkdtempSync(join(tmpdir(), "owlgate-badge-worker-"));
    try {
      const dbPath = join(tmpDir, "v1.sqlite");
      const runRemote = vi.fn(async (_env: string, args: readonly string[]) => {
        if (args[0] === "badge") {
          return { ok: true, output: { schema_version: 1 as const, ok: true, command: "badge", protocol_version: 1, data: { enabled: false, style: "minimal" } }, cliMissing: false };
        }
        return {
          ok: true,
          output: {
            schema_version: 1 as const, ok: true, command: "status", protocol_version: 1,
            data: {
              cliVersion: "3.1.0", presence: "resting", paused: false,
              worktreeBadge: { enabled: true, style: "emoji" },
              pipelines: [{
                worktreePath: "/srv/handfish", repo: "owner/repo", branch: "feat/live", state: "running",
                totals: { durationMs: 30_000, tokens: null, openFindings: 0, resolvedFindings: 0 },
                updatedAt: "2026-12-09T00:00:00.000Z",
                steps: [{
                  key: "rev-1#2", caseId: "rev-1", role: "reviewer", kind: "review", label: "审查 R2", round: 2,
                  agent: "claude", model: "claude-opus", effort: "high", family: "anthropic",
                  startedAt: "2026-12-09T00:00:00.000Z", endedAt: null, durationMs: 30_000, tokens: null,
                  verdict: "running", conclusion: "RUNNING", summary: null,
                  trigger: { kind: "manual", ruleIndex: null, reason: "", headSha: null },
                  findings: [], raised: [], resolved: [], resolvedCount: 0, rulings: [], sessionId: null, terminalHandle: null,
                  sessionAlive: true, sessionResumable: false,
                }],
              }],
            },
          },
          cliMissing: false,
        };
      });

      const mock = createMockWorkerOrca({
        supportedMethods: new Set(["statusBar.update", "workspace.list", "workspace.readContext"]),
        workspaces: [
          { id: "ws::local", path: tmpDir, hostId: "local" },
          { id: "ws::gcp", path: "/srv/handfish", hostId: "env:Gcp" },
        ],
        activeWorkspaceId: "ws::local",
        onHostCall: (method) => {
          if (method === "workspace.readContext") {
            return { workspaceId: "ws::local", branch: "feat/live", displayName: "🔦 Feat live review", terminals: [] };
          }
          return undefined;
        },
      });
      createPluginWorker({
        v1DbPath: dbPath,
        discoverHosts: async () => ({
          hosts: [
            { hostId: "local", label: "本地", kind: "local" },
            { hostId: "env:Gcp", label: "Gcp", kind: "environment", envName: "Gcp" },
          ],
        }),
        remoteOps: { runRemote, listRepos: async () => [{ path: "/srv/handfish", name: "owlgate", hasOverride: false }] },
      })(mock.api);
      await vi.advanceTimersByTimeAsync(20);

      // 1. workspace.readContext strips managed prefix from displayName
      const wsHost = (await mock.handlers.get("v1.workspaceHost")!({})) as { displayName?: string };
      expect(wsHost.displayName).toBe("Feat live review");

      // 2. Local v1.worktreeBadge.set persists style & enabled in snapshot
      const localSet = (await mock.handlers.get("v1.worktreeBadge.set")!({ hostId: "local", enabled: true, style: "minimal" })) as { ok: boolean; snapshot?: V1PanelSnapshot };
      expect(localSet.ok).toBe(true);
      expect(localSet.snapshot?.worktreeBadge).toEqual({ enabled: true, style: "minimal" });

      // 3. Paired remote agent.status.changed with statusBar.update supported triggers throttled background refresh
      await mock.handlers.get("v1.activeHost.set")!({ hostId: "env:Gcp" });
      runRemote.mockClear();
      mock.events.get("agent.status.changed")!({ workspaceId: "ws::gcp", state: "working", sessionId: "s1", terminalId: "t1" });
      await vi.advanceTimersByTimeAsync(600);
      expect(runRemote).toHaveBeenCalledTimes(1);
      const lastSb = mock.hostCalls.filter((c) => c.method === "statusBar.update").at(-1)?.params;
      expect(lastSb).toMatchObject({ text: "OwlGate · Reviewing R2 · Delegated", tone: "neutral" });

      // Rapid second event within 5s cooldown does NOT fire another remote RPC
      mock.events.get("agent.status.changed")!({ workspaceId: "ws::gcp", state: "done", sessionId: "s1", terminalId: "t1" });
      await vi.advanceTimersByTimeAsync(600);
      expect(runRemote).toHaveBeenCalledTimes(1);

      // 4. Remote v1.worktreeBadge.set forwards to `owlgate badge set`
      const remoteSet = (await mock.handlers.get("v1.worktreeBadge.set")!({ hostId: "env:Gcp", enabled: false, style: "minimal" })) as { ok: boolean; snapshot?: V1PanelSnapshot };
      expect(remoteSet.ok).toBe(true);
      expect(remoteSet.snapshot?.worktreeBadge).toEqual({ enabled: false, style: "minimal" });
      expect(runRemote).toHaveBeenCalledWith("Gcp", ["badge", "set", "--enabled", "off", "--style", "minimal"]);
    } finally {
      vi.useRealTimers();
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("[F5] coalesces trailing paired background statusBar refresh across cooldown, in-flight completion, and activeHost switch", async () => {
    vi.useFakeTimers();
    const tmpDir = mkdtempSync(join(tmpdir(), "owlgate-badge-f5-"));
    try {
      const dbPath = join(tmpDir, "v1.sqlite");
      type RemoteStage = "running" | "idle" | "human";
      let remoteStage: RemoteStage = "running";
      let releaseBlockedFetch: (() => void) | null = null;
      let holdNextStatusFetch = false;

      const makeRemoteStatus = (stage: RemoteStage) => ({
        ok: true,
        output: {
          schema_version: 1 as const, ok: true, command: "status", protocol_version: 1,
          data: {
            cliVersion: "3.1.0", presence: "active", paused: false,
            worktreeBadge: { enabled: true, style: "emoji" },
            pipelines: stage === "idle"
              ? []
              : [{
                worktreePath: "/srv/handfish", repo: "owner/repo", branch: "feat/live",
                state: stage === "human" ? "human" : "running",
                totals: { durationMs: 20_000, tokens: null, openFindings: 0, resolvedFindings: 0 },
                updatedAt: "2026-12-09T00:00:00.000Z",
                steps: [{
                  key: "rev-1#2", caseId: "rev-1", role: "reviewer", kind: "review", label: "审查 R2", round: 2,
                  agent: "claude", model: "claude-opus", effort: "high", family: "anthropic",
                  startedAt: "2026-12-09T00:00:00.000Z", endedAt: stage === "human" ? "2026-12-09T00:00:20.000Z" : null,
                  durationMs: 20_000, tokens: null,
                  verdict: stage === "human" ? "human" : "running",
                  conclusion: stage === "human" ? "ESCALATE_HUMAN" : "RUNNING", summary: null,
                  trigger: { kind: "manual", ruleIndex: null, reason: "", headSha: null },
                  findings: [], raised: [], resolved: [], resolvedCount: 0, rulings: [], sessionId: null, terminalHandle: null,
                  sessionAlive: stage === "running", sessionResumable: false,
                }],
              }],
          },
        },
        cliMissing: false,
      });

      const runRemote = vi.fn(async (_env: string, args: readonly string[]) => {
        if (args[0] === "status" && holdNextStatusFetch) {
          holdNextStatusFetch = false;
          await new Promise<void>((resolve) => { releaseBlockedFetch = resolve; });
        }
        return makeRemoteStatus(remoteStage);
      });

      const mock = createMockWorkerOrca({
        supportedMethods: new Set(["statusBar.update", "workspace.list", "workspace.readContext"]),
        workspaces: [
          { id: "ws::local", path: tmpDir, hostId: "local" },
          { id: "ws::gcp", path: "/srv/handfish", hostId: "env:Gcp" },
        ],
        activeWorkspaceId: "ws::local",
      });
      createPluginWorker({
        v1DbPath: dbPath,
        discoverHosts: async () => ({
          hosts: [
            { hostId: "local", label: "本地", kind: "local" },
            { hostId: "env:Gcp", label: "Gcp", kind: "environment", envName: "Gcp" },
          ],
        }),
        remoteOps: { runRemote, listRepos: async () => [{ path: "/srv/handfish", name: "owlgate", hasOverride: false }] },
      })(mock.api);
      await vi.advanceTimersByTimeAsync(20);
      await mock.handlers.get("v1.activeHost.set")!({ hostId: "env:Gcp" });
      runRemote.mockClear();

      // (a) `working` fetches running state; `done` arrives 2s later (inside 5s cooldown) with no further events -> trailing refresh fires after cooldown
      remoteStage = "running";
      mock.events.get("agent.status.changed")!({ workspaceId: "ws::gcp", state: "working", sessionId: "s1", terminalId: "t1" });
      await vi.advanceTimersByTimeAsync(600);
      expect(runRemote).toHaveBeenCalledTimes(1);
      expect(mock.hostCalls.filter((c) => c.method === "statusBar.update").at(-1)?.params).toMatchObject({ text: "OwlGate · Reviewing R2" });

      remoteStage = "idle";
      await vi.advanceTimersByTimeAsync(2_000);
      mock.events.get("agent.status.changed")!({ workspaceId: "ws::gcp", state: "done", sessionId: "s1", terminalId: "t1" });
      await vi.advanceTimersByTimeAsync(600);
      // Still inside 5s cooldown -> no immediate second RPC yet
      expect(runRemote).toHaveBeenCalledTimes(1);

      // Advance past remaining cooldown -> trailing refresh fires and clears stale running status
      await vi.advanceTimersByTimeAsync(3_000);
      expect(runRemote).toHaveBeenCalledTimes(2);
      expect(mock.hostCalls.filter((c) => c.method === "statusBar.update").at(-1)?.params).toMatchObject({ text: "OwlGate" });

      // (b) `blocked` arrives while a status fetch is in-flight -> trailing refresh runs after in-flight finishes + cooldown
      await vi.advanceTimersByTimeAsync(6_000);
      remoteStage = "running";
      holdNextStatusFetch = true;
      mock.events.get("agent.status.changed")!({ workspaceId: "ws::gcp", state: "working", sessionId: "s2", terminalId: "t2" });
      await vi.advanceTimersByTimeAsync(600);
      expect(runRemote).toHaveBeenCalledTimes(3);

      // While fetch #3 is in-flight, agent becomes blocked (human)
      remoteStage = "human";
      mock.events.get("agent.status.changed")!({ workspaceId: "ws::gcp", state: "blocked", sessionId: "s2", terminalId: "t2" });
      await vi.advanceTimersByTimeAsync(600);
      expect(runRemote).toHaveBeenCalledTimes(3);

      // Resolve fetch #3 and advance past 5s cooldown -> trailing refresh #4 fetches human state
      releaseBlockedFetch!();
      await vi.advanceTimersByTimeAsync(5_500);
      expect(runRemote).toHaveBeenCalledTimes(4);
      expect(mock.hostCalls.filter((c) => c.method === "statusBar.update").at(-1)?.params).toMatchObject({ text: "OwlGate · Human" });

      // (c) Pending trailing refresh is cancelled if activeHostId switches away from env:Gcp
      mock.events.get("agent.status.changed")!({ workspaceId: "ws::gcp", state: "done", sessionId: "s2", terminalId: "t2" });
      await vi.advanceTimersByTimeAsync(600);
      expect(runRemote).toHaveBeenCalledTimes(4);
      await mock.handlers.get("v1.activeHost.set")!({ hostId: "local" });
      await vi.advanceTimersByTimeAsync(6_000);
      expect(runRemote).toHaveBeenCalledTimes(4);
    } finally {
      vi.useRealTimers();
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
