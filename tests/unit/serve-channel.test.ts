import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import { serveCli } from "../../src/apps/cli/index.js";
import { clipboardCommands, pairedEnvEndpointHost, parseSshConfigAliases, pickSshAliasForHost } from "../../src/apps/plugin/orca-env.js";
import { SshServeChannel, sshEnv } from "../../src/apps/plugin/transport.js";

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
    const cfg = "Host gcp-dev\n  HostName 100.122.70.39\nHost nas synology 10.10.10.100\nHost *\n  User x\nHost=web-1 !bad dev?\n  host-ish line\n";
    expect(parseSshConfigAliases(cfg)).toEqual(["gcp-dev", "nas", "synology", "10.10.10.100", "web-1"]);
  });

  it("reads the preferred endpoint host and skips loopback or unknown environments", () => {
    const envs = [{ id: "e1", name: "box", preferredEndpointId: "b", endpoints: [{ id: "a", endpoint: "ws://10.0.0.1:1" }, { id: "b", endpoint: "ws://100.122.70.39:6768" }] },
      { id: "e2", name: "tunnel", endpoints: [{ id: "a", endpoint: "ws://127.0.0.1:6768" }] }];
    expect(pairedEnvEndpointHost(envs, "box")).toBe("100.122.70.39");
    expect(pairedEnvEndpointHost(envs, "e1")).toBe("100.122.70.39");
    expect(pairedEnvEndpointHost(envs, "tunnel")).toBeNull();
    expect(pairedEnvEndpointHost(envs, "missing")).toBeNull();
    expect(pairedEnvEndpointHost(null, "box")).toBeNull();
  });

  it("picks the alias whose HostName is that address, ignoring aliases that fail to resolve", async () => {
    const names: Record<string, string> = { nas: "10.10.10.100", "gcp-dev": "100.122.70.39" };
    const resolve = async (a: string) => { if (a === "broken") throw new Error("bad config"); return names[a] ?? a; };
    expect(await pickSshAliasForHost("100.122.70.39", ["broken", "nas", "gcp-dev"], resolve)).toBe("gcp-dev");
    expect(await pickSshAliasForHost("1.2.3.4", ["nas", "gcp-dev"], resolve)).toBeNull();
  });
});

describe("clipboard", () => {
  it("uses a UTF-8-safe command on Windows and falls back through Linux tools", () => {
    expect(clipboardCommands("win32")[0]![0]).toBe("powershell.exe");
    expect(clipboardCommands("darwin").map(([c]) => c)).toEqual(["pbcopy"]);
    expect(clipboardCommands("linux").map(([c]) => c)).toEqual(["wl-copy", "xclip", "xsel"]);
  });
});
