import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { extractChangelogSection } from "../../tools/publish-github-release.js";
import { evaluateQuietWindowMerge, type ReleasePullRequestInfo } from "../../tools/release-window.js";
import { syncVersionFiles } from "../../tools/sync-version.js";

const tempDirs: string[] = [];
afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("syncVersionFiles", () => {
  it("synchronizes all version files and CHANGELOG heading idempotently", () => {
    const root = mkdtempSync(join(tmpdir(), "owlgate-sync-ver-"));
    tempDirs.push(root);
    mkdirSync(join(root, "src/apps/cli"), { recursive: true });
    mkdirSync(join(root, "src/apps/plugin"), { recursive: true });
    mkdirSync(join(root, "tests/contract"), { recursive: true });

    writeFileSync(join(root, "package.json"), JSON.stringify({ name: "owlgate", version: "0.3.1" }, null, 2), "utf8");
    writeFileSync(join(root, "orca-plugin.json"), JSON.stringify({ id: "owlgate", version: "0.3.0" }, null, 2), "utf8");
    writeFileSync(
      join(root, "package-lock.json"),
      JSON.stringify({ name: "owlgate", version: "0.3.0", packages: { "": { name: "owlgate", version: "0.3.0" } } }, null, 2),
      "utf8",
    );
    writeFileSync(join(root, "src/apps/cli/dispatch.ts"), 'export const CLI_VERSION = "0.3.0";\n', "utf8");
    writeFileSync(join(root, "src/apps/plugin/orca-env.ts"), 'export const DEFAULT_RELEASE_TAG = "v0.3.0";\n', "utf8");
    writeFileSync(join(root, "tests/contract/cli-golden.test.ts"), '      data: {\n        version: "0.3.0",\n      },\n', "utf8");
    writeFileSync(join(root, "CHANGELOG.md"), "# Changelog\n\n## 0.3.1\n\n### Patch Changes\n\n- fix: small bug\n\n## 0.3.0 (2026-12-07)\n", "utf8");

    const first = syncVersionFiles(root, { date: "2026-12-08", skipBuild: true });
    expect(first.version).toBe("0.3.1");
    expect(first.tag).toBe("v0.3.1");
    expect(first.updatedFiles).toEqual([
      "orca-plugin.json",
      "package-lock.json",
      "src/apps/cli/dispatch.ts",
      "src/apps/plugin/orca-env.ts",
      "tests/contract/cli-golden.test.ts",
      "CHANGELOG.md",
    ]);

    expect(JSON.parse(readFileSync(join(root, "orca-plugin.json"), "utf8")).version).toBe("0.3.1");
    expect(JSON.parse(readFileSync(join(root, "package-lock.json"), "utf8")).packages[""].version).toBe("0.3.1");
    expect(readFileSync(join(root, "src/apps/cli/dispatch.ts"), "utf8")).toContain('CLI_VERSION = "0.3.1"');
    expect(readFileSync(join(root, "src/apps/plugin/orca-env.ts"), "utf8")).toContain('DEFAULT_RELEASE_TAG = "v0.3.1"');
    expect(readFileSync(join(root, "tests/contract/cli-golden.test.ts"), "utf8")).toContain('version: "0.3.1"');
    expect(readFileSync(join(root, "CHANGELOG.md"), "utf8")).toContain("## 0.3.1 (2026-12-08)");

    const second = syncVersionFiles(root, { date: "2026-12-08", skipBuild: true });
    expect(second.updatedFiles).toEqual([]);
  });
});

describe("extractChangelogSection", () => {
  it("extracts only the requested version section", () => {
    const md = [
      "# Changelog",
      "",
      "## 0.3.1 (2026-12-08)",
      "",
      "### Patch Changes",
      "",
      "- fix: thing",
      "",
      "## 0.3.0 (2026-12-07)",
      "",
      "### Minor Changes",
      "",
      "- feat: older",
    ].join("\n");
    expect(extractChangelogSection(md, "0.3.1")).toBe("### Patch Changes\n\n- fix: thing");
    expect(extractChangelogSection(md, "9.9.9")).toBe("Release v9.9.9");
  });
});

describe("evaluateQuietWindowMerge", () => {
  const nowMs = Date.parse("2026-12-07T12:00:00.000Z");
  const readyPr: ReleasePullRequestInfo = {
    number: 20,
    headRefOid: "abc123def456",
    updatedAt: "2026-12-07T11:30:00.000Z",
    mergeable: "MERGEABLE",
    isDraft: false,
    statusCheckRollup: [{ name: "CI/Verify", status: "COMPLETED", conclusion: "SUCCESS" }],
  };

  it("approves merge when PR and main are quiet, mergeable, and green", () => {
    expect(
      evaluateQuietWindowMerge({
        pr: readyPr,
        mainHeadCommitAt: "2026-12-07T11:25:00.000Z",
        activeReleaseRuns: 0,
        quietMinutes: 20,
        nowMs,
      }),
    ).toMatchObject({ shouldMerge: true, prNumber: 20, headRefOid: "abc123def456" });
  });

  it("blocks merge on missing PR, draft, active release run, non-mergeable state, failing/pending checks, or active quiet window", () => {
    expect(
      evaluateQuietWindowMerge({ pr: null, mainHeadCommitAt: null, activeReleaseRuns: 0, quietMinutes: 20, nowMs }),
    ).toMatchObject({ shouldMerge: false, code: "NO_RELEASE_PR" });

    expect(
      evaluateQuietWindowMerge({ pr: { ...readyPr, isDraft: true }, mainHeadCommitAt: null, activeReleaseRuns: 0, quietMinutes: 20, nowMs }),
    ).toMatchObject({ shouldMerge: false, code: "PR_DRAFT" });

    expect(
      evaluateQuietWindowMerge({ pr: readyPr, mainHeadCommitAt: null, activeReleaseRuns: 1, quietMinutes: 20, nowMs }),
    ).toMatchObject({ shouldMerge: false, code: "RELEASE_WORKFLOW_ACTIVE" });

    expect(
      evaluateQuietWindowMerge({ pr: { ...readyPr, mergeable: "CONFLICTING" }, mainHeadCommitAt: null, activeReleaseRuns: 0, quietMinutes: 20, nowMs }),
    ).toMatchObject({ shouldMerge: false, code: "NOT_MERGEABLE" });

    expect(
      evaluateQuietWindowMerge({
        pr: { ...readyPr, statusCheckRollup: [{ name: "CI", status: "COMPLETED", conclusion: "FAILURE" }] },
        mainHeadCommitAt: null,
        activeReleaseRuns: 0,
        quietMinutes: 20,
        nowMs,
      }),
    ).toMatchObject({ shouldMerge: false, code: "CHECK_FAILED" });

    expect(
      evaluateQuietWindowMerge({
        pr: { ...readyPr, statusCheckRollup: [{ name: "CI", status: "IN_PROGRESS", conclusion: null }] },
        mainHeadCommitAt: null,
        activeReleaseRuns: 0,
        quietMinutes: 20,
        nowMs,
      }),
    ).toMatchObject({ shouldMerge: false, code: "CHECK_PENDING" });

    expect(
      evaluateQuietWindowMerge({
        pr: { ...readyPr, updatedAt: "2026-12-07T11:50:00.000Z" },
        mainHeadCommitAt: "2026-12-07T11:00:00.000Z",
        activeReleaseRuns: 0,
        quietMinutes: 20,
        nowMs,
      }),
    ).toMatchObject({ shouldMerge: false, code: "PR_QUIET_WINDOW_ACTIVE" });

    expect(
      evaluateQuietWindowMerge({
        pr: readyPr,
        mainHeadCommitAt: "2026-12-07T11:55:00.000Z",
        activeReleaseRuns: 0,
        quietMinutes: 20,
        nowMs,
      }),
    ).toMatchObject({ shouldMerge: false, code: "MAIN_QUIET_WINDOW_ACTIVE" });
  });
});
