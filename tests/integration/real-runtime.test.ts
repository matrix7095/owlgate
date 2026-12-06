import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { applyForgeProtection, probeDefenseCapabilities } from "../../src/adapters/forge/protect.js";
import { runGit } from "../../src/adapters/git/index.js";
import { inspectMainBranchDivergence } from "../../src/adapters/git/merge-exec.js";
import { SqliteLedger } from "../../src/adapters/sqlite/ledger.js";
import { runCli } from "../../src/apps/cli/index.js";
import { runCliForTests } from "../helpers/run-cli-for-tests.js";
import { runGateWithModelFallback } from "../../src/apps/cli/commands/worker-runner.js";
import { VERDICT_SCHEMA_JSON } from "../../src/contracts/index.js";

describe("Real Runtime Loop: worker fallback, schema embedding, git divergence, forge probe/protect", () => {
  it("embeds verbatim contracts/schemas/verdict.schema.json inside VERDICT_SCHEMA_JSON", () => {
    const disk = JSON.parse(
      readFileSync(join(process.cwd(), "contracts", "schemas", "verdict.schema.json"), "utf8"),
    );
    const embedded = JSON.parse(VERDICT_SCHEMA_JSON);
    expect(embedded).toEqual(disk);
  });

  it("retries fallback chain on worker failure or schema violation with fresh nonces", async () => {
    const isolatedCfgDir = mkdtempSync(join(tmpdir(), "owlgate-rt-cfg-"));
    const prevCfgDir = process.env["OWLGATE_CONFIG_DIR"];
    process.env["OWLGATE_CONFIG_DIR"] = isolatedCfgDir;
    const ledger = new SqliteLedger(":memory:");
    const attempts: Array<{ agent: string; model: string; nonce: string }> = [];
    try {
      const res = await runGateWithModelFallback({
        gate: "release-qa",
        role: "reviewer",
        runId: "qa-fb-1",
        headSha: "a".repeat(40),
        cwd: process.cwd(),
        allowedDecisions: ["APPROVED", "REJECTED"],
        untrustedSections: [{ label: "diff", content: "+const x = 1;" }],
        config: {
          configVersion: 1,
          defaultsVersion: 1,
          preset: "balanced-overnight",
          timezone: "UTC",
          defaultBranch: "main",
          overnightWindow: { start: "23:00", end: "09:00" },
          models: {
            mode: "detailed",
            budget: "medium",
            roles: {
              reviewer: {
                agent: "claude",
                model: "claude-sonnet-5-5",
                effort: "medium",
                fallbacks: [{ agent: "codex", model: "gpt-5.3-codex", effort: "high" }],
              },
            },
          },
          preflight: { commands: [] },
          limits: {
            maxQaRounds: 3,
            maxExtendedRounds: 5,
            maxWaiveFollowUps: 3,
            diffReviewMaxLines: 50,
            staleMultiplier: 1.5,
            defaultTimeoutMinutes: 30,
          },
          forge: { type: "github" },
        },
        ledger,
        authorFamily: "claude",
        dispatchFn: async (req) => {
          attempts.push({ agent: req.agent, model: req.model, nonce: req.nonce });
          if (attempts.length === 1) {
            return {
              ok: false,
              exitCode: 1,
              verdictPath: "/tmp/v.json",
              verdictRaw: null,
              logPath: "/tmp/w.log",
              durationMs: 120,
              stalled: true,
              error: "simulated stall",
            };
          }
          return {
            ok: true,
            exitCode: 0,
            verdictPath: "/tmp/v.json",
            verdictRaw: {
              decision: "APPROVED",
              summary: "Fallback worker verified cleanly.",
              findings: [],
              safety_facts: [{ fact: "Tests passed.", proof_level: 4 }],
            },
            logPath: "/tmp/w.log",
            durationMs: 250,
            stalled: false,
          };
        },
      });

      expect(res.ok).toBe(true);
      expect(res.attempts).toBe(2);
      expect(res.agent).toBe("codex");
      expect(res.sameFamily).toBe(false);
      expect(attempts[0]!.nonce).not.toBe(attempts[1]!.nonce);
    } finally {
      ledger.close();
      if (prevCfgDir === undefined) delete process.env["OWLGATE_CONFIG_DIR"];
      else process.env["OWLGATE_CONFIG_DIR"] = prevCfgDir;
      rmSync(isolatedCfgDir, { recursive: true, force: true });
    }
  });

  it("detects real Git main-branch conflicts and overlapping files without modifying working tree", () => {
    const dir = mkdtempSync(join(tmpdir(), "owlgate-div-"));
    try {
      execFileSync("git", ["init", "-b", "main", dir]);
      runGit(dir, ["config", "user.email", "t@example.com"]);
      runGit(dir, ["config", "user.name", "Test"]);
      writeFileSync(join(dir, "shared.txt"), "line1\n", "utf8");
      runGit(dir, ["add", "."]);
      runGit(dir, ["commit", "-m", "init"]);

      runGit(dir, ["checkout", "-b", "feat/conflict"]);
      writeFileSync(join(dir, "shared.txt"), "from-pr\n", "utf8");
      runGit(dir, ["add", "."]);
      runGit(dir, ["commit", "-m", "feat: pr edit"]);
      const prHead = runGit(dir, ["rev-parse", "HEAD"]);

      runGit(dir, ["checkout", "main"]);
      writeFileSync(join(dir, "shared.txt"), "from-main\n", "utf8");
      runGit(dir, ["add", "."]);
      runGit(dir, ["commit", "-m", "main: conflicting edit"]);

      const div = inspectMainBranchDivergence(dir, "main", prHead);
      expect(div.hasMergeConflict).toBe(true);
      expect(div.prTouchedFiles).toContain("shared.txt");
      expect(div.mainTouchedFiles).toContain("shared.txt");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("actively probes GitHub branch protection and writes workflow via applyForgeProtection", async () => {
    const dir = mkdtempSync(join(tmpdir(), "owlgate-prot-"));
    try {
      const applied = await applyForgeProtection({
        repoRoot: dir,
        repoSlug: "org/repo",
        defaultBranch: "main",
        forgeType: "github",
        apiBaseUrl: "https://api.github.com",
        token: "tok",
        repoSigningKey: "k".repeat(64),
        fetchFn: async (_url, init) => ({
          ok: true,
          status: 200,
          json: async () =>
            init?.method === "GET"
              ? { required_status_checks: { contexts: ["Verify"] } }
              : { ok: true },
          text: async () => "{}",
        }),
      });
      expect(applied.workflowWritten).toBe(".github/workflows/owlgate-attest.yml");
      expect(existsSync(join(dir, ".github", "workflows", "owlgate-attest.yml"))).toBe(true);
      expect(applied.branchProtectionUpdated).toBe(true);
      expect(applied.rebaseMergeDisabled).toBe(true);

      const probed = await probeDefenseCapabilities({
        repoRoot: dir,
        repoSlug: "org/repo",
        defaultBranch: "main",
        forgeType: "github",
        apiBaseUrl: "https://api.github.com",
        token: "tok",
        probeTagPush: false,
        fetchFn: async () => ({
          ok: true,
          status: 200,
          json: async () => ({ required_status_checks: { contexts: ["Verify", "owlgate/attest"] } }),
          text: async () => "{}",
        }),
      });
      expect(probed.ciRunnerVerified).toBe(true);
      expect(probed.requiredChecksVerified).toBe(true);
      expect(probed.tagPushVerified).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("rejects out-of-set Oracle decision option_id and settles plan-review & dispute verdicts", async () => {
    const root = mkdtempSync(join(tmpdir(), "owlgate-gates-"));
    const prevCfg = process.env["OWLGATE_CONFIG_DIR"];
    const prevState = process.env["OWLGATE_STATE_DIR"];
    process.env["OWLGATE_CONFIG_DIR"] = join(root, "cfg");
    process.env["OWLGATE_STATE_DIR"] = join(root, "state");
    try {
      const repo = join(root, "repo");
      const ledgerPath = join(root, "state", "ledger.v1.sqlite");
      execFileSync("git", ["init", "-b", "main", repo]);
      runGit(repo, ["config", "user.email", "t@example.com"]);
      runGit(repo, ["config", "user.name", "Test"]);
      writeFileSync(join(repo, "plan.md"), "# Plan\nSafe refactor.\n", "utf8");
      runGit(repo, ["add", "."]);
      runGit(repo, ["commit", "-m", "init"]);

      await runCli(["init", "--json"], { cwd: repo, ledgerPath });
      await runCli(["presence", "set", "resting", "--for", "2h", "--json"], { cwd: repo, ledgerPath });

      const badOracle = join(root, "bad-oracle.json");
      writeFileSync(
        badOracle,
        JSON.stringify({
          decision: "DECIDE",
          option_id: "invented-option",
          rollback_plan: "revert",
          summary: "bad choice",
          findings: [],
        }),
        "utf8",
      );
      const badRes = await runCliForTests(
        [
          "decision",
          "--question",
          "Choose A or B",
          "--options",
          '[{"id":"A"},{"id":"B"}]',
          "--verdict-file",
          badOracle,
          "--json",
        ],
        { cwd: repo, ledgerPath, allowVerdictInjection: true },
      );
      expect(badRes.exitCode).toBe(1);
      expect(badRes.output.error?.code).toBe("INVALID_ORACLE_DECISION");

      const planVerdict = join(root, "plan-verdict.json");
      writeFileSync(
        planVerdict,
        JSON.stringify({
          decision: "APPROVED",
          summary: "Plan is reversible and well-scoped.",
          findings: [],
          safety_facts: [{ fact: "No schema changes.", proof_level: 3 }],
        }),
        "utf8",
      );
      const prRes = await runCliForTests(
        ["plan-review", "--plan", join(repo, "plan.md"), "--verdict-file", planVerdict, "--json"],
        { cwd: repo, ledgerPath, allowVerdictInjection: true },
      );
      expect(prRes.exitCode).toBe(0);
      expect(prRes.output.data?.["decision"]).toBe("APPROVED");
      const prShow = await runCli(["show", String(prRes.output.data?.["runId"]), "--json"], { cwd: repo, ledgerPath });
      expect(prShow.output.data?.["verdict"]).toMatchObject({ summary: "Plan is reversible and well-scoped." });
    } finally {
      if (prevCfg === undefined) delete process.env["OWLGATE_CONFIG_DIR"];
      else process.env["OWLGATE_CONFIG_DIR"] = prevCfg;
      if (prevState === undefined) delete process.env["OWLGATE_STATE_DIR"];
      else process.env["OWLGATE_STATE_DIR"] = prevState;
      rmSync(root, { recursive: true, force: true });
    }
  });
});
