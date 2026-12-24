import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HostApiTerminalDriver } from "../../next/apps/plugin/hosts/host-api-terminal.js";
import { activateSyncTerminals, currentEpoch } from "../../next/apps/plugin/hosts/lifetime.js";
import { hostApiTerminal } from "../../next/apps/plugin/hosts/open-terminals.js";
import { PairedAccess, type RemoteHostOps } from "../../next/apps/plugin/hosts/paired/access.js";
import { readPairedSnapshot } from "../../next/apps/plugin/hosts/paired/snapshot.js";
import { pairedHost, SYNC_TERMINAL_IDLE_MS } from "../../next/apps/plugin/hosts/paired-host.js";
import { RunMeter, runInTerminal } from "../../next/apps/plugin/hosts/terminal-run.js";
import type { HostApiBridge } from "../../next/apps/plugin/hosts/types.js";
import { resolvePairedEnvViaHostApi } from "../../next/apps/plugin/hosts/workspaces.js";
import { PLUGIN_VERSION } from "../../src/apps/plugin/plugin-version.js";

describe("clients for paired hosts", () => {
  afterEach(() => { vi.useRealTimers(); });

  describe("status of an old CLI", () => {
    const row = { worktreePath: "/r/a", repo: "o/a", branch: "main", updatedAt: "2026-01-02T03:04:05.000Z", state: "pass", totals: {}, steps: [], findings: [] };
    const read = (data: Record<string, unknown>) => {
      const ops: RemoteHostOps = { listRepos: async () => [{ path: "/r/a", name: "a" }], runRemote: async () => ({ ok: true, output: { schema_version: 1, ok: true, command: "status", protocol_version: 1, data } as never }) };
      return readPairedSnapshot(new PairedAccess("box", ops), { hostId: "env:box", hosts: [], repoRoot: "/r/a" });
    };

    it("shows the rows when only the delegation is missing, and asks to upgrade", async () => {
      const snap = await read({ cliVersion: "4.0.0", repoRoot: "/r/a", pipelines: [row] });
      expect(snap.pipelines.map((p) => p.worktreePath)).toEqual(["/r/a"]);
      expect(snap).not.toHaveProperty("delegation");
      expect(snap).toMatchObject({ cliUpdateAvailable: true, hostError: `Remote host box (v4.0.0) lacks delegation data; upgrade remote owlgate CLI to v${PLUGIN_VERSION}.` });
      expect(snap).not.toHaveProperty("timelineSyncedAt");
    });
    it("clears the rows when a status with a version lacks the delegation", async () => {
      const snap = await read({ cliVersion: PLUGIN_VERSION, snapshotVersion: 1, repoRoot: "/r/a", pipelines: [row] });
      expect(snap.pipelines).toEqual([]);
      expect(snap.hostError).toContain("sent status data that this plugin cannot read");
    });
    it("asks to update the plugin for a newer status format", async () => {
      const snap = await read({ cliVersion: "99.0.0", snapshotVersion: 99, repoRoot: "/r/a", pipelines: [row] });
      expect(snap).toMatchObject({ pipelines: [], cliUpdateAvailable: false });
      expect(snap.hostError).toContain("update the OwlGate plugin");
    });
  });

  describe("terminal of the plugin interface", () => {
    /** Orca refuses each line for `retryAfterMs`. */
    const setUp = (retryAfterMs: number, timeMs = 1_000) => {
      const calls: string[] = [], hostApi: HostApiBridge = {
        has: () => true,
        call: async (method) => {
          calls.push(method);
          if (method === "terminal.create") return { terminalId: `t${calls.length}` };
          if (method === "terminal.sendText") throw Object.assign(new Error("rate_limited"), { code: "rate_limited", retryAfterMs, data: { code: "rate_limited", retryAfterMs } });
          return null;
        },
      };
      const route = { host: pairedHost(`limit-${retryAfterMs}`), hostApi, workspaceId: "w1", isWindows: false, startEpoch: currentEpoch(), isReadOnly: true }, meter = new RunMeter();
      const driver = new HostApiTerminalDriver(route, { title: "t", create: "owlgate status", isDone: () => true }, { timeoutMs: 1_000, deadlineMs: Date.now() + timeMs, pollIntervalMs: 50 }, meter);
      return { calls, sends: () => calls.filter((method) => method === "terminal.sendText").length, creates: () => calls.filter((method) => method === "terminal.create").length, run: () => runInTerminal(route.startEpoch, driver, meter) };
    };
    beforeEach(() => {
      vi.useFakeTimers();
      activateSyncTerminals();
    });

    it("does not send again when Orca wants a longer wait than there is time", async () => {
      const { sends, creates, calls, run } = setUp(1_200), running = run();
      await vi.advanceTimersByTimeAsync(5_000);
      expect(await running).toMatchObject({ ok: false, timedOut: true, fallback: false });
      expect([creates(), sends()]).toEqual([1, 1]);
      expect(calls.at(-1)).toBe("terminal.close");
    });
    it("waits as long as Orca asks, also when that is long", async () => {
      const { sends, run } = setUp(10_000, 8_000), running = run();
      await vi.advanceTimersByTimeAsync(20_000);
      expect(await running).toMatchObject({ ok: false, timedOut: true });
      expect(sends()).toBe(1);
      const patient = setUp(6_000, 11_000), waiting = patient.run();
      await vi.advanceTimersByTimeAsync(5_900);
      expect(patient.sends()).toBe(1);
      await vi.advanceTimersByTimeAsync(20_000);
      await waiting;
      expect(patient.sends()).toBe(2);
    });
    it("does not send again when it wakes up after the deadline", async () => {
      const { sends, creates, run } = setUp(400), running = run();
      await vi.advanceTimersByTimeAsync(100);
      vi.setSystemTime(Date.now() + 60_000); // The computer slept.
      await vi.advanceTimersByTimeAsync(400);
      expect(await running).toMatchObject({ ok: false, timedOut: true, fallback: false });
      expect([creates(), sends()]).toEqual([1, 1]);
    });

    it("is closed after a time without use, but not under a running command", async () => {
      const closed: string[] = [], host = pairedHost("IdleBox"), hostApi: HostApiBridge = { call: async (_method, params) => { closed.push(String(params?.["terminalId"])); } };
      host.sync.hostApi = hostApiTerminal(hostApi, "t-idle", "w1", false);
      let finish = () => {};
      const command = host.enqueue(() => new Promise<void>((resolve) => { finish = resolve; }), "high", true);
      await vi.advanceTimersByTimeAsync(0);
      host.keepSyncOpen();
      await vi.advanceTimersByTimeAsync(SYNC_TERMINAL_IDLE_MS);
      expect(closed).toEqual([]);
      finish();
      await command;
      await vi.advanceTimersByTimeAsync(SYNC_TERMINAL_IDLE_MS - 1);
      expect(closed).toEqual([]);
      await vi.advanceTimersByTimeAsync(1);
      expect(closed).toEqual(["t-idle"]);
      expect(host.sync.hostApi).toBeNull();
    });
  });

  it("keeps the order of the projects when Orca lists a path twice", async () => {
    const workspaces = ["/r/c", "/r/a", "/r/b", "/r/c"].map((path, i) => ({ id: `w${i}`, path, hostId: "box" })), hostApi: HostApiBridge = { has: (method) => method === "workspace.list", call: async () => ({ workspaces }) };
    const found = await resolvePairedEnvViaHostApi(hostApi, "box");
    expect(found.ok && found.wt.repos.map(({ path }) => path)).toEqual(["/r/c", "/r/a", "/r/b"]);
  });
});
