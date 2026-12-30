import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { evaluateGlobalLayer, loadGlobalPolicy, parseOverlayRaw } from "../../src/adapters/fs/policy.js";
import { runCli, type CliExecutionResult } from "../../src/apps/cli/index.js";
import { toCliResult } from "../../src/apps/plugin/hosts/cli-result.js";
import type { RemoteHostOps } from "../../src/apps/plugin/hosts/paired/access.js";
import { readGlobalPolicyReply } from "../../src/apps/plugin/hosts/paired/policy.js";
import { loadLocalScopedPolicy } from "../../src/apps/plugin/policy/scoped.js";
import { PANEL_STATUS_ARGS } from "../../src/kernel/panel-status.js";
import { describePolicy } from "../../src/usecases/config.js";
import { createGitRepoTemplate } from "../helpers/git-template.js";
import { buildPairedEnvSnapshot, loadRemoteScopedPolicy } from "../helpers/paired-host.js";

const valid = "review: { max_rounds: 8 }\n";
const incomplete = { rules: [{ default: null, then: { action: "review" } }] };
const missingGuard = JSON.stringify(incomplete);
const malformed = "review: [\n";

describe("paired global policy", () => {
  it.each([
    ["missing", null, null, "default", "default"],
    ["valid", valid, null, "global", "global"],
    ["valid global rules", JSON.stringify({ rules: [{ when: { risk: "L2" }, then: { action: "human" } }, ...incomplete.rules] }), null, "global", "global"],
    ["missing the L2 rule", missingGuard, null, "error", "error"],
    ["invalid YAML", malformed, null, "error", "error"],
    ["invalid repository only", valid, malformed, "global", "error"],
    ["repository override", valid, "review: { max_rounds: 10 }\n", "global", "repo"],
  ] as const)("matches the host on direct and snapshot reads with %s", async (_, global, repo, source, project) => {
    const { dir, cleanup } = createGitRepoTemplate({ files: repo ? { ".owlgate/policy.yaml": repo } : { "file.txt": "example" } });
    try {
      const path = join(dir, ".git", "global.yaml"), env = { HOME: dir, OWLGATE_GLOBAL_POLICY_PATH: path };
      if (global !== null) writeFileSync(path, global);
      const ctx = { cwd: dir, env, v1DbPath: join(dir, ".git", "state.sqlite") };
      const calls: string[][] = [], replies: CliExecutionResult[] = [];
      const ops: RemoteHostOps = {
        listRepos: async () => [{ path: dir, name: "example" }],
        runRemote: async (_name, args) => {
          const result = await runCli([...args, "--json"], ctx);
          calls.push([...args]);
          replies.push(result);
          return toCliResult({ ok: true, exitCode: result.exitCode, jsonText: JSON.stringify(result.output) });
        },
      };
      const local = loadLocalScopedPolicy("global", dir, { env });
      const direct = await loadRemoteScopedPolicy("example", "global", dir, ops);
      const snapshot = await buildPairedEnvSnapshot("example", { hostId: "env:example", hosts: [], repoRoot: dir, ops });
      expect(calls).toEqual([["config", "show", "--scope", "global"], [...PANEL_STATUS_ARGS, "--repo-root", dir]]);
      expect(snapshot.hostError).toBeNull();
      expect(snapshot.policy.source).toBe(project);
      if (project === "repo") expect(snapshot.policy.review.max_rounds).toBe(10);
      expect(local.source).toBe(source);
      expect([direct.policy.source, snapshot.globalPolicy?.source]).toEqual([source, source]);
      expect(direct.ok).toBe(source !== "error");
      for (const policy of [direct.policy, snapshot.globalPolicy]) {
        expect(policy).toMatchObject({ ...local, validationSource: "host" });
        if (source === "error") expect(policy?.hashes).toEqual({ global: expect.any(String), repo: null });
      }
      const [raw, status] = replies;
      expect(raw?.exitCode).toBe(global === malformed ? 2 : 0);
      expect(status?.output.data?.["globalPolicy"]).toMatchObject({ ok: source !== "error", scope: "global", path });
      if (global === missingGuard) {
        expect(raw?.output).toMatchObject({ ok: true, data: { scope: "global", path, exists: true, layer: incomplete, ok: false, error: local.error } });
        expect(status?.output.data?.["globalPolicy"]).toMatchObject({ layer: incomplete, error: local.error, effective: { ok: false, source: "global", error: local.error } });
        const inspected = await runCli(["config", "show", "--scope", "global"], ctx);
        expect(inspected.plainText).toContain("action: review");
        const effective = await runCli(["config", "show", "--scope", "effective", "--json"], ctx);
        expect(effective).toMatchObject({ exitCode: 2, output: { error: { code: "POLICY_CONFIG_ERROR", message: expect.stringContaining("INV-18") } } });
      }
    } finally { cleanup(); }
  });

  const legacy = { scope: "global", path: "/example/policy.yaml", exists: true, hash: "old", layer: { review: { max_rounds: 8 } } };
  it("rejects a checked result contradicting an explicit override even when the hashes and origins match", () => {
    const parsed = parseOverlayRaw(valid, legacy.path, "global");
    if (!parsed.ok) throw new Error(parsed.err.error);
    const effective = describePolicy(evaluateGlobalLayer({ path: legacy.path, parsed }));
    if (!effective.ok) throw new Error(effective.error);
    const raw = { ...legacy, hash: parsed.sha256, effective };
    expect(readGlobalPolicyReply(raw)).toMatchObject({ source: "global", validationSource: "host", review: { max_rounds: 8 } });
    const policy = { ...effective.policy, review: { ...effective.policy.review, max_rounds: 10 } };
    expect(readGlobalPolicyReply({ ...raw, effective: { ...effective, policy } })).toMatchObject({ source: "error", rules: [] });
  });

  it("uses the host's defaults and rejects repository or mismatched evidence", () => {
    const base = loadGlobalPolicy({ ignoreGlobal: true });
    if (!base.ok) throw new Error(base.error);
    const path = "/example/host/default.yaml", raw = JSON.stringify({ ...base.policy, review: { max_rounds: 11 } });
    const effective = describePolicy(loadGlobalPolicy({ ignoreGlobal: true, defaultPolicyOverride: { path, raw } }));
    const absent = { ...legacy, exists: false, hash: null, layer: {} };
    expect(readGlobalPolicyReply({ ...absent, effective })).toMatchObject({ validationSource: "host", path, source: "default", review: { max_rounds: 11 } });
    for (const fields of [{ source: "repo" }, { layers: { repo: "/repo/policy.yaml" } }, { fieldSources: { rules: "repo" } }, { hashes: { global: "stale", repo: null } }]) {
      expect(readGlobalPolicyReply({ ...absent, effective: { ...effective, ...fields } })).toMatchObject({ source: "error", rules: [] });
    }
  });

  it("checks old layers against local defaults and identifies the validator", () => {
    expect(readGlobalPolicyReply(legacy)).toMatchObject({ source: "global", validationSource: "local", review: { max_rounds: 8 }, hashes: { global: "old", repo: null } });
    expect(readGlobalPolicyReply({ ...legacy, exists: false, hash: null, layer: {} })).toMatchObject({ source: "default", validationSource: "local" });
    expect(readGlobalPolicyReply({ ...legacy, layer: incomplete })).toMatchObject({ source: "error", error: expect.stringContaining("INV-18"), rules: [], hashes: { global: "old", repo: null } });
    expect(readGlobalPolicyReply({ ...legacy, scope: "effective" })).toBeNull();
  });

  it("never replaces an unverified or rejected host result with a plausible overlay", () => {
    for (const fields of [{ layer: null }, { layer: { review: { max_rounds: -1 } } }, { exists: false }, { hashes: { global: "stale" } }, { effective: null }, { effective: { ok: true, source: "repo" } }]) {
      expect(readGlobalPolicyReply({ ...legacy, ...fields })).toMatchObject({ source: "error", rules: [] });
    }
    expect(readGlobalPolicyReply({ ...legacy, effective: { ok: false, error: "Rejected by host" } })).toMatchObject({ source: "error", error: "Rejected by host", rules: [] });
  });
});
