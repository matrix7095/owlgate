// Render scenarios for `orca plugin check` and `orca plugin shot --scenario` (run with `npm run plugin:check`).
import { defineCheck } from "orca/testing";
import type { PolicySummaryView, V1PanelSnapshot } from "./v1-panel-service.js";

const SAMPLE_POLICY: PolicySummaryView = {
  source: "default",
  path: "/repo/policy/default.yaml",
  enforce: true,
  reviewerFamily: "prefer_cross",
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
  repoRoot: "/repo",
  reviewers: [],
  oracles: [],
  policy: SAMPLE_POLICY,
  refreshedAt: "2026-12-07T09:50:30.000Z",
};

const POPULATED_SNAPSHOT: V1PanelSnapshot = {
  repoRoot: "/repo",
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
  policy: SAMPLE_POLICY,
  refreshedAt: "2026-12-07T09:50:30.000Z",
};

const baseRequests = (snap: V1PanelSnapshot) => ({
  "v1.snapshot": snap,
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
    storage: { panelTab: "reviewer" },
    requests: baseRequests(EMPTY_SNAPSHOT),
  },
  reviewer_data: {
    storage: { panelTab: "reviewer" },
    requests: baseRequests(POPULATED_SNAPSHOT),
  },
  oracle_empty: {
    storage: { panelTab: "oracle" },
    requests: baseRequests(EMPTY_SNAPSHOT),
  },
  oracle_data: {
    storage: { panelTab: "oracle" },
    requests: baseRequests(POPULATED_SNAPSHOT),
  },
  policy_data: {
    storage: { panelTab: "policy" },
    requests: baseRequests(POPULATED_SNAPSHOT),
  },
  jump_missing: {
    storage: { panelTab: "reviewer" },
    requests: {
      ...baseRequests(POPULATED_SNAPSHOT),
      "v1.jump": { ok: false, mode: "workspace_fallback", message: "会话已不在 Orca 历史中" },
    },
  },
});
