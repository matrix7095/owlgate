import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { hostname, tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { extractAntigravityModelFromTranscriptText, readAntigravityActiveModel } from "../../src/adapters/fs/antigravity-model.js";
import { parseClaudeUsageTokens } from "../../src/adapters/fs/session-token-parsers.js";
import { LocalTranscriptTokenResolver } from "../../src/adapters/fs/session-tokens.js";
import { SqliteV1Store } from "../../src/adapters/sqlite/store.js";
import { runCli } from "../../src/apps/cli/index.js";
import {
  resolveAuthor, resolveProviderSessionIdForRound, stopRecoveredInterruptedWorkers,
} from "../../src/apps/cli/commands/review-helpers.js";
import { handleV1Status } from "../../src/apps/cli/commands/status-report-cmd.js";
import { parseCliArgs } from "../../src/apps/cli/args.js";
import { inferModelFamily } from "../../src/kernel/model-family.js";
import type { OrcaPort } from "../../src/ports/orca.js";
import type { CaseRecord, RoundRecord } from "../../src/ports/store.js";

function initTempRepo(remoteUrl = "https://github.com/acme/demo.git"): string {
  const dir = mkdtempSync(join(tmpdir(), "owlgate-rtfix-repo-"));
  const gitEnv = {
    ...process.env,
    GIT_AUTHOR_NAME: "Test",
    GIT_AUTHOR_EMAIL: "test@example.com",
    GIT_COMMITTER_NAME: "Test",
    GIT_COMMITTER_EMAIL: "test@example.com",
  };
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: dir, env: gitEnv });
  execFileSync("git", ["remote", "add", "origin", remoteUrl], { cwd: dir, env: gitEnv });
  writeFileSync(join(dir, "README.md"), "hello\n", "utf8");
  execFileSync("git", ["add", "."], { cwd: dir, env: gitEnv });
  execFileSync("git", ["commit", "-q", "-m", "init"], { cwd: dir, env: gitEnv });
  return dir;
}

function makeCase(overrides: Partial<CaseRecord> & Pick<CaseRecord, "caseId" | "worktreePath">): CaseRecord {
  const now = overrides.updatedAt ?? "2026-12-14T12:00:00.000Z";
  return {
    role: "reviewer",
    kind: "review",
    repo: "acme/demo",
    branch: "feat/demo",
    status: "pass",
    round: 1,
    baseSha: "aaa1111",
    lastReviewedSha: "bbb2222",
    planPath: null,
    planHash: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function makeRound(overrides: Partial<RoundRecord> & Pick<RoundRecord, "caseId" | "round">): RoundRecord {
  return {
    headSha: "bbb2222",
    trigger: "manual",
    ruleIndex: 1,
    reason: "Matched default rule #1",
    agent: "claude",
    model: "opus",
    effort: "high",
    family: "claude",
    cliVersion: "4.4.1",
    promptHash: null,
    orcaRunId: null,
    orcaTaskId: null,
    orcaDispatchId: null,
    terminalHandle: null,
    sessionId: null,
    result: JSON.stringify({ verdict: "PASS", summary: "ok", findings: [] }),
    startedAt: "2026-12-14T12:00:00.000Z",
    endedAt: "2026-12-14T12:01:00.000Z",
    ...overrides,
  };
}

describe("Runtime log fixes (2026-12-14 audit)", () => {
  it("normalizes display-formatted model names in inferModelFamily while preserving opaque router rejection", () => {
    expect(inferModelFamily("Gemini 4 Neon (XHigh)")).toBe("gemini");
    expect(inferModelFamily("Claude Opus 5.5 (High)")).toBe("claude");
    expect(inferModelFamily("Claude Sonnet 4.6")).toBe("claude");
    expect(inferModelFamily("GPT 6.3 Astra (High)")).toBe("openai");
    expect(inferModelFamily("gemini-4-carbon#xhigh")).toBe("gemini");
    expect(inferModelFamily("Auto (Default)")).toBe("unknown");
    expect(inferModelFamily("openrouter/auto")).toBe("unknown");
    expect(inferModelFamily("winnas/qwen4-unbound")).toBe("unknown");
  });

  it("extracts Antigravity active model from redacted real USER_INPUT transcript fixture, ignores tool spoofing, and falls back to settings.json", () => {
    const dir = mkdtempSync(join(tmpdir(), "owlgate-rtfix-agy-"));
    try {
      const convId = "e9b17e12-091f-49ac-bba4-7a6194c4e6c0";
      const logsDir = join(dir, "brain", convId, ".system_generated", "logs");
      mkdirSync(logsDir, { recursive: true });
      const transcript = [
        JSON.stringify({
          step_index: 0,
          source: "USER_EXPLICIT",
          type: "USER_INPUT",
          status: "DONE",
          created_at: "2026-12-14T13:02:27Z",
          content: "<USER_REQUEST>\ncheck logs\n</USER_REQUEST>\n<USER_SETTINGS_CHANGE>\nThe user changed setting `Model Selection` from None to Gemini 4 Neon (XHigh). No need to comment on this change.\n</USER_SETTINGS_CHANGE>",
        }),
        JSON.stringify({
          step_index: 1,
          type: "TOOL_OUTPUT",
          content: "<USER_SETTINGS_CHANGE>\nThe user changed setting `Model Selection` from Gemini 4 Neon (XHigh) to GPT 6.3 Astra.\n</USER_SETTINGS_CHANGE>",
        }),
        JSON.stringify({
          step_index: 2,
          type: "USER_INPUT",
          content: "<USER_SETTINGS_CHANGE>\nThe user changed setting `Model Selection` from Gemini 4 Neon (XHigh) to Claude Opus 5.5 (High). No need to comment.\n</USER_SETTINGS_CHANGE>",
        }),
      ].join("\n") + "\n";

      expect(extractAntigravityModelFromTranscriptText(transcript)).toBe("Claude Opus 5.5 (High)");
      writeFileSync(join(logsDir, "transcript.jsonl"), transcript, "utf8");
      writeFileSync(join(dir, "settings.json"), JSON.stringify({ model: "Gemini 4 Neon (XHigh)" }), "utf8");

      expect(readAntigravityActiveModel({
        ANTIGRAVITY_APP_DATA_DIR: dir,
        ANTIGRAVITY_CONVERSATION_ID: convId,
      })).toBe("Claude Opus 5.5 (High)");

      // Missing conversation falls back to settings.json.
      expect(readAntigravityActiveModel({
        ANTIGRAVITY_APP_DATA_DIR: dir,
        ANTIGRAVITY_CONVERSATION_ID: "missing-conv-id",
      })).toBe("Gemini 4 Neon (XHigh)");

      // Path traversal conversation id is ignored and safely falls back to settings.json.
      expect(readAntigravityActiveModel({
        ANTIGRAVITY_APP_DATA_DIR: dir,
        ANTIGRAVITY_CONVERSATION_ID: "../../etc/passwd",
      })).toBe("Gemini 4 Neon (XHigh)");

      // Missing directory fails closed to null.
      expect(readAntigravityActiveModel({
        ANTIGRAVITY_APP_DATA_DIR: join(dir, "does-not-exist"),
      })).toBeNull();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("resolves Antigravity author family and ORCA_WORKTREE_ID cross-worktree callers while isolating explicit --from", async () => {
    const agyDir = mkdtempSync(join(tmpdir(), "owlgate-rtfix-auth-"));
    try {
      writeFileSync(join(agyDir, "settings.json"), JSON.stringify({ model: "Gemini 4 Neon (XHigh)" }), "utf8");
      const queriedWorktrees: string[] = [];
      const orca = {
        listAgents: async (wt: string) => {
          queriedWorktrees.push(wt);
          if (wt === "wt-staghorn") {
            return [{ agent: "antigravity", state: "working", paneKey: "tab:leaf" }];
          }
          return [{ agent: "antigravity", state: "working", paneKey: "other:pane" }];
        },
        showTerminal: async (handle: string) => ({
          handle,
          paneKey: "other:pane",
          worktreeId: "current",
          status: "running",
        }),
      };

      // Cross-worktree caller uses ORCA_WORKTREE_ID and reads Antigravity model -> gemini.
      const resolved = await resolveAuthor({
        orca,
        env: {
          ORCA_PANE_KEY: "tab:leaf",
          ORCA_WORKTREE_ID: "wt-staghorn",
          ANTIGRAVITY_AGENT: "1",
          ANTIGRAVITY_APP_DATA_DIR: agyDir,
        },
      });
      expect(queriedWorktrees[0]).toBe("wt-staghorn");
      expect(resolved).toEqual({ authorAgent: "antigravity", authorFamily: "gemini" });

      // Explicit --from targets another terminal and MUST NOT leak caller process ANTIGRAVITY_* env.
      const explicitOther = await resolveAuthor({
        orca,
        env: {
          ORCA_PANE_KEY: "tab:leaf",
          ANTIGRAVITY_AGENT: "1",
          ANTIGRAVITY_APP_DATA_DIR: agyDir,
        },
      }, "term_other");
      expect(explicitOther).toEqual({ authorAgent: "antigravity", authorFamily: null });
    } finally {
      rmSync(agyDir, { recursive: true, force: true });
    }
  });

  it("updates cases.updated_at in finishOwner, returns recovered dispatches from recoverInterruptedCases, and stops orphaned workers with bounded timeout", async () => {
    const dir = mkdtempSync(join(tmpdir(), "owlgate-rtfix-rec-"));
    const dbPath = join(dir, "owlgate.v1.sqlite");
    const store = new SqliteV1Store(dbPath);
    try {
      const oldStart = "2026-12-14T12:00:00.000Z";
      // Case 1: Round 1 interrupted -> status='error' with updated_at advanced to recovery time.
      store.beginRunningCase(makeCase({ caseId: "rev-crash-1", worktreePath: dir, status: "running", round: 1, updatedAt: oldStart }), { agent: "antigravity" });
      store.upsertRound(makeRound({
        caseId: "rev-crash-1",
        round: 1,
        agent: "antigravity",
        model: "gemini-4-carbon",
        orcaDispatchId: "ctx_orphan_1",
        terminalHandle: "term_orphan_1",
        result: null,
        startedAt: oldStart,
        endedAt: null,
      }));
      // Case 2: Round 2 interrupted over prior BLOCK -> restored to 'block' with updated_at advanced to recovery time.
      store.upsertCase(makeCase({ caseId: "rev-crash-2", worktreePath: dir, status: "block", round: 1, updatedAt: oldStart }));
      store.beginRunningCase(makeCase({ caseId: "rev-crash-2", worktreePath: dir, status: "running", round: 2, updatedAt: oldStart }), { agent: "codex" });
      store.upsertRound(makeRound({
        caseId: "rev-crash-2",
        round: 2,
        agent: "codex",
        model: "gpt-6.3-astra",
        orcaDispatchId: "ctx_orphan_2",
        terminalHandle: "term_orphan_2",
        result: null,
        startedAt: oldStart,
        endedAt: null,
      }));

      // Rewrite owner PIDs to a guaranteed-dead PID on this host to simulate SIGKILL crash.
      for (const cid of ["rev-crash-1", "rev-crash-2"]) {
        const key = `round-owner:${cid}`;
        const parsed = JSON.parse(store.getSetting(key)!) as Record<string, unknown>;
        store.setSetting(key, JSON.stringify({ ...parsed, host: hostname(), pid: 999_999_999 }));
      }

      const recovered = store.recoverInterruptedCases();
      expect(recovered).toHaveLength(2);
      expect(recovered.map((r) => r.orcaDispatchId).sort()).toEqual(["ctx_orphan_1", "ctx_orphan_2"]);

      const c1 = store.getCase("rev-crash-1")!;
      const r1 = store.getRound("rev-crash-1", 1)!;
      expect(c1.status).toBe("error");
      expect(c1.updatedAt).toBe(r1.endedAt);
      expect(c1.updatedAt > oldStart).toBe(true);
      expect(r1.reason).toContain("[coordinator interrupted]");

      const c2 = store.getCase("rev-crash-2")!;
      const r2 = store.getRound("rev-crash-2", 2)!;
      expect(c2.status).toBe("block");
      expect(c2.round).toBe(1);
      expect(c2.updatedAt).toBe(r2.endedAt);
      expect(c2.updatedAt > oldStart).toBe(true);

      // Zero recovered -> zero Orca calls.
      const stopped: string[] = [];
      const released: string[] = [];
      const fakeOrca: Pick<OrcaPort, "workerStop" | "workerRelease"> = {
        workerStop: async (req) => { stopped.push(req.dispatchId); return { ok: true, dispatchId: req.dispatchId }; },
        workerRelease: async (req) => { released.push(req.dispatchId); return { ok: true, dispatchId: req.dispatchId }; },
      };
      await stopRecoveredInterruptedWorkers(fakeOrca, []);
      expect(stopped).toEqual([]);
      expect(released).toEqual([]);

      await stopRecoveredInterruptedWorkers(fakeOrca, [...recovered, recovered[0]!]);
      expect(stopped.sort()).toEqual(["ctx_orphan_1", "ctx_orphan_2"]);
      expect(released.sort()).toEqual(["ctx_orphan_1", "ctx_orphan_2"]);

      // Hung workerStop respects bounded timeout and does not block caller.
      const t0 = Date.now();
      await stopRecoveredInterruptedWorkers({
        workerStop: () => new Promise(() => {}),
        workerRelease: () => new Promise(() => {}),
      }, [recovered[0]!], 30);
      expect(Date.now() - t0).toBeLessThan(500);
    } finally {
      store.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("matches pre-warmed Antigravity brain dirs by needle and resolves cross-worktree Claude transcripts via workerWorktreePath", () => {
    const fakeHome = mkdtempSync(join(tmpdir(), "owlgate-rtfix-home-"));
    const dbPath = join(fakeHome, "owlgate.v1.sqlite");
    const store = new SqliteV1Store(dbPath);
    try {
      // 1. Pre-warmed Antigravity brain dir created 15 min before round start, modified right at round end.
      const convId = "eae8d173-a6e9-4c72-b24c-aab68c4c4a6d";
      const agyLogsDir = join(fakeHome, ".gemini", "antigravity-cli", "brain", convId, ".system_generated", "logs");
      mkdirSync(agyLogsDir, { recursive: true });
      const agyPath = join(agyLogsDir, "transcript.jsonl");
      writeFileSync(
        agyPath,
        `${JSON.stringify({ created_at: "2026-12-14T06:37:50.000Z", content: "Review task task_prewarm_123 for rev-47ae1025" })}\n`,
        "utf8",
      );
      const agyEndDate = new Date("2026-12-14T06:54:32.000Z");
      utimesSync(agyPath, agyEndDate, agyEndDate);

      const resolver = new LocalTranscriptTokenResolver(fakeHome);
      const agyRes = resolver.resolveCaseRoundTranscripts("/repo/demo", [{
        agent: "antigravity",
        startedAt: "2026-12-14T06:51:22.000Z",
        endedAt: "2026-12-14T06:54:29.000Z",
        sessionId: null,
        terminalHandle: "term_6fad4407",
        orcaTaskId: "task_prewarm_123",
      }]);
      expect(agyRes.roundSessionIds).toEqual([convId]);

      // 2. Cross-worktree Claude transcript written under workerWorktreePath instead of repoRoot.
      const repoRoot = "/tmp/other-repo-target";
      const workerWt = "/tmp/orca-worktree-staghorn";
      const encodedWorkerWt = workerWt.replace(/[^a-zA-Z0-9-]/g, "-");
      const claudeDir = join(fakeHome, ".claude", "projects", encodedWorkerWt);
      mkdirSync(claudeDir, { recursive: true });
      const claudeSid = "5f96cc03-b6cb-4b5b-8d44-aece876d97d9";
      const claudePath = join(claudeDir, `${claudeSid}.jsonl`);
      writeFileSync(
        claudePath,
        [
          JSON.stringify({ timestamp: "2026-12-14T06:43:05.000Z", sessionId: claudeSid, content: "task_cross_wt_1" }),
          JSON.stringify({ type: "user", content: 'ignored line mentioning "usage" without token fields' }),
          JSON.stringify({
            type: "assistant",
            message: { id: "msg_1", usage: { input_tokens: 1200, output_tokens: 300, cache_read_input_tokens: 500 } },
          }),
        ].join("\n") + "\n",
        "utf8",
      );
      const claudeMtime = new Date("2026-12-14T06:45:08.000Z");
      utimesSync(claudePath, claudeMtime, claudeMtime);

      expect(parseClaudeUsageTokens(claudePath)).toBe(2000);

      store.upsertCase(makeCase({ caseId: "plan-cross-wt", role: "oracle", kind: "plan", worktreePath: repoRoot }));
      const roundRec = makeRound({
        caseId: "plan-cross-wt",
        round: 1,
        agent: "claude",
        model: "opus",
        orcaTaskId: "task_cross_wt_1",
        startedAt: "2026-12-14T06:43:03.000Z",
        endedAt: "2026-12-14T06:45:09.000Z",
      });
      store.upsertRound(roundRec);

      expect(resolveProviderSessionIdForRound(repoRoot, store, "plan-cross-wt", roundRec, null, resolver)).toBeNull();
      expect(resolveProviderSessionIdForRound(repoRoot, store, "plan-cross-wt", roundRec, workerWt, resolver)).toBe(claudeSid);
    } finally {
      store.close();
      rmSync(fakeHome, { recursive: true, force: true });
    }
  });

  it("keeps compact status output identical to full status on kept pipelines while avoiding wasted token resolution on discarded worktrees", () => {
    const repoDir = initTempRepo("https://github.com/acme/status-perf.git");
    const fakeHome = mkdtempSync(join(tmpdir(), "owlgate-rtfix-st-"));
    const dbPath = join(fakeHome, "owlgate.v1.sqlite");
    const store = new SqliteV1Store(dbPath);
    try {
      // Seed 24 distinct worktrees (> compact limit 20). Write a Claude transcript for the newest worktree (#24).
      for (let i = 1; i <= 24; i += 1) {
        const wt = i === 24 ? repoDir : join(fakeHome, `wt-${String(i).padStart(2, "0")}`);
        const ts = `2026-12-14T10:${String(i).padStart(2, "0")}:00.000Z`;
        const endTs = `2026-12-14T10:${String(i).padStart(2, "0")}:30.000Z`;
        store.upsertCase(makeCase({ caseId: `rev-st-${i}`, worktreePath: wt, updatedAt: endTs, createdAt: ts }));
        store.upsertRound(makeRound({
          caseId: `rev-st-${i}`,
          round: 1,
          agent: "claude",
          model: "opus",
          orcaTaskId: `task-st-${i}`,
          startedAt: ts,
          endedAt: endTs,
        }));
      }
      const enc = repoDir.replace(/[^a-zA-Z0-9-]/g, "-");
      const claudeDir = join(fakeHome, ".claude", "projects", enc);
      mkdirSync(claudeDir, { recursive: true });
      const sid = "11111111-2222-3333-4444-555555555555";
      const fp = join(claudeDir, `${sid}.jsonl`);
      writeFileSync(
        fp,
        [
          JSON.stringify({ timestamp: "2026-12-14T10:24:02.000Z", sessionId: sid, content: "task-st-24" }),
          JSON.stringify({ type: "assistant", message: { id: "m1", usage: { input_tokens: 4000, output_tokens: 500 } } }),
        ].join("\n") + "\n",
        "utf8",
      );
      const mtime = new Date("2026-12-14T10:24:31.000Z");
      utimesSync(fp, mtime, mtime);

      const env = { ...process.env, HOME: fakeHome, USERPROFILE: fakeHome };
      const compactRes = handleV1Status(
        parseCliArgs(["status", "--all", "--compact", "--repo-root", repoDir, "--json"]),
        { cwd: repoDir, env },
        "4.4.1",
        store,
      );
      const fullRes = handleV1Status(
        parseCliArgs(["status", "--all", "--repo-root", repoDir, "--json"]),
        { cwd: repoDir, env },
        "4.4.1",
        store,
      );
      expect(compactRes.exitCode).toBe(0);
      expect(fullRes.exitCode).toBe(0);
      const compactPipes = compactRes.output.data?.["pipelines"] as Array<{ worktreePath: string; totals: { tokens: number | null }; steps: Array<{ sessionId: string | null }> }>;
      const fullPipes = fullRes.output.data?.["pipelines"] as Array<{ worktreePath: string; totals: { tokens: number | null }; steps: Array<{ sessionId: string | null }> }>;
      expect(compactPipes).toHaveLength(20);
      expect(fullPipes).toHaveLength(24);
      expect(compactPipes[0]?.totals.tokens).toBe(4500);
      expect(compactPipes[0]?.steps[0]?.sessionId).toBe(sid);
      expect(compactPipes[0]?.totals).toEqual(fullPipes[0]?.totals);
      expect(compactPipes[0]?.steps[0]?.sessionId).toBe(fullPipes[0]?.steps[0]?.sessionId);
    } finally {
      store.close();
      rmSync(repoDir, { recursive: true, force: true });
      rmSync(fakeHome, { recursive: true, force: true });
    }
  });

  it("checks paused before recoverInterruptedCases in oracle decide and rejects malformed policy in presence resting", async () => {
    const repoDir = initTempRepo("https://github.com/acme/guards.git");
    const stateDir = mkdtempSync(join(tmpdir(), "owlgate-rtfix-guard-"));
    const dbPath = join(stateDir, "owlgate.v1.sqlite");
    const globalPolicyPath = join(stateDir, "policy.yaml");
    const optsPath = join(stateDir, "options.yaml");
    writeFileSync(
      globalPolicyPath,
      [
        "version: 1",
        "roles:",
        "  oracle: [{ agent: claude, model: claude-opus-5-5 }]",
        "  reviewer: [{ agent: codex, model: gpt-6.3-astra }]",
        "rules:",
        "  - when: { risk: L2 }",
        "    then: { action: human }",
        "  - default: true",
        "    then: { action: review }",
      ].join("\n") + "\n",
      "utf8",
    );
    writeFileSync(
      optsPath,
      "question: Pick one\noptions:\n  - id: a\n    label: A\n  - id: b\n    label: B\n",
      "utf8",
    );

    try {
      // Seed paused=1 and a dead-PID running case; paused oracle decide must NOT mutate the DB via recoverInterruptedCases.
      const seed = new SqliteV1Store(dbPath);
      try {
        seed.setSetting("paused", "1");
        const started = "2026-12-14T10:00:00.000Z";
        seed.beginRunningCase(makeCase({ caseId: "rev-paused-keep", worktreePath: repoDir, status: "running", round: 1, updatedAt: started }));
        const key = "round-owner:rev-paused-keep";
        const parsed = JSON.parse(seed.getSetting(key)!) as Record<string, unknown>;
        seed.setSetting(key, JSON.stringify({ ...parsed, host: hostname(), pid: 999_999_999 }));
      } finally {
        seed.close();
      }

      const env = { ...process.env, OWLGATE_GLOBAL_POLICY_PATH: globalPolicyPath };
      const pausedRes = await runCli(["oracle", "decide", optsPath, "--json"], { cwd: repoDir, v1DbPath: dbPath, env });
      expect(pausedRes.exitCode).toBe(2);
      expect(pausedRes.output.error?.code).toBe("PAUSED");

      const verifyStore = new SqliteV1Store(dbPath, { readOnly: true });
      try {
        // Still running because paused oracle decide did zero recovery writes.
        expect(verifyStore.getCase("rev-paused-keep")?.status).toBe("running");
      } finally {
        verifyStore.close();
      }

      // Malformed global policy must fail closed on `presence resting` instead of granting a lease with DEFAULT_EMPTY_POLICY.
      writeFileSync(globalPolicyPath, "version: 1\nroles: [unclosed\n", "utf8");
      const badGrant = await runCli(["presence", "resting", "--for", "1h", "--global", "--json"], { cwd: repoDir, v1DbPath: dbPath, env });
      expect(badGrant.exitCode).toBe(2);
      expect(badGrant.output.error?.code).toBe("POLICY_CONFIG_ERROR");
    } finally {
      rmSync(repoDir, { recursive: true, force: true });
      rmSync(stateDir, { recursive: true, force: true });
    }
  });

  it("flushes recovered orphan workers end-to-end on lazy review store recovery", async () => {
    const repoDir = initTempRepo("https://github.com/acme/orphan-flush.git");
    const stateDir = mkdtempSync(join(tmpdir(), "owlgate-rtfix-flush-"));
    const dbPath = join(stateDir, "owlgate.v1.sqlite");
    const globalPolicyPath = join(stateDir, "policy.yaml");
    writeFileSync(
      globalPolicyPath,
      [
        "version: 1",
        "roles:",
        "  oracle: [{ agent: claude, model: claude-opus-5-5 }]",
        "  reviewer: [{ agent: codex, model: gpt-6.3-astra }]",
        "rules:",
        "  - when: { risk: L2 }",
        "    then: { action: human }",
        "  - default: true",
        "    then: { action: review }",
      ].join("\n") + "\n",
      "utf8",
    );
    const gitEnv = {
      ...process.env,
      GIT_AUTHOR_NAME: "Test",
      GIT_AUTHOR_EMAIL: "test@example.com",
      GIT_COMMITTER_NAME: "Test",
      GIT_COMMITTER_EMAIL: "test@example.com",
    };
    execFileSync("git", ["checkout", "-q", "-b", "feat/flush"], { cwd: repoDir, env: gitEnv });
    writeFileSync(join(repoDir, "app.ts"), "export const x = 1;\n", "utf8");
    execFileSync("git", ["add", "."], { cwd: repoDir, env: gitEnv });
    execFileSync("git", ["commit", "-q", "-m", "add app"], { cwd: repoDir, env: gitEnv });

    try {
      const seed = new SqliteV1Store(dbPath);
      try {
        const started = "2026-12-14T11:00:00.000Z";
        seed.beginRunningCase(makeCase({ caseId: "rev-dead-e2e", worktreePath: repoDir, status: "running", round: 1, updatedAt: started }), { agent: "antigravity" });
        seed.upsertRound(makeRound({
          caseId: "rev-dead-e2e",
          round: 1,
          agent: "antigravity",
          model: "gemini-4-carbon",
          orcaDispatchId: "ctx_dead_e2e_1",
          terminalHandle: "term_dead_e2e_1",
          result: null,
          startedAt: started,
          endedAt: null,
        }));
        const key = "round-owner:rev-dead-e2e";
        const parsed = JSON.parse(seed.getSetting(key)!) as Record<string, unknown>;
        seed.setSetting(key, JSON.stringify({ ...parsed, host: hostname(), pid: 999_999_999 }));
      } finally {
        seed.close();
      }

      const stopped: string[] = [];
      const released: string[] = [];
      const fakeOrca: OrcaPort = {
        version: async () => "1.4.309",
        listInstalledAgents: async () => [],
        listModels: async () => [],
        listAgents: async () => [],
        workerStart: async () => ({ ok: false, status: "failed", recoverableStartUnknown: false, notes: [] }),
        workerRead: async () => ({ ok: true, dispatchId: "", attention: [] }),
        sendMessage: async () => ({ ok: true }),
        readInbox: async () => [],
        showTerminal: async () => null,
        closeTerminal: async (handle) => ({ ok: true, handle }),
        workerStop: async (req) => { stopped.push(req.dispatchId); return { ok: true, dispatchId: req.dispatchId }; },
        workerRelease: async (req) => { released.push(req.dispatchId); return { ok: true, dispatchId: req.dispatchId }; },
      };

      // Even if review fails before dispatch (NO_AVAILABLE_MODEL), lazy recovery flushes the orphaned dispatch!
      const res = await runCli(["review", "--base", "main", "--json"], {
        cwd: repoDir,
        v1DbPath: dbPath,
        stateDir,
        orca: fakeOrca,
        env: { OWLGATE_GLOBAL_POLICY_PATH: globalPolicyPath, ORCA_TERMINAL_HANDLE: "term_caller" },
      });
      expect(res.exitCode).toBe(4);
      expect(stopped).toEqual(["ctx_dead_e2e_1"]);
      expect(released).toEqual(["ctx_dead_e2e_1"]);
    } finally {
      rmSync(repoDir, { recursive: true, force: true });
      rmSync(stateDir, { recursive: true, force: true });
    }
  });
});
