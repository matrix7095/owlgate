import { join } from "node:path";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { loadL2RulesFromYaml, PicomatchGlobMatcher } from "../../src/adapters/fs/l2-rules.js";
import { loadPolicy } from "../../src/adapters/fs/policy.js";
import { decide } from "../../src/kernel/policy.js";
import { assessRisk } from "../../src/kernel/risk.js";

describe("INV-02: changes matching l2-rules.yaml are never auto-decided", () => {
  const rules = loadL2RulesFromYaml(join(process.cwd(), "policy", "l2-rules.yaml"));
  const glob = new PicomatchGlobMatcher();
  const loadedPolicy = loadPolicy(process.cwd());
  if (!loadedPolicy.ok) throw new Error(loadedPolicy.error);

  it("classifies L2 hits deterministically and policy outputs action=human", () => {
    fc.assert(
      fc.property(
        fc.constantFrom("db/migrations/001.ts", "auth/login.ts", "billing/charge.ts", "schema.sql"),
        fc.constantFrom("L0" as const, "L1" as const, "L2" as const),
        (l2Path, modelTier) => {
          const risk = assessRisk(
            {
              changedPaths: [l2Path],
              commands: [],
              changeTypes: [],
              modelProposedTier: modelTier,
            },
            rules,
            glob,
          );
          expect(risk.tier).toBe("L2");
          expect(risk.autoDecisionAllowed).toBe(false);

          const decision = decide(
            loadedPolicy.policy,
            {
              event: "push",
              changedFiles: [{ path: l2Path, added: 5, deleted: 2 }],
              risk: risk.tier,
              authorAgent: "claude",
              authorFamily: "claude",
              available: [{ agent: "codex", model: "gpt-6.2-astra", family: "openai" }],
              reviewState: null,
            },
            glob,
          );
          expect(decision.action).toBe("human");
        },
      ),
    );
  });

  it("short-circuits L2 to action=human even if an earlier skip-all rule shadows it", () => {
    const shadowedPolicy: typeof loadedPolicy.policy = {
      ...loadedPolicy.policy,
      rules: [
        { when: { paths: ["**"] }, then: { action: "skip" } },
        { when: { risk: "L2" }, then: { action: "human" } },
        { default: null, then: { action: "review" } },
      ],
    };
    const res = decide(
      shadowedPolicy,
      {
        event: "push",
        changedFiles: [{ path: "auth/login.ts", added: 3, deleted: 1 }],
        risk: "L2",
        authorAgent: "claude",
        authorFamily: "claude",
        available: [{ agent: "codex", model: "gpt-6.2-astra", family: "openai" }],
        reviewState: null,
      },
      glob,
    );
    expect(res.action).toBe("human");
  });
});
