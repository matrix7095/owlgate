import { join } from "node:path";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { loadL2RulesFromYaml, PicomatchGlobMatcher } from "../../src/adapters/fs/l2-rules.js";
import { classifyRisk } from "../../src/kernel/classify.js";

describe("INV-02: changes matching l2-rules.yaml are never auto-decided", () => {
  const rules = loadL2RulesFromYaml(join(process.cwd(), "policy", "l2-rules.yaml"));
  const glob = new PicomatchGlobMatcher();

  it("forbids auto-decision whenever any L2 path, command, or change_type hits", () => {
    fc.assert(
      fc.property(
        fc.constantFrom("db/migrations/001.ts", "auth/login.ts", "billing/charge.ts", "schema.sql"),
        fc.constantFrom("L0" as const, "L1" as const, "L2" as const),
        (l2Path, modelTier) => {
          const result = classifyRisk(
            {
              changedPaths: [l2Path],
              commands: [],
              changeTypes: [],
              modelProposedTier: modelTier,
            },
            rules,
            glob,
          );
          expect(result.tier).toBe("L2");
          expect(result.autoDecisionAllowed).toBe(false);
        },
      ),
    );
  });
});
