import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import { serveCli } from "../../src/apps/cli/index.js";
import {
  buildPairedEnvCommand,
  clipboardCommands,
  pairedEnvTarget,
  parseSshConfigAliases,
  parseSshConfigIncludes,
  pickSshAliasForPairedEnv,
  readSshConfigAliasesFromFile,
  sameHostAddress,
} from "../../src/apps/plugin/orca-env.js";
import { SshServeChannel, sshEnv, sshServeCommand } from "../../src/apps/plugin/transport.js";

function fakeSsh() {
  const stdin = new PassThrough(), stdout = new PassThrough(), stderr = new PassThrough();
  const child = Object.assign(new EventEmitter(), { stdin, stdout, stderr, kill: () => child.emit("close") });
  const sent: unknown[] = [];
  stdin.on("data", (b: Buffer) => { for (const l of b.toString().split("\n")) if (l) sent.push(JSON.parse(l)); });
  const reply = (o: unknown) => stdout.write(`${JSON.stringify(o)}\n`);
  return { child: child as unknown as ChildProcessWithoutNullStreams, sent, reply };
}

const okVersion = { schema_version: 1, ok: true, command: "version", protocol_version: 1, data: { version: "9.9.9" } };

describe("owlgate serve", () => {
  it("answers each request line by id and refuses bad or nested requests", async () => {
    const input = new PassThrough(), lines: Record<string, unknown>[] = [];
    const done = serveCli(input, (l) => lines.push(JSON.parse(l) as Record<string, unknown>), { cwd: process.cwd() });
    input.end(['{"id":"a","args":["version"]}', "not json", '{"id":"b","args":["serve"]}', '{"id":"c","args":[1]}', ""].join("\n"));
    await done;
    expect(lines[0]).toEqual({ ready: true });
    expect(lines[1]).toMatchObject({ id: "a", output: { ok: true, command: "version", data: { features: ["serve"] } } });
    expect(lines.slice(2).map((l) => [l["id"], typeof l["error"]])).toEqual([[null, "string"], ["b", "string"], ["c", "string"]]);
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
  });

  it("starts a queued request's deadline only when the requests ahead of it are answered", async () => {
    const f = fakeSsh();
    const ch = new SshServeChannel("me@host", () => f.child);
    f.reply({ ready: true });
    const action = ch.request(["pause"], 500), poll = ch.request(["status"], 30);
    await new Promise((r) => setTimeout(r, 60));
    f.reply({ id: "1", output: okVersion });
    expect(await action).toMatchObject({ ok: true });
    expect(ch.closed).toBe(false);
    expect(await poll).toMatchObject({ ok: false, error: expect.stringContaining("timeout") });
  });

  it("closes instead of crashing when the SSH input pipe breaks", async () => {
    const f = fakeSsh();
    const ch = new SshServeChannel("me@host", () => f.child);
    f.reply({ ready: true });
    const p = ch.request(["status"], 5_000);
    await new Promise((r) => setTimeout(r, 10));
    f.child.stdin.emit("error", Object.assign(new Error("write EPIPE"), { code: "EPIPE" }));
    expect(await p).toMatchObject({ ok: false, error: expect.stringContaining("closed") });
  });

  it("fails pending requests when the connection drops and closes itself on a timeout", async () => {
    const f = fakeSsh();
    const ch = new SshServeChannel("me@host", () => f.child);
    f.reply({ ready: true });
    const slow = ch.request(["status"], 30);
    expect(await slow).toMatchObject({ ok: false, error: expect.stringContaining("timeout") });
    expect(ch.closed).toBe(true);

    const g = fakeSsh();
    const ch2 = new SshServeChannel("me@host", () => g.child);
    g.reply({ ready: true });
    const pending = ch2.request(["status"], 5_000);
    await new Promise((r) => setTimeout(r, 10));
    g.child.emit("close");
    expect(await pending).toMatchObject({ ok: false, error: expect.stringContaining("closed") });
  });

  it("uses a cmd/findstr serve command when targeting a Windows SSH host", () => {
    const f = fakeSsh();
    let spawnedCmd = "";
    const ch = new SshServeChannel("me@winnas", (_c, a) => { spawnedCmd = a[a.length - 1] ?? ""; return f.child; }, true);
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
