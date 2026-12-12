import type { PolicyCandidateView, PolicySummaryView } from "../v1-panel-service.js";
import { normalizeDelegationDraft, rebaseDelegationDraft, type DelegationDraftState } from "./delegation.js";
import { normalizeQuotaMap, rebaseQuotaMap, type QuotaDraftMap } from "./quota.js";
import { normalizeRubricsDraft, rebaseRubricsDraft, type RubricsDraftState } from "./rubrics.js";

export type Effort = "low" | "medium" | "high" | "xhigh";
export type ReviewerFamilyMode = "prefer_cross" | "require_cross" | "any";
export interface CandidateDraft { readonly agent: string; readonly model: string; readonly effort: Effort; readonly enabled?: boolean; }
export interface ScopedPolicyEntry { readonly hostId: string; readonly scopeKey: string; readonly policy: PolicySummaryView; }
export interface DraftState {
  readonly dirty: boolean; readonly scope: string; readonly baseline: ScopedPolicyEntry | null;
  readonly reviewerFamily: ReviewerFamilyMode; readonly oracleFamily: ReviewerFamilyMode;
  readonly arbitrateAfter: string; readonly maxRounds: string; readonly rotateRounds: string; readonly rotateTokens: string;
  readonly quota: QuotaDraftMap;
  readonly delegation: DelegationDraftState;
  readonly rubrics: RubricsDraftState;
  readonly oracle: readonly CandidateDraft[]; readonly reviewer: readonly CandidateDraft[];
}

const normalizeEffort = (raw: string | undefined, fallback: Effort): Effort =>
  raw === "low" || raw === "medium" || raw === "high" || raw === "xhigh" ? raw : fallback;
export const normalizeFamilyMode = (raw: string | undefined): ReviewerFamilyMode =>
  raw === "require_cross" || raw === "any" ? raw : "prefer_cross";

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
    oracle: pick("oracle"), reviewer: pick("reviewer"),
  };
}
