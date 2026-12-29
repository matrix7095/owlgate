import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { evaluateToolBeforeHook } from "../../src/apps/plugin/hook.js";
import { testLocalPolicy } from "../../src/apps/plugin/hosts/local/policy-test.js";
import { runCli } from "../../src/apps/cli/index.js";
import { planProject, planText, verdict } from "../helpers/plan-project.js";

const cleanup: (() => void)[] = [];
afterEach(() => { while (cleanup.length) cleanup.pop()!(); });
type Project = ReturnType<typeof planProject>;
const url = "https://github.com/acme/app.git";
const refused = { exit: 2, result: "BASE_UNRESOLVABLE", dispatched: 0, statuses: [] };
const reviewed = { exit: 0, result: "PASS", dispatched: 1, statuses: ["pending", "success"] };

function unknownDefault(branch: string) {
  const p = planProject(cleanup);
  p.git("remote", "add", "origin", url);
  p.git("branch", "-m", "main", "trunk");
  p.git("update-ref", "-d", "refs/remotes/origin/main");
  p.git("update-ref", "refs/remotes/origin/trunk", "HEAD");
  p.git("switch", "-q", branch);
  return p;
}

async function push(p: Project, old: string, started: string[] = [], remote = ["origin", url], destination?: string) {
  const ref = "refs/heads/" + p.git("branch", "--show-current"), head = p.git("rev-parse", "HEAD");
  const stdinText = `${ref} ${head} ${destination ?? ref} ${old}\n`;
  const result = await runCli(["check-push", "--stdin", ...remote, "--json"], {
    ...p.ctx, stdinText, startAfterPush: ({ headSha }) => { started.push(headSha); },
  });
  expect(result.exitCode).toBe(0);
  expect(result.output.data?.["allowed"]).toBe(true);
  return result.output.data;
}

const rubric = ".owlgate/rubrics/guide.md", doc = "docs/guide.md";
it.each([
  [rubric, doc, true],
  [doc, rubric, true],
  [doc, "docs/moved.md", false],
] as const)("checks rename risk from %s to %s before review and push", async (from, to, protectedMove) => {
  const p = planProject(cleanup, { files: { [from]: "Guide\n" } }), base = p.git("rev-parse", "HEAD");
  mkdirSync(dirname(join(p.root, to)), { recursive: true });
  p.git("mv", from, to);
  const head = p.commit({});
  for (const renames of ["true", "false"]) {
    p.git("config", "diff.renames", renames);
    p.ctx.v1DbPath = join(p.box, `ledger-${renames}.sqlite`);
    const preview = await p.run(["policy", "test"]);
    expect(preview.data).toMatchObject(renames === "true" ? { changedFiles: [to], totalLinesChanged: 0 } : { changedFilesCount: 2, totalLinesChanged: 2 });
    const gate = await push(p, base, [], []);
    const review = await p.run(["review"]);
    if (protectedMove) {
      expect(preview.data).toMatchObject({ risk: "L2", action: "human", matchedFiles: [rubric] });
      expect(gate).toMatchObject({ reason: "unreviewed_head", reminders: [{ code: "UNREVIEWED_HEAD", headSha: head }] });
      expect(review).toMatchObject({ exit: 3, result: "ESCALATE_HUMAN", statuses: ["pending"], error: { details: { matchedFiles: [rubric] } } });
    } else {
      expect(preview.data).toMatchObject({ risk: "L0", action: "skip" });
      expect(gate).toMatchObject({ reason: "policy_skip" });
      expect(gate?.["reminders"]).toBeUndefined();
      expect(review).toMatchObject({ exit: 0, result: "skipped" });
    }
    expect(p.starts).toHaveLength(0);
  }
});

it("keeps a moved rubric visible to staged and committed previews and reminders without counting edits twice", async () => {
  const body = "one\ntwo\nthree\nfour\nfive\nsix\n";
  const p = planProject(cleanup, { files: { [rubric]: body } });
  p.git("config", "diff.renames", "true");
  mkdirSync(join(p.root, "docs"));
  p.git("mv", rubric, doc);
  writeFileSync(join(p.root, doc), body.replace("six", "seven\neight"));
  p.git("add", doc);
  for (const phase of ["staged", "committed"]) {
    if (phase === "committed") p.commit({});
    const expected = { risk: "L2", action: "human", matchedFiles: [rubric] };
    expect((await p.run(["policy", "test"])).data).toMatchObject({ ...expected, changedFiles: [doc], totalLinesChanged: 3 });
    expect(await testLocalPolicy(p.root, { availableModels: [], listWorktreeAgents: p.ctx.orca.listAgents! })).toMatchObject(expected);
    const reminder = await runCli(["remind", "--client", "claude", "--event", "turn_start"], { ...p.ctx, stdinText: JSON.stringify({ session_id: phase }) });
    expect(reminder.output.data).toMatchObject({ emitted: true, kind: "missing_plan" });
  }
});

it.each(["trunk", "feature"])("refuses an unknown base on %s before reuse or publication", async (branch) => {
  const p = unknownDefault(branch), base = p.git("rev-parse", "HEAD");
  p.commit({ "one.ts": "one" });
  expect(await p.run(["review", "--base", "origin/trunk"])).toMatchObject(reviewed);
  const middle = p.commit({ "two.ts": "two" });
  p.commit({ "three.ts": "three" });
  const old = branch === "trunk" ? base : "0".repeat(40);
  const reminder = { reason: "unreviewed_head", reminders: [{ code: "UNREVIEWED_HEAD" }] };
  expect(await p.run(["review"])).toMatchObject(refused);
  expect(await push(p, old)).toMatchObject(reminder);
  expect(await p.run(["review", "--base", middle])).toMatchObject(reviewed);
  expect(await p.run(["review", "--sync-only"])).toMatchObject(refused);
  expect(await p.run(["review"])).toMatchObject(refused);
  expect(await push(p, old)).toMatchObject(reminder);
  expect((await p.run(["check-push"])).data).toMatchObject(reminder);
  expect(await p.run(["review", "--base", "origin/trunk"])).toMatchObject(reviewed);
  expect(p.specs.at(-1)).toContain("two.ts");
  expect(p.specs.at(-1)).toContain("three.ts");
  expect(await push(p, old)).toMatchObject({ reason: "head_reviewed" });
  expect((await p.run(["check-push"])).data).toMatchObject({ reason: "head_reviewed" });
  p.git("symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/trunk");
  expect(await p.run(["review"])).toMatchObject(reviewed);
  expect(p.specs.at(-1)).toContain(base);
});

it.each(["main", "feature"])("assigns both new commits on %s with only upstream", async (branch) => {
  const p = planProject(cleanup);
  p.git("remote", "add", "origin", url);
  p.git("remote", "rename", "origin", "upstream");
  p.git("switch", "-q", branch);
  p.commit({ "one.ts": "one" });
  expect(await p.run(["review"])).toMatchObject(reviewed);
  p.commit({ "two.ts": "two" });
  p.commit({ "three.ts": "three" });
  expect(await p.run(["review"])).toMatchObject({ ...reviewed, data: { scope: { fileCount: 2 } } });
  expect(p.specs.at(-1)).toContain("two.ts");
  expect(p.specs.at(-1)).toContain("three.ts");
});

it("uses a sole remote's symbolic HEAD even when a feature has its own tracking ref", async () => {
  const p = unknownDefault("feature");
  p.git("remote", "rename", "origin", "upstream");
  const base = p.git("rev-parse", "HEAD");
  const earlier = p.commit({ "one.ts": "one" });
  p.git("update-ref", "refs/remotes/upstream/feature", earlier);
  p.commit({ "two.ts": "two" });
  expect(await p.run(["review"])).toMatchObject(refused);
  p.git("symbolic-ref", "refs/remotes/upstream/HEAD", "refs/remotes/upstream/trunk");
  expect(await p.run(["review"])).toMatchObject(reviewed);
  expect(p.specs.at(-1)).toContain(base);
  expect(p.specs.at(-1)).toContain("one.ts");
  expect(p.specs.at(-1)).toContain("two.ts");
});

it("uses the fetched upstream default with no local default or symbolic HEAD", async () => {
  const p = planProject(cleanup);
  p.git("remote", "add", "origin", url);
  p.git("remote", "rename", "origin", "upstream");
  p.git("branch", "-d", "main");
  p.commit({ "one.ts": "one" });
  expect(await p.run(["review"])).toMatchObject(reviewed);
  p.commit({ "two.ts": "two" });
  p.commit({ "three.ts": "three" });
  expect(await p.run(["review"])).toMatchObject({ ...reviewed, data: { scope: { fileCount: 2 } } });
  expect(p.specs.at(-1)).toContain("two.ts");
  expect(p.specs.at(-1)).toContain("three.ts");
});

it("checks coverage without stdin both in the CLI and in the plugin", async () => {
  const p = planProject(cleanup);
  p.git("remote", "add", "origin", url);
  p.git("switch", "-q", "main");
  const middle = p.commit({ "two.ts": "two" });
  p.commit({ "three.ts": "three" });
  const notifications: string[] = [];
  const hook = () => evaluateToolBeforeHook({ command: "git push origin main" }, {
    repoRoot: p.root, v1DbPath: p.ctx.v1DbPath, onNotify: (_title, body) => notifications.push(body),
  });
  expect(await p.run(["review", "--base", middle])).toMatchObject(reviewed);
  expect((await p.run(["check-push"])).data).toMatchObject({ reason: "unreviewed_head" });
  expect(hook()).toBeUndefined();
  expect(notifications).toHaveLength(1);
  expect(await p.run(["review"])).toMatchObject(reviewed);
  expect((await p.run(["check-push"])).data).toMatchObject({ reason: "head_reviewed" });
  expect(hook()).toBeUndefined();
  expect(notifications).toHaveLength(1);
});

it("publishes a complete feature review after merging the fetched main", async () => {
  const p = planProject(cleanup), started: string[] = [];
  p.git("remote", "add", "origin", url);
  const old = p.commit({ "one.ts": "one" });
  p.main({ "upstream.ts": "upstream" });
  p.git("merge", "-q", "--no-edit", "origin/main");
  const head = p.commit({ "two.ts": "two" });
  expect(await p.run(["review", "--base", "HEAD~1"])).toMatchObject(reviewed);
  expect(await push(p, old, started)).toMatchObject({ reason: "unreviewed_head" });
  expect(started).toEqual([]);
  expect(await p.run(["review"])).toMatchObject(reviewed);
  expect(await push(p, old, started)).toMatchObject({ reason: "head_reviewed" });
  expect(started).toEqual([head]);
});

it("does not use a different remote or a stale destination to fill a gap in the push", async () => {
  const p = planProject(cleanup), started: string[] = [];
  p.git("remote", "add", "origin", url);
  const old = p.git("rev-parse", "HEAD");
  const middle = p.commit({ "two.ts": "two" });
  p.git("update-ref", "refs/remotes/origin/main", middle);
  p.git("symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main");
  p.git("remote", "add", "fork", "https://github.com/other/app.git");
  p.git("update-ref", "refs/remotes/fork/main", old);
  p.git("update-ref", "refs/remotes/fork/feature", old);
  p.commit({ "three.ts": "three" });
  expect(await p.run(["review", "--base", middle])).toMatchObject(reviewed);
  const reminder = { reason: "unreviewed_head", reminders: [{ code: "UNREVIEWED_HEAD" }] };
  expect(await push(p, old, started, [])).toMatchObject(reminder);
  expect(await push(p, old, started, ["fork"])).toMatchObject(reminder);
  expect(await push(p, old, started, ["origin", url], "refs/heads/main")).toMatchObject(reminder);
  expect(started).toEqual([]);
  expect(await push(p, middle, started, [])).toMatchObject({ reason: "head_reviewed" });
});

it("checks all advertised destinations, including deletions, before scheduling a status", async () => {
  const p = planProject(cleanup), started: string[] = [], missing = "0".repeat(40);
  p.git("remote", "add", "origin", url);
  const old = p.git("rev-parse", "HEAD");
  const middle = p.commit({ "two.ts": "two" });
  p.git("update-ref", "refs/remotes/origin/backup", middle);
  const head = p.commit({ "three.ts": "three" });
  expect(await p.run(["review", "--base", middle])).toMatchObject(reviewed);
  const feature = `refs/heads/feature ${head} refs/heads/feature ${old}`;
  for (const [source, prior, count] of [[head, missing, 2], [head, old, 2], [missing, old, 1]] as const) {
    const second = `${source === missing ? "(delete)" : "refs/heads/feature"} ${source} refs/heads/backup ${prior}`;
    for (const remote of [[], ["origin", url]]) {
      const result = await runCli(["check-push", "--stdin", ...remote, "--json"], {
        ...p.ctx, stdinText: `${feature}\n${second}\n`, startAfterPush: ({ headSha }) => { started.push(headSha); },
      });
      expect(result).toMatchObject({ exitCode: 0, output: { data: {
        allowed: true, reason: "unreviewed_head", reminders: Array(count).fill({ code: "UNREVIEWED_HEAD" }),
      } } });
      expect(started).toEqual([]);
    }
  }
});

it("uses the advertised old main when a feature and main are pushed together", async () => {
  const p = planProject(cleanup), started: string[] = [];
  p.git("remote", "add", "origin", url);
  const old = p.git("rev-parse", "HEAD");
  const base = p.commit({ "main.ts": "base" });
  p.git("update-ref", "refs/remotes/origin/main", base);
  p.main({ "main.ts": "next" });
  const next = p.git("rev-parse", "origin/main");
  p.git("update-ref", "refs/remotes/origin/main", base);
  const head = p.commit({ "feature.ts": "feature" });
  expect(await p.run(["review"])).toMatchObject(reviewed);
  const stdinText = `refs/heads/feature ${head} refs/heads/feature ${old}\nrefs/heads/main ${next} refs/heads/main ${base}\n`;
  const result = await runCli(["check-push", "--stdin", "origin", url, "--json"], {
    ...p.ctx, stdinText, startAfterPush: ({ headSha }) => { started.push(headSha); },
  });
  expect(result).toMatchObject({ exitCode: 0, output: { data: {
    allowed: true, reminders: [{ ref: "refs/heads/main", headSha: next }],
  } } });
  expect(started).toEqual([head]);
});

it("keeps Oracle plan and decide rules on the parent when the review base is unknown", async () => {
  const p = unknownDefault("trunk");
  const rules = (name: string, rounds: number) => ({
    ".owlgate/policy.yaml": `version: 1\noracle:\n  plan_max_rounds: ${rounds}\n`,
    ".owlgate/rubrics/source.md": `---\nid: repo/source\nversion: 1\ndescription: Source\nroles: [oracle]\nstages: [plan, decide]\n---\n\n${name} rubric.\n`,
  });
  p.commit(rules("Parent", 3));
  const head = p.commit(rules("Checkout", 1));
  expect(await p.run(["review"])).toMatchObject(refused);
  const plan = await p.ask(planText("Compare the files.", "Run tests."), verdict("APPROVE"));
  expect(plan.data["planMaxRounds"]).toBe(3);
  expect(p.specs.at(-1)).toContain("Parent rubric.");
  await p.run(["presence", "delegate", "--repo", "--for", "1h"]);
  writeFileSync(p.plan, "question: Pick a lookup\naffected_paths: [src/a.ts]\noptions:\n  - {id: opt_a, label: Map}\n  - {id: opt_b, label: Array}\n");
  p.state.oracle = { kind: "decide", result: "DECIDE", option_id: "opt_a", confidence: "high", rationale: "Simple", rollback_plan: "Revert", compensation: { kind: "git_revert", summary: "Revert", base_sha: head } };
  expect(await p.run(["oracle", "decide", p.plan])).toMatchObject({ dispatched: 1 });
  expect(p.specs.at(-1)).toContain("Parent rubric.");
  expect(p.specs.at(-1)).not.toContain("Checkout rubric.");
});
