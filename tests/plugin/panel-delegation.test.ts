import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildDelegationTimezoneOptions,
  CUSTOM_TIMEZONE_OPTION,
  DELEGATION_SCRIPT_DEMOS,
} from "../../src/apps/plugin/panel/delegation.js";
import { buildPairedEnvSnapshot, reviewRemoteDelegationDecision } from "../../src/apps/plugin/remote-host-service.js";
import type { PolicySummaryView, V1DelegationLeaseActionResult, V1PanelSnapshot } from "../../src/apps/plugin/v1-panel-service.js";
import { createPluginWorker } from "../../src/apps/plugin/worker.js";
import { collectText, findNodes, flushMicrotasks as flush, mountPanel as mountSharedPanel } from "./helpers/panel-harness.js";

function mountPanel(
  requests: Record<string, (payload?: unknown) => unknown>,
  initialStorage: Record<string, unknown> = {},
) {
  const h = mountSharedPanel({ requests, locale: "zh-CN", initialStorage });
  return {
    ...h,
    Panel: () => h.render("panel-delegation"),
  };
}

const BASE_POLICY: PolicySummaryView = {
  source: "global",
  path: "/home/dev/.config/owlgate/policy.yaml",
  layers: { global: "/home/dev/.config/owlgate/policy.yaml", repo: null },
  fieldSources: {
    "delegation.quiet_window": "global",
    "delegation.script": "global",
    "delegation.enabled": "global",
  },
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
  rules: [{ index: 0, when: "default", then: "review", title: "其余代码改动（兜底）", actionLabel: "标准审查", actionTone: "success" }],
};

describe("Panel delegation UI placement, lease drawer, handover, and P2 remote guard", () => {
  it("renders 托管 collapsible directly between Oracle and 额度保底 with 2 rows in Global and 1 switch in Repo", async () => {
    const savedPatches: unknown[] = [];
    const testScriptCalls: unknown[] = [];
    const snap: V1PanelSnapshot = {
      hostId: "local",
      hosts: [
        { hostId: "local", label: "本地", kind: "local", reachable: true, stale: false },
        { hostId: "env:Gcp", label: "Gcp", kind: "environment", reachable: true, stale: false },
      ],
      repos: [{ path: "/repo", name: "owlgate", hasOverride: false }],
      repoRoot: "/repo",
      pluginVersion: "3.1.0",
      cliVersion: "3.1.0",
      cliMissing: false,
      cliUpdateAvailable: false,
      presence: "online",
      delegation: { presence: "online", route: "default_online", enabled: true, activeLease: null, remainingLeaseMs: null, remainingBudget: null, scriptProbe: null, pendingDecisions: [] },
      paused: false,
      pipelines: [],
      policy: BASE_POLICY,
      globalPolicy: BASE_POLICY,
      refreshedAt: "2026-12-09T02:00:00.000Z",
    };

    const h = mountPanel(
      {
        "v1.workspaceHost": () => ({ hostId: "local", workspaceId: "ws-1", repoRoot: "/repo", worktreePath: "/repo", displayName: "owlgate" }),
        "v1.snapshot": () => snap,
        "v1.models.list": () => ({ ok: true, hostId: "local", models: [] }),
        "v1.quotas.list": () => ({ ok: true, hostId: "local", agents: [] }),
        "v1.config.show": (p) => ({ ok: true, scope: (p as { scope?: string })?.scope ?? "global", policy: BASE_POLICY }),
        "v1.config.save": (p) => {
          savedPatches.push(p);
          return { ok: true, policy: BASE_POLICY, snapshot: snap };
        },
        "v1.delegation.testScript": (p) => {
          testScriptCalls.push(p);
          return { ok: true, script: "~/.config/owlgate/probes/holiday-cn.mjs", state: "resting", reason: "周末" };
        },
      },
      { panelTab: "settings", settingsTab: "review", settingsScope: "__global__", activeHost: "local" },
    );
    h.setup({ subscriptions: [] });
    await flush();

    // Global scope: verify collapsible order (托管 right before 额度保底, after Oracle)
    const globalTree = h.Panel();
    const globalText = collectText(globalTree);
    const idxOracle = globalText.indexOf("Oracle 方案 · 决策 · 仲裁");
    const idxDelegation = globalText.indexOf("托管");
    const idxQuota = globalText.indexOf("额度保底");
    expect(idxOracle).toBeGreaterThan(-1);
    expect(idxDelegation).toBeGreaterThan(idxOracle);
    expect(idxQuota).toBeGreaterThan(idxDelegation);

    const collapsibles = findNodes(globalTree, (n) => n.type === "Collapsible");
    const titles = collapsibles.map((c) => c.props["title"]);
    expect(titles).toEqual(["托管", "额度保底", "循环与轮换"]);

    // Verify Global 托管 collapsible controls: quiet window input, timezone select, custom script input + demo toggle
    const delegationCol = collapsibles[0]!;
    const delInputs = findNodes(delegationCol, (n) => n.type === "Input");
    const delSelects = findNodes(delegationCol, (n) => n.type === "Select");
    expect(delInputs.map((i) => i.props["label"])).toEqual(["默认托管时段", "自定义脚本路径"]);
    expect(delSelects.map((s) => s.props["label"])).toEqual(["时区"]);
    expect(delSelects[0]!.props["value"]).toBe("Asia/Shanghai");
    expect(findNodes(delegationCol, (n) => n.type === "Switch")).toHaveLength(0);

    // Custom timezone mode: selecting __custom__ keeps Select on __custom__, never writes __custom__ into draft, and opens custom Input
    (delSelects[0]!.props["onChange"] as (v: string) => void)(CUSTOM_TIMEZONE_OPTION);
    const customTree = h.Panel();
    const customCol = findNodes(customTree, (n) => n.type === "Collapsible" && n.props["title"] === "托管")[0]!;
    const customSelect = findNodes(customCol, (n) => n.type === "Select" && n.props["label"] === "时区")[0]!;
    expect(customSelect.props["value"]).toBe(CUSTOM_TIMEZONE_OPTION);
    const customTzInput = findNodes(customCol, (n) => n.type === "Input" && n.props["label"] === "自定义 IANA 时区")[0]!;
    expect(customTzInput.props["value"]).toBe("Asia/Shanghai");
    (customTzInput.props["onChange"] as (v: string) => void)("Europe/Am");
    const typingCol = findNodes(h.Panel(), (n) => n.type === "Collapsible" && n.props["title"] === "托管")[0]!;
    const typingSelect = findNodes(typingCol, (n) => n.type === "Select" && n.props["label"] === "时区")[0]!;
    expect(typingSelect.props["value"]).toBe(CUSTOM_TIMEZONE_OPTION);
    const typingOpts = typingSelect.props["options"] as Array<{ value: string }>;
    expect(typingOpts.some((o) => o.value === "Europe/Am")).toBe(false);
    // Switching back to a preset exits custom mode and restores normal Select value
    (typingSelect.props["onChange"] as (v: string) => void)("Asia/Tokyo");
    const presetCol = findNodes(h.Panel(), (n) => n.type === "Collapsible" && n.props["title"] === "托管")[0]!;
    expect(findNodes(presetCol, (n) => n.type === "Input" && n.props["label"] === "自定义 IANA 时区")).toHaveLength(0);
    expect(findNodes(presetCol, (n) => n.type === "Select" && n.props["label"] === "时区")[0]!.props["value"]).toBe("Asia/Tokyo");

    // Expand script demo, switch preset, and fill path
    const demoToggle = findNodes(presetCol, (n) => n.type === "Button" && collectText(n) === "查看示例")[0]!;
    (demoToggle.props["onPress"] as () => void)();
    const demoCol = findNodes(h.Panel(), (n) => n.type === "Collapsible" && n.props["title"] === "托管")[0]!;
    expect(findNodes(demoCol, (n) => n.type === "CodeView")).toHaveLength(1);
    expect(collectText(demoCol)).toContain("weekend-probe.mjs");
    const holidayBtn = findNodes(demoCol, (n) => n.type === "Button" && collectText(n) === "中国节假日")[0]!;
    (holidayBtn.props["onPress"] as () => void)();
    const holidayCol = findNodes(h.Panel(), (n) => n.type === "Collapsible" && n.props["title"] === "托管")[0]!;
    expect(collectText(holidayCol)).toContain("holiday-cn.mjs");
    const fillPathBtn = findNodes(holidayCol, (n) => n.type === "Button" && collectText(n) === "填入路径")[0]!;
    (fillPathBtn.props["onPress"] as () => void)();
    const filledCol = findNodes(h.Panel(), (n) => n.type === "Collapsible" && n.props["title"] === "托管")[0]!;
    expect(findNodes(filledCol, (n) => n.type === "Input" && n.props["label"] === "自定义脚本路径")[0]!.props["value"]).toBe("~/.config/owlgate/probes/holiday-cn.mjs");

    // Undo draft changes before testing repo switch below
    const undoBtn = findNodes(h.Panel(), (n) => n.type === "Button" && collectText(n) === "撤销")[0]!;
    (undoBtn.props["onPress"] as () => void)();

    // Click 测试 button inside 托管
    const cleanCol = findNodes(h.Panel(), (n) => n.type === "Collapsible" && n.props["title"] === "托管")[0]!;
    const testBtn = findNodes(cleanCol, (n) => n.type === "Button" && collectText(n) === "测试")[0]!;
    (testBtn.props["onPress"] as () => void)();
    await flush();
    expect(testScriptCalls).toHaveLength(1);
    expect(collectText(h.Panel())).toContain("脚本正常 · 当前托管（周末）");

    // Switch to Repo scope: verify ONLY 1 switch (`允许本仓库托管`) inside 托管
    const repoSegBtn = findNodes(h.Panel(), (n) => n.type === "Button" && collectText(n).startsWith("本仓库"))[0]!;
    (repoSegBtn.props["onPress"] as () => void)();
    await flush();

    const repoDelCol = findNodes(h.Panel(), (n) => n.type === "Collapsible" && n.props["title"] === "托管")[0]!;
    const repoSwitches = findNodes(repoDelCol, (n) => n.type === "Switch");
    expect(repoSwitches).toHaveLength(1);
    expect(repoSwitches[0]!.props["label"]).toBe("允许本仓库托管");
    expect(findNodes(repoDelCol, (n) => n.type === "Input")).toHaveLength(0);

    // Toggle repo switch off and save -> patch only contains delegation.enabled (never global-only keys)
    (repoSwitches[0]!.props["onChange"] as (v: boolean) => void)(false);
    await flush();
    const saveBtn = findNodes(h.Panel(), (n) => n.type === "Button" && collectText(n) === "保存")[0]!;
    (saveBtn.props["onPress"] as () => void)();
    await flush();
    expect(savedPatches).toHaveLength(1);
    expect((savedPatches[0] as { patch?: { delegation?: unknown } }).patch?.delegation).toEqual({ enabled: false });
  });

  it("opens lease drawer, grants/revokes lease, and renders handover decisions with accept/rollback", async () => {
    const grantCalls: unknown[] = [];
    const revokeCalls: unknown[] = [];
    const reviewCalls: unknown[] = [];

    let snap: V1PanelSnapshot = {
      hostId: "local",
      hosts: [
        { hostId: "local", label: "本地", kind: "local", reachable: true, stale: false },
        { hostId: "env:Gcp", label: "Gcp", kind: "environment", reachable: true, stale: false },
      ],
      repos: [{ path: "/repo", name: "owlgate", hasOverride: false }],
      repoRoot: "/repo",
      pluginVersion: "3.1.0",
      cliVersion: "3.1.0",
      cliMissing: false,
      cliUpdateAvailable: false,
      presence: "online",
      delegation: { presence: "online", route: "default_online", enabled: true, activeLease: null, remainingLeaseMs: null, remainingBudget: null, scriptProbe: null, pendingDecisions: [] },
      paused: false,
      pipelines: [],
      policy: BASE_POLICY,
      globalPolicy: BASE_POLICY,
      refreshedAt: "2026-12-09T02:00:00.000Z",
    };

    const h = mountPanel(
      {
        "v1.workspaceHost": () => ({ hostId: "local", workspaceId: "ws-1", repoRoot: "/repo", worktreePath: "/repo", displayName: "owlgate" }),
        "v1.snapshot": () => snap,
        "v1.delegation.grantLease": (p) => {
          grantCalls.push(p);
          snap = {
            ...snap,
            presence: "resting",
            delegation: {
              presence: "resting",
              route: "lease",
              enabled: true,
              activeLease: {
                leaseId: "lease-ui-1",
                scopeType: "repo",
                repo: "matrix7095/owlgate",
                maxDecisions: 5,
                usedDecisions: 1,
                grantedAt: "2026-12-09T02:00:00.000Z",
                expiresAt: "2026-12-09T06:00:00.000Z",
              },
              remainingLeaseMs: 3 * 3_600_000 + 20 * 60_000,
              remainingBudget: 4,
              scriptProbe: null,
              pendingDecisions: [
                {
                  caseId: "dec-ui-1",
                  leaseId: "lease-ui-1",
                  route: "auto_decide",
                  optionId: "opt_a",
                  confidence: "high",
                  rationale: "沿用现有缓存键，完全可逆",
                  compensationJson: JSON.stringify({ kind: "git_revert", baseSha: "abcdef1234567" }),
                  reviewStatus: "pending",
                  reviewedAt: null,
                  createdAt: "2026-12-09T02:10:00.000Z",
                },
              ],
            },
          };
          return {
            ok: true,
            snapshot: snap,
            skippedHosts: [{ hostId: "env:Gcp", label: "Gcp", reason: "CLI 版本过旧" }],
          };
        },
        "v1.delegation.revokeLease": (p) => {
          revokeCalls.push(p);
          snap = { ...snap, presence: "online", delegation: { ...snap.delegation!, presence: "online", activeLease: null, remainingLeaseMs: null } };
          return { ok: true, snapshot: snap };
        },
        "v1.delegation.reviewDecision": (p) => {
          reviewCalls.push(p);
          return { ok: true, message: "已确认采纳", snapshot: snap };
        },
      },
      { panelTab: "timeline", listScope: "host", activeHost: "local" },
    );
    h.setup({ subscriptions: [] });
    await flush();

    // Open lease drawer from footer 托管 button
    const openBtn = findNodes(h.Panel(), (n) => n.type === "Button" && collectText(n) === "托管")[0]!;
    (openBtn.props["onPress"] as () => void)();
    const drawerText = collectText(h.Panel());
    expect(drawerText).toContain("签发托管租约");
    expect(drawerText).toContain("至 09:00");

    // Pick 至 09:00 and toggle sync remote hosts, then click 签发租约
    const untilBtn = findNodes(h.Panel(), (n) => n.type === "Button" && collectText(n) === "至 09:00")[0]!;
    (untilBtn.props["onPress"] as () => void)();
    const syncSwitch = findNodes(h.Panel(), (n) => n.type === "Switch" && String(n.props["label"]).includes("远端主机"))[0]!;
    (syncSwitch.props["onChange"] as (v: boolean) => void)(true);
    const submitBtn = findNodes(h.Panel(), (n) => n.type === "Button" && collectText(n) === "签发租约")[0]!;
    (submitBtn.props["onPress"] as () => void)();
    await flush();

    expect(grantCalls[0]).toEqual(expect.objectContaining({
      hostId: "local",
      untilClock: "09:00",
      syncRemoteHosts: true,
    }));
    const activeText = collectText(h.Panel());
    expect(activeText).toContain("托管中 · 剩 3h20m");
    expect(activeText).toContain("1 台远端主机已跳过");
    expect(activeText).toContain("待审阅托管决策");
    expect(activeText).toContain("基准 abcdef1 · 仅回滚本决策提交");

    // Click 确认采纳 in handover section
    const acceptBtn = findNodes(h.Panel(), (n) => n.type === "Button" && collectText(n) === "确认采纳")[0]!;
    (acceptBtn.props["onPress"] as () => void)();
    await flush();
    expect(reviewCalls[0]).toEqual(expect.objectContaining({ caseId: "dec-ui-1", action: "accept" }));

    // Click 撤销租约 in footer
    const revokeBtn = findNodes(h.Panel(), (n) => n.type === "Button" && collectText(n) === "撤销租约")[0]!;
    (revokeBtn.props["onPress"] as () => void)();
    await flush();
    expect(revokeCalls).toHaveLength(1);
    expect(collectText(h.Panel())).toContain("运行中");
  });

  it("drops legacy v1.presence.set RPC and surfaces remote lease errors without calling bare presence", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "owlgate-p2-worker-"));
    const remoteCmds: string[][] = [];
    const handlers = new Map<string, (req?: unknown) => Promise<unknown>>();
    try {
      createPluginWorker({
        v1DbPath: join(tmpDir, "v1.sqlite"),
        discoverHosts: async () => ({
          hosts: [
            { hostId: "local", label: "本地", kind: "local" },
            { hostId: "env:OldGcp", label: "OldGcp", kind: "environment", envName: "OldGcp" },
          ],
        }),
        remoteOps: {
          listRepos: async () => [{ path: "/srv/app", name: "app" }],
          runRemote: async (_env, args) => {
            remoteCmds.push([...args]);
            if (args[0] === "presence" && args[1] === "resting") {
              return { ok: false, output: null, error: "unknown flag --for; upgrade remote owlgate CLI" };
            }
            return {
              ok: true,
              output: {
                schema_version: 1,
                ok: true,
                command: args[0] ?? "status",
                protocol_version: 1,
                data: {
                  cliVersion: "3.0.0",
                  presence: "online",
                  paused: false,
                  pipelines: [],
                  policy: { ok: true, source: "default", path: "policy/default.yaml", policy: { version: 1, roles: { oracle: [], reviewer: [] }, rules: [{ default: null, then: { action: "review" } }] } },
                },
              },
            };
          },
        },
      })({
        log: () => {},
        host: { call: async () => null },
        panels: { handle: (m, fn) => { handlers.set(m, fn as (req?: unknown) => Promise<unknown>); }, post: () => {} },
        hooks: { on: () => {} },
        storage: { get: async () => null, set: async () => {} },
      });

      expect(handlers.has("v1.presence.set")).toBe(false);

      const directRes = (await handlers.get("v1.delegation.grantLease")!({
        hostId: "env:OldGcp",
        scopeType: "global",
        forDuration: "2h",
      })) as V1DelegationLeaseActionResult;
      expect(directRes.ok).toBe(false);
      expect(directRes.error).toContain("upgrade remote owlgate CLI");

      const syncRes = (await handlers.get("v1.delegation.grantLease")!({
        hostId: "local",
        scopeType: "global",
        forDuration: "2h",
        syncRemoteHosts: true,
      })) as V1DelegationLeaseActionResult;
      expect(syncRes.ok).toBe(true);
      expect(syncRes.skippedHosts).toHaveLength(1);
      expect(syncRes.skippedHosts?.[0]?.label).toBe("OldGcp");
      expect(remoteCmds.every((c) => c[0] !== "presence" || c.includes("--for"))).toBe(true);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("requires verified live origin identity on repo-only sync (rejecting local/<name> fallbacks and stale pipeline entries) (F4), and surfaces manualRequired on rollback (F5)", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "owlgate-f4f5-"));
    const originlessLocalDir = join(tmpDir, "service");
    const remoteCmds: Array<{ env: string; args: string[] }> = [];
    const handlers = new Map<string, (req?: unknown) => Promise<unknown>>();
    try {
      // Create an originless local git repo named "service" (production slug = "local/service")
      execFileSync("git", ["init", "-b", "main", originlessLocalDir], { stdio: "ignore" });
      execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: originlessLocalDir });
      execFileSync("git", ["config", "user.name", "Test"], { cwd: originlessLocalDir });
      writeFileSync(join(originlessLocalDir, "a.ts"), "export const a = 1;\n", "utf8");
      execFileSync("git", ["add", "."], { cwd: originlessLocalDir });
      execFileSync("git", ["commit", "-m", "init"], { cwd: originlessLocalDir, stdio: "ignore" });

      createPluginWorker({
        v1DbPath: join(tmpDir, "v1.sqlite"),
        discoverHosts: async () => ({
          hosts: [
            { hostId: "local", label: "本地", kind: "local" },
            { hostId: "env:ExactMatchRenamed", label: "ExactMatchRenamed", kind: "environment", envName: "ExactMatchRenamed" },
            { hostId: "env:ChangedOriginStalePipe", label: "ChangedOriginStalePipe", kind: "environment", envName: "ChangedOriginStalePipe" },
            { hostId: "env:OriginlessRemote", label: "OriginlessRemote", kind: "environment", envName: "OriginlessRemote" },
          ],
        }),
        remoteOps: {
          listRepos: async (envName) => {
            if (envName === "ExactMatchRenamed") return [{ path: "/srv/renamed-checkout", name: "renamed-checkout" }];
            if (envName === "ChangedOriginStalePipe") return [{ path: "/srv/owlgate", name: "owlgate" }];
            return [{ path: "/srv/service", name: "service" }];
          },
          runRemote: async (envName, args) => {
            remoteCmds.push({ env: envName, args: [...args] });
            if (args[0] === "status") {
              const isRenamed = envName === "ExactMatchRenamed";
              const isChanged = envName === "ChangedOriginStalePipe";
              return {
                ok: true,
                output: {
                  schema_version: 1, ok: true, command: "status", protocol_version: 1,
                  data: {
                    cliVersion: "3.1.0",
                    repo: isRenamed ? "matrix7095/owlgate" : isChanged ? "other-org/owlgate" : "local/service",
                    verifiedOriginRepo: isRenamed ? "matrix7095/owlgate" : isChanged ? "other-org/owlgate" : null,
                    presence: "online", paused: false,
                    // Stale historical pipeline entry at /srv/owlgate claiming matrix7095/owlgate despite changed live origin!
                    pipelines: isChanged ? [{ worktreePath: "/srv/owlgate", repo: "matrix7095/owlgate", branch: "main", updatedAt: "2026-12-01T00:00:00Z", state: "pass", totals: { durationMs: 0, tokens: 0, findings: 0, resolved: 0, open: 0 }, steps: [], findings: [] }] : [],
                    delegation: { presence: "online", route: "default_online" },
                    policy: { ok: true, source: "default", path: "policy/default.yaml", policy: { version: 1, roles: { oracle: [], reviewer: [] }, rules: [{ default: null, then: { action: "review" } }] } },
                  },
                },
              };
            }
            if (args[0] === "presence" && args[1] === "resting") {
              return {
                ok: true,
                output: {
                  schema_version: 1, ok: true, command: "presence", protocol_version: 1,
                  data: {
                    presence: "resting",
                    lease: { leaseId: "l-rem", scopeType: args.includes("--repo") ? "repo" : "global", repo: args.includes("--repo") ? "matrix7095/owlgate" : null, maxDecisions: 5, usedDecisions: 0, grantedAt: "2026-12-09T00:00:00Z", expiresAt: "2026-12-09T04:00:00Z" },
                  },
                },
              };
            }
            return { ok: true, output: { schema_version: 1, ok: true, command: args[0] ?? "unknown", protocol_version: 1, data: {} } };
          },
        },
      })({
        log: () => {},
        host: { call: async () => null },
        panels: { handle: (m, fn) => { handlers.set(m, fn as (req?: unknown) => Promise<unknown>); }, post: () => {} },
        hooks: { on: () => {} },
        storage: { get: async () => null, set: async () => {} },
      });

      // Warm snapshot cache for ChangedOriginStalePipe so stale pipeline entry is in memory
      await handlers.get("v1.snapshot")!({ hostId: "env:ChangedOriginStalePipe" });

      // F4 Case 1: Originless local repo ("local/service") must NOT sync to OriginlessRemote ("local/service")
      remoteCmds.length = 0;
      const originlessSync = (await handlers.get("v1.delegation.grantLease")!({
        hostId: "local",
        repoRoot: originlessLocalDir,
        scopeType: "repo",
        forDuration: "2h",
        syncRemoteHosts: true,
      })) as V1DelegationLeaseActionResult;
      expect(originlessSync.ok).toBe(true);
      expect(remoteCmds.some((c) => c.args[0] === "presence" && c.args[1] === "resting")).toBe(false);
      expect(originlessSync.skippedHosts).toHaveLength(3);

      // F4 Case 2: Verified local origin -> matches ExactMatchRenamed (/srv/renamed-checkout), skips ChangedOriginStalePipe (live origin beats stale pipeline!) and OriginlessRemote
      remoteCmds.length = 0;
      const repoSync = (await handlers.get("v1.delegation.grantLease")!({
        hostId: "local",
        repoRoot: process.cwd(),
        scopeType: "repo",
        forDuration: "2h",
        syncRemoteHosts: true,
      })) as V1DelegationLeaseActionResult;
      expect(repoSync.ok).toBe(true);
      const exactGrant = remoteCmds.find((c) => c.env === "ExactMatchRenamed" && c.args[0] === "presence" && c.args[1] === "resting");
      expect(exactGrant?.args).toContain("--repo");
      expect(exactGrant?.args).toContain("--repo-root");
      expect(exactGrant?.args).toContain("/srv/renamed-checkout");
      expect(exactGrant?.args).not.toContain("--global");
      expect(remoteCmds.some((c) => c.env === "ChangedOriginStalePipe" && c.args[0] === "presence")).toBe(false);
      expect(remoteCmds.some((c) => c.env === "OriginlessRemote" && c.args[0] === "presence")).toBe(false);
      expect(repoSync.skippedHosts?.map((s) => s.hostId).sort()).toEqual(["env:ChangedOriginStalePipe", "env:OriginlessRemote"]);

      // F4 Case 3: Explicit global sync -> all 3 capable remotes receive --global
      remoteCmds.length = 0;
      const globalSync = (await handlers.get("v1.delegation.grantLease")!({
        hostId: "local",
        scopeType: "global",
        forDuration: "2h",
        syncRemoteHosts: true,
      })) as V1DelegationLeaseActionResult;
      expect(globalSync.ok).toBe(true);
      expect(remoteCmds.filter((c) => c.args[0] === "presence" && c.args[1] === "resting" && c.args.includes("--global"))).toHaveLength(3);

      // F5: Remote reviewDecision inspects executed/manualRequired before res.ok (real CLI envelope for manual rollback vs executed Git rollback)
      const manualRes = await reviewRemoteDelegationDecision("HasRepo", "dec-manual", "rollback", {
        runRemote: async () => ({
          ok: true,
          output: {
            schema_version: 1, ok: true, command: "decide-review", protocol_version: 1,
            data: {
              caseId: "dec-manual", reviewStatus: "pending", executed: false, manualRequired: true,
              compensation: { kind: "command", summary: "Reset cache", command: "rm -rf .cache/idx" },
              nextCommand: "owlgate decide-review dec-manual --rollback --confirm-manual",
            },
          },
        }),
      });
      expect(manualRes.ok).toBe(false);
      expect(manualRes.manualRequired).toBe(true);
      expect(manualRes.error).toContain("Manual rollback required");
      expect(manualRes.error).toContain("rm -rf .cache/idx");

      const execRes = await reviewRemoteDelegationDecision("HasRepo", "dec-git", "rollback", {
        runRemote: async () => ({
          ok: true,
          output: {
            schema_version: 1, ok: true, command: "decide-review", protocol_version: 1,
            data: { caseId: "dec-git", reviewStatus: "rolled_back", executed: true },
          },
        }),
      });
      expect(execRes.ok).toBe(true);
      expect(execRes.message).toContain("Rolled back dec-git");
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("renders worktree status icon as a single toggle with style-aware hover tooltip and no style selector", async () => {
    const badgeCalls: unknown[] = [];
    let badgeState: { enabled: boolean; style: "emoji" | "minimal" | "text" } = { enabled: true, style: "emoji" };
    const mkSnap = (): V1PanelSnapshot => ({
      hostId: "local",
      hosts: [{ hostId: "local", label: "本地", kind: "local", reachable: true, stale: false }],
      repos: [{ path: "/repo", name: "owlgate", hasOverride: false }],
      repoRoot: "/repo",
      pluginVersion: "3.2.0",
      cliVersion: "3.2.0",
      cliMissing: false,
      cliUpdateAvailable: false,
      presence: "online",
      paused: false,
      worktreeBadge: badgeState,
      pipelines: [],
      policy: BASE_POLICY,
      globalPolicy: BASE_POLICY,
      refreshedAt: "2026-12-10T02:00:00.000Z",
    });

    const h = mountPanel(
      {
        "v1.workspaceHost": () => ({ hostId: "local", workspaceId: "ws-1", repoRoot: "/repo", worktreePath: "/repo", displayName: "owlgate" }),
        "v1.snapshot": () => mkSnap(),
        "v1.guidance.status": () => ({ ok: true, hostId: "local", status: { enabled: true, agents: [] } }),
        "v1.worktreeBadge.set": (p) => {
          badgeCalls.push(p);
          const req = p as { enabled?: boolean };
          badgeState = { ...badgeState, enabled: req.enabled ?? badgeState.enabled };
          return { ok: true, snapshot: mkSnap() };
        },
      },
      { panelTab: "settings", settingsTab: "system", activeHost: "local" },
    );
    h.setup({ subscriptions: [] });
    await flush();

    const tree = h.Panel();
    expect(findNodes(tree, (n) => n.type === "Select" && n.props["label"] === "图标样式")).toHaveLength(0);
    expect(collectText(tree)).not.toContain("方案中 💡");

    const infoBtn = findNodes(tree, (n) => n.type === "IconButton" && n.props["icon"] === "info" && n.props["label"] === "工作区状态图标说明")[0]!;
    expect(String(infoBtn.props["tooltip"])).toContain("方案中 💡");
    expect(String(infoBtn.props["tooltip"])).toContain("需人工 ❗");

    // Clicking the info icon expands the explanation inline without side effects
    (infoBtn.props["onPress"] as () => void)();
    expect(collectText(h.Panel())).toContain("方案中 💡");
    expect(badgeCalls).toHaveLength(0);

    // Toggling the single switch sends only enabled (no style selector)
    const badgeSwitch = findNodes(h.Panel(), (n) => n.type === "Switch" && n.props["label"] === "已开启")[0]!;
    (badgeSwitch.props["onChange"] as (v: boolean) => void)(false);
    await flush();
    expect(badgeCalls).toEqual([expect.objectContaining({ hostId: "local", repoRoot: "/repo", enabled: false, locale: "zh-CN" })]);
    expect("style" in (badgeCalls[0] as Record<string, unknown>)).toBe(false);
    expect(findNodes(h.Panel(), (n) => n.type === "Switch" && n.props["label"] === "已关闭")).toHaveLength(1);

    // Non-emoji CLI style updates tooltip text to match actual badges
    badgeState = { enabled: true, style: "minimal" };
    const hMin = mountPanel(
      {
        "v1.workspaceHost": () => ({ hostId: "local", workspaceId: "ws-1", repoRoot: "/repo", worktreePath: "/repo", displayName: "owlgate" }),
        "v1.snapshot": () => mkSnap(),
        "v1.guidance.status": () => ({ ok: true, hostId: "local", status: { enabled: true, agents: [] } }),
      },
      { panelTab: "settings", settingsTab: "system", activeHost: "local" },
    );
    hMin.setup({ subscriptions: [] });
    await flush();
    const minInfo = findNodes(hMin.Panel(), (n) => n.type === "IconButton" && n.props["label"] === "工作区状态图标说明")[0]!;
    expect(String(minInfo.props["tooltip"])).toContain("方案中 ◇");
    expect(String(minInfo.props["tooltip"])).toContain("CLI 极简符号样式");
  });

  it("keeps embedded holiday-cn demo in sync with templates/probes/holiday-cn.mjs and builds DST-aware timezone options", () => {
    const templateCode = readFileSync(join(process.cwd(), "templates/probes/holiday-cn.mjs"), "utf8").trim();
    const holidayDemo = DELEGATION_SCRIPT_DEMOS.find((d) => d.id === "holiday_cn")!;
    expect(holidayDemo.code.trim()).toBe(templateCode);

    const winterOpts = buildDelegationTimezoneOptions({
      currentTz: "Asia/Bangkok",
      systemTz: "Europe/Amsterdam",
      now: new Date("2026-01-15T12:00:00Z"),
    });
    expect(winterOpts[0]).toEqual(expect.objectContaining({ value: "Asia/Bangkok" }));
    expect(winterOpts[0]!.label).toContain("(current)");
    expect(winterOpts[1]).toEqual(expect.objectContaining({ value: "Europe/Amsterdam" }));
    expect(winterOpts[1]!.label).toContain("(system)");
    expect(winterOpts.at(-1)!.value).toBe(CUSTOM_TIMEZONE_OPTION);
    const laWinter = winterOpts.find((o) => o.value === "America/Los_Angeles")!;
    expect(laWinter.label).toContain("UTC-8");

    const zhOpts = buildDelegationTimezoneOptions({
      currentTz: "Asia/Bangkok",
      systemTz: "Europe/Amsterdam",
      now: new Date("2026-01-15T12:00:00Z"),
      locale: "zh-CN",
    });
    expect(zhOpts[0]!.label).toContain("（当前）");
    expect(zhOpts[1]!.label).toContain("（本机）");

    const summerOpts = buildDelegationTimezoneOptions({
      currentTz: "Asia/Bangkok",
      includeCurrent: false,
      now: new Date("2026-07-15T12:00:00Z"),
    });
    expect(summerOpts.some((o) => o.value === "Asia/Bangkok")).toBe(false);
    const laSummer = summerOpts.find((o) => o.value === "America/Los_Angeles")!;
    expect(laSummer.label).toContain("UTC-7");
  });

  it("F2: guards paired grants with positive capability proof and requires valid lease receipts across direct and syncRemoteHosts global/repo flows", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "owlgate-f2-lease-guard-"));
    const remoteCmds: Array<{ env: string; args: string[] }> = [];
    const handlers = new Map<string, (req?: unknown) => Promise<unknown>>();
    try {
      const basePolicyPayload = {
        ok: true,
        source: "default",
        path: "policy/default.yaml",
        policy: { version: 1, roles: { oracle: [], reviewer: [] }, rules: [{ default: null, then: { action: "review" } }] },
      };
      createPluginWorker({
        v1DbPath: join(tmpDir, "v1.sqlite"),
        discoverHosts: async () => ({
          hosts: [
            { hostId: "local", label: "本地", kind: "local" },
            { hostId: "env:LegacyAccept", label: "LegacyAccept", kind: "environment", envName: "LegacyAccept" },
            { hostId: "env:AutoDecideAccept", label: "AutoDecideAccept", kind: "environment", envName: "AutoDecideAccept" },
            { hostId: "env:CapableNoReceipt", label: "CapableNoReceipt", kind: "environment", envName: "CapableNoReceipt" },
            { hostId: "env:CapableValid", label: "CapableValid", kind: "environment", envName: "CapableValid" },
          ],
        }),
        remoteOps: {
          listRepos: async () => [{ path: "/srv/owlgate", name: "owlgate" }],
          runRemote: async (envName, args) => {
            remoteCmds.push({ env: envName, args: [...args] });
            if (args[0] === "status") {
              if (envName === "LegacyAccept") {
                return {
                  ok: true,
                  output: {
                    schema_version: 1, ok: true, command: "status", protocol_version: 1,
                    data: {
                      cliVersion: "1.9.0",
                      repo: "matrix7095/owlgate",
                      verifiedOriginRepo: "matrix7095/owlgate",
                      presence: "online",
                      paused: false,
                      pipelines: [],
                      policy: basePolicyPayload,
                    },
                  },
                };
              }
              if (envName === "AutoDecideAccept") {
                return {
                  ok: true,
                  output: {
                    schema_version: 1, ok: true, command: "status", protocol_version: 1,
                    data: {
                      cliVersion: "1.7.0",
                      repo: "matrix7095/owlgate",
                      verifiedOriginRepo: "matrix7095/owlgate",
                      presence: "resting",
                      paused: false,
                      pipelines: [],
                      delegation: { presence: "resting", route: "auto_decide" },
                      policy: basePolicyPayload,
                    },
                  },
                };
              }
              return {
                ok: true,
                output: {
                  schema_version: 1, ok: true, command: "status", protocol_version: 1,
                  data: {
                    cliVersion: "3.5.0",
                    repo: "matrix7095/owlgate",
                    verifiedOriginRepo: "matrix7095/owlgate",
                    presence: "online",
                    paused: false,
                    pipelines: [],
                    delegation: { presence: "online", route: "default_online", enabled: true, activeLease: null, pendingDecisions: [] },
                    policy: basePolicyPayload,
                  },
                },
              };
            }
            if (args[0] === "presence" && args[1] === "resting") {
              if (envName === "LegacyAccept" || envName === "AutoDecideAccept") {
                // Older host would silently accept bare presence resting without creating a bounded lease!
                return { ok: true, output: { schema_version: 1, ok: true, command: "presence", protocol_version: 1, data: { mode: "resting" } } };
              }
              if (envName === "CapableNoReceipt") {
                return { ok: true, output: { schema_version: 1, ok: true, command: "presence", protocol_version: 1, data: { presence: "resting" } } };
              }
              const isRepo = args.includes("--repo");
              return {
                ok: true,
                output: {
                  schema_version: 1, ok: true, command: "presence", protocol_version: 1,
                  data: {
                    presence: "resting",
                    lease: {
                      leaseId: isRepo ? "lease-cap-repo" : "lease-cap-global",
                      scopeType: isRepo ? "repo" : "global",
                      repo: isRepo ? "matrix7095/owlgate" : null,
                      maxDecisions: 5,
                      usedDecisions: 0,
                      grantedAt: "2026-12-11T00:00:00.000Z",
                      expiresAt: "2026-12-11T08:00:00.000Z",
                    },
                  },
                },
              };
            }
            return { ok: false, output: null, error: `unexpected ${args.join(" ")}` };
          },
        },
      })({
        log: () => {},
        host: { call: async () => null },
        panels: { handle: (m, fn) => { handlers.set(m, fn as (req?: unknown) => Promise<unknown>); }, post: () => {} },
        hooks: { on: () => {} },
        storage: { get: async () => null, set: async () => {} },
      });

      const grant = handlers.get("v1.delegation.grantLease")!;

      // 1) Incompatible hosts (missing delegation OR unrecognized auto_decide route) that would acknowledge presence mutation:
      // direct global & repo grants fail with upgrade guidance and send NO presence command.
      for (const incompatibleEnv of ["LegacyAccept", "AutoDecideAccept"] as const) {
        for (const scopeType of ["global", "repo"] as const) {
          remoteCmds.length = 0;
          const res = (await grant({
            hostId: `env:${incompatibleEnv}`,
            scopeType,
            ...(scopeType === "repo" ? { repoRoot: "/srv/owlgate" } : {}),
            forDuration: "2h",
          })) as V1DelegationLeaseActionResult;
          expect(res.ok).toBe(false);
          expect(res.error?.toLowerCase()).toContain("upgrade");
          expect(remoteCmds.some((c) => c.env === incompatibleEnv && c.args[0] === "presence")).toBe(false);
        }
      }

      // 2) Capable host returning missing lease receipt: direct global & repo grants fail.
      for (const scopeType of ["global", "repo"] as const) {
        const res = (await grant({
          hostId: "env:CapableNoReceipt",
          scopeType,
          ...(scopeType === "repo" ? { repoRoot: "/srv/owlgate" } : {}),
          forDuration: "2h",
        })) as V1DelegationLeaseActionResult;
        expect(res.ok).toBe(false);
        expect(res.error?.toLowerCase()).toContain("receipt");
      }

      // 3) Capable host returning valid lease receipt: direct global & repo grants succeed with receipt.
      const directGlobalOk = (await grant({ hostId: "env:CapableValid", scopeType: "global", forDuration: "2h" })) as V1DelegationLeaseActionResult;
      expect(directGlobalOk.ok).toBe(true);
      expect(directGlobalOk.lease?.leaseId).toBe("lease-cap-global");
      expect(directGlobalOk.lease?.scopeType).toBe("global");

      const directRepoOk = (await grant({ hostId: "env:CapableValid", scopeType: "repo", repoRoot: "/srv/owlgate", forDuration: "2h" })) as V1DelegationLeaseActionResult;
      expect(directRepoOk.ok).toBe(true);
      expect(directRepoOk.lease?.leaseId).toBe("lease-cap-repo");
      expect(directRepoOk.lease?.scopeType).toBe("repo");

      // 4) syncRemoteHosts (both global and repo): LegacyAccept & AutoDecideAccept receive NO grant and are skipped with upgrade guidance; CapableNoReceipt is skipped; CapableValid succeeds.
      for (const scopeType of ["global", "repo"] as const) {
        remoteCmds.length = 0;
        const syncRes = (await grant({
          hostId: "local",
          scopeType,
          ...(scopeType === "repo" ? { repoRoot: process.cwd() } : {}),
          forDuration: "2h",
          syncRemoteHosts: true,
        })) as V1DelegationLeaseActionResult;
        expect(syncRes.ok).toBe(true);
        expect(remoteCmds.some((c) => c.env === "LegacyAccept" && c.args[0] === "presence")).toBe(false);
        expect(remoteCmds.some((c) => c.env === "AutoDecideAccept" && c.args[0] === "presence")).toBe(false);
        expect(remoteCmds.some((c) => c.env === "CapableValid" && c.args[0] === "presence" && c.args[1] === "resting")).toBe(true);
        const skippedIds = (syncRes.skippedHosts ?? []).map((s) => s.hostId).sort();
        expect(skippedIds).toEqual(["env:AutoDecideAccept", "env:CapableNoReceipt", "env:LegacyAccept"]);
        for (const hostId of ["env:LegacyAccept", "env:AutoDecideAccept"] as const) {
          const skip = syncRes.skippedHosts?.find((s) => s.hostId === hostId);
          expect(skip?.reason.toLowerCase()).toContain("upgrade");
        }
      }

      // 5) Cold worker hydrated from persisted snapshotCache:v1 claiming a host was previously capable MUST still probe live before mutating!
      const cachedHandlers = new Map<string, (req?: unknown) => Promise<unknown>>();
      const cachedCmds: Array<{ env: string; args: readonly string[] }> = [];
      const persistedGoodSnap: V1PanelSnapshot = {
        hostId: "env:LegacyAccept",
        hosts: [
          { hostId: "local", label: "本地", kind: "local", reachable: true, stale: false },
          { hostId: "env:LegacyAccept", label: "LegacyAccept", kind: "environment", reachable: true, stale: false },
        ],
        repos: [{ path: "/srv/owlgate", name: "owlgate" }],
        repoRoot: "/srv/owlgate",
        pluginVersion: "3.5.0",
        cliVersion: "3.5.0",
        cliMissing: false,
        cliUpdateAvailable: false,
        presence: "online",
        delegation: { presence: "online", route: "default_online", enabled: true, activeLease: null, remainingLeaseMs: null, remainingBudget: null, scriptProbe: null, pendingDecisions: [] },
        paused: false,
        hostError: null,
        pipelines: [],
        policy: {
          source: "default", path: "policy/default.yaml", crossFamily: { reviewer: "prefer_cross", oracle: "prefer_cross" },
          review: { arbitrate_after: 3, max_rounds: 6, rotate_after_rounds: 3, rotate_after_tokens: 400000, timeout_minutes: 30 },
          oracleCandidates: [], reviewerCandidates: [], rules: [],
        },
        refreshedAt: "2026-12-11T00:00:00.000Z",
        dataStale: false,
        lastSuccessAt: "2026-12-11T00:00:00.000Z",
      };
      createPluginWorker({
        v1DbPath: join(tmpDir, "f2-hydrated.sqlite"),
        discoverHosts: async () => ({
          hosts: [
            { hostId: "local", label: "本地", kind: "local" },
            { hostId: "env:LegacyAccept", label: "LegacyAccept", kind: "environment", envName: "LegacyAccept" },
          ],
        }),
        remoteOps: {
          listRepos: async () => [{ path: "/srv/owlgate", name: "owlgate" }],
          runRemote: async (envName, args) => {
            cachedCmds.push({ env: envName, args });
            if (args[0] === "status") {
              // Live host is actually incompatible (no delegation)!
              return {
                ok: true,
                output: {
                  schema_version: 1, ok: true, command: "status", protocol_version: 1,
                  data: { cliVersion: "2.0.0", presence: "online", paused: false, pipelines: [] },
                },
              };
            }
            return { ok: true, output: { schema_version: 1, ok: true, command: "presence", protocol_version: 1, data: { mode: "resting" } } };
          },
        },
      })({
        log: () => {},
        host: { call: async () => null },
        panels: { handle: (m, fn) => { cachedHandlers.set(m, fn as (req?: unknown) => Promise<unknown>); }, post: () => {} },
        hooks: { on: () => {} },
        storage: {
          get: async (key) => (key === "snapshotCache:v1" ? { "env:LegacyAccept": persistedGoodSnap } : null),
          set: async () => {},
        },
      });
      const cachedGrant = cachedHandlers.get("v1.delegation.grantLease")!;
      const hydratedDirect = (await cachedGrant({ hostId: "env:LegacyAccept", scopeType: "global", forDuration: "2h" })) as V1DelegationLeaseActionResult;
      expect(hydratedDirect.ok).toBe(false);
      expect(hydratedDirect.error?.toLowerCase()).toContain("upgrade");
      expect(cachedCmds.some((c) => c.env === "LegacyAccept" && c.args[0] === "presence")).toBe(false);

      // 6) Invalid lease receipt where usedDecisions > maxDecisions is rejected.
      const badReceiptHandlers = new Map<string, (req?: unknown) => Promise<unknown>>();
      createPluginWorker({
        v1DbPath: join(tmpDir, "f2-bad-receipt.sqlite"),
        discoverHosts: async () => ({
          hosts: [
            { hostId: "local", label: "本地", kind: "local" },
            { hostId: "env:BadReceipt", label: "BadReceipt", kind: "environment", envName: "BadReceipt" },
          ],
        }),
        remoteOps: {
          listRepos: async () => [{ path: "/srv/owlgate", name: "owlgate" }],
          runRemote: async (_envName, args) => {
            if (args[0] === "status") {
              return {
                ok: true,
                output: {
                  schema_version: 1, ok: true, command: "status", protocol_version: 1,
                  data: {
                    cliVersion: "3.5.0", presence: "online", paused: false, pipelines: [],
                    delegation: { presence: "online", route: "default_online", enabled: true, activeLease: null, pendingDecisions: [] },
                  },
                },
              };
            }
            return {
              ok: true,
              output: {
                schema_version: 1, ok: true, command: "presence", protocol_version: 1,
                data: {
                  presence: "resting",
                  lease: { leaseId: "lease-bad", scopeType: "global", repo: null, maxDecisions: 5, usedDecisions: 6, grantedAt: "2026-12-11T00:00:00.000Z", expiresAt: "2026-12-11T08:00:00.000Z" },
                },
              },
            };
          },
        },
      })({
        log: () => {},
        host: { call: async () => null },
        panels: { handle: (m, fn) => { badReceiptHandlers.set(m, fn as (req?: unknown) => Promise<unknown>); }, post: () => {} },
        hooks: { on: () => {} },
        storage: { get: async () => null, set: async () => {} },
      });
      const badReceiptRes = (await badReceiptHandlers.get("v1.delegation.grantLease")!({ hostId: "env:BadReceipt", scopeType: "global", forDuration: "2h" })) as V1DelegationLeaseActionResult;
      expect(badReceiptRes.ok).toBe(false);
      expect(badReceiptRes.error?.toLowerCase()).toContain("receipt");
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("F3: validates live paired status fields (pipelines, cliVersion, delegation) independently, ignores cached knownCliVersion masking, and disables panel delegation controls until protocol is complete", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "owlgate-f3-status-compat-"));
    try {
      const hostList = [{ hostId: "env:Gcp", label: "Gcp", kind: "environment" as const, reachable: true, stale: false }];
      const completeData = {
        cliVersion: "3.5.0",
        presence: "online",
        paused: false,
        pipelines: [],
        delegation: { presence: "online", route: "default_online", enabled: true, activeLease: null, pendingDecisions: [] },
        policy: { ok: true, source: "default", path: "policy/default.yaml", policy: { version: 1, roles: { oracle: [], reviewer: [] }, rules: [{ default: null, then: { action: "review" } }] } },
      };
      const mkSnapFrom = async (data: Record<string, unknown>, knownCliVersion?: string | null) =>
        buildPairedEnvSnapshot("Gcp", {
          hostId: "env:Gcp",
          hosts: hostList,
          ...(knownCliVersion !== undefined ? { knownCliVersion } : {}),
          ops: {
            listRepos: async () => [{ path: "/srv/owlgate", name: "owlgate" }],
            runRemote: async () => ({
              ok: true,
              output: { schema_version: 1, ok: true, command: "status", protocol_version: 1, data },
            }),
          },
        });

      // Independent checks: missing pipelines, missing cliVersion (even with cached knownCliVersion), invalid cliVersion, missing delegation, invalid delegation
      const noPipelines = await mkSnapFrom({ ...completeData, pipelines: undefined });
      expect(noPipelines.hostError).toContain("pipelines");
      expect(noPipelines.hostError?.toLowerCase()).toContain("upgrade");
      expect(noPipelines.cliUpdateAvailable).toBe(true);

      const noVersionWithCache = await mkSnapFrom({ ...completeData, cliVersion: undefined }, "3.5.0");
      expect(noVersionWithCache.cliVersion).toBeNull();
      expect(noVersionWithCache.hostError).toContain("cliVersion");
      expect(noVersionWithCache.hostError?.toLowerCase()).toContain("upgrade");
      expect(noVersionWithCache.cliUpdateAvailable).toBe(true);

      const invalidVersion = await mkSnapFrom({ ...completeData, cliVersion: "not-semver" }, "3.5.0");
      expect(invalidVersion.cliVersion).toBeNull();
      expect(invalidVersion.hostError).toContain("cliVersion");
      expect(invalidVersion.hostError?.toLowerCase()).toContain("upgrade");

      const noDelegation = await mkSnapFrom({ ...completeData, delegation: undefined });
      expect(noDelegation.delegation).toBeUndefined();
      expect(noDelegation.hostError).toContain("delegation");
      expect(noDelegation.hostError?.toLowerCase()).toContain("upgrade");

      const invalidDelegation = await mkSnapFrom({ ...completeData, delegation: { presence: "away", route: "default_online" } });
      expect(invalidDelegation.delegation).toBeUndefined();
      expect(invalidDelegation.hostError).toContain("delegation");
      expect(invalidDelegation.hostError?.toLowerCase()).toContain("upgrade");

      const autoDecideRoute = await mkSnapFrom({
        ...completeData,
        presence: "resting",
        delegation: { presence: "resting", route: "auto_decide" },
      });
      expect(autoDecideRoute.delegation).toBeUndefined();
      expect(autoDecideRoute.cliUpdateAvailable).toBe(true);
      expect(autoDecideRoute.hostError).toContain("delegation");
      expect(autoDecideRoute.hostError?.toLowerCase()).toContain("upgrade");

      const leaseRouteWithoutLease = await mkSnapFrom({
        ...completeData,
        presence: "resting",
        delegation: { presence: "resting", route: "lease", activeLease: null },
      });
      expect(leaseRouteWithoutLease.delegation).toBeUndefined();
      expect(leaseRouteWithoutLease.cliUpdateAvailable).toBe(true);
      expect(leaseRouteWithoutLease.hostError).toContain("delegation");
      expect(leaseRouteWithoutLease.hostError?.toLowerCase()).toContain("upgrade");

      const onlineLeaseMismatch = await mkSnapFrom({
        ...completeData,
        presence: "online",
        delegation: {
          presence: "online",
          route: "lease",
          activeLease: {
            leaseId: "lease-mismatch-1",
            scopeType: "global",
            repo: null,
            maxDecisions: 5,
            usedDecisions: 0,
            grantedAt: "2026-12-11T00:00:00.000Z",
            expiresAt: "2026-12-11T08:00:00.000Z",
          },
        },
      });
      expect(onlineLeaseMismatch.delegation).toBeUndefined();
      expect(onlineLeaseMismatch.cliUpdateAvailable).toBe(true);
      expect(onlineLeaseMismatch.hostError).toContain("delegation");

      const restingDefaultOnlineMismatch = await mkSnapFrom({
        ...completeData,
        presence: "resting",
        delegation: { presence: "resting", route: "default_online" },
      });
      expect(restingDefaultOnlineMismatch.delegation).toBeUndefined();
      expect(restingDefaultOnlineMismatch.cliUpdateAvailable).toBe(true);
      expect(restingDefaultOnlineMismatch.hostError).toContain("delegation");

      // Worker path: cached valid cliVersion from first snapshot must NOT conceal missing cliVersion on a subsequent live response
      let liveStatusSeq = 0;
      const workerHandlers = new Map<string, (req?: unknown) => Promise<unknown>>();
      createPluginWorker({
        v1DbPath: join(tmpDir, "f3.sqlite"),
        discoverHosts: async () => ({
          hosts: [
            { hostId: "local", label: "本地", kind: "local" },
            { hostId: "env:Gcp", label: "Gcp", kind: "environment", envName: "Gcp" },
          ],
        }),
        remoteOps: {
          listRepos: async () => [{ path: "/srv/owlgate", name: "owlgate" }],
          runRemote: async () => {
            liveStatusSeq += 1;
            const data = liveStatusSeq === 1
              ? completeData
              : liveStatusSeq === 2
                ? { ...completeData, cliVersion: undefined }
                : liveStatusSeq === 3
                  ? { ...completeData, cliVersion: undefined }
                  : liveStatusSeq === 4
                    ? { ...completeData, delegation: undefined }
                    : { ...completeData, presence: "resting", delegation: { presence: "resting", route: "auto_decide" } };
            return { ok: true, output: { schema_version: 1, ok: true, command: "status", protocol_version: 1, data } };
          },
        },
      })({
        log: () => {},
        host: { call: async () => null },
        panels: { handle: (m, fn) => { workerHandlers.set(m, fn as (req?: unknown) => Promise<unknown>); }, post: () => {} },
        hooks: { on: () => {} },
        storage: { get: async () => null, set: async () => {} },
      });

      const firstLive = (await workerHandlers.get("v1.snapshot")!({ hostId: "env:Gcp", force: true })) as V1PanelSnapshot;
      expect(firstLive.cliVersion).toBe("3.5.0");
      expect(firstLive.hostError).toBeNull();
      const secondLiveMissingVer = (await workerHandlers.get("v1.snapshot")!({ hostId: "env:Gcp", force: true })) as V1PanelSnapshot;
      expect(secondLiveMissingVer.cliVersion).toBeNull();
      expect(secondLiveMissingVer.cliUpdateAvailable).toBe(true);
      expect(secondLiveMissingVer.hostError).toContain("cliVersion");
      expect(secondLiveMissingVer.hostError?.toLowerCase()).toContain("upgrade");
      // Non-forced snapshot with maxAgeMs must NOT resurrect firstLive from goodHostSnap after host became incompatible!
      const afterIncompatibleNonForced = (await workerHandlers.get("v1.snapshot")!({ hostId: "env:Gcp", maxAgeMs: 60_000 })) as V1PanelSnapshot;
      expect(afterIncompatibleNonForced.cliVersion).toBeNull();
      expect(afterIncompatibleNonForced.cliUpdateAvailable).toBe(true);
      expect(afterIncompatibleNonForced.hostError).toContain("cliVersion");
      // Same-version CLI missing delegation must also preserve cliUpdateAvailable through worker decorateSnapshot!
      const fourthLiveNoDelegation = (await workerHandlers.get("v1.snapshot")!({ hostId: "env:Gcp", force: true })) as V1PanelSnapshot;
      expect(fourthLiveNoDelegation.cliVersion).toBe("3.5.0");
      expect(fourthLiveNoDelegation.cliUpdateAvailable).toBe(true);
      expect(fourthLiveNoDelegation.hostError).toContain("delegation");
      // Same-version CLI with unrecognized delegation route (`auto_decide`) must also be flagged as incompatible through worker decorateSnapshot!
      const fifthLiveAutoDecide = (await workerHandlers.get("v1.snapshot")!({ hostId: "env:Gcp", force: true })) as V1PanelSnapshot;
      expect(fifthLiveAutoDecide.cliVersion).toBe("3.5.0");
      expect(fifthLiveAutoDecide.delegation).toBeUndefined();
      expect(fifthLiveAutoDecide.cliUpdateAvailable).toBe(true);
      expect(fifthLiveAutoDecide.hostError).toContain("delegation");
      expect(fifthLiveAutoDecide.hostError?.toLowerCase()).toContain("upgrade");

      // Panel rendering: incomplete snapshots (including real worker-decorated snapshots and pending decisions) surface CLI-outdated upgrade notice + Upgrade button and keep delegation controls unavailable
      const noPipelinesWithPending = await mkSnapFrom({
        ...completeData,
        pipelines: undefined,
        delegation: {
          ...completeData.delegation,
          pendingDecisions: [{
            caseId: "dec-incompat-1", leaseId: "lease-1", route: "lease", optionId: "opt_a",
            confidence: "high", rationale: "test", compensationJson: null, reviewStatus: "pending",
            reviewedAt: null, createdAt: "2026-12-11T00:00:00.000Z",
          }],
        },
      });
      for (const badSnap of [noPipelinesWithPending, secondLiveMissingVer, fourthLiveNoDelegation, autoDecideRoute, fifthLiveAutoDecide]) {
        const hBad = mountPanel(
          {
            "v1.workspaceHost": () => ({ hostId: "env:Gcp", workspaceId: "ws-gcp", repoRoot: "/srv/owlgate", worktreePath: "/srv/owlgate", displayName: "owlgate" }),
            "v1.snapshot": () => badSnap,
            "v1.models.list": () => ({ ok: true, hostId: "env:Gcp", models: [] }),
          },
          { panelTab: "timeline", listScope: "host", activeHost: "env:Gcp" },
        );
        hBad.setup({ subscriptions: [] });
        await flush();
        const tree = hBad.Panel();
        const txt = collectText(tree);
        expect(txt).toContain(badSnap.hostError!);
        expect(txt).toContain("CLI 需要升级");
        expect(txt).not.toContain("连接异常");
        expect(findNodes(tree, (n) => n.type === "Button" && collectText(n).includes("升级")).length).toBeGreaterThanOrEqual(2);
        expect(findNodes(tree, (n) => n.type === "Button" && ["托管", "切回在线", "撤销租约"].includes(collectText(n)))).toHaveLength(0);
        expect(findNodes(tree, (n) => n.type === "Button" && (collectText(n) === "接受" || collectText(n) === "回滚"))).toHaveLength(0);
        expect(txt).not.toContain("签发托管租约");
      }

      // Complete current-protocol snapshot stays usable in panel (delegation button opens drawer)
      const completeSnap = await mkSnapFrom(completeData);
      expect(completeSnap.hostError).toBeNull();
      const hGood = mountPanel(
        {
          "v1.workspaceHost": () => ({ hostId: "env:Gcp", workspaceId: "ws-gcp", repoRoot: "/srv/owlgate", worktreePath: "/srv/owlgate", displayName: "owlgate" }),
          "v1.snapshot": () => completeSnap,
          "v1.models.list": () => ({ ok: true, hostId: "env:Gcp", models: [] }),
        },
        { panelTab: "timeline", listScope: "host", activeHost: "env:Gcp" },
      );
      hGood.setup({ subscriptions: [] });
      await flush();
      const delegateBtn = findNodes(hGood.Panel(), (n) => n.type === "Button" && collectText(n) === "托管")[0];
      expect(delegateBtn).toBeDefined();
      (delegateBtn!.props["onPress"] as () => void)();
      expect(collectText(hGood.Panel())).toContain("签发托管租约");
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
