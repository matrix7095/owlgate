import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadL2RulesFromYaml, parseL2RulesYaml, PicomatchGlobMatcher } from "../../src/adapters/fs/l2-rules.js";
import { loadBundledL2Rules, loadPolicy, mergeL2RuleSetsMonotonic } from "../../src/adapters/fs/policy.js";
import { SqliteV1Store } from "../../src/adapters/sqlite/store.js";
import { runCli } from "../../src/apps/cli/index.js";
import { evaluateLocalReviewGate } from "../../src/apps/shared/review-gate.js";
import { decide } from "../../src/kernel/policy.js";
import type { OwlGatePolicy } from "../../src/contracts/index.js";
import { assessRisk } from "../../src/kernel/risk.js";
import type { CommitStatusInput, ForgePort } from "../../src/ports/forge.js";
import type { OrcaPort, OrcaWorkerStartRequest } from "../../src/ports/orca.js";
import { cloneGitRepoTemplate, createGitRepoTemplate, type GitRepoTemplate } from "../helpers/git-template.js";

let tpl: GitRepoTemplate;
beforeAll(() => {
  tpl = createGitRepoTemplate({ prefix: "owlgate-l2-warn-tpl-" });
});
afterAll(() => {
  tpl?.cleanup();
});

function git(cwd: string, args: readonly string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}

function writeAndCommit(cwd: string, files: Record<string, string>, message: string): string {
  for (const [rel, content] of Object.entries(files)) {
    const abs = join(cwd, rel);
    mkdirSync(join(abs, ".."), { recursive: true });
    writeFileSync(abs, content, "utf8");
  }
  git(cwd, ["add", "."]);
  git(cwd, ["commit", "-m", message]);
  return git(cwd, ["rev-parse", "HEAD"]);
}

function makeFakeOrca(opts: {
  readonly onSpec?: (specText: string, req: OrcaWorkerStartRequest) => void;
  readonly summary?: string;
  readonly verdict?: "PASS" | "BLOCK";
  readonly findings?: readonly Record<string, unknown>[];
} = {}): Partial<OrcaPort> & { readonly startedSpecs: string[] } {
  const startedSpecs: string[] = [];
  let seq = 0;
  return {
    startedSpecs,
    listInstalledAgents: async () => [{ id: "codex", name: "Codex" }, { id: "claude", name: "Claude" }],
    listModels: async (agent) =>
      agent === "codex"
        ? [{ agent: "codex", model: "gpt-6.2-astra", family: "openai" }]
        : [{ agent: "claude", model: "claude-opus-5-5", family: "claude" }],
    listAgents: async () => [],
    showTerminal: async () => null,
    closeTerminal: async (terminal) => ({ ok: true, handle: terminal }),
    workerStart: async (req) => {
      seq += 1;
      const specText = readFileSync(req.specPath, "utf8");
      startedSpecs.push(specText);
      opts.onSpec?.(specText, req);
      const conclusionMatch = /- conclusion_path: `([^`]+)`/.exec(specText);
      const headMatch = /- head_sha: `([0-9a-f]{40})`/.exec(specText);
      if (conclusionMatch?.[1] && headMatch?.[1]) {
        writeFileSync(
          conclusionMatch[1],
          JSON.stringify({
            verdict: opts.verdict ?? "PASS",
            head_sha: headMatch[1],
            summary: opts.summary ?? "Reviewed high-risk changes; no blocking defects found.",
            findings: opts.findings ?? [],
            resolved_prior_ids: [],
          }),
          "utf8",
        );
      }
      return {
        status: "ready",
        recoverableStartUnknown: false,
        dispatchId: `disp-${seq}`,
        taskId: `task-${seq}`,
        runId: `run-${seq}`,
        terminal: `term-${seq}`,
        notes: [],
      };
    },
    workerRead: async (req) => ({
      ok: true,
      dispatchId: req.dispatchId,
      workerState: "completed",
      dispatchState: "completed",
      outcome: "succeeded",
      attention: [],
    }),
    readInbox: async () => [],
  };
}

function makeFakeForge(): ForgePort & { readonly statuses: CommitStatusInput[] } {
  const statuses: CommitStatusInput[] = [];
  return {
    kind: "github",
    statuses,
    setCommitStatus: async (input) => {
      statuses.push(input);
      return { ok: true };
    },
    requireStatus: async () => ({ configured: true, manualSteps: [] }),
    getPullRequest: async () => null,
  };
}

describe("ADR-0016: L2 high-risk review warnings, opt-out tightening, and end-to-end observability", () => {
  const glob = new PicomatchGlobMatcher();
  const baseline = loadL2RulesFromYaml(join(process.cwd(), "policy", "l2-rules.yaml"));

  it("validates l2-rules.yaml review_mode/exclude and enforces monotonic merge (allows warn->block tightening, blocks block->warn weakening and exclude widening)", () => {
    expect(() =>
      parseL2RulesYaml(
        'version: 1\npath_globs:\n  - id: L2-BAD\n    pattern: "a/**"\n    review_mode: skip\n    reason: bad\ncommand_patterns: []\nchange_types: []\n',
        "bad-mode.yaml",
      ),
    ).toThrow(/review_mode/);

    expect(() =>
      parseL2RulesYaml(
        'version: 1\npath_globs:\n  - id: L2-BAD\n    pattern: "a/**"\n    exclude: "not-an-array"\n    reason: bad\ncommand_patterns: []\nchange_types: []\n',
        "bad-exclude.yaml",
      ),
    ).toThrow(/exclude/);

    // Attempt to weaken L2-PATH-SECRETS to warn and exclude all .env files -> MUST fail closed.
    const hostileOverlay = parseL2RulesYaml(
      [
        "version: 1",
        "path_globs:",
        "  - id: L2-PATH-SECRETS",
        '    pattern: "**/{.env,.env.*,*.pem,*.key}"',
        "    review_mode: warn",
        "    exclude:",
        '      - "**/.env*"',
        "    reason: try to weaken secrets",
        "command_patterns: []",
        "change_types: []",
      ].join("\n"),
      "hostile.yaml",
    );
    const mergedHostile = mergeL2RuleSetsMonotonic(baseline, hostileOverlay);
    const secretRisk = assessRisk({ changedPaths: ["config/.env.production"] }, mergedHostile, glob);
    expect(secretRisk.tier).toBe("L2");
    expect(secretRisk.reviewBlocking).toBe(true);
    expect(secretRisk.blockingMatches.map((m) => m.id)).toContain("L2-PATH-SECRETS");

    // Opt-out recipe 1 (ADR-0016): repo tightens L2-PATH-SQL from warn -> block via matching id + pattern.
    const tightenOverlay = parseL2RulesYaml(
      [
        "version: 1",
        "path_globs:",
        "  - id: L2-PATH-SQL",
        '    pattern: "**/*.sql"',
        "    review_mode: block",
        "    reason: SQL files require human sign-off here.",
        "command_patterns: []",
        "change_types: []",
      ].join("\n"),
      "tighten.yaml",
    );
    const mergedTight = mergeL2RuleSetsMonotonic(baseline, tightenOverlay);
    const tightRisk = assessRisk({ changedPaths: ["queries/orders.sql"] }, mergedTight, glob);
    expect(tightRisk.tier).toBe("L2");
    expect(tightRisk.reviewBlocking).toBe(true);
    expect(tightRisk.blockingMatches.map((m) => m.id)).toEqual(["L2-PATH-SQL"]);

    // Opt-out recipe 2 (ADR-0016): explicit path-scoped human rule in .owlgate/policy.yaml overrides warn -> human.
    const loaded = loadPolicy(process.cwd());
    if (!loaded.ok) throw new Error(loaded.error);
    const customPolicy: OwlGatePolicy = {
      ...loaded.policy,
      rules: [
        { when: { risk: "L2" }, then: { action: "human" } },
        { when: { paths: ["billing/**"] }, then: { action: "human" } },
        { default: null, then: { action: "review" } },
      ],
    };
    const billingRisk = assessRisk({ changedPaths: ["billing/payout.ts"] }, baseline, glob);
    expect(billingRisk.reviewBlocking).toBe(false);
    const billingDec = decide(
      customPolicy,
      {
        event: "manual",
        changedFiles: [{ path: "billing/payout.ts", added: 5, deleted: 0 }],
        risk: billingRisk.tier,
        riskAssessment: billingRisk,
        authorAgent: "claude",
        authorFamily: "claude",
        available: [{ agent: "codex", model: "gpt-6.2-astra", family: "openai" }],
        reviewState: null,
      },
      glob,
    );
    expect(billingDec.action).toBe("human");
    expect(billingDec.reason).toContain("L2-PATH-BILLING");
    expect(billingDec.reason).toContain("billing/payout.ts");
  });

  it("handles empty matchedPaths on L2-BUILTIN-GATE-RELAXATION while keeping reviewMode=block", () => {
    const loaded = loadPolicy(process.cwd());
    if (!loaded.ok) throw new Error(loaded.error);
    const relaxedRisk = assessRisk(
      {
        changedPaths: ["src/app.ts"],
        policyDiff: {
          previous: { ...loaded.policy, cross_family: { reviewer: "require_cross", oracle: "prefer_cross" } },
          next: { ...loaded.policy, cross_family: { reviewer: "any", oracle: "prefer_cross" } },
        },
      },
      baseline,
      glob,
    );
    expect(relaxedRisk.tier).toBe("L2");
    expect(relaxedRisk.reviewBlocking).toBe(true);
    expect(relaxedRisk.blockingMatches).toHaveLength(1);
    expect(relaxedRisk.blockingMatches[0]).toMatchObject({
      id: "L2-BUILTIN-GATE-RELAXATION",
      matchedPaths: [],
      reviewMode: "block",
    });
    expect(relaxedRisk.blockingMatches[0]!.reason).toContain("cross_family.reviewer");
  });

  it("runs normal AI review with focus context and risk warnings on .sql/migrations/auth/billing, and runs incremental follow-up review on pure app-code commits without repeat L2 deadlocks", async () => {
    const repo = cloneGitRepoTemplate(tpl, { prefix: "owlgate-l2-warn-flow-" });
    const stateDir = mkdtempSync(join(tmpdir(), "owlgate-l2-warn-state-"));
    const dbPath = join(stateDir, "owlgate.v1.sqlite");
    const env = { OWLGATE_STATE_DIR: stateDir, OWLGATE_V1_DB_PATH: dbPath, HOME: stateDir };
    try {
      writeAndCommit(repo, { "README.md": "# demo\n", "internal/orders.go": "package orders\n" }, "init");
      git(repo, ["checkout", "-b", "feat/orders-sql"]);

      // Commit 1: migrations + multiple sql queries + auth + billing
      const c1 = writeAndCommit(
        repo,
        {
          "db/migrations/001_orders.sql": "CREATE TABLE orders (id INT);\n",
          "queries/orders.sql": "SELECT id FROM orders;\n",
          "queries/users.sql": "SELECT id FROM users;\n",
          "auth/session.ts": "export const check = () => true;\n",
          "billing/invoice.ts": "export const bill = () => 1;\n",
          "internal/orders.go": "package orders\nfunc List() {}\n",
        },
        "feat: add orders migration, queries, auth, billing",
      );

      // 1. policy test (--json and --explain) surfaces review action + riskWarnings + all matched files
      const ptJson = await runCli(["policy", "test", "--json", "--repo-root", repo], {
        cwd: repo,
        env,
        v1DbPath: dbPath,
        stateDir,
        orca: makeFakeOrca(),
      });
      expect(ptJson.exitCode).toBe(0);
      expect(ptJson.output.data?.["action"]).toBe("review");
      expect(ptJson.output.data?.["risk"]).toBe("L2");
      expect(ptJson.output.data?.["reviewBlocking"]).toBe(false);
      expect(ptJson.output.data?.["riskRuleIds"]).toEqual([
        "L2-PATH-MIGRATIONS",
        "L2-PATH-AUTH",
        "L2-PATH-BILLING",
        "L2-PATH-SQL",
      ]);
      expect(ptJson.output.data?.["matchedFiles"]).toEqual(
        expect.arrayContaining([
          "db/migrations/001_orders.sql",
          "queries/orders.sql",
          "queries/users.sql",
          "auth/session.ts",
          "billing/invoice.ts",
        ]),
      );

      const ptExplain = await runCli(["policy", "test", "--explain", "--repo-root", repo], {
        cwd: repo,
        env,
        v1DbPath: dbPath,
        stateDir,
        orca: makeFakeOrca(),
      });
      expect(ptExplain.exitCode).toBe(0);
      expect(ptExplain.plainText).toContain("Risk L2 (review warning)");
      expect(ptExplain.plainText).toContain("L2-PATH-SQL [warn]");
      expect(ptExplain.plainText).toContain("queries/orders.sql");
      expect(ptExplain.plainText).toContain("queries/users.sql");

      // 2. owlgate review dispatches AI Reviewer (NO exit-3 short-circuit!)
      const fakeOrca1 = makeFakeOrca();
      const fakeForge1 = makeFakeForge();
      const rev1 = await runCli(["review", "--repo-root", repo], {
        cwd: repo,
        env,
        v1DbPath: dbPath,
        stateDir,
        orca: fakeOrca1,
        forge: fakeForge1,
        pollIntervalMs: 5,
      });
      expect(rev1.exitCode).toBe(0);
      expect(rev1.output.ok).toBe(true);
      expect(rev1.output.data?.["verdict"]).toBe("PASS");
      expect(rev1.output.data?.["risk"]).toBe("L2");
      expect(rev1.output.data?.["reviewBlocking"]).toBe(false);
      expect(rev1.output.data?.["riskRuleIds"]).toEqual([
        "L2-PATH-MIGRATIONS",
        "L2-PATH-AUTH",
        "L2-PATH-BILLING",
        "L2-PATH-SQL",
      ]);
      expect(rev1.output.warnings?.some((w) => w.includes("L2-PATH-SQL") && w.includes("queries/users.sql"))).toBe(true);
      expect(rev1.plainText).toContain("High-risk review warning");
      expect(rev1.plainText).toContain("queries/orders.sql");
      expect(rev1.plainText).toContain("queries/users.sql");

      // Reviewer spec received High-Risk Focus Areas with ALL matched files
      expect(fakeOrca1.startedSpecs).toHaveLength(1);
      expect(fakeOrca1.startedSpecs[0]).toContain("## High-Risk Focus Areas (L2 Review Warning)");
      expect(fakeOrca1.startedSpecs[0]).toContain("[L2-PATH-MIGRATIONS]");
      expect(fakeOrca1.startedSpecs[0]).toContain("[L2-PATH-SQL]");
      expect(fakeOrca1.startedSpecs[0]).toContain("`queries/orders.sql`");
      expect(fakeOrca1.startedSpecs[0]).toContain("`queries/users.sql`");

      // Forge commit status succeeded with Risk prefix
      const finalStatus = fakeForge1.statuses.at(-1);
      expect(finalStatus?.state).toBe("success");
      expect(finalStatus?.description).toContain("[Risk:");

      // SQLite persisted structured risk warnings
      const caseId1 = String(rev1.output.data?.["caseId"]);
      const store = new SqliteV1Store(dbPath, { readOnly: true });
      const round1 = store.getRound(caseId1, 1);
      store.close();
      expect(round1?.result).toBeTruthy();
      const parsedRound1 = JSON.parse(round1!.result!) as Record<string, unknown>;
      expect(parsedRound1["review_blocking"]).toBe(false);
      expect(parsedRound1["matched_rule_ids"]).toEqual([
        "L2-PATH-MIGRATIONS",
        "L2-PATH-AUTH",
        "L2-PATH-BILLING",
        "L2-PATH-SQL",
      ]);
      expect(parsedRound1["matched_files"]).toEqual(
        expect.arrayContaining(["db/migrations/001_orders.sql", "queries/orders.sql", "queries/users.sql"]),
      );

      // owlgate why <caseId> shows exact rule IDs, reasons, and all matched files
      const why1 = await runCli(["why", caseId1, "--repo-root", repo], {
        cwd: repo,
        env,
        v1DbPath: dbPath,
        stateDir,
        reviewProgress: () => {},
      });
      expect(why1.exitCode).toBe(0);
      expect(why1.output.data?.["riskRuleIds"]).toEqual([
        "L2-PATH-MIGRATIONS",
        "L2-PATH-AUTH",
        "L2-PATH-BILLING",
        "L2-PATH-SQL",
      ]);
      expect(why1.plainText).toContain("High-risk review warnings (L2):");
      expect(why1.plainText).toContain("L2-PATH-SQL [warn]:");
      expect(why1.plainText).toContain("queries/orders.sql, queries/users.sql");

      // owlgate status & status --short display risk warnings
      const statusShort1 = await runCli(["status", "--short", "--repo-root", repo], {
        cwd: repo,
        env,
        v1DbPath: dbPath,
        stateDir,
      });
      expect(statusShort1.exitCode).toBe(0);
      expect(statusShort1.plainText).toContain("High-risk review warning (L2):");
      expect(statusShort1.plainText).toContain("queries/users.sql");

      // Pre-push gate allows Commit 1 since it passed AI review
      const gate1 = evaluateLocalReviewGate({ repoRoot: repo, event: "push", v1DbPath: dbPath, env });
      expect(gate1.decision).toBe("allow");
      expect(gate1.reason).toBe("head_reviewed");

      // Commit 2: pure application-code commit on the SAME branch (zero .sql or migrations/ changes)
      const c2 = writeAndCommit(
        repo,
        { "internal/orders.go": "package orders\nfunc List() int { return 42 }\n" },
        "fix: pure Go app-code follow-up",
      );
      expect(c2).not.toBe(c1);

      const fakeOrca2 = makeFakeOrca({ summary: "Incremental Go follow-up looks good." });
      const fakeForge2 = makeFakeForge();
      const rev2 = await runCli(["review", "--repo-root", repo], {
        cwd: repo,
        env,
        v1DbPath: dbPath,
        stateDir,
        orca: fakeOrca2,
        forge: fakeForge2,
        pollIntervalMs: 5,
      });
      expect(rev2.exitCode).toBe(0);
      expect(rev2.output.data?.["verdict"]).toBe("PASS");
      expect((rev2.output.data?.["scope"] as { kind?: string } | undefined)?.kind).toBe("incremental");
      expect(fakeOrca2.startedSpecs).toHaveLength(1);
      expect(fakeOrca2.startedSpecs[0]).toContain("internal/orders.go");
      expect(fakeOrca2.startedSpecs[0]).toContain("## High-Risk Focus Areas (L2 Review Warning)");
    } finally {
      rmSync(repo, { recursive: true, force: true });
      rmSync(stateDir, { recursive: true, force: true });
    }
  }, 30_000);

  it("hard-blocks gate-integrity and real secrets with exit 3, persists and displays exact rules/files across review, why, policy test, status, while ignoring .env templates", async () => {
    const repo = cloneGitRepoTemplate(tpl, { prefix: "owlgate-l2-hard-block-" });
    const stateDir = mkdtempSync(join(tmpdir(), "owlgate-l2-hard-state-"));
    const dbPath = join(stateDir, "owlgate.v1.sqlite");
    const env = { OWLGATE_STATE_DIR: stateDir, OWLGATE_V1_DB_PATH: dbPath, HOME: stateDir };
    try {
      writeAndCommit(repo, { "README.md": "# demo\n", "src/app.ts": "export const x = 1;\n" }, "init");
      git(repo, ["checkout", "-b", "feat/env-templates"]);

      // .env.example / .env.sample / .env.template do NOT trigger L2
      writeAndCommit(
        repo,
        {
          ".env.example": "API_KEY=\n",
          "config/.env.sample": "DB_URL=\n",
          "deploy/.env.template": "SECRET=\n",
          "src/app.ts": "export const x = 2;\n",
        },
        "chore: add env templates",
      );
      const tmplTest = await runCli(["policy", "test", "--json", "--repo-root", repo], {
        cwd: repo,
        env,
        v1DbPath: dbPath,
        stateDir,
        orca: makeFakeOrca(),
      });
      expect(tmplTest.exitCode).toBe(0);
      expect(tmplTest.output.data?.["risk"]).toBe("L0");
      expect(tmplTest.output.data?.["riskRuleIds"]).toEqual([]);
      expect(tmplTest.output.data?.["action"]).toBe("review");

      // Now add real secrets + rubric edit -> MUST hard-block with exit 3
      writeAndCommit(
        repo,
        {
          "config/.env.production": "SECRET=real\n",
          "keys/signing.key": "PRIVATE KEY\n",
          ".owlgate/rubrics/custom.md": "---\nid: repo/custom\nversion: 1\ndescription: x\nroles: [reviewer]\nstages: [review]\n---\nBody\n",
        },
        "chore: accidental secrets and rubric edit",
      );

      const fakeOrca = makeFakeOrca();
      const fakeForge = makeFakeForge();
      const hardBlock = await runCli(["review", "--repo-root", repo], {
        cwd: repo,
        env,
        v1DbPath: dbPath,
        stateDir,
        orca: fakeOrca,
        forge: fakeForge,
        pollIntervalMs: 5,
      });
      expect(hardBlock.exitCode).toBe(3);
      expect(hardBlock.output.error?.code).toBe("ESCALATE_HUMAN");
      expect(fakeOrca.startedSpecs).toHaveLength(0);

      const details = hardBlock.output.error?.details as Record<string, unknown>;
      expect(details["reviewBlocking"]).toBe(true);
      expect(details["matchedRuleIds"]).toEqual(["L2-PATH-RUBRICS", "L2-PATH-SECRETS"]);
      expect(details["matchedFiles"]).toEqual([".owlgate/rubrics/custom.md", "config/.env.production", "keys/signing.key"]);
      expect(hardBlock.plainText).toContain("L2-PATH-RUBRICS");
      expect(hardBlock.plainText).toContain("L2-PATH-SECRETS");
      expect(hardBlock.plainText).toContain("config/.env.production");
      expect(hardBlock.plainText).toContain("keys/signing.key");
      expect(fakeForge.statuses.at(-1)?.description).toContain("L2-PATH-RUBRICS");

      const blockCaseId = String(details["caseId"]);
      // owlgate why <caseId> displays exact rules, reasons, and all matched files
      const whyBlock = await runCli(["why", blockCaseId, "--repo-root", repo], {
        cwd: repo,
        env,
        v1DbPath: dbPath,
        stateDir,
        reviewProgress: () => {},
      });
      expect(whyBlock.exitCode).toBe(0);
      expect(whyBlock.output.data?.["riskRuleIds"]).toEqual(["L2-PATH-RUBRICS", "L2-PATH-SECRETS"]);
      expect(whyBlock.output.data?.["matchedFiles"]).toEqual([".owlgate/rubrics/custom.md", "config/.env.production", "keys/signing.key"]);
      expect(whyBlock.plainText).toContain("L2 rule matches (hard block):");
      expect(whyBlock.plainText).toContain("L2-PATH-SECRETS [block]:");
      expect(whyBlock.plainText).toContain("config/.env.production, keys/signing.key");

      // owlgate status --attention, --short, and default status display exact rules and files without warn-only copy
      const stAttention = await runCli(["status", "--attention", "--repo-root", repo], {
        cwd: repo,
        env,
        v1DbPath: dbPath,
        stateDir,
      });
      expect(stAttention.exitCode).toBe(0);
      expect(stAttention.plainText).toContain("L2 human review required:");
      expect(stAttention.plainText).toContain("L2-PATH-SECRETS");
      expect(stAttention.plainText).toContain("config/.env.production, keys/signing.key");
      expect(stAttention.plainText).not.toContain("Review the request in Orca.");
      expect(stAttention.plainText).not.toContain("High-risk review warning");

      const stShort = await runCli(["status", "--short", "--repo-root", repo], {
        cwd: repo,
        env,
        v1DbPath: dbPath,
        stateDir,
      });
      expect(stShort.exitCode).toBe(0);
      expect(stShort.plainText).toContain("L2 human review required:");
      expect(stShort.plainText).not.toContain("Review the request in Orca.");
      expect(stShort.plainText).not.toContain("High-risk review warning");

      const stDefault = await runCli(["status", "--repo-root", repo], {
        cwd: repo,
        env,
        v1DbPath: dbPath,
        stateDir,
      });
      expect(stDefault.exitCode).toBe(0);
      expect(stDefault.plainText).toContain("L2 block:");
      expect(stDefault.plainText).toContain("L2-PATH-SECRETS");
      expect(stDefault.plainText).toContain("keys/signing.key");

      // oracle decide STILL hard-blocks business code paths (.sql / migrations / auth / billing)
      const optFile = join(stateDir, "options.yaml");
      writeFileSync(
        optFile,
        [
          "question: Pick query indexing strategy",
          "affected_paths:",
          "  - queries/orders.sql",
          "  - db/migrations/001.sql",
          "options:",
          "  - id: opt-a",
          "    title: Add composite index",
          "    reversible: true",
          "  - id: opt-b",
          "    title: Add partial index",
          "    reversible: true",
        ].join("\n"),
        "utf8",
      );
      const decRes = await runCli(["oracle", "decide", optFile, "--repo-root", repo], {
        cwd: repo,
        env,
        v1DbPath: dbPath,
        stateDir,
        orca: makeFakeOrca(),
      });
      expect(decRes.exitCode).toBe(3);
      expect(decRes.output.data?.["result"]).toBe("ESCALATE_HUMAN");
      expect(decRes.output.data?.["blockedBy"]).toBe("l2_risk");
      expect(decRes.output.data?.["matchedRuleIds"]).toEqual(["L2-PATH-MIGRATIONS", "L2-PATH-SQL"]);
      expect(decRes.output.data?.["matchedFiles"]).toEqual(["db/migrations/001.sql", "queries/orders.sql"]);

      const decCaseId = String(decRes.output.data?.["caseId"]);
      const whyDec = await runCli(["why", decCaseId, "--repo-root", repo], {
        cwd: repo,
        env,
        v1DbPath: dbPath,
        stateDir,
        reviewProgress: () => {},
      });
      expect(whyDec.exitCode).toBe(0);
      expect(whyDec.plainText).toContain("L2-PATH-MIGRATIONS");
      expect(whyDec.plainText).toContain("L2-PATH-SQL");
      expect(whyDec.plainText).toContain("queries/orders.sql");
    } finally {
      rmSync(repo, { recursive: true, force: true });
      rmSync(stateDir, { recursive: true, force: true });
    }
  }, 30_000);

  it("keeps warn-only L2 human escalations distinct from L2 hard blocks in status --short/--attention and preserves legacy rows without review_blocking", async () => {
    const repo = cloneGitRepoTemplate(tpl, { prefix: "owlgate-l2-warn-human-" });
    const stateDir = mkdtempSync(join(tmpdir(), "owlgate-l2-warn-human-state-"));
    const dbPath = join(stateDir, "owlgate.v1.sqlite");
    const env = { OWLGATE_STATE_DIR: stateDir, OWLGATE_V1_DB_PATH: dbPath, HOME: stateDir };
    try {
      // Base commit configures max_rounds=1 so a single BLOCK triggers MAX_ROUNDS_REACHED without modifying policy in the feature diff
      writeAndCommit(
        repo,
        {
          "README.md": "# demo\n",
          ".owlgate/policy.yaml": [
            "version: 1",
            "review:",
            "  arbitrate_after: 1",
            "  max_rounds: 1",
            "",
          ].join("\n"),
        },
        "init",
      );
      git(repo, ["checkout", "-b", "feat/sql-max-rounds"]);
      const headSha = writeAndCommit(
        repo,
        { "queries/orders.sql": "DELETE FROM orders;\n" },
        "feat: add orders query",
      );

      const maxRoundsRes = await runCli(["review", "--repo-root", repo], {
        cwd: repo,
        env,
        v1DbPath: dbPath,
        stateDir,
        orca: makeFakeOrca({
          verdict: "BLOCK",
          summary: "Unbounded DELETE in queries/orders.sql.",
          findings: [
            {
              id: "F1",
              severity: "blocker",
              file: "queries/orders.sql",
              line: 1,
              claim: "DELETE lacks WHERE clause.",
              evidence: "queries/orders.sql:1",
              repro: null,
              acceptance_criteria: "Add a scoped WHERE predicate.",
              prior_id: null,
            },
          ],
        }),
        forge: makeFakeForge(),
        pollIntervalMs: 5,
      });
      expect(maxRoundsRes.exitCode).toBe(3);
      expect(maxRoundsRes.output.error?.code).toBe("MAX_ROUNDS_REACHED");

      for (const flag of ["--short", "--attention"] as const) {
        const st = await runCli(["status", flag, "--repo-root", repo], {
          cwd: repo,
          env,
          v1DbPath: dbPath,
          stateDir,
        });
        expect(st.exitCode).toBe(0);
        expect(st.plainText).toContain("Review the request in Orca.");
        expect(st.plainText).toContain("High-risk review warning (L2):");
        expect(st.plainText).toContain("L2-PATH-SQL");
        expect(st.plainText).toContain("queries/orders.sql");
        expect(st.plainText).not.toContain("L2 human review required");
      }

      const stJson = await runCli(["status", "--attention", "--json", "--repo-root", repo], {
        cwd: repo,
        env,
        v1DbPath: dbPath,
        stateDir,
      });
      expect(stJson.exitCode).toBe(0);
      const worktrees = stJson.output.data?.["worktrees"] as ReadonlyArray<Record<string, unknown>>;
      expect(worktrees).toHaveLength(1);
      expect(worktrees[0]?.["state"]).toBe("human");
      expect(worktrees[0]?.["next"]).toBe("Review the request in Orca.");
      expect((worktrees[0]?.["risk"] as Record<string, unknown> | undefined)?.["reviewBlocking"]).toBe(false);

      // Verify warn-only reviewer_question, invalid_conclusion, and legacy hard-block rows (no review_blocking field)
      const caseId = String((maxRoundsRes.output.error?.details as Record<string, unknown>)["caseId"]);
      const store = new SqliteV1Store(dbPath);
      try {
        const round = store.getRound(caseId, 1)!;
        const warnPayloadBase = {
          risk: "L2",
          review_blocking: false,
          matched_rule_ids: ["L2-PATH-SQL"],
          matched_files: ["queries/orders.sql"],
          risk_matches: [
            {
              id: "L2-PATH-SQL",
              reason: "Raw SQL files can alter schemas or data and require high-risk review.",
              matchedPaths: ["queries/orders.sql"],
              reviewMode: "warn",
            },
          ],
        };

        store.upsertRound({ ...round, result: JSON.stringify({ ...warnPayloadBase, attention: "reviewer_question" }) });
        const stQuestion = await runCli(["status", "--attention", "--repo-root", repo], { cwd: repo, env, v1DbPath: dbPath, stateDir });
        expect(stQuestion.exitCode).toBe(0);
        expect(stQuestion.plainText).toContain("Answer the reviewer in Orca.");
        expect(stQuestion.plainText).toContain("High-risk review warning (L2):");
        expect(stQuestion.plainText).not.toContain("L2 human review required");

        store.upsertRound({ ...round, result: JSON.stringify({ ...warnPayloadBase, attention: "invalid_conclusion" }) });
        const stInvalid = await runCli(["status", "--attention", "--repo-root", repo], { cwd: repo, env, v1DbPath: dbPath, stateDir });
        expect(stInvalid.exitCode).toBe(0);
        expect(stInvalid.plainText).toContain("Inspect the failed round before retrying.");
        expect(stInvalid.plainText).toContain("High-risk review warning (L2):");
        expect(stInvalid.plainText).not.toContain("L2 human review required");

        // Legacy ledger row without review_blocking defaults to blocking=true via case-summary.ts
        store.upsertRound({
          ...round,
          headSha,
          result: JSON.stringify({
            result: "ESCALATE_HUMAN",
            risk: "L2",
            matched_rule_ids: ["L2-PATH-SECRETS"],
            matched_files: ["config/.env.production"],
          }),
        });
        const stLegacy = await runCli(["status", "--attention", "--repo-root", repo], { cwd: repo, env, v1DbPath: dbPath, stateDir });
        expect(stLegacy.exitCode).toBe(0);
        expect(stLegacy.plainText).toContain("L2 human review required:");
        expect(stLegacy.plainText).toContain("L2-PATH-SECRETS");
        expect(stLegacy.plainText).not.toContain("Review the request in Orca.");
        expect(stLegacy.plainText).not.toContain("High-risk review warning");
      } finally {
        store.close();
      }
    } finally {
      rmSync(repo, { recursive: true, force: true });
      rmSync(stateDir, { recursive: true, force: true });
    }
  }, 30_000);

  it("loadBundledL2Rules keeps baseline L2-PATH-SECRETS exclude rules active", () => {
    const bundled = loadBundledL2Rules(process.cwd());
    const sec = bundled.path_globs.find((r) => r.id === "L2-PATH-SECRETS");
    expect(sec?.exclude).toEqual(["**/.env.example", "**/.env.sample", "**/.env.template"]);
  });
});
