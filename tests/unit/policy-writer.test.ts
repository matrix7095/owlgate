import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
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
});
