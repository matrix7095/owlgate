import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SqliteLedger } from "../../src/adapters/sqlite/ledger.js";
import { SHA_A, SHA_C } from "./_helpers.js";

describe("INV-08: ledger migrations never lose any events rows", () => {
  it("preserves every event row across re-open and migration checks", () => {
    const dir = mkdtempSync(join(tmpdir(), "owlgate-inv08-"));
    const dbPath = join(dir, "ledger.v1.sqlite");
    try {
      const first = new SqliteLedger(dbPath);
      first.appendEvent({
        run_id: "run-keep-1",
        at: "2026-12-06T00:00:00Z",
        phase: "running",
        kind: "run_created",
        decision: "",
        reason: "init",
        evidence_ref: "",
        result: "ok",
        rollback_plan: "",
        payload: {
          repo: "matrix7095/owlgate",
          branch: "main",
          base_sha: SHA_C,
          head_sha: SHA_A,
          gate: "release-qa",
          round: 1,
          author_session_id: "a1",
        },
      });
      const before = first.listEvents();
      first.close();

      const reopened = new SqliteLedger(dbPath);
      const after = reopened.listEvents();
      reopened.close();
      expect(after).toEqual(before);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
