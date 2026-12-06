import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { evaluateSettlement } from "../../src/kernel/settle.js";
import { makeApprovedVerdict, makeQuad, makeRun } from "./_helpers.js";

describe("INV-04: unresolved P0 or high risk_flags forces WAIVE_AND_MERGE to ESCALATE_HUMAN", () => {
  it("escalates WAIVE_AND_MERGE with any unresolved P0 finding", () => {
    const verdict = makeApprovedVerdict({
      gate: "arbitration",
      decision: "WAIVE_AND_MERGE",
      findings: [
        {
          id: "F1",
          severity: "P0",
          category: "correctness",
          title: "Crash on startup",
          proof_type: "file_line_trace",
          trace: ["src/main.ts:10 throws uncaught error"],
        },
      ],
      follow_ups: [],
    });

    const res = evaluateSettlement({
      run: makeRun({ gate: "arbitration" }),
      expectedNonce: verdict.nonce,
      lockedQuad: makeQuad(),
      currentQuad: makeQuad(),
      settleToken: "lease-token-1",
      verdict,
      reviewerSessionId: "arbitrator-sess-2",
      maxWaiveFollowUps: 3,
      minSafetyProofLevel: 1,
      empiricalChecks: new Map(),
      owlgateActiveEnv: false,
    });

    expect(res.ok).toBe(true);
    expect(res.effectiveDecision).toBe("ESCALATE_HUMAN");
    expect(res.canIssueAttestation).toBe(false);
  });

  it("escalates WAIVE_AND_MERGE whenever any high risk flag is present", () => {
    fc.assert(
      fc.property(
        fc.constantFrom("security" as const, "data_loss" as const, "irreversible" as const),
        (flag) => {
          const verdict = makeApprovedVerdict({
            gate: "arbitration",
            decision: "WAIVE_AND_MERGE",
            findings: [],
            risk_flags: [flag],
            follow_ups: [],
          });
          const res = evaluateSettlement({
            run: makeRun({ gate: "arbitration" }),
            expectedNonce: verdict.nonce,
            lockedQuad: makeQuad(),
            currentQuad: makeQuad(),
            settleToken: "lease-token-1",
            verdict,
            reviewerSessionId: "arbitrator-sess-2",
            maxWaiveFollowUps: 3,
            minSafetyProofLevel: 1,
            empiricalChecks: new Map(),
            owlgateActiveEnv: false,
          });
          expect(res.effectiveDecision).toBe("ESCALATE_HUMAN");
          expect(res.canIssueAttestation).toBe(false);
        },
      ),
    );
  });
});
