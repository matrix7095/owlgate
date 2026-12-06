import { join } from "node:path";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { loadL2RulesFromYaml, PicomatchGlobMatcher } from "../../src/adapters/fs/l2-rules.js";
import { classifyRisk } from "../../src/kernel/classify.js";

describe("INV-03: model output can only escalate risk tier, never downgrade", () => {
  const rules = loadL2RulesFromYaml(join(process.cwd(), "policy", "l2-rules.yaml"));
  const glob = new PicomatchGlobMatcher();

  it("never downgrades deterministic L2 regardless of modelProposedTier", () => {
    fc.assert(
      fc.property(fc.constantFrom("L0" as const, "L1" as const, "L2" as const), (proposed) => {
        const res = classifyRisk(
          {
            changedPaths: ["auth/oauth.ts"],
            commands: [],
            changeTypes: [],
            modelProposedTier: proposed,
          },
          rules,
          glob,
        );
        expect(res.deterministicTier).toBe("L2");
        expect(res.tier).toBe("L2");
      }),
    );
  });

  it("allows model escalation from L0 to L1 or L2", () => {
    const escalatedL1 = classifyRisk(
      { changedPaths: ["src/readme.ts"], commands: [], changeTypes: [], modelProposedTier: "L1" },
      rules,
      glob,
    );
    expect(escalatedL1.tier).toBe("L1");

    const escalatedL2 = classifyRisk(
      { changedPaths: ["src/readme.ts"], commands: [], changeTypes: [], modelProposedTier: "L2" },
      rules,
      glob,
    );
    expect(escalatedL2.tier).toBe("L2");
    expect(escalatedL2.autoDecisionAllowed).toBe(false);
  });
});
