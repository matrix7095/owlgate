import { gzipSync } from "node:zlib";
import { afterEach, describe, expect, it, vi } from "vitest";
import { encodePanelStatusFrame } from "../../src/apps/cli/panel-status.js";
import { activateSyncTerminals } from "../../src/apps/plugin/hosts/lifetime.js";
import { clearOrcaEnvCaches, clearSyncTerminals } from "../../src/apps/plugin/hosts/connections.js";
import { PLUGIN_VERSION } from "../../src/apps/plugin/plugin-version.js";
import { runCliOnPairedEnv } from "../../src/apps/plugin/hosts/run-cli.js";
import { type RemoteExecDiag, type RunOrcaJsonFn } from "../../src/apps/plugin/hosts/types.js";
import { runOrca } from "../../src/adapters/orca-cli/async.js";
import { isExecTimeoutError } from "../../src/adapters/orca-cli/failure.js";
import type { V1PanelSnapshot } from "../../src/apps/plugin/views/snapshot.js";
import { PANEL_STATUS_ARGS, STATUS_FRAME_LIMIT, STATUS_SESSION_FLAG } from "../../src/kernel/panel-status.js";
import { COMPACT_MAX_PIPELINES_BYTES, compactWorktreePipelines } from "../../src/kernel/pipeline/compact.js";
import type { FindingView, PipelineStepView, WorktreePipelineView } from "../../src/kernel/pipeline/types.js";
import { loadPanelCheckScenarios, mountPanel } from "./helpers/panel-harness.js";

function makeStep(caseId: string, round: number, findingIds: readonly string[], verdict: PipelineStepView["verdict"] = "pass"): PipelineStepView {
  return {
    key: `${caseId}#${round}`,
    caseId,
    role: "reviewer",
    kind: "review",
    label: `Review R${round}`,
    round,
    agent: "codex",
    model: "gpt-6.3-astra",
    effort: "high",
    family: "openai",
    startedAt: "2026-12-15T01:00:00.000Z",
    endedAt: "2026-12-15T01:01:00.000Z",
    durationMs: 60_000,
    tokens: 12_000,
    verdict,
    conclusion: verdict.toUpperCase(),
    summary: `Summary for ${caseId} round ${round}: ${"details ".repeat(45)}`,
    trigger: { kind: "manual", ruleIndex: 1, reason: `Trigger reason ${caseId}: ${"context ".repeat(40)}`, headSha: "a".repeat(40) },
    raised: [...findingIds],
    resolved: [],
    sessionId: `sess-${caseId}-${round}`,
    terminalHandle: `term-${caseId}-${round}`,
    sessionAlive: verdict === "running",
  };
}

function makeFinding(caseId: string, id: string, severity: FindingView["severity"], status: FindingView["status"], salt: number): FindingView {
  const pad = (tag: string) => `${tag}-${caseId}-${id}-${salt}-${"x".repeat(320)}`;
  return {
    caseId,
    id,
    severity,
    claim: pad("claim"),
    file: `src/module-${salt % 7}/file-${id}.ts`,
    line: 42 + salt,
    acceptanceCriteria: pad("ac"),
    evidence: pad("ev"),
    repro: pad("rp"),
    status,
    firstRound: 1,
    lastRound: 1,
    dispute: null,
    rulingReason: null,
  };
}

function makeVerbosePipeline(idx: number, state: WorktreePipelineView["state"], worktreePath: string): WorktreePipelineView {
  const steps: PipelineStepView[] = [];
  const findings: FindingView[] = [];
  for (let s = 1; s <= 10; s += 1) {
    const caseId = `rev-${idx}-${s}`;
    const f1 = `F${s}A`;
    const f2 = `F${s}B`;
    steps.push(makeStep(caseId, s, [f1, f2], state === "running" && s === 1 ? "running" : state === "blocked" && s === 1 ? "block" : "pass"));
    findings.push(
      makeFinding(caseId, f1, state === "blocked" ? "blocker" : "major", state === "pass" ? "open" : "open", idx * 100 + s),
      makeFinding(caseId, f2, "blocker", "resolved", idx * 100 + s + 50),
    );
  }
  return {
    worktreePath,
    repo: "matrix7095/owlgate",
    branch: `feat/wt-${idx}`,
    updatedAt: `2026-12-15T01:${String(idx).padStart(2, "0")}:00.000Z`,
    state,
    totals: { durationMs: 600_000, tokens: 120_000, findings: findings.length, resolved: 10, open: 10 },
    steps,
    findings,
  };
}

function makeOkB64(nonce: string, data: Record<string, unknown>, command = "status"): string[] {
  const payload = JSON.stringify({ schema_version: 1, protocol_version: 1, ok: true, command, data });
  return [`@@OG-BEGIN-GZB64:${nonce}`, gzipSync(payload).toString("base64"), `@@OG-END:${nonce} 0`];
}

function extractNonce(text: string): string {
  return /-END:([0-9a-f]+)/.exec(text)?.[1] ?? "";
}

afterEach(async () => {
  vi.useRealTimers();
  clearOrcaEnvCaches();
  activateSyncTerminals();
  await clearSyncTerminals({ close: false });
});

describe("paired status payload budget, transport deadlines, and cache recovery", () => {
  it("keeps oversized compact pipelines within byte budget while preserving active and urgent detail and totals", () => {
    const activePath = "/home/user/orca/workspaces/owlgate/active-wt";
    const pipelines: WorktreePipelineView[] = [
      makeVerbosePipeline(0, "blocked", activePath),
      makeVerbosePipeline(1, "running", "/home/user/orca/workspaces/owlgate/running-wt"),
      ...Array.from({ length: 18 }, (_, i) => makeVerbosePipeline(i + 2, "pass", `/home/user/orca/workspaces/owlgate/pass-${i}`)),
    ];
    const unbudgeted = compactWorktreePipelines(pipelines, { activeRepoRoot: activePath, maxJsonBytes: 0 });
    expect(Buffer.byteLength(JSON.stringify(unbudgeted), "utf8")).toBeGreaterThan(COMPACT_MAX_PIPELINES_BYTES);

    const budgeted = compactWorktreePipelines(pipelines, { activeRepoRoot: activePath });
    const budgetedBytes = Buffer.byteLength(JSON.stringify(budgeted), "utf8");
    expect(budgetedBytes).toBeLessThanOrEqual(COMPACT_MAX_PIPELINES_BYTES);

    const activeOut = budgeted.find((p) => p.worktreePath === activePath)!;
    const runningOut = budgeted.find((p) => p.state === "running")!;
    expect(activeOut.steps).toHaveLength(10);
    expect(activeOut.findings).toHaveLength(20);
    expect(activeOut.findings[0]?.evidence).toBeTruthy();
    expect(activeOut.findings[0]?.acceptanceCriteria).toBeTruthy();
    expect(runningOut.steps).toHaveLength(10);
    expect(runningOut.findings[0]?.evidence).toBeTruthy();

    const passOut = budgeted.find((p) => p.state === "pass")!;
    expect(passOut.totals.blockers).toBe(10);
    expect(passOut.totals.blockersResolved).toBe(10);
    expect(passOut.totals.blockersOpen).toBe(0);
    expect(passOut.totals.advisories).toBe(10);

    const envelope = JSON.stringify({ schema_version: 1, protocol_version: 1, ok: true, command: "status", data: { cliVersion: PLUGIN_VERSION, pipelines: budgeted } });
    const frame = encodePanelStatusFrame(envelope, "0123456789abcdef", 0);
    expect(frame).not.toBeNull();
    const frameLines = frame!.trim().split("\n").slice(1, -1);
    expect(frameLines.join("").length).toBeLessThanOrEqual(STATUS_FRAME_LIMIT);
    expect(Math.max(...frameLines.map((l) => l.length))).toBeLessThanOrEqual(100);
  });

  it("trims completed linked siblings sharing the primary root before urgent worktrees and applies last-resort active trim", () => {
    const linkedPipes: WorktreePipelineView[] = Array.from({ length: 7 }, (_, i) => ({
      ...makeVerbosePipeline(i, i === 6 ? "blocked" : "pass", i === 0 ? "/primary" : `/wt/${i}`),
      repo: i === 6 ? "/other" : "/primary",
    }));
    const linkedOut = compactWorktreePipelines(linkedPipes, { activeRepoRoot: "/primary" });
    expect(Buffer.byteLength(JSON.stringify(linkedOut), "utf8")).toBeLessThanOrEqual(COMPACT_MAX_PIPELINES_BYTES);
    expect(linkedOut[0]?.findings).toHaveLength(20);
    expect(linkedOut[0]?.steps).toHaveLength(10);
    expect(linkedOut[6]?.findings).toHaveLength(20);
    expect(linkedOut[6]?.steps).toHaveLength(10);
    expect(linkedOut[6]?.findings[0]?.evidence).toBeTruthy();
    expect(linkedOut[1]?.totals.blockers).toBe(10);
    expect(linkedOut[1]?.totals.blockersResolved).toBe(10);
    expect(linkedOut[1]?.totals.advisories).toBe(10);

    const smallActive = makeVerbosePipeline(0, "blocked", "/solo");
    const smallWithinBudget = compactWorktreePipelines([smallActive], { activeRepoRoot: "/solo" });
    expect(smallWithinBudget).toEqual(compactWorktreePipelines([smallActive], { activeRepoRoot: "/solo", maxJsonBytes: 0 }));

    const hugeFindings: FindingView[] = Array.from({ length: 120 }, (_, i) =>
      makeFinding("rev-huge", `F${i}`, i % 3 === 0 ? "blocker" : "major", i % 2 === 0 ? "open" : "resolved", i + 1),
    );
    const hugeSteps: PipelineStepView[] = Array.from({ length: 12 }, (_, i) =>
      makeStep("rev-huge", i + 1, hugeFindings.slice(i * 10, (i + 1) * 10).map((f) => f.id), i === 0 ? "block" : "pass"),
    );
    const oversizedActive: WorktreePipelineView = {
      worktreePath: "/solo",
      repo: "/solo",
      branch: "feat/huge",
      updatedAt: "2026-12-15T01:00:00.000Z",
      state: "blocked",
      totals: { durationMs: 600_000, tokens: 120_000, findings: hugeFindings.length, resolved: 60, open: 60 },
      steps: hugeSteps,
      findings: hugeFindings,
    };
    const defaultBudgetOut = compactWorktreePipelines([oversizedActive], { activeRepoRoot: "/solo" });
    expect(Buffer.byteLength(JSON.stringify(defaultBudgetOut), "utf8")).toBeLessThanOrEqual(COMPACT_MAX_PIPELINES_BYTES);
    expect(defaultBudgetOut[0]?.totals.blockers).toBe(40);
    expect(defaultBudgetOut[0]?.totals.blockersOpen).toBe(20);
    expect(defaultBudgetOut[0]?.totals.blockersResolved).toBe(20);
    expect(defaultBudgetOut[0]?.totals.advisories).toBe(80);

    for (const tightBudget of [90_000, 45_000]) {
      const tightOut = compactWorktreePipelines([oversizedActive], { activeRepoRoot: "/solo", maxJsonBytes: tightBudget });
      expect(Buffer.byteLength(JSON.stringify(tightOut), "utf8")).toBeLessThanOrEqual(tightBudget);
      expect(tightOut[0]?.totals.blockers).toBe(40);
      expect(tightOut[0]?.totals.blockersOpen).toBe(20);
      expect(tightOut[0]?.totals.blockersResolved).toBe(20);
      expect(tightOut[0]?.totals.advisories).toBe(80);
    }

    const windowsShortPathUrgent: WorktreePipelineView = {
      worktreePath: "C:\\Users\\RUNNER~1\\AppData\\Local\\Temp\\owlgate-forward-abc123\\repo",
      repo: "x",
      branch: "main",
      updatedAt: "2026-12-15T01:00:00.000Z",
      state: "blocked",
      totals: { durationMs: 0, tokens: 0, findings: 500, resolved: 0, open: 500 },
      steps: [],
      findings: Array.from({ length: 500 }, (_, i) => ({
        caseId: "test",
        id: String(i),
        severity: "major",
        claim: "A".repeat(320),
        file: null,
        line: null,
        acceptanceCriteria: null,
        evidence: null,
        repro: null,
        status: "open",
        firstRound: 1,
        lastRound: 1,
        dispute: null,
        rulingReason: null,
      })),
    };
    const urgentOut = compactWorktreePipelines([windowsShortPathUrgent], {
      activeRepoRoot: "C:/Users/runneradmin/AppData/Local/Temp/owlgate-forward-abc123/repo",
    });
    const urgentBytes = Buffer.byteLength(JSON.stringify(urgentOut), "utf8");
    expect(urgentBytes).toBeLessThanOrEqual(COMPACT_MAX_PIPELINES_BYTES);
    expect(urgentBytes).toBeGreaterThan(100_000);
    expect(urgentOut[0]?.findings).toHaveLength(500);
  });

  it("stops within budget on chunk slice timeout without cold-terminal cleanup or full retry", async () => {
    vi.useFakeTimers();
    const env = "ChunkTimeoutEnv";
    let createCalls = 0;
    let sendCalls = 0;
    let cursor = 0;
    let lastSent = "";
    const diags: RemoteExecDiag[] = [];

    const runJson: RunOrcaJsonFn = async (_bin, args) => {
      if (args[0] === "worktree" && args[1] === "list") {
        return { ok: true, result: { worktrees: [{ id: "wt-1", path: "/repo" }] } };
      }
      if (args[0] === "terminal" && args[1] === "create") {
        createCalls += 1;
        lastSent = args[args.indexOf("--command") + 1] ?? "";
        return { ok: true, result: { terminal: { handle: `t-${createCalls}` } } };
      }
      if (args[0] === "terminal" && args[1] === "send") {
        sendCalls += 1;
        lastSent = args[args.indexOf("--text") + 1] ?? "";
        return { ok: true };
      }
      if (args[0] === "terminal" && args[1] === "read") {
        const nonce = extractNonce(lastSent);
        if (lastSent.includes("version")) {
          cursor += 3;
          return { ok: true, result: { terminal: { tail: makeOkB64(nonce, { version: PLUGIN_VERSION }, "version"), nextCursor: cursor, latestCursor: cursor } } };
        }
        if (lastSent.includes("og-c-0123456789abcdef.b64")) {
          // Simulate hung slice read: never emits @@OG-END
          return { ok: true, result: { terminal: { tail: [], nextCursor: cursor, latestCursor: cursor } } };
        }
        cursor += 2;
        return {
          ok: true,
          result: { terminal: { tail: [`@@OG-CHUNKED:${nonce} 123000 0 gzb64 0123456789abcdef`, `@@OG-END:${nonce} 0`], nextCursor: cursor, latestCursor: cursor } },
        };
      }
      return { ok: true };
    };

    // Warm the reusable sync terminal first
    const warm = await runCliOnPairedEnv(env, ["version"], { runJson, pollIntervalMs: 10, sweepOrphans: false });
    expect(warm.ok).toBe(true);
    expect(createCalls).toBe(1);

    const statusPromise = runCliOnPairedEnv(env, ["status", "--all"], {
      runJson,
      timeoutMs: 600,
      pollIntervalMs: 50,
      sweepOrphans: false,
      onExecDiag: (d) => diags.push(d),
    });
    await vi.advanceTimersByTimeAsync(2_000);
    const res = await statusPromise;

    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/timed out/i);
    // Must not open a brand-new terminal for cleanup or blind retry after slice timeout
    expect(createCalls).toBe(1);
    expect(sendCalls).toBe(2); // 1 for status manifest + 1 for slice 0 (no cleanup send, no retry)
    expect(diags.at(-1)?.ok).toBe(false);
    expect(diags.at(-1)?.totalMs).toBeLessThanOrEqual(1_400);
  });

  it("preserves single wedged-terminal recovery within overall deadline and fails fast if retry also stalls", async () => {
    vi.useFakeTimers();
    const env = "WedgedSendEnv";
    let createCalls = 0;
    let cursor = 0;
    let lastCmd = "";
    let stallCreate = false;
    let stallSend = false;

    const runJson: RunOrcaJsonFn = async (_bin, args) => {
      if (args[0] === "worktree" && args[1] === "list") {
        return { ok: true, result: { worktrees: [{ id: "wt-1", path: "/repo" }] } };
      }
      if (args[0] === "terminal" && args[1] === "create") {
        createCalls += 1;
        lastCmd = args[args.indexOf("--command") + 1] ?? "";
        return { ok: true, result: { terminal: { handle: `t-${createCalls}` } } };
      }
      if (args[0] === "terminal" && args[1] === "send") {
        lastCmd = args[args.indexOf("--text") + 1] ?? "";
        return { ok: true };
      }
      if (args[0] === "terminal" && args[1] === "read") {
        const isSendMode = stallSend && createCalls === 1;
        if (isSendMode || stallCreate) {
          return { ok: true, result: { terminal: { tail: [], nextCursor: cursor, latestCursor: cursor } } };
        }
        const nonce = extractNonce(lastCmd);
        cursor += 3;
        return { ok: true, result: { terminal: { tail: makeOkB64(nonce, { version: PLUGIN_VERSION }, "version"), nextCursor: cursor, latestCursor: cursor } } };
      }
      return { ok: true };
    };

    expect((await runCliOnPairedEnv(env, ["version"], { runJson, pollIntervalMs: 10, sweepOrphans: false })).ok).toBe(true);
    expect(createCalls).toBe(1);

    // 1. Reused terminal wedges on send, fresh recreate succeeds within remaining budget
    stallSend = true;
    const recoverP = runCliOnPairedEnv(env, ["version"], { runJson, timeoutMs: 500, pollIntervalMs: 50, sweepOrphans: false });
    await vi.advanceTimersByTimeAsync(1_200);
    const recovered = await recoverP;
    expect(recovered.ok).toBe(true);
    expect(createCalls).toBe(2);

    // 2. Both send and recreate stall -> terminates cleanly at overall deadline
    stallCreate = true;
    const diags: RemoteExecDiag[] = [];
    const stallP = runCliOnPairedEnv(env, ["version"], { runJson, timeoutMs: 500, pollIntervalMs: 50, sweepOrphans: false, onExecDiag: (d) => diags.push(d) });
    await vi.advanceTimersByTimeAsync(2_000);
    const stalled = await stallP;
    expect(stalled.ok).toBe(false);
    expect(stalled.error).toMatch(/timed out/i);
    expect(diags.at(-1)?.totalMs).toBeLessThanOrEqual(1_200);
  });

  it("fails fast when overall deadline expires while waiting in envCommandQueues", async () => {
    vi.useFakeTimers();
    const env = "QueueBudgetEnv";
    let releaseFirst!: () => void;
    const firstBlocked = new Promise<void>((r) => { releaseFirst = r; });
    const diags: RemoteExecDiag[] = [];

    let lastCmd = "";
    const runJson: RunOrcaJsonFn = async (_bin, args) => {
      if (args[0] === "worktree" && args[1] === "list") return { ok: true, result: { worktrees: [{ id: "wt-1", path: "/repo" }] } };
      if (args[0] === "terminal" && args[1] === "create") {
        lastCmd = args[args.indexOf("--command") + 1] ?? "";
        await firstBlocked;
        return { ok: true, result: { terminal: { handle: "t-1" } } };
      }
      if (args[0] === "terminal" && args[1] === "read") {
        return { ok: true, result: { terminal: { tail: makeOkB64(extractNonce(lastCmd), { paused: true }, "pause"), nextCursor: 3, latestCursor: 3 } } };
      }
      return { ok: true };
    };

    const p1 = runCliOnPairedEnv(env, ["pause"], { runJson, timeoutMs: 5_000, pollIntervalMs: 10, sweepOrphans: false });
    const p2 = runCliOnPairedEnv(env, ["version"], { runJson, timeoutMs: 400, pollIntervalMs: 10, sweepOrphans: false, onExecDiag: (d) => diags.push(d) });
    await vi.advanceTimersByTimeAsync(1_000);
    releaseFirst();
    await vi.advanceTimersByTimeAsync(200);
    const r2 = await p2;
    await p1;

    expect(r2.ok).toBe(false);
    expect(r2.error).toMatch(/timed out waiting in queue/i);
    expect(diags.at(-1)?.spawns).toBe(0);
    expect(diags.at(-1)?.queueMs).toBeGreaterThanOrEqual(900);
  });

  it("counts failed status-session spawns and applies 5-minute backoff after exit 97 oversize", async () => {
    vi.useFakeTimers();
    const env = "OversizeBackoffEnv";
    let sessionAttempts = 0;
    let cursor = 0;
    let lastCmd = "";
    const diags: RemoteExecDiag[] = [];

    const runJson: RunOrcaJsonFn = async (_bin, args) => {
      if (args[0] === "worktree" && args[1] === "list") return { ok: true, result: { worktrees: [{ id: "wt-1", path: "/repo" }] } };
      if (args[0] === "terminal" && args[1] === "create") {
        lastCmd = args[args.indexOf("--command") + 1] ?? "";
        if (lastCmd.includes(STATUS_SESSION_FLAG)) sessionAttempts += 1;
        return { ok: true, result: { terminal: { handle: `t-${Math.random()}` } } };
      }
      if (args[0] === "terminal" && args[1] === "send") {
        lastCmd = args[args.indexOf("--text") + 1] ?? "";
        return { ok: true };
      }
      if (args[0] === "terminal" && args[1] === "read") {
        if (lastCmd.includes(STATUS_SESSION_FLAG)) {
          const nonce = lastCmd.split(`${STATUS_SESSION_FLAG} `)[1]!.split(" ")[0]!;
          cursor += 1;
          return { ok: true, result: { terminal: { tail: [`@@OG-END:${nonce} 97`], nextCursor: cursor, latestCursor: cursor } } };
        }
        const nonce = extractNonce(lastCmd);
        cursor += 3;
        return {
          ok: true,
          result: { terminal: { tail: makeOkB64(nonce, { cliVersion: PLUGIN_VERSION, panelStatusSession: 1, pipelines: [] }), nextCursor: cursor, latestCursor: cursor } },
        };
      }
      return { ok: true };
    };

    const statusArgs = [...PANEL_STATUS_ARGS, "--repo-root", "/repo"];
    // 1st call discovers panelStatusSession capability
    expect((await runCliOnPairedEnv(env, statusArgs, { runJson, pollIntervalMs: 0, sweepOrphans: false, onExecDiag: (d) => diags.push(d) })).ok).toBe(true);
    expect(sessionAttempts).toBe(0);

    // 2nd call probes status session -> gets exit 97 -> falls back to status --all and includes failed session spawns
    expect((await runCliOnPairedEnv(env, statusArgs, { runJson, pollIntervalMs: 0, sweepOrphans: false, onExecDiag: (d) => diags.push(d) })).ok).toBe(true);
    expect(sessionAttempts).toBe(1);
    expect(diags.at(-1)?.command).toBe("status --all");
    expect(diags.at(-1)?.spawns).toBeGreaterThanOrEqual(4); // failed session spawns + fallback spawns

    // 65s later (past old 60s backoff) -> still backed off for 5m, no new session probe
    await vi.advanceTimersByTimeAsync(65_000);
    expect((await runCliOnPairedEnv(env, statusArgs, { runJson, pollIntervalMs: 0, sweepOrphans: false, onExecDiag: (d) => diags.push(d) })).ok).toBe(true);
    expect(sessionAttempts).toBe(1);

    // After 5m total -> session is probed again
    await vi.advanceTimersByTimeAsync(4 * 60_000 + 5_000);
    expect((await runCliOnPairedEnv(env, statusArgs, { runJson, pollIntervalMs: 0, sweepOrphans: false, onExecDiag: (d) => diags.push(d) })).ok).toBe(true);
    expect(sessionAttempts).toBe(2);
  });

  it("preserves worktree cache on transient create timeout and surfaces real workspace query errors", async () => {
    const env = "WtCacheEnv";
    let wtListCalls = 0;
    let failCreateWithTimeout = false;
    let lastCmd = "";

    const runJson: RunOrcaJsonFn = async (_bin, args) => {
      if (args[0] === "worktree" && args[1] === "list") {
        wtListCalls += 1;
        return { ok: true, result: { worktrees: [{ id: "wt-1", path: "/repo" }] } };
      }
      if (args[0] === "terminal" && args[1] === "create") {
        if (failCreateWithTimeout) throw Object.assign(new Error("Command timed out"), { killed: true, code: "ETIMEDOUT" });
        lastCmd = args[args.indexOf("--command") + 1] ?? "";
        return { ok: true, result: { terminal: { handle: "t-1" } } };
      }
      if (args[0] === "terminal" && args[1] === "read") {
        return { ok: true, result: { terminal: { tail: makeOkB64(extractNonce(lastCmd), { version: PLUGIN_VERSION }, "version"), nextCursor: 3, latestCursor: 3 } } };
      }
      return { ok: true };
    };

    expect((await runCliOnPairedEnv(env, ["version"], { runJson, pollIntervalMs: 10, sweepOrphans: false })).ok).toBe(true);
    expect(wtListCalls).toBe(1);
    await clearSyncTerminals({ close: false });

    failCreateWithTimeout = true;
    const timedOutCreate = await runCliOnPairedEnv(env, ["version"], { runJson, pollIntervalMs: 10, sweepOrphans: false });
    expect(timedOutCreate.ok).toBe(false);
    expect(timedOutCreate.error).toMatch(/timed out/i);

    // Worktree cache must remain intact after create timeout (no redundant worktree list call)
    failCreateWithTimeout = false;
    const recovered = await runCliOnPairedEnv(env, ["version"], { runJson, pollIntervalMs: 10, sweepOrphans: false });
    expect(recovered.ok).toBe(true);
    expect(wtListCalls).toBe(1);

    // Workspace list timeout reports real query error instead of generic "No usable workspace found"
    const timeoutWtRes = await runCliOnPairedEnv("TimeoutWtEnv", ["version"], {
      runJson: async () => { throw Object.assign(new Error("Command timed out"), { killed: true, code: "ETIMEDOUT" }); },
      sweepOrphans: false,
    });
    expect(timeoutWtRes.ok).toBe(false);
    expect(timeoutWtRes.error).toContain("Unable to query workspaces on TimeoutWtEnv");
    expect(timeoutWtRes.error).not.toContain("No usable workspace found");

    // Genuine empty workspace list still reports "No usable workspace found"
    const emptyWtRes = await runCliOnPairedEnv("EmptyWtEnv", ["version"], {
      runJson: async () => ({ ok: true, result: { worktrees: [] } }),
      sweepOrphans: false,
    });
    expect(emptyWtRes.ok).toBe(false);
    expect(emptyWtRes.error).toBe("No usable workspace found on EmptyWtEnv.");
  });

  it("escalates to SIGKILL when a timed-out subprocess traps SIGTERM", async () => {
    if (process.platform === "win32") return;
    const started = Date.now();
    await expect(
      runOrca(process.execPath, ["-e", "process.on('SIGTERM', () => {}); setInterval(() => {}, 1000);"], 150),
    ).rejects.toSatisfy((err: unknown) => isExecTimeoutError(err));
    expect(Date.now() - started).toBeLessThan(4_500);
  });

  it("backs off idle remote timeline keep-alive polling when median latency is high", async () => {
    vi.useFakeTimers();
    const base = loadPanelCheckScenarios()["timeline_worktree"]!.requests!["v1.snapshot"] as V1PanelSnapshot;
    let liveReads = 0;
    let medianMs = 12_000;
    const h = mountPanel({
      requests: {
        "v1.workspaceHost": () => ({ hostId: "env:Gcp", workspaceId: "ws-gcp", repoRoot: "/repo" }),
        "v1.snapshot": (req: { cachedOnly?: boolean }) => {
          if (req?.cachedOnly) return null;
          liveReads += 1;
          const nowIso = new Date().toISOString();
          return {
            ...base,
            hostId: "env:Gcp",
            repoRoot: "/repo",
            pipelines: [],
            hosts: [{ hostId: "env:Gcp", label: "Gcp", kind: "environment", reachable: true, stale: false }],
            cliMissing: false,
            cliUpdateAvailable: false,
            dataStale: false,
            hostError: null,
            refreshedAt: nowIso,
            lastSuccessAt: nowIso,
            timelineSyncedAt: nowIso,
            connectionStats: {
              lastRoundTripMs: medianMs,
              medianRoundTripMs: medianMs,
              lastOkAt: Date.now(),
              lastError: null,
              spawnsPerCall: 2,
              platform: "linux",
              transport: "orca_subprocess",
            },
          };
        },
      },
    });
    const subs: Array<{ dispose(): void }> = [];
    try {
      h.setup({ subscriptions: subs, visible: { value: true } });
      await h.flush();
      h.Panel();
      expect(liveReads).toBe(1);
      // At median 12s, idle poll interval is 36s -> no extra poll at 20s, fires by 37s
      await vi.advanceTimersByTimeAsync(20_000);
      expect(liveReads).toBe(1);
      medianMs = 3_000;
      await vi.advanceTimersByTimeAsync(17_000);
      await h.flush();
      h.Panel();
      expect(liveReads).toBe(2);
      // After recovering to median 3s, poll interval returns to 15s
      await vi.advanceTimersByTimeAsync(16_000);
      await h.flush();
      expect(liveReads).toBe(3);
    } finally {
      for (const s of subs) s.dispose();
      h.dispose();
    }
  });
});
