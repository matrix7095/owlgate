import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadL2RulesFromYaml, PicomatchGlobMatcher } from "../../../src/adapters/fs/l2-rules.js";
import { loadPolicy } from "../../../src/adapters/fs/policy.js";
import { evaluateDelegationPep } from "../../../src/kernel/delegation.js";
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

  describe("delegation for multiple commands", () => {
    const loaded = loadPolicy(process.cwd(), { ignoreGlobal: true, repoPolicyOverride: null });
    if (!loaded.ok) throw new Error(loaded.error);
    const evaluate = (commands: string[]) =>
      evaluateDelegationPep(
        { policy: loaded.policy, affectedPaths: [], commands, nowMs: 0 },
        rules,
        glob,
      );
    const ruleId = "L2-CMD-DROP-TABLE";
    const { positive: drop, negative: select } = commandCases[ruleId]!;

    it.each([
      ["first", [drop, select]],
      ["last", [select, drop]],
    ])("blocks delegation when the DROP TABLE command comes %s", (_position, commands) => {
      expect(evaluate(commands)).toMatchObject({
        allowed: false,
        blockedBy: "l2_risk",
        matchedRuleIds: [ruleId],
        risk: { tier: "L2", autoDecisionAllowed: false },
      });
    });

    it("allows delegation when neither command matches", () => {
      const result = evaluate([select, commandCases["L2-CMD-NO-VERIFY"]!.negative]);
      expect(result).toMatchObject({ allowed: true, blockedBy: null });
      expect(result.risk.matchedRuleIds).toEqual([]);
    });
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

  it("L2-CMD-FORCE-PUSH-DEFAULT catches flag-before-branch, flag-after-branch, refspec, and +force forms without feature-branch false positives", () => {
    const positives = [
      "git push --force origin main",
      "git push -f origin master",
      "git push --force-with-lease origin main",
      "git push origin main --force",
      "git push origin HEAD:main -f",
      "git push origin master --force-with-lease",
      "git push origin main --force-with-lease=main:abc123",
      "git push origin HEAD:refs/heads/main -f",
      "git push --force origin refs/heads/master",
      "git push -uf origin main",
      "git push origin main -fu",
      "git push origin +main",
      "git push origin +HEAD:main",
      "git push origin +feat/x:refs/heads/master",
      "git push origin main:main --force",
      "git push origin :main --force",
      "git push origin 'main' --force",
      'git push origin "HEAD:main" -f',
      "git push -f origin main>push.log",
      "sh -c 'git push origin main --force'",
      "git push --force origin main && echo done",
    ];
    for (const cmd of positives) {
      const res = assessRisk({ changedPaths: [], commands: [cmd], changeTypes: [] }, rules, glob);
      expect(res.tier, `Expected L2 for: ${cmd}`).toBe("L2");
      expect(res.matchedRuleIds, `Expected L2-CMD-FORCE-PUSH-DEFAULT for: ${cmd}`).toContain(
        "L2-CMD-FORCE-PUSH-DEFAULT",
      );
    }

    const negatives = [
      "git push origin main",
      "git push origin master",
      "git push origin HEAD:main",
      "git push origin feat/my-branch",
      "git push origin feat/main-fix --force",
      "git push --force origin feat/main-fix",
      "git push --force origin feat/main",
      "git push --force origin fix/master",
      "git push --force origin main-v2",
      "git push --force origin main_backup",
      "git push --force origin main:feat/backup",
      "git push origin feat/x --force && git checkout main",
      "git push origin feat/x --force; git switch main",
      "git push origin main && git push origin feat/x --force",
      "git push -f origin feat/x > main",
      "git push origin main --no-force",
      "git push origin main --force-if-includes",
      "git push origin main -o force=true",
      "git push origin main -oforce=true",
      "git push --force-with-lease=feat/x:main origin feat/x",
      "git push --force-with-lease=feat/main:123 origin feat/main",
      "git push --force git@github.com:org/main feat/x",
      "git push --force git@github.com:main/repo.git feat/x",
      "git push origin +feat/main",
      "git push origin +main-fix",
      "git push origin +main:feat/x",
      "git push --follow-tags origin main",
    ];
    for (const cmd of negatives) {
      const res = assessRisk({ changedPaths: [], commands: [cmd], changeTypes: [] }, rules, glob);
      expect(res.matchedRuleIds, `Unexpected L2-CMD-FORCE-PUSH-DEFAULT for: ${cmd}`).not.toContain(
        "L2-CMD-FORCE-PUSH-DEFAULT",
      );
    }
  });

  it("L2-CMD-RM-ROOT catches all recursive force/no-preserve-root root removals without safe subdirectory false positives", () => {
    const positives = [
      "rm -rf /",
      "rm -fr /",
      "rm -Rf /",
      "rm -fR /",
      "rm -r -f /",
      "rm -f -r /",
      "rm -R -f /",
      "rm --recursive --force /",
      "rm --force --recursive /",
      "rm -r --force /",
      "rm --recursive -f /",
      "rm --no-preserve-root -rf /",
      "rm -rf --no-preserve-root /",
      "rm --no-preserve-root -r /",
      "rm -v --recursive --no-preserve-root --force /",
      "rm -rf -- /",
      "rm / -rf",
      "rm / --recursive --force",
      "rm -rf /*",
      "rm -rf //",
      'rm -rf "/"',
      "rm -rf '/'",
      "rm -rf />/dev/null",
      "rm -rf / tmp",
      "rm -rf /tmp/foo /",
      'bash -c "rm -rf /"',
    ];
    for (const cmd of positives) {
      const res = assessRisk({ changedPaths: [], commands: [cmd], changeTypes: [] }, rules, glob);
      expect(res.tier, `Expected L2 for: ${cmd}`).toBe("L2");
      expect(res.matchedRuleIds, `Expected L2-CMD-RM-ROOT for: ${cmd}`).toContain("L2-CMD-RM-ROOT");
    }

    const negatives = [
      "rm -rf /tmp/foo",
      "rm -rf ./dist",
      "rm -rf ./tmp/build-cache",
      "rm -rf /tmp/*",
      "rm -rf /var/cache/app/",
      "rm -fr /tmp/foo",
      "rm -r -f /tmp/foo",
      "rm --recursive --force /tmp/foo",
      "rm --no-preserve-root -rf /tmp/foo",
      "rm -rf ./",
      "rm -rf ../",
      "rm -rf ~/",
      "rm -rf /tmp/foo && ls /",
      "cd / && rm -rf ./dist",
      "rm -f /",
      "rm -f /tmp/a /tmp/b",
      "docker rm -f /my-container",
    ];
    for (const cmd of negatives) {
      const res = assessRisk({ changedPaths: [], commands: [cmd], changeTypes: [] }, rules, glob);
      expect(res.matchedRuleIds, `Unexpected L2-CMD-RM-ROOT for: ${cmd}`).not.toContain("L2-CMD-RM-ROOT");
    }
  });

  it("L2-PATH-SECRETS hard-blocks real secret/key files and ignores .env.example, .env.sample, and .env.template", () => {
    const positives = [
      ".env",
      ".env.local",
      "config/.env.production",
      "apps/api/.env.example.local",
      "certs/server.pem",
      "keys/private.key",
    ];
    for (const p of positives) {
      const res = assessRisk({ changedPaths: [p] }, rules, glob);
      expect(res.tier, `Expected L2 for ${p}`).toBe("L2");
      expect(res.reviewBlocking, `Expected hard-block for ${p}`).toBe(true);
      expect(res.matchedRuleIds).toContain("L2-PATH-SECRETS");
    }

    const negatives = [
      ".env.example",
      ".env.sample",
      ".env.template",
      "config/.env.example",
      "services/web/.env.sample",
      "deploy/.env.template",
      "src/env-parser.ts",
    ];
    for (const p of negatives) {
      const res = assessRisk({ changedPaths: [p] }, rules, glob);
      expect(res.matchedRuleIds, `Unexpected L2-PATH-SECRETS for ${p}`).not.toContain("L2-PATH-SECRETS");
      expect(res.tier, `Expected L0 for ${p}`).toBe("L0");
    }
  });

  it("collects ALL matched files per rule and classifies review_mode warn vs block accurately", () => {
    const res = assessRisk(
      { changedPaths: ["queries/a.sql", "queries/b.sql", "db/migrations/001.sql", "auth/oauth.ts", "billing/invoice.ts"] },
      rules,
      glob,
    );
    expect(res.tier).toBe("L2");
    expect(res.reviewBlocking).toBe(false);
    expect(res.blockingMatches).toEqual([]);
    const sqlMatch = res.warningMatches.find((m) => m.id === "L2-PATH-SQL");
    expect(sqlMatch?.matchedPaths).toEqual(["queries/a.sql", "queries/b.sql", "db/migrations/001.sql"]);
    expect(res.warningMatches.map((m) => m.id)).toEqual([
      "L2-PATH-MIGRATIONS",
      "L2-PATH-AUTH",
      "L2-PATH-BILLING",
      "L2-PATH-SQL",
    ]);
  });
});
