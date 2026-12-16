import { existsSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { normalizeWorktreePath } from "../fs/path.js";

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

export function readRemindDbState(dbPath: string, query: RemindDbQuery): RemindDbState | null {
  if (!dbPath || dbPath === ":memory:" || !existsSync(dbPath)) return null;
  let db: DatabaseSync | null = null;
  try {
    db = new DatabaseSync(dbPath, { readOnly: true });
    try { db.exec("PRAGMA busy_timeout = 200;"); } catch {}
    const qRow = (sql: string, ...params: string[]): Record<string, unknown> | undefined => {
      try { return db!.prepare(sql).get(...params) as Record<string, unknown> | undefined; } catch { return undefined; }
    };
    const str = (row: Record<string, unknown> | undefined, k: string): string | null => (row && row[k] != null ? String(row[k]) : null);
    const guidanceSetting = str(qRow("SELECT value FROM settings WHERE key = 'guidance'"), "value");
    const handle = query.terminalHandle?.trim();
    const wRow = handle
      ? qRow("SELECT c.case_id, c.worktree_path, c.updated_at, r.started_at FROM rounds r JOIN cases c ON c.case_id = r.case_id WHERE r.terminal_handle = ? AND c.status = 'running' ORDER BY c.updated_at DESC LIMIT 1", handle)
      : undefined;
    const activeWorkerRound: ActiveWorkerRoundRef | null = wRow && wRow["case_id"] != null && wRow["updated_at"] != null
      ? { caseId: String(wRow["case_id"]), worktreePath: str(wRow, "worktree_path"), updatedAt: String(wRow["updated_at"]), startedAt: str(wRow, "started_at") }
      : null;
    const normWt = query.worktreePath ? normalizeWorktreePath(query.worktreePath) : null;
    const latestRunningCaseUpdatedAt = normWt
      ? str(qRow("SELECT updated_at FROM cases WHERE worktree_path = ? AND status = 'running' ORDER BY updated_at DESC LIMIT 1", normWt), "updated_at")
      : null;
    const repo = query.repo?.trim() || null, branch = query.branch?.trim() || null;
    const runningReviewUpdatedAt = repo && branch && normWt && query.headSha
      ? str(qRow(`SELECT MAX(c.updated_at) AS updated_at FROM cases c
          JOIN rounds r ON r.case_id = c.case_id AND r.round = c.round
          WHERE c.role = 'reviewer' AND c.kind = 'review' AND c.status = 'running'
            AND c.repo = ? AND c.branch = ? AND c.worktree_path = ?
            AND r.head_sha = ? AND r.ended_at IS NULL`, repo, branch, normWt, query.headSha), "updated_at")
      : null;
    const qScoped = (cols: string, filter: string): Record<string, unknown> | undefined => {
      const base = `SELECT ${cols} FROM cases WHERE ${filter}`, tail = "ORDER BY updated_at DESC LIMIT 1";
      return (repo && branch ? qRow(`${base} AND repo = ? AND branch = ? ${tail}`, repo, branch) : undefined)
        ?? (normWt ? qRow(`${base} AND worktree_path = ? ${tail}`, normWt) : undefined);
    };
    const planRow = qScoped("case_id", "role = 'oracle' AND kind = 'plan' AND status = 'approve'");
    const revRow = qScoped("last_reviewed_sha, status", "role = 'reviewer' AND kind = 'review' AND status IN ('pass', 'skipped')");
    return {
      guidanceSetting, activeWorkerRound, latestRunningCaseUpdatedAt, runningReviewUpdatedAt,
      approvedPlanCaseId: str(planRow, "case_id"), latestReviewedSha: str(revRow, "last_reviewed_sha"), latestReviewedStatus: str(revRow, "status"),
    };
  } catch { return null; }
  finally { try { db?.close(); } catch {} }
}
