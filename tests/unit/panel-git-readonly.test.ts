import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readWorktreeDiff as collectWorktreeDiffSummaryAsync } from "../../src/apps/plugin/hosts/local/snapshot.js";
import { parseStatusUntrackedZ } from "../../src/adapters/git/changes-async.js";

const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

describe("parseStatusUntrackedZ", () => {
  it("returns only untracked paths and skips rename source fields", () => {
    const raw = ["?? new file.txt", "R  renamed.txt", "?? looks-untracked-but-is-rename-source", " M changed.ts", "?? dir/nested.md", ""].join("\0");
    expect(parseStatusUntrackedZ(raw)).toEqual(["new file.txt", "dir/nested.md"]);
    expect(parseStatusUntrackedZ("")).toEqual([]);
  });
});

describe("panel worktree diff summary", () => {
  let repo: string;
  beforeEach(() => {
    repo = mkdtempSync(join(tmpdir(), "owlgate-panel-git-"));
    git(repo, "init", "-q", "-b", "main");
    git(repo, "config", "user.email", "t@example.invalid");
    git(repo, "config", "user.name", "t");
    writeFileSync(join(repo, "a.txt"), "one\ntwo\n");
    git(repo, "add", "a.txt");
    git(repo, "commit", "-q", "-m", "init");
  });
  afterEach(() => rmSync(repo, { recursive: true, force: true }));

  it("does not rewrite .git/index while polling a worktree with stale stat info", async () => {
    // Touch a tracked file without changing it: a plain `git status` would refresh and rewrite the index.
    const future = new Date(Date.now() + 60_000);
    utimesSync(join(repo, "a.txt"), future, future);
    const indexPath = join(repo, ".git", "index");
    const before = { bytes: readFileSync(indexPath), mtimeMs: statSync(indexPath).mtimeMs };
    await collectWorktreeDiffSummaryAsync(repo);
    expect(statSync(indexPath).mtimeMs).toBe(before.mtimeMs);
    expect(readFileSync(indexPath).equals(before.bytes)).toBe(true);
  });

  it("counts tracked edits and every untracked file from one status scan", async () => {
    writeFileSync(join(repo, "a.txt"), "one\ntwo\nthree\n");
    mkdirSync(join(repo, "dir"));
    writeFileSync(join(repo, "dir", "b.txt"), "x\ny\n");
    writeFileSync(join(repo, "c d.txt"), "z\n");
    writeFileSync(join(repo, ".gitignore"), "ignored.log\n");
    writeFileSync(join(repo, "ignored.log"), "nope\n");
    const summary = await collectWorktreeDiffSummaryAsync(repo);
    expect(summary).toMatchObject({ scope: "working", files: 4, added: 1 + 2 + 1 + 1, deleted: 0 });
  });

  it("reports a clean worktree as clean", async () => {
    git(repo, "update-ref", "refs/remotes/origin/main", "HEAD");
    git(repo, "symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main");
    expect(await collectWorktreeDiffSummaryAsync(repo)).toMatchObject({ scope: "clean", files: 0 });
  });
});
