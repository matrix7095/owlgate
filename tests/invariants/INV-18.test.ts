import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadL2RulesFromYaml, PicomatchGlobMatcher } from "../../src/adapters/fs/l2-rules.js";
import { loadPolicy } from "../../src/adapters/fs/policy.js";
import { assessRisk } from "../../src/kernel/risk.js";

describe("INV-18: gate-relaxation configuration changes are never auto-decided", () => {
  const rules = loadL2RulesFromYaml(join(process.cwd(), "policy", "l2-rules.yaml"));
  const glob = new PicomatchGlobMatcher();
  const loaded = loadPolicy(process.cwd());
  if (!loaded.ok) throw new Error(loaded.error);

  it("classifies enforce weakening, reviewer_family relaxation, policy/l2-rules.yaml edits, and gate_relaxation as L2", () => {
    const res1 = assessRisk(
      {
        changedPaths: [".owlgate/policy.yaml"],
        policyDiff: {
          previous: { ...loaded.policy, enforce: true },
          next: { ...loaded.policy, enforce: false },
        },
        modelProposedTier: "L0",
      },
      rules,
      glob,
    );
    expect(res1.tier).toBe("L2");
    expect(res1.autoDecisionAllowed).toBe(false);

    const res2 = assessRisk(
      {
        changedPaths: [".owlgate/policy.yaml"],
        policyDiff: {
          previous: {
            ...loaded.policy,
            review: { ...loaded.policy.review, reviewer_family: "require_cross" },
          },
          next: {
            ...loaded.policy,
            review: { ...loaded.policy.review, reviewer_family: "any" },
          },
        },
        modelProposedTier: "L0",
      },
      rules,
      glob,
    );
    expect(res2.tier).toBe("L2");
    expect(res2.autoDecisionAllowed).toBe(false);

    const res3 = assessRisk(
      { changedPaths: ["policy/l2-rules.yaml"], modelProposedTier: "L0" },
      rules,
      glob,
    );
    expect(res3.tier).toBe("L2");
    expect(res3.autoDecisionAllowed).toBe(false);

    const res4 = assessRisk(
      { changedPaths: [], changeTypes: ["gate_relaxation"], modelProposedTier: "L0" },
      rules,
      glob,
    );
    expect(res4.tier).toBe("L2");
    expect(res4.autoDecisionAllowed).toBe(false);
  });
});
