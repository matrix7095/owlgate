import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SqliteV1Store } from "../../src/adapters/sqlite/store.js";
import { CLI_VERSION, formatCliStdout, runCli } from "../../src/apps/cli/index.js";
import type { OwlGatePolicy } from "../../src/contracts/index.js";
import { validateOracleConclusionSemantics } from "../../src/kernel/oracle-roles.js";
import { pickOracleModel } from "../../src/kernel/policy.js";
import type { CommitStatusInput, ForgePort } from "../../src/ports/forge.js";
import type { OrcaPort, OrcaSendMessageRequest, OrcaWorkerStartRequest } from "../../src/ports/orca.js";

function initRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), "owlgate-phase5-repo-"));
  execFileSync("git", ["init", "-b", "main"], { cwd: dir, stdio: "ignore" });
  execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: dir });
  execFileSync("git", ["config", "user.name", "Test"], { cwd: dir });
  writeFileSync(join(dir, "app.ts"), "export const v = 1;\n", "utf8");
  execFileSync("git", ["add", "."], { cwd: dir });
  execFileSync("git", ["commit", "-m", "init"], { cwd: dir, stdio: "ignore" });
  execFileSync("git", ["checkout", "-b", "feat/oracle"], { cwd: dir, stdio: "ignore" });
  writeFileSync(join(dir, "app.ts"), "export const v = 2;\n", "utf8");
  execFileSync("git", ["add", "."], { cwd: dir });
  execFileSync("git", ["commit", "-m", "change"], { cwd: dir, stdio: "ignore" });
  return dir;
}

function extractConclusionPath(specPath: string): string {
  const text = readFileSync(specPath, "utf8");
  const m = /conclusion_path:\s*`([^`]+)`/.exec(text);
  if (!m?.[1]) throw new Error("conclusion_path missing in spec");
  return m[1];
}

describe("Phase 5: Pure Oracle selection & semantic conclusion validation", () => {
  it("picks Oracle model without excluding same-family and rejects DECIDE missing rollback_plan", () => {
    const policy: OwlGatePolicy = {
      version: 1,
      roles: {
        oracle: [
          { agent: "claude", model: "claude-opus-5-5", effort: "xhigh" },
          { agent: "codex", model: "gpt-6.2-astra", effort: "xhigh" },
        ],
        reviewer: [{ agent: "codex", model: "gpt-6.2-astra", effort: "high" }],
      },
      rules: [{ default: null, then: { action: "review" } }],
    };

    // Even when only claude is available (same family as claude author), Oracle picks it directly
    const pick = pickOracleModel(policy, [
      { agent: "claude", model: "claude-opus-5-5", family: "claude" },
    ]);
    expect(pick).toEqual({
      agent: "claude",
      model: "claude-opus-5-5",
      effort: "xhigh",
      family: "claude",
      crossFamily: null,
    });

    // DECIDE without rollback_plan -> format error
    const missingRb = validateOracleConclusionSemantics(
      { kind: "decide", result: "DECIDE", option_id: "opt_a", rollback_plan: "   " },
      { kind: "decide", validOptionIds: ["opt_a", "opt_b"] },
    );
    expect(missingRb.ok).toBe(false);
    if (!missingRb.ok) {
      expect(missingRb.errors.join(" ")).toContain("rollback_plan");
    }

    // DECIDE with invalid option_id -> format error
    const badOpt = validateOracleConclusionSemantics(
      { kind: "decide", result: "DECIDE", option_id: "opt_z", rollback_plan: "revert commit" },
      { kind: "decide", validOptionIds: ["opt_a", "opt_b"] },
    );
    expect(badOpt.ok).toBe(false);

    // Valid DECIDE
    const validDecide = validateOracleConclusionSemantics(
      { kind: "decide", result: "DECIDE", option_id: "opt_b", rollback_plan: "git revert HEAD" },
      { kind: "decide", validOptionIds: ["opt_a", "opt_b"] },
    );
    expect(validDecide.ok).toBe(true);

    // Arbitrate missing a ruling for open finding -> format error
    const missingRuling = validateOracleConclusionSemantics(
      {
        kind: "arbitrate",
        result: "RULED",
        rulings: [{ finding_id: "F1", ruling: "overruled", reason: "ok" }],
      },
      { kind: "arbitrate", openFindingIds: ["F1", "F2"] },
    );
    expect(missingRuling.ok).toBe(false);
  });
});

describe("Phase 5: Oracle CLI (`plan`, `decide`, `arbitrate`, `dispute`, `presence`, auto-arbitration)", () => {
  it("runs plan (with hash + Reviewer spec attachment), presence/decide (online vs resting + rollback retry + <2 options), dispute handoff, and arbitration (all-overruled -> success & 2nd upheld -> human)", async () => {
    const repo = initRepo();
    const stateDir = mkdtempSync(join(tmpdir(), "owlgate-phase5-state-"));
    const dbPath = join(stateDir, "owlgate.v1.sqlite");
    const statuses: CommitStatusInput[] = [];
    const sentMessages: OrcaSendMessageRequest[] = [];
    const startCalls: OrcaWorkerStartRequest[] = [];
    let decideAttempt = 0;
    let nextOracleMode: "plan_approve" | "decide_bad_then_good" | "arb_overrule" | "arb_uphold" = "plan_approve";
    let reviewSpecSeen = "";

    const fakeForge: ForgePort = {
      kind: "github",
      setCommitStatus: async (s) => {
        statuses.push(s);
        return { ok: true };
      },
      getCommitStatus: async () => null,
      requireStatus: async () => ({ configured: true, manualSteps: [] }),
      getPullRequest: async () => null,
    };

    const fakeOrca: Partial<OrcaPort> = {
      listInstalledAgents: async () => [
        { id: "claude", name: "Claude" },
        { id: "codex", name: "Codex" },
      ],
      listModels: async (a) =>
        a === "claude"
          ? [{ agent: "claude", model: "claude-opus-5-5", family: "claude" }]
          : [{ agent: "codex", model: "gpt-6.2-astra", family: "openai" }],
      listAgents: async () => [{ agent: "claude", state: "working" }],
      showTerminal: async (h) => ({ handle: h, status: "running" }),
      closeTerminal: async (h) => ({ ok: true, handle: h }),
      sendMessage: async (req) => {
        sentMessages.push(req);
        return { ok: true, messageId: "msg_handoff_1" };
      },
      workerStart: async (req) => {
        startCalls.push(req);
        const specText = readFileSync(req.specPath, "utf8");
        const conclusionPath = extractConclusionPath(req.specPath);
        const curHead = execFileSync("git", ["rev-parse", "HEAD"], { cwd: repo, encoding: "utf8" }).trim();

        if (specText.includes("Review Task Metadata")) {
          reviewSpecSeen = specText;
          // Reviewer returns BLOCK so auto-arbitration can trigger
          writeFileSync(
            conclusionPath,
            JSON.stringify({
              verdict: "BLOCK",
              head_sha: curHead,
              summary: "Blocker found",
              findings: [
                {
                  id: "F1",
                  severity: "blocker",
                  file: "app.ts",
                  line: 1,
                  claim: "Suspected bug",
                  evidence: "Line 1",
                  repro: null,
                  acceptance_criteria: "Fix suspected bug in app.ts and add a regression test.",
                  prior_id: null,
                },
              ],
              resolved_prior_ids: [],
            }),
            "utf8",
          );
        } else if (nextOracleMode === "plan_approve") {
          writeFileSync(
            conclusionPath,
            JSON.stringify({ kind: "plan", result: "APPROVE", points: ["Looks solid"] }),
            "utf8",
          );
        } else if (nextOracleMode === "decide_bad_then_good") {
          decideAttempt += 1;
          if (decideAttempt === 1) {
            // Missing rollback_plan on attempt 1 -> triggers retry
            writeFileSync(
              conclusionPath,
              JSON.stringify({ kind: "decide", result: "DECIDE", option_id: "opt_a", rollback_plan: "" }),
              "utf8",
            );
          } else {
            writeFileSync(
              conclusionPath,
              JSON.stringify({
                kind: "decide",
                result: "DECIDE",
                option_id: "opt_a",
                rollback_plan: "Revert commit and restore config",
              }),
              "utf8",
            );
          }
        } else if (nextOracleMode === "arb_overrule") {
          writeFileSync(
            conclusionPath,
            JSON.stringify({
              kind: "arbitrate",
              result: "RULED",
              rulings: [{ finding_id: "F1", ruling: "overruled", reason: "False positive" }],
            }),
            "utf8",
          );
        } else if (nextOracleMode === "arb_uphold") {
          writeFileSync(
            conclusionPath,
            JSON.stringify({
              kind: "arbitrate",
              result: "RULED",
              rulings: [{ finding_id: "F1", ruling: "upheld", reason: "Genuine bug" }],
            }),
            "utf8",
          );
        }

        return {
          status: "ready",
          recoverableStartUnknown: false,
          runId: req.runId ?? `run_${startCalls.length}`,
          taskId: `task_${startCalls.length}`,
          dispatchId: `ctx_${startCalls.length}`,
          terminal: req.terminal ?? `term_${startCalls.length}`,
          state: "ready",
          keptOpen: true,
          notes: ["ready"],
        };
      },
      workerRead: async (req) => ({
        ok: true,
        dispatchId: req.dispatchId,
        workerState: "succeeded",
        dispatchState: "completed",
        activity: "done",
        outcome: "succeeded",
        attention: [],
      }),
    };

    const ctx = {
      cwd: repo,
      env: {},
      v1DbPath: dbPath,
      stateDir,
      pollIntervalMs: 5,
      orca: fakeOrca,
      forge: fakeForge,
    };

    try {
      // 1. `oracle plan` prefers cross-family model (codex for claude author), stores plan_hash
      const planFile = join(stateDir, "plan.md");
      writeFileSync(planFile, "# Plan\nShip safely.\n", "utf8");
      const planRes = await runCli(["oracle", "plan", planFile, "--json"], ctx);
      expect(planRes.exitCode).toBe(0);
      expect(planRes.output.data).toEqual(
        expect.objectContaining({
          result: "APPROVE",
          agent: "codex",
          model: "gpt-6.2-astra",
          crossFamily: true,
          planPath: planFile,
        }),
      );
      expect(String(planRes.output.data?.["planHash"])).toMatch(/^[0-9a-f]{64}$/);

      // 2. `oracle decide` rejects < 2 options (exit 2)
      const oneOptFile = join(stateDir, "one-opt.json");
      writeFileSync(oneOptFile, JSON.stringify({ question: "Pick", options: [{ id: "only" }] }), "utf8");
      const oneOptRes = await runCli(["oracle", "decide", oneOptFile, "--json"], ctx);
      expect(oneOptRes.exitCode).toBe(2);

      // 3. `presence online` -> `oracle decide` returns ask_human WITHOUT dispatching Oracle
      const twoOptFile = join(stateDir, "two-opts.json");
      writeFileSync(
        twoOptFile,
        JSON.stringify({
          question: "Choose serializer",
          options: [
            { id: "opt_a", label: "JSON" },
            { id: "opt_b", label: "YAML" },
          ],
        }),
        "utf8",
      );
      const startsBeforeOnline = startCalls.length;
      const onlineDecide = await runCli(["oracle", "decide", twoOptFile, "--json"], ctx);
      expect(onlineDecide.exitCode).toBe(3);
      expect(onlineDecide.output.data?.["result"]).toBe("ask_human");
      expect(startCalls.length).toBe(startsBeforeOnline);

      // 4. `presence resting` -> `oracle decide` retries once when rollback_plan missing, then succeeds
      const setRest = await runCli(["presence", "resting", "--json"], ctx);
      expect(setRest.exitCode).toBe(0);
      nextOracleMode = "decide_bad_then_good";
      const restDecide = await runCli(["oracle", "decide", twoOptFile, "--json"], ctx);
      expect(restDecide.exitCode).toBe(0);
      expect(decideAttempt).toBe(2);
      expect(restDecide.output.data).toEqual(
        expect.objectContaining({
          result: "DECIDE",
          option_id: "opt_a",
          rollback_plan: "Revert commit and restore config",
          crossFamily: true,
        }),
      );

      // 5. Auto-arbitration in `owlgate review` when `arbitrate_after: 1` (all overruled -> PASS + forge success!)
      mkdirSync(join(repo, ".owlgate"), { recursive: true });
      writeFileSync(
        join(repo, ".owlgate", "policy.yaml"),
        [
          "version: 1",
          "enforce: true",
          "roles:",
          "  oracle: [{ agent: claude, model: claude-opus-5-5, effort: xhigh }]",
          "  reviewer: [{ agent: codex, model: gpt-6.2-astra, effort: high }]",
          "review:",
          "  arbitrate_after: 1",
          "  max_rounds: 6",
          "rules:",
          "  - when: { risk: L2 }",
          "    then: { action: human }",
          "  - default:",
          "    then: { action: review }",
        ].join("\n"),
        "utf8",
      );
      execFileSync("git", ["add", ".owlgate/policy.yaml"], { cwd: repo });
      execFileSync("git", ["commit", "-m", "add policy with arbitrate_after=1"], { cwd: repo, stdio: "ignore" });

      nextOracleMode = "arb_overrule";
      const revAutoPass = await runCli(["review", "--json"], ctx);
      expect(revAutoPass.exitCode).toBe(0);
      expect(revAutoPass.output.data?.["overruledByOracle"]).toBe(true);
      expect(reviewSpecSeen).toContain(planFile); // Approved plan attached to Reviewer spec!
      expect(statuses.some((s) => s.state === "success" && s.description.includes("经 Oracle 仲裁通过"))).toBe(true);

      // 6. `dispute` forwards handoff to alive reviewer terminal & 2nd upheld arbitration escalates to human (exit 3)
      writeFileSync(join(repo, "app.ts"), "export const v = 3;\n", "utf8");
      execFileSync("git", ["add", "."], { cwd: repo });
      execFileSync("git", ["commit", "-m", "trigger upheld arb"], { cwd: repo, stdio: "ignore" });
      nextOracleMode = "arb_uphold";
      const revUpheld1 = await runCli(["review"], ctx);
      expect(revUpheld1.exitCode).toBe(1);
      expect(formatCliStdout(revUpheld1).trim().split("\n").at(-1)).toBe(
        'owlgate review --skip --reason "<原因>"',
      );
      const revCaseId = String(revUpheld1.output.data?.["caseId"]);

      // Dispute finding F1 -> sends handoff to alive reviewer terminal & triggers 2nd arbitration -> human (exit 3)
      const disputeRes = await runCli(
        ["dispute", revCaseId, "F1", "--reason", "Intentional behavior", "--arbitrate", "--json"],
        ctx,
      );
      expect(sentMessages.some((m) => m.type === "handoff" && m.body.includes("Intentional behavior"))).toBe(true);
      expect(disputeRes.exitCode).toBe(3);

      const verifyStore = new SqliteV1Store(dbPath);
      try {
        expect(verifyStore.getCase(revCaseId)?.status).toBe("human");
        expect(verifyStore.getFinding(revCaseId, "F1")?.dispute).toBe("Intentional behavior");
        const planCases = verifyStore.listCases({ role: "oracle", kind: "plan" });
        const decideCases = verifyStore.listCases({ role: "oracle", kind: "decide" });
        const arbCases = verifyStore.listCases({ role: "oracle", kind: "arbitrate" });
        for (const oc of [...planCases, ...decideCases, ...arbCases]) {
          const rd = verifyStore.getRound(oc.caseId, 1);
          expect(rd?.cliVersion).toBe(CLI_VERSION);
          expect(rd?.promptHash).toMatch(/^[0-9a-f]{12}$/);
        }
      } finally {
        verifyStore.close();
      }
    } finally {
      rmSync(repo, { recursive: true, force: true });
      rmSync(stateDir, { recursive: true, force: true });
    }
  });
});
