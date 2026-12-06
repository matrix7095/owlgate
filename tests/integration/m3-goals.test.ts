import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { runGit } from "../../src/adapters/git/index.js";
import { runCli } from "../../src/apps/cli/index.js";
import { COCKPIT_CLICK_DEPTH, refreshIntervalMsForHost } from "../../src/apps/plugin/protocol.js";
import { validateCliOutput, validateKetchupBrief } from "../../src/contracts/index.js";
import { createOrcaCatalogModelProvider } from "../../src/extensions/model-providers/index.js";
import { evaluateEvalRun, type SeededBugTask } from "../evals/runner.js";
import baselineJson from "../evals/baseline.json" with { type: "json" };

describe("M3 Product Goals Verification (G1-G5)", () => {
  it("G1: clean repo init -> first local gate review completes < 60s with 0 config and single-vendor support", async () => {
    const root = mkdtempSync(join(tmpdir(), "owlgate-g1-"));
    const prevCfg = process.env["OWLGATE_CONFIG_DIR"];
    const prevState = process.env["OWLGATE_STATE_DIR"];
    process.env["OWLGATE_CONFIG_DIR"] = join(root, "cfg");
    process.env["OWLGATE_STATE_DIR"] = join(root, "state");

    try {
      const repo = join(root, "clean-repo");
      const ledgerPath = join(root, "state", "ledger.v1.sqlite");
      execFileSync("git", ["init", "-b", "main", repo]);
      runGit(repo, ["config", "user.email", "u@example.com"]);
      runGit(repo, ["config", "user.name", "User"]);
      writeFileSync(join(repo, "README.md"), "# Demo\n", "utf8");
      runGit(repo, ["add", "."]);
      runGit(repo, ["commit", "-m", "init"]);

      const t0 = performance.now();
      const init = await runCli(["init", "--json"], { cwd: repo, ledgerPath });
      expect(init.exitCode).toBe(0);

      runGit(repo, ["checkout", "-b", "docs/readme"]);
      writeFileSync(join(repo, "README.md"), "# Demo\nUpdated.\n", "utf8");
      runGit(repo, ["add", "README.md"]);
      runGit(repo, ["commit", "-m", "docs: clarify readme"]);

      const submit = await runCli(["submit", "--json"], { cwd: repo, ledgerPath });
      expect(submit.exitCode).toBe(0);
      expect(submit.output.data?.["attested"]).toBe(true);
      expect(performance.now() - t0).toBeLessThan(60_000);

      const singleVendor = createOrcaCatalogModelProvider([
        { agent: "claude", model: "claude-sonnet-5-5", family: "claude" },
      ]);
      const sel = await singleVendor.selectModel({
        role: "reviewer",
        budget: "medium",
        authorFamily: "claude",
        catalog: [{ agent: "claude", model: "claude-sonnet-5-5", family: "claude" }],
      });
      expect(sel.same_family).toBe(true);
      expect(sel.warnings?.length).toBeGreaterThan(0);
    } finally {
      if (prevCfg === undefined) delete process.env["OWLGATE_CONFIG_DIR"];
      else process.env["OWLGATE_CONFIG_DIR"] = prevCfg;
      if (prevState === undefined) delete process.env["OWLGATE_STATE_DIR"];
      else process.env["OWLGATE_STATE_DIR"] = prevState;
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("G3 & Eval baseline: seeded-bug eval harness enforces <= 5pp recall drop / FPR rise", () => {
    const tasks = baselineJson.tasks as readonly SeededBugTask[];
    expect(tasks.length).toBeGreaterThanOrEqual(5);

    const goodTrials = tasks.flatMap((t) => [
      { taskId: t.id, trial: 1, variant: "control" as const, detectedBug: t.hasSeededBug, failedMidway: false },
      { taskId: t.id, trial: 2, variant: "control" as const, detectedBug: t.hasSeededBug, failedMidway: false },
      { taskId: t.id, trial: 1, variant: "candidate" as const, detectedBug: t.hasSeededBug, failedMidway: false },
      { taskId: t.id, trial: 2, variant: "candidate" as const, detectedBug: t.hasSeededBug, failedMidway: false },
    ]);
    expect(evaluateEvalRun(tasks, goodTrials).pass).toBe(true);

    const regressedTrials = goodTrials.map((tr) =>
      tr.variant === "candidate" && tr.taskId === "task-auth-bypass"
        ? { ...tr, detectedBug: false }
        : tr,
    );
    expect(evaluateEvalRun(tasks, regressedTrials).pass).toBe(false);
  });

  it("G4: every primary cockpit action stays within <= 2 clicks and respects 5s/30s refresh intervals", () => {
    for (const [action, clicks] of Object.entries(COCKPIT_CLICK_DEPTH)) {
      expect(clicks, `Action ${action} exceeded 2 clicks`).toBeLessThanOrEqual(2);
    }
    expect(refreshIntervalMsForHost("local")).toBe(5_000);
    expect(refreshIntervalMsForHost("ssh:gcp-dev-box")).toBe(30_000);
  });

  it("G5: single-file dist/owlgate.mjs runs cleanly via bin/owlgate.mjs with valid CLI JSON", () => {
    const raw = execFileSync(process.execPath, ["bin/owlgate.mjs", "version", "--json"], {
      cwd: process.cwd(),
      encoding: "utf8",
    });
    const parsed = JSON.parse(raw) as unknown;
    expect(validateCliOutput(parsed).ok).toBe(true);

    const ketchupRaw = execFileSync(process.execPath, ["bin/owlgate.mjs", "ketchup", "--json"], {
      cwd: process.cwd(),
      encoding: "utf8",
      env: { ...process.env, OWLGATE_STATE_DIR: mkdtempSync(join(tmpdir(), "owlgate-g5-")) },
    });
    const ketchupOut = JSON.parse(ketchupRaw) as { ok: boolean; data: unknown };
    expect(ketchupOut.ok).toBe(true);
    expect(validateKetchupBrief(ketchupOut.data).ok).toBe(true);
  });
});
