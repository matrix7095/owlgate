import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { evaluateSettlement } from "../../src/kernel/settle.js";
import { makeApprovedVerdict, makeQuad, makeRun } from "./_helpers.js";

describe("INV-05: old verdict cannot settle after worktree quad changes", () => {
  it("rejects settlement when any component of the worktree quad drifts", () => {
    const locked = makeQuad();
    const verdict = makeApprovedVerdict();

    fc.assert(
      fc.property(
        fc.constantFrom("head_sha" as const, "tree_sha" as const, "status_hash" as const, "stash_hash" as const),
        (field) => {
          const drifted = { ...locked, [field]: "drifted-value" };
          const res = evaluateSettlement({
            run: makeRun(),
            expectedNonce: verdict.nonce,
            lockedQuad: locked,
            currentQuad: drifted,
            settleToken: "lease-token-1",
            verdict,
            reviewerSessionId: "reviewer-sess-2",
            maxWaiveFollowUps: 3,
            minSafetyProofLevel: 2,
            empiricalChecks: new Map(),
            owlgateActiveEnv: false,
          });
          expect(res.ok).toBe(false);
          expect(res.code).toBe("QUAD_CHANGED");
          expect(res.canIssueAttestation).toBe(false);
        },
      ),
    );
  });
});
