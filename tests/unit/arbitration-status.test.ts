import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { SqliteV1Store } from "../../src/adapters/sqlite/store.js";
import { formatCliStdout, runCli } from "../../src/apps/cli/index.js";
import type { CommitStatusInput, ForgePort } from "../../src/ports/forge.js";
import type { OrcaPort, OrcaWorkerStartRequest } from "../../src/ports/orca.js";

// A PASS that Oracle arbitration reaches before the commit is pushed cannot be written to GitHub (422).
// The command must say so, like every other PASS does, and point to a command that publishes it later.

const cleanups: string[] = [];
afterEach(() => {
  for (const dir of cleanups.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function setup(arbitrateAfter: number, interruption?: "failed" | "waiting") {
  const repo = mkdtempSync(join(tmpdir(), "owlgate-arb-status-repo-"));
  const stateDir = mkdtempSync(join(tmpdir(), "owlgate-arb-status-state-"));
  cleanups.push(repo, stateDir);
  const git = (...args: string[]) => execFileSync("git", args, { cwd: repo, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  git("init", "-q", "-b", "main");
  git("config", "user.email", "test@example.com");
  git("config", "user.name", "Test");
  git("config", "commit.gpgsign", "false");
  mkdirSync(join(repo, ".owlgate"), { recursive: true });
  writeFileSync(join(repo, ".owlgate", "policy.yaml"), [
    "version: 1",
    "roles:",
    "  oracle: [{ agent: claude, model: claude-opus-5-5, effort: xhigh }]",
    "  reviewer: [{ agent: codex, model: gpt-6.2-astra, effort: high }]",
    "review:",
    `  arbitrate_after: ${arbitrateAfter}`,
    "  max_rounds: 6",
    "rules:",
    "  - default:",
    "    then: { action: review }",
  ].join("\n") + "\n", "utf8");
  writeFileSync(join(repo, "app.ts"), "export const v = 1;\n", "utf8");
  git("add", ".");
  git("commit", "-q", "-m", "base");
  git("checkout", "-q", "-b", "feat/arb-status");
  writeFileSync(join(repo, "app.ts"), "export const v = 2;\n", "utf8");
  git("commit", "-q", "-am", "change");

  // Before the push GitHub does not know the commit, so every status write fails.
  const forge = { pushed: false, statuses: [] as CommitStatusInput[] };
  const fakeForge: ForgePort = {
    kind: "github",
    setCommitStatus: async (s) => {
      forge.statuses.push(s);
      return forge.pushed ? { ok: true } : { ok: false, message: "No commit found for SHA" };
    },
    getPullRequest: async () => null,
  };
  const starts: OrcaWorkerStartRequest[] = [];
  const fakeOrca: Partial<OrcaPort> = {
    listInstalledAgents: async () => [{ id: "claude", name: "Claude" }, { id: "codex", name: "Codex" }],
    listModels: async (a) => a === "claude"
      ? [{ agent: "claude", model: "claude-opus-5-5", family: "claude" }]
      : [{ agent: "codex", model: "gpt-6.2-astra", family: "openai" }],
    listAgents: async () => [{ agent: "claude", state: "working" }],
    showTerminal: async (h) => ({ handle: h, status: "running" }),
    closeTerminal: async (h) => ({ ok: true, handle: h }),
    sendMessage: async () => ({ ok: true, messageId: "msg_1" }),
    workerStart: async (req) => {
      starts.push(req);
      const spec = readFileSync(req.specPath, "utf8");
      const conclusionPath = /conclusion_path:\s*`([^`]+)`/.exec(spec)![1]!;
      const answer = spec.includes("Review Task Metadata")
        ? { verdict: "BLOCK", head_sha: git("rev-parse", "HEAD"), summary: "Blocker found", resolved_prior_ids: [], findings: [{
            id: "F1", severity: "blocker", file: "app.ts", line: 1, claim: "Suspected bug", evidence: "Line 1", repro: null,
            acceptance_criteria: "Fix the suspected bug in app.ts.", prior_id: null }, {
            id: "F2", severity: "major", file: "app.ts", line: 1, claim: "Naming suggestion", evidence: "Line 1", repro: null,
            acceptance_criteria: null, prior_id: null }] }
        : { kind: "arbitrate", result: "RULED", rulings: [{ finding_id: "F1", ruling: "overruled", reason: "False positive" }] };
      if (!interruption) writeFileSync(conclusionPath, JSON.stringify(answer), "utf8");
      return {
        status: "ready", recoverableStartUnknown: false, runId: req.runId ?? `run_${starts.length}`, taskId: `task_${starts.length}`,
        dispatchId: `d_${starts.length}`, terminal: req.terminal ?? `term_${starts.length}`, state: "ready", keptOpen: true, notes: [],
      };
    },
    readInbox: async () => interruption === "waiting" ? [{ id: "q1", type: "question", body: "Clarify the expected value?" }] : [],
    workerRead: async ({ dispatchId }) => {
      if (interruption === "failed") return { ok: true, dispatchId, workerState: "failed", dispatchState: "failed", outcome: "failed", attention: [] };
      if (interruption === "waiting") return { ok: true, dispatchId, workerState: "waiting", attention: ["input"] };
      return { ok: true, dispatchId, workerState: "succeeded", dispatchState: "completed", activity: "done", outcome: "succeeded", attention: [] };
    },
  };
  const ctx = {
    cwd: repo, env: { OWLGATE_GLOBAL_POLICY_PATH: join(stateDir, "global-policy.yaml") },
    v1DbPath: join(stateDir, "owlgate.v1.sqlite"), stateDir, pollIntervalMs: 5, orca: fakeOrca, forge: fakeForge,
  };
  return { ctx, forge, starts };
}

const NOT_PUBLISHED = "Commit status not published.";

function snapshot({ ctx, starts, forge }: ReturnType<typeof setup>, caseId: string) {
  const store = new SqliteV1Store(ctx.v1DbPath);
  try {
    return { review: store.getCase(caseId), rounds: store.listRounds(caseId), cases: store.listCases().length, starts: starts.length, writes: forge.statuses.length };
  } finally { store.close(); }
}

describe("manual arbitration requires a review verdict", () => {
  it.each([
    ["failed", 10, "ORCA_WORKER_FAILED", "error"],
    ["waiting", 3, "REVIEWER_QUESTION", "human"],
  ] as const)("refuses a %s reviewer without changing the case", async (state, exit, code, status) => {
    const fixture = setup(5, state);
    const review = await runCli(["review", "--json"], fixture.ctx);
    expect(review).toMatchObject({ exitCode: exit, output: { error: { code } } });
    const id = String(review.output.error?.details?.["caseId"]);
    const before = snapshot(fixture, id);
    expect(before.review).toMatchObject({ status, lastReviewedSha: null });
    if (state === "waiting") {
      expect(review.output.error?.message).toContain("Clarify the expected value?");
      expect(before.rounds[0]?.result).toContain("reviewer_question");
    }

    const result = await runCli(["oracle", "arbitrate", id, "--json"], fixture.ctx);
    expect(snapshot(fixture, id)).toEqual(before);
    expect(result.output.data).toBeUndefined();
    expect(result.exitCode).toBe(2);
    expect(result.output).toMatchObject({ ok: false, error: { code: "ARBITRATION_ERROR", message: expect.stringContaining(status) } });
  });

  it("distinguishes a missing case from a settled PASS without starting another arbitration", async () => {
    const fixture = setup(5);
    const blocked = await runCli(["review", "--json"], fixture.ctx);
    expect(blocked.exitCode).toBe(1);
    const id = String(blocked.output.data?.["caseId"]);
    const before = snapshot(fixture, id);
    expect(before.review?.status).toBe("block");
    const arbitrate = (target: string) => runCli(["oracle", "arbitrate", target, "--json"], fixture.ctx);
    expect(await arbitrate("rev-missing")).toMatchObject({ exitCode: 2, output: { error: { code: "ARBITRATION_ERROR", message: expect.stringContaining("not found") } } });
    expect(snapshot(fixture, id)).toEqual(before);
    fixture.forge.pushed = true;
    const pass = { exitCode: 0, output: { ok: true, data: { outcome: "pass_by_arbitration" } } };
    expect(await arbitrate(id)).toMatchObject(pass);
    const after = snapshot(fixture, id);
    expect(after).toMatchObject({ review: { status: "pass" }, starts: before.starts + 1, writes: before.writes + 1 });
    expect(fixture.forge.statuses.at(-1)?.state).toBe("success");
    expect(await arbitrate(id)).toMatchObject(pass);
    expect(snapshot(fixture, id)).toEqual(after);
  });
});

describe("a PASS reached by Oracle arbitration reports its commit status", () => {
  it("says so when review's own arbitration cannot publish, and a plain review publishes it without a new review", async () => {
    const { ctx, forge, starts } = setup(1);
    const res = await runCli(["review"], ctx);
    expect(res.exitCode).toBe(0);
    const text = formatCliStdout(res);
    expect(text).toContain("Passed via Oracle arbitration");
    expect(text).toContain("1 non-blocking note.");
    expect(text).toContain(NOT_PUBLISHED);
    expect(text).toContain("`owlgate review`");
    expect(text).not.toContain("--sync-only");

    const startsBefore = starts.length, refused = formatCliStdout(await runCli(["review"], ctx));
    expect(refused).toContain(NOT_PUBLISHED);
    expect(refused).toContain("For another base it starts a new review.");
    expect(refused).not.toContain("--sync-only");
    const { summary } = (await runCli(["review", "--json"], ctx)).output.data as { readonly summary: string };
    expect(summary).toContain("For another base it starts a new review.");
    expect(summary).not.toContain("--sync-only");

    forge.pushed = true;
    const again = await runCli(["review", "--json"], ctx);
    expect(again.exitCode).toBe(0);
    expect(again.output.data?.["forgeStatus"]).toEqual(expect.objectContaining({ written: true, state: "success" }));
    expect(forge.statuses.at(-1)?.description).toBe(`Review passed (status synced) (${again.output.data?.["caseId"]})`);
    expect(starts.length).toBe(startsBefore);
  });

  it("returns forgeStatus in review --json", async () => {
    const { ctx } = setup(1);
    const res = await runCli(["review", "--json"], ctx);
    expect(res.exitCode).toBe(0);
    expect(res.output.data?.["overruledByOracle"]).toBe(true);
    expect(res.output.data?.["findings"]).toMatchObject([{ id: "F2", severity: "major", claim: "Naming suggestion" }]);
    expect(res.output.data?.["forgeStatus"]).toEqual(expect.objectContaining({ written: false, state: "success" }));
  });

  it("says so after oracle arbitrate and dispute --arbitrate", async () => {
    const manual = setup(5);
    const blocked = await runCli(["review", "--json"], manual.ctx);
    expect(blocked.exitCode).toBe(1);
    const arb = await runCli(["oracle", "arbitrate", String(blocked.output.data?.["caseId"])], manual.ctx);
    expect(arb.exitCode).toBe(0);
    expect(formatCliStdout(arb)).toContain(NOT_PUBLISHED);

    const disputed = setup(5);
    const blocked2 = await runCli(["review", "--json"], disputed.ctx);
    expect(blocked2.exitCode).toBe(1);
    const dispute = await runCli(["dispute", String(blocked2.output.data?.["caseId"]), "F1", "--reason", "By design", "--arbitrate", "--json"], disputed.ctx);
    expect(dispute.exitCode).toBe(0);
    const arbitration = dispute.output.data?.["arbitration"] as Record<string, unknown> | undefined;
    expect(arbitration?.["outcome"]).toBe("pass_by_arbitration");
    expect(arbitration?.["forgeStatus"]).toEqual(expect.objectContaining({ written: false, state: "success" }));
  });
});
