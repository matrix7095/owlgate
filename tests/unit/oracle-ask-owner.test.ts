import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createGitRepoTemplate } from "../helpers/git-template.js";
import { runGit } from "../../src/adapters/git/index.js";
import { SqliteV1Store } from "../../src/adapters/sqlite/store.js";
import { runCli } from "../../src/apps/cli/index.js";
import { m } from "../../src/apps/plugin/i18n/index.js";
import { buildOracleDecideSpec, buildOraclePlanSpec } from "../../src/kernel/oracle-specs.js";
import { enforcePlanConvergenceFreeze } from "../../src/kernel/plan-convergence.js";
import { validateOracleConclusionSemantics } from "../../src/kernel/oracle-check.js";
import { enforcePlanRubricSeverityCap } from "../../src/kernel/rubrics.js";
import type { OracleConclusion } from "../../src/contracts/index.js";
import type { OrcaPort } from "../../src/ports/orca.js";
import type { ForgePort } from "../../src/ports/forge.js";

const cleanup: (() => void)[] = [];
afterEach(() => { while (cleanup.length) cleanup.pop()!(); });

const options = [
  { id: "trial", label: "Events with polling fallback", tradeoffs: "Two paths for two weeks", reversible: true },
  { id: "reject", label: "Keep polling", tradeoffs: "Keep maintaining polling", reversible: true },
];
const askOwner = (extra: Partial<OracleConclusion> = {}): OracleConclusion => ({
  kind: "plan", result: "ASK_OWNER", summary: "Raises the minimum Orca version.", ask_owner_reason: "user_cost",
  recommendation: "trial", confidence: "medium", owner_options: options, if_no_decision: "Nothing changes.", ledger: "removed: polling",
  findings: [], resolved_prior_ids: [], ...extra,
});
const blocker = { id: "P1", severity: "blocker" as const, section: null, claim: "Rollback missing", acceptance_criteria: "Add rollback", prior_id: null };
const approval = { kind: "plan", result: "APPROVE", summary: "Within the decision.", findings: [], resolved_prior_ids: [] };
const stop = { kind: "plan", result: "NO_CHANGE", summary: "Polling still works.", revisit_when: "Polling no longer works.", findings: [], resolved_prior_ids: [] };

function project(conclusions: () => object, policyExtra = "") {
  const stateDir = mkdtempSync(join(tmpdir(), "og-ask-owner-"));
  const tpl = createGitRepoTemplate({ files: { "src/a.ts": "a\n", ...(policyExtra ? { ".owlgate/policy.yaml": `version: 1\n${policyExtra}` } : {}) } });
  cleanup.push(tpl.cleanup, () => rmSync(stateDir, { recursive: true, force: true }));
  const cwd = tpl.dir, v1DbPath = join(stateDir, "ledger.sqlite");
  runGit(cwd, ["update-ref", "refs/remotes/origin/main", "HEAD"]);
  runGit(cwd, ["switch", "-qc", "feature"]);
  const specs: string[] = [];
  const forge: ForgePort = { kind: "github", setCommitStatus: async () => ({ ok: true }), getPullRequest: async () => null };
  const orca: Partial<OrcaPort> = {
    listInstalledAgents: async () => [{ id: "codex", name: "Codex" }, { id: "claude", name: "Claude" }],
    listModels: async a => a === "claude" ? [{ agent: "claude", model: "claude-opus-5-5", family: "claude" }] : [{ agent: "codex", model: "gpt-6.2-astra", family: "openai" }],
    listAgents: async () => [{ agent: "claude", state: "working" }],
    showTerminal: async handle => ({ handle, status: "running" }), closeTerminal: async handle => ({ handle, ok: true }),
    workerStart: async req => {
      const spec = readFileSync(req.specPath, "utf8");
      specs.push(spec);
      writeFileSync(/conclusion_path:\s*`([^`]+)`/.exec(spec)![1]!, JSON.stringify(conclusions()));
      return { status: "ready", recoverableStartUnknown: false, runId: req.runId ?? "run_a", taskId: "task_a", dispatchId: "dispatch_a", terminal: "term_a", state: "ready", keptOpen: true, notes: [] };
    },
    workerRead: async req => ({ ok: true, dispatchId: req.dispatchId, workerState: "succeeded", dispatchState: "completed", activity: "done", outcome: "succeeded", attention: [] }),
  };
  const ctx = { cwd, stateDir, v1DbPath, env: { OWLGATE_GLOBAL_POLICY_PATH: join(stateDir, "absent") }, forge, orca, pollIntervalMs: 5 };
  const plan = join(stateDir, "plan.md");
  writeFileSync(plan, "# Plan\nUse Orca events.\n");
  return { ctx, plan, specs, stateDir, cli: (...args: string[]) => runCli([...args, "--json"], ctx), text: (...args: string[]) => runCli(args, ctx) };
}

describe("ASK_OWNER validation", () => {
  const plan = { kind: "plan" as const };
  it("accepts a complete owner question and rejects incomplete ones", () => {
    expect(validateOracleConclusionSemantics(askOwner(), plan).ok).toBe(true);
    expect(validateOracleConclusionSemantics(askOwner({ findings: [blocker] }), plan).ok).toBe(true);
    for (const bad of [
      askOwner({ ask_owner_reason: null }), askOwner({ owner_options: [options[0]!] }),
      askOwner({ owner_options: [options[0]!, { ...options[1]!, id: "trial" }] }), askOwner({ recommendation: "adopt" }),
      askOwner({ if_no_decision: " " }), askOwner({ owner_options: [{ ...options[0]!, id: " " }, options[1]!], recommendation: "reject" }),
      askOwner({ findings: [blocker, { ...blocker }] }), askOwner({ findings: [{ ...blocker, acceptance_criteria: null }] }),
    ]) expect(validateOracleConclusionSemantics(bad, plan).ok).toBe(false);
  });

  it("keeps decide escalations backward compatible and consistent", () => {
    const ctx = { kind: "decide" as const, validOptionIds: ["trial", "reject"] };
    expect(validateOracleConclusionSemantics({ kind: "decide", result: "ESCALATE_HUMAN", rationale: "unsure" }, ctx).ok).toBe(true);
    expect(validateOracleConclusionSemantics({ kind: "decide", result: "ESCALATE_HUMAN", owner_options: options, recommendation: "trial", ask_owner_reason: "low_confidence", if_no_decision: "Wait." }, ctx).ok).toBe(true);
    expect(validateOracleConclusionSemantics({ kind: "decide", result: "ESCALATE_HUMAN", owner_options: options, recommendation: "other" }, ctx).ok).toBe(false);
    expect(validateOracleConclusionSemantics({ kind: "decide", result: "ESCALATE_HUMAN", owner_options: options }, { kind: "decide", validOptionIds: ["a", "b"] }).ok).toBe(false);
    expect(validateOracleConclusionSemantics({ kind: "arbitrate", result: "RULED", rulings: [{ finding_id: "F1", ruling: "upheld", reason: "r" }], owner_options: options }, { kind: "arbitrate", openFindingIds: ["F1"] }).ok).toBe(false);
  });
});

describe("ASK_OWNER survives verdict rewrites", () => {
  it("keeps the result through the advisory rubric cap and the convergence freeze", () => {
    const rubric = [{ doc: { id: "owlgate/responsibility-ledger" }, enforcement: "advisory" }] as never;
    const capped = enforcePlanRubricSeverityCap(askOwner({ findings: [{ ...blocker, rubric_id: "owlgate/responsibility-ledger" }] }), rubric);
    expect(capped.conclusion.result).toBe("ASK_OWNER");
    const frozen = enforcePlanConvergenceFreeze(askOwner({ findings: [{ ...blocker, id: "P9" }] }), {
      round: 2, planDiff: null, priorOpenBlockers: [], priorNonBlockers: [{ id: "P9", severity: "major", section: null, claim: "x", acceptanceCriteria: null }],
      reservedFindingIds: ["P9"],
    } as never);
    expect(frozen.conclusion.result).toBe("ASK_OWNER");
    expect(frozen.conclusion.findings?.map((f) => f.id)).not.toContain("P9");
    expect(frozen.rekeyedIds.length + frozen.downgraded.length).toBeGreaterThan(0);
  });

  it("renders the ordered verdict rule on every round and in decide specs", () => {
    const base = { template: readFileSync("prompts/oracle-plan.md", "utf8"), caseId: "plan-1", repo: "r", branch: "b", planPath: "/p.md", planHash: "h", conclusionPath: "/c.json" };
    for (const round of [1, 2]) {
      const spec = buildOraclePlanSpec({ ...base, round, planMaxRounds: 2 } as never);
      expect(spec).toContain("regardless of other findings");
      expect(spec).toContain("owner_options");
      expect(spec).not.toContain('Rules: `result` MUST be `"REVISE"` iff');
    }
    const decide = buildOracleDecideSpec({ template: readFileSync("prompts/oracle-decide.md", "utf8"), caseId: "d", conclusionPath: "/c.json", question: "q", options: [{ id: "a" }, { id: "b" }] } as never);
    expect(decide).toContain("owner_options");
    expect(decide).toContain("ask_owner_reason");
  });
});

describe("oracle plan with ASK_OWNER", () => {
  it.each([["round 1", ""], ["final round", "oracle:\n  plan_max_rounds: 1\n"]])("stops for the owner at %s", async (_label, policy) => {
    const p = project(() => askOwner({ findings: [blocker] }), policy);
    const res = await p.cli("oracle", "plan", p.plan);
    expect(res.exitCode).toBe(3);
    expect(res.output.data).toEqual(expect.objectContaining({ result: "ASK_OWNER", softLanded: false }));
    expect(res.output.data?.["commitTrailer"]).toBeUndefined();
    expect(res.output.data?.["askOwner"]).toEqual(expect.objectContaining({ reason: "user_cost", recommendation: "trial", options }));
    expect((await p.text("status", "--short")).plainText).toContain("Review the options and decide");
    const store = new SqliteV1Store(p.ctx.v1DbPath);
    try {
      const c = store.getCase(String(res.output.data?.["caseId"]))!;
      expect(c.status).toBe("human");
      expect(JSON.parse(store.getRound(c.caseId, c.round)!.result!)["result"]).toBe("ASK_OWNER");
    } finally { store.close(); }
  });

  it("hands the question to the panel and to `why` while it is open", async () => {
    let result: object = askOwner({ owner_options: [{ ...options[0]!, label: "Events with\npolling fallback" }, options[1]!] });
    const p = project(() => result), caseId = String((await p.cli("oracle", "plan", p.plan)).output.data?.["caseId"]);
    const newest = async () => ((await p.cli("status")).output.data as { pipelines: { steps: Record<string, unknown>[] }[] }).pipelines[0]!.steps[0]!;
    expect((await newest())["ownerQuestion"]).toEqual({ reason: "user_cost", recommendation: "trial", options, ifNoDecision: "Nothing changes." });
    expect((await p.cli("why", caseId)).output.data).toEqual(expect.objectContaining({ status: "human", question: "Raises the minimum Orca version.", askOwner: expect.objectContaining({ recommendation: "trial", options }) }));
    const said = (await runCli(["why", caseId], { ...p.ctx, reviewProgress: () => {} })).plainText;
    for (const line of ["Summary: Raises the minimum Orca version.", "1. [trial] (recommended) Events with polling fallback", "2. [reject] Keep polling", "If no decision: Nothing changes."]) expect(said).toContain(line);
    const report = async () => (await p.cli("report", "--project", "--days", "1")).output.data;
    expect((await p.cli("status", "--attention")).output.data).toMatchObject({ attentionCount: 1, worktrees: [{ caseId }] });
    expect(await report()).toMatchObject({ attention: [{ caseId }], humanNeeded: [{ caseId }] });
    writeFileSync(p.plan, "# Plan\nUse Orca events.\n\n## Owner decision\nOwner: \"trial\".\n");
    result = approval;
    const approved = await p.cli("oracle", "plan", p.plan);
    expect(approved.output.data).toMatchObject({ result: "APPROVE", round: 1 });
    expect(approved.output.data?.["caseId"]).not.toBe(caseId);
    expect(await newest()).not.toHaveProperty("ownerQuestion");
    expect((await p.cli("why", String(approved.output.data?.["caseId"]))).output.data).not.toHaveProperty("askOwner");
    expect((await p.cli("status", "--attention")).output.data).toMatchObject({ attentionCount: 0 });
    expect(await report()).toMatchObject({
      totalCases: 2, attention: [], humanNeeded: [],
      oracleItems: expect.arrayContaining([expect.objectContaining({ caseId, result: "ASK_OWNER", status: "human" })]),
    });
    expect((await p.cli("why", caseId)).output.data).toMatchObject({ status: "human", askOwner: { options } });
  });

  it("retires only the answered question when Oracle stops two identical plans", async () => {
    let result: object = askOwner();
    const p = project(() => result), other = join(p.stateDir, "other.md"), original = readFileSync(p.plan, "utf8");
    writeFileSync(other, original);
    const answered = String((await p.cli("oracle", "plan", p.plan)).output.data?.["caseId"]);
    const waiting = (await p.cli("oracle", "plan", other)).output.data?.["caseId"];
    const choice = m.timeline_owner_answer({ caseId: answered, ...options[1]! }, { locale: "zh-CN" });
    writeFileSync(p.plan, original + "\n## Owner decision\n" + choice + "\n");
    result = stop;
    const stopped = await p.cli("oracle", "plan", p.plan);
    expect(stopped.exitCode).toBe(1);
    expect(stopped.output.data).toMatchObject({ result: "NO_CHANGE", revisitWhen: stop.revisit_when });
    expect(stopped.output.data).not.toHaveProperty("commitTrailer");
    expect((await p.cli("oracle", "plan", other)).output.data).toMatchObject({ result: "NO_CHANGE" });
    for (const scope of [[], ["--project"]]) {
      expect((await p.cli("report", ...scope)).output.data).toMatchObject({
        totalCases: 4, attention: [{ caseId: waiting }], humanNeeded: [{ caseId: waiting }],
        oracleItems: expect.arrayContaining([
          expect.objectContaining({ caseId: answered, result: "ASK_OWNER", status: "human" }),
          expect.objectContaining({ caseId: stopped.output.data?.["caseId"], result: "NO_CHANGE", status: "decided", summary: stop.summary, revisitWhen: stop.revisit_when }),
        ]),
      });
    }
    expect((await p.cli("why", answered)).output.data).toMatchObject({ status: "human", askOwner: { options } });
  });

  it("keeps an answered question when the stop record is incomplete or inconsistent", async () => {
    let result: object = askOwner();
    const p = project(() => result), caseId = (await p.cli("oracle", "plan", p.plan)).output.data?.["caseId"];
    writeFileSync(p.plan, readFileSync(p.plan, "utf8") + '\n## Owner decision\nOwner: "reject".\n');
    result = stop;
    const stopped = await p.cli("oracle", "plan", p.plan);
    const store = new SqliteV1Store(p.ctx.v1DbPath);
    try {
      const round = store.getRound(String(stopped.output.data?.["caseId"]), 1)!;
      const saved = JSON.parse(round.result!) as Record<string, unknown>;
      expect(saved["answered_plan_questions"]).toEqual([`${caseId}/r1`]);
      store.upsertRound({ ...round, endedAt: null });
      expect((await p.cli("report")).output.data).toMatchObject({ attention: [{ caseId }], humanNeeded: [{ caseId }] });
      for (const change of [
        { summary: " " }, { revisit_when: null }, { project_source: null }, { plan_hash: "different" },
        { effective_result: "CONFIRM" }, { result: "REVISE", effective_result: "NO_CHANGE" }, { answered_plan_questions: [`${caseId}/r2`] },
      ]) {
        store.upsertRound({ ...round, result: JSON.stringify({ ...saved, ...change }) });
        expect((await p.cli("report")).output.data, JSON.stringify(change)).toMatchObject({ attention: [{ caseId }], humanNeeded: [{ caseId }] });
      }
    } finally { store.close(); }
  });

  it.each([
    ["no answer", ""],
    ["a changed plan at the same path", "# Different goal\n\n## Owner decision\nOwner: \"trial\"."],
    ["a fenced example", "## Owner decision\n```\ntrial\n```"],
    ["an incidental mention", "## Owner decision\nNo decision on the trial yet."],
    ["a bracketed mention", "## Owner decision\nNo decision on [trial] yet."],
    ["a conflicting choice", '## Owner decision\nOwner: "trial" or reject, still undecided.'],
    ["two options", "## Owner decision\n[trial] or [reject]"],
    ["another question", "## Owner decision\nOn plan-00000000 I choose (trial)."],
    ["a copied decision answer", "## Owner decision\nOn the question of dec-12345678: I choose “Events with polling fallback” (trial)."],
    ["a copied answer in Chinese for another case", "## Owner decision\ndec-12345678 的提问，我选「Keep polling」（reject）。"],
    ["a wrong round", '## Owner decision\nOwner: "trial" for CASE/r2.'],
  ])("keeps the question after approval with %s", async (_, addition) => {
    let result: object = askOwner();
    const p = project(() => result), caseId = (await p.cli("oracle", "plan", p.plan)).output.data?.["caseId"];
    writeFileSync(p.plan, readFileSync(p.plan, "utf8") + addition.replace("CASE", String(caseId)));
    result = approval;
    expect((await p.cli("oracle", "plan", p.plan)).output.data).toMatchObject({ result: "APPROVE" });
    for (const scope of [[], ["--project"]]) {
      expect((await p.cli("report", ...scope)).output.data).toMatchObject({ attention: [{ caseId }], humanNeeded: [{ caseId }] });
    }
  });

  it.each(["plan", "decide"])("checks the first %s reply through a second question and confirmation", async (source) => {
    let result: object = askOwner();
    const p = project(() => result, "oracle:\n  confirm_plans: true\n");
    const submit = async () => (await p.cli("oracle", "plan", p.plan)).output.data!;
    const append = (answer: string) => writeFileSync(p.plan, readFileSync(p.plan, "utf8") + "\n## Owner decision\n" + answer + "\n");
    const first = await submit();
    const firstId = String(first["caseId"]), replyTo = source === "plan" ? firstId : "dec-12345678";
    append(m.timeline_owner_answer({ caseId: replyTo, ...options[0]! }, { locale: "en" }));
    result = askOwner({ summary: "Also trial the change on the second host?" });
    const second = await submit();
    expect(second["result"]).toBe("ASK_OWNER");
    append(m.timeline_owner_answer({ caseId: String(second["caseId"]), ...options[1]! }, { locale: "zh-CN" }));
    result = approval;
    const pending = await submit();
    expect(pending["result"]).toBe("CONFIRM");
    const waiting = [first, second, pending].map((item) => expect.objectContaining({ caseId: item["caseId"] }));
    expect((await p.cli("report")).output.data).toMatchObject({ attention: expect.arrayContaining(waiting), humanNeeded: expect.arrayContaining(waiting) });
    append(`${pending["confirmLine"]}\n> Go ahead.`);
    expect(await submit()).toMatchObject({ caseId: pending["caseId"], result: "APPROVE" });
    expect(p.specs).toHaveLength(3);
    const remaining = source === "plan" ? [] : [{ caseId: firstId }];
    expect((await p.cli("report")).output.data).toMatchObject({ totalCases: 3, attention: remaining, humanNeeded: remaining });
  });

  it.each([["trial", true], ["No decision on [trial] yet.", false]] as const)("checks the answer before carrying it through a verified rework: %s", async (answer, answered) => {
    let result: object = askOwner();
    const p = project(() => result), caseId = (await p.cli("oracle", "plan", p.plan)).output.data?.["caseId"];
    writeFileSync(p.plan, readFileSync(p.plan, "utf8") + "\n## Owner decision\n" + answer + "\n");
    result = { kind: "plan", result: "REVISE", summary: "Rollback missing", findings: [blocker], resolved_prior_ids: [] };
    expect((await p.cli("oracle", "plan", p.plan)).output.data).toMatchObject({ result: "REVISE" });
    expect((await p.cli("report")).output.data).toMatchObject({ attention: [{ caseId }], humanNeeded: [{ caseId }] });
    writeFileSync(p.plan, readFileSync(p.plan, "utf8") + "\n## Rollback\nRestore polling.\n");
    result = { ...approval, same_plan: true, resolved_prior_ids: [blocker.id] };
    expect((await p.cli("oracle", "plan", p.plan)).output.data).toMatchObject({ result: "APPROVE", round: 2 });
    const remaining = answered ? [] : [{ caseId }];
    expect((await p.cli("report")).output.data).toMatchObject({ attention: remaining, humanNeeded: remaining });
  });

  it("prints numbered options and dispatches a fresh review on every re-run", async () => {
    let result: object = askOwner();
    const p = project(() => result);
    const first = await p.text("oracle", "plan", p.plan);
    expect(first.plainText).toContain("1. [trial] (recommended)");
    expect(first.plainText).toContain("2. [reject]");
    expect(first.plainText).toContain('"## Owner decision"');
    expect(first.plainText).toContain("already answered");
    expect(first.plainText).toContain("verbatim");
    expect(first.plainText).toContain(`owlgate oracle plan ${p.plan}`);
    const again = await p.cli("oracle", "plan", p.plan);
    expect(again.exitCode).toBe(3);
    expect(p.specs).toHaveLength(2);
    writeFileSync(p.plan, "# Plan\nUse Orca events.\n\n## Owner decision\nOwner: \"2, trial on my machine\".\n");
    result = { kind: "plan", result: "APPROVE", summary: "Trial within the owner's decision.", findings: [], resolved_prior_ids: [] };
    const second = await p.cli("oracle", "plan", p.plan);
    expect(second.exitCode).toBe(0);
    expect(second.output.data).toEqual(expect.objectContaining({ result: "APPROVE", round: 1 }));
  });
});

describe("oracle decide escalation", () => {
  it("exposes the owner question when the Oracle escalates", async () => {
    const p = project(() => ({ kind: "decide", result: "ESCALATE_HUMAN", rationale: "Owner preference", summary: "Pick a serializer.", ask_owner_reason: "low_confidence",
      owner_options: options, recommendation: "trial", if_no_decision: "Keep the current serializer." }));
    const opts = join(p.stateDir, "opts.json");
    writeFileSync(opts, JSON.stringify({ question: "Which path?", options: [{ id: "trial", label: "Trial" }, { id: "reject", label: "Reject" }] }));
    expect((await p.cli("presence", "delegate")).exitCode).toBe(0);
    const res = await p.cli("oracle", "decide", opts);
    expect(res.exitCode).toBe(3);
    expect(res.output.data?.["result"]).toBe("ESCALATE_HUMAN");
    expect(res.output.data?.["askOwner"]).toEqual(expect.objectContaining({ recommendation: "trial", ifNoDecision: "Keep the current serializer." }));
  });
});
