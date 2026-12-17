import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createGitRepoTemplate } from "../helpers/git-template.js";
import { runGit } from "../../src/adapters/git/index.js";
import { runCli } from "../../src/apps/cli/index.js";
import { readProjectScope, withProjectScope } from "../../src/apps/cli/commands/project-scope.js";
import type { ForgePort } from "../../src/ports/forge.js";

const cleanup: (() => void)[] = [];
afterEach(() => { while (cleanup.length) cleanup.pop()!(); });

function repo(files: Record<string, string>, origin = true) {
  const tpl = createGitRepoTemplate({ files: { "README.md": "app\n", ...files } });
  const stateDir = mkdtempSync(join(tmpdir(), "og-onboard-"));
  cleanup.push(tpl.cleanup, () => rmSync(stateDir, { recursive: true, force: true }));
  if (origin) runGit(tpl.dir, ["update-ref", "refs/remotes/origin/main", "HEAD"]);
  const forge: ForgePort = { kind: "github", setCommitStatus: async () => ({ ok: true }), requireStatus: async () => ({ configured: true, manualSteps: [] }), getPullRequest: async () => null };
  const ctx = { cwd: tpl.dir, stateDir, v1DbPath: join(stateDir, "ledger.sqlite"), env: { OWLGATE_GLOBAL_POLICY_PATH: join(stateDir, "absent") }, forge };
  return { dir: tpl.dir, cli: (...args: string[]) => runCli([...args, "--json"], ctx), text: (...args: string[]) => runCli(args, ctx) };
}

const remindText = (res: Awaited<ReturnType<typeof runCli>>) => `${res.plainText ?? ""}${JSON.stringify(res.output)}`;

describe("readProjectScope", () => {
  it("classifies present, missing, invalid and unavailable scopes", () => {
    expect(readProjectScope(repo({ "AGENTS.md": "## Project Scope\nCook dishes.\n" }).dir)).toMatchObject({ status: "present", path: "AGENTS.md", body: "Cook dishes." });
    expect(readProjectScope(repo({ "AGENTS.md": "## Project Scope\n[Scope](docs/scope.md)\n", "docs/scope.md": "Cook dishes.\n" }).dir)).toMatchObject({ status: "present", path: "docs/scope.md" });
    expect(readProjectScope(repo({}).dir).status).toBe("missing");
    expect(readProjectScope(repo({ "AGENTS.md": "# Agents\n" }).dir).status).toBe("missing");
    expect(readProjectScope(repo({ "AGENTS.md": "## Project Scope\nA\n\n## Project Scope\nB\n" }).dir).status).toBe("invalid");
    expect(readProjectScope(repo({ "AGENTS.md": `## Project Scope\n${"x".repeat(2049)}\n` }).dir).status).toBe("invalid");
    expect(readProjectScope(repo({ "AGENTS.md": "## Project Scope\nCook dishes.\n" }, false).dir).status).toBe("unavailable");
  });

  it("keeps withProjectScope output unchanged", () => {
    expect(withProjectScope(repo({ "AGENTS.md": "## Project Scope\nCook dishes.\n" }).dir, "T")).toContain("Cook dishes.");
    expect(withProjectScope(repo({}).dir, "T")).toBe("T");
  });
});

describe("onboarding hints", () => {
  it("reports the scope in owlgate init and warns only when it is not present", async () => {
    const present = await repo({ "AGENTS.md": "## Project Scope\nCook dishes.\n" }).cli("init");
    expect(present.output.data?.["scope"]).toMatchObject({ status: "present", path: "AGENTS.md" });
    expect(JSON.stringify(present.output.warnings ?? [])).not.toContain("Project Scope");
    const missing = await repo({}).cli("init");
    expect(missing.output.data?.["scope"]).toMatchObject({ status: "missing" });
    expect(JSON.stringify(missing.output.warnings)).toContain("Onboard a project");
    const unavailable = await repo({}, false).cli("init");
    expect(unavailable.output.data?.["scope"]).toEqual({ status: "unavailable" });
    expect(JSON.stringify(unavailable.output.warnings)).toContain("Push or fetch the default branch");
  });

  it("adds one session-start line for a missing scope", async () => {
    const missing = repo({});
    writeFileSync(join(missing.dir, "README.md"), "app\n");
    expect(remindText(await missing.text("remind", "--client", "agy", "--event", "session_start"))).toContain("no valid Project Scope");
    const present = repo({ "AGENTS.md": "## Project Scope\nCook dishes.\n" });
    expect(remindText(await present.text("remind", "--client", "agy", "--event", "session_start"))).not.toContain("no valid Project Scope");
  });
});
