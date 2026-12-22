import { createHash } from "node:crypto";
import { mkdirSync } from "node:fs";
import { homedir, hostname } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { encodeRoundResult, INTERRUPTED_SUFFIX } from "../../kernel/round-outcome.js";
import { normalizeWorktreePath } from "../fs/path.js";
import type {
  CaseFilter, CaseKind, CaseRecord, CaseRole, CaseStatus, DelegationDecisionRecord, DelegationLeaseRecord,
  DelegationLeaseScope, DelegationReviewStatus, FindingRecord, FindingSeverity, FindingStatus, RoundRecord,
  RoundTrigger, RubricStatsRecord, StorePort,
} from "../../ports/store.js";
import {
  queryReportActivity, queryReportCompletedSuccessRounds, queryReportDecisionCases, queryReportPriorVerdicts,
  queryReportRounds, queryReportWatchpoints, queryReviewerCasesHistory, queryRubricStats, queryRubricStatsForCases,
  settleDelegatedDecisionTx, type SqlQueryRunner,
} from "./report-queries.js";

export const defaultV1StateDir = (env: Readonly<Record<string, string | undefined>> = process.env): string =>
  env["OWLGATE_STATE_DIR"]?.trim() || join(homedir(), ".local", "state", "owlgate");

export const defaultV1DbPath = (env: Readonly<Record<string, string | undefined>> = process.env): string =>
  env["OWLGATE_V1_DB_PATH"]?.trim() || join(defaultV1StateDir(env), "owlgate.v1.sqlite");

export function resolveV1StateDir(ctx: { readonly stateDir?: string | undefined; readonly v1DbPath?: string | undefined; readonly env?: Readonly<Record<string, string | undefined>> | undefined }): string {
  const env = ctx.env ?? process.env;
  if (ctx.stateDir) return ctx.stateDir;
  if (env["OWLGATE_STATE_DIR"]?.trim()) return env["OWLGATE_STATE_DIR"].trim();
  const db = ctx.v1DbPath?.trim();
  return db && db !== ":memory:" && db !== env["OWLGATE_V1_DB_PATH"]?.trim() ? dirname(db) : defaultV1StateDir(env);
}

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

export type RowObj = Record<string, unknown>;
export const optStr = (r: RowObj, k: string): string | null => (r[k] == null ? null : String(r[k]));
export const optNum = (r: RowObj, k: string): number | null => (r[k] == null ? null : Number(r[k]));

export const mapCaseRow = (r: RowObj): CaseRecord => ({
  caseId: String(r["case_id"]), role: r["role"] as CaseRole, kind: r["kind"] as CaseKind, repo: String(r["repo"]),
  branch: optStr(r, "branch"), worktreePath: String(r["worktree_path"]), status: r["status"] as CaseStatus,
  round: Number(r["round"]), baseSha: optStr(r, "base_sha"), lastReviewedSha: optStr(r, "last_reviewed_sha"),
  planPath: optStr(r, "plan_path"), planHash: optStr(r, "plan_hash"), createdAt: String(r["created_at"]), updatedAt: String(r["updated_at"]),
});

export const mapRoundRow = (r: RowObj): RoundRecord => ({
  caseId: String(r["case_id"]), round: Number(r["round"]), headSha: optStr(r, "head_sha"), trigger: r["trigger"] as RoundTrigger,
  ruleIndex: optNum(r, "rule_index"), reason: String(r["reason"]), agent: optStr(r, "agent"), model: optStr(r, "model"),
  effort: optStr(r, "effort"), family: optStr(r, "family"), cliVersion: optStr(r, "cli_version"), promptHash: optStr(r, "prompt_hash"),
  orcaRunId: optStr(r, "orca_run_id"), orcaTaskId: optStr(r, "orca_task_id"), orcaDispatchId: optStr(r, "orca_dispatch_id"),
  terminalHandle: optStr(r, "terminal_handle"), sessionId: optStr(r, "session_id"), result: optStr(r, "result"),
  startedAt: String(r["started_at"]), endedAt: optStr(r, "ended_at"),
});

export const mapFindingRow = (r: RowObj): FindingRecord => ({
  caseId: String(r["case_id"]), findingId: String(r["finding_id"]), firstRound: Number(r["first_round"]), lastRound: Number(r["last_round"]),
  severity: r["severity"] as FindingSeverity, file: optStr(r, "file"), line: optNum(r, "line"), claim: String(r["claim"]),
  acceptanceCriteria: optStr(r, "acceptance_criteria"), rubricId: optStr(r, "rubric_id"), status: r["status"] as FindingStatus,
  dispute: optStr(r, "dispute"), rulingReason: optStr(r, "ruling_reason"),
});

export const mapLeaseRow = (r: RowObj): DelegationLeaseRecord => ({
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

export interface SqliteV1StoreOptions { readonly readOnly?: boolean; }
export interface RecoveredInterruptedRound {
  readonly caseId: string;
  readonly round: number;
  readonly orcaDispatchId: string | null;
  readonly terminalHandle: string | null;
}

export interface CaseChange {
  /** The row the caller last read or wrote. Null means the case must not exist yet. */
  readonly expected: CaseRecord | null;
  readonly next: CaseRecord;
  readonly round?: RoundRecord;
  readonly findings?: readonly FindingRecord[];
}

export class SqliteV1Store implements StorePort {
  private static readonly MAX_STMT_CACHE = 64;
  readonly db: DatabaseSync;
  private readonly stmtCache = new Map<string, ReturnType<DatabaseSync["prepare"]>>();
  private readonly queryRunner: SqlQueryRunner;

  constructor(dbPath: string = defaultV1DbPath(), options?: SqliteV1StoreOptions) {
    if (options?.readOnly) {
      this.db = new DatabaseSync(dbPath, { readOnly: true });
      try { this.db.exec("PRAGMA busy_timeout = 5000;"); } catch {}
    } else {
      if (dbPath !== ":memory:") mkdirSync(dirname(dbPath), { recursive: true });
      this.db = new DatabaseSync(dbPath);
      this.db.exec("PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON;");
      const readPragmaInt = (name: string) => Number((this.db.prepare(`PRAGMA ${name}`).get() as RowObj | undefined)?.[name] ?? 0);
      const curUserVer = readPragmaInt("user_version"), curSchemaVer = readPragmaInt("schema_version");
      if (curUserVer === 0 || curUserVer !== computeSchemaUserVersion(curSchemaVer)) {
        this.db.exec(SCHEMA_SQL);
        for (const [t, c, d] of LEGACY_COLUMNS) this.ensureColumn(t, c, d);
        this.db.exec(`PRAGMA user_version = ${computeSchemaUserVersion(readPragmaInt("schema_version"))};`);
      }
    }
    this.queryRunner = {
      exec: (sql) => this.db.exec(sql), getCached: (sql, ...p) => this.getRow(sql, ...p),
      allCached: (sql, ...p) => this.allRows(sql, ...p), runCached: (sql, ...p) => this.runCached(sql, ...p),
      allDirect: (sql, ...p) => this.db.prepare(sql).all(...p) as RowObj[],
    };
  }

  private ensureColumn(table: "rounds" | "findings", column: string, definition: string): void {
    const cols = this.db.prepare(`PRAGMA table_info(${table})`).all() as RowObj[];
    if (cols.some((c) => String(c["name"]) === column)) return;
    try { this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition};`); }
    catch (err) { if (!/duplicate column name/i.test(err instanceof Error ? err.message : String(err))) throw err; }
  }

  private prepareCached(sql: string): ReturnType<DatabaseSync["prepare"]> {
    const hit = this.stmtCache.get(sql);
    if (hit) return hit;
    if (this.stmtCache.size >= SqliteV1Store.MAX_STMT_CACHE) { const k = this.stmtCache.keys().next().value; if (k !== undefined) this.stmtCache.delete(k); }
    const stmt = this.db.prepare(sql);
    this.stmtCache.set(sql, stmt);
    return stmt;
  }
  private runCached(sql: string, ...params: (string | number | null)[]) { try { return this.prepareCached(sql).run(...params); } catch (e) { this.stmtCache.delete(sql); throw e; } }
  private getRow(sql: string, ...params: (string | number | null)[]): RowObj | undefined { try { return this.prepareCached(sql).get(...params) as RowObj | undefined; } catch (e) { this.stmtCache.delete(sql); throw e; } }
  private allRows(sql: string, ...params: (string | number | null)[]): RowObj[] { try { return this.prepareCached(sql).all(...params) as RowObj[]; } catch (e) { this.stmtCache.delete(sql); throw e; } }

  private readonly ownedRounds = new Map<string, string>();
  private readonly finishOwnedRounds = () => {
    for (const [key, value] of this.ownedRounds) this.finishOwner(key, value);
    this.ownedRounds.clear();
  };

  private finishOwner(key: string, value: string): RecoveredInterruptedRound | null {
    const { caseId, round, updatedAt, previous } = JSON.parse(value) as
      Pick<CaseRecord, "caseId" | "round" | "updatedAt"> & { previous?: CaseRecord };
    const endIso = new Date().toISOString();
    let recovered: RecoveredInterruptedRound | null = null;
    this.db.exec("BEGIN IMMEDIATE");
    try {
      if (this.getSetting(key) === value) {
        const changed = this.db.prepare("UPDATE cases SET status='error', updated_at=? WHERE case_id=? AND round=? AND status='running' AND updated_at=?")
          .run(endIso, caseId, round, updatedAt).changes;
        if (changed) {
          if (previous?.caseId === caseId && previous.round === round - 1 &&
              ((previous.kind === "review" && previous.status === "block") || (previous.kind === "plan" && previous.status === "revise"))) {
            this.upsertCase({ ...previous, updatedAt: endIso });
          }
          this.db.prepare("UPDATE rounds SET ended_at=?, reason=reason || ? WHERE case_id=? AND round=? AND ended_at IS NULL AND result IS NULL")
            .run(endIso, INTERRUPTED_SUFFIX, caseId, round);
          const roundRow = this.db.prepare("SELECT orca_dispatch_id, terminal_handle FROM rounds WHERE case_id=? AND round=?")
            .get(caseId, round) as RowObj | undefined;
          recovered = {
            caseId,
            round,
            orcaDispatchId: roundRow ? optStr(roundRow, "orca_dispatch_id") : null,
            terminalHandle: roundRow ? optStr(roundRow, "terminal_handle") : null,
          };
        }
        this.deleteSetting(key);
      }
      this.db.exec("COMMIT");
      return recovered;
    } catch (error) { this.db.exec("ROLLBACK"); throw error; }
  }

  recordWorkerCheck(caseId: string, round: number, at: number): void {
    const key = "round-owner:" + caseId, previous = this.ownedRounds.get(key);
    if (!previous) return;
    const owner = JSON.parse(previous);
    if (owner.round !== round || at - (owner.confirmedAt ?? 0) < 60_000) return;
    const value = JSON.stringify({ ...owner, confirmedAt: at });
    if (this.runCached("UPDATE settings SET value=? WHERE key=? AND value=?", value, key, previous).changes)
      this.ownedRounds.set(key, value);
  }

  unconfirmedSince(c: CaseRecord, now = Date.now()): string | undefined {
    if (c.status !== "running") return undefined;
    let last = Date.parse(c.updatedAt);
    try {
      const owner = JSON.parse(this.getSetting("round-owner:" + c.caseId) ?? "{}");
      if (owner.caseId === c.caseId && owner.round === c.round && owner.updatedAt === c.updatedAt &&
          Number.isFinite(owner.confirmedAt) && owner.confirmedAt <= now) last = Math.max(last, owner.confirmedAt);
    } catch {}
    return now - last >= 180_000 ? new Date(last).toISOString() : undefined;
  }

  recoverInterruptedCases(): readonly RecoveredInterruptedRound[] {
    const prefix = "round-owner:", host = hostname();
    const recovered: RecoveredInterruptedRound[] = [];
    for (const { key, value } of this.listSettingsByPrefix(prefix)) {
      let owner: { host?: string; pid?: number; caseId?: string; round?: number; updatedAt?: string };
      try { owner = JSON.parse(value) as typeof owner; } catch { continue; }
      if (owner?.host !== host || !Number.isSafeInteger(owner.pid) || !(owner.pid! > 0) ||
          key !== prefix + owner.caseId || typeof owner.updatedAt !== "string" || !Number.isInteger(owner.round)) continue;
      try { process.kill(owner.pid!, 0); }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ESRCH") {
          const item = this.finishOwner(key, value);
          if (item) recovered.push(item);
        }
      }
    }
    return recovered;
  }

  beginRunningCase(record: CaseRecord, opts?: { readonly agent?: string | null }): string | undefined {
    const { caseId, round, updatedAt } = record;
    const key = "round-owner:" + caseId;
    const agentKey = opts?.agent?.trim().toLowerCase() || null;
    let value: string;
    this.db.exec("BEGIN IMMEDIATE");
    try {
      if (record.kind === "plan" && record.planPath) {
        const path = normalizeWorktreePath(record.planPath);
        const active = this.listCases({ kind: "plan", repo: record.repo, worktreePath: record.worktreePath, status: "running" })
          .find(c => c.branch === record.branch && c.planPath && normalizeWorktreePath(c.planPath) === path);
        if (active) {
          this.db.exec("COMMIT");
          return active.caseId;
        }
      }
      const previous = round > 1 ? this.getCase(caseId) : null;
      value = JSON.stringify({ caseId, round, updatedAt, host: hostname(), pid: process.pid, ...(agentKey ? { agent: agentKey } : {}), previous });
      this.upsertCase(record);
      this.setSetting(key, value);
      this.db.exec("COMMIT");
    } catch (error) { this.db.exec("ROLLBACK"); throw error; }
    if (!this.ownedRounds.size) process.once("exit", this.finishOwnedRounds);
    this.ownedRounds.set(key, value);
    return undefined;
  }

  countActiveRunningAgents(freshCutoffIso: string, excludeCaseId?: string): ReadonlyMap<string, number> {
    const rows = this.allRows(
      "SELECT c.case_id, r.agent AS round_agent, s.value AS owner_json " +
      "FROM cases c LEFT JOIN rounds r ON r.case_id = c.case_id AND r.round = c.round " +
      "LEFT JOIN settings s ON s.key = ('round-owner:' || c.case_id) " +
      "WHERE c.status = 'running' AND julianday(c.updated_at) >= julianday(?)",
      freshCutoffIso,
    );
    const counts = new Map<string, number>();
    for (const row of rows) {
      const cid = optStr(row, "case_id");
      if (!cid || (excludeCaseId && cid === excludeCaseId)) continue;
      let agent = optStr(row, "round_agent")?.trim().toLowerCase() || null;
      if (!agent) {
        const raw = optStr(row, "owner_json");
        if (raw) {
          try {
            const parsed = JSON.parse(raw) as { agent?: unknown };
            if (typeof parsed.agent === "string" && parsed.agent.trim()) agent = parsed.agent.trim().toLowerCase();
          } catch {}
        }
      }
      if (agent) counts.set(agent, (counts.get(agent) ?? 0) + 1);
    }
    return counts;
  }

  tryBeginRunningCaseWithSlot(
    record: CaseRecord,
    opts: { readonly agent: string; readonly maxConcurrentPerAgent: number; readonly freshCutoffIso: string; readonly observed?: CaseRecord | null },
  ): { readonly acquired: true } | { readonly acquired: false; readonly activeCount: number; readonly limit: number; readonly busyCaseId?: string; readonly changedCaseId?: string } {
    const { caseId, round, updatedAt } = record;
    const key = "round-owner:" + caseId;
    const agentKey = opts.agent.trim().toLowerCase();
    const limit = Math.max(1, Math.floor(opts.maxConcurrentPerAgent));
    let value: string;
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const activeCount = this.countActiveRunningAgents(opts.freshCutoffIso, caseId).get(agentKey) ?? 0;
      if (record.kind === "review" && record.repo && record.branch && record.worktreePath) {
        const busy = this.findLatestCase({ kind: "review", repo: record.repo, branch: record.branch,
          worktreePath: record.worktreePath, status: "running", sinceIso: opts.freshCutoffIso });
        if (busy) {
          this.db.exec("COMMIT");
          return { acquired: false, activeCount, limit, busyCaseId: busy.caseId };
        }
        if (opts.observed !== undefined) {
          const latest = this.findLatestCase({ kind: "review", repo: record.repo, branch: record.branch, worktreePath: record.worktreePath });
          if (latest && (latest.caseId !== opts.observed?.caseId || latest.round !== opts.observed.round ||
              latest.status !== opts.observed.status || latest.updatedAt !== opts.observed.updatedAt)) {
            this.db.exec("COMMIT");
            return { acquired: false, activeCount, limit, changedCaseId: latest.caseId };
          }
        }
      }
      if (activeCount >= limit) {
        this.db.exec("COMMIT");
        return { acquired: false, activeCount, limit };
      }
      const previous = round > 1 ? this.getCase(caseId) : null;
      value = JSON.stringify({ caseId, round, updatedAt, host: hostname(), pid: process.pid, agent: agentKey, previous });
      this.upsertCase(record);
      this.setSetting(key, value);
      this.db.exec("COMMIT");
    } catch (error) { this.db.exec("ROLLBACK"); throw error; }
    if (!this.ownedRounds.size) process.once("exit", this.finishOwnedRounds);
    this.ownedRounds.set(key, value);
    return { acquired: true };
  }

  upsertCase(r: CaseRecord): void {
    this.runCached(
      "INSERT INTO cases (case_id, role, kind, repo, branch, worktree_path, status, round, base_sha, last_reviewed_sha, plan_path, plan_hash, created_at, updated_at) " +
      "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(case_id) DO UPDATE SET role=excluded.role, kind=excluded.kind, repo=excluded.repo, " +
      "branch=excluded.branch, worktree_path=excluded.worktree_path, status=excluded.status, round=excluded.round, base_sha=excluded.base_sha, " +
      "last_reviewed_sha=excluded.last_reviewed_sha, plan_path=excluded.plan_path, plan_hash=excluded.plan_hash, updated_at=excluded.updated_at",
      r.caseId, r.role, r.kind, r.repo, r.branch, normalizeWorktreePath(r.worktreePath), r.status, r.round, r.baseSha, r.lastReviewedSha, r.planPath, r.planHash, r.createdAt, r.updatedAt,
    );
  }

  /** True while the stored case is still the one the caller last read or wrote. */
  isCaseUnchanged(expected: CaseRecord): boolean {
    const current = this.getCase(expected.caseId);
    return Boolean(current && current.round === expected.round && current.status === expected.status && current.updatedAt === expected.updatedAt);
  }

  /**
   * The one way for a command to change a case (ADR-0022). The case, its round and its findings are written
   * together, and only if no other process has moved the case on since `expected`. Returns false if it has.
   * Any process may call it, and repeating a call that was already saved changes nothing and returns true.
   */
  commitCase({ expected, next, round, findings = [] }: CaseChange): boolean {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const unchanged = expected ? this.isCaseUnchanged(expected) : !this.getCase(next.caseId);
      if (unchanged) {
        this.upsertCase(next);
        if (round) this.upsertRound(round);
        for (const finding of findings) this.upsertFinding(finding);
      }
      const saved = unchanged || this.isCaseUnchanged(next);
      this.db.exec("COMMIT");
      return saved;
    } catch (error) { this.db.exec("ROLLBACK"); throw error; }
  }

  /** Closes a round that will never get a result. Leaves a round that ended, or that another run started, alone. */
  closeRound(round: Pick<RoundRecord, "caseId" | "round" | "startedAt">, note: string): void {
    this.runCached("UPDATE rounds SET ended_at=?, reason=reason || ? WHERE case_id=? AND round=? AND started_at=? AND ended_at IS NULL",
      new Date().toISOString(), note, round.caseId, round.round, round.startedAt);
  }

  recordDispute(caseId: string, findingId: string, reason: string): void {
    this.runCached("UPDATE findings SET dispute=? WHERE case_id=? AND finding_id=?", reason, caseId, findingId);
  }

  getCase(caseId: string): CaseRecord | null { const row = this.getRow("SELECT * FROM cases WHERE case_id = ?", caseId); return row ? mapCaseRow(row) : null; }
  findLatestCase(filter: CaseFilter): CaseRecord | null { return this.listCases({ ...filter, limit: 1 })[0] ?? null; }

  listCases(filter: CaseFilter = {}): readonly CaseRecord[] {
    const clauses: string[] = [], params: (string | number)[] = [];
    for (const [clause, val] of [
      ["role = ?", filter.role], ["kind = ?", filter.kind], ["repo = ?", filter.repo], ["branch = ?", filter.branch],
      ["worktree_path = ?", filter.worktreePath ? normalizeWorktreePath(filter.worktreePath) : undefined],
      ["status = ?", filter.status], ["julianday(updated_at) >= julianday(?)", filter.sinceIso],
    ] as const) if (val) { clauses.push(clause); params.push(val); }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    const orderCol = filter.sinceIso ? "julianday(updated_at)" : "updated_at";
    const limit = filter.limit ? "LIMIT ?" : "";
    if (filter.limit) params.push(Math.max(1, Math.floor(filter.limit)));
    return this.allRows(`SELECT * FROM cases ${where} ORDER BY ${orderCol} DESC, rowid DESC ${limit}`, ...params).map(mapCaseRow);
  }

  readStatusHistory(repo?: string | null) {
    return this.readStatusWindow(repo, 100).entries;
  }

  readStatusWindow(repo: string | null | undefined, limit: number | "all") {
    this.db.exec("BEGIN");
    try {
      const sql = `SELECT * FROM cases ${repo ? "WHERE repo = ?" : ""} ORDER BY updated_at DESC, rowid DESC LIMIT ?`;
      const rows = this.db.prepare(sql).all(...(repo ? [repo] : []), limit === "all" ? -1 : limit + 1) as RowObj[];
      const hasMore = limit !== "all" && rows.length > limit;
      if (hasMore) rows.pop();
      const entries = rows.map(r => {
        const c = mapCaseRow(r), unconfirmedSince = this.unconfirmedSince(c);
        return { c: unconfirmedSince ? { ...c, unconfirmedSince } : c, rounds: [] as RoundRecord[], findings: [] as FindingRecord[] };
      });
      const batchSize = 500;
      for (let offset = 0; offset < entries.length; offset += batchSize) {
        const byId = new Map(entries.slice(offset, offset + batchSize).map((entry) => [entry.c.caseId, entry]));
        const ids = [...byId.keys()];
        const filter = `WHERE case_id IN (${ids.map(() => "?").join(",")})`;
        for (const row of this.db.prepare(`SELECT * FROM rounds ${filter} ORDER BY case_id, round`).all(...ids) as RowObj[]) { const round = mapRoundRow(row); byId.get(round.caseId)!.rounds.push(round); }
        for (const row of this.db.prepare(`SELECT * FROM findings ${filter} ORDER BY case_id, finding_id`).all(...ids) as RowObj[]) { const finding = mapFindingRow(row); byId.get(finding.caseId)!.findings.push(finding); }
      }
      this.db.exec("COMMIT");
      return { entries, hasMore };
    } catch (error) { this.db.exec("ROLLBACK"); throw error; }
  }

  findByShaOrCaseId(ref: string) {
    const direct = this.getCase(ref);
    if (direct) return { caseRecord: direct, round: this.listRounds(ref).at(-1) ?? null };
    const match = this.findByCommit(ref);
    return match === "ambiguous" ? null : match;
  }

  findByCommit(ref: string, repo?: string): { caseRecord: CaseRecord; round: RoundRecord | null } | "ambiguous" | null {
    if (!/^[a-f0-9]{4,64}$/i.test(ref)) return null;
    const lo = ref.toLowerCase(), hi = `${lo}\uffff`;
    const scope = repo ? " AND c.repo = ?" : "";
    const params = repo ? [lo, hi, repo] : [lo, hi];
    const matches = this.allRows(`
      WITH candidates AS (
        SELECT c.case_id, c.role, r.round, r.head_sha AS sha, r.started_at AS ts
        FROM rounds r JOIN cases c ON c.case_id = r.case_id WHERE lower(r.head_sha) >= ? AND lower(r.head_sha) < ?${scope}
        UNION ALL
        SELECT c.case_id, c.role, NULL, c.last_reviewed_sha, c.updated_at
        FROM cases c WHERE lower(c.last_reviewed_sha) >= ? AND lower(c.last_reviewed_sha) < ?${scope}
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

  pinInterruptedDigest(r: RoundRecord, digest: string): void {
    this.runCached("UPDATE rounds SET result=? WHERE case_id=? AND round=1 AND started_at=? AND orca_dispatch_id=? AND result IS NULL AND ended_at IS NOT NULL AND reason=?",
      encodeRoundResult({ interrupted_digest: digest }), r.caseId, r.startedAt, r.orcaDispatchId, r.reason + INTERRUPTED_SUFFIX);
  }

  recordPublishTime(caseId: string, round: number, duration: number): void {
    this.runCached("UPDATE rounds SET result=json_set(result,'$.timing_ms.publish',?) WHERE case_id=? AND round=? AND json_valid(result) AND json_type(result,'$.timing_ms')='object'", duration, caseId, round);
  }

  upsertRound(r: RoundRecord): void {
    this.runCached(
      "INSERT INTO rounds (case_id, round, head_sha, trigger, rule_index, reason, agent, model, effort, family, cli_version, prompt_hash, orca_run_id, orca_task_id, orca_dispatch_id, terminal_handle, session_id, result, started_at, ended_at) " +
      "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(case_id, round) DO UPDATE SET head_sha=excluded.head_sha, trigger=excluded.trigger, rule_index=excluded.rule_index, reason=excluded.reason, " +
      "agent=excluded.agent, model=excluded.model, effort=excluded.effort, family=excluded.family, cli_version=COALESCE(excluded.cli_version, rounds.cli_version), prompt_hash=COALESCE(excluded.prompt_hash, rounds.prompt_hash), " +
      "orca_run_id=excluded.orca_run_id, orca_task_id=excluded.orca_task_id, orca_dispatch_id=excluded.orca_dispatch_id, terminal_handle=excluded.terminal_handle, session_id=excluded.session_id, result=excluded.result, started_at=excluded.started_at, ended_at=excluded.ended_at",
      r.caseId, r.round, r.headSha, r.trigger, r.ruleIndex, r.reason, r.agent, r.model, r.effort, r.family, r.cliVersion ?? null, r.promptHash ?? null, r.orcaRunId, r.orcaTaskId, r.orcaDispatchId, r.terminalHandle, r.sessionId, r.result, r.startedAt, r.endedAt,
    );
  }

  getRound(caseId: string, round: number): RoundRecord | null { const row = this.getRow("SELECT * FROM rounds WHERE case_id = ? AND round = ?", caseId, round); return row ? mapRoundRow(row) : null; }
  listRounds(caseId: string): readonly RoundRecord[] { return this.allRows("SELECT * FROM rounds WHERE case_id = ? ORDER BY round ASC", caseId).map(mapRoundRow); }
  upsertFinding(r: FindingRecord): void {
    this.runCached(
      "INSERT INTO findings (case_id, finding_id, first_round, last_round, severity, file, line, claim, acceptance_criteria, rubric_id, status, dispute, ruling_reason) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) " +
      "ON CONFLICT(case_id, finding_id) DO UPDATE SET last_round=excluded.last_round, severity=excluded.severity, file=excluded.file, line=excluded.line, claim=excluded.claim, " +
      "acceptance_criteria=COALESCE(excluded.acceptance_criteria, findings.acceptance_criteria), rubric_id=COALESCE(excluded.rubric_id, findings.rubric_id), status=excluded.status, dispute=excluded.dispute, ruling_reason=excluded.ruling_reason",
      r.caseId, r.findingId, r.firstRound, r.lastRound, r.severity, r.file, r.line, r.claim, r.acceptanceCriteria ?? null, r.rubricId ?? null, r.status, r.dispute, r.rulingReason,
    );
  }
  getFinding(caseId: string, findingId: string): FindingRecord | null { const row = this.getRow("SELECT * FROM findings WHERE case_id = ? AND finding_id = ?", caseId, findingId); return row ? mapFindingRow(row) : null; }
  listFindings(caseId: string, status?: FindingStatus): readonly FindingRecord[] {
    const rows = status ? this.allRows("SELECT * FROM findings WHERE case_id = ? AND status = ? ORDER BY finding_id ASC", caseId, status) : this.allRows("SELECT * FROM findings WHERE case_id = ? ORDER BY finding_id ASC", caseId);
    return rows.map(mapFindingRow);
  }
  reportActivity(sinceIso: string, includeSessionHistory = false) { return queryReportActivity(this.queryRunner, sinceIso, includeSessionHistory); }
  reportPriorVerdicts(sinceIso: string): ReadonlyMap<string, RoundRecord> { return queryReportPriorVerdicts(this.queryRunner, sinceIso); }
  reportRounds(sinceIso: string): ReadonlyMap<string, RoundRecord> { return queryReportRounds(this.queryRunner, sinceIso); }
  reportCompletedSuccessRounds(sinceIso: string): ReadonlyMap<string, readonly RoundRecord[]> { return queryReportCompletedSuccessRounds(this.queryRunner, sinceIso); }
  reportDecisionCases(sinceIso: string): ReadonlyMap<string, CaseRecord> { return queryReportDecisionCases(this.queryRunner, sinceIso); }
  reportWatchpoints(sinceIso: string): ReadonlyMap<string, readonly FindingRecord[]> { return queryReportWatchpoints(this.queryRunner, sinceIso); }
  listRubricStats(sinceIso?: string): readonly RubricStatsRecord[] { return queryRubricStats(this.queryRunner, sinceIso); }
  listRubricStatsForCases(caseIds: readonly string[]): readonly RubricStatsRecord[] { return queryRubricStatsForCases(this.queryRunner, caseIds); }
  readReviewerCasesHistory(filter: { readonly sinceIso: string; readonly repo?: string | null; readonly limit?: number }) { return queryReviewerCasesHistory(this.queryRunner, filter); }
  getSetting(key: string): string | null { const row = this.getRow("SELECT value FROM settings WHERE key = ?", key); return typeof row?.["value"] === "string" ? row["value"] : null; }
  setSetting(key: string, value: string): void { this.runCached("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", key, value); }
  grantDelegationLease(r: DelegationLeaseRecord): void {
    this.runCached(
      "INSERT INTO delegation_leases (lease_id, scope_type, repo, max_decisions, used_decisions, granted_at, expires_at, revoked_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?) " +
      "ON CONFLICT(lease_id) DO UPDATE SET scope_type=excluded.scope_type, repo=excluded.repo, max_decisions=excluded.max_decisions, used_decisions=excluded.used_decisions, expires_at=excluded.expires_at, revoked_at=excluded.revoked_at",
      r.leaseId, r.scopeType, r.repo, r.maxDecisions, r.usedDecisions, r.grantedAt, r.expiresAt, r.revokedAt,
    );
  }
  getActiveDelegationLease(nowIso: string, repo?: string | null): DelegationLeaseRecord | null {
    const rows = this.allRows("SELECT * FROM delegation_leases WHERE revoked_at IS NULL AND expires_at > ? ORDER BY granted_at DESC, rowid DESC", nowIso).map(mapLeaseRow);
    if (repo) { const repoMatch = rows.find((l) => l.scopeType === "repo" && l.repo === repo); if (repoMatch) return repoMatch; }
    return rows.find((l) => l.scopeType === "global") ?? null;
  }
  revokeActiveDelegationLeases(nowIso: string, repo?: string | null): number {
    const res = repo
      ? this.runCached("UPDATE delegation_leases SET revoked_at = ? WHERE revoked_at IS NULL AND expires_at > ? AND scope_type = 'repo' AND repo = ?", nowIso, nowIso, repo)
      : this.runCached("UPDATE delegation_leases SET revoked_at = ? WHERE revoked_at IS NULL AND expires_at > ?", nowIso, nowIso);
    return Number(res.changes ?? 0);
  }
  settleDelegatedDecisionAtomically(input: { readonly leaseId: string | null; readonly nowIso: string; readonly caseRecord: CaseRecord; readonly decisionRecord: DelegationDecisionRecord }): { readonly settled: true; readonly lease: DelegationLeaseRecord | null } | { readonly settled: false; readonly reason: string } {
    return settleDelegatedDecisionTx(this.queryRunner, this, input);
  }
  upsertDelegationDecision(r: DelegationDecisionRecord): void {
    this.runCached(
      "INSERT INTO delegation_decisions (case_id, lease_id, route, option_id, confidence, rationale, compensation_json, review_status, reviewed_at, created_at) " +
      "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(case_id) DO UPDATE SET lease_id=excluded.lease_id, route=excluded.route, option_id=excluded.option_id, " +
      "confidence=excluded.confidence, rationale=excluded.rationale, compensation_json=excluded.compensation_json, review_status=excluded.review_status, reviewed_at=excluded.reviewed_at",
      r.caseId, r.leaseId, r.route, r.optionId, r.confidence, r.rationale, r.compensationJson, r.reviewStatus, r.reviewedAt, r.createdAt,
    );
  }
  getDelegationDecision(caseId: string): DelegationDecisionRecord | null { const row = this.getRow("SELECT * FROM delegation_decisions WHERE case_id = ?", caseId); return row ? mapDecisionRow(row) : null; }

  listDelegationDecisions(filter: { readonly sinceIso?: string; readonly reviewStatus?: DelegationReviewStatus; readonly limit?: number } = {}): readonly DelegationDecisionRecord[] {
    const clauses: string[] = [], params: (string | number)[] = [];
    if (filter.sinceIso) { clauses.push("julianday(created_at) >= julianday(?)"); params.push(filter.sinceIso); }
    if (filter.reviewStatus) { clauses.push("review_status = ?"); params.push(filter.reviewStatus); }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    const orderCol = filter.sinceIso ? "julianday(created_at)" : "created_at";
    const limit = filter.limit ? "LIMIT ?" : "";
    if (filter.limit) params.push(Math.max(1, Math.floor(filter.limit)));
    return this.allRows(`SELECT * FROM delegation_decisions ${where} ORDER BY ${orderCol} DESC, rowid DESC ${limit}`, ...params).map(mapDecisionRow);
  }

  updateDelegationDecisionReview(caseId: string, status: DelegationReviewStatus, reviewedAt: string): DelegationDecisionRecord | null {
    this.runCached("UPDATE delegation_decisions SET review_status = ?, reviewed_at = ? WHERE case_id = ?", status, reviewedAt, caseId);
    return this.getDelegationDecision(caseId);
  }

  deleteSetting(key: string): void { this.runCached("DELETE FROM settings WHERE key = ?", key); }
  listSettingsByPrefix(prefix: string): readonly { readonly key: string; readonly value: string }[] {
    const escaped = prefix.replace(/[\\%_]/g, "\\$&");
    return this.allRows("SELECT key, value FROM settings WHERE key LIKE ? ESCAPE '\\' ORDER BY key ASC", `${escaped}%`)
      .filter((r): r is { key: string; value: string } => typeof r["key"] === "string" && typeof r["value"] === "string")
      .map((r) => ({ key: r.key, value: r.value }));
  }
  close(): void {
    process.off("exit", this.finishOwnedRounds);
    try { this.finishOwnedRounds(); } finally { this.stmtCache.clear(); this.db.close(); }
  }
}
