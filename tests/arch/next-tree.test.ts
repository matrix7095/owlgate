import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { analyzeArchitecture } from "../../tools/arch-check.js";
import { analyzeComplexity, MAX_BRANCHES, MAX_LINES } from "../../tools/complexity-check.js";
import { resolveOverlay } from "../../tools/overlay.js";
import vitestConfig from "../../vitest.config.js";
import { CLI_BUNDLE, latestBundle, TESTS_NEXT } from "../helpers/bundles.js";

const ROOT = resolve(import.meta.dirname, "../..");
const dir = mkdtempSync(join(tmpdir(), "owlgate-complexity-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

function check(name: string, files: Record<string, string>) {
  const root = join(dir, name);
  mkdirSync(root);
  for (const [file, text] of Object.entries(files)) writeFileSync(join(root, file), text);
  return analyzeComplexity(root).map((v) => v.rule);
}
const branchy = (n: number) => `export function f(x: number) {\n${"  if (x) x += 1;\n".repeat(n)}  return x;\n}\n`;

describe("the rewrite in next/", () => {
  it("starts the tree under test when a test needs its own process", () => {
    for (const bundle of [CLI_BUNDLE, latestBundle("owlgate-worker")]) expect(readFileSync(bundle, "utf8").includes("\n// next/kernel/policy.ts"), bundle).toBe(TESTS_NEXT);
  });

  it("never runs the rewrite from cached imports of the old tree", () => {
    const config = vitestConfig as unknown as (env: { mode: string }) => { test: { fsModuleCache?: boolean } };
    expect(config({ mode: "next" }).test.fsModuleCache).toBe(false);
  });

  it("keeps the layers, the branch and size limits, and has no import cycle", () => {
    expect(analyzeArchitecture(join(ROOT, "next")).violations).toEqual([]);
    expect(analyzeComplexity(join(ROOT, "next"))).toEqual([]);
  });

  it("reports a function, a file and an import that break a limit", () => {
    expect(check("branches", { "a.ts": branchy(MAX_BRANCHES), "b.ts": branchy(MAX_BRANCHES + 1) })).toEqual(["branches"]);
    expect(check("size", { "a.ts": "export {};\n".repeat(MAX_LINES), "b.ts": `export const x = "${"y".repeat(MAX_LINES * 100)}";\n` })).toEqual(["file-size"]);
    expect(check("cycle", { "a.ts": 'import "./b.js";\n', "b.ts": 'export * from "./c.js";\n', "c.ts": 'import "./a.js";\n' })).toEqual(["import-cycle"]);
    expect(check("types", { "a.ts": 'import type { B } from "./b.js";\nexport type A = B;\n', "b.ts": 'import "./a.js";\nexport type B = 1;\n' })).toEqual([]);
  });

  it("takes a module from next/ first and from src/ when it has not changed", () => {
    expect(resolveOverlay("../../src/kernel/policy.js", join(ROOT, "tests/unit/x.test.ts"))).toBe(join(ROOT, "next/kernel/policy.ts"));
    expect(resolveOverlay("./plan-evidence.js", join(ROOT, "next/kernel/policy.ts"))).toBe(join(ROOT, "src/kernel/plan-evidence.ts"));
    expect(resolveOverlay("./policy.js", join(ROOT, "src/kernel/roles.ts"))).toBe(join(ROOT, "next/kernel/policy.ts"));
    expect(resolveOverlay("yaml", join(ROOT, "src/kernel/policy.ts"))).toBeNull();
  });
});
