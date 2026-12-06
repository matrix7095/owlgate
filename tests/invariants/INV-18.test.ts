import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadL2RulesFromYaml, PicomatchGlobMatcher } from "../../src/adapters/fs/l2-rules.js";
import { classifyRisk } from "../../src/kernel/classify.js";
import { makeConfig } from "./_helpers.js";

describe("INV-18: gate-relaxation configuration changes are never auto-decided", () => {
  const rules = loadL2RulesFromYaml(join(process.cwd(), "policy", "l2-rules.yaml"));
  const glob = new PicomatchGlobMatcher();

  it("classifies preset weakening, raised thresholds, or removed preflight commands as L2", () => {
    const prev = makeConfig({ preset: "strict-guard" });
    const weakened = makeConfig({ preset: "lightweight-gate" });
    const res1 = classifyRisk(
      {
        changedPaths: [],
        commands: [],
        changeTypes: [],
        configDiff: { previous: prev, next: weakened },
        modelProposedTier: "L0",
      },
      rules,
      glob,
    );
    expect(res1.tier).toBe("L2");
    expect(res1.autoDecisionAllowed).toBe(false);

    const raisedLimit = makeConfig({
      limits: { ...prev.limits, maxQaRounds: 5 },
    });
    const res2 = classifyRisk(
      {
        changedPaths: [],
        commands: [],
        changeTypes: [],
        configDiff: { previous: prev, next: raisedLimit },
      },
      rules,
      glob,
    );
    expect(res2.tier).toBe("L2");
    expect(res2.autoDecisionAllowed).toBe(false);

    const droppedPreflight = makeConfig({ preflight: { commands: [] } });
    const res3 = classifyRisk(
      {
        changedPaths: [],
        commands: [],
        changeTypes: [],
        configDiff: { previous: prev, next: droppedPreflight },
      },
      rules,
      glob,
    );
    expect(res3.tier).toBe("L2");
    expect(res3.autoDecisionAllowed).toBe(false);
  });
});
