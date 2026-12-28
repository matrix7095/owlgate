import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PicomatchGlobMatcher } from "../../src/adapters/fs/l2-rules.js";
import {
  MODEL_CATALOG_CACHE_FILENAME, MODEL_CATALOG_FALLBACK_MAX_AGE_MS,
  readModelCatalogCache, writeModelCatalogCache,
} from "../../src/adapters/fs/model-catalog-cache.js";
import { OrcaCliPort, parseAgentModelsOutcome } from "../../src/adapters/orca-cli/index.js";
import { SqliteV1Store } from "../../src/adapters/sqlite/store.js";
import { discoverAvailableModels } from "../../src/usecases/models.js";
import { runCli } from "../../src/apps/cli/index.js";
import type { OwlGatePolicy } from "../../src/contracts/index.js";
import {
  canFallbackToCachedCatalog, classifyCatalogProbeError, formatCatalogFailureShort,
  formatSkippedUnavailableNote,
} from "../../src/kernel/model-catalog.js";
import { decide, pickOracleModel, type AvailableModel } from "../../src/kernel/policy.js";
import type { ForgePort } from "../../src/ports/forge.js";
import type { OrcaPort } from "../../src/ports/orca.js";
import { planProject, verdict } from "../helpers/plan-project.js";

const glob = new PicomatchGlobMatcher();

const noopForge: ForgePort = {
  kind: "generic-git",
  setCommitStatus: async () => ({ ok: true }),
  getPullRequest: async () => null,
};

const INCIDENT_POLICY: OwlGatePolicy = {
  version: 1,
  cross_family: { reviewer: "prefer_cross", oracle: "prefer_cross" },
  roles: {
    oracle: [
      { agent: "claude", model: "opus", effort: "high" },
      { agent: "antigravity", model: "claude-opus-5-5", effort: "high" },
      { agent: "antigravity", model: "gemini-4-carbon", effort: "high" },
      { agent: "codex", model: "gpt-6.3-astra", effort: "high" },
    ],
    reviewer: [
      { agent: "claude", model: "opus", effort: "high" },
      { agent: "antigravity", model: "gemini-4-carbon", effort: "high" },
      { agent: "codex", model: "gpt-6.3-astra", effort: "high" },
    ],
  },
  quota: {
    agents: {
      claude: { session: 15, weekly: 10 },
      antigravity: { session: 20, weekly: 10 },
    },
  },
  rules: [
    { when: { risk: "L2" }, then: { action: "human" } },
    { default: null, then: { action: "review" } },
  ],
};

function createGitRepoWithPolicy(policyYaml?: string): string {
  const repo = mkdtempSync(join(tmpdir(), "owlgate-cat-repo-"));
  execFileSync("git", ["init", "-b", "main"], { cwd: repo, stdio: "pipe" });
  execFileSync("git", ["config", "user.email", "t@example.com"], { cwd: repo, stdio: "pipe" });
  execFileSync("git", ["config", "user.name", "Test"], { cwd: repo, stdio: "pipe" });
  writeFileSync(join(repo, "app.ts"), "export const x = 1;\n", "utf8");
  if (policyYaml) {
    mkdirSync(join(repo, ".owlgate"), { recursive: true });
    writeFileSync(join(repo, ".owlgate", "policy.yaml"), policyYaml, "utf8");
  }
  execFileSync("git", ["add", "."], { cwd: repo, stdio: "pipe" });
  execFileSync("git", ["commit", "-m", "init"], { cwd: repo, stdio: "pipe" });
  return repo;
}

describe("model-catalog error classification & Orca error envelope parsing", () => {
  it("classifies cli_missing and not_signed_in ahead of renewal_due and permits cache fallback only on retryable failures", () => {
    expect(classifyCatalogProbeError("Error: Claude login renewal is due")).toBe("renewal_due");
    expect(classifyCatalogProbeError("Claude models are listed again after its sign-in renews.")).toBe("renewal_due");
    expect(classifyCatalogProbeError("stale-token")).toBe("renewal_due");
    expect(classifyCatalogProbeError("request timed out")).toBe("probe_failed");
    expect(classifyCatalogProbeError("The provider account is signed out.")).toBe("not_signed_in");
    expect(classifyCatalogProbeError("The agent CLI is not installed.")).toBe("cli_missing");
    expect(classifyCatalogProbeError("CLI not found; login renewal is due")).toBe("cli_missing");
    expect(classifyCatalogProbeError("account is signed out (stale-token)")).toBe("not_signed_in");

    expect(canFallbackToCachedCatalog("Error: Claude login renewal is due")).toBe(true);
    expect(canFallbackToCachedCatalog("Claude models are listed again after its sign-in renews.")).toBe(true);
    expect(canFallbackToCachedCatalog("timeout")).toBe(true);
    expect(canFallbackToCachedCatalog("The provider account is signed out.")).toBe(false);
    expect(canFallbackToCachedCatalog("The agent CLI is missing.")).toBe(false);

    expect(formatCatalogFailureShort("claude: Error: Claude login renewal is due", "claude")).toBe("Claude login renewal is due");
    expect(formatSkippedUnavailableNote([
      { agent: "claude", model: "opus", detail: "Claude login renewal is due" },
      { agent: "claude", model: "opus", detail: "duplicate" },
    ])).toBe("Skipped unavailable model catalog: claude/opus (Claude login renewal is due)");
  });

  it("parses real Orca error envelopes and preserves errorMessage in OrcaCliPort.listModelsDetailed", async () => {
    const renewalEnvelope = JSON.stringify({
      id: "8a6b891a-cd54-4163-b400-cf6d5118110c",
      ok: false,
      error: {
        code: "model_discovery_failed",
        message: "Claude login renewal is due",
      },
      _meta: { runtimeId: "d9a922aa-d7c0-4c1a-af5b-289913531e56" },
    });
    const parsedErr = parseAgentModelsOutcome("claude", renewalEnvelope);
    expect(parsedErr).toEqual({ ok: false, models: [], errorMessage: "Claude login renewal is due" });

    const okEnvelope = JSON.stringify({
      ok: true,
      result: {
        agent: "claude",
        models: [{ id: "opus", resolvedModel: "claude-opus-5-5", efforts: [{ value: "high" }] }],
      },
    });
    const parsedOk = parseAgentModelsOutcome("claude", okEnvelope);
    expect(parsedOk.ok).toBe(true);
    expect(parsedOk.models).toEqual([{ agent: "claude", model: "opus", family: "claude", efforts: ["high"] }]);

    if (process.platform === "win32") return;
    const binDir = mkdtempSync(join(tmpdir(), "owlgate-fake-orca-"));
    try {
      const fakeBin = join(binDir, "orca");
      writeFileSync(
        fakeBin,
        [
          "#!/bin/sh",
          'if [ "$4" = "claude" ]; then',
          `  printf '%s\\n' '${renewalEnvelope}'`,
          "  exit 1",
          "fi",
          `printf '%s\\n' '${okEnvelope}'`,
          "exit 0",
        ].join("\n"),
        "utf8",
      );
      chmodSync(fakeBin, 0o755);
      const port = new OrcaCliPort({ cliBin: fakeBin });
      const failRes = await port.listModelsDetailed("claude");
      expect(failRes).toEqual({ ok: false, models: [], errorMessage: "Claude login renewal is due" });
      expect(await port.listModels("claude")).toEqual([]);
      const okRes = await port.listModelsDetailed("codex");
      expect(okRes.ok).toBe(true);
      expect(okRes.models).toHaveLength(1);
    } finally {
      rmSync(binDir, { recursive: true, force: true });
    }
  });
});

describe("persistent model-catalog cache and discoverAvailableModels fallback", () => {
  it("reads legacy {atMs, catalog} format, writes atomic v1 format, and fails open on corrupt JSON", () => {
    const dir = mkdtempSync(join(tmpdir(), "owlgate-cat-cache-"));
    try {
      expect(readModelCatalogCache(dir)).toEqual({});
      writeFileSync(join(dir, MODEL_CATALOG_CACHE_FILENAME), "{corrupt", "utf8");
      expect(readModelCatalogCache(dir)).toEqual({});

      writeFileSync(
        join(dir, MODEL_CATALOG_CACHE_FILENAME),
        JSON.stringify({
          atMs: 1_700_000_000_000,
          catalog: [
            { agent: "claude", model: "opus", family: "claude", efforts: ["high", "xhigh", "invalid"] },
            { agent: "codex", model: "gpt-6.3-astra", family: "openai" },
          ],
        }),
        "utf8",
      );
      const migrated = readModelCatalogCache(dir);
      expect(migrated["claude"]).toEqual({
        atMs: 1_700_000_000_000,
        models: [{ agent: "claude", model: "opus", family: "claude", efforts: ["high", "xhigh"] }],
      });
      expect(migrated["codex"]?.models[0]?.model).toBe("gpt-6.3-astra");

      writeModelCatalogCache(dir, migrated, 1_700_000_050_000);
      const reread = readModelCatalogCache(dir);
      expect(reread["claude"]?.models[0]?.model).toBe("opus");
      expect(reread["codex"]?.models[0]?.model).toBe("gpt-6.3-astra");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("falls back to the newer catalog when an older probe batch saves last", async () => {
    const stateDir = mkdtempSync(join(tmpdir(), "owlgate-catalog-order-"));
    const listInstalledAgents = async () => ["claude", "codex"].map((id) => ({ id, name: id }));
    const claudeOnly = { stateDir, probeAgents: new Set(["claude"]) };
    const older = { agent: "claude", model: "old-model", family: "claude" };
    const newer = { ...older, model: "new-model" };
    const codex = { agent: "codex", model: "other", family: "openai" };
    try {
      const first = await discoverAvailableModels({
        listInstalledAgents,
        listModels: async (agent) => {
          if (agent === "claude") return [older];
          // The second project saves Claude before the first finishes probing Codex.
          await discoverAvailableModels({ listInstalledAgents, listModels: async () => [newer] },
            { ...claudeOnly, nowMs: 2000 });
          return [codex];
        },
      }, { stateDir, nowMs: 1000 });
      expect(first.available).toEqual([older, codex]);

      const retry = await discoverAvailableModels({
        listInstalledAgents, listModels: async () => { throw new Error("timeout"); },
      }, { ...claudeOnly, nowMs: 3000 });
      expect(retry.available).toEqual([{ ...newer, catalogFallbackReason: "timeout" }]);
      expect(readModelCatalogCache(stateDir)).toEqual({
        claude: { atMs: 2000, models: [newer] },
        codex: { atMs: 1000, models: [codex] },
      });

      await discoverAvailableModels({ listInstalledAgents, listModels: async () => [] },
        { ...claudeOnly, nowMs: 4000 });
      expect(readModelCatalogCache(stateDir)["claude"]).toBeUndefined();
    } finally {
      rmSync(stateDir, { recursive: true, force: true });
    }
  });

  it("falls back to cached catalog on renewal-due failures, respects 14d TTL, refuses non-retryable errors, and filters supported agents", async () => {
    const dir = mkdtempSync(join(tmpdir(), "owlgate-discover-cache-"));
    const t0 = 1_800_000_000_000;
    try {
      const warm = await discoverAvailableModels({
        listInstalledAgents: async () => [
          { id: "claude", name: "Claude" },
          { id: "antigravity", name: "Antigravity" },
          { id: "unsupported-agent", name: "Unsupported" },
        ],
        listModels: async () => [],
        listModelsDetailed: async (ag) => {
          if (ag === "claude") return { ok: true, models: [{ agent: "claude", model: "opus", family: "claude" }] };
          if (ag === "antigravity") return { ok: true, models: [{ agent: "antigravity", model: "gemini-4-carbon", family: "gemini" }] };
          return { ok: true, models: [{ agent: ag, model: "other", family: "other" }] };
        },
        listRateLimits: async () => [],
      }, { stateDir: dir, nowMs: t0, supportedOnly: true });
      expect(warm.available.map((m) => `${m.agent}/${m.model}`)).toEqual(["claude/opus", "antigravity/gemini-4-carbon"]);
      expect(readModelCatalogCache(dir)["unsupported-agent"]).toBeUndefined();

      const renewed = await discoverAvailableModels({
        listInstalledAgents: async () => [{ id: "claude", name: "Claude" }, { id: "antigravity", name: "Antigravity" }],
        listModels: async () => [],
        listModelsDetailed: async (ag) => ag === "claude"
          ? { ok: false, models: [], errorMessage: "Error: Claude login renewal is due" }
          : { ok: true, models: [{ agent: "antigravity", model: "gemini-4-carbon", family: "gemini" }] },
        listRateLimits: async () => [
          { agent: "claude", status: "error", failureKind: "stale-token" },
          { agent: "antigravity", status: "ok", weekly: { remainingPct: 0, usedPercent: 100, resetsAt: t0 + 60_000 } },
        ],
      }, { stateDir: dir, nowMs: t0 + 60_000, supportedOnly: true });
      expect(renewed.cachedFallbackAgents).toEqual({ claude: "Claude login renewal is due" });
      expect(renewed.unavailableAgents).toEqual({});
      const claudeEntry = renewed.available.find((m) => m.agent === "claude");
      expect(claudeEntry?.model).toBe("opus");
      expect(claudeEntry?.catalogFallbackReason).toBe("Claude login renewal is due");

      const cachedExhausted = await discoverAvailableModels({
        listInstalledAgents: async () => [{ id: "claude", name: "Claude" }],
        listModels: async () => [],
        listModelsDetailed: async () => ({ ok: false, models: [], errorMessage: "timeout" }),
        listRateLimits: async () => [
          { agent: "claude", status: "ok", weekly: { remainingPct: 0, usedPercent: 100, resetsAt: t0 + 120_000 } },
        ],
      }, { stateDir: dir, nowMs: t0 + 60_000, supportedOnly: true });
      expect(cachedExhausted.available[0]?.quota?.weeklyExhausted).toBe(true);

      const expired = await discoverAvailableModels({
        listInstalledAgents: async () => [{ id: "claude", name: "Claude" }],
        listModels: async () => [],
        listModelsDetailed: async () => ({ ok: false, models: [], errorMessage: "Claude login renewal is due" }),
        listRateLimits: async () => [],
      }, { stateDir: dir, nowMs: t0 + MODEL_CATALOG_FALLBACK_MAX_AGE_MS + 1, supportedOnly: true });
      expect(expired.available).toEqual([]);
      expect(expired.unavailableAgents).toEqual({ claude: "Claude login renewal is due" });

      const signedOut = await discoverAvailableModels({
        listInstalledAgents: async () => [{ id: "claude", name: "Claude" }],
        listModels: async () => [],
        listModelsDetailed: async () => ({ ok: false, models: [], errorMessage: "The provider account is signed out." }),
        listRateLimits: async () => [],
      }, { stateDir: dir, nowMs: t0 + 60_000, supportedOnly: true });
      expect(signedOut.available).toEqual([]);
      expect(signedOut.unavailableAgents).toEqual({ claude: "The provider account is signed out." });

      const cliMissing = await discoverAvailableModels({
        listInstalledAgents: async () => [{ id: "claude", name: "Claude" }],
        listModels: async () => [],
        listModelsDetailed: async () => ({ ok: false, models: [], errorMessage: "The agent CLI is not installed." }),
        listRateLimits: async () => [],
      }, { stateDir: dir, nowMs: t0 + 60_000, supportedOnly: true });
      expect(cliMissing.available).toEqual([]);
      expect(cliMissing.unavailableAgents).toEqual({ claude: "The agent CLI is not installed." });
      expect(readModelCatalogCache(dir)["claude"]).toBeUndefined();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("policy selection skip reasons and cross-family isolation", () => {
  it("reports both unavailable catalog and quota skip reasons when #1 fails discovery and #2 is quota-exhausted", () => {
    const avail: readonly AvailableModel[] = [
      { agent: "antigravity", model: "claude-opus-5-5", family: "claude", quota: { weeklyRemainingPct: 0, weeklyExhausted: true, poolLabel: "Claude/GPT" } },
      { agent: "antigravity", model: "gemini-4-carbon", family: "gemini", quota: { sessionRemainingPct: 97, weeklyRemainingPct: 78, poolLabel: "Gemini" } },
      { agent: "codex", model: "gpt-6.3-astra", family: "openai", quota: { weeklyRemainingPct: 80 } },
    ];
    const pick = pickOracleModel(INCIDENT_POLICY, avail, {
      authorFamily: "openai",
      unavailableAgents: { claude: "Claude login renewal is due" },
    });
    expect(pick?.agent).toBe("antigravity");
    expect(pick?.model).toBe("gemini-4-carbon");
    expect(pick?.catalogNote).toBe("Skipped unavailable model catalog: claude/opus (Claude login renewal is due)");
    expect(pick?.quotaNote).toContain("Skipped due to quota: antigravity/claude-opus-5-5");
  });

  it("does not falsely flag same-family unavailable candidates during cross-family pass 1", () => {
    const avail: readonly AvailableModel[] = [
      { agent: "antigravity", model: "gemini-4-carbon", family: "gemini" },
    ];
    const pick = pickOracleModel(INCIDENT_POLICY, avail, {
      authorFamily: "claude",
      unavailableAgents: { claude: "Claude login renewal is due" },
    });
    expect(pick?.agent).toBe("antigravity");
    expect(pick?.model).toBe("gemini-4-carbon");
    expect(pick?.catalogNote).toBeUndefined();
  });

  it("includes unavailable model catalog details in decide no_model and review reasons", () => {
    const noModel = decide(INCIDENT_POLICY, {
      event: "manual",
      changedFiles: [{ path: "src/a.ts", added: 5, deleted: 0 }],
      risk: "L0",
      authorAgent: "codex",
      authorFamily: "openai",
      available: [
        { agent: "antigravity", model: "gemini-4-carbon", family: "gemini", quota: { weeklyRemainingPct: 0, weeklyExhausted: true, poolLabel: "Gemini" } },
      ],
      unavailableAgents: { claude: "Claude login renewal is due" },
      reviewState: null,
    }, glob);
    expect(noModel.action).toBe("no_model");
    expect(noModel.reason).toContain("Skipped unavailable model catalog: claude/opus (Claude login renewal is due)");
    expect(noModel.reason).toContain("Skipped due to quota: antigravity/gemini-4-carbon");
  });
});

describe("CLI integration: oracle plan, policy test, doctor, and test hermeticity", () => {
  it("probes both roles' enabled agents, keeps other installed caches and warms Oracle during review", async () => {
    const cleanup: (() => void)[] = [];
    const p = planProject(cleanup, { policy: `roles:
  reviewer:
    - { agent: pi, model: gpt-6.2-astra, effort: medium }
    - { agent: codex, model: other, enabled: false }
  oracle:
    - { agent: claude, model: claude-opus-5-5, effort: xhigh }
` });
    try {
      const probes: string[] = [], list = p.ctx.orca.listModels!;
      const nowMs = Date.now();
      writeModelCatalogCache(p.box, {
        opencode: { atMs: nowMs, models: [{ agent: "opencode", model: "old", family: "old" }] },
      }, nowMs);
      const listInstalledAgents = async () => ["codex", "pi", "claude", "antigravity"].map((id) => ({ id, name: id }));
      p.ctx.orca.listInstalledAgents = listInstalledAgents;
      let offline = false;
      p.ctx.orca.listModels = async (agent) => {
        probes.push(agent);
        if (offline && agent === "claude") throw new Error("Claude login renewal is due");
        // Another project finishes discovery while this review is still awaiting Claude.
        if (agent === "claude") await discoverAvailableModels({ listInstalledAgents, listModels: list }, {
          stateDir: p.box, probeAgents: new Set(["codex"]), nowMs,
        });
        return list(agent);
      };
      p.commit({ "src/a.ts": "changed\n" });
      expect((await p.run(["review"])).data).toMatchObject({ verdict: "PASS", agent: "pi", model: "gpt-6.2-astra", crossFamily: true });
      expect(probes.splice(0)).toEqual(["pi", "claude"]);
      const cache = readModelCatalogCache(p.box);
      expect(cache["codex"]).toEqual({ atMs: nowMs, models: await list("codex") });
      expect(cache["opencode"]).toBeUndefined();

      offline = true;
      const plan = await p.ask("# Plan\nCheck the catalog.\n", verdict("APPROVE"));
      expect(plan.data).toMatchObject({
        result: "APPROVE", agent: "claude", model: "claude-opus-5-5", effort: "xhigh",
        catalogNote: expect.stringContaining("Using cached model catalog"),
      });
      expect(probes.splice(0)).toEqual(["pi", "claude"]);
      expect((await p.run(["oracle", "plan", p.plan])).data).toMatchObject({ alreadyApproved: true });
      expect(probes).toEqual([]);
      const retry = await discoverAvailableModels({ listInstalledAgents, listModels: async () => { throw new Error("timeout"); } }, {
        stateDir: p.box, probeAgents: new Set(["codex"]),
      });
      expect(retry.cachedFallbackAgents).toEqual({ codex: "timeout" });
    } finally { for (const clean of cleanup) clean(); }
  });

  const POLICY_YAML = [
    "version: 1",
    "roles:",
    "  oracle:",
    "    - agent: claude",
    "      model: opus",
    "      effort: high",
    "    - agent: antigravity",
    "      model: claude-opus-5-5",
    "      effort: high",
    "    - agent: antigravity",
    "      model: gemini-4-carbon",
    "      effort: high",
    "  reviewer:",
    "    - agent: claude",
    "      model: opus",
    "      effort: high",
    "    - agent: antigravity",
    "      model: gemini-4-carbon",
    "      effort: high",
  ].join("\n");

  it("routes oracle plan to claude/opus on warm cache fallback and logs both skip reasons on cold cache", async () => {
    const repo = createGitRepoWithPolicy(POLICY_YAML);
    const coldState = mkdtempSync(join(tmpdir(), "owlgate-cold-"));
    const warmState = mkdtempSync(join(tmpdir(), "owlgate-warm-"));
    const planFile = join(coldState, "plan.md");
    writeFileSync(planFile, "# Plan\nTest catalog fallback.\n", "utf8");
    const futureReset = Date.now() + 3_600_000;
    const makeOrca = (claudeOk: boolean): Partial<OrcaPort> => ({
      listInstalledAgents: async () => [{ id: "claude", name: "Claude" }, { id: "antigravity", name: "Antigravity" }],
      listModels: async () => [],
      listModelsDetailed: async (ag) => {
        if (ag === "claude") {
          return claudeOk
            ? { ok: true, models: [{ agent: "claude", model: "opus", family: "claude" }] }
            : { ok: false, models: [], errorMessage: "Claude login renewal is due" };
        }
        return {
          ok: true,
          models: [
            { agent: "antigravity", model: "claude-opus-5-5", family: "claude" },
            { agent: "antigravity", model: "gemini-4-carbon", family: "gemini" },
          ],
        };
      },
      listRateLimits: async () => [
        { agent: "claude", status: "error", failureKind: "stale-token" },
        {
          agent: "antigravity",
          status: "ok",
          pools: [
            { poolId: "gemini", label: "Gemini", weekly: { remainingPct: 78, usedPercent: 22, resetsAt: futureReset } },
            { poolId: "3p", label: "Claude/GPT", weekly: { remainingPct: 0, usedPercent: 100, resetsAt: futureReset } },
          ],
        },
      ],
      listAgents: async () => [{ agent: "codex", model: "gpt-6.3-astra", state: "working" }],
      showTerminal: async (h) => ({ handle: h, status: "running" }),
      closeTerminal: async (h) => ({ ok: true, handle: h }),
      workerStart: async (req) => {
        const conclusionPath = /conclusion_path:\s*`([^`]+)`/.exec(readFileSync(req.specPath, "utf8"))![1]!;
        writeFileSync(conclusionPath, JSON.stringify({ kind: "plan", result: "APPROVE", summary: "ok", findings: [], resolved_prior_ids: [] }), "utf8");
        return { status: "ready", recoverableStartUnknown: false, runId: "r1", taskId: "t1", dispatchId: "d1", terminal: "term_1", state: "ready", keptOpen: true, notes: [] };
      },
      workerRead: async (req) => ({ ok: true, dispatchId: req.dispatchId, workerState: "succeeded", dispatchState: "completed", activity: "done", outcome: "succeeded", attention: [] }),
    });

    try {
      const coldDb = join(coldState, "owlgate.v1.sqlite");
      const coldRes = await runCli(["oracle", "plan", planFile, "--json"], {
        cwd: repo,
        env: { OWLGATE_GLOBAL_POLICY_PATH: join(coldState, "no-global.yaml") },
        v1DbPath: coldDb,
        stateDir: coldState,
        pollIntervalMs: 5,
        orca: makeOrca(false),
        forge: noopForge,
      });
      expect(coldRes.exitCode).toBe(0);
      expect(coldRes.output.data?.["agent"]).toBe("antigravity");
      expect(coldRes.output.data?.["model"]).toBe("gemini-4-carbon");
      expect(coldRes.output.data?.["catalogNote"]).toBe("Skipped unavailable model catalog: claude/opus (Claude login renewal is due)");
      const coldStore = new SqliteV1Store(coldDb);
      try {
        const round = coldStore.listRounds(String(coldRes.output.data?.["caseId"]))[0];
        expect(round?.reason).toContain("Skipped unavailable model catalog: claude/opus (Claude login renewal is due)");
        expect(round?.reason).toContain("Skipped due to quota: antigravity/claude-opus-5-5");
      } finally {
        coldStore.close();
      }

      const warmDb = join(warmState, "owlgate.v1.sqlite");
      await runCli(["policy", "test", "--stage", "plan", "--json"], {
        cwd: repo,
        env: { OWLGATE_GLOBAL_POLICY_PATH: join(warmState, "no-global.yaml") },
        v1DbPath: warmDb,
        stateDir: warmState,
        orca: makeOrca(true),
      });
      expect(existsSync(join(warmState, MODEL_CATALOG_CACHE_FILENAME))).toBe(true);

      const warmRes = await runCli(["oracle", "plan", planFile, "--json"], {
        cwd: repo,
        env: { OWLGATE_GLOBAL_POLICY_PATH: join(warmState, "no-global.yaml") },
        v1DbPath: warmDb,
        stateDir: warmState,
        pollIntervalMs: 5,
        orca: makeOrca(false),
        forge: noopForge,
      });
      expect(warmRes.exitCode).toBe(0);
      expect(warmRes.output.data?.["agent"]).toBe("claude");
      expect(warmRes.output.data?.["model"]).toBe("opus");
      expect(warmRes.output.data?.["catalogNote"]).toBe("Using cached model catalog for claude/opus (Claude login renewal is due)");

      const explainRes = await runCli(["policy", "test", "--stage", "plan", "--explain"], {
        cwd: repo,
        env: { OWLGATE_GLOBAL_POLICY_PATH: join(warmState, "no-global.yaml") },
        v1DbPath: warmDb,
        stateDir: warmState,
        orca: makeOrca(false),
      });
      expect(explainRes.exitCode).toBe(0);
      expect(explainRes.plainText).toContain("Oracle candidate: claude/opus");
      expect(explainRes.plainText).toContain("Using cached model catalog for claude/opus (Claude login renewal is due)");

      const docRes = await runCli(["doctor", "--json"], {
        cwd: repo,
        env: { OWLGATE_GLOBAL_POLICY_PATH: join(warmState, "no-global.yaml") },
        v1DbPath: warmDb,
        stateDir: warmState,
        orca: makeOrca(false),
        forge: noopForge,
      });
      expect(docRes.exitCode).toBe(0);
      expect(docRes.output.warnings?.some((w) => w.includes("Model discovery for claude failed (Claude login renewal is due); using cached model catalog."))).toBe(true);

      const noModelRes = await runCli(["oracle", "plan", planFile, "--force", "--json"], {
        cwd: repo,
        env: { OWLGATE_GLOBAL_POLICY_PATH: join(coldState, "no-global.yaml") },
        v1DbPath: coldDb,
        stateDir: coldState,
        pollIntervalMs: 5,
        orca: {
          listInstalledAgents: async () => [{ id: "claude", name: "Claude" }],
          listModels: async () => [],
          listModelsDetailed: async () => ({ ok: false, models: [], errorMessage: "Claude login renewal is due" }),
          listRateLimits: async () => [],
          listAgents: async () => [],
        },
        forge: noopForge,
      });
      expect(noModelRes.exitCode).toBe(4);
      expect(noModelRes.output.error?.code).toBe("NO_AVAILABLE_MODEL");
      expect(noModelRes.output.error?.message).toContain("Skipped unavailable model catalog: claude/opus (Claude login renewal is due)");

      const hermeticEnvDir = mkdtempSync(join(tmpdir(), "owlgate-hermetic-check-"));
      try {
        await runCli(["policy", "test", "--json"], {
          cwd: repo,
          env: { OWLGATE_GLOBAL_POLICY_PATH: join(hermeticEnvDir, "no-global.yaml") },
          orca: makeOrca(true),
        });
        expect(existsSync(join(hermeticEnvDir, MODEL_CATALOG_CACHE_FILENAME))).toBe(false);
      } finally {
        rmSync(hermeticEnvDir, { recursive: true, force: true });
      }
    } finally {
      rmSync(repo, { recursive: true, force: true });
      rmSync(coldState, { recursive: true, force: true });
      rmSync(warmState, { recursive: true, force: true });
    }
  });
});
