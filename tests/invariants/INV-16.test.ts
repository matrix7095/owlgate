import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PicomatchGlobMatcher } from "../../src/adapters/fs/l2-rules.js";
import { SqliteV1Store } from "../../src/adapters/sqlite/store.js";
import { findCleanSyncPassedCase } from "../../src/usecases/evidence/clean-sync.js";
import { evaluateLocalReviewGate } from "../../src/usecases/push/gate.js";
import type { OwlGatePolicy } from "../../src/contracts/index.js";
import { canCarryForwardCleanSync, evaluateMergeTreeCleanSync } from "../../src/kernel/clean-sync.js";
import { filterGeneratedUnifiedDiff } from "../../src/kernel/review-diff.js";
import {
  cloneGitRepoTemplate,
  createGitRepoTemplate,
  type GitRepoTemplate,
} from "../helpers/git-template.js";
import { seedJudgedRound } from "../helpers/judged-round.js";

let emptyRepoTpl: GitRepoTemplate;
beforeAll(() => {
  emptyRepoTpl = createGitRepoTemplate({ prefix: "owlgate-inv16-tpl-" });
});
afterAll(() => {
  emptyRepoTpl?.cleanup();
});

function initSyncRepo(): { dir: string; baseSha: string; featSha: string } {
  const dir = cloneGitRepoTemplate(emptyRepoTpl, { prefix: "owlgate-inv16-" });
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
  execFileSync("git", ["commit", "-am", "feat edit"], { cwd: dir, stdio: "ignore" });
  const featSha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: dir, encoding: "utf8" }).trim();
  return { dir, baseSha, featSha };
}

describe("INV-16: Clean-sync PASS carry-forward is fail-closed and whitespace-sensitive", () => {
  it("allows clean same-file non-overlapping merge, while rejecting whitespace/indentation/binary/L2/backward-base/missing-object/stale-pass cases", () => {
    const { dir, baseSha, featSha } = initSyncRepo();
    const stateDir = mkdtempSync(join(tmpdir(), "owlgate-inv16-state-"));
    const dbPath = join(stateDir, "owlgate.v1.sqlite");
    const repoSlug = `local/${basename(dir)}`;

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
      execFileSync("git", ["commit", "-am", "upstream main edit"], { cwd: dir, stdio: "ignore" });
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
      execFileSync("git", ["commit", "-am", "whitespace edit"], { cwd: dir, stdio: "ignore" });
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
      execFileSync("git", ["commit", "-am", "indent edit"], { cwd: dir, stdio: "ignore" });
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
    const dir = cloneGitRepoTemplate(emptyRepoTpl, { prefix: "owlgate-inv16-mt-" });
    const stateDir = mkdtempSync(join(tmpdir(), "owlgate-inv16-mt-state-"));
    const dbPath = join(stateDir, "owlgate.v1.sqlite");
    const repoSlug = `local/${basename(dir)}`;

    try {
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
      execFileSync("git", ["commit", "-am", "feat import"], { cwd: dir, stdio: "ignore" });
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

      seedJudgedRound(store, dir, "rev-pass-mt");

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
      execFileSync("git", ["commit", "-am", "chore(release): v1.9.2"], { cwd: dir, stdio: "ignore" });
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

  it("carries forward pure-additive test/doc diff3 conflicts, empty landed diffs, and path-only incremental skips while rejecting production conflicts, lines_changed skips, and undeclared src/generated/ edits (ADR-0014)", () => {
    const dir = cloneGitRepoTemplate(emptyRepoTpl, { prefix: "owlgate-inv16-adr14-" });
    const stateDir = mkdtempSync(join(tmpdir(), "owlgate-inv16-adr14-state-"));
    const dbPath = join(stateDir, "owlgate.v1.sqlite");
    const repoSlug = `local/${basename(dir)}`;
    const glob = new PicomatchGlobMatcher();
    const policy: OwlGatePolicy = {
      version: 1,
      roles: { oracle: [{ agent: "claude", model: "opus" }], reviewer: [{ agent: "codex", model: "gpt-6.3-astra" }] },
      rules: [
        { when: { risk: "L2" }, then: { action: "human" } },
        { when: { paths: ["docs/**", "**/*.md", ".changeset/**"], only: true }, then: { action: "skip" } },
        { when: { lines_changed: "<= 5" }, then: { action: "skip" } },
        { default: null, then: { action: "review" } },
      ],
    };

    try {
      execFileSync("mkdir", ["-p", "tests/unit", "src/generated"], { cwd: dir });
      writeFileSync(join(dir, "tests/unit/sample.test.ts"), "describe('s', () => {\n  it('base', () => {});\n});\n", "utf8");
      writeFileSync(join(dir, "src/app.ts"), "export const base = 1;\n", "utf8");
      writeFileSync(join(dir, "src/generated/helper.ts"), "export const h = 1;\n", "utf8");
      writeFileSync(join(dir, "README.md"), "# Demo\n", "utf8");
      execFileSync("git", ["add", "."], { cwd: dir });
      execFileSync("git", ["commit", "-m", "base"], { cwd: dir, stdio: "ignore" });
      const baseSha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: dir, encoding: "utf8" }).trim();

      execFileSync("git", ["checkout", "-b", "feat/adr14"], { cwd: dir, stdio: "ignore" });
      writeFileSync(
        join(dir, "tests/unit/sample.test.ts"),
        "describe('s', () => {\n  it('base', () => {});\n  it('feat', () => {});\n});\n",
        "utf8",
      );
      writeFileSync(join(dir, "src/app.ts"), "export const base = 1;\nexport const feat = 2;\n", "utf8");
      execFileSync("git", ["commit", "-am", "feat work"], { cwd: dir, stdio: "ignore" });
      const featSha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: dir, encoding: "utf8" }).trim();

      const store = new SqliteV1Store(dbPath);
      store.upsertCase({
        caseId: "rev-pass-adr14",
        role: "reviewer",
        kind: "review",
        repo: repoSlug,
        branch: "feat/adr14",
        worktreePath: dir,
        status: "pass",
        round: 1,
        baseSha,
        lastReviewedSha: featSha,
        planPath: null,
        planHash: null,
        createdAt: "2026-12-13T00:00:00Z",
        updatedAt: "2026-12-13T00:01:00Z",
      });

      // Upstream appends another test at the exact same spot in tests/unit/sample.test.ts.
      execFileSync("git", ["checkout", "main"], { cwd: dir, stdio: "ignore" });
      writeFileSync(
        join(dir, "tests/unit/sample.test.ts"),
        "describe('s', () => {\n  it('base', () => {});\n  it('main', () => {});\n});\n",
        "utf8",
      );
      execFileSync("git", ["commit", "-am", "upstream test"], { cwd: dir, stdio: "ignore" });
      const main1 = execFileSync("git", ["rev-parse", "HEAD"], { cwd: dir, encoding: "utf8" }).trim();

      execFileSync("git", ["checkout", "feat/adr14"], { cwd: dir, stdio: "ignore" });
      let conflicted = false;
      try { execFileSync("git", ["merge", "--no-edit", "main"], { cwd: dir, stdio: "ignore" }); } catch { conflicted = true; }
      expect(conflicted).toBe(true);
      // Resolve keeping both additions verbatim (theirs then ours).
      writeFileSync(
        join(dir, "tests/unit/sample.test.ts"),
        "describe('s', () => {\n  it('base', () => {});\n  it('main', () => {});\n  it('feat', () => {});\n});\n",
        "utf8",
      );
      execFileSync("git", ["add", "tests/unit/sample.test.ts"], { cwd: dir });
      execFileSync("git", ["commit", "--no-edit"], { cwd: dir, stdio: "ignore" });
      const additiveHead = execFileSync("git", ["rev-parse", "HEAD"], { cwd: dir, encoding: "utf8" }).trim();

      const additiveMatch = findCleanSyncPassedCase({
        repoRoot: dir, store, repo: repoSlug, branch: "feat/adr14", worktreePath: dir,
        baseSha: main1, headSha: additiveHead, riskTier: "L0",
        usedRollingParentFallback: false, hasExplicitBase: false, policy, event: "manual", glob,
      });
      expect(additiveMatch?.reason).toBe("clean_sync_pure_additive_conflict");

      // Negative: tampering even 1 space in the resolved test file fails closed.
      writeFileSync(
        join(dir, "tests/unit/sample.test.ts"),
        "describe('s', () => {\n  it('base', () => {});\n  it('main', () => {});\n   it('feat', () => {});\n});\n",
        "utf8",
      );
      execFileSync("git", ["commit", "-am", "tweak whitespace"], { cwd: dir, stdio: "ignore" });
      const badWsHead = execFileSync("git", ["rev-parse", "HEAD"], { cwd: dir, encoding: "utf8" }).trim();
      expect(
        findCleanSyncPassedCase({
          repoRoot: dir, store, repo: repoSlug, branch: "feat/adr14", worktreePath: dir,
          baseSha: main1, headSha: badWsHead, riskTier: "L0",
          usedRollingParentFallback: false, hasExplicitBase: false, policy, event: "manual", glob,
        }),
      ).toBeNull();

      // Negative (ADR-0014 / P1): undeclared hand-edited file under src/generated/ MUST NOT carry forward and MUST remain in reviewer diff.
      execFileSync("git", ["reset", "--hard", additiveHead], { cwd: dir, stdio: "ignore" });
      store.upsertCase({
        caseId: "rev-pass-adr14", role: "reviewer", kind: "review", repo: repoSlug, branch: "feat/adr14",
        worktreePath: dir, status: "pass", round: 2, baseSha: main1, lastReviewedSha: additiveHead,
        planPath: null, planHash: null, createdAt: "2026-12-13T00:00:00Z", updatedAt: "2026-12-13T00:02:00Z",
      });
      writeFileSync(join(dir, "src/generated/helper.ts"), "export const h = 999;\n", "utf8");
      execFileSync("git", ["commit", "-am", "hand edit undeclared generated dir"], { cwd: dir, stdio: "ignore" });
      const undeclaredGenHead = execFileSync("git", ["rev-parse", "HEAD"], { cwd: dir, encoding: "utf8" }).trim();
      expect(
        findCleanSyncPassedCase({
          repoRoot: dir, store, repo: repoSlug, branch: "feat/adr14", worktreePath: dir,
          baseSha: main1, headSha: undeclaredGenHead, riskTier: "L0",
          usedRollingParentFallback: false, hasExplicitBase: false, policy, event: "manual", glob,
        }),
      ).toBeNull();
      const rawDiff = execFileSync("git", ["diff", main1, undeclaredGenHead], { cwd: dir, encoding: "utf8" });
      expect(filterGeneratedUnifiedDiff(rawDiff)).toContain("src/generated/helper.ts");

      // Negative (P2): a 1-line src/app.ts edit after PASS must NOT skip via lines_changed <= 5 rule.
      execFileSync("git", ["reset", "--hard", additiveHead], { cwd: dir, stdio: "ignore" });
      writeFileSync(join(dir, "src/app.ts"), "export const base = 1;\nexport const feat = 3;\n", "utf8");
      execFileSync("git", ["commit", "-am", "tiny src edit"], { cwd: dir, stdio: "ignore" });
      const tinySrcHead = execFileSync("git", ["rev-parse", "HEAD"], { cwd: dir, encoding: "utf8" }).trim();
      expect(
        findCleanSyncPassedCase({
          repoRoot: dir, store, repo: repoSlug, branch: "feat/adr14", worktreePath: dir,
          baseSha: main1, headSha: tinySrcHead, riskTier: "L0",
          usedRollingParentFallback: false, hasExplicitBase: false, policy, event: "manual", glob,
        }),
      ).toBeNull();

      // Positive: post-PASS docs-only commit matches paths+only skip rule -> clean_sync_incremental_policy_skip.
      execFileSync("git", ["reset", "--hard", additiveHead], { cwd: dir, stdio: "ignore" });
      writeFileSync(join(dir, "README.md"), "# Demo\nUpdated docs after pass.\n", "utf8");
      execFileSync("git", ["commit", "-am", "docs tweak"], { cwd: dir, stdio: "ignore" });
      const docsHead = execFileSync("git", ["rev-parse", "HEAD"], { cwd: dir, encoding: "utf8" }).trim();
      const docsMatch = findCleanSyncPassedCase({
        repoRoot: dir, store, repo: repoSlug, branch: "feat/adr14", worktreePath: dir,
        baseSha: main1, headSha: docsHead, riskTier: "L0",
        usedRollingParentFallback: false, hasExplicitBase: false, policy, event: "manual", glob,
      });
      expect(docsMatch?.reason).toBe("clean_sync_incremental_policy_skip");

      // Negative: pure-additive conflict in production src/app.ts MUST fail closed.
      execFileSync("git", ["checkout", "main"], { cwd: dir, stdio: "ignore" });
      writeFileSync(join(dir, "src/app.ts"), "export const base = 1;\nexport const upstream = 9;\n", "utf8");
      execFileSync("git", ["commit", "-am", "upstream prod edit"], { cwd: dir, stdio: "ignore" });
      const main2 = execFileSync("git", ["rev-parse", "HEAD"], { cwd: dir, encoding: "utf8" }).trim();
      execFileSync("git", ["checkout", "feat/adr14"], { cwd: dir, stdio: "ignore" });
      execFileSync("git", ["reset", "--hard", additiveHead], { cwd: dir, stdio: "ignore" });
      try { execFileSync("git", ["merge", "--no-edit", "main"], { cwd: dir, stdio: "ignore" }); } catch {}
      writeFileSync(join(dir, "src/app.ts"), "export const base = 1;\nexport const upstream = 9;\nexport const feat = 2;\n", "utf8");
      execFileSync("git", ["add", "src/app.ts"], { cwd: dir });
      execFileSync("git", ["commit", "--no-edit"], { cwd: dir, stdio: "ignore" });
      const prodConflictHead = execFileSync("git", ["rev-parse", "HEAD"], { cwd: dir, encoding: "utf8" }).trim();
      expect(
        findCleanSyncPassedCase({
          repoRoot: dir, store, repo: repoSlug, branch: "feat/adr14", worktreePath: dir,
          baseSha: main2, headSha: prodConflictHead, riskTier: "L0",
          usedRollingParentFallback: false, hasExplicitBase: false, policy, event: "manual", glob,
        }),
      ).toBeNull();

      // Positive: empty-diff after branch changes already landed on main -> clean_sync_empty_diff_landed.
      execFileSync("git", ["checkout", "main"], { cwd: dir, stdio: "ignore" });
      execFileSync("git", ["merge", "--no-edit", "feat/adr14"], { cwd: dir, stdio: "ignore" });
      const mainLanded = execFileSync("git", ["rev-parse", "HEAD"], { cwd: dir, encoding: "utf8" }).trim();
      execFileSync("git", ["checkout", "feat/adr14"], { cwd: dir, stdio: "ignore" });
      execFileSync("git", ["merge", "--no-edit", "main"], { cwd: dir, stdio: "ignore" });
      const landedHead = execFileSync("git", ["rev-parse", "HEAD"], { cwd: dir, encoding: "utf8" }).trim();
      const landedMatch = findCleanSyncPassedCase({
        repoRoot: dir, store, repo: repoSlug, branch: "feat/adr14", worktreePath: dir,
        baseSha: mainLanded, headSha: landedHead, riskTier: "L0",
        usedRollingParentFallback: false, hasExplicitBase: false, policy, event: "manual", glob,
      });
      expect(landedMatch?.reason).toBe("clean_sync_empty_diff_landed");
      store.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
      rmSync(stateDir, { recursive: true, force: true });
    }
  }, 30_000);
});
