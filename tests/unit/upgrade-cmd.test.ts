import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseCliArgs } from "../../src/apps/cli/args.js";
import { handleV1Upgrade } from "../../src/apps/cli/commands/upgrade-cmd.js";

function makeMockFetch(
  entries: Record<string, { status: number; body: string }>,
  requestedUrls: string[] = [],
): typeof fetch {
  return (async (input: string | URL | Request) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    requestedUrls.push(url);
    const hit = entries[url];
    if (!hit) {
      return new Response("not found", { status: 404 });
    }
    return new Response(hit.body, { status: hit.status });
  }) as typeof fetch;
}

describe("owlgate upgrade command (read-only check & manual instructions)", () => {
  it("supports --check, blocks downgrade without --force, and short-circuits when already up to date", async () => {
    const checkUp = await handleV1Upgrade(
      parseCliArgs(["upgrade", "--version", "3.2.0", "--check", "--json"]),
      { cwd: process.cwd() },
      "3.1.0",
    );
    expect(checkUp.exitCode).toBe(0);
    expect(checkUp.output.ok).toBe(true);
    expect(checkUp.output.data?.["updateAvailable"]).toBe(true);
    expect(checkUp.output.data?.["targetVersion"]).toBe("3.2.0");
    expect(checkUp.output.data?.["manualOnly"]).toBe(true);
    expect(checkUp.output.data?.["updated"]).toBe(false);
    expect((checkUp.output.data?.["commands"] as { npm?: string })?.npm).toBe("npm install -g owlgate@3.2.0");

    const downgrade = await handleV1Upgrade(
      parseCliArgs(["upgrade", "--version", "3.0.0", "--json"]),
      { cwd: process.cwd() },
      "3.1.0",
    );
    expect(downgrade.exitCode).toBe(1);
    expect(downgrade.output.ok).toBe(false);
    expect(downgrade.output.error?.code).toBe("DOWNGRADE_BLOCKED");
    expect(downgrade.output.error?.next_command).toBe("npm install -g owlgate@3.0.0");

    const same = await handleV1Upgrade(
      parseCliArgs(["upgrade", "--version", "3.1.0", "--json"]),
      { cwd: process.cwd() },
      "3.1.0",
    );
    expect(same.exitCode).toBe(0);
    expect(same.output.ok).toBe(true);
    expect(same.output.data?.["upToDate"]).toBe(true);
    expect(same.output.data?.["updated"]).toBe(false);
  });

  it("returns UPGRADE_MANUAL_REQUIRED with manual instructions without downloading or executing bundles", async () => {
    const requestedUrls: string[] = [];
    const fetcher = makeMockFetch({}, requestedUrls);

    const res = await handleV1Upgrade(
      parseCliArgs(["upgrade", "--version", "3.2.0", "--json"]),
      { cwd: process.cwd() },
      "3.1.0",
      { fetcher },
    );
    expect(res.exitCode).toBe(1);
    expect(res.output.ok).toBe(false);
    expect(res.output.error?.code).toBe("UPGRADE_MANUAL_REQUIRED");
    expect(res.output.error?.next_command).toBe("npm install -g owlgate@3.2.0");
    expect(res.plainText).toContain("npm install -g owlgate@3.2.0");
    expect(res.plainText).toContain("Orca");
    expect(requestedUrls).toEqual([]);

    const forcedSame = await handleV1Upgrade(
      parseCliArgs(["upgrade", "--version", "3.1.0", "--force", "--json"]),
      { cwd: process.cwd() },
      "3.1.0",
      { fetcher },
    );
    expect(forcedSame.exitCode).toBe(1);
    expect(forcedSame.output.error?.code).toBe("UPGRADE_MANUAL_REQUIRED");
    expect(requestedUrls).toEqual([]);
  });

  it("queries only read-only GitHub releases/latest metadata when --version is omitted", async () => {
    const requestedUrls: string[] = [];
    const fetcher = makeMockFetch(
      {
        "https://api.github.com/repos/matrix7095/owlgate/releases/latest": {
          status: 200,
          body: JSON.stringify({ tag_name: "v3.2.0" }),
        },
      },
      requestedUrls,
    );

    const checkRes = await handleV1Upgrade(
      parseCliArgs(["upgrade", "--check", "--json"]),
      { cwd: process.cwd() },
      "3.1.0",
      { fetcher },
    );
    expect(checkRes.exitCode).toBe(0);
    expect(checkRes.output.data?.["targetVersion"]).toBe("3.2.0");
    expect(checkRes.output.data?.["updateAvailable"]).toBe(true);
    expect(requestedUrls).toEqual(["https://api.github.com/repos/matrix7095/owlgate/releases/latest"]);

    const failRes = await handleV1Upgrade(
      parseCliArgs(["upgrade", "--check", "--json"]),
      { cwd: process.cwd() },
      "3.1.0",
      { fetcher: makeMockFetch({}) },
    );
    expect(failRes.exitCode).toBe(1);
    expect(failRes.output.error?.code).toBe("UPGRADE_CHECK_FAILED");
  });

  it("validates flags, detects npm install path, and refuses legacy --sync-assets writes", async () => {
    const badVer = await handleV1Upgrade(
      parseCliArgs(["upgrade", "--version", "not-a-semver", "--json"]),
      { cwd: process.cwd() },
      "3.1.0",
    );
    expect(badVer.exitCode).toBe(2);
    expect(badVer.output.error?.code).toBe("INVALID_VERSION");

    const badSrc = await handleV1Upgrade(
      parseCliArgs(["upgrade", "--source", "bogus", "--version", "3.2.0", "--check", "--json"]),
      { cwd: process.cwd() },
      "3.1.0",
    );
    expect(badSrc.exitCode).toBe(2);
    expect(badSrc.output.error?.code).toBe("INVALID_ARGUMENT");

    const npmDetected = await handleV1Upgrade(
      parseCliArgs(["upgrade", "--version", "3.2.0", "--check", "--json"]),
      { cwd: process.cwd() },
      "3.1.0",
      {
        installRoot: join(process.cwd(), ".fake-install"),
        currentModulePath: "/usr/local/lib/node_modules/owlgate/bin/owlgate.bundle.mjs",
      },
    );
    expect(npmDetected.exitCode).toBe(0);
    expect(npmDetected.output.data?.["method"]).toBe("npm");

    const syncAssetsRes = await handleV1Upgrade(
      parseCliArgs(["upgrade", "--sync-assets", "/tmp/unused", "--json"]),
      { cwd: process.cwd() },
      "3.1.0",
    );
    expect(syncAssetsRes.exitCode).toBe(1);
    expect(syncAssetsRes.output.error?.code).toBe("UPGRADE_MANUAL_REQUIRED");
  });
});
