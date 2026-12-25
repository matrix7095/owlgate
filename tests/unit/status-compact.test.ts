import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { runGit, resolveDefaultBranchAndTarget } from "../../src/adapters/git/index.js";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SqliteV1Store } from "../../src/adapters/sqlite/store.js";
import { parseCliArgs } from "../../src/apps/cli/args.js";
import { handleV1Status } from "../../src/apps/cli/commands/status-report-cmd.js";
import { compactWorktreePipelines } from "../../src/kernel/pipeline/compact.js";
import { type WorktreePipelineView } from "../../src/kernel/pipeline/types.js";
import { latestBundle } from "../helpers/bundles.js";

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("owlgate status --compact and stdout pipe drain", () => {
  it("reads a consistent scoped timeline with three statements, retaining order and empty cases", () => {
    const store = new SqliteV1Store(":memory:");
    try {
      expect(store.readStatusHistory()).toEqual([]);
      const ts = "2026-12-01T00:00:00Z";
      for (let i = 0; i < 102; i++) {
        store.upsertCase({ caseId: String(i), role: "reviewer", kind: "review", repo: i === 101 ? "other" : "one",
          branch: "main", worktreePath: "/work", status: "pass", round: 2, baseSha: null,
          lastReviewedSha: null, planPath: null, planHash: null, createdAt: ts, updatedAt: ts });
      }
      store.db.exec(`
        INSERT INTO rounds(case_id,round,trigger,reason,started_at)
          SELECT case_id,2,'manual','test',created_at FROM cases WHERE case_id <> '2';
        INSERT INTO rounds(case_id,round,trigger,reason,started_at)
          SELECT case_id,1,'manual','test',created_at FROM cases WHERE case_id <> '2';
        INSERT INTO findings(case_id,finding_id,first_round,last_round,severity,claim,status)
          SELECT case_id,'B',1,2,'major','B','open' FROM cases WHERE case_id <> '2';
        INSERT INTO findings(case_id,finding_id,first_round,last_round,severity,claim,status)
          SELECT case_id,'A',1,2,'minor','A','resolved' FROM cases WHERE case_id <> '2';
      `);
      const expected = store.listCases({ repo: "one", limit: 100 }).map((c) => ({
        c, rounds: store.listRounds(c.caseId), findings: store.listFindings(c.caseId),
      }));
      const prepare = vi.spyOn(store.db, "prepare");
      const actual = store.readStatusHistory("one");
      expect(prepare).toHaveBeenCalledTimes(3);
      prepare.mockRestore();
      expect(actual).toEqual(expected);
      expect(actual).toHaveLength(100);
      expect(store.readStatusHistory()[0]?.c.repo).toBe("other");
      store.db.exec("BEGIN IMMEDIATE; UPDATE cases SET status='human' WHERE case_id='100'; COMMIT");
      expect(store.readStatusHistory("one")[0]?.c.status).toBe("human");
      store.db.exec("DROP TABLE findings");
      expect(() => store.readStatusHistory()).toThrow();
      store.db.exec("BEGIN IMMEDIATE; ROLLBACK");
    } finally { store.close(); }
  });

  it("distinguishes unknown bases from clean checkouts and respects explicit repo scope", () => {
    const dir = mkdtempSync(join(tmpdir(), "owlgate-scope-"));
    tempDirs.push(dir);
    const cwd = join(dir, "checkout");
    const ctx = { cwd, v1DbPath: join(dir, "cases.sqlite") };
    const status = (...args: string[]) => handleV1Status(parseCliArgs(["status", ...args]), ctx);
    runGit(dir, ["init", "-b", "feature", cwd]);
    runGit(cwd, ["config", "user.name", "Tester"]);
    runGit(cwd, ["config", "user.email", "test@example.com"]);
    for (const args of [["--repo-root", dir], ["--repo-root", join(dir, "missing")], ["--repo-root"], ["--repo-root="]]) {
      expect(status(...args)).toMatchObject({ exitCode: 2, output: { ok: false } });
    }
    const all = status("--repo-root", dir, "--all", "--include-policy", "--compact");
    expect(all.output.data?.["repoRoot"]).toBeNull();
    expect(all.output.warnings?.length).toBeGreaterThan(0);
    expect(status().output.data?.["worktreeDiff"]).toBeUndefined();
    runGit(cwd, ["commit", "--allow-empty", "-m", "initial"]);
    expect(resolveDefaultBranchAndTarget(cwd)).toMatchObject({ fallback: true, targetRef: "feature" });
    expect(status().output.data?.["worktreeDiff"]).toBeUndefined();
    expect(status().output.warnings?.length).toBeGreaterThan(0);
    runGit(cwd, ["update-ref", "refs/remotes/origin/trunk", "HEAD"]);
    runGit(cwd, ["symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/trunk"]);
    expect(status().output.data?.["worktreeDiff"]).toMatchObject({ scope: "clean" });
    expect(status("--repo-root", ".").output.data?.["worktreeDiff"]).toMatchObject({ scope: "clean" });
    for (const file of ["a.ts", "b.ts"]) writeFileSync(join(cwd, file), "line\n");
    for (const entry of ["missing", "a.ts"]) {
      const path = join(cwd, entry);
      expect(status("--repo-root", path).exitCode).toBe(2);
      const host = status("--repo-root", path, "--all", "--include-policy", "--compact").output;
      expect(host.data?.["repoRoot"]).toBeNull();
      expect(host.data?.["policy"]).toMatchObject({ hashes: { repo: null } });
      expect(host.warnings?.length).toBeGreaterThan(0);
    }
    expect(status().output.data?.["worktreeDiff"]).toMatchObject({ scope: "working", files: 2 });
    runGit(cwd, ["add", "."]);
    runGit(cwd, ["commit", "-m", "two files"]);
    expect(runGit(cwd, ["diff", "--shortstat", "origin/HEAD...HEAD"])).toContain("2 files");
    expect(status().output.data?.["worktreeDiff"]).toMatchObject({ scope: "branch", files: 2, added: 2 });
    runGit(cwd, ["symbolic-ref", "--delete", "refs/remotes/origin/HEAD"]);
    for (const name of ["master", "main"]) {
      runGit(cwd, ["branch", name, "HEAD~1"]);
      runGit(cwd, ["tag", name, "HEAD"]);
      expect(status().output.data?.["worktreeDiff"]).toMatchObject({ scope: "branch", files: 2 });
    }
  });

  it("omits redundant reviewers/oracles, caps pipelines/steps/findings, keeps urgent/active pipelines, and preserves totals", () => {
    const dir = mkdtempSync(join(tmpdir(), "owlgate-compact-"));
    tempDirs.push(dir);
    const dbPath = join(dir, "owlgate.v1.sqlite");
    const store = new SqliteV1Store(dbPath);
    try {
      const longText = "X".repeat(900);
      for (let i = 0; i < 25; i += 1) {
        const caseId = `rev-${String(i).padStart(4, "0")}`;
        const wt = `/home/test/wt-${String(i).padStart(2, "0")}`;
        const ts = new Date(Date.UTC(2026, 11, 1, 0, i)).toISOString();
        const status = i === 0 ? "running" : i === 1 ? "human" : "pass";
        store.upsertCase({
          caseId,
          role: "reviewer",
          kind: "review",
          repo: "matrix7095/owlgate",
          branch: `feat-${i}`,
          worktreePath: wt,
          status,
          round: i === 24 ? 20 : 2,
          baseSha: "a".repeat(40),
          lastReviewedSha: "b".repeat(40),
          planPath: null,
          planHash: null,
          createdAt: ts,
          updatedAt: ts,
        });
        const rounds = i === 24 ? 20 : 2;
        for (let r = 1; r <= rounds; r += 1) {
          const rTs = new Date(Date.UTC(2026, 11, 1, 0, i, r)).toISOString();
          store.upsertRound({
            caseId,
            round: r,
            headSha: "b".repeat(40),
            trigger: "manual",
            ruleIndex: 1,
            reason: `reason-${r}-${longText}`,
            agent: "codex",
            model: "gpt-6.2-astra",
            effort: "high",
            family: "openai",
            orcaRunId: null,
            orcaTaskId: null,
            orcaDispatchId: null,
            terminalHandle: null,
            sessionId: null,
            result: JSON.stringify({ verdict: r === rounds && status === "pass" ? "PASS" : "BLOCK", summary: `sum-${r}-${longText}` }),
            startedAt: rTs,
            endedAt: status === "running" && r === rounds ? null : rTs,
          });
        }
        for (const f of [
          {
            caseId,
            findingId: "F1",
            firstRound: 1,
            lastRound: 1,
            severity: "major" as const,
            file: "src/a.ts",
            line: 10,
            claim: `old-resolved-${longText}`,
            acceptanceCriteria: `ac-${longText}`,
            status: "resolved" as const,
            dispute: null,
            rulingReason: null,
          },
          {
            caseId,
            findingId: "F2",
            firstRound: rounds,
            lastRound: rounds,
            severity: "blocker" as const,
            file: "src/b.ts",
            line: 20,
            claim: `still-open-${longText}`,
            acceptanceCriteria: null,
            status: "open" as const,
            dispute: null,
            rulingReason: null,
          },
        ]) {
          store.upsertFinding(f);
        }
      }
    } finally {
      store.close();
    }

    const fullRes = handleV1Status(parseCliArgs(["status", "--all", "--json"]), { cwd: dir, v1DbPath: dbPath }, "1.11.0");
    const compactRes = handleV1Status(
      parseCliArgs(["status", "--all", "--compact", "--json"]),
      { cwd: dir, v1DbPath: dbPath },
      "1.11.0",
    );

    const fullBytes = Buffer.byteLength(JSON.stringify(fullRes.output), "utf8");
    const compactBytes = Buffer.byteLength(JSON.stringify(compactRes.output), "utf8");
    expect(compactBytes).toBeLessThan(fullBytes * 0.5);

    const compactData = compactRes.output.data!;
    expect(compactData["reviewers"]).toEqual([]);
    expect(compactData["oracles"]).toEqual([]);
    const pipelines = compactData["pipelines"] as WorktreePipelineView[];
    expect(pipelines.length).toBeLessThanOrEqual(20);
    expect(pipelines.some((p) => p.worktreePath === "/home/test/wt-00")).toBe(true);
    expect(pipelines.some((p) => p.worktreePath === "/home/test/wt-01")).toBe(true);

    const busy = pipelines.find((p) => p.worktreePath === "/home/test/wt-24")!;
    expect(busy.steps.length).toBe(16);
    expect(busy.totals.findings).toBe(2);
    expect(busy.totals.resolved).toBe(1);
    expect(busy.totals.open).toBe(1);
    expect(busy.findings.map((f) => f.id)).toEqual(["F2"]);
    expect(busy.findings[0]!.claim.length).toBeLessThanOrEqual(400);
    expect(busy.steps[0]!.summary!.length).toBeLessThanOrEqual(400);
  });

  it("drains large JSON stdout completely when piped without truncating before exit", () => {
    const dir = mkdtempSync(join(tmpdir(), "owlgate-pipe-drain-"));
    tempDirs.push(dir);
    const dbPath = join(dir, "owlgate.v1.sqlite");
    const store = new SqliteV1Store(dbPath);
    try {
      const filler = "Z".repeat(2500);
      for (let i = 0; i < 40; i += 1) {
        const ts = new Date(Date.UTC(2026, 11, 1, 1, i)).toISOString();
        store.upsertCase({
          caseId: `rev-pipe-${i}`,
          role: "reviewer",
          kind: "review",
          repo: "matrix7095/owlgate",
          branch: `b-${i}`,
          worktreePath: `/tmp/pipe-wt-${i}`,
          status: "pass",
          round: 1,
          baseSha: "a".repeat(40),
          lastReviewedSha: "b".repeat(40),
          planPath: null,
          planHash: null,
          createdAt: ts,
          updatedAt: ts,
        });
        store.upsertRound({
          caseId: `rev-pipe-${i}`,
          round: 1,
          headSha: "b".repeat(40),
          trigger: "manual",
          ruleIndex: 1,
          reason: filler,
          agent: "codex",
          model: "gpt-6.2-astra",
          effort: "high",
          family: "openai",
          orcaRunId: null,
          orcaTaskId: null,
          orcaDispatchId: null,
          terminalHandle: null,
          sessionId: null,
          result: JSON.stringify({ verdict: "PASS", summary: filler }),
          startedAt: ts,
          endedAt: ts,
        });
      }
    } finally {
      store.close();
    }

    const res = spawnSync(process.execPath, [latestBundle("owlgate"), "status", "--all", "--json"], {
      cwd: dir,
      env: { ...process.env, OWLGATE_V1_DB_PATH: dbPath },
      encoding: "utf8",
      maxBuffer: 20 * 1024 * 1024,
    });
    expect(res.status).toBe(0);
    expect(Buffer.byteLength(res.stdout, "utf8")).toBeGreaterThan(150_000);
    const parsed = JSON.parse(res.stdout) as { ok: boolean; data: { reviewers: unknown[] } };
    expect(parsed.ok).toBe(true);
    expect(parsed.data.reviewers.length).toBe(40);
  });

  it("retains findings referenced by step.remaining and truncates evidence and repro in compactWorktreePipelines", () => {
    const over = "E".repeat(500);
    const [compacted] = compactWorktreePipelines([
      {
        worktreePath: "/repo/wt",
        repo: "/repo",
        branch: "feat/x",
        updatedAt: "2026-12-10T00:00:00Z",
        state: "blocked",
        totals: { durationMs: 1000, tokens: 500, findings: 1, resolved: 0, open: 1 },
        steps: [
          {
            key: "rev-1#2", caseId: "rev-1", role: "reviewer", kind: "review", label: "Review R2", round: 2,
            agent: "codex", model: "gpt", effort: "high", family: "openai",
            startedAt: "2026-12-10T00:00:00Z", endedAt: "2026-12-10T00:01:00Z", durationMs: 60_000, tokens: 500,
            verdict: "block", conclusion: "BLOCK", summary: "still blocked",
            trigger: { kind: "manual", ruleIndex: 1, reason: "r", headSha: "1234567" },
            raised: [], resolved: [], remaining: ["F1"],
            sessionId: null, terminalHandle: null, sessionAlive: false,
          },
        ],
        findings: [
          {
            caseId: "rev-1", id: "F1", severity: "blocker", claim: "c1", file: "a.ts", line: 1,
            acceptanceCriteria: "fix a.ts", evidence: over, repro: over,
            status: "resolved", firstRound: 1, lastRound: 3, dispute: null, rulingReason: null,
          },
        ],
      },
    ], { maxTextChars: 60 });
    expect(compacted?.findings).toHaveLength(1);
    expect(compacted?.findings[0]?.evidence?.length).toBe(60);
    expect(compacted?.findings[0]?.repro?.length).toBe(60);
  });

  it("shortens a question to the owner and keeps every option with its ID", () => {
    const over = "E".repeat(500), option = { label: over, tradeoffs: over, reversible: false };
    const [compacted] = compactWorktreePipelines([{
      worktreePath: "/repo/wt", repo: "/repo", branch: "feat/x", updatedAt: "2026-12-10T00:00:00Z", state: "human", findings: [],
      totals: { durationMs: 1000, tokens: 500, findings: 0, resolved: 0, open: 0 },
      steps: [{
        key: "plan-1#1", caseId: "plan-1", role: "oracle", kind: "plan", label: "Plan", round: 1, agent: "claude", model: "opus", effort: "high", family: "claude",
        startedAt: "2026-12-10T00:00:00Z", endedAt: "2026-12-10T00:01:00Z", durationMs: 60_000, tokens: 500, verdict: "human", conclusion: "ASK_OWNER", summary: over,
        ownerQuestion: { reason: "user_cost", recommendation: "a", options: [{ id: "a", ...option }, { id: "b", ...option }], ifNoDecision: over },
        trigger: { kind: "manual", ruleIndex: null, reason: "r", headSha: null }, raised: [], resolved: [], sessionId: null, terminalHandle: null, sessionAlive: false,
      }],
    }], { maxTextChars: 60 });
    const question = compacted?.steps[0]?.ownerQuestion;
    expect(question?.options.map(({ id, reversible }) => [id, reversible])).toEqual([["a", false], ["b", false]]);
    for (const text of [question?.ifNoDecision, ...question!.options.flatMap(({ label, tradeoffs }) => [label, tradeoffs])]) expect(text).toHaveLength(60);
  });
});
