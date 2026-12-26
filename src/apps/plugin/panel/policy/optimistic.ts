import { patchedPolicyKeys } from "../../policy/patch.js";
import type { PolicyRubricFieldSources, PolicyRubricItemView, PolicySavePatch, PolicySummaryView } from "../../views/policy.js";
import type { PolicyLayer } from "./delegation-draft.js";
import { normalizeFamilyMode, normCandidates } from "./draft.js";

const DELEGATION_DEFAULTS = { enabled: true, quiet_window: null, script: null, default_lease_ttl: "8h", max_decisions_per_lease: 5, allowed_paths: null } as const;

/** The given values win. Null is a value, because it takes a setting away. */
const overlay = <T extends object>(...parts: readonly (Partial<T> | undefined)[]) => Object.assign({}, ...parts.map((part) => Object.fromEntries(Object.entries(part ?? {}).filter(([, value]) => value !== undefined)))) as T;
function patchRubrics({ rubrics: base }: PolicySummaryView, { rubrics: patch }: PolicySavePatch): PolicySummaryView["rubrics"] {
  if (!patch) return base;
  const items: Record<string, PolicyRubricItemView> = { ...base?.items };
  for (const [id, entry] of Object.entries(patch.items ?? {})) {
    if (entry) items[id] = { ...items[id], ...entry };
    else delete items[id];
  }
  return { max_tokens_per_stage: patch.max_tokens_per_stage ?? base?.max_tokens_per_stage ?? 800, items };
}
function patchDelegation({ delegation: base }: PolicySummaryView, { delegation: patch }: PolicySavePatch): PolicySummaryView["delegation"] {
  if (!patch) return base;
  const { enabled, quiet_window, script, default_lease_ttl, max_decisions_per_lease, allowed_paths } = overlay<NonNullable<PolicySummaryView["delegation"]>>(DELEGATION_DEFAULTS, base, patch);
  return { enabled, quiet_window, script, default_lease_ttl, max_decisions_per_lease, allowed_paths };
}

function patchRubricFieldSources(base: PolicySummaryView, patch: PolicySavePatch, layer: PolicyLayer): PolicySummaryView["rubricFieldSources"] {
  if (!base.rubricFieldSources || !patch.rubrics?.items) return base.rubricFieldSources;
  const next: Record<string, PolicyRubricFieldSources> = { ...base.rubricFieldSources };
  for (const [id, entry] of Object.entries(patch.rubrics.items)) {
    if (!entry) { delete next[id]; continue; }
    next[id] = {
      ...next[id],
      ...(entry.enforcement !== undefined ? { enforcement: layer } : {}),
      ...(entry.paths !== undefined ? { paths: layer } : {}),
    };
  }
  return next;
}

/** The policy as it will be when the host has saved the patch. The panel shows it before the host answers. */
export function applyPatchOptimistically(base: PolicySummaryView, patch: PolicySavePatch, layer: PolicyLayer): PolicySummaryView {
  const { cross_family: family, roles } = patch, quota = patch.quota?.agents ? { ...base.quota?.agents, ...patch.quota.agents } : base.quota?.agents, delegation = patchDelegation(base, patch), rubrics = patchRubrics(base, patch), confirms = patch.oracle?.confirm_plans;
  const fieldSources = { ...base.fieldSources, ...(layer === "repo" || base.fieldSources ? Object.fromEntries(patchedPolicyKeys(patch).map((key) => [key, layer])) : {}) };
  const rubricFieldSources = patchRubricFieldSources(base, patch, layer);
  return {
    ...base, source: layer === "repo" ? "repo" : base.source === "default" ? "global" : base.source,
    crossFamily: { reviewer: normalizeFamilyMode(family?.reviewer ?? base.crossFamily?.reviewer), oracle: normalizeFamilyMode(family?.oracle ?? base.crossFamily?.oracle) },
    review: { ...base.review, ...patch.review }, ...(quota ? { quota: { agents: quota } } : {}), ...(delegation ? { delegation } : {}), ...(rubrics ? { rubrics } : {}), ...(confirms !== undefined ? { oracle: { confirm_plans: confirms } } : {}),
    oracleCandidates: roles?.oracle ? normCandidates(roles.oracle, "oracle") : base.oracleCandidates, reviewerCandidates: roles?.reviewer ? normCandidates(roles.reviewer, "reviewer") : base.reviewerCandidates,
    ...(Object.keys(fieldSources).length > 0 ? { fieldSources } : {}), ...(rubricFieldSources ? { rubricFieldSources } : {}),
  };
}
