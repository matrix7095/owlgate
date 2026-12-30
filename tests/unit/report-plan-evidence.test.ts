import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import type { StoredRoundResult } from "../../src/kernel/round-outcome.js";
import { copyDirectoryRecursiveSync } from "../helpers/git-template.js";
import { planProject, planText, verdict } from "../helpers/plan-project.js";

const cleanup: (() => void)[] = [];
afterEach(() => { while (cleanup.length) cleanup.pop()!(); });

function project() {
  const p = planProject(cleanup, { policy: 'oracle:\n  require_plan_for: ["guard/**"]\n' });
  p.git("remote", "add", "origin", "https://source.example.invalid/org/sample.git");
  return p;
}

const text = planText("Check input.", "Test guarded input.");

async function reviewedInFirstCheckout() {
  const p = project(), second = join(p.box, "second");
  copyDirectoryRecursiveSync(p.root, second);
  const a = await p.ask(text, verdict("APPROVE"));
  const b = await p.run(["oracle", "plan", p.plan], second);
  expect(a).toMatchObject({ result: "APPROVE", dispatched: 1 });
  expect(b).toMatchObject({ result: "APPROVE", dispatched: 1, data: { planHash: a.data["planHash"] } });
  expect(b.caseId).not.toBe(a.caseId);
  const [first, later] = p.store(s => {
    const left = s.getCase(a.caseId)!, right = s.getCase(b.caseId)!;
    expect(right.worktreePath).not.toBe(left.worktreePath);
    expect(right).toMatchObject({ repo: left.repo, branch: left.branch, planPath: left.planPath, planHash: left.planHash });
    return [s.getRound(a.caseId, 1)!, s.getRound(b.caseId, 1)!] as const;
  });
  expect(Date.parse(first.endedAt!)).toBeLessThan(Date.parse(later.endedAt!));

  const base = p.git("rev-parse", "HEAD");
  p.main({ "other.md": "Independent change\n" });
  const policySha = p.git("rev-parse", "origin/main");
  expect(policySha).not.toBe(base);
  const head = p.commit({ "guard/input.ts": "updated\n" }, a.trailer);
  const review = await p.run(["review"]);
  expect(review).toMatchObject({ result: "PASS", data: { planEvidence: {
    caseId: a.caseId, planHash: a.data["planHash"], planHead: base, policySha, baseSha: base, headSha: head,
  } } });
  const round = p.store(s => s.getRound(review.caseId, 1)!);
  expect(Date.parse(later.endedAt!)).toBeLessThanOrEqual(Date.parse(round.startedAt));
  const { plan_evidence: receipt, ...legacy }: StoredRoundResult = JSON.parse(round.result!);
  expect(receipt).toEqual(review.data["planEvidence"]);
  expect((await p.run(["why", review.caseId])).data["planEvidence"]).toEqual(receipt);
  return { p, a, b, round, receipt: receipt!, legacy };
}

it("reports the recorded approval even when another checkout approved the same plan later", async () => {
  const { p, a, b, round, legacy } = await reviewedInFirstCheckout();
  for (const args of [["report", "--project"], ["report"]]) {
    expect((await p.run(args)).data).toMatchObject({
      oracles: { plans: 2 },
      reviews: { total: 1, passed: 1, withApprovedPlan: 1, withoutApprovedPlan: 0, unconfirmed: 0 },
      planCoverage: [{ caseId: round.caseId, planCaseId: a.caseId, unconfirmed: false }],
    });
  }

  p.store(s => s.upsertRound({ ...round, result: JSON.stringify(legacy) }));
  expect((await p.run(["report"])).data["planCoverage"]).toMatchObject([
    { caseId: round.caseId, planCaseId: b.caseId, unconfirmed: false },
  ]);
});

it("keeps the prior verdict's receipt when a later round has no verdict", async () => {
  const { p, a, round } = await reviewedInFirstCheckout();
  p.store(s => {
    const review = s.getCase(round.caseId)!;
    s.upsertCase({ ...review, status: "skipped", round: 2, lastReviewedSha: review.baseSha });
    s.upsertRound({ ...round, round: 2, headSha: review.baseSha, agent: null, result: '{"skipped":true}' });
  });
  expect((await p.run(["report"])).data).toMatchObject({
    reviews: { skipped: 1, withApprovedPlan: 1, unconfirmed: 0 },
    planCoverage: [{ caseId: round.caseId, planCaseId: a.caseId }],
  });
});

it("never substitutes a similar approval for missing or inconsistent evidence", async () => {
  const { p, a, b, round, receipt, legacy } = await reviewedInFirstCheckout();
  const unconfirmed = {
    reviews: { total: 1, passed: 1, withApprovedPlan: 0, withoutApprovedPlan: 1, unconfirmed: 1 },
    planCoverage: [{ caseId: round.caseId, planCaseId: null, unconfirmed: true }],
  };
  for (const invalid of [null, "broken", {}, { ...receipt, caseId: b.caseId }, { ...receipt, planHash: "wrong" },
    { ...receipt, planHead: receipt.headSha }, { ...receipt, headSha: receipt.baseSha },
    { ...receipt, baseSha: receipt.headSha }, { ...receipt, policySha: "invalid" }]) {
    p.store(s => s.upsertRound({ ...round, result: JSON.stringify({ ...legacy, plan_evidence: invalid }) }));
    expect((await p.run(["report"])).data, JSON.stringify(invalid)).toMatchObject(unconfirmed);
  }
  const approval = p.store(s => s.getRound(a.caseId, 1)!);
  p.store(s => {
    s.upsertRound(round);
    s.upsertRound({ ...approval, endedAt: new Date(Date.parse(round.startedAt) + 1).toISOString() });
  });
  expect((await p.run(["report"])).data).toMatchObject(unconfirmed);
  p.store(s => {
    s.upsertRound(approval);
    s.upsertCase({ ...s.getCase(a.caseId)!, status: "error" });
  });
  expect((await p.run(["report", "--project"])).data).toMatchObject(unconfirmed);
});

it("rejects an earlier approval superseded in the same checkout before review", async () => {
  const p = project(), a = await p.ask(text, verdict("APPROVE"));
  const later = await p.run(["oracle", "plan", p.plan, "--force"]);
  expect(later).toMatchObject({ result: "APPROVE", dispatched: 1 });
  expect(later.caseId).not.toBe(a.caseId);
  p.commit({ "guard/input.ts": "updated\n" }, a.trailer);
  expect(await p.run(["review"])).toMatchObject({ result: "PLAN_REQUIRED", exit: 2, dispatched: 0 });
  expect((await p.run(["report"])).data["planCoverage"]).toEqual([]);
});
