import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { parseCliArgs } from "../../src/apps/cli/args.js";
import { buildNpmUpgradeInvocation, handleV1Upgrade } from "../../src/apps/cli/commands/upgrade-cmd.js";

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

    expect(res.exitCode, JSON.stringify(res.output)).toBe(0);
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

  it("supports --source npm (verifying active CLI version, F1/F2) and --sync-assets directly", async () => {
    const root = makeTempDir("owlgate-upg-npm-");

    // F1: Windows npm invocation uses ComSpec /d /s /c npm.cmd install -g owlgate@<ver>.
    const winInv = buildNpmUpgradeInvocation("win32", "1.12.0", { ComSpec: "C:\\Windows\\System32\\cmd.exe" });
    expect(winInv.command).toBe("C:\\Windows\\System32\\cmd.exe");
    expect(winInv.args).toEqual(["/d", "/s", "/c", "npm.cmd", "install", "-g", "owlgate@1.12.0"]);

    // F1 real Windows execution test: real cmd.exe invoking harmless npm.cmd + owlgate.cmd fixtures on PATH
    // (exercises both explicit --source npm and auto-selected node_modules/owlgate paths).
    if (process.platform === "win32") {
      const winFixtureDir = join(root, "win-npm-path");
      mkdirSync(winFixtureDir, { recursive: true });
      const argsLog = join(root, "win-npm-args.txt");
      writeFileSync(
        join(winFixtureDir, "npm.cmd"),
        `@echo off\r\necho %*>>"${argsLog}"\r\nexit /b 0\r\n`,
        "utf8",
      );
      writeFileSync(
        join(winFixtureDir, "owlgate.cmd"),
        `@echo off\r\necho {"schema_version":1,"ok":true,"command":"version","protocol_version":1,"data":{"version":"1.12.0"}}\r\nexit /b 0\r\n`,
        "utf8",
      );
      const winEnv = { ...process.env, PATH: `${winFixtureDir};${process.env["PATH"] ?? ""}` };

      const winExplicit = await handleV1Upgrade(
        parseCliArgs(["upgrade", "--version", "1.12.0", "--source", "npm", "--json"]),
        { cwd: root, env: winEnv },
        "1.11.0",
      );
      expect(winExplicit.exitCode).toBe(0);
      expect(winExplicit.output.data?.["method"]).toBe("npm");
      expect(winExplicit.output.data?.["installedVersion"]).toBe("1.12.0");

      const winAuto = await handleV1Upgrade(
        parseCliArgs(["upgrade", "--version", "1.12.0", "--json"]),
        { cwd: root, env: winEnv },
        "1.11.0",
        {
          installRoot: join(root, "managed-install"),
          currentModulePath: join(root, "global", "node_modules", "owlgate", "bin", "owlgate.bundle.mjs"),
        },
      );
      expect(winAuto.exitCode).toBe(0);
      expect(winAuto.output.data?.["method"]).toBe("npm");
      const loggedLines = readFileSync(argsLog, "utf8")
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      expect(loggedLines).toHaveLength(2);
      for (const line of loggedLines) {
        expect(line).toBe("install -g owlgate@1.12.0");
      }
    } else {
      // POSIX verification that win32 invocation routes through ComSpec /d /s /c npm.cmd.
      const logFile = join(root, "win-comspec-calls.json");
      const fakeComspec = join(root, "fake-comspec.sh");
      writeFileSync(
        fakeComspec,
        [
          "#!/bin/sh",
          `node -e 'const fs=require("fs"); const f=${JSON.stringify(logFile)}; const prev=fs.existsSync(f)?JSON.parse(fs.readFileSync(f,"utf8")):[]; prev.push(process.argv.slice(1)); fs.writeFileSync(f,JSON.stringify(prev));' "$@"`,
          `if echo "$@" | grep -q "version --json"; then echo '{"schema_version":1,"ok":true,"command":"version","protocol_version":1,"data":{"version":"1.12.0"}}'; fi`,
        ].join("\n"),
        { encoding: "utf8", mode: 0o755 },
      );
      chmodSync(fakeComspec, 0o755);
      const winRealRes = await handleV1Upgrade(
        parseCliArgs(["upgrade", "--version", "1.12.0", "--source", "npm", "--json"]),
        { cwd: root, env: { ...process.env, ComSpec: fakeComspec } },
        "1.11.0",
        { platform: "win32" },
      );
      expect(winRealRes.exitCode).toBe(0);
      expect(winRealRes.output.data?.["installedVersion"]).toBe("1.12.0");
      const seen = JSON.parse(readFileSync(logFile, "utf8")) as string[][];
      expect(seen[0]).toEqual(["/d", "/s", "/c", "npm.cmd", "install", "-g", "owlgate@1.12.0"]);
      expect(seen[1]).toEqual(["/d", "/s", "/c", "owlgate", "version", "--json"]);
    }

    // F4: npm EACCES/local failure classifies as UPGRADE_INSTALL_FAILED, whereas ENOTFOUND classifies as UPGRADE_DOWNLOAD_FAILED.
    const npmEaccesRes = await handleV1Upgrade(
      parseCliArgs(["upgrade", "--version", "1.12.0", "--source", "npm", "--json"]),
      { cwd: root },
      "1.11.0",
      {
        platform: "linux",
        spawnSyncFn: () => ({
          status: 1,
          stdout: "",
          stderr: "npm error code EACCES\nnpm error syscall mkdir\nnpm error path /usr/local/lib/node_modules/owlgate\nnpm error errno -13",
        }),
      },
    );
    expect(npmEaccesRes.exitCode).toBe(1);
    expect(npmEaccesRes.output.error?.code).toBe("UPGRADE_INSTALL_FAILED");

    const npmNetErrRes = await handleV1Upgrade(
      parseCliArgs(["upgrade", "--version", "1.12.0", "--source", "npm", "--json"]),
      { cwd: root },
      "1.11.0",
      {
        platform: "linux",
        spawnSyncFn: () => ({
          status: 1,
          stdout: "",
          stderr: "npm error code ENOTFOUND\nnpm error request to https://registry.npmjs.org/owlgate failed",
        }),
      },
    );
    expect(npmNetErrRes.exitCode).toBe(1);
    expect(npmNetErrRes.output.error?.code).toBe("UPGRADE_DOWNLOAD_FAILED");

    // F2: npm exits 0, active CLI matches target -> succeeds.
    const calls: Array<{ cmd: string; args: readonly string[] }> = [];
    const npmRes = await handleV1Upgrade(
      parseCliArgs(["upgrade", "--version", "1.12.0", "--source", "npm", "--json"]),
      { cwd: root },
      "1.11.0",
      {
        platform: "linux",
        spawnSyncFn: (cmd, args) => {
          calls.push({ cmd, args });
          if (cmd === "owlgate") {
            return {
              status: 0,
              stdout: JSON.stringify({ schema_version: 1, ok: true, command: "version", protocol_version: 1, data: { version: "1.12.0" } }),
              stderr: "",
            };
          }
          return { status: 0, stdout: "", stderr: "" };
        },
      },
    );
    expect(npmRes.exitCode).toBe(0);
    expect(npmRes.output.data?.["method"]).toBe("npm");
    expect(npmRes.output.data?.["installedVersion"]).toBe("1.12.0");
    expect(calls[0]?.args).toEqual(["install", "-g", "owlgate@1.12.0"]);
    expect(calls[1]?.args).toEqual(["version", "--json"]);

    // F2: npm exits 0, but older active shim on PATH still reports 1.11.0 -> fails closed.
    const staleShimRes = await handleV1Upgrade(
      parseCliArgs(["upgrade", "--version", "1.12.0", "--source", "npm", "--json"]),
      { cwd: root },
      "1.11.0",
      {
        platform: "linux",
        spawnSyncFn: (cmd) => {
          if (cmd === "owlgate") {
            return {
              status: 0,
              stdout: JSON.stringify({ schema_version: 1, ok: true, command: "version", protocol_version: 1, data: { version: "1.11.0" } }),
              stderr: "",
            };
          }
          return { status: 0, stdout: "", stderr: "" };
        },
      },
    );
    expect(staleShimRes.exitCode).toBe(1);
    expect(staleShimRes.output.error?.code).toBe("UPGRADE_VERIFY_FAILED");

    // F2: npm exits 0, active CLI version probe fails -> fails closed.
    const probeFailRes = await handleV1Upgrade(
      parseCliArgs(["upgrade", "--version", "1.12.0", "--source", "npm", "--json"]),
      { cwd: root },
      "1.11.0",
      {
        platform: "linux",
        spawnSyncFn: (cmd) => (cmd === "owlgate" ? { status: 1, stdout: "", stderr: "not found" } : { status: 0, stdout: "", stderr: "" }),
      },
    );
    expect(probeFailRes.exitCode).toBe(1);
    expect(probeFailRes.output.error?.code).toBe("UPGRADE_VERIFY_FAILED");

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

  it("preserves ELECTRON_RUN_AS_NODE=1 on Electron-backed shims (F3) and rolls back bundle swap when shim write fails (F5)", async () => {
    const root = makeTempDir("owlgate-upg-f3f5-");
    const base = "https://releases.test/download";
    const v12Body = makeFakeBundleScript("1.12.0");
    const v12Sha = createHash("sha256").update(v12Body, "utf8").digest("hex");
    const fetcher = makeMockFetch({
      [`${base}/v1.12.0/owlgate-1.12.0.mjs`]: { status: 200, body: v12Body },
      [`${base}/v1.12.0/owlgate-1.12.0.mjs.sha256`]: { status: 200, body: `${v12Sha}  dist/owlgate-1.12.0.mjs\n` },
    });

    // F3 (Windows): generated managed .cmd shim sets ELECTRON_RUN_AS_NODE=1.
    const winInstRoot = join(root, "win-install");
    const winRes = await handleV1Upgrade(
      parseCliArgs(["upgrade", "--version", "1.12.0", "--source", "github", "--json"]),
      { cwd: root },
      "1.11.0",
      {
        fetcher,
        platform: "win32",
        nodeBin: "C:\\Program Files\\Orca\\Orca.exe",
        installRoot: winInstRoot,
        shimDir: winInstRoot,
        releaseBaseUrl: base,
        spawnSyncFn: (_cmd, args) => {
          if (args.includes("version")) {
            return {
              status: 0,
              stdout: JSON.stringify({ schema_version: 1, ok: true, command: "version", protocol_version: 1, data: { version: "1.12.0" } }),
              stderr: "",
            };
          }
          return { status: 0, stdout: "{}", stderr: "" };
        },
      },
    );
    expect(winRes.exitCode).toBe(0);
    const winShimText = readFileSync(join(winInstRoot, "owlgate.cmd"), "utf8");
    expect(winShimText).toContain('set "ELECTRON_RUN_AS_NODE=1"');

    // F3 (POSIX): Electron-like binary requires ELECTRON_RUN_AS_NODE=1; fresh shell invocation without it succeeds.
    if (process.platform !== "win32") {
      const electronFake = join(root, "fake-electron");
      writeFileSync(
        electronFake,
        `#!/bin/sh\nif [ "$ELECTRON_RUN_AS_NODE" != "1" ]; then echo "GUI mode rejected" >&2; exit 42; fi\nexec '${process.execPath}' "$@"\n`,
        { encoding: "utf8", mode: 0o755 },
      );
      chmodSync(electronFake, 0o755);

      const eInst = join(root, "electron-install");
      const eShimDir = join(root, "electron-bin");
      mkdirSync(eShimDir, { recursive: true });
      writeFileSync(
        join(eShimDir, "owlgate"),
        `#!/bin/sh\n# owlgate-plugin-shim\nELECTRON_RUN_AS_NODE=1 NODE_USE_ENV_PROXY=1 exec '${electronFake}' '${join(eInst, "bin", "owlgate.bundle.mjs")}' "$@"\n`,
        { encoding: "utf8", mode: 0o755 },
      );
      const eRes = await handleV1Upgrade(
        parseCliArgs(["upgrade", "--version", "1.12.0", "--json"]),
        { cwd: root, env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" } },
        "1.11.0",
        { fetcher, installRoot: eInst, shimDir: eShimDir, nodeBin: electronFake, releaseBaseUrl: base },
      );
      expect(eRes.exitCode).toBe(0);
      const freshEnv = { ...process.env };
      delete freshEnv["ELECTRON_RUN_AS_NODE"];
      const runFresh = spawnSync(join(eShimDir, "owlgate"), ["version", "--json"], {
        env: freshEnv,
        encoding: "utf8",
      });
      expect(runFresh.status).toBe(0);
      expect(JSON.parse(runFresh.stdout).data.version).toBe("1.12.0");

      // F5: Shim write failure after bundle swap rolls back existing v1.11.0 bundle and releases .install.lock.
      if (process.getuid?.() !== 0) {
        const rbInst = join(root, "rb-install");
        const rbShimDir = join(root, "rb-bin");
        mkdirSync(join(rbInst, "bin"), { recursive: true });
        mkdirSync(rbShimDir, { recursive: true });
        const v11Body = makeFakeBundleScript("1.11.0");
        const rbBundle = join(rbInst, "bin", "owlgate.bundle.mjs");
        writeFileSync(rbBundle, v11Body, "utf8");
        writeFileSync(
          join(rbShimDir, "owlgate"),
          `#!/bin/sh\n# owlgate-plugin-shim\nNODE_USE_ENV_PROXY=1 exec '${process.execPath}' '${rbBundle}' "$@"\n`,
          { encoding: "utf8", mode: 0o755 },
        );
        chmodSync(rbShimDir, 0o555);
        try {
          const failRes = await handleV1Upgrade(
            parseCliArgs(["upgrade", "--version", "1.12.0", "--json"]),
            { cwd: root },
            "1.11.0",
            { fetcher, installRoot: rbInst, shimDir: rbShimDir, releaseBaseUrl: base },
          );
          expect(failRes.exitCode).toBe(1);
          expect(failRes.output.error?.code).toBe("UPGRADE_INSTALL_FAILED");
          // Original v1.11.0 bundle must be restored and runnable, and .install.lock released.
          expect(readFileSync(rbBundle, "utf8")).toBe(v11Body);
          const origRun = spawnSync(process.execPath, [rbBundle, "version", "--json"], { encoding: "utf8" });
          expect(origRun.status).toBe(0);
          expect(JSON.parse(origRun.stdout).data.version).toBe("1.11.0");
          expect(existsSync(join(rbInst, ".install.lock"))).toBe(false);
        } finally {
          chmodSync(rbShimDir, 0o755);
        }

        // F5 first-time install rollback: newly created bundle is removed on shim failure and lock is released.
        const firstInst = join(root, "first-install");
        const firstShimDir = join(root, "first-bin");
        mkdirSync(firstShimDir, { recursive: true });
        chmodSync(firstShimDir, 0o555);
        try {
          const firstFail = await handleV1Upgrade(
            parseCliArgs(["upgrade", "--version", "1.12.0", "--json"]),
            { cwd: root },
            "1.11.0",
            { fetcher, installRoot: firstInst, shimDir: firstShimDir, releaseBaseUrl: base },
          );
          expect(firstFail.exitCode).toBe(1);
          expect(existsSync(join(firstInst, "bin", "owlgate.bundle.mjs"))).toBe(false);
          expect(existsSync(join(firstInst, ".install.lock"))).toBe(false);
        } finally {
          chmodSync(firstShimDir, 0o755);
        }
      }
    }
  });
});
