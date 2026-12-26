import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { normalizeWorktreePathKey } from "../../src/adapters/fs/path.js";
import { setPolicyKey } from "../../src/adapters/fs/policy-writer.js";
import { getOrcaVersion, OrcaCliPort, parseWorktreeAgents, resetOrcaCliBinCache, resolveOrcaCliBin } from "../../src/adapters/orca-cli/index.js";
import { resolveOrcaExecSpec } from "../../src/adapters/orca-cli/program.js";
import { normalizeWorktreePath as pluginNormalizeWorktreePath } from "../../src/apps/plugin/worktree-path.js";
import { normalizeWorktreePathKey as sharedNormalizeWorktreePathKey } from "../../src/kernel/path-key.js";
import { compactWorktreePipelines } from "../../src/kernel/pipeline/compact.js";
import { resolveBlockerCounts } from "../../src/kernel/pipeline/blockers.js";

const tempDirs: string[] = [];
afterEach(() => { resetOrcaCliBinCache(); while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true }); });

function writeScript(path: string, js: string): string {
  writeFileSync(path, `#!${process.execPath}\n${js}\n`, "utf8");
  chmodSync(path, 0o755);
  return path;
}

describe("Orca CLI hardening, file-lock split, and shared path/pipeline parity", () => {
  it.skipIf(process.platform === "win32")("leaves a bare session command on PATH even with a matching launcher in cwd", () => {
    const dir = mkdtempSync(join(tmpdir(), "owlgate-orca-path-")); tempDirs.push(dir);
    const cwd = process.cwd(), bin = join(dir, "bin"), launcher = join(dir, "orca-ide");
    mkdirSync(bin);
    writeScript(join(bin, "orca-ide"), 'console.log("1.4.323");');
    const script = writeScript(join(dir, "local.js"), 'console.log("1.4.324");');
    writeFileSync(launcher, `#!/bin/sh\nunset NODE_OPTIONS\nexec '${process.execPath}' '${script}' "$@"\n`);
    const env = { PATH: bin, ORCA_CLI_COMMAND: "orca-ide" };
    try {
      process.chdir(dir);
      const command = resolveOrcaCliBin(process.platform, dir, env);
      expect(resolveOrcaExecSpec(command, ["--version"], env)).toMatchObject({ file: "orca-ide", args: ["--version"] });
      expect(resolveOrcaExecSpec(launcher, ["--version"], env).file).toBe(process.execPath);
    } finally { process.chdir(cwd); }
  });

  it.skipIf(process.platform === "win32")("uses the literal session executable ahead of cached discovery for both version probes", async () => {
    const dir = mkdtempSync(join(tmpdir(), "owlgate-orca-session-")); tempDirs.push(dir);
    const versionOnly = (path: string, version: string) => writeScript(path,
      `if (process.argv.length !== 3 || process.argv[2] !== "--version") process.exit(2); console.log("${version}");`);
    mkdirSync(join(dir, "cli", "bin"), { recursive: true });
    const fallback = versionOnly(join(dir, "cli", "bin", "orca"), "1.4.320");
    versionOnly(join(dir, "orca-ide"), "1.4.323");
    const absolute = versionOnly(join(dir, "Orca $session ; cli"), "1.4.324");
    const check = async (command: string | undefined, bin: string, version: string | null) => {
      vi.stubEnv("ORCA_CLI_COMMAND", command);
      expect(resolveOrcaCliBin()).toBe(bin);
      expect(getOrcaVersion()).toBe(version);
      expect(await new OrcaCliPort().version()).toBe(version);
    };
    try {
      vi.stubEnv("ORCA_USER_DATA_PATH", dir);
      vi.stubEnv("PATH", dir);
      await check(undefined, fallback, "1.4.320");
      await check("orca-ide", "orca-ide", "1.4.323");
      await check(absolute, absolute, "1.4.324");
      expect(await new OrcaCliPort({ cliBin: "orca-ide" }).version()).toBe("1.4.323");
      await check("orca-ide --extra", "orca-ide --extra", null);
      await check("  ", fallback, "1.4.320");
      await check(undefined, fallback, "1.4.320");
    } finally { vi.unstubAllEnvs(); }
  });

  it("keeps normalizeWorktreePathKey in exact parity with plugin normalizeWorktreePath and preserves pipeline re-exports", () => {
    for (const sample of [null, undefined, "", "   ", "/", "///", "/a//b/c/", "C:\\Users\\Dev\\Repo\\", "\\\\?\\C:\\Users\\Dev\\", "\\\\?\\UNC\\Server\\Share\\Dir\\", "D:\\", "\\\\Server\\Share//sub/"]) {
      const expected = pluginNormalizeWorktreePath(sample);
      expect(normalizeWorktreePathKey(sample)).toBe(expected);
      expect(sharedNormalizeWorktreePathKey(sample)).toBe(expected);
    }
    expect(resolveBlockerCounts({ durationMs: null, tokens: null, findings: 2, resolved: 1, open: 1 })).toEqual({ blockers: 2, resolved: 1, open: 1, advisories: 0 });
    expect(compactWorktreePipelines([])).toEqual([]);
  });

  it("caches resolveOrcaCliBin per (platform, homeDir, env), exercises file-lock, parses agents without casts, and hardens runWithStdin", async () => {
    const dir = mkdtempSync(join(tmpdir(), "owlgate-orca-hard-")); tempDirs.push(dir);
    const d1 = join(dir, "u1"), d2 = join(dir, "u2");
    mkdirSync(join(d1, "cli", "bin"), { recursive: true }); mkdirSync(join(d2, "cli", "bin"), { recursive: true });
    const b1 = join(d1, "cli", "bin", "orca"), b2 = join(d2, "cli", "bin", "orca");
    writeFileSync(b1, "", "utf8"); writeFileSync(b2, "", "utf8");
    expect(resolveOrcaCliBin("linux", dir, { ORCA_USER_DATA_PATH: d1 })).toBe(b1);
    expect(resolveOrcaCliBin("linux", dir, { ORCA_USER_DATA_PATH: d2 })).toBe(b2);
    const t0 = Date.now(), nowSpy = vi.spyOn(Date, "now").mockReturnValue(t0);
    try {
      const winHome = join(dir, "w"), xdgDir = join(dir, "xdg"), xdgBin = join(xdgDir, "orca", "cli", "bin", "orca"), localBin = join(winHome, ".local", "bin", "orca");
      mkdirSync(join(xdgDir, "orca", "cli", "bin"), { recursive: true }); mkdirSync(join(winHome, ".local", "bin"), { recursive: true });
      const envMove = { XDG_CONFIG_HOME: xdgDir };
      writeFileSync(xdgBin, "", "utf8"); writeFileSync(localBin, "", "utf8");
      expect(resolveOrcaCliBin("linux", winHome, envMove)).toBe(xdgBin);
      rmSync(xdgBin);
      nowSpy.mockReturnValue(t0 + 29_999); expect(resolveOrcaCliBin("linux", winHome, envMove)).toBe(xdgBin);
      nowSpy.mockReturnValue(t0 + 30_000); expect(resolveOrcaCliBin("linux", winHome, envMove)).toBe(localBin);
      const emptyHome = join(dir, "empty"), envInst = { ORCA_USER_DATA_PATH: join(dir, "inst") };
      expect(resolveOrcaCliBin("win32", emptyHome, envInst)).toBe("orca");
      const instBin = join(dir, "inst", "cli", "bin", "orca.exe");
      mkdirSync(join(dir, "inst", "cli", "bin"), { recursive: true }); writeFileSync(instBin, "", "utf8");
      nowSpy.mockReturnValue(t0 + 31_999); expect(resolveOrcaCliBin("win32", emptyHome, envInst)).toBe("orca");
      nowSpy.mockReturnValue(t0 + 32_000); expect(resolveOrcaCliBin("win32", emptyHome, envInst)).toBe(instBin);
    } finally { nowSpy.mockRestore(); }
    expect(setPolicyKey({ scope: "global", key: "review.max_rounds", value: 4, env: { OWLGATE_GLOBAL_POLICY_PATH: join(dir, "g.yaml") } }).ok).toBe(true);
    expect(parseWorktreeAgents("not-json")).toEqual([]);
    expect(parseWorktreeAgents(JSON.stringify({ ok: true, result: { agents: [{ agent: "codex", model: null, state: "idle", paneKey: "t:1" }] } }))).toEqual([
      { agent: "codex", model: null, state: "idle", paneKey: "t:1" },
    ]);
    if (process.platform === "win32") return;
    const mkScript = (name: string, js: string) => writeScript(join(dir, name), js);
    const epipeRes = await new OrcaCliPort({ cliBin: mkScript("epipe.mjs", "process.exit(2);") }).sendMessage({ to: "t1", type: "message", body: "x".repeat(512_000) });
    expect(epipeRes.ok).toBe(false);
    const killRes = await new OrcaCliPort({ cliBin: mkScript("hang.mjs", 'process.on("SIGTERM", () => {}); setInterval(() => {}, 1000);'), stdinTimeoutMs: 50, killGraceMs: 50 }).sendMessage({ to: "t1", type: "message", body: "hi" });
    expect(killRes.ok).toBe(false);
    const floodRes = await new OrcaCliPort({ cliBin: mkScript("flood.mjs", 'const b = Buffer.alloc(16384, 65); for (let i = 0; i < 8; i++) process.stdout.write(b);'), maxBufferBytes: 32_768, killGraceMs: 50 }).sendMessage({ to: "t1", type: "message", body: "hi" });
    expect(floodRes.ok).toBe(false);
    expect(floodRes.errorMessage).toContain("maxBuffer");
  });
});
