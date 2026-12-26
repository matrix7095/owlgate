import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { OrcaCliPort } from "../../src/adapters/orca-cli/port.js";
import { classifyReceipt, isRecoverableStartUnknown, workerStartResult } from "../../src/adapters/orca-cli/receipt.js";
import { SqliteV1Store } from "../../src/adapters/sqlite/store.js";
import { runCli } from "../../src/apps/cli/index.js";
import type { OrcaPort, OrcaWorkerReadResult, OrcaWorkerStartRequest } from "../../src/ports/orca.js";
import { pollWorkerUntilDone, workerFailure } from "../../src/usecases/worker/poll.js";

function initTestRepo(dir: string): string {
  execFileSync("git", ["init", "-b", "main"], { cwd: dir, stdio: "ignore" });
  execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: dir, stdio: "ignore" });
  execFileSync("git", ["config", "user.name", "Test"], { cwd: dir, stdio: "ignore" });
  writeFileSync(join(dir, "README.md"), "# test\n", "utf8");
  execFileSync("git", ["add", "."], { cwd: dir, stdio: "ignore" });
  execFileSync("git", ["commit", "-m", "init"], { cwd: dir, stdio: "ignore" });
  execFileSync("git", ["checkout", "-b", "feat/starting-test"], { cwd: dir, stdio: "ignore" });
  writeFileSync(join(dir, "app.ts"), "export const value = 1;\n", "utf8");
  execFileSync("git", ["add", "."], { cwd: dir, stdio: "ignore" });
  execFileSync("git", ["commit", "-m", "feat: add app"], { cwd: dir, stdio: "ignore" });
  return execFileSync("git", ["rev-parse", "HEAD"], { cwd: dir, encoding: "utf8" }).trim();
}

function writePolicy(stateDir: string): string {
  const policyPath = join(stateDir, "global-policy.yaml");
  writeFileSync(
    policyPath,
    "version: 1\nroles:\n  oracle:\n    - { agent: claude, model: claude-opus-5-5, effort: high }\n  reviewer:\n    - { agent: codex, model: gpt-6.3-astra, effort: high }\n",
    "utf8",
  );
  return policyPath;
}

describe("Orca worker-start state=starting receipt classification", () => {
  it("classifies concise exit-0 state=starting receipts as starting across PTY, structured, and chat handles", () => {
    for (const terminal of ["term_1", "structworker_abc", "orca_session_id:chat-1"]) {
      const stdout = JSON.stringify({
        ok: true,
        result: {
          state: "starting",
          runId: "run_1",
          taskId: "task_1",
          dispatchId: "ctx_1",
          terminal,
          readyBy: "2026-12-26T01:00:00.000Z",
          nextCommands: ["orca orchestration worker-show --dispatch ctx_1 --json"],
        },
      });
      const stderr = "agent_not_ready: worker ctx_1 is live; its agent isn't ready yet. Don't start this task again.";
      const classified = classifyReceipt({ exitCode: 0, stdout, stderr });
      expect(classified.status).toBe("starting");
      expect(classified.notes).toContain("concise receipt state=starting with run/task/dispatch ids");

      const parsed = workerStartResult({ exitCode: 0, signal: null, timedOut: false, stdout, stderr });
      expect(parsed.status).toBe("starting");
      expect(parsed.recoverableStartUnknown).toBe(false);
      expect(parsed.runId).toBe("run_1");
      expect(parsed.taskId).toBe("task_1");
      expect(parsed.dispatchId).toBe("ctx_1");
      expect(parsed.terminal).toBe(terminal);
      expect(parsed.state).toBe("starting");
      expect(parsed.blockedReason).toBeUndefined();
    }
  });

  it("extracts blockedReason from starting receipts into result and notes", () => {
    const stdout = JSON.stringify({
      ok: true,
      result: {
        state: "starting",
        runId: "run_1",
        taskId: "task_1",
        dispatchId: "ctx_1",
        terminal: "term_1",
        blockedReason: "trust prompt",
      },
    });
    const parsed = workerStartResult({ exitCode: 0, signal: null, timedOut: false, stdout, stderr: "" });
    expect(parsed.status).toBe("starting");
    expect(parsed.blockedReason).toBe("trust prompt");
    expect(parsed.notes).toContain("blocked_reason=trust prompt");
  });

  it("falls back to unknown or failed when a starting receipt is incomplete, non-zero, timed out, or has failedStage", () => {
    const baseResult = { state: "starting", runId: "run_1", taskId: "task_1", dispatchId: "ctx_1", terminal: "term_1" };

    expect(classifyReceipt({ exitCode: 1, stdout: JSON.stringify({ ok: true, result: baseResult }) }).status).toBe("unknown");
    expect(classifyReceipt({ exitCode: 0, timedOut: true, stdout: JSON.stringify({ ok: true, result: baseResult }) }).status).toBe("unknown");
    expect(classifyReceipt({ exitCode: 0, signal: "SIGTERM", stdout: JSON.stringify({ ok: true, result: baseResult }) }).status).toBe("unknown");
    expect(classifyReceipt({ exitCode: 0, stdout: JSON.stringify({ ok: false, result: baseResult }) }).status).toBe("unknown");
    expect(classifyReceipt({ exitCode: 0, stdout: JSON.stringify({ ok: true, result: { state: "starting", dispatchId: "ctx_1" } }) }).status).toBe("unknown");

    const withFailedStage = classifyReceipt({
      exitCode: 1,
      stdout: JSON.stringify({ ok: false, result: { ...baseResult, failedStage: "agent_readiness" } }),
    });
    expect(withFailedStage.status).toBe("failed");

    const startUnknown = classifyReceipt({
      exitCode: 0,
      stdout: JSON.stringify({ ok: true, result: { ...baseResult, state: "start_unknown", terminal: "orca_session_id:chat-1" } }),
    });
    expect(isRecoverableStartUnknown({
      timedOut: false,
      classification: startUnknown,
      receipt: startUnknown.receipt,
      process: { exit_code: 0, timed_out: false, signal: null },
    })).toBeNull();
  });

  it("parses a live OrcaCliPort worker-start state=starting stdout + agent_not_ready stderr response", async () => {
    const dir = mkdtempSync(join(tmpdir(), "owlgate-orca-starting-bin-"));
    try {
      const fakeEntry = join(dir, "orchestration");
      const specPath = join(dir, "spec.md");
      writeFileSync(specPath, "# test spec\n", "utf8");
      writeFileSync(
        fakeEntry,
        `process.stderr.write("warning: agent_not_ready: worker ctx_live_1 is live; its agent isn't ready yet. Don't start this task again.\\n");
process.stdout.write(JSON.stringify({
  ok: true,
  result: {
    dispatchId: "ctx_live_1",
    taskId: "task_live_1",
    runId: "run_live_1",
    state: "starting",
    terminal: "term_live_1",
    blockedReason: "workspace trust prompt",
    readyBy: "2026-12-26T01:00:00.000Z"
  }
}) + "\\n");
process.exit(0);
`,
        "utf8",
      );

      const port = new OrcaCliPort({ cliBin: process.execPath, defaultCwd: dir });
      const res = await port.workerStart({
        specPath,
        agent: "codex",
        worktree: "current",
        keepOpen: false,
        cwd: dir,
      });
      expect(res.status).toBe("starting");
      expect(res.recoverableStartUnknown).toBe(false);
      expect(res.dispatchId).toBe("ctx_live_1");
      expect(res.taskId).toBe("task_live_1");
      expect(res.runId).toBe("run_live_1");
      expect(res.terminal).toBe("term_live_1");
      expect(res.blockedReason).toBe("workspace trust prompt");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("pollWorkerUntilDone while worker is starting", () => {
  it("confirms liveness, reports 'starting agent' hint, and settles once succeeded for workerState=starting (with or without outcome)", async () => {
    const reads: OrcaWorkerReadResult[] = [
      { ok: true, dispatchId: "ctx_1", workerState: "starting", dispatchState: "pending", outcome: null, attention: [] },
      { ok: true, dispatchId: "ctx_1", workerState: "starting", dispatchState: "dispatched", outcome: "in_progress", attention: [] },
      { ok: true, dispatchId: "ctx_1", workerState: "succeeded", dispatchState: "completed", outcome: "succeeded", attention: [] },
    ];
    let idx = 0;
    const confirmed: number[] = [];
    const hints: Array<string | undefined> = [];

    const outcome = await pollWorkerUntilDone({
      orca: { workerRead: async () => reads[Math.min(idx++, reads.length - 1)]! } as unknown as OrcaPort,
      dispatchId: "ctx_1",
      runId: "run_1",
      repoRoot: process.cwd(),
      headSha: "",
      checkTamper: false,
      timeoutMs: 5_000,
      pollIntervalMs: 5,
      onConfirmed: (at) => confirmed.push(at),
      onWait: (_elapsed, _remaining, hint) => hints.push(hint),
    });

    expect(outcome.kind).toBe("settled");
    expect(outcome.read?.workerState).toBe("succeeded");
    expect(confirmed).toHaveLength(2);
    expect(hints).toEqual(["starting agent", "starting agent"]);
  });

  it("keeps polling and confirms liveness when worker-read reports workerState=start_unknown with outcome=in_progress", async () => {
    const reads: OrcaWorkerReadResult[] = [
      { ok: true, dispatchId: "ctx_2", workerState: "start_unknown", dispatchState: "dispatched", outcome: "in_progress", attention: [] },
      { ok: true, dispatchId: "ctx_2", workerState: "succeeded", dispatchState: "completed", outcome: "succeeded", attention: [] },
    ];
    let idx = 0;
    const confirmed: number[] = [];

    const outcome = await pollWorkerUntilDone({
      orca: { workerRead: async () => reads[Math.min(idx++, reads.length - 1)]! } as unknown as OrcaPort,
      dispatchId: "ctx_2",
      runId: "run_2",
      repoRoot: process.cwd(),
      headSha: "",
      checkTamper: false,
      timeoutMs: 5_000,
      pollIntervalMs: 5,
      onConfirmed: (at) => confirmed.push(at),
    });

    expect(outcome.kind).toBe("settled");
    expect(outcome.read?.workerState).toBe("succeeded");
    expect(confirmed).toHaveLength(1);
  });

  it("settles immediately and reports failure when a starting worker transitions to failed", async () => {
    const reads: OrcaWorkerReadResult[] = [
      { ok: true, dispatchId: "ctx_fail_1", workerState: "starting", dispatchState: "pending", outcome: "in_progress", attention: [] },
      { ok: true, dispatchId: "ctx_fail_1", workerState: "failed", dispatchState: "failed", outcome: "failed", attention: [] },
    ];
    let idx = 0;

    const outcome = await pollWorkerUntilDone({
      orca: { workerRead: async () => reads[Math.min(idx++, reads.length - 1)]! } as unknown as OrcaPort,
      dispatchId: "ctx_fail_1",
      runId: "run_fail_1",
      repoRoot: process.cwd(),
      headSha: "",
      checkTamper: false,
      timeoutMs: 5_000,
      pollIntervalMs: 5,
    });

    expect(outcome.kind).toBe("settled");
    expect(idx).toBe(2);
    expect(outcome.read && workerFailure(outcome.read)).toBe("failed");
  });
});

describe("End-to-end review and oracle plan flows with live worker-start receipts", () => {
  it("waits on a starting reviewer (surfacing blockedReason and null initial sessionId), settles PASS, and reuses PASS without a second start", async () => {
    const dir = mkdtempSync(join(tmpdir(), "owlgate-starting-review-"));
    const stateDir = mkdtempSync(join(tmpdir(), "owlgate-starting-review-state-"));
    const dbPath = join(stateDir, "owlgate.v1.sqlite");
    try {
      const headSha = initTestRepo(dir);
      const policyPath = writePolicy(stateDir);
      const startCalls: OrcaWorkerStartRequest[] = [];
      const released: string[] = [];
      const progressLines: string[] = [];
      let readCount = 0;
      let conclusionFile = "";

      const fakeOrca: OrcaPort = {
        version: async () => "1.4.323",
        listInstalledAgents: async () => [{ id: "codex", name: "Codex" }],
        listModels: async () => [{ agent: "codex", model: "gpt-6.3-astra", family: "openai" }],
        listAgents: async () => [{ agent: "claude", model: "claude-opus-5-5", state: "working", paneKey: "coord:leaf" }],
        workerStart: async (req) => {
          startCalls.push(req);
          conclusionFile = join(dirname(req.specPath), "conclusion.json");
          return {
            status: "starting",
            recoverableStartUnknown: false,
            runId: "run_start_1",
            taskId: "task_start_1",
            dispatchId: "ctx_start_1",
            terminal: "term_start_1",
            state: "starting",
            blockedReason: "login screen",
            notes: ["concise receipt state=starting with run/task/dispatch ids", "blocked_reason=login screen"],
          };
        },
        workerRead: async (req) => {
          readCount += 1;
          if (readCount <= 2) {
            return { ok: true, dispatchId: req.dispatchId, workerState: "starting", dispatchState: "pending", outcome: "in_progress", attention: [] };
          }
          writeFileSync(
            conclusionFile,
            JSON.stringify({ verdict: "PASS", head_sha: headSha, summary: "Reviewed cleanly after starting", findings: [], resolved_prior_ids: [] }),
            "utf8",
          );
          return { ok: true, dispatchId: req.dispatchId, workerState: "succeeded", dispatchState: "completed", outcome: "succeeded", attention: [] };
        },
        workerRelease: async (req) => {
          released.push(req.dispatchId);
          return { ok: true, dispatchId: req.dispatchId, state: "released" };
        },
        sendMessage: async () => ({ ok: true }),
        readInbox: async () => [],
        showTerminal: async (handle) => ({ handle, status: "running" }),
        closeTerminal: async (handle) => ({ ok: true, handle }),
      };

      const env = { ...process.env, OWLGATE_ACTIVE: undefined, ORCA_TERMINAL_HANDLE: "term_coord", ORCA_PANE_KEY: "coord:leaf", OWLGATE_GLOBAL_POLICY_PATH: policyPath };
      const r1 = await runCli(["review"], {
        cwd: dir, v1DbPath: dbPath, stateDir, pollIntervalMs: 5, orca: fakeOrca, env,
        progress: (line) => progressLines.push(line),
      });
      expect(r1.exitCode).toBe(0);
      expect(startCalls).toHaveLength(1);
      expect(readCount).toBe(3);
      expect(released).toContain("ctx_start_1");
      expect(progressLines.some((line) => line.includes("login screen"))).toBe(true);

      const store = new SqliteV1Store(dbPath);
      const latest = store.findLatestCase({ role: "reviewer", kind: "review" });
      expect(latest?.status).toBe("pass");
      const round = latest ? store.getRound(latest.caseId, 1) : null;
      expect(round?.orcaDispatchId).toBe("ctx_start_1");
      expect(round?.terminalHandle).toBe("term_start_1");
      expect(round?.sessionId).toBeNull();
      expect(round?.endedAt).toBeTruthy();
      store.close();

      const r2 = await runCli(["review", "--json"], { cwd: dir, v1DbPath: dbPath, stateDir, pollIntervalMs: 5, orca: fakeOrca, env });
      expect(r2.exitCode).toBe(0);
      expect(startCalls).toHaveLength(1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
      rmSync(stateDir, { recursive: true, force: true });
    }
  });

  it.each([
    ["starting", "starting", 400],
    ["ready", "running", 650],
    ["ready", "completed", 650],
    ["starting", "completed", 650],
    ["ready", "completed", 300],
    ["ready", "completed", 299],
    ["starting", "completed", 15],
  ] as const)("review budget of 300 ms: %s receipt, %s after %i ms", async (status, state, delay) => {
    const dir = mkdtempSync(join(tmpdir(), "owlgate-starting-timeout-"));
    const stateDir = mkdtempSync(join(tmpdir(), "owlgate-starting-timeout-state-"));
    const dbPath = join(stateDir, "owlgate.v1.sqlite");
    try {
      const headSha = initTestRepo(dir);
      const policyPath = writePolicy(stateDir);
      const stopCalls: string[] = [];
      const releases: string[] = [];
      let starts = 0, conclusionFile = "";

      const fakeOrca: OrcaPort = {
        version: async () => "1.4.323",
        listInstalledAgents: async () => [{ id: "codex", name: "Codex" }],
        listModels: async () => [{ agent: "codex", model: "gpt-6.3-astra", family: "openai" }],
        listAgents: async () => [],
        workerStart: async (req) => {
          starts++;
          conclusionFile = join(dirname(req.specPath), "conclusion.json");
          return {
            status, state: status, recoverableStartUnknown: false, notes: [],
            runId: `run_to_${starts}`, taskId: `task_to_${starts}`, dispatchId: `ctx_to_${starts}`, terminal: `term_to_${starts}`,
          };
        },
        workerRead: async ({ dispatchId }) => {
          vi.setSystemTime(Date.now() + (starts === 1 ? delay : 15));
          if (starts === 1 && state !== "completed") {
            return { ok: true, dispatchId, workerState: state, dispatchState: "pending", outcome: "in_progress", attention: [] };
          }
          writeFileSync(conclusionFile, JSON.stringify({ verdict: "PASS", head_sha: headSha, summary: "Clean", findings: [], resolved_prior_ids: [] }));
          return { ok: true, dispatchId, workerState: "succeeded", dispatchState: "completed", outcome: "succeeded", attention: [] };
        },
        workerStop: async (req) => {
          stopCalls.push(req.dispatchId);
          if (state === "completed") return { ok: true, dispatchId: req.dispatchId, alreadySettled: true };
          return { ok: true, dispatchId: req.dispatchId, state: "stopped", processAction: "closed_agent_terminal" };
        },
        workerRelease: async ({ dispatchId }) => {
          releases.push(dispatchId);
          return { ok: true, dispatchId, state: "released" };
        },
        checkMessages: async () => ({ ok: true, messages: [] }),
        sendMessage: async () => ({ ok: true }),
        readInbox: async () => [],
        showTerminal: async (handle) => ({ handle, status: "running" }),
        closeTerminal: async (handle) => ({ ok: true, handle }),
      };

      vi.useFakeTimers({ toFake: ["Date"] });
      try {
        const env = { ...process.env, OWLGATE_ACTIVE: undefined, ORCA_TERMINAL_HANDLE: "term_coord", OWLGATE_GLOBAL_POLICY_PATH: policyPath };
        const review = () => runCli(["review", "--timeout", "0.005", "--json"], {
          cwd: dir, v1DbPath: dbPath, stateDir, pollIntervalMs: 5, orca: fakeOrca, env,
        });
        const first = await review();
        const store = new SqliteV1Store(dbPath);
        const latest = store.findLatestCase({ role: "reviewer", kind: "review" });
        const active = store.countActiveRunningAgents(new Date(Date.now() - 60_000).toISOString());
        store.close();
        expect(starts).toBe(1);
        expect(active.size).toBe(0);
        const timely = delay < 300;
        expect(first.exitCode).toBe(timely ? 0 : 10);
        if (timely) expect(first.output.data).toMatchObject({ verdict: "PASS", headSha });
        else expect(first.output.error?.code).toBe("REVIEW_TIMEOUT");
        expect(latest?.status).toBe(timely ? "pass" : "error");
        expect(stopCalls).toEqual(timely ? [] : ["ctx_to_1"]);
        expect(releases).toEqual(state === "completed" ? ["ctx_to_1"] : []);

        const second = await review();
        expect(second.exitCode).toBe(0);
        expect(second.output.data).toMatchObject({ verdict: "PASS", headSha });
        expect(starts).toBe(timely ? 1 : 2);
        if (timely) expect(second.output.data).toHaveProperty("alreadyPassed", true);
        else expect(second.output.data).not.toHaveProperty("alreadyPassed");
      } finally {
        vi.useRealTimers();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
      rmSync(stateDir, { recursive: true, force: true });
    }
  });

  it("defensively calls workerStop when a starting receipt has dispatchId but omits terminal", async () => {
    const dir = mkdtempSync(join(tmpdir(), "owlgate-starting-noterm-"));
    const stateDir = mkdtempSync(join(tmpdir(), "owlgate-starting-noterm-state-"));
    const dbPath = join(stateDir, "owlgate.v1.sqlite");
    try {
      initTestRepo(dir);
      const policyPath = writePolicy(stateDir);
      const stopCalls: string[] = [];

      const fakeOrca: OrcaPort = {
        version: async () => "1.4.323",
        listInstalledAgents: async () => [{ id: "codex", name: "Codex" }],
        listModels: async () => [{ agent: "codex", model: "gpt-6.3-astra", family: "openai" }],
        listAgents: async () => [],
        workerStart: async () => ({
          status: "starting",
          recoverableStartUnknown: false,
          runId: "run_nt_1",
          taskId: "task_nt_1",
          dispatchId: "ctx_nt_1",
          state: "starting",
          notes: ["concise receipt state=starting with run/task/dispatch ids"],
        }),
        workerRead: async () => ({ ok: false, dispatchId: "ctx_nt_1", attention: [] }),
        workerStop: async (req) => {
          stopCalls.push(req.dispatchId);
          return { ok: true, dispatchId: req.dispatchId, state: "stopped", processAction: "closed_agent_terminal" };
        },
        sendMessage: async () => ({ ok: true }),
        readInbox: async () => [],
        showTerminal: async () => null,
        closeTerminal: async (handle) => ({ ok: true, handle }),
      };

      const env = { ...process.env, OWLGATE_ACTIVE: undefined, ORCA_TERMINAL_HANDLE: "term_coord", OWLGATE_GLOBAL_POLICY_PATH: policyPath };
      const res = await runCli(["review", "--json"], { cwd: dir, v1DbPath: dbPath, stateDir, pollIntervalMs: 5, orca: fakeOrca, env });
      expect(res.exitCode).toBe(10);
      expect(res.output.error?.code).toBe("ORCA_DISPATCH_FAILED");
      expect(stopCalls).toEqual(["ctx_nt_1"]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
      rmSync(stateDir, { recursive: true, force: true });
    }
  });

  it("handles starting receipts (including chat session handles) through oracle plan end-to-end", async () => {
    const dir = mkdtempSync(join(tmpdir(), "owlgate-starting-oracle-"));
    const stateDir = mkdtempSync(join(tmpdir(), "owlgate-starting-oracle-state-"));
    const dbPath = join(stateDir, "owlgate.v1.sqlite");
    const planPath = join(stateDir, "plan.md");
    try {
      initTestRepo(dir);
      const policyPath = writePolicy(stateDir);
      writeFileSync(planPath, "# Plan\n\nHandle starting receipts cleanly.\n", "utf8");
      const startCalls: OrcaWorkerStartRequest[] = [];
      const released: string[] = [];
      let readCount = 0;
      let conclusionFile = "";

      const fakeOrca: OrcaPort = {
        version: async () => "1.4.323",
        listInstalledAgents: async () => [{ id: "claude", name: "Claude" }],
        listModels: async () => [{ agent: "claude", model: "claude-opus-5-5", family: "claude" }],
        listAgents: async () => [{ agent: "antigravity", model: "gemini-4-carbon", state: "working", orcaSessionId: "chat-caller-1" }],
        workerStart: async (req) => {
          startCalls.push(req);
          conclusionFile = join(dirname(req.specPath), "conclusion.json");
          return {
            status: "starting",
            recoverableStartUnknown: false,
            runId: "run_plan_1",
            taskId: "task_plan_1",
            dispatchId: "ctx_plan_1",
            terminal: "orca_session_id:oracle-starting-1",
            state: "starting",
            notes: ["concise receipt state=starting with run/task/dispatch ids"],
          };
        },
        workerRead: async (req) => {
          readCount += 1;
          if (readCount === 1) {
            return { ok: true, dispatchId: req.dispatchId, workerState: "starting", dispatchState: "pending", outcome: "in_progress", attention: [] };
          }
          writeFileSync(
            conclusionFile,
            JSON.stringify({ kind: "plan", result: "APPROVE", summary: "Approved after starting", findings: [], resolved_prior_ids: [] }),
            "utf8",
          );
          return { ok: true, dispatchId: req.dispatchId, workerState: "succeeded", dispatchState: "completed", outcome: "succeeded", attention: [] };
        },
        workerRelease: async (req) => {
          released.push(req.dispatchId);
          return { ok: true, dispatchId: req.dispatchId, state: "released" };
        },
        sendMessage: async () => ({ ok: true }),
        readInbox: async () => [],
        showTerminal: async () => null,
        closeTerminal: async (handle) => ({ ok: false, handle }),
      };

      const env = { ...process.env, OWLGATE_ACTIVE: undefined, ORCA_TERMINAL_HANDLE: undefined, ORCA_AGENT_SESSION_ID: "chat-caller-1", OWLGATE_GLOBAL_POLICY_PATH: policyPath };
      const res = await runCli(["oracle", "plan", planPath, "--json"], { cwd: dir, v1DbPath: dbPath, stateDir, pollIntervalMs: 5, orca: fakeOrca, env });
      expect(res.exitCode).toBe(0);
      expect((res.output.data as Record<string, unknown>)["result"]).toBe("APPROVE");
      expect(startCalls).toHaveLength(1);
      expect(readCount).toBe(2);
      expect(released).toContain("ctx_plan_1");
    } finally {
      rmSync(dir, { recursive: true, force: true });
      rmSync(stateDir, { recursive: true, force: true });
    }
  });
});
