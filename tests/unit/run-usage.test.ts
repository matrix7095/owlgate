import { describe, expect, it } from "vitest";
import { BUILTIN_AGENT_TEMPLATES, extractJsonObject, findUntrustedAntigravityWorkspaceConfigs, parseTokenUsage } from "../../src/adapters/agent-cli/index.js";
import { capEffort, resolveEffectiveEffort } from "../../src/apps/cli/commands/worker-runner.js";
import { attachOrcaContext, buildLiveSnapshot, matchRunWorkspace } from "../../src/apps/plugin/snapshot.js";

describe("run usage", () => {
  it("parses token totals from Claude, Antigravity, OpenCode NDJSON and Codex output", () => {
    const claude = JSON.stringify({ result: "{}", usage: { input_tokens: 100, output_tokens: 20, cache_read_input_tokens: 5, cache_creation_input_tokens: 0 } });
    expect(parseTokenUsage(claude, "")).toBe(125);
    const agy = JSON.stringify({ status: "OK", response: "{}", usage: { input_tokens: 80, output_tokens: 20, thinking_tokens: 50, total_tokens: 150 } });
    expect(parseTokenUsage(agy, "")).toBe(150);
    const opencode = [
      JSON.stringify({ type: "text", part: { text: "{}" } }),
      JSON.stringify({ type: "step_finish", part: { tokens: { input: 200, output: 40, reasoning: 10, cache: { read: 50, write: 5 } } } }),
    ].join("\n");
    expect(parseTokenUsage(opencode, "")).toBe(305);
    expect(parseTokenUsage("done", "tokens used\n12,345\n")).toBe(12345);
    expect(parseTokenUsage("no usage here", "")).toBeNull();
  });

  it("extracts the final verdict JSON from multi-step OpenCode NDJSON and commentary braces", () => {
    const text = (t: string) => JSON.stringify({ type: "text", part: { text: t } });
    const stream = [
      text(`Draft:\n\`\`\`json\n${JSON.stringify({ summary: "intermediate" })}\n\`\`\``),
      text(JSON.stringify({ summary: "final" })),
      JSON.stringify({ type: "step_finish" }),
    ].join("\n");
    expect((extractJsonObject(stream) as { summary?: string } | null)?.summary).toBe("final");

    const unfenced = [
      text("Note: brace {example} in prose"),
      text(`Done:\n${JSON.stringify({ summary: "final-unfenced" })}`),
    ].join("\n");
    expect((extractJsonObject(unfenced) as { summary?: string } | null)?.summary).toBe("final-unfenced");

    // F5: an earlier fenced draft inside the final text event must not beat a later unfenced verdict object.
    const sameEvent = [
      text("Checking the diff"),
      text(`Draft:\n\`\`\`json\n${JSON.stringify({ summary: "draft" })}\n\`\`\`\nFinal:\n${JSON.stringify({ summary: "final" })}`),
    ].join("\n");
    expect((extractJsonObject(sameEvent) as { summary?: string } | null)?.summary).toBe("final");

    // F9: an unmatched opening brace in prose must not hide a valid fenced JSON verdict.
    expect(
      (extractJsonObject('The input ends with an opening brace {\n```json\n{"decision":"REJECTED","summary":"final","findings":[]}\n```') as { summary?: string } | null)?.summary,
    ).toBe("final");

    // F1: an OpenCode stream ending in an error or withdrawing a draft with plain text must return null.
    const erroredStream = [
      text(JSON.stringify({ decision: "APPROVED", summary: "draft" })),
      JSON.stringify({ type: "error", error: { message: "aborted" } }),
    ].join("\n");
    expect(extractJsonObject(erroredStream)).toBeNull();
    const withdrawnStream = [
      text(JSON.stringify({ decision: "APPROVED", summary: "draft" })),
      text("Actually I need to withdraw that draft."),
    ].join("\n");
    expect(extractJsonObject(withdrawnStream)).toBeNull();
    expect(extractJsonObject(JSON.stringify({ status: "ERROR", structured_output: { decision: "APPROVED" } }))).toBeNull();
    expect(extractJsonObject(JSON.stringify({ status: "CANCELED", structured_output: { decision: "APPROVED" } }))).toBeNull();
    expect(extractJsonObject(JSON.stringify({ status: "INTERRUPTED", response: '{"decision":"APPROVED"}' }))).toBeNull();
    expect(extractJsonObject(JSON.stringify({ status: "SUCCESS", response: '{"decision":"APPROVED"}' }))).toEqual({ decision: "APPROVED" });
  });

  it("carries branch, model, tokens and duration into recent runs", () => {
    const snap = buildLiveSnapshot({
      hostId: "local", hosts: [], repos: [], selectedRepo: null, compatible: true, protocolNotice: null, fallbackRuns: [],
      localCliPath: null, discoverySummary: "", refreshedAt: "",
      configShowData: {
        runs: [{ run_id: "r1", repo: "owlgate", gate: "release-qa", decision: "APPROVED", status: "completed", updated_at: "2026-12-06T10:00:00Z", branch: "feat", round: 2, agent: "claude", model: "claude-opus-5-5", tokens: 4200, duration_ms: 65_000, findings: 0 }],
      },
    });
    expect(snap.recentRuns[0]).toMatchObject({ branch: "feat", round: 2, agent: "claude", model: "claude-opus-5-5", tokens: 4200, durationMs: 65_000, findings: 0 });

    const roleSnap = buildLiveSnapshot({
      hostId: "local", hosts: [], repos: [], selectedRepo: null, compatible: true, protocolNotice: null, fallbackRuns: [],
      localCliPath: null, discoverySummary: "", refreshedAt: "2026-12-06T10:10:00Z",
      configShowData: {
        runs: [
          { run_id: "dec-1", repo: "owlgate", gate: "decision", status: "running", updated_at: "2026-12-06T10:09:00Z" },
          { run_id: "arb-1", repo: "owlgate", gate: "arbitration", status: "running", updated_at: "2026-12-06T10:08:00Z" },
          { run_id: "plan-1", repo: "owlgate", gate: "plan-review", status: "running", updated_at: "2026-12-06T10:07:00Z" },
          { run_id: "arb-esc", repo: "owlgate", gate: "arbitration", status: "escalated", decision: "ESCALATE_HUMAN", updated_at: "2026-12-06T10:06:00Z" },
        ],
      },
    });
    expect(roleSnap.activeRuns.map((r) => [r.runId, r.role])).toEqual([
      ["dec-1", "Oracle"],
      ["arb-1", "Arbitrator"],
      ["plan-1", "Planner"],
    ]);
    expect(roleSnap.pendingEscalations).toEqual([
      expect.objectContaining({ runId: "arb-esc", tier: "ARBITRATION" }),
    ]);
  });
});

describe("Orca run context", () => {
  const base = buildLiveSnapshot({
    hostId: "local", hosts: [], repos: [], selectedRepo: null, compatible: true, protocolNotice: null, fallbackRuns: [],
    localCliPath: null, discoverySummary: "", refreshedAt: "2026-12-06T10:10:00Z",
    configShowData: {
      runs: [
        { run_id: "a1", repo: "me/owlgate", gate: "release-qa", status: "running", updated_at: "2026-12-06T10:05:00Z", created_at: "2026-12-06T10:00:00Z", branch: "feat-x" },
        { run_id: "d1", repo: "me/owlgate", gate: "release-qa", decision: "APPROVED", status: "completed", updated_at: "2026-12-06T09:00:00Z", branch: "main" },
      ],
    },
  });
  const ctx = {
    workspaces: [
      { id: "w1", path: "/wt/feat-x", branch: "feat-x", project: "owlgate" },
      { id: "w2", path: "/src/owlgate", branch: "main", project: "owlgate" },
      { id: "w3", path: "/src/other", branch: "main", project: "other" },
    ],
    agentsByWorkspace: new Map([["w1", [{ terminalId: "t9", agent: "claude", state: "working" }]]]),
    sessions: [
      { workspaceId: "w2", createdAt: Date.parse("2026-12-06T08:00:00Z"), updatedAt: 0, messageCount: 10, totalTokens: 3000 },
      { workspaceId: "w2", createdAt: Date.parse("2026-12-06T09:30:00Z"), updatedAt: 0, messageCount: 4, totalTokens: 999 },
      { workspaceId: "w3", createdAt: Date.parse("2026-12-06T08:00:00Z"), updatedAt: 0, messageCount: 1, totalTokens: 50 },
    ],
  };

  it("needs a repo-name match when several workspaces share a branch", () => {
    expect(matchRunWorkspace(ctx, "me/owlgate", "main")).toBe("w2");
    expect(matchRunWorkspace(ctx, "me/unknown", "main")).toBeNull();
    expect(matchRunWorkspace(ctx, "me/owlgate", undefined)).toBeNull();
  });

  it("links active runs to the coding agent and sums only sessions before the verdict", () => {
    const snap = attachOrcaContext(base, ctx);
    expect(snap.activeRuns[0]).toMatchObject({ workspaceId: "w1", terminalId: "t9", authorAgent: "claude", authorState: "working", elapsedSec: 600 });
    expect(snap.recentRuns.find((r) => r.runId === "d1")).toMatchObject({ authorTokens: 3000, authorMessages: 10, authorSessions: 1 });
  });
});

describe("default reasoning effort", () => {
  it("passes no effort flag when the chain entry leaves effort unset", () => {
    const claude = BUILTIN_AGENT_TEMPLATES.find((t) => t.agent === "claude")!;
    const codex = BUILTIN_AGENT_TEMPLATES.find((t) => t.agent === "codex")!;
    const agy = BUILTIN_AGENT_TEMPLATES.find((t) => t.agent === "antigravity")!;
    const opencode = BUILTIN_AGENT_TEMPLATES.find((t) => t.agent === "opencode")!;
    expect(claude.buildArgs({ model: "opus", prompt: "" })).not.toContain("--effort");
    expect(codex.buildArgs({ model: "gpt-6.2-sol", prompt: "" }).join(" ")).not.toContain("model_reasoning_effort");
    expect(claude.buildArgs({ model: "opus", effort: "high", prompt: "" })).toContain("high");
    const agyArgs = agy.buildArgs({ model: "gemini-4-neon", prompt: "review this change" });
    expect(agy.binary).toBe("agy");
    expect(agyArgs).toContain("--mode");
    expect(agyArgs).toContain("plan");
    expect(agyArgs).toContain("--sandbox");
    expect(agyArgs).toContain("--settings");
    expect(agyArgs.slice(-2)).toEqual(["--print", "review this change"]);
    expect(agyArgs).not.toContain("--effort");
    expect(agy.buildArgs({ model: "gemini-4-neon", effort: "high", prompt: "hi" })).toContain("--effort");
    const ocDefault = opencode.buildArgs({ model: "magpie/codex/gpt-6-astra", prompt: "" });
    expect(opencode.binary).toBe("opencode");
    expect(ocDefault).toContain("--standalone");
    expect(ocDefault).toContain("plan");
    expect(ocDefault).toContain("magpie/codex/gpt-6-astra");
    expect(opencode.buildArgs({ model: "magpie/codex/gpt-6-astra", effort: "high", prompt: "" })).toContain("magpie/codex/gpt-6-astra#high");
    // Effort cap / explicit effort must override any existing inline #variant suffix.
    expect(opencode.buildArgs({ model: "openai/gpt-6.1-sol#xhigh", effort: capEffort(undefined, "medium"), prompt: "" }).at(-1)).toBe("openai/gpt-6.1-sol#medium");
    // F5 + F10: when promptPath is provided, Antigravity passes the protected file reference AND grants --add-dir for its parent run dir.
    const protectedAgyArgs = agy.buildArgs({ model: "gemini-4-neon", prompt: "secret diff nonce=123", promptPath: "/review/prompt.txt", schemaPath: "/review/schema.json" });
    expect(protectedAgyArgs.at(-1)).toContain("/review/prompt.txt");
    expect(protectedAgyArgs.join(" ")).not.toContain("nonce=123");
    expect(protectedAgyArgs).toContain("--add-dir");
    expect(protectedAgyArgs[protectedAgyArgs.indexOf("--add-dir") + 1]).toBe("/review");
    expect(protectedAgyArgs).toContain("/review/schema.json");
    const bigAgyArgs = agy.buildArgs({ model: "gemini-4-neon", prompt: "界".repeat(50_000), promptPath: "/review/prompt.txt" });
    expect(bigAgyArgs.at(-1)).toContain("/review/prompt.txt");
    expect(Buffer.byteLength(bigAgyArgs.at(-1)!, "utf8")).toBeLessThan(1024);
    expect(findUntrustedAntigravityWorkspaceConfigs(process.cwd())).toEqual([]);
    // F6 + F7 + F10: OpenCode delta caps do not synthesize a variant onto plain models, cap #xhigh/#max when capped, and preserve #max when uncapped.
    expect(resolveEffectiveEffort({ agent: "opencode", model: "openai/gpt-4.1", effortCap: "medium" })).toBeUndefined();
    expect(resolveEffectiveEffort({ agent: "opencode", model: "openai/gpt-6.1-sol#xhigh", effortCap: "medium" })).toBe("medium");
    expect(resolveEffectiveEffort({ agent: "opencode", model: "magpie/codex/gpt-6-astra#max", effortCap: "medium" })).toBe("medium");
    expect(resolveEffectiveEffort({ agent: "opencode", model: "magpie/codex/gpt-6-astra#max" })).toBeUndefined();
    expect(resolveEffectiveEffort({ agent: "opencode", model: "magpie/codex/gpt-6-astra", configuredEffort: "high", effortCap: "medium" })).toBe("medium");
  });

  it("pins the cap when a capped run has no explicit effort", () => {
    expect(capEffort(undefined)).toBeUndefined();
    expect(capEffort(undefined, "medium")).toBe("medium");
    expect(capEffort("xhigh", "medium")).toBe("medium");
  });
});
