import { encodeRoundResult, INTERRUPTED_SUFFIX, type StoredRoundResult } from "../../kernel/round-outcome.js";
import type { CaseFilter, CaseRecord, DelegationDecisionRecord, DelegationLeaseRecord, DelegationReviewStatus, FindingRecord, FindingStatus, RoundRecord, StorePort } from "../../ports/store.js";
import { normalizeWorktreePath } from "../fs/path.js";
import { type CaseHistory, findByCommit, listCases, readReviewerCasesHistory, readStatusWindow, runningSlots } from "./case-queries.js";
import { activeLease, type DecisionSettled, type DecisionSettlement, revokeLeases, settleDecision } from "./delegation-ledger.js";
import { defaultV1DbPath } from "./paths.js";
import * as reports from "./report-queries.js";
import { type RecoveredInterruptedRound, RoundOwners } from "./round-owner.js";
import { openLedger } from "./schema.js";
import { Sql } from "./sql.js";
import { CASES, DECISIONS, FINDINGS, LEASES, ROUNDS, selectRecent, writeCase } from "./tables.js";

export * from "./paths.js";
export type { RecoveredInterruptedRound } from "./round-owner.js";
export { computeSchemaUserVersion } from "./schema.js";
export interface SqliteV1StoreOptions { readonly readOnly?: boolean; }

const rollbackKey = (caseId: string): string => `decision-rollback:${caseId}`;

export interface CaseChange {
  /** The row the caller last read or wrote. Null means the case must not exist yet. */
  readonly expected: CaseRecord | null;
  readonly next: CaseRecord;
  readonly round?: RoundRecord;
  readonly findings?: readonly FindingRecord[];
}
type CaseWithRound = { readonly caseRecord: CaseRecord; readonly round: RoundRecord | null };
type SlotRefusal = { readonly acquired: false; readonly activeCount: number; readonly limit: number; readonly busyCaseId?: string; readonly changedCaseId?: string };

/** A case row is identified by its round, status and update time. Two missing rows are the same version. */
const sameVersion = (a: CaseRecord | null | undefined, b: CaseRecord | null | undefined): boolean =>
  a?.caseId === b?.caseId && a?.round === b?.round && a?.status === b?.status && a?.updatedAt === b?.updatedAt;

/** The ledger. A command changes a case only through `commitCase`, a claim of a round, or `settleDelegatedDecisionAtomically` (ADR-0022). */
export class SqliteV1Store implements StorePort {
  private readonly sql: Sql;
  private readonly owners: RoundOwners;

  constructor(dbPath: string = defaultV1DbPath(), options?: SqliteV1StoreOptions) {
    this.sql = new Sql(openLedger(dbPath, options?.readOnly));
    this.owners = new RoundOwners(this.sql);
  }
  get db(): Sql["db"] { return this.sql.db; }


  recordWorkerCheck(caseId: string, round: number, at: number, deadlineMs?: number): void { this.owners.recordCheck(caseId, round, at, deadlineMs); }
  unconfirmedSince(c: CaseRecord, now = Date.now()): string | undefined { return this.owners.unconfirmedSince(c, now); }
  recoverInterruptedCases(): readonly RecoveredInterruptedRound[] { return this.owners.recover(); }
  countActiveRunningAgents(freshCutoffIso: string, excludeCaseId?: string): ReadonlyMap<string, number> { return runningSlots(this.sql, freshCutoffIso, excludeCaseId).counts; }

  /** Returns the case that is in the way. With `observed`, that is also this case once another run has changed it. */
  beginRunningCase(record: CaseRecord, opts?: { readonly agent?: string | null; readonly observed?: CaseRecord | null }): string | undefined {
    return this.owners.claim(record, opts?.agent?.trim().toLowerCase() || null, () => {
      if (opts?.observed && !sameVersion(this.getCase(record.caseId), opts.observed)) return record.caseId;
      if (record.kind !== "plan" || !record.planPath) return null;
      const path = normalizeWorktreePath(record.planPath);
      return this.listCases({ kind: "plan", repo: record.repo, worktreePath: record.worktreePath, status: "running" })
        .find((c) => c.branch === record.branch && c.planPath && normalizeWorktreePath(c.planPath) === path)?.caseId ?? null;
    }) ?? undefined;
  }

  tryBeginRunningCaseWithSlot(
    record: CaseRecord,
    opts: { readonly agent: string; readonly maxConcurrentPerAgent: number; readonly freshCutoffIso: string; readonly deadlineMs?: number; readonly observed?: CaseRecord | null },
  ): { readonly acquired: true } | SlotRefusal {
    const agent = opts.agent.trim().toLowerCase(), limit = Math.max(1, Math.floor(opts.maxConcurrentPerAgent)), { kind, repo, branch, worktreePath } = record;
    return this.owners.claim<SlotRefusal>(record, agent, () => {
      const { counts, busyCaseId } = runningSlots(this.sql, opts.freshCutoffIso, record.caseId, record);
      const activeCount = counts.get(agent) ?? 0, full = { acquired: false, activeCount, limit } as const;
      if (kind === "review" && repo && branch && worktreePath) {
        if (busyCaseId) return { ...full, busyCaseId };
        const latest = opts.observed === undefined ? null : this.findLatestCase({ kind, repo, branch, worktreePath });
        if (latest && !sameVersion(latest, opts.observed)) return { ...full, changedCaseId: latest.caseId };
      }
      return activeCount >= limit ? full : null;
    }, opts.deadlineMs) ?? { acquired: true };
  }


  upsertCase(record: CaseRecord): void { writeCase(this.sql, record); }
  /** True while the stored case is still the one the caller last read or wrote. */
  isCaseUnchanged(expected: CaseRecord): boolean { return sameVersion(this.getCase(expected.caseId), expected); }

  /**
   * The one way for a command to change a case (ADR-0022). The case, its round and its findings are written
   * together, and only if no other process has moved the case on since `expected`. Returns false if it has.
   * Any process may call it, and repeating a call that was already saved changes nothing and returns true.
   */
  commitCase({ expected, next, round, findings = [] }: CaseChange): boolean {
    return this.sql.transaction(() => {
      const current = this.getCase(next.caseId);
      if (!sameVersion(current, expected)) return sameVersion(current, next);
      this.upsertCase(next);
      if (round) this.upsertRound(round);
      for (const finding of findings) this.upsertFinding(finding);
      return true;
    });
  }

  getCase(caseId: string): CaseRecord | null {
    const row = this.sql.get("SELECT * FROM cases WHERE case_id = ?", caseId);
    return row ? CASES.read(row) : null;
  }
  listCases(filter: CaseFilter = {}): readonly CaseRecord[] { return listCases(this.sql, filter); }
  findLatestCase(filter: CaseFilter): CaseRecord | null { return this.listCases({ ...filter, limit: 1 })[0] ?? null; }
  readStatusHistory(repo?: string | null): readonly CaseHistory[] { return this.readStatusWindow(repo, 100).entries; }
  readStatusWindow(repo: string | null | undefined, limit: number | "all"): { readonly entries: readonly CaseHistory[]; readonly hasMore: boolean } {
    const now = Date.now();
    return readStatusWindow(this.sql, repo, limit, (c) => {
      const unconfirmedSince = this.owners.unconfirmedSince(c, now);
      return unconfirmedSince ? { ...c, unconfirmedSince } : c;
    });
  }
  readReviewerCasesHistory(filter: { readonly sinceIso: string; readonly repo?: string | null; readonly limit?: number }): readonly CaseHistory[] { return readReviewerCasesHistory(this.sql, filter); }

  findByCommit(ref: string, repo?: string): CaseWithRound | "ambiguous" | null {
    const found = findByCommit(this.sql, ref, repo), caseRecord = found && found !== "ambiguous" ? this.getCase(found.caseId) : null;
    if (!found || found === "ambiguous") return found;
    return caseRecord && { caseRecord, round: found.round === null ? null : this.getRound(found.caseId, found.round) };
  }
  findByShaOrCaseId(ref: string): CaseWithRound | null {
    const caseRecord = this.getCase(ref), byCommit = caseRecord ? null : this.findByCommit(ref);
    return caseRecord ? { caseRecord, round: this.listRounds(ref).at(-1) ?? null } : byCommit === "ambiguous" ? null : byCommit;
  }


  upsertRound(record: RoundRecord): void { ROUNDS.upsert(this.sql, record); }
  getRound(caseId: string, round: number): RoundRecord | null {
    const row = this.sql.get("SELECT * FROM rounds WHERE case_id = ? AND round = ?", caseId, round);
    return row ? ROUNDS.read(row) : null;
  }
  listRounds(caseId: string): readonly RoundRecord[] { return this.sql.all("SELECT * FROM rounds WHERE case_id = ? ORDER BY round ASC", caseId).map(ROUNDS.read); }
  /** Closes only this run's open round, preserving dispatch evidence even without a verdict. */
  closeRound(round: Pick<RoundRecord, "caseId" | "round" | "startedAt">, note: string, opening?: Pick<StoredRoundResult, "requested_effort">): void {
    const evidence = opening?.requested_effort === undefined ? null : encodeRoundResult(opening);
    this.sql.run("UPDATE rounds SET ended_at=?, reason=reason || ?, result=COALESCE(result, ?) WHERE case_id=? AND round=? AND started_at=? AND ended_at IS NULL",
      new Date().toISOString(), note, evidence, round.caseId, round.round, round.startedAt);
  }

  recordDispute(caseId: string, findingId: string, reason: string): void {
    this.sql.run("UPDATE findings SET dispute=? WHERE case_id=? AND finding_id=?", reason, caseId, findingId);
  }
  pinInterruptedDigest(r: RoundRecord, digest: string): void {
    this.sql.run("UPDATE rounds SET result=? WHERE case_id=? AND round=1 AND started_at=? AND orca_dispatch_id=? AND result IS NULL AND ended_at IS NOT NULL AND reason=?",
      encodeRoundResult({ interrupted_digest: digest }), r.caseId, r.startedAt, r.orcaDispatchId, r.reason + INTERRUPTED_SUFFIX);
  }

  recordPublishTime(caseId: string, round: number, duration: number): void {
    this.sql.run("UPDATE rounds SET result=json_set(result,'$.timing_ms.publish',?) WHERE case_id=? AND round=? AND json_valid(result) AND json_type(result,'$.timing_ms')='object'", duration, caseId, round);
  }
  upsertFinding(record: FindingRecord): void { FINDINGS.upsert(this.sql, record); }
  getFinding(caseId: string, findingId: string): FindingRecord | null {
    const row = this.sql.get("SELECT * FROM findings WHERE case_id = ? AND finding_id = ?", caseId, findingId);
    return row ? FINDINGS.read(row) : null;
  }
  listFindings(caseId: string, status?: FindingStatus): readonly FindingRecord[] {
    return this.sql.all(`SELECT * FROM findings WHERE case_id = ?${status ? " AND status = ?" : ""} ORDER BY finding_id ASC`, caseId, ...(status ? [status] : [])).map(FINDINGS.read);
  }


  reportActivity(sinceIso: string, includeSessionHistory = false) { return reports.reportActivity(this.sql, sinceIso, includeSessionHistory); }
  reportPriorVerdicts(sinceIso: string) { return reports.reportPriorVerdicts(this.sql, sinceIso); }
  reportRounds(sinceIso: string) { return reports.reportRounds(this.sql, sinceIso); }
  reportCompletedSuccessRounds(sinceIso: string) { return reports.reportCompletedSuccessRounds(this.sql, sinceIso); }
  reportDecisionCases(sinceIso: string) { return reports.reportDecisionCases(this.sql, sinceIso); }
  reportWatchpoints(sinceIso: string) { return reports.reportWatchpoints(this.sql, sinceIso); }
  listRubricStats(sinceIso?: string) { return reports.rubricStats(this.sql, sinceIso); }
  listRubricStatsForCases(caseIds: readonly string[]) { return reports.rubricStatsForCases(this.sql, caseIds); }


  getSetting(key: string): string | null {
    const value = this.sql.get("SELECT value FROM settings WHERE key = ?", key)?.["value"];
    return typeof value === "string" ? value : null;
  }
  setSetting(key: string, value: string): void { this.sql.run("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", key, value); }
  deleteSetting(key: string): void { this.sql.run("DELETE FROM settings WHERE key = ?", key); }
  listSettingsByPrefix(prefix: string): readonly { readonly key: string; readonly value: string }[] {
    return this.sql.all("SELECT key, value FROM settings WHERE key LIKE ? ESCAPE '\\' ORDER BY key ASC", `${prefix.replace(/[\\%_]/g, "\\$&")}%`).map((r) => ({ key: String(r["key"]), value: String(r["value"]) }));
  }


  grantDelegationLease(record: DelegationLeaseRecord): void { LEASES.upsert(this.sql, record); }
  getActiveDelegationLease(nowIso: string, repo?: string | null): DelegationLeaseRecord | null { return activeLease(this.sql, nowIso, repo); }
  revokeActiveDelegationLeases(nowIso: string, repo?: string | null): number { return revokeLeases(this.sql, nowIso, repo); }
  settleDelegatedDecisionAtomically(input: DecisionSettlement): DecisionSettled { return settleDecision(this.sql, (key) => this.getSetting(key), input); }
  upsertDelegationDecision(record: DelegationDecisionRecord): void { DECISIONS.upsert(this.sql, record); }
  getDelegationDecision(caseId: string): DelegationDecisionRecord | null {
    try {
      const row = this.sql.get("SELECT * FROM delegation_decisions WHERE case_id = ?", caseId);
      return row ? DECISIONS.read(row) : null;
    } catch (error) {
      // Read-only ledgers can contain decide cases from before delegation was recorded separately.
      if (error instanceof Error && error.message === "no such table: delegation_decisions") return null;
      throw error;
    }
  }
  listDelegationDecisions(filter: { readonly sinceIso?: string; readonly reviewStatus?: DelegationReviewStatus; readonly limit?: number } = {}): readonly DelegationDecisionRecord[] {
    return selectRecent(this.sql, "delegation_decisions", DECISIONS, [["review_status = ?", filter.reviewStatus]], { column: "created_at", since: filter.sinceIso }, filter.limit);
  }
  getRollbackAttempt(caseId: string): string | null { return this.getSetting(rollbackKey(caseId)); }

  /** Commit the intent before Git runs. Never replace an outstanding attempt. */
  beginRollbackAttempt(caseId: string, intent: string): boolean {
    return this.sql.run(
      "INSERT INTO settings (key, value) SELECT ?, ? FROM delegation_decisions WHERE case_id = ? AND review_status <> 'rolled_back' ON CONFLICT(key) DO NOTHING",
      rollbackKey(caseId), intent, caseId,
    ) === 1;
  }

  /** Only a verified abort removes the intent here. A successful revert needs a separate durable receipt. */
  finishRollbackAttempt(caseId: string, intent: string, receipt: string | null): void {
    const key = rollbackKey(caseId);
    const changed = receipt === null
      ? this.sql.run("DELETE FROM settings WHERE key = ? AND value = ?", key, intent)
      : this.sql.run("UPDATE settings SET value = ? WHERE key = ? AND value = ?", receipt, key, intent);
    if (changed !== 1) throw new Error(`Could not record the Git rollback outcome for decision "${caseId}".`);
  }

  updateDelegationDecisionReview(caseId: string, status: DelegationReviewStatus, reviewedAt: string): DelegationDecisionRecord | null {
    const update = () => {
      this.sql.run("UPDATE delegation_decisions SET review_status = ?, reviewed_at = ? WHERE case_id = ?", status, reviewedAt, caseId);
      return this.getDelegationDecision(caseId);
    };
    if (status !== "rolled_back") return update();
    return this.sql.transaction(() => {
      const decision = update();
      if (decision?.reviewStatus !== "rolled_back") throw new Error(`Could not settle rollback for decision "${caseId}".`);
      this.deleteSetting(rollbackKey(caseId));
      return decision;
    });
  }

  close(): void { try { this.owners.close(); } finally { this.sql.close(); } }
}
