import { afterEach, describe, expect, it, vi } from "vitest";

const state = { runtime: "rt-A", calls: [] as string[] };

vi.mock("node:fs", async (orig) => {
  const real = await orig<typeof import("node:fs")>();
  return { ...real, readFileSync: (p: unknown, ...rest: unknown[]) => (String(p).endsWith(`.ssh${process.platform === "win32" ? "\\" : "/"}config`) ? "Host box\n" : (real.readFileSync as (...a: unknown[]) => unknown)(p, ...rest)) };
});

vi.mock("node:child_process", async (orig) => {
  const real = await orig<typeof import("node:child_process")>();
  const execFile = (file: string, args: string[], _opts: unknown, cb: (e: Error | null, out: string, err: string) => void) => {
    state.calls.push(`${file === "ssh" ? "ssh" : "orca"} ${args.join(" ")}`);
    let out = "";
    if (args[0] === "environment") out = JSON.stringify({ result: { environments: [{ name: "srv", runtimeId: state.runtime, endpoints: [{ id: "w", endpoint: "ws://10.0.0.9:6768" }] }] } });
    else if (args[0] === "-G") out = "hostname 10.0.0.9\nuser me\n";
    else out = JSON.stringify({ result: { runtime: { runtimeId: "rt-A" } } });
    queueMicrotask(() => cb(null, out, ""));
    return { stdin: { end() {} } };
  };
  return { ...real, execFile };
});

const { sshAliasForPairedEnv } = await import("../../src/apps/plugin/orca-env.js");
const settle = () => new Promise((r) => setTimeout(r, 20));

describe("sshAliasForPairedEnv", () => {
  afterEach(() => vi.useRealTimers());

  it("proves the alias in the background, then drops it once the name is paired to another runtime", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    expect(await sshAliasForPairedEnv("srv", "orca")).toBeNull();
    await settle();
    expect(await sshAliasForPairedEnv("srv", "orca")).toBe("box");
    expect(state.calls.some((c) => c.startsWith("ssh -n") && c.includes("orca status"))).toBe(true);

    state.runtime = "rt-B";
    vi.setSystemTime(Date.now() + 11_000);
    expect(await sshAliasForPairedEnv("srv", "orca")).toBeNull();
    await settle();
    expect(await sshAliasForPairedEnv("srv", "orca")).toBeNull();
  });
});
