import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CLI_COMMANDS } from "../../src/apps/cli/dispatch.js";
import {
  checkDocsConsistency,
  evaluateShowcasePrecheck,
  extractCliCommandsFromDispatch,
  extractSyncedVersion,
  getDayOfWeekInTimezone,
  parseSemver,
  readPngDimensions,
} from "../../tools/showcase-sync.js";

function makePngHeader(width: number, height: number): Buffer {
  const buf = Buffer.alloc(24);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buf, 0);
  buf.write("IHDR", 12, "ascii");
  buf.writeUInt32BE(width, 16);
  buf.writeUInt32BE(height, 20);
  return buf;
}

describe("tools/showcase-sync", () => {
  it("extractCliCommandsFromDispatch matches runtime CLI_COMMANDS keys exactly", () => {
    const src = readFileSync(join(process.cwd(), "src/apps/cli/dispatch.ts"), "utf8");
    expect(extractCliCommandsFromDispatch(src)).toEqual(Object.keys(CLI_COMMANDS));
  });

  it("parses SemVer and watermark comments cleanly", () => {
    expect(parseSemver("3.2.2")).toEqual({ major: 3, minor: 2, patch: 2, prerelease: null });
    expect(parseSemver("4.0.0-rc.1")).toEqual({ major: 4, minor: 0, patch: 0, prerelease: "rc.1" });
    expect(parseSemver("not-a-version")).toBeNull();
    expect(extractSyncedVersion("text\n<!-- owlgate:showcase-synced 3.2.2 -->\n")).toBe("3.2.2");
    expect(extractSyncedVersion("no watermark")).toBeNull();
  });

  it("reads PNG IHDR dimensions and rejects non-PNG buffers", () => {
    expect(readPngDimensions(makePngHeader(1600, 1000))).toEqual({ width: 1600, height: 1000 });
    expect(readPngDimensions(Buffer.from("not a png"))).toBeNull();
  });

  it("triggers immediately on major bumps, weekly (or overdue) on minor bumps, and skips patch/open PR/gh errors", () => {
    // Major bump triggers any weekday
    expect(
      evaluateShowcasePrecheck({
        syncedVersion: "3.2.2",
        latestVersion: "4.0.0",
        dayOfWeek: 3,
        weeklyDay: 1,
        hasOpenSyncPr: false,
      }),
    ).toMatchObject({ shouldRun: true, reason: "major_bump" });

    // Minor bump waits until weeklyDay when fresh
    expect(
      evaluateShowcasePrecheck({
        syncedVersion: "3.2.2",
        latestVersion: "3.3.0",
        dayOfWeek: 3,
        weeklyDay: 1,
        hasOpenSyncPr: false,
        minorAgeDays: 2,
      }),
    ).toMatchObject({ shouldRun: false, reason: "minor_waiting_weekly_day" });

    // Minor bump triggers on weeklyDay
    expect(
      evaluateShowcasePrecheck({
        syncedVersion: "3.2.2",
        latestVersion: "3.3.0",
        dayOfWeek: 1,
        weeklyDay: 1,
        hasOpenSyncPr: false,
        minorAgeDays: 2,
      }),
    ).toMatchObject({ shouldRun: true, reason: "minor_bump_weekly" });

    // Minor bump triggers on any day if missed weekly slot and >= 7 days old
    expect(
      evaluateShowcasePrecheck({
        syncedVersion: "3.2.2",
        latestVersion: "3.3.0",
        dayOfWeek: 4,
        weeklyDay: 1,
        hasOpenSyncPr: false,
        minorAgeDays: 7.2,
      }),
    ).toMatchObject({ shouldRun: true, reason: "minor_bump_overdue" });

    // Patch bump skips even on weeklyDay
    expect(
      evaluateShowcasePrecheck({
        syncedVersion: "3.2.2",
        latestVersion: "3.2.9",
        dayOfWeek: 1,
        weeklyDay: 1,
        hasOpenSyncPr: false,
      }),
    ).toMatchObject({ shouldRun: false, reason: "up_to_date" });

    // Open sync PR skips even on major bump
    expect(
      evaluateShowcasePrecheck({
        syncedVersion: "3.2.2",
        latestVersion: "4.0.0",
        dayOfWeek: 1,
        weeklyDay: 1,
        hasOpenSyncPr: true,
      }),
    ).toMatchObject({ shouldRun: false, reason: "open_sync_pr_exists" });

    // gh failure fails safe to skip
    expect(
      evaluateShowcasePrecheck({
        syncedVersion: "3.2.2",
        latestVersion: "4.0.0",
        dayOfWeek: 1,
        weeklyDay: 1,
        hasOpenSyncPr: false,
        prCheckFailed: true,
      }),
    ).toMatchObject({ shouldRun: false, reason: "pr_check_failed" });
  });

  it("allows valid watermark to differ from package.json version (Version Packages compatibility)", () => {
    const res = checkDocsConsistency({
      cliCommands: ["init", "version"],
      readmeEn: [
        "# OwlGate",
        "",
        "> [中文文档](./README.zh-CN.md)",
        "",
        "| `owlgate init` | init |",
        "| `owlgate version` | version |",
        "",
        "```bash",
        "owlgate init",
        "owlgate version",
        "```",
        "",
        "<!-- owlgate:showcase-synced 3.1.0 -->",
      ].join("\n"),
      readmeZh: [
        "# OwlGate",
        "",
        "| `owlgate init` | 初始化 |",
        "| `owlgate version` | 版本 |",
      ].join("\n"),
      manifest: {
        description: "Policy layer for Oracle + Reviewer workflows on Orca.",
        icon: "assets/icon.png",
        cover: { path: "assets/cover.png", alt: "OwlGate cover." },
      },
      iconPng: makePngHeader(256, 256),
      coverPng: makePngHeader(1600, 1000),
    });
    expect(res.ok).toBe(true);
    expect(res.syncedVersion).toBe("3.1.0");
  });

  it("computes weekday accurately in Asia/Shanghai timezone", () => {
    // 2026-12-06T20:30:00Z is Monday 2026-12-07 04:30 in Asia/Shanghai
    expect(getDayOfWeekInTimezone(new Date("2026-12-06T20:30:00Z"), "Asia/Shanghai")).toBe(1);
  });
});
