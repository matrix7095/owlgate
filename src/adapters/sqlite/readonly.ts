import { existsSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { isRunningCaseFresh } from "../../kernel/review-loop.js";
import { normalizeWorktreePath } from "../fs/path.js";

export interface RemindDbQuery {
  readonly repo?: string | null;
  readonly branch?: string | null;
  readonly worktreePath?: string | null;
  readonly terminalHandle?: string | null;
}

export interface ActiveWorkerRoundRef {
  readonly caseId: string;
  readonly worktreePath: string | null;
  readonly updatedAt: string;
  readonly startedAt: string | null;
}

export interface RemindDbState {
  readonly guidanceSetting: string | null;
  readonly activeWorkerRound: ActiveWorkerRoundRef | null;
  readonly latestRunningCaseUpdatedAt: string | null;
  readonly approvedPlanCaseId: string | null;
  readonly latestReviewedSha: string | null;
  readonly latestReviewedStatus: string | null;
}

/**
 * Strictly read-only SQLite query for `owlgate remind` and `INV-07` worker detection.
 * Returns `null` immediately when the DB file does not exist (never creates or migrates DB).
 */
export function readRemindDbState(
  dbPath: string,
  query: RemindDbQuery,
): RemindDbState | null {
  if (!dbPath || dbPath === ":memory:" || !existsSync(dbPath)) {
    return null;
  }

  let db: DatabaseSync | null = null;
  try {
    db = new DatabaseSync(dbPath, { readOnly: true });
    try {
      db.exec("PRAGMA busy_timeout = 200;");
    } catch {
      // Ignore pragma failures on strictly read-only handles.
    }

    let guidanceSetting: string | null = null;
    try {
      const row = db
        .prepare("SELECT value FROM settings WHERE key = 'guidance'")
        .get() as Record<string, unknown> | undefined;
      if (row && row["value"] != null) guidanceSetting = String(row["value"]);
    } catch {
      guidanceSetting = null;
    }

    let activeWorkerRound: ActiveWorkerRoundRef | null = null;
    const handle = query.terminalHandle?.trim();
    if (handle) {
      try {
        const row = db
          .prepare(
            `SELECT c.case_id, c.worktree_path, c.updated_at, r.started_at
             FROM rounds r
             JOIN cases c ON c.case_id = r.case_id
             WHERE r.terminal_handle = ? AND c.status = 'running'
             ORDER BY c.updated_at DESC
             LIMIT 1`,
          )
          .get(handle) as Record<string, unknown> | undefined;
        if (row && row["case_id"] != null && row["updated_at"] != null) {
          activeWorkerRound = {
            caseId: String(row["case_id"]),
            worktreePath: row["worktree_path"] == null ? null : String(row["worktree_path"]),
            updatedAt: String(row["updated_at"]),
            startedAt: row["started_at"] == null ? null : String(row["started_at"]),
          };
        }
      } catch {
        activeWorkerRound = null;
      }
    }

    const normWt = query.worktreePath ? normalizeWorktreePath(query.worktreePath) : null;
    let latestRunningCaseUpdatedAt: string | null = null;
    if (normWt) {
      try {
        const row = db
          .prepare(
            `SELECT updated_at FROM cases
             WHERE worktree_path = ? AND status = 'running'
             ORDER BY updated_at DESC
             LIMIT 1`,
          )
          .get(normWt) as Record<string, unknown> | undefined;
        if (row && row["updated_at"] != null) {
          latestRunningCaseUpdatedAt = String(row["updated_at"]);
        }
      } catch {
        latestRunningCaseUpdatedAt = null;
      }
    }

    const repo = query.repo?.trim() || null;
    const branch = query.branch?.trim() || null;

    let approvedPlanCaseId: string | null = null;
    try {
      let row: Record<string, unknown> | undefined;
      if (repo && branch) {
        row = db
          .prepare(
            `SELECT case_id FROM cases
             WHERE role = 'oracle' AND kind = 'plan' AND status = 'approve'
               AND repo = ? AND branch = ?
             ORDER BY updated_at DESC
             LIMIT 1`,
          )
          .get(repo, branch) as Record<string, unknown> | undefined;
      }
      if (!row && normWt) {
        row = db
          .prepare(
            `SELECT case_id FROM cases
             WHERE role = 'oracle' AND kind = 'plan' AND status = 'approve'
               AND worktree_path = ?
             ORDER BY updated_at DESC
             LIMIT 1`,
          )
          .get(normWt) as Record<string, unknown> | undefined;
      }
      if (row && row["case_id"] != null) {
        approvedPlanCaseId = String(row["case_id"]);
      }
    } catch {
      approvedPlanCaseId = null;
    }

    let latestReviewedSha: string | null = null;
    let latestReviewedStatus: string | null = null;
    try {
      let row: Record<string, unknown> | undefined;
      if (repo && branch) {
        row = db
          .prepare(
            `SELECT last_reviewed_sha, status FROM cases
             WHERE role = 'reviewer' AND kind = 'review' AND status IN ('pass', 'skipped')
               AND repo = ? AND branch = ?
             ORDER BY updated_at DESC
             LIMIT 1`,
          )
          .get(repo, branch) as Record<string, unknown> | undefined;
      }
      if (!row && normWt) {
        row = db
          .prepare(
            `SELECT last_reviewed_sha, status FROM cases
             WHERE role = 'reviewer' AND kind = 'review' AND status IN ('pass', 'skipped')
               AND worktree_path = ?
             ORDER BY updated_at DESC
             LIMIT 1`,
          )
          .get(normWt) as Record<string, unknown> | undefined;
      }
      if (row) {
        latestReviewedSha = row["last_reviewed_sha"] == null ? null : String(row["last_reviewed_sha"]);
        latestReviewedStatus = row["status"] == null ? null : String(row["status"]);
      }
    } catch {
      latestReviewedSha = null;
      latestReviewedStatus = null;
    }

    return {
      guidanceSetting,
      activeWorkerRound,
      latestRunningCaseUpdatedAt,
      approvedPlanCaseId,
      latestReviewedSha,
      latestReviewedStatus,
    };
  } catch {
    return null;
  } finally {
    try {
      db?.close();
    } catch {
      // ignore close errors
    }
  }
}

/**
 * Read-only check for INV-07: true only when `terminalHandle` belongs to a fresh
 * `'running'` round within `maxAgeMs`. Stale/crashed cases return `false` so kept-open
 * terminals are never permanently blocked.
 */
export function isActiveWorkerTerminalInDb(
  dbPath: string,
  terminalHandle: string | null | undefined,
  nowMs: number,
  maxAgeMs: number,
): boolean {
  const handle = terminalHandle?.trim();
  if (!handle) return false;
  const state = readRemindDbState(dbPath, { terminalHandle: handle });
  if (!state?.activeWorkerRound) return false;
  const refTs = state.activeWorkerRound.updatedAt || state.activeWorkerRound.startedAt;
  return isRunningCaseFresh(refTs, nowMs, maxAgeMs);
}
