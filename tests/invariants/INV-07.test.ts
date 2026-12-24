import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { runGit } from "../../src/adapters/git/index.js";
import { SqliteV1Store } from "../../src/adapters/sqlite/store.js";
import { checkGateInitiationWithDb } from "../../src/apps/cli/commands/guidance-cmd.js";
import { runCli } from "../../src/apps/cli/index.js";
import {
  canInitiateGate,
  DEFAULT_WORKER_LIVENESS_MARGIN_MS,
  isRunningCaseFresh,
} from "../../src/kernel/review-loop.js";
import type { OrcaPort } from "../../src/ports/orca.js";

describe("INV-07: new gate initiation is blocked for OWLGATE_ACTIVE=1 and live worker terminals", () => {
  it("blocks initiation when OWLGATE_ACTIVE=1", () => {
    const res = canInitiateGate({ OWLGATE_ACTIVE: "1" });
    expect(res.allowed).toBe(false);
  });

  it("blocks initiation when isActiveWorkerTerminal is true even without OWLGATE_ACTIVE", () => {
    const res = canInitiateGate({}, { isActiveWorkerTerminal: true });
    expect(res.allowed).toBe(false);
  });

  it("allows initiation when OWLGATE_ACTIVE is unset and terminal is not an active worker", () => {
    const res = canInitiateGate({}, { isActiveWorkerTerminal: false });
    expect(res.allowed).toBe(true);
  });

  it("evaluates running case liveness with staleness bound", () => {
    const now = Date.parse("2026-12-08T10:00:00.000Z");
    const maxAgeMs = 30 * 60_000 + DEFAULT_WORKER_LIVENESS_MARGIN_MS;
    expect(isRunningCaseFresh("2026-12-08T09:50:00.000Z", now, maxAgeMs)).toBe(true);
    expect(isRunningCaseFresh("2026-12-08T09:00:00.000Z", now, maxAgeMs)).toBe(false);
    expect(isRunningCaseFresh("not-a-timestamp", now, maxAgeMs)).toBe(false);
  });

  it("blocks active worker terminal handle from DB for review/oracle/config and unblocks stale crashed rounds", async () => {
    const dir = mkdtempSync(join(tmpdir(), "owlgate-inv07-"));
    try {
      const dbPath = join(dir, "owlgate.v1.sqlite");
      const nowIso = new Date().toISOString();
      const staleIso = new Date(Date.now() - 2 * 60 * 60_000).toISOString();
      const store = new SqliteV1Store(dbPath);
      try {
        store.upsertCase({
          caseId: "rev-live",
          role: "reviewer",
          kind: "review",
          repo: "owner/repo",
          branch: "feat/live",
          worktreePath: dir,
          status: "running",
          round: 1,
          baseSha: "aaa",
          lastReviewedSha: null,
          planPath: null,
          planHash: null,
          createdAt: nowIso,
          updatedAt: nowIso,
        });
        store.upsertRound({
          caseId: "rev-live",
          round: 1,
          headSha: "bbb",
          trigger: "manual",
          ruleIndex: null,
          reason: "default",
          agent: "codex",
          model: "gpt",
          effort: "high",
          family: "openai",
          orcaRunId: "run-1",
          orcaTaskId: "task-1",
          orcaDispatchId: "disp-1",
          terminalHandle: "term-live-worker",
          sessionId: null,
          result: null,
          startedAt: nowIso,
          endedAt: null,
        });

        store.upsertCase({
          caseId: "rev-stale",
          role: "reviewer",
          kind: "review",
          repo: "owner/repo",
          branch: "feat/stale",
          worktreePath: dir,
          status: "running",
          round: 1,
          baseSha: "aaa",
          lastReviewedSha: null,
          planPath: null,
          planHash: null,
          createdAt: staleIso,
          updatedAt: staleIso,
        });
        store.upsertRound({
          caseId: "rev-stale",
          round: 1,
          headSha: "ccc",
          trigger: "manual",
          ruleIndex: null,
          reason: "default",
          agent: "codex",
          model: "gpt",
          effort: "high",
          family: "openai",
          orcaRunId: "run-2",
          orcaTaskId: "task-2",
          orcaDispatchId: "disp-2",
          terminalHandle: "term-stale-worker",
          sessionId: null,
          result: null,
          startedAt: staleIso,
          endedAt: null,
        });
      } finally {
        store.close();
      }

      expect(
        checkGateInitiationWithDb({
          cwd: dir,
          v1DbPath: dbPath,
          env: { ORCA_TERMINAL_HANDLE: "term-live-worker" },
        }).allowed,
      ).toBe(false);

      expect(
        checkGateInitiationWithDb({
          cwd: dir,
          v1DbPath: dbPath,
          env: { ORCA_TERMINAL_HANDLE: "term-stale-worker" },
        }).allowed,
      ).toBe(true);

      expect(
        checkGateInitiationWithDb({
          cwd: dir,
          v1DbPath: dbPath,
          env: { ORCA_TERMINAL_HANDLE: "term-other" },
        }).allowed,
      ).toBe(true);

      const cfgBlocked = await runCli(["config", "set", "review.max_rounds", "5", "--json"], {
        cwd: dir,
        v1DbPath: dbPath,
        env: { ORCA_TERMINAL_HANDLE: "term-live-worker" },
      });
      expect(cfgBlocked.exitCode).toBe(2);
      expect(cfgBlocked.output.error?.code).toBe("RECURSIVE_GATE_BLOCKED");

      const chatStore = new SqliteV1Store(dbPath);
      try {
        chatStore.upsertCase({
          caseId: "rev-live-chat",
          role: "reviewer",
          kind: "review",
          repo: "owner/repo",
          branch: "feat/chat",
          worktreePath: dir,
          status: "running",
          round: 1,
          baseSha: null,
          lastReviewedSha: null,
          planPath: null,
          planHash: null,
          createdAt: nowIso,
          updatedAt: nowIso,
        });
        chatStore.upsertRound({
          caseId: "rev-live-chat",
          round: 1,
          headSha: "ccc",
          trigger: "manual",
          ruleIndex: 0,
          reason: "running chat worker",
          agent: "antigravity",
          model: "gemini-4-carbon",
          effort: "high",
          family: "gemini",
          orcaRunId: "run-chat",
          orcaTaskId: "task-chat",
          orcaDispatchId: "disp-chat",
          terminalHandle: "orca_session_id:chat-live-worker",
          sessionId: null,
          result: null,
          startedAt: nowIso,
          endedAt: null,
        });
      } finally {
        chatStore.close();
      }
      expect(
        checkGateInitiationWithDb({
          cwd: dir,
          v1DbPath: dbPath,
          env: { ORCA_AGENT_SESSION_ID: "chat-live-worker" },
        }).allowed,
      ).toBe(false);
      expect(
        checkGateInitiationWithDb({
          cwd: dir,
          v1DbPath: dbPath,
          env: { ORCA_TERMINAL_HANDLE: "term-other", ORCA_AGENT_SESSION_ID: "chat-live-worker" },
        }).allowed,
      ).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("saves the running case before it starts a reviewer or an Oracle", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "owlgate-inv07-order-"));
    try {
      const repo = join(tmp, "repo"), v1DbPath = join(tmp, "state", "v1.sqlite"), planPath = join(tmp, "plan.md");
      mkdirSync(repo);
      const commit = (text: string) => { writeFileSync(join(repo, "app.ts"), text, "utf8"); runGit(repo, ["add", "."]); runGit(repo, ["-c", "user.name=T", "-c", "user.email=t@e.com", "commit", "-qm", "x"]); };
      runGit(repo, ["init", "-q", "-b", "main"]);
      commit("export const v = 1;\n");
      runGit(repo, ["checkout", "-qb", "feat/x"]);
      commit("export const v = 2;\n");
      writeFileSync(planPath, "# Plan\n\nProblem, constraints, design and checks.\n", "utf8");
      const seen: unknown[] = [];
      const orca: Partial<OrcaPort> = {
        listInstalledAgents: async () => [{ id: "codex", name: "Codex" }],
        listModels: async () => [{ agent: "codex", model: "gpt-6.2-astra", family: "openai" }],
        listAgents: async () => [],
        workerStart: async () => {
          const db = new DatabaseSync(v1DbPath, { readOnly: true });
          try { seen.push(...db.prepare("SELECT kind, status FROM cases WHERE status = 'running'").all().map((row) => ({ ...row }))); } finally { db.close(); }
          throw new Error("The worker does not start.");
        },
      };
      const ctx = { cwd: repo, v1DbPath, orca: orca as OrcaPort, pollIntervalMs: 1, env: { ...process.env, HOME: tmp, XDG_CONFIG_HOME: tmp, XDG_STATE_HOME: tmp } };
      await runCli(["review", "--json"], ctx);
      await runCli(["oracle", "plan", planPath, "--json"], ctx);
      expect(new Set(seen.map((row) => JSON.stringify(row)))).toEqual(new Set(['{"kind":"review","status":"running"}', '{"kind":"plan","status":"running"}']));
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("F2 regression: honors repo review.timeout_minutes (60m -> 65m liveness) across review --skip, oracle, config set/unset/promote, and remind", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "owlgate-inv07-f2-"));
    try {
      const repoDir = join(tmp, "repo");
      const otherDir = join(tmp, "elsewhere");
      mkdirSync(join(repoDir, ".owlgate"), { recursive: true });
      mkdirSync(otherDir, { recursive: true });

      runGit(repoDir, ["init", "-b", "feat/stale-review"]);
      runGit(repoDir, ["config", "user.name", "OwlGate Test"]);
      runGit(repoDir, ["config", "user.email", "test@owlgate.local"]);
      writeFileSync(
        join(repoDir, ".owlgate", "policy.yaml"),
        "version: 1\nreview:\n  timeout_minutes: 60\n",
        "utf8",
      );
      writeFileSync(join(repoDir, "app.ts"), "export const v = 1;\n", "utf8");
      runGit(repoDir, ["add", "."]);
      runGit(repoDir, ["commit", "-m", "init"]);

      const planFile = join(tmp, "plan.md");
      writeFileSync(planFile, "# Plan\nShort plan\n", "utf8");

      const dbPath = join(tmp, "owlgate.v1.sqlite");
      const stateDir = join(tmp, "state");
      const live40mIso = new Date(Date.now() - 40 * 60_000).toISOString();
      const stale66mIso = new Date(Date.now() - 66 * 60_000).toISOString();

      const store = new SqliteV1Store(dbPath);
      try {
        store.upsertCase({
          caseId: "rev-40m",
          role: "reviewer",
          kind: "review",
          repo: "local/repo",
          branch: "feat/live-worker",
          worktreePath: repoDir,
          status: "running",
          round: 1,
          baseSha: "aaa",
          lastReviewedSha: null,
          planPath: null,
          planHash: null,
          createdAt: live40mIso,
          updatedAt: live40mIso,
        });
        store.upsertRound({
          caseId: "rev-40m",
          round: 1,
          headSha: "bbb",
          trigger: "manual",
          ruleIndex: null,
          reason: "default",
          agent: "codex",
          model: "gpt",
          effort: "high",
          family: "openai",
          orcaRunId: "run-40m",
          orcaTaskId: "task-40m",
          orcaDispatchId: "disp-40m",
          terminalHandle: "term-live-40m",
          sessionId: null,
          result: null,
          startedAt: live40mIso,
          endedAt: null,
        });

        store.upsertCase({
          caseId: "rev-66m",
          role: "reviewer",
          kind: "review",
          repo: "local/repo",
          branch: "feat/stale-review",
          worktreePath: repoDir,
          status: "running",
          round: 1,
          baseSha: "aaa",
          lastReviewedSha: null,
          planPath: null,
          planHash: null,
          createdAt: stale66mIso,
          updatedAt: stale66mIso,
        });
        store.upsertRound({
          caseId: "rev-66m",
          round: 1,
          headSha: "ccc",
          trigger: "manual",
          ruleIndex: null,
          reason: "default",
          agent: "codex",
          model: "gpt",
          effort: "high",
          family: "openai",
          orcaRunId: "run-66m",
          orcaTaskId: "task-66m",
          orcaDispatchId: "disp-66m",
          terminalHandle: "term-stale-66m",
          sessionId: null,
          result: null,
          startedAt: stale66mIso,
          endedAt: null,
        });
      } finally {
        store.close();
      }

      const liveEnv = { ORCA_TERMINAL_HANDLE: "term-live-40m" };
      const staleEnv = { ORCA_TERMINAL_HANDLE: "term-stale-66m" };

      const revLive = await runCli(["review", "--skip", "--reason", "urgent", "--json"], {
        cwd: repoDir,
        v1DbPath: dbPath,
        env: liveEnv,
      });
      expect(revLive.exitCode).toBe(2);
      expect(revLive.output.error?.code).toBe("RECURSIVE_GATE_BLOCKED");

      const revStale = await runCli(["review", "--skip", "--reason", "urgent", "--json"], {
        cwd: repoDir,
        v1DbPath: dbPath,
        env: staleEnv,
      });
      expect(revStale.output.error?.code).not.toBe("RECURSIVE_GATE_BLOCKED");

      for (const oraArgs of [
        ["oracle", "plan", planFile, "--json"],
        ["oracle", "decide", planFile, "--json"],
        ["oracle", "arbitrate", "rev-40m", "--json"],
        ["dispute", "rev-40m", "F1", "--reason", "validated upstream", "--arbitrate", "--json"],
      ]) {
        const oraLive = await runCli(oraArgs, {
          cwd: otherDir,
          v1DbPath: dbPath,
          env: liveEnv,
        });
        expect(oraLive.exitCode, oraArgs.join(" ")).toBe(2);
        expect(oraLive.output.error?.code, oraArgs.join(" ")).toBe("RECURSIVE_GATE_BLOCKED");
      }

      for (const cfgArgs of [
        ["config", "set", "review.max_rounds", "5", "--json"],
        ["config", "unset", "review.max_rounds", "--json"],
        ["config", "promote", "review.max_rounds", "--json"],
        ["config", "rubric-init", "my-check", "--json"],
      ]) {
        const res = await runCli(cfgArgs, { cwd: repoDir, v1DbPath: dbPath, env: liveEnv });
        expect(res.exitCode, cfgArgs.join(" ")).toBe(2);
        expect(res.output.error?.code, cfgArgs.join(" ")).toBe("RECURSIVE_GATE_BLOCKED");
      }

      const cfgStale = await runCli(["config", "set", "review.max_rounds", "5", "--json"], {
        cwd: repoDir,
        v1DbPath: dbPath,
        env: staleEnv,
      });
      expect(cfgStale.exitCode).toBe(0);

      const remLive = await runCli(["remind", "--client", "claude", "--event", "session_start"], {
        cwd: repoDir,
        v1DbPath: dbPath,
        stateDir,
        stdinText: JSON.stringify({ cwd: repoDir, session_id: "s-40m", source: "compact" }),
        env: liveEnv,
      });
      expect(JSON.parse(remLive.plainText ?? "")).toEqual({});

      const remStale = await runCli(["remind", "--client", "claude", "--event", "session_start"], {
        cwd: repoDir,
        v1DbPath: dbPath,
        stateDir,
        stdinText: JSON.stringify({ cwd: repoDir, session_id: "s-66m", source: "compact" }),
        env: staleEnv,
      });
      expect(
        (JSON.parse(remStale.plainText ?? "") as { hookSpecificOutput?: { additionalContext?: string } })
          .hookSpecificOutput?.additionalContext,
      ).toContain("owlgate oracle plan");
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
