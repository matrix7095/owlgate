import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { SqliteV1Store } from "../../src/adapters/sqlite/store.js";
import { runCli } from "../../src/apps/cli/index.js";
import { encodeRoundResult, type StoredRoundResult } from "../../src/kernel/round-outcome.js";
import { makeCaseRecord, makeRoundRecord } from "../../src/usecases/records.js";
import { resolveRepoContext } from "../../src/usecases/repo.js";
import { createGitRepoTemplate, type GitRepoTemplate } from "../helpers/git-template.js";

const caseId = "rev-12345678", since = "2026-12-01T00:00:00.000Z";
const skipped = { skipped: true, reason: "Synthetic follow-up" } as const;
let project: GitRepoTemplate, store: SqliteV1Store, v1DbPath: string;

beforeEach(() => {
  project = createGitRepoTemplate({ files: { "app.ts": "export const version = 1;\n" } });
  v1DbPath = join(project.dir, "ledger.sqlite");
  store = new SqliteV1Store(v1DbPath);
});

afterEach(() => {
  store.close();
  project.cleanup();
});

function append(status: "pass" | "block" | "skipped", result: StoredRoundResult, agent: string | null) {
  const expected = store.getCase(caseId), round = (expected?.round ?? 0) + 1;
  const headSha = round === 1 ? project.headSha! : "b".repeat(40), start = Date.parse(since) + round * 120_000;
  const startedAt = new Date(start).toISOString(), endedAt = new Date(start + (agent ? 60_000 : 0)).toISOString();
  const next = makeCaseRecord({
    ...resolveRepoContext(project.dir), caseId, role: "reviewer", kind: "review", status, round,
    lastReviewedSha: headSha, createdAt: expected?.createdAt ?? startedAt, updatedAt: endedAt,
  });
  const record = makeRoundRecord({
    caseId, round, headSha, trigger: "manual", reason: result.reason ?? "Review",
    agent, startedAt, endedAt, result: encodeRoundResult(result),
  });
  expect(store.commitCase({ expected, next, round: record })).toBe(true);
}

async function report() {
  const res = await runCli(["report", "--project", "--since", since, "--json"], { cwd: project.dir, v1DbPath });
  expect(res.exitCode).toBe(0);
  return res.output.data!;
}

it("keeps first-pass quality when a later manual skip changes the current case", async () => {
  append("pass", { verdict: "PASS" }, "codex");
  const before = await report();
  expect(before).toMatchObject({
    quality: { reviewedCases: 1, firstPassCount: 1, averageRounds: 1, medianRoundDurationMs: 60_000 },
    reviews: { total: 1, passed: 1, skipped: 0 },
    activity: { dispatchedReviewerRounds: 1, manualSkips: 0 },
  });

  append("skipped", skipped, null);
  const after = await report();
  expect(after).toMatchObject({
    reviews: { total: 1, passed: 0, skipped: 1 }, skips: [{ caseId }],
    activity: { dispatchedReviewerRounds: 1, manualSkips: 1, policySkips: 0 },
  });
  expect(after["quality"]).toEqual(before["quality"]);
});

it("excludes a skip-only case from reviewer quality", async () => {
  append("skipped", skipped, null);
  expect(await report()).toMatchObject({
    quality: { reviewedCases: 0, firstPassCount: 0, averageRounds: null },
    activity: { dispatchedReviewerRounds: 0, manualSkips: 1 },
  });
});

it("does not count a carried PASS as another reviewer round", async () => {
  append("pass", { verdict: "PASS" }, "codex");
  append("pass", { verdict: "PASS", carried_forward_from: caseId }, null);
  expect(await report()).toMatchObject({
    quality: { reviewedCases: 1, firstPassCount: 1, averageRounds: 1 },
    activity: { dispatchedReviewerRounds: 1, carriedForward: 1 },
  });
});

it.each(["BLOCK", "PASS"] as const)("does not count %s followed by a new PASS verdict as a first pass", async (verdict) => {
  append(verdict === "BLOCK" ? "block" : "pass", { verdict }, "codex");
  append("pass", { verdict: "PASS" }, "codex");
  expect(await report()).toMatchObject({
    quality: { reviewedCases: 1, firstPassCount: 0, averageRounds: 2 },
    activity: { dispatchedReviewerRounds: 2 },
  });
});
