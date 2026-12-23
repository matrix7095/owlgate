import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import * as gitIndex from "../../src/adapters/git/index.js";
import * as gitWorktree from "../../src/adapters/git/worktree.js";
import { SqliteV1Store } from "../../src/adapters/sqlite/store.js";
import { handleCheckPush } from "../../src/apps/cli/commands/check-push-cmd.js";
import { parseCliArgs } from "../../src/apps/cli/args.js";
import * as reviewHelpers from "../../src/apps/cli/commands/review-helpers.js";
import { parseRawAndNumstatZ } from "../../src/apps/shared/clean-sync.js";
import * as gitPolicyRef from "../../src/apps/shared/git-policy-ref.js";
import { evaluateLocalReviewGate } from "../../src/apps/shared/review-gate.js";
import { seedJudgedRound } from "../helpers/judged-round.js";

const tempDirs: string[] = [];
const realGit = process.platform === "win32" ? "git" : execFileSync("which", ["git"], { encoding: "utf8" }).trim();
const origPath = process.env["PATH"] ?? "";

afterEach(() => {
  process.env["PATH"] = origPath;
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

function runRealGit(cwd: string, args: string[]): string {
  return execFileSync(realGit, args, { cwd, encoding: "utf8" }).trim();
}

describe("Git fast-paths, clean-sync dedup, worktree split, and shared git-policy-ref", () => {
  it("parses combined --raw --numstat -z with add/delete, binary, and tab-in-path entries and preserves re-exports", () => {
    const sample = [
      ":000000 100644 0000000000000000000000000000000000000000 1111111111111111111111111111111111111111 A", "src/new.ts",
      ":100644 000000 2222222222222222222222222222222222222222 0000000000000000000000000000000000000000 D", "src/old.ts",
      ":100644 100644 3333333333333333333333333333333333333333 4444444444444444444444444444444444444444 M", "assets/a\tb.bin",
      "12\t0\tsrc/new.ts",
      "0\t9\tsrc/old.ts",
      "-\t-\tassets/a\tb.bin",
      "",
    ].join("\0");
    const parsed = parseRawAndNumstatZ(sample);
    expect(parsed.raw.map((r) => [r.status, r.path])).toEqual([["A", "src/new.ts"], ["D", "src/old.ts"], ["M", "assets/a\tb.bin"]]);
    expect([...parsed.binaryPaths]).toEqual(["assets/a\tb.bin"]);
    expect(gitIndex.resolvePrimaryRepoName).toBe(gitWorktree.resolvePrimaryRepoName);
    expect(gitIndex.inspectPrePushHook).toBe(gitWorktree.inspectPrePushHook);
    expect(reviewHelpers.resolvePolicyDiffForRange).toBe(gitPolicyRef.resolvePolicyDiffForRange);
    expect(reviewHelpers.collectRangeChangedFiles).toBe(gitPolicyRef.collectRangeChangedFiles);
  });

  it("preserves cross-directory rename semantics in review-gate decide()/policy_skip parity with collectRangeChangedFiles", () => {
    const dir = mkdtempSync(join(tmpdir(), "owlgate-rename-gate-")); tempDirs.push(dir);
    runRealGit(dir, ["init", "-b", "main"]);
    runRealGit(dir, ["config", "user.name", "Test"]); runRealGit(dir, ["config", "user.email", "t@e.com"]);
    mkdirSync(join(dir, "src"), { recursive: true }); mkdirSync(join(dir, "docs"), { recursive: true });
    mkdirSync(join(dir, ".owlgate"), { recursive: true });
    writeFileSync(join(dir, ".owlgate", "policy.yaml"), 'version: 1\nrules:\n  - when: { paths: ["docs/**"], only: true }\n    then: { action: skip }\n  - default:\n    then: { action: review }\n', "utf8");
    writeFileSync(join(dir, "src", "x.md"), Array.from({ length: 40 }, (_, i) => `line ${i}`).join("\n") + "\n", "utf8");
    runRealGit(dir, ["add", "."]); runRealGit(dir, ["commit", "-m", "init"]);
    const baseSha = runRealGit(dir, ["rev-parse", "HEAD"]);
    runRealGit(dir, ["checkout", "-b", "feat/rename"]);
    runRealGit(dir, ["mv", "src/x.md", "docs/x.md"]);
    runRealGit(dir, ["commit", "-m", "rename md"]);
    const headSha = runRealGit(dir, ["rev-parse", "HEAD"]);
    expect(gitPolicyRef.collectRangeChangedFiles(dir, baseSha, headSha)).toEqual([{ path: "docs/x.md", added: 0, deleted: 0 }]);
    const gate = evaluateLocalReviewGate({
      repoRoot: dir, event: "push", v1DbPath: join(dir, "missing.sqlite"),
      env: { ...process.env, OWLGATE_GLOBAL_POLICY_PATH: join(dir, "missing-global.yaml") },
    });
    expect(gate.decision).toBe("allow");
    expect(gate.reason).toBe("policy_skip");
  });

  it("only reads default-branch policy on head_reviewed, 1 merge-base spawn on packed-refs clone, and deduplicates clean-sync binary checks", () => {
    if (process.platform === "win32") return;
    const dir = mkdtempSync(join(tmpdir(), "owlgate-git-spawns-")); tempDirs.push(dir);
    const originDir = join(dir, "origin.git"), cloneDir = join(dir, "clone"), binDir = join(dir, "bin"), logFile = join(dir, "git.log");
    mkdirSync(binDir, { recursive: true });
    const wrapper = join(binDir, "git");
    writeFileSync(wrapper, `#!/bin/sh\necho "$@" >> "${logFile}"\nexec "${realGit}" "$@"\n`, "utf8");
    chmodSync(wrapper, 0o755);
    runRealGit(dir, ["init", "--bare", "-b", "main", originDir]);
    runRealGit(dir, ["clone", originDir, cloneDir]);
    runRealGit(cloneDir, ["config", "user.name", "Test"]); runRealGit(cloneDir, ["config", "user.email", "t@e.com"]);
    writeFileSync(join(cloneDir, "app.ts"), "export const a = 1;\n", "utf8");
    writeFileSync(join(cloneDir, "other.ts"), "export const b = 1;\n", "utf8");
    runRealGit(cloneDir, ["add", "."]); runRealGit(cloneDir, ["commit", "-m", "init"]);
    runRealGit(cloneDir, ["push", "-u", "origin", "main"]);
    const base0 = runRealGit(cloneDir, ["rev-parse", "HEAD"]);
    runRealGit(cloneDir, ["checkout", "-b", "feat/work"]);
    writeFileSync(join(cloneDir, "app.ts"), "export const a = 2;\n", "utf8");
    runRealGit(cloneDir, ["add", "app.ts"]); runRealGit(cloneDir, ["commit", "-m", "feat"]);
    const featReviewed = runRealGit(cloneDir, ["rev-parse", "HEAD"]);
    runRealGit(cloneDir, ["checkout", "main"]);
    writeFileSync(join(cloneDir, "other.ts"), "export const b = 2;\n", "utf8");
    writeFileSync(join(cloneDir, "AGENTS.md"), "## Project Scope\nKeep reports local.\n");
    runRealGit(cloneDir, ["add", "other.ts", "AGENTS.md"]); runRealGit(cloneDir, ["commit", "-m", "upstream"]);
    runRealGit(cloneDir, ["push", "origin", "main"]);
    const base1 = runRealGit(cloneDir, ["rev-parse", "HEAD"]);
    runRealGit(cloneDir, ["pack-refs", "--all"]);
    runRealGit(cloneDir, ["checkout", "-b", "feat/rebased", base1]);
    writeFileSync(join(cloneDir, "app.ts"), "export const a = 2;\n", "utf8");
    runRealGit(cloneDir, ["add", "app.ts"]); runRealGit(cloneDir, ["commit", "-m", "feat rebased"]);
    const featRebased = runRealGit(cloneDir, ["rev-parse", "HEAD"]);

    const dbPath = join(dir, "v1.sqlite"), store = new SqliteV1Store(dbPath), now = new Date().toISOString();
    const repo = gitIndex.parseRepoSlugFromUrl(gitIndex.resolveOriginUrl(cloneDir), gitIndex.resolvePrimaryRepoName(cloneDir));
    store.upsertCase({ caseId: "rev-hit", role: "reviewer", kind: "review", repo, branch: "feat/work", worktreePath: cloneDir, status: "pass", round: 1, baseSha: base0, lastReviewedSha: featReviewed, planPath: null, planHash: null, createdAt: now, updatedAt: now });
    store.upsertCase({ caseId: "rev-reb", role: "reviewer", kind: "review", repo, branch: "feat/rebased", worktreePath: cloneDir, status: "pass", round: 1, baseSha: base0, lastReviewedSha: featReviewed, planPath: null, planHash: null, createdAt: now, updatedAt: now });
    for (const id of ["rev-hit", "rev-reb"]) seedJudgedRound(store, cloneDir, id);
    store.close();
    const env = { ...process.env, OWLGATE_GLOBAL_POLICY_PATH: join(dir, "missing-global.yaml") };
    const record = <T>(fn: () => T): { result: T; calls: string[] } => {
      writeFileSync(logFile, "", "utf8");
      process.env["PATH"] = `${binDir}:${origPath}`;
      try { return { result: fn(), calls: readFileSync(logFile, "utf8").split("\n").filter(Boolean) }; }
      finally { process.env["PATH"] = origPath; }
    };

    runRealGit(cloneDir, ["checkout", "feat/work"]);
    const hit = record(() => evaluateLocalReviewGate({ repoRoot: cloneDir, event: "push", v1DbPath: dbPath, env }));
    expect(hit.result.reason).toBe("head_reviewed");
    // Three reads for the policy and plan rules, then three for the scope that the PASS must still match.
    expect(hit.calls).toHaveLength(6);
    expect(hit.calls[0]).toContain("for-each-ref");
    expect(hit.calls[1]).toContain("ls-tree");
    expect(hit.calls[2]).toContain("diff");
    expect(hit.calls[4]).toContain("AGENTS.md");

    const push = (stdinText: string) => record(() => handleCheckPush(parseCliArgs(["check-push", "--stdin"]), {
      cwd: cloneDir, v1DbPath: dbPath, env, stdinText,
    }));
    const approved = `refs/heads/feat/work ${featReviewed} refs/heads/feat/work ${base0}`;
    const unreviewed = `refs/heads/main ${base1} refs/heads/main ${base0}`;
    const repeated = push([approved, approved].join("\n"));
    expect(repeated.result.exitCode).toBe(0);
    expect(repeated.calls.filter(c => c.includes("rev-parse --verify") && c.includes("^{commit}"))).toHaveLength(2);
    const denied = push(unreviewed);
    expect(denied.result.output.data?.["reminders"]).toMatchObject([{ code: "UNREVIEWED_HEAD", headSha: base1 }]);
    const mixed = push([approved, unreviewed].join("\n"));
    expect(mixed.result.exitCode).toBe(denied.result.exitCode);
    expect(mixed.result.output.data?.["reminders"]).toEqual(denied.result.output.data?.["reminders"]);
    expect(mixed.calls.filter(c => c.includes(base0 + "^{commit}"))).toEqual(denied.calls.filter(c => c.includes(base0 + "^{commit}")));

    const mb = record(() => gitIndex.getMergeBase(cloneDir, "main", "HEAD"));
    expect(mb.result).toBe(base0);
    expect(mb.calls).toHaveLength(1);

    runRealGit(cloneDir, ["tag", "main", base0]);
    const mbTag = record(() => gitIndex.getMergeBase(cloneDir, "main", "HEAD"));
    expect(mbTag.result).toBe(base0);
    expect(mbTag.calls).toHaveLength(2);
    runRealGit(cloneDir, ["tag", "-d", "main"]);

    runRealGit(cloneDir, ["checkout", "feat/rebased"]);
    const reb = record(() => evaluateLocalReviewGate({ repoRoot: cloneDir, event: "push", v1DbPath: dbPath, env }));
    expect(reb.result.reason).toBe("clean_sync_carry_forward");
    expect(reb.result.headSha).toBe(featRebased);
    expect(reb.calls.some((c) => c.startsWith("--no-optional-locks diff --no-renames --no-ext-diff --raw --numstat -z"))).toBe(true);
    expect(reb.calls.some((c) => c.includes("diff --no-renames --no-ext-diff -z --numstat"))).toBe(false);
  });
});
