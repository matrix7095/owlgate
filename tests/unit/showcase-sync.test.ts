import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { runCli } from "../../src/apps/cli/index.js";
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
  it.each(["README.md", "README.zh-CN.md"])("checks the Quick Start argv against CLI help in %s", async (file) => {
    const readme = readFileSync(join(process.cwd(), file), "utf8");
    const { version } = JSON.parse(readFileSync(join(process.cwd(), "package.json"), "utf8")) as { version: string };
    expect(readme.split(/\r?\n/).filter((line) => line.startsWith("npm install -g "))).toEqual([
      "npm install -g owlgate",
      "npm install -g https://github.com/matrix7095/owlgate/archive/refs/tags/v" + version + ".tar.gz",
    ]);
    // The README keeps the install lines; the step-by-step commands live in its usage guide.
    const guide = readFileSync(join(process.cwd(), file === "README.md" ? "docs/guide/usage.md" : "docs/guide/usage.zh-CN.md"), "utf8");
    const block = /^## (?:Quick Start|快速开始)\r?\n[\s\S]*?```bash\r?\n([\s\S]*?)```/m.exec(guide);
    const examples = block?.[1]?.split(/\r?\n/).filter((line) => line.startsWith("owlgate ")) ?? [];
    expect(examples).toEqual(["owlgate init", "owlgate doctor", "owlgate policy test", "owlgate review", "owlgate why HEAD"]);
    for (const line of examples) {
      const [, cmd, ...args] = line.split(" ");
      const result = await runCli([cmd!, ...args, "--help", "--json"]);
      expect(result.output.command).toBe("help");
      expect(Object.keys(result.output.data?.["commands"] as object)).toEqual([cmd]);
    }
  });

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

  it("triggers immediately on major bumps, strictly on weeklyDay for minor bumps, and skips off-days/patch/open PR/gh errors", () => {
    expect(
      evaluateShowcasePrecheck({
        syncedVersion: "3.2.2",
        latestVersion: "4.0.0",
        dayOfWeek: 3,
        weeklyDay: 1,
        hasOpenSyncPr: false,
      }),
    ).toMatchObject({ shouldRun: true, reason: "major_bump" });

    expect(
      evaluateShowcasePrecheck({
        syncedVersion: "3.2.2",
        latestVersion: "3.3.0",
        dayOfWeek: 2,
        weeklyDay: 1,
        hasOpenSyncPr: false,
        minorAgeDays: 8,
      }),
    ).toMatchObject({ shouldRun: false, reason: "minor_waiting_weekly_day" });

    expect(
      evaluateShowcasePrecheck({
        syncedVersion: "3.2.2",
        latestVersion: "3.3.0",
        dayOfWeek: 1,
        weeklyDay: 1,
        hasOpenSyncPr: false,
        minorAgeDays: 8,
      }),
    ).toMatchObject({ shouldRun: true, reason: "minor_bump_weekly" });

    expect(
      evaluateShowcasePrecheck({
        syncedVersion: "3.2.2",
        latestVersion: "3.2.9",
        dayOfWeek: 1,
        weeklyDay: 1,
        hasOpenSyncPr: false,
      }),
    ).toMatchObject({ shouldRun: false, reason: "up_to_date" });

    expect(
      evaluateShowcasePrecheck({
        syncedVersion: "3.2.2",
        latestVersion: "4.0.0",
        dayOfWeek: 1,
        weeklyDay: 1,
        hasOpenSyncPr: true,
      }),
    ).toMatchObject({ shouldRun: false, reason: "open_sync_pr_exists" });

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
      guides: {
        architecture: "`owlgate version`, `src/apps/cli/index.ts`, `.owlgate/policy.yaml`, `~/.local/state/owlgate/owlgate.v1.sqlite`, `~/.local/bin/owlgate`, `/usr/local/bin/owlgate`",
        gettingStarted: "`owlgate init` and `owlgate --help`",
        files: new Set(["src/apps/cli/index.ts", "docs/media/improve.gif", "docs/media/improve-zh.gif", "docs/media/review.gif", "docs/media/delegation.gif",
          "docs/media/review-zh.gif", "docs/media/delegation-zh.gif", "docs/media/host.png", "docs/media/host-zh.png",
          "docs/media/model-routing.png", "docs/media/model-routing-zh.png"]),
      },
      readmeEn: [
        "# OwlGate",
        "",
        "> [中文文档](./README.zh-CN.md)",
        "![Improve](./docs/media/improve.gif)",
        "![Review](./docs/media/review.gif)",
        "![Delegation](./docs/media/delegation.gif)",
        "![Host](./docs/media/host.png)",
        "![Model routing](./docs/media/model-routing.png)",
        "",
        "| `owlgate init` | init |",
        "| `owlgate version` | version |",
        "",
        "```bash",
        "owlgate init",
        "owlgate version",
        "```",
        "",
        "```powershell",
        "owlgate init",
        "```",
        "",
        "```console",
        "$ owlgate version",
        "```",
        "",
        "<!-- owlgate:showcase-synced 3.1.0 -->",
      ].join("\n"),
      readmeZh: [
        "# OwlGate",
        "",
        "| `owlgate init` | 初始化 |",
        "![改进](./docs/media/improve-zh.gif)",
        "![审查](./docs/media/review-zh.gif)",
        "![托管](./docs/media/delegation-zh.gif)",
        "![机器](./docs/media/host-zh.png)",
        "![模型](./docs/media/model-routing-zh.png)",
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
    expect(getDayOfWeekInTimezone(new Date("2026-12-06T20:30:00Z"), "Asia/Shanghai")).toBe(1);
  });
});
