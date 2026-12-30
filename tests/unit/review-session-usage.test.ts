import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { openDesk } from "../../src/usecases/desk.js";
import { describeRepo } from "../../src/usecases/repo.js";
import { readReviewBasis, type ReviewRequest } from "../../src/usecases/review/basis.js";
import { claimReview } from "../../src/usecases/review/queue.js";
import { planProject } from "../helpers/plan-project.js";

const cleanup: (() => void)[] = [];
afterEach(() => {
  vi.unstubAllEnvs();
  while (cleanup.length) cleanup.pop()!();
});

const reviewer = { agent: "claude", model: "claude-opus-5-5", family: "claude" };
const request: ReviewRequest = {
  isSyncOnly: false, isForced: false, base: undefined, pr: undefined, baseSource: "default", timeoutMinutes: undefined,
};

function project(limit = 400_000, rounds = 3) {
  const p = planProject(cleanup, {
    model: reviewer, policy: `review:\n  rotate_after_rounds: ${rounds}\n  rotate_after_tokens: ${limit}\n`,
  });
  vi.stubEnv("HOME", p.box);
  vi.stubEnv("USERPROFILE", p.box);
  const dir = join(p.box, ".claude", "projects", p.root.replace(/[^a-zA-Z0-9-]/g, "-"));
  mkdirSync(dir, { recursive: true });
  const transcript = (sessionId: string, tokens: number | null, task = "task_a") => {
    const path = join(dir, `${sessionId}.jsonl`);
    writeFileSync(path, [
      JSON.stringify({ timestamp: new Date().toISOString(), sessionId, content: task }),
      JSON.stringify({ message: { id: "reply", usage: { input_tokens: tokens } } }),
    ].join("\n"));
    return path;
  };
  p.state.review = { verdict: "BLOCK", findings: [{
    id: "F1", severity: "blocker", file: "src/a.ts", line: 1, claim: "Defect", evidence: "e",
    repro: null, acceptance_criteria: "Repair", prior_id: null,
  }] };
  p.commit({ "src/a.ts": "initial change\n" });
  return { ...p, transcript };
}

async function claimFix(p: ReturnType<typeof project>, caseId: string, reuse: boolean) {
  p.commit({ "src/a.ts": "fix\n" });
  const desk = { ...openDesk(p.ctx, describeRepo(p.root), { progress: () => {} }), forge: async () => p.ctx.forge };
  try {
    const basis = await readReviewBasis(desk, request);
    if (basis.kind === "refused") throw new Error(basis.message);
    expect(basis.rework?.caseId).toBe(caseId);
    const claim = await claimReview(desk, basis, null, request);
    expect(claim).toMatchObject({
      choice: { pick: reviewer, reuseSession: reuse },
      step: { action: reuse ? { kind: "dispatch_reuse", terminalHandle: "term_a" } : { kind: "dispatch_new", closePreviousTerminal: "term_a" } },
    });
  } finally { await desk.ledger.close(); }
}

it.each([
  { tokens: 120_000, limit: 400_000, rounds: 3, reuse: true },
  { tokens: 400_000, limit: 400_000, rounds: 3, reuse: false },
  { tokens: 120_000, limit: 1, rounds: 3, reuse: false },
  { tokens: null, limit: 1, rounds: 3, reuse: true },
  { tokens: 120_000, limit: 400_000, rounds: 1, reuse: false },
])("after BLOCK with $tokens tokens, limit $limit and $rounds rounds, reuse=$reuse", async ({ tokens, limit, rounds, reuse }) => {
  const p = project(limit, rounds);
  p.transcript("retained", tokens);
  const first = await p.run(["review"]);
  expect(first).toMatchObject({ result: "BLOCK", round: 1, data: reviewer });
  expect(p.store(s => s.getRound(first.caseId, 1))?.sessionId).toBe("retained");
  await claimFix(p, first.caseId, reuse);
});

it("does not trust a nearby transcript just because the first round recorded its ID", async () => {
  const p = project();
  p.transcript("unrelated", 500_000, "another task");
  const first = await p.run(["review"]);
  expect(first.result).toBe("BLOCK");
  expect(p.store(s => s.getRound(first.caseId, 1))?.sessionId).toBe("unrelated");
  await claimFix(p, first.caseId, true);
});

it("ignores a named transcript whose provider ID conflicts with the retained session", async () => {
  const p = project();
  const first = await p.run(["review"]);
  expect(first.result).toBe("BLOCK");
  p.store(s => s.upsertRound({ ...s.getRound(first.caseId, 1)!, sessionId: "retained" }));
  p.transcript("different", 500_000);
  await claimFix(p, first.caseId, true);
});

it.each([
  { added: 80_000, firstHandle: "term_a", reuse: true },
  { added: 280_000, firstHandle: "term_a", reuse: false },
  { added: 280_000, firstHandle: "different", reuse: true },
])("counts a long transcript once after $added more tokens since the turn on $firstHandle", async ({ added, firstHandle, reuse }) => {
  const p = project();
  const path = p.transcript("retained", 120_000);
  const first = await p.run(["review"]);
  expect(first.result).toBe("BLOCK");
  p.commit({ "src/a.ts": "first fix\n" });
  const second = await p.run(["review"]);
  expect(second).toMatchObject({ caseId: first.caseId, result: "BLOCK", round: 2, data: { reusedSession: true } });
  p.store(s => {
    s.upsertRound({ ...s.getRound(first.caseId, 1)!, terminalHandle: firstHandle });
    s.upsertRound({ ...s.getRound(first.caseId, 2)!, orcaTaskId: "task_b", orcaDispatchId: "dispatch_b" });
  });
  appendFileSync(path, [
    "", JSON.stringify({ content: "x".repeat(65_536) }), JSON.stringify({ content: "task_b dispatch_b" }),
    JSON.stringify({ message: { id: "reply-b", usage: { input_tokens: added } } }),
  ].join("\n"));
  await claimFix(p, first.caseId, reuse);
});

it("excludes the previous session from the same case when deciding round three", async () => {
  const p = project();
  p.transcript("retained", 120_000);
  const first = await p.run(["review"]);
  expect(first.result).toBe("BLOCK");
  p.commit({ "src/a.ts": "first fix\n" });
  const second = await p.run(["review"]);
  expect(second).toMatchObject({ caseId: first.caseId, result: "BLOCK", round: 2 });
  p.transcript("earlier", 400_000, "old_task");
  p.store(s => s.upsertRound({ ...s.getRound(first.caseId, 1)!, sessionId: "earlier", terminalHandle: "old_terminal", orcaTaskId: "old_task" }));
  expect(p.store(s => s.listRounds(first.caseId).map(r => r.sessionId))).toEqual(["earlier", "retained"]);
  await claimFix(p, first.caseId, true);
});
