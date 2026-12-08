import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildWorkerStartArgs,
  classifyReceipt,
  deriveRetryRequestUUID,
  isRecoverableStartUnknown,
} from "../../src/adapters/orca-cli/receipt.js";
import { SqliteV1Store } from "../../src/adapters/sqlite/store.js";
import { formatCliStdout, runCli } from "../../src/apps/cli/index.js";
import type { ReviewerConclusion } from "../../src/contracts/index.js";
import {
  shouldAutoArbitrateRound,
  stepReviewLoop,
  type ReviewLoopConfig,
  type ReviewState,
} from "../../src/kernel/review-loop.js";
import {
  buildReviewerSpec,
  filterAlreadyOverruledFindings,
  filterGeneratedUnifiedDiff,
  validateReviewerConclusionSemantics,
} from "../../src/kernel/roles.js";
import type { OrcaPort, OrcaWorkerStartRequest } from "../../src/ports/orca.js";

const LOOP_CFG: ReviewLoopConfig = {
  arbitrateAfter: 3,
  maxRounds: 6,
  rotateAfterRounds: 3,
  rotateAfterTokens: 400_000,
};

const SHA1 = "1111111111111111111111111111111111111111";
const SHA2 = "2222222222222222222222222222222222222222";

function baseState(overrides: Partial<ReviewState> = {}): ReviewState {
  return {
    caseId: "rev-001",
    repo: "matrix7095/owlgate",
    branch: "feat/test",
    worktreePath: "/repo",
    round: 0,
    lastReviewedSha: null,
    lastVerdict: null,
    openFindings: [],
    reviewer: null,
    arbitrations: 0,
    ...overrides,
  };
}

function makeConclusion(
  verdict: "PASS" | "BLOCK",
  headSha: string,
  severity: "blocker" | "major" | "minor" = verdict === "BLOCK" ? "blocker" : "minor",
): ReviewerConclusion {
  return {
    verdict,
    head_sha: headSha,
    summary: verdict === "PASS" ? "Looks good" : "Found blocker bug",
    findings:
      verdict === "BLOCK" || severity !== "minor"
        ? [
            {
              id: "F1",
              severity,
              file: "src/app.ts",
              line: 10,
              claim: "Null dereference",
              evidence: "Line 10 reads x.y without checking x",
              repro: "node -e 'process.exit(1)'",
              prior_id: null,
            },
          ]
        : [],
    resolved_prior_ids: [],
  };
}

describe("Phase 3: Review loop state machine (src/kernel/review-loop.ts)", () => {
  it("covers first round, session reuse, rotation by rounds/tokens, arbitrate_after, arbitration pass/upheld, max_rounds, tamper, and retry", () => {
    // 1. First round -> dispatch_new
    const r1 = stepReviewLoop(
      baseState(),
      { type: "start_round", headSha: SHA1, reviewerAlive: false, totalTokens: null },
      LOOP_CFG,
    );
    expect(r1.action.kind).toBe("dispatch_new");
    expect(r1.nextState.round).toBe(1);

    // 2. Round 1 BLOCK -> block (keep terminal open)
    const reviewerRef = {
      agent: "codex",
      model: "gpt-6.2-astra",
      family: "openai",
      terminalHandle: "term_rev_1",
      sessionId: "sess_1",
      dispatchId: "ctx_1",
    };
    const r1Block = stepReviewLoop(
      r1.nextState,
      { type: "conclusion_valid", conclusion: makeConclusion("BLOCK", SHA1), reviewer: reviewerRef },
      LOOP_CFG,
    );
    expect(r1Block.action).toEqual({ kind: "block", exitCode: 1, closeTerminal: false });

    // 3. Round 2 with alive reviewer & tokens under limit -> dispatch_reuse
    const r2 = stepReviewLoop(
      r1Block.nextState,
      { type: "start_round", headSha: SHA2, reviewerAlive: true, totalTokens: 120_000 },
      LOOP_CFG,
    );
    expect(r2.action).toEqual(
      expect.objectContaining({ kind: "dispatch_reuse", round: 2, terminalHandle: "term_rev_1" }),
    );

    // 4. Rotation by tokens >= rotateAfterTokens -> dispatch_new & close old terminal
    const rotTokens = stepReviewLoop(
      r1Block.nextState,
      { type: "start_round", headSha: SHA2, reviewerAlive: true, totalTokens: 400_000 },
      LOOP_CFG,
    );
    expect(rotTokens.action).toEqual(
      expect.objectContaining({ kind: "dispatch_new", closePreviousTerminal: "term_rev_1" }),
    );

    // 5. Rotation by rounds >= rotateAfterRounds -> dispatch_new
    const rotRounds = stepReviewLoop(
      { ...r1Block.nextState, round: 3 },
      { type: "start_round", headSha: SHA2, reviewerAlive: true, totalTokens: 50_000 },
      LOOP_CFG,
    );
    expect(rotRounds.action).toEqual(
      expect.objectContaining({ kind: "dispatch_new", round: 4, closePreviousTerminal: "term_rev_1" }),
    );

    // 6. Reaching arbitrate_after (round 3 BLOCK) -> trigger_arbitration
    const r3Arb = stepReviewLoop(
      { ...r1Block.nextState, round: 3 },
      { type: "conclusion_valid", conclusion: makeConclusion("BLOCK", SHA2), reviewer: reviewerRef },
      LOOP_CFG,
    );
    expect(r3Arb.action.kind).toBe("trigger_arbitration");

    // 7. Arbitration overruling all open findings -> pass_by_arbitration (exit 0)
    const arbPass = stepReviewLoop(
      r3Arb.nextState,
      {
        type: "arbitration_ruled",
        rulings: [{ findingId: "F1", ruling: "overruled", reason: "False positive" }],
      },
      LOOP_CFG,
    );
    expect(arbPass.action).toEqual({
      kind: "pass_by_arbitration",
      exitCode: 0,
      closeTerminal: true,
    });
    expect(arbPass.nextState.lastVerdict).toBe("PASS");

    // 8. Second arbitration still upheld -> escalate_human (exit 3)
    const arb1Upheld = stepReviewLoop(
      r3Arb.nextState,
      {
        type: "arbitration_ruled",
        rulings: [{ findingId: "F1", ruling: "upheld", reason: "Real bug" }],
      },
      LOOP_CFG,
    );
    expect(arb1Upheld.action.kind).toBe("block");
    const arb2Upheld = stepReviewLoop(
      arb1Upheld.nextState,
      {
        type: "arbitration_ruled",
        rulings: [{ findingId: "F1", ruling: "upheld", reason: "Still broken" }],
      },
      LOOP_CFG,
    );
    expect(arb2Upheld.action).toEqual(
      expect.objectContaining({ kind: "escalate_human", exitCode: 3, closeTerminal: true }),
    );

    // 9. Reaching max_rounds -> escalate_human (exit 3)
    const r6Max = stepReviewLoop(
      { ...r1Block.nextState, round: 6 },
      { type: "conclusion_valid", conclusion: makeConclusion("BLOCK", SHA2), reviewer: reviewerRef },
      LOOP_CFG,
    );
    expect(r6Max.action).toEqual(
      expect.objectContaining({ kind: "escalate_human", exitCode: 3, closeTerminal: true }),
    );

    // 10. Post-review tamper -> tampered (exit 5)
    const tampered = stepReviewLoop(r1.nextState, { type: "tampered" }, LOOP_CFG);
    expect(tampered.action).toEqual(
      expect.objectContaining({ kind: "tampered", exitCode: 5, closeTerminal: true }),
    );

    // 11. Invalid conclusion retries once, then escalates to human
    const retry1 = stepReviewLoop(
      r1.nextState,
      { type: "conclusion_invalid", retryCount: 0, errors: ["missing"] },
      LOOP_CFG,
    );
    expect(retry1.action.kind).toBe("retry_same_round");
    const retry2 = stepReviewLoop(
      r1.nextState,
      { type: "conclusion_invalid", retryCount: 1, errors: ["still invalid"] },
      LOOP_CFG,
    );
    expect(retry2.action).toEqual(
      expect.objectContaining({ kind: "escalate_human", exitCode: 3, closeTerminal: true }),
    );
  });

  it("paces second auto-arbitration after round 4 and only gates arbitration pass on blocker findings", () => {
    const reviewerRef = {
      agent: "codex",
      model: "gpt-6.2-astra",
      family: "openai",
      terminalHandle: "term_rev_2",
      sessionId: "sess_2",
      dispatchId: "ctx_2",
    };

    // After 1st arbitration upheld a finding (arbitrations=1), round 4 BLOCK allows a normal fix round
    const afterArb1Round4 = stepReviewLoop(
      baseState({ round: 4, arbitrations: 1 }),
      { type: "conclusion_valid", conclusion: makeConclusion("BLOCK", SHA2), reviewer: reviewerRef },
      LOOP_CFG,
    );
    expect(afterArb1Round4.action).toEqual({ kind: "block", exitCode: 1, closeTerminal: false });
    expect(shouldAutoArbitrateRound(4, 1, LOOP_CFG)).toBe(false);
    expect(shouldAutoArbitrateRound(5, 1, LOOP_CFG)).toBe(true);

    // Round 5 BLOCK (with arbitrateAfter=3, maxRounds=6, arbitrations=1) triggers 2nd auto-arbitration
    const afterArb1Round5 = stepReviewLoop(
      baseState({ round: 5, arbitrations: 1 }),
      { type: "conclusion_valid", conclusion: makeConclusion("BLOCK", SHA2), reviewer: reviewerRef },
      LOOP_CFG,
    );
    expect(afterArb1Round5.action.kind).toBe("trigger_arbitration");

    // Arbitration overruling all blockers passes even when major/minor findings remain open/upheld
    const withMajorAndBlocker = baseState({
      round: 3,
      openFindings: [
        { id: "F1", severity: "blocker", file: "src/a.ts", line: 1, claim: "blocker", status: "open" },
        { id: "F2", severity: "major", file: "src/a.ts", line: 2, claim: "non-blocking major", status: "open" },
        { id: "F3", severity: "minor", file: "src/a.ts", line: 3, claim: "minor nit", status: "open" },
      ],
    });
    const arbOnlyBlockerOverruled = stepReviewLoop(
      withMajorAndBlocker,
      {
        type: "arbitration_ruled",
        rulings: [{ findingId: "F1", ruling: "overruled", reason: "Speculative edge case" }],
      },
      LOOP_CFG,
    );
    expect(arbOnlyBlockerOverruled.action).toEqual({
      kind: "pass_by_arbitration",
      exitCode: 0,
      closeTerminal: true,
    });
  });
});

describe("Phase 3: Reviewer conclusion validation (src/kernel/roles.ts)", () => {
  it("rejects BLOCK with only minor/major findings, PASS with blocker, and head_sha mismatch", () => {
    const validPass = validateReviewerConclusionSemantics(makeConclusion("PASS", SHA1), SHA1);
    expect(validPass.ok).toBe(true);

    const validMajorPass = validateReviewerConclusionSemantics(
      makeConclusion("PASS", SHA1, "major"),
      SHA1,
    );
    expect(validMajorPass.ok).toBe(true);

    const minorOnlyBlock = validateReviewerConclusionSemantics(
      makeConclusion("BLOCK", SHA1, "minor"),
      SHA1,
    );
    expect(minorOnlyBlock.ok).toBe(false);
    if (!minorOnlyBlock.ok) {
      expect(minorOnlyBlock.errors.join(" ")).toContain("blocker");
    }

    const blockerPass = validateReviewerConclusionSemantics(
      makeConclusion("PASS", SHA1, "blocker"),
      SHA1,
    );
    expect(blockerPass.ok).toBe(false);

    const wrongSha = validateReviewerConclusionSemantics(makeConclusion("PASS", SHA2), SHA1);
    expect(wrongSha.ok).toBe(false);
    if (!wrongSha.ok) {
      expect(wrongSha.errors.join(" ")).toContain("head_sha mismatch");
    }

    const spec = buildReviewerSpec({
      template: "# Template",
      caseId: "rev-1",
      round: 2,
      baseSha: SHA1,
      headSha: SHA2,
      lastReviewedSha: SHA1,
      changedFiles: ["src/a.ts"],
      conclusionPath: "/tmp/c.json",
      priorFindings: [
        {
          id: "F1",
          severity: "blocker",
          file: "src/a.ts",
          line: 5,
          claim: "bug",
          status: "upheld",
          rulingReason: "Reproduced crash",
        },
      ],
      overruledFindings: [
        {
          id: "F2",
          severity: "blocker",
          file: "src/a.ts",
          line: 12,
          claim: "speculative ENOSPC",
          rulingReason: "Synthetic fault injection",
        },
      ],
      incrementalDiff: [
        "diff --git a/bin/owlgate-worker.bundle.mjs b/bin/owlgate-worker.bundle.mjs",
        "--- a/bin/owlgate-worker.bundle.mjs",
        "+++ b/bin/owlgate-worker.bundle.mjs",
        "@@ -1 +1 @@",
        `+${"x".repeat(20_000)}`,
        "diff --git a/src/a.ts b/src/a.ts",
        "--- a/src/a.ts",
        "+++ b/src/a.ts",
        "@@ -1 +1 @@",
        "+fixedSourceLine",
      ].join("\n"),
    });
    expect(spec).toContain(`last_reviewed_sha: \`${SHA1}\``);
    expect(spec).toContain("Prior Round Open Findings");
    expect(spec).toContain("upheld by Oracle");
    expect(spec).toContain("Reproduced crash");
    expect(spec).toContain("Oracle Overruled Findings (Do Not Re-Raise)");
    expect(spec).toContain("Synthetic fault injection");
    expect(spec).toContain("+fixedSourceLine");
    expect(spec).toContain("Omitted generated artifact diff(s): bin/owlgate-worker.bundle.mjs");
    expect(spec).toContain("/tmp/c.json");

    // Truncated source diff includes exact incremental git diff range (F8)
    const truncatedSpec = buildReviewerSpec({
      template: "# Template",
      caseId: "rev-1",
      round: 2,
      baseSha: SHA1,
      headSha: SHA2,
      lastReviewedSha: SHA1,
      changedFiles: ["src/a.ts"],
      conclusionPath: "/tmp/c.json",
      incrementalDiff: `diff --git a/src/a.ts b/src/a.ts\n--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1 +1 @@\n+${"y".repeat(20_000)}\n`,
    });
    expect(truncatedSpec).toContain(`git diff ${SHA1}..${SHA2}`);

    // Generated-only diff is preserved rather than emptied
    const bundleOnlyDiff = [
      "diff --git a/bin/owlgate.bundle.mjs b/bin/owlgate.bundle.mjs",
      "--- a/bin/owlgate.bundle.mjs",
      "+++ b/bin/owlgate.bundle.mjs",
      "@@ -1 +1 @@",
      "+bundleChange",
    ].join("\n");
    expect(filterGeneratedUnifiedDiff(bundleOnlyDiff)).toContain("+bundleChange");

    const priorF1 = [
      {
        id: "F1",
        severity: "blocker" as const,
        file: "src/a.ts",
        line: 5,
        claim: "Null crash",
        status: "upheld" as const,
        rulingReason: "Reproduced crash",
      },
    ];

    // Exact re-emission of overruled ID is stripped and flips BLOCK -> PASS if no prior/new blockers remain
    const filteredPass = filterAlreadyOverruledFindings(
      {
        ...makeConclusion("BLOCK", SHA2, "blocker"),
        findings: [
          {
            id: "F2",
            severity: "blocker",
            file: "src/a.ts",
            line: 12,
            claim: "re-raised",
            evidence: "same",
            repro: null,
            prior_id: "F2",
          },
        ],
        resolved_prior_ids: ["F1"],
      },
      new Set(["F2"]),
      priorF1,
    );
    expect(filteredPass.ignoredOverruledIds).toEqual(["F2"]);
    expect(filteredPass.conclusion.verdict).toBe("PASS");
    expect(filteredPass.conclusion.findings).toEqual([]);
    expect(validateReviewerConclusionSemantics(filteredPass.conclusion, SHA2).ok).toBe(true);

    // Fresh finding ID referencing an overruled area via prior_id is NEVER discarded (F2)
    const newRegressionKept = filterAlreadyOverruledFindings(
      {
        ...makeConclusion("BLOCK", SHA2, "blocker"),
        findings: [
          {
            id: "F21",
            severity: "blocker",
            file: "src/a.ts",
            line: 14,
            claim: "New regression in previously overruled area",
            evidence: "Introduced by latest fix",
            repro: null,
            prior_id: "F2",
          },
        ],
        resolved_prior_ids: ["F1"],
      },
      new Set(["F2"]),
      priorF1,
    );
    expect(newRegressionKept.ignoredOverruledIds).toEqual([]);
    expect(newRegressionKept.conclusion.verdict).toBe("BLOCK");
    expect(newRegressionKept.conclusion.findings.map((f) => f.id)).toEqual(["F21"]);

    // Unresolved prior blocker keeps BLOCK AND remains valid semantically with F1 included (F3 & F5)
    const stillBlockedByUpheld = filterAlreadyOverruledFindings(
      {
        ...makeConclusion("BLOCK", SHA2, "blocker"),
        findings: [
          {
            id: "F2",
            severity: "blocker",
            file: "src/a.ts",
            line: 12,
            claim: "re-raised",
            evidence: "same",
            repro: null,
            prior_id: "F2",
          },
        ],
        resolved_prior_ids: [],
      },
      new Set(["F2"]),
      priorF1,
    );
    expect(stillBlockedByUpheld.conclusion.verdict).toBe("BLOCK");
    expect(stillBlockedByUpheld.conclusion.findings.map((f) => f.id)).toEqual(["F1"]);
    expect(validateReviewerConclusionSemantics(stillBlockedByUpheld.conclusion, SHA2).ok).toBe(true);

    // Repeating an upheld blocker at a lower severity (major) still cannot lower BLOCK -> PASS (F9)
    const downgradedUpheld = filterAlreadyOverruledFindings(
      {
        ...makeConclusion("BLOCK", SHA2, "blocker"),
        findings: [
          {
            id: "F2",
            severity: "blocker",
            file: "src/a.ts",
            line: 12,
            claim: "re-raised",
            evidence: "same",
            repro: null,
            prior_id: "F2",
          },
          {
            id: "F1",
            severity: "major",
            file: "src/a.ts",
            line: 5,
            claim: "Downgraded without resolving",
            evidence: "Still present",
            repro: null,
            prior_id: "F1",
          },
        ],
        resolved_prior_ids: [],
      },
      new Set(["F2"]),
      priorF1,
    );
    expect(downgradedUpheld.conclusion.verdict).toBe("BLOCK");
    expect(downgradedUpheld.conclusion.findings).toHaveLength(1);
    expect(downgradedUpheld.conclusion.findings[0]?.id).toBe("F1");
    expect(downgradedUpheld.conclusion.findings[0]?.severity).toBe("blocker");
    expect(validateReviewerConclusionSemantics(downgradedUpheld.conclusion, SHA2).ok).toBe(true);

    // Repeating an upheld blocker as major alongside ANOTHER blocker still restores blocker severity (F9)
    const downgradedAlongsideOtherBlocker = filterAlreadyOverruledFindings(
      {
        ...makeConclusion("BLOCK", SHA2, "blocker"),
        findings: [
          {
            id: "F1",
            severity: "major",
            file: "src/a.ts",
            line: 5,
            claim: "Downgraded alongside F99",
            evidence: "Still present",
            repro: null,
            prior_id: "F1",
          },
          {
            id: "F99",
            severity: "blocker",
            file: "src/b.ts",
            line: 20,
            claim: "Separate blocker",
            evidence: "Crashes",
            repro: null,
            prior_id: null,
          },
        ],
        resolved_prior_ids: [],
      },
      new Set(),
      priorF1,
    );
    expect(downgradedAlongsideOtherBlocker.conclusion.verdict).toBe("BLOCK");
    expect(
      downgradedAlongsideOtherBlocker.conclusion.findings.find((f) => f.id === "F1")?.severity,
    ).toBe("blocker");

    // Same-SHA retry strips a renamed unchanged duplicate of an overruled finding (F11)
    const overruledById = new Map([
      [
        "F2",
        {
          id: "F2",
          severity: "blocker" as const,
          file: "src/a.ts",
          line: 12,
          claim: "Speculative disk full",
          rulingReason: "Synthetic ENOSPC",
        },
      ],
    ]);
    const sameShaRenamedDup = filterAlreadyOverruledFindings(
      {
        ...makeConclusion("BLOCK", SHA2, "blocker"),
        findings: [
          {
            id: "F99",
            severity: "blocker",
            file: "src/a.ts",
            line: 12,
            claim: "Speculative disk full",
            evidence: "Unchanged",
            repro: null,
            prior_id: "F2",
          },
        ],
        resolved_prior_ids: ["F1"],
      },
      new Set(["F2"]),
      priorF1,
      { sameReviewedSha: true, overruledById },
    );
    expect(sameShaRenamedDup.ignoredOverruledIds).toEqual(["F2"]);
    expect(sameShaRenamedDup.conclusion.verdict).toBe("PASS");

    // Unrelated new blocker assigned a colliding ID ("F2") on a different file is NOT discarded (F1)
    const collidingIdNewBug = filterAlreadyOverruledFindings(
      {
        ...makeConclusion("BLOCK", SHA2, "blocker"),
        findings: [
          {
            id: "F2",
            severity: "blocker",
            file: "src/completely-different.ts",
            line: 99,
            claim: "Unrelated auth bypass",
            evidence: "Missing token check",
            repro: null,
            prior_id: null,
          },
        ],
        resolved_prior_ids: ["F1"],
      },
      new Set(["F2"]),
      priorF1,
      { sameReviewedSha: false, overruledById },
    );
    expect(collidingIdNewBug.ignoredOverruledIds).toEqual([]);
    expect(collidingIdNewBug.conclusion.verdict).toBe("BLOCK");
    expect(collidingIdNewBug.conclusion.findings[0]?.file).toBe("src/completely-different.ts");
  });
});

describe("Phase 3: Ported Orca receipt classification & retry UUID (orca-cli/receipt.ts)", () => {
  it("classifies ready, failed, and unknown receipts and detects recoverable start_unknown", () => {
    const readyStdout = JSON.stringify({
      ok: true,
      result: {
        state: "ready",
        runId: "run_1",
        taskId: "task_1",
        dispatchId: "ctx_1",
        terminal: "term_1",
        recoveredFrom: "start_unknown",
      },
    });
    const ready = classifyReceipt({ exitCode: 0, stdout: readyStdout });
    expect(ready.status).toBe("ready");
    expect(ready.notes).toContain("recovered_from_start_unknown");

    const failedErr = classifyReceipt({
      exitCode: 1,
      stdout: JSON.stringify({ ok: false, error: { code: "no_active_sender_terminal" } }),
    });
    expect(failedErr.status).toBe("failed");

    const failedStage = classifyReceipt({
      exitCode: 1,
      stdout: JSON.stringify({ ok: false, result: { state: "failed", failedStage: "agent_readiness" } }),
    });
    expect(failedStage.status).toBe("failed");

    const startUnknownStdout = JSON.stringify({
      ok: true,
      result: {
        state: "start_unknown",
        runId: "run_1",
        taskId: "task_1",
        dispatchId: "ctx_1",
        terminal: "term_1",
      },
    });
    const unk = classifyReceipt({ exitCode: 0, stdout: startUnknownStdout });
    expect(unk.status).toBe("unknown");
    const rec = isRecoverableStartUnknown({
      timedOut: false,
      classification: unk,
      receipt: unk.receipt,
      process: { exit_code: 0, timed_out: false, signal: null },
    });
    expect(rec).toEqual({
      runId: "run_1",
      taskId: "task_1",
      dispatchId: "ctx_1",
      terminal: "term_1",
      state: "start_unknown",
    });

    const nonRec = isRecoverableStartUnknown({
      timedOut: false,
      classification: unk,
      receipt: {
        ok: true,
        result: {
          state: "start_unknown",
          runId: "run_1",
          taskId: "task_1",
          dispatchId: "ctx_1",
          terminal: "orca_session_id:abc",
        },
      },
      process: { exit_code: 0, timed_out: false, signal: null },
    });
    expect(nonRec).toBeNull();
  });

  it("derives deterministic UUIDv4-shape retry IDs and builds fresh vs reuse worker-start args", () => {
    const u1 = deriveRetryRequestUUID("rev-1:1");
    const u2 = deriveRetryRequestUUID("rev-1:1");
    const u3 = deriveRetryRequestUUID("rev-1:2");
    expect(u1).toBe(u2);
    expect(u1).not.toBe(u3);
    expect(u1).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-a[0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(() => deriveRetryRequestUUID("")).toThrow();

    const freshArgs = buildWorkerStartArgs({
      specPath: "/tmp/spec.md",
      agent: "claude",
      model: "claude-sonnet-5-5",
      effort: "high",
      worktree: "current",
      keepOpen: true,
    });
    expect(freshArgs).toContain("--worktree");
    expect(freshArgs).toContain("--model");
    expect(freshArgs).toContain("--keep-open");

    const reuseArgs = buildWorkerStartArgs({
      specPath: "/tmp/spec2.md",
      agent: "claude",
      model: "claude-sonnet-5-5",
      effort: "high",
      terminal: "term_123",
      keepOpen: true,
    });
    expect(reuseArgs).toContain("--terminal");
    expect(reuseArgs).toContain("term_123");
    expect(reuseArgs).not.toContain("--worktree");
    expect(reuseArgs).not.toContain("--model");
    expect(reuseArgs).not.toContain("--effort");
  });
});

describe("Phase 3: SQLite v1 StorePort (src/adapters/sqlite/store.ts)", () => {
  it("persists cases, rounds, findings, and settings in WAL mode", () => {
    const dir = mkdtempSync(join(tmpdir(), "owlgate-v1-store-"));
    const dbPath = join(dir, "owlgate.v1.sqlite");
    const store = new SqliteV1Store(dbPath);
    try {
      const mode = store.db.prepare("PRAGMA journal_mode;").get() as { journal_mode?: string };
      expect(mode.journal_mode?.toLowerCase()).toBe("wal");

      store.upsertCase({
        caseId: "rev-abc",
        role: "reviewer",
        kind: "review",
        repo: "matrix7095/owlgate",
        branch: "feat/x",
        worktreePath: "/wt",
        status: "block",
        round: 1,
        baseSha: SHA1,
        lastReviewedSha: SHA2,
        planPath: null,
        planHash: null,
        createdAt: "2026-12-07T00:00:00Z",
        updatedAt: "2026-12-07T00:01:00Z",
      });
      store.upsertRound({
        caseId: "rev-abc",
        round: 1,
        headSha: SHA2,
        trigger: "manual",
        ruleIndex: 2,
        reason: "matched kernel",
        agent: "codex",
        model: "gpt-6.2-astra",
        effort: "xhigh",
        family: "openai",
        orcaRunId: "run_1",
        orcaTaskId: "task_1",
        orcaDispatchId: "ctx_1",
        terminalHandle: "term_1",
        sessionId: "sess_1",
        result: '{"verdict":"BLOCK"}',
        startedAt: "2026-12-07T00:00:00Z",
        endedAt: "2026-12-07T00:01:00Z",
      });
      store.upsertFinding({
        caseId: "rev-abc",
        findingId: "F1",
        firstRound: 1,
        lastRound: 1,
        severity: "blocker",
        file: "src/x.ts",
        line: 42,
        claim: "broken",
        status: "open",
        dispute: null,
        rulingReason: null,
      });
      store.setSetting("presence", "resting");

      expect(store.getCase("rev-abc")?.status).toBe("block");
      expect(store.listRounds("rev-abc")).toHaveLength(1);
      expect(store.listFindings("rev-abc", "open")).toHaveLength(1);
      expect(store.getSetting("presence")).toBe("resting");
      expect(store.findByShaOrCaseId(SHA2.slice(0, 8))?.caseRecord.caseId).toBe("rev-abc");
    } finally {
      store.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("Phase 3: `owlgate review` end-to-end with fake OrcaPort", () => {
  function initRepo(): { dir: string; baseSha: string; headSha: string } {
    const dir = mkdtempSync(join(tmpdir(), "owlgate-review-e2e-"));
    execFileSync("git", ["init", "-b", "main"], { cwd: dir, stdio: "ignore" });
    execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: dir });
    execFileSync("git", ["config", "user.name", "Test"], { cwd: dir });
    writeFileSync(join(dir, "app.ts"), "export const x = 1;\n", "utf8");
    execFileSync("git", ["add", "."], { cwd: dir });
    execFileSync("git", ["commit", "-m", "init"], { cwd: dir, stdio: "ignore" });
    const baseSha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: dir, encoding: "utf8" }).trim();
    execFileSync("git", ["checkout", "-b", "feat/bug"], { cwd: dir, stdio: "ignore" });
    writeFileSync(join(dir, "app.ts"), "export const x = null!.toString();\n", "utf8");
    execFileSync("git", ["add", "."], { cwd: dir });
    execFileSync("git", ["commit", "-m", "introduce bug"], { cwd: dir, stdio: "ignore" });
    const headSha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: dir, encoding: "utf8" }).trim();
    return { dir, baseSha, headSha };
  }

  function extractConclusionPath(specPath: string): string {
    const text = readFileSync(specPath, "utf8");
    const m = /conclusion_path:\s*`([^`]+)`/.exec(text);
    if (!m?.[1]) throw new Error("conclusion_path not found in spec");
    return m[1];
  }

  it("handles BLOCK -> round 2 terminal reuse PASS -> close tab, why/status lookup, tamper exit 5, retry-once, and --skip", async () => {
    const { dir, headSha: sha1 } = initRepo();
    const stateDir = mkdtempSync(join(tmpdir(), "owlgate-review-state-"));
    const dbPath = join(stateDir, "owlgate.v1.sqlite");
    try {
      const startCalls: OrcaWorkerStartRequest[] = [];
      const closedTerminals: string[] = [];
      let nextMode: "block" | "pass" | "tamper" | "invalid_once" = "block";
      let invalidAttempts = 0;

      const fakeOrca: Partial<OrcaPort> = {
        listInstalledAgents: async () => [
          { id: "codex", name: "Codex" },
          { id: "claude", name: "Claude" },
        ],
        listModels: async (agent) =>
          agent === "codex"
            ? [{ agent: "codex", model: "gpt-6.2-astra", family: "openai" }]
            : [{ agent: "claude", model: "claude-opus-5-5", family: "claude" }],
        listAgents: async () => [{ agent: "claude", state: "working", paneKey: "t:l", orcaSessionId: "orca-sess-1" }],
        showTerminal: async (handle) =>
          closedTerminals.includes(handle)
            ? null
            : { handle, tabId: "t", leafId: "l", paneKey: "t:l", status: "running" },
        closeTerminal: async (handle) => {
          closedTerminals.push(handle);
          return { ok: true, handle };
        },
        workerStart: async (req) => {
          startCalls.push(req);
          const conclusionPath = extractConclusionPath(req.specPath);
          const curHead = execFileSync("git", ["rev-parse", "HEAD"], { cwd: dir, encoding: "utf8" }).trim();
          if (nextMode === "block") {
            writeFileSync(conclusionPath, JSON.stringify(makeConclusion("BLOCK", curHead)), "utf8");
          } else if (nextMode === "pass") {
            const pass = { ...makeConclusion("PASS", curHead), resolved_prior_ids: ["F1"] };
            writeFileSync(conclusionPath, JSON.stringify(pass), "utf8");
          } else if (nextMode === "invalid_once") {
            invalidAttempts += 1;
            if (invalidAttempts === 1) {
              writeFileSync(conclusionPath, JSON.stringify(makeConclusion("BLOCK", curHead, "minor")), "utf8");
            } else {
              writeFileSync(conclusionPath, JSON.stringify(makeConclusion("PASS", curHead)), "utf8");
            }
          }
          return {
            status: "ready",
            recoverableStartUnknown: false,
            runId: req.runId ?? "run_e2e",
            taskId: `task_${startCalls.length}`,
            dispatchId: `ctx_${startCalls.length}`,
            terminal: req.terminal ?? "term_review_1",
            state: "ready",
            keptOpen: true,
            notes: ["ready"],
          };
        },
        workerRead: async (req) => {
          if (nextMode === "tamper") {
            writeFileSync(join(dir, "tamper.txt"), "dirty\n", "utf8");
          }
          return {
            ok: true,
            dispatchId: req.dispatchId,
            workerState: "succeeded",
            dispatchState: "completed",
            activity: "done",
            outcome: "succeeded",
            attention: [],
          };
        },
      };

      const ctx = { cwd: dir, v1DbPath: dbPath, stateDir, pollIntervalMs: 5, orca: fakeOrca };

      // 1. Round 1 BLOCK -> exit 1, last line is --skip, terminal stays open
      const r1 = await runCli(["review"], ctx);
      expect(r1.exitCode).toBe(1);
      const r1Lines = formatCliStdout(r1).trim().split("\n");
      expect(r1Lines[r1Lines.length - 1]).toBe('owlgate review --skip --reason "<原因>"');
      expect(closedTerminals).toEqual([]);
      expect(startCalls[0]?.terminal).toBeUndefined();

      // 2. Fix bug, commit, Round 2 PASS -> reuses term_review_1, closes tab
      writeFileSync(join(dir, "app.ts"), "export const x = 'fixed';\n", "utf8");
      execFileSync("git", ["add", "."], { cwd: dir });
      execFileSync("git", ["commit", "-m", "fix bug"], { cwd: dir, stdio: "ignore" });
      const sha2 = execFileSync("git", ["rev-parse", "HEAD"], { cwd: dir, encoding: "utf8" }).trim();
      nextMode = "pass";

      const r2 = await runCli(["review"], ctx);
      expect(r2.exitCode).toBe(0);
      expect(startCalls[1]?.terminal).toBe("term_review_1");
      expect(closedTerminals).toContain("term_review_1");

      // Check `why <sha>` reads stored decision from owlgate.v1.sqlite
      const whyRes = await runCli(["why", sha2.slice(0, 8), "--json"], ctx);
      expect(whyRes.exitCode).toBe(0);
      expect(whyRes.output.data).toEqual(
        expect.objectContaining({ source: "store", status: "pass", model: "gpt-6.2-astra" }),
      );

      // 3. Retry once on invalid conclusion (minor-only BLOCK -> retries -> PASS)
      writeFileSync(join(dir, "app.ts"), "export const x = 'retry';\n", "utf8");
      execFileSync("git", ["add", "."], { cwd: dir });
      execFileSync("git", ["commit", "-m", "retry test"], { cwd: dir, stdio: "ignore" });
      nextMode = "invalid_once";
      const rRetry = await runCli(["review", "--json"], ctx);
      expect(rRetry.exitCode).toBe(0);
      expect(invalidAttempts).toBe(2);

      // 4. Tamper during review -> exit 5, last line is --skip, stored as tampered
      nextMode = "tamper";
      const rTamper = await runCli(["review", "--force"], ctx);
      expect(rTamper.exitCode).toBe(5);
      const tamperLines = formatCliStdout(rTamper).trim().split("\n");
      expect(tamperLines[tamperLines.length - 1]).toBe('owlgate review --skip --reason "<原因>"');
      rmSync(join(dir, "tamper.txt"), { force: true });

      // 5. --skip without --reason -> exit 2 + --skip last line; with --reason -> exit 0 + skipped in DB
      const badSkip = await runCli(["review", "--skip"], ctx);
      expect(badSkip.exitCode).toBe(2);
      expect(formatCliStdout(badSkip).trim().split("\n").at(-1)).toBe(
        'owlgate review --skip --reason "<原因>"',
      );

      const okSkip = await runCli(["review", "--skip", "--reason", "test"], ctx);
      expect(okSkip.exitCode).toBe(0);
      const verifyStore = new SqliteV1Store(dbPath);
      try {
        const latest = verifyStore.findLatestCase({ role: "reviewer", kind: "review" });
        expect(latest?.status).toBe("skipped");
      } finally {
        verifyStore.close();
      }
      expect(sha1).not.toBe(sha2);
    } finally {
      rmSync(dir, { recursive: true, force: true });
      rmSync(stateDir, { recursive: true, force: true });
    }
  });

  it("carries upheld & overruled Oracle rulings into the next round and branch cases, arbitrates blockers only, and ignores re-raised overruled findings", async () => {
    const { dir } = initRepo();
    const stateDir = mkdtempSync(join(tmpdir(), "owlgate-arb-ctx-state-"));
    const dbPath = join(stateDir, "owlgate.v1.sqlite");
    const reviewSpecs: string[] = [];
    const arbSpecs: string[] = [];
    let reviewCall = 0;

    try {
      const fakeOrca: Partial<OrcaPort> = {
        listInstalledAgents: async () => [
          { id: "codex", name: "Codex" },
          { id: "claude", name: "Claude" },
        ],
        listModels: async (agent) =>
          agent === "codex"
            ? [{ agent: "codex", model: "gpt-6.2-astra", family: "openai" }]
            : [{ agent: "claude", model: "claude-opus-5-5", family: "claude" }],
        listAgents: async () => [{ agent: "claude", state: "working", paneKey: "t:l" }],
        showTerminal: async (handle) => ({ handle, status: "running" }),
        closeTerminal: async (handle) => ({ ok: true, handle }),
        workerStart: async (req) => {
          const specText = readFileSync(req.specPath, "utf8");
          const conclusionPath = extractConclusionPath(req.specPath);
          const curHead = execFileSync("git", ["rev-parse", "HEAD"], { cwd: dir, encoding: "utf8" }).trim();

          if (specText.includes("Review Task Metadata")) {
            reviewSpecs.push(specText);
            reviewCall += 1;
            if (reviewCall === 1) {
              writeFileSync(
                conclusionPath,
                JSON.stringify({
                  verdict: "BLOCK",
                  head_sha: curHead,
                  summary: "Found 2 blockers and 1 major",
                  findings: [
                    {
                      id: "F1",
                      severity: "blocker",
                      file: "app.ts",
                      line: 1,
                      claim: "Real null crash",
                      evidence: "Line 1 dereferences null",
                      repro: null,
                      prior_id: null,
                    },
                    {
                      id: "F2",
                      severity: "major",
                      file: "app.ts",
                      line: 1,
                      claim: "Style polish",
                      evidence: "Non-blocking major",
                      repro: null,
                      prior_id: null,
                    },
                    {
                      id: "F3",
                      severity: "blocker",
                      file: "app.ts",
                      line: 1,
                      claim: "Speculative disk full nit",
                      evidence: "Hypothetical ENOSPC",
                      repro: null,
                      prior_id: null,
                    },
                  ],
                  resolved_prior_ids: [],
                }),
                "utf8",
              );
            } else if (reviewCall === 2) {
              // Reviewer confirms F1 fixed, but stubbornly re-raises already-overruled F3
              writeFileSync(
                conclusionPath,
                JSON.stringify({
                  verdict: "BLOCK",
                  head_sha: curHead,
                  summary: "F1 fixed, F3 still raised",
                  findings: [
                    {
                      id: "F3",
                      severity: "blocker",
                      file: "app.ts",
                      line: 1,
                      claim: "Speculative disk full nit",
                      evidence: "Still hypothetical",
                      repro: null,
                      prior_id: "F3",
                    },
                  ],
                  resolved_prior_ids: ["F1"],
                }),
                "utf8",
              );
            } else {
              writeFileSync(conclusionPath, JSON.stringify(makeConclusion("PASS", curHead)), "utf8");
            }
          } else {
            arbSpecs.push(specText);
            writeFileSync(
              conclusionPath,
              JSON.stringify({
                kind: "arbitrate",
                result: "RULED",
                rulings: [
                  { finding_id: "F1", ruling: "upheld", reason: "Real crash on primary path" },
                  { finding_id: "F3", ruling: "overruled", reason: "Speculative fault injection" },
                ],
              }),
              "utf8",
            );
          }

          return {
            status: "ready",
            recoverableStartUnknown: false,
            runId: req.runId ?? `run_${reviewSpecs.length + arbSpecs.length}`,
            taskId: `task_${reviewSpecs.length + arbSpecs.length}`,
            dispatchId: `ctx_${reviewSpecs.length + arbSpecs.length}`,
            terminal: req.terminal ?? `term_${reviewSpecs.length + arbSpecs.length}`,
            state: "ready",
            keptOpen: true,
            notes: ["ready"],
          };
        },
        workerRead: async (req) => ({
          ok: true,
          dispatchId: req.dispatchId,
          workerState: "succeeded",
          dispatchState: "completed",
          activity: "done",
          outcome: "succeeded",
          attention: [],
        }),
      };

      const ctx = { cwd: dir, v1DbPath: dbPath, stateDir, pollIntervalMs: 5, orca: fakeOrca };

      // 1. Round 1 BLOCK (F1 blocker, F2 major, F3 blocker)
      const r1 = await runCli(["review", "--json"], ctx);
      expect(r1.exitCode).toBe(1);
      const caseId = String(r1.output.data?.["caseId"]);

      // 2. Oracle arbitration only receives blockers (F1, F3) — NOT major F2
      const arbRes = await runCli(["oracle", "arbitrate", caseId, "--json"], ctx);
      expect(arbRes.exitCode).toBe(1);
      expect(arbSpecs[0]).toContain("[F1]");
      expect(arbSpecs[0]).toContain("[F3]");
      expect(arbSpecs[0]).not.toContain("[F2]");

      // 3. Author fixes F1 and runs Round 2: spec carries F1 (upheld) and F3 (overruled);
      //    re-raised overruled F3 is ignored and Round 2 passes directly!
      writeFileSync(join(dir, "app.ts"), "export const x = 'fixed';\n", "utf8");
      execFileSync("git", ["add", "."], { cwd: dir });
      execFileSync("git", ["commit", "-m", "fix F1"], { cwd: dir, stdio: "ignore" });
      const r2 = await runCli(["review", "--json"], ctx);
      expect(r2.exitCode).toBe(0);
      expect(r2.output.data?.["verdict"]).toBe("PASS");
      expect(reviewSpecs[1]).toContain("[F1] (blocker, upheld by Oracle)");
      expect(reviewSpecs[1]).toContain("Real crash on primary path");
      expect(reviewSpecs[1]).toContain("Oracle Overruled Findings (Do Not Re-Raise)");
      expect(reviewSpecs[1]).toContain("[F3]");

      const checkStore = new SqliteV1Store(dbPath);
      try {
        expect(checkStore.getFinding(caseId, "F1")?.status).toBe("resolved");
        expect(checkStore.getFinding(caseId, "F3")?.status).toBe("overruled");
      } finally {
        checkStore.close();
      }

      // 4. Subsequent follow-up commit starts a new case on the same branch and inherits F3 overruled context
      writeFileSync(join(dir, "app.ts"), "export const x = 'fixed-again';\n", "utf8");
      execFileSync("git", ["add", "."], { cwd: dir });
      execFileSync("git", ["commit", "-m", "follow-up"], { cwd: dir, stdio: "ignore" });
      const r3 = await runCli(["review", "--json"], ctx);
      expect(r3.exitCode).toBe(0);
      expect(reviewSpecs[2]).toContain("Oracle Overruled Findings (Do Not Re-Raise)");
      expect(reviewSpecs[2]).toContain("Speculative disk full nit");

      // 5. Retargeting --base starts a fresh Round 1 review and does NOT import old-base overruled rulings (F4)
      reviewCall = 0;
      const rBlocked = await runCli(["review", "--force", "--json"], ctx);
      expect(rBlocked.exitCode).toBe(1);
      const blockedCaseId = String(rBlocked.output.data?.["caseId"]);
      const newBaseSha = execFileSync("git", ["rev-parse", "HEAD~1"], { cwd: dir, encoding: "utf8" }).trim();
      reviewCall = 2; // next review returns PASS
      const rRetargeted = await runCli(["review", "--base", newBaseSha, "--json"], ctx);
      expect(rRetargeted.exitCode).toBe(0);
      expect(String(rRetargeted.output.data?.["caseId"])).not.toBe(blockedCaseId);
      expect(rRetargeted.output.data?.["round"]).toBe(1);
      expect(reviewSpecs[reviewSpecs.length - 1]).not.toContain("Speculative disk full nit");
      expect(reviewSpecs[reviewSpecs.length - 1]).not.toContain("The following findings were already arbitrated");

      // 6. Ordinary follow-up commits on a local default branch preserve the blocked case and original base (F10)
      execFileSync("git", ["checkout", "main"], { cwd: dir, stdio: "ignore" });
      writeFileSync(join(dir, "app.ts"), "export const x = 'main-bug';\n", "utf8");
      execFileSync("git", ["add", "."], { cwd: dir });
      execFileSync("git", ["commit", "-m", "main commit 1"], { cwd: dir, stdio: "ignore" });
      const mainOriginalBase = execFileSync("git", ["rev-parse", "HEAD~1"], { cwd: dir, encoding: "utf8" }).trim();
      reviewCall = 0;
      const rMain1 = await runCli(["review", "--json"], ctx);
      expect(rMain1.exitCode).toBe(1);
      const mainCaseId = String(rMain1.output.data?.["caseId"]);

      writeFileSync(join(dir, "app.ts"), "export const x = 'main-fix';\n", "utf8");
      execFileSync("git", ["add", "."], { cwd: dir });
      execFileSync("git", ["commit", "-m", "main follow-up fix"], { cwd: dir, stdio: "ignore" });
      reviewCall = 2;
      const rMain2 = await runCli(["review", "--json"], ctx);
      expect(rMain2.exitCode).toBe(0);
      expect(String(rMain2.output.data?.["caseId"])).toBe(mainCaseId);
      expect(rMain2.output.data?.["round"]).toBe(2);
      expect(reviewSpecs[reviewSpecs.length - 1]).toContain(`base_sha: \`${mainOriginalBase}\``);

      // 7. Feature branch merging updated local main uses the new merge-base, not the stale old base (F12)
      execFileSync("git", ["checkout", "-b", "feat/merge-main"], { cwd: dir, stdio: "ignore" });
      writeFileSync(join(dir, "feature.ts"), "export const f = 1;\n", "utf8");
      execFileSync("git", ["add", "."], { cwd: dir });
      execFileSync("git", ["commit", "-m", "feature work"], { cwd: dir, stdio: "ignore" });
      reviewCall = 0;
      const rFeat1 = await runCli(["review", "--json"], ctx);
      expect(rFeat1.exitCode).toBe(1);
      const featCaseId = String(rFeat1.output.data?.["caseId"]);

      execFileSync("git", ["checkout", "main"], { cwd: dir, stdio: "ignore" });
      writeFileSync(join(dir, "upstream.ts"), "export const up = 1;\n", "utf8");
      execFileSync("git", ["add", "."], { cwd: dir });
      execFileSync("git", ["commit", "-m", "upstream main commit"], { cwd: dir, stdio: "ignore" });
      const updatedMainSha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: dir, encoding: "utf8" }).trim();

      execFileSync("git", ["checkout", "feat/merge-main"], { cwd: dir, stdio: "ignore" });
      execFileSync("git", ["merge", "--no-edit", "main"], { cwd: dir, stdio: "ignore" });
      reviewCall = 2;
      const rFeatAfterMerge = await runCli(["review", "--json"], ctx);
      expect(rFeatAfterMerge.exitCode).toBe(0);
      expect(String(rFeatAfterMerge.output.data?.["caseId"])).not.toBe(featCaseId);
      expect(reviewSpecs[reviewSpecs.length - 1]).toContain(`base_sha: \`${updatedMainSha}\``);
      expect(reviewSpecs[reviewSpecs.length - 1]).not.toContain("`upstream.ts`");

      // 8. Superseded blocked case cannot be arbitrated after a newer case replaced it (F2)
      const staleArb = await runCli(["oracle", "arbitrate", featCaseId, "--json"], ctx);
      expect(staleArb.exitCode).toBe(2);
      expect(staleArb.output.error?.message).toContain("superseded");

      // 9. Clean merge of unrelated upstream commit carries forward PASS in check-push and review,
      //    while rejecting pre-push status writes until commit is pushed (INV-16)
      execFileSync("git", ["checkout", "main"], { cwd: dir, stdio: "ignore" });
      writeFileSync(join(dir, "other.ts"), "export const other = 42;\n", "utf8");
      execFileSync("git", ["add", "."], { cwd: dir });
      execFileSync("git", ["commit", "-m", "unrelated main commit"], { cwd: dir, stdio: "ignore" });
      execFileSync("git", ["checkout", "feat/merge-main"], { cwd: dir, stdio: "ignore" });
      execFileSync("git", ["merge", "--no-edit", "main"], { cwd: dir, stdio: "ignore" });
      const mergedSha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: dir, encoding: "utf8" }).trim();

      // check-push allows locally without calling forge before remote has mergedSha
      const pushedShas = new Set<string>();
      const strictForge = {
        kind: "github" as const,
        setCommitStatus: async (s: { sha: string; context: string; state: string; description: string }) => {
          if (!pushedShas.has(s.sha)) {
            return { ok: false, message: `422 No commit found for SHA ${s.sha}` };
          }
          return { ok: true };
        },
        getCommitStatus: async () => null,
        requireStatus: async () => ({ configured: true, manualSteps: [] }),
        getPullRequest: async () => null,
      };
      const checkPushCarry = await runCli(["check-push", "--json"], {
        ...ctx,
        forge: strictForge,
        stdinText: `refs/heads/feat/merge-main ${mergedSha} refs/heads/feat/merge-main 0000000000000000000000000000000000000000\n`,
      });
      expect(checkPushCarry.exitCode).toBe(0);
      expect(checkPushCarry.output.data?.["reason"]).toBe("clean_sync_carry_forward");

      // After push lands on remote, `owlgate review` carries forward PASS in <1s without invoking Reviewer
      pushedShas.add(mergedSha);
      const specsBeforeCarry = reviewSpecs.length;
      const reviewCarry = await runCli(["review", "--json"], { ...ctx, forge: strictForge });
      expect(reviewCarry.exitCode).toBe(0);
      expect(reviewCarry.output.data?.["carriedForward"]).toBe(true);
      expect((reviewCarry.output.data?.["forgeStatus"] as { written?: boolean })?.written).toBe(true);
      expect(reviewSpecs.length).toBe(specsBeforeCarry);

      // `--force` bypasses carry-forward and invokes Reviewer
      reviewCall = 2;
      const reviewForced = await runCli(["review", "--force", "--json"], { ...ctx, forge: strictForge });
      expect(reviewForced.exitCode).toBe(0);
      expect(reviewSpecs.length).toBe(specsBeforeCarry + 1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
      rmSync(stateDir, { recursive: true, force: true });
    }
  }, 60_000);
});
