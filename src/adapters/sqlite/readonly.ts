import { existsSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { normalizeWorktreePath } from "../fs/path.js";
import type { Row } from "./sql.js";

export interface RemindDbQuery {
  readonly repo?: string | null; readonly branch?: string | null;
  readonly headSha?: string | null;
  readonly worktreePath?: string | null; readonly terminalHandle?: string | null;
}
export interface ActiveWorkerRoundRef {
  readonly caseId: string; readonly worktreePath: string | null; readonly updatedAt: string; readonly startedAt: string | null;
}
export interface RemindDbState {
  readonly runningReviewUpdatedAt: string | null;
  readonly guidanceSetting: string | null; readonly activeWorkerRound: ActiveWorkerRoundRef | null;
  readonly latestRunningCaseUpdatedAt: string | null; readonly approvedPlanCaseId: string | null;
  readonly latestReviewedSha: string | null; readonly latestReviewedStatus: string | null;
}

/** Finds one row. A query that this ledger cannot answer, because another version of OwlGate wrote it, finds nothing. */
type Find = (sql: string, ...params: string[]) => Row | undefined;
const textAt = (row: Row | undefined, column: string): string | null => (row?.[column] == null ? null : String(row[column]));

function findActiveWorkerRound(find: Find, terminalHandle: string | undefined): ActiveWorkerRoundRef | null {
  if (!terminalHandle) return null;
  const row = find("SELECT c.case_id, c.worktree_path, c.updated_at, r.started_at FROM rounds r JOIN cases c ON c.case_id = r.case_id WHERE r.terminal_handle = ? AND c.status = 'running' ORDER BY c.updated_at DESC LIMIT 1", terminalHandle);
  const caseId = textAt(row, "case_id"), updatedAt = textAt(row, "updated_at");
  return caseId !== null && updatedAt !== null ? { caseId, worktreePath: textAt(row, "worktree_path"), updatedAt, startedAt: textAt(row, "started_at") } : null;
}

interface Place { readonly repo: string | undefined; readonly branch: string | undefined; readonly worktree: string | undefined }

/** The latest case of a branch, or else of the worktree. */
function findLatest(find: Find, columns: string, where: string, { repo, branch, worktree }: Place): Row | undefined {
  const latest = (scope: string, ...params: string[]) => find(`SELECT ${columns} FROM cases WHERE ${where} AND ${scope} ORDER BY updated_at DESC LIMIT 1`, ...params);
  return (repo && branch ? latest("repo = ? AND branch = ?", repo, branch) : undefined) ?? (worktree ? latest("worktree_path = ?", worktree) : undefined);
}

const findRunningReview = (find: Find, { repo, branch, worktree }: Place, headSha: string | null | undefined): Row | undefined =>
  repo && branch && worktree && headSha ? find(`SELECT MAX(c.updated_at) AS updated_at FROM cases c
    JOIN rounds r ON r.case_id = c.case_id AND r.round = c.round
    WHERE c.role = 'reviewer' AND c.kind = 'review' AND c.status = 'running'
      AND c.repo = ? AND c.branch = ? AND c.worktree_path = ?
      AND r.head_sha = ? AND r.ended_at IS NULL`, repo, branch, worktree, headSha) : undefined;

/** What a reminder hook needs, without the cost of opening the ledger for writing. Null when there is no ledger to read. */
export function readRemindDbState(dbPath: string, query: RemindDbQuery): RemindDbState | null {
  if (!dbPath || dbPath === ":memory:" || !existsSync(dbPath)) return null;
  let db: DatabaseSync | null = null;
  try {
    const opened = db = new DatabaseSync(dbPath, { readOnly: true });
    try { opened.exec("PRAGMA busy_timeout = 200;"); } catch {}
    const find: Find = (sql, ...params) => { try { return opened.prepare(sql).get(...params); } catch { return undefined; } };
    const place = { repo: query.repo?.trim() || undefined, branch: query.branch?.trim() || undefined, worktree: query.worktreePath ? normalizeWorktreePath(query.worktreePath) : undefined };
    const review = findLatest(find, "last_reviewed_sha, status", "role = 'reviewer' AND kind = 'review' AND status IN ('pass', 'skipped')", place);
    return {
      guidanceSetting: textAt(find("SELECT value FROM settings WHERE key = 'guidance'"), "value"),
      activeWorkerRound: findActiveWorkerRound(find, query.terminalHandle?.trim()),
      latestRunningCaseUpdatedAt: textAt(findLatest(find, "updated_at", "status = 'running'", { ...place, repo: undefined }), "updated_at"),
      runningReviewUpdatedAt: textAt(findRunningReview(find, place, query.headSha), "updated_at"),
      approvedPlanCaseId: textAt(findLatest(find, "case_id", "role = 'oracle' AND kind = 'plan' AND status = 'approve'", place), "case_id"),
      latestReviewedSha: textAt(review, "last_reviewed_sha"), latestReviewedStatus: textAt(review, "status"),
    };
  } catch { return null; } finally {
    try { db?.close(); } catch {}
  }
}
