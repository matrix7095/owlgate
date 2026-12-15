import { join } from "node:path";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { loadL2RulesFromYaml, PicomatchGlobMatcher } from "../../src/adapters/fs/l2-rules.js";
import { loadPolicy } from "../../src/adapters/fs/policy.js";
import { evaluateDelegationPep } from "../../src/kernel/delegation.js";
import { decide } from "../../src/kernel/policy.js";
import { assessRisk } from "../../src/kernel/risk.js";

describe("INV-02: changes matching l2-rules.yaml are never auto-decided (ADR-0016)", () => {
  const rules = loadL2RulesFromYaml(join(process.cwd(), "policy", "l2-rules.yaml"));
  const glob = new PicomatchGlobMatcher();
  const loadedPolicy = loadPolicy(process.cwd());
  if (!loadedPolicy.ok) throw new Error(loadedPolicy.error);

  it("classifies all L2 hits deterministically as L2 with autoDecisionAllowed=false and fails closed without riskAssessment", () => {
    fc.assert(
      fc.property(
        fc.constantFrom("db/migrations/001.ts", "auth/login.ts", "billing/charge.ts", "schema.sql", "policy/l2-rules.yaml", ".owlgate/rubrics/custom.md", "config/.env.production"),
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

          const failClosedDecision = decide(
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
          expect(failClosedDecision.action).toBe("human");
        },
      ),
    );
  });

  it("hard-blocks gate-integrity and real secrets in review, while warning-only business paths run AI review and never skip", () => {
    const shadowedSkipPolicy: typeof loadedPolicy.policy = {
      ...loadedPolicy.policy,
      rules: [
        { when: { paths: ["**"] }, then: { action: "skip" } },
        { when: { risk: "L2" }, then: { action: "human" } },
        { default: null, then: { action: "review" } },
      ],
    };

    for (const hardPath of ["policy/l2-rules.yaml", ".owlgate/rubrics/r.md", "config/.env.production", "certs/server.pem"]) {
      const risk = assessRisk({ changedPaths: [hardPath] }, rules, glob);
      expect(risk.tier).toBe("L2");
      expect(risk.reviewBlocking).toBe(true);
      const dec = decide(
        shadowedSkipPolicy,
        {
          event: "push",
          changedFiles: [{ path: hardPath, added: 3, deleted: 1 }],
          risk: risk.tier,
          riskAssessment: risk,
          authorAgent: "claude",
          authorFamily: "claude",
          available: [{ agent: "codex", model: "gpt-6.2-astra", family: "openai" }],
          reviewState: null,
        },
        glob,
      );
      expect(dec.action).toBe("human");
    }

    for (const warnPath of ["db/migrations/001.sql", "queries/orders.sql", "auth/login.ts", "billing/charge.ts"]) {
      const risk = assessRisk({ changedPaths: [warnPath] }, rules, glob);
      expect(risk.tier).toBe("L2");
      expect(risk.autoDecisionAllowed).toBe(false);
      expect(risk.reviewBlocking).toBe(false);
      expect(risk.warningMatches.length).toBeGreaterThan(0);
      const dec = decide(
        shadowedSkipPolicy,
        {
          event: "push",
          changedFiles: [{ path: warnPath, added: 3, deleted: 1 }],
          risk: risk.tier,
          riskAssessment: risk,
          authorAgent: "claude",
          authorFamily: "claude",
          available: [{ agent: "codex", model: "gpt-6.2-astra", family: "openai" }],
          reviewState: null,
        },
        glob,
      );
      expect(dec.action).toBe("review");
      if (dec.action === "review") {
        expect(dec.riskWarnings?.map((w) => w.id)).toEqual(risk.warningMatches.map((w) => w.id));
      }
    }
  });

  it("short-circuits L2 to action=human even if an earlier skip-all rule shadows it", () => {
    const shadowedPolicy: typeof loadedPolicy.policy = {
      ...loadedPolicy.policy,
      rules: [{ when: { paths: ["**"] }, then: { action: "skip" } }, { when: { risk: "L2" }, then: { action: "human" } }, { default: null, then: { action: "review" } }],
    };
    const res = decide(shadowedPolicy, { event: "push", changedFiles: [{ path: "auth/login.ts", added: 3, deleted: 1 }], risk: "L2", authorAgent: "claude", authorFamily: "claude", available: [{ agent: "codex", model: "gpt-6.2-astra", family: "openai" }], reviewState: null }, glob);
    expect(res.action).toBe("human");
  });

  it("blocks delegation PEP deterministically for ALL L2 categories (including review_mode=warn business paths)", () => {
    const nowMs = Date.parse("2026-12-09T02:00:00.000Z");
    const liveLease = {
      leaseId: "lease-inv02",
      scopeType: "global" as const,
      repo: null,
      maxDecisions: 5,
      usedDecisions: 0,
      grantedAt: new Date(nowMs - 10_000).toISOString(),
      expiresAt: new Date(nowMs + 3_600_000).toISOString(),
    };

    for (const p of ["db/migrations/001.sql", "queries/orders.sql", "auth/session.ts", "billing/payout.ts", "config/.env.production", "policy/l2-rules.yaml"]) {
      const byPath = evaluateDelegationPep(
        { policy: loadedPolicy.policy, activeLease: liveLease, affectedPaths: [p], nowMs },
        rules,
        glob,
      );
      expect(byPath.allowed, `Expected PEP block for ${p}`).toBe(false);
      expect(byPath.blockedBy).toBe("l2_risk");
    }

    const byCmd = evaluateDelegationPep(
      { policy: loadedPolicy.policy, activeLease: liveLease, affectedPaths: [], commands: ["git push --force origin main"], nowMs },
      rules,
      glob,
    );
    expect(byCmd.allowed).toBe(false);
    expect(byCmd.blockedBy).toBe("l2_risk");

    const byType = evaluateDelegationPep(
      { policy: loadedPolicy.policy, activeLease: liveLease, affectedPaths: [], changeTypes: ["schema_change"], nowMs },
      rules,
      glob,
    );
    expect(byType.allowed).toBe(false);
    expect(byType.blockedBy).toBe("l2_risk");
  });
});
