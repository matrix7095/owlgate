import type { CaseRecord, FindingRecord, RoundRecord, RubricStatsRecord } from "../../ports/store.js";
import type { Row, Sql } from "./sql.js";
import { CASES, FINDINGS, readByCase, ROUNDS } from "./tables.js";

const text = (v: unknown): string | null => (typeof v === "string" ? v : null);
const oneByCase = <T extends { readonly caseId: string }>(records: readonly T[]): ReadonlyMap<string, T> => new Map(records.map((r) => [r.caseId, r]));

export function reportActivity(sql: Sql, sinceIso: string, includeSessionHistory = false) {
  const history = includeSessionHistory ? " LEFT JOIN (SELECT agent, session_id FROM rounds WHERE agent IS NOT NULL AND session_id IS NOT NULL GROUP BY agent, session_id HAVING COUNT(DISTINCT model) > 1 OR COUNT(NULLIF(TRIM(model), '')) < COUNT(*)) mixed ON r.agent = mixed.agent AND r.session_id = mixed.session_id" : "";
  return sql.all(`SELECT r.*, c.repo, c.role, c.kind, c.status, c.worktree_path, prev.session_id AS prev_session, prev.terminal_handle AS prev_terminal, ${includeSessionHistory ? "mixed.session_id IS NOT NULL" : "0"} AS mixed_model FROM rounds r JOIN cases c ON c.case_id = r.case_id LEFT JOIN rounds prev ON prev.case_id = r.case_id AND prev.round = r.round - 1${history} WHERE julianday(r.started_at) >= julianday(?) ORDER BY julianday(r.started_at), r.case_id, r.round`, sinceIso)
    .map((row) => ({ round: ROUNDS.read(row), mixedModel: Boolean(row["mixed_model"]), repo: String(row["repo"]), role: String(row["role"]), kind: String(row["kind"]), status: String(row["status"]), worktreePath: String(row["worktree_path"]), prevSession: text(row["prev_session"]), prevTerminal: text(row["prev_terminal"]) }));
}

export const reportPriorVerdicts = (sql: Sql, sinceIso: string): ReadonlyMap<string, RoundRecord> =>
  oneByCase(sql.all("WITH evidence AS (SELECT r.*, ROW_NUMBER() OVER (PARTITION BY r.case_id ORDER BY r.round DESC) AS priority FROM cases c JOIN rounds r ON r.case_id = c.case_id AND r.round < c.round WHERE julianday(c.updated_at) >= julianday(?) AND c.role = 'reviewer' AND c.status IN ('skipped', 'human') AND r.ended_at IS NOT NULL AND CASE WHEN json_valid(r.result) THEN json_extract(r.result, '$.verdict') END IN ('PASS','BLOCK')) SELECT * FROM evidence WHERE priority = 1", sinceIso).map(ROUNDS.read));
export const reportRounds = (sql: Sql, sinceIso: string): ReadonlyMap<string, RoundRecord> =>
  oneByCase(sql.all("SELECT r.* FROM cases c JOIN rounds r ON r.case_id = c.case_id AND r.round = c.round WHERE julianday(c.updated_at) >= julianday(?) OR (c.role = 'oracle' AND c.kind = 'plan' AND c.status = 'approve')", sinceIso).map(ROUNDS.read));
export const reportCompletedSuccessRounds = (sql: Sql, sinceIso: string): ReadonlyMap<string, readonly RoundRecord[]> =>
  readByCase(ROUNDS, sql.all("SELECT r.* FROM cases c JOIN rounds r ON r.case_id = c.case_id WHERE julianday(c.updated_at) >= julianday(?) AND c.status IN ('pass', 'approve') AND r.ended_at IS NOT NULL AND r.result IS NOT NULL ORDER BY r.case_id, r.round", sinceIso));
export const reportDecisionCases = (sql: Sql, sinceIso: string): ReadonlyMap<string, CaseRecord> =>
  oneByCase(sql.all("SELECT c.* FROM delegation_decisions d JOIN cases c ON c.case_id = d.case_id WHERE julianday(d.created_at) >= julianday(?)", sinceIso).map(CASES.read));
export const reportWatchpoints = (sql: Sql, sinceIso: string): ReadonlyMap<string, readonly FindingRecord[]> =>
  readByCase(FINDINGS, sql.all("SELECT f.* FROM findings f JOIN cases c ON f.case_id = c.case_id WHERE julianday(c.updated_at) >= julianday(?) AND c.kind = 'plan' AND f.status = 'open' AND f.severity = 'blocker' ORDER BY f.finding_id", sinceIso));

const COUNTS = ["overruled", "resolved", "open", "upheld"].map((status) => `SUM(CASE WHEN f.status = '${status}' THEN 1 ELSE 0 END) AS ${status}`).join(", ");
const RUBRIC_STATS = `SELECT f.rubric_id, COUNT(*) AS total, ${COUNTS} FROM findings f`, HAS_RUBRIC = "f.rubric_id IS NOT NULL AND f.rubric_id != ''";

/** Adds up the rows of each rubric, in the order in which the rubrics first appear. */
function sumRubrics(rows: readonly Row[]): RubricStatsRecord[] {
  const byRubric = Map.groupBy(rows, (r) => String(r["rubric_id"])), sum = (own: readonly Row[], column: string) => own.reduce((n, r) => n + Number(r[column] ?? 0), 0);
  return Array.from(byRubric, ([rubricId, own]) => {
    const total = sum(own, "total"), overruled = sum(own, "overruled");
    return { rubricId, total, overruled, resolved: sum(own, "resolved"), open: sum(own, "open"), upheld: sum(own, "upheld"), effectiveFalsePositiveRate: total > 0 ? overruled / total : 0 };
  });
}

const MOST_USED_FIRST = "GROUP BY f.rubric_id ORDER BY total DESC, f.rubric_id ASC";
export const rubricStats = (sql: Sql, sinceIso?: string): readonly RubricStatsRecord[] => sumRubrics(sinceIso
  ? sql.all(`${RUBRIC_STATS} JOIN cases c ON c.case_id = f.case_id WHERE ${HAS_RUBRIC} AND julianday(c.updated_at) >= julianday(?) ${MOST_USED_FIRST}`, sinceIso)
  : sql.all(`${RUBRIC_STATS} WHERE ${HAS_RUBRIC} ${MOST_USED_FIRST}`));
export const rubricStatsForCases = (sql: Sql, caseIds: readonly string[]): readonly RubricStatsRecord[] =>
  sumRubrics(sql.allByIds(`${RUBRIC_STATS} WHERE f.case_id IN ($IDS) AND ${HAS_RUBRIC} GROUP BY f.rubric_id`, caseIds)).sort((a, b) => b.total - a.total || a.rubricId.localeCompare(b.rubricId));
