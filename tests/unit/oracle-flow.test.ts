import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SqliteV1Store } from "../../src/adapters/sqlite/store.js";
import { CLI_VERSION, formatCliStdout, runCli } from "../../src/apps/cli/index.js";
import type { OwlGatePolicy } from "../../src/contracts/index.js";
import {
  computePlanSectionDiff,
  enforcePlanConvergenceFreeze,
  hydratePriorPlanBlockerAcceptanceCriteria,
  parsePlanMarkdownSections,
  validateOracleConclusionSemantics,
} from "../../src/kernel/oracle-roles.js";
import { pickOracleModel, resolveOracleConfig } from "../../src/kernel/policy.js";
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

    const globalPolicyPath = join(stateDir, "global-policy.yaml");
    const ctx = {
      cwd: repo,
      env: { OWLGATE_GLOBAL_POLICY_PATH: globalPolicyPath },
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

describe("Bounded assistive oracle plan convergence & soft-landing", () => {
  it("validates structured plan findings, hydrates prior acceptance_criteria, and enforces fail-closed R2+ section freeze", () => {
    // REVISE without blocker rejected
    const reviseNoBlocker = validateOracleConclusionSemantics(
      {
        kind: "plan",
        result: "REVISE",
        findings: [
          {
            id: "P1",
            severity: "major",
            section: "3. Design",
            claim: "Minor polish",
            acceptance_criteria: null,
            prior_id: null,
          },
        ],
        resolved_prior_ids: [],
      },
      { kind: "plan", requireStructuredFindings: true },
    );
    expect(reviseNoBlocker.ok).toBe(false);

    // APPROVE with blocker rejected
    const approveWithBlocker = validateOracleConclusionSemantics(
      {
        kind: "plan",
        result: "APPROVE",
        findings: [
          {
            id: "P1",
            severity: "blocker",
            section: "3. Design",
            claim: "Missing invariant",
            acceptance_criteria: "Add invariant",
            prior_id: null,
          },
        ],
        resolved_prior_ids: [],
      },
      { kind: "plan", requireStructuredFindings: true },
    );
    expect(approveWithBlocker.ok).toBe(false);

    // Legacy REVISE without findings rejected when requireStructuredFindings=true
    const legacyRevise = validateOracleConclusionSemantics(
      { kind: "plan", result: "REVISE", points: ["Fix this"] },
      { kind: "plan", requireStructuredFindings: true },
    );
    expect(legacyRevise.ok).toBe(false);

    // Legacy APPROVE with points remains valid
    const legacyApprove = validateOracleConclusionSemantics(
      { kind: "plan", result: "APPROVE", points: ["Looks good"] },
      { kind: "plan", requireStructuredFindings: true },
    );
    expect(legacyApprove.ok).toBe(true);

    // Hydrate prior blocker acceptance_criteria before semantic validation
    const hydrated = hydratePriorPlanBlockerAcceptanceCriteria(
      {
        kind: "plan",
        result: "REVISE",
        findings: [
          {
            id: "P1",
            severity: "blocker",
            section: "3. Design",
            claim: "Still unresolved",
            acceptance_criteria: null,
            prior_id: "P1",
          },
        ],
        resolved_prior_ids: [],
      },
      [
        {
          id: "P1",
          severity: "blocker",
          section: "3. Design",
          claim: "Original blocker",
          acceptanceCriteria: "Document schema migration and add test.",
        },
      ],
    );
    const hydratedValid = validateOracleConclusionSemantics(hydrated, {
      kind: "plan",
      requireStructuredFindings: true,
    });
    expect(hydratedValid.ok).toBe(true);

    // Markdown section parser ignores # inside fenced code blocks
    const prevPlan = [
      "# Feature Plan",
      "## 1. Overview",
      "Initial overview.",
      "```bash",
      "# not a heading",
      "echo ok",
      "```",
      "## 2. Architecture",
      "Old architecture detail.",
      "## 3. Verification",
      "Run unit tests.",
    ].join("\n");
    const currPlan = [
      "# Feature Plan",
      "## 1. Overview",
      "Initial overview.",
      "```bash",
      "# not a heading",
      "echo ok",
      "```",
      "## 2. Architecture",
      "Updated architecture detail with safe fallback.",
      "## 3. Verification",
      "Run unit tests.",
    ].join("\n");
    const parsedSecs = parsePlanMarkdownSections(currPlan);
    expect(parsedSecs.some((s) => s.heading.includes("not a heading"))).toBe(false);

    const diff = computePlanSectionDiff(prevPlan, currPlan);
    expect(diff.hasChanges).toBe(true);
    expect(diff.hasStructuredHeadings).toBe(true);
    expect(diff.changedSectionNames).toEqual(["2. Architecture"]);

    // R2 new blocker on known unchanged section ("3. Verification") -> downgraded -> flips REVISE to APPROVE
    const frozenUntouched = enforcePlanConvergenceFreeze(
      {
        kind: "plan",
        result: "REVISE",
        findings: [
          {
            id: "P9",
            severity: "blocker",
            section: "3. Verification",
            claim: "Add fuzz testing",
            acceptance_criteria: "Add fuzz harness",
            prior_id: null,
          },
        ],
        resolved_prior_ids: ["P1"],
      },
      {
        round: 2,
        planDiff: diff,
        priorOpenBlockers: [
          {
            id: "P1",
            severity: "blocker",
            section: "2. Architecture",
            claim: "Add fallback",
            acceptanceCriteria: "Document fallback in 2. Architecture",
          },
        ],
        priorNonBlockers: [],
        reservedFindingIds: new Set(["P1"]),
      },
    );
    expect(frozenUntouched.downgraded).toEqual([{ id: "P9", reason: "untouched_section" }]);
    expect(frozenUntouched.conclusion.result).toBe("APPROVE");
    expect(frozenUntouched.conclusion.findings?.[0]?.severity).toBe("major");

    // Fail-closed: unknown/paraphrased section label keeps blocker!
    const frozenUnknownSec = enforcePlanConvergenceFreeze(
      {
        kind: "plan",
        result: "REVISE",
        findings: [
          {
            id: "P10",
            severity: "blocker",
            section: "Fallback Mechanics (paraphrased)",
            claim: "New regression in fallback",
            acceptance_criteria: "Fix fallback regression",
            prior_id: null,
          },
        ],
        resolved_prior_ids: ["P1"],
      },
      {
        round: 2,
        planDiff: diff,
        priorOpenBlockers: [
          { id: "P1", severity: "blocker", section: "2. Architecture", claim: "Add fallback", acceptanceCriteria: "Done" },
        ],
        priorNonBlockers: [],
        reservedFindingIds: new Set(["P1"]),
      },
    );
    expect(frozenUnknownSec.downgraded).toEqual([]);
    expect(frozenUnknownSec.conclusion.result).toBe("REVISE");

    // Promoted prior non-blocker in unchanged section downgraded; in changed section preserved & re-keyed
    const frozenPromoUnchanged = enforcePlanConvergenceFreeze(
      {
        kind: "plan",
        result: "REVISE",
        findings: [
          {
            id: "P2",
            severity: "blocker",
            section: "1. Overview",
            claim: "Expand overview",
            acceptance_criteria: "Rewrite overview",
            prior_id: "P2",
          },
        ],
        resolved_prior_ids: ["P1"],
      },
      {
        round: 2,
        planDiff: diff,
        priorOpenBlockers: [
          { id: "P1", severity: "blocker", section: "2. Architecture", claim: "Add fallback", acceptanceCriteria: "Done" },
        ],
        priorNonBlockers: [{ id: "P2", severity: "minor", section: "1. Overview", claim: "Expand overview" }],
        reservedFindingIds: new Set(["P1", "P2"]),
      },
    );
    expect(frozenPromoUnchanged.downgraded).toEqual([{ id: "P2", reason: "promoted_non_blocker" }]);
    expect(frozenPromoUnchanged.conclusion.result).toBe("APPROVE");

    const frozenPromoChanged = enforcePlanConvergenceFreeze(
      {
        kind: "plan",
        result: "REVISE",
        findings: [
          {
            id: "P3",
            severity: "blocker",
            section: "2. Architecture",
            claim: "Fallback broke invariant",
            acceptance_criteria: "Restore invariant in 2. Architecture",
            prior_id: "P3",
          },
        ],
        resolved_prior_ids: ["P1"],
      },
      {
        round: 2,
        planDiff: diff,
        priorOpenBlockers: [
          { id: "P1", severity: "blocker", section: "2. Architecture", claim: "Add fallback", acceptanceCriteria: "Done" },
        ],
        priorNonBlockers: [{ id: "P3", severity: "minor", section: "2. Architecture", claim: "Watch invariant" }],
        reservedFindingIds: new Set(["P1", "P3"]),
      },
    );
    expect(frozenPromoChanged.downgraded).toEqual([]);
    expect(frozenPromoChanged.rekeyedIds).toEqual([{ from: "P3", to: "P3-r2" }]);
    expect(frozenPromoChanged.conclusion.result).toBe("REVISE");

    // Unresolved prior blocker restored if downgrades leave zero blockers
    const frozenRestoredPrior = enforcePlanConvergenceFreeze(
      {
        kind: "plan",
        result: "REVISE",
        findings: [
          {
            id: "P9",
            severity: "blocker",
            section: "3. Verification",
            claim: "Unrelated nit",
            acceptance_criteria: "Do nit",
            prior_id: null,
          },
        ],
        resolved_prior_ids: [],
      },
      {
        round: 2,
        planDiff: diff,
        priorOpenBlockers: [
          { id: "P1", severity: "blocker", section: "2. Architecture", claim: "Add fallback", acceptanceCriteria: "Document fallback" },
        ],
        priorNonBlockers: [],
        reservedFindingIds: new Set(["P1"]),
      },
    );
    expect(frozenRestoredPrior.conclusion.result).toBe("REVISE");
    expect(frozenRestoredPrior.conclusion.findings?.some((f) => f.id === "P1" && f.severity === "blocker")).toBe(true);
  });

  it("reuses plan case across rounds, blocks unchanged resubmissions, recovers R2 failures, soft-lands at plan_max_rounds, and forwards watchpoints to review", async () => {
    const repo = initRepo();
    const stateDir = mkdtempSync(join(tmpdir(), "owlgate-plan-conv-state-"));
    const dbPath = join(stateDir, "owlgate.v1.sqlite");
    const startCalls: OrcaWorkerStartRequest[] = [];
    const specsSeen: string[] = [];
    let nextMode:
      | "r1_revise"
      | "dispatch_fail"
      | "r2_still_blocked"
      | "r2_clean_approve"
      | "review_pass" = "r1_revise";

    const fakeForge: ForgePort = {
      kind: "github",
      setCommitStatus: async () => ({ ok: true }),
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
      workerStart: async (req) => {
        startCalls.push(req);
        const specText = readFileSync(req.specPath, "utf8");
        specsSeen.push(specText);
        if (nextMode === "dispatch_fail") {
          return {
            status: "failed",
            recoverableStartUnknown: false,
            errorMessage: "Simulated dispatch error",
            notes: ["failed"],
          };
        }
        const conclusionPath = extractConclusionPath(req.specPath);
        const curHead = execFileSync("git", ["rev-parse", "HEAD"], { cwd: repo, encoding: "utf8" }).trim();
        if (nextMode === "review_pass") {
          writeFileSync(
            conclusionPath,
            JSON.stringify({
              verdict: "PASS",
              head_sha: curHead,
              summary: "All watchpoints checked and clean",
              findings: [],
              resolved_prior_ids: [],
            }),
            "utf8",
          );
        } else if (nextMode === "r1_revise") {
          writeFileSync(
            conclusionPath,
            JSON.stringify({
              kind: "plan",
              result: "REVISE",
              findings: [
                {
                  id: "P1",
                  severity: "blocker",
                  section: "2. Architecture",
                  claim: "Specify rollback path for migration",
                  acceptance_criteria: "Document exact rollback steps in 2. Architecture",
                  prior_id: null,
                },
                {
                  id: "P2",
                  severity: "minor",
                  section: "1. Overview",
                  claim: "Shorten intro wording",
                  acceptance_criteria: null,
                  prior_id: null,
                },
              ],
              resolved_prior_ids: [],
            }),
            "utf8",
          );
        } else if (nextMode === "r2_still_blocked") {
          writeFileSync(
            conclusionPath,
            JSON.stringify({
              kind: "plan",
              result: "REVISE",
              findings: [
                {
                  id: "P1",
                  severity: "blocker",
                  section: "2. Architecture",
                  claim: "Rollback path still assumes clean disk",
                  acceptance_criteria: null,
                  prior_id: "P1",
                },
              ],
              resolved_prior_ids: [],
            }),
            "utf8",
          );
        } else if (nextMode === "r2_clean_approve") {
          writeFileSync(
            conclusionPath,
            JSON.stringify({
              kind: "plan",
              result: "APPROVE",
              findings: [],
              resolved_prior_ids: ["P1"],
            }),
            "utf8",
          );
        }
        return {
          status: "ready",
          recoverableStartUnknown: false,
          runId: `run_${startCalls.length}`,
          taskId: `task_${startCalls.length}`,
          dispatchId: `disp_${startCalls.length}`,
          terminal: `term_${startCalls.length}`,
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

    const globalPolicyPath = join(stateDir, "global-policy.yaml");
    const ctx = {
      cwd: repo,
      env: { OWLGATE_GLOBAL_POLICY_PATH: globalPolicyPath },
      v1DbPath: dbPath,
      stateDir,
      pollIntervalMs: 5,
      orca: fakeOrca,
      forge: fakeForge,
    };

    try {
      const planFile = join(stateDir, "plan-conv.md");
      writeFileSync(
        planFile,
        "# Plan\n## 1. Overview\nIntro.\n## 2. Architecture\nMigrate state.\n",
        "utf8",
      );

      // Default plan_max_rounds is 2: Round 1 returns REVISE (exit 1)
      const r1 = await runCli(["oracle", "plan", planFile, "--json"], ctx);
      expect(r1.exitCode).toBe(1);
      expect(r1.output.data).toEqual(
        expect.objectContaining({
          result: "REVISE",
          round: 1,
          planMaxRounds: 2,
          softLanded: false,
        }),
      );
      const caseId = String(r1.output.data?.["caseId"]);
      const r1RetryReq = startCalls[0]?.retryRequestId;

      // Unchanged resubmission without --note -> exit 2 (UNCHANGED_PLAN), no worker dispatch
      const unchanged = await runCli(["oracle", "plan", planFile, "--json"], ctx);
      expect(unchanged.exitCode).toBe(2);
      expect(unchanged.output.error?.code).toBe("UNCHANGED_PLAN");
      expect(startCalls.length).toBe(1);

      // Simulate R2 dispatch failure -> case stays status='revise', round=1 so next run resumes R2!
      writeFileSync(
        planFile,
        "# Plan\n## 1. Overview\nIntro.\n## 2. Architecture\nMigrate state with backup.\n",
        "utf8",
      );
      nextMode = "dispatch_fail";
      const r2Fail = await runCli(["oracle", "plan", planFile, "--json"], ctx);
      expect(r2Fail.exitCode).toBe(10);
      const midStore = new SqliteV1Store(dbPath);
      try {
        expect(midStore.getCase(caseId)?.status).toBe("revise");
        expect(midStore.getCase(caseId)?.round).toBe(1);
      } finally {
        midStore.close();
      }

      // Resume R2 with --note; Oracle still returns REVISE (with omitted acceptance_criteria hydrated!)
      // At round 2/2 -> auto soft-lands as APPROVE (exit 0), distinct retryRequestId, round-2 dir!
      nextMode = "r2_still_blocked";
      const r2Soft = await runCli(
        ["oracle", "plan", planFile, "--note", "Disk failure is accepted as non-goal.", "--json"],
        ctx,
      );
      expect(r2Soft.exitCode).toBe(0);
      expect(r2Soft.output.data).toEqual(
        expect.objectContaining({
          caseId,
          round: 2,
          planMaxRounds: 2,
          result: "APPROVE",
          rawResult: "REVISE",
          softLanded: true,
          advisoryWatchpointIds: ["P1"],
        }),
      );
      const r2Start = startCalls[startCalls.length - 1]!;
      expect(r2Start.retryRequestId).not.toBe(r1RetryReq);
      expect(r2Start.specPath).toContain("round-2");
      const r2Spec = specsSeen[specsSeen.length - 1]!;
      expect(r2Spec).toContain("Re-Review Mode (Round 2 of 2");
      expect(r2Spec).toContain("Plan Diff Since Previous Round");
      expect(r2Spec).toContain("Disk failure is accepted as non-goal.");

      // Downstream `owlgate review` attaches both approvedPlanPath and non-binding watchpoints!
      nextMode = "review_pass";
      const rev = await runCli(["review", "--json"], ctx);
      expect(rev.exitCode).toBe(0);
      const reviewSpec = specsSeen[specsSeen.length - 1]!;
      expect(reviewSpec).toContain("Plan Advisory Watchpoints (Non-Binding)");
      expect(reviewSpec).toContain("[P1]");

      // `owlgate report` exposes round & softLanded telemetry
      const rep = await runCli(["report", "--since", "2020-01-01T00:00:00Z", "--json"], ctx);
      expect(rep.exitCode).toBe(0);
      const oracleItems = (rep.output.data?.["oracleItems"] as Array<Record<string, unknown>>) ?? [];
      expect(oracleItems.some((item) => item["caseId"] === caseId && item["round"] === 2 && item["softLanded"] === true)).toBe(true);

      // Single-pass pure advisory mode (`oracle.plan_max_rounds: 1`) immediately soft-lands on R1
      const setOne = await runCli(["config", "set", "oracle.plan_max_rounds", "1", "--scope", "repo", "--json"], ctx);
      expect(setOne.exitCode).toBe(0);
      expect(resolveOracleConfig(setOne.output.data?.["policy"] as OwlGatePolicy).plan_max_rounds).toBe(1);
      const planFile2 = join(stateDir, "plan-single.md");
      writeFileSync(planFile2, "# Single\n## 1. Scope\nFast.\n", "utf8");
      nextMode = "r1_revise";
      const singleRes = await runCli(["oracle", "plan", planFile2, "--json"], ctx);
      expect(singleRes.exitCode).toBe(0);
      expect(singleRes.output.data).toEqual(
        expect.objectContaining({
          round: 1,
          planMaxRounds: 1,
          result: "APPROVE",
          softLanded: true,
          advisoryWatchpointIds: ["P1"],
        }),
      );

      // Clean R2 APPROVE resolves all prior blockers so zero watchpoints leak
      await runCli(["config", "set", "oracle.plan_max_rounds", "2", "--scope", "repo", "--json"], ctx);
      const planFile3 = join(stateDir, "plan-clean.md");
      writeFileSync(planFile3, "# Clean\n## 1. Scope\nV1.\n## 2. Architecture\nV1.\n", "utf8");
      nextMode = "r1_revise";
      const c1 = await runCli(["oracle", "plan", planFile3, "--json"], ctx);
      expect(c1.exitCode).toBe(1);
      const c3Id = String(c1.output.data?.["caseId"]);
      writeFileSync(planFile3, "# Clean\n## 1. Scope\nV1.\n## 2. Architecture\nV2 with rollback.\n", "utf8");
      nextMode = "r2_clean_approve";
      const c2 = await runCli(["oracle", "plan", planFile3, "--json"], ctx);
      expect(c2.exitCode).toBe(0);
      expect(c2.output.data).toEqual(
        expect.objectContaining({
          caseId: c3Id,
          round: 2,
          result: "APPROVE",
          softLanded: false,
          advisoryWatchpointIds: [],
        }),
      );
      const endStore = new SqliteV1Store(dbPath);
      try {
        const openBlockers = endStore
          .listFindings(c3Id, "open")
          .filter((f) => f.severity === "blocker");
        expect(openBlockers).toEqual([]);
      } finally {
        endStore.close();
      }
    } finally {
      rmSync(repo, { recursive: true, force: true });
      rmSync(stateDir, { recursive: true, force: true });
    }
  });

  it("F1-F4 regressions: fresh retryRequestId after exhausted R2 failure, legacy points-only REVISE fallback, duplicate finding ID rejection + retry, and capped vs clean report rendering", async () => {
    // F3 pure validator check: duplicate finding IDs (blocker + minor) rejected
    const dupCheck = validateOracleConclusionSemantics(
      {
        kind: "plan",
        result: "REVISE",
        findings: [
          {
            id: "P1",
            severity: "blocker",
            section: "2. Architecture",
            claim: "Missing rollback",
            acceptance_criteria: "Document rollback",
            prior_id: null,
          },
          {
            id: "P1",
            severity: "minor",
            section: "1. Overview",
            claim: "Typo",
            acceptance_criteria: null,
            prior_id: null,
          },
        ],
        resolved_prior_ids: [],
      },
      { kind: "plan", requireStructuredFindings: true },
    );
    expect(dupCheck.ok).toBe(false);
    if (!dupCheck.ok) {
      expect(dupCheck.errors.join(" ")).toContain('duplicate finding id "P1"');
    }

    const repo = initRepo();
    const stateDir = mkdtempSync(join(tmpdir(), "owlgate-f1-f4-state-"));
    const dbPath = join(stateDir, "owlgate.v1.sqlite");
    const receiptCache = new Map<
      string,
      { runId: string; taskId: string; dispatchId: string; terminal: string }
    >();
    const specsSeen: string[] = [];
    const dispatchIdsByMode: Record<string, string[]> = {};
    let mode:
      | "f1_r1_revise"
      | "f1_r2_invalid_twice"
      | "f1_r2_approve"
      | "f2_full_approve"
      | "f3_dup_then_unique"
      | "f3_review_pass" = "f1_r1_revise";
    let dupAttempt = 0;

    const fakeForge: ForgePort = {
      kind: "github",
      setCommitStatus: async () => ({ ok: true }),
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
      workerStart: async (req) => {
        const key = req.retryRequestId ?? `no-key-${receiptCache.size}`;
        const cached = receiptCache.get(key);
        if (cached) {
          // Simulate Orca replaying an already-finished dispatch without executing a new worker turn
          return {
            status: "ready",
            recoverableStartUnknown: false,
            ...cached,
            state: "ready",
            keptOpen: true,
            notes: ["replayed"],
          };
        }
        const seq = receiptCache.size + 1;
        const receipt = {
          runId: req.runId ?? `run_${seq}`,
          taskId: `task_${seq}`,
          dispatchId: `disp_${seq}`,
          terminal: req.terminal ?? `term_${seq}`,
        };
        receiptCache.set(key, receipt);
        (dispatchIdsByMode[mode] ??= []).push(receipt.dispatchId);

        const specText = readFileSync(req.specPath, "utf8");
        specsSeen.push(specText);
        const conclusionPath = extractConclusionPath(req.specPath);
        const curHead = execFileSync("git", ["rev-parse", "HEAD"], { cwd: repo, encoding: "utf8" }).trim();

        if (mode === "f1_r1_revise") {
          writeFileSync(
            conclusionPath,
            JSON.stringify({
              kind: "plan",
              result: "REVISE",
              findings: [
                {
                  id: "P1",
                  severity: "blocker",
                  section: "2. Design",
                  claim: "Add failure recovery",
                  acceptance_criteria: "Document recovery in 2. Design",
                  prior_id: null,
                },
              ],
              resolved_prior_ids: [],
            }),
            "utf8",
          );
        } else if (mode === "f1_r2_invalid_twice") {
          // Invalid conclusion (REVISE with no blocker) exhausts format retry
          writeFileSync(
            conclusionPath,
            JSON.stringify({ kind: "plan", result: "REVISE", findings: [], resolved_prior_ids: [] }),
            "utf8",
          );
        } else if (mode === "f1_r2_approve" || mode === "f2_full_approve") {
          writeFileSync(
            conclusionPath,
            JSON.stringify({ kind: "plan", result: "APPROVE", findings: [], resolved_prior_ids: ["P1"] }),
            "utf8",
          );
        } else if (mode === "f3_dup_then_unique") {
          dupAttempt += 1;
          if (dupAttempt === 1) {
            writeFileSync(
              conclusionPath,
              JSON.stringify({
                kind: "plan",
                result: "REVISE",
                findings: [
                  {
                    id: "P1",
                    severity: "blocker",
                    section: "2. Design",
                    claim: "Preserve crash recovery watchpoint",
                    acceptance_criteria: "Verify crash recovery during implementation",
                    prior_id: null,
                  },
                  {
                    id: "P1",
                    severity: "minor",
                    section: "1. Intro",
                    claim: "Minor wording polish",
                    acceptance_criteria: null,
                    prior_id: null,
                  },
                ],
                resolved_prior_ids: [],
              }),
              "utf8",
            );
          } else {
            writeFileSync(
              conclusionPath,
              JSON.stringify({
                kind: "plan",
                result: "REVISE",
                findings: [
                  {
                    id: "P1",
                    severity: "blocker",
                    section: "2. Design",
                    claim: "Preserve crash recovery watchpoint",
                    acceptance_criteria: "Verify crash recovery during implementation",
                    prior_id: null,
                  },
                  {
                    id: "P2",
                    severity: "minor",
                    section: "1. Intro",
                    claim: "Minor wording polish",
                    acceptance_criteria: null,
                    prior_id: null,
                  },
                ],
                resolved_prior_ids: [],
              }),
              "utf8",
            );
          }
        } else if (mode === "f3_review_pass") {
          writeFileSync(
            conclusionPath,
            JSON.stringify({
              verdict: "PASS",
              head_sha: curHead,
              summary: "Checked watchpoints",
              findings: [],
              resolved_prior_ids: [],
            }),
            "utf8",
          );
        }
        return {
          status: "ready",
          recoverableStartUnknown: false,
          ...receipt,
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

    const globalPolicyPath = join(stateDir, "global-policy.yaml");
    const ctx = {
      cwd: repo,
      env: { OWLGATE_GLOBAL_POLICY_PATH: globalPolicyPath },
      v1DbPath: dbPath,
      stateDir,
      pollIntervalMs: 5,
      orca: fakeOrca,
      forge: fakeForge,
    };

    try {
      // F1: R1 revise -> R2 exhausted format retry -> rerun completes R2 with brand-new dispatch (not replayed!)
      const f1Plan = join(stateDir, "f1-plan.md");
      writeFileSync(f1Plan, "# F1\n## 1. Intro\nBase.\n## 2. Design\nV1.\n", "utf8");
      mode = "f1_r1_revise";
      const f1R1 = await runCli(["oracle", "plan", f1Plan, "--json"], ctx);
      expect(f1R1.exitCode).toBe(1);
      const f1CaseId = String(f1R1.output.data?.["caseId"]);

      writeFileSync(f1Plan, "# F1\n## 1. Intro\nBase.\n## 2. Design\nV2 with recovery.\n", "utf8");
      mode = "f1_r2_invalid_twice";
      const f1R2Fail = await runCli(["oracle", "plan", f1Plan, "--json"], ctx);
      expect(f1R2Fail.exitCode).toBe(3);
      expect(f1R2Fail.output.error?.code).toBe("INVALID_ORACLE_CONCLUSION");
      expect(dispatchIdsByMode["f1_r2_invalid_twice"]?.length).toBe(2);

      // Re-run with corrected worker; must dispatch a FRESH worker (not replay old retryRequestId!)
      mode = "f1_r2_approve";
      const f1R2Ok = await runCli(["oracle", "plan", f1Plan, "--json"], ctx);
      expect(f1R2Ok.exitCode).toBe(0);
      expect(f1R2Ok.output.data).toEqual(
        expect.objectContaining({ caseId: f1CaseId, round: 2, result: "APPROVE", softLanded: false }),
      );
      expect(dispatchIdsByMode["f1_r2_approve"]?.length).toBe(1);
      expect(dispatchIdsByMode["f1_r2_invalid_twice"]).not.toContain(
        dispatchIdsByMode["f1_r2_approve"]?.[0],
      );

      // F2: Seed a legacy base-version points-only REVISE case (no findings rows, no plan-snapshot.md)
      const f2Plan = join(stateDir, "f2-legacy.md");
      writeFileSync(f2Plan, "# Legacy Plan\n## 1. Scope\nEdited v2.\n", "utf8");
      const seedStore = new SqliteV1Store(dbPath);
      try {
        const refCase = seedStore.getCase(f1CaseId)!;
        const legacyNow = new Date().toISOString();
        seedStore.upsertCase({
          caseId: "plan-legacy01",
          role: "oracle",
          kind: "plan",
          repo: refCase.repo,
          branch: refCase.branch,
          worktreePath: refCase.worktreePath,
          status: "revise",
          round: 1,
          baseSha: null,
          lastReviewedSha: refCase.lastReviewedSha,
          planPath: f2Plan,
          planHash: "0".repeat(64),
          createdAt: legacyNow,
          updatedAt: legacyNow,
        });
        seedStore.upsertRound({
          caseId: "plan-legacy01",
          round: 1,
          headSha: refCase.lastReviewedSha,
          trigger: "manual",
          ruleIndex: null,
          reason: "Legacy plan review",
          agent: "claude",
          model: "claude-opus-5-5",
          effort: "high",
          family: "claude",
          orcaRunId: null,
          orcaTaskId: null,
          orcaDispatchId: null,
          terminalHandle: null,
          sessionId: null,
          result: JSON.stringify({ kind: "plan", result: "REVISE", points: ["Legacy objection"] }),
          startedAt: legacyNow,
          endedAt: legacyNow,
        });
      } finally {
        seedStore.close();
      }
      mode = "f2_full_approve";
      const f2Res = await runCli(["oracle", "plan", f2Plan, "--json"], ctx);
      expect(f2Res.exitCode).toBe(0);
      expect(f2Res.output.data?.["caseId"]).not.toBe("plan-legacy01");
      expect(f2Res.output.data?.["round"]).toBe(1);
      const f2Spec = specsSeen[specsSeen.length - 1]!;
      expect(f2Spec).not.toContain("Re-Review Mode");
      expect(f2Spec).toContain("Read the full plan document at");

      // F3 & F4: Duplicate finding ID retried -> unique IDs -> one-round cap soft-land -> reviewer handoff + JSON & text report
      await runCli(["config", "set", "oracle.plan_max_rounds", "1", "--scope", "global", "--json"], ctx);
      const f3Plan = join(stateDir, "f3-capped.md");
      writeFileSync(f3Plan, "# Capped Plan\n## 1. Intro\nIntro.\n## 2. Design\nCrash recovery.\n", "utf8");
      mode = "f3_dup_then_unique";
      const f3Res = await runCli(["oracle", "plan", f3Plan, "--json"], ctx);
      expect(f3Res.exitCode).toBe(0);
      expect(dupAttempt).toBe(2);
      const f3CaseId = String(f3Res.output.data?.["caseId"]);
      expect(f3Res.output.data).toEqual(
        expect.objectContaining({
          round: 1,
          planMaxRounds: 1,
          result: "APPROVE",
          softLanded: true,
          advisoryWatchpointIds: ["P1"],
        }),
      );

      // Verify stored open blockers agree with CLI and reviewer handoff
      const f3Store = new SqliteV1Store(dbPath);
      try {
        const storedOpenBlockers = f3Store
          .listFindings(f3CaseId, "open")
          .filter((f) => f.severity === "blocker");
        expect(storedOpenBlockers.map((f) => f.findingId)).toEqual(["P1"]);
      } finally {
        f3Store.close();
      }

      mode = "f3_review_pass";
      const f3Rev = await runCli(["review", "--json"], ctx);
      expect(f3Rev.exitCode).toBe(0);
      const f3RevSpec = specsSeen[specsSeen.length - 1]!;
      expect(f3RevSpec).toContain("Plan Advisory Watchpoints (Non-Binding)");
      expect(f3RevSpec).toContain("[P1]");
      expect(f3RevSpec).toContain("Preserve crash recovery watchpoint");

      // Also verify F3 agreement with next-round checklist under higher cap (plan_max_rounds=2)
      await runCli(["config", "set", "oracle.plan_max_rounds", "2", "--scope", "global", "--json"], ctx);
      const f3ChecklistPlan = join(stateDir, "f3-checklist.md");
      writeFileSync(f3ChecklistPlan, "# Checklist\n## 1. Intro\nV1.\n## 2. Design\nV1.\n", "utf8");
      dupAttempt = 0;
      mode = "f3_dup_then_unique";
      const f3R1 = await runCli(["oracle", "plan", f3ChecklistPlan, "--json"], ctx);
      expect(f3R1.exitCode).toBe(1);
      expect(dupAttempt).toBe(2);
      writeFileSync(f3ChecklistPlan, "# Checklist\n## 1. Intro\nV1.\n## 2. Design\nV2 with recovery.\n", "utf8");
      mode = "f1_r2_approve";
      const f3R2 = await runCli(["oracle", "plan", f3ChecklistPlan, "--json"], ctx);
      expect(f3R2.exitCode).toBe(0);
      const f3R2Spec = specsSeen[specsSeen.length - 1]!;
      expect(f3R2Spec).toContain("## Prior Round Open Blockers");
      expect(f3R2Spec).toContain("[P1] (blocker)");
      expect(f3R2Spec).toContain("Preserve crash recovery watchpoint");

      // F4: report --json AND default plain-text report show capped watchpoints and omit them for clean approvals
      const repJson = await runCli(["report", "--since", "2020-01-01T00:00:00Z", "--json"], ctx);
      expect(repJson.exitCode).toBe(0);
      const repItems = (repJson.output.data?.["oracleItems"] as Array<Record<string, unknown>>) ?? [];
      const cappedItem = repItems.find((i) => i["caseId"] === f3CaseId);
      expect(cappedItem).toEqual(
        expect.objectContaining({
          caseId: f3CaseId,
          round: 1,
          planMaxRounds: 1,
          softLanded: true,
          advisoryWatchpointIds: ["P1"],
          advisoryWatchpoints: [
            expect.objectContaining({
              id: "P1",
              section: "2. Design",
              claim: "Preserve crash recovery watchpoint",
            }),
          ],
        }),
      );
      const cleanItem = repItems.find((i) => i["caseId"] === f1CaseId);
      expect(cleanItem).toEqual(
        expect.objectContaining({
          caseId: f1CaseId,
          softLanded: false,
          advisoryWatchpointIds: [],
          advisoryWatchpoints: [],
        }),
      );

      const repText = await runCli(["report", "--since", "2020-01-01T00:00:00Z"], ctx);
      expect(repText.exitCode).toBe(0);
      const plain = formatCliStdout(repText);
      expect(plain).toContain(f3CaseId);
      expect(plain).toContain(f3Plan);
      expect(plain).toContain("1/1");
      expect(plain).toContain("[P1]");
      expect(plain).toContain("Preserve crash recovery watchpoint");
      expect(plain).not.toContain(`软着陆方案 ${f1CaseId}`);
    } finally {
      rmSync(repo, { recursive: true, force: true });
      rmSync(stateDir, { recursive: true, force: true });
    }
  });
});
