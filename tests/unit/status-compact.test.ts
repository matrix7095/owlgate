import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { SqliteV1Store } from "../../src/adapters/sqlite/store.js";
import { parseCliArgs } from "../../src/apps/cli/args.js";
import { handleV1Status } from "../../src/apps/cli/commands/status-report-cmd.js";
import type { WorktreePipelineView } from "../../src/apps/shared/pipeline-view.js";

const tempDirs: string[] = [];
const REPO_ROOT = resolve(import.meta.dirname, "../..");

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("owlgate status --compact and stdout pipe drain", () => {
  it("omits redundant reviewers/oracles, caps pipelines/steps/findings, keeps urgent/active pipelines, and preserves totals", () => {
    const dir = mkdtempSync(join(tmpdir(), "owlgate-compact-"));
    tempDirs.push(dir);
    const dbPath = join(dir, "owlgate.v1.sqlite");
    const store = new SqliteV1Store(dbPath);
    try {
      const longText = "X".repeat(900);
      // Create 25 worktrees; oldest (#0) is running, #1 is human, rest are pass.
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
    // Pinned oldest running & human worktrees must survive cap.
    expect(pipelines.some((p) => p.worktreePath === "/home/test/wt-00")).toBe(true);
    expect(pipelines.some((p) => p.worktreePath === "/home/test/wt-01")).toBe(true);

    // 20-round worktree has steps capped to 16 while preserving original totals.findings === 2.
    const busy = pipelines.find((p) => p.worktreePath === "/home/test/wt-24")!;
    expect(busy.steps.length).toBe(16);
    expect(busy.totals.findings).toBe(2);
    expect(busy.totals.resolved).toBe(1);
    expect(busy.totals.open).toBe(1);
    // Unreferenced round-1 resolved finding F1 is pruned; open finding F2 is kept & truncated.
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

    const bundle = join(REPO_ROOT, "bin", "owlgate.bundle.mjs");
    const res = spawnSync(process.execPath, [bundle, "status", "--all", "--json"], {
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
});
