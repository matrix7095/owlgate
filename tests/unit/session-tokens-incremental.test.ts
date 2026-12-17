import { appendFileSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  type JsonlUsageState, parseClaudeUsageTokens, parseClaudeUsageTokensIncremental, parsePiUsageTokensIncremental,
} from "../../src/adapters/fs/session-token-parsers.js";

const claudeLine = (id: string, input: number, output: number) =>
  `${JSON.stringify({ type: "assistant", message: { id, usage: { input_tokens: input, output_tokens: output } } })}\n`;

describe("incremental transcript token parsing", () => {
  let dir: string, file: string;
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "owlgate-tokens-inc-")); file = join(dir, "s.jsonl"); });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("matches a full parse after every append, including streamed updates to the same message id", () => {
    writeFileSync(file, `${JSON.stringify({ type: "user", message: { content: "hi" } })}\n`);
    let state: JsonlUsageState | null = null;
    const appends = [claudeLine("m1", 10, 1), claudeLine("m1", 10, 5), claudeLine("m2", 3, 3), "not json but has \"usage\"\n", claudeLine("m1", 10, 7)];
    for (const chunk of appends) {
      appendFileSync(file, chunk);
      const res = parseClaudeUsageTokensIncremental(file, state);
      expect(res.tokens).toBe(parseClaudeUsageTokens(file));
      state = res.state;
    }
    expect(state?.byId.get("m1")).toBe(17);
  });

  it("reads only the bytes appended since the last parse", () => {
    writeFileSync(file, claudeLine("a", 100, 0));
    const first = parseClaudeUsageTokensIncremental(file);
    const committed = first.state!.offset;
    appendFileSync(file, claudeLine("b", 5, 0));
    // A state whose head still matches is resumed from its offset: prove it by seeding a total the file
    // itself does not contain. A full re-read would return 105, the resumed parse keeps the seed.
    const seeded: JsonlUsageState = { ...first.state!, byId: new Map([["a", 1_000]]) };
    expect(parseClaudeUsageTokensIncremental(file, seeded).tokens).toBe(1_005);
    expect(parseClaudeUsageTokensIncremental(file, seeded).state!.offset).toBeGreaterThan(committed);
  });

  it("counts a trailing line without newline but re-reads it once it is finished", () => {
    writeFileSync(file, claudeLine("a", 1, 1));
    const partial = claudeLine("b", 2, 2).trimEnd();
    appendFileSync(file, partial.slice(0, 20));
    const mid = parseClaudeUsageTokensIncremental(file);
    expect(mid.tokens).toBe(2);
    appendFileSync(file, `${partial.slice(20)}`);
    const whole = parseClaudeUsageTokensIncremental(file, mid.state);
    expect(whole.tokens).toBe(6);
    appendFileSync(file, `\n${claudeLine("b", 2, 9)}`);
    expect(parseClaudeUsageTokensIncremental(file, whole.state).tokens).toBe(13);
  });

  it("starts over when the file was truncated or replaced", () => {
    writeFileSync(file, claudeLine("a", 50, 50) + claudeLine("b", 50, 50));
    const big = parseClaudeUsageTokensIncremental(file);
    expect(big.tokens).toBe(200);
    writeFileSync(file, claudeLine("c", 1, 0));
    expect(parseClaudeUsageTokensIncremental(file, big.state).tokens).toBe(1);

    const other = join(dir, "other.jsonl");
    const before = parseClaudeUsageTokensIncremental(file);
    writeFileSync(other, claudeLine("z", 7, 0) + claudeLine("y", 7, 0));
    renameSync(other, file);
    expect(parseClaudeUsageTokensIncremental(file, before.state).tokens).toBe(14);
  });

  it("works for pi transcripts and returns null for missing files", () => {
    writeFileSync(file, `${JSON.stringify({ type: "message", id: "x", message: { role: "assistant", usage: { totalTokens: 4 } } })}\n`);
    const one = parsePiUsageTokensIncremental(file);
    appendFileSync(file, `${JSON.stringify({ type: "usage", usage: { input: 1, output: 2 } })}\n`);
    expect(parsePiUsageTokensIncremental(file, one.state).tokens).toBe(7);
    expect(parseClaudeUsageTokensIncremental(join(dir, "missing.jsonl"))).toEqual({ tokens: null, state: null });
  });
});
