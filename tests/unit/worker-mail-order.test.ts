import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { LocalTranscriptTokenResolver } from "../../src/adapters/fs/session-tokens.js";
import { SqliteV1Store } from "../../src/adapters/sqlite/store.js";
import { makeCaseRecord } from "../../src/usecases/records.js";
import { resolveOrcaPort } from "../../src/usecases/runtime.js";
import { runWorkerSessionLoop } from "../helpers/worker-session.js";

afterEach(() => vi.restoreAllMocks());

// Orca reminds the caller about two seconds after the mail arrived (ADR 0013). Reading transcripts can take longer than that.
it("collects the worker's mail before it searches the transcripts", async () => {
  const dir = mkdtempSync(join(tmpdir(), "owlgate-mail-order-")), store = new SqliteV1Store(":memory:"), order: string[] = [];
  const mail = { id: "m1", type: "worker_done", body: "done", dispatchId: "d1", deliveredAt: null };
  let unread = [mail];
  vi.spyOn(LocalTranscriptTokenResolver.prototype, "resolveCaseRoundTranscripts").mockImplementation(() => { order.push("transcripts"); throw new Error("none"); });
  const { orca } = resolveOrcaPort({ orca: {
    workerStart: async () => { writeFileSync(join(dir, "conclusion.json"), "{}"); return { status: "ready", recoverableStartUnknown: false, runId: "r1", dispatchId: "d1", terminal: "t1", notes: [] }; },
    workerRead: async ({ dispatchId }) => ({ ok: true, dispatchId, outcome: "succeeded", dispatchState: "completed", attention: [] }),
    checkMessages: async (req) => {
      if (req.waitForDone) return { ok: false, messages: [] };
      const messages = unread;
      if (!req.peek) { order.push("collected"); unread = []; }
      return { ok: true, messages };
    },
    readInbox: async () => [], showTerminal: async () => null, listAgents: async () => [],
  } }, dir);
  try {
    store.beginRunningCase(makeCaseRecord({ caseId: "rev-1", role: "reviewer", kind: "review", repo: "o/r", branch: "b", worktreePath: dir, status: "running", round: 1 }));
    const session = await runWorkerSessionLoop({
      orca, startWorker: (request) => orca.workerStart(request), store, repoRoot: dir, roundDir: dir, caseId: "rev-1", round: 1, headSha: null, trigger: "manual", ruleIndex: null, reason: "review",
      pick: { agent: "codex", model: "m", effort: "high", family: "openai" }, cliVersion: null, promptHash: null, startedAt: new Date().toISOString(), fromTerminal: "me",
      checkTamper: false, timeoutMinutes: 1, pollIntervalMs: 5, retrySeedPrefix: "seed", keepOpen: false,
      missingConclusionError: () => "missing", invalidJsonError: () => "malformed", renderSpec: () => "spec", validateConclusion: () => ({ ok: true, conclusion: "fine" }), canRetryInvalid: () => false,
    });
    expect(session).toMatchObject({ ok: true, conclusion: "fine" });
    expect(order.slice(0, 2)).toEqual(["collected", "transcripts"]);
  } finally { store.close(); rmSync(dir, { recursive: true, force: true }); }
});
