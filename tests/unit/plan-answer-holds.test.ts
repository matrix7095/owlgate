import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { OrcaWorkerReadResult } from "../../src/ports/orca.js";
import { blocker, planProject, planText, revise, verdict } from "../helpers/plan-project.js";

const cleanup: (() => void)[] = [];
afterEach(() => { while (cleanup.length) cleanup.pop()!(); });
type Project = ReturnType<typeof planProject>;
const project = (opts?: Parameters<typeof planProject>[1]) => planProject(cleanup, opts);
const limit = (n: number, confirm = false) => `oracle:\n  plan_max_rounds: ${n}\n  confirm_plans: ${confirm}\n`;
const version = (n: number, tail = "") => planText("Read the local log and print one line.", `Run the unit tests and check that no job is scheduled in case ${n}.`, tail);
const confirmed = (caseId: string) => version(1, `\n## Owner decision\nOwlGate-Confirm: ${caseId}/r1 approve\nOwner: "Go ahead."\n`);
const APPROVE = verdict("APPROVE"), P1 = blocker("P1", "Tests"), P2 = blocker("P2", "Tests"), REVISE = revise([P1]);
const GUARD = 'oracle:\n  require_plan_for: ["guard/**"]\n';
const open = (p: Project, id: string) => p.store((s) => s.listFindings(id, "open")).map((f) => f.findingId).sort();
const attached = (p: Project, id: string) => p.specs.at(-1)!.includes(join("cases", id));
const amend = (p: Project) => { writeFileSync(join(p.root, "src/a.ts"), "rewritten\n"); p.git("add", "-A"); p.git("commit", "-q", "--amend", "-m", "rewritten"); };
const withHost = (policy = "") => {
  const p = project({ policy });
  p.git("remote", "add", "origin", "https://source.example.invalid/org/sample.git");
  return p;
};
const moveHost = (p: Project) => { p.git("remote", "set-url", "origin", "https://other.example.invalid/org/sample.git"); };
const forgetProject = (p: Project, caseId: string) => p.store((s) => {
  const round = s.getRound(caseId, 1)!, { project_source: known, ...rest } = JSON.parse(round.result!);
  expect(known).toBeTruthy();
  s.upsertRound({ ...round, result: JSON.stringify(rest) });
});
const ORIGINS = ["same host", "other host", "no recorded project"];
const change = (p: Project, origin: string, caseId: string) => { if (origin === "other host") moveHost(p); if (origin === "no recorded project") forgetProject(p, caseId); };

describe("an answer counts only for the project that it was given for", () => {
  it.each(ORIGINS)("approved plan: %s", async (origin) => {
    const p = withHost(), { caseId } = await p.ask(version(1), APPROVE);
    change(p, origin, caseId);
    expect(await p.ask(version(1), REVISE)).toMatchObject(origin === "same host" ? { exit: 0, dispatched: 0, caseId } : { exit: 1, dispatched: 1 });
  });

  it.each(ORIGINS)("waiting confirmation: %s", async (origin) => {
    const p = withHost(limit(2, true)), { caseId } = await p.ask(version(1), APPROVE);
    change(p, origin, caseId);
    const res = await p.ask(confirmed(caseId), REVISE);
    expect(res).toMatchObject(origin === "same host" ? { exit: 0, dispatched: 0, caseId } : { exit: 1, dispatched: 1 });
    if (origin !== "same host") expect(res.trailer).toBeUndefined();
  });

  it.each(ORIGINS)("required plan: %s", async (origin) => {
    const p = withHost(GUARD), plan = await p.ask(version(1), APPROVE);
    change(p, origin, plan.caseId);
    p.commit({ "guard/input.ts": "changed\n" }, plan.trailer);
    expect(await p.run(["review"])).toMatchObject(origin === "same host" ? { exit: 0, dispatched: 1, result: "PASS" } : { exit: 2, dispatched: 0, result: "PLAN_REQUIRED" });
  });

  it.each(ORIGINS.flatMap((origin) => [[origin, "named"], [origin, "latest"]]))("optional plan: %s, %s", async (origin, how) => {
    const p = withHost(), plan = await p.ask(version(1), APPROVE);
    change(p, origin!, plan.caseId);
    p.commit({ "src/a.ts": "changed\n" }, how === "named" ? plan.trailer : undefined);
    expect(await p.run(["review"])).toMatchObject({ exit: 0, dispatched: 1 });
    expect(attached(p, plan.caseId)).toBe(origin === "same host");
  });

  it.each(ORIGINS)("passed review that needed the plan: %s", async (origin) => {
    const p = withHost(GUARD), plan = await p.ask(version(1), APPROVE);
    p.commit({ "guard/input.ts": "changed\n" }, plan.trailer);
    expect(await p.run(["review"])).toMatchObject({ exit: 0, result: "PASS" });
    change(p, origin, plan.caseId);
    expect(await p.run(["review"])).toMatchObject({ exit: origin === "same host" ? 0 : 2, dispatched: 0 });
  });

  it("records no pass when the host changes while a review with a required plan runs", async () => {
    const p = withHost(GUARD), plan = await p.ask(version(1), APPROVE);
    p.commit({ "guard/input.ts": "changed\n" }, plan.trailer);
    p.state.during = () => moveHost(p);
    const res = await p.run(["review"]);
    expect(res).toMatchObject({ exit: 2, result: "PLAN_EVIDENCE_CHANGED", dispatched: 1 });
    expect(res.statuses).not.toContain("success");
    expect(p.store((s) => s.listCases({ kind: "review", status: "pass" }))).toEqual([]);
  });

  it.each([["same host", 0], ["other host", 1]])("interrupted first review: %s", async (origin, dispatched) => {
    const p = withHost(), before = new Set(process.listeners("exit"));
    const read = p.ctx.orca.workerRead!;
    let finish!: () => void;
    const held = new Promise<void>((resolve) => { finish = resolve; });
    const reading = new Promise<void>((resolve) => {
      p.ctx.orca.workerRead = async (req): Promise<OrcaWorkerReadResult> => { resolve(); await held; return await read(req); };
    });
    p.ctx.orca.workerSucceeded = async () => true;
    const first = p.ask(version(1), APPROVE);
    await reading;
    for (const listener of process.listeners("exit")) if (!before.has(listener)) (listener as () => void)();
    p.ctx.orca.workerRead = read;
    if (origin === "other host") moveHost(p);
    const count = p.specs.length, second = await p.ask(version(1), REVISE);
    expect(p.specs.length - count).toBe(dispatched);
    expect(second).toMatchObject(dispatched ? { exit: 1, result: "REVISE" } : { exit: 0, result: "APPROVE" });
    finish();
    await first;
  });
});

describe("an approval must answer every open blocker", () => {
  const partial = (...ids: string[]) => verdict("APPROVE", { resolved_prior_ids: ids });
  it.each([[2, false, ["P1"]], [3, false, ["P1"]], [2, true, ["P1"]], [2, false, []], [2, true, []]])("keeps the plan in rework (limit %i, confirm_plans %s, resolved %j)", async (max, confirm, ids) => {
    const p = project({ policy: limit(max, confirm) }), left = ["P1", "P2"].filter((id) => !ids.includes(id));
    await p.ask(version(1), revise([P1, P2]));
    const res = await p.ask(version(2), partial(...ids));
    expect(res).toMatchObject({ exit: 1, result: "REVISE", round: 2, dispatched: 2, data: { rawResult: "APPROVE", softLanded: false, stillOpen: left.map((id) => ({ id })) } });
    expect(res.trailer).toBeUndefined();
    expect(open(p, res.caseId)).toEqual(left);
    expect(JSON.parse(p.store((s) => s.getRound(res.caseId, 2))!.result!)).toMatchObject({ result: "APPROVE", effective_result: "REVISE" });
    expect((await p.run(["why", res.caseId])).data).toMatchObject({ status: "revise" });
  });

  it.each([false, true])("approves when every blocker is resolved (confirm_plans %s)", async (confirm) => {
    const p = project({ policy: limit(2, confirm) });
    await p.ask(version(1), revise([P1, P2]));
    const res = await p.ask(version(2), partial("P1", "P2"));
    expect(res).toMatchObject({ exit: confirm ? 3 : 0, result: confirm ? "CONFIRM" : "APPROVE", dispatched: 1 });
    expect(open(p, res.caseId)).toEqual([]);
  });

  it("asks once for the missing answer and takes the corrected one", async () => {
    const p = project();
    await p.ask(version(1), revise([P1, P2]));
    p.state.during = () => { p.state.oracle = partial("P1", "P2"); };
    expect(await p.ask(version(2), partial("P1"))).toMatchObject({ exit: 0, result: "APPROVE", dispatched: 2 });
    expect(p.specs.at(-1)).toContain("an approval must answer every prior open blocker, but P2 is missing");
  });

  it.each([[["P2"], true], [[], false]])("applies the round limit to what was left out (resolved %j)", async (ids, softLanded) => {
    const p = project();
    await p.ask(version(1), revise([P1]));
    await p.ask(version(2), revise([blocker("P1", "Tests", { prior_id: "P1" }), P2]));
    const res = await p.ask(version(3), partial(...ids));
    expect(res).toMatchObject(softLanded ? { exit: 0, result: "APPROVE", data: { softLanded, advisoryWatchpointIds: ["P1"] } } : { exit: 1, result: "REVISE", data: { softLanded, stillOpen: [{ id: "P1" }, { id: "P2" }] } });
  });

  it("shows the owner Oracle's own verdict when the limit let a left-out blocker through", async () => {
    const p = project({ policy: limit(2, true) });
    await p.ask(version(1), revise([P1]));
    await p.ask(version(2), revise([blocker("P1", "Tests", { prior_id: "P1" }), P2]));
    const waiting = { exit: 3, result: "CONFIRM", data: { rawResult: "APPROVE", softLanded: true, advisoryWatchpointIds: ["P1"] } };
    const res = await p.ask(version(3), partial("P2"));
    expect(res).toMatchObject(waiting);
    expect(await p.ask(version(3), REVISE)).toMatchObject({ ...waiting, dispatched: 0 });
    expect((await p.run(["why", res.caseId])).data).toMatchObject({ status: "confirm", oracleResult: "APPROVE", softLanded: true });
  });

  it("does not ask for the blockers of another plan", async () => {
    const p = project(), { caseId } = await p.ask(version(1), revise([P1, P2]));
    p.state.during = () => { p.state.oracle = APPROVE; };
    const res = await p.ask(version(2), verdict("APPROVE", { same_plan: false }));
    expect(res).toMatchObject({ exit: 0, result: "APPROVE", round: 1, dispatched: 2 });
    expect(res.caseId).not.toBe(caseId);
  });
});

describe("an answer counts only while its commit is in the history", () => {
  it.each([["the same commit", 0], ["a later commit", 0], ["an amended commit", 1], ["a later version on another branch", 1]])("waiting confirmation after %s", async (what, dispatched) => {
    const p = project({ policy: limit(2, true) });
    p.commit({ "src/a.ts": "one\n" });
    const { caseId } = await p.ask(version(1), APPROVE);
    if (what === "a later commit") p.commit({ "src/a.ts": "two\n" });
    if (what === "an amended commit") amend(p);
    if (what === "a later version on another branch") { p.git("switch", "-qc", "other"); await p.ask(version(2), REVISE); p.git("switch", "-q", "feature"); }
    expect(await p.ask(confirmed(caseId), REVISE)).toMatchObject(dispatched ? { exit: 1, result: "REVISE", dispatched } : { exit: 0, result: "APPROVE", dispatched, caseId });
  });

  it.each([["named", false], ["latest", false], ["named", true], ["latest", true]])("optional plan, %s (amended: %s)", async (how, amended) => {
    const p = project();
    p.commit({ "src/a.ts": "one\n" });
    const plan = await p.ask(version(1), APPROVE);
    if (amended) amend(p);
    p.commit({ "src/b.ts": "b\n" }, how === "named" ? plan.trailer : undefined);
    expect(await p.run(["review"])).toMatchObject({ exit: 0, dispatched: 1 });
    expect(attached(p, plan.caseId)).toBe(!amended);
  });

  it("attaches no other plan in place of a named one that no longer holds", async () => {
    const p = project();
    p.commit({ "src/a.ts": "one\n" });
    const plan = await p.ask(version(1), APPROVE);
    amend(p);
    const file = join(p.box, "other.md");
    writeFileSync(file, planText("Change another line.", "Run its tests."));
    const other = await p.run(["oracle", "plan", file]);
    p.commit({ "src/b.ts": "b\n" }, plan.trailer);
    expect(await p.run(["review"])).toMatchObject({ exit: 0, dispatched: 1 });
    expect([attached(p, plan.caseId), attached(p, other.caseId)]).toEqual([false, false]);
  });
});
