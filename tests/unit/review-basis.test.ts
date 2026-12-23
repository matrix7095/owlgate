import { rmSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { blocker, planProject, planText, revise, verdict } from "../helpers/plan-project.js";

const cleanup: (() => void)[] = [];
afterEach(() => { while (cleanup.length) cleanup.pop()!(); });
const project = (opts?: Parameters<typeof planProject>[1]) => planProject(cleanup, opts);
const NARROW = "Show results only. Scheduling belongs to the host.";
const APPROVE = verdict("APPROVE"), P1 = revise([blocker("P1", "Tests")]);
const V1 = planText("Read the local log and print one line.", "Run the unit tests.");
const V2 = planText("Read the local log and print one line.", "Run the unit tests and check that no job is scheduled.");

describe("review reuse checks the scope at every entry (A13, A14, A16)", () => {
  const REQUIRED = "oracle:\n  require_plan_for: [\"guard/**\"]\n";
  const reviewed = async (opts?: Parameters<typeof planProject>[1]) => {
    const p = project(opts);
    p.commit({ "src/a.ts": "changed\n" });
    const first = await p.run(["review"]);
    expect(first).toMatchObject({ exit: 0, result: "PASS", dispatched: 1 });
    return { p, first };
  };

  it("reuses a PASS after an unrelated default-branch commit and not after a scope change", async () => {
    const { p, first } = await reviewed();
    p.main({ "docs/x.md": "x\n" });
    expect(await p.run(["review"])).toMatchObject({ exit: 0, caseId: first.caseId, dispatched: 0, data: { alreadyPassed: true } });
    p.scope(NARROW);
    const again = await p.run(["review"]);
    expect(again).toMatchObject({ exit: 0, result: "PASS", dispatched: 1 });
    expect(again.data["alreadyPassed"]).toBeUndefined();
    expect(p.specs.at(-1)).toContain("Scheduling belongs to the host.");
  });

  it("writes no status through --sync-only and reminds on push after a scope change", async () => {
    const { p } = await reviewed();
    expect(await p.run(["review", "--sync-only"])).toMatchObject({ exit: 0, statuses: ["success"] });
    const head = p.git("rev-parse", "HEAD"), base = p.git("rev-parse", "refs/remotes/origin/main");
    p.scope(NARROW);
    expect(await p.run(["review", "--sync-only"])).toMatchObject({ exit: 2, result: "SYNC_UNAVAILABLE", statuses: [] });
    const { runCli } = await import("../../src/apps/cli/index.js");
    const push = await runCli(["check-push", "--stdin", "--json"], { ...p.ctx, stdinText: `refs/heads/feature ${head} refs/heads/feature ${base}` } as never);
    expect(push.exitCode).toBe(0);
    expect(push.output.data?.["reminders"]).toMatchObject([{ code: "UNREVIEWED_HEAD" }]);
  });

  it("reviews the full range instead of an increment after a scope change", async () => {
    const inc = await reviewed();
    inc.p.commit({ "src/a.ts": "changed again\n" });
    expect(await inc.p.run(["review"])).toMatchObject({ data: { scope: { kind: "incremental" } } });
    inc.p.scope(NARROW);
    inc.p.commit({ "src/a.ts": "changed once more\n" });
    expect(await inc.p.run(["review"])).toMatchObject({ dispatched: 1, data: { scope: { kind: "full" } } });
  });

  it("reviews the full range instead of carrying a PASS after a scope change", async () => {
    const sync = async (change: (p: ReturnType<typeof project>) => void) => {
      const { p } = await reviewed();
      change(p);
      p.git("merge", "-q", "--no-edit", "refs/remotes/origin/main");
      return await p.run(["review"]);
    };
    expect(await sync((p) => p.main({ "docs/x.md": "x\n" }))).toMatchObject({ dispatched: 0, data: { carriedForward: true } });
    expect(await sync((p) => p.scope(NARROW))).toMatchObject({ exit: 0, dispatched: 1, data: { scope: { kind: "full" } } });
  });

  it("starts a new review case and repeats the old finding as context when a blocked review meets a new scope", async () => {
    const p = project();
    p.commit({ "src/a.ts": "changed\n" });
    p.state.review = { verdict: "BLOCK", findings: [{ id: "F1", severity: "blocker", file: "src/a.ts", line: 1, claim: "Loses data.", evidence: "e", repro: null, acceptance_criteria: "a", prior_id: null }] };
    const blocked = await p.run(["review"]);
    expect(blocked).toMatchObject({ exit: 1, result: "BLOCK" });
    p.scope(NARROW);
    p.state.review = null;
    const again = await p.run(["review"]);
    expect(again).toMatchObject({ exit: 0, round: 1, data: { scope: { kind: "full" } } });
    expect(again.caseId).not.toBe(blocked.caseId);
    expect(p.specs.at(-1)).toContain("Loses data.");
  });

  it("publishes nothing when the scope moves during a review or an arbitration", async () => {
    const p = project();
    p.commit({ "src/a.ts": "changed\n" });
    p.state.during = () => { p.state.during = null; p.scope(NARROW); };
    const moved = await p.run(["review"]);
    expect(moved).toMatchObject({ exit: 2, result: "SCOPE_CHANGED" });
    expect(moved.statuses).not.toContain("success");

    const q = project();
    q.commit({ "src/a.ts": "changed\n" });
    q.state.review = { verdict: "BLOCK", findings: [{ id: "F1", severity: "blocker", file: "src/a.ts", line: 1, claim: "Loses data.", evidence: "e", repro: null, acceptance_criteria: "a", prior_id: null }] };
    const { caseId } = await q.run(["review"]);
    q.state.during = () => { q.state.during = null; q.scope(NARROW); };
    const during = await q.run(["oracle", "arbitrate", caseId]);
    expect(during.exit).toBe(2);
    expect(during.statuses).not.toContain("success");
    expect(q.store((s) => s.getCase(caseId)?.status)).toBe("block");
    expect(await q.run(["oracle", "arbitrate", caseId])).toMatchObject({ exit: 2, dispatched: 0 });
  });

  it("publishes no success when OwlGate is paused during a review or an arbitration", async () => {
    const p = project();
    p.commit({ "src/a.ts": "changed\n" });
    const pause = (q: ReturnType<typeof project>) => { q.state.during = () => { q.state.during = null; q.store((s) => s.setSetting("paused", "1")); }; };
    pause(p);
    const res = await p.run(["review"]);
    expect(res.statuses).not.toContain("success");
    expect(res.data["forgeStatus"]).toMatchObject({ written: false, message: expect.stringContaining("paused") });
    await p.run(["resume"]);
    expect(await p.run(["review", "--sync-only"])).toMatchObject({ exit: 0, dispatched: 0, statuses: ["success"] });

    const q = project();
    q.commit({ "src/a.ts": "changed\n" });
    q.state.review = { verdict: "BLOCK", findings: [{ id: "F1", severity: "blocker", file: "src/a.ts", line: 1, claim: "Loses data.", evidence: "e", repro: null, acceptance_criteria: "a", prior_id: null }] };
    const { caseId } = await q.run(["review"]);
    pause(q);
    expect((await q.run(["oracle", "arbitrate", caseId])).statuses).not.toContain("success");
  });

  it("judges a plan again when the plan rules on the default branch change", async () => {
    const p = project();
    const { caseId } = await p.ask(V1, APPROVE);
    p.commit({ "src/a.ts": "changed\n" });
    p.main({ ".owlgate/policy.yaml": "version: 1\nreview:\n  timeout_minutes: 30\n" });
    expect(await p.ask(V1, APPROVE)).toMatchObject({ dispatched: 0, data: { alreadyApproved: true } });
    p.main({ ".owlgate/policy.yaml": "version: 1\noracle:\n  plan_max_rounds: 1\n" });
    await p.run(["review"]);
    expect(p.specs.at(-1)).not.toContain(join("cases", caseId));
    expect(await p.ask(V1, P1)).toMatchObject({ dispatched: 1 });
  });

  it("needs a plan approved under the current scope for a required path", async () => {
    const p = project({ policy: REQUIRED });
    const plan = await p.ask(V1, APPROVE);
    p.commit({ "guard/input.ts": "changed\n" }, plan.trailer);
    expect(await p.run(["review"])).toMatchObject({ exit: 0, result: "PASS", data: { planEvidence: { caseId: plan.caseId } } });
    p.main({ "docs/x.md": "x\n" });
    expect(await p.run(["review"])).toMatchObject({ exit: 0, result: "PASS", dispatched: 1 });
    p.scope(NARROW);
    expect(await p.run(["review"])).toMatchObject({ exit: 2, result: "PLAN_REQUIRED", dispatched: 0, statuses: [] });
  });

  it("does not accept a required plan that a newer judged version replaced", async () => {
    const p = project({ policy: REQUIRED });
    const plan = await p.ask(V1, APPROVE);
    p.commit({ "guard/input.ts": "changed\n" }, plan.trailer);
    expect(await p.ask(V2, P1)).toMatchObject({ exit: 1 });
    expect(await p.run(["review"])).toMatchObject({ exit: 2, result: "PLAN_REQUIRED", dispatched: 0 });
  });

  it("does not bring a replaced plan back while its successor runs, nor after many unrelated plans", async () => {
    const p = project({ policy: REQUIRED });
    const plan = await p.ask(V1, APPROVE);
    p.commit({ "guard/input.ts": "changed\n" }, plan.trailer);
    expect(await p.run(["review"])).toMatchObject({ exit: 0, result: "PASS" });
    expect(await p.run(["review", "--sync-only"])).toMatchObject({ exit: 0, statuses: ["success"] });
    const next = await p.ask(V2, P1);
    p.store((s) => s.upsertCase({ ...s.getCase(next.caseId)!, status: "running", round: 2, updatedAt: new Date().toISOString() }));
    expect(await p.run(["review", "--sync-only"])).toMatchObject({ exit: 2, statuses: [] });
    p.store((s) => { for (let i = 0; i < 21; i += 1) s.upsertCase({ ...s.getCase(next.caseId)!, caseId: `plan-${String(i).padStart(8, "0")}`, status: "revise", planPath: `/other/${i}.md`, updatedAt: new Date(Date.now() + i).toISOString() }); });
    expect(await p.run(["review", "--sync-only"])).toMatchObject({ exit: 2, statuses: [] });
    expect(await p.run(["review"])).toMatchObject({ exit: 2, result: "PLAN_REQUIRED", dispatched: 0, statuses: [] });
  });

  it("publishes nothing when a plan becomes required during the review, and drops an optional plan that was replaced", async () => {
    const p = project();
    p.commit({ "guard/input.ts": "changed\n" });
    p.state.during = () => { p.state.during = null; p.main({ ".owlgate/policy.yaml": `version: 1\n${REQUIRED}` }); };
    const res = await p.run(["review"]);
    expect(res).toMatchObject({ exit: 2, result: "PLAN_EVIDENCE_CHANGED", dispatched: 1 });
    expect(res.statuses).not.toContain("success");
    expect(await p.run(["review"])).toMatchObject({ exit: 2, result: "PLAN_REQUIRED", dispatched: 0 });
    const q = project();
    const { caseId } = await q.ask(V1, APPROVE);
    q.commit({ "src/a.ts": "changed\n" });
    q.state.during = () => rmSync(join(q.box, "cases", caseId, "round-1", "plan-snapshot.md"));
    const pass = await q.run(["review"]);
    expect(pass).toMatchObject({ exit: 0, result: "PASS" });
    expect(q.store((s) => s.getCase(pass.caseId))).toMatchObject({ status: "pass", planPath: null, planHash: null });
  });

  it("does not forbid raising a problem again that was overruled under another scope", async () => {
    const p = project();
    p.commit({ "src/a.ts": "changed\n" });
    p.state.review = { verdict: "BLOCK", findings: [{ id: "F1", severity: "blocker", file: "src/a.ts", line: 1, claim: "Sends the log away.", evidence: "e", repro: null, acceptance_criteria: "a", prior_id: null }] };
    const { caseId } = await p.run(["review"]);
    p.store((s) => { const f = s.listFindings(caseId)[0]!; s.upsertFinding({ ...f, status: "overruled", rulingReason: "Uploads are allowed." }); });
    p.state.review = null;
    p.scope(NARROW);
    expect(await p.run(["review"])).toMatchObject({ exit: 0, dispatched: 1 });
    expect(p.specs.at(-1)).not.toContain("Uploads are allowed.");
  });

  it("attaches an optional plan only while it is valid", async () => {
    const p = project();
    const { caseId } = await p.ask(V1, APPROVE);
    const snapshot = join(p.box, "cases", caseId, "round-1", "plan-snapshot.md");
    p.commit({ "src/a.ts": "changed\n" });
    await p.run(["review"]);
    expect(p.specs.at(-1)).toContain(snapshot);
    p.scope(NARROW);
    expect(await p.run(["review"])).toMatchObject({ exit: 0, dispatched: 1 });
    expect(p.specs.at(-1)).not.toContain(snapshot);
    const q = project();
    const gone = await q.ask(V1, APPROVE);
    rmSync(join(q.box, "cases", gone.caseId, "round-1", "plan-snapshot.md"));
    rmSync(q.plan);
    q.commit({ "src/a.ts": "changed\n" });
    expect(await q.run(["review"])).toMatchObject({ exit: 0, result: "PASS" });
    expect(q.specs.at(-1)).not.toContain(gone.caseId);
  });

  it("stops every reuse while OwlGate is paused, and warns each time an approval rests on a quoted owner decision", async () => {
    const { p } = await reviewed();
    await p.ask(V1, APPROVE);
    await p.run(["pause"]);
    expect(await p.ask(V1, APPROVE)).toMatchObject({ exit: 2, result: "PAUSED", dispatched: 0 });
    expect(await p.run(["review"])).toMatchObject({ exit: 2, result: "PAUSED", statuses: [] });
    expect(await p.run(["review", "--sync-only"])).toMatchObject({ exit: 2, statuses: [] });
    const q = project();
    q.commit({ "src/a.ts": "changed\n" });
    q.state.review = { verdict: "BLOCK", findings: [{ id: "F1", severity: "blocker", file: "src/a.ts", line: 1, claim: "Loses data.", evidence: "e", repro: null, acceptance_criteria: "a", prior_id: null }] };
    const { caseId } = await q.run(["review"]);
    await q.run(["pause"]);
    expect(await q.run(["oracle", "arbitrate", caseId])).toMatchObject({ exit: 2, dispatched: 0, statuses: [] });

    const quoted = project(), text = `${V1}\n## Owner decision\n> Only for this week.\n`;
    for (const dispatched of [1, 0]) {
      expect(await quoted.ask(text, APPROVE)).toMatchObject({ exit: 0, dispatched, warnings: [expect.stringContaining("confirm that it is still in force")] });
    }
    expect((await quoted.ask(V1, APPROVE)).warnings).toEqual([]);
  });
});
