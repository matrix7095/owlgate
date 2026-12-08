import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SqliteV1Store } from "../../src/adapters/sqlite/store.js";
import { findCleanSyncPassedCase } from "../../src/apps/shared/clean-sync.js";
import { evaluateLocalReviewGate } from "../../src/apps/shared/review-gate.js";
import { canCarryForwardCleanSync } from "../../src/kernel/roles.js";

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

      // 1. Upstream edits a non-overlapping section of the SAME file -> clean merge carries forward PASS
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

      // 2. L2 risk tier NEVER carries forward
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

      // 3. Rolling HEAD~1 fallback or explicit --base NEVER carries forward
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

      // 4. Whitespace-only edit (`rm -rf /tmp` -> `rm -rf / tmp`) MUST be rejected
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

      // 5. Python indentation-only change MUST be rejected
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

      // 6. Newer `block` case prevents carrying forward from an older `pass`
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

      // 7. Missing/GC'd prevHead object fails closed to `unreviewed_head` (NEVER `error_pass_through`)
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

      // 8. Pure binary blob change MUST be rejected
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
});
