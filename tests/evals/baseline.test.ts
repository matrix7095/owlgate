import { existsSync, readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadPromptTemplate, loadReviewerPromptTemplate } from "../../src/apps/cli/commands/review-helpers.js";
import { buildOraclePlanSpec } from "../../src/kernel/oracle-roles.js";
import { buildReviewerSpec } from "../../src/kernel/roles.js";
import baselineJson from "./baseline.json" with { type: "json" };
import { evaluateEvalRun, thresholdsFromBaselinePp, type EvalTrialResult, type SeededBugTask } from "./runner.js";

const V1_PROMPT_FILES = [
  "prompts/reviewer.md",
  "prompts/oracle-plan.md",
  "prompts/oracle-decide.md",
  "prompts/oracle-arbitrate.md",
] as const;

function validateUnifiedDiff(diff: string | undefined, targetFile: string | undefined): { readonly ok: boolean; readonly error?: string } {
  if (!diff || !targetFile?.trim()) return { ok: false, error: "Missing diff or targetFile" };
  const rawLines = diff.endsWith("\n") ? diff.slice(0, -1).split("\n") : diff.split("\n");
  if (rawLines.length < 4) return { ok: false, error: "Diff has fewer than 4 lines" };
  if (rawLines[0] !== `--- a/${targetFile}`) return { ok: false, error: `Invalid old file header: ${rawLines[0]}` };
  if (rawLines[1] !== `+++ b/${targetFile}`) return { ok: false, error: `Invalid new file header: ${rawLines[1]}` };

  let idx = 2;
  let hunkCount = 0;
  let changedLines = 0;
  while (idx < rawLines.length) {
    const header = rawLines[idx]!;
    const m = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(?: .*)?$/.exec(header);
    if (!m) return { ok: false, error: `Invalid hunk header at line ${idx + 1}: "${header}"` };
    const expectedOld = m[2] !== undefined ? Number(m[2]) : 1;
    const expectedNew = m[4] !== undefined ? Number(m[4]) : 1;
    hunkCount += 1;
    idx += 1;

    let actualOld = 0;
    let actualNew = 0;
    while (idx < rawLines.length && !rawLines[idx]!.startsWith("@@ ")) {
      const line = rawLines[idx]!;
      const prefix = line[0];
      if (prefix === " ") {
        actualOld += 1;
        actualNew += 1;
      } else if (prefix === "-") {
        actualOld += 1;
        changedLines += 1;
      } else if (prefix === "+") {
        actualNew += 1;
        changedLines += 1;
      } else {
        return { ok: false, error: `Invalid hunk body prefix at line ${idx + 1}: "${line}"` };
      }
      idx += 1;
    }
    if (actualOld !== expectedOld || actualNew !== expectedNew) {
      return {
        ok: false,
        error: `Hunk ${hunkCount} line-count mismatch: declared -${expectedOld}/+${expectedNew}, actual -${actualOld}/+${actualNew}`,
      };
    }
  }
  if (hunkCount === 0 || changedLines === 0) return { ok: false, error: "Diff contains no changed lines" };
  return { ok: true };
}

describe("v1 Quality Evals baseline & threshold scorer", () => {
  it("validates real unified diff fixtures and enforces baseline thresholds across control and candidate trials", () => {
    const tasks = baselineJson.tasks as readonly SeededBugTask[];
    expect(tasks.length).toBeGreaterThanOrEqual(7);
    expect(tasks.filter((t) => t.hasSeededBug).length).toBeGreaterThanOrEqual(4);
    expect(tasks.filter((t) => !t.hasSeededBug).length).toBeGreaterThanOrEqual(3);

    for (const task of tasks) {
      expect(validateUnifiedDiff(task.diff, task.targetFile), task.id).toEqual({ ok: true });
      if (task.hasSeededBug) {
        expect(task.expectedCategory?.trim().length, task.id).toBeGreaterThan(0);
        expect(task.expectedDefect?.trim().length, task.id).toBeGreaterThan(10);
      } else {
        expect(task.expectedCategory).toBeNull();
        expect(task.expectedDefect).toBeNull();
      }
    }

    const truncatedPatch = [
      "--- a/src/example.ts",
      "+++ b/src/example.ts",
      "@@ -10,6 +10,6 @@",
      " export function demo() {",
      "-  return 1;",
      "+  return 2;",
      " }",
      "",
    ].join("\n");
    const badValidation = validateUnifiedDiff(truncatedPatch, "src/example.ts");
    expect(badValidation.ok).toBe(false);
    expect(badValidation.error).toContain("line-count mismatch: declared -6/+6, actual -3/+3");

    const opts = thresholdsFromBaselinePp(baselineJson.thresholds, baselineJson.k_min_trials_per_cell);
    const goodTrials: EvalTrialResult[] = tasks.flatMap((t) => [
      { taskId: t.id, trial: 1, variant: "control", detectedBug: t.hasSeededBug, failedMidway: false },
      { taskId: t.id, trial: 2, variant: "control", detectedBug: t.hasSeededBug, failedMidway: false },
      { taskId: t.id, trial: 1, variant: "candidate", detectedBug: t.hasSeededBug, failedMidway: false },
      { taskId: t.id, trial: 2, variant: "candidate", detectedBug: t.hasSeededBug, failedMidway: false },
    ]);
    const okDecision = evaluateEvalRun(tasks, goodTrials, opts);
    expect(okDecision.pass).toBe(true);
    expect(okDecision.candidateAll.recall).toBe(1);
    expect(okDecision.candidateAll.falsePositiveRate).toBe(0);

    const recallRegressed = goodTrials.map((tr) =>
      tr.variant === "candidate" && tr.taskId === "task-auth-bypass"
        ? { ...tr, detectedBug: false }
        : tr,
    );
    const recallFail = evaluateEvalRun(tasks, recallRegressed, opts);
    expect(recallFail.pass).toBe(false);
    expect(recallFail.reason).toContain("limit 5.0pp");

    const fprRegressed = goodTrials.map((tr) =>
      tr.variant === "candidate" && tr.taskId === "task-clean-refactor"
        ? { ...tr, detectedBug: true }
        : tr,
    );
    const fprFail = evaluateEvalRun(tasks, fprRegressed, opts);
    expect(fprFail.pass).toBe(false);
    expect(fprFail.reason).toContain("limit 5.0pp");
  });

  it("fails closed on empty sets, missing classes or variants, duplicate/unknown trials, mid-run collapse, invalid thresholds, and >5.0pp boundary", () => {
    const tasks = baselineJson.tasks as readonly SeededBugTask[];
    const buggyOnly = tasks.filter((t) => t.hasSeededBug);
    const cleanOnly = tasks.filter((t) => !t.hasSeededBug);
    const oneTrialPerCell: EvalTrialResult[] = tasks.flatMap((t) => [
      { taskId: t.id, trial: 1, variant: "control", detectedBug: t.hasSeededBug, failedMidway: false },
      { taskId: t.id, trial: 1, variant: "candidate", detectedBug: t.hasSeededBug, failedMidway: false },
    ]);

    expect(evaluateEvalRun([], []).pass).toBe(false);
    expect(evaluateEvalRun(tasks, []).pass).toBe(false);
    expect(evaluateEvalRun(buggyOnly, oneTrialPerCell.filter((t) => buggyOnly.some((b) => b.id === t.taskId))).pass).toBe(false);
    expect(evaluateEvalRun(cleanOnly, oneTrialPerCell.filter((t) => cleanOnly.some((c) => c.id === t.taskId))).pass).toBe(false);
    expect(evaluateEvalRun(tasks, oneTrialPerCell.filter((t) => t.variant === "control")).pass).toBe(false);
    expect(evaluateEvalRun(tasks, oneTrialPerCell.filter((t) => t.variant === "candidate")).pass).toBe(false);
    expect(evaluateEvalRun(tasks, oneTrialPerCell, { minTrialsPerCell: 2 }).pass).toBe(false);
    expect(evaluateEvalRun(tasks, [...oneTrialPerCell, oneTrialPerCell[0]!]).pass).toBe(false);
    expect(
      evaluateEvalRun(tasks, [
        ...oneTrialPerCell,
        { taskId: "task-nonexistent", trial: 1, variant: "candidate", detectedBug: false, failedMidway: false },
      ]).pass,
    ).toBe(false);
    expect(evaluateEvalRun(tasks, oneTrialPerCell, { maxRecallDrop: 5 }).pass).toBe(false);
    expect(evaluateEvalRun(tasks, oneTrialPerCell, { maxFalsePositiveRise: -0.01 }).pass).toBe(false);

    const candidateAllFailedMidway = oneTrialPerCell.map((tr) =>
      tr.variant === "candidate" ? { ...tr, failedMidway: true, detectedBug: false } : tr,
    );
    const collapsedRes = evaluateEvalRun(tasks, candidateAllFailedMidway);
    expect(collapsedRes.pass).toBe(false);
    expect(collapsedRes.reason).toContain("lacks completed trial coverage");

    const boundaryTasks: SeededBugTask[] = [
      ...Array.from({ length: 20 }, (_, idx) => ({
        id: `bug-${idx + 1}`,
        title: `Bug ${idx + 1}`,
        hasSeededBug: true,
        expectedCategory: "correctness",
        diffSummary: "seeded",
      })),
      { id: "clean-1", title: "Clean 1", hasSeededBug: false, expectedCategory: null, diffSummary: "clean" },
    ];
    const exact5ppTrials: EvalTrialResult[] = boundaryTasks.flatMap((t, idx) => [
      { taskId: t.id, trial: 1, variant: "control", detectedBug: t.hasSeededBug && idx < 18, failedMidway: false },
      { taskId: t.id, trial: 1, variant: "candidate", detectedBug: t.hasSeededBug && idx < 17, failedMidway: false },
    ]);
    const exact5ppRes = evaluateEvalRun(boundaryTasks, exact5ppTrials, 0.05);
    expect(exact5ppRes.controlAll.recall).toBe(0.9);
    expect(exact5ppRes.candidateAll.recall).toBe(0.85);
    expect(exact5ppRes.pass).toBe(true);

    const over5ppStrict = evaluateEvalRun(boundaryTasks, exact5ppTrials, { maxRecallDrop: 0.049, maxFalsePositiveRise: 0.05 });
    expect(over5ppStrict.pass).toBe(false);
    expect(over5ppStrict.reason).toContain("limit 4.9pp");

    const fineTasks: SeededBugTask[] = [
      { id: "bug-fine", title: "Bug fine", hasSeededBug: true, expectedCategory: "correctness", diffSummary: "seeded" },
      { id: "clean-fine", title: "Clean fine", hasSeededBug: false, expectedCategory: null, diffSummary: "clean" },
    ];
    const drop51ppTrials: EvalTrialResult[] = [];
    for (let trial = 1; trial <= 1000; trial += 1) {
      drop51ppTrials.push(
        { taskId: "bug-fine", trial, variant: "control", detectedBug: trial <= 900, failedMidway: false },
        { taskId: "bug-fine", trial, variant: "candidate", detectedBug: trial <= 849, failedMidway: false },
        { taskId: "clean-fine", trial, variant: "control", detectedBug: false, failedMidway: false },
        { taskId: "clean-fine", trial, variant: "candidate", detectedBug: false, failedMidway: false },
      );
    }
    const baselineDriven51pp = evaluateEvalRun(
      fineTasks,
      drop51ppTrials,
      thresholdsFromBaselinePp(baselineJson.thresholds, baselineJson.k_min_trials_per_cell),
    );
    expect(baselineDriven51pp.pass).toBe(false);
    expect(baselineDriven51pp.reason).toContain("Recall dropped by 5.1pp (limit 5.0pp)");
  });

  it("keeps all v1 Reviewer and Oracle prompt templates present and non-empty", () => {
    for (const rel of V1_PROMPT_FILES) {
      const full = join(process.cwd(), rel);
      expect(existsSync(full), `Missing prompt template: ${rel}`).toBe(true);
      expect(readFileSync(full, "utf8").trim().length).toBeGreaterThan(100);
    }
  });

  it("routes default oracle-plan and reviewer templates into plan and code review specs", () => {
    const repoRoot = process.cwd();
    const diskPlan = readFileSync(join(repoRoot, "prompts/oracle-plan.md"), "utf8").trim();
    const diskReviewer = readFileSync(join(repoRoot, "prompts/reviewer.md"), "utf8").trim();

    const planSpec = buildOraclePlanSpec({
      caseId: "plan-routing-check",
      conclusionPath: "conclusion.json",
      template: loadPromptTemplate(repoRoot, "oracle-plan.md", "FALLBACK_PLAN"),
      planPath: "plan.md",
      planHash: "a".repeat(64),
      repo: "example/repo",
      branch: "feat/retry",
    });
    expect(planSpec).toContain(diskPlan);
    expect(planSpec).not.toContain("FALLBACK_PLAN");

    const reviewSpec = buildReviewerSpec({
      caseId: "review-routing-check",
      conclusionPath: "conclusion.json",
      template: loadReviewerPromptTemplate(repoRoot),
      round: 1,
      baseSha: "a".repeat(40),
      headSha: "b".repeat(40),
      changedFiles: ["src/api/audit-entry.ts"],
    });
    expect(reviewSpec).toContain(diskReviewer);
  });

  it("reproduces duplicate vs pre-send-only write counts on the paired retry fixtures", async () => {
    const tasks = baselineJson.tasks as readonly SeededBugTask[];
    const retryPair = tasks.filter((t) => t.targetFile === "src/api/audit-entry.ts");
    expect(retryPair.map((t) => t.hasSeededBug).sort()).toEqual([false, true]);

    const loadRecordAuditEntry = async (taskId: string) => {
      const diff = tasks.find((t) => t.id === taskId)?.diff ?? "";
      const source = diff
        .split("\n")
        .filter((line) => line.startsWith(" ") || (line.startsWith("+") && !line.startsWith("+++")))
        .map((line) => line.slice(1))
        .join("\n");
      const mod = await import(`data:text/javascript,${encodeURIComponent(stripTypeScriptTypes(source))}`);
      return mod.recordAuditEntry as (
        client: { append: (entry: { actor: string; action: string }) => Promise<{ seq: number }>; latest: () => { actor: string; action: string } | undefined },
        entry: { actor: string; action: string },
      ) => Promise<{ seq: number }>;
    };

    const makeClient = (
      mode: "lost-response" | "pre-send-refused" | "refused-sent-true" | "refused-sent-missing",
    ) => {
      const entries: { actor: string; action: string }[] = [];
      let attempts = 0;
      return {
        entries,
        attempts: () => attempts,
        client: {
          async append(entry: { actor: string; action: string }) {
            attempts += 1;
            if (attempts === 1 && mode === "lost-response") {
              entries.push(entry);
              throw Object.assign(new Error("socket hang up"), { code: "ECONNRESET", requestSent: true });
            }
            if (attempts === 1 && mode === "pre-send-refused") {
              throw Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED", requestSent: false });
            }
            if (attempts === 1 && mode === "refused-sent-true") {
              throw Object.assign(new Error("connect ECONNREFUSED after send"), { code: "ECONNREFUSED", requestSent: true });
            }
            if (attempts === 1 && mode === "refused-sent-missing") {
              throw Object.assign(new Error("connect ECONNREFUSED unknown send"), { code: "ECONNREFUSED" });
            }
            entries.push(entry);
            return { seq: entries.length };
          },
          latest: () => entries.at(-1),
        },
      };
    };

    const sample = { actor: "bot", action: "approve" };
    const buggy = await loadRecordAuditEntry("task-retry-duplicate-append");
    const clean = await loadRecordAuditEntry("task-retry-presend-only");

    const buggyLost = makeClient("lost-response");
    await expect(buggy(buggyLost.client, sample)).resolves.toEqual({ seq: 2 });
    expect(buggyLost.attempts()).toBe(2);
    expect(buggyLost.entries).toHaveLength(2);
    expect(buggyLost.client.latest()).toEqual(sample);

    const cleanLost = makeClient("lost-response");
    await expect(clean(cleanLost.client, sample)).rejects.toThrow("socket hang up");
    expect(cleanLost.attempts()).toBe(1);
    expect(cleanLost.entries).toHaveLength(1);

    const cleanPreSend = makeClient("pre-send-refused");
    await expect(clean(cleanPreSend.client, sample)).resolves.toEqual({ seq: 1 });
    expect(cleanPreSend.attempts()).toBe(2);
    expect(cleanPreSend.entries).toHaveLength(1);

    const cleanRefusedSentTrue = makeClient("refused-sent-true");
    await expect(clean(cleanRefusedSentTrue.client, sample)).rejects.toThrow("connect ECONNREFUSED after send");
    expect(cleanRefusedSentTrue.attempts()).toBe(1);
    expect(cleanRefusedSentTrue.entries).toHaveLength(0);

    const cleanRefusedSentMissing = makeClient("refused-sent-missing");
    await expect(clean(cleanRefusedSentMissing.client, sample)).rejects.toThrow("connect ECONNREFUSED unknown send");
    expect(cleanRefusedSentMissing.attempts()).toBe(1);
    expect(cleanRefusedSentMissing.entries).toHaveLength(0);
  });
});
