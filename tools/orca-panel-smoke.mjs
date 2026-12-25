import test from "node:test";
import assert from "node:assert/strict";
import { mount, mockHost } from "orca/testing";
import * as panel from "./src/apps/plugin/panel.tsx";
import { assertCleanMountedPanel } from "./orca-smoke-assert.mjs";

const snap = {
  hostId: "local",
  hosts: [
    { hostId: "local", label: "本地", kind: "local", reachable: true, stale: false },
    { hostId: "env:Gcp", label: "Gcp", kind: "environment", reachable: true, stale: false },
  ],
  repos: [{ path: "/repo", name: "owlgate", hasOverride: false, aliasPaths: ["/repo"] }],
  repoRoot: "/repo",
  pluginVersion: "3.4.0",
  cliVersion: "3.4.0",
  cliMissing: false,
  cliUpdateAvailable: false,
  localCliPath: "/home/dev/.local/bin/owlgate",
  connection: "本机 CLI",
  presence: "online",
  paused: false,
  delegation: {
    supported: true,
    presence: "online",
    route: "ask_human",
    reason: "当前处于在线工作时段",
    enabled: true,
    activeLease: null,
    remainingLeaseMs: null,
    remainingBudget: null,
    scriptProbe: { ok: true, state: "default", reason: "normal workday" },
    pendingDecisions: [],
  },
  worktreeBadge: { enabled: true, style: "emoji" },
  pipelines: [
    {
      worktreePath: "/repo",
      repo: "/repo",
      branch: "feat/v1",
      updatedAt: "2026-12-08T02:29:00.000Z",
      state: "pass",
      totals: {
        durationMs: 120000,
        tokens: 18420,
        findings: 1,
        resolved: 1,
        open: 0,
        blockers: 1,
        blockersResolved: 1,
        blockersOpen: 0,
        advisories: 0,
      },
      steps: [
        {
          key: "rev-1#1",
          caseId: "rev-1",
          role: "reviewer",
          kind: "review",
          label: "审查 R1",
          round: 1,
          agent: "codex",
          model: "gpt-6.2-astra",
          effort: "high",
          family: "openai",
          startedAt: "2026-12-08T02:27:00.000Z",
          endedAt: "2026-12-08T02:29:00.000Z",
          durationMs: 120000,
          tokens: 18420,
          verdict: "pass",
          conclusion: "PASS",
          summary: "全部问题已修复",
          trigger: { kind: "push", ruleIndex: 2, reason: "默认审查", headSha: "614a79b" },
          raised: [],
          resolved: [],
          sessionId: "sess-1",
          terminalHandle: "term-1",
          sessionAlive: false,
        },
      ],
      findings: [],
    },
  ],
  policy: {
    source: "default",
    path: "/repo/policy/default.yaml",
    crossFamily: { reviewer: "prefer_cross", oracle: "prefer_cross" },
    review: {
      arbitrate_after: 3,
      max_rounds: 6,
      rotate_after_rounds: 3,
      rotate_after_tokens: 400000,
      timeout_minutes: 30,
    },
    delegation: {
      enabled: true,
      quiet_window: { start: "23:00", end: "08:30", timezone: "Asia/Shanghai" },
      script: "~/.config/owlgate/probes/holiday-cn.mjs",
      default_lease_ttl: "8h",
      max_decisions_per_lease: 5,
      allowed_paths: null,
    },
    oracleCandidates: [{ agent: "claude", model: "claude-opus-5-5", effort: "xhigh" }],
    reviewerCandidates: [{ agent: "codex", model: "gpt-6.2-astra", effort: "high" }],
    rules: [
      {
        index: 0,
        when: "default",
        then: "review",
        title: "其余代码改动（兜底）",
        actionLabel: "标准审查",
        actionTone: "success",
      },
    ],
  },
  rubricsCatalog: [
    {
      id: "owlgate/reviewer-lean-diff",
      namespace: "owlgate",
      version: 1,
      description: "Keep diffs lean and flag over-engineering",
      roles: ["reviewer"],
      stages: ["review"],
      paths: ["**/*"],
      defaultEnforcement: "advisory",
      estimatedTokens: 150,
      sourcePath: "policy/rubrics/reviewer-lean-diff.md",
      hasPrecheck: false,
      preview: "### Lean Diff\nCheck diff scope and avoid dead code.",
    },
    {
      id: "owlgate/oracle-plan-sharpen",
      namespace: "owlgate",
      version: 1,
      description: "Pressure-test plans against first principles",
      roles: ["oracle"],
      stages: ["plan"],
      paths: ["**/*"],
      defaultEnforcement: "advisory",
      estimatedTokens: 130,
      sourcePath: "policy/rubrics/oracle-plan-sharpen.md",
      hasPrecheck: false,
      preview: "### Plan Sharpen\nValidate constraints before editing.",
    },
    {
      id: "repo/adr-discipline",
      namespace: "repo",
      version: 1,
      description: "Require ADRs for port or contract changes",
      roles: ["oracle", "reviewer"],
      stages: ["plan", "review"],
      paths: ["src/ports/**", "contracts/schemas/**"],
      defaultEnforcement: "advisory",
      estimatedTokens: 110,
      sourcePath: ".owlgate/rubrics/adr-discipline.md",
      hasPrecheck: false,
      preview: "### ADR Discipline\nRecord breaking contracts in docs/adr/.",
    },
  ],
  refreshedAt: "2026-12-08T02:30:00.000Z",
};

const settle = async (p) => {
  await p.settled();
  await new Promise((r) => setTimeout(r, 30));
  await p.settled();
};

const assertClean = (p, stage) => {
  assertCleanMountedPanel(p, stage);
};

test("timeline scopes, settings policy (with rubrics expand), and host/system pass Orca runtime layout validation", async () => {
  const host = mockHost({
    capabilities: ["storage:own"],
    storage: { "panel.locale": "zh-CN" },
    requests: {
      "v1.workspaceHost": {
        hostId: "local",
        workspaceId: null,
        repoRoot: "/repo",
        worktreePath: "/repo",
        displayName: "owlgate",
        branch: "feat/v1",
      },
      "v1.snapshot": {
        ...snap,
        pipelines: [...snap.pipelines, {
          ...snap.pipelines[0], worktreePath: "/repo/waiting", state: "human",
          steps: [{ ...snap.pipelines[0].steps[0], caseId: "rev-2", key: "rev-2#1", verdict: "human", conclusion: "ESCALATE_HUMAN" }],
        }],
      },
      "v1.models.list": {
        ok: true,
        hostId: "local",
        models: [
          {
            id: "claude/claude-opus-5-5",
            agent: "claude",
            model: "claude-opus-5-5",
            family: "claude",
            efforts: ["low", "medium", "high", "xhigh"],
          },
          {
            id: "codex/gpt-6.2-astra",
            agent: "codex",
            model: "gpt-6.2-astra",
            family: "openai",
            efforts: ["low", "medium", "high", "xhigh"],
          },
        ],
      },
      "v1.quotas.list": {
        ok: true,
        hostId: "local",
        agents: [
          {
            agent: "claude",
            status: "ok",
            session: { remainingPct: 96, usedPercent: 4, windowMinutes: 300 },
            weekly: { remainingPct: 13, usedPercent: 87, windowMinutes: 10080 },
          },
          {
            agent: "codex",
            status: "ok",
            session: null,
            weekly: { remainingPct: 100, usedPercent: 0, windowMinutes: 10080 },
          },
        ],
      },
      "v1.config.show": { ok: true, scope: "global", policy: snap.policy },
      "v1.config.save": { ok: true, message: "配置已保存", policy: snap.policy, snapshot: snap },
      "v1.config.unset": { ok: true, message: "已恢复继承全局设置", policy: snap.policy, snapshot: snap },
      "v1.config.promote": { ok: true, message: "已设为全局默认并清理仓库覆盖", policy: snap.policy, snapshot: snap },
      "v1.ping": { ok: true, roundTripMs: 42 },
      "v1.presence.set": { ok: true, message: "已切换托管模式", snapshot: snap },
      "v1.delegation.grantLease": { ok: true, message: "已开始托管", snapshot: snap },
      "v1.delegation.revokeLease": { ok: true, message: "已撤销托管租约", snapshot: snap },
      "v1.delegation.testScript": { ok: true, script: "~/.config/owlgate/probes/holiday-cn.mjs", state: "default", reason: "normal workday", durationMs: 25 },
      "v1.delegation.reviewDecision": { ok: true, message: "已确认采纳", snapshot: snap },
      "v1.pause.set": { ok: true, message: "已更新派发状态", snapshot: snap },
      "v1.installCli": { ok: true, message: "CLI 已更新", snapshot: snap },
      "v1.checkUpdate": { ok: true, message: "当前已是最新版本", snapshot: snap },
      "diagnostics.list": { entries: [], reportText: "=== OwlGate Diagnostics ===\n" },
      "diagnostics.copy": { ok: true },
      "diagnostics.export": { ok: true, path: "/tmp/diag.log" },
      "diagnostics.clear": { ok: true },
      "v1.jump": { ok: false, mode: "workspace_fallback", message: "会话已不在 Orca 历史中" },
      "v1.openFile": { ok: true },
      "v1.setLocale": { ok: true },
      "v1.activeHost.set": { ok: true },
      "v1.rubrics.create": { ok: true, id: "repo/new-rubric", snapshot: snap },
      "v1.guidance.status": {
        ok: true,
        hostId: "local",
        status: {
          enabled: true,
          agents: [
            {
              id: "claude",
              name: "Claude",
              supported: true,
              state: "active",
              reason: "已生效",
              actionHint: null,
              configPaths: [
                {
                  path: "/home/dev/.claude/settings.json",
                  exists: true,
                  installed: true,
                  validJson: true,
                  trusted: null,
                },
              ],
            },
          ],
        },
      },
      "v1.guidance.action": {
        ok: true,
        hostId: "local",
        message: "已更新",
        status: { enabled: true, agents: [] },
      },
      "v1.worktreeBadge.set": { ok: true, message: "已更新工作区状态图标", snapshot: snap },
      "v1.policyTest": {
        ok: true,
        action: "review",
        ruleIndex: 0,
        reason: "default",
        agent: "codex",
        model: "gpt-6.2-astra",
        effort: "high",
        family: "openai",
        crossFamily: true,
      },
    },
  });

  const p = await mount(panel, { host, locale: "zh-CN" });
  try {
    await settle(p);
    assertClean(p, "timeline worktree");

    const projectTabs = p.find({ type: "Tabs" });
    assert.ok(projectTabs, "timeline scope tabs should exist");
    await p.select(projectTabs, "project");
    await settle(p);
    assertClean(p, "timeline project");

    const hostTabs = p.find({ type: "Tabs" });
    assert.ok(hostTabs, "timeline scope tabs should exist");
    await p.select(hostTabs, "host");
    await settle(p);
    assertClean(p, "timeline host");

    const filter = p.find({ type: "Button", text: "未通过 1" });
    assert.ok(filter);
    await p.press(filter);
    await settle(p);
    assert.ok(!p.find({ type: "ListItem", text: /repo/ }));
    const waiting = p.find({ type: "ListItem", text: /waiting/ });
    assert.ok(waiting);
    await p.press(waiting);
    await settle(p);
    const back = p.find({ type: "Button", text: "返回主机列表" });
    assert.ok(back);
    await p.press(back);
    await settle(p);
    assert.ok(p.find({ type: "ListItem", text: /waiting/ }));
    assert.ok(!p.find({ type: "ListItem", text: /repo/ }));
    assertClean(p, "filtered host after returning");

    const gearBtn = p.find({ type: "IconButton", label: "设置" });
    assert.ok(gearBtn, "settings button should exist");
    await p.press(gearBtn);
    await settle(p);
    assertClean(p, "settings policy");

    const rubricsCollapsible = p.find({ type: "Collapsible", label: "准则" });
    assert.ok(rubricsCollapsible, "rubrics collapsible should exist in settings policy");
    await p.toggle(rubricsCollapsible);
    await settle(p);
    assertClean(p, "settings policy rubrics collapsible open");

    const rubricSwitch = p.find({ type: "Switch", label: "减少过度设计" });
    assert.ok(rubricSwitch, "rubric Switch should use purpose-first title once rubrics collapsible is opened");

    const rubricRow = p.find({ type: "ListItem", text: /挑出死代码、多余封装与重复造轮子/ });
    assert.ok(rubricRow, "rubric ListItem should show purpose description once rubrics collapsible is opened");
    await p.press(rubricRow);
    await settle(p);
    assertClean(p, "settings policy rubric expanded");

    const expandedRow = p.find({ type: "ListItem", text: /挑出死代码、多余封装与重复造轮子.*▾/ });
    assert.ok(expandedRow, "pressing rubric ListItem should expand it in-place");
    const idMeta = p.find({ type: "Code", text: /owlgate\/reviewer-lean-diff/ });
    assert.ok(idMeta, "expanded rubric should show its internal id in Code");
    const sourceMeta = p.find({ type: "Text", text: /policy\/rubrics\/reviewer-lean-diff\.md/ });
    assert.ok(sourceMeta, "expanded rubric should show its sourcePath metadata");

    for (const [label, expected] of [["Oracle", "改代码前确认方案"], ["共用", "adr-discipline"], ["Reviewer", "减少过度设计"]]) {
      const group = p.find({ type: "Button", text: label });
      assert.ok(group, `missing rubric group ${label}`);
      await p.press(group);
      await settle(p);
      assertClean(p, `rubric group ${label}`);
      assert.ok(p.find({ type: "Switch", label: expected }), `missing switch for ${label}`);
    }
    const usage = p.find({ type: "ListItem", text: /用量详情/ });
    assert.ok(usage);
    await p.press(usage);
    await settle(p);
    assertClean(p, "rubric usage");
    assert.ok(p.find({ type: "Text", text: /260\/800 tok/ }));

    const systemTabs = p.find({ type: "Tabs" });
    assert.ok(systemTabs, "settings tabs should exist");
    await p.select(systemTabs, "system");
    await settle(p);
    assertClean(p, "settings system");
  } finally {
    await p.unmount();
  }
});
