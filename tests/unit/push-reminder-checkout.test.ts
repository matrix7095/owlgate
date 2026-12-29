import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { SqliteV1Store } from "../../src/adapters/sqlite/store.js";
import { evaluateToolBeforeHook } from "../../src/apps/plugin/hook.js";
import { matchGatedShellCommands } from "../../src/kernel/hook-match.js";
import { registerToolBeforeHook } from "../helpers/tool-hook.js";
import { seedJudgedRound } from "../helpers/judged-round.js";

let root: string, reviewed: string, unreviewed: string, dbPath: string, sha7: string;
const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@e.com", ...args], { cwd, encoding: "utf8" }).trim();
const remind = (cwd: string, command: string): string => {
  const bodies: string[] = [];
  expect(evaluateToolBeforeHook({ tool: "Bash", input: { command, cwd } }, { v1DbPath: dbPath, onNotify: (_title, body) => bodies.push(body) })).toBeUndefined();
  return bodies.join("\n");
};

beforeAll(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "owlgate-push-reminder-")));
  reviewed = join(root, "reviewed"); unreviewed = join(root, "unreviewed"); dbPath = join(root, "v1.sqlite");
  mkdirSync(reviewed);
  const commit = (dir: string, text: string) => { writeFileSync(join(dir, "app.ts"), text); git(dir, "add", "-A"); git(dir, "commit", "-qm", text); };
  git(reviewed, "init", "-q", "-b", "main");
  commit(reviewed, "base");
  const baseSha = git(reviewed, "rev-parse", "HEAD");
  git(reviewed, "checkout", "-q", "-b", "feat/reviewed");
  commit(reviewed, "reviewed");
  mkdirSync(join(reviewed, "src"));
  git(reviewed, "worktree", "add", "-q", "-b", "feat/unreviewed", unreviewed, "main");
  commit(unreviewed, "unreviewed");
  mkdirSync(join(unreviewed, "src"));
  sha7 = git(unreviewed, "rev-parse", "HEAD").slice(0, 7);
  const store = new SqliteV1Store(dbPath), now = new Date().toISOString();
  store.upsertCase({
    caseId: "rev-1", role: "reviewer", kind: "review", repo: "local/reviewed", branch: "feat/reviewed", worktreePath: reviewed, status: "pass", round: 1, baseSha,
    lastReviewedSha: git(reviewed, "rev-parse", "HEAD"), planPath: null, planHash: null, createdAt: now, updatedAt: now,
  });
  seedJudgedRound(store, reviewed, "rev-1");
  store.close();
});
afterAll(() => { rmSync(root, { recursive: true, force: true }); });

it("reminds about the checkout that the command pushes", () => {
  for (const push of ["git push", "gh pr create --fill"]) {
    expect(remind(reviewed, push)).toBe("");
    expect(remind(unreviewed, push)).toContain(sha7);
    expect(remind(reviewed, `cd ../unreviewed && ${push}`)).toContain(sha7);
    expect(remind(unreviewed, `cd ../reviewed && ${push}`)).toBe("");
    expect(remind(unreviewed, `(cd ../reviewed && git status) && ${push}`)).toContain(sha7);
  }
  for (const flag of ["-C ../unreviewed", '-C "../unreviewed"', "-C .. -C unreviewed"]) expect(remind(reviewed, `git ${flag} push origin HEAD`)).toContain(sha7);
  expect(remind(unreviewed, "git -C ../reviewed push origin HEAD")).toBe("");
});

it("checks each pushed checkout of a line once", () => {
  for (const command of ["git -C ../reviewed push && git push", "cd ../reviewed && git push && cd ../unreviewed && git push", "git push; git push --tags; gh pr create"]) {
    expect(remind(unreviewed, command).split(sha7), command).toHaveLength(2);
  }
  expect(remind(join(unreviewed, "src"), "git push && cd .. && git push").split(sha7)).toHaveLength(2);
  expect(remind(reviewed, "git push && git -C ../unreviewed push")).toContain(sha7);
});

it.skipIf(process.platform === "win32")("counts a checkout reached through a symlink once", () => {
  const link = join(root, "link");
  symlinkSync(unreviewed, link);
  expect(remind(unreviewed, "git push; git -C ../link push").split(sha7)).toHaveLength(2);
  expect(remind(link, `git push; cd "${unreviewed}" && git push`).split(sha7)).toHaveLength(2);
});

it("keeps to the caller's checkout when the command names no other one", () => {
  for (const command of ["cd src && git push", "cd \"$DIR\" && git push", "cd ../missing; git push", "git --git-dir=.git push", "cd .. ; git push"]) {
    expect(remind(reviewed, command), command).toBe("");
  }
  for (const command of ["cd \"$DIR\" && git push", "cd ../missing; git push", "cd .. ; git push"]) expect(remind(unreviewed, command), command).toContain(sha7);
});

it("keeps the foreground checkout after a background list", () => {
  const bodies: string[] = [];
  let handler: (event: unknown) => unknown;
  registerToolBeforeHook({
    trackDisposable: () => {}, localDbOpts: { v1DbPath: dbPath }, state: { workerDisposed: false, currentLocale: "en" }, storage: { logDiag: () => {} },
    wtIdx: { workspacePathById: new Map([["workspace", unreviewed]]) },
    orca: { host: { call: async (_method: string, { body }: { body: string }) => bodies.push(body) },
      hooks: { on: (_name: string, fn: typeof handler) => { handler = fn; } } },
  } as unknown as Parameters<typeof registerToolBeforeHook>[0]);
  const cases: [string, string][] = [["cd ../unreviewed && bash <<'EOF' &\ngit push\nEOF\ngit push", reviewed]];
  for (const cmd of ["git push", "gh pr create", "gh pr merge 12"]) {
    expect(remind(unreviewed, `cd ../reviewed && git push && ${cmd}`)).toBe("");
    cases.push([`cd ../reviewed && git push & ${cmd}; wait`, unreviewed],
      [`cd ../reviewed && (git push) &&\necho done & ${cmd}; wait`, unreviewed],
      [`cd ../reviewed && (git push) ||\necho done & ${cmd}; wait`, unreviewed]);
  }
  for (const [command, cwd] of cases) {
    const other = cwd === reviewed ? "../unreviewed" : "../reviewed";
    expect(matchGatedShellCommands(command).map(({ dirs }) => dirs)).toEqual([[other], []]);
    expect(remind(cwd, command).split(sha7)).toHaveLength(2);
    bodies.length = 0;
    handler!({ tool: "Bash", workspaceId: "workspace", input: { command, cwd } });
    expect(bodies.join("").split(sha7)).toHaveLength(2);
  }
  for (const cmd of ["cd src || git push & git push", "cd src && (git push) & git push", "cd src &&\n git push & git push"]) {
    expect(matchGatedShellCommands(cmd).map(({ dirs }) => dirs)).toEqual([["src"], []]);
  }
  expect(matchGatedShellCommands("cd a; cd b; cd c && echo x & cd -; git push")[0]?.dirs).toEqual(["a"]);
});

it("resolves the git directory relative to the final -C option", () => {
  for (const flags of ["--git-dir ../reviewed/.git", "--git-dir=../reviewed/.git", "-C ../reviewed --git-dir=.git", "--git-dir=.git -C ../reviewed"]) {
    expect(remind(unreviewed, `git ${flags} push`), flags).toBe("");
  }
  expect(remind(reviewed, "git --git-dir=../unreviewed/.git push")).toContain(sha7);
});
