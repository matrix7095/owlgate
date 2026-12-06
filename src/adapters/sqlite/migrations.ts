import { copyFileSync, existsSync, readdirSync, unlinkSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import type { DatabaseSync } from "node:sqlite";

export interface LedgerMigration {
  readonly version: number;
  readonly minReader: number;
  readonly minWriter: number;
  readonly description: string;
  readonly sql: string;
}

export const CURRENT_LEDGER_VERSION = 1;
export const SUPPORTED_MIN_WRITER = 1;
export const MAX_BACKUP_FILES = 3;

export const LEDGER_MIGRATIONS: readonly LedgerMigration[] = [
  {
    version: 1,
    minReader: 1,
    minWriter: 1,
    description: "Initial WAL ledger schema (events, runs, preflight_cache, kv)",
    sql: `
      CREATE TABLE IF NOT EXISTS events (
        seq INTEGER PRIMARY KEY AUTOINCREMENT,
        run_id TEXT NOT NULL,
        at TEXT NOT NULL,
        phase TEXT NOT NULL,
        kind TEXT NOT NULL,
        decision TEXT NOT NULL,
        reason TEXT NOT NULL,
        evidence_ref TEXT NOT NULL,
        result TEXT NOT NULL,
        rollback_plan TEXT NOT NULL,
        payload_json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_events_run_id ON events(run_id, seq);

      CREATE TABLE IF NOT EXISTS runs (
        run_id TEXT PRIMARY KEY,
        repo TEXT NOT NULL,
        branch TEXT NOT NULL,
        base_sha TEXT NOT NULL,
        head_sha TEXT NOT NULL,
        gate TEXT NOT NULL,
        round INTEGER NOT NULL,
        status TEXT NOT NULL,
        author_session_id TEXT NOT NULL,
        reviewer_session_id TEXT,
        decision TEXT,
        settle_token TEXT,
        settled_at TEXT,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS preflight_cache (
        repo_root TEXT NOT NULL,
        base_sha TEXT NOT NULL,
        head_sha TEXT NOT NULL,
        tree_sha TEXT NOT NULL,
        cmd_hash TEXT NOT NULL,
        passed INTEGER NOT NULL,
        output_summary TEXT NOT NULL,
        recorded_at TEXT NOT NULL,
        PRIMARY KEY (repo_root, base_sha, head_sha, tree_sha, cmd_hash)
      );

      CREATE TABLE IF NOT EXISTS kv (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        expires_at TEXT
      );
    `,
  },
];

export interface MigrationCheckResult {
  readonly readOnly: boolean;
  readonly dbVersion: number;
  readonly minReader: number;
  readonly minWriter: number;
  readonly appliedVersions: readonly number[];
  readonly backupPath: string | null;
}

function readKvInt(db: DatabaseSync, key: string): number | null {
  try {
    const row = db
      .prepare("SELECT value FROM kv WHERE key = ?")
      .get(key) as { value?: string } | undefined;
    if (!row || typeof row.value !== "string") {
      return null;
    }
    const parsed = Number.parseInt(row.value, 10);
    return Number.isNaN(parsed) ? null : parsed;
  } catch {
    return null;
  }
}

function createBackupAndPrune(dbPath: string, fromVersion: number): string | null {
  if (dbPath === ":memory:" || !existsSync(dbPath)) {
    return null;
  }
  const dir = dirname(dbPath);
  const base = basename(dbPath);
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const backupName = `${base}.bak-v${fromVersion}-${stamp}`;
  const backupPath = join(dir, backupName);
  copyFileSync(dbPath, backupPath);

  const prefix = `${base}.bak-`;
  const backups = readdirSync(dir)
    .filter((f) => f.startsWith(prefix))
    .sort();
  while (backups.length > MAX_BACKUP_FILES) {
    const oldest = backups.shift();
    if (oldest) {
      unlinkSync(join(dir, oldest));
    }
  }
  return backupPath;
}

export function ensureLedgerMigrated(
  db: DatabaseSync,
  dbPath: string,
  binaryVersion: number = CURRENT_LEDGER_VERSION,
): MigrationCheckResult {
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA busy_timeout = 5000;");

  const existingVersion = readKvInt(db, "schema_version");
  const existingMinReader = readKvInt(db, "min_reader") ?? existingVersion ?? 0;
  const existingMinWriter = readKvInt(db, "min_writer") ?? existingVersion ?? 0;

  if (existingVersion !== null && existingVersion > binaryVersion) {
    const canWrite = binaryVersion >= existingMinWriter;
    return {
      readOnly: !canWrite,
      dbVersion: existingVersion,
      minReader: existingMinReader,
      minWriter: existingMinWriter,
      appliedVersions: [],
      backupPath: null,
    };
  }

  const startVersion = existingVersion ?? 0;
  const pending = LEDGER_MIGRATIONS.filter(
    (m) => m.version > startVersion && m.version <= binaryVersion,
  ).sort((a, b) => a.version - b.version);

  if (pending.length === 0) {
    return {
      readOnly: false,
      dbVersion: startVersion,
      minReader: existingMinReader,
      minWriter: existingMinWriter,
      appliedVersions: [],
      backupPath: null,
    };
  }

  let backupPath: string | null = null;
  if (startVersion > 0) {
    backupPath = createBackupAndPrune(dbPath, startVersion);
  }

  const appliedVersions: number[] = [];
  for (const migration of pending) {
    db.exec("BEGIN IMMEDIATE;");
    try {
      db.exec(migration.sql);
      const upsert = db.prepare(
        "INSERT INTO kv(key, value, expires_at) VALUES(?, ?, NULL) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
      );
      upsert.run("schema_version", String(migration.version));
      upsert.run("min_reader", String(migration.minReader));
      upsert.run("min_writer", String(migration.minWriter));
      db.exec("COMMIT;");
      appliedVersions.push(migration.version);
    } catch (err) {
      db.exec("ROLLBACK;");
      throw err;
    }
  }

  const latest = pending[pending.length - 1]!;
  return {
    readOnly: false,
    dbVersion: latest.version,
    minReader: latest.minReader,
    minWriter: latest.minWriter,
    appliedVersions,
    backupPath,
  };
}
