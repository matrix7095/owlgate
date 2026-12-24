import { DEFAULT_LOCALE, m, type SupportedLocale } from "../../i18n/index.js";
import type { PolicySavePatch, PolicySummaryView } from "../../views/policy.js";
import { diffDelegationPatch, normalizeDelegationDraft, validateDelegationDraft } from "./delegation-draft.js";
import { type DraftState, layerOf, normalizeFamilyMode, normCandidates, type RoleKey, sameCandidates } from "./draft.js";
import { diffQuotaPatch, normalizeQuotaMap } from "./quota.js";
import { diffRubricsPatch, normalizeRubricsDraft } from "./rubrics.js";

type FieldErrors = Readonly<Record<string, string>>;
export type PolicyDraftValidationResult =
  | { readonly ok: true; readonly patch: PolicySavePatch; readonly hasChanges: boolean; readonly fieldErrors: FieldErrors }
  | { readonly ok: false; readonly reason: string; readonly fieldErrors: FieldErrors };

export function parsePositiveInt(raw: string): number | null {
  const text = raw.trim(), value = /^\d+$/.test(text) ? Number(text) : 0;
  return Number.isSafeInteger(value) && value >= 1 ? value : null;
}
const LIMITS = [["arbitrate_after", "arbitrateAfter"], ["max_rounds", "maxRounds"], ["rotate_after_rounds", "rotateRounds"], ["rotate_after_tokens", "rotateTokens"]] as const;
type Limits = Readonly<Record<(typeof LIMITS)[number][0], number>>;

/** An object with the parts that have a value, or nothing when no part has one. */
function compact<T extends object>(parts: { readonly [K in keyof T]: T[K] | undefined }): T | undefined {
  const known = Object.entries(parts).filter(([, value]) => value !== undefined);
  return known.length > 0 ? (Object.fromEntries(known) as T) : undefined;
}
/** Only what differs from the saved policy. Without a policy, everything is new. */
function diffPolicy(draft: DraftState, limits: Limits, base: PolicySummaryView | null): PolicySavePatch {
  const roleOf = (role: RoleKey) => (base && sameCandidates(draft[role], base[`${role}Candidates`]) ? undefined : normCandidates(draft[role], role)), familyOf = (role: RoleKey) => (base && draft[`${role}Family`] === normalizeFamilyMode(base.crossFamily?.[role]) ? undefined : draft[`${role}Family`]);
  return compact<PolicySavePatch>({
    roles: compact<NonNullable<PolicySavePatch["roles"]>>({ oracle: roleOf("oracle"), reviewer: roleOf("reviewer") }),
    cross_family: compact<NonNullable<PolicySavePatch["cross_family"]>>({ reviewer: familyOf("reviewer"), oracle: familyOf("oracle") }),
    review: compact<NonNullable<PolicySavePatch["review"]>>(Object.fromEntries(LIMITS.map(([key]) => [key, base?.review?.[key] === limits[key] ? undefined : limits[key]]))),
    quota: diffQuotaPatch(draft.quota, base ? normalizeQuotaMap(base.quota?.agents) : null),
    delegation: diffDelegationPatch(draft.delegation, base ? normalizeDelegationDraft(base.delegation) : null, layerOf(draft.scope)),
    rubrics: diffRubricsPatch(draft.rubrics, base ? normalizeRubricsDraft(base.rubrics) : null),
    oracle: base && draft.confirmPlans === (base.oracle?.confirm_plans === true) ? undefined : { confirm_plans: draft.confirmPlans },
  }) ?? {};
}

/** Checks the draft and tells what to save. The reason is for the save bar, the field errors for the fields. */
export function validateConfigDraft(draft: DraftState, base: PolicySummaryView | null, locale: SupportedLocale = DEFAULT_LOCALE): PolicyDraftValidationResult {
  const lo = { locale }, fieldErrors: Record<string, string> = {}, limits: Partial<Record<keyof Limits, number>> = {}, fail = (reason: string) => ({ ok: false, reason, fieldErrors }) as const;
  for (const [key, field] of LIMITS) {
    const value = parsePositiveInt(draft[field]);
    if (value === null) fieldErrors[`review.${key}`] = m.policy_err_positive_int({}, lo);
    else limits[key] = value;
  }
  const areNumbers = Object.keys(fieldErrors).length === 0, { max_rounds: max, arbitrate_after: arbitrate } = limits, isMaxLow = max !== undefined && arbitrate !== undefined && max < arbitrate, delegation = validateDelegationDraft(draft.delegation, layerOf(draft.scope), locale);
  if (isMaxLow) fieldErrors["review.max_rounds"] = m.policy_err_max_lt_arb({}, lo);
  if (!delegation.ok) fieldErrors[`delegation.${delegation.field}`] = delegation.reason;
  const lacksModel = (role: RoleKey) => draft[role].some(({ agent, model }) => !agent.trim() || !model.trim());
  if (lacksModel("reviewer")) return fail(m.policy_err_reviewer_model({}, lo));
  if (lacksModel("oracle")) return fail(m.policy_err_oracle_model({}, lo));
  if (!areNumbers) return fail(m.policy_err_positive_int({}, lo));
  if (isMaxLow) return fail(m.policy_err_max_lt_arb({}, lo));
  if (!delegation.ok) return fail(delegation.reason);
  const patch = diffPolicy(draft, limits as Limits, base);
  return { ok: true, patch, hasChanges: Object.keys(patch).length > 0, fieldErrors };
}
