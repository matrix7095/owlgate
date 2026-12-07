import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  buildPrioritizedReviewDiff,
  listBaseLinguistGeneratedPaths,
  readCommitIntentSummary,
  runGit,
} from "../../src/adapters/git/index.js";
import { compileOutputRegex } from "../../src/adapters/sandbox/index.js";
import { SqliteLedger } from "../../src/adapters/sqlite/ledger.js";
import { reconcilePriorFindings } from "../../src/apps/cli/commands/submit.js";
import { analyzeInsights } from "../../src/kernel/analytics.js";
import { detectRepeatedBlockers, evaluateSettlement } from "../../src/kernel/settle.js";
import { runCliForTests } from "../helpers/run-cli-for-tests.js";
import { makeApprovedVerdict, makeQuad, makeRun } from "../invariants/_helpers.js";

const tempDirs: string[] = [];
function mkTemp(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function initGitRepo(): { repo: string; commit: (msg: string) => string } {
  const repo = mkTemp("owlgate-review-eff-");
  runGit(repo, ["init", "-b", "main"]);
  runGit(repo, ["config", "user.email", "test@example.com"]);
  runGit(repo, ["config", "user.name", "Test User"]);
  const commit = (msg: string): string => {
    runGit(repo, ["add", "-A"]);
    runGit(repo, ["commit", "-m", msg]);
    return runGit(repo, ["rev-parse", "HEAD"]);
  };
  return { repo, commit };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("Wave 1 review efficiency and convergence hardening", () => {
  it("excludes base linguist-generated bundles and prioritizes .gitattributes and source ahead of tests and docs", () => {
    const { repo, commit } = initGitRepo();
    mkdirSync(join(repo, "bin"), { recursive: true });
    mkdirSync(join(repo, "src"), { recursive: true });
    mkdirSync(join(repo, "tests"), { recursive: true });
    writeFileSync(join(repo, ".gitattributes"), "bin/owlgate.bundle.mjs linguist-generated=true\n");
    writeFileSync(join(repo, "bin", "owlgate.bundle.mjs"), "console.log('v1');\n");
    writeFileSync(join(repo, "src", "core.ts"), "export const v = 1;\n");
    writeFileSync(join(repo, "tests", "core.test.ts"), "expect(1).toBe(1);\n");
    writeFileSync(join(repo, "README.md"), "# Doc v1\n");
    const baseSha = commit("chore: base");

    writeFileSync(join(repo, "bin", "owlgate.bundle.mjs"), `// ${"x".repeat(40_000)}\n`);
    writeFileSync(join(repo, "src", "core.ts"), "export const v = 2;\n");
    writeFileSync(join(repo, "tests", "core.test.ts"), "expect(2).toBe(2);\n");
    writeFileSync(join(repo, "README.md"), "# Doc v2\n");
    const headSha = commit("feat: update core logic\n\nKeep bundle generated.");

    const generated = listBaseLinguistGeneratedPaths(repo, baseSha, [
      "bin/owlgate.bundle.mjs",
      "src/core.ts",
    ]);
    expect(generated.has("bin/owlgate.bundle.mjs")).toBe(true);
    expect(generated.has("src/core.ts")).toBe(false);

    const packed = buildPrioritizedReviewDiff({
      repoRoot: repo,
      baseSha,
      fromSha: baseSha,
      toSha: headSha,
      maxChars: 16_000,
    });
    expect(packed.excludedGenerated).toEqual(["bin/owlgate.bundle.mjs"]);
    expect(packed.gitattributesChanged).toBe(false);
    expect(packed.truncated).toBe(false);
    expect(packed.content).toContain("Excluded 1 linguist-generated file(s)");
    expect(packed.content).not.toContain("x".repeat(200));

    const srcIdx = packed.content.indexOf("diff --git a/src/core.ts");
    const testIdx = packed.content.indexOf("diff --git a/tests/core.test.ts");
    const docIdx = packed.content.indexOf("diff --git a/README.md");
    expect(srcIdx).toBeGreaterThan(-1);
    expect(testIdx).toBeGreaterThan(srcIdx);
    expect(docIdx).toBeGreaterThan(testIdx);

    const intent = readCommitIntentSummary(repo, baseSha, headSha);
    expect(intent).toContain("feat: update core logic");
    expect(intent).toContain("Keep bundle generated.");
  });

  it("ignores author edits to .gitattributes in head and always puts .gitattributes first (Oracle F1)", () => {
    const { repo, commit } = initGitRepo();
    mkdirSync(join(repo, "src"), { recursive: true });
    writeFileSync(join(repo, ".gitattributes"), "* text=auto eol=lf\n");
    writeFileSync(join(repo, "src", "auth.ts"), "export const allow = false;\n");
    const baseSha = commit("chore: base");

    // Malicious/accidental PR tries to mark src/** as linguist-generated in head,
    // AND repo-local .git/info/attributes marks src/auth.ts as linguist-generated (F8).
    writeFileSync(join(repo, ".git", "info", "attributes"), "src/auth.ts linguist-generated=true\n");
    writeFileSync(join(repo, ".gitattributes"), "* text=auto eol=lf\nsrc/** linguist-generated=true\n");
    writeFileSync(join(repo, "src", "auth.ts"), "export const allow = true;\n");
    const headSha = commit("feat: attempt to hide auth.ts");

    const packed = buildPrioritizedReviewDiff({
      repoRoot: repo,
      baseSha,
      fromSha: baseSha,
      toSha: headSha,
      maxChars: 16_000,
    });
    expect(packed.excludedGenerated).toEqual([]);
    expect(packed.gitattributesChanged).toBe(true);
    expect(packed.content).toContain("resolved strictly from trusted base");
    const attrIdx = packed.content.indexOf("diff --git a/.gitattributes");
    const authIdx = packed.content.indexOf("diff --git a/src/auth.ts");
    expect(attrIdx).toBeGreaterThan(-1);
    expect(authIdx).toBeGreaterThan(attrIdx);
  });

  it("closes NOT_ADDRESSED bypass when prior repro is verified fixed, while escalating inconclusive prior repros (Oracle F2)", () => {
    const baseInput = {
      run: makeRun(),
      lockedQuad: makeQuad(),
      currentQuad: makeQuad(),
      settleToken: "lease-token-1",
      reviewerSessionId: "rev-1",
      maxWaiveFollowUps: 3,
      minSafetyProofLevel: 1 as const,
      empiricalChecks: new Map(),
      owlgateActiveEnv: false,
    };

    // 1. Kernel proved prior F2 repro fixed; reviewer re-files F2 as P1 static trace + NOT_ADDRESSED -> must NOT block.
    const fixedPriorStatic = makeApprovedVerdict({
      decision: "REJECTED",
      review_scope: "delta",
      findings: [
        {
          id: "F2",
          severity: "P1",
          category: "ssh",
          title: "speculative follow-on edge",
          proof_type: "file_line_trace",
          trace: ["src/orca-env.ts:487"],
        },
      ],
      prior_finding_statuses: [{ id: "F2", status: "NOT_ADDRESSED", note: "synthetic follow-on" }],
    });
    const resFixed = evaluateSettlement({
      ...baseInput,
      expectedNonce: fixedPriorStatic.nonce,
      verdict: fixedPriorStatic,
      verifiedPriorReproIds: ["F2"],
    });
    expect(resFixed.effectiveDecision).toBe("APPROVED");
    expect(resFixed.code).toBe("REJECTED_RECLASSIFIED_APPROVED");
    expect(resFixed.blockingFindingIds).toEqual([]);
    expect(resFixed.downgradedFollowUpIds).toEqual(["F2"]);

    // 2. Kernel proved prior F2 repro fixed, but reviewer provides a NEW reproduced repro for F2 -> must still block.
    const fixedPriorNewRepro = makeApprovedVerdict({
      decision: "REJECTED",
      review_scope: "delta",
      findings: [
        {
          id: "F2",
          severity: "P1",
          category: "ssh",
          title: "new reproduced case",
          proof_type: "command_output",
          repro: { cmd: "false", expect: { exit: 1 } },
        },
      ],
      prior_finding_statuses: [{ id: "F2", status: "NOT_ADDRESSED", note: "new repro fails" }],
    });
    const resNewRepro = evaluateSettlement({
      ...baseInput,
      expectedNonce: fixedPriorNewRepro.nonce,
      verdict: fixedPriorNewRepro,
      verifiedPriorReproIds: ["F2"],
      empiricalChecks: new Map([
        ["F2", { findingId: "F2", headRun1: "reproduced", headRun2: "reproduced", baseRun: "not_reproduced", diffAddsCallToFaultyCode: false }],
      ]),
    });
    expect(resNewRepro.effectiveDecision).toBe("REJECTED");
    expect(resNewRepro.blockingFindingIds).toEqual(["F2"]);

    // 3. Oracle F2: prior F1 repro was inconclusive (timeout/env error); reviewer re-files F1 as downgraded P1 static + NOT_ADDRESSED -> must ESCALATE, never APPROVE.
    const resInconcNotAddr = evaluateSettlement({
      ...baseInput,
      expectedNonce: fixedPriorStatic.nonce,
      verdict: fixedPriorStatic,
      inconclusivePriorReproIds: ["F2"],
    });
    expect(resInconcNotAddr.effectiveDecision).toBe("ESCALATE_HUMAN");
    expect(resInconcNotAddr.canIssueAttestation).toBe(false);
    expect(resInconcNotAddr.inconclusiveIds).toEqual(["F2"]);
    expect(resInconcNotAddr.downgradedFollowUpIds).toEqual([]);

    // 4. Oracle P2 F1: prior F1 repro was inconclusive; reviewer marks F1 ADDRESSED and emits only a downgraded P1 static F3 -> must still ESCALATE.
    const inconcAddressedVerdict = makeApprovedVerdict({
      decision: "REJECTED",
      review_scope: "delta",
      findings: [
        {
          id: "F3",
          severity: "P1",
          category: "bug",
          title: "minor static trace",
          proof_type: "file_line_trace",
          trace: ["src/a.ts:10"],
        },
      ],
      prior_finding_statuses: [{ id: "F1", status: "ADDRESSED", note: "looks fixed" }],
    });
    const resInconcAddressed = evaluateSettlement({
      ...baseInput,
      expectedNonce: inconcAddressedVerdict.nonce,
      verdict: inconcAddressedVerdict,
      inconclusivePriorReproIds: ["F1"],
    });
    expect(resInconcAddressed.effectiveDecision).toBe("ESCALATE_HUMAN");
    expect(resInconcAddressed.canIssueAttestation).toBe(false);
    expect(resInconcAddressed.inconclusiveIds).toEqual(["F1"]);

    // 5. Oracle P2 F1: prior F1 repro was inconclusive; reviewer says APPROVED -> must ESCALATE instead of attesting.
    const approvedDespiteInconc = makeApprovedVerdict({
      decision: "APPROVED",
      review_scope: "delta",
      findings: [],
      prior_finding_statuses: [{ id: "F1", status: "ADDRESSED" }],
    });
    const resApprovedInconc = evaluateSettlement({
      ...baseInput,
      expectedNonce: approvedDespiteInconc.nonce,
      verdict: approvedDespiteInconc,
      inconclusivePriorReproIds: ["F1"],
    });
    expect(resApprovedInconc.ok).toBe(true);
    expect(resApprovedInconc.code).toBe("PRIOR_REPRO_INCONCLUSIVE_ESCALATED");
    expect(resApprovedInconc.effectiveDecision).toBe("ESCALATE_HUMAN");
    expect(resApprovedInconc.canIssueAttestation).toBe(false);

    // 6. Unverified prior blocker (no repro fixed/inconclusive) + downgraded P1 static + NOT_ADDRESSED -> stays blocking with no contradictory overlap.
    const resNoReproPrior = evaluateSettlement({
      ...baseInput,
      expectedNonce: fixedPriorStatic.nonce,
      verdict: fixedPriorStatic,
    });
    expect(resNoReproPrior.effectiveDecision).toBe("REJECTED");
    expect(resNoReproPrior.blockingFindingIds).toEqual(["F2"]);
    expect(resNoReproPrior.downgradedFollowUpIds).toEqual([]);

    expect(detectRepeatedBlockers(["F1", "F2"], ["F2", "F3", "F2"])).toEqual(["F2"]);
    expect(detectRepeatedBlockers(["F1"], ["F2"])).toEqual([]);

    // F2: status-only carry-overs preserve earlier repro, but a newer P0 trace under the same ID drops the stale repro.
    const r1WithRepro = makeApprovedVerdict({
      decision: "REJECTED",
      findings: [
        {
          id: "F1",
          severity: "P1",
          category: "bug",
          title: "initial empirical bug",
          proof_type: "command_output",
          repro: { cmd: "true", expect: { exit: 1 } },
        },
      ],
    });
    const statusOnlyCarryOver = makeApprovedVerdict({
      decision: "REJECTED",
      findings: [],
      prior_finding_statuses: [{ id: "F1", status: "NOT_ADDRESSED" }],
    });
    expect(reconcilePriorFindings([r1WithRepro, statusOnlyCarryOver]).get("F1")?.repro?.cmd).toBe("true");

    const r2NewP0Trace = makeApprovedVerdict({
      decision: "REJECTED",
      findings: [
        {
          id: "F1",
          severity: "P0",
          category: "security",
          title: "newer P0 static trace",
          proof_type: "file_line_trace",
          trace: ["src/auth.ts:10"],
          risk_flags: ["security"],
        },
      ],
    });
    const reconciledAfterP0 = reconcilePriorFindings([r1WithRepro, r2NewP0Trace, statusOnlyCarryOver]);
    expect(reconciledAfterP0.get("F1")?.severity).toBe("P0");
    expect(reconciledAfterP0.get("F1")?.repro).toBeUndefined();
  });

  it("normalizes PCRE inline regex flags in sandbox matcher without silently accepting unknown flags", () => {
    expect(compileOutputRegex("(?m)^draft$").test("line1\ndraft\nline2")).toBe(true);
    expect(compileOutputRegex("(?im)^DRAFT$").test("line1\ndraft\nline2")).toBe(true);
    expect(compileOutputRegex("(?s)alpha.*omega").test("alpha\nomega")).toBe(true);
    expect(compileOutputRegex("(?m)(?i)^ok$").test("x\nOK\ny")).toBe(true);
    expect(compileOutputRegex("(?:draft|final)").test("draft")).toBe(true);
    expect(() => compileOutputRegex("(?m)")).toThrow(/inline flags/i);
    expect(() => compileOutputRegex("(?x)draft")).toThrow();
  });

  it("resets branch rejection history after an APPROVED round and aggregates findingCategories in analyzeInsights", () => {
    const dir = mkTemp("owlgate-ledger-reset-");
    const ledger = new SqliteLedger(join(dir, "ledger.sqlite"));
    try {
      const base = "a".repeat(40);
      const recordRound = (runId: string, round: number, decision: "REJECTED" | "APPROVED", blockingIds: string[]) => {
        ledger.appendEvent({
          run_id: runId,
          at: `2026-12-07T00:0${round}:00.000Z`,
          phase: "running",
          kind: "run_created",
          decision: "",
          reason: "release-qa",
          evidence_ref: "",
          result: "dispatched",
          rollback_plan: "",
          payload: { repo: "o/r", branch: "feat", base_sha: base, head_sha: `${round}`.repeat(40), gate: "release-qa", round },
        });
        ledger.appendEvent({
          run_id: runId,
          at: `2026-12-07T00:0${round}:30.000Z`,
          phase: "completed",
          kind: "settled",
          decision,
          reason: decision,
          evidence_ref: "",
          result: decision === "APPROVED" ? "SETTLED_APPROVED" : "SETTLED_REJECTED",
          rollback_plan: "",
          payload: {
            repo: "o/r",
            gate: "release-qa",
            decision,
            blockingCount: blockingIds.length,
            blockingFindingIds: blockingIds,
            ...(blockingIds.length > 0
              ? { findingCategories: blockingIds.map((id) => ({ id, category: "security", file: "src/a.ts" })) }
              : {}),
          },
        });
      };

      recordRound("qa-r1", 1, "REJECTED", ["F1"]);
      expect(ledger.listBranchReleaseQaHistory("o/r", "feat", base).latestRejectedBlockingIds).toEqual(["F1"]);

      recordRound("qa-r2", 2, "APPROVED", []);
      const afterApprove = ledger.listBranchReleaseQaHistory("o/r", "feat", base);
      expect(afterApprove.rejectedRuns).toEqual([]);
      expect(afterApprove.latestRejectedRun).toBeNull();
      expect(afterApprove.latestRejectedBlockingIds).toEqual([]);

      recordRound("qa-r3", 3, "REJECTED", ["F9"]);
      const afterNewReject = ledger.listBranchReleaseQaHistory("o/r", "feat", base);
      expect(afterNewReject.rejectedRuns.map((r) => r.run_id)).toEqual(["qa-r3"]);
      expect(afterNewReject.latestRejectedBlockingIds).toEqual(["F9"]);

      // F3: a WAIVE_AND_MERGE arbitration run linked by disputed_run_id must also clear the disputed QA rejection.
      ledger.appendEvent({
        run_id: "arb-r3",
        at: "2026-12-07T00:04:00.000Z",
        phase: "running",
        kind: "run_created",
        decision: "",
        reason: "arbitration",
        evidence_ref: "",
        result: "dispatched",
        rollback_plan: "",
        payload: { repo: "o/r", branch: "feat", base_sha: base, head_sha: "3".repeat(40), gate: "arbitration", round: 1, disputed_run_id: "qa-r3" },
      });
      ledger.appendEvent({
        run_id: "arb-r3",
        at: "2026-12-07T00:04:10.000Z",
        phase: "completed",
        kind: "settled",
        decision: "WAIVE_AND_MERGE",
        reason: "waived",
        evidence_ref: "",
        result: "SETTLED_WAIVE_AND_MERGE",
        rollback_plan: "",
        payload: { repo: "o/r", branch: "feat", base_sha: base, head_sha: "3".repeat(40), gate: "arbitration", disputed_run_id: "qa-r3", waived_finding_ids: ["F9"] },
      });
      const afterArbitrationWaive = ledger.listBranchReleaseQaHistory("o/r", "feat", base);
      expect(afterArbitrationWaive.rejectedRuns).toEqual([]);
      expect(afterArbitrationWaive.latestRejectedRun).toBeNull();
      expect(afterArbitrationWaive.latestRejectedBlockingIds).toEqual([]);

      const insights = analyzeInsights(ledger.listEvents());
      expect(insights.length).toBeGreaterThan(0);
      expect(insights[0]?.category).toBe("security");
      expect(insights[0]?.occurrences).toBe(2);
    } finally {
      ledger.close();
    }
  });

  it("returns structured blockingFindings, downgradedFindings, verdictPath, and repeatedBlockingIds on rejected submit", async () => {
    const { repo, commit } = initGitRepo();
    mkdirSync(join(repo, "src"), { recursive: true });
    writeFileSync(join(repo, "src", "app.ts"), "export const n = 1;\n");
    commit("chore: base");
    runGit(repo, ["checkout", "-b", "feat/brief"]);
    writeFileSync(join(repo, "src", "app.ts"), "export const n = 2;\n");
    const headSha = commit("feat: bump n");

    const stateDir = mkTemp("owlgate-submit-brief-");
    const prevState = process.env["OWLGATE_STATE_DIR"];
    const prevCfg = process.env["OWLGATE_CONFIG_DIR"];
    process.env["OWLGATE_STATE_DIR"] = stateDir;
    process.env["OWLGATE_CONFIG_DIR"] = stateDir;
    try {
      const vPath = join(stateDir, "v1.json");
      const { run_id: _dropRunId, nonce: _dropNonce, ...verdictFixture } = makeApprovedVerdict({
        head_sha: headSha,
        decision: "REJECTED",
        findings: [
          {
            id: "F1",
            severity: "P0",
            category: "security",
            title: "Auth guard missing",
            file: "src/app.ts",
            line: 1,
            proof_type: "file_line_trace",
            trace: ["src/app.ts:1"],
            risk_flags: ["security"],
            covers: "All unauthenticated calls to app.ts",
          },
          {
            id: "F2",
            severity: "P1",
            category: "cleanup",
            title: "Minor static note",
            file: "src/app.ts",
            line: 1,
            proof_type: "file_line_trace",
            trace: ["src/app.ts:1"],
          },
        ],
      });
      writeFileSync(vPath, JSON.stringify(verdictFixture));
      const ledgerPath = join(stateDir, "ledger.sqlite");
      const r1 = await runCliForTests(
        ["submit", "--verdict-file", vPath, "--reviewer-session", "rev-brief-1", "--no-push-tag"],
        { cwd: repo, ledgerPath, allowVerdictInjection: true },
      );
      expect(r1.exitCode, JSON.stringify(r1.output)).toBe(0);
      expect(r1.output.data?.["decision"]).toBe("REJECTED");
      expect(r1.output.data?.["verdictPath"]).toEqual(expect.stringContaining("final-verdict.json"));
      expect(r1.output.data?.["blockingFindings"]).toEqual([
        expect.objectContaining({
          id: "F1",
          severity: "P0",
          category: "security",
          title: "Auth guard missing",
          file: "src/app.ts",
          line: 1,
          covers: "All unauthenticated calls to app.ts",
        }),
      ]);
      expect(r1.output.data?.["downgradedFindings"]).toEqual([
        expect.objectContaining({ id: "F2", title: "Minor static note" }),
      ]);

      // Round 2 repeating F1 must surface repeatedBlockingIds and attack-the-premise warning.
      const r2 = await runCliForTests(
        ["submit", "--verdict-file", vPath, "--reviewer-session", "rev-brief-2", "--no-push-tag"],
        { cwd: repo, ledgerPath, allowVerdictInjection: true },
      );
      expect(r2.exitCode, JSON.stringify(r2.output)).toBe(0);
      expect(r2.output.data?.["repeatedBlockingIds"]).toEqual(["F1"]);
      expect(r2.output.warnings?.some((w) => w.includes("Repeated blocker(s)"))).toBe(true);

      // F1: EXTEND arbitration listing protected P0 F1 in waived_finding_ids must NOT let submit waive F1 in settlement.
      const r2RunId = String(r2.output.data?.["runId"]);
      const ledger = new SqliteLedger(ledgerPath);
      try {
        ledger.appendEvent({
          run_id: "arb-protect-f1",
          at: new Date().toISOString(),
          phase: "completed",
          kind: "settled",
          decision: "EXTEND",
          reason: "extend with invalid P0 waiver",
          evidence_ref: "",
          result: "SETTLED_EXTEND",
          rollback_plan: "",
          payload: {
            gate: "arbitration",
            disputed_run_id: r2RunId,
            waived_finding_ids: ["F1"],
          },
        });
      } finally {
        ledger.close();
      }
      const v3Path = join(stateDir, "v3.json");
      const { run_id: _d3r, nonce: _d3n, ...v3Fixture } = makeApprovedVerdict({
        head_sha: headSha,
        decision: "APPROVED",
        findings: [],
        prior_finding_statuses: [{ id: "F1", status: "NOT_ADDRESSED", note: "P0 still open" }],
      });
      writeFileSync(v3Path, JSON.stringify(v3Fixture));
      const r3 = await runCliForTests(
        ["submit", "--verdict-file", v3Path, "--reviewer-session", "rev-brief-3", "--no-push-tag"],
        { cwd: repo, ledgerPath, allowVerdictInjection: true },
      );
      expect(r3.exitCode).toBe(1);
      expect(r3.output.error?.code).toBe("APPROVED_WITH_OPEN_BLOCKERS");
    } finally {
      if (prevState === undefined) delete process.env["OWLGATE_STATE_DIR"];
      else process.env["OWLGATE_STATE_DIR"] = prevState;
      if (prevCfg === undefined) delete process.env["OWLGATE_CONFIG_DIR"];
      else process.env["OWLGATE_CONFIG_DIR"] = prevCfg;
    }
  });

  it("supports root [attr] macros (including forward refs and -macro), literal filenames, and bounded headers (F4/F5/F6/F7/F8)", () => {
    const { repo, commit } = initGitRepo();
    mkdirSync(join(repo, "sub"), { recursive: true });
    mkdirSync(join(repo, "generated"), { recursive: true });
    writeFileSync(
      join(repo, ".gitattributes"),
      "*.ts linguist-generated\nmanual.ts handwritten\nunset-macro.js -handwritten\n[attr]handwritten -linguist-generated\n",
    );
    writeFileSync(join(repo, "sub", ".gitattributes"), "keep.ts handwritten\n");
    writeFileSync(join(repo, "manual.ts"), "export const m = 1;\n");
    writeFileSync(join(repo, "unset-macro.js"), "export const u = 1;\n");
    writeFileSync(join(repo, "sub", "keep.ts"), "export const k = 1;\n");
    writeFileSync(join(repo, "sub", "auto.ts"), "export const a = 1;\n");
    const baseSha = commit("chore: base with macro attributes");

    // F4 + F7: forward-referenced root macro and nested macro restore handwritten files; -macro must NOT invert to generated.
    writeFileSync(join(repo, "manual.ts"), "export const m = 2;\n");
    writeFileSync(join(repo, "unset-macro.js"), "export const u = 2;\n");
    writeFileSync(join(repo, "sub", "keep.ts"), "export const k = 2;\n");
    writeFileSync(join(repo, "sub", "auto.ts"), "export const a = 2;\n");
    // F5 + F8: test bracketed `[id].js` on all platforms and POSIX colon-magic `:(draft).js` only off Windows
    // (using .js so they are not excluded by `*.ts linguist-generated` and exercise --literal-pathspecs in git diff).
    if (process.platform !== "win32") {
      writeFileSync(join(repo, ":(draft).js"), "export const draft = true;\n");
    }
    writeFileSync(join(repo, "sub", "[id].js"), "export const route = 1;\n");
    // F6: many generated files must never cause content.length to exceed maxChars.
    for (let i = 0; i < 60; i++) {
      writeFileSync(join(repo, "generated", `Component${i}.ts`), `export const c${i} = ${i};\n`);
    }
    const headSha = commit("feat: macro, literal path, and many generated files");

    const genSet = listBaseLinguistGeneratedPaths(repo, baseSha, [
      "manual.ts",
      "unset-macro.js",
      "sub/keep.ts",
      "sub/auto.ts",
    ]);
    expect(genSet.has("manual.ts")).toBe(false);
    expect(genSet.has("unset-macro.js")).toBe(false);
    expect(genSet.has("sub/keep.ts")).toBe(false);
    expect(genSet.has("sub/auto.ts")).toBe(true);

    const packed = buildPrioritizedReviewDiff({
      repoRoot: repo,
      baseSha,
      fromSha: baseSha,
      toSha: headSha,
      maxChars: 2_000,
    });
    expect(packed.content.length).toBeLessThanOrEqual(2_000);
    expect(packed.truncated).toBe(true);
    expect(packed.content).toContain("manual.ts");
    expect(packed.content).toContain("sub/keep.ts");
    expect(packed.content).toContain("diff --git a/sub/[id].js");
    if (process.platform !== "win32") {
      expect(packed.content).toContain("diff --git a/:(draft).js");
    }
    expect(packed.content).toContain("(+");
  });

  it("ignores discarded or downgraded replacement findings in reconcilePriorFindings (F1)", () => {
    const r1ProtectedP0 = makeApprovedVerdict({
      decision: "REJECTED",
      findings: [
        {
          id: "F1",
          severity: "P0",
          category: "security",
          title: "Protected static P0",
          proof_type: "file_line_trace",
          trace: ["src/auth.ts:10"],
          risk_flags: ["security"],
        },
      ],
    });
    const r2DroppedRepro = makeApprovedVerdict({
      decision: "REJECTED",
      findings: [
        {
          id: "F1",
          severity: "P1",
          category: "bug",
          title: "Dropped replacement repro",
          proof_type: "command_output",
          repro: { cmd: "true", expect: { exit: 1 } },
        },
      ],
      prior_finding_statuses: [{ id: "F1", status: "NOT_ADDRESSED" }],
    });
    const afterDropped = reconcilePriorFindings([
      { verdict: r1ProtectedP0 },
      { verdict: r2DroppedRepro, droppedIds: new Set(["F1"]), blockingIds: new Set(["F1"]) },
    ]);
    expect(afterDropped.get("F1")?.severity).toBe("P0");
    expect(afterDropped.get("F1")?.risk_flags).toEqual(["security"]);
    expect(afterDropped.get("F1")?.repro).toBeUndefined();

    const r2DowngradedStatic = makeApprovedVerdict({
      decision: "REJECTED",
      findings: [
        {
          id: "F1",
          severity: "P1",
          category: "bug",
          title: "Downgraded non-risk trace",
          proof_type: "file_line_trace",
          trace: ["src/auth.ts:10"],
        },
      ],
      prior_finding_statuses: [{ id: "F1", status: "NOT_ADDRESSED" }],
    });
    const afterDowngraded = reconcilePriorFindings([
      { verdict: r1ProtectedP0 },
      { verdict: r2DowngradedStatic, blockingIds: new Set(["F1"]) },
    ]);
    expect(afterDowngraded.get("F1")?.severity).toBe("P0");
    expect(afterDowngraded.get("F1")?.risk_flags).toEqual(["security"]);
  });

  it("ignores sibling-checkout WAIVE_AND_MERGE arbitration when head_sha differs (F3)", () => {
    const dir = mkTemp("owlgate-arb-head-");
    const ledger = new SqliteLedger(join(dir, "ledger.sqlite"));
    try {
      const base = "a".repeat(40);
      const disputedHead = "b".repeat(40);
      const siblingHead = "c".repeat(40);
      ledger.appendEvent({
        run_id: "qa-orig",
        at: "2026-12-07T00:01:00Z",
        phase: "running",
        kind: "run_created",
        decision: "",
        reason: "release-qa",
        evidence_ref: "",
        result: "dispatched",
        rollback_plan: "",
        payload: { repo: "o/r", branch: "feat", base_sha: base, head_sha: disputedHead, gate: "release-qa", round: 1 },
      });
      ledger.appendEvent({
        run_id: "qa-orig",
        at: "2026-12-07T00:01:30Z",
        phase: "completed",
        kind: "settled",
        decision: "REJECTED",
        reason: "rejected",
        evidence_ref: "",
        result: "SETTLED_REJECTED",
        rollback_plan: "",
        payload: { repo: "o/r", gate: "release-qa", decision: "REJECTED", blockingFindingIds: ["F1"] },
      });
      ledger.appendEvent({
        run_id: "arb-sibling",
        at: "2026-12-07T00:02:00Z",
        phase: "completed",
        kind: "settled",
        decision: "WAIVE_AND_MERGE",
        reason: "waived sibling",
        evidence_ref: "",
        result: "SETTLED_WAIVE_AND_MERGE",
        rollback_plan: "",
        payload: { repo: "o/r", gate: "arbitration", disputed_run_id: "qa-orig", head_sha: siblingHead, waived_finding_ids: ["F1"] },
      });
      expect(ledger.listBranchReleaseQaHistory("o/r", "feat", base).latestRejectedRun?.run_id).toBe("qa-orig");
    } finally {
      ledger.close();
    }
  });
});
