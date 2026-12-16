import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createGitRepoTemplate } from "../helpers/git-template.js";
import { runGit } from "../../src/adapters/git/index.js";
import { SqliteV1Store } from "../../src/adapters/sqlite/store.js";
import { partitionReportAttention } from "../../src/apps/cli/commands/report-activity.js";
import { runCli } from "../../src/apps/cli/index.js";
import type { ForgePort } from "../../src/ports/forge.js";
import type { CaseRecord, RoundRecord } from "../../src/ports/store.js";
import type { OrcaPort } from "../../src/ports/orca.js";

function mkCase(overrides: Partial<CaseRecord> & Pick<CaseRecord, "caseId">): CaseRecord {
  return {
    role: "reviewer",
    kind: "review",
    repo: "org/repo",
    branch: "feat/retry",
    worktreePath: "/tmp/wt-a",
    status: "error",
    round: 1,
    baseSha: "base-1111111",
    lastReviewedSha: null,
    planPath: null,
    planHash: null,
    createdAt: "2026-12-16T01:00:00.000Z",
    updatedAt: "2026-12-16T01:01:00.000Z",
    ...overrides,
  };
}

function mkRound(overrides: Partial<RoundRecord> & Pick<RoundRecord, "caseId">): RoundRecord {
  return {
    round: 1,
    headSha: "head-aaaaaaa",
    trigger: "manual",
    ruleIndex: 2,
    reason: "Matched default rule #2",
    agent: "codex",
    model: "gpt-6.3-astra",
    effort: "high",
    family: "openai",
    orcaRunId: null,
    orcaTaskId: null,
    orcaDispatchId: null,
    terminalHandle: null,
    sessionId: null,
    result: null,
    startedAt: "2026-12-16T01:00:00.000Z",
    endedAt: "2026-12-16T01:01:00.000Z",
    cliVersion: "4.8.2",
    promptHash: null,
    ...overrides,
  };
}

describe("owlgate report superseded retry error partitioning", () => {
  it("moves strictly matched review and plan retry errors into supersededErrors while conserving error totals", () => {
    const revErr = mkCase({
      caseId: "rev-err-1",
      updatedAt: "2026-12-16T01:01:00.000Z",
    });
    const revPassEarly = mkCase({
      caseId: "rev-pass-1",
      status: "pass",
      lastReviewedSha: "head-aaaaaaa",
      createdAt: "2026-12-16T01:02:00.000Z",
      updatedAt: "2026-12-16T01:03:00.000Z",
    });
    const revPassLater = mkCase({
      caseId: "rev-pass-2",
      status: "pass",
      lastReviewedSha: "head-aaaaaaa",
      createdAt: "2026-12-16T01:05:00.000Z",
      updatedAt: "2026-12-16T01:06:00.000Z",
    });
    const planErr = mkCase({
      caseId: "plan-err-1",
      role: "oracle",
      kind: "plan",
      baseSha: null,
      planPath: "/tmp/plan.md",
      planHash: "hash-p1",
      createdAt: "2026-12-16T02:00:00.000Z",
      updatedAt: "2026-12-16T02:01:00.000Z",
    });
    const planApprove = mkCase({
      caseId: "plan-ok-1",
      role: "oracle",
      kind: "plan",
      status: "approve",
      baseSha: null,
      lastReviewedSha: "head-bbbbbbb",
      planPath: "/tmp/plan.md",
      planHash: "hash-p1",
      createdAt: "2026-12-16T02:01:10.000Z",
      updatedAt: "2026-12-16T02:02:00.000Z",
    });
    const revUnrecovered = mkCase({
      caseId: "rev-err-open",
      branch: "feat/unrecovered",
      updatedAt: "2026-12-16T03:01:00.000Z",
    });

    const rounds = new Map<string, RoundRecord>([
      ["rev-err-1", mkRound({ caseId: "rev-err-1", headSha: "head-aaaaaaa", startedAt: "2026-12-16T01:00:00.000Z", endedAt: "2026-12-16T01:01:00.000Z" })],
      ["rev-pass-1", mkRound({ caseId: "rev-pass-1", headSha: "head-aaaaaaa", startedAt: "2026-12-16T01:02:00.000Z", endedAt: "2026-12-16T01:03:00.000Z", result: JSON.stringify({ verdict: "PASS", summary: "ok" }) })],
      ["rev-pass-2", mkRound({ caseId: "rev-pass-2", headSha: "head-aaaaaaa", startedAt: "2026-12-16T01:05:00.000Z", endedAt: "2026-12-16T01:06:00.000Z", result: JSON.stringify({ verdict: "PASS", summary: "ok 2" }) })],
      ["plan-err-1", mkRound({ caseId: "plan-err-1", headSha: "head-bbbbbbb", agent: "claude", model: "opus", startedAt: "2026-12-16T02:00:00.000Z", endedAt: "2026-12-16T02:01:00.000Z" })],
      ["plan-ok-1", mkRound({ caseId: "plan-ok-1", headSha: "head-bbbbbbb", agent: "claude", model: "opus", startedAt: "2026-12-16T02:01:10.000Z", endedAt: "2026-12-16T02:02:00.000Z", result: JSON.stringify({ kind: "plan", result: "APPROVE", plan_hash: "hash-p1" }) })],
      ["rev-err-open", mkRound({ caseId: "rev-err-open", headSha: "head-ccccccc", startedAt: "2026-12-16T03:00:00.000Z", endedAt: "2026-12-16T03:01:00.000Z" })],
    ]);

    const res = partitionReportAttention(
      [revErr, revPassEarly, revPassLater, planErr, planApprove, revUnrecovered],
      [],
      { rounds },
    );

    expect(res.attention.map((a) => a.caseId)).toEqual(["rev-err-open"]);
    expect(res.supersededErrors).toEqual([
      {
        caseId: "plan-err-1",
        kind: "plan",
        repo: "org/repo",
        branch: "feat/retry",
        supersededByCaseId: "plan-ok-1",
        supersededByRound: 1,
        supersededAt: "2026-12-16T02:02:00.000Z",
        next: "owlgate why plan-err-1",
      },
      {
        caseId: "rev-err-1",
        kind: "review",
        repo: "org/repo",
        branch: "feat/retry",
        supersededByCaseId: "rev-pass-1",
        supersededByRound: 1,
        supersededAt: "2026-12-16T01:03:00.000Z",
        next: "owlgate why rev-err-1",
      },
    ]);
    expect(res.errorSummary).toEqual({ total: 3, unresolved: 1, superseded: 2 });
    expect(res.errorSummary.total).toBe(res.errorSummary.unresolved + res.errorSummary.superseded);
  });

  it("keeps non-error actionable states, zero-round errors, and decide/arbitrate errors in attention", () => {
    const revHuman = mkCase({ caseId: "rev-hum", status: "human" });
    const revTampered = mkCase({ caseId: "rev-tamp", status: "tampered" });
    const revBlock = mkCase({ caseId: "rev-blk", status: "block" });
    const revZeroRound = mkCase({ caseId: "rev-zero", status: "error" });
    const decErr = mkCase({ caseId: "dec-err", role: "oracle", kind: "decide", status: "error" });
    const arbErr = mkCase({ caseId: "arb-err", role: "oracle", kind: "arbitrate", status: "error" });
    const revPass = mkCase({ caseId: "rev-pass", status: "pass", lastReviewedSha: "head-aaaaaaa", updatedAt: "2026-12-16T02:00:00.000Z" });

    const rounds = new Map<string, RoundRecord>([
      ["rev-hum", mkRound({ caseId: "rev-hum" })],
      ["rev-tamp", mkRound({ caseId: "rev-tamp" })],
      ["rev-blk", mkRound({ caseId: "rev-blk" })],
      ["dec-err", mkRound({ caseId: "dec-err", agent: "claude" })],
      ["arb-err", mkRound({ caseId: "arb-err", agent: "claude" })],
      ["rev-pass", mkRound({ caseId: "rev-pass", startedAt: "2026-12-16T01:55:00.000Z", endedAt: "2026-12-16T02:00:00.000Z", result: JSON.stringify({ verdict: "PASS" }) })],
    ]);

    const res = partitionReportAttention(
      [revBlock, revZeroRound, decErr, arbErr, revTampered, revHuman, revPass],
      [{ caseId: "dec-pend", reviewStatus: "pending", repo: "org/repo", branch: "feat/retry" }],
      { rounds },
    );

    expect(res.supersededErrors).toEqual([]);
    expect(res.errorSummary).toEqual({ total: 3, unresolved: 3, superseded: 0 });
    expect(res.attention.map((a) => `${a.status}:${a.caseId}`)).toEqual([
      "human:rev-hum",
      "tampered:rev-tamp",
      "error:rev-zero",
      "error:dec-err",
      "error:arb-err",
      "block:rev-blk",
      "pending:dec-pend",
    ]);
  });

  it("deliberately excludes weak successes (skipped, policySkip, carried_forward, soft_landed, BLOCK, REVISE, missing agent)", () => {
    const revErr = mkCase({ caseId: "rev-err", updatedAt: "2026-12-16T01:01:00.000Z" });
    const planErr = mkCase({
      caseId: "plan-err",
      role: "oracle",
      kind: "plan",
      baseSha: null,
      planPath: "/tmp/p.md",
      planHash: "hp",
      updatedAt: "2026-12-16T01:01:00.000Z",
    });

    const weakCases: CaseRecord[] = [
      mkCase({ caseId: "rev-skip", status: "skipped", updatedAt: "2026-12-16T01:05:00.000Z" }),
      mkCase({ caseId: "rev-pol-skip", status: "pass", lastReviewedSha: "head-aaaaaaa", updatedAt: "2026-12-16T01:05:00.000Z" }),
      mkCase({ caseId: "rev-carry", status: "pass", lastReviewedSha: "head-aaaaaaa", updatedAt: "2026-12-16T01:05:00.000Z" }),
      mkCase({ caseId: "rev-block", status: "pass", lastReviewedSha: "head-aaaaaaa", updatedAt: "2026-12-16T01:05:00.000Z" }),
      mkCase({ caseId: "rev-no-agent", status: "pass", lastReviewedSha: "head-aaaaaaa", updatedAt: "2026-12-16T01:05:00.000Z" }),
      mkCase({ caseId: "plan-soft", role: "oracle", kind: "plan", status: "approve", baseSha: null, planPath: "/tmp/p.md", planHash: "hp", updatedAt: "2026-12-16T01:05:00.000Z" }),
      mkCase({ caseId: "plan-revise", role: "oracle", kind: "plan", status: "approve", baseSha: null, planPath: "/tmp/p.md", planHash: "hp", updatedAt: "2026-12-16T01:05:00.000Z" }),
    ];

    const rounds = new Map<string, RoundRecord>([
      ["rev-err", mkRound({ caseId: "rev-err" })],
      ["plan-err", mkRound({ caseId: "plan-err", agent: "claude" })],
      ["rev-skip", mkRound({ caseId: "rev-skip", startedAt: "2026-12-16T01:04:00.000Z", endedAt: "2026-12-16T01:05:00.000Z", result: JSON.stringify({ skipped: true }) })],
      ["rev-pol-skip", mkRound({ caseId: "rev-pol-skip", startedAt: "2026-12-16T01:04:00.000Z", endedAt: "2026-12-16T01:05:00.000Z", result: JSON.stringify({ verdict: "PASS", policySkip: true }) })],
      ["rev-carry", mkRound({ caseId: "rev-carry", startedAt: "2026-12-16T01:04:00.000Z", endedAt: "2026-12-16T01:05:00.000Z", result: JSON.stringify({ verdict: "PASS", carried_forward_from: "rev-old", carry_reason: "clean_sync" }) })],
      ["rev-block", mkRound({ caseId: "rev-block", startedAt: "2026-12-16T01:04:00.000Z", endedAt: "2026-12-16T01:05:00.000Z", result: JSON.stringify({ verdict: "BLOCK" }) })],
      ["rev-no-agent", mkRound({ caseId: "rev-no-agent", agent: null, startedAt: "2026-12-16T01:04:00.000Z", endedAt: "2026-12-16T01:05:00.000Z", result: JSON.stringify({ verdict: "PASS" }) })],
      ["plan-soft", mkRound({ caseId: "plan-soft", agent: "claude", startedAt: "2026-12-16T01:04:00.000Z", endedAt: "2026-12-16T01:05:00.000Z", result: JSON.stringify({ result: "REVISE", effective_result: "APPROVE", soft_landed: true, plan_hash: "hp" }) })],
      ["plan-revise", mkRound({ caseId: "plan-revise", agent: "claude", startedAt: "2026-12-16T01:04:00.000Z", endedAt: "2026-12-16T01:05:00.000Z", result: JSON.stringify({ result: "REVISE", plan_hash: "hp" }) })],
    ]);

    const res = partitionReportAttention([revErr, planErr, ...weakCases], [], { rounds });
    expect(res.supersededErrors).toEqual([]);
    expect(res.attention.map((a) => a.caseId)).toEqual(["rev-err", "plan-err"]);
    expect(res.errorSummary).toEqual({ total: 2, unresolved: 2, superseded: 0 });
  });

  it("deliberately rejects partial snapshot or scope mismatches (headSha, baseSha, planPath, planHash, branch, worktree, repo)", () => {
    const revErr = mkCase({ caseId: "rev-err", updatedAt: "2026-12-16T01:01:00.000Z" });
    const planErr = mkCase({
      caseId: "plan-err",
      role: "oracle",
      kind: "plan",
      baseSha: null,
      planPath: "/tmp/plan-a.md",
      planHash: "hash-a",
      updatedAt: "2026-12-16T01:01:00.000Z",
    });
    const detachedErr = mkCase({ caseId: "rev-detached", branch: null, updatedAt: "2026-12-16T01:01:00.000Z" });

    const mismatched: CaseRecord[] = [
      mkCase({ caseId: "rev-diff-head", status: "pass", lastReviewedSha: "head-other", updatedAt: "2026-12-16T01:05:00.000Z" }),
      mkCase({ caseId: "rev-diff-base", status: "pass", baseSha: "base-other", lastReviewedSha: "head-aaaaaaa", updatedAt: "2026-12-16T01:05:00.000Z" }),
      mkCase({ caseId: "rev-diff-branch", status: "pass", branch: "feat/other", lastReviewedSha: "head-aaaaaaa", updatedAt: "2026-12-16T01:05:00.000Z" }),
      mkCase({ caseId: "rev-diff-wt", status: "pass", worktreePath: "/tmp/wt-b", lastReviewedSha: "head-aaaaaaa", updatedAt: "2026-12-16T01:05:00.000Z" }),
      mkCase({ caseId: "rev-diff-repo", status: "pass", repo: "org/other", lastReviewedSha: "head-aaaaaaa", updatedAt: "2026-12-16T01:05:00.000Z" }),
      mkCase({ caseId: "rev-detached-pass", status: "pass", branch: null, lastReviewedSha: "head-aaaaaaa", updatedAt: "2026-12-16T01:05:00.000Z" }),
      mkCase({ caseId: "plan-diff-hash", role: "oracle", kind: "plan", status: "approve", baseSha: null, planPath: "/tmp/plan-a.md", planHash: "hash-b", updatedAt: "2026-12-16T01:05:00.000Z" }),
      mkCase({ caseId: "plan-diff-path", role: "oracle", kind: "plan", status: "approve", baseSha: null, planPath: "/tmp/plan-b.md", planHash: "hash-a", updatedAt: "2026-12-16T01:05:00.000Z" }),
      mkCase({ caseId: "plan-diff-head", role: "oracle", kind: "plan", status: "approve", baseSha: null, planPath: "/tmp/plan-a.md", planHash: "hash-a", updatedAt: "2026-12-16T01:05:00.000Z" }),
    ];

    const rounds = new Map<string, RoundRecord>([
      ["rev-err", mkRound({ caseId: "rev-err" })],
      ["plan-err", mkRound({ caseId: "plan-err", agent: "claude" })],
      ["rev-detached", mkRound({ caseId: "rev-detached" })],
      ["rev-diff-head", mkRound({ caseId: "rev-diff-head", headSha: "head-other", startedAt: "2026-12-16T01:04:00.000Z", endedAt: "2026-12-16T01:05:00.000Z", result: JSON.stringify({ verdict: "PASS" }) })],
      ["rev-diff-base", mkRound({ caseId: "rev-diff-base", startedAt: "2026-12-16T01:04:00.000Z", endedAt: "2026-12-16T01:05:00.000Z", result: JSON.stringify({ verdict: "PASS" }) })],
      ["rev-diff-branch", mkRound({ caseId: "rev-diff-branch", startedAt: "2026-12-16T01:04:00.000Z", endedAt: "2026-12-16T01:05:00.000Z", result: JSON.stringify({ verdict: "PASS" }) })],
      ["rev-diff-wt", mkRound({ caseId: "rev-diff-wt", startedAt: "2026-12-16T01:04:00.000Z", endedAt: "2026-12-16T01:05:00.000Z", result: JSON.stringify({ verdict: "PASS" }) })],
      ["rev-diff-repo", mkRound({ caseId: "rev-diff-repo", startedAt: "2026-12-16T01:04:00.000Z", endedAt: "2026-12-16T01:05:00.000Z", result: JSON.stringify({ verdict: "PASS" }) })],
      ["rev-detached-pass", mkRound({ caseId: "rev-detached-pass", startedAt: "2026-12-16T01:04:00.000Z", endedAt: "2026-12-16T01:05:00.000Z", result: JSON.stringify({ verdict: "PASS" }) })],
      ["plan-diff-hash", mkRound({ caseId: "plan-diff-hash", agent: "claude", startedAt: "2026-12-16T01:04:00.000Z", endedAt: "2026-12-16T01:05:00.000Z", result: JSON.stringify({ result: "APPROVE", plan_hash: "hash-b" }) })],
      ["plan-diff-path", mkRound({ caseId: "plan-diff-path", agent: "claude", startedAt: "2026-12-16T01:04:00.000Z", endedAt: "2026-12-16T01:05:00.000Z", result: JSON.stringify({ result: "APPROVE", plan_hash: "hash-a" }) })],
      ["plan-diff-head", mkRound({ caseId: "plan-diff-head", headSha: "head-other", agent: "claude", startedAt: "2026-12-16T01:04:00.000Z", endedAt: "2026-12-16T01:05:00.000Z", result: JSON.stringify({ result: "APPROVE", plan_hash: "hash-a" }) })],
    ]);

    const res = partitionReportAttention([revErr, planErr, detachedErr, ...mismatched], [], { rounds });
    expect(res.supersededErrors).toEqual([]);
    expect(res.attention.map((a) => a.caseId)).toEqual(["rev-err", "plan-err", "rev-detached"]);
  });

  it("keeps detached-HEAD ('HEAD') and blank-branch review/plan errors in attention across partition and CLI reports", async () => {
    const revHeadErr = mkCase({ caseId: "rev-head-err", branch: "HEAD", updatedAt: "2026-12-16T01:01:00.000Z" });
    const revHeadPass = mkCase({ caseId: "rev-head-pass", branch: "HEAD", status: "pass", lastReviewedSha: "head-aaaaaaa", updatedAt: "2026-12-16T01:05:00.000Z" });
    const planHeadErr = mkCase({
      caseId: "plan-head-err", role: "oracle", kind: "plan", branch: "HEAD", baseSha: null,
      planPath: "/tmp/detached-plan.md", planHash: "hash-head", updatedAt: "2026-12-16T01:01:00.000Z",
    });
    const planHeadApprove = mkCase({
      caseId: "plan-head-ok", role: "oracle", kind: "plan", branch: "HEAD", status: "approve", baseSha: null,
      lastReviewedSha: "head-aaaaaaa", planPath: "/tmp/detached-plan.md", planHash: "hash-head", updatedAt: "2026-12-16T01:05:00.000Z",
    });

    const rounds = new Map<string, RoundRecord>([
      ["rev-head-err", mkRound({ caseId: "rev-head-err", startedAt: "2026-12-16T01:00:00.000Z", endedAt: "2026-12-16T01:01:00.000Z" })],
      ["rev-head-pass", mkRound({ caseId: "rev-head-pass", startedAt: "2026-12-16T01:02:00.000Z", endedAt: "2026-12-16T01:05:00.000Z", result: JSON.stringify({ verdict: "PASS", base_sha: "base-1111111" }) })],
      ["plan-head-err", mkRound({ caseId: "plan-head-err", agent: "claude", startedAt: "2026-12-16T01:00:00.000Z", endedAt: "2026-12-16T01:01:00.000Z" })],
      ["plan-head-ok", mkRound({ caseId: "plan-head-ok", agent: "claude", startedAt: "2026-12-16T01:02:00.000Z", endedAt: "2026-12-16T01:05:00.000Z", result: JSON.stringify({ kind: "plan", result: "APPROVE", plan_hash: "hash-head" }) })],
    ]);

    const direct = partitionReportAttention([revHeadErr, revHeadPass, planHeadErr, planHeadApprove], [], { rounds });
    expect(direct.attention.map((a) => a.caseId)).toEqual(["rev-head-err", "plan-head-err"]);
    expect(direct.supersededErrors).toEqual([]);
    expect(direct.errorSummary).toEqual({ total: 2, unresolved: 2, superseded: 0 });

    const blankRes = partitionReportAttention(
      [
        mkCase({ caseId: "rev-blank-err", branch: "   ", updatedAt: "2026-12-16T01:01:00.000Z" }),
        mkCase({ caseId: "rev-blank-pass", branch: "   ", status: "pass", lastReviewedSha: "head-aaaaaaa", updatedAt: "2026-12-16T01:05:00.000Z" }),
      ],
      [],
      {
        rounds: new Map([
          ["rev-blank-err", mkRound({ caseId: "rev-blank-err", startedAt: "2026-12-16T01:00:00.000Z", endedAt: "2026-12-16T01:01:00.000Z" })],
          ["rev-blank-pass", mkRound({ caseId: "rev-blank-pass", startedAt: "2026-12-16T01:02:00.000Z", endedAt: "2026-12-16T01:05:00.000Z", result: JSON.stringify({ verdict: "PASS" }) })],
        ]),
      },
    );
    expect(blankRes.attention.map((a) => a.caseId)).toEqual(["rev-blank-err"]);
    expect(blankRes.errorSummary).toEqual({ total: 1, unresolved: 1, superseded: 0 });

    const tpl = createGitRepoTemplate({ files: { "app.ts": "export const v = 1;\n" } });
    const stateDir = mkdtempSync(join(tmpdir(), "owlgate-detached-report-"));
    try {
      const repo = tpl.dir;
      runGit(repo, ["remote", "add", "origin", "https://github.com/org/repo.git"]);
      const dbPath = join(stateDir, "owlgate.v1.sqlite");
      const store = new SqliteV1Store(dbPath);
      try {
        for (const c of [revHeadErr, revHeadPass, planHeadErr, planHeadApprove]) {
          store.upsertCase({ ...c, worktreePath: repo });
          store.upsertRound(rounds.get(c.caseId)!);
        }
      } finally {
        store.close();
      }

      for (const flags of [["report", "--since", "2026-12-16T00:00:00.000Z"], ["report", "--project", "--since", "2026-12-16T00:00:00.000Z"]]) {
        const cliRes = await runCli(flags, { cwd: repo, v1DbPath: dbPath });
        expect(cliRes.exitCode).toBe(0);
        expect(cliRes.output.data?.["attention"]).toHaveLength(2);
        expect(cliRes.output.data?.["attention"]).toEqual(expect.arrayContaining([
          expect.objectContaining({ caseId: "rev-head-err", status: "error", branch: "HEAD" }),
          expect.objectContaining({ caseId: "plan-head-err", status: "error", branch: "HEAD" }),
        ]));
        expect(cliRes.output.data?.["supersededErrors"]).toEqual([]);
        expect(cliRes.output.data?.["errorSummary"]).toEqual({ total: 2, unresolved: 2, superseded: 0 });
        expect(cliRes.plainText ?? "").toContain("- Needs attention: 2");
        expect(cliRes.plainText ?? "").not.toContain("Superseded retry errors:");
      }
    } finally {
      tpl.cleanup();
      rmSync(stateDir, { recursive: true, force: true });
    }
  });

  it("enforces causal temporal ordering so errors after a pass or overlapping an earlier-started pass remain visible", () => {
    const errBefore = mkCase({ caseId: "rev-err-1", updatedAt: "2026-12-16T01:01:00.000Z" });
    const passMid = mkCase({ caseId: "rev-pass", status: "pass", lastReviewedSha: "head-aaaaaaa", updatedAt: "2026-12-16T01:05:00.000Z" });
    const errAfter = mkCase({ caseId: "rev-err-2", updatedAt: "2026-12-16T01:08:00.000Z" });
    const errStartedAfterPassStart = mkCase({ caseId: "rev-err-overlap", branch: "feat/overlap", updatedAt: "2026-12-16T01:03:00.000Z" });
    const passStartedEarlier = mkCase({ caseId: "rev-pass-earlier", branch: "feat/overlap", status: "pass", lastReviewedSha: "head-aaaaaaa", updatedAt: "2026-12-16T01:06:00.000Z" });

    const rounds = new Map<string, RoundRecord>([
      ["rev-err-1", mkRound({ caseId: "rev-err-1", startedAt: "2026-12-16T01:00:00.000Z", endedAt: "2026-12-16T01:01:00.000Z" })],
      ["rev-pass", mkRound({ caseId: "rev-pass", startedAt: "2026-12-16T01:02:00.000Z", endedAt: "2026-12-16T01:05:00.000Z", result: JSON.stringify({ verdict: "PASS" }) })],
      ["rev-err-2", mkRound({ caseId: "rev-err-2", startedAt: "2026-12-16T01:06:00.000Z", endedAt: "2026-12-16T01:08:00.000Z" })],
      ["rev-err-overlap", mkRound({ caseId: "rev-err-overlap", startedAt: "2026-12-16T01:02:00.000Z", endedAt: "2026-12-16T01:03:00.000Z" })],
      ["rev-pass-earlier", mkRound({ caseId: "rev-pass-earlier", startedAt: "2026-12-16T01:01:00.000Z", endedAt: "2026-12-16T01:06:00.000Z", result: JSON.stringify({ verdict: "PASS" }) })],
    ]);

    const res = partitionReportAttention([errBefore, passMid, errAfter, errStartedAfterPassStart, passStartedEarlier], [], { rounds });
    expect(res.supersededErrors.map((s) => s.caseId)).toEqual(["rev-err-1"]);
    expect(res.attention.map((a) => a.caseId)).toEqual(["rev-err-2", "rev-err-overlap"]);
    expect(res.errorSummary).toEqual({ total: 3, unresolved: 2, superseded: 1 });
  });

  it("ignores out-of-scope success rounds and cases whose later round moved out of pass/approve", () => {
    const revErr = mkCase({ caseId: "rev-err", updatedAt: "2026-12-16T01:01:00.000Z" });
    const revRegressedToBlock = mkCase({
      caseId: "rev-regressed",
      status: "block",
      round: 2,
      lastReviewedSha: "head-aaaaaaa",
      updatedAt: "2026-12-16T01:08:00.000Z",
    });

    const rounds = new Map<string, RoundRecord>([
      ["rev-err", mkRound({ caseId: "rev-err", startedAt: "2026-12-16T01:00:00.000Z", endedAt: "2026-12-16T01:01:00.000Z" })],
      ["rev-regressed", mkRound({ caseId: "rev-regressed", round: 2, startedAt: "2026-12-16T01:06:00.000Z", endedAt: "2026-12-16T01:08:00.000Z", result: JSON.stringify({ verdict: "BLOCK" }) })],
    ]);
    const successRounds = new Map<string, readonly RoundRecord[]>([
      ["rev-out-of-scope", [mkRound({ caseId: "rev-out-of-scope", startedAt: "2026-12-16T01:02:00.000Z", endedAt: "2026-12-16T01:03:00.000Z", result: JSON.stringify({ verdict: "PASS", base_sha: "base-1111111" }) })]],
      ["rev-regressed", [mkRound({ caseId: "rev-regressed", round: 1, startedAt: "2026-12-16T01:02:00.000Z", endedAt: "2026-12-16T01:03:00.000Z", result: JSON.stringify({ verdict: "PASS", base_sha: "base-1111111" }) })]],
    ]);

    const res = partitionReportAttention([revErr, revRegressedToBlock], [], { rounds, successRounds });
    expect(res.supersededErrors).toEqual([]);
    expect(res.attention.map((a) => `${a.status}:${a.caseId}`)).toEqual(["error:rev-err", "block:rev-regressed"]);
  });

  it("matches Round 1 PASS with persisted base_sha after clean-sync carry-forward, and stays fail-closed without it", () => {
    const errWithProof = mkCase({ caseId: "rev-err-with-proof", branch: "feat/with-proof", updatedAt: "2026-12-16T01:01:00.000Z" });
    const passCarriedWithProof = mkCase({
      caseId: "rev-carried-with-proof",
      branch: "feat/with-proof",
      status: "pass",
      round: 2,
      baseSha: "base-mutated-after-sync",
      lastReviewedSha: "head-synced",
      updatedAt: "2026-12-16T01:10:00.000Z",
    });

    const errLegacy = mkCase({ caseId: "rev-err-legacy", branch: "feat/legacy", updatedAt: "2026-12-16T01:01:00.000Z" });
    const passCarriedLegacy = mkCase({
      caseId: "rev-carried-legacy",
      branch: "feat/legacy",
      status: "pass",
      round: 2,
      baseSha: "base-mutated-after-sync",
      lastReviewedSha: "head-synced",
      updatedAt: "2026-12-16T01:10:00.000Z",
    });

    const rounds = new Map<string, RoundRecord>([
      ["rev-err-with-proof", mkRound({ caseId: "rev-err-with-proof", startedAt: "2026-12-16T01:00:00.000Z", endedAt: "2026-12-16T01:01:00.000Z" })],
      ["rev-carried-with-proof", mkRound({ caseId: "rev-carried-with-proof", round: 2, headSha: "head-synced", agent: null, startedAt: "2026-12-16T01:10:00.000Z", endedAt: "2026-12-16T01:10:00.000Z", result: JSON.stringify({ verdict: "PASS", carried_forward_from: "rev-carried-with-proof" }) })],
      ["rev-err-legacy", mkRound({ caseId: "rev-err-legacy", startedAt: "2026-12-16T01:00:00.000Z", endedAt: "2026-12-16T01:01:00.000Z" })],
      ["rev-carried-legacy", mkRound({ caseId: "rev-carried-legacy", round: 2, headSha: "head-synced", agent: null, startedAt: "2026-12-16T01:10:00.000Z", endedAt: "2026-12-16T01:10:00.000Z", result: JSON.stringify({ verdict: "PASS", carried_forward_from: "rev-carried-legacy" }) })],
    ]);
    const successRounds = new Map<string, readonly RoundRecord[]>([
      ["rev-carried-with-proof", [
        mkRound({ caseId: "rev-carried-with-proof", round: 1, headSha: "head-aaaaaaa", startedAt: "2026-12-16T01:02:00.000Z", endedAt: "2026-12-16T01:03:00.000Z", result: JSON.stringify({ verdict: "PASS", base_sha: "base-1111111" }) }),
        rounds.get("rev-carried-with-proof")!,
      ]],
      ["rev-carried-legacy", [
        mkRound({ caseId: "rev-carried-legacy", round: 1, headSha: "head-aaaaaaa", startedAt: "2026-12-16T01:02:00.000Z", endedAt: "2026-12-16T01:03:00.000Z", result: JSON.stringify({ verdict: "PASS" }) }),
        rounds.get("rev-carried-legacy")!,
      ]],
    ]);

    const res = partitionReportAttention(
      [errWithProof, passCarriedWithProof, errLegacy, passCarriedLegacy],
      [],
      { rounds, successRounds },
    );

    expect(res.supersededErrors).toEqual([
      expect.objectContaining({
        caseId: "rev-err-with-proof",
        supersededByCaseId: "rev-carried-with-proof",
        supersededByRound: 1,
      }),
    ]);
    expect(res.attention.map((a) => a.caseId)).toEqual(["rev-err-legacy"]);
    expect(res.errorSummary).toEqual({ total: 2, unresolved: 1, superseded: 1 });
  });

  it("renders supersededErrors and errorSummary end-to-end in `owlgate report` JSON and plain text without breaking line limits", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "owlgate-report-superseded-"));
    try {
      const dbPath = join(tmp, "owlgate.v1.sqlite");
      const store = new SqliteV1Store(dbPath);
      try {
        store.upsertCase(mkCase({ caseId: "rev-err-sup", worktreePath: tmp, updatedAt: "2026-12-16T01:01:00.000Z" }));
        store.upsertRound(mkRound({ caseId: "rev-err-sup", reason: "Matched default rule #2 [coordinator interrupted]", startedAt: "2026-12-16T01:00:00.000Z", endedAt: "2026-12-16T01:01:00.000Z" }));
        store.upsertCase(mkCase({ caseId: "rev-ok-carried", worktreePath: tmp, status: "pass", round: 2, baseSha: "base-after-sync", lastReviewedSha: "head-after-sync", updatedAt: "2026-12-16T01:10:00.000Z" }));
        store.upsertRound(mkRound({ caseId: "rev-ok-carried", round: 1, headSha: "head-aaaaaaa", startedAt: "2026-12-16T01:02:00.000Z", endedAt: "2026-12-16T01:03:00.000Z", result: JSON.stringify({ verdict: "PASS", base_sha: "base-1111111", summary: "ok" }) }));
        store.upsertRound(mkRound({ caseId: "rev-ok-carried", round: 2, headSha: "head-after-sync", agent: null, startedAt: "2026-12-16T01:10:00.000Z", endedAt: "2026-12-16T01:10:00.000Z", result: JSON.stringify({ verdict: "PASS", carried_forward_from: "rev-ok-carried" }) }));
        store.upsertCase(mkCase({ caseId: "rev-err-still-open", worktreePath: tmp, branch: "feat/broken", updatedAt: "2026-12-16T01:04:00.000Z" }));
        store.upsertRound(mkRound({ caseId: "rev-err-still-open", headSha: "head-broken", startedAt: "2026-12-16T01:03:00.000Z", endedAt: "2026-12-16T01:04:00.000Z" }));
      } finally {
        store.close();
      }

      const res = await runCli(["report", "--since", "2026-12-16T00:00:00.000Z"], { cwd: tmp, v1DbPath: dbPath });
      expect(res.exitCode).toBe(0);
      expect(res.output.data?.["attention"]).toEqual([
        expect.objectContaining({ caseId: "rev-err-still-open", status: "error" }),
      ]);
      expect(res.output.data?.["supersededErrors"]).toEqual([
        expect.objectContaining({
          caseId: "rev-err-sup",
          supersededByCaseId: "rev-ok-carried",
          supersededByRound: 1,
          next: "owlgate why rev-err-sup",
        }),
      ]);
      expect(res.output.data?.["errorSummary"]).toEqual({ total: 2, unresolved: 1, superseded: 1 });

      const text = res.plainText ?? "";
      const lines = text.trimEnd().split("\n");
      expect(lines[1]).toContain("- Needs attention: 1");
      expect(text).toContain("- Superseded retry errors: 1 of 2 total error(s) (1 still in attention)");
      expect(text).toContain("[error -> rev-ok-carried r1]");
      expect(text).toContain("owlgate why rev-err-sup");
      expect(Math.max(...lines.map((l) => l.length))).toBeLessThanOrEqual(120);

      const cleanDbPath = join(tmp, "empty-superseded.sqlite");
      const cleanStore = new SqliteV1Store(cleanDbPath);
      try {
        cleanStore.upsertCase(mkCase({ caseId: "rev-err-only", worktreePath: tmp, updatedAt: "2026-12-16T01:01:00.000Z" }));
        cleanStore.upsertRound(mkRound({ caseId: "rev-err-only", startedAt: "2026-12-16T01:00:00.000Z", endedAt: "2026-12-16T01:01:00.000Z" }));
      } finally {
        cleanStore.close();
      }
      const cleanRes = await runCli(["report", "--since", "2026-12-16T00:00:00.000Z"], { cwd: tmp, v1DbPath: cleanDbPath });
      expect(cleanRes.exitCode).toBe(0);
      expect(cleanRes.output.data?.["supersededErrors"]).toEqual([]);
      expect(cleanRes.output.data?.["errorSummary"]).toEqual({ total: 1, unresolved: 1, superseded: 0 });
      expect(cleanRes.plainText ?? "").not.toContain("Superseded retry errors:");
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("keeps project-scoped errors visible when the only matching pass belongs to an out-of-scope repo", async () => {
    const tpl = createGitRepoTemplate({ files: { "app.ts": "export const v = 1;\n" } });
    const stateDir = mkdtempSync(join(tmpdir(), "owlgate-proj-sup-"));
    try {
      const repo = tpl.dir;
      runGit(repo, ["remote", "add", "origin", "https://github.com/org/repo-a.git"]);
      const dbPath = join(stateDir, "owlgate.v1.sqlite");
      const store = new SqliteV1Store(dbPath);
      try {
        store.upsertCase(mkCase({ caseId: "rev-a-err", repo: "org/repo-a", worktreePath: repo, updatedAt: "2026-12-16T01:01:00.000Z" }));
        store.upsertRound(mkRound({ caseId: "rev-a-err", startedAt: "2026-12-16T01:00:00.000Z", endedAt: "2026-12-16T01:01:00.000Z" }));
        store.upsertCase(mkCase({ caseId: "rev-b-pass", repo: "org/repo-b", worktreePath: repo, status: "pass", lastReviewedSha: "head-aaaaaaa", updatedAt: "2026-12-16T01:05:00.000Z" }));
        store.upsertRound(mkRound({ caseId: "rev-b-pass", startedAt: "2026-12-16T01:02:00.000Z", endedAt: "2026-12-16T01:05:00.000Z", result: JSON.stringify({ verdict: "PASS", base_sha: "base-1111111" }) }));
      } finally {
        store.close();
      }

      const res = await runCli(["report", "--project", "--since", "2026-12-16T00:00:00.000Z"], { cwd: repo, v1DbPath: dbPath });
      expect(res.exitCode).toBe(0);
      expect(res.output.data?.["supersededErrors"]).toEqual([]);
      expect(res.output.data?.["attention"]).toEqual([
        expect.objectContaining({ caseId: "rev-a-err", status: "error" }),
      ]);
      expect(res.output.data?.["errorSummary"]).toEqual({ total: 1, unresolved: 1, superseded: 0 });
    } finally {
      tpl.cleanup();
      rmSync(stateDir, { recursive: true, force: true });
    }
  });

  it("persists base_sha in completed review round JSON so report retains recovery proof after carry-forward", async () => {
    const tpl = createGitRepoTemplate({ files: { "app.ts": "export const v = 1;\n" } });
    const stateDir = mkdtempSync(join(tmpdir(), "owlgate-review-basesha-"));
    try {
      const repo = tpl.dir;
      const git = (...args: string[]) => runGit(repo, args);
      const baseSha = git("rev-parse", "HEAD");
      git("switch", "-qc", "feat/check");
      writeFileSync(join(repo, "app.ts"), "export const v = 2;\n", "utf8");
      git("add", "app.ts");
      git("commit", "-qm", "feat: bump");
      const headSha = git("rev-parse", "HEAD");
      const dbPath = join(stateDir, "owlgate.v1.sqlite");
      const forge: ForgePort = {
        kind: "github",
        setCommitStatus: async () => ({ ok: true }),
        requireStatus: async () => ({ configured: false, manualSteps: [] }),
        getPullRequest: async () => null,
      };
      const fakeOrca: Partial<OrcaPort> = {
        listInstalledAgents: async () => [{ id: "codex", name: "Codex" }],
        listModels: async () => [{ agent: "codex", model: "gpt-6.2-astra", family: "openai" }],
        listAgents: async () => [{ agent: "claude", state: "working" }],
        showTerminal: async (handle) => ({ handle, status: "running" }),
        closeTerminal: async (handle) => ({ handle, ok: true }),
        workerStart: async (req) => {
          const spec = readFileSync(req.specPath, "utf8");
          const match = /conclusion_path:\s*`([^`]+)`/.exec(spec);
          if (match?.[1]) {
            writeFileSync(match[1], JSON.stringify({
              verdict: "PASS",
              head_sha: headSha,
              summary: "Looks good",
              findings: [],
              resolved_prior_ids: [],
            }), "utf8");
          }
          return {
            status: "ready",
            recoverableStartUnknown: false,
            runId: req.runId ?? "run_1",
            taskId: "task_1",
            dispatchId: "disp_1",
            terminal: "term_1",
            state: "ready",
            keptOpen: true,
            notes: [],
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

      const review = await runCli(["review", "--base", baseSha], {
        cwd: repo,
        v1DbPath: dbPath,
        stateDir,
        forge,
        orca: fakeOrca,
        pollIntervalMs: 5,
        env: { OWLGATE_GLOBAL_POLICY_PATH: join(stateDir, "absent"), ORCA_TERMINAL_HANDLE: "term-author" },
      });
      expect(review.exitCode, JSON.stringify(review.output)).toBe(0);
      const caseId = String(review.output.data?.["caseId"]);
      const store = new SqliteV1Store(dbPath);
      try {
        const rounds = store.listRounds(caseId);
        expect(rounds).toHaveLength(1);
        const parsed = JSON.parse(rounds[0]!.result ?? "{}") as Record<string, unknown>;
        expect(parsed["verdict"]).toBe("PASS");
        expect(parsed["base_sha"]).toBe(baseSha);
      } finally {
        store.close();
      }
    } finally {
      tpl.cleanup();
      rmSync(stateDir, { recursive: true, force: true });
    }
  });
});
