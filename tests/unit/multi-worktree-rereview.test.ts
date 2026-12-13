import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PicomatchGlobMatcher } from "../../src/adapters/fs/l2-rules.js";
import { SqliteV1Store } from "../../src/adapters/sqlite/store.js";
import { runCli } from "../../src/apps/cli/index.js";
import { summarizeActivity } from "../../src/apps/cli/commands/report-activity.js";
import { computeReviewerQualitySummary } from "../../src/apps/shared/project-report.js";
import type { OwlGatePolicy } from "../../src/contracts/index.js";
import { decide, isGeneratedArtifactPath, matchesPathOnlySkipRule, resolveReviewConfig } from "../../src/kernel/policy.js";
import { detectPolicyRelaxation } from "../../src/kernel/risk.js";
import { isAdditiveConflictEligiblePath, isPureAdditiveDiff3Resolution } from "../../src/kernel/roles.js";
import type { OrcaPort, OrcaWorkerStartRequest } from "../../src/ports/orca.js";
import { mergeReleasePrWithQueueFallback } from "../../tools/release-window.js";
import { cloneGitRepoTemplate, createGitRepoTemplate, type GitRepoTemplate } from "../helpers/git-template.js";

let tpl: GitRepoTemplate;
beforeAll(() => {
  tpl = createGitRepoTemplate({ prefix: "owlgate-mw-tpl-" });
});
afterAll(() => {
  tpl?.cleanup();
});

const BASE_POLICY: OwlGatePolicy = {
  version: 1,
  cross_family: { reviewer: "prefer_cross", oracle: "prefer_cross" },
  roles: {
    oracle: [{ agent: "claude", model: "claude-opus-5-5" }],
    reviewer: [
      { agent: "antigravity", model: "gemini-4-carbon" },
      { agent: "claude", model: "claude-opus-5-5" },
      { agent: "codex", model: "gpt-6.3-astra" },
    ],
  },
  rules: [
    { when: { risk: "L2" }, then: { action: "human" } },
    { when: { paths: ["docs/**", "**/*.md", ".changeset/**"], only: true }, then: { action: "skip" } },
    { default: null, then: { action: "review" } },
  ],
};

describe("Multi-worktree re-review reduction & cross-worktree concurrency", () => {
  it("matches precise built-in codegen suffixes, keeps undeclared generated/ dirs unexempt, and gates review.generated_paths broadening as L2 (INV-18)", () => {
    const glob = new PicomatchGlobMatcher();
    for (const p of ["api/user.pb.go", "proto/msg_pb2.py", "proto/msg_pb2.pyi", "rpc/svc.pb.ts", "lib/model.g.dart", "lib/state.freezed.dart"]) {
      expect(isGeneratedArtifactPath(p), p).toBe(true);
    }
    expect(isGeneratedArtifactPath("src/generated/handwritten.ts")).toBe(false);
    expect(isGeneratedArtifactPath("src/apps/plugin/i18n/generated/messages.js")).toBe(false);
    expect(isGeneratedArtifactPath("src/apps/plugin/i18n/generated/messages.js", ["src/apps/plugin/i18n/generated/**"], glob)).toBe(true);

    const added = detectPolicyRelaxation({
      previous: BASE_POLICY,
      next: { ...BASE_POLICY, review: { generated_paths: ["src/apps/plugin/i18n/generated/**"] } },
    }, glob);
    expect(added.some((r) => r.includes("review.generated_paths"))).toBe(true);

    const narrowed = detectPolicyRelaxation({
      previous: { ...BASE_POLICY, review: { generated_paths: ["src/apps/plugin/i18n/generated/**"] } },
      next: { ...BASE_POLICY, review: { generated_paths: ["src/apps/plugin/i18n/generated/messages.js"] } },
    }, glob);
    expect(narrowed).toEqual([]);

    expect(resolveReviewConfig(BASE_POLICY).max_concurrent_per_agent).toBe(2);
    expect(resolveReviewConfig(BASE_POLICY).generated_paths).toEqual([]);
  });

  it("verifies pure-additive diff3 resolutions strictly byte-for-byte and restricts eligibility to test/doc paths", () => {
    expect(isAdditiveConflictEligiblePath("tests/unit/foo.test.ts")).toBe(true);
    expect(isAdditiveConflictEligiblePath("src/foo.spec.tsx")).toBe(true);
    expect(isAdditiveConflictEligiblePath("pkg/handler_test.go")).toBe(true);
    expect(isAdditiveConflictEligiblePath("scripts/test_sync.py")).toBe(true);
    expect(isAdditiveConflictEligiblePath("README.md")).toBe(true);
    expect(isAdditiveConflictEligiblePath("docs/guide/forges.md")).toBe(true);
    expect(isAdditiveConflictEligiblePath("src/apps/cli/commands/review-cmd.ts")).toBe(false);
    expect(isAdditiveConflictEligiblePath("policy/default.yaml")).toBe(false);

    const diff3Pure = [
      "top\n",
      "<<<<<<< aaaa111\n",
      "oursLine\n",
      "||||||| 0000000\n",
      "=======\n",
      "theirsLine\n",
      ">>>>>>> bbbb222\n",
      "bottom\n",
    ].join("");
    expect(isPureAdditiveDiff3Resolution(diff3Pure, "top\noursLine\ntheirsLine\nbottom\n").ok).toBe(true);
    expect(isPureAdditiveDiff3Resolution(diff3Pure, "top\ntheirsLine\noursLine\nbottom\n").ok).toBe(true);
    expect(isPureAdditiveDiff3Resolution(diff3Pure, "top\noursLine \ntheirsLine\nbottom\n").ok).toBe(false);
    expect(isPureAdditiveDiff3Resolution(diff3Pure, "top\noursLine\nbottom\n").ok).toBe(false);

    const diff3NonEmptyBase = diff3Pure.replace("||||||| 0000000\n=======\n", "||||||| 0000000\noldLine\n=======\n");
    expect(isPureAdditiveDiff3Resolution(diff3NonEmptyBase, "top\noursLine\ntheirsLine\nbottom\n").reason).toBe("non_empty_conflict_base");

    const twoWayNoBase = "top\n<<<<<<< a\nours\n=======\ntheirs\n>>>>>>> b\nbottom\n";
    expect(isPureAdditiveDiff3Resolution(twoWayNoBase, "top\nours\ntheirs\nbottom\n").reason).toBe("missing_diff3_base_marker");
    expect(isPureAdditiveDiff3Resolution("plain\nfile\n", "plain\nfile\n").reason).toBe("no_conflict_blocks");
  });

  it("matchesPathOnlySkipRule only honors paths+only skip rules without lines_changed", () => {
    const glob = new PicomatchGlobMatcher();
    const policyWithLines: OwlGatePolicy = {
      ...BASE_POLICY,
      rules: [
        { when: { risk: "L2" }, then: { action: "human" } },
        { when: { paths: ["docs/**", "**/*.md"], only: true }, then: { action: "skip" } },
        { when: { lines_changed: "<= 10" }, then: { action: "skip" } },
        { default: null, then: { action: "review" } },
      ],
    };
    expect(matchesPathOnlySkipRule(policyWithLines, { event: "manual", changedFiles: [{ path: "README.md", added: 3, deleted: 0 }], risk: "L0" }, glob).matched).toBe(true);
    expect(matchesPathOnlySkipRule(policyWithLines, { event: "manual", changedFiles: [{ path: "src/a.ts", added: 2, deleted: 0 }], risk: "L0" }, glob).matched).toBe(false);
    expect(matchesPathOnlySkipRule(policyWithLines, { event: "manual", changedFiles: [{ path: "README.md", added: 3, deleted: 0 }], risk: "L2" }, glob).matched).toBe(false);
  });

  it("folds carry-forward rounds into the existing PASS case before probing models and preserves report/quality metrics", async () => {
    const dir = cloneGitRepoTemplate(tpl, { prefix: "owlgate-mw-fold-" });
    const stateDir = mkdtempSync(join(tmpdir(), "owlgate-mw-fold-state-"));
    const dbPath = join(stateDir, "owlgate.v1.sqlite");
    try {
      writeFileSync(join(dir, "app.ts"), "export const a = 1;\n", "utf8");
      execFileSync("git", ["add", "."], { cwd: dir });
      execFileSync("git", ["commit", "-m", "base"], { cwd: dir, stdio: "ignore" });
      execFileSync("git", ["checkout", "-b", "feat/fold"], { cwd: dir, stdio: "ignore" });
      writeFileSync(join(dir, "app.ts"), "export const a = 2;\n", "utf8");
      execFileSync("git", ["commit", "-am", "feat"], { cwd: dir, stdio: "ignore" });

      let listModelsCalls = 0;
      const fakeOrca: Partial<OrcaPort> = {
        listInstalledAgents: async () => [{ id: "codex", name: "Codex" }],
        listModels: async () => {
          listModelsCalls += 1;
          if (listModelsCalls > 1) throw new Error("listModels should not run on carry-forward fast path");
          return [{ agent: "codex", model: "gpt-6.2-astra", family: "openai" }];
        },
        listAgents: async () => [{ agent: "claude", model: "claude-opus-5-5", state: "working", paneKey: "p1" }],
        showTerminal: async () => ({ handle: "term_1", status: "open", paneKey: "p1" }),
        closeTerminal: async (handle) => ({ ok: true, handle }),
        workerRead: async (req) => ({ ok: true, dispatchId: req.dispatchId, outcome: "succeeded", workerState: "succeeded", attention: [] }),
        workerStart: async (req: OrcaWorkerStartRequest) => {
          const spec = readFileSync(req.specPath, "utf8");
          const conclusionPath = /conclusion_path:\s*`([^`]+)`/.exec(spec)![1]!;
          const headSha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: dir, encoding: "utf8" }).trim();
          writeFileSync(conclusionPath, JSON.stringify({
            verdict: "PASS",
            head_sha: headSha,
            summary: "Looks good with one minor note.",
            findings: [{ id: "F1", severity: "minor", file: "app.ts", line: 1, claim: "Minor naming note", evidence: "app.ts:1", repro: null, acceptance_criteria: null, prior_id: null, rubric_id: null }],
            resolved_prior_ids: [],
          }), "utf8");
          return { status: "ready", dispatchId: "ctx_1", terminal: "term_rev_1", runId: "run_1", taskId: "task_1", notes: [], recoverableStartUnknown: false };
        },
      };
      const forge = {
        kind: "github" as const,
        setCommitStatus: async () => ({ ok: true }),
        requireStatus: async () => ({ configured: true, manualSteps: [] }),
        getPullRequest: async () => null,
      };
      const ctx = { cwd: dir, v1DbPath: dbPath, orca: fakeOrca, forge, env: { ...process.env, ORCA_TERMINAL_HANDLE: "term_1" }, pollIntervalMs: 5 };

      const r1 = await runCli(["review"], ctx);
      expect(r1.exitCode).toBe(0);
      expect(r1.plainText).toContain("non-blocking note(s) — ready to push/merge as-is");
      const firstCaseId = String(r1.output.data?.["caseId"]);

      // Advance main on unrelated file and merge.
      execFileSync("git", ["checkout", "main"], { cwd: dir, stdio: "ignore" });
      writeFileSync(join(dir, "other.ts"), "export const b = 1;\n", "utf8");
      execFileSync("git", ["add", "."], { cwd: dir });
      execFileSync("git", ["commit", "-m", "main change"], { cwd: dir, stdio: "ignore" });
      execFileSync("git", ["checkout", "feat/fold"], { cwd: dir, stdio: "ignore" });
      execFileSync("git", ["merge", "--no-edit", "main"], { cwd: dir, stdio: "ignore" });

      const rCarry = await runCli(["review", "--json"], ctx);
      expect(rCarry.exitCode).toBe(0);
      expect(rCarry.output.data?.["carriedForward"]).toBe(true);
      expect(rCarry.output.data?.["caseId"]).toBe(firstCaseId);
      expect(rCarry.output.data?.["round"]).toBe(2);
      expect(listModelsCalls).toBe(1);

      // Verify folded carry-forward round preserves carried_forward_from and does not skew quality/activity metrics (P8).
      const store = new SqliteV1Store(dbPath);
      const cases = store.listCases({ role: "reviewer", kind: "review" });
      expect(cases).toHaveLength(1);
      const rounds = store.listRounds(firstCaseId);
      expect(rounds).toHaveLength(2);
      expect(JSON.parse(rounds[1]!.result!)).toMatchObject({ carried_forward_from: firstCaseId });
      const quality = computeReviewerQualitySummary([{ c: cases[0]!, rounds, findings: store.listFindings(firstCaseId) }]);
      expect(quality.reviewedCases).toBe(1);
      expect(quality.firstPassCount).toBe(1);
      expect(quality.averageRounds).toBe(1);
      const { activity } = summarizeActivity(store.reportActivity("2020-01-01T00:00:00Z"), false);
      expect(activity.dispatchedReviewerRounds).toBe(1);
      expect(activity.carriedForward).toBe(1);
      store.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
      rmSync(stateDir, { recursive: true, force: true });
    }
  }, 30_000);

  it("spills busy cross-family agents to idle candidates and enforces atomic cross-role SQLite concurrency slots", () => {
    const glob = new PicomatchGlobMatcher();
    const available = [
      { agent: "antigravity", model: "gemini-4-carbon", family: "google" },
      { agent: "claude", model: "claude-opus-5-5", family: "claude" },
      { agent: "codex", model: "gpt-6.3-astra", family: "openai" },
    ];
    const spilled = decide(BASE_POLICY, {
      event: "manual", changedFiles: [{ path: "src/a.ts", added: 10, deleted: 0 }], risk: "L0",
      authorAgent: "codex", authorFamily: "openai", available, reviewState: null,
      busyAgents: new Set(["antigravity"]),
    }, glob);
    expect(spilled.action).toBe("review");
    if (spilled.action === "review") {
      expect(spilled.pick.agent).toBe("claude");
      expect(spilled.pick.crossFamily).toBe(true);
    }

    // When all cross-family candidates are busy, keep cross-family (do NOT degrade to same-family codex).
    const allCrossBusy = decide(BASE_POLICY, {
      event: "manual", changedFiles: [{ path: "src/a.ts", added: 10, deleted: 0 }], risk: "L0",
      authorAgent: "codex", authorFamily: "openai", available, reviewState: null,
      busyAgents: new Set(["antigravity", "claude"]),
    }, glob);
    expect(allCrossBusy.action).toBe("review");
    if (allCrossBusy.action === "review") {
      expect(allCrossBusy.pick.agent).toBe("antigravity");
      expect(allCrossBusy.pick.crossFamily).toBe(true);
    }

    // Atomic SQLite slot tracking across BOTH oracle and reviewer roles.
    const store = new SqliteV1Store(":memory:");
    const now = new Date().toISOString();
    const cutoff = new Date(Date.now() - 60_000).toISOString();
    store.beginRunningCase({
      caseId: "plan-1", role: "oracle", kind: "plan", repo: "org/repo-a", branch: "b1", worktreePath: "/wt/a",
      status: "running", round: 1, baseSha: null, lastReviewedSha: null, planPath: null, planHash: null, createdAt: now, updatedAt: now,
    }, { agent: "antigravity" });
    const acq1 = store.tryBeginRunningCaseWithSlot({
      caseId: "rev-1", role: "reviewer", kind: "review", repo: "org/repo-b", branch: "b2", worktreePath: "/wt/b",
      status: "running", round: 1, baseSha: "a", lastReviewedSha: null, planPath: null, planHash: null, createdAt: now, updatedAt: now,
    }, { agent: "antigravity", maxConcurrentPerAgent: 2, freshCutoffIso: cutoff });
    expect(acq1).toEqual({ acquired: true });

    const acq2 = store.tryBeginRunningCaseWithSlot({
      caseId: "rev-2", role: "reviewer", kind: "review", repo: "org/repo-c", branch: "b3", worktreePath: "/wt/c",
      status: "running", round: 1, baseSha: "a", lastReviewedSha: null, planPath: null, planHash: null, createdAt: now, updatedAt: now,
    }, { agent: "antigravity", maxConcurrentPerAgent: 2, freshCutoffIso: cutoff });
    expect(acq2).toEqual({ acquired: false, activeCount: 2, limit: 2 });

    // Once rev-1 settles, rev-2 acquires immediately.
    store.upsertCase({
      caseId: "rev-1", role: "reviewer", kind: "review", repo: "org/repo-b", branch: "b2", worktreePath: "/wt/b",
      status: "pass", round: 1, baseSha: "a", lastReviewedSha: "b", planPath: null, planHash: null, createdAt: now, updatedAt: now,
    });
    const acq2Retry = store.tryBeginRunningCaseWithSlot({
      caseId: "rev-2", role: "reviewer", kind: "review", repo: "org/repo-c", branch: "b3", worktreePath: "/wt/c",
      status: "running", round: 1, baseSha: "a", lastReviewedSha: null, planPath: null, planHash: null, createdAt: now, updatedAt: now,
    }, { agent: "antigravity", maxConcurrentPerAgent: 2, freshCutoffIso: cutoff });
    expect(acq2Retry).toEqual({ acquired: true });
    store.close();
  });

  it("waits for a freed cross-worktree concurrency slot in handleReview and dispatches once released", async () => {
    const dir = cloneGitRepoTemplate(tpl, { prefix: "owlgate-mw-slot-" });
    const stateDir = mkdtempSync(join(tmpdir(), "owlgate-mw-slot-state-"));
    const dbPath = join(stateDir, "owlgate.v1.sqlite");
    const holder = new SqliteV1Store(dbPath);
    try {
      writeFileSync(join(dir, "app.ts"), "export const v = 1;\n", "utf8");
      execFileSync("git", ["add", "."], { cwd: dir });
      execFileSync("git", ["commit", "-m", "base"], { cwd: dir, stdio: "ignore" });
      execFileSync("git", ["checkout", "-b", "feat/slot-wait"], { cwd: dir, stdio: "ignore" });
      writeFileSync(join(dir, "app.ts"), "export const v = 2;\n", "utf8");
      execFileSync("git", ["commit", "-am", "feat"], { cwd: dir, stdio: "ignore" });

      // Seed 2 active cross-repo codex slots (default review.max_concurrent_per_agent = 2).
      const seededAt = new Date().toISOString();
      for (const idx of [1, 2]) {
        holder.beginRunningCase({
          caseId: `other-slot-${idx}`, role: "reviewer", kind: "review", repo: `org/other-${idx}`, branch: `b-${idx}`,
          worktreePath: `/wt/other-${idx}`, status: "running", round: 1, baseSha: "a", lastReviewedSha: null,
          planPath: null, planHash: null, createdAt: seededAt, updatedAt: seededAt,
        }, { agent: "codex" });
      }

      let released = false;
      let dispatchedAfterRelease = false;
      const timer = setTimeout(() => {
        released = true;
        holder.upsertCase({
          caseId: "other-slot-1", role: "reviewer", kind: "review", repo: "org/other-1", branch: "b-1",
          worktreePath: "/wt/other-1", status: "pass", round: 1, baseSha: "a", lastReviewedSha: "b",
          planPath: null, planHash: null, createdAt: seededAt, updatedAt: new Date().toISOString(),
        });
      }, 60);

      const fakeOrca: Partial<OrcaPort> = {
        listInstalledAgents: async () => [{ id: "codex", name: "Codex" }],
        listModels: async () => [{ agent: "codex", model: "gpt-6.2-astra", family: "openai" }],
        listAgents: async () => [{ agent: "claude", model: "claude-opus-5-5", state: "working", paneKey: "p1" }],
        showTerminal: async () => ({ handle: "term_1", status: "open", paneKey: "p1" }),
        closeTerminal: async (handle) => ({ ok: true, handle }),
        workerRead: async (req) => ({ ok: true, dispatchId: req.dispatchId, outcome: "succeeded", workerState: "succeeded", attention: [] }),
        workerStart: async (req: OrcaWorkerStartRequest) => {
          dispatchedAfterRelease = released;
          const spec = readFileSync(req.specPath, "utf8");
          const conclusionPath = /conclusion_path:\s*`([^`]+)`/.exec(spec)![1]!;
          const headSha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: dir, encoding: "utf8" }).trim();
          writeFileSync(conclusionPath, JSON.stringify({
            verdict: "PASS", head_sha: headSha, summary: "All clear.", findings: [], resolved_prior_ids: [],
          }), "utf8");
          return { status: "ready", dispatchId: "ctx_slot", terminal: "term_slot", runId: "run_slot", taskId: "task_slot", notes: [], recoverableStartUnknown: false };
        },
      };
      const forge = {
        kind: "github" as const,
        setCommitStatus: async () => ({ ok: true }),
        requireStatus: async () => ({ configured: true, manualSteps: [] }),
        getPullRequest: async () => null,
      };
      const res = await runCli(["review"], {
        cwd: dir, v1DbPath: dbPath, orca: fakeOrca, forge,
        env: { ...process.env, ORCA_TERMINAL_HANDLE: "term_1" }, pollIntervalMs: 10,
      });
      clearTimeout(timer);
      expect(res.exitCode).toBe(0);
      expect(dispatchedAfterRelease).toBe(true);
    } finally {
      holder.close();
      rmSync(dir, { recursive: true, force: true });
      rmSync(stateDir, { recursive: true, force: true });
    }
  }, 30_000);

  it("falls back to --auto merge queue enqueue in release-window when merge queue is required", () => {
    const calls: string[][] = [];
    expect(mergeReleasePrWithQueueFallback({ repo: "matrix7095/owlgate", prNumber: 99, headRefOid: "abc" }, (args) => {
      calls.push([...args]);
    })).toBe("direct");
    expect(calls).toHaveLength(1);

    calls.length = 0;
    const mode = mergeReleasePrWithQueueFallback({ repo: "matrix7095/owlgate", prNumber: 99, headRefOid: "abc" }, (args) => {
      calls.push([...args]);
      if (!args.includes("--auto")) {
        const err = new Error("Command failed") as Error & { stderr?: string };
        err.stderr = "GraphQL: Pull request must be merged via merge queue";
        throw err;
      }
    });
    expect(mode).toBe("merge_queue");
    expect(calls).toHaveLength(2);
    expect(calls[1]).toContain("--auto");
  });
});
