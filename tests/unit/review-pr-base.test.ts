import { existsSync } from "node:fs";
import { afterEach, expect, it } from "vitest";
import { planProject } from "../helpers/plan-project.js";

const cleanup: (() => void)[] = [];
afterEach(() => { for (const fn of cleanup.splice(0)) fn(); });

it("never starts or reuses a default-range review when the requested PR base is missing", async () => {
  const p = planProject(cleanup);
  const release = p.git("rev-parse", "HEAD");
  p.git("branch", "release", release);
  const main = p.commit({ "src/middle.ts": "b\n" });
  p.git("branch", "-f", "main", main);
  p.git("update-ref", "refs/remotes/origin/main", main);
  const headSha = p.commit({ "src/last.ts": "c\n" });
  const refused = { exit: 2, result: "BASE_UNRESOLVABLE", dispatched: 0, statuses: [] };
  const args = ["review", "--pr", "42"];
  for (const flags of [["--pr"], ["--pr="]]) {
    expect(await p.run(["review", ...flags])).toMatchObject({ exit: 2, result: "INVALID_ARGUMENT", dispatched: 0, statuses: [] });
  }
  expect(await p.run(args)).toMatchObject(refused);
  expect(existsSync(p.ctx.v1DbPath)).toBe(false);
  expect(await p.run(["review"])).toMatchObject({ result: "PASS", dispatched: 1 });
  expect(p.specs[0]).toContain(main);
  expect(p.specs[0]).not.toContain("src/middle.ts");
  expect(await p.run(args)).toMatchObject(refused);
  p.state.pr = { number: "42", headSha, state: "open", baseBranch: "" };
  expect(await p.run(args)).toMatchObject(refused);
  p.state.pr = { ...p.state.pr, baseBranch: "release", baseSha: release };
  expect(await p.run(args)).toMatchObject({ result: "PASS", dispatched: 1 });
  expect(p.specs[1]).toContain(release);
  expect(p.specs[1]).toContain("src/middle.ts");
  expect(p.specs[1]).toContain("src/last.ts");
  expect(await p.run([...args, "--sync-only"])).toMatchObject({ exit: 0, dispatched: 0, statuses: ["success"] });
  expect(await p.run(["review", "--sync-only", "--pr", "https://github.com/o/r/pull/42"])).toMatchObject({
    exit: 2, error: { details: { reason: "invalid_pr_number" } }, dispatched: 0, statuses: [],
  });
});
