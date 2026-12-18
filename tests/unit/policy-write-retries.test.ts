import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { withPolicyFileLocks } from "../../src/adapters/fs/file-lock.js";
import { writePolicyFileAtomic, type AtomicWriteIo } from "../../src/adapters/fs/policy-writer.js";

const fsError = (code: string): Error => Object.assign(new Error(`${code}: simulated`), { code });

describe("policy file writes survive brief file-system hiccups", () => {
  let dir: string, target: string;
  const leftovers = () => readdirSync(dir).filter((n) => n.endsWith(".tmp") || n.endsWith(".lock"));

  function ioWith(opts: { renameFailures?: number; renameCode?: string; failTmpWrite?: boolean }) {
    const state = { renameFailures: opts.renameFailures ?? 0, renameCalls: 0, waits: [] as number[] };
    const io: AtomicWriteIo = {
      writeFile: (path, content) => {
        if (opts.failTmpWrite) { writeFileSync(path, "partial"); throw fsError("ENOSPC"); }
        writeFileSync(path, content, "utf8");
      },
      rename: (from, to) => {
        state.renameCalls += 1;
        if (state.renameFailures > 0) { state.renameFailures -= 1; throw fsError(opts.renameCode ?? "EPERM"); }
        renameSync(from, to);
      },
      sleepMs: (ms) => { state.waits.push(ms); },
    };
    return { io, state };
  }

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "owlgate-write-retries-"));
    mkdirSync(dir, { recursive: true });
    target = join(dir, "policy.yaml");
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("waits longer before each retry while Windows still holds the new file", () => {
    const { io, state } = ioWith({ renameFailures: 3 });
    writePolicyFileAtomic(target, "version: 1\n", undefined, io);
    expect(readFileSync(target, "utf8")).toBe("version: 1\n");
    expect(state.waits).toEqual([25, 50, 100]);
    expect(leftovers()).toEqual([]);
  });

  it("gives up after the last retry and removes its temp file", () => {
    const { io, state } = ioWith({ renameFailures: 99, renameCode: "EBUSY" });
    expect(() => writePolicyFileAtomic(target, "version: 1\n", undefined, io)).toThrow(/EBUSY/);
    expect(state.renameCalls).toBe(5);
    expect(existsSync(target)).toBe(false);
    expect(leftovers()).toEqual([]);
  });

  it("does not retry errors other than EPERM and EBUSY", () => {
    const { io, state } = ioWith({ renameFailures: 1, renameCode: "EACCES" });
    expect(() => writePolicyFileAtomic(target, "version: 1\n", undefined, io)).toThrow(/EACCES/);
    expect(state.renameCalls).toBe(1);
    expect(state.waits).toEqual([]);
    expect(leftovers()).toEqual([]);
  });

  it("removes a half-written temp file when the disk fills up", () => {
    const { io } = ioWith({ failTmpWrite: true });
    expect(() => writePolicyFileAtomic(target, "version: 1\n", undefined, io)).toThrow(/ENOSPC/);
    expect(existsSync(target)).toBe(false);
    expect(leftovers()).toEqual([]);
  });

  it("does not leave a blank lock behind that blocks the next write", () => {
    const failed = withPolicyFileLocks([target], undefined, () => "written", () => { throw fsError("ENOSPC"); });
    expect(failed.ok).toBe(false);
    if (!failed.ok) expect(failed.code).toBe("IO_ERROR");
    expect(leftovers()).toEqual([]);
    const started = Date.now();
    const next = withPolicyFileLocks([target], undefined, () => "written");
    expect(next).toEqual({ ok: true, value: "written" });
    expect(Date.now() - started).toBeLessThan(400);
  });
});
