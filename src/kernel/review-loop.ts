import type { ReviewerConclusion } from "../contracts/index.js";
import type { FindingSeverity, FindingStatus } from "../ports/store.js";
import { assertNever } from "./assert-never.js";

export interface GateInitiationOptions { readonly isActiveWorkerTerminal?: boolean; }
export const DEFAULT_WORKER_LIVENESS_MARGIN_MS = 5 * 60_000;
export const STARTUP_SUPPRESSION_WINDOW_MS = 120_000;

export function isRunningCaseFresh(timestampIso: string | null | undefined, nowMs: number, maxAgeMs: number): boolean {
  if (!timestampIso || !Number.isFinite(nowMs) || !Number.isFinite(maxAgeMs) || maxAgeMs <= 0) return false;
  const ts = Date.parse(timestampIso);
  if (!Number.isFinite(ts)) return false;
  const ageMs = nowMs - ts;
  return ageMs >= -60_000 && ageMs <= maxAgeMs;
}

export function canInitiateGate(
  env: Readonly<Record<string, string | undefined>>,
  opts?: GateInitiationOptions,
): { readonly allowed: true } | { readonly allowed: false; readonly reason: string } {
  if (env["OWLGATE_ACTIVE"] === "1") {
    return { allowed: false, reason: "Recursive gate or skip invocation is forbidden when OWLGATE_ACTIVE=1." };
  }
  if (opts?.isActiveWorkerTerminal === true) {
    return {
      allowed: false,
      reason: "Recursive gate or config invocation is forbidden from an active OwlGate worker terminal (ORCA_TERMINAL_HANDLE matches a fresh running round).",
    };
  }
  return { allowed: true };
}

export interface ReviewerSessionRef {
  readonly agent: string; readonly model: string; readonly family: string;
  readonly effort?: string | null;
  readonly terminalHandle: string | null; readonly sessionId: string | null; readonly dispatchId: string | null;
}
export interface ReviewFindingItem {
  readonly id: string; readonly severity: FindingSeverity; readonly file: string | null; readonly line: number | null;
  readonly claim: string; readonly status: FindingStatus; readonly priorId?: string | null;
}
export interface ReviewState {
  readonly caseId: string; readonly repo: string; readonly branch: string; readonly worktreePath: string;
  readonly round: number; readonly lastReviewedSha: string | null; readonly lastVerdict: "PASS" | "BLOCK" | null;
  readonly openFindings: readonly ReviewFindingItem[]; readonly reviewer: ReviewerSessionRef | null; readonly arbitrations: number;
}
export interface ReviewLoopConfig {
  readonly arbitrateAfter: number; readonly maxRounds: number; readonly rotateAfterRounds: number; readonly rotateAfterTokens: number;
}
export interface ArbitrationRulingItem { readonly findingId: string; readonly ruling: "upheld" | "overruled"; readonly reason: string; }

export type ReviewLoopEvent =
  | { readonly type: "start_round"; readonly headSha: string; readonly reviewerAlive: boolean; readonly totalTokens: number | null; readonly selectedAgent?: string; readonly selectedModel?: string; readonly selectedEffort?: string }
  | { readonly type: "tampered" }
  | { readonly type: "conclusion_invalid"; readonly retryCount: number; readonly errors: readonly string[] }
  | { readonly type: "conclusion_valid"; readonly conclusion: ReviewerConclusion; readonly reviewer: ReviewerSessionRef }
  | { readonly type: "arbitration_ruled"; readonly rulings: readonly ArbitrationRulingItem[] }
  | { readonly type: "skipped"; readonly headSha: string; readonly reason: string };

export type ReviewLoopAction =
  | { readonly kind: "dispatch_new"; readonly round: number; readonly closePreviousTerminal: string | null; readonly reason: string }
  | { readonly kind: "dispatch_reuse"; readonly round: number; readonly terminalHandle: string; readonly reason: string }
  | { readonly kind: "retry_same_round"; readonly round: number; readonly errors: readonly string[] }
  | { readonly kind: "pass" | "pass_by_arbitration"; readonly exitCode: 0; readonly closeTerminal: boolean }
  | { readonly kind: "block"; readonly exitCode: 1; readonly closeTerminal: boolean }
  | { readonly kind: "trigger_arbitration"; readonly exitCode: 1; readonly closeTerminal: boolean; readonly reason: string }
  | { readonly kind: "escalate_human"; readonly exitCode: 3; readonly closeTerminal: boolean; readonly reason: string }
  | { readonly kind: "tampered"; readonly exitCode: 5; readonly closeTerminal: boolean; readonly reason: string }
  | { readonly kind: "skipped"; readonly exitCode: 0; readonly closeTerminal: boolean; readonly reason: string };

export interface ReviewLoopStep { readonly nextState: ReviewState; readonly action: ReviewLoopAction; }

function mergeFindings(existing: readonly ReviewFindingItem[], conclusion: ReviewerConclusion): readonly ReviewFindingItem[] {
  const resolved = new Set(conclusion.resolved_prior_ids);
  const byId = new Map<string, ReviewFindingItem>();
  for (const item of existing) if (!resolved.has(item.id) && (item.status === "open" || item.status === "upheld")) byId.set(item.id, item);
  for (const f of conclusion.findings) {
    byId.set(f.id, { id: f.id, severity: f.severity, file: f.file, line: f.line, claim: f.claim, status: "open", priorId: f.prior_id });
  }
  return Array.from(byId.values());
}

export function shouldAutoArbitrateRound(round: number, arbitrations: number, cfg: Pick<ReviewLoopConfig, "arbitrateAfter" | "maxRounds">): boolean {
  if (arbitrations >= 2) return false;
  const next = arbitrations === 0
    ? cfg.arbitrateAfter
    : Math.min((arbitrations + 1) * cfg.arbitrateAfter, Math.max(cfg.arbitrateAfter + 1, cfg.maxRounds - 1));
  return round >= next;
}

const escalate = (nextState: ReviewState, reason: string): ReviewLoopStep => ({
  nextState: { ...nextState, reviewer: null },
  action: { kind: "escalate_human", exitCode: 3, closeTerminal: true, reason },
});

export function isWithinSessionRotationBounds(inp: {
  readonly round: number; readonly reviewerAlive: boolean; readonly totalTokens: number | null;
  readonly prevAgent?: string | null; readonly prevModel?: string | null; readonly selectedAgent?: string | null; readonly selectedModel?: string | null;
  readonly prevEffort?: string | null; readonly selectedEffort?: string | null;
  readonly rotateAfterRounds: number; readonly rotateAfterTokens: number;
}): boolean {
  if (!inp.reviewerAlive || inp.round <= 0) return false;
  if ((inp.selectedAgent && inp.prevAgent && inp.prevAgent !== inp.selectedAgent) || (inp.selectedModel && inp.prevModel && inp.prevModel !== inp.selectedModel)) return false;
  if (inp.selectedEffort != null && inp.prevEffort !== inp.selectedEffort) return false;
  return inp.round < inp.rotateAfterRounds && (inp.totalTokens === null || inp.totalTokens < inp.rotateAfterTokens);
}

function startRound(state: ReviewState, event: Extract<ReviewLoopEvent, { type: "start_round" }>, cfg: ReviewLoopConfig): ReviewLoopStep {
  const round = state.round + 1, previous = state.reviewer, prevHandle = previous?.terminalHandle ?? null;
  if (previous && prevHandle && isWithinSessionRotationBounds({
    ...event, ...cfg, round: state.round, prevAgent: previous.agent, prevModel: previous.model, prevEffort: previous.effort ?? null,
  })) {
    return { nextState: { ...state, round }, action: { kind: "dispatch_reuse", round, terminalHandle: prevHandle, reason: `reusing existing reviewer terminal for round ${round}` } };
  }
  const sameModel = (!event.selectedAgent || state.reviewer?.agent === event.selectedAgent)
    && (!event.selectedModel || state.reviewer?.model === event.selectedModel);
  const underRound = state.round > 0 && state.round < cfg.rotateAfterRounds;
  const reason = state.round === 0 ? "starting fresh reviewer session"
    : !event.reviewerAlive || !prevHandle ? "previous reviewer terminal is no longer alive; starting fresh session"
    : !sameModel ? "selected reviewer model changed; rotating to fresh session"
    : event.selectedEffort !== undefined && previous?.effort !== event.selectedEffort ? "reviewer effort changed or unknown; rotating to fresh session"
    : !underRound ? `reached rotate_after_rounds (${cfg.rotateAfterRounds}); rotating to fresh session`
    : `reached rotate_after_tokens (${cfg.rotateAfterTokens}); rotating to fresh session`;
  return {
    nextState: { ...state, round, reviewer: null },
    action: { kind: "dispatch_new", round, closePreviousTerminal: event.reviewerAlive && prevHandle ? prevHandle : null, reason },
  };
}

function acceptConclusion(state: ReviewState, event: Extract<ReviewLoopEvent, { type: "conclusion_valid" }>, cfg: ReviewLoopConfig): ReviewLoopStep {
  const updated: ReviewState = {
    ...state, lastReviewedSha: event.conclusion.head_sha, lastVerdict: event.conclusion.verdict,
    openFindings: mergeFindings(state.openFindings, event.conclusion), reviewer: event.reviewer,
  };
  if (event.conclusion.verdict === "PASS") {
    return { nextState: { ...updated, openFindings: [], reviewer: null }, action: { kind: "pass", exitCode: 0, closeTerminal: true } };
  }
  if (state.round >= cfg.maxRounds) return escalate(updated, `reached max_rounds (${cfg.maxRounds}) with remaining blockers`);
  if (shouldAutoArbitrateRound(state.round, state.arbitrations, cfg)) {
    return { nextState: updated, action: { kind: "trigger_arbitration", exitCode: 1, closeTerminal: true, reason: `reached arbitrate_after (${cfg.arbitrateAfter}) consecutive BLOCK rounds` } };
  }
  return { nextState: updated, action: { kind: "block", exitCode: 1, closeTerminal: true } };
}

function applyRulings(state: ReviewState, event: Extract<ReviewLoopEvent, { type: "arbitration_ruled" }>): ReviewLoopStep {
  const rulingMap = new Map(event.rulings.map((r) => [r.findingId, r]));
  const remaining = state.openFindings.filter((f) => f.severity === "blocker" && rulingMap.get(f.id)?.ruling !== "overruled");
  const arbitrations = state.arbitrations + 1;
  if (remaining.length === 0) {
    return { nextState: { ...state, lastVerdict: "PASS", openFindings: [], arbitrations, reviewer: null }, action: { kind: "pass_by_arbitration", exitCode: 0, closeTerminal: true } };
  }
  if (arbitrations >= 2) {
    return escalate({ ...state, openFindings: remaining, arbitrations }, "findings remained upheld after second arbitration; escalating to human");
  }
  return { nextState: { ...state, openFindings: remaining, arbitrations }, action: { kind: "block", exitCode: 1, closeTerminal: true } };
}

export function stepReviewLoop(state: ReviewState, event: ReviewLoopEvent, cfg: ReviewLoopConfig): ReviewLoopStep {
  switch (event.type) {
    case "start_round": return startRound(state, event, cfg);
    case "tampered":
      return { nextState: { ...state, reviewer: null }, action: { kind: "tampered", exitCode: 5, closeTerminal: true, reason: "worktree or HEAD changed during review; round voided" } };
    case "conclusion_invalid":
      return event.retryCount < 1
        ? { nextState: state, action: { kind: "retry_same_round", round: state.round, errors: event.errors } }
        : escalate(state, `reviewer conclusion invalid after retry: ${event.errors.join("; ")}`);
    case "conclusion_valid": return acceptConclusion(state, event, cfg);
    case "arbitration_ruled": return applyRulings(state, event);
    case "skipped":
      return {
        nextState: { ...state, lastReviewedSha: event.headSha, lastVerdict: "PASS", openFindings: [], reviewer: null },
        action: { kind: "skipped", exitCode: 0, closeTerminal: true, reason: event.reason },
      };
    default:
      return assertNever(event, "unknown ReviewLoopEvent");
  }
}
