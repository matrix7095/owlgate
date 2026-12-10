import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { normalizeWorktreePath } from "../fs/path.js";
import type {
  CaseFilter, CaseKind, CaseRecord, CaseRole, CaseStatus, FindingRecord, FindingSeverity,
  FindingStatus, RoundRecord, RoundTrigger, StorePort,
} from "../../ports/store.js";

export const defaultV1StateDir = (env: Readonly<Record<string, string | undefined>> = process.env): string =>
  env["OWLGATE_STATE_DIR"]?.trim() || join(homedir(), ".local", "state", "owlgate");

export const defaultV1DbPath = (env: Readonly<Record<string, string | undefined>> = process.env): string =>
  env["OWLGATE_V1_DB_PATH"]?.trim() || join(defaultV1StateDir(env), "owlgate.v1.sqlite");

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
  severity TEXT NOT NULL, file TEXT, line INTEGER, claim TEXT NOT NULL, acceptance_criteria TEXT,
  status TEXT NOT NULL, dispute TEXT, ruling_reason TEXT, PRIMARY KEY (case_id, finding_id)
);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS idx_cases_repo_branch ON cases(repo, branch, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_rounds_head_sha ON rounds(head_sha);`;

type RowObj = Record<string, unknown>;
const optStr = (r: RowObj, k: string): string | null => (r[k] == null ? null : String(r[k]));
const optNum = (r: RowObj, k: string): number | null => (r[k] == null ? null : Number(r[k]));

const mapCaseRow = (r: RowObj): CaseRecord => ({
  caseId: String(r["case_id"]), role: r["role"] as CaseRole, kind: r["kind"] as CaseKind, repo: String(r["repo"]),
  branch: optStr(r, "branch"), worktreePath: String(r["worktree_path"]), status: r["status"] as CaseStatus,
  round: Number(r["round"]), baseSha: optStr(r, "base_sha"), lastReviewedSha: optStr(r, "last_reviewed_sha"),
  planPath: optStr(r, "plan_path"), planHash: optStr(r, "plan_hash"), createdAt: String(r["created_at"]), updatedAt: String(r["updated_at"]),
});

const mapRoundRow = (r: RowObj): RoundRecord => ({
  caseId: String(r["case_id"]), round: Number(r["round"]), headSha: optStr(r, "head_sha"), trigger: r["trigger"] as RoundTrigger,
  ruleIndex: optNum(r, "rule_index"), reason: String(r["reason"]), agent: optStr(r, "agent"), model: optStr(r, "model"),
  effort: optStr(r, "effort"), family: optStr(r, "family"), cliVersion: optStr(r, "cli_version"), promptHash: optStr(r, "prompt_hash"),
  orcaRunId: optStr(r, "orca_run_id"), orcaTaskId: optStr(r, "orca_task_id"), orcaDispatchId: optStr(r, "orca_dispatch_id"),
  terminalHandle: optStr(r, "terminal_handle"), sessionId: optStr(r, "session_id"), result: optStr(r, "result"),
  startedAt: String(r["started_at"]), endedAt: optStr(r, "ended_at"),
});

const mapFindingRow = (r: RowObj): FindingRecord => ({
  caseId: String(r["case_id"]), findingId: String(r["finding_id"]), firstRound: Number(r["first_round"]), lastRound: Number(r["last_round"]),
  severity: r["severity"] as FindingSeverity, file: optStr(r, "file"), line: optNum(r, "line"), claim: String(r["claim"]),
  acceptanceCriteria: optStr(r, "acceptance_criteria"), status: r["status"] as FindingStatus,
  dispute: optStr(r, "dispute"), rulingReason: optStr(r, "ruling_reason"),
});

export class SqliteV1Store implements StorePort {
  readonly db: DatabaseSync;

  constructor(dbPath: string = defaultV1DbPath()) {
    if (dbPath !== ":memory:") mkdirSync(dirname(dbPath), { recursive: true });
    this.db = new DatabaseSync(dbPath);
    this.db.exec("PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;");
    this.db.exec(SCHEMA_SQL);
    this.ensureColumn("rounds", "cli_version", "TEXT");
    this.ensureColumn("rounds", "prompt_hash", "TEXT");
    this.ensureColumn("findings", "acceptance_criteria", "TEXT");
  }

  private ensureColumn(table: "rounds" | "findings", column: string, definition: string): void {
    const cols = this.db.prepare(`PRAGMA table_info(${table})`).all() as RowObj[];
    if (cols.some((c) => String(c["name"]) === column)) return;
    try { this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition};`); }
    catch (err) { if (!/duplicate column name/i.test(err instanceof Error ? err.message : String(err))) throw err; }
  }

  private getRow(sql: string, ...params: (string | number | null)[]): RowObj | undefined { return this.db.prepare(sql).get(...params) as RowObj | undefined; }
  private allRows(sql: string, ...params: (string | number | null)[]): RowObj[] { return this.db.prepare(sql).all(...params) as RowObj[]; }

  upsertCase(r: CaseRecord): void {
    this.db.prepare(
      "INSERT INTO cases (case_id, role, kind, repo, branch, worktree_path, status, round, base_sha, last_reviewed_sha, plan_path, plan_hash, created_at, updated_at) " +
      "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(case_id) DO UPDATE SET role=excluded.role, kind=excluded.kind, repo=excluded.repo, " +
      "branch=excluded.branch, worktree_path=excluded.worktree_path, status=excluded.status, round=excluded.round, base_sha=excluded.base_sha, " +
      "last_reviewed_sha=excluded.last_reviewed_sha, plan_path=excluded.plan_path, plan_hash=excluded.plan_hash, updated_at=excluded.updated_at",
    ).run(r.caseId, r.role, r.kind, r.repo, r.branch, normalizeWorktreePath(r.worktreePath), r.status, r.round, r.baseSha, r.lastReviewedSha, r.planPath, r.planHash, r.createdAt, r.updatedAt);
  }

  getCase(caseId: string): CaseRecord | null { const row = this.getRow("SELECT * FROM cases WHERE case_id = ?", caseId); return row ? mapCaseRow(row) : null; }
  findLatestCase(filter: CaseFilter): CaseRecord | null { return this.listCases({ ...filter, limit: 1 })[0] ?? null; }

  listCases(filter: CaseFilter = {}): readonly CaseRecord[] {
    const clauses: string[] = [], params: string[] = [];
    for (const [clause, val] of [
      ["role = ?", filter.role], ["kind = ?", filter.kind], ["repo = ?", filter.repo], ["branch = ?", filter.branch],
      ["worktree_path = ?", filter.worktreePath ? normalizeWorktreePath(filter.worktreePath) : undefined],
      ["status = ?", filter.status], ["updated_at >= ?", filter.sinceIso],
    ] as const) if (val) { clauses.push(clause); params.push(val); }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    const limit = filter.limit ? `LIMIT ${Math.max(1, Math.floor(filter.limit))}` : "";
    return this.allRows(`SELECT * FROM cases ${where} ORDER BY updated_at DESC, rowid DESC ${limit}`, ...params).map(mapCaseRow);
  }

  findByShaOrCaseId(ref: string): { readonly caseRecord: CaseRecord; readonly round: RoundRecord | null } | null {
    const direct = this.getCase(ref);
    if (direct) return { caseRecord: direct, round: this.listRounds(direct.caseId).at(-1) ?? null };
    const roundRow = this.getRow("SELECT * FROM rounds WHERE head_sha = ? OR head_sha LIKE ? ORDER BY started_at DESC, round DESC LIMIT 1", ref, `${ref}%`);
    if (roundRow) { const r = mapRoundRow(roundRow), c = this.getCase(r.caseId); if (c) return { caseRecord: c, round: r }; }
    const caseRow = this.getRow("SELECT * FROM cases WHERE last_reviewed_sha = ? OR last_reviewed_sha LIKE ? ORDER BY updated_at DESC LIMIT 1", ref, `${ref}%`);
    if (caseRow) { const c = mapCaseRow(caseRow); return { caseRecord: c, round: this.listRounds(c.caseId).at(-1) ?? null }; }
    return null;
  }

  upsertRound(r: RoundRecord): void {
    this.db.prepare(
      "INSERT INTO rounds (case_id, round, head_sha, trigger, rule_index, reason, agent, model, effort, family, cli_version, prompt_hash, orca_run_id, orca_task_id, orca_dispatch_id, terminal_handle, session_id, result, started_at, ended_at) " +
      "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(case_id, round) DO UPDATE SET head_sha=excluded.head_sha, trigger=excluded.trigger, rule_index=excluded.rule_index, reason=excluded.reason, " +
      "agent=excluded.agent, model=excluded.model, effort=excluded.effort, family=excluded.family, cli_version=COALESCE(excluded.cli_version, rounds.cli_version), prompt_hash=COALESCE(excluded.prompt_hash, rounds.prompt_hash), " +
      "orca_run_id=excluded.orca_run_id, orca_task_id=excluded.orca_task_id, orca_dispatch_id=excluded.orca_dispatch_id, terminal_handle=excluded.terminal_handle, session_id=excluded.session_id, result=excluded.result, started_at=excluded.started_at, ended_at=excluded.ended_at",
    ).run(r.caseId, r.round, r.headSha, r.trigger, r.ruleIndex, r.reason, r.agent, r.model, r.effort, r.family, r.cliVersion ?? null, r.promptHash ?? null, r.orcaRunId, r.orcaTaskId, r.orcaDispatchId, r.terminalHandle, r.sessionId, r.result, r.startedAt, r.endedAt);
  }

  getRound(caseId: string, round: number): RoundRecord | null { const row = this.getRow("SELECT * FROM rounds WHERE case_id = ? AND round = ?", caseId, round); return row ? mapRoundRow(row) : null; }
  listRounds(caseId: string): readonly RoundRecord[] { return this.allRows("SELECT * FROM rounds WHERE case_id = ? ORDER BY round ASC", caseId).map(mapRoundRow); }

  upsertFinding(r: FindingRecord): void {
    this.db.prepare(
      "INSERT INTO findings (case_id, finding_id, first_round, last_round, severity, file, line, claim, acceptance_criteria, status, dispute, ruling_reason) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) " +
      "ON CONFLICT(case_id, finding_id) DO UPDATE SET last_round=excluded.last_round, severity=excluded.severity, file=excluded.file, line=excluded.line, claim=excluded.claim, " +
      "acceptance_criteria=COALESCE(excluded.acceptance_criteria, findings.acceptance_criteria), status=excluded.status, dispute=excluded.dispute, ruling_reason=excluded.ruling_reason",
    ).run(r.caseId, r.findingId, r.firstRound, r.lastRound, r.severity, r.file, r.line, r.claim, r.acceptanceCriteria ?? null, r.status, r.dispute, r.rulingReason);
  }

  getFinding(caseId: string, findingId: string): FindingRecord | null { const row = this.getRow("SELECT * FROM findings WHERE case_id = ? AND finding_id = ?", caseId, findingId); return row ? mapFindingRow(row) : null; }

  listFindings(caseId: string, status?: FindingStatus): readonly FindingRecord[] {
    const rows = status
      ? this.allRows("SELECT * FROM findings WHERE case_id = ? AND status = ? ORDER BY finding_id ASC", caseId, status)
      : this.allRows("SELECT * FROM findings WHERE case_id = ? ORDER BY finding_id ASC", caseId);
    return rows.map(mapFindingRow);
  }

  getSetting(key: string): string | null { const row = this.getRow("SELECT value FROM settings WHERE key = ?", key); return typeof row?.["value"] === "string" ? row["value"] : null; }
  setSetting(key: string, value: string): void { this.db.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value); }
  deleteSetting(key: string): void { this.db.prepare("DELETE FROM settings WHERE key = ?").run(key); }
  listSettingsByPrefix(prefix: string): readonly { readonly key: string; readonly value: string }[] {
    const escaped = prefix.replace(/[\\%_]/g, "\\$&");
    return this.allRows("SELECT key, value FROM settings WHERE key LIKE ? ESCAPE '\\' ORDER BY key ASC", `${escaped}%`)
      .filter((r): r is { key: string; value: string } => typeof r["key"] === "string" && typeof r["value"] === "string")
      .map((r) => ({ key: r.key, value: r.value }));
  }
  close(): void { this.db.close(); }
}
