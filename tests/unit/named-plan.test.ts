import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { blocker, planProject, planText, revise, verdict } from "../helpers/plan-project.js";

const cleanup: (() => void)[] = [];
afterEach(() => { while (cleanup.length) cleanup.pop()!(); });

const APPROVE = verdict("APPROVE");
const textOf = (name: string) => planText(`Change the ${name} log line.`, `Run the ${name} tests.`);

/** Two approved plans in separate files. B is the newer one. */
async function twoPlans(opts?: Parameters<typeof planProject>[1]) {
  const p = planProject(cleanup, opts);
  const approve = async (name: string) => {
    const file = join(p.box, `${name}.md`);
    writeFileSync(file, textOf(name));
    p.state.oracle = APPROVE;
    const res = await p.run(["oracle", "plan", file]);
    expect(res).toMatchObject({ exit: 0, result: "APPROVE" });
    return { ...res, file };
  };
  const a = await approve("a"), b = await approve("b");
  expect(a.caseId).not.toBe(b.caseId);
  const attached = async () => {
    const res = await p.run(["review"]);
    expect(res).toMatchObject({ exit: 0, result: "PASS", dispatched: 1 });
    const spec = p.specs.at(-1)!, stored = p.store((s) => s.getCase(res.caseId))!;
    const inSpec = [a, b].filter((plan) => spec.includes(join("cases", plan.caseId))).map((plan) => plan.caseId);
    const inCase = [a, b].filter((plan) => stored.planPath === plan.file).map((plan) => plan.caseId);
    expect(inCase).toEqual(inSpec);
    return inSpec;
  };
  return { p, a, b, attached };
}

describe("review attaches the plan that the commits name", () => {
  it("prefers the named plan over a newer approved one", async () => {
    const { p, a, attached } = await twoPlans();
    p.commit({ "src/a.ts": "changed\n" }, a.trailer);
    expect(await attached()).toEqual([a.caseId]);
  });

  it("takes the newest named plan and skips commits that name none", async () => {
    const { p, a, b, attached } = await twoPlans();
    p.commit({ "src/a.ts": "one\n" }, b.trailer);
    p.commit({ "src/a.ts": "two\n" }, a.trailer);
    p.commit({ "src/a.ts": "three\n" });
    expect(await attached()).toEqual([a.caseId]);
  });

  it.each([["no trailer", undefined], ["a malformed value", "OwlGate-Plan: latest"]])("keeps the latest approved plan with %s", async (_name, trailer) => {
    const { p, b, attached } = await twoPlans();
    p.commit({ "src/a.ts": "changed\n" }, trailer);
    expect(await attached()).toEqual([b.caseId]);
  });

  it("attaches no plan when the named one is unknown", async () => {
    const { p, attached } = await twoPlans();
    p.commit({ "src/a.ts": "changed\n" }, "OwlGate-Plan: plan-00000000");
    expect(await attached()).toEqual([]);
  });

  it("attaches no plan when the named one was sent back later", async () => {
    const { p, a, attached } = await twoPlans();
    writeFileSync(a.file, planText("Change the a log line twice.", "Run the a tests."));
    p.state.oracle = revise([blocker("P1", "Tests")]);
    expect(await p.run(["oracle", "plan", a.file])).toMatchObject({ exit: 1 });
    p.commit({ "src/a.ts": "changed\n" }, a.trailer);
    expect(await attached()).toEqual([]);
  });

  it("attaches no plan when the named one belongs to another worktree", async () => {
    const { p, a, attached } = await twoPlans();
    p.store((s) => s.upsertCase({ ...s.getCase(a.caseId)!, worktreePath: "/elsewhere" }));
    p.commit({ "src/a.ts": "changed\n" }, a.trailer);
    expect(await attached()).toEqual([]);
  });

  it("does not carry the plan of passed commits into the next change", async () => {
    const { p, a, b, attached } = await twoPlans();
    p.commit({ "src/a.ts": "one\n" }, a.trailer);
    expect(await attached()).toEqual([a.caseId]);
    p.commit({ "src/a.ts": "two\n" });
    expect(await attached()).toEqual([b.caseId]);
  });

  it("keeps the named plan while the author fixes blockers", async () => {
    const { p, a, attached } = await twoPlans();
    p.commit({ "src/a.ts": "one\n" }, a.trailer);
    p.state.review = { verdict: "BLOCK", findings: [{ id: "F1", severity: "blocker", file: "src/a.ts", line: 1, claim: "Loses data.", evidence: "e", repro: null, acceptance_criteria: "a", prior_id: null }] };
    expect(await p.run(["review"])).toMatchObject({ exit: 1, result: "BLOCK" });
    p.state.review = { resolved_prior_ids: ["F1"] };
    p.commit({ "src/a.ts": "two\n" });
    expect(await attached()).toEqual([a.caseId]);
  });

  it("does not let a hint stand in for required evidence", async () => {
    const { p, a } = await twoPlans({ policy: "oracle:\n  require_plan_for: [\"guard/**\"]\n" });
    p.commit({ "src/a.ts": "changed\n" }, a.trailer);
    p.commit({ "guard/input.ts": "changed\n" });
    expect(await p.run(["review"])).toMatchObject({ exit: 2, result: "PLAN_REQUIRED", dispatched: 0 });
  });
});
