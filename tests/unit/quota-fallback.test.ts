import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PicomatchGlobMatcher } from "../../src/adapters/fs/l2-rules.js";
import { loadPolicy } from "../../src/adapters/fs/policy.js";
import { applyPolicyPatch, findRedundantRepoOverrides, promotePolicyKeys, unsetPolicyKeys } from "../../src/adapters/fs/policy-writer.js";
import { parseOrcaRateLimits } from "../../src/adapters/orca-cli/index.js";
import { runCli } from "../../src/apps/cli/index.js";
import type { OwlGatePolicy } from "../../src/contracts/index.js";
import { decide, pickModel, pickOracleModel, type AvailableModel } from "../../src/kernel/policy.js";
import { classifyModelQuota, computeRemainingPctFromUsed, resolveModelQuotaFromSnapshots, resolveQuotaConfig } from "../../src/kernel/quota.js";
import type { OrcaAgentQuotaSnapshot } from "../../src/ports/orca.js";

const glob = new PicomatchGlobMatcher();

const BASE_POLICY: OwlGatePolicy = {
  version: 1,
  cross_family: { reviewer: "prefer_cross", oracle: "prefer_cross" },
  roles: {
    reviewer: [
      { agent: "claude", model: "claude-opus-5-5", effort: "high" },
      { agent: "antigravity", model: "gemini-4-carbon", effort: "high" },
      { agent: "codex", model: "gpt-6.2-astra", effort: "high" },
    ],
    oracle: [
      { agent: "claude", model: "claude-opus-5-5", effort: "xhigh" },
      { agent: "antigravity", model: "gemini-4-carbon", effort: "xhigh" },
      { agent: "antigravity", model: "claude-opus-5-5", effort: "xhigh" },
    ],
  },
  quota: {
    agents: {
      claude: { session: 20, weekly: 10 },
      antigravity: { session: 20, weekly: 15 },
      codex: { weekly: 10 },
    },
  },
  rules: [
    { when: { risk: "L2" }, then: { action: "human" } },
    { when: { paths: ["special/**"] }, then: { action: "review", model: "gpt-6.2-astra" } },
    { default: null, then: { action: "review" } },
  ],
};

describe("parseOrcaRateLimits & resolveModelQuotaFromSnapshots", () => {
  it("parses claude, codex, antigravity dual-pool buckets, opencodeGo alias, and future providers", () => {
    const futureReset = 2_000_000_000_000;
    const raw = JSON.stringify({
      ok: true,
      result: {
        rateLimits: {
          claude: {
            provider: "claude",
            status: "ok",
            session: { usedPercent: 4, windowMinutes: 300, resetsAt: futureReset },
            weekly: { usedPercent: 87, windowMinutes: 10080, resetsAt: futureReset },
            fableWeekly: { usedPercent: 92, windowMinutes: 10080, resetsAt: futureReset },
            updatedAt: 1_900_000_000_000,
          },
          codex: {
            provider: "codex",
            status: "ok",
            session: null,
            weekly: { usedPercent: 0, windowMinutes: 10080, resetsAt: futureReset },
          },
          antigravity: {
            provider: "antigravity",
            status: "ok",
            session: { usedPercent: 3, windowMinutes: 300, resetsAt: futureReset },
            weekly: { usedPercent: 47, windowMinutes: 10080, resetsAt: futureReset },
            buckets: [
              { id: "gemini-weekly", group: "Gemini Models", usedPercent: 90, windowMinutes: 10080, resetsAt: futureReset },
              { id: "gemini-5h", group: "Gemini Models", usedPercent: 3, windowMinutes: 300, resetsAt: futureReset },
              { id: "3p-weekly", group: "Claude and GPT models", usedPercent: 0, windowMinutes: 10080, resetsAt: futureReset },
              { id: "3p-5h", group: "Claude and GPT models", usedPercent: 0, windowMinutes: 300, resetsAt: futureReset },
            ],
          },
          opencodeGo: { provider: "opencode-go", status: "unavailable", session: null, weekly: null },
          kimi: { provider: "kimi", status: "ok", session: { usedPercent: 25, windowMinutes: 300, resetsAt: futureReset }, weekly: null },
          claudeTarget: { runtime: "host", wslDistro: null },
          inactiveClaudeAccounts: [],
          minimaxCookieConfigured: false,
        },
      },
    });

    const parsed = parseOrcaRateLimits(raw);
    const byAgent = new Map(parsed.map((p) => [p.agent, p]));
    expect(byAgent.get("claude")?.weekly?.remainingPct).toBe(13);
    expect(byAgent.get("claude")?.session?.remainingPct).toBe(96);
    expect(byAgent.get("codex")?.session).toBeNull();
    expect(byAgent.get("codex")?.weekly?.remainingPct).toBe(100);
    expect(byAgent.get("opencode")?.status).toBe("unavailable");
    expect(byAgent.get("kimi")?.session?.remainingPct).toBe(75);
    expect(byAgent.get("claude")?.failureKind).toBeUndefined();

    const staleRaw = JSON.stringify({
      ok: true,
      result: {
        rateLimits: {
          claude: {
            provider: "claude",
            status: "error",
            session: null,
            weekly: null,
            usageMetadata: { failureKind: "stale-token" },
          },
          opencodeGo: {
            provider: "opencode-go",
            status: "unavailable",
            session: null,
            weekly: null,
            usageMetadata: { failureKind: "missing-credentials" },
          },
          codex: {
            provider: "codex",
            status: "error",
            session: null,
            weekly: null,
            usageMetadata: { failureKind: "   " },
          },
        },
      },
    });
    const staleByAgent = new Map(parseOrcaRateLimits(staleRaw).map((p) => [p.agent, p]));
    expect(staleByAgent.get("claude")?.status).toBe("error");
    expect(staleByAgent.get("claude")?.failureKind).toBe("stale-token");
    expect(staleByAgent.get("opencode")?.failureKind).toBe("missing-credentials");
    expect(staleByAgent.get("codex")?.failureKind).toBeUndefined();

    const nowMs = 1_900_000_000_000;
    const agyGemini = resolveModelQuotaFromSnapshots("antigravity", "gemini-4-carbon", "gemini", parsed, nowMs);
    const agyOpus = resolveModelQuotaFromSnapshots("antigravity", "claude-opus-5-5", "claude", parsed, nowMs);
    expect(agyGemini?.weeklyRemainingPct).toBe(10);
    expect(agyGemini?.poolLabel).toBe("Gemini");
    expect(agyOpus?.weeklyRemainingPct).toBe(100);
    expect(agyOpus?.poolLabel).toBe("Claude/GPT");

    const claudeFable = resolveModelQuotaFromSnapshots("claude", "claude-fable-1", "claude", parsed, nowMs);
    expect(claudeFable?.weeklyRemainingPct).toBe(8);
  });

  it("F2: evaluates both Claude general weekly and fableWeekly at selection time plus shared monthly cap", () => {
    const nowMs = 1_900_000_000_000;
    const past = nowMs - 60_000;
    const future = nowMs + 60_000;
    const mkRaw = (claudeObj: Record<string, unknown>) =>
      JSON.stringify({ ok: true, result: { rateLimits: { claude: { provider: "claude", status: "ok", ...claudeObj } } } });

    // Ordering 1: general weekly 100% (future reset) + fableWeekly 100% (past reset) -> Fable must be exhausted
    const s1 = parseOrcaRateLimits(mkRaw({
      session: { usedPercent: 5, windowMinutes: 300, resetsAt: future },
      weekly: { usedPercent: 100, windowMinutes: 10080, resetsAt: future },
      fableWeekly: { usedPercent: 100, windowMinutes: 10080, resetsAt: past },
    }));
    const q1 = resolveModelQuotaFromSnapshots("claude", "claude-fable-1", "claude", s1, nowMs);
    expect(classifyModelQuota(q1, { session: 20, weekly: 10 }).state).toBe("exhausted");

    // Ordering 2: general weekly 100% (past reset) + fableWeekly 100% (future reset) -> Fable exhausted, non-Fable healthy
    const s2 = parseOrcaRateLimits(mkRaw({
      session: { usedPercent: 5, windowMinutes: 300, resetsAt: future },
      weekly: { usedPercent: 100, windowMinutes: 10080, resetsAt: past },
      fableWeekly: { usedPercent: 100, windowMinutes: 10080, resetsAt: future },
    }));
    const q2Fable = resolveModelQuotaFromSnapshots("claude", "claude-fable-1", "claude", s2, nowMs);
    const q2Opus = resolveModelQuotaFromSnapshots("claude", "claude-opus-5-5", "claude", s2, nowMs);
    expect(classifyModelQuota(q2Fable, { session: 20, weekly: 10 }).state).toBe("exhausted");
    expect(classifyModelQuota(q2Opus, { session: 20, weekly: 10 }).state).toBe("healthy");

    // Shared monthly 100% while both weekly caps healthy -> Fable must be exhausted
    const s3 = parseOrcaRateLimits(mkRaw({
      session: { usedPercent: 5, windowMinutes: 300, resetsAt: future },
      weekly: { usedPercent: 10, windowMinutes: 10080, resetsAt: future },
      fableWeekly: { usedPercent: 10, windowMinutes: 10080, resetsAt: future },
      monthly: { usedPercent: 100, windowMinutes: 43200, resetsAt: future },
    }));
    const q3Fable = resolveModelQuotaFromSnapshots("claude", "claude-fable-1", "claude", s3, nowMs);
    expect(classifyModelQuota(q3Fable, { session: 20, weekly: 10 }).state).toBe("exhausted");

    // Selection check: exhausted Fable is skipped in decide() while healthy non-Fable or next candidate wins
    const fablePolicy: OwlGatePolicy = {
      ...BASE_POLICY,
      roles: {
        ...BASE_POLICY.roles,
        reviewer: [
          { agent: "claude", model: "claude-fable-1", effort: "high" },
          { agent: "claude", model: "claude-opus-5-5", effort: "high" },
        ],
      },
    };
    const d = decide(fablePolicy, {
      event: "manual",
      changedFiles: [{ path: "src/a.ts", added: 3, deleted: 0 }],
      risk: "L0",
      authorAgent: "codex",
      authorFamily: "openai",
      available: [
        { agent: "claude", model: "claude-fable-1", family: "claude", ...(q2Fable ? { quota: q2Fable } : {}) },
        { agent: "claude", model: "claude-opus-5-5", family: "claude", ...(q2Opus ? { quota: q2Opus } : {}) },
      ],
      reviewState: null,
    }, glob);
    expect(d.action).toBe("review");
    if (d.action === "review") expect(d.pick.model).toBe("claude-opus-5-5");
  });

  it("F3: never borrows top-level Antigravity quota across families when bucket data exists, while keeping legacy fallback", () => {
    const nowMs = 1_900_000_000_000;
    const future = nowMs + 60_000;

    // Gemini-only bucket (exhausted) with mirrored exhausted top-level weekly -> 3p (Claude/GPT) must fail-open healthy
    const geminiOnly = parseOrcaRateLimits(JSON.stringify({
      ok: true,
      result: {
        rateLimits: {
          antigravity: {
            provider: "antigravity",
            status: "ok",
            session: { usedPercent: 100, windowMinutes: 300, resetsAt: future },
            weekly: { usedPercent: 100, windowMinutes: 10080, resetsAt: future },
            buckets: [{ id: "gemini-weekly", group: "Gemini Models", usedPercent: 100, windowMinutes: 10080, resetsAt: future }],
          },
        },
      },
    }));
    const qGem = resolveModelQuotaFromSnapshots("antigravity", "gemini-4-carbon", "gemini", geminiOnly, nowMs);
    const q3p = resolveModelQuotaFromSnapshots("antigravity", "claude-opus-5-5", "claude", geminiOnly, nowMs);
    expect(classifyModelQuota(qGem, { session: 20, weekly: 15 }).state).toBe("exhausted");
    expect(q3p).toBeUndefined();
    expect(classifyModelQuota(q3p, { session: 20, weekly: 15 }).state).toBe("healthy");

    // Oracle picks Antigravity Claude when Gemini-only bucket is exhausted
    const agyPolicy: OwlGatePolicy = {
      ...BASE_POLICY,
      roles: {
        ...BASE_POLICY.roles,
        oracle: [
          { agent: "antigravity", model: "gemini-4-carbon", effort: "xhigh" },
          { agent: "antigravity", model: "claude-opus-5-5", effort: "xhigh" },
        ],
      },
    };
    const oPick = pickOracleModel(agyPolicy, [
      { agent: "antigravity", model: "gemini-4-carbon", family: "gemini", ...(qGem ? { quota: qGem } : {}) },
      { agent: "antigravity", model: "claude-opus-5-5", family: "claude", ...(q3p ? { quota: q3p } : {}) },
    ], { authorFamily: "openai" });
    expect(oPick?.model).toBe("claude-opus-5-5");

    // 3p-only bucket (exhausted) -> Gemini must fail-open healthy
    const threePOnly = parseOrcaRateLimits(JSON.stringify({
      ok: true,
      result: {
        rateLimits: {
          antigravity: {
            provider: "antigravity",
            status: "ok",
            weekly: { usedPercent: 100, windowMinutes: 10080, resetsAt: future },
            buckets: [{ id: "3p-weekly", group: "Claude and GPT models", usedPercent: 100, windowMinutes: 10080, resetsAt: future }],
          },
        },
      },
    }));
    expect(resolveModelQuotaFromSnapshots("antigravity", "gemini-4-carbon", "gemini", threePOnly, nowMs)).toBeUndefined();
    expect(classifyModelQuota(resolveModelQuotaFromSnapshots("antigravity", "claude-opus-5-5", "claude", threePOnly, nowMs), { session: 20, weekly: 15 }).state).toBe("exhausted");

    // Legacy snapshot with NO buckets -> uses top-level weekly for both families
    const legacy = parseOrcaRateLimits(JSON.stringify({
      ok: true,
      result: {
        rateLimits: {
          antigravity: {
            provider: "antigravity",
            status: "ok",
            weekly: { usedPercent: 100, windowMinutes: 10080, resetsAt: future },
          },
        },
      },
    }));
    expect(classifyModelQuota(resolveModelQuotaFromSnapshots("antigravity", "gemini-4-carbon", "gemini", legacy, nowMs), { session: 20, weekly: 15 }).state).toBe("exhausted");
    expect(classifyModelQuota(resolveModelQuotaFromSnapshots("antigravity", "claude-opus-5-5", "claude", legacy, nowMs), { session: 20, weekly: 15 }).state).toBe("exhausted");
  });

  it("ignores expired resetsAt windows and does not round 99.6% used to exhausted 0%", () => {
    expect(computeRemainingPctFromUsed(99.6)).toEqual({ remainingPct: 1, exhausted: false });
    expect(computeRemainingPctFromUsed(100)).toEqual({ remainingPct: 0, exhausted: true });

    const snapshots: readonly OrcaAgentQuotaSnapshot[] = [
      {
        agent: "claude",
        status: "ok",
        session: { remainingPct: 0, usedPercent: 100, windowMinutes: 300, resetsAt: 1000 },
        weekly: { remainingPct: 50, usedPercent: 50, windowMinutes: 10080, resetsAt: 5000 },
      },
    ];
    const resolved = resolveModelQuotaFromSnapshots("claude", "claude-opus-5-5", "claude", snapshots, 2000);
    expect(resolved?.sessionRemainingPct).toBeUndefined();
    expect(resolved?.weeklyRemainingPct).toBe(50);
    expect(classifyModelQuota(resolved, { session: 20, weekly: 10 }).state).toBe("healthy");
  });

  it("fails open on malformed JSON", () => {
    expect(parseOrcaRateLimits("not-json")).toEqual([]);
  });
});

describe("quota-aware decide, pickOracleModel, and sticky sessions", () => {
  const mkAvail = (overrides: Partial<Record<string, AvailableModel["quota"]>> = {}): AvailableModel[] => [
    { agent: "claude", model: "claude-opus-5-5", family: "claude", ...(overrides["claude"] ? { quota: overrides["claude"] } : {}) },
    { agent: "antigravity", model: "gemini-4-carbon", family: "gemini", ...(overrides["agy-gemini"] ? { quota: overrides["agy-gemini"] } : {}) },
    { agent: "antigravity", model: "claude-opus-5-5", family: "claude", ...(overrides["agy-3p"] ? { quota: overrides["agy-3p"] } : {}) },
    { agent: "codex", model: "gpt-6.2-astra", family: "openai", ...(overrides["codex"] ? { quota: overrides["codex"] } : {}) },
  ];

  it("prioritizes quota headroom over prefer_cross (healthy same-family beats degraded cross-family)", () => {
    // Author is openai; cross-family candidates (claude, antigravity/gemini) are both degraded; same-family codex is healthy
    const avail = mkAvail({
      claude: { sessionRemainingPct: 15, weeklyRemainingPct: 50 }, // < 20% session -> degraded
      "agy-gemini": { sessionRemainingPct: 80, weeklyRemainingPct: 10, poolLabel: "Gemini" }, // < 15% weekly -> degraded
      codex: { weeklyRemainingPct: 90 }, // healthy
    });
    const d = decide(BASE_POLICY, {
      event: "manual",
      changedFiles: [{ path: "src/app.ts", added: 10, deleted: 2 }],
      risk: "L0",
      authorAgent: "codex",
      authorFamily: "openai",
      available: avail,
      reviewState: null,
    }, glob);
    expect(d.action).toBe("review");
    if (d.action === "review") {
      expect(d.pick.agent).toBe("codex");
      expect(d.pick.crossFamily).toBe(false);
      expect(d.reason).toContain("Skipped due to quota");
    }
  });

  it("never breaks require_cross even when same-family is healthy and cross-family is degraded", () => {
    const reqPolicy: OwlGatePolicy = { ...BASE_POLICY, cross_family: { reviewer: "require_cross", oracle: "require_cross" } };
    const avail = mkAvail({
      claude: { sessionRemainingPct: 12, weeklyRemainingPct: 50 }, // degraded cross-family
      "agy-gemini": { sessionRemainingPct: 0, sessionExhausted: true, weeklyRemainingPct: 50, poolLabel: "Gemini" }, // exhausted
      codex: { weeklyRemainingPct: 100 }, // healthy same-family
    });
    const d = decide(reqPolicy, {
      event: "manual",
      changedFiles: [{ path: "src/app.ts", added: 5, deleted: 0 }],
      risk: "L0",
      authorAgent: "codex",
      authorFamily: "openai",
      available: avail,
      reviewState: null,
    }, glob);
    expect(d.action).toBe("review");
    if (d.action === "review") {
      expect(d.pick.agent).toBe("claude");
      expect(d.pick.crossFamily).toBe(true);
      expect(d.pick.quotaFallback).toBe(true);
    }
  });

  it("hard-skips 0% exhausted candidates and returns no_model when every candidate is exhausted", () => {
    const avail = mkAvail({
      claude: { weeklyRemainingPct: 0, weeklyExhausted: true },
      "agy-gemini": { sessionRemainingPct: 0, sessionExhausted: true },
      codex: { weeklyRemainingPct: 0, weeklyExhausted: true },
    });
    const d = decide(BASE_POLICY, {
      event: "manual",
      changedFiles: [{ path: "src/app.ts", added: 5, deleted: 0 }],
      risk: "L0",
      authorAgent: null,
      authorFamily: null,
      available: avail,
      reviewState: null,
    }, glob);
    expect(d.action).toBe("no_model");
    expect(d.reason).toContain("exhausted");
  });

  it("isolates Antigravity dual pools so degraded Gemini does not block healthy Antigravity Opus", () => {
    const avail = mkAvail({
      claude: { weeklyRemainingPct: 5 }, // degraded (<10)
      "agy-gemini": { weeklyRemainingPct: 10, poolLabel: "Gemini" }, // degraded (<15)
      "agy-3p": { sessionRemainingPct: 100, weeklyRemainingPct: 100, poolLabel: "Claude/GPT" }, // healthy!
    });
    const pick = pickOracleModel(BASE_POLICY, avail, { authorFamily: "openai" });
    expect(pick?.agent).toBe("antigravity");
    expect(pick?.model).toBe("claude-opus-5-5");
    expect(pick?.quotaFallback).toBeUndefined();
    expect(pick?.quotaNote).toContain("antigravity/gemini-4-carbon");
  });

  it("keeps a degraded previous reviewer sticky only when quota degradation is the sole reason the pick changed", () => {
    const availDegraded = mkAvail({
      claude: { sessionRemainingPct: 12, weeklyRemainingPct: 50 }, // degraded
      "agy-gemini": { sessionRemainingPct: 90, weeklyRemainingPct: 90, poolLabel: "Gemini" }, // healthy
    });
    // (a) Degraded previous model stays sticky when alive and within rotation limits
    const sticky = decide(BASE_POLICY, {
      event: "manual",
      changedFiles: [{ path: "src/app.ts", added: 10, deleted: 2 }],
      risk: "L0",
      authorAgent: "codex",
      authorFamily: "openai",
      available: availDegraded,
      reviewState: { round: 1, reviewerAlive: true, totalTokens: 50_000, agent: "claude", model: "claude-opus-5-5" },
    }, glob);
    expect(sticky.action).toBe("review");
    if (sticky.action === "review") {
      expect(sticky.pick.agent).toBe("claude");
      expect(sticky.pick.crossFamily).toBe(true);
      expect(sticky.reuseSession).toBe(true);
      expect(sticky.reason).toContain("Reusing live session");
    }

    // (b) Exhausted (0%) previous model breaks stickiness
    const availExhausted = mkAvail({
      claude: { sessionRemainingPct: 0, sessionExhausted: true, weeklyRemainingPct: 50 },
      "agy-gemini": { sessionRemainingPct: 90, weeklyRemainingPct: 90, poolLabel: "Gemini" },
    });
    const brokenExhausted = decide(BASE_POLICY, {
      event: "manual",
      changedFiles: [{ path: "src/app.ts", added: 10, deleted: 2 }],
      risk: "L0",
      authorAgent: "codex",
      authorFamily: "openai",
      available: availExhausted,
      reviewState: { round: 1, reviewerAlive: true, totalTokens: 50_000, agent: "claude", model: "claude-opus-5-5" },
    }, glob);
    expect(brokenExhausted.action).toBe("review");
    if (brokenExhausted.action === "review") {
      expect(brokenExhausted.pick.agent).toBe("antigravity");
      expect(brokenExhausted.reuseSession).toBe(false);
    }

    // (c) Rule `then.model` change across rounds breaks stickiness
    const brokenRule = decide(BASE_POLICY, {
      event: "manual",
      changedFiles: [{ path: "special/file.ts", added: 10, deleted: 2 }],
      risk: "L0",
      authorAgent: "codex",
      authorFamily: "openai",
      available: availDegraded,
      reviewState: { round: 1, reviewerAlive: true, totalTokens: 50_000, agent: "claude", model: "claude-opus-5-5" },
    }, glob);
    expect(brokenRule.action).toBe("review");
    if (brokenRule.action === "review") {
      expect(brokenRule.pick.model).toBe("gpt-6.2-astra");
      expect(brokenRule.reuseSession).toBe(false);
    }

    // (d) Candidate reorder breaks stickiness
    const reordered: OwlGatePolicy = {
      ...BASE_POLICY,
      roles: {
        ...BASE_POLICY.roles,
        reviewer: [
          { agent: "antigravity", model: "gemini-4-carbon", effort: "high" },
          { agent: "claude", model: "claude-opus-5-5", effort: "high" },
          { agent: "codex", model: "gpt-6.2-astra", effort: "high" },
        ],
      },
    };
    const brokenReorder = decide(reordered, {
      event: "manual",
      changedFiles: [{ path: "src/app.ts", added: 10, deleted: 2 }],
      risk: "L0",
      authorAgent: "codex",
      authorFamily: "openai",
      available: availDegraded,
      reviewState: { round: 1, reviewerAlive: true, totalTokens: 50_000, agent: "claude", model: "claude-opus-5-5" },
    }, glob);
    expect(brokenReorder.action).toBe("review");
    if (brokenReorder.action === "review") {
      expect(brokenReorder.pick.agent).toBe("antigravity");
      expect(brokenReorder.reuseSession).toBe(false);
    }

    // (e) Rotation limits still break stickiness
    const brokenRotate = decide(BASE_POLICY, {
      event: "manual",
      changedFiles: [{ path: "src/app.ts", added: 10, deleted: 2 }],
      risk: "L0",
      authorAgent: "codex",
      authorFamily: "openai",
      available: availDegraded,
      reviewState: { round: 3, reviewerAlive: true, totalTokens: 50_000, agent: "claude", model: "claude-opus-5-5" },
    }, glob);
    expect(brokenRotate.action).toBe("review");
    if (brokenRotate.action === "review") {
      expect(brokenRotate.pick.agent).toBe("antigravity");
      expect(brokenRotate.reuseSession).toBe(false);
    }

    // (f) Legacy null agent/model never enters sticky branch
    const legacyNull = decide(BASE_POLICY, {
      event: "manual",
      changedFiles: [{ path: "src/app.ts", added: 10, deleted: 2 }],
      risk: "L0",
      authorAgent: "codex",
      authorFamily: "openai",
      available: availDegraded,
      reviewState: { round: 1, reviewerAlive: true, totalTokens: null, agent: null, model: null },
    }, glob);
    expect(legacyNull.action).toBe("review");
    if (legacyNull.action === "review") {
      expect(legacyNull.pick.agent).toBe("antigravity");
    }
  });

  it("keeps pickModel backward compatible when quotaConfig is omitted", () => {
    const p = pickModel(BASE_POLICY.roles.reviewer, mkAvail({ claude: { sessionRemainingPct: 5 } }), null, "high");
    expect(p?.agent).toBe("claude");
    const pWithCfg = pickModel(BASE_POLICY.roles.reviewer, mkAvail({ claude: { sessionRemainingPct: 5 } }), null, "high", undefined, resolveQuotaConfig(BASE_POLICY));
    expect(pWithCfg?.agent).toBe("antigravity");
  });
});

describe("policy overlay persistence and CLI `owlgate quotas`", () => {
  it("merges, overrides with 0, detects redundancy, rejects uppercase keys, and promotes quota.agents", () => {
    const base = mkdtempSync(join(tmpdir(), "owlgate-quota-pol-"));
    try {
      const globalPath = join(base, "global", "policy.yaml");
      const repoRoot = join(base, "repo");
      mkdirSync(repoRoot, { recursive: true });
      const env = { OWLGATE_GLOBAL_POLICY_PATH: globalPath };

      const wGlobal = applyPolicyPatch({
        scope: "global",
        env,
        patch: { quota: { agents: { claude: { session: 20, weekly: 10 }, antigravity: { session: 15, weekly: 15 } } } },
      });
      expect(wGlobal.ok).toBe(true);

      // Repo explicitly overrides claude to { session: 0, weekly: 0 } while inheriting antigravity
      const wRepo = applyPolicyPatch({
        scope: "repo",
        repoRoot,
        env,
        patch: { quota: { agents: { claude: { session: 0, weekly: 0 }, codex: { weekly: 10 } } } },
      });
      expect(wRepo.ok).toBe(true);

      const loaded = loadPolicy(repoRoot, { env });
      expect(loaded.ok).toBe(true);
      if (loaded.ok) {
        const cfg = resolveQuotaConfig(loaded.policy);
        expect(cfg.agents["claude"]).toEqual({ session: 0, weekly: 0 });
        expect(cfg.agents["antigravity"]).toEqual({ session: 15, weekly: 15 });
        expect(cfg.agents["codex"]).toEqual({ session: 0, weekly: 10 });
        expect(loaded.fieldSources["quota.agents.claude"]).toBe("repo");
        expect(loaded.fieldSources["quota.agents.antigravity"]).toBe("global");
      }

      // Redundant detection
      const lower = loadPolicy(repoRoot, { env, repoPolicyOverride: null });
      expect(lower.ok).toBe(true);
      if (lower.ok) {
        expect(findRedundantRepoOverrides({ quota: { agents: { antigravity: { session: 15, weekly: 15 } } } }, lower.policy)).toEqual([
          "quota.agents.antigravity",
        ]);
      }

      // Uppercase agent key rejected by schema propertyNames
      const badKey = applyPolicyPatch({ scope: "repo", repoRoot, env, patch: { quota: { agents: { Claude: { session: 20 } } } } });
      expect(badKey.ok).toBe(false);

      // Promote quota.agents.codex to global
      const promoted = promotePolicyKeys({ repoRoot, keys: ["quota.agents.codex"], env });
      expect(promoted.ok).toBe(true);
      if (promoted.ok) expect(promoted.promotedKeys).toEqual(["quota.agents.codex"]);

      // Unset repo claude override -> inherits global 20/10 again
      const unset = unsetPolicyKeys({ scope: "repo", repoRoot, keys: ["quota.agents.claude"], env });
      expect(unset.ok).toBe(true);
      const afterUnset = loadPolicy(repoRoot, { env });
      expect(afterUnset.ok).toBe(true);
      if (afterUnset.ok) {
        expect(resolveQuotaConfig(afterUnset.policy).agents["claude"]).toEqual({ session: 20, weekly: 10 });
        expect(resolveQuotaConfig(afterUnset.policy).agents["codex"]).toEqual({ session: 0, weekly: 10 });
      }
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });

  it("runs `owlgate quotas --json` via CLI without requiring a git repository", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "owlgate-quotas-cli-"));
    try {
      writeFileSync(join(tmpDir, "dummy.txt"), "ok", "utf8");
      const res = await runCli(["quotas", "--json"], {
        cwd: tmpDir,
        orca: {
          listRateLimits: async () => [
            { agent: "claude", status: "ok", session: { remainingPct: 96, usedPercent: 4, windowMinutes: 300 }, weekly: { remainingPct: 13, usedPercent: 87, windowMinutes: 10080 } },
          ],
        },
      });
      expect(res.exitCode).toBe(0);
      expect(res.output.ok).toBe(true);
      expect(res.output.command).toBe("quotas");
      expect((res.output.data?.["agents"] as OrcaAgentQuotaSnapshot[])[0]?.weekly?.remainingPct).toBe(13);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
