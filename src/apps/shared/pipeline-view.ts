import { extractOracleSummary, extractReviewerSummary, parseRoundResultJson } from "../../kernel/case-summary.js";
import type { CaseRecord, FindingRecord, FindingSeverity, FindingStatus, RoundRecord } from "../../ports/store.js";
import { normalizeWorktreePath } from "../plugin/worktree-path.js";

export type StepVerdict = "running" | "block" | "pass" | "approve" | "revise" | "decided" | "ruled" | "skipped" | "human" | "error" | "tampered";
export type PipelineGroupState = "running" | "pass" | "blocked" | "human" | "idle";
export interface FindingView {
  readonly caseId?: string; readonly id: string; readonly severity: FindingSeverity; readonly claim: string;
  readonly file: string | null; readonly line: number | null; readonly acceptanceCriteria: string | null;
  readonly evidence?: string | null; readonly repro?: string | null;
  readonly status: FindingStatus; readonly firstRound: number; readonly lastRound: number;
  readonly dispute: string | null; readonly rulingReason: string | null;
}
export interface PipelineStepTriggerView { readonly kind: string; readonly ruleIndex: number | null; readonly reason: string; readonly headSha: string | null; }
export interface PipelineStepRulingView { readonly findingId: string; readonly ruling: string; readonly reason: string; }
export interface PipelineStepView {
  readonly attention?: "reviewer_question" | "invalid_conclusion";
  readonly key: string; readonly caseId: string; readonly role: "reviewer" | "oracle"; readonly kind: string;
  readonly label: string; readonly round: number; readonly agent: string | null; readonly model: string | null;
  readonly effort: string | null; readonly family: string | null; readonly startedAt: string; readonly endedAt: string | null;
  readonly durationMs: number | null; readonly tokens: number | null; readonly verdict: StepVerdict;
  readonly conclusion: string | null; readonly summary: string | null; readonly trigger: PipelineStepTriggerView;
  readonly raised: readonly string[]; readonly resolved: readonly string[]; readonly remaining?: readonly string[];
  readonly targetCaseId?: string | null; readonly ruledFindingIds?: readonly string[]; readonly rulings?: readonly PipelineStepRulingView[];
  readonly sessionId: string | null; readonly terminalHandle: string | null; readonly sessionAlive: boolean;
}
export interface PipelineTotals {
  readonly durationMs: number | null; readonly tokens: number | null;
  readonly findings: number; readonly resolved: number; readonly open: number;
  readonly blockers?: number; readonly blockersResolved?: number; readonly blockersOpen?: number; readonly advisories?: number;
}
export interface BlockerFindingCounts {
  readonly blockers: number; readonly resolved: number; readonly open: number; readonly advisories: number;
}
function estimateLegacyBlockerCountsFromFindings(
  findings: readonly FindingView[],
  steps?: readonly PipelineStepView[],
): BlockerFindingCounts {
  const approvedPlanCases = new Set(
    (steps ?? []).filter((s) => s.kind === "plan" && s.verdict === "approve").map((s) => s.caseId),
  );
  let blockers = 0, resolved = 0, open = 0, advisories = 0;
  for (const f of findings) {
    const isSoftLandedPlanNote = f.status === "open" && Boolean(f.caseId && approvedPlanCases.has(f.caseId));
    if (f.severity === "blocker" && !isSoftLandedPlanNote) {
      blockers += 1;
      if (f.status === "resolved" || f.status === "overruled") resolved += 1;
      else if (f.status === "open" || f.status === "upheld") open += 1;
    } else {
      advisories += 1;
    }
  }
  return { blockers, resolved, open, advisories };
}

export function resolveBlockerCounts(
  totals: PipelineTotals,
  findings?: readonly FindingView[],
  steps?: readonly PipelineStepView[],
): BlockerFindingCounts {
  if (typeof totals.blockers === "number") {
    return {
      blockers: totals.blockers,
      resolved: totals.blockersResolved ?? 0,
      open: totals.blockersOpen ?? 0,
      advisories: totals.advisories ?? 0,
    };
  }
  if (findings && findings.length > 0) {
    return estimateLegacyBlockerCountsFromFindings(findings, steps);
  }
  return { blockers: totals.findings, resolved: totals.resolved, open: totals.open, advisories: 0 };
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
  running: "running", pass: "pass", block: "block", approve: "approve", revise: "revise", ruled: "ruled",
  skip: "skipped", skipped: "skipped", human: "human", escalate_human: "human", escalated: "human",
  tampered: "tampered", error: "error", failed: "error",
};
const mapVerdict = (raw: string, kind: string): StepVerdict | null => {
  const s = raw.trim().toLowerCase();
  return s === "decide" || s === "decided" ? (kind === "arbitrate" ? "ruled" : "decided") : (VERDICT_MAP[s] ?? null);
};
const statusToVerdict = (status: string, kind: string): StepVerdict => mapVerdict(status, kind) ?? (kind === "plan" ? "revise" : "block");

function verdictFromRoundJson(parsed: Record<string, unknown> | null, kind: string): StepVerdict | null {
  if (!parsed) return null;
  const raw = (typeof parsed["effective_result"] === "string" && parsed["effective_result"].trim()) ||
    (typeof parsed["verdict"] === "string" && parsed["verdict"]) || (typeof parsed["result"] === "string" && parsed["result"]) || "";
  const s = raw.trim().toLowerCase();
  return s && s !== "running" && s !== "escalated" ? mapVerdict(s, kind) : null;
}

function extractConclusion(parsed: Record<string, unknown> | null, fallbackStatus: string): string | null {
  if (parsed) {
    if (typeof parsed["effective_result"] === "string" && parsed["effective_result"].trim()) return parsed["effective_result"].trim();
    if (parsed["result"] === "DECIDE" && typeof parsed["option_id"] === "string" && parsed["option_id"].trim()) return parsed["option_id"].trim();
    for (const k of ["result", "verdict"]) if (typeof parsed[k] === "string" && (parsed[k] as string).trim()) return (parsed[k] as string).trim();
  }
  return fallbackStatus ? fallbackStatus.toUpperCase() : null;
}

function extractArbTarget(c: CaseRecord, reason: string, parsed: Record<string, unknown> | null): string | null {
  if (c.kind !== "arbitrate") return null;
  if (c.planPath?.trim()) return c.planPath.trim();
  const raw = parsed && (typeof parsed["review_case_id"] === "string" ? parsed["review_case_id"] : typeof parsed["reviewCaseId"] === "string" ? parsed["reviewCaseId"] : null);
  return raw?.trim() || /Oracle arbitration for\s+([^\s(（]+)/i.exec(reason)?.[1]?.trim() || null;
}

function extractStepRulings(parsed: Record<string, unknown> | null): readonly PipelineStepRulingView[] {
  if (!parsed || !Array.isArray(parsed["rulings"])) return [];
  const out: PipelineStepRulingView[] = [], seen = new Set<string>();
  for (const item of parsed["rulings"]) {
    if (!item || typeof item !== "object") continue;
    const o = item as Record<string, unknown>;
    const fid = (typeof o["finding_id"] === "string" ? o["finding_id"] : typeof o["findingId"] === "string" ? o["findingId"] : "").trim();
    if (!fid || seen.has(fid)) continue;
    seen.add(fid);
    out.push({ findingId: fid, ruling: typeof o["ruling"] === "string" ? o["ruling"].trim() : "", reason: typeof o["reason"] === "string" ? o["reason"].trim() : "" });
  }
  return out;
}

function deriveStepVerdict(
  c: CaseRecord, round: RoundRecord, isLast: boolean, parsed: Record<string, unknown> | null, sessionAlive: boolean, hasLinkedArb: boolean,
): StepVerdict {
  if (isLast && (c.status === "running" || (!round.endedAt && sessionAlive))) return "running";
  const fromJson = verdictFromRoundJson(parsed, c.kind);
  if (isLast) {
    if (c.status === "tampered" || c.status === "error" || c.status === "skipped") return statusToVerdict(c.status, c.kind);
    if (c.kind === "plan" && c.status === "approve" && fromJson === "revise") return "approve";
    if (c.status === "human" && !hasLinkedArb) return "human";
  }
  if (fromJson) return fromJson;
  return isLast ? statusToVerdict(c.status, c.kind) : c.role === "reviewer" ? "block" : c.kind === "plan" ? "revise" : statusToVerdict(c.status, c.kind);
}

interface CaseOutcomeSummary { readonly role: "reviewer" | "oracle"; readonly kind: string; readonly status: string; readonly updatedAtMs: number; readonly running: boolean; }

const statusToGroupState = (status: string, kind: string): PipelineGroupState => {
  const v = statusToVerdict(status, kind);
  return v === "running" ? "running" : v === "human" || v === "error" || v === "tampered" ? "human" : v === "block" || v === "revise" ? "blocked" : "pass";
};

function deriveGroupState(cases: readonly CaseOutcomeSummary[], steps: readonly PipelineStepView[]): PipelineGroupState {
  if (steps.length === 0) return "idle";
  if (cases.some((c) => c.running || c.status === "running") || steps.some((s) => s.verdict === "running")) return "running";
  const latest = (pred: (c: CaseOutcomeSummary) => boolean) =>
    cases.reduce<CaseOutcomeSummary | null>((b, c) => (pred(c) && (!b || c.updatedAtMs > b.updatedAtMs) ? c : b), null);
  const rev = latest((c) => c.role === "reviewer");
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

const trimNonEmpty = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);

function extractRoundFindingNotes(
  rounds: readonly RoundRecord[],
  findingsById: ReadonlyMap<string, FindingRecord>,
): { readonly evidenceById: ReadonlyMap<string, string>; readonly reproById: ReadonlyMap<string, string> } {
  const evidenceById = new Map<string, string>(), reproById = new Map<string, string>();
  const ordered = [...rounds].sort((a, b) => a.round - b.round);
  for (const r of ordered) {
    const parsed = parseRoundResultJson(r.result);
    if (!parsed || !Array.isArray(parsed["findings"])) continue;
    const directIds = new Set<string>();
    for (const item of parsed["findings"]) {
      if (!item || typeof item !== "object") continue;
      const id = trimNonEmpty((item as Record<string, unknown>)["id"]);
      if (id) directIds.add(id);
    }
    for (const item of parsed["findings"]) {
      if (!item || typeof item !== "object") continue;
      const o = item as Record<string, unknown>;
      const id = trimNonEmpty(o["id"]), priorId = trimNonEmpty(o["prior_id"]);
      const ev = trimNonEmpty(o["evidence"]), rp = trimNonEmpty(o["repro"]);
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
  parsed: Record<string, unknown> | null,
  findings: readonly FindingRecord[],
  findingsById: ReadonlyMap<string, FindingRecord>,
): { readonly raised: readonly string[]; readonly resolved: readonly string[]; readonly remaining: readonly string[] } {
  const raised = findings.filter((f) => f.firstRound === roundNumber).map((f) => f.findingId);
  const raisedSet = new Set(raised);
  if (verdict === "skipped") return { raised, resolved: [], remaining: [] };

  const hasParsedFindings = Boolean(parsed && Array.isArray(parsed["findings"]));
  const activeIds = new Set<string>(), activePriorIds = new Set<string>();
  if (hasParsedFindings) {
    for (const item of parsed!["findings"] as unknown[]) {
      if (!item || typeof item !== "object") continue;
      const o = item as Record<string, unknown>;
      const id = trimNonEmpty(o["id"]), priorId = trimNonEmpty(o["prior_id"]);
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
  if (parsed && Array.isArray(parsed["resolved_prior_ids"])) {
    for (const rawId of parsed["resolved_prior_ids"]) {
      const id = trimNonEmpty(rawId);
      if (!id) continue;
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
    if (hasParsedFindings) {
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
      durationMs: null, tokens: null, verdict, conclusion: c.status.toUpperCase(), summary: null,
      trigger: { kind: "manual", ruleIndex: null, reason: "", headSha: c.lastReviewedSha },
      raised, resolved,
      ...(targetCaseId ? { targetCaseId } : {}), sessionId: null, terminalHandle: null, sessionAlive: false,
    }];
  }
  return rounds.map((r, idx) => {
    const isLast = idx === rounds.length - 1, sessionAlive = Boolean(input.sessionAliveByRound?.[idx]);
    const parsed = parseRoundResultJson(r.result), verdict = deriveStepVerdict(c, r, isLast, parsed, sessionAlive, hasLinkedArb);
    const attention = isLast && r.round === c.round && verdict === "human" && c.role === "reviewer" && c.kind === "review"
      ? parsed?.["attention"] : null;
    const startMs = Date.parse(r.startedAt), endMs = r.endedAt ? Date.parse(r.endedAt) : verdict === "running" ? nowMs : Number.NaN;
    const durationMs = !isSkipped && Number.isFinite(startMs) && Number.isFinite(endMs) && endMs > startMs ? endMs - startMs : null;
    const targetCaseId = extractArbTarget(c, r.reason, parsed);
    const rulings = c.kind === "arbitrate" ? extractStepRulings(parsed) : [];
    const ruledFindingIds = rulings.map((x) => x.findingId);
    const checklist = deriveRoundChecklist(r.round, isLast, verdict, parsed, findings, findingsById);
    return {
      key: `${c.caseId}#${r.round}`, caseId: c.caseId, role: c.role, kind: c.kind, label: stepLabel(c.role, c.kind, r.round), round: r.round,
      agent: r.agent, model: r.model, effort: r.effort, family: r.family, startedAt: r.startedAt, endedAt: r.endedAt,
      durationMs, tokens: isSkipped ? null : (input.roundTokens?.[idx] ?? null), verdict, conclusion: extractConclusion(parsed, c.status),
      ...(attention === "reviewer_question" || attention === "invalid_conclusion" ? { attention } : {}),
      summary: c.role === "reviewer" ? (extractReviewerSummary(r) ?? (verdict === "skipped" ? r.reason.trim() || null : null)) : extractOracleSummary(r, isLast ? findings : []),
      trigger: { kind: r.trigger, ruleIndex: r.ruleIndex, reason: r.reason, headSha: r.headSha },
      raised: checklist.raised, resolved: checklist.resolved, ...(checklist.remaining.length ? { remaining: checklist.remaining } : {}),
      ...(targetCaseId ? { targetCaseId } : {}), ...(ruledFindingIds.length ? { ruledFindingIds } : {}), ...(rulings.length ? { rulings } : {}),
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
      for (const r of item.rounds) { const t = extractArbTarget(item.caseRecord, r.reason, parseRoundResultJson(r.result)); if (t) arbReviewIds.add(t); }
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
      outcomes.push({ role: c.role, kind: c.kind, status: c.status, updatedAtMs: caseLatestMs, running: c.status === "running" || caseSteps.some((s) => s.verdict === "running") });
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

const COMPACT_MAX_PIPELINES = 20;
const COMPACT_MAX_STEPS = 16;
const COMPACT_MAX_TEXT_CHARS = 400;

function truncateCompactText(text: string | null, maxChars = COMPACT_MAX_TEXT_CHARS): string | null {
  if (text === null) return null;
  return text.length <= maxChars ? text : `${text.slice(0, Math.max(1, maxChars - 1))}…`;
}

export interface CompactPipelinesOptions {
  readonly activeRepoRoot?: string | null;
  readonly maxPipelines?: number;
  readonly maxStepsPerPipeline?: number;
  readonly maxTextChars?: number;
}

export function compactWorktreePipelines(
  pipelines: readonly WorktreePipelineView[],
  options: CompactPipelinesOptions = {},
): readonly WorktreePipelineView[] {
  const maxPipelines = options.maxPipelines ?? COMPACT_MAX_PIPELINES;
  const maxSteps = options.maxStepsPerPipeline ?? COMPACT_MAX_STEPS;
  const maxText = options.maxTextChars ?? COMPACT_MAX_TEXT_CHARS;
  const activeNorm = options.activeRepoRoot ? normalizeWorktreePath(options.activeRepoRoot) : "";
  const isPinned = (p: WorktreePipelineView): boolean => {
    if (p.state === "running" || p.state === "human") return true;
    if (!activeNorm) return false;
    const wtNorm = normalizeWorktreePath(p.worktreePath), repoNorm = normalizeWorktreePath(p.repo);
    return wtNorm === activeNorm || repoNorm === activeNorm || wtNorm.startsWith(`${activeNorm}/`);
  };

  let keptPipelines: WorktreePipelineView[];
  if (pipelines.length <= maxPipelines) {
    keptPipelines = [...pipelines];
  } else {
    const pinned: WorktreePipelineView[] = [], rest: WorktreePipelineView[] = [];
    for (const p of pipelines) (isPinned(p) ? pinned : rest).push(p);
    const selectedSet = new Set<WorktreePipelineView>([...pinned, ...rest.slice(0, Math.max(0, maxPipelines - pinned.length))]);
    keptPipelines = pipelines.filter((p) => selectedSet.has(p));
  }

  return keptPipelines.map((p) => {
    let keptSteps: readonly PipelineStepView[];
    if (p.steps.length <= maxSteps) {
      keptSteps = p.steps;
    } else {
      const urgent = p.steps.filter((s) => s.verdict === "running" || s.verdict === "human");
      const urgentSet = new Set(urgent);
      const nonUrgent = p.steps.filter((s) => !urgentSet.has(s));
      const selected = new Set<PipelineStepView>([...urgent, ...nonUrgent.slice(0, Math.max(0, maxSteps - urgent.length))]);
      keptSteps = p.steps.filter((s) => selected.has(s));
    }

    const referencedFindingIds = new Set<string>();
    const compactSteps = keptSteps.map((s) => {
      for (const id of s.raised) referencedFindingIds.add(`${s.caseId}:${id}`);
      for (const id of s.resolved) referencedFindingIds.add(`${s.caseId}:${id}`);
      for (const id of s.remaining ?? []) referencedFindingIds.add(`${s.caseId}:${id}`);
      if (s.ruledFindingIds) {
        const targetCase = s.targetCaseId ?? s.caseId;
        for (const id of s.ruledFindingIds) {
          referencedFindingIds.add(`${targetCase}:${id}`);
          referencedFindingIds.add(`${s.caseId}:${id}`);
        }
      }
      const trimmedReason = truncateCompactText(s.trigger.reason, maxText) ?? "";
      return {
        ...s,
        summary: truncateCompactText(s.summary, maxText),
        trigger: trimmedReason === s.trigger.reason ? s.trigger : { ...s.trigger, reason: trimmedReason },
        ...(s.rulings ? { rulings: s.rulings.map((r) => ({ ...r, reason: truncateCompactText(r.reason, maxText) ?? "" })) } : {}),
      };
    });

    const compactFindings = p.findings
      .filter((f) => f.status === "open" || f.status === "upheld" || Boolean(f.caseId && referencedFindingIds.has(`${f.caseId}:${f.id}`)) || referencedFindingIds.has(`:${f.id}`))
      .map((f) => ({
        ...f,
        claim: truncateCompactText(f.claim, maxText) ?? f.claim,
        acceptanceCriteria: truncateCompactText(f.acceptanceCriteria, maxText),
        ...(f.evidence !== undefined ? { evidence: truncateCompactText(f.evidence ?? null, maxText) } : {}),
        ...(f.repro !== undefined ? { repro: truncateCompactText(f.repro ?? null, maxText) } : {}),
        dispute: truncateCompactText(f.dispute, maxText),
        rulingReason: truncateCompactText(f.rulingReason, maxText),
      }));

    return { ...p, steps: compactSteps, findings: compactFindings };
  });
}
