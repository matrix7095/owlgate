import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { OWLGATE_REVIEW_CONTEXT, resolveRepoForgePort } from "../../src/adapters/forge/status-port.js";
import {
  localBranchExists,
  resolveCurrentBranch,
  resolveDefaultBranchAndTarget,
  resolveHeadSha,
  resolveOriginUrl,
  resolveRepoRoot,
  runGit,
} from "../../src/adapters/git/index.js";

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

  it("uses first fetch URL on multi-URL origin in primary and linked worktrees while keeping last-wins core options", async () => {
    const base = mkdtempSync(join(tmpdir(), "owlgate-git-multi-url-"));
    const prevToken = process.env["GITHUB_TOKEN"];
    try {
      const repo = join(base, "repo");
      mkdirSync(repo, { recursive: true });
      runGit(repo, ["init", "-b", "main"]);
      runGit(repo, ["config", "user.email", "test@example.com"]);
      runGit(repo, ["config", "user.name", "Tester"]);
      const primaryUrl = "https://github.com/primary-org/primary-repo.git";
      const mirrorUrl = "https://github.com/mirror-org/mirror-repo.git";
      runGit(repo, ["remote", "add", "origin", primaryUrl]);
      runGit(repo, ["config", "--add", "remote.origin.url", mirrorUrl]);
      runGit(repo, ["config", "--add", "core.bare", "true"]);
      runGit(repo, ["config", "--add", "core.bare", "false"]);
      writeFileSync(join(repo, "README.md"), "# multi-url\n", "utf8");
      runGit(repo, ["add", "."]);
      runGit(repo, ["commit", "-m", "init"]);

      const wt = join(base, "wt");
      runGit(repo, ["worktree", "add", "-b", "feat/multi-url", wt]);

      expect(resolveRepoRoot(repo)).toBe(resolve(repo));
      expect(resolveOriginUrl(repo)).toBe(primaryUrl);
      expect(resolveOriginUrl(repo)).toBe(runGit(repo, ["remote", "get-url", "origin"]));
      expect(resolveOriginUrl(wt)).toBe(primaryUrl);
      expect(resolveOriginUrl(wt)).toBe(runGit(wt, ["remote", "get-url", "origin"]));

      process.env["GITHUB_TOKEN"] = "stub-token";
      const requestedUrls: string[] = [];
      const stubFetch = async (url: string) => {
        requestedUrls.push(url);
        return { ok: true, status: 201, text: async () => "", json: async () => ({}) };
      };
      const sha = runGit(wt, ["rev-parse", "HEAD"]);
      const { forge, remoteUrl } = await resolveRepoForgePort(wt, stubFetch);
      expect(remoteUrl).toBe(primaryUrl);
      const res = await forge.setCommitStatus({
        sha,
        context: OWLGATE_REVIEW_CONTEXT,
        state: "success",
        description: "review passed",
      });
      expect(res.ok).toBe(true);
      expect(requestedUrls).toEqual([`https://api.github.com/repos/primary-org/primary-repo/statuses/${sha}`]);
    } finally {
      if (prevToken === undefined) delete process.env["GITHUB_TOKEN"];
      else process.env["GITHUB_TOKEN"] = prevToken;
      rmSync(base, { recursive: true, force: true });
    }
  });

  it("matches git rev-parse/show-ref for loose refs, detached HEAD, unborn branch, tag collision, packed-refs, linked worktrees, and GIT_DIR override", () => {
    const base = mkdtempSync(join(tmpdir(), "owlgate-git-head-fast-"));
    const prevGitDir = process.env["GIT_DIR"];
    try {
      // Unborn branch: resolveCurrentBranch must throw just like `git rev-parse --abbrev-ref HEAD`
      const unborn = join(base, "unborn");
      mkdirSync(unborn, { recursive: true });
      runGit(unborn, ["init", "-b", "main"]);
      expect(() => resolveCurrentBranch(unborn)).toThrow();
      expect(() => resolveHeadSha(unborn)).toThrow();
      expect(localBranchExists(unborn, "main")).toBe(false);

      // Normal repo with commits and nested subdir
      const repo = join(base, "repo");
      mkdirSync(repo, { recursive: true });
      runGit(repo, ["init", "-b", "main"]);
      runGit(repo, ["config", "user.email", "test@example.com"]);
      runGit(repo, ["config", "user.name", "Tester"]);
      writeFileSync(join(repo, "a.ts"), "export const a = 1;\n", "utf8");
      runGit(repo, ["add", "."]);
      runGit(repo, ["commit", "-m", "init"]);
      const mainSha = runGit(repo, ["rev-parse", "HEAD"]);
      const nested = join(repo, "nested", "sub");
      mkdirSync(nested, { recursive: true });

      expect(resolveHeadSha(repo)).toBe(mainSha);
      expect(resolveHeadSha(nested)).toBe(mainSha);
      expect(resolveCurrentBranch(repo)).toBe("main");
      expect(resolveCurrentBranch(nested)).toBe("main");
      expect(localBranchExists(repo, "main")).toBe(true);
      expect(localBranchExists(repo, "does-not-exist")).toBe(false);
      expect(resolveDefaultBranchAndTarget(repo)).toEqual({ defaultBranch: "main", targetRef: "main" });

      // Linked worktree
      const wt = join(base, "wt");
      runGit(repo, ["worktree", "add", "-b", "feat/linked", wt]);
      writeFileSync(join(wt, "a.ts"), "export const a = 2;\n", "utf8");
      runGit(wt, ["add", "."]);
      runGit(wt, ["commit", "-m", "wt commit"]);
      const wtSha = runGit(wt, ["rev-parse", "HEAD"]);
      expect(resolveHeadSha(wt)).toBe(wtSha);
      expect(resolveCurrentBranch(wt)).toBe("feat/linked");
      expect(localBranchExists(wt, "feat/linked")).toBe(true);
      expect(localBranchExists(repo, "feat/linked")).toBe(true);

      // Packed refs fallback
      runGit(repo, ["pack-refs", "--all"]);
      expect(resolveHeadSha(repo)).toBe(mainSha);
      expect(resolveCurrentBranch(repo)).toBe("main");
      expect(localBranchExists(repo, "main")).toBe(true);
      expect(localBranchExists(repo, "feat/linked")).toBe(true);
      expect(localBranchExists(repo, "missing-after-pack")).toBe(false);

      // Tag sharing name with branch -> git rev-parse --abbrev-ref HEAD prints "heads/<branch>"
      runGit(repo, ["checkout", "-b", "ambig"]);
      runGit(repo, ["tag", "ambig"]);
      expect(resolveCurrentBranch(repo)).toBe(runGit(repo, ["rev-parse", "--abbrev-ref", "HEAD"]));
      expect(resolveCurrentBranch(repo)).toBe("heads/ambig");

      // Detached HEAD
      runGit(repo, ["checkout", "--detach", mainSha]);
      expect(resolveHeadSha(repo)).toBe(mainSha);
      expect(resolveCurrentBranch(repo)).toBe("HEAD");

      // GIT_DIR override bypasses fast path
      process.env["GIT_DIR"] = join(repo, ".git");
      expect(resolveHeadSha(base)).toBe(mainSha);
      expect(resolveCurrentBranch(base)).toBe("HEAD");
    } finally {
      if (prevGitDir === undefined) delete process.env["GIT_DIR"];
      else process.env["GIT_DIR"] = prevGitDir;
      rmSync(base, { recursive: true, force: true });
    }
  });
});
