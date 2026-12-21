import { phaseSummary } from "./review-timing.js";
import { computeRoundsDurationMs, LocalTranscriptTokenResolver } from "../../../adapters/fs/session-tokens.js";
import type { SqliteV1Store } from "../../../adapters/sqlite/store.js";
import { nonEmptyString, parseRoundResultJson } from "../../../kernel/case-summary.js";
import type { CaseKind, CaseRecord, FindingRecord, RoundRecord } from "../../../ports/store.js";
import { canonicalProjectPathKey } from "../../shared/project-report.js";
import type { ReportOracleSummaryItem, ReportPlanCoverageItem, ReportSkipDetail } from "./status-report-format.js";

export const isSameFamily = (reason: string | null | undefined) => Boolean(reason && /same[- ]family/i.test(reason));

type Activity = ReturnType<SqliteV1Store["reportActivity"]>;
type Session = { model: string; mixed: boolean; rows: Activity[number][] };
export type ReportActivitySummary = ReturnType<typeof summarizeActivity>["activity"];
export type ReportUsageSummary = NonNullable<ReturnType<typeof summarizeActivity>["usage"]>;
export type ReportActionItem = {
  readonly caseId: string;
  readonly status: string;
  readonly repo: string | null;
  readonly branch: string | null;
  readonly next: string;
};
export interface ReportSupersededErrorItem {
  readonly caseId: string;
  readonly kind: CaseKind;
  readonly repo: string | null;
  readonly branch: string | null;
  readonly supersededByCaseId: string;
  readonly supersededByRound: number;
  readonly supersededAt: string;
  readonly next: string;
}
export interface ReportErrorSummary {
  readonly total: number;
  readonly unresolved: number;
  readonly superseded: number;
}
export interface ReportAttentionEvidence {
  readonly rounds?: ReadonlyMap<string, RoundRecord>;
  readonly successRounds?: ReadonlyMap<string, readonly RoundRecord[]>;
}
export interface ReportAttentionPartition {
  readonly attention: readonly ReportActionItem[];
  readonly supersededErrors: readonly ReportSupersededErrorItem[];
  readonly errorSummary: ReportErrorSummary;
}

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
    basis: "whole_session_estimate", matchedPercent: sessions.size ? Math.round(1000 * counted / sessions.size) / 10 : null, sessions: counted, totalTokens: counted ? total : null,
    ambiguousModelSessions: mixed, unmatchedSessions: sessions.size - counted - mixed,
    models: [...byModel.values()].sort((a, b) => b.tokens - a.tokens),
  };
}

function performanceGroups(rows: Activity) {
  const groups = new Map<string, { model: string; kind: string; version: string; files: string;
    samples: number[]; rounds: number; interrupted: number; recovered: number; blocks: number;
    upheld: number; overruled: number; repeatedSnapshot: number }>();
  for (const { round, kind } of rows) {
    const result = parseRoundResultJson(round.result);
    if (!round.agent || result?.["skipped"] || result?.["carried_forward_from"]) continue;
    const model = round.agent + "/" + (round.model ?? "unknown"), version = round.cliVersion ?? "unknown";
    const scope = result?.["review_scope"];
    const count = scope && typeof scope === "object" && "fileCount" in scope ? scope.fileCount : null;
    const files = typeof count !== "number" ? "unknown" : count <= 5 ? "0-5" : count <= 20 ? "6-20" : "21+";
    const key = JSON.stringify([model, kind, version, files]);
    let item = groups.get(key);
    if (!item) {
      item = { model, kind, version, files, samples: [], rounds: 0, interrupted: 0, recovered: 0,
        blocks: 0, upheld: 0, overruled: 0, repeatedSnapshot: 0 };
      groups.set(key, item);
    }
    if (result?.["recovered_from"]) { item.recovered++; continue; }
    item.rounds++;
    if (round.reason.endsWith("[coordinator interrupted]")) item.interrupted++;
    if (result?.["verdict"] === "BLOCK") item.blocks++;
    if (scope && typeof scope === "object" && "earlierCaseId" in scope && scope.earlierCaseId) item.repeatedSnapshot++;
    const rulings = result?.["rulings"];
    if (kind === "arbitrate" && Array.isArray(rulings)) for (const ruling of rulings) {
      if (ruling?.ruling === "upheld") item.upheld++;
      if (ruling?.ruling === "overruled") item.overruled++;
    }
    if (!round.endedAt || (kind === "review" ? !["PASS", "BLOCK"].includes(String(result?.["verdict"])) : !result?.["result"])) continue;
    const elapsed = Date.parse(round.endedAt) - Date.parse(round.startedAt);
    if (elapsed > 0) item.samples.push(elapsed);
  }
  return [...groups.values()].map(({ samples, ...item }) => {
    samples.sort((a, b) => a - b);
    const n = samples.length;
    return { ...item, timedRounds: n, medianMs: n ? (samples[Math.floor((n - 1) / 2)]! + samples[Math.floor(n / 2)]!) / 2 : null,
      p90Ms: samples[Math.ceil(n * 0.9) - 1] ?? null };
  });
}

export function summarizeActivity(rows: Activity, usageRequested: boolean, home?: string) {
  const models = new Map<string, { model: string; rounds: number; timedRounds: number; durationMs: number | null }>();
  const blocks = new Map<string, { caseId: string; status: string; blocks: number }>();
  const sessions = new Map<string, Session>();
  const timings = phaseSummary();
  let recoveredReviews = 0, retries = 0;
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
      timings.add(result?.["timing_ms"]);
      if (result?.["recovered_from"]) { recoveredReviews++; continue; }
      if (r.agent) {
        const attempts = result?.["attempts"];
        if (typeof attempts === "number" && Number.isSafeInteger(attempts) && attempts > 1) retries += attempts - 1;
        dispatchedReviewerRounds++;
        const reused = r.sessionId && prevSession ? r.sessionId === prevSession : r.terminalHandle && r.terminalHandle === prevTerminal;
        if (reused) reusedSessions++;
      }
    }
    if (!r.agent || parseRoundResultJson(r.result)?.["recovered_from"]) continue;
    const model = r.model ? `${r.agent}/${r.model}` : "unknown";
    const item = models.get(model) ?? { model, rounds: 0, timedRounds: 0, durationMs: null };
    item.rounds++;
    const elapsed = computeRoundsDurationMs([r]);
    if (elapsed !== null) { item.timedRounds++; item.durationMs = (item.durationMs ?? 0) + elapsed; }
    models.set(model, item);
    if (!usageRequested) continue;
    if (!r.sessionId) { unidentifiedRounds++; continue; }
    const key = JSON.stringify([r.agent, r.sessionId]);
    const session = sessions.get(key) ?? { model, mixed: false, rows: [] };
    session.mixed ||= row.mixedModel || session.model !== model;
    session.rows.push(row);
    sessions.set(key, session);
  }
  const activity = {
    performance: performanceGroups(rows), recoveredReviews, retries, timings: timings.totals,
    dispatchedReviewerRounds, reusedSessions, carriedForward, manualSkips, policySkips,
    repeatedBlocks: [...blocks.values()].filter((b) => b.blocks > 1).sort((a, b) => b.blocks - a.blocks),
    models: [...models.values()].sort((a, b) => (b.durationMs ?? 0) - (a.durationMs ?? 0)),
  };
  const usage = usageRequested ? { ...estimateUsage(sessions, home), unidentifiedRounds } : null;
  return { activity, usage };
}

const ATTENTION_STATUS_ORDER = ["human", "tampered", "error", "block"] as const;

const namedBranch = (value: string | null | undefined): string | null => {
  const trimmed = nonEmptyString(value);
  return trimmed && trimmed !== "HEAD" ? trimmed : null;
};

const canonicalPath = (value: string | null | undefined): string | null => {
  const trimmed = nonEmptyString(value);
  return trimmed ? (canonicalProjectPathKey(trimmed) || trimmed) : null;
};

const parseIsoMs = (value: string | null | undefined): number => {
  const trimmed = nonEmptyString(value);
  if (!trimmed) return Number.NaN;
  const ms = Date.parse(trimmed);
  return Number.isFinite(ms) ? ms : Number.NaN;
};

const maxFiniteMs = (...values: readonly number[]): number => {
  let best = Number.NEGATIVE_INFINITY;
  for (const v of values) if (Number.isFinite(v) && v > best) best = v;
  return Number.isFinite(best) ? best : Number.NaN;
};

const isWeakSuccessResult = (parsed: Record<string, unknown>): boolean =>
  parsed["skipped"] === true
  || parsed["policySkip"] === true
  || Boolean(nonEmptyString(parsed["carried_forward_from"]))
  || Boolean(nonEmptyString(parsed["carry_reason"]))
  || parsed["soft_landed"] === true;

interface RecoveryRound {
  readonly caseId: string;
  readonly round: number;
  readonly startedMs: number;
  readonly endedMs: number;
  readonly endedAt: string;
}

function buildSnapshotKey(parts: readonly string[]): string {
  return JSON.stringify(parts);
}

function collectStrictRecoveryRounds(
  cases: readonly CaseRecord[],
  evidence?: ReportAttentionEvidence,
): ReadonlyMap<string, readonly RecoveryRound[]> {
  const byKey = new Map<string, RecoveryRound[]>();
  const rounds = evidence?.rounds;
  const successRounds = evidence?.successRounds;
  if (!rounds && !successRounds) return byKey;

  for (const c of cases) {
    const isReviewPass = c.role === "reviewer" && c.kind === "review" && c.status === "pass";
    const isPlanApprove = c.role === "oracle" && c.kind === "plan" && c.status === "approve";
    if (!isReviewPass && !isPlanApprove) continue;

    const branch = namedBranch(c.branch);
    const worktreeKey = canonicalPath(c.worktreePath);
    if (!branch || !worktreeKey) continue;

    const candidateRounds = successRounds?.get(c.caseId) ?? (rounds?.get(c.caseId) ? [rounds.get(c.caseId)!] : []);
    for (const r of candidateRounds) {
      if (!nonEmptyString(r.agent)) continue;
      const headSha = nonEmptyString(r.headSha);
      const endedAt = nonEmptyString(r.endedAt);
      const startedMs = parseIsoMs(r.startedAt);
      const endedMs = parseIsoMs(endedAt);
      if (!headSha || !endedAt || !Number.isFinite(startedMs) || !Number.isFinite(endedMs)) continue;

      const parsed = parseRoundResultJson(r.result);
      if (!parsed || isWeakSuccessResult(parsed)) continue;

      let key: string | null = null;
      if (isReviewPass) {
        if (parsed["verdict"] !== "PASS") continue;
        const provenBaseSha = nonEmptyString(parsed["base_sha"])
          ?? (r.round === c.round ? nonEmptyString(c.baseSha) : null);
        if (!provenBaseSha) continue;
        key = buildSnapshotKey([c.repo.toLowerCase(), branch, worktreeKey, "review", provenBaseSha, headSha]);
      } else {
        if (parsed["result"] !== "APPROVE") continue;
        if ((nonEmptyString(parsed["effective_result"]) ?? "APPROVE") !== "APPROVE") continue;
        const planPathKey = canonicalPath(c.planPath);
        const planHash = nonEmptyString(parsed["plan_hash"]);
        if (!planPathKey || !planHash) continue;
        key = buildSnapshotKey([c.repo.toLowerCase(), branch, worktreeKey, "plan", planPathKey, planHash, headSha]);
      }

      const list = byKey.get(key) ?? [];
      list.push({ caseId: c.caseId, round: r.round, startedMs, endedMs, endedAt });
      byKey.set(key, list);
    }
  }

  for (const list of byKey.values()) {
    list.sort((a, b) => a.endedMs - b.endedMs || a.caseId.localeCompare(b.caseId) || a.round - b.round);
  }
  return byKey;
}

function findStrictRecoveryForError(
  c: CaseRecord,
  rounds: ReadonlyMap<string, RoundRecord> | undefined,
  recoveriesByKey: ReadonlyMap<string, readonly RecoveryRound[]>,
): RecoveryRound | null {
  if (c.status !== "error" || !rounds) return null;
  const isReview = c.role === "reviewer" && c.kind === "review";
  const isPlan = c.role === "oracle" && c.kind === "plan";
  if (!isReview && !isPlan) return null;

  const errRound = rounds.get(c.caseId);
  if (!errRound) return null;

  const branch = namedBranch(c.branch);
  const worktreeKey = canonicalPath(c.worktreePath);
  const headSha = nonEmptyString(errRound.headSha);
  const errStartedMs = parseIsoMs(errRound.startedAt);
  const errTimeMs = maxFiniteMs(parseIsoMs(c.updatedAt), parseIsoMs(errRound.endedAt), errStartedMs);
  if (!branch || !worktreeKey || !headSha || !Number.isFinite(errStartedMs) || !Number.isFinite(errTimeMs)) return null;

  let key: string | null = null;
  if (isReview) {
    const baseSha = nonEmptyString(c.baseSha);
    if (!baseSha) return null;
    key = buildSnapshotKey([c.repo.toLowerCase(), branch, worktreeKey, "review", baseSha, headSha]);
  } else {
    const planPathKey = canonicalPath(c.planPath);
    const planHash = nonEmptyString(c.planHash);
    if (!planPathKey || !planHash) return null;
    if (c.round !== 1 && nonEmptyString(parseRoundResultJson(errRound.result)?.["plan_hash"]) !== planHash) return null;
    key = buildSnapshotKey([c.repo.toLowerCase(), branch, worktreeKey, "plan", planPathKey, planHash, headSha]);
  }

  const candidates = recoveriesByKey.get(key);
  if (!candidates) return null;
  return candidates.find((rec) => rec.caseId !== c.caseId && rec.startedMs >= errStartedMs && rec.endedMs > errTimeMs) ?? null;
}

export function partitionReportAttention(
  cases: readonly CaseRecord[],
  decisions: readonly { caseId: string; reviewStatus: string; repo: string | null; branch: string | null }[],
  evidence?: ReportAttentionEvidence,
): ReportAttentionPartition {
  const recoveriesByKey = collectStrictRecoveryRounds(cases, evidence);
  const attentionCases: ReportActionItem[] = [];
  const supersededErrors: ReportSupersededErrorItem[] = [];
  let totalErrors = 0, unresolvedErrors = 0;

  for (const c of cases) {
    if (c.status === "error") {
      totalErrors++;
      const recovery = findStrictRecoveryForError(c, evidence?.rounds, recoveriesByKey);
      if (recovery) {
        supersededErrors.push({
          caseId: c.caseId,
          kind: c.kind,
          repo: c.repo,
          branch: c.branch,
          supersededByCaseId: recovery.caseId,
          supersededByRound: recovery.round,
          supersededAt: recovery.endedAt,
          next: "owlgate why " + c.caseId,
        });
        continue;
      }
      unresolvedErrors++;
      attentionCases.push({ caseId: c.caseId, status: c.status, repo: c.repo, branch: c.branch, next: "owlgate why " + c.caseId });
      continue;
    }
    if ((ATTENTION_STATUS_ORDER as readonly string[]).includes(c.status)) {
      attentionCases.push({ caseId: c.caseId, status: c.status, repo: c.repo, branch: c.branch, next: "owlgate why " + c.caseId });
    }
  }

  attentionCases.sort(
    (a, b) =>
      (ATTENTION_STATUS_ORDER as readonly string[]).indexOf(a.status)
      - (ATTENTION_STATUS_ORDER as readonly string[]).indexOf(b.status),
  );
  for (const d of decisions) {
    if (d.reviewStatus === "pending") {
      attentionCases.push({ caseId: d.caseId, repo: d.repo, branch: d.branch, status: "pending", next: "owlgate why " + d.caseId });
    }
  }
  supersededErrors.sort((a, b) => parseIsoMs(b.supersededAt) - parseIsoMs(a.supersededAt) || a.caseId.localeCompare(b.caseId));

  return {
    attention: attentionCases,
    supersededErrors,
    errorSummary: { total: totalErrors, unresolved: unresolvedErrors, superseded: supersededErrors.length },
  };
}

export function actionList(
  cases: readonly CaseRecord[],
  decisions: readonly { caseId: string; reviewStatus: string; repo: string | null; branch: string | null }[],
  evidence?: ReportAttentionEvidence,
): ReportActionItem[] {
  return [...partitionReportAttention(cases, decisions, evidence).attention];
}

export function computeReportPlanCoverage(input: {
  readonly reviews: readonly CaseRecord[];
  readonly approvedPlanCases: readonly CaseRecord[];
  readonly rounds: ReadonlyMap<string, RoundRecord>;
  readonly priorVerdicts: ReadonlyMap<string, RoundRecord>;
  readonly scopeRepo: string | null;
  readonly isRenamedWorktreeLineage: (repoRoot: string, c: Pick<CaseRecord, "branch" | "lastReviewedSha">, headSha: string | null) => boolean;
}): { readonly reviewPlanCoverage: ReportPlanCoverageItem[]; readonly sameFamilyCases: string[]; readonly skipDetails: ReportSkipDetail[] } {
  const { reviews, approvedPlanCases, rounds, priorVerdicts, scopeRepo, isRenamedWorktreeLineage } = input;
  const planKey = (c: CaseRecord) => JSON.stringify([
    (scopeRepo ?? c.repo).toLowerCase(),
    c.planPath ? (canonicalProjectPathKey(c.planPath) || c.planPath) : null,
    c.planHash,
  ]);
  const plans = new Map<string, Array<{ plan: CaseRecord; approvedAt: number }>>();
  for (const c of approvedPlanCases) {
    const last = rounds.get(c.caseId);
    if (!c.planHash || !c.planPath || !last?.endedAt) continue;
    const result = parseRoundResultJson(last.result);
    if ((result?.["effective_result"] ?? result?.["result"]) !== "APPROVE" || result?.["plan_hash"] !== c.planHash) continue;
    const key = planKey(c), list = plans.get(key) ?? [];
    list.push({ plan: c, approvedAt: Date.parse(last.endedAt) });
    plans.set(key, list);
  }
  for (const list of plans.values()) list.sort((a, b) => b.approvedAt - a.approvedAt);

  const sameFamilyCases: string[] = [], skipDetails: ReportSkipDetail[] = [];
  const reviewPlanCoverage = reviews.map((c) => {
    const last = rounds.get(c.caseId) ?? null;
    if (isSameFamily(last?.reason)) sameFamilyCases.push(c.caseId);
    if (c.status === "skipped") skipDetails.push({ caseId: c.caseId, branch: c.branch, reason: last?.reason ?? "User skipped" });
    const result = parseRoundResultJson(last?.result);
    const retained = last?.endedAt && ((c.status === "skipped" && result?.["skipped"] === true) ||
      (c.status === "human" && (last.result === null || result?.["result"] === "ESCALATE_HUMAN") && !last.agent));
    const evidence = retained ? priorVerdicts.get(c.caseId) :
      last?.endedAt && (result?.["verdict"] === "PASS" || result?.["verdict"] === "BLOCK") ? last : null;
    const startedAt = evidence ? Date.parse(evidence.startedAt) : NaN;
    const eligible = plans.get(planKey(c))?.filter((p) => p.approvedAt <= startedAt);
    const sameBranch = eligible?.find(({ plan }) => c.branch && plan.branch === c.branch);
    const approval = sameBranch ?? eligible?.find(({ plan }) =>
      canonicalProjectPathKey(plan.worktreePath) === canonicalProjectPathKey(c.worktreePath) &&
      isRenamedWorktreeLineage(c.worktreePath, plan, evidence?.headSha ?? null));
    const planCaseId = approval?.plan.caseId ?? null;
    const unconfirmed = !planCaseId && Boolean(c.planHash || c.planPath || !last);
    return { caseId: c.caseId, branch: c.branch, planCaseId, unconfirmed };
  });
  return { reviewPlanCoverage, sameFamilyCases, skipDetails };
}

export function buildReportOracleSummary(
  oracles: readonly CaseRecord[],
  rounds: ReadonlyMap<string, RoundRecord>,
  watchpoints: ReadonlyMap<string, readonly FindingRecord[]>,
): ReportOracleSummaryItem[] {
  return oracles.map((c) => {
    const last = rounds.get(c.caseId) ?? null, parsed = parseRoundResultJson(last?.result);
    const softLanded = parsed?.["soft_landed"] === true, rawMax = parsed?.["plan_max_rounds"];
    const planMaxRounds = typeof rawMax === "number" && Number.isInteger(rawMax) ? rawMax : null;
    const wp = c.kind === "plan" && softLanded
      ? (watchpoints.get(c.caseId) ?? []).map((f) => ({ id: f.findingId, section: f.file, claim: f.claim })) : [];
    return {
      caseId: c.caseId, kind: c.kind, status: c.status, round: c.round, planMaxRounds, softLanded,
      advisoryWatchpointIds: wp.map((w) => w.id), advisoryWatchpoints: wp, target: c.planPath ?? c.branch ?? c.caseId,
      model: last?.agent && last?.model ? `${last.agent}/${last.model}` : null, updatedAt: c.updatedAt,
    };
  });
}
