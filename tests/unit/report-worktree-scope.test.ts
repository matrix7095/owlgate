import { mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { runGit } from "../../src/adapters/git/index.js";
import { SqliteV1Store } from "../../src/adapters/sqlite/store.js";
import { runCli } from "../../src/apps/cli/index.js";
import type { StoredRoundResult } from "../../src/kernel/round-outcome.js";
import { describeRepo } from "../../src/usecases/repo.js";
import { cloneGitRepoTemplate, createGitRepoTemplate } from "../helpers/git-template.js";
import { seedJudgedRound } from "../helpers/judged-round.js";

const layouts = ["bare", "separate", "conventional"] as const;
const origin = "https://example.invalid/team/app.git";
let dir: string, v1DbPath: string, store: SqliteV1Store;

beforeEach(() => {
  dir = realpathSync.native(mkdtempSync(join(tmpdir(), "owlgate-report-")));
  v1DbPath = join(dir, "ledger.sqlite");
  store = new SqliteV1Store(v1DbPath);
});

afterEach(() => {
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

function checkouts(layout: typeof layouts[number]) {
  const template = createGitRepoTemplate({ files: { "app.ts": "export const version = 1;" } });
  const first = join(dir, "app"), second = join(dir, "second"), common = join(dir, "app.git");
  try {
    if (layout === "bare") {
      runGit(dir, ["clone", "--local", "--bare", "--origin", "upstream", template.dir, common]);
      runGit(common, ["worktree", "add", "-b", "first", first, "HEAD"]);
    } else if (layout === "separate") {
      runGit(dir, ["clone", "--local", "--origin", "upstream", "--separate-git-dir", common, template.dir, first]);
    } else cloneGitRepoTemplate(template, first);
    runGit(first, ["worktree", "add", "-b", "second", second]);
    const other = cloneGitRepoTemplate(template, join(dir, "foreign", "app"));
    return { first, second, other };
  } finally { template.cleanup(); }
}

function review(path: string, caseId: string, status: "pass" | "block", source: "absent" | "recorded" = "absent") {
  const { repo, branch, worktreePath } = describeRepo(path), at = new Date().toISOString();
  store.upsertCase({ caseId, repo, branch, worktreePath, role: "reviewer", kind: "review", status, round: 1,
    baseSha: null, lastReviewedSha: runGit(path, ["rev-parse", "HEAD"]), planPath: null, planHash: null, createdAt: at, updatedAt: at });
  const verdict = status === "block" ? "BLOCK" : "PASS";
  seedJudgedRound(store, path, caseId, { verdict });
  if (source === "absent") {
    // Ordinary review verdicts keep project_scope without project_source.
    const round = store.getRound(caseId, 1)!;
    const { project_source: _, ...result }: StoredRoundResult = JSON.parse(round.result!);
    store.upsertRound({ ...round, result: JSON.stringify(result) });
  }
}

async function report(cwd: string, ...flags: string[]) {
  const result = await runCli(["report", "--json", ...flags], { cwd, v1DbPath });
  expect(result.exitCode).toBe(0);
  return result.output;
}

it.each(layouts)("reports both sibling reviews with a %s Git directory before and after the first origin", async (layout) => {
  const { first, second, other } = checkouts(layout);
  review(first, "rev-first", "block");
  review(second, "rev-second", "pass");
  review(other, "rev-unrelated", "block");
  const version = store.db.prepare("PRAGMA data_version").get();
  for (const remote of [false, true]) {
    if (remote) runGit(first, ["remote", "add", "origin", "https://example.invalid/team/service.git"]);
    for (const cwd of [first, second]) {
      for (const output of [await report(cwd, "--project"), await report(dir, "--repo-root", cwd)]) {
        expect(output.data).toMatchObject({
          scope: { mode: "project", repo: remote ? "team/service" : "local/app", repoRoot: layout === "conventional" ? first : cwd },
          totalCases: 2, reviews: { total: 2, passed: 1, blocked: 1 }, quality: { reviewedCases: 2, firstPassCount: 1 },
          activity: { dispatchedReviewerRounds: 2 }, attention: [{ caseId: "rev-first", status: "block", next: "owlgate why rev-first" }],
        });
      }
      expect((await report(cwd)).data).toMatchObject({ totalCases: 3, reviews: { passed: 1, blocked: 2 } });
    }
  }
  expect(store.db.prepare("PRAGMA data_version").get()).toEqual(version);
});

it.each(layouts)("keeps only proven removed paths and rejects replacements and subdirectories in %s reports", async (layout) => {
  const { first, second, other } = checkouts(layout);
  const gone = join(dir, "gone"), stale = join(dir, "stale", "app"), nested = join(first, "app");
  for (const path of [gone, stale]) runGit(first, ["worktree", "add", "--detach", path]);
  review(gone, "rev-gone", "block", "recorded");
  review(other, "rev-missing", "block");
  renameSync(gone, join(dir, "moved"));
  renameSync(stale, join(dir, "former"));
  renameSync(other, stale);
  review(stale, "rev-replacement", "block");
  mkdirSync(nested);
  review(nested, "rev-dir", "block");
  review(second, "rev-legacy", "pass");
  const registered = layout === "conventional";
  for (const remote of [false, true]) {
    if (remote) runGit(first, ["remote", "add", "origin", origin]);
    const output = await report(first, "--project");
    expect(output.data).toMatchObject({
      reviews: { total: registered ? 2 : 1, passed: 1 }, attention: registered ? [{ caseId: "rev-gone" }] : [],
    });
    expect(output.warnings).toEqual([expect.stringContaining(`Excluded ${registered ? 1 : 2} removed worktree path(s)`)]);
  }
});

it("rejects conflicting recorded sources when the same path becomes a live sibling", async () => {
  const { first, other } = checkouts("bare");
  review(other, "rev-old-local", "block", "recorded");
  store.upsertCase({ ...store.getCase("rev-old-local")!, caseId: "plan-old-local", role: "oracle", kind: "plan",
    status: "approve", planPath: join(dir, "old.md"), planHash: "old" });
  seedJudgedRound(store, other, "plan-old-local", { result: "APPROVE" });
  runGit(other, ["remote", "add", "origin", "https://other.invalid/team/app.git"]);
  review(other, "rev-old-host", "block", "recorded");
  renameSync(other, join(dir, "old"));
  runGit(first, ["worktree", "add", "-b", "new", other]);
  review(other, "rev-new", "pass", "recorded");
  runGit(first, ["remote", "add", "origin", origin]);
  for (const cwd of [first, other]) {
    expect((await report(cwd, "--project")).data).toMatchObject({
      totalCases: 1, reviews: { passed: 1 }, activity: { dispatchedReviewerRounds: 1 }, quality: { reviewedCases: 1 }, attention: [],
    });
  }
  expect((await report(first)).data).toMatchObject({ totalCases: 4, oracles: { plans: 1 } });
});

it("keeps divergent live worktree origins apart even with a shared Git directory", async () => {
  const { first, second } = checkouts("separate");
  review(first, "rev-own", "pass");
  review(second, "rev-conflict", "block");
  runGit(first, ["config", "extensions.worktreeConfig", "true"]);
  runGit(first, ["config", "--worktree", "remote.origin.url", origin]);
  runGit(second, ["config", "--worktree", "remote.origin.url", "https://other.invalid/team/app.git"]);
  expect((await report(first, "--project")).data).toMatchObject({ totalCases: 1, reviews: { passed: 1 }, attention: [] });
  expect((await report(second, "--project")).data).toMatchObject({ totalCases: 1, attention: [{ caseId: "rev-conflict" }] });
});
