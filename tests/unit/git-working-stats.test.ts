import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { readWorktreeChange } from "../../src/adapters/git/changes-async.js";
import { readDirtyFileStats } from "../../src/adapters/git/dirty.js";
import { readWorktreeDiff as panelDiff } from "../../src/apps/plugin/hosts/local/snapshot.js";
import type { ChangedFileStat } from "../../src/kernel/policy.js";
import { readPreviewedChange } from "../../src/usecases/preview/change.js";
import { readWorktreeDiff as statusDiff } from "../../src/usecases/status/worktree-diff.js";
import { createGitRepoTemplate } from "../helpers/git-template.js";

async function expectWorking(dir: string, files: readonly ChangedFileStat[]) {
  const index = join(dir, ".git", "index");
  const bytes = readFileSync(index), mtime = statSync(index).mtimeMs;
  expect(readDirtyFileStats(dir)).toEqual(files);
  expect(readPreviewedChange(dir)).toEqual({
    source: { kind: "working" }, files, survivingPaths: files.map(({ path }) => path),
  });
  expect(await readWorktreeChange(dir)).toEqual({ target: "WORKING", baseRef: null, files });
  expect(readFileSync(index)).toEqual(bytes);
  expect(statSync(index).mtimeMs).toBe(mtime);
}

it("keeps staged edits visible when the working file matches HEAD", async () => {
  const { dir, cleanup } = createGitRepoTemplate({ files: { "tracked.txt": "original\n" } });
  try {
    const clean = { worktreePath: dir, scope: "clean", files: 0, added: 0, deleted: 0 };
    expect(statusDiff(dir)).toEqual(clean);
    expect(await panelDiff(dir)).toEqual(clean);

    writeFileSync(join(dir, "tracked.txt"), "staged edit\nsecond line\n");
    execFileSync("git", ["add", "tracked.txt"], { cwd: dir });
    execFileSync("git", ["restore", "--source=HEAD", "--worktree", "--", "tracked.txt"], { cwd: dir });
    const index = join(dir, ".git", "index"), staged = readFileSync(index);
    const working = { ...clean, scope: "working" };
    expect(statusDiff(dir)).toEqual(working);
    expect(await panelDiff(dir)).toEqual(working);
    expect(readFileSync(index)).toEqual(staged);
  } finally { cleanup(); }
});

it("counts current lines before the first commit regardless of staging", async () => {
  const { dir, cleanup } = createGitRepoTemplate();
  try {
    const draft = join(dir, "draft.txt");
    writeFileSync(draft, "one\n");
    execFileSync("git", ["add", "draft.txt"], { cwd: dir });
    appendFileSync(draft, "two\nthree\n");
    writeFileSync(join(dir, "other.txt"), "new\n");
    const files = [
      { path: "draft.txt", added: 3, deleted: 0 },
      { path: "other.txt", added: 1, deleted: 0 },
    ];
    await expectWorking(dir, files);
    execFileSync("git", ["add", "-A"], { cwd: dir });
    await expectWorking(dir, files);
  } finally { cleanup(); }
});

it("counts only the replacement and drops a staged file removed before the first commit", async () => {
  const { dir, cleanup } = createGitRepoTemplate();
  try {
    const draft = join(dir, "draft.txt");
    writeFileSync(draft, "one\ntwo\nthree\n");
    execFileSync("git", ["add", "draft.txt"], { cwd: dir });
    writeFileSync(draft, "replacement\nlast");
    await expectWorking(dir, [{ path: "draft.txt", added: 2, deleted: 0 }]);
    unlinkSync(draft);
    await expectWorking(dir, []);
    const empty = { worktreePath: dir, scope: "working", files: 0, added: 0, deleted: 0 };
    expect(statusDiff(dir)).toEqual(empty);
    expect(await panelDiff(dir)).toEqual(empty);
  } finally { cleanup(); }
});
