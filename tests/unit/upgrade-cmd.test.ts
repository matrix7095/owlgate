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
  it("exits 0 with full data and manual instructions for newer, equal, older, and forced equal targets", async () => {
    const requestedUrls: string[] = [];
    const fetcher = makeMockFetch({}, requestedUrls);

    const checkNewer = await handleV1Upgrade(
      parseCliArgs(["upgrade", "--version", "3.2.0", "--check", "--json"]),
      { cwd: process.cwd() },
      "3.1.0",
      { fetcher },
    );
    expect(checkNewer.exitCode).toBe(0);
    expect(checkNewer.output.ok).toBe(true);
    expect(checkNewer.output.data).toMatchObject({
      currentVersion: "3.1.0",
      targetVersion: "3.2.0",
      updateAvailable: true,
      upToDate: false,
      downgrade: false,
      manualOnly: true,
      updated: false,
      commands: { npm: "npm install -g owlgate@3.2.0" },
    });
    expect(checkNewer.plainText).toContain("npm install -g owlgate@3.2.0");

    const defaultNewer = await handleV1Upgrade(
      parseCliArgs(["upgrade", "--version", "3.2.0"]),
      { cwd: process.cwd() },
      "3.1.0",
      { fetcher },
    );
    expect(defaultNewer.exitCode).toBe(0);
    expect(defaultNewer.output.ok).toBe(true);
    expect(defaultNewer.output.data).toMatchObject({
      currentVersion: "3.1.0",
      targetVersion: "3.2.0",
      updateAvailable: true,
      upToDate: false,
      downgrade: false,
      manualOnly: true,
      updated: false,
      commands: { npm: "npm install -g owlgate@3.2.0" },
    });
    expect(defaultNewer.plainText).toContain("npm install -g owlgate@3.2.0");
    expect(defaultNewer.plainText).toContain("Orca");

    const equalRes = await handleV1Upgrade(
      parseCliArgs(["upgrade", "--version", "3.1.0", "--json"]),
      { cwd: process.cwd() },
      "3.1.0",
      { fetcher },
    );
    expect(equalRes.exitCode).toBe(0);
    expect(equalRes.output.ok).toBe(true);
    expect(equalRes.output.data).toMatchObject({
      currentVersion: "3.1.0",
      targetVersion: "3.1.0",
      updateAvailable: false,
      upToDate: true,
      downgrade: false,
      manualOnly: true,
      updated: false,
      commands: { npm: "npm install -g owlgate@3.1.0" },
    });

    const forcedEqual = await handleV1Upgrade(
      parseCliArgs(["upgrade", "--version", "3.1.0", "--force", "--json"]),
      { cwd: process.cwd() },
      "3.1.0",
      { fetcher },
    );
    expect(forcedEqual.exitCode).toBe(0);
    expect(forcedEqual.output.ok).toBe(true);
    expect(forcedEqual.output.data).toMatchObject({
      currentVersion: "3.1.0",
      targetVersion: "3.1.0",
      updateAvailable: false,
      upToDate: true,
      downgrade: false,
      manualOnly: true,
      updated: false,
      commands: { npm: "npm install -g owlgate@3.1.0" },
    });
    expect(forcedEqual.plainText).toContain("npm install -g owlgate@3.1.0");

    const olderRes = await handleV1Upgrade(
      parseCliArgs(["upgrade", "--version", "3.0.0", "--json"]),
      { cwd: process.cwd() },
      "3.1.0",
      { fetcher },
    );
    expect(olderRes.exitCode).toBe(0);
    expect(olderRes.output.ok).toBe(true);
    expect(olderRes.output.data).toMatchObject({
      currentVersion: "3.1.0",
      targetVersion: "3.0.0",
      updateAvailable: false,
      upToDate: false,
      downgrade: true,
      manualOnly: true,
      updated: false,
      commands: { npm: "npm install -g owlgate@3.0.0" },
    });
    expect(olderRes.plainText).toContain("npm install -g owlgate@3.0.0");
    expect(requestedUrls).toEqual([]);
  });

  it("queries only read-only GitHub releases/latest metadata when --version is omitted (with and without --check)", async () => {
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

    const defaultLatest = await handleV1Upgrade(
      parseCliArgs(["upgrade"]),
      { cwd: process.cwd() },
      "3.1.0",
      { fetcher },
    );
    expect(defaultLatest.exitCode).toBe(0);
    expect(defaultLatest.output.ok).toBe(true);
    expect(defaultLatest.output.data).toMatchObject({
      currentVersion: "3.1.0",
      targetVersion: "3.2.0",
      updateAvailable: true,
      upToDate: false,
      downgrade: false,
      manualOnly: true,
      updated: false,
      commands: { npm: "npm install -g owlgate@3.2.0" },
    });
    expect(defaultLatest.plainText).toContain("npm install -g owlgate@3.2.0");

    const checkLatest = await handleV1Upgrade(
      parseCliArgs(["upgrade", "--check", "--json"]),
      { cwd: process.cwd() },
      "3.1.0",
      { fetcher },
    );
    expect(checkLatest.exitCode).toBe(0);
    expect(checkLatest.output.data).toMatchObject({
      currentVersion: "3.1.0",
      targetVersion: "3.2.0",
      updateAvailable: true,
      upToDate: false,
      downgrade: false,
      manualOnly: true,
      updated: false,
    });
    expect(requestedUrls).toEqual([
      "https://api.github.com/repos/matrix7095/owlgate/releases/latest",
      "https://api.github.com/repos/matrix7095/owlgate/releases/latest",
    ]);

    const failRes = await handleV1Upgrade(
      parseCliArgs(["upgrade", "--json"]),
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
