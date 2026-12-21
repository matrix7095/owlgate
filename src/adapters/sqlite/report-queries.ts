import { isOnlineOverrideLive, onlineOverrideSettingKey, parseOnlineOverrideSetting } from "../../kernel/delegation.js";
import type { CaseRecord, DelegationDecisionRecord, DelegationLeaseRecord, FindingRecord, RoundRecord, RubricStatsRecord } from "../../ports/store.js";
import { mapCaseRow, mapFindingRow, mapLeaseRow, mapRoundRow, optStr, type RowObj } from "./store.js";

export interface SqlQueryRunner {
  readonly exec: (sql: string) => void;
  readonly getCached: (sql: string, ...params: (string | number | null)[]) => RowObj | undefined;
  readonly allCached: (sql: string, ...params: (string | number | null)[]) => RowObj[];
  readonly runCached: (sql: string, ...params: (string | number | null)[]) => { readonly changes: number | bigint };
  readonly allDirect: (sql: string, ...params: (string | number | null)[]) => RowObj[];
}

export function queryReportActivity(runner: SqlQueryRunner, sinceIso: string, includeSessionHistory = false) {
  const history = includeSessionHistory ? " LEFT JOIN (SELECT agent, session_id FROM rounds WHERE agent IS NOT NULL AND session_id IS NOT NULL GROUP BY agent, session_id HAVING COUNT(DISTINCT model) > 1 OR COUNT(NULLIF(TRIM(model), '')) < COUNT(*)) mixed ON r.agent = mixed.agent AND r.session_id = mixed.session_id" : "";
  return runner.allCached(`SELECT r.*, c.repo, c.role, c.kind, c.status, c.worktree_path, prev.session_id AS prev_session, prev.terminal_handle AS prev_terminal, ${includeSessionHistory ? "mixed.session_id IS NOT NULL" : "0"} AS mixed_model FROM rounds r JOIN cases c ON c.case_id = r.case_id LEFT JOIN rounds prev ON prev.case_id = r.case_id AND prev.round = r.round - 1${history} WHERE julianday(r.started_at) >= julianday(?) ORDER BY julianday(r.started_at), r.case_id, r.round`, sinceIso)
    .map((row) => ({ round: mapRoundRow(row), mixedModel: Boolean(row["mixed_model"]), repo: String(row["repo"]), role: String(row["role"]), kind: String(row["kind"]), status: String(row["status"]), worktreePath: String(row["worktree_path"]), prevSession: optStr(row, "prev_session"), prevTerminal: optStr(row, "prev_terminal") }));
}

export const queryReportPriorVerdicts = (runner: SqlQueryRunner, sinceIso: string): ReadonlyMap<string, RoundRecord> =>
  new Map(runner.allCached("WITH evidence AS (SELECT r.*, ROW_NUMBER() OVER (PARTITION BY r.case_id ORDER BY r.round DESC) AS priority FROM cases c JOIN rounds r ON r.case_id = c.case_id AND r.round < c.round WHERE julianday(c.updated_at) >= julianday(?) AND c.role = 'reviewer' AND c.status IN ('skipped', 'human') AND r.ended_at IS NOT NULL AND CASE WHEN json_valid(r.result) THEN json_extract(r.result, '$.verdict') END IN ('PASS','BLOCK')) SELECT * FROM evidence WHERE priority = 1", sinceIso).map((r) => [String(r["case_id"]), mapRoundRow(r)]));
export const queryReportRounds = (runner: SqlQueryRunner, sinceIso: string): ReadonlyMap<string, RoundRecord> =>
  new Map(runner.allCached("SELECT r.* FROM cases c JOIN rounds r ON r.case_id = c.case_id AND r.round = c.round WHERE julianday(c.updated_at) >= julianday(?) OR (c.role = 'oracle' AND c.kind = 'plan' AND c.status = 'approve')", sinceIso).map((r) => [String(r["case_id"]), mapRoundRow(r)]));
export function queryReportCompletedSuccessRounds(runner: SqlQueryRunner, sinceIso: string): ReadonlyMap<string, readonly RoundRecord[]> {
  const byCase = new Map<string, RoundRecord[]>();
  for (const row of runner.allCached(
    "SELECT r.* FROM cases c JOIN rounds r ON r.case_id = c.case_id WHERE julianday(c.updated_at) >= julianday(?) AND c.status IN ('pass', 'approve') AND r.ended_at IS NOT NULL AND r.result IS NOT NULL ORDER BY r.case_id, r.round",
    sinceIso,
  )) {
    const r = mapRoundRow(row), list = byCase.get(r.caseId) ?? [];
    list.push(r);
    byCase.set(r.caseId, list);
  }
  return byCase;
}
export const queryReportDecisionCases = (runner: SqlQueryRunner, sinceIso: string): ReadonlyMap<string, CaseRecord> =>
  new Map(runner.allCached("SELECT c.* FROM delegation_decisions d JOIN cases c ON c.case_id = d.case_id WHERE julianday(d.created_at) >= julianday(?)", sinceIso).map((r) => [String(r["case_id"]), mapCaseRow(r)]));

export function queryReportWatchpoints(runner: SqlQueryRunner, sinceIso: string): ReadonlyMap<string, readonly FindingRecord[]> {
  const byCase = new Map<string, FindingRecord[]>();
  for (const row of runner.allCached("SELECT f.* FROM findings f JOIN cases c ON f.case_id = c.case_id WHERE julianday(c.updated_at) >= julianday(?) AND c.kind = 'plan' AND f.status = 'open' AND f.severity = 'blocker' ORDER BY f.finding_id", sinceIso)) {
    const f = mapFindingRow(row), list = byCase.get(f.caseId) ?? [];
    list.push(f); byCase.set(f.caseId, list);
  }
  return byCase;
}

const RUBRIC_AGG_COLS = "COUNT(*) AS total, SUM(CASE WHEN status = 'overruled' THEN 1 ELSE 0 END) AS overruled, SUM(CASE WHEN status = 'resolved' THEN 1 ELSE 0 END) AS resolved, SUM(CASE WHEN status = 'open' THEN 1 ELSE 0 END) AS open_cnt, SUM(CASE WHEN status = 'upheld' THEN 1 ELSE 0 END) AS upheld";
export function queryRubricStats(runner: SqlQueryRunner, sinceIso?: string): readonly RubricStatsRecord[] {
  const sql = sinceIso
    ? "SELECT f.rubric_id, COUNT(*) AS total, SUM(CASE WHEN f.status = 'overruled' THEN 1 ELSE 0 END) AS overruled, SUM(CASE WHEN f.status = 'resolved' THEN 1 ELSE 0 END) AS resolved, SUM(CASE WHEN f.status = 'open' THEN 1 ELSE 0 END) AS open_cnt, SUM(CASE WHEN f.status = 'upheld' THEN 1 ELSE 0 END) AS upheld FROM findings f JOIN cases c ON c.case_id = f.case_id WHERE f.rubric_id IS NOT NULL AND f.rubric_id != '' AND julianday(c.updated_at) >= julianday(?) GROUP BY f.rubric_id ORDER BY total DESC, f.rubric_id ASC"
    : `SELECT rubric_id, ${RUBRIC_AGG_COLS} FROM findings WHERE rubric_id IS NOT NULL AND rubric_id != '' GROUP BY rubric_id ORDER BY total DESC, rubric_id ASC`;
  return (sinceIso ? runner.allCached(sql, sinceIso) : runner.allCached(sql)).map((r) => {
    const total = Number(r["total"] ?? 0), overruled = Number(r["overruled"] ?? 0);
    return { rubricId: String(r["rubric_id"]), total, overruled, resolved: Number(r["resolved"] ?? 0), open: Number(r["open_cnt"] ?? 0), upheld: Number(r["upheld"] ?? 0), effectiveFalsePositiveRate: total > 0 ? overruled / total : 0 };
  });
}

export function queryRubricStatsForCases(runner: SqlQueryRunner, caseIds: readonly string[]): readonly RubricStatsRecord[] {
  if (caseIds.length === 0) return [];
  const byRubric = new Map<string, { total: number; overruled: number; resolved: number; open: number; upheld: number }>();
  for (let i = 0; i < caseIds.length; i += 400) {
    const chunk = caseIds.slice(i, i + 400);
    for (const r of runner.allDirect(`SELECT rubric_id, ${RUBRIC_AGG_COLS} FROM findings WHERE case_id IN (${chunk.map(() => "?").join(",")}) AND rubric_id IS NOT NULL AND rubric_id != '' GROUP BY rubric_id`, ...chunk)) {
      const rid = String(r["rubric_id"]), cur = byRubric.get(rid) ?? { total: 0, overruled: 0, resolved: 0, open: 0, upheld: 0 };
      cur.total += Number(r["total"] ?? 0); cur.overruled += Number(r["overruled"] ?? 0); cur.resolved += Number(r["resolved"] ?? 0);
      cur.open += Number(r["open_cnt"] ?? 0); cur.upheld += Number(r["upheld"] ?? 0); byRubric.set(rid, cur);
    }
  }
  return [...byRubric.entries()].map(([rubricId, s]) => ({ rubricId, ...s, effectiveFalsePositiveRate: s.total > 0 ? s.overruled / s.total : 0 })).sort((a, b) => b.total - a.total || a.rubricId.localeCompare(b.rubricId));
}

export function queryReviewerCasesHistory(runner: SqlQueryRunner, filter: { readonly sinceIso: string; readonly repo?: string | null; readonly limit?: number }) {
  runner.exec("BEGIN");
  try {
    const clauses = ["role = 'reviewer'", "kind = 'review'", "julianday(updated_at) >= julianday(?)"], params: (string | number)[] = [filter.sinceIso];
    if (filter.repo) { clauses.push("repo = ?"); params.push(filter.repo); }
    if (filter.limit) params.push(Math.max(1, Math.floor(filter.limit)));
    const entries = runner.allCached(`SELECT * FROM cases WHERE ${clauses.join(" AND ")} ORDER BY julianday(updated_at) DESC, rowid DESC${filter.limit ? " LIMIT ?" : ""}`, ...params)
      .map((r) => ({ c: mapCaseRow(r), rounds: [] as RoundRecord[], findings: [] as FindingRecord[] }));
    if (entries.length > 0) {
      const byId = new Map(entries.map((e) => [e.c.caseId, e])), ids = [...byId.keys()];
      for (let i = 0; i < ids.length; i += 400) {
        const chunk = ids.slice(i, i + 400), inSql = `WHERE case_id IN (${chunk.map(() => "?").join(",")})`;
        for (const row of runner.allDirect(`SELECT * FROM rounds ${inSql} ORDER BY case_id, round`, ...chunk)) { const r = mapRoundRow(row); byId.get(r.caseId)?.rounds.push(r); }
        for (const row of runner.allDirect(`SELECT * FROM findings ${inSql} ORDER BY case_id, finding_id`, ...chunk)) { const f = mapFindingRow(row); byId.get(f.caseId)?.findings.push(f); }
      }
    }
    runner.exec("COMMIT");
    return entries;
  } catch (err) { runner.exec("ROLLBACK"); throw err; }
}

export function settleDelegatedDecisionTx(
  runner: SqlQueryRunner,
  ops: { readonly getSetting: (k: string) => string | null; readonly upsertCase: (r: CaseRecord) => void; readonly upsertDelegationDecision: (r: DelegationDecisionRecord) => void },
  input: { readonly leaseId: string | null; readonly nowIso: string; readonly caseRecord: CaseRecord; readonly decisionRecord: DelegationDecisionRecord },
): { readonly settled: true; readonly lease: DelegationLeaseRecord | null } | { readonly settled: false; readonly reason: string } {
  runner.exec("BEGIN IMMEDIATE");
  try {
    if (ops.getSetting("paused") === "1") { ops.upsertCase({ ...input.caseRecord, status: "human", updatedAt: input.nowIso }); runner.exec("COMMIT"); return { settled: false, reason: "owlgate dispatches were paused before decision settlement." }; }
    let lease: DelegationLeaseRecord | null = null;
    if (input.leaseId) {
      const res = runner.runCached("UPDATE delegation_leases SET used_decisions = used_decisions + 1 WHERE lease_id = ? AND revoked_at IS NULL AND expires_at > ? AND used_decisions < max_decisions", input.leaseId, input.nowIso);
      if (Number(res.changes ?? 0) !== 1) {
        const curRow = runner.getCached("SELECT * FROM delegation_leases WHERE lease_id = ?", input.leaseId), cur = curRow ? mapLeaseRow(curRow) : null;
        const reason = !cur ? `Delegation lease "${input.leaseId}" no longer exists.` : cur.revokedAt !== null ? `Delegation lease "${input.leaseId}" was revoked before Oracle returned.` : cur.expiresAt <= input.nowIso ? `Delegation lease "${input.leaseId}" expired before Oracle returned.` : `Delegation lease "${input.leaseId}" budget was exhausted (${cur.usedDecisions}/${cur.maxDecisions}) by a concurrent decision.`;
        ops.upsertCase({ ...input.caseRecord, status: "human", updatedAt: input.nowIso }); runner.exec("COMMIT"); return { settled: false, reason };
      }
      const row = runner.getCached("SELECT * FROM delegation_leases WHERE lease_id = ?", input.leaseId);
      lease = row ? mapLeaseRow(row) : null;
    } else {
      const nowMs = Date.parse(input.nowIso);
      const repoOverride = input.caseRecord.repo
        ? parseOnlineOverrideSetting(ops.getSetting(onlineOverrideSettingKey(input.caseRecord.repo)))
        : null;
      const globalOverride = parseOnlineOverrideSetting(ops.getSetting(onlineOverrideSettingKey(null)));
      if (isOnlineOverrideLive(repoOverride, nowMs) || isOnlineOverrideLive(globalOverride, nowMs)) {
        ops.upsertCase({ ...input.caseRecord, status: "human", updatedAt: input.nowIso });
        runner.exec("COMMIT");
        return { settled: false, reason: "Online override became active before Oracle returned." };
      }
    }
    ops.upsertCase({ ...input.caseRecord, status: "decided", updatedAt: input.nowIso });
    ops.upsertDelegationDecision(input.decisionRecord);
    runner.exec("COMMIT");
    return { settled: true, lease };
  } catch (err) { try { runner.exec("ROLLBACK"); } catch {} throw err; }
}
