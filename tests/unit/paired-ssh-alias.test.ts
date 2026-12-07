import { describe, expect, it, vi } from "vitest";

const state = { runtime: "rt-A", stamp: 1 as number | null, calls: [] as string[], windowsSsh: false, motd: false };

vi.mock("node:fs", async (orig) => {
  const real = await orig<typeof import("node:fs")>();
  const isFile = (p: unknown, name: string) => String(p).replace(/\\/g, "/").endsWith(name);
  return {
    ...real,
    readFileSync: (p: unknown, ...rest: unknown[]) => (isFile(p, ".ssh/config") ? "Host box\n" : (real.readFileSync as (...a: unknown[]) => unknown)(p, ...rest)),
    statSync: (p: unknown, ...rest: unknown[]) => {
      if (!isFile(p, "orca/orca-environments.json")) return (real.statSync as (...a: unknown[]) => unknown)(p, ...rest);
      if (state.stamp === null) throw Object.assign(new Error("ENOENT"), { code: "ENOENT" });
      return { mtimeMs: state.stamp, size: 100 };
    },
  };
});

vi.mock("node:child_process", async (orig) => {
  const real = await orig<typeof import("node:child_process")>();
  const execFile = (file: string, args: string[], _opts: unknown, cb: (e: Error | null, out: string, err: string) => void) => {
    state.calls.push(`${file === "ssh" ? "ssh" : "orca"} ${args.join(" ")}`);
    let out = "";
    if (args[0] === "environment") out = JSON.stringify({ result: { environments: [{ name: "srv", runtimeId: state.runtime, endpoints: [{ id: "w", endpoint: "ws://10.0.0.9:6768" }] }] } });
    else if (args[0] === "host") out = JSON.stringify({ result: { hosts: [{ kind: "ssh", id: "t1", name: "Build box" }] } });
    else if (args[0] === "-G") out = "hostname 10.0.0.9\nuser me\n";
    else if (state.windowsSsh && !args[args.length - 1]?.startsWith("cmd /d /c")) {
      queueMicrotask(() => cb(Object.assign(new Error("pwsh syntax error"), { code: 1 }), "", "syntax error"));
      return { stdin: { end() {} } };
    } else out = `${state.motd ? "Welcome to WinNas\n" : ""}${JSON.stringify({ result: { runtime: { runtimeId: "rt-A" } } })}`;
    queueMicrotask(() => cb(null, out, ""));
    return { stdin: { end() {} } };
  };
  return { ...real, execFile };
});

const { forgetSshAliasForPairedEnv, pairedEnvSshIsWindows, pairedEnvSshNote, sshAliasForPairedEnv } = await import("../../src/apps/plugin/orca-env.js");
const settle = () => new Promise((r) => setTimeout(r, 20));
const lists = () => state.calls.filter((c) => c.startsWith("orca environment")).length;

describe("sshAliasForPairedEnv", () => {
  it("proves the alias in the background and drops it as soon as the name is re-paired", async () => {
    expect(await sshAliasForPairedEnv("srv", "orca")).toBeNull();
    expect(pairedEnvSshNote("srv")).toContain("正在查找");
    await settle();
    expect(await sshAliasForPairedEnv("srv", "orca")).toBe("box");
    expect(pairedEnvSshNote("srv")).toContain("已找到 SSH 主机 box");
    expect(state.calls.some((c) => c.startsWith("ssh -n") && c.includes("orca status"))).toBe(true);
    const before = lists();
    expect(await sshAliasForPairedEnv("srv", "orca")).toBe("box");
    expect(lists()).toBe(before); // unchanged file: no re-read

    state.runtime = "rt-B";
    state.stamp = 2; // Orca rewrote its environments file
    expect(await sshAliasForPairedEnv("srv", "orca")).toBeNull();
    await settle();
    expect(await sshAliasForPairedEnv("srv", "orca")).toBeNull();
    expect(pairedEnvSshNote("srv")).toMatch(/检查了 1 个 SSH 主机.*box: rt=rt-A!=rt-B.*另有 1 个 Orca SSH 主机/);
  });

  it("re-reads the pairing on every lookup when Orca's environments file cannot be found", async () => {
    state.stamp = null;
    const before = lists();
    await sshAliasForPairedEnv("srv", "orca");
    await sshAliasForPairedEnv("srv", "orca");
    expect(lists()).toBe(before + 2);
  });

  it("falls back to Windows cmd probe when the remote SSH shell rejects POSIX syntax", async () => {
    state.windowsSsh = true;
    state.runtime = "rt-A";
    state.stamp = 3;
    expect(await sshAliasForPairedEnv("srv", "orca")).toBeNull();
    await settle();
    expect(await sshAliasForPairedEnv("srv", "orca")).toBe("box");
    expect(pairedEnvSshIsWindows("srv")).toBe(true);
    expect(state.calls.some((c) => c.includes("cmd /d /c") && c.includes("orca status --json"))).toBe(true);
    state.windowsSsh = false;
  });

  it("tolerates MOTD/profile output before JSON when reading remote Orca runtimeId", async () => {
    forgetSshAliasForPairedEnv("srv");
    state.runtime = "rt-A";
    state.stamp = 4;
    state.motd = true;
    expect(await sshAliasForPairedEnv("srv", "orca")).toBeNull();
    await settle();
    expect(await sshAliasForPairedEnv("srv", "orca")).toBe("box");
    state.motd = false;
  });
});
