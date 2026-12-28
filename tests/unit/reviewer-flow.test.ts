import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildWorkerStartArgs } from "../../src/adapters/orca-cli/commands.js";
import { classifyReceipt, deriveRetryRequestUUID, isRecoverableStartUnknown } from "../../src/adapters/orca-cli/receipt.js";
import { SqliteV1Store } from "../../src/adapters/sqlite/store.js";
import { formatCliStdout, runCli } from "../../src/apps/cli/index.js";
import type { ReviewerConclusion } from "../../src/contracts/index.js";
import {
  shouldAutoArbitrateRound,
  stepReviewLoop,
  type ReviewLoopConfig,
  type ReviewState,
} from "../../src/kernel/review-loop.js";
import { buildReviewerSpec, formatFindingsForDisplay } from "../../src/kernel/review-spec.js";
import { enforceRoundConvergenceFreeze, filterAlreadyOverruledFindings, parseUnifiedDiffChangedRanges, resolveFindingPathForDiff } from "../../src/kernel/review-convergence.js";
import { filterGeneratedUnifiedDiff } from "../../src/kernel/review-diff.js";
import { hydrateBlockerAcceptanceCriteria as hydratePriorBlockerAcceptanceCriteria } from "../../src/kernel/findings.js";
import { validateReviewerConclusionSemantics } from "../../src/kernel/review-check.js";
import { CLI_VERSION } from "../../src/apps/cli/dispatch.js";
import { failReview, reviewProgress, waitingProgress } from "../../src/apps/cli/commands/review-output.js";
import type { OrcaPort, OrcaWorkerStartRequest } from "../../src/ports/orca.js";
import {
  cloneGitRepoTemplate,
  commitAll,
  commitTracked,
  createGitRepoTemplate,
  readHeadSha,
  type GitRepoTemplate,
} from "../helpers/git-template.js";
import { seedJudgedRound } from "../helpers/judged-round.js";

const LOOP_CFG: ReviewLoopConfig = {
  arbitrateAfter: 3,
  maxRounds: 6,
  rotateAfterRounds: 3,
  rotateAfterTokens: 400_000,
};

const SHA1 = "1111111111111111111111111111111111111111";
const SHA2 = "2222222222222222222222222222222222222222";

describe("review diagnostics", () => {
  it("throttles elapsed-time messages, strips control characters and tolerates a detached terminal", () => {
    const lines: string[] = [];
    const write = reviewProgress((line) => lines.push(line));
    write("model\r\n\u001b[0m");
    const wait = waitingProgress(write);
    for (const elapsed of [0, 29999, 30000, 31000, 59999, 60100]) wait(elapsed, 90000 - elapsed);
    expect(lines).toEqual(["model   [0m", "Waiting for reviewer · 30s elapsed · 60s until timeout", "Waiting for reviewer · 60s elapsed · 30s until timeout"]);
    expect(() => reviewProgress(() => { throw new Error("closed"); })("first")).not.toThrow();
  });

  it("keeps the manual override separate from the normal recovery command", async () => {
    for (const [code, command] of [
      ["DIRTY_WORKTREE", "git status"], ["NO_AVAILABLE_MODEL", "owlgate doctor"], ["REVIEW_TIMEOUT", "owlgate status"],
      ["PAUSED", "owlgate status"], ["POLICY_CONFIG_ERROR", "owlgate policy test"], ["ESCALATE_HUMAN", "owlgate why HEAD"],
    ] as const) {
      const result = failReview(code, "diagnostic", 2, { caseId: "rev-test" });
      expect(result.output.error).toMatchObject({ code, next_command: command, details: { caseId: "rev-test", recovery: expect.any(String) } });
      expect(result.plainText).toContain(command);
    }
    expect(failReview("RECURSIVE_GATE_BLOCKED", "worker", 2).output.error?.next_command).toBeUndefined();
    const cwd = mkdtempSync(join(tmpdir(), "owlgate-no-repo-"));
    try {
      const error = await runCli(["review", "--json"], { cwd, env: {}, v1DbPath: join(cwd, "test.db") });
      expect(error).toMatchObject({ exitCode: 10, output: { error: { code: "COMMAND_ERROR", next_command: "owlgate doctor" } } });
      expect(error.plainText).toBeUndefined();
    } finally { rmSync(cwd, { recursive: true, force: true }); }
  });
});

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
              acceptance_criteria:
                severity === "blocker"
                  ? "Guard x before accessing x.y in all callers and add a null-input unit test."
                  : null,
              prior_id: null,
            },
          ]
        : [],
    resolved_prior_ids: [],
  };
}

describe("Phase 3: Review loop state machine (src/kernel/review-loop.ts)", () => {
  it("covers first round, session reuse, rotation by rounds/tokens, arbitrate_after, arbitration pass/upheld, max_rounds, tamper, and retry", () => {
    const r1 = stepReviewLoop(
      baseState(),
      { type: "start_round", headSha: SHA1, reviewerAlive: false, totalTokens: null },
      LOOP_CFG,
    );
    expect(r1.action.kind).toBe("dispatch_new");
    expect(r1.nextState.round).toBe(1);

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
    expect(r1Block.action).toEqual({ kind: "block", exitCode: 1, closeTerminal: true });

    const r2 = stepReviewLoop(
      r1Block.nextState,
      { type: "start_round", headSha: SHA2, reviewerAlive: true, totalTokens: 120_000 },
      LOOP_CFG,
    );
    expect(r2.action).toEqual(
      expect.objectContaining({ kind: "dispatch_reuse", round: 2, terminalHandle: "term_rev_1" }),
    );

    const rotTokens = stepReviewLoop(
      r1Block.nextState,
      { type: "start_round", headSha: SHA2, reviewerAlive: true, totalTokens: 400_000 },
      LOOP_CFG,
    );
    expect(rotTokens.action).toEqual(
      expect.objectContaining({ kind: "dispatch_new", closePreviousTerminal: "term_rev_1" }),
    );

    const rotRounds = stepReviewLoop(
      { ...r1Block.nextState, round: 3 },
      { type: "start_round", headSha: SHA2, reviewerAlive: true, totalTokens: 50_000 },
      LOOP_CFG,
    );
    expect(rotRounds.action).toEqual(
      expect.objectContaining({ kind: "dispatch_new", round: 4, closePreviousTerminal: "term_rev_1" }),
    );

    const r3Arb = stepReviewLoop(
      { ...r1Block.nextState, round: 3 },
      { type: "conclusion_valid", conclusion: makeConclusion("BLOCK", SHA2), reviewer: reviewerRef },
      LOOP_CFG,
    );
    expect(r3Arb.action).toEqual(expect.objectContaining({ kind: "trigger_arbitration", closeTerminal: true }));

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

    const arb1Upheld = stepReviewLoop(
      r3Arb.nextState,
      {
        type: "arbitration_ruled",
        rulings: [{ findingId: "F1", ruling: "upheld", reason: "Real bug" }],
      },
      LOOP_CFG,
    );
    expect(arb1Upheld.action).toEqual({ kind: "block", exitCode: 1, closeTerminal: true });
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

    const r6Max = stepReviewLoop(
      { ...r1Block.nextState, round: 6 },
      { type: "conclusion_valid", conclusion: makeConclusion("BLOCK", SHA2), reviewer: reviewerRef },
      LOOP_CFG,
    );
    expect(r6Max.action).toEqual(
      expect.objectContaining({ kind: "escalate_human", exitCode: 3, closeTerminal: true }),
    );

    const tampered = stepReviewLoop(r1.nextState, { type: "tampered" }, LOOP_CFG);
    expect(tampered.action).toEqual(
      expect.objectContaining({ kind: "tampered", exitCode: 5, closeTerminal: true }),
    );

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

    const afterArb1Round4 = stepReviewLoop(
      baseState({ round: 4, arbitrations: 1 }),
      { type: "conclusion_valid", conclusion: makeConclusion("BLOCK", SHA2), reviewer: reviewerRef },
      LOOP_CFG,
    );
    expect(afterArb1Round4.action).toEqual({ kind: "block", exitCode: 1, closeTerminal: true });
    expect(shouldAutoArbitrateRound(4, 1, LOOP_CFG)).toBe(false);
    expect(shouldAutoArbitrateRound(5, 1, LOOP_CFG)).toBe(true);

    const afterArb1Round5 = stepReviewLoop(
      baseState({ round: 5, arbitrations: 1 }),
      { type: "conclusion_valid", conclusion: makeConclusion("BLOCK", SHA2), reviewer: reviewerRef },
      LOOP_CFG,
    );
    expect(afterArb1Round5.action.kind).toBe("trigger_arbitration");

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

    const blockerMissingCriteria = validateReviewerConclusionSemantics(
      {
        verdict: "BLOCK",
        head_sha: SHA1,
        summary: "Missing criteria",
        findings: [
          {
            id: "F1",
            severity: "blocker",
            file: "src/app.ts",
            line: 10,
            claim: "Crash on empty input",
            evidence: "Throws TypeError",
            repro: null,
            acceptance_criteria: "   ",
            prior_id: null,
          },
        ],
        resolved_prior_ids: [],
      },
      SHA1,
    );
    expect(blockerMissingCriteria.ok).toBe(false);
    if (!blockerMissingCriteria.ok) {
      expect(blockerMissingCriteria.errors.join(" ")).toContain("acceptance_criteria");
    }

    const r1InlineSpec = buildReviewerSpec({
      template: "# Template",
      caseId: "rev-r1",
      round: 1,
      baseSha: SHA1,
      headSha: SHA2,
      changedFiles: ["src/a.ts", "bin/owlgate.bundle.mjs"],
      conclusionPath: "/tmp/c1.json",
      initialDiff: [
        "diff --git a/bin/owlgate.bundle.mjs b/bin/owlgate.bundle.mjs",
        "--- a/bin/owlgate.bundle.mjs",
        "+++ b/bin/owlgate.bundle.mjs",
        "@@ -1 +1 @@",
        `+${"x".repeat(20_000)}`,
        "diff --git a/src/a.ts b/src/a.ts",
        "--- a/src/a.ts",
        "+++ b/src/a.ts",
        "@@ -1 +1 @@",
        "+export const r1Change = 1;",
      ].join("\n"),
    });
    expect(r1InlineSpec).toContain("## Changed Files");
    expect(r1InlineSpec).toContain("+export const r1Change = 1;");
    expect(r1InlineSpec).toContain("Omitted generated artifact diff(s): bin/owlgate.bundle.mjs");

    const r1LargeSpec = buildReviewerSpec({
      template: "# Template",
      caseId: "rev-r1-big",
      round: 1,
      baseSha: SHA1,
      headSha: SHA2,
      changedFiles: ["src/a.ts"],
      conclusionPath: "/tmp/c1big.json",
      initialDiff: `diff --git a/src/a.ts b/src/a.ts\n--- a/src/a.ts\n+++ a/src/a.ts\n@@ -1 +1 @@\n+${"z".repeat(20_000)}\n`,
    });
    expect(r1LargeSpec).toContain(`git diff ${SHA1}..${SHA2}`);
    expect(r1LargeSpec).not.toContain("<<<UNTRUSTED_DIFF>>>");

    const spec = buildReviewerSpec({
      template: "# Template",
      caseId: "rev-1",
      round: 2,
      baseSha: SHA1,
      headSha: SHA2,
      lastReviewedSha: SHA1,
      changedFiles: ["src/a.ts", "src/untouched-r1.ts"],
      incrementalChangedFiles: ["src/a.ts"],
      conclusionPath: "/tmp/c.json",
      priorFindings: [
        {
          id: "F1",
          severity: "blocker",
          file: "src/a.ts",
          line: 5,
          claim: "bug",
          acceptanceCriteria: "Fix null guard in CLI and panel; add regression test.",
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
    expect(spec).toContain("Re-Review Mode (Round 2 — Strict Checklist)");
    expect(spec).toContain("## Incremental Changed Files");
    expect(spec).not.toContain("src/untouched-r1.ts");
    expect(spec).toContain("acceptance_criteria: Fix null guard in CLI and panel; add regression test.");
    expect(spec).toContain("Prior Round Open Findings");
    expect(spec).toContain("upheld by Oracle");
    expect(spec).toContain("Reproduced crash");
    expect(spec).toContain("Oracle Overruled Findings (Do Not Re-Raise)");
    expect(spec).toContain("Synthetic fault injection");
    expect(spec).toContain("+fixedSourceLine");
    expect(spec).toContain("Omitted generated artifact diff(s): bin/owlgate-worker.bundle.mjs");
    expect(spec).toContain("/tmp/c.json");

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

    const incDiff = [
      "diff --git a/src/a.ts b/src/a.ts",
      "--- a/src/a.ts",
      "+++ b/src/a.ts",
      "@@ -50,2 +50,4 @@",
      "+const a = 1;",
      "+const b = 2;",
    ].join("\n");
    const parsedRanges = parseUnifiedDiffChangedRanges(incDiff, 15);
    expect(parsedRanges.get("src/a.ts")).toEqual([{ start: 35, end: 68 }]);

    const priorNonBlockerF2 = [
      {
        id: "F2",
        severity: "major" as const,
        file: "src/a.ts",
        line: 200,
        claim: "Prior major escalated to blocker",
      },
    ];

    const frozenPass = enforceRoundConvergenceFreeze(
      {
        verdict: "BLOCK",
        head_sha: SHA2,
        summary: "Found promoted and out-of-scope items",
        findings: [
          {
            id: "F2",
            severity: "blocker",
            file: "src/a.ts",
            line: 200,
            claim: "Prior major escalated to blocker",
            evidence: "Was major in R1 outside incremental hunks",
            repro: null,
            acceptance_criteria: "Fix major",
            prior_id: "F2",
          },
          {
            id: "F9",
            severity: "blocker",
            file: "src/untouched.ts",
            line: 10,
            claim: "Untouched file scan",
            evidence: "Pre-existing",
            repro: null,
            acceptance_criteria: "Fix untouched",
            prior_id: null,
          },
          {
            id: "F10",
            severity: "blocker",
            file: "src/a.ts",
            line: 250,
            claim: "Far away line in same file",
            evidence: "Outside hunk",
            repro: null,
            acceptance_criteria: "Fix line 250",
            prior_id: null,
          },
        ],
        resolved_prior_ids: ["F1"],
      },
      {
        round: 2,
        lastReviewedSha: SHA1,
        sameReviewedSha: false,
        incrementalDiff: incDiff,
        incrementalChangedFiles: ["src/a.ts"],
        priorFindings: priorF1,
        priorNonBlockers: priorNonBlockerF2,
        overruledIds: new Set(),
      },
    );
    expect(frozenPass.downgraded.map((d) => d.reason)).toEqual([
      "promoted_non_blocker",
      "untouched_file",
      "outside_incremental_hunk",
    ]);
    expect(frozenPass.conclusion.verdict).toBe("PASS");
    expect(frozenPass.conclusion.findings.every((f) => f.severity === "major")).toBe(true);
    expect(validateReviewerConclusionSemantics(frozenPass.conclusion, SHA2).ok).toBe(true);

    const worsenedMinorDiff = [
      "diff --git a/src/a.ts b/src/a.ts",
      "--- a/src/a.ts",
      "+++ b/src/a.ts",
      "@@ -45,6 +45,11 @@",
      "+deleteAllData();",
    ].join("\n");
    const priorMinorAt50 = [
      {
        id: "F2",
        severity: "minor" as const,
        file: "src/a.ts",
        line: 50,
        claim: "Error swallowed",
      },
    ];
    const worsenedInHunkKept = enforceRoundConvergenceFreeze(
      {
        verdict: "BLOCK",
        head_sha: SHA2,
        summary: "Fix commit worsened prior minor F2 inside hunk",
        findings: [
          {
            id: "F2",
            severity: "blocker",
            file: "src/a.ts",
            line: 50,
            claim: "Rewrite at lines 45-55 now deletes data",
            evidence: "Line 50 deletes persisted state",
            repro: null,
            acceptance_criteria: "Preserve persisted state at src/a.ts:45-55 and add regression test.",
            prior_id: "F2",
          },
        ],
        resolved_prior_ids: ["F1"],
      },
      {
        round: 2,
        lastReviewedSha: SHA1,
        sameReviewedSha: false,
        incrementalDiff: worsenedMinorDiff,
        incrementalChangedFiles: ["src/a.ts"],
        priorFindings: priorF1,
        priorNonBlockers: priorMinorAt50,
        reservedFindingIds: new Set(["F1", "F2"]),
        overruledIds: new Set(),
      },
    );
    expect(worsenedInHunkKept.downgraded).toEqual([]);
    expect(worsenedInHunkKept.rekeyedIds).toEqual([{ from: "F2", to: "F2-r2" }]);
    expect(worsenedInHunkKept.conclusion.verdict).toBe("BLOCK");
    expect(worsenedInHunkKept.conclusion.findings[0]?.id).toBe("F2-r2");
    expect(worsenedInHunkKept.conclusion.findings[0]?.severity).toBe("blocker");

    const promotedOutsideDowngraded = enforceRoundConvergenceFreeze(
      {
        verdict: "BLOCK",
        head_sha: SHA2,
        summary: "Promoted prior minor outside hunks",
        findings: [
          {
            id: "F2",
            severity: "blocker",
            file: "src/a.ts",
            line: 200,
            claim: "Error swallowed",
            evidence: "Outside hunk",
            repro: null,
            acceptance_criteria: "Log error",
            prior_id: "F2",
          },
        ],
        resolved_prior_ids: ["F1"],
      },
      {
        round: 2,
        lastReviewedSha: SHA1,
        sameReviewedSha: false,
        incrementalDiff: worsenedMinorDiff,
        incrementalChangedFiles: ["src/a.ts"],
        priorFindings: priorF1,
        priorNonBlockers: priorMinorAt50,
        reservedFindingIds: new Set(["F1", "F2"]),
        overruledIds: new Set(),
      },
    );
    expect(promotedOutsideDowngraded.downgraded).toEqual([
      { id: "F2", reason: "promoted_non_blocker" },
    ]);
    expect(promotedOutsideDowngraded.conclusion.verdict).toBe("PASS");

    const missingLastShaUnchanged = enforceRoundConvergenceFreeze(
      {
        verdict: "BLOCK",
        head_sha: SHA2,
        summary: "Round 2 with no lastReviewedSha",
        findings: [
          {
            id: "F99",
            severity: "blocker",
            file: "src/a.ts",
            line: 10,
            claim: "Real bug",
            evidence: "Crash",
            repro: null,
            acceptance_criteria: "Fix crash and test.",
            prior_id: null,
          },
        ],
        resolved_prior_ids: [],
      },
      {
        round: 2,
        lastReviewedSha: null,
        sameReviewedSha: false,
        incrementalDiff: null,
        priorFindings: [],
        priorNonBlockers: [],
        overruledIds: new Set(),
      },
    );
    expect(missingLastShaUnchanged.downgraded).toEqual([]);
    expect(missingLastShaUnchanged.conclusion.verdict).toBe("BLOCK");

    const idCollisionDiff = [
      "diff --git a/src/new-fix.ts b/src/new-fix.ts",
      "--- a/src/new-fix.ts",
      "+++ b/src/new-fix.ts",
      "@@ -10,1 +10,3 @@",
      "+throw new Error('boom');",
    ].join("\n");
    const idCollisionKept = enforceRoundConvergenceFreeze(
      {
        verdict: "BLOCK",
        head_sha: SHA2,
        summary: "New regression collided with R1 minor ID F2",
        findings: [
          {
            id: "F2",
            severity: "blocker",
            file: "src/new-fix.ts",
            line: 10,
            claim: "Unconditional throw in fix commit",
            evidence: "Line 10 throws",
            repro: null,
            acceptance_criteria: "Remove throw in src/new-fix.ts and add test.",
            prior_id: null,
          },
        ],
        resolved_prior_ids: ["F1"],
      },
      {
        round: 2,
        lastReviewedSha: SHA1,
        sameReviewedSha: false,
        incrementalDiff: idCollisionDiff,
        incrementalChangedFiles: ["src/new-fix.ts"],
        priorFindings: priorF1,
        priorNonBlockers: priorNonBlockerF2,
        reservedFindingIds: new Set(["F1", "F2"]),
        overruledIds: new Set(),
      },
    );
    expect(idCollisionKept.downgraded).toEqual([]);
    expect(idCollisionKept.rekeyedIds).toEqual([{ from: "F2", to: "F2-r2" }]);
    expect(idCollisionKept.conclusion.verdict).toBe("BLOCK");
    expect(idCollisionKept.conclusion.findings[0]?.id).toBe("F2-r2");

    const sameFileCollisionDiff = [
      "diff --git a/src/a.ts b/src/a.ts",
      "--- a/src/a.ts",
      "+++ b/src/a.ts",
      "@@ -10,1 +10,3 @@",
      "+const broken = x.y;",
    ].join("\n");
    const sameFileCollisionKept = enforceRoundConvergenceFreeze(
      {
        verdict: "BLOCK",
        head_sha: SHA2,
        summary: "Same-file regression reused R1 minor ID F2",
        findings: [
          {
            id: "F2",
            severity: "blocker",
            file: "src/a.ts",
            line: 11,
            claim: "Null dereference introduced at line 11",
            evidence: "Line 11 throws TypeError",
            repro: null,
            acceptance_criteria: "Guard x at src/a.ts:11 and add unit test.",
            prior_id: null,
          },
        ],
        resolved_prior_ids: ["F1"],
      },
      {
        round: 2,
        lastReviewedSha: SHA1,
        sameReviewedSha: false,
        incrementalDiff: sameFileCollisionDiff,
        incrementalChangedFiles: ["src/a.ts"],
        priorFindings: priorF1,
        priorNonBlockers: priorNonBlockerF2,
        reservedFindingIds: new Set(["F1", "F2"]),
        overruledIds: new Set(),
      },
    );
    expect(sameFileCollisionKept.downgraded).toEqual([]);
    expect(sameFileCollisionKept.rekeyedIds).toEqual([{ from: "F2", to: "F2-r2" }]);
    expect(sameFileCollisionKept.conclusion.verdict).toBe("BLOCK");
    expect(sameFileCollisionKept.conclusion.findings[0]?.id).toBe("F2-r2");
    expect(sameFileCollisionKept.conclusion.findings[0]?.severity).toBe("blocker");

    expect(resolveFindingPathForDiff("./src/a.ts", "/wt/repo")).toEqual({
      status: "relative",
      path: "src/a.ts",
    });
    expect(resolveFindingPathForDiff("/wt/repo/src/a.ts", "/wt/repo")).toEqual({
      status: "relative",
      path: "src/a.ts",
    });
    expect(resolveFindingPathForDiff("/other/place/src/a.ts", "/wt/repo")).toEqual({
      status: "unresolvable_absolute",
    });

    const dotSlashAndAbsKept = enforceRoundConvergenceFreeze(
      {
        verdict: "BLOCK",
        head_sha: SHA2,
        summary: "Blockers with ./, worktree-absolute, and unresolvable absolute paths",
        findings: [
          {
            id: "F30",
            severity: "blocker",
            file: "./src/a.ts",
            line: 52,
            claim: "In-hunk bug with ./ prefix",
            evidence: "Line 52",
            repro: null,
            acceptance_criteria: "Fix line 52 and add test.",
            prior_id: null,
          },
          {
            id: "F31",
            severity: "blocker",
            file: "/wt/repo/src/a.ts",
            line: 53,
            claim: "In-hunk bug with worktree absolute path",
            evidence: "Line 53",
            repro: null,
            acceptance_criteria: "Fix line 53 and add test.",
            prior_id: null,
          },
          {
            id: "F32",
            severity: "blocker",
            file: "/outside/repo/src/a.ts",
            line: 54,
            claim: "Unresolvable absolute path fails closed",
            evidence: "Line 54",
            repro: null,
            acceptance_criteria: "Fix line 54 and add test.",
            prior_id: null,
          },
          {
            id: "F33",
            severity: "blocker",
            file: "/wt/repo/src/untouched.ts",
            line: 10,
            claim: "Untouched file with worktree absolute path",
            evidence: "Untouched",
            repro: null,
            acceptance_criteria: "Fix untouched.",
            prior_id: null,
          },
        ],
        resolved_prior_ids: ["F1"],
      },
      {
        round: 2,
        lastReviewedSha: SHA1,
        sameReviewedSha: false,
        incrementalDiff: incDiff,
        incrementalChangedFiles: ["src/a.ts"],
        repoRoot: "/wt/repo",
        priorFindings: priorF1,
        priorNonBlockers: [],
        overruledIds: new Set(),
      },
    );
    expect(dotSlashAndAbsKept.downgraded).toEqual([{ id: "F33", reason: "untouched_file" }]);
    expect(dotSlashAndAbsKept.conclusion.verdict).toBe("BLOCK");
    expect(
      dotSlashAndAbsKept.conclusion.findings
        .filter((f) => f.severity === "blocker")
        .map((f) => f.id),
    ).toEqual(["F30", "F31", "F32"]);

    const hydrated = hydratePriorBlockerAcceptanceCriteria(
      {
        verdict: "BLOCK",
        head_sha: SHA2,
        summary: "F1 still broken",
        findings: [
          {
            id: "F1",
            severity: "blocker",
            file: "src/a.ts",
            line: 5,
            claim: "Null crash",
            evidence: "Still null",
            repro: null,
            prior_id: "F1",
          },
        ],
        resolved_prior_ids: [],
      },
      [
        {
          ...priorF1[0]!,
          acceptanceCriteria: "Guard null in src/a.ts and add unit test.",
        },
      ],
    );
    expect(validateReviewerConclusionSemantics(hydrated, SHA2).ok).toBe(true);

    const unparseableDiffKept = enforceRoundConvergenceFreeze(
      {
        verdict: "BLOCK",
        head_sha: SHA2,
        summary: "Regression with non-standard diff output",
        findings: [
          {
            id: "F20",
            severity: "blocker",
            file: "src/a.ts",
            line: 52,
            claim: "Real regression",
            evidence: "Broken",
            repro: null,
            acceptance_criteria: "Fix src/a.ts and test.",
            prior_id: null,
          },
        ],
        resolved_prior_ids: ["F1"],
      },
      {
        round: 2,
        lastReviewedSha: SHA1,
        sameReviewedSha: false,
        incrementalDiff: "custom-external-diff-output-without-git-headers",
        incrementalChangedFiles: ["src/a.ts"],
        priorFindings: priorF1,
        priorNonBlockers: [],
        overruledIds: new Set(),
      },
    );
    expect(unparseableDiffKept.downgraded).toEqual([]);
    expect(unparseableDiffKept.conclusion.verdict).toBe("BLOCK");

    const missingFromParsedKept = enforceRoundConvergenceFreeze(
      {
        verdict: "BLOCK",
        head_sha: SHA2,
        summary: "Regression in file listed by -z numstat",
        findings: [
          {
            id: "F21",
            severity: "blocker",
            file: "src/中文文件.ts",
            line: 12,
            claim: "Crash in non-ASCII path",
            evidence: "Line 12 throws",
            repro: null,
            acceptance_criteria: "Fix src/中文文件.ts and test.",
            prior_id: null,
          },
        ],
        resolved_prior_ids: ["F1"],
      },
      {
        round: 2,
        lastReviewedSha: SHA1,
        sameReviewedSha: false,
        incrementalDiff: incDiff,
        incrementalChangedFiles: ["src/a.ts", "src/中文文件.ts"],
        priorFindings: priorF1,
        priorNonBlockers: [],
        overruledIds: new Set(),
      },
    );
    expect(missingFromParsedKept.downgraded).toEqual([]);
    expect(missingFromParsedKept.conclusion.verdict).toBe("BLOCK");

    const filelessBlockerKept = enforceRoundConvergenceFreeze(
      {
        verdict: "BLOCK",
        head_sha: SHA2,
        summary: "Fix commit broke TypeScript build",
        findings: [
          {
            id: "F22",
            severity: "blocker",
            file: null,
            line: null,
            claim: "npm run typecheck fails after signature change in src/a.ts",
            evidence: "tsc reports error in caller src/caller.ts",
            repro: "npm run typecheck",
            acceptance_criteria: "Update all callers of changed signature and ensure npm run typecheck passes.",
            prior_id: null,
          },
        ],
        resolved_prior_ids: ["F1"],
      },
      {
        round: 2,
        lastReviewedSha: SHA1,
        sameReviewedSha: false,
        incrementalDiff: incDiff,
        incrementalChangedFiles: ["src/a.ts"],
        priorFindings: priorF1,
        priorNonBlockers: [],
        overruledIds: new Set(),
      },
    );
    expect(filelessBlockerKept.downgraded).toEqual([]);
    expect(filelessBlockerKept.conclusion.verdict).toBe("BLOCK");

    const inHunkKept = enforceRoundConvergenceFreeze(
      {
        verdict: "BLOCK",
        head_sha: SHA2,
        summary: "Regression inside incremental hunk",
        findings: [
          {
            id: "F11",
            severity: "blocker",
            file: "src/a.ts",
            line: 55,
            claim: "Fix introduced crash",
            evidence: "Line 55 dereferences null",
            repro: null,
            acceptance_criteria: "Check null at line 55 and add test.",
            prior_id: null,
          },
        ],
        resolved_prior_ids: ["F1"],
      },
      {
        round: 2,
        lastReviewedSha: SHA1,
        sameReviewedSha: false,
        incrementalDiff: incDiff,
        incrementalChangedFiles: ["src/a.ts"],
        priorFindings: priorF1,
        priorNonBlockers: priorNonBlockerF2,
        overruledIds: new Set(),
      },
    );
    expect(inHunkKept.downgraded).toEqual([]);
    expect(inHunkKept.conclusion.verdict).toBe("BLOCK");

    const keepsUnresolvedPrior = enforceRoundConvergenceFreeze(
      {
        verdict: "BLOCK",
        head_sha: SHA2,
        summary: "Only emitted untouched file finding",
        findings: [
          {
            id: "F12",
            severity: "blocker",
            file: "src/untouched.ts",
            line: 5,
            claim: "Untouched",
            evidence: "Old code",
            repro: null,
            acceptance_criteria: "Fix",
            prior_id: null,
          },
        ],
        resolved_prior_ids: [],
      },
      {
        round: 2,
        lastReviewedSha: SHA1,
        sameReviewedSha: false,
        incrementalDiff: incDiff,
        incrementalChangedFiles: ["src/a.ts"],
        priorFindings: priorF1,
        priorNonBlockers: [],
        overruledIds: new Set(),
      },
    );
    expect(keepsUnresolvedPrior.conclusion.verdict).toBe("BLOCK");
    expect(keepsUnresolvedPrior.conclusion.findings.some((f) => f.id === "F1" && f.severity === "blocker")).toBe(true);
    expect(validateReviewerConclusionSemantics(keepsUnresolvedPrior.conclusion, SHA2).ok).toBe(true);

    const formatted = formatFindingsForDisplay([
      {
        id: "F1",
        severity: "blocker",
        file: "src/a.ts",
        line: 5,
        claim: "Crash",
        evidence: "Throws",
        repro: null,
        acceptance_criteria: "Handle empty array and add unit test.",
        prior_id: null,
      },
      {
        id: "F2",
        severity: "minor",
        file: "src/b.ts",
        line: 9,
        claim: "Rename helper",
        evidence: "Nit",
        repro: null,
        acceptance_criteria: null,
        prior_id: null,
      },
    ]);
    expect(formatted).toContain("Blockers (must fix");
    expect(formatted).toContain("acceptance_criteria: Handle empty array and add unit test.");
    expect(formatted).toContain("Non-blocking notes (major/minor — DO NOT modify");
    expect(formatted).toContain("[F2] (minor, core)");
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
  it("persists cases, rounds, findings, and settings in WAL mode", async () => {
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
        cliVersion: "1.6.0",
        promptHash: "abc123def456",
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
        acceptanceCriteria: "Fix broken path and add unit test.",
        status: "open",
        dispute: null,
        rulingReason: null,
      });
      store.setSetting("presence", "resting");

      expect(store.getCase("rev-abc")?.status).toBe("block");
      expect(store.listRounds("rev-abc")).toHaveLength(1);
      expect(store.listRounds("rev-abc")[0]?.cliVersion).toBe("1.6.0");
      expect(store.listRounds("rev-abc")[0]?.promptHash).toBe("abc123def456");
      expect(store.listFindings("rev-abc", "open")).toHaveLength(1);
      expect(store.listFindings("rev-abc", "open")[0]?.acceptanceCriteria).toBe(
        "Fix broken path and add unit test.",
      );
      expect(store.getSetting("presence")).toBe("resting");
      expect(store.findByShaOrCaseId(SHA2.slice(0, 8))?.caseRecord.caseId).toBe("rev-abc");
      const ctx = { cwd: dir, v1DbPath: dbPath };
      const existing = store.getCase("rev-abc")!, round = store.getRound("rev-abc", 1)!;
      store.upsertCase({ ...existing, status: "pass" });
      store.upsertCase({ ...existing, caseId: "oracle", role: "oracle", kind: "arbitrate", status: "approve" });
      store.upsertRound({ ...round, caseId: "oracle", startedAt: "2026-12-08T00:00:00Z" });
      expect((await runCli(["why", SHA2], ctx)).output.data).toMatchObject({ caseId: "rev-abc", status: "block", caseStatus: "pass" });
      store.upsertRound({ ...round, result: "broken" });
      expect((await runCli(["why", SHA2], ctx)).output.data).toMatchObject({ status: "unknown", caseStatus: "pass" });
      for (const policySkip of [false, true]) {
        store.upsertRound({ ...round, result: JSON.stringify({ skipped: true, policySkip }) });
        expect((await runCli(["why", SHA2], ctx)).output.data).toMatchObject({ status: "skipped", policySkip });
      }
      store.upsertRound({ ...round, round: 2, headSha: SHA2.slice(0, 8) + SHA1.slice(8) });
      expect((await runCli(["why", SHA2.slice(0, 8)], ctx)).output.error?.code).toBe("AMBIGUOUS_SHA");
      expect((await runCli(["why", "HEAD"], ctx)).output.error?.code).toBe("UNRESOLVED_REF");
      expect(store.findByCommit("%")).toBeNull();
      expect(store.findByCommit(SHA2, "another/repo")).toBeNull();
      const plan = { ...existing, caseId: "plan-history", role: "oracle", kind: "plan", status: "approve", round: 2, lastReviewedSha: SHA1 } as const;
      const prior = "a".repeat(40);
      store.upsertCase(plan);
      store.upsertRound({ ...round, caseId: plan.caseId, headSha: prior, result: '{"result":"REVISE"}' });
      store.upsertRound({ ...round, caseId: plan.caseId, round: 2, headSha: SHA1, result: '{"result":"REVISE","effective_result":"APPROVE"}' });
      expect((await runCli(["why", prior], ctx)).output.data).toMatchObject({ status: "revise", action: "revise", caseStatus: "approve" });
      expect((await runCli(["why", SHA1], ctx)).output.data).toMatchObject({ status: "approve", round: 2 });
      store.upsertRound({ ...round, caseId: plan.caseId, headSha: prior, result: null });
      expect((await runCli(["why", prior], ctx)).output.data).toMatchObject({ status: "unknown" });
    } finally {
      store.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("auto-migrates legacy v1 SQLite databases missing cli_version, prompt_hash, and acceptance_criteria columns", () => {
    const dir = mkdtempSync(join(tmpdir(), "owlgate-v1-legacy-"));
    const dbPath = join(dir, "legacy.sqlite");
    const legacy = new SqliteV1Store(dbPath);
    try {
      legacy.db.exec("DROP TABLE findings; DROP TABLE rounds;");
      legacy.db.exec(`
        CREATE TABLE rounds (
          case_id TEXT NOT NULL REFERENCES cases(case_id),
          round INTEGER NOT NULL,
          head_sha TEXT,
          trigger TEXT NOT NULL,
          rule_index INTEGER,
          reason TEXT NOT NULL,
          agent TEXT,
          model TEXT,
          effort TEXT,
          family TEXT,
          orca_run_id TEXT,
          orca_task_id TEXT,
          orca_dispatch_id TEXT,
          terminal_handle TEXT,
          session_id TEXT,
          result TEXT,
          started_at TEXT NOT NULL,
          ended_at TEXT,
          PRIMARY KEY (case_id, round)
        );
        CREATE TABLE findings (
          case_id TEXT NOT NULL,
          finding_id TEXT NOT NULL,
          first_round INTEGER NOT NULL,
          last_round INTEGER NOT NULL,
          severity TEXT NOT NULL,
          file TEXT,
          line INTEGER,
          claim TEXT NOT NULL,
          status TEXT NOT NULL,
          dispute TEXT,
          ruling_reason TEXT,
          PRIMARY KEY (case_id, finding_id)
        );
      `);
    } finally {
      legacy.close();
    }

    const upgraded = new SqliteV1Store(dbPath);
    try {
      upgraded.upsertCase({
        caseId: "rev-mig",
        role: "reviewer",
        kind: "review",
        repo: "matrix7095/owlgate",
        branch: "main",
        worktreePath: "/wt",
        status: "pass",
        round: 1,
        baseSha: SHA1,
        lastReviewedSha: SHA2,
        planPath: null,
        planHash: null,
        createdAt: "2026-12-08T00:00:00Z",
        updatedAt: "2026-12-08T00:00:00Z",
      });
      upgraded.upsertRound({
        caseId: "rev-mig",
        round: 1,
        headSha: SHA2,
        trigger: "manual",
        ruleIndex: 1,
        reason: "ok",
        agent: "codex",
        model: "gpt-6.2-astra",
        effort: "high",
        family: "openai",
        cliVersion: "1.6.0",
        promptHash: "deadbeef1234",
        orcaRunId: null,
        orcaTaskId: null,
        orcaDispatchId: null,
        terminalHandle: null,
        sessionId: null,
        result: null,
        startedAt: "2026-12-08T00:00:00Z",
        endedAt: "2026-12-08T00:01:00Z",
      });
      upgraded.upsertFinding({
        caseId: "rev-mig",
        findingId: "F1",
        firstRound: 1,
        lastRound: 1,
        severity: "blocker",
        file: "src/a.ts",
        line: 1,
        claim: "c",
        acceptanceCriteria: "Add regression test.",
        status: "open",
        dispute: null,
        rulingReason: null,
      });
      expect(upgraded.getRound("rev-mig", 1)?.cliVersion).toBe("1.6.0");
      expect(upgraded.getRound("rev-mig", 1)?.promptHash).toBe("deadbeef1234");
      expect(upgraded.getFinding("rev-mig", "F1")?.acceptanceCriteria).toBe("Add regression test.");
    } finally {
      upgraded.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("Phase 3: `owlgate review` end-to-end with fake OrcaPort", () => {
  let bugRepoTpl: GitRepoTemplate;
  let bugRepoBaseSha = "";
  let emptyRepoTpl: GitRepoTemplate;
  let retryBaseTpl: GitRepoTemplate;

  function requireHeadSha(repoDir: string): string {
    const sha = readHeadSha(repoDir);
    if (!sha) throw new Error(`Expected HEAD SHA in ${repoDir}`);
    return sha;
  }

  beforeAll(() => {
    bugRepoTpl = createGitRepoTemplate({
      prefix: "owlgate-review-e2e-tpl-",
      files: { "app.ts": "export const x = 1;\n" },
      setup: (tpl) => {
        bugRepoBaseSha = requireHeadSha(tpl);
        execFileSync("git", ["checkout", "-b", "feat/bug"], { cwd: tpl, stdio: "ignore" });
        writeFileSync(join(tpl, "app.ts"), "export const x = null!.toString();\n", "utf8");
        commitTracked(tpl, "introduce bug");
      },
    });
    emptyRepoTpl = createGitRepoTemplate({ prefix: "owlgate-review-empty-tpl-" });
    retryBaseTpl = createGitRepoTemplate({
      prefix: "owlgate-retry-base-tpl-",
      files: { "app.ts": "export const v = 1;\n" },
      commitMessage: "base",
    });
  });

  afterAll(() => {
    bugRepoTpl?.cleanup();
    emptyRepoTpl?.cleanup();
    retryBaseTpl?.cleanup();
  });

  function initRepo(): { dir: string; baseSha: string; headSha: string } {
    const dir = cloneGitRepoTemplate(bugRepoTpl, { prefix: "owlgate-review-e2e-" });
    return { dir, baseSha: bugRepoBaseSha, headSha: bugRepoTpl.headSha! };
  }

  function extractConclusionPath(specPath: string): string {
    const text = readFileSync(specPath, "utf8");
    const m = /conclusion_path:\s*`([^`]+)`/.exec(text);
    if (!m?.[1]) throw new Error("conclusion_path not found in spec");
    return m[1];
  }

  it("handles BLOCK -> round 2 PASS -> release dispatches, why/status lookup, tamper exit 5, retry-once, and --skip", async () => {
    const { dir, headSha: sha1 } = initRepo();
    const stateDir = mkdtempSync(join(tmpdir(), "owlgate-review-state-"));
    const dbPath = join(stateDir, "owlgate.v1.sqlite");
    try {
      const startCalls: OrcaWorkerStartRequest[] = [];
      const retained: string[] = [];
      const released: string[] = [];
      const closedTerminals: string[] = [];
      let nextMode: "block" | "pass" | "tamper" | "invalid_once" | "question" = "block";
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
          released.includes(`ctx_${startCalls.length}`)
            ? null
            : { handle, tabId: "t", leafId: "l", paneKey: "t:l", status: "running" },
        closeTerminal: async (handle) => {
          closedTerminals.push(handle);
          return { ok: true, handle };
        },
        workerRelease: async ({ dispatchId }) => {
          released.push(dispatchId);
          return { ok: true, dispatchId, state: "released" };
        },
        workerKeepOpen: async (dispatchId) => {
          retained.push(dispatchId);
          if (nextMode === "question") throw new Error("unknown command");
          return true;
        },
        readInbox: async () => [{ id: "q1", type: "question", body: "Clarify?" }],
        workerStart: async (req) => {
          startCalls.push(req);
          const conclusionPath = extractConclusionPath(req.specPath);
          const curHead = requireHeadSha(dir);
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
          if (nextMode === "question") return { ok: true, dispatchId: req.dispatchId, workerState: "waiting", attention: ["input"] };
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

      const ctx = { cwd: dir, v1DbPath: dbPath, stateDir, pollIntervalMs: 5, orca: fakeOrca, env: { ...process.env, ORCA_PANE_KEY: "t:l" } };

      const stages: string[] = [];
      const observed = { ...ctx, reviewProgress: (line: string) => { stages.push(line); } };
      const r1 = await runCli(["review"], observed);
      expect(r1.output.data?.["scope"]).toMatchObject({ kind: "full", fileCount: 1 });
      expect(stages.join("\n")).toContain("Full review");
      expect(r1.exitCode).toBe(1);
      expect(stages.join("\n")).toMatch(/Checking.*Round 1.*codex.*Starting.*Waiting.*Validating.*Publishing/s);
      expect(r1.output.data?.["recovery"]).toContain("Fix");
      const r1Lines = formatCliStdout(r1).trim().split("\n");
      expect(r1Lines.at(-3)).toContain("Next:");
      expect(r1Lines[r1Lines.length - 1]).toBe('owlgate review --skip --reason "<reason>"');
      expect(released).toEqual(["ctx_1"]);
      expect(startCalls[0]?.terminal).toBeUndefined();
      expect(buildWorkerStartArgs(startCalls[0]!)).not.toContain("--keep-open");
      expect(retained).toEqual([]);

      writeFileSync(join(dir, "app.ts"), "export const x = 'fixed';\n", "utf8");
      const sha2 = commitTracked(dir, "fix bug");
      nextMode = "pass";

      const r2 = await runCli(["review"], ctx);
      expect(r2.exitCode).toBe(0);
      expect(startCalls[1]?.terminal).toBeUndefined();
      expect(retained).toEqual([]);
      expect(r2.output.data?.["scope"]).toMatchObject({ kind: "re_review", priorSha: sha1, fileCount: 1 });
      expect(r2.output.data?.["reusedSession"]).toBe(false);
      expect((await runCli(["review", "--json"], ctx)).output.data?.["scope"]).toMatchObject({ kind: "already_passed", priorSha: sha2 });
      expect(released).toContain("ctx_2");

      const whyRes = await runCli(["why", sha2.slice(0, 8), "--json"], ctx);
      const old = await runCli(["why", sha1], ctx);
      expect(old.output.data).toMatchObject({
        source: "store", headSha: sha1, round: 1, action: "block", status: "block", caseStatus: "pass",
        summary: expect.stringContaining("Decision: block"),
      });
      expect((await runCli(["why", "HEAD"], ctx)).output.data).toMatchObject({ headSha: sha2, status: "pass", round: 2 });
      expect((await runCli(["why", String(old.output.data?.["caseId"])], ctx)).output.data).toMatchObject({ status: "pass", round: 2 });
      for (const [sha, reminded] of [[sha1, true], [sha2, false]] as const) {
        const stdinText = `refs/heads/feat/bug ${sha} refs/heads/feat/bug ${"0".repeat(40)}\n`;
        const push = await runCli(["check-push", "--stdin"], { ...ctx, stdinText });
        expect(push.exitCode).toBe(0);
        expect("reminders" in push.output.data!).toBe(reminded);
        if (reminded) {
          expect(push.output.data?.["reminders"]).toMatchObject([{ headSha: sha, nextCommand: "git rev-parse HEAD" }]);
          expect(push.plainText).toContain(sha);
        }
      }
      expect(whyRes.exitCode).toBe(0);
      expect(whyRes.output.data).toEqual(
        expect.objectContaining({ source: "store", status: "pass", model: "gpt-6.2-astra" }),
      );

      writeFileSync(join(dir, "app.ts"), "export const x = 'retry';\n", "utf8");
      commitTracked(dir, "retry test");
      nextMode = "invalid_once";
      stages.length = 0;
      const rRetry = await runCli(["review", "--json"], observed);
      expect(stages).toEqual([]);
      expect(rRetry.exitCode).toBe(0);
      expect(invalidAttempts).toBe(2);
      const afterRetry = await runCli(["report", "--since", "2020-01-01", "--json"], ctx);
      expect(afterRetry.output.data?.["activity"]).toMatchObject({ dispatchedReviewerRounds: 3 });
      expect(startCalls[3]?.terminal).toBe("term_review_1");
      expect(startCalls.flatMap(buildWorkerStartArgs)).not.toContain("--keep-open");
      expect(retained).toEqual([]);

      nextMode = "question";
      const releasedBefore = released.length;
      const question = await runCli(["review", "--force"], observed);
      expect(question.output.error?.code).toBe("REVIEWER_QUESTION");
      const questionCase = question.output.error?.details?.["caseId"];
      for (const flags of [[], ["--compact"]]) {
        const status = await runCli(["status", "--json", ...flags], ctx);
        const pipelines = status.output.data?.["pipelines"] as { steps: { caseId: string }[] }[];
        const step = pipelines.flatMap((p) => p.steps).find((s) => s.caseId === questionCase);
        expect(step).toMatchObject({ verdict: "human", conclusion: "HUMAN", attention: "reviewer_question" });
        expect(JSON.stringify(status.output)).not.toContain("Clarify?");
      }
      const records = new SqliteV1Store(dbPath);
      try {
        expect(JSON.parse(records.listRounds(String(questionCase)).at(-1)!.result!)).toEqual({ attention: "reviewer_question", attempts: 1, timing_ms: { queue: expect.any(Number), start: expect.any(Number), worker: expect.any(Number), validation: expect.any(Number), publish: expect.any(Number) } });
      } finally { records.close(); }
      expect(retained).toEqual(["ctx_5"]);
      expect(released).toHaveLength(releasedBefore);
      expect(stages.join("\n")).toContain("could not keep");

      const qSkip = await runCli(["review", "--skip", "--reason", "answered elsewhere"], ctx);
      expect(qSkip.exitCode).toBe(0);
      expect(released.slice(releasedBefore)).toEqual(["ctx_5"]);
      expect(closedTerminals).toEqual([]);

      nextMode = "tamper";
      const rTamper = await runCli(["review", "--force"], ctx);
      expect(rTamper.exitCode).toBe(5);
      expect(rTamper.output.error?.next_command).toBe("git status");
      expect(rTamper.output.error?.details?.["skipCommand"]).toContain("--skip");
      const tamperLines = formatCliStdout(rTamper).trim().split("\n");
      expect(tamperLines[tamperLines.length - 1]).toBe('owlgate review --skip --reason "<reason>"');
      rmSync(join(dir, "tamper.txt"), { force: true });

      const badSkip = await runCli(["review", "--skip"], ctx);
      expect(badSkip.exitCode).toBe(2);
      expect(formatCliStdout(badSkip).trim().split("\n").at(-1)).toBe(
        'owlgate review --skip --reason "<reason>"',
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
          const curHead = requireHeadSha(dir);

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
                      acceptance_criteria: "Guard null in app.ts and add a unit test.",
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
                      acceptance_criteria: null,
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
                      acceptance_criteria: "Handle ENOSPC and test.",
                      prior_id: null,
                    },
                  ],
                  resolved_prior_ids: [],
                }),
                "utf8",
              );
            } else if (reviewCall === 2) {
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
                      acceptance_criteria: "Handle ENOSPC and test.",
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

      const r1 = await runCli(["review", "--json"], ctx);
      expect(r1.exitCode).toBe(1);
      const caseId = String(r1.output.data?.["caseId"]);

      const arbRes = await runCli(["oracle", "arbitrate", caseId, "--json"], ctx);
      expect(arbRes.exitCode).toBe(1);
      expect(arbSpecs[0]).toContain("[F1]");
      expect(arbSpecs[0]).toContain("[F3]");
      expect(arbSpecs[0]).not.toContain("[F2]");

      writeFileSync(join(dir, "app.ts"), "export const x = 'fixed';\n", "utf8");
      commitTracked(dir, "fix F1");
      const r2 = await runCli(["review"], ctx);
      expect(r2.exitCode).toBe(0);
      expect(r2.output.data).toMatchObject({ verdict: "PASS", findings: [], unverifiedPriorNoteCount: 1 });
      expect(r2.plainText).toContain("1 earlier non-blocking note not verified this round.");
      expect(reviewSpecs[1]).toContain("[F1] (blocker, upheld by Oracle)");
      expect(reviewSpecs[1]).toContain("Real crash on primary path");
      expect(reviewSpecs[1]).toContain("Oracle Overruled Findings (Do Not Re-Raise)");
      expect(reviewSpecs[1]).toContain("[F3]");

      const checkStore = new SqliteV1Store(dbPath);
      try {
        expect(checkStore.getFinding(caseId, "F1")?.status).toBe("resolved");
        expect(checkStore.getFinding(caseId, "F1")?.acceptanceCriteria).toBe(
          "Guard null in app.ts and add a unit test.",
        );
        expect(checkStore.getFinding(caseId, "F3")?.status).toBe("overruled");
        const r1Rec = checkStore.getRound(caseId, 1);
        expect(r1Rec?.cliVersion).toBe(CLI_VERSION);
        expect(r1Rec?.promptHash).toMatch(/^[0-9a-f]{12}$/);
        const arbCases = checkStore.listCases({ role: "oracle", kind: "arbitrate" });
        expect(arbCases.length).toBeGreaterThan(0);
        const arbRound = checkStore.getRound(arbCases[0]!.caseId, 1);
        expect(arbRound?.cliVersion).toBe(CLI_VERSION);
        expect(arbRound?.promptHash).toMatch(/^[0-9a-f]{12}$/);
      } finally {
        checkStore.close();
      }

      writeFileSync(join(dir, "app.ts"), "export const x = 'fixed-again';\n", "utf8");
      commitTracked(dir, "follow-up");
      const r3 = await runCli(["review", "--json"], ctx);
      expect(r3.exitCode).toBe(0);
      expect(reviewSpecs[2]).toContain("Oracle Overruled Findings (Do Not Re-Raise)");
      expect(reviewSpecs[2]).toContain("Speculative disk full nit");

      reviewCall = 0;
      const rBlocked = await runCli(["review", "--force", "--json"], ctx);
      expect(rBlocked.exitCode).toBe(1);
      const blockedCaseId = String(rBlocked.output.data?.["caseId"]);
      const newBaseSha = execFileSync("git", ["rev-parse", "HEAD~1"], { cwd: dir, encoding: "utf8" }).trim();
      reviewCall = 2;
      const rRetargeted = await runCli(["review", "--base", newBaseSha, "--json"], ctx);
      expect(rRetargeted.exitCode).toBe(0);
      expect(String(rRetargeted.output.data?.["caseId"])).not.toBe(blockedCaseId);
      expect(rRetargeted.output.data?.["round"]).toBe(1);
      expect(reviewSpecs[reviewSpecs.length - 1]).not.toContain("Speculative disk full nit");
      expect(reviewSpecs[reviewSpecs.length - 1]).not.toContain("The following findings were already arbitrated");

      execFileSync("git", ["checkout", "main"], { cwd: dir, stdio: "ignore" });
      writeFileSync(join(dir, "app.ts"), "export const x = 'main-bug';\n", "utf8");
      commitTracked(dir, "main commit 1");
      const mainOriginalBase = execFileSync("git", ["rev-parse", "HEAD~1"], { cwd: dir, encoding: "utf8" }).trim();
      reviewCall = 0;
      const rMain1 = await runCli(["review", "--json"], ctx);
      expect(rMain1.exitCode).toBe(1);
      const mainCaseId = String(rMain1.output.data?.["caseId"]);

      writeFileSync(join(dir, "app.ts"), "export const x = 'main-fix';\n", "utf8");
      commitTracked(dir, "main follow-up fix");
      reviewCall = 2;
      const rMain2 = await runCli(["review", "--json"], ctx);
      expect(rMain2.exitCode).toBe(0);
      expect(String(rMain2.output.data?.["caseId"])).toBe(mainCaseId);
      expect(rMain2.output.data?.["round"]).toBe(2);
      expect(reviewSpecs[reviewSpecs.length - 1]).toContain(`base_sha: \`${mainOriginalBase}\``);

      execFileSync("git", ["checkout", "-b", "feat/merge-main"], { cwd: dir, stdio: "ignore" });
      writeFileSync(join(dir, "feature.ts"), "export const f = 1;\n", "utf8");
      commitAll(dir, "feature work");
      reviewCall = 0;
      const rFeat1 = await runCli(["review", "--json"], ctx);
      expect(rFeat1.exitCode).toBe(1);
      const featCaseId = String(rFeat1.output.data?.["caseId"]);

      execFileSync("git", ["checkout", "main"], { cwd: dir, stdio: "ignore" });
      writeFileSync(join(dir, "upstream.ts"), "export const up = 1;\n", "utf8");
      const updatedMainSha = commitAll(dir, "upstream main commit");

      execFileSync("git", ["checkout", "feat/merge-main"], { cwd: dir, stdio: "ignore" });
      execFileSync("git", ["merge", "--no-edit", "main"], { cwd: dir, stdio: "ignore" });
      reviewCall = 2;
      const rFeatAfterMerge = await runCli(["review", "--json"], ctx);
      expect(rFeatAfterMerge.exitCode).toBe(0);
      expect(String(rFeatAfterMerge.output.data?.["caseId"])).toBe(featCaseId);
      expect(rFeatAfterMerge.output.data?.["round"]).toBe(2);
      expect(reviewSpecs[reviewSpecs.length - 1]).toContain(`base_sha: \`${updatedMainSha}\``);
      expect(reviewSpecs[reviewSpecs.length - 1]).not.toContain("`upstream.ts`");

      const staleArb = await runCli(["oracle", "arbitrate", blockedCaseId, "--json"], ctx);
      expect(staleArb.exitCode).toBe(2);
      expect(staleArb.output.error?.message).toContain("superseded");

      execFileSync("git", ["checkout", "main"], { cwd: dir, stdio: "ignore" });
      writeFileSync(join(dir, "other.ts"), "export const other = 42;\n", "utf8");
      commitAll(dir, "unrelated main commit");
      execFileSync("git", ["checkout", "feat/merge-main"], { cwd: dir, stdio: "ignore" });
      execFileSync("git", ["merge", "--no-edit", "main"], { cwd: dir, stdio: "ignore" });
      const mergedSha = requireHeadSha(dir);

      const pushedShas = new Set<string>();
      const strictForge = {
        kind: "github" as const,
        setCommitStatus: async (s: { sha: string; context: string; state: string; description: string }) => {
          if (!pushedShas.has(s.sha)) {
            return { ok: false, message: `422 No commit found for SHA ${s.sha}` };
          }
          return { ok: true };
        },
        getPullRequest: async () => null,
      };
      const checkPushCarry = await runCli(["check-push", "--json"], {
        ...ctx,
        forge: strictForge,
        stdinText: `refs/heads/feat/merge-main ${mergedSha} refs/heads/feat/merge-main 0000000000000000000000000000000000000000\n`,
      });
      expect(checkPushCarry.exitCode).toBe(0);
      expect(checkPushCarry.output.data?.["reason"]).toBe("clean_sync_carry_forward");

      pushedShas.add(mergedSha);
      const specsBeforeCarry = reviewSpecs.length;
      const reviewCarry = await runCli(["review", "--json"], { ...ctx, forge: strictForge });
      expect(reviewCarry.exitCode).toBe(0);
      expect(reviewCarry.output.data?.["carriedForward"]).toBe(true);
      expect(reviewCarry.output.data?.["scope"]).toMatchObject({ kind: "carried_forward", priorSha: reviewCarry.output.data?.["carriedForwardFromSha"] });
      expect((reviewCarry.output.data?.["forgeStatus"] as { written?: boolean })?.written).toBe(true);
      expect(reviewSpecs.length).toBe(specsBeforeCarry);

      reviewCall = 2;
      const reviewForced = await runCli(["review", "--force", "--json"], { ...ctx, forge: strictForge });
      expect(reviewForced.exitCode).toBe(0);
      expect(reviewSpecs.length).toBe(specsBeforeCarry + 1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
      rmSync(stateDir, { recursive: true, force: true });
    }
  }, 60_000);

  it("enforces Round 2+ convergence freeze end-to-end and downgrades promoted non-blockers and untouched-file blockers to PASS", async () => {
    const dir = cloneGitRepoTemplate(emptyRepoTpl, { prefix: "owlgate-r2-freeze-" });
    const stateDir = mkdtempSync(join(tmpdir(), "owlgate-r2-freeze-state-"));
    const dbPath = join(stateDir, "owlgate.v1.sqlite");
    try {
      writeFileSync(join(dir, "app.ts"), "export const a = 1;\n", "utf8");
      writeFileSync(join(dir, "untouched.ts"), "export const u = 1;\n", "utf8");
      commitAll(dir, "base");
      execFileSync("git", ["checkout", "-b", "feat/freeze-e2e"], { cwd: dir, stdio: "ignore" });
      writeFileSync(join(dir, "app.ts"), "export const a = 2;\n", "utf8");
      writeFileSync(join(dir, "untouched.ts"), "export const u = 2;\n", "utf8");
      commitTracked(dir, "feat work");

      let callNum = 0;
      const seenSpecs: string[] = [];
      const fakeOrca: Partial<OrcaPort> = {
        listInstalledAgents: async () => [{ id: "codex", name: "Codex" }],
        listModels: async () => [{ agent: "codex", model: "gpt-6.2-astra", family: "openai" }],
        listAgents: async () => [{ agent: "claude", model: "claude-opus-5-5", state: "working", paneKey: "p1" }],
        showTerminal: async () => ({ handle: "term_freeze", status: "open", paneKey: "p1" }),
        closeTerminal: async (handle) => ({ ok: true, handle }),
        workerRead: async (req) => ({
          ok: true,
          dispatchId: req.dispatchId,
          outcome: "succeeded",
          workerState: "succeeded",
          attention: [],
        }),
        workerStart: async (req: OrcaWorkerStartRequest) => {
          callNum += 1;
          const spec = readFileSync(req.specPath, "utf8");
          seenSpecs.push(spec);
          const m = /conclusion_path:\s*`([^`]+)`/.exec(spec);
          const conclusionPath = m![1]!;
          const curHead = requireHeadSha(dir);
          if (callNum === 1) {
            writeFileSync(
              conclusionPath,
              JSON.stringify({
                verdict: "BLOCK",
                head_sha: curHead,
                summary: "R1 found F1 blocker and F2 minor",
                findings: [
                  {
                    id: "F1",
                    severity: "blocker",
                    file: "app.ts",
                    line: 1,
                    claim: "Wrong constant in app.ts",
                    evidence: "Expected 3",
                    repro: null,
                    acceptance_criteria: "Set a = 3 in app.ts and add unit test.",
                    prior_id: null,
                  },
                  {
                    id: "F2",
                    severity: "minor",
                    file: "untouched.ts",
                    line: 1,
                    claim: "Naming nit",
                    evidence: "Minor naming preference",
                    repro: null,
                    acceptance_criteria: null,
                    prior_id: null,
                  },
                ],
                resolved_prior_ids: [],
              }),
              "utf8",
            );
          } else {
            writeFileSync(
              conclusionPath,
              JSON.stringify({
                verdict: "BLOCK",
                head_sha: curHead,
                summary: "F1 fixed, raised F2 and untouched F9",
                findings: [
                  {
                    id: "F2",
                    severity: "blocker",
                    file: "untouched.ts",
                    line: 1,
                    claim: "Naming nit promoted to blocker",
                    evidence: "Promoted",
                    repro: null,
                    acceptance_criteria: "Rename u.",
                    prior_id: "F2",
                  },
                  {
                    id: "F9",
                    severity: "blocker",
                    file: "untouched.ts",
                    line: 1,
                    claim: "Re-scanned untouched file",
                    evidence: "Not changed in R2",
                    repro: null,
                    acceptance_criteria: "Change untouched.ts.",
                    prior_id: null,
                  },
                ],
                resolved_prior_ids: ["F1"],
              }),
              "utf8",
            );
          }
          return {
            ok: true,
            status: "ready",
            recoverableStartUnknown: false,
            runId: "run_freeze",
            taskId: `t_${callNum}`,
            dispatchId: `d_${callNum}`,
            terminal: "term_freeze",
            notes: [],
          };
        },
      };

      const ctx = {
        cwd: dir,
        v1DbPath: dbPath,
        stateDir,
        pollIntervalMs: 1,
        orca: fakeOrca,
        env: { ...process.env, OWLGATE_ACTIVE: undefined, ORCA_TERMINAL_HANDLE: "term_author" },
      };

      const r1 = await runCli(["review"], ctx);
      expect(r1.exitCode).toBe(1);
      const r1Out = formatCliStdout(r1);
      expect(r1Out).toContain("Blockers (must fix");
      expect(r1Out).toContain("acceptance_criteria: Set a = 3 in app.ts and add unit test.");
      expect(r1Out).toContain("Non-blocking notes (major/minor — DO NOT modify");
      expect(seenSpecs[0]).toContain("+export const a = 2;");

      writeFileSync(join(dir, "app.ts"), "export const a = 3;\n", "utf8");
      commitTracked(dir, "fix F1");

      const r2 = await runCli(["review", "--json"], ctx);
      expect(r2.exitCode).toBe(0);
      expect(r2.output.data?.["verdict"]).toBe("PASS");
      expect(r2.output.data).not.toHaveProperty("unverifiedPriorNoteCount");
      expect(seenSpecs[1]).toContain("Re-Review Mode (Round 2 — Strict Checklist)");
      expect(seenSpecs[1]).toContain("Reserved Finding IDs (Do Not Reuse for New Findings)");
      expect(seenSpecs[1]).toContain("`F2`");
      expect(seenSpecs[1]).toContain("acceptance_criteria: Set a = 3 in app.ts and add unit test.");
      expect(seenSpecs[1]).not.toContain("`untouched.ts`");
      expect(seenSpecs[1]).not.toContain("[F2]");

      const freezeStore = new SqliteV1Store(dbPath);
      try {
        const caseId = String(r2.output.data?.["caseId"]);
        const r2Rec = freezeStore.getRound(caseId, 2);
        const parsedRes = JSON.parse(r2Rec?.result ?? "{}") as {
          convergence_downgrades?: readonly { id: string; reason: string }[];
        };
        expect(parsedRes.convergence_downgrades).toEqual([
          { id: "F2", reason: "promoted_non_blocker" },
          { id: "F9", reason: "untouched_file" },
        ]);
      } finally {
        freezeStore.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
      rmSync(stateDir, { recursive: true, force: true });
    }
  });

  it("preserves block continuity and overruled rulings across origin/main merge, restores block on dispatch_failed, scopes post-PASS follow-ups incrementally, and honors renamed-branch lineage guard", async () => {
    const dir = cloneGitRepoTemplate(emptyRepoTpl, { prefix: "owlgate-multi-wt-" });
    const stateDir = mkdtempSync(join(tmpdir(), "owlgate-multi-wt-state-"));
    const dbPath = join(stateDir, "owlgate.v1.sqlite");

    try {
      writeFileSync(join(dir, "feature.ts"), "export const v = 1;\n", "utf8");
      writeFileSync(join(dir, "passed.ts"), "export const p = 1;\n", "utf8");
      writeFileSync(join(dir, "upstream.ts"), "export const up = 1;\n", "utf8");
      const base1 = commitAll(dir, "init");

      execFileSync("git", ["checkout", "-b", "matrix7095/fish-temp"], { cwd: dir, stdio: "ignore" });
      writeFileSync(join(dir, "feature.ts"), "export const v = 2;\n", "utf8");
      writeFileSync(join(dir, "passed.ts"), "export const p = 2;\n", "utf8");
      const feat1 = commitTracked(dir, "feat initial");

      const repoSlug = `local/${basename(dir)}`;
      const planFile = join(stateDir, "approved-plan.md");
      const planText = "# Plan\n## 1. Scope\nShip deterministic gate.\n", planHash = createHash("sha256").update(planText).digest("hex");
      writeFileSync(planFile, planText, "utf8");
      mkdirSync(join(stateDir, "cases", "plan-appr-wt", "round-1"), { recursive: true });
      writeFileSync(join(stateDir, "cases", "plan-appr-wt", "round-1", "plan-snapshot.md"), planText, "utf8");
      // Overruled findings are only carried for 14 days, so the seeded cases must stay recent.
      const isoMinutesAgo = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
      const seedStore = new SqliteV1Store(dbPath);
      try {
        seedStore.upsertCase({
          caseId: "plan-appr-wt",
          role: "oracle",
          kind: "plan",
          repo: repoSlug,
          branch: "matrix7095/fish-temp",
          worktreePath: dir,
          status: "approve",
          round: 1,
          baseSha: null,
          lastReviewedSha: base1,
          planPath: planFile,
          planHash,
          createdAt: isoMinutesAgo(60),
          updatedAt: isoMinutesAgo(59),
        });
        seedStore.upsertCase({
          caseId: "rev-old-ov",
          role: "reviewer",
          kind: "review",
          repo: repoSlug,
          branch: "matrix7095/fish-temp",
          worktreePath: dir,
          status: "pass",
          round: 1,
          baseSha: base1,
          lastReviewedSha: feat1,
          planPath: planFile,
          planHash,
          createdAt: isoMinutesAgo(58),
          updatedAt: isoMinutesAgo(57),
        });
        seedJudgedRound(seedStore, dir, "plan-appr-wt", { kind: "plan", result: "APPROVE", plan_hash: planHash, plan_max_rounds: 2 });
        seedJudgedRound(seedStore, dir, "rev-old-ov");
        seedStore.upsertFinding({
          caseId: "rev-old-ov",
          findingId: "F99",
          firstRound: 1,
          lastRound: 1,
          severity: "blocker",
          file: "feature.ts",
          line: 1,
          claim: "Style preference on feature constant",
          acceptanceCriteria: null,
          status: "overruled",
          dispute: "Intended behavior",
          rulingReason: "Not a bug",
        });
      } finally {
        seedStore.close();
      }

      let mode: "block_r1" | "dispatch_fail" | "pass_r2" | "followup_untouched_block" = "block_r1";
      const specs: string[] = [];
      const fakeOrca: Partial<OrcaPort> = {
        listInstalledAgents: async () => [{ id: "codex", name: "Codex" }],
        listModels: async () => [{ agent: "codex", model: "gpt-6.2-astra", family: "openai" }],
        listAgents: async () => [{ agent: "claude", model: "claude-opus-5-5", state: "working", paneKey: "p1" }],
        showTerminal: async () => ({ handle: "term_mw", status: "open", paneKey: "p1" }),
        closeTerminal: async (handle) => ({ ok: true, handle }),
        workerRead: async (req) => ({
          ok: true,
          dispatchId: req.dispatchId,
          outcome: "succeeded",
          workerState: "succeeded",
          attention: [],
        }),
        workerStart: async (req: OrcaWorkerStartRequest) => {
          const spec = readFileSync(req.specPath, "utf8");
          specs.push(spec);
          if (mode === "dispatch_fail") {
            return {
              ok: false,
              status: "failed",
              recoverableStartUnknown: false,
              notes: ["transient spawn error"],
              errorMessage: "transient spawn error",
            };
          }
          const conclusionPath = /conclusion_path:\s*`([^`]+)`/.exec(spec)![1]!;
          const curHead = requireHeadSha(dir);
          if (mode === "block_r1") {
            writeFileSync(
              conclusionPath,
              JSON.stringify({
                verdict: "BLOCK",
                head_sha: curHead,
                summary: "Fix feature.ts value",
                findings: [
                  {
                    id: "F1",
                    severity: "blocker",
                    file: "feature.ts",
                    line: 1,
                    claim: "Wrong value in feature.ts",
                    evidence: "Expected 3",
                    repro: null,
                    acceptance_criteria: "Set v = 3 in feature.ts.",
                    prior_id: null,
                  },
                ],
                resolved_prior_ids: [],
              }),
              "utf8",
            );
          } else if (mode === "pass_r2") {
            writeFileSync(
              conclusionPath,
              JSON.stringify({
                verdict: "PASS",
                head_sha: curHead,
                summary: "F1 resolved cleanly",
                findings: [],
                resolved_prior_ids: ["F1"],
              }),
              "utf8",
            );
          } else {
            writeFileSync(
              conclusionPath,
              JSON.stringify({
                verdict: "BLOCK",
                head_sha: curHead,
                summary: "Tried to block untouched passed.ts",
                findings: [
                  {
                    id: "F7",
                    severity: "blocker",
                    file: "passed.ts",
                    line: 1,
                    claim: "Late nitpick on untouched already-passed file",
                    evidence: "Not touched in follow-up commit",
                    repro: null,
                    acceptance_criteria: "Edit passed.ts.",
                    prior_id: null,
                  },
                ],
                resolved_prior_ids: [],
              }),
              "utf8",
            );
          }
          return {
            ok: true,
            status: "ready",
            recoverableStartUnknown: false,
            runId: "run_mw",
            taskId: `t_${specs.length}`,
            dispatchId: `d_${specs.length}`,
            terminal: "term_mw",
            notes: [],
          };
        },
      };

      const ctx = {
        cwd: dir,
        v1DbPath: dbPath,
        stateDir,
        pollIntervalMs: 1,
        orca: fakeOrca,
        env: { ...process.env, OWLGATE_ACTIVE: undefined, ORCA_TERMINAL_HANDLE: "term_author" },
      };

      execFileSync("git", ["branch", "-m", "matrix7095/fish-temp", "matrix7095/feat-deterministic"], { cwd: dir });
      writeFileSync(join(dir, "feature.ts"), "export const v = 20;\n", "utf8");
      commitTracked(dir, "update feature after branch rename");

      mode = "block_r1";
      const r1 = await runCli(["review", "--json"], ctx);
      expect(r1.exitCode).toBe(1);
      const caseId = String(r1.output.data?.["caseId"]);
      expect(specs[0]).toContain("Incremental Follow-Up Review");
      expect(specs[0]).toContain("review EVERY incremental hunk below in full");
      expect(specs[0]).toContain(`approved_plan_path: \`${join(stateDir, "cases", "plan-appr-wt", "round-1", "plan-snapshot.md")}\``);
      expect(specs[0]).toContain("Style preference on feature constant");

      execFileSync("git", ["checkout", "main"], { cwd: dir, stdio: "ignore" });
      writeFileSync(join(dir, "upstream.ts"), "export const up = 99;\n", "utf8");
      const base2 = commitTracked(dir, "other worktree PR");

      execFileSync("git", ["checkout", "matrix7095/feat-deterministic"], { cwd: dir, stdio: "ignore" });
      execFileSync("git", ["merge", "--no-edit", "main"], { cwd: dir, stdio: "ignore" });
      writeFileSync(join(dir, "feature.ts"), "export const v = 3;\n", "utf8");
      commitTracked(dir, "fix F1 after main merge");

      mode = "dispatch_fail";
      const r2Fail = await runCli(["review", "--json"], ctx);
      expect(r2Fail.exitCode).toBe(10);
      const midStore = new SqliteV1Store(dbPath);
      try {
        const restored = midStore.getCase(caseId);
        expect(restored?.status).toBe("block");
        expect(restored?.round).toBe(1);
        expect(restored?.baseSha).toBe(base1);
      } finally {
        midStore.close();
      }

      mode = "pass_r2";
      const r2 = await runCli(["review", "--json"], ctx);
      expect(r2.exitCode).toBe(0);
      expect(r2.output.data?.["caseId"]).toBe(caseId);
      expect(r2.output.data?.["round"]).toBe(2);
      const r2Spec = specs[specs.length - 1]!;
      expect(r2Spec).toContain("Re-Review Mode (Round 2 — Strict Checklist)");
      expect(r2Spec).toContain("`feature.ts`");
      expect(r2Spec).not.toContain("upstream.ts");
      expect(r2Spec).toContain("Style preference on feature constant");

      const afterR2Store = new SqliteV1Store(dbPath);
      try {
        expect(afterR2Store.getCase(caseId)?.baseSha).toBe(base2);
      } finally {
        afterR2Store.close();
      }

      writeFileSync(join(dir, "feature.ts"), "export const v = 4;\n", "utf8");
      commitTracked(dir, "follow-up tweak to feature.ts only");

      mode = "followup_untouched_block";
      const rFollow = await runCli(["review", "--json"], ctx);
      expect(rFollow.exitCode).toBe(0);
      expect(rFollow.output.data?.["verdict"]).toBe("PASS");
      expect(rFollow.output.data?.["scope"]).toMatchObject({ kind: "incremental", fileCount: 1 });
      const followSpec = specs[specs.length - 1]!;
      expect(followSpec).toContain("Incremental Follow-Up Review");
      expect(followSpec).toContain("review EVERY incremental hunk below in full");
      expect(followSpec).toContain("`feature.ts`");
      expect(followSpec).not.toContain("`passed.ts`");
      expect(followSpec).not.toContain("export const p = 2;");

      execFileSync("git", ["checkout", "-b", "matrix7095/new-sibling-branch", base2], { cwd: dir, stdio: "ignore" });
      writeFileSync(join(dir, "upstream.ts"), "export const up = 100;\n", "utf8");
      commitTracked(dir, "independent sibling branch");
      mode = "pass_r2";
      const rSib = await runCli(["review", "--json"], ctx);
      expect(rSib.exitCode).toBe(0);
      const sibSpec = specs[specs.length - 1]!;
      expect(sibSpec).not.toContain("Incremental Follow-Up Review");
      expect(sibSpec).not.toContain("Style preference on feature constant");
    } finally {
      rmSync(dir, { recursive: true, force: true });
      rmSync(stateDir, { recursive: true, force: true });
    }
  }, 60_000);

  it("allocates a fresh retryRequestId when retrying a restored blocked round after dispatch_failed or timeout with retry-request caching", async () => {
    for (const failMode of ["dispatch_failed", "timeout"] as const) {
      const dir = cloneGitRepoTemplate(retryBaseTpl, { prefix: `owlgate-retry-id-${failMode}-` });
      const stateDir = mkdtempSync(join(tmpdir(), `owlgate-retry-id-${failMode}-state-`));
      const dbPath = join(stateDir, "owlgate.v1.sqlite");

      try {
        const baseSha = retryBaseTpl.headSha!;

        execFileSync("git", ["checkout", "-b", `feat/retry-${failMode}`], { cwd: dir, stdio: "ignore" });
        writeFileSync(join(dir, "app.ts"), "export const v = 2;\n", "utf8");
        commitTracked(dir, "initial change");

        const cachedByRequestId = new Map<string, Awaited<ReturnType<NonNullable<OrcaPort["workerStart"]>>>>();
        const requestIds: string[] = [];
        const stoppedDispatches: string[] = [];
        let phase: "r1_block" | "r2_fail" | "r2_pass" = "r1_block";

        const fakeOrca: Partial<OrcaPort> = {
          listInstalledAgents: async () => [{ id: "codex", name: "Codex" }],
          listModels: async () => [{ agent: "codex", model: "gpt-6.2-astra", family: "openai" }],
          listAgents: async () => [{ agent: "claude", model: "claude-opus-5-5", state: "working", paneKey: "p1" }],
          showTerminal: async (handle) => ({ handle, status: "open", paneKey: "p1" }),
          closeTerminal: async (handle) => ({ ok: true, handle }),
          workerStop: async (req) => {
            stoppedDispatches.push(req.dispatchId);
            return { ok: true, dispatchId: req.dispatchId, processAction: "closed_agent_terminal" };
          },
          workerRead: async (req) => {
            if (req.dispatchId.startsWith("d_timeout_")) {
              return {
                ok: true,
                dispatchId: req.dispatchId,
                outcome: "running",
                workerState: "running",
                attention: [],
              };
            }
            return {
              ok: true,
              dispatchId: req.dispatchId,
              outcome: "succeeded",
              workerState: "succeeded",
              attention: [],
            };
          },
          workerStart: async (req: OrcaWorkerStartRequest) => {
            const reqKey = req.retryRequestId ?? "";
            expect(reqKey.length).toBeGreaterThan(0);
            requestIds.push(reqKey);
            const cached = cachedByRequestId.get(reqKey);
            if (cached) return cached;

            const spec = readFileSync(req.specPath, "utf8");
            const conclusionPath = /conclusion_path:\s*`([^`]+)`/.exec(spec)![1]!;
            const curHead = requireHeadSha(dir);

            let receipt: Awaited<ReturnType<NonNullable<OrcaPort["workerStart"]>>>;
            if (phase === "r1_block") {
              writeFileSync(
                conclusionPath,
                JSON.stringify({
                  verdict: "BLOCK",
                  head_sha: curHead,
                  summary: "Fix v to 3",
                  findings: [
                    {
                      id: "F1",
                      severity: "blocker",
                      file: "app.ts",
                      line: 1,
                      claim: "v must equal 3",
                      evidence: "Got 2",
                      repro: null,
                      acceptance_criteria: "Set v = 3 in app.ts.",
                      prior_id: null,
                    },
                  ],
                  resolved_prior_ids: [],
                }),
                "utf8",
              );
              receipt = {
                status: "ready",
                recoverableStartUnknown: false,
                runId: "run_retry_id",
                taskId: "t_r1",
                dispatchId: "d_r1",
                terminal: "term_r1",
                notes: [],
              };
            } else if (phase === "r2_fail" && failMode === "dispatch_failed") {
              receipt = {
                status: "failed",
                recoverableStartUnknown: false,
                notes: ["recorded startup failure"],
                errorMessage: "recorded startup failure",
              };
            } else if (phase === "r2_fail" && failMode === "timeout") {
              receipt = {
                status: "ready",
                recoverableStartUnknown: false,
                runId: "run_retry_id",
                taskId: "t_r2_timeout",
                dispatchId: "d_timeout_r2",
                terminal: "term_r1",
                notes: [],
              };
            } else {
              writeFileSync(
                conclusionPath,
                JSON.stringify({
                  verdict: "PASS",
                  head_sha: curHead,
                  summary: "F1 resolved cleanly",
                  findings: [],
                  resolved_prior_ids: ["F1"],
                }),
                "utf8",
              );
              receipt = {
                status: "ready",
                recoverableStartUnknown: false,
                runId: "run_retry_id",
                taskId: "t_r2_ok",
                dispatchId: "d_r2_ok",
                terminal: "term_r1",
                notes: [],
              };
            }
            cachedByRequestId.set(reqKey, receipt);
            return receipt;
          },
        };

        const ctx = {
          cwd: dir,
          v1DbPath: dbPath,
          stateDir,
          pollIntervalMs: 1,
          orca: fakeOrca,
          env: { ...process.env, OWLGATE_ACTIVE: undefined, ORCA_TERMINAL_HANDLE: "term_author" },
        };

        const r1 = await runCli(["review", "--json"], ctx);
        expect(r1.exitCode).toBe(1);
        const caseId = String(r1.output.data?.["caseId"]);

        writeFileSync(join(dir, "app.ts"), "export const v = 3;\n", "utf8");
        commitTracked(dir, "fix F1");

        phase = "r2_fail";
        // The budget starts before the worker does. 30 ms was sometimes used up before the start on a busy runner,
        // and then no reviewer existed to stop. 3 s still times out, because the fake reviewer never finishes.
        const r2FailArgs =
          failMode === "timeout" ? ["review", "--timeout", "0.05", "--json"] : ["review", "--json"];
        const r2Fail = await runCli(r2FailArgs, ctx);
        expect(r2Fail.exitCode).toBe(10);
        expect(r2Fail.output.error?.code).toBe(failMode === "timeout" ? "REVIEW_TIMEOUT" : "ORCA_DISPATCH_FAILED");
        if (failMode === "timeout") {
          expect(stoppedDispatches).toEqual(["d_timeout_r2"]);
        }

        const midStore = new SqliteV1Store(dbPath);
        try {
          const restored = midStore.getCase(caseId);
          expect(restored?.status).toBe("block");
          expect(restored?.round).toBe(1);
          expect(restored?.baseSha).toBe(baseSha);
          expect(midStore.listFindings(caseId, "open").map((f) => f.findingId)).toEqual(["F1"]);
        } finally {
          midStore.close();
        }

        phase = "r2_pass";
        const r2Ok = await runCli(["review", "--json"], ctx);
        expect(r2Ok.exitCode).toBe(0);
        expect(r2Ok.output.data?.["caseId"]).toBe(caseId);
        expect(r2Ok.output.data?.["round"]).toBe(2);
        expect(r2Ok.output.data?.["verdict"]).toBe("PASS");
        expect(requestIds.length).toBe(3);
        expect(new Set(requestIds).size).toBe(3);
      } finally {
        rmSync(dir, { recursive: true, force: true });
        rmSync(stateDir, { recursive: true, force: true });
      }
    }
  }, 60_000);

  it("releases prior dispatches on PASS across terminals and policy-skip after BLOCK, and derives stateDir from v1DbPath", async () => {
    const dir = cloneGitRepoTemplate(retryBaseTpl, { prefix: "owlgate-multi-release-" });
    const dbDir = mkdtempSync(join(tmpdir(), "owlgate-multi-release-db-"));
    const dbSubDir = join(dbDir, "custom-db");
    const dbPath = join(dbSubDir, "owlgate.v1.sqlite");
    try {
      execFileSync("git", ["checkout", "-b", "feat/multi-release"], { cwd: dir, stdio: "pipe" });
      writeFileSync(join(dir, "app.ts"), "export const v = 2;\n", "utf8");
      commitTracked(dir, "block r1");

      let verdict: "BLOCK" | "PASS" = "BLOCK";
      let releaseAlwaysRetain = true;
      let startSeq = 0;
      const released: string[] = [];

      const fakeOrca: Partial<OrcaPort> = {
        listInstalledAgents: async () => [
          { id: "codex", name: "Codex" },
          { id: "claude", name: "Claude" },
        ],
        listAgents: async () => [{ agent: "claude", state: "idle" }],
        listModels: async (agent) =>
          agent === "codex"
            ? [{ agent: "codex", model: "gpt-6.2-astra", family: "openai" }]
            : [{ agent: "claude", model: "claude-opus-5-5", family: "claude" }],
        showTerminal: async (handle) => ({ handle, status: "closed" }),
        closeTerminal: async (handle) => ({ ok: true, handle }),
        workerRelease: async (req) => {
          released.push(req.dispatchId);
          return { ok: true, dispatchId: req.dispatchId, state: releaseAlwaysRetain ? "retained" : "released" };
        },
        workerStart: async (req) => {
          startSeq += 1;
          const curHead = execFileSync("git", ["rev-parse", "HEAD"], { cwd: dir, encoding: "utf8" }).trim();
          writeFileSync(extractConclusionPath(req.specPath), JSON.stringify(makeConclusion(verdict, curHead)), "utf8");
          return {
            status: "ready", recoverableStartUnknown: false, runId: req.runId ?? "run_mr",
            taskId: `t_${startSeq}`, dispatchId: `ctx_${startSeq}`, terminal: `term_${startSeq}`, notes: [],
          };
        },
        workerRead: async (req) => ({
          ok: true, dispatchId: req.dispatchId, workerState: "succeeded", dispatchState: "completed", outcome: "succeeded", attention: [],
        }),
      };

      const ctx = {
        cwd: dir, v1DbPath: dbPath, pollIntervalMs: 1, orca: fakeOrca as OrcaPort,
        env: { ...process.env, HOME: dbDir, XDG_CONFIG_HOME: dbDir, XDG_STATE_HOME: dbDir, OWLGATE_STATE_DIR: undefined, OWLGATE_V1_DB_PATH: undefined },
      };
      const r1 = await runCli(["review", "--json"], ctx);
      expect(r1.exitCode).toBe(1);
      expect(existsSync(join(dbSubDir, "cases"))).toBe(true);
      expect(existsSync(join(dbDir, "owlgate", "cases"))).toBe(false);

      writeFileSync(join(dir, "app.ts"), "export const v = 3;\n", "utf8");
      commitTracked(dir, "fix r2");
      verdict = "PASS";
      releaseAlwaysRetain = false;
      released.length = 0;
      const r2 = await runCli(["review", "--json"], ctx);
      expect(r2.exitCode).toBe(0);
      expect(released).toEqual(["ctx_1", "ctx_2"]);

      execFileSync("git", ["checkout", "-b", "feat/docs-after-block", "main"], { cwd: dir, stdio: "pipe" });
      writeFileSync(join(dir, "app.ts"), "export const v = 9;\n", "utf8");
      commitTracked(dir, "code block");
      verdict = "BLOCK";
      releaseAlwaysRetain = true;
      const r3 = await runCli(["review", "--json"], ctx);
      expect(r3.exitCode).toBe(1);

      writeFileSync(join(dir, "app.ts"), "export const v = 1;\n", "utf8");
      writeFileSync(join(dir, "README.md"), "# docs only\n", "utf8");
      execFileSync("git", ["add", "app.ts", "README.md"], { cwd: dir, stdio: "pipe" });
      execFileSync("git", ["commit", "-m", "docs only"], { cwd: dir, stdio: "pipe" });
      releaseAlwaysRetain = false;
      released.length = 0;
      const skipped = await runCli(["review", "--json"], ctx);
      expect(skipped.exitCode).toBe(0);
      expect(skipped.output.data?.["status"]).toBe("skipped");
      expect(released).toEqual(["ctx_3"]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
      rmSync(dbDir, { recursive: true, force: true });
    }
  });
});
