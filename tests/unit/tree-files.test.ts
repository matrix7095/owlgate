import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { readGitFileAtRef } from "../../src/adapters/git/index.js";
import { resolvePolicyForRef } from "../../src/usecases/evidence/policy-at-ref.js";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

it("does not take a commit that Git cannot read for one without a policy", () => {
  const repo = mkdtempSync(join(tmpdir(), "owlgate-tree-")), git = (...args: string[]) => execFileSync("git", args, { cwd: repo, encoding: "utf8" }).trim();
  dirs.push(repo);
  git("init", "-q", "-b", "main");
  mkdirSync(join(repo, "docs"));
  writeFileSync(join(repo, "docs", "a.md"), "a\n");
  git("add", ".");
  git("-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", "commit", "-q", "-m", "base");
  const head = git("rev-parse", "HEAD"), options = { globalPolicyPath: join(repo, "none.yaml") }, tree = git("rev-parse", "HEAD^{tree}");
  expect(readGitFileAtRef(repo, head, ".owlgate/policy.yaml").status).toBe("absent");
  expect(resolvePolicyForRef(repo, head, options).ok).toBe(true);
  rmSync(join(repo, ".git", "objects", tree.slice(0, 2), tree.slice(2)), { force: true });
  expect(readGitFileAtRef(repo, head, ".owlgate/policy.yaml").status).toBe("broken");
  expect(resolvePolicyForRef(repo, head, options)).toMatchObject({ ok: false, error: expect.stringContaining("Invalid policy at") });
});
