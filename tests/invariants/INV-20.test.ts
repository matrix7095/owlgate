import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { runGit } from "../../src/adapters/git/index.js";
import { runCli } from "../../src/apps/cli/index.js";

describe("INV-20: review --skip is refused when OWLGATE_ACTIVE=1 or --reason is missing", () => {
  it("refuses --skip without --reason and refuses --skip when OWLGATE_ACTIVE=1", async () => {
    const dir = mkdtempSync(join(tmpdir(), "owlgate-inv20-"));
    try {
      runGit(dir, ["init", "-b", "main"]);
      runGit(dir, ["config", "user.name", "OwlGate Test"]);
      runGit(dir, ["config", "user.email", "test@owlgate.local"]);
      writeFileSync(join(dir, "a.ts"), "export const a = 1;\n", "utf8");
      runGit(dir, ["add", "."]);
      runGit(dir, ["commit", "-m", "init"]);

      const dbPath = join(dir, "owlgate.v1.sqlite");

      const noReason = await runCli(["review", "--skip", "--json"], {
        cwd: dir,
        v1DbPath: dbPath,
        env: {},
      });
      expect(noReason.exitCode).toBe(2);
      expect(noReason.output.error?.code).toBe("SKIP_REASON_REQUIRED");

      const insideWorker = await runCli(
        ["review", "--skip", "--reason", "trying to bypass", "--json"],
        {
          cwd: dir,
          v1DbPath: dbPath,
          env: { OWLGATE_ACTIVE: "1" },
        },
      );
      expect(insideWorker.exitCode).toBe(2);
      expect(insideWorker.output.error?.code).toBe("RECURSIVE_GATE_BLOCKED");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
