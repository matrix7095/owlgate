import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SqliteV1Store } from "../../src/adapters/sqlite/store.js";
import type { CliRuntimeContext } from "../../src/apps/cli/context.js";
import { runCli } from "../../src/apps/cli/index.js";
import type { ForgePort } from "../../src/ports/forge.js";
import type { OrcaPort, OrcaWorkerStartRequest } from "../../src/ports/orca.js";

let dir = "", stateDir = "", dbPath = "";
const git = (...args: string[]): string => execFileSync("git", args, { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
const commit = (value: number): string => {
  writeFileSync(join(dir, "app.ts"), `export const x = ${value};\n`);
  git("add", "."); git("commit", "-qm", `set ${value}`);
  return git("rev-parse", "HEAD");
};
const conclusionPath = (spec: string): string => /`([^`]*conclusion\.json)`/.exec(spec)![1]!;
const verdict = (blocked: boolean): string => JSON.stringify({
  verdict: blocked ? "BLOCK" : "PASS", head_sha: git("rev-parse", "HEAD"), summary: blocked ? "bug" : "fixed",
  resolved_prior_ids: blocked ? [] : ["F1"],
  findings: blocked ? [{
    id: "F1", severity: "blocker", file: "app.ts", line: 1, claim: "bug", evidence: "app.ts:1", repro: null, acceptance_criteria: "fix it", prior_id: null,
  }] : [],
});

/** Workers run in fake Orca; `onStart` and `onRead` let another command act while one is still waiting. */
function harness(hooks: { readonly onStart: (n: number, spec: string) => Promise<string | null>; readonly onRead?: () => Promise<void> }) {
  const statuses: { readonly sha: string; readonly state: string }[] = [];
  const stopped = new Set<string>();
  let n = 0;
  const orca = {
    listInstalledAgents: async () => [{ id: "codex", name: "Codex" }],
    listModels: async () => [{ agent: "codex", model: "gpt-6.2-astra", family: "openai" }],
    listAgents: async () => [],
    showTerminal: async (handle: string) => ({ handle, status: "running" }),
    closeTerminal: async (handle: string) => ({ ok: true, handle }),
    workerStop: async ({ dispatchId }: { readonly dispatchId: string }) => {
      stopped.add(dispatchId);
      return { ok: true, dispatchId, processAction: "closed_agent_terminal" };
    },
    workerStart: async (req: OrcaWorkerStartRequest) => {
      const id = ++n, spec = readFileSync(req.specPath, "utf8"), conclusion = await hooks.onStart(id, spec);
      if (conclusion) writeFileSync(conclusionPath(spec), conclusion);
      return { status: "ready", recoverableStartUnknown: false, runId: `run_${id}`, taskId: `task_${id}`, dispatchId: `ctx_${id}`, terminal: `term_${id}`, state: "ready", notes: [] };
    },
    workerRead: async ({ dispatchId }: { readonly dispatchId: string }) => {
      if (hooks.onRead) await hooks.onRead();
      const base = { ok: true, dispatchId, attention: [] };
      if (stopped.has(dispatchId)) return { ...base, workerState: "stopped", dispatchState: "stopped", outcome: null };
      return hooks.onRead
        ? { ...base, workerState: "running", activity: "working", outcome: "in_progress" }
        : { ...base, workerState: "succeeded", dispatchState: "completed", outcome: "succeeded" };
    },
  } as unknown as OrcaPort;
  const forge = {
    kind: "github",
    setCommitStatus: async (input: { readonly sha: string; readonly state: string }) => { statuses.push({ sha: input.sha, state: input.state }); return { ok: true }; },
    getPullRequest: async () => null,
  } as unknown as ForgePort;
  const ctx: CliRuntimeContext = { cwd: dir, v1DbPath: dbPath, stateDir, pollIntervalMs: 5, orca, forge };
  return { ctx, statuses };
}

function readStore<T>(read: (store: SqliteV1Store) => T): T {
  const store = new SqliteV1Store(dbPath);
  try { return read(store); } finally { store.close(); }
}

describe("a command that finishes late does not overwrite a newer result", () => {
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "owlgate-stale-"));
    stateDir = mkdtempSync(join(tmpdir(), "owlgate-stale-state-"));
    dbPath = join(stateDir, "owlgate.sqlite");
    git("init", "-q", "-b", "main"); git("config", "user.email", "test@example.com"); git("config", "user.name", "Test");
    commit(1);
    git("checkout", "-qb", "feat/x");
    commit(2);
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
    rmSync(stateDir, { recursive: true, force: true });
  });

  it("keeps an owner skip made while the reviewer is running", async () => {
    let reads = 0;
    const { ctx, statuses } = harness({
      onStart: async () => null,
      onRead: async () => {
        if (++reads !== 2) return;
        expect((await runCli(["review", "--skip", "--reason", "owner decision", "--json"], ctx)).exitCode).toBe(0);
      },
    });
    const review = await runCli(["review", "--json"], ctx);
    expect(review.exitCode).toBe(2);
    expect(review.output.error?.code).toBe("REVIEW_CHANGED");

    const caseId = String(review.output.error?.details?.["caseId"]);
    readStore((store) => {
      expect(store.getCase(caseId)).toMatchObject({ status: "skipped", round: 2 });
      expect(store.getRound(caseId, 1)?.endedAt).toBeTruthy();
    });
    expect(statuses.at(-1)?.state).toBe("success");
    expect((await runCli(["check-push", "--json"], ctx)).output.data?.["reason"]).not.toBe("unreviewed_head");
  });

  it("keeps an owner skip made just before the reviewer's verdict arrives", async () => {
    const { ctx, statuses } = harness({
      onStart: async () => {
        expect((await runCli(["review", "--skip", "--reason", "owner decision", "--json"], ctx)).exitCode).toBe(0);
        return verdict(true);
      },
    });
    const review = await runCli(["review", "--json"], ctx);
    expect(review.output.error?.code).toBe("REVIEW_CHANGED");
    const caseId = String(review.output.error?.details?.["caseId"]);
    readStore((store) => {
      expect(store.getCase(caseId)?.status).toBe("skipped");
      expect(store.listFindings(caseId)).toEqual([]);
    });
    expect(statuses.at(-1)?.state).toBe("success");
  });

  it("keeps a newer review round that passed while arbitration was running", async () => {
    const { ctx, statuses } = harness({
      onStart: async (n) => {
        if (n === 1) return verdict(true);
        if (n === 3) return verdict(false);
        commit(3);
        expect((await runCli(["review", "--json"], ctx)).output.data?.["verdict"]).toBe("PASS");
        return JSON.stringify({ kind: "arbitrate", result: "RULED", rulings: [{ finding_id: "F1", ruling: "upheld", reason: "real" }] });
      },
    });
    const blocked = await runCli(["review", "--json"], ctx);
    expect(blocked.exitCode).toBe(1);
    const caseId = String(blocked.output.data?.["caseId"]);

    const arbitration = await runCli(["oracle", "arbitrate", caseId, "--json"], ctx);
    expect(arbitration.exitCode).toBe(2);
    const head = git("rev-parse", "HEAD");
    readStore((store) => {
      expect(store.getCase(caseId)).toMatchObject({ status: "pass", round: 2, lastReviewedSha: head });
      expect(store.getFinding(caseId, "F1")?.status).toBe("resolved");
      expect(store.listCases({ kind: "arbitrate" })[0]?.status).toBe("error");
    });
    expect(statuses.at(-1)).toEqual({ sha: head, state: "success" });
    expect((await runCli(["check-push", "--json"], ctx)).output.data?.["reason"]).toBe("head_reviewed");
  });

  it("replaces a case only while it is unchanged", () => {
    readStore((store) => {
      const at = "2026-01-01T00:00:00.000Z";
      const base = {
        caseId: "rev-1", role: "reviewer", kind: "review", repo: "r", branch: "b", worktreePath: dir, status: "running", round: 1,
        baseSha: null, lastReviewedSha: null, planPath: null, planHash: null, createdAt: at, updatedAt: at,
      } as const;
      expect(store.commitCase({ expected: base, next: { ...base, status: "pass" } })).toBe(false);
      store.upsertCase(base);
      expect(store.commitCase({ expected: { ...base, round: 2 }, next: { ...base, status: "pass" } })).toBe(false);
      expect(store.commitCase({ expected: base, next: { ...base, status: "skipped", round: 2 } })).toBe(true);
      expect(store.commitCase({ expected: base, next: { ...base, status: "pass" } })).toBe(false);
      expect(store.getCase("rev-1")).toMatchObject({ status: "skipped", round: 2 });
    });
  });
});
