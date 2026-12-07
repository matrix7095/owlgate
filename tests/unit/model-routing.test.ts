import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { resolveOrcaCliBin } from "../../src/adapters/orca-cli/index.js";

describe("resolveOrcaCliBin", () => {
  it("finds Orca's CLI outside PATH and falls back to bare orca", () => {
    const home = mkdtempSync(join(tmpdir(), "orca-bin-"));
    const saved = { xdg: process.env["XDG_CONFIG_HOME"], data: process.env["ORCA_USER_DATA_PATH"] };
    delete process.env["XDG_CONFIG_HOME"];
    delete process.env["ORCA_USER_DATA_PATH"];
    try {
      expect(resolveOrcaCliBin("linux", home)).toMatch(/^(orca|\/usr\/local\/bin\/orca)$/);
      const bin = join(home, ".config", "orca", "cli", "bin");
      mkdirSync(bin, { recursive: true });
      writeFileSync(join(bin, "orca"), "#!/bin/sh\n");
      chmodSync(join(bin, "orca"), 0o755);
      expect(resolveOrcaCliBin("linux", home)).toBe(join(bin, "orca"));
    } finally {
      if (saved.xdg !== undefined) process.env["XDG_CONFIG_HOME"] = saved.xdg;
      if (saved.data !== undefined) process.env["ORCA_USER_DATA_PATH"] = saved.data;
    }
  });

  it("finds the Windows installer's CLI under LOCALAPPDATA", () => {
    const home = mkdtempSync(join(tmpdir(), "orca-bin-win-"));
    const saved = { app: process.env["APPDATA"], local: process.env["LOCALAPPDATA"], data: process.env["ORCA_USER_DATA_PATH"] };
    process.env["APPDATA"] = join(home, "Roaming");
    process.env["LOCALAPPDATA"] = join(home, "Local");
    delete process.env["ORCA_USER_DATA_PATH"];
    try {
      expect(resolveOrcaCliBin("win32", home)).toBe("orca");
      const bin = join(home, "Local", "Programs", "orca", "resources", "bin");
      mkdirSync(bin, { recursive: true });
      writeFileSync(join(bin, "orca.exe"), "");
      expect(resolveOrcaCliBin("win32", home)).toBe(join(bin, "orca.exe"));
    } finally {
      for (const [k, v] of [["APPDATA", saved.app], ["LOCALAPPDATA", saved.local], ["ORCA_USER_DATA_PATH", saved.data]] as const) {
        if (v === undefined) delete process.env[k]; else process.env[k] = v;
      }
    }
  });
});

describe("orderRoleChain", () => {
  it("moves other-family entries first only when crossFamily is on and author is known", async () => {
    const { orderRoleChain, selectModelsForRole } = await import("../../src/apps/cli/commands/worker-runner.js");
    const { inferModelFamily } = await import("../../src/kernel/model-family.js");
    expect(inferModelFamily("group/oracle")).toBe("unknown");
    const chain = [
      { model: "a", family: "claude" },
      { model: "group/oracle", family: inferModelFamily("group/oracle") },
      { model: "b", family: "openai" },
      { model: "c", family: "claude" },
      { model: "d", family: "gemini" },
    ];
    expect(orderRoleChain(chain, "claude", true).map((c) => c.model)).toEqual(["b", "d", "a", "group/oracle", "c"]);
    expect(orderRoleChain(chain, "claude", false).map((c) => c.model)).toEqual(["a", "group/oracle", "b", "c", "d"]);
    expect(orderRoleChain(chain, null, true).map((c) => c.model)).toEqual(["a", "group/oracle", "b", "c", "d"]);
    expect(orderRoleChain(chain, "unknown", true).map((c) => c.model)).toEqual(["a", "group/oracle", "b", "c", "d"]);

    const groupSel = await selectModelsForRole({
      role: "reviewer",
      config: null,
      authorFamily: "claude",
      explicitAgent: "codex",
      explicitModel: "group/oracle",
    });
    expect(groupSel.primary.family).toBe("unknown");
    expect(groupSel.same_family).toBe(true);
  });
});
