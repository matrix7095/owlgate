import { computeRoundsDurationMs, LocalTranscriptTokenResolver } from "../../../adapters/fs/session-tokens.js";
import type { SqliteV1Store } from "../../../adapters/sqlite/store.js";
import { parseRoundResultJson } from "../../../kernel/case-summary.js";
import type { CaseRecord } from "../../../ports/store.js";

type Activity = ReturnType<SqliteV1Store["reportActivity"]>;
type Session = { model: string; mixed: boolean; rows: Activity };

function estimateUsage(sessions: Map<string, Session>, home?: string) {
  const resolver = new LocalTranscriptTokenResolver(home);
  const byModel = new Map<string, { model: string; sessions: number; tokens: number }>();
  let counted = 0, total = 0, mixed = 0;
  for (const { model, rows, mixed: ambiguous } of sessions.values()) {
    if (ambiguous) { mixed++; continue; }
    for (const { worktreePath, round } of rows) {
      const match = resolver.resolveCaseRoundTranscripts(worktreePath, [round]);
      if (match.roundSessionIds[0] !== round.sessionId || match.caseTokens === null) continue;
      const item = byModel.get(model) ?? { model, sessions: 0, tokens: 0 };
      item.tokens += match.caseTokens;
      item.sessions++;
      byModel.set(model, item);
      counted++;
      total += match.caseTokens;
      break;
    }
  }
  return {
    basis: "whole_session_estimate", sessions: counted, totalTokens: counted ? total : null,
    ambiguousModelSessions: mixed, unmatchedSessions: sessions.size - counted - mixed,
    models: [...byModel.values()].sort((a, b) => b.tokens - a.tokens),
  };
}

export function summarizeActivity(rows: Activity, usageRequested: boolean, home?: string) {
  const models = new Map<string, { model: string; rounds: number; timedRounds: number; durationMs: number | null }>();
  const blocks = new Map<string, { caseId: string; status: string; blocks: number }>();
  const sessions = new Map<string, Session>();
  let dispatchedReviewerRounds = 0, reusedSessions = 0, carriedForward = 0, policySkips = 0, manualSkips = 0, unidentifiedRounds = 0;
  for (const row of rows) {
    const { round: r, role, status, prevSession, prevTerminal } = row;
    if (role === "reviewer") {
      const result = parseRoundResultJson(r.result);
      if (result?.["skipped"] === true) {
        if (result["policySkip"] === true) policySkips++;
        else manualSkips++;
        continue;
      }
      if (result?.["carried_forward_from"]) { carriedForward++; continue; }
      if (result?.["verdict"] === "BLOCK") {
        const item = blocks.get(r.caseId) ?? { caseId: r.caseId, status, blocks: 0 };
        item.blocks++;
        blocks.set(r.caseId, item);
      }
      if (r.agent) {
        dispatchedReviewerRounds++;
        const reused = r.sessionId && prevSession ? r.sessionId === prevSession : r.terminalHandle && r.terminalHandle === prevTerminal;
        if (reused) reusedSessions++;
      }
    }
    if (!r.agent) continue;
    const model = r.model ? `${r.agent}/${r.model}` : "unknown";
    const item = models.get(model) ?? { model, rounds: 0, timedRounds: 0, durationMs: null };
    item.rounds++;
    const elapsed = computeRoundsDurationMs([r]);
    if (elapsed !== null) { item.timedRounds++; item.durationMs = (item.durationMs ?? 0) + elapsed; }
    models.set(model, item);
    if (!usageRequested) continue;
    if (!r.sessionId) { unidentifiedRounds++; continue; }
    const key = JSON.stringify([r.agent, r.sessionId]);
    const session = sessions.get(key) ?? { model, mixed: false, rows: [] as Activity };
    session.mixed ||= row.mixedModel || session.model !== model;
    session.rows.push(row);
    sessions.set(key, session);
  }
  const activity = {
    dispatchedReviewerRounds, reusedSessions, carriedForward, manualSkips, policySkips,
    repeatedBlocks: [...blocks.values()].filter((b) => b.blocks > 1).sort((a, b) => b.blocks - a.blocks),
    models: [...models.values()].sort((a, b) => (b.durationMs ?? 0) - (a.durationMs ?? 0)),
  };
  const usage = usageRequested ? { ...estimateUsage(sessions, home), unidentifiedRounds } : null;
  return { activity, usage };
}

export function actionList(cases: readonly CaseRecord[], decisions: readonly {
  caseId: string; reviewStatus: string; repo: string | null; branch: string | null;
}[]) {
  const order = ["human", "tampered", "error", "block"];
  const items: { caseId: string; status: string; repo: string | null; branch: string | null; next: string }[] = cases.filter((c) => order.includes(c.status)).map(({ caseId, status, repo, branch }) => ({
    caseId, status, repo, branch, next: "owlgate why " + caseId,
  })).sort((a, b) => order.indexOf(a.status) - order.indexOf(b.status));
  for (const d of decisions) {
    if (d.reviewStatus === "pending") items.push({ caseId: d.caseId, repo: d.repo, branch: d.branch, status: "pending", next: "owlgate why " + d.caseId });
  }
  return items;
}
