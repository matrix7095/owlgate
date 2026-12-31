import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import YAML from "yaml";
import { diffSchemas, isBreakingSchemaChangeCovered, readGitSchemas } from "../../tools/check-schema-compat.js";
import { syncVersionFiles } from "../../tools/sync-version.js";
import {
  buildOfflineReleaseAssets,
  classifyGithubReleaseState,
  extractChangelogSection,
  isPublicationComplete,
  isPrereleaseVersion,
  npmEnabled,
  releaseCheckEnv,
  resolveRemoteTagCommit,
  verifyCommittedBundle,
} from "../../tools/publish-github-release.js";
import {
  decideFailedReleaseCiAction,
  DEFAULT_REQUIRED_CHECKS,
  evaluateQuietWindowMerge,
  handleFailedReleaseCiCheck,
  lastMacosFailure,
  MACOS_CHECK,
  rerunFailedWorkflowRun,
  type QuietWindowInput,
  type ReleaseCheckEntry,
  type ReleasePullRequestInfo,
} from "../../tools/release-window.js";
import { cloneGitRepoTemplate, commitAll, copyDirectoryRecursiveSync, createGitRepoTemplate } from "../helpers/git-template.js";

const tempDirs: string[] = [];
const REPO_ROOT = resolve(import.meta.dirname, "../..");

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function makeBasePr(overrides: Partial<ReleasePullRequestInfo> = {}): ReleasePullRequestInfo {
  return {
    number: 18,
    headRefOid: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    headRefName: "changeset-release/main",
    baseRefName: "main",
    updatedAt: "2026-12-07T08:00:00Z",
    mergeable: "MERGEABLE",
    isDraft: false,
    isCrossRepository: false,
    headRepositoryFullName: "matrix7095/owlgate",
    statusCheckRollup: DEFAULT_REQUIRED_CHECKS.map((name) => ({
      name,
      status: "COMPLETED",
      conclusion: "SUCCESS",
    })),
    ...overrides,
  };
}

function makeBaseInput(overrides: Partial<QuietWindowInput> = {}): QuietWindowInput {
  return {
    repo: "matrix7095/owlgate",
    pr: makeBasePr(),
    mainHeadCommitAt: "2026-12-07T08:05:00Z",
    prBehindMain: 0,
    activeReleaseRuns: 0,
    latestReleaseRunUpdatedAt: "2026-12-07T08:06:00Z",
    macosFailureUrl: null,
    quietMinutes: 20,
    nowMs: Date.parse("2026-12-07T08:30:00Z"),
    ...overrides,
  };
}

describe("syncVersionFiles", () => {
  it("updates both README install commands and preserves historical links and the showcase watermark", () => {
    const dir = mkdtempSync(join(tmpdir(), "owlgate-readme-"));
    tempDirs.push(dir);
    writeFileSync(join(dir, "package.json"), JSON.stringify({ version: "2.0.0-rc.1" }));
    const archive = "https://github.com/matrix7095/owlgate/archive/refs/tags/";
    const example = (tag: string) => [
      "[Release](https://github.com/matrix7095/owlgate/releases/latest)",
      "[Old](" + archive + "v1.0.0.tar.gz)",
      "npm install -g " + archive + tag + ".tar.gz",
      "<!-- owlgate:showcase-synced 1.0.0 -->",
    ].join("\r\n");
    const names = ["README.md", "README.zh-CN.md"];
    for (const name of names) writeFileSync(join(dir, name), example("v1.0.0"));
    expect(syncVersionFiles(dir, { skipBuild: true }).updatedFiles).toEqual(names);
    for (const name of names) expect(readFileSync(join(dir, name), "utf8")).toBe(example("v2.0.0-rc.1"));
    expect(syncVersionFiles(dir, { skipBuild: true }).updatedFiles).toEqual([]);
  });

  it("syncs package.json version into manifest, CLI, plugin, and golden test without altering CHANGELOG headings", () => {
    const dir = mkdtempSync(join(tmpdir(), "owlgate-sync-version-"));
    tempDirs.push(dir);
    mkdirSync(join(dir, "src/apps/cli"), { recursive: true });
    mkdirSync(join(dir, "src/apps/plugin"), { recursive: true });
    mkdirSync(join(dir, "tests/contract"), { recursive: true });

    writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "owlgate", version: "0.3.1" }, null, 2));
    writeFileSync(join(dir, "orca-plugin.json"), JSON.stringify({ id: "matrix7095.owlgate", version: "0.3.0" }, null, 2));
    const lock = "lockfileVersion: '9.0'\n";
    writeFileSync(join(dir, "pnpm-lock.yaml"), lock);
    writeFileSync(join(dir, "src/apps/cli/dispatch.ts"), 'export const CLI_VERSION = "0.3.0";\n');
    writeFileSync(join(dir, "src/apps/plugin/orca-env.ts"), 'export const DEFAULT_RELEASE_TAG = "v0.3.0";\n');
    writeFileSync(join(dir, "tests/contract/cli-golden.test.ts"), 'expect(res.data).toEqual({ version: "0.3.0", protocol_version: 1 });\n');
    writeFileSync(join(dir, "CHANGELOG.md"), "# Changelog\n\n## 0.3.1\n\n### Patch Changes\n\n- fix bug\n");

    const res = syncVersionFiles(dir, { skipBuild: true });
    expect(res.version).toBe("0.3.1");
    expect(res.tag).toBe("v0.3.1");
    expect(res.updatedFiles).toEqual([
      "orca-plugin.json",
      "src/apps/cli/dispatch.ts",
      "src/apps/plugin/orca-env.ts",
      "tests/contract/cli-golden.test.ts",
    ]);

    expect(JSON.parse(readFileSync(join(dir, "orca-plugin.json"), "utf8")).version).toBe("0.3.1");
    expect(readFileSync(join(dir, "pnpm-lock.yaml"), "utf8")).toBe(lock);
    expect(readFileSync(join(dir, "src/apps/cli/dispatch.ts"), "utf8")).toContain('CLI_VERSION = "0.3.1"');
    expect(readFileSync(join(dir, "src/apps/plugin/orca-env.ts"), "utf8")).toContain('DEFAULT_RELEASE_TAG = "v0.3.1"');
    expect(readFileSync(join(dir, "tests/contract/cli-golden.test.ts"), "utf8")).toContain('version: "0.3.1"');
    expect(readFileSync(join(dir, "CHANGELOG.md"), "utf8")).toContain("## 0.3.1\n");

    const second = syncVersionFiles(dir, { skipBuild: true });
    expect(second.updatedFiles).toEqual([]);
  });

  it("prefers src/apps/plugin/plugin-version.ts when present", () => {
    const dir = mkdtempSync(join(tmpdir(), "owlgate-sync-version-pv-"));
    tempDirs.push(dir);
    mkdirSync(join(dir, "src/apps/plugin"), { recursive: true });
    writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "owlgate", version: "4.3.1" }, null, 2));
    writeFileSync(join(dir, "src/apps/plugin/plugin-version.ts"), 'export const DEFAULT_RELEASE_TAG = "v4.3.0";\n');

    const res = syncVersionFiles(dir, { skipBuild: true });
    expect(res.updatedFiles).toEqual(["src/apps/plugin/plugin-version.ts"]);
    expect(readFileSync(join(dir, "src/apps/plugin/plugin-version.ts"), "utf8")).toContain('DEFAULT_RELEASE_TAG = "v4.3.1"');
  });
});

describe("publish-github-release helpers", () => {
  it("verifies the downloaded bundle beside its checksum and rejects tampering", () => {
    const root = mkdtempSync(join(tmpdir(), "owlgate-release-"));
    tempDirs.push(root);
    const dist = join(root, "dist");
    const download = join(root, "download");
    mkdirSync(download);
    const { version } = JSON.parse(readFileSync(join(REPO_ROOT, "package.json"), "utf8")) as { version: string };
    execFileSync(process.execPath, [join(REPO_ROOT, "tools/build.ts"), "--out-dir", dist]);
    const { bundlePath, shaPath } = buildOfflineReleaseAssets(root, version);
    const name = `owlgate-${version}.mjs`;
    expect(bundlePath).toBe(join(dist, name));
    expect(shaPath).toBe(`${bundlePath}.sha256`);

    const bundle = join(download, name);
    const checksum = `${name}.sha256`;
    copyFileSync(bundlePath, bundle);
    copyFileSync(shaPath, join(download, checksum));
    const bytes = readFileSync(join(dist, "owlgate.mjs"));
    expect(readFileSync(bundle).equals(bytes)).toBe(true);
    const digest = createHash("sha256").update(bytes).digest("hex");
    expect(readFileSync(join(download, checksum), "utf8")).toBe(`${digest}  ${name}\n`);

    if (process.platform === "linux") {
      const verify = () => spawnSync("sha256sum", ["-c", checksum], { cwd: download }).status;
      expect(verify()).toBe(0);
      bytes[0] = bytes.readUInt8(0) ^ 1;
      writeFileSync(bundle, bytes);
      expect(verify()).toBe(1);
    }
  });

  it("extracts standard and dated changelog sections for the target version only", () => {
    const changelog = [
      "# Changelog",
      "",
      "## 0.3.1",
      "",
      "### Patch Changes",
      "",
      "- Fix quiet window",
      "",
      "## 0.3.0 (2026-12-07)",
      "",
      "### Minor Changes",
      "",
      "- Escalation read model",
    ].join("\n");

    expect(extractChangelogSection(changelog, "0.3.1")).toBe("### Patch Changes\n\n- Fix quiet window");
    expect(extractChangelogSection(changelog, "0.3.0")).toBe("### Minor Changes\n\n- Escalation read model");
    expect(extractChangelogSection(changelog, "0.9.9")).toBe("Release v0.9.9");
  });

  it("requires explicit publication of the requested GitHub tag", () => {
    expect(isPrereleaseVersion("0.4.0")).toBe(false);
    expect(isPrereleaseVersion("0.4.0-rc.1")).toBe(true);
    const tag = "v6.0.17";
    const view = { tagName: tag, isDraft: false, publishedAt: "2020-03-11T12:28:36Z" };
    expect(classifyGithubReleaseState(null, tag)).toBe("missing");
    expect(classifyGithubReleaseState({ tagName: tag, isDraft: true }, tag)).toBe("draft");
    expect(classifyGithubReleaseState(view, tag)).toBe("published");
    for (const invalid of [
      {}, { tagName: tag }, { tagName: tag, isDraft: false },
      { ...view, tagName: "v6.0.16" }, { ...view, isDraft: null }, { ...view, isDraft: "false" },
      { ...view, publishedAt: null }, { ...view, publishedAt: "invalid" },
      { ...view, publishedAt: "2020-02-31T12:28:36Z" }, { ...view, publishedAt: "9999-12-31T23:59:59Z" },
    ]) {
      expect(() => classifyGithubReleaseState(invalid, tag)).toThrow(/GitHub release/);
    }
  });

  it("requires the verified tag and every configured destination to skip", () => {
    const version = "6.0.17";
    const full = { tagCommit: "a".repeat(40), releaseState: "published", npmEnabled: true, npmVersion: version } as const;
    expect(npmEnabled({})).toBe(false);
    expect(npmEnabled({ NPM_TOKEN: "fixture" })).toBe(true);
    expect(npmEnabled({ OWLGATE_NPM_TRUSTED: "true" })).toBe(true);
    expect(isPublicationComplete(full, version)).toBe(true);
    expect(isPublicationComplete(null, version)).toBe(false);
    expect(isPublicationComplete({ ...full, tagCommit: "" }, version)).toBe(false);
    for (const releaseState of ["missing", "draft"] as const) {
      expect(isPublicationComplete({ ...full, releaseState }, version)).toBe(false);
    }
    for (const npmVersion of [null, "", "6.0.16", "6.0.17\n6.0.16"]) {
      expect(isPublicationComplete({ ...full, npmVersion }, version)).toBe(false);
    }
    expect(isPublicationComplete({ ...full, npmEnabled: false, npmVersion: null }, version)).toBe(true);
  });

  it("verifies a matching ancestor and rejects a different bundle or unrelated commit before execution", () => {
    const version = JSON.parse(readFileSync(join(REPO_ROOT, "package.json"), "utf8")).version;
    const cli = "bin/owlgate.bundle.mjs";
    const worker = "bin/owlgate-worker.bundle.mjs";
    const repo = createGitRepoTemplate({ files: {
      [cli]: readFileSync(join(REPO_ROOT, cli), "utf8"),
      [worker]: readFileSync(join(REPO_ROOT, worker), "utf8"),
      "README.md": "initial",
    } });
    tempDirs.push(repo.dir);
    writeFileSync(join(repo.dir, "README.md"), "later");
    commitAll(repo.dir, "docs only");
    const verify = () => verifyCommittedBundle(repo.headSha!, version, repo.dir);
    expect(verify).not.toThrow();
    expect(() => verifyCommittedBundle(repo.headSha!, "0.0.0", repo.dir)).toThrow(/reported/);
    writeFileSync(join(repo.dir, worker), "changed");
    commitAll(repo.dir, "different worker");
    expect(verify).toThrow(/bundles differ/);
    writeFileSync(join(repo.dir, cli), "throw Error('must not execute');");
    const changed = commitAll(repo.dir, "different CLI");
    copyFileSync(join(REPO_ROOT, cli), join(repo.dir, cli));
    commitAll(repo.dir, "restore CLI");
    expect(() => verifyCommittedBundle(changed, version, repo.dir)).toThrow(/bundles differ/);
    const unrelated = execFileSync("git", ["commit-tree", `${changed}^{tree}`, "-m", "unrelated history"],
      { cwd: repo.dir, encoding: "utf8" }).trim();
    expect(() => verifyCommittedBundle(unrelated, version, repo.dir)).toThrow(/ancestor/);
  });

  it("resolves only the exact remote tag in isolated Git fixtures, including annotated tags", () => {
    const repo = createGitRepoTemplate({ files: { "README.md": "fixture" } });
    const checkout = cloneGitRepoTemplate(repo);
    tempDirs.push(repo.dir, checkout);
    execFileSync("git", ["remote", "add", "origin", repo.dir], { cwd: checkout });
    expect(resolveRemoteTagCommit("v1.0.0", checkout)).toBeNull();
    execFileSync("git", ["tag", "-a", "v1.0.0", "-m", "fixture"], { cwd: repo.dir });
    execFileSync("git", ["tag", "v1.0.1"], { cwd: repo.dir });
    expect(resolveRemoteTagCommit("v1.0", checkout)).toBeNull();
    expect(resolveRemoteTagCommit("v1.0.0", checkout)).toBe(repo.headSha);
    expect(resolveRemoteTagCommit("v1.0.1", checkout)).toBe(repo.headSha);
    expect(() => resolveRemoteTagCommit("v1.0.*", checkout)).toThrow();
  });

  it("keeps release credentials and action inputs out of verification", () => {
    expect(releaseCheckEnv({
      PATH: "/bin", CI: "true", GH_TOKEN: "fixture", NPM_TOKEN: "fixture", NODE_AUTH_TOKEN: "fixture",
      "INPUT_GITHUB-TOKEN": "fixture", ACTIONS_ID_TOKEN_REQUEST_TOKEN: "fixture", CHANGESETS_OUTPUT: "fixture",
    })).toEqual({ PATH: "/bin", CI: "true" });
  });

  it("stops at either failed check and reads the remote again before any release write", () => {
    const repo = createGitRepoTemplate({ files: { "README.md": "no tags" } });
    const root = cloneGitRepoTemplate(repo);
    tempDirs.push(repo.dir, root);
    execFileSync("git", ["remote", "add", "origin", repo.dir], { cwd: root });
    copyFileSync(join(REPO_ROOT, "tools/publish-github-release.ts"), join(root, "publish.ts"));
    writeFileSync(join(root, "package.json"), JSON.stringify({
      name: "fixture", version: "1.0.0", private: true, type: "module",
      scripts: {
        release: "node publish.ts", verify: "node --check source.cjs",
        "check:install": "node --check installed.cjs && git remote rename origin previous",
      },
    }));
    const run = () => {
      const result = spawnSync("pnpm", ["run", "release", "--verify"], {
        cwd: root, env: { ...releaseCheckEnv(process.env), GIT_ALLOW_PROTOCOL: "file" },
        encoding: "utf8", shell: process.platform === "win32",
      });
      expect(result.status).not.toBe(0);
      expect(execFileSync("git", ["tag", "--list"], { cwd: root, encoding: "utf8" })).toBe("");
      return result.stdout + result.stderr;
    };
    expect(run()).toMatch(/Command failed: pnpm run verify/);
    writeFileSync(join(root, "source.cjs"), "module.exports = 1;");
    expect(run()).toMatch(/Command failed: pnpm run check:install/);
    copyFileSync(join(root, "source.cjs"), join(root, "installed.cjs"));
    expect(run()).toMatch(/Command failed: git ls-remote/);
  });
});

describe("evaluateQuietWindowMerge", () => {
  it("approves merge once quiet window elapsed, PR is up to date with main, and required checks passed", () => {
    const res = evaluateQuietWindowMerge(makeBaseInput());
    expect(res.shouldMerge).toBe(true);
    if (res.shouldMerge) {
      expect(res.prNumber).toBe(18);
      expect(res.headRefOid).toBe("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa");
    }
  });

  it("rejects cross-repository and untrusted head repository PRs", () => {
    const forkRes = evaluateQuietWindowMerge(makeBaseInput({ pr: makeBasePr({ isCrossRepository: true }) }));
    expect(forkRes).toMatchObject({ shouldMerge: false, code: "CROSS_REPOSITORY_PR" });

    const wrongRepo = evaluateQuietWindowMerge(
      makeBaseInput({ pr: makeBasePr({ headRepositoryFullName: "attacker/owlgate" }) }),
    );
    expect(wrongRepo).toMatchObject({ shouldMerge: false, code: "UNTRUSTED_HEAD_REPOSITORY" });
  });

  it("rejects empty, all-skipped, unknown, failing, pending, or incomplete CI rollups", () => {
    expect(evaluateQuietWindowMerge(makeBaseInput({ pr: makeBasePr({ statusCheckRollup: [] }) }))).toMatchObject({
      shouldMerge: false,
      code: "NO_CHECKS_REPORTED",
    });

    expect(
      evaluateQuietWindowMerge(
        makeBaseInput({
          pr: makeBasePr({
            statusCheckRollup: [{ name: "Verify (ubuntu-latest · Node 24)", status: "COMPLETED", conclusion: "SKIPPED" }],
          }),
        }),
      ),
    ).toMatchObject({ shouldMerge: false, code: "NO_PASSING_CHECKS" });

    expect(
      evaluateQuietWindowMerge(
        makeBaseInput({
          pr: makeBasePr({
            statusCheckRollup: [
              { name: "Verify (ubuntu-latest · Node 24)", status: "COMPLETED", conclusion: "SUCCESS" },
              { name: "Formal Verification (TLA+ / TLC)", status: "COMPLETED", conclusion: "SUCCESS" },
            ],
          }),
        }),
      ),
    ).toMatchObject({ shouldMerge: false, code: "MISSING_REQUIRED_CHECK" });

    expect(
      evaluateQuietWindowMerge(
        makeBaseInput({
          pr: makeBasePr({
            statusCheckRollup: [
              { name: "Verify (ubuntu-latest · Node 24)", status: "COMPLETED", conclusion: "SUCCESS" },
              { name: "Formal Verification (TLA+ / TLC)", status: "IN_PROGRESS", conclusion: null },
            ],
          }),
        }),
      ),
    ).toMatchObject({ shouldMerge: false, code: "CHECK_PENDING" });

    expect(
      evaluateQuietWindowMerge(
        makeBaseInput({
          pr: makeBasePr({
            statusCheckRollup: [
              { name: "Verify (ubuntu-latest · Node 24)", status: "COMPLETED", conclusion: "FAILURE" },
              { name: "Formal Verification (TLA+ / TLC)", status: "COMPLETED", conclusion: "SUCCESS" },
            ],
          }),
        }),
      ),
    ).toMatchObject({ shouldMerge: false, code: "CHECK_FAILED" });
  });

  describe("same-head PR Governance edits", () => {
    const pr = makeBasePr();
    const name = "PR Governance (ADR & Changeset)";
    const others = pr.statusCheckRollup.filter((check) => check.name !== name);
    const run = (runNumber: number, conclusion: string | null) => ({
      name, status: conclusion === null ? "QUEUED" : "COMPLETED", conclusion,
      checkSuite: {
        app: { slug: "github-actions" },
        commit: { oid: pr.headRefOid },
        matchingPullRequests: { nodes: [{ number: pr.number }] },
        workflowRun: {
          event: "pull_request", runNumber,
          file: { path: ".github/workflows/pr-governance.yml" },
          workflow: { id: "workflow-1" },
        },
      },
    });
    const decide = (...checks: ReleaseCheckEntry[]) => evaluateQuietWindowMerge(
      makeBaseInput({ pr: { ...pr, statusCheckRollup: [...others, ...checks] } }),
    );

    it("uses the workflow run number across edits even when the rollup is out of order", () => {
      const first = run(1, "SUCCESS");
      const failed = run(2, "FAILURE");
      const restored = run(3, "SUCCESS");
      expect(decide(failed, first, restored).shouldMerge).toBe(true);
      expect(decide(restored, failed, first).shouldMerge).toBe(true);
      expect(decide(restored, run(2, "CANCELLED")).shouldMerge).toBe(true);
      expect(decide(failed, first)).toMatchObject({ shouldMerge: false, code: "CHECK_FAILED" });
      expect(decide(first, run(2, null))).toMatchObject({ shouldMerge: false, code: "CHECK_PENDING" });
      expect(decide({ ...run(2, null), status: "IN_PROGRESS" }, first)).toMatchObject({
        shouldMerge: false, code: "CHECK_PENDING",
      });
      expect(decide(run(2, "CANCELLED"), first)).toMatchObject({ shouldMerge: false, code: "CHECK_FAILED" });
      expect(decide(first, run(2, "SKIPPED"))).toMatchObject({ shouldMerge: false, code: "MISSING_REQUIRED_CHECK" });
    });

    it("preserves unrelated failures even with another pass for the same name", () => {
      const failed = { name: "Verify (ubuntu-latest · Node 24)", status: "COMPLETED", conclusion: "FAILURE" };
      expect(decide(run(1, "FAILURE"), failed, run(2, "SUCCESS"))).toMatchObject({
        shouldMerge: false, code: "CHECK_FAILED", reason: expect.stringContaining(failed.name),
      });
      expect(decide(run(1, "FAILURE"), run(2, "SUCCESS"), { context: "review", state: "ERROR" }))
        .toMatchObject({ shouldMerge: false, code: "CHECK_FAILED", reason: expect.stringContaining("review") });
    });

    it("withholds a pass when the run order or the identity of a duplicate is ambiguous", () => {
      const first = run(1, "SUCCESS");
      const suite = first.checkSuite;
      const workflow = suite.workflowRun;
      const ambiguous: ReleaseCheckEntry[] = [
        { context: name, state: "SUCCESS" },
        { name, status: "COMPLETED", conclusion: "SUCCESS" },
        run(2, "SUCCESS"), run(0, "SUCCESS"), run(1.5, "SUCCESS"),
        ...[
          { workflowRun: null },
          { app: { slug: "another-app" } },
          { commit: { oid: "b".repeat(40) } },
          { matchingPullRequests: { nodes: [{ number: pr.number + 1 }] } },
          { matchingPullRequests: { nodes: [{ number: pr.number }, { number: pr.number + 1 }] } },
          { workflowRun: { ...workflow, event: "push" } },
          { workflowRun: { ...workflow, file: { path: ".github/workflows/ci.yml" } } },
          { workflowRun: { ...workflow, workflow: { id: "workflow-2" } } },
        ].map((change) => ({ ...first, checkSuite: { ...suite, ...change } })),
      ];
      for (const check of ambiguous) {
        expect(decide(check, run(2, "SUCCESS"))).toMatchObject({ shouldMerge: false, code: "CHECK_NOT_PASSED" });
      }
      const unidentified = (n: number) => ({
        ...first, checkSuite: { ...suite, workflowRun: { ...workflow, runNumber: n, workflow: { id: " " } } },
      });
      expect(decide(unidentified(1), unidentified(2))).toMatchObject({ shouldMerge: false, code: "CHECK_NOT_PASSED" });
    });
  });

  it("blocks when PR is behind main, release workflow is active, or quiet window has not elapsed", () => {
    expect(evaluateQuietWindowMerge(makeBaseInput({ prBehindMain: 1 }))).toMatchObject({
      shouldMerge: false,
      code: "PR_BEHIND_MAIN",
    });

    expect(evaluateQuietWindowMerge(makeBaseInput({ activeReleaseRuns: 1 }))).toMatchObject({
      shouldMerge: false,
      code: "RELEASE_WORKFLOW_ACTIVE",
    });

    expect(evaluateQuietWindowMerge(makeBaseInput({ mainHeadCommitAt: null }))).toMatchObject({
      shouldMerge: false,
      code: "MISSING_MAIN_TIMESTAMP",
    });

    expect(
      evaluateQuietWindowMerge(makeBaseInput({ nowMs: Date.parse("2026-12-07T08:15:00Z") })),
    ).toMatchObject({ shouldMerge: false, code: "PR_QUIET_WINDOW_ACTIVE" });

    expect(
      evaluateQuietWindowMerge(makeBaseInput({ mainHeadCommitAt: "2026-12-07T08:20:00Z" })),
    ).toMatchObject({ shouldMerge: false, code: "MAIN_QUIET_WINDOW_ACTIVE" });

    expect(
      evaluateQuietWindowMerge(makeBaseInput({ latestReleaseRunUpdatedAt: "2026-12-07T08:25:00Z" })),
    ).toMatchObject({ shouldMerge: false, code: "RELEASE_RUN_QUIET_WINDOW_ACTIVE" });
  });

  it("needs Windows to pass, and lets only macOS tests that really ran hold the release", () => {
    const windows = "verify-release (windows-latest)";
    const decide = (name: string, status: string, conclusion: string | null) => {
      const others = makeBasePr().statusCheckRollup.filter((check) => check.name !== name);
      return evaluateQuietWindowMerge(
        makeBaseInput({ pr: makeBasePr({ statusCheckRollup: [...others, { name, status, conclusion }] }) }),
      );
    };
    expect(decide(windows, "COMPLETED", "SUCCESS").shouldMerge).toBe(true);
    expect(decide(windows, "COMPLETED", "FAILURE")).toMatchObject({ code: "CHECK_FAILED" });
    expect(decide(windows, "COMPLETED", "CANCELLED")).toMatchObject({ code: "CHECK_FAILED" });
    expect(decide(windows, "QUEUED", null)).toMatchObject({ code: "CHECK_PENDING" });
    expect(decide(windows, "COMPLETED", "SKIPPED")).toMatchObject({ code: "MISSING_REQUIRED_CHECK" });

    // GitHub reports a macOS job it found no machine for as completed and cancelled.
    expect(decide(MACOS_CHECK, "COMPLETED", "CANCELLED").shouldMerge).toBe(true);
    expect(decide(MACOS_CHECK, "QUEUED", null).shouldMerge).toBe(true);
    expect(decide(MACOS_CHECK, "COMPLETED", "SUCCESS").shouldMerge).toBe(true);
    expect(decide(MACOS_CHECK, "IN_PROGRESS", null)).toMatchObject({ code: "CHECK_PENDING" });
    expect(decide(MACOS_CHECK, "COMPLETED", "FAILURE")).toMatchObject({ code: "CHECK_FAILED" });
  });

  it("keeps holding the release after a macOS failure until macOS passes", () => {
    const job = (conclusion: string | null) => ({ conclusion, html_url: `https://example.com/${conclusion}` });
    const runs: Record<number, Array<ReturnType<typeof job>>> = {
      1: [job("failure")],
      2: [job("cancelled")],
      3: [job(null), job("cancelled")],
      4: [job("success"), job("failure")],
    };
    const last = (...ids: number[]) => lastMacosFailure(ids, (id) => runs[id] ?? []);
    expect(last(3, 2, 1)).toBe("https://example.com/failure");
    expect(last(4, 3, 2, 1)).toBeNull();
    expect(last(3, 2)).toBeNull();
    expect(last(9)).toBeNull();

    const held = evaluateQuietWindowMerge(makeBaseInput({ macosFailureUrl: last(3, 2, 1) }));
    expect(held).toMatchObject({ shouldMerge: false, code: "MACOS_FAILED" });
    expect(held.reason).toContain("https://example.com/failure");
  });

  it("retries failed rolling-release CI once and surfaces visible failure when retries are exhausted or non-CI checks fail", () => {
    const sha = "a".repeat(40);
    expect(
      decideFailedReleaseCiAction({
        headRefOid: sha,
        eventName: "workflow_run",
        runs: [{ id: 101, head_sha: sha, status: "in_progress", conclusion: null, run_attempt: 2 }],
      }),
    ).toMatchObject({ action: "wait" });

    expect(
      decideFailedReleaseCiAction({
        headRefOid: sha,
        eventName: "workflow_run",
        runs: [
          { id: 99, head_sha: "b".repeat(40), status: "completed", conclusion: "failure", run_attempt: 3 },
          { id: 100, head_sha: sha, status: "completed", conclusion: "failure", run_attempt: 1 },
        ],
      }),
    ).toMatchObject({ action: "rerun_failed", runId: 100, attempt: 1, maxAttempts: 2 });

    expect(
      decideFailedReleaseCiAction({
        headRefOid: sha,
        eventName: "workflow_run",
        runs: [{ id: 100, head_sha: sha, status: "completed", conclusion: "failure", run_attempt: 2 }],
      }),
    ).toMatchObject({ action: "exhausted", runId: 100, attempt: 2, failWorkflow: true });

    expect(
      decideFailedReleaseCiAction({
        headRefOid: sha,
        eventName: "schedule",
        runs: [{ id: 100, head_sha: sha, status: "completed", conclusion: "failure", run_attempt: 2 }],
      }),
    ).toMatchObject({ action: "exhausted", runId: 100, attempt: 2, failWorkflow: false });

    // Newer successful CI run supersedes older failed CI run -> do not rerun old run, report non-CI blocker
    expect(
      decideFailedReleaseCiAction({
        headRefOid: sha,
        eventName: "workflow_run",
        runs: [
          { id: 100, head_sha: sha, status: "completed", conclusion: "failure", run_attempt: 1 },
          { id: 105, head_sha: sha, status: "completed", conclusion: "success", run_attempt: 1 },
        ],
      }),
    ).toMatchObject({ action: "fail_non_ci", failWorkflow: true });

    const invoked: Array<readonly string[]> = [];
    expect(
      rerunFailedWorkflowRun({ repo: "matrix7095/owlgate", runId: 100 }, (args) => {
        invoked.push(args);
      }),
    ).toBe("requested");
    expect(invoked).toEqual([["run", "rerun", "100", "--failed", "--repo", "matrix7095/owlgate"]]);

    expect(
      rerunFailedWorkflowRun({ repo: "matrix7095/owlgate", runId: 100 }, () => {
        throw new Error("HTTP 403: workflow run is already in progress and cannot be rerun");
      }),
    ).toBe("already_running");

    const envSeen: Array<string | undefined> = [];
    expect(
      rerunFailedWorkflowRun({ repo: "matrix7095/owlgate", runId: 100, token: "ghs_actions_write" }, (_args, env) => {
        envSeen.push(env?.["GH_TOKEN"]);
      }),
    ).toBe("requested");
    expect(envSeen).toEqual(["ghs_actions_write"]);

    const attempt1Runs = [{ id: 100, head_sha: sha, status: "completed", conclusion: "failure", run_attempt: 1 }];
    const deny403 = () => {
      throw new Error("HTTP 403: Resource not accessible by personal access token");
    };
    const sched1 = handleFailedReleaseCiCheck(
      { repo: "matrix7095/owlgate", prNumber: 208, headRefOid: sha, eventName: "schedule" },
      { listCiRuns: () => attempt1Runs, rerunFailed: deny403 },
    );
    const sched2 = handleFailedReleaseCiCheck(
      { repo: "matrix7095/owlgate", prNumber: 208, headRefOid: sha, eventName: "schedule" },
      { listCiRuns: () => attempt1Runs, rerunFailed: deny403 },
    );
    expect(sched1).toMatchObject({ exitCode: 0, outcome: "error", runId: 100 });
    expect(sched2).toMatchObject({ exitCode: 0, outcome: "error", runId: 100 });
    expect(sched1.reason).toContain("403");

    expect(
      handleFailedReleaseCiCheck(
        { repo: "matrix7095/owlgate", prNumber: 208, headRefOid: sha, eventName: "workflow_run" },
        { listCiRuns: () => attempt1Runs, rerunFailed: deny403 },
      ),
    ).toMatchObject({ exitCode: 1, outcome: "error", runId: 100 });

    expect(
      handleFailedReleaseCiCheck(
        { repo: "matrix7095/owlgate", prNumber: 208, headRefOid: sha, eventName: "workflow_dispatch" },
        { listCiRuns: () => { throw new Error("HTTP 403: API lookup denied"); } },
      ),
    ).toMatchObject({ exitCode: 1, outcome: "error" });

    expect(
      handleFailedReleaseCiCheck(
        { repo: "matrix7095/owlgate", prNumber: 208, headRefOid: sha, eventName: "schedule" },
        { listCiRuns: () => { throw new Error("HTTP 403: API lookup denied"); } },
      ),
    ).toMatchObject({ exitCode: 0, outcome: "error" });

    expect(
      handleFailedReleaseCiCheck(
        { repo: "matrix7095/owlgate", prNumber: 208, headRefOid: sha, eventName: "workflow_run" },
        { listCiRuns: () => attempt1Runs, rerunFailed: () => "requested" },
      ),
    ).toMatchObject({ exitCode: 0, outcome: "rerun_requested", runId: 100 });

    expect(
      handleFailedReleaseCiCheck(
        { repo: "matrix7095/owlgate", prNumber: 208, headRefOid: sha, eventName: "workflow_run" },
        { listCiRuns: () => attempt1Runs, rerunFailed: () => "already_running" },
      ),
    ).toMatchObject({ exitCode: 0, outcome: "already_running", runId: 100 });
  });

  it("clones git repo templates with nested read-only .git/objects via copyDirectoryRecursiveSync", () => {
    const tpl = createGitRepoTemplate({
      prefix: "owlgate-copy-helper-tpl-",
      files: { "src/a.ts": "export const a = 1;\n" },
    });
    const cloned = cloneGitRepoTemplate(tpl, { prefix: "owlgate-copy-helper-clone-" });
    const extraDest = mkdtempSync(join(tmpdir(), "owlgate-copy-helper-extra-"));
    tempDirs.push(cloned, extraDest);
    try {
      copyDirectoryRecursiveSync(tpl.dir, extraDest);
      expect(readFileSync(join(cloned, "src/a.ts"), "utf8")).toBe("export const a = 1;\n");
      expect(readFileSync(join(extraDest, "src/a.ts"), "utf8")).toBe("export const a = 1;\n");
      expect(execFileSync("git", ["rev-parse", "HEAD"], { cwd: cloned, encoding: "utf8" }).trim()).toBe(tpl.headSha);
      expect(execFileSync("git", ["rev-parse", "HEAD"], { cwd: extraDest, encoding: "utf8" }).trim()).toBe(tpl.headSha);
    } finally {
      tpl.cleanup();
    }
  });
});

describe("release workflow wiring", () => {
  it("pins identical 40-char setup-node SHAs and uses changesets/action v2 inputs guarded to refs/heads/main", () => {
    const ciYml = readFileSync(join(REPO_ROOT, ".github/workflows/ci.yml"), "utf8");
    const governanceYml = readFileSync(join(REPO_ROOT, ".github/workflows/pr-governance.yml"), "utf8");
    const releaseYml = readFileSync(join(REPO_ROOT, ".github/workflows/release.yml"), "utf8");
    const autoMergeYml = readFileSync(join(REPO_ROOT, ".github/workflows/release-auto-merge.yml"), "utf8");

    const ciSetupNode = ciYml.match(/actions\/setup-node@([0-9a-f]+)/)?.[1];
    expect(ciSetupNode).toMatch(/^[0-9a-f]{40}$/);

    for (const yml of [governanceYml, releaseYml, autoMergeYml]) {
      const refs = [...yml.matchAll(/actions\/setup-node@([0-9a-f]+)/g)].map((m) => m[1]);
      expect(refs.length).toBeGreaterThan(0);
      for (const ref of refs) {
        expect(ref).toBe(ciSetupNode);
      }
    }
    for (const yml of [releaseYml, autoMergeYml]) expect(yml).toContain("github.ref == 'refs/heads/main'");

    expect(releaseYml).toContain("version-script: pnpm run version-packages:ci");
    const releaseSteps = YAML.parse(releaseYml).jobs.release.steps as Array<{
      uses?: string; with?: Record<string, string>; run?: string; if?: string;
    }>;
    const action = releaseSteps.find((step) => step.uses?.startsWith("changesets/action@"));
    expect(action?.if).toBeUndefined();
    expect(action?.with?.["publish-script"]).toBe("pnpm run release:publish-github --verify");
    expect(releaseSteps.filter((step) => step.run).map((step) => step.run)).toEqual(["pnpm install --frozen-lockfile"]);
    expect(autoMergeYml).toMatch(/pnpm run verify\s+pnpm run check:install[\s\S]*run: pnpm run release:publish-github/);
    expect(releaseYml).toContain("github-token:");
    expect(releaseYml).toContain("create-github-releases: false");
    expect(releaseYml).not.toMatch(/^\s+version:/m);
    expect(releaseYml).not.toMatch(/^\s+publish:/m);
    expect(releaseYml).not.toContain("schedule:");
    expect(autoMergeYml).toContain("workflow_run:");
    expect(autoMergeYml).toContain("changeset-release/main");
    expect(autoMergeYml).toContain("wait-quiet-window:");
    const autoMergeDoc = YAML.parse(autoMergeYml) as {
      permissions?: Record<string, string>;
      jobs?: {
        "wait-quiet-window"?: { if?: string };
        "auto-merge-release"?: {
          permissions?: Record<string, string>;
          if?: string;
        };
      };
    };
    expect(autoMergeDoc.permissions?.["actions"]).toBe("read");
    expect(autoMergeDoc.jobs?.["auto-merge-release"]?.permissions?.["actions"]).toBe("write");
    expect(autoMergeDoc.jobs?.["auto-merge-release"]?.if).toContain("conclusion == 'failure'");
    expect(autoMergeDoc.jobs?.["auto-merge-release"]?.if).toContain("conclusion == 'timed_out'");
    expect(autoMergeDoc.jobs?.["auto-merge-release"]?.if).toContain("conclusion == 'cancelled'");
    // A macOS job without a machine fails the CI run, so the wait must follow a failed run too.
    expect(autoMergeDoc.jobs?.["wait-quiet-window"]?.if).toContain("conclusion == 'failure'");
    expect(autoMergeYml).toContain("ACTIONS_RERUN_TOKEN: ${{ secrets.GITHUB_TOKEN }}");

    const ciDoc = YAML.parse(ciYml) as {
      jobs?: {
        "verify-release"?: {
          name?: string;
          if?: string;
          strategy?: { matrix?: { os?: string[] } };
          "timeout-minutes"?: number;
          steps?: Array<{ run?: string; "timeout-minutes"?: number }>;
        };
        verify?: {
          strategy?: {
            matrix?: {
              include?: Array<{ os?: string; node?: string; full?: boolean; fetch_depth?: number }>;
            };
          };
          steps?: Array<{ name?: string; with?: Record<string, unknown> }>;
        };
      };
    };
    const includeList = ciDoc.jobs?.verify?.strategy?.matrix?.include ?? [];
    expect(includeList.length).toBeGreaterThan(0);
    const checkoutStep = ciDoc.jobs?.verify?.steps?.find((s) => s.name === "Checkout");
    expect(checkoutStep?.with?.["fetch-depth"]).toBe("${{ matrix.fetch_depth }}");
    for (const entry of includeList) {
      if (entry.full) {
        expect(entry.os).toBe("ubuntu-latest");
        expect(entry.node).toBe("24");
        expect(entry.fetch_depth).toBe(0);
      } else {
        expect(entry.fetch_depth).toBe(1);
      }
    }
    // Without a name of its own, GitHub names each job of the matrix "verify-release (<os>)".
    const release = ciDoc.jobs?.["verify-release"];
    expect(release?.name).toBeUndefined();
    const runsFor = (github: { event_name: string; head_ref?: string }): boolean =>
      (new Function("github", `return ${release?.if}`) as (context: typeof github) => boolean)(github);
    const governance = YAML.parse(governanceYml) as { jobs: { "pr-governance": { name: string } } };
    const ciChecks = (headRef: string) => [
      ...includeList.map((entry) => `Verify (${entry.os} · Node ${entry.node})`),
      ...(runsFor({ event_name: "pull_request", head_ref: headRef })
        ? (release?.strategy?.matrix?.os ?? []).map((os) => `verify-release (${os})`)
        : []),
      governance.jobs["pr-governance"].name,
    ];
    const linuxChecks = ["Verify (ubuntu-latest · Node 24)", "Verify (ubuntu-latest · Node 26)", "PR Governance (ADR & Changeset)"];
    expect(ciChecks("fix/something")).toEqual(linuxChecks);
    expect(ciChecks("changeset-release/main").filter((name) => name !== MACOS_CHECK)).toEqual(DEFAULT_REQUIRED_CHECKS);
    expect(ciChecks("changeset-release/main")).toContain(MACOS_CHECK);
    expect(runsFor({ event_name: "push" })).toBe(false);
    // Hung tests must fail on the step's limit. The job's limit would cancel them, which reads as "no machine" on macOS.
    const testStep = release?.steps?.find((step) => step.run === "pnpm run test");
    expect(release?.["timeout-minutes"]).toBeGreaterThan(testStep?.["timeout-minutes"] ?? Infinity);

    const schemaRepo = mkdtempSync(join(tmpdir(), "owlgate-schema-depth-"));
    try {
      execFileSync("git", ["init", "--template=", "-b", "main"], { cwd: schemaRepo, stdio: "ignore" });
      execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: schemaRepo, stdio: "ignore" });
      execFileSync("git", ["config", "user.name", "Test"], { cwd: schemaRepo, stdio: "ignore" });
      mkdirSync(join(schemaRepo, "contracts", "schemas"), { recursive: true });
      mkdirSync(join(schemaRepo, ".changeset"), { recursive: true });
      writeFileSync(
        join(schemaRepo, "contracts", "schemas", "sample.schema.json"),
        JSON.stringify({ type: "object", properties: { a: { type: "string" }, b: { type: "string" } }, required: ["a"] }, null, 2),
        "utf8",
      );
      execFileSync("git", ["add", "."], { cwd: schemaRepo, stdio: "ignore" });
      execFileSync("git", ["commit", "-m", "base"], { cwd: schemaRepo, stdio: "ignore" });
      const baseSha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: schemaRepo, encoding: "utf8" }).trim();
      writeFileSync(
        join(schemaRepo, "contracts", "schemas", "sample.schema.json"),
        JSON.stringify({ type: "object", properties: { a: { type: "string" } }, required: ["a"] }, null, 2),
        "utf8",
      );
      execFileSync("git", ["add", "."], { cwd: schemaRepo, stdio: "ignore" });
      execFileSync("git", ["commit", "-m", "breaking schema removal"], { cwd: schemaRepo, stdio: "ignore" });

      const prevSchemas = readGitSchemas(schemaRepo, baseSha);
      expect(prevSchemas.has("sample.schema.json")).toBe(true);
      const nextSchema = JSON.parse(readFileSync(join(schemaRepo, "contracts", "schemas", "sample.schema.json"), "utf8")) as Record<string, unknown>;
      const breaking = diffSchemas("sample.schema.json", prevSchemas.get("sample.schema.json")!, nextSchema);
      expect(breaking.length).toBeGreaterThan(0);
      const coverage = isBreakingSchemaChangeCovered({
        changesetDir: join(schemaRepo, ".changeset"),
        baseVersion: "3.5.0",
        currentVersion: "3.5.0",
      });
      expect(coverage.covered).toBe(false);
    } finally {
      rmSync(schemaRepo, { recursive: true, force: true });
    }
  });
});
