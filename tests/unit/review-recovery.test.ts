import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { SqliteV1Store } from "../../src/adapters/sqlite/store.js";
import { makeCaseRecord, makeRoundRecord, resolveOrcaPort, runWorkerSessionLoop } from "../../src/apps/cli/commands/review-helpers.js";
import { pinInterruptedReview, readInterruptedReview } from "../../src/apps/cli/commands/review-recovery.js";
import { ReviewTiming } from "../../src/apps/cli/commands/review-timing.js";
import { summarizeActivity } from "../../src/apps/cli/commands/report-activity.js";
import { validateReviewerConclusionSemantics } from "../../src/kernel/roles.js";
import type { OrcaWorkerReadResult } from "../../src/ports/orca.js";

const first = makeCaseRecord({ caseId: "rev-12345678", repo: "org/repo", branch: "test", role: "reviewer", kind: "review",
  status: "running", worktreePath: "/work", round: 1, baseSha: "a".repeat(40) });
const pick = { agent: "codex", model: "model", family: "openai", effort: "high" } as const;
const headSha = "b".repeat(40);
const round = makeRoundRecord({ ...pick, caseId: first.caseId, round: 1, trigger: "manual", reason: "review",
  headSha, orcaDispatchId: "dispatch", terminalHandle: "term", startedAt: first.updatedAt });
const slot = { agent: "codex", maxConcurrentPerAgent: 3, freshCutoffIso: new Date(Date.now() - 60_000).toISOString() };

it("rejects a second active review across agents and lets a stale owner expire", () => {
  const store = new SqliteV1Store(":memory:");
  try {
    expect(store.tryBeginRunningCaseWithSlot(first, slot).acquired).toBe(true);
    const next = { ...first, caseId: "rev-22222222" };
    expect(store.tryBeginRunningCaseWithSlot(next, { ...slot, agent: "claude" })).toMatchObject({ busyCaseId: first.caseId });
    expect(store.getCase(next.caseId)).toBeNull();
    store.upsertCase({ ...first, status: "pass" });
    expect(store.tryBeginRunningCaseWithSlot(next, { ...slot, observed: first })).toMatchObject({ changedCaseId: first.caseId });
    store.upsertCase({ ...first, updatedAt: "2025-01-01T00:00:00.000Z" });
    expect(store.tryBeginRunningCaseWithSlot(next, slot).acquired).toBe(true);
  } finally { store.close(); }
});

it("requires an intact pinned result, the same context and a confirmed successful dispatch before revalidation", async () => {
  const stateDir = mkdtempSync(join(tmpdir(), "owlgate-resume-"));
  const db = join(stateDir, "test.sqlite");
  const before = new SqliteV1Store(db);
  before.beginRunningCase(first);
  before.upsertRound(round);
  before.close();
  const store = new SqliteV1Store(db);
  try {
    const current = { ...first, caseId: "rev-22222222", updatedAt: new Date().toISOString() };
    const ctx = { current, stateDir, policy: "current", render: () => "spec", clean: () => true };
    const dir = join(stateDir, "cases", first.caseId, "round-1");
    mkdirSync(dir, { recursive: true });
    const path = join(dir, "conclusion.json");
    const text = JSON.stringify({ verdict: "PASS", head_sha: headSha, summary: "checked", findings: [], resolved_prior_ids: [] });
    writeFileSync(path, text);
    const success: OrcaWorkerReadResult = { ok: true, dispatchId: "dispatch", outcome: "succeeded", dispatchState: "completed", attention: [] };
    let read = success;
    const { orca } = resolveOrcaPort({ cwd: stateDir, orca: { workerRead: async () => read } }, stateDir);
    store.beginRunningCase(current);
    const recover = (input = ctx) => readInterruptedReview(store, orca, input, round);
    expect(await recover()).toBeNull();
    pinInterruptedReview(store, { ...ctx, current: first }, round, "spec");
    expect(store.getCase(first.caseId)?.status).toBe("error");
    for (const patch of [{ ok: false }, { dispatchId: "other" }, { outcome: "failed" }, { outcome: null },
      { dispatchState: "dispatched" }, { workerState: "lost" }, { attention: ["input"] }]) {
      read = { ...success, ...patch };
      expect(await recover()).toBeNull();
    }
    read = success;
    expect(await recover({ ...ctx, clean: () => false })).toBeNull();
    expect(await recover({ ...ctx, policy: "different" })).toBeNull();
    expect(await recover({ ...ctx, render: () => "changed" })).toBeNull();
    expect(await readInterruptedReview(store, orca, ctx, { ...round, headSha: "other" })).toBeNull();
    writeFileSync(path, text + " ");
    expect(await recover()).toBeNull();
    writeFileSync(path, text);
    const result = await runWorkerSessionLoop({
      recovery: ctx, store, orca, startWorker: async () => { throw Error("unexpected dispatch"); }, repoRoot: stateDir,
      roundDir: join(stateDir, "new"), caseId: current.caseId, round: 1, headSha, trigger: "manual", ruleIndex: null,
      reason: "review", pick, cliVersion: null, promptHash: null, startedAt: current.updatedAt, fromTerminal: undefined,
      checkTamper: true, timeoutMinutes: 1, pollIntervalMs: 1, retrySeedPrefix: "test", keepOpen: false,
      missingConclusionError: () => "missing", invalidJsonError: () => "invalid", renderSpec: ctx.render,
      validateConclusion: parsed => validateReviewerConclusionSemantics(parsed, headSha), canRetryInvalid: () => false,
    });
    expect(result).toMatchObject({ ok: true, recoveredFrom: first.caseId, conclusion: { verdict: "PASS" } });
  } finally { store.close(); rmSync(stateDir, { recursive: true, force: true }); }
});

it("separates recovery, repeat attempts, missing phases and publication in reports", () => {
  const store = new SqliteV1Store(":memory:");
  try {
    store.upsertCase(first);
    const timing = new ReviewTiming();
    for (const phase of ["start", "worker", "validation", "start", "worker", "validation"] as const) timing.enter(phase);
    timing.enter();
    store.upsertRound({ ...round, result: JSON.stringify({ timing_ms: timing.ms, attempts: timing.attempts }) });
    store.recordPublishTime(first.caseId, 1, 42);
    store.upsertRound({ ...round, round: 2, result: JSON.stringify({ recovered_from: "old", verdict: "PASS" }) });
    const { activity, usage } = summarizeActivity(store.reportActivity("2020-01-01"), true);
    expect(usage?.matchedPercent).toBeNull();
    expect(activity).toMatchObject({ recoveredReviews: 1, dispatchedReviewerRounds: 1, retries: 1 });
    expect(activity.timings).toContainEqual({ phase: "publish", samples: 1, totalMs: 42 });
    expect(activity.timings).toContainEqual({ phase: "queue", samples: 0, totalMs: 0 });
  } finally { store.close(); }
});
