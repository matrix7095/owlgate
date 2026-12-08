import { join } from "node:path";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { loadL2RulesFromYaml, PicomatchGlobMatcher } from "../../src/adapters/fs/l2-rules.js";
import { assessRisk } from "../../src/kernel/risk.js";

describe("INV-03: model output can never downgrade deterministic risk tier", () => {
  const rules = loadL2RulesFromYaml(join(process.cwd(), "policy", "l2-rules.yaml"));
  const glob = new PicomatchGlobMatcher();

  it("keeps L2 regardless of modelProposedTier (L0/L1/L2)", () => {
    fc.assert(
      fc.property(
        fc.constantFrom("L0" as const, "L1" as const, "L2" as const),
        fc.constantFrom("db/migrations/002.sql", "auth/oauth.ts", "policy/l2-rules.yaml"),
        (proposed, path) => {
          const res = assessRisk(
            {
              changedPaths: [path],
              modelProposedTier: proposed,
            },
            rules,
            glob,
          );
          expect(res.tier).toBe("L2");
          expect(res.autoDecisionAllowed).toBe(false);
        },
      ),
    );
  });
});
