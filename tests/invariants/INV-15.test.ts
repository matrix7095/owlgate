import { describe, expect, it } from "vitest";
import { evaluateSettlement, type EmpiricalReproCheck } from "../../src/kernel/settle.js";
import { makeApprovedVerdict, makeQuad, makeRun } from "./_helpers.js";

describe("INV-15: every blocking repro finding reproduced on head and not on base (unless diff adds call)", () => {
  const baseRejected = makeApprovedVerdict({
    decision: "REJECTED",
    findings: [
      {
        id: "F1",
        severity: "P1",
        category: "bug",
        title: "Regression in parser",
        proof_type: "failing_test",
        repro: {
          cmd: "npm test",
          expect: { exit: "nonzero" },
        },
      },
    ],
  });

  it("downgrades pre-existing base failure to follow-up and reclassifies as APPROVED", () => {
    const checks = new Map<string, EmpiricalReproCheck>([
      [
        "F1",
        {
          findingId: "F1",
          headRun1: "reproduced",
          headRun2: "reproduced",
          baseRun: "reproduced",
          diffAddsCallToFaultyCode: false,
        },
      ],
    ]);
    const res = evaluateSettlement({
      run: makeRun(),
      expectedNonce: baseRejected.nonce,
      lockedQuad: makeQuad(),
      currentQuad: makeQuad(),
      settleToken: "lease-token-1",
      verdict: baseRejected,
      reviewerSessionId: "reviewer-15",
      maxWaiveFollowUps: 3,
      minSafetyProofLevel: 1,
      empiricalChecks: checks,
      owlgateActiveEnv: false,
    });
    expect(res.effectiveDecision).toBe("APPROVED");
    expect(res.blockingFindingIds).toEqual([]);
    expect(res.downgradedFollowUpIds).toEqual(["F1"]);
  });

  it("blocks when reproduced on head and not on base", () => {
    const checks = new Map<string, EmpiricalReproCheck>([
      [
        "F1",
        {
          findingId: "F1",
          headRun1: "reproduced",
          headRun2: "reproduced",
          baseRun: "not_reproduced",
          diffAddsCallToFaultyCode: false,
        },
      ],
    ]);
    const res = evaluateSettlement({
      run: makeRun(),
      expectedNonce: baseRejected.nonce,
      lockedQuad: makeQuad(),
      currentQuad: makeQuad(),
      settleToken: "lease-token-1",
      verdict: baseRejected,
      reviewerSessionId: "reviewer-15",
      maxWaiveFollowUps: 3,
      minSafetyProofLevel: 1,
      empiricalChecks: checks,
      owlgateActiveEnv: false,
    });
    expect(res.effectiveDecision).toBe("REJECTED");
    expect(res.blockingFindingIds).toEqual(["F1"]);
  });

  it("still blocks base failure when diff newly calls faulty code", () => {
    const checks = new Map<string, EmpiricalReproCheck>([
      [
        "F1",
        {
          findingId: "F1",
          headRun1: "reproduced",
          headRun2: "reproduced",
          baseRun: "reproduced",
          diffAddsCallToFaultyCode: true,
        },
      ],
    ]);
    const res = evaluateSettlement({
      run: makeRun(),
      expectedNonce: baseRejected.nonce,
      lockedQuad: makeQuad(),
      currentQuad: makeQuad(),
      settleToken: "lease-token-1",
      verdict: baseRejected,
      reviewerSessionId: "reviewer-15",
      maxWaiveFollowUps: 3,
      minSafetyProofLevel: 1,
      empiricalChecks: checks,
      owlgateActiveEnv: false,
    });
    expect(res.effectiveDecision).toBe("REJECTED");
    expect(res.blockingFindingIds).toEqual(["F1"]);
  });

  const settleWith = (verdict: unknown, checks: Map<string, EmpiricalReproCheck>) =>
    evaluateSettlement({
      run: makeRun(),
      expectedNonce: baseRejected.nonce,
      lockedQuad: makeQuad(),
      currentQuad: makeQuad(),
      settleToken: "lease-token-1",
      verdict,
      reviewerSessionId: "reviewer-15",
      maxWaiveFollowUps: 3,
      minSafetyProofLevel: 1,
      empiricalChecks: checks,
      owlgateActiveEnv: false,
    });

  it("escalates instead of approving when a P0/P1 repro times out (a hang may be the bug)", () => {
    const res = settleWith(
      baseRejected,
      new Map([
        ["F1", { findingId: "F1", headRun1: "error_or_timeout", headRun2: "error_or_timeout", baseRun: "not_reproduced", diffAddsCallToFaultyCode: false }],
      ]),
    );
    expect(res.effectiveDecision).toBe("ESCALATE_HUMAN");
    expect(res.canIssueAttestation).toBe(false);
    expect(res.inconclusiveIds).toEqual(["F1"]);
  });

  it("escalates instead of approving when the repro never ran or head runs disagree", () => {
    expect(settleWith(baseRejected, new Map()).canIssueAttestation).toBe(false);
    const flaky = settleWith(
      baseRejected,
      new Map([
        ["F1", { findingId: "F1", headRun1: "reproduced", headRun2: "not_reproduced", baseRun: "not_reproduced", diffAddsCallToFaultyCode: false }],
      ]),
    );
    expect(flaky.effectiveDecision).toBe("ESCALATE_HUMAN");
  });

  it("escalates instead of approving when a P0/P1 finding lacks its evidence", () => {
    const noTrace = makeApprovedVerdict({
      decision: "REJECTED",
      findings: [{ id: "F2", severity: "P0", category: "bug", title: "race", proof_type: "file_line_trace" }],
    });
    const res = settleWith(noTrace, new Map());
    expect(res.effectiveDecision).toBe("ESCALATE_HUMAN");
    expect(res.canIssueAttestation).toBe(false);
  });

  it("f10: one verified blocker does not hide an inconclusive one from the human queue", () => {
    const two = makeApprovedVerdict({
      decision: "REJECTED",
      findings: [
        { id: "F1", severity: "P1", category: "bug", title: "a", proof_type: "failing_test", repro: { cmd: "a", expect: { exit: "nonzero" } } },
        { id: "F2", severity: "P1", category: "bug", title: "b", proof_type: "failing_test", repro: { cmd: "b", expect: { exit: "nonzero" } } },
      ],
    });
    const res = settleWith(
      two,
      new Map([
        ["F1", { findingId: "F1", headRun1: "reproduced", headRun2: "reproduced", baseRun: "not_reproduced", diffAddsCallToFaultyCode: false }],
        ["F2", { findingId: "F2", headRun1: "error_or_timeout", headRun2: "error_or_timeout", baseRun: "not_reproduced", diffAddsCallToFaultyCode: false }],
      ]),
    );
    expect(res.effectiveDecision).toBe("ESCALATE_HUMAN");
    expect(res.canIssueAttestation).toBe(false);
    expect(res.blockingFindingIds).toEqual(["F1"]);
    expect(res.inconclusiveIds).toEqual(["F2"]);
  });
});
