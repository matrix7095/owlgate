import { execFileSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { OrcaWorkerApi } from "orca/worker";
import { SqliteV1Store } from "../../src/adapters/sqlite/store.js";
import type { StatusSnapshot } from "../../src/contracts/index.js";
import { PLUGIN_VERSION } from "../../src/apps/plugin/plugin-version.js";
import { buildPairedEnvSnapshot } from "../helpers/paired-host.js";
import type { V1ActionResult } from "../../src/apps/plugin/views/replies.js";
import type { V1PanelSnapshot } from "../../src/apps/plugin/views/snapshot.js";
import { createPluginWorker, deactivate } from "../../src/apps/plugin/worker.js";
import { readForwardedDelegation } from "../../src/usecases/delegation/state.js";
import { collectText, findNodes, loadPanelCheckScenarios, mountPanel, pickHostRow } from "./helpers/panel-harness.js";
import { buildStatusSnapshot } from "../../src/usecases/status/snapshot.js";
import { readStatusSnapshot } from "../../src/kernel/status-reading.js";
import type { CaseRecord, RoundRecord } from "../../src/ports/store.js";

type Payload = StatusSnapshot & Record<string, unknown> & { snapshotVersion?: unknown };
const lease = { leaseId: "l1", scopeType: "repo", repo: "o/r", grantedAt: "2026-12-20T00:00:00Z", expiresAt: "2026-12-22T00:00:00Z" } as const;

const caseRecord: CaseRecord = {
  caseId: "rev-1", role: "reviewer", kind: "review", repo: "o/r", branch: "feat/x", worktreePath: "/r", status: "block", round: 1, baseSha: null, lastReviewedSha: "abc",
  planPath: null, planHash: null, createdAt: "2026-12-20T10:00:00Z", updatedAt: "2026-12-20T10:05:00Z",
};

function payload(edit: (data: any) => void = () => {}): Payload {
  const store = new SqliteV1Store(":memory:");
  try {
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
const decision = { caseId: "dec-1", leaseId: lease.leaseId, route: "auto_decide", optionId: "opt_a", confidence: "high", rationale: "Keep the cache", compensationJson: null, reviewStatus: "pending", reviewedAt: null, createdAt: "2026-12-20T01:00:00Z" } as const;
function upgrading(version: 1 | 2, scopeType: "repo" | "global", ended = false): Payload {
  return payload((d) => {
    const previous = version === 1, running = previous && !ended, terms = { ...lease, scopeType, repo: scopeType === "repo" ? lease.repo : null };
    d.snapshotVersion = version;
    if (previous) d.cliVersion = "5.4.17";
    d.presence = running ? "resting" : "online";
    Object.assign(d.delegation, {
      presence: d.presence, route: running ? "lease" : ended ? "default_online" : "pep_blocked", allowOracleDecide: running,
      reason: running ? "Matched active delegation lease l1 (remaining quota 4/5)." : "Online",
      reasonCode: running ? "lease_active" : ended ? "default_online" : "lease_requires_renewal",
      activeLease: ended ? null : previous ? { ...terms, maxDecisions: 5, usedDecisions: 1 } : { ...terms, requiresRenewal: true },
      remainingLeaseMs: ended ? null : 3_600_000, pendingDecisions: [decision], recentDecisions: [decision],
      ...(previous ? { remainingBudget: ended ? null : 4 } : {}), ...(running ? { reasonParams: { leaseId: lease.leaseId, remaining: 4, max: 5 } } : {}),
    });
  });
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
    ["unrecognized version", (d) => { d.snapshotVersion = 0; }, "/snapshotVersion"],
    ["missing format 1 budget", (d) => { d.snapshotVersion = 1; }, "/delegation/remainingBudget"],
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

  it.each<[string, (d: any) => void]>([
    ["missing maximum", (d) => { delete d.delegation.activeLease.maxDecisions; }],
    ["negative use", (d) => { d.delegation.activeLease.usedDecisions = -1; }],
    ["overuse", (d) => { d.delegation.activeLease.usedDecisions = 6; }],
    ["inconsistent amount", (d) => { d.delegation.remainingBudget = 0; }],
    ["bad finding", (d) => { d.pipelines[0].findings.push(d.pipelines[0].findings[0]); }],
  ])("rejects format 1 with %s", async (_name, edit) => {
    const data = upgrading(1, "repo");
    edit(data);
    expect(await remote(data)).toMatchObject({ pipelines: [], supportsTimedGrant: false, hostError: expect.stringContaining("cannot read") });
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

  async function worker(status: () => Payload, send: (args: readonly string[]) => void = () => {}) {
    dir = mkdtempSync(join(tmpdir(), "owlgate-status-schema-"));
    const handlers = new Map<string, (req: unknown) => Promise<unknown>>();
    let now = Date.parse("2026-12-20T12:00:00Z");
    createPluginWorker({
      v1DbPath: join(dir, "v1.sqlite"), now: () => now,
      discoverHosts: async () => ({ hosts: [{ hostId: "local", label: "Local", kind: "local" }, { hostId: "env:Gcp", label: "Gcp", kind: "environment", envName: "Gcp" }] }),
      listModels: async () => ({ models: [] }),
      remoteOps: { listRepos: async () => [{ path: "/r", name: "r" }], runRemote: async (_env, args) => {
        if (args[0] !== "status") send(args);
        return output(status());
      } },
    })({
      log: () => {}, host: { call: async () => null }, panels: { handle: (name: string, fn: never) => { handlers.set(name, fn); }, post: () => {} },
      hooks: { on: () => {} }, storage: { get: async () => null, set: async () => {} },
    } as unknown as OrcaWorkerApi);
    await Promise.resolve();
    const read = (hostId = "env:Gcp", repoRoot = "/r") => { now += 60_000; return handlers.get("v1.snapshot")!({ hostId, repoRoot, force: true }) as Promise<V1PanelSnapshot>; };
    return { read, handlers };
  }

  async function endFromPanel(snap: V1PanelSnapshot, handlers: Map<string, (req: unknown) => Promise<unknown>>) {
    let result: Promise<V1ActionResult> | undefined;
    const h = mountPanel({
      initialStorage: { activeHost: snap.hostId, followWorkspace: false, panelTab: "timeline" },
      requests: {
        "v1.workspaceHost": () => ({ hostId: "local", workspaceId: null, repoRoot: null }),
        "v1.activeHost.set": () => ({ ok: true }), "v1.snapshot": () => snap,
        "v1.delegation.revokeLease": (req: unknown) => (result = handlers.get("v1.delegation.revokeLease")!(req) as Promise<V1ActionResult>),
      },
    });
    try {
      h.setup(); await h.flush(12);
      if (snap.hostId !== "local") expect(collectText(h.Panel())).toContain("feat/x");
      const end = findNodes(h.Panel(), (n) => n.type === "Button" && collectText(n) === "结束托管")[0];
      expect(end).toBeDefined();
      if (snap.delegation?.activeLease?.requiresRenewal) expect(end!.props["tooltip"]).not.toContain("正在托管");
      h.press(end!); await h.flush(12);
      expect(h.requestsSent.filter(({ method }) => method.includes(".delegation."))).toMatchObject([{ method: "v1.delegation.revokeLease", payload: { hostId: snap.hostId } }]);
      expect(await result).toMatchObject({ ok: true, snapshot: { delegation: { presence: "online", activeLease: null, pendingDecisions: [decision] } } });
    } finally { h.dispose(); }
  }

  it.each([[1, "repo"], [1, "global"], [2, "repo"], [2, "global"]] as const)("retains history and ends a format %i %s grant", async (version, scope) => {
    const sent: string[][] = [];
    let ended = false;
    const { read, handlers } = await worker(() => upgrading(version, scope, ended), (args) => { sent.push([...args]); ended = args[0] === "presence" && args[1] === "online"; });
    const snap = await read();
    expect(snap).toMatchObject({ hostError: null, supportsTimedGrant: version === 2, delegation: { pendingDecisions: [decision], allowOracleDecide: version === 1, activeLease: { scopeType: scope } } });
    expect(JSON.stringify(snap.delegation)).not.toMatch(/remainingBudget|usedDecisions|maxDecisions|quota|"(remaining|max)":/);
    await endFromPanel(snap, handlers);
    expect((await read()).pipelines).toHaveLength(1);
    if (version === 1) {
      const grant = handlers.get("v2.delegation.grantLease")!;
      for (const scopeType of ["repo", "global"]) expect(await grant({ hostId: "env:Gcp", repoRoot: "/r", scopeType, forDuration: "2h" })).toMatchObject({ ok: false });
    }
    expect(sent).toEqual([["presence", "online"]]);
  });

  it.each(["repo", "global"] as const)("revokes a local legacy %s grant without renewing", async (scopeType) => {
    const { handlers, read } = await worker(payload);
    execFileSync("git", ["init", "--quiet", dir]);
    execFileSync("git", ["-C", dir, "remote", "add", "origin", "https://github.com/o/r.git"]);
    const dbPath = join(dir, "v1.sqlite"), store = new SqliteV1Store(dbPath), db = new DatabaseSync(dbPath);
    try {
      const repo = scopeType === "repo" ? lease.repo : null;
      store.grantDelegationLease({ ...lease, scopeType, repo, revokedAt: null });
      store.upsertCase({ ...caseRecord, caseId: decision.caseId, role: "oracle", kind: "decide", worktreePath: dir });
      store.upsertDelegationDecision(decision);
      db.prepare("UPDATE delegation_leases SET max_decisions = 5, used_decisions = 1 WHERE lease_id = ?").run(lease.leaseId);
      const before = await read("local", dir);
      expect(before.delegation).toMatchObject({ presence: "online", allowOracleDecide: false, activeLease: { requiresRenewal: true, scopeType }, pendingDecisions: [decision] });
      await endFromPanel(before, handlers);
      expect(store.getActiveDelegationLease("2026-12-20T12:05:00Z", repo)).toBeNull();
      expect(store.getDelegationDecision(decision.caseId)).toEqual(decision);
      expect(handlers.has("v1.delegation.grantLease")).toBe(false);
      expect(await handlers.get("v2.delegation.grantLease")!({ hostId: "local", repoRoot: dir, scopeType, forDuration: "2h" })).toMatchObject({ ok: true, lease: { scopeType } });
    } finally { db.close(); store.close(); }
  });

  it("does not bring back old rows after an unreadable payload", async () => {
    let data = payload();
    const { read } = await worker(() => data);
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
