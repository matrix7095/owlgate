import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SqliteV1Store } from "../../src/adapters/sqlite/store.js";
import { executeDecideReview } from "../helpers/decide-review.js";

const caseId = "dec-54a7f00d";
let home: string;
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "owlgate-rollback-"));
  for (const key of Object.keys(process.env)) if (key.startsWith("GIT_")) vi.stubEnv(key, undefined);
  for (const key of ["HOME", "USERPROFILE", "XDG_CONFIG_HOME", "XDG_STATE_HOME", "GIT_CEILING_DIRECTORIES"]) vi.stubEnv(key, home);
  vi.stubEnv("GIT_CONFIG_NOSYSTEM", "1");
});
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(home, { recursive: true, force: true });
});

function fixture(linked: boolean, count: number) {
  const main = join(home, "repo"), cwd = linked ? join(home, "other tree") : main;
  const branch = linked ? "topic" : "main", v1DbPath = join(home, "decision.sqlite");
  mkdirSync(main);
  const run = (dir: string, ...args: string[]) => execFileSync("git", args, { cwd: dir, encoding: "utf8", stdio: "pipe" }).trim();
  const git = (...args: string[]) => run(cwd, ...args);
  run(main, "init", "--template=", "-b", "main");
  run(main, "config", "user.name", "Test");
  run(main, "config", "user.email", "test@example.invalid");
  run(main, "commit", "--allow-empty", "-m", "initial");
  if (linked) run(main, "worktree", "add", "-b", branch, cwd);
  const commit = (file: string, value: string, attributed = false) => {
    writeFileSync(join(cwd, file), value + "\n");
    git("add", file);
    git("commit", "-m", value, ...(attributed ? ["-m", `OwlGate-Decision: ${caseId}`] : []));
    return git("rev-parse", "HEAD");
  };
  commit("keep", "original");
  const undone = commit("keep", "temporary"), baseSha = commit("keep", "original");
  const named = [commit("first", "one", true)], other = commit("other", "unrelated");
  if (count === 2) named.unshift(commit("second", "two", true));

  const store = new SqliteV1Store(v1DbPath), now = new Date().toISOString();
  try {
    store.upsertCase({
      caseId, role: "oracle", kind: "decide", repo: "local/repo", branch, worktreePath: cwd, status: "decided", round: 1,
      baseSha, lastReviewedSha: null, planPath: null, planHash: null, createdAt: now, updatedAt: now,
    });
    store.upsertDelegationDecision({
      caseId, leaseId: null, route: "lease", optionId: "a", confidence: "high", rationale: "test",
      compensationJson: JSON.stringify({ kind: "git_revert", base_sha: baseSha, summary: "Undo the attributed commits" }),
      reviewStatus: "pending", reviewedAt: null, createdAt: now,
    });
  } finally { store.close(); }

  const readLedger = <T>(read: (store: SqliteV1Store) => T) => {
    const db = new SqliteV1Store(v1DbPath);
    try { return read(db); } finally { db.close(); }
  };
  const decision = () => readLedger(db => db.getDelegationDecision(caseId));
  const attempt = () => readLedger(db => db.getRollbackAttempt(caseId));
  const rollback = (confirmManual = false) => executeDecideReview({ caseId, rollback: true, accept: false, confirmManual, v1DbPath });
  const accept = () => executeDecideReview({ caseId, rollback: false, accept: true, v1DbPath });
  const gitDir = git("rev-parse", "--absolute-git-dir");
  const path = (name: string) => join(gitDir, name);
  const seq = path("sequencer");
  const files = (dir: string) => readdirSync(dir).filter(f => f !== ".git").map(f => [f, readFileSync(join(dir, f))]);
  const snapshot = () => ({
    head: git("rev-parse", "HEAD"), main: run(main, "rev-parse", "HEAD"), files: files(cwd), decision: decision(),
    sequencer: existsSync(seq) ? files(seq) : null,
    metadata: ["HEAD", "index", "ORIG_HEAD", "MERGE_HEAD", "MERGE_MSG", "COMMIT_EDITMSG", "REVERT_HEAD", "CHERRY_PICK_HEAD", "AUTO_MERGE"].map(name => {
      const file = path(name);
      return existsSync(file) ? readFileSync(file) : null;
    }),
  });
  return { main, cwd, git, commit, named, other, undone, baseSha, path, rollback, accept, snapshot, decision, attempt, files, v1DbPath };
}

type Fixture = ReturnType<typeof fixture>;

function failAfterRevert(f: Fixture, event = "UPDATE OF review_status ON delegation_decisions") {
  const before = f.snapshot(), db = new DatabaseSync(f.v1DbPath);
  try {
    db.exec(`CREATE TRIGGER fail_write BEFORE ${event}
      BEGIN SELECT RAISE(ABORT, 'storage unavailable after Git'); END`);
    expect(f.rollback()).toMatchObject({
      ok: false, exitCode: 1, code: "COMMAND_ERROR", message: expect.stringMatching(/Git completed the rollback.*storage unavailable after Git/),
      nextCommand: `owlgate decide-review ${caseId} --rollback`,
    });
    expect(f.git("rev-parse", `HEAD~${f.named.length}`)).toBe(before.head);
    expect(f.git("ls-files")).toBe("keep\nother");
    expect(f.decision()).toEqual(before.decision);
    expect(f.attempt()).toBeTruthy();
    db.exec("DROP TRIGGER fail_write");
  } finally { db.close(); }
}

function retryWithoutRevert(f: Fixture, confirmManual = false) {
  const before = f.snapshot(), trace = join(home, "retry-trace.json");
  writeFileSync(trace, "");
  vi.stubEnv("GIT_TRACE2_EVENT", trace);
  const result = f.rollback(confirmManual);
  vi.stubEnv("GIT_TRACE2_EVENT", undefined);
  expect(readFileSync(trace, "utf8").split("\n").filter(line => line.includes('"revert"'))).toEqual([]);
  expect(f.snapshot()).toEqual({ ...before, decision: f.decision() });
  return result;
}

it("does not touch Git when the initial rollback intent cannot be saved", () => {
  const f = fixture(false, 1), before = f.snapshot(), db = new DatabaseSync(f.v1DbPath);
  try {
    db.exec("CREATE TRIGGER fail_intent BEFORE INSERT ON settings BEGIN SELECT RAISE(ABORT, 'intent unavailable'); END");
    expect(() => f.rollback()).toThrow("intent unavailable");
    expect(f.snapshot()).toEqual(before);
    expect(f.attempt()).toBeNull();
    db.exec("DROP TRIGGER fail_intent");
  } finally { db.close(); }
  expect(f.rollback()).toMatchObject({ exitCode: 0, data: { reviewStatus: "rolled_back", executed: true } });
  expect(f.attempt()).toBeNull();
});

it.each([
  { linked: false, count: 1, restore: false },
  { linked: true, count: 1, restore: true },
  { linked: false, count: 2, restore: true },
])("settles a completed revert without replaying it (count=$count, restore=$restore)", ({ linked, count, restore }) => {
  const f = fixture(linked, count);
  failAfterRevert(f);
  if (restore) {
    f.commit("first", "one");
    if (count === 2) f.commit("second", "two");
  }
  const result = retryWithoutRevert(f);
  expect(result).toMatchObject({ ok: true, exitCode: 0, data: {
    reviewStatus: "rolled_back", alreadyRolledBack: true, executed: false,
  } });
  if (result.ok) expect(result.plainText).toContain("Recorded the earlier Git rollback");
  const settled = f.decision();
  expect(settled).toMatchObject({ reviewStatus: "rolled_back", reviewedAt: expect.any(String) });
  expect(f.attempt()).toBeNull();
  for (const action of [f.accept, f.rollback]) {
    expect(action()).toMatchObject({ exitCode: 0, data: { alreadyRolledBack: true, executed: false, decision: settled } });
    expect(f.decision()).toEqual(settled);
  }
});

it("keeps the receipt and accepted status together if clearing the receipt fails", () => {
  const f = fixture(false, 1);
  expect(f.accept()).toMatchObject({ exitCode: 0, data: { reviewStatus: "accepted" } });
  failAfterRevert(f, "DELETE ON settings");
  expect(retryWithoutRevert(f)).toMatchObject({ exitCode: 0, data: { reviewStatus: "rolled_back", executed: false } });
  expect(f.attempt()).toBeNull();
});

it("preserves an uncertain attempt until the owner verifies the rollback", () => {
  const f = fixture(false, 1);
  failAfterRevert(f, "UPDATE OF value ON settings");
  const pending = f.decision();
  f.commit("later", "independent");
  const result = retryWithoutRevert(f);
  expect(result).toMatchObject({ ok: true, exitCode: 3, data: {
    reviewStatus: "pending", executed: false, manualRequired: true, reasonCode: "rollback_unverified",
    nextCommand: `owlgate decide-review ${caseId} --rollback --confirm-manual`,
  } });
  if (result.ok) expect(result.plainText).not.toContain("Undo the attributed commits");
  expect(f.decision()).toEqual(pending);
  expect(f.git("ls-files")).toBe("keep\nlater\nother");
  expect(retryWithoutRevert(f, true)).toMatchObject({ exitCode: 0, data: { reviewStatus: "rolled_back", executed: false } });
  expect(f.decision()?.reviewStatus).toBe("rolled_back");
  expect(f.attempt()).toBeNull();
});

it.each(["new attribution", "diverged history"])("does not settle or replay a mismatched attempt after %s", change => {
  const f = fixture(false, 1);
  failAfterRevert(f);
  if (change === "new attribution") f.commit("new", "another change", true);
  else {
    f.git("branch", "-m", "previous");
    f.git("switch", "-c", "main", f.other);
    f.commit("later", "different history");
  }
  expect(retryWithoutRevert(f)).toMatchObject({ exitCode: 3, data: {
    manualRequired: true, executed: false, reasonCode: "rollback_unverified",
  } });
  expect(f.decision()).toMatchObject({ reviewStatus: "pending", reviewedAt: null });
});

describe.each([false, true])("unavailable rollback history (outstanding attempt=%s)", outstanding => {
  it.each(["NOTHING_TO_REVERT", "BASE_NOT_ANCESTOR"])("offers verification only for an outstanding attempt on %s", code => {
    const f = fixture(false, 1);
    if (outstanding) failAfterRevert(f);
    const attempt = f.attempt();
    f.git("branch", "-m", "previous");
    f.git("switch", "-c", "main", code === "NOTHING_TO_REVERT" ? f.baseSha : f.undone);
    const result = retryWithoutRevert(f);
    expect(f.attempt()).toBe(attempt);
    expect(f.decision()).toMatchObject({ reviewStatus: "pending", reviewedAt: null });
    if (!outstanding) {
      expect(result).toMatchObject({ ok: false, exitCode: 2, code });
      return;
    }
    expect(result).toMatchObject({ ok: true, exitCode: 3, data: {
      reasonCode: "rollback_unverified", manualRequired: true, executed: false,
      compensation: { summary: expect.stringContaining("original worktree") },
      nextCommand: `owlgate decide-review ${caseId} --rollback --confirm-manual`,
    } });
  });
});

it("does not recommend repeating the saved undo when the owner has switched branches", () => {
  const f = fixture(false, 1);
  failAfterRevert(f);
  f.git("switch", "-c", "other-branch");
  const result = retryWithoutRevert(f);
  expect(result).toMatchObject({ exitCode: 3, data: {
    reasonCode: "branch_mismatch", reviewStatus: "pending", compensation: { summary: expect.stringContaining("original worktree") },
  } });
  if (result.ok) expect(result.plainText).not.toContain("Undo the attributed commits");
  f.git("switch", "main");
  expect(retryWithoutRevert(f)).toMatchObject({ exitCode: 0, data: { reviewStatus: "rolled_back", executed: false } });
});

function expectRefusal(f: Fixture) {
  // Ordinary status would refresh the index after this timestamp-only change.
  utimesSync(join(f.cwd, "keep"), 946684800, 946684800);
  expect(f.git("--no-optional-locks", "status", "--porcelain")).toBe("");
  const before = f.snapshot(), trace = join(home, "git-trace.json");
  vi.stubEnv("GIT_TRACE2_EVENT", trace);
  const result = f.rollback();
  vi.stubEnv("GIT_TRACE2_EVENT", undefined);
  expect(result).toMatchObject({ ok: true, exitCode: 3, data: {
    reviewStatus: "pending", executed: false, manualRequired: true, reasonCode: "git_operation_in_progress",
    nextCommand: `owlgate decide-review ${caseId} --rollback`,
  } });
  if (result.ok) {
    expect(result.plainText).toContain("Finish the existing Git operation");
    expect(result.plainText).not.toMatch(/--confirm-manual|Undo the attributed commits/);
  }
  const commands = readFileSync(trace, "utf8");
  expect(commands).toContain('"status"');
  expect(commands).not.toContain('"revert"');
  expect(f.snapshot()).toEqual(before);
}

it("waits for a stopped Git operation even with a completed rollback to record", () => {
  const f = fixture(true, 1);
  failAfterRevert(f);
  const receipt = f.attempt();
  expect(() => f.git("revert", "--no-edit", f.other, f.undone)).toThrow();
  expectRefusal(f);
  expect(f.attempt()).toBe(receipt);
  f.git("revert", "--quit");
  expect(retryWithoutRevert(f)).toMatchObject({ exitCode: 0, data: { reviewStatus: "rolled_back", executed: false } });
});

describe.each([false, true])("decision rollback (linked=%s)", linked => {
  it.each([1, 2])("preserves a stopped revert before undoing %i attributed commit(s) on retry", count => {
    const f = fixture(linked, count);
    // The first revert succeeds. The second has nothing left to undo.
    expect(() => f.git("revert", "--no-edit", f.other, f.undone)).toThrow();
    expect(existsSync(f.path("sequencer/todo"))).toBe(true);
    expect(() => f.git("rev-parse", "--verify", "REVERT_HEAD")).toThrow();
    expect(existsSync(join(f.cwd, "other"))).toBe(false);
    expectRefusal(f);

    f.git("revert", "--quit");
    expect(f.rollback()).toMatchObject({ exitCode: 0, data: { reviewStatus: "rolled_back", executed: true, revertedCommits: f.named } });
    expect(f.git("ls-files")).toBe("keep");
    expect(f.decision()?.reviewStatus).toBe("rolled_back");
  });
});

it("allows a linked worktree to roll back while the primary worktree has a stopped sequence", () => {
  const f = fixture(true, 2);
  const primary = (...args: string[]) => f.git("-C", f.main, ...args);
  primary("merge", "--ff-only", "topic");
  expect(() => primary("revert", "--no-edit", f.other, f.undone)).toThrow();
  const seq = join(f.main, ".git", "sequencer"), before = f.files(seq), head = primary("rev-parse", "HEAD");
  expect(f.rollback()).toMatchObject({ exitCode: 0, data: { executed: true, revertedCommits: f.named } });
  expect(f.git("ls-files")).toBe("keep\nother");
  expect(primary("rev-parse", "HEAD")).toBe(head);
  expect(f.files(seq)).toEqual(before);
});

it("leaves a clean single cherry-pick alone even without a sequencer directory", () => {
  // Exercise refs without loose files where supported. Older Git keeps its default.
  vi.stubEnv("GIT_DEFAULT_REF_FORMAT", "reftable");
  const f = fixture(false, 1);
  expect(() => f.git("cherry-pick", "HEAD")).toThrow();
  expect(f.git("rev-parse", "--verify", "CHERRY_PICK_HEAD")).toBe(f.other);
  expect(existsSync(f.path("sequencer"))).toBe(false);
  expectRefusal(f);
  expect(f.git("rev-parse", "--verify", "CHERRY_PICK_HEAD")).toBe(f.other);
});

it("aborts its own sequence when a later attributed revert conflicts", () => {
  const f = fixture(false, 2);
  const head = f.commit("first", "later change"), before = f.snapshot();
  expect(f.rollback()).toMatchObject({ exitCode: 3, data: {
    reviewStatus: "pending", executed: false, manualRequired: true, reasonCode: "revert_conflict",
  } });
  expect(f.snapshot()).toMatchObject({ head, files: before.files, decision: before.decision, sequencer: null });
  expect(existsSync(f.path("REVERT_HEAD"))).toBe(false);
  expect(f.git("status", "--porcelain")).toBe("");
  expect(f.attempt()).toBeNull();
  f.commit("first", "one");
  expect(f.rollback()).toMatchObject({ exitCode: 0, data: { executed: true, revertedCommits: f.named } });
});
