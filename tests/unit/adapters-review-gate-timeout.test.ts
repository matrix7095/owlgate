import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { parseRepoSlugFromUrl, resolveOriginUrl, resolvePrimaryRepoName } from "../../src/adapters/git/index.js";
import { SqliteV1Store } from "../../src/adapters/sqlite/store.js";
import { handleCheckPush } from "../../src/apps/cli/commands/check-push-cmd.js";
import { evaluateToolBeforeHook } from "../../src/apps/plugin/hook.js";
import { evaluateLocalReviewGate } from "../../src/apps/shared/review-gate.js";
import { seedJudgedRound } from "../helpers/judged-round.js";

const realGit = process.platform === "win32" ? "git" : execFileSync("which", ["git"], { encoding: "utf8" }).trim();
const origPath = process.env["PATH"] ?? "";
const origTimeoutEnv = process.env["OWLGATE_GIT_TIMEOUT_MS"];
const tempDirs: string[] = [];
const GIT_TIMEOUT_MS = "400", SLOW_RUNNER_TEST_TIMEOUT_MS = 30_000;

afterEach(() => {
  process.env["PATH"] = origPath;
  if (origTimeoutEnv === undefined) delete process.env["OWLGATE_GIT_TIMEOUT_MS"];
  else process.env["OWLGATE_GIT_TIMEOUT_MS"] = origTimeoutEnv;
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

const git = (cwd: string, args: string[]) => execFileSync(realGit, args, { cwd, encoding: "utf8" }).trim();

function installSlowDiffGitWrapper(dir: string, matchBase: string): string {
  const binDir = join(dir, "slow-git-bin");
  mkdirSync(binDir, { recursive: true });
  const wrapper = join(binDir, "git");
  const cond = matchBase === "*"
    ? 'case "$*" in *"diff -z --numstat "*) sleep 2 ;; esac'
    : `case "$*" in *"diff -z --numstat ${matchBase} "*) sleep 2 ;; esac`;
  writeFileSync(wrapper, `#!/bin/sh\n${cond}\nexec "${realGit}" "$@"\n`, "utf8");
  chmodSync(wrapper, 0o755);
  return binDir;
}

describe("review-gate reports no pass on collectRangeChangedFiles ETIMEDOUT (rev-94808a89 F1)", () => {
  it("reminds in check-push (with/without stdin) and Orca hook (push/pr create/pr merge) on main diff ETIMEDOUT while keeping head_reviewed fast path", () => {
    if (process.platform === "win32") return;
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
    const binDir = installSlowDiffGitWrapper(dir, "*");
    process.env["OWLGATE_GIT_TIMEOUT_MS"] = GIT_TIMEOUT_MS;
    process.env["PATH"] = `${binDir}:${origPath}`;

    const noStdin = handleCheckPush({ positionals: [], flags: new Map(), json: false }, { cwd: dir, v1DbPath: dbPath, env });
    expect(noStdin.exitCode).toBe(0);
    expect(noStdin.output.data?.["reminders"]).toMatchObject([{ code: "UNREVIEWED_HEAD" }]);
    const withStdin = handleCheckPush(
      { positionals: [], flags: new Map([["stdin", true]]), json: false },
      { cwd: dir, v1DbPath: dbPath, env, stdinText: `refs/heads/feat/unreviewed ${headSha} refs/heads/feat/unreviewed ${baseSha}\n` },
    );
    expect(withStdin.exitCode).toBe(0);
    expect(withStdin.output.data?.["reminders"]).toMatchObject([{ code: "UNREVIEWED_HEAD" }]);

    for (const command of ["git push origin feat/unreviewed", "gh pr create --title test", "gh pr merge 1 --squash"]) {
      const notices: Array<{ title: string; body: string }> = [];
      const hookRes = evaluateToolBeforeHook(
        { command },
        { repoRoot: dir, v1DbPath: dbPath, onNotify: (title, body) => notices.push({ title, body }) },
      );
      expect(hookRes).toBeUndefined();
      expect(notices.some((n) => n.body.includes("Timed out inspecting git diff"))).toBe(true);
    }

    const store = new SqliteV1Store(dbPath), now = new Date().toISOString();
    const repo = parseRepoSlugFromUrl(resolveOriginUrl(dir), resolvePrimaryRepoName(dir));
    store.upsertCase({
      caseId: "rev-pass-1", role: "reviewer", kind: "review", repo, branch: "feat/unreviewed",
      worktreePath: dir, status: "pass", round: 1, baseSha, lastReviewedSha: headSha,
      planPath: null, planHash: null, createdAt: now, updatedAt: now,
    });
    seedJudgedRound(store, dir, "rev-pass-1");
    store.close();
    const reviewed = handleCheckPush({ positionals: [], flags: new Map(), json: false }, { cwd: dir, v1DbPath: dbPath, env });
    expect(reviewed.exitCode).toBe(0);
    expect(evaluateToolBeforeHook({ command: "git push origin feat/unreviewed" }, { repoRoot: dir, v1DbPath: dbPath })).toBeUndefined();
  }, SLOW_RUNNER_TEST_TIMEOUT_MS);

  it("denies alternate carry-base diff ETIMEDOUT even when an eligible prior pass exists for clean-sync carry-forward", () => {
    if (process.platform === "win32") return;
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
    seedJudgedRound(store, dir, "rev-prior");
    store.close();
    const env = { ...process.env, OWLGATE_GLOBAL_POLICY_PATH: join(dir, "missing-global.yaml") };

    const okGate = evaluateLocalReviewGate({
      repoRoot: dir, event: "push", v1DbPath: dbPath, env,
      targetHeadSha: featMerged, targetBaseSha: featReviewed, targetBranch: "feat/carry",
    });
    expect(okGate.decision).toBe("allow");
    expect(okGate.reason).toBe("clean_sync_carry_forward");

    const binDir = installSlowDiffGitWrapper(dir, base1);
    process.env["OWLGATE_GIT_TIMEOUT_MS"] = GIT_TIMEOUT_MS;
    process.env["PATH"] = `${binDir}:${origPath}`;
    const stdinRes = handleCheckPush(
      { positionals: [], flags: new Map([["stdin", true]]), json: false },
      { cwd: dir, v1DbPath: dbPath, env, stdinText: `refs/heads/feat/carry ${featMerged} refs/heads/feat/carry ${featReviewed}\n` },
    );
    expect(stdinRes.exitCode).toBe(0);
    expect(stdinRes.output.data?.["reminders"]).toMatchObject([{ code: "UNREVIEWED_HEAD" }]);
    const denyGate = evaluateLocalReviewGate({
      repoRoot: dir, event: "push", v1DbPath: dbPath, env,
      targetHeadSha: featMerged, targetBaseSha: featReviewed, targetBranch: "feat/carry",
    });
    expect(denyGate.decision).toBe("deny");
    expect(denyGate.denyMessage).toContain("Timed out inspecting git diff");
  }, SLOW_RUNNER_TEST_TIMEOUT_MS);
});
