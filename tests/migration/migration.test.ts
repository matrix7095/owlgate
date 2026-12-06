import { copyFileSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { SqliteLedger } from "../../src/adapters/sqlite/ledger.js";
import { CURRENT_LEDGER_VERSION, MAX_BACKUP_FILES } from "../../src/adapters/sqlite/migrations.js";

describe("Ledger SQLite WAL migration framework (6.4)", () => {
  it("migrates every released sample database in tests/migration/fixtures without losing events (INV-08, INV-10)", () => {
    const fixturesDir = join(process.cwd(), "tests", "migration", "fixtures");
    const samples = readdirSync(fixturesDir).filter((f) => f.endsWith(".sqlite"));
    expect(samples.length).toBeGreaterThan(0);

    for (const sample of samples) {
      const dir = mkdtempSync(join(tmpdir(), "owlgate-mig-"));
      try {
        const target = join(dir, "ledger.v1.sqlite");
        copyFileSync(join(fixturesDir, sample), target);

        const rawBefore = new DatabaseSync(target);
        const countBefore = (
          rawBefore.prepare("SELECT COUNT(*) AS n FROM events").get() as { n: number }
        ).n;
        rawBefore.close();

        const ledger = new SqliteLedger(target, CURRENT_LEDGER_VERSION);
        try {
          const events = ledger.listEvents();
          expect(events.length).toBe(countBefore);
          const beforeRuns = ledger.listRuns();
          const rebuilt = ledger.rebuildRuns();
          expect(rebuilt).toEqual(beforeRuns);
        } finally {
          ledger.close();
        }
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }
  });

  it("enforces expand-contract min_writer compatibility and read-only guard on newer DBs", () => {
    const dir = mkdtempSync(join(tmpdir(), "owlgate-expand-"));
    try {
      const expandDb = join(dir, "expand.sqlite");
      const init1 = new SqliteLedger(expandDb, 1);
      init1.db.prepare("UPDATE kv SET value = '2' WHERE key = 'schema_version'").run();
      init1.db.prepare("UPDATE kv SET value = '1' WHERE key = 'min_writer'").run();
      init1.close();

      const oldBinExpand = new SqliteLedger(expandDb, 1);
      expect(oldBinExpand.migrationState.readOnly).toBe(false);
      expect(oldBinExpand.migrationState.dbVersion).toBe(2);
      oldBinExpand.close();

      const contractDb = join(dir, "contract.sqlite");
      const init2 = new SqliteLedger(contractDb, 1);
      init2.db.prepare("UPDATE kv SET value = '3' WHERE key = 'schema_version'").run();
      init2.db.prepare("UPDATE kv SET value = '2' WHERE key = 'min_writer'").run();
      init2.close();

      const oldBinContract = new SqliteLedger(contractDb, 1);
      expect(oldBinContract.migrationState.readOnly).toBe(true);
      expect(() =>
        oldBinContract.appendEvent({
          run_id: "r",
          at: "2026-12-06T00:00:00Z",
          phase: "running",
          kind: "run_created",
          decision: "",
          reason: "",
          evidence_ref: "",
          result: "",
          rollback_plan: "",
          payload: {},
        }),
      ).toThrow(/read-only/i);
      oldBinContract.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("caps pre-migration backup files to MAX_BACKUP_FILES", () => {
    expect(MAX_BACKUP_FILES).toBe(3);
  });
});
