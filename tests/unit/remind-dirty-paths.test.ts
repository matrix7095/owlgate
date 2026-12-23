import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { runGit } from "../../src/adapters/git/index.js";
import { runCli } from "../../src/apps/cli/index.js";

// The turn reminder classifies uncommitted paths with the push policy. It must see the real file names.
describe("owlgate remind: uncommitted paths", () => {
  it("treats a new folder of Markdown, also with a non-ASCII name, as exempt and still reminds for code", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "owlgate-remind-paths-"));
    try {
      const cwd = join(tmp, "repo");
      mkdirSync(cwd);
      runGit(cwd, ["init", "-b", "main"]);
      runGit(cwd, ["config", "user.name", "OwlGate Test"]);
      runGit(cwd, ["config", "user.email", "test@owlgate.local"]);
      writeFileSync(join(cwd, "src.ts"), "export const a = 1;\n");
      runGit(cwd, ["add", "."]);
      runGit(cwd, ["commit", "-m", "initial"]);
      runGit(cwd, ["checkout", "-b", "feat/notes"]);
      const turn = async (session_id: string) => (await runCli(["remind", "--client", "claude", "--event", "turn_start"], {
        cwd, stateDir: tmp, v1DbPath: join(tmp, "db"), env: {}, stdinText: JSON.stringify({ session_id }),
      })).output.data;

      for (const dir of ["notes", "文档"]) {
        mkdirSync(join(cwd, dir));
        writeFileSync(join(cwd, dir, "a.md"), "# Note\n");
      }
      expect(await turn("docs")).toMatchObject({ emitted: false, reason: "nothing_to_remind" });

      mkdirSync(join(cwd, "新模块"));
      writeFileSync(join(cwd, "新模块", "index.ts"), "export const b = 1;\n");
      expect(await turn("code")).toMatchObject({ emitted: true, kind: "missing_plan" });
    } finally { rmSync(tmp, { recursive: true, force: true }); }
  });

  it("reads a rename as its new name and skips the source field", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "owlgate-remind-rename-"));
    try {
      const cwd = join(tmp, "repo");
      mkdirSync(cwd);
      runGit(cwd, ["init", "-b", "main"]);
      runGit(cwd, ["config", "user.name", "OwlGate Test"]);
      runGit(cwd, ["config", "user.email", "test@owlgate.local"]);
      writeFileSync(join(cwd, "README"), "Guide\n");
      runGit(cwd, ["add", "."]);
      runGit(cwd, ["commit", "-m", "initial"]);
      runGit(cwd, ["checkout", "-b", "feat/move"]);
      mkdirSync(join(cwd, "docs"));
      runGit(cwd, ["mv", "README", "docs/README.md"]);
      const res = await runCli(["remind", "--client", "claude", "--event", "turn_start"], {
        cwd, stateDir: tmp, v1DbPath: join(tmp, "db"), env: {}, stdinText: JSON.stringify({ session_id: "s" }),
      });
      expect(res.output.data).toMatchObject({ emitted: false, reason: "nothing_to_remind" });
    } finally { rmSync(tmp, { recursive: true, force: true }); }
  });
});
