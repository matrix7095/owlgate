import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { OrcaCliPort, workerStartResult } from "../../src/adapters/orca-cli/index.js";
import { runCli } from "../../src/apps/cli/index.js";
import { planProject } from "../helpers/plan-project.js";
import type { OrcaScript, WorkerAnswer } from "../parity/sandbox.js";

const cleanup: (() => void)[] = [];
afterEach(() => {
  vi.unstubAllEnvs();
  while (cleanup.length) cleanup.pop()!();
});

const finding = { id: "F1", severity: "minor", file: "src/a.ts", line: 1, claim: "Typo", evidence: "line 1", repro: null };
const malformed = { verdict: "PASS", head_sha: "<HEAD>", summary: "Check spelling", findings: [finding], resolved_prior_ids: [] };
const corrected = { ...malformed, findings: [{ ...finding, prior_id: null }] };
const blocked = { ...malformed, verdict: "BLOCK", findings: [{ ...finding, severity: "blocker", acceptance_criteria: "Repair the defect", prior_id: null }] };
type Call = { op: string; argv: string[]; spec?: string };
const flag = (call: Call, name: string) => {
  const index = call.argv.indexOf(name);
  if (index < 0) throw new Error(`${call.op} missing ${name}`);
  return call.argv[index + 1]!;
};
const answerPath = (call: Call) => /conclusion_path:\s*`([^`]+)`/.exec(call.spec!)![1]!;

async function review(steps: WorkerAnswer[], supervised = true) {
  // Run the parity CLI through Node on all platforms, including ones without executable shebangs.
  const fixture = new URL("../parity/fakes/orca.mjs", import.meta.url).href;
  const p = planProject(cleanup, { files: { orchestration: `process.argv.splice(2, 0, "orchestration"); import(${JSON.stringify(fixture)});` } });
  const head = p.commit({ "src/a.ts": "changed\n" });
  const script: OrcaScript = { version: "1.4.325", supervised, hosts: { local: {} }, answers: { review: steps } };
  writeFileSync(join(p.box, "orca.json"), JSON.stringify(script));
  vi.stubEnv("PARITY_BOX", p.box);
  const cli = new OrcaCliPort({ cliBin: process.execPath, defaultCwd: p.root });
  p.ctx.orca.workerStart = cli.workerStart.bind(cli);
  p.ctx.orca.workerRead = cli.workerRead.bind(cli);
  p.ctx.orca.workerRelease = cli.workerRelease.bind(cli);
  p.ctx.orca.workerStop = cli.workerStop.bind(cli);
  const result = await p.run(["review", "--from", "term_caller"]);
  const calls: Call[] = readFileSync(join(p.box, "orca.jsonl"), "utf8").trim().split("\n").map(line => JSON.parse(line));
  const starts = calls.filter(c => c.op === "orchestration worker-start" || c.op === "orchestration send");
  const released = calls.filter(c => c.op === "orchestration worker-release" || c.op === "orchestration worker-stop").map(c => flag(c, "--dispatch"));
  const round = p.store(s => s.getRound(result.caseId, 1));
  return { result, head, starts, released, round, calls };
}

it.each([
  ["PASS", corrected, 0, { state: "starting", delivery: "follow_up", terminal: "term_worker_1" }],
  ["BLOCK", blocked, 1, { state: "ready", delivery: "reopened", terminal: "term_reopened" }],
] as const)("judges a supervised correction as %s on the same SHA and round", async (verdict, answer, exit, receipt) => {
  const { result, head, starts, released, round } = await review([{ answer: malformed }, { answer, receipt }]);
  expect(result, result.error?.message).toMatchObject({ exit, result: verdict, round: 1, statuses: ["pending", verdict === "PASS" ? "success" : "failure"] });
  expect(starts.map(c => c.op)).toEqual(["orchestration worker-start", "orchestration send"]);
  const [initial, next] = [starts[0]!, starts[1]!];
  expect(initial.argv).toContain("--agent");
  expect(next.argv).toEqual(expect.arrayContaining(["--body-file", "--subject", "--retry-request"]));
  expect(flag(next, "--to")).toBe("dispatch:dispatch_1");
  expect(flag(next, "--type")).toBe("handoff");
  expect(flag(next, "--run")).toBe("run_1");
  expect(flag(next, "--from")).toBe("term_caller");
  expect(flag(next, "--environment")).toBe("local");
  expect(flag(next, "--retry-request")).not.toBe(flag(initial, "--retry-request"));
  for (const arg of ["--terminal", "--on", "--agent", "--model", "--effort"]) expect(next.argv).not.toContain(arg);
  expect(next.spec).toContain("must have required property 'prior_id'");
  for (const call of starts) {
    expect(call.spec).toContain(head);
    expect(call.spec).toContain(result.caseId);
  }
  expect(answerPath(next)).not.toBe(answerPath(initial));
  expect(readFileSync(flag(initial, "--spec-file"), "utf8")).toBe(initial.spec);
  expect(JSON.parse(readFileSync(answerPath(initial), "utf8"))).toEqual({ ...malformed, head_sha: head });
  expect(round).toMatchObject({
    headSha: head, orcaRunId: "run_1", orcaTaskId: "task_2", orcaDispatchId: "dispatch_2", terminalHandle: receipt.terminal,
    agent: flag(initial, "--agent"), model: flag(initial, "--model"), effort: flag(initial, "--effort"),
  });
  expect(JSON.parse(round!.result!)).toMatchObject({ verdict, head_sha: head, attempts: 2, findings: answer.findings });
  expect(released).toEqual(["dispatch_1", "dispatch_2"]);
});

it("ignores a valid answer written late to the original path", async () => {
  const p = planProject(cleanup);
  const head = p.commit({ "src/a.ts": "changed\n" });
  p.state.review = { findings: [finding] };
  p.state.during = () => {
    if (p.starts.length === 2) {
      const original = /conclusion_path:\s*`([^`]+)`/.exec(p.specs[0]!)![1]!;
      writeFileSync(original, JSON.stringify({ ...corrected, head_sha: head }));
    }
  };
  const result = await p.run(["review"]);
  expect(result).toMatchObject({ exit: 3, result: "INVALID_CONCLUSION", dispatched: 2 });
  expect(result.statuses).not.toContain("success");
});

it.each([
  ["missing", {}],
  ["malformed", { answer: malformed }],
  ["wrong SHA", { answer: { ...corrected, head_sha: "f".repeat(40) } }],
  ["inconsistent verdict", { answer: { ...blocked, verdict: "PASS" } }],
] as const)("refuses a correction with a missing or invalid result (%s) without another retry", async (_kind, step) => {
  const { result, starts, round } = await review([{ answer: malformed }, step]);
  expect(result).toMatchObject({ exit: 3, result: "INVALID_CONCLUSION" });
  expect(result.statuses).not.toContain("success");
  expect(starts).toHaveLength(2);
  expect(JSON.parse(round!.result!)).not.toHaveProperty("verdict");
});

it.each([
  ["mail only", { start: "mail" }],
  ["foreign parent", { receipt: { followUpOf: "unowned", state: "starting" } }],
  ["refused send", { start: "failed" }],
] as const)("does not adopt, replay or release a correction with a %s receipt", async (_kind, step) => {
  const { result, starts, released, round, calls } = await review([{ answer: malformed }, { answer: corrected, ...step }]);
  expect(result).toMatchObject({ exit: 10, result: "ORCA_DISPATCH_FAILED" });
  expect(result.statuses).not.toContain("success");
  expect(starts.map(c => c.op)).toEqual(["orchestration worker-start", "orchestration send"]);
  expect(result.error?.message).toContain(`request-show --request ${flag(starts[1]!, "--retry-request")}`);
  expect(calls.filter(c => c.op === "orchestration worker-read").map(c => flag(c, "--dispatch"))).toEqual(["dispatch_1"]);
  expect(released).not.toContain("dispatch_2");
  expect(round?.orcaDispatchId).toBe("dispatch_1");
});

it("only observes a recoverable unknown correction with the same reviewer and a new assignment", () => {
  const followUpOf = { taskId: "task_1", dispatchId: "dispatch_1" };
  const identity = { agent: "codex", model: "m", effort: "high", runId: "run_1", terminal: "term_1" } as const;
  const req = { ...identity, followUpOf, specPath: "spec.md" };
  const parse = (over: object) => workerStartResult({
    exitCode: 0, signal: null, timedOut: false, stderr: "",
    stdout: JSON.stringify({ ok: true, result: {
      ...identity, state: "start_unknown", delivery: "follow_up", followUpOf: "dispatch_1", dispatchId: "dispatch_2", taskId: "task_2", ...over,
    } }),
  }, req);
  expect(parse({})).toMatchObject({ recoverableStartUnknown: true, dispatchId: "dispatch_2" });
  for (const change of [
    { runId: "other" }, { taskId: "task_1" }, { dispatchId: "dispatch_1" }, { delivery: "started_fresh" },
    { agent: "other" }, { model: "other" }, { effort: "low" }, { terminal: "other" }, { followUpOf: undefined },
  ]) {
    const result = parse(change);
    expect(result.recoverableStartUnknown).toBe(false);
    expect(result.dispatchId).toBeUndefined();
  }
});

it.each(["ready", "starting"])("uses one ordinary %s dispatch for a valid answer", async state => {
  const { result, starts, released } = await review([{ answer: corrected, receipt: { state } }], false);
  expect(result).toMatchObject({ exit: 0, result: "PASS" });
  expect(starts.map(c => c.op)).toEqual(["orchestration worker-start"]);
  expect(released).toEqual(["dispatch_1"]);
});

it.each(["dispatch", "validation"])("refuses a valid correction if the round deadline passes during %s", async phase => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const p = planProject(cleanup);
  p.commit({ "src/a.ts": "changed\n" });
  p.state.review = { findings: [finding] };
  const expire = () => vi.setSystemTime(Date.now() + 61_000);
  p.state.during = () => {
    if (p.starts.length === 1) p.state.review = { findings: corrected.findings };
    else if (phase === "dispatch") expire();
  };
  let validations = 0;
  const result = await runCli(["review", "--timeout", "1"], {
    ...p.ctx,
    progress(line) {
      if (line !== "Validating reviewer response") return;
      validations += 1;
      if (validations === 2) expire();
    },
  });
  expect(p.starts).toHaveLength(2);
  expect(validations).toBe(phase === "dispatch" ? 1 : 2);
  expect(result).toMatchObject({ exitCode: 10, output: { error: { code: "REVIEW_TIMEOUT" } } });
  expect(p.statuses).not.toContain("success");
});
