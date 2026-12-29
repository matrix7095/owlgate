import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { SqliteV1Store } from "../../src/adapters/sqlite/store.js";
import { handleCheckPush } from "../../src/apps/cli/commands/check-push-cmd.js";
import { evaluateToolBeforeHook } from "../../src/apps/plugin/hook.js";
import { registerToolBeforeHook } from "../helpers/tool-hook.js";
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
    "if git push --force origin HEAD:main; then echo pushed; fi", "if ! git push --force origin HEAD:master; then exit 1; fi", "while ! git push --force origin main; do sleep 1; done",
    "out=$(git push --force origin main 2>&1)", 'echo "$(git push --force origin main)"', "echo `git push --force origin main`", "# don't worry\ngit push --force origin main",
    "timeout 60 git push --force origin main", "sudo -u bob git push --force origin main", "{ git push --force origin main; }", 'eval "git push --force origin main"',
    "bash <<'EOF'\ngit push --force origin main\nEOF", "ssh host 'cd app && git push --force origin main'", "find . -exec git push --force origin main \\;", "grep '<<EOF' a.sh\ngit push --force origin main", "case x in x) git push --force origin main;; esac",
  ])("finds the default branch in %s", (command) => { expect(branches(command)).toEqual(["default"]); });

  it.each(["git push --force", "git push -f origin", 'git push --force origin "HEAD"', "git push --force origin HEAD 2>&1", "git push origin +HEAD", "git push -f 2> /dev/null", "git push --force origin @", 'git push --force origin "$(git branch --show-current)"'])(
    "leaves %s to the checked-out branch", (command) => { expect(branches(command)).toEqual(["current"]); });

  it.each([
    "git push origin main", "git push", "git push --force origin feat/main-nav", "git push --force origin main:feat/x", "git push origin +feat/x main",
    "git push --force origin 'refs/heads/feat/*:refs/heads/feat/*'", 'echo "git push --force origin main"', "echo git push --force origin main",
    'git commit -m "git push --force origin main"', "git push --force-if-includes origin main", "git push --follow-tags origin main", "git push origin main 2>&1", "",
    "if git push --force origin feat/x; then echo pushed; fi", "cat > a.md <<'EOF'\ngit push --force origin main\nEOF", "git status # git push --force origin main",
    "git commit -m \"$(cat <<'EOF'\nfix: don't push\ngit push --force origin main\nEOF\n)\"",
  ])("allows %s", (command) => { expect(branches(command)).toEqual([]); });
});

it("stays fast on long commands", () => {
  const started = performance.now();
  for (const text of ["a <<X\n".repeat(2e4), "$(".repeat(5e4)]) findForcePushTargets(text);
  expect(performance.now() - started).toBeLessThan(5000);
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
    } as unknown as Parameters<typeof registerToolBeforeHook>[0]);
  });
  afterAll(() => { rmSync(root, { recursive: true, force: true }); });

  let calls = 0;
  const expectDenied = (dir: string, command: string, denied: boolean) => {
    const res = [
      () => evaluateToolBeforeHook({ tool: "Bash", command, input: { cwd: dir } }, { v1DbPath: dbPath }),
      () => handler({ tool: "Bash", workspaceId: `ws::${dir}`, input: { command } }),
      () => evaluateToolBeforeHook({ tool: "Bash", input: { command, cwd: dir } }, { v1DbPath: dbPath }),
      () => handler({ tool: "Bash", command, workspaceId: `ws::${dir}` }),
    ][calls++ % 4]!();
    if (denied) expect(res?.deny, `${dir}: ${command}`).toContain("L2");
    else expect(res, `${dir}: ${command}`).toBeUndefined();
  };
  it("uses the original checkout for the foreground command and the launch checkout for heredocs", () => {
    for (const [cwd, command] of [
      [primary, "cd ../feature && (git status) &&\necho done & git push --force origin HEAD"],
      [feature, "cd ../primary && bash <<'EOF' &\ngit push --force origin HEAD\nEOF\nwait"],
    ] as const) {
      expect(findForcePushTargets(command)[0]?.dirs).toEqual(cwd === feature ? ["../primary"] : []);
      expectDenied(cwd, command, true);
      expectDenied(cwd, command, true);
    }
  });

  const checkAll = () => {
    for (const push of ["push --force", "push --force origin HEAD", 'push --force origin "HEAD" 2>&1', "push origin +HEAD"]) {
      calls += 1;
      expectDenied(primary, `git ${push}`, true);
      expectDenied(feature, `git ${push}`, false);
      expectDenied(feature, `git -C ../primary ${push}`, true);
      expectDenied(feature, `git -C .. -C primary ${push}`, true);
      expectDenied(feature, `git --git-dir=../primary/.git ${push}`, true);
      expectDenied(primary, `cd ../feature && git status & git ${push}`, true);
      expectDenied(feature, `git --git-dir=.git -C ../primary ${push}`, true);
      expectDenied(primary, `git -C ../feature --git-dir=.git ${push}`, false);
      expectDenied(feature, `cd ../primary && git ${push}`, true);
      expectDenied(primary, `git -C ../feature ${push}`, false);
      expectDenied(primary, `git -C "${feature}" ${push}`, false);
    }
    expectDenied(feature, 'git.exe push "--force" origin main', true);
    for (const visit of ["(cd DIR && git status)", "bash -c 'cd DIR && git status'", "x=$(cd DIR && pwd)", "cd DIR && cd -", "cd DIR | cat"]) {
      expectDenied(primary, `${visit.replace("DIR", "../feature")} && git push --force origin HEAD`, true);
      expectDenied(feature, `${visit.replace("DIR", "../primary")} && git push --force origin HEAD`, false);
    }
    for (const [dir, other, denied] of [[primary, "../feature", true], [feature, "../primary", false]] as const) {
      const own = denied ? "../primary" : "../feature";
      expectDenied(dir, `cd ${other} && (cd ${own} && git status) && cd - && git push --force origin HEAD`, denied);
      expectDenied(dir, `bash <<'EOF'\ncd ${other} && git status\nEOF\ngit push --force origin HEAD`, denied);
      expectDenied(dir, `bash <<'EOF'\ncd ${other}\ngit push --force origin HEAD\nEOF`, !denied);
    }
    for (const reader of ["cat <<'EOF' | bash", "cat <<'EOF' | sh -s", "ssh host <<'EOF'", "bash -s <<'EOF'"]) {
      for (const branch of ["main", "master"]) expectDenied(feature, `${reader}\ngit push --force origin HEAD:${branch}\nEOF`, true);
      expectDenied(feature, `${reader}\ngit push --force origin HEAD:feat/x\nEOF`, false);
    }
    expectDenied(feature, "cat > run.sh <<'EOF'\ngit push --force origin HEAD:main\nEOF", false);
    for (const push of ["(cd ../primary && git push --force origin HEAD)", "bash -c 'cd ../primary && git push --force'"]) expectDenied(feature, push, true);
    expectDenied(primary, 'cd "$(git rev-parse --show-toplevel)" && git push --force', true);
    for (const branch of ["main", "master"]) expectDenied(feature, `if git push --force origin HEAD:${branch}; then echo pushed; fi`, true);
    expectDenied(primary, "if git push --force origin feat/x; then echo pushed; fi", false);
  };

  it("checks the branch of the checkout being pushed", () => { checkAll(); }, 60_000);

  it("gives the same answers after a review pass", () => {
    const store = new SqliteV1Store(dbPath), now = new Date().toISOString(), sha = git(primary, "rev-parse", "HEAD");
    for (const [caseId, branch, worktreePath] of [["rev-main", "main", primary], ["rev-feat", "feat/x", feature]] as const) {
      store.upsertCase({ caseId, role: "reviewer", kind: "review", repo: "", branch, worktreePath, status: "pass", round: 1, baseSha: sha, lastReviewedSha: sha, planPath: null, planHash: null, createdAt: now, updatedAt: now });
    }
    store.close();
    checkAll();
  }, 60_000);

  it("covers master and works without a workspace", () => {
    git(primary, "branch", "-m", "main", "master");
    try { for (let entryPoint = 0; entryPoint < 2; entryPoint++) expectDenied(feature, "git -C ../primary push --force", true); }
    finally { git(primary, "branch", "-m", "master", "main"); }
    const run = (command: string) => {
      const denies = [{ tool: "Bash", command }, { tool: "Bash", input: { command } }].flatMap((event) => [evaluateToolBeforeHook(event)?.deny, handler(event)?.deny]);
      expect(new Set(denies).size).toBe(1);
      return denies[0];
    };
    for (const reader of ["cat <<'EOF' | bash", "ssh host <<'EOF'"]) expect(run(`${reader}\ngit push --force origin HEAD:main\nEOF`)).toContain("L2");
    expect(run("cat > run.sh <<'EOF'\ngit push --force origin HEAD:main\nEOF")).toBeUndefined();
    for (const branch of ["main", "master"]) expect(run(`if git push --force origin HEAD:${branch}; then echo pushed; fi`)).toContain("L2");
    expect(run("if git push --force origin HEAD:feat/x; then echo pushed; fi")).toBeUndefined();
    expect(run('echo "git push --force origin main"')).toBeUndefined();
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
