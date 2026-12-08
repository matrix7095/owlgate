// Render scenarios for `orca plugin check` and `orca plugin shot --scenario` (run with `npm run plugin:check`).
import { defineCheck } from "orca/testing";
import type {
  HostOptionView,
  ModelOptionView,
  PolicySummaryView,
  V1PanelSnapshot,
} from "./v1-panel-service.js";

const SAMPLE_HOSTS: readonly HostOptionView[] = [
  { hostId: "local", label: "本地", kind: "local", reachable: true, stale: false },
  { hostId: "env:Gcp", label: "Gcp", kind: "environment", reachable: true, stale: false },
  { hostId: "env:WinNas", label: "WinNas", kind: "environment", reachable: true, stale: false },
];

const SAMPLE_MODELS: readonly ModelOptionView[] = [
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
];

const SAMPLE_POLICY: PolicySummaryView = {
  source: "default",
  path: "/repo/policy/default.yaml",
  enforce: true,
  reviewerFamily: "prefer_cross",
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
    { index: 0, when: "risk=L2", then: "human" },
    { index: 1, when: 'paths=["docs/**","**/*.md",".changeset/**"] (only)', then: "skip" },
    { index: 2, when: 'paths=["src/kernel/**","schemas/**"]', then: "review effort=xhigh" },
    { index: 3, when: "lines >800", then: "review effort=xhigh" },
    { index: 4, when: "default", then: "review" },
  ],
};

const EMPTY_SNAPSHOT: V1PanelSnapshot = {
  hostId: "local",
  hosts: SAMPLE_HOSTS,
  repos: [{ path: "/repo", name: "owlgate" }],
  repoRoot: "/repo",
  pluginVersion: "1.0.1",
  cliVersion: "1.0.1",
  cliMissing: false,
  cliUpdateAvailable: false,
  presence: "online",
  paused: false,
  reviewers: [],
  oracles: [],
  policy: SAMPLE_POLICY,
  refreshedAt: "2026-12-07T09:50:30.000Z",
};

const POPULATED_SNAPSHOT: V1PanelSnapshot = {
  ...EMPTY_SNAPSHOT,
  reviewers: [
    {
      caseId: "rev-001",
      repo: "matrix7095/owlgate",
      branch: "feat/v1-oracle-reviewer",
      worktreePath: "/repo",
      status: "pass",
      verdictLabel: "PASS",
      round: 2,
      arbitrated: false,
      sameFamily: false,
      userSkipped: false,
      modelLabel: "codex/gpt-6.2-astra",
      agent: "codex",
      totalTokens: 18_420,
      running: false,
      sessionId: "sess-rev-1",
      terminalHandle: "term-rev-1",
      startedAt: "2026-12-07T09:30:00.000Z",
      updatedAt: "2026-12-07T09:35:00.000Z",
    },
    {
      caseId: "rev-002",
      repo: "matrix7095/owlgate",
      branch: "fix/auth-flow",
      worktreePath: "/repo",
      status: "block",
      verdictLabel: "BLOCK",
      round: 3,
      arbitrated: true,
      sameFamily: true,
      userSkipped: false,
      modelLabel: "claude/claude-opus-5-5",
      agent: "claude",
      totalTokens: 42_100,
      running: true,
      sessionId: "sess-rev-2",
      terminalHandle: "term-rev-2",
      startedAt: "2026-12-07T09:40:00.000Z",
      updatedAt: "2026-12-07T09:45:00.000Z",
    },
  ],
  oracles: [
    {
      caseId: "plan-001",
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
      sessionId: "sess-ora-1",
      terminalHandle: "term-ora-1",
      startedAt: "2026-12-07T09:00:00.000Z",
      updatedAt: "2026-12-07T09:05:00.000Z",
    },
    {
      caseId: "dec-001",
      title: "Select WAL checkpoint strategy",
      kind: "decide",
      kindLabel: "决策",
      conclusion: "DECIDE opt_1000",
      status: "decided",
      worktreePath: "/repo",
      modelLabel: "claude/claude-opus-5-5",
      agent: "claude",
      totalTokens: 11_200,
      running: false,
      sessionId: "sess-ora-2",
      terminalHandle: "term-ora-2",
      startedAt: "2026-12-07T09:10:00.000Z",
      updatedAt: "2026-12-07T09:12:00.000Z",
    },
    {
      caseId: "arb-001",
      title: "仲裁 rev-002",
      kind: "arbitrate",
      kindLabel: "仲裁",
      conclusion: "RULED",
      status: "decided",
      worktreePath: "/repo",
      modelLabel: "claude/claude-opus-5-5",
      agent: "claude",
      totalTokens: 19_800,
      running: false,
      sessionId: "sess-ora-3",
      terminalHandle: "term-ora-3",
      startedAt: "2026-12-07T09:46:00.000Z",
      updatedAt: "2026-12-07T09:48:00.000Z",
    },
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
  cliVersion: "1.0.0",
  cliUpdateAvailable: true,
  presence: "resting",
};

const CLI_MISSING_SNAPSHOT: V1PanelSnapshot = {
  ...EMPTY_SNAPSHOT,
  hostId: "env:WinNas",
  cliVersion: null,
  cliMissing: true,
  hostError: "远端主机 WinNas 尚未安装 owlgate CLI。",
};

const baseRequests = (snap: V1PanelSnapshot) => ({
  "v1.snapshot": snap,
  "v1.models.list": {
    ok: true,
    hostId: snap.hostId,
    models: SAMPLE_MODELS,
  },
  "v1.config.save": { ok: true, message: "策略配置已保存", snapshot: snap },
  "v1.presence.set": { ok: true, message: "已切换托管模式", snapshot: snap },
  "v1.pause.set": { ok: true, message: "已更新派发状态", snapshot: snap },
  "v1.installCli": { ok: true, message: "CLI 已更新", snapshot: snap },
  "v1.jump": { ok: true, mode: "focused" },
  "v1.policyTest": {
    ok: true,
    action: "review",
    ruleIndex: 2,
    reason: '命中规则 #2（paths=["src/kernel/**","schemas/**"]）',
    agent: "codex",
    model: "gpt-6.2-astra",
    effort: "xhigh",
    family: "openai",
    crossFamily: true,
  },
});

export default defineCheck({
  reviewer_empty: {
    storage: { panelTab: "reviewer", activeHost: "local" },
    requests: baseRequests(EMPTY_SNAPSHOT),
  },
  reviewer_data: {
    storage: { panelTab: "reviewer", activeHost: "local" },
    requests: baseRequests(POPULATED_SNAPSHOT),
  },
  oracle_empty: {
    storage: { panelTab: "oracle", activeHost: "local" },
    requests: baseRequests(EMPTY_SNAPSHOT),
  },
  oracle_data: {
    storage: { panelTab: "oracle", activeHost: "local" },
    requests: baseRequests(POPULATED_SNAPSHOT),
  },
  policy_data: {
    storage: { panelTab: "policy", activeHost: "local" },
    requests: baseRequests(POPULATED_SNAPSHOT),
  },
  config_data: {
    storage: { panelTab: "config", activeHost: "local" },
    requests: baseRequests(POPULATED_SNAPSHOT),
  },
  remote_host: {
    storage: { panelTab: "config", activeHost: "env:Gcp" },
    requests: baseRequests(REMOTE_HOST_SNAPSHOT),
  },
  cli_missing: {
    storage: { panelTab: "reviewer", activeHost: "env:WinNas" },
    requests: baseRequests(CLI_MISSING_SNAPSHOT),
  },
  jump_missing: {
    storage: { panelTab: "reviewer", activeHost: "local" },
    requests: {
      ...baseRequests(POPULATED_SNAPSHOT),
      "v1.jump": { ok: false, mode: "workspace_fallback", message: "会话已不在 Orca 历史中" },
    },
  },
});
