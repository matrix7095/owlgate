import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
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
          previous: { ...loaded.policy, cross_family: { reviewer: "require_cross", oracle: "prefer_cross" } },
          next: { ...loaded.policy, cross_family: { reviewer: "any", oracle: "prefer_cross" } },
        },
        modelProposedTier: "L0",
      },
      rules,
      glob,
    );
    expect(res2.tier).toBe("L2");
    expect(res2.autoDecisionAllowed).toBe(false);

    const { cross_family: _omit, ...legacyBase } = loaded.policy;
    const resLegacy = assessRisk(
      {
        changedPaths: [".owlgate/policy.yaml"],
        policyDiff: {
          previous: { ...legacyBase, review: { ...loaded.policy.review, reviewer_family: "require_cross" } },
          next: { ...legacyBase, review: { ...loaded.policy.review, reviewer_family: "any" } },
        },
        modelProposedTier: "L0",
      },
      rules,
      glob,
    );
    expect(resLegacy.tier).toBe("L2");

    const resOracle = assessRisk(
      {
        changedPaths: [".owlgate/policy.yaml"],
        policyDiff: {
          previous: { ...loaded.policy, cross_family: { reviewer: "prefer_cross", oracle: "require_cross" } },
          next: { ...loaded.policy, cross_family: { reviewer: "prefer_cross", oracle: "any" } },
        },
        modelProposedTier: "L0",
      },
      rules,
      glob,
    );
    expect(resOracle.tier).toBe("L2");

    const resSkipBroaden = assessRisk(
      {
        changedPaths: [".owlgate/policy.yaml"],
        policyDiff: {
          previous: { ...loaded.policy, rules: [{ when: { risk: "L2" }, then: { action: "human" } }, { when: { paths: ["docs/api/**"], only: true }, then: { action: "skip" } }, { default: null, then: { action: "review" } }] },
          next: { ...loaded.policy, rules: [{ when: { risk: "L2" }, then: { action: "human" } }, { when: { paths: ["docs/**"], only: true }, then: { action: "skip" } }, { default: null, then: { action: "review" } }] },
        },
        modelProposedTier: "L0",
      },
      rules,
      glob,
    );
    expect(resSkipBroaden.tier).toBe("L2");

    // Removing a preceding review rule exposes previously-reviewed files to a later skip rule -> L2
    const resRemoveGuard = assessRisk(
      {
        changedPaths: [".owlgate/policy.yaml"],
        policyDiff: {
          previous: { ...loaded.policy, rules: [{ when: { risk: "L2" }, then: { action: "human" } }, { when: { paths: ["docs/security.md"] }, then: { action: "review" } }, { when: { paths: ["docs/**"], only: true }, then: { action: "skip" } }, { default: null, then: { action: "review" } }] },
          next: { ...loaded.policy, rules: [{ when: { risk: "L2" }, then: { action: "human" } }, { when: { paths: ["docs/**"], only: true }, then: { action: "skip" } }, { default: null, then: { action: "review" } }] },
        },
        modelProposedTier: "L0",
      },
      rules,
      glob,
    );
    expect(resRemoveGuard.tier).toBe("L2");

    // Tightening lines_changed threshold (<100 -> <50) is NOT a relaxation -> L0
    const resTightenLines = assessRisk(
      {
        changedPaths: [".owlgate/policy.yaml"],
        policyDiff: {
          previous: { ...loaded.policy, rules: [{ when: { risk: "L2" }, then: { action: "human" } }, { when: { lines_changed: "<100" }, then: { action: "skip" } }, { default: null, then: { action: "review" } }] },
          next: { ...loaded.policy, rules: [{ when: { risk: "L2" }, then: { action: "human" } }, { when: { lines_changed: "<50" }, then: { action: "skip" } }, { default: null, then: { action: "review" } }] },
        },
        modelProposedTier: "L0",
      },
      rules,
      glob,
    );
    expect(resTightenLines.tier).toBe("L0");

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

  it("rejects global overlay removing L2 guard and flags global enforce/cross_family/skip relaxations", () => {
    const dir = mkdtempSync(join(tmpdir(), "owlgate-inv18-global-"));
    const globalPath = join(dir, "global-policy.yaml");
    try {
      writeFileSync(
        globalPath,
        "rules:\n  - default:\n    then: { action: review }\n",
        "utf8",
      );
      const noL2 = loadPolicy(dir, { globalPolicyPath: globalPath });
      expect(noL2.ok).toBe(false);
      if (!noL2.ok) expect(noL2.source).toBe("global");

      writeFileSync(
        globalPath,
        [
          "enforce: false",
          "cross_family: { oracle: any }",
          "rules:",
          "  - when: { paths: ['**'] }",
          "    then: { action: skip }",
          "  - when: { risk: L2 }",
          "    then: { action: human }",
        ].join("\n"),
        "utf8",
      );
      const relaxed = loadPolicy(dir, { globalPolicyPath: globalPath });
      expect(relaxed.ok).toBe(true);
      if (relaxed.ok) {
        expect(relaxed.globalRelaxations.length).toBeGreaterThanOrEqual(3);
        expect(relaxed.warnings[0]).toContain(globalPath);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
