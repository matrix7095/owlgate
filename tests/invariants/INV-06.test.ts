import { describe, expect, it } from "vitest";
import { SqliteLedger } from "../../src/adapters/sqlite/ledger.js";
import { evaluateSettlement } from "../../src/kernel/settle.js";
import { makeApprovedVerdict, makeQuad, makeRun, SHA_A, SHA_C } from "./_helpers.js";

describe("INV-06: concurrent settlement of the same run succeeds at most once", () => {
  it("grants settle lease to only one winner and blocks re-settlement", () => {
    const ledger = new SqliteLedger(":memory:");
    try {
      ledger.appendEvent({
        run_id: "run-001",
        at: "2026-12-06T00:00:00Z",
        phase: "running",
        kind: "run_created",
        decision: "",
        reason: "submit",
        evidence_ref: "",
        result: "created",
        rollback_plan: "",
        payload: {
          repo: "matrix7095/owlgate",
          branch: "feat/x",
          base_sha: SHA_C,
          head_sha: SHA_A,
          gate: "release-qa",
          round: 1,
          author_session_id: "author-1",
        },
      });

      const w1 = ledger.acquireSettleLease("run-001", "tok-1", "2026-12-06T00:00:01Z");
      const w2 = ledger.acquireSettleLease("run-001", "tok-2", "2026-12-06T00:00:01Z");
      expect(w1).toBe(true);
      expect(w2).toBe(false);

      const settledRun = makeRun({ settled_at: "2026-12-06T00:00:02Z" });
      const verdict = makeApprovedVerdict();
      const second = evaluateSettlement({
        run: settledRun,
        expectedNonce: verdict.nonce,
        lockedQuad: makeQuad(),
        currentQuad: makeQuad(),
        settleToken: "lease-token-1",
        verdict,
        reviewerSessionId: "reviewer-2",
        maxWaiveFollowUps: 3,
        minSafetyProofLevel: 2,
        empiricalChecks: new Map(),
        owlgateActiveEnv: false,
      });
      expect(second.ok).toBe(false);
      expect(second.code).toBe("ALREADY_SETTLED");
    } finally {
      ledger.close();
    }
  });
});
