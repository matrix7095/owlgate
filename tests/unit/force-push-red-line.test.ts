import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { SqliteV1Store } from "../../src/adapters/sqlite/store.js";
import { handleCheckPush } from "../../src/apps/cli/commands/check-push-cmd.js";
import { evaluateToolBeforeHook } from "../../src/apps/plugin/hook.js";
import { registerToolBeforeHook } from "../../src/apps/plugin/worker/handlers-events.js";
import type { WorkerContext } from "../../src/apps/plugin/worker/types.js";
import { findForcePushTargets } from "../../src/kernel/hook-match.js";

const branches = (command: string) => findForcePushTargets(command).map((t) => t.branch);

describe("force-push arguments", () => {
  it.each([
    "git push --force origin main", "git.exe push --force origin main", "/usr/bin/git push -f origin master", 'git push "--force" origin main',
    "git push origin '+main'", "git push origin HEAD:refs/heads/main --force-with-lease=main:abc", "git push -uf origin x:heads/main",
    "git push --force origin main 2>&1 | tail -3", "git push --force origin main>log", "git push > log --force origin main", "git push --mirror", "git push --force --all origin",
    "git push --force origin 'refs/heads/*:refs/heads/*'", "git push --force origin :", "git push -o ci.skip --force origin main",
    "git push \\\n  --force origin main", "(cd /x && git push --force origin main)", "bash -lc 'git push --force origin main'",
    "GIT_TRACE=1 sudo git push --force origin main", "sleep 1 & git push --force origin main", "git push --force origin feat/x main",
  ])("finds the default branch in %s", (command) => { expect(branches(command)).toEqual(["default"]); });

  it.each(["git push --force", "git push -f origin", 'git push --force origin "HEAD"', "git push --force origin HEAD 2>&1", "git push origin +HEAD", "git push -f 2> /dev/null", "git push --force origin @"])(
    "leaves %s to the checked-out branch", (command) => { expect(branches(command)).toEqual(["current"]); });

  it.each([
    "git push origin main", "git push", "git push --force origin feat/main-nav", "git push --force origin main:feat/x", "git push origin +feat/x main",
    "git push --force origin 'refs/heads/feat/*:refs/heads/feat/*'", 'echo "git push --force origin main"', "echo git push --force origin main",
    'git commit -m "git push --force origin main"', "git push --force-if-includes origin main", "git push --follow-tags origin main", "git push origin main 2>&1", "",
  ])("allows %s", (command) => { expect(branches(command)).toEqual([]); });
});

describe("force-push red line across checkouts", () => {
  let root: string, primary: string, feature: string, dbPath: string, handler: (event: unknown) => { deny?: string } | undefined;
  const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

  beforeAll(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), "owlgate-red-line-")));
    primary = join(root, "primary"); feature = join(root, "feature"); dbPath = join(root, "v1.sqlite");
    mkdirSync(primary);
    git(primary, "init", "-q", "-b", "main");
    git(primary, "-c", "user.name=T", "-c", "user.email=t@e.com", "commit", "-q", "--allow-empty", "-m", "init");
    git(primary, "worktree", "add", "-q", "-b", "feat/x", feature);
    registerToolBeforeHook({
      trackDisposable: () => {}, localDbOpts: { v1DbPath: dbPath }, state: { workerDisposed: false, currentLocale: "en" }, storage: { logDiag: () => {} },
      wtIdx: { workspacePathById: new Map([[`ws::${primary}`, primary], [`ws::${feature}`, feature]]) },
      orca: { host: { call: async () => ({}) }, hooks: { on: (_name: string, fn: typeof handler) => { handler = fn; } } },
    } as unknown as WorkerContext);
  });
  afterAll(() => { rmSync(root, { recursive: true, force: true }); });

  const expectBoth = (dir: string, command: string, denied: boolean) => {
    const results = [
      evaluateToolBeforeHook({ tool: "Bash", command, input: { cwd: dir } }, { v1DbPath: dbPath }),
      evaluateToolBeforeHook({ tool: "Bash", input: { command, cwd: dir } }, { v1DbPath: dbPath }),
      handler({ tool: "Bash", command, workspaceId: `ws::${dir}` }),
      handler({ tool: "Bash", workspaceId: `ws::${dir}`, input: { command } }),
    ];
    for (const res of results) {
      if (denied) expect(res?.deny, `${dir}: ${command}`).toContain("L2");
      else expect(res, `${dir}: ${command}`).toBeUndefined();
    }
  };
  const checkAll = () => {
    for (const push of ["push --force", "push --force origin HEAD", 'push --force origin "HEAD" 2>&1', "push origin +HEAD"]) {
      expectBoth(primary, `git ${push}`, true);
      expectBoth(feature, `git ${push}`, false);
      expectBoth(feature, `git -C ../primary ${push}`, true);
      expectBoth(feature, `git -C .. -C primary ${push}`, true);
      expectBoth(feature, `git --git-dir=../primary/.git ${push}`, true);
      expectBoth(feature, `cd ../primary && git ${push}`, true);
      expectBoth(primary, `git -C ../feature ${push}`, false);
      expectBoth(primary, `git -C "${feature}" ${push}`, false);
    }
    expectBoth(feature, 'git.exe push "--force" origin main', true);
  };

  it("checks the branch of the checkout being pushed, with and without a review pass", () => {
    checkAll();
    const store = new SqliteV1Store(dbPath), now = new Date().toISOString(), sha = git(primary, "rev-parse", "HEAD");
    for (const [caseId, branch, worktreePath] of [["rev-main", "main", primary], ["rev-feat", "feat/x", feature]] as const) {
      store.upsertCase({ caseId, role: "reviewer", kind: "review", repo: "", branch, worktreePath, status: "pass", round: 1, baseSha: sha, lastReviewedSha: sha, planPath: null, planHash: null, createdAt: now, updatedAt: now });
    }
    store.close();
    checkAll();
  }, 60_000);

  it("covers master and works without a workspace", () => {
    git(primary, "branch", "-m", "main", "master");
    try { expectBoth(feature, "git -C ../primary push --force", true); }
    finally { git(primary, "branch", "-m", "master", "main"); }
    const run = (command: string) => evaluateToolBeforeHook({ tool: "Bash", input: { command } })?.deny;
    expect(run("git.exe push --force origin main")).toContain("L2");
    expect(run(`git -C "${primary}" push --force origin HEAD`)).toContain("L2");
    expect(run(`git -C "${feature}" push --force origin HEAD`)).toBeUndefined();
    expect(run("git push --force")).toBeUndefined();
  });

  it("reports an invalid repository policy as a structured reminder", () => {
    mkdirSync(join(primary, ".owlgate"));
    writeFileSync(join(primary, ".owlgate", "policy.yaml"), "version: 999\n");
    git(primary, "add", ".owlgate");
    git(primary, "-c", "user.name=T", "-c", "user.email=t@e.com", "commit", "-q", "-m", "unreviewed");
    const sha = git(primary, "rev-parse", "HEAD"), env = { ...process.env, OWLGATE_GLOBAL_POLICY_PATH: join(root, "none.yaml") };
    for (const stdinText of [undefined, `refs/heads/main ${sha} refs/heads/main ${"0".repeat(40)}\n`]) {
      const res = handleCheckPush({ positionals: ["check-push"], flags: new Map(), json: false }, { cwd: primary, v1DbPath: dbPath, env, ...(stdinText ? { stdinText } : {}) });
      expect(res.exitCode).toBe(0);
      expect(res.output.data?.["reminders"]).toMatchObject([{ code: "POLICY_CONFIG_ERROR", headSha: sha, nextCommand: "owlgate policy test" }]);
      expect(res.output.warnings).toHaveLength(1);
    }
  });
});
