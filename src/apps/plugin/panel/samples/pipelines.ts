import type { FindingView, PipelineStepView, WorktreePipelineView } from "../../../../kernel/pipeline/types.js";

/** Reviews and plans that the sample views show. */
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

export const mkTodayIso = (nowMs: number): ((minutesAgo: number) => string) => {
  const d = new Date(nowMs);
  const startOfLocalTodayMs = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const fixtureAnchorMs = Math.max(nowMs, startOfLocalTodayMs + 90 * 60_000);
  return (minutesAgo: number): string => new Date(fixtureAnchorMs - minutesAgo * 60_000).toISOString();
};

export const mkSamplePipelines = (en: boolean, todayIso: (minutesAgo: number) => string): readonly WorktreePipelineView[] => [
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
