import { chmodSync } from "node:fs";
import { GO_BACK } from "./builds.js";
import type { Sandbox, WorkerAnswer } from "./sandbox.js";

/** One story played on both builds. Everything it does goes through the CLI, the plugin or files, never through source code. */
export interface Scenario { readonly name: string; readonly play: (s: Sandbox) => Promise<void> }

const pass = (over: object = {}): WorkerAnswer => ({ answer: { verdict: "PASS", head_sha: "<HEAD>", summary: "OK", findings: [], resolved_prior_ids: [], ...over } });
const finding = (id: string, over: object = {}) => ({ id, severity: "blocker", file: "src/a.ts", line: 1, claim: `Problem ${id}`, evidence: `Seen in ${id}`, repro: null, acceptance_criteria: `Fix ${id}`, prior_id: null, ...over });
const block = (findings: readonly object[], over: object = {}): WorkerAnswer => pass({ verdict: "BLOCK", summary: "Not yet.", findings, ...over });
const plan = (result: string, over: object = {}): WorkerAnswer => ({ answer: { kind: "plan", result, summary: `${result}.`, findings: [], resolved_prior_ids: [], ...over } });
const planFinding = (id: string, section: string | null) => ({ id, severity: "blocker", section, claim: `Problem ${id}`, acceptance_criteria: `Fix ${id}`, prior_id: null });
const decide = (over: object = {}, during: Omit<WorkerAnswer, "answer"> = {}): WorkerAnswer => ({
  answer: { kind: "decide", result: "DECIDE", option_id: "opt_a", confidence: "high", rationale: "Simple and reversible.", rollback_plan: "git revert <HEAD>..HEAD", compensation: { kind: "git_revert", summary: "git revert <HEAD>..HEAD", base_sha: "<HEAD>" }, ...over }, ...during,
});
const rule = (ruling: string, id = "F1"): WorkerAnswer => ({ answer: { kind: "arbitrate", result: "RULED", rulings: [{ finding_id: id, ruling, reason: "Checked." }] } });
const options = (path: string) => `question: Pick a lookup\naffected_paths:\n  - ${path}\noptions:\n  - id: opt_a\n    label: Use a map\n  - id: opt_b\n    label: Use an array\n`;
const planText = (body: string) => `# Plan\n\n## Implementation\n${body}\n\n## Tests\nRun them.\n`;
const policy = (body: string) => ({ ".owlgate/policy.yaml": `version: 1\n${body}` });

const forge = (s: Sandbox) => { s.env["OWLGATE_FORGE_TOKEN"] = "token"; s.http([{ method: "POST", url: "/statuses/", status: 201 }]); };
const reviews = (s: Sandbox, ...review: WorkerAnswer[]) => s.orca({ answers: { review } });
const oracles = (s: Sandbox, ...oracle: WorkerAnswer[]) => s.orca({ answers: { oracle } });
const caseOf = (r: { out: any }): string => r.out.data?.caseId ?? r.out.error?.details?.caseId;
const releases = { url: "/matching-refs/tags/v", status: 200, body: [{ ref: "refs/tags/v5.0.0" }, { ref: "refs/tags/v99.0.0" }] };
const awayScript = (s: Sandbox, host: string, text = "#!/bin/sh\necho resting\n") => { const path = `${s.home(host)}/.config/owlgate/scripts/away.sh`; s.write({ "away.sh": text }, `${s.home(host)}/.config/owlgate/scripts`); chmodSync(path, 0o755); };
const PAIRED = { hostId: "env:box2" };

/** What the panel asks one host for, reads first and then writes. Local and paired hosts must give the same kinds of answers. */
// The pinned defect builds need the original steps. On a usage refusal, simulate
// the owner issuing a new grant so the rest of the story still exercises decisions.
async function replayOwnerGrant(s: Sandbox, { scope = "--global", cwd = s.repo, legacyLimit }: { scope?: "--repo" | "--global"; cwd?: string; legacyLimit?: number } = {}): Promise<void> {
  const legacy = await s.cli(["presence", "resting", "--for", "2h", scope, ...(legacyLimit ? ["--max-decisions", String(legacyLimit)] : [])], { cwd });
  if (legacy.exit === 2) await s.cli(["presence", "delegate", "--for", "2h", scope], { cwd });
}

async function useHost(s: Sandbox, hostId: string, repoRoot: string): Promise<void> {
  const at = { hostId, repoRoot };
  await s.rpc("v1.activeHost.set", at);
  await s.rpc("v1.snapshot", at);
  for (const method of ["v1.ping", "v1.models.list", "v1.quotas.list", "v1.guidance.status", "v1.checkUpdate"]) await s.rpc(method, at);
  await s.rpc("v1.policyTest", at);
  const shown = await s.rpc("v1.config.show", { ...at, scope: "repo" });
  await s.rpc("v1.config.show", { ...at, scope: "global" });
  await s.rpc("v1.config.save", { ...at, scope: "repo", patch: { review: { max_rounds: 4 } }, expectHash: shown?.hash });
  await s.rpc("v1.config.save", { ...at, scope: "repo", patch: { review: { max_rounds: 5 } }, expectHash: "0".repeat(64) });
  await s.rpc("v1.config.promote", { ...at, keys: ["review.max_rounds"] });
  await s.rpc("v1.config.save", { ...at, scope: "global", patch: { oracle: { confirm_plans: true } } });
  await s.rpc("v1.config.unset", { ...at, scope: "global", keys: ["oracle.confirm_plans"] });
  await s.rpc("v1.rubrics.createTemplate", { ...at, slug: "naming" });
  await s.rpc("v2.delegation.grantLease", { ...at, scopeType: "repo", forDuration: "2h" });
  await s.rpc("v1.delegation.grantLease", { ...at, scopeType: "repo", forDuration: "2h", maxDecisions: 2 });
  await s.rpc("v1.delegation.revokeLease", { ...at, repoOnly: true });
  await s.rpc("v1.delegation.testScript", { ...at, script: "scripts/away.sh" });
  await s.rpc("v1.worktreeBadge.set", { ...at, enabled: false });
  await s.rpc("v1.pause.set", { ...at, paused: true });
  await s.rpc("v1.snapshot", { ...at, force: true });
  await s.rpc("v1.pause.set", { ...at, paused: false });
  await s.rpc("v1.guidance.action", { ...at, action: "install", agent: "claude" });
  await s.rpc("v1.guidance.action", { ...at, action: "off" });
  await s.rpc("v1.snapshot", { ...at, force: true });
}

const paired = (version: string, api: "cli-terminals" | "host-terminals") => async (s: Sandbox) => {
  s.project();
  const repo = s.pair("box2", version, { "a.ts": "a\n" });
  // The two fresh checkouts have different inodes. A shared origin gives the lease the same repository identity.
  s.git(["remote", "add", "origin", "https://example.invalid/acme/paired.git"], repo);
  awayScript(s, "box2");
  s.http([releases]);
  await s.plugin(api);
  await useHost(s, PAIRED.hostId, repo);
};

export const SCENARIOS: readonly Scenario[] = [
  { name: "version-help-errors", play: async (s) => {
    s.project();
    await s.cli(["version"]);
    for (const args of [["--help"], ["review", "--help"], ["oracle", "plan", "--help"], ["reveiw"], ["status", "--limti", "3"], ["pause", "extra"], ["oracle"], ["presence", "sleeping"]]) { await s.cli(args); await s.cli(args, { text: true }); }
    await s.cli(["status"], { cwd: s.box });
    await s.cli(["review"], { cwd: s.box });
  } },

  { name: "review-pass-and-reuse", play: async (s) => {
    s.project(); forge(s);
    s.commit({ "src/a.ts": "b\n" });
    reviews(s, pass());
    await s.cli(["review"]);
    await s.cli(["review"]);
    await s.cli(["review", "--sync-only"]);
    await s.cli(["why"]); await s.cli(["why", "HEAD"], { text: true });
    await s.cli(["review", "--force"]);
    s.commit({ "src/a.ts": "c\n" });
    await s.cli(["review", "--sync-only"]);
    await s.cli(["review"]);
    for (const args of [["status"], ["status", "--short"], ["status", "--attention"], ["status", "--all", "--include-policy", "--compact"], ["report"], ["report", "--days", "7", "--project"]]) { await s.cli(args); await s.cli(args, { text: true }); }
  } },
  { name: "review-block-fix-pass", play: async (s) => {
    s.project(); forge(s);
    s.commit({ "src/a.ts": "b\n" });
    reviews(s, block([finding("F1"), finding("F2", { severity: "major" })]), pass({ resolved_prior_ids: ["F1"], findings: [finding("F3", { severity: "minor" })] }));
    await s.cli(["review"]);
    await s.cli(["status", "--attention"]);
    s.commit({ "src/a.ts": "c\n" });
    await s.cli(["review"]);
    await s.cli(["why"]);
    await s.cli(["status"], { text: true });
  } },
  { name: "review-rules-changed", play: async (s) => {
    s.project(); forge(s);
    s.commit({ "src/a.ts": "b\n" });
    reviews(s, pass());
    await s.cli(["review"]);
    await s.cli(["config", "set", "--scope", "global", "--patch", JSON.stringify({ rules: [{ when: { risk: "L2" }, then: { action: "human" } }, { when: { paths: ["src/**"] }, then: { action: "human" } }] })]);
    await s.cli(["review", "--sync-only"]);
    await s.cli(["review"]);
    await s.cli(["check-push", "--stdin"], { stdin: `refs/heads/feature ${s.git(["rev-parse", "HEAD"])} refs/heads/feature ${"0".repeat(40)}\n` });
  } },
  { name: "review-scope-changed", play: async (s) => {
    s.project(); forge(s);
    s.commit({ "src/a.ts": "b\n" });
    reviews(s, pass());
    await s.cli(["review"]);
    s.commit({ "AGENTS.md": "# Rules\n\n## Project Scope\n\nShow results and schedule jobs.\n" });
    await s.cli(["review"]);
  } },
  { name: "review-other-base", play: async (s) => {
    s.project(); forge(s);
    const first = s.commit({ "src/a.ts": "b\n" });
    s.commit({ "src/b.ts": "b\n" });
    reviews(s, pass());
    await s.cli(["review", "--base", first]);
    await s.cli(["review"]);
    await s.cli(["review", "--base", "no-such-ref"]);
  } },
  { name: "review-merged-main", play: async (s) => {
    s.project(); forge(s);
    s.commit({ "src/b.ts": "b\n" });
    reviews(s, pass());
    await s.cli(["review"]);
    const advance = (files: Record<string, string>) => { s.git(["switch", "-q", "--detach", "origin/main"]); s.commit(files, "main moves"); s.git(["update-ref", "refs/remotes/origin/main", "HEAD"]); s.git(["switch", "-q", "feature"]); s.git(["merge", "-q", "--no-edit", "origin/main"]); s.commit({}, "after merge"); };
    advance({ "docs/other.md": "text\n" });
    await s.cli(["review"]);
    advance({ "src/b2.ts": "x\n", "src/a.ts": "changed on main\n" });
    await s.cli(["review"]);
    s.commit({ "src/b.ts": "c\n" });
    await s.cli(["review"]);
    await s.cli(["status"]);
  } },
  { name: "review-start-unknown", play: async (s) => {
    s.project(); forge(s);
    s.commit({ "src/a.ts": "b\n" });
    reviews(s, { ...pass(), start: "unknown" });
    await s.cli(["review"]);
    await s.cli(["review"]);
    await s.cli(["status"]);
  } },
  { name: "review-commit-during-review", play: async (s) => {
    s.project(); forge(s);
    s.commit({ "src/a.ts": "b\n" });
    reviews(s, { ...pass(), duringShell: `cd "${s.repo}" && echo later > src/later.ts && git add -A && git commit -qm later` });
    await s.cli(["review"]);
    await s.cli(["status"]);
  } },
  { name: "review-skip-and-docs", play: async (s) => {
    s.project(); forge(s);
    s.commit({ "docs/ü a.md": "text\n" });
    await s.cli(["review"]);
    s.commit({ "src/a.ts": "b\n" });
    await s.cli(["review", "--skip"]);
    await s.cli(["review", "--skip", "--reason", "Owner said so"]);
    await s.cli(["status"]);
    await s.cli(["review"]);
  } },
  { name: "review-refuses", play: async (s) => {
    s.project(); forge(s);
    s.commit({ "src/a.ts": "b\n" });
    s.write({ "src/a.ts": "dirty\n" });
    await s.cli(["review"]);
    s.git(["checkout", "-q", "src/a.ts"]);
    await s.cli(["pause"]);
    await s.cli(["review"]);
    await s.cli(["resume"]);
    s.env["OWLGATE_ACTIVE"] = "1";
    await s.cli(["review"]);
    await s.cli(["oracle", "plan", "x.md"]);
  } },
  { name: "review-worker-fails", play: async (s) => {
    s.project(); forge(s);
    s.commit({ "src/a.ts": "b\n" });
    reviews(s, { outcome: "failed" });
    await s.cli(["review"]);
    reviews(s, { start: "failed" });
    await s.cli(["review"]);
    await s.cli(["status"]);
  } },
  { name: "review-invalid-answer", play: async (s) => {
    s.project(); forge(s);
    s.commit({ "src/a.ts": "b\n" });
    reviews(s, { answer: "not json" }, pass());
    await s.cli(["review"]);
  } },
  { name: "review-wrong-commit", play: async (s) => {
    s.project(); forge(s);
    s.commit({ "src/a.ts": "b\n" });
    reviews(s, pass({ head_sha: "1".repeat(40) }));
    await s.cli(["review"]);
    await s.cli(["status"]);
  } },
  { name: "review-tampered", play: async (s) => {
    s.project(); forge(s);
    s.commit({ "src/a.ts": "b\n" });
    reviews(s, { ...pass(), duringShell: `echo changed > "${s.repo}/src/a.ts"` });
    await s.cli(["review"]);
    await s.cli(["status", "--attention"]);
  } },
  { name: "review-question", play: async (s) => {
    s.project(); forge(s);
    s.commit({ "src/a.ts": "b\n" });
    reviews(s, { question: "Which base?" });
    await s.cli(["review"]);
    await s.cli(["status"]);
  } },
  { name: "review-foreign-mail", play: async (s) => {
    s.project(); forge(s);
    s.commit({ "src/a.ts": "b\n" });
    s.orca({ foreignMessages: [{ id: "msg_other", type: "message", from_handle: "term_other", subject: "Hi", body: "For you", payload: {} }] });
    reviews(s, pass());
    await s.cli(["review"]);
  } },
  { name: "review-overtaken-by-skip", play: async (s) => {
    s.project(); forge(s);
    s.commit({ "src/a.ts": "b\n" });
    reviews(s, { ...block([finding("F1")]), duringCli: [["review", "--skip", "--reason", "Owner took over"]] });
    await s.cli(["review"]);
    await s.cli(["status"]);
  } },
  { name: "review-status-api", play: async (s) => {
    s.project(); forge(s);
    s.commit({ "src/a.ts": "b\n" });
    reviews(s, pass());
    s.http([{ method: "POST", url: "/statuses/", status: 500, body: { message: "down" } }]);
    await s.cli(["review"]);
    s.http([{ method: "POST", url: "/statuses/", status: 422, body: { message: "no commit" } }]);
    await s.cli(["review", "--sync-only"]);
    s.http([{ method: "POST", url: "/statuses/", hangs: true }]);
    await s.cli(["review", "--sync-only"]);
    s.http([{ method: "POST", url: "/statuses/", status: 201 }]);
    await s.cli(["review", "--sync-only"]);
  } },
  { name: "review-pull-request", play: async (s) => {
    s.project(); forge(s);
    const head = s.commit({ "src/a.ts": "b\n" }), base = s.git(["rev-parse", "origin/main"]);
    reviews(s, pass());
    s.http([{ method: "POST", url: "/statuses/", status: 201 }, { url: "/pulls/8", status: 200, body: { number: 8, state: "open", head: { sha: head, ref: "feature" }, base: { ref: "main", sha: base } } }]);
    await s.cli(["review", "--pr", "8"]);
    await s.cli(["review", "--pr", "9"]);
  } },
  { name: "dispute-and-arbitrate", play: async (s) => {
    s.project(); forge(s);
    s.commit({ "src/a.ts": "b\n" });
    s.orca({ answers: { review: [block([finding("F1"), finding("F2")])], arbitrate: [{ answer: { kind: "arbitrate", result: "RULED", rulings: [{ finding_id: "F1", ruling: "overruled", reason: "Not a defect." }, { finding_id: "F2", ruling: "upheld", reason: "Real." }] } }, rule("overruled", "F2")] } });
    const id = caseOf(await s.cli(["review"]));
    await s.cli(["dispute", id, "F9", "--reason", "none"]);
    await s.cli(["dispute", id, "F1", "--reason", "By design"]);
    await s.cli(["oracle", "arbitrate", id]);
    await s.cli(["status", "--attention"]);
    await s.cli(["dispute", id, "F2", "--reason", "Also by design", "--arbitrate"]);
    await s.cli(["status"]);
    await s.cli(["review"]);
  } },

  { name: "plan-approve-and-reuse", play: async (s) => {
    s.project();
    s.write({ "../plan.md": planText("Add a map.") });
    oracles(s, plan("APPROVE", { findings: [{ ...planFinding("P1", "Tests"), severity: "minor" }] }));
    await s.cli(["oracle", "plan", "../plan.md"]);
    await s.cli(["oracle", "plan", "../plan.md"]);
    await s.cli(["oracle", "plan", "../plan.md", "--force"]);
    s.write({ "../plan.md": planText("Add a list.") });
    await s.cli(["oracle", "plan", "../plan.md"]);
    await s.cli(["oracle", "plan", "../missing.md"]);
    await s.cli(["status"], { text: true });
  } },
  { name: "plan-revise-until-cap", play: async (s) => {
    s.project();
    oracles(s, plan("REVISE", { findings: [planFinding("P1", "Implementation")] }), plan("REVISE", { same_plan: true, findings: [{ ...planFinding("P1", "Implementation"), prior_id: "P1" }] }));
    s.write({ "../plan.md": planText("Add a map.") });
    await s.cli(["oracle", "plan", "../plan.md"]);
    s.write({ "../plan.md": planText("Add a bigger map.") });
    await s.cli(["oracle", "plan", "../plan.md", "--note", "Accepted"]);
    await s.cli(["status"]);
    oracles(s, plan("REVISE", { findings: [planFinding("P1", "Implementation")] }));
    for (const size of ["wide", "wider", "widest"]) { s.write({ "../new.md": planText(`Add a ${size} index.`) }); await s.cli(["oracle", "plan", "../new.md"]); }
  } },
  { name: "plan-stops", play: async (s) => {
    s.project();
    s.write({ "../plan.md": planText("Add an alias.") });
    const owner = [{ id: "adopt", label: "Adopt", tradeoffs: "More to run.", reversible: true }, { id: "drop", label: "Drop", tradeoffs: "Less to run.", reversible: true }];
    oracles(s, plan("NO_CHANGE", { revisit_when: "A user asks." }), plan("ASK_OWNER", { ask_owner_reason: "scope_change", recommendation: "drop", if_no_decision: "Nothing changes.", owner_options: owner }));
    await s.cli(["oracle", "plan", "../plan.md"]);
    await s.cli(["oracle", "plan", "../plan.md"]);
    s.write({ "../plan.md": planText("Schedule jobs.") });
    await s.cli(["oracle", "plan", "../plan.md"]);
    await s.cli(["status", "--attention"]);
  } },
  { name: "plan-confirm", play: async (s) => {
    s.project(policy("oracle:\n  confirm_plans: true\n"));
    s.write({ "../plan.md": planText("Add a map.") });
    oracles(s, plan("APPROVE"));
    const run = async () => { const { data } = (await s.cli(["oracle", "plan", "../plan.md"])).out; if (data?.planHash) s.random(data.planHash); return data; };
    const { confirmLine } = await run();
    await run();
    const approved = (text: string) => s.write({ "../plan.md": `${text}\n## Owner decision\n${confirmLine}\nYes, do it.\n` });
    approved(planText("Add a map."));
    await run();
    await run();
    approved(planText("Add two maps."));
    await run();
  } },
  { name: "plan-edited-during-review", play: async (s) => {
    s.project();
    s.write({ "../plan.md": planText("Add a map.") });
    oracles(s, { ...plan("APPROVE"), duringShell: `echo "Also delete everything." >> "${s.repo}/../plan.md"` });
    await s.cli(["oracle", "plan", "../plan.md"]);
    await s.cli(["status"]);
  } },
  { name: "plan-evidence-in-review", play: async (s) => {
    s.project(); forge(s);
    s.write({ "../plan.md": planText("Change a.") });
    s.orca({ answers: { oracle: [plan("APPROVE")], review: [pass()] } });
    const trailer = (await s.cli(["oracle", "plan", "../plan.md"])).out.data?.commitTrailer;
    s.commit({ "src/a.ts": "b\n" }, `change\n\n${trailer}`);
    await s.cli(["review"]);
  } },

  { name: "presence", play: async (s) => {
    s.project(); awayScript(s, "local");
    for (const args of [["presence"], ["presence", "resting", "--for", "2h", "--repo", "--max-decisions", "2"], ["presence", "status"], ["presence", "revoke"], ["presence", "resting", "--until", "09:00"], ["presence", "online", "--for", "1h"], ["presence", "status"], ["presence", "resting", "--for", "nonsense"], ["presence", "test-script", "--script", "scripts/away.sh"]]) { await s.cli(args); }
    await s.cli(["presence"], { text: true });
  } },
  { name: "presence-script-hangs", play: async (s) => {
    s.project(); awayScript(s, "local", "#!/bin/sh\nexec sleep 25\n");
    await s.cli(["presence", "test-script", "--script", "scripts/away.sh"]);
  } },
  { name: "presence-scope", play: async (s) => {
    s.project();
    const other = `${s.box}/work/other`;
    s.git(["init", "-q", "--template="], other); s.git(["remote", "add", "origin", "https://github.com/acme/other.git"], other); s.commit({ "a.ts": "a\n" }, "init", other);
    s.write({ "../options.yaml": options("a.ts") });
    oracles(s, decide());
    await replayOwnerGrant(s, { scope: "--repo" });
    for (const cwd of [s.repo, other]) { await s.cli(["presence"], { cwd }); await s.cli(["oracle", "decide", "../options.yaml"], { cwd }); }
    await s.plugin();
    for (const repoRoot of [s.repo, other]) await s.rpc("v1.snapshot", { hostId: "local", repoRoot, force: true });
    await replayOwnerGrant(s, { cwd: other });
    s.clockOffsetMs = 3 * 3_600_000;
    await s.cli(["presence"]);
  } },
  { name: "time-limited-delegation", play: async (s) => {
    s.project();
    s.write({ "../options.yaml": options("src/a.ts") });
    oracles(s, ...Array.from({ length: 6 }, () => decide()));
    await s.cli(["presence", "delegate", "--repo", "--for", "2h"]);
    for (let i = 0; i < 6; i++) await s.cli(["oracle", "decide", "../options.yaml"]);
    await s.cli(["presence", "status"]);
    await s.cli(["presence", "online"]);
    await s.cli(["oracle", "decide", "../options.yaml"]);
  } },
  { name: "decide-with-lease", play: async (s) => {
    s.project();
    s.write({ "../options.yaml": options("src/a.ts"), "../red.yaml": options("auth/session.ts") });
    oracles(s, decide(), decide());
    await s.cli(["oracle", "decide", "../options.yaml"]);
    await replayOwnerGrant(s, { legacyLimit: 1 });
    await s.cli(["oracle", "decide", "../red.yaml"]);
    const id = caseOf(await s.cli(["oracle", "decide", "../options.yaml"]));
    await s.cli(["oracle", "decide", "../options.yaml"]);
    s.commit({ "src/a.ts": "b\n" }, `apply\n\nOwlGate-Decision: ${id}`);
    await s.cli(["report"]); await s.cli(["report"], { text: true });
    await s.cli(["decide-review", id, "--rollback"]);
    await s.cli(["decide-review", id, "--accept"]);
    await s.cli(["decide-review", id, "--rollback"], { text: true });
    await s.cli(["presence"]);
  } },
  ...([
    ["revoked", { duringCli: [["presence", "revoke"]] }], ["online", { duringCli: [["presence", "online"]] }], ["paused", { duringCli: [["pause"]] }],
    ["expired", { duringSql: "UPDATE delegation_leases SET expires_at = '2026-01-01T00:00:00.000Z'" }], ["budget-gone", { duringSql: "UPDATE delegation_leases SET used_decisions = max_decisions" }],
  ] as const).map(([name, during]): Scenario => ({ name: `decide-lost-authority-${name}`, play: async (s) => {
    s.project();
    s.write({ "../options.yaml": options("src/a.ts") });
    oracles(s, decide({}, during));
    await replayOwnerGrant(s, { legacyLimit: 1 });
    await s.cli(["oracle", "decide", "../options.yaml"]);
    await s.cli(["presence"]);
  } })),
  { name: "decide-lost-authority-online-without-lease", play: async (s) => {
    s.project();
    s.write({ "../options.yaml": options("src/a.ts") });
    awayScript(s, "local");
    s.write({ "policy.yaml": `version: 1\ndelegation:\n  enabled: true\n  script: ${s.home()}/.config/owlgate/scripts/away.sh\n` }, `${s.home()}/.config/owlgate`);
    oracles(s, decide(), decide({}, { duringCli: [["presence", "online", "--for", "1h"]] }));
    await s.cli(["presence"]);
    await s.cli(["oracle", "decide", "../options.yaml"]);
    await s.cli(["oracle", "decide", "../options.yaml"]);
    await s.cli(["presence"]);
  } },
  { name: "decide-race-for-last-budget", play: async (s) => {
    s.project();
    s.write({ "../options.yaml": options("src/a.ts"), "../other.yaml": options("src/b.ts") });
    oracles(s, decide({}, { duringCli: [["oracle", "decide", "../other.yaml"]] }), decide({ option_id: "opt_b" }));
    await replayOwnerGrant(s, { legacyLimit: 1 });
    await s.cli(["oracle", "decide", "../options.yaml"]);
    await s.cli(["presence"]);
    await s.cli(["report"]);
  } },
  { name: "back-to-release", play: async (s) => {
    s.project(); forge(s);
    s.write({ "../plan.md": planText("Change a."), "../options.yaml": options("src/a.ts") });
    s.orca({ answers: { review: [block([finding("F1")]), pass({ resolved_prior_ids: ["F1"] })], oracle: [plan("APPROVE"), decide()] } });
    await s.cli(["oracle", "plan", "../plan.md"]);
    await replayOwnerGrant(s);
    await s.cli(["oracle", "decide", "../options.yaml"]);
    s.commit({ "src/a.ts": "b\n" });
    const id = caseOf(await s.cli(["review"]));
    s.commit({ "src/a.ts": "c\n" });
    await s.cli(["review"]);
    s.installRelease(GO_BACK);
    const read = (await s.cli(["status"])).out.data;
    s.note({ releaseReads: read.reviewers.concat(read.oracles).map((c: any) => [c.kind, c.status, c.round]), sameCase: read.reviewers.some((c: any) => c.caseId === id) });
    for (const args of [["why"], ["status", "--short"], ["report"], ["presence"], ["review"], ["review", "--sync-only"], ["oracle", "plan", "../plan.md"]]) await s.cli(args);
  } },
  { name: "decide-escalates", play: async (s) => {
    s.project();
    s.write({ "../options.yaml": options("src/a.ts") });
    await replayOwnerGrant(s);
    oracles(s, decide({ confidence: "low" }), decide({ compensation: { kind: "command", summary: "force", command: "git push --force origin main" } }), decide({ result: "ESCALATE_HUMAN", option_id: null }), decide({ option_id: "opt_z" }));
    for (let i = 0; i < 4; i++) await s.cli(["oracle", "decide", "../options.yaml"]);
    await s.cli(["presence"]);
  } },

  { name: "policy-and-config", play: async (s) => {
    s.project({ ...policy("review:\n  max_rounds: 4\nrubrics:\n  max_tokens_per_stage: 2000\n"), "auth/session.ts": "a\n" });
    s.commit({ "src/a.ts": "b\n", "src/ü name.ts": "x\n" });
    for (const args of [["policy", "test"], ["policy", "test", "--stage", "plan"], ["policy", "test", "--event", "push", "--paths", "auth/session.ts"], ["policy", "test", "--paths", "docs/a.md,src/b.ts"]]) { await s.cli(args); await s.cli([...args, "--explain"], { text: true }); }
    for (const args of [["config"], ["config", "show", "--scope", "repo"], ["config", "path", "--scope", "global"], ["config", "set", "review.max_rounds", "5"], ["config", "set", "review.max_rounds", "zero"], ["config", "set", "--scope", "global", "--patch", '{"cross_family":{"reviewer":"require_cross"}}'], ["config", "set", "--scope", "repo", "--expect-hash", "absent", "review.max_rounds", "6"], ["config", "promote", "review.max_rounds"], ["config", "unset", "--scope", "global", "cross_family.reviewer"], ["config", "rubric-init", "naming"], ["config", "rubric-init", "naming"], ["config", "show"]]) await s.cli(args);
  } },
  { name: "policy-unreadable", play: async (s) => {
    s.project({ ".owlgate/policy.yaml": "version: 1\nreview: [broken\n" }); forge(s);
    s.commit({ "src/a.ts": "b\n" });
    for (const args of [["config", "show"], ["policy", "test"], ["review"], ["config", "set", "review.max_rounds", "5"], ["status", "--include-policy"]]) await s.cli(args);
  } },
  { name: "check-push", play: async (s) => {
    s.project(); forge(s);
    const zero = "0".repeat(40), head = s.commit({ "src/a.ts": "b\n" }), base = s.git(["rev-parse", "origin/main"]);
    const push = (line: string) => s.cli(["check-push", "--stdin"], { stdin: `${line}\n` });
    await push(`refs/heads/feature ${head} refs/heads/feature ${zero}`);
    await push(`refs/heads/feature ${head} refs/heads/main ${base}`);
    await push(`refs/heads/main ${base} refs/heads/main ${head}`);
    await push(`(delete) ${zero} refs/heads/feature ${head}`);
    reviews(s, pass());
    await s.cli(["review"]);
    await push(`refs/heads/feature ${head} refs/heads/feature ${zero}`);
    await s.cli(["check-push", "origin"], { text: true });
  } },
  { name: "init-doctor-guidance", play: async (s) => {
    s.project();
    s.write({ ".git/hooks/pre-push": "#!/bin/sh\necho mine\n", "../../hosts/local/.claude/settings.json": JSON.stringify({ model: "opus", hooks: { SessionStart: [{ hooks: [{ type: "command", command: "echo mine" }] }] } }), "../../hosts/local/.codex/config.toml": "model = \"x\"\n[features]\na = true\n" });
    for (const args of [["init"], ["init"], ["doctor"], ["guidance"], ["guidance", "install"], ["guidance", "install"], ["guidance", "status"], ["guidance", "off"], ["guidance", "on"], ["guidance", "uninstall"], ["badge"], ["badge", "off"], ["badge", "style", "minimal"], ["badge", "style", "minimal"], ["quotas"], ["upgrade", "--check"]]) await s.cli(args);
    await s.cli(["doctor"], { text: true });
  } },
  { name: "init-fresh-and-upgrade", play: async (s) => {
    s.project();
    s.http([releases, { url: "/releases/latest", status: 200, body: { tag_name: "v99.0.0", html_url: "https://example.com/v99.0.0" } }]);
    for (const args of [["init"], ["init"], ["doctor"], ["upgrade", "--check"]]) await s.cli(args);
    s.commit({ "src/a.ts": "b\n" });
    s.write({ ".claude/settings.json": "{ broken" }, s.home());
    await s.cli(["guidance", "install"]);
  } },
  { name: "codex-config-kept", play: async (s) => {
    s.project();
    s.write({ ".codex/config.toml": "# mine\nmodel = 'x' # keep\nnotes = \"\"\"\n[hooks.fake]\n\"\"\"\n\n[[hooks.SessionStart]]\n[[hooks.SessionStart.hooks]]\ntype = \"command\"\ncommand = \"echo mine\"\n\n[projects.\"/a b\"]\ntrust_level = \"trusted\"\n" }, s.home());
    for (const args of [["guidance", "install"], ["guidance", "status"], ["guidance", "off"], ["guidance", "uninstall"]]) await s.cli(args);
  } },
  { name: "guidance-external-skill", play: async (s) => {
    s.project();
    s.write({ "../../hosts/local/.claude/skills/owlgate/SKILL.md": "---\nname: owlgate\n---\nMy own copy.\n", "../../hosts/local/.codex/config.toml": "" });
    for (const args of [["guidance", "install"], ["guidance", "status"], ["guidance", "uninstall"]]) await s.cli(args);
  } },
  { name: "remind", play: async (s) => {
    s.project(); forge(s);
    const remind = (client: string, event: string, input: object) => s.cli(["remind", "--client", client, "--event", event], { stdin: JSON.stringify(input), text: true });
    await remind("claude", "session_start", { session_id: "one", cwd: s.repo, source: "startup" });
    await remind("claude", "turn_start", { session_id: "one", cwd: s.repo, prompt: "Fix it" });
    s.write({ "src/a.ts": "dirty\n", "src/ü name.ts": "x\n" });
    for (const client of ["claude", "codex", "agy", "opencode"]) await remind(client, "turn_start", { session_id: `two-${client}`, cwd: s.repo, prompt: "Go on" });
    s.commit({ "docs/ü a.md": "text\n" });
    await remind("claude", "turn_start", { session_id: "one", cwd: s.repo, prompt: "Push" });
    await remind("claude", "turn_start", { session_id: "three", cwd: s.box, prompt: "Push" });
    await s.cli(["remind"], { stdin: "not json", text: true });
  } },

  { name: "plugin-local", play: async (s) => {
    s.project(); awayScript(s, "local"); forge(s);
    s.commit({ "src/a.ts": "b\n" });
    s.orca({ answers: { review: [block([finding("F1")])], oracle: [decide()] } });
    const id = caseOf(await s.cli(["review"]));
    s.write({ "../options.yaml": options("src/a.ts") });
    await replayOwnerGrant(s);
    const decision = caseOf(await s.cli(["oracle", "decide", "../options.yaml"]));
    s.http([releases]);
    await s.plugin();
    await s.rpc("v1.workspaceHost");
    await s.rpc("v1.setLocale", { preference: "zh-CN" });
    await s.rpc("v1.delegation.reviewDecision", { hostId: "local", caseId: decision, action: "accept" });
    await useHost(s, "local", s.repo);
    await s.rpc("v1.jump", { hostId: "local", worktreePath: s.repo, caseId: id });
    await s.rpc("v1.openFile", { hostId: "local", worktreePath: s.repo, file: "src/a.ts", line: 1 });
    await s.rpc("v1.openFile", { hostId: "local", worktreePath: s.repo, file: "../../outside" });
    await s.rpc("reviewDiagnostics.list", { hostId: "local" });
    await s.rpc("reviewDiagnostics.trace", { hostId: "local", caseId: id, round: 1 });
    await s.rpc("diagnostics.clear", { hostId: "local" });
  } },
  { name: "plugin-events-and-diagnostics", play: async (s) => {
    s.project();
    s.http([releases]);
    await s.plugin("host-terminals");
    await s.rpc("v1.snapshot", { hostId: "local", repoRoot: s.repo });
    const session = { workspaceId: "wt-local", workspaceListId: "wt-local", sessionId: "session-1", terminalId: "term_9", agent: "claude" };
    await s.event("agent.status.changed", { ...session, state: "working" });
    await s.rpc("v1.jump", { hostId: "local", worktreePath: s.repo, sessionId: "session-1", running: true });
    await s.event("agent.status.changed", { ...session, state: "done" });
    await s.rpc("v1.jump", { hostId: "local", worktreePath: s.repo, sessionId: "session-1", agent: "claude", running: false, allowResume: true });
    await s.event("workspace.created", { workspaceId: "wt-new", workspaceListId: "wt-new", path: `${s.box}/work/new`, hostId: "local" });
    await s.event("workspace.changed", { context: { workspaceId: "wt-local" } });
    await s.event("workspace.removed", { workspaceId: "wt-new", workspaceListId: "wt-new" });
    await s.quiet();
    await s.rpc("v1.workspaceHost");
    await s.rpc("v1.checkUpdate", { hostId: "local" });
    await s.rpc("v1.updatePlugin", { hostId: "local" });
    await s.rpc("diagnostics.list", { hostId: "local" });
    await s.rpc("diagnostics.copy", { text: "report" });
    await s.rpc("diagnostics.export", { hostId: "local", text: "report" });
  } },
  { name: "plugin-hook", play: async (s) => {
    s.project(); forge(s);
    s.commit({ "src/a.ts": "b\n" });
    await s.plugin();
    for (const command of ["git push origin feature", "git push --force origin main", "git push origin +main", "git push origin HEAD:main --force-with-lease", "git -c a.b=c push -f origin main", "echo git push --force origin main", "gh pr create", "gh pr merge 3", "git status", "git push --force origin feature"]) await s.hook({ tool: "Bash", workspaceId: "wt-local", input: { command } });
    reviews(s, pass());
    await s.cli(["review"]);
    await s.hook({ tool: "Bash", workspaceId: "wt-local", input: { command: "git push origin feature" } });
  } },
  { name: "paired-same-version", play: paired("same", "cli-terminals") },
  { name: "paired-host-api", play: paired("same", "host-terminals") },
  { name: "paired-go-back-version", play: paired(GO_BACK, "cli-terminals") },
  { name: "paired-old-status", play: paired("v5.0.0", "cli-terminals") },
  { name: "paired-old-status-host-api", play: paired("v5.0.0", "host-terminals") },
  { name: "paired-late-reply", play: async (s) => {
    s.project();
    const repo = s.pair("box2", "same"), at = { ...PAIRED, repoRoot: repo };
    await s.plugin();
    await s.rpc("v1.snapshot", at);
    await s.together(["v1.snapshot", { ...at, force: true }], ["v1.pause.set", { ...at, paused: true }], ["v1.config.save", { ...at, scope: "global", patch: { review: { max_rounds: 5 } } }], ["v1.snapshot", { ...at, force: true }]);
    await s.rpc("v1.snapshot", at);
    await s.rpc("v1.config.show", { ...at, scope: "global" });
  } },
  { name: "paired-lost-reply", play: async (s) => {
    s.project();
    const at = { ...PAIRED, repoRoot: s.pair("box2", "same") };
    await s.plugin();
    await s.rpc("v1.snapshot", at);
    s.orca({ garbled: "'pause'" });
    await s.rpc("v1.pause.set", { ...at, paused: true });
    s.orca({ garbled: "'config' 'show'" });
    await s.rpc("v1.config.show", { ...at, scope: "global" });
  } },
  { name: "paired-odd-path", play: async (s) => {
    s.project();
    const repo = s.pair("box2", "same", { "a.ts": "a\n" }, "it's $HOME `x` ü"), at = { ...PAIRED, repoRoot: repo };
    await s.plugin();
    await s.rpc("v1.snapshot", at);
    await s.rpc("v1.config.save", { ...at, scope: "repo", patch: { review: { max_rounds: 4 } } });
    await s.rpc("v1.config.show", { ...at, scope: "repo" });
  } },
  { name: "paired-two-hosts", play: async (s) => {
    s.project();
    const [one, two] = [s.pair("box2", "same"), s.pair("box3", "same")];
    await s.cli(["pause"], { host: "box3", cwd: two });
    await s.plugin();
    for (const [hostId, repoRoot] of [["env:box2", one], ["env:box3", two], ["env:box2", one], ["local", s.repo]]) { await s.rpc("v1.snapshot", { hostId, repoRoot }); await s.rpc("v1.config.show", { hostId, repoRoot, scope: "global" }); await s.rpc("v1.models.list", { hostId }); }
  } },
  { name: "panel-views", play: async (s) => s.panelViews() },
  { name: "paired-large-status", play: async (s) => {
    s.project();
    const repo = s.pair("box2", "same");
    s.commit({ "a.ts": "b\n" }, "change", repo);
    await s.cli(["pause"], { host: "box2", cwd: repo });
    // Enough history on one branch, with text that does not compress, to need trimming and more than one read.
    const count = (name: string, to: number) => `${name}(${name[0]}) AS (SELECT 1 UNION ALL SELECT ${name[0]} + 1 FROM ${name} WHERE ${name[0]} < ${to})`, at = "printf('2026-01-01T00:%02d:00.000Z', i)";
    const noise = Array.from({ length: 24 }, (_, k) => `printf('%08x', (i * 7919 + j * 104729 + ${k}) * ${2_654_435 + k * 7} % 4294967291)`).join(" || ");
    s.sql(`WITH RECURSIVE ${count("i_", 50)} INSERT INTO cases(case_id, role, kind, repo, branch, worktree_path, status, round, created_at, updated_at) SELECT printf('case-%03d', i), 'reviewer', 'review', 'remote-repo', 'main', '${repo}', 'block', 1, ${at}, ${at} FROM i_`, "box2");
    s.sql(`WITH RECURSIVE ${count("i_", 50)} INSERT INTO rounds(case_id, round, head_sha, trigger, reason, agent, model, result, started_at, ended_at) SELECT printf('case-%03d', i), 1, printf('%040d', i), 'manual', 'review', 'codex', 'gpt-6.2-astra', json_object('verdict', 'BLOCK', 'summary', 'Not yet.'), ${at}, ${at} FROM i_`, "box2");
    s.sql(`WITH RECURSIVE ${count("i_", 50)}, ${count("j_", 20)} INSERT INTO findings(case_id, finding_id, first_round, last_round, severity, claim, status) SELECT printf('case-%03d', i), printf('F%d', j), 1, 1, 'major', ${noise}, 'open' FROM i_, j_`, "box2");
    await s.plugin();
    await s.rpc("v1.snapshot", { ...PAIRED, repoRoot: repo });
    await s.rpc("v1.snapshot", { ...PAIRED, repoRoot: repo, force: true });
  } },
  { name: "paired-no-cli-and-unreachable", play: async (s) => {
    s.project();
    const repo = s.pair("box2", "none");
    s.pair("box3", "same");
    s.orca({ unreachable: ["box3"] });
    await s.plugin();
    for (const hostId of ["env:box2", "env:box3", "env:nowhere"]) { await s.rpc("v1.snapshot", { hostId }); await s.rpc("v1.pause.set", { hostId, paused: true }); await s.rpc("v1.config.show", { hostId, scope: "global" }); }
    await s.rpc("v1.installCli", { ...PAIRED, repoRoot: repo });
    await s.rpc("v1.snapshot", { ...PAIRED, force: true });
  } },
  { name: "paired-auto-update", play: async (s) => {
    s.project();
    const repo = s.pair("box2", "v5.0.0");
    s.env["OWLGATE_AUTO_UPDATE_CLI"] = "1";
    await s.plugin();
    await s.rpc("v1.snapshot", { ...PAIRED, repoRoot: repo });
    await s.until(async () => { const now = await s.peek("v1.snapshot", { ...PAIRED, repoRoot: repo, force: true }); return now?.cliVersion !== "5.0.0" && now?.cliAutoUpdate?.status === "idle" && now.statusSessionMs !== undefined; });
    s.note({ installed: s.installedVersion("box2") });
    await s.rpc("v1.snapshot", { ...PAIRED, repoRoot: repo, force: true });
    await s.rpc("v1.cliAutoUpdate.set", { ...PAIRED, enabled: false });
    await s.rpc("v1.snapshot", { ...PAIRED, repoRoot: repo, force: true });
  } },
];
