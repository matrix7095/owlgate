import { expect, it } from "vitest";
import baseline from "./baseline.json" with { type: "json" };
import { evaluateEvalRun, thresholdsFromBaselinePp, type EvalTrialResult } from "./runner.js";

const options = thresholdsFromBaselinePp(baseline.thresholds, baseline.k_min_trials_per_cell);
const variants = ["control", "candidate"] as const;
const clean = baseline.tasks.filter((task) => !task.hasSeededBug);
const trials = variants.flatMap((variant) => baseline.tasks.flatMap((task) =>
  [1, 2].map((trial): EvalTrialResult => ({
    taskId: task.id, trial, variant, failedMidway: false,
    detectedBug: task.hasSeededBug || (task === clean[0] && trial === 1),
  })),
));

it("counts false positives among completed answers even when attempts mask the rise", () => {
  const partial = trials.map((t) => t.variant === "candidate" && t.trial === 2 && clean.some((c) => c.id === t.taskId)
    ? { ...t, failedMidway: true } : t);
  const result = evaluateEvalRun(baseline.tasks, partial, options);
  expect(result.controlAll.falsePositiveRate).toBe(1 / 12);
  expect(result.candidateAll.falsePositiveRate).toBe(1 / 12);
  expect(result.candidateCompletedOnly.falsePositiveRate).toBe(1 / 6);
  expect(result.pass).toBe(false);
  expect(result.reason).toContain("completed");
  expect(evaluateEvalRun(baseline.tasks, partial, { ...options, maxFalsePositiveRise: 1 / 12 }).pass).toBe(true);
});

for (const variant of variants) {
  it(`rejects an unanswered ${variant} task even with equal overall completion`, () => {
    const missing = clean[1]!.id;
    const input = trials.map((t) => ({
      ...t, failedMidway: t.variant === variant ? t.taskId === missing
        : t.trial === 2 && (t.taskId === missing || t.taskId === clean[2]!.id),
    }));
    const result = evaluateEvalRun(baseline.tasks, input, options);
    expect(result.candidateAll.completionRate).toBe(result.controlAll.completionRate);
    expect(result.pass).toBe(false);
    expect(result.reason).toContain(`${variant}/${missing}`);
  });
}

it("still rejects an all-attempt rise when completed rates are equal", () => {
  const input = trials.map((t) => t.trial === 2 && clean.some((c) => c.id === t.taskId)
    ? { ...t, failedMidway: t.variant === "control", detectedBug: t.taskId === clean[0]!.id } : t);
  const result = evaluateEvalRun(baseline.tasks, input, options);
  expect(result.candidateCompletedOnly.falsePositiveRate).toBe(result.controlCompletedOnly.falsePositiveRate);
  expect(result.pass).toBe(false);
});

it("allows a completed-only rise of exactly five points with partial coverage", () => {
  const input = trials.flatMap((t) => [0, 2].map((offset) => ({
    ...t, trial: t.trial + offset,
    failedMidway: t.variant === "candidate" && t.trial === 2 && offset === 2 && clean.slice(0, 4).some((c) => c.id === t.taskId),
    detectedBug: !clean.some((c) => c.id === t.taskId) || (t.variant === "candidate" && t.taskId === clean[0]!.id && t.trial + offset === 1),
  })));
  const result = evaluateEvalRun(baseline.tasks, input, options);
  expect(result.candidateCompletedOnly.falsePositiveRate).toBe(0.05);
  expect(result.pass).toBe(true);
});
