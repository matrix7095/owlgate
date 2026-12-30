import { decodeRoundOutcome, type ProjectSource } from "../../kernel/round-outcome.js";
import type { CaseFilter, CaseRecord, FindingRecord, RoundRecord } from "../../ports/store.js";
import { normalizeWorktreePath } from "../fs/path.js";
import { runningSlot } from "./round-owner.js";
import type { Row, Sql, SqlValue } from "./sql.js";
import { CASES, FINDINGS, readByCase, ROUNDS, selectRecent } from "./tables.js";

export interface CaseHistory { readonly c: CaseRecord; readonly rounds: readonly RoundRecord[]; readonly findings: readonly FindingRecord[] }

export interface HistoryScope {
  readonly repo: string; readonly localRepo: string;
  readonly includes: (repo: string, path: string, source: ProjectSource | null) => boolean;
}
export type HistoryFilter = string | HistoryScope | null | undefined;

function historyFilter(scope: HistoryFilter) {
  if (!scope || typeof scope === "string") return { where: scope ? "c.repo = ?" : "1", params: scope ? [scope] : [], project: null };
  return {
    where: "c.repo IN (?, ?) AND (c.repo = ? OR (c.role = 'reviewer' AND c.kind = 'review'))",
    params: [scope.repo, scope.localRepo, scope.repo], project: scope,
  };
}

/** Sort candidates without their potentially large results. Only inspect provenance as rows are consumed. */
function* historyRows(sql: Sql, project: HistoryScope | null, ordered: string, ...params: SqlValue[]): Generator<Row> {
  const query = project ? `SELECT item.*, (SELECT result FROM rounds WHERE case_id = item.case_id AND round = item.source_round) AS result FROM (${ordered}) item` : ordered;
  for (const row of sql.db.prepare(query).iterate(...params)) {
    if (project) {
      const source = decodeRoundOutcome(row["result"] as string | null)?.projectSource ?? null;
      if (!project.includes(String(row["repo"]), String(row["worktree_path"]), source)) continue;
    }
    yield row;
  }
}

export const listCases = (sql: Sql, f: CaseFilter): readonly CaseRecord[] => selectRecent(sql, "cases", CASES, [
  ["role = ?", f.role], ["kind = ?", f.kind], ["repo = ?", f.repo], ["branch = ?", f.branch],
  ["worktree_path = ?", f.worktreePath && normalizeWorktreePath(f.worktreePath)], ["status = ?", f.status],
], { column: "updated_at", since: f.sinceIso }, f.limit);

function withHistory(sql: Sql, cases: readonly CaseRecord[]): readonly CaseHistory[] {
  const ids = cases.map((c) => c.caseId);
  const rounds = readByCase(ROUNDS, sql.allByIds("SELECT * FROM rounds WHERE case_id IN ($IDS) ORDER BY case_id, round", ids));
  const findings = readByCase(FINDINGS, sql.allByIds("SELECT * FROM findings WHERE case_id IN ($IDS) ORDER BY case_id, finding_id", ids));
  return cases.map((c) => ({ c, rounds: rounds.get(c.caseId) ?? [], findings: findings.get(c.caseId) ?? [] }));
}

/** The latest cases with their rounds and findings, all from one moment. `annotate` runs in the same transaction. */
export const readStatusWindow = (sql: Sql, repo: HistoryFilter, limit: number | "all", annotate: (c: CaseRecord) => CaseRecord): { readonly entries: readonly CaseHistory[]; readonly hasMore: boolean } =>
  sql.transaction(() => {
    const { where, params, project } = historyFilter(repo);
    const rows = historyRows(sql, project, `SELECT c.*, c.round AS source_round FROM cases c WHERE ${where} ORDER BY c.updated_at DESC, c.rowid DESC LIMIT ?`,
      ...params, project || limit === "all" ? -1 : limit + 1);
    const shown: CaseRecord[] = [];
    let hasMore = false;
    for (const row of rows) {
      if (shown.length === limit) { hasMore = true; break; }
      shown.push(annotate(CASES.read(row)));
    }
    return { entries: withHistory(sql, shown), hasMore };
  }, "BEGIN");

export const readReviewerCasesHistory = (sql: Sql, filter: { readonly sinceIso: string; readonly repo?: string | null; readonly limit?: number }): readonly CaseHistory[] =>
  sql.transaction(() => withHistory(sql, selectRecent(sql, "cases", CASES, [["role = ?", "reviewer"], ["kind = ?", "review"], ["repo = ?", filter.repo]], { column: "updated_at", since: filter.sinceIso }, filter.limit)), "BEGIN");

/** The case and round that judged a commit, by at least four digits of its ID. */
export function findByCommit(sql: Sql, ref: string, repo?: HistoryFilter): { readonly caseId: string; readonly round: number | null } | "ambiguous" | null {
  if (!/^[a-f0-9]{4,64}$/i.test(ref)) return null;
  const lo = ref.toLowerCase(), hi = `${lo}\uffff`, { where, params, project } = historyFilter(repo);
  // Keep both SHA range scans on their indexes before SQLite considers the repository labels.
  const matches = historyRows(sql, project, `
    WITH candidates AS MATERIALIZED (
      SELECT c.case_id, c.role, c.kind, c.repo, c.worktree_path, r.round, r.head_sha AS sha, r.started_at AS ts, r.round AS source_round
      FROM rounds r JOIN cases c ON c.case_id = r.case_id WHERE lower(r.head_sha) >= ? AND lower(r.head_sha) < ?
      UNION ALL
      SELECT c.case_id, c.role, c.kind, c.repo, c.worktree_path, NULL, c.last_reviewed_sha, c.updated_at, c.round
      FROM cases c WHERE lower(c.last_reviewed_sha) >= ? AND lower(c.last_reviewed_sha) < ?
    ) SELECT * FROM candidates c WHERE ${where}
    ORDER BY lower(sha), (role = 'reviewer') DESC, (round IS NOT NULL) DESC, ts DESC, round DESC, case_id DESC`,
    lo, hi, lo, hi, ...params);
  let best: Row | undefined;
  for (const row of matches) {
    if (!best) best = row;
    else if (String(best["sha"]).toLowerCase() !== String(row["sha"]).toLowerCase()) return "ambiguous";
  }
  return best ? { caseId: String(best["case_id"]), round: best["round"] as number | null } : null;
}

/** Both limits use the same running rounds. Look up owners even when the case predates the legacy cutoff. */
export function runningSlots(sql: Sql, freshCutoffIso: string, excludeCaseId?: string, worktree?: CaseRecord) {
  const now = Date.now(), path = worktree && normalizeWorktreePath(worktree.worktreePath);
  const rows = sql.all(`
    SELECT c.*, r.agent AS round_agent, s.value AS owner_json, julianday(c.updated_at) >= julianday(?) AS recent
    FROM cases c LEFT JOIN rounds r ON r.case_id = c.case_id AND r.round = c.round
    LEFT JOIN settings s ON s.key = ('round-owner:' || c.case_id)
    WHERE c.status = 'running' AND c.case_id IN (
      SELECT case_id FROM cases WHERE status = 'running' AND julianday(updated_at) >= julianday(?)
      UNION ALL
      SELECT substr(key, length('round-owner:') + 1) FROM settings WHERE key GLOB 'round-owner:*'
    ) ORDER BY julianday(c.updated_at) DESC, c.rowid DESC`, freshCutoffIso, freshCutoffIso);
  const counts = new Map<string, number>();
  let busyCaseId: string | undefined;
  for (const row of rows) {
    const c = CASES.read(row), slot = runningSlot(c, row["owner_json"] as string | null, row["recent"] === 1, now);
    if (!slot.active) continue;
    if (worktree && c.kind === worktree.kind && c.repo === worktree.repo && c.branch === worktree.branch && c.worktreePath === path) busyCaseId ??= c.caseId;
    const agent = String(row["round_agent"] ?? "").trim().toLowerCase() || slot.agent;
    if (agent && c.caseId !== excludeCaseId) counts.set(agent, (counts.get(agent) ?? 0) + 1);
  }
  return { counts, busyCaseId };
}
