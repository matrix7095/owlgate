export interface SeededBugTask {
  readonly id: string;
  readonly title: string;
  readonly hasSeededBug: boolean;
  readonly expectedCategory: string | null;
  readonly diffSummary: string;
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

export interface EvalGateDecision {
  readonly pass: boolean;
  readonly controlAll: EvalSummary;
  readonly candidateAll: EvalSummary;
  readonly controlCompletedOnly: EvalSummary;
  readonly candidateCompletedOnly: EvalSummary;
  readonly reason: string;
}

function summarize(tasks: ReadonlyMap<string, SeededBugTask>, trials: readonly EvalTrialResult[], excludeFailed: boolean): EvalSummary {
  const filtered = excludeFailed ? trials.filter((t) => !t.failedMidway) : trials;
  const buggy = filtered.filter((t) => tasks.get(t.taskId)?.hasSeededBug === true);
  const clean = filtered.filter((t) => tasks.get(t.taskId)?.hasSeededBug === false);
  const recall = buggy.length === 0 ? 1 : buggy.filter((t) => !t.failedMidway && t.detectedBug).length / buggy.length;
  const fpr = clean.length === 0 ? 0 : clean.filter((t) => !t.failedMidway && t.detectedBug).length / clean.length;
  const completionRate = trials.length === 0 ? 1 : trials.filter((t) => !t.failedMidway).length / trials.length;
  return { recall, falsePositiveRate: fpr, completionRate };
}

export function evaluateEvalRun(
  tasks: readonly SeededBugTask[],
  trials: readonly EvalTrialResult[],
  maxDropPp = 0.05,
): EvalGateDecision {
  const taskMap = new Map(tasks.map((t) => [t.id, t]));
  const controlTrials = trials.filter((t) => t.variant === "control");
  const candidateTrials = trials.filter((t) => t.variant === "candidate");

  const controlAll = summarize(taskMap, controlTrials, false);
  const candidateAll = summarize(taskMap, candidateTrials, false);
  const controlCompletedOnly = summarize(taskMap, controlTrials, true);
  const candidateCompletedOnly = summarize(taskMap, candidateTrials, true);

  const recallDrop = controlAll.recall - candidateAll.recall;
  const fprRise = candidateAll.falsePositiveRate - controlAll.falsePositiveRate;

  if (recallDrop > maxDropPp) {
    return {
      pass: false,
      controlAll,
      candidateAll,
      controlCompletedOnly,
      candidateCompletedOnly,
      reason: `Recall dropped by ${(recallDrop * 100).toFixed(1)}pp (limit 5.0pp).`,
    };
  }
  if (fprRise > maxDropPp) {
    return {
      pass: false,
      controlAll,
      candidateAll,
      controlCompletedOnly,
      candidateCompletedOnly,
      reason: `False positive rate rose by ${(fprRise * 100).toFixed(1)}pp (limit 5.0pp).`,
    };
  }
  return {
    pass: true,
    controlAll,
    candidateAll,
    controlCompletedOnly,
    candidateCompletedOnly,
    reason: "Candidate meets pre-registered recall and false-positive thresholds.",
  };
}
