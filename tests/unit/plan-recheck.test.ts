import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runCli } from "../../src/apps/cli/index.js";
import { blocker, planProject, planText, revise, verdict } from "../helpers/plan-project.js";

const cleanup: (() => void)[] = [];
afterEach(() => { while (cleanup.length) cleanup.pop()!(); });
type Project = ReturnType<typeof planProject>;
const project = (opts?: Parameters<typeof planProject>[1]) => planProject(cleanup, opts);
const limit = (n: number, confirm = false) => `oracle:\n  plan_max_rounds: ${n}\n  confirm_plans: ${confirm}\n`;
const version = (n: number, tail = "") => planText("Read the local log and print one line.", `Run the unit tests and check that no job is scheduled in case ${n}.`, tail);
const APPROVE = verdict("APPROVE"), P1 = blocker("P1", "Tests"), P2 = blocker("P2", "Tests");
const again = (id: string) => blocker(id, "Tests", { prior_id: id });
const pause = (p: Project) => p.store((s) => s.setSetting("paused", "1"));
const editRound = (p: Project, caseId: string, change: object) => p.store((s) => {
  const round = s.getRound(caseId, 1)!;
  s.upsertRound({ ...round, result: JSON.stringify({ ...JSON.parse(round.result!), ...change }) });
});

describe("the round limit counts every open blocker", () => {
  it.each([false, true])("keeps a plan in rework while an open blocker was left out (confirm_plans: %s)", async (confirm) => {
    const p = project({ policy: limit(2, confirm) });
    await p.ask(version(1), revise([P1]));
    expect(await p.ask(version(2), revise([again("P1"), P2]))).toMatchObject({ exit: 1, round: 2 });
    const third = await p.ask(version(3), revise([again("P1")]));
    expect(third).toMatchObject({ exit: 1, result: "REVISE", round: 3, data: { softLanded: false, stillOpen: [{ id: "P2", section: "Tests", claim: "Problem P2", acceptanceCriteria: "Fix P2" }] } });
    expect(third.trailer).toBeUndefined();
    expect(p.store((s) => s.listFindings(third.caseId, "open")).map((f) => f.findingId).sort()).toEqual(["P1", "P2"]);
  });

  it("names the omitted blocker in the text, apart from the findings of this round", async () => {
    const p = project();
    await p.ask(version(1), revise([P1]));
    await p.ask(version(2), revise([again("P1"), P2]));
    writeFileSync(p.plan, version(3));
    p.state.oracle = revise([again("P1")]);
    const { plainText } = await runCli(["oracle", "plan", p.plan], p.ctx as Parameters<typeof runCli>[1]);
    expect(plainText).toMatch(/Still open from an earlier round, not repeated by Oracle: \[P2\] \[Tests\]: Problem P2\n\s+acceptance_criteria: Fix P2/);
    expect(plainText).not.toContain("- [P2]");
  });

  it.each(["P2", "P9"])("keeps one record for a blocker that continues under the ID %s", async (id) => {
    const p = project(), { caseId } = await p.ask(version(1), revise([P1, P2]));
    const second = await p.ask(version(2), revise([blocker(id, "Tests", { prior_id: "P1", claim: "Problem P1, again" })]));
    expect(second).toMatchObject({ exit: 1, result: "REVISE", data: { findings: [{ id: "P1" }], stillOpen: [{ id: "P2", claim: "Problem P2" }] } });
    expect(p.store((s) => s.listFindings(caseId, "open")).map((f) => [f.findingId, f.claim]).sort()).toEqual([["P1", "Problem P1, again"], ["P2", "Problem P2"]]);
    expect(await p.ask(version(3), revise([again("P1")], ["P2"]))).toMatchObject({ exit: 0, result: "APPROVE", data: { softLanded: true, advisoryWatchpointIds: ["P1"] } });
  });

  it.each([false, true])("lists every blocker that the limit let through, also when the answer is read again (confirm_plans: %s)", async (confirm) => {
    const p = project({ policy: limit(2, confirm) });
    await p.ask(version(1), revise([P1]));
    await p.ask(version(2), revise([again("P1"), P2]));
    const third = await p.ask(version(3), revise([again("P2")]));
    expect(third).toMatchObject({ result: confirm ? "CONFIRM" : "APPROVE", data: { softLanded: true, advisoryWatchpointIds: ["P2", "P1"] } });
    expect(third.data["stillOpen"]).toBeUndefined();
    if (!confirm) return;
    const waiting = await p.ask(version(3), APPROVE);
    expect(waiting).toMatchObject({ result: "CONFIRM", dispatched: 0 });
    expect((waiting.data["findings"] as { id: string }[]).map((f) => f.id)).toEqual(["P2", "P1"]);
  });

  it.each([["resolved", revise([again("P1")], ["P2"])], ["raised again", revise([again("P1"), again("P2")])]])("applies the limit once the other blocker was %s", async (_name, answer) => {
    const p = project();
    await p.ask(version(1), revise([P1]));
    await p.ask(version(2), revise([again("P1"), P2]));
    expect(await p.ask(version(3), answer)).toMatchObject({ exit: 0, result: "APPROVE", data: { softLanded: true } });
  });
});

describe("a pause stops every new dispatch", () => {
  it("starts no second Oracle after an unusable answer, and continues the case after resume", async () => {
    const p = project(), { caseId } = await p.ask(version(1), revise([P1]));
    p.state.during = () => { p.state.during = null; pause(p); };
    const stopped = await p.ask(version(2), JSON.stringify(APPROVE));
    expect(stopped).toMatchObject({ exit: 3, result: "INVALID_ORACLE_CONCLUSION", dispatched: 1, caseId, error: { message: expect.stringContaining("paused") } });
    expect(stopped.trailer).toBeUndefined();
    expect(p.store((s) => s.getCase(caseId)?.status)).toBe("human");
    await p.run(["resume"]);
    expect(await p.ask(version(2), verdict("APPROVE", { resolved_prior_ids: ["P1"] }))).toMatchObject({ exit: 0, result: "APPROVE", dispatched: 1, caseId });
  });

  it("keeps the reason of a failed worker when the pause came before its retry", async () => {
    const p = project();
    let starts = 0;
    p.ctx.orca.workerStart = async () => { starts += 1; return { status: "ready", recoverableStartUnknown: false, dispatchId: "first", terminal: "term_a", notes: [] }; };
    p.ctx.orca.workerRead = async () => ({ ok: true, dispatchId: "first", workerState: "failed", dispatchState: "failed", outcome: "failed", attention: [] });
    p.ctx.orca.workerRelease = async ({ dispatchId }) => { pause(p); return { ok: true, dispatchId, state: "released" }; };
    expect(await p.ask(version(1), APPROVE)).toMatchObject({ exit: 10, result: "ORCA_WORKER_FAILED" });
    expect(starts).toBe(1);
    expect(p.store((s) => s.listCases({ status: "running" }))).toEqual([]);
  });

  it.each([["review", ["review"]], ["plan", ["oracle", "plan"]]])("starts no %s when the pause came before the first start", async (_name, args) => {
    const p = project(), list = p.ctx.orca.listModels!;
    p.commit({ "src/a.ts": "changed\n" });
    writeFileSync(p.plan, version(1));
    const command = args.length > 1 ? [...args, p.plan] : args;
    p.ctx.orca.listModels = async (agent) => { pause(p); return await list(agent); };
    const res = await p.run(command);
    expect(res).toMatchObject({ exit: 2, result: "PAUSED", dispatched: 0 });
    expect(res.statuses).not.toContain("success");
    expect(p.store((s) => s.listCases({ status: "running" }))).toEqual([]);
    p.ctx.orca.listModels = list;
    await p.run(["resume"]);
    expect(await p.run(command)).toMatchObject({ exit: 0, dispatched: 1 });
  });
});

describe("an approval is reused only while it still counts as evidence", () => {
  it("judges a plan again after another branch of this worktree judged a later version of the file", async () => {
    const p = project({ policy: 'oracle:\n  require_plan_for: ["guard/**"]\n' });
    await p.ask(version(1), APPROVE);
    p.git("switch", "-qc", "other");
    await p.ask(version(2), revise([P1]));
    p.git("switch", "-q", "feature");
    const second = await p.ask(version(1), APPROVE);
    p.commit({ "guard/input.ts": "changed\n" }, second.trailer);
    expect(await p.run(["review"])).toMatchObject({ exit: 0, result: "PASS", dispatched: 1 });
    expect(second).toMatchObject({ exit: 0, result: "APPROVE", dispatched: 1 });
  });

  it("judges a plan again after its approval commit was amended, but not after a later commit", async () => {
    const p = project({ policy: 'oracle:\n  require_plan_for: ["guard/**"]\n' });
    p.commit({ "src/a.ts": "one\n" });
    const first = await p.ask(version(1), APPROVE);
    p.commit({ "src/a.ts": "two\n" });
    expect(await p.ask(version(1), APPROVE)).toMatchObject({ dispatched: 0, caseId: first.caseId });
    p.git("reset", "-q", "--soft", "HEAD~2");
    p.git("commit", "-qm", "rewritten");
    const second = await p.ask(version(1), APPROVE);
    expect(second).toMatchObject({ exit: 0, dispatched: 1 });
    p.commit({ "guard/input.ts": "changed\n" }, second.trailer);
    expect(await p.run(["review"])).toMatchObject({ exit: 0, result: "PASS" });
  });

  it("judges a plan again when an older round shows neither its rules nor its round limit", async () => {
    const p = project(), { caseId } = await p.ask(version(1), APPROVE);
    editRound(p, caseId, { plan_rules: undefined, plan_max_rounds: undefined });
    expect(await p.ask(version(1), APPROVE)).toMatchObject({ dispatched: 1 });
  });

  it.each([[false, 1, 0], [false, 2, 1], [true, 1, 0], [true, 2, 1]])("compares the stored round limit of an older round (confirm_plans: %s, limit now %i)", async (confirm, now, dispatched) => {
    const p = project({ policy: limit(1, confirm) }), { caseId } = await p.ask(version(1), revise([P1]));
    editRound(p, caseId, { plan_rules: undefined });
    p.main({ "docs/x.md": "x\n", ".owlgate/policy.yaml": `version: 1\n${limit(now, confirm)}` });
    expect(await p.ask(version(1), revise([P1]))).toMatchObject({ dispatched });
  });
});

describe("what counts as the same basis", () => {
  const decision = (text: string) => version(1, `\n## Owner decision\n${text}\n`);
  it.each([
    ["a longer last line", "Only project A", "Only project A and B", 1],
    ["another subheading", "Go ahead.\n### Until Friday\nOnly project A", "Go ahead.\n### Until Sunday\nOnly project A", 1],
    ["a new line", "Only project A", "Only project A\nUse the short text.", 2],
  ])("handles an owner decision with %s", async (_name, before, after, round) => {
    const p = project();
    await p.ask(decision(before), revise([P1]));
    expect(await p.ask(decision(after).replace("case 1", "case 2"), revise([P1]))).toMatchObject({ round, dispatched: 1 });
  });

  it.each([["plan", "oracle", 1], ["review", "reviewer", 0]])("compares the owner's own rubrics for the stage %s", async (stage, role, dispatched) => {
    const p = project(), dir = join(p.box, "rubrics");
    const rubric = (enforcement: string) => writeFileSync(join(dir, "own.md"), `---\nid: user/own\nversion: 1\ndescription: Own rule.\nroles: [${role}]\nstages: [${stage}]\npaths: ["**/*"]\ndefault_enforcement: ${enforcement}\n---\n\nName the caller.\n`);
    mkdirSync(dir);
    rubric("advisory");
    await p.ask(version(1), APPROVE);
    expect(await p.ask(version(1), APPROVE)).toMatchObject({ dispatched: 0 });
    rubric("blocking");
    expect(await p.ask(version(1), APPROVE)).toMatchObject({ exit: 0, dispatched });
  });

  it("ignores the owner's own rubric while the policy switches it off", async () => {
    const p = project({ policy: "rubrics:\n  items:\n    user/own:\n      enforcement: off\n" }), dir = join(p.box, "rubrics");
    const rubric = (text: string) => writeFileSync(join(dir, "own.md"), `---\nid: user/own\nversion: 1\ndescription: Own rule.\nroles: [oracle]\nstages: [plan]\npaths: ["**/*"]\ndefault_enforcement: advisory\n---\n\n${text}\n`);
    mkdirSync(dir);
    rubric("Name the caller.");
    await p.ask(version(1), APPROVE);
    rubric("Name every caller.");
    expect(await p.ask(version(1), APPROVE)).toMatchObject({ dispatched: 0, data: { alreadyApproved: true } });
  });
});
