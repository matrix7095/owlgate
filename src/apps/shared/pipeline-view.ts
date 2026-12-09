import { extractOracleSummary, extractReviewerSummary, parseRoundResultJson } from "../../kernel/case-summary.js";
import type { CaseRecord, FindingRecord, FindingSeverity, FindingStatus, RoundRecord } from "../../ports/store.js";
import { normalizeWorktreePath } from "../plugin/worktree-path.js";

export type StepVerdict =
  | "running"
  | "block"
  | "pass"
  | "approve"
  | "revise"
  | "decided"
  | "ruled"
  | "skipped"
  | "human"
  | "error"
  | "tampered";

export type PipelineGroupState = "running" | "pass" | "blocked" | "human" | "idle";

export interface FindingView {
  readonly caseId?: string;
  readonly id: string;
  readonly severity: FindingSeverity;
  readonly claim: string;
  readonly file: string | null;
  readonly line: number | null;
  readonly acceptanceCriteria: string | null;
  readonly status: FindingStatus;
  readonly firstRound: number;
  readonly lastRound: number;
  readonly dispute: string | null;
  readonly rulingReason: string | null;
}

export interface PipelineStepTriggerView {
  readonly kind: string;
  readonly ruleIndex: number | null;
  readonly reason: string;
  readonly headSha: string | null;
}

export interface PipelineStepRulingView {
  readonly findingId: string;
  readonly ruling: string;
  readonly reason: string;
}

export interface PipelineStepView {
  readonly key: string;
  readonly caseId: string;
  readonly role: "reviewer" | "oracle";
  readonly kind: string;
  readonly label: string;
  readonly round: number;
  readonly agent: string | null;
  readonly model: string | null;
  readonly effort: string | null;
  readonly family: string | null;
  readonly startedAt: string;
  readonly endedAt: string | null;
  readonly durationMs: number | null;
  readonly tokens: number | null;
  readonly verdict: StepVerdict;
  readonly conclusion: string | null;
  readonly summary: string | null;
  readonly trigger: PipelineStepTriggerView;
  readonly raised: readonly string[];
  readonly resolved: readonly string[];
  readonly targetCaseId?: string | null;
  readonly ruledFindingIds?: readonly string[];
  readonly rulings?: readonly PipelineStepRulingView[];
  readonly sessionId: string | null;
  readonly terminalHandle: string | null;
  readonly sessionAlive: boolean;
}

export interface PipelineTotals {
  readonly durationMs: number | null;
  readonly tokens: number | null;
  readonly findings: number;
  readonly resolved: number;
  readonly open: number;
}

export interface WorktreeDiffSummaryView {
  readonly worktreePath: string;
  readonly scope: "working" | "branch" | "clean";
  readonly files: number;
  readonly added: number;
  readonly deleted: number;
}

export interface WorktreePipelineView {
  readonly worktreePath: string;
  readonly repo: string;
  readonly branch: string | null;
  readonly updatedAt: string;
  readonly state: PipelineGroupState;
  readonly totals: PipelineTotals;
  readonly steps: readonly PipelineStepView[];
  readonly findings: readonly FindingView[];
}

export interface PipelineCaseInput {
  readonly caseRecord: CaseRecord;
  readonly rounds: readonly RoundRecord[];
  readonly findings: readonly FindingRecord[];
  readonly caseTokens?: number | null;
  readonly roundTokens?: readonly (number | null)[];
  readonly sessionAliveByRound?: readonly boolean[];
  readonly matchedSessionIdByRound?: readonly (string | null)[];
  readonly repoRoot?: string | null;
}

export interface BuildPipelinesOptions {
  readonly nowMs?: number;
}

export interface LegacyReviewerRowLike {
  readonly caseId: string;
  readonly repo: string;
  readonly branch: string;
  readonly worktreePath: string;
  readonly status: string;
  readonly round: number;
  readonly agent: string | null;
  readonly modelLabel: string;
  readonly totalTokens: number | null;
  readonly durationMs?: number | null;
  readonly startedAt: string;
  readonly endedAt?: string | null;
  readonly updatedAt: string;
  readonly running: boolean;
  readonly sessionId: string | null;
  readonly terminalHandle: string | null;
  readonly summary?: string | null;
  readonly reason?: string | null;
  readonly openFindings?: number;
  readonly lastReviewedSha?: string | null;
}

export interface LegacyOracleRowLike {
  readonly caseId: string;
  readonly repo?: string;
  readonly worktreePath: string;
  readonly status: string;
  readonly round?: number;
  readonly kind: "plan" | "decide" | "arbitrate";
  readonly title: string;
  readonly conclusion: string;
  readonly agent: string | null;
  readonly modelLabel: string;
  readonly totalTokens: number | null;
  readonly durationMs?: number | null;
  readonly startedAt: string;
  readonly endedAt?: string | null;
  readonly updatedAt: string;
  readonly running: boolean;
  readonly sessionId: string | null;
  readonly terminalHandle: string | null;
  readonly summary?: string | null;
}

function parseMs(iso: string | null | undefined): number {
  if (!iso) return 0;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : 0;
}

function stepLabel(role: "reviewer" | "oracle", kind: string, round: number): string {
  if (role === "reviewer") return `审查 R${Math.max(1, round)}`;
  if (kind === "decide") return "决策";
  if (kind === "arbitrate") return "仲裁";
  return "方案";
}

function normalizeStatusToVerdict(status: string, kind: string): StepVerdict {
  const s = status.trim().toLowerCase();
  if (s === "running") return "running";
  if (s === "pass") return "pass";
  if (s === "block") return "block";
  if (s === "approve") return "approve";
  if (s === "revise") return "revise";
  if (s === "decided") return kind === "arbitrate" ? "ruled" : "decided";
  if (s === "ruled") return "ruled";
  if (s === "skipped") return "skipped";
  if (s === "human" || s === "escalate_human" || s === "escalated") return "human";
  if (s === "tampered") return "tampered";
  if (s === "error" || s === "failed") return "error";
  return kind === "plan" ? "revise" : "block";
}

function verdictFromRoundJson(
  parsed: Record<string, unknown> | null,
  role: "reviewer" | "oracle",
  kind: string,
): StepVerdict | null {
  if (!parsed) return null;
  const raw =
    typeof parsed["effective_result"] === "string" && parsed["effective_result"].trim()
      ? parsed["effective_result"]
      : typeof parsed["verdict"] === "string"
        ? parsed["verdict"]
        : typeof parsed["result"] === "string"
          ? parsed["result"]
          : null;
  if (!raw) return null;
  const up = raw.trim().toUpperCase();
  if (up === "PASS") return "pass";
  if (up === "BLOCK") return "block";
  if (up === "APPROVE") return "approve";
  if (up === "REVISE") return "revise";
  if (up === "DECIDE" || up === "DECIDED") return kind === "arbitrate" ? "ruled" : "decided";
  if (up === "RULED") return "ruled";
  if (up === "ESCALATE_HUMAN" || up === "HUMAN") return "human";
  if (up === "SKIP" || up === "SKIPPED") return "skipped";
  if (up === "ERROR" || up === "FAILED") return "error";
  if (up === "TAMPERED") return "tampered";
  return role === "reviewer" ? null : null;
}

function extractConclusion(parsed: Record<string, unknown> | null, fallbackStatus: string): string | null {
  if (parsed) {
    if (typeof parsed["effective_result"] === "string" && parsed["effective_result"].trim()) {
      return parsed["effective_result"].trim();
    }
    if (parsed["result"] === "DECIDE" && typeof parsed["option_id"] === "string" && parsed["option_id"].trim()) {
      return parsed["option_id"].trim();
    }
    if (typeof parsed["result"] === "string" && parsed["result"].trim()) {
      return parsed["result"].trim();
    }
    if (typeof parsed["verdict"] === "string" && parsed["verdict"].trim()) {
      return parsed["verdict"].trim();
    }
  }
  return fallbackStatus ? fallbackStatus.toUpperCase() : null;
}

function extractArbitrationTargetCaseId(c: CaseRecord, reason: string, parsed: Record<string, unknown> | null): string | null {
  if (c.kind !== "arbitrate") return null;
  if (c.planPath?.trim()) return c.planPath.trim();
  if (parsed) {
    const raw =
      typeof parsed["review_case_id"] === "string"
        ? parsed["review_case_id"]
        : typeof parsed["reviewCaseId"] === "string"
          ? parsed["reviewCaseId"]
          : null;
    if (raw?.trim()) return raw.trim();
  }
  const m = /Oracle arbitration for\s+([^\s(（]+)/i.exec(reason);
  return m?.[1]?.trim() || null;
}

function extractStepRulings(parsed: Record<string, unknown> | null): readonly PipelineStepRulingView[] {
  if (!parsed || !Array.isArray(parsed["rulings"])) return [];
  const out: PipelineStepRulingView[] = [];
  const seen = new Set<string>();
  for (const item of parsed["rulings"]) {
    if (!item || typeof item !== "object") continue;
    const obj = item as Record<string, unknown>;
    const fid =
      typeof obj["finding_id"] === "string"
        ? obj["finding_id"].trim()
        : typeof obj["findingId"] === "string"
          ? obj["findingId"].trim()
          : "";
    if (!fid || seen.has(fid)) continue;
    seen.add(fid);
    const ruling = typeof obj["ruling"] === "string" ? obj["ruling"].trim() : "";
    const reason = typeof obj["reason"] === "string" ? obj["reason"].trim() : "";
    out.push({ findingId: fid, ruling, reason });
  }
  return out;
}

function deriveStepVerdict(
  c: CaseRecord,
  round: RoundRecord,
  isLastRound: boolean,
  parsed: Record<string, unknown> | null,
  sessionAlive: boolean,
  hasLinkedArbitration: boolean,
): StepVerdict {
  if (isLastRound && (c.status === "running" || (!round.endedAt && sessionAlive))) {
    return "running";
  }
  const fromJson = verdictFromRoundJson(parsed, c.role, c.kind);
  if (isLastRound) {
    if (c.status === "tampered" || c.status === "error" || c.status === "skipped") {
      return normalizeStatusToVerdict(c.status, c.kind);
    }
    if (c.kind === "plan" && c.status === "approve" && fromJson === "revise") {
      return "approve";
    }
    if (c.status === "human" && !hasLinkedArbitration) {
      return "human";
    }
  }
  if (fromJson) return fromJson;
  if (isLastRound) return normalizeStatusToVerdict(c.status, c.kind);
  if (c.role === "reviewer") return "block";
  if (c.kind === "plan") return "revise";
  return normalizeStatusToVerdict(c.status, c.kind);
}

function computeSingleRoundDurationMs(
  round: Pick<RoundRecord, "startedAt" | "endedAt">,
  isRunning: boolean,
  nowMs: number,
): number | null {
  const startMs = Date.parse(round.startedAt);
  if (!Number.isFinite(startMs)) return null;
  const endMs = round.endedAt ? Date.parse(round.endedAt) : isRunning ? nowMs : Number.NaN;
  if (!Number.isFinite(endMs) || endMs <= startMs) return null;
  return endMs - startMs;
}

interface CaseOutcomeSummary {
  readonly role: "reviewer" | "oracle";
  readonly kind: string;
  readonly status: string;
  readonly updatedAtMs: number;
  readonly running: boolean;
}

function caseStatusToGroupState(status: string, kind: string): PipelineGroupState {
  const v = normalizeStatusToVerdict(status, kind);
  if (v === "running") return "running";
  if (v === "human" || v === "error" || v === "tampered") return "human";
  if (v === "block" || v === "revise") return "blocked";
  return "pass";
}

function latestCaseOfKind(
  cases: readonly CaseOutcomeSummary[],
  predicate: (c: CaseOutcomeSummary) => boolean,
): CaseOutcomeSummary | null {
  let best: CaseOutcomeSummary | null = null;
  for (const c of cases) {
    if (!predicate(c)) continue;
    if (!best || c.updatedAtMs > best.updatedAtMs) best = c;
  }
  return best;
}

function deriveGroupStateFromCases(
  cases: readonly CaseOutcomeSummary[],
  steps: readonly PipelineStepView[],
): PipelineGroupState {
  if (steps.length === 0) return "idle";
  if (cases.some((c) => c.running || c.status === "running") || steps.some((s) => s.verdict === "running")) {
    return "running";
  }

  const latestReview = latestCaseOfKind(cases, (c) => c.role === "reviewer");
  const latestPlan = latestCaseOfKind(cases, (c) => c.kind === "plan");
  const latestDecide = latestCaseOfKind(cases, (c) => c.kind === "decide");
  const latestArbitrate = latestCaseOfKind(cases, (c) => c.kind === "arbitrate");

  if (latestReview) {
    const revState = caseStatusToGroupState(latestReview.status, "review");
    let blockedByNewerPlan = false;
    for (const oc of [latestPlan, latestDecide, latestArbitrate]) {
      if (!oc || oc.updatedAtMs < latestReview.updatedAtMs) continue;
      if (oc.kind === "arbitrate") {
        const arbState = caseStatusToGroupState(oc.status, "arbitrate");
        if (arbState === "human") return "human";
        continue;
      }
      const ocState = caseStatusToGroupState(oc.status, oc.kind);
      if (ocState === "human") return "human";
      if (oc.kind === "plan" && ocState === "blocked" && revState === "pass" && oc.updatedAtMs > latestReview.updatedAtMs) {
        blockedByNewerPlan = true;
      }
    }
    return blockedByNewerPlan ? "blocked" : revState;
  }

  const activeOracles = [latestPlan, latestDecide, latestArbitrate].filter(
    (c): c is CaseOutcomeSummary => c !== null,
  );
  if (activeOracles.length === 0) return "idle";
  const states = activeOracles.map((c) => caseStatusToGroupState(c.status, c.kind));
  if (states.includes("human")) return "human";
  if (states.includes("blocked")) return "blocked";
  return "pass";
}

function toFindingView(f: FindingRecord): FindingView {
  return {
    caseId: f.caseId,
    id: f.findingId,
    severity: f.severity,
    claim: f.claim,
    file: f.file ?? null,
    line: f.line ?? null,
    acceptanceCriteria: f.acceptanceCriteria ?? null,
    status: f.status,
    firstRound: f.firstRound,
    lastRound: f.lastRound,
    dispute: f.dispute ?? null,
    rulingReason: f.rulingReason ?? null,
  };
}

function buildStepsForCase(
  input: PipelineCaseInput,
  nowMs: number,
  hasLinkedArbitration: boolean,
): readonly PipelineStepView[] {
  const { caseRecord: c, rounds, findings } = input;
  const isSkipped = c.status === "skipped";

  if (rounds.length === 0) {
    const verdict = normalizeStatusToVerdict(c.status, c.kind);
    const targetCaseId = extractArbitrationTargetCaseId(c, "", null);
    return [
      {
        key: `${c.caseId}#${Math.max(1, c.round)}`,
        caseId: c.caseId,
        role: c.role,
        kind: c.kind,
        label: stepLabel(c.role, c.kind, Math.max(1, c.round)),
        round: Math.max(1, c.round),
        agent: null,
        model: null,
        effort: null,
        family: null,
        startedAt: c.createdAt,
        endedAt: c.status === "running" ? null : c.updatedAt,
        durationMs: null,
        tokens: null,
        verdict,
        conclusion: c.status.toUpperCase(),
        summary: null,
        trigger: { kind: "manual", ruleIndex: null, reason: "", headSha: c.lastReviewedSha },
        raised: findings.map((f) => f.findingId),
        resolved: findings.filter((f) => f.status === "resolved").map((f) => f.findingId),
        ...(targetCaseId ? { targetCaseId } : {}),
        sessionId: null,
        terminalHandle: null,
        sessionAlive: false,
      },
    ];
  }

  return rounds.map((r, idx) => {
    const isLast = idx === rounds.length - 1;
    const sessionAlive = Boolean(input.sessionAliveByRound?.[idx]);
    const parsed = parseRoundResultJson(r.result);
    const verdict = deriveStepVerdict(c, r, isLast, parsed, sessionAlive, hasLinkedArbitration);
    const isRunning = verdict === "running";
    const durationMs = isSkipped ? null : computeSingleRoundDurationMs(r, isRunning, nowMs);
    const tokens = isSkipped ? null : (input.roundTokens?.[idx] ?? null);
    const summary =
      c.role === "reviewer"
        ? (extractReviewerSummary(r) ?? (verdict === "skipped" ? r.reason.trim() || null : null))
        : extractOracleSummary(r, isLast ? findings : []);
    const raised = findings.filter((f) => f.firstRound === r.round).map((f) => f.findingId);
    const resolved = findings
      .filter((f) => f.status === "resolved" && f.lastRound === r.round)
      .map((f) => f.findingId);
    const targetCaseId = extractArbitrationTargetCaseId(c, r.reason, parsed);
    const rulings = c.kind === "arbitrate" ? extractStepRulings(parsed) : [];
    const ruledFindingIds = rulings.map((x) => x.findingId);
    return {
      key: `${c.caseId}#${r.round}`,
      caseId: c.caseId,
      role: c.role,
      kind: c.kind,
      label: stepLabel(c.role, c.kind, r.round),
      round: r.round,
      agent: r.agent,
      model: r.model,
      effort: r.effort,
      family: r.family,
      startedAt: r.startedAt,
      endedAt: r.endedAt,
      durationMs,
      tokens,
      verdict,
      conclusion: extractConclusion(parsed, c.status),
      summary,
      trigger: {
        kind: r.trigger,
        ruleIndex: r.ruleIndex,
        reason: r.reason,
        headSha: r.headSha,
      },
      raised,
      resolved,
      ...(targetCaseId ? { targetCaseId } : {}),
      ...(ruledFindingIds.length > 0 ? { ruledFindingIds } : {}),
      ...(rulings.length > 0 ? { rulings } : {}),
      sessionId: input.matchedSessionIdByRound?.[idx] ?? r.sessionId ?? null,
      terminalHandle: r.terminalHandle ?? null,
      sessionAlive,
    };
  });
}

function compareStepsDesc(a: PipelineStepView, b: PipelineStepView): number {
  const aMs = parseMs(a.startedAt) || parseMs(a.endedAt);
  const bMs = parseMs(b.startedAt) || parseMs(b.endedAt);
  if (bMs !== aMs) return bMs - aMs;
  if (a.caseId === b.caseId && b.round !== a.round) return b.round - a.round;
  return a.key.localeCompare(b.key);
}

export function buildWorktreePipelines(
  inputs: readonly PipelineCaseInput[],
  options: BuildPipelinesOptions = {},
): readonly WorktreePipelineView[] {
  const nowMs = options.nowMs ?? Date.now();
  const byWorktree = new Map<string, PipelineCaseInput[]>();

  for (const item of inputs) {
    const norm = normalizeWorktreePath(item.caseRecord.worktreePath);
    if (!norm) continue;
    const list = byWorktree.get(norm);
    if (list) list.push(item);
    else byWorktree.set(norm, [item]);
  }

  const groups: WorktreePipelineView[] = [];
  for (const groupInputs of byWorktree.values()) {
    const sorted = [...groupInputs].sort(
      (a, b) =>
        parseMs(b.caseRecord.updatedAt) - parseMs(a.caseRecord.updatedAt) ||
        a.caseRecord.caseId.localeCompare(b.caseRecord.caseId),
    );
    const latestReviewer = sorted.find((i) => i.caseRecord.role === "reviewer" && i.caseRecord.branch);
    const activeBranch = latestReviewer?.caseRecord.branch ?? sorted.find((i) => i.caseRecord.branch)?.caseRecord.branch ?? null;
    const filtered = sorted.filter((item) => {
      if (item.caseRecord.role === "oracle") return true;
      if (!activeBranch || !item.caseRecord.branch) return true;
      return item.caseRecord.branch === activeBranch;
    });

    const arbitratedReviewIds = new Set<string>();
    for (const item of filtered) {
      if (item.caseRecord.kind !== "arbitrate") continue;
      if (item.caseRecord.planPath?.trim()) arbitratedReviewIds.add(item.caseRecord.planPath.trim());
      for (const r of item.rounds) {
        const t = extractArbitrationTargetCaseId(item.caseRecord, r.reason, parseRoundResultJson(r.result));
        if (t) arbitratedReviewIds.add(t);
      }
    }

    const steps: PipelineStepView[] = [];
    const caseOutcomes: CaseOutcomeSummary[] = [];
    const findingMap = new Map<string, FindingView>();
    let totalDuration = 0;
    let hasDuration = false;
    let totalTokens = 0;
    let hasTokens = false;

    for (const item of filtered) {
      const hasLinkedArb = arbitratedReviewIds.has(item.caseRecord.caseId);
      const caseSteps = buildStepsForCase(item, nowMs, hasLinkedArb);
      let caseLatestMs = parseMs(item.caseRecord.updatedAt);
      for (const s of caseSteps) {
        steps.push(s);
        caseLatestMs = Math.max(caseLatestMs, parseMs(s.endedAt) || parseMs(s.startedAt));
        if (s.durationMs !== null && Number.isFinite(s.durationMs) && s.durationMs > 0) {
          totalDuration += s.durationMs;
          hasDuration = true;
        }
      }
      caseOutcomes.push({
        role: item.caseRecord.role,
        kind: item.caseRecord.kind,
        status: item.caseRecord.status,
        updatedAtMs: caseLatestMs,
        running: item.caseRecord.status === "running" || caseSteps.some((s) => s.verdict === "running"),
      });
      if (item.caseRecord.status !== "skipped" && item.caseTokens !== null && item.caseTokens !== undefined && item.caseTokens > 0) {
        totalTokens += item.caseTokens;
        hasTokens = true;
      }
      for (const f of item.findings) {
        const compositeKey = `${item.caseRecord.caseId}:${f.findingId}`;
        if (!findingMap.has(compositeKey)) {
          findingMap.set(compositeKey, toFindingView(f));
        }
      }
    }

    steps.sort(compareStepsDesc);
    const findings = Array.from(findingMap.values());
    const resolved = findings.filter((f) => f.status === "resolved" || f.status === "overruled").length;
    const open = findings.filter((f) => f.status === "open" || f.status === "upheld").length;
    const primary = filtered[0] ?? sorted[0]!;
    const latestStep = steps[0];
    const updatedAt =
      latestStep?.endedAt || latestStep?.startedAt || primary.caseRecord.updatedAt;
    const latestTimestampMs = Math.max(parseMs(updatedAt), ...filtered.map((f) => parseMs(f.caseRecord.updatedAt)));
    const finalUpdatedAt =
      latestTimestampMs > parseMs(updatedAt)
        ? (filtered.find((f) => parseMs(f.caseRecord.updatedAt) === latestTimestampMs)?.caseRecord.updatedAt ?? updatedAt)
        : updatedAt;

    groups.push({
      worktreePath: primary.caseRecord.worktreePath,
      repo: primary.repoRoot || primary.caseRecord.repo,
      branch: activeBranch,
      updatedAt: finalUpdatedAt,
      state: deriveGroupStateFromCases(caseOutcomes, steps),
      totals: {
        durationMs: hasDuration ? totalDuration : null,
        tokens: hasTokens ? totalTokens : null,
        findings: findings.length,
        resolved,
        open,
      },
      steps,
      findings,
    });
  }

  groups.sort(
    (a, b) =>
      parseMs(b.updatedAt) - parseMs(a.updatedAt) ||
      a.worktreePath.localeCompare(b.worktreePath),
  );
  return groups;
}

const COMPACT_MAX_PIPELINES = 20;
const COMPACT_MAX_STEPS = 16;
const COMPACT_MAX_TEXT_CHARS = 400;

function truncateCompactText(text: string | null, maxChars = COMPACT_MAX_TEXT_CHARS): string | null {
  if (text === null) return null;
  if (text.length <= maxChars) return text;
  return `${text.slice(0, Math.max(1, maxChars - 1))}…`;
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
    const wtNorm = normalizeWorktreePath(p.worktreePath);
    const repoNorm = normalizeWorktreePath(p.repo);
    return wtNorm === activeNorm || repoNorm === activeNorm || wtNorm.startsWith(`${activeNorm}/`);
  };

  let keptPipelines: WorktreePipelineView[];
  if (pipelines.length <= maxPipelines) {
    keptPipelines = [...pipelines];
  } else {
    const pinned: WorktreePipelineView[] = [];
    const rest: WorktreePipelineView[] = [];
    for (const p of pipelines) {
      if (isPinned(p)) pinned.push(p);
      else rest.push(p);
    }
    const remainingSlots = Math.max(0, maxPipelines - pinned.length);
    const selectedSet = new Set<WorktreePipelineView>([...pinned, ...rest.slice(0, remainingSlots)]);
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
      const slots = Math.max(0, maxSteps - urgent.length);
      const selected = new Set<PipelineStepView>([...urgent, ...nonUrgent.slice(0, slots)]);
      keptSteps = p.steps.filter((s) => selected.has(s));
    }

    const referencedFindingIds = new Set<string>();
    const compactSteps = keptSteps.map((s) => {
      for (const id of s.raised) referencedFindingIds.add(`${s.caseId}:${id}`);
      for (const id of s.resolved) referencedFindingIds.add(`${s.caseId}:${id}`);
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
        ...(s.rulings
          ? {
              rulings: s.rulings.map((r) => ({
                ...r,
                reason: truncateCompactText(r.reason, maxText) ?? "",
              })),
            }
          : {}),
      };
    });

    const compactFindings = p.findings
      .filter((f) => {
        if (f.status === "open" || f.status === "upheld") return true;
        if (f.caseId && referencedFindingIds.has(`${f.caseId}:${f.id}`)) return true;
        return referencedFindingIds.has(`:${f.id}`);
      })
      .map((f) => ({
        ...f,
        claim: truncateCompactText(f.claim, maxText) ?? f.claim,
        acceptanceCriteria: truncateCompactText(f.acceptanceCriteria, maxText),
        dispute: truncateCompactText(f.dispute, maxText),
        rulingReason: truncateCompactText(f.rulingReason, maxText),
      }));

    return {
      ...p,
      steps: compactSteps,
      findings: compactFindings,
    };
  });
}

function splitModelLabel(agent: string | null, modelLabel: string): { readonly agent: string | null; readonly model: string | null } {
  const raw = modelLabel.trim();
  if (!raw || raw === "—") return { agent, model: null };
  const slash = raw.indexOf("/");
  if (slash > 0) {
    return {
      agent: agent || raw.slice(0, slash),
      model: raw.slice(slash + 1) || null,
    };
  }
  return { agent, model: raw };
}

export function buildLegacyPipelinesFromRows(
  reviewers: readonly LegacyReviewerRowLike[],
  oracles: readonly LegacyOracleRowLike[],
): readonly WorktreePipelineView[] {
  type Bucket = {
    worktreePath: string;
    repo: string;
    branch: string | null;
    steps: PipelineStepView[];
    cases: CaseOutcomeSummary[];
    updatedMs: number;
    updatedAt: string;
    openTotal: number;
  };
  const buckets = new Map<string, Bucket>();

  const ensureBucket = (wtPath: string, repo: string, branch: string | null, updatedAt: string): Bucket | null => {
    const norm = normalizeWorktreePath(wtPath);
    if (!norm) return null;
    const ms = parseMs(updatedAt);
    const existing = buckets.get(norm);
    if (existing) {
      if (!existing.repo && repo) existing.repo = repo;
      if (ms > existing.updatedMs) {
        existing.updatedMs = ms;
        existing.updatedAt = updatedAt;
        if (branch) existing.branch = branch;
      } else if (!existing.branch && branch) {
        existing.branch = branch;
      }
      return existing;
    }
    const created: Bucket = {
      worktreePath: wtPath,
      repo,
      branch,
      steps: [],
      cases: [],
      updatedMs: ms,
      updatedAt,
      openTotal: 0,
    };
    buckets.set(norm, created);
    return created;
  };

  const latestBranchByWt = new Map<string, { readonly branch: string; readonly ms: number }>();
  for (const r of reviewers) {
    const norm = normalizeWorktreePath(r.worktreePath);
    if (!norm || !r.branch || r.branch === "(detached)") continue;
    const ms = parseMs(r.updatedAt);
    const cur = latestBranchByWt.get(norm);
    if (!cur || ms > cur.ms) latestBranchByWt.set(norm, { branch: r.branch, ms });
  }

  for (const r of reviewers) {
    const norm = normalizeWorktreePath(r.worktreePath);
    const activeBr = latestBranchByWt.get(norm)?.branch ?? null;
    if (activeBr && r.branch && r.branch !== "(detached)" && r.branch !== activeBr) continue;
    const b = ensureBucket(r.worktreePath, r.repo, r.branch !== "(detached)" ? r.branch : null, r.updatedAt);
    if (!b) continue;
    const parsed = splitModelLabel(r.agent, r.modelLabel);
    const verdict = r.running ? "running" : normalizeStatusToVerdict(r.status, "review");
    const round = Math.max(1, r.round || 1);
    b.steps.push({
      key: `${r.caseId}#${round}`,
      caseId: r.caseId,
      role: "reviewer",
      kind: "review",
      label: stepLabel("reviewer", "review", round),
      round,
      agent: parsed.agent,
      model: parsed.model,
      effort: null,
      family: null,
      startedAt: r.startedAt,
      endedAt: r.endedAt ?? (r.running ? null : r.updatedAt),
      durationMs: r.durationMs ?? null,
      tokens: r.totalTokens,
      verdict,
      conclusion: r.status.toUpperCase(),
      summary: r.summary?.trim() || r.reason?.trim() || null,
      trigger: {
        kind: "manual",
        ruleIndex: null,
        reason: r.reason?.trim() ?? "",
        headSha: r.lastReviewedSha ?? null,
      },
      raised: [],
      resolved: [],
      sessionId: r.sessionId,
      terminalHandle: r.terminalHandle,
      sessionAlive: r.running,
    });
    b.cases.push({
      role: "reviewer",
      kind: "review",
      status: r.running ? "running" : r.status,
      updatedAtMs: parseMs(r.updatedAt) || parseMs(r.endedAt) || parseMs(r.startedAt),
      running: r.running,
    });
    if (verdict === "block" && typeof r.openFindings === "number" && r.openFindings > 0) {
      b.openTotal += r.openFindings;
    }
  }

  for (const o of oracles) {
    const b = ensureBucket(o.worktreePath, o.repo ?? "", null, o.updatedAt);
    if (!b) continue;
    const parsed = splitModelLabel(o.agent, o.modelLabel);
    const verdict = o.running ? "running" : normalizeStatusToVerdict(o.status, o.kind);
    const round = Math.max(1, o.round || 1);
    const optMatch = /^DECIDE\s+(.+)$/i.exec(o.conclusion.trim());
    b.steps.push({
      key: `${o.caseId}#${round}`,
      caseId: o.caseId,
      role: "oracle",
      kind: o.kind,
      label: stepLabel("oracle", o.kind, round),
      round,
      agent: parsed.agent,
      model: parsed.model,
      effort: null,
      family: null,
      startedAt: o.startedAt,
      endedAt: o.endedAt ?? (o.running ? null : o.updatedAt),
      durationMs: o.durationMs ?? null,
      tokens: o.totalTokens,
      verdict,
      conclusion: optMatch ? optMatch[1]!.trim() : o.conclusion,
      summary: o.summary?.trim() || o.title.trim() || null,
      trigger: {
        kind: "manual",
        ruleIndex: null,
        reason: o.title.trim(),
        headSha: null,
      },
      raised: [],
      resolved: [],
      sessionId: o.sessionId,
      terminalHandle: o.terminalHandle,
      sessionAlive: o.running,
    });
    b.cases.push({
      role: "oracle",
      kind: o.kind,
      status: o.running ? "running" : o.status,
      updatedAtMs: parseMs(o.updatedAt) || parseMs(o.endedAt) || parseMs(o.startedAt),
      running: o.running,
    });
  }

  const groups: WorktreePipelineView[] = [];
  for (const b of buckets.values()) {
    b.steps.sort(compareStepsDesc);
    let durSum = 0;
    let hasDur = false;
    let tokSum = 0;
    let hasTok = false;
    for (const s of b.steps) {
      if (s.durationMs !== null && s.durationMs > 0) {
        durSum += s.durationMs;
        hasDur = true;
      }
      if (s.tokens !== null && s.tokens > 0) {
        tokSum += s.tokens;
        hasTok = true;
      }
    }
    groups.push({
      worktreePath: b.worktreePath,
      repo: b.repo,
      branch: b.branch,
      updatedAt: b.updatedAt,
      state: deriveGroupStateFromCases(b.cases, b.steps),
      totals: {
        durationMs: hasDur ? durSum : null,
        tokens: hasTok ? tokSum : null,
        findings: b.openTotal,
        resolved: 0,
        open: b.openTotal,
      },
      steps: b.steps,
      findings: [],
    });
  }

  groups.sort(
    (a, b) =>
      parseMs(b.updatedAt) - parseMs(a.updatedAt) ||
      a.worktreePath.localeCompare(b.worktreePath),
  );
  return groups;
}
