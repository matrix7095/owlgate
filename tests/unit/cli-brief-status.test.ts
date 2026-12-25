import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SqliteV1Store } from "../../src/adapters/sqlite/store.js";
import { LocalTranscriptTokenResolver } from "../../src/adapters/fs/session-tokens.js";
import { formatCliStdout, runCli } from "../../src/apps/cli/index.js";
import { whyCommand } from "../../src/apps/cli/commands/review-output.js";
import { needsAttention } from "../../src/kernel/pipeline/attention.js";
import type { CaseStatus } from "../../src/ports/store.js";

let cwd: string, v1DbPath: string;
beforeEach(() => {
  cwd = realpathSync(mkdtempSync(join(tmpdir(), "og-brief-")));
  v1DbPath = join(cwd, "state.sqlite");
});
afterEach(() => {
  vi.restoreAllMocks();
  rmSync(cwd, { recursive: true, force: true });
});

const status = (...args: string[]) => runCli(["status", ...args], { cwd, v1DbPath });
const record = (store: SqliteV1Store, id: string, status: CaseStatus, path: string, age: number) => {
  const ts = new Date(Date.now() - age).toISOString();
  store.upsertCase({ caseId: id, role: "reviewer", kind: "review", status, branch: "feat/x",
    repo: "org/app", worktreePath: path, round: 2, baseSha: null, lastReviewedSha: null,
    planPath: null, planHash: null, createdAt: ts, updatedAt: ts });
};

it("does not create a ledger or widen an invalid checkout, and rejects conflicting output flags", async () => {
  for (const args of [["--short"], ["--attention", "--all", "--repo-root", "missing"], ["--short", "--compact"], ["--attention", "--include-policy"]]) {
    expect((await status(...args)).exitCode).toBe(2);
  }
  expect((await status("--all", "--short")).plainText).toContain("No recorded cases");
  expect(existsSync(v1DbPath)).toBe(false);
  expect((await status("--help")).plainText).toContain("--attention");
});

it("distinguishes stale worker evidence from slow, confirmed work without changing the ledger", async () => {
  const store = new SqliteV1Store(v1DbPath);
  try {
    record(store, "rev-slow", "running", cwd, 240000);
    const c = store.getCase("rev-slow")!;
    store.beginRunningCase(c);
    const stale = await status("--short", "--all");
    expect(stale.plainText).toContain("UNCONFIRMED");
    expect((await runCli(["report", "--json"], { cwd, v1DbPath })).output.data?.["unconfirmed"]).toMatchObject([{ caseId: c.caseId }]);
    expect(store.getCase(c.caseId)?.status).toBe("running");
    store.recordWorkerCheck(c.caseId, c.round, Date.now());
    expect((await status("--short", "--all")).plainText).toContain("RUNNING");
  } finally { store.close(); }
});

it("returns the latest worktree states without transcript, report or mutation work", async () => {
  execFileSync("git", ["init", "-q"], { cwd });
  execFileSync("git", ["remote", "add", "origin", "https://github.com/org/app.git"], { cwd });
  const store = new SqliteV1Store(v1DbPath);
  try {
    record(store, "rev-old", "block", cwd, 9000);
    record(store, "rev-pass", "pass", cwd, 8000);
    record(store, "rev-new", "block", join(cwd, "other"), 3000);
    record(store, "rev-bad", "error", join(cwd, "odd\u001b[0m"), 7000);
    record(store, "rev-live", "running", join(cwd, "live"), 2000);
    record(store, "rev-human", "human", join(cwd, "help"), 1000);
    store.setSetting("presence", "resting");
    store.db.exec("INSERT INTO findings(case_id,finding_id,first_round,last_round,severity,claim,file,line,status) VALUES ('rev-new','F1',1,2,'blocker','Check missing config','app.ts',12,'open')");
    const before = store.db.prepare("PRAGMA data_version").get();
    const transcript = vi.spyOn(LocalTranscriptTokenResolver.prototype, "resolveCaseRoundTranscripts");
    const reports = vi.spyOn(SqliteV1Store.prototype, "readReviewerCasesHistory");
    const brief = await status("--short");
    expect(brief.output.data).toMatchObject({ casesRead: 6, totalWorktrees: 5, attentionCount: 3 });
    expect(brief.plainText).toContain("rev-pass");
    expect(brief.plainText).not.toContain("rev-old");
    expect(brief.plainText).not.toContain("\u001b");
    const action = await status("--attention", "--json");
    expect(action.plainText).toBeUndefined();
    const data = JSON.parse(formatCliStdout(action)).data;
    expect(data.worktrees.map((row: { caseId: string }) => row.caseId)).toEqual(["rev-human", "rev-new", "rev-bad"]);
    expect(data.worktrees[1]).toMatchObject({ inspect: "owlgate why rev-new", round: 2, needsAttention: true });
    expect(transcript).not.toHaveBeenCalled();
    expect(reports).not.toHaveBeenCalled();
    expect(store.db.prepare("PRAGMA data_version").get()).toEqual(before);
    expect(store.getSetting("presence")).toBe("resting");
    const detail = await runCli(["why", "rev-new"], { cwd, v1DbPath, interactive: true, reviewProgress: () => {} });
    expect(detail.plainText).toContain("F1  app.ts:12  Check missing config");
    const json = await runCli(["why", "rev-new", "--json"], { cwd, v1DbPath });
    expect(json.output.data).toEqual(detail.output.data);
    expect(json.plainText).toBeUndefined();
  } finally { store.close(); }
});

it("links an arbitration escalation to the blocked review and shows its outstanding findings", async () => {
  const store = new SqliteV1Store(v1DbPath);
  try {
    record(store, "rev-human", "human", cwd, 2000);
    const review = store.getCase("rev-human")!;
    store.upsertCase({ ...review, caseId: "old-request", role: "oracle", kind: "decide", status: "human",
      createdAt: new Date(Date.now() - 6000).toISOString(), updatedAt: new Date(Date.now() - 5000).toISOString() });
    store.upsertCase({ ...review, caseId: "new-decision", role: "oracle", kind: "decide", status: "decided",
      createdAt: new Date(Date.now() - 4000).toISOString(), updatedAt: new Date(Date.now() - 3000).toISOString() });
    const headSha = "a".repeat(40);
    store.upsertRound({ caseId: review.caseId, round: 2, headSha, trigger: "manual", ruleIndex: null,
      reason: "review", agent: null, model: null, effort: null, family: null, orcaRunId: null,
      orcaTaskId: null, orcaDispatchId: null, terminalHandle: null, sessionId: null,
      result: JSON.stringify({ verdict: "BLOCK" }), startedAt: review.createdAt, endedAt: review.updatedAt });
    store.upsertCase({ ...review, caseId: "arb-1", role: "oracle", kind: "arbitrate", status: "decided",
      planPath: review.caseId, updatedAt: new Date().toISOString() });
    store.db.exec("INSERT INTO findings(case_id,finding_id,first_round,last_round,severity,claim,status) VALUES ('rev-human','F1',1,2,'blocker','Still blocked','upheld'),('rev-human','F2',1,2,'blocker','Previously blocked','resolved')");
    const brief = await status("--all", "--attention", "--json");
    expect(brief.output.data).toMatchObject({ worktrees: [{ state: "human", caseId: review.caseId, round: 2,
      inspect: "owlgate why rev-human", headSha }] });
    const why = await runCli(["why", "rev-human"], { cwd, v1DbPath, interactive: true, reviewProgress: () => {} });
    expect(why.plainText).toContain("F1  Still blocked");
    expect(why.plainText).not.toContain("Previously blocked");
  } finally { store.close(); }
});

it("keeps attention and inspection links bounded to actionable work and safe IDs", () => {
  for (const state of ["human", "blocked", "idle", "running", "pass"] as const) {
    expect(needsAttention({ state })).toBe(state === "human" || state === "blocked");
  }
  for (const id of ["--help", "$(cmd)", "case\nother", "a;rm", ""]) expect(whyCommand(id)).toBeUndefined();
});

it("shows when history is partial, reads all batches in scope, and rejects invalid limits without writes", async () => {
  for (const args of [["--limit", "all"], ["--compact", "--limit", "1"], ["--short", "--limit"],
    ...["0", "1.5", "-1", "1e2", "9007199254740991", "abc"].map(v => ["--attention", "--limit", v])]) {
    expect((await status("--all", ...args)).exitCode).toBe(2);
  }
  expect(existsSync(v1DbPath)).toBe(false);
  execFileSync("git", ["init", "-q"], { cwd });
  execFileSync("git", ["remote", "add", "origin", "https://github.com/org/app.git"], { cwd });
  const store = new SqliteV1Store(v1DbPath);
  try {
    store.db.exec("BEGIN");
    for (let i = 0; i < 500; i++) record(store, "ok-" + i, "pass", cwd, i);
    record(store, "old", "block", join(cwd, "old"), 60_000);
    store.upsertCase({ ...store.getCase("old")!, caseId: "foreign", repo: "org/elsewhere" });
    store.db.exec(`
      INSERT INTO rounds(case_id,round,trigger,reason,started_at,ended_at)
        SELECT case_id,2,'manual','check',created_at,updated_at FROM cases WHERE case_id='old';
      INSERT INTO findings(case_id,finding_id,first_round,last_round,severity,claim,status)
        VALUES ('old','F1',1,2,'blocker','Older issue','open');
      COMMIT;
    `);
    const before = store.db.prepare("PRAGMA data_version").get();
    const recent = await status("--attention");
    expect(recent.output.data).toMatchObject({ casesRead: 100, limit: 100, hasMore: true, attentionCount: 0 });
    expect(recent.plainText).toContain("--limit all");
    expect((await status("--short", "--limit", "500")).output.data).toMatchObject({ casesRead: 500, hasMore: true });
    expect((await status("--short", "--limit=501")).output.data).toMatchObject({ casesRead: 501, hasMore: false });
    expect((await status("--attention", "--limit", "all", "--json")).output.data).toMatchObject({
      casesRead: 501, limit: "all", hasMore: false, worktrees: [{ caseId: "old", round: 2, inspect: "owlgate why old" }],
    });
    expect(store.readStatusWindow("org/app", "all").entries.at(-1)).toMatchObject({
      c: { caseId: "old" }, rounds: [{ reason: "check" }], findings: [{ findingId: "F1" }],
    });
    expect(store.db.prepare("PRAGMA data_version").get()).toEqual(before);
  } finally { store.close(); }
});

it("links the most recent active human request before breaking ties by case ID", async () => {
  const store = new SqliteV1Store(v1DbPath);
  try {
    record(store, "review", "human", cwd, 5000);
    const review = store.getCase("review")!;
    const oracle = { ...review, role: "oracle" as const, updatedAt: new Date().toISOString() };
    store.upsertCase({ ...oracle, caseId: "z-plan", kind: "plan" });
    const inspect = async () => (await status("--all", "--attention", "--json")).output.data;
    expect(await inspect()).toMatchObject({ worktrees: [{ caseId: "z-plan", state: "human" }] });
    store.upsertCase({ ...oracle, caseId: "a-decision", kind: "decide" });
    expect(await inspect()).toMatchObject({ worktrees: [{ caseId: "a-decision", state: "human" }] });
  } finally { store.close(); }
});
