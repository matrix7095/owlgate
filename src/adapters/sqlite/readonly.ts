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

export function readRemindDbState(dbPath: string, query: RemindDbQuery): RemindDbState | null {
  if (!dbPath || dbPath === ":memory:" || !existsSync(dbPath)) return null;
  let db: DatabaseSync | null = null;
  try {
    db = new DatabaseSync(dbPath, { readOnly: true });
    try {
      db.exec("PRAGMA busy_timeout = 200;");
    } catch {
    }
    const qRow = (sql: string, ...params: string[]): Record<string, unknown> | undefined => {
      try {
        return db!.prepare(sql).get(...params) as Record<string, unknown> | undefined;
      } catch {
        return undefined;
      }
    };
    const strOrNull = (row: Record<string, unknown> | undefined, k: string): string | null =>
      row && row[k] != null ? String(row[k]) : null;

    const guidanceSetting = strOrNull(qRow("SELECT value FROM settings WHERE key = 'guidance'"), "value");
    const handle = query.terminalHandle?.trim();
    const workerRow = handle
      ? qRow(
          "SELECT c.case_id, c.worktree_path, c.updated_at, r.started_at " +
            "FROM rounds r JOIN cases c ON c.case_id = r.case_id " +
            "WHERE r.terminal_handle = ? AND c.status = 'running' ORDER BY c.updated_at DESC LIMIT 1",
          handle,
        )
      : undefined;
    const activeWorkerRound: ActiveWorkerRoundRef | null =
      workerRow && workerRow["case_id"] != null && workerRow["updated_at"] != null
        ? {
            caseId: String(workerRow["case_id"]),
            worktreePath: strOrNull(workerRow, "worktree_path"),
            updatedAt: String(workerRow["updated_at"]),
            startedAt: strOrNull(workerRow, "started_at"),
          }
        : null;

    const normWt = query.worktreePath ? normalizeWorktreePath(query.worktreePath) : null;
    const latestRunningCaseUpdatedAt = normWt
      ? strOrNull(
          qRow(
            "SELECT updated_at FROM cases WHERE worktree_path = ? AND status = 'running' " +
              "ORDER BY updated_at DESC LIMIT 1",
            normWt,
          ),
          "updated_at",
        )
      : null;

    const repo = query.repo?.trim() || null;
    const branch = query.branch?.trim() || null;
    const qScopedCase = (cols: string, filter: string): Record<string, unknown> | undefined => {
      const base = `SELECT ${cols} FROM cases WHERE ${filter}`;
      const tail = "ORDER BY updated_at DESC LIMIT 1";
      return (
        (repo && branch ? qRow(`${base} AND repo = ? AND branch = ? ${tail}`, repo, branch) : undefined) ??
        (normWt ? qRow(`${base} AND worktree_path = ? ${tail}`, normWt) : undefined)
      );
    };

    const planRow = qScopedCase("case_id", "role = 'oracle' AND kind = 'plan' AND status = 'approve'");
    const revRow = qScopedCase(
      "last_reviewed_sha, status",
      "role = 'reviewer' AND kind = 'review' AND status IN ('pass', 'skipped')",
    );
    return {
      guidanceSetting,
      activeWorkerRound,
      latestRunningCaseUpdatedAt,
      approvedPlanCaseId: strOrNull(planRow, "case_id"),
      latestReviewedSha: strOrNull(revRow, "last_reviewed_sha"),
      latestReviewedStatus: strOrNull(revRow, "status"),
    };
  } catch {
    return null;
  } finally {
    try {
      db?.close();
    } catch {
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
