import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { OrcaApiVersion, OrcaWorkerApi } from "orca/worker";
import { afterEach, describe, expect, it, vi } from "vitest";
import { deriveStatusBarUpdate } from "../helpers/status-bar.js";
import { hasHostMethod, supportsHostApiMinor } from "../../src/apps/plugin/host-rpc.js";
import { normalizeFindingPathForEditor } from "../../src/apps/plugin/editor-path.js";
import { m } from "../../src/apps/plugin/i18n/index.js";
import { clearOrcaEnvCaches } from "../../src/apps/plugin/hosts/connections.js";
import { resolvePairedEnvViaHostApi } from "../../src/apps/plugin/hosts/workspaces.js";
import { type HostApiBridge } from "../../src/apps/plugin/hosts/types.js";
import type { V1DiagnosticsListResponse, V1JumpResult, V1OpenFileResponse } from "../../src/apps/plugin/views/replies.js";
import type { V1PanelSnapshot } from "../../src/apps/plugin/views/snapshot.js";
import type { WorktreePipelineView } from "../../src/kernel/pipeline/types.js";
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

describe("workspace focus without an open panel", () => {
  const status = (repoRoot: string, delegated: boolean) => {
    const presence = delegated ? "resting" : "online";
    return { cliVersion: "5.4.15", repoRoot, presence, delegation: { presence, route: delegated ? "script_resting" : "default_online" }, paused: false, pipelines: [] };
  };
  async function setup(follow = true) {
    const storage = new Map<string, unknown>([["activeHost", "env:B"], ["followWorkspace", follow], ["locale:v1", { preference: "en" }]]);
    const workspaces = [["A", "/Alpha"], ["B", "/Beta"], ["A", "/Beta"]].map(([name, path]) => ({ id: name + "::" + path, path: path!, hostId: "env:" + name }));
    let current = workspaces[1], fail: boolean | "missing" = false, now = Date.now();
    const mock = createMockWorkerOrca({
      storage, workspaces, supportedMethods: new Set(["workspace.readContext", "workspace.list", "statusBar.update"]),
      onHostCall: (method) => {
        if (method !== "workspace.readContext") return;
        if (!current) throw new Error("timeout");
        return { workspaceId: current.id };
      },
    });
    const calls: string[][] = [], waits: Promise<void>[] = [];
    createPluginWorker({
      v1DbPath: ":memory:", now: () => now, agentDebounceMs: 1,
      discoverHosts: async () => ({ hosts: ["A", "B"].map((envName) => ({ hostId: "env:" + envName, kind: "environment", label: envName, envName })) }),
      remoteOps: {
        listRepos: async () => ["/Alpha", "/Beta"].map((path) => ({ path, name: path.slice(1), hasOverride: false })),
        runRemote: async (host, args) => {
          const repoRoot = args[args.indexOf("--repo-root") + 1]!;
          calls.push([host, args[0]!, repoRoot]);
          await waits.shift();
          if (fail) return { ok: false, output: null, error: "timeout", cliMissing: fail === "missing" };
          const data = status(repoRoot, repoRoot === "/Alpha");
          return { ok: true, output: { schema_version: 1, ok: true, command: "status", protocol_version: 1, data }, cliMissing: false };
        },
      },
    })(mock.api);
    const snapshot = mock.handlers.get("v1.snapshot")!;
    for (const { hostId, path } of workspaces.slice(0, 2)) await snapshot({ hostId, repoRoot: path });
    calls.length = 0;
    const bar = () => mock.hostCalls.filter((c) => c.method === "statusBar.update").at(-1)?.params?.["text"];
    const move = async (index: number) => {
      current = workspaces[index];
      await mock.events.get("workspace.changed")!({ context: { workspaceId: current?.id } });
    };
    const check = async (index: number, expected: string) => {
      const { hostId, path } = workspaces[index]!;
      expect(bar()).toBe("OwlGate · " + expected);
      expect(await snapshot({ cachedOnly: true })).toMatchObject({ hostId, repoRoot: path, hostError: null });
      expect(storage.get("activeHost")).toBe(hostId);
    };
    return { move, check, bar, calls, waits, storage, fail: (value: boolean | "missing" = true) => { fail = value; }, mock,
      advance: (ms: number) => { now += ms; }, resolve: (index: number) => { current = workspaces[index]; } };
  }

  it("selects each paired host and reads the new repository even with a fresh host cache", async () => {
    const { move, check, calls } = await setup();
    for (const i of [0, 1, 0, 2]) {
      await move(i);
      await check(i, i === 0 ? "Delegated" : "Not delegated");
    }
    expect(calls).toEqual([["A", "status", "/Alpha"], ["B", "status", "/Beta"], ["A", "status", "/Alpha"], ["A", "status", "/Beta"]]);
  });

  it("does not move a pinned host or change its repository after a failed lookup", async () => {
    const { move, check, calls } = await setup(false);
    for (const i of [0, -1, 2]) {
      await move(i);
      await check(1, "Not delegated");
    }
    expect(calls).toEqual([]);
  });

  it("honors a pin made during a read and follows again after the stored switch changes", async () => {
    const { move, check, storage, mock, calls, waits } = await setup();
    const late = Promise.withResolvers<void>();
    waits.push(late.promise);
    const first = move(0);
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    storage.set("followWorkspace", false);
    await mock.handlers.get("v1.activeHost.set")!({ hostId: "env:B", repoRoot: "/Beta", followWorkspace: false });
    late.resolve();
    await first;
    await move(2);
    await check(1, "Not delegated");
    storage.set("followWorkspace", true);
    await move(0);
    await mock.handlers.get("v1.snapshot")!({ hostId: "env:B", repoRoot: "/Beta", force: true, isProbe: true });
    await check(0, "Delegated");
    expect(calls).toEqual([["A", "status", "/Alpha"], ["A", "status", "/Alpha"], ["B", "status", "/Beta"]]);
  });

  it("keeps the newest A after A → B → A, including late successes and failures", async () => {
    const { move, check, calls, waits, bar, fail, mock } = await setup();
    const first = Promise.withResolvers<void>(), second = Promise.withResolvers<void>();
    waits.push(first.promise, second.promise);
    const a = move(0);
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    expect(bar()).not.toMatch(/delegated/i);
    const b = move(1);
    await vi.waitFor(() => expect(calls).toHaveLength(2));
    expect(bar()).not.toMatch(/delegated/i);
    await move(0);
    await check(0, "Delegated");
    second.resolve();
    await b;
    fail();
    first.resolve();
    await a;
    await check(0, "Delegated");
    expect(calls).toEqual([["A", "status", "/Alpha"], ["B", "status", "/Beta"], ["A", "status", "/Alpha"]]);
    expect(mock.posted.filter(({ event }) => event === "v1.snapshot.updated").map(({ payload }) => (payload as V1PanelSnapshot).repoRoot)).toEqual(["/Alpha"]);
  });

  it.each([true, false])("separates A → B → A through the paired Host API (first success %s)", async (ok) => {
    const workspaces = ["Alpha", "Beta"].map((name) => ({ id: "ws-" + name, path: "/" + name, hostId: "runtime:rt-" + name }));
    const storage = new Map<string, unknown>([["activeHost", "env:Beta"], ["locale:v1", { preference: "en" }]]);
    const first = Promise.withResolvers<void>(), started = Promise.withResolvers<void>(), commands: string[] = [];
    const lines = new Map<string, string[]>();
    let current = workspaces[1]!;
    const mock = createMockWorkerOrca({
      workspaces, storage, supportedMethods: new Set(["workspace.list", "workspace.readContext", "statusBar.update", "terminal.create", "terminal.sendText", "terminal.read", "terminal.close"]),
      onHostCall: async (method, params) => {
        if (method === "workspace.readContext") return { workspaceId: current.id };
        const terminalId = String(params?.["terminalId"] ?? params?.["workspaceId"]);
        if (method === "terminal.create" || method === "terminal.sendText") {
          const cmd = String(params?.["command"] ?? params?.["text"] ?? ""), nonce = /-BEGIN-(?:GZ)?B64:([0-9a-f]+)/.exec(cmd)?.[1];
          if (!cmd) return { terminalId };
          const repoRoot = terminalId === "ws-Alpha" ? "/Alpha" : "/Beta", isFirst = commands.length === 0;
          commands.push(repoRoot);
          const data = status(repoRoot, !isFirst && repoRoot === "/Alpha");
          const answer = { schema_version: 1, ok: !isFirst || ok, command: "status", protocol_version: 1, data, ...(!ok && isFirst ? { error: "timeout" } : {}) };
          lines.set(terminalId, ["@@OG-BEGIN-B64:" + nonce, Buffer.from(JSON.stringify(answer)).toString("base64"), "@@OG-END:" + nonce + " 0"]);
          return { terminalId, accepted: true };
        }
        if (method === "terminal.read") {
          if (commands.length === 1) { started.resolve(); await first.promise; }
          return { lines: lines.get(terminalId), truncated: false };
        }
        if (method === "terminal.close") return { closed: true };
        return undefined;
      },
    });
    createPluginWorker({
      v1DbPath: ":memory:",
      discoverHosts: async () => ({ hosts: ["Alpha", "Beta"].map((envName) => ({ hostId: "env:" + envName, kind: "environment", label: envName, envName, runtimeId: "rt-" + envName, platform: "linux" })) }),
      remoteOps: { listRepos: async (name) => [{ path: "/" + name, name, hasOverride: false }] },
    })(mock.api);
    const move = (index: number) => {
      current = workspaces[index]!;
      return mock.events.get("workspace.changed")!({ context: { workspaceId: current.id } });
    };
    const previous = move(0);
    await started.promise;
    await move(1);
    const latest = move(0);
    await vi.waitFor(() => expect(storage.get("activeHost")).toBe("env:Alpha"));
    const read = mock.handlers.get("v1.snapshot")!({ hostId: "env:Alpha", repoRoot: "/Alpha", exactRepo: true });
    first.resolve();
    await Promise.all([previous, latest, read]);
    expect(commands).toEqual(["/Alpha", "/Beta", "/Alpha"]);
    expect(mock.hostCalls.filter((c) => c.method === "statusBar.update").at(-1)?.params?.["text"]).toBe("OwlGate · Delegated");
    expect(await mock.handlers.get("v1.snapshot")!({ cachedOnly: true })).toMatchObject({ hostId: "env:Alpha", repoRoot: "/Alpha", presence: "resting" });
    expect(mock.posted.filter((p) => p.event === "v1.snapshot.updated" && (p.payload as V1PanelSnapshot).hostId === "env:Alpha")).toHaveLength(1);
  });

  it("recovers a failed lookup on panel open without another workspace event", async () => {
    const { move, check, resolve, mock, bar } = await setup();
    await move(-1);
    expect(bar()).not.toMatch(/delegated/i);
    resolve(0);
    const target = await mock.handlers.get("v1.workspaceHost")!() as { hostId: string; repoRoot: string };
    await mock.handlers.get("v1.snapshot")!({ hostId: target.hostId, repoRoot: target.repoRoot, exactRepo: true });
    await check(0, "Delegated");
  });

  it("keeps a pin on the chosen repository when an agent event refreshes the same host", async () => {
    const { move, check, storage, mock, calls } = await setup();
    await move(0);
    storage.set("followWorkspace", false);
    await mock.handlers.get("v1.activeHost.set")!({ hostId: "env:A", repoRoot: "/Alpha", followWorkspace: false });
    await move(2);
    await mock.events.get("agent.status.changed")!({ state: "done", workspaceId: "A::/Beta" });
    await vi.waitFor(() => expect(calls).toHaveLength(2));
    await check(0, "Delegated");
    expect(calls[1]).toEqual(["A", "status", "/Alpha"]);
  });

  it("reuses repeated focus and keeps failures above warm entries until recovery", async () => {
    const { move, check, advance, mock, calls, bar, fail } = await setup();
    await move(0);
    await move(0);
    expect(calls).toHaveLength(1);
    await move(2);
    fail();
    await move(0);
    await move(0);
    const ask = mock.handlers.get("v1.snapshot")!;
    for (const cachedOnly of [true, false]) {
      expect(await ask({ hostId: "env:A", repoRoot: "/Alpha", cachedOnly, maxAgeMs: 45_000, exactRepo: true })).toMatchObject({ dataStale: true });
      expect(bar()).not.toMatch(/delegated/i);
    }
    expect(calls).toHaveLength(3);
    fail(false);
    advance(11_000);
    await move(0);
    await check(0, "Delegated");
    expect(calls).toHaveLength(4);
  });

  it("keeps a missing CLI above older warm snapshots and allows a later recovery", async () => {
    const { move, check, mock, bar, fail } = await setup();
    await move(0);
    await move(2);
    fail("missing");
    await move(0);
    const ask = mock.handlers.get("v1.snapshot")!;
    for (const cachedOnly of [true, false]) {
      expect(await ask({ hostId: "env:A", repoRoot: "/Alpha", cachedOnly, maxAgeMs: 45_000, exactRepo: true })).toMatchObject({ cliMissing: true });
      expect(bar()).not.toMatch(/delegated/i);
    }
    fail(false);
    await move(0);
    await check(0, "Delegated");
  });

  it.each([true, "missing"] as const)("keeps Alpha expired after Beta alone recovers (%s)", async (failure) => {
    const { move, check, mock, calls, fail, advance } = await setup();
    await move(0);
    await move(2);
    fail(failure);
    await move(0);
    fail(false);
    if (failure === true) advance(11_000);
    await move(2);
    await check(2, "Not delegated");
    const ask = mock.handlers.get("v1.snapshot")!;
    const alpha = { hostId: "env:A", repoRoot: "/Alpha" };
    expect(await ask({ ...alpha, cachedOnly: true })).toMatchObject({ ...alpha, dataStale: true });
    expect(calls).toHaveLength(4);
    expect(await ask({ ...alpha, exactRepo: true, maxAgeMs: 45_000 })).toMatchObject({ ...alpha, presence: "resting" });
    expect(calls.at(-1)).toEqual(["A", "status", "/Alpha"]);
    expect(calls).toHaveLength(5);
    await check(0, "Delegated");
  });

  it("hides the old lease on a missing workspace or failed status reply", async () => {
    const { move, calls, bar, fail, storage } = await setup();
    await move(0);
    await move(-1);
    expect(bar()).not.toMatch(/delegated/i);
    fail();
    await move(2);
    expect(bar()).not.toMatch(/delegated/i);
    expect(storage.get("activeHost")).toBe("env:A");
    expect(calls).toEqual([["A", "status", "/Alpha"], ["A", "status", "/Beta"]]);
  });
});

describe("host-capabilities pure helpers", () => {
  it("evaluates hasHostMethod with defaultIfMissing semantics", () => {
    expect(hasHostMethod(null, "workspace.list")).toBe(false);
    expect(hasHostMethod({}, "workspace.list")).toBe(true);
    expect(hasHostMethod({}, "statusBar.update", { defaultIfMissing: false })).toBe(false);
    expect(hasHostMethod({ has: (m: string) => m === "editor.open" }, "editor.open")).toBe(true);
    expect(hasHostMethod({ has: (m: string) => m === "editor.open" }, "statusBar.update")).toBe(false);
  });

  it("evaluates supportsHostApiMinor across major/minor versions and missing api", () => {
    expect(supportsHostApiMinor(undefined, 10)).toBe(true);
    expect(supportsHostApiMinor({ major: 1, minor: 9 }, 10)).toBe(false);
    expect(supportsHostApiMinor({ major: 1, minor: 10 }, 10)).toBe(true);
    expect(supportsHostApiMinor({ major: 1, minor: 12 }, 10)).toBe(true);
    expect(supportsHostApiMinor({ major: 2, minor: 0 }, 10)).toBe(true);
  });

  it("maps snapshot states to statusBar.update payloads with delegation priority and tooltip gate summaries", () => {
    expect(deriveStatusBarUpdate(null)).toEqual({
      id: "owlgate",
      icon: "gauge",
      text: "OwlGate",
      tone: "neutral",
      tooltip: "OwlGate: click to toggle sidebar",
    });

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

    expect(
      deriveStatusBarUpdate(
        makeSnap({
          dataStale: true,
          pipelines: [makePipe("/repo/a", "human")],
        }),
      ),
    ).toMatchObject({ text: "OwlGate · Cached", tone: "neutral" });

    expect(
      deriveStatusBarUpdate(
        makeSnap({
          hostId: "env:Gcp",
          hosts: [
            { hostId: "local", label: "本地", kind: "local", reachable: true, stale: false },
            { hostId: "env:Gcp", label: "Gcp", kind: "environment", reachable: false, stale: true, errorMessage: "relay_disconnected" },
          ],
          dataStale: false,
          pipelines: [makePipe("/repo/a", "running")],
        }),
      ),
    ).toMatchObject({ text: "OwlGate · Offline", tone: "warning" });

    expect(
      deriveStatusBarUpdate(
        makeSnap({
          paused: true,
          presence: "resting",
          pipelines: [makePipe("/repo/a", "human"), makePipe("/repo/b", "running")],
        }),
      ),
    ).toMatchObject({
      text: "OwlGate · Paused",
      tone: "warning",
      tooltip: expect.stringContaining("1 running · 1 human"),
    });

    expect(
      deriveStatusBarUpdate(
        makeSnap({
          pipelines: [makePipe("/repo/a", "human"), makePipe("/repo/b", "human")],
        }),
      ),
    ).toMatchObject({
      text: "OwlGate · 2 waiting for you",
      tone: "neutral",
      tooltip: expect.stringContaining("2 human"),
    });

    expect(
      deriveStatusBarUpdate(
        makeSnap({
          presence: "resting",
          pipelines: [makePipe("/repo/a", "running")],
        }),
      ),
    ).toMatchObject({
      text: "OwlGate · Delegated",
      tone: "success",
      tooltip: expect.stringContaining("1 running"),
    });

    expect(
      deriveStatusBarUpdate(
        makeSnap({
          presence: "resting",
          refreshedAt: "2026-12-09T00:00:00.000Z",
          delegation: {
            presence: "resting",
            route: "lease",
            enabled: true,
            activeLease: {
              leaseId: "lease-1",
              scopeType: "global",
              repo: null,
              maxDecisions: 5,
              usedDecisions: 1,
              grantedAt: "2026-12-09T00:00:00.000Z",
              expiresAt: "2026-12-09T02:30:00.000Z",
            },
            remainingLeaseMs: 2.5 * 3_600_000,
            remainingBudget: 4,
          },
          pipelines: [makePipe("/repo/handfish", "running")],
        }),
        "/repo/handfish",
        "zh-CN",
      ),
    ).toMatchObject({
      text: m.statusbar_delegated_rem({ rem: "2h30m" }, { locale: "zh-CN" }),
      tone: "success",
      tooltip: expect.stringContaining("还能替你定 4/5 件"),
    });

    expect(
      deriveStatusBarUpdate(makeSnap({ paused: true, presence: "resting" })),
    ).toMatchObject({ text: "OwlGate · Paused", tone: "warning" });

    expect(
      deriveStatusBarUpdate(makeSnap({ presence: "resting" })),
    ).toMatchObject({ text: "OwlGate · Delegated", tone: "success" });

    expect(deriveStatusBarUpdate(makeSnap())).toMatchObject({
      text: "OwlGate · Not delegated",
      tone: "neutral",
    });
  });

  it("sanitizes finding file paths and blocks traversal / out-of-worktree / control chars", () => {
    expect(normalizeFindingPathForEditor("/repo/wt", "src/apps/plugin/panel.tsx")).toBe("src/apps/plugin/panel.tsx");
    expect(normalizeFindingPathForEditor("/repo/wt", ".\\src//foo\\..\\bar.ts")).toBe("src/bar.ts");
    expect(normalizeFindingPathForEditor("/repo/wt", "/repo/wt/src/a.ts")).toBe("src/a.ts");
    expect(normalizeFindingPathForEditor("C:\\repo\\wt", "c:\\repo\\wt\\src\\App.tsx")).toBe("src/App.tsx");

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
      expect(statusCalls().at(-1)?.params).toMatchObject({ id: "owlgate", text: "OwlGate · Not delegated", tone: "neutral" });

      const countBefore = statusCalls().length;
      await mock.handlers.get("v1.snapshot")!({ hostId: "local", repoRoot: tmpDir, force: true });
      expect(statusCalls().length).toBe(countBefore);

      await mock.handlers.get("v1.pause.set")!({ hostId: "local", paused: true });
      expect(statusCalls().at(-1)?.params).toMatchObject({ text: "OwlGate · Paused", tone: "warning" });

      await mock.handlers.get("v1.delegation.grantLease")!({ hostId: "local", scopeType: "global", forDuration: "2h" });
      expect(statusCalls().at(-1)?.params).toMatchObject({ text: "OwlGate · Paused", tone: "warning" });

      await mock.handlers.get("v1.pause.set")!({ hostId: "local", paused: false });
      expect(statusCalls().at(-1)?.params).toMatchObject({ text: "OwlGate · Delegated · 2h", tone: "success" });

      await mock.handlers.get("v1.activeHost.set")!({ hostId: "env:Gcp" });
      expect(statusCalls().at(-1)?.params).toMatchObject({ text: "OwlGate", tone: "neutral" });

      failStatusBar = true;
      const snap = (await mock.handlers.get("v1.snapshot")!({ hostId: "local", repoRoot: tmpDir, force: true })) as V1PanelSnapshot;
      expect(snap.hostId).toBe("local");
      expect(snap.presence).toBe("resting");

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

      mock.events.get("agent.status.changed")!({
        workspaceId: "ws::gcp",
        workspaceListId: "ws::gcp",
        state: "working",
        sessionId: "sess-1",
        terminalId: "term-gcp-99",
      });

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
            activeHostId: "env:Gcp",
            workspaceId: "ws::gcp",
            workspaceListId: "ws::gcp",
            state: "working",
            terminalId: "term-gcp-99",
            sessionId: "sess-1",
          },
        },
      ]);

      mock.hostCalls.length = 0;
      const jumpGcp = (await mock.handlers.get("v1.jump")!({
        hostId: "env:Gcp",
        worktreePath: "/srv/app",
        sessionId: "sess-1",
        running: true,
      })) as V1JumpResult;
      expect(jumpGcp).toEqual({ ok: true, mode: "focused" });
      expect(mock.hostCalls.some((c) => c.method === "terminal.focus" && c.params?.["terminalId"] === "term-gcp-99")).toBe(true);

      mock.hostCalls.length = 0;
      await mock.handlers.get("v1.jump")!({
        hostId: "env:Gcp",
        worktreePath: "/srv/app",
        sessionId: "sess-local-only",
        running: true,
      });
      expect(mock.hostCalls.some((c) => c.method === "terminal.focus" && c.params?.["terminalId"] === "term-local-1")).toBe(false);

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
      mock.events.get("workspace.created")!({ workspaceId: "ws::new", path: newPath, hostId: "local" });
      mock.events.get("workspace.removed")!({ workspaceId: "ws::existing", hostId: "local" });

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

      callOrder.length = 0;
      await mock.events.get("workspace.changed")!({ context: { workspaceId: "ws::a", branch: "main", displayName: "a", terminals: [] } });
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

      mock.hostCalls.length = 0;
      const travRes = (await mock.handlers.get("v1.openFile")!({
        worktreePath: wsDir,
        file: "../outside.ts",
        line: 1,
      })) as V1OpenFileResponse;
      expect(travRes.ok).toBe(false);
      expect(mock.hostCalls.some((c) => c.method === "editor.open")).toBe(false);

      const missingWs = (await mock.handlers.get("v1.openFile")!({
        worktreePath: join(tmpDir, "untracked-wt"),
        file: "src/a.ts",
      })) as V1OpenFileResponse;
      expect(missingWs.ok).toBe(false);
      expect(missingWs.message).toContain("workspace");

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

      const calls19 = await runWith({ major: 1, minor: 9 }, new Set(["workspace.list", "agents.list"]));
      expect(calls19).toHaveLength(1);
      expect(calls19[0]?.params).toEqual({});

      const calls110 = await runWith({ major: 1, minor: 10 }, new Set(["workspace.list", "agents.list"]));
      expect(calls110).toHaveLength(1);
      expect(calls110[0]?.params).toEqual({ workspaceId: "ws::repo" });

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

      mock.hostCalls.length = 0;
      await mock.handlers.get("v1.jump")!({
        hostId: "local",
        worktreePath: sharedPath,
        sessionId: "missing-sess",
        running: false,
      });
      expect(mock.hostCalls.filter((c) => c.method === "workspace.open").map((c) => c.params)).toEqual([{ workspaceId: "ws::local" }]);

      mock.setWorkspaces([{ id: "ws::remote", path: sharedPath, hostId: "runtime:paired" }]);
      mock.events.get("workspace.removed")!({ workspaceId: "ws::local", hostId: "local" });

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

  it.each(["working", "waiting"])("handles v1.worktreeBadge.set, strips managed prefixes on workspaceHost displayName, and throttles paired background statusBar refresh for %s", async (state) => {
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

      const wsHost = (await mock.handlers.get("v1.workspaceHost")!({})) as { displayName?: string };
      expect(wsHost.displayName).toBe("Feat live review");

      const localSet = (await mock.handlers.get("v1.worktreeBadge.set")!({ hostId: "local", enabled: true, style: "minimal" })) as { ok: boolean; snapshot?: V1PanelSnapshot };
      expect(localSet.ok).toBe(true);
      expect(localSet.snapshot?.worktreeBadge).toEqual({ enabled: true, style: "minimal" });

      await mock.handlers.get("v1.activeHost.set")!({ hostId: "env:Gcp" });
      runRemote.mockClear();
      mock.events.get("agent.status.changed")!({ workspaceId: "ws::gcp", state, sessionId: "s1", terminalId: "t1" });
      await vi.advanceTimersByTimeAsync(600);
      expect(runRemote).toHaveBeenCalledTimes(1);
      const lastSb = mock.hostCalls.filter((c) => c.method === "statusBar.update").at(-1)?.params;
      expect(lastSb).toMatchObject({ text: "OwlGate · Delegated", tone: "success", tooltip: expect.stringContaining("1 running") });

      mock.events.get("agent.status.changed")!({ workspaceId: "ws::gcp", state: "done", sessionId: "s1", terminalId: "t1" });
      await vi.advanceTimersByTimeAsync(600);
      expect(runRemote).toHaveBeenCalledTimes(1);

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

      remoteStage = "running";
      mock.events.get("agent.status.changed")!({ workspaceId: "ws::gcp", state: "working", sessionId: "s1", terminalId: "t1" });
      await vi.advanceTimersByTimeAsync(600);
      expect(runRemote).toHaveBeenCalledTimes(1);
      expect(mock.hostCalls.filter((c) => c.method === "statusBar.update").at(-1)?.params).toMatchObject({
        text: "OwlGate · Not delegated",
        tone: "neutral",
        tooltip: expect.stringContaining("1 running"),
      });

      remoteStage = "idle";
      await vi.advanceTimersByTimeAsync(2_000);
      mock.events.get("agent.status.changed")!({ workspaceId: "ws::gcp", state: "done", sessionId: "s1", terminalId: "t1" });
      await vi.advanceTimersByTimeAsync(600);
      expect(runRemote).toHaveBeenCalledTimes(1);

      await vi.advanceTimersByTimeAsync(3_000);
      expect(runRemote).toHaveBeenCalledTimes(2);
      const idleSb = mock.hostCalls.filter((c) => c.method === "statusBar.update").at(-1)?.params;
      expect(idleSb).toMatchObject({ text: "OwlGate · Not delegated", tone: "neutral" });
      expect(String(idleSb?.["tooltip"] ?? "")).not.toContain("Gates:");

      await vi.advanceTimersByTimeAsync(6_000);
      remoteStage = "running";
      holdNextStatusFetch = true;
      mock.events.get("agent.status.changed")!({ workspaceId: "ws::gcp", state: "working", sessionId: "s2", terminalId: "t2" });
      await vi.advanceTimersByTimeAsync(600);
      expect(runRemote).toHaveBeenCalledTimes(3);

      remoteStage = "human";
      mock.events.get("agent.status.changed")!({ workspaceId: "ws::gcp", state: "blocked", sessionId: "s2", terminalId: "t2" });
      await vi.advanceTimersByTimeAsync(600);
      expect(runRemote).toHaveBeenCalledTimes(3);

      releaseBlockedFetch!();
      await vi.advanceTimersByTimeAsync(5_500);
      expect(runRemote).toHaveBeenCalledTimes(4);
      expect(mock.hostCalls.filter((c) => c.method === "statusBar.update").at(-1)?.params).toMatchObject({
        text: "OwlGate · 1 waiting for you",
        tone: "neutral",
        tooltip: expect.stringContaining("1 human"),
      });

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
