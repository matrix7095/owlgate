import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { resolveOriginUrl, resolveRepoRoot, runGit } from "../../src/adapters/git/index.js";

describe("git adapter fast paths (resolveRepoRoot & resolveOriginUrl)", () => {
  it("resolves root, nested subdirs, linked worktrees, and origin URL without regressions", () => {
    const base = mkdtempSync(join(tmpdir(), "owlgate-git-fast-"));
    try {
      const repo = join(base, "repo");
      mkdirSync(repo, { recursive: true });
      runGit(repo, ["init", "-b", "main"]);
      runGit(repo, ["config", "user.email", "test@example.com"]);
      runGit(repo, ["config", "user.name", "Tester"]);
      runGit(repo, ["remote", "add", "origin", "https://github.com/example/fast-path.git"]);
      writeFileSync(join(repo, "README.md"), "# hi\n", "utf8");
      runGit(repo, ["add", "."]);
      runGit(repo, ["commit", "-m", "init"]);

      const nested = join(repo, "a", "b");
      mkdirSync(nested, { recursive: true });

      expect(resolveRepoRoot(repo)).toBe(resolve(repo));
      expect(resolveRepoRoot(nested)).toBe(resolve(repo));
      expect(resolveOriginUrl(repo)).toBe("https://github.com/example/fast-path.git");

      const wt = join(base, "wt");
      runGit(repo, ["worktree", "add", "-b", "feat/wt", wt]);
      expect(resolveRepoRoot(wt)).toBe(resolve(wt));
      expect(resolveOriginUrl(wt)).toBe("https://github.com/example/fast-path.git");

      const noOrigin = join(base, "no-origin");
      mkdirSync(noOrigin, { recursive: true });
      runGit(noOrigin, ["init", "-b", "main"]);
      expect(resolveOriginUrl(noOrigin)).toBeNull();
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });
});
