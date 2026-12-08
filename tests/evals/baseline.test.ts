import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import baselineJson from "./baseline.json" with { type: "json" };
import { evaluateEvalRun, type SeededBugTask } from "./runner.js";

const V1_PROMPT_FILES = [
  "prompts/reviewer.md",
  "prompts/oracle-plan.md",
  "prompts/oracle-decide.md",
  "prompts/oracle-arbitrate.md",
] as const;

describe("v1 Quality Evals baseline & threshold scorer", () => {
  it("enforces <= 5pp recall drop and <= 5pp false-positive rise on baseline seeded-bug tasks", () => {
    const tasks = baselineJson.tasks as readonly SeededBugTask[];
    expect(tasks.length).toBeGreaterThanOrEqual(5);

    const goodTrials = tasks.flatMap((t) => [
      { taskId: t.id, trial: 1, variant: "control" as const, detectedBug: t.hasSeededBug, failedMidway: false },
      { taskId: t.id, trial: 2, variant: "control" as const, detectedBug: t.hasSeededBug, failedMidway: false },
      { taskId: t.id, trial: 1, variant: "candidate" as const, detectedBug: t.hasSeededBug, failedMidway: false },
      { taskId: t.id, trial: 2, variant: "candidate" as const, detectedBug: t.hasSeededBug, failedMidway: false },
    ]);
    const okDecision = evaluateEvalRun(tasks, goodTrials);
    expect(okDecision.pass).toBe(true);
    expect(okDecision.candidateAll.recall).toBe(1);
    expect(okDecision.candidateAll.falsePositiveRate).toBe(0);

    const recallRegressed = goodTrials.map((tr) =>
      tr.variant === "candidate" && tr.taskId === "task-auth-bypass"
        ? { ...tr, detectedBug: false }
        : tr,
    );
    expect(evaluateEvalRun(tasks, recallRegressed).pass).toBe(false);

    const fprRegressed = goodTrials.map((tr) =>
      tr.variant === "candidate" && tr.taskId === "task-clean-refactor"
        ? { ...tr, detectedBug: true }
        : tr,
    );
    expect(evaluateEvalRun(tasks, fprRegressed).pass).toBe(false);
  });

  it("keeps all v1 Reviewer and Oracle prompt templates present and non-empty", () => {
    for (const rel of V1_PROMPT_FILES) {
      const full = join(process.cwd(), rel);
      expect(existsSync(full), `Missing prompt template: ${rel}`).toBe(true);
      expect(readFileSync(full, "utf8").trim().length).toBeGreaterThan(100);
    }
  });
});
