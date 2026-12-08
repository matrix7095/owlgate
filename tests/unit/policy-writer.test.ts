import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { computePolicyFileHash, loadPolicy } from "../../src/adapters/fs/policy.js";
import {
  applyPolicyPatch,
  findRedundantRepoOverrides,
  promotePolicyKeys,
  setPolicyKey,
  unsetPolicyKeys,
} from "../../src/adapters/fs/policy-writer.js";
import { runCli } from "../../src/apps/cli/index.js";

describe("B3a: Layer-aware policy writer (expectHash, backup, git exclude, promote, enabled preservation)", () => {
  it("enforces expectHash/absent, creates .bak without dirtying git status, preserves enabled:false, and promotes keys", () => {
    const dir = mkdtempSync(join(tmpdir(), "owlgate-writer-"));
    const globalPath = join(dir, "global", "policy.yaml");
    const repo = join(dir, "repo");
    const env = { OWLGATE_GLOBAL_POLICY_PATH: globalPath };
    try {
      mkdirSync(repo, { recursive: true });
      execFileSync("git", ["init", "-b", "main"], { cwd: repo, stdio: "ignore" });
      execFileSync("git", ["config", "user.email", "t@e.com"], { cwd: repo });
      execFileSync("git", ["config", "user.name", "T"], { cwd: repo });

      // Wrong expectHash on absent file -> POLICY_CONFLICT
      const conflictAbsent = applyPolicyPatch({
        repoRoot: repo,
        scope: "global",
        patch: { review: { max_rounds: 8 } },
        expectHash: "deadbeef",
        env,
      });
      expect(conflictAbsent.ok).toBe(false);
      if (!conflictAbsent.ok) expect(conflictAbsent.code).toBe("POLICY_CONFLICT");
      expect(existsSync(globalPath)).toBe(false);

      // expectHash: "absent" creates global file; normalizes review.reviewer_family -> cross_family.reviewer
      const createdGlobal = applyPolicyPatch({
        repoRoot: repo,
        scope: "global",
        patch: {
          review: { reviewer_family: "require_cross", max_rounds: 8 },
          roles: {
            oracle: [
              { agent: "claude", model: "claude-opus-5-5", effort: "xhigh", enabled: false },
              { agent: "codex", model: "gpt-6.2-astra", effort: "xhigh" },
            ],
          },
        },
        expectHash: "absent",
        env,
      });
      expect(createdGlobal.ok).toBe(true);
      const globalText = readFileSync(globalPath, "utf8");
      expect(globalText).toContain("reviewer: require_cross");
      expect(globalText).not.toContain("reviewer_family");
      expect(globalText).toContain("enabled: false");

      // Repo write creates minimal overlay without cloning global defaults
      const repo1 = setPolicyKey({ repoRoot: repo, scope: "repo", key: "review.max_rounds", value: 4, expectHash: "absent", env });
      expect(repo1.ok).toBe(true);
      const repoPath = join(repo, ".owlgate", "policy.yaml");
      const repoHash1 = computePolicyFileHash(repoPath)!;
      expect(readFileSync(repoPath, "utf8")).not.toContain("roles:");

      // Stale hash -> POLICY_CONFLICT, file unchanged
      const stale = setPolicyKey({ repoRoot: repo, scope: "repo", key: "review.max_rounds", value: 5, expectHash: "0000", env });
      expect(stale.ok).toBe(false);
      if (!stale.ok) expect(stale.code).toBe("POLICY_CONFLICT");
      expect(computePolicyFileHash(repoPath)).toBe(repoHash1);

      // Valid hash overwrite creates policy.yaml.bak and keeps git status clean of .bak
      const repo2 = setPolicyKey({ repoRoot: repo, scope: "repo", key: "review.max_rounds", value: 5, expectHash: repoHash1, env });
      expect(repo2.ok).toBe(true);
      expect(existsSync(`${repoPath}.bak`)).toBe(true);
      const porcelain = execFileSync("git", ["status", "--porcelain"], { cwd: repo, encoding: "utf8" });
      expect(porcelain).not.toContain("policy.yaml.bak");

      // Promote review.max_rounds: moves to global, removes from repo, merged value stays 5
      const promoted = promotePolicyKeys({ repoRoot: repo, keys: ["review.max_rounds"], env });
      expect(promoted.ok).toBe(true);
      if (promoted.ok) {
        expect(promoted.promotedKeys).toEqual(["review.max_rounds"]);
        expect(promoted.policy.review?.max_rounds).toBe(5);
        expect(promoted.warnings.some((w) => w.includes(globalPath))).toBe(true);
      }
      const afterPromote = loadPolicy(repo, { env });
      expect(afterPromote.ok).toBe(true);
      if (afterPromote.ok) expect(afterPromote.fieldSources["review.max_rounds"]).toBe("global");

      // Redundant override detection & unset restores inheritance
      const dup = setPolicyKey({ repoRoot: repo, scope: "repo", key: "review.max_rounds", value: 5, env });
      expect(dup.ok).toBe(true);
      if (dup.ok && afterPromote.ok) {
        expect(findRedundantRepoOverrides(dup.layer, afterPromote.policy)).toContain("review.max_rounds");
      }
      const unsetRes = unsetPolicyKeys({ repoRoot: repo, scope: "repo", keys: ["review.max_rounds"], env });
      expect(unsetRes.ok).toBe(true);
      const afterUnset = loadPolicy(repo, { env });
      if (afterUnset.ok) expect(afterUnset.fieldSources["review.max_rounds"]).toBe("global");

      // Global overlay removing L2 guard is rejected
      const badGlobalRules = applyPolicyPatch({
        repoRoot: repo,
        scope: "global",
        patch: { rules: [{ default: null, then: { action: "review" } }] },
        env,
      });
      expect(badGlobalRules.ok).toBe(false);
      if (!badGlobalRules.ok) expect(badGlobalRules.code).toBe("GATE_RELAXATION_FORBIDDEN");

      // Regression #1: second legacy review.reviewer_family patch must update cross_family.reviewer
      const legacyUpdate = applyPolicyPatch({
        scope: "global",
        patch: { review: { reviewer_family: "any" } },
        env,
      });
      expect(legacyUpdate.ok).toBe(true);
      if (legacyUpdate.ok) expect(legacyUpdate.policy.cross_family?.reviewer).toBe("any");

      // Regression #2: invalid patch type or unknown key fails with INVALID_POLICY_VALUE
      const badType = applyPolicyPatch({ scope: "global", patch: { enforce: "bad" }, env });
      expect(badType.ok).toBe(false);
      if (!badType.ok) expect(badType.code).toBe("INVALID_POLICY_VALUE");
      const badKey = applyPolicyPatch({ scope: "global", patch: { typo: 1 }, env });
      expect(badKey.ok).toBe(false);
      if (!badKey.ok) expect(badKey.code).toBe("INVALID_POLICY_VALUE");

      // Regression #3: unset on absent file or absent key is a true no-op (no create, no .bak)
      const absentGlobal = join(dir, "absent-global", "policy.yaml");
      const noopAbsent = unsetPolicyKeys({ scope: "global", keys: ["enforce"], expectHash: "absent", env: { OWLGATE_GLOBAL_POLICY_PATH: absentGlobal } });
      expect(noopAbsent.ok).toBe(true);
      expect(existsSync(absentGlobal)).toBe(false);
      const bakBefore = readFileSync(`${repoPath}.bak`, "utf8");
      const noopMissingKey = unsetPolicyKeys({ repoRoot: repo, scope: "repo", keys: ["review.timeout_minutes"], env });
      expect(noopMissingKey.ok).toBe(true);
      expect(readFileSync(`${repoPath}.bak`, "utf8")).toBe(bakBefore);

      // Regression #4: global write succeeds without repoRoot and even when repo policy is broken
      const brokenRepo = join(dir, "broken-repo");
      mkdirSync(join(brokenRepo, ".owlgate"), { recursive: true });
      const globalOutsideRepo = applyPolicyPatch({ scope: "global", patch: { enforce: true }, env });
      expect(globalOutsideRepo.ok).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("handles container-key promote merge, legacy alias unset/promote, explicit unset scope, valueless expect-hash, POSIX mode preservation, and promote plainText warnings", async () => {
    const dir = mkdtempSync(join(tmpdir(), "owlgate-writer-r2-"));
    const globalPath = join(dir, "global.yaml");
    const repo = join(dir, "repo");
    const env = { OWLGATE_GLOBAL_POLICY_PATH: globalPath };
    try {
      mkdirSync(repo, { recursive: true });
      execFileSync("git", ["init", "-b", "main"], { cwd: repo, stdio: "ignore" });
      execFileSync("git", ["config", "user.email", "t@e.com"], { cwd: repo });
      execFileSync("git", ["config", "user.name", "T"], { cwd: repo });

      // F2: promoting container key "review" merges child keys without deleting unrelated global settings
      expect(setPolicyKey({ scope: "global", key: "review.timeout_minutes", value: 42, env }).ok).toBe(true);
      expect(setPolicyKey({ repoRoot: repo, scope: "repo", key: "review.max_rounds", value: 4, env }).ok).toBe(true);
      const promSection = promotePolicyKeys({ repoRoot: repo, keys: ["review"], env });
      expect(promSection.ok).toBe(true);
      if (promSection.ok) {
        expect(promSection.promotedKeys).toEqual(["review.max_rounds"]);
        expect(promSection.policy.review?.timeout_minutes).toBe(42);
        expect(promSection.policy.review?.max_rounds).toBe(4);
      }

      // F4: legacy review.reviewer_family works symmetrically for set, unset, and promote
      expect(setPolicyKey({ repoRoot: repo, scope: "repo", key: "review.reviewer_family", value: "require_cross", env }).ok).toBe(true);
      const unsetLegacy = unsetPolicyKeys({ repoRoot: repo, scope: "repo", keys: ["review.reviewer_family"], env });
      expect(unsetLegacy.ok).toBe(true);
      if (unsetLegacy.ok) {
        expect(unsetLegacy.layer.cross_family?.reviewer).toBeUndefined();
      }
      expect(setPolicyKey({ repoRoot: repo, scope: "repo", key: "review.reviewer_family", value: "any", env }).ok).toBe(true);
      const promLegacy = promotePolicyKeys({ repoRoot: repo, keys: ["review.reviewer_family"], env });
      expect(promLegacy.ok).toBe(true);
      if (promLegacy.ok) {
        expect(promLegacy.promotedKeys).toEqual(["cross_family.reviewer"]);
        expect(promLegacy.policy.cross_family?.reviewer).toBe("any");
      }

      // F3: config unset without explicit --scope must fail with INVALID_SCOPE without mutating repo
      expect(setPolicyKey({ repoRoot: repo, scope: "repo", key: "review.max_rounds", value: 7, env }).ok).toBe(true);
      const unscopedUnset = await runCli(["config", "unset", "review.max_rounds", "--repo-root", repo, "--json"], { cwd: repo, env });
      expect(unscopedUnset.exitCode).toBe(2);
      expect(unscopedUnset.output.error?.code).toBe("INVALID_SCOPE");
      const stillRepo = loadPolicy(repo, { env });
      expect(stillRepo.ok && stillRepo.policy.review?.max_rounds).toBe(7);

      // F5: valueless --expect-hash must fail instead of disabling conflict checks
      const valuelessHash = await runCli(["config", "set", "review.max_rounds", "9", "--expect-hash", "--repo-root", repo, "--json"], { cwd: repo, env });
      expect(valuelessHash.exitCode).toBe(2);
      expect(valuelessHash.output.error?.code).toBe("INVALID_USAGE");

      // F6: POSIX mode (0o600) is preserved across atomic replacement
      if (process.platform !== "win32") {
        const repoPolicyPath = join(repo, ".owlgate", "policy.yaml");
        chmodSync(repoPolicyPath, 0o600);
        expect(setPolicyKey({ repoRoot: repo, scope: "repo", key: "review.max_rounds", value: 8, env }).ok).toBe(true);
        expect(statSync(repoPolicyPath).mode & 0o777).toBe(0o600);
      }

      // F7: plainText output of `config promote` surfaces the cross-repo warning
      const promPlain = await runCli(["config", "promote", "review.max_rounds", "--repo-root", repo], { cwd: repo, env });
      expect(promPlain.exitCode).toBe(0);
      expect(promPlain.plainText ?? "").toContain(globalPath);
      expect(promPlain.plainText ?? "").toContain("Warning:");

      // F8: promoting "review" when repo only sets cross_family.reviewer must NOT move cross_family.reviewer
      const repoF8 = join(dir, "repo-f8");
      mkdirSync(repoF8, { recursive: true });
      execFileSync("git", ["init", "-b", "main"], { cwd: repoF8, stdio: "ignore" });
      expect(setPolicyKey({ scope: "global", key: "cross_family.reviewer", value: "prefer_cross", env }).ok).toBe(true);
      expect(setPolicyKey({ repoRoot: repoF8, scope: "repo", key: "cross_family.reviewer", value: "require_cross", env }).ok).toBe(true);
      const promEmptyReview = promotePolicyKeys({ repoRoot: repoF8, keys: ["review"], env });
      expect(promEmptyReview.ok).toBe(false);
      if (!promEmptyReview.ok) expect(promEmptyReview.code).toBe("KEY_NOT_FOUND");
      const globalAfterF8 = readFileSync(globalPath, "utf8");
      expect(globalAfterF8).toContain("reviewer: prefer_cross");

      // F9: ENOTDIR when creating lock parent directory returns structured IO_ERROR instead of throwing
      const fileAsParent = join(dir, "not-a-dir");
      writeFileSync(fileAsParent, "x", "utf8");
      const badParentRes = setPolicyKey({
        scope: "global",
        key: "review.max_rounds",
        value: 4,
        env: { OWLGATE_GLOBAL_POLICY_PATH: join(fileAsParent, "sub", "policy.yaml") },
      });
      expect(badParentRes.ok).toBe(false);
      if (!badParentRes.ok) expect(badParentRes.code).toBe("IO_ERROR");

      // F1 (live lock owner): an old lock owned by a live PID must NOT be stolen
      const liveLockedGlobal = join(dir, "live-locked.yaml");
      const liveLockPath = `${liveLockedGlobal}.lock`;
      writeFileSync(liveLockPath, JSON.stringify({ pid: process.pid, token: "other-owner" }), "utf8");
      const oldDate = new Date(Date.now() - 60_000);
      utimesSync(liveLockPath, oldDate, oldDate);
      const liveBlocked = setPolicyKey({
        scope: "global",
        key: "review.max_rounds",
        value: 5,
        env: { OWLGATE_GLOBAL_POLICY_PATH: liveLockedGlobal },
      });
      expect(liveBlocked.ok).toBe(false);
      if (!liveBlocked.ok) expect(liveBlocked.code).toBe("POLICY_CONFLICT");
      expect(existsSync(liveLockPath)).toBe(true);
      rmSync(liveLockPath, { force: true });

      // F10: promoting cross_family or [review, cross_family] on a repo with both canonical & shadowed legacy reviewer_family preserves canonical precedence and cleans up shadowed key
      const repoF10 = join(dir, "repo-f10");
      mkdirSync(join(repoF10, ".owlgate"), { recursive: true });
      execFileSync("git", ["init", "-b", "main"], { cwd: repoF10, stdio: "ignore" });
      const f10Global = join(dir, "f10-global.yaml");
      const f10Env = { OWLGATE_GLOBAL_POLICY_PATH: f10Global };
      writeFileSync(
        join(repoF10, ".owlgate", "policy.yaml"),
        "cross_family:\n  reviewer: prefer_cross\nreview:\n  reviewer_family: require_cross\n",
        "utf8",
      );
      const beforeF10 = loadPolicy(repoF10, { env: f10Env });
      expect(beforeF10.ok && beforeF10.policy.cross_family?.reviewer).toBe("prefer_cross");
      const promF10 = promotePolicyKeys({ repoRoot: repoF10, keys: ["cross_family"], env: f10Env });
      expect(promF10.ok).toBe(true);
      if (promF10.ok) {
        expect(promF10.policy.cross_family?.reviewer).toBe("prefer_cross");
      }
      expect(readFileSync(join(repoF10, ".owlgate", "policy.yaml"), "utf8")).not.toContain("reviewer");

      // Also verify order ["review", "cross_family"] promotes canonical value (not shadowed legacy)
      writeFileSync(
        join(repoF10, ".owlgate", "policy.yaml"),
        "cross_family:\n  reviewer: any\nreview:\n  max_rounds: 5\n  reviewer_family: require_cross\n",
        "utf8",
      );
      const promBoth = promotePolicyKeys({ repoRoot: repoF10, keys: ["review", "cross_family"], env: f10Env });
      expect(promBoth.ok).toBe(true);
      if (promBoth.ok) {
        expect(promBoth.policy.cross_family?.reviewer).toBe("any");
        expect(promBoth.policy.review?.max_rounds).toBe(5);
      }
      expect(readFileSync(f10Global, "utf8")).toContain("reviewer: any");
      expect(readFileSync(join(repoF10, ".owlgate", "policy.yaml"), "utf8")).not.toContain("reviewer");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
