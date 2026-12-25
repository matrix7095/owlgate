import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it, vi } from "vitest";
import { loadPolicy } from "../../src/adapters/fs/policy.js";
import { readRemindDbState } from "../../src/adapters/sqlite/readonly.js";
import { computeSchemaUserVersion, SqliteV1Store } from "../../src/adapters/sqlite/store.js";
import { latestBundle } from "../helpers/bundles.js";

const ROOT = resolve(import.meta.dirname, "../..");
const tempDirs: string[] = [];
afterEach(() => { for (const d of tempDirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
describe("SQLite expression indexes, statement cache, user_version gate & CLI --version fast-path", () => {
  it("uses indexes without temp B-trees, caches bounded statements, gates DDL via SCHEMA_USER_VERSION, and supports readOnly", () => {
    const dir = mkdtempSync(join(tmpdir(), "og-sql-opt-")), dbPath = join(dir, "owlgate.v1.sqlite");
    tempDirs.push(dir);
    const store = new SqliteV1Store(dbPath);
    try {
      const sv = (store.db.prepare("PRAGMA schema_version").get() as { schema_version?: number }).schema_version ?? 0;
      expect((store.db.prepare("PRAGMA user_version").get() as { user_version?: number }).user_version).toBe(computeSchemaUserVersion(sv));
      const eqp = (sql: string) => store.db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all().map((r) => String((r as { detail?: unknown }).detail ?? "")).join(" | ");
      expect(eqp("SELECT * FROM cases WHERE role = 'reviewer' AND kind = 'review' AND julianday(updated_at) >= julianday(?) ORDER BY julianday(updated_at) DESC, rowid DESC")).toContain("USING INDEX idx_cases_role_kind_jd");
      expect(eqp("SELECT * FROM cases WHERE role = 'reviewer' AND kind = 'review' AND julianday(updated_at) >= julianday(?) ORDER BY julianday(updated_at) DESC, rowid DESC")).not.toContain("USE TEMP B-TREE");
      expect(eqp("SELECT updated_at FROM cases WHERE worktree_path = ? AND status = 'running' ORDER BY updated_at DESC LIMIT 1")).toContain("USING INDEX idx_cases_wt_updated");
      expect(eqp("SELECT c.case_id FROM rounds r JOIN cases c ON c.case_id = r.case_id WHERE r.terminal_handle = ? AND c.status = 'running'")).toContain("USING INDEX idx_rounds_terminal");
      expect(eqp("SELECT case_id, round FROM rounds WHERE lower(head_sha) >= ? AND lower(head_sha) < ?")).toContain("USING INDEX idx_rounds_head_sha_lower");
      const prepSpy = vi.spyOn(store.db, "prepare"), ts = "2026-12-01T00:00:00Z";
      for (let i = 0; i < 20; i++) {
        store.upsertCase({
          caseId: `c-${i}`, role: "reviewer", kind: "review", repo: "org/repo", branch: "main", worktreePath: dir,
          status: "pass", round: 1, baseSha: null, lastReviewedSha: i === 0 ? "AbCd123400000000000000000000000000000000" : i === 1 ? "abcd567800000000000000000000000000000000" : null,
          planPath: null, planHash: null, createdAt: ts, updatedAt: i === 2 ? "2026-12-01T00:30:00+01:00" : ts,
        });
      }
      expect(prepSpy.mock.calls.length).toBe(1);
      prepSpy.mockRestore();
      expect(store.findByCommit("ABCD12")).toMatchObject({ caseRecord: { caseId: "c-0" } });
      expect(store.findByCommit("abcd56")).toMatchObject({ caseRecord: { caseId: "c-1" } });
      expect(store.findByCommit("abcd")).toBe("ambiguous");
      expect(store.listCases({ sinceIso: "2026-12-01T00:00:00.000Z" }).map((c) => c.caseId)).not.toContain("c-2");
    } finally { store.close(); }
    const protoSpy = vi.spyOn(DatabaseSync.prototype, "prepare"), warm = new SqliteV1Store(dbPath);
    try { expect(protoSpy.mock.calls.length).toBe(2); } finally { protoSpy.mockRestore(); warm.close(); }
    const ro = new SqliteV1Store(dbPath, { readOnly: true });
    try { expect(ro.getCase("c-0")?.caseId).toBe("c-0"); expect(() => ro.setSetting("k", "v")).toThrow(); } finally { ro.close(); }
    expect(readRemindDbState(dbPath, { repo: "org/repo", branch: "main", worktreePath: dir, terminalHandle: "t1" })?.latestReviewedStatus).toBe("pass");
  });
  it("fast-paths pure --version/-v/version byte-identically and preserves embedded default policy in worker bundle", () => {
    const run = (script: string, args: string[]) => spawnSync(process.execPath, [resolve(ROOT, script), ...args], { cwd: ROOT, encoding: "utf8" });
    const fullText = run("bin/owlgate.bundle.mjs", ["--version"]).stdout, fullJson = run("bin/owlgate.bundle.mjs", ["version", "--json"]).stdout;
    for (const args of [["--version"], ["-v"], ["version"]]) { const r = run("bin/owlgate.mjs", args); expect(r.status).toBe(0); expect(r.stdout).toBe(fullText); }
    for (const args of [["version", "--json"], ["--json", "--version"]]) { const r = run("bin/owlgate.mjs", args); expect(r.status).toBe(0); expect(r.stdout).toBe(fullJson); }
    expect(run("bin/owlgate.mjs", ["version", "--help"]).stdout).toContain("version");
    const workerSrc = readFileSync(latestBundle("owlgate-worker"), "utf8"), polDir = mkdtempSync(join(tmpdir(), "og-pol-"));
    tempDirs.push(polDir);
    expect(workerSrc).toContain("policy/default.yaml"); expect(workerSrc).not.toContain("__OWLGATE_EMBEDDED_DEFAULT_POLICY__");
    expect(loadPolicy(polDir, { ignoreGlobal: true }).ok).toBe(true);
  });
});
