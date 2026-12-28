import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { OrcaWorkerApi } from "orca/worker";
import { OrcaCliPort } from "../../src/adapters/orca-cli/index.js";
import { runCli } from "../../src/apps/cli/index.js";
import { toCliResult } from "../../src/apps/plugin/hosts/cli-result.js";
import type { V1QuotasListResponse } from "../../src/apps/plugin/views/replies.js";
import { m } from "../../src/apps/plugin/i18n/index.js";
import { buildQuotaWindowOptions, classifyAgentCatalogIssue, diffQuotaPatch, evaluateCandidateQuotaHint, formatAgentQuotaLines, formatQuotaSectionSummary, normalizeQuotaMap, rebaseQuotaMap } from "../../src/apps/plugin/panel/policy/quota.js";
import { loadRemoteQuotas } from "../helpers/paired-host.js";
import { createPluginWorker, deactivate } from "../../src/apps/plugin/worker.js";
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

function quotaWorker() {
  const handlers = new Map<string, (payload: unknown) => Promise<unknown> | unknown>();
  const store = new Map<string, unknown>();
  const orca: OrcaWorkerApi = {
    log: () => {},
    host: { call: async () => ({ workspaces: [], projects: [], agents: [], sessions: [] }) },
    panels: { handle: (m, fn) => { handlers.set(m, fn as (payload: unknown) => Promise<unknown> | unknown); }, post: () => {} },
    hooks: { on: () => {} },
    events: { on: () => {} },
    storage: { get: async (k) => store.get(k), set: async (k, v) => { store.set(k, v); } },
  };
  return { handlers, orca };
}

describe("panel quota helpers & remote quota transport", () => {
  it("keeps the last paired sample only for its original lifetime after a failed refresh", async () => {
    const cwd = mkdtempSync(join(tmpdir(), "owlgate-quota-refresh-"));
    const { handlers, orca } = quotaWorker();
    const port = new OrcaCliPort({ cliBin: process.execPath, defaultCwd: cwd });
    const listInstalledAgents = async () => [{ id: " Codex ", name: "Codex" }, { id: "codex", name: "Codex" }];
    let now = 0, calls = 0, rejected = false;
    const listRateLimits = async () => {
      if (rejected) throw new Error("private detail");
      return port.listRateLimits();
    };
    const list = async (hostId = "env:Lab", flags: { force?: boolean; cachedOnly?: boolean } = {}) =>
      await handlers.get("v1.quotas.list")!({ hostId, ...flags }) as V1QuotasListResponse;
    try {
      createPluginWorker({
        now: () => now, v1DbPath: join(cwd, "state.sqlite"), listInstalledAgents, listRateLimits,
        discoverHosts: async () => ({ hosts: [] }),
        remoteOps: { runRemote: async (_, args) => {
          calls++;
          const { exitCode, output } = await runCli([...args, "--json"], { cwd, orca: { listRateLimits, listInstalledAgents } });
          expect(exitCode).toBe(output.ok ? 0 : 1);
          if (!output.ok) expect(output.error?.code).toBe("QUOTAS_UNAVAILABLE");
          expect(JSON.stringify(output)).not.toContain("private detail");
          return toCliResult({ ok: true, exitCode, jsonText: JSON.stringify(output) });
        } },
      })(orca);
      const account = join(cwd, "account");
      writeFileSync(account, 'console.log(JSON.stringify({ok:true,result:{rateLimits:{codex:{status:"ok",weekly:{usedPercent:25}}}}}))');
      const first = await list();
      expect(first).toMatchObject({ ok: true, agents: [{ weekly: { remainingPct: 75 } }], installedAgents: ["codex"], fetchedAt: expect.any(String) });
      now = 50_000;
      writeFileSync(account, "process.exitCode = 1");
      const failure = { ok: false, agents: [], installedAgents: ["codex"], error: expect.any(String) };
      expect(await list("local")).toMatchObject(failure);
      const failed = await list("env:Lab", { force: true });
      expect(failed).toMatchObject(failure);
      expect(failed.fetchedAt).toBeUndefined();
      now = 51_000;
      writeFileSync(account, 'console.log(JSON.stringify({ok:true,result:{rateLimits:{}}}))');
      expect(await list()).toEqual({ ...first, cached: true });
      expect(calls).toBe(2);
      expect(await list("env:Other", { cachedOnly: true })).toMatchObject({ ok: false, cached: false });
      now = 120_000;
      rejected = true;
      expect(await list()).toMatchObject(failure);
      expect(await list("env:Lab", { cachedOnly: true })).toEqual({ ...first, cached: true });
      expect(calls).toBe(3);
      rejected = false;
      const empty = await list();
      expect(empty).toMatchObject({ ok: true, agents: [], installedAgents: ["codex"], fetchedAt: expect.any(String) });
      expect(await list()).toEqual({ ...empty, cached: true });
      expect(calls).toBe(4);
    } finally {
      await deactivate();
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it("rejects an incomplete remote reply instead of inferring an empty snapshot", async () => {
    const result = await loadRemoteQuotas("Lab", {
      runRemote: async () => ({ ok: true, output: { schema_version: 1, protocol_version: 1, ok: true, command: "quotas", data: { installedAgents: ["Codex"] } } }),
    });
    expect(result).toMatchObject({ ok: false, installedAgents: ["codex"] });
  });

  it("formats dual-window options while preserving custom YAML integers", () => {
    const opts = buildQuotaWindowOptions("session", 25);
    expect(opts.map((o) => o.value)).toEqual(["0", "10", "15", "20", "25", "30"]);
    expect(opts.find((o) => o.value === "25")?.label).toBe("5h < 25%");
    expect(opts.find((o) => o.value === "0")?.label).toBe("5h unlimited");

    const zhOpts = buildQuotaWindowOptions("session", 25, "zh-CN");
    expect(zhOpts.find((o) => o.value === "25")?.label).toBe("5 小时 < 25%");
    expect(zhOpts.find((o) => o.value === "0")?.label).toBe("5 小时 不限");
  });

  it("summarizes active quota rules concisely", () => {
    const label = (a: string) => ({ claude: "Claude", antigravity: "Antigravity", codex: "Codex", opencode: "OpenCode" }[a] ?? a);
    expect(formatQuotaSectionSummary({}, label)).toBe("Unlimited");
    expect(formatQuotaSectionSummary({ claude: { session: 20, weekly: 10 }, antigravity: { session: 20, weekly: 0 } }, label, ["claude", "codex", "antigravity"])).toBe(
      `Claude 5h<20% ${m.quota_summary_weekly_short({ pct: 10 }, { locale: "en" })} · Antigravity 5h<20%`,
    );
    expect(formatQuotaSectionSummary({ claude: { session: 20, weekly: 0 }, antigravity: { session: 10, weekly: 0 }, codex: { session: 0, weekly: 10 } }, label)).toBe(
      "3 agents configured",
    );
    expect(formatQuotaSectionSummary({}, label, undefined, "zh-CN")).toBe("未限制");
    expect(formatQuotaSectionSummary({ claude: { session: 20, weekly: 10 }, antigravity: { session: 20, weekly: 0 } }, label, ["claude", "codex", "antigravity"], "zh-CN")).toBe(
      "Claude 5h<20% 周<10% · Antigravity 5h<20%",
    );
  });

  it("evaluates candidate row hints with accurate degraded vs exhausted wording and Antigravity dual-pool isolation", () => {
    const now = 1_900_000_000_000;
    const draft = normalizeQuotaMap({ claude: { session: 20, weekly: 20 }, antigravity: { session: 20, weekly: 60 } });
    expect(evaluateCandidateQuotaHint("claude", "claude-opus-5-5", "claude", SAMPLE_QUOTAS, draft, now)).toEqual({
      state: "degraded",
      hint: "Weekly left 13%, skip preferred",
    });
    expect(evaluateCandidateQuotaHint("antigravity", "gemini-4-carbon", "gemini", SAMPLE_QUOTAS, draft, now)).toEqual({
      state: "degraded",
      hint: "Weekly left 53%, skip preferred",
    });
    expect(evaluateCandidateQuotaHint("claude", "claude-opus-5-5", "claude", SAMPLE_QUOTAS, draft, now, "zh-CN")).toEqual({
      state: "degraded",
      hint: "周剩 13%，优先跳过",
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
    expect(claudeLines).toEqual([{ text: "5h left 96% · Weekly left 13% (low)", warning: true }]);

    const agyLines = formatAgentQuotaLines("antigravity", SAMPLE_QUOTAS, { session: 20, weekly: 10 }, now);
    expect(agyLines).toEqual([
      { text: "Gemini 5h left 97% · Weekly left 53%", warning: false },
      { text: "Claude/GPT 5h left 100% · Weekly left 100%", warning: false },
    ]);

    expect(formatAgentQuotaLines("opencode", SAMPLE_QUOTAS, { session: 0, weekly: 0 }, now)).toEqual([
      { text: m.quota_no_data({}, { locale: "en" }), warning: false },
    ]);

    expect(formatAgentQuotaLines("claude", SAMPLE_QUOTAS, { session: 20, weekly: 20 }, now, "zh-CN")).toEqual([
      { text: "5 小时剩 96% · 周剩 13%（低于阈值）", warning: true },
    ]);

    const staleQuotas: readonly OrcaAgentQuotaSnapshot[] = [
      { agent: "claude", status: "error", failureKind: "stale-token" },
      { agent: "codex", status: "error", failureKind: "unknown" },
    ];
    expect(formatAgentQuotaLines("claude", staleQuotas, { session: 0, weekly: 0 }, now)).toEqual([
      { text: m.quota_stale_token({}, { locale: "en" }), warning: true },
    ]);
    expect(formatAgentQuotaLines("claude", staleQuotas, { session: 0, weekly: 0 }, now, "zh-CN")).toEqual([
      { text: m.quota_stale_token({}, { locale: "zh-CN" }), warning: true },
    ]);
    expect(formatAgentQuotaLines("codex", staleQuotas, { session: 0, weekly: 0 }, now)).toEqual([
      { text: m.quota_no_data({}, { locale: "en" }), warning: false },
    ]);
  });

  it("classifies agent catalog issues strictly when catalog warnings exist and distinguishes stale-token, signed-out, cli-missing, and generic errors", () => {
    const staleSnap: readonly OrcaAgentQuotaSnapshot[] = [{ agent: "claude", status: "error", failureKind: "stale-token" }];
    expect(classifyAgentCatalogIssue("claude", [], staleSnap)).toBeNull();
    expect(classifyAgentCatalogIssue("claude", ["codex: timeout"], staleSnap)).toBeNull();
    expect(classifyAgentCatalogIssue("claude", ["claude: The provider did not return a model listing for this host and workspace."], staleSnap)).toBe("stale_token");
    expect(classifyAgentCatalogIssue("claude", ["orca: agent_installed_failed"], staleSnap)).toBe("stale_token");
    expect(classifyAgentCatalogIssue("claude", ["claude: The provider account is signed out."], staleSnap)).toBe("not_signed_in");
    for (const cliMsg of [
      "claude: The agent CLI is missing.",
      "claude: The agent CLI is not installed.",
      "claude: Agent CLI not found.",
    ]) {
      expect(classifyAgentCatalogIssue("claude", [cliMsg], staleSnap)).toBe("cli_missing");
    }
    expect(classifyAgentCatalogIssue("claude", ["claude: model not found"], [])).toBe("catalog_unavailable");
    expect(classifyAgentCatalogIssue("claude", ["claude: timeout"], [])).toBe("catalog_unavailable");
    expect(classifyAgentCatalogIssue("claude", ["claude: Claude login renewal is due"], [])).toBe("stale_token");
    expect(classifyAgentCatalogIssue("claude", ["claude: Claude models are listed again after its sign-in renews."], [])).toBe("stale_token");
    expect(classifyAgentCatalogIssue("claude", ["claude: The agent CLI is not installed; login renewal is due"], [])).toBe("cli_missing");
    expect(classifyAgentCatalogIssue("claude", ["claude: The provider account is signed out (stale-token)"], [])).toBe("not_signed_in");
  });

  it("diffs only changed agents in PolicySavePatch", () => {
    const base = normalizeQuotaMap({ claude: { session: 20, weekly: 10 } });
    const next = normalizeQuotaMap({ claude: { session: 20, weekly: 10 }, codex: { session: 0, weekly: 15 } });
    expect(diffQuotaPatch(next, base)).toEqual({ agents: { codex: { session: 0, weekly: 15 } } });
    expect(diffQuotaPatch(base, base)).toBeUndefined();
  });

  it("surfaces an upgrade hint when an outdated remote CLI returns UNKNOWN_COMMAND in loadRemoteQuotas", async () => {
    const oldRes = await loadRemoteQuotas("Gcp", {
      runRemote: async () => ({
        ok: false,
        output: { schema_version: 1, ok: false, command: "quotas", protocol_version: 1, error: { code: "UNKNOWN_COMMAND", message: '未知命令 "quotas"。' } },
        error: '未知命令 "quotas"。',
      }),
    });
    expect(oldRes.ok).toBe(false);
    expect(oldRes.agents).toEqual([]);
    expect(oldRes.error).toContain("upgrade remote owlgate CLI");

    const okRes = await loadRemoteQuotas("Gcp", {
      runRemote: async () => ({
        ok: true,
        output: { schema_version: 1, ok: true, command: "quotas", protocol_version: 1, data: { agents: SAMPLE_QUOTAS, fetchedAt: "2026-12-10T00:00:00.000Z" } },
      }),
    });
    expect(okRes.ok).toBe(true);
    expect(okRes.agents).toHaveLength(4);
  });

  it("F2 & F3: panel candidate hints match kernel on Claude Fable resets, shared monthly, and Antigravity partial/legacy buckets", () => {
    const now = 1_900_000_000_000;
    const past = now - 60_000;
    const future = now + 60_000;
    const draft = normalizeQuotaMap({ claude: { session: 20, weekly: 10 }, antigravity: { session: 20, weekly: 15 } });

    const claudeOrdering1: readonly OrcaAgentQuotaSnapshot[] = [{
      agent: "claude", status: "ok",
      session: { remainingPct: 90, usedPercent: 10, resetsAt: future },
      weekly: { remainingPct: 0, usedPercent: 100, resetsAt: future },
      fableWeekly: { remainingPct: 0, usedPercent: 100, resetsAt: past },
    }];
    expect(evaluateCandidateQuotaHint("claude", "claude-fable-1", "claude", claudeOrdering1, draft, now).state).toBe("exhausted");

    const claudeOrdering2: readonly OrcaAgentQuotaSnapshot[] = [{
      agent: "claude", status: "ok",
      session: { remainingPct: 90, usedPercent: 10, resetsAt: future },
      weekly: { remainingPct: 0, usedPercent: 100, resetsAt: past },
      fableWeekly: { remainingPct: 0, usedPercent: 100, resetsAt: future },
    }];
    expect(evaluateCandidateQuotaHint("claude", "claude-fable-1", "claude", claudeOrdering2, draft, now).state).toBe("exhausted");
    expect(evaluateCandidateQuotaHint("claude", "claude-opus-5-5", "claude", claudeOrdering2, draft, now).state).toBe("healthy");

    const claudeMonthly: readonly OrcaAgentQuotaSnapshot[] = [{
      agent: "claude", status: "ok",
      weekly: { remainingPct: 90, usedPercent: 10, resetsAt: future },
      fableWeekly: { remainingPct: 90, usedPercent: 10, resetsAt: future },
      monthly: { remainingPct: 0, usedPercent: 100, resetsAt: future },
    }];
    expect(evaluateCandidateQuotaHint("claude", "claude-fable-1", "claude", claudeMonthly, draft, now).state).toBe("exhausted");

    const agyGeminiOnly: readonly OrcaAgentQuotaSnapshot[] = [{
      agent: "antigravity", status: "ok",
      weekly: { remainingPct: 0, usedPercent: 100, resetsAt: future },
      pools: [{ poolId: "gemini", label: "Gemini", weekly: { remainingPct: 0, usedPercent: 100, resetsAt: future } }],
    }];
    expect(evaluateCandidateQuotaHint("antigravity", "gemini-4-carbon", "gemini", agyGeminiOnly, draft, now).state).toBe("exhausted");
    expect(evaluateCandidateQuotaHint("antigravity", "claude-opus-5-5", "claude", agyGeminiOnly, draft, now).state).toBe("healthy");

    const agy3pOnly: readonly OrcaAgentQuotaSnapshot[] = [{
      agent: "antigravity", status: "ok",
      weekly: { remainingPct: 0, usedPercent: 100, resetsAt: future },
      pools: [{ poolId: "3p", label: "Claude/GPT", weekly: { remainingPct: 0, usedPercent: 100, resetsAt: future } }],
    }];
    expect(evaluateCandidateQuotaHint("antigravity", "gemini-4-carbon", "gemini", agy3pOnly, draft, now).state).toBe("healthy");
    expect(evaluateCandidateQuotaHint("antigravity", "claude-opus-5-5", "claude", agy3pOnly, draft, now).state).toBe("exhausted");

    const agyLegacy: readonly OrcaAgentQuotaSnapshot[] = [{
      agent: "antigravity", status: "ok",
      weekly: { remainingPct: 0, usedPercent: 100, resetsAt: future },
    }];
    expect(evaluateCandidateQuotaHint("antigravity", "claude-opus-5-5", "claude", agyLegacy, draft, now).state).toBe("exhausted");
  });

  it("F4: rebaseQuotaMap preserves only edited agents without restoring reset overrides", () => {
    const oldBase = normalizeQuotaMap({ claude: { session: 30, weekly: 0 } });
    const curDraft = normalizeQuotaMap({ claude: { session: 30, weekly: 0 }, codex: { session: 0, weekly: 15 } });
    const nextBase = normalizeQuotaMap({ claude: { session: 10, weekly: 0 } });
    const rebased = rebaseQuotaMap(curDraft, oldBase, nextBase);
    expect(rebased["claude"]).toEqual({ session: 10, weekly: 0 });
    expect(rebased["codex"]).toEqual({ session: 0, weekly: 15 });
    expect(diffQuotaPatch(rebased, nextBase)).toEqual({ agents: { codex: { session: 0, weekly: 15 } } });
  });

  it("F1 & F5: worker v1.policyTest consults quotas on both warm and cold model cache, and v1.quotas.list discovers a 5th installed agent on local and paired hosts", async () => {
    const base = mkdtempSync(join(tmpdir(), "owlgate-worker-quota-"));
    try {
      const repoDir = join(base, "repo");
      mkdirSync(join(repoDir, ".owlgate"), { recursive: true });
      execFileSync("git", ["init", "-q", "-b", "main"], { cwd: repoDir });
      execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: repoDir });
      execFileSync("git", ["config", "user.name", "Test"], { cwd: repoDir });
      writeFileSync(join(repoDir, ".owlgate", "policy.yaml"), [
        "version: 1",
        "roles:",
        "  reviewer:",
        "    - { agent: codex, model: gpt-6.2-astra, effort: high }",
        "    - { agent: claude, model: claude-opus-5-5, effort: high }",
        "  oracle:",
        "    - { agent: claude, model: claude-opus-5-5, effort: xhigh }",
        "cross_family:",
        "  reviewer: any",
        "  oracle: any",
        "rules:",
        "  - when: { risk: L2 }",
        "    then: { action: human }",
        "  - default:",
        "    then: { action: review }",
      ].join("\n"), "utf8");
      writeFileSync(join(repoDir, "src.ts"), "export const a = 1;\n", "utf8");
      execFileSync("git", ["add", "."], { cwd: repoDir });
      execFileSync("git", ["commit", "-q", "-m", "init"], { cwd: repoDir });
      writeFileSync(join(repoDir, "src.ts"), "export const a = 2;\n", "utf8");

      const { handlers, orca } = quotaWorker();

      const future = Date.now() + 60_000;
      let rateLimitCalls = 0;
      let installedAgentCalls = 0;
      createPluginWorker({
        v1DbPath: join(base, "state.sqlite"),
        discoverHosts: async () => ({ hosts: [{ hostId: "local", label: "本地", kind: "local" }, { hostId: "env:Gcp", label: "Gcp", kind: "environment", envName: "Gcp" }] }),
        listModels: async () => ({
          models: [
            { id: "codex/gpt-6.2-astra", agent: "codex", model: "gpt-6.2-astra", family: "openai", efforts: ["high"] },
            { id: "claude/claude-opus-5-5", agent: "claude", model: "claude-opus-5-5", family: "claude", efforts: ["high"] },
          ],
        }),
        listInstalledAgents: async () => {
          installedAgentCalls += 1;
          return [
            { id: "claude", name: "Claude" },
            { id: "codex", name: "Codex" },
            { id: "cursor", name: "Cursor" },
          ];
        },
        listRateLimits: async () => {
          rateLimitCalls += 1;
          return [
            { agent: "codex", status: "ok", weekly: { remainingPct: 0, usedPercent: 100, resetsAt: future } },
            { agent: "claude", status: "ok", weekly: { remainingPct: 80, usedPercent: 20, resetsAt: future } },
            { agent: "cursor", status: "unavailable" },
          ];
        },
        remoteOps: {
          runRemote: async (_env: string, args: readonly string[]) => {
            if (args[0] === "quotas") {
              return {
                ok: true,
                output: {
                  schema_version: 1, ok: true, command: "quotas", protocol_version: 1,
                  data: {
                    agents: [{ agent: "cursor", status: "unavailable" }],
                    installedAgents: ["claude", "codex", "cursor"],
                    fetchedAt: "2026-12-10T00:00:00.000Z",
                  },
                },
              };
            }
            return { ok: false, output: null, error: "unexpected" };
          },
        },
      })(orca);
      try {
        await handlers.get("v1.models.list")!({ hostId: "local" });
        await handlers.get("v1.guidance.status")!({ hostId: "local" });
        expect(installedAgentCalls).toBe(0);

        const localQuotas = (await handlers.get("v1.quotas.list")!({ hostId: "local" })) as { ok: boolean; installedAgents?: string[] };
        expect(localQuotas.ok).toBe(true);
        expect(installedAgentCalls).toBe(1);
        expect(localQuotas.installedAgents).toContain("cursor");

        const warmRes = (await handlers.get("v1.policyTest")!({ hostId: "local", repoRoot: repoDir })) as { ok: boolean; agent?: string };
        expect(warmRes.ok).toBe(true);
        expect(warmRes.agent).toBe("claude");

        const remoteQuotas = (await handlers.get("v1.quotas.list")!({ hostId: "env:Gcp" })) as { ok: boolean; installedAgents?: string[] };
        expect(remoteQuotas.ok).toBe(true);
        expect(remoteQuotas.installedAgents).toContain("cursor");
      } finally {
        deactivate();
      }

      const coldHandlers = new Map<string, (payload: unknown) => Promise<unknown> | unknown>();
      const coldOrca: OrcaWorkerApi = {
        ...orca,
        panels: { handle: (m, fn) => { coldHandlers.set(m, fn as (payload: unknown) => Promise<unknown> | unknown); }, post: () => {} },
      };
      const beforeColdCalls = rateLimitCalls;
      createPluginWorker({
        v1DbPath: join(base, "state-cold.sqlite"),
        discoverHosts: async () => ({ hosts: [{ hostId: "local", label: "本地", kind: "local" }] }),
        listModels: async () => ({
          models: [
            { id: "codex/gpt-6.2-astra", agent: "codex", model: "gpt-6.2-astra", family: "openai", efforts: ["high"] },
            { id: "claude/claude-opus-5-5", agent: "claude", model: "claude-opus-5-5", family: "claude", efforts: ["high"] },
          ],
        }),
        listInstalledAgents: async () => [{ id: "claude", name: "Claude" }, { id: "codex", name: "Codex" }],
        listRateLimits: async () => {
          rateLimitCalls += 1;
          return [
            { agent: "codex", status: "ok", weekly: { remainingPct: 0, usedPercent: 100, resetsAt: future } },
            { agent: "claude", status: "ok", weekly: { remainingPct: 80, usedPercent: 20, resetsAt: future } },
          ];
        },
      })(coldOrca);
      try {
        const coldRes = (await coldHandlers.get("v1.policyTest")!({ hostId: "local", repoRoot: repoDir })) as { ok: boolean; agent?: string };
        expect(coldRes.ok).toBe(true);
        expect(coldRes.agent).toBe("claude");
        expect(rateLimitCalls).toBe(beforeColdCalls + 1);
      } finally {
        deactivate();
      }
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });
});
