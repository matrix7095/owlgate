import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { OrcaDisposable, OrcaWorkerApi } from "orca/worker";
import { afterEach, describe, expect, it, vi } from "vitest";
import { computeNextStatusBarTick } from "../../src/apps/plugin/status-bar/tick.js";
import { deriveStatusBarUpdate } from "../helpers/status-bar.js";
import { m } from "../../src/apps/plugin/i18n/index.js";
import { parseCompensationSummary } from "../../src/apps/plugin/panel/policy/compensation.js";
import { testRemoteDelegationScript } from "../helpers/paired-host.js";
import { pruneSnapshotForPersistence } from "../../src/apps/plugin/snapshot-persist.js";
import type { PolicySummaryView } from "../../src/apps/plugin/views/policy.js";
import type { V1PanelSnapshot } from "../../src/apps/plugin/views/snapshot.js";
import type { WorktreePipelineView } from "../../src/kernel/pipeline/types.js";
import { createPluginWorker, deactivate } from "../../src/apps/plugin/worker.js";
import { collectText, findNodes, flushMicrotasks as flush, mountPanel as mountSharedPanel } from "./helpers/panel-harness.js";

const BASE_POLICY: PolicySummaryView = {
  source: "global",
  path: "/home/dev/.config/owlgate/policy.yaml",
  layers: { global: "/home/dev/.config/owlgate/policy.yaml", repo: null },
  fieldSources: { "delegation.enabled": "global", "delegation.quiet_window": "global", "delegation.script": "global" },
  hashes: { global: "g-1", repo: null },
  crossFamily: { reviewer: "prefer_cross", oracle: "prefer_cross" },
  review: { arbitrate_after: 3, max_rounds: 6, rotate_after_rounds: 3, rotate_after_tokens: 400_000, timeout_minutes: 30 },
  delegation: {
    enabled: true,
    quiet_window: { start: "23:00", end: "08:30", timezone: "Asia/Shanghai" },
    script: "~/.config/owlgate/probes/holiday-cn.mjs",
    default_lease_ttl: "8h",
    max_decisions_per_lease: 5,
    allowed_paths: null,
  },
  oracleCandidates: [{ agent: "claude", model: "claude-opus-5-5", effort: "high" }],
  reviewerCandidates: [{ agent: "codex", model: "gpt-6.2-astra", effort: "high" }],
  rules: [{ index: 0, when: "default", then: "review", title: "Default", actionLabel: "Review", actionTone: "success" }],
};

function makeSnap(overrides: Partial<V1PanelSnapshot> = {}): V1PanelSnapshot {
  return {
    hostId: "local",
    hosts: [{ hostId: "local", label: "Local", kind: "local", reachable: true, stale: false }],
    repos: [{ path: "/repo", name: "owlgate", hasOverride: false }],
    repoRoot: "/repo",
    pluginVersion: "4.4.0",
    cliVersion: "4.4.0",
    cliMissing: false,
    cliUpdateAvailable: false,
    presence: "online",
    paused: false,
    pipelines: [],
    policy: BASE_POLICY,
    globalPolicy: BASE_POLICY,
    refreshedAt: "2026-12-14T16:00:00.000Z", // 00:00 Asia/Shanghai
    ...overrides,
  };
}

afterEach(async () => {
  await deactivate();
  vi.useRealTimers();
});

describe("Panel, status bar, persistence, and worker delegation regression fixes", () => {
  it("keeps status bar online while onlineOverrideUntil is active during quiet_window and ticks at expiry (Defect 2)", () => {
    const qw = { start: "23:00", end: "08:30", timezone: "Asia/Shanghai" };
    const snap = makeSnap({
      presence: "online",
      refreshedAt: "2026-12-14T16:00:00.000Z", // 00:00 +08:00 (inside 23:00-08:30)
      delegation: {
        presence: "online",
        route: "default_online",
        reasonCode: "online_override",
        reasonParams: { expiresAt: "2026-12-14T18:00:00.000Z" },
        onlineOverrideUntil: "2026-12-14T18:00:00.000Z",
        enabled: true,
        quietWindow: qw,
      },
    });

    const at0030 = Date.parse("2026-12-14T16:30:00.000Z"); // 1h30m left on override
    const barZh = deriveStatusBarUpdate(snap, null, "zh-CN", at0030);
    expect(barZh.text).toBe("OwlGate · 未托管");
    expect(barZh.tone).toBe("neutral");
    expect(barZh.tooltip).toContain("1h30m");

    const tick = computeNextStatusBarTick(snap, at0030);
    expect(tick.kind).toBe("online_override");
    expect(tick.delayMs).toBeGreaterThan(0);

    // Once override expires at 02:00 +08:00 (still inside 23:00-08:30), falls back cleanly to quiet_window.
    const at0201 = Date.parse("2026-12-14T18:01:00.000Z");
    const barAfter = deriveStatusBarUpdate(snap, null, "zh-CN", at0201);
    expect(barAfter.text).toContain("托管中");
    expect(barAfter.tone).toBe("success");
  });

  it("shows header pill countdown for quiet_window and ticks down live while open (Defect 7)", async () => {
    vi.useFakeTimers();
    const startMs = Date.parse("2026-12-14T16:00:00.000Z"); // 00:00 +08:00 -> 8h30m until 08:30
    vi.setSystemTime(startMs);
    const snap = makeSnap({
      presence: "resting",
      refreshedAt: new Date(startMs).toISOString(),
      delegation: {
        presence: "resting",
        route: "quiet_window",
        enabled: true,
        activeLease: null,
        remainingLeaseMs: null,
        remainingBudget: null,
        quietWindow: { start: "23:00", end: "08:30", timezone: "Asia/Shanghai" },
        pendingDecisions: [],
      },
    });

    const h = mountSharedPanel({
      locale: "zh-CN",
      initialStorage: { panelTab: "timeline", listScope: "worktree", activeHost: "local" },
      requests: {
        "v1.workspaceHost": () => ({ hostId: "local", workspaceId: "ws-1", repoRoot: "/repo", worktreePath: "/repo", displayName: "owlgate" }),
        "v1.snapshot": () => snap,
      },
    });
    try {
      h.setup();
      await flush();
      expect(collectText(h.render("qw:initial"))).toContain(m.header_status_delegated_rem({ rem: "8h30m" }, { locale: "zh-CN" }));

      vi.advanceTimersByTime(2 * 60_000 + 200);
      await flush();
      expect(collectText(h.render("qw:ticked"))).toContain(m.header_status_delegated_rem({ rem: "8h28m" }, { locale: "zh-CN" }));
    } finally {
      h.dispose();
    }
  });

  it("disables repo scope in lease drawer when repo delegation is disabled and disables footer button when globally disabled (Defect 4)", async () => {
    const grantCalls: unknown[] = [];
    const repoDisabledSnap = makeSnap({
      delegation: {
        presence: "online",
        route: "pep_blocked",
        reasonCode: "disabled_in_repo",
        enabled: false,
        activeLease: null,
        remainingLeaseMs: null,
        remainingBudget: null,
        pendingDecisions: [],
      },
    });
    const h = mountSharedPanel({
      locale: "zh-CN",
      initialStorage: { panelTab: "timeline", listScope: "worktree", activeHost: "local" },
      requests: {
        "v1.workspaceHost": () => ({ hostId: "local", workspaceId: "ws-1", repoRoot: "/repo", worktreePath: "/repo", displayName: "owlgate" }),
        "v1.snapshot": () => repoDisabledSnap,
        "v1.delegation.grantLease": (p: unknown) => { grantCalls.push(p); return { ok: true, snapshot: repoDisabledSnap }; },
      },
    });
    try {
      h.setup();
      await flush();
      const openBtn = findNodes(h.render("repo-disabled:init"), (n) => n.type === "Button" && collectText(n) === "托管")[0]!;
      expect(openBtn.props["disabled"]).toBe(false);
      (openBtn.props["onPress"] as () => void)();
      const drawer = h.render("repo-disabled:drawer");
      expect(collectText(drawer)).toContain(m.delegation_drawer_repo_disabled_hint({}, { locale: "zh-CN" }));
      const repoScopeBtn = findNodes(drawer, (n) => n.type === "Button" && collectText(n) === "仅当前仓库")[0]!;
      expect(repoScopeBtn.props["disabled"]).toBe(true);
      const submitBtn = findNodes(drawer, (n) => n.type === "Button" && collectText(n) === "开始托管")[0]!;
      (submitBtn.props["onPress"] as () => void)();
      await flush();
      expect(grantCalls[0]).toEqual(expect.objectContaining({ scopeType: "global" }));
    } finally {
      h.dispose();
    }

    // Both repo and global disabled -> footer Delegate button must be disabled.
    const allDisabledSnap = makeSnap({
      policy: { ...BASE_POLICY, delegation: { ...BASE_POLICY.delegation!, enabled: false } },
      globalPolicy: { ...BASE_POLICY, delegation: { ...BASE_POLICY.delegation!, enabled: false } },
      delegation: {
        presence: "online",
        route: "pep_blocked",
        reasonCode: "disabled_in_repo",
        enabled: false,
        activeLease: null,
        remainingLeaseMs: null,
        remainingBudget: null,
        pendingDecisions: [],
      },
    });
    const h2 = mountSharedPanel({
      locale: "zh-CN",
      initialStorage: { panelTab: "timeline", listScope: "worktree", activeHost: "local" },
      requests: {
        "v1.workspaceHost": () => ({ hostId: "local", workspaceId: "ws-1", repoRoot: "/repo", worktreePath: "/repo", displayName: "owlgate" }),
        "v1.snapshot": () => allDisabledSnap,
      },
    });
    try {
      h2.setup();
      await flush();
      const btn = findNodes(h2.render("all-disabled"), (n) => n.type === "Button" && collectText(n) === "托管")[0]!;
      expect(btn.props["disabled"]).toBe(true);
    } finally {
      h2.dispose();
    }
  });

  it("preserves valid compensationJson when pruning snapshots for persistence (Defect 7)", () => {
    const longComp = JSON.stringify({
      kind: "git_revert",
      base_sha: "abcdef1234567890",
      summary: "x".repeat(400),
    });
    const hugeSnap = makeSnap({
      delegation: {
        presence: "resting",
        route: "lease",
        enabled: true,
        pendingDecisions: [{
          caseId: "dec-persist-1",
          leaseId: "lease-1",
          route: "lease",
          optionId: "opt_a",
          confidence: "high",
          rationale: "r".repeat(600),
          compensationJson: longComp,
          reviewStatus: "pending",
          reviewedAt: null,
          createdAt: "2026-12-14T00:00:00.000Z",
        }],
      },
      // Add extra pipelines so pruneSnapshotForPersistence actually triggers compaction.
      pipelines: Array.from({ length: 18 }, (_, i) => ({
        worktreePath: `/repo/wt-${i}`,
        repo: "acme/owlgate",
        branch: `feat/b-${i}`,
        updatedAt: "2026-12-14T00:00:00.000Z",
        state: "pass" as const,
        totals: { durationMs: 1000, tokens: 100, findings: 0, resolved: 0, open: 0 },
        steps: [],
        findings: [],
      })),
    });

    const pruned = pruneSnapshotForPersistence(hugeSnap, 4_000);
    expect(pruned).not.toBeNull();
    const rawComp = pruned!.delegation?.pendingDecisions?.[0]?.compensationJson ?? "";
    expect(() => JSON.parse(rawComp)).not.toThrow();
    const summary = parseCompensationSummary(rawComp, "zh-CN");
    expect(summary?.kind).toBe("git_revert");
    expect(summary?.detail).toContain("abcdef1");
  });

  it("hides stale snapProbe when script input changes and shows scoped pending + reviewed decisions in TimelineView (Defect 7)", async () => {
    const decidePipeline: WorktreePipelineView = {
      worktreePath: "/repo/wt-a",
      repo: "acme/owlgate",
      branch: "feat/dec",
      updatedAt: "2026-12-14T06:00:00.000Z",
      state: "pass",
      totals: { durationMs: 12_000, tokens: 500, findings: 0, resolved: 0, open: 0 },
      findings: [],
      steps: [
        {
          key: "dec-pending-1#1", caseId: "dec-pending-1", role: "oracle", kind: "decide", label: "决策", round: 1,
          agent: "claude", model: "claude-opus-5-5", effort: "high", family: "claude",
          startedAt: "2026-12-14T05:59:00.000Z", endedAt: "2026-12-14T06:00:00.000Z", durationMs: 60_000, tokens: 500,
          verdict: "decided", conclusion: "DECIDE opt_a", summary: "chose opt_a",
          trigger: { kind: "manual", ruleIndex: null, reason: "", headSha: null },
          raised: [], resolved: [], sessionId: null, terminalHandle: null, sessionAlive: false,
        },
        {
          key: "dec-accepted-2#1", caseId: "dec-accepted-2", role: "oracle", kind: "decide", label: "决策", round: 1,
          agent: "claude", model: "claude-opus-5-5", effort: "high", family: "claude",
          startedAt: "2026-12-14T05:40:00.000Z", endedAt: "2026-12-14T05:41:00.000Z", durationMs: 60_000, tokens: 500,
          verdict: "decided", conclusion: "DECIDE opt_b", summary: "chose opt_b",
          trigger: { kind: "manual", ruleIndex: null, reason: "", headSha: null },
          raised: [], resolved: [], sessionId: null, terminalHandle: null, sessionAlive: false,
        },
      ],
    };

    const snap = makeSnap({
      pipelines: [decidePipeline],
      delegation: {
        presence: "online",
        route: "default_online",
        enabled: true,
        script: "~/.config/owlgate/probes/holiday-cn.mjs",
        scriptProbe: { ok: true, state: "default", reason: "old script ok" },
        pendingDecisions: [
          {
            caseId: "dec-pending-1", leaseId: "lease-1", route: "lease", optionId: "opt_a", confidence: "high",
            rationale: "pending rationale", compensationJson: JSON.stringify({ kind: "git_revert", base_sha: "111222333" }),
            reviewStatus: "pending", reviewedAt: null, createdAt: "2026-12-14T06:00:00.000Z",
          },
          {
            caseId: "dec-other-wt", leaseId: "lease-1", route: "lease", optionId: "opt_z", confidence: "high",
            rationale: "other worktree decision", compensationJson: null,
            reviewStatus: "pending", reviewedAt: null, createdAt: "2026-12-14T06:00:00.000Z",
          },
        ],
        recentDecisions: [
          {
            caseId: "dec-accepted-2", leaseId: "lease-1", route: "lease", optionId: "opt_b", confidence: "high",
            rationale: "accepted rationale", compensationJson: JSON.stringify({ kind: "git_revert", base_sha: "999888777" }),
            reviewStatus: "accepted", reviewedAt: "2026-12-14T05:50:00.000Z", createdAt: "2026-12-14T05:41:00.000Z",
          },
        ],
      },
    });

    // 1. Worktree scope shows ONLY wt-a's pending decision, and expanding dec-accepted-2 shows "已采纳".
    const h = mountSharedPanel({
      locale: "zh-CN",
      initialStorage: { panelTab: "timeline", listScope: "worktree", activeHost: "local" },
      requests: {
        "v1.workspaceHost": () => ({ hostId: "local", workspaceId: "ws-1", repoRoot: "/repo", worktreePath: "/repo/wt-a", displayName: "wt-a" }),
        "v1.snapshot": () => snap,
      },
    });
    try {
      h.setup();
      await flush();
      const wtTree = h.render("timeline:wt-pending");
      const wtText = collectText(wtTree);
      expect(wtText).toContain("待审阅托管决策");
      expect(wtText).toContain("pending rationale");
      expect(wtText).not.toContain("other worktree decision");

      // Expand the already-accepted step: StepDetailBox must display "已采纳" from recentDecisions.
      const acceptedRow = findNodes(wtTree, (n) => n.type === "ListItem" && collectText(n).includes("opt_b"))[0]!;
      (acceptedRow.props["onPress"] as () => void)();
      await flush();
      const expandedText = collectText(h.render("timeline:wt-accepted"));
      expect(expandedText).toContain(m.delegation_accepted({}, { locale: "zh-CN" }));
      expect(expandedText).toContain("9998887");

      // Switch to project scope: still displays scoped pending decision!
      const projBtn = findNodes(h.render("timeline:proj-tab"), (n) => n.type === "Button" && collectText(n) === m.scope_project({}, { locale: "zh-CN" }))[0]!;
      (projBtn.props["onPress"] as () => void)();
      await flush();
      const projText = collectText(h.render("timeline:proj-pending"));
      expect(projText).toContain("待审阅托管决策");
      expect(projText).toContain("pending rationale");
      expect(projText).not.toContain("other worktree decision");
    } finally {
      h.dispose();
    }

    // 2. DelegationSection ignores stale snapProbe once script input is edited to a new path.
    const hs = mountSharedPanel({
      locale: "zh-CN",
      initialStorage: { panelTab: "settings", settingsTab: "review", settingsScope: "__global__", activeHost: "local" },
      requests: {
        "v1.workspaceHost": () => ({ hostId: "local", workspaceId: "ws-1", repoRoot: "/repo", worktreePath: "/repo/wt-a", displayName: "wt-a" }),
        "v1.snapshot": () => snap,
        "v1.config.show": () => ({ ok: true, scope: "global", policy: BASE_POLICY }),
      },
    });
    try {
      hs.setup();
      await flush();
      const initialCol = findNodes(hs.render("settings:init"), (n) => n.type === "Collapsible" && n.props["title"] === "托管")[0]!;
      expect(collectText(initialCol)).toContain("old script ok");
      const scriptInput = findNodes(initialCol, (n) => n.type === "Input" && n.props["label"] === "自定义脚本路径")[0]!;
      (scriptInput.props["onChange"] as (v: string) => void)("/tmp/new-untested-probe.mjs");
      const updatedCol = findNodes(hs.render("settings:edited"), (n) => n.type === "Collapsible" && n.props["title"] === "托管")[0]!;
      expect(collectText(updatedCol)).not.toContain("old script ok");
      expect(collectText(updatedCol)).toContain(m.delegation_script_untested({}, { locale: "zh-CN" }));
    } finally {
      hs.dispose();
    }
  });

  it("forwards --timezone in testRemoteDelegationScript, overrides quiet_window locally, and refreshes paired delegation config save (Defect 2 + 7)", async () => {
    const remoteArgs: string[][] = [];
    const testRes = await testRemoteDelegationScript("Gcp", "/tmp/probe.mjs", {
      runRemote: async (_env, args) => {
        remoteArgs.push([...args]);
        return { ok: true, output: { schema_version: 1, protocol_version: 1, ok: true, command: "presence", data: { ok: true, script: "/tmp/probe.mjs", state: "default", reason: "America/New_York" } } };
      },
    }, "America/New_York");
    expect(testRes.ok).toBe(true);
    expect(remoteArgs[0]).toEqual(["presence", "test-script", "--script", "/tmp/probe.mjs", "--timezone", "America/New_York"]);

    // Worker test 1: local v1.delegation.revokeLease overrides quiet_window and returns presence=online.
    const tmpDir = mkdtempSync(join(tmpdir(), "owlgate-worker-delfix-"));
    const dbPath = join(tmpDir, "owlgate.v1.sqlite");
    const globalPolicyPath = join(tmpDir, "policy.yaml");
    writeFileSync(
      globalPolicyPath,
      [
        "version: 1",
        "delegation:",
        "  quiet_window: { start: '00:00', end: '23:59', timezone: 'UTC' }",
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
    const prevGlobal = process.env["OWLGATE_GLOBAL_POLICY_PATH"];
    process.env["OWLGATE_GLOBAL_POLICY_PATH"] = globalPolicyPath;
    vi.useFakeTimers({ toFake: ["Date"], now: Date.parse("2026-12-14T12:00:00Z") });
    try {
      const handlers = new Map<string, (req?: unknown) => Promise<unknown>>();
      const noopDisp: OrcaDisposable = { dispose: () => {} };
      const fakeApi: OrcaWorkerApi = {
        api: { major: 1, minor: 10 },
        log: () => {},
        panels: {
          handle: (method, fn) => { handlers.set(method, fn as (req?: unknown) => Promise<unknown>); },
          post: () => {},
        },
        host: {
          has: () => false,
          call: async () => null,
        },
        hooks: { on: () => {} },
        events: { on: () => noopDisp },
        storage: { get: async () => null, set: async () => {} },
      };

      createPluginWorker({
        v1DbPath: dbPath,
        discoverHosts: async () => ({ hosts: [{ hostId: "local", label: "Local", kind: "local" }] }),
      })(fakeApi);
      const before = await handlers.get("v1.snapshot")!({ hostId: "local", force: true }) as V1PanelSnapshot;
      expect(before.delegation?.presence).toBe("resting");
      expect(before.delegation?.route).toBe("quiet_window");

      const revokeRes = await handlers.get("v1.delegation.revokeLease")!({ hostId: "local" }) as { ok: boolean; snapshot?: V1PanelSnapshot };
      expect(revokeRes.ok).toBe(true);
      expect(revokeRes.snapshot?.delegation?.presence).toBe("online");
      expect(revokeRes.snapshot?.delegation?.reasonCode).toBe("online_override");
    } finally {
      vi.useRealTimers();
      await deactivate();
      if (prevGlobal === undefined) delete process.env["OWLGATE_GLOBAL_POLICY_PATH"];
      else process.env["OWLGATE_GLOBAL_POLICY_PATH"] = prevGlobal;
      rmSync(tmpDir, { recursive: true, force: true });
    }

    // Worker test 2: paired host v1.config.save touching delegation.* refreshes snap.delegation via remote status,
    // and paired v1.delegation.revokeLease reports error honestly if remote stays resting.
    let remoteDelegationEnabled = true;
    let statusCalls = 0;
    const pairedHandlers = new Map<string, (req?: unknown) => Promise<unknown>>();
    const noopDisp: OrcaDisposable = { dispose: () => {} };
    const pairedApi: OrcaWorkerApi = {
      api: { major: 1, minor: 10 },
      log: () => {},
      panels: {
        handle: (method, fn) => { pairedHandlers.set(method, fn as (req?: unknown) => Promise<unknown>); },
        post: () => {},
      },
      host: { has: () => false, call: async () => null },
      hooks: { on: () => {} },
      events: { on: () => noopDisp },
      storage: { get: async () => null, set: async () => {} },
    };

    createPluginWorker({
      discoverHosts: async () => ({
        hosts: [
          { hostId: "local", label: "Local", kind: "local" },
          { hostId: "env:Gcp", label: "Gcp", kind: "environment" },
        ],
      }),
      remoteOps: {
        listRepos: async () => [{ path: "/remote/repo", name: "repo", hasOverride: false }],
        runRemote: async (_env, args) => {
          if (args[0] === "status") {
            statusCalls += 1;
            const delObj = remoteDelegationEnabled
              ? { presence: "resting", route: "quiet_window", enabled: true, activeLease: null, remainingLeaseMs: null, remainingBudget: null, pendingDecisions: [] }
              : { presence: "online", route: "pep_blocked", reasonCode: "disabled_in_repo", enabled: false, activeLease: null, remainingLeaseMs: null, remainingBudget: null, pendingDecisions: [] };
            const polObj = {
              version: 1,
              delegation: { enabled: remoteDelegationEnabled, quiet_window: { start: "00:00", end: "23:59", timezone: "UTC" } },
              roles: { oracle: [{ agent: "claude", model: "claude-opus-5-5", effort: "high" }], reviewer: [{ agent: "codex", model: "gpt-6.2-astra", effort: "high" }] },
              rules: [{ default: true, then: { action: "review" } }],
            };
            return {
              ok: true,
              cliMissing: false,
              output: {
                schema_version: 1,
                protocol_version: 1,
                ok: true,
                command: "status",
                data: {
                  cliVersion: "4.4.0",
                  presence: delObj.presence,
                  paused: false,
                  pipelines: [],
                  delegation: delObj,
                  policy: { ok: true, source: remoteDelegationEnabled ? "global" : "repo", path: "/remote/repo/.owlgate/policy.yaml", layers: { global: "/home/u/.config/owlgate/policy.yaml", repo: remoteDelegationEnabled ? null : "/remote/repo/.owlgate/policy.yaml" }, hashes: { global: "gh1", repo: remoteDelegationEnabled ? null : "rh1" }, policy: polObj },
                  globalPolicy: { ok: true, source: "global", path: "/home/u/.config/owlgate/policy.yaml", layers: { global: "/home/u/.config/owlgate/policy.yaml", repo: null }, hashes: { global: "gh1", repo: null }, policy: polObj },
                },
              },
            };
          }
          if (args[0] === "config" && args[1] === "set") {
            remoteDelegationEnabled = false;
            return {
              ok: true,
              cliMissing: false,
              output: {
                schema_version: 1,
                protocol_version: 1,
                ok: true,
                command: "config",
                data: {
                  hash: "rh1",
                  globalHash: "gh1",
                  repoHash: "rh1",
                  path: "/remote/repo/.owlgate/policy.yaml",
                  policy: {
                    version: 1,
                    delegation: { enabled: false },
                    roles: { oracle: [{ agent: "claude", model: "claude-opus-5-5", effort: "high" }], reviewer: [{ agent: "codex", model: "gpt-6.2-astra", effort: "high" }] },
                    rules: [{ default: true, then: { action: "review" } }],
                  },
                },
              },
            };
          }
          if (args[0] === "presence" && args[1] === "online") {
            // Simulate an older remote CLI that fails to clear quiet_window.
            return { ok: true, cliMissing: false, output: { schema_version: 1, protocol_version: 1, ok: true, command: "presence", data: { presence: "online", revoked: 0 } } };
          }
          return { ok: true, cliMissing: false, output: { schema_version: 1, protocol_version: 1, ok: true, command: args[0] ?? "ok", data: {} } };
        },
      },
    })(pairedApi);

    const initialPaired = await pairedHandlers.get("v1.snapshot")!({ hostId: "env:Gcp", repoRoot: "/remote/repo", force: true }) as V1PanelSnapshot;
    expect(initialPaired.delegation?.enabled).toBe(true);
    expect(initialPaired.delegation?.presence).toBe("resting");

    // Older remote CLI still resting after presence online -> worker must return ok: false instead of false success.
    const staleRevoke = await pairedHandlers.get("v1.delegation.revokeLease")!({ hostId: "env:Gcp", repoRoot: "/remote/repo" }) as { ok: boolean; error?: string };
    expect(staleRevoke.ok).toBe(false);
    expect(staleRevoke.error).toContain("quiet_window");

    const callsBeforeSave = statusCalls;
    const saveRes = await pairedHandlers.get("v1.config.save")!({
      hostId: "env:Gcp",
      scope: "repo",
      repoRoot: "/remote/repo",
      patch: { delegation: { enabled: false } },
    }) as { ok: boolean; snapshot?: V1PanelSnapshot };
    expect(saveRes.ok).toBe(true);
    expect(statusCalls).toBeGreaterThan(callsBeforeSave);
    expect(saveRes.snapshot?.delegation?.enabled).toBe(false);
    expect(saveRes.snapshot?.delegation?.presence).toBe("online");
  });
});
