import { spawnSync } from "node:child_process";
import { afterEach, expect, it, vi } from "vitest";
import { SqliteV1Store } from "../../src/adapters/sqlite/store.js";
import { runCli } from "../../src/apps/cli/index.js";
import { makeCaseRecord, makeRoundRecord } from "../../src/usecases/records.js";
import { planProject } from "../helpers/plan-project.js";

const cleanup: (() => void)[] = [];
afterEach(() => { while (cleanup.length) cleanup.pop()!(); });

const minute = 60_000;
function project(change: string) {
  const p = planProject(cleanup, {
    policy: "review:\n  max_concurrent_per_agent: 1\n",
    model: { agent: "codex", model: "gpt-6.2-astra", family: "openai" },
  });
  const sha = p.commit({ "src/a.ts": change });
  return { ...p, sha };
}

async function runningReview() {
  const p = project("first\n");
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  p.state.worker = "running";
  const first = p.run(["review", "--timeout", "20"]);
  await vi.advanceTimersByTimeAsync(0);
  vi.setSystemTime(Date.now() + 7 * minute);
  await vi.advanceTimersByTimeAsync(p.ctx.pollIntervalMs);
  const current = p.store(s => {
    const c = s.findLatestCase({ status: "running" })!;
    expect(JSON.parse(s.getSetting(`round-owner:${c.caseId}`)!)).toMatchObject({
      caseId: c.caseId, round: c.round, updatedAt: c.updatedAt, confirmedAt: Date.now(),
    });
    return c;
  });
  expect(p.statuses).toEqual(["pending"]);
  return { ...p, current, first };
}

it.each([1, 20])("waits across worktrees for the 20-minute owner with --timeout %i", async timeout => {
  const a = await runningReview(), b = project("second\n");
  const second = runCli(["review", "--timeout", String(timeout)], {
    ...b.ctx, v1DbPath: a.ctx.v1DbPath, stateDir: a.ctx.stateDir, forge: a.ctx.forge,
  });
  await vi.advanceTimersByTimeAsync(b.ctx.pollIntervalMs);
  const startsBeforeRelease = b.starts.length;
  a.state.worker = "succeeded";
  await vi.advanceTimersByTimeAsync(2 * b.ctx.pollIntervalMs);
  expect(await a.first).toMatchObject({ exit: 0, result: "PASS" });
  expect((await second).exitCode).toBe(0);
  expect(startsBeforeRelease).toBe(0);
  expect(b.starts).toHaveLength(1);
  expect(a.writes.map(w => [w.sha, w.state])).toEqual([
    [a.sha, "pending"], [a.sha, "success"], [b.sha, "pending"], [b.sha, "success"],
  ]);
});

it.each([1, 20])("refuses a competing verdict on the same SHA with --timeout %i", async timeout => {
  const a = await runningReview();
  a.state.review = { verdict: "BLOCK", findings: [{
    id: "F1", severity: "blocker", file: "src/a.ts", line: 1, claim: "Defect", evidence: "e",
    repro: null, acceptance_criteria: "repair", prior_id: null,
  }] };
  a.state.during = () => { a.state.worker = "succeeded"; };
  const second = await a.run(["review", "--timeout", String(timeout)]);
  a.state.worker = "succeeded";
  await vi.advanceTimersByTimeAsync(a.ctx.pollIntervalMs);
  expect(await a.first).toMatchObject({ exit: 0, result: "PASS" });
  expect(second).toMatchObject({ exit: 2, result: "REVIEW_IN_PROGRESS", caseId: a.current.caseId, dispatched: 0 });
  expect(a.store(s => s.listCases())).toHaveLength(1);
  expect(a.writes.map(w => [w.sha, w.context, w.state])).toEqual([
    [a.sha, "owlgate/review", "pending"], [a.sha, "owlgate/review", "success"],
  ]);
});

function reservation() {
  vi.useFakeTimers({ toFake: ["Date"] });
  const db = new SqliteV1Store(":memory:");
  cleanup.push(() => db.close());
  const first = makeCaseRecord({
    caseId: "rev-first", role: "reviewer", kind: "review", status: "running", round: 1,
    repo: "org/repo", worktreePath: "/work", branch: "feature",
  });
  const next = () => ({ ...first, caseId: "rev-next", updatedAt: new Date().toISOString() });
  const slots = (minutes: number) => ({
    agent: "codex", maxConcurrentPerAgent: 1, deadlineMs: Date.now() + minutes * minute,
    freshCutoffIso: new Date(Date.now() - (minutes + 5) * minute).toISOString(),
  });
  return { db, first, next, slots, key: `round-owner:${first.caseId}` };
}

it("holds a slot before dispatch and bounds lost contact by the actual worker deadline", () => {
  const { db, first, next, slots } = reservation();
  const start = Date.now();
  expect(db.tryBeginRunningCaseWithSlot(first, slots(20)).acquired).toBe(true);
  vi.setSystemTime(start + 7 * minute);
  expect(db.countActiveRunningAgents(slots(1).freshCutoffIso).get("codex")).toBe(1);
  expect(db.tryBeginRunningCaseWithSlot(next(), { ...slots(1), agent: "claude" })).toMatchObject({ busyCaseId: first.caseId });
  const deadline = start + 21 * minute;
  db.recordWorkerCheck(first.caseId, first.round, Date.now(), deadline);
  vi.setSystemTime(deadline + 5 * minute);
  expect(db.countActiveRunningAgents(slots(1).freshCutoffIso).get("codex")).toBe(1);
  vi.setSystemTime(Date.now() + 1);
  expect(db.countActiveRunningAgents(slots(30).freshCutoffIso).size).toBe(0);
  expect(db.tryBeginRunningCaseWithSlot(next(), slots(30)).acquired).toBe(true);
});

it("reclaims a dead process even with a fresh check and time left", () => {
  const { db, first, next, slots, key } = reservation();
  db.tryBeginRunningCaseWithSlot(first, slots(20));
  db.recordWorkerCheck(first.caseId, first.round, Date.now());
  const exited = spawnSync(process.execPath, ["-e", "process.exit(0)"]);
  expect(exited.status).toBe(0);
  db.setSetting(key, JSON.stringify({ ...JSON.parse(db.getSetting(key)!), pid: exited.pid }));
  expect(db.recoverInterruptedCases()).toMatchObject([{ caseId: first.caseId }]);
  expect(db.getCase(first.caseId)?.status).toBe("error");
  expect(db.tryBeginRunningCaseWithSlot(next(), slots(1)).acquired).toBe(true);
});

it("keeps legacy age and matching contact evidence without extending stale or unrelated owners", () => {
  const { db, first, next, slots, key } = reservation();
  db.upsertCase(first);
  db.upsertRound(makeRoundRecord({
    caseId: first.caseId, round: 1, trigger: "manual", reason: "review", agent: "codex", startedAt: first.updatedAt,
  }));
  const count = () => db.countActiveRunningAgents(slots(1).freshCutoffIso).get("codex") ?? 0;
  expect(count()).toBe(1);
  vi.setSystemTime(Date.now() + 7 * minute);
  expect(count()).toBe(0);
  db.beginRunningCase(first);
  db.recordWorkerCheck(first.caseId, first.round, Date.now());
  expect(count()).toBe(1);
  expect(db.tryBeginRunningCaseWithSlot(next(), slots(1))).toMatchObject({ busyCaseId: first.caseId });
  const owner = JSON.parse(db.getSetting(key)!);
  for (const changed of [{ caseId: "other" }, { round: 2 }, { updatedAt: next().updatedAt }]) {
    db.setSetting(key, JSON.stringify({ ...owner, deadlineMs: slots(20).deadlineMs, ...changed }));
    expect(count()).toBe(0);
  }
  db.setSetting(key, "{");
  expect(count()).toBe(0);
  db.setSetting(key, JSON.stringify({ ...owner, confirmedAt: Date.now() + minute }));
  expect(count()).toBe(0);
  db.setSetting(key, JSON.stringify(owner));
  vi.setSystemTime(Date.now() + 3 * minute);
  expect(count()).toBe(0);
  expect(db.tryBeginRunningCaseWithSlot(next(), slots(1)).acquired).toBe(true);
});
