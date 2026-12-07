import { mkdtempSync, mkdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { describe, expect, it, vi } from "vitest";
import { isReadOnlyServeCommand, serveCli, type CliExecutionResult } from "../../src/apps/cli/index.js";
import {
  buildPairedEnvCommand,
  clipboardCommands,
  pairedEnvTarget,
  pairedTargetFingerprint,
  parseSshConfigAliases,
  parseSshConfigIncludes,
  parseSshGDestinationSpec,
  pickSshAliasForPairedEnv,
  readSshConfigAliasesFromFile,
  sameHostAddress,
} from "../../src/apps/plugin/orca-env.js";
import {
  describeHostConnection,
  resetDirectSshChannel,
  SshServeChannel,
  sshEnv,
  sshMuxArgs,
  sshServeCommand,
  trySshServe,
  type ServeEventPayload,
} from "../../src/apps/plugin/transport.js";

function fakeSsh() {
  const stdin = new PassThrough(), stdout = new PassThrough(), stderr = new PassThrough();
  const child = Object.assign(new EventEmitter(), { stdin, stdout, stderr, kill: () => child.emit("close") });
  const sent: unknown[] = [];
  stdin.on("data", (b: Buffer) => { for (const l of b.toString().split("\n")) if (l) sent.push(JSON.parse(l)); });
  const reply = (o: unknown) => stdout.write(`${JSON.stringify(o)}\n`);
  return { child: child as unknown as ChildProcessWithoutNullStreams, sent, reply };
}

const okVersion = { schema_version: 1, ok: true, command: "version", protocol_version: 1, data: { version: "9.9.9" } };
const mkCliRes = (command: string, data: Record<string, unknown> = {}): CliExecutionResult => ({
  exitCode: 0,
  framed: false,
  output: { schema_version: 1, ok: true, command, protocol_version: 1, data },
});

describe("owlgate serve", () => {
  it("answers each request line by id and refuses bad or nested requests", async () => {
    const input = new PassThrough(), lines: Record<string, unknown>[] = [];
    const done = serveCli(input, (l) => lines.push(JSON.parse(l) as Record<string, unknown>), { cwd: process.cwd() }, { watchDir: null });
    input.end(['{"id":"a","args":["version"]}', "not json", '{"id":"b","args":["serve"]}', '{"id":"c","args":[1]}', ""].join("\n"));
    await done;
    expect(lines[0]).toEqual({ ready: true });
    expect(lines.find((l) => l["id"] === "a")).toMatchObject({ id: "a", output: { ok: true, command: "version", data: { features: ["serve"] } } });
    const errs = lines.slice(1).filter((l) => typeof l["error"] === "string");
    expect(errs.map((l) => l["id"])).toEqual([null, "b", "c"]);
  });

  it("runs read-only commands concurrently so a later fast request finishes before a slow 500ms one", async () => {
    const input = new PassThrough();
    const order: string[] = [];
    const done = serveCli(
      input,
      (l) => {
        const parsed = JSON.parse(l) as { id?: string };
        if (parsed.id) order.push(parsed.id);
      },
      { cwd: process.cwd() },
      {
        watchDir: null,
        run: async (args) => {
          if (args[0] === "config" && args[1] === "show") {
            await new Promise((r) => setTimeout(r, 500));
            return mkCliRes("config", { slow: true });
          }
          await new Promise((r) => setTimeout(r, 10));
          return mkCliRes(args[0] ?? "version", { fast: true });
        },
      },
    );
    input.end(['{"id":"slow","args":["config","show"]}', '{"id":"fast","args":["version"]}', ""].join("\n"));
    await done;
    expect(order).toEqual(["fast", "slow"]);
  });

  it("executes write commands serially in arrival order", async () => {
    const input = new PassThrough();
    const timeline: string[] = [];
    const done = serveCli(
      input,
      () => {},
      { cwd: process.cwd() },
      {
        watchDir: null,
        run: async (args) => {
          const cmd = args[0] ?? "";
          timeline.push(`start:${cmd}`);
          await new Promise((r) => setTimeout(r, cmd === "pause" ? 60 : 5));
          timeline.push(`end:${cmd}`);
          return mkCliRes(cmd);
        },
      },
    );
    input.end(['{"id":"w1","args":["pause"]}', '{"id":"w2","args":["resume"]}', ""].join("\n"));
    await done;
    expect(timeline).toEqual(["start:pause", "end:pause", "start:resume", "end:resume"]);
    // Write-capable subcommands/flags (including aliases and =true forms) must NOT bypass the serialized write queue.
    expect(isReadOnlyServeCommand(["ketchup"])).toBe(false);
    expect(isReadOnlyServeCommand(["show", "r1", "--open"])).toBe(false);
    expect(isReadOnlyServeCommand(["show", "r1", "--open=true"])).toBe(false);
    expect(isReadOnlyServeCommand(["doctor", "--probe-remote"])).toBe(false);
    expect(isReadOnlyServeCommand(["doctor", "--probe-remote=true"])).toBe(false);
    expect(isReadOnlyServeCommand(["doctor", "--reprobe"])).toBe(false);
    expect(isReadOnlyServeCommand(["show", "r1"])).toBe(true);
    expect(isReadOnlyServeCommand(["doctor"])).toBe(true);
    expect(isReadOnlyServeCommand(["config", "show"])).toBe(true);
  });

  it("skips a queued write when the client sends a cancel frame before it starts", async () => {
    const input = new PassThrough();
    const ran: string[] = [];
    const releaseFirst = Promise.withResolvers<void>();
    const startedFirst = Promise.withResolvers<void>();
    const done = serveCli(
      input,
      () => {},
      { cwd: process.cwd() },
      {
        watchDir: null,
        run: async (args) => {
          ran.push(args[0] ?? "");
          if (args[0] === "pause") {
            startedFirst.resolve();
            await releaseFirst.promise;
          }
          return mkCliRes(args[0] ?? "ok");
        },
      },
    );
    input.write('{"id":"w1","args":["pause"]}\n');
    input.write('{"id":"w2","args":["resume"]}\n');
    await startedFirst.promise;
    input.write('{"cancel":"w2"}\n');
    releaseFirst.resolve();
    input.end();
    await done;
    expect(ran).toEqual(["pause"]);
  });

  it("writes complete JSON-parseable lines atomically under concurrent load", async () => {
    const input = new PassThrough();
    const rawWrites: string[] = [];
    const done = serveCli(
      input,
      (chunk) => rawWrites.push(chunk),
      { cwd: process.cwd() },
      {
        watchDir: null,
        run: async (args) => {
          await new Promise((r) => setTimeout(r, Math.floor(Math.random() * 15)));
          return mkCliRes(args[0] ?? "status", { payload: "x".repeat(4_000), arg: args[1] ?? "" });
        },
      },
    );
    const reqs = Array.from({ length: 12 }, (_, i) => JSON.stringify({ id: `r-${i}`, args: ["status", String(i)] }));
    input.end(`${reqs.join("\n")}\n`);
    await done;
    expect(rawWrites).toHaveLength(13); // 1 ready + 12 replies
    for (const chunk of rawWrites) {
      expect(chunk.endsWith("\n")).toBe(true);
      expect(chunk.slice(0, -1)).not.toContain("\n");
      expect(() => JSON.parse(chunk)).not.toThrow();
    }
  });

  it("emits debounced ledger.changed event when ledger sqlite/wal changes and tolerates missing watchDir", async () => {
    const missingInput = new PassThrough();
    const missingLines: string[] = [];
    const missingDone = serveCli(missingInput, (l) => missingLines.push(l), { cwd: process.cwd() }, { watchDir: "/nonexistent/owlgate-watch-dir-xyz" });
    missingInput.end('{"id":"1","args":["version"]}\n');
    await missingDone;
    expect(missingLines.map((l) => JSON.parse(l))).toEqual([
      { ready: true },
      { event: "ledger.watch.unavailable" },
      expect.objectContaining({ id: "1", output: expect.objectContaining({ ok: true }) }),
    ]);

    const dir = mkdtempSync(join(tmpdir(), "og-serve-watch-"));
    try {
      const input = new PassThrough();
      const events: Record<string, unknown>[] = [];
      const done = serveCli(
        input,
        (l) => {
          const parsed = JSON.parse(l) as Record<string, unknown>;
          if (parsed["event"]) events.push(parsed);
        },
        { cwd: process.cwd() },
        { watchDir: dir, debounceMs: 50 },
      );
      await new Promise((r) => setTimeout(r, 30));
      writeFileSync(join(dir, "ledger.v1.sqlite-wal"), "change-1");
      writeFileSync(join(dir, "ledger.v1.sqlite-wal"), "change-2");
      await vi.waitFor(() => expect(events).toEqual([{ event: "ledger.changed" }]), { timeout: 2_000 });
      input.end();
      await done;
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("SshServeChannel", () => {
  it("sends requests after ready and resolves them by id, out of order", async () => {
    const f = fakeSsh();
    const ch = new SshServeChannel("me@host", () => f.child);
    const p1 = ch.request(["version"], 5_000), p2 = ch.request(["status"], 5_000);
    f.reply({ ready: true });
    await new Promise((r) => setTimeout(r, 10));
    expect(f.sent).toEqual([{ id: "1", args: ["version"] }, { id: "2", args: ["status"] }]);
    f.reply({ id: "2", error: "boom" });
    f.reply({ id: "1", output: okVersion });
    expect(await p1).toMatchObject({ ok: true, output: { data: { version: "9.9.9" } } });
    expect(await p2).toMatchObject({ ok: false, error: "boom" });
    ch.close();
  });

  it("returns null when the host has no serve, so the caller falls back to per-call SSH", async () => {
    const f = fakeSsh();
    const ch = new SshServeChannel("me@host", () => f.child);
    const p = ch.request(["version"], 5_000);
    f.reply({ serve: false });
    expect(await p).toBeNull();
    expect(ch.closed).toBe(true);
    expect(ch.serveUnsupported).toBe(true);
  });

  it("keeps channel open on a single request timeout so the next request succeeds", async () => {
    const f = fakeSsh();
    const ch = new SshServeChannel("me@host", () => f.child);
    f.reply({ ready: true });
    const slow = ch.request(["status"], 25);
    expect(await slow).toMatchObject({ ok: false, stale: true, error: expect.stringContaining("timeout") });
    expect(ch.closed).toBe(false);

    const next = ch.request(["version"], 5_000);
    await new Promise((r) => setTimeout(r, 10));
    f.reply({ id: "2", output: okVersion });
    expect(await next).toMatchObject({ ok: true, output: { data: { version: "9.9.9" } } });
    expect(ch.closed).toBe(false);
    ch.close();
  });

  it("closes channel after 3 consecutive request timeouts with no output", async () => {
    const f = fakeSsh();
    const ch = new SshServeChannel("me@host", () => f.child);
    f.reply({ ready: true });
    expect(await ch.request(["status"], 15)).toMatchObject({ ok: false, stale: true });
    expect(ch.closed).toBe(false);
    expect(await ch.request(["status"], 15)).toMatchObject({ ok: false, stale: true });
    expect(ch.closed).toBe(false);
    expect(await ch.request(["status"], 15)).toMatchObject({ ok: false, stale: true });
    expect(ch.closed).toBe(true);
  });

  it("dispatches event lines via onEvent without disturbing in-flight requests", async () => {
    const f = fakeSsh();
    const received: Array<{ target: string; event: ServeEventPayload }> = [];
    const ch = new SshServeChannel("me@host", () => f.child, false, (target, event) => {
      received.push({ target, event });
    });
    f.reply({ ready: true });
    const pending = ch.request(["version"], 5_000);
    await new Promise((r) => setTimeout(r, 10));
    f.reply({ event: "ledger.changed" });
    f.reply({ noise: "no-id" });
    await new Promise((r) => setTimeout(r, 10));
    expect(received).toEqual([{ target: "me@host", event: { event: "ledger.changed" } }]);
    f.reply({ id: "1", output: okVersion });
    expect(await pending).toMatchObject({ ok: true, output: { data: { version: "9.9.9" } } });
    ch.close();
  });

  it("closes instead of crashing when the SSH input pipe breaks and fails pending requests on drop", async () => {
    const f = fakeSsh();
    const ch = new SshServeChannel("me@host", () => f.child);
    f.reply({ ready: true });
    const p = ch.request(["status"], 5_000);
    await new Promise((r) => setTimeout(r, 10));
    f.child.stdin.emit("error", Object.assign(new Error("write EPIPE"), { code: "EPIPE" }));
    expect(await p).toMatchObject({ ok: false, error: expect.stringContaining("closed") });

    const g = fakeSsh();
    const ch2 = new SshServeChannel("me@host", () => g.child);
    g.reply({ ready: true });
    const pending = ch2.request(["status"], 5_000);
    await new Promise((r) => setTimeout(r, 10));
    g.child.emit("close");
    expect(await pending).toMatchObject({ ok: false, error: expect.stringContaining("closed") });
  });

  it("uses ServerAliveInterval=5 and a cmd/findstr serve command when targeting a Windows SSH host", () => {
    const f = fakeSsh();
    let spawnedArgs: readonly string[] = [];
    const ch = new SshServeChannel("me@winnas", (_c, a) => { spawnedArgs = a; return f.child; }, true);
    expect(spawnedArgs).toContain("ServerAliveInterval=5");
    expect(spawnedArgs).toContain("ServerAliveCountMax=3");
    const spawnedCmd = spawnedArgs[spawnedArgs.length - 1] ?? "";
    expect(spawnedCmd).toBe(sshServeCommand(true));
    expect(spawnedCmd).toContain("cmd /d /c");
    expect(spawnedCmd).toContain("ELECTRON_RUN_AS_NODE=1");
    ch.close();

    const psCmd = buildPairedEnvCommand(["status"], "req-1", true);
    expect(psCmd).toContain('$env:ELECTRON_RUN_AS_NODE="1"');
    expect(psCmd).toContain('Write-Output "@@OG-ERR $LASTEXITCODE"');

    const rolesJson = JSON.stringify({ reviewer: { agent: "codex", model: "gpt-5.4", effort: "high" } });
    const psConfigCmd = buildPairedEnvCommand(["config", "set", "--roles-json", rolesJson], "req-2", true);
    expect(psConfigCmd).toContain(`'{\\"reviewer\\":{\\"agent\\":\\"codex\\",\\"model\\":\\"gpt-5.4\\",\\"effort\\":\\"high\\"}}'`);
  });
});

describe("trySshServe backoff and sshMuxArgs", () => {
  it("backs off 1, 2, 4, 8, 16, 30, 30 s on failures, resets after success, and waits 5 min on serve:false", async () => {
    vi.useFakeTimers();
    const target = "backoff-test-host";
    resetDirectSshChannel(target);
    try {
      let spawns = 0;
      const failingSpawn = () => {
        spawns += 1;
        const f = fakeSsh();
        queueMicrotask(() => f.child.emit("close"));
        return f.child;
      };

      const expectedDelays = [1_000, 2_000, 4_000, 8_000, 16_000, 30_000, 30_000];
      for (const delay of expectedDelays) {
        const before = spawns;
        expect(await trySshServe(target, ["version"], undefined, { spawnFn: failingSpawn })).toBeNull();
        expect(spawns).toBe(before + 1);
        await vi.advanceTimersByTimeAsync(delay - 1);
        expect(await trySshServe(target, ["version"], undefined, { spawnFn: failingSpawn })).toBeNull();
        expect(spawns).toBe(before + 1); // still in backoff window
        await vi.advanceTimersByTimeAsync(1);
      }

      // One successful connection resets backoff back to 1s.
      let liveFake: ReturnType<typeof fakeSsh> | null = null;
      const okSpawn = () => {
        spawns += 1;
        const f = fakeSsh();
        liveFake = f;
        queueMicrotask(() => {
          f.reply({ ready: true });
          f.child.stdin.once("data", () => f.reply({ id: "1", output: okVersion }));
        });
        return f.child;
      };
      const okRes = await trySshServe(target, ["version"], undefined, { spawnFn: okSpawn, hostId: `direct-ssh:${target}` });
      expect(okRes).toMatchObject({ ok: true });
      liveFake!.child.emit("close");

      // After drop, next failure backs off by 1s (not 30s).
      const beforeResetFail = spawns;
      expect(await trySshServe(target, ["version"], undefined, { spawnFn: failingSpawn })).toBeNull();
      expect(spawns).toBe(beforeResetFail + 1);
      await vi.advanceTimersByTimeAsync(999);
      expect(await trySshServe(target, ["version"], undefined, { spawnFn: failingSpawn })).toBeNull();
      expect(spawns).toBe(beforeResetFail + 1);
      await vi.advanceTimersByTimeAsync(1);

      // serve:false triggers 5-minute cooldown.
      const noServeSpawn = () => {
        spawns += 1;
        const f = fakeSsh();
        queueMicrotask(() => f.reply({ serve: false }));
        return f.child;
      };
      const beforeNoServe = spawns;
      expect(await trySshServe(target, ["version"], undefined, { spawnFn: noServeSpawn })).toBeNull();
      expect(spawns).toBe(beforeNoServe + 1);
      await vi.advanceTimersByTimeAsync(5 * 60_000 - 1);
      expect(await trySshServe(target, ["version"], undefined, { spawnFn: noServeSpawn })).toBeNull();
      expect(spawns).toBe(beforeNoServe + 1);
      await vi.advanceTimersByTimeAsync(1);
      expect(await trySshServe(target, ["version"], undefined, { spawnFn: noServeSpawn })).toBeNull();
      expect(spawns).toBe(beforeNoServe + 2);
    } finally {
      resetDirectSshChannel(target);
      vi.useRealTimers();
    }
  });

  it("sshMuxArgs returns empty array on win32 and 3 -o ControlMaster pairs on linux", () => {
    expect(sshMuxArgs("win32")).toEqual([]);
    const linuxArgs = sshMuxArgs("linux");
    expect(linuxArgs).toHaveLength(6);
    expect(linuxArgs[0]).toBe("-o");
    expect(linuxArgs[1]).toBe("ControlMaster=auto");
    expect(linuxArgs[2]).toBe("-o");
    expect(linuxArgs[3]).toBe("ControlPersist=10m");
    expect(linuxArgs[4]).toBe("-o");
    expect(linuxArgs[5]).toMatch(/^ControlPath=.*owlgate-ssh[\\/]%C$/);
    if (process.platform !== "win32") {
      const dir = join(tmpdir(), "owlgate-ssh");
      expect(statSync(dir).mode & 0o777).toBe(0o700);
    }
    expect(describeHostConnection("local")).toBe("本机 CLI");
  });

  it("retires an open SSH serve channel when destinationKey changes and includes ProxyCommand in destination spec (F20, F25)", async () => {
    const target = "dest-key-test-box";
    resetDirectSshChannel(target);
    let spawns = 0;
    const spawned: Array<{ readonly kill: ReturnType<typeof vi.fn> }> = [];
    const spawnFn = () => {
      spawns += 1;
      const f = fakeSsh();
      const killSpy = vi.fn(() => { (f.child as unknown as EventEmitter).emit("close"); });
      (f.child as unknown as { kill: () => void }).kill = killSpy;
      spawned.push({ kill: killSpy });
      queueMicrotask(() => f.reply({ ready: true }));
      let buf = "";
      f.child.stdin.on("data", (d) => {
        buf += d.toString("utf8");
        let i: number;
        while ((i = buf.indexOf("\n")) >= 0) {
          const req = JSON.parse(buf.slice(0, i)) as { id: string };
          buf = buf.slice(i + 1);
          f.reply({ id: req.id, output: { schema_version: 1, ok: true, command: "version", protocol_version: 1, data: { spawn: spawns } } });
        }
      });
      return f.child;
    };
    try {
      const specA = parseSshGDestinationSpec("hostname 10.0.0.1\nuser alice\nport 22\nproxyjump none\nproxycommand ssh -W %h:%p bastion-a\n");
      const specB = parseSshGDestinationSpec("hostname 10.0.0.1\nuser alice\nport 22\nproxyjump none\nproxycommand ssh -W %h:%p bastion-b\n");
      expect(specA).not.toBe(specB);
      expect(pairedTargetFingerprint({ host: "10.0.0.1", runtimeId: "rt-1" }, specA)).not.toBe(
        pairedTargetFingerprint({ host: "10.0.0.1", runtimeId: "rt-1" }, specB),
      );
      const r1 = await trySshServe(target, ["version"], undefined, { spawnFn, destinationKey: specA });
      expect(r1?.ok).toBe(true);
      expect(spawns).toBe(1);
      // Same destinationKey reuses open channel.
      const r2 = await trySshServe(target, ["version"], undefined, { spawnFn, destinationKey: specA });
      expect(r2?.ok).toBe(true);
      expect(spawns).toBe(1);
      // Changed destinationKey closes the old channel and opens a new one.
      const r3 = await trySshServe(target, ["version"], undefined, { spawnFn, destinationKey: specB });
      expect(r3?.ok).toBe(true);
      expect(spawns).toBe(2);
      expect(spawned[0]!.kill).toHaveBeenCalled();
      // Null destinationKey (ssh -G failure) retires open channel and refuses reuse (F7).
      const r4 = await trySshServe(target, ["version"], undefined, { spawnFn, destinationKey: null });
      expect(r4).toBeNull();
      expect(spawned[1]!.kill).toHaveBeenCalled();
      // Route-scoped ControlPath distinguishes different ProxyCommands (F6).
      expect(sshMuxArgs("linux", specA)[5]).not.toBe(sshMuxArgs("linux", specB)[5]);
      expect(sshMuxArgs("linux", null)).toEqual([]);
      // Legacy ready frame without events:true marks channel non-live (F3).
      const legacyFake = fakeSsh();
      const legacyCh = new SshServeChannel("legacy-host", () => legacyFake.child);
      legacyFake.reply({ ready: true });
      expect(legacyCh.isLive).toBe(false);
      legacyCh.close();
      // Channel that closes on first request enters backoff instead of respawning immediately (F10).
      let dropSpawns = 0;
      const dropSpawn = () => {
        dropSpawns += 1;
        const df = fakeSsh();
        queueMicrotask(() => df.reply({ ready: true, events: true }));
        df.child.stdin.once("data", () => (df.child as unknown as EventEmitter).emit("close"));
        return df.child;
      };
      expect(await trySshServe("drop-backoff-box", ["status"], undefined, { spawnFn: dropSpawn, timeoutMs: 200 })).toBeNull();
      expect(await trySshServe("drop-backoff-box", ["status"], undefined, { spawnFn: dropSpawn, timeoutMs: 200 })).toBeNull();
      expect(dropSpawns).toBe(1);
      resetDirectSshChannel("drop-backoff-box");
    } finally {
      resetDirectSshChannel(target);
    }
  });

  it("orders reads after earlier queued writes on the same serve connection (F9)", async () => {
    let paused = false;
    let observed: boolean | null = null;
    const input = new PassThrough();
    const done = serveCli(
      input,
      (line) => {
        const msg = JSON.parse(line) as { id?: string; output?: { data?: { paused?: boolean } } };
        if (msg.id === "r-status") observed = Boolean(msg.output?.data?.paused);
      },
      { cwd: process.cwd() },
      {
        watchDir: null,
        run: async ([cmd]) => {
          if (cmd === "forge") await new Promise((r) => setTimeout(r, 25));
          if (cmd === "pause") paused = true;
          return { exitCode: 0, framed: false, output: { schema_version: 1, ok: true, command: cmd ?? "status", protocol_version: 1, data: { paused } } };
        },
      },
    );
    input.end([
      JSON.stringify({ id: "w-forge", args: ["forge"] }),
      JSON.stringify({ id: "w-pause", args: ["pause"] }),
      JSON.stringify({ id: "r-status", args: ["status"] }),
    ].join("\n") + "\n");
    await done;
    expect(observed).toBe(true);
  });
});

describe("sshEnv", () => {
  it("restores PROGRAMDATA for Windows OpenSSH only when Orca left it out", () => {
    expect(sshEnv({ SYSTEMDRIVE: "D:" }, "win32")["PROGRAMDATA"]).toBe("D:\\ProgramData");
    const kept = { ProgramData: "E:\\PD" };
    expect(sshEnv(kept, "win32")).toBe(kept);
    const posix = { HOME: "/h" };
    expect(sshEnv(posix, "linux")).toBe(posix);
  });
});

describe("paired server to SSH alias", () => {
  it("lists only concrete Host aliases", () => {
    const cfg = "Host gcp-dev\n  HostName 100.122.70.39\nHost nas synology 10.10.10.100 # retired.example\n# Host commented\nHost *\n  User x\nHost=web-1 !bad dev?\n  host-ish line\n";
    expect(parseSshConfigAliases(cfg)).toEqual(["gcp-dev", "nas", "synology", "10.10.10.100", "web-1"]);
  });

  it("follows Include directives in ssh config files without looping", () => {
    expect(parseSshConfigIncludes('Include config.d/* "~/.ssh/extra.conf" # note\nHost a\n')).toEqual(["config.d/*", "~/.ssh/extra.conf"]);
    const dir = mkdtempSync(join(tmpdir(), "og-ssh-inc-"));
    try {
      mkdirSync(join(dir, "config.d"));
      writeFileSync(join(dir, "config"), "Include config.d/*.conf\nHost top\n");
      writeFileSync(join(dir, "config.d", "win.conf"), "Include ../config\nHost winnas\n");
      expect(readSshConfigAliasesFromFile(join(dir, "config"), dir, dir)).toEqual(["top", "winnas"]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("reads all non-loopback endpoints (preferred first) and runtime id, and skips loopback, unknown or id-less environments", () => {
    const envs = [{ id: "e1", name: "box", runtimeId: "rt-1", preferredEndpointId: "b", endpoints: [{ id: "a", endpoint: "ws://10.0.0.1:1" }, { id: "b", endpoint: "ws://100.122.70.39:6768" }] },
      { id: "e2", name: "tunnel", runtimeId: "rt-2", endpoints: [{ id: "a", endpoint: "ws://127.0.0.1:6768" }] },
      { id: "e3", name: "noid", endpoints: [{ id: "a", endpoint: "ws://10.0.0.3:6768" }] }];
    expect(pairedEnvTarget(envs, "box")).toEqual({ host: "100.122.70.39", hosts: ["100.122.70.39", "10.0.0.1"], runtimeId: "rt-1" });
    expect(pairedEnvTarget(envs, "e1")).toEqual({ host: "100.122.70.39", hosts: ["100.122.70.39", "10.0.0.1"], runtimeId: "rt-1" });
    expect(pairedEnvTarget(envs, "tunnel")).toBeNull();
    expect(pairedEnvTarget(envs, "noid")).toBeNull();
    expect(pairedEnvTarget(envs, "missing")).toBeNull();
    expect(pairedEnvTarget(null, "box")).toBeNull();
  });

  it("picks an alias matching address first, then envName or fallback runtimeId when IP/relay differs", async () => {
    const target = { host: "host.example", runtimeId: "rt-paired" };
    const hostOf = async (a: string) => { if (a === "broken") throw new Error("bad config"); return a === "nas" ? "10.10.10.100" : "host.example"; };
    const runtimeOf = async (a: string) => ({ "other-account": "rt-other", "paired-account": "rt-paired" } as Record<string, string>)[a] ?? null;
    expect(await pickSshAliasForPairedEnv(target, ["broken", "nas", "other-account", "paired-account"], hostOf, runtimeOf)).toBe("paired-account");
    expect(await pickSshAliasForPairedEnv(target, ["other-account"], hostOf, runtimeOf)).toBeNull();
    const unreachable = async () => { throw new Error("ssh failed"); };
    expect(await pickSshAliasForPairedEnv(target, ["paired-account"], hostOf, unreachable)).toBeNull();

    // Multi-homed / relay scenario: Orca paired via relay/Tailscale, SSH config uses LAN IP 10.10.10.200
    const probed: string[] = [];
    const relayTarget = { host: "relay.orca.example", hosts: ["relay.orca.example"], runtimeId: "rt-win", envName: "WinNas" };
    const lanHostOf = async (a: string) => (a === "winnas" ? "10.10.10.200" : "10.10.10.100");
    const winRuntimeOf = async (a: string) => { probed.push(a); return a === "winnas" ? "rt-win" : "rt-other"; };
    expect(await pickSshAliasForPairedEnv(relayTarget, ["nas", "winnas"], lanHostOf, winRuntimeOf)).toBe("winnas");
    // Name-matched Tier 2 probes winnas before falling back to unrelated aliases.
    expect(probed).toEqual(["winnas"]);

    // Arbitrary alias name with different IP still matches via Tier 3 runtimeId fallback.
    const attempts: string[] = [];
    const customTarget = { host: "100.122.70.50", hosts: ["100.122.70.50"], runtimeId: "rt-win", envName: "WinNas" };
    expect(
      await pickSshAliasForPairedEnv(
        customTarget,
        ["nas", "home-pc"],
        async () => "10.10.10.200",
        async (a) => (a === "home-pc" ? "rt-win" : "rt-other"),
        undefined,
        { onAttempt: (a, d) => attempts.push(`${a}:${d}`) },
      ),
    ).toBe("home-pc");
    expect(attempts).toContain("nas:rt=rt-other!=rt-win");
  });
});

describe("sameHostAddress", () => {
  const dns: Record<string, string[]> = { "box.tailnet.ts.net": ["100.122.70.39"], "100.122.70.39": ["100.122.70.39"], "other.example": ["10.0.0.1"] };
  const resolve = async (n: string) => dns[n] ?? [n];
  it("matches a DNS name in one place and its IP in the other, and nothing else", async () => {
    expect(await sameHostAddress("box.tailnet.ts.net", "100.122.70.39", resolve)).toBe(true);
    expect(await sameHostAddress("BOX.example", "box.example", resolve)).toBe(true);
    expect(await sameHostAddress("other.example", "100.122.70.39", resolve)).toBe(false);
  });
});

describe("clipboard", () => {
  it("uses a UTF-8-safe command on Windows and falls back through Linux tools", () => {
    expect(clipboardCommands("win32")[0]![0]).toBe("powershell.exe");
    expect(clipboardCommands("darwin").map(([c]) => c)).toEqual(["pbcopy"]);
    expect(clipboardCommands("linux").map(([c]) => c)).toEqual(["wl-copy", "xclip", "xsel"]);
  });
});
