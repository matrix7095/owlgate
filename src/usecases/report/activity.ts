import { computeRoundsDurationMs, LocalTranscriptTokenResolver } from "../../adapters/fs/session-tokens.js";
import type { SqliteV1Store } from "../../adapters/sqlite/store.js";
import { median } from "../../kernel/review-quality.js";
import { decodeRoundOutcome, isInterrupted, type RoundOutcome } from "../../kernel/round-outcome.js";
import { phaseSummary } from "../worker/timing.js";

/** What the agents did in the rounds of a report: how many ran, how long they took, and what their sessions used. */
type ActivityRow = ReturnType<SqliteV1Store["reportActivity"]>[number];
interface Run extends ActivityRow { readonly outcome: RoundOutcome | null }

const isReviewer = (r: Run): boolean => r.role === "reviewer";
/** The verdict comes from an earlier round, so nobody worked on this one. */
const isPassedOn = ({ outcome }: Run): boolean => Boolean(outcome?.skipped || outcome?.carriedForwardFrom);
const count = <T>(list: readonly T[], isCounted: (item: T) => unknown): number => list.filter(isCounted).length;

export function summarizeActivity(rows: readonly ActivityRow[], usageRequested: boolean, home?: string) {
  const runs: Run[] = [];
  const planConfirmations: { caseId: string; round: number; confirmedFrom: string; startedAt: string }[] = [];
  for (const row of rows) {
    const outcome = decodeRoundOutcome(row.round.result);
    if (row.kind === "plan" && outcome?.confirmed) {
      const { caseId, round, startedAt } = row.round;
      if (row.role === "oracle" && outcome.effectiveResult === "APPROVE" && outcome.confirmedFrom === `${caseId}/r${round - 1}`) {
        planConfirmations.push({ caseId, round, confirmedFrom: outcome.confirmedFrom, startedAt });
      }
    } else {
      runs.push({ ...row, outcome });
    }
  }
  const reviews = runs.filter(isReviewer), skipped = reviews.filter((r) => r.outcome?.skipped), judged = reviews.filter((r) => !isPassedOn(r));
  const worked = runs.filter((r) => r.round.agent && !r.outcome?.recoveredFrom && !(isReviewer(r) && isPassedOn(r))), dispatched = worked.filter(isReviewer), timings = phaseSummary();
  for (const { outcome } of judged) timings.add(outcome?.timingMs);
  const activity = {
    performance: groupPerformance(runs), recoveredReviews: count(judged, (r) => r.outcome?.recoveredFrom), retries: dispatched.reduce((n, { outcome }) => n + Math.max(0, (outcome?.attempts ?? 0) - 1), 0),
    timings: timings.totals, dispatchedReviewerRounds: dispatched.length, reusedSessions: count(dispatched, isSessionReused), carriedForward: reviews.length - skipped.length - judged.length,
    manualSkips: count(skipped, (r) => !r.outcome?.policySkip), policySkips: count(skipped, (r) => r.outcome?.policySkip), repeatedBlocks: findRepeatedBlocks(judged), models: timeModels(worked),
  };
  // A recovered BLOCK can have later rounds, so use the full activity window.
  const recoveredReviewIds = new Set(judged.flatMap(({ kind, round, outcome }) =>
    kind === "review" && round.endedAt && outcome?.verdict && outcome.recoveredFrom ? [outcome.recoveredFrom] : []));
  return { activity, planConfirmations, recoveredReviewIds, usage: usageRequested ? estimateUsage(worked, home) : null };
}

const isSessionReused = ({ round: r, prevSession, prevTerminal }: Run): boolean => (r.sessionId && prevSession ? r.sessionId === prevSession : Boolean(r.terminalHandle) && r.terminalHandle === prevTerminal);

const findRepeatedBlocks = (judged: readonly Run[]) =>
  [...Map.groupBy(judged.filter((r) => r.outcome?.verdict === "BLOCK"), (r) => r.round.caseId)].map(([caseId, own]) => ({ caseId, status: own[0]!.status, blocks: own.length })).filter((b) => b.blocks > 1).sort((a, b) => b.blocks - a.blocks);

const modelName = ({ round: { agent, model } }: Run): string => (model ? `${agent}/${model}` : "unknown");

const timeModels = (worked: readonly Run[]) => [...Map.groupBy(worked, modelName)].map(([model, own]) => {
  const times = own.flatMap((r) => computeRoundsDurationMs([r.round]) ?? []);
  return { model, rounds: own.length, timedRounds: times.length, durationMs: times.length > 0 ? times.reduce((a, b) => a + b, 0) : null };
}).sort((a, b) => (b.durationMs ?? 0) - (a.durationMs ?? 0));

/** Rounds that can be compared: the same model, task, version and size of the change. */
function groupPerformance(runs: readonly Run[]) {
  const describe = ({ round: r, kind, outcome }: Run) => ({ model: `${r.agent}/${r.model ?? "unknown"}`, kind, version: r.cliVersion ?? "unknown", files: sizeClass(outcome?.reviewScope?.["fileCount"]) });
  return [...Map.groupBy(runs.filter((r) => r.round.agent && !isPassedOn(r)), (r) => JSON.stringify(describe(r))).values()].map((own) => {
    const fresh = own.filter((r) => !r.outcome?.recoveredFrom), rulings = fresh.flatMap((r) => (r.kind === "arbitrate" ? r.outcome?.rulings ?? [] : [])), times = fresh.flatMap(readAnswerTime).sort((a, b) => a - b);
    return {
      ...describe(own[0]!), rounds: fresh.length, interrupted: count(fresh, (r) => isInterrupted(r.round)), recovered: own.length - fresh.length, blocks: count(fresh, (r) => r.outcome?.verdict === "BLOCK"),
      upheld: count(rulings, (r) => r.ruling === "upheld"), overruled: count(rulings, (r) => r.ruling === "overruled"), repeatedSnapshot: count(fresh, (r) => r.outcome?.reviewScope?.["earlierCaseId"]),
      timedRounds: times.length, medianMs: median(times), p90Ms: times[Math.ceil(times.length * 0.9) - 1] ?? null,
    };
  });
}
const sizeClass = (files: unknown): string => (typeof files !== "number" ? "unknown" : files <= 5 ? "0-5" : files <= 20 ? "6-20" : "21+");

/** Only a round with an answer tells how long an answer takes. */
function readAnswerTime({ round: { startedAt, endedAt }, kind, outcome }: Run): readonly number[] {
  const ms = Date.parse(endedAt ?? "") - Date.parse(startedAt);
  return (kind === "review" ? outcome?.verdict : outcome?.result) && ms > 0 ? [ms] : [];
}

/** A transcript covers a whole session, so its tokens count once. They are not divided between models. */
function estimateUsage(worked: readonly Run[], home: string | undefined) {
  const identified = worked.filter((r) => r.round.sessionId), sessions = [...Map.groupBy(identified, (r) => JSON.stringify([r.round.agent, r.round.sessionId])).values()], transcripts = new LocalTranscriptTokenResolver(home);
  const clear = sessions.filter((own) => own.every((r) => !r.mixedModel && modelName(r) === modelName(own[0]!)));
  const found = clear.flatMap((own) => { const tokens = readSessionTokens(own, transcripts); return tokens === null ? [] : [{ model: modelName(own[0]!), tokens }]; }), sum = (list: typeof found) => list.reduce((n, s) => n + s.tokens, 0);
  return {
    basis: "whole_session_estimate", matchedPercent: sessions.length > 0 ? Math.round(1000 * found.length / sessions.length) / 10 : null, sessions: found.length, totalTokens: found.length > 0 ? sum(found) : null,
    ambiguousModelSessions: sessions.length - clear.length, unmatchedSessions: clear.length - found.length,
    models: [...Map.groupBy(found, (s) => s.model)].map(([model, own]) => ({ model, sessions: own.length, tokens: sum(own) })).sort((a, b) => b.tokens - a.tokens), unidentifiedRounds: worked.length - identified.length,
  };
}

function readSessionTokens(session: readonly Run[], transcripts: LocalTranscriptTokenResolver): number | null {
  for (const { worktreePath, round } of session) {
    const { caseTokens, roundSessionIds } = transcripts.resolveCaseRoundTranscripts(worktreePath, [round]);
    if (roundSessionIds[0] === round.sessionId && caseTokens !== null) return caseTokens;
  }
  return null;
}
