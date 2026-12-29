import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { OrcaDisposable, OrcaWorkerApi } from "orca/worker";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SqliteV1Store } from "../../src/adapters/sqlite/store.js";
import { computeNextStatusBarTick } from "../../src/apps/plugin/status-bar/tick.js";
import { deriveStatusBarUpdate } from "../helpers/status-bar.js";
import { buildPairedEnvSnapshot } from "../helpers/paired-host.js";
import type { PolicySummaryView } from "../../src/apps/plugin/views/policy.js";
import type { V1PanelSnapshot } from "../../src/apps/plugin/views/snapshot.js";
import type { WorktreePipelineView } from "../../src/kernel/pipeline/types.js";
import { createPluginWorker, deactivate } from "../../src/apps/plugin/worker.js";
import {
  computeMsUntilQuietWindowStart,
  computeQuietWindowRemainingMs,
  formatCompactRemainingMs,
  isWithinQuietWindow,
  parseUntilMs,
} from "../../src/kernel/delegation.js";

const BASE_POLICY: PolicySummaryView = {
  source: "default",
  path: "policy/default.yaml",
  layers: { global: null, repo: null },
  hashes: { global: null, repo: null },
  crossFamily: { reviewer: "prefer_cross", oracle: "prefer_cross" },
  review: {
    arbitrate_after: 3,
    max_rounds: 6,
    rotate_after_rounds: 3,
    rotate_after_tokens: 400_000,
    timeout_minutes: 30,
  },
  oracleCandidates: [{ agent: "claude", model: "claude-opus", effort: "high" }],
  reviewerCandidates: [{ agent: "codex", model: "gpt-5.4", effort: "high" }],
  rules: [{ index: 0, when: "default", then: "review", title: "Default", actionLabel: "Review", actionTone: "success" }],
};

function makeSnap(overrides: Partial<V1PanelSnapshot> = {}): V1PanelSnapshot {
  return {
    hostId: "local",
    hosts: [{ hostId: "local", label: "Local", kind: "local", reachable: true, stale: false }],
    repos: [{ path: "/repo/a", name: "a", hasOverride: false }],
    repoRoot: "/repo/a",
    pluginVersion: "4.3.2",
    cliVersion: "4.3.2",
    cliMissing: false,
    cliUpdateAvailable: false,
    presence: "online",
    paused: false,
    pipelines: [],
    policy: BASE_POLICY,
    refreshedAt: "2026-12-14T06:00:00.000Z", // 14:00 Asia/Shanghai
    ...overrides,
  };
}

function makePipe(worktreePath: string, state: WorktreePipelineView["state"], verdict: "running" | "human" | "error" | "pass"): WorktreePipelineView {
  return {
    worktreePath,
    repo: "owner/repo",
    branch: "feat/x",
    state,
    totals: { durationMs: 12_000, tokens: 500, findings: 0, resolved: 0, open: 0 },
    updatedAt: "2026-12-14T06:00:00.000Z",
    findings: [],
    steps: [{
      key: "rev-1#1",
      caseId: "rev-1",
      role: "reviewer",
      kind: "review",
      label: "Review R1",
      round: 1,
      agent: "codex",
      model: "gpt-5.4",
      effort: "high",
      family: "openai",
      startedAt: "2026-12-14T05:59:00.000Z",
      endedAt: verdict === "running" ? null : "2026-12-14T06:00:00.000Z",
      durationMs: 12_000,
      tokens: 500,
      verdict,
      conclusion: verdict.toUpperCase(),
      summary: null,
      trigger: { kind: "manual", ruleIndex: 0, reason: "", headSha: null },
      raised: [],
      resolved: [],
      sessionId: null,
      terminalHandle: null,
      sessionAlive: verdict === "running",
    }],
  };
}

afterEach(async () => {
  await deactivate();
  vi.useRealTimers();
});

describe("kernel delegation time helpers", () => {
  const overnight = { start: "23:00", end: "08:30", timezone: "Asia/Shanghai" };
  const daytime = { start: "09:00", end: "18:00", timezone: "Asia/Shanghai" };

  it("computes remaining ms inside overnight and daytime quiet windows and ms until next start", () => {
    // 23:00:00 +08:00 -> 9h30m remaining
    const at2300 = Date.parse("2026-12-14T15:00:00.000Z");
    expect(computeQuietWindowRemainingMs(at2300, overnight)).toBe(570 * 60_000);
    expect(computeMsUntilQuietWindowStart(at2300, overnight)).toBeNull();

    // 08:29:15 +08:00 -> 45s remaining -> formats as 1m
    const at082915 = Date.parse("2026-12-15T00:29:15.000Z");
    expect(computeQuietWindowRemainingMs(at082915, overnight)).toBe(45_000);
    expect(formatCompactRemainingMs(computeQuietWindowRemainingMs(at082915, overnight))).toBe("1m");

    // 08:30:00 +08:00 -> window ended; 14h30m until 23:00
    const at0830 = Date.parse("2026-12-15T00:30:00.000Z");
    expect(computeQuietWindowRemainingMs(at0830, overnight)).toBeNull();
    expect(computeMsUntilQuietWindowStart(at0830, overnight)).toBe(870 * 60_000);

    // Daytime window 09:00-18:00 at 14:30 -> 3h30m remaining
    const at1430 = Date.parse("2026-12-14T06:30:00.000Z");
    expect(computeQuietWindowRemainingMs(at1430, daytime)).toBe(210 * 60_000);
    expect(formatCompactRemainingMs(computeQuietWindowRemainingMs(at1430, daytime))).toBe("3h30m");
  });

  it("guards non-finite timestamps and formats remaining durations safely", () => {
    expect(isWithinQuietWindow(Number.NaN, overnight)).toBe(false);
    expect(parseUntilMs("08:30", "Asia/Shanghai", Number.NaN)).toBeNull();
    expect(computeQuietWindowRemainingMs(Number.NaN, overnight)).toBeNull();
    expect(computeMsUntilQuietWindowStart(Number.POSITIVE_INFINITY, overnight)).toBeNull();
    expect(computeMsUntilQuietWindowStart(Date.now(), { start: "09:00", end: "09:00", timezone: "UTC" })).toBeNull();
    expect(formatCompactRemainingMs(null)).toBe("");
    expect(formatCompactRemainingMs(undefined)).toBe("");
    expect(formatCompactRemainingMs(0)).toBe("");
    expect(formatCompactRemainingMs(-100)).toBe("");
    expect(formatCompactRemainingMs(Number.NaN)).toBe("");
    expect(formatCompactRemainingMs(1_000)).toBe("1m");
    expect(formatCompactRemainingMs(59 * 60_000)).toBe("59m");
    expect(formatCompactRemainingMs(60 * 60_000)).toBe("1h");
    expect(formatCompactRemainingMs(65 * 60_000)).toBe("1h05m");
    expect(formatCompactRemainingMs(150 * 60_000)).toBe("2h30m");
  });
});

describe("status bar delegation display & live expiry resolution", () => {
  const qw = { start: "23:00", end: "08:30", timezone: "Asia/Shanghai" };

  it("shows live lease remaining time and falls back cleanly on expiry to quiet window or online", () => {
    const leaseSnap = makeSnap({
      presence: "resting",
      refreshedAt: "2026-12-14T14:00:00.000Z", // 22:00 +08:00
      delegation: {
        presence: "resting",
        route: "lease",
        enabled: true,
        activeLease: {
          leaseId: "lease-abc",
          scopeType: "global",
          repo: null,
          grantedAt: "2026-12-14T14:00:00.000Z",
          expiresAt: "2026-12-14T15:30:00.000Z", // 23:30 +08:00
        },
        remainingLeaseMs: 90 * 60_000,
        quietWindow: qw,
      },
    });

    // At 22:15 +08:00 -> 1h15m left on lease
    const at2215 = Date.parse("2026-12-14T14:15:00.000Z");
    const zhLease = deriveStatusBarUpdate(leaseSnap, null, "zh-CN", at2215);
    expect(zhLease).toMatchObject({
      text: "OwlGate · 托管中 · 剩 1h15m",
      tone: "success",
      tooltip: "OwlGate（本地）：托管中（剩 1h15m） — 点击切换侧边栏",
    });

    const enLease = deriveStatusBarUpdate(leaseSnap, null, "en", at2215);
    expect(enLease).toMatchObject({
      text: "OwlGate · Delegated · 1h15m",
      tone: "success",
      tooltip: "OwlGate (Local): Delegated (1h15m left) — click to toggle sidebar",
    });

    // At 23:30:01 +08:00 -> lease expired, inside 23:00-08:30 quiet window (9h remaining)
    const at2330 = Date.parse("2026-12-14T15:30:01.000Z");
    const afterExpiryInWindow = deriveStatusBarUpdate(leaseSnap, null, "zh-CN", at2330);
    expect(afterExpiryInWindow).toMatchObject({
      text: "OwlGate · 托管中 · 剩 9h",
      tone: "success",
      tooltip: "OwlGate（本地）：托管中（剩 9h，默认托管时段 23:00-08:30） — 点击切换侧边栏",
    });

    const earlier = makeSnap({
      presence: "online",
      delegation: { ...leaseSnap.delegation!, presence: "online", route: "pep_blocked", reasonCode: "lease_requires_renewal",
        activeLease: { ...leaseSnap.delegation!.activeLease!, requiresRenewal: true } },
    });
    const lastSecond = at2330 - 2000;
    expect(deriveStatusBarUpdate(earlier, null, "en", lastSecond).text).toBe("OwlGate · Not delegated");
    expect(computeNextStatusBarTick(earlier, lastSecond)).toMatchObject({ delayMs: 1050 });
    expect(deriveStatusBarUpdate(earlier, null, "en", at2330).tone).toBe("success");
    expect(computeNextStatusBarTick(earlier, at2330).kind).toBe("delegated_quiet_window");

    // Without quiet window, expired lease falls back cleanly to Online
    const noWindowLease = makeSnap({
      presence: "resting",
      delegation: { ...leaseSnap.delegation!, quietWindow: null },
    });
    expect(deriveStatusBarUpdate(noWindowLease, null, "zh-CN", at2330)).toMatchObject({
      text: "OwlGate · 未托管",
      tone: "neutral",
      tooltip: "OwlGate（本地）：未托管 — 点击切换侧边栏",
    });
  });

  it("shows an inactive earlier grant, script states, repo disabled, and online quiet window cue", () => {
    const needsRenewal = makeSnap({
      presence: "resting",
      refreshedAt: "2026-12-14T06:00:00.000Z",
      delegation: {
        presence: "resting",
        route: "lease",
        enabled: true,
        activeLease: {
          leaseId: "lease-old", requiresRenewal: true,
          scopeType: "repo",
          repo: "owner/repo",
          grantedAt: "2026-12-14T05:00:00.000Z",
          expiresAt: "2026-12-14T07:00:00.000Z",
        },
        remainingLeaseMs: 60 * 60_000,
      },
    });
    expect(deriveStatusBarUpdate(needsRenewal, null, "zh-CN").text).not.toContain("托管中");
    expect(deriveStatusBarUpdate(needsRenewal, null, "en").text).not.toContain("Delegated");

    // Online with quiet window configured (14:00 +08:00)
    const onlineScheduled = makeSnap({
      delegation: { presence: "online", route: "default_online", enabled: true, quietWindow: qw },
    });
    expect(deriveStatusBarUpdate(onlineScheduled, null, "zh-CN")).toMatchObject({
      text: "OwlGate · 未托管 · 23:00 开始",
      tone: "neutral",
      tooltip: "OwlGate（本地）：未托管（默认托管时段 23:00-08:30） — 点击切换侧边栏",
    });
    expect(deriveStatusBarUpdate(onlineScheduled, null, "en")).toMatchObject({
      text: "OwlGate · Not delegated · from 23:00",
      tone: "neutral",
      tooltip: "OwlGate (Local): Not delegated (quiet window 23:00-08:30) — click to toggle sidebar",
    });

    // Custom script online overrides quiet window (does not show next 23:00)
    const scriptOnline = makeSnap({
      delegation: { presence: "online", route: "script_online", enabled: true, quietWindow: qw },
    });
    expect(deriveStatusBarUpdate(scriptOnline, null, "zh-CN")).toMatchObject({
      text: "OwlGate · 未托管",
      tone: "neutral",
      tooltip: "OwlGate（本地）：未托管（自定义脚本） — 点击切换侧边栏",
    });

    // Custom script resting (no end time)
    const scriptResting = makeSnap({
      presence: "resting",
      delegation: { presence: "resting", route: "script_resting", enabled: true, quietWindow: qw },
    });
    expect(deriveStatusBarUpdate(scriptResting, null, "zh-CN")).toMatchObject({
      text: "OwlGate · 托管中",
      tone: "success",
      tooltip: "OwlGate（本地）：托管中（自定义脚本） — 点击切换侧边栏",
    });

    // Disabled in current repo
    const repoDisabled = makeSnap({
      delegation: { presence: "online", route: "pep_blocked", reasonCode: "disabled_in_repo", enabled: false, quietWindow: qw },
    });
    expect(deriveStatusBarUpdate(repoDisabled, null, "zh-CN")).toMatchObject({
      text: "OwlGate · 托管已关",
      tone: "neutral",
      tooltip: "OwlGate（本地）：当前仓库已关闭托管 — 点击切换侧边栏",
    });
    expect(deriveStatusBarUpdate(repoDisabled, null, "en")).toMatchObject({
      text: "OwlGate · Delegation off",
      tone: "neutral",
    });
  });

  it("handles malformed refreshedAt without throwing, counts what waits for the owner, and keeps the gate summary inside the tooltip", () => {
    const badRefSnap = makeSnap({
      refreshedAt: "",
      delegation: {
        presence: "online",
        route: "default_online",
        enabled: true,
        quietWindow: qw,
      },
      pipelines: [
        makePipe("/repo/a", "running", "running"),
        makePipe("/repo/b", "human", "human"),
        makePipe("/repo/c", "human", "error"),
      ],
    });
    const out = deriveStatusBarUpdate(badRefSnap, null, "zh-CN", Date.parse("2026-12-25T12:00:00+08:00"));
    expect(out.text).toBe("OwlGate · 1 件等你");
    expect(out.tooltip).toContain("门禁：1 进行中 · 1 需人工 · 1 出错");
    expect(out.tooltip).toContain("点击切换侧边栏");
  });

  it("preserves quietWindow in paired remote snapshots", async () => {
    const snap = await buildPairedEnvSnapshot("Gcp", {
      hostId: "env:Gcp",
      hosts: [{ hostId: "env:Gcp", label: "Gcp", kind: "environment", reachable: true, stale: false }],
      ops: {
        runRemote: async () => ({
          ok: true,
          cliMissing: false,
          output: {
            schema_version: 1,
            ok: true,
            command: "status",
            protocol_version: 1,
            data: {
              cliVersion: "4.3.2",
              presence: "online",
              paused: false,
              delegation: {
                presence: "online",
                route: "default_online",
                enabled: true,
                activeLease: null,
                remainingLeaseMs: null,
                quietWindow: qw,
                pendingDecisions: [],
              },
              pipelines: [],
            },
          },
        }),
        listRepos: async () => [],
      },
    });
    expect(snap.delegation?.quietWindow).toEqual(qw);
    const bar = deriveStatusBarUpdate(snap, null, "zh-CN", Date.parse("2026-12-14T06:00:00.000Z"));
    expect(bar).toMatchObject({ text: "OwlGate · 未托管 · 23:00 开始", tone: "neutral" });
  });
});

describe("worker live countdown and quiet-window boundary timer", () => {
  it("ticks lease countdown every minute in memory and flips + refreshes local snapshot on expiry", async () => {
    vi.useFakeTimers();
    const startMs = Date.parse("2026-12-14T06:00:00.000Z"); // 14:00 +08:00
    vi.setSystemTime(startMs);
    const tmpDir = mkdtempSync(join(tmpdir(), "owlgate-sb-tick-"));
    try {
      const dbPath = join(tmpDir, "v1.sqlite");
      const handlers = new Map<string, (req?: unknown) => Promise<unknown>>();
      const statusBars: Array<Record<string, unknown>> = [];
      const posted: Array<{ event: string; payload: unknown }> = [];
      const storage = new Map<string, unknown>();

      const api: OrcaWorkerApi = {
        api: { major: 1, minor: 10 },
        log: () => {},
        host: {
          has: (m) => m === "statusBar.update" || m === "workspace.list" || m === "workspace.readContext",
          call: async (method, params) => {
            if (method === "statusBar.update" && params) statusBars.push(params);
            if (method === "workspace.list") return { workspaces: [{ id: "ws::local", path: tmpDir, hostId: "local" }] };
            if (method === "workspace.readContext") return { workspaceId: "ws::local", branch: "main", displayName: "tmp", terminals: [] };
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

      createPluginWorker({
        v1DbPath: dbPath,
        discoverHosts: async () => ({ hosts: [{ hostId: "local", label: "Local", kind: "local" }] }),
      })(api);
      await vi.advanceTimersByTimeAsync(20);

      await handlers.get("v2.delegation.grantLease")!({ hostId: "local", scopeType: "global", forDuration: "2m" });
      expect(statusBars.at(-1)).toMatchObject({ text: "OwlGate · Delegated · 2m", tone: "success" });

      // Advance 60.1s -> ticks down to 1m without spawning a new snapshot broadcast
      posted.length = 0;
      await vi.advanceTimersByTimeAsync(60_100);
      expect(statusBars.at(-1)).toMatchObject({ text: "OwlGate · Delegated · 1m", tone: "success" });
      expect(posted.filter((p) => p.event === "v1.snapshot.updated")).toHaveLength(0);

      // Advance another 60.1s -> expires, flips to Online, and syncs local SQLite presence mirror
      await vi.advanceTimersByTimeAsync(60_100);
      expect(statusBars.at(-1)).toMatchObject({ text: "OwlGate · Not delegated", tone: "neutral" });
      expect(posted.filter((p) => p.event === "v1.snapshot.updated").length).toBeGreaterThanOrEqual(1);
      const store = new SqliteV1Store(dbPath);
      try {
        expect(store.getSetting("presence")).toBe("online");
      } finally {
        store.close();
      }
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("re-arms capped 300s pre-window ticks across identical status bar keys until quiet_window.start (Oracle P1)", async () => {
    vi.useFakeTimers();
    // 22:52:00 +08:00 (8 minutes before 23:00 quiet_window start -> requires 2 ticks: +300s, then +180s)
    const startMs = Date.parse("2026-12-14T14:52:00.000Z");
    vi.setSystemTime(startMs);
    const tmpDir = mkdtempSync(join(tmpdir(), "owlgate-sb-qw-"));
    try {
      const dbPath = join(tmpDir, "v1.sqlite");
      const handlers = new Map<string, (req?: unknown) => Promise<unknown>>();
      const statusBars: Array<Record<string, unknown>> = [];
      const storage = new Map<string, unknown>([["activeHost", "env:Gcp"]]);
      const qw = { start: "23:00", end: "08:30", timezone: "Asia/Shanghai" };

      const api: OrcaWorkerApi = {
        api: { major: 1, minor: 10 },
        log: () => {},
        host: {
          has: (m) => m === "statusBar.update" || m === "workspace.list" || m === "workspace.readContext",
          call: async (method, params) => {
            if (method === "statusBar.update" && params) statusBars.push(params);
            if (method === "workspace.list") return { workspaces: [] };
            if (method === "workspace.readContext") return null;
            return null;
          },
        },
        panels: {
          handle: (method, fn) => { handlers.set(method, fn as (req?: unknown) => Promise<unknown>); },
          post: () => {},
        },
        hooks: { on: () => {} },
        events: { on: (): OrcaDisposable => ({ dispose: () => {} }) },
        storage: {
          get: async (k) => storage.get(k) ?? null,
          set: async (k, v) => { storage.set(k, v); },
        },
      };

      const runRemote = vi.fn(async () => ({
        ok: true,
        cliMissing: false,
        output: {
          schema_version: 1 as const,
          ok: true,
          command: "status",
          protocol_version: 1,
          data: {
            cliVersion: "4.3.2",
            presence: "online",
            paused: false,
            delegation: {
              presence: "online",
              route: "default_online",
              enabled: true,
              activeLease: null,
              remainingLeaseMs: null,
              quietWindow: qw,
              pendingDecisions: [],
            },
            pipelines: [],
          },
        },
      }));

      createPluginWorker({
        v1DbPath: dbPath,
        discoverHosts: async () => ({
          hosts: [
            { hostId: "local", label: "Local", kind: "local" },
            { hostId: "env:Gcp", label: "Gcp", kind: "environment", envName: "Gcp" },
          ],
        }),
        remoteOps: { runRemote, listRepos: async () => [] },
      })(api);
      await vi.advanceTimersByTimeAsync(20);
      await handlers.get("v1.snapshot")!({ hostId: "env:Gcp", force: true });
      runRemote.mockClear();

      expect(statusBars.at(-1)).toMatchObject({ text: "OwlGate · Not delegated · from 23:00", tone: "neutral" });
      const callsAtStart = statusBars.length;

      // Advance 300.1s (to 22:57:00) — status bar key unchanged, timer MUST still re-arm
      await vi.advanceTimersByTimeAsync(300_100);
      expect(statusBars.length).toBe(callsAtStart);
      expect(runRemote).not.toHaveBeenCalled();

      // Advance another 180.1s (past 23:00:00) — automatically enters quiet window delegation with 9h30m left!
      await vi.advanceTimersByTimeAsync(180_100);
      expect(statusBars.at(-1)).toMatchObject({ text: "OwlGate · Delegated · 9h30m", tone: "success" });
      expect(runRemote).not.toHaveBeenCalled();
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("does not spin under a frozen injected clock and returns null delay when idle without quiet window", async () => {
    const snap = makeSnap({ delegation: { presence: "online", route: "default_online", enabled: true } });
    expect(computeNextStatusBarTick(snap, Date.parse("2026-12-14T06:00:00.000Z"))).toEqual({
      kind: "online",
      delayMs: null,
    });

    vi.useFakeTimers();
    const frozenNow = Date.parse("2026-12-14T06:00:00.000Z");
    const tmpDir = mkdtempSync(join(tmpdir(), "owlgate-sb-frozen-"));
    try {
      const dbPath = join(tmpDir, "v1.sqlite");
      const handlers = new Map<string, (req?: unknown) => Promise<unknown>>();
      const statusBars: Array<Record<string, unknown>> = [];
      const storage = new Map<string, unknown>();

      createPluginWorker({
        v1DbPath: dbPath,
        now: () => frozenNow,
        discoverHosts: async () => ({ hosts: [{ hostId: "local", label: "Local", kind: "local" }] }),
      })({
        api: { major: 1, minor: 10 },
        log: () => {},
        host: {
          has: (m) => m === "statusBar.update" || m === "workspace.list",
          call: async (method, params) => {
            if (method === "statusBar.update" && params) statusBars.push(params);
            if (method === "workspace.list") return { workspaces: [] };
            return null;
          },
        },
        panels: {
          handle: (method, fn) => { handlers.set(method, fn as (req?: unknown) => Promise<unknown>); },
          post: () => {},
        },
        hooks: { on: () => {} },
        events: { on: (): OrcaDisposable => ({ dispose: () => {} }) },
        storage: {
          get: async (k) => storage.get(k) ?? null,
          set: async (k, v) => { storage.set(k, v); },
        },
      });
      await vi.advanceTimersByTimeAsync(20);
      await handlers.get("v2.delegation.grantLease")!({ hostId: "local", scopeType: "global", forDuration: "2m" });
      const countAfterGrant = statusBars.length;
      await vi.advanceTimersByTimeAsync(300_000);
      expect(statusBars.length).toBe(countAfterGrant);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
