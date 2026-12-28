import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { SqliteV1Store } from "../../src/adapters/sqlite/store.js";
import { evaluateToolBeforeHook } from "../../src/apps/plugin/hook.js";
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
