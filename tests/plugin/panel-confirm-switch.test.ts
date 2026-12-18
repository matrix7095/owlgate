import { describe, expect, it } from "vitest";
import type { OwlGatePolicy } from "../../src/contracts/index.js";
import { applyPatchOptimistically, buildDraftFromPolicy, validateConfigDraft } from "../../src/apps/plugin/panel/policy-draft.js";
import { mergePolicySavePatch, patchedPolicyKeys, subtractPolicySavePatch } from "../../src/apps/plugin/policy-utils.js";
import { emptyPolicySummary, policyObjectToSummaryView, type PolicySummaryView } from "../../src/apps/plugin/v1-panel-service.js";
import { mergeGlobalIntoRepoPolicy } from "../../src/apps/plugin/worker.js";

const policy = (oracle?: { confirm_plans: boolean }) =>
  ({ version: 1, roles: { oracle: [], reviewer: [] }, rules: [], ...(oracle ? { oracle } : {}) }) as unknown as OwlGatePolicy;
const view = (on: boolean | undefined, source: "repo" | "global" = "global") => policyObjectToSummaryView(policy(on === undefined ? undefined : { confirm_plans: on }), source, "/p.yaml");

describe("confirm-plans switch in the settings panel", () => {
  it("reads the saved value and keeps false for absent values and empty summaries", () => {
    expect(view(true).oracle).toEqual({ confirm_plans: true });
    expect(view(undefined).oracle).toEqual({ confirm_plans: false });
    expect(emptyPolicySummary("default", "").oracle).toEqual({ confirm_plans: false });
    expect(buildDraftFromPolicy(view(true), "@global", "local").confirmPlans).toBe(true);
  });

  it("saves only a changed switch and applies explicit true and false optimistically", () => {
    const base = view(true);
    const draft = buildDraftFromPolicy(base, "@global", "local");
    const unchanged = validateConfigDraft(draft, base);
    expect(unchanged.ok && unchanged.patch.oracle).toBeFalsy();
    const off = validateConfigDraft({ ...draft, confirmPlans: false }, base);
    expect(off.ok && off.patch).toEqual({ oracle: { confirm_plans: false } });
    const applied = applyPatchOptimistically(base, { oracle: { confirm_plans: false } }, "repo");
    expect(applied.oracle).toEqual({ confirm_plans: false });
    expect(applied.fieldSources?.["oracle.confirm_plans"]).toBe("repo");
    expect(buildDraftFromPolicy(applied, "/repo", "local").confirmPlans).toBe(false);
    expect(applyPatchOptimistically(view(false), { oracle: { confirm_plans: true } }, "global").oracle).toEqual({ confirm_plans: true });
  });

  it("tracks the key through retry patches and keeps a repo false over a global true", () => {
    expect(patchedPolicyKeys({ oracle: { confirm_plans: true } })).toEqual(["oracle.confirm_plans"]);
    expect(subtractPolicySavePatch({ oracle: { confirm_plans: true }, review: { max_rounds: 8 } }, { review: { max_rounds: 9 } })).toEqual({ oracle: { confirm_plans: true } });
    expect(subtractPolicySavePatch({ oracle: { confirm_plans: true } }, { oracle: { confirm_plans: false } })).toEqual({});
    expect(mergePolicySavePatch({ oracle: { confirm_plans: true } }, { review: { max_rounds: 7 } })).toEqual({ oracle: { confirm_plans: true }, review: { max_rounds: 7 } });

    const repo: PolicySummaryView = { ...view(false, "repo"), hashes: { global: "g1", repo: "r1" }, fieldSources: { "oracle.confirm_plans": "repo" } };
    const global: PolicySummaryView = { ...view(true), hashes: { global: "g2", repo: null }, fieldSources: { "oracle.confirm_plans": "global" } };
    expect(mergeGlobalIntoRepoPolicy(repo, global)?.oracle).toEqual({ confirm_plans: false });
    expect(mergeGlobalIntoRepoPolicy({ ...repo, fieldSources: { "oracle.confirm_plans": "global" } }, global)?.oracle).toEqual({ confirm_plans: true });
  });
});
