import { createHash } from "node:crypto";
import type {
  OrcaReceiptStatus,
  OrcaWorkerReadRequest,
  OrcaWorkerStartRequest,
} from "../../ports/orca.js";

const REQUIRED_IDS = ["runId", "taskId", "dispatchId"] as const;

export interface RawProcessOutcome {
  readonly exitCode: number | string | null;
  readonly signal?: NodeJS.Signals | null;
  readonly timedOut?: boolean;
  readonly stdout?: string;
  readonly stderr?: string;
}

export interface ClassifiedReceipt {
  readonly status: OrcaReceiptStatus;
  readonly notes: readonly string[];
  readonly receipt: Record<string, unknown> | null;
  readonly result: Record<string, unknown> | null;
}

export interface StartOutcomeLike {
  readonly timedOut?: boolean;
  readonly classification?: ClassifiedReceipt;
  readonly receipt?: Record<string, unknown> | null;
  readonly process?: {
    readonly exit_code?: number | string | null;
    readonly timed_out?: boolean;
    readonly signal?: NodeJS.Signals | null;
  };
}

export interface RecoverableStartUnknown {
  readonly runId: string;
  readonly taskId: string;
  readonly dispatchId: string;
  readonly terminal: string;
  readonly state: string;
}

function nonEmpty(value: unknown): value is string {
  return typeof value === "string" && value.trim() !== "";
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== "object") return false;
  const proto = Object.getPrototypeOf(value) as unknown;
  return proto === Object.prototype || proto === null;
}

function hasRequiredIds(result: Record<string, unknown> | null): result is Record<string, unknown> {
  return result !== null && REQUIRED_IDS.every((key) => nonEmpty(result[key]));
}

/**
 * Ported from `orca-routing/core/orca.mjs` `classifyReceipt()`.
 */
export function classifyReceipt(input: RawProcessOutcome): ClassifiedReceipt {
  const { exitCode, signal = null, timedOut = false, stdout = "", stderr = "" } = input;
  const notes: string[] = [];
  let receipt: Record<string, unknown> | null = null;

  try {
    const parsed: unknown = JSON.parse(stdout.trim());
    if (isPlainObject(parsed)) {
      receipt = parsed;
    } else {
      notes.push("receipt is not a JSON object");
    }
  } catch {
    notes.push(stdout.trim() ? "receipt is not valid JSON" : "receipt is empty");
  }

  const result = receipt && isPlainObject(receipt["result"]) ? receipt["result"] : null;
  const state = typeof result?.["state"] === "string" ? result["state"] : undefined;
  const unobserved =
    result !== null &&
    (result["turnStart"] === "unobserved" ||
      result["stage"] === "turn_start_unobserved" ||
      result["warning"] === "turn_start_unobserved");
  const error =
    receipt !== null &&
    receipt["ok"] === false &&
    result === null &&
    isPlainObject(receipt["error"])
      ? receipt["error"]
      : null;

  if (error !== null) {
    return { status: "failed", notes, receipt, result };
  }
  if (state === "outcome_unknown" || state === "start_unknown") {
    notes.push(`receipt state=${state}`);
    if (unobserved) notes.push("turn start was not observed");
    return { status: "unknown", notes, receipt, result };
  }
  if (result !== null && (state === "failed" || result["failedStage"] != null)) {
    return { status: "failed", notes, receipt, result };
  }
  if (
    !timedOut &&
    receipt?.["ok"] === true &&
    result !== null &&
    state === "ready" &&
    !unobserved &&
    hasRequiredIds(result) &&
    exitCode === 0 &&
    !signal
  ) {
    const readyNotes = ["concise receipt state=ready with run/task/dispatch ids"];
    if (nonEmpty(result["recoveredFrom"])) {
      readyNotes.push("recovered_from_start_unknown");
    }
    return { status: "ready", notes: readyNotes, receipt, result };
  }

  if (unobserved) notes.push("turn start was not observed");
  if (timedOut) notes.push("command timed out");
  if (exitCode !== 0) notes.push(`exitCode=${String(exitCode)}`);
  if (signal) notes.push(`signal=${signal}`);
  if (stderr.trim()) {
    notes.push(`stderr: ${stderr.trim().split(/\r?\n/).slice(-3).join("\n")}`);
  }
  return { status: "unknown", notes, receipt, result };
}

/**
 * Ported from `orca-routing/core/orca.mjs` `isRecoverableStartUnknown()`.
 */
export function isRecoverableStartUnknown(
  startOutcome: StartOutcomeLike | null | undefined,
): RecoverableStartUnknown | null {
  const receipt = startOutcome?.receipt ?? null;
  const result = receipt && isPlainObject(receipt["result"]) ? receipt["result"] : null;
  const proc = startOutcome?.process;
  if (
    startOutcome?.timedOut ||
    proc?.exit_code !== 0 ||
    proc?.timed_out ||
    proc?.signal != null ||
    startOutcome?.classification?.status !== "unknown" ||
    receipt?.["ok"] !== true ||
    !hasRequiredIds(result) ||
    result["failedStage"] != null ||
    !nonEmpty(result["terminal"]) ||
    result["terminal"].startsWith("orca_session_id:")
  ) {
    return null;
  }

  const state = result["state"];
  const isUnknownTurn =
    state === "outcome_unknown" ||
    state === "start_unknown" ||
    result["turnStart"] === "unobserved" ||
    result["stage"] === "turn_start_unobserved" ||
    result["warning"] === "turn_start_unobserved";
  if (!isUnknownTurn) return null;

  return {
    runId: result["runId"] as string,
    taskId: result["taskId"] as string,
    dispatchId: result["dispatchId"] as string,
    terminal: result["terminal"],
    state: typeof state === "string" ? state : "start_unknown",
  };
}

/**
 * Ported from `orca-routing/core/orca.mjs` `deriveRetryRequestUUID()`.
 */
export function deriveRetryRequestUUID(seed: string): string {
  if (!nonEmpty(seed)) {
    throw new Error("retry request seed must be non-empty");
  }
  const hex = createHash("sha256").update(`owlgate:redeliver:${seed}`).digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

export function buildWorkerStartArgs(req: OrcaWorkerStartRequest): string[] {
  const args: string[] = [
    "orchestration",
    "worker-start",
    "--environment",
    req.environment ?? "local",
  ];

  if (req.terminal) {
    // Phase 0 S4: reusing an existing terminal omits --worktree, --agent, --model, --effort.
    args.push("--terminal", req.terminal);
  } else {
    args.push("--worktree", req.worktree ?? "current", "--agent", req.agent);
    if (req.model) args.push("--model", req.model);
    if (req.effort) args.push("--effort", req.effort);
  }

  if (req.taskId && req.retryOf) {
    args.push("--task", req.taskId, "--retry-of", req.retryOf);
  } else {
    args.push("--spec-file", req.specPath);
  }

  if (req.runId) args.push("--run", req.runId);
  if (req.retryRequestId) args.push("--retry-request", req.retryRequestId);
  if (req.keepOpen ?? true) args.push("--keep-open");
  if (req.fromTerminal) args.push("--from", req.fromTerminal);
  args.push("--json");
  return args;
}

export function buildWorkerReadArgs(req: OrcaWorkerReadRequest): string[] {
  const args: string[] = [
    "orchestration",
    "worker-read",
    "--environment",
    req.environment ?? "local",
    "--dispatch",
    req.dispatchId,
    "--json",
  ];
  if (req.source) args.push("--source", req.source);
  if (req.cursor !== undefined) args.push("--cursor", String(req.cursor));
  if (req.limit !== undefined) args.push("--limit", String(req.limit));
  return args;
}
