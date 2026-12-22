import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SqliteV1Store } from "../../src/adapters/sqlite/store.js";
import type { CaseRecord, FindingRecord, RoundRecord } from "../../src/ports/store.js";

const at = (minute: number): string => `2026-01-01T00:${String(minute).padStart(2, "0")}:00.000Z`;
const running: CaseRecord = {
  caseId: "rev-1", role: "reviewer", kind: "review", repo: "r", branch: "b", worktreePath: "/work", status: "running", round: 1,
  baseSha: null, lastReviewedSha: null, planPath: null, planHash: null, createdAt: at(0), updatedAt: at(0),
};
const passed: CaseRecord = { ...running, status: "pass", lastReviewedSha: "a".repeat(40), updatedAt: at(5) };
const round: RoundRecord = {
  caseId: "rev-1", round: 1, headSha: null, trigger: "manual", ruleIndex: null, reason: "Full review", agent: null, model: null, effort: null,
  family: null, orcaRunId: null, orcaTaskId: null, orcaDispatchId: null, terminalHandle: null, sessionId: null, result: null, startedAt: at(0), endedAt: null,
};
const finding: FindingRecord = {
  caseId: "rev-1", findingId: "F1", firstRound: 1, lastRound: 1, severity: "blocker", file: "a.ts", line: 1, claim: "bug", status: "open", dispute: null, rulingReason: null,
};

describe("commitCase is the one entry for case changes", () => {
  let dir = "", store: SqliteV1Store;
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "owlgate-commit-")); store = new SqliteV1Store(join(dir, "owlgate.sqlite")); });
  afterEach(() => { store.close(); rmSync(dir, { recursive: true, force: true }); });

  it("writes the case, its round and its findings together", () => {
    expect(store.commitCase({ expected: null, next: running, round })).toBe(true);
    expect(store.commitCase({ expected: running, next: passed, round: { ...round, result: "{}", endedAt: at(5) }, findings: [finding] })).toBe(true);
    expect(store.getCase("rev-1")).toMatchObject({ status: "pass" });
    expect(store.getRound("rev-1", 1)).toMatchObject({ result: "{}", endedAt: at(5) });
    expect(store.getFinding("rev-1", "F1")?.status).toBe("open");
  });

  it("writes nothing once the case has moved on", () => {
    store.commitCase({ expected: null, next: running, round });
    const skipped: CaseRecord = { ...running, status: "skipped", round: 2, updatedAt: at(3) };
    expect(store.commitCase({ expected: running, next: skipped })).toBe(true);

    expect(store.commitCase({ expected: running, next: passed, round: { ...round, result: "{}", endedAt: at(5) }, findings: [finding] })).toBe(false);
    expect(store.commitCase({ expected: null, next: passed })).toBe(false);
    expect(store.getCase("rev-1")).toMatchObject({ status: "skipped", round: 2 });
    expect(store.getRound("rev-1", 1)).toMatchObject({ result: null, endedAt: null });
    expect(store.listFindings("rev-1")).toEqual([]);
  });

  it("can be repeated without changing the result", () => {
    const change = { expected: running, next: passed, round: { ...round, result: "{}", endedAt: at(5) }, findings: [finding] };
    expect([store.commitCase({ expected: null, next: running, round }), store.commitCase({ expected: null, next: running, round })]).toEqual([true, true]);
    expect(store.commitCase(change)).toBe(true);
    store.recordDispute("rev-1", "F1", "not a bug");
    expect(store.commitCase(change)).toBe(true);
    expect(store.getCase("rev-1")).toMatchObject({ status: "pass", updatedAt: at(5) });
    expect(store.getFinding("rev-1", "F1")?.dispute).toBe("not a bug");
  });

  it("rolls back as a whole when one part cannot be written", () => {
    store.commitCase({ expected: null, next: running, round });
    const broken = { ...finding, claim: undefined } as unknown as FindingRecord;
    expect(() => store.commitCase({ expected: running, next: passed, findings: [finding, broken] })).toThrow();
    expect(store.getCase("rev-1")).toMatchObject({ status: "running" });
    expect(store.listFindings("rev-1")).toEqual([]);
  });

  it("closes only the open round of the same run", () => {
    store.commitCase({ expected: null, next: running, round });
    store.closeRound({ ...round, startedAt: at(1) }, " [superseded]");
    expect(store.getRound("rev-1", 1)?.endedAt).toBeNull();
    store.closeRound(round, " [superseded]");
    store.closeRound(round, " [superseded]");
    expect(store.getRound("rev-1", 1)).toMatchObject({ reason: "Full review [superseded]", endedAt: expect.any(String) });
  });

  it("records a dispute without touching the finding's status", () => {
    store.commitCase({ expected: null, next: running, findings: [{ ...finding, status: "resolved" }] });
    store.recordDispute("rev-1", "F1", "not a bug");
    expect(store.getFinding("rev-1", "F1")).toMatchObject({ status: "resolved", dispute: "not a bug" });
  });

  it("is the only way commands and the panel write results", () => {
    // Opening a round is not a result, so the worker loop may still do that.
    const offenders = readdirSync("src/apps", { recursive: true, encoding: "utf8" })
      .map((file) => file.replaceAll("\\", "/"))
      .filter((file) => /\.tsx?$/.test(file))
      .filter((file) => (file === "cli/commands/review-helpers.ts" ? /\.upsert(?:Case|Finding)\(/ : /\.upsert(?:Case|Round|Finding)\(/)
        .test(readFileSync(join("src/apps", file), "utf8")));
    expect(offenders).toEqual([]);
  });
});
