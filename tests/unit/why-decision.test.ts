import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { SqliteV1Store } from "../../src/adapters/sqlite/store.js";
import { runCli } from "../../src/apps/cli/index.js";
import { makeCaseRecord, makeRoundRecord } from "../../src/usecases/records.js";

let store: SqliteV1Store, ctx: { cwd: string; v1DbPath: string };
beforeEach(() => {
  const cwd = mkdtempSync(join(tmpdir(), "og-why-decision-"));
  ctx = { cwd, v1DbPath: join(cwd, "ledger.sqlite") };
  store = new SqliteV1Store(ctx.v1DbPath);
});
afterEach(() => {
  store.close();
  rmSync(ctx.cwd, { recursive: true, force: true });
});

const reason = "Oracle L1 decide (Which helper?)";
function record(caseId: string, status: "decided" | "human" = "decided") {
  const row = makeCaseRecord({ caseId, role: "oracle", kind: "decide", status, round: 1,
    repo: "org/tools", branch: "topic", worktreePath: ctx.cwd });
  store.upsertCase(row);
  return row.createdAt;
}

it("explains only the requested decision from the morning report without changing the ledger", async () => {
  const rows = (["pending", "accepted", "rolled_back"] as const).map((reviewStatus, i) => {
    const caseId = `dec-${i}`, createdAt = record(caseId), optionId = `helper-${i}`;
    const rationale = `Reuse fixture ${i}\nwithout another service`, compensationSummary = `Restore fixture ${i}`;
    const compensationJson = JSON.stringify({ kind: "command", summary: compensationSummary, command: "private-command" });
    store.upsertDelegationDecision({ caseId, route: "oracle", leaseId: null, optionId, rationale, confidence: "high",
      reviewStatus, reviewedAt: reviewStatus === "pending" ? null : createdAt, createdAt, compensationJson });
    return { caseId, optionId, rationale, reviewStatus, confidence: "high", compensationSummary };
  });
  const version = () => store.db.prepare("PRAGMA data_version").get(), before = version();
  const report = await runCli(["report"], ctx);
  expect(report.plainText).toContain("owlgate why dec-0");
  expect(report.output.data?.["attention"]).toMatchObject([{ status: "pending", next: "owlgate why dec-0" }]);
  for (const { caseId, ...decision } of rows) {
    const text = await runCli(["why", caseId], { ...ctx, reviewProgress: () => {} });
    const json = await runCli(["why", caseId, "--json"], ctx);
    expect(json.exitCode).toBe(0);
    expect(json.output.data).toMatchObject({ caseId, status: "decided", action: "decided" });
    expect(json.output.data?.["delegationDecision"]).toEqual(decision);
    expect(text.output.data).toEqual(json.output.data);
    expect(text.plainText).toContain(`Chosen option: ${decision.optionId} · Review: ${decision.reviewStatus}`);
    expect(text.plainText).toContain(decision.rationale.replace("\n", " "));
    expect(text.plainText).toContain(`Confidence: ${decision.confidence}`);
    expect(text.plainText).toContain(decision.compensationSummary);
    expect(JSON.stringify([text, json])).not.toContain("private-command");
  }
  expect(version()).toEqual(before);
});

it("keeps incomplete evidence readable without disclosing raw compensation or attaching it to a SHA", async () => {
  const caseId = "dec-old", createdAt = record(caseId), headSha = "a".repeat(40);
  store.upsertRound(makeRoundRecord({ caseId, reason, round: 1, trigger: "manual", headSha, startedAt: createdAt, endedAt: createdAt }));
  store.upsertDelegationDecision({ caseId, route: "oracle", leaseId: null, optionId: "first", rationale: null,
    confidence: null, compensationJson: "{private-fragment", reviewStatus: "accepted", reviewedAt: createdAt, createdAt });
  const result = await runCli(["why", caseId], { ...ctx, reviewProgress: () => {} });
  expect(result.output.data).toMatchObject({ reason, delegationDecision: { optionId: "first", reviewStatus: "accepted",
    confidence: null, rationale: null, compensationSummary: null } });
  expect(JSON.stringify(result)).not.toContain("private-fragment");
  const commit = await runCli(["why", headSha, "--json"], ctx);
  expect(commit.output.data).toMatchObject({ caseId, reason, caseStatus: "decided" });
  expect(commit.output.data).not.toHaveProperty("delegationDecision");
});

it("keeps the owner's question open when a choice was escalated", async () => {
  const caseId = "dec-human", startedAt = record(caseId, "human");
  const result = JSON.stringify({ result: "ESCALATE_HUMAN", summary: "Which helper?", recommendation: "reuse",
    owner_options: [{ id: "reuse", label: "Reuse it" }, { id: "inline", label: "Inline it" }] });
  store.upsertRound(makeRoundRecord({ caseId, reason, round: 1, trigger: "manual", startedAt, endedAt: startedAt, result }));
  const reply = await runCli(["why", caseId], { ...ctx, reviewProgress: () => {} });
  expect(reply.output.data).toMatchObject({ status: "human", question: "Which helper?", askOwner: { recommendation: "reuse" } });
  expect(reply.plainText).toContain("[reuse] (recommended) Reuse it");
  expect(reply.output.data).not.toHaveProperty("delegationDecision");
});

it("does not infer a review status from a legacy round without a decision row or table", async () => {
  const caseId = "dec-legacy", startedAt = record(caseId);
  store.upsertRound(makeRoundRecord({ caseId, reason, round: 1, trigger: "manual", startedAt, endedAt: startedAt,
    result: JSON.stringify({ result: "DECIDE", option_id: "unconfirmed" }) }));
  const reply = await runCli(["why", caseId, "--json"], ctx);
  expect(reply.output.data).toMatchObject({ caseId, reason, status: "decided" });
  expect(reply.output.data).not.toHaveProperty("delegationDecision");
  store.db.exec("DROP TABLE delegation_decisions");
  expect(await runCli(["why", caseId, "--json"], ctx)).toEqual(reply);
});
