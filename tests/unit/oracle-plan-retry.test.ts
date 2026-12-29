import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { normalizeWorktreePath } from "../../src/adapters/fs/path.js";
import { isSameFsPath } from "../../src/adapters/git/index.js";
import { confirmNextHint } from "../../src/apps/cli/commands/plan-confirmation-hint.js";
import { runCli } from "../../src/apps/cli/index.js";
import { copyDirectoryRecursiveSync } from "../helpers/git-template.js";
import { planProject, planText } from "../helpers/plan-project.js";

const cleanup: (() => void)[] = [];
afterEach(() => { while (cleanup.length) cleanup.pop()!(); });
const project = () => planProject(cleanup, { policy: "oracle:\n  confirm_plans: true\n" });
const plan = planText("Check the input.", "Run the tests.");

function commandOf(text: string | undefined) {
  const command = /`(owlgate oracle plan .+)`/.exec(text ?? "")?.[1];
  if (!command) throw new Error(`Missing plan retry in ${text}`);
  return command;
}

/** Capture the native shell's argv without starting a live OwlGate. */
function argumentsOf(command: string): string[] {
  const capture = `node -e 'console.log(JSON.stringify(process.argv.slice(1)))' -- ${command}`;
  const stdout = process.platform === "win32"
    ? execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", `[Console]::OutputEncoding = [Text.Encoding]::UTF8; ${capture}`], { encoding: "utf8" })
    : execFileSync("/bin/sh", ["-c", capture], { encoding: "utf8" });
  return JSON.parse(stdout);
}

describe("plan confirmation retry", () => {
  const quoted = process.platform === "win32" ? "feature owner's ‘$plan’.md" : "feature owner's \"$plan\".md";
  const cases: [string, string, boolean?][] = [["simple.md", ""], ["simple.md", "repo"], ["feature plan.md", "owner's repo"], [quoted, "owner's repo"]];
  if (process.platform !== "win32") cases.push(["feature plan.md", "team\\repo"], ["feature plan.md", "separate repo", true]);
  it.each(cases)("keeps %s and its project from a different cwd (root '%s')", async (file, name, separateGitDir) => {
    const p = project(), repo = name ? join(p.box, name) : p.root;
    if (name) copyDirectoryRecursiveSync(p.root, repo);
    if (separateGitDir) p.git("init", "-q", "--separate-git-dir", join(p.box, ".git"), repo);
    if (name.includes("\\")) copyDirectoryRecursiveSync(p.root, join(p.box, "team", "repo"));
    const path = join(p.root, file), elsewhere = { ...p.ctx, cwd: p.box, reviewProgress: () => {} };
    writeFileSync(path, plan);
    writeFileSync(join(p.root, "feature"), "# Other plan\n");
    const first = await runCli(["oracle", "plan", file, ...(name ? ["--repo-root", repo] : [])], p.ctx);
    expect(first.output.data).toMatchObject({ result: "CONFIRM", planPath: path });
    const id = String(first.output.data?.["caseId"]), command = commandOf(first.plainText);
    const why = await runCli(["why", id], elsewhere);
    const initial = argumentsOf(command), later = argumentsOf(commandOf(why.plainText));
    for (const words of [initial, later]) {
      expect(words.slice(0, -1)).toEqual(["owlgate", "oracle", "plan", path, "--repo-root"]);
      expect(isSameFsPath(words.at(-1)!, repo)).toBe(true);
    }
    const pending = await runCli(initial.slice(1), elsewhere);
    expect(pending.output.data).toMatchObject({ result: "CONFIRM", caseId: id, round: 1 });
    expect(commandOf(pending.plainText)).toBe(command);
    writeFileSync(path, `${plan}\n## Owner decision\n${first.output.data?.["confirmLine"]}\n> Go ahead.\n`);
    const confirmed = await p.run(later.slice(1), elsewhere.cwd);
    expect(confirmed).toMatchObject({ exit: 0, result: "APPROVE", caseId: id, data: { planPath: path, confirmed: true, confirmedFrom: `${id}/r1` } });
    expect(p.store(s => s.listCases())).toMatchObject([{ caseId: id, status: "approve", worktreePath: normalizeWorktreePath(repo) }]);
    expect(p.starts).toHaveLength(1);
  });

  const linked: [string, boolean][] = [["linked repo", false]];
  if (process.platform !== "win32") linked.push(["team\\linked", false], ["team\\linked", true]);
  it.each(linked)("only suggests a unique linked worktree in why (%s, sibling %s)", async (name, sibling) => {
    const p = project(), repo = join(p.box, name);
    p.git("worktree", "add", "-q", "-b", "side", repo);
    if (sibling) p.git("worktree", "add", "-q", "-b", "other", join(p.box, "team", "linked"));
    writeFileSync(p.plan, plan);
    const first = await runCli(["oracle", "plan", p.plan, "--repo-root", repo], p.ctx);
    expect(isSameFsPath(argumentsOf(commandOf(first.plainText)).at(-1)!, repo)).toBe(true);
    const why = await runCli(["why", String(first.output.data?.["caseId"])], { ...p.ctx, reviewProgress: () => {} });
    expect(why.plainText).toContain(String(first.output.data?.["confirmLine"]));
    if (sibling) {
      expect(why.plainText).not.toContain("owlgate oracle plan ");
      expect(why.plainText).toContain("original --repo-root");
    } else {
      const words = argumentsOf(commandOf(why.plainText));
      expect(isSameFsPath(words.at(-1)!, repo)).toBe(true);
      writeFileSync(p.plan, `${plan}\n## Owner decision\n${first.output.data?.["confirmLine"]}\n> Go ahead.\n`);
      expect(await p.run(words.slice(1))).toMatchObject({ result: "APPROVE", caseId: first.output.data?.["caseId"], data: { confirmed: true } });
    }
    expect(p.starts).toHaveLength(1);
  });

  it("rejects split targets before dispatch even when the prefix is a plan", async () => {
    const p = project();
    writeFileSync(join(p.root, "feature"), plan);
    const result = await p.run(["oracle", "plan", "feature", "plan.md", "--repo-root", p.root]);
    expect(result).toMatchObject({ exit: 2, result: "INVALID_ARGUMENT", error: { next_command: "owlgate oracle plan --help" }, dispatched: 0 });
  });

  it("quotes apostrophes and typographic single quotes for PowerShell", () => {
    const hint = confirmNextHint("plan-00000001", 1, "C:\\A's ‘$plan’.md", "C:/B's repo", "win32");
    expect(commandOf(hint)).toBe("owlgate oracle plan 'C:\\A''s ‘‘$plan’’.md' --repo-root 'C:/B''s repo'");
  });

  it("preserves terminal control characters as data instead of printing a different command", () => {
    const path = "/tmp/line\nbreak.md", repo = "/tmp/repo\u202e";
    const hint = confirmNextHint("plan-00000001", 1, path, repo, "linux");
    expect(hint).not.toContain("owlgate oracle plan ");
    expect(hint).not.toContain("\u202e");
    expect(JSON.parse(/\[.*\]/.exec(hint)![0])).toEqual(["oracle", "plan", path, "--repo-root", repo]);
  });
});
