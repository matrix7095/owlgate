import { mkdirSync } from "node:fs";
import { homedir, hostname } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { normalizeWorktreePath } from "../fs/path.js";
import type {
  CaseFilter, CaseKind, CaseRecord, CaseRole, CaseStatus, DelegationDecisionRecord, DelegationLeaseRecord,
  DelegationLeaseScope, DelegationReviewStatus, FindingRecord, FindingSeverity, FindingStatus, RoundRecord,
  RoundTrigger, RubricStatsRecord, StorePort,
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
CREATE INDEX IF NOT EXISTS idx_rounds_head_sha ON rounds(head_sha);
CREATE INDEX IF NOT EXISTS idx_leases_active ON delegation_leases(revoked_at, expires_at);
CREATE INDEX IF NOT EXISTS idx_decisions_review ON delegation_decisions(review_status, created_at DESC);`;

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
  acceptanceCriteria: optStr(r, "acceptance_criteria"), rubricId: optStr(r, "rubric_id"), status: r["status"] as FindingStatus,
  dispute: optStr(r, "dispute"), rulingReason: optStr(r, "ruling_reason"),
});

const mapLeaseRow = (r: RowObj): DelegationLeaseRecord => ({
  leaseId: String(r["lease_id"]), scopeType: r["scope_type"] as DelegationLeaseScope, repo: optStr(r, "repo"),
  maxDecisions: Number(r["max_decisions"]), usedDecisions: Number(r["used_decisions"]),
  grantedAt: String(r["granted_at"]), expiresAt: String(r["expires_at"]), revokedAt: optStr(r, "revoked_at"),
});

const mapDecisionRow = (r: RowObj): DelegationDecisionRecord => ({
  caseId: String(r["case_id"]), leaseId: optStr(r, "lease_id"), route: String(r["route"]),
  optionId: optStr(r, "option_id"), confidence: optStr(r, "confidence"), rationale: optStr(r, "rationale"),
  compensationJson: optStr(r, "compensation_json"), reviewStatus: r["review_status"] as DelegationReviewStatus,
  reviewedAt: optStr(r, "reviewed_at"), createdAt: String(r["created_at"]),
});

export class SqliteV1Store implements StorePort {
  readonly db: DatabaseSync;

  constructor(dbPath: string = defaultV1DbPath()) {
    if (dbPath !== ":memory:") mkdirSync(dirname(dbPath), { recursive: true });
    this.db = new DatabaseSync(dbPath);
    this.db.exec("PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;");
    this.db.exec(SCHEMA_SQL);
    for (const [t, c, d] of [["rounds", "cli_version", "TEXT"], ["rounds", "prompt_hash", "TEXT"], ["findings", "acceptance_criteria", "TEXT"], ["findings", "rubric_id", "TEXT"]] as const) {
      this.ensureColumn(t, c, d);
    }
  }

  private ensureColumn(table: "rounds" | "findings", column: string, definition: string): void {
    const cols = this.db.prepare(`PRAGMA table_info(${table})`).all() as RowObj[];
    if (cols.some((c) => String(c["name"]) === column)) return;
    try { this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition};`); }
    catch (err) { if (!/duplicate column name/i.test(err instanceof Error ? err.message : String(err))) throw err; }
  }

  private getRow(sql: string, ...params: (string | number | null)[]): RowObj | undefined { return this.db.prepare(sql).get(...params) as RowObj | undefined; }
  private allRows(sql: string, ...params: (string | number | null)[]): RowObj[] { return this.db.prepare(sql).all(...params) as RowObj[]; }

  private readonly ownedRounds = new Map<string, string>();
  private readonly finishOwnedRounds = () => {
    for (const [key, value] of this.ownedRounds) this.finishOwner(key, value);
    this.ownedRounds.clear();
  };

  private finishOwner(key: string, value: string): void {
    const { caseId, round, updatedAt, previous } = JSON.parse(value) as
      Pick<CaseRecord, "caseId" | "round" | "updatedAt"> & { previous?: CaseRecord };
    this.db.exec("BEGIN IMMEDIATE");
    try {
      if (this.getSetting(key) === value) {
        const changed = this.db.prepare("UPDATE cases SET status='error' WHERE case_id=? AND round=? AND status='running' AND updated_at=?")
          .run(caseId, round, updatedAt).changes;
        if (changed) {
          if (previous?.caseId === caseId && previous.round === round - 1 &&
              ((previous.kind === "review" && previous.status === "block") || (previous.kind === "plan" && previous.status === "revise"))) {
            this.upsertCase({ ...previous, updatedAt });
          }
          this.db.prepare("UPDATE rounds SET ended_at=?, reason=reason || ' [coordinator interrupted]' WHERE case_id=? AND round=? AND ended_at IS NULL AND result IS NULL")
            .run(new Date().toISOString(), caseId, round);
        }
        this.deleteSetting(key);
      }
      this.db.exec("COMMIT");
    } catch (error) { this.db.exec("ROLLBACK"); throw error; }
  }

  recoverInterruptedCases(): void {
    const prefix = "round-owner:", host = hostname();
    for (const { key, value } of this.listSettingsByPrefix(prefix)) {
      let owner: { host?: string; pid?: number; caseId?: string; round?: number; updatedAt?: string };
      try { owner = JSON.parse(value) as typeof owner; } catch { continue; }
      if (owner?.host !== host || !Number.isSafeInteger(owner.pid) || !(owner.pid! > 0) ||
          key !== prefix + owner.caseId || typeof owner.updatedAt !== "string" || !Number.isInteger(owner.round)) continue;
      try { process.kill(owner.pid!, 0); }
      catch (error) { if ((error as NodeJS.ErrnoException).code === "ESRCH") this.finishOwner(key, value); }
    }
  }

  beginRunningCase(record: CaseRecord): void {
    const { caseId, round, updatedAt } = record;
    const key = "round-owner:" + caseId;
    let value: string;
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const previous = round > 1 ? this.getCase(caseId) : null;
      value = JSON.stringify({ caseId, round, updatedAt, host: hostname(), pid: process.pid, previous });
      this.upsertCase(record);
      this.setSetting(key, value);
      this.db.exec("COMMIT");
    } catch (error) { this.db.exec("ROLLBACK"); throw error; }
    if (!this.ownedRounds.size) process.once("exit", this.finishOwnedRounds);
    this.ownedRounds.set(key, value);
  }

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
      ["status = ?", filter.status], ["julianday(updated_at) >= julianday(?)", filter.sinceIso],
    ] as const) if (val) { clauses.push(clause); params.push(val); }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    const limit = filter.limit ? `LIMIT ${Math.max(1, Math.floor(filter.limit))}` : "";
    return this.allRows(`SELECT * FROM cases ${where} ORDER BY updated_at DESC, rowid DESC ${limit}`, ...params).map(mapCaseRow);
  }

  readStatusHistory(repo?: string | null) {
    this.db.exec("BEGIN");
    try {
      const entries = this.listCases({ ...(repo ? { repo } : {}), limit: 100 })
        .map((c) => ({ c, rounds: [] as RoundRecord[], findings: [] as FindingRecord[] }));
      if (entries.length) {
        const byId = new Map(entries.map((entry) => [entry.c.caseId, entry]));
        const ids = [...byId.keys()];
        const filter = `WHERE case_id IN (${ids.map(() => "?").join(",")})`;
        for (const row of this.allRows(`SELECT * FROM rounds ${filter} ORDER BY case_id, round`, ...ids)) {
          const round = mapRoundRow(row);
          byId.get(round.caseId)!.rounds.push(round);
        }
        for (const row of this.allRows(`SELECT * FROM findings ${filter} ORDER BY case_id, finding_id`, ...ids)) {
          const finding = mapFindingRow(row);
          byId.get(finding.caseId)!.findings.push(finding);
        }
      }
      this.db.exec("COMMIT");
      return entries;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  findByShaOrCaseId(ref: string) {
    const direct = this.getCase(ref);
    if (direct) return { caseRecord: direct, round: this.listRounds(ref).at(-1) ?? null };
    const match = this.findByCommit(ref);
    return match === "ambiguous" ? null : match;
  }

  findByCommit(ref: string, repo?: string): { caseRecord: CaseRecord; round: RoundRecord | null } | "ambiguous" | null {
    if (!/^[a-f0-9]{4,64}$/i.test(ref)) return null;
    const pattern = ref.toLowerCase() + "%";
    const scope = repo ? " AND c.repo = ?" : "";
    const params = repo ? [pattern, repo] : [pattern];
    const matches = this.allRows(`
      WITH candidates AS (
        SELECT c.case_id, c.role, r.round, r.head_sha AS sha, r.started_at AS ts
        FROM rounds r JOIN cases c ON c.case_id = r.case_id WHERE r.head_sha LIKE ?${scope}
        UNION ALL
        SELECT c.case_id, c.role, NULL, c.last_reviewed_sha, c.updated_at
        FROM cases c WHERE c.last_reviewed_sha LIKE ?${scope}
      ), ranked AS (
        SELECT *, ROW_NUMBER() OVER (
          PARTITION BY lower(sha) ORDER BY (role = 'reviewer') DESC, (round IS NOT NULL) DESC, ts DESC, round DESC, case_id DESC
        ) AS priority FROM candidates
      ) SELECT case_id, round FROM ranked WHERE priority = 1 LIMIT 2`, ...params, ...params);
    if (matches.length > 1) return "ambiguous";
    const row = matches[0];
    if (!row) return null;
    const caseRecord = this.getCase(String(row["case_id"]));
    const round = optNum(row, "round");
    return caseRecord ? { caseRecord, round: round === null ? null : this.getRound(caseRecord.caseId, round) } : null;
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
      "INSERT INTO findings (case_id, finding_id, first_round, last_round, severity, file, line, claim, acceptance_criteria, rubric_id, status, dispute, ruling_reason) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) " +
      "ON CONFLICT(case_id, finding_id) DO UPDATE SET last_round=excluded.last_round, severity=excluded.severity, file=excluded.file, line=excluded.line, claim=excluded.claim, " +
      "acceptance_criteria=COALESCE(excluded.acceptance_criteria, findings.acceptance_criteria), rubric_id=COALESCE(excluded.rubric_id, findings.rubric_id), status=excluded.status, dispute=excluded.dispute, ruling_reason=excluded.ruling_reason",
    ).run(r.caseId, r.findingId, r.firstRound, r.lastRound, r.severity, r.file, r.line, r.claim, r.acceptanceCriteria ?? null, r.rubricId ?? null, r.status, r.dispute, r.rulingReason);
  }

  getFinding(caseId: string, findingId: string): FindingRecord | null { const row = this.getRow("SELECT * FROM findings WHERE case_id = ? AND finding_id = ?", caseId, findingId); return row ? mapFindingRow(row) : null; }

  listFindings(caseId: string, status?: FindingStatus): readonly FindingRecord[] {
    const rows = status
      ? this.allRows("SELECT * FROM findings WHERE case_id = ? AND status = ? ORDER BY finding_id ASC", caseId, status)
      : this.allRows("SELECT * FROM findings WHERE case_id = ? ORDER BY finding_id ASC", caseId);
    return rows.map(mapFindingRow);
  }

  reportActivity(sinceIso: string, includeSessionHistory = false) {
    const history = includeSessionHistory ? `
      LEFT JOIN (
        SELECT agent, session_id FROM rounds WHERE agent IS NOT NULL AND session_id IS NOT NULL
        GROUP BY agent, session_id HAVING COUNT(DISTINCT model) > 1 OR COUNT(NULLIF(TRIM(model), '')) < COUNT(*)
      ) mixed ON r.agent = mixed.agent AND r.session_id = mixed.session_id` : "";
    const rows = this.allRows(`
      SELECT r.*, c.repo, c.role, c.status, c.worktree_path, prev.session_id AS prev_session, prev.terminal_handle AS prev_terminal,
        ${includeSessionHistory ? "mixed.session_id IS NOT NULL" : "0"} AS mixed_model
      FROM rounds r JOIN cases c ON c.case_id = r.case_id
      LEFT JOIN rounds prev ON prev.case_id = r.case_id AND prev.round = r.round - 1
      ${history}
      WHERE julianday(r.started_at) >= julianday(?)
      ORDER BY r.started_at, r.case_id, r.round`, sinceIso);
    return rows.map((row) => ({
      round: mapRoundRow(row), mixedModel: Boolean(row["mixed_model"]), repo: String(row["repo"]), role: String(row["role"]), status: String(row["status"]),
      worktreePath: String(row["worktree_path"]), prevSession: optStr(row, "prev_session"), prevTerminal: optStr(row, "prev_terminal"),
    }));
  }

  reportPriorVerdicts(sinceIso: string): ReadonlyMap<string, RoundRecord> {
    const rows = this.allRows(`
      WITH evidence AS (
        SELECT r.*, ROW_NUMBER() OVER (PARTITION BY r.case_id ORDER BY r.round DESC) AS priority
        FROM cases c JOIN rounds r ON r.case_id = c.case_id AND r.round < c.round
        WHERE julianday(c.updated_at) >= julianday(?) AND c.role = 'reviewer' AND c.status IN ('skipped', 'human')
          AND r.ended_at IS NOT NULL AND CASE WHEN json_valid(r.result) THEN json_extract(r.result, '$.verdict') END IN ('PASS','BLOCK')
      ) SELECT * FROM evidence WHERE priority = 1`, sinceIso);
    return new Map(rows.map((row) => [String(row["case_id"]), mapRoundRow(row)]));
  }

  reportRounds(sinceIso: string): ReadonlyMap<string, RoundRecord> {
    const rows = this.allRows(`
      SELECT r.* FROM cases c JOIN rounds r ON r.case_id = c.case_id AND r.round = c.round
      WHERE julianday(c.updated_at) >= julianday(?) OR (c.role = 'oracle' AND c.kind = 'plan' AND c.status = 'approve')`, sinceIso);
    return new Map(rows.map((row) => [String(row["case_id"]), mapRoundRow(row)]));
  }

  reportDecisionCases(sinceIso: string): ReadonlyMap<string, CaseRecord> {
    const rows = this.allRows(`
      SELECT c.* FROM delegation_decisions d JOIN cases c ON c.case_id = d.case_id
      WHERE julianday(d.created_at) >= julianday(?)`, sinceIso);
    return new Map(rows.map((row) => [String(row["case_id"]), mapCaseRow(row)]));
  }

  reportWatchpoints(sinceIso: string): ReadonlyMap<string, readonly FindingRecord[]> {
    const rows = this.allRows(`
      SELECT f.* FROM findings f JOIN cases c ON f.case_id = c.case_id
      WHERE julianday(c.updated_at) >= julianday(?) AND c.kind = 'plan' AND f.status = 'open' AND f.severity = 'blocker'
      ORDER BY f.finding_id`, sinceIso);
    const byCase = new Map<string, FindingRecord[]>();
    for (const row of rows) {
      const finding = mapFindingRow(row);
      const list = byCase.get(finding.caseId) ?? [];
      list.push(finding);
      byCase.set(finding.caseId, list);
    }
    return byCase;
  }

  listRubricStats(sinceIso?: string): readonly RubricStatsRecord[] {
    const sql = sinceIso
      ? "SELECT f.rubric_id, COUNT(*) AS total, SUM(CASE WHEN f.status = 'overruled' THEN 1 ELSE 0 END) AS overruled, SUM(CASE WHEN f.status = 'resolved' THEN 1 ELSE 0 END) AS resolved, SUM(CASE WHEN f.status = 'open' THEN 1 ELSE 0 END) AS open_cnt, SUM(CASE WHEN f.status = 'upheld' THEN 1 ELSE 0 END) AS upheld FROM findings f JOIN cases c ON c.case_id = f.case_id WHERE f.rubric_id IS NOT NULL AND f.rubric_id != '' AND julianday(c.updated_at) >= julianday(?) GROUP BY f.rubric_id ORDER BY total DESC, f.rubric_id ASC"
      : "SELECT rubric_id, COUNT(*) AS total, SUM(CASE WHEN status = 'overruled' THEN 1 ELSE 0 END) AS overruled, SUM(CASE WHEN status = 'resolved' THEN 1 ELSE 0 END) AS resolved, SUM(CASE WHEN status = 'open' THEN 1 ELSE 0 END) AS open_cnt, SUM(CASE WHEN status = 'upheld' THEN 1 ELSE 0 END) AS upheld FROM findings WHERE rubric_id IS NOT NULL AND rubric_id != '' GROUP BY rubric_id ORDER BY total DESC, rubric_id ASC";
    const rows = sinceIso ? this.allRows(sql, sinceIso) : this.allRows(sql);
    return rows.map((r) => {
      const total = Number(r["total"] ?? 0);
      const overruled = Number(r["overruled"] ?? 0);
      return {
        rubricId: String(r["rubric_id"]),
        total,
        overruled,
        resolved: Number(r["resolved"] ?? 0),
        open: Number(r["open_cnt"] ?? 0),
        upheld: Number(r["upheld"] ?? 0),
        effectiveFalsePositiveRate: total > 0 ? overruled / total : 0,
      };
    });
  }

  listDistinctWorktreesForRepo(repo: string): readonly string[] {
    return this.allRows("SELECT DISTINCT worktree_path FROM cases WHERE repo = ?", repo)
      .map((r) => String(r["worktree_path"]))
      .filter(Boolean);
  }

  listRubricStatsForCases(caseIds: readonly string[]): readonly RubricStatsRecord[] {
    if (caseIds.length === 0) return [];
    const byRubric = new Map<string, { total: number; overruled: number; resolved: number; open: number; upheld: number }>();
    const chunkSize = 400;
    for (let i = 0; i < caseIds.length; i += chunkSize) {
      const chunk = caseIds.slice(i, i + chunkSize);
      const placeholders = chunk.map(() => "?").join(",");
      const rows = this.allRows(
        `SELECT rubric_id, COUNT(*) AS total, SUM(CASE WHEN status = 'overruled' THEN 1 ELSE 0 END) AS overruled, SUM(CASE WHEN status = 'resolved' THEN 1 ELSE 0 END) AS resolved, SUM(CASE WHEN status = 'open' THEN 1 ELSE 0 END) AS open_cnt, SUM(CASE WHEN status = 'upheld' THEN 1 ELSE 0 END) AS upheld FROM findings WHERE case_id IN (${placeholders}) AND rubric_id IS NOT NULL AND rubric_id != '' GROUP BY rubric_id`,
        ...chunk,
      );
      for (const r of rows) {
        const rid = String(r["rubric_id"]);
        const cur = byRubric.get(rid) ?? { total: 0, overruled: 0, resolved: 0, open: 0, upheld: 0 };
        cur.total += Number(r["total"] ?? 0);
        cur.overruled += Number(r["overruled"] ?? 0);
        cur.resolved += Number(r["resolved"] ?? 0);
        cur.open += Number(r["open_cnt"] ?? 0);
        cur.upheld += Number(r["upheld"] ?? 0);
        byRubric.set(rid, cur);
      }
    }
    return [...byRubric.entries()]
      .map(([rubricId, s]) => ({
        rubricId,
        ...s,
        effectiveFalsePositiveRate: s.total > 0 ? s.overruled / s.total : 0,
      }))
      .sort((a, b) => b.total - a.total || a.rubricId.localeCompare(b.rubricId));
  }

  readReviewerCasesHistory(filter: { readonly sinceIso: string; readonly repo?: string | null; readonly limit?: number }) {
    this.db.exec("BEGIN");
    try {
      const clauses = ["role = 'reviewer'", "kind = 'review'", "julianday(updated_at) >= julianday(?)"];
      const params: (string | number)[] = [filter.sinceIso];
      if (filter.repo) { clauses.push("repo = ?"); params.push(filter.repo); }
      const limitSql = filter.limit ? ` LIMIT ${Math.max(1, Math.floor(filter.limit))}` : "";
      const entries = this.allRows(
        `SELECT * FROM cases WHERE ${clauses.join(" AND ")} ORDER BY updated_at DESC, rowid DESC${limitSql}`,
        ...params,
      ).map((r) => ({ c: mapCaseRow(r), rounds: [] as RoundRecord[], findings: [] as FindingRecord[] }));
      if (entries.length > 0) {
        const byId = new Map(entries.map((e) => [e.c.caseId, e]));
        const ids = [...byId.keys()];
        const chunkSize = 400;
        for (let i = 0; i < ids.length; i += chunkSize) {
          const chunk = ids.slice(i, i + chunkSize);
          const inSql = `WHERE case_id IN (${chunk.map(() => "?").join(",")})`;
          for (const row of this.allRows(`SELECT * FROM rounds ${inSql} ORDER BY case_id, round`, ...chunk)) {
            const round = mapRoundRow(row);
            byId.get(round.caseId)?.rounds.push(round);
          }
          for (const row of this.allRows(`SELECT * FROM findings ${inSql} ORDER BY case_id, finding_id`, ...chunk)) {
            const finding = mapFindingRow(row);
            byId.get(finding.caseId)?.findings.push(finding);
          }
        }
      }
      this.db.exec("COMMIT");
      return entries;
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }
  }

  getSetting(key: string): string | null { const row = this.getRow("SELECT value FROM settings WHERE key = ?", key); return typeof row?.["value"] === "string" ? row["value"] : null; }
  setSetting(key: string, value: string): void { this.db.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value); }
  grantDelegationLease(r: DelegationLeaseRecord): void {
    this.db.prepare(
      "INSERT INTO delegation_leases (lease_id, scope_type, repo, max_decisions, used_decisions, granted_at, expires_at, revoked_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?) " +
      "ON CONFLICT(lease_id) DO UPDATE SET scope_type=excluded.scope_type, repo=excluded.repo, max_decisions=excluded.max_decisions, used_decisions=excluded.used_decisions, expires_at=excluded.expires_at, revoked_at=excluded.revoked_at",
    ).run(r.leaseId, r.scopeType, r.repo, r.maxDecisions, r.usedDecisions, r.grantedAt, r.expiresAt, r.revokedAt);
  }

  getActiveDelegationLease(nowIso: string, repo?: string | null): DelegationLeaseRecord | null {
    const rows = this.allRows(
      "SELECT * FROM delegation_leases WHERE revoked_at IS NULL AND expires_at > ? ORDER BY granted_at DESC, rowid DESC",
      nowIso,
    ).map(mapLeaseRow);
    if (repo) {
      const repoMatch = rows.find((l) => l.scopeType === "repo" && l.repo === repo);
      if (repoMatch) return repoMatch;
    }
    return rows.find((l) => l.scopeType === "global") ?? (!repo ? (rows[0] ?? null) : null);
  }

  revokeActiveDelegationLeases(nowIso: string, repo?: string | null): number {
    const stmt = repo
      ? this.db.prepare("UPDATE delegation_leases SET revoked_at = ? WHERE revoked_at IS NULL AND expires_at > ? AND (scope_type = 'global' OR repo = ?)")
      : this.db.prepare("UPDATE delegation_leases SET revoked_at = ? WHERE revoked_at IS NULL AND expires_at > ?");
    const res = repo ? stmt.run(nowIso, nowIso, repo) : stmt.run(nowIso, nowIso);
    return Number(res.changes ?? 0);
  }

  incrementDelegationLeaseUsed(leaseId: string): DelegationLeaseRecord | null {
    this.db.prepare("UPDATE delegation_leases SET used_decisions = used_decisions + 1 WHERE lease_id = ?").run(leaseId);
    const row = this.getRow("SELECT * FROM delegation_leases WHERE lease_id = ?", leaseId);
    return row ? mapLeaseRow(row) : null;
  }

  settleDelegatedDecisionAtomically(input: {
    readonly leaseId: string | null;
    readonly nowIso: string;
    readonly caseRecord: CaseRecord;
    readonly decisionRecord: DelegationDecisionRecord;
  }): { readonly settled: true; readonly lease: DelegationLeaseRecord | null } | { readonly settled: false; readonly reason: string } {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      if (this.getSetting("paused") === "1") {
        this.upsertCase({ ...input.caseRecord, status: "human", updatedAt: input.nowIso });
        this.db.exec("COMMIT");
        return { settled: false, reason: "owlgate dispatches were paused before decision settlement." };
      }
      let lease: DelegationLeaseRecord | null = null;
      if (input.leaseId) {
        const res = this.db.prepare(
          "UPDATE delegation_leases SET used_decisions = used_decisions + 1 " +
          "WHERE lease_id = ? AND revoked_at IS NULL AND expires_at > ? AND used_decisions < max_decisions",
        ).run(input.leaseId, input.nowIso);
        if (Number(res.changes ?? 0) !== 1) {
          const curRow = this.getRow("SELECT * FROM delegation_leases WHERE lease_id = ?", input.leaseId);
          const cur = curRow ? mapLeaseRow(curRow) : null;
          const reason = !cur
            ? `Delegation lease "${input.leaseId}" no longer exists.`
            : cur.revokedAt !== null
              ? `Delegation lease "${input.leaseId}" was revoked before Oracle returned.`
              : cur.expiresAt <= input.nowIso
                ? `Delegation lease "${input.leaseId}" expired before Oracle returned.`
                : `Delegation lease "${input.leaseId}" budget was exhausted (${cur.usedDecisions}/${cur.maxDecisions}) by a concurrent decision.`;
          this.upsertCase({ ...input.caseRecord, status: "human", updatedAt: input.nowIso });
          this.db.exec("COMMIT");
          return { settled: false, reason };
        }
        const row = this.getRow("SELECT * FROM delegation_leases WHERE lease_id = ?", input.leaseId);
        lease = row ? mapLeaseRow(row) : null;
      }
      this.upsertCase({ ...input.caseRecord, status: "decided", updatedAt: input.nowIso });
      this.upsertDelegationDecision(input.decisionRecord);
      this.db.exec("COMMIT");
      return { settled: true, lease };
    } catch (err) {
      try { this.db.exec("ROLLBACK"); } catch {}
      throw err;
    }
  }

  upsertDelegationDecision(r: DelegationDecisionRecord): void {
    this.db.prepare(
      "INSERT INTO delegation_decisions (case_id, lease_id, route, option_id, confidence, rationale, compensation_json, review_status, reviewed_at, created_at) " +
      "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(case_id) DO UPDATE SET lease_id=excluded.lease_id, route=excluded.route, option_id=excluded.option_id, " +
      "confidence=excluded.confidence, rationale=excluded.rationale, compensation_json=excluded.compensation_json, review_status=excluded.review_status, reviewed_at=excluded.reviewed_at",
    ).run(r.caseId, r.leaseId, r.route, r.optionId, r.confidence, r.rationale, r.compensationJson, r.reviewStatus, r.reviewedAt, r.createdAt);
  }

  getDelegationDecision(caseId: string): DelegationDecisionRecord | null {
    const row = this.getRow("SELECT * FROM delegation_decisions WHERE case_id = ?", caseId);
    return row ? mapDecisionRow(row) : null;
  }

  listDelegationDecisions(filter: { readonly sinceIso?: string; readonly reviewStatus?: DelegationReviewStatus; readonly limit?: number } = {}): readonly DelegationDecisionRecord[] {
    const clauses: string[] = [], params: string[] = [];
    if (filter.sinceIso) { clauses.push("julianday(created_at) >= julianday(?)"); params.push(filter.sinceIso); }
    if (filter.reviewStatus) { clauses.push("review_status = ?"); params.push(filter.reviewStatus); }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    const limit = filter.limit ? `LIMIT ${Math.max(1, Math.floor(filter.limit))}` : "";
    return this.allRows(`SELECT * FROM delegation_decisions ${where} ORDER BY created_at DESC, rowid DESC ${limit}`, ...params).map(mapDecisionRow);
  }

  updateDelegationDecisionReview(caseId: string, status: DelegationReviewStatus, reviewedAt: string): DelegationDecisionRecord | null {
    this.db.prepare("UPDATE delegation_decisions SET review_status = ?, reviewed_at = ? WHERE case_id = ?").run(status, reviewedAt, caseId);
    return this.getDelegationDecision(caseId);
  }

  deleteSetting(key: string): void { this.db.prepare("DELETE FROM settings WHERE key = ?").run(key); }
  listSettingsByPrefix(prefix: string): readonly { readonly key: string; readonly value: string }[] {
    const escaped = prefix.replace(/[\\%_]/g, "\\$&");
    return this.allRows("SELECT key, value FROM settings WHERE key LIKE ? ESCAPE '\\' ORDER BY key ASC", `${escaped}%`)
      .filter((r): r is { key: string; value: string } => typeof r["key"] === "string" && typeof r["value"] === "string")
      .map((r) => ({ key: r.key, value: r.value }));
  }
  close(): void {
    process.off("exit", this.finishOwnedRounds);
    try { this.finishOwnedRounds(); } finally { this.db.close(); }
  }
}
