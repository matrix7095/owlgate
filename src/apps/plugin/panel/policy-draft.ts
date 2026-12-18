import { DEFAULT_LOCALE, m, type SupportedLocale } from "../i18n/index.js";
import { normRepoPathKey as normalizeScopePath, patchedPolicyKeys } from "../policy-utils.js";
import type {
  PolicyCandidateView, PolicyFieldSource, PolicySavePatch, PolicySummaryView,
} from "../v1-panel-service.js";
import {
  DEFAULT_DELEGATION_DRAFT, DEFAULT_DELEGATION_TIMEZONE, diffDelegationPatch,
  normalizeDelegationDraft, rebaseDelegationDraft, validateDelegationDraft, type DelegationDraftState,
} from "./delegation.js";
import { diffQuotaPatch, normalizeQuotaMap, rebaseQuotaMap, type QuotaDraftMap } from "./quota.js";
import {
  DEFAULT_RUBRICS_DRAFT, diffRubricsPatch, normalizeRubricsDraft, rebaseRubricsDraft, type RubricsDraftState,
} from "./rubrics.js";

export const GLOBAL_SCOPE = "__global__";

export type Effort = "low" | "medium" | "high" | "xhigh";
export type ReviewerFamilyMode = "prefer_cross" | "require_cross" | "any";
export interface CandidateDraft {
  readonly agent: string;
  readonly model: string;
  readonly effort: Effort;
  readonly enabled?: boolean;
}
export interface ScopedPolicyEntry {
  readonly hostId: string;
  readonly scopeKey: string;
  readonly policy: PolicySummaryView;
}
export interface DraftState {
  readonly dirty: boolean;
  readonly scope: string;
  readonly baseline: ScopedPolicyEntry | null;
  readonly reviewerFamily: ReviewerFamilyMode;
  readonly oracleFamily: ReviewerFamilyMode;
  readonly arbitrateAfter: string;
  readonly maxRounds: string;
  readonly rotateRounds: string;
  readonly rotateTokens: string;
  readonly quota: QuotaDraftMap;
  readonly delegation: DelegationDraftState;
  readonly rubrics: RubricsDraftState;
  readonly confirmPlans: boolean;
  readonly oracle: readonly CandidateDraft[];
  readonly reviewer: readonly CandidateDraft[];
}

export const EMPTY_DRAFT: DraftState = {
  dirty: false, scope: GLOBAL_SCOPE, baseline: null,
  reviewerFamily: "prefer_cross", oracleFamily: "prefer_cross",
  arbitrateAfter: "3", maxRounds: "6", rotateRounds: "3", rotateTokens: "400000",
  quota: {}, delegation: DEFAULT_DELEGATION_DRAFT, rubrics: DEFAULT_RUBRICS_DRAFT, confirmPlans: false, oracle: [], reviewer: [],
};

const normalizeEffort = (raw: string | undefined, fallback: Effort): Effort =>
  raw === "low" || raw === "medium" || raw === "high" || raw === "xhigh" ? raw : fallback;
export const normalizeFamilyMode = (raw: string | undefined): ReviewerFamilyMode =>
  raw === "require_cross" || raw === "any" ? raw : "prefer_cross";

export const sameScopePath = (a: string, b: string): boolean =>
  a === b || normalizeScopePath(a) === normalizeScopePath(b);

export function canonicalizeScopeKey(
  rawScope: string,
  repos: readonly { readonly path: string; readonly aliasPaths?: readonly string[] }[],
  hiddenRepoPaths?: readonly string[],
): string {
  if (!rawScope || rawScope === GLOBAL_SCOPE) return GLOBAL_SCOPE;
  const exact = repos.find((r) => sameScopePath(r.path, rawScope));
  if (exact) return exact.path;
  if (hiddenRepoPaths?.some((h) => sameScopePath(h, rawScope))) return GLOBAL_SCOPE;
  return repos.find((r) => r.aliasPaths?.some((a) => sameScopePath(a, rawScope)))?.path ?? rawScope;
}

export const expectHash = (pol: PolicySummaryView | null, layer: "global" | "repo"): string | undefined =>
  pol?.hashes ? ((layer === "global" ? pol.hashes.global : pol.hashes.repo) ?? "absent") : undefined;

export const expectRepoPath = (pol: PolicySummaryView | null): string | undefined =>
  !pol ? undefined : pol.layers !== undefined ? (pol.layers.repo ?? undefined) : pol.source === "repo" && pol.path ? pol.path : undefined;

export function parsePositiveInt(raw: string): number | null {
  const t = raw.trim();
  if (!/^\d+$/.test(t)) return null;
  const n = Number.parseInt(t, 10);
  return Number.isSafeInteger(n) && n >= 1 ? n : null;
}

export const sameCandidates = (a: readonly CandidateDraft[], b: readonly PolicyCandidateView[]): boolean =>
  a.length === b.length && a.every((c, i) => {
    const o = b[i]!;
    return c.agent.trim() === o.agent && c.model.trim() === o.model && c.effort === (o.effort ?? "high") && (c.enabled !== false) === (o.enabled !== false);
  });

export const normCandidates = (
  list: readonly { readonly agent: string; readonly model: string; readonly effort?: string | undefined; readonly enabled?: boolean | undefined }[],
  fallback: Effort,
): CandidateDraft[] =>
  list.map((c) => ({
    agent: c.agent.trim(), model: c.model.trim(), effort: normalizeEffort(c.effort, fallback),
    ...(c.enabled === false ? { enabled: false } : {}),
  }));

export function buildDraftFromPolicy(pol: PolicySummaryView, scopeKey: string, hostId: string): DraftState {
  return {
    dirty: false, scope: scopeKey, baseline: { hostId, scopeKey, policy: pol },
    reviewerFamily: normalizeFamilyMode(pol.crossFamily?.reviewer),
    oracleFamily: normalizeFamilyMode(pol.crossFamily?.oracle),
    arbitrateAfter: String(pol.review?.arbitrate_after ?? 3), maxRounds: String(pol.review?.max_rounds ?? 6),
    rotateRounds: String(pol.review?.rotate_after_rounds ?? 3), rotateTokens: String(pol.review?.rotate_after_tokens ?? 400_000),
    quota: normalizeQuotaMap(pol.quota?.agents),
    delegation: normalizeDelegationDraft(pol.delegation),
    rubrics: normalizeRubricsDraft(pol.rubrics),
    confirmPlans: pol.oracle?.confirm_plans === true,
    oracle: normCandidates(pol.oracleCandidates ?? [], "xhigh"), reviewer: normCandidates(pol.reviewerCandidates ?? [], "high"),
  };
}

export function rebaseDirtyDraftOntoPolicy(curDraft: DraftState, nextPol: PolicySummaryView, hostId: string, scopeKey: string): DraftState {
  const oldBase = curDraft.baseline?.policy ? buildDraftFromPolicy(curDraft.baseline.policy, scopeKey, hostId) : null;
  const nextBase = buildDraftFromPolicy(nextPol, scopeKey, hostId);
  const pick = <K extends keyof DraftState>(f: K): DraftState[K] => !oldBase ? curDraft[f]
    : (f === "oracle" || f === "reviewer"
      ? sameCandidates(curDraft[f] as readonly CandidateDraft[], oldBase[f] as readonly CandidateDraft[])
      : curDraft[f] === oldBase[f]) ? nextBase[f] : curDraft[f];
  return {
    ...curDraft, dirty: true, scope: scopeKey, baseline: { hostId, scopeKey, policy: nextPol },
    reviewerFamily: pick("reviewerFamily"), oracleFamily: pick("oracleFamily"),
    arbitrateAfter: pick("arbitrateAfter"), maxRounds: pick("maxRounds"), rotateRounds: pick("rotateRounds"),
    rotateTokens: pick("rotateTokens"), quota: rebaseQuotaMap(curDraft.quota, oldBase?.quota ?? null, nextBase.quota),
    delegation: rebaseDelegationDraft(curDraft.delegation, oldBase?.delegation ?? null, nextBase.delegation),
    rubrics: rebaseRubricsDraft(curDraft.rubrics, oldBase?.rubrics ?? null, nextBase.rubrics),
    confirmPlans: pick("confirmPlans"),
    oracle: pick("oracle"), reviewer: pick("reviewer"),
  };
}

export function applyPatchOptimistically(base: PolicySummaryView, patch: PolicySavePatch, scope: "global" | "repo"): PolicySummaryView {
  const fieldSources: Record<string, PolicyFieldSource> = { ...(base.fieldSources ?? {}) };
  const targetSource: PolicyFieldSource = scope === "repo" ? "repo" : "global";
  if (scope === "repo" || base.fieldSources) {
    for (const k of patchedPolicyKeys(patch)) fieldSources[k] = targetSource;
  }
  const nextQuotaAgents = patch.quota?.agents ? { ...(base.quota?.agents ?? {}), ...patch.quota.agents } : base.quota?.agents;
  const nextRubrics = patch.rubrics
    ? (() => {
        const items = { ...(base.rubrics?.items ?? {}) };
        for (const [id, entry] of Object.entries(patch.rubrics.items ?? {})) {
          if (entry === null) delete items[id];
          else items[id] = { ...(items[id] ?? {}), ...entry };
        }
        return { max_tokens_per_stage: patch.rubrics.max_tokens_per_stage ?? base.rubrics?.max_tokens_per_stage ?? 800, items };
      })()
    : base.rubrics;
  const nextDelegation = patch.delegation
    ? {
        enabled: patch.delegation.enabled ?? base.delegation?.enabled ?? true,
        quiet_window: patch.delegation.quiet_window !== undefined ? patch.delegation.quiet_window : (base.delegation?.quiet_window ?? null),
        script: patch.delegation.script !== undefined ? patch.delegation.script : (base.delegation?.script ?? null),
        default_lease_ttl: patch.delegation.default_lease_ttl ?? base.delegation?.default_lease_ttl ?? "8h",
        max_decisions_per_lease: patch.delegation.max_decisions_per_lease ?? base.delegation?.max_decisions_per_lease ?? 5,
        allowed_paths: patch.delegation.allowed_paths !== undefined ? patch.delegation.allowed_paths : (base.delegation?.allowed_paths ?? null),
      }
    : base.delegation;
  return {
    ...base, source: scope === "repo" ? "repo" : base.source === "default" ? "global" : base.source,
    crossFamily: { reviewer: normalizeFamilyMode(patch.cross_family?.reviewer ?? base.crossFamily?.reviewer), oracle: normalizeFamilyMode(patch.cross_family?.oracle ?? base.crossFamily?.oracle) },
    review: { ...base.review, ...(patch.review ?? {}) },
    ...(nextQuotaAgents ? { quota: { agents: nextQuotaAgents } } : {}),
    ...(nextDelegation ? { delegation: nextDelegation } : {}),
    ...(nextRubrics ? { rubrics: nextRubrics } : {}),
    ...(patch.oracle?.confirm_plans !== undefined ? { oracle: { confirm_plans: patch.oracle.confirm_plans } } : {}),
    oracleCandidates: patch.roles?.oracle ? normCandidates(patch.roles.oracle, "xhigh") : base.oracleCandidates,
    reviewerCandidates: patch.roles?.reviewer ? normCandidates(patch.roles.reviewer, "high") : base.reviewerCandidates,
    ...(Object.keys(fieldSources).length > 0 ? { fieldSources } : {}),
  };
}

export type PolicyDraftValidationResult =
  | { readonly ok: true; readonly patch: PolicySavePatch; readonly hasChanges: boolean; readonly fieldErrors: Readonly<Record<string, string>> }
  | { readonly ok: false; readonly reason: string; readonly fieldErrors: Readonly<Record<string, string>> };

export function validateConfigDraft(
  d: DraftState,
  baseline: PolicySummaryView | null,
  locale: SupportedLocale = DEFAULT_LOCALE,
): PolicyDraftValidationResult {
  const lo = { locale };
  const fieldErrors: Record<string, string> = {};
  const arbitrateAfter = parsePositiveInt(d.arbitrateAfter);
  const maxRounds = parsePositiveInt(d.maxRounds);
  const rotateRounds = parsePositiveInt(d.rotateRounds);
  const rotateTokens = parsePositiveInt(d.rotateTokens);
  const posIntErr = m.policy_err_positive_int({}, lo);
  if (arbitrateAfter == null) fieldErrors["review.arbitrate_after"] = posIntErr;
  if (maxRounds == null) fieldErrors["review.max_rounds"] = posIntErr;
  if (rotateRounds == null) fieldErrors["review.rotate_after_rounds"] = posIntErr;
  if (rotateTokens == null) fieldErrors["review.rotate_after_tokens"] = posIntErr;
  if (arbitrateAfter != null && maxRounds != null && maxRounds < arbitrateAfter) {
    fieldErrors["review.max_rounds"] = m.policy_err_max_lt_arb({}, lo);
  }
  const draftScope: "global" | "repo" = d.scope === GLOBAL_SCOPE ? "global" : "repo";
  const delValid = validateDelegationDraft(d.delegation, draftScope, locale);
  if (!delValid.ok) {
    const tz = d.delegation.timezone.trim() || DEFAULT_DELEGATION_TIMEZONE;
    const isTzErr = delValid.reason === m.delegation_err_invalid_tz({ tz }, lo);
    fieldErrors[isTzErr ? "delegation.timezone" : "delegation.quiet_window"] = delValid.reason;
  }
  if (d.reviewer.some((c) => !c.agent.trim() || !c.model.trim())) return { ok: false, reason: m.policy_err_reviewer_model({}, lo), fieldErrors };
  if (d.oracle.some((c) => !c.agent.trim() || !c.model.trim())) return { ok: false, reason: m.policy_err_oracle_model({}, lo), fieldErrors };
  if (arbitrateAfter == null || maxRounds == null || rotateRounds == null || rotateTokens == null) {
    return { ok: false, reason: posIntErr, fieldErrors };
  }
  if (maxRounds < arbitrateAfter) return { ok: false, reason: m.policy_err_max_lt_arb({}, lo), fieldErrors };
  if (!delValid.ok) return { ok: false, reason: delValid.reason, fieldErrors };

  const rolesPatch: { oracle?: readonly CandidateDraft[]; reviewer?: readonly CandidateDraft[] } = {};
  if (!baseline || !sameCandidates(d.oracle, baseline.oracleCandidates)) rolesPatch.oracle = normCandidates(d.oracle, "xhigh");
  if (!baseline || !sameCandidates(d.reviewer, baseline.reviewerCandidates)) rolesPatch.reviewer = normCandidates(d.reviewer, "high");
  const cfPatch: { reviewer?: ReviewerFamilyMode; oracle?: ReviewerFamilyMode } = {};
  if (!baseline || d.reviewerFamily !== normalizeFamilyMode(baseline.crossFamily?.reviewer)) cfPatch.reviewer = d.reviewerFamily;
  if (!baseline || d.oracleFamily !== normalizeFamilyMode(baseline.crossFamily?.oracle)) cfPatch.oracle = d.oracleFamily;
  const revPatch: Record<string, number> = {};
  for (const [k, nv, pv] of [
    ["arbitrate_after", arbitrateAfter, baseline?.review?.arbitrate_after],
    ["max_rounds", maxRounds, baseline?.review?.max_rounds],
    ["rotate_after_rounds", rotateRounds, baseline?.review?.rotate_after_rounds],
    ["rotate_after_tokens", rotateTokens, baseline?.review?.rotate_after_tokens],
  ] as const) {
    if (!baseline || nv !== pv) revPatch[k] = nv;
  }
  const quotaPatch = diffQuotaPatch(d.quota, baseline ? normalizeQuotaMap(baseline.quota?.agents) : null);
  const delegationPatch = diffDelegationPatch(d.delegation, baseline ? normalizeDelegationDraft(baseline.delegation) : null, draftScope);
  const rubricsPatch = diffRubricsPatch(d.rubrics, baseline ? normalizeRubricsDraft(baseline.rubrics) : null);
  const patch: PolicySavePatch = {
    ...(Object.keys(rolesPatch).length > 0 ? { roles: rolesPatch } : {}),
    ...(Object.keys(cfPatch).length > 0 ? { cross_family: cfPatch } : {}),
    ...(Object.keys(revPatch).length > 0 ? { review: revPatch } : {}),
    ...(quotaPatch ? { quota: quotaPatch } : {}),
    ...(delegationPatch ? { delegation: delegationPatch } : {}),
    ...(rubricsPatch ? { rubrics: rubricsPatch } : {}),
    ...(!baseline || d.confirmPlans !== (baseline.oracle?.confirm_plans === true) ? { oracle: { confirm_plans: d.confirmPlans } } : {}),
  };
  return { ok: true, patch, hasChanges: Object.keys(patch).length > 0, fieldErrors };
}
