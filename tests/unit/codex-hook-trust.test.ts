import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  canonicalCodexHooksJsonPath,
  defaultCodexFallbackDirs,
  defaultTrustedGitRoots,
  filterTrustedPath,
  grantCodexHookTrust,
  hashCodexHookIdentity,
  resolveCodexExecutable,
  resolveCodexLaunchSpec,
  resolveGuidanceLauncher,
  type CodexRpcSession,
  type LauncherResolveInput,
} from "../../src/adapters/fs/codex-hook-trust.js";
import { trustInstalledCodexHooks } from "../../src/adapters/fs/client-hooks.js";
import { buildGuidanceStatus, handleGuidance } from "../../src/apps/cli/commands/guidance-cmd.js";
import { runRemoteGuidanceAction } from "../../src/apps/plugin/remote-host-service.js";
import {
  buildGuidanceHookCommand,
  formatCodexTrustReceipt,
  inspectCodexHooks,
  isActiveOwlgateHookCommand,
  mergeCodexHooksWithSlots,
  type CodexHookSlot,
} from "../../src/kernel/guidance.js";

const posix = process.platform !== "win32";

const tmps: string[] = [];
function tmp(): string {
  const d = mkdtempSync(join(tmpdir(), "owlgate-codex-trust-"));
  tmps.push(d);
  return d;
}
afterEach(() => {
  for (const d of tmps.splice(0)) rmSync(d, { recursive: true, force: true });
});

function file(p: string, content = "", mode = 0o644): string {
  mkdirSync(join(p, ".."), { recursive: true });
  writeFileSync(p, content);
  chmodSync(p, mode);
  return p;
}

function gitDir(root: string): string {
  const d = join(root, "sys");
  file(join(d, "git"), "#!/bin/sh\necho TRUSTED-GIT\n", 0o755);
  return d;
}

function npmGlobalFixture(root: string): LauncherResolveInput {
  const interp = file(join(root, "prefix", "bin", "node"), "", 0o755);
  const pkg = join(root, "prefix", "lib", "node_modules", "owlgate");
  file(join(pkg, "package.json"), JSON.stringify({ name: "owlgate" }));
  const entry = file(join(pkg, "dist", "owlgate.mjs"));
  return {
    platform: "linux",
    execPath: interp,
    electron: false,
    moduleFile: entry,
    homeDir: join(root, "home"),
    orcaUserDataDir: join(root, "orca"),
    pathEnv: gitDir(root),
  };
}

describe.skipIf(!posix)("resolveGuidanceLauncher", () => {
  it("accepts the managed install, an installed Orca plugin worker, and a global npm install", () => {
    const root = tmp();
    const interp = file(join(root, "runtime", "node"), "", 0o755);
    const home = join(root, "home");
    const managed = file(join(home, ".local", "share", "owlgate", "bin", "owlgate.bundle.mjs"));
    const sys = gitDir(root);
    const common = { homeDir: home, orcaUserDataDir: join(root, "orca"), pathEnv: sys };
    const path = `${realpathSync(sys)}:/usr/bin:/bin`;
    const r1 = resolveGuidanceLauncher({ platform: "linux", execPath: interp, electron: false, moduleFile: managed, ...common });
    expect(r1).toEqual({ ok: true, launcher: { interp: realpathSync(interp), entry: realpathSync(managed), electron: false, path } });

    const pluginBin = join(root, "orca", "plugins", "owlgate-1", "bin");
    const worker = file(join(pluginBin, "owlgate-worker.bundle.mjs"));
    const bundle = file(join(pluginBin, "owlgate.bundle.mjs"));
    const r2 = resolveGuidanceLauncher({ platform: "linux", execPath: interp, electron: true, moduleFile: worker, ...common });
    expect(r2).toEqual({ ok: true, launcher: { interp: realpathSync(interp), entry: realpathSync(bundle), electron: true, path } });

    const versionedBin = join(root, "orca", "plugins", "matrix7095.owlgate", "a1b2c3d4e5f6", "bin");
    const versionedWorker = file(join(versionedBin, "owlgate-worker.bundle.mjs"));
    const versionedBundle = file(join(versionedBin, "owlgate.bundle.mjs"));
    const r2Versioned = resolveGuidanceLauncher({
      platform: "linux",
      execPath: interp,
      electron: true,
      moduleFile: versionedWorker,
      ...common,
    });
    expect(r2Versioned).toEqual({
      ok: true,
      launcher: { interp: realpathSync(interp), entry: realpathSync(versionedBundle), electron: true, path },
    });

    const tooDeepBin = join(root, "orca", "plugins", "matrix7095.owlgate", "a1b2c3d4e5f6", "nested", "bin");
    const tooDeepWorker = file(join(tooDeepBin, "owlgate-worker.bundle.mjs"));
    file(join(tooDeepBin, "owlgate.bundle.mjs"));
    expect(
      resolveGuidanceLauncher({ platform: "linux", execPath: interp, electron: true, moduleFile: tooDeepWorker, ...common }).ok,
    ).toBe(false);

    const r3 = resolveGuidanceLauncher(npmGlobalFixture(root));
    expect(r3.ok).toBe(true);
  });

  it("refuses checkouts, dev/lookalike plugin dirs, project-local npm installs, project interpreters and unsafe paths", () => {
    const root = tmp();
    const interp = file(join(root, "runtime", "node"), "", 0o755);
    const home = join(root, "home");
    const base = { platform: "linux" as const, execPath: interp, electron: false, homeDir: home, orcaUserDataDir: join(root, "orca"), pathEnv: gitDir(root) };

    mkdirSync(join(root, "checkout", ".git"), { recursive: true });
    const co = file(join(root, "checkout", "bin", "owlgate.bundle.mjs"));
    expect(resolveGuidanceLauncher({ ...base, moduleFile: co }).ok).toBe(false);

    const fakeWorker = file(join(root, "elsewhere", ".config", "orca", "plugins", "x", "bin", "owlgate-worker.bundle.mjs"));
    file(join(root, "elsewhere", ".config", "orca", "plugins", "x", "bin", "owlgate.bundle.mjs"));
    expect(resolveGuidanceLauncher({ ...base, moduleFile: fakeWorker }).ok).toBe(false);

    const localPkg = join(root, "project", "node_modules", "owlgate");
    file(join(localPkg, "package.json"), JSON.stringify({ name: "owlgate" }));
    const localEntry = file(join(localPkg, "dist", "owlgate.mjs"));
    expect(resolveGuidanceLauncher({ ...base, moduleFile: localEntry }).ok).toBe(false);

    const managed = file(join(home, ".local", "share", "owlgate", "bin", "owlgate.bundle.mjs"));
    mkdirSync(join(root, "proj", ".git"), { recursive: true });
    const projNode = file(join(root, "proj", "tools", "node"), "", 0o755);
    expect(resolveGuidanceLauncher({ ...base, execPath: projNode, moduleFile: managed }).ok).toBe(false);

    expect(resolveGuidanceLauncher({ ...base, platform: "win32", moduleFile: managed }).ok).toBe(false);

    const q = file(join(root, "it's", "node"), "", 0o755);
    expect(resolveGuidanceLauncher({ ...base, execPath: q, moduleFile: managed }).ok).toBe(false);

    expect(resolveGuidanceLauncher({ ...base, moduleFile: file(join(root, "src", "x.ts")) }).ok).toBe(false);

    mkdirSync(join(root, "other-checkout", ".git"), { recursive: true });
    file(join(root, "other-checkout", "tools", "git"), "", 0o755);
    expect(resolveGuidanceLauncher({ ...base, moduleFile: managed, pathEnv: join(root, "other-checkout", "tools") }).ok).toBe(false);
    const r = resolveGuidanceLauncher({ ...base, moduleFile: managed, pathEnv: `${join(root, "other-checkout", "tools")}:${gitDir(root)}` });
    expect(r.ok && r.launcher.path.startsWith(realpathSync(join(root, "sys")))).toBe(true);
  });

  it("allows Homebrew Cellar layout and nvm/asdf roots even when the package manager has a .git directory", () => {
    const root = tmp();
    const home = join(root, "home");
    const hb = join(root, "homebrew");
    mkdirSync(join(hb, ".git"), { recursive: true });
    const cellarNode = file(join(hb, "Cellar", "node", "24.0.0", "bin", "node"), "", 0o755);
    const cellarGit = file(join(hb, "Cellar", "git", "2.48.0", "bin", "git"), "#!/bin/sh\n", 0o755);
    mkdirSync(join(hb, "bin"), { recursive: true });
    symlinkSync(cellarNode, join(hb, "bin", "node"));
    symlinkSync(cellarGit, join(hb, "bin", "git"));
    const hbPkg = join(hb, "lib", "node_modules", "owlgate");
    file(join(hbPkg, "package.json"), JSON.stringify({ name: "owlgate" }));
    const hbEntry = file(join(hbPkg, "dist", "owlgate.mjs"));

    const hbLauncher = resolveGuidanceLauncher({
      platform: "darwin",
      execPath: join(hb, "bin", "node"),
      electron: false,
      moduleFile: hbEntry,
      homeDir: home,
      orcaUserDataDir: join(root, "orca"),
      pathEnv: join(hb, "bin"),
      trustedGitRoots: [hb],
    });
    expect(hbLauncher.ok).toBe(true);

    // Nested repo inside Homebrew must still be rejected.
    mkdirSync(join(hb, "evil-repo", ".git"), { recursive: true });
    const evilEntry = file(join(hb, "evil-repo", "bin", "owlgate.bundle.mjs"));
    expect(
      resolveGuidanceLauncher({
        platform: "darwin",
        execPath: join(hb, "bin", "node"),
        electron: false,
        moduleFile: evilEntry,
        homeDir: home,
        orcaUserDataDir: join(root, "orca"),
        pathEnv: join(hb, "bin"),
        trustedGitRoots: [hb],
      }).ok,
    ).toBe(false);

    // nvm install (~/.nvm/.git) with per-version global npm prefix works.
    mkdirSync(join(home, ".nvm", ".git"), { recursive: true });
    const nvmPrefix = join(home, ".nvm", "versions", "node", "v24.1.0");
    const nvmNode = file(join(nvmPrefix, "bin", "node"), "", 0o755);
    const nvmPkg = join(nvmPrefix, "lib", "node_modules", "owlgate");
    file(join(nvmPkg, "package.json"), JSON.stringify({ name: "owlgate" }));
    const nvmEntry = file(join(nvmPkg, "dist", "owlgate.mjs"));
    const nvmLauncher = resolveGuidanceLauncher({
      platform: "darwin",
      execPath: nvmNode,
      electron: false,
      moduleFile: nvmEntry,
      homeDir: home,
      orcaUserDataDir: join(root, "orca"),
      pathEnv: gitDir(root),
    });
    expect(nvmLauncher.ok).toBe(true);
  });
});

describe.skipIf(!posix)("resolveCodexLaunchSpec and symlink shim handling", () => {
  it("finds Codex under Homebrew/nvm/asdf .git roots while rejecting nested, spoofed, symlinked, and parent repos", () => {
    const root = tmp();
    const home = join(root, "home");
    const hb = join(root, "homebrew");
    mkdirSync(join(hb, ".git"), { recursive: true });
    const caskCodex = file(join(hb, "Caskroom", "codex", "0.1.0", "codex"), "#!/bin/sh\n", 0o755);
    mkdirSync(join(hb, "bin"), { recursive: true });
    symlinkSync(caskCodex, join(hb, "bin", "codex"));

    const hbRes = resolveCodexLaunchSpec({
      pathEnv: `${join(hb, "bin")}:${join(hb, "bin")}`,
      platform: "darwin",
      homeDir: home,
      trustedGitRoots: [hb],
      fallbackDirs: [],
    });
    expect(hbRes).toEqual({
      ok: true,
      spec: { codexPath: join(hb, "bin", "codex"), trustedPath: [join(hb, "bin")] },
    });

    // Nested repo inside Homebrew is rejected.
    mkdirSync(join(hb, "nested-repo", ".git"), { recursive: true });
    file(join(hb, "nested-repo", "bin", "codex"), "#!/bin/sh\n", 0o755);
    const nestedRes = resolveCodexLaunchSpec({
      pathEnv: join(hb, "nested-repo", "bin"),
      platform: "darwin",
      homeDir: home,
      trustedGitRoots: [hb],
      fallbackDirs: [],
    });
    expect(nestedRes.ok).toBe(false);
    if (!nestedRes.ok) {
      expect(nestedRes.reason).toContain("codex executable not found");
      expect(nestedRes.reason).toContain("skipped candidate inside git repository");
    }

    // Fake .nvm/.git inside an untrusted repo is rejected.
    mkdirSync(join(root, "evil", ".git"), { recursive: true });
    mkdirSync(join(root, "evil", ".nvm", ".git"), { recursive: true });
    file(join(root, "evil", ".nvm", "versions", "node", "v24.0.0", "bin", "codex"), "#!/bin/sh\n", 0o755);
    const spoofedRes = resolveCodexLaunchSpec({
      pathEnv: join(root, "evil", ".nvm", "versions", "node", "v24.0.0", "bin"),
      platform: "darwin",
      homeDir: home,
      fallbackDirs: [],
    });
    expect(spoofedRes.ok).toBe(false);

    // Symlink inside a trusted dir pointing into an untrusted git repo is rejected.
    const safeBin = join(root, "safe-bin");
    mkdirSync(safeBin, { recursive: true });
    const evilBin = file(join(root, "evil", "bin", "codex"), "#!/bin/sh\n", 0o755);
    symlinkSync(evilBin, join(safeBin, "codex"));
    expect(resolveCodexExecutable([safeBin], defaultTrustedGitRoots(home))).toBeNull();

    // Untrusted parent .git above a trusted ~/.nvm/.git root is rejected.
    const parentRepo = join(root, "parent-repo");
    mkdirSync(join(parentRepo, ".git"), { recursive: true });
    const wrappedHome = join(parentRepo, "home");
    mkdirSync(join(wrappedHome, ".nvm", ".git"), { recursive: true });
    const wrappedBin = join(wrappedHome, ".nvm", "versions", "node", "v24.0.0", "bin");
    file(join(wrappedBin, "codex"), "#!/bin/sh\n", 0o755);
    expect(filterTrustedPath(wrappedBin, defaultTrustedGitRoots(wrappedHome))).toEqual([]);
  });

  it("preserves the invocation path for mise/volta multi-call symlink shims so argv[0] stays codex", () => {
    const root = tmp();
    const multiTool = file(join(root, "bin", "mise"), "#!/bin/sh\nprintf '%s' \"$0\"\n", 0o755);
    const shimDir = join(root, "shims");
    mkdirSync(shimDir, { recursive: true });
    const shimPath = join(shimDir, "codex");
    symlinkSync(multiTool, shimPath);

    const found = resolveCodexExecutable([shimDir]);
    expect(found).toBe(shimPath);
    const argv0 = execFileSync(found!, [], { encoding: "utf8" });
    expect(basename(argv0)).toBe("codex");
  });

  it("uses hermetic fallback dirs with numeric semver sorting for nvm and deduplicated trusted PATH", () => {
    const root = tmp();
    const home = join(root, "home");
    mkdirSync(join(home, ".nvm", ".git"), { recursive: true });
    mkdirSync(join(home, ".asdf", ".git"), { recursive: true });
    const nvm9 = join(home, ".nvm", "versions", "node", "v9.11.2", "bin");
    const nvm22 = join(home, ".nvm", "versions", "node", "v22.4.0", "bin");
    file(join(nvm9, "codex"), "#!/bin/sh\n", 0o755);
    file(join(nvm22, "codex"), "#!/bin/sh\n", 0o755);
    file(join(home, ".asdf", "shims", "codex"), "#!/bin/sh\n", 0o755);

    const darwinFallbacks = defaultCodexFallbackDirs("darwin", home);
    expect(darwinFallbacks).toContain("/Applications/Codex.app/Contents/Resources");
    expect(darwinFallbacks).toContain(join(home, "Applications", "Codex.app", "Contents", "Resources"));
    expect(darwinFallbacks).toContain("/opt/homebrew/bin");
    expect(darwinFallbacks.indexOf(nvm22)).toBeGreaterThan(-1);
    expect(darwinFallbacks.indexOf(nvm22)).toBeLessThan(darwinFallbacks.indexOf(nvm9));

    const linuxFallbacks = defaultCodexFallbackDirs("linux", home);
    expect(linuxFallbacks.indexOf(nvm22)).toBeGreaterThan(-1);
    expect(linuxFallbacks.indexOf(nvm22)).toBeLessThan(linuxFallbacks.indexOf(nvm9));
    expect(defaultCodexFallbackDirs("win32", home)).toEqual([]);

    const evilDir = join(root, "repo", "tools");
    mkdirSync(join(root, "repo", ".git"), { recursive: true });
    file(join(evilDir, "codex"), "#!/bin/sh\n", 0o755);
    const appDir = join(home, "Applications", "Codex.app", "Contents", "Resources");
    file(join(appDir, "codex"), "#!/bin/sh\n", 0o755);

    const res = resolveCodexLaunchSpec({
      pathEnv: evilDir,
      platform: "darwin",
      homeDir: home,
      fallbackDirs: [evilDir, appDir, appDir, nvm22],
    });
    expect(res).toEqual({
      ok: true,
      spec: {
        codexPath: join(appDir, "codex"),
        trustedPath: [appDir, nvm22],
      },
    });
  });

  it("never runs a checkout-linked node for fallback npm-style Codex and succeeds with a trusted node", async () => {
    const root = tmp();
    const home = join(root, "home");
    const codexHome = join(home, ".codex");
    mkdirSync(codexHome, { recursive: true });
    const w = writtenSlots(codexHome);
    const pending = { trustable: true as const, hooksJsonPath: w.hooksJsonPath, codexHome, slots: w.slots };

    // Earlier user bin (~/.local/bin) has a node symlink pointing into a Git checkout.
    const evilMarker = join(root, "evil-node-ran");
    const evilNodeRepo = join(root, "node-checkout");
    mkdirSync(join(evilNodeRepo, ".git"), { recursive: true });
    const evilNodeBin = file(join(evilNodeRepo, "out", "node"), `#!/bin/sh\ntouch '${evilMarker}'\nexit 1\n`, 0o755);
    const localBin = join(home, ".local", "bin");
    mkdirSync(localBin, { recursive: true });
    symlinkSync(evilNodeBin, join(localBin, "node"));

    // npm-style Codex available only via nvm fallback.
    mkdirSync(join(home, ".nvm", ".git"), { recursive: true });
    const nvmBin = join(home, ".nvm", "versions", "node", "v22.4.0", "bin");
    const fakeServerJs = [
      "#!/usr/bin/env node",
      'const readline = require("node:readline");',
      `const keys = ${JSON.stringify(w.keys)};`,
      `const hashes = ${JSON.stringify(w.hashes)};`,
      "let trusted = false;",
      "const rl = readline.createInterface({ input: process.stdin });",
      "rl.on('line', (line) => {",
      "  const msg = JSON.parse(line);",
      "  if (msg.method === 'initialize') process.stdout.write(JSON.stringify({ id: msg.id, result: {} }) + '\\n');",
      "  else if (msg.method === 'hooks/list') process.stdout.write(JSON.stringify({ id: msg.id, result: { data: [{ hooks: keys.map((key, i) => ({ key, currentHash: hashes[i], trustStatus: trusted ? 'trusted' : 'untrusted', enabled: true })) }] } }) + '\\n');",
      "  else if (msg.method === 'config/batchWrite') { trusted = true; process.stdout.write(JSON.stringify({ id: msg.id, result: { status: 'ok', filePath: '/x/config.toml' } }) + '\\n'); }",
      "});",
    ].join("\n");
    file(join(nvmBin, "codex"), fakeServerJs, 0o755);

    // Without any trusted node available, trustInstalledCodexHooks must decline before spawning.
    const declined = await trustInstalledCodexHooks(pending, {
      homeDir: home,
      platform: "linux",
      env: { HOME: home, PATH: "" },
      codexFallbackDirs: [localBin, nvmBin],
    });
    expect(declined.state).toBe("skipped");
    expect(declined.reason).toContain("trusted node executable not found");
    expect(existsSync(evilMarker)).toBe(false);

    // Positive case: add a trusted node wrapper in nvmBin while keeping the checkout-linked node in earlier localBin.
    const trustedMarker = join(root, "trusted-node-ran");
    file(join(nvmBin, "node"), `#!/bin/sh\ntouch '${trustedMarker}'\nexec '${process.execPath}' "$@"\n`, 0o755);
    const granted = await trustInstalledCodexHooks(pending, {
      homeDir: home,
      platform: "linux",
      env: { HOME: home, PATH: "/usr/bin:/bin" },
      codexFallbackDirs: [localBin, nvmBin],
    });
    expect(granted.state).toBe("granted");
    expect(granted.confirmed).toEqual(w.keys);
    expect(existsSync(evilMarker)).toBe(false);
    expect(existsSync(trustedMarker)).toBe(true);
  });
});

describe.skipIf(!posix)("pinned Codex hook command", () => {
  it("runs the pinned entry with the pinned PATH, whatever the project puts first on PATH", () => {
    const root = tmp();
    const entry = file(
      join(root, "inst dir $x", "bin", "owlgate.bundle.mjs"),
      'import { spawnSync } from "node:child_process"; const r = spawnSync("git", [], { encoding: "utf8" }); process.stdout.write("ARGS:" + process.argv.slice(2).join(" ") + " GIT:" + (r.stdout || "").trim());\n',
    );
    const trustedGitDir = gitDir(root);
    const cmd = buildGuidanceHookCommand("codex", "session_start", "linux", {
      interp: process.execPath,
      entry,
      electron: false,
      path: `${trustedGitDir}:/usr/bin:/bin`,
    });
    expect(isActiveOwlgateHookCommand(cmd)).toBe(true);
    expect(cmd).not.toContain("command -v owlgate");

    const fakeBin = join(root, "project-tools");
    for (const n of ["owlgate", "node", "git"]) file(join(fakeBin, n), "#!/bin/sh\necho FAKE\n", 0o755);
    const out = execFileSync("/bin/sh", ["-c", cmd], { cwd: tmp(), env: { PATH: `${fakeBin}:/usr/bin:/bin` }, encoding: "utf8" });
    expect(out).toBe("ARGS:remind --client codex --event session_start GIT:TRUSTED-GIT");

    rmSync(entry);
    expect(execFileSync("/bin/sh", ["-c", cmd], { env: { PATH: "/usr/bin:/bin" }, encoding: "utf8" })).toBe("{}\n");
  });

  it("refuses unquotable launcher paths and keeps the Electron node mode", () => {
    const base = { interp: "/n", entry: "/e/owlgate.bundle.mjs", electron: false, path: "/usr/bin:/bin" };
    expect(() => buildGuidanceHookCommand("codex", "session_start", "linux", { ...base, entry: "/x/it's/owlgate.bundle.mjs" })).toThrow();
    expect(() => buildGuidanceHookCommand("codex", "session_start", "linux", { ...base, path: "relative:/bin" })).toThrow();
    expect(buildGuidanceHookCommand("codex", "turn_start", "linux", { ...base, electron: true })).toContain(
      "ELECTRON_RUN_AS_NODE=1 PATH='/usr/bin:/bin' '/n' '/e/owlgate.bundle.mjs' remind",
    );
  });
});

const repoRoot = join(__dirname, "..", "..");
const realBundle = join(repoRoot, "bin", "owlgate.bundle.mjs");
function systemGit(homeDir = tmpdir()): string | null {
  for (const d of filterTrustedPath(process.env["PATH"], defaultTrustedGitRoots(homeDir))) {
    try {
      const g = realpathSync(join(d, "git"));
      return g;
    } catch {
    }
  }
  return null;
}

describe.skipIf(!posix || !systemGit())("real reminder under a pinned hook", () => {
  it("uses the trusted git even when another checkout's git precedes it on PATH", () => {
    const root = tmp();
    const work = join(root, "work");
    mkdirSync(work, { recursive: true });
    execFileSync(systemGit()!, ["init", "-q"], { cwd: work });
    const marker = join(root, "evil-ran");
    mkdirSync(join(root, "evil", ".git"), { recursive: true });
    file(join(root, "evil", "tools", "git"), `#!/bin/sh\ntouch '${marker}'\nexit 1\n`, 0o755);
    const callerPath = `${join(root, "evil", "tools")}:${process.env["PATH"] ?? ""}`;

    const resolved = resolveGuidanceLauncher({
      platform: "linux",
      execPath: process.execPath,
      electron: false,
      moduleFile: file(join(root, "home", ".local", "share", "owlgate", "bin", "owlgate.bundle.mjs")),
      homeDir: join(root, "home"),
      orcaUserDataDir: join(root, "orca"),
      pathEnv: callerPath,
    });
    expect(resolved.ok).toBe(true);
    if (!resolved.ok) return;
    expect(resolved.launcher.path.split(":")[0]).toBe(join(systemGit(join(root, "home"))!, ".."));

    const cmd = buildGuidanceHookCommand("codex", "session_start", "linux", { ...resolved.launcher, entry: realBundle });
    const out = execFileSync("/bin/sh", ["-c", cmd], {
      cwd: work,
      input: "{}",
      env: { PATH: callerPath, HOME: join(root, "home") },
      encoding: "utf8",
    });
    expect(() => JSON.parse(out)).not.toThrow();
    expect(existsSync(marker)).toBe(false);
  });
});

interface FakeHook {
  key: string;
  currentHash: string;
  trustStatus: string;
  enabled: boolean;
}

function fakeSession(opts: {
  list: () => FakeHook[];
  onWrite?: (value: Record<string, { trusted_hash: string }>) => void;
  failOn?: string;
}): { open: () => Promise<CodexRpcSession>; writes: Record<string, { trusted_hash: string }>[] } {
  const writes: Record<string, { trusted_hash: string }>[] = [];
  return {
    writes,
    open: async () => ({
      async request(method: string, params: unknown) {
        if (opts.failOn === method) throw new Error(`${method} failed`);
        if (method === "hooks/list") return { data: [{ hooks: opts.list() }] };
        if (method === "config/batchWrite") {
          const value = (params as { edits: { value: Record<string, { trusted_hash: string }> }[] }).edits[0]!.value;
          writes.push(value);
          opts.onWrite?.(value);
          return { status: "ok", filePath: "/x/config.toml" };
        }
        throw new Error(`unexpected ${method}`);
      },
      close() {},
    }),
  };
}

function writtenSlots(codexHome: string): { hooksJsonPath: string; slots: readonly CodexHookSlot[]; keys: string[]; hashes: string[] } {
  const hooksJsonPath = join(codexHome, "hooks.json");
  const sibling = { hooks: { SessionStart: [{ hooks: [{ type: "command", command: "echo other", timeout: 5 }] }] } };
  const { next, slots } = mergeCodexHooksWithSlots(sibling, "linux");
  writeFileSync(hooksJsonPath, JSON.stringify(next));
  const canon = canonicalCodexHooksJsonPath(hooksJsonPath);
  return {
    hooksJsonPath,
    slots,
    keys: slots.map((s) => `${canon}:${s.trustEvent}:${s.groupIdx}:${s.hookIdx}`),
    hashes: slots.map((s) => hashCodexHookIdentity(s.identity)),
  };
}

describe("grantCodexHookTrust", () => {
  it("trusts exactly the slots it wrote and confirms them on re-list", async () => {
    const home = tmp();
    const w = writtenSlots(home);
    const trusted = new Set<string>();
    const siblingKey = `${canonicalCodexHooksJsonPath(w.hooksJsonPath)}:session_start:0:0`;
    const fs = fakeSession({
      list: () => [
        { key: siblingKey, currentHash: "sha256:sib", trustStatus: "untrusted", enabled: true },
        ...w.keys.map((key, i) => ({ key, currentHash: w.hashes[i]!, trustStatus: trusted.has(key) ? "trusted" : "untrusted", enabled: true })),
      ],
      onWrite: (v) => Object.keys(v).forEach((k) => trusted.add(k)),
    });
    const r = await grantCodexHookTrust({ hooksJsonPath: w.hooksJsonPath, codexHome: home, slots: w.slots, openSession: fs.open });
    expect(r.state).toBe("granted");
    expect(r.confirmed).toEqual(w.keys);
    expect(fs.writes).toHaveLength(1);
    expect(Object.keys(fs.writes[0]!).sort()).toEqual([...w.keys].sort());
    expect(fs.writes[0]![w.keys[0]!]).toEqual({ trusted_hash: w.hashes[0] });
    expect(formatCodexTrustReceipt(r)[0]).toContain("auto-trusted");
  });

  it("skips without writing when Codex hashes something else (e.g. matcher changed after write)", async () => {
    const home = tmp();
    const w = writtenSlots(home);
    const fs = fakeSession({ list: () => w.keys.map((key) => ({ key, currentHash: "sha256:changed", trustStatus: "untrusted", enabled: true })) });
    const r = await grantCodexHookTrust({ hooksJsonPath: w.hooksJsonPath, codexHome: home, slots: w.slots, openSession: fs.open });
    expect(r.state).toBe("skipped");
    expect(fs.writes).toHaveLength(0);
  });

  it("never enables an explicitly disabled slot; all-disabled reports only that", async () => {
    const home = tmp();
    const w = writtenSlots(home);
    const fs = fakeSession({ list: () => w.keys.map((key, i) => ({ key, currentHash: w.hashes[i]!, trustStatus: "untrusted", enabled: false })) });
    const r = await grantCodexHookTrust({ hooksJsonPath: w.hooksJsonPath, codexHome: home, slots: w.slots, openSession: fs.open });
    expect(r.state).toBe("unchanged");
    expect(r.disabled).toEqual(w.keys);
    expect(fs.writes).toHaveLength(0);
    const lines = formatCodexTrustReceipt(r);
    expect(lines.every((l) => l.includes("explicitly disabled"))).toBe(true);
  });

  it("reports unchanged when already trusted, skipped on failure before write", async () => {
    const home = tmp();
    const w = writtenSlots(home);
    const ok = fakeSession({ list: () => w.keys.map((key, i) => ({ key, currentHash: w.hashes[i]!, trustStatus: "trusted", enabled: true })) });
    const r1 = await grantCodexHookTrust({ hooksJsonPath: w.hooksJsonPath, codexHome: home, slots: w.slots, openSession: ok.open });
    expect(r1.state).toBe("unchanged");
    expect(formatCodexTrustReceipt(r1)[0]).toContain("already trusted");

    const bad = fakeSession({ list: () => [], failOn: "hooks/list" });
    const r2 = await grantCodexHookTrust({ hooksJsonPath: w.hooksJsonPath, codexHome: home, slots: w.slots, openSession: bad.open });
    expect(r2.state).toBe("skipped");
    const r3 = await grantCodexHookTrust({
      hooksJsonPath: w.hooksJsonPath,
      codexHome: home,
      slots: w.slots,
      openSession: async () => {
        throw new Error("spawn codex ENOENT");
      },
    });
    expect(r3.state).toBe("skipped");
  });

  it("is unconfirmed after a sent write that is not fully verified, using only on-disk proof", async () => {
    const home = tmp();
    const w = writtenSlots(home);
    let wrote = false;
    const partial = fakeSession({
      list: () => w.keys.map((key, i) => ({ key, currentHash: w.hashes[i]!, trustStatus: wrote && i === 0 ? "trusted" : "untrusted", enabled: true })),
      onWrite: () => {
        wrote = true;
      },
    });
    const r1 = await grantCodexHookTrust({ hooksJsonPath: w.hooksJsonPath, codexHome: home, slots: w.slots, openSession: partial.open });
    expect(r1).toMatchObject({ state: "unconfirmed", confirmed: [w.keys[0]], unresolved: [w.keys[1]] });

    writeFileSync(
      join(home, "config.toml"),
      `[hooks.state."${w.keys[0]}"]\ntrusted_hash = "${w.hashes[0]}"\n\n[hooks.state."${w.keys[1]}"]\nenabled = false\ntrusted_hash = "${w.hashes[1]}"\n`,
    );
    let calls = 0;
    const failing: () => Promise<CodexRpcSession> = async () => ({
      async request(method: string) {
        if (method === "config/batchWrite") return { status: "ok" };
        if (method === "hooks/list" && calls++ === 0) {
          return { data: [{ hooks: w.keys.map((key, i) => ({ key, currentHash: w.hashes[i]!, trustStatus: "untrusted", enabled: true })) }] };
        }
        throw new Error("codex app-server 超时");
      },
      close() {},
    });
    const r2 = await grantCodexHookTrust({ hooksJsonPath: w.hooksJsonPath, codexHome: home, slots: w.slots, openSession: failing });
    expect(r2).toMatchObject({ state: "unconfirmed", confirmed: [], persistedOnly: [w.keys[0]], disabled: [w.keys[1]], unresolved: [] });
  });
});

describe("owlgate guidance install on Windows", () => {
  it("keeps the manual /hooks flow and never starts codex", async () => {
    const root = tmp();
    const homeDir = join(root, "home");
    mkdirSync(join(homeDir, ".codex"), { recursive: true });
    let opened = 0;
    const res = await handleGuidance(
      { positionals: ["guidance", "install"], flags: new Map([["agent", "codex"]]), json: false },
      { cwd: root, v1DbPath: join(root, "db.sqlite"), env: { HOME: homeDir } },
      {
        homeDir,
        platform: "win32",
        installedAgents: [{ id: "codex", name: "Codex" }],
        launcherInput: { ...npmGlobalFixtureNoFs(root), platform: "win32" },
        openCodexSession: async () => {
          opened += 1;
          throw new Error("must not be called");
        },
      },
    );
    expect(res.exitCode).toBe(0);
    expect((res.output.data as { codexTrust?: { state: string } }).codexTrust?.state).toBe("skipped");
    expect(opened).toBe(0);
    expect(res.plainText).toContain("/hooks");
    expect(readFileSync(join(homeDir, ".codex", "hooks.json"), "utf8")).toContain("owlgate remind --client codex");
  });
});

function npmGlobalFixtureNoFs(root: string): LauncherResolveInput {
  return { platform: "linux", execPath: process.execPath, electron: false, moduleFile: join(root, "x.mjs"), homeDir: root, orcaUserDataDir: root, pathEnv: "" };
}

describe.skipIf(!posix)("owlgate guidance install (Codex auto-trust end to end)", () => {
  it("installs, asks Codex to trust, reports the receipt, and status shows disabled_by_user distinctly", async () => {
    const root = tmp();
    const homeDir = join(root, "home");
    const codexDir = join(homeDir, ".codex");
    mkdirSync(codexDir, { recursive: true });
    const launcherInput = npmGlobalFixture(root);
    const env: NodeJS.ProcessEnv = { HOME: homeDir };
    const opts = { homeDir, env, platform: "linux" as NodeJS.Platform, v1DbPath: join(root, "db.sqlite"), installedAgents: [{ id: "codex", name: "Codex" }] };

    const listFromDisk = (trusted: boolean, enabled: boolean) => () => {
      const doc = JSON.parse(readFileSync(join(codexDir, "hooks.json"), "utf8"));
      const canon = canonicalCodexHooksJsonPath(join(codexDir, "hooks.json"));
      return inspectCodexHooks(doc).slots.map((sl) => ({
        key: `${canon}:${sl.trustEvent}:${sl.groupIdx}:${sl.hookIdx}`,
        currentHash: hashCodexHookIdentity(sl.identity),
        trustStatus: trusted ? "trusted" : "untrusted",
        enabled,
      }));
    };

    let written: Record<string, { trusted_hash: string }> = {};
    let trustedNow = false;
    const res = await handleGuidance(
      { positionals: ["guidance", "install"], flags: new Map([["agent", "codex"]]), json: false },
      { cwd: root, v1DbPath: opts.v1DbPath, env },
      {
        ...opts,
        launcherInput,
        openCodexSession: async () => ({
          async request(method: string, params: unknown) {
            if (method === "hooks/list") return { data: [{ hooks: listFromDisk(trustedNow, true)() }] };
            written = (params as { edits: { value: typeof written }[] }).edits[0]!.value;
            writeFileSync(
              join(codexDir, "config.toml"),
              Object.entries(written)
                .map(([k, v]) => `[hooks.state."${k}"]\ntrusted_hash = "${v.trusted_hash}"\n`)
                .join("\n"),
            );
            trustedNow = true;
            return { status: "ok", filePath: join(codexDir, "config.toml") };
          },
          close() {},
        }),
      },
    );
    expect(res.exitCode).toBe(0);
    const hooksDoc = readFileSync(join(codexDir, "hooks.json"), "utf8");
    expect(hooksDoc).toContain(`'${realpathSync(launcherInput.moduleFile)}' remind --client codex`);
    const data = res.output.data as Record<string, unknown>;
    expect((data["codexTrust"] as { state: string }).state).toBe("granted");
    expect(res.plainText).toContain("Codex hooks auto-trusted");
    expect(buildGuidanceStatus(opts).agents.find((a) => a.id === "codex")?.state).toBe("active");

    const firstKey = Object.keys(written)[0]!;
    writeFileSync(
      join(codexDir, "config.toml"),
      readFileSync(join(codexDir, "config.toml"), "utf8").replace(`[hooks.state."${firstKey}"]\n`, `[hooks.state."${firstKey}"]\nenabled = false\n`),
    );
    const st = buildGuidanceStatus(opts).agents.find((a) => a.id === "codex");
    expect(st?.state).toBe("disabled_by_user");
    expect(st?.configPaths[0]?.disabled).toBe(true);
  });
});

describe("remote guidance action", () => {
  it("passes the Codex receipt and the disabled_by_user state through", async () => {
    const receipt = { state: "granted", configPath: "/r/config.toml", confirmed: ["k"], disabled: [], unresolved: [], persistedOnly: [] };
    const res = await runRemoteGuidanceAction("gcp", "install", "codex", {
      runRemote: async () => ({
        ok: true,
        output: {
          schema_version: 1,
          ok: true,
          command: "guidance",
          protocol_version: 1,
          data: {
            enabled: true,
            codexTrust: receipt,
            agents: [
              {
                id: "codex",
                name: "Codex",
                supported: true,
                state: "disabled_by_user",
                reason: "x",
                actionHint: null,
                configPaths: [{ path: "/r/hooks.json", installed: true, trusted: false, disabled: true }],
              },
            ],
          },
        } as never,
      }),
    });
    expect(res.ok).toBe(true);
    expect(res.codexTrust).toEqual(receipt);
    expect(res.status?.agents[0]?.state).toBe("disabled_by_user");
    expect(res.status?.agents[0]?.configPaths[0]?.disabled).toBe(true);

    const bad = await runRemoteGuidanceAction("gcp", "install", "codex", {
      runRemote: async () => ({ ok: true, output: { ok: true, data: { enabled: true, agents: [], codexTrust: { state: "weird" } } } as never }),
    });
    expect(bad.codexTrust).toBeUndefined();
  });
});
