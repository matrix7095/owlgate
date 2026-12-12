import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { parseRepoSlugFromUrl, resolveOriginUrl, resolvePrimaryRepoName } from "../../src/adapters/git/index.js";
import { SqliteV1Store } from "../../src/adapters/sqlite/store.js";
import { handleCheckPush } from "../../src/apps/cli/commands/check-push-cmd.js";
import { evaluateToolBeforeHook } from "../../src/apps/plugin/hook.js";
import { evaluateLocalReviewGate } from "../../src/apps/shared/review-gate.js";

const diffFailBases = new Set<string>();
vi.mock("../../src/apps/shared/git-policy-ref.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/apps/shared/git-policy-ref.js")>();
  return {
    ...actual,
    collectRangeChangedFiles: (repoRoot: string, baseSha: string, headSha: string) => {
      if (diffFailBases.has("*") || diffFailBases.has(baseSha)) {
        throw Object.assign(new Error("spawnSync git ETIMEDOUT"), { code: "ETIMEDOUT", killed: true, signal: "SIGTERM" });
      }
      return actual.collectRangeChangedFiles(repoRoot, baseSha, headSha);
    },
  };
});

const tempDirs: string[] = [];
afterEach(() => {
  diffFailBases.clear();
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

const git = (cwd: string, args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

describe("review-gate fail-closed on collectRangeChangedFiles ETIMEDOUT (rev-94808a89 F1)", () => {
  it("denies check-push (with/without stdin) and Orca hook (push/pr create/pr merge) on main diff ETIMEDOUT while keeping head_reviewed fast path", async () => {
    const dir = mkdtempSync(join(tmpdir(), "owlgate-timeout-main-")); tempDirs.push(dir);
    git(dir, ["init", "-b", "main"]);
    git(dir, ["config", "user.name", "Test"]); git(dir, ["config", "user.email", "t@e.com"]);
    writeFileSync(join(dir, "app.ts"), "export const a = 1;\n", "utf8");
    git(dir, ["add", "."]); git(dir, ["commit", "-m", "init"]);
    const baseSha = git(dir, ["rev-parse", "HEAD"]);
    git(dir, ["checkout", "-b", "feat/unreviewed"]);
    writeFileSync(join(dir, "app.ts"), "export const a = 2;\n", "utf8");
    git(dir, ["add", "app.ts"]); git(dir, ["commit", "-m", "change"]);
    const headSha = git(dir, ["rev-parse", "HEAD"]);

    const dbPath = join(dir, "v1.sqlite"), env = { ...process.env, OWLGATE_GLOBAL_POLICY_PATH: join(dir, "missing-global.yaml") };
    diffFailBases.add("*");

    const noStdin = handleCheckPush({ positionals: [], flags: new Map() }, { cwd: dir, v1DbPath: dbPath, env });
    expect(noStdin.exitCode).toBe(1);
    const withStdin = handleCheckPush(
      { positionals: [], flags: new Map([["stdin", true]]) },
      { cwd: dir, v1DbPath: dbPath, env, stdinText: `refs/heads/feat/unreviewed ${headSha} refs/heads/feat/unreviewed ${baseSha}\n` },
    );
    expect(withStdin.exitCode).toBe(1);

    for (const command of ["git push origin feat/unreviewed", "gh pr create --title test", "gh pr merge 1 --squash"]) {
      const notices: Array<{ title: string; body: string }> = [];
      const hookRes = evaluateToolBeforeHook(
        { command },
        { repoRoot: dir, v1DbPath: dbPath, onNotify: (title, body) => notices.push({ title, body }) },
      );
      expect(hookRes?.deny).toContain("Timed out inspecting git diff");
      expect(notices.some((n) => n.body.includes("Timed out inspecting git diff"))).toBe(true);
    }

    const store = new SqliteV1Store(dbPath), now = new Date().toISOString();
    const repo = parseRepoSlugFromUrl(resolveOriginUrl(dir), resolvePrimaryRepoName(dir));
    store.upsertCase({
      caseId: "rev-pass-1", role: "reviewer", kind: "review", repo, branch: "feat/unreviewed",
      worktreePath: dir, status: "pass", round: 1, baseSha, lastReviewedSha: headSha,
      planPath: null, planHash: null, createdAt: now, updatedAt: now,
    });
    store.close();
    const reviewed = handleCheckPush({ positionals: [], flags: new Map() }, { cwd: dir, v1DbPath: dbPath, env });
    expect(reviewed.exitCode).toBe(0);
    expect(evaluateToolBeforeHook({ command: "git push origin feat/unreviewed" }, { repoRoot: dir, v1DbPath: dbPath })).toBeUndefined();
  });

  it("denies alternate carry-base diff ETIMEDOUT even when an eligible prior pass exists for clean-sync carry-forward", async () => {
    const dir = mkdtempSync(join(tmpdir(), "owlgate-timeout-carry-")); tempDirs.push(dir);
    git(dir, ["init", "-b", "main"]);
    git(dir, ["config", "user.name", "Test"]); git(dir, ["config", "user.email", "t@e.com"]);
    writeFileSync(join(dir, "app.ts"), "export const a = 1;\n", "utf8");
    writeFileSync(join(dir, "other.ts"), "export const b = 1;\n", "utf8");
    git(dir, ["add", "."]); git(dir, ["commit", "-m", "init"]);
    const base0 = git(dir, ["rev-parse", "HEAD"]);
    git(dir, ["checkout", "-b", "feat/carry"]);
    writeFileSync(join(dir, "app.ts"), "export const a = 2;\n", "utf8");
    git(dir, ["add", "app.ts"]); git(dir, ["commit", "-m", "feat"]);
    const featReviewed = git(dir, ["rev-parse", "HEAD"]);
    git(dir, ["checkout", "main"]);
    writeFileSync(join(dir, "other.ts"), "export const b = 2;\n", "utf8");
    git(dir, ["add", "other.ts"]); git(dir, ["commit", "-m", "upstream"]);
    const base1 = git(dir, ["rev-parse", "HEAD"]);
    git(dir, ["checkout", "feat/carry"]);
    git(dir, ["merge", "--no-edit", "main"]);
    const featMerged = git(dir, ["rev-parse", "HEAD"]);

    const dbPath = join(dir, "v1.sqlite"), store = new SqliteV1Store(dbPath), now = new Date().toISOString();
    const repo = parseRepoSlugFromUrl(resolveOriginUrl(dir), resolvePrimaryRepoName(dir));
    store.upsertCase({
      caseId: "rev-prior", role: "reviewer", kind: "review", repo, branch: "feat/carry",
      worktreePath: dir, status: "pass", round: 1, baseSha: base0, lastReviewedSha: featReviewed,
      planPath: null, planHash: null, createdAt: now, updatedAt: now,
    });
    store.close();
    const env = { ...process.env, OWLGATE_GLOBAL_POLICY_PATH: join(dir, "missing-global.yaml") };

    // Confirm without timeout this exact push carries forward via clean-sync
    const okGate = evaluateLocalReviewGate({
      repoRoot: dir, event: "push", v1DbPath: dbPath, env,
      targetHeadSha: featMerged, targetBaseSha: featReviewed, targetBranch: "feat/carry",
    });
    expect(okGate.decision).toBe("allow");
    expect(okGate.reason).toBe("clean_sync_carry_forward");

    // Now timeout ONLY the alternate carry-base diff (base1..featMerged); primary diff (featReviewed..featMerged) succeeds
    diffFailBases.add(base1);
    const stdinRes = handleCheckPush(
      { positionals: [], flags: new Map([["stdin", true]]) },
      { cwd: dir, v1DbPath: dbPath, env, stdinText: `refs/heads/feat/carry ${featMerged} refs/heads/feat/carry ${featReviewed}\n` },
    );
    expect(stdinRes.exitCode).toBe(1);
    const denyGate = evaluateLocalReviewGate({
      repoRoot: dir, event: "push", v1DbPath: dbPath, env,
      targetHeadSha: featMerged, targetBaseSha: featReviewed, targetBranch: "feat/carry",
    });
    expect(denyGate.decision).toBe("deny");
    expect(denyGate.denyMessage).toContain("Timed out inspecting git diff");
  });
});
