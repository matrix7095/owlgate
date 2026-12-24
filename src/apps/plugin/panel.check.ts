import { defineCheck } from "orca/testing";
import type { FindingView, PipelineStepView, WorktreePipelineView } from "../../kernel/pipeline/types.js";
import type { HostOptionView, V1PanelSnapshot } from "./views/snapshot.js";
import type { ModelOptionView } from "./hosts/types.js";
import type { PolicyRuleSummaryView, PolicySummaryView } from "./views/policy.js";

const SAMPLE_HOSTS: readonly HostOptionView[] = [
  { hostId: "local", label: "本地", kind: "local", reachable: true, stale: false },
  { hostId: "env:Gcp", label: "Gcp", kind: "environment", reachable: true, stale: false },
  { hostId: "env:BuildPC", label: "BuildPC", kind: "environment", reachable: true, stale: false },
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
const mkFinding = (
  id: string, severity: FindingView["severity"], claim: string, file: string, line: number,
  status: FindingView["status"], acceptanceCriteria: string | null = null, evidence: string | null = null, repro: string | null = null,
): FindingView => ({
  caseId: "rev-001", id, severity, claim, file, line, acceptanceCriteria, evidence, repro,
  status, firstRound: 1, lastRound: 2, dispute: null, rulingReason: null,
});
const mkPipe = (
  worktreePath: string, repo: string, branch: string, updatedAt: string, state: WorktreePipelineView["state"],
  totals: WorktreePipelineView["totals"], steps: readonly PipelineStepView[], findings: readonly FindingView[] = [],
): WorktreePipelineView => ({ worktreePath, repo, branch, updatedAt, state, totals, steps, findings });

const nowDate = new Date();
const mkTodayIso = (nowMs: number): ((minutesAgo: number) => string) => {
  const d = new Date(nowMs);
  const startOfLocalTodayMs = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const fixtureAnchorMs = Math.max(nowMs, startOfLocalTodayMs + 90 * 60_000);
  return (minutesAgo: number): string => new Date(fixtureAnchorMs - minutesAgo * 60_000).toISOString();
};

const mkSamplePipelines = (en: boolean, todayIso: (minutesAgo: number) => string): readonly WorktreePipelineView[] => [
  mkPipe(
    "/repo/ratfish", "/repo", "fix/panel-host-cache", todayIso(0.5), "running",
    { durationMs: 829_000, tokens: 7_600_000, findings: 3, resolved: 1, open: 2, blockers: 3, blockersResolved: 1, blockersOpen: 2, advisories: 0 },
    [
      mkStep(
        "rev-001#3", en ? "Review R3" : "审查 R3", 3, "running", "RUNNING",
        en ? "Checking 2 remaining items" : "核对剩余 2 项问题",
        todayIso(1.7), null, 72_000, 300_000,
        mkTrig(en ? "src/** changed" : "src/** 有改动", "9f3e2a1000000"),
        { sessionId: "sess-rev-3", terminalHandle: "term-rev-3", sessionAlive: true },
      ),
      mkStep(
        "rev-001#2", en ? "Review R2" : "审查 R2", 2, "block", "BLOCK",
        en ? "1 fixed, 2 left" : "修 1 剩 2",
        todayIso(10), todayIso(6.8), 192_000, null,
        mkTrig(en ? "src/** changed" : "src/** 有改动", "7a1b2c3000000"),
        { resolved: ["F1"], remaining: ["F2", "F3"], sessionId: "sess-rev-1", terminalHandle: "term-rev-1" },
      ),
      mkStep(
        "rev-001#1", en ? "Review R1" : "审查 R1", 1, "block", "BLOCK",
        en ? "3 issues found" : "发现 3 项问题",
        todayIso(16), todayIso(11.2), 289_000, 5_100_000,
        mkTrig(en ? "src/** changed" : "src/** 有改动", "614a79b000000"),
        { raised: ["F1", "F2", "F3"], sessionId: "sess-rev-1", terminalHandle: "term-rev-1" },
      ),
      mkStep(
        "plan-001#1", en ? "Plan" : "方案", 1, "approve", "APPROVE",
        en ? "1 advisory watchpoint" : "附 1 条观察项",
        todayIso(22), todayIso(17.4), 276_000, 2_200_000,
        mkTrig("plan-panel-cache.md", null, null, "manual"),
        { role: "oracle", kind: "plan", agent: "claude", model: "claude-opus-5-5", effort: "xhigh", family: "claude", sessionId: "sess-plan-1" },
      ),
    ],
    [
      mkFinding("F1", "blocker", en ? "Cache key missing hostId" : "缓存键缺少 hostId", "panel.tsx", 3790, "resolved", en ? "Scope cache key by hostId in CLI and panel" : "在 CLI 与面板按 hostId 分离缓存键", en ? "Switching hosts reuses local snapshot key" : "切换主机时复用了本机快照键"),
      mkFinding("F2", "blocker", en ? "Selector reads stale path" : "selector 读旧路径", "panel.tsx", 3821, "open", en ? "Read active workspace path" : "改为读取当前工作区路径"),
      mkFinding("F3", "blocker", en ? "Offline host not covered" : "离线主机未覆盖", "v1-panel-service.ts", 412, "open", en ? "Add offline fallback test" : "补充离线主机回退测试", null, "pnpm exec vitest run tests/plugin/v1-panel.test.ts"),
    ],
  ),
  mkPipe(
    "/repo/amphipod", "/repo", "feat/opencode-guidance", todayIso(8), "pass",
    { durationMs: 849_000, tokens: 7_400_000, findings: 2, resolved: 2, open: 0, blockers: 2, blockersResolved: 2, blockersOpen: 0, advisories: 0 },
    [mkStep(
      "rev-002#3", en ? "Review R3" : "审查 R3", 3, "pass", "PASS",
      en ? "All issues verified fixed" : "全部问题确认修复",
      todayIso(12), todayIso(8), 240_000, 2_400_000,
      mkTrig(en ? "Default review" : "默认审查", "abc1234000000"),
      { resolved: ["G1", "G2"], sessionId: "sess-amp-3" },
    )],
  ),
  mkPipe(
    "/other/krill", "/other", "fix/sync-race", todayIso(40), "human",
    { durationMs: 540_000, tokens: 3_100_000, findings: 1, resolved: 0, open: 1, blockers: 1, blockersResolved: 0, blockersOpen: 1, advisories: 0 },
    [mkStep(
      "rev-003#3", en ? "Review R3" : "审查 R3", 3, "human", "ESCALATE_HUMAN",
      en ? "No agreement after 3 rounds" : "3 轮未达成一致",
      todayIso(49), todayIso(40), 540_000, 3_100_000,
      mkTrig(en ? "High-risk L2 change" : "L2 高风险改动", "deadbee000000", 0),
      { agent: "claude", model: "claude-opus-5-5", family: "claude", sessionId: "sess-krill" },
    )],
  ),
];

const mkPopulatedSnapshot = (todayIso: (minutesAgo: number) => string): V1PanelSnapshot => ({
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

const mkAgent = (id: string, name: string, state: string, reason: string, actionHint: string | null, cfg?: { path: string; trusted: boolean | null }, hintCode?: string | null, skill = "ready") => ({
  id, name, supported: true, state, reason, reasonCode: state, actionHint, ...(hintCode !== undefined ? { actionHintCode: hintCode } : {}),
  configPaths: cfg ? [{ path: cfg.path, exists: true, installed: true, validJson: true, trusted: cfg.trusted }] : [],
  skill: { state: skill, path: "/home/dev/.agents/skills/owlgate" },
});
const SAMPLE_GUIDANCE_AGENTS = [
  mkAgent("claude", "Claude", "active", "已生效", null, { path: "/home/dev/.claude/settings.json", trusted: null }, null, "external"),
  mkAgent("codex", "Codex", "needs_trust", "钩子已写入，等待 Codex 信任确认", "请在 Codex 会话中运行 /hooks 启用 owlgate 钩子。", { path: "/home/dev/.codex/hooks.json", trusted: false }, "needs_trust"),
  mkAgent("opencode", "OpenCode", "not_installed", "未安装", null, undefined, "install", "missing"),
  mkAgent("pi", "Pi", "active", "已生效", null, { path: "/home/dev/.pi/agent/extensions/owlgate-guidance.js", trusted: null }, null, "missing"),
];

const baseRequests = (snap: V1PanelSnapshot, en = false, extra: Record<string, unknown> = {}) => {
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
    "v1.config.save": act(en ? "Policy saved" : "策略配置已保存", true),
    "v1.config.unset": act(en ? "Restored global inheritance" : "已恢复继承全局设置", true),
    "v1.config.promote": act(en ? "Promoted to global default" : "已设为全局默认并清理仓库覆盖", true),
    "v1.ping": { ok: true, roundTripMs: 42 },
    "v1.delegation.grantLease": act(en ? "Delegation lease granted" : "已签发托管租约"),
    "v1.delegation.revokeLease": act(en ? "Delegation lease revoked" : "已撤销托管租约，切回在线模式"),
    "v1.delegation.testScript": { ok: true, script: "~/.config/owlgate/probes/holiday-cn.mjs", state: "default", reason: "normal workday", durationMs: 28 },
    "v1.delegation.reviewDecision": act(en ? "Decision accepted" : "已确认采纳该决策"),
    "v1.pause.set": act(en ? "Dispatch state updated" : "已更新派发状态"),
    "v1.worktreeBadge.set": act(en ? "Worktree badge updated" : "已更新工作区状态图标"),
    "v1.installCli": act(en ? "CLI updated" : "CLI 已更新"),
    "v1.cliAutoUpdate.set": act(en ? "CLI auto-update updated" : "已更新自动更新 CLI 开关"),
    "v1.updatePlugin": { ok: true, status: "updated", pluginKey: "owlgate", command: "orca plugin update owlgate", message: en ? "Plugin update finished; reloading OwlGate…" : "插件更新完成，正在重载 OwlGate…" },
    "v1.checkUpdate": { ...act(en ? "Already up to date" : "当前已是最新版本"), latestVersion: snap.pluginVersion, currentVersion: snap.cliVersion, updateAvailable: snap.cliUpdateAvailable },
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
    "v1.guidance.action": { ok: true, hostId: snap.hostId, message: en ? "Agent setup updated" : "已更新 Agent 接入", status: { enabled: true, agents: SAMPLE_GUIDANCE_AGENTS } },
    "v1.policyTest": { ok: true, action: "review", ruleIndex: 2, reason: en ? "src/** changed" : "src/** 有改动", agent: "codex", model: "gpt-6.2-astra", effort: "high", family: "openai", crossFamily: true },
    ...extra,
  };
};

const mkScenario = (storage: Record<string, unknown>, snap: V1PanelSnapshot, extra?: Record<string, unknown>) =>
  ({ storage, requests: baseRequests(snap, storage["panel.locale"] === "en", extra) });

export function buildPanelCheckScenarios(nowMs: number = Date.now()) {
  const todayIso = mkTodayIso(nowMs);
  const populatedSnapshot = mkPopulatedSnapshot(todayIso);
  const populatedSnapshotEn: V1PanelSnapshot = {
    ...populatedSnapshot,
    connection: "Local CLI",
    delegation: { ...populatedSnapshot.delegation!, reason: "Within online working hours" },
    pipelines: mkSamplePipelines(true, todayIso),
  };
  const mkPlanScenario = (en: boolean, conclusion: "CONFIRM" | "ASK_OWNER") => {
    const source = en ? populatedSnapshotEn : populatedSnapshot;
    const first = source.pipelines[0]!;
    const plan = first.steps.find(s => s.kind === "plan")!;
    const summary = conclusion === "CONFIRM"
      ? (en ? "Plan review complete" : "方案评审完成")
      : (en ? "Choose the scope of the change" : "请确定改动范围");
    const step: PipelineStepView = { ...plan, verdict: "human", conclusion, summary, sessionId: null };
    return mkScenario(
      { "panel.locale": en ? "en" : "zh-CN", panelTab: "timeline", listScope: "worktree", activeHost: "local" },
      { ...source, pipelines: [{ ...first, state: "human", steps: [step], findings: [],
        totals: { durationMs: step.durationMs, tokens: step.tokens, findings: 0, resolved: 0, open: 0 } }] },
    );
  };
  const mkUnconfirmedScenario = (en: boolean) => {
    const source = en ? populatedSnapshotEn : populatedSnapshot;
    const first = source.pipelines[0]!, unconfirmedSince = new Date(nowMs - 240_000).toISOString();
    const step = { ...first.steps[0]!, startedAt: unconfirmedSince, unconfirmedSince, sessionAlive: false, summary: null };
    return mkScenario(
      { "panel.locale": en ? "en" : "zh-CN", panelTab: "timeline", listScope: "worktree", activeHost: "local" },
      { ...source, pipelines: [{ ...first, updatedAt: unconfirmedSince, steps: [step, ...first.steps.slice(1)] }] },
    );
  };
  const mkQuestionScenario = (en: boolean) => {
    const source = en ? populatedSnapshotEn : populatedSnapshot;
    const first = source.pipelines[0]!;
    const syncedAt = new Date(nowMs - 12_000).toISOString();
    const step: PipelineStepView = {
      ...first.steps[0]!, verdict: "human", conclusion: "HUMAN", attention: "reviewer_question",
      endedAt: syncedAt, sessionAlive: false, summary: en ? "Waiting for a reply" : "等待回复",
    };
    return mkScenario(
      { "panel.locale": en ? "en" : "zh-CN", panelTab: "timeline", listScope: "worktree", activeHost: "env:Gcp" },
      {
        ...source, hostId: "env:Gcp", lastSuccessAt: syncedAt, timelineSyncedAt: syncedAt, refreshedAt: syncedAt,
        connection: en ? "Paired Gcp" : "配对环境 Gcp",
        pipelines: [{ ...first, state: "human", steps: [step, ...first.steps.slice(1)] }],
      },
    );
  };
  const cliMissingSnapshot: V1PanelSnapshot = {
    ...populatedSnapshot, hostId: "env:BuildPC", cliVersion: null, cliMissing: true, localCliPath: null,
    connection: "配对环境 BuildPC", hostError: "远端主机 BuildPC 尚未安装 owlgate CLI。", pipelines: [],
  };
  const cliMissingSnapshotEn: V1PanelSnapshot = {
    ...populatedSnapshotEn, hostId: "env:BuildPC", cliVersion: null, cliMissing: true, localCliPath: null,
    connection: "Paired BuildPC", hostError: "owlgate CLI is not installed on BuildPC.", pipelines: [],
  };
  const offlineSnapshot: V1PanelSnapshot = {
    ...populatedSnapshot, hostId: "env:Gcp",
    hosts: SAMPLE_HOSTS.map((h) => (h.hostId === "env:Gcp" ? { ...h, reachable: false, stale: true } : h)),
    connection: "配对环境 Gcp", dataStale: true, lastSuccessAt: todayIso(15), hostError: "连接 Gcp 超时",
  };
  const offlineSnapshotEn: V1PanelSnapshot = {
    ...populatedSnapshotEn, hostId: "env:Gcp",
    hosts: SAMPLE_HOSTS.map((h) => (h.hostId === "env:Gcp" ? { ...h, reachable: false, stale: true } : h)),
    connection: "Paired Gcp", dataStale: true, lastSuccessAt: todayIso(15), hostError: "Connection to Gcp timed out",
  };
  const mkPolicyErrorSnapshot = (en: boolean): V1PanelSnapshot => ({
    ...(en ? populatedSnapshotEn : populatedSnapshot),
    policy: {
      ...REPO_OVERRIDE_POLICY,
      source: "error",
      error: en ? "Invalid YAML at .owlgate/policy.yaml:12:5" : ".owlgate/policy.yaml 第 12 行语法错误",
    },
  });
  const mkPausedSnapshot = (en: boolean): V1PanelSnapshot => ({
    ...(en ? populatedSnapshotEn : populatedSnapshot),
    paused: true,
  });
  const mkErrorNoSnapshotScenario = (en: boolean) => ({
    storage: { "panel.locale": en ? "en" : "zh-CN", panelTab: "timeline", listScope: "worktree", activeHost: "local" },
    requests: {
      ...baseRequests(en ? populatedSnapshotEn : populatedSnapshot, en),
      "v1.snapshot": null,
    },
  });
  const mkDirtyPolicyScenario = (en: boolean) => mkScenario(
    {
      "panel.locale": en ? "en" : "zh-CN",
      panelTab: "settings",
      settingsTab: "review",
      settingsScope: "/repo",
      activeHost: "local",
      "panel.checkSeed": { draftPatch: { arbitrateAfter: "0" } },
    },
    { ...(en ? populatedSnapshotEn : populatedSnapshot), policy: REPO_OVERRIDE_POLICY },
  );
  const mkDiagnostics = (en: boolean) => mkScenario(
    { "panel.locale": en ? "en" : "zh-CN", panelTab: "timeline", listScope: "host", activeHost: "local", "panel.checkSeed": { reviewDrawerOpen: true } },
    en ? populatedSnapshotEn : populatedSnapshot,
    { "reviewDiagnostics.list": [85000, 134000, 388000].map((durationMs, i) => ({
      caseId: `demo-${i}`, round: 1, path: "/repo/ratfish", agent: "codex", durationMs,
      startedAt: new Date(nowMs - 600_000 - i * 500_000).toISOString(), outcome: i === 0 ? "BLOCK" : "PASS",
    })) },
  );
  const mkHostMenuScenario = (en: boolean) => mkScenario(
    { "panel.locale": en ? "en" : "zh-CN", panelTab: "timeline", listScope: "worktree", activeHost: "local" },
    {
      ...(en ? populatedSnapshotEn : populatedSnapshot),
      hosts: [
        { hostId: "local", label: en ? "Local (MBP14)" : "本地 (MBP14)", kind: "local", reachable: true, stale: false },
        ...SAMPLE_HOSTS.slice(1),
        { hostId: "env:WinNas", label: "WinNas", kind: "environment", reachable: false, stale: true, errorMessage: "offline" },
      ],
    },
  );
  const mkLeaseDrawerScenario = (en: boolean) => mkScenario(
    {
      "panel.locale": en ? "en" : "zh-CN",
      panelTab: "timeline",
      listScope: "worktree",
      activeHost: "local",
      "panel.checkSeed": { leaseDrawerOpen: true },
    },
    en ? populatedSnapshotEn : populatedSnapshot,
  );
  const mkDelegationActiveScenario = (en: boolean) => mkScenario(
    { "panel.locale": en ? "en" : "zh-CN", panelTab: "timeline", listScope: "host", activeHost: "local" },
    {
      ...(en ? populatedSnapshotEn : populatedSnapshot),
      presence: "resting",
      delegation: {
        presence: "resting",
        route: "lease",
        reason: en ? "Active delegation lease" : "托管租约生效中",
        enabled: true,
        activeLease: {
          leaseId: "lease-demo-1",
          scopeType: "repo",
          repo: "matrix7095/owlgate",
          maxDecisions: 5,
          usedDecisions: 1,
          grantedAt: todayIso(90),
          expiresAt: todayIso(-150),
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
            rationale: en
              ? "Reuse existing cache key structure; minimal and reversible"
              : "沿用现有缓存键结构，改动最小且完全可逆",
            compensationJson: JSON.stringify({ kind: "git_revert", baseSha: "614a79b000000" }),
            reviewStatus: "pending",
            reviewedAt: null,
            createdAt: todayIso(20),
          },
        ],
      },
    },
  );

  return {
    timeline_worktree: mkScenario({ "panel.locale": "zh-CN", panelTab: "timeline", listScope: "worktree", activeHost: "local" }, populatedSnapshot),
    timeline_worktree_en: mkScenario({ "panel.locale": "en", panelTab: "timeline", listScope: "worktree", activeHost: "local" }, populatedSnapshotEn),
    timeline_worktree_empty: mkScenario({ "panel.locale": "zh-CN", panelTab: "timeline", listScope: "worktree", activeHost: "local" }, populatedSnapshot, {
      "v1.workspaceHost": { hostId: "local", workspaceId: "repo-1::/repo/rorqual", repoRoot: "/repo", worktreePath: "/repo/rorqual", displayName: "rorqual", branch: "matrix7095/rorqual" },
    }),
    timeline_worktree_empty_en: mkScenario({ "panel.locale": "en", panelTab: "timeline", listScope: "worktree", activeHost: "local" }, populatedSnapshotEn, {
      "v1.workspaceHost": { hostId: "local", workspaceId: "repo-1::/repo/rorqual", repoRoot: "/repo", worktreePath: "/repo/rorqual", displayName: "rorqual", branch: "matrix7095/rorqual" },
    }),
    timeline_project: mkScenario({ "panel.locale": "zh-CN", panelTab: "timeline", listScope: "project", activeHost: "local" }, populatedSnapshot),
    timeline_project_en: mkScenario({ "panel.locale": "en", panelTab: "timeline", listScope: "project", activeHost: "local" }, populatedSnapshotEn),
    timeline_host: mkScenario({ "panel.locale": "zh-CN", panelTab: "timeline", listScope: "host", activeHost: "local" }, populatedSnapshot),
    timeline_host_en: mkScenario({ "panel.locale": "en", panelTab: "timeline", listScope: "host", activeHost: "local" }, populatedSnapshotEn),
    settings_policy: mkScenario({ "panel.locale": "zh-CN", panelTab: "settings", settingsTab: "review", settingsScope: "/repo", activeHost: "local" }, { ...populatedSnapshot, policy: REPO_OVERRIDE_POLICY }),
    settings_policy_en: mkScenario({ "panel.locale": "en", panelTab: "settings", settingsTab: "review", settingsScope: "/repo", activeHost: "local" }, { ...populatedSnapshotEn, policy: REPO_OVERRIDE_POLICY }),
    settings_system: mkScenario({ "panel.locale": "zh-CN", panelTab: "settings", settingsTab: "system", activeHost: "local" }, populatedSnapshot),
    settings_system_en: mkScenario({ "panel.locale": "en", panelTab: "settings", settingsTab: "system", activeHost: "local" }, populatedSnapshotEn),
    orca_cli_missing: mkScenario({ "panel.locale": "zh-CN", panelTab: "timeline", activeHost: "local" }, { ...populatedSnapshot, hosts: SAMPLE_HOSTS.slice(0, 1), hostDiscoveryIssue: "orca_cli_missing" }),
    orca_cli_missing_en: mkScenario({ "panel.locale": "en", panelTab: "timeline", activeHost: "local" }, { ...populatedSnapshotEn, hosts: SAMPLE_HOSTS.slice(0, 1), hostDiscoveryIssue: "orca_cli_missing" }),
    cli_missing: mkScenario({ "panel.locale": "zh-CN", panelTab: "timeline", activeHost: "env:BuildPC" }, cliMissingSnapshot),
    cli_missing_en: mkScenario({ "panel.locale": "en", panelTab: "timeline", activeHost: "env:BuildPC" }, cliMissingSnapshotEn),
    timeline_confirm: mkPlanScenario(false, "CONFIRM"),
    timeline_confirm_en: mkPlanScenario(true, "CONFIRM"),
    timeline_owner: mkPlanScenario(false, "ASK_OWNER"),
    timeline_owner_en: mkPlanScenario(true, "ASK_OWNER"),
    timeline_unconfirmed: mkUnconfirmedScenario(false),
    timeline_unconfirmed_en: mkUnconfirmedScenario(true),
    timeline_question: mkQuestionScenario(false),
    timeline_question_en: mkQuestionScenario(true),
    offline: mkScenario({ "panel.locale": "zh-CN", panelTab: "timeline", listScope: "worktree", activeHost: "env:Gcp" }, offlineSnapshot),
    offline_en: mkScenario({ "panel.locale": "en", panelTab: "timeline", listScope: "worktree", activeHost: "env:Gcp" }, offlineSnapshotEn),
    delegation_active: mkDelegationActiveScenario(false),
    delegation_active_en: mkDelegationActiveScenario(true),
    settings_policy_dirty: mkDirtyPolicyScenario(false),
    settings_policy_dirty_en: mkDirtyPolicyScenario(true),
    policy_error: mkScenario({ "panel.locale": "zh-CN", panelTab: "timeline", listScope: "worktree", activeHost: "local" }, mkPolicyErrorSnapshot(false)),
    policy_error_en: mkScenario({ "panel.locale": "en", panelTab: "timeline", listScope: "worktree", activeHost: "local" }, mkPolicyErrorSnapshot(true)),
    error_no_snapshot: mkErrorNoSnapshotScenario(false),
    error_no_snapshot_en: mkErrorNoSnapshotScenario(true),
    paused: mkScenario({ "panel.locale": "zh-CN", panelTab: "timeline", listScope: "worktree", activeHost: "local" }, mkPausedSnapshot(false)),
    paused_en: mkScenario({ "panel.locale": "en", panelTab: "timeline", listScope: "worktree", activeHost: "local" }, mkPausedSnapshot(true)),
    lease_drawer: mkLeaseDrawerScenario(false),
    lease_drawer_en: mkLeaseDrawerScenario(true),
    host_menu: mkHostMenuScenario(false),
    host_menu_en: mkHostMenuScenario(true),
    review_drawer: mkDiagnostics(false),
    review_drawer_en: mkDiagnostics(true),
  };
}

const DEFAULT_SCENARIOS = buildPanelCheckScenarios(nowDate.getTime());

export default defineCheck({
  host_menu: DEFAULT_SCENARIOS.host_menu,
  host_menu_en: DEFAULT_SCENARIOS.host_menu_en,
  review_drawer: DEFAULT_SCENARIOS.review_drawer,
  review_drawer_en: DEFAULT_SCENARIOS.review_drawer_en,
  timeline_worktree: DEFAULT_SCENARIOS.timeline_worktree,
  timeline_worktree_en: DEFAULT_SCENARIOS.timeline_worktree_en,
  timeline_worktree_empty: DEFAULT_SCENARIOS.timeline_worktree_empty,
  timeline_worktree_empty_en: DEFAULT_SCENARIOS.timeline_worktree_empty_en,
  timeline_project: DEFAULT_SCENARIOS.timeline_project,
  timeline_project_en: DEFAULT_SCENARIOS.timeline_project_en,
  timeline_host: DEFAULT_SCENARIOS.timeline_host,
  timeline_host_en: DEFAULT_SCENARIOS.timeline_host_en,
  settings_policy: DEFAULT_SCENARIOS.settings_policy,
  settings_policy_en: DEFAULT_SCENARIOS.settings_policy_en,
  settings_system: DEFAULT_SCENARIOS.settings_system,
  settings_system_en: DEFAULT_SCENARIOS.settings_system_en,
  orca_cli_missing: DEFAULT_SCENARIOS.orca_cli_missing,
  orca_cli_missing_en: DEFAULT_SCENARIOS.orca_cli_missing_en,
  cli_missing: DEFAULT_SCENARIOS.cli_missing,
  cli_missing_en: DEFAULT_SCENARIOS.cli_missing_en,
  timeline_confirm: DEFAULT_SCENARIOS.timeline_confirm,
  timeline_confirm_en: DEFAULT_SCENARIOS.timeline_confirm_en,
  timeline_owner: DEFAULT_SCENARIOS.timeline_owner,
  timeline_owner_en: DEFAULT_SCENARIOS.timeline_owner_en,
  timeline_unconfirmed: DEFAULT_SCENARIOS.timeline_unconfirmed,
  timeline_unconfirmed_en: DEFAULT_SCENARIOS.timeline_unconfirmed_en,
  timeline_question: DEFAULT_SCENARIOS.timeline_question,
  timeline_question_en: DEFAULT_SCENARIOS.timeline_question_en,
  offline: DEFAULT_SCENARIOS.offline,
  offline_en: DEFAULT_SCENARIOS.offline_en,
  delegation_active: DEFAULT_SCENARIOS.delegation_active,
  delegation_active_en: DEFAULT_SCENARIOS.delegation_active_en,
  settings_policy_dirty: DEFAULT_SCENARIOS.settings_policy_dirty,
  settings_policy_dirty_en: DEFAULT_SCENARIOS.settings_policy_dirty_en,
  policy_error: DEFAULT_SCENARIOS.policy_error,
  policy_error_en: DEFAULT_SCENARIOS.policy_error_en,
  error_no_snapshot: DEFAULT_SCENARIOS.error_no_snapshot,
  error_no_snapshot_en: DEFAULT_SCENARIOS.error_no_snapshot_en,
  paused: DEFAULT_SCENARIOS.paused,
  paused_en: DEFAULT_SCENARIOS.paused_en,
  lease_drawer: DEFAULT_SCENARIOS.lease_drawer,
  lease_drawer_en: DEFAULT_SCENARIOS.lease_drawer_en,
});
