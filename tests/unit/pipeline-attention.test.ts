import { describe, expect, it } from "vitest";
import { buildWorktreePipelines } from "../helpers/pipelines.js";
import { classifyPipelineAttention, resolvePipelineAttentionVerdict } from "../../src/kernel/pipeline/attention.js";
import { type PipelineCaseInput, type PipelineStepView, type WorktreePipelineView } from "../../src/kernel/pipeline/types.js";
import type { CaseRecord, RoundRecord } from "../../src/ports/store.js";

function mkCase(overrides: Partial<CaseRecord> & Pick<CaseRecord, "caseId" | "role" | "kind" | "status">): CaseRecord {
  const now = overrides.updatedAt ?? "2026-12-14T06:55:00.000Z";
  return {
    repo: "matrix7095/matrix-script",
    branch: "matrix7095/optimize-wealth-daily-report",
    worktreePath: "/repo/pollock-2",
    round: 1,
    baseSha: "5c19b2a8d65bf147c5a3c973bcc5dd09ff3ea3fe",
    lastReviewedSha: null,
    planPath: null,
    planHash: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function mkRound(overrides: Partial<RoundRecord> & Pick<RoundRecord, "caseId" | "round">): RoundRecord {
  return {
    headSha: "952a407ac407e2bde7b2849a81c5a1313980a55a",
    trigger: "manual",
    ruleIndex: 2,
    reason: "Matched default rule #2",
    agent: "antigravity",
    model: "gemini-4-carbon",
    effort: "high",
    family: "gemini",
    orcaRunId: null,
    orcaTaskId: null,
    orcaDispatchId: null,
    terminalHandle: null,
    sessionId: null,
    result: null,
    startedAt: "2026-12-14T06:55:03.336Z",
    endedAt: "2026-12-14T07:08:46.375Z",
    cliVersion: null,
    promptHash: null,
    ...overrides,
  };
}

function mkStep(overrides: Partial<PipelineStepView> & Pick<PipelineStepView, "key" | "caseId" | "verdict">): PipelineStepView {
  return {
    role: "reviewer",
    kind: "review",
    label: "Review R1",
    round: 1,
    agent: "antigravity",
    model: "gemini-4-carbon",
    effort: "high",
    family: "gemini",
    startedAt: "2026-12-14T06:55:03.336Z",
    endedAt: "2026-12-14T07:08:46.375Z",
    durationMs: 60_000,
    tokens: null,
    conclusion: overrides.verdict.toUpperCase(),
    summary: null,
    trigger: { kind: "manual", ruleIndex: 2, reason: "rule #2", headSha: "952a407ac407e2bde7b2849a81c5a1313980a55a" },
    raised: [],
    resolved: [],
    sessionId: null,
    terminalHandle: null,
    sessionAlive: false,
    ...overrides,
  };
}

describe("pipeline attention classification and superseded duplicate error handling", () => {
  it("keeps state as pass when an aborted duplicate reviewer error targets the exact same passed (baseSha, headSha)", () => {
    const inputs: PipelineCaseInput[] = [
      {
        caseRecord: mkCase({
          caseId: "rev-pass",
          role: "reviewer",
          kind: "review",
          status: "pass",
          round: 2,
          lastReviewedSha: "952a407ac407e2bde7b2849a81c5a1313980a55a",
          createdAt: "2026-12-14T06:19:51.863Z",
          updatedAt: "2026-12-14T06:54:29.447Z",
        }),
        rounds: [
          mkRound({
            caseId: "rev-pass",
            round: 2,
            headSha: "952a407ac407e2bde7b2849a81c5a1313980a55a",
            startedAt: "2026-12-14T06:51:22.317Z",
            endedAt: "2026-12-14T06:54:29.447Z",
            result: JSON.stringify({ verdict: "PASS", summary: "All blockers resolved" }),
          }),
        ],
        findings: [],
      },
      {
        caseRecord: mkCase({
          caseId: "rev-dup-err",
          role: "reviewer",
          kind: "review",
          status: "error",
          round: 1,
          lastReviewedSha: null,
          createdAt: "2026-12-14T06:55:03.336Z",
          updatedAt: "2026-12-14T06:55:13.787Z",
        }),
        rounds: [
          mkRound({
            caseId: "rev-dup-err",
            round: 1,
            headSha: "952a407ac407e2bde7b2849a81c5a1313980a55a",
            reason: "Matched default rule #2 [coordinator interrupted]",
            startedAt: "2026-12-14T06:55:03.336Z",
            endedAt: "2026-12-14T07:08:46.375Z",
          }),
        ],
        findings: [],
      },
    ];

    const [pipe] = buildWorktreePipelines(inputs);
    expect(pipe).toBeDefined();
    expect(pipe!.state).toBe("pass");
    expect(classifyPipelineAttention(pipe!)).toBeNull();
    expect(pipe!.steps.map((s) => s.caseId)).toEqual(["rev-dup-err", "rev-pass"]);
  });

  it("keeps error attention when the error is on a newer commit, a different baseSha, or has zero rounds", () => {
    const passed: PipelineCaseInput = {
      caseRecord: mkCase({
        caseId: "rev-pass",
        role: "reviewer",
        kind: "review",
        status: "pass",
        round: 2,
        baseSha: "base-a",
        lastReviewedSha: "sha-1",
        updatedAt: "2026-12-14T06:54:00.000Z",
      }),
      rounds: [
        mkRound({
          caseId: "rev-pass",
          round: 2,
          headSha: "sha-1",
          startedAt: "2026-12-14T06:51:00.000Z",
          endedAt: "2026-12-14T06:54:00.000Z",
          result: JSON.stringify({ verdict: "PASS" }),
        }),
      ],
      findings: [],
    };

    const newCommitErr = buildWorktreePipelines([
      passed,
      {
        caseRecord: mkCase({ caseId: "rev-err-new", role: "reviewer", kind: "review", status: "error", baseSha: "base-a", updatedAt: "2026-12-14T06:55:00.000Z" }),
        rounds: [mkRound({ caseId: "rev-err-new", round: 1, headSha: "sha-2", startedAt: "2026-12-14T06:55:00.000Z", endedAt: "2026-12-14T06:56:00.000Z" })],
        findings: [],
      },
    ])[0]!;
    expect(newCommitErr.state).toBe("human");
    expect(classifyPipelineAttention(newCommitErr)).toBe("error");
    expect(resolvePipelineAttentionVerdict(newCommitErr)).toBe("error");

    const diffBaseErr = buildWorktreePipelines([
      passed,
      {
        caseRecord: mkCase({ caseId: "rev-err-base", role: "reviewer", kind: "review", status: "error", baseSha: "base-b", updatedAt: "2026-12-14T06:55:00.000Z" }),
        rounds: [mkRound({ caseId: "rev-err-base", round: 1, headSha: "sha-1", startedAt: "2026-12-14T06:55:00.000Z", endedAt: "2026-12-14T06:56:00.000Z" })],
        findings: [],
      },
    ])[0]!;
    expect(diffBaseErr.state).toBe("human");
    expect(classifyPipelineAttention(diffBaseErr)).toBe("error");

    const nullBaseErr = buildWorktreePipelines([
      passed,
      {
        caseRecord: mkCase({ caseId: "rev-err-null-base", role: "reviewer", kind: "review", status: "error", baseSha: null, updatedAt: "2026-12-14T06:55:00.000Z" }),
        rounds: [mkRound({ caseId: "rev-err-null-base", round: 1, headSha: "sha-1", startedAt: "2026-12-14T06:55:00.000Z", endedAt: "2026-12-14T06:56:00.000Z" })],
        findings: [],
      },
    ])[0]!;
    expect(nullBaseErr.state).toBe("human");
    expect(classifyPipelineAttention(nullBaseErr)).toBe("error");

    const zeroRoundErr = buildWorktreePipelines([
      passed,
      {
        caseRecord: mkCase({ caseId: "rev-err-zero", role: "reviewer", kind: "review", status: "error", baseSha: "base-a", updatedAt: "2026-12-14T06:55:00.000Z" }),
        rounds: [],
        findings: [],
      },
    ])[0]!;
    expect(zeroRoundErr.state).toBe("human");
    expect(classifyPipelineAttention(zeroRoundErr)).toBe("error");
  });

  it("classifies human when an oracle escalated between a pass and a superseded duplicate error (P4)", () => {
    const [pipe] = buildWorktreePipelines([
      {
        caseRecord: mkCase({
          caseId: "rev-pass",
          role: "reviewer",
          kind: "review",
          status: "pass",
          baseSha: "base-a",
          lastReviewedSha: "sha-1",
          updatedAt: "2026-12-14T06:50:00.000Z",
        }),
        rounds: [
          mkRound({
            caseId: "rev-pass",
            round: 1,
            headSha: "sha-1",
            startedAt: "2026-12-14T06:48:00.000Z",
            endedAt: "2026-12-14T06:50:00.000Z",
            result: JSON.stringify({ verdict: "PASS" }),
          }),
        ],
        findings: [],
      },
      {
        caseRecord: mkCase({
          caseId: "dec-human",
          role: "oracle",
          kind: "decide",
          status: "human",
          baseSha: null,
          updatedAt: "2026-12-14T06:52:00.000Z",
        }),
        rounds: [
          mkRound({
            caseId: "dec-human",
            round: 1,
            headSha: "sha-1",
            startedAt: "2026-12-14T06:51:30.000Z",
            endedAt: "2026-12-14T06:52:00.000Z",
            result: JSON.stringify({ result: "ESCALATE_HUMAN", summary: "Needs owner choice" }),
          }),
        ],
        findings: [],
      },
      {
        caseRecord: mkCase({
          caseId: "rev-dup-err",
          role: "reviewer",
          kind: "review",
          status: "error",
          baseSha: "base-a",
          lastReviewedSha: null,
          updatedAt: "2026-12-14T06:55:00.000Z",
        }),
        rounds: [
          mkRound({
            caseId: "rev-dup-err",
            round: 1,
            headSha: "sha-1",
            startedAt: "2026-12-14T06:55:00.000Z",
            endedAt: "2026-12-14T06:56:00.000Z",
          }),
        ],
        findings: [],
      },
    ]);

    expect(pipe!.state).toBe("human");
    expect(resolvePipelineAttentionVerdict(pipe!)).toBe("human");
    expect(classifyPipelineAttention(pipe!)).toBe("human");
  });

  it("distinguishes arbitration-escalated human, tampered, and oracle-error-behind-review states", () => {
    const arbHuman: Pick<WorktreePipelineView, "state" | "steps"> = {
      state: "human",
      steps: [
        mkStep({ key: "arb-1#1", caseId: "arb-1", role: "oracle", kind: "arbitrate", label: "Arbitrate", verdict: "ruled", startedAt: "2026-12-14T07:02:00.000Z", endedAt: "2026-12-14T07:03:00.000Z" }),
        mkStep({ key: "rev-1#2", caseId: "rev-1", role: "reviewer", kind: "review", round: 2, label: "Review R2", verdict: "block", startedAt: "2026-12-14T07:00:00.000Z", endedAt: "2026-12-14T07:01:00.000Z" }),
        mkStep({ key: "rev-1#1", caseId: "rev-1", role: "reviewer", kind: "review", round: 1, label: "Review R1", verdict: "error", startedAt: "2026-12-14T06:58:00.000Z", endedAt: "2026-12-14T06:59:00.000Z" }),
      ],
    };
    expect(resolvePipelineAttentionVerdict(arbHuman)).toBe("human");
    expect(classifyPipelineAttention(arbHuman)).toBe("human");

    const tampered: Pick<WorktreePipelineView, "state" | "steps"> = {
      state: "human",
      steps: [mkStep({ key: "rev-t#1", caseId: "rev-t", verdict: "tampered" })],
    };
    expect(resolvePipelineAttentionVerdict(tampered)).toBe("tampered");
    expect(classifyPipelineAttention(tampered)).toBe("error");

    const oracleErrBehindReview: Pick<WorktreePipelineView, "state" | "steps"> = {
      state: "human",
      steps: [
        mkStep({ key: "rev-ok#1", caseId: "rev-ok", role: "reviewer", kind: "review", verdict: "pass", startedAt: "2026-12-14T07:01:00.000Z", endedAt: "2026-12-14T07:02:00.000Z" }),
        mkStep({ key: "plan-err#1", caseId: "plan-err", role: "oracle", kind: "plan", label: "Plan", verdict: "error", startedAt: "2026-12-14T07:00:00.000Z", endedAt: "2026-12-14T07:05:00.000Z" }),
      ],
    };
    expect(resolvePipelineAttentionVerdict(oracleErrBehindReview)).toBe("error");
    expect(classifyPipelineAttention(oracleErrBehindReview)).toBe("error");

    expect(classifyPipelineAttention({ state: "human", steps: [] })).toBe("human");
    expect(classifyPipelineAttention({ state: "pass", steps: [] })).toBeNull();
  });
});
