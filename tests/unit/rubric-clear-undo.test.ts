import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PicomatchGlobMatcher } from "../../src/adapters/fs/l2-rules.js";
import { loadPolicy } from "../../src/adapters/fs/policy.js";
import { applyPolicyPatch, promotePolicyKeys, unsetPolicyKeys } from "../../src/adapters/fs/policy-writer.js";
import { SqliteV1Store } from "../../src/adapters/sqlite/store.js";
import { runCli } from "../../src/apps/cli/index.js";
import { readPolicyReply } from "../../src/apps/plugin/hosts/paired/policy.js";
import { applyPatchOptimistically } from "../../src/apps/plugin/panel/policy/optimistic.js";
import { globalAfter, mergeGlobalIntoRepoPolicy, repoAfter } from "../../src/apps/plugin/policy/after-change.js";
import { patchToRestore, unrestorableKeys } from "../../src/apps/plugin/policy/restore.js";
import { summarizeLoadedPolicy } from "../../src/apps/plugin/policy/scoped.js";
import type { PolicySummaryView } from "../../src/apps/plugin/views/policy.js";
import type { V1ActionResult, V1ConfigShowResponse } from "../../src/apps/plugin/views/replies.js";
import { createPluginWorker } from "../../src/apps/plugin/worker.js";
import type { RubricDocument } from "../../src/kernel/rubric-document.js";
import { resolveEffectiveRubrics } from "../../src/kernel/rubrics.js";
import { readStatus } from "../../src/usecases/status/status.js";

const RUBRIC_ID = "owlgate/reviewer-new-comments";
const RUBRIC_KEY = `rubrics.items.${RUBRIC_ID}`;
const glob = new PicomatchGlobMatcher();

const SAMPLE_DOC: RubricDocument = {
  id: RUBRIC_ID,
  namespace: "owlgate",
  version: 1,
  description: "Audit new comments",
  roles: ["reviewer"],
  stages: ["review"],
  paths: ["**/*.ts"],
  defaultEnforcement: "advisory",
  precheck: null,
  inspiredBy: null,
  estimatedTokens: 120,
  sourcePath: "policy/rubrics/reviewer-new-comments.md",
  body: "Audit newly added comments.",
};

function initRepo(dir: string, repoPolicyYaml?: string): void {
  mkdirSync(dir, { recursive: true });
  execFileSync("git", ["init", "-b", "main", "-q"], { cwd: dir });
  execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: dir });
  execFileSync("git", ["config", "user.name", "Test"], { cwd: dir });
  writeFileSync(join(dir, "README.md"), "# repo\n", "utf8");
  execFileSync("git", ["add", "README.md"], { cwd: dir });
  execFileSync("git", ["commit", "-q", "-m", "init"], { cwd: dir });
  if (repoPolicyYaml !== undefined) {
    mkdirSync(join(dir, ".owlgate"), { recursive: true });
    writeFileSync(join(dir, ".owlgate", "policy.yaml"), repoPolicyYaml, "utf8");
  }
}

function writeGlobal(path: string, yaml: string): void {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, yaml, "utf8");
}

function includedPaths(repoRoot: string, env: NodeJS.ProcessEnv, changedPaths: readonly string[]): boolean {
  const loaded = loadPolicy(repoRoot, { env });
  expect(loaded.ok).toBe(true);
  if (!loaded.ok) return false;
  const resolved = resolveEffectiveRubrics(
    { policy: loaded.policy, catalog: [SAMPLE_DOC], role: "reviewer", stage: "review", changedPaths },
    glob,
  );
  return resolved.active.some(({ doc }) => doc.id === RUBRIC_ID);
}

describe("rubric clear-overrides -> undo preserves explicit overrides vs global inheritance (Refs #405)", () => {
  it("distinguishes explicit same-value overrides from inherited subfields across file-backed clear->undo round-trips and subsequent global changes", () => {
    const tmp = mkdtempSync(join(tmpdir(), "owlgate-rubric-undo-"));
    try {
      const globalPath = join(tmp, "global", "policy.yaml");
      const env = { OWLGATE_GLOBAL_POLICY_PATH: globalPath };
      writeGlobal(globalPath, [
        "version: 1",
        "rubrics:",
        "  items:",
        `    ${RUBRIC_ID}:`,
        "      enforcement: blocking",
        '      paths: ["src/**"]',
        "",
      ].join("\n"));

      const repoA = join(tmp, "repo-a");
      const repoB = join(tmp, "repo-b");
      const repoC = join(tmp, "repo-c");
      const repoD = join(tmp, "repo-d");
      const repoE = join(tmp, "repo-e");
      const repoEmpty = join(tmp, "repo-empty");

      initRepo(repoA, `version: 1\nrubrics:\n  items:\n    ${RUBRIC_ID}:\n      enforcement: advisory\n      paths: ["src/**"]\n`);
      initRepo(repoB, `version: 1\nrubrics:\n  items:\n    ${RUBRIC_ID}:\n      enforcement: advisory\n`);
      initRepo(repoC, `version: 1\nrubrics:\n  items:\n    ${RUBRIC_ID}:\n      enforcement: blocking\n`);
      initRepo(repoD, `version: 1\nrubrics:\n  items:\n    ${RUBRIC_ID}:\n      paths: ["src/**"]\n`);
      initRepo(repoE, `version: 1\nrubrics:\n  items:\n    ${RUBRIC_ID}:\n      paths: ["lib/**"]\n`);
      initRepo(repoEmpty, `version: 1\nrubrics:\n  items:\n    ${RUBRIC_ID}: {}\n`);

      const roundTrip = (repo: string) => {
        const beforeLoaded = loadPolicy(repo, { env });
        expect(beforeLoaded.ok).toBe(true);
        const before = summarizeLoadedPolicy(beforeLoaded);
        expect(unrestorableKeys(before, [RUBRIC_KEY])).toEqual([]);
        const restorePatch = patchToRestore(before, [RUBRIC_KEY]);
        expect(restorePatch).not.toBeNull();
        expect(unsetPolicyKeys({ repoRoot: repo, scope: "repo", keys: [RUBRIC_KEY], env }).ok).toBe(true);
        expect(applyPolicyPatch({ repoRoot: repo, scope: "repo", patch: restorePatch as Record<string, unknown>, env }).ok).toBe(true);
        return restorePatch;
      };

      expect(roundTrip(repoA)).toEqual({ rubrics: { items: { [RUBRIC_ID]: { enforcement: "advisory", paths: ["src/**"] } } } });
      expect(roundTrip(repoB)).toEqual({ rubrics: { items: { [RUBRIC_ID]: { enforcement: "advisory" } } } });
      expect(roundTrip(repoC)).toEqual({ rubrics: { items: { [RUBRIC_ID]: { enforcement: "blocking" } } } });
      expect(roundTrip(repoD)).toEqual({ rubrics: { items: { [RUBRIC_ID]: { paths: ["src/**"] } } } });
      expect(roundTrip(repoE)).toEqual({ rubrics: { items: { [RUBRIC_ID]: { paths: ["lib/**"] } } } });

      const emptyBefore = summarizeLoadedPolicy(loadPolicy(repoEmpty, { env }));
      expect(unrestorableKeys(emptyBefore, [RUBRIC_KEY])).toEqual([RUBRIC_KEY]);
      expect(patchToRestore(emptyBefore, [RUBRIC_KEY])).toBeNull();

      expect(readFileSync(join(repoA, ".owlgate", "policy.yaml"), "utf8")).toContain("paths:");
      expect(readFileSync(join(repoB, ".owlgate", "policy.yaml"), "utf8")).not.toContain("paths:");
      expect(readFileSync(join(repoC, ".owlgate", "policy.yaml"), "utf8")).not.toContain("paths:");
      expect(readFileSync(join(repoD, ".owlgate", "policy.yaml"), "utf8")).not.toContain("enforcement:");
      expect(readFileSync(join(repoE, ".owlgate", "policy.yaml"), "utf8")).not.toContain("enforcement:");

      writeGlobal(globalPath, [
        "version: 1",
        "rubrics:",
        "  items:",
        `    ${RUBRIC_ID}:`,
        "      enforcement: off",
        '      paths: ["tests/**"]',
        "",
      ].join("\n"));

      const afterA = loadPolicy(repoA, { env });
      const afterB = loadPolicy(repoB, { env });
      const afterC = loadPolicy(repoC, { env });
      const afterD = loadPolicy(repoD, { env });
      const afterE = loadPolicy(repoE, { env });
      expect(afterA.ok && afterA.policy.rubrics?.items?.[RUBRIC_ID]).toEqual({ enforcement: "advisory", paths: ["src/**"] });
      expect(afterB.ok && afterB.policy.rubrics?.items?.[RUBRIC_ID]).toEqual({ enforcement: "advisory", paths: ["tests/**"] });
      expect(afterC.ok && afterC.policy.rubrics?.items?.[RUBRIC_ID]).toEqual({ enforcement: "blocking", paths: ["tests/**"] });
      expect(afterD.ok && afterD.policy.rubrics?.items?.[RUBRIC_ID]).toEqual({ enforcement: "off", paths: ["src/**"] });
      expect(afterE.ok && afterE.policy.rubrics?.items?.[RUBRIC_ID]).toEqual({ enforcement: "off", paths: ["lib/**"] });

      expect(includedPaths(repoA, env, ["src/app.ts"])).toBe(true);
      expect(includedPaths(repoA, env, ["tests/app.test.ts"])).toBe(false);
      expect(includedPaths(repoB, env, ["src/app.ts"])).toBe(false);
      expect(includedPaths(repoB, env, ["tests/app.test.ts"])).toBe(true);
      expect(includedPaths(repoC, env, ["tests/app.test.ts"])).toBe(true);
      expect(includedPaths(repoD, env, ["src/app.ts"])).toBe(false);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("handles repo-only rubric overrides when global has no entry for that rubric", () => {
    const tmp = mkdtempSync(join(tmpdir(), "owlgate-rubric-undo-noglobal-"));
    try {
      const globalPath = join(tmp, "global", "policy.yaml");
      const env = { OWLGATE_GLOBAL_POLICY_PATH: globalPath };
      const repo = join(tmp, "repo");
      initRepo(repo, `version: 1\nrubrics:\n  items:\n    ${RUBRIC_ID}:\n      enforcement: advisory\n`);

      const before = summarizeLoadedPolicy(loadPolicy(repo, { env }));
      expect(before.rubricFieldSources).toEqual({ [RUBRIC_ID]: { enforcement: "repo" } });
      expect(patchToRestore(before, [RUBRIC_KEY])).toEqual({ rubrics: { items: { [RUBRIC_ID]: { enforcement: "advisory" } } } });
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("threads rubricFieldSources through both config show and status responses into readPolicyReply, and fails closed for legacy remote payloads", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "owlgate-rubric-remote-read-"));
    try {
      const globalPath = join(tmp, "global", "policy.yaml");
      const emptyGlobalPath = join(tmp, "empty-global", "policy.yaml");
      const dbPath = join(tmp, "state", "owlgate.v1.sqlite");
      const repo = join(tmp, "repo");
      const plainRepo = join(tmp, "plain-repo");
      const env = { OWLGATE_GLOBAL_POLICY_PATH: globalPath };
      writeGlobal(globalPath, `version: 1\nrubrics:\n  items:\n    ${RUBRIC_ID}:\n      enforcement: blocking\n      paths: ["src/**"]\n`);
      initRepo(repo, `version: 1\nrubrics:\n  items:\n    ${RUBRIC_ID}:\n      enforcement: advisory\n`);
      initRepo(plainRepo);

      const cfgRes = await runCli(["config", "show", "--scope", "effective", "--repo-root", repo, "--json"], { cwd: repo, env });
      expect(cfgRes.exitCode).toBe(0);
      const fromConfigShow = readPolicyReply({ ok: true, ...cfgRes.output.data });
      expect(fromConfigShow?.rubricFieldSources).toEqual({ [RUBRIC_ID]: { enforcement: "repo", paths: "global" } });
      expect(patchToRestore(fromConfigShow!, [RUBRIC_KEY])).toEqual({ rubrics: { items: { [RUBRIC_ID]: { enforcement: "advisory" } } } });

      mkdirSync(join(tmp, "state"), { recursive: true });
      const store = new SqliteV1Store(dbPath);
      try {
        const status = readStatus(
          store,
          { dir: repo, includeAll: false, includePolicy: true, compact: false, isTextOnly: false, isForwarded: false },
          { cwd: repo, env },
        );
        expect(status.kind).toBe("status");
        if (status.kind === "status") {
          const fromStatus = readPolicyReply(status.policies?.effective);
          expect(fromStatus?.rubricFieldSources).toEqual({ [RUBRIC_ID]: { enforcement: "repo", paths: "global" } });
          expect(patchToRestore(fromStatus!, [RUBRIC_KEY])).toEqual({ rubrics: { items: { [RUBRIC_ID]: { enforcement: "advisory" } } } });
        }
      } finally {
        store.close();
      }

      const { rubricFieldSources: _omitted, ...legacyData } = cfgRes.output.data as Record<string, unknown>;
      const legacyParsed = readPolicyReply({ ok: true, ...legacyData });
      expect(legacyParsed?.rubricFieldSources).toBeUndefined();
      expect(unrestorableKeys(legacyParsed!, [RUBRIC_KEY])).toEqual([RUBRIC_KEY]);
      expect(patchToRestore(legacyParsed!, [RUBRIC_KEY])).toBeNull();

      const emptyCfg = await runCli(
        ["config", "show", "--scope", "effective", "--repo-root", plainRepo, "--json"],
        { cwd: plainRepo, env: { OWLGATE_GLOBAL_POLICY_PATH: emptyGlobalPath } },
      );
      expect(emptyCfg.exitCode).toBe(0);
      expect(readPolicyReply({ ok: true, ...emptyCfg.output.data })?.rubricFieldSources).toEqual({});
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("preserves rubricFieldSources across optimistic saves, repeated paired unset->undo round-trips, subfield promote, and mergeGlobalIntoRepoPolicy", () => {
    const tmp = mkdtempSync(join(tmpdir(), "owlgate-rubric-paired-flow-"));
    try {
      const globalPath = join(tmp, "global", "policy.yaml");
      const env = { OWLGATE_GLOBAL_POLICY_PATH: globalPath };
      writeGlobal(globalPath, `version: 1\nrubrics:\n  items:\n    ${RUBRIC_ID}:\n      enforcement: blocking\n      paths: ["src/**"]\n`);
      const repoA = join(tmp, "repo-a");
      const repoB = join(tmp, "repo-b");
      initRepo(repoA, `version: 1\nrubrics:\n  items:\n    ${RUBRIC_ID}:\n      enforcement: advisory\n      paths: ["src/**"]\n`);
      initRepo(repoB, `version: 1\nrubrics:\n  items:\n    ${RUBRIC_ID}:\n      enforcement: advisory\n`);

      const globalView = summarizeLoadedPolicy(loadPolicy(repoB, { env, repoPolicyOverride: null }));
      const repoAView = summarizeLoadedPolicy(loadPolicy(repoA, { env }));
      let currentB = summarizeLoadedPolicy(loadPolicy(repoB, { env }));

      for (let cycle = 0; cycle < 2; cycle += 1) {
        const undoPatch = patchToRestore(currentB, [RUBRIC_KEY])!;
        expect(undoPatch).toEqual({ rubrics: { items: { [RUBRIC_ID]: { enforcement: "advisory" } } } });

        const unsetRaw = unsetPolicyKeys({ repoRoot: repoB, scope: "repo", keys: [RUBRIC_KEY], env });
        expect(unsetRaw.ok).toBe(true);
        if (!unsetRaw.ok) return;
        const afterUnset = repoAfter(currentB, globalView, repoB, { kind: "unset", keys: [RUBRIC_KEY] }, { ok: true, hash: unsetRaw.hash, path: unsetRaw.path, policy: unsetRaw.policy })!;
        expect(afterUnset.rubricFieldSources).toEqual({ [RUBRIC_ID]: { enforcement: "global", paths: "global" } });

        const optimistic = applyPatchOptimistically(afterUnset, undoPatch, "repo");
        expect(optimistic.rubricFieldSources).toEqual({ [RUBRIC_ID]: { enforcement: "repo", paths: "global" } });

        const savedRaw = applyPolicyPatch({ repoRoot: repoB, scope: "repo", patch: undoPatch as Record<string, unknown>, env });
        expect(savedRaw.ok).toBe(true);
        if (!savedRaw.ok) return;
        currentB = repoAfter(afterUnset, globalView, repoB, { kind: "save", keys: [RUBRIC_KEY], patch: undoPatch }, { ok: true, hash: savedRaw.hash, path: savedRaw.path, policy: savedRaw.policy })!;
        expect(currentB.rubricFieldSources).toEqual({ [RUBRIC_ID]: { enforcement: "repo", paths: "global" } });
      }

      const unsafeRaw = applyPolicyPatch({ repoRoot: repoB, scope: "repo", patch: { rubrics: { items: { [RUBRIC_ID]: { enforcement: "advisory" } } } }, env });
      expect(unsafeRaw.ok).toBe(true);
      if (!unsafeRaw.ok) return;
      const unsafeSave = repoAfter(currentB, globalView, repoB, { kind: "save", keys: [RUBRIC_KEY] }, { ok: true, hash: unsafeRaw.hash, path: unsafeRaw.path, policy: unsafeRaw.policy })!;
      expect(unsafeSave.rubricFieldSources).toBeUndefined();

      const unsetNoBelowRaw = unsetPolicyKeys({ repoRoot: repoB, scope: "repo", keys: [RUBRIC_KEY], env });
      expect(unsetNoBelowRaw.ok).toBe(true);
      if (!unsetNoBelowRaw.ok) return;
      const afterUnsetNoBelow = repoAfter(currentB, undefined, repoB, { kind: "unset", keys: [RUBRIC_KEY] }, { ok: true, hash: unsetNoBelowRaw.hash, path: unsetNoBelowRaw.path, policy: unsetNoBelowRaw.policy })!;
      expect(afterUnsetNoBelow.rubricFieldSources).toEqual({ [RUBRIC_ID]: { enforcement: "global", paths: "global" } });

      const globalPatch = { rubrics: { items: { [RUBRIC_ID]: { paths: ["tests/**"] } } } };
      const globalUpdatedRaw = applyPolicyPatch({ scope: "global", patch: globalPatch, env });
      expect(globalUpdatedRaw.ok).toBe(true);
      if (!globalUpdatedRaw.ok) return;
      const nextGlobal = globalAfter(globalView, { kind: "save", keys: [RUBRIC_KEY], patch: globalPatch }, { ok: true, hash: globalUpdatedRaw.hash, path: globalUpdatedRaw.path, policy: globalUpdatedRaw.policy })!;
      expect(nextGlobal.rubricFieldSources).toEqual({ [RUBRIC_ID]: { enforcement: "global", paths: "global" } });

      const mergedA = mergeGlobalIntoRepoPolicy(repoAView, nextGlobal)!;
      const mergedB = mergeGlobalIntoRepoPolicy(currentB, nextGlobal)!;
      expect(mergedA.rubrics?.items[RUBRIC_ID]).toEqual({ enforcement: "advisory", paths: ["src/**"] });
      expect(mergedA.rubricFieldSources?.[RUBRIC_ID]).toEqual({ enforcement: "repo", paths: "repo" });
      expect(mergedB.rubrics?.items[RUBRIC_ID]).toEqual({ enforcement: "advisory", paths: ["tests/**"] });
      expect(mergedB.rubricFieldSources?.[RUBRIC_ID]).toEqual({ enforcement: "repo", paths: "global" });

      const promotedRaw = promotePolicyKeys({ repoRoot: repoA, keys: [`${RUBRIC_KEY}.enforcement`], env });
      expect(promotedRaw.ok).toBe(true);
      if (!promotedRaw.ok) return;
      const promoted = repoAfter(
        repoAView,
        nextGlobal,
        repoA,
        { kind: "promote", keys: [`${RUBRIC_KEY}.enforcement`] },
        { ok: true, globalHash: promotedRaw.globalHash, repoHash: promotedRaw.repoHash, globalPath: promotedRaw.globalPath, repoPath: promotedRaw.repoPath, policy: promotedRaw.policy },
      )!;
      expect(promoted.fieldSources?.[RUBRIC_KEY]).toBe("repo");
      expect(promoted.fieldSources?.[`${RUBRIC_KEY}.enforcement`]).toBeUndefined();
      expect(promoted.rubricFieldSources?.[RUBRIC_ID]).toEqual({ enforcement: "global", paths: "repo" });
      expect(patchToRestore(promoted, [RUBRIC_KEY])).toEqual({ rubrics: { items: { [RUBRIC_ID]: { paths: ["src/**"] } } } });
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("derives paired-host post-write provenance from the version matching expectHash across active and goodRepo snapshots, and falls back to readAfter on mismatch", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "owlgate-rubric-paired-editor-"));
    try {
      const globalPath = join(tmp, "global", "policy.yaml");
      const dbPath = join(tmp, "state", "owlgate.v1.sqlite");
      const repo1 = join(tmp, "repo-1");
      const repo2 = join(tmp, "repo-2");
      const env = { OWLGATE_GLOBAL_POLICY_PATH: globalPath, OWLGATE_V1_DB_PATH: dbPath };
      writeGlobal(globalPath, `version: 1\nrubrics:\n  items:\n    ${RUBRIC_ID}:\n      enforcement: blocking\n      paths: ["src/**"]\n`);
      initRepo(repo1, `version: 1\nreview:\n  max_rounds: 7\nrubrics:\n  items:\n    ${RUBRIC_ID}:\n      enforcement: advisory\n`);
      initRepo(repo2, `version: 1\nreview:\n  max_rounds: 7\nrubrics:\n  items:\n    ${RUBRIC_ID}:\n      enforcement: advisory\n`);
      mkdirSync(join(tmp, "state"), { recursive: true });

      const handlers = new Map<string, (req?: unknown) => Promise<unknown>>();
      let nowMs = Date.parse("2026-12-26T00:00:00.000Z");
      let showCalls = 0;

      const worker = createPluginWorker({
        v1DbPath: dbPath,
        now: () => { nowMs += 1000; return nowMs; },
        discoverHosts: async () => ({
          hosts: [
            { hostId: "local", label: "Local", kind: "local" },
            { hostId: "env:Remote", label: "Remote", kind: "environment", envName: "Remote" },
          ],
        }),
        remoteOps: {
          listRepos: async () => [
            { path: repo1, name: "repo-1" },
            { path: repo2, name: "repo-2" },
          ],
          runRemote: async (_envName, args) => {
            if (args[0] === "config" && args[1] === "show") showCalls += 1;
            const res = await runCli([...args, "--json"], { cwd: repo1, env });
            return { ok: res.exitCode === 0, output: res.output, ...(res.exitCode === 0 ? {} : { error: res.output.error?.message ?? "cli error" }) };
          },
        },
      });
      worker({
        log: () => {},
        host: { call: async () => null },
        panels: { handle: (m, fn) => { handlers.set(m, fn as (req?: unknown) => Promise<unknown>); }, post: () => {} },
        hooks: { on: () => {} },
        storage: { get: async () => null, set: async () => {} },
      });

      const call = <T>(method: string, req: Record<string, unknown>) => handlers.get(method)!(req) as Promise<T>;
      const verifyFlow = async (repo: string) => {
        expect(applyPolicyPatch({ repoRoot: repo, scope: "repo", patch: { rubrics: { items: { [RUBRIC_ID]: { paths: ["lib/**"] } } } }, env }).ok).toBe(true);
        const shown = await call<V1ConfigShowResponse>("v1.config.show", { hostId: "env:Remote", scope: "repo", repoRoot: repo });
        expect(shown.ok).toBe(true);
        expect(shown.policy.rubricFieldSources?.[RUBRIC_ID]).toEqual({ enforcement: "repo", paths: "repo" });

        const saved = await call<V1ActionResult>("v1.config.save", {
          hostId: "env:Remote", scope: "repo", repoRoot: repo,
          expectHash: shown.policy.hashes?.repo ?? undefined, expectPath: shown.policy.layers?.repo ?? undefined,
          patch: { review: { max_rounds: 9 } },
        });
        expect(saved.ok).toBe(true);
        expect(saved.policy?.rubricFieldSources?.[RUBRIC_ID]).toEqual({ enforcement: "repo", paths: "repo" });

        const unsetLoop = await call<V1ActionResult>("v1.config.unset", {
          hostId: "env:Remote", scope: "repo", repoRoot: repo,
          expectHash: saved.policy?.hashes?.repo ?? undefined, expectPath: saved.policy?.layers?.repo ?? undefined,
          keys: ["review.max_rounds"],
        });
        expect(unsetLoop.ok).toBe(true);
        const afterLoopReset = unsetLoop.policy as PolicySummaryView;
        expect(afterLoopReset.rubricFieldSources?.[RUBRIC_ID]).toEqual({ enforcement: "repo", paths: "repo" });

        const allKeys = Object.keys(afterLoopReset.fieldSources ?? {}).filter((k) => afterLoopReset.fieldSources?.[k] === "repo");
        expect(patchToRestore(afterLoopReset, allKeys)).toEqual({ rubrics: { items: { [RUBRIC_ID]: { enforcement: "advisory", paths: ["lib/**"] } } } });
        expect(patchToRestore(afterLoopReset, [RUBRIC_KEY])).toEqual({ rubrics: { items: { [RUBRIC_ID]: { enforcement: "advisory", paths: ["lib/**"] } } } });

        const cleared = await call<V1ActionResult>("v1.config.unset", {
          hostId: "env:Remote", scope: "repo", repoRoot: repo,
          expectHash: afterLoopReset.hashes?.repo ?? undefined, expectPath: afterLoopReset.layers?.repo ?? undefined,
          keys: [RUBRIC_KEY],
        });
        expect(cleared.ok).toBe(true);
        const undone = await call<V1ActionResult>("v1.config.save", {
          hostId: "env:Remote", scope: "repo", repoRoot: repo,
          expectHash: cleared.policy?.hashes?.repo ?? "absent", expectPath: cleared.policy?.layers?.repo ?? undefined,
          patch: patchToRestore(afterLoopReset, [RUBRIC_KEY])!,
        });
        expect(undone.ok).toBe(true);
        expect(undone.policy?.rubricFieldSources?.[RUBRIC_ID]).toEqual({ enforcement: "repo", paths: "repo" });
        expect(readFileSync(join(repo, ".owlgate", "policy.yaml"), "utf8")).toContain("lib/**");
      };

      // Prime goodRepo snapshot for repo2, then active snapshot for repo1 (both at H1).
      await call("v1.snapshot", { hostId: "env:Remote", repoRoot: repo2, force: true });
      await call("v1.snapshot", { hostId: "env:Remote", repoRoot: repo1, force: true });

      await verifyFlow(repo1);
      await verifyFlow(repo2);

      // Reverse case on repo2: externally drop paths override, read H2 via show, save unrelated setting, then clear -> undo preserves global paths inheritance.
      expect(unsetPolicyKeys({ repoRoot: repo2, scope: "repo", keys: [`${RUBRIC_KEY}.paths`], env }).ok).toBe(true);
      const shownInherited = await call<V1ConfigShowResponse>("v1.config.show", { hostId: "env:Remote", scope: "repo", repoRoot: repo2 });
      expect(shownInherited.policy.rubricFieldSources?.[RUBRIC_ID]).toEqual({ enforcement: "repo", paths: "global" });
      const savedUnrelated = await call<V1ActionResult>("v1.config.save", {
        hostId: "env:Remote", scope: "repo", repoRoot: repo2,
        expectHash: shownInherited.policy.hashes?.repo ?? undefined, expectPath: shownInherited.policy.layers?.repo ?? undefined,
        patch: { review: { max_rounds: 8 } },
      });
      expect(savedUnrelated.ok).toBe(true);
      expect(savedUnrelated.policy?.rubricFieldSources?.[RUBRIC_ID]).toEqual({ enforcement: "repo", paths: "global" });
      const undoPatch = patchToRestore(savedUnrelated.policy!, [RUBRIC_KEY])!;
      expect(undoPatch).toEqual({ rubrics: { items: { [RUBRIC_ID]: { enforcement: "advisory" } } } });
      const cleared2 = await call<V1ActionResult>("v1.config.unset", {
        hostId: "env:Remote", scope: "repo", repoRoot: repo2,
        expectHash: savedUnrelated.policy?.hashes?.repo ?? undefined, expectPath: savedUnrelated.policy?.layers?.repo ?? undefined,
        keys: [RUBRIC_KEY],
      });
      expect(cleared2.ok).toBe(true);
      const undone2 = await call<V1ActionResult>("v1.config.save", {
        hostId: "env:Remote", scope: "repo", repoRoot: repo2,
        expectHash: cleared2.policy?.hashes?.repo ?? "absent", expectPath: cleared2.policy?.layers?.repo ?? undefined,
        patch: undoPatch,
      });
      expect(undone2.ok).toBe(true);
      expect(readFileSync(join(repo2, ".owlgate", "policy.yaml"), "utf8")).not.toContain("paths:");
      writeGlobal(globalPath, `version: 1\nrubrics:\n  items:\n    ${RUBRIC_ID}:\n      enforcement: blocking\n      paths: ["tests/**"]\n`);
      const afterGlobalMove = loadPolicy(repo2, { env });
      expect(afterGlobalMove.ok && afterGlobalMove.policy.rubrics?.items?.[RUBRIC_ID]).toEqual({ enforcement: "advisory", paths: ["tests/**"] });

      // Unmatched expectHash (external CLI edit without v1.config.show) falls back to readAfter.
      const extWrite = applyPolicyPatch({ repoRoot: repo1, scope: "repo", patch: { rubrics: { items: { [RUBRIC_ID]: { paths: ["packages/**"] } } } }, env });
      expect(extWrite.ok).toBe(true);
      if (!extWrite.ok) return;
      const showsBeforeFallback = showCalls;
      const fallbackSave = await call<V1ActionResult>("v1.config.save", {
        hostId: "env:Remote", scope: "repo", repoRoot: repo1,
        expectHash: extWrite.hash, expectPath: extWrite.path,
        patch: { review: { max_rounds: 5 } },
      });
      expect(fallbackSave.ok).toBe(true);
      expect(showCalls).toBeGreaterThan(showsBeforeFallback);
      expect(fallbackSave.policy?.rubricFieldSources?.[RUBRIC_ID]).toEqual({ enforcement: "repo", paths: "repo" });
      expect(patchToRestore(fallbackSave.policy!, [RUBRIC_KEY])).toEqual({ rubrics: { items: { [RUBRIC_ID]: { enforcement: "advisory", paths: ["packages/**"] } } } });
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
