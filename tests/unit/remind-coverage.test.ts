import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { runGit } from "../../src/adapters/git/index.js";
import { runCli } from "../../src/apps/cli/index.js";

let cwd: string;
const key = "owlgate.codex.instructions";
const configure = (value: string) => runGit(cwd, ["config", "--local", key, value]);
const hook = async (source = "startup", session_id = "s", client = "codex", event = "session_start") => {
  const result = await runCli(["remind", "--client", client, "--event", event], {
    cwd, stateDir: join(cwd, ".git", "state"), v1DbPath: join(cwd, ".git", "db"),
    env: { HOME: cwd, OWLGATE_GLOBAL_POLICY_PATH: join(cwd, ".git", "policy.yaml") },
    stdinText: JSON.stringify({ cwd, session_id, source }),
  });
  expect(result.exitCode).toBe(0);
  return JSON.parse(result.plainText ?? "").hookSpecificOutput?.additionalContext ?? "";
};

beforeEach(() => {
  cwd = mkdtempSync(join(tmpdir(), "owlgate-primer-"));
  vi.stubEnv("GIT_CONFIG_COUNT", "0");
  vi.stubEnv("GIT_CONFIG_GLOBAL", join(cwd, ".git", "global"));
  runGit(cwd, ["init", "-q", "-b", "main"]);
  runGit(cwd, ["-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "--allow-empty", "-m", "init"]);
  runGit(cwd, ["checkout", "-b", "feature"]);
});
afterEach(() => { vi.unstubAllEnvs(); rmSync(cwd, { recursive: true, force: true }); });

it("includes the decision route once alongside uncovered session defaults", async () => {
  const initial = await hook();
  expect(initial).toContain("owlgate oracle plan");
  expect(initial).toContain("owlgate review");
  expect(initial.match(/owlgate oracle decide/g)).toHaveLength(1);
  expect(initial).toMatch(/routine.*authorized.*reversible.*tie.*owlgate oracle decide.*before asking/i);
  expect(initial).not.toMatch(/presence|resting|online/i);
  expect(initial.length).toBeLessThan(400);
  writeFileSync(join(cwd, ".git", "global"), '[owlgate "codex"]\n instructions = plan\n');
  const reviewOnly = await hook();
  expect(reviewOnly).not.toContain("owlgate oracle plan");
  expect(reviewOnly).toContain("owlgate review");
  expect(reviewOnly).toContain("owlgate oracle decide");
  configure("review");
  const planOnly = await hook();
  expect(planOnly).toContain("owlgate oracle plan");
  expect(planOnly).not.toContain("owlgate review");
  expect(planOnly).toContain("owlgate oracle decide");
  configure("both");
  expect(await hook()).toBe("");
  expect(await hook("startup", "s", "claude")).toBe(initial);
  for (const value of ["none", "typo", "both\nplan"]) {
    configure(value);
    expect(await hook()).toBe(initial);
  }
});

it("only skips unchanged defaults on an identified resume, including after a turn", async () => {
  const initial = await hook();
  expect(await hook("startup", "s", "codex", "turn_start")).toBe("");
  expect(await hook("resume")).toBe("");
  expect(await hook("resume", "other")).toBe(initial);
  expect(await hook("resume", "")).toBe(initial);
  expect(await hook("resume", "s", "claude")).toBe(initial);
  expect(await hook("compact")).toBe(initial);
  expect(await hook("clear")).toBe(initial);
  configure("plan");
  expect(await hook("resume")).toContain("owlgate review");
  expect(await hook("resume")).toBe("");
});

it("keeps actual missing plan and review notices with full coverage and resets after compaction", async () => {
  configure("both");
  expect(await hook()).toBe("");
  writeFileSync(join(cwd, "app.ts"), "export const a = 1;");
  const turn = () => hook("startup", "s", "codex", "turn_start");
  const missingPlan = await turn();
  expect(missingPlan).toContain("owlgate oracle plan");
  expect(missingPlan).not.toContain("owlgate oracle decide");
  expect(await turn()).toBe("");
  runGit(cwd, ["add", "app.ts"]);
  runGit(cwd, ["-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-m", "change"]);
  expect(await turn()).toContain("owlgate review");
  expect(await turn()).toBe("");
  expect(await hook("compact")).toBe("");
  expect(await turn()).toContain("owlgate oracle plan");
});

it("never hides scope warnings when both defaults are covered", async () => {
  configure("both");
  runGit(cwd, ["checkout", "main"]);
  writeFileSync(join(cwd, "AGENTS.md"), "## Project Scope\n## Project Scope\n");
  runGit(cwd, ["add", "AGENTS.md"]);
  runGit(cwd, ["-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-m", "invalid scope"]);
  runGit(cwd, ["update-ref", "refs/remotes/origin/main", "HEAD"]);
  expect(await hook()).toContain("Project Scope");
  expect(await hook("resume")).toContain("Project Scope");
});

it("keeps mandatory confirmation on startup, resume and every turn", async () => {
  configure("both");
  writeFileSync(join(cwd, ".git", "policy.yaml"), "version: 1\noracle:\n  confirm_plans: true\n");
  for (const text of [await hook(), await hook("resume"), await hook("startup", "s", "codex", "turn_start")]) {
    expect(text).toContain("CONFIRM");
    expect(text).not.toContain("owlgate review");
    expect(text).not.toContain("owlgate oracle decide");
  }
});
