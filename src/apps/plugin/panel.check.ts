import { defineCheck } from "orca/testing";
import type {
  FindingView, HostOptionView, ModelOptionView, PipelineStepView,
  PolicyRuleSummaryView, PolicySummaryView, V1PanelSnapshot, WorktreePipelineView,
} from "./v1-panel-service.js";

const SAMPLE_HOSTS: readonly HostOptionView[] = [
  { hostId: "local", label: "本地", kind: "local", reachable: true, stale: false },
  { hostId: "env:Gcp", label: "Gcp", kind: "environment", reachable: true, stale: false },
  { hostId: "env:WinNas", label: "WinNas", kind: "environment", reachable: true, stale: false },
];
const mkModel = (agent: string, model: string, family: string, label: string, efforts: readonly ("low" | "medium" | "high" | "xhigh")[]): ModelOptionView =>
  ({ id: `${agent}/${model}`, agent, model, family, label, efforts });
const SAMPLE_MODELS: readonly ModelOptionView[] = [
  mkModel("claude", "claude-opus-5-5", "claude", "Claude Opus 5.5", ["low", "medium", "high", "xhigh"]),
  mkModel("codex", "gpt-6.2-astra", "openai", "GPT-6.2-Astra", ["low", "medium", "high", "xhigh"]),
  mkModel("antigravity", "gemini-3.5-pro", "gemini", "Gemini 3.5 Pro", ["low", "medium", "high"]),
  mkModel("opencode", "deepseek-r1", "deepseek", "DeepSeek R1", ["high"]),
  mkModel("pi", "magpie/codex/gpt-6.2-astra", "openai", "GPT-6.2 Astra", ["low", "medium", "high", "xhigh"]),
];
const mkRule = (index: number, when: string, then: string, title: string, actionLabel: string, actionTone: PolicyRuleSummaryView["actionTone"], subtitle?: string): PolicyRuleSummaryView =>
  ({ index, when, then, title, ...(subtitle ? { subtitle } : {}), actionLabel, actionTone });

const SAMPLE_POLICY: PolicySummaryView = {
  source: "default", path: "/repo/policy/default.yaml",
  crossFamily: { reviewer: "prefer_cross", oracle: "prefer_cross" },
  fieldSources: { "cross_family.reviewer": "global", "cross_family.oracle": "global", "roles.reviewer": "global", "roles.oracle": "global", "review.max_rounds": "global" },
  hashes: { global: "sha-global-1", repo: null },
  review: { arbitrate_after: 3, max_rounds: 6, rotate_after_rounds: 3, rotate_after_tokens: 400_000, timeout_minutes: 30 },
  delegation: {
    enabled: true,
    quiet_window: { start: "23:00", end: "08:30", timezone: "Asia/Shanghai" },
    script: "~/.config/owlgate/probes/holiday-cn.mjs",
    default_lease_ttl: "8h",
    max_decisions_per_lease: 5,
    allowed_paths: null,
  },
  oracleCandidates: [{ agent: "claude", model: "claude-opus-5-5", effort: "xhigh" }, { agent: "codex", model: "gpt-6.2-astra", effort: "xhigh" }],
  reviewerCandidates: [{ agent: "codex", model: "gpt-6.2-astra", effort: "high" }, { agent: "claude", model: "claude-opus-5-5", effort: "high" }],
  rules: [
    mkRule(0, "risk=L2", "human", "高风险改动（L2 红线）", "人工确认", "warning"),
    mkRule(1, 'paths=["docs/**","**/*.md",".changeset/**"] (only)', "skip", "仅改动文档或变更记录", "跳过审查", "neutral", "docs/** · **/*.md · .changeset/**"),
    mkRule(2, "default", "review", "其余代码改动（兜底）", "标准审查", "success"),
  ],
};
const REPO_OVERRIDE_POLICY: PolicySummaryView = {
  ...SAMPLE_POLICY, source: "repo", path: "/repo/.owlgate/policy.yaml",
  layers: { global: "/home/dev/.config/owlgate/policy.yaml", repo: "/repo/.owlgate/policy.yaml" },
  fieldSources: { "cross_family.reviewer": "repo", "cross_family.oracle": "global", "roles.reviewer": "repo", "roles.oracle": "global", "review.max_rounds": "repo" },
  hashes: { global: "sha-global-1", repo: "sha-repo-1" },
};

const mkTrig = (reason: string, headSha: string | null, ruleIndex: number | null = 2, kind: PipelineStepView["trigger"]["kind"] = "push"): PipelineStepView["trigger"] =>
  ({ kind, ruleIndex, reason, headSha });
const mkStep = (
  key: string, label: string, round: number, verdict: PipelineStepView["verdict"], conclusion: string, summary: string,
  startedAt: string, endedAt: string | null, durationMs: number, tokens: number | null,
  trigger: PipelineStepView["trigger"], extra: Partial<PipelineStepView> = {},
): PipelineStepView => ({
  key, caseId: key.split("#")[0]!, role: "reviewer", kind: "review", label, round,
  agent: "codex", model: "gpt-6.2-astra", effort: "high", family: "openai",
  startedAt, endedAt, durationMs, tokens, verdict, conclusion, summary, trigger,
  raised: [], resolved: [], sessionId: `sess-${key}`, terminalHandle: null, sessionAlive: false, ...extra,
});
const mkFinding = (id: string, severity: FindingView["severity"], claim: string, file: string, line: number, status: FindingView["status"], acceptanceCriteria: string | null = null): FindingView =>
  ({ caseId: "rev-001", id, severity, claim, file, line, acceptanceCriteria, status, firstRound: 1, lastRound: 2, dispute: null, rulingReason: null });
const mkPipe = (
  worktreePath: string, repo: string, branch: string, updatedAt: string, state: WorktreePipelineView["state"],
  totals: WorktreePipelineView["totals"], steps: readonly PipelineStepView[], findings: readonly FindingView[] = [],
): WorktreePipelineView => ({ worktreePath, repo, branch, updatedAt, state, totals, steps, findings });

const SAMPLE_PIPELINES: readonly WorktreePipelineView[] = [
  mkPipe("/repo/ratfish", "/repo", "fix/panel-host-cache", "2026-12-08T02:29:30.000Z", "running",
    { durationMs: 829_000, tokens: 7_600_000, findings: 3, resolved: 1, open: 2, blockers: 3, blockersResolved: 1, blockersOpen: 2, advisories: 0 },
    [
      mkStep("rev-001#3", "审查 R3", 3, "running", "RUNNING", "核对剩余 2 项问题", "2026-12-08T02:28:18.000Z", null, 72_000, 300_000,
        mkTrig("src/** 有改动", "9f3e2a1000000"), { sessionId: "sess-rev-3", terminalHandle: "term-rev-3", sessionAlive: true }),
      mkStep("rev-001#2", "审查 R2", 2, "block", "BLOCK", "修 1 剩 2", "2026-12-08T02:20:00.000Z", "2026-12-08T02:23:12.000Z", 192_000, null,
        mkTrig("src/** 有改动", "7a1b2c3000000"), { resolved: ["F1"], sessionId: "sess-rev-1", terminalHandle: "term-rev-1" }),
      mkStep("rev-001#1", "审查 R1", 1, "block", "BLOCK", "发现 3 项问题", "2026-12-08T02:14:00.000Z", "2026-12-08T02:18:49.000Z", 289_000, 5_100_000,
        mkTrig("src/** 有改动", "614a79b000000"), { raised: ["F1", "F2", "F3"], sessionId: "sess-rev-1", terminalHandle: "term-rev-1" }),
      mkStep("plan-001#1", "方案", 1, "approve", "APPROVE", "附 1 条观察项", "2026-12-08T02:08:00.000Z", "2026-12-08T02:12:36.000Z", 276_000, 2_200_000,
        mkTrig("plan-panel-cache.md", null, null, "manual"), { role: "oracle", kind: "plan", agent: "claude", model: "claude-opus-5-5", effort: "xhigh", family: "claude", sessionId: "sess-plan-1" }),
    ],
    [
      mkFinding("F1", "blocker", "缓存键缺少 hostId", "panel.tsx", 3790, "resolved", "按 hostId 分离缓存键"),
      mkFinding("F2", "blocker", "selector 读旧路径", "panel.tsx", 3821, "open", "改为读取当前工作区路径"),
      mkFinding("F3", "blocker", "离线主机未覆盖", "v1-panel-service.ts", 412, "open", "补充离线主机回退测试"),
    ]),
  mkPipe("/repo/amphipod", "/repo", "feat/opencode-guidance", "2026-12-08T02:22:00.000Z", "pass",
    { durationMs: 849_000, tokens: 7_400_000, findings: 2, resolved: 2, open: 0, blockers: 2, blockersResolved: 2, blockersOpen: 0, advisories: 0 },
    [mkStep("rev-002#3", "审查 R3", 3, "pass", "PASS", "全部问题确认修复", "2026-12-08T02:18:00.000Z", "2026-12-08T02:22:00.000Z", 240_000, 2_400_000,
      mkTrig("默认审查", "abc1234000000"), { resolved: ["G1", "G2"], sessionId: "sess-amp-3" })]),
  mkPipe("/other/krill", "/other", "fix/sync-race", "2026-12-08T01:50:00.000Z", "human",
    { durationMs: 540_000, tokens: 3_100_000, findings: 1, resolved: 0, open: 1, blockers: 1, blockersResolved: 0, blockersOpen: 1, advisories: 0 },
    [mkStep("rev-003#3", "审查 R3", 3, "human", "ESCALATE_HUMAN", "3 轮未达成一致", "2026-12-08T01:41:00.000Z", "2026-12-08T01:50:00.000Z", 540_000, 3_100_000,
      mkTrig("L2 高风险改动", "deadbee000000", 0), { agent: "claude", model: "claude-opus-5-5", family: "claude", sessionId: "sess-krill" })]),
];

const POPULATED_SNAPSHOT: V1PanelSnapshot = {
  hostId: "local", hosts: SAMPLE_HOSTS,
  repos: [
    { path: "/repo", name: "owlgate", hasOverride: true, aliasPaths: ["/repo/ratfish", "/repo/amphipod", "/repo/rorqual"] },
    { path: "/other", name: "matrix-memory", hasOverride: false, aliasPaths: ["/other/krill"] },
  ],
  repoRoot: "/repo", pluginVersion: "1.10.5", cliVersion: "1.10.5", cliMissing: false, cliUpdateAvailable: false,
  localCliPath: "/home/dev/.local/bin/owlgate", connection: "本机 CLI", presence: "online", paused: false,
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
  pipelines: SAMPLE_PIPELINES,
  worktreeDiff: { worktreePath: "/repo/ratfish", scope: "working", files: 12, added: 4889, deleted: 1659 },
  policy: SAMPLE_POLICY,
  rubricsCatalog: [
    { id: "owlgate/reviewer-lean-diff", namespace: "owlgate", version: 1, description: "Keep diffs lean and flag over-engineering", roles: ["reviewer"], stages: ["review"], paths: ["**/*"], defaultEnforcement: "advisory", estimatedTokens: 150, sourcePath: "policy/rubrics/reviewer-lean-diff.md", hasPrecheck: false, preview: "### Lean Diff" },
    { id: "owlgate/reviewer-new-comments", namespace: "owlgate", version: 1, description: "Audit newly added comments in the diff", roles: ["reviewer"], stages: ["review"], paths: ["**/*.ts"], defaultEnforcement: "advisory", estimatedTokens: 140, sourcePath: "policy/rubrics/reviewer-new-comments.md", hasPrecheck: true, preview: "### New Comments" },
    { id: "owlgate/oracle-plan-sharpen", namespace: "owlgate", version: 1, description: "Pressure-test plans against first principles", roles: ["oracle"], stages: ["plan"], paths: ["**/*"], defaultEnforcement: "advisory", estimatedTokens: 130, sourcePath: "policy/rubrics/oracle-plan-sharpen.md", hasPrecheck: false, preview: "### Plan Sharpen" },
    { id: "owlgate/oracle-decide-premortem", namespace: "owlgate", version: 1, description: "Run a quick pre-mortem before committing to a decision", roles: ["oracle"], stages: ["decide"], paths: ["**/*"], defaultEnforcement: "advisory", estimatedTokens: 125, sourcePath: "policy/rubrics/oracle-decide-premortem.md", hasPrecheck: false, preview: "### Pre-mortem" },
    { id: "repo/adr-discipline", namespace: "repo", version: 1, description: "Require ADRs for port or contract changes", roles: ["oracle", "reviewer"], stages: ["plan", "review"], paths: ["src/ports/**", "contracts/schemas/**"], defaultEnforcement: "advisory", estimatedTokens: 110, sourcePath: ".owlgate/rubrics/adr-discipline.md", hasPrecheck: false, preview: "### ADR Discipline" },
  ],
  refreshedAt: "2026-12-08T02:30:00.000Z",
};
const CLI_MISSING_SNAPSHOT: V1PanelSnapshot = {
  ...POPULATED_SNAPSHOT, hostId: "env:WinNas", cliVersion: null, cliMissing: true, localCliPath: null,
  connection: "配对环境 WinNas", hostError: "远端主机 WinNas 尚未安装 owlgate CLI。", pipelines: [],
};
const OFFLINE_SNAPSHOT: V1PanelSnapshot = {
  ...POPULATED_SNAPSHOT, hostId: "env:Gcp",
  hosts: SAMPLE_HOSTS.map((h) => (h.hostId === "env:Gcp" ? { ...h, reachable: false, stale: true } : h)),
  connection: "配对环境 Gcp", dataStale: true, lastSuccessAt: "2026-12-08T02:15:00.000Z", hostError: "连接 Gcp 超时",
};

const mkAgent = (id: string, name: string, state: string, reason: string, actionHint: string | null, cfg?: { path: string; trusted: boolean | null }, hintCode?: string | null) => ({
  id, name, supported: true, state, reason, reasonCode: state, actionHint, ...(hintCode !== undefined ? { actionHintCode: hintCode } : {}),
  configPaths: cfg ? [{ path: cfg.path, exists: true, installed: true, validJson: true, trusted: cfg.trusted }] : [],
});
const SAMPLE_GUIDANCE_AGENTS = [
  mkAgent("claude", "Claude", "active", "已生效", null, { path: "/home/dev/.claude/settings.json", trusted: null }, null),
  mkAgent("codex", "Codex", "needs_trust", "钩子已写入，等待 Codex 信任确认", "请在 Codex 会话中运行 /hooks 启用 owlgate 钩子。", { path: "/home/dev/.codex/hooks.json", trusted: false }, "needs_trust"),
  mkAgent("opencode", "OpenCode", "not_installed", "未安装", null, undefined, "install"),
  mkAgent("pi", "Pi", "active", "已生效", null, { path: "/home/dev/.pi/agent/extensions/owlgate-guidance.js", trusted: null }, null),
];

const baseRequests = (snap: V1PanelSnapshot, extra: Record<string, unknown> = {}) => {
  const act = (message: string, withPol = false) => ({ ok: true, message, ...(withPol ? { policy: snap.policy } : {}), snapshot: snap });
  return {
    "v1.workspaceHost": { hostId: snap.hostId, workspaceId: "repo-1::/repo/ratfish", repoRoot: "/repo", worktreePath: "/repo/ratfish", displayName: "ratfish", branch: "fix/panel-host-cache" },
    "v1.snapshot": snap,
    "v1.models.list": { ok: true, hostId: snap.hostId, models: SAMPLE_MODELS },
    "v1.quotas.list": {
      ok: true, hostId: snap.hostId,
      agents: [
        { agent: "claude", status: "ok", session: { remainingPct: 96, usedPercent: 4, windowMinutes: 300 }, weekly: { remainingPct: 13, usedPercent: 87, windowMinutes: 10080 } },
        { agent: "codex", status: "ok", session: null, weekly: { remainingPct: 100, usedPercent: 0, windowMinutes: 10080 } },
        {
          agent: "antigravity", status: "ok",
          pools: [
            { poolId: "gemini", label: "Gemini", session: { remainingPct: 97, usedPercent: 3, windowMinutes: 300 }, weekly: { remainingPct: 53, usedPercent: 47, windowMinutes: 10080 } },
            { poolId: "3p", label: "Claude/GPT", session: { remainingPct: 100, usedPercent: 0, windowMinutes: 300 }, weekly: { remainingPct: 100, usedPercent: 0, windowMinutes: 10080 } },
          ],
        },
        { agent: "opencode", status: "unavailable" },
      ],
    },
    "v1.config.show": { ok: true, scope: "repo", policy: REPO_OVERRIDE_POLICY },
    "v1.config.save": act("策略配置已保存", true),
    "v1.config.unset": act("已恢复继承全局设置", true),
    "v1.config.promote": act("已设为全局默认并清理仓库覆盖", true),
    "v1.ping": { ok: true, roundTripMs: 42 },
    "v1.presence.set": act("已切换托管模式"),
    "v1.delegation.grantLease": act("已签发托管租约"),
    "v1.delegation.revokeLease": act("已撤销托管租约，切回在线模式"),
    "v1.delegation.testScript": { ok: true, script: "~/.config/owlgate/probes/holiday-cn.mjs", state: "default", reason: "normal workday", durationMs: 28 },
    "v1.delegation.reviewDecision": act("已确认采纳该决策"),
    "v1.pause.set": act("已更新派发状态"),
    "v1.worktreeBadge.set": act("已更新工作区状态图标"),
    "v1.installCli": act("CLI 已更新"),
    "v1.checkUpdate": { ...act("当前已是最新版本"), latestVersion: snap.pluginVersion, currentVersion: snap.cliVersion, updateAvailable: snap.cliUpdateAvailable },
    "diagnostics.list": {
      entries: [
        { at: "2026-12-08T02:29:10.000Z", level: "info", source: "worker", event: "v1.snapshot", hostId: snap.hostId, durationMs: 42, detail: "pipelines=3" },
        { at: "2026-12-08T02:29:11.000Z", level: "warn", source: "worker", event: "v1.models.list", hostId: snap.hostId, durationMs: 185, detail: "warnings=1" },
      ],
      reportText: "=== OwlGate Diagnostics ===\n",
    },
    "diagnostics.copy": { ok: true },
    "diagnostics.export": { ok: true, path: "/home/dev/.local/state/owlgate/logs/owlgate-diag.log" },
    "diagnostics.clear": { ok: true },
    "v1.jump": { ok: true, mode: "focused" },
    "v1.openFile": { ok: true },
    "v1.setLocale": { ok: true },
    "v1.guidance.status": { ok: true, hostId: snap.hostId, status: { enabled: true, agents: SAMPLE_GUIDANCE_AGENTS } },
    "v1.guidance.action": { ok: true, hostId: snap.hostId, message: "已更新 Agent 自动提醒配置", status: { enabled: true, agents: SAMPLE_GUIDANCE_AGENTS } },
    "v1.policyTest": { ok: true, action: "review", ruleIndex: 2, reason: "src/** 有改动", agent: "codex", model: "gpt-6.2-astra", effort: "high", family: "openai", crossFamily: true },
    ...extra,
  };
};

const mkScenario = (storage: Record<string, unknown>, snap: V1PanelSnapshot, extra?: Record<string, unknown>) =>
  ({ storage, requests: baseRequests(snap, extra) });

const SAMPLE_PIPELINES_EN: readonly WorktreePipelineView[] = [
  mkPipe("/repo/ratfish", "/repo", "fix/panel-host-cache", "2026-12-08T02:29:30.000Z", "running",
    { durationMs: 829_000, tokens: 7_600_000, findings: 3, resolved: 1, open: 2, blockers: 3, blockersResolved: 1, blockersOpen: 2, advisories: 0 },
    [
      mkStep("rev-001#3", "Review R3", 3, "running", "RUNNING", "Checking 2 remaining items", "2026-12-08T02:28:18.000Z", null, 72_000, 300_000,
        mkTrig("src/** changed", "9f3e2a1000000"), { sessionId: "sess-rev-3", terminalHandle: "term-rev-3", sessionAlive: true }),
      mkStep("rev-001#2", "Review R2", 2, "block", "BLOCK", "1 fixed, 2 left", "2026-12-08T02:20:00.000Z", "2026-12-08T02:23:12.000Z", 192_000, null,
        mkTrig("src/** changed", "7a1b2c3000000"), { resolved: ["F1"], sessionId: "sess-rev-1", terminalHandle: "term-rev-1" }),
      mkStep("rev-001#1", "Review R1", 1, "block", "BLOCK", "3 issues found", "2026-12-08T02:14:00.000Z", "2026-12-08T02:18:49.000Z", 289_000, 5_100_000,
        mkTrig("src/** changed", "614a79b000000"), { raised: ["F1", "F2", "F3"], sessionId: "sess-rev-1", terminalHandle: "term-rev-1" }),
      mkStep("plan-001#1", "Plan", 1, "approve", "APPROVE", "1 advisory watchpoint", "2026-12-08T02:08:00.000Z", "2026-12-08T02:12:36.000Z", 276_000, 2_200_000,
        mkTrig("plan-panel-cache.md", null, null, "manual"), { role: "oracle", kind: "plan", agent: "claude", model: "claude-opus-5-5", effort: "xhigh", family: "claude", sessionId: "sess-plan-1" }),
    ],
    [
      mkFinding("F1", "blocker", "Cache key missing hostId", "panel.tsx", 3790, "resolved", "Scope cache key by hostId"),
      mkFinding("F2", "blocker", "Selector reads stale path", "panel.tsx", 3821, "open", "Read active workspace path"),
      mkFinding("F3", "blocker", "Offline host not covered", "v1-panel-service.ts", 412, "open", "Add offline fallback test"),
    ]),
  mkPipe("/repo/amphipod", "/repo", "feat/opencode-guidance", "2026-12-08T02:22:00.000Z", "pass",
    { durationMs: 849_000, tokens: 7_400_000, findings: 2, resolved: 2, open: 0, blockers: 2, blockersResolved: 2, blockersOpen: 0, advisories: 0 },
    [mkStep("rev-002#3", "Review R3", 3, "pass", "PASS", "All issues verified fixed", "2026-12-08T02:18:00.000Z", "2026-12-08T02:22:00.000Z", 240_000, 2_400_000,
      mkTrig("Default review", "abc1234000000"), { resolved: ["G1", "G2"], sessionId: "sess-amp-3" })]),
  mkPipe("/other/krill", "/other", "fix/sync-race", "2026-12-08T01:50:00.000Z", "human",
    { durationMs: 540_000, tokens: 3_100_000, findings: 1, resolved: 0, open: 1, blockers: 1, blockersResolved: 0, blockersOpen: 1, advisories: 0 },
    [mkStep("rev-003#3", "Review R3", 3, "human", "ESCALATE_HUMAN", "No agreement after 3 rounds", "2026-12-08T01:41:00.000Z", "2026-12-08T01:50:00.000Z", 540_000, 3_100_000,
      mkTrig("High-risk L2 change", "deadbee000000", 0), { agent: "claude", model: "claude-opus-5-5", family: "claude", sessionId: "sess-krill" })]),
];

const POPULATED_SNAPSHOT_EN: V1PanelSnapshot = {
  ...POPULATED_SNAPSHOT,
  connection: "Local CLI",
  delegation: {
    ...POPULATED_SNAPSHOT.delegation!,
    reason: "Within online working hours",
  },
  pipelines: SAMPLE_PIPELINES_EN,
};

export default defineCheck({
  timeline_worktree: mkScenario({ "panel.locale": "zh-CN", panelTab: "timeline", listScope: "worktree", activeHost: "local" }, POPULATED_SNAPSHOT),
  timeline_worktree_en: mkScenario({ "panel.locale": "en", panelTab: "timeline", listScope: "worktree", activeHost: "local" }, POPULATED_SNAPSHOT_EN),
  timeline_worktree_empty: mkScenario({ "panel.locale": "zh-CN", panelTab: "timeline", listScope: "worktree", activeHost: "local" }, POPULATED_SNAPSHOT, {
    "v1.workspaceHost": { hostId: "local", workspaceId: "repo-1::/repo/rorqual", repoRoot: "/repo", worktreePath: "/repo/rorqual", displayName: "rorqual", branch: "matrix7095/rorqual" },
  }),
  timeline_project: mkScenario({ "panel.locale": "zh-CN", panelTab: "timeline", listScope: "project", activeHost: "local" }, POPULATED_SNAPSHOT),
  timeline_project_en: mkScenario({ "panel.locale": "en", panelTab: "timeline", listScope: "project", activeHost: "local" }, POPULATED_SNAPSHOT_EN),
  timeline_host: mkScenario({ "panel.locale": "zh-CN", panelTab: "timeline", listScope: "host", activeHost: "local" }, POPULATED_SNAPSHOT),
  timeline_host_en: mkScenario({ "panel.locale": "en", panelTab: "timeline", listScope: "host", activeHost: "local" }, POPULATED_SNAPSHOT_EN),
  settings_policy: mkScenario({ "panel.locale": "zh-CN", panelTab: "settings", settingsTab: "review", settingsScope: "/repo", activeHost: "local" }, { ...POPULATED_SNAPSHOT, policy: REPO_OVERRIDE_POLICY }),
  settings_policy_en: mkScenario({ "panel.locale": "en", panelTab: "settings", settingsTab: "review", settingsScope: "/repo", activeHost: "local" }, { ...POPULATED_SNAPSHOT_EN, policy: REPO_OVERRIDE_POLICY }),
  settings_system: mkScenario({ "panel.locale": "zh-CN", panelTab: "settings", settingsTab: "system", activeHost: "local" }, POPULATED_SNAPSHOT),
  settings_system_en: mkScenario({ "panel.locale": "en", panelTab: "settings", settingsTab: "system", activeHost: "local" }, POPULATED_SNAPSHOT_EN),
  cli_missing: mkScenario({ "panel.locale": "zh-CN", panelTab: "timeline", activeHost: "env:WinNas" }, CLI_MISSING_SNAPSHOT),
  offline: mkScenario({ "panel.locale": "zh-CN", panelTab: "timeline", listScope: "worktree", activeHost: "env:Gcp" }, OFFLINE_SNAPSHOT),
  delegation_active: mkScenario(
    { "panel.locale": "zh-CN", panelTab: "timeline", listScope: "host", activeHost: "local" },
    {
      ...POPULATED_SNAPSHOT,
      presence: "resting",
      delegation: {
        supported: true,
        presence: "resting",
        route: "auto_decide",
        reason: "托管租约生效中",
        enabled: true,
        activeLease: {
          leaseId: "lease-demo-1",
          scopeType: "repo",
          repo: "matrix7095/owlgate",
          maxDecisions: 5,
          usedDecisions: 1,
          grantedAt: "2026-12-08T01:00:00.000Z",
          expiresAt: "2026-12-08T05:00:00.000Z",
        },
        remainingLeaseMs: 2 * 3600 * 1000 + 30 * 60 * 1000,
        remainingBudget: 4,
        scriptProbe: { ok: true, state: "resting", reason: "night window" },
        pendingDecisions: [
          {
            caseId: "dec-001",
            leaseId: "lease-demo-1",
            route: "auto_decide",
            optionId: "opt-a",
            confidence: "high",
            rationale: "沿用现有缓存键结构，改动最小且完全可逆",
            compensationJson: JSON.stringify({ kind: "git_revert", baseSha: "614a79b000000" }),
            reviewStatus: "pending",
            reviewedAt: null,
            createdAt: "2026-12-08T02:10:00.000Z",
          },
        ],
      },
    },
  ),
  delegation_active_en: mkScenario(
    { "panel.locale": "en", panelTab: "timeline", listScope: "host", activeHost: "local" },
    {
      ...POPULATED_SNAPSHOT_EN,
      presence: "resting",
      delegation: {
        supported: true,
        presence: "resting",
        route: "auto_decide",
        reason: "Active delegation lease",
        enabled: true,
        activeLease: {
          leaseId: "lease-demo-1",
          scopeType: "repo",
          repo: "matrix7095/owlgate",
          maxDecisions: 5,
          usedDecisions: 1,
          grantedAt: "2026-12-08T01:00:00.000Z",
          expiresAt: "2026-12-08T05:00:00.000Z",
        },
        remainingLeaseMs: 2 * 3600 * 1000 + 30 * 60 * 1000,
        remainingBudget: 4,
        scriptProbe: { ok: true, state: "resting", reason: "night window" },
        pendingDecisions: [
          {
            caseId: "dec-001",
            leaseId: "lease-demo-1",
            route: "auto_decide",
            optionId: "opt-a",
            confidence: "high",
            rationale: "Reuse existing cache key structure; minimal and reversible",
            compensationJson: JSON.stringify({ kind: "git_revert", baseSha: "614a79b000000" }),
            reviewStatus: "pending",
            reviewedAt: null,
            createdAt: "2026-12-08T02:10:00.000Z",
          },
        ],
      },
    },
  ),
});
