import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { SqliteV1Store } from "../../src/adapters/sqlite/store.js";
import { makeCaseRecord, makeRoundRecord } from "../../src/apps/cli/commands/review-helpers.js";
import { listDiagnosticRounds } from "../../src/apps/plugin/worker/review-diagnostics.js";
import { readReviewTrace } from "../../src/apps/plugin/worker/review-trace.js";

const homes: string[] = [];
function home() {
  const root = mkdtempSync(join(tmpdir(), "owl-review-"));
  homes.push(root);
  return root;
}
afterEach(() => { for (const dir of homes.splice(0)) rmSync(dir, { recursive: true, force: true }); });

const startedAt = "2026-12-09T12:00:00Z", timestamp = "2026-12-09T12:00:01Z", endedAt = "2026-12-09T12:00:05Z";
const sessionId = "25ef3d4a-86df-41ff-99ac-6227fc4c239b";
const round = makeRoundRecord({ caseId: "case-private", round: 2, trigger: "manual", reason: "test", startedAt, endedAt,
  agent: "codex", sessionId, headSha: "f".repeat(40), orcaTaskId: "task_private", orcaDispatchId: "ctx_private" });
const prompt = "Your task ID is: task_private\nctx_private\n- case_id: `case-private`\n- round: `2`\n- base_sha: `abc`\n- head_sha: `" + round.headSha + "`";
const input = { type: "message", role: "user", content: [{ text: prompt, type: "input_text" }] };
const call = { type: "function_call", name: "exec_command", arguments: "private command", call_id: "private-1" };
const result = { type: "function_call_output", call_id: "private-1", output: "Process exited with code 0\nprivate data" };
function codex(dir: string, rows: unknown[], suffix = "") {
  const date = new Date(startedAt);
  const path = join(dir, ".codex/sessions", String(date.getFullYear()), "12", String(date.getDate()).padStart(2, "0"));
  mkdirSync(path, { recursive: true });
  writeFileSync(join(path, "rollout-" + suffix + sessionId + ".jsonl"), rows.map((payload) =>
    JSON.stringify({ timestamp, type: "response_item", payload })).join("\n"));
}

describe("on-demand review evidence", () => {
  it("counts dispatched reviewer rounds only, including untimed failures, without creating a missing ledger", () => {
    const file = join(home(), "test.db"), now = Date.parse(endedAt);
    expect(listDiagnosticRounds(file, now)).toBeNull();
    expect(existsSync(file)).toBe(false);
    const db = new SqliteV1Store(file);
    try {
      db.upsertCase(makeCaseRecord({ caseId: round.caseId, role: "reviewer", kind: "review", repo: "fixture/demo",
        branch: "feature", worktreePath: "/repo/demo", status: "pass", round: 4 }));
      for (const [i, item] of [{ verdict: "BLOCK" }, { skipped: true }, { verdict: "PASS", carried_forward_from: "a" }, null].entries()) {
        db.upsertRound({ ...round, round: i + 1, result: JSON.stringify(item), endedAt: item ? endedAt : null });
      }
    } finally { db.close(); }
    expect(listDiagnosticRounds(file, now)).toMatchObject([{ repo: "fixture/demo", round: 1, durationMs: 5000, outcome: "BLOCK" }, { round: 4, durationMs: null, outcome: null }]);
  });

  it("slices a reused session, excludes raw fields, and only opts in to allowlisted status lines", async () => {
    const dir = home();
    codex(dir, [call, input, call, result, { ...call, call_id: "private-2" }, { ...input, content: [{ text: "another task" }] }, call]);
    const trace = await readReviewTrace(round, false, dir);
    expect(trace.events).toMatchObject([{ kind: "tool", atMs: 1000, call: 1 }, { kind: "result", call: 1 }, { kind: "tool", repeatedCall: 1 }]);
    expect(trace.excerpts).toBeUndefined();
    const expanded = await readReviewTrace(round, true, dir);
    expect(expanded.excerpts).toEqual([{ event: 2, text: "Process exited with code 0" }]);
    expect(JSON.stringify(expanded)).not.toMatch(/private|task_|ctx_|command|rollout/);
    codex(dir, [input, call], "duplicate-");
    expect((await readReviewTrace(round, true, dir)).reason).toBe("ambiguous");
  });

  it("declines spoofed markers, duplicate task headers, mismatched targets and unsupported clients", async () => {
    const dir = home();
    codex(dir, [{ ...result, output: prompt }, call]);
    expect((await readReviewTrace(round, true, dir)).events).toEqual([]);
    codex(dir, [input, call, input]);
    expect((await readReviewTrace(round, true, dir)).reason).toBe("ambiguous");
    expect((await readReviewTrace({ ...round, headSha: "b".repeat(40) }, false, dir)).events).toEqual([]);
    expect((await readReviewTrace({ ...round, agent: "other" }, false, dir)).reason).toBe("unsupported");
  });

  it("reads Antigravity tool categories and token fields once, never reasoning or command text", async () => {
    const dir = home(), path = join(dir, ".gemini/antigravity-cli/brain", sessionId, ".system_generated/logs");
    mkdirSync(path, { recursive: true });
    const model = { type: "PLANNER_RESPONSE", source: "MODEL", step_index: 1, input_tokens: 42, output_tokens: 8, cache_read_tokens: 20,
      thinking: "private", tool_calls: [{ name: "view_file", args: { path: "private" } }] };
    writeFileSync(join(path, "transcript_full.jsonl"), [{ type: "USER_INPUT", source: "USER_EXPLICIT", content: prompt }, model,
      model].map((step) => JSON.stringify({ ...step, created_at: timestamp })).join("\n"));
    const trace = await readReviewTrace({ ...round, agent: "antigravity" }, true, dir);
    expect(trace.events).toMatchObject([{ kind: "tool", tool: "read" }, { kind: "usage", input: 42, output: 8, cacheRead: 20 }]);
    expect(JSON.stringify(trace)).not.toContain("private");
    const file = join(path, "transcript_full.jsonl");
    utimesSync(file, new Date(endedAt), new Date(endedAt));
    const missingId = { ...round, agent: "antigravity", sessionId: null };
    expect(await readReviewTrace(missingId, true, dir)).toEqual(trace);
    expect((await readReviewTrace({ ...missingId, orcaDispatchId: "ctx_priv" }, true, dir)).events).toEqual([]);
  });

  it("does not follow transcript root links outside the home", async () => {
    const dir = home(), other = home();
    codex(other, [input, call]);
    symlinkSync(join(other, ".codex"), join(dir, ".codex"), "junction");
    expect((await readReviewTrace(round, true, dir)).events).toEqual([]);
  });
});
