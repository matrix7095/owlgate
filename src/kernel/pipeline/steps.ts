import type { CaseRecord, RoundRecord } from "../../ports/store.js";
import { extractOracleSummary, extractReviewerSummary } from "../case-summary.js";
import { decodeRoundOutcome, type RoundOutcome } from "../round-outcome.js";
import { sortRoundFindings } from "./round-findings.js";
import type { PipelineCaseInput, PipelineStepView, StepVerdict } from "./types.js";
import { roundVerdict, statusVerdict } from "./verdict.js";

const ORACLE_LABELS: Readonly<Record<string, string>> = { decide: "Decide", arbitrate: "Arbitrate" };
const stepIdentity = ({ caseId, role, kind }: CaseRecord, round: number) =>
  ({ key: `${caseId}#${round}`, caseId, role, kind, label: role === "reviewer" ? `Review R${Math.max(1, round)}` : ORACLE_LABELS[kind] ?? "Plan", round }) as const;

/** The review that an arbitration is about. Old cases name it only in the reason of the round. */
export function arbitratedCaseId({ kind, planPath }: CaseRecord, reason: string, outcome: RoundOutcome | null): string | null {
  if (kind !== "arbitrate") return null;
  return planPath?.trim() || outcome?.reviewCaseId || /Oracle arbitration for\s+([^\s(（]+)/i.exec(reason)?.[1]?.trim() || null;
}

export function buildCaseSteps(input: PipelineCaseInput, nowMs: number, hasArbitration: boolean): readonly PipelineStepView[] {
  const { rounds } = input;
  return rounds.length === 0 ? [stepWithoutRound(input)] : rounds.map((round, i) => buildStep(input, round, i, nowMs, hasArbitration));
}

/** A case that has not started a round yet, or whose rounds are gone. */
function stepWithoutRound({ caseRecord: c, findings }: PipelineCaseInput): PipelineStepView {
  const targetCaseId = arbitratedCaseId(c, "", null);
  return {
    ...stepIdentity(c, Math.max(1, c.round)), agent: null, model: null, effort: null, family: null, startedAt: c.createdAt, endedAt: c.status === "running" ? null : c.updatedAt,
    ...(c.unconfirmedSince ? { unconfirmedSince: c.unconfirmedSince } : {}), durationMs: null, tokens: null, verdict: statusVerdict(c.status, c.kind), conclusion: c.status.toUpperCase(), summary: null,
    trigger: { kind: "manual", ruleIndex: null, reason: "", headSha: c.lastReviewedSha }, raised: findings.map((f) => f.findingId), resolved: [],
    ...(targetCaseId ? { targetCaseId } : {}), sessionId: null, terminalHandle: null, sessionAlive: false,
  };
}

function buildStep(input: PipelineCaseInput, r: RoundRecord, i: number, nowMs: number, hasArbitration: boolean): PipelineStepView {
  const { caseRecord: c, rounds, findings } = input, isLast = i === rounds.length - 1, isSkipped = c.status === "skipped", sessionAlive = Boolean(input.sessionAliveByRound?.[i]);
  const outcome = decodeRoundOutcome(r.result), verdict = roundVerdict(c, r, outcome, { isLast, isAlive: sessionAlive, hasArbitration });
  const { raised, resolved, remaining } = sortRoundFindings({ round: r.round, isLast, verdict }, outcome, findings, new Map(findings.map((f) => [f.findingId, f])));
  return {
    ...stepIdentity(c, r.round), agent: r.agent, model: r.model, effort: r.effort, family: r.family, startedAt: r.startedAt, endedAt: r.endedAt,
    ...(isLast && verdict === "running" && c.unconfirmedSince ? { unconfirmedSince: c.unconfirmedSince } : {}),
    durationMs: isSkipped ? null : elapsed(r, verdict, nowMs), tokens: isSkipped ? null : input.roundTokens?.[i] ?? null, verdict, conclusion: describeConclusion(outcome, c.status),
    ...describeQuestion(c, r, outcome, isLast && verdict === "human"), summary: summarize(input, r, verdict, isLast), ...(outcome?.revisitWhen ? { revisitWhen: outcome.revisitWhen } : {}),
    trigger: { kind: r.trigger, ruleIndex: r.ruleIndex, reason: r.reason, headSha: r.headSha }, raised, resolved, ...(remaining.length > 0 ? { remaining } : {}),
    ...describeArbitration(c, r, outcome), ...(outcome?.risk ? { risk: outcome.risk } : {}),
    sessionId: input.matchedSessionIdByRound?.[i] ?? r.sessionId ?? null, terminalHandle: r.terminalHandle ?? null, sessionAlive,
  };
}

function elapsed({ startedAt, endedAt }: RoundRecord, verdict: StepVerdict, nowMs: number): number | null {
  const ms = (endedAt ? Date.parse(endedAt) : verdict === "running" ? nowMs : Number.NaN) - Date.parse(startedAt);
  return ms > 0 ? ms : null;
}

function describeConclusion(outcome: RoundOutcome | null, status: string): string | null {
  const result = outcome?.effectiveResult;
  return (result === "DECIDE" ? outcome?.optionId : null) ?? result ?? outcome?.verdictText ?? (status.toUpperCase() || null);
}

function describeQuestion({ kind, round }: CaseRecord, r: RoundRecord, outcome: RoundOutcome | null, isWaiting: boolean): Pick<PipelineStepView, "attention" | "ownerQuestion"> {
  if (!isWaiting || r.round !== round || !outcome) return {};
  const { attention, ownerQuestion: asked } = outcome;
  return {
    ...(attention && (kind === "review" || kind === "plan") ? { attention } : {}),
    ...(asked ? { ownerQuestion: { reason: asked.reason, recommendation: asked.recommendation, options: asked.options, ifNoDecision: asked.ifNoDecision } } : {}),
  };
}

function summarize({ caseRecord: { role }, findings }: PipelineCaseInput, r: RoundRecord, verdict: StepVerdict, isLast: boolean): string | null {
  if (role !== "reviewer") return extractOracleSummary(r, isLast ? findings : []);
  return extractReviewerSummary(r) ?? (verdict === "skipped" || verdict === "human" ? r.reason.trim() || null : null);
}

function describeArbitration(c: CaseRecord, r: RoundRecord, outcome: RoundOutcome | null): Pick<PipelineStepView, "targetCaseId" | "ruledFindingIds" | "rulings"> {
  const targetCaseId = arbitratedCaseId(c, r.reason, outcome), named = c.kind === "arbitrate" ? outcome?.rulings.filter((x) => x.findingId) ?? [] : [];
  const rulings = named.filter((x, i) => named.findIndex((y) => y.findingId === x.findingId) === i);
  return { ...(targetCaseId ? { targetCaseId } : {}), ...(rulings.length > 0 ? { ruledFindingIds: rulings.map((x) => x.findingId), rulings } : {}) };
}
