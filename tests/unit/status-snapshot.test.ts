import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { OrcaWorkerApi } from "orca/worker";
import { SqliteV1Store } from "../../src/adapters/sqlite/store.js";
import { parseCliArgs } from "../../src/apps/cli/args.js";
import { handleV1Status } from "../../src/apps/cli/commands/status-report-cmd.js";
import { buildV1PanelSnapshot } from "../../src/apps/plugin/v1-panel-service.js";

const sha = "a".repeat(40), at = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const finding = { id: "F1", severity: "blocker", file: "a.ts", line: 1, claim: "c", evidence: "e", repro: null, prior_id: null };

describe("status snapshot", () => {
  let root: string, primary: string, linked: string, v1DbPath: string;

  beforeAll(() => {
    root = realpathSync.native(mkdtempSync(join(tmpdir(), "owlgate-snapshot-")));
    primary = join(root, "primary"); linked = join(root, "linked"); v1DbPath = join(root, "v1.sqlite");
    vi.stubEnv("HOME", root); vi.stubEnv("USERPROFILE", root); vi.stubEnv("OWLGATE_GLOBAL_POLICY_PATH", join(root, "none.yaml"));
    mkdirSync(join(primary, ".owlgate", "rubrics"), { recursive: true });
    writeFileSync(join(primary, ".owlgate", "rubrics", "broken.md"), "no front matter\n");
    const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@e.com", ...args], { cwd: primary, stdio: "ignore" });
    git("init", "-q", "-b", "main"); git("add", "."); git("commit", "-q", "-m", "init"); git("worktree", "add", "-q", "-b", "feat/x", linked);

    const store = new SqliteV1Store(v1DbPath);
    store.setSetting("paused", "1");
    const base = { branch: "feat/x", worktreePath: linked, repo: "local/primary", baseSha: sha, lastReviewedSha: sha, planPath: null, planHash: null, createdAt: at(60), updatedAt: at(10) };
    const round = {
      headSha: sha, trigger: "manual" as const, ruleIndex: null, reason: "r", agent: "codex", model: "m", effort: "high", family: "openai",
      orcaRunId: null, orcaTaskId: null, orcaDispatchId: null, terminalHandle: null, sessionId: null,
    };
    const verdict = (v: string, findings: unknown[]) => JSON.stringify({ verdict: v, head_sha: sha, summary: v, findings, resolved_prior_ids: findings.length ? [] : ["F1"] });
    store.upsertCase({ ...base, caseId: "rev-1", role: "reviewer", kind: "review", status: "pass", round: 2 });
    store.upsertRound({ ...round, caseId: "rev-1", round: 1, result: verdict("BLOCK", [finding]), startedAt: at(50), endedAt: at(45) });
    store.upsertRound({ ...round, caseId: "rev-1", round: 2, result: verdict("PASS", []), startedAt: at(20), endedAt: at(10) });
    store.upsertFinding({ caseId: "rev-1", findingId: "F1", firstRound: 1, lastRound: 2, severity: "blocker", file: "a.ts", line: 1, claim: "c", status: "resolved", dispute: null, rulingReason: null });
    store.upsertCase({ ...base, caseId: "plan-1", role: "oracle", kind: "plan", status: "approve", round: 1, planPath: "/p.md", planHash: "h" });
    store.upsertRound({ ...round, caseId: "plan-1", round: 1, result: JSON.stringify({ kind: "plan", result: "APPROVE", plan_hash: "h" }), startedAt: at(59), endedAt: at(58) });
    store.close();
  });
  afterAll(() => { vi.unstubAllEnvs(); rmSync(root, { recursive: true, force: true }); });

  const status = (store?: SqliteV1Store, forwarded = false) =>
    handleV1Status(parseCliArgs(["status", "--all", "--include-policy", "--repo-root", linked, "--json"]), { cwd: linked, v1DbPath }, undefined, store, forwarded).output.data!;

  it("gives the CLI and the local panel the same status", async () => {
    const orca = { log: () => {}, host: { call: async () => null }, panels: {}, hooks: {}, storage: {} } as unknown as OrcaWorkerApi;
    const panel = await buildV1PanelSnapshot(orca, { repoRoot: linked, activeWorkspaceRepo: linked, repos: [{ path: linked, name: "linked" }], homeDir: root, v1DbPath }), cli = status();
    for (const key of ["presence", "paused", "delegation", "worktreeBadge", "pipelines", "projectReports", "rubricsCatalog", "rubricsWarnings", "worktreeDiff"] as const) {
      expect(cli[key], key).toEqual(panel[key]);
    }
    expect(panel).toMatchObject({
      paused: true, pipelines: [{ state: "pass", totals: { blockers: 1, blockersResolved: 1 } }],
      projectReports: [{ reviewedCases: 1, firstPassCount: 0, averageRounds: 2, repoRoot: primary }],
    });
    expect(panel.rubricsCatalog!.length).toBeGreaterThan(0);
    expect(panel.rubricsWarnings!.length).toBeGreaterThan(0);
  });

  it("does not write to the ledger for a forwarded status", () => {
    const store = new SqliteV1Store(v1DbPath, { readOnly: true });
    try { expect(status(store, true)).toMatchObject({ paused: true, projectReports: [{ reviewedCases: 1 }] }); } finally { store.close(); }
  });
});
