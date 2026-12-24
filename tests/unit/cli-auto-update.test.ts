import { existsSync, mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ensureLocalCliAutoInstalled } from "../../src/adapters/fs/cli-shim.js";
import { CLI_AUTO_UPDATE_COOLDOWN_MS, deriveCliAutoUpdateHostState, evaluateCliAutoUpdate, isEnvCliAutoUpdateDisabled, isPermanentCliAutoUpdateError, recordCliAutoUpdateFailure } from "../../src/apps/plugin/updates/breaker.js";
import { parseInstalledOwlGatePlugin, parsePluginUpdateOutcome } from "../../src/adapters/orca-cli/plugin.js";

const BASE_EVAL = {
  enabled: true,
  envDisabled: false,
  reachable: true,
  inFlight: false,
  cliMissing: false,
  cliVersion: "4.1.0",
  pluginVersion: "4.2.1",
  hasRunningPipeline: false,
  breaker: undefined,
  nowMs: 1_000_000,
} as const;

describe("cli-auto-update policy & parsers", () => {
  it("evaluates opt-out, env override, version skew, rollback guard, missing CLI, and running drain", () => {
    expect(evaluateCliAutoUpdate(BASE_EVAL)).toEqual({ action: "sync" });
    expect(evaluateCliAutoUpdate({ ...BASE_EVAL, enabled: false })).toEqual({ action: "skip", reason: "disabled" });
    expect(evaluateCliAutoUpdate({ ...BASE_EVAL, envDisabled: true })).toEqual({ action: "skip", reason: "env_disabled" });
    expect(evaluateCliAutoUpdate({ ...BASE_EVAL, reachable: false })).toEqual({ action: "skip", reason: "unreachable" });
    expect(evaluateCliAutoUpdate({ ...BASE_EVAL, inFlight: true })).toEqual({ action: "skip", reason: "in_flight" });
    expect(evaluateCliAutoUpdate({ ...BASE_EVAL, cliMissing: true })).toEqual({ action: "skip", reason: "missing_cli" });
    expect(evaluateCliAutoUpdate({ ...BASE_EVAL, cliVersion: null })).toEqual({ action: "skip", reason: "missing_cli" });
    expect(evaluateCliAutoUpdate({ ...BASE_EVAL, cliVersion: "4.2.1" })).toEqual({ action: "skip", reason: "up_to_date" });
    expect(evaluateCliAutoUpdate({ ...BASE_EVAL, cliVersion: "4.3.0" })).toEqual({ action: "skip", reason: "newer_cli" });
    expect(evaluateCliAutoUpdate({ ...BASE_EVAL, hasRunningPipeline: true })).toEqual({ action: "defer", reason: "running_pipeline" });
  });

  it("parses OWLGATE_AUTO_UPDATE_CLI env override values", () => {
    expect(isEnvCliAutoUpdateDisabled({})).toBe(false);
    expect(isEnvCliAutoUpdateDisabled({ OWLGATE_AUTO_UPDATE_CLI: "1" })).toBe(false);
    expect(isEnvCliAutoUpdateDisabled({ OWLGATE_AUTO_UPDATE_CLI: "true" })).toBe(false);
    expect(isEnvCliAutoUpdateDisabled({ OWLGATE_AUTO_UPDATE_CLI: "0" })).toBe(true);
    expect(isEnvCliAutoUpdateDisabled({ OWLGATE_AUTO_UPDATE_CLI: "false" })).toBe(true);
    expect(isEnvCliAutoUpdateDisabled({ OWLGATE_AUTO_UPDATE_CLI: "OFF" })).toBe(true);
    expect(isEnvCliAutoUpdateDisabled({ OWLGATE_AUTO_UPDATE_CLI: "no" })).toBe(true);
  });

  it("cools down on 1st transient failure, trips on 2nd or permanent error, and resets on new plugin version", () => {
    const t0 = 1_000_000;
    const b1 = recordCliAutoUpdateFailure(undefined, "4.2.1", t0, "network timeout");
    expect(b1.tripped).toBe(false);
    expect(b1.nextRetryAtMs).toBe(t0 + CLI_AUTO_UPDATE_COOLDOWN_MS);
    expect(evaluateCliAutoUpdate({ ...BASE_EVAL, breaker: b1, nowMs: t0 + 10_000 })).toEqual({ action: "skip", reason: "cooldown" });
    expect(evaluateCliAutoUpdate({ ...BASE_EVAL, breaker: b1, nowMs: t0 + CLI_AUTO_UPDATE_COOLDOWN_MS })).toEqual({ action: "sync" });

    const b2 = recordCliAutoUpdateFailure(b1, "4.2.1", t0 + CLI_AUTO_UPDATE_COOLDOWN_MS, "network timeout");
    expect(b2.tripped).toBe(true);
    expect(evaluateCliAutoUpdate({ ...BASE_EVAL, breaker: b2, nowMs: t0 + 999_999 })).toEqual({ action: "skip", reason: "tripped" });
    expect(deriveCliAutoUpdateHostState(b2, "4.2.1", false, false)).toEqual({ status: "tripped", detail: "network timeout" });

    // New plugin version resets old breaker automatically
    expect(evaluateCliAutoUpdate({ ...BASE_EVAL, pluginVersion: "4.2.2", breaker: b2, nowMs: t0 + 1 })).toEqual({ action: "sync" });

    // Permanent errors trip on first attempt
    expect(isPermanentCliAutoUpdateError("Node >= 24 required")).toBe(true);
    const bPerm = recordCliAutoUpdateFailure(undefined, "4.2.1", t0, "Node >= 24 required");
    expect(bPerm.tripped).toBe(true);
    expect(bPerm.permanent).toBe(true);

    const bUnmanaged = recordCliAutoUpdateFailure(undefined, "4.2.1", t0, "SHIM-PRESERVED", { unmanaged: true });
    expect(deriveCliAutoUpdateHostState(bUnmanaged, "4.2.1", false, false)).toEqual({
      status: "skipped_unmanaged",
      detail: "SHIM-PRESERVED",
    });
  });

  it("parses installed OwlGate plugin entries across catalog, git, and dev installs", () => {
    expect(
      parseInstalledOwlGatePlugin({
        ok: true,
        result: { plugins: [{ key: "matrix7095.owlgate", id: "owlgate", version: "4.2.1", source: "catalog", status: "running" }] },
      }),
    ).toEqual({
      key: "matrix7095.owlgate",
      version: "4.2.1",
      isDev: false,
      source: "catalog",
      status: "running",
    });

    expect(
      parseInstalledOwlGatePlugin({
        plugins: [{ key: "dev.owlgate", id: "owlgate", version: "4.2.1", dev: true, status: "running" }],
      }),
    ).toMatchObject({ key: "dev.owlgate", isDev: true });

    // Real headless Orca Server runtime error fixture
    expect(
      parseInstalledOwlGatePlugin({
        id: "33334b31-159b-4324-8429-9c6768d64afe",
        ok: false,
        error: { code: "runtime_error", message: "Plugin service is not available on this runtime" },
      }),
    ).toBeNull();
  });

  it("parses orca plugin update outcomes including exit 3 approval_required without bypassing approval", () => {
    expect(parsePluginUpdateOutcome(0, JSON.stringify({ ok: true, result: { updated: true } }), "", "matrix7095.owlgate")).toEqual({
      status: "updated",
      pluginKey: "matrix7095.owlgate",
      command: "orca plugin update matrix7095.owlgate",
    });

    expect(parsePluginUpdateOutcome(0, JSON.stringify({ ok: true, result: { updated: false } }), "", "matrix7095.owlgate")).toEqual({
      status: "up_to_date",
      pluginKey: "matrix7095.owlgate",
      command: "orca plugin update matrix7095.owlgate",
    });

    const approvalJson = JSON.stringify({
      ok: false,
      error: {
        code: "approval_required",
        message: "New capabilities require approval",
        data: { fingerprint: "ap1-deadbeef1234" },
      },
    });
    expect(parsePluginUpdateOutcome(3, approvalJson, "", "matrix7095.owlgate")).toEqual({
      status: "approval_required",
      pluginKey: "matrix7095.owlgate",
      command: "orca plugin update matrix7095.owlgate",
      approvalCommand: "orca plugin update matrix7095.owlgate --approve ap1-deadbeef1234",
      detail: "New capabilities require approval",
    });

    const serverErrJson = JSON.stringify({
      ok: false,
      error: { code: "runtime_error", message: "Plugin service is not available on this runtime" },
    });
    expect(parsePluginUpdateOutcome(1, serverErrJson, "", "owlgate")).toMatchObject({
      status: "unsupported",
      pluginKey: "owlgate",
    });
  });

  it("writes managed local CLI shim atomically without leaving temporary files behind", () => {
    const tmp = mkdtempSync(join(tmpdir(), "owlgate-shim-atomic-"));
    try {
      const pluginRoot = join(tmp, "plugin");
      const homeDir = join(tmp, "home");
      mkdirSync(join(pluginRoot, "bin"), { recursive: true });
      writeFileSync(join(pluginRoot, "bin", "owlgate.mjs"), "#!/usr/bin/env node\n", "utf8");
      writeFileSync(join(pluginRoot, "bin", "owlgate.bundle.mjs"), "// bundle\n", "utf8");

      const res = ensureLocalCliAutoInstalled(pluginRoot, homeDir, "linux", "/usr/bin/node");
      expect(res.created).toBe(true);
      expect(res.installedPath).toBe(join(homeDir, ".local", "bin", "owlgate"));
      expect(existsSync(res.installedPath!)).toBe(true);
      expect(readFileSync(res.installedPath!, "utf8")).toContain("# owlgate-plugin-shim");
      const files = readdirSync(join(homeDir, ".local", "bin"));
      expect(files).toEqual(["owlgate"]);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
