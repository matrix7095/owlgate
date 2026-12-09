import { describe, expect, it } from "vitest";
import { buildLegacyPipelinesFromRows, buildWorktreePipelines, type PipelineCaseInput } from "../../src/apps/shared/pipeline-view.js";
import type { CaseRecord, FindingRecord, RoundRecord } from "../../src/ports/store.js";

const mkCase = (over: Partial<CaseRecord> & Pick<CaseRecord, "caseId" | "role" | "kind" | "status">): CaseRecord => ({
  repo: "matrix7095/owlgate",
  branch: "feat/pipeline",
  worktreePath: "/repo/wt-a",
  round: 1,
  baseSha: "1111111",
  lastReviewedSha: "2222222",
  planPath: null,
  planHash: null,
  createdAt: "2026-12-08T01:00:00.000Z",
  updatedAt: "2026-12-08T01:10:00.000Z",
  ...over,
});

const mkRound = (over: Partial<RoundRecord> & Pick<RoundRecord, "caseId" | "round" | "startedAt">): RoundRecord => ({
  headSha: "9f3e2a1000000",
  trigger: "push",
  ruleIndex: 2,
  reason: "规则 #2 src/** 有改动",
  agent: "codex",
  model: "gpt-6.2-astra",
  effort: "high",
  family: "openai",
  orcaRunId: null,
  orcaTaskId: null,
  orcaDispatchId: null,
  terminalHandle: "term-1",
  sessionId: "sess-1",
  result: null,
  endedAt: null,
  ...over,
});

const mkFinding = (
  over: Partial<FindingRecord> & Pick<FindingRecord, "caseId" | "findingId" | "claim" | "status">,
): FindingRecord => ({
  firstRound: 1,
  lastRound: 1,
  severity: "major",
  file: "src/panel.tsx",
  line: 100,
  acceptanceCriteria: null,
  dispute: null,
  rulingReason: null,
  ...over,
});

describe("buildWorktreePipelines", () => {
  it("merges reviewer rounds and oracle cases in reverse chronological order, derives verdicts/findings, and avoids double-counting tokens", () => {
    const revCase = mkCase({
      caseId: "rev-1",
      role: "reviewer",
      kind: "review",
      status: "running",
      round: 3,
      updatedAt: "2026-12-08T01:25:00.000Z",
    });
    const planCase = mkCase({
      caseId: "plan-1",
      role: "oracle",
      kind: "plan",
      branch: null,
      status: "approve",
      round: 2,
      planPath: "/tmp/plan.md",
      createdAt: "2026-12-08T01:00:00.000Z",
      updatedAt: "2026-12-08T01:08:00.000Z",
    });

    const inputs: PipelineCaseInput[] = [
      {
        caseRecord: planCase,
        repoRoot: "/repo",
        caseTokens: 2_200_000,
        roundTokens: [1_000_000, 1_200_000],
        rounds: [
          mkRound({
            caseId: "plan-1",
            round: 1,
            agent: "claude",
            model: "claude-opus-5-5",
            startedAt: "2026-12-08T01:00:00.000Z",
            endedAt: "2026-12-08T01:03:00.000Z",
            result: JSON.stringify({ result: "REVISE", points: ["补充迁移说明"] }),
          }),
          mkRound({
            caseId: "plan-1",
            round: 2,
            agent: "claude",
            model: "claude-opus-5-5",
            startedAt: "2026-12-08T01:04:00.000Z",
            endedAt: "2026-12-08T01:08:00.000Z",
            result: JSON.stringify({ result: "APPROVE", points: ["附 1 条观察项"] }),
          }),
        ],
        findings: [],
      },
      {
        caseRecord: revCase,
        repoRoot: "/repo",
        caseTokens: 5_100_000,
        // R1 and R2 share session (R2 token null), R3 rotated to new session
        roundTokens: [3_100_000, null, 2_000_000],
        sessionAliveByRound: [false, false, true],
        rounds: [
          mkRound({
            caseId: "rev-1",
            round: 1,
            startedAt: "2026-12-08T01:10:00.000Z",
            endedAt: "2026-12-08T01:14:00.000Z",
            result: JSON.stringify({ verdict: "BLOCK", summary: "发现 2 项问题" }),
          }),
          mkRound({
            caseId: "rev-1",
            round: 2,
            startedAt: "2026-12-08T01:16:00.000Z",
            endedAt: "2026-12-08T01:19:00.000Z",
            result: null, // earlier round without explicit result -> inferred block
          }),
          mkRound({
            caseId: "rev-1",
            round: 3,
            startedAt: "2026-12-08T01:24:00.000Z",
            endedAt: null,
            result: null,
          }),
        ],
        findings: [
          mkFinding({
            caseId: "rev-1",
            findingId: "F1",
            severity: "blocker",
            claim: "缓存键缺少 hostId",
            status: "resolved",
            firstRound: 1,
            lastRound: 2,
          }),
          mkFinding({
            caseId: "rev-1",
            findingId: "F2",
            severity: "major",
            claim: "离线主机未覆盖",
            status: "open",
            firstRound: 1,
            lastRound: 2,
          }),
        ],
      },
    ];

    const pipelines = buildWorktreePipelines(inputs, { nowMs: Date.parse("2026-12-08T01:25:12.000Z") });
    expect(pipelines).toHaveLength(1);
    const p = pipelines[0]!;
    expect(p.worktreePath).toBe("/repo/wt-a");
    expect(p.repo).toBe("/repo");
    expect(p.branch).toBe("feat/pipeline");
    expect(p.state).toBe("running");

    // Reverse chronological steps: R3 -> R2 -> R1 -> plan#2 -> plan#1
    expect(p.steps.map((s) => s.key)).toEqual(["rev-1#3", "rev-1#2", "rev-1#1", "plan-1#2", "plan-1#1"]);
    expect(p.steps[0]!.verdict).toBe("running");
    expect(p.steps[0]!.sessionAlive).toBe(true);
    expect(p.steps[0]!.durationMs).toBe(72_000);
    expect(p.steps[1]!.verdict).toBe("block");
    expect(p.steps[1]!.tokens).toBeNull();
    expect(p.steps[1]!.resolved).toEqual(["F1"]);
    expect(p.steps[2]!.verdict).toBe("block");
    expect(p.steps[2]!.raised).toEqual(["F1", "F2"]);
    expect(p.steps[3]!.verdict).toBe("approve");
    expect(p.steps[4]!.verdict).toBe("revise");

    // Totals: case-level tokens summed once (5.1M + 2.2M = 7.3M), duration summed across all 5 steps
    expect(p.totals.tokens).toBe(7_300_000);
    expect(p.totals.durationMs).toBe((3 + 4 + 4 + 3) * 60_000 + 72_000);
    expect(p.totals.findings).toBe(2);
    expect(p.totals.resolved).toBe(1);
    expect(p.totals.open).toBe(1);
  });

  it("keeps only the latest reviewer branch per worktree while retaining same-worktree oracle cases", () => {
    const oldBranchCase = mkCase({
      caseId: "rev-old",
      role: "reviewer",
      kind: "review",
      branch: "feat/old",
      status: "pass",
      updatedAt: "2026-12-08T01:00:00.000Z",
    });
    const newBranchCase = mkCase({
      caseId: "rev-new",
      role: "reviewer",
      kind: "review",
      branch: "feat/new",
      status: "pass",
      updatedAt: "2026-12-08T02:00:00.000Z",
    });
    const decideCase = mkCase({
      caseId: "dec-1",
      role: "oracle",
      kind: "decide",
      branch: null,
      status: "decided",
      updatedAt: "2026-12-08T01:30:00.000Z",
    });

    const pipelines = buildWorktreePipelines([
      {
        caseRecord: oldBranchCase,
        rounds: [mkRound({ caseId: "rev-old", round: 1, startedAt: "2026-12-08T01:00:00.000Z", endedAt: "2026-12-08T01:01:00.000Z" })],
        findings: [],
      },
      {
        caseRecord: newBranchCase,
        rounds: [mkRound({ caseId: "rev-new", round: 1, startedAt: "2026-12-08T02:00:00.000Z", endedAt: "2026-12-08T02:01:00.000Z" })],
        findings: [],
      },
      {
        caseRecord: decideCase,
        rounds: [
          mkRound({
            caseId: "dec-1",
            round: 1,
            startedAt: "2026-12-08T01:30:00.000Z",
            endedAt: "2026-12-08T01:31:00.000Z",
            result: JSON.stringify({ result: "DECIDE", option_id: "B" }),
          }),
        ],
        findings: [],
      },
    ]);

    expect(pipelines).toHaveLength(1);
    expect(pipelines[0]!.branch).toBe("feat/new");
    expect(pipelines[0]!.steps.map((s) => s.caseId)).toEqual(["rev-new", "dec-1"]);
    expect(pipelines[0]!.steps[1]!.conclusion).toBe("B");
    expect(pipelines[0]!.state).toBe("pass");
  });

  it("handles cases with zero rounds and derives human/error/tampered states", () => {
    const emptyRoundHuman = mkCase({
      caseId: "rev-human",
      role: "reviewer",
      kind: "review",
      status: "human",
      round: 0,
      worktreePath: "/repo/wt-human",
      updatedAt: "2026-12-08T03:00:00.000Z",
    });
    const skippedCase = mkCase({
      caseId: "rev-skip",
      role: "reviewer",
      kind: "review",
      status: "skipped",
      round: 1,
      worktreePath: "/repo/wt-skip",
      updatedAt: "2026-12-08T02:00:00.000Z",
    });

    const pipelines = buildWorktreePipelines([
      { caseRecord: emptyRoundHuman, rounds: [], findings: [] },
      {
        caseRecord: skippedCase,
        rounds: [mkRound({ caseId: "rev-skip", round: 1, startedAt: "2026-12-08T02:00:00.000Z", endedAt: "2026-12-08T02:00:01.000Z", reason: "仅文档变更" })],
        findings: [],
        caseTokens: 999,
        roundTokens: [999],
      },
    ]);

    expect(pipelines.map((p) => p.worktreePath)).toEqual(["/repo/wt-human", "/repo/wt-skip"]);
    expect(pipelines[0]!.state).toBe("human");
    expect(pipelines[0]!.steps).toHaveLength(1);
    expect(pipelines[0]!.steps[0]!.verdict).toBe("human");
    expect(pipelines[1]!.steps[0]!.verdict).toBe("skipped");
    expect(pipelines[1]!.steps[0]!.tokens).toBeNull();
    expect(pipelines[1]!.totals.tokens).toBeNull();
  });

  it("builds simplified legacy pipelines from reviewer and oracle rows", () => {
    const legacy = buildLegacyPipelinesFromRows(
      [
        {
          caseId: "rev-legacy",
          repo: "matrix7095/owlgate",
          branch: "fix/legacy",
          worktreePath: "/remote/wt1",
          status: "block",
          round: 2,
          agent: "codex",
          modelLabel: "codex/gpt-6.2-astra",
          totalTokens: 120_000,
          durationMs: 65_000,
          startedAt: "2026-12-08T04:00:00.000Z",
          endedAt: "2026-12-08T04:01:05.000Z",
          updatedAt: "2026-12-08T04:01:05.000Z",
          running: false,
          sessionId: "s-1",
          terminalHandle: "t-1",
          summary: "还有 1 处边界未处理",
          openFindings: 1,
        },
      ],
      [
        {
          caseId: "plan-legacy",
          repo: "matrix7095/owlgate",
          worktreePath: "/remote/wt1",
          status: "approve",
          round: 1,
          kind: "plan",
          title: "legacy-plan.md",
          conclusion: "APPROVE",
          agent: "claude",
          modelLabel: "claude/claude-opus-5-5",
          totalTokens: 80_000,
          durationMs: 45_000,
          startedAt: "2026-12-08T03:50:00.000Z",
          endedAt: "2026-12-08T03:50:45.000Z",
          updatedAt: "2026-12-08T03:50:45.000Z",
          running: false,
          sessionId: "s-2",
          terminalHandle: null,
          summary: "批准实施",
        },
      ],
    );

    expect(legacy).toHaveLength(1);
    expect(legacy[0]!.state).toBe("blocked");
    expect(legacy[0]!.steps.map((s) => s.label)).toEqual(["审查 R2", "方案"]);
    expect(legacy[0]!.totals.tokens).toBe(200_000);
    expect(legacy[0]!.totals.durationMs).toBe(110_000);
    expect(legacy[0]!.totals.open).toBe(1);
    expect(legacy[0]!.findings).toEqual([]);
  });

  it("keeps round history separate from gate outcomes across capped BLOCK, soft-landed REVISE, arbitration rulings, retries, and legacy rows", () => {
    const cappedReview = mkCase({
      caseId: "rev-cap",
      role: "reviewer",
      kind: "review",
      status: "human",
      round: 2,
      worktreePath: "/repo/wt-cap",
      updatedAt: "2026-12-08T05:10:00.000Z",
    });
    const capPipelines = buildWorktreePipelines([
      {
        caseRecord: cappedReview,
        rounds: [
          mkRound({
            caseId: "rev-cap",
            round: 1,
            startedAt: "2026-12-08T05:00:00.000Z",
            endedAt: "2026-12-08T05:04:00.000Z",
            result: JSON.stringify({ verdict: "BLOCK", summary: "R1 阻断" }),
          }),
          mkRound({
            caseId: "rev-cap",
            round: 2,
            startedAt: "2026-12-08T05:05:00.000Z",
            endedAt: "2026-12-08T05:10:00.000Z",
            result: JSON.stringify({ verdict: "BLOCK", summary: "达到轮次上限" }),
          }),
        ],
        findings: [],
      },
    ]);
    expect(capPipelines[0]!.state).toBe("human");
    expect(capPipelines[0]!.steps.map((s) => s.verdict)).toEqual(["human", "block"]);

    const softPlan = mkCase({
      caseId: "plan-soft",
      role: "oracle",
      kind: "plan",
      status: "approve",
      round: 2,
      worktreePath: "/repo/wt-soft",
      updatedAt: "2026-12-08T05:20:00.000Z",
    });
    const softPipelines = buildWorktreePipelines([
      {
        caseRecord: softPlan,
        rounds: [
          mkRound({
            caseId: "plan-soft",
            round: 1,
            startedAt: "2026-12-08T05:12:00.000Z",
            endedAt: "2026-12-08T05:15:00.000Z",
            result: JSON.stringify({ result: "REVISE", summary: "需补充边界" }),
          }),
          mkRound({
            caseId: "plan-soft",
            round: 2,
            startedAt: "2026-12-08T05:16:00.000Z",
            endedAt: "2026-12-08T05:20:00.000Z",
            result: JSON.stringify({ result: "REVISE", effective_result: "APPROVE", soft_landed: true, summary: "软着陆批准" }),
          }),
        ],
        findings: [],
      },
    ]);
    expect(softPipelines[0]!.state).toBe("pass");
    expect(softPipelines[0]!.steps[0]!.verdict).toBe("approve");
    expect(softPipelines[0]!.steps[0]!.conclusion).toBe("APPROVE");
    expect(softPipelines[0]!.steps[1]!.verdict).toBe("revise");

    const buildArbScenario = (reviewStatus: "block" | "human" | "pass") => {
      const rev = mkCase({
        caseId: `rev-arb-${reviewStatus}`,
        role: "reviewer",
        kind: "review",
        status: reviewStatus,
        round: 3,
        worktreePath: `/repo/wt-arb-${reviewStatus}`,
        updatedAt: "2026-12-08T05:35:00.000Z",
      });
      const arb = mkCase({
        caseId: `arb-${reviewStatus}`,
        role: "oracle",
        kind: "arbitrate",
        status: "decided",
        round: 1,
        planPath: rev.caseId,
        worktreePath: rev.worktreePath,
        updatedAt: "2026-12-08T05:35:00.000Z",
      });
      return buildWorktreePipelines([
        {
          caseRecord: rev,
          rounds: [
            mkRound({
              caseId: rev.caseId,
              round: 3,
              startedAt: "2026-12-08T05:25:00.000Z",
              endedAt: "2026-12-08T05:30:00.000Z",
              result: JSON.stringify({ verdict: "BLOCK", summary: "仍有一项争议" }),
            }),
          ],
          findings: [
            mkFinding({
              caseId: rev.caseId,
              findingId: "F1",
              claim: "仲裁测试问题",
              status: reviewStatus === "pass" ? "overruled" : "upheld",
              dispute: "作者提出争议",
              rulingReason: reviewStatus === "pass" ? "驳回问题" : "维持问题",
            }),
          ],
        },
        {
          caseRecord: arb,
          rounds: [
            mkRound({
              caseId: arb.caseId,
              round: 1,
              reason: `Oracle arbitration for ${rev.caseId}`,
              startedAt: "2026-12-08T05:31:00.000Z",
              endedAt: "2026-12-08T05:35:00.000Z",
              result: JSON.stringify({
                result: "RULED",
                rulings: [{ finding_id: "F1", ruling: reviewStatus === "pass" ? "overruled" : "upheld", reason: "裁决结论" }],
              }),
            }),
          ],
          findings: [],
        },
      ])[0]!;
    };

    const upheldPipe = buildArbScenario("block");
    expect(upheldPipe.state).toBe("blocked");
    expect(upheldPipe.steps[0]!.verdict).toBe("ruled");
    expect(upheldPipe.steps[0]!.targetCaseId).toBe("rev-arb-block");
    expect(upheldPipe.steps[0]!.ruledFindingIds).toEqual(["F1"]);
    expect(upheldPipe.steps[1]!.verdict).toBe("block");

    const escalatedPipe = buildArbScenario("human");
    expect(escalatedPipe.state).toBe("human");
    expect(escalatedPipe.steps[0]!.verdict).toBe("ruled");
    expect(escalatedPipe.steps[1]!.verdict).toBe("block");

    const overruledPipe = buildArbScenario("pass");
    expect(overruledPipe.state).toBe("pass");
    expect(overruledPipe.steps[0]!.verdict).toBe("ruled");
    expect(overruledPipe.steps[1]!.verdict).toBe("block");

    // Older completed error followed by subsequent successful retry
    const retryPipe = buildWorktreePipelines([
      {
        caseRecord: mkCase({
          caseId: "rev-err-old",
          role: "reviewer",
          kind: "review",
          status: "error",
          round: 1,
          worktreePath: "/repo/wt-retry",
          updatedAt: "2026-12-08T06:00:00.000Z",
        }),
        rounds: [
          mkRound({
            caseId: "rev-err-old",
            round: 1,
            startedAt: "2026-12-08T05:59:00.000Z",
            endedAt: "2026-12-08T06:00:00.000Z",
            result: JSON.stringify({ verdict: "ERROR", summary: "超时" }),
          }),
        ],
        findings: [],
      },
      {
        caseRecord: mkCase({
          caseId: "rev-pass-new",
          role: "reviewer",
          kind: "review",
          status: "pass",
          round: 2,
          worktreePath: "/repo/wt-retry",
          updatedAt: "2026-12-08T06:05:00.000Z",
        }),
        rounds: [
          mkRound({
            caseId: "rev-pass-new",
            round: 1,
            startedAt: "2026-12-08T06:01:00.000Z",
            endedAt: "2026-12-08T06:02:00.000Z",
            result: JSON.stringify({ verdict: "ERROR", summary: "首轮失败" }),
          }),
          mkRound({
            caseId: "rev-pass-new",
            round: 2,
            startedAt: "2026-12-08T06:03:00.000Z",
            endedAt: "2026-12-08T06:05:00.000Z",
            result: JSON.stringify({ verdict: "PASS", summary: "重试通过" }),
          }),
        ],
        findings: [],
      },
    ])[0]!;
    expect(retryPipe.state).toBe("pass");

    // Legacy CLI group summaries stay consistent with case statuses
    const legacyUpheld = buildLegacyPipelinesFromRows(
      [
        {
          caseId: "rev-l1",
          repo: "matrix7095/owlgate",
          branch: "fix/l1",
          worktreePath: "/remote/wt-arb",
          status: "block",
          round: 3,
          agent: "codex",
          modelLabel: "codex/gpt-6.2-astra",
          totalTokens: null,
          startedAt: "2026-12-08T07:00:00.000Z",
          updatedAt: "2026-12-08T07:05:00.000Z",
          running: false,
          sessionId: null,
          terminalHandle: null,
          openFindings: 1,
        },
      ],
      [
        {
          caseId: "arb-l1",
          repo: "matrix7095/owlgate",
          worktreePath: "/remote/wt-arb",
          status: "decided",
          round: 1,
          kind: "arbitrate",
          title: "仲裁 rev-l1",
          conclusion: "RULED",
          agent: "claude",
          modelLabel: "claude/claude-opus-5-5",
          totalTokens: null,
          startedAt: "2026-12-08T07:06:00.000Z",
          updatedAt: "2026-12-08T07:08:00.000Z",
          running: false,
          sessionId: null,
          terminalHandle: null,
        },
      ],
    );
    expect(legacyUpheld[0]!.state).toBe("blocked");

    const legacyRetry = buildLegacyPipelinesFromRows(
      [
        {
          caseId: "rev-le1",
          repo: "matrix7095/owlgate",
          branch: "fix/l2",
          worktreePath: "/remote/wt-retry",
          status: "error",
          round: 1,
          agent: "codex",
          modelLabel: "codex/gpt-6.2-astra",
          totalTokens: null,
          startedAt: "2026-12-08T07:00:00.000Z",
          updatedAt: "2026-12-08T07:01:00.000Z",
          running: false,
          sessionId: null,
          terminalHandle: null,
        },
        {
          caseId: "rev-le2",
          repo: "matrix7095/owlgate",
          branch: "fix/l2",
          worktreePath: "/remote/wt-retry",
          status: "pass",
          round: 1,
          agent: "codex",
          modelLabel: "codex/gpt-6.2-astra",
          totalTokens: null,
          startedAt: "2026-12-08T07:02:00.000Z",
          updatedAt: "2026-12-08T07:05:00.000Z",
          running: false,
          sessionId: null,
          terminalHandle: null,
        },
      ],
      [],
    );
    expect(legacyRetry[0]!.state).toBe("pass");

    // F12: passed review (01:00) + plan revise (02:00) + ESCALATE_HUMAN decide (03:00) -> human in current & legacy builders
    const combinedCurrent = buildWorktreePipelines([
      {
        caseRecord: mkCase({
          caseId: "rev-f12",
          role: "reviewer",
          kind: "review",
          status: "pass",
          round: 1,
          worktreePath: "/repo/wt-f12",
          updatedAt: "2026-12-08T01:00:00.000Z",
        }),
        rounds: [
          mkRound({
            caseId: "rev-f12",
            round: 1,
            startedAt: "2026-12-08T00:55:00.000Z",
            endedAt: "2026-12-08T01:00:00.000Z",
            result: JSON.stringify({ verdict: "PASS", summary: "通过" }),
          }),
        ],
        findings: [],
      },
      {
        caseRecord: mkCase({
          caseId: "plan-f12",
          role: "oracle",
          kind: "plan",
          status: "revise",
          round: 1,
          worktreePath: "/repo/wt-f12",
          updatedAt: "2026-12-08T02:00:00.000Z",
        }),
        rounds: [
          mkRound({
            caseId: "plan-f12",
            round: 1,
            startedAt: "2026-12-08T01:55:00.000Z",
            endedAt: "2026-12-08T02:00:00.000Z",
            result: JSON.stringify({ result: "REVISE", summary: "需修订" }),
          }),
        ],
        findings: [],
      },
      {
        caseRecord: mkCase({
          caseId: "dec-f12",
          role: "oracle",
          kind: "decide",
          status: "human",
          round: 1,
          worktreePath: "/repo/wt-f12",
          updatedAt: "2026-12-08T03:00:00.000Z",
        }),
        rounds: [
          mkRound({
            caseId: "dec-f12",
            round: 1,
            startedAt: "2026-12-08T02:55:00.000Z",
            endedAt: "2026-12-08T03:00:00.000Z",
            result: JSON.stringify({ result: "ESCALATE_HUMAN", summary: "转人工拍板" }),
          }),
        ],
        findings: [],
      },
    ]);
    expect(combinedCurrent[0]!.steps[0]!.verdict).toBe("human");
    expect(combinedCurrent[0]!.state).toBe("human");

    const combinedLegacy = buildLegacyPipelinesFromRows(
      [
        {
          caseId: "rev-f12",
          repo: "matrix7095/owlgate",
          branch: "feat/f12",
          worktreePath: "/repo/wt-f12",
          status: "pass",
          round: 1,
          agent: "codex",
          modelLabel: "codex/gpt-6.2-astra",
          totalTokens: null,
          startedAt: "2026-12-08T00:55:00.000Z",
          updatedAt: "2026-12-08T01:00:00.000Z",
          running: false,
          sessionId: null,
          terminalHandle: null,
        },
      ],
      [
        {
          caseId: "plan-f12",
          repo: "matrix7095/owlgate",
          worktreePath: "/repo/wt-f12",
          status: "revise",
          round: 1,
          kind: "plan",
          title: "plan.md",
          conclusion: "REVISE",
          agent: "claude",
          modelLabel: "claude/claude-opus-5-5",
          totalTokens: null,
          startedAt: "2026-12-08T01:55:00.000Z",
          updatedAt: "2026-12-08T02:00:00.000Z",
          running: false,
          sessionId: null,
          terminalHandle: null,
        },
        {
          caseId: "dec-f12",
          repo: "matrix7095/owlgate",
          worktreePath: "/repo/wt-f12",
          status: "human",
          round: 1,
          kind: "decide",
          title: "decision",
          conclusion: "ESCALATE_HUMAN",
          agent: "claude",
          modelLabel: "claude/claude-opus-5-5",
          totalTokens: null,
          startedAt: "2026-12-08T02:55:00.000Z",
          updatedAt: "2026-12-08T03:00:00.000Z",
          running: false,
          sessionId: null,
          terminalHandle: null,
        },
      ],
    );
    expect(combinedLegacy[0]!.state).toBe("human");
  });
});
