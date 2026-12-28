import { readFileSync, unlinkSync, utimesSync, writeFileSync } from "node:fs";
import { afterEach, expect, it, vi } from "vitest";
import { confirmedWorkerSuccess, parseWorkerRead } from "../../src/adapters/orca-cli/replies.js";
import { decodeRoundOutcome } from "../../src/kernel/round-outcome.js";
import { planProject } from "../helpers/plan-project.js";

const cleanup: (() => void)[] = [];
afterEach(() => {
  vi.useRealTimers();
  for (const fn of cleanup.splice(0)) fn();
});

async function question(preexisting = false, flags: string[] = [], rebased = false) {
  const p = planProject(cleanup), port = p.ctx.orca;
  p.commit({ "src/b.ts": "b\n" });
  p.commit({ "src/a.ts": "b\n" });
  if (rebased) {
    p.state.review = { verdict: "BLOCK", findings: [{ id: "F1", severity: "blocker", file: "src/a.ts", line: 1, claim: "Original blocker", evidence: "e", repro: null, acceptance_criteria: "a", prior_id: null }] };
    expect((await p.run(["review"])).result).toBe("BLOCK");
    p.specs.length = 0;
    p.state.review = null;
    p.main({ "another.ts": "other\n" });
    p.git("rebase", "origin/main");
  }
  const head = p.git("rev-parse", "HEAD");
  p.state.pr = { number: "23", headSha: head, baseBranch: "main", state: "open" };
  const releases: string[] = [], checks: string[] = [], closed: string[] = [];
  let file = "", answer = "";
  const state = { waiting: true, working: false, lost: false, id: "dispatch_a", success: true, delayUntil: 0 };
  const read = port.workerRead!;
  port.workerRead = async req => {
    if (p.specs.length > 1 || (!state.waiting && !state.working)) return read(req);
    if (state.lost) return parseWorkerRead(req.dispatchId, { dispatch: { id: state.id }, projection: { outcome: "in_progress", stage: { dispatch: "dispatched", worker: "lost" } } });
    return parseWorkerRead(req.dispatchId, { dispatch: { id: state.id }, attention: state.waiting ? ["input"] : [], status: { worker: state.waiting ? "waiting" : "running" } });
  };
  port.readInbox = async () => state.waiting ? [{ type: "question", id: "q", body: "Which base?", dispatchId: state.id }] : [];
  port.workerSucceeded = async id => {
    checks.push(id);
    if (state.delayUntil) vi.setSystemTime(state.delayUntil);
    return confirmedWorkerSuccess({ dispatch: { id: state.id }, projection: {
      outcome: state.working ? "in_progress" : state.success ? "succeeded" : "failed", stage: { dispatch: "completed", worker: "succeeded" },
      attention: { requiresAction: state.waiting, categories: state.waiting ? ["input"] : [] },
    } }, id);
  };
  port.workerKeepOpen = async id => id === "dispatch_a";
  port.workerRelease = async ({ dispatchId }) => { releases.push(dispatchId); return { ok: false, dispatchId }; };
  port.closeTerminal = async handle => { closed.push(handle); return { ok: true, handle }; };
  p.state.during = () => {
    file = /conclusion_path:\s*`([^`]+)`/.exec(p.specs[0]!)![1]!;
    answer = readFileSync(file, "utf8");
    if (!preexisting) unlinkSync(file);
  };
  const first = await p.run(["review", ...flags]);
  expect(first).toMatchObject({ result: "REVIEWER_QUESTION", exit: 3, dispatched: 1 });
  p.state.during = null;
  const source = () => p.store(s => s.getRound(first.caseId, 1)!);
  const checkpoint = decodeRoundOutcome(source().result)?.questionCheckpoint;
  return { p, state, file, answer, head, releases, checks, closed, first, source, checkpoint };
}

it("retains a live first-round question after a verified rebase and validates its answer", async () => {
  const { p, state, file, answer, first, checkpoint } = await question(false, [], true);
  expect(checkpoint).toBeTruthy();
  expect(p.specs[0]).toContain("Original blocker");
  expect(await p.run(["review"])).toMatchObject({ result: "REVIEWER_QUESTION", dispatched: 0 });
  state.waiting = false;
  writeFileSync(file, answer);
  expect(await p.run(["review"])).toMatchObject({ exit: 0, dispatched: 0, data: { recoveredFrom: first.caseId } });
});

it("keeps the question until review checks the original answer and releases just that dispatch", async () => {
  const { p, state, file, answer, head, releases, checks, closed, first, source } = await question();
  expect(first.error?.next_command).toBe("owlgate review");
  expect(await p.run(["review"])).toMatchObject({ exit: 3, caseId: first.caseId, dispatched: 0 });
  expect(releases).toEqual([]);
  expect((await p.run(["status", "--attention"])).data).toMatchObject({
    attentionCount: 1, worktrees: [{ next: expect.stringContaining("owlgate review") }],
  });
  expect((await p.run(["report"])).data).toMatchObject({
    attention: [{ caseId: first.caseId }], humanNeeded: [{ caseId: first.caseId }],
  });
  state.waiting = false;
  state.working = true;
  writeFileSync(file, answer);
  expect(await p.run(["review"])).toMatchObject({ exit: 3, caseId: first.caseId, dispatched: 0 });
  state.lost = true;
  expect(await p.run(["review"])).toMatchObject({ exit: 3, caseId: first.caseId, dispatched: 0 });
  expect(checks).toEqual([]);
  state.working = false;
  const settled = await p.run(["review"]);
  expect(settled).toMatchObject({ exit: 0, dispatched: 0, data: { verdict: "PASS", recoveredFrom: first.caseId, headSha: head, terminalHandle: null } });
  expect(checks).toEqual(["dispatch_a"]);
  expect(releases).toEqual(["dispatch_a"]);
  expect(closed).toEqual([]);
  expect(source()).toMatchObject({ orcaDispatchId: "dispatch_a", orcaTaskId: "task_a", orcaRunId: "run_a" });
  expect(decodeRoundOutcome(source().result)?.attention).toBe("reviewer_question");
  expect((await p.run(["status", "--attention"])).data).toMatchObject({ attentionCount: 0 });
  expect((await p.run(["report"])).data).toMatchObject({ totalCases: 2, attention: [], humanNeeded: [] });
  expect((await p.run(["review"])).dispatched).toBe(0);
  expect(releases).toHaveLength(1);
});

it.each([["--base", "main"], ["--pr", "23"]])("keeps the original %s comparison in retry guidance", async (flag, value) => {
  const { first, p, checkpoint } = await question(false, [flag, value]);
  expect(checkpoint).toBeNull();
  expect(first.error?.next_command).not.toBe("owlgate review");
  expect(first.error?.details?.["recovery"]).toContain(flag);
  expect((await p.run(["status", "--attention"])).data).toMatchObject({ worktrees: [{ next: expect.stringContaining(flag) }] });
});

it("records blockers from the retained reviewer", async () => {
  const { p, state, file, answer, first } = await question();
  state.waiting = false;
  writeFileSync(file, JSON.stringify({ ...JSON.parse(answer), verdict: "BLOCK", findings: [
    { id: "F1", severity: "blocker", file: "src/a.ts", line: 1, claim: "Invalid", evidence: "b", repro: null, acceptance_criteria: "Use a", prior_id: null },
  ] }));
  const result = await p.run(["review"]);
  expect(result).toMatchObject({ dispatched: 0, data: { verdict: "BLOCK", recoveredFrom: first.caseId } });
  expect(p.store(s => s.listFindings(result.caseId))).toMatchObject([{ findingId: "F1" }]);
  expect(p.statuses).not.toContain("success");
  expect((await p.run(["report"])).data).toMatchObject({
    attention: [{ caseId: result.caseId, status: "block" }], humanNeeded: [],
  });
});

it.each(["foreign", "unknown", "failed", "changed policy", "missing", "malformed", "wrong head", "stale", "preexisting", "deadline", "expired", "changed base", "changed scope", "changed head", "forced"])(
  "requires a new reviewer for %s evidence", async reason => {
    const { first, p, state, file, answer, checkpoint, releases } = await question(reason === "preexisting");
    state.waiting = reason === "foreign";
    if (reason === "foreign") state.id = "other";
    if (reason === "failed") state.success = false;
    if (reason === "unknown") delete p.ctx.orca.workerSucceeded;
    if (reason === "changed policy") writeFileSync(p.ctx.env.OWLGATE_GLOBAL_POLICY_PATH, "version: 1\nreview:\n  timeout_minutes: 31\n");
    if (reason !== "missing") writeFileSync(file, reason === "malformed" ? "?" : reason === "wrong head" ? JSON.stringify({ ...JSON.parse(answer), head_sha: "1".repeat(40) }) : answer);
    if (reason === "stale") utimesSync(file, 1, 1);
    if (reason === "changed head") p.commit({ "src/a.ts": "c\n" });
    if (reason === "changed base") p.git("update-ref", "refs/remotes/origin/main", "HEAD^");
    if (reason === "changed scope") p.main({ "AGENTS.md": "# Rules\n\n## Project Scope\nUse a different scope.\n" });
    if (reason === "expired" || reason === "deadline") {
      vi.useFakeTimers({ toFake: ["Date"] });
      if (reason === "expired") vi.setSystemTime(checkpoint!.deadlineMs);
      else state.delayUntil = checkpoint!.deadlineMs;
    }
    const review = await p.run(reason === "forced" ? ["review", "--force"] : ["review"]);
    expect(review).toMatchObject({ dispatched: 1, exit: 0 });
    expect(review.data).not.toHaveProperty("recoveredFrom");
    if (reason === "forced") expect((await p.run(["report"])).data).toMatchObject({
      attention: [{ caseId: first.caseId }], humanNeeded: [{ caseId: first.caseId }],
    });
    expect(releases).toHaveLength(1);
  },
);
