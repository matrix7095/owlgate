import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { validateReproFiles } from "../../src/kernel/events.js";

describe("INV-22: repro.files never overwrite git-tracked files or write outside the worktree", () => {
  const tracked = new Set(["src/index.ts", "package.json"]);

  it("rejects absolute paths, path traversal, .git paths, and tracked files", () => {
    fc.assert(
      fc.property(
        fc.constantFrom(
          "/etc/passwd",
          "../outside.ts",
          "a/../../escape.ts",
          ".git/config",
          "src/index.ts",
          "package.json",
          "C:\\Windows\\win.ini",
        ),
        (badPath) => {
          const res = validateReproFiles([{ path: badPath, content: "x" }], tracked);
          expect(res.ok).toBe(false);
        },
      ),
    );
  });

  it("accepts new relative test files inside the worktree", () => {
    const res = validateReproFiles(
      [{ path: "tests/repro-f1.test.ts", content: "expect(1).toBe(2);" }],
      tracked,
    );
    expect(res.ok).toBe(true);
  });
});
