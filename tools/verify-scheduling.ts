import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { closeSync, constants, openSync } from "node:fs";
import { availableParallelism, loadavg } from "node:os";
import { join } from "node:path";

// Tests spawn Git and other subprocesses. Leave room for those and for interactive work.
export function verifyCapacity(cpus = availableParallelism(), load = loadavg()[0] ?? 0, platform = process.platform) {
  const budget = load >= cpus ? 1 : Math.max(1, Math.floor(cpus / 2));
  return {
    workers: platform === "win32" ? Math.min(2, budget) : budget,
    // Shed parallelism before reaching the existing emergency timeout threshold.
    extendTestTimeout: load > Math.max(2, cpus) * 2,
  };
}

export async function runLimited<T, R>(items: readonly T[], limit: number, run: (item: T) => Promise<R>): Promise<R[]> {
  if (!Number.isSafeInteger(limit) || limit < 1) throw new RangeError("Expected a positive worker count");
  const pending = items.entries();
  const results: R[] = [];
  async function worker() {
    for (const [index, item] of pending) results[index] = await run(item);
  }
  await Promise.all(Array.from({ length: Math.min(items.length, limit) }, worker));
  return results;
}

function openVerifyLock(root: string): number | undefined {
  if (process.platform !== "linux") return;
  // An unpacked source archive may itself be inside an unrelated checkout.
  const git = spawnSync("git", ["--git-dir=.git", "rev-parse", "--path-format=absolute", "--git-common-dir"], {
    cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"],
  });
  if (git.status !== 0) return;
  try {
    const path = join(git.stdout.trimEnd(), "owlgate-verify.lock");
    return openSync(path, constants.O_CREAT | constants.O_RDWR | constants.O_NOFOLLOW, 0o600);
  } catch (error) {
    console.warn("[verify] Cannot open the shared lock. Using per-run limits only.", error);
    return;
  }
}

// flock locks the open file description shared with this process as fd 3. Closing our
// descriptor releases it, even on process exit. Never unlink the file under other waiters.
async function lockVerify(fd: number): Promise<void> {
  const child = spawn("flock", ["-x", "3"], { stdio: ["ignore", "ignore", "inherit", fd] });
  const notice = setTimeout(() => console.log("[verify] Waiting for another worktree to finish verification..."), 500);
  try {
    const [code, signal] = await once(child, "exit");
    if (signal) throw new Error(`Verification lock interrupted by ${signal}`);
    if (code !== 0) console.warn(`[verify] flock exited with ${code}. Using per-run limits only.`);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    console.warn("[verify] flock unavailable. Using per-run limits only.");
  } finally {
    clearTimeout(notice);
  }
}

export async function withVerifyLock<T>(root: string, run: () => Promise<T>): Promise<T> {
  const fd = openVerifyLock(root);
  try {
    if (fd !== undefined) await lockVerify(fd);
    return await run();
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}
