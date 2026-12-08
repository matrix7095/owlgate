// Render scenarios for `orca plugin check` and `orca plugin shot --scenario` (run with `npm run plugin:check`).
import { defineCheck } from "orca/testing";
import type {
  HostOptionView,
  ModelOptionView,
  OracleRowView,
  PolicyRuleSummaryView,
  PolicySummaryView,
  ReviewerRowView,
  V1PanelSnapshot,
} from "./v1-panel-service.js";

const SAMPLE_HOSTS: readonly HostOptionView[] = [
  { hostId: "local", label: "本地", kind: "local", reachable: true, stale: false },
  { hostId: "env:Gcp", label: "Gcp", kind: "environment", reachable: true, stale: false },
  { hostId: "env:WinNas", label: "WinNas", kind: "environment", reachable: true, stale: false },
];

const mkModel = (
  agent: string,
  model: string,
  family: string,
  label: string,
  efforts: readonly ("low" | "medium" | "high" | "xhigh")[],
): ModelOptionView => ({ id: `${agent}/${model}`, agent, model, family, label, efforts });

const SAMPLE_MODELS: readonly ModelOptionView[] = [
  mkModel("claude", "claude-opus-5-5", "claude", "Claude Opus 5.5", ["low", "medium", "high", "xhigh"]),
  mkModel("codex", "gpt-6.2-astra", "openai", "GPT-6.2 Astra", ["low", "medium", "high", "xhigh"]),
  mkModel("antigravity", "gemini-3.5-pro", "gemini", "Gemini 3.5 Pro", ["low", "medium", "high"]),
  mkModel("opencode", "deepseek-r1", "deepseek", "DeepSeek R1", ["high"]),
];

const mkRule = (
  index: number,
  when: string,
  then: string,
  title: string,
  actionLabel: string,
  actionTone: PolicyRuleSummaryView["actionTone"],
  subtitle?: string,
): PolicyRuleSummaryView => ({
  index,
  when,
  then,
  title,
  ...(subtitle ? { subtitle } : {}),
  actionLabel,
  actionTone,
});

const SAMPLE_POLICY: PolicySummaryView = {
  source: "default",
  path: "/repo/policy/default.yaml",
  enforce: true,
  reviewerFamily: "prefer_cross",
  crossFamily: { reviewer: "prefer_cross", oracle: "prefer_cross" },
  fieldSources: {
    enforce: "global",
    "cross_family.reviewer": "global",
    "cross_family.oracle": "global",
    "roles.reviewer": "global",
    "roles.oracle": "global",
    "review.max_rounds": "global",
  },
  hashes: { global: "sha-global-1", repo: null },
  review: {
    reviewer_family: "prefer_cross",
    arbitrate_after: 3,
    max_rounds: 6,
    rotate_after_rounds: 3,
    rotate_after_tokens: 400_000,
    timeout_minutes: 30,
  },
  oracleCandidates: [
    { agent: "claude", model: "claude-opus-5-5", effort: "xhigh" },
    { agent: "codex", model: "gpt-6.2-astra", effort: "xhigh" },
  ],
  reviewerCandidates: [
    { agent: "codex", model: "gpt-6.2-astra", effort: "high" },
    { agent: "claude", model: "claude-opus-5-5", effort: "high" },
  ],
  rules: [
    mkRule(0, "risk=L2", "human", "高风险改动（L2 红线）", "人工确认", "warning"),
    mkRule(
      1,
      'paths=["docs/**","**/*.md",".changeset/**"] (only)',
      "skip",
      "仅改动文档或变更记录",
      "跳过审查",
      "neutral",
      "docs/** · **/*.md · .changeset/**",
    ),
    mkRule(
      2,
      'paths=["src/kernel/**","schemas/**"]',
      "review effort=xhigh",
      "涉及关键路径",
      "深度审查 · xhigh",
      "accent",
      "src/kernel/** · schemas/**",
    ),
    mkRule(3, "lines >800", "review effort=xhigh", "单次改动超过 800 行", "深度审查 · xhigh", "accent"),
    mkRule(4, "default", "review", "其余代码改动（兜底）", "标准审查", "success"),
  ],
};

const REPO_OVERRIDE_POLICY: PolicySummaryView = {
  ...SAMPLE_POLICY,
  source: "repo",
  path: "/repo/.owlgate/policy.yaml",
  layers: { global: "/home/dev/.config/owlgate/policy.yaml", repo: "/repo/.owlgate/policy.yaml" },
  fieldSources: {
    enforce: "repo",
    "cross_family.reviewer": "repo",
    "cross_family.oracle": "global",
    "roles.reviewer": "repo",
    "roles.oracle": "global",
    "review.max_rounds": "repo",
  },
  hashes: { global: "sha-global-1", repo: "sha-repo-1" },
};

const EMPTY_SNAPSHOT: V1PanelSnapshot = {
  hostId: "local",
  hosts: SAMPLE_HOSTS,
  repos: [
    { path: "/repo", name: "owlgate", hasOverride: true },
    { path: "/other", name: "docs", hasOverride: false },
  ],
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
  policy: SAMPLE_POLICY,
  refreshedAt: "2026-12-08T02:30:00.000Z",
};

const mkReviewer = (over: Partial<ReviewerRowView> & Pick<ReviewerRowView, "caseId" | "branch" | "status" | "verdictLabel">): ReviewerRowView => ({
  repo: "matrix7095/owlgate",
  worktreePath: "/repo",
  round: 2,
  arbitrated: false,
  sameFamily: false,
  userSkipped: false,
  modelLabel: "—",
  agent: null,
  totalTokens: null,
  durationMs: null,
  running: false,
  sessionId: null,
  terminalHandle: null,
  startedAt: "2026-12-07T09:30:00.000Z",
  updatedAt: "2026-12-07T09:35:00.000Z",
  ...over,
});

const mkOracle = (
  over: Partial<OracleRowView> & Pick<OracleRowView, "caseId" | "title" | "kind" | "kindLabel" | "conclusion" | "status">,
): OracleRowView => ({
  worktreePath: "/repo",
  modelLabel: "claude/claude-opus-5-5",
  agent: "claude",
  totalTokens: 25_600,
  running: false,
  sessionId: `sess-${over.caseId}`,
  terminalHandle: `term-${over.caseId}`,
  startedAt: "2026-12-07T09:00:00.000Z",
  updatedAt: "2026-12-07T09:05:00.000Z",
  ...over,
});

const POPULATED_SNAPSHOT: V1PanelSnapshot = {
  ...EMPTY_SNAPSHOT,
  reviewers: [
    mkReviewer({
      caseId: "rev-001",
      branch: "feat/v1-oracle-reviewer",
      status: "pass",
      verdictLabel: "PASS",
      modelLabel: "codex/gpt-6.2-astra",
      agent: "codex",
      totalTokens: 18_420,
      durationMs: 135_000,
      sessionId: "sess-rev-1",
      terminalHandle: "term-rev-1",
    }),
    mkReviewer({
      caseId: "rev-003",
      branch: "docs/update-readme",
      status: "skipped",
      verdictLabel: "用户跳过",
      userSkipped: true,
      startedAt: "2026-12-07T09:36:00.000Z",
      updatedAt: "2026-12-07T09:36:00.000Z",
    }),
    mkReviewer({
      caseId: "rev-002",
      branch: "fix/auth-flow",
      status: "block",
      verdictLabel: "BLOCK",
      round: 3,
      arbitrated: true,
      sameFamily: true,
      modelLabel: "claude/claude-opus-5-5",
      agent: "claude",
      totalTokens: 42_100,
      durationMs: 248_000,
      running: true,
      sessionId: "sess-rev-2",
      terminalHandle: "term-rev-2",
      startedAt: "2026-12-07T09:40:00.000Z",
      updatedAt: "2026-12-07T09:45:00.000Z",
    }),
  ],
  oracles: [
    mkOracle({
      caseId: "plan-001",
      title: "v1-oracle-reviewer.md",
      kind: "plan",
      kindLabel: "方案",
      conclusion: "APPROVE",
      status: "approve",
      durationMs: 125_000,
    }),
    mkOracle({
      caseId: "dec-001",
      title: "Select WAL checkpoint strategy",
      kind: "decide",
      kindLabel: "决策",
      conclusion: "DECIDE opt_1000",
      status: "decided",
      modelLabel: "antigravity/gemini-3.5-pro",
      agent: "antigravity",
      totalTokens: 11_200,
      startedAt: "2026-12-07T09:10:00.000Z",
      updatedAt: "2026-12-07T09:12:00.000Z",
    }),
    mkOracle({
      caseId: "arb-001",
      title: "仲裁 rev-002",
      kind: "arbitrate",
      kindLabel: "仲裁",
      conclusion: "RULED",
      status: "decided",
      modelLabel: "codex/gpt-6.2-astra",
      agent: "codex",
      totalTokens: 19_800,
      startedAt: "2026-12-07T09:46:00.000Z",
      updatedAt: "2026-12-07T09:48:00.000Z",
    }),
  ],
};

const REMOTE_HOST_SNAPSHOT: V1PanelSnapshot = {
  ...POPULATED_SNAPSHOT,
  hostId: "env:Gcp",
  repos: [
    { path: "/home/dev/owlgate", name: "owlgate" },
    { path: "/home/dev/matrix-memory", name: "matrix-memory" },
  ],
  repoRoot: "/home/dev/owlgate",
  cliVersion: "1.0.1",
  cliUpdateAvailable: true,
  localCliPath: null,
  connection: "配对环境 Gcp",
  presence: "resting",
};

const CLI_MISSING_SNAPSHOT: V1PanelSnapshot = {
  ...EMPTY_SNAPSHOT,
  hostId: "env:WinNas",
  cliVersion: null,
  cliMissing: true,
  localCliPath: null,
  connection: "配对环境 WinNas",
  hostError: "远端主机 WinNas 尚未安装 owlgate CLI。",
};

const SAMPLE_GUIDANCE_AGENTS = [
  {
    id: "claude",
    name: "Claude",
    supported: true,
    state: "active",
    reason: "已生效",
    actionHint: null,
    configPaths: [{ path: "/home/dev/.claude/settings.json", exists: true, installed: true, validJson: true, trusted: null }],
  },
  {
    id: "codex",
    name: "Codex",
    supported: true,
    state: "needs_trust",
    reason: "钩子已写入，等待 Codex 信任确认",
    actionHint: "请在 Codex 会话中运行 /hooks 启用 owlgate 钩子。",
    configPaths: [{ path: "/home/dev/.codex/hooks.json", exists: true, installed: true, validJson: true, trusted: false }],
  },
  {
    id: "opencode",
    name: "OpenCode",
    supported: false,
    state: "unsupported",
    reason: "当前版本暂不支持该 Agent 的自动提醒钩子",
    actionHint: "请通过 owlgate skill 手动执行方案评审与代码审查。",
    configPaths: [],
  },
];

const baseRequests = (snap: V1PanelSnapshot, extra: Record<string, unknown> = {}) => ({
  "v1.workspaceHost": { hostId: snap.hostId, workspaceId: null, repoRoot: snap.repoRoot },
  "v1.snapshot": snap,
  "v1.models.list": { ok: true, hostId: snap.hostId, models: SAMPLE_MODELS },
  "v1.config.show": { ok: true, scope: "global", policy: snap.policy },
  "v1.config.save": { ok: true, message: "策略配置已保存", policy: snap.policy, snapshot: snap },
  "v1.config.unset": { ok: true, message: "已恢复继承全局设置", policy: snap.policy, snapshot: snap },
  "v1.config.promote": { ok: true, message: "已设为全局默认并清理仓库覆盖", policy: snap.policy, snapshot: snap },
  "v1.ping": { ok: true, roundTripMs: 120 },
  "v1.presence.set": { ok: true, message: "已切换托管模式", snapshot: snap },
  "v1.pause.set": { ok: true, message: "已更新派发状态", snapshot: snap },
  "v1.installCli": { ok: true, message: "CLI 已更新", snapshot: snap },
  "v1.checkUpdate": {
    ok: true,
    latestVersion: snap.pluginVersion,
    currentVersion: snap.cliVersion,
    updateAvailable: snap.cliUpdateAvailable,
    message: "当前已是最新版本",
    snapshot: snap,
  },
  "diagnostics.list": {
    entries: [
      {
        at: "2026-12-08T02:29:10.000Z",
        level: "info",
        source: "worker",
        event: "v1.snapshot",
        hostId: snap.hostId,
        durationMs: 42,
        detail: "reviewers=2 oracles=3",
      },
      {
        at: "2026-12-08T02:29:11.000Z",
        level: "warn",
        source: "worker",
        event: "v1.models.list",
        hostId: snap.hostId,
        durationMs: 185,
        detail: "models=4 warnings=claude: The provider did not return a model listing. (model_catalog_unavailable)",
      },
    ],
    reportText: [
      "=== OwlGate Diagnostics ===",
      "Generated: 2026-12-08T02:30:00.000Z",
      "Plugin: v1.1.0",
      "Active Host: local (CLI=1.1.0)",
      "",
      "--- Events (2) ---",
      "2026-12-08T02:29:10.000Z [INFO ] [worker] v1.snapshot (local, 42ms): reviewers=2 oracles=3",
      "",
    ].join("\n"),
  },
  "diagnostics.copy": { ok: true },
  "diagnostics.export": { ok: true, path: "/home/dev/.local/state/owlgate/logs/owlgate-diag.log" },
  "diagnostics.clear": { ok: true },
  "v1.jump": { ok: true, mode: "focused" },
  "v1.guidance.status": {
    ok: true,
    hostId: snap.hostId,
    status: { enabled: true, agents: SAMPLE_GUIDANCE_AGENTS },
  },
  "v1.guidance.action": {
    ok: true,
    hostId: snap.hostId,
    message: "已更新 Agent 自动提醒配置",
    status: { enabled: true, agents: [] },
  },
  "v1.policyTest": {
    ok: true,
    action: "review",
    ruleIndex: 2,
    reason: "命中核心内核路径规则",
    agent: "codex",
    model: "gpt-6.2-astra",
    effort: "xhigh",
    family: "openai",
    crossFamily: true,
  },
  ...extra,
});

const mkScenario = (
  storage: Record<string, unknown>,
  snap: V1PanelSnapshot,
  extra?: Record<string, unknown>,
) => ({ storage, requests: baseRequests(snap, extra) });

export default defineCheck({
  reviewer_empty: mkScenario({ panelTab: "reviewer", activeHost: "local" }, EMPTY_SNAPSHOT),
  reviewer_data: mkScenario({ panelTab: "reviewer", activeHost: "local" }, POPULATED_SNAPSHOT),
  oracle_empty: mkScenario({ panelTab: "oracle", activeHost: "local" }, EMPTY_SNAPSHOT),
  oracle_data: mkScenario({ panelTab: "oracle", activeHost: "local" }, POPULATED_SNAPSHOT),
  settings_models: mkScenario({ panelTab: "settings", settingsTab: "review", activeHost: "local" }, POPULATED_SNAPSHOT),
  settings_policy: mkScenario({ panelTab: "settings", settingsTab: "review", activeHost: "local" }, POPULATED_SNAPSHOT),
  settings_system: mkScenario({ panelTab: "settings", settingsTab: "system", activeHost: "local" }, POPULATED_SNAPSHOT),
  settings_global_scope: mkScenario(
    { panelTab: "settings", settingsTab: "review", settingsScope: "__global__", activeHost: "local" },
    POPULATED_SNAPSHOT,
  ),
  settings_repo_override: mkScenario(
    { panelTab: "settings", settingsTab: "review", settingsScope: "/repo", activeHost: "local" },
    { ...POPULATED_SNAPSHOT, policy: REPO_OVERRIDE_POLICY },
    { "v1.config.show": { ok: true, scope: "repo", policy: REPO_OVERRIDE_POLICY } },
  ),
  settings_remote_host: mkScenario(
    { panelTab: "settings", settingsTab: "review", settingsScope: "/home/dev/owlgate", activeHost: "env:Gcp" },
    { ...REMOTE_HOST_SNAPSHOT, policy: REPO_OVERRIDE_POLICY },
    { "v1.config.show": { ok: true, scope: "repo", policy: REPO_OVERRIDE_POLICY } },
  ),
  remote_host: mkScenario({ panelTab: "settings", settingsTab: "review", activeHost: "env:Gcp" }, REMOTE_HOST_SNAPSHOT),
  cli_missing: mkScenario({ panelTab: "reviewer", activeHost: "env:WinNas" }, CLI_MISSING_SNAPSHOT),
  jump_missing: mkScenario(
    { panelTab: "reviewer", activeHost: "local" },
    POPULATED_SNAPSHOT,
    { "v1.jump": { ok: false, mode: "workspace_fallback", message: "会话已不在 Orca 历史中" } },
  ),
  follow_workspace: mkScenario(
    { panelTab: "reviewer", activeHost: "local", followWorkspace: true },
    POPULATED_SNAPSHOT,
    {
      "v1.workspaceHost": {
        hostId: "local",
        workspaceId: "repo-1::/repo",
        repoRoot: "/repo",
        worktreePath: "/repo",
        displayName: "owlgate / main",
      },
    },
  ),
});
