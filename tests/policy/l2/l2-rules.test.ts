import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadL2RulesFromYaml, PicomatchGlobMatcher } from "../../../src/adapters/fs/l2-rules.js";
import { assessRisk, type RiskChangeType } from "../../../src/kernel/risk.js";

describe("L2 deterministic policy rules: positive & negative examples for every rule (3.2)", () => {
  const rules = loadL2RulesFromYaml(join(process.cwd(), "policy", "l2-rules.yaml"));
  const glob = new PicomatchGlobMatcher();

  const pathCases: Record<string, { positive: string; negative: string }> = {
    "L2-PATH-MIGRATIONS": { positive: "db/migrations/20261205_init.ts", negative: "src/app/migrate-ui.ts" },
    "L2-PATH-AUTH": { positive: "auth/session.ts", negative: "src/ui/author-badge.ts" },
    "L2-PATH-BILLING": { positive: "billing/stripe.ts", negative: "docs/billing-faq.md" },
    "L2-PATH-SQL": { positive: "queries/cleanup.sql", negative: "src/sql-helper.ts" },
    "L2-PATH-POLICY-L2": { positive: "policy/l2-rules.yaml", negative: "policy/README.md" },
    "L2-PATH-RUBRICS": { positive: ".owlgate/rubrics/custom.md", negative: "docs/rubrics-guide.md" },
    "L2-PATH-SECRETS": { positive: "config/.env.production", negative: "src/env-parser.ts" },
  };

  const commandCases: Record<string, { positive: string; negative: string }> = {
    "L2-CMD-FORCE-PUSH-DEFAULT": {
      positive: "git push --force origin main",
      negative: "git push origin feat/my-branch",
    },
    "L2-CMD-DROP-TABLE": {
      positive: "sqlite3 app.db 'DROP TABLE users;'",
      negative: "sqlite3 app.db 'SELECT * FROM users;'",
    },
    "L2-CMD-RM-ROOT": {
      positive: "rm -rf /",
      negative: "rm -rf ./tmp/build-cache",
    },
    "L2-CMD-NO-VERIFY": {
      positive: "git push --no-verify origin feat/x",
      negative: "git push origin feat/x",
    },
  };

  const changeTypeCases: Record<string, { positive: RiskChangeType; negative: RiskChangeType }> = {
    "L2-TYPE-SCHEMA": { positive: "schema_change", negative: "regular" },
    "L2-TYPE-DATA-DELETE": { positive: "data_deletion", negative: "regular" },
    "L2-TYPE-EXTERNAL-SEND": { positive: "external_send", negative: "regular" },
    "L2-TYPE-SECRET-FILE": { positive: "secret_file", negative: "regular" },
    "L2-TYPE-GATE-RELAXATION": { positive: "gate_relaxation", negative: "regular" },
  };

  it("every path_glob rule has passing positive and negative cases", () => {
    for (const rule of rules.path_globs) {
      const sample = pathCases[rule.id];
      expect(sample, `Missing test case for ${rule.id}`).toBeDefined();
      const pos = assessRisk(
        { changedPaths: [sample!.positive], commands: [], changeTypes: [] },
        rules,
        glob,
      );
      expect(pos.tier).toBe("L2");
      expect(pos.matchedRuleIds).toContain(rule.id);

      const neg = assessRisk(
        { changedPaths: [sample!.negative], commands: [], changeTypes: [] },
        rules,
        glob,
      );
      expect(neg.matchedRuleIds).not.toContain(rule.id);
    }
  });

  it("every command_pattern rule has passing positive and negative cases", () => {
    for (const rule of rules.command_patterns) {
      const sample = commandCases[rule.id];
      expect(sample, `Missing test case for ${rule.id}`).toBeDefined();
      const pos = assessRisk(
        { changedPaths: [], commands: [sample!.positive], changeTypes: [] },
        rules,
        glob,
      );
      expect(pos.tier).toBe("L2");
      expect(pos.matchedRuleIds).toContain(rule.id);

      const neg = assessRisk(
        { changedPaths: [], commands: [sample!.negative], changeTypes: [] },
        rules,
        glob,
      );
      expect(neg.matchedRuleIds).not.toContain(rule.id);
    }
  });

  it("every change_type rule has passing positive and negative cases", () => {
    for (const rule of rules.change_types) {
      const sample = changeTypeCases[rule.id];
      expect(sample, `Missing test case for ${rule.id}`).toBeDefined();
      const pos = assessRisk(
        { changedPaths: [], commands: [], changeTypes: [sample!.positive] },
        rules,
        glob,
      );
      expect(pos.tier).toBe("L2");
      expect(pos.matchedRuleIds).toContain(rule.id);

      const neg = assessRisk(
        { changedPaths: [], commands: [], changeTypes: [sample!.negative] },
        rules,
        glob,
      );
      expect(neg.matchedRuleIds).not.toContain(rule.id);
    }
  });
});
