import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PicomatchGlobMatcher } from "../../src/adapters/fs/l2-rules.js";
import { loadPolicy } from "../../src/adapters/fs/policy.js";
import { applyPolicyPatch, unsetPolicyKeys } from "../../src/adapters/fs/policy-writer.js";
import { SqliteV1Store } from "../../src/adapters/sqlite/store.js";
import { runCli } from "../../src/apps/cli/index.js";
import { readPolicyReply } from "../../src/apps/plugin/hosts/paired/policy.js";
import { applyPatchOptimistically } from "../../src/apps/plugin/panel/policy/optimistic.js";
import { globalAfter, mergeGlobalIntoRepoPolicy, repoAfter } from "../../src/apps/plugin/policy/after-change.js";
import { patchToRestore, unrestorableKeys } from "../../src/apps/plugin/policy/restore.js";
import { summarizeLoadedPolicy } from "../../src/apps/plugin/policy/scoped.js";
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

      // Repo A: explicit enforcement + explicit paths identical to global.
      initRepo(repoA, `version: 1\nrubrics:\n  items:\n    ${RUBRIC_ID}:\n      enforcement: advisory\n      paths: ["src/**"]\n`);
      // Repo B: explicit enforcement only, inherits paths from global.
      initRepo(repoB, `version: 1\nrubrics:\n  items:\n    ${RUBRIC_ID}:\n      enforcement: advisory\n`);
      // Repo C: explicit enforcement identical to global, inherits paths from global.
      initRepo(repoC, `version: 1\nrubrics:\n  items:\n    ${RUBRIC_ID}:\n      enforcement: blocking\n`);
      // Repo D: inherits enforcement, explicit paths identical to global.
      initRepo(repoD, `version: 1\nrubrics:\n  items:\n    ${RUBRIC_ID}:\n      paths: ["src/**"]\n`);
      // Repo E: inherits enforcement, explicit different paths.
      initRepo(repoE, `version: 1\nrubrics:\n  items:\n    ${RUBRIC_ID}:\n      paths: ["lib/**"]\n`);
      // Hand-edited empty entry: cannot be reliably restored since normalizeLayer drops empty items.
      initRepo(repoEmpty, `version: 1\nrubrics:\n  items:\n    ${RUBRIC_ID}: {}\n`);

      const roundTrip = (repo: string) => {
        const beforeLoaded = loadPolicy(repo, { env });
        expect(beforeLoaded.ok).toBe(true);
        const before = summarizeLoadedPolicy(beforeLoaded);
        expect(unrestorableKeys(before, [RUBRIC_KEY])).toEqual([]);
        const restorePatch = patchToRestore(before, [RUBRIC_KEY]);
        expect(restorePatch).not.toBeNull();
        const unset = unsetPolicyKeys({ repoRoot: repo, scope: "repo", keys: [RUBRIC_KEY], env });
        expect(unset.ok).toBe(true);
        const restored = applyPolicyPatch({ repoRoot: repo, scope: "repo", patch: restorePatch as Record<string, unknown>, env });
        expect(restored.ok).toBe(true);
        return restorePatch;
      };

      expect(roundTrip(repoA)).toEqual({ rubrics: { items: { [RUBRIC_ID]: { enforcement: "advisory", paths: ["src/**"] } } } });
      expect(roundTrip(repoB)).toEqual({ rubrics: { items: { [RUBRIC_ID]: { enforcement: "advisory" } } } });
      expect(roundTrip(repoC)).toEqual({ rubrics: { items: { [RUBRIC_ID]: { enforcement: "blocking" } } } });
      expect(roundTrip(repoD)).toEqual({ rubrics: { items: { [RUBRIC_ID]: { paths: ["src/**"] } } } });
      expect(roundTrip(repoE)).toEqual({ rubrics: { items: { [RUBRIC_ID]: { paths: ["lib/**"] } } } });

      // Empty rubric entry fails closed instead of silently pinning global fields.
      const emptyBefore = summarizeLoadedPolicy(loadPolicy(repoEmpty, { env }));
      expect(unrestorableKeys(emptyBefore, [RUBRIC_KEY])).toEqual([RUBRIC_KEY]);
      expect(patchToRestore(emptyBefore, [RUBRIC_KEY])).toBeNull();

      // Verify raw repo files contain only owned subfields.
      expect(readFileSync(join(repoA, ".owlgate", "policy.yaml"), "utf8")).toContain("paths:");
      expect(readFileSync(join(repoB, ".owlgate", "policy.yaml"), "utf8")).not.toContain("paths:");
      expect(readFileSync(join(repoC, ".owlgate", "policy.yaml"), "utf8")).not.toContain("paths:");
      expect(readFileSync(join(repoD, ".owlgate", "policy.yaml"), "utf8")).not.toContain("enforcement:");
      expect(readFileSync(join(repoE, ".owlgate", "policy.yaml"), "utf8")).not.toContain("enforcement:");

      // Mutate global policy afterwards: Repo A keeps src/**, Repo B/C follow tests/**, Repo D inherits enforcement: off while keeping src/**.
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

      // Actual review-stage rubric path filtering follows the preserved ownership.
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
      const dbPath = join(tmp, "state", "owlgate.v1.sqlite");
      const repo = join(tmp, "repo");
      const env = { OWLGATE_GLOBAL_POLICY_PATH: globalPath };
      writeGlobal(globalPath, `version: 1\nrubrics:\n  items:\n    ${RUBRIC_ID}:\n      enforcement: blocking\n      paths: ["src/**"]\n`);
      initRepo(repo, `version: 1\nrubrics:\n  items:\n    ${RUBRIC_ID}:\n      enforcement: advisory\n`);

      // 1. config show --scope effective --json -> readPolicyReply
      const cfgRes = await runCli(["config", "show", "--scope", "effective", "--repo-root", repo, "--json"], { cwd: repo, env });
      expect(cfgRes.exitCode).toBe(0);
      const fromConfigShow = readPolicyReply({ ok: true, ...cfgRes.output.data });
      expect(fromConfigShow?.rubricFieldSources).toEqual({ [RUBRIC_ID]: { enforcement: "repo", paths: "global" } });
      expect(patchToRestore(fromConfigShow!, [RUBRIC_KEY])).toEqual({ rubrics: { items: { [RUBRIC_ID]: { enforcement: "advisory" } } } });

      // 2. status --include-policy -> readPolicyReply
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

      // 3. Legacy remote CLI omitting rubricFieldSources fails closed.
      const { rubricFieldSources: _omitted, ...legacyData } = cfgRes.output.data as Record<string, unknown>;
      const legacyParsed = readPolicyReply({ ok: true, ...legacyData });
      expect(legacyParsed?.rubricFieldSources).toBeUndefined();
      expect(unrestorableKeys(legacyParsed!, [RUBRIC_KEY])).toEqual([RUBRIC_KEY]);
      expect(patchToRestore(legacyParsed!, [RUBRIC_KEY])).toBeNull();

      // 4. Current remote CLI with no rubrics emits empty object `{}` (distinct from undefined).
      const emptyParsed = readPolicyReply({ ok: true, ...legacyData, rubricFieldSources: {} });
      expect(emptyParsed?.rubricFieldSources).toEqual({});
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("preserves rubricFieldSources across optimistic saves, paired repoAfter/globalAfter round-trips, and mergeGlobalIntoRepoPolicy", () => {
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
      const repoBView = summarizeLoadedPolicy(loadPolicy(repoB, { env }));

      // Repeated paired unset -> undo -> unset -> undo on Repo B keeps paths inherited.
      const undoPatch1 = patchToRestore(repoBView, [RUBRIC_KEY])!;
      expect(undoPatch1).toEqual({ rubrics: { items: { [RUBRIC_ID]: { enforcement: "advisory" } } } });

      const unsetRaw = unsetPolicyKeys({ repoRoot: repoB, scope: "repo", keys: [RUBRIC_KEY], env });
      expect(unsetRaw.ok).toBe(true);
      if (!unsetRaw.ok) return;
      const afterUnset = repoAfter(repoBView, globalView, repoB, { kind: "unset", keys: [RUBRIC_KEY] }, { ok: true, hash: unsetRaw.hash, path: unsetRaw.path, policy: unsetRaw.policy })!;
      expect(afterUnset.rubricFieldSources).toEqual({ [RUBRIC_ID]: { enforcement: "global", paths: "global" } });

      // Optimistic undo only marks enforcement as repo.
      const optimistic = applyPatchOptimistically(afterUnset, undoPatch1, "repo");
      expect(optimistic.rubricFieldSources).toEqual({ [RUBRIC_ID]: { enforcement: "repo", paths: "global" } });

      // Paired repoAfter on save with patch preserves paths: "global".
      const savedRaw = applyPolicyPatch({ repoRoot: repoB, scope: "repo", patch: undoPatch1 as Record<string, unknown>, env });
      expect(savedRaw.ok).toBe(true);
      if (!savedRaw.ok) return;
      const afterUndo = repoAfter(afterUnset, globalView, repoB, { kind: "save", keys: [RUBRIC_KEY], patch: undoPatch1 }, { ok: true, hash: savedRaw.hash, path: savedRaw.path, policy: savedRaw.policy })!;
      expect(afterUndo.rubricFieldSources).toEqual({ [RUBRIC_ID]: { enforcement: "repo", paths: "global" } });
      expect(patchToRestore(afterUndo, [RUBRIC_KEY])).toEqual({ rubrics: { items: { [RUBRIC_ID]: { enforcement: "advisory" } } } });

      // Without patch metadata on a rubric save, repoAfter fails safe by dropping rubricFieldSources.
      const unsafeSave = repoAfter(afterUnset, globalView, repoB, { kind: "save", keys: [RUBRIC_KEY] }, { ok: true, hash: savedRaw.hash, path: savedRaw.path, policy: savedRaw.policy })!;
      expect(unsafeSave.rubricFieldSources).toBeUndefined();

      // Unset without `below` snapshot still marks surviving subfields as lower layer.
      const afterUnsetNoBelow = repoAfter(repoBView, undefined, repoB, { kind: "unset", keys: [RUBRIC_KEY] }, { ok: true, hash: unsetRaw.hash, path: unsetRaw.path, policy: unsetRaw.policy })!;
      expect(afterUnsetNoBelow.rubricFieldSources).toEqual({ [RUBRIC_ID]: { enforcement: "global", paths: "global" } });

      // Global edit merged into Repo A vs Repo B: Repo A keeps paths: ["src/**"], Repo B inherits ["tests/**"].
      const globalPatch = { rubrics: { items: { [RUBRIC_ID]: { paths: ["tests/**"] } } } };
      const globalUpdatedRaw = applyPolicyPatch({ scope: "global", patch: globalPatch, env });
      expect(globalUpdatedRaw.ok).toBe(true);
      if (!globalUpdatedRaw.ok) return;
      const nextGlobal = globalAfter(globalView, { kind: "save", keys: [RUBRIC_KEY], patch: globalPatch }, { ok: true, hash: globalUpdatedRaw.hash, path: globalUpdatedRaw.path, policy: globalUpdatedRaw.policy })!;
      expect(nextGlobal.rubricFieldSources).toEqual({ [RUBRIC_ID]: { enforcement: "global", paths: "global" } });

      const mergedA = mergeGlobalIntoRepoPolicy(repoAView, nextGlobal)!;
      const mergedB = mergeGlobalIntoRepoPolicy(afterUndo, nextGlobal)!;
      expect(mergedA.rubrics?.items[RUBRIC_ID]).toEqual({ enforcement: "advisory", paths: ["src/**"] });
      expect(mergedA.rubricFieldSources?.[RUBRIC_ID]).toEqual({ enforcement: "repo", paths: "repo" });
      expect(mergedB.rubrics?.items[RUBRIC_ID]).toEqual({ enforcement: "advisory", paths: ["tests/**"] });
      expect(mergedB.rubricFieldSources?.[RUBRIC_ID]).toEqual({ enforcement: "repo", paths: "global" });

      // Promote transitions repo-owned subfields to global.
      const promoted = repoAfter(afterUndo, nextGlobal, repoB, { kind: "promote", keys: [RUBRIC_KEY] }, { ok: true, repoHash: null, globalHash: "g2", policy: savedRaw.policy })!;
      expect(promoted.rubricFieldSources?.[RUBRIC_ID]).toEqual({ enforcement: "global", paths: "global" });
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
