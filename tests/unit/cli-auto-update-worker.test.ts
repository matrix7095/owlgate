import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { OrcaWorkerApi } from "orca/worker";
import { SqliteV1Store } from "../../src/adapters/sqlite/store.js";
import type { RemoteCliResult } from "../../src/apps/plugin/hosts/types.js";
import { PLUGIN_VERSION } from "../../src/apps/plugin/plugin-version.js";
import type { V1ActionResult, V1UpdatePluginResult } from "../../src/apps/plugin/views/replies.js";
import type { V1PanelSnapshot } from "../../src/apps/plugin/views/snapshot.js";
import { createPluginWorker, deactivate } from "../../src/apps/plugin/worker.js";
import { STORAGE } from "../../src/apps/plugin/worker/storage-keys.js";
import { currentStatus } from "../helpers/paired-host.js";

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

const flush = () => new Promise<void>((r) => setTimeout(r, 40));

function setLocalCaseStatus(dbPath: string, status: "running" | "pass"): void {
  const store = new SqliteV1Store(dbPath);
  try {
    const nowIso = new Date().toISOString();
    store.upsertCase({
      caseId: "rev-local-busy",
      role: "reviewer",
      kind: "review",
      repo: "local/repo",
      branch: "main",
      worktreePath: "/tmp/local-repo",
      status,
      round: 1,
      baseSha: null,
      lastReviewedSha: null,
      planPath: null,
      planHash: null,
      createdAt: nowIso,
      updatedAt: nowIso,
    });
  } finally {
    store.close();
  }
}

function makeRestoredStaleSnapshot(hostId: string, cliVersion: string): V1PanelSnapshot {
  const nowIso = new Date().toISOString();
  return {
    hostId,
    hosts: [
      { hostId: "local", label: "Local", kind: "local", reachable: true, stale: false },
      { hostId, label: hostId.replace(/^env:/, ""), kind: "environment", reachable: true, stale: false },
    ],
    repos: [{ path: "/srv/repo", name: "repo" }],
    repoRoot: "/srv/repo",
    pluginVersion: PLUGIN_VERSION,
    cliVersion,
    cliMissing: false,
    cliUpdateAvailable: true,
    presence: "online",
    paused: false,
    pipelines: [],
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
    refreshedAt: nowIso,
    lastSuccessAt: nowIso,
  };
}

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
    await flush();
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
    const again = await h.call<V1ActionResult>("v1.installCli", { hostId: "env:Prod" });
    expect(again.snapshot?.cliVersion).toBe(PLUGIN_VERSION);
    expect(again.snapshot?.cliAutoUpdate?.status).toBe("idle");
  });

  function pairedStatus(version: string | null): RemoteCliResult {
    if (!version) return { ok: false, output: null, error: "ECONNRESET" };
    const reply = makeRemoteStatusResult(version);
    Object.assign(reply.output.data, currentStatus());
    return reply;
  }

  function pairedUpdate(afterInstall: () => Promise<RemoteCliResult>, preserved = false) {
    const hostId = "env:Lab", h = createHarness({ [STORAGE.cliAutoUpdate]: true });
    let installs = 0;
    createPluginWorker({
      v1DbPath: mkDb(), env: {}, autoSyncCli: true,
      discoverHosts: async () => ({ hosts: [{ hostId, label: "Lab", kind: "environment", envName: "Lab" }] }),
      remoteOps: {
        listRepos: async () => [{ path: "/srv/repo", name: "repo" }],
        runRemote: async () => installs ? afterInstall() : pairedStatus("6.0.16"),
        installCli: async () => {
          installs++;
          return { ok: true, message: preserved ? "preserved existing non-plugin shim" : "Synced OwlGate CLI" };
        },
      },
    })(h.orca);
    return {
      installs: () => installs,
      cached: () => h.call<V1PanelSnapshot>("v1.snapshot", { hostId, cachedOnly: true }),
      refresh: () => h.call<V1PanelSnapshot>("v1.snapshot", { hostId, force: true }),
    };
  }

  it.each([PLUGIN_VERSION, "99.0.0", "6.0.16"])("waits for a fresh CLI version after a failed post-install read (%s)", async (version) => {
    let reported: string | null = null;
    const host = pairedUpdate(async () => pairedStatus(reported));
    await flush();
    const stale = { cliVersion: "6.0.16", dataStale: true, hostError: "ECONNRESET", cliAutoUpdate: { enabled: true, status: "idle" } };
    expect(await host.cached()).toMatchObject(stale);
    if (version === "99.0.0") expect(await host.refresh()).toMatchObject(stale);
    reported = version;
    const confirmed = await host.refresh();
    expect(confirmed).toMatchObject({ cliVersion: version, dataStale: false, hostError: null });
    if (version === "6.0.16") {
      expect(confirmed.cliAutoUpdate).toMatchObject({ status: "skipped_unmanaged", detail: "unmanaged CLI shadowed (v6.0.16)" });
      reported = PLUGIN_VERSION;
    } else expect(confirmed.cliAutoUpdate).toEqual({ enabled: true, status: "idle" });
    expect((await host.refresh()).cliAutoUpdate).toEqual({ enabled: true, status: "idle" });
    expect(host.installs()).toBe(1);
  });

  it.each([
    { name: "a confirmed update", version: PLUGIN_VERSION, preserved: false, detail: null },
    { name: "a fresh old version", version: "6.0.16", preserved: false, detail: "unmanaged CLI shadowed (v6.0.16)" },
    { name: "a preserved shim despite a failed read", version: null, preserved: true, detail: "SHIM-PRESERVED" },
  ])("handles $name immediately after an automatic install", async ({ version, preserved, detail }) => {
    const host = pairedUpdate(async () => pairedStatus(version), preserved);
    await flush();
    const expected = detail ? { enabled: true, status: "skipped_unmanaged", detail } : { enabled: true, status: "idle" };
    expect((await host.cached()).cliAutoUpdate).toEqual(expected);
    expect((await host.refresh()).cliAutoUpdate).toEqual(expected);
    expect(host.installs()).toBe(1);
  });

  it.each([false, true])("uses a live version despite status format warnings (failed first read: %s)", async (failFirst) => {
    const legacy = makeRemoteStatusResult("6.0.16");
    let reply: RemoteCliResult = failFirst ? pairedStatus(null) : legacy;
    const host = pairedUpdate(async () => reply);
    await flush();
    if (failFirst) {
      expect(await host.cached()).toMatchObject({ dataStale: true, cliAutoUpdate: { status: "idle" } });
      reply = legacy;
    }
    const old = failFirst ? await host.refresh() : await host.cached();
    expect(old).toMatchObject({ dataStale: false, cliVersion: "6.0.16", cliAutoUpdate: { status: "skipped_unmanaged" } });
    expect(old.hostError).toContain("lacks delegation data");

    const newer = makeRemoteStatusResult("99.0.0");
    Object.assign(newer.output.data, { snapshotVersion: 99 });
    reply = newer;
    const recovered = await host.refresh();
    expect(recovered.hostError).toContain("uses status format 99");
    expect(recovered.cliAutoUpdate).toEqual({ enabled: true, status: "idle" });
    expect(host.installs()).toBe(1);
  });

  it("still verifies the completed install after a rejected status request", async () => {
    let first = true;
    const host = pairedUpdate(async () => {
      if (first) {
        first = false;
        throw new Error("ECONNRESET");
      }
      return pairedStatus("6.0.16");
    });
    await flush();
    expect((await host.cached()).cliAutoUpdate?.status).toBe("idle");
    expect((await host.refresh()).cliAutoUpdate?.status).toBe("skipped_unmanaged");
    expect(host.installs()).toBe(1);
  });

  it("keeps waiting through a failed reply with a version and a live reply without one", async () => {
    let reply: RemoteCliResult = { ...makeRemoteStatusResult("6.0.16"), ok: false };
    const host = pairedUpdate(async () => reply);
    await flush();
    expect(await host.cached()).toMatchObject({ cliVersion: "6.0.16", dataStale: true, cliAutoUpdate: { status: "idle" } });
    expect((await host.refresh()).cliAutoUpdate?.status).toBe("idle");
    reply = makeRemoteStatusResult("");
    expect(await host.refresh()).toMatchObject({ cliVersion: null, dataStale: false, cliAutoUpdate: { status: "idle" } });
    reply = pairedStatus("6.0.16");
    expect((await host.refresh()).cliAutoUpdate?.status).toBe("skipped_unmanaged");
    expect(host.installs()).toBe(1);
  });

  it("keeps the newer forced snapshot when the automatic post-install read finishes late", async () => {
    const late = Promise.withResolvers<string>();
    let reads = 0;
    const host = pairedUpdate(async () => pairedStatus(++reads === 1 ? await late.promise : PLUGIN_VERSION));
    await flush();
    expect(reads).toBe(1);
    expect(await host.refresh()).toMatchObject({ cliVersion: PLUGIN_VERSION, cliAutoUpdate: { status: "idle" } });
    late.resolve("6.0.16");
    await flush();
    expect(await host.cached()).toMatchObject({ cliVersion: PLUGIN_VERSION, cliAutoUpdate: { status: "idle" } });
    expect(host.installs()).toBe(1);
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

  it("[F1] re-enabling auto-update revalidates live paired state before installing (both in-memory and disk-restored stale snapshots)", async () => {
    const cases: Array<{
      readonly name: string;
      readonly restored: boolean;
      readonly liveOutcome: "newer" | "missing" | "busy" | "unreachable" | "still_older";
      readonly expectedInstalls: number;
    }> = [
      { name: "in-memory stale -> live newer", restored: false, liveOutcome: "newer", expectedInstalls: 0 },
      { name: "in-memory stale -> live missing", restored: false, liveOutcome: "missing", expectedInstalls: 0 },
      { name: "in-memory stale -> live busy", restored: false, liveOutcome: "busy", expectedInstalls: 0 },
      { name: "in-memory stale -> live unreachable", restored: false, liveOutcome: "unreachable", expectedInstalls: 0 },
      { name: "in-memory stale -> live still older", restored: false, liveOutcome: "still_older", expectedInstalls: 1 },
      { name: "restored disk stale -> live newer", restored: true, liveOutcome: "newer", expectedInstalls: 0 },
      { name: "restored disk stale -> live still older", restored: true, liveOutcome: "still_older", expectedInstalls: 1 },
    ];

    for (const tc of cases) {
      let phase: "stale" | "live" = tc.restored ? "live" : "stale";
      let installCalls = 0;
      let installedVer = "4.0.0";
      const initStore: Record<string, unknown> = { [STORAGE.cliAutoUpdate]: false };
      if (tc.restored) {
        initStore[STORAGE.snapshot] = { "env:Prod": makeRestoredStaleSnapshot("env:Prod", "4.0.0") };
      }

      const h = createHarness(initStore);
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
          runRemote: async () => {
            if (phase === "stale") return makeRemoteStatusResult("4.0.0", false);
            if (tc.liveOutcome === "newer") return makeRemoteStatusResult("99.0.0", false);
            if (tc.liveOutcome === "missing") return { ok: false, output: null, error: "owlgate: command not found", cliMissing: true };
            if (tc.liveOutcome === "busy") return makeRemoteStatusResult("4.0.0", true);
            if (tc.liveOutcome === "unreachable") return { ok: false, output: null, error: "ssh connection refused" };
            return makeRemoteStatusResult(installedVer, false);
          },
          installCli: async () => {
            installCalls += 1;
            installedVer = PLUGIN_VERSION;
            return { ok: true, message: `Synced OwlGate CLI v${PLUGIN_VERSION}` };
          },
        },
      })(h.orca);

      if (!tc.restored) {
        const staleSnap = await h.call<V1PanelSnapshot>("v1.snapshot", { hostId: "env:Prod", force: true });
        expect(staleSnap.cliVersion).toBe("4.0.0");
        phase = "live";
      } else {
        await flush();
      }
      expect(installCalls).toBe(0);

      const toggleRes = await h.call<V1ActionResult>("v1.cliAutoUpdate.set", { hostId: "env:Prod", enabled: true });
      expect(toggleRes.ok).toBe(true);
      await flush();
      expect(installCalls, tc.name).toBe(tc.expectedInstalls);
      await deactivate();
    }
  });

  it("[F2] defers local shim repair while a local review is running on boot or toggle from any host, retries once on idle, and honors opt-out before idle", async () => {
    const dbPath = mkDb();
    setLocalCaseStatus(dbPath, "running");
    let repairCalls = 0;

    const h = createHarness();
    createPluginWorker({
      v1DbPath: dbPath,
      autoRepairLocalCliShim: true,
      autoSyncCli: true,
      repairLocalCliShim: () => {
        repairCalls += 1;
        return { repaired: true, installedPath: "/tmp/owlgate", reason: "repaired" };
      },
      discoverHosts: async () => ({
        hosts: [
          { hostId: "local", label: "Local", kind: "local" },
          { hostId: "env:Prod", label: "Prod", kind: "environment", envName: "Prod" },
        ],
      }),
      remoteOps: {
        listRepos: async () => [],
        runRemote: async () => makeRemoteStatusResult(PLUGIN_VERSION, false),
      },
    })(h.orca);

    // Boot while local pipeline is running must defer
    await flush();
    expect(repairCalls).toBe(0);

    // Re-enabling from local or paired host while still running must also defer
    await h.call("v1.cliAutoUpdate.set", { hostId: "local", enabled: false });
    await h.call("v1.cliAutoUpdate.set", { hostId: "local", enabled: true });
    await flush();
    expect(repairCalls).toBe(0);

    await h.call("v1.cliAutoUpdate.set", { hostId: "env:Prod", enabled: false });
    await h.call("v1.cliAutoUpdate.set", { hostId: "env:Prod", enabled: true });
    await flush();
    expect(repairCalls).toBe(0);

    // Once local review completes, the next live idle local snapshot runs repair once
    setLocalCaseStatus(dbPath, "pass");
    await h.call<V1PanelSnapshot>("v1.snapshot", { hostId: "local", force: true });
    await flush();
    expect(repairCalls).toBe(1);

    // Subsequent idle snapshots do not re-trigger pending repair
    await h.call<V1PanelSnapshot>("v1.snapshot", { hostId: "local", force: true });
    await flush();
    expect(repairCalls).toBe(1);
    await deactivate();

    // Disabling auto-update before local work completes cancels the deferred repair
    const dbPath2 = mkDb();
    setLocalCaseStatus(dbPath2, "running");
    let repairCalls2 = 0;
    const h2 = createHarness();
    createPluginWorker({
      v1DbPath: dbPath2,
      autoRepairLocalCliShim: true,
      repairLocalCliShim: () => {
        repairCalls2 += 1;
        return { repaired: true, installedPath: "/tmp/owlgate", reason: "repaired" };
      },
      discoverHosts: async () => ({ hosts: [{ hostId: "local", label: "Local", kind: "local" }] }),
    })(h2.orca);

    await flush();
    expect(repairCalls2).toBe(0);
    await h2.call("v1.cliAutoUpdate.set", { hostId: "local", enabled: false });
    setLocalCaseStatus(dbPath2, "pass");
    await h2.call<V1PanelSnapshot>("v1.snapshot", { hostId: "local", force: true });
    await flush();
    expect(repairCalls2).toBe(0);
  });

  it("[F3] checks unselected paired hosts on startup without changing active host and respects opt-out and env disable", async () => {
    const installed: string[] = [];
    const versions = new Map<string, string>([
      ["Old", "4.0.0"],
      ["Newer", "99.0.0"],
    ]);

    const h = createHarness();
    createPluginWorker({
      v1DbPath: mkDb(),
      autoSyncCli: true,
      discoverHosts: async () => ({
        hosts: [
          { hostId: "local", label: "Local", kind: "local" },
          { hostId: "env:Old", label: "Old", kind: "environment", envName: "Old" },
          { hostId: "env:Newer", label: "Newer", kind: "environment", envName: "Newer" },
          { hostId: "env:Missing", label: "Missing", kind: "environment", envName: "Missing" },
        ],
      }),
      remoteOps: {
        listRepos: async () => [{ path: "/srv/repo", name: "repo" }],
        runRemote: async (envName) => {
          if (envName === "Missing") return { ok: false, output: null, error: "owlgate: command not found", cliMissing: true };
          return makeRemoteStatusResult(versions.get(envName) ?? PLUGIN_VERSION, false);
        },
        installCli: async (envName) => {
          installed.push(envName);
          versions.set(envName, PLUGIN_VERSION);
          return { ok: true, message: `Synced OwlGate CLI v${PLUGIN_VERSION}` };
        },
      },
    })(h.orca);

    // No panel request at all: only the older idle paired host installs once
    await flush();
    expect(installed).toEqual(["Old"]);
    expect(h.store.get(STORAGE.activeHost)).toBeUndefined();
    await deactivate();

    // Persisted opt-out prevents startup paired installation
    const optOutInstalled: string[] = [];
    const hOptOut = createHarness({ [STORAGE.cliAutoUpdate]: false });
    createPluginWorker({
      v1DbPath: mkDb(),
      autoSyncCli: true,
      discoverHosts: async () => ({
        hosts: [
          { hostId: "local", label: "Local", kind: "local" },
          { hostId: "env:Old", label: "Old", kind: "environment", envName: "Old" },
        ],
      }),
      remoteOps: {
        listRepos: async () => [{ path: "/srv/repo", name: "repo" }],
        runRemote: async () => makeRemoteStatusResult("4.0.0", false),
        installCli: async (envName) => {
          optOutInstalled.push(envName);
          return { ok: true, message: `Synced OwlGate CLI v${PLUGIN_VERSION}` };
        },
      },
    })(hOptOut.orca);
    await flush();
    expect(optOutInstalled).toEqual([]);
    await deactivate();

    // Environment disable prevents startup paired installation
    const envInstalled: string[] = [];
    const hEnv = createHarness();
    createPluginWorker({
      v1DbPath: mkDb(),
      autoSyncCli: true,
      env: { OWLGATE_AUTO_UPDATE_CLI: "0" },
      discoverHosts: async () => ({
        hosts: [
          { hostId: "local", label: "Local", kind: "local" },
          { hostId: "env:Old", label: "Old", kind: "environment", envName: "Old" },
        ],
      }),
      remoteOps: {
        listRepos: async () => [{ path: "/srv/repo", name: "repo" }],
        runRemote: async () => makeRemoteStatusResult("4.0.0", false),
        installCli: async (envName) => {
          envInstalled.push(envName);
          return { ok: true, message: `Synced OwlGate CLI v${PLUGIN_VERSION}` };
        },
      },
    })(hEnv.orca);
    await flush();
    expect(envInstalled).toEqual([]);
  });
});
