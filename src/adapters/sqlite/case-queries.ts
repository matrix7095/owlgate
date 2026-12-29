import type { CaseFilter, CaseRecord, FindingRecord, RoundRecord } from "../../ports/store.js";
import { normalizeWorktreePath } from "../fs/path.js";
import { runningSlot } from "./round-owner.js";
import type { Row, Sql } from "./sql.js";
import { CASES, FINDINGS, readByCase, ROUNDS, selectRecent } from "./tables.js";

export interface CaseHistory { readonly c: CaseRecord; readonly rounds: readonly RoundRecord[]; readonly findings: readonly FindingRecord[] }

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
export const readStatusWindow = (sql: Sql, repo: string | null | undefined, limit: number | "all", annotate: (c: CaseRecord) => CaseRecord): { readonly entries: readonly CaseHistory[]; readonly hasMore: boolean } =>
  sql.transaction(() => {
    const rows = sql.db.prepare(`SELECT * FROM cases ${repo ? "WHERE repo = ?" : ""} ORDER BY updated_at DESC, rowid DESC LIMIT ?`).all(...(repo ? [repo] : []), limit === "all" ? -1 : limit + 1) as Row[];
    const shown = limit === "all" ? rows : rows.slice(0, limit);
    return { entries: withHistory(sql, shown.map((row) => annotate(CASES.read(row)))), hasMore: shown.length < rows.length };
  }, "BEGIN");

export const readReviewerCasesHistory = (sql: Sql, filter: { readonly sinceIso: string; readonly repo?: string | null; readonly limit?: number }): readonly CaseHistory[] =>
  sql.transaction(() => withHistory(sql, selectRecent(sql, "cases", CASES, [["role = ?", "reviewer"], ["kind = ?", "review"], ["repo = ?", filter.repo]], { column: "updated_at", since: filter.sinceIso }, filter.limit)), "BEGIN");

/** The case and round that judged a commit, by at least four digits of its ID. */
export function findByCommit(sql: Sql, ref: string, repo?: string): { readonly caseId: string; readonly round: number | null } | "ambiguous" | null {
  if (!/^[a-f0-9]{4,64}$/i.test(ref)) return null;
  const lo = ref.toLowerCase(), hi = `${lo}\uffff`;
  const scope = repo ? " AND c.repo = ?" : "";
  const params = repo ? [lo, hi, repo] : [lo, hi];
  const matches = sql.all(`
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
  const [row] = matches;
  return row ? { caseId: String(row["case_id"]), round: row["round"] as number | null } : null;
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
