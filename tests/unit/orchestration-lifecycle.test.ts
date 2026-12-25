import { createHash } from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { hostname, tmpdir } from "node:os";
import { join } from "node:path";
import fc from "fast-check";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  OrcaCliPort,
  buildCheckMessagesArgs,
  buildWorkerReleaseArgs,
  buildWorkerStopArgs,
  parseOrcaInboxMessages,
} from "../../src/adapters/orca-cli/index.js";
import { defaultV1StateDir, resolveV1StateDir, SqliteV1Store } from "../../src/adapters/sqlite/store.js";
import { dispatchCli } from "../../src/apps/cli/dispatch.js";
import { closeCaseTerminals, teardownAndDrainWorker, teardownWorker } from "../../src/usecases/worker/release.js";
import { drainOwnedRunInbox, watchCompletion } from "../../src/usecases/worker/mail.js";
import { loadPromptTemplate } from "../../src/usecases/prompts.js";
import { makeCaseRecord, makeRoundRecord } from "../../src/usecases/records.js";
import { pollWorkerUntilDone } from "../../src/usecases/worker/poll.js";
import { resolveApprovedPlanPath } from "../../src/usecases/evidence/case-files.js";
import { resolveOrcaPort } from "../../src/usecases/runtime.js";
import { runWorkerSessionLoop } from "../helpers/worker-session.js";
import { waitForTerminalTurnIdle } from "../../src/usecases/worker/terminal.js";
import type {
  OrcaCheckMessagesRequest,
  OrcaInboxMessage,
  OrcaPort,
  OrcaWorkerReleaseRequest,
  OrcaWorkerStartRequest,
  OrcaWorkerStopRequest,
} from "../../src/ports/orca.js";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("orchestration lifecycle & prompt loading", () => {
  it("waits for dispatch settlement even when worker activity says done or lost", async () => {
    let reads = 0;
    const orca = {
      workerRead: async () => {
        const completed = ++reads === 3;
        return { ok: true, dispatchId: "d", attention: [], activity: "done",
          workerState: completed ? "succeeded" : reads === 1 ? "lost" : "stopped",
          dispatchState: completed ? "completed" : reads === 1 ? "dispatched" : undefined,
          outcome: completed ? "succeeded" : "in_progress" };
      },
    } as unknown as OrcaPort;
    const result = await pollWorkerUntilDone({ orca, repoRoot: ".", dispatchId: "d", runId: "r", headSha: "",
      checkTamper: false, timeoutMs: 1000, pollIntervalMs: 1 });
    expect(result.kind).toBe("settled");
    expect(reads).toBe(3);
  });

  it.each(["settled", "question", "timeout"] as const)("limits reads without losing %s signals", async kind => {
    const orca = new OrcaCliPort();
    const projection = {
      stage: { worker: kind === "settled" ? "succeeded" : "running", dispatch: kind === "settled" ? "completed" : "dispatched" },
      outcome: kind === "settled" ? "succeeded" : "in_progress",
      attention: { categories: kind === "question" ? ["input"] : [] },
    };
    const run = vi.spyOn(orca as unknown as { run(args: string[]): Promise<{ stdout: string }> }, "run")
      .mockImplementation(async args => ({ stdout: JSON.stringify({ ok: true, result: {
        projection, transcript: { rows: args.includes("--limit") ? ["one"] : ["one", "two"] },
      } }) }));
    vi.spyOn(orca, "readInbox").mockResolvedValue([{ id: "msg", dispatchId: "d", type: "question", body: "Continue?" }]);
    const full = await orca.workerRead({ dispatchId: "d" });
    expect(await orca.workerRead({ dispatchId: "d", limit: 1 })).toEqual(full);
    run.mockClear();
    const result = await pollWorkerUntilDone({ orca, repoRoot: ".", dispatchId: "d", runId: "r", headSha: "",
      checkTamper: false, timeoutMs: 30, pollIntervalMs: 5 });
    expect(result.kind).toBe(kind);
    expect(run.mock.calls[0]?.[0].slice(-2)).toEqual(["--limit", "1"]);
    if (kind === "question") expect(result.questionBody).toBe("Continue?");
  });

  it("watches completion read-only and rechecks the unfiltered batch before collecting", async () => {
    vi.spyOn(Date, "now").mockReturnValue(1_000_000);
    const controller = new AbortController();
    const calls: OrcaCheckMessagesRequest[] = [];
    const own = { type: "worker_done", id: "m", dispatchId: "d", body: "" };
    const orca = { checkMessages: async (req: OrcaCheckMessagesRequest) => {
      calls.push(req);
      return { ok: true, messages: req.waitForDone && !req.waitForDone.anyType ? [own] : [own, { ...own, type: "question", id: "q" }] };
    } } as unknown as OrcaPort;
    await watchCompletion(orca, "r", "t", new Set(["d"]), controller.signal, 1000);
    expect(calls.map((x) => x.peek)).toEqual([true, true, true]);
    expect(buildCheckMessagesArgs(calls[0]!)).toEqual(["orchestration", "check", "--peek", "--full", "--wait", "--timeout-ms", "1000", "--run", "r", "--terminal", "t", "--json"]);
    expect(buildCheckMessagesArgs(calls[1]!).join(" ")).toContain("--wait --types worker_done --timeout-ms");
    expect(buildCheckMessagesArgs(calls[2]!)).not.toContain("--types");
    controller.abort();
    await watchCompletion(orca, "r", "t", new Set(["d"]), controller.signal, 1000);
    expect(calls).toHaveLength(3);
    vi.restoreAllMocks();
  });

  it("preserves a completion once Orca has sent its pointer, including on a late drain", async () => {
    const own = { type: "worker_done", id: "m", dispatchId: "d", body: "report" };
    for (const deliveredAt of ["2026-12-12T02:58:31Z", undefined, null]) {
      let consumed = false;
      const orca = {
        checkMessages: async (req: OrcaCheckMessagesRequest) => {
          const messages = consumed ? [] : [own];
          if (!req.peek) consumed = true;
          return { ok: true, messages };
        },
        readInbox: async () => [{ ...own, deliveredAt }],
      } as unknown as OrcaPort;
      await watchCompletion(orca, "r", "t", new Set(["d"]), new AbortController().signal, 1000);
      await drainOwnedRunInbox(orca, { runId: "r", fromTerminal: "t", ownedDispatchIds: new Set(["d"]) });
      expect(consumed).toBe(deliveredAt === null);
    }
  });

  it("uses the approved snapshot after the temporary plan disappears and rejects changed content", () => {
    const dir = makeTempDir("owlgate-approved-");
    const roundDir = join(dir, "cases", "plan-a", "round-2");
    mkdirSync(roundDir, { recursive: true });
    const plan = makeCaseRecord({ caseId: "plan-a", role: "oracle", kind: "plan", repo: "o/r", branch: "feat",
      worktreePath: dir, round: 2, status: "approve", planPath: join(dir, "deleted.md"),
      planHash: createHash("sha256").update("approved").digest("hex") });
    const snapshot = join(roundDir, "plan-snapshot.md");
    writeFileSync(snapshot, "approved");
    expect(resolveApprovedPlanPath(dir, plan)).toBe(snapshot);
    writeFileSync(snapshot, "changed");
    expect(() => resolveApprovedPlanPath(dir, plan)).toThrow("Approved plan unavailable");
  });

  it("ends only the interrupted round and keeps newer results and concurrent owners", () => {
    const dir = makeTempDir("owlgate-owner-"), path = join(dir, "ledger.sqlite");
    const store = new SqliteV1Store(path), concurrent = new SqliteV1Store(path);
    const rec = makeCaseRecord({ caseId: "rev-a", role: "reviewer", kind: "review", repo: "o/r", branch: "feat",
      worktreePath: dir, round: 1, status: "running" });
    store.beginRunningCase(rec);
    store.upsertRound(makeRoundRecord({ caseId: rec.caseId, round: 1, startedAt: rec.updatedAt, trigger: "manual", reason: "test" }));
    store.beginRunningCase({ ...rec, caseId: "rev-b" });
    store.upsertCase({ ...rec, caseId: "rev-reuse", status: "block" });
    store.beginRunningCase({ ...rec, caseId: "rev-reuse", round: 2 });
    concurrent.recoverInterruptedCases();
    concurrent.beginRunningCase({ ...rec, caseId: "rev-c" });
    expect(concurrent.getCase(rec.caseId)?.status).toBe("running");
    concurrent.upsertCase({ ...rec, caseId: "rev-b", round: 2, status: "pass" });
    store.close();
    try {
      expect(concurrent.getCase(rec.caseId)?.status).toBe("error");
      expect(concurrent.getRound(rec.caseId, 1)?.endedAt).toBeTruthy();
      expect(concurrent.getCase("rev-b")?.status).toBe("pass");
      expect(concurrent.getCase("rev-c")?.status).toBe("running");
      expect(concurrent.getCase("rev-reuse")).toMatchObject({ status: "block", round: 1 });
      expect(concurrent.listSettingsByPrefix("round-owner:")).toHaveLength(1);
    } finally { concurrent.close(); }
  });

  it("loadPromptTemplate prefers packaged prompts over target repo prompts and rejects unknown files", () => {
    const repo = makeTempDir("owlgate-prompt-repo-");
    mkdirSync(join(repo, "prompts"), { recursive: true });
    writeFileSync(join(repo, "prompts", "oracle-plan.md"), "HIJACKED_PLAN_PROMPT", "utf8");
    writeFileSync(join(repo, "prompts", "nonexistent-custom.md"), "HIJACKED_CUSTOM_PROMPT", "utf8");

    const planPrompt = loadPromptTemplate(repo, "oracle-plan.md", "FALLBACK_PLAN");
    expect(planPrompt).not.toContain("HIJACKED_PLAN_PROMPT");
    expect(planPrompt).toContain("OwlGate Oracle");

    const missing = loadPromptTemplate(repo, "nonexistent-custom.md", "FALLBACK_CUSTOM");
    expect(missing).toBe("FALLBACK_CUSTOM");
  });

  it("parses JSON-stringified and object payloads in parseOrcaInboxMessages and builds lifecycle CLI args", () => {
    const parsed = parseOrcaInboxMessages([
      {
        id: "msg_str",
        type: "worker_done",
        from_handle: "term_w1",
        subject: "done",
        body: "ok",
        delivered_at: null,
        payload: JSON.stringify({
          taskId: "task_1",
          dispatchId: "ctx_1",
          options: ["A", "B"],
        }),
      },
      {
        id: "msg_obj",
        type: "escalation",
        body: "stopped",
        payload: { taskId: "task_2", dispatchId: "ctx_2" },
      },
      {
        id: "msg_bad_json",
        type: "worker_done",
        body: "corrupt",
        payload: "{not-json",
      },
    ]);

    expect(parsed).toEqual([
      {
        id: "msg_str",
        type: "worker_done",
        fromHandle: "term_w1",
        subject: "done",
        body: "ok",
        options: ["A", "B"],
        taskId: "task_1",
        dispatchId: "ctx_1",
        deliveredAt: null,
      },
      {
        id: "msg_obj",
        type: "escalation",
        body: "stopped",
        taskId: "task_2",
        dispatchId: "ctx_2",
      },
      {
        id: "msg_bad_json",
        type: "worker_done",
        body: "corrupt",
      },
    ]);

    expect(buildCheckMessagesArgs({ runId: "run_1", terminal: "term_c", peek: true })).toEqual([
      "orchestration",
      "check",
      "--peek",
      "--full",
      "--run",
      "run_1",
      "--terminal",
      "term_c",
      "--json",
    ]);
    expect(buildCheckMessagesArgs({ runId: "run_1", terminal: "term_c", peek: false })).toEqual([
      "orchestration",
      "check",
      "--run",
      "run_1",
      "--terminal",
      "term_c",
      "--json",
    ]);
    expect(buildWorkerReleaseArgs({ dispatchId: "ctx_1" })).toEqual([
      "orchestration",
      "worker-release",
      "--environment",
      "local",
      "--dispatch",
      "ctx_1",
      "--json",
    ]);
    expect(buildWorkerStopArgs({ dispatchId: "ctx_2", environment: "remote-1" })).toEqual([
      "orchestration",
      "worker-stop",
      "--environment",
      "remote-1",
      "--dispatch",
      "ctx_2",
      "--json",
    ]);
  });

  it("resolveOrcaPort hides omitted optional lifecycle methods on partial fakes so real orca CLI is never spawned", () => {
    const repo = makeTempDir("owlgate-resolve-port-");
    const partialFake = resolveOrcaPort(
      {
        orca: {
          showTerminal: async (h) => ({ handle: h, status: "running" }),
        },
      },
      repo,
    );
    expect(partialFake.isFake).toBe(true);
    expect(partialFake.orca.checkMessages).toBeUndefined();
    expect(partialFake.orca.workerKeepOpen).toBeUndefined();
    expect(partialFake.orca.workerRelease).toBeUndefined();
    expect(partialFake.orca.workerStop).toBeUndefined();

    const withLifecycle = resolveOrcaPort(
      {
        orca: {
          checkMessages: async () => ({ ok: true, messages: [] }),
          workerRelease: async (req) => ({ ok: true, dispatchId: req.dispatchId, state: "released" }),
          workerStop: async (req) => ({ ok: true, dispatchId: req.dispatchId, state: "stopped" }),
        },
      },
      repo,
    );
    expect(withLifecycle.isFake).toBe(true);
    expect(typeof withLifecycle.orca.checkMessages).toBe("function");
    expect(typeof withLifecycle.orca.workerRelease).toBe("function");
    expect(typeof withLifecycle.orca.workerStop).toBe("function");
  });

  it("waitForTerminalTurnIdle polls until the pane agent leaves working state", async () => {
    let calls = 0;
    const orca = {
      showTerminal: async (h: string) => ({ handle: h, paneKey: "t:l", worktreeId: "wt_1", status: "running" }),
      listAgents: async () => {
        calls += 1;
        return [{ agent: "claude", paneKey: "t:l", state: calls < 3 ? "working" : "done" }];
      },
    } as unknown as OrcaPort;

    const status = await waitForTerminalTurnIdle(orca, {
      terminalHandle: "term_w1",
      maxWaitMs: 500,
      pollIntervalMs: 5,
      repoRoot: process.cwd(),
      headSha: null,
      checkTamper: false,
    });
    expect(status).toBe("idle");
    expect(calls).toBe(3);
  });

  it("drainOwnedRunInbox drains multi-batch owned mail, refuses foreign or question mail, warns on TOCTOU, and re-peeks after stop", async () => {
    const calls: OrcaCheckMessagesRequest[] = [];
    const batches: OrcaInboxMessage[][] = [
      [{ id: "m1", type: "worker_done", body: "r1", dispatchId: "ctx_1" }],
      [{ id: "m2", type: "escalation", body: "r2", dispatchId: "ctx_2" }],
    ];
    const orca = {
      checkMessages: async (req: OrcaCheckMessagesRequest) => {
        calls.push(req);
        const head = batches[0] ?? [];
        if (req.peek) return { ok: true, messages: head };
        batches.shift();
        return { ok: true, deliveryId: `del_${calls.length}`, messages: head };
      },
    } as unknown as OrcaPort;

    const drained = await drainOwnedRunInbox(orca, {
      runId: "run_1",
      fromTerminal: "term_coord",
      ownedDispatchIds: new Set(["ctx_1", "ctx_2"]),
    });
    expect(drained).toBe(2);
    expect(calls.every((c) => c.runId === "run_1" && c.terminal === "term_coord")).toBe(true);

    const foreignCalls: OrcaCheckMessagesRequest[] = [];
    const foreignOrca = {
      checkMessages: async (req: OrcaCheckMessagesRequest) => {
        foreignCalls.push(req);
        return {
          ok: true,
          messages: [
            { id: "m_own", type: "worker_done", body: "ok", dispatchId: "ctx_1" },
            { id: "m_foreign", type: "worker_done", body: "user worker", dispatchId: "ctx_foreign" },
          ],
        };
      },
    } as unknown as OrcaPort;
    const drainedForeign = await drainOwnedRunInbox(foreignOrca, {
      runId: "run_1",
      fromTerminal: "term_coord",
      ownedDispatchIds: new Set(["ctx_1"]),
    });
    expect(drainedForeign).toBe(0);
    expect(foreignCalls).toEqual([{ runId: "run_1", terminal: "term_coord", peek: true }]);

    const qCalls: OrcaCheckMessagesRequest[] = [];
    const questionOrca = {
      checkMessages: async (req: OrcaCheckMessagesRequest) => {
        qCalls.push(req);
        return {
          ok: true,
          messages: [{ id: "m_q", type: "question", body: "clarify?", dispatchId: "ctx_1" }],
        };
      },
    } as unknown as OrcaPort;
    expect(
      await drainOwnedRunInbox(questionOrca, {
        runId: "run_1",
        fromTerminal: "term_coord",
        ownedDispatchIds: new Set(["ctx_1"]),
      }),
    ).toBe(0);
    expect(qCalls).toEqual([{ runId: "run_1", terminal: "term_coord", peek: true }]);

    const warned: Array<{ ids: readonly string[]; runId: string }> = [];
    let toctouConsumed = false;
    const toctouOrca = {
      checkMessages: async (req: OrcaCheckMessagesRequest) => {
        if (req.peek) {
          return {
            ok: true,
            messages: toctouConsumed ? [] : [{ id: "m1", type: "worker_done", body: "ok", dispatchId: "ctx_1" }],
          };
        }
        toctouConsumed = true;
        return {
          ok: true,
          messages: [
            { id: "m1", type: "worker_done", body: "ok", dispatchId: "ctx_1" },
            { id: "m_late_foreign", type: "worker_done", body: "late", dispatchId: "ctx_other" },
          ],
        };
      },
    } as unknown as OrcaPort;
    await drainOwnedRunInbox(toctouOrca, {
      runId: "run_toctou",
      fromTerminal: "term_coord",
      ownedDispatchIds: new Set(["ctx_1"]),
      onForeignConsumed: (ids, runId) => warned.push({ ids, runId }),
    });
    expect(warned).toEqual([{ ids: ["m_late_foreign"], runId: "run_toctou" }]);

    let peekCount = 0;
    let lateConsumed = false;
    const repeekOrca = {
      checkMessages: async (req: OrcaCheckMessagesRequest) => {
        if (req.peek) {
          peekCount += 1;
          if (peekCount === 1 || lateConsumed) return { ok: true, messages: [] };
          return { ok: true, messages: [{ id: "m_stop", type: "escalation", body: "stopped", dispatchId: "ctx_1" }] };
        }
        lateConsumed = true;
        return { ok: true, messages: [{ id: "m_stop", type: "escalation", body: "stopped", dispatchId: "ctx_1" }] };
      },
    } as unknown as OrcaPort;
    expect(
      await drainOwnedRunInbox(repeekOrca, {
        runId: "run_stop",
        fromTerminal: "term_coord",
        ownedDispatchIds: new Set(["ctx_1"]),
        repeekDelayMs: 5,
      }),
    ).toBe(1);
    expect(lateConsumed).toBe(true);
  });

  it("teardownWorker releases oldest-first on settled dispatches, stops-first when unsettled, and falls back only when needed", async () => {
    const releaseCalls: OrcaWorkerReleaseRequest[] = [];
    const closeCalls: string[] = [];
    const reuseOrca = {
      workerRelease: async (req: OrcaWorkerReleaseRequest) => {
        releaseCalls.push(req);
        return req.dispatchId === "ctx_1"
          ? { ok: true, dispatchId: req.dispatchId, state: "retained" }
          : { ok: true, dispatchId: req.dispatchId, state: "released", processAction: "closed_agent_terminal" };
      },
      closeTerminal: async (h: string) => {
        closeCalls.push(h);
        return { ok: true, handle: h };
      },
    } as unknown as OrcaPort;

    await teardownWorker(reuseOrca, {
      dispatchIds: ["ctx_1", "ctx_2"],
      terminalHandle: "term_1",
      settled: true,
    });
    expect(releaseCalls.map((r) => r.dispatchId)).toEqual(["ctx_1", "ctx_2"]);
    expect(closeCalls).toEqual([]);

    const retainedClose: string[] = [];
    const allRetainedOrca = {
      workerRelease: async (req: OrcaWorkerReleaseRequest) => ({
        ok: true,
        dispatchId: req.dispatchId,
        state: "retained",
      }),
      closeTerminal: async (h: string) => {
        retainedClose.push(h);
        return { ok: true, handle: h };
      },
    } as unknown as OrcaPort;
    await teardownWorker(allRetainedOrca, {
      dispatchIds: ["ctx_1"],
      terminalHandle: "term_ret",
      settled: true,
    });
    expect(retainedClose).toEqual([]);

    const stopCalls: OrcaWorkerStopRequest[] = [];
    const stopClose: string[] = [];
    const stopClosedOrca = {
      workerStop: async (req: OrcaWorkerStopRequest) => {
        stopCalls.push(req);
        return { ok: true, dispatchId: req.dispatchId, state: "stopped", processAction: "closed_agent_terminal" };
      },
      closeTerminal: async (h: string) => {
        stopClose.push(h);
        return { ok: true, handle: h };
      },
    } as unknown as OrcaPort;
    await teardownWorker(stopClosedOrca, {
      dispatchIds: ["ctx_1", "ctx_2"],
      terminalHandle: "term_2",
      settled: false,
    });
    expect(stopCalls.map((s) => s.dispatchId)).toEqual(["ctx_2"]);
    expect(stopClose).toEqual([]);

    const alreadySettledReleases: string[] = [];
    const alreadySettledClose: string[] = [];
    const alreadySettledOrca = {
      workerStop: async (req: OrcaWorkerStopRequest) => ({
        ok: true,
        dispatchId: req.dispatchId,
        state: "succeeded",
        alreadySettled: true,
        processAction: "none",
      }),
      workerRelease: async (req: OrcaWorkerReleaseRequest) => {
        alreadySettledReleases.push(req.dispatchId);
        return { ok: true, dispatchId: req.dispatchId, state: "released" };
      },
      closeTerminal: async (h: string) => {
        alreadySettledClose.push(h);
        return { ok: true, handle: h };
      },
    } as unknown as OrcaPort;
    await teardownWorker(alreadySettledOrca, {
      dispatchIds: ["ctx_old", "ctx_new"],
      terminalHandle: "term_3",
      settled: false,
    });
    expect(alreadySettledReleases).toEqual(["ctx_old", "ctx_new"]);
    expect(alreadySettledClose).toEqual([]);
  });

  it("resolveV1StateDir prefers explicit stateDir, then OWLGATE_STATE_DIR, then a ctx-only DB directory", () => {
    const env = { HOME: "/home/u" };
    expect(resolveV1StateDir({ stateDir: "/s", v1DbPath: "/d/x.sqlite", env })).toBe("/s");
    expect(resolveV1StateDir({ v1DbPath: "/d/x.sqlite", env: { ...env, OWLGATE_STATE_DIR: "/e" } })).toBe("/e");
    expect(resolveV1StateDir({ v1DbPath: "/d/x.sqlite", env })).toBe("/d");
    expect(resolveV1StateDir({ v1DbPath: "/d/x.sqlite", env: { ...env, OWLGATE_V1_DB_PATH: "/d/x.sqlite" } })).toBe(defaultV1StateDir(env));
    expect(resolveV1StateDir({ v1DbPath: ":memory:", env })).toBe(defaultV1StateDir(env));
  });

  it("closeCaseTerminals releases every dispatch on every terminal of the case and stops unsettled question rounds", async () => {
    const dir = makeTempDir("owlgate-close-last-");
    const store = new SqliteV1Store(join(dir, "owlgate.v1.sqlite"));
    try {
      const now = new Date().toISOString();
      store.upsertCase({
        caseId: "rev-close-1",
        role: "reviewer",
        kind: "review",
        repo: "o/r",
        branch: "feat",
        worktreePath: dir,
        status: "block",
        round: 2,
        baseSha: "a",
        lastReviewedSha: "b",
        planPath: null,
        planHash: null,
        createdAt: now,
        updatedAt: now,
      });
      for (const [round, dispatchId, terminalHandle, result] of [
        [1, "ctx_r1", "term_old", JSON.stringify({ verdict: "BLOCK", summary: "mentions reviewer_question in text" })],
        [2, "ctx_r2", "term_shared", null],
        [3, "ctx_r3", "term_shared", null],
        [4, "ctx_q", "term_q", JSON.stringify({ attention: "reviewer_question" })],
        [5, "ctx_r5", "term_old", null],
        [6, null, null, null],
      ] as const) {
        store.upsertRound({
          caseId: "rev-close-1",
          round,
          headSha: "b",
          trigger: "manual",
          ruleIndex: 1,
          reason: "test",
          agent: "codex",
          model: "gpt-6.2-astra",
          effort: "high",
          family: "openai",
          cliVersion: "1.10.0",
          promptHash: null,
          orcaRunId: "run_c",
          orcaTaskId: `task_${round}`,
          orcaDispatchId: dispatchId,
          terminalHandle,
          sessionId: null,
          result,
          startedAt: now,
          endedAt: now,
        });
      }

      const events: string[] = [];
      const orca = {
        workerStop: async (req: OrcaWorkerStopRequest) => {
          events.push(`stop:${req.dispatchId}`);
          return { ok: true, dispatchId: req.dispatchId, state: "succeeded", alreadySettled: true, processAction: "none" };
        },
        workerRelease: async (req: OrcaWorkerReleaseRequest) => {
          events.push(`release:${req.dispatchId}`);
          return req.dispatchId === "ctx_r2"
            ? { ok: true, dispatchId: req.dispatchId, state: "retained" }
            : { ok: true, dispatchId: req.dispatchId, state: "released" };
        },
        closeTerminal: async (h: string) => {
          events.push(`close:${h}`);
          return { ok: true, handle: h };
        },
      } as unknown as OrcaPort;

      await closeCaseTerminals(store, orca, "rev-close-1", ["ctx_extra"]);
      expect(events).toEqual([
        "release:ctx_r1", "release:ctx_r5", "release:ctx_extra",
        "release:ctx_r2", "release:ctx_r3",
        "stop:ctx_q", "release:ctx_q",
      ]);
    } finally {
      store.close();
    }
  });

  it("runWorkerSessionLoop waits for turn idle before format retry and drains all owned dispatches", async () => {
    const dir = makeTempDir("owlgate-retry-idle-");
    const store = new SqliteV1Store(join(dir, "owlgate.v1.sqlite"));
    const events: string[] = [];
    let attempt = 0;
    let agentPolls = 0;
    const inbox: OrcaInboxMessage[] = [];

    try {
      const now = new Date().toISOString();
      store.upsertCase({
        caseId: "plan-retry",
        role: "oracle",
        kind: "plan",
        repo: "o/r",
        branch: "feat",
        worktreePath: dir,
        status: "running",
        round: 1,
        baseSha: null,
        lastReviewedSha: null,
        planPath: null,
        planHash: null,
        createdAt: now,
        updatedAt: now,
      });
      const orca = {
        showTerminal: async (h: string) => ({ handle: h, paneKey: "t:p", worktreeId: "wt_r", status: "running" }),
        listAgents: async () => {
          if (attempt === 1) {
            agentPolls += 1;
            const state = agentPolls < 3 ? "working" : "idle";
            events.push(`agent:${state}`);
            return [{ agent: "claude", paneKey: "t:p", state }];
          }
          return [{ agent: "claude", paneKey: "t:p", state: "idle" }];
        },
        workerStart: async (req: OrcaWorkerStartRequest) => {
          attempt += 1;
          const dispatchId = `ctx_${attempt}`;
          events.push(`start:${dispatchId}:${req.terminal ?? "new"}`);
          const m = /conclusion_path:\s*`([^`]+)`/.exec(readFileSync(req.specPath, "utf8"));
          if (m?.[1]) {
            writeFileSync(
              m[1],
              attempt === 1 ? JSON.stringify({ bad: true }) : JSON.stringify({ okValue: 42 }),
              "utf8",
            );
          }
          inbox.push({ id: `msg_${attempt}`, type: "worker_done", body: "done", dispatchId });
          return {
            status: "ready" as const,
            recoverableStartUnknown: false,
            runId: req.runId ?? "run_retry",
            taskId: `task_${attempt}`,
            dispatchId,
            terminal: req.terminal ?? "term_worker",
            state: "ready",
            keptOpen: true,
            notes: ["ready"],
          };
        },
        workerRead: async (req: { dispatchId: string }) => ({
          ok: true,
          dispatchId: req.dispatchId,
          workerState: "succeeded",
          dispatchState: "completed",
          activity: "done",
          outcome: "succeeded",
          attention: [],
        }),
        checkMessages: async (req: OrcaCheckMessagesRequest) => {
          events.push(`check:${req.peek ? "peek" : "consume"}:${inbox.length}`);
          if (req.peek) return { ok: true, messages: [...inbox] };
          const taken = inbox.splice(0, inbox.length);
          return { ok: true, deliveryId: "del_1", messages: taken };
        },
        closeTerminal: async (h: string) => ({ ok: true, handle: h }),
      } as unknown as OrcaPort;

      const res = await runWorkerSessionLoop<{ readonly okValue: number }>({
        orca,
        startWorker: async (req) => orca.workerStart(req), keepOpen: false,
        store,
        repoRoot: dir,
        roundDir: join(dir, "round-1"),
        caseId: "plan-retry",
        round: 1,
        headSha: null,
        trigger: "manual",
        ruleIndex: null,
        reason: "retry test",
        pick: { agent: "claude", model: "claude-opus-5-5", effort: "high", family: "claude" },
        cliVersion: "1.10.0",
        promptHash: null,
        startedAt: new Date().toISOString(),
        fromTerminal: "term_coord",
        checkTamper: false,
        timeoutMinutes: 1,
        pollIntervalMs: 5,
        retrySeedPrefix: "plan-retry:1",
        missingConclusionError: (p) => `missing ${p}`,
        invalidJsonError: (msg) => msg,
        renderSpec: (conclusionPath) => `conclusion_path: \`${conclusionPath}\``,
        validateConclusion: (parsed) => {
          events.push("validate");
          return parsed && typeof (parsed as { okValue?: unknown }).okValue === "number"
            ? { ok: true, conclusion: parsed as { okValue: number } }
            : { ok: false, errors: ["missing okValue"] };
        },
        canRetryInvalid: (retryCount) => retryCount < 1,
      });

      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.ownedDispatchIds).toEqual(["ctx_1", "ctx_2"]);
      }
      expect(inbox).toEqual([]);
      const idleIdx = events.indexOf("agent:idle");
      const secondStartIdx = events.indexOf("start:ctx_2:term_worker");
      expect(idleIdx).toBeGreaterThan(-1);
      expect(secondStartIdx).toBeGreaterThan(idleIdx);
      expect(events.filter((e) => e === "check:consume:1")).toHaveLength(2);
      expect(events.indexOf("check:consume:1")).toBeLessThan(events.indexOf("validate"));
    } finally {
      store.close();
    }
  });

  it("oracle question path stops worker and leaves mixed batch with question unread", async () => {
    const repo = makeTempDir("owlgate-oracle-q-");
    execFileSync("git", ["init", "-b", "feat/q"], { cwd: repo });
    execFileSync("git", ["config", "user.name", "Test"], { cwd: repo });
    execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: repo });
    writeFileSync(join(repo, "README.md"), "# hi\n", "utf8");
    execFileSync("git", ["add", "."], { cwd: repo });
    execFileSync("git", ["commit", "-m", "init"], { cwd: repo });

    const planFile = join(repo, "plan.md");
    writeFileSync(planFile, "# Plan\nDetails\n", "utf8");
    const dbPath = join(repo, "owlgate.v1.sqlite");
    const stateDir = join(repo, "state");

    const inbox: OrcaInboxMessage[] = [
      { id: "msg_q1", type: "question", body: "Need clarification", dispatchId: "ctx_q1" },
      { id: "msg_stop_1", type: "escalation", body: "stopped", dispatchId: "ctx_q1" },
    ];
    const stopCalls: string[] = [];
    const consumedIds: string[] = [];

    const fakeOrca: Partial<OrcaPort> = {
      listInstalledAgents: async () => [{ id: "claude", name: "Claude" }],
      listModels: async () => [{ agent: "claude", model: "claude-opus-5-5", family: "claude" }],
      listAgents: async () => [{ agent: "codex", state: "working", paneKey: "c:p" }],
      showTerminal: async (h) => ({ handle: h, paneKey: h === "term_coord" ? "c:p" : "w:p", status: "running" }),
      closeTerminal: async (h) => ({ ok: true, handle: h }),
      workerStart: async (req) => {
        expect(req.keepOpen).toBe(true);
        return {
          status: "ready",
          recoverableStartUnknown: false,
          runId: "run_q1",
          taskId: "task_q1",
          dispatchId: "ctx_q1",
          terminal: "term_q1",
          state: "ready",
          keptOpen: true,
          notes: ["ready"],
        };
      },
      workerRead: async (req) => ({
        ok: true,
        dispatchId: req.dispatchId,
        workerState: "waiting",
        attention: ["input"],
      }),
      readInbox: async () => [...inbox],
      workerStop: async (req) => {
        stopCalls.push(req.dispatchId);
        return { ok: true, dispatchId: req.dispatchId, state: "stopped", processAction: "closed_agent_terminal" };
      },
      checkMessages: async (req) => {
        if (req.peek) return { ok: true, messages: [...inbox] };
        const taken = inbox.splice(0, inbox.length);
        consumedIds.push(...taken.map((m) => m.id));
        return { ok: true, deliveryId: "del_q", messages: taken };
      },
    };

    const res = await dispatchCli(["oracle", "plan", planFile, "--from", "term_coord", "--json"], {
      cwd: repo,
      v1DbPath: dbPath,
      stateDir,
      pollIntervalMs: 5,
      orca: fakeOrca,
      env: { ...process.env, ORCA_TERMINAL_HANDLE: "term_coord" },
    });

    expect(res.exitCode).toBe(3);
    expect(res.output.error?.code).toBe("ORACLE_QUESTION");
    expect(res.output.error?.message).toContain("Need clarification");
    expect(stopCalls).toEqual(["ctx_q1"]);
    expect(consumedIds).toEqual([]);
    expect(inbox.map((m) => m.id)).toEqual(["msg_q1", "msg_stop_1"]);
  });

  it("review timeout and tamper during format retry stop the active retry dispatch and never the initial dispatch", async () => {
    for (const mode of ["timeout", "tamper"] as const) {
      const repo = makeTempDir(`owlgate-review-retry-${mode}-`);
      execFileSync("git", ["init", "-b", "main"], { cwd: repo });
      execFileSync("git", ["config", "user.name", "Test"], { cwd: repo });
      execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: repo });
      writeFileSync(join(repo, "app.ts"), "export const v = 1;\n", "utf8");
      execFileSync("git", ["add", "."], { cwd: repo });
      execFileSync("git", ["commit", "-m", "base"], { cwd: repo });
      execFileSync("git", ["checkout", "-b", "feat/retry-stop"], { cwd: repo });
      writeFileSync(join(repo, "app.ts"), "export const v = 2;\n", "utf8");
      execFileSync("git", ["add", "."], { cwd: repo });
      execFileSync("git", ["commit", "-m", "change"], { cwd: repo });

      const stateDir = makeTempDir(`owlgate-review-state-${mode}-`);
      const dbPath = join(stateDir, "owlgate.v1.sqlite");
      let attempt = 0;
      const stopCalls: string[] = [];

      const fakeOrca: Partial<OrcaPort> = {
        listInstalledAgents: async () => [
          { id: "codex", name: "Codex" },
          { id: "claude", name: "Claude" },
        ],
        listModels: async (agent) =>
          agent === "codex"
            ? [{ agent: "codex", model: "gpt-6.2-astra", family: "openai" }]
            : [{ agent: "claude", model: "claude-opus-5-5", family: "claude" }],
        listAgents: async () => [{ agent: "claude", state: "idle", paneKey: "c:p" }],
        showTerminal: async (h) => ({ handle: h, paneKey: h === "term_coord" ? "c:p" : "w:p", status: "running" }),
        closeTerminal: async (h) => ({ ok: true, handle: h }),
        workerStart: async (req) => {
          attempt += 1;
          const dispatchId = attempt === 1 ? "ctx_initial" : "ctx_retry";
          if (attempt === 1) {
            const specText = readFileSync(req.specPath, "utf8");
            const m = /conclusion_path:\s*`([^`]+)`/.exec(specText);
            if (m?.[1]) writeFileSync(m[1], JSON.stringify({ invalid: true }), "utf8");
          }
          return {
            status: "ready",
            recoverableStartUnknown: false,
            runId: req.runId ?? `run_${mode}`,
            taskId: `task_${attempt}`,
            dispatchId,
            terminal: req.terminal ?? "term_rev",
            state: "ready",
            keptOpen: true,
            notes: ["ready"],
          };
        },
        workerRead: async (req) => {
          if (req.dispatchId === "ctx_initial") {
            return {
              ok: true,
              dispatchId: req.dispatchId,
              workerState: "succeeded",
              dispatchState: "completed",
              activity: "done",
              outcome: "succeeded",
              attention: [],
            };
          }
          if (mode === "tamper") {
            writeFileSync(join(repo, "tamper.txt"), "dirty\n", "utf8");
          } else {
            vi.setSystemTime(Date.now() + 301);
          }
          return {
            ok: true,
            dispatchId: req.dispatchId,
            workerState: "running",
            dispatchState: "active",
            activity: "working",
            outcome: null,
            attention: [],
          };
        },
        workerStop: async (req) => {
          stopCalls.push(req.dispatchId);
          return { ok: true, dispatchId: req.dispatchId, state: "stopped", processAction: "closed_agent_terminal" };
        },
        checkMessages: async () => ({ ok: true, messages: [] }),
      };

      vi.useFakeTimers({ toFake: ["Date"] });
      try {
        const res = await dispatchCli(
          ["review", "--base", "main", "--from", "term_coord", "--timeout", "0.005", "--json"],
          {
            cwd: repo,
            v1DbPath: dbPath,
            stateDir,
            pollIntervalMs: 5,
            orca: fakeOrca,
            env: { ...process.env, ORCA_TERMINAL_HANDLE: "term_coord" },
          },
        );

        expect(attempt).toBe(2);
        expect(res.exitCode).toBe(mode === "tamper" ? 5 : 10);
        expect(res.output.error?.code).toBe(mode === "tamper" ? "WORKTREE_TAMPERED" : "REVIEW_TIMEOUT");
        expect(stopCalls).toEqual(["ctx_retry"]);
      } finally {
        vi.useRealTimers();
      }
    }
  });

  it("property: interrupted rounds preserve prior review/plan blockers and mark round-1 crashes as error without leaking owners", () => {
    const dir = makeTempDir("owlgate-prop-recover-");
    const dbPath = join(dir, "prop-recover.sqlite");
    const isDeadPid = (pid: number): boolean => {
      try {
        process.kill(pid, 0);
        return false;
      } catch (err) {
        return (err as NodeJS.ErrnoException).code === "ESRCH";
      }
    };
    const spawnDeadPid = (): number => {
      for (let i = 0; i < 5; i += 1) {
        const child = spawnSync(process.execPath, ["-e", "process.exit(0)"]);
        if (typeof child.pid === "number" && child.pid > 0 && isDeadPid(child.pid)) return child.pid;
      }
      throw new Error("Could not obtain an exited child PID throwing ESRCH");
    };
    const HIGH_UNREACHABLE_PIDS = [2_147_483_644, 1_073_741_820, 999_999_996, 4_194_300] as const;
    const resolveDeadPid = (): number => {
      for (const candidate of HIGH_UNREACHABLE_PIDS) {
        if (isDeadPid(candidate)) return candidate;
      }
      return spawnDeadPid();
    };
    let deadPid = resolveDeadPid();
    let runSeq = 0;

    fc.assert(
      fc.property(
        fc.constantFrom(
          { role: "reviewer" as const, kind: "review" as const, blockingStatus: "block" as const },
          { role: "oracle" as const, kind: "plan" as const, blockingStatus: "revise" as const },
        ),
        fc.integer({ min: 1, max: 4 }),
        fc.constantFrom("blocking" as const, "error" as const),
        fc.constantFrom("owner_close" as const, "dead_pid_recover" as const),
        fc.integer({ min: 1, max: 3 }),
        fc.boolean(),
        (spec, interruptedRound, priorMode, crashMode, openBlockerCount, insertPendingRoundRow) => {
          runSeq += 1;
          const caseId = `${spec.kind}-prop-${runSeq}`;
          const priorSha = `sha-prior-${runSeq}`;
          const runningTs = new Date(Date.UTC(2026, 11, 12, 0, 0, runSeq)).toISOString();
          const priorTs = new Date(Date.UTC(2026, 11, 11, 0, 0, runSeq)).toISOString();
          const priorStatus = priorMode === "blocking" ? spec.blockingStatus : "error";

          const ownerStore = new SqliteV1Store(dbPath);
          try {
            if (interruptedRound >= 2) {
              ownerStore.upsertCase(
                makeCaseRecord({
                  caseId,
                  role: spec.role,
                  kind: spec.kind,
                  repo: "owner/demo",
                  branch: "feat/prop",
                  worktreePath: dir,
                  round: interruptedRound - 1,
                  status: priorStatus,
                  lastReviewedSha: priorSha,
                  updatedAt: priorTs,
                }),
              );
              for (let fIdx = 1; fIdx <= openBlockerCount; fIdx += 1) {
                ownerStore.upsertFinding({
                  caseId,
                  findingId: `B${fIdx}`,
                  firstRound: 1,
                  lastRound: interruptedRound - 1,
                  severity: "blocker",
                  file: `src/f${fIdx}.ts`,
                  line: fIdx * 10,
                  claim: `Blocker ${fIdx}`,
                  acceptanceCriteria: `Fix B${fIdx}`,
                  status: "open",
                  dispute: null,
                  rulingReason: null,
                });
              }
            }

            const runningRecord = makeCaseRecord({
              caseId,
              role: spec.role,
              kind: spec.kind,
              repo: "owner/demo",
              branch: "feat/prop",
              worktreePath: dir,
              round: interruptedRound,
              status: "running",
              lastReviewedSha: interruptedRound >= 2 ? priorSha : null,
              updatedAt: runningTs,
            });
            ownerStore.beginRunningCase(runningRecord);
            if (insertPendingRoundRow) {
              ownerStore.upsertRound(
                makeRoundRecord({
                  caseId,
                  round: interruptedRound,
                  startedAt: runningTs,
                  trigger: "manual",
                  reason: "prop-dispatch",
                }),
              );
            }

            if (crashMode === "dead_pid_recover") {
              if (!isDeadPid(deadPid)) deadPid = resolveDeadPid();
              const ownerKey = `round-owner:${caseId}`;
              const rawOwner = ownerStore.getSetting(ownerKey);
              expect(rawOwner).toBeTruthy();
              const parsedOwner = JSON.parse(rawOwner!) as Record<string, unknown>;
              ownerStore.setSetting(ownerKey, JSON.stringify({ ...parsedOwner, host: hostname(), pid: deadPid }));
            }
          } finally {
            ownerStore.close();
          }

          const verifier = new SqliteV1Store(dbPath);
          try {
            if (crashMode === "dead_pid_recover") {
              verifier.recoverInterruptedCases();
            }
            const recovered = verifier.getCase(caseId);
            expect(recovered).not.toBeNull();
            expect(recovered!.status).not.toBe("pass");
            expect(recovered!.status).not.toBe("approve");
            expect(recovered!.status).not.toBe("running");

            if (interruptedRound >= 2 && priorMode === "blocking") {
              expect(recovered!.status).toBe(spec.blockingStatus);
              expect(recovered!.round).toBe(interruptedRound - 1);
              expect(recovered!.lastReviewedSha).toBe(priorSha);
              const openFindings = verifier.listFindings(caseId, "open");
              expect(openFindings).toHaveLength(openBlockerCount);
            } else {
              expect(recovered!.status).toBe("error");
              expect(recovered!.round).toBe(interruptedRound);
            }

            if (insertPendingRoundRow) {
              const roundRow = verifier.getRound(caseId, interruptedRound);
              expect(roundRow?.endedAt).toBeTruthy();
              expect(roundRow?.reason).toContain("[coordinator interrupted]");
            }
            expect(verifier.getSetting(`round-owner:${caseId}`)).toBeNull();
          } finally {
            verifier.close();
          }
        },
      ),
      { numRuns: 40 },
    );
  });

  it("property: pollWorkerUntilDone, watchCompletion, and drainOwnedRunInbox isolate premature states, questions, and foreign dispatches", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(
          fc.constantFrom("working" as const, "done_lost_dispatched" as const, "foreign_question" as const),
          { minLength: 1, maxLength: 4 },
        ),
        fc.constantFrom("settled" as const, "own_question" as const),
        fc.array(
          fc.record({
            id: fc.uuid(),
            type: fc.constantFrom("worker_done" as const, "question" as const, "escalation" as const),
            dispatchId: fc.constantFrom("ctx_own_1", "ctx_own_2", "ctx_foreign"),
            delivered: fc.boolean(),
          }),
          { minLength: 1, maxLength: 5 },
        ),
        async (preSteps, terminalOutcome, inboxSpec) => {
          let readIdx = 0;
          const totalPre = preSteps.length;
          const pollOrca = {
            workerRead: async () => {
              const step = preSteps[readIdx];
              readIdx += 1;
              if (step === "working") {
                return {
                  ok: true,
                  dispatchId: "ctx_own_1",
                  attention: [],
                  activity: "working",
                  workerState: "running",
                  dispatchState: "active",
                  outcome: null,
                };
              }
              if (step === "done_lost_dispatched") {
                return {
                  ok: true,
                  dispatchId: "ctx_own_1",
                  attention: [],
                  activity: "done",
                  workerState: "lost",
                  dispatchState: "dispatched",
                  outcome: "in_progress",
                };
              }
              if (step === "foreign_question") {
                return {
                  ok: true,
                  dispatchId: "ctx_own_1",
                  attention: ["input"],
                  activity: "working",
                  workerState: "running",
                  dispatchState: "dispatched",
                  outcome: null,
                };
              }
              if (terminalOutcome === "own_question") {
                return {
                  ok: true,
                  dispatchId: "ctx_own_1",
                  attention: ["input"],
                  activity: "working",
                  workerState: "running",
                  dispatchState: "dispatched",
                  outcome: null,
                };
              }
              return {
                ok: true,
                dispatchId: "ctx_own_1",
                attention: [],
                activity: "done",
                workerState: "succeeded",
                dispatchState: "completed",
                outcome: "succeeded",
              };
            },
            readInbox: async () =>
              readIdx <= totalPre
                ? [{ id: "q_foreign", type: "question", dispatchId: "ctx_foreign", body: "foreign?" }]
                : [{ id: "q_own", type: "question", dispatchId: "ctx_own_1", body: "need clarification" }],
          } as unknown as OrcaPort;

          const pollRes = await pollWorkerUntilDone({
            orca: pollOrca,
            repoRoot: ".",
            dispatchId: "ctx_own_1",
            runId: "run_prop",
            headSha: "",
            checkTamper: false,
            timeoutMs: 500,
            pollIntervalMs: 1,
          });
          expect(readIdx).toBe(totalPre + 1);
          if (terminalOutcome === "own_question") {
            expect(pollRes.kind).toBe("question");
            expect(pollRes.questionBody).toBe("need clarification");
          } else {
            expect(pollRes.kind).toBe("settled");
          }

          const ownedSet = new Set(["ctx_own_1", "ctx_own_2"]);
          const messages: OrcaInboxMessage[] = inboxSpec.map((item, idx) => ({
            id: `${item.id}_${idx}`,
            type: item.type,
            dispatchId: item.dispatchId,
            body: "msg",
            deliveredAt: item.delivered ? "2026-12-12T01:00:00Z" : null,
          }));
          let consumeCalls = 0;
          const inboxOrca = {
            checkMessages: async (req: OrcaCheckMessagesRequest) => {
              if (!req.peek) consumeCalls += 1;
              if (req.waitForDone && !req.waitForDone.anyType) {
                return { ok: true, messages: messages.filter((m) => m.type === "worker_done") };
              }
              return { ok: true, messages: consumeCalls > 0 && req.peek ? [] : messages };
            },
            readInbox: async () => messages,
          } as unknown as OrcaPort;

          const allOwnedDrains = messages.every(
            (m) => m.type !== "question" && ownedSet.has(m.dispatchId ?? "") && m.deliveredAt === null,
          );
          const allOwnedWorkerDone =
            messages.some((m) => m.type === "worker_done") &&
            messages.filter((m) => m.type === "worker_done").every((m) => ownedSet.has(m.dispatchId ?? "")) &&
            allOwnedDrains;

          await watchCompletion(inboxOrca, "run_prop", "term_coord", ownedSet, new AbortController().signal, 20);
          if (allOwnedWorkerDone) {
            expect(consumeCalls).toBe(1);
          } else {
            expect(consumeCalls).toBe(0);
            const drained = await drainOwnedRunInbox(inboxOrca, {
              runId: "run_prop",
              fromTerminal: "term_coord",
              ownedDispatchIds: ownedSet,
            });
            if (allOwnedDrains) {
              expect(consumeCalls).toBe(1);
              expect(drained).toBe(messages.length);
            } else {
              expect(consumeCalls).toBe(0);
              expect(drained).toBe(0);
            }
          }
        },
      ),
      { numRuns: 40 },
    );
  });

  it("property: teardownAndDrainWorker stops only active unsettled dispatch and never closes orca_session_id handles", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 1, max: 4 }),
        fc.boolean(),
        fc.boolean(),
        fc.constantFrom("closed_agent_terminal" as const, "none" as const),
        fc.constantFrom("released" as const, "none" as const),
        async (attemptCount, settled, useSessionHandle, stopProcessAction, releaseState) => {
          const dispatchIds = Array.from({ length: attemptCount }, (_, idx) => `ctx_attempt_${idx + 1}`);
          const activeDispatchId = dispatchIds[dispatchIds.length - 1]!;
          const terminalHandle = useSessionHandle ? "orca_session_id:sess_chat_prop" : "term_pty_prop";
          const stoppedIds: string[] = [];
          const releasedIds: string[] = [];
          const closedTerminals: string[] = [];
          let drained = false;

          const orca = {
            workerStop: async (req: OrcaWorkerStopRequest) => {
              stoppedIds.push(req.dispatchId);
              return { ok: true, dispatchId: req.dispatchId, state: "stopped", processAction: stopProcessAction };
            },
            workerRelease: async (req: OrcaWorkerReleaseRequest) => {
              releasedIds.push(req.dispatchId);
              return releaseState === "released"
                ? { ok: true, dispatchId: req.dispatchId, state: "released" }
                : { ok: false, dispatchId: req.dispatchId };
            },
            closeTerminal: async (handle: string) => {
              closedTerminals.push(handle);
            },
            checkMessages: async (req: OrcaCheckMessagesRequest) => {
              if (!req.peek) drained = true;
              const msg: OrcaInboxMessage = {
                id: "m_late",
                type: "worker_done",
                dispatchId: activeDispatchId,
                body: "late",
                deliveredAt: null,
              };
              return { ok: true, messages: drained && req.peek ? [] : [msg] };
            },
            readInbox: async () => [
              { id: "m_late", type: "worker_done", dispatchId: activeDispatchId, body: "late", deliveredAt: null },
            ],
          } as unknown as OrcaPort;

          await teardownAndDrainWorker(orca, {
            dispatchIds,
            activeDispatchId,
            terminalHandle,
            settled,
            runId: "run_td",
            fromTerminal: "term_coord",
            ownedDispatchIds: dispatchIds,
            pollIntervalMs: 1,
          });

          if (useSessionHandle) {
            expect(closedTerminals).toEqual([]);
          }
          if (settled) {
            expect(stoppedIds).toEqual([]);
            expect(drained).toBe(false);
            if (releaseState === "released") {
              expect(releasedIds).toEqual(dispatchIds);
              expect(closedTerminals).toEqual([]);
            } else if (!useSessionHandle) {
              expect(closedTerminals).toEqual([terminalHandle]);
            }
          } else {
            expect(stoppedIds).toEqual([activeDispatchId]);
            expect(drained).toBe(true);
            if (stopProcessAction === "closed_agent_terminal") {
              expect(closedTerminals).toEqual([]);
            } else if (!useSessionHandle) {
              expect(closedTerminals).toEqual([terminalHandle]);
            }
          }
        },
      ),
      { numRuns: 40 },
    );
  });
});
