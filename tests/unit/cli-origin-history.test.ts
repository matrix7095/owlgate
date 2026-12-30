import { mkdtempSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { runGit } from "../../src/adapters/git/index.js";
import { SqliteV1Store } from "../../src/adapters/sqlite/store.js";
import { runCli } from "../../src/apps/cli/index.js";
import { findRecorded } from "../../src/usecases/preview/recorded.js";
import { evaluateLocalReviewGate } from "../../src/usecases/push/gate.js";
import { repoSlugOf } from "../../src/usecases/repo.js";
import { cloneGitRepoTemplate, commitTracked, createGitRepoTemplate } from "../helpers/git-template.js";
import { seedJudgedRound } from "../helpers/judged-round.js";

const origin = "https://example.invalid/team/service.git";
let dir: string, app: string, other: string, v1DbPath: string, store: SqliteV1Store, head: string;

beforeEach(() => {
  dir = realpathSync.native(mkdtempSync(join(tmpdir(), "owlgate-history-")));
  const template = createGitRepoTemplate({ files: { "app.ts": "export const version = 1;" } });
  try {
    runGit(template.dir, ["switch", "-c", "topic"]);
    writeFileSync(join(template.dir, "app.ts"), "export const version = 2;");
    head = commitTracked(template.dir, "update");
    app = cloneGitRepoTemplate(template, join(dir, "app"));
    other = cloneGitRepoTemplate(template, join(dir, "other", "app"));
  } finally { template.cleanup(); }
  v1DbPath = join(dir, "ledger.sqlite");
  store = new SqliteV1Store(v1DbPath);
});

afterEach(() => {
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

function review(path: string, caseId: string, status: "block" | "pass", sha = head) {
  const at = new Date(Date.now() - (status === "block" ? 5000 : 1000)).toISOString();
  store.upsertCase({ caseId, role: "reviewer", kind: "review", status, repo: repoSlugOf(path), worktreePath: path,
    branch: "topic", round: 1, baseSha: runGit(path, ["rev-parse", "HEAD~"]), lastReviewedSha: sha,
    planPath: null, planHash: null, createdAt: at, updatedAt: at });
  seedJudgedRound(store, path, caseId, { verdict: status === "block" ? "BLOCK" : "PASS" });
}

function withoutSource(caseId: string) {
  const round = store.getRound(caseId, 1)!;
  store.upsertRound({ ...round, result: JSON.stringify({ verdict: store.getCase(caseId)!.status.toUpperCase() }) });
}

const cli = (...args: string[]) => runCli([...args, "--json"], { cwd: app, v1DbPath });
const track = () => {
  runGit(app, ["update-ref", "refs/remotes/origin/main", "HEAD~"]);
  runGit(app, ["symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main"]);
};

it("keeps the same local BLOCK visible before and after the first origin, with or without tracking refs", async () => {
  review(app, "rev-own", "block");
  review(other, "rev-foreign", "pass");
  withoutSource("rev-own");
  withoutSource("rev-foreign");
  const before = store.db.prepare("PRAGMA data_version").get();
  for (const stage of ["local", "origin", "tracking"]) {
    if (stage === "origin") runGit(app, ["remote", "add", "origin", origin]);
    if (stage === "tracking") track();
    const repo = stage === "local" ? "local/app" : "team/service";
    expect(runGit(app, ["rev-parse", "HEAD"])).toBe(head);
    for (const view of ["--short", "--attention"]) {
      expect((await cli("status", view, "--limit", "1")).output.data, stage).toMatchObject({
        repo, casesRead: 1, hasMore: false, worktrees: [{ caseId: "rev-own", current: true, state: "blocked", headSha: head }],
      });
    }
    expect((await cli("status")).output.data, stage).toMatchObject({
      repo, reviewers: [{ caseId: "rev-own", repo: "local/app" }], pipelines: [{ state: "blocked", steps: [{ caseId: "rev-own" }] }],
    });
    for (const target of ["HEAD", head, head.slice(0, 8), "rev-own"]) {
      expect((await cli("why", target)).output.data, stage).toMatchObject({
        source: "store", caseId: "rev-own", repo: "local/app", headSha: head, status: "block",
      });
    }
    expect((await cli("report", "--project")).output.data).toMatchObject({ totalCases: 1, reviews: { blocked: 1 } });
    expect((await cli("status", "--all", "--short")).output.data).toMatchObject({ totalWorktrees: 2, attentionCount: 1 });
    expect((await cli("why", "HEAD", "--repo-root", other)).output.data).toMatchObject({ caseId: "rev-foreign", status: "pass" });
  }
  expect(store.db.prepare("PRAGMA data_version").get()).toEqual(before);
});

it("checks live linked checkout identity even when Git still lists a replaced path", async () => {
  const linked = join(dir, "linked"), stale = join(dir, "stale", "app");
  runGit(app, ["worktree", "add", "--detach", linked]);
  runGit(app, ["worktree", "add", "--detach", stale]);
  review(linked, "rev-linked", "block");
  renameSync(stale, join(dir, "former"));
  renameSync(other, stale);
  review(stale, "rev-replaced", "pass");
  withoutSource("rev-replaced");
  runGit(app, ["remote", "add", "origin", origin]);
  expect((await cli("status", "--short", "--limit", "all")).output.data).toMatchObject({
    casesRead: 1, worktrees: [{ caseId: "rev-linked", state: "blocked" }],
  });
  expect((await cli("why", "HEAD")).output.data).toMatchObject({ caseId: "rev-linked", status: "block" });
});

it.each(["bare", "separate"])("keeps sibling history with a %s Git directory and no conventional primary", async (layout) => {
  const common = join(dir, "app.git"), first = join(dir, "first"), second = join(dir, "second");
  if (layout === "bare") {
    runGit(dir, ["clone", "--local", "--bare", "--origin", "upstream", app, common]);
    runGit(common, ["worktree", "add", "--detach", first, head]);
  } else runGit(dir, ["clone", "--local", "--origin", "upstream", "--separate-git-dir", common, app, first]);
  runGit(first, ["worktree", "add", "--detach", second, head]);
  review(first, "rev-sibling", "block");
  review(other, "rev-foreign", "pass");
  withoutSource("rev-foreign");
  const inspect = (...args: string[]) => cli(...args, "--repo-root", second);
  for (const remote of [false, true]) {
    if (remote) runGit(second, ["remote", "add", "origin", origin]);
    for (const view of ["--short", "--attention"]) {
      expect((await inspect("status", view)).output.data).toMatchObject({
        casesRead: 1, worktrees: [{ caseId: "rev-sibling", state: "blocked" }],
      });
    }
    for (const flags of [[], ["--compact"]]) {
      expect((await inspect("status", ...flags)).output.data).toMatchObject({
        pipelines: [{ state: "blocked", steps: [{ caseId: "rev-sibling" }] }],
      });
    }
    for (const target of ["HEAD", head, head.slice(0, 8)]) {
      expect((await inspect("why", target)).output.data).toMatchObject({
        source: "store", caseId: "rev-sibling", repo: "local/app", status: "block", headSha: head,
      });
    }
  }
});

it("scopes both sides of SHA ranking and pagination without joining different origins", async () => {
  review(app, "rev-local", "block");
  runGit(app, ["remote", "add", "origin", "https://old.invalid/team/service.git"]);
  review(app, "rev-old", "pass");
  runGit(app, ["remote", "set-url", "origin", origin]);
  runGit(other, ["remote", "add", "origin", "https://other.invalid/team/service.git"]);
  review(other, "rev-host", "pass");
  withoutSource("rev-host");
  expect((await cli("status", "--short")).output.data).toMatchObject({ casesRead: 1, worktrees: [{ caseId: "rev-local" }] });
  expect((await cli("why", "HEAD")).output.data).toMatchObject({ caseId: "rev-local" });
  const prefix = head.slice(0, 8);
  review(app, "rev-new", "pass", prefix + (head[8] === "a" ? "b" : "a").repeat(32));
  expect((await cli("why", prefix)).output.error?.code).toBe("AMBIGUOUS_SHA");
  expect((await cli("status", "--short", "--limit", "1")).output.data).toMatchObject({
    casesRead: 1, hasMore: true, worktrees: [{ caseId: "rev-new" }],
  });
  expect((await cli("why", "rev-old")).output.data).toMatchObject({ caseId: "rev-old" });
});

it("requires local attribution even on a miss and preserves genuine remote history", async () => {
  review(other, "rev-stranger", "pass");
  withoutSource("rev-stranger");
  runGit(app, ["remote", "add", "origin", "https://example.invalid/elsewhere/service.git"]);
  review(app, "rev-previous", "pass");
  withoutSource("rev-previous");
  runGit(app, ["remote", "set-url", "origin", origin]);
  track();
  expect(findRecorded("HEAD", undefined, { cwd: app, v1DbPath })).toMatchObject({ kind: "none" });
  expect((await cli("status", "--short")).output.data).toMatchObject({ casesRead: 0 });
  runGit(other, ["remote", "add", "origin", "git@example.invalid:team/service.git"]);
  review(other, "rev-clone", "block");
  withoutSource("rev-clone");
  for (const rename of [false, true]) {
    if (rename) runGit(other, ["remote", "rename", "origin", "upstream"]);
    expect((await cli("why", "HEAD")).output.data).toMatchObject({ caseId: "rev-clone", status: "block" });
    expect((await cli("status")).output.data).toMatchObject({ reviewers: [{ caseId: "rev-clone" }] });
  }
  runGit(other, ["remote", "add", "origin", "https://other.invalid/team/service.git"]);
  expect(findRecorded("HEAD", undefined, { cwd: app, v1DbPath })).toMatchObject({ kind: "none" });
  expect((await cli("status", "--short")).output.data).toMatchObject({ casesRead: 0 });
});

it("shows an earlier local PASS without giving the push gate a new eligible review", async () => {
  review(app, "rev-local", "pass");
  runGit(app, ["remote", "add", "origin", origin]);
  track();
  const gate = () => evaluateLocalReviewGate({ repoRoot: app, event: "push", v1DbPath, targetHeadSha: head });
  expect(gate()).toMatchObject({ decision: "deny", reason: "unreviewed_head" });
  expect((await cli("why", "HEAD")).output.data).toMatchObject({ source: "store", status: "pass", caseId: "rev-local" });
  expect(gate()).toMatchObject({ decision: "deny", reason: "unreviewed_head" });
});
