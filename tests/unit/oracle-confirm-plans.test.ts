import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createGitRepoTemplate } from "../helpers/git-template.js";
import { runGit } from "../../src/adapters/git/index.js";
import { SqliteV1Store } from "../../src/adapters/sqlite/store.js";
import { runCli } from "../../src/apps/cli/index.js";
import { createHash } from "node:crypto";
import { isPlanConfirmed, planBody } from "../../src/kernel/plan-confirmation.js";

const planBodyHash = (plan: string) => createHash("sha256").update(planBody(plan)).digest("hex");
import type { OrcaPort } from "../../src/ports/orca.js";
import type { ForgePort } from "../../src/ports/forge.js";

const cleanup: (() => void)[] = [];
afterEach(() => { while (cleanup.length) cleanup.pop()!(); });

const PLAN = "# Plan\nCheck input.\n";
const blocker = { id: "P1", severity: "blocker", section: null, claim: "Test rollback", acceptance_criteria: "Show rollback", prior_id: null };

function project(opts: { confirm?: boolean; soft?: boolean; verdict?: () => object } = {}) {
  const { confirm = true, soft = false } = opts;
  const stateDir = mkdtempSync(join(tmpdir(), "og-confirm-"));
  const policy = `version: 1\noracle:\n  require_plan_for: ["guard/**"]\n${soft ? "  plan_max_rounds: 1\n" : ""}${confirm ? "  confirm_plans: true\n" : ""}`;
  const tpl = createGitRepoTemplate({ files: { ".owlgate/policy.yaml": policy, "guard/input.ts": "initial\n", "AGENTS.md": "## Project Scope\nLocal only.\n" } });
  cleanup.push(tpl.cleanup, () => rmSync(stateDir, { recursive: true, force: true }));
  const cwd = tpl.dir, v1DbPath = join(stateDir, "ledger.sqlite"), globalPolicy = join(stateDir, "global.yaml");
  const git = (...args: string[]) => runGit(cwd, args);
  git("update-ref", "refs/remotes/origin/main", "HEAD");
  git("switch", "-qc", "feature");
  const specs: string[] = [];
  const forge: ForgePort = { kind: "github", setCommitStatus: async () => ({ ok: true }), requireStatus: async () => ({ configured: false, manualSteps: [] }), getPullRequest: async () => null };
  const orca: Partial<OrcaPort> = {
    listInstalledAgents: async () => [{ id: "codex", name: "Codex" }, { id: "claude", name: "Claude" }],
    listModels: async a => a === "claude" ? [{ agent: "claude", model: "claude-opus-5-5", family: "claude" }] : [{ agent: "codex", model: "gpt-6.2-astra", family: "openai" }],
    listAgents: async () => [{ agent: "claude", state: "working" }],
    showTerminal: async handle => ({ handle, status: "running" }), closeTerminal: async handle => ({ handle, ok: true }),
    workerStart: async req => {
      const spec = readFileSync(req.specPath, "utf8");
      specs.push(spec);
      writeFileSync(/conclusion_path:\s*`([^`]+)`/.exec(spec)![1]!, JSON.stringify(spec.includes("Review Task Metadata")
        ? { verdict: "PASS", head_sha: git("rev-parse", "HEAD"), summary: "OK", findings: [], resolved_prior_ids: [] }
        : opts.verdict?.() ?? { kind: "plan", result: soft ? "REVISE" : "APPROVE", summary: "Fine.", findings: soft ? [blocker] : [], resolved_prior_ids: [] }));
      return { status: "ready", recoverableStartUnknown: false, runId: req.runId ?? "run_a", taskId: "task_a", dispatchId: "dispatch_a", terminal: "term_a", state: "ready", keptOpen: true, notes: [] };
    },
    workerRead: async req => ({ ok: true, dispatchId: req.dispatchId, workerState: "succeeded", dispatchState: "completed", activity: "done", outcome: "succeeded", attention: [] }),
  };
  const ctx = { cwd, stateDir, v1DbPath, env: { OWLGATE_GLOBAL_POLICY_PATH: globalPolicy }, forge, orca, pollIntervalMs: 5 };
  const plan = join(stateDir, "plan.md");
  writeFileSync(plan, PLAN);
  const cli = (...args: string[]) => runCli([...args, "--json"], ctx);
  const decide = (body: string) => writeFileSync(plan, `${PLAN}\n## Owner decision\n${body}\n`);
  const commit = (trailer: string) => { writeFileSync(join(cwd, "guard/input.ts"), "changed\n"); git("add", "-A"); git("commit", "-qm", "change", "-m", trailer); };
  const caseStatus = (id: string) => { const s = new SqliteV1Store(v1DbPath); try { return s.getCase(id)?.status; } finally { s.close(); } };
  return { ctx, plan, specs, cli, text: (...args: string[]) => runCli(args, ctx), decide, commit, caseStatus, globalPolicy, cwd, stateDir };
}

describe("plan body binding", () => {
  it("ignores the Owner decision section and requires an explicit approve with the owner's words", () => {
    const withDecision = `${PLAN}\n## Owner decision\nOwlGate-Confirm: plan-0000000a/r1 approve\n> Go ahead.\n`;
    expect(planBodyHash(withDecision)).toBe(planBodyHash(PLAN));
    const pending = { caseId: "plan-0000000a", round: 1, bodyHash: planBodyHash(PLAN) };
    expect(isPlanConfirmed(withDecision, pending, planBodyHash(withDecision))).toBe(true);
    expect(isPlanConfirmed(`${PLAN}\n## Owner decision\nOwlGate-Confirm: plan-0000000a/r1 approve\n`, pending, pending.bodyHash)).toBe(false);
    expect(isPlanConfirmed(withDecision, { ...pending, round: 2 }, pending.bodyHash)).toBe(false);
    const edited = withDecision.replace("Check input.", "Check output.");
    expect(isPlanConfirmed(edited, pending, planBodyHash(edited))).toBe(false);
  });
});

describe("oracle plan with confirm_plans", () => {
  it("leaves plans unchanged when the switch is off", async () => {
    const p = project({ confirm: false });
    const res = await p.cli("oracle", "plan", p.plan);
    expect(res.exitCode).toBe(0);
    expect(res.output.data?.["commitTrailer"]).toBeTruthy();
  });

  it.each([false, true])("asks the owner, then approves the confirmed plan without a new dispatch (soft=%s)", async soft => {
    const p = project({ soft });
    const firstText = await p.text("oracle", "plan", p.plan);
    expect(firstText.plainText).toMatch(/^ASK_OWNER \(plan confirmation is on, plan-/);
    if (soft) expect(firstText.plainText).toContain("[P1] (blocker, core): Test rollback");
    const first = await p.cli("oracle", "plan", p.plan);
    expect(first.exitCode).toBe(3);
    const id = String(first.output.data?.["caseId"]);
    expect(first.output.data).toEqual(expect.objectContaining({ result: "ASK_OWNER", softLanded: soft, confirmLine: `OwlGate-Confirm: ${id}/r1 approve` }));
    expect(first.output.data?.["commitTrailer"]).toBeUndefined();
    expect(first.output.data?.["askOwner"]).toEqual(expect.objectContaining({ kind: "confirm_plan", recommendation: soft ? "revise" : "approve" }));
    expect(p.caseStatus(id)).toBe("human");
    expect((await p.text("oracle", "plan", p.plan)).plainText).toMatch(new RegExp(`^ASK_OWNER \\(plan confirmation is on, ${id}, waiting`));
    const specsAfterAsk = p.specs.length;

    p.decide(`OwlGate-Confirm: ${id}/r1 approve\n> Owner: "go ahead"`);
    const specsBefore = p.specs.length;
    expect(specsBefore).toBe(specsAfterAsk);
    const ok = await p.cli("oracle", "plan", p.plan);
    expect(ok.exitCode, JSON.stringify(ok.output)).toBe(0);
    expect(ok.output.data).toEqual(expect.objectContaining({ result: "APPROVE", confirmed: true, commitTrailer: `OwlGate-Plan: ${id}`, advisoryWatchpointIds: soft ? ["P1"] : [] }));
    expect(p.specs).toHaveLength(specsBefore);
    expect(p.caseStatus(id)).toBe("approve");

    const again = await p.cli("oracle", "plan", p.plan);
    expect(again.output.data).toEqual(expect.objectContaining({ result: "APPROVE", alreadyApproved: true, commitTrailer: `OwlGate-Plan: ${id}` }));
    expect(p.specs).toHaveLength(specsBefore);

    p.commit(`OwlGate-Plan: ${id}`);
    const review = await p.cli("review");
    expect(review.output, JSON.stringify(review.output)).toMatchObject({ data: { verdict: "PASS", planEvidence: { caseId: id } } });
  });

  it.each([
    ["revise", (id: string) => `OwlGate-Confirm: ${id}/r1 revise\n> Shorter please.`],
    ["drop", (id: string) => `OwlGate-Confirm: ${id}/r1 drop\n> Not now.`],
    ["no owner words", (id: string) => `OwlGate-Confirm: ${id}/r1 approve`],
    ["another round", (id: string) => `OwlGate-Confirm: ${id}/r2 approve\n> ok`],
    ["another case", () => "OwlGate-Confirm: plan-ffffffff/r1 approve\n> ok"],
    ["an owner-question answer", () => 'Owner: "option 2"'],
  ])("never issues a trailer for %s", async (_label, body) => {
    const p = project();
    const first = await p.cli("oracle", "plan", p.plan);
    p.decide(body(String(first.output.data?.["caseId"])));
    const res = await p.cli("oracle", "plan", p.plan);
    expect(res.exitCode).toBe(3);
    expect(res.output.data?.["commitTrailer"]).toBeUndefined();
  });

  it("rejects a stale approval after the plan body changes", async () => {
    const p = project();
    const id = String((await p.cli("oracle", "plan", p.plan)).output.data?.["caseId"]);
    writeFileSync(p.plan, `${PLAN}More scope.\n\n## Owner decision\nOwlGate-Confirm: ${id}/r1 approve\n> ok\n`);
    const res = await p.cli("oracle", "plan", p.plan);
    expect(res.exitCode).toBe(3);
    expect(res.output.data?.["caseId"]).not.toBe(id);
  });

  it("does not reuse an approval made before the switch was turned on", async () => {
    const p = project({ confirm: false });
    expect((await p.cli("oracle", "plan", p.plan)).exitCode).toBe(0);
    writeFileSync(p.globalPolicy, "version: 1\noracle:\n  confirm_plans: true\n");
    const res = await p.cli("oracle", "plan", p.plan);
    expect(res.exitCode).toBe(3);
    expect(res.output.data?.["commitTrailer"]).toBeUndefined();
  });

  it("labels Oracle's own owner question and the source of each blocker", async () => {
    const options = [{ id: "a", label: "A", tradeoffs: "x", reversible: true }, { id: "b", label: "B", tradeoffs: "y", reversible: true }];
    const ask = project({ verdict: () => ({ kind: "plan", result: "ASK_OWNER", summary: "s", ask_owner_reason: "scope_change", recommendation: "a", owner_options: options, if_no_decision: "n", findings: [], resolved_prior_ids: [] }) });
    const res = await ask.cli("oracle", "plan", ask.plan);
    expect(res.output.data?.["askOwner"]).toEqual(expect.objectContaining({ kind: "owner_question" }));
    const revise = project({ confirm: false, verdict: () => ({ kind: "plan", result: "REVISE", summary: "s", findings: [blocker, { ...blocker, id: "P2", rubric_id: "owlgate/responsibility-ledger" }], resolved_prior_ids: [] }) });
    const out = (await revise.text("oracle", "plan", revise.plan)).plainText;
    expect(out).toMatch(/^REVISE \(1 blocker\(s\): 1 core; plan-/);
    expect(out).toContain("[P1] (blocker, core)");
    expect(out).toContain("[P2] (major, owlgate/responsibility-ledger)");
  });

  it("reminds the agent at session start and once per turn while the switch is on", async () => {
    const p = project();
    const run = (event: string) => runCli(["remind", "--client", "claude", "--event", event], { ...p.ctx, stdinText: JSON.stringify({ cwd: p.cwd, session_id: "s", source: "startup" }) });
    expect((await run("session_start")).plainText).toContain("Plan confirmation is on");
    expect((await run("turn_start")).plainText).toContain("Plan confirmation is on");
    expect((await run("turn_start")).plainText).not.toContain("Plan confirmation is on");
  });
});
