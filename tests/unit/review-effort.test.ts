import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { OrcaCliPort } from "../../src/adapters/orca-cli/index.js";
import { runCli } from "../../src/apps/cli/index.js";
import { isInterrupted } from "../../src/kernel/round-outcome.js";
import type { RoundRecord } from "../../src/ports/store.js";
import { planProject } from "../helpers/plan-project.js";
import type { OrcaScript, WorkerAnswer } from "../parity/sandbox.js";

const cleanup: (() => void)[] = [];
afterEach(() => {
  vi.unstubAllEnvs();
  while (cleanup.length) cleanup.pop()!();
});

const policy = `roles:
  reviewer:
    - { agent: codex, model: gpt-6.2-astra, effort: high }
rules:
  - when: { risk: L0, lines_changed: "< 20" }
    then: { action: review, effort: medium }
  - default:
    then: { action: review }
`;
const model = { agent: "codex", model: "gpt-6.2-astra", family: "openai", efforts: ["medium", "high"] } as const;
const chat = "orca_session_id:reviewer";
const file = "src/changes.ts";
const lines = (count: number) => ({ [file]: Array.from({ length: count }, (_, n) => `export const item${n} = ${n};\n`).join("") });
const block = {
  verdict: "BLOCK", head_sha: "<HEAD>", summary: "Missing exports", resolved_prior_ids: [],
  findings: [{ id: "F1", severity: "blocker", file, line: 1, claim: "Missing exports", acceptance_criteria: "Export remaining entries", evidence: "Only five entries", repro: null, prior_id: null }],
};
const pass = { verdict: "PASS", head_sha: "<HEAD>", summary: "Fixed", findings: [], resolved_prior_ids: ["F1"] };

async function prepareReReview(count: number, state: "done" | "closed", replies: WorkerAnswer[]) {
  const fixture = new URL("../parity/fakes/orca.mjs", import.meta.url).href;
  const command = (name: string) => `process.argv.splice(2, 0, "${name}"); import(${JSON.stringify(fixture)});`;
  const p = planProject(cleanup, { policy, model, files: { orchestration: command("orchestration"), agent: command("agent") } });
  vi.stubEnv("HOME", p.box);
  vi.stubEnv("USERPROFILE", p.box);
  vi.stubEnv("PARITY_BOX", p.box);
  const cli = new OrcaCliPort({ cliBin: process.execPath, defaultCwd: p.root });
  p.ctx.orca.workerStart = cli.workerStart.bind(cli);
  p.ctx.orca.workerRead = cli.workerRead.bind(cli);
  p.ctx.orca.workerRelease = cli.workerRelease.bind(cli);
  p.ctx.orca.workerStop = cli.workerStop.bind(cli);
  p.ctx.orca.listAgents = cli.listAgents.bind(cli);
  const configure = (status: string) => {
    const script: OrcaScript = {
      version: "1.4.325", hosts: { local: { worktreeAgents: [{ ...model, state: status, orcaSessionId: "reviewer", sessionId: "provider-1" }] } },
      answers: { review: [{ answer: block, receipt: { terminal: chat } }, ...replies] },
    };
    writeFileSync(join(p.box, "orca.json"), JSON.stringify(script));
  };
  const base = p.git("rev-parse", "origin/main");
  configure("done");
  const before = p.commit(lines(5));
  const first = await p.run(["review", "--from", "term_caller"]);
  expect(first).toMatchObject({ result: "BLOCK", exit: 1, round: 1 });
  configure(state);
  const after = p.commit(lines(count));
  return { p, base, before, after, first };
}

async function reReview(count: number, state: "done" | "closed", replies: WorkerAnswer[] = [{ answer: pass }]) {
  const { p, base, before, after, first } = await prepareReReview(count, state, replies);
  const second = await p.run(["review", "--from", "term_caller"]);
  const calls: { op: string; argv: string[] }[] = readFileSync(join(p.box, "orca.jsonl"), "utf8").trim().split("\n").map(line => JSON.parse(line));
  const starts = calls.filter(c => c.op === "orchestration worker-start").map(c => c.argv);
  const rounds = p.store(s => s.listRounds(first.caseId));
  expect(starts).toHaveLength(2);
  expect(starts[0]).toEqual(expect.arrayContaining(["--agent", model.agent, "--model", model.model, "--effort", "medium"]));
  expect(rounds).toMatchObject([
    { headSha: before, agent: model.agent, model: model.model, effort: "medium", terminalHandle: chat },
    { headSha: after, agent: model.agent, model: model.model },
  ]);
  expect(JSON.parse(rounds[0]!.result!)).toMatchObject({ base_sha: base, verdict: "BLOCK" });
  const why = await p.run(["why", after]);
  return { p, base, before, caseId: first.caseId, second, argv: starts[1]!, round: rounds[1]!, why: why.data, calls };
}

it.each([
  [25, "done", "high", false],
  [10, "done", "medium", true],
  [25, "closed", "high", false],
] as const)("dispatches the selected effort for 5 to %i lines with a %s chat", async (count, state, effort, reuse) => {
  const { p, base, before, caseId, second, argv, round, why } = await reReview(count, state);
  expect(second).toMatchObject({ exit: 0, result: "PASS", caseId, round: 2,
    data: { reusedSession: reuse, scope: { kind: "re_review", priorSha: before }, resolvedPriorIds: ["F1"] } });
  if (reuse) {
    expect(argv[argv.indexOf("--terminal") + 1]).toBe(chat);
    for (const flag of ["--effort", "--model", "--agent"]) expect(argv).not.toContain(flag);
  } else {
    expect(argv).not.toContain("--terminal");
    expect(argv.slice(argv.indexOf("--agent"), argv.indexOf("--effort") + 2)).toEqual(["--agent", model.agent, "--model", model.model, "--effort", effort]);
  }
  expect(round.effort).toBe(effort);
  expect(JSON.parse(round.result!)).toMatchObject({ base_sha: base, requested_effort: reuse ? null : effort });
  expect(why).toMatchObject({ effort, requestedEffort: reuse ? null : effort, effectiveEffort: null });
  const text = await runCli(["why", caseId], { ...p.ctx, reviewProgress: () => {} });
  expect(text.plainText).toContain(`selected ${effort} · ${reuse ? "no new request" : "requested high"} · effective effort unconfirmed`);
  const original = await p.run(["why", before]);
  expect(original.data).not.toHaveProperty("requestedEffort");
  expect(original.data).not.toHaveProperty("effectiveEffort");
});

it("keeps a retained chat's empty opening request through a successful correction", async () => {
  const { second, round, why } = await reReview(10, "done", [{ answer: "invalid" }, { answer: pass }]);
  expect(second).toMatchObject({ exit: 0, result: "PASS" });
  expect(JSON.parse(round.result!)).toMatchObject({ attempts: 2, requested_effort: null });
  expect(why).toMatchObject({ effort: "medium", requestedEffort: null, effectiveEffort: null });
});

it("keeps the effort request when a fresh re-review worker fails", async () => {
  const { second, round, why } = await reReview(25, "done", [{ outcome: "failed" }]);
  expect(second).toMatchObject({ exit: 10, result: "ORCA_WORKER_FAILED" });
  expect(JSON.parse(round.result!)).toMatchObject({ requested_effort: "high" });
  expect(why).toMatchObject({ effort: "high", requestedEffort: "high", effectiveEffort: null });
});

it("rotates when one chat's earlier selections conflict, even if its latest pick matches", async () => {
  const { p, caseId, second, round } = await reReview(10, "done", [{ answer: block }, { answer: pass }]);
  expect(second).toMatchObject({ result: "BLOCK", round: 2 });
  // Recreate a pre-fix row that recorded a different selection on the original handle.
  p.store(s => s.upsertRound({ ...round, effort: "high", result: JSON.stringify({ ...JSON.parse(round.result!), requested_effort: undefined }) }));
  const head = p.commit(lines(25));
  const third = await p.run(["review", "--from", "term_caller"]);
  expect(third).toMatchObject({ result: "PASS", caseId, round: 3, data: { reusedSession: false } });
  expect((await p.run(["why", head])).data).toMatchObject({ effort: "high", requestedEffort: "high", effectiveEffort: null });
});

it.each([[10, null], [25, "high"]] as const)("keeps the opening request when the correction fails at %i lines", async (count, request) => {
  const { second, round, why, calls } = await reReview(count, "done", [{ answer: "invalid" }, { start: "failed" }]);
  expect(second).toMatchObject({ exit: 10, result: "ORCA_DISPATCH_FAILED" });
  expect(calls.filter(c => c.op === "orchestration send")).toHaveLength(1);
  expect(round.endedAt).not.toBeNull();
  expect(JSON.parse(round.result!)).toEqual({ requested_effort: request });
  expect(why).toMatchObject({ requestedEffort: request, effectiveEffort: null });
});

it.each([[10, null], [25, "high"]] as const)("retains the opening request after interruption at %i lines", async (count, request) => {
  const { p, first: { caseId }, after } = await prepareReReview(count, "done", [{ answer: "invalid" }, { answer: pass }]);
  const prior = p.store(s => s.getCase(caseId)!), waiting: RoundRecord[] = [];
  await runCli(["review", "--from", "term_caller"], { ...p.ctx, reviewProgress(line) {
    if (line.startsWith("Waiting for reviewer")) waiting.push(p.store(s => s.getRound(caseId, 2)!));
  } });
  // Replay each in-flight row through the same store close used on exit.
  expect(waiting).toHaveLength(2);
  for (const pending of waiting) {
    p.store(s => {
      s.upsertCase(prior);
      s.beginRunningCase({ ...prior, status: "running", round: 2, updatedAt: pending.startedAt });
      s.upsertRound(pending);
    });
    const ended = p.store(s => s.getRound(caseId, 2)!);
    expect(ended.endedAt).not.toBeNull();
    expect(isInterrupted(ended)).toBe(true);
    expect(p.store(s => s.getCase(caseId))).toMatchObject({ status: "block", round: 1 });
    expect((await p.run(["why", after])).data).toMatchObject({ status: "unknown", requestedEffort: request, effectiveEffort: null });
  }
});
