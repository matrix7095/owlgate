import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { runCli } from "../../src/apps/cli/index.js";
import { isWorkerHandleAlive, resolveProviderSessionIdForTerminal, waitForTerminalTurnIdle } from "../../src/usecases/worker/terminal.js";
import { resolveAuthor } from "../../src/usecases/author.js";
import { teardownWorker } from "../../src/usecases/worker/release.js";
import {
  formatOrcaSessionHandle, isOrcaSessionHandle, listOrcaEnvHandles, matchesOrcaSessionAgent,
  parseOrcaSessionHandle, resolveOrcaCallerHandle,
} from "../../src/kernel/orca-handle.js";
import type { OrcaPort, OrcaWorkerStartRequest } from "../../src/ports/orca.js";
import { SqliteV1Store } from "../../src/adapters/sqlite/store.js";

function initTestRepo(dir: string): string {
  execFileSync("git", ["init", "-b", "main"], { cwd: dir, stdio: "ignore" });
  execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: dir, stdio: "ignore" });
  execFileSync("git", ["config", "user.name", "Test"], { cwd: dir, stdio: "ignore" });
  writeFileSync(join(dir, "README.md"), "# test\n", "utf8");
  execFileSync("git", ["add", "."], { cwd: dir, stdio: "ignore" });
  execFileSync("git", ["commit", "-m", "init"], { cwd: dir, stdio: "ignore" });
  execFileSync("git", ["checkout", "-b", "feat/chat-test"], { cwd: dir, stdio: "ignore" });
  writeFileSync(join(dir, "app.ts"), "export const x = 1;\n", "utf8");
  execFileSync("git", ["add", "."], { cwd: dir, stdio: "ignore" });
  execFileSync("git", ["commit", "-m", "feat: add app"], { cwd: dir, stdio: "ignore" });
  return execFileSync("git", ["rev-parse", "HEAD"], { cwd: dir, encoding: "utf8" }).trim();
}

describe("Orca chat-session handle utilities (src/kernel/orca-handle.ts)", () => {
  it("parses, formats, resolves, and lists terminal and chat-session handles", () => {
    expect(parseOrcaSessionHandle("orca_session_id:91f4b958")).toBe("91f4b958");
    expect(parseOrcaSessionHandle("orca_session_id:   ")).toBeNull();
    expect(parseOrcaSessionHandle("term_abc")).toBeNull();
    expect(isOrcaSessionHandle("orca_session_id:abc")).toBe(true);
    expect(isOrcaSessionHandle("term_abc")).toBe(false);

    expect(formatOrcaSessionHandle("91f4b958")).toBe("orca_session_id:91f4b958");
    expect(formatOrcaSessionHandle("orca_session_id:91f4b958")).toBe("orca_session_id:91f4b958");
    expect(formatOrcaSessionHandle("orca_session_id:")).toBeUndefined();
    expect(formatOrcaSessionHandle("   ")).toBeUndefined();

    expect(resolveOrcaCallerHandle({ ORCA_TERMINAL_HANDLE: "term_1", ORCA_AGENT_SESSION_ID: "chat_1" }, "explicit_1")).toBe("explicit_1");
    expect(resolveOrcaCallerHandle({ ORCA_TERMINAL_HANDLE: "term_1", ORCA_AGENT_SESSION_ID: "chat_1" })).toBe("term_1");
    expect(resolveOrcaCallerHandle({ ORCA_AGENT_SESSION_ID: "chat_1" })).toBe("orca_session_id:chat_1");
    expect(resolveOrcaCallerHandle({})).toBeUndefined();

    expect(listOrcaEnvHandles({ ORCA_TERMINAL_HANDLE: "term_1", ORCA_AGENT_SESSION_ID: "chat_1" })).toEqual([
      "term_1",
      "orca_session_id:chat_1",
    ]);
    expect(listOrcaEnvHandles({ ORCA_AGENT_SESSION_ID: "chat_1" })).toEqual(["orca_session_id:chat_1"]);

    expect(matchesOrcaSessionAgent({ orcaSessionId: "s-1" }, "s-1")).toBe(true);
    expect(matchesOrcaSessionAgent({ paneKey: "structured-agent-session-s-1:leaf-1" }, "s-1")).toBe(true);
    expect(matchesOrcaSessionAgent({ orcaSessionId: "s-2", paneKey: "structured-agent-session-s-2:leaf-1" }, "s-1")).toBe(false);
  });
});

describe("resolveAuthor & worker lifecycle helpers for Orca chat sessions", () => {
  it("resolves author via ORCA_AGENT_SESSION_ID or --from orca_session_id:<id> without calling showTerminal", async () => {
    let showTerminalCalls = 0;
    const orca = {
      showTerminal: async () => {
        showTerminalCalls += 1;
        return null;
      },
      listAgents: async () => [
        { agent: "claude", model: "claude-opus-5-5", state: "working", paneKey: "tab:leaf", orcaSessionId: "term-sess" },
        { agent: "antigravity", model: "gemini-4-carbon", state: "working", paneKey: "structured-agent-session-chat-42:leaf", orcaSessionId: "chat-42" },
      ],
    };

    const fromEnv = await resolveAuthor({ orca, env: { ORCA_AGENT_SESSION_ID: "chat-42" } });
    expect(fromEnv).toEqual({ authorAgent: "antigravity", authorFamily: "gemini" });

    const fromFlag = await resolveAuthor({ orca, env: { ORCA_PANE_KEY: "tab:leaf" } }, "orca_session_id:chat-42");
    expect(fromFlag).toEqual({ authorAgent: "antigravity", authorFamily: "gemini" });

    const unmatched = await resolveAuthor({ orca, env: { ORCA_AGENT_SESSION_ID: "chat-missing" } });
    expect(unmatched).toEqual({ authorAgent: null, authorFamily: null });

    expect(showTerminalCalls).toBe(0);
  });

  it("checks liveness, turn idle, provider session id, and teardown for chat-mode workers without terminal-only calls", async () => {
    let showTerminalCalls = 0;
    let closeTerminalCalls = 0;
    let releaseCalls = 0;
    let stopCalls = 0;
    let listCalls = 0;

    const fakeOrca: OrcaPort = {
      version: async () => "1.4.304",
      listInstalledAgents: async () => [],
      listModels: async () => [],
      listAgents: async () => {
        listCalls += 1;
        return [
          {
            agent: "codex",
            model: "gpt-6.3-astra",
            state: listCalls === 1 ? "working" : "done",
            orcaSessionId: "worker-chat-1",
            sessionId: "prov-sess-99",
          },
        ];
      },
      workerStart: async () => ({ status: "ready", recoverableStartUnknown: false, notes: [] }),
      workerRead: async () => ({ ok: true, dispatchId: "disp_1", terminalState: "open", attention: [] }),
      workerRelease: async (req) => {
        releaseCalls += 1;
        return { ok: true, dispatchId: req.dispatchId, state: "released" };
      },
      workerStop: async (req) => {
        stopCalls += 1;
        return { ok: true, dispatchId: req.dispatchId, alreadySettled: false, processAction: "stopped" };
      },
      sendMessage: async () => ({ ok: true }),
      readInbox: async () => [],
      showTerminal: async () => {
        showTerminalCalls += 1;
        return null;
      },
      closeTerminal: async () => {
        closeTerminalCalls += 1;
        return { ok: false, handle: "orca_session_id:worker-chat-1" };
      },
    };

    expect(await isWorkerHandleAlive(fakeOrca, "orca_session_id:worker-chat-1")).toBe(true);
    expect(await waitForTerminalTurnIdle(fakeOrca, {
      terminalHandle: "orca_session_id:worker-chat-1",
      maxWaitMs: 50,
      pollIntervalMs: 5,
      repoRoot: process.cwd(),
      headSha: null,
      checkTamper: false,
    })).toBe("idle");
    expect(await resolveProviderSessionIdForTerminal(fakeOrca, "orca_session_id:worker-chat-1")).toBe("prov-sess-99");

    await teardownWorker(fakeOrca, { dispatchIds: ["disp_1"], settled: true });
    await teardownWorker(fakeOrca, { dispatchIds: ["disp_1"], activeDispatchId: "disp_1", settled: false });

    expect(showTerminalCalls).toBe(0);
    expect(closeTerminalCalls).toBe(0);
    expect(releaseCalls).toBe(1);
    expect(stopCalls).toBe(1);

    const unmatchedOrca = {
      ...fakeOrca,
      listAgents: async () => [],
      workerRead: async () => ({ ok: true, dispatchId: "disp_1", terminalState: "unknown", attention: [] }),
    };
    expect(await isWorkerHandleAlive(unmatchedOrca, "orca_session_id:worker-chat-1")).toBe(false);
  });
});

describe("CLI commands in Orca chat windows (oracle plan, review, dispute, doctor)", () => {
  it("dispatches oracle plan from ORCA_AGENT_SESSION_ID and reports healthy doctor check", async () => {
    const dir = mkdtempSync(join(tmpdir(), "owlgate-chat-oracle-"));
    const stateDir = mkdtempSync(join(tmpdir(), "owlgate-chat-state-"));
    const dbPath = join(stateDir, "owlgate.v1.sqlite");
    const planPath = join(stateDir, "plan.md");
    try {
      initTestRepo(dir);
      const policyPath = join(stateDir, "global-policy.yaml");
      writeFileSync(
        policyPath,
        "version: 1\nroles:\n  oracle:\n    - { agent: claude, model: claude-opus-5-5, effort: high }\n  reviewer:\n    - { agent: codex, model: gpt-6.3-astra, effort: high }\n",
        "utf8",
      );
      writeFileSync(planPath, "# Plan\n\n## 1. Scope\nImplement chat session support.\n", "utf8");
      const startCalls: OrcaWorkerStartRequest[] = [];
      let renameCalls = 0;

      const fakeOrca: OrcaPort = {
        version: async () => "1.4.304",
        listInstalledAgents: async () => [{ id: "claude", name: "Claude" }],
        listModels: async () => [{ agent: "claude", model: "claude-opus-5-5", family: "claude" }],
        listAgents: async () => [{ agent: "antigravity", model: "gemini-4-carbon", state: "working", orcaSessionId: "chat-caller-1" }],
        workerStart: async (req) => {
          startCalls.push(req);
          writeFileSync(
            join(dirname(req.specPath), "conclusion.json"),
            JSON.stringify({ kind: "plan", result: "APPROVE", summary: "Looks good", findings: [], resolved_prior_ids: [] }),
            "utf8",
          );
          return {
            status: "ready",
            recoverableStartUnknown: false,
            runId: "run_chat_1",
            taskId: "task_chat_1",
            dispatchId: "disp_chat_1",
            terminal: "orca_session_id:oracle-chat-worker-1",
            notes: [],
          };
        },
        workerRead: async () => ({ ok: true, dispatchId: "disp_chat_1", workerState: "succeeded", dispatchState: "completed", outcome: "succeeded", attention: [] }),
        workerRelease: async (req) => ({ ok: true, dispatchId: req.dispatchId, state: "released" }),
        renameTerminal: async () => {
          renameCalls += 1;
          return true;
        },
        sendMessage: async () => ({ ok: true }),
        readInbox: async () => [],
        showTerminal: async () => null,
        closeTerminal: async () => ({ ok: false, handle: "orca_session_id:oracle-chat-worker-1" }),
      };

      const env = { ...process.env, OWLGATE_ACTIVE: undefined, ORCA_TERMINAL_HANDLE: undefined, ORCA_PANE_KEY: undefined, ORCA_AGENT_SESSION_ID: "chat-caller-1", OWLGATE_GLOBAL_POLICY_PATH: policyPath };
      const res = await runCli(["oracle", "plan", planPath, "--json"], { cwd: dir, v1DbPath: dbPath, stateDir, pollIntervalMs: 5, orca: fakeOrca, env });
      expect(res.exitCode).toBe(0);
      expect(startCalls[0]?.fromTerminal).toBe("orca_session_id:chat-caller-1");
      expect(renameCalls).toBe(0);

      const docChat = await runCli(["doctor", "--json"], { cwd: dir, v1DbPath: dbPath, stateDir, orca: fakeOrca, env });
      expect(docChat.exitCode).toBe(0);
      expect((docChat.output.data as Record<string, unknown>)["checks"]).toEqual(
        expect.objectContaining({ orcaTerminal: { active: true, kind: "chat" } }),
      );
      expect((docChat.output.warnings ?? []).some((w) => w.includes("ORCA_AGENT_SESSION_ID"))).toBe(false);

      const envMissing = { ...env, ORCA_AGENT_SESSION_ID: undefined };
      const docMissing = await runCli(["doctor", "--json"], { cwd: dir, v1DbPath: dbPath, stateDir, orca: fakeOrca, env: envMissing });
      expect((docMissing.output.data as Record<string, unknown>)["checks"]).toEqual(
        expect.objectContaining({ orcaTerminal: { active: false } }),
      );
      expect((docMissing.output.warnings ?? []).some((w) => w.includes("ORCA_AGENT_SESSION_ID"))).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
      rmSync(stateDir, { recursive: true, force: true });
    }
  });

  it.each([
    { tokens: null, storedId: "rev-sess-1", reuse: true },
    { tokens: 120_000, storedId: "rev-sess-1", reuse: true },
    { tokens: 400_000, storedId: "rev-sess-1", reuse: false },
    { tokens: 400_000, storedId: "different-session", reuse: true },
  ])("forwards disputes and launches a chat re-review with $tokens tokens for $storedId (reuse=$reuse)", async ({ tokens, storedId, reuse }) => {
    const dir = mkdtempSync(join(tmpdir(), "owlgate-chat-review-"));
    const stateDir = mkdtempSync(join(tmpdir(), "owlgate-chat-review-state-"));
    const dbPath = join(stateDir, "owlgate.v1.sqlite");
    try {
      const sha1 = initTestRepo(dir);
      const policyPath = join(stateDir, "global-policy.yaml");
      writeFileSync(
        policyPath,
        "version: 1\nroles:\n  oracle:\n    - { agent: claude, model: claude-opus-5-5, effort: high }\n  reviewer:\n    - { agent: codex, model: gpt-6.3-astra, effort: high }\n",
        "utf8",
      );
      const startCalls: OrcaWorkerStartRequest[] = [];
      const sentMessages: Array<{ to: string; fromTerminal?: string }> = [];
      let showTerminalCalls = 0;
      let closeTerminalCalls = 0;
      let renameTerminalCalls = 0;
      let roundNum = 0;

      const fakeOrca: OrcaPort = {
        version: async () => "1.4.304",
        listInstalledAgents: async () => [{ id: "codex", name: "Codex" }],
        listModels: async () => [{ agent: "codex", model: "gpt-6.3-astra", family: "openai" }],
        listAgents: async () => [
          { agent: "antigravity", model: "gemini-4-carbon", state: "working", orcaSessionId: "chat-author-1" },
          { agent: "codex", model: "gpt-6.3-astra", state: "done", orcaSessionId: "chat-reviewer-1", sessionId: "rev-sess-1" },
        ],
        workerStart: async (req) => {
          roundNum += 1;
          startCalls.push(req);
          const currentHead = execFileSync("git", ["rev-parse", "HEAD"], { cwd: dir, encoding: "utf8" }).trim();
          const payload = roundNum === 1
            ? {
                verdict: "BLOCK",
                head_sha: currentHead || sha1,
                summary: "Need fix",
                findings: [{ id: "F1", severity: "blocker", file: "app.ts", line: 1, claim: "Fix x", acceptance_criteria: "Update x", evidence: "x=1", repro: null, prior_id: null, rubric_id: null }],
                resolved_prior_ids: [],
              }
            : { verdict: "PASS", head_sha: currentHead || sha1, summary: "All good", findings: [], resolved_prior_ids: ["F1"] };
          writeFileSync(join(dirname(req.specPath), "conclusion.json"), JSON.stringify(payload), "utf8");
          return {
            status: "ready",
            recoverableStartUnknown: false,
            runId: "run_rev_chat",
            taskId: `task_${roundNum}`,
            dispatchId: `disp_${roundNum}`,
            terminal: "orca_session_id:chat-reviewer-1",
            notes: [],
          };
        },
        workerRead: async (req) => ({ ok: true, dispatchId: req.dispatchId, workerState: "succeeded", dispatchState: "completed", outcome: "succeeded", attention: [] }),
        workerRelease: async (req) => ({ ok: true, dispatchId: req.dispatchId, state: "released" }),
        renameTerminal: async () => {
          renameTerminalCalls += 1;
          return true;
        },
        sendMessage: async (req) => {
          sentMessages.push({ to: req.to, ...(req.fromTerminal ? { fromTerminal: req.fromTerminal } : {}) });
          return { ok: true, messageId: "msg_1" };
        },
        readInbox: async () => [],
        showTerminal: async () => {
          showTerminalCalls += 1;
          return null;
        },
        closeTerminal: async () => {
          closeTerminalCalls += 1;
          return { ok: false, handle: "orca_session_id:chat-reviewer-1" };
        },
      };

      const env = { ...process.env, HOME: stateDir, USERPROFILE: stateDir, OWLGATE_ACTIVE: undefined, ORCA_TERMINAL_HANDLE: undefined, ORCA_PANE_KEY: undefined, ORCA_AGENT_SESSION_ID: "chat-author-1", OWLGATE_GLOBAL_POLICY_PATH: policyPath };
      const r1 = await runCli(["review", "--json"], { cwd: dir, v1DbPath: dbPath, stateDir, pollIntervalMs: 5, orca: fakeOrca, env });
      expect(r1.exitCode).toBe(1);
      expect(startCalls[0]?.fromTerminal).toBe("orca_session_id:chat-author-1");

      const store = new SqliteV1Store(dbPath);
      const caseId = store.findLatestCase({ role: "reviewer", kind: "review" })!.caseId;
      if (storedId !== "rev-sess-1") store.upsertRound({ ...store.getRound(caseId, 1)!, sessionId: storedId });
      store.close();

      const disp = await runCli(["dispute", caseId, "F1", "--reason", "Intentional value", "--json"], { cwd: dir, v1DbPath: dbPath, stateDir, orca: fakeOrca, env });
      expect(disp.exitCode).toBe(0);
      expect((disp.output.data as Record<string, unknown>)["forwardedToReviewer"]).toBe(true);
      expect(sentMessages[0]).toEqual({ to: "orca_session_id:chat-reviewer-1", fromTerminal: "orca_session_id:chat-author-1" });

      if (tokens !== null) {
        const now = new Date(), pad = (n: number) => String(n).padStart(2, "0");
        const sessions = join(stateDir, ".codex", "sessions", String(now.getFullYear()), pad(now.getMonth() + 1), pad(now.getDate()));
        mkdirSync(sessions, { recursive: true });
        writeFileSync(join(sessions, "rollout.jsonl"), [
          JSON.stringify({ timestamp: now.toISOString(), type: "session_meta", payload: { id: "rev-sess-1", cwd: dir } }),
          JSON.stringify({ type: "event_msg", payload: { type: "token_count", info: { total_token_usage: { total_tokens: tokens } } } }),
        ].join("\n"));
      }
      writeFileSync(join(dir, "app.ts"), "export const x = 2;\n", "utf8");
      execFileSync("git", ["add", "."], { cwd: dir, stdio: "ignore" });
      execFileSync("git", ["commit", "-m", "fix: update x"], { cwd: dir, stdio: "ignore" });

      const r2 = await runCli(["review", "--json"], { cwd: dir, v1DbPath: dbPath, stateDir, pollIntervalMs: 5, orca: fakeOrca, env });
      expect(r2.exitCode).toBe(0);
      expect(r2.output.data).toMatchObject({ caseId, round: 2, reusedSession: reuse });
      expect(startCalls[1]?.terminal).toBe(reuse ? "orca_session_id:chat-reviewer-1" : undefined);
      if (!reuse) expect(startCalls[1]).toMatchObject({ worktree: "current", agent: "codex", model: "gpt-6.3-astra" });
      expect(showTerminalCalls).toBe(0);
      expect(closeTerminalCalls).toBe(0);
      expect(renameTerminalCalls).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
      rmSync(stateDir, { recursive: true, force: true });
    }
  });

  it("fails fast with NO_ORCA_TERMINAL in oracle plan before probing models when neither handle is set", async () => {
    const dir = mkdtempSync(join(tmpdir(), "owlgate-chat-fastfail-"));
    const stateDir = mkdtempSync(join(tmpdir(), "owlgate-chat-fastfail-state-"));
    const dbPath = join(stateDir, "owlgate.v1.sqlite");
    const planPath = join(stateDir, "plan.md");
    try {
      initTestRepo(dir);
      writeFileSync(planPath, "# Plan\n\n## 1. Scope\nFast fail check.\n", "utf8");
      const env = {
        ...process.env,
        OWLGATE_ACTIVE: undefined,
        ORCA_TERMINAL_HANDLE: undefined,
        ORCA_AGENT_SESSION_ID: undefined,
        ORCA_PANE_KEY: undefined,
        OWLGATE_GLOBAL_POLICY_PATH: join(stateDir, "no-global.yaml"),
      };
      const started = Date.now();
      const res = await runCli(["oracle", "plan", planPath, "--json"], { cwd: dir, v1DbPath: dbPath, stateDir, env });
      const elapsedMs = Date.now() - started;
      expect(res.exitCode).toBe(2);
      expect(res.output.error?.code).toBe("NO_ORCA_TERMINAL");
      expect(res.output.error?.message).toContain("ORCA_AGENT_SESSION_ID");
      expect(elapsedMs).toBeLessThan(5_000);
    } finally {
      rmSync(dir, { recursive: true, force: true });
      rmSync(stateDir, { recursive: true, force: true });
    }
  });
});
