import { execFileSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { OrcaPort } from "../../src/ports/orca.js";
import { pollWorkerUntilDone } from "../../src/apps/cli/commands/review-helpers.js";

const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

// Settles on the Nth read; `onRead` lets a test change the worktree between polls.
const fakeOrca = (settleOn: number, onRead: (n: number) => void = () => {}) => {
  let reads = 0;
  return {
    get reads() { return reads; },
    port: { workerRead: async () => {
      reads += 1; onRead(reads);
      const done = reads >= settleOn;
      return { ok: true, dispatchId: "d", attention: [], workerState: done ? "succeeded" : "running", dispatchState: done ? "completed" : "dispatched" };
    } } as unknown as OrcaPort,
  };
};

describe("pollWorkerUntilDone tamper checks", () => {
  let repo: string, binDir: string, logPath: string, head: string, prevPath: string | undefined;
  beforeEach(() => {
    repo = mkdtempSync(join(tmpdir(), "owlgate-poll-tamper-"));
    git(repo, "init", "-q");
    git(repo, "config", "user.email", "t@example.invalid");
    git(repo, "config", "user.name", "t");
    writeFileSync(join(repo, "a.txt"), "a\n");
    git(repo, "add", "a.txt");
    git(repo, "commit", "-q", "-m", "init");
    head = git(repo, "rev-parse", "HEAD");
    // Count `git status` spawns through a PATH shim that forwards to the real git.
    binDir = mkdtempSync(join(tmpdir(), "owlgate-git-shim-"));
    logPath = join(binDir, "calls.log");
    const realGit = execFileSync(process.platform === "win32" ? "where" : "which", ["git"], { encoding: "utf8" }).split(/\r?\n/)[0]!.trim();
    writeFileSync(join(binDir, "git"), `#!/bin/sh\ncase " $* " in *" status "*) echo status >> "${logPath}";; esac\nexec "${realGit}" "$@"\n`);
    chmodSync(join(binDir, "git"), 0o755);
    writeFileSync(logPath, "");
    prevPath = process.env["PATH"];
    process.env["PATH"] = `${binDir}${delimiter}${prevPath ?? ""}`;
  });
  afterEach(() => {
    process.env["PATH"] = prevPath;
    rmSync(repo, { recursive: true, force: true });
    rmSync(binDir, { recursive: true, force: true });
  });
  const statusCalls = () => readFileSync(logPath, "utf8").split("\n").filter(Boolean).length;

  it.skipIf(process.platform === "win32")("scans the worktree once per poll, not twice", async () => {
    const orca = fakeOrca(6);
    const res = await pollWorkerUntilDone({ orca: orca.port, repoRoot: repo, dispatchId: "d", runId: undefined, headSha: head, timeoutMs: 5_000, pollIntervalMs: 1 });
    expect(res.kind).toBe("settled");
    expect(orca.reads).toBe(6);
    expect(statusCalls()).toBe(6);
  });

  it.skipIf(process.platform === "win32")("can throttle scans to a window", async () => {
    const orca = fakeOrca(6);
    await pollWorkerUntilDone({ orca: orca.port, repoRoot: repo, dispatchId: "d", runId: undefined, headSha: head, timeoutMs: 5_000, pollIntervalMs: 1, tamperStatusIntervalMs: 60_000 });
    expect(statusCalls()).toBe(1);
  });

  it("detects a moved HEAD on the next poll even inside the throttle window", async () => {
    const orca = fakeOrca(50, (n) => { if (n === 2) git(repo, "commit", "-q", "--allow-empty", "-m", "moved"); });
    const res = await pollWorkerUntilDone({ orca: orca.port, repoRoot: repo, dispatchId: "d", runId: undefined, headSha: head, timeoutMs: 5_000, pollIntervalMs: 1, tamperStatusIntervalMs: 60_000 });
    expect(res.kind).toBe("tampered");
    expect(orca.reads).toBe(2);
  });

  it("detects a dirty worktree on the first poll", async () => {
    writeFileSync(join(repo, "a.txt"), "changed\n");
    const orca = fakeOrca(1);
    const res = await pollWorkerUntilDone({ orca: orca.port, repoRoot: repo, dispatchId: "d", runId: undefined, headSha: head, timeoutMs: 5_000, pollIntervalMs: 1 });
    expect(res.kind).toBe("tampered");
    expect(orca.reads).toBe(0);
  });
});
