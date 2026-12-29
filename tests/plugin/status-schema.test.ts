import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { OrcaWorkerApi } from "orca/worker";
import { SqliteV1Store } from "../../src/adapters/sqlite/store.js";
import type { StatusSnapshot } from "../../src/contracts/index.js";
import { PLUGIN_VERSION } from "../../src/apps/plugin/plugin-version.js";
import { buildPairedEnvSnapshot } from "../helpers/paired-host.js";
import type { V1PanelSnapshot } from "../../src/apps/plugin/views/snapshot.js";
import { createPluginWorker, deactivate } from "../../src/apps/plugin/worker.js";
import { readForwardedDelegation } from "../../src/usecases/delegation/state.js";
import { collectText, findNodes, loadPanelCheckScenarios, mountPanel, pickHostRow } from "./helpers/panel-harness.js";
import { buildStatusSnapshot } from "../../src/usecases/status/snapshot.js";
import { readStatusSnapshot } from "../../src/kernel/status-reading.js";
import type { CaseRecord, RoundRecord } from "../../src/ports/store.js";

type Payload = StatusSnapshot & Record<string, unknown> & { snapshotVersion?: unknown };
const lease = { leaseId: "l1", scopeType: "repo", repo: "o/r", grantedAt: "2026-12-20T00:00:00Z", expiresAt: "2026-12-22T00:00:00Z" } as const;

function payload(edit: (data: any) => void = () => {}): Payload {
  const store = new SqliteV1Store(":memory:");
  try {
    const caseRecord: CaseRecord = {
      caseId: "rev-1", role: "reviewer", kind: "review", repo: "o/r", branch: "feat/x", worktreePath: "/r", status: "block", round: 1, baseSha: null, lastReviewedSha: "abc",
      planPath: null, planHash: null, createdAt: "2026-12-20T10:00:00Z", updatedAt: "2026-12-20T10:05:00Z",
    };
    const round: RoundRecord = {
      caseId: "rev-1", round: 1, headSha: "abc", trigger: "manual", ruleIndex: null, reason: "r", agent: "codex", model: "m", effort: "high", family: "openai", orcaRunId: null, orcaTaskId: null,
      orcaDispatchId: null, terminalHandle: null, sessionId: null, startedAt: "2026-12-20T10:00:00Z", endedAt: "2026-12-20T10:05:00Z",
      result: JSON.stringify({ verdict: "BLOCK", summary: "s", findings: [{ id: "F1" }], risk: "L2", matched_rule_ids: ["L2-X"], risk_matches: [{ id: "L2-X", reason: "r", matchedPaths: ["a"], reviewMode: "warn" }] }),
    };
    const findings = [{ caseId: "rev-1", findingId: "F1", firstRound: 1, lastRound: 1, severity: "blocker", file: "a.ts", line: 1, claim: "c", status: "open", dispute: null, rulingReason: null }] as const;
    const snapshot = buildStatusSnapshot(store, {
      pipelineInputs: [{ caseRecord, rounds: [round], findings }], delegation: readForwardedDelegation(store, null, "o/r"), liveCheckouts: [], resolveEffectivePrimary: () => null,
      rubrics: { repoRoot: null, repoMode: "none" },
    });
    const data = JSON.parse(JSON.stringify({ cliVersion: PLUGIN_VERSION, repoRoot: "/r", ...snapshot, worktreeDiff: { worktreePath: "/r", scope: "clean", files: 0, added: 0, deleted: 0 } }));
    edit(data);
    return data;
  } finally { store.close(); }
}
const output = (data: unknown) => ({ ok: true, forwarded: true, output: { schema_version: 1 as const, ok: true, command: "status", protocol_version: 1, data: data as Record<string, unknown> } });
const remote = (data: unknown, onPreview?: (p: V1PanelSnapshot) => void) => buildPairedEnvSnapshot("Gcp", {
  hostId: "env:Gcp", hosts: [], repoRoot: "/r", ...(onPreview ? { onPreview } : {}), ops: { listRepos: async () => { await new Promise((r) => setTimeout(r, 5)); return []; }, runRemote: async () => output(data) },
});

describe("versioned status format", () => {
  it("shows a valid payload exactly as the other host sent it", async () => {
    const data = payload((d) => { d.addedLater = 1; d.pipelines[0].steps[0].addedLater = "x"; }), snap = await remote(data);
    expect(snap.hostError).toBeNull();
    expect(snap.supportsTimedGrant).toBe(true);
    for (const key of ["pipelines", "delegation", "worktreeBadge", "worktreeDiff", "rubricsCatalog"] as const) expect(snap[key], key).toEqual(data[key]);
    expect(snap.pipelines[0]).toMatchObject({ state: "blocked", steps: [{ verdict: "block", risk: { tier: "L2" } }], findings: [{ id: "F1" }] });
  });

  it.each<[string, (d: any) => void, string]>([
    ["verdict", (d) => { d.pipelines[0].steps[0].verdict = "postponed"; }, "/pipelines/0/steps/0/verdict"],
    ["finding status", (d) => { d.pipelines[0].findings[0].status = "parked"; }, "/pipelines/0/findings/0/status"],
    ["group state", (d) => { d.pipelines[0].state = "parked"; }, "/pipelines/0/state"],
    ["previous version", (d) => { d.snapshotVersion = 1; }, "/snapshotVersion"],
    ["version type", (d) => { d.snapshotVersion = "1"; }, "/snapshotVersion"],
    ["missing part", (d) => { delete d.delegation; }, "/delegation"],
    ["finding without its review", (d) => { delete d.pipelines[0].findings[0].caseId; }, "/pipelines/0/findings/0/caseId"],
    ["finding with an empty review", (d) => { d.pipelines[0].findings[0].caseId = ""; }, "/pipelines/0/findings/0/caseId"],
    ["repeated finding", (d) => { d.pipelines[0].findings.push(d.pipelines[0].findings[0]); }, "/pipelines/0/findings/1"],
    ["inactive grant used for a decision", (d) => { Object.assign(d.delegation, { presence: "resting", route: "lease", allowOracleDecide: true, activeLease: { ...lease, requiresRenewal: true } }); }, "/delegation"],
    ["zero duration lease", (d) => { Object.assign(d.delegation, { presence: "resting", route: "lease", activeLease: { ...lease, expiresAt: lease.grantedAt } }); }, "/delegation"],
    ["lease route without a lease", (d) => { Object.assign(d.delegation, { presence: "resting", route: "lease", activeLease: null }); }, "/delegation"],
  ])("asks for an upgrade instead of guessing an unknown %s", async (_name, edit, path) => {
    const previews: V1PanelSnapshot[] = [], snap = await remote(payload(edit), (p) => previews.push(p));
    expect(snap).toMatchObject({ pipelines: [], cliUpdateAvailable: true, hostError: expect.stringContaining(`(${path}); upgrade remote owlgate CLI`) });
    expect(snap.delegation).toBeUndefined();
    expect(previews).toEqual([]);
  });

  it("accepts a consistent lease", () => {
    expect(readStatusSnapshot(payload((d) => Object.assign(d.delegation, { presence: "resting", route: "lease", allowOracleDecide: true, activeLease: lease }))).kind).toBe("ok");
    expect(readStatusSnapshot(payload((d) => Object.assign(d.delegation, { presence: "online", route: "pep_blocked", allowOracleDecide: false, activeLease: { ...lease, requiresRenewal: true } }))).kind).toBe("ok");
  });

  it("accepts the same finding id in two reviews", () => {
    expect(readStatusSnapshot(payload((d) => d.pipelines[0].findings.push({ ...d.pipelines[0].findings[0], caseId: "rev-2" }))).kind).toBe("ok");
  });

  it("asks for a plugin update when the other host is newer", async () => {
    expect(await remote(payload((d) => { d.snapshotVersion = 3; }))).toMatchObject({ pipelines: [], cliUpdateAvailable: false, hostError: expect.stringMatching(/status format 3.*update the OwlGate plugin/) });
    const newerCli = await remote(payload((d) => { d.cliVersion = "99.0.0"; d.pipelines[0].state = "parked"; }));
    expect(newerCli).toMatchObject({ cliUpdateAvailable: false, hostError: expect.stringContaining("update the OwlGate plugin") });
  });

  it("still reads a host without a format version", async () => {
    const snap = await remote(payload((d) => { delete d.snapshotVersion; }));
    expect(snap).toMatchObject({ hostError: null, supportsTimedGrant: false, pipelines: [{ state: "blocked", steps: [{ verdict: "block" }] }] });
  });
});

describe("versioned status format in the worker", () => {
  let dir = "";
  afterEach(async () => { await deactivate(); rmSync(dir, { recursive: true, force: true }); });

  it("does not bring back old rows after an unreadable payload", async () => {
    dir = mkdtempSync(join(tmpdir(), "owlgate-status-schema-"));
    const handlers = new Map<string, (req: unknown) => Promise<V1PanelSnapshot>>();
    let data = payload(), now = Date.parse("2026-12-20T12:00:00Z");
    createPluginWorker({
      v1DbPath: join(dir, "v1.sqlite"), now: () => now,
      discoverHosts: async () => ({ hosts: [{ hostId: "local", label: "Local", kind: "local" }, { hostId: "env:Gcp", label: "Gcp", kind: "environment", envName: "Gcp" }] }),
      listModels: async () => ({ models: [] }),
      remoteOps: { listRepos: async () => [{ path: "/r", name: "r" }], runRemote: async (_env, args) => (args[0] === "status" ? output(data) : { ok: false, output: null, error: "unused" }) },
    })({
      log: () => {}, host: { call: async () => null }, panels: { handle: (name: string, fn: never) => { handlers.set(name, fn); }, post: () => {} },
      hooks: { on: () => {} }, storage: { get: async () => null, set: async () => {} },
    } as unknown as OrcaWorkerApi);
    await Promise.resolve();
    const read = () => { now += 60_000; return handlers.get("v1.snapshot")!({ hostId: "env:Gcp", repoRoot: "/r", force: true }); };
    expect((await read()).pipelines).toHaveLength(1);
    data = payload((d) => { d.pipelines[0].steps[0].verdict = "postponed"; });
    for (let i = 0; i < 2; i++) expect(await read()).toMatchObject({ pipelines: [], hostError: expect.stringContaining("/pipelines/0/steps/0/verdict") });
  });
});

describe("versioned status format in the panel", () => {
  const base = loadPanelCheckScenarios()["timeline_worktree"]!.requests!["v1.snapshot"] as V1PanelSnapshot;
  const hosts = [{ hostId: "local", label: "Local", kind: "local" as const, reachable: true, stale: false }, { hostId: "env:Gcp", label: "Gcp", kind: "environment" as const, reachable: true, stale: false }];
  const host = (snap: V1PanelSnapshot): V1PanelSnapshot => { const at = new Date().toISOString(); return { ...snap, hosts, refreshedAt: at, lastSuccessAt: at, dataStale: false }; };
  const good = async () => host(await remote(payload((d) => { d.pipelines[0].branch = "feat/old-row"; })));
  const rejected = async () => host(await remote(payload((d) => { d.snapshotVersion = 3; })));

  async function panel(first: V1PanelSnapshot) {
    const state = { live: first, cached: null as V1PanelSnapshot | null };
    const h = mountPanel({
      initialStorage: { activeHost: "env:Gcp", followWorkspace: false, panelTab: "timeline" },
      requests: {
        "v1.workspaceHost": () => ({ hostId: "local", workspaceId: null, repoRoot: null }), "v1.activeHost.set": () => ({ ok: true }),
        "v1.snapshot": (p: { hostId?: string; cachedOnly?: boolean }) => (p.hostId === "local" ? { ...host(base), hostId: "local" } : p.cachedOnly ? state.cached : state.live),
      },
    });
    h.setup(); await h.flush(12);
    const reopen = async () => { pickHostRow(h, "本地"); await h.flush(12); pickHostRow(h, "Gcp"); await h.flush(12); };
    const refresh = async () => { h.press(findNodes(h.Panel(), (n) => n.props["icon"] === "refresh")[0]!); await h.flush(12); };
    return { h, state, reopen, refresh, text: () => collectText(h.Panel()) };
  }

  it.each(["push", "refresh"])("never shows an old row again after a rejected %s", async (via) => {
    const p = await panel(await good()), bad = await rejected();
    try {
      expect(p.text()).toContain("feat/old-row");
      p.state.live = bad;
      if (via === "push") { p.h.emitEvent("v1.snapshot.updated", bad); await p.h.flush(12); } else await p.refresh();
      for (const again of [p.reopen, async () => { p.h.setup(); await p.h.flush(12); }]) {
        await again();
        expect(p.text()).not.toContain("feat/old-row");
        expect(p.text()).toContain("update the OwlGate plugin");
      }
      p.state.live = await good();
      await p.reopen();
      expect(p.text()).toContain("feat/old-row");
      expect(p.text()).not.toContain("update the OwlGate plugin");
    } finally { p.h.dispose(); }
  });

  it("keeps the last rows when the connection fails", async () => {
    const p = await panel(await good());
    try {
      p.state.live = { ...(await good()), pipelines: [], dataStale: true, hostError: "relay_disconnected" };
      p.h.emitEvent("v1.snapshot.updated", p.state.live); await p.h.flush(12);
      await p.reopen();
      expect(p.text()).toContain("feat/old-row");
    } finally { p.h.dispose(); }
  });
});
