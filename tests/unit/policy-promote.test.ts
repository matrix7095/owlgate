import { mkdirSync, rmdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { computePolicyFileHash } from "../../src/adapters/fs/policy.js";
import { runCli } from "../../src/apps/cli/index.js";
import { toCliResult } from "../../src/apps/plugin/hosts/cli-result.js";
import { promoteLocalPolicyKeys } from "../../src/apps/plugin/policy/scoped.js";
import { createGitRepoTemplate } from "../helpers/git-template.js";
import { promoteRemotePolicyKeys } from "../helpers/paired-host.js";

const key = "review.max_rounds";

function fixture() {
  const a = createGitRepoTemplate({ files: { ".owlgate/policy.yaml": "version: 1\nreview: { max_rounds: 6 }\n" } });
  const b = createGitRepoTemplate();
  const globalPath = join(a.dir, ".git", "global.yaml"), repoPath = join(a.dir, ".owlgate", "policy.yaml");
  writeFileSync(globalPath, "version: 1\nreview:\n  max_rounds: 3\n");
  const context = (cwd: string) => ({
    cwd, v1DbPath: join(cwd, ".git", "state.sqlite"),
    env: { HOME: cwd, XDG_CONFIG_HOME: join(cwd, ".config"), OWLGATE_GLOBAL_POLICY_PATH: globalPath },
  });
  const cli = (args: readonly string[], cwd = a.dir) => runCli([...args, "--json"], context(cwd));

  async function inspect(sourceA: "repo" | "global", valueB: number) {
    const global = computePolicyFileHash(globalPath), repo = computePolicyFileHash(repoPath);
    if (!global || !repo) throw new Error("Expected both policy files to be readable");
    for (const [cwd, value, source] of [[a.dir, 6, sourceA], [b.dir, valueB, "global"]] as const) {
      const shown = await cli(["config", "show"], cwd);
      expect(shown).toMatchObject({ exitCode: 0, output: { ok: true, data: {
        policy: { review: { max_rounds: value } }, fieldSources: { [key]: source },
        layers: { global: globalPath, ...(cwd === a.dir ? { repo: repoPath } : {}) },
        hashes: { global, repo: cwd === a.dir ? repo : null },
      } } });
    }
    return { global, repo, repoPath };
  }

  return {
    repoRoot: a.dir, globalPath, repoPath, env: context(a.dir).env, inspect, cli,
    promote: ({ global, repo }: { global: string; repo: string }) => cli([
      "config", "promote", key, "--expect-global-hash", global, "--expect-repo-hash", repo, "--expect-repo-path", repoPath,
    ]),
    cleanup: () => { b.cleanup(); a.cleanup(); },
  };
}

describe("config promote write failures", () => {
  it("reports committed layers and requires fresh hashes to finish after a repo failure", async () => {
    const { inspect, promote, cli, globalPath, repoPath, cleanup } = fixture();
    try {
      const original = await inspect("repo", 3);
      mkdirSync(`${globalPath}.bak`);
      const first = await promote(original);
      expect(first).toMatchObject({ exitCode: 2, output: { ok: false, error: {
        code: "IO_ERROR", message: expect.stringContaining(`Failed to write ${globalPath}`),
        details: { failedStage: "global_write", written: "none", globalPath, repoPath },
      } } });
      expect(first.output.error?.details).not.toHaveProperty("globalHash");
      expect(first.output.error?.details).not.toHaveProperty("repoHash");
      expect(await inspect("repo", 3)).toEqual(original);
      rmdirSync(`${globalPath}.bak`);

      mkdirSync(`${repoPath}.bak`);
      const partial = await promote(original);
      const current = await inspect("repo", 6);
      expect(current.global).not.toBe(original.global);
      expect(current.global).not.toBe(current.repo);
      expect(current.repo).toBe(original.repo);
      expect(partial).toMatchObject({ exitCode: 2, output: { ok: false, error: {
        code: "IO_ERROR", message: expect.stringContaining(`Failed to write ${repoPath}`),
        next_command: "owlgate config show --json",
        details: { failedStage: "repo_write", written: "global", globalPath, repoPath, globalHash: current.global },
      } } });
      expect(partial.output.error?.details).not.toHaveProperty("repoHash");
      expect(partial.output.error?.message).toContain(`${repoPath}.bak`);
      expect(partial.output.data).toBeUndefined();
      rmdirSync(`${repoPath}.bak`);

      const stale = await promote(original);
      expect(stale).toMatchObject({ exitCode: 2, output: { ok: false, error: { code: "POLICY_CONFLICT" } } });
      expect(stale.output.error?.details).toBeUndefined();
      const fresh = await inspect("repo", 6);
      expect(fresh).toEqual(current);
      const defaults = await cli(["config", "show", "--scope", "global"]);
      expect(defaults.output.data).toMatchObject({
        path: globalPath, hash: fresh.global, effective: { ok: true }, layer: { review: { max_rounds: 6 } },
      });
      const recovered = await promote(fresh);
      const after = await inspect("global", 6);
      expect(after.repo).not.toBe(original.repo);
      expect(after.global).toBe(current.global);
      expect(recovered).toMatchObject({ exitCode: 0, output: { ok: true, data: {
        promoted: true, promotedKeys: [key], globalPath, repoPath, globalHash: after.global, repoHash: after.repo,
      } } });
    } finally { cleanup(); }
  });

  it("reports a global replacement even when reading the resulting policy fails", async () => {
    const { inspect, promote, repoRoot, globalPath, repoPath, cleanup } = fixture();
    try {
      const original = await inspect("repo", 3);
      writeFileSync(join(repoRoot, "package.json"), JSON.stringify({ name: "owlgate" }));
      mkdirSync(join(repoRoot, "policy"));
      const defaults = join(repoRoot, "policy", "default.yaml");
      writeFileSync(defaults, "version: [invalid\n");
      const failed = await promote(original);
      const globalHash = computePolicyFileHash(globalPath);
      expect(globalHash).not.toBe(original.global);
      expect(computePolicyFileHash(repoPath)).toBe(original.repo);
      expect(failed).toMatchObject({ exitCode: 2, output: { ok: false, error: {
        code: "POLICY_CONFIG_ERROR", message: expect.stringContaining(defaults),
        details: { failedStage: "global_readback", written: "global", globalHash },
      } } });
    } finally { cleanup(); }
  });

  it.each(["local", "paired"])("preserves the original cause and recovery through the %s panel adapter", async (host) => {
    const { inspect, repoRoot, repoPath, env, cli, cleanup } = fixture();
    try {
      const seen = await inspect("repo", 3);
      mkdirSync(`${repoPath}.bak`);
      const result = host === "local"
        ? promoteLocalPolicyKeys({ repoRoot, keys: [key], env, expectRepoHash: seen.repo, expectGlobalHash: seen.global, expectRepoPath: repoPath })
        : await promoteRemotePolicyKeys("example", repoRoot, [key], seen, {
          runRemote: async (_, args) => {
            const { output, exitCode } = await cli(args);
            return toCliResult({ ok: true, exitCode, jsonText: JSON.stringify(output) });
          },
        });
      if (result.ok) throw new Error("Expected the repository backup to fail");
      expect(result.conflict).not.toBe(true);
      expect(result.error).toContain("Only the global policy was written");
      expect(result.error).toContain(`Failed to write ${repoPath}`);
      expect(result.error).toContain("owlgate config show --json");
      expect(result.error).toContain("owlgate config show --scope global --json");
      await inspect("repo", 6);
    } finally { cleanup(); }
  });
});
