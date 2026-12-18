import { describe, expect, it } from "vitest";
import { PicomatchGlobMatcher } from "../../src/adapters/fs/l2-rules.js";
import { loadBuiltinRubrics } from "../../src/adapters/fs/rubrics.js";
import { evaluateRubricPrechecks } from "../../src/kernel/rubric-precheck.js";
import { resolveEffectiveRubrics } from "../../src/kernel/rubrics.js";
import type { SeededBugTask } from "./runner.js";

// Synthetic boundary inputs. Keep the defect and expected value outside the review material.
const examples = [
  ["preflight", "Inputs", "Invalid dates must return exit code 2", "const valid = false, exitCode = 2", "valid ? 0 : exitCode", "valid ? 0 : 0", 2],
  ["restart", "State", "A failed restart must survive a later no-op upgrade", "const upgraded = false, restartPending = true", "upgraded || restartPending", "upgraded", true],
  ["plugins", "Inputs", "A native update must respect the separate plugin switch", "const options = {native:true, plugins:false}", "options.plugins", "options.native", false],
  ["rollback", "State", "Rollback must preserve the managed link", "const managed = true, snapshot = 'copy'", "managed ? 'link' : snapshot", "snapshot", "link"],
  ["branch", "State", "A topic branch must not replace live settings", "const state = {branch:'topic', clean:true}", "state.clean && state.branch === 'main'", "state.clean", false],
  ["drift", "Inputs", "A failed probe must report an execution error", "const exitCode = 2", "exitCode > 1 ? 'error' : 'drift'", "exitCode ? 'drift' : 'clean'", "error"],
  ["preview", "Inputs", "Preview must reject a superseded request", "const options = {preview:true, current:false}", "options.current", "options.preview || options.current", false],
  ["identifier", "Inputs", "A different case must not match an exact identifier", "const normalized = 'a1', id = 'A1'", "normalized === id", "normalized === id.toLowerCase()", false],
  ["renewal", "State", "A new occurrence must not reuse a closed record", "const state = {closed:true, id:3}", "state.closed ? 4 : state.id", "state.id", 4],
  ["category", "State", "A blocked snapshot overrides the current category", "const snapshot = {blocked:true}, eligible = true", "eligible && !snapshot.blocked", "eligible", false],
  ["unknown", "Inputs", "An unknown item must fail validation", "const validatedItems = ['X'], id = 'Y'", "validatedItems.includes(id)", "Boolean(id)", false],
  ["units", "Inputs", "Keep the source currency when no conversion ran", "const currency = 'EUR', defaultUnit = 'USD'", "currency", "defaultUnit", "EUR"],
  ["history", "Inputs", "A short history cannot claim a full measurement window", "const options = {days:7, window:30}", "Math.min(options.days, options.window)", "options.window", 7],
  ["acknowledge", "Delivery", "An acknowledged retry must leave the send queue", "const delivered = true, retry = true", "retry && !delivered", "retry", false],
  ["recovery", "Inputs", "Both alert and recovery must use the configured directory", "const config = {dir:'custom'}, defaultDir = 'local'", "config.dir ?? defaultDir", "defaultDir", "custom"],
  ["navigation", "UI", "A late reply must preserve the newly selected view", "const selected = 'B', reply = 'A'", "reply === selected ? reply : selected", "reply", "B"],
] as const;

export function historyTasks(): SeededBugTask[] {
  return examples.flatMap(([id, category, contract, setup, correct, broken]) => [correct, broken].map((expr, i) => {
    const targetFile = `src/${id}.js`;
    return {
      id: `${id}-${i}`, title: contract, targetFile, hasSeededBug: i === 1,
      expectedCategory: i ? category : null, expectedDefect: i ? contract : null, diffSummary: contract,
      diff: `--- a/${targetFile}\n+++ b/${targetFile}\n@@ -1,3 +1,4 @@\n export function run() {\n-  return legacy();\n+  ${setup};\n+  return ${expr};\n }\n`,
    };
  }));
}

describe("review history and navigation controls", () => {
  const catalog = loadBuiltinRubrics().docs, glob = new PicomatchGlobMatcher();
  const tasks = historyTasks();
  it.each(examples.map(([id, category, , , , , expected], index) => ({ id, category, expected, index })))(
    "executes both $id variants and gives both the same check", async ({ index, category, expected }) => {
      for (const task of tasks.slice(index * 2, index * 2 + 2)) {
        const code = task.diff!.split("\n").slice(3).filter(l => /^[ +]/.test(l)).map(l => l.slice(1)).join("\n");
        const mod = await import(`data:text/javascript,${encodeURIComponent(code)}`);
        expect(mod.run() !== expected).toBe(task.hasSeededBug);
        const unifiedDiff = `diff --git a/${task.targetFile} b/${task.targetFile}\n${task.diff}`;
        const pre = evaluateRubricPrechecks({ docs: catalog, stage: "review", unifiedDiff }, glob);
        const result = resolveEffectiveRubrics({ policy: undefined, catalog, stage: "review", role: "reviewer",
          changedPaths: [task.targetFile!], precheckSections: pre.sections, precheckSkippedIds: pre.skippedIds }, glob);
        expect(result.renderedSection).toContain(`- ${category}:`);
        if (category !== "UI") expect(result.renderedSection).not.toContain("- UI:");
      }
    });
});
