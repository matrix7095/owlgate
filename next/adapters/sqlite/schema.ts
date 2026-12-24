import { createHash } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";

// The version of a database file is a hash of this text, so a change here makes every OwlGate version check the file again.
const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS cases (
  case_id TEXT PRIMARY KEY, role TEXT NOT NULL CHECK (role IN ('reviewer','oracle')), kind TEXT NOT NULL,
  repo TEXT NOT NULL, branch TEXT, worktree_path TEXT NOT NULL, status TEXT NOT NULL, round INTEGER NOT NULL DEFAULT 0,
  base_sha TEXT, last_reviewed_sha TEXT, plan_path TEXT, plan_hash TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS rounds (
  case_id TEXT NOT NULL REFERENCES cases(case_id), round INTEGER NOT NULL, head_sha TEXT, trigger TEXT NOT NULL,
  rule_index INTEGER, reason TEXT NOT NULL, agent TEXT, model TEXT, effort TEXT, family TEXT, cli_version TEXT,
  prompt_hash TEXT, orca_run_id TEXT, orca_task_id TEXT, orca_dispatch_id TEXT, terminal_handle TEXT,
  session_id TEXT, result TEXT, started_at TEXT NOT NULL, ended_at TEXT, PRIMARY KEY (case_id, round)
);
CREATE TABLE IF NOT EXISTS findings (
  case_id TEXT NOT NULL, finding_id TEXT NOT NULL, first_round INTEGER NOT NULL, last_round INTEGER NOT NULL,
  severity TEXT NOT NULL, file TEXT, line INTEGER, claim TEXT NOT NULL, acceptance_criteria TEXT, rubric_id TEXT,
  status TEXT NOT NULL, dispute TEXT, ruling_reason TEXT, PRIMARY KEY (case_id, finding_id)
);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS delegation_leases (
  lease_id TEXT PRIMARY KEY,
  scope_type TEXT NOT NULL CHECK (scope_type IN ('repo', 'global')),
  repo TEXT,
  max_decisions INTEGER NOT NULL,
  used_decisions INTEGER NOT NULL DEFAULT 0,
  granted_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  revoked_at TEXT
);
CREATE TABLE IF NOT EXISTS delegation_decisions (
  case_id TEXT PRIMARY KEY REFERENCES cases(case_id),
  lease_id TEXT REFERENCES delegation_leases(lease_id),
  route TEXT NOT NULL,
  option_id TEXT,
  confidence TEXT,
  rationale TEXT,
  compensation_json TEXT,
  review_status TEXT NOT NULL DEFAULT 'pending' CHECK (review_status IN ('pending', 'accepted', 'rolled_back')),
  reviewed_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_cases_repo_branch ON cases(repo, branch, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_cases_role_kind_jd ON cases(role, kind, julianday(updated_at));
CREATE INDEX IF NOT EXISTS idx_cases_updated_jd ON cases(julianday(updated_at));
CREATE INDEX IF NOT EXISTS idx_cases_wt_updated ON cases(worktree_path, updated_at);
CREATE INDEX IF NOT EXISTS idx_cases_last_sha_lower ON cases(lower(last_reviewed_sha));
CREATE INDEX IF NOT EXISTS idx_rounds_head_sha ON rounds(head_sha);
CREATE INDEX IF NOT EXISTS idx_rounds_head_sha_lower ON rounds(lower(head_sha));
CREATE INDEX IF NOT EXISTS idx_rounds_terminal ON rounds(terminal_handle);
CREATE INDEX IF NOT EXISTS idx_rounds_started_jd ON rounds(julianday(started_at), case_id, round);
CREATE INDEX IF NOT EXISTS idx_leases_active ON delegation_leases(revoked_at, expires_at);
CREATE INDEX IF NOT EXISTS idx_decisions_review ON delegation_decisions(review_status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_decisions_created_jd ON delegation_decisions(julianday(created_at));
CREATE INDEX IF NOT EXISTS idx_decisions_review_jd ON delegation_decisions(review_status, julianday(created_at));`;

const LEGACY_COLUMNS = [["rounds", "cli_version", "TEXT"], ["rounds", "prompt_hash", "TEXT"], ["findings", "acceptance_criteria", "TEXT"], ["findings", "rubric_id", "TEXT"]] as const;
const SCHEMA_HASH_16 = (createHash("sha256").update(SCHEMA_SQL).update(JSON.stringify(LEGACY_COLUMNS)).digest().readUInt16BE(0) & 0x7fff) || 1;
export const computeSchemaUserVersion = (schemaVer: number): number => (SCHEMA_HASH_16 << 15) | (schemaVer & 0x7fff);

type Row = Record<string, unknown>;
const readPragma = (db: DatabaseSync, name: string): number => Number((db.prepare(`PRAGMA ${name}`).get() as Row | undefined)?.[name] ?? 0);

function ensureColumn(db: DatabaseSync, table: string, column: string, definition: string): void {
  if ((db.prepare(`PRAGMA table_info(${table})`).all() as Row[]).some((c) => c["name"] === column)) return;
  try { db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition};`); } catch (err) {
    // Another process can add it first.
    if (!/duplicate column name/i.test(err instanceof Error ? err.message : String(err))) throw err;
  }
}

function openReadOnly(path: string): DatabaseSync {
  const db = new DatabaseSync(path, { readOnly: true });
  try { db.exec("PRAGMA busy_timeout = 5000;"); } catch {}
  return db;
}

/** Opens the ledger. A writable one is created or brought up to date first. */
export function openLedger(path: string, readOnly = false): DatabaseSync {
  if (readOnly) return openReadOnly(path);
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec("PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON;");
  const version = readPragma(db, "user_version");
  if (version === 0 || version !== computeSchemaUserVersion(readPragma(db, "schema_version"))) {
    db.exec(SCHEMA_SQL);
    for (const [table, column, definition] of LEGACY_COLUMNS) ensureColumn(db, table, column, definition);
    db.exec(`PRAGMA user_version = ${computeSchemaUserVersion(readPragma(db, "schema_version"))};`);
  }
  return db;
}
