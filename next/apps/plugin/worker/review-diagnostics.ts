import { existsSync } from "node:fs";
import { computeRoundsDurationMs } from "../../../adapters/fs/session-tokens.js";
import { SqliteV1Store } from "../../../adapters/sqlite/store.js";
import { decodeRoundOutcome } from "../../../kernel/round-outcome.js";
import type { RoundRecord } from "../../../ports/store.js";
import { type DiagnosticRound, startOfPeriod, type TraceRequest, type TraceResult } from "../review-diagnostics.js";
import { readReviewTrace } from "./review-trace.js";

/** The reviews of the last week in the ledger of this machine, and what a reviewer did in one of them. */
function describeRound({ agent, result }: RoundRecord): Pick<DiagnosticRound, "agent" | "outcome"> | null {
  const outcome = decodeRoundOutcome(result), wasRun = !outcome?.skipped && !outcome?.carriedForwardFrom;
  return agent && wasRun ? { agent, outcome: outcome?.verdict ?? null } : null;
}

/** Null when there is no ledger yet: a question must not create one. */
function readLedger<T>(file: string, read: (store: SqliteV1Store) => T): T | null {
  if (!existsSync(file)) return null;
  try {
    const store = new SqliteV1Store(file, { readOnly: true });
    try { return read(store); } finally { store.close(); }
  } catch { return null; }
}

export function listDiagnosticRounds(file: string, now: number): DiagnosticRound[] | null {
  return readLedger(file, (store) => store.reportActivity(new Date(startOfPeriod("week", now)).toISOString()).flatMap(({ round, worktreePath, repo, role }) => {
    const told = role === "reviewer" ? describeRound(round) : null, { caseId, startedAt } = round;
    return told ? [{ caseId, round: round.round, path: worktreePath, repo, startedAt, durationMs: computeRoundsDurationMs([round]), ...told }] : [];
  }));
}

/** The request names all that the panel knows of the round, so that nobody can read another session by a guess. */
export async function traceRound(file: string, { caseId, round, path, startedAt, excerpts }: TraceRequest, now: number): Promise<TraceResult> {
  const record = readLedger(file, (store) => {
    const found = store.getCase(caseId), asked = store.getRound(caseId, round), isSame = found?.role === "reviewer" && found.worktreePath === path && asked?.startedAt === startedAt;
    return asked && isSame && Date.parse(startedAt) >= startOfPeriod("week", now) && describeRound(asked) ? asked : null;
  });
  return record ? readReviewTrace(record, excerpts === true) : { events: [], reason: "unavailable" };
}
