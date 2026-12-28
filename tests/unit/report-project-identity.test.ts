import { join } from "node:path";
import { expect, it } from "vitest";
import { parseRepoSlugFromUrl, resolveOriginUrl, runGit } from "../../src/adapters/git/index.js";
import { SqliteV1Store } from "../../src/adapters/sqlite/store.js";
import { runCli } from "../../src/apps/cli/index.js";
import { createGitRepoTemplate } from "../helpers/git-template.js";

const since = "2026-12-01T00:00:00Z";
const origin = "https://gitlab.com/group-a/team/app.git";
const scp = "git@gitlab.com:group-a/team/app.git";

function record(db: SqliteV1Store, worktreePath: string, caseId: string, status: "error" | "pass" | "block", repo = parseRepoSlugFromUrl(resolveOriginUrl(worktreePath), "app")) {
  const startedAt = status === "error" ? "2026-12-02T01:00:00Z" : "2026-12-02T02:00:00Z";
  const endedAt = startedAt.replace(":00:00", ":01:00");
  db.upsertCase({ caseId, worktreePath, repo, status, role: "reviewer", kind: "review", round: 1, branch: "feature",
    baseSha: "base", lastReviewedSha: "head", planPath: null, planHash: null, createdAt: startedAt, updatedAt: endedAt });
  db.upsertRound({ caseId, round: 1, headSha: "head", trigger: "manual", ruleIndex: 1, reason: "review", agent: "codex",
    model: "test", effort: null, family: null, orcaRunId: null, orcaTaskId: null, orcaDispatchId: null, terminalHandle: null,
    sessionId: null, cliVersion: null, promptHash: null, startedAt, endedAt,
    result: status === "error" ? null : JSON.stringify({ verdict: status.toUpperCase() }) });
}

it("keeps matching clones and separates namespaces and hosts even with identical short names", async () => {
  const root = createGitRepoTemplate(), cwd = root.dir, v1DbPath = join(cwd, "history.db");
  const db = new SqliteV1Store(v1DbPath);
  try {
    runGit(cwd, ["remote", "add", "origin", origin]);
    record(db, cwd, "rev-own", "pass");
    for (const [id, url] of [["clone", scp], ["other", origin.replace("group-a", "group-b")], ["host", origin.replace("gitlab.com", "example.org")]] as const) {
      const path = join(cwd, id);
      runGit(cwd, ["init", path]);
      runGit(path, ["remote", "add", "origin", url]);
      record(db, path, "rev-" + id, id === "clone" ? "pass" : "block");
    }
    record(db, join(cwd, "removed"), "rev-gone", "block", "team/app");
    record(db, cwd, "rev-old", "block", "group-b/team/app");
    const report = async (...flags: string[]) => (await runCli(["report", "--since", since, ...flags], { cwd, v1DbPath })).output;
    const own = await report("--project");
    expect(own.data).toMatchObject({ totalCases: 2, reviews: { passed: 2, blocked: 0 }, quality: { reviewedCases: 2 },
      activity: { dispatchedReviewerRounds: 2 }, attention: [] });
    expect(own.warnings?.[0]).toContain("Excluded 1 removed worktree");
    expect((await report("--repo-root", join(cwd, "other"))).data).toMatchObject({ totalCases: 1, reviews: { blocked: 1 } });
    expect((await report()).data).toMatchObject({ totalCases: 6 });
  } finally { db.close(); root.cleanup(); }
});

it("matches a later retry across remote spellings only in the scoped report", async () => {
  const root = createGitRepoTemplate(), cwd = root.dir, v1DbPath = join(cwd, "history.db");
  const db = new SqliteV1Store(v1DbPath);
  try {
    runGit(cwd, ["remote", "add", "origin", origin]);
    record(db, cwd, "rev-error", "error");
    runGit(cwd, ["remote", "set-url", "origin", scp]);
    record(db, cwd, "rev-pass", "pass");
    const report = async (...flags: string[]) => (await runCli(["report", "--since", since, ...flags], { cwd, v1DbPath })).output.data;
    for (const url of [scp, origin, "ssh://git@gitlab.com/group-a/team/app.git"]) {
      runGit(cwd, ["remote", "set-url", "origin", url]);
      expect(await report("--project")).toMatchObject({ totalCases: 2, attention: [],
        supersededErrors: [{ caseId: "rev-error", supersededByCaseId: "rev-pass" }] });
    }
    expect(await report()).toMatchObject({ attention: [{ caseId: "rev-error" }], supersededErrors: [] });
  } finally { db.close(); root.cleanup(); }
});
