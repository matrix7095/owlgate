import { describe, expect, it } from "vitest";
import { buildWorktreePipelines } from "../helpers/pipelines.js";
import { resolveBlockerCounts } from "../../src/kernel/pipeline/blockers.js";
import { type PipelineCaseInput } from "../../src/kernel/pipeline/types.js";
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
            result: null,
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

  it("keeps round history separate from gate outcomes across capped BLOCK, soft-landed REVISE, arbitration rulings, and retries", () => {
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
    expect(retryPipe.steps.filter((s) => s.caseId === "rev-pass-new").map((s) => [s.verdict, s.conclusion])).toEqual([["pass", "PASS"], ["error", "ERROR"]]);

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
  });

  it("separates blockers from advisories, treats soft-landed approved plan open items as advisories, and falls back for legacy remote totals", () => {
    const approvedPlanWithAdvisories = mkCase({
      caseId: "plan-adv",
      role: "oracle",
      kind: "plan",
      status: "approve",
      round: 2,
      worktreePath: "/repo/wt-adv",
      updatedAt: "2026-12-08T02:00:00.000Z",
    });
    const passedReview = mkCase({
      caseId: "rev-clean",
      role: "reviewer",
      kind: "review",
      status: "pass",
      round: 1,
      worktreePath: "/repo/wt-adv",
      updatedAt: "2026-12-08T02:10:00.000Z",
    });
    const pipelines = buildWorktreePipelines([
      {
        caseRecord: approvedPlanWithAdvisories,
        rounds: [
          mkRound({
            caseId: "plan-adv",
            round: 2,
            agent: "claude",
            model: "opus",
            startedAt: "2026-12-08T01:58:00.000Z",
            endedAt: "2026-12-08T02:00:00.000Z",
            result: JSON.stringify({ result: "REVISE", effective_result: "APPROVE", soft_landed: true }),
          }),
        ],
        findings: [
          mkFinding({ caseId: "plan-adv", findingId: "P1", severity: "blocker", claim: "soft-landed watchpoint", status: "open" }),
          mkFinding({ caseId: "plan-adv", findingId: "P2", severity: "major", claim: "major note", status: "open" }),
          mkFinding({ caseId: "plan-adv", findingId: "P3", severity: "minor", claim: "minor note", status: "open" }),
        ],
      },
      {
        caseRecord: passedReview,
        rounds: [
          mkRound({
            caseId: "rev-clean",
            round: 1,
            startedAt: "2026-12-08T02:08:00.000Z",
            endedAt: "2026-12-08T02:10:00.000Z",
            result: JSON.stringify({ verdict: "PASS", summary: "ok" }),
          }),
        ],
        findings: [],
      },
    ]);
    expect(pipelines).toHaveLength(1);
    const p = pipelines[0]!;
    expect(p.totals.findings).toBe(3);
    expect(p.totals.open).toBe(3);
    expect(p.totals.blockers).toBe(0);
    expect(p.totals.blockersOpen).toBe(0);
    expect(p.totals.blockersResolved).toBe(0);
    expect(p.totals.advisories).toBe(3);

    const legacyTotals = { durationMs: p.totals.durationMs, tokens: p.totals.tokens, findings: 3, resolved: 0, open: 3 };
    expect(resolveBlockerCounts(legacyTotals, p.findings, p.steps)).toEqual({
      blockers: 0,
      resolved: 0,
      open: 0,
      advisories: 3,
    });
    expect(resolveBlockerCounts({ durationMs: null, tokens: null, findings: 2, resolved: 1, open: 1 })).toEqual({
      blockers: 2,
      resolved: 1,
      open: 1,
      advisories: 0,
    });
  });

  it("extracts evidence/repro (including prior_id re-reporting) and derives pairwise-disjoint raised/resolved/remaining checklists across all branches", () => {
    const assertDisjoint = (step: { readonly raised: readonly string[]; readonly resolved: readonly string[]; readonly remaining?: readonly string[] }) => {
      const raised = new Set(step.raised), resolved = new Set(step.resolved), remaining = new Set(step.remaining ?? []);
      for (const id of raised) {
        expect(resolved.has(id)).toBe(false);
        expect(remaining.has(id)).toBe(false);
      }
      for (const id of resolved) expect(remaining.has(id)).toBe(false);
    };

    const cases: readonly {
      readonly name: string;
      readonly input: PipelineCaseInput;
      readonly expectedByRound: Readonly<Record<number, { readonly raised: readonly string[]; readonly resolved: readonly string[]; readonly remaining?: readonly string[] }>>;
      readonly expectedNotes?: Readonly<Record<string, { readonly evidence: string | null; readonly repro: string | null }>>;
    }[] = [
      {
        name: "explicit resolved_prior_ids + prior_id alias re-report + contradictory active-and-resolved guard",
        input: {
          caseRecord: mkCase({ caseId: "rev-r2", role: "reviewer", kind: "review", status: "block", round: 2 }),
          rounds: [
            mkRound({
              caseId: "rev-r2", round: 1, startedAt: "2026-12-08T01:00:00Z", endedAt: "2026-12-08T01:02:00Z",
              result: JSON.stringify({
                verdict: "BLOCK", summary: "3 blockers", resolved_prior_ids: [],
                findings: [
                  { id: "F1", severity: "blocker", file: "a.ts", line: 1, claim: "c1", evidence: "ev-1", repro: "pnpm test a", prior_id: null },
                  { id: "F2", severity: "blocker", file: "b.ts", line: 2, claim: "c2", evidence: "ev-2-r1", repro: null, prior_id: null },
                  { id: "F3", severity: "blocker", file: "c.ts", line: 3, claim: "c3", evidence: "ev-3", repro: null, prior_id: null },
                ],
              }),
            }),
            mkRound({
              caseId: "rev-r2", round: 2, startedAt: "2026-12-08T01:05:00Z", endedAt: "2026-12-08T01:07:00Z",
              result: JSON.stringify({
                verdict: "BLOCK", summary: "F1 fixed, F2 & F3 still open, F4 new",
                resolved_prior_ids: ["F1", "F3"],
                findings: [
                  { id: "F20", severity: "blocker", file: "b.ts", line: 2, claim: "c2 rekeyed", evidence: "ev-2-r2-via-prior", repro: "pnpm test b", prior_id: "F2" },
                  { id: "F3", severity: "blocker", file: "c.ts", line: 3, claim: "c3 still broken", evidence: "ev-3-r2", repro: null, prior_id: "F3" },
                  { id: "F4", severity: "blocker", file: "d.ts", line: 4, claim: "c4 new", evidence: "ev-4", repro: null, prior_id: null },
                ],
              }),
            }),
          ],
          findings: [
            mkFinding({ caseId: "rev-r2", findingId: "F1", severity: "blocker", claim: "c1", status: "resolved", firstRound: 1, lastRound: 2 }),
            mkFinding({ caseId: "rev-r2", findingId: "F2", severity: "blocker", claim: "c2", status: "open", firstRound: 1, lastRound: 1 }),
            mkFinding({ caseId: "rev-r2", findingId: "F3", severity: "blocker", claim: "c3", status: "open", firstRound: 1, lastRound: 2 }),
            mkFinding({ caseId: "rev-r2", findingId: "F4", severity: "blocker", claim: "c4 new", status: "open", firstRound: 2, lastRound: 2 }),
          ],
        },
        expectedByRound: {
          1: { raised: ["F1", "F2", "F3"], resolved: [] },
          2: { raised: ["F4"], resolved: ["F1"], remaining: ["F2", "F3"] },
        },
        expectedNotes: {
          F1: { evidence: "ev-1", repro: "pnpm test a" },
          F2: { evidence: "ev-2-r2-via-prior", repro: "pnpm test b" },
          F3: { evidence: "ev-3-r2", repro: null },
          F4: { evidence: "ev-4", repro: null },
        },
      },
      {
        name: "clean-approve plan union when resolved_prior_ids is empty + skipped round suppression",
        input: {
          caseRecord: mkCase({ caseId: "plan-clean", role: "oracle", kind: "plan", status: "skipped", round: 3 }),
          rounds: [
            mkRound({ caseId: "plan-clean", round: 1, startedAt: "2026-12-08T01:00:00Z", endedAt: "2026-12-08T01:01:00Z", result: JSON.stringify({ result: "REVISE", findings: [] }) }),
            mkRound({ caseId: "plan-clean", round: 2, startedAt: "2026-12-08T01:02:00Z", endedAt: "2026-12-08T01:03:00Z", result: JSON.stringify({ result: "APPROVE", findings: [], resolved_prior_ids: [] }) }),
            mkRound({ caseId: "plan-clean", round: 3, startedAt: "2026-12-08T01:04:00Z", endedAt: "2026-12-08T01:04:00Z", result: JSON.stringify({ skipped: true, reason: "manual" }) }),
          ],
          findings: [
            mkFinding({ caseId: "plan-clean", findingId: "P1", severity: "blocker", claim: "missing caller", status: "resolved", firstRound: 1, lastRound: 2 }),
          ],
        },
        expectedByRound: {
          1: { raised: ["P1"], resolved: [] },
          2: { raised: [], resolved: ["P1"] },
          3: { raised: [], resolved: [] },
        },
      },
      {
        name: "legacy null-result fallback populates remaining on block/running and excludes pass",
        input: {
          caseRecord: mkCase({ caseId: "rev-leg", role: "reviewer", kind: "review", status: "pass", round: 3 }),
          rounds: [
            mkRound({ caseId: "rev-leg", round: 1, startedAt: "2026-12-08T01:00:00Z", endedAt: "2026-12-08T01:01:00Z", result: null }),
            mkRound({ caseId: "rev-leg", round: 2, startedAt: "2026-12-08T01:02:00Z", endedAt: "2026-12-08T01:03:00Z", result: null }),
            mkRound({ caseId: "rev-leg", round: 3, startedAt: "2026-12-08T01:04:00Z", endedAt: "2026-12-08T01:05:00Z", result: null }),
          ],
          findings: [
            mkFinding({ caseId: "rev-leg", findingId: "B1", severity: "blocker", claim: "b1", status: "resolved", firstRound: 1, lastRound: 2 }),
            mkFinding({ caseId: "rev-leg", findingId: "B2", severity: "blocker", claim: "b2", status: "resolved", firstRound: 1, lastRound: 3 }),
            mkFinding({ caseId: "rev-leg", findingId: "M1", severity: "major", claim: "advisory", status: "open", firstRound: 1, lastRound: 1 }),
          ],
        },
        expectedByRound: {
          1: { raised: ["B1", "B2", "M1"], resolved: [] },
          2: { raised: [], resolved: ["B1"], remaining: ["B2"] },
          3: { raised: [], resolved: ["B2"] },
        },
      },
    ];

    for (const tc of cases) {
      const [pipe] = buildWorktreePipelines([tc.input]);
      expect(pipe, tc.name).toBeDefined();
      for (const step of pipe!.steps) {
        assertDisjoint(step);
        const exp = tc.expectedByRound[step.round]!;
        expect({ raised: step.raised, resolved: step.resolved, ...(step.remaining ? { remaining: step.remaining } : {}) }, `${tc.name} round ${step.round}`).toEqual(exp);
      }
      if (tc.expectedNotes) {
        for (const [fid, notes] of Object.entries(tc.expectedNotes)) {
          const fv = pipe!.findings.find((f) => f.id === fid);
          expect({ evidence: fv?.evidence ?? null, repro: fv?.repro ?? null }, `${tc.name} finding ${fid}`).toEqual(notes);
        }
      }
    }
  });
});
