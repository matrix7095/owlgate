import { existsSync } from "node:fs";
import { computeRoundsDurationMs } from "../../../adapters/fs/session-tokens.js";
import { defaultV1DbPath, SqliteV1Store } from "../../../adapters/sqlite/store.js";
import { parseRoundResultJson } from "../../../kernel/case-summary.js";
import type { RoundRecord } from "../../../ports/store.js";
import { startOfPeriod, type DiagnosticRound, type TraceRequest, type TraceResult } from "../review-diagnostics.js";
import { readReviewTrace } from "./review-trace.js";
import type { WorkerContext } from "./types.js";

function eligible(r: RoundRecord): Pick<DiagnosticRound, "agent" | "outcome"> | null {
  const result = parseRoundResultJson(r.result);
  if (!r.agent || result?.["skipped"] === true || result?.["carried_forward_from"]) return null;
  const verdict = result?.["verdict"];
  return { agent: r.agent, outcome: verdict === "PASS" || verdict === "BLOCK" ? verdict : null };
}

function readLedger<T>(file: string, fn: (store: SqliteV1Store) => T): T | null {
  if (!existsSync(file)) return null;
  try {
    const db = new SqliteV1Store(file, { readOnly: true });
    try { return fn(db); } finally { db.close(); }
  } catch { return null; }
}

export function listDiagnosticRounds(file: string, now: number): DiagnosticRound[] | null {
  return readLedger(file, (db) => db.reportActivity(new Date(startOfPeriod("week", now)).toISOString()).flatMap(({ round: r, worktreePath, repo, role }) => {
    const evidence = role === "reviewer" && eligible(r);
    if (!evidence) return [];
    return [{ caseId: r.caseId, round: r.round, agent: evidence.agent, path: worktreePath, repo, startedAt: r.startedAt,
      durationMs: computeRoundsDurationMs([r]), outcome: evidence.outcome }];
  }));
}

export function registerReviewDiagnostics(ctx: WorkerContext) {
  const file = ctx.deps.v1DbPath ?? defaultV1DbPath();
  ctx.on<{ hostId: string }, DiagnosticRound[] | null>("reviewDiagnostics.list", async (req) =>
    req?.hostId === "local" && ctx.state.activeHostId === "local" ? listDiagnosticRounds(file, ctx.nowFn()) : null);
  ctx.on<TraceRequest & { hostId: string }, TraceResult>("reviewDiagnostics.trace", async (req) => {
    const unavailable: TraceResult = { events: [], reason: "unavailable" };
    if (req?.hostId !== "local" || ctx.state.activeHostId !== "local") return unavailable;
    const record = readLedger(file, (db) => {
      const c = db.getCase(req.caseId), r = db.getRound(req.caseId, req.round);
      return c?.role === "reviewer" && c.worktreePath === req.path && r && r.startedAt === req.startedAt &&
        Date.parse(r.startedAt) >= startOfPeriod("week", ctx.nowFn()) && eligible(r) ? r : null;
    });
    return record ? readReviewTrace(record, req.excerpts === true) : unavailable;
  });
}
