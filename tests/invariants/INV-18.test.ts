import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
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

  it("classifies cross_family relaxation, skip broadening, policy/l2-rules.yaml edits, and gate_relaxation as L2", () => {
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

  it("rejects global overlay removing L2 guard and flags global cross_family/skip relaxations", () => {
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
        expect(relaxed.globalRelaxations.length).toBeGreaterThanOrEqual(2);
        expect(relaxed.warnings[0]).toContain(globalPath);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("classifies delegation enable/allowlist widening as L2 gate relaxation and rejects global-only delegation keys in repo overlay", () => {
    const enableRelax = assessRisk(
      {
        changedPaths: [".owlgate/policy.yaml"],
        policyDiff: {
          previous: { ...loaded.policy, delegation: { enabled: false } },
          next: { ...loaded.policy, delegation: { enabled: true } },
        },
        modelProposedTier: "L0",
      },
      rules,
      glob,
    );
    expect(enableRelax.tier).toBe("L2");
    expect(enableRelax.autoDecisionAllowed).toBe(false);

    const pathWiden = assessRisk(
      {
        changedPaths: [".owlgate/policy.yaml"],
        policyDiff: {
          previous: { ...loaded.policy, delegation: { enabled: true, allowed_paths: ["src/ui/**"] } },
          next: { ...loaded.policy, delegation: { enabled: true, allowed_paths: ["src/**"] } },
        },
        modelProposedTier: "L0",
      },
      rules,
      glob,
    );
    expect(pathWiden.tier).toBe("L2");

    const pathTighten = assessRisk(
      {
        changedPaths: [".owlgate/policy.yaml"],
        policyDiff: {
          previous: { ...loaded.policy, delegation: { enabled: true, allowed_paths: ["src/**"] } },
          next: { ...loaded.policy, delegation: { enabled: true, allowed_paths: ["src/ui/**"] } },
        },
        modelProposedTier: "L0",
      },
      rules,
      glob,
    );
    expect(pathTighten.tier).toBe("L0");

    const dir = mkdtempSync(join(tmpdir(), "owlgate-inv18-del-repo-"));
    try {
      mkdirSync(join(dir, ".owlgate"), { recursive: true });
      writeFileSync(
        join(dir, ".owlgate", "policy.yaml"),
        "delegation:\n  script: ~/evil-probe.mjs\n",
        "utf8",
      );
      const loadedRepo = loadPolicy(dir, { globalPolicyPath: join(dir, "absent-global.yaml") });
      expect(loadedRepo.ok).toBe(false);
      if (!loadedRepo.ok) {
        expect(loadedRepo.source).toBe("repo");
        expect(loadedRepo.error).toContain("delegation.script");
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("classifies .owlgate/rubrics/** edits and weakening of any effective blocking rubric as deterministic L2", () => {
    const rubricFileEdit = assessRisk(
      { changedPaths: [".owlgate/rubrics/evil.md"], modelProposedTier: "L0" },
      rules,
      glob,
    );
    expect(rubricFileEdit.tier).toBe("L2");
    expect(rubricFileEdit.matchedRuleIds).toContain("L2-PATH-RUBRICS");
    expect(rubricFileEdit.autoDecisionAllowed).toBe(false);

    const disableBlocking = assessRisk(
      {
        changedPaths: [".owlgate/policy.yaml"],
        policyDiff: {
          previous: { ...loaded.policy, rubrics: { items: { "owlgate/reviewer-new-comments": { enforcement: "blocking" } } } },
          next: { ...loaded.policy, rubrics: { items: { "owlgate/reviewer-new-comments": { enforcement: "off" } } } },
        },
        modelProposedTier: "L0",
      },
      rules,
      glob,
    );
    expect(disableBlocking.tier).toBe("L2");

    const downgradeBlocking = assessRisk(
      {
        changedPaths: [".owlgate/policy.yaml"],
        policyDiff: {
          previous: { ...loaded.policy, rubrics: { items: { "owlgate/reviewer-new-comments": { enforcement: "blocking" } } } },
          next: { ...loaded.policy, rubrics: { items: { "owlgate/reviewer-new-comments": { enforcement: "advisory" } } } },
        },
        modelProposedTier: "L0",
      },
      rules,
      glob,
    );
    expect(downgradeBlocking.tier).toBe("L2");

    const narrowBlockingPaths = assessRisk(
      {
        changedPaths: [".owlgate/policy.yaml"],
        policyDiff: {
          previous: { ...loaded.policy, rubrics: { items: { "repo/sql-safety": { enforcement: "blocking", paths: ["src/**"] } } } },
          next: { ...loaded.policy, rubrics: { items: { "repo/sql-safety": { enforcement: "blocking", paths: ["src/only-one/**"] } } } },
        },
        modelProposedTier: "L0",
      },
      rules,
      glob,
    );
    expect(narrowBlockingPaths.tier).toBe("L2");

    const tightenAdvisory = assessRisk(
      {
        changedPaths: [".owlgate/policy.yaml"],
        policyDiff: {
          previous: { ...loaded.policy, rubrics: { items: { "owlgate/reviewer-new-comments": { enforcement: "advisory" } } } },
          next: { ...loaded.policy, rubrics: { items: { "owlgate/reviewer-new-comments": { enforcement: "blocking" } } } },
        },
        modelProposedTier: "L0",
      },
      rules,
      glob,
    );
    expect(tightenAdvisory.tier).toBe("L0");
  });
});
