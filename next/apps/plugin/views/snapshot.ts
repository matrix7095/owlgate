import type { ActiveDelegationLeaseView, DelegationRouteKind, DelegationScriptProbeResult } from "../../../kernel/delegation.js";
import type { WorktreeDiffSummaryView, WorktreePipelineView } from "../../../kernel/pipeline/types.js";
import type { RubricEnforcement, RubricNamespace, RubricRole, RubricStage } from "../../../kernel/rubrics.js";
import type { WorktreeBadgeConfig } from "../../../kernel/worktree-badge.js";
import type { DelegationDecisionRecord } from "../../../ports/store.js";
import type { ProjectQualityReportView } from "../../../usecases/status/project-reports.js";
import type { HostTimingSnapshot } from "../diagnostics.js";
import type { HostDiscoveryIssue, RepoOptionView } from "../hosts/types.js";
import type { PolicyDelegationQuietWindowView, PolicySummaryView } from "./policy.js";

/** Everything that the panel shows about one host. The worker sends it, and the panel only reads it. */
export interface HostOptionView { readonly hostId: string; readonly label: string; readonly kind: "local" | "environment"; readonly reachable: boolean; readonly stale: boolean; readonly platform?: string; readonly errorMessage?: string | null }
export interface DelegationSnapshotView {
  readonly presence: "online" | "resting";
  readonly route: DelegationRouteKind;
  readonly reason?: string;
  readonly reasonCode?: string;
  readonly reasonParams?: Readonly<Record<string, string | number>>;
  readonly enabled?: boolean;
  readonly activeLease?: ActiveDelegationLeaseView | null;
  readonly remainingLeaseMs?: number | null;
  readonly remainingBudget?: number | null;
  readonly onlineOverrideUntil?: string | null;
  readonly quietWindow?: PolicyDelegationQuietWindowView | null;
  readonly script?: string | null;
  readonly scriptProbe?: DelegationScriptProbeResult | null;
  readonly pendingDecisions?: readonly DelegationDecisionRecord[];
  readonly recentDecisions?: readonly DelegationDecisionRecord[];
}
export interface RubricCatalogItemView {
  readonly id: string;
  readonly namespace: RubricNamespace;
  readonly version: number;
  readonly description: string;
  readonly roles: readonly RubricRole[];
  readonly stages: readonly RubricStage[];
  readonly paths: readonly string[];
  readonly defaultEnforcement: RubricEnforcement;
  readonly estimatedTokens: number;
  readonly sourcePath: string;
  readonly hasPrecheck: boolean;
  readonly preview: string;
}
export interface ModelCatalogSummaryView { readonly count: number; readonly fetchedAt: number | null; readonly warningCount: number }
export interface CliAutoUpdateView {
  readonly enabled: boolean;
  readonly envDisabled?: boolean;
  readonly status?: "idle" | "syncing" | "deferred_busy" | "skipped_unmanaged" | "tripped";
  readonly detail?: string;
}
export interface PluginUpdateView {
  readonly latestVersion: string;
  readonly updateAvailable: boolean;
  readonly pluginKey?: string | null;
  readonly isDevInstall?: boolean;
  readonly command: string;
  readonly approvalCommand?: string;
}
export interface V1PanelSnapshot {
  readonly hostDiscoveryIssue?: HostDiscoveryIssue;
  readonly timelineSyncedAt?: string;
  readonly hostId: string; readonly hosts: readonly HostOptionView[]; readonly repos: readonly RepoOptionView[];
  readonly hiddenRepoPaths?: readonly string[]; readonly repoRoot: string | null; readonly pluginVersion: string;
  readonly cliVersion: string | null; readonly cliMissing: boolean; readonly cliUpdateAvailable: boolean;
  readonly cliAutoUpdate?: CliAutoUpdateView;
  readonly pluginUpdate?: PluginUpdateView;
  readonly localCliPath?: string | null; readonly connection?: string | null; readonly presence: "online" | "resting";
  readonly delegation?: DelegationSnapshotView;
  readonly paused: boolean; readonly worktreeBadge?: WorktreeBadgeConfig; readonly hostError?: string | null; readonly pipelines: readonly WorktreePipelineView[];
  readonly projectReports?: readonly ProjectQualityReportView[];
  readonly worktreeDiff?: WorktreeDiffSummaryView | null; readonly policy: PolicySummaryView; readonly globalPolicy?: PolicySummaryView;
  readonly rubricsCatalog?: readonly RubricCatalogItemView[]; readonly rubricsWarnings?: readonly string[];
  readonly connectionStats?: HostTimingSnapshot; readonly modelCatalog?: ModelCatalogSummaryView;
  readonly statusSessionMs?: number;
  readonly dataStale?: boolean; readonly persistPruned?: boolean; readonly policyPlaceholder?: boolean; readonly overlay?: boolean; readonly lastSuccessAt?: string | null; readonly refreshedAt: string;
}
