import { canonicalProjectPathKey } from "../../adapters/fs/project-path.js";
import { decodeRoundOutcome, nonEmptyString, type RoundOutcome } from "../../kernel/round-outcome.js";
import type { CaseKind, CaseRecord, RoundRecord } from "../../ports/store.js";

/** The cases that need a person. A failed run leaves this list once a later run has judged the same thing. */
export interface ReportActionItem { readonly caseId: string; readonly status: string; readonly repo: string | null; readonly branch: string | null; readonly next: string }
export interface ReportSupersededErrorItem {
  readonly caseId: string; readonly kind: CaseKind; readonly repo: string | null; readonly branch: string | null;
  readonly supersededByCaseId: string; readonly supersededByRound: number; readonly supersededAt: string; readonly next: string;
}
interface Evidence {
  /** The last round of each case, and every ended round of the cases that were let through. */
  readonly rounds?: ReadonlyMap<string, RoundRecord>; readonly successRounds?: ReadonlyMap<string, readonly RoundRecord[]>;
}
interface PendingDecision { readonly caseId: string; readonly reviewStatus: string; readonly repo: string | null; readonly branch: string | null }
interface Success { readonly key: string; readonly caseId: string; readonly round: number; readonly startedMs: number; readonly endedMs: number; readonly endedAt: string }

const MOST_URGENT_FIRST: readonly string[] = ["human", "tampered", "error", "block"];
const parseMs = (iso: string | null): number => Date.parse(iso ?? "");
const nextStep = (caseId: string): string => `owlgate why ${caseId}`;

export function partitionReportAttention(cases: readonly CaseRecord[], decisions: readonly PendingDecision[], { rounds = new Map(), successRounds = new Map() }: Evidence = {}) {
  const successes = cases.flatMap((c) => findSuccesses(c, successRounds.get(c.caseId) ?? [rounds.get(c.caseId)].filter((r) => r !== undefined))).sort((a, b) => a.endedMs - b.endedMs || a.caseId.localeCompare(b.caseId) || a.round - b.round);
  const errors = cases.filter((c) => c.status === "error"), supersededErrors = errors.flatMap((c): ReportSupersededErrorItem[] => {
    const later = findLaterSuccess(c, rounds.get(c.caseId), successes);
    return later ? [{ caseId: c.caseId, kind: c.kind, repo: c.repo, branch: c.branch, supersededByCaseId: later.caseId, supersededByRound: later.round, supersededAt: later.endedAt, next: nextStep(c.caseId) }] : [];
  }).sort((a, b) => parseMs(b.supersededAt) - parseMs(a.supersededAt) || a.caseId.localeCompare(b.caseId)), settled = new Set(supersededErrors.map((e) => e.caseId));
  const waiting = cases.filter((c) => MOST_URGENT_FIRST.includes(c.status) && !settled.has(c.caseId)).sort((a, b) => MOST_URGENT_FIRST.indexOf(a.status) - MOST_URGENT_FIRST.indexOf(b.status));
  const attention: readonly ReportActionItem[] = [
    ...waiting.map(({ caseId, status, repo, branch }) => ({ caseId, status, repo, branch, next: nextStep(caseId) })),
    ...decisions.filter((d) => d.reviewStatus === "pending").map(({ caseId, repo, branch }) => ({ caseId, repo, branch, status: "pending", next: nextStep(caseId) })),
  ];
  return { attention, supersededErrors, errorSummary: { total: errors.length, unresolved: errors.length - supersededErrors.length, superseded: supersededErrors.length } };
}

const canonicalPath = (path: string | null): string | null => { const known = nonEmptyString(path); return known && (canonicalProjectPathKey(known) || known); };
const isReview = (c: CaseRecord): boolean => c.role === "reviewer" && c.kind === "review";
const isPlan = (c: CaseRecord): boolean => c.role === "oracle" && c.kind === "plan";

/** Both queues use the same scoped evidence. The original cases stay in history. */
export function actionableReportCases(cases: readonly CaseRecord[], rounds: ReadonlyMap<string, RoundRecord>, recoveredReviewIds: ReadonlySet<string>): readonly CaseRecord[] {
  const key = (c: CaseRecord, ref: string) => JSON.stringify([c.repo, c.worktreePath, ref]);
  const answered = new Set(cases.flatMap((c) => {
    if (!isPlan(c) || (c.status !== "approve" && c.status !== "decided")) return [];
    const round = rounds.get(c.caseId), outcome = decodeRoundOutcome(round?.result);
    if (!round?.endedAt || !outcome?.planHash || outcome.planHash !== c.planHash) return [];
    const settled = c.status === "approve" ? outcome.effectiveResult === "APPROVE"
      : outcome.result === "NO_CHANGE" && outcome.effectiveResult === "NO_CHANGE" && outcome.projectSource && outcome.summary && outcome.revisitWhen;
    return settled ? outcome.answeredPlanQuestions.map((ref) => key(c, ref)) : [];
  }));
  return cases.filter((c) => {
    if (c.status !== "human") return true;
    const outcome = decodeRoundOutcome(rounds.get(c.caseId)?.result);
    if (isReview(c)) return !(recoveredReviewIds.has(c.caseId) && outcome?.attention === "reviewer_question");
    return !(isPlan(c) && outcome?.effectiveResult === "ASK_OWNER" && answered.has(key(c, `${c.caseId}/r${c.round}`)));
  });
}

/** What was judged: the commit, together with the base of a review or the text of a plan. Null unless every part is known. */
function snapshotKey(c: CaseRecord, headSha: string | null, version: string | null): string | null {
  const branch = nonEmptyString(c.branch), parts = [branch === "HEAD" ? null : branch, canonicalPath(c.worktreePath), nonEmptyString(headSha), nonEmptyString(version), ...(isPlan(c) ? [canonicalPath(c.planPath)] : [])];
  return parts.every(Boolean) ? JSON.stringify([c.kind, c.repo.toLowerCase(), ...parts]) : null;
}

/** The rounds in which an agent judged the work itself and let it through. */
function findSuccesses(c: CaseRecord, rounds: readonly RoundRecord[]): readonly Success[] {
  if (!(isReview(c) && c.status === "pass") && !(isPlan(c) && c.status === "approve")) return [];
  return rounds.flatMap((r) => {
    const outcome = decodeRoundOutcome(r.result), endedAt = nonEmptyString(r.endedAt), startedMs = parseMs(r.startedAt), endedMs = parseMs(endedAt);
    if (!outcome || !nonEmptyString(r.agent) || !endedAt || Number.isNaN(startedMs + endedMs) || isTakenOver(outcome)) return [];
    const isLetThrough = isReview(c) ? outcome.verdict === "PASS" : outcome.result === "APPROVE" && outcome.effectiveResult === "APPROVE";
    // The base of the case belongs to its last round only.
    const key = isLetThrough ? snapshotKey(c, r.headSha, isPlan(c) ? outcome.planHash : outcome.baseSha ?? (r.round === c.round ? c.baseSha : null)) : null;
    return key ? [{ key, caseId: c.caseId, round: r.round, startedMs, endedMs, endedAt }] : [];
  });
}
const isTakenOver = (o: RoundOutcome): boolean => o.skipped || o.policySkip || o.carriedForwardFrom !== null || o.carryReason !== null || o.softLanded;

function findLaterSuccess(c: CaseRecord, failed: RoundRecord | undefined, successes: readonly Success[]): Success | null {
  if (!failed || !(isReview(c) || isPlan(c))) return null;
  // A later round can fail before it stores which text of the plan it was about.
  if (isPlan(c) && c.round !== 1 && decodeRoundOutcome(failed.result)?.planHash !== nonEmptyString(c.planHash)) return null;
  const key = snapshotKey(c, failed.headSha, isPlan(c) ? c.planHash : c.baseSha), startedMs = parseMs(failed.startedAt), failedMs = Math.max(...[startedMs, parseMs(c.updatedAt), parseMs(failed.endedAt)].filter(Number.isFinite));
  return successes.find((s) => s.key === key && s.caseId !== c.caseId && s.startedMs >= startedMs && s.endedMs > failedMs) ?? null;
}
