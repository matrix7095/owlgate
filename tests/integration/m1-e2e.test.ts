import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { runGit } from "../../src/adapters/git/index.js";
import { runCli } from "../../src/apps/cli/index.js";
import { runCliForTests } from "../helpers/run-cli-for-tests.js";
import { validateKetchupBrief } from "../../src/contracts/index.js";

describe("M1 E2E: init, empirical base-vs-head repro, patch-id reuse, verify-push <300ms, verify-receive, audit, decision, ketchup", () => {
  it(
    "runs complete lifecycle on a real git repository in well under 60s",
    async () => {
    const root = mkdtempSync(join(tmpdir(), "owlgate-m1-e2e-"));
    const prevConfigDir = process.env["OWLGATE_CONFIG_DIR"];
    const prevStateDir = process.env["OWLGATE_STATE_DIR"];
    process.env["OWLGATE_CONFIG_DIR"] = join(root, "config");
    process.env["OWLGATE_STATE_DIR"] = join(root, "state");

    try {
      const bare = join(root, "remote.git");
      const repo = join(root, "app");
      const ledgerPath = join(root, "state", "ledger.v1.sqlite");

      execFileSync("git", ["init", "--bare", bare]);
      execFileSync("git", ["clone", bare, repo]);
      runGit(repo, ["config", "user.email", "dev@owlgate.dev"]);
      runGit(repo, ["config", "user.name", "Dev"]);
      runGit(repo, ["checkout", "-b", "main"]);

      writeFileSync(join(repo, "check-old.cjs"), "process.exit(1);\n", "utf8");
      writeFileSync(join(repo, "app.js"), "console.log('ok');\n", "utf8");
      runGit(repo, ["add", "."]);
      runGit(repo, ["commit", "-m", "chore: initial main"]);
      runGit(repo, ["push", "-u", "origin", "main"]);

      const initStart = performance.now();
      const initRes = await runCli(["init", "--json"], { cwd: repo, ledgerPath });
      expect(initRes.exitCode).toBe(0);
      expect(initRes.output.ok).toBe(true);
      expect(existsSync(join(repo, ".owlgate", "config.json"))).toBe(true);
      expect(readFileSync(join(repo, ".git", "info", "exclude"), "utf8")).toContain(".owlgate/");

      const docRes = await runCli(["doctor", "--json"], { cwd: repo, ledgerPath });
      expect(docRes.exitCode).toBe(0);
      expect(docRes.output.data?.["defenseTier"]).toBe("detect");

      runGit(repo, ["checkout", "-b", "feat/demo"]);
      writeFileSync(join(repo, "app.js"), "console.log('v2');\n", "utf8");
      runGit(repo, ["add", "app.js"]);
      runGit(repo, ["commit", "-m", "feat: update app"]);
      const headSha = runGit(repo, ["rev-parse", "HEAD"]);

      const verdictPreExistingPath = join(root, "verdict-preexisting.json");
      writeFileSync(
        verdictPreExistingPath,
        JSON.stringify({
          schema_version: 1,
          gate: "release-qa",
          head_sha: headSha,
          decision: "REJECTED",
          summary: "Found failing script",
          findings: [
            {
              id: "F1",
              severity: "P1",
              category: "legacy-bug",
              title: "check-old.cjs fails",
              proof_type: "command_output",
              repro: {
                cmd: "node check-old.cjs",
                expect: { exit: "nonzero" },
              },
            },
          ],
        }),
        "utf8",
      );

      const submitRes = await runCliForTests(
        ["submit", "--verdict-file", verdictPreExistingPath, "--author-session", "auth-1", "--json"],
        { cwd: repo, ledgerPath, allowVerdictInjection: true },
      );
      expect(submitRes.exitCode).toBe(0);
      expect(submitRes.output.data?.["decision"]).toBe("APPROVED");
      expect(submitRes.output.data?.["attested"]).toBe(true);
      expect(submitRes.output.data?.["downgradedFollowUpIds"]).toEqual(["F1"]);
      expect(performance.now() - initStart).toBeLessThan(60_000);

      const vpPush = await runCli(["verify-push", "--stdin", "origin", "--json"], {
        cwd: repo,
        ledgerPath,
        stdinText: `refs/heads/main ${headSha} refs/heads/main ${"0".repeat(40)}\n`,
      });
      expect(vpPush.exitCode).toBe(0);

      const vpStart = performance.now();
      const vpCacheHit = await runCli(["verify-push", "--stdin", "--no-push-tag", "origin", "--json"], {
        cwd: repo,
        ledgerPath,
        stdinText: `refs/heads/main ${headSha} refs/heads/main ${"0".repeat(40)}\n`,
      });
      const vpMs = performance.now() - vpStart;
      expect(vpCacheHit.exitCode).toBe(0);
      expect(vpMs).toBeLessThan(300);

      const exportKey = await runCli(["key", "export", "--json"], { cwd: repo, ledgerPath });
      const repoKey = String(exportKey.output.data?.["key"]);
      process.env["OWLGATE_ATTEST_KEY"] = repoKey;
      try {
        runGit(repo, ["push", "--no-verify", "origin", `HEAD:refs/heads/feat/demo`]);
        const serverMain = runGit(bare, ["rev-parse", "refs/heads/main"]);
        const rxOk = await runCli(["attest", "verify-receive", "--git-dir", bare, "--branch", "main", "--json"], {
          cwd: bare,
          ledgerPath,
          stdinText: `${serverMain} ${headSha} refs/heads/main\n`,
        });
        expect(rxOk.exitCode).toBe(0);

        writeFileSync(join(repo, "unreviewed.js"), "console.log('bypass');\n", "utf8");
        runGit(repo, ["add", "unreviewed.js"]);
        runGit(repo, ["commit", "-m", "chore: unreviewed"]);
        const badSha = runGit(repo, ["rev-parse", "HEAD"]);
        runGit(repo, ["push", "--no-verify", "origin", `HEAD:refs/heads/unreviewed`]);

        const vpBlocked = await runCli(["verify-push", "--stdin", "origin", "--json"], {
          cwd: repo,
          ledgerPath,
          stdinText: `refs/heads/main ${badSha} refs/heads/main ${headSha}\n`,
        });
        expect(vpBlocked.exitCode).toBe(1);
        expect(vpBlocked.output.error?.next_command).toBe("owlgate submit");

        const rxBlocked = await runCli(["attest", "verify-receive", "--git-dir", bare, "--branch", "main", "--json"], {
          cwd: bare,
          ledgerPath,
          stdinText: `${headSha} ${badSha} refs/heads/main\n`,
        });
        expect(rxBlocked.exitCode).toBe(1);

        const auditRes = await runCli(["audit", "--branch", "feat/demo", "--json"], {
          cwd: repo,
          ledgerPath,
        });
        expect(auditRes.exitCode).toBe(0);
        expect(auditRes.output.data?.["unauditedCount"]).toBeGreaterThanOrEqual(1);
      } finally {
        delete process.env["OWLGATE_ATTEST_KEY"];
      }

      runGit(repo, ["checkout", "-b", "feat/rebased", "main"]);
      writeFileSync(join(repo, "app.js"), "console.log('v2');\n", "utf8");
      runGit(repo, ["add", "app.js"]);
      runGit(repo, ["commit", "-m", "feat: update app (rebased)"]);
      const reuseRes = await runCli(["submit", "--json"], { cwd: repo, ledgerPath });
      expect(reuseRes.exitCode).toBe(0);
      expect(reuseRes.output.data?.["intensity"]).toBe("reuse");
      expect(reuseRes.output.data?.["attested"]).toBe(true);

      const l2Dec = await runCli(
        [
          "decision",
          "--question",
          "Drop column?",
          "--options",
          '[{"id":"a"},{"id":"b"}]',
          "--paths",
          "db/migrations/002.sql",
          "--json",
        ],
        { cwd: repo, ledgerPath },
      );
      expect(l2Dec.output.data?.["decision"]).toBe("ESCALATE_HUMAN");

      await runCli(["presence", "set", "resting", "--for", "2h", "--json"], { cwd: repo, ledgerPath });
      const oracleVerdictPath = join(root, "oracle-verdict.json");
      writeFileSync(
        oracleVerdictPath,
        JSON.stringify({
          decision: "DECIDE",
          option_id: "60s",
          rollback_plan: "Switch cache TTL config back to 300s.",
          summary: "60s bounds stale reads with minimal latency cost.",
          findings: [],
        }),
        "utf8",
      );
      const l1Dec = await runCliForTests(
        [
          "decision",
          "--question",
          "Pick cache TTL",
          "--options",
          '[{"id":"60s"},{"id":"300s"}]',
          "--verdict-file",
          oracleVerdictPath,
          "--json",
        ],
        { cwd: repo, ledgerPath, allowVerdictInjection: true },
      );
      expect(l1Dec.output.data?.["decision"]).toBe("DECIDE");
      expect(String(l1Dec.output.data?.["rollback_plan"] ?? "").length).toBeGreaterThan(0);

      const ketchupRes = await runCli(["ketchup", "--json"], { cwd: repo, ledgerPath });
      expect(ketchupRes.exitCode).toBe(0);
      expect(validateKetchupBrief(ketchupRes.output.data).ok).toBe(true);

      const trailRes = await runCli(["trail", "--json"], { cwd: repo, ledgerPath });
      expect(trailRes.exitCode).toBe(0);
      expect(String(trailRes.output.data?.["tsv"])).toContain("at\tphase\tdecision");

      const runId = String(submitRes.output.data?.["runId"]);
      const showRes = await runCli(["show", runId, "--open", "--json"], { cwd: repo, ledgerPath });
      expect(showRes.exitCode).toBe(0);
      expect(existsSync(String(showRes.output.data?.["exportedPath"]))).toBe(true);

      const rotRes = await runCli(["key", "rotate", "--json"], { cwd: repo, ledgerPath });
      expect(rotRes.exitCode).toBe(0);
      expect(rotRes.output.data?.["previousKeyRetainedFor24h"]).toBe(true);

      await runCli(["self", "pin", "0.1.0", "--json"], { cwd: repo, ledgerPath });
      await runCli(["self", "pin", "0.2.0", "--json"], { cwd: repo, ledgerPath });
      const rbRes = await runCli(["self", "rollback", "--json"], { cwd: repo, ledgerPath });
      expect(rbRes.output.data?.["activeVersion"]).toBe("0.1.0");
    } finally {
      if (prevConfigDir === undefined) delete process.env["OWLGATE_CONFIG_DIR"];
      else process.env["OWLGATE_CONFIG_DIR"] = prevConfigDir;
      if (prevStateDir === undefined) delete process.env["OWLGATE_STATE_DIR"];
      else process.env["OWLGATE_STATE_DIR"] = prevStateDir;
      rmSync(root, { recursive: true, force: true });
    }
  },
  30_000,
  );
});
