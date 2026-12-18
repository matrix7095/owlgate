import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const faults = vi.hoisted(() => ({
  renameFailures: 0,
  renameCode: "EPERM",
  failTmpWrite: false,
  failLockStamp: false,
}));

vi.mock("node:fs", async (importOriginal) => {
  const real = await importOriginal<typeof import("node:fs")>();
  const fail = (code: string): never => { throw Object.assign(new Error(`${code}: simulated`), { code }); };
  return {
    ...real,
    renameSync: (from: string, to: string) => {
      if (String(from).endsWith(".tmp") && faults.renameFailures > 0) { faults.renameFailures -= 1; fail(faults.renameCode); }
      return real.renameSync(from, to);
    },
    writeFileSync: (...args: Parameters<typeof real.writeFileSync>) => {
      if (faults.failTmpWrite && String(args[0]).endsWith(".tmp")) { real.writeFileSync(args[0], "partial"); fail("ENOSPC"); }
      return real.writeFileSync(...args);
    },
    writeSync: (...args: Parameters<typeof real.writeSync>) => {
      if (faults.failLockStamp) { faults.failLockStamp = false; fail("ENOSPC"); }
      return (real.writeSync as (...a: unknown[]) => number)(...args);
    },
  };
});

const { setPolicyKey } = await import("../../src/adapters/fs/policy-writer.js");

describe("policy file writes survive brief file-system hiccups", () => {
  let dir: string, globalPath: string, env: NodeJS.ProcessEnv;
  const write = (value: number) => setPolicyKey({ scope: "global", key: "review.max_rounds", value, env });
  const leftovers = () => readdirSync(join(dir, "global")).filter((n) => n.endsWith(".tmp") || n.endsWith(".lock"));

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "owlgate-write-retries-"));
    globalPath = join(dir, "global", "policy.yaml");
    env = { OWLGATE_GLOBAL_POLICY_PATH: globalPath };
    Object.assign(faults, { renameFailures: 0, renameCode: "EPERM", failTmpWrite: false, failLockStamp: false });
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("waits between retries while Windows still holds the new file", () => {
    faults.renameFailures = 3;
    const started = Date.now();
    const res = write(4);
    expect(res.ok).toBe(true);
    expect(Date.now() - started).toBeGreaterThanOrEqual(60);
    expect(readFileSync(globalPath, "utf8")).toContain("max_rounds: 4");
    expect(leftovers()).toEqual([]);
  });

  it("gives up after the last retry and removes its temp file", () => {
    faults.renameFailures = 99;
    const res = write(4);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.code).toBe("IO_ERROR");
    expect(existsSync(globalPath)).toBe(false);
    expect(leftovers()).toEqual([]);
  });

  it("does not retry errors other than EPERM and EBUSY", () => {
    faults.renameFailures = 1; faults.renameCode = "EACCES";
    const res = write(4);
    expect(res.ok).toBe(false);
    expect(faults.renameFailures).toBe(0);
    faults.renameFailures = 0;
    expect(write(5).ok).toBe(true);
  });

  it("removes a half-written temp file when the disk fills up", () => {
    faults.failTmpWrite = true;
    const res = write(4);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.code).toBe("IO_ERROR");
    expect(leftovers()).toEqual([]);
  });

  it("does not leave a blank lock behind that blocks the next write", () => {
    faults.failLockStamp = true;
    const first = write(4);
    expect(first.ok).toBe(false);
    if (!first.ok) expect(first.code).toBe("IO_ERROR");
    expect(leftovers()).toEqual([]);
    const second = write(5);
    expect(second.ok).toBe(true);
    expect(readFileSync(globalPath, "utf8")).toContain("max_rounds: 5");
  });
});
