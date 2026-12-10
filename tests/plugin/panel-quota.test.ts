import { describe, expect, it } from "vitest";
import {
  buildQuotaWindowOptions, diffQuotaPatch, evaluateCandidateQuotaHint, formatAgentQuotaLines,
  formatQuotaSectionSummary, normalizeQuotaMap,
} from "../../src/apps/plugin/panel/quota.js";
import { loadRemoteQuotas } from "../../src/apps/plugin/remote-host-service.js";
import type { OrcaAgentQuotaSnapshot } from "../../src/ports/orca.js";

const SAMPLE_QUOTAS: readonly OrcaAgentQuotaSnapshot[] = [
  {
    agent: "claude",
    status: "ok",
    session: { remainingPct: 96, usedPercent: 4, windowMinutes: 300, resetsAt: 2_000_000_000_000 },
    weekly: { remainingPct: 13, usedPercent: 87, windowMinutes: 10080, resetsAt: 2_000_000_000_000 },
  },
  {
    agent: "antigravity",
    status: "ok",
    pools: [
      {
        poolId: "gemini",
        label: "Gemini",
        session: { remainingPct: 97, usedPercent: 3, windowMinutes: 300, resetsAt: 2_000_000_000_000 },
        weekly: { remainingPct: 53, usedPercent: 47, windowMinutes: 10080, resetsAt: 2_000_000_000_000 },
      },
      {
        poolId: "3p",
        label: "Claude/GPT",
        session: { remainingPct: 100, usedPercent: 0, windowMinutes: 300, resetsAt: 2_000_000_000_000 },
        weekly: { remainingPct: 100, usedPercent: 0, windowMinutes: 10080, resetsAt: 2_000_000_000_000 },
      },
    ],
  },
  { agent: "codex", status: "ok", session: null, weekly: { remainingPct: 100, usedPercent: 0, windowMinutes: 10080, resetsAt: 2_000_000_000_000 } },
  { agent: "opencode", status: "unavailable" },
];

describe("panel quota helpers & remote quota transport", () => {
  it("formats dual-window options while preserving custom YAML integers", () => {
    const opts = buildQuotaWindowOptions("session", 25);
    expect(opts.map((o) => o.value)).toEqual(["0", "10", "15", "20", "25", "30"]);
    expect(opts.find((o) => o.value === "25")?.label).toBe("5 小时 < 25%");
    expect(opts.find((o) => o.value === "0")?.label).toBe("5 小时 不限");
  });

  it("summarizes active quota rules concisely", () => {
    const label = (a: string) => ({ claude: "Claude", antigravity: "Antigravity", codex: "Codex", opencode: "OpenCode" }[a] ?? a);
    expect(formatQuotaSectionSummary({}, label)).toBe("未限制");
    expect(formatQuotaSectionSummary({ claude: { session: 20, weekly: 10 }, antigravity: { session: 20, weekly: 0 } }, label, ["claude", "codex", "antigravity"])).toBe(
      "Claude 5h<20% 周<10% · Antigravity 5h<20%",
    );
    expect(formatQuotaSectionSummary({ claude: { session: 20, weekly: 0 }, antigravity: { session: 10, weekly: 0 }, codex: { session: 0, weekly: 10 } }, label)).toBe(
      "已配置 3 个 Agent",
    );
  });

  it("evaluates candidate row hints with accurate degraded vs exhausted wording and Antigravity dual-pool isolation", () => {
    const now = 1_900_000_000_000;
    const draft = normalizeQuotaMap({ claude: { session: 20, weekly: 20 }, antigravity: { session: 20, weekly: 60 } });
    expect(evaluateCandidateQuotaHint("claude", "claude-opus-5-5", "claude", SAMPLE_QUOTAS, draft, now)).toEqual({
      state: "degraded",
      hint: "周剩 13%，优先跳过",
    });
    expect(evaluateCandidateQuotaHint("antigravity", "gemini-4-carbon", "gemini", SAMPLE_QUOTAS, draft, now)).toEqual({
      state: "degraded",
      hint: "周剩 53%，优先跳过",
    });
    expect(evaluateCandidateQuotaHint("antigravity", "claude-opus-5-5", "claude", SAMPLE_QUOTAS, draft, now)).toEqual({
      state: "healthy",
    });
    expect(evaluateCandidateQuotaHint("opencode", "deepseek-r1", "deepseek", SAMPLE_QUOTAS, draft, now)).toEqual({
      state: "healthy",
    });
  });

  it("formats live agent quota lines including dual Antigravity pools and unavailable fallback", () => {
    const now = 1_900_000_000_000;
    const claudeLines = formatAgentQuotaLines("claude", SAMPLE_QUOTAS, { session: 20, weekly: 20 }, now);
    expect(claudeLines).toEqual([{ text: "5 小时剩 96% · 周剩 13%（低于阈值）", warning: true }]);

    const agyLines = formatAgentQuotaLines("antigravity", SAMPLE_QUOTAS, { session: 20, weekly: 10 }, now);
    expect(agyLines).toEqual([
      { text: "Gemini 5h 剩 97% · 周剩 53%", warning: false },
      { text: "Claude/GPT 5h 剩 100% · 周剩 100%", warning: false },
    ]);

    expect(formatAgentQuotaLines("opencode", SAMPLE_QUOTAS, { session: 0, weekly: 0 }, now)).toEqual([
      { text: "暂无额度数据（默认放行）", warning: false },
    ]);
  });

  it("diffs only changed agents in PolicySavePatch", () => {
    const base = normalizeQuotaMap({ claude: { session: 20, weekly: 10 } });
    const next = normalizeQuotaMap({ claude: { session: 20, weekly: 10 }, codex: { session: 0, weekly: 15 } });
    expect(diffQuotaPatch(next, base)).toEqual({ agents: { codex: { session: 0, weekly: 15 } } });
    expect(diffQuotaPatch(base, base)).toBeUndefined();
  });

  it("handles older remote CLIs returning UNKNOWN_COMMAND gracefully in loadRemoteQuotas", async () => {
    const oldRes = await loadRemoteQuotas("Gcp", {
      runRemote: async () => ({
        ok: false,
        output: { schema_version: 1, ok: false, command: "quotas", protocol_version: 1, error: { code: "UNKNOWN_COMMAND", message: '未知命令 "quotas"。' } },
        error: '未知命令 "quotas"。',
      }),
    });
    expect(oldRes).toEqual({ ok: false, agents: [], unsupported: true });

    const okRes = await loadRemoteQuotas("Gcp", {
      runRemote: async () => ({
        ok: true,
        output: { schema_version: 1, ok: true, command: "quotas", protocol_version: 1, data: { agents: SAMPLE_QUOTAS, fetchedAt: "2026-12-10T00:00:00.000Z" } },
      }),
    });
    expect(okRes.ok).toBe(true);
    expect(okRes.agents).toHaveLength(4);
  });
});
