import type { PipelineStepRiskMatchView } from "../../../kernel/pipeline/types.js";
import type { RubricEnforcement } from "../../../kernel/rubrics.js";
import type { RuleActionTone } from "../policy-format.js";

/** The policy as the panel shows and edits it. */
export type PolicyFieldSource = "default" | "global" | "repo";
export type PolicyConflictKind = "content_hash" | "target_path";
type FamilyMode = "prefer_cross" | "require_cross" | "any";
interface PatchCandidate { readonly agent: string; readonly model: string; readonly effort?: "low" | "medium" | "high" | "xhigh"; readonly enabled?: boolean }
export interface PolicyReviewConfigView { readonly arbitrate_after: number; readonly max_rounds: number; readonly rotate_after_rounds: number; readonly rotate_after_tokens: number; readonly timeout_minutes: number }
export interface PolicyCandidateView { readonly agent: string; readonly model: string; readonly effort: string; readonly enabled?: boolean }
export interface PolicyCrossFamilyView { readonly reviewer: FamilyMode; readonly oracle: FamilyMode }
export interface PolicyAgentQuotaRuleView { readonly session?: number; readonly weekly?: number }
export interface PolicyQuotaView { readonly agents: Readonly<Record<string, PolicyAgentQuotaRuleView>> }
export interface PolicyDelegationQuietWindowView {
  readonly start: string;
  readonly end: string;
  readonly timezone: string;
}
export interface PolicyDelegationView {
  readonly enabled: boolean;
  readonly quiet_window: PolicyDelegationQuietWindowView | null;
  readonly script: string | null;
  readonly default_lease_ttl: string;
  readonly allowed_paths: readonly string[] | null;
}
export interface PolicyRubricItemView {
  readonly enforcement?: RubricEnforcement;
  readonly paths?: readonly string[];
}
export interface PolicyRubricFieldSources {
  readonly enforcement?: PolicyFieldSource;
  readonly paths?: PolicyFieldSource;
}
export interface PolicyRubricsView {
  readonly max_tokens_per_stage: number;
  readonly items: Readonly<Record<string, PolicyRubricItemView>>;
}
export interface PolicySavePatch {
  readonly cross_family?: { readonly reviewer?: FamilyMode; readonly oracle?: FamilyMode };
  readonly roles?: { readonly oracle?: readonly PatchCandidate[]; readonly reviewer?: readonly PatchCandidate[] };
  readonly review?: { readonly arbitrate_after?: number; readonly max_rounds?: number; readonly rotate_after_rounds?: number; readonly rotate_after_tokens?: number };
  readonly quota?: { readonly agents?: Readonly<Record<string, PolicyAgentQuotaRuleView>> };
  readonly delegation?: {
    readonly enabled?: boolean;
    readonly quiet_window?: PolicyDelegationQuietWindowView | null;
    readonly script?: string | null;
    readonly default_lease_ttl?: string;
    readonly allowed_paths?: readonly string[];
  };
  readonly rubrics?: {
    readonly max_tokens_per_stage?: number;
    readonly items?: Readonly<Record<string, PolicyRubricItemView | null>>;
  };
  readonly oracle?: { readonly confirm_plans?: boolean };
}
export interface PolicyRuleSummaryView { readonly index: number; readonly when: string; readonly then: string; readonly title: string; readonly subtitle?: string; readonly actionLabel: string; readonly actionTone: RuleActionTone }
export interface PolicySummaryView {
  readonly source: "repo" | "global" | "default" | "error"; readonly path: string;
  /** Paired global reads from older CLIs can only be checked against this plugin's defaults. */
  readonly validationSource?: "host" | "local";
  readonly layers?: { readonly global?: string | null; readonly repo?: string | null };
  readonly fieldSources?: Readonly<Record<string, PolicyFieldSource>>;
  readonly rubricFieldSources?: Readonly<Record<string, PolicyRubricFieldSources>>;
  readonly hashes?: { readonly global: string | null; readonly repo: string | null };
  readonly crossFamily: PolicyCrossFamilyView; readonly error?: string;
  readonly review: PolicyReviewConfigView; readonly quota?: PolicyQuotaView; readonly delegation?: PolicyDelegationView; readonly rubrics?: PolicyRubricsView; readonly oracle?: { readonly confirm_plans: boolean }; readonly oracleCandidates: readonly PolicyCandidateView[];
  readonly reviewerCandidates: readonly PolicyCandidateView[]; readonly rules: readonly PolicyRuleSummaryView[];
}
export interface PolicyTestView {
  readonly ok: boolean; readonly action?: string; readonly ruleIndex?: number | null; readonly reason?: string;
  readonly risk?: "L0" | "L1" | "L2"; readonly reviewBlocking?: boolean;
  readonly riskRuleIds?: readonly string[]; readonly riskReasons?: readonly string[];
  readonly riskMatches?: readonly PipelineStepRiskMatchView[]; readonly riskWarnings?: readonly PipelineStepRiskMatchView[];
  readonly matchedFiles?: readonly string[];
  readonly agent?: string; readonly model?: string; readonly effort?: string; readonly family?: string; readonly crossFamily?: boolean | null; readonly error?: string;
}
