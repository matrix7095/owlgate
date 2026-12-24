import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { collectRangeChangedFiles } from "../../src/adapters/git/diff.js";
import { resolveReviewBaseDetails } from "../../src/usecases/evidence/base.js";

let root = "", dir = "";
const git = (...args: string[]): string => execFileSync("git", args, { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
const commit = (name: string): string => {
  writeFileSync(join(dir, `${name}.ts`), `export const ${name} = 1;\n`);
  git("add", "."); git("commit", "-qm", name);
  return git("rev-parse", "HEAD");
};
const reviewedFiles = (head: string): readonly string[] =>
  collectRangeChangedFiles(dir, resolveReviewBaseDetails(dir, head).baseSha!, head).map((f) => f.path);

describe("review range on the default branch", () => {
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "owlgate-range-"));
    dir = join(root, "work");
    execFileSync("git", ["init", "-q", "--bare", "-b", "main", join(root, "origin.git")]);
    execFileSync("git", ["init", "-q", "-b", "main", dir]);
    git("config", "user.email", "test@example.com"); git("config", "user.name", "Test");
    commit("first"); commit("second");
  });
  afterEach(() => { rmSync(root, { recursive: true, force: true }); });

  const push = (branch: string): void => {
    if (!git("remote")) git("remote", "add", "origin", join(root, "origin.git"));
    git("push", "-q", "origin", branch); git("fetch", "-q");
  };

  it("covers every commit that is not on the remote yet", () => {
    push("main");
    const pushed = git("rev-parse", "HEAD");
    commit("one"); commit("two");
    const head = commit("three");
    expect(resolveReviewBaseDetails(dir, head)).toEqual({ baseSha: pushed, usedRollingParentFallback: false });
    expect(reviewedFiles(head)).toEqual(["one.ts", "three.ts", "two.ts"]);
  });

  it("falls back to the last commit when everything is pushed or there is no remote", () => {
    const head = git("rev-parse", "HEAD"), last = { baseSha: git("rev-parse", "HEAD~1"), usedRollingParentFallback: true };
    expect(resolveReviewBaseDetails(dir, head)).toEqual(last);
    push("main");
    expect(resolveReviewBaseDetails(dir, head)).toEqual(last);
  });

  it("still compares a feature branch with the default branch", () => {
    push("main");
    const main = git("rev-parse", "HEAD");
    git("checkout", "-qb", "feat/x");
    commit("one"); push("feat/x");
    const head = commit("two");
    expect(resolveReviewBaseDetails(dir, head)).toEqual({ baseSha: main, usedRollingParentFallback: false });
  });
});
