import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SqliteV1Store } from "../../src/adapters/sqlite/store.js";
import { findCleanSyncPassedCase } from "../../src/apps/shared/clean-sync.js";
import { evaluateLocalReviewGate } from "../../src/apps/shared/review-gate.js";
import { canCarryForwardCleanSync, evaluateMergeTreeCleanSync } from "../../src/kernel/roles.js";

function initSyncRepo(): { dir: string; baseSha: string; featSha: string } {
  const dir = mkdtempSync(join(tmpdir(), "owlgate-inv16-"));
  execFileSync("git", ["init", "-b", "main"], { cwd: dir, stdio: "ignore" });
  execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: dir });
  execFileSync("git", ["config", "user.name", "Test"], { cwd: dir });
  writeFileSync(
    join(dir, "app.py"),
    [
      "def header():",
      "    return 1",
      "",
      "def filler_1():",
      "    return 1",
      "",
      "def filler_2():",
      "    return 2",
      "",
      "def target():",
      "    cmd = 'rm -rf /tmp'",
      "    return cmd",
      "",
    ].join("\n"),
    "utf8",
  );
  execFileSync("git", ["add", "."], { cwd: dir });
  execFileSync("git", ["commit", "-m", "init"], { cwd: dir, stdio: "ignore" });
  const baseSha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: dir, encoding: "utf8" }).trim();

  execFileSync("git", ["checkout", "-b", "feat/sync"], { cwd: dir, stdio: "ignore" });
  writeFileSync(
    join(dir, "app.py"),
    [
      "def header():",
      "    return 1",
      "",
      "def filler_1():",
      "    return 1",
      "",
      "def filler_2():",
      "    return 2",
      "",
      "def target():",
      "    cmd = 'rm -rf /tmp'",
      "    return cmd.strip()",
      "",
    ].join("\n"),
    "utf8",
  );
  execFileSync("git", ["add", "."], { cwd: dir });
  execFileSync("git", ["commit", "-m", "feat edit"], { cwd: dir, stdio: "ignore" });
  const featSha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: dir, encoding: "utf8" }).trim();
  return { dir, baseSha, featSha };
}

describe("INV-16: Clean-sync PASS carry-forward is fail-closed and whitespace-sensitive", () => {
  it("allows clean same-file non-overlapping merge, while rejecting whitespace/indentation/binary/L2/backward-base/missing-object/stale-pass cases", () => {
    const { dir, baseSha, featSha } = initSyncRepo();
    const stateDir = mkdtempSync(join(tmpdir(), "owlgate-inv16-state-"));
    const dbPath = join(stateDir, "owlgate.v1.sqlite");
    const repoSlug = `local/${dir.split("/").pop() ?? "repo"}`;

    try {
      const store = new SqliteV1Store(dbPath);
      store.upsertCase({
        caseId: "rev-pass-1",
        role: "reviewer",
        kind: "review",
        repo: repoSlug,
        branch: "feat/sync",
        worktreePath: dir,
        status: "pass",
        round: 1,
        baseSha,
        lastReviewedSha: featSha,
        planPath: null,
        planHash: null,
        createdAt: "2026-12-08T00:00:00Z",
        updatedAt: "2026-12-08T00:01:00Z",
      });

      execFileSync("git", ["checkout", "main"], { cwd: dir, stdio: "ignore" });
      writeFileSync(
        join(dir, "app.py"),
        [
          "def header():",
          "    # upstream comment",
          "    return 100",
          "",
          "def filler_1():",
          "    return 1",
          "",
          "def filler_2():",
          "    return 2",
          "",
          "def target():",
          "    cmd = 'rm -rf /tmp'",
          "    return cmd",
          "",
        ].join("\n"),
        "utf8",
      );
      execFileSync("git", ["add", "."], { cwd: dir });
      execFileSync("git", ["commit", "-m", "upstream main edit"], { cwd: dir, stdio: "ignore" });
      const newMainSha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: dir, encoding: "utf8" }).trim();

      execFileSync("git", ["checkout", "feat/sync"], { cwd: dir, stdio: "ignore" });
      execFileSync("git", ["merge", "--no-edit", "main"], { cwd: dir, stdio: "ignore" });
      const mergedHead = execFileSync("git", ["rev-parse", "HEAD"], { cwd: dir, encoding: "utf8" }).trim();

      const okMatch = findCleanSyncPassedCase({
        repoRoot: dir,
        store,
        repo: repoSlug,
        branch: "feat/sync",
        baseSha: newMainSha,
        headSha: mergedHead,
        riskTier: "L0",
        usedRollingParentFallback: false,
        hasExplicitBase: false,
      });
      expect(okMatch?.passedCase.caseId).toBe("rev-pass-1");

      expect(
        findCleanSyncPassedCase({
          repoRoot: dir,
          store,
          repo: repoSlug,
          branch: "feat/sync",
          baseSha: newMainSha,
          headSha: mergedHead,
          riskTier: "L2",
          usedRollingParentFallback: false,
          hasExplicitBase: false,
        }),
      ).toBeNull();

      expect(
        findCleanSyncPassedCase({
          repoRoot: dir,
          store,
          repo: repoSlug,
          branch: "feat/sync",
          baseSha: newMainSha,
          headSha: mergedHead,
          riskTier: "L0",
          usedRollingParentFallback: true,
          hasExplicitBase: false,
        }),
      ).toBeNull();
      expect(
        findCleanSyncPassedCase({
          repoRoot: dir,
          store,
          repo: repoSlug,
          branch: "feat/sync",
          baseSha: newMainSha,
          headSha: mergedHead,
          riskTier: "L0",
          usedRollingParentFallback: false,
          hasExplicitBase: true,
        }),
      ).toBeNull();

      writeFileSync(
        join(dir, "app.py"),
        [
          "def header():",
          "    # upstream comment",
          "    return 100",
          "",
          "def filler_1():",
          "    return 1",
          "",
          "def filler_2():",
          "    return 2",
          "",
          "def target():",
          "    cmd = 'rm -rf / tmp'",
          "    return cmd.strip()",
          "",
        ].join("\n"),
        "utf8",
      );
      execFileSync("git", ["add", "."], { cwd: dir });
      execFileSync("git", ["commit", "-m", "whitespace edit"], { cwd: dir, stdio: "ignore" });
      const wsHead = execFileSync("git", ["rev-parse", "HEAD"], { cwd: dir, encoding: "utf8" }).trim();
      expect(
        findCleanSyncPassedCase({
          repoRoot: dir,
          store,
          repo: repoSlug,
          branch: "feat/sync",
          baseSha: newMainSha,
          headSha: wsHead,
          riskTier: "L0",
          usedRollingParentFallback: false,
          hasExplicitBase: false,
        }),
      ).toBeNull();

      execFileSync("git", ["reset", "--hard", mergedHead], { cwd: dir, stdio: "ignore" });
      writeFileSync(
        join(dir, "app.py"),
        [
          "def header():",
          "    # upstream comment",
          "    return 100",
          "",
          "def filler_1():",
          "    return 1",
          "",
          "def filler_2():",
          "    return 2",
          "",
          "def target():",
          "    cmd = 'rm -rf /tmp'",
          "  return cmd.strip()",
          "",
        ].join("\n"),
        "utf8",
      );
      execFileSync("git", ["add", "."], { cwd: dir });
      execFileSync("git", ["commit", "-m", "indent edit"], { cwd: dir, stdio: "ignore" });
      const indentHead = execFileSync("git", ["rev-parse", "HEAD"], { cwd: dir, encoding: "utf8" }).trim();
      expect(
        findCleanSyncPassedCase({
          repoRoot: dir,
          store,
          repo: repoSlug,
          branch: "feat/sync",
          baseSha: newMainSha,
          headSha: indentHead,
          riskTier: "L0",
          usedRollingParentFallback: false,
          hasExplicitBase: false,
        }),
      ).toBeNull();

      execFileSync("git", ["reset", "--hard", mergedHead], { cwd: dir, stdio: "ignore" });
      store.upsertCase({
        caseId: "rev-block-newer",
        role: "reviewer",
        kind: "review",
        repo: repoSlug,
        branch: "feat/sync",
        worktreePath: dir,
        status: "block",
        round: 1,
        baseSha: newMainSha,
        lastReviewedSha: mergedHead,
        planPath: null,
        planHash: null,
        createdAt: "2026-12-08T00:02:00Z",
        updatedAt: "2026-12-08T00:02:00Z",
      });
      expect(
        findCleanSyncPassedCase({
          repoRoot: dir,
          store,
          repo: repoSlug,
          branch: "feat/sync",
          baseSha: newMainSha,
          headSha: mergedHead,
          riskTier: "L0",
          usedRollingParentFallback: false,
          hasExplicitBase: false,
        }),
      ).toBeNull();

      store.upsertCase({
        caseId: "rev-pass-missing-obj",
        role: "reviewer",
        kind: "review",
        repo: repoSlug,
        branch: "feat/sync",
        worktreePath: dir,
        status: "pass",
        round: 1,
        baseSha,
        lastReviewedSha: "deadbeefdeadbeefdeadbeefdeadbeefdeadbeef",
        planPath: null,
        planHash: null,
        createdAt: "2026-12-08T00:03:00Z",
        updatedAt: "2026-12-08T00:03:00Z",
      });
      store.close();

      const gate = evaluateLocalReviewGate({ repoRoot: dir, event: "push", v1DbPath: dbPath });
      expect(gate.decision).toBe("deny");
      expect(gate.reason).toBe("unreviewed_head");

      const binCheck = canCarryForwardCleanSync({
        prevRaw: [
          {
            path: "assets/logo.png",
            oldMode: "100644",
            newMode: "100644",
            oldBlob: "1111111",
            newBlob: "2222222",
            status: "M",
          },
        ],
        currRaw: [
          {
            path: "assets/logo.png",
            oldMode: "100644",
            newMode: "100644",
            oldBlob: "1111111",
            newBlob: "3333333",
            status: "M",
          },
        ],
        upstreamRaw: [],
        prevUnifiedDiff: "diff --git a/assets/logo.png b/assets/logo.png\nBinary files a/assets/logo.png and b/assets/logo.png differ\n",
        currUnifiedDiff: "diff --git a/assets/logo.png b/assets/logo.png\nBinary files a/assets/logo.png and b/assets/logo.png differ\n",
        binaryPaths: new Set(["assets/logo.png"]),
      });
      expect(binCheck.ok).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
      rmSync(stateDir, { recursive: true, force: true });
    }
  }, 30_000);

  it("carries forward via merge-tree when upstream edits adjacent context lines and generated bundles, enforces renamed-branch worktree fallback guard, and fails closed on conflicts or post-merge edits (ADR-0006)", () => {
    const dir = mkdtempSync(join(tmpdir(), "owlgate-inv16-mt-"));
    const stateDir = mkdtempSync(join(tmpdir(), "owlgate-inv16-mt-state-"));
    const dbPath = join(stateDir, "owlgate.v1.sqlite");
    const repoSlug = `local/${dir.split("/").pop() ?? "repo"}`;

    try {
      execFileSync("git", ["init", "-b", "main"], { cwd: dir, stdio: "ignore" });
      execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: dir });
      execFileSync("git", ["config", "user.name", "Test"], { cwd: dir });
      writeFileSync(
        join(dir, "orca-env.ts"),
        [
          'import { A } from "./a.js";',
          "",
          'export const DEFAULT_RELEASE_TAG = "v1.9.1";',
          'export const PLUGIN_VERSION = DEFAULT_RELEASE_TAG.replace(/^v/, "");',
          "",
        ].join("\n"),
        "utf8",
      );
      writeFileSync(join(dir, "app.bundle.mjs"), "console.log('v1.9.1');\n", "utf8");
      execFileSync("git", ["add", "."], { cwd: dir });
      execFileSync("git", ["commit", "-m", "base"], { cwd: dir, stdio: "ignore" });
      const baseSha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: dir, encoding: "utf8" }).trim();

      execFileSync("git", ["checkout", "-b", "matrix7095/placeholder-fish"], { cwd: dir, stdio: "ignore" });
      writeFileSync(
        join(dir, "orca-env.ts"),
        [
          'import { A } from "./a.js";',
          'import { B } from "./b.js";',
          "",
          'export const DEFAULT_RELEASE_TAG = "v1.9.1";',
          'export const PLUGIN_VERSION = DEFAULT_RELEASE_TAG.replace(/^v/, "");',
          "",
        ].join("\n"),
        "utf8",
      );
      writeFileSync(join(dir, "app.bundle.mjs"), "console.log('feat-v1.9.1');\n", "utf8");
      execFileSync("git", ["add", "."], { cwd: dir });
      execFileSync("git", ["commit", "-m", "feat import"], { cwd: dir, stdio: "ignore" });
      const featSha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: dir, encoding: "utf8" }).trim();

      const store = new SqliteV1Store(dbPath);
      store.upsertCase({
        caseId: "rev-pass-mt",
        role: "reviewer",
        kind: "review",
        repo: repoSlug,
        branch: "matrix7095/placeholder-fish",
        worktreePath: dir,
        status: "pass",
        round: 1,
        baseSha,
        lastReviewedSha: featSha,
        planPath: null,
        planHash: null,
        createdAt: "2026-12-08T00:00:00Z",
        updatedAt: "2026-12-08T00:01:00Z",
      });

      store.upsertCase({
        caseId: "rev-err-r1-transient",
        role: "reviewer",
        kind: "review",
        repo: repoSlug,
        branch: "matrix7095/placeholder-fish",
        worktreePath: dir,
        status: "error",
        round: 1,
        baseSha,
        lastReviewedSha: null,
        planPath: null,
        planHash: null,
        createdAt: "2026-12-08T00:02:00Z",
        updatedAt: "2026-12-08T00:02:00Z",
      });

      execFileSync("git", ["checkout", "main"], { cwd: dir, stdio: "ignore" });
      writeFileSync(
        join(dir, "orca-env.ts"),
        [
          'import { A } from "./a.js";',
          "",
          'export const DEFAULT_RELEASE_TAG = "v1.9.2";',
          'export const PLUGIN_VERSION = DEFAULT_RELEASE_TAG.replace(/^v/, "");',
          "",
        ].join("\n"),
        "utf8",
      );
      writeFileSync(join(dir, "app.bundle.mjs"), "console.log('v1.9.2');\n", "utf8");
      execFileSync("git", ["add", "."], { cwd: dir });
      execFileSync("git", ["commit", "-m", "chore(release): v1.9.2"], { cwd: dir, stdio: "ignore" });
      const newMainSha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: dir, encoding: "utf8" }).trim();

      execFileSync("git", ["checkout", "matrix7095/placeholder-fish"], { cwd: dir, stdio: "ignore" });
      let mergeFailed = false;
      try {
        execFileSync("git", ["merge", "--no-edit", "main"], { cwd: dir, stdio: "ignore" });
      } catch {
        mergeFailed = true;
      }
      expect(mergeFailed).toBe(true);
      writeFileSync(join(dir, "app.bundle.mjs"), "console.log('feat-v1.9.2');\n", "utf8");
      execFileSync("git", ["add", "app.bundle.mjs"], { cwd: dir });
      execFileSync("git", ["commit", "--no-edit"], { cwd: dir, stdio: "ignore" });
      const mergedHead = execFileSync("git", ["rev-parse", "HEAD"], { cwd: dir, encoding: "utf8" }).trim();

      const mtMatch = findCleanSyncPassedCase({
        repoRoot: dir,
        store,
        repo: repoSlug,
        branch: "matrix7095/placeholder-fish",
        worktreePath: dir,
        baseSha: newMainSha,
        headSha: mergedHead,
        riskTier: "L0",
        usedRollingParentFallback: false,
        hasExplicitBase: false,
      });
      expect(mtMatch?.passedCase.caseId).toBe("rev-pass-mt");
      expect(mtMatch?.reason).toBe("clean_sync_merge_tree_identical");

      execFileSync("git", ["checkout", "-b", "matrix7095/sibling-branch"], { cwd: dir, stdio: "ignore" });
      const siblingRejected = findCleanSyncPassedCase({
        repoRoot: dir,
        store,
        repo: repoSlug,
        branch: "matrix7095/sibling-branch",
        worktreePath: dir,
        baseSha: newMainSha,
        headSha: mergedHead,
        riskTier: "L0",
        usedRollingParentFallback: false,
        hasExplicitBase: false,
      });
      expect(siblingRejected).toBeNull();

      execFileSync("git", ["branch", "-D", "matrix7095/placeholder-fish"], { cwd: dir, stdio: "ignore" });
      const renamedAllowed = findCleanSyncPassedCase({
        repoRoot: dir,
        store,
        repo: repoSlug,
        branch: "matrix7095/sibling-branch",
        worktreePath: dir,
        baseSha: newMainSha,
        headSha: mergedHead,
        riskTier: "L0",
        usedRollingParentFallback: false,
        hasExplicitBase: false,
      });
      expect(renamedAllowed?.passedCase.caseId).toBe("rev-pass-mt");
      store.close();

      const gate = evaluateLocalReviewGate({ repoRoot: dir, event: "push", v1DbPath: dbPath });
      expect(gate.decision).toBe("allow");
      expect(gate.reason).toBe("clean_sync_carry_forward");

      const pureConflict = evaluateMergeTreeCleanSync({
        prevRaw: [{ path: "src/a.ts", oldMode: "100644", newMode: "100644", oldBlob: "1", newBlob: "2", status: "M" }],
        currRaw: [{ path: "src/a.ts", oldMode: "100644", newMode: "100644", oldBlob: "3", newBlob: "4", status: "M" }],
        upstreamRaw: [{ path: "src/a.ts", oldMode: "100644", newMode: "100644", oldBlob: "1", newBlob: "3", status: "M" }],
        conflictedPaths: ["src/a.ts"],
        postMergeDiffRaw: [],
      });
      expect(pureConflict.ok).toBe(false);
      expect(pureConflict.reason).toBe("merge_tree_source_conflict:src/a.ts");

      const purePostEdit = evaluateMergeTreeCleanSync({
        prevRaw: [{ path: "src/a.ts", oldMode: "100644", newMode: "100644", oldBlob: "1", newBlob: "2", status: "M" }],
        currRaw: [{ path: "src/a.ts", oldMode: "100644", newMode: "100644", oldBlob: "3", newBlob: "5", status: "M" }],
        upstreamRaw: [],
        conflictedPaths: [],
        postMergeDiffRaw: [{ path: "src/a.ts", oldMode: "100644", newMode: "100644", oldBlob: "4", newBlob: "5", status: "M" }],
      });
      expect(purePostEdit.ok).toBe(false);
      expect(purePostEdit.reason).toBe("post_merge_source_changed:src/a.ts");
    } finally {
      rmSync(dir, { recursive: true, force: true });
      rmSync(stateDir, { recursive: true, force: true });
    }
  }, 30_000);
});
