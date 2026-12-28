import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createGitRepoTemplate } from "../helpers/git-template.js";
import { runGit } from "../../src/adapters/git/index.js";
import { SqliteV1Store } from "../../src/adapters/sqlite/store.js";
import { runCli } from "../../src/apps/cli/index.js";
import { confirmationState } from "../../src/kernel/plan-confirmation.js";
import { formatFindingsForDisplay } from "../../src/kernel/review-spec.js";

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
  const forge: ForgePort = { kind: "github", setCommitStatus: async () => ({ ok: true }), getPullRequest: async () => null };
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

describe("pending snapshot binding", () => {
  const pending = { caseId: "plan-0000000a", round: 1 }, APPROVED = "OwlGate-Confirm: plan-0000000a/r1 approve\n> Go ahead.";
  it("needs the exact snapshot followed by one approve with the owner's words", () => {
    const withDecision = `${PLAN}\n## Owner decision\n${APPROVED}\n`;
    expect(confirmationState(PLAN, withDecision, pending)).toBe("confirmed");
    expect(confirmationState(PLAN, withDecision.replaceAll("\n", "\r\n"), pending)).toBe("confirmed");
    expect(confirmationState(PLAN, `${PLAN}\n\n`, pending)).toBe("waiting");
    expect(confirmationState(PLAN, withDecision, { ...pending, round: 2 })).toBe("waiting");
    for (const edited of [withDecision.replace("Check input.", "Check output."), `${PLAN}More text.\n`, `${PLAN}\n## Notes\n${APPROVED}\n`, `${withDecision}\n## Extra work\nUpload logs.\n`, `${PLAN}\n## Owner decision\n> Also upload logs.\n${APPROVED}\n`]) {
      expect(confirmationState(PLAN, edited, pending), edited).toBe("changed");
    }
  });

  it.each([
    ["fenced example only", "```\nOwlGate-Confirm: plan-0000000a/r1 approve\n> example\n```"],
    ["prior answer plus a bare line", 'Owner: "option 2"\nOwlGate-Confirm: plan-0000000a/r1 approve'],
    ["approve then drop", `${APPROVED}\nOwlGate-Confirm: plan-0000000a/r1 drop\n> no, stop`],
    ["approve then revise in a later section", `${APPROVED}\n\n## Owner decision\nOwlGate-Confirm: plan-0000000a/r1 revise\n> shorter`],
    ["bare approve above a separate prior answer", 'OwlGate-Confirm: plan-0000000a/r1 approve\n\n## Owner decision\nOwner: "option 2"'],
    ["a lone quote marker after approve", "OwlGate-Confirm: plan-0000000a/r1 approve\n>\n> "],
    ["a record for another case next to the current one", `OwlGate-Confirm: plan-ffffffff/r1 approve\n> old\n${APPROVED}`],
  ])("keeps waiting for %s", (_label, body) => {
    expect(confirmationState(PLAN, `${PLAN}\n## Owner decision\n${body}\n`, pending)).toBe("waiting");
  });

  it("accepts the current approval after an older record that was part of the judged plan", () => {
    const judged = `${PLAN}\n## Owner decision\nOwlGate-Confirm: plan-ffffffff/r1 approve\n> old\n`;
    expect(confirmationState(judged, `${judged}${APPROVED}\n`, pending)).toBe("confirmed");
  });
});

describe("oracle plan with confirm_plans", () => {
  it.each(["stopped", "failed", "cancelled"] as const)("rejects a leftover approval after Orca reports %s without retrying", async workerState => {
    const p = project({ confirm: false });
    p.ctx.orca.workerRead = async req => ({ ok: true, dispatchId: req.dispatchId, workerState, dispatchState: "failed", attention: [] });
    const res = await p.cli("oracle", "plan", p.plan);
    expect(res.exitCode).toBe(10);
    expect(res.output.error).toMatchObject({ code: "ORCA_WORKER_FAILED", message: expect.stringContaining(workerState) });
    expect(p.specs).toHaveLength(1);
    expect(res.output.data?.["commitTrailer"]).toBeUndefined();
  });

  it.each(["released", "retained"])("requires proof of release before retrying a failed plan once (%s)", async state => {
    const p = project({ confirm: false });
    const start = p.ctx.orca.workerStart!, read = p.ctx.orca.workerRead!;
    let starts = 0;
    p.ctx.orca.workerStart = async req => {
      if (++starts > 1) return start(req);
      return { status: "ready", recoverableStartUnknown: false, dispatchId: "first", terminal: "original", notes: [] };
    };
    p.ctx.orca.workerRead = async req => req.dispatchId === "first"
      ? { ok: true, dispatchId: "first", workerState: "failed", dispatchState: "failed", outcome: "failed", attention: [] } : read(req);
    p.ctx.orca.workerRelease = async ({ dispatchId }) => ({ ok: true, dispatchId, state });
    const res = await p.cli("oracle", "plan", p.plan);
    expect(starts).toBe(state === "released" ? 2 : 1);
    expect(res.exitCode).toBe(state === "released" ? 0 : 10);
  });

  it("omits unsafe dispatch IDs from copyable history commands", async () => {
    const p = project({ confirm: false });
    const start = p.ctx.orca.workerStart!;
    p.ctx.orca.workerStart = async req => ({ ...await start(req), dispatchId: "ctx_1; echo unexpected" });
    const res = await p.cli("oracle", "plan", p.plan);
    expect(res.exitCode).toBe(0);
    const why = await p.cli("why", String(res.output.data?.["caseId"]));
    expect(why.exitCode).toBe(0);
    expect(why.output.data?.["workerReadCommand"]).toBeUndefined();
  });

  it("leaves plans unchanged when the switch is off", async () => {
    const p = project({ confirm: false });
    const res = await p.cli("oracle", "plan", p.plan);
    expect(res.exitCode).toBe(0);
    expect(res.output.data?.["commitTrailer"]).toBeTruthy();
  });

  it("counts a confirmation on its own day without counting a second dispatch", async () => {
    const p = project();
    const first = await p.cli("oracle", "plan", p.plan);
    expect(first.output.data?.["result"]).toBe("CONFIRM");
    const caseId = first.output.data?.["caseId"];
    expect((await p.cli("report")).output.data).toMatchObject({ planConfirmations: [], humanNeeded: [{ caseId }] });
    p.decide(`${first.output.data?.["confirmLine"]}\n> Go ahead.`);
    const approval = await p.cli("oracle", "plan", p.plan);
    expect(approval.output.data).toMatchObject({ result: "APPROVE", confirmed: true });
    expect(p.specs).toHaveLength(1);

    const store = new SqliteV1Store(p.ctx.v1DbPath);
    const ctx = { ...p.ctx, env: { ...p.ctx.env, HOME: p.stateDir } };
    const report = (day: string) => runCli(["report", "--since", `${day}T00:00:00Z`, "--usage", "--json"], ctx);
    try {
      store.db.exec("UPDATE rounds SET started_at='2025-01-01T12:00:00Z', ended_at='2025-01-01T12:00:03Z' WHERE round=1");
      store.db.exec("UPDATE rounds SET started_at='2025-01-02T12:00:00Z', ended_at='2025-01-02T12:00:00Z' WHERE round=2");
      const planConfirmations = [{ caseId, round: 2, confirmedFrom: `${caseId}/r1`, startedAt: "2025-01-02T12:00:00Z" }];
      expect((await report("2025-01-02")).output.data).toMatchObject({
        windows: { planConfirmations: "startedAt" }, planConfirmations, humanNeeded: [],
        oracleItems: [{ kind: "plan", status: "approve", round: 2 }],
        activity: { models: [], performance: [] }, usage: { unidentifiedRounds: 0 },
      });
      expect((await report("2025-01-03")).output.data).toMatchObject({ totalCases: 1, planConfirmations: [] });
      expect((await report("2025-01-01")).output.data?.["usage"]).toMatchObject({ unidentifiedRounds: 1 });
      store.db.exec("UPDATE rounds SET session_id='plan-session' WHERE round=1");
      expect((await report("2025-01-01")).output.data).toMatchObject({
        planConfirmations, humanNeeded: [],
        activity: { models: [{ rounds: 1 }], performance: [{ kind: "plan", rounds: 1 }] },
        usage: { unidentifiedRounds: 0 },
      });
    } finally { store.close(); }
  });

  it("counts an ordinary second-round approval as model work only", async () => {
    let revised = false;
    const p = project({ confirm: false, verdict: () => revised
      ? { kind: "plan", result: "APPROVE", same_plan: true, findings: [], resolved_prior_ids: ["P1"] }
      : { kind: "plan", result: "REVISE", findings: [blocker], resolved_prior_ids: [] } });
    const first = await p.cli("oracle", "plan", p.plan);
    expect(first.output.data?.["result"]).toBe("REVISE");
    revised = true;
    writeFileSync(p.plan, `${PLAN}Test rollback.\n`);
    expect((await p.cli("oracle", "plan", p.plan)).output.data).toMatchObject({ result: "APPROVE", round: 2 });
    expect((await p.cli("report")).output.data).toMatchObject({
      oracleItems: [{ caseId: first.output.data?.["caseId"], status: "approve", round: 2 }],
      planConfirmations: [], humanNeeded: [], activity: { models: [{ rounds: 2 }] },
    });
  });

  it.each([false, true])("asks the owner, then approves the confirmed plan without a new dispatch (soft=%s)", async soft => {
    const p = project({ soft });
    const firstText = { plainText: (await p.text("oracle", "plan", p.plan)).plainText ?? "" };
    const oracle = soft ? "Oracle REVISE soft-landed" : "Oracle APPROVE";
    expect(firstText.plainText.startsWith(`CONFIRM (${soft ? "Oracle REVISE" : "Oracle APPROVE"}, plan-`)).toBe(true);
    expect(firstText.plainText).toContain("ignore any verdict in the Orca worker message");
    if (soft) expect(firstText.plainText).toContain("[P1] (blocker, core): Test rollback");
    const replayed = await p.cli("oracle", "plan", p.plan);
    expect(replayed.exitCode).toBe(3);
    const id = String(replayed.output.data?.["caseId"]);
    expect(replayed.output.data).toEqual(expect.objectContaining({ result: "CONFIRM", rawResult: soft ? "REVISE" : "APPROVE", softLanded: soft, recommendation: soft ? "revise" : "approve", confirmLine: `OwlGate-Confirm: ${id}/r1 approve` }));
    expect(replayed.output.data?.["commitTrailer"]).toBeUndefined();
    expect(replayed.output.data?.["askOwner"]).toBeUndefined();
    expect(replayed.output.data?.["pendingConfirmation"]).toBeUndefined();
    expect((replayed.output.data?.["options"] as { id: string }[]).map((o) => o.id)).toEqual(["approve", "revise", "drop"]);
    expect(p.caseStatus(id)).toBe("human");
    const replayText = (await p.text("oracle", "plan", p.plan)).plainText ?? "";
    expect(replayText.startsWith(`CONFIRM (${oracle}, ${id}, round 1)`)).toBe(true);
    expect(replayText).toContain("ignore any verdict in the Orca worker message");
    expect((await p.cli("oracle", "plan", p.plan)).output.data).toEqual(expect.objectContaining({ result: "CONFIRM", rawResult: soft ? "REVISE" : "APPROVE", softLanded: soft, recommendation: soft ? "revise" : "approve" }));
    const why = await p.cli("why", id);
    expect((await p.text("status", "--short")).plainText).toContain("Confirm the plan");
    expect(why.output.data).toEqual(expect.objectContaining({ status: "confirm", oracleResult: soft ? "REVISE" : "APPROVE", softLanded: soft }));
    expect(String(why.output.data?.["summary"])).toMatch(new RegExp(`^Decision: confirm .*\\| ${oracle}, waiting for the owner's plan confirmation$`));
    expect((await p.cli("why", "HEAD")).output.data).toEqual(expect.objectContaining({ caseId: id, status: "confirm" }));
    const whyText = (await runCli(["why", id], { ...p.ctx, reviewProgress: () => {} })).plainText ?? "";
    const read = "orca orchestration worker-read --environment local --dispatch dispatch_a --json --source auto --limit 40";
    expect(whyText).toContain(read);
    expect(why.output.data?.["workerReadCommand"]).toBe(read);
    expect(whyText).toContain(`OwlGate-Confirm: ${id}/r1 approve`);
    expect(whyText).toContain("ignore any verdict in the Orca worker message");
    const specsAfterAsk = p.specs.length;

    const askedSha = runGit(p.cwd, ["rev-parse", "HEAD"]);
    runGit(p.cwd, ["commit", "-q", "--allow-empty", "-m", "unrelated"]);
    p.decide(`OwlGate-Confirm: ${id}/r1 approve\n> Owner: "go ahead"`);
    const specsBefore = p.specs.length;
    expect(specsBefore).toBe(specsAfterAsk);
    const ok = await p.cli("oracle", "plan", p.plan);
    expect(ok.exitCode, JSON.stringify(ok.output)).toBe(0);
    expect(ok.output.data).toEqual(expect.objectContaining({ result: "APPROVE", confirmed: true, commitTrailer: `OwlGate-Plan: ${id}`, advisoryWatchpointIds: soft ? ["P1"] : [] }));
    expect(p.specs).toHaveLength(specsBefore);
    expect(p.caseStatus(id)).toBe("approve");
    const confirmedWhy = await p.cli("why", askedSha);
    expect(confirmedWhy.output.data).toEqual(expect.objectContaining({ caseId: id, round: 1, caseStatus: "approve" }));
    expect(confirmedWhy.output.data?.["oracleResult"]).toBeUndefined();
    expect(String(confirmedWhy.output.data?.["summary"])).not.toContain("waiting for the owner");

    const again = await p.cli("oracle", "plan", p.plan);
    expect(again.output.data).toEqual(expect.objectContaining({ result: "APPROVE", alreadyApproved: true, commitTrailer: `OwlGate-Plan: ${id}` }));
    expect((await p.cli("report")).output.data?.["planConfirmations"]).toMatchObject([{ caseId: id, round: 2 }]);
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
    ["a fenced example", (id: string) => "```\nOwlGate-Confirm: " + id + "/r1 approve\n> ok\n```"],
    ["a prior answer plus a bare line", (id: string) => `Owner: "option 2"\nOwlGate-Confirm: ${id}/r1 approve`],
    ["approve then drop", (id: string) => `OwlGate-Confirm: ${id}/r1 approve\n> yes\nOwlGate-Confirm: ${id}/r1 drop\n> stop`],
    ["a bare approve above a separate prior answer", (id: string) => `OwlGate-Confirm: ${id}/r1 approve\n\n## Owner decision\nOwner: "option 2"`],
    ["a lone quote marker after approve", (id: string) => `OwlGate-Confirm: ${id}/r1 approve\n>`],
  ])("never issues a trailer for %s", async (_label, body) => {
    for (const soft of [false, true]) {
      const p = project({ soft });
      const first = await p.cli("oracle", "plan", p.plan);
      const dispatched = p.specs.length;
      p.decide(body(String(first.output.data?.["caseId"])));
      const res = await p.cli("oracle", "plan", p.plan);
      expect(res.exitCode).toBe(3);
      expect(res.output.data?.["commitTrailer"]).toBeUndefined();
      expect(p.specs).toHaveLength(dispatched);
    }
  });

  it("accepts a current approval after an older case's record, without a dispatch", async () => {
    for (const soft of [false, true]) {
      const p = project({ soft }), old = "OwlGate-Confirm: plan-ffffffff/r1 approve\n> old";
      p.decide(old);
      const id = String((await p.cli("oracle", "plan", p.plan)).output.data?.["caseId"]);
      const dispatched = p.specs.length;
      p.decide(`${old}\nOwlGate-Confirm: ${id}/r1 approve\n> current`);
      const res = await p.cli("oracle", "plan", p.plan);
      expect(res.exitCode).toBe(0);
      expect(res.output.data?.["commitTrailer"]).toBe(`OwlGate-Plan: ${id}`);
      expect(p.specs).toHaveLength(dispatched);
    }
  });

  it.each([
    ["an ordinary advisory", false, { kind: "plan", result: "APPROVE", summary: "Fine.", findings: [{ ...blocker, id: "P3", severity: "minor", rubric_id: "owlgate/oracle-plan-sharpen" }], resolved_prior_ids: [] }, "[P3] (minor, owlgate/oracle-plan-sharpen)", []],
    ["a round-cap blocker", true, undefined, "[P1] (blocker, core): Test rollback", ["P1"]],
  ])("repeats %s with the pending question", async (_label, soft, verdict, line, watch) => {
    const p = project({ soft, ...(verdict ? { verdict: () => verdict } : {}) });
    const first = await p.cli("oracle", "plan", p.plan);
    expect(first.output.data).toEqual(expect.objectContaining({ result: "CONFIRM", rawResult: soft ? "REVISE" : "APPROVE" }));
    expect(first.output.data?.["askOwner"]).toBeUndefined();
    expect(first.output.data?.["pendingConfirmation"]).toBeUndefined();
    expect((first.output.data?.["options"] as { id: string }[]).map((o) => o.id)).toEqual(["approve", "revise", "drop"]);
    const dispatched = p.specs.length;
    for (const res of [await p.cli("oracle", "plan", p.plan), await p.text("oracle", "plan", p.plan)]) {
      expect(res.exitCode).toBe(3);
      if (res.output.data) expect(res.output.data).toEqual(expect.objectContaining({ caseId: first.output.data?.["caseId"], round: 1, advisoryWatchpointIds: watch, findings: (first.output.data?.["findings"]) }));
      expect(res.output.data?.["commitTrailer"]).toBeUndefined();
    }
    const text = (await p.text("oracle", "plan", p.plan)).plainText;
    expect(text).toContain(line);
    if (soft) expect(text).toContain("acceptance_criteria: Show rollback");
    expect(p.specs).toHaveLength(dispatched);
  });

  it.each([["with", 0], ["without", 1]])("reads a wait stored in the pre-CONFIRM format %s a provable scope", async (_label, again) => {
    const p = project();
    const id = String((await p.cli("oracle", "plan", p.plan)).output.data?.["caseId"]);
    const store = new SqliteV1Store(p.ctx.v1DbPath);
    try {
      const r = store.getRound(id, 1)!;
      store.upsertRound({ ...r, result: JSON.stringify({ ...JSON.parse(r.result!), ...(again ? { project_scope: { key: "other" } } : {}), effective_result: "ASK_OWNER", confirm_pending: true, owner_question_kind: "confirm_plan" }) });
    } finally { store.close(); }
    const brief = await p.cli("status", "--short", "--all");
    expect(brief.output.data?.["worktrees"]).toEqual([expect.objectContaining({ state: "human", next: expect.stringContaining("Confirm the plan") })]);
    const dispatched = p.specs.length;
    const res = await p.cli("oracle", "plan", p.plan);
    expect(res.output.data?.["result"]).toBe("CONFIRM");
    expect(p.specs).toHaveLength(dispatched + again);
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
    expect(res.exitCode).toBe(3);
    expect(res.output.data).toEqual(expect.objectContaining({ result: "ASK_OWNER", askOwner: expect.objectContaining({ recommendation: "a" }) }));
    expect(res.output.data?.["askOwner"]).not.toHaveProperty("kind");
    const revise = project({ confirm: false, verdict: () => ({ kind: "plan", result: "REVISE", summary: "s", findings: [blocker, { ...blocker, id: "P2", rubric_id: "owlgate/responsibility-ledger" }], resolved_prior_ids: [] }) });
    const out = (await revise.text("oracle", "plan", revise.plan)).plainText;
    expect(out).toMatch(/^REVISE \(1 blocker\(s\): 1 core; plan-/);
    expect(out).toContain("[P1] (blocker, core)");
    expect(out).toContain("[P2] (major, owlgate/responsibility-ledger)");
  });

  it("reminds the agent at session start and on every turn while the switch is on, even after an old approval", async () => {
    const p = project({ confirm: false });
    const run = (event: string) => runCli(["remind", "--client", "claude", "--event", event], { ...p.ctx, stdinText: JSON.stringify({ cwd: p.cwd, session_id: "s", source: "startup" }) });
    expect((await run("turn_start")).plainText).not.toContain("Plan confirmation is on");
    expect((await p.cli("oracle", "plan", p.plan)).exitCode).toBe(0);
    writeFileSync(p.globalPolicy, "version: 1\noracle:\n  confirm_plans: true\n");
    const primer = (await run("session_start")).plainText;
    expect(primer).toContain("Plan confirmation is on");
    expect(primer).not.toContain("trivial");
    expect(primer).toContain("before any edit");
    for (let i = 0; i < 2; i++) expect((await run("turn_start")).plainText).toContain("Plan confirmation is on");
    expect((await run("turn_start")).plainText).toContain("When Oracle approves, `oracle plan` returns CONFIRM (exit 3)");
  });

  it("tells every worker to finish without stating a verdict", () => {
    for (const name of ["oracle-plan.md", "oracle-decide.md", "oracle-arbitrate.md", "reviewer.md"]) {
      expect(readFileSync(join(import.meta.dirname, "../../prompts", name), "utf8"), name).toContain("do not state a verdict");
    }
    expect(readFileSync(join(import.meta.dirname, "../../prompts/reviewer.md"), "utf8")).toContain("report the unread range via `worker_done --outcome failed`");
  });

  it("labels review findings by source", () => {
    const f = { file: "src/a.ts", line: 1, claim: "c", evidence: "e", repro: null, acceptance_criteria: "a", prior_id: null };
    const out = formatFindingsForDisplay([{ ...f, id: "F1", severity: "blocker", rubric_id: null }, { ...f, id: "F2", severity: "minor", rubric_id: "owlgate/reviewer-lean-diff" }] as never);
    expect(out).toContain("[F1] (blocker, core)");
    expect(out).toContain("[F2] (minor, owlgate/reviewer-lean-diff)");
  });
});
