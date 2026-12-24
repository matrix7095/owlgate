import type { OrcaWorkerApi } from "orca/worker";
import { type JumpContext, jumpToSession } from "./hosts/session-jump.js";
import { type LocalSnapshotRequest, readLocalSnapshot } from "./hosts/local/snapshot.js";
import type { V1JumpRequest } from "./views/replies.js";

/** The old path of the modules below. It goes away with its last importer in src/. */
export type { GuidanceAgentState, GuidanceAgentStatus, GuidanceStatusPayload } from "../../kernel/guidance.js";
export type {
  FindingView, PipelineAttentionKind, PipelineGroupState, PipelineStepRiskMatchView, PipelineStepRiskView, PipelineStepRulingView, PipelineStepTriggerView, PipelineStepView, PipelineTotals, StepVerdict, WorktreeDiffSummaryView, WorktreePipelineView,
} from "../../kernel/pipeline/types.js";
export type { WorktreeBadgeConfig, WorktreeBadgeStyle } from "../../kernel/worktree-badge.js";
export type { HotspotFileStat, ProjectRubricBriefStat } from "../../kernel/review-quality.js";
export type { ProjectQualityReportView } from "../../usecases/status/project-reports.js";
export type { HostTimingSnapshot as HostConnectionStatsView } from "./diagnostics.js";
export type { ModelOptionView, RepoOptionView } from "./hosts/types.js";
export type * from "./views/policy.js";
export type * from "./views/replies.js";
export type * from "./views/snapshot.js";
export { buildWorktreePipelines, classifyPipelineAttention, resolvePipelineAttentionVerdict } from "../shared/pipeline-view.js";
export { parseStatusUntrackedZ } from "../../adapters/git/changes-async.js";
export { testLocalPolicy as runV1PolicyTest } from "./hosts/local/policy-test.js";
export { normalizeSessions, type OrcaSessionSummary } from "./hosts/local/sessions.js";
export { readWorktreeDiff as collectWorktreeDiffSummaryAsync } from "./hosts/local/snapshot.js";
export { emptyPolicySummary, policyHasRepoOverride, policyObjectToSummaryView } from "./policy/summary.js";
export const buildV1PanelSnapshot = ({ host }: OrcaWorkerApi, request?: LocalSnapshotRequest) => readLocalSnapshot(host, request);
export const jumpToV1Session = ({ host }: OrcaWorkerApi, req: V1JumpRequest, context?: JumpContext) => jumpToSession(host, req, context);
