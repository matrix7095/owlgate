import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { SqliteLedger } from "../../src/adapters/sqlite/ledger.js";
import { runCli } from "../../src/apps/cli/index.js";
import { attachOrcaContext, buildLiveSnapshot } from "../../src/apps/plugin/snapshot.js";
import { createPluginWorker } from "../../src/apps/plugin/worker.js";
import {
  evaluateEscalations,
  type EscalationCandidateRun,
  type EscalationResolutionEvent,
} from "../../src/kernel/escalations.js";
import type { OrcaWorkerApi } from "orca/worker";

const tempDirs: string[] = [];
afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

function makeRun(overrides: Partial<EscalationCandidateRun> & { run_id: string }): EscalationCandidateRun {
  return {
    repo: "matrix7095/owlgate",
    branch: "feat/demo",
    head_sha: "aaaa1111",
    gate: "release-qa",
    status: "escalated",
    decision: "ESCALATE_HUMAN",
    updated_at: "2026-12-07T03:00:00.000Z",
    ...overrides,
  };
}

describe("evaluateEscalations read model", () => {
  it("supersedes an earlier escalation when a newer run of the same gate or an approval arrives on the same branch", () => {
    const oldEsc = makeRun({ run_id: "qa-1", head_sha: "sha-1", created_at: "2026-12-07T03:00:00Z", updated_at: "2026-12-07T03:05:00Z" });
    const laterApproved = makeRun({
      run_id: "qa-2",
      head_sha: "sha-2",
      status: "completed",
      decision: "APPROVED",
      created_at: "2026-12-07T03:10:00Z",
      updated_at: "2026-12-07T03:15:00Z",
    });

    const res = evaluateEscalations([oldEsc, laterApproved]);
    expect(res.active).toEqual([]);
    expect(res.supersededByRunId.get("qa-1")).toBe("superseded_by_newer_run");
  });

  it("prevents an out-of-order slow escalation from overriding a newer run started later", () => {
    const slowOldEsc = makeRun({
      run_id: "qa-slow",
      head_sha: "sha-1",
      created_at: "2026-12-07T03:00:00Z",
      updated_at: "2026-12-07T03:30:00Z",
    });
    const newerApproved = makeRun({
      run_id: "qa-fast",
      head_sha: "sha-2",
      status: "completed",
      decision: "APPROVED",
      created_at: "2026-12-07T03:10:00Z",
      updated_at: "2026-12-07T03:12:00Z",
    });

    const withEvents = evaluateEscalations(
      [slowOldEsc, newerApproved],
      [
        { seq: 10, run_id: "qa-slow", at: "2026-12-07T03:00:00Z", kind: "run_created" },
        { seq: 20, run_id: "qa-fast", at: "2026-12-07T03:10:00Z", kind: "run_created" },
        { seq: 30, run_id: "qa-slow", at: "2026-12-07T03:30:00Z", kind: "settled", reason: "late timeout" },
      ],
    );
    expect(withEvents.active).toEqual([]);
    expect(withEvents.supersededByRunId.get("qa-slow")).toBe("superseded_by_newer_run");

    const runsOnly = evaluateEscalations([slowOldEsc, newerApproved]);
    expect(runsOnly.active).toEqual([]);
    expect(runsOnly.supersededByRunId.get("qa-slow")).toBe("superseded_by_newer_run");
  });

  it("supersedes escalations via merge, attestation, and explicit dismissal events", () => {
    const mergedRun = makeRun({ run_id: "qa-merged", branch: "feat/a", head_sha: "sha-m" });
    const attestedRun = makeRun({ run_id: "qa-att", branch: "feat/b", head_sha: "sha-a" });
    const dismissedRun = makeRun({ run_id: "qa-dis", branch: "feat/c", head_sha: "sha-d" });
    const activeRun = makeRun({ run_id: "arb-live", branch: "feat/d", head_sha: "sha-live", gate: "arbitration" });

    const events: EscalationResolutionEvent[] = [
      { seq: 1, run_id: "qa-merged", at: "2026-12-07T03:00:00Z", kind: "settled", reason: "merged later" },
      { seq: 2, run_id: "merge-1", at: "2026-12-07T03:05:00Z", kind: "settled", result: "merged_confirmed", payload: { head_sha: "sha-m" } },
      { seq: 3, run_id: "qa-att", at: "2026-12-07T03:00:00Z", kind: "settled", reason: "attested later" },
      { seq: 4, run_id: "qa-att-manual", at: "2026-12-07T03:06:00Z", kind: "attestation_issued", payload: { repo: "matrix7095/owlgate", head_sha: "sha-a" } },
      { seq: 5, run_id: "qa-dis", at: "2026-12-07T03:00:00Z", kind: "settled", reason: "abandoned branch" },
      { seq: 6, run_id: "qa-dis", at: "2026-12-07T03:07:00Z", kind: "state_changed", result: "escalation_dismissed", reason: "closed" },
      { seq: 7, run_id: "arb-live", at: "2026-12-07T03:08:00Z", kind: "settled", reason: "P0 unresolved" },
    ];

    const res = evaluateEscalations([mergedRun, attestedRun, dismissedRun, activeRun], events);
    expect(res.supersededByRunId.get("qa-merged")).toBe("superseded_by_merge");
    expect(res.supersededByRunId.get("qa-att")).toBe("superseded_by_attestation");
    expect(res.supersededByRunId.get("qa-dis")).toBe("dismissed");
    expect(res.active).toEqual([
      {
        runId: "arb-live",
        repo: "matrix7095/owlgate",
        branch: "feat/d",
        headSha: "sha-live",
        gate: "arbitration",
        tier: "ARBITRATION",
        reason: "P0 unresolved",
        updatedAt: "2026-12-07T03:00:00.000Z",
      },
    ]);
  });

  it("keeps distinct branches and branchless runs independent, and keeps a decision escalation active across a same-SHA rejected QA", () => {
    const decEsc = makeRun({ run_id: "dec-1", branch: "feat/x", head_sha: "sha-same", gate: "decision", updated_at: "2026-12-07T03:00:00Z" });
    const sameShaReject = makeRun({
      run_id: "qa-rej",
      branch: "feat/x",
      head_sha: "sha-same",
      gate: "release-qa",
      status: "completed",
      decision: "REJECTED",
      updated_at: "2026-12-07T03:05:00Z",
    });
    const branchlessA = makeRun({ run_id: "b-1", branch: "", updated_at: "2026-12-07T03:01:00Z" });
    const branchlessB = makeRun({ run_id: "b-2", branch: "", updated_at: "2026-12-07T03:02:00Z" });

    const res = evaluateEscalations([decEsc, sameShaReject, branchlessA, branchlessB]);
    expect(res.active.map((e) => e.runId)).toEqual(["b-2", "b-1", "dec-1"]);
  });
});

describe("owlgate dismiss CLI and config show projection", () => {
  it("dismisses an escalated run idempotently, preserves INV-10, and drops it from config show pendingEscalations", async () => {
    const dir = mkdtempSync(join(tmpdir(), "owlgate-dismiss-"));
    tempDirs.push(dir);
    const ledgerPath = join(dir, "ledger.v1.sqlite");
    const ledger = new SqliteLedger(ledgerPath);
    try {
      ledger.appendEvent({
        run_id: "qa-esc-1",
        at: "2026-12-07T03:00:00.000Z",
        phase: "running",
        kind: "run_created",
        decision: "",
        reason: "release-qa",
        evidence_ref: "",
        result: "dispatched",
        rollback_plan: "",
        payload: { repo: "matrix7095/owlgate", branch: "feat/old", base_sha: "base1", head_sha: "head1", gate: "release-qa", round: 1 },
      });
      ledger.appendEvent({
        run_id: "qa-esc-1",
        at: "2026-12-07T03:02:00.000Z",
        phase: "escalated",
        kind: "settled",
        decision: "ESCALATE_HUMAN",
        reason: "Repro timed out",
        evidence_ref: "",
        result: "REJECTED_INCONCLUSIVE_ESCALATED",
        rollback_plan: "",
        payload: { gate: "release-qa", decision: "ESCALATE_HUMAN" },
      });
      ledger.appendEvent({
        run_id: "qa-ok-1",
        at: "2026-12-07T03:03:00.000Z",
        phase: "running",
        kind: "run_created",
        decision: "",
        reason: "release-qa",
        evidence_ref: "",
        result: "dispatched",
        rollback_plan: "",
        payload: { repo: "matrix7095/owlgate", branch: "feat/ok", base_sha: "base1", head_sha: "head2", gate: "release-qa", round: 1 },
      });
      ledger.appendEvent({
        run_id: "qa-ok-1",
        at: "2026-12-07T03:04:00.000Z",
        phase: "completed",
        kind: "settled",
        decision: "APPROVED",
        reason: "ok",
        evidence_ref: "",
        result: "SETTLED_APPROVED",
        rollback_plan: "",
        payload: { gate: "release-qa", decision: "APPROVED" },
      });
    } finally {
      ledger.close();
    }

    const beforeCfg = await runCli(["config", "show", "--no-models=true", "--json"], { cwd: dir, ledgerPath });
    expect((beforeCfg.output.data?.["ketchup"] as { pendingEscalations: number }).pendingEscalations).toBe(1);

    const notEsc = await runCli(["dismiss", "qa-ok-1", "--json"], { cwd: dir, ledgerPath });
    expect(notEsc.exitCode).toBe(1);
    expect(notEsc.output.error?.code).toBe("NOT_ESCALATED");

    const prevActive = process.env["OWLGATE_ACTIVE"];
    process.env["OWLGATE_ACTIVE"] = "1";
    try {
      const blocked = await runCli(["dismiss", "qa-esc-1", "--json"], { cwd: dir, ledgerPath });
      expect(blocked.exitCode).toBe(1);
      expect(blocked.output.error?.code).toBe("RECURSIVE_GATE_BLOCKED");
    } finally {
      if (prevActive === undefined) delete process.env["OWLGATE_ACTIVE"];
      else process.env["OWLGATE_ACTIVE"] = prevActive;
    }

    const first = await runCli(["dismiss", "qa-esc-1", "--reason", "abandoned", "--json"], { cwd: dir, ledgerPath });
    expect(first.exitCode).toBe(0);
    expect(first.output.data).toMatchObject({ runId: "qa-esc-1", dismissed: true, alreadyDismissed: false });

    const second = await runCli(["dismiss", "qa-esc-1", "--json"], { cwd: dir, ledgerPath });
    expect(second.exitCode).toBe(0);
    expect(second.output.data).toMatchObject({ runId: "qa-esc-1", dismissed: true, alreadyDismissed: true });

    const afterCfg = await runCli(["config", "show", "--no-models=true", "--json"], { cwd: dir, ledgerPath });
    expect((afterCfg.output.data?.["ketchup"] as { pendingEscalations: number }).pendingEscalations).toBe(0);

    const verifyLedger = new SqliteLedger(ledgerPath);
    try {
      const currentRuns = verifyLedger.listRuns();
      const rebuiltRuns = verifyLedger.rebuildRuns();
      expect(rebuiltRuns).toEqual(currentRuns);
    } finally {
      verifyLedger.close();
    }
  });
});

describe("plugin escalation context, jump fallback, and dismiss handler", () => {
  it("coalesces stale escalations in buildLiveSnapshot and attaches workspace/terminal in attachOrcaContext", () => {
    const snap = buildLiveSnapshot({
      hostId: "local",
      hosts: [],
      repos: [],
      selectedRepo: null,
      compatible: true,
      protocolNotice: null,
      configShowData: {
        runs: [
          {
            run_id: "qa-stale",
            repo: "matrix7095/owlgate",
            branch: "feat/done",
            head_sha: "sha-1",
            gate: "release-qa",
            status: "escalated",
            decision: "ESCALATE_HUMAN",
            created_at: "2026-12-07T01:00:00Z",
            updated_at: "2026-12-07T01:05:00Z",
          },
          {
            run_id: "qa-pass",
            repo: "matrix7095/owlgate",
            branch: "feat/done",
            head_sha: "sha-2",
            gate: "release-qa",
            status: "completed",
            decision: "APPROVED",
            created_at: "2026-12-07T01:10:00Z",
            updated_at: "2026-12-07T01:15:00Z",
          },
          {
            run_id: "qa-live",
            repo: "matrix7095/owlgate",
            branch: "feat/stuck",
            head_sha: "sha-3",
            gate: "release-qa",
            status: "escalated",
            decision: "ESCALATE_HUMAN",
            escalation_reason: "1 P0 finding could not be verified",
            created_at: "2026-12-07T02:00:00Z",
            updated_at: "2026-12-07T02:05:00Z",
          },
        ],
      },
      fallbackRuns: [],
      localCliPath: null,
      discoverySummary: "",
      refreshedAt: "2026-12-07T02:10:00Z",
    });

    expect(snap.pendingEscalations).toHaveLength(1);
    expect(snap.pendingEscalations[0]).toMatchObject({
      runId: "qa-live",
      branch: "feat/stuck",
      summary: "1 P0 finding could not be verified",
    });

    const enriched = attachOrcaContext(snap, {
      workspaces: [{ id: "ws-stuck", path: "/repo/stuck", branch: "feat/stuck", project: "owlgate" }],
      agentsByWorkspace: new Map([["ws-stuck", [{ terminalId: "term-stuck", agent: "claude", state: "working" }]]]),
      sessions: [],
    });
    expect(enriched.pendingEscalations[0]).toMatchObject({
      workspaceId: "ws-stuck",
      terminalId: "term-stuck",
      authorAgent: "claude",
      authorState: "working",
    });
  });

  it("falls back to workspace.open when terminal.focus fails and wires escalation.dismiss to CLI", async () => {
    const handlers = new Map<string, (req: unknown) => Promise<unknown>>();
    const hostCalls: Array<{ method: string; params?: Record<string, unknown> }> = [];
    const cliCalls: Array<readonly string[]> = [];

    const api: OrcaWorkerApi = {
      log: () => {},
      host: {
        call: async (method, params) => {
          hostCalls.push({ method, ...(params ? { params } : {}) });
          if (method === "terminal.focus") throw new Error("terminal closed");
          if (method === "workspaces.list") return { workspaces: [] };
          if (method === "projects.list") return { projects: [] };
          return {};
        },
        has: () => false,
      },
      panels: {
        handle: (m, fn) => {
          handlers.set(m, fn as (req: unknown) => Promise<unknown>);
        },
        post: () => {},
      },
      hooks: { on: () => {} },
      storage: { get: async () => undefined, set: async () => {} },
    };

    createPluginWorker({
      skipAutoInstallLocal: true,
      discoverCliHosts: () => ({ hosts: [] }),
      runLocal: (args) => {
        cliCalls.push(args);
        return {
          ok: true,
          output: {
            schema_version: 1,
            ok: true,
            command: args[0] ?? "ok",
            protocol_version: 1,
            data: args[0] === "version" ? { version: "0.2.0", protocolRange: ">=1 <2" } : { dismissed: true },
          },
        };
      },
    })(api);

    const jumped = await handlers.get("jump.open")!({ terminalId: "term-dead", workspaceId: "ws-fallback" });
    expect(jumped).toEqual({ ok: true });
    expect(hostCalls.map((c) => c.method)).toEqual(["terminal.focus", "workspace.open"]);

    const dismissed = await handlers.get("escalation.dismiss")!({ hostId: "local", runId: "qa-live", reason: "done" });
    expect(dismissed).toEqual({ ok: true });
    expect(cliCalls[0]).toEqual(["dismiss", "qa-live", "--reason", "done"]);
  });
});
