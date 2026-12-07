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
      { seq: 2, run_id: "merge-1", at: "2026-12-07T03:05:00Z", kind: "settled", result: "merged_confirmed", payload: { repo: "matrix7095/owlgate", branch: "feat/a", head_sha: "sha-m" } },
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
    expect(res.active).toMatchObject([
      {
        runId: "arb-live",
        repo: "matrix7095/owlgate",
        branch: "feat/d",
        headSha: "sha-live",
        gate: "arbitration",
        tier: "ARBITRATION",
        reason: "P0 unresolved",
        updatedAt: "2026-12-07T03:00:00.000Z",
        createdSeq: 7,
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

  it("enforces F1/F2/F6/F7/F8/F9 invariants on merges, standalone escalations, fast-path attestations, waivers, unsettled retries, and branch coalescing", () => {
    const sha = "a".repeat(40);
    // F1: merge in another repo/branch or without repo identity must NOT clear a fork escalation sharing the same SHA.
    const forkEsc = makeRun({ run_id: "q-fork", repo: "fork/project", branch: "fix", head_sha: sha });
    expect(
      evaluateEscalations([forkEsc], [
        { seq: 2, run_id: "merge-7", at: "2026-12-07T04:00:00Z", kind: "settled", result: "merged_confirmed", payload: { repo: "upstream/project", branch: "other", head_sha: sha } },
        { seq: 3, run_id: "merge-8", at: "2026-12-07T04:01:00Z", kind: "settled", result: "merged_confirmed", payload: { head_sha: sha } },
      ]).active.map((e) => e.runId),
    ).toEqual(["q-fork"]);

    // F2: standalone escalated event (without run_created) enters active escalations.
    const standaloneEv: EscalationResolutionEvent = {
      seq: 1,
      run_id: "dec-standalone",
      at: "2026-12-07T03:00:00Z",
      phase: "escalated",
      kind: "escalated",
      decision: "ESCALATE_HUMAN",
      result: "escalated",
      reason: "Review needed",
      payload: { gate: "decision", repo: "org/r", branch: "feat/x", head_sha: sha },
    };
    expect(evaluateEscalations([], [standaloneEv]).active).toMatchObject([{ runId: "dec-standalone", reason: "Review needed" }]);

    // F6: fast-path attestation with SHA only in evidence_ref tag clears escalation.
    const fastAttEsc = makeRun({ run_id: "q-fast", repo: "org/r", branch: "fix", head_sha: sha });
    expect(
      evaluateEscalations([fastAttEsc], [
        { seq: 2, run_id: "reuse", at: "2026-12-07T04:00:00Z", kind: "attestation_issued", result: "reused", evidence_ref: `refs/tags/owlgate/attest/${sha}`, payload: { repo: "org/r", patch_id: "p", verdict: "APPROVED" } },
      ]).supersededByRunId.get("q-fast"),
    ).toBe("superseded_by_attestation");

    // F7: arbitration waiver recorded in event decision column supersedes disputed head.
    const arbQa = makeRun({ run_id: "q-arb", repo: "org/r", branch: "fix", head_sha: sha, created_seq: 1 });
    const arbRun = makeRun({ run_id: "arb-1", repo: "org/r", branch: "fix", head_sha: sha, gate: "arbitration", status: "completed", decision: null, created_seq: 3, updated_at: "2026-12-07T03:05:00Z" });
    expect(
      evaluateEscalations([arbQa, arbRun], [
        { seq: 4, run_id: "arb-1", at: "2026-12-07T03:05:00Z", phase: "completed", kind: "settled", decision: "WAIVE_AND_MERGE", payload: { gate: "arbitration" } },
      ]).active,
    ).toEqual([]);

    // F8: unsettled running retry must NOT hide an unresolved escalation.
    const runningRetry = makeRun({ run_id: "q-retry", repo: "org/r", branch: "fix", head_sha: sha, status: "running", decision: null, updated_at: "2026-12-07T03:10:00Z" });
    expect(evaluateEscalations([arbQa, runningRetry]).active.map((e) => e.runId)).toEqual(["q-arb"]);

    // F9: two escalated gates on one (repo, branch) coalesce to the newest single pending card.
    const arbEsc = makeRun({ run_id: "arb-esc", repo: "org/r", branch: "fix", head_sha: sha, gate: "arbitration", status: "escalated", decision: "ESCALATE_HUMAN", created_seq: 5, updated_at: "2026-12-07T03:12:00Z" });
    expect(evaluateEscalations([arbQa, arbEsc]).active.map((e) => e.runId)).toEqual(["arb-esc"]);
  });

  it("handles colliding legacy merge IDs, detached HEAD checkouts, strict merge branch matching, and standalone DECIDE retries (R2 F1/F3/F4/F6)", () => {
    const sha1 = "1".repeat(40);
    const sha2 = "2".repeat(40);
    // R2 F1 & R3 F1: colliding legacy merge-7 across two repos stays distinct; unscoped dismissal fails closed, repo-scoped dismissal clears only the target repo.
    const collidingEvents: EscalationResolutionEvent[] = [
      { seq: 1, at: "2026-12-07T01:00:00Z", run_id: "merge-7", kind: "escalated", payload: { repo: "a/project", branch: "work", head_sha: sha1, gate: "merge", prRef: "7" } },
      { seq: 2, at: "2026-12-07T01:01:00Z", run_id: "merge-7", kind: "escalated", payload: { repo: "b/project", branch: "work", head_sha: sha2, gate: "merge", prRef: "7" } },
    ];
    expect(evaluateEscalations([], collidingEvents).active.map((x) => x.repo).sort()).toEqual(["a/project", "b/project"]);
    expect(
      evaluateEscalations([], [
        ...collidingEvents,
        { seq: 3, at: "2026-12-07T01:02:00Z", run_id: "merge-7", kind: "state_changed", result: "escalation_dismissed", payload: { dismissed: true } },
      ]).active,
    ).toHaveLength(2);
    expect(
      evaluateEscalations([], [
        ...collidingEvents,
        { seq: 3, at: "2026-12-07T01:02:00Z", run_id: "merge-7", kind: "state_changed", result: "escalation_dismissed", payload: { dismissed: true, repo: "a/project" } },
      ]).active.map((x) => x.repo),
    ).toEqual(["b/project"]);

    // R3 F4: forge-sourced branch literally named pr-42 resolves only pr-42, never staging.
    const realPr42 = makeRun({ run_id: "d-pr42", repo: "org/app", branch: "pr-42", head_sha: sha1, gate: "decision", updated_at: "2026-12-07T01:00:00Z" });
    const staging = makeRun({ run_id: "d-staging", repo: "org/app", branch: "staging", head_sha: sha1, gate: "decision", updated_at: "2026-12-07T01:00:00Z" });
    expect(
      evaluateEscalations([realPr42, staging], [
        { seq: 2, at: "2026-12-07T01:05:00Z", run_id: "merge-7", kind: "settled", result: "merged_confirmed", payload: { prRef: "7", repo: "org/app", branch: "pr-42", branch_from_forge: true, head_sha: sha1 } },
      ]).active.map((x) => x.runId),
    ).toEqual(["d-staging"]);

    // R2 F3: detached HEAD checkouts are never coalesced as one branch named HEAD.
    const detached = evaluateEscalations([], [
      { seq: 1, at: "2026-12-07T01:00:00Z", run_id: "dec-1", kind: "escalated", payload: { repo: "org/app", gate: "decision", branch: "HEAD", head_sha: sha1 } },
      { seq: 2, at: "2026-12-07T01:01:00Z", run_id: "dec-2", kind: "escalated", payload: { repo: "org/app", gate: "decision", branch: "HEAD", head_sha: sha2 } },
    ]);
    expect(detached.active.map((x) => x.runId).sort()).toEqual(["dec-1", "dec-2"]);

    // R2 F4: merge without a real branch does not clear unrelated sibling branches sharing the SHA; real source branch clears both real branch and pr-<n>.
    const topic = makeRun({ run_id: "d-topic", repo: "org/app", branch: "topic", head_sha: sha1, gate: "decision", updated_at: "2026-12-07T01:00:00Z" });
    const sibling = makeRun({ run_id: "d-sibling", repo: "org/app", branch: "other", head_sha: sha1, gate: "decision", updated_at: "2026-12-07T01:00:00Z" });
    const prRun = makeRun({ run_id: "d-pr", repo: "org/app", branch: "pr-7", head_sha: sha1, gate: "release-qa", updated_at: "2026-12-07T01:00:00Z" });
    expect(
      evaluateEscalations([sibling], [
        { seq: 2, at: "2026-12-07T01:05:00Z", run_id: "merge-7", kind: "settled", result: "merged_confirmed", payload: { prRef: "7", repo: "org/app", head_sha: sha1 } },
      ]).active.map((x) => x.runId),
    ).toEqual(["d-sibling"]);
    expect(
      evaluateEscalations([topic, prRun, sibling], [
        { seq: 2, at: "2026-12-07T01:05:00Z", run_id: "merge-7", kind: "settled", result: "merged_confirmed", payload: { prRef: "7", repo: "org/app", branch: "topic", head_sha: sha1 } },
      ]).active.map((x) => x.runId),
    ).toEqual(["d-sibling"]);

    // R2 F6: standalone DECIDE retry supersedes earlier standalone decision escalation.
    const decPayload = { repo: "org/app", branch: "work", head_sha: sha1, gate: "decision", question: "Which option?" };
    expect(
      evaluateEscalations([], [
        { seq: 1, at: "2026-12-07T01:00:00Z", run_id: "d1", kind: "escalated", decision: "ESCALATE_HUMAN", payload: decPayload },
        { seq: 2, at: "2026-12-07T01:01:00Z", run_id: "d2", kind: "settled", phase: "completed", decision: "DECIDE B", result: "delegated", payload: { ...decPayload, option_id: "B" } },
      ]).active,
    ).toEqual([]);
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

    // F4: status fallback preserves dismissal metadata; F5: morning brief excludes dismissed escalation.
    const statusRes = await runCli(["status", "--json"], { cwd: dir, ledgerPath });
    const statusRuns = statusRes.output.data?.["runs"] as Array<{ run_id: string; superseded?: boolean; superseded_reason?: string }>;
    expect(statusRuns.find((r) => r.run_id === "qa-esc-1")).toMatchObject({ superseded: true, superseded_reason: "dismissed" });

    const ketchupRes = await runCli(["ketchup", "--json"], { cwd: dir, ledgerPath });
    expect((ketchupRes.output.data?.["stats"] as { pending_escalations: number }).pending_escalations).toBe(0);

    // F2: standalone decision escalation without run_created can be surfaced and dismissed.
    const standaloneLedger = new SqliteLedger(ledgerPath);
    try {
      standaloneLedger.appendEvent({
        run_id: "dec-solo-1",
        at: "2026-12-07T03:10:00.000Z",
        phase: "escalated",
        kind: "escalated",
        decision: "ESCALATE_HUMAN",
        reason: "Needs operator choice",
        evidence_ref: "",
        result: "escalated",
        rollback_plan: "",
        payload: { gate: "decision", repo: "matrix7095/owlgate", branch: "feat/solo", head_sha: "head3" },
      });
    } finally {
      standaloneLedger.close();
    }
    const soloCfg = await runCli(["config", "show", "--no-models=true", "--json"], { cwd: dir, ledgerPath });
    expect((soloCfg.output.data?.["ketchup"] as { pendingEscalations: number }).pendingEscalations).toBe(1);
    const soloDismiss = await runCli(["dismiss", "dec-solo-1", "--json"], { cwd: dir, ledgerPath });
    expect(soloDismiss.exitCode).toBe(0);
    const soloAfter = await runCli(["config", "show", "--no-models=true", "--json"], { cwd: dir, ledgerPath });
    expect((soloAfter.output.data?.["ketchup"] as { pendingEscalations: number }).pendingEscalations).toBe(0);

    const verifyLedger = new SqliteLedger(ledgerPath);
    try {
      const currentRuns = verifyLedger.listRuns();
      const rebuiltRuns = verifyLedger.rebuildRuns();
      expect(rebuiltRuns).toEqual(currentRuns);
      // R2 F2: dismissal preserves original escalated status and updated_at so completion metrics are never polluted.
      expect(verifyLedger.getRun("qa-esc-1")).toMatchObject({ status: "escalated", updated_at: "2026-12-07T03:02:00.000Z" });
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
      workspaces: [{ id: "ws-stuck", path: "/repo/stuck", branch: "feat/stuck", project: "owlgate", repoSlug: "matrix7095/owlgate" }],
      agentsByWorkspace: new Map([["ws-stuck", [{ terminalId: "term-stuck", agent: "claude", state: "working" }]]]),
      sessions: [],
    });
    expect(enriched.pendingEscalations[0]).toMatchObject({
      workspaceId: "ws-stuck",
      terminalId: "term-stuck",
      authorAgent: "claude",
      authorState: "working",
    });

    // F3 & R2 F8: never match another repo or same-named fork without verified owner/repo identity, and never pick an arbitrary terminal when multiple agents exist.
    const wrongRepo = attachOrcaContext(snap, {
      workspaces: [{ id: "wrong", path: "/two/unrelated", branch: "feat/stuck", project: "unrelated" }],
      agentsByWorkspace: new Map([["wrong", [{ terminalId: "unrelated-terminal", agent: "claude", state: "working" }]]]),
      sessions: [],
    });
    expect(wrongRepo.pendingEscalations[0]).toMatchObject({ workspaceId: null, terminalId: null });

    const forkRepo = attachOrcaContext(snap, {
      workspaces: [{ id: "fork", path: "/repos/someone-else/owlgate", branch: "feat/stuck", project: "owlgate" }],
      agentsByWorkspace: new Map([["fork", [{ terminalId: "fork-terminal", agent: "codex", state: "working" }]]]),
      sessions: [],
    });
    expect(forkRepo.pendingEscalations[0]).toMatchObject({ workspaceId: null, terminalId: null });

    // R3 F8: even a fork cloned under an upstream-looking folder path must NOT match without verified repoSlug.
    const spoofedPathFork = attachOrcaContext(snap, {
      workspaces: [{ id: "spoof", path: "/work/matrix7095/owlgate", branch: "feat/stuck", project: "owlgate" }],
      agentsByWorkspace: new Map([["spoof", [{ terminalId: "spoof-terminal", agent: "codex", state: "working" }]]]),
      sessions: [],
    });
    expect(spoofedPathFork.pendingEscalations[0]).toMatchObject({ workspaceId: null, terminalId: null });

    const multiAgent = attachOrcaContext(snap, {
      workspaces: [{ id: "ws-stuck", path: "/repo/stuck", branch: "feat/stuck", project: "owlgate", repoSlug: "matrix7095/owlgate" }],
      agentsByWorkspace: new Map([["ws-stuck", [
        { terminalId: "term-a", agent: "claude", state: "working" },
        { terminalId: "term-b", agent: "codex", state: "idle" },
      ]]]),
      sessions: [],
    });
    expect(multiAgent.pendingEscalations[0]).toMatchObject({ workspaceId: "ws-stuck", terminalId: null });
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
