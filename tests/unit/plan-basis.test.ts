import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { askOwner, blocker, planProject, planText, revise, scopeDoc, verdict } from "../helpers/plan-project.js";

const cleanup: (() => void)[] = [];
afterEach(() => { while (cleanup.length) cleanup.pop()!(); });
const project = (opts?: Parameters<typeof planProject>[1]) => planProject(cleanup, opts);
const NARROW = "Show results only. Scheduling belongs to the host.";
const APPROVE = verdict("APPROVE"), P1 = revise([blocker("P1", "Tests")]);
const V1 = planText("Read the local log and print one line.", "Run the unit tests.");
const V2 = planText("Read the local log and print one line.", "Run the unit tests and check that no job is scheduled.");

describe("a changed scope ends an approval (A01, A04, A05)", () => {
  it("judges the same plan again after the scope narrows and issues nothing on REVISE", async () => {
    const p = project();
    const first = await p.ask(V1, APPROVE);
    expect(first.trailer).toBe(`OwlGate-Plan: ${first.caseId}`);
    p.scope(NARROW);
    const again = await p.ask(V1, P1);
    expect(again).toMatchObject({ exit: 1, result: "REVISE", round: 1, dispatched: 1 });
    expect(again.trailer).toBeUndefined();
    expect(again.data["alreadyApproved"]).toBeUndefined();
    expect(again.caseId).not.toBe(first.caseId);
    expect(p.specs.at(-1)).toContain("Scheduling belongs to the host.");
    expect(p.specs.at(-1)).not.toContain("Re-Review Mode");
  });

  it("keeps an approval after unrelated default-branch commits, including other AGENTS.md sections", async () => {
    const p = project();
    const first = await p.ask(V1, APPROVE);
    p.main({ "src/b.ts": "b\n", "AGENTS.md": scopeDoc("Show results. The host may also schedule jobs.").replace("Notes.", "More notes.") });
    expect(await p.ask(V1, P1)).toMatchObject({ exit: 0, result: "APPROVE", caseId: first.caseId, dispatched: 0, data: { alreadyApproved: true } });
  });

  it.each([
    ["appears", { "AGENTS.md": "# Rules\n" }, { "AGENTS.md": scopeDoc(NARROW) }],
    ["is removed", {}, { "AGENTS.md": "# Rules\n" }],
    ["is duplicated", {}, { "AGENTS.md": `${scopeDoc("A.")}\n## Project Scope\nB.\n` }],
    ["becomes too long", {}, { "AGENTS.md": scopeDoc("x".repeat(2049)) }],
    ["moves to another linked file with the same text", { "AGENTS.md": scopeDoc("[Scope](docs/a.md)"), "docs/a.md": "Show results.\n", "docs/b.md": "Show results.\n" }, { "AGENTS.md": scopeDoc("[Scope](docs/b.md)") }],
    ["changes inside the linked file", { "AGENTS.md": scopeDoc("[Scope](docs/a.md)"), "docs/a.md": "Show results.\n" }, { "docs/a.md": "Show results only.\n" }],
  ] as const)("does not carry an approval, a rework or UNCHANGED_PLAN over when the scope %s", async (_label, files, change) => {
    const approved = project({ files });
    await approved.ask(V1, APPROVE);
    approved.main(change);
    expect(await approved.ask(V1, P1)).toMatchObject({ exit: 1, result: "REVISE", round: 1, dispatched: 1 });

    const rework = project({ files });
    const r1 = await rework.ask(V1, P1);
    expect(await rework.ask(V1, P1)).toMatchObject({ exit: 2, result: "UNCHANGED_PLAN", dispatched: 0 });
    rework.main(change);
    const again = await rework.ask(V1, P1);
    expect(again).toMatchObject({ exit: 1, result: "REVISE", round: 1, dispatched: 1 });
    expect(again.caseId).not.toBe(r1.caseId);
  });

  it("records no verdict when the scope moves while Oracle runs", async () => {
    const p = project();
    p.state.during = () => { p.state.during = null; p.scope(NARROW); };
    const res = await p.ask(V1, APPROVE);
    expect(res).toMatchObject({ exit: 2, result: "PLAN_BASIS_CHANGED", dispatched: 1 });
    expect(p.store((s) => s.getCase(res.caseId)?.status)).toBe("error");
    expect(await p.ask(V1, APPROVE)).toMatchObject({ exit: 0, dispatched: 1 });
  });

  it("reads the scope of an older round from its stored spec, and judges again when that is gone", async () => {
    const p = project();
    const { caseId } = await p.ask(V1, APPROVE);
    const forget = () => p.store((s) => { const r = s.getRound(caseId, 1)!, { project_scope: _drop, ...rest } = JSON.parse(r.result!) as Record<string, unknown>; s.upsertRound({ ...r, result: JSON.stringify(rest) }); });
    forget();
    expect(await p.ask(V1, P1)).toMatchObject({ exit: 0, dispatched: 0, data: { alreadyApproved: true } });
    rmSync(join(p.box, "cases", caseId, "round-1", "spec.md"));
    expect(await p.ask(V1, P1)).toMatchObject({ exit: 1, result: "REVISE", dispatched: 1 });
    const q = project();
    const old = await q.ask(V1, APPROVE);
    q.store((s) => { const r = s.getRound(old.caseId, 1)!, { project_scope: _drop, ...rest } = JSON.parse(r.result!) as Record<string, unknown>; s.upsertRound({ ...r, result: JSON.stringify(rest) }); });
    q.scope(NARROW);
    expect(await q.ask(V1, P1)).toMatchObject({ exit: 1, dispatched: 1 });
  });
});

describe("rework inherits rounds only for the same plan (A02, A03, A10, A11)", () => {
  it("starts over when the scope changed during rework, keeps ASK_OWNER and never approves the new finding", async () => {
    for (const [answer, exit, result] of [[askOwner, 3, "ASK_OWNER"], [revise([blocker("P2", "Implementation")], ["P1"]), 1, "REVISE"]] as const) {
      const p = project();
      const r1 = await p.ask(V1, P1);
      p.scope(NARROW);
      const r2 = await p.ask(V2, answer);
      expect(r2).toMatchObject({ exit, result, round: 1, dispatched: 1 });
      expect(r2.trailer).toBeUndefined();
      expect(r2.caseId).not.toBe(r1.caseId);
      expect(p.specs.at(-1)).toContain("Problem P1");
    }
  });

  it("gives a different goal under the same heading a full first review and keeps the earlier reasons", async () => {
    const p = project();
    const r1 = await p.ask("# Plan\n\n## Implementation\nRename a field.\n", revise([blocker("P1", "Implementation")]));
    const r2 = await p.ask("# Plan\n\n## Implementation\nRun a daemon that uploads logs.\n", revise([blocker("P2", "Implementation")], ["P1"]));
    expect(r2).toMatchObject({ exit: 1, result: "REVISE", round: 1, dispatched: 1 });
    expect(r2.caseId).not.toBe(r1.caseId);
    expect(p.specs.at(-1)).not.toContain("Re-Review Mode");
    expect(p.specs.at(-1)).toContain("<<<UNTRUSTED_RELATED_REVIEWS>>>");
    expect(p.specs.at(-1)).toContain("Problem P1");
  });

  it.each([["says so", { same_plan: false }], ["does not answer", { same_plan: null }]])("runs a full first review when the words match but the effect changed and Oracle %s", async (_label, answer) => {
    const p = project(), open = revise([blocker("P1", "Tests", { prior_id: "P1" })]);
    const r1 = await p.ask(planText("Read the local log, count the errors and save the result to a local file.", "Run the unit tests."), P1);
    const moved = planText("Read the local log, count the errors and save the result to a remote server every hour.", "Run the unit tests.");
    const res = await p.ask(moved, { ...open, ...answer });
    expect(res).toMatchObject({ exit: 1, result: "REVISE", round: 1, dispatched: "same_plan" in answer && answer.same_plan === false ? 2 : 3, data: { softLanded: false } });
    expect(res.trailer).toBeUndefined();
    expect(res.caseId).not.toBe(r1.caseId);
    expect(p.specs[1]).toContain(join(p.box, "cases", r1.caseId, "round-1", "plan-snapshot.md"));
    expect(p.specs.at(-1)).not.toContain("Re-Review Mode");
    expect(p.specs.at(-1)).toContain("Problem P1");
    expect(p.store((s) => s.getCase(r1.caseId)?.status)).toBe("revise");
  });

  it.each(["Implementation", "Tests"])("keeps a new blocker in %s as a blocker, then lets it soft-land once it was raised before", async (section) => {
    const p = project();
    const r1 = await p.ask(V1, P1);
    const r2 = await p.ask(V2, revise([blocker("P2", section)], ["P1"]));
    expect(r2).toMatchObject({ exit: 1, result: "REVISE", round: 2, caseId: r1.caseId, data: { softLanded: false, downgraded: [] } });
    expect(r2.trailer).toBeUndefined();
    const r3 = await p.ask(V2.replace("no job", "no background job"), revise([blocker("P2", section, { prior_id: "P2" })]));
    expect(r3).toMatchObject({ exit: 0, result: "APPROVE", round: 3, data: { softLanded: true, advisoryWatchpointIds: ["P2"] } });
  });

  it("does not approve an old and a new blocker together, nor a new problem under an old ID", async () => {
    const p = project();
    await p.ask(V1, P1);
    expect(await p.ask(V2, revise([blocker("P1", "Tests", { prior_id: "P1" }), blocker("P2", "Tests")]))).toMatchObject({ exit: 1, result: "REVISE", round: 2 });
    const q = project();
    await q.ask(V1, P1);
    const reused = await q.ask(V2, revise([blocker("P1", "Implementation", { claim: "Starts a background scheduler." })]));
    expect(reused).toMatchObject({ exit: 1, result: "REVISE" });
    expect((reused.data["findings"] as { id: string }[]).map((f) => f.id)).toEqual(["P1-r2"]);
    const r = project();
    await r.ask(V1, P1);
    expect(await r.ask(V2, revise([blocker("P5", "Implementation", { prior_id: "P1" })], ["P1"]))).toMatchObject({ exit: 1, result: "REVISE" });
  });

  it("still soft-lands a known technical problem at the default cap and at a cap of one", async () => {
    const p = project();
    await p.ask(V1, P1);
    expect(await p.ask(V2, revise([blocker("P1", "Tests", { prior_id: "P1" })]))).toMatchObject({ exit: 0, result: "APPROVE", round: 2, data: { softLanded: true, advisoryWatchpointIds: ["P1"] } });
    const one = project({ policy: "oracle:\n  plan_max_rounds: 1\n" });
    expect(await one.ask(V1, P1)).toMatchObject({ exit: 0, result: "APPROVE", round: 1, data: { softLanded: true } });
    const ask = project({ policy: "oracle:\n  plan_max_rounds: 1\n" });
    expect(await ask.ask(V1, askOwner)).toMatchObject({ exit: 3, result: "ASK_OWNER" });
  });

  it("counts only the rounds in which Oracle raised the blocker, and lets one earlier blocker support one finding", async () => {
    const three = () => project({ policy: "oracle:\n  plan_max_rounds: 3\n" }), again = { prior_id: "P1" }, V3 = V2.replace("no job", "no background job");
    const gap = three();
    await gap.ask(V1, P1);
    expect(await gap.ask(V2, revise([blocker("P2", "Tests")]))).toMatchObject({ exit: 1, round: 2 });
    expect(await gap.ask(V3, revise([blocker("P1", "Tests", again)], ["P2"]))).toMatchObject({ exit: 1, result: "REVISE", round: 3 });
    const steady = three();
    await steady.ask(V1, P1);
    expect(await steady.ask(V2, revise([blocker("P1", "Tests", again)]))).toMatchObject({ exit: 1, round: 2 });
    expect(await steady.ask(V3, revise([blocker("P1", "Tests", again)]))).toMatchObject({ exit: 0, round: 3, data: { softLanded: true } });
    const shared = project();
    await shared.ask(V1, P1);
    expect(await shared.ask(V2, revise([blocker("P1", "Tests", again), blocker("P2", "Tests", again)]))).toMatchObject({ exit: 1, result: "REVISE", round: 2 });
  });

  it.each([
    ["a blocker that the same round resolved", [blocker("P5", "Tests", { prior_id: "P1" })], ["P1"], ["P5"]],
    ["a blocker that the same round lowered", [{ ...blocker("P1", "Tests", { prior_id: "P1" }), severity: "major" }, blocker("P5", "Tests", { prior_id: "P1" })], [], ["P5"]],
    ["a blocker that another finding continues", [blocker("P5", "Tests", { prior_id: "P1" }), blocker("P1", "Tests", { prior_id: "P1" })], [], ["P5", "P1"]],
  ])("does not inherit rounds through %s, also one round later", async (_label, second, resolved, ids) => {
    for (const confirm of [false, true]) {
      const p = project({ policy: `oracle:\n  plan_max_rounds: 3\n  confirm_plans: ${confirm}\n` });
      await p.ask(V1, P1);
      expect(await p.ask(V2, revise(second, resolved))).toMatchObject({ exit: 1, round: 2 });
      const r3 = await p.ask(V2.replace("no job", "no background job"), revise(ids.map((id) => blocker(id, "Tests", { prior_id: id }))));
      expect(r3).toMatchObject({ exit: 1, result: "REVISE", round: 3, data: { softLanded: false, advisoryWatchpointIds: [] } });
      expect(r3.trailer).toBeUndefined();
    }
  });

  it.each([[2, false], [2, true], [3, false], [3, true]] as const)(
    "does not inherit rounds from a blocker that was lowered to major in between (plan_max_rounds: %i, confirm_plans: %s)",
    async (limit, confirm) => {
      const V3 = V2.replace("no job", "no background job"), V4 = V2.replace("no job", "no hidden job");
      const lowered = { ...blocker("P1", "Tests", { prior_id: "P1" }), severity: "major" };
      const p = project({ policy: `oracle:\n  plan_max_rounds: ${limit}\n  confirm_plans: ${confirm}\n` });
      await p.ask(V1, P1);
      expect(await p.ask(V2, revise([lowered, blocker("P2", "Tests")]))).toMatchObject({ exit: 1, round: 2 });
      const answers = [revise([blocker("P5", "Tests", { prior_id: "P1" })], ["P2"]), ...(limit === 3 ? [revise([blocker("P5", "Tests", { prior_id: "P5" })])] : [])];
      for (const [i, answer] of answers.entries()) {
        const res = await p.ask(i ? V4 : V3, answer);
        expect(res).toMatchObject({ exit: 1, result: "REVISE", round: 3 + i, data: { softLanded: false, advisoryWatchpointIds: [] } });
        expect(res.trailer).toBeUndefined();
      }
    },
  );

  it("applies the round limit of the default branch, not of the working tree, and starts over when it changes", async () => {
    const limit = (n: number) => ({ ".owlgate/policy.yaml": `version: 1\noracle:\n  plan_max_rounds: ${n}\n` });
    const p = project({ policy: "oracle:\n  plan_max_rounds: 1\n" });
    p.main(limit(2));
    expect(await p.ask(V1, P1)).toMatchObject({ exit: 1, result: "REVISE", data: { planMaxRounds: 2 } });
    p.git("merge", "-q", "--no-edit", "refs/remotes/origin/main");
    expect(await p.ask(V1, P1)).toMatchObject({ exit: 2, result: "UNCHANGED_PLAN" });
    p.main({ "docs/x.md": "x\n" });
    expect(await p.ask(V2, revise([blocker("P1", "Tests", { prior_id: "P1" })]))).toMatchObject({ exit: 0, round: 2 });
    const q = project();
    await q.ask(V1, P1);
    q.main(limit(3));
    expect(await q.ask(V1, P1)).toMatchObject({ exit: 1, round: 1, dispatched: 1 });
    q.main(limit(4));
    expect(await q.ask(V2, P1)).toMatchObject({ exit: 1, round: 1, dispatched: 1 });
    q.main({ ".owlgate/policy.yaml": "version: 1\noracle:\n  plan_max_rounds: many\n" });
    expect(await q.ask(V2, APPROVE)).toMatchObject({ exit: 2, result: "POLICY_CONFIG_ERROR", dispatched: 0 });
  });

  it("ignores a same_plan answer in a first round", async () => {
    const p = project();
    const r1 = await p.ask(V1, { ...P1, same_plan: false });
    expect(await p.ask(V2, verdict("APPROVE", { resolved_prior_ids: ["P1"] }))).toMatchObject({ exit: 0, round: 2, caseId: r1.caseId });
    const c = project({ policy: "oracle:\n  confirm_plans: true\n" });
    const wait = await c.ask(V1, { ...APPROVE, same_plan: false });
    expect(await c.ask(`${V1}\n## Owner decision\nOwlGate-Confirm: ${wait.caseId}/r1 approve\n> Go ahead.\n`, P1)).toMatchObject({ exit: 0, dispatched: 0 });
  });

  it("starts over without the earlier snapshot or when an earlier owner decision was edited", async () => {
    const p = project();
    const r1 = await p.ask(V1, P1);
    rmSync(join(p.box, "cases", r1.caseId, "round-1", "plan-snapshot.md"));
    expect(await p.ask(V2, APPROVE)).toMatchObject({ round: 1, dispatched: 1 });
    const limit = "\n## Owner decision\n> Only for this week, on project A.\n";
    for (const [tail, round] of [[limit, 2], ["\n## Owner decision\n> On project A.\n", 1], ["", 1]] as const) {
      const q = project();
      await q.ask(V1 + limit, P1);
      expect((await q.ask(V2 + tail, APPROVE)).round, tail).toBe(round);
    }
  });
});

describe("confirmation covers the whole pending plan (A08, A09)", () => {
  const LIMIT = "\n## Owner decision\n> Only for this week, on project A.\n", SNAP = V1 + LIMIT;
  const pending = async () => {
    const p = project({ policy: "oracle:\n  confirm_plans: true\n" });
    const r1 = await p.ask(SNAP, APPROVE);
    expect(r1).toMatchObject({ exit: 3, result: "CONFIRM", dispatched: 1 });
    return { p, id: r1.caseId, yes: `\nOwlGate-Confirm: ${r1.caseId}/r1 approve\n> I approve this exact plan.\n` };
  };

  it("accepts one appended answer, with or without a repeated heading, only while the scope is the same", async () => {
    const a = await pending();
    expect(await a.p.ask(SNAP + a.yes, P1)).toMatchObject({ exit: 0, result: "APPROVE", round: 2, trailer: `OwlGate-Plan: ${a.id}`, dispatched: 0 });
    a.p.scope(NARROW);
    expect(await a.p.ask(SNAP + a.yes, P1)).toMatchObject({ exit: 1, dispatched: 1 });
    const b = await pending();
    expect(await b.p.ask(`${SNAP}\n## Owner decision\n${b.yes}`, P1)).toMatchObject({ exit: 0, dispatched: 0 });
    const c = await pending();
    c.p.scope(NARROW);
    const stale = await c.p.ask(SNAP + c.yes, P1);
    expect(stale).toMatchObject({ exit: 1, result: "REVISE", dispatched: 1 });
    expect(stale.trailer).toBeUndefined();
  });

  it.each([
    ["the deadline is deleted", SNAP.replace("Only for this week, on", "On")],
    ["the object is widened", SNAP.replace("project A", "projects A and B")],
    ["the decision is replaced", SNAP.replace("Only for this week", "Permanently")],
    ["the old decision is removed", `${V1}\n## Owner decision\n`],
    ["the plan body changed", SNAP.replace("one line", "two lines")],
    ["the answer comes with new work", `${SNAP}\n## More work\nUpload the logs.\n\n## Owner decision\n`],
  ])("goes to a full review when %s", async (_label, text) => {
    await fullReview((yes) => text + yes);
  });

  const fullReview = async (edit: (yes: string) => string) => {
    const { p, id, yes } = await pending();
    const res = await p.ask(edit(yes), APPROVE);
    expect(res).toMatchObject({ exit: 3, result: "CONFIRM", dispatched: 1 });
    expect(res.caseId).not.toBe(id);
    expect(res.trailer).toBeUndefined();
  };

  it.each([["a subsection", "\n### Extra work\nUpload the logs.\n"], ["a code block", "\n```sh\nupload logs\n```\n"]])("goes to a full review when %s follows the answer", async (_label, extra) => {
    await fullReview((yes) => `${SNAP}\n## Owner decision\n${yes}${extra}`);
  });

  it.each([
    ["a fenced example", (id: string) => `\n\`\`\`\nOwlGate-Confirm: ${id}/r1 approve\n> ok\n\`\`\`\n`],
    ["an empty quote", (id: string) => `\nOwlGate-Confirm: ${id}/r1 approve\n> \n`],
    ["another case", () => "\nOwlGate-Confirm: plan-ffffffff/r1 approve\n> ok\n"],
    ["another round", (id: string) => `\nOwlGate-Confirm: ${id}/r2 approve\n> ok\n`],
    ["two answers", (id: string) => `\nOwlGate-Confirm: ${id}/r1 approve\n> ok\nOwlGate-Confirm: ${id}/r1 approve\n> ok\n`],
    ["an approval that is withdrawn", (id: string) => `\nOwlGate-Confirm: ${id}/r1 approve\n> ok\nOwlGate-Confirm: ${id}/r1 drop\n> stop\n`],
  ])("keeps waiting without a dispatch for %s, and the question can still be answered", async (_label, tail) => {
    const { p, id, yes } = await pending();
    const res = await p.ask(SNAP + tail(id), P1);
    expect(res).toMatchObject({ exit: 3, result: "CONFIRM", caseId: id, dispatched: 0 });
    expect(res.trailer).toBeUndefined();
    expect(await p.ask(SNAP + yes, P1)).toMatchObject({ exit: 0, result: "APPROVE", dispatched: 0 });
  });

  it("does not trust a missing or altered snapshot", async () => {
    for (const damage of [(f: string) => rmSync(f), (f: string) => writeFileSync(f, `${readFileSync(f, "utf8")}x`)]) {
      const { p, id, yes } = await pending();
      damage(join(p.box, "cases", id, "round-1", "plan-snapshot.md"));
      expect(await p.ask(SNAP + yes, P1)).toMatchObject({ exit: 1, dispatched: 1 });
    }
  });
});

describe("advice, direction and contradictions (A12)", () => {
  const LEDGER = { rubric_id: "owlgate/responsibility-ledger" };
  it("leaves advice as advice", async () => {
    const p = project();
    expect(await p.ask(V1, verdict("APPROVE", { findings: [blocker("P1", null, { ...LEDGER, severity: "major" })] }))).toMatchObject({ exit: 0, result: "APPROVE", dispatched: 1 });
  });

  it("asks Oracle to correct a REVISE that only an advisory rubric blocks instead of approving it", async () => {
    const p = project();
    const conflict = revise([blocker("P1", "Implementation", { ...LEDGER, claim: "Adds a scheduler outside the scope." })]);
    p.state.during = () => { p.state.oracle = askOwner; };
    expect(await p.ask(V1, conflict)).toMatchObject({ exit: 3, result: "ASK_OWNER", dispatched: 2 });
    expect(p.specs.at(-1)).toContain("advisory rubric");
    const stubborn = project();
    const res = await stubborn.ask(V1, conflict);
    expect(res).toMatchObject({ exit: 3, result: "INVALID_ORACLE_CONCLUSION", dispatched: 2 });
    expect(res.trailer).toBeUndefined();
  });

  it("rejects an approval that still carries an open owner question", async () => {
    const p = project();
    expect(await p.ask(V1, { ...askOwner, result: "APPROVE" })).toMatchObject({ exit: 3, result: "INVALID_ORACLE_CONCLUSION" });
  });
});

describe("questions and failures stay visible in later rounds (A15)", () => {
  const attention = async (p: ReturnType<typeof project>) => ((await p.run(["status", "--attention"])).data["worktrees"] as { caseId: string; round: number; state: string; next: string }[])[0];

  it("shows a round 2 owner question and a round 2 confirmation", async () => {
    const p = project();
    await p.ask(V1, P1);
    const asked = await p.ask(V2, askOwner);
    expect(asked).toMatchObject({ exit: 3, result: "ASK_OWNER", round: 2 });
    expect(await attention(p)).toMatchObject({ caseId: asked.caseId, round: 2, state: "human", next: expect.stringContaining("decide") });
    const c = project({ policy: "oracle:\n  confirm_plans: true\n" });
    await c.ask(V1, P1);
    expect(await c.ask(V2, verdict("APPROVE", { resolved_prior_ids: ["P1"] }))).toMatchObject({ exit: 3, result: "CONFIRM", round: 2 });
    expect(await attention(c)).toMatchObject({ round: 2, state: "human", next: expect.stringContaining("Confirm the plan") });
  });

  it("keeps an invalid round 2 conclusion as a failed round and continues the same case without a plan edit", async () => {
    const p = project();
    const r1 = await p.ask(V1, P1);
    const bad = await p.ask(V2, "{not json");
    expect(bad).toMatchObject({ exit: 3, result: "INVALID_ORACLE_CONCLUSION", caseId: r1.caseId });
    const seen = await attention(p);
    expect(seen).toMatchObject({ caseId: r1.caseId, round: 2, state: "human" });
    expect(seen!.next).not.toContain("Revise the plan");
    expect(seen!.next).toContain("The plan does not need an edit.");
    const retry = await p.ask(V2, revise([blocker("P1", "Tests", { prior_id: "P1" })]));
    expect(retry).toMatchObject({ exit: 0, result: "APPROVE", caseId: r1.caseId, data: { softLanded: true } });
    expect(p.specs.at(-1)).toContain("Problem P1");
  });

  it("restores the earlier state and records the reason after a worker failure", async () => {
    const p = project();
    const r1 = await p.ask(V1, P1);
    p.state.worker = "stopped";
    expect(await p.ask(V2, APPROVE)).toMatchObject({ exit: 10, result: "ORCA_WORKER_FAILED", caseId: r1.caseId });
    expect(p.store((s) => ({ status: s.getCase(r1.caseId)?.status, reason: s.getRound(r1.caseId, 2)?.reason }))).toMatchObject({ status: "revise", reason: expect.stringContaining("stopped") });
    p.state.worker = "succeeded";
    expect(await p.ask(V2, verdict("APPROVE", { resolved_prior_ids: ["P1"] }))).toMatchObject({ exit: 0, round: 2, caseId: r1.caseId });
  });
});

it("keeps the harness honest: snapshots exist for judged rounds", async () => {
  const p = project();
  const { caseId } = await p.ask(V1, APPROVE);
  expect(existsSync(join(p.box, "cases", caseId, "round-1", "plan-snapshot.md"))).toBe(true);
});
