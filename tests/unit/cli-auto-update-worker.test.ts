import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { OrcaWorkerApi } from "orca/worker";
import { PLUGIN_VERSION } from "../../src/apps/plugin/orca-env.js";
import type { V1ActionResult, V1PanelSnapshot, V1UpdatePluginResult } from "../../src/apps/plugin/v1-panel-service.js";
import { createPluginWorker, deactivate } from "../../src/apps/plugin/worker.js";
import { STORAGE } from "../../src/apps/plugin/worker/types.js";

function createHarness(initialStore: Record<string, unknown> = {}) {
  const handlers = new Map<string, (payload: unknown) => Promise<unknown> | unknown>();
  const store = new Map<string, unknown>(Object.entries(initialStore));
  const posted: Array<{ readonly event: string; readonly payload: unknown }> = [];
  const orca: OrcaWorkerApi = {
    log: () => {},
    host: { call: async () => ({ workspaces: [], projects: [], agents: [], sessions: [] }) },
    panels: {
      handle: (m, fn) => { handlers.set(m, fn as (payload: unknown) => Promise<unknown> | unknown); },
      post: (event, payload) => { posted.push({ event, payload }); },
    },
    hooks: { on: () => {} },
    events: { on: () => {} },
    storage: {
      get: async (k) => store.get(k),
      set: async (k, v) => { store.set(k, v); },
    },
  };
  return {
    orca,
    store,
    posted,
    call: <T = unknown>(method: string, payload?: unknown) => handlers.get(method)!(payload) as Promise<T>,
  };
}

function makeRemoteStatusResult(cliVersion: string, running = false) {
  return {
    ok: true,
    output: {
      schema_version: 1 as const,
      ok: true as const,
      command: "status",
      protocol_version: 1 as const,
      data: {
        cliVersion,
        paused: false,
        presence: "online",
        pipelines: running
          ? [{
              worktreePath: "/srv/repo",
              state: "running",
              totals: { durationMs: 1000, tokens: 100, openFindings: 0, resolvedFindings: 0 },
              steps: [],
              findings: [],
            }]
          : [],
        policy: {
          source: "default",
          path: "",
          crossFamily: { reviewer: "prefer_cross", oracle: "prefer_cross" },
          review: { arbitrate_after: 3, max_rounds: 6, rotate_after_rounds: 3, rotate_after_tokens: 400_000, timeout_minutes: 30 },
          quota: { agents: {} },
          oracleCandidates: [],
          reviewerCandidates: [],
          rules: [],
        },
      },
    },
  };
}

const flush = () => new Promise<void>((r) => setTimeout(r, 25));

describe("worker CLI auto-update & assisted plugin upgrade", () => {
  const dirs: string[] = [];
  const mkDb = () => {
    const dir = mkdtempSync(join(tmpdir(), "owlgate-auto-sync-"));
    dirs.push(dir);
    return join(dir, "owlgate.v1.sqlite");
  };

  afterEach(async () => {
    await deactivate();
    while (dirs.length > 0) rmSync(dirs.pop()!, { recursive: true, force: true });
  });

  it("respects persisted opt-out preference before running boot local shim repair", async () => {
    let repairCalls = 0;
    const h = createHarness({ [STORAGE.cliAutoUpdate]: false });
    createPluginWorker({
      v1DbPath: mkDb(),
      autoRepairLocalCliShim: true,
      autoSyncCli: true,
      repairLocalCliShim: () => {
        repairCalls += 1;
        return { repaired: true, installedPath: "/tmp/owlgate", reason: "repaired" };
      },
      discoverHosts: async () => ({ hosts: [{ hostId: "local", label: "Local", kind: "local" }] }),
    })(h.orca);

    await flush();
    expect(repairCalls).toBe(0);

    const snap = await h.call<V1PanelSnapshot>("v1.snapshot", { hostId: "local", force: true });
    expect(snap.cliAutoUpdate?.enabled).toBe(false);

    // Turning it back on persists true and triggers local shim repair
    const toggleRes = await h.call<V1ActionResult>("v1.cliAutoUpdate.set", { hostId: "local", enabled: true });
    expect(toggleRes.ok).toBe(true);
    expect(h.store.get(STORAGE.cliAutoUpdate)).toBe(true);
    expect(repairCalls).toBe(1);
    expect(toggleRes.snapshot?.cliAutoUpdate?.enabled).toBe(true);
  });

  it("auto-updates outdated paired server when idle, deduplicates manual click (Singleflight), and never loops on shadowed CLI", async () => {
    let remoteCliVer = "4.0.0";
    let installCalls = 0;
    let releaseInstall!: () => void;
    const installGate = new Promise<void>((r) => { releaseInstall = r; });

    const h = createHarness();
    createPluginWorker({
      v1DbPath: mkDb(),
      autoSyncCli: true,
      discoverHosts: async () => ({
        hosts: [
          { hostId: "local", label: "Local", kind: "local" },
          { hostId: "env:Prod", label: "Prod", kind: "environment", envName: "Prod" },
        ],
      }),
      remoteOps: {
        listRepos: async () => [{ path: "/srv/repo", name: "repo" }],
        runRemote: async () => makeRemoteStatusResult(remoteCliVer, false),
        installCli: async () => {
          installCalls += 1;
          await installGate;
          // Simulate npm-global PATH shadowing on first test check: CLI version stays 4.0.0!
          return { ok: true, message: "Synced OwlGate CLI (preserved existing non-plugin shim)" };
        },
      },
    })(h.orca);

    // Snapshot observes outdated paired CLI -> triggers 1 background auto-update
    const snap1 = await h.call<V1PanelSnapshot>("v1.snapshot", { hostId: "env:Prod", force: true });
    expect(snap1.cliVersion).toBe("4.0.0");
    await flush();
    expect(installCalls).toBe(1);

    // Concurrent manual click joins the exact same Singleflight promise (no 2nd install)
    const manualPromise = h.call<V1ActionResult>("v1.installCli", { hostId: "env:Prod" });
    releaseInstall();
    const manualRes = await manualPromise;
    expect(manualRes.ok).toBe(true);
    expect(installCalls).toBe(1);

    // Because post-install CLI remained 4.0.0 + preserved, breaker tripped as skipped_unmanaged -> next snapshot must NOT loop
    const snap2 = await h.call<V1PanelSnapshot>("v1.snapshot", { hostId: "env:Prod", force: true });
    await flush();
    expect(installCalls).toBe(1);
    expect(snap2.cliAutoUpdate?.status).toBe("skipped_unmanaged");

    // Once user upgrades manually or fixes PATH, version matches PLUGIN_VERSION
    remoteCliVer = PLUGIN_VERSION;
    const snap3 = await h.call<V1PanelSnapshot>("v1.snapshot", { hostId: "env:Prod", force: true });
    expect(snap3.cliVersion).toBe(PLUGIN_VERSION);
  });

  it("defers auto-update while a paired server pipeline is running (Graceful Draining) and syncs once idle", async () => {
    let running = true;
    let remoteCliVer = "4.0.0";
    let installCalls = 0;

    const h = createHarness();
    createPluginWorker({
      v1DbPath: mkDb(),
      autoSyncCli: true,
      discoverHosts: async () => ({
        hosts: [
          { hostId: "local", label: "Local", kind: "local" },
          { hostId: "env:Gpu", label: "Gpu", kind: "environment", envName: "Gpu" },
        ],
      }),
      remoteOps: {
        listRepos: async () => [{ path: "/srv/repo", name: "repo" }],
        runRemote: async () => makeRemoteStatusResult(remoteCliVer, running),
        installCli: async () => {
          installCalls += 1;
          remoteCliVer = PLUGIN_VERSION;
          return { ok: true, message: `Synced OwlGate CLI v${PLUGIN_VERSION}` };
        },
      },
    })(h.orca);

    const busySnap = await h.call<V1PanelSnapshot>("v1.snapshot", { hostId: "env:Gpu", force: true });
    await flush();
    expect(installCalls).toBe(0);
    expect(busySnap.pipelines[0]?.state).toBe("running");

    // Once pipeline finishes, next live snapshot triggers automatic update cleanly
    running = false;
    await h.call<V1PanelSnapshot>("v1.snapshot", { hostId: "env:Gpu", force: true });
    await flush();
    expect(installCalls).toBe(1);
    expect(remoteCliVer).toBe(PLUGIN_VERSION);
  });

  it("surfaces assisted plugin upgrade on newer release and handles approval_required & dev_install cleanly", async () => {
    let nowMs = 1_700_000_000_000;
    let tagCalls = 0;
    let nextUpdateMode: "approval" | "updated" = "approval";

    const h = createHarness();
    createPluginWorker({
      v1DbPath: mkDb(),
      now: () => nowMs,
      autoCheckLatestRelease: true,
      discoverHosts: async () => ({ hosts: [{ hostId: "local", label: "Local", kind: "local" }] }),
      fetchLatestReleaseTag: async () => {
        tagCalls += 1;
        return { ok: true, tag: "v99.0.0" };
      },
      inspectLocalPlugin: async () => ({ key: "matrix7095.owlgate", version: PLUGIN_VERSION, isDev: false, source: "catalog" }),
      updateLocalPlugin: async (key) => {
        if (nextUpdateMode === "approval") {
          return {
            status: "approval_required",
            pluginKey: key,
            command: `orca plugin update ${key}`,
            approvalCommand: `orca plugin update ${key} --approve ap1-test123`,
            detail: "New permissions required",
          };
        }
        return { status: "updated", pluginKey: key, command: `orca plugin update ${key}` };
      },
    })(h.orca);

    await flush();
    expect(tagCalls).toBe(1);

    const snap = await h.call<V1PanelSnapshot>("v1.snapshot", { hostId: "local", force: true });
    expect(snap.pluginUpdate).toMatchObject({
      latestVersion: "99.0.0",
      updateAvailable: true,
      pluginKey: "matrix7095.owlgate",
      command: "orca plugin update matrix7095.owlgate",
    });

    // Exit 3 approval_required surfaces copyable --approve command without auto-approving
    const approvalRes = await h.call<V1UpdatePluginResult>("v1.updatePlugin", { hostId: "local" });
    expect(approvalRes.ok).toBe(false);
    expect(approvalRes.status).toBe("approval_required");
    expect(approvalRes.approvalCommand).toBe("orca plugin update matrix7095.owlgate --approve ap1-test123");
    expect(approvalRes.snapshot?.pluginUpdate?.approvalCommand).toBe("orca plugin update matrix7095.owlgate --approve ap1-test123");

    // Successful update clears approvalCommand
    nextUpdateMode = "updated";
    const okRes = await h.call<V1UpdatePluginResult>("v1.updatePlugin", { hostId: "local" });
    expect(okRes.ok).toBe(true);
    expect(okRes.status).toBe("updated");
    nowMs += 1_000;
  });

  it("refuses overwriting a dev plugin and respects OWLGATE_AUTO_UPDATE_CLI=0 env override", async () => {
    const h = createHarness();
    createPluginWorker({
      v1DbPath: mkDb(),
      env: { OWLGATE_AUTO_UPDATE_CLI: "0" },
      discoverHosts: async () => ({ hosts: [{ hostId: "local", label: "Local", kind: "local" }] }),
      inspectLocalPlugin: async () => ({ key: "dev.owlgate", version: PLUGIN_VERSION, isDev: true, source: "dev" }),
    })(h.orca);

    const snap = await h.call<V1PanelSnapshot>("v1.snapshot", { hostId: "local", force: true });
    expect(snap.cliAutoUpdate?.enabled).toBe(false);
    expect(snap.cliAutoUpdate?.envDisabled).toBe(true);

    const toggleRes = await h.call<V1ActionResult>("v1.cliAutoUpdate.set", { hostId: "local", enabled: true });
    expect(toggleRes.ok).toBe(false);

    const devRes = await h.call<V1UpdatePluginResult>("v1.updatePlugin", { hostId: "local" });
    expect(devRes.ok).toBe(false);
    expect(devRes.status).toBe("dev_install");
  });
});
