import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { normalizeWorktreePath } from "../../src/adapters/fs/path.js";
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
  it.each([
    ["simple.md", false], ["simple.md", true], ["feature plan.md", true], [quoted, true],
  ] as const)("keeps %s and its project from a different cwd (explicit root %s)", async (file, explicit) => {
    const p = project(), repo = explicit ? join(p.box, "owner's repo") : p.root;
    if (explicit) copyDirectoryRecursiveSync(p.root, repo);
    const path = join(p.root, file), elsewhere = { ...p.ctx, cwd: p.box, reviewProgress: () => {} };
    writeFileSync(path, plan);
    writeFileSync(join(p.root, "feature"), "# Other plan\n");
    const first = await runCli(["oracle", "plan", file, ...(explicit ? ["--repo-root", repo] : [])], p.ctx);
    expect(first.output.data).toMatchObject({ result: "CONFIRM", planPath: path });
    const id = String(first.output.data?.["caseId"]), command = commandOf(first.plainText);
    const why = await runCli(["why", id], elsewhere);
    expect(commandOf(why.plainText)).toBe(command);
    const words = argumentsOf(command);
    expect(words).toEqual(["owlgate", "oracle", "plan", path, "--repo-root", normalizeWorktreePath(repo)]);
    const pending = await runCli(words.slice(1), elsewhere);
    expect(pending.output.data).toMatchObject({ result: "CONFIRM", caseId: id, round: 1 });
    expect(commandOf(pending.plainText)).toBe(command);
    writeFileSync(path, `${plan}\n## Owner decision\n${first.output.data?.["confirmLine"]}\n> Go ahead.\n`);
    const confirmed = await p.run(words.slice(1), elsewhere.cwd);
    expect(confirmed).toMatchObject({ exit: 0, result: "APPROVE", caseId: id, data: { planPath: path, confirmed: true, confirmedFrom: `${id}/r1` } });
    expect(p.store(s => s.listCases())).toMatchObject([{ caseId: id, status: "approve", worktreePath: normalizeWorktreePath(repo) }]);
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
