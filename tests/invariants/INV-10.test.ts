import { describe, expect, it } from "vitest";
import { SqliteLedger } from "../../src/adapters/sqlite/ledger.js";
import { SHA_A, SHA_C } from "./_helpers.js";

describe("INV-10: runs rebuilt from events match current runs table exactly", () => {
  it("reproduces identical runs projection from append-only events", () => {
    const ledger = new SqliteLedger(":memory:");
    try {
      ledger.appendEvent({
        run_id: "run-10",
        at: "2026-12-06T00:00:00Z",
        phase: "running",
        kind: "run_created",
        decision: "",
        reason: "start",
        evidence_ref: "",
        result: "ok",
        rollback_plan: "",
        payload: {
          repo: "matrix7095/owlgate",
          branch: "feat/a",
          base_sha: SHA_C,
          head_sha: SHA_A,
          gate: "release-qa",
          round: 1,
          author_session_id: "author-10",
        },
      });
      ledger.acquireSettleLease("run-10", "tok-10", "2026-12-06T00:00:01Z");
      ledger.appendEvent({
        run_id: "run-10",
        at: "2026-12-06T00:00:02Z",
        phase: "completed",
        kind: "settled",
        decision: "APPROVED",
        reason: "clean",
        evidence_ref: "verdict.json",
        result: "APPROVED",
        rollback_plan: "",
        payload: {
          reviewer_session_id: "reviewer-10",
          decision: "APPROVED",
        },
      });

      const currentRuns = ledger.listRuns();
      const rebuiltRuns = ledger.rebuildRuns();
      expect(rebuiltRuns).toEqual(currentRuns);
      expect(rebuiltRuns[0]?.decision).toBe("APPROVED");
    } finally {
      ledger.close();
    }
  });
});
