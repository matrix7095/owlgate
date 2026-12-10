import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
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
});
