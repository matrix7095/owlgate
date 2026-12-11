import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { LocalTranscriptTokenResolver } from "../../src/adapters/fs/session-tokens.js";
import { SqliteV1Store } from "../../src/adapters/sqlite/store.js";
import { parseCliArgs } from "../../src/apps/cli/args.js";
import { resolveSessionIdForTerminal } from "../../src/apps/cli/commands/review-helpers.js";
import { handleV1Status } from "../../src/apps/cli/commands/status-report-cmd.js";
import type { WorktreePipelineView } from "../../src/apps/shared/pipeline-view.js";
import type { OrcaPort } from "../../src/ports/orca.js";

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("provider session ID resolution for resume", () => {
  it("resolveSessionIdForTerminal returns provider sessionId and never falls back to orcaSessionId", async () => {
    const mkOrca = (agents: readonly { agent: string; paneKey?: string; sessionId?: string; orcaSessionId?: string }[]): OrcaPort =>
      ({
        showTerminal: async () => ({ paneKey: "pane-1" }),
        listAgents: async () => agents,
      }) as unknown as OrcaPort;

    const onlyOrcaId = await resolveSessionIdForTerminal(
      mkOrca([{ agent: "claude", paneKey: "pane-1", orcaSessionId: "d92ab363-7617-4e45-9878-eb661a1bc22a" }]),
      "term-1",
    );
    expect(onlyOrcaId).toBeNull();

    const withProviderId = await resolveSessionIdForTerminal(
      mkOrca([{ agent: "claude", paneKey: "pane-1", orcaSessionId: "orca-1", sessionId: "cc379512-79f7-4f7f-aba7-41d8eb99454a" }]),
      "term-1",
    );
    expect(withProviderId).toBe("cc379512-79f7-4f7f-aba7-41d8eb99454a");
  });

  it("disambiguates Claude, Codex, and Antigravity transcripts by dispatch needle and inherits reused terminal sessions", () => {
    const home = mkdtempSync(join(tmpdir(), "owlgate-session-resolve-"));
    tempDirs.push(home);
    const wt = "/home/dev/wt/opaleye-2";
    const encoded = wt.replace(/[^a-zA-Z0-9-]/g, "-");
    const claudeDir = join(home, ".claude", "projects", encoded);
    mkdirSync(claudeDir, { recursive: true });

    // Author's own Claude session in the same worktree (started 1s before worker, no worker task needle)
    const authorSid = "11111111-1111-4111-8111-111111111111";
    const workerSid = "cc379512-79f7-4f7f-aba7-41d8eb99454a";
    const startIso = "2026-12-10T03:24:08.000Z";
    const endIso = "2026-12-10T03:25:05.000Z";

    writeFileSync(
      join(claudeDir, `${authorSid}.jsonl`),
      [
        JSON.stringify({ timestamp: "2026-12-10T03:24:07.000Z", sessionId: authorSid, content: "author working" }),
        JSON.stringify({ message: { id: "m-a", usage: { input_tokens: 999 } } }),
      ].join("\n"),
      "utf8",
    );
    writeFileSync(
      join(claudeDir, `${workerSid}.jsonl`),
      [
        JSON.stringify({ timestamp: "2026-12-10T03:24:12.000Z", sessionId: workerSid }),
        JSON.stringify({ type: "user", content: "Your task ID is: task_ab39aba4744d term_0c12ba35" }),
        JSON.stringify({ message: { id: "m-w", usage: { input_tokens: 5_000, output_tokens: 200 } } }),
      ].join("\n"),
      "utf8",
    );

    const resolver = new LocalTranscriptTokenResolver(home);

    // 1) Poisoned orcaSessionId is overridden when needle confirms the real Claude transcript.
    const claudeRes = resolver.resolveCaseRoundTranscripts(wt, [
      {
        agent: "claude",
        startedAt: startIso,
        endedAt: endIso,
        sessionId: "d92ab363-7617-4e45-9878-eb661a1bc22a",
        terminalHandle: "term_0c12ba35",
        orcaTaskId: "task_ab39aba4744d",
      },
    ]);
    expect(claudeRes.roundSessionIds).toEqual([workerSid]);
    expect(claudeRes.caseTokens).toBe(5_200);

    // 2) Without a matching needle, a non-null stored sessionId is NOT blindly overridden by an unrelated author session (P1).
    const unverifiedRes = resolver.resolveCaseRoundTranscripts(wt, [
      {
        agent: "claude",
        startedAt: startIso,
        endedAt: endIso,
        sessionId: "already-stored-id",
        terminalHandle: "term_unknown",
        orcaTaskId: "task_unknown",
      },
    ]);
    expect(unverifiedRes.roundSessionIds).toEqual([null]);

    // 3) Codex R1 + reused R2 on same terminalHandle: R1 matches by needle, R2 inherits sessionId without double-counting tokens.
    const r1Start = "2026-12-09T12:52:32.000Z";
    const d = new Date(Date.parse(r1Start));
    const pad = (n: number) => String(n).padStart(2, "0");
    const codexDir = join(home, ".codex", "sessions", String(d.getFullYear()), pad(d.getMonth() + 1), pad(d.getDate()));
    mkdirSync(codexDir, { recursive: true });
    const codexOther = "01a25dff-6be3-7060-8915-ab0e3420ac53";
    const codexTarget = "01a25e00-27d6-7353-853a-4f809239d633";
    writeFileSync(
      join(codexDir, `rollout-2026-12-09T12-52-33-${codexOther}.jsonl`),
      JSON.stringify({ timestamp: "2026-12-09T12:52:33.000Z", type: "session_meta", payload: { id: codexOther, cwd: wt } }) + "\n",
      "utf8",
    );
    writeFileSync(
      join(codexDir, `rollout-2026-12-09T12-52-36-${codexTarget}.jsonl`),
      [
        JSON.stringify({ timestamp: "2026-12-09T12:52:36.000Z", type: "session_meta", payload: { id: codexTarget, cwd: wt } }),
        JSON.stringify({ type: "user", content: "dispatched task_codex_1 on term_codex_1" }),
        JSON.stringify({ type: "event_msg", payload: { type: "token_count", info: { total_token_usage: { total_tokens: 12_345 } } } }),
      ].join("\n"),
      "utf8",
    );

    const codexRes = resolver.resolveCaseRoundTranscripts(wt, [
      {
        agent: "codex",
        startedAt: r1Start,
        endedAt: "2026-12-09T12:55:00.000Z",
        sessionId: null,
        terminalHandle: "term_codex_1",
        orcaTaskId: "task_codex_1",
      },
      {
        agent: "codex",
        startedAt: "2026-12-09T12:58:37.000Z",
        endedAt: "2026-12-09T12:59:28.000Z",
        sessionId: "poisoned-orca-id",
        terminalHandle: "term_codex_1",
        orcaTaskId: "task_codex_2",
      },
    ]);
    expect(codexRes.roundSessionIds).toEqual([codexTarget, codexTarget]);
    expect(codexRes.roundTokens).toEqual([12_345, null]);
    expect(codexRes.caseTokens).toBe(12_345);

    // 4) Antigravity conversation ID matched by dispatch needle.
    const agyConvId = "f0869f26-c86a-4470-b92e-907a5147d371";
    const agyLogsDir = join(home, ".gemini", "antigravity-cli", "brain", agyConvId, ".system_generated", "logs");
    mkdirSync(agyLogsDir, { recursive: true });
    const nowIso = new Date().toISOString();
    writeFileSync(
      join(agyLogsDir, "transcript.jsonl"),
      JSON.stringify({ step_index: 0, created_at: nowIso, content: "Your task ID is: task_agy_1 term_agy_1" }) + "\n",
      "utf8",
    );
    const agyRes = new LocalTranscriptTokenResolver(home).resolveCaseRoundTranscripts(wt, [
      {
        agent: "antigravity",
        startedAt: nowIso,
        endedAt: nowIso,
        sessionId: "33309b1d-df41-4855-925c-6a71981b1c27",
        terminalHandle: "term_agy_1",
        orcaTaskId: "task_agy_1",
      },
    ]);
    expect(agyRes.roundSessionIds).toEqual([agyConvId]);
  });

  it("handleV1Status overrides historical poisoned orcaSessionId with needle-verified Claude transcript sessionId", () => {
    const home = mkdtempSync(join(tmpdir(), "owlgate-status-sid-"));
    tempDirs.push(home);
    const wt = "/home/dev/wt/opaleye-2";
    const dbPath = join(home, "owlgate.v1.sqlite");
    const realSid = "cc379512-79f7-4f7f-aba7-41d8eb99454a";
    const claudeDir = join(home, ".claude", "projects", wt.replace(/[^a-zA-Z0-9-]/g, "-"));
    mkdirSync(claudeDir, { recursive: true });
    writeFileSync(
      join(claudeDir, `${realSid}.jsonl`),
      [
        JSON.stringify({ timestamp: "2026-12-10T03:24:10.000Z", sessionId: realSid }),
        JSON.stringify({ type: "user", content: "task_ab39aba4744d term_0c12ba35" }),
      ].join("\n"),
      "utf8",
    );

    const store = new SqliteV1Store(dbPath);
    try {
      store.upsertCase({
        caseId: "plan-a94e1a48",
        role: "oracle",
        kind: "plan",
        repo: "matrix7095/owlgate",
        branch: "feat-fix",
        worktreePath: wt,
        status: "approve",
        round: 1,
        baseSha: null,
        lastReviewedSha: null,
        planPath: "/tmp/plan.md",
        planHash: "abc",
        createdAt: "2026-12-10T03:24:08.383Z",
        updatedAt: "2026-12-10T03:25:05.004Z",
      });
      store.upsertRound({
        caseId: "plan-a94e1a48",
        round: 1,
        headSha: null,
        trigger: "manual",
        ruleIndex: null,
        reason: "plan",
        agent: "claude",
        model: "opus",
        effort: "high",
        family: "claude",
        orcaRunId: "run_1",
        orcaTaskId: "task_ab39aba4744d",
        orcaDispatchId: "ctx_0278fe84a503",
        terminalHandle: "term_0c12ba35",
        sessionId: "d92ab363-7617-4e45-9878-eb661a1bc22a",
        result: JSON.stringify({ result: "APPROVE", summary: "ok" }),
        startedAt: "2026-12-10T03:24:08.383Z",
        endedAt: "2026-12-10T03:25:05.004Z",
      });
    } finally {
      store.close();
    }

    const res = handleV1Status(
      parseCliArgs(["status", "--all", "--json"]),
      { cwd: home, v1DbPath: dbPath, env: { HOME: home, USERPROFILE: home } },
      "2.0.0",
    );
    const pipelines = res.output.data?.["pipelines"] as WorktreePipelineView[];
    expect(pipelines[0]?.steps[0]?.sessionId).toBe(realSid);
    const oracles = res.output.data?.["oracles"] as Array<{ readonly sessionId?: string }>;
    expect(oracles[0]?.sessionId).toBe(realSid);
  });

  it("F1: reused terminal handle keeps inherited provider ID and excludes concurrent unrelated R2 transcripts (Claude and Codex)", () => {
    const home = mkdtempSync(join(tmpdir(), "owlgate-f1-reuse-"));
    tempDirs.push(home);
    const wt = "/home/dev/wt/f1-reuse";

    // Claude R1 + concurrent unrelated Claude session started at R2 (10 minutes later)
    const claudeDir = join(home, ".claude", "projects", wt.replace(/[^a-zA-Z0-9-]/g, "-"));
    mkdirSync(claudeDir, { recursive: true });
    const claudeR1Sid = "aaaaaaaa-1111-4111-8111-111111111111";
    const claudeUnrelatedSid = "bbbbbbbb-2222-4222-8222-222222222222";
    writeFileSync(
      join(claudeDir, `${claudeR1Sid}.jsonl`),
      [
        JSON.stringify({ timestamp: "2026-12-10T03:00:02.000Z", sessionId: claudeR1Sid }),
        JSON.stringify({ type: "user", content: "task_claude_r1 term_claude_reused" }),
        JSON.stringify({ message: { id: "m1", usage: { input_tokens: 1_000 } } }),
      ].join("\n"),
      "utf8",
    );
    writeFileSync(
      join(claudeDir, `${claudeUnrelatedSid}.jsonl`),
      [
        JSON.stringify({ timestamp: "2026-12-10T03:10:02.000Z", sessionId: claudeUnrelatedSid }),
        JSON.stringify({ type: "user", content: "unrelated author chat" }),
        JSON.stringify({ message: { id: "m2", usage: { input_tokens: 9_000 } } }),
      ].join("\n"),
      "utf8",
    );

    const resolver = new LocalTranscriptTokenResolver(home);
    const claudeRes = resolver.resolveCaseRoundTranscripts(wt, [
      {
        agent: "claude",
        startedAt: "2026-12-10T03:00:00.000Z",
        endedAt: "2026-12-10T03:01:00.000Z",
        sessionId: null,
        terminalHandle: "term_claude_reused",
        orcaTaskId: "task_claude_r1",
      },
      {
        agent: "claude",
        startedAt: "2026-12-10T03:10:00.000Z",
        endedAt: "2026-12-10T03:11:00.000Z",
        sessionId: null,
        terminalHandle: "term_claude_reused",
        orcaTaskId: "task_claude_r2",
      },
    ]);
    expect(claudeRes.roundSessionIds).toEqual([claudeR1Sid, claudeR1Sid]);
    expect(claudeRes.roundTokens).toEqual([1_000, null]);
    expect(claudeRes.caseTokens).toBe(1_000);

    // Codex R1 + concurrent unrelated Codex session started at R2 (10 minutes later)
    const r1Start = "2026-12-10T03:00:00.000Z";
    const d = new Date(Date.parse(r1Start));
    const pad = (n: number) => String(n).padStart(2, "0");
    const codexDir = join(home, ".codex", "sessions", String(d.getFullYear()), pad(d.getMonth() + 1), pad(d.getDate()));
    mkdirSync(codexDir, { recursive: true });
    const codexR1Sid = "01a25f00-1111-7111-8111-111111111111";
    const codexUnrelatedSid = "01a25f00-2222-7222-8222-222222222222";
    writeFileSync(
      join(codexDir, `rollout-2026-12-10T03-00-02-${codexR1Sid}.jsonl`),
      [
        JSON.stringify({ timestamp: "2026-12-10T03:00:02.000Z", type: "session_meta", payload: { id: codexR1Sid, cwd: wt } }),
        JSON.stringify({ type: "user", content: "task_codex_r1 term_codex_reused" }),
        JSON.stringify({ type: "event_msg", payload: { type: "token_count", info: { total_token_usage: { total_tokens: 2_500 } } } }),
      ].join("\n"),
      "utf8",
    );
    writeFileSync(
      join(codexDir, `rollout-2026-12-10T03-10-02-${codexUnrelatedSid}.jsonl`),
      [
        JSON.stringify({ timestamp: "2026-12-10T03:10:02.000Z", type: "session_meta", payload: { id: codexUnrelatedSid, cwd: wt } }),
        JSON.stringify({ type: "user", content: "unrelated codex session" }),
        JSON.stringify({ type: "event_msg", payload: { type: "token_count", info: { total_token_usage: { total_tokens: 8_800 } } } }),
      ].join("\n"),
      "utf8",
    );

    const codexRes = resolver.resolveCaseRoundTranscripts(wt, [
      {
        agent: "codex",
        startedAt: r1Start,
        endedAt: "2026-12-10T03:01:00.000Z",
        sessionId: null,
        terminalHandle: "term_codex_reused",
        orcaTaskId: "task_codex_r1",
      },
      {
        agent: "codex",
        startedAt: "2026-12-10T03:10:00.000Z",
        endedAt: "2026-12-10T03:11:00.000Z",
        sessionId: null,
        terminalHandle: "term_codex_reused",
        orcaTaskId: "task_codex_r2",
      },
    ]);
    expect(codexRes.roundSessionIds).toEqual([codexR1Sid, codexR1Sid]);
    expect(codexRes.roundTokens).toEqual([2_500, null]);
    expect(codexRes.caseTokens).toBe(2_500);
  });

  it("F3: matches historical Antigravity transcripts modified 10m after round end with dispatch marker between 16 and 32 KiB and ignores unrelated conversations", () => {
    const home = mkdtempSync(join(tmpdir(), "owlgate-f3-agy-"));
    tempDirs.push(home);
    const wt = "/home/dev/wt/f3-agy";
    const dbPath = join(home, "owlgate.v1.sqlite");

    const roundStartMs = Date.parse("2026-12-10T02:50:26.000Z");
    const roundEndMs = Date.parse("2026-12-10T02:55:53.000Z");
    const resumedMtime = new Date(roundEndMs + 10 * 60_000); // Modified 10 minutes after round ended!

    // Target Antigravity transcript with dispatch marker placed at ~20 KiB (between 16 KiB and 32 KiB)
    const targetConvId = "f0869f26-c86a-4470-b92e-907a5147d371";
    const targetPath = join(home, ".gemini", "antigravity-cli", "brain", targetConvId, ".system_generated", "logs", "transcript.jsonl");
    mkdirSync(join(home, ".gemini", "antigravity-cli", "brain", targetConvId, ".system_generated", "logs"), { recursive: true });
    writeFileSync(
      targetPath,
      [
        JSON.stringify({ step_index: 0, created_at: "2026-12-10T02:50:37.000Z", content: "P".repeat(20_000) + " task_agy_f3 term_agy_f3" }),
        JSON.stringify({ step_index: 1, created_at: "2026-12-10T03:05:53.000Z", content: "user resumed conversation later" }),
      ].join("\n"),
      "utf8",
    );
    utimesSync(targetPath, resumedMtime, resumedMtime);

    // Unrelated Antigravity conversation created at the exact same time with no matching dispatch marker
    const unrelatedConvId = "99999999-9999-4999-8999-999999999999";
    const unrelatedPath = join(home, ".gemini", "antigravity-cli", "brain", unrelatedConvId, ".system_generated", "logs", "transcript.jsonl");
    mkdirSync(join(home, ".gemini", "antigravity-cli", "brain", unrelatedConvId, ".system_generated", "logs"), { recursive: true });
    writeFileSync(
      unrelatedPath,
      JSON.stringify({ step_index: 0, created_at: "2026-12-10T02:50:30.000Z", content: "unrelated conversation" }) + "\n",
      "utf8",
    );
    utimesSync(unrelatedPath, new Date(roundEndMs), new Date(roundEndMs));

    // Add 40 newer unrelated Antigravity conversations modified after the resumed target to prove creation-time indexing prevents displacement.
    for (let i = 0; i < 40; i += 1) {
      const newerId = `88888888-0000-4000-8000-${String(i).padStart(12, "0")}`;
      const newerDir = join(home, ".gemini", "antigravity-cli", "brain", newerId, ".system_generated", "logs");
      mkdirSync(newerDir, { recursive: true });
      const newerTsMs = roundEndMs + (20 + i) * 60_000;
      const newerPath = join(newerDir, "transcript.jsonl");
      writeFileSync(
        newerPath,
        JSON.stringify({ step_index: 0, created_at: new Date(newerTsMs).toISOString(), content: `newer conversation ${i}` }) + "\n",
        "utf8",
      );
      utimesSync(newerPath, new Date(newerTsMs), new Date(newerTsMs));
    }

    const resolver = new LocalTranscriptTokenResolver(home);
    const resolved = resolver.resolveCaseRoundTranscripts(wt, [
      {
        agent: "antigravity",
        startedAt: new Date(roundStartMs).toISOString(),
        endedAt: new Date(roundEndMs).toISOString(),
        sessionId: "33309b1d-df41-4855-925c-6a71981b1c27",
        terminalHandle: "term_agy_f3",
        orcaTaskId: "task_agy_f3",
      },
    ]);
    expect(resolved.roundSessionIds).toEqual([targetConvId]);

    // Unrelated round needles must NOT match the unrelated conversation.
    const noMatch = resolver.resolveCaseRoundTranscripts(wt, [
      {
        agent: "antigravity",
        startedAt: new Date(roundStartMs).toISOString(),
        endedAt: new Date(roundEndMs).toISOString(),
        sessionId: null,
        terminalHandle: "term_nonexistent",
        orcaTaskId: "task_nonexistent",
      },
    ]);
    expect(noMatch.roundSessionIds).toEqual([null]);

    // Verify through handleV1Status (paired host & CLI status path) as well.
    const store = new SqliteV1Store(dbPath);
    try {
      store.upsertCase({
        caseId: "rev-agy-f3",
        role: "reviewer",
        kind: "review",
        repo: "matrix7095/owlgate",
        branch: "feat-agy",
        worktreePath: wt,
        status: "pass",
        round: 1,
        baseSha: "a".repeat(40),
        lastReviewedSha: "b".repeat(40),
        planPath: null,
        planHash: null,
        createdAt: new Date(roundStartMs).toISOString(),
        updatedAt: new Date(roundEndMs).toISOString(),
      });
      store.upsertRound({
        caseId: "rev-agy-f3",
        round: 1,
        headSha: "b".repeat(40),
        trigger: "manual",
        ruleIndex: 1,
        reason: "review",
        agent: "antigravity",
        model: "gemini-4-carbon",
        effort: "high",
        family: "google",
        orcaRunId: "run_agy",
        orcaTaskId: "task_agy_f3",
        orcaDispatchId: "ctx_agy_f3",
        terminalHandle: "term_agy_f3",
        sessionId: "33309b1d-df41-4855-925c-6a71981b1c27",
        result: JSON.stringify({ verdict: "PASS", summary: "ok" }),
        startedAt: new Date(roundStartMs).toISOString(),
        endedAt: new Date(roundEndMs).toISOString(),
      });
    } finally {
      store.close();
    }
    const statusRes = handleV1Status(
      parseCliArgs(["status", "--all", "--json"]),
      { cwd: home, v1DbPath: dbPath, env: { HOME: home, USERPROFILE: home } },
      "2.0.0",
    );
    const pipelines = statusRes.output.data?.["pipelines"] as WorktreePipelineView[];
    expect(pipelines[0]?.steps[0]?.sessionId).toBe(targetConvId);
  });

  it("resolves Pi session IDs by needle, sums assistant/usage/compaction tokens without tokensBefore, and respects PI_CODING_AGENT_SESSION_DIR cwd filtering", () => {
    const home = mkdtempSync(join(tmpdir(), "owlgate-pi-session-"));
    tempDirs.push(home);
    const wt = "/home/dev/wt/pi-worktree";
    const encoded = `--${wt.replace(/^[/\\]/, "").replace(/[/\\:]/g, "-")}--`;
    const piDir = join(home, ".pi", "agent", "sessions", encoded);
    mkdirSync(piDir, { recursive: true });

    const startMs = Date.parse("2026-12-10T10:00:00.000Z");
    const endMs = Date.parse("2026-12-10T10:02:00.000Z");
    const authorSid = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const workerSid = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

    const authorPath = join(piDir, `2026-12-10T09-59-58-000Z_${authorSid}.jsonl`);
    writeFileSync(
      authorPath,
      [
        JSON.stringify({ type: "session", version: 3, id: authorSid, timestamp: "2026-12-10T09:59:58.000Z", cwd: wt }),
        JSON.stringify({ type: "message", id: "a1", parentId: null, timestamp: "2026-12-10T09:59:59.000Z", message: { role: "assistant", usage: { totalTokens: 99_999 } } }),
      ].join("\n") + "\n",
      "utf8",
    );
    utimesSync(authorPath, new Date(endMs), new Date(endMs));

    const workerPath = join(piDir, `2026-12-10T10-00-02-000Z_${workerSid}.jsonl`);
    writeFileSync(
      workerPath,
      [
        JSON.stringify({ type: "session", version: 3, id: workerSid, timestamp: "2026-12-10T10:00:02.000Z", cwd: wt }),
        JSON.stringify({ type: "message", id: "u1", parentId: null, timestamp: "2026-12-10T10:00:03.000Z", message: { role: "user", content: "Review task_pi_1 on term_pi_1" } }),
        // Assistant message with totalTokens
        JSON.stringify({ type: "message", id: "m1", parentId: "u1", timestamp: "2026-12-10T10:00:20.000Z", message: { role: "assistant", usage: { input: 1_000, output: 200, cacheRead: 300, cacheWrite: 0, totalTokens: 1_500 } } }),
        // Assistant message without totalTokens (sums components) + duplicate id should take max, not double-count
        JSON.stringify({ type: "message", id: "m2", parentId: "m1", timestamp: "2026-12-10T10:00:30.000Z", message: { role: "assistant", usage: { input: 400, output: 100, cacheRead: 50, cacheWrite: 50 } } }),
        JSON.stringify({ type: "message", id: "m2", parentId: "m1", timestamp: "2026-12-10T10:00:31.000Z", message: { role: "assistant", usage: { input: 400, output: 100, cacheRead: 50, cacheWrite: 50 } } }),
        // Non-assistant message usage must be ignored
        JSON.stringify({ type: "message", id: "t1", parentId: "m2", timestamp: "2026-12-10T10:00:35.000Z", message: { role: "toolResult", usage: { totalTokens: 77_777 } } }),
        // Top-level usage entry
        JSON.stringify({ type: "usage", id: "w1", parentId: "t1", timestamp: "2026-12-10T10:00:40.000Z", kind: "cache_warm", usage: { totalTokens: 400 } }),
        // Compaction entry: sum usage (250), NEVER tokensBefore (50_000)
        JSON.stringify({ type: "compaction", id: "c1", parentId: "w1", timestamp: "2026-12-10T10:01:00.000Z", tokensBefore: 50_000, usage: { totalTokens: 250 } }),
        // Branch summary entry
        JSON.stringify({ type: "branch_summary", id: "b1", parentId: "c1", timestamp: "2026-12-10T10:01:30.000Z", usage: { input: 100, output: 50 } }),
      ].join("\n") + "\n",
      "utf8",
    );
    utimesSync(workerPath, new Date(endMs), new Date(endMs));

    const resolver = new LocalTranscriptTokenResolver(home, {});
    const res = resolver.resolveCaseRoundTranscripts(wt, [
      { agent: "pi", startedAt: new Date(startMs).toISOString(), endedAt: new Date(endMs).toISOString(), sessionId: null, terminalHandle: "term_pi_1", orcaTaskId: "task_pi_1" },
      // Reused terminal inherits sessionId and does not double-count tokens
      { agent: "pi", startedAt: new Date(endMs + 10_000).toISOString(), endedAt: new Date(endMs + 20_000).toISOString(), sessionId: null, terminalHandle: "term_pi_1", orcaTaskId: "task_pi_2" },
    ]);
    expect(res.roundSessionIds).toEqual([workerSid, workerSid]);
    // 1500 + 600 + 400 + 250 + 150 = 2900
    expect(res.roundTokens).toEqual([2_900, null]);
    expect(res.caseTokens).toBe(2_900);

    // Override session dir filters by header cwd and falls back to default dir when override lacks matching cwd
    const sharedOverrideDir = join(home, "shared-pi-sessions");
    mkdirSync(sharedOverrideDir, { recursive: true });
    const otherRepoFile = join(sharedOverrideDir, "2026-12-10T10-00-01-000Z_other.jsonl");
    writeFileSync(
      otherRepoFile,
      [
        JSON.stringify({ type: "session", version: 3, id: "other-sid", timestamp: "2026-12-10T10:00:01.000Z", cwd: "/other/repo" }),
        JSON.stringify({ type: "message", id: "o1", parentId: null, timestamp: "2026-12-10T10:00:02.000Z", message: { role: "user", content: "task_pi_1" } }),
        JSON.stringify({ type: "message", id: "o2", parentId: "o1", timestamp: "2026-12-10T10:00:05.000Z", message: { role: "assistant", usage: { totalTokens: 88_888 } } }),
      ].join("\n") + "\n",
      "utf8",
    );
    utimesSync(otherRepoFile, new Date(endMs), new Date(endMs));

    const overrideResolver = new LocalTranscriptTokenResolver(home, { PI_CODING_AGENT_SESSION_DIR: sharedOverrideDir });
    const fallbackRes = overrideResolver.resolveCaseRoundTranscripts(wt, [
      { agent: "pi", startedAt: new Date(startMs).toISOString(), endedAt: new Date(endMs).toISOString(), sessionId: null, terminalHandle: "term_pi_1", orcaTaskId: "task_pi_1" },
    ]);
    expect(fallbackRes.roundSessionIds).toEqual([workerSid]);
    expect(fallbackRes.caseTokens).toBe(2_900);

    // Leading-tilde expansion for both PI_CODING_AGENT_DIR and PI_CODING_AGENT_SESSION_DIR under distinct cwd
    const tildeHome = mkdtempSync(join(tmpdir(), "owlgate-pi-tilde-home-"));
    const distinctCwd = mkdtempSync(join(tmpdir(), "owlgate-pi-tilde-cwd-"));
    tempDirs.push(tildeHome, distinctCwd);
    const profileSessionDir = join(tildeHome, "pi-profile", "sessions", encoded);
    const customSessionsDir = join(tildeHome, "pi-sessions");
    mkdirSync(profileSessionDir, { recursive: true });
    mkdirSync(customSessionsDir, { recursive: true });

    const profileSid = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
    const profilePath = join(profileSessionDir, `2026-12-10T10-00-02-000Z_${profileSid}.jsonl`);
    writeFileSync(
      profilePath,
      [
        JSON.stringify({ type: "session", version: 3, id: profileSid, timestamp: "2026-12-10T10:00:02.000Z", cwd: wt }),
        JSON.stringify({ type: "message", id: "p1", parentId: null, timestamp: "2026-12-10T10:00:03.000Z", message: { role: "user", content: "task_tilde_profile" } }),
        JSON.stringify({ type: "message", id: "p2", parentId: "p1", timestamp: "2026-12-10T10:00:10.000Z", message: { role: "assistant", usage: { totalTokens: 1_234 } } }),
      ].join("\n") + "\n",
      "utf8",
    );
    utimesSync(profilePath, new Date(endMs), new Date(endMs));

    const customSid = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
    const customPath = join(customSessionsDir, `2026-12-10T10-00-02-000Z_${customSid}.jsonl`);
    writeFileSync(
      customPath,
      [
        JSON.stringify({ type: "session", version: 3, id: customSid, timestamp: "2026-12-10T10:00:02.000Z", cwd: wt }),
        JSON.stringify({ type: "message", id: "s1", parentId: null, timestamp: "2026-12-10T10:00:03.000Z", message: { role: "user", content: "task_tilde_sessions" } }),
        JSON.stringify({ type: "message", id: "s2", parentId: "s1", timestamp: "2026-12-10T10:00:10.000Z", message: { role: "assistant", usage: { totalTokens: 4_321 } } }),
      ].join("\n") + "\n",
      "utf8",
    );
    utimesSync(customPath, new Date(endMs), new Date(endMs));

    const prevCwd = process.cwd();
    try {
      process.chdir(distinctCwd);
      const profileRes = new LocalTranscriptTokenResolver(tildeHome, { PI_CODING_AGENT_DIR: "~/pi-profile" }).resolveCaseRoundTranscripts(wt, [
        { agent: "pi", startedAt: new Date(startMs).toISOString(), endedAt: new Date(endMs).toISOString(), sessionId: null, terminalHandle: "term_tilde_p", orcaTaskId: "task_tilde_profile" },
      ]);
      expect(profileRes.roundSessionIds).toEqual([profileSid]);
      expect(profileRes.caseTokens).toBe(1_234);

      const sessionsRes = new LocalTranscriptTokenResolver(tildeHome, { PI_CODING_AGENT_SESSION_DIR: "~/pi-sessions" }).resolveCaseRoundTranscripts(wt, [
        { agent: "pi", startedAt: new Date(startMs).toISOString(), endedAt: new Date(endMs).toISOString(), sessionId: null, terminalHandle: "term_tilde_s", orcaTaskId: "task_tilde_sessions" },
      ]);
      expect(sessionsRes.roundSessionIds).toEqual([customSid]);
      expect(sessionsRes.caseTokens).toBe(4_321);
    } finally {
      process.chdir(prevCwd);
    }
  });
});
