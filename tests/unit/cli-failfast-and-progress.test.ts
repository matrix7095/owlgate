import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { hostname, tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { cloneGitRepoTemplate, createGitRepoTemplate, type GitRepoTemplate } from "../helpers/git-template.js";
import { resolveHeadSha } from "../../src/adapters/git/index.js";
import { SqliteV1Store } from "../../src/adapters/sqlite/store.js";
import { listAvailableModels } from "../../src/usecases/models.js";
import { resolveRepoContext } from "../../src/usecases/repo.js";
import { failOracle, reviewProgress, waitingProgress } from "../../src/apps/cli/commands/review-output.js";
import { formatCliStdout, runCli } from "../../src/apps/cli/index.js";
import { validateCliOutput } from "../../src/contracts/index.js";
import type { ForgePort } from "../../src/ports/forge.js";
import type { OrcaPort } from "../../src/ports/orca.js";
import { seedJudgedRound } from "../helpers/judged-round.js";

let tplRepo: GitRepoTemplate | null = null;
afterAll(() => { if (tplRepo) { tplRepo.cleanup(); tplRepo = null; } });
const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
const noopForge: ForgePort = { kind: "github", setCommitStatus: async () => ({ ok: true }), getPullRequest: async () => null };
const createGitRepo = (): string => {
  if (!tplRepo) {
    tplRepo = createGitRepoTemplate({
      prefix: "owlgate-cli-ff-tpl-",
      email: "t@e.co",
      name: "T",
      files: { "app.ts": "export const x = 1;\n" },
      setup: (t) => {
        git(t, "checkout", "-b", "feat/ff");
        writeFileSync(join(t, "app.ts"), "export const x = 2;\n");
        git(t, "add", ".");
        git(t, "commit", "-m", "c2");
      },
    });
  }
  return cloneGitRepoTemplate(tplRepo, { prefix: "owlgate-cli-ff-repo-" });
};

describe("CLI fail-fast preconditions, non-repo errors, parallel models, and Oracle progress", () => {
  it("fails fast outside Orca without probing models or creating SQLite, while allowing already_passed sync", async () => {
    const repo = createGitRepo(), stateDir = mkdtempSync(join(tmpdir(), "owlgate-cli-ff-state-"));
    const dbPath = join(stateDir, "owlgate.v1.sqlite"), env = { OWLGATE_GLOBAL_POLICY_PATH: join(stateDir, "no-global.yaml") };
    try {
      const revProg: string[] = [], revRes = await runCli(["review", "--bogus"], { cwd: repo, env, v1DbPath: dbPath, stateDir, progress: (l) => revProg.push(l) });
      expect([revRes.exitCode, revRes.output.error?.code, existsSync(dbPath), revProg]).toEqual([2, "NO_ORCA_TERMINAL", false, ["Checking review prerequisites"]]);
      expect(revRes.output.warnings).toEqual(['Ignored unknown flag "--bogus".']);
      const planFile = join(stateDir, "plan.md"); writeFileSync(planFile, "# Plan\nFast.\n");
      const oraRes = await runCli(["oracle", "plan", planFile, "--json"], { cwd: repo, env, v1DbPath: dbPath, stateDir });
      expect([oraRes.exitCode, existsSync(dbPath)]).toEqual([2, false]);
      expect(oraRes.output.error).toMatchObject({ code: "NO_ORCA_TERMINAL", next_command: "owlgate doctor", details: { recovery: expect.any(String) } });
      const headSha = git(repo, "rev-parse", "HEAD"), baseSha = git(repo, "merge-base", "main", "HEAD"), rc = resolveRepoContext(repo), now = new Date().toISOString();
      const store = new SqliteV1Store(dbPath);
      try { store.upsertCase({ caseId: "rev-cached01", role: "reviewer", kind: "review", repo: rc.repo, branch: rc.branch, worktreePath: rc.worktreePath, status: "pass", round: 1, baseSha, lastReviewedSha: headSha, planPath: null, planHash: null, createdAt: now, updatedAt: now }); seedJudgedRound(store, repo, "rev-cached01"); } finally { store.close(); }
      const cachedRes = await runCli(["review", "--json"], { cwd: repo, env, v1DbPath: dbPath, stateDir, forge: noopForge });
      expect([cachedRes.exitCode, cachedRes.output.data?.["alreadyPassed"]]).toEqual([0, true]);
      const offline = await runCli(["review"], { cwd: repo, env, v1DbPath: dbPath, stateDir,
        forge: { ...noopForge, kind: "github", setCommitStatus: async () => ({ ok: false, message: "no permission" }) } });
      expect(offline.exitCode).toBe(0);
      expect(offline.output.data?.["forgeStatus"]).toMatchObject({ written: false });
      expect(offline.plainText).toContain("Commit status not published");
      expect(offline.plainText).toContain("remote");
      expect(offline.plainText).not.toMatch(/ready to push|ready to merge|mergeable/i);
      expect(offline.plainText).not.toContain("synced status");
      expect(offline.output.data?.["summary"]).not.toMatch(/synced forge status/i);
    } finally { rmSync(repo, { recursive: true, force: true }); rmSync(stateDir, { recursive: true, force: true }); }
  });

  it("validates --timeout, non-git directories, and parallel listAvailableModels without creating SQLite", async () => {
    const nonGit = mkdtempSync(join(tmpdir(), "owlgate-cli-nongit-")), dbPath = join(nonGit, "ledger.sqlite"), planFile = join(nonGit, "plan.md");
    writeFileSync(planFile, "# Plan\n");
    try {
      for (const [argv, help] of [
        [["review", "--timeout", "0", "--json"], "review"], [["review", "--timeout", "-2", "--json"], "review"], [["review", "--timeout", "10abc", "--json"], "review"], [["review", "--timeout", "--json"], "review"],
        [["oracle", "plan", planFile, "--timeout", "0", "--json"], "oracle plan"], [["oracle", "plan", planFile, "--timeout"], "oracle plan"], [["oracle", "decide", planFile, "--timeout", "abc", "--json"], "oracle decide"], [["oracle", "arbitrate", "rev-1", "--timeout", "-5", "--json"], "oracle arbitrate"],
      ] as const) {
        const r = await runCli(argv, { cwd: nonGit, env: {}, v1DbPath: dbPath });
        expect([r.exitCode, r.output.error?.code, r.output.error?.next_command, existsSync(dbPath)]).toEqual([2, "INVALID_TIMEOUT", `owlgate ${help} --help`, false]);
      }
      for (const argv of [["oracle", "plan", planFile, "--json"], ["dispute", "rev-1", "F1", "--reason", "r", "--json"], ["init", "--json"], ["doctor", "--json"], ["check-push", "--json"]]) {
        const r = await runCli(argv, { cwd: nonGit, env: {}, v1DbPath: dbPath });
        expect([r.exitCode, r.output.error?.code, r.output.error?.next_command, existsSync(dbPath)]).toEqual([2, "NOT_A_GIT_REPO", "git status", false]);
        expect(r.output.error?.message).toContain("--repo-root <dir>");
      }
      const revNonGit = await runCli(["review", "--json"], { cwd: nonGit, env: {}, v1DbPath: dbPath });
      expect([revNonGit.exitCode, revNonGit.output.error?.code, existsSync(dbPath), revNonGit.output.error?.message.includes("--repo-root <dir>")]).toEqual([10, "COMMAND_ERROR", false, true]);
      expect(formatCliStdout(await runCli(["oracle", "plan", planFile], { cwd: nonGit, env: {}, v1DbPath: dbPath, interactive: true }))).toContain("Next: Run `git status`.");
      const pipedErr = await runCli(["oracle", "plan", planFile], { cwd: nonGit, env: {}, v1DbPath: dbPath });
      expect([pipedErr.plainText, validateCliOutput(JSON.parse(formatCliStdout(pipedErr))).ok, failOracle("oracle", "RECURSIVE_GATE_BLOCKED", "w", 2).output.error?.next_command]).toEqual([undefined, true, undefined]);
    } finally { rmSync(nonGit, { recursive: true, force: true }); }
    let inFlight = 0, maxInFlight = 0;
    const models = await listAvailableModels({
      listInstalledAgents: async () => [{ id: "claude", name: "C" }, { id: "codex", name: "X" }, { id: "gemini", name: "G" }],
      listModels: async (id) => { maxInFlight = Math.max(maxInFlight, ++inFlight); await new Promise<void>((r) => setTimeout(r, id === "claude" ? 30 : id === "codex" ? 15 : 5)); inFlight -= 1; return [{ agent: id, model: `${id}-m1`, family: id }]; },
      listRateLimits: async () => [],
    });
    expect([maxInFlight, models.map((m) => m.agent)]).toEqual([3, ["claude", "codex", "gemini"]]);
  });

  it("emits stage and heartbeat progress for oracle plan/decide/arbitrate and suppresses progress with --json", async () => {
    const hb: string[] = [], wait = waitingProgress(reviewProgress((l) => hb.push(l)), "Oracle");
    wait(0, 90_000); wait(30_000, 60_000); expect(hb).toEqual(["Waiting for Oracle · 30s elapsed · 60s until timeout"]);
    const repo = createGitRepo(), stateDir = mkdtempSync(join(tmpdir(), "owlgate-oracle-prog-")), dbPath = join(stateDir, "owlgate.v1.sqlite");
    let mode: "plan" | "decide" | "arbitrate" = "plan";
    const fakeOrca: Partial<OrcaPort> = {
      listInstalledAgents: async () => [{ id: "codex", name: "Codex" }], listModels: async () => [{ agent: "codex", model: "gpt-6.2-astra", family: "openai" }],
      listAgents: async () => [{ agent: "claude", state: "working" }], showTerminal: async (h) => ({ handle: h, status: "running" }), closeTerminal: async (h) => ({ ok: true, handle: h }),
      workerStart: async (req) => {
        const p = mode === "plan" ? { kind: "plan", result: "APPROVE", same_plan: true, findings: [], resolved_prior_ids: ["P1"] } : mode === "decide" ? { kind: "decide", result: "DECIDE", option_id: "opt_a", rollback_plan: "git revert HEAD" } : { kind: "arbitrate", result: "RULED", rulings: [{ finding_id: "F1", ruling: "overruled", reason: "ok" }] };
        writeFileSync(/conclusion_path:\s*`([^`]+)`/.exec(readFileSync(req.specPath, "utf8"))![1]!, JSON.stringify(p), "utf8");
        return { status: "ready", recoverableStartUnknown: false, runId: "r1", taskId: "t1", dispatchId: "d1", terminal: "term_1", state: "ready", keptOpen: true, notes: [] };
      },
      workerRead: async (req) => ({ ok: true, dispatchId: req.dispatchId, workerState: "succeeded", dispatchState: "completed", activity: "done", outcome: "succeeded", attention: [] }),
    };
    try {
      const planFile = join(stateDir, "plan.md"), planProg: string[] = [], jsonProg: string[] = [], decProg: string[] = [], arbProg: string[] = [];
      writeFileSync(planFile, "# Plan\nProgress.\n");
      const baseCtx = { cwd: repo, env: { OWLGATE_GLOBAL_POLICY_PATH: join(stateDir, "no-global.yaml") }, v1DbPath: dbPath, stateDir, pollIntervalMs: 5, orca: fakeOrca, forge: noopForge };
      expect((await runCli(["oracle", "plan", planFile], { ...baseCtx, progress: (l) => planProg.push(l) })).exitCode).toBe(0);
      expect(planProg.join("\n")).toMatch(/Checking Oracle plan prerequisites[\s\S]*Selecting Oracle model[\s\S]*Oracle plan round 1 · codex\/gpt-6\.2-astra[\s\S]*Starting Oracle[\s\S]*Waiting for Oracle[\s\S]*Validating Oracle response/);
      const jsonRes = await runCli(["oracle", "plan", planFile, "--force", "--json"], { ...baseCtx, progress: (l) => jsonProg.push(l) });
      expect([jsonRes.exitCode, jsonProg, validateCliOutput(jsonRes.output).ok]).toEqual([0, [], true]);
      await runCli(["presence", "delegate", "--json"], baseCtx); mode = "decide";
      const optFile = join(stateDir, "opts.json"); writeFileSync(optFile, JSON.stringify({ question: "Pick", options: [{ id: "opt_a" }, { id: "opt_b" }] }));
      expect([(await runCli(["oracle", "decide", optFile], { ...baseCtx, progress: (l) => decProg.push(l) })).exitCode, decProg.join("\n").includes("Oracle decide round 1 · codex/gpt-6.2-astra")]).toEqual([0, true]);
      const rc = resolveRepoContext(repo), now = new Date().toISOString(), deadPlan = join(stateDir, "dead-plan.md"), store = new SqliteV1Store(dbPath);
      const judgedDir = join(stateDir, "cases", "plan-dead1", "round-1");
      mkdirSync(judgedDir, { recursive: true }); writeFileSync(join(judgedDir, "plan-snapshot.md"), "# Plan\nV1.\n"); writeFileSync(deadPlan, "# Plan\nV1 with a rollback.\n");
      const prevPlan = { caseId: "plan-dead1", role: "oracle" as const, kind: "plan" as const, repo: rc.repo, branch: rc.branch, worktreePath: rc.worktreePath, status: "revise" as const, round: 1, baseSha: null, lastReviewedSha: resolveHeadSha(repo), planPath: deadPlan, planHash: createHash("sha256").update("# Plan\nV1.\n").digest("hex"), createdAt: now, updatedAt: now };
      try {
        store.upsertCase({ caseId: "rev-arb01", role: "reviewer", kind: "review", repo: rc.repo, branch: rc.branch, worktreePath: rc.worktreePath, status: "block", round: 1, baseSha: null, lastReviewedSha: null, planPath: null, planHash: null, createdAt: now, updatedAt: now });
        store.upsertFinding({ caseId: "rev-arb01", findingId: "F1", firstRound: 1, lastRound: 1, severity: "blocker", file: "app.ts", line: 1, claim: "False blocker", acceptanceCriteria: "Fix it", rubricId: null, status: "open", dispute: null, rulingReason: null });
        store.upsertCase(prevPlan); seedJudgedRound(store, repo, "plan-dead1", { result: "REVISE", findings: [{ id: "P1", severity: "blocker", section: "1. Plan", claim: "Fix", acceptance_criteria: "Done", prior_id: null }], plan_hash: prevPlan.planHash, plan_max_rounds: 2 });
        store.upsertCase({ ...prevPlan, status: "running", round: 2 });
        store.upsertFinding({ caseId: "plan-dead1", findingId: "P1", firstRound: 1, lastRound: 1, severity: "blocker", file: "1. Plan", line: null, claim: "Fix", acceptanceCriteria: "Done", rubricId: null, status: "open", dispute: null, rulingReason: null });
        store.setSetting("round-owner:plan-dead1", JSON.stringify({ host: hostname(), pid: 999999, caseId: "plan-dead1", round: 2, updatedAt: now, previous: prevPlan }));
      } finally { store.close(); }
      mode = "plan"; const recRes = await runCli(["oracle", "plan", deadPlan, "--json"], baseCtx);
      expect([recRes.exitCode, recRes.output.data?.["caseId"], recRes.output.data?.["round"]]).toEqual([0, "plan-dead1", 2]);
      mode = "arbitrate";
      expect([(await runCli(["oracle", "arbitrate", "rev-arb01"], { ...baseCtx, progress: (l) => arbProg.push(l) })).exitCode, arbProg.join("\n").includes("Oracle arbitrate round 1 · codex/gpt-6.2-astra")]).toEqual([0, true]);
    } finally { rmSync(repo, { recursive: true, force: true }); rmSync(stateDir, { recursive: true, force: true }); }
  });
});
