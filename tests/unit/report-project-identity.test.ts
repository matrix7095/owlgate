import { mkdtempSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { expect, it } from "vitest";
import { canonicalProjectPathKey } from "../../src/adapters/fs/project-path.js";
import { parseRepoSlugFromUrl, resolveOriginUrl, runGit } from "../../src/adapters/git/index.js";
import { SqliteV1Store } from "../../src/adapters/sqlite/store.js";
import { runCli } from "../../src/apps/cli/index.js";
import { encodeConfirmedPlan } from "../../src/kernel/round-outcome.js";
import { cloneGitRepoTemplate, createGitRepoTemplate } from "../helpers/git-template.js";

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

it.skipIf(process.platform === "win32")("keeps trailing spaces in project roots and groups linked checkouts", async () => {
  const template = createGitRepoTemplate({ files: { "file.txt": "initial" } });
  const base = realpathSync.native(mkdtempSync(join(tmpdir(), "owlgate-report-")));
  const v1DbPath = join(base, "history.db"), db = new SqliteV1Store(v1DbPath);
  try {
    const checkout = (name: string) => cloneGitRepoTemplate(template, join(base, name));
    const app = checkout("app"), spaced = checkout("app "), other = checkout("other");
    const linked = join(base, "linked"), alias = join(base, "alias");
    runGit(app, ["worktree", "add", "--detach", linked]);
    symlinkSync(spaced, alias, "dir");
    record(db, app, "rev-app", "pass", "local/app");
    record(db, spaced, "rev-spaced", "block", "local/app ");
    record(db, other, "rev-other", "block", "local/other");
    record(db, linked, "rev-linked", "pass", "local/app");
    const report = async (cwd: string, ...flags: string[]) =>
      (await runCli(["report", "--since", since, ...flags], { cwd, v1DbPath })).output.data;
    for (const [path, repoRoot, passed, blocked] of [
      [app, app, 2, 0], [spaced, spaced, 0, 1], [other, other, 0, 1], [linked, app, 2, 0],
    ] as const) {
      const expected = {
        scope: { repoRoot, repo: "local/" + basename(repoRoot) }, reviews: { passed, blocked },
        quality: { reviewedCases: passed + blocked }, activity: { dispatchedReviewerRounds: passed + blocked },
      };
      expect(await report(path, "--project")).toMatchObject(expected);
      expect(await report(base, "--repo-root", path)).toMatchObject(expected);
    }
    expect(await report(base, "--repo-root", alias)).toMatchObject({
      scope: { repoRoot: spaced }, reviews: { passed: 0, blocked: 1 },
    });
    expect(canonicalProjectPathKey("//" + alias + "/")).toBe(spaced);
    expect(await report(base)).toMatchObject({ totalCases: 4, reviews: { passed: 2, blocked: 2 } });
  } finally {
    db.close();
    template.cleanup();
    rmSync(base, { recursive: true, force: true });
  }
});

it.skipIf(process.platform === "win32")("keeps literal POSIX backslashes distinct from Windows separators", () => {
  const key = canonicalProjectPathKey;
  expect(key("/work/app\\name")).not.toBe(key("/work/app/name"));
  expect(key("\\\\?\\C:\\Work\\App\\")).toBe(key("c:/work/app"));
  expect(key("\\\\?\\UNC\\Server\\Share\\App\\")).toBe(key("//server/share/app"));
});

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

it.each(["/srv/git/team/app", "团队/app"])("keeps scp history for %s when the transport changes", async (path) => {
  const root = createGitRepoTemplate(), cwd = root.dir, v1DbPath = join(cwd, "history.db");
  const db = new SqliteV1Store(v1DbPath);
  try {
    const other = join(cwd, "other"), sshPath = path.replace(/^\//, "");
    runGit(cwd, ["remote", "add", "origin", `git@host:${path}.git`]);
    record(db, cwd, "rev-own", "pass");
    runGit(cwd, ["init", other]);
    runGit(other, ["remote", "add", "origin", `ssh://git@other/${sshPath}.git`]);
    record(db, other, "rev-other", "block");
    const report = async (...flags: string[]) => (await runCli(["report", "--since", since, ...flags], { cwd, v1DbPath })).output.data;
    for (const url of [`git@host:${path}.git`, `ssh://git@host/${sshPath}.git`]) {
      runGit(cwd, ["remote", "set-url", "origin", url]);
      for (const flags of [["--project"], ["--repo-root", cwd]]) {
        expect(await report(...flags)).toMatchObject({ totalCases: 1, reviews: { passed: 1 }, activity: { dispatchedReviewerRounds: 1 } });
      }
    }
    expect(await report()).toMatchObject({ totalCases: 2 });
  } finally { db.close(); root.cleanup(); }
});

it("counts a same-origin submodule in either direction but ignores an ordinary subdirectory", async () => {
  const root = createGitRepoTemplate({ files: { "src/app.ts": "" } }), cwd = root.dir, v1DbPath = join(cwd, "history.db");
  const parent = createGitRepoTemplate(), sub = join(parent.dir, "component");
  const db = new SqliteV1Store(v1DbPath);
  try {
    runGit(cwd, ["remote", "add", "origin", origin]);
    runGit(parent.dir, ["clone", "--local", cwd, "component"]);
    runGit(sub, ["remote", "set-url", "origin", origin]);
    runGit(parent.dir, ["config", "-f", ".gitmodules", "submodule.component.path", "component"]);
    runGit(parent.dir, ["config", "-f", ".gitmodules", "submodule.component.url", origin]);
    runGit(parent.dir, ["add", ".gitmodules", "component"]);
    runGit(parent.dir, ["submodule", "absorbgitdirs"]);
    record(db, cwd, "rev-own", "pass");
    record(db, sub, "rev-sub", "pass");
    record(db, join(cwd, "src"), "rev-dir", "block", "team/app");
    for (const path of [cwd, sub]) {
      const result = await runCli(["report", "--since", since, "--repo-root", path], { cwd, v1DbPath });
      expect(result.output.data).toMatchObject({ totalCases: 2, reviews: { passed: 2, blocked: 0 } });
    }
  } finally { db.close(); parent.cleanup(); root.cleanup(); }
});

it("prefers a plan's recorded origin over a reused checkout path", async () => {
  const root = createGitRepoTemplate(), cwd = root.dir, v1DbPath = join(cwd, "history.db");
  const db = new SqliteV1Store(v1DbPath);
  try {
    runGit(cwd, ["remote", "add", "origin", origin]);
    for (const [id, path] of [["a", join(cwd, "removed")], ["b", cwd]] as const) {
      const caseId = "plan-" + id, repo = "team/app", startedAt = "2026-12-02T01:00:00Z";
      db.upsertCase({ caseId, repo, worktreePath: path, status: "approve", role: "oracle", kind: "plan", round: 2,
        branch: "topic", baseSha: null, lastReviewedSha: null, planPath: null, planHash: null, createdAt: startedAt, updatedAt: startedAt });
      const pending = { caseId, round: 1, headSha: "head", trigger: "manual", ruleIndex: 1, reason: "plan", agent: "codex",
        model: "test", effort: null, family: null, orcaRunId: null, orcaTaskId: null, orcaDispatchId: null, terminalHandle: null,
        sessionId: null, cliVersion: null, promptHash: null, startedAt, endedAt: startedAt,
        result: JSON.stringify({ result: "APPROVE", effective_result: "CONFIRM", project_source: { origin: `gitlab.com/group-${id}/team/app`, common_dir: path } }) } as const;
      db.upsertRound(pending);
      db.upsertRound({ ...pending, round: 2, result: encodeConfirmedPlan(pending.result, { planHash: "hash", from: `${caseId}/r1` }) });
    }
    const report = await runCli(["report", "--project", "--since", since], { cwd, v1DbPath });
    expect(report.output.data).toMatchObject({ totalCases: 1, oracleItems: [{ caseId: "plan-a" }], activity: { models: [{ rounds: 1 }] } });
    expect(report.output.data?.["planConfirmations"]).toMatchObject([{ caseId: "plan-a" }]);
    expect((await runCli(["report", "--since", since], { cwd, v1DbPath })).output.data?.["planConfirmations"]).toHaveLength(2);
  } finally { db.close(); root.cleanup(); }
});
