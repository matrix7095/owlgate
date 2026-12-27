export interface SeededBugTask {
  readonly id: string;
  readonly title: string;
  readonly hasSeededBug: boolean;
  readonly expectedCategory: string | null;
  readonly expectedDefect?: string | null;
  readonly targetFile?: string;
  readonly diffSummary: string;
  readonly diff?: string;
}

export interface EvalTrialResult {
  readonly taskId: string;
  readonly trial: number;
  readonly variant: "control" | "candidate";
  readonly detectedBug: boolean;
  readonly failedMidway: boolean;
}

export interface EvalSummary {
  readonly recall: number;
  readonly falsePositiveRate: number;
  readonly completionRate: number;
}

export interface EvalGateOptions {
  readonly maxRecallDrop?: number;
  readonly maxFalsePositiveRise?: number;
  readonly minTrialsPerCell?: number;
}

export interface EvalGateDecision {
  readonly pass: boolean;
  readonly controlAll: EvalSummary;
  readonly candidateAll: EvalSummary;
  readonly controlCompletedOnly: EvalSummary;
  readonly candidateCompletedOnly: EvalSummary;
  readonly reason: string;
}

const THRESHOLD_EPS = 1e-9;

export function thresholdsFromBaselinePp(
  thresholds: { readonly max_recall_drop_pp: number; readonly max_false_positive_rise_pp: number },
  minTrialsPerCell = 1,
): EvalGateOptions {
  return {
    maxRecallDrop: thresholds.max_recall_drop_pp / 100,
    maxFalsePositiveRise: thresholds.max_false_positive_rise_pp / 100,
    minTrialsPerCell,
  };
}

function zeroSummary(): EvalSummary {
  return { recall: 0, falsePositiveRate: 0, completionRate: 0 };
}

function summarize(tasks: ReadonlyMap<string, SeededBugTask>, trials: readonly EvalTrialResult[], excludeFailed: boolean): EvalSummary {
  const filtered = excludeFailed ? trials.filter((t) => !t.failedMidway) : trials;
  const buggy = filtered.filter((t) => tasks.get(t.taskId)?.hasSeededBug === true);
  const clean = filtered.filter((t) => tasks.get(t.taskId)?.hasSeededBug === false);
  const recall = buggy.length === 0 ? 0 : buggy.filter((t) => !t.failedMidway && t.detectedBug).length / buggy.length;
  const fpr = clean.length === 0 ? 1 : clean.filter((t) => !t.failedMidway && t.detectedBug).length / clean.length;
  const completionRate = trials.length === 0 ? 0 : trials.filter((t) => !t.failedMidway).length / trials.length;
  return { recall, falsePositiveRate: fpr, completionRate };
}

function failClosedDecision(
  reason: string,
  summaries?: {
    readonly controlAll: EvalSummary;
    readonly candidateAll: EvalSummary;
    readonly controlCompletedOnly: EvalSummary;
    readonly candidateCompletedOnly: EvalSummary;
  },
): EvalGateDecision {
  const z = zeroSummary();
  return {
    pass: false,
    controlAll: summaries?.controlAll ?? z,
    candidateAll: summaries?.candidateAll ?? z,
    controlCompletedOnly: summaries?.controlCompletedOnly ?? z,
    candidateCompletedOnly: summaries?.candidateCompletedOnly ?? z,
    reason,
  };
}

export function evaluateEvalRun(
  tasks: readonly SeededBugTask[],
  trials: readonly EvalTrialResult[],
  maxDropOrOptions: number | EvalGateOptions = 0.05,
): EvalGateDecision {
  const opts: EvalGateOptions = typeof maxDropOrOptions === "number"
    ? { maxRecallDrop: maxDropOrOptions, maxFalsePositiveRise: maxDropOrOptions, minTrialsPerCell: 1 }
    : maxDropOrOptions;
  const maxRecallDrop = opts.maxRecallDrop ?? 0.05;
  const maxFalsePositiveRise = opts.maxFalsePositiveRise ?? 0.05;
  const minTrialsPerCell = opts.minTrialsPerCell ?? 1;

  if (
    !Number.isFinite(maxRecallDrop) || maxRecallDrop < 0 || maxRecallDrop > 1 ||
    !Number.isFinite(maxFalsePositiveRise) || maxFalsePositiveRise < 0 || maxFalsePositiveRise > 1
  ) {
    return failClosedDecision(
      `Invalid threshold configuration: expected fractions in [0, 1] (got maxRecallDrop=${String(maxRecallDrop)}, maxFalsePositiveRise=${String(maxFalsePositiveRise)}).`,
    );
  }
  if (!Number.isInteger(minTrialsPerCell) || minTrialsPerCell < 1) {
    return failClosedDecision(`Invalid minTrialsPerCell: expected integer >= 1 (got ${String(minTrialsPerCell)}).`);
  }
  if (tasks.length === 0) {
    return failClosedDecision("Evaluation task set is empty.");
  }

  const taskMap = new Map<string, SeededBugTask>();
  let buggyTaskCount = 0;
  let cleanTaskCount = 0;
  for (const t of tasks) {
    const id = t.id?.trim();
    if (!id) return failClosedDecision("Evaluation task is missing a non-empty id.");
    if (taskMap.has(id)) return failClosedDecision(`Duplicate evaluation task id "${id}".`);
    taskMap.set(id, t);
    if (t.hasSeededBug) buggyTaskCount += 1;
    else cleanTaskCount += 1;
  }
  if (buggyTaskCount === 0) {
    return failClosedDecision("Evaluation task set has zero seeded-bug tasks.");
  }
  if (cleanTaskCount === 0) {
    return failClosedDecision("Evaluation task set has zero clean control tasks.");
  }
  if (trials.length === 0) {
    return failClosedDecision("Evaluation trial list is empty.");
  }

  const seenTrialKeys = new Set<string>();
  const cellCounts = new Map<string, number>();
  for (const tr of trials) {
    if (tr.variant !== "control" && tr.variant !== "candidate") {
      return failClosedDecision(`Invalid trial variant "${String(tr.variant)}".`);
    }
    if (!taskMap.has(tr.taskId)) {
      return failClosedDecision(`Trial references unknown taskId "${tr.taskId}".`);
    }
    if (!Number.isInteger(tr.trial) || tr.trial < 1) {
      return failClosedDecision(`Invalid trial number "${String(tr.trial)}" for task "${tr.taskId}".`);
    }
    const trialKey = `${tr.variant}:${tr.taskId}:${tr.trial}`;
    if (seenTrialKeys.has(trialKey)) {
      return failClosedDecision(`Duplicate trial result "${trialKey}".`);
    }
    seenTrialKeys.add(trialKey);
    const cellKey = `${tr.variant}:${tr.taskId}`;
    cellCounts.set(cellKey, (cellCounts.get(cellKey) ?? 0) + 1);
  }

  for (const variant of ["control", "candidate"] as const) {
    for (const taskId of taskMap.keys()) {
      const count = cellCounts.get(`${variant}:${taskId}`) ?? 0;
      if (count < minTrialsPerCell) {
        return failClosedDecision(
          `Insufficient trials for ${variant}/${taskId}: got ${count}, required >= ${minTrialsPerCell}.`,
        );
      }
    }
  }

  const controlTrials = trials.filter((t) => t.variant === "control");
  const candidateTrials = trials.filter((t) => t.variant === "candidate");
  const controlAll = summarize(taskMap, controlTrials, false);
  const candidateAll = summarize(taskMap, candidateTrials, false);
  const controlCompletedOnly = summarize(taskMap, controlTrials, true);
  const candidateCompletedOnly = summarize(taskMap, candidateTrials, true);
  const summaries = { controlAll, candidateAll, controlCompletedOnly, candidateCompletedOnly };

  for (const [variant, list] of [["control", controlTrials], ["candidate", candidateTrials]] as const) {
    const completed = new Set(list.filter((t) => !t.failedMidway).map((t) => t.taskId));
    for (const taskId of taskMap.keys()) {
      if (!completed.has(taskId)) {
        return failClosedDecision(
          `Variant "${variant}" lacks completed trial coverage for ${variant}/${taskId}. Require at least one completed answer.`,
          summaries,
        );
      }
    }
  }

  const recallDrop = controlAll.recall - candidateAll.recall;

  if (recallDrop > maxRecallDrop + THRESHOLD_EPS) {
    return failClosedDecision(
      `Recall dropped by ${(recallDrop * 100).toFixed(1)}pp (limit ${(maxRecallDrop * 100).toFixed(1)}pp).`,
      summaries,
    );
  }
  for (const [basis, control, candidate] of [
    ["all attempts", controlAll, candidateAll],
    ["completed answers", controlCompletedOnly, candidateCompletedOnly],
  ] as const) {
    const rise = candidate.falsePositiveRate - control.falsePositiveRate;
    if (rise > maxFalsePositiveRise + THRESHOLD_EPS) {
      return failClosedDecision(
        `False positive rate rose by ${(rise * 100).toFixed(1)}pp (limit ${(maxFalsePositiveRise * 100).toFixed(1)}pp) among ${basis}.`,
        summaries,
      );
    }
  }
  return {
    pass: true,
    ...summaries,
    reason: "Candidate meets pre-registered recall and false-positive thresholds.",
  };
}
