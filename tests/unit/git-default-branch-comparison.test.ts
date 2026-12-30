import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { readWorktreeChange } from "../../src/adapters/git/changes-async.js";
import { runGit } from "../../src/adapters/git/index.js";
import { testLocalPolicy } from "../../src/apps/plugin/hosts/local/policy-test.js";
import { readWorktreeDiff as panelDiff } from "../../src/apps/plugin/hosts/local/snapshot.js";
import { planProject } from "../helpers/plan-project.js";

const cleanup: (() => void)[] = [];
afterEach(() => { while (cleanup.length) cleanup.pop()!(); });

it("compares a remote-only nested default branch in status and both policy previews", async () => {
  const p = planProject(cleanup, { files: { "README.md": "base\n" }, policy: `rules:
  - when: { paths: ["README.md"], only: true }
    then: { action: skip }
  - default:
    then: { action: review }
` });
  const base = p.git("rev-parse", "HEAD"), dir = join(p.box, "checkout");
  p.git("branch", "-m", "main", "release/stable");
  p.commit({ "README.md": "base\nfeature\n" });
  p.git("switch", "-q", "release/stable");
  p.git("clone", "-q", "-b", "feature", p.root, dir);
  const git = (...args: string[]) => runGit(dir, args);
  expect(git("symbolic-ref", "refs/remotes/origin/HEAD")).toBe("refs/remotes/origin/release/stable");
  expect(git("branch", "--list", "release/stable")).toBe("");

  const check = async () => {
    const diff = { scope: "branch", files: 1, added: 1, deleted: 0 };
    expect((await p.run(["status"], dir)).data["worktreeDiff"]).toMatchObject(diff);
    expect(await panelDiff(dir)).toMatchObject(diff);
    const rule = { action: "skip", ruleIndex: 0 };
    expect((await p.run(["policy", "test", "--explain"], dir)).data).toMatchObject({
      ...rule, changedFiles: ["README.md"], totalLinesChanged: 1,
    });
    expect(await readWorktreeChange(dir)).toEqual({
      target: "HEAD", baseRef: base, files: [{ path: "README.md", added: 1, deleted: 0 }],
    });
    expect(await testLocalPolicy(dir, { availableModels: [], listWorktreeAgents: p.ctx.orca.listAgents! })).toMatchObject(rule);
  };
  await check();
  git("tag", "release/stable", "HEAD");
  git("tag", "origin/release/stable", "HEAD");
  await check();
  git("branch", "release/stable", base);
  await check();
});
