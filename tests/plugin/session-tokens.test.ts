import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { computeRoundsDurationMs, LocalTranscriptTokenResolver } from "../../src/adapters/fs/session-tokens.js";
import { describeCase } from "../../src/apps/plugin/hosts/local/cases.js";
import { computeTodayTotals, formatTotalsInline } from "../../src/apps/plugin/panel/format/status.js";
import { buildPipelines } from "../../src/kernel/pipeline/build.js";
import { buildStatusRows, type CaseEntry } from "../../src/usecases/status/rows.js";

describe("Panel round duration and transcript usage", () => {
  it("keeps the case total across local sessions and falls back when the latest session is unmeasured", () => {
    const homeDir = mkdtempSync(join(tmpdir(), "owlgate-case-tokens-"));
    try {
      const caseId = "review", worktreePath = "/work/demo", primaryOf = () => worktreePath;
      const dir = join(homeDir, ".claude", "projects", "-work-demo");
      mkdirSync(dir, { recursive: true });
      const sessions = [1_000, 2_000, 5_000].map((totalTokens, i) => ({
        agent: "claude", sessionId: `session-${i}`, running: false, totalTokens,
      }));
      const start = (i: number) => `2026-12-08T10:${i}0:00Z`;
      for (const [i, { sessionId, totalTokens }] of sessions.slice(0, 2).entries()) {
        writeFileSync(join(dir, `${sessionId}.jsonl`), [
          JSON.stringify({ timestamp: start(i), type: "user" }),
          JSON.stringify({ message: { id: "m1", usage: { input_tokens: totalTokens, output_tokens: 0 } } }),
        ].join("\n"));
      }
      function review(...ids: number[]): CaseEntry {
        const rounds = ids.map((id, i) => ({
          caseId, round: i + 1, agent: "claude", sessionId: sessions[id]!.sessionId, terminalHandle: `term-${id}`,
          startedAt: start(i), endedAt: `2026-12-08T10:${i}1:00Z`, result: '{"verdict":"PASS"}',
          trigger: "manual" as const, reason: "review", headSha: null, ruleIndex: null, model: null,
          family: null, effort: null, orcaRunId: null, orcaTaskId: null, orcaDispatchId: null,
        }));
        return { rounds, findings: [], c: {
          caseId, worktreePath, role: "reviewer", kind: "review", status: "pass", repo: "example/project",
          branch: "main", round: rounds.length, baseSha: null, lastReviewedSha: null, planPath: null,
          planHash: null, createdAt: start(0), updatedAt: rounds.at(-1)!.endedAt,
        } };
      }
      const now = Date.parse("2026-12-08T10:30:00Z");
      const local = (entry: CaseEntry, history = sessions) => buildPipelines([
        describeCase(entry, { homeDir, sessions: history, paths: new Map(), primaryOf }),
      ], now)[0]!;
      const entry = review(0, 1), pipeline = local(entry, sessions.slice(0, 2));
      expect(buildStatusRows([entry], new LocalTranscriptTokenResolver(homeDir), primaryOf).reviewers[0]!.totalTokens).toBe(3_000);
      expect(local(entry, []).totals.tokens).toBe(3_000);
      expect(local(review(0, 0)).totals.tokens).toBe(1_000);
      expect(local(review(0, 1, 2)).totals.tokens).toBe(5_000);
      expect(pipeline.steps.map(({ sessionId, tokens }) => [sessionId, tokens])).toEqual([["session-1", 2_000], ["session-0", 1_000]]);
      expect(formatTotalsInline(pipeline.totals)).toContain("3.0K tok");
      expect(computeTodayTotals([pipeline], now).tokens).toBe(3_000);
      expect(local(review(0, 1, 1)).totals.tokens).toBe(3_000);
    } finally {
      rmSync(homeDir, { recursive: true, force: true });
    }
  });

  it("computes multi-round duration, extracts Claude/Codex transcript tokens, and hydrates remote rows", async () => {
    const dur = computeRoundsDurationMs(
      [
        { startedAt: "2026-12-08T10:00:00.000Z", endedAt: "2026-12-08T10:01:30.000Z", agent: "codex", result: null },
        { startedAt: "2026-12-08T10:05:00.000Z", endedAt: "2026-12-08T10:06:15.000Z", agent: "codex", result: null },
      ],
      { running: false },
    );
    expect(dur).toBe(165_000);

    const home = mkdtempSync(join(tmpdir(), "owlgate-tok-"));
    try {
      const wt = "/work/demo";
      const claudeDir = join(home, ".claude", "projects", "-work-demo");
      mkdirSync(claudeDir, { recursive: true });
      writeFileSync(
        join(claudeDir, "sess-a.jsonl"),
        [
          JSON.stringify({ timestamp: "2026-12-08T10:00:03.000Z", type: "user" }),
          JSON.stringify({ message: { id: "m1", usage: { input_tokens: 1000, output_tokens: 200 } } }),
          JSON.stringify({ message: { id: "m1", usage: { input_tokens: 1000, output_tokens: 500 } } }),
          JSON.stringify({ message: { id: "m2", usage: { input_tokens: 400, output_tokens: 100, cache_read_input_tokens: 2000 } } }),
        ].join("\n"),
        "utf8",
      );

      const startIso = "2026-12-08T10:00:00.000Z";
      const d = new Date(startIso);
      const codexDir = join(
        home,
        ".codex",
        "sessions",
        String(d.getFullYear()),
        String(d.getMonth() + 1).padStart(2, "0"),
        String(d.getDate()).padStart(2, "0"),
      );
      mkdirSync(codexDir, { recursive: true });
      writeFileSync(
        join(codexDir, "rollout-1.jsonl"),
        [
          JSON.stringify({ timestamp: "2026-12-08T10:00:05.000Z", type: "session_meta", payload: { cwd: wt } }),
          JSON.stringify({ type: "event_msg", payload: { type: "token_count", info: { total_token_usage: { total_tokens: 42_500 } } } }),
        ].join("\n"),
        "utf8",
      );

      const resolver = new LocalTranscriptTokenResolver(home);
      expect(
        resolver.resolveCaseRoundTranscripts(wt, [
          { agent: "claude", startedAt: startIso, endedAt: "2026-12-08T10:02:00.000Z", sessionId: null, terminalHandle: null },
        ]).caseTokens,
      ).toBe(4_000);
      expect(
        resolver.resolveCaseRoundTranscripts(wt, [
          { agent: "codex", startedAt: startIso, endedAt: "2026-12-08T10:02:00.000Z", sessionId: null, terminalHandle: null },
        ]).caseTokens,
      ).toBe(42_500);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });
});
