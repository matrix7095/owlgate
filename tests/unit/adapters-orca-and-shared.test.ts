import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { normalizeWorktreePathKey } from "../../src/adapters/fs/path.js";
import { setPolicyKey } from "../../src/adapters/fs/policy-writer.js";
import { OrcaCliPort, parseWorktreeAgents, resetOrcaCliBinCache, resolveOrcaCliBin } from "../../src/adapters/orca-cli/index.js";
import { normalizeWorktreePath as pluginNormalizeWorktreePath } from "../../src/apps/plugin/worktree-path.js";
import { normalizeWorktreePathKey as sharedNormalizeWorktreePathKey } from "../../src/kernel/path-key.js";
import { compactWorktreePipelines } from "../../src/kernel/pipeline/compact.js";
import { resolveBlockerCounts } from "../../src/kernel/pipeline/blockers.js";

const tempDirs: string[] = [];
afterEach(() => { resetOrcaCliBinCache(); while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true }); });

describe("Orca CLI hardening, file-lock split, and shared path/pipeline parity", () => {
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
    const mkScript = (name: string, js: string) => { const p = join(dir, name); writeFileSync(p, `#!${process.execPath}\n${js}\n`, "utf8"); chmodSync(p, 0o755); return p; };
    const epipeRes = await new OrcaCliPort({ cliBin: mkScript("epipe.mjs", "process.exit(2);") }).sendMessage({ to: "t1", type: "message", body: "x".repeat(512_000) });
    expect(epipeRes.ok).toBe(false);
    const killRes = await new OrcaCliPort({ cliBin: mkScript("hang.mjs", 'process.on("SIGTERM", () => {}); setInterval(() => {}, 1000);'), stdinTimeoutMs: 50, killGraceMs: 50 }).sendMessage({ to: "t1", type: "message", body: "hi" });
    expect(killRes.ok).toBe(false);
    const floodRes = await new OrcaCliPort({ cliBin: mkScript("flood.mjs", 'const b = Buffer.alloc(16384, 65); for (let i = 0; i < 8; i++) process.stdout.write(b);'), maxBufferBytes: 32_768, killGraceMs: 50 }).sendMessage({ to: "t1", type: "message", body: "hi" });
    expect(floodRes.ok).toBe(false);
    expect(floodRes.errorMessage).toContain("maxBuffer");
  });
});
