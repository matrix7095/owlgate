import { afterEach, expect, it } from "vitest";
import { planProject, planText, verdict } from "../helpers/plan-project.js";

const cleanup: (() => void)[] = [];
afterEach(() => { while (cleanup.length) cleanup.pop()!(); });
const finding = (id: string, severity = "blocker") => ({
  id, severity, file: "src/a.ts", line: 1, claim: `Defect ${id}`, evidence: "e", repro: null, acceptance_criteria: "repair", prior_id: null,
});
const block = { verdict: "BLOCK", findings: [finding("F1"), finding("N1", "major")] };
const project = (policy = "") => {
  const p = planProject(cleanup, { policy });
  p.commit({ "src/a.ts": "changed\n" });
  p.state.review = block;
  return p;
};
type Project = ReturnType<typeof project>;
function advance(p: Project, n: number, method = "rebase") {
  p.commit({ [`src/${n}.ts`]: "extra\n" });
  p.main({ [`upstream-${n}.ts`]: "other\n" });
  p.git(method, ...(method === "merge" ? ["--no-edit"] : []), "origin/main");
}

it.each(["merge", "rebase"])("counts three valid BLOCKs across %s and sends only current blockers to arbitration", async (method) => {
  const p = project();
  const first = await p.run(["review"]);
  advance(p, 2, method);
  const second = await p.run(["review"]);
  expect(second).toMatchObject({ round: method === "merge" ? 2 : 1, result: "BLOCK", dispatched: 1, data: { scope: { kind: method === "merge" ? "re_review" : "full" } } });
  const spec = p.specs.at(-1)!;
  expect(spec).toContain("Defect F1");
  expect(spec).not.toContain("Defect N1");
  if (method === "rebase") {
    expect(second.caseId).not.toBe(first.caseId);
    expect(spec).toContain("UNTRUSTED_HISTORY");
    expect(spec).toContain("+changed");
    expect(spec).not.toContain("Re-Review Mode");
  }
  advance(p, 3, method);
  expect(await p.run(["review"])).toMatchObject({ exit: 0, dispatched: 2 });
  expect(p.specs.at(-1)).toContain("## Arbitration Task");
  expect(p.specs.at(-1)).not.toContain("Defect N1");
});

it.each(["tampered", "invalid"])("keeps the last BLOCK after %s attempts without counting them or accepting their answers", async (kind) => {
  const p = project("review:\n  max_rounds: 2\n  arbitrate_after: 2\n");
  const first = await p.run(["review"]);
  p.commit({ "src/b.ts": "next\n" });
  p.state.review = kind === "invalid" ? { verdict: "oops" } : null;
  if (kind === "tampered") p.state.during = () => { p.git("commit", "--allow-empty", "-qm", "concurrent"); };
  for (let i = 0; i < 2; i++) {
    const attempt = await p.run(["review"]);
    expect(attempt).toMatchObject(kind === "tampered" ? { exit: 5, result: "WORKTREE_TAMPERED" } : { exit: 3, result: "INVALID_CONCLUSION", dispatched: 2 });
    expect(attempt.statuses).not.toContain("success");
    expect(p.specs.at(-1)).toContain("Defect F1");
  }
  p.state.during = null;
  p.state.review = block;
  const next = await p.run(["review"]);
  expect(next).toMatchObject({ exit: 3, result: "MAX_ROUNDS_REACHED", dispatched: 1 });
  expect(p.specs.at(-1)).toContain("Defect F1");
  expect(p.store(s => s.getCase(first.caseId)?.status)).toBe(kind === "tampered" ? "tampered" : "human");
});

it("keeps upheld, unlocated leads separate from overruled findings and judges new blockers on the whole patch", async () => {
  const p = project();
  p.state.review = { verdict: "BLOCK", findings: [...block.findings, { ...finding("F2"), file: null, line: null }] };
  const first = await p.run(["review"]);
  p.store(s => {
    for (const [id, status] of [["F1", "overruled"], ["F2", "upheld"]] as const) s.upsertFinding({ ...s.getFinding(first.caseId, id)!, status });
  });
  advance(p, 2);
  p.state.review = { verdict: "BLOCK", findings: [finding("F1")] };
  const next = await p.run(["review"]);
  expect(next).toMatchObject({ exit: 1, round: 1, result: "BLOCK" });
  const spec = p.specs.at(-1)!;
  expect(spec).toContain("## Oracle Overruled Findings");
  expect(spec).toContain("Defect F1");
  expect(spec.split("Prior observations").at(-1)).toContain("Defect F2");
  expect(spec.split("Prior observations").at(-1)).not.toContain("Defect F1");
  expect(spec).not.toContain("Defect N1");
  expect(p.store(s => s.listFindings(next.caseId).map(f => f.findingId))).toEqual(["F1"]);
});

it.each(["force", "explicit", "scope", "rewrite", "rolling", "unknown", "first-force", "first-explicit"])("does not carry counts across %s", async (kind) => {
  const p = project("review:\n  max_rounds: 2\n");
  const argsBefore = kind === "first-force" ? ["--force"] : kind === "first-explicit" ? ["--base", "origin/main"] : [];
  const first = await p.run(["review", ...argsBefore]);
  expect(first.result).toBe("BLOCK");
  if (kind === "scope") p.scope("Different goal.");
  if (kind === "rewrite") {
    p.git("reset", "--hard", "origin/main");
    p.commit({ "src/a.ts": "changed \n" });
  }
  if (kind === "rolling" || kind === "unknown") p.store(s => {
    const round = s.getRound(first.caseId, 1)!, result = JSON.parse(round.result!);
    result.review_scope.rollingParent = kind === "rolling" ? true : undefined;
    s.upsertRound({ ...round, result: JSON.stringify(result) });
  });
  advance(p, 2);
  const args = kind === "force" ? ["--force"] : kind === "explicit" ? ["--base", "origin/main"] : [];
  expect(await p.run(["review", ...args])).toMatchObject({ exit: 1, round: 1, data: { scope: { kind: "full" } } });
});

it.each([false, true])("rechecks the source after an unsuccessful first dispatch (different patch: %s)", async changed => {
  const p = project("review:\n  max_rounds: 2\n");
  expect((await p.run(["review"])).result).toBe("BLOCK");
  advance(p, 2);
  p.state.worker = "failed";
  p.state.review = null;
  const failed = await p.run(["review"]);
  expect(failed).toMatchObject({ exit: 10, result: "ORCA_WORKER_FAILED", dispatched: 1 });
  expect(failed.statuses).not.toContain("success");
  p.state.worker = "succeeded";
  p.state.review = block;
  if (changed) {
    p.git("reset", "--hard", "origin/main");
    p.commit({ "src/a.ts": "another change\n" });
  }
  const next = await p.run(["review"]);
  expect(next.result).toBe(changed ? "BLOCK" : "MAX_ROUNDS_REACHED");
  expect(p.specs.at(-1)?.includes("Defect F1")).toBe(!changed);
});

it.each([false, true])("compares optional approval identity even for identical plan text (reapproved: %s)", async reapproved => {
  const p = planProject(cleanup, { policy: "review:\n  max_rounds: 2\n" });
  const text = planText("Read the log.", "Run tests."), answer = verdict("APPROVE");
  const original = await p.ask(text, answer);
  expect(original.result).toBe("APPROVE");
  p.commit({ "src/a.ts": "changed\n" });
  p.state.review = block;
  expect((await p.run(["review"])).result).toBe("BLOCK");
  advance(p, 2);
  if (reapproved) {
    const replacement = await p.ask(text, answer, "--force");
    expect(replacement.result).toBe("APPROVE");
    expect(replacement.caseId).not.toBe(original.caseId);
  }
  expect((await p.run(["review"])).result).toBe(reapproved ? "BLOCK" : "MAX_ROUNDS_REACHED");
  expect(p.specs.at(-1)?.includes("Defect F1")).toBe(!reapproved);
});
