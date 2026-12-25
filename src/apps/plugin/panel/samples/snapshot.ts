import type { PolicyRuleSummaryView, PolicySummaryView } from "../../views/policy.js";
import type { HostOptionView, V1PanelSnapshot } from "../../views/snapshot.js";
import { mkSamplePipelines } from "./pipelines.js";

/** The state of a host that the sample views start from. */
type MinutesAgo = (minutesAgo: number) => string;
export const SAMPLE_HOSTS: readonly HostOptionView[] = [
  { hostId: "local", label: "本地", kind: "local", reachable: true, stale: false },
  { hostId: "env:Gcp", label: "Gcp", kind: "environment", reachable: true, stale: false },
  { hostId: "env:BuildPC", label: "BuildPC", kind: "environment", reachable: true, stale: false },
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
export const REPO_OVERRIDE_POLICY: PolicySummaryView = {
  ...SAMPLE_POLICY, source: "repo", path: "/repo/.owlgate/policy.yaml",
  layers: { global: "/home/dev/.config/owlgate/policy.yaml", repo: "/repo/.owlgate/policy.yaml" },
  fieldSources: { "cross_family.reviewer": "repo", "cross_family.oracle": "global", "roles.reviewer": "repo", "roles.oracle": "global", "review.max_rounds": "repo" },
  hashes: { global: "sha-global-1", repo: "sha-repo-1" },
};

const mkPopulatedSnapshot = (todayIso: MinutesAgo): V1PanelSnapshot => ({
  hostId: "local", hosts: SAMPLE_HOSTS,
  repos: [
    { path: "/repo", name: "owlgate", hasOverride: true, aliasPaths: ["/repo/ratfish", "/repo/amphipod", "/repo/rorqual"] },
    { path: "/other", name: "demo-api", hasOverride: false, aliasPaths: ["/other/krill"] },
  ],
  repoRoot: "/repo", pluginVersion: "1.10.5", cliVersion: "1.10.5", cliMissing: false, cliUpdateAvailable: false,
  localCliPath: "/home/dev/.local/bin/owlgate", connection: "本机 CLI", presence: "online", paused: false,
  delegation: {
    presence: "online",
    route: "default_online",
    reason: "当前处于在线工作时段",
    enabled: true,
    activeLease: null,
    remainingLeaseMs: null,
    remainingBudget: null,
    scriptProbe: { ok: true, state: "default", reason: "normal workday" },
    pendingDecisions: [],
  },
  worktreeBadge: { enabled: true, style: "emoji" },
  pipelines: mkSamplePipelines(false, todayIso),
  projectReports: [
    {
      repo: "matrix7095/owlgate",
      repoRoot: "/repo",
      worktreePath: "/repo",
      worktreePaths: ["/repo", "/repo/ratfish", "/repo/amphipod"],
      windowDays: 30,
      reviewedCases: 20,
      firstPassCount: 14,
      averageRounds: 1.4,
      medianRoundDurationMs: 46_000,
      multiRoundBlockers: 2,
      hotspotFiles: [
        { file: "src/apps/plugin/panel.tsx", casesCount: 4, findingsCount: 5, blockerCount: 2 },
        { file: "src/apps/plugin/v1-panel-service.ts", casesCount: 3, findingsCount: 3, blockerCount: 1 },
      ],
      rubricStats: [
        { rubricId: "owlgate/reviewer-lean-diff", total: 12, overruled: 2, effectiveFalsePositiveRate: 2 / 12 },
        { rubricId: "owlgate/reviewer-new-comments", total: 8, overruled: 1, effectiveFalsePositiveRate: 1 / 8 },
      ],
    },
  ],
  worktreeDiff: { worktreePath: "/repo/ratfish", scope: "working", files: 12, added: 4889, deleted: 1659 },
  policy: SAMPLE_POLICY,
  rubricsCatalog: [
    { id: "owlgate/reviewer-lean-diff", namespace: "owlgate", version: 1, description: "Keep diffs lean and flag over-engineering", roles: ["reviewer"], stages: ["review"], paths: ["**/*"], defaultEnforcement: "advisory", estimatedTokens: 150, sourcePath: "policy/rubrics/reviewer-lean-diff.md", hasPrecheck: false, preview: "### Lean Diff" },
    { id: "owlgate/reviewer-new-comments", namespace: "owlgate", version: 1, description: "Audit newly added comments in the diff", roles: ["reviewer"], stages: ["review"], paths: ["**/*.ts"], defaultEnforcement: "advisory", estimatedTokens: 140, sourcePath: "policy/rubrics/reviewer-new-comments.md", hasPrecheck: true, preview: "### New Comments" },
    { id: "owlgate/oracle-plan-sharpen", namespace: "owlgate", version: 1, description: "Pressure-test plans against first principles", roles: ["oracle"], stages: ["plan"], paths: ["**/*"], defaultEnforcement: "advisory", estimatedTokens: 130, sourcePath: "policy/rubrics/oracle-plan-sharpen.md", hasPrecheck: false, preview: "### Plan Sharpen" },
    { id: "owlgate/oracle-decide-premortem", namespace: "owlgate", version: 1, description: "Run a quick pre-mortem before committing to a decision", roles: ["oracle"], stages: ["decide"], paths: ["**/*"], defaultEnforcement: "advisory", estimatedTokens: 125, sourcePath: "policy/rubrics/oracle-decide-premortem.md", hasPrecheck: false, preview: "### Pre-mortem" },
    { id: "repo/adr-discipline", namespace: "repo", version: 1, description: "Require ADRs for port or contract changes", roles: ["oracle", "reviewer"], stages: ["plan", "review"], paths: ["src/ports/**", "contracts/schemas/**"], defaultEnforcement: "advisory", estimatedTokens: 110, sourcePath: ".owlgate/rubrics/adr-discipline.md", hasPrecheck: false, preview: "### ADR Discipline" },
  ],
  refreshedAt: todayIso(0),
});

/** What a host with some work shows, in the wanted language. */
export function sampleSnapshot(en: boolean, todayIso: MinutesAgo): V1PanelSnapshot {
  const snap = mkPopulatedSnapshot(todayIso);
  return en ? { ...snap, connection: "Local CLI", delegation: { ...snap.delegation!, reason: "Within online working hours" }, pipelines: mkSamplePipelines(true, todayIso) } : snap;
}
