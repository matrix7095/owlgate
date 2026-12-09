import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { parseCliArgs } from "../../src/apps/cli/args.js";
import { handleV1Upgrade } from "../../src/apps/cli/commands/upgrade-cmd.js";

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function makeFakeBundleScript(version: string): string {
  return [
    `import fs from "node:fs";`,
    `import path from "node:path";`,
    `const args = process.argv.slice(2);`,
    `if (args[0] === "version") {`,
    `  console.log(JSON.stringify({ schema_version: 1, ok: true, command: "version", protocol_version: 1, data: { version: ${JSON.stringify(version)} } }));`,
    `  process.exit(0);`,
    `}`,
    `if (args[0] === "upgrade" && args[1] === "--sync-assets") {`,
    `  const dir = args[2];`,
    `  fs.mkdirSync(path.join(dir, "policy"), { recursive: true });`,
    `  fs.writeFileSync(path.join(dir, "policy", "l2-rules.yaml"), "version: 1\\nrules: []\\n", "utf8");`,
    `  console.log(JSON.stringify({ schema_version: 1, ok: true, command: "upgrade", protocol_version: 1, data: { synced: true } }));`,
    `  process.exit(0);`,
    `}`,
    `process.exit(0);`,
  ].join("\n");
}

function makeMockFetch(entries: Record<string, { status: number; body: string | Buffer }>): typeof fetch {
  return (async (input: string | URL | Request) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const hit = entries[url];
    if (!hit) {
      return new Response("not found", { status: 404 });
    }
    return new Response(typeof hit.body === "string" ? hit.body : new Uint8Array(hit.body), { status: hit.status });
  }) as typeof fetch;
}

describe("owlgate upgrade command", () => {
  it("supports --check, blocks downgrade without --force, and short-circuits when already up to date", async () => {
    const root = makeTempDir("owlgate-upg-check-");
    const checkUp = await handleV1Upgrade(
      parseCliArgs(["upgrade", "--version", "1.12.0", "--check", "--json"]),
      { cwd: root },
      "1.11.0",
      { installRoot: join(root, "install"), shimDir: join(root, "bin") },
    );
    expect(checkUp.exitCode).toBe(0);
    expect(checkUp.output.data?.["updateAvailable"]).toBe(true);
    expect(checkUp.output.data?.["targetVersion"]).toBe("1.12.0");

    const downgrade = await handleV1Upgrade(
      parseCliArgs(["upgrade", "--version", "1.10.0", "--json"]),
      { cwd: root },
      "1.11.0",
      { installRoot: join(root, "install"), shimDir: join(root, "bin") },
    );
    expect(downgrade.exitCode).toBe(1);
    expect(downgrade.output.ok).toBe(false);
    expect(downgrade.output.error?.code).toBe("DOWNGRADE_BLOCKED");

    const same = await handleV1Upgrade(
      parseCliArgs(["upgrade", "--version", "1.11.0", "--json"]),
      { cwd: root },
      "1.11.0",
      { installRoot: join(root, "install"), shimDir: join(root, "bin") },
    );
    expect(same.exitCode).toBe(0);
    expect(same.output.data?.["updated"]).toBe(false);
  });

  it("downloads, verifies SHA-256 and self-check version, atomically swaps bundle + managed shim, and syncs assets", async () => {
    const root = makeTempDir("owlgate-upg-ok-");
    const installRoot = join(root, "install");
    const shimDir = join(root, "bin");
    const bundleContent = makeFakeBundleScript("1.12.0");
    const digest = createHash("sha256").update(bundleContent, "utf8").digest("hex");
    const base = "https://releases.test/download";

    const fetcher = makeMockFetch({
      [`${base}/v1.12.0/owlgate-1.12.0.mjs`]: { status: 200, body: bundleContent },
      [`${base}/v1.12.0/owlgate-1.12.0.mjs.sha256`]: { status: 200, body: `${digest}  dist/owlgate-1.12.0.mjs\n` },
    });

    const res = await handleV1Upgrade(
      parseCliArgs(["upgrade", "--version", "1.12.0", "--json"]),
      { cwd: root },
      "1.11.0",
      {
        fetcher,
        installRoot,
        shimDir,
        releaseBaseUrl: base,
        currentModulePath: join(installRoot, "bin", "owlgate.bundle.mjs"),
      },
    );

    expect(res.exitCode).toBe(0);
    expect(res.output.ok).toBe(true);
    expect(res.output.data?.["updated"]).toBe(true);
    expect(res.output.data?.["installedVersion"]).toBe("1.12.0");
    expect(res.output.data?.["shimPreserved"]).toBe(false);
    expect(readFileSync(join(installRoot, "bin", "owlgate.bundle.mjs"), "utf8")).toBe(bundleContent);
    expect(existsSync(join(installRoot, "policy", "l2-rules.yaml"))).toBe(true);
    expect(existsSync(join(installRoot, ".install.lock"))).toBe(false);
    const shimFile = join(shimDir, process.platform === "win32" ? "owlgate.cmd" : "owlgate");
    expect(readFileSync(shimFile, "utf8")).toContain("owlgate-plugin-shim");
  });

  it("fails closed on SHA-256 mismatch, version self-check mismatch, active lock, and symlinks, and preserves unmanaged shims", async () => {
    const root = makeTempDir("owlgate-upg-sec-");
    const installRoot = join(root, "install");
    const shimDir = join(root, "bin");
    mkdirSync(join(installRoot, "bin"), { recursive: true });
    mkdirSync(shimDir, { recursive: true });
    writeFileSync(join(installRoot, "bin", "owlgate.bundle.mjs"), "// original v1.11.0", "utf8");
    const base = "https://releases.test/download";

    // 1. SHA-256 mismatch leaves original bundle untouched.
    const badShaRes = await handleV1Upgrade(
      parseCliArgs(["upgrade", "--version", "1.12.0", "--json"]),
      { cwd: root },
      "1.11.0",
      {
        fetcher: makeMockFetch({
          [`${base}/v1.12.0/owlgate-1.12.0.mjs`]: { status: 200, body: makeFakeBundleScript("1.12.0") },
          [`${base}/v1.12.0/owlgate-1.12.0.mjs.sha256`]: { status: 200, body: `${"0".repeat(64)}  dist/owlgate-1.12.0.mjs\n` },
        }),
        installRoot,
        shimDir,
        releaseBaseUrl: base,
      },
    );
    expect(badShaRes.exitCode).toBe(1);
    expect(badShaRes.output.error?.code).toBe("UPGRADE_VERIFY_FAILED");
    expect(readFileSync(join(installRoot, "bin", "owlgate.bundle.mjs"), "utf8")).toBe("// original v1.11.0");

    // 2. Self-check version mismatch fails closed.
    const wrongVerBody = makeFakeBundleScript("1.99.9");
    const wrongVerSha = createHash("sha256").update(wrongVerBody, "utf8").digest("hex");
    const badVerRes = await handleV1Upgrade(
      parseCliArgs(["upgrade", "--version", "1.12.0", "--json"]),
      { cwd: root },
      "1.11.0",
      {
        fetcher: makeMockFetch({
          [`${base}/v1.12.0/owlgate-1.12.0.mjs`]: { status: 200, body: wrongVerBody },
          [`${base}/v1.12.0/owlgate-1.12.0.mjs.sha256`]: { status: 200, body: `${wrongVerSha}  dist/owlgate-1.12.0.mjs\n` },
        }),
        installRoot,
        shimDir,
        releaseBaseUrl: base,
      },
    );
    expect(badVerRes.exitCode).toBe(1);
    expect(badVerRes.output.error?.code).toBe("UPGRADE_VERIFY_FAILED");
    expect(readFileSync(join(installRoot, "bin", "owlgate.bundle.mjs"), "utf8")).toBe("// original v1.11.0");

    // 3. Active .install.lock returns INSTALL_LOCKED.
    const validBody = makeFakeBundleScript("1.12.0");
    const validSha = createHash("sha256").update(validBody, "utf8").digest("hex");
    const validFetch = makeMockFetch({
      [`${base}/v1.12.0/owlgate-1.12.0.mjs`]: { status: 200, body: validBody },
      [`${base}/v1.12.0/owlgate-1.12.0.mjs.sha256`]: { status: 200, body: `${validSha}  dist/owlgate-1.12.0.mjs\n` },
    });
    writeFileSync(join(installRoot, ".install.lock"), String(process.pid), "utf8");
    const lockedRes = await handleV1Upgrade(
      parseCliArgs(["upgrade", "--version", "1.12.0", "--json"]),
      { cwd: root },
      "1.11.0",
      { fetcher: validFetch, installRoot, shimDir, releaseBaseUrl: base },
    );
    expect(lockedRes.exitCode).toBe(1);
    expect(lockedRes.output.error?.code).toBe("INSTALL_LOCKED");
    rmSync(join(installRoot, ".install.lock"), { force: true });

    // 4. Unmanaged shim is preserved.
    const shimFile = join(shimDir, process.platform === "win32" ? "owlgate.cmd" : "owlgate");
    writeFileSync(shimFile, "#!/bin/sh\necho custom-user-shim\n", "utf8");
    const okPreserve = await handleV1Upgrade(
      parseCliArgs(["upgrade", "--version", "1.12.0", "--json"]),
      { cwd: root },
      "1.11.0",
      { fetcher: validFetch, installRoot, shimDir, releaseBaseUrl: base },
    );
    expect(okPreserve.exitCode).toBe(0);
    expect(okPreserve.output.data?.["shimPreserved"]).toBe(true);
    expect(readFileSync(shimFile, "utf8")).toContain("custom-user-shim");

    // 5. Symlinked bundle target is refused on POSIX.
    if (process.platform !== "win32") {
      const symRoot = makeTempDir("owlgate-upg-sym-");
      const target = join(symRoot, "real.mjs");
      writeFileSync(target, "// real", "utf8");
      mkdirSync(join(symRoot, "inst", "bin"), { recursive: true });
      symlinkSync(target, join(symRoot, "inst", "bin", "owlgate.bundle.mjs"));
      const symRes = await handleV1Upgrade(
        parseCliArgs(["upgrade", "--version", "1.12.0", "--json"]),
        { cwd: symRoot },
        "1.11.0",
        { fetcher: validFetch, installRoot: join(symRoot, "inst"), shimDir: join(symRoot, "s"), releaseBaseUrl: base },
      );
      expect(symRes.exitCode).toBe(1);
      expect(symRes.output.error?.code).toBe("UPGRADE_INSTALL_FAILED");
    }
  });

  it("supports --source npm and --sync-assets directly", async () => {
    const root = makeTempDir("owlgate-upg-npm-");
    const calls: Array<{ cmd: string; args: readonly string[] }> = [];
    const npmRes = await handleV1Upgrade(
      parseCliArgs(["upgrade", "--version", "1.12.0", "--source", "npm", "--json"]),
      { cwd: root },
      "1.11.0",
      {
        spawnSyncFn: (cmd, args) => {
          calls.push({ cmd, args });
          return { status: 0, stdout: "", stderr: "" };
        },
      },
    );
    expect(npmRes.exitCode).toBe(0);
    expect(npmRes.output.data?.["method"]).toBe("npm");
    expect(calls[0]?.args).toEqual(["install", "-g", "owlgate@1.12.0"]);

    const syncDir = join(root, "assets");
    const syncRes = await handleV1Upgrade(
      parseCliArgs(["upgrade", "--sync-assets", syncDir, "--json"]),
      { cwd: root },
      "1.11.0",
    );
    expect(syncRes.exitCode).toBe(0);
    expect(existsSync(join(syncDir, "policy", "l2-rules.yaml"))).toBe(true);
    expect(existsSync(join(syncDir, "prompts", "reviewer.md"))).toBe(true);
  });
});
