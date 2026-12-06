import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { evaluateSettlement } from "../../src/kernel/settle.js";
import { makeApprovedVerdict, makeQuad, makeRun } from "./_helpers.js";

describe("INV-14: runs where reviewer session matches author session never settle an attestation", () => {
  it("rejects self-review for any session id", () => {
    fc.assert(
      fc.property(fc.string({ minLength: 1, maxLength: 32 }), (sessionId) => {
        const verdict = makeApprovedVerdict();
        const res = evaluateSettlement({
          run: makeRun({ author_session_id: sessionId }),
          expectedNonce: verdict.nonce,
          lockedQuad: makeQuad(),
          currentQuad: makeQuad(),
          settleToken: "lease-token-1",
          verdict,
          reviewerSessionId: sessionId,
          maxWaiveFollowUps: 3,
          minSafetyProofLevel: 2,
          empiricalChecks: new Map(),
          owlgateActiveEnv: false,
        });
        expect(res.ok).toBe(false);
        expect(res.code).toBe("SELF_REVIEW_FORBIDDEN");
        expect(res.canIssueAttestation).toBe(false);
      }),
    );
  });
});
