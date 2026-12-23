import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { normalizePathFormat, normalizeWorktreePath } from "../../src/adapters/fs/path.js";
import { runGit } from "../../src/adapters/git/index.js";
import { SqliteV1Store } from "../../src/adapters/sqlite/store.js";
import { evaluateLocalReviewGate } from "../../src/apps/shared/review-gate.js";
import { seedJudgedRound } from "../helpers/judged-round.js";

describe("cross-OS worktree path normalization", () => {
  it("normalizes backslash vs forward-slash, drive letter case, extended-length prefixes, and trailing slashes", () => {
    const expected = "C:/Users/runneradmin/AppData/Local/Temp/owlgate-demo";
    expect(normalizePathFormat("C:\\Users\\runneradmin\\AppData\\Local\\Temp\\owlgate-demo\\")).toBe(expected);
    expect(normalizePathFormat("c:/Users/runneradmin/AppData/Local/Temp/owlgate-demo")).toBe(expected);
    expect(normalizePathFormat("c:\\Users\\runneradmin//AppData\\\\Local/Temp/owlgate-demo///")).toBe(expected);
    expect(normalizePathFormat("\\\\?\\c:\\Users\\runneradmin\\AppData\\Local\\Temp\\owlgate-demo\\")).toBe(expected);
    expect(normalizePathFormat("\\\\?\\UNC\\server\\share\\repo\\")).toBe("//server/share/repo");
    expect(normalizePathFormat("//server/share//repo/")).toBe("//server/share/repo");
    expect(normalizePathFormat("/tmp/owlgate-demo/")).toBe("/tmp/owlgate-demo");
    expect(normalizePathFormat("/")).toBe("/");
    expect(normalizePathFormat("c:\\")).toBe("C:/");
  });

  it("matches cases written with Windows backslash/uppercase drive when queried with forward-slash/lowercase drive", () => {
    const store = new SqliteV1Store(":memory:");
    try {
      store.upsertCase({
        caseId: "rev-win-1",
        role: "reviewer",
        kind: "review",
        repo: "local/owlgate-demo",
        branch: "feat/win-path",
        worktreePath: "C:\\Users\\Dev\\Projects\\owlgate-demo\\",
        status: "pass",
        round: 1,
        baseSha: "aaa",
        lastReviewedSha: "bbb",
        planPath: null,
        planHash: null,
        createdAt: "2026-12-07T08:00:00Z",
        updatedAt: "2026-12-07T08:05:00Z",
      });

      const byLowerForward = store.findLatestCase({
        role: "reviewer",
        kind: "review",
        worktreePath: "c:/Users/Dev/Projects/owlgate-demo",
      });
      expect(byLowerForward?.caseId).toBe("rev-win-1");
      expect(byLowerForward?.worktreePath).toBe("C:/Users/Dev/Projects/owlgate-demo");

      const byUpperBackslash = store.findLatestCase({
        role: "reviewer",
        kind: "review",
        worktreePath: "C:\\Users\\Dev\\Projects\\owlgate-demo",
      });
      expect(byUpperBackslash?.caseId).toBe("rev-win-1");

      const byExtendedPrefix = store.listCases({
        worktreePath: "\\\\?\\c:\\Users\\Dev\\Projects\\owlgate-demo\\",
      });
      expect(byExtendedPrefix).toHaveLength(1);
      expect(byExtendedPrefix[0]?.caseId).toBe("rev-win-1");
    } finally {
      store.close();
    }
  });

  it("canonicalizes real directories (including symlinks) so review gate matches stored worktreePath", () => {
    const parent = mkdtempSync(join(tmpdir(), "owlgate-path-norm-"));
    try {
      const repo = join(parent, "real-repo");
      const link = join(parent, "link-repo");
      runGit(parent, ["init", "-b", "feat/norm", repo]);
      runGit(repo, ["config", "user.name", "OwlGate Test"]);
      runGit(repo, ["config", "user.email", "test@owlgate.local"]);
      writeFileSync(join(repo, "index.ts"), "export const x = 1;\n", "utf8");
      runGit(repo, ["add", "."]);
      runGit(repo, ["commit", "-m", "init"]);
      const headSha = runGit(repo, ["rev-parse", "HEAD"]);

      let hasLink = false;
      try {
        symlinkSync(repo, link, "dir");
        hasLink = true;
      } catch {
        hasLink = false;
      }

      if (hasLink) {
        expect(normalizeWorktreePath(link)).toBe(normalizeWorktreePath(repo));
      }

      const dbPath = join(parent, "owlgate.v1.sqlite");
      const store = new SqliteV1Store(dbPath);
      try {
        store.upsertCase({
          caseId: "rev-link-1",
          role: "reviewer",
          kind: "review",
          repo: "different-slug/repo",
          branch: "feat/norm",
          worktreePath: hasLink ? link : repo,
          status: "pass",
          round: 1,
          baseSha: null,
          lastReviewedSha: headSha,
          planPath: null,
          planHash: null,
          createdAt: "2026-12-07T08:00:00Z",
          updatedAt: "2026-12-07T08:05:00Z",
        });
        seedJudgedRound(store, repo, "rev-link-1");
      } finally {
        store.close();
      }

      const gate = evaluateLocalReviewGate({ repoRoot: repo, event: "push", v1DbPath: dbPath });
      expect(gate.decision).toBe("allow");
      expect(gate.reason).toBe("head_reviewed");
    } finally {
      rmSync(parent, { recursive: true, force: true });
    }
  });
});
