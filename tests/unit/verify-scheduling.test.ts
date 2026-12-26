import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { runLimited, verifyCapacity, withVerifyLock } from "../../tools/verify-scheduling.ts";

describe("verification on shared hosts", () => {
  it("respects effective CPUs, the Windows ceiling and the existing overload threshold", () => {
    expect([1, 2, 3, 4, 8].map((n) => verifyCapacity(n, 0, "linux").workers)).toEqual([1, 1, 1, 2, 4]);
    expect(verifyCapacity(16, 0, "win32").workers).toBe(2);
    expect(verifyCapacity(4, 3.9, "linux").workers).toBe(2);
    expect(verifyCapacity(4, 4, "linux")).toEqual({ workers: 1, extendTestTimeout: false });
    expect(verifyCapacity(4, 8, "linux").extendTestTimeout).toBe(false);
    expect(verifyCapacity(4, 8.1, "linux")).toEqual({ workers: 1, extendTestTimeout: true });
  });

  it("keeps independent groups moving past failures and reports in input order", async () => {
    const first = Promise.withResolvers<void>();
    const started: number[] = [];
    let active = 0, peak = 0;
    const results = await runLimited([0, 1, 2, 3, 4, 5], 2, async (id) => {
      started.push(id);
      peak = Math.max(peak, ++active);
      if (id === 0) await first.promise;
      if (id === 5) first.resolve();
      --active;
      return { id, code: id === 1 ? 1 : 0 };
    });
    expect(peak).toBe(2);
    expect(started).toEqual([0, 1, 2, 3, 4, 5]);
    expect(results.map((r) => r.id)).toEqual(started);
    expect(results[1]?.code).toBe(1);
  });

  it("rejects an invalid limit instead of silently skipping groups", async () => {
    await expect(runLimited([1], 0, async (n) => n)).rejects.toThrow("positive worker count");
  });

  it.runIf(process.platform === "linux" && spawnSync("flock", ["--version"]).status === 0)(
    "locks a linked worktree, releases on failure and leaves nested archives independent",
    async () => {
      const root = mkdtempSync(join(tmpdir(), "owlgate-verify-lock-"));
      const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.org", ...args], {
        cwd: root, stdio: "ignore",
      });
      try {
        git("init", "-q");
        git("commit", "--no-gpg-sign", "--allow-empty", "-qm", "init");
        const linked = join(root, "linked");
        git("worktree", "add", "-q", "--detach", linked);
        const probe = () => spawnSync("flock", ["-n", join(root, ".git", "owlgate-verify.lock"), "true"]).status;
        await expect(withVerifyLock(linked, async () => {
          expect(probe()).toBe(1);
          throw new Error("failed check");
        })).rejects.toThrow("failed check");
        expect(probe()).toBe(0);
        const archive = join(root, "archive");
        mkdirSync(archive);
        expect(await withVerifyLock(archive, async () => probe())).toBe(0);
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    },
  );
});
