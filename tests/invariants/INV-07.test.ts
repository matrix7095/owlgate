import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SqliteV1Store } from "../../src/adapters/sqlite/store.js";
import { checkGateInitiationWithDb } from "../../src/apps/cli/commands/guidance-cmd.js";
import { runCli } from "../../src/apps/cli/index.js";
import {
  canInitiateGate,
  DEFAULT_WORKER_LIVENESS_MARGIN_MS,
  isRunningCaseFresh,
} from "../../src/kernel/review-loop.js";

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

      // config set must also enforce INV-07 against live worker terminal handle
      const cfgBlocked = await runCli(["config", "set", "enforce", "false", "--json"], {
        cwd: dir,
        v1DbPath: dbPath,
        env: { ORCA_TERMINAL_HANDLE: "term-live-worker" },
      });
      expect(cfgBlocked.exitCode).toBe(2);
      expect(cfgBlocked.output.error?.code).toBe("RECURSIVE_GATE_BLOCKED");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("persists running case state before workerStart in both oracle-cmd and review-cmd", () => {
    const oracleSrc = readFileSync(join(process.cwd(), "src/apps/cli/commands/oracle-cmd.ts"), "utf8");
    const reviewSrc = readFileSync(join(process.cwd(), "src/apps/cli/commands/review-cmd.ts"), "utf8");

    const oracleUpsertIdx = oracleSrc.indexOf('status: "running", round: 1');
    const oracleStartIdx = oracleSrc.indexOf("await input.orca.workerStart(");
    expect(oracleUpsertIdx).toBeGreaterThan(-1);
    expect(oracleStartIdx).toBeGreaterThan(oracleUpsertIdx);

    const reviewUpsertIdx = reviewSrc.indexOf("store.upsertCase(caseBaseRecord);");
    const reviewStartIdx = reviewSrc.indexOf("await orca.workerStart(");
    expect(reviewUpsertIdx).toBeGreaterThan(-1);
    expect(reviewStartIdx).toBeGreaterThan(reviewUpsertIdx);
  });
});
