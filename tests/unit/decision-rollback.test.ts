import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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

  const decision = () => {
    const db = new SqliteV1Store(v1DbPath);
    try { return db.getDelegationDecision(caseId); } finally { db.close(); }
  };
  const rollback = () => executeDecideReview({ caseId, rollback: true, accept: false, v1DbPath });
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
  return { main, cwd, git, commit, named, other, undone, path, rollback, snapshot, decision, files };
}

function expectRefusal(f: ReturnType<typeof fixture>) {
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
});
