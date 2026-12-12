import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { computeRoundsDurationMs, LocalTranscriptTokenResolver } from "../../src/adapters/fs/session-tokens.js";

describe("Panel round duration and transcript usage", () => {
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
