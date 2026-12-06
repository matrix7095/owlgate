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
});
