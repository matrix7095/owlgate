import { randomBytes } from "node:crypto";
import { closeSync, mkdirSync, openSync, readFileSync, rmSync, statSync, writeSync } from "node:fs";
import { dirname, resolve } from "node:path";

const HELD_POLICY_LOCKS = new Set<string>();
const LOCK_STALE_MS = 30_000, LOCK_MAX_ATTEMPTS = 25, LOCK_RETRY_WAIT_MS = 20, SLEEP_BUF = new Int32Array(new SharedArrayBuffer(4));
const errMsg = (err: unknown): string => (err instanceof Error ? err.message : String(err));
export const sleepSyncMs = (ms: number): void => { try { Atomics.wait(SLEEP_BUF, 0, 0, ms); } catch { const end = Date.now() + ms; while (Date.now() < end) {} } };
const isPidAlive = (pid: number): boolean => { if (!Number.isInteger(pid) || pid <= 0) return false; try { process.kill(pid, 0); return true; } catch (err) { return (err as NodeJS.ErrnoException)?.code === "EPERM"; } };
function readLockOwner(lockPath: string): { readonly pid?: number; readonly token?: string } | null {
  try { const p = JSON.parse(readFileSync(lockPath, "utf8")) as { pid?: unknown; token?: unknown }; return { ...(typeof p.pid === "number" ? { pid: p.pid } : {}), ...(typeof p.token === "string" ? { token: p.token } : {}) }; } catch { return null; }
}

/** Stamps a freshly created lock file; tests swap it to simulate a failed write. */
export type LockStampFn = (fd: number, text: string) => void;
const stampLock: LockStampFn = (fd, text) => { writeSync(fd, text); };

export function withPolicyFileLocks<T>(
  targetPaths: readonly string[], onTargetDirReady: ((targetPath: string) => void) | undefined, fn: () => T, stamp: LockStampFn = stampLock,
): { readonly ok: true; readonly value: T } | { readonly ok: false; readonly code: "POLICY_CONFLICT" | "IO_ERROR"; readonly error: string } {
  const uniqueSorted = [...new Set(targetPaths.map((p) => resolve(p)))].sort();
  const acquired: Array<{ readonly lockPath: string; readonly fd: number; readonly token: string }> = [];
  try {
    for (const target of uniqueSorted) {
      const lockPath = `${target}.lock`;
      if (HELD_POLICY_LOCKS.has(lockPath)) return { ok: false, code: "POLICY_CONFLICT", error: `Policy file ${target} is currently locked by another concurrent write.` };
      try { mkdirSync(dirname(lockPath), { recursive: true }); } catch (err) { return { ok: false, code: "IO_ERROR", error: `Failed to create policy directory for ${target}: ${errMsg(err)}` }; }
      onTargetDirReady?.(target);
      const token = randomBytes(8).toString("hex");
      let fd: number | null = null;
      for (let attempt = 0; attempt < LOCK_MAX_ATTEMPTS; attempt++) {
        try { fd = openSync(lockPath, "wx"); stamp(fd, JSON.stringify({ pid: process.pid, token })); break; }
        catch (err) {
          // A lock we created but could not stamp would otherwise block every writer until it goes stale.
          if (fd !== null) { try { closeSync(fd); } catch {} fd = null; try { rmSync(lockPath, { force: true }); } catch {} }
          if ((err as NodeJS.ErrnoException)?.code !== "EEXIST") return { ok: false, code: "IO_ERROR", error: `Failed to acquire lock ${lockPath}: ${errMsg(err)}` };
          try { if (Date.now() - statSync(lockPath).mtimeMs > LOCK_STALE_MS) { const owner = readLockOwner(lockPath); if (owner?.pid === undefined || !isPidAlive(owner.pid)) { rmSync(lockPath, { force: true }); continue; } } } catch { continue; }
          if (attempt + 1 < LOCK_MAX_ATTEMPTS) sleepSyncMs(LOCK_RETRY_WAIT_MS);
        }
      }
      if (fd === null) return { ok: false, code: "POLICY_CONFLICT", error: `Policy file ${target} is locked by another concurrent write.` };
      HELD_POLICY_LOCKS.add(lockPath); acquired.push({ lockPath, fd, token });
    }
    return { ok: true, value: fn() };
  } finally {
    for (let i = acquired.length - 1; i >= 0; i--) {
      const { lockPath, fd, token } = acquired[i]!;
      try { closeSync(fd); } catch {}
      try { if (readLockOwner(lockPath)?.token === token) rmSync(lockPath, { force: true }); } catch {}
      HELD_POLICY_LOCKS.delete(lockPath);
    }
  }
}
