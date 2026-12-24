import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { enforcePlanConvergenceFreeze } from "../../src/kernel/plan-convergence.js";
import { validateOracleConclusionSemantics } from "../../src/kernel/oracle-check.js";
import { wordOverlap } from "../../src/kernel/plan-sections.js";
import { decodeRoundOutcome } from "../../src/kernel/round-outcome.js";
import type { OracleConclusion } from "../../src/contracts/index.js";
import { askOwner, blocker, planProject, planText, revise, verdict } from "../helpers/plan-project.js";

const cleanup: (() => void)[] = [];
afterEach(() => { while (cleanup.length) cleanup.pop()!(); });
const project = (opts?: Parameters<typeof planProject>[1]) => planProject(cleanup, opts);
const CONDITION = "A caller that can only read inputHash.";
const STOP = verdict("NO_CHANGE", { summary: "planHash already serves every caller.", revisit_when: CONDITION });
const APPROVE = verdict("APPROVE"), P1 = revise([blocker("P1", "Tests")]);
const V1 = planText("Return inputHash next to planHash.", "Run the unit tests.");
const V2 = planText("Return inputHash next to planHash for the export job.", "Run the unit tests and the export test.");
const policy = (rounds: number, confirm: boolean) => ({ policy: `oracle:\n  plan_max_rounds: ${rounds}\n  confirm_plans: ${confirm}\n` });
const SETTINGS = [[1, false], [1, true], [2, false], [2, true]] as const;

describe("NO_CHANGE ends a plan (B01)", () => {
  it("exits 1 with the reason and the condition, issues nothing and is reused only for the same input", async () => {
    const p = project();
    const stop = await p.ask(V1, STOP);
    expect(stop).toMatchObject({ exit: 1, result: "NO_CHANGE", data: { summary: STOP.summary, revisitWhen: CONDITION, softLanded: false } });
    expect(stop.trailer).toBeUndefined();
    expect(p.store((s) => s.getCase(stop.caseId))).toMatchObject({ status: "decided" });
    expect(await p.ask(V1, APPROVE)).toMatchObject({ exit: 1, result: "NO_CHANGE", dispatched: 0, caseId: stop.caseId, data: { reused: true, summary: STOP.summary, revisitWhen: CONDITION } });
    expect(await p.ask(V1, STOP, "--note", "Please look again.")).toMatchObject({ dispatched: 1 });
    expect(await p.ask(V1, STOP, "--force")).toMatchObject({ dispatched: 1 });
    p.commit({ "src/a.ts": "changed\n" });
    expect(await p.ask(V1, STOP)).toMatchObject({ dispatched: 1, round: 1 });
    p.scope("Show results only.");
    expect(await p.ask(V1, STOP)).toMatchObject({ dispatched: 1, round: 1 });
    p.main({ ".owlgate/policy.yaml": "version: 1\noracle:\n  plan_max_rounds: 1\n" });
    expect(await p.ask(V1, STOP)).toMatchObject({ dispatched: 1, round: 1 });
  });

  it.each([["reason", "summary", ""], ["reason", "summary", "  "], ["condition", "revisit_when", null], ["condition", "revisit_when", " "]])("judges the same plan again when the stored %s (%s) is %j", async (_name, field, value) => {
    const p = project(), { caseId } = await p.ask(V1, STOP);
    p.store((s) => { const round = s.getRound(caseId, 1)!; s.upsertRound({ ...round, result: JSON.stringify({ ...JSON.parse(round.result!), [field]: value }) }); });
    expect(await p.ask(V1, STOP)).toMatchObject({ exit: 1, result: "NO_CHANGE", dispatched: 1, data: { summary: STOP.summary, revisitWhen: CONDITION } });
  });

  it("is shown as stopped by status, why and report, never as an approval or an open question", async () => {
    const p = project();
    const { caseId } = await p.ask(V1, STOP);
    const brief = await p.run(["status", "--short", "--all"]);
    expect(brief.data["worktrees"]).toEqual([expect.objectContaining({ state: "no_change", needsAttention: false, caseId, next: expect.stringContaining(CONDITION) })]);
    expect((await p.run(["status", "--attention", "--all"])).data["worktrees"]).toEqual([]);
    for (const target of [caseId, "HEAD"]) expect((await p.run(["why", target])).data).toMatchObject({ status: "no_change", action: "no_change", stopReason: STOP.summary, revisitWhen: CONDITION });
    p.commit({ "src/a.ts": "changed\n" });
    expect(await p.run(["review"])).toMatchObject({ exit: 0, result: "PASS" });
    const report = (await p.run(["report", "--project"])).data;
    expect(report).toMatchObject({ reviews: { withApprovedPlan: 0, withoutApprovedPlan: 1 }, humanNeeded: [] });
    expect(report["oracleItems"]).toEqual([expect.objectContaining({ caseId, status: "decided", result: "NO_CHANGE", summary: STOP.summary, revisitWhen: CONDITION })]);
    expect((await p.run(["status", "--short", "--all"])).data["worktrees"]).toEqual([expect.objectContaining({ state: "pass" })]);
    expect((await p.ask(V1, STOP)).caseId).not.toBe(caseId);
    expect((await p.run(["status", "--short", "--all"])).data["worktrees"]).toEqual([expect.objectContaining({ state: "no_change" })]);
  });

  it("does not take a decision whose chosen option is called NO_CHANGE for a stopped plan", async () => {
    const p = project(), { caseId } = await p.ask(V1, STOP);
    p.store((s) => {
      const c = s.getCase(caseId)!, r = s.getRound(caseId, 1)!;
      s.upsertCase({ ...c, caseId: "dec-00000001", kind: "decide", planPath: null, updatedAt: new Date(Date.now() + 1000).toISOString() });
      s.upsertRound({ ...r, caseId: "dec-00000001", result: JSON.stringify({ kind: "decide", result: "DECIDE", option_id: "NO_CHANGE", rollback_plan: "Revert." }) });
    });
    const [row] = (await p.run(["status", "--short", "--all"])).data["worktrees"] as Record<string, unknown>[];
    expect(row).toMatchObject({ caseId: "dec-00000001", state: "decided", next: null });
  });

  it("ends an earlier approval of the same file, also after many unrelated plans", async () => {
    const p = project({ policy: "oracle:\n  require_plan_for: [\"guard/**\"]\n" });
    const plan = await p.ask(V1, APPROVE);
    p.commit({ "guard/input.ts": "changed\n" }, plan.trailer);
    const stop = await p.ask(V2, STOP);
    expect(stop).toMatchObject({ exit: 1, result: "NO_CHANGE" });
    p.store((s) => { for (let i = 0; i < 21; i += 1) s.upsertCase({ ...s.getCase(stop.caseId)!, caseId: `plan-${String(i).padStart(8, "0")}`, planPath: `/other/${i}.md`, updatedAt: new Date(Date.now() + i).toISOString() }); });
    expect(await p.run(["review"])).toMatchObject({ exit: 2, result: "PLAN_REQUIRED", dispatched: 0, statuses: [] });
  });
});

describe("an unusable stop is no result (B02)", () => {
  it.each([
    ["no summary", { ...STOP, summary: " " }],
    ["no condition", { ...STOP, revisit_when: "" }],
    ["owner options", { ...STOP, owner_options: askOwner["owner_options" as keyof typeof askOwner] }],
    ["a blocker", { ...STOP, findings: [blocker("P1", null)] }],
    ["a condition on an approval", { ...APPROVE, revisit_when: CONDITION }],
    ["an unknown result", verdict("STOP")],
    ["broken JSON", "{\"kind\":\"plan\",\"result\":\"NO_CHANGE\""],
  ])("rejects %s after one correction", async (_label, answer) => {
    const p = project();
    const res = await p.ask(V1, answer);
    expect(res).toMatchObject({ exit: 3, result: "INVALID_ORACLE_CONCLUSION", dispatched: 2 });
    expect(res.trailer).toBeUndefined();
    expect(await p.ask(V1, STOP)).toMatchObject({ exit: 1, result: "NO_CHANGE", dispatched: 1 });
  });
});

describe("only a plan can be stopped, and old records keep their meaning (B02, B06)", () => {
  it("rejects the result and its fields in a decision or an arbitration", () => {
    const decide = { kind: "decide", result: "DECIDE", option_id: "a", rollback_plan: "Revert." }, options = { kind: "decide" as const, validOptionIds: ["a", "b"] };
    expect(validateOracleConclusionSemantics(decide, options).ok).toBe(true);
    for (const bad of [{ ...STOP, kind: "decide" }, { ...decide, revisit_when: CONDITION }, { ...decide, reopen_reason: "New." }]) expect(validateOracleConclusionSemantics(bad, options).ok).toBe(false);
    expect(validateOracleConclusionSemantics({ ...STOP, kind: "arbitrate" }, { kind: "arbitrate", openFindingIds: [] }).ok).toBe(false);
  });

  it("stays a stop when the freeze renames a finding", () => {
    const frozen = enforcePlanConvergenceFreeze({ ...STOP, findings: [{ ...blocker("P1", null), severity: "major" }] } as unknown as OracleConclusion,
      { round: 2, planDiff: null, priorOpenBlockers: [], priorNonBlockers: [], reservedFindingIds: new Set(["P1"]) });
    expect(frozen).toMatchObject({ conclusion: { result: "NO_CHANGE" }, rekeyedIds: [{ from: "P1" }] });
  });

  it("tells an old confirmation, an owner question, a finished decision and an old approval apart", () => {
    const read = (r: object) => decodeRoundOutcome(JSON.stringify({ plan_hash: "h", ...r }))!;
    expect(read({ result: "APPROVE", effective_result: "ASK_OWNER", confirm_pending: true, owner_question_kind: "confirm_plan" })).toMatchObject({ effectiveResult: "CONFIRM", confirmPending: true });
    expect(read({ result: "ASK_OWNER" })).toMatchObject({ effectiveResult: "ASK_OWNER", confirmPending: false });
    expect(read({ result: "APPROVE", confirm_pending: true, owner_question_kind: "confirm_plan", confirmed: true })).toMatchObject({ effectiveResult: "APPROVE", confirmPending: false });
    expect(read({ result: "DECIDE", option_id: "a" })).toMatchObject({ effectiveResult: "DECIDE", revisitWhen: null });
    expect(read({ result: "APPROVE" })).toMatchObject({ effectiveResult: "APPROVE", projectScope: null, projectSource: null });
  });
});

describe("the round limit, confirmation and pause never change a stop (B03)", () => {
  it.each(SETTINGS)("with plan_max_rounds %i and confirm_plans %s", async (rounds, confirm) => {
    const p = project(policy(rounds, confirm));
    expect(await p.ask(V1, { ...STOP, findings: [{ ...blocker("P1", null), severity: "major" }] })).toMatchObject({ exit: 1, result: "NO_CHANGE" });
    const r = project(policy(rounds, confirm));
    const first = await r.ask(V1, P1);
    expect(first).toMatchObject(rounds === 2 ? { exit: 1, result: "REVISE" } : confirm ? { exit: 3, result: "CONFIRM" } : { exit: 0, result: "APPROVE" });
    if (rounds === 2) expect(await r.ask(V2, STOP)).toMatchObject({ exit: 1, result: "NO_CHANGE", round: 2, caseId: first.caseId, data: { softLanded: false } });
    expect(await r.ask(planText("Another change.", "Other tests."), askOwner)).toMatchObject({ exit: 3, result: "ASK_OWNER" });
    await p.run(["pause"]);
    expect(await p.ask(V1, STOP)).toMatchObject({ exit: 2, result: "PAUSED", dispatched: 0 });
  });
});

describe("a linked stop needs a reason before any approval (B03, B05)", () => {
  const reason = { reopen_reason: "The export job reads only inputHash." };
  it.each(SETTINGS)("with plan_max_rounds %i and confirm_plans %s", async (rounds, confirm) => {
    const p = project(policy(rounds, confirm));
    await p.ask(V1, STOP);
    const direct = await p.ask(V2, APPROVE);
    expect(direct).toMatchObject({ exit: 3, result: "INVALID_ORACLE_CONCLUSION", dispatched: 2 });
    expect(p.store((s) => s.getCase(direct.caseId))).toMatchObject({ status: "human" });
    expect(await p.ask(V2, P1, "--force")).toMatchObject(rounds === 1 ? { exit: 3, result: "INVALID_ORACLE_CONCLUSION" } : { exit: 1, result: "REVISE" });
    if (rounds === 2) expect(await p.ask(V2.replace("export test", "whole suite"), revise([blocker("P1", "Tests", { prior_id: "P1" })]))).toMatchObject({ exit: 3, result: "INVALID_ORACLE_CONCLUSION" });
    expect(p.store((s) => s.listCases({ kind: "plan", status: "approve" }))).toEqual([]);
    const reopened = await p.ask(V2.replace("export test", "export suite"), { ...APPROVE, resolved_prior_ids: ["P1"], ...reason }, "--force");
    expect(reopened).toMatchObject(confirm ? { exit: 3, result: "CONFIRM" } : { exit: 0, result: "APPROVE", trailer: `OwlGate-Plan: ${reopened.caseId}` });
    expect(p.store((s) => s.getRound(reopened.caseId, reopened.round!)!.result)).toContain(reason.reopen_reason);
  });

  it.each(SETTINGS)("also when only the first note named the stop, with plan_max_rounds %i and confirm_plans %s", async (rounds, confirm) => {
    const p = project(policy(rounds, confirm)), other = planText("Expose the approval digest under a second key.", "Check the output by hand."), steps: [object, string?][] = rounds === 1
      ? [[P1, "INVALID_ORACLE_CONCLUSION"]] : [[P1, "REVISE"], [revise([blocker("P1", "Tests", { prior_id: "P1" })]), "INVALID_ORACLE_CONCLUSION"]];
    const stopped = await p.ask(V1, STOP), file = join(p.box, "b.md");
    const ask = (text: string, answer: object | string, ...flags: string[]) => { writeFileSync(file, text); p.state.oracle = answer; return p.run(["oracle", "plan", file, ...flags]); };
    let note = ["--note", `Follows ${stopped.caseId}.`], turn = 0;
    for (const [answer, result] of steps) { expect(await ask(`${other}\nTry ${turn += 1}.\n`, answer, ...note)).toMatchObject({ result }); note = []; }
    expect(await ask(`${other}\nTry again.\n`, { ...APPROVE, resolved_prior_ids: ["P1"] })).toMatchObject({ exit: 3, result: "INVALID_ORACLE_CONCLUSION" });
    expect(await ask(`${other}\nTry once more.\n`, "{broken")).toMatchObject({ exit: 3, result: "INVALID_ORACLE_CONCLUSION" });
    expect(await ask(`${other}\nTry a last time.\n`, { ...APPROVE, resolved_prior_ids: ["P1"] })).toMatchObject({ exit: 3, result: "INVALID_ORACLE_CONCLUSION" });
    expect(p.store((s) => s.listCases({ kind: "plan", status: "approve" }))).toEqual([]);
    expect(await ask(`${other}\nDone.\n`, { ...APPROVE, resolved_prior_ids: ["P1"], ...reason })).toMatchObject(confirm ? { exit: 3, result: "CONFIRM" } : { exit: 0, result: "APPROVE" });
  });

  it("also after an edit that no longer resembles the stopped text", async () => {
    const p = project(), text = (steps: string) => planText("Return inputHash next to planHash for scripts that read the approval output.", steps);
    await p.ask(text("Run the unit tests."), STOP);
    const file = join(p.box, "copy.md"), ask = (body: string, answer: object) => { writeFileSync(file, body); p.state.oracle = answer; return p.run(["oracle", "plan", file]); };
    const stoppedText = text("Run the unit tests."), edited = text("Run the unit tests. Compare browser, desktop and tablet output by hand, then ask two readers about wording and colour.");
    expect(wordOverlap(stoppedText, edited)).toBeLessThan(0.85);
    const first = await ask(stoppedText, P1);
    expect(first).toMatchObject({ result: "REVISE" });
    expect(await ask(edited, { ...APPROVE, resolved_prior_ids: ["P1"] })).toMatchObject({ caseId: first.caseId, result: "INVALID_ORACLE_CONCLUSION" });
  });

  it("asks once for the reason while the worker is still there, and allows another stop or an owner question without one", async () => {
    const p = project();
    await p.ask(V1, STOP);
    p.state.during = () => { p.state.oracle = { ...APPROVE, ...reason }; };
    expect(await p.ask(V2, APPROVE)).toMatchObject({ exit: 0, result: "APPROVE", dispatched: 2 });
    const q = project();
    await q.ask(V1, STOP);
    expect(await q.ask(V2, STOP)).toMatchObject({ exit: 1, result: "NO_CHANGE", dispatched: 1 });
    expect(await q.ask(V2, askOwner, "--force")).toMatchObject({ exit: 3, result: "ASK_OWNER", dispatched: 1 });
  });
});
