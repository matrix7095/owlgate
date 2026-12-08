import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { normalizeWorktreePath } from "../fs/path.js";
import type {
  CaseFilter,
  CaseKind,
  CaseRecord,
  CaseRole,
  CaseStatus,
  FindingRecord,
  FindingSeverity,
  FindingStatus,
  RoundRecord,
  RoundTrigger,
  StorePort,
} from "../../ports/store.js";

export function defaultV1StateDir(): string {
  const override = process.env["OWLGATE_STATE_DIR"]?.trim();
  return override || join(homedir(), ".local", "state", "owlgate");
}

export function defaultV1DbPath(): string {
  const override = process.env["OWLGATE_V1_DB_PATH"]?.trim();
  return override || join(defaultV1StateDir(), "owlgate.v1.sqlite");
}

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS cases (
  case_id TEXT PRIMARY KEY,
  role TEXT NOT NULL CHECK (role IN ('reviewer','oracle')),
  kind TEXT NOT NULL,
  repo TEXT NOT NULL,
  branch TEXT,
  worktree_path TEXT NOT NULL,
  status TEXT NOT NULL,
  round INTEGER NOT NULL DEFAULT 0,
  base_sha TEXT,
  last_reviewed_sha TEXT,
  plan_path TEXT,
  plan_hash TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS rounds (
  case_id TEXT NOT NULL REFERENCES cases(case_id),
  round INTEGER NOT NULL,
  head_sha TEXT,
  trigger TEXT NOT NULL,
  rule_index INTEGER,
  reason TEXT NOT NULL,
  agent TEXT,
  model TEXT,
  effort TEXT,
  family TEXT,
  cli_version TEXT,
  prompt_hash TEXT,
  orca_run_id TEXT,
  orca_task_id TEXT,
  orca_dispatch_id TEXT,
  terminal_handle TEXT,
  session_id TEXT,
  result TEXT,
  started_at TEXT NOT NULL,
  ended_at TEXT,
  PRIMARY KEY (case_id, round)
);

CREATE TABLE IF NOT EXISTS findings (
  case_id TEXT NOT NULL,
  finding_id TEXT NOT NULL,
  first_round INTEGER NOT NULL,
  last_round INTEGER NOT NULL,
  severity TEXT NOT NULL,
  file TEXT,
  line INTEGER,
  claim TEXT NOT NULL,
  acceptance_criteria TEXT,
  status TEXT NOT NULL,
  dispute TEXT,
  ruling_reason TEXT,
  PRIMARY KEY (case_id, finding_id)
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_cases_repo_branch ON cases(repo, branch, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_rounds_head_sha ON rounds(head_sha);
`;

type RowObj = Record<string, unknown>;

function mapCaseRow(row: RowObj): CaseRecord {
  return {
    caseId: String(row["case_id"]),
    role: row["role"] as CaseRole,
    kind: row["kind"] as CaseKind,
    repo: String(row["repo"]),
    branch: row["branch"] == null ? null : String(row["branch"]),
    worktreePath: String(row["worktree_path"]),
    status: row["status"] as CaseStatus,
    round: Number(row["round"]),
    baseSha: row["base_sha"] == null ? null : String(row["base_sha"]),
    lastReviewedSha: row["last_reviewed_sha"] == null ? null : String(row["last_reviewed_sha"]),
    planPath: row["plan_path"] == null ? null : String(row["plan_path"]),
    planHash: row["plan_hash"] == null ? null : String(row["plan_hash"]),
    createdAt: String(row["created_at"]),
    updatedAt: String(row["updated_at"]),
  };
}

function mapRoundRow(row: RowObj): RoundRecord {
  return {
    caseId: String(row["case_id"]),
    round: Number(row["round"]),
    headSha: row["head_sha"] == null ? null : String(row["head_sha"]),
    trigger: row["trigger"] as RoundTrigger,
    ruleIndex: row["rule_index"] == null ? null : Number(row["rule_index"]),
    reason: String(row["reason"]),
    agent: row["agent"] == null ? null : String(row["agent"]),
    model: row["model"] == null ? null : String(row["model"]),
    effort: row["effort"] == null ? null : String(row["effort"]),
    family: row["family"] == null ? null : String(row["family"]),
    cliVersion: row["cli_version"] == null ? null : String(row["cli_version"]),
    promptHash: row["prompt_hash"] == null ? null : String(row["prompt_hash"]),
    orcaRunId: row["orca_run_id"] == null ? null : String(row["orca_run_id"]),
    orcaTaskId: row["orca_task_id"] == null ? null : String(row["orca_task_id"]),
    orcaDispatchId: row["orca_dispatch_id"] == null ? null : String(row["orca_dispatch_id"]),
    terminalHandle: row["terminal_handle"] == null ? null : String(row["terminal_handle"]),
    sessionId: row["session_id"] == null ? null : String(row["session_id"]),
    result: row["result"] == null ? null : String(row["result"]),
    startedAt: String(row["started_at"]),
    endedAt: row["ended_at"] == null ? null : String(row["ended_at"]),
  };
}

function mapFindingRow(row: RowObj): FindingRecord {
  return {
    caseId: String(row["case_id"]),
    findingId: String(row["finding_id"]),
    firstRound: Number(row["first_round"]),
    lastRound: Number(row["last_round"]),
    severity: row["severity"] as FindingSeverity,
    file: row["file"] == null ? null : String(row["file"]),
    line: row["line"] == null ? null : Number(row["line"]),
    claim: String(row["claim"]),
    acceptanceCriteria: row["acceptance_criteria"] == null ? null : String(row["acceptance_criteria"]),
    status: row["status"] as FindingStatus,
    dispute: row["dispute"] == null ? null : String(row["dispute"]),
    rulingReason: row["ruling_reason"] == null ? null : String(row["ruling_reason"]),
  };
}

export class SqliteV1Store implements StorePort {
  readonly db: DatabaseSync;

  constructor(dbPath: string = defaultV1DbPath()) {
    if (dbPath !== ":memory:") {
      mkdirSync(dirname(dbPath), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    this.db.exec("PRAGMA journal_mode = WAL;");
    this.db.exec("PRAGMA busy_timeout = 5000;");
    this.db.exec("PRAGMA foreign_keys = ON;");
    this.db.exec(SCHEMA_SQL);
    this.ensureColumn("rounds", "cli_version", "TEXT");
    this.ensureColumn("rounds", "prompt_hash", "TEXT");
    this.ensureColumn("findings", "acceptance_criteria", "TEXT");
  }

  private ensureColumn(table: "rounds" | "findings", column: string, definition: string): void {
    const cols = this.db.prepare(`PRAGMA table_info(${table})`).all() as RowObj[];
    if (cols.some((c) => String(c["name"]) === column)) return;
    try {
      this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition};`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!/duplicate column name/i.test(msg)) throw err;
    }
  }

  upsertCase(record: CaseRecord): void {
    this.db
      .prepare(
        `INSERT INTO cases (
          case_id, role, kind, repo, branch, worktree_path, status, round,
          base_sha, last_reviewed_sha, plan_path, plan_hash, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(case_id) DO UPDATE SET
          role = excluded.role,
          kind = excluded.kind,
          repo = excluded.repo,
          branch = excluded.branch,
          worktree_path = excluded.worktree_path,
          status = excluded.status,
          round = excluded.round,
          base_sha = excluded.base_sha,
          last_reviewed_sha = excluded.last_reviewed_sha,
          plan_path = excluded.plan_path,
          plan_hash = excluded.plan_hash,
          updated_at = excluded.updated_at`,
      )
      .run(
        record.caseId,
        record.role,
        record.kind,
        record.repo,
        record.branch,
        normalizeWorktreePath(record.worktreePath),
        record.status,
        record.round,
        record.baseSha,
        record.lastReviewedSha,
        record.planPath,
        record.planHash,
        record.createdAt,
        record.updatedAt,
      );
  }

  getCase(caseId: string): CaseRecord | null {
    const row = this.db
      .prepare("SELECT * FROM cases WHERE case_id = ?")
      .get(caseId) as RowObj | undefined;
    return row ? mapCaseRow(row) : null;
  }

  findLatestCase(filter: CaseFilter): CaseRecord | null {
    const list = this.listCases({ ...filter, limit: 1 });
    return list[0] ?? null;
  }

  listCases(filter: CaseFilter = {}): readonly CaseRecord[] {
    const clauses: string[] = [];
    const params: (string | number)[] = [];
    if (filter.role) {
      clauses.push("role = ?");
      params.push(filter.role);
    }
    if (filter.kind) {
      clauses.push("kind = ?");
      params.push(filter.kind);
    }
    if (filter.repo) {
      clauses.push("repo = ?");
      params.push(filter.repo);
    }
    if (filter.branch) {
      clauses.push("branch = ?");
      params.push(filter.branch);
    }
    if (filter.worktreePath) {
      clauses.push("worktree_path = ?");
      params.push(normalizeWorktreePath(filter.worktreePath));
    }
    if (filter.status) {
      clauses.push("status = ?");
      params.push(filter.status);
    }
    if (filter.sinceIso) {
      clauses.push("updated_at >= ?");
      params.push(filter.sinceIso);
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    const limit = filter.limit ? `LIMIT ${Math.max(1, Math.floor(filter.limit))}` : "";
    const rows = this.db
      .prepare(`SELECT * FROM cases ${where} ORDER BY updated_at DESC, rowid DESC ${limit}`)
      .all(...params) as RowObj[];
    return rows.map(mapCaseRow);
  }

  findByShaOrCaseId(ref: string): { readonly caseRecord: CaseRecord; readonly round: RoundRecord | null } | null {
    const direct = this.getCase(ref);
    if (direct) {
      const rounds = this.listRounds(direct.caseId);
      return { caseRecord: direct, round: rounds[rounds.length - 1] ?? null };
    }
    const roundRow = this.db
      .prepare(
        `SELECT * FROM rounds WHERE head_sha = ? OR head_sha LIKE ? ORDER BY started_at DESC, round DESC LIMIT 1`,
      )
      .get(ref, `${ref}%`) as RowObj | undefined;
    if (roundRow) {
      const r = mapRoundRow(roundRow);
      const c = this.getCase(r.caseId);
      if (c) return { caseRecord: c, round: r };
    }
    const caseRow = this.db
      .prepare(
        `SELECT * FROM cases WHERE last_reviewed_sha = ? OR last_reviewed_sha LIKE ? ORDER BY updated_at DESC LIMIT 1`,
      )
      .get(ref, `${ref}%`) as RowObj | undefined;
    if (caseRow) {
      const c = mapCaseRow(caseRow);
      const rounds = this.listRounds(c.caseId);
      return { caseRecord: c, round: rounds[rounds.length - 1] ?? null };
    }
    return null;
  }

  upsertRound(record: RoundRecord): void {
    this.db
      .prepare(
        `INSERT INTO rounds (
          case_id, round, head_sha, trigger, rule_index, reason,
          agent, model, effort, family, cli_version, prompt_hash,
          orca_run_id, orca_task_id, orca_dispatch_id,
          terminal_handle, session_id, result, started_at, ended_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(case_id, round) DO UPDATE SET
          head_sha = excluded.head_sha,
          trigger = excluded.trigger,
          rule_index = excluded.rule_index,
          reason = excluded.reason,
          agent = excluded.agent,
          model = excluded.model,
          effort = excluded.effort,
          family = excluded.family,
          cli_version = COALESCE(excluded.cli_version, rounds.cli_version),
          prompt_hash = COALESCE(excluded.prompt_hash, rounds.prompt_hash),
          orca_run_id = excluded.orca_run_id,
          orca_task_id = excluded.orca_task_id,
          orca_dispatch_id = excluded.orca_dispatch_id,
          terminal_handle = excluded.terminal_handle,
          session_id = excluded.session_id,
          result = excluded.result,
          started_at = excluded.started_at,
          ended_at = excluded.ended_at`,
      )
      .run(
        record.caseId,
        record.round,
        record.headSha,
        record.trigger,
        record.ruleIndex,
        record.reason,
        record.agent,
        record.model,
        record.effort,
        record.family,
        record.cliVersion ?? null,
        record.promptHash ?? null,
        record.orcaRunId,
        record.orcaTaskId,
        record.orcaDispatchId,
        record.terminalHandle,
        record.sessionId,
        record.result,
        record.startedAt,
        record.endedAt,
      );
  }

  getRound(caseId: string, round: number): RoundRecord | null {
    const row = this.db
      .prepare("SELECT * FROM rounds WHERE case_id = ? AND round = ?")
      .get(caseId, round) as RowObj | undefined;
    return row ? mapRoundRow(row) : null;
  }

  listRounds(caseId: string): readonly RoundRecord[] {
    const rows = this.db
      .prepare("SELECT * FROM rounds WHERE case_id = ? ORDER BY round ASC")
      .all(caseId) as RowObj[];
    return rows.map(mapRoundRow);
  }

  upsertFinding(record: FindingRecord): void {
    this.db
      .prepare(
        `INSERT INTO findings (
          case_id, finding_id, first_round, last_round, severity,
          file, line, claim, acceptance_criteria, status, dispute, ruling_reason
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(case_id, finding_id) DO UPDATE SET
          last_round = excluded.last_round,
          severity = excluded.severity,
          file = excluded.file,
          line = excluded.line,
          claim = excluded.claim,
          acceptance_criteria = COALESCE(excluded.acceptance_criteria, findings.acceptance_criteria),
          status = excluded.status,
          dispute = excluded.dispute,
          ruling_reason = excluded.ruling_reason`,
      )
      .run(
        record.caseId,
        record.findingId,
        record.firstRound,
        record.lastRound,
        record.severity,
        record.file,
        record.line,
        record.claim,
        record.acceptanceCriteria ?? null,
        record.status,
        record.dispute,
        record.rulingReason,
      );
  }

  getFinding(caseId: string, findingId: string): FindingRecord | null {
    const row = this.db
      .prepare("SELECT * FROM findings WHERE case_id = ? AND finding_id = ?")
      .get(caseId, findingId) as RowObj | undefined;
    return row ? mapFindingRow(row) : null;
  }

  listFindings(caseId: string, status?: FindingStatus): readonly FindingRecord[] {
    const rows = status
      ? (this.db
          .prepare("SELECT * FROM findings WHERE case_id = ? AND status = ? ORDER BY finding_id ASC")
          .all(caseId, status) as RowObj[])
      : (this.db
          .prepare("SELECT * FROM findings WHERE case_id = ? ORDER BY finding_id ASC")
          .all(caseId) as RowObj[]);
    return rows.map(mapFindingRow);
  }

  getSetting(key: string): string | null {
    const row = this.db
      .prepare("SELECT value FROM settings WHERE key = ?")
      .get(key) as { value?: unknown } | undefined;
    return row && typeof row.value === "string" ? row.value : null;
  }

  setSetting(key: string, value: string): void {
    this.db
      .prepare(
        "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
      )
      .run(key, value);
  }

  deleteSetting(key: string): void {
    this.db.prepare("DELETE FROM settings WHERE key = ?").run(key);
  }

  close(): void {
    this.db.close();
  }
}
