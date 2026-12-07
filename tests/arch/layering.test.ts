import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { analyzeArchitecture } from "../../tools/arch-check.js";

describe("Architecture: dependency direction and kernel purity (6.1)", () => {
  it("has zero layering or kernel-purity violations across src/", () => {
    const report = analyzeArchitecture(join(process.cwd(), "src"));
    for (const warn of report.warnings) {
      console.warn(`[arch-warn] ${warn.file}: ${warn.message}`);
    }
    expect(report.scannedFiles).toBeGreaterThan(0);
    expect(report.violations).toEqual([]);
  });

  it("reports a layering violation when kernel/ imports from adapters/", () => {
    const dir = mkdtempSync(join(tmpdir(), "owlgate-arch-kernel-adapter-"));
    try {
      mkdirSync(join(dir, "kernel"), { recursive: true });
      mkdirSync(join(dir, "adapters"), { recursive: true });
      writeFileSync(join(dir, "adapters", "orca.ts"), "export const run = () => 1;\n", "utf8");
      writeFileSync(
        join(dir, "kernel", "policy.ts"),
        'import { run } from "../adapters/orca.js";\nexport const v = run();\n',
        "utf8",
      );

      const report = analyzeArchitecture(dir);
      expect(report.violations).toEqual([
        expect.objectContaining({
          rule: "layering",
          file: "src/kernel/policy.ts",
          message: expect.stringContaining('Layer "kernel" must not import from "adapters"'),
        }),
      ]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("keeps ports/ pure: rejects imports from adapters/, kernel/, or node:*", () => {
    const dir = mkdtempSync(join(tmpdir(), "owlgate-arch-ports-"));
    try {
      mkdirSync(join(dir, "ports"), { recursive: true });
      mkdirSync(join(dir, "kernel"), { recursive: true });
      mkdirSync(join(dir, "adapters"), { recursive: true });
      writeFileSync(join(dir, "adapters", "io.ts"), "export const io = 1;\n", "utf8");
      writeFileSync(join(dir, "kernel", "k.ts"), "export const k = 1;\n", "utf8");
      writeFileSync(
        join(dir, "ports", "bad.ts"),
        [
          'import { readFileSync } from "node:fs";',
          'import { io } from "../adapters/io.js";',
          'import { k } from "../kernel/k.js";',
          "export type Bad = typeof readFileSync | typeof io | typeof k;",
        ].join("\n"),
        "utf8",
      );

      const report = analyzeArchitecture(dir);
      expect(report.violations).toHaveLength(3);
      expect(report.violations.some((v) => v.message.includes("node:fs"))).toBe(true);
      expect(report.violations.some((v) => v.message.includes('must not import from "adapters"'))).toBe(true);
      expect(report.violations.some((v) => v.message.includes('must not import from "kernel"'))).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
