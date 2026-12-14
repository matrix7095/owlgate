import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { OrcaWorkerApi } from "orca/worker";
import { afterEach, describe, expect, it } from "vitest";
import { m } from "../../src/apps/plugin/i18n/index.js";
import { PLUGIN_VERSION } from "../../src/apps/plugin/plugin-version.js";
import {
  calibrateCachedSnapshot,
  isPluginVersionMismatched,
  MAX_PERSISTED_PIPELINES,
  MAX_PERSISTED_SNAPSHOT_BYTES,
  MAX_PERSISTED_STEPS_PER_PIPELINE,
  MAX_PERSISTED_TEXT_CHARS,
  pruneSnapshotForPersistence,
  utf8ByteLength,
} from "../../src/apps/plugin/snapshot-persist.js";
import type {
  FindingView,
  PipelineStepView,
  PolicySummaryView,
  V1DiagnosticsListResponse,
  V1PanelSnapshot,
  WorktreePipelineView,
} from "../../src/apps/plugin/v1-panel-service.js";
import { createPluginWorker, deactivate } from "../../src/apps/plugin/worker.js";
import { collectText, findNodes, mountPanel } from "./helpers/panel-harness.js";

const BASE_POLICY: PolicySummaryView = {
  source: "global",
  path: "/home/dev/.config/owlgate/policy.yaml",
  layers: { global: "/home/dev/.config/owlgate/policy.yaml", repo: null },
  hashes: { global: "GH1", repo: null },
  crossFamily: { reviewer: "prefer_cross", oracle: "prefer_cross" },
  review: { arbitrate_after: 3, max_rounds: 6, rotate_after_rounds: 3, rotate_after_tokens: 400_000, timeout_minutes: 30 },
  oracleCandidates: [{ agent: "claude", model: "claude-opus-5-5", effort: "xhigh" }],
  reviewerCandidates: [{ agent: "codex", model: "gpt-6.2-astra", effort: "high" }],
  rules: [],
};

function makeStep(idx: number, overrides: Partial<PipelineStepView> = {}): PipelineStepView {
  return {
    key: `case-${idx}:r${idx}`,
    caseId: `case-${idx}`,
    role: "reviewer",
    kind: "review",
    label: `Review R${idx}`,
    round: idx,
    agent: "codex",
    model: "gpt-6.2-astra",
    effort: "high",
    family: "openai",
    startedAt: "2026-12-14T05:00:00.000Z",
    endedAt: "2026-12-14T05:01:00.000Z",
    durationMs: 60_000,
    tokens: 12_000,
    verdict: "block",
    conclusion: "BLOCK",
    summary: `Long summary ${idx}: ${"S".repeat(500)}`,
    trigger: { kind: "push", ruleIndex: 0, reason: `Long trigger ${idx}: ${"R".repeat(500)}`, headSha: "abcdef1234567" },
    raised: [`F${idx}`],
    resolved: [],
    remaining: [`F${idx}`],
    rulings: [{ findingId: `F${idx}`, ruling: "upheld", reason: `Ruling ${"X".repeat(300)}` }],
    sessionId: `sess-${idx}`,
    terminalHandle: `term-${idx}`,
    sessionAlive: false,
    ...overrides,
  };
}

function makeFinding(idx: number, overrides: Partial<FindingView> = {}): FindingView {
  return {
    caseId: `case-${idx}`,
    id: `F${idx}`,
    severity: idx % 3 === 0 ? "minor" : "blocker",
    claim: `Detailed finding claim ${idx}: ${"C".repeat(600)}`,
    file: `src/module-${idx}.ts`,
    line: 42 + idx,
    acceptanceCriteria: `Acceptance criteria ${"A".repeat(400)}`,
    evidence: `Evidence text ${"E".repeat(400)}`,
    repro: `pnpm test ${"P".repeat(200)}`,
    status: idx % 2 === 0 ? "resolved" : "open",
    firstRound: 1,
    lastRound: 1,
    dispute: `Dispute ${"D".repeat(200)}`,
    rulingReason: `Ruling reason ${"U".repeat(200)}`,
    ...overrides,
  };
}

function makeHeavyPipeline(idx: number, overrides: Partial<WorktreePipelineView> = {}): WorktreePipelineView {
  const findings = [
    makeFinding(idx * 3 + 1, { severity: "blocker", status: "open" }),
    makeFinding(idx * 3 + 2, { severity: "blocker", status: "resolved" }),
    makeFinding(idx * 3 + 3, { severity: "minor", status: "open" }),
  ];
  const steps = Array.from({ length: 6 }, (_, s) => makeStep(idx * 10 + s + 1));
  return {
    worktreePath: `/srv/repo-${idx}`,
    repo: `owner/repo-${idx}`,
    branch: `feat/wt-${idx}`,
    updatedAt: new Date(Date.now() - idx * 1000).toISOString(),
    state: idx === 0 ? "running" : "blocked",
    totals: { durationMs: 120_000, tokens: 30_000, findings: 3, resolved: 1, open: 2 },
    steps,
    findings,
    ...overrides,
  };
}

function makeSnap(overrides: Partial<V1PanelSnapshot> = {}): V1PanelSnapshot {
  const nowIso = new Date().toISOString();
  return {
    hostId: "env:Gcp",
    hosts: [
      { hostId: "local", label: "本地", kind: "local", reachable: true, stale: false },
      { hostId: "env:Gcp", label: "Gcp", kind: "environment", reachable: true, stale: false },
    ],
    repos: [{ path: "/srv/owlgate", name: "owlgate" }],
    repoRoot: "/srv/owlgate",
    pluginVersion: PLUGIN_VERSION,
    cliVersion: PLUGIN_VERSION,
    cliMissing: false,
    cliUpdateAvailable: false,
    presence: "online",
    paused: false,
    hostError: null,
    pipelines: [],
    policy: BASE_POLICY,
    globalPolicy: BASE_POLICY,
    refreshedAt: nowIso,
    lastSuccessAt: nowIso,
    dataStale: false,
    ...overrides,
  };
}

describe("Snapshot cache splitting, pruning, version calibration, and staleness fallback", () => {
  const cleanups: Array<() => void> = [];
  afterEach(async () => {
    await deactivate();
    while (cleanups.length > 0) cleanups.pop()!();
  });

  it("prunes heavy multi-pipeline snapshots under 48 KB while preserving blocker totals and stamping persistPruned", () => {
    const heavyPipelines = Array.from({ length: 40 }, (_, i) => makeHeavyPipeline(i));
    const heavySnap = makeSnap({
      pipelines: heavyPipelines,
      projectReports: [
        {
          repo: "owner/owlgate",
          repoRoot: "/srv/owlgate",
          worktreePath: "/srv/owlgate",
          worktreePaths: ["/srv/owlgate"],
          windowDays: 30,
          reviewedCases: 50,
          firstPassCount: 30,
          averageRounds: 1.5,
          medianRoundDurationMs: 30_000,
          multiRoundBlockers: 5,
          hotspotFiles: [{ file: "src/big.ts", casesCount: 10, findingsCount: 20, blockerCount: 8 }],
          rubricStats: [],
        },
      ],
      rubricsCatalog: [
        {
          id: "owlgate/big",
          namespace: "owlgate",
          version: 1,
          description: "Big rubric",
          roles: ["reviewer"],
          stages: ["review"],
          paths: ["**/*"],
          defaultEnforcement: "advisory",
          estimatedTokens: 300,
          sourcePath: "policy/rubrics/big.md",
          hasPrecheck: false,
          preview: "M".repeat(20_000),
        },
      ],
    });

    const rawBytes = utf8ByteLength(JSON.stringify(heavySnap));
    expect(rawBytes).toBeGreaterThan(150_000);

    const pruned = pruneSnapshotForPersistence(heavySnap);
    expect(pruned).not.toBeNull();
    const prunedBytes = utf8ByteLength(JSON.stringify(pruned));
    expect(prunedBytes).toBeLessThanOrEqual(MAX_PERSISTED_SNAPSHOT_BYTES);
    expect(pruned!.persistPruned).toBe(true);
    expect(pruned!.projectReports).toBeUndefined();
    expect(pruned!.rubricsCatalog).toBeUndefined();
    expect(pruned!.pipelines.length).toBeLessThanOrEqual(MAX_PERSISTED_PIPELINES);
    expect(pruned!.pipelines[0]!.findings).toEqual([]);
    expect(pruned!.pipelines[0]!.steps.length).toBeLessThanOrEqual(MAX_PERSISTED_STEPS_PER_PIPELINE);
    expect(pruned!.pipelines[0]!.steps[0]!.rulings).toBeUndefined();
    expect((pruned!.pipelines[0]!.steps[0]!.summary ?? "").length).toBeLessThanOrEqual(MAX_PERSISTED_TEXT_CHARS);
    expect(pruned!.pipelines[0]!.steps[0]!.trigger.reason.length).toBeLessThanOrEqual(MAX_PERSISTED_TEXT_CHARS);
    expect(pruned!.pipelines[0]!.totals).toMatchObject({
      blockers: 2,
      blockersResolved: 1,
      blockersOpen: 1,
      advisories: 1,
    });
  });

  it("enforces hard 16-pipeline, 2-step, and 48 KB byte caps for active-repo worktrees, urgent steps, and >48 KB repo/alias metadata without mutating live snapshots (F1)", async () => {
    const pinnedWorktrees = Array.from({ length: 17 }, (_, i) =>
      makeHeavyPipeline(i, {
        repo: "/srv/owlgate",
        worktreePath: `/srv/owlgate/wt-${i}`,
        state: i === 16 ? "human" : "blocked",
      }),
    );
    const snap17 = makeSnap({ pipelines: pinnedWorktrees });
    const pruned17 = pruneSnapshotForPersistence(snap17);
    expect(pruned17).not.toBeNull();
    expect(pruned17!.pipelines.length).toBe(MAX_PERSISTED_PIPELINES);
    expect(pruned17!.pipelines[0]!.state).toBe("human");
    expect(utf8ByteLength(JSON.stringify(pruned17))).toBeLessThanOrEqual(MAX_PERSISTED_SNAPSHOT_BYTES);
    expect(snap17.pipelines.length).toBe(17);

    const threeUrgentPipeline = makeHeavyPipeline(1, {
      steps: [
        makeStep(1, { verdict: "human" }),
        makeStep(2, { verdict: "running" }),
        makeStep(3, { verdict: "human" }),
      ],
    });
    const snapUrgent = makeSnap({ pipelines: [threeUrgentPipeline] });
    const prunedUrgent = pruneSnapshotForPersistence(snapUrgent);
    expect(prunedUrgent).not.toBeNull();
    expect(prunedUrgent!.pipelines[0]!.steps.length).toBe(MAX_PERSISTED_STEPS_PER_PIPELINE);
    expect(prunedUrgent!.pipelines[0]!.totals).toMatchObject({ blockers: 2, blockersResolved: 1, blockersOpen: 1, advisories: 1 });
    expect(snapUrgent.pipelines[0]!.steps.length).toBe(3);

    const heavyRepos = Array.from({ length: 180 }, (_, i) => ({
      path: `/home/dev/workspace/project-${i}`,
      name: `project-${i}`,
      aliasPaths: Array.from({ length: 4 }, (_, j) => `/home/dev/orca/workspaces/project-${i}/feature-refactor-${j}`),
    }));
    const snapHeavyMeta = makeSnap({ repos: heavyRepos, repoRoot: heavyRepos[0]!.path, pipelines: [] });
    expect(utf8ByteLength(JSON.stringify(snapHeavyMeta))).toBeGreaterThan(MAX_PERSISTED_SNAPSHOT_BYTES);
    const prunedMeta = pruneSnapshotForPersistence(snapHeavyMeta);
    expect(prunedMeta).not.toBeNull();
    expect(utf8ByteLength(JSON.stringify(prunedMeta))).toBeLessThanOrEqual(MAX_PERSISTED_SNAPSHOT_BYTES);
    expect(snapHeavyMeta.repos[0]!.aliasPaths).toHaveLength(4);

    const unshrinkablePolicy: PolicySummaryView = {
      ...BASE_POLICY,
      path: `/huge/${"p".repeat(52_000)}/policy.yaml`,
    };
    const snapUnshrinkable = makeSnap({ policy: unshrinkablePolicy });
    expect(pruneSnapshotForPersistence(snapUnshrinkable)).toBeNull();

    // Panel applySnapshot, patchHostSnapshotsInPlace (pause toggle), and config save keep live data intact and never persist >48 KB
    const h = mountPanel({
      initialStorage: { activeHost: "env:Gcp", followWorkspace: false, panelTab: "settings", settingsTab: "review", settingsScope: "__global__" },
      requests: {
        "v1.workspaceHost": () => ({ hostId: "local", workspaceId: null, repoRoot: null }),
        "v1.activeHost.set": () => ({ ok: true }),
        "v1.models.list": () => ({ ok: true, hostId: "env:Gcp", models: [] }),
        "v1.quotas.list": () => ({ ok: true, hostId: "env:Gcp", agents: [] }),
        "v1.snapshot": (p: unknown) => ((p as { cachedOnly?: boolean })?.cachedOnly ? null : snapHeavyMeta),
        "v1.pause.set": () => ({ ok: true, snapshot: { ...snapUnshrinkable, paused: true } }),
        "v1.config.save": () => ({ ok: true, policy: unshrinkablePolicy, snapshot: snapUnshrinkable }),
      },
    });
    cleanups.push(() => h.dispose());
    h.setup();
    await h.flush(12);
    const persistedHeavy = h.pluginStore.get("panel.snapshot") as V1PanelSnapshot | null;
    expect(persistedHeavy).not.toBeNull();
    expect(utf8ByteLength(JSON.stringify(persistedHeavy))).toBeLessThanOrEqual(MAX_PERSISTED_SNAPSHOT_BYTES);

    const revFamSel = findNodes(h.Panel(), (n) => n.type === "Select" && n.props["label"] === "Reviewer 跨家族策略")[0]!;
    h.change(revFamSel, "require_cross");
    await h.flush(4);
    const saveBtn = findNodes(h.Panel(), (n) => n.type === "Button" && collectText(n) === "保存")[0]!;
    h.press(saveBtn);
    await h.flush(12);
    expect(h.pluginStore.get("panel.snapshot")).toBeNull();

    const pauseBtn = findNodes(h.Panel(), (n) => n.type === "IconButton" && n.props["label"] === "暂停派发")[0]!;
    h.press(pauseBtn);
    await h.flush(12);
    expect(h.pluginStore.get("panel.snapshot")).toBeNull();
    expect(collectText(h.Panel())).toContain("已暂停");

    // Worker live write & legacy migration never persist >48 KB payloads
    const tmpDir = mkdtempSync(join(tmpdir(), "owlgate-f1-budget-"));
    cleanups.push(() => rmSync(tmpDir, { recursive: true, force: true }));
    const workerStorage = new Map<string, unknown>([
      ["snapshotCache:v1", { "env:Gcp": snapHeavyMeta, "env:Oversized": snapUnshrinkable }],
    ]);
    const workerHandlers = new Map<string, (req?: unknown) => Promise<unknown>>();
    const writtenBytesByKey = new Map<string, number>();
    createPluginWorker({
      v1DbPath: join(tmpDir, "v1.sqlite"),
      discoverHosts: async () => ({
        hosts: [
          { hostId: "local", label: "本地", kind: "local" },
          { hostId: "env:Gcp", label: "Gcp", kind: "environment", envName: "Gcp" },
        ],
      }),
      remoteOps: {
        listRepos: async () => heavyRepos,
        runRemote: async (_env, args) => args[0] === "status"
          ? {
              ok: true,
              output: {
                schema_version: 1, ok: true, command: "status", protocol_version: 1,
                data: {
                  cliVersion: PLUGIN_VERSION,
                  presence: "online",
                  paused: false,
                  delegation: { presence: "online", route: "default_online", enabled: true, activeLease: null, pendingDecisions: [] },
                  pipelines: pinnedWorktrees,
                },
              },
            }
          : { ok: false, output: null, error: "unexpected" },
      },
    })({
      log: () => {},
      host: { call: async () => null },
      panels: { handle: (name, fn) => { workerHandlers.set(name, fn as (req?: unknown) => Promise<unknown>); }, post: () => {} },
      hooks: { on: () => {} },
      storage: {
        get: async (k) => workerStorage.get(k) ?? null,
        set: async (k, v) => {
          workerStorage.set(k, v);
          if (k.startsWith("snapshotCache:v1:") && v !== null) {
            writtenBytesByKey.set(k, utf8ByteLength(JSON.stringify(v)));
          }
        },
        delete: async (k) => { workerStorage.delete(k); },
      },
    });
    const liveGcp = (await workerHandlers.get("v1.snapshot")!({ hostId: "env:Gcp", repoRoot: "/srv/owlgate", force: true })) as V1PanelSnapshot;
    expect(liveGcp.repos.find((r) => r.path === heavyRepos[0]!.path)?.aliasPaths).toHaveLength(4);
    await deactivate();
    expect(writtenBytesByKey.get("snapshotCache:v1:env:Gcp")).toBeLessThanOrEqual(MAX_PERSISTED_SNAPSHOT_BYTES);
    expect(workerStorage.has("snapshotCache:v1:env:Oversized")).toBe(false);
    const persistedWorkerGcp = workerStorage.get("snapshotCache:v1:env:Gcp") as V1PanelSnapshot;
    expect(persistedWorkerGcp.pipelines.length).toBeLessThanOrEqual(MAX_PERSISTED_PIPELINES);
    for (const p of persistedWorkerGcp.pipelines) {
      expect(p.steps.length).toBeLessThanOrEqual(MAX_PERSISTED_STEPS_PER_PIPELINE);
    }
  });

  it("calibrates outdated cached pluginVersion to PLUGIN_VERSION, recomputes cliUpdateAvailable, and strips obsolete pluginUpdate", () => {
    const frozenOld = makeSnap({
      pluginVersion: "3.1.0",
      cliVersion: "3.1.0",
      cliUpdateAvailable: false,
      pluginUpdate: {
        latestVersion: "3.2.0",
        updateAvailable: true,
        command: "orca plugin update owlgate",
      },
    });
    expect(isPluginVersionMismatched(frozenOld)).toBe(true);
    const calibrated = calibrateCachedSnapshot(frozenOld);
    expect(calibrated.pluginVersion).toBe(PLUGIN_VERSION);
    expect(calibrated.cliUpdateAvailable).toBe(true);
    expect(calibrated.pluginUpdate).toBeUndefined();
    expect(isPluginVersionMismatched(calibrated)).toBe(false);

    const matchingCli = calibrateCachedSnapshot(makeSnap({
      pluginVersion: "3.1.0",
      cliVersion: PLUGIN_VERSION,
      cliUpdateAvailable: true,
    }));
    expect(matchingCli.pluginVersion).toBe(PLUGIN_VERSION);
    expect(matchingCli.cliUpdateAvailable).toBe(false);
  });

  it("splits worker snapshotCache per host, migrates and clears legacy snapshotCache:v1, marks hydrated entries persistPruned, and logs storage.set failures", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "owlgate-cache-split-"));
    cleanups.push(() => rmSync(tmpDir, { recursive: true, force: true }));
    const dbPath = join(tmpDir, "v1.sqlite");

    const oldLegacySnap = makeSnap({
      hostId: "env:Gcp",
      pluginVersion: "3.1.0",
      cliVersion: "3.1.0",
      cliUpdateAvailable: false,
      pipelines: Array.from({ length: 20 }, (_, i) => makeHeavyPipeline(i)),
      refreshedAt: new Date(Date.now() - 10_000).toISOString(),
      lastSuccessAt: new Date(Date.now() - 10_000).toISOString(),
    });
    const storage = new Map<string, unknown>([
      ["snapshotCache:v1", { "env:Gcp": oldLegacySnap }],
    ]);
    const deletedKeys: string[] = [];
    const logs: string[] = [];
    let failNextHostSet = false;
    const handlers = new Map<string, (req?: unknown) => Promise<unknown>>();
    let remoteStatusCalls = 0;

    const api: OrcaWorkerApi = {
      log: (msg) => { logs.push(msg); },
      host: { call: async () => null },
      panels: { handle: (name, fn) => { handlers.set(name, fn as (req?: unknown) => Promise<unknown>); }, post: () => {} },
      hooks: { on: () => {} },
      storage: {
        get: async (k) => storage.get(k) ?? null,
        set: async (k, v) => {
          if (failNextHostSet && k === "snapshotCache:v1:env:Gcp") {
            failNextHostSet = false;
            throw new Error("quota_exceeded_256kb");
          }
          storage.set(k, v);
        },
        delete: async (k) => {
          deletedKeys.push(k);
          storage.delete(k);
        },
      },
    };

    createPluginWorker({
      v1DbPath: dbPath,
      discoverHosts: async () => ({
        hosts: [
          { hostId: "local", label: "本地", kind: "local" },
          { hostId: "env:Gcp", label: "Gcp", kind: "environment", envName: "Gcp" },
        ],
      }),
      remoteOps: {
        listRepos: async () => [{ path: "/srv/owlgate", name: "owlgate" }],
        runRemote: async (_env, args) => {
          if (args[0] === "status") {
            remoteStatusCalls += 1;
            return {
              ok: true,
              output: {
                schema_version: 1, ok: true, command: "status", protocol_version: 1,
                data: { cliVersion: PLUGIN_VERSION, presence: "online", paused: false, pipelines: [] },
              },
            };
          }
          return { ok: false, output: null, error: "unexpected" };
        },
      },
    })(api);

    // 1. Hydrated legacy snapshot carries calibrated version + persistPruned: true
    const cachedGcp = (await handlers.get("v1.snapshot")!({ hostId: "env:Gcp", cachedOnly: true })) as V1PanelSnapshot;
    expect(cachedGcp.pluginVersion).toBe(PLUGIN_VERSION);
    expect(cachedGcp.cliUpdateAvailable).toBe(true);
    expect(cachedGcp.persistPruned).toBe(true);

    // 2. Hydrated entry has liveAt unset -> maxAgeMs still triggers live fetch and clears persistPruned
    failNextHostSet = true;
    const liveGcp = (await handlers.get("v1.snapshot")!({ hostId: "env:Gcp", maxAgeMs: 45_000 })) as V1PanelSnapshot;
    expect(remoteStatusCalls).toBe(1);
    expect(liveGcp.cliVersion).toBe(PLUGIN_VERSION);
    expect(liveGcp.persistPruned).toBeUndefined();

    // Flush persists so failing storage.set runs and records diagnostic warning
    await new Promise((r) => setTimeout(r, 30));
    const diag = (await handlers.get("diagnostics.list")!({ hostId: "env:Gcp" })) as V1DiagnosticsListResponse;
    expect(diag.entries.some((e) => e.event === "storage.persist.error" && e.detail.includes("quota_exceeded_256kb"))).toBe(true);
    expect(logs.some((l) => l.includes("snapshotCache:v1:env:Gcp") && l.includes("quota_exceeded_256kb"))).toBe(true);

    // 3. Subsequent live fetch persists per-host key + index and deletes legacy snapshotCache:v1
    await handlers.get("v1.snapshot")!({ hostId: "env:Gcp", force: true });
    await handlers.get("v1.snapshot")!({ hostId: "local", force: true });
    await deactivate();

    expect(deletedKeys).toContain("snapshotCache:v1");
    expect(storage.has("snapshotCache:v1")).toBe(false);
    expect(storage.get("snapshotCache:index:v1")).toEqual(expect.arrayContaining(["env:Gcp", "local"]));
    const persistedGcp = storage.get("snapshotCache:v1:env:Gcp") as V1PanelSnapshot;
    expect(persistedGcp.persistPruned).toBe(true);
    expect(utf8ByteLength(JSON.stringify(persistedGcp))).toBeLessThanOrEqual(MAX_PERSISTED_SNAPSHOT_BYTES);
    expect(storage.get("snapshotCache:v1:local")).toBeDefined();
  });

  it("discards cross-version panel.snapshot, purges legacy panel.hostCache, and prefers Worker cache without showing v3.1.0", async () => {
    const oldFrozenSnap = makeSnap({
      hostId: "env:Gcp",
      pluginVersion: "3.1.0",
      cliVersion: "3.1.0",
      cliUpdateAvailable: false,
      refreshedAt: "2026-12-10T00:00:00.000Z",
      lastSuccessAt: "2026-12-10T00:00:00.000Z",
    });
    const workerFreshSnap = makeSnap({
      hostId: "env:Gcp",
      pluginVersion: PLUGIN_VERSION,
      cliVersion: "3.1.0",
      cliUpdateAvailable: true,
      refreshedAt: new Date().toISOString(),
      lastSuccessAt: new Date().toISOString(),
    });
    let resolveLive: ((s: V1PanelSnapshot) => void) | null = null;
    const h = mountPanel({
      initialStorage: { activeHost: "env:Gcp", followWorkspace: false, panelTab: "timeline" },
      initialPluginStorage: {
        "panel.snapshot": oldFrozenSnap,
        "panel.hostCache": {
          "env:Gcp": { snapshot: oldFrozenSnap, liveAtMs: Date.parse("2026-12-10T00:00:00.000Z") },
          "env:Mini": { snapshot: { ...oldFrozenSnap, hostId: "env:Mini", pluginVersion: "4.2.0" }, liveAtMs: Date.parse("2026-12-10T00:00:00.000Z") },
        },
      },
      requests: {
        "v1.workspaceHost": () => ({ hostId: "local", workspaceId: null, repoRoot: null }),
        "v1.activeHost.set": () => ({ ok: true }),
        "v1.snapshot": (p: unknown) => {
          const r = (p ?? {}) as { cachedOnly?: boolean };
          if (r.cachedOnly) return workerFreshSnap;
          return new Promise<V1PanelSnapshot>((res) => { resolveLive = res; });
        },
      },
    });
    cleanups.push(() => h.dispose());

    // Frame 0 must NOT render frozen v3.1.0 or green "运行中"
    const frame0 = collectText(h.Panel());
    expect(frame0).not.toContain("v3.1.0");
    expect(frame0).not.toContain("运行中");

    h.setup();
    await h.flush(12);

    // Legacy persisted panel.hostCache is purged to {} and never stores multi-host snapshots again
    expect(h.pluginStore.get("panel.hostCache")).toEqual({});

    // Worker's fresh calibrated snapshot is displayed with current PLUGIN_VERSION + CLI upgrade button
    const afterInit = collectText(h.Panel());
    expect(afterInit).toContain(`v${PLUGIN_VERSION}`);
    expect(afterInit).toContain("CLI 3.1.0");
    expect(afterInit).toContain("升级");
    expect(afterInit).not.toContain("v3.1.0");
    expect(resolveLive).toBeNull();
  });

  it("treats persisted/hydrated pruned snapshot with 10s-old refreshedAt as display-only and still triggers live v1.snapshot in initPanel and switchHost (Oracle P1)", async () => {
    const tenSecAgo = new Date(Date.now() - 10_000).toISOString();
    const prunedPersistedSnap = pruneSnapshotForPersistence(
      makeSnap({
        hostId: "env:Gcp",
        pipelines: [makeHeavyPipeline(0)],
        refreshedAt: tenSecAgo,
        lastSuccessAt: tenSecAgo,
      }),
    )!;
    const liveFullSnap = makeSnap({
      hostId: "env:Gcp",
      pipelines: [makeHeavyPipeline(0)],
      refreshedAt: new Date().toISOString(),
      lastSuccessAt: new Date().toISOString(),
    });
    const localFullSnap = makeSnap({
      hostId: "local",
      repoRoot: "/local/repo",
      repos: [{ path: "/local/repo", name: "local-repo" }],
      refreshedAt: new Date().toISOString(),
      lastSuccessAt: new Date().toISOString(),
    });

    // (a) initPanel with 10s-old pruned persisted panel.snapshot AND 10s-old pruned Worker hydrated cache
    let resolveInitLive: ((s: V1PanelSnapshot) => void) | null = null;
    let initLiveCalls = 0;
    const hInit = mountPanel({
      initialStorage: { activeHost: "env:Gcp", followWorkspace: false, panelTab: "timeline" },
      initialPluginStorage: { "panel.snapshot": prunedPersistedSnap },
      requests: {
        "v1.workspaceHost": () => ({ hostId: "local", workspaceId: null, repoRoot: null }),
        "v1.activeHost.set": () => ({ ok: true }),
        "v1.snapshot": (p: unknown) => {
          const r = (p ?? {}) as { cachedOnly?: boolean };
          if (r.cachedOnly) return prunedPersistedSnap;
          initLiveCalls += 1;
          return new Promise<V1PanelSnapshot>((res) => { resolveInitLive = res; });
        },
      },
    });
    cleanups.push(() => hInit.dispose());

    // Frame 0 renders display-only stale state (never live green "运行中")
    expect(collectText(hInit.Panel())).toContain("已离线");
    expect(collectText(hInit.Panel())).not.toContain("运行中");

    hInit.setup();
    await hInit.flush(12);

    // Must NOT have taken <45s fresh fast-path; live v1.snapshot must be in flight
    expect(initLiveCalls).toBe(1);
    expect(resolveInitLive).not.toBeNull();
    expect(collectText(hInit.Panel())).toContain("已离线");
    expect(collectText(hInit.Panel())).not.toContain("运行中");

    // Once live refresh resolves, persistPruned is cleared and panel transitions to green "运行中"
    resolveInitLive!(liveFullSnap);
    await hInit.flush(12);
    expect(collectText(hInit.Panel())).toContain("运行中");
    expect((hInit.pluginStore.get("panel.snapshot") as V1PanelSnapshot).persistPruned).toBe(true);

    // (b) switchHost hitting a 10s-old pruned Worker hydrated cache also triggers live refresh and is not rendered as live
    let resolveSwitchLive: ((s: V1PanelSnapshot) => void) | null = null;
    let switchLiveCalls = 0;
    const hSwitch = mountPanel({
      initialStorage: { activeHost: "local", followWorkspace: false, panelTab: "timeline" },
      requests: {
        "v1.workspaceHost": () => ({ hostId: "local", workspaceId: null, repoRoot: null }),
        "v1.activeHost.set": () => ({ ok: true }),
        "v1.snapshot": (p: unknown) => {
          const r = (p ?? {}) as { hostId?: string; cachedOnly?: boolean };
          if (r.hostId === "local") return localFullSnap;
          if (r.cachedOnly) return prunedPersistedSnap;
          switchLiveCalls += 1;
          return new Promise<V1PanelSnapshot>((res) => { resolveSwitchLive = res; });
        },
      },
    });
    cleanups.push(() => hSwitch.dispose());
    hSwitch.setup();
    await hSwitch.flush(12);
    expect(collectText(hSwitch.Panel())).toContain("运行中");

    const hostSel = findNodes(
      hSwitch.Panel(),
      (n) => n.type === "Select" && n.props["label"] === m.header_host_select_label({}, { locale: "zh-CN" }),
    )[0]!;
    hSwitch.change(hostSel, "env:Gcp");
    await hSwitch.flush(12);

    expect(switchLiveCalls).toBe(1);
    expect(resolveSwitchLive).not.toBeNull();
    expect(collectText(hSwitch.Panel())).toContain("已离线");
    expect(collectText(hSwitch.Panel())).not.toContain("运行中");

    resolveSwitchLive!(liveFullSnap);
    await hSwitch.flush(12);
    expect(collectText(hSwitch.Panel())).toContain("运行中");
  });

  it("marks aged (>=45s) in-memory warm cache as stale on switchHost and queries Worker cachedOnly to adopt fresher Worker memory snapshot", async () => {
    const baseNow = Date.now();
    const localSnap = makeSnap({
      hostId: "local",
      repoRoot: "/local/repo",
      repos: [{ path: "/local/repo", name: "local-repo" }],
      refreshedAt: new Date(baseNow).toISOString(),
      lastSuccessAt: new Date(baseNow).toISOString(),
    });
    const initialGcp = makeSnap({
      hostId: "env:Gcp",
      cliVersion: "3.1.0",
      cliUpdateAvailable: true,
      refreshedAt: new Date(baseNow).toISOString(),
      lastSuccessAt: new Date(baseNow).toISOString(),
    });
    const newerWorkerGcp = makeSnap({
      hostId: "env:Gcp",
      cliVersion: PLUGIN_VERSION,
      cliUpdateAvailable: false,
      refreshedAt: new Date(baseNow + 90_000).toISOString(),
      lastSuccessAt: new Date(baseNow + 90_000).toISOString(),
    });

    let gcpCachedOnlyCalls = 0;
    let gcpLiveCalls = 0;
    let workerHasFreshGcp = false;
    const h = mountPanel({
      initialStorage: { activeHost: "env:Gcp", followWorkspace: false, panelTab: "timeline" },
      requests: {
        "v1.workspaceHost": () => ({ hostId: "local", workspaceId: null, repoRoot: null }),
        "v1.activeHost.set": () => ({ ok: true }),
        "v1.snapshot": (p: unknown) => {
          const r = (p ?? {}) as { hostId?: string; cachedOnly?: boolean };
          if (r.hostId === "local") return localSnap;
          if (r.cachedOnly) {
            gcpCachedOnlyCalls += 1;
            return workerHasFreshGcp ? newerWorkerGcp : null;
          }
          gcpLiveCalls += 1;
          return initialGcp;
        },
      },
    });
    cleanups.push(() => h.dispose());

    // Step 1: Load env:Gcp live (populates in-memory hostCache["env:Gcp"])
    h.setup();
    await h.flush(12);
    expect(collectText(h.Panel())).toContain("CLI 3.1.0");
    expect(h.pluginStore.has("panel.hostCache")).toBe(false);

    // Step 2: Switch to local
    const selectHost = (target: string) => {
      const sel = findNodes(
        h.Panel(),
        (n) => n.type === "Select" && n.props["label"] === m.header_host_select_label({}, { locale: "zh-CN" }),
      )[0]!;
      h.change(sel, target);
    };
    selectHost("local");
    await h.flush(12);

    // Step 3: Advance clock by 90s (> 45s TTL); Worker now has a fresher in-memory snapshot for env:Gcp
    const realDateNow = Date.now;
    Date.now = () => baseNow + 90_000;
    cleanups.push(() => { Date.now = realDateNow; });
    workerHasFreshGcp = true;
    gcpCachedOnlyCalls = 0;
    gcpLiveCalls = 0;

    selectHost("env:Gcp");
    await h.flush(12);

    // Must have queried Worker cachedOnly despite hitting aged in-memory warmSnap, and adopted newerWorkerGcp immediately
    expect(gcpCachedOnlyCalls).toBe(1);
    expect(gcpLiveCalls).toBe(0);
    const text = collectText(h.Panel());
    expect(text).toContain("运行中");
    expect(text).toContain(`v${PLUGIN_VERSION}`);
    expect(text).not.toContain("CLI 3.1.0");
  });
});
