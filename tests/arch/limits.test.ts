import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { analyzeArchitecture } from "../../tools/arch-check.js";
import { analyzeComplexity, MAX_BRANCHES, MAX_LINES } from "../../tools/complexity-check.js";

const ROOT = resolve(import.meta.dirname, "../..");
const dir = mkdtempSync(join(tmpdir(), "owlgate-complexity-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

function check(name: string, files: Record<string, string>) {
  const root = join(dir, name);
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), text);
  }
  return analyzeComplexity(root).map((v) => v.rule);
}
const branchy = (n: number) => `export function f(x: number) {\n${"  if (x) x += 1;\n".repeat(n)}  return x;\n}\n`;

describe("the limits on src/", () => {
  it("keeps the layers, the branch and size limits, and has no import cycle", () => {
    expect(analyzeArchitecture(join(ROOT, "src")).violations).toEqual([]);
    expect(analyzeComplexity(join(ROOT, "src"))).toEqual([]);
  });

  it("reports a function, a file and an import that break a limit", () => {
    expect(check("branches", { "a.ts": branchy(MAX_BRANCHES), "b.ts": branchy(MAX_BRANCHES + 1) })).toEqual(["branches"]);
    expect(check("size", { "a.ts": "export {};\n".repeat(MAX_LINES), "b.ts": `export const x = "${"y".repeat(MAX_LINES * 100)}";\n` })).toEqual(["file-size"]);
    expect(check("cycle", { "a.ts": 'import "./b.js";\n', "b.ts": 'export * from "./c.js";\n', "c.ts": 'import "./a.js";\n' })).toEqual(["import-cycle"]);
    expect(check("types", { "a.ts": 'import type { B } from "./b.js";\nexport type A = B;\n', "b.ts": 'import "./a.js";\nexport type B = 1;\n' })).toEqual([]);
  });

  it("holds the samples of the panel to the same limits", () => {
    const file = "apps/plugin/panel.check.ts";
    expect(check("sample-size", { [file]: "export {};\n".repeat(MAX_LINES + 1) })).toEqual(["file-size"]);
    expect(check("sample-branches", { [file]: branchy(MAX_BRANCHES + 1) })).toEqual(["branches"]);
    expect(check("sample-cycle", { [file]: 'import "./b.js";\n', "apps/plugin/b.ts": 'import "./panel.check.js";\n' })).toEqual(["import-cycle"]);
  });
});
