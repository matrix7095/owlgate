import type { ActiveDelegationLeaseView } from "../../../kernel/delegation.js";
import type { CodexTrustReceipt, GuidanceStatusPayload } from "../../../kernel/guidance.js";
import type { WorktreeBadgeConfig } from "../../../kernel/worktree-badge.js";
import type { OrcaAgentQuotaSnapshot } from "../../../ports/orca.js";
import type { PolicyScope } from "../policy/scoped.js";
import type { PolicyConflictKind, PolicyDelegationQuietWindowView, PolicySavePatch, PolicySummaryView, PolicyTestView } from "../views/policy.js";
import type { V1DelegationTestScriptResponse } from "../views/replies.js";

/**
 * What the panel can ask of a host. The local client calls the use cases in this process, and the paired client runs the CLI on that
 * host and checks its reply. A handler calls this interface and never asks which kind of host it has.
 */
export interface HostClient {
  showPolicy(scope: PolicyScope, repoRoot: string | null): Promise<{ readonly ok: boolean; readonly policy: PolicySummaryView; readonly error?: string }>;
  /** `isScopeImplied` is set when the panel named no scope. */
  savePolicy(change: PolicyTarget & { readonly patch: PolicySavePatch; readonly isScopeImplied?: boolean }): Promise<PolicyChange>;
  unsetPolicy(change: PolicyTarget & { readonly keys: readonly string[] }): Promise<PolicyChange>;
  /** Moves fields from the policy of a repository to the owner's own policy. */
  promotePolicy(change: PolicyPromotion): Promise<PolicyChange>;
  /** What the policy would do with the change that is in the repository now. */
  testPolicy(repoRoot: string): Promise<PolicyTestView>;
  setPaused(paused: boolean): Promise<Done>;
  setBadge(patch: Partial<WorktreeBadgeConfig>): Promise<Done>;
  grantLease(terms: LeaseTerms): Promise<Done & { readonly lease?: ActiveDelegationLeaseView | null }>;
  /** Without a repository, the return counts for all of them. */
  revokeLease(repoRoot: string | null): Promise<Done>;
  testScript(request: ScriptTest): Promise<V1DelegationTestScriptResponse>;
  reviewDecision(caseId: string, action: DecisionAction): Promise<DecisionOutcome>;
  readQuotas(): Promise<Quotas>;
  readGuidance(): Promise<Done & { readonly status?: GuidanceStatusPayload }>;
  changeGuidance(action: GuidanceAction, agent?: string): Promise<GuidanceChanged>;
}

export interface Done { readonly ok: boolean; readonly error?: string }

/** The `expect…` fields hold what the panel has seen. A file that differs is not changed, and the answer is a conflict. */
export interface PolicyTarget { readonly scope: PolicyScope; readonly repoRoot: string | null; readonly expectHash?: string | undefined; readonly expectPath?: string | undefined }
export interface PolicyPromotion { readonly repoRoot: string; readonly keys: readonly string[]; readonly expectRepoHash?: string | undefined; readonly expectGlobalHash?: string | undefined; readonly expectRepoPath?: string | undefined }
export interface PolicyChange extends Done {
  readonly conflict?: boolean; readonly conflictKind?: PolicyConflictKind; readonly hash?: string | null; readonly globalHash?: string | null; readonly repoHash?: string | null;
  readonly path?: string | null; readonly globalPath?: string | null; readonly repoPath?: string | null; readonly policy?: unknown;
}

export interface LeaseTerms { readonly scopeType: "repo" | "global"; readonly repoRoot?: string | null; readonly forDuration?: string | null; readonly untilClock?: string | null; readonly maxDecisions?: number | null }
/** Undefined fields come from the policy of the host. A `quietWindow` of null means none. */
export interface ScriptTest { readonly script?: string | null | undefined; readonly timezone?: string | null | undefined; readonly quietWindow?: Partial<PolicyDelegationQuietWindowView> | null | undefined }
export type DecisionAction = "accept" | "rollback";
export interface DecisionOutcome extends Done { readonly message?: string; readonly manualRequired?: boolean; readonly alreadyRolledBack?: boolean }

export interface Quotas extends Done { readonly agents: readonly OrcaAgentQuotaSnapshot[]; readonly installedAgents?: readonly string[]; readonly fetchedAt?: string }
export type GuidanceAction = "install" | "uninstall" | "on" | "off";
export interface GuidanceChanged extends Done { readonly status?: GuidanceStatusPayload; readonly warnings?: readonly string[]; readonly codexTrust?: CodexTrustReceipt }
