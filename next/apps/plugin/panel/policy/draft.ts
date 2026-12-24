import { normRepoPathKey } from "../../../../kernel/path-key.js";
import type { PolicyCandidateView, PolicySummaryView } from "../../views/policy.js";
import { type DelegationDraftState, DEFAULT_DELEGATION_DRAFT, normalizeDelegationDraft, type PolicyLayer, rebaseDelegationDraft } from "./delegation-draft.js";
import { normalizeQuotaMap, type QuotaDraftMap, rebaseQuotaMap } from "./quota.js";
import { DEFAULT_RUBRICS_DRAFT, normalizeRubricsDraft, rebaseRubricsDraft, type RubricsDraftState } from "./rubrics.js";

/** The settings are for a project, named by its path, or for all projects. */
export const GLOBAL_SCOPE = "__global__";
export const layerOf = (scopeKey: string): PolicyLayer => (scopeKey === GLOBAL_SCOPE ? "global" : "repo");
export type Effort = "low" | "medium" | "high" | "xhigh";
export type ReviewerFamilyMode = "prefer_cross" | "require_cross" | "any";
export type RoleKey = "reviewer" | "oracle";
export const DEFAULT_EFFORT: Readonly<Record<RoleKey, Effort>> = { oracle: "xhigh", reviewer: "high" };
export interface CandidateDraft { readonly agent: string; readonly model: string; readonly effort: Effort; readonly enabled?: boolean }
export interface ScopedPolicyEntry { readonly hostId: string; readonly scopeKey: string; readonly policy: PolicySummaryView }
/** What the owner sees in the settings. The baseline is the policy that it started from. */
export interface DraftState {
  readonly dirty: boolean; readonly scope: string; readonly baseline: ScopedPolicyEntry | null;
  readonly reviewerFamily: ReviewerFamilyMode; readonly oracleFamily: ReviewerFamilyMode;
  readonly arbitrateAfter: string; readonly maxRounds: string; readonly rotateRounds: string; readonly rotateTokens: string;
  readonly quota: QuotaDraftMap; readonly delegation: DelegationDraftState; readonly rubrics: RubricsDraftState; readonly confirmPlans: boolean;
  readonly oracle: readonly CandidateDraft[]; readonly reviewer: readonly CandidateDraft[];
}
export const EMPTY_DRAFT: DraftState = {
  dirty: false, scope: GLOBAL_SCOPE, baseline: null, reviewerFamily: "prefer_cross", oracleFamily: "prefer_cross", arbitrateAfter: "3", maxRounds: "6", rotateRounds: "3", rotateTokens: "400000",
  quota: {}, delegation: DEFAULT_DELEGATION_DRAFT, rubrics: DEFAULT_RUBRICS_DRAFT, confirmPlans: false, oracle: [], reviewer: [],
};

export const normalizeFamilyMode = (raw: string | undefined): ReviewerFamilyMode => (raw === "require_cross" || raw === "any" ? raw : "prefer_cross");
export const sameScopePath = (a: string, b: string): boolean => a === b || normRepoPathKey(a) === normRepoPathKey(b);
/** The name that the project list uses for a scope. A project that the list hides has no settings of its own. */
export function canonicalizeScopeKey(scope: string, repos: readonly { readonly path: string; readonly aliasPaths?: readonly string[] }[], hiddenPaths: readonly string[] = []): string {
  const isScope = (path: string) => sameScopePath(path, scope);
  if (!scope || scope === GLOBAL_SCOPE) return GLOBAL_SCOPE;
  const listed = repos.find(({ path }) => isScope(path));
  if (listed) return listed.path;
  return hiddenPaths.some(isScope) ? GLOBAL_SCOPE : (repos.find(({ aliasPaths }) => aliasPaths?.some(isScope))?.path ?? scope);
}

/** What a save has to find on the host. Otherwise somebody else changed the file. */
export const expectHash = (policy: PolicySummaryView | null, layer: PolicyLayer): string | undefined => (policy?.hashes ? (policy.hashes[layer] ?? "absent") : undefined);
export const expectRepoPath = (policy: PolicySummaryView | null): string | undefined => (policy?.layers ? (policy.layers.repo ?? undefined) : policy?.source === "repo" && policy.path ? policy.path : undefined);

type AnyCandidate = Pick<PolicyCandidateView, "agent" | "model" | "enabled"> & { readonly effort?: string };
export const sameCandidates = (a: readonly CandidateDraft[], b: readonly AnyCandidate[]): boolean => a.length === b.length && a.every(({ agent, model, effort, enabled }, index) => {
  const other = b[index]!;
  return agent.trim() === other.agent && model.trim() === other.model && effort === (other.effort ?? "high") && (enabled !== false) === (other.enabled !== false);
});
export const normCandidates = (list: readonly AnyCandidate[], role: RoleKey): CandidateDraft[] => list.map(({ agent, model, effort, enabled }) => ({
  agent: agent.trim(), model: model.trim(), effort: effort === "low" || effort === "medium" || effort === "high" || effort === "xhigh" ? effort : DEFAULT_EFFORT[role], ...(enabled === false ? { enabled: false } : {}),
}));

export function buildDraftFromPolicy(policy: PolicySummaryView, scopeKey: string, hostId: string): DraftState {
  const { crossFamily: family, review, quota, delegation, rubrics, oracle, oracleCandidates = [], reviewerCandidates = [] } = policy;
  return {
    dirty: false, scope: scopeKey, baseline: { hostId, scopeKey, policy }, reviewerFamily: normalizeFamilyMode(family?.reviewer), oracleFamily: normalizeFamilyMode(family?.oracle),
    arbitrateAfter: String(review?.arbitrate_after ?? 3), maxRounds: String(review?.max_rounds ?? 6), rotateRounds: String(review?.rotate_after_rounds ?? 3), rotateTokens: String(review?.rotate_after_tokens ?? 400_000),
    quota: normalizeQuotaMap(quota?.agents), delegation: normalizeDelegationDraft(delegation), rubrics: normalizeRubricsDraft(rubrics), confirmPlans: oracle?.confirm_plans === true,
    oracle: normCandidates(oracleCandidates, "oracle"), reviewer: normCandidates(reviewerCandidates, "reviewer"),
  };
}
/** Keeps what the owner changed, and takes the rest from the policy that is saved now. */
export function rebaseDirtyDraftOntoPolicy(draft: DraftState, policy: PolicySummaryView, hostId: string, scopeKey: string): DraftState {
  const before = draft.baseline ? buildDraftFromPolicy(draft.baseline.policy, scopeKey, hostId) : null, now = buildDraftFromPolicy(policy, scopeKey, hostId);
  const pick = <K extends keyof DraftState>(key: K) => (before && draft[key] === before[key] ? now[key] : draft[key]), pickList = (role: RoleKey) => (before && sameCandidates(draft[role], before[role]) ? now[role] : draft[role]);
  return {
    dirty: true, scope: scopeKey, baseline: now.baseline, reviewerFamily: pick("reviewerFamily"), oracleFamily: pick("oracleFamily"),
    arbitrateAfter: pick("arbitrateAfter"), maxRounds: pick("maxRounds"), rotateRounds: pick("rotateRounds"), rotateTokens: pick("rotateTokens"), confirmPlans: pick("confirmPlans"),
    quota: rebaseQuotaMap(draft.quota, before?.quota ?? null, now.quota), delegation: rebaseDelegationDraft(draft.delegation, before?.delegation ?? null, now.delegation), rubrics: rebaseRubricsDraft(draft.rubrics, before?.rubrics ?? null, now.rubrics),
    oracle: pickList("oracle"), reviewer: pickList("reviewer"),
  };
}
