import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { RoundRecord } from "../../src/ports/store.js";
import { blocker, planProject, planText, revise, verdict } from "../helpers/plan-project.js";

const cleanup: (() => void)[] = [];
afterEach(() => { while (cleanup.length) cleanup.pop()!(); });
type Project = ReturnType<typeof planProject>;
const project = (policy = "") => planProject(cleanup, { policy });
const GUARD = '  require_plan_for: ["guard/**"]\n';
const limit = (n: number, extra = "") => `oracle:\n  plan_max_rounds: ${n}\n${extra}`;
const version = (n: number, tail = "") => planText("Read the local log and print one line.", `Run the unit tests and check that no job is scheduled in case ${n}.`, tail);
const confirmed = (caseId: string, round = 1, n = 1) => version(n, `\n## Owner decision\nOwlGate-Confirm: ${caseId}/r${round} approve\nOwner: "Go ahead."\n`);
const APPROVE = verdict("APPROVE"), P1 = blocker("P1", "Tests"), P2 = blocker("P2", "Tests"), REVISE = revise([P1]);
const switchTo = (p: Project, on: boolean) => writeFileSync(join(p.box, "global.yaml"), `version: 1\noracle:\n  confirm_plans: ${on}\n`);
const attached = (p: Project, id: string) => p.specs.at(-1)!.includes(join("cases", id));
const amend = (p: Project) => { writeFileSync(join(p.root, "src/a.ts"), "rewritten\n"); p.git("add", "-A"); p.git("commit", "-q", "--amend", "-m", "rewritten"); };
const finding = (p: Project, caseId: string, id: string) => p.store((s) => s.listFindings(caseId)).find((f) => f.findingId === id);
const guarded = (p: Project, trailer?: string) => p.commit({ "guard/input.ts": "changed\n" }, trailer);
const planPath = (spec: string) => /^- plan_path: `([^`]+)`/m.exec(spec)![1]!;
/** Stores a round as another release or another moment would have left it. */
const rewrite = (p: Project, caseId: string, n: number, change: (result: Record<string, unknown>, round: RoundRecord) => Partial<RoundRecord>) => p.store((s) => {
  const c = s.getCase(caseId)!, round = s.getRound(caseId, n)!, result = JSON.parse(round.result!) as Record<string, unknown>;
  const over = change(result, round);
  expect(s.commitCase({ expected: c, next: c, round: { ...round, result: JSON.stringify(result), ...over } })).toBe(true);
});

describe("Oracle judges the stored copy of the plan", () => {
  const risky = planText("Add a nightly job with retries.", "Run its tests."), harmless = planText("Read one line and exit.", "Run its tests.");
  const byText = (spec: string) => readFileSync(planPath(spec), "utf8").includes("nightly") ? REVISE : APPROVE;

  it.each(["unchanged", "changed", "changed and restored"])("the file is %s before Oracle reads it", async (what) => {
    const p = project(limit(2, GUARD));
    const res = await p.ask(risky, (spec) => {
      if (what !== "unchanged") writeFileSync(p.plan, harmless);
      const answer = byText(spec);
      if (what === "changed and restored") writeFileSync(p.plan, risky);
      return answer;
    });
    expect(res).toMatchObject({ exit: 1, result: "REVISE" });
    expect(res.trailer).toBeUndefined();
    guarded(p, `OwlGate-Plan: ${res.caseId}`);
    expect(await p.run(["review"])).toMatchObject({ exit: 2, result: "PLAN_REQUIRED", dispatched: 0 });
  });

  it.each([false, true])("does not approve a file that changed meanwhile (confirm_plans %s)", async (confirm) => {
    const p = project();
    switchTo(p, confirm);
    p.state.during = () => writeFileSync(p.plan, risky);
    const res = await p.ask(harmless, byText);
    expect(res).toMatchObject({ exit: 2, result: "PLAN_BASIS_CHANGED", dispatched: 1 });
    expect(res.trailer).toBeUndefined();
    p.state.during = null;
    expect(await p.run(["oracle", "plan", p.plan])).toMatchObject({ exit: 1, result: "REVISE", dispatched: 1 });
  });

  it.each([["while the round runs", "PLAN_IN_PROGRESS"], ["after the round ended", "CASE_CHANGED"]])("turns a second submission of the same round away %s", async (when, code) => {
    const p = project(limit(3)), { caseId } = await p.ask(version(1), REVISE), copy = join(p.box, "cases", caseId, "round-2", "plan-snapshot.md");
    let release!: () => void, reached!: () => void, first = true;
    const held = new Promise<void>((resolve) => { release = resolve; }), preparing = new Promise<void>((resolve) => { reached = resolve; });
    const list = p.ctx.orca.listModels!, start = p.ctx.orca.workerStart!;
    p.ctx.orca.listModels = async (...args) => { if (first) { first = false; reached(); await held; } return await list(...args); };
    const slow = p.ask(version(2), APPROVE);
    await preparing;
    if (when === "while the round runs") p.ctx.orca.workerStart = async (req) => { release(); await slow; return await start(req); };
    const res = await p.ask(version(3), verdict("APPROVE", { resolved_prior_ids: ["P1"] }));
    expect(res).toMatchObject({ exit: 0, result: "APPROVE", round: 2, caseId });
    const stored = () => p.store((s) => [s.getCase(caseId), s.getRound(caseId, 2), s.listFindings(caseId)]), before = stored();
    release();
    expect(await slow).toMatchObject({ exit: 2, result: code });
    expect(p.specs).toHaveLength(2);
    expect(readFileSync(copy, "utf8")).toBe(version(3));
    expect(stored()).toEqual(before);
  });

  it("keeps the blockers when the author already works on the file", async () => {
    const p = project();
    p.state.during = () => writeFileSync(p.plan, version(2));
    const first = await p.ask(version(1), REVISE);
    expect(first).toMatchObject({ exit: 1, result: "REVISE", round: 1 });
    p.state.during = null;
    expect(await p.ask(version(2), verdict("APPROVE", { resolved_prior_ids: ["P1"] }))).toMatchObject({ exit: 0, round: 2, caseId: first.caseId });
    expect(planPath(p.specs[1]!)).toBe(join(p.box, "cases", first.caseId, "round-2", "plan-snapshot.md"));
    expect(readFileSync(planPath(p.specs[1]!), "utf8")).toBe(version(2));
  });
});

describe("the project, the commit and the branch are read again before an approval", () => {
  const remote = (p: Project, host: string) => p.git("remote", p.git("remote") ? "set-url" : "add", "origin", `https://${host}.example.invalid/org/sample.git`);
  it.each<[string, boolean, (p: Project) => void]>([
    ["another host", false, (p) => { remote(p, "other"); }],
    ["an amended commit", false, amend],
    ["another branch", false, (p) => { p.git("switch", "-qc", "elsewhere"); }],
    ["a renamed branch", true, (p) => { p.git("branch", "-m", "renamed"); }],
    ["a later commit", true, (p) => { p.commit({ "src/a.ts": "later\n" }); }],
    ["an unrelated default branch commit", true, (p) => p.main({ "README.md": "Notes.\n" })],
  ])("%s", async (_what, holds, change) => {
    const p = project();
    remote(p, "source");
    p.commit({ "src/a.ts": "one\n" });
    p.state.during = () => change(p);
    const res = await p.ask(version(1), APPROVE);
    expect(res).toMatchObject(holds ? { exit: 0, result: "APPROVE" } : { exit: 2, result: "PLAN_BASIS_CHANGED" });
    expect(Boolean(res.trailer)).toBe(holds);
  });
});

describe("turning plan confirmation on ends approvals that the owner did not confirm", () => {
  it("while Oracle runs", async () => {
    const p = project();
    p.state.during = () => switchTo(p, true);
    const res = await p.ask(version(1), APPROVE);
    expect(res).toMatchObject({ exit: 3, result: "CONFIRM" });
    expect(res.trailer).toBeUndefined();
    expect(await p.ask(confirmed(res.caseId), REVISE)).toMatchObject({ exit: 0, result: "APPROVE", dispatched: 0 });
  });

  it("before the review of a path that needs a plan", async () => {
    const p = project(limit(2, GUARD)), plan = await p.ask(version(1), APPROVE);
    guarded(p, plan.trailer);
    switchTo(p, true);
    expect(await p.run(["review"])).toMatchObject({ exit: 2, result: "PLAN_REQUIRED", dispatched: 0 });
    switchTo(p, false);
    expect(await p.run(["review"])).toMatchObject({ exit: 0, result: "PASS", dispatched: 1 });
  });

  it("after the review passed", async () => {
    const p = project(limit(2, GUARD)), plan = await p.ask(version(1), APPROVE);
    guarded(p, plan.trailer);
    expect(await p.run(["review"])).toMatchObject({ exit: 0, result: "PASS" });
    switchTo(p, true);
    for (const args of [["review"], ["review", "--sync-only"]]) {
      const res = await p.run(args);
      expect([res.exit === 0, res.dispatched, res.statuses]).toEqual([false, 0, []]);
    }
  });

  it("while the review runs", async () => {
    const p = project(limit(2, GUARD)), plan = await p.ask(version(1), APPROVE);
    guarded(p, plan.trailer);
    p.state.during = () => switchTo(p, true);
    const res = await p.run(["review"]);
    expect(res).toMatchObject({ exit: 2, result: "PLAN_EVIDENCE_CHANGED", dispatched: 1 });
    expect(res.statuses).not.toContain("success");
  });

  it.each([["named", true], ["latest", true], ["named", false], ["latest", false]])("optional plan, %s (on: %s)", async (how, on) => {
    const p = project(), plan = await p.ask(version(1), APPROVE);
    p.commit({ "src/a.ts": "changed\n" }, how === "named" ? plan.trailer : undefined);
    switchTo(p, Boolean(on));
    expect(await p.run(["review"])).toMatchObject({ exit: 0, result: "PASS", dispatched: 1 });
    expect(attached(p, plan.caseId)).toBe(!on);
  });

  it("but not a confirmed one", async () => {
    const p = project(limit(2, GUARD));
    switchTo(p, true);
    const { caseId } = await p.ask(version(1), APPROVE), plan = await p.ask(confirmed(caseId), REVISE);
    guarded(p, plan.trailer);
    expect(await p.run(["review"])).toMatchObject({ exit: 0, result: "PASS", dispatched: 1 });
    expect(await p.run(["review"])).toMatchObject({ exit: 0, result: "PASS", dispatched: 0 });
    expect(await p.run(["oracle", "plan", p.plan])).toMatchObject({ exit: 0, dispatched: 0, trailer: plan.trailer });
  });
});

describe("a note cannot take the ID of an open blocker", () => {
  const note = (id: string, severity: string, over: object = {}) => ({ id, severity, section: "Implementation", claim: "Fix a typo in the example.", acceptance_criteria: null, prior_id: null, ...over });
  const answer = (findings: object[], ...ids: string[]) => verdict("APPROVE", { findings, resolved_prior_ids: ids });

  it.each([["P2", "minor", false], ["P2", "major", false], ["P2", "minor", true], ["P3", "minor", false]] as const)("unrelated %s, %s (confirm_plans %s)", async (id, severity, confirm) => {
    const p = project(limit(3, GUARD));
    switchTo(p, confirm);
    const { caseId } = await p.ask(version(1), revise([P1, P2]));
    const res = await p.ask(version(2), answer([note(id, severity)], "P1"));
    expect(res).toMatchObject({ exit: 1, result: "REVISE", dispatched: 2, caseId, data: { rawResult: "APPROVE", stillOpen: [{ id: "P2", claim: "Problem P2" }] } });
    expect(finding(p, caseId, "P2")).toMatchObject({ severity: "blocker", status: "open", claim: "Problem P2" });
    expect(p.store((s) => s.listFindings(caseId)).filter((f) => f.claim.startsWith("Fix a typo"))).toMatchObject([{ severity, status: "open" }]);
    guarded(p, `OwlGate-Plan: ${caseId}`);
    expect(await p.run(["review"])).toMatchObject({ exit: 2, result: "PLAN_REQUIRED" });
  });

  it("keeps a resolved blocker apart from a note with its ID", async () => {
    const p = project(limit(3));
    await p.ask(version(1), revise([P1, P2]));
    const res = await p.ask(version(2), answer([note("P2", "minor")], "P1", "P2"));
    expect(res).toMatchObject({ exit: 0, result: "APPROVE", dispatched: 1 });
    expect(finding(p, res.caseId, "P2")).toMatchObject({ status: "resolved", claim: "Problem P2" });
    expect(await p.run(["oracle", "plan", p.plan])).toMatchObject({ exit: 0, dispatched: 0 });
  });

  it("lets Oracle lower the blocker itself", async () => {
    const p = project(limit(3));
    await p.ask(version(1), revise([P1, P2]));
    const res = await p.ask(version(2), answer([note("P2", "major", { prior_id: "P2" })], "P1"));
    expect(res).toMatchObject({ exit: 0, result: "APPROVE", dispatched: 1 });
    expect(await p.run(["oracle", "plan", p.plan])).toMatchObject({ exit: 0, dispatched: 0 });
  });
});

describe("answers stored by an earlier release", () => {
  const both = verdict("APPROVE", { resolved_prior_ids: ["P1", "P2"] });
  const unanswered = (result: Record<string, unknown>) => { result["resolved_prior_ids"] = ["P1"]; return {}; };
  const overwritten = (result: Record<string, unknown>) => { unanswered(result); result["findings"] = [{ ...P2, severity: "minor", claim: "Fix a typo." }]; return {}; };

  it.each([["every blocker answered", null], ["one left out", unanswered], ["one replaced by a note", overwritten]] as const)("approval: %s", async (_what, change) => {
    const p = project(limit(2, GUARD));
    await p.ask(version(1), revise([P1, P2]));
    const plan = await p.ask(version(2), both);
    if (change) rewrite(p, plan.caseId, 2, change);
    guarded(p, plan.trailer);
    expect(await p.run(["review"])).toMatchObject(change ? { exit: 2, result: "PLAN_REQUIRED" } : { exit: 0, result: "PASS" });
    expect(await p.ask(version(2), REVISE)).toMatchObject(change ? { exit: 1, dispatched: 1 } : { exit: 0, dispatched: 0 });
  });

  it.each([["every blocker answered", null], ["one left out", unanswered]] as const)("waiting confirmation: %s", async (_what, change) => {
    const p = project();
    switchTo(p, true);
    await p.ask(version(1), revise([P1, P2]));
    const { caseId } = await p.ask(version(2), both);
    if (change) rewrite(p, caseId, 2, change);
    expect(await p.ask(confirmed(caseId, 2, 2), REVISE)).toMatchObject(change ? { exit: 1, dispatched: 1 } : { exit: 0, dispatched: 0 });
  });

  it.each<[string, boolean, (p: Project, caseId: string) => void]>([
    ["a sound wait", true, () => {}],
    ["a wait on a commit that left the history", false, (p, id) => {
      const gone = p.git("commit-tree", "HEAD^{tree}", "-m", "gone");
      rewrite(p, id, 1, () => ({ headSha: gone }));
    }],
    ["a wait without a recorded project", false, (p, id) => rewrite(p, id, 1, (r) => { delete r["project_source"]; return {}; })],
    ["a wait whose snapshot is gone", false, (p, id) => writeFileSync(join(p.box, "cases", id, "round-1", "plan-snapshot.md"), "other\n")],
    ["a round that never waited", false, (p, id) => rewrite(p, id, 1, (r) => { delete r["effective_result"]; return {}; })],
    ["a later version judged before the answer", false, () => {}],
  ])("confirmed approval after %s", async (what, holds, change) => {
    const p = project(limit(2, GUARD));
    switchTo(p, true);
    const { caseId } = await p.ask(version(1), APPROVE);
    if (what.startsWith("a later version")) {
      p.git("switch", "-qc", "other");
      const other = await p.ask(version(2), REVISE);
      p.git("switch", "-q", "feature");
      rewrite(p, other.caseId, 1, () => ({ endedAt: null }));
      const plan = await p.ask(confirmed(caseId), REVISE);
      expect(plan).toMatchObject({ exit: 0, dispatched: 0 });
      const [asked, answered] = p.store((s) => [s.getRound(caseId, 1)!, s.getRound(caseId, 2)!]);
      rewrite(p, other.caseId, 1, () => ({ endedAt: new Date((Date.parse(asked!.endedAt!) + Date.parse(answered!.endedAt!)) / 2).toISOString() }));
      guarded(p, plan.trailer);
    } else {
      const plan = await p.ask(confirmed(caseId), REVISE);
      expect(plan).toMatchObject({ exit: 0, dispatched: 0 });
      change(p, caseId);
      guarded(p, plan.trailer);
    }
    expect(await p.run(["review"])).toMatchObject(holds ? { exit: 0, result: "PASS" } : { exit: 2, result: "PLAN_REQUIRED" });
  });

  it("starts a full review when a rework lost an open blocker", async () => {
    const p = project(limit(3)), { caseId } = await p.ask(version(1), revise([P1, P2]));
    p.store((s) => {
      const c = s.getCase(caseId)!, f = s.listFindings(caseId).find((x) => x.findingId === "P2")!;
      expect(s.commitCase({ expected: c, next: c, findings: [{ ...f, severity: "minor", claim: "Fix a typo." }] })).toBe(true);
    });
    const res = await p.ask(version(2), verdict("APPROVE", { resolved_prior_ids: ["P1"] }));
    expect(res.round).toBe(1);
    expect(res.caseId).not.toBe(caseId);
  });
});
