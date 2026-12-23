import { extractOracleSummary, extractReviewerSummary } from "../../kernel/case-summary.js";
import { decodeRoundOutcome, nonEmptyString, type RoundOutcome, type StoredRiskDetails } from "../../kernel/round-outcome.js";
import type { RiskRuleMatch } from "../../kernel/risk.js";
import type { CaseRecord, FindingRecord, FindingSeverity, FindingStatus, RoundRecord } from "../../ports/store.js";
import { normalizeWorktreePathKey as normalizeWorktreePath } from "./pipeline-compact.js";
export { compactWorktreePipelines, resolveBlockerCounts, type BlockerFindingCounts, type CompactPipelinesOptions } from "./pipeline-compact.js";

export type StepVerdict = "running" | "block" | "pass" | "approve" | "revise" | "decided" | "ruled" | "skipped" | "human" | "error" | "tampered";
export type PipelineGroupState = "running" | "pass" | "blocked" | "human" | "idle";
export type PipelineAttentionKind = "human" | "error";
export type PipelineStepRiskMatchView = RiskRuleMatch;
export type PipelineStepRiskView = StoredRiskDetails;
export interface FindingView {
  readonly caseId: string; readonly id: string; readonly severity: FindingSeverity; readonly claim: string;
  readonly file: string | null; readonly line: number | null; readonly acceptanceCriteria: string | null;
  readonly evidence?: string | null; readonly repro?: string | null;
  readonly status: FindingStatus; readonly firstRound: number; readonly lastRound: number;
  readonly dispute: string | null; readonly rulingReason: string | null;
}
export interface PipelineStepTriggerView { readonly kind: string; readonly ruleIndex: number | null; readonly reason: string; readonly headSha: string | null; }
export interface PipelineStepRulingView { readonly findingId: string; readonly ruling: string; readonly reason: string; }
export interface PipelineStepView {
  readonly unconfirmedSince?: string;
  readonly attention?: "reviewer_question" | "invalid_conclusion";
  readonly key: string; readonly caseId: string; readonly role: "reviewer" | "oracle"; readonly kind: string;
  readonly label: string; readonly round: number; readonly agent: string | null; readonly model: string | null;
  readonly effort: string | null; readonly family: string | null; readonly startedAt: string; readonly endedAt: string | null;
  readonly durationMs: number | null; readonly tokens: number | null; readonly verdict: StepVerdict;
  readonly conclusion: string | null; readonly summary: string | null; readonly revisitWhen?: string; readonly trigger: PipelineStepTriggerView;
  readonly raised: readonly string[]; readonly resolved: readonly string[]; readonly remaining?: readonly string[];
  readonly targetCaseId?: string | null; readonly ruledFindingIds?: readonly string[]; readonly rulings?: readonly PipelineStepRulingView[];
  readonly risk?: PipelineStepRiskView;
  readonly sessionId: string | null; readonly terminalHandle: string | null; readonly sessionAlive: boolean;
}
export interface PipelineTotals {
  readonly durationMs: number | null; readonly tokens: number | null;
  readonly findings: number; readonly resolved: number; readonly open: number;
  readonly blockers?: number; readonly blockersResolved?: number; readonly blockersOpen?: number; readonly advisories?: number;
}
export interface WorktreeDiffSummaryView { readonly worktreePath: string; readonly scope: "working" | "branch" | "clean"; readonly files: number; readonly added: number; readonly deleted: number; }
export interface WorktreePipelineView {
  readonly worktreePath: string; readonly repo: string; readonly branch: string | null; readonly updatedAt: string;
  readonly state: PipelineGroupState; readonly totals: PipelineTotals;
  readonly steps: readonly PipelineStepView[]; readonly findings: readonly FindingView[];
}
export interface PipelineCaseInput {
  readonly caseRecord: CaseRecord; readonly rounds: readonly RoundRecord[]; readonly findings: readonly FindingRecord[];
  readonly caseTokens?: number | null; readonly roundTokens?: readonly (number | null)[];
  readonly sessionAliveByRound?: readonly boolean[]; readonly matchedSessionIdByRound?: readonly (string | null)[];
  readonly repoRoot?: string | null;
}
export interface BuildPipelinesOptions { readonly nowMs?: number; }

const parseMs = (iso: string | null | undefined): number => { const ms = iso ? Date.parse(iso) : 0; return Number.isFinite(ms) ? ms : 0; };
const stepLabel = (role: "reviewer" | "oracle", kind: string, round: number): string =>
  role === "reviewer" ? `Review R${Math.max(1, round)}` : kind === "decide" ? "Decide" : kind === "arbitrate" ? "Arbitrate" : "Plan";

const VERDICT_MAP: Readonly<Record<string, StepVerdict>> = {
  running: "running", pass: "pass", block: "block", approve: "approve", revise: "revise", ruled: "ruled", no_change: "decided",
  skip: "skipped", skipped: "skipped", human: "human", escalate_human: "human", escalated: "human",
  tampered: "tampered", error: "error", failed: "error",
};
const mapVerdict = (raw: string, kind: string): StepVerdict | null => {
  const s = raw.trim().toLowerCase();
  return s === "decide" || s === "decided" ? (kind === "arbitrate" ? "ruled" : "decided") : (VERDICT_MAP[s] ?? null);
};
const statusToVerdict = (status: string, kind: string): StepVerdict => mapVerdict(status, kind) ?? (kind === "plan" ? "revise" : "block");

function verdictFromOutcome(outcome: RoundOutcome | null, kind: string): StepVerdict | null {
  const raw = (outcome?.effectiveResult ?? outcome?.verdictText ?? "").toLowerCase();
  return raw && raw !== "running" && raw !== "escalated" ? mapVerdict(raw, kind) : null;
}

function extractConclusion(outcome: RoundOutcome | null, fallbackStatus: string): string | null {
  const effective = outcome?.effectiveResult;
  return (effective === "DECIDE" ? outcome?.optionId : null) ?? effective ?? outcome?.verdictText ?? (fallbackStatus ? fallbackStatus.toUpperCase() : null);
}

function extractArbTarget(c: CaseRecord, reason: string, outcome: RoundOutcome | null): string | null {
  if (c.kind !== "arbitrate") return null;
  return c.planPath?.trim() || outcome?.reviewCaseId || /Oracle arbitration for\s+([^\s(（]+)/i.exec(reason)?.[1]?.trim() || null;
}

function deriveStepVerdict(
  c: CaseRecord, round: RoundRecord, isLast: boolean, outcome: RoundOutcome | null, sessionAlive: boolean, hasLinkedArb: boolean,
): StepVerdict {
  if (isLast && (c.status === "running" || (!round.endedAt && sessionAlive))) return "running";
  const fromJson = verdictFromOutcome(outcome, c.kind);
  if (isLast) {
    if (c.status === "tampered" || c.status === "error" || c.status === "skipped") return statusToVerdict(c.status, c.kind);
    if (c.kind === "plan" && c.status === "approve" && fromJson === "revise") return "approve";
    if (c.status === "human" && !hasLinkedArb) return "human";
  }
  if (fromJson) return fromJson;
  return isLast ? statusToVerdict(c.status, c.kind) : c.role === "reviewer" ? "block" : c.kind === "plan" ? "revise" : statusToVerdict(c.status, c.kind);
}

interface CaseOutcomeSummary {
  readonly role: "reviewer" | "oracle"; readonly kind: string; readonly status: string; readonly updatedAtMs: number; readonly running: boolean;
  readonly baseSha: string | null; readonly lastReviewedSha: string | null; readonly attemptedHeadSha: string | null;
}

const statusToGroupState = (status: string, kind: string): PipelineGroupState => {
  const v = statusToVerdict(status, kind);
  return v === "running" ? "running" : v === "human" || v === "error" || v === "tampered" ? "human" : v === "block" || v === "revise" ? "blocked" : "pass";
};

function isSupersededDuplicateReviewError(candidate: CaseOutcomeSummary, allCases: readonly CaseOutcomeSummary[]): boolean {
  if (candidate.role !== "reviewer" || candidate.status !== "error" || candidate.lastReviewedSha || !candidate.attemptedHeadSha || !candidate.baseSha) {
    return false;
  }
  return allCases.some((other) =>
    other !== candidate && other.role === "reviewer" && other.status === "pass" &&
    other.lastReviewedSha === candidate.attemptedHeadSha && other.baseSha === candidate.baseSha,
  );
}

const stepTimeMs = (s: Pick<PipelineStepView, "startedAt" | "endedAt">): number => Math.max(parseMs(s.endedAt), parseMs(s.startedAt));

export function latestCaseSteps(p: Pick<WorktreePipelineView, "steps">): PipelineStepView[] {
  const latestByCase: PipelineStepView[] = [];
  const seenCases = new Set<string>();
  for (const s of p.steps) {
    if (seenCases.has(s.caseId)) continue;
    seenCases.add(s.caseId);
    latestByCase.push(s);
  }
  return latestByCase;
}

export function resolvePipelineAttention(
  p: Pick<WorktreePipelineView, "state" | "steps">,
): { verdict: "human" | "error" | "tampered"; step: PipelineStepView | undefined } | null {
  if (p.state !== "human") return null;
  const latestByCase = latestCaseSteps(p);
  const passedReviewerShas = new Set<string>();
  for (const s of latestByCase) {
    if (s.role === "reviewer" && s.verdict === "pass" && s.trigger.headSha) passedReviewerShas.add(s.trigger.headSha);
  }
  const effective = latestByCase.filter((s) =>
    !(s.role === "reviewer" && s.verdict === "error" && Boolean(s.trigger.headSha) && passedReviewerShas.has(s.trigger.headSha!)),
  );
  const pool = effective.length > 0 ? effective : latestByCase;
  const rev = pool.find((s) => s.role === "reviewer") ?? null;
  const active: PipelineStepView[] = rev ? [rev] : [];
  for (const kind of ["plan", "decide", "arbitrate"] as const) {
    const oc = pool.find((s) => s.kind === kind);
    if (oc && (!rev || stepTimeMs(oc) >= stepTimeMs(rev))) active.push(oc);
  }
  active.sort((a, b) => stepTimeMs(b) - stepTimeMs(a) || a.caseId.localeCompare(b.caseId));
  const human = active.find((s) => s.verdict === "human");
  if (human) return { verdict: "human", step: human };
  if (rev?.verdict === "block" && active.some((s) => s.kind === "arbitrate" && s.verdict === "ruled")) {
    return { verdict: "human", step: rev };
  }
  const activeTampered = active.find((s) => s.verdict === "tampered");
  if (activeTampered) return { verdict: "tampered", step: activeTampered };
  const activeError = active.find((s) => s.verdict === "error");
  if (activeError) return { verdict: "error", step: activeError };
  const rawTop = latestByCase[0]?.verdict;
  if (rawTop === "tampered" || rawTop === "error") return { verdict: rawTop, step: latestByCase[0] };
  return { verdict: "human", step: rev?.verdict === "block" ? rev : undefined };
}

export function resolvePipelineAttentionVerdict(
  p: Pick<WorktreePipelineView, "state" | "steps">,
): "human" | "error" | "tampered" | null {
  return resolvePipelineAttention(p)?.verdict ?? null;
}

export function needsAttention(p: Pick<WorktreePipelineView, "state">): boolean {
  return p.state === "human" || p.state === "blocked";
}

export function classifyPipelineAttention(p: Pick<WorktreePipelineView, "state" | "steps">): PipelineAttentionKind | null {
  const verdict = resolvePipelineAttentionVerdict(p);
  return verdict === null ? null : verdict === "human" ? "human" : "error";
}

function deriveGroupState(cases: readonly CaseOutcomeSummary[], steps: readonly PipelineStepView[]): PipelineGroupState {
  if (steps.length === 0) return "idle";
  if (cases.some((c) => c.running || c.status === "running") || steps.some((s) => s.verdict === "running")) return "running";
  const latest = (pred: (c: CaseOutcomeSummary) => boolean) =>
    cases.reduce<CaseOutcomeSummary | null>((b, c) => (pred(c) && (!b || c.updatedAtMs > b.updatedAtMs) ? c : b), null);
  const rev = latest((c) => c.role === "reviewer" && !isSupersededDuplicateReviewError(c, cases))
    ?? latest((c) => c.role === "reviewer");
  const oracles = ["plan", "decide", "arbitrate"].map((k) => latest((c) => c.kind === k)).filter((c): c is CaseOutcomeSummary => c !== null);
  if (rev) {
    const rs = statusToGroupState(rev.status, "review");
    let blockedByPlan = false;
    for (const oc of oracles) {
      if (oc.updatedAtMs < rev.updatedAtMs) continue;
      const os = statusToGroupState(oc.status, oc.kind);
      if (os === "human") return "human";
      if (oc.kind === "plan" && os === "blocked" && rs === "pass" && oc.updatedAtMs > rev.updatedAtMs) blockedByPlan = true;
    }
    return blockedByPlan ? "blocked" : rs;
  }
  if (oracles.length === 0) return "idle";
  const states = oracles.map((c) => statusToGroupState(c.status, c.kind));
  return states.includes("human") ? "human" : states.includes("blocked") ? "blocked" : "pass";
}

function extractRoundFindingNotes(
  rounds: readonly RoundRecord[],
  findingsById: ReadonlyMap<string, FindingRecord>,
): { readonly evidenceById: ReadonlyMap<string, string>; readonly reproById: ReadonlyMap<string, string> } {
  const evidenceById = new Map<string, string>(), reproById = new Map<string, string>();
  const ordered = [...rounds].sort((a, b) => a.round - b.round);
  for (const r of ordered) {
    const stored = decodeRoundOutcome(r.result)?.findings ?? [];
    const directIds = new Set(stored.map((o) => nonEmptyString(o["id"])));
    for (const o of stored) {
      const id = nonEmptyString(o["id"]), priorId = nonEmptyString(o["prior_id"]);
      const ev = nonEmptyString(o["evidence"]), rp = nonEmptyString(o["repro"]);
      if (id) {
        if (ev) evidenceById.set(id, ev);
        if (rp) reproById.set(id, rp);
      }
      if (priorId && priorId !== id && !directIds.has(priorId) && findingsById.has(priorId)) {
        if (ev) evidenceById.set(priorId, ev);
        if (rp) reproById.set(priorId, rp);
      }
    }
  }
  return { evidenceById, reproById };
}

function deriveRoundChecklist(
  roundNumber: number,
  isLast: boolean,
  verdict: StepVerdict,
  outcome: RoundOutcome | null,
  findings: readonly FindingRecord[],
  findingsById: ReadonlyMap<string, FindingRecord>,
): { readonly raised: readonly string[]; readonly resolved: readonly string[]; readonly remaining: readonly string[] } {
  const raised = findings.filter((f) => f.firstRound === roundNumber).map((f) => f.findingId);
  const raisedSet = new Set(raised);
  if (verdict === "skipped") return { raised, resolved: [], remaining: [] };

  const storedFindings = outcome?.findings;
  const activeIds = new Set<string>(), activePriorIds = new Set<string>();
  if (storedFindings) {
    for (const o of storedFindings) {
      const id = nonEmptyString(o["id"]), priorId = nonEmptyString(o["prior_id"]);
      if (id && findingsById.has(id)) {
        activeIds.add(id);
        if (findingsById.get(id)!.firstRound < roundNumber) activePriorIds.add(id);
      }
      if (priorId && findingsById.has(priorId) && findingsById.get(priorId)!.firstRound < roundNumber) {
        activePriorIds.add(priorId);
      }
    }
  }

  const resolved: string[] = [], resolvedSet = new Set<string>();
  const addResolved = (id: string) => {
    if (!raisedSet.has(id) && !resolvedSet.has(id)) {
      resolvedSet.add(id);
      resolved.push(id);
    }
  };
  if (outcome?.resolvedPriorIds) {
    for (const id of outcome.resolvedPriorIds) {
      const f = findingsById.get(id);
      if (!f || activeIds.has(id) || activePriorIds.has(id)) continue;
      if (isLast && f.status !== "resolved") continue;
      addResolved(id);
    }
    if (verdict === "pass" || verdict === "approve") {
      for (const f of findings) {
        if (f.status === "resolved" && f.lastRound === roundNumber && !activeIds.has(f.findingId) && !activePriorIds.has(f.findingId)) {
          addResolved(f.findingId);
        }
      }
    }
  } else {
    for (const f of findings) {
      if (f.status === "resolved" && f.lastRound === roundNumber) addResolved(f.findingId);
    }
  }

  const remaining: string[] = [];
  if (roundNumber >= 2 && verdict !== "pass" && verdict !== "approve") {
    const remainingSet = new Set<string>();
    const addRemaining = (id: string) => {
      if (!raisedSet.has(id) && !resolvedSet.has(id) && !remainingSet.has(id)) {
        remainingSet.add(id);
        remaining.push(id);
      }
    };
    if (storedFindings) {
      for (const id of activePriorIds) {
        const f = findingsById.get(id);
        if (f && f.severity === "blocker" && f.status !== "overruled") addRemaining(id);
      }
    } else {
      for (const f of findings) {
        if (f.severity === "blocker" && f.firstRound < roundNumber && f.status !== "overruled" && !(f.status === "resolved" && f.lastRound <= roundNumber)) {
          addRemaining(f.findingId);
        }
      }
    }
  }
  return { raised, resolved, remaining };
}

function buildStepsForCase(input: PipelineCaseInput, nowMs: number, hasLinkedArb: boolean): readonly PipelineStepView[] {
  const { caseRecord: c, rounds, findings } = input;
  const findingsById = new Map(findings.map((f) => [f.findingId, f]));
  const isSkipped = c.status === "skipped";
  if (rounds.length === 0) {
    const round = Math.max(1, c.round), targetCaseId = extractArbTarget(c, "", null), verdict = statusToVerdict(c.status, c.kind);
    const raised = findings.map((f) => f.findingId), raisedSet = new Set(raised);
    const resolved = verdict === "skipped" ? [] : findings.filter((f) => f.status === "resolved" && !raisedSet.has(f.findingId)).map((f) => f.findingId);
    return [{
      key: `${c.caseId}#${round}`, caseId: c.caseId, role: c.role, kind: c.kind, label: stepLabel(c.role, c.kind, round), round,
      agent: null, model: null, effort: null, family: null, startedAt: c.createdAt, endedAt: c.status === "running" ? null : c.updatedAt,
      ...(c.unconfirmedSince ? { unconfirmedSince: c.unconfirmedSince } : {}),
      durationMs: null, tokens: null, verdict, conclusion: c.status.toUpperCase(), summary: null,
      trigger: { kind: "manual", ruleIndex: null, reason: "", headSha: c.lastReviewedSha },
      raised, resolved,
      ...(targetCaseId ? { targetCaseId } : {}), sessionId: null, terminalHandle: null, sessionAlive: false,
    }];
  }
  return rounds.map((r, idx) => {
    const isLast = idx === rounds.length - 1, sessionAlive = Boolean(input.sessionAliveByRound?.[idx]);
    const outcome = decodeRoundOutcome(r.result), verdict = deriveStepVerdict(c, r, isLast, outcome, sessionAlive, hasLinkedArb);
    const attention = isLast && r.round === c.round && verdict === "human" && (c.kind === "review" || c.kind === "plan")
      ? outcome?.attention : null;
    const startMs = Date.parse(r.startedAt), endMs = r.endedAt ? Date.parse(r.endedAt) : verdict === "running" ? nowMs : Number.NaN;
    const durationMs = !isSkipped && Number.isFinite(startMs) && Number.isFinite(endMs) && endMs > startMs ? endMs - startMs : null;
    const targetCaseId = extractArbTarget(c, r.reason, outcome);
    const rulings = c.kind === "arbitrate" ? (outcome?.rulings ?? []).filter((x, i, all) => x.findingId && all.findIndex((y) => y.findingId === x.findingId) === i) : [];
    const ruledFindingIds = rulings.map((x) => x.findingId);
    const checklist = deriveRoundChecklist(r.round, isLast, verdict, outcome, findings, findingsById);
    const risk = outcome?.risk;
    return {
      key: `${c.caseId}#${r.round}`, caseId: c.caseId, role: c.role, kind: c.kind, label: stepLabel(c.role, c.kind, r.round), round: r.round,
      agent: r.agent, model: r.model, effort: r.effort, family: r.family, startedAt: r.startedAt, endedAt: r.endedAt,
      ...(isLast && verdict === "running" && c.unconfirmedSince ? { unconfirmedSince: c.unconfirmedSince } : {}),
      durationMs, tokens: isSkipped ? null : (input.roundTokens?.[idx] ?? null), verdict, conclusion: extractConclusion(outcome, c.status),
      ...(attention ? { attention } : {}),
      summary: c.role === "reviewer"
        ? (extractReviewerSummary(r) ?? (verdict === "skipped" || verdict === "human" ? r.reason.trim() || null : null))
        : extractOracleSummary(r, isLast ? findings : []),
      ...(outcome?.revisitWhen ? { revisitWhen: outcome.revisitWhen } : {}),
      trigger: { kind: r.trigger, ruleIndex: r.ruleIndex, reason: r.reason, headSha: r.headSha },
      raised: checklist.raised, resolved: checklist.resolved, ...(checklist.remaining.length ? { remaining: checklist.remaining } : {}),
      ...(targetCaseId ? { targetCaseId } : {}), ...(ruledFindingIds.length ? { ruledFindingIds } : {}), ...(rulings.length ? { rulings } : {}),
      ...(risk ? { risk } : {}),
      sessionId: input.matchedSessionIdByRound?.[idx] ?? r.sessionId ?? null, terminalHandle: r.terminalHandle ?? null, sessionAlive,
    };
  });
}

export function buildWorktreePipelines(inputs: readonly PipelineCaseInput[], options: BuildPipelinesOptions = {}): readonly WorktreePipelineView[] {
  const nowMs = options.nowMs ?? Date.now();
  const byWt = new Map<string, PipelineCaseInput[]>();
  for (const item of inputs) {
    const norm = normalizeWorktreePath(item.caseRecord.worktreePath);
    if (!norm) continue;
    const list = byWt.get(norm);
    if (list) list.push(item); else byWt.set(norm, [item]);
  }
  const groups: WorktreePipelineView[] = [];
  for (const groupInputs of byWt.values()) {
    const sorted = [...groupInputs].sort((a, b) => parseMs(b.caseRecord.updatedAt) - parseMs(a.caseRecord.updatedAt) || a.caseRecord.caseId.localeCompare(b.caseRecord.caseId));
    const activeBranch = sorted.find((i) => i.caseRecord.role === "reviewer" && i.caseRecord.branch)?.caseRecord.branch ?? sorted.find((i) => i.caseRecord.branch)?.caseRecord.branch ?? null;
    const filtered = sorted.filter((i) => i.caseRecord.role === "oracle" || !activeBranch || !i.caseRecord.branch || i.caseRecord.branch === activeBranch);

    const arbReviewIds = new Set<string>();
    for (const item of filtered) {
      if (item.caseRecord.kind !== "arbitrate") continue;
      if (item.caseRecord.planPath?.trim()) arbReviewIds.add(item.caseRecord.planPath.trim());
      for (const r of item.rounds) { const t = extractArbTarget(item.caseRecord, r.reason, decodeRoundOutcome(r.result)); if (t) arbReviewIds.add(t); }
    }

    const steps: PipelineStepView[] = [], outcomes: CaseOutcomeSummary[] = [], findingMap = new Map<string, FindingView>();
    let totalDuration = 0, hasDuration = false, totalTokens = 0, hasTokens = false;
    for (const item of filtered) {
      const c = item.caseRecord, caseSteps = buildStepsForCase(item, nowMs, arbReviewIds.has(c.caseId));
      let caseLatestMs = parseMs(c.updatedAt);
      for (const s of caseSteps) {
        steps.push(s);
        caseLatestMs = Math.max(caseLatestMs, parseMs(s.endedAt) || parseMs(s.startedAt));
        if (s.durationMs !== null && Number.isFinite(s.durationMs) && s.durationMs > 0) { totalDuration += s.durationMs; hasDuration = true; }
      }
      outcomes.push({
        role: c.role, kind: c.kind, status: c.status, updatedAtMs: caseLatestMs,
        running: c.status === "running" || caseSteps.some((s) => s.verdict === "running"),
        baseSha: c.baseSha ?? null, lastReviewedSha: c.lastReviewedSha ?? null, attemptedHeadSha: item.rounds.at(-1)?.headSha ?? null,
      });
      if (c.status !== "skipped" && item.caseTokens && item.caseTokens > 0) { totalTokens += item.caseTokens; hasTokens = true; }
      const { evidenceById, reproById } = extractRoundFindingNotes(item.rounds, new Map(item.findings.map((f) => [f.findingId, f])));
      for (const f of item.findings) {
        const key = `${c.caseId}:${f.findingId}`;
        if (!findingMap.has(key)) findingMap.set(key, {
          caseId: f.caseId, id: f.findingId, severity: f.severity, claim: f.claim, file: f.file ?? null, line: f.line ?? null,
          acceptanceCriteria: f.acceptanceCriteria ?? null, evidence: evidenceById.get(f.findingId) ?? null, repro: reproById.get(f.findingId) ?? null,
          status: f.status, firstRound: f.firstRound, lastRound: f.lastRound,
          dispute: f.dispute ?? null, rulingReason: f.rulingReason ?? null,
        });
      }
    }
    steps.sort((a, b) => ((parseMs(b.startedAt) || parseMs(b.endedAt)) - (parseMs(a.startedAt) || parseMs(a.endedAt))) ||
      (a.caseId === b.caseId && b.round !== a.round ? b.round - a.round : a.key.localeCompare(b.key)));
    const findings = [...findingMap.values()], primary = filtered[0] ?? sorted[0]!;
    const approvedPlanCaseIds = new Set(filtered.filter((i) => i.caseRecord.kind === "plan" && i.caseRecord.status === "approve").map((i) => i.caseRecord.caseId));
    const blockerList = findings.filter((f) => f.severity === "blocker" && !(f.status === "open" && f.caseId && approvedPlanCaseIds.has(f.caseId)));
    const updatedAt = steps[0]?.endedAt || steps[0]?.startedAt || primary.caseRecord.updatedAt;
    const latestMs = Math.max(parseMs(updatedAt), ...filtered.map((f) => parseMs(f.caseRecord.updatedAt)));
    groups.push({
      worktreePath: primary.caseRecord.worktreePath, repo: primary.repoRoot || primary.caseRecord.repo, branch: activeBranch,
      updatedAt: latestMs > parseMs(updatedAt) ? (filtered.find((f) => parseMs(f.caseRecord.updatedAt) === latestMs)?.caseRecord.updatedAt ?? updatedAt) : updatedAt,
      state: deriveGroupState(outcomes, steps),
      totals: {
        durationMs: hasDuration ? totalDuration : null, tokens: hasTokens ? totalTokens : null, findings: findings.length,
        resolved: findings.filter((f) => f.status === "resolved" || f.status === "overruled").length,
        open: findings.filter((f) => f.status === "open" || f.status === "upheld").length,
        blockers: blockerList.length,
        blockersResolved: blockerList.filter((f) => f.status === "resolved" || f.status === "overruled").length,
        blockersOpen: blockerList.filter((f) => f.status === "open" || f.status === "upheld").length,
        advisories: findings.length - blockerList.length,
      },
      steps, findings,
    });
  }
  return groups.sort((a, b) => parseMs(b.updatedAt) - parseMs(a.updatedAt) || a.worktreePath.localeCompare(b.worktreePath));
}
