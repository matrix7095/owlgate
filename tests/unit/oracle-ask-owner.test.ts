import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createGitRepoTemplate } from "../helpers/git-template.js";
import { runGit } from "../../src/adapters/git/index.js";
import { SqliteV1Store } from "../../src/adapters/sqlite/store.js";
import { runCli } from "../../src/apps/cli/index.js";
import { buildOracleDecideSpec, buildOraclePlanSpec, computePlanSectionDiff, enforcePlanConvergenceFreeze, validateOracleConclusionSemantics } from "../../src/kernel/oracle-roles.js";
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
      expect(spec).toContain("Omit `owner_options` and other owner question fields except for ASK_OWNER");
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

  it("prints numbered options and dispatches a fresh review on every re-run", async () => {
    let result: object = askOwner();
    const p = project(() => result);
    const first = await p.text("oracle", "plan", p.plan);
    expect(first.plainText).toContain("1. [trial] (recommended)");
    expect(first.plainText).toContain("2. [reject]");
    expect(first.plainText).toContain('"## Owner decision"');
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
    expect((await p.cli("presence", "resting")).exitCode).toBe(0);
    const res = await p.cli("oracle", "decide", opts);
    expect(res.exitCode).toBe(3);
    expect(res.output.data?.["result"]).toBe("ESCALATE_HUMAN");
    expect(res.output.data?.["askOwner"]).toEqual(expect.objectContaining({ recommendation: "trial", ifNoDecision: "Keep the current serializer." }));
  });
});

const noChange = { kind: "plan", result: "NO_CHANGE", summary: "The alias duplicates planHash.", revisit_when: "A caller requires another key." } as const;

describe("NO_CHANGE", () => {
  it("requires an actionable reason, preserves owner questions and never promotes a stop", () => {
    const plan = { kind: "plan" as const };
    expect(validateOracleConclusionSemantics(noChange, plan).ok).toBe(true);
    expect(validateOracleConclusionSemantics({ ...noChange, ledger: "avoid a new public field" }, plan).ok).toBe(true);
    expect(validateOracleConclusionSemantics({ ...askOwner(), result: "APPROVE" }, plan).ok).toBe(false);
    for (const bad of [{ ...noChange, summary: " " }, { ...noChange, revisit_when: null }, { ...askOwner(), ...noChange },
      { ...noChange, result: "APPROVE" }, { ...noChange, findings: [{ ...blocker, acceptance_criteria: "" }] }]) {
      expect(validateOracleConclusionSemantics(bad, plan).ok).toBe(false);
    }
    expect(validateOracleConclusionSemantics(noChange, { kind: "decide", validOptionIds: [] }).ok).toBe(false);
    const frozen = enforcePlanConvergenceFreeze({ ...noChange, findings: [blocker] }, {
      round: 2, planDiff: computePlanSectionDiff("same", "same"), priorOpenBlockers: [], priorNonBlockers: [], reservedFindingIds: new Set(),
    });
    expect(frozen.downgraded).toHaveLength(1);
    expect(frozen.conclusion.result).toBe("NO_CHANGE");
    const capped = enforcePlanRubricSeverityCap({ ...noChange, findings: [{ ...blocker, rubric_id: "test" }] },
      [{ doc: { id: "test" }, enforcement: "advisory" }] as never);
    expect(capped.downgraded).toHaveLength(1);
    expect(capped.conclusion.result).toBe("NO_CHANGE");
  });

  it("settles without a trailer even at the cap, survives restart, respects pause and reopens on a new decision", async () => {
    const p = project(() => p.specs.length === 1 ? noChange : askOwner(), "oracle:\n  plan_max_rounds: 1\n  confirm_plans: true\n");
    const run = () => p.cli("oracle", "plan", p.plan);
    const first = await run(), id = String(first.output.data?.["caseId"]);
    expect(first.exitCode).toBe(1);
    expect(first.output.data).toMatchObject({ result: "NO_CHANGE", softLanded: false, revisitWhen: noChange.revisit_when });
    expect(first.output.data).not.toHaveProperty("commitTrailer");
    expect((await p.cli("why", id)).output.data).toMatchObject({ status: "no_change", reason: noChange.summary, revisitWhen: noChange.revisit_when });
    expect((await p.cli("why", "HEAD")).output.data).toMatchObject({ status: "no_change" });
    expect((await p.cli("report", "--project")).output.data).toMatchObject({ oracleItems: [{ result: "NO_CHANGE", summary: noChange.summary }] });
    expect((await p.cli("status", "--short")).output.data).toMatchObject({ worktrees: [{ state: "no_change", needsAttention: false }] });
    await p.cli("pause");
    expect((await run()).output.error?.code).toBe("PAUSED");
    await p.cli("resume");
    expect((await run()).output.data).toMatchObject({ result: "NO_CHANGE", reused: true, caseId: id });
    expect(p.specs).toHaveLength(1);
    writeFileSync(p.plan, "# Plan\nUse Orca events.\n\n## Owner decision\n> Accept the alias cost for this task only.\n");
    expect((await run()).output.data).toMatchObject({ result: "ASK_OWNER" });
    expect(p.specs[1]).toContain(noChange.revisit_when);
  });

  it.each([false, true])("recovers the scope of a pre-upgrade approval or confirmation (scope changed: %s)", async changed => {
    const p = project(() => ({ kind: "plan", result: "APPROVE" }), "oracle:\n  confirm_plans: true\n");
    const advance = (scope: string) => {
      writeFileSync(join(p.ctx.cwd, "AGENTS.md"), "## Project Scope\n" + scope);
      runGit(p.ctx.cwd, ["add", "AGENTS.md"]);
      runGit(p.ctx.cwd, ["commit", "--allow-empty", "-qm", "Advance"]);
      runGit(p.ctx.cwd, ["update-ref", "refs/remotes/origin/main", "HEAD"]);
    };
    const run = () => p.cli("oracle", "plan", p.plan);
    advance("Reports");
    const pending = (await run()).output.data!;
    expect(pending["result"]).toBe("CONFIRM");
    const legacy = () => {
      const store = new SqliteV1Store(p.ctx.v1DbPath);
      try {
        const c = store.getCase(String(pending["caseId"]))!;
        expect(store.commitCase({ expected: c, next: { ...c, baseSha: null } })).toBe(true);
      } finally { store.close(); }
    };
    legacy();
    advance(changed ? "Only local reports" : "Reports");
    writeFileSync(p.plan, readFileSync(p.plan, "utf8") + "\n## Owner decision\n" + pending["confirmLine"] + "\n> Approved for this plan.\n");
    const next = (await run()).output.data!;
    if (changed) {
      expect(next["result"]).toBe("CONFIRM");
      expect(next["caseId"]).not.toBe(pending["caseId"]);
    } else {
      expect(next).toMatchObject({ confirmed: true, caseId: pending["caseId"] });
      legacy();
      expect((await run()).output.data).toMatchObject({ alreadyApproved: true, caseId: pending["caseId"] });
      expect(p.specs).toHaveLength(1);
    }
  });

  it("reassesses a stop after fetching upstream and invalidates approvals only on scope change", async () => {
    const p = project(() => p.specs.length === 1 ? noChange : { kind: "plan", result: "APPROVE" });
    const run = () => p.cli("oracle", "plan", p.plan);
    const advance = (subject: string) => {
      runGit(p.ctx.cwd, ["commit", "--allow-empty", "-qam", subject]);
      runGit(p.ctx.cwd, ["update-ref", "refs/remotes/origin/main", "HEAD"]);
    };
    expect((await run()).output.data?.["result"]).toBe("NO_CHANGE");
    advance("New SDK");
    const yes = await run();
    expect(yes.output.data?.["result"]).toBe("APPROVE");
    advance("Release");
    expect((await run()).output.data).toMatchObject({ alreadyApproved: true, caseId: yes.output.data?.["caseId"] });
    writeFileSync(join(p.ctx.cwd, "AGENTS.md"), "## Project Scope\nOnly local reports.\n");
    runGit(p.ctx.cwd, ["add", "AGENTS.md"]);
    advance("New scope");
    expect((await run()).output.data?.["caseId"]).not.toBe(yes.output.data?.["caseId"]);
    expect(p.specs.at(-1)).toContain("Only local reports.");
  });
});
