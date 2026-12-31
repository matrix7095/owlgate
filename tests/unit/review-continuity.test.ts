import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, expect, it } from "vitest";
import { planProject, planText, scopeDoc, verdict } from "../helpers/plan-project.js";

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

function clone(p: Project, name: string) {
  const cwd = join(p.box, name);
  p.git("clone", "-q", "--template=", "--single-branch", "-b", "main", "-c", "user.name=Test",
    "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", pathToFileURL(p.root).href, cwd);
  const git = (...args: string[]) => p.git("-C", cwd, ...args);
  git("switch", "-qc", "feature");
  const commit = (text: string, file = "src/a.ts") => {
    writeFileSync(join(cwd, file), text + "\n");
    git("commit", "-qam", text);
    return git("rev-parse", "HEAD");
  };
  const review = (answer: object) => {
    p.state.review = { head_sha: git("rev-parse", "HEAD"), ...answer };
    return p.run(["review"], cwd);
  };
  return { cwd, git, commit, review };
}

async function blockedClone() {
  const p = planProject(cleanup, { policy: "review:\n  max_rounds: 2\n  arbitrate_after: 2\n" });
  const a = clone(p, "a"), b = clone(p, "b"), sha = a.commit("first");
  const first = await a.review({ verdict: "BLOCK", findings: [finding("F1"), finding("F3")] });
  expect(first).toMatchObject({ exit: 1, round: 1, result: "BLOCK", dispatched: 1 });
  p.store(s => s.upsertFinding({ ...s.getFinding(first.caseId, "F3")!, status: "overruled", rulingReason: "Specific to A" }));
  return { p, a, b, sha, caseId: first.caseId };
}

const snapshot = (p: Project, id: string) => p.store(s => [s.getCase(id), s.listRounds(id), s.listFindings(id)]);
const withFetch = (kind: string) => [false, true].map(fetched => ({ kind, fetched }));
const branches = [...withFetch("same branch"), ...withFetch("renamed branch")];
const independent = [...branches, { kind: "disjoint paths", fetched: true }];

it.each([...independent, ...withFetch("changed scope")])("reviews an independent clone ($kind, fetched: $fetched)", async ({ kind, fetched }) => {
  const { p, a, b, sha, caseId } = await blockedClone();
  const file = kind === "disjoint paths" ? "guard/input.ts" : "src/a.ts";
  b.commit("second", file);
  expect(() => b.git("cat-file", "-e", sha)).toThrow();
  if (fetched) {
    b.git("fetch", "-q", a.cwd, "feature");
    expect(b.git("merge-base", sha, "HEAD")).toBe(b.git("rev-parse", "origin/main"));
  }
  if (kind === "renamed branch") b.git("branch", "-m", "other");
  if (kind === "changed scope") {
    p.git("switch", "-q", "main");
    p.commit({ "AGENTS.md": scopeDoc("Compare results.") });
    b.git("fetch", "-q", "origin");
  }
  const before = snapshot(p, caseId);
  await p.run(["pause"], b.cwd);
  expect(await p.run(["review"], b.cwd)).toMatchObject({ exit: 2, result: "PAUSED", dispatched: 0, statuses: [] });
  await p.run(["resume"], b.cwd);
  expect(await p.run(["review", "--sync-only"], b.cwd)).toMatchObject({ exit: 2, result: "SYNC_UNAVAILABLE", dispatched: 0, statuses: [] });

  const next = await b.review({ verdict: "BLOCK", findings: [{ ...finding("F2"), file }] });
  expect(next).toMatchObject({ exit: 1, round: 1, result: "BLOCK", dispatched: 1, data: { scope: { kind: "full", priorSha: null } } });
  expect(next.caseId).not.toBe(caseId);
  expect(next.statuses).not.toContain("success");
  expect(p.specs.at(-1)).toContain("+second");
  expect(p.specs.at(-1)).not.toMatch(/Defect F[13]/);
  b.commit("repaired", file);
  expect(await b.review({ resolved_prior_ids: ["F2"] })).toMatchObject({ exit: 0, result: "PASS", caseId: next.caseId, round: 2, dispatched: 1 });
  expect(p.specs.at(-1)).toContain("Defect F2");
  expect(p.specs.at(-1)).not.toMatch(/Defect F[13]/);
  expect(snapshot(p, caseId)).toEqual(before);
});

it.each(branches)("keeps a synthetic owner skip in its own checkout ($kind, fetched: $fetched)", async ({ kind, fetched }) => {
  const { p, a, b, caseId } = await blockedClone();
  const head = b.commit("second"), before = snapshot(p, caseId), releases: string[] = [];
  if (fetched) b.git("fetch", "-q", a.cwd, "feature");
  if (kind === "renamed branch") b.git("branch", "-m", "other");
  p.ctx.orca.workerRelease = async ({ dispatchId }) => { releases.push(dispatchId); return { ok: false, dispatchId }; };
  const skipped = await p.run(["review", "--skip", "--reason", "synthetic B only"], b.cwd);
  expect(skipped).toMatchObject({ exit: 0, result: "skipped", dispatched: 0 });
  expect(skipped.caseId).not.toBe(caseId);
  expect(p.store(s => s.getCase(skipped.caseId))).toMatchObject({ status: "skipped", round: 1, lastReviewedSha: head });
  expect(snapshot(p, caseId)).toEqual(before);
  expect(releases).toEqual([]);
  if (fetched) {
    const local = await p.run(["review", "--skip", "--reason", "synthetic A only"], a.cwd);
    expect(local).toMatchObject({ exit: 0, caseId, result: "skipped" });
    expect(releases).toEqual(["dispatch_a"]);
  } else {
    expect(await a.review({ verdict: "BLOCK", findings: [finding("F1")] })).toMatchObject({ result: "MAX_ROUNDS_REACHED", caseId });
  }
});

it.each(["PASS", "BLOCK", "skipped"].flatMap(withFetch))("arbitrates A after B independently records $kind (fetched: $fetched)", async ({ kind, fetched }) => {
  const { p, a, b, caseId, sha } = await blockedClone();
  const otherSha = b.commit("second"), before = snapshot(p, caseId);
  if (fetched) {
    b.git("fetch", "-q", a.cwd, "feature");
    a.git("fetch", "-q", b.cwd, "feature");
    expect(a.git("merge-base", sha, otherSha)).toBe(a.git("rev-parse", "origin/main"));
  } else expect(() => a.git("cat-file", "-e", otherSha)).toThrow();
  const other = kind === "skipped" ? await p.run(["review", "--skip", "--reason", "synthetic B only"], b.cwd)
    : await b.review(kind === "BLOCK" ? { verdict: "BLOCK", findings: [finding("F2")] } : {});
  expect(other.result).toBe(kind);
  expect(other.caseId).not.toBe(caseId);
  expect(snapshot(p, caseId)).toEqual(before);
  const untouched = snapshot(p, other.caseId);

  expect(await p.run(["oracle", "arbitrate", caseId], a.cwd)).toMatchObject({
    exit: 0, dispatched: 1, statuses: ["success"], data: { outcome: "pass_by_arbitration", reviewCaseId: caseId },
  });
  expect(p.specs.at(-1)).toContain("## Arbitration Task");
  expect(p.writes.at(-1)?.sha).toBe(sha);
  expect(p.store(s => s.getCase(caseId))).toMatchObject({ status: "pass", round: 1, lastReviewedSha: sha });
  expect(p.store(s => s.getFinding(caseId, "F1")?.status)).toBe("overruled");
  expect(snapshot(p, other.caseId)).toEqual(untouched);
});

it.each(["same head", "descendant", "same tree", "unverified origin"])("keeps the supersession guard for B's skip with %s", async kind => {
  const { p, a, b, caseId, sha } = await blockedClone();
  if (kind === "unverified origin") b.commit("second");
  else if (kind === "same tree") {
    b.commit("first");
    b.git("commit", "--amend", "-qm", "same content");
    expect(b.git("rev-parse", "HEAD")).not.toBe(sha);
  } else {
    b.git("pull", "--ff-only", a.cwd, "feature");
    if (kind === "descendant") b.commit("follow-up");
  }
  const other = await p.run(["review", "--skip", "--reason", "synthetic B only"], b.cwd);
  expect(other.result).toBe("skipped");
  if (kind === "unverified origin") b.git("remote", "remove", "origin");
  const before = [snapshot(p, caseId), snapshot(p, other.caseId)];
  expect(await p.run(["oracle", "arbitrate", caseId], a.cwd)).toMatchObject({
    exit: 2, result: "ARBITRATION_ERROR", dispatched: 0, statuses: [], error: { message: expect.stringContaining("superseded") },
  });
  expect([snapshot(p, caseId), snapshot(p, other.caseId)]).toEqual(before);
});

it.each([false, true])("refuses B's shallow merge that hides A behind its second parent (fetched: %s)", async fetched => {
  const { p, a, b, caseId, sha } = await blockedClone();
  p.git("fetch", "-q", a.cwd, "feature");
  p.git("switch", "-qc", "child", "FETCH_HEAD");
  p.commit({ "src/a.ts": "descendant\n" });
  p.git("switch", "-q", "feature");
  p.git("merge", "--no-ff", "-qm", "merge child", "child");
  expect(p.git("merge-base", sha, "HEAD")).toBe(sha);
  b.git("fetch", "-q", "--depth=2", "origin", "feature");
  b.git("merge", "-q", "--ff-only", "FETCH_HEAD");
  if (fetched) a.git("fetch", "-q", "--depth=2", "origin", "feature");
  const head = b.git("rev-parse", "HEAD"), git = fetched ? a.git : b.git;
  expect(git("merge-base", "origin/main", head)).toBe(git("rev-parse", "origin/main"));
  expect(git("rev-list", head)).not.toContain(sha);
  const other = await p.run(["review", "--skip", "--reason", "synthetic B only"], b.cwd);
  expect(other.result).toBe("skipped");
  const before = [snapshot(p, caseId), snapshot(p, other.caseId)];
  expect(await p.run(["oracle", "arbitrate", caseId], a.cwd)).toMatchObject({
    exit: 2, result: "ARBITRATION_ERROR", dispatched: 0, statuses: [], error: { message: expect.stringContaining("superseded") },
  });
  expect([snapshot(p, caseId), snapshot(p, other.caseId)]).toEqual(before);
});

it.each(["independent", "shared"])("checks the earlier %s head when B skips twice on divergent commits", async kind => {
  const { p, a, b, caseId } = await blockedClone();
  if (kind === "shared") b.git("pull", "--ff-only", a.cwd, "feature");
  else b.commit("second");
  const skip = () => p.run(["review", "--skip", "--reason", "synthetic B only"], b.cwd);
  const other = await skip();
  b.git("switch", "-q", "-C", "feature", "origin/main");
  b.commit("unrelated");
  expect(await skip()).toMatchObject({ result: "skipped", caseId: other.caseId });
  const before = snapshot(p, caseId), untouched = snapshot(p, other.caseId);
  const result = await p.run(["oracle", "arbitrate", caseId], a.cwd);
  if (kind === "shared") {
    expect(result).toMatchObject({ exit: 2, result: "ARBITRATION_ERROR", dispatched: 0, statuses: [] });
    expect(snapshot(p, caseId)).toEqual(before);
  } else expect(result).toMatchObject({ exit: 0, dispatched: 1, statuses: ["success"] });
  expect(snapshot(p, other.caseId)).toEqual(untouched);
});

it.each(["before B", "during arbitration"])("keeps a same-head replacement created %s", async timing => {
  const { p, a, b, caseId, sha } = await blockedClone();
  const before = snapshot(p, caseId);
  let replacement = "", saved: ReturnType<typeof snapshot> | undefined, writes = 0;
  const replace = async () => {
    p.state.during = null;
    p.state.review = { head_sha: sha };
    const next = await p.run(["review", "--base", sha], a.cwd);
    expect(next.result).toBe("PASS");
    expect(next.caseId).not.toBe(caseId);
    replacement = next.caseId;
    saved = snapshot(p, replacement);
    writes = p.writes.length;
  };
  if (timing === "before B") await replace();
  b.commit("second");
  const other = await b.review({});
  expect(other.result).toBe("PASS");
  const untouched = snapshot(p, other.caseId), start = p.specs.length;
  writes = p.writes.length;
  if (timing === "during arbitration") p.state.during = replace;
  const result = await p.run(["oracle", "arbitrate", caseId], a.cwd);
  expect(result).toMatchObject({ exit: 2, result: "ARBITRATION_ERROR" });
  expect(p.specs.slice(start).filter(spec => spec.includes("## Arbitration Task"))).toHaveLength(timing === "before B" ? 0 : 1);
  if (timing === "before B") expect(result.error?.message).toContain(replacement);
  expect(p.writes).toHaveLength(writes);
  expect(snapshot(p, caseId)).toEqual(before);
  expect(snapshot(p, replacement)).toEqual(saved);
  expect(snapshot(p, other.caseId)).toEqual(untouched);
});

const rulings = [...independent, { kind: "descendant", fetched: true }].flatMap(r =>
  (r.kind === "same branch" || r.kind === "descendant" ? [false, true] : [false]).map(skip => ({ ...r, skip })));
it.each(rulings)("only gives a fresh reviewer rulings for the same change ($kind, fetched: $fetched, skip: $skip)", async ({ kind, fetched, skip }) => {
  const { p, a, b, caseId } = await blockedClone();
  expect(await p.run(["oracle", "arbitrate", caseId], a.cwd)).toMatchObject({ exit: 0 });
  expect(p.store(s => s.getCase(caseId)?.status)).toBe("pass");
  if (fetched) b.git("fetch", "-q", a.cwd, "feature");
  if (skip) {
    if (kind !== "descendant") a.git("reset", "--hard", "origin/main");
    a.commit("unreviewed");
    expect(await p.run(["review", "--skip", "--reason", "synthetic only"], a.cwd)).toMatchObject({ caseId, result: "skipped" });
  }
  if (skip || kind === "descendant") b.git("pull", "--ff-only", a.cwd, "feature");
  if (kind === "renamed branch") b.git("branch", "-m", "other");
  const file = kind === "disjoint paths" ? "guard/input.ts" : "src/a.ts";
  b.commit("second", file);
  const next = await b.review({ verdict: "BLOCK", findings: [{ ...finding("F2"), file }] });
  expect(next).toMatchObject({ exit: 1, result: "BLOCK", round: 1, dispatched: 1 });
  expect(p.specs.at(-1)?.includes("Not a defect.")).toBe(kind === "descendant");
  expect(p.specs.at(-1)?.includes("Specific to A")).toBe(kind === "descendant");
});

const outcomes = ["BLOCK", "PASS", "INVALID_CONCLUSION", "WORKTREE_TAMPERED"].flatMap(withFetch);
it.each(outcomes)("resumes the returning clone's BLOCK after an independent $kind (fetched: $fetched)", async ({ kind: result, fetched }) => {
  const { p, a, b, sha, caseId } = await blockedClone();
  const otherSha = b.commit("second");
  if (result === "WORKTREE_TAMPERED") p.state.during = () => { b.git("commit", "--allow-empty", "-qm", "concurrent"); };
  const answer = result === "BLOCK" ? { verdict: "BLOCK", findings: [finding("F2")] } : {};
  const other = await b.review(result === "INVALID_CONCLUSION" ? { verdict: "oops" } : answer);
  p.state.during = null;
  expect(other).toMatchObject({ result, dispatched: result === "INVALID_CONCLUSION" ? 2 : 1 });
  expect(p.store(s => s.getCase(other.caseId)?.round)).toBe(1);
  expect(other.caseId).not.toBe(caseId);
  const before = snapshot(p, other.caseId);
  a.commit("still broken");
  expect(() => a.git("cat-file", "-e", otherSha)).toThrow();
  if (fetched) a.git("fetch", "-q", b.cwd, "feature");
  expect(await p.run(["review", "--sync-only"], a.cwd)).toMatchObject({ result: "SYNC_UNAVAILABLE", dispatched: 0, statuses: [] });
  const next = await a.review({ verdict: "BLOCK", findings: [finding("F1")] });
  expect(next).toMatchObject({
    exit: 3, result: "MAX_ROUNDS_REACHED", caseId, dispatched: 1,
    error: { details: { round: 2, scope: { kind: "re_review", priorSha: sha } } },
  });
  expect(next.statuses).not.toContain("success");
  expect(p.specs.at(-1)).toContain("Defect F1");
  expect(p.specs.at(-1)).not.toContain("Defect F2");
  expect(p.store(s => s.getCase(caseId))).toMatchObject({ status: "human", round: 2 });
  expect(snapshot(p, other.caseId)).toEqual(before);

  if (result === "BLOCK") {
    const held = snapshot(p, caseId);
    if (fetched) b.git("fetch", "-q", a.cwd, "feature");
    b.commit("also still broken");
    expect(await b.review(answer)).toMatchObject({
      exit: 3, result: "MAX_ROUNDS_REACHED", caseId: other.caseId, dispatched: 1,
      error: { details: { round: 2, scope: { kind: "re_review", priorSha: otherSha } } },
    });
    expect(p.specs.at(-1)).toContain("Defect F2");
    expect(p.specs.at(-1)).not.toMatch(/Defect F[13]/);
    expect(snapshot(p, caseId)).toEqual(held);
  }
});

it("does not replace an interrupted review with a matching patch passed under another scope", async () => {
  const p = planProject(cleanup, { policy: "review:\n  max_rounds: 2\n" });
  const a = clone(p, "a"), b = clone(p, "b");
  p.git("switch", "-q", "main");
  p.commit({ "AGENTS.md": scopeDoc("Compare results.") });
  a.git("fetch", "-q", "origin");
  a.git("rebase", "origin/main");
  a.commit("same patch");
  expect(await a.review(block)).toMatchObject({ result: "BLOCK" });
  p.state.during = () => { a.git("commit", "--allow-empty", "-qm", "concurrent"); };
  expect(await a.review({})).toMatchObject({ result: "WORKTREE_TAMPERED" });
  p.state.during = null;
  b.commit("same patch");
  const other = await b.review({});
  expect(other).toMatchObject({ result: "PASS", dispatched: 1 });
  const before = snapshot(p, other.caseId);
  a.git("fetch", "-q", b.cwd, "feature");
  expect(await a.review(block)).toMatchObject({ exit: 3, result: "MAX_ROUNDS_REACHED", dispatched: 1 });
  expect(p.specs.at(-1)).toContain("Defect F1");
  expect(snapshot(p, other.caseId)).toEqual(before);
});

it.each(["first review", "re-review", "fetched re-review"])("keeps a returning clone's BLOCK during the other clone's %s", async kind => {
  const { p, a, b, caseId, sha } = await blockedClone();
  const answer = { verdict: "BLOCK", findings: [finding("F2")] };
  b.commit("second");
  const prior = kind === "first review" ? null : await b.review(answer);
  if (prior) {
    expect(prior).toMatchObject({ result: "BLOCK", round: 1 });
    b.commit("still broken in B");
  }
  a.commit("still broken in A");
  if (kind === "fetched re-review") a.git("fetch", "-q", b.cwd, "feature");
  let next: Awaited<ReturnType<typeof a.review>> | undefined, running: string | undefined;
  p.state.during = async () => {
    p.state.during = null;
    next = await a.review({ verdict: "BLOCK", findings: [finding("F1")] });
    running = p.store(s => s.findLatestCase({ kind: "review", worktreePath: b.cwd, status: "running" })?.caseId);
  };
  const other = await b.review(answer);
  expect(running).toBe(other.caseId);
  expect(other.caseId).not.toBe(caseId);
  expect(other).toMatchObject(prior ? { result: "MAX_ROUNDS_REACHED", caseId: prior.caseId } : { result: "BLOCK", round: 1 });
  expect(p.store(s => s.listFindings(other.caseId).map(f => f.findingId))).toEqual(["F2"]);
  expect(next).toMatchObject({
    result: "MAX_ROUNDS_REACHED", caseId, dispatched: 1,
    error: { details: { round: 2, scope: { kind: "re_review", priorSha: sha } } },
  });
  expect(p.specs.at(-1)).toContain("Defect F1");
  expect(p.specs.at(-1)).not.toContain("Defect F2");
});

it.each(["rebase", "interruption", "failed dispatch"])("keeps a returning clone's proven history after %s", async kind => {
  const { p, a, b } = await blockedClone();
  a.commit("follow-up");
  if (kind !== "interruption") {
    p.git("switch", "-q", "main");
    p.commit({ "upstream.ts": "extra\n" });
    a.git("fetch", "-q", "origin");
    a.git("rebase", "origin/main");
  }
  if (kind === "failed dispatch") {
    p.state.worker = "failed";
    expect(await a.review({})).toMatchObject({ exit: 10, result: "ORCA_WORKER_FAILED" });
    p.state.worker = "succeeded";
  } else if (kind === "interruption") {
    p.state.during = () => { a.git("commit", "--allow-empty", "-qm", "concurrent"); };
    expect(await a.review({})).toMatchObject({ exit: 5, result: "WORKTREE_TAMPERED" });
    p.state.during = null;
  }
  b.commit("second");
  expect(await b.review({})).toMatchObject({ result: "PASS", round: 1 });
  const next = await a.review({ verdict: "BLOCK", findings: [finding("F1")] });
  expect(next).toMatchObject({ exit: 3, result: "MAX_ROUNDS_REACHED", dispatched: 1, error: { details: { scope: { kind: "full" } } } });
  expect(p.specs.at(-1)).toContain("Defect F1");
});

it("keeps a fix amended in the same checkout on its blocked case", async () => {
  const { p, a, sha, caseId } = await blockedClone();
  writeFileSync(join(a.cwd, "src/a.ts"), "repaired\n");
  a.git("commit", "--amend", "-qam", "repaired");
  expect(a.git("merge-base", sha, "HEAD")).toBe(a.git("rev-parse", "origin/main"));
  expect(await a.review({ resolved_prior_ids: ["F1"] })).toMatchObject({ exit: 0, result: "PASS", caseId, round: 2, dispatched: 1 });
  expect(p.specs.at(-1)).toContain("Defect F1");
});

it("continues a BLOCK when the other clone has the reviewed commit in its history", async () => {
  const { p, a, b, sha, caseId } = await blockedClone();
  b.git("pull", "--ff-only", a.cwd, "feature");
  b.commit("repaired");
  expect(await b.review({ resolved_prior_ids: ["F1"] })).toMatchObject({
    exit: 0, result: "PASS", caseId, round: 2, dispatched: 1, data: { scope: { kind: "re_review", priorSha: sha } },
  });
  expect(p.specs.at(-1)).toContain("Defect F1");
});

it("reports a corrupt reviewed object without starting an independent review", async () => {
  const { p, b, sha, caseId } = await blockedClone();
  b.commit("second");
  const dir = join(b.cwd, ".git", "objects", sha.slice(0, 2));
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, sha.slice(2)), "corrupt");
  expect(await b.review({})).toMatchObject({ exit: 10, result: "COMMAND_ERROR", dispatched: 0, statuses: [] });
  expect(p.store(s => s.getCase(caseId))).toMatchObject({ status: "block", round: 1, lastReviewedSha: sha });
});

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
