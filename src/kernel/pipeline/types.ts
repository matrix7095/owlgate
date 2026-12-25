import type { CaseRecord, FindingRecord, FindingSeverity, FindingStatus, RoundRecord } from "../../ports/store.js";
import type { OwnerQuestionView } from "../owner-question.js";
import type { RiskRuleMatch } from "../risk.js";
import type { StoredRiskDetails } from "../round-outcome.js";

/** The timeline of a worktree: every round of its cases, what each one concluded, and the state that they add up to. The CLI sends it as JSON, also between versions. */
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
export type PipelineOwnerQuestionView = Pick<OwnerQuestionView, "reason" | "recommendation" | "options" | "ifNoDecision">;
export interface PipelineStepView {
  readonly unconfirmedSince?: string;
  readonly attention?: "reviewer_question" | "invalid_conclusion";
  /** Set while the round waits for the owner's choice. An older host leaves it out. */
  readonly ownerQuestion?: PipelineOwnerQuestionView;
  readonly key: string; readonly caseId: string; readonly role: "reviewer" | "oracle"; readonly kind: string;
  readonly label: string; readonly round: number; readonly agent: string | null; readonly model: string | null;
  readonly effort: string | null; readonly family: string | null; readonly startedAt: string; readonly endedAt: string | null;
  readonly durationMs: number | null; readonly tokens: number | null; readonly verdict: StepVerdict;
  readonly conclusion: string | null; readonly summary: string | null; readonly revisitWhen?: string; readonly trigger: PipelineStepTriggerView;
  /** Findings by ID: first reported in this round, settled by it, and still open after it. */
  readonly raised: readonly string[]; readonly resolved: readonly string[]; readonly remaining?: readonly string[];
  readonly targetCaseId?: string | null; readonly ruledFindingIds?: readonly string[]; readonly rulings?: readonly PipelineStepRulingView[];
  readonly risk?: PipelineStepRiskView;
  readonly sessionId: string | null; readonly terminalHandle: string | null; readonly sessionAlive: boolean;
}
/** The counts of blockers are missing in the status of an older host. */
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
/** One case with its rounds. The lists hold one entry per round. */
export interface PipelineCaseInput {
  readonly caseRecord: CaseRecord; readonly rounds: readonly RoundRecord[]; readonly findings: readonly FindingRecord[];
  readonly caseTokens?: number | null; readonly roundTokens?: readonly (number | null)[];
  readonly sessionAliveByRound?: readonly boolean[]; readonly matchedSessionIdByRound?: readonly (string | null)[];
  readonly repoRoot?: string | null;
}
