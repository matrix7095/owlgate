import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HostApiTerminalDriver } from "../../src/apps/plugin/hosts/host-api-terminal.js";
import { activateSyncTerminals, currentEpoch } from "../../src/apps/plugin/hosts/lifetime.js";
import { cliTerminal, hostApiTerminal } from "../../src/apps/plugin/hosts/open-terminals.js";
import { PairedAccess, type RemoteHostOps } from "../../src/apps/plugin/hosts/paired/access.js";
import { readPairedSnapshot } from "../../src/apps/plugin/hosts/paired/snapshot.js";
import { pairedHost, SYNC_TERMINAL_IDLE_MS } from "../../src/apps/plugin/hosts/paired-host.js";
import { RunMeter, runInTerminal } from "../../src/apps/plugin/hosts/terminal-run.js";
import type { HostApiBridge } from "../../src/apps/plugin/hosts/types.js";
import { listModelsViaOrca } from "../../src/apps/plugin/hosts/models.js";
import { cliShell } from "../../src/apps/plugin/hosts/remote-shell.js";
import { runBatchConfigPathOnPairedEnv, runCliOnPairedEnv } from "../../src/apps/plugin/hosts/run-cli.js";
import { resolvePairedEnvViaHostApi } from "../../src/apps/plugin/hosts/workspaces.js";
import { PANEL_STATUS_ARGS } from "../../src/kernel/panel-status.js";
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

    it.each([
      ["a status process that is started", [15_000], false],
      ["an open terminal that is replaced", [50, 50, 15_000], true],
    ])("keeps to a long wait for the whole host, after %s", async (_, waits, isOpen) => {
      const name = `limit-host-${isOpen}`, host = pairedHost(name), startMs = Date.now(), linesAt: number[] = [], runJson = vi.fn();
      const hostApi: HostApiBridge = { has: (method) => method !== "project.list", call: async (method, params) => {
        if (method === "workspace.list") return { workspaces: [{ id: "w1", repoId: "r1", name: "r", isMainWorktree: true, path: "/r", hostId: "id-1", platform: "linux" }] };
        if (method === "terminal.sendText" || params?.["command"]) linesAt.push(Date.now() - startMs);
        if (method === "terminal.create") return { terminalId: `t${linesAt.length}` };
        const retryAfterMs = method === "terminal.sendText" ? waits.shift() : undefined;
        if (retryAfterMs !== undefined) throw Object.assign(new Error("rate_limited"), { code: "rate_limited", retryAfterMs });
        return method === "terminal.sendText" ? { accepted: true } : { lines: [] };
      } };
      const options = { hostApi, envId: "id-1", runJson, timeoutMs: 12_000 }, args = isOpen ? ["status", "--json"] : [...PANEL_STATUS_ARGS, "--repo-root", "/r"], count = waits.length;
      if (isOpen) host.sync.hostApi = hostApiTerminal(hostApi, "t-open", "w1", false);
      else host.sessionSupport = { identity: JSON.stringify(["id-1", null]), retryAt: 0 };
      const first = runCliOnPairedEnv(name, args, options);
      await vi.advanceTimersByTimeAsync(14_000);
      expect(linesAt).toHaveLength(count);
      expect(await first).toMatchObject({ ok: false });
      void runCliOnPairedEnv(name, ["status", "--json"], options);
      await vi.advanceTimersByTimeAsync(5_000);
      expect(linesAt).toHaveLength(count + 1);
      expect(linesAt.at(-1)).toBeGreaterThanOrEqual(15_000);
      expect(runJson).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(60_000);
    });

    it.each(["status", "paths", "models"] as const)("does not send %s through the command line before a limit of 90 seconds ends", async (kind) => {
      const name = `limit-cli-${kind}`, startMs = Date.now(), waits = [50, 50, 90_000], linesAt: number[] = [], sentAt: number[] = [];
      const hostApi: HostApiBridge = { has: (method) => method !== "project.list", call: async (method) => {
        if (method === "workspace.list") return { workspaces: [{ id: "w1", repoId: "r1", name: "r", isMainWorktree: true, path: "/r", hostId: "id-1", platform: "linux" }] };
        if (method === "terminal.create") return { terminalId: `t${linesAt.length}` };
        if (method !== "terminal.sendText") return { lines: [] };
        linesAt.push(Date.now() - startMs);
        throw Object.assign(new Error("rate_limited"), { code: "rate_limited", retryAfterMs: waits.shift() ?? 50 });
      } };
      const runJson = async (_bin: string, args: readonly string[]) => {
        if (args[0] !== "worktree") sentAt.push(Date.now() - startMs);
        return args[0] === "worktree" ? { ok: true, result: { worktrees: [{ id: "w1", path: "/r", repoId: "r1", isMainWorktree: true, platform: "linux" }] } } : { ok: false, error: "no" };
      };
      pairedHost(name).workspace = { selector: "id:w1", isWindows: false, repos: [], worktrees: [], stamp: null };
      const options = { hostApi, envId: "id-1", runJson, orcaBin: "orca", timeoutMs: 12_000 };
      const ask = () => (kind === "status" ? runCliOnPairedEnv(name, ["status", "--json"], options) : kind === "paths" ? runBatchConfigPathOnPairedEnv(name, ["/r"], options) : listModelsViaOrca(name, "orca", runJson, { hostApi, envId: "id-1" }));
      const first = ask();
      await vi.advanceTimersByTimeAsync(55_000);
      const refused = await first;
      if (kind === "models") expect(refused).toMatchObject({ models: [], error: expect.stringContaining("Try again later") });
      expect([linesAt.length, sentAt.length]).toEqual([3, 0]);
      const second = ask();
      await vi.advanceTimersByTimeAsync(30_000);
      await second;
      expect([linesAt.length, sentAt.length]).toEqual([3, 0]);
      await vi.advanceTimersByTimeAsync(6_000);
      const third = ask();
      await vi.advanceTimersByTimeAsync(60_000);
      await third;
      expect(Math.min(...linesAt.slice(3), ...sentAt)).toBeGreaterThanOrEqual(90_000);
      expect(sentAt.length).toBeGreaterThan(0);
    });

    it.each([["terminal_read_failed", 1], ["terminal_handle_stale", 0]])("closes an open tab that cannot be read (%s)", async (error, closes) => {
      const host = pairedHost(`unread-${error}`), calls: string[] = [], runJson = async (_bin: string, args: readonly string[]) => {
        calls.push(args.slice(0, 2).join(" ") + (args.includes("t-open") ? " t-open" : ""));
        return { ok: false, error: { code: error, message: error, data: { effectsApplied: false } } };
      };
      host.sync.cli = cliTerminal(host.name, "t-open", "id:w1", false, "orca", runJson);
      const shell = cliShell(host, { selector: "id:w1", isWindows: false, repos: [], worktrees: [], stamp: null }, { orcaBin: "orca", runJson, startEpoch: currentEpoch(), sweepOrphans: false });
      const running = shell.run({ title: "t", create: "owlgate status", isDone: () => true }, { timeoutMs: 1_000, pollIntervalMs: 50 });
      await vi.advanceTimersByTimeAsync(5_000);
      await running;
      expect(calls.filter((call) => call === "terminal close t-open")).toHaveLength(closes);
      expect(host.sync.cli).toBeNull();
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
