import { chmodSync, mkdtempSync, rmSync, unlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { OrcaDisposable, OrcaWorkerApi } from "orca/worker";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  clearDelegationProbeCache,
  runDelegationScriptProbe,
  runDelegationScriptProbeSync,
} from "../../src/adapters/probe/index.js";
import { computeNextStatusBarTick, isDelegationScriptPollingActive, STATUSBAR_SCRIPT_POLL_MS } from "../../src/apps/plugin/status-bar/tick.js";
import { hasConfiguredDelegationScript } from "../../src/apps/plugin/status-bar/delegation.js";
import { m } from "../../src/apps/plugin/i18n/index.js";
import type { PolicySummaryView } from "../../src/apps/plugin/views/policy.js";
import type { V1PanelSnapshot } from "../../src/apps/plugin/views/snapshot.js";
import { createPluginWorker, deactivate } from "../../src/apps/plugin/worker.js";
import {
  collectText,
  flushMicrotasks as flush,
  mountPanel as mountSharedPanel,
  type Disposable,
} from "../plugin/helpers/panel-harness.js";

const BASE_POLICY: PolicySummaryView = {
  source: "global",
  path: "/tmp/global-policy.yaml",
  layers: { global: "/tmp/global-policy.yaml", repo: null },
  hashes: { global: "g-1", repo: null },
  crossFamily: { reviewer: "prefer_cross", oracle: "prefer_cross" },
  review: {
    arbitrate_after: 3,
    max_rounds: 6,
    rotate_after_rounds: 3,
    rotate_after_tokens: 400_000,
    timeout_minutes: 30,
  },
  oracleCandidates: [{ agent: "claude", model: "claude-opus-5-5", effort: "high" }],
  reviewerCandidates: [{ agent: "codex", model: "gpt-6.2-astra", effort: "high" }],
  rules: [{ index: 0, when: "default", then: "review", title: "Default", actionLabel: "Review", actionTone: "success" }],
};

const QW = { start: "23:00", end: "08:30", timezone: "Asia/Shanghai" } as const;

function makeSnap(overrides: Partial<V1PanelSnapshot> = {}): V1PanelSnapshot {
  return {
    hostId: "local",
    hosts: [{ hostId: "local", label: "Local", kind: "local", reachable: true, stale: false }],
    repos: [{ path: "/repo", name: "owlgate", hasOverride: false }],
    repoRoot: "/repo",
    pluginVersion: "4.5.1",
    cliVersion: "4.5.1",
    cliMissing: false,
    cliUpdateAvailable: false,
    presence: "online",
    paused: false,
    pipelines: [],
    policy: BASE_POLICY,
    globalPolicy: BASE_POLICY,
    refreshedAt: "2026-12-14T06:00:00.000Z", // 14:00 +08:00
    ...overrides,
  };
}

function makeWorkerHarness(opts: {
  readonly hostId?: string;
  readonly storage?: Map<string, unknown>;
  readonly statusBars?: Array<Record<string, unknown>>;
  readonly posted?: Array<{ event: string; payload: unknown }>;
  readonly workspacePath?: string;
} = {}) {
  const handlers = new Map<string, (req?: unknown) => Promise<unknown>>();
  const statusBars = opts.statusBars ?? [];
  const posted = opts.posted ?? [];
  const storage = opts.storage ?? new Map<string, unknown>(opts.hostId ? [["activeHost", opts.hostId]] : []);
  const api: OrcaWorkerApi = {
    api: { major: 1, minor: 10 },
    log: () => {},
    host: {
      has: (method) => method === "statusBar.update" || method === "workspace.list" || method === "workspace.readContext",
      call: async (method, params) => {
        if (method === "statusBar.update" && params) statusBars.push(params);
        if (method === "workspace.list") {
          return opts.workspacePath
            ? { workspaces: [{ id: "ws::local", path: opts.workspacePath, hostId: "local" }] }
            : { workspaces: [] };
        }
        if (method === "workspace.readContext") {
          return opts.workspacePath
            ? { workspaceId: "ws::local", branch: "main", displayName: "tmp", terminals: [] }
            : null;
        }
        return null;
      },
    },
    panels: {
      handle: (method, fn) => { handlers.set(method, fn as (req?: unknown) => Promise<unknown>); },
      post: (event, payload) => { posted.push({ event, payload }); },
    },
    hooks: { on: () => {} },
    events: { on: (): OrcaDisposable => ({ dispose: () => {} }) },
    storage: {
      get: async (k) => storage.get(k) ?? null,
      set: async (k, v) => { storage.set(k, v); },
    },
  };
  return { api, handlers, statusBars, posted, storage };
}

function writePolicyWithScript(policyPath: string, scriptPath: string): void {
  writeFileSync(
    policyPath,
    [
      "version: 1",
      "delegation:",
      "  enabled: true",
      `  script: ${JSON.stringify(scriptPath)}`,
      "roles:",
      "  oracle: [{ agent: claude, model: claude-opus-5-5, effort: high }]",
      "  reviewer: [{ agent: codex, model: gpt-6.2-astra, effort: high }]",
      "rules:",
      "  - when: { risk: L2 }",
      "    then: { action: human }",
      "  - default: true",
      "    then: { action: review }",
    ].join("\n") + "\n",
    "utf8",
  );
}

afterEach(async () => {
  await deactivate();
  clearDelegationProbeCache();
  vi.useRealTimers();
});

describe("Gap 1: delegation script tick planning and shared polling predicate", () => {
  it("keeps computeNextStatusBarTick and isDelegationScriptPollingActive aligned across all delegation states", () => {
    const atDayMs = Date.parse("2026-12-14T06:00:00.000Z"); // 14:00 +08:00
    const atNightMs = Date.parse("2026-12-14T16:00:00.000Z"); // 00:00 +08:00 (inside 23:00-08:30)
    const scriptDelay = STATUSBAR_SCRIPT_POLL_MS + 50;

    const cases: ReadonlyArray<{
      readonly name: string;
      readonly snap: V1PanelSnapshot;
      readonly nowMs: number;
      readonly expectedKind: string | null;
      readonly expectedDelay: number | null;
      readonly expectedPolling: boolean;
      readonly expectedConfigured: boolean;
    }> = [
      {
        name: "script_resting active",
        snap: makeSnap({
          presence: "resting",
          delegation: { presence: "resting", route: "script_resting", enabled: true, script: "/tmp/p.mjs" },
        }),
        nowMs: atDayMs,
        expectedKind: "delegated_script",
        expectedDelay: scriptDelay,
        expectedPolling: true,
        expectedConfigured: true,
      },
      {
        name: "script_online active",
        snap: makeSnap({
          delegation: { presence: "online", route: "script_online", enabled: true, script: "/tmp/p.mjs" },
        }),
        nowMs: atDayMs,
        expectedKind: "online_script",
        expectedDelay: scriptDelay,
        expectedPolling: true,
        expectedConfigured: true,
      },
      {
        name: "default_online with configured script",
        snap: makeSnap({
          delegation: { presence: "online", route: "default_online", enabled: true, script: "/tmp/p.mjs" },
        }),
        nowMs: atDayMs,
        expectedKind: "online",
        expectedDelay: scriptDelay,
        expectedPolling: true,
        expectedConfigured: true,
      },
      {
        name: "online_scheduled with configured script caps delay to script poll",
        snap: makeSnap({
          delegation: { presence: "online", route: "default_online", enabled: true, quietWindow: QW, script: "/tmp/p.mjs" },
        }),
        nowMs: atDayMs,
        expectedKind: "online_scheduled",
        expectedDelay: scriptDelay,
        expectedPolling: true,
        expectedConfigured: true,
      },
      {
        name: "quiet_window with configured script keeps minute tick and enables script polling",
        snap: makeSnap({
          presence: "resting",
          delegation: { presence: "resting", route: "quiet_window", enabled: true, quietWindow: QW, script: "/tmp/p.mjs" },
        }),
        nowMs: atNightMs,
        expectedKind: "delegated_quiet_window",
        expectedDelay: 60_050,
        expectedPolling: true,
        expectedConfigured: true,
      },
      {
        name: "active lease shadows configured script",
        snap: makeSnap({
          presence: "resting",
          delegation: {
            presence: "resting",
            route: "lease",
            enabled: true,
            script: "/tmp/p.mjs",
            activeLease: {
              leaseId: "lease-1",
              scopeType: "global",
              repo: null,
              maxDecisions: 5,
              usedDecisions: 0,
              grantedAt: "2026-12-14T05:59:00.000Z",
              expiresAt: "2026-12-14T06:10:00.000Z",
            },
          },
        }),
        nowMs: atDayMs,
        expectedKind: "delegated_lease",
        expectedDelay: 60_050,
        expectedPolling: false,
        expectedConfigured: true,
      },
      {
        name: "online_override shadows configured script",
        snap: makeSnap({
          delegation: {
            presence: "online",
            route: "default_online",
            reasonCode: "online_override",
            onlineOverrideUntil: "2026-12-14T06:02:00.000Z",
            enabled: true,
            script: "/tmp/p.mjs",
          },
        }),
        nowMs: atDayMs,
        expectedKind: "online_override",
        expectedDelay: 120_050,
        expectedPolling: false,
        expectedConfigured: true,
      },
      {
        name: "disabled_in_repo suppresses script polling",
        snap: makeSnap({
          delegation: {
            presence: "online",
            route: "pep_blocked",
            reasonCode: "disabled_in_repo",
            enabled: false,
            script: "/tmp/p.mjs",
          },
        }),
        nowMs: atDayMs,
        expectedKind: "disabled_in_repo",
        expectedDelay: null,
        expectedPolling: false,
        expectedConfigured: false,
      },
      {
        name: "paused suppresses script polling",
        snap: makeSnap({
          paused: true,
          presence: "resting",
          delegation: { presence: "resting", route: "script_resting", enabled: true, script: "/tmp/p.mjs" },
        }),
        nowMs: atDayMs,
        expectedKind: null,
        expectedDelay: null,
        expectedPolling: false,
        expectedConfigured: true,
      },
      {
        name: "idle online without script stays exact null delay",
        snap: makeSnap({
          delegation: { presence: "online", route: "default_online", enabled: true, script: null },
        }),
        nowMs: atDayMs,
        expectedKind: "online",
        expectedDelay: null,
        expectedPolling: false,
        expectedConfigured: false,
      },
      {
        name: "quiet_window without delegation.script stays non-script polling",
        snap: makeSnap({
          presence: "resting",
          delegation: { presence: "resting", route: "quiet_window", enabled: true, quietWindow: QW },
        }),
        nowMs: atNightMs,
        expectedKind: "delegated_quiet_window",
        expectedDelay: 60_050,
        expectedPolling: false,
        expectedConfigured: false,
      },
    ];

    for (const tc of cases) {
      const tick = computeNextStatusBarTick(tc.snap, tc.nowMs);
      expect(tick.kind, tc.name).toBe(tc.expectedKind);
      expect(tick.delayMs, tc.name).toBe(tc.expectedDelay);
      expect(Boolean(tick.refreshScript), tc.name).toBe(tc.expectedPolling);
      expect(isDelegationScriptPollingActive(tc.snap, tc.nowMs), tc.name).toBe(tc.expectedPolling);
      expect(hasConfiguredDelegationScript(tc.snap), tc.name).toBe(tc.expectedConfigured);
    }

    // Preserve exact shape when idle without script or quiet window.
    expect(
      computeNextStatusBarTick(
        makeSnap({ delegation: { presence: "online", route: "default_online", enabled: true, script: null } }),
        atDayMs,
      ),
    ).toEqual({ kind: "online", delayMs: null });
  });

  it("auto-refreshes local worker status bar and panel across script schedule boundaries when idle (and does not spin on frozen clock)", async () => {
    vi.useFakeTimers();
    const startMs = Date.parse("2026-12-14T06:00:00.000Z");
    vi.setSystemTime(startMs);
    const tmpDir = mkdtempSync(join(tmpdir(), "owlgate-script-refresh-"));
    const prevGlobal = process.env["OWLGATE_GLOBAL_POLICY_PATH"];
    try {
      const dbPath = join(tmpDir, "v1.sqlite");
      const policyPath = join(tmpDir, "policy.yaml");
      const scriptPath = join(tmpDir, "schedule-probe.mjs");
      const t1 = startMs + 60_000;
      const t2 = startMs + 120_000;
      const t3 = startMs + 180_000;
      writeFileSync(
        scriptPath,
        [
          "#!/usr/bin/env node",
          'const now = Date.parse(process.env.OWLGATE_NOW_ISO || "");',
          `if (now < ${t1}) console.log(JSON.stringify({ state: "resting", reason: "window-1" }));`,
          `else if (now < ${t2}) console.log(JSON.stringify({ state: "online", reason: "window-2" }));`,
          `else if (now < ${t3}) console.log(JSON.stringify({ state: "default", reason: "window-3" }));`,
          'else console.log(JSON.stringify({ state: "resting", reason: "window-4" }));',
        ].join("\n") + "\n",
        "utf8",
      );
      chmodSync(scriptPath, 0o755);
      writePolicyWithScript(policyPath, scriptPath);
      process.env["OWLGATE_GLOBAL_POLICY_PATH"] = policyPath;

      const h = makeWorkerHarness({ workspacePath: tmpDir });
      createPluginWorker({
        v1DbPath: dbPath,
        discoverHosts: async () => ({ hosts: [{ hostId: "local", label: "Local", kind: "local" }] }),
      })(h.api);
      await vi.advanceTimersByTimeAsync(20);

      const initial = (await h.handlers.get("v1.snapshot")!({ hostId: "local", force: true })) as V1PanelSnapshot;
      expect(initial.delegation?.route).toBe("script_resting");
      expect(h.statusBars.at(-1)).toMatchObject({ text: "OwlGate · Delegated", tone: "success" });

      // Cross T1 while idle: script_resting -> script_online
      h.posted.length = 0;
      await vi.advanceTimersByTimeAsync(60_100);
      expect(h.statusBars.at(-1)).toMatchObject({ text: "OwlGate · Not delegated", tone: "neutral" });
      expect(String(h.statusBars.at(-1)?.["tooltip"] ?? "")).toContain("custom script");
      const snap1 = h.posted.filter((p) => p.event === "v1.snapshot.updated").at(-1)?.payload as V1PanelSnapshot | undefined;
      expect(snap1?.delegation?.route).toBe("script_online");

      // Cross T2 while idle: script_online -> default_online (script still configured)
      h.posted.length = 0;
      await vi.advanceTimersByTimeAsync(60_100);
      const snap2 = h.posted.filter((p) => p.event === "v1.snapshot.updated").at(-1)?.payload as V1PanelSnapshot | undefined;
      expect(snap2?.delegation?.route).toBe("default_online");
      expect(snap2?.delegation?.script).toBe(scriptPath);

      // Cross T3 while idle: default_online (with configured script) -> script_resting
      h.posted.length = 0;
      await vi.advanceTimersByTimeAsync(60_100);
      expect(h.statusBars.at(-1)).toMatchObject({ text: "OwlGate · Delegated", tone: "success" });
      const snap3 = h.posted.filter((p) => p.event === "v1.snapshot.updated").at(-1)?.payload as V1PanelSnapshot | undefined;
      expect(snap3?.delegation?.route).toBe("script_resting");

      // Frozen clock must not spin even when script_resting is active.
      await deactivate();
      const frozen = makeWorkerHarness({ workspacePath: tmpDir });
      createPluginWorker({
        v1DbPath: dbPath,
        now: () => startMs,
        discoverHosts: async () => ({ hosts: [{ hostId: "local", label: "Local", kind: "local" }] }),
      })(frozen.api);
      await vi.advanceTimersByTimeAsync(20);
      await frozen.handlers.get("v1.snapshot")!({ hostId: "local", force: true });
      const sbCount = frozen.statusBars.length;
      frozen.posted.length = 0;
      await vi.advanceTimersByTimeAsync(300_000);
      expect(frozen.statusBars.length).toBe(sbCount);
      expect(frozen.posted.filter((p) => p.event === "v1.snapshot.updated")).toHaveLength(0);
    } finally {
      if (prevGlobal === undefined) delete process.env["OWLGATE_GLOBAL_POLICY_PATH"];
      else process.env["OWLGATE_GLOBAL_POLICY_PATH"] = prevGlobal;
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("refreshes open local panel on script keepalive when worker has not pushed and deduplicates when worker pushes first (P1 + P4)", async () => {
    vi.useFakeTimers();
    const startMs = Date.parse("2026-12-14T06:00:00.000Z");
    vi.setSystemTime(startMs);

    let snapCallCount = 0;
    let currentRoute: "script_resting" | "script_online" = "script_resting";
    const buildMockSnap = (): V1PanelSnapshot =>
      makeSnap({
        presence: currentRoute === "script_resting" ? "resting" : "online",
        refreshedAt: new Date(Date.now()).toISOString(),
        delegation: {
          presence: currentRoute === "script_resting" ? "resting" : "online",
          route: currentRoute,
          enabled: true,
          script: "/tmp/schedule.mjs",
          pendingDecisions: [],
        },
      });

    const visibleAtom = { value: true };
    const subs: Disposable[] = [];
    const panel = mountSharedPanel({
      locale: "zh-CN",
      initialStorage: { panelTab: "timeline", listScope: "worktree", activeHost: "local" },
      requests: {
        "v1.workspaceHost": () => ({ hostId: "local", workspaceId: "ws-1", repoRoot: "/repo", worktreePath: "/repo", displayName: "owlgate" }),
        "v1.snapshot": (p: unknown) => {
          if (!(p as { cachedOnly?: boolean } | undefined)?.cachedOnly) snapCallCount += 1;
          return buildMockSnap();
        },
      },
    });
    try {
      panel.setup({ subscriptions: subs, visible: visibleAtom });
      await flush();
      expect(collectText(panel.render("script:init"))).toContain(m.header_status_delegated({}, { locale: "zh-CN" }));

      // Case A: host has no statusBar.update push -> panel keepalive fires at 61s and updates UI.
      const baseCalls = snapCallCount;
      currentRoute = "script_online";
      vi.advanceTimersByTime(61_100);
      await flush();
      expect(snapCallCount).toBe(baseCalls + 1);
      expect(collectText(panel.render("script:keepalive"))).toContain(m.header_status_active({}, { locale: "zh-CN" }));

      // Case B: worker pushes v1.snapshot.updated at +60.05s -> panel keepalive at +61s skips duplicate request.
      const beforeWorkerPush = snapCallCount;
      vi.advanceTimersByTime(60_050);
      panel.emitEvent("v1.snapshot.updated", buildMockSnap());
      await flush();
      vi.advanceTimersByTime(1_050);
      await flush();
      expect(snapCallCount).toBe(beforeWorkerPush);
    } finally {
      while (subs.length > 0) subs.pop()?.dispose();
      panel.dispose();
    }

    // Explicit Oracle P4 check: non-forced local v1.snapshot >60s after last probe returns fresh script output.
    const tmpDir = mkdtempSync(join(tmpdir(), "owlgate-p4-nonforce-"));
    const prevGlobal = process.env["OWLGATE_GLOBAL_POLICY_PATH"];
    try {
      const dbPath = join(tmpDir, "v1.sqlite");
      const policyPath = join(tmpDir, "policy.yaml");
      const scriptPath = join(tmpDir, "clock-probe.mjs");
      const cutoff = startMs + 60_000;
      writeFileSync(
        scriptPath,
        `#!/usr/bin/env node\nconst now = Date.parse(process.env.OWLGATE_NOW_ISO || "");\nconsole.log(now < ${cutoff} ? "resting" : "online");\n`,
        "utf8",
      );
      chmodSync(scriptPath, 0o755);
      writePolicyWithScript(policyPath, scriptPath);
      process.env["OWLGATE_GLOBAL_POLICY_PATH"] = policyPath;

      vi.setSystemTime(startMs);
      const worker = makeWorkerHarness({ workspacePath: tmpDir });
      // Host without statusBar.update so only non-forced v1.snapshot drives the probe.
      const noStatusBarApi: OrcaWorkerApi = {
        ...worker.api,
        host: { ...worker.api.host, has: (method) => method === "workspace.list" || method === "workspace.readContext" },
      };
      createPluginWorker({
        v1DbPath: dbPath,
        discoverHosts: async () => ({ hosts: [{ hostId: "local", label: "Local", kind: "local" }] }),
      })(noStatusBarApi);
      await vi.advanceTimersByTimeAsync(20);

      const snapBefore = (await worker.handlers.get("v1.snapshot")!({ hostId: "local" })) as V1PanelSnapshot;
      expect(snapBefore.delegation?.route).toBe("script_resting");

      vi.setSystemTime(startMs + 61_000);
      const snapAfter = (await worker.handlers.get("v1.snapshot")!({ hostId: "local" })) as V1PanelSnapshot;
      expect(snapAfter.delegation?.route).toBe("script_online");
    } finally {
      if (prevGlobal === undefined) delete process.env["OWLGATE_GLOBAL_POLICY_PATH"];
      else process.env["OWLGATE_GLOBAL_POLICY_PATH"] = prevGlobal;
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

describe("Gap 2: paired remote host expiry sync and bounded script polling", () => {
  it("triggers background remote refresh when a paired host lease or online_override expires and restores remote script state", async () => {
    vi.useFakeTimers();
    const startMs = Date.parse("2026-12-14T06:00:00.000Z");
    vi.setSystemTime(startMs);
    const tmpDir = mkdtempSync(join(tmpdir(), "owlgate-paired-expiry-"));
    try {
      const dbPath = join(tmpDir, "v1.sqlite");

      // Case 1: Paired lease expires -> triggers remote status refresh -> recovers remote script_resting.
      let remotePhase: "lease" | "script_resting" = "lease";
      const runRemoteLease = vi.fn(async (_env: string, args: readonly string[]) => {
        if (args[0] !== "status") {
          return { ok: true, cliMissing: false, output: { schema_version: 1 as const, protocol_version: 1, ok: true, command: args[0] ?? "ok", data: {} } };
        }
        const delegation = remotePhase === "lease"
          ? {
            presence: "resting",
            route: "lease",
            enabled: true,
            script: "/remote/probe.mjs",
            activeLease: {
              leaseId: "rem-lease-1",
              scopeType: "global",
              repo: null,
              maxDecisions: 5,
              usedDecisions: 0,
              grantedAt: new Date(startMs).toISOString(),
              expiresAt: new Date(startMs + 120_000).toISOString(),
            },
            remainingLeaseMs: 120_000,
            remainingBudget: 5,
            pendingDecisions: [],
          }
          : {
            presence: "resting",
            route: "script_resting",
            enabled: true,
            script: "/remote/probe.mjs",
            activeLease: null,
            remainingLeaseMs: null,
            remainingBudget: null,
            pendingDecisions: [],
          };
        return {
          ok: true,
          cliMissing: false,
          output: {
            schema_version: 1 as const,
            protocol_version: 1,
            ok: true,
            command: "status",
            data: { cliVersion: "4.5.1", presence: delegation.presence, paused: false, delegation, pipelines: [] },
          },
        };
      });

      const h1 = makeWorkerHarness({ hostId: "env:Gcp" });
      createPluginWorker({
        v1DbPath: dbPath,
        discoverHosts: async () => ({
          hosts: [
            { hostId: "local", label: "Local", kind: "local" },
            { hostId: "env:Gcp", label: "Gcp", kind: "environment", envName: "Gcp" },
          ],
        }),
        remoteOps: { runRemote: runRemoteLease, listRepos: async () => [] },
      })(h1.api);
      await vi.advanceTimersByTimeAsync(20);
      await h1.handlers.get("v1.snapshot")!({ hostId: "env:Gcp", force: true });
      runRemoteLease.mockClear();
      h1.posted.length = 0;

      expect(h1.statusBars.at(-1)).toMatchObject({ text: "OwlGate · Delegated · 2m", tone: "success" });

      // Mid-lease tick at +60.1s: countdown only, zero remote RPC.
      await vi.advanceTimersByTimeAsync(60_100);
      expect(h1.statusBars.at(-1)).toMatchObject({ text: "OwlGate · Delegated · 1m", tone: "success" });
      expect(runRemoteLease).not.toHaveBeenCalled();

      // Lease expires at +120.2s: remote refresh fires and restores script_resting!
      remotePhase = "script_resting";
      await vi.advanceTimersByTimeAsync(60_100);
      expect(runRemoteLease).toHaveBeenCalledTimes(1);
      expect(h1.statusBars.at(-1)).toMatchObject({ text: "OwlGate · Delegated", tone: "success" });
      expect(String(h1.statusBars.at(-1)?.["tooltip"] ?? "")).toContain("custom script");
      expect(h1.posted.filter((p) => p.event === "v1.snapshot.updated").length).toBeGreaterThanOrEqual(1);

      // Case 2: Paired online_override expires -> triggers remote status refresh -> restores remote script_resting.
      await deactivate();
      vi.setSystemTime(startMs);
      let overridePhase: "override" | "script_resting" = "override";
      const runRemoteOverride = vi.fn(async (_env: string, args: readonly string[]) => {
        if (args[0] !== "status") {
          return { ok: true, cliMissing: false, output: { schema_version: 1 as const, protocol_version: 1, ok: true, command: args[0] ?? "ok", data: {} } };
        }
        const delegation = overridePhase === "override"
          ? {
            presence: "online",
            route: "default_online",
            reasonCode: "online_override",
            reasonParams: { expiresAt: new Date(startMs + 120_000).toISOString() },
            onlineOverrideUntil: new Date(startMs + 120_000).toISOString(),
            enabled: true,
            script: "/remote/probe.mjs",
            activeLease: null,
            remainingLeaseMs: null,
            remainingBudget: null,
            pendingDecisions: [],
          }
          : {
            presence: "resting",
            route: "script_resting",
            enabled: true,
            script: "/remote/probe.mjs",
            activeLease: null,
            remainingLeaseMs: null,
            remainingBudget: null,
            pendingDecisions: [],
          };
        return {
          ok: true,
          cliMissing: false,
          output: {
            schema_version: 1 as const,
            protocol_version: 1,
            ok: true,
            command: "status",
            data: { cliVersion: "4.5.1", presence: delegation.presence, paused: false, delegation, pipelines: [] },
          },
        };
      });

      const h2 = makeWorkerHarness({ hostId: "env:Gcp" });
      createPluginWorker({
        v1DbPath: dbPath,
        discoverHosts: async () => ({
          hosts: [
            { hostId: "local", label: "Local", kind: "local" },
            { hostId: "env:Gcp", label: "Gcp", kind: "environment", envName: "Gcp" },
          ],
        }),
        remoteOps: { runRemote: runRemoteOverride, listRepos: async () => [] },
      })(h2.api);
      await vi.advanceTimersByTimeAsync(20);
      await h2.handlers.get("v1.snapshot")!({ hostId: "env:Gcp", force: true });
      runRemoteOverride.mockClear();
      h2.posted.length = 0;

      expect(h2.statusBars.at(-1)).toMatchObject({ text: "OwlGate · Not delegated", tone: "neutral" });
      overridePhase = "script_resting";
      await vi.advanceTimersByTimeAsync(120_100);
      expect(runRemoteOverride).toHaveBeenCalledTimes(1);
      expect(h2.statusBars.at(-1)).toMatchObject({ text: "OwlGate · Delegated", tone: "success" });
      expect(h2.posted.filter((p) => p.event === "v1.snapshot.updated").length).toBeGreaterThanOrEqual(1);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("bounds paired remote script polling to 1 status RPC per ~60s tick and halts cleanly on failure/stale backoff (P2)", async () => {
    vi.useFakeTimers();
    const startMs = Date.parse("2026-12-14T06:00:00.000Z");
    vi.setSystemTime(startMs);
    const tmpDir = mkdtempSync(join(tmpdir(), "owlgate-paired-script-poll-"));
    try {
      const dbPath = join(tmpDir, "v1.sqlite");
      let failRemote = false;
      const runRemote = vi.fn(async (_env: string, args: readonly string[]) => {
        if (args[0] !== "status") {
          return { ok: true, cliMissing: false, output: { schema_version: 1 as const, protocol_version: 1, ok: true, command: args[0] ?? "ok", data: {} } };
        }
        if (failRemote) {
          return { ok: false, cliMissing: false, output: null, error: "ssh connection lost" };
        }
        return {
          ok: true,
          cliMissing: false,
          output: {
            schema_version: 1 as const,
            protocol_version: 1,
            ok: true,
            command: "status",
            data: {
              cliVersion: "4.5.1",
              presence: "resting",
              paused: false,
              delegation: {
                presence: "resting",
                route: "script_resting",
                enabled: true,
                script: "/remote/probe.mjs",
                activeLease: null,
                remainingLeaseMs: null,
                remainingBudget: null,
                pendingDecisions: [],
              },
              pipelines: [],
            },
          },
        };
      });

      const h = makeWorkerHarness({ hostId: "env:Gcp" });
      createPluginWorker({
        v1DbPath: dbPath,
        discoverHosts: async () => ({
          hosts: [
            { hostId: "local", label: "Local", kind: "local" },
            { hostId: "env:Gcp", label: "Gcp", kind: "environment", envName: "Gcp" },
          ],
        }),
        remoteOps: { runRemote, listRepos: async () => [] },
      })(h.api);
      await vi.advanceTimersByTimeAsync(20);
      await h.handlers.get("v1.snapshot")!({ hostId: "env:Gcp", force: true });
      runRemote.mockClear();

      // 3 periodic ticks -> exactly 3 remote status RPCs (no tight loop).
      await vi.advanceTimersByTimeAsync(60_100);
      expect(runRemote).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(60_100);
      expect(runRemote).toHaveBeenCalledTimes(2);
      await vi.advanceTimersByTimeAsync(60_100);
      expect(runRemote).toHaveBeenCalledTimes(3);

      // Remote fails on next tick -> snapshot becomes stale, polling stops until recovery.
      failRemote = true;
      await vi.advanceTimersByTimeAsync(60_100);
      expect(runRemote).toHaveBeenCalledTimes(4);
      await vi.advanceTimersByTimeAsync(180_000);
      expect(runRemote).toHaveBeenCalledTimes(4);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

describe("Gap 3: delegation probe cache invalidation", () => {
  it("invalidates probeCache immediately on script creation, edit, and deletion within the 60s TTL", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "owlgate-probe-stat-"));
    try {
      const scriptPath = join(tmpDir, "dynamic-probe.mjs");
      const t0 = Date.parse("2026-12-14T06:00:00.000Z");

      // 1. Missing script -> cached error.
      const missing = runDelegationScriptProbeSync({ script: scriptPath, timezone: "Asia/Shanghai", nowMs: t0 });
      expect(missing.ok).toBe(false);
      expect(missing.error).toContain("Script not found");

      // 2. Create script immediately (same timestamp, within TTL, no bypassCache) -> immediately executes.
      writeFileSync(scriptPath, '#!/usr/bin/env node\nconsole.log("resting");\n', "utf8");
      chmodSync(scriptPath, 0o755);
      const created = runDelegationScriptProbeSync({ script: scriptPath, timezone: "Asia/Shanghai", nowMs: t0 + 1_000 });
      expect(created.ok).toBe(true);
      expect(created.state).toBe("resting");

      // 3. Edit script immediately (different output + bumped mtime) -> immediately re-executes.
      writeFileSync(scriptPath, '#!/usr/bin/env node\nconsole.log("online"); // edited\n', "utf8");
      const bumped = new Date(Date.now() + 5_000);
      utimesSync(scriptPath, bumped, bumped);
      const edited = await runDelegationScriptProbe({ script: scriptPath, timezone: "Asia/Shanghai", nowMs: t0 + 2_000 });
      expect(edited.ok).toBe(true);
      expect(edited.state).toBe("online");

      // 4. Delete script immediately -> immediately invalidates to Script not found.
      unlinkSync(scriptPath);
      const deleted = runDelegationScriptProbeSync({ script: scriptPath, timezone: "Asia/Shanghai", nowMs: t0 + 3_000 });
      expect(deleted.ok).toBe(false);
      expect(deleted.error).toContain("Script not found");
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("clears probe cache on forced local snapshot refresh and local delegation config mutation even when script file stat is unchanged", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "owlgate-probe-worker-inv-"));
    const prevGlobal = process.env["OWLGATE_GLOBAL_POLICY_PATH"];
    try {
      const dbPath = join(tmpDir, "v1.sqlite");
      const policyPath = join(tmpDir, "policy.yaml");
      const stateFile = join(tmpDir, "state.txt");
      const scriptPath = join(tmpDir, "stateful-probe.mjs");

      writeFileSync(stateFile, "resting", "utf8");
      writeFileSync(
        scriptPath,
        [
          "#!/usr/bin/env node",
          'import { readFileSync } from "node:fs";',
          `console.log(readFileSync(${JSON.stringify(stateFile)}, "utf8").trim());`,
        ].join("\n") + "\n",
        "utf8",
      );
      chmodSync(scriptPath, 0o755);
      writePolicyWithScript(policyPath, scriptPath);
      process.env["OWLGATE_GLOBAL_POLICY_PATH"] = policyPath;

      const t0 = Date.parse("2026-12-14T06:00:00.000Z");
      const h = makeWorkerHarness({ workspacePath: tmpDir });
      createPluginWorker({
        v1DbPath: dbPath,
        now: () => t0,
        discoverHosts: async () => ({ hosts: [{ hostId: "local", label: "Local", kind: "local" }] }),
      })(h.api);

      // Initial non-forced snapshot populates probeCache with "resting".
      const s1 = (await h.handlers.get("v1.snapshot")!({ hostId: "local" })) as V1PanelSnapshot;
      expect(s1.delegation?.route).toBe("script_resting");

      // Flip external state file to "online" WITHOUT touching scriptPath stat.
      writeFileSync(stateFile, "online", "utf8");

      // Non-forced snapshot within 60s still returns cached "resting".
      const sCached = (await h.handlers.get("v1.snapshot")!({ hostId: "local" })) as V1PanelSnapshot;
      expect(sCached.delegation?.route).toBe("script_resting");

      // Forced snapshot clears probeCache and bypasses cache -> returns fresh "online".
      const sForced = (await h.handlers.get("v1.snapshot")!({ hostId: "local", force: true })) as V1PanelSnapshot;
      expect(sForced.delegation?.route).toBe("script_online");

      // Flip external state file back to "resting" WITHOUT touching scriptPath stat.
      writeFileSync(stateFile, "resting", "utf8");

      // Saving a delegation config field triggers mutationTouchesDelegation -> clearDelegationProbeCache() -> returns fresh "resting".
      const saveRes = (await h.handlers.get("v1.config.save")!({
        hostId: "local",
        scope: "global",
        patch: { delegation: { default_lease_ttl: "4h" } },
      })) as { ok: boolean; snapshot?: V1PanelSnapshot };
      expect(saveRes.ok).toBe(true);
      expect(saveRes.snapshot?.delegation?.route).toBe("script_resting");
    } finally {
      if (prevGlobal === undefined) delete process.env["OWLGATE_GLOBAL_POLICY_PATH"];
      else process.env["OWLGATE_GLOBAL_POLICY_PATH"] = prevGlobal;
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
