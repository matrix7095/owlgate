import { createHash } from "node:crypto";
import type {
  OrcaCheckMessagesRequest, OrcaReceiptStatus, OrcaWorkerReadRequest, OrcaWorkerReleaseRequest,
  OrcaWorkerStartRequest, OrcaWorkerStopRequest,
} from "../../ports/orca.js";

const REQUIRED_IDS = ["runId", "taskId", "dispatchId"] as const;

export interface RawProcessOutcome {
  readonly exitCode: number | string | null; readonly signal?: NodeJS.Signals | null;
  readonly timedOut?: boolean; readonly stdout?: string; readonly stderr?: string;
}
export interface ClassifiedReceipt {
  readonly status: OrcaReceiptStatus; readonly notes: readonly string[];
  readonly receipt: Record<string, unknown> | null; readonly result: Record<string, unknown> | null;
}
export interface StartOutcomeLike {
  readonly timedOut?: boolean; readonly classification?: ClassifiedReceipt; readonly receipt?: Record<string, unknown> | null;
  readonly process?: { readonly exit_code?: number | string | null; readonly timed_out?: boolean; readonly signal?: NodeJS.Signals | null };
}
export interface RecoverableStartUnknown {
  readonly runId: string; readonly taskId: string; readonly dispatchId: string; readonly terminal: string; readonly state: string;
}

const nonEmpty = (v: unknown): v is string => typeof v === "string" && v.trim() !== "";
const isPlainObject = (v: unknown): v is Record<string, unknown> => {
  if (v === null || typeof v !== "object") return false;
  const proto = Object.getPrototypeOf(v) as unknown;
  return proto === Object.prototype || proto === null;
};
const hasRequiredIds = (r: Record<string, unknown> | null): r is Record<string, unknown> => r !== null && REQUIRED_IDS.every((k) => nonEmpty(r[k]));
const isUnobservedTurnStart = (r: Record<string, unknown> | null): boolean =>
  r !== null && (r["turnStart"] === "unobserved" || r["stage"] === "turn_start_unobserved" || r["warning"] === "turn_start_unobserved");

export function classifyReceipt(input: RawProcessOutcome): ClassifiedReceipt {
  const { exitCode, signal = null, timedOut = false, stdout = "", stderr = "" } = input;
  const notes: string[] = [];
  let receipt: Record<string, unknown> | null = null;
  try {
    const parsed: unknown = JSON.parse(stdout.trim());
    if (isPlainObject(parsed)) receipt = parsed; else notes.push("receipt is not a JSON object");
  } catch { notes.push(stdout.trim() ? "receipt is not valid JSON" : "receipt is empty"); }
  const result = receipt && isPlainObject(receipt["result"]) ? receipt["result"] : null;
  const state = typeof result?.["state"] === "string" ? result["state"] : undefined;
  const unobserved = isUnobservedTurnStart(result);
  if (receipt?.["ok"] === false && result === null && isPlainObject(receipt["error"])) return { status: "failed", notes, receipt, result };
  if (state === "outcome_unknown" || state === "start_unknown") {
    notes.push(`receipt state=${state}`);
    if (unobserved) notes.push("turn start was not observed");
    return { status: "unknown", notes, receipt, result };
  }
  if (result !== null && (state === "failed" || result["failedStage"] != null)) return { status: "failed", notes, receipt, result };
  if (!timedOut && receipt?.["ok"] === true && state === "ready" && !unobserved && hasRequiredIds(result) && exitCode === 0 && !signal) {
    const readyNotes = ["concise receipt state=ready with run/task/dispatch ids"];
    if (nonEmpty(result["recoveredFrom"])) readyNotes.push("recovered_from_start_unknown");
    return { status: "ready", notes: readyNotes, receipt, result };
  }
  if (unobserved) notes.push("turn start was not observed");
  if (timedOut) notes.push("command timed out");
  if (exitCode !== 0) notes.push(`exitCode=${String(exitCode)}`);
  if (signal) notes.push(`signal=${signal}`);
  if (stderr.trim()) notes.push(`stderr: ${stderr.trim().split(/\r?\n/).slice(-3).join("\n")}`);
  return { status: "unknown", notes, receipt, result };
}

export function isRecoverableStartUnknown(startOutcome: StartOutcomeLike | null | undefined): RecoverableStartUnknown | null {
  const receipt = startOutcome?.receipt ?? null;
  const result = receipt && isPlainObject(receipt["result"]) ? receipt["result"] : null;
  const proc = startOutcome?.process;
  if (
    startOutcome?.timedOut || proc?.exit_code !== 0 || proc?.timed_out || proc?.signal != null ||
    startOutcome?.classification?.status !== "unknown" || receipt?.["ok"] !== true || !hasRequiredIds(result) ||
    result["failedStage"] != null || !nonEmpty(result["terminal"]) || result["terminal"].startsWith("orca_session_id:")
  ) return null;
  const state = result["state"];
  if (state !== "outcome_unknown" && state !== "start_unknown" && !isUnobservedTurnStart(result)) return null;
  return {
    runId: result["runId"] as string, taskId: result["taskId"] as string, dispatchId: result["dispatchId"] as string,
    terminal: result["terminal"], state: typeof state === "string" ? state : "start_unknown",
  };
}

export function deriveRetryRequestUUID(seed: string): string {
  if (!nonEmpty(seed)) throw new Error("retry request seed must be non-empty");
  const hex = createHash("sha256").update(`owlgate:redeliver:${seed}`).digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

export const buildWorkerStartArgs = (req: OrcaWorkerStartRequest): string[] => [
  "orchestration", "worker-start", "--environment", req.environment ?? "local",
  ...(req.terminal ? ["--terminal", req.terminal] : [
    "--worktree", req.worktree ?? "current", "--agent", req.agent,
    ...(req.model ? ["--model", req.model] : []), ...(req.effort ? ["--effort", req.effort] : []),
  ]),
  ...(req.taskId && req.retryOf ? ["--task", req.taskId, "--retry-of", req.retryOf] : ["--spec-file", req.specPath]),
  ...(req.taskTitle ? ["--task-title", req.taskTitle] : []),
  ...(req.runId ? ["--run", req.runId] : []), ...(req.retryRequestId ? ["--retry-request", req.retryRequestId] : []),
  ...(req.keepOpen ?? true ? ["--keep-open"] : []), ...(req.fromTerminal ? ["--from", req.fromTerminal] : []), "--json",
];

export const buildWorkerShowArgs = (dispatchId: string): string[] => [
  "orchestration", "worker-show", "--environment", "local", "--dispatch", dispatchId, "--full", "--json",
];

export interface WorkerStatus {
  readonly dispatch?: { id?: string };
  readonly projection?: {
    stage?: { dispatch?: string; worker?: string };
    outcome?: string;
    attention?: { categories?: unknown[]; requiresAction?: boolean };
  };
}

export function confirmedWorkerSuccess(status: WorkerStatus | null, id: string): boolean {
  const p = status?.projection;
  return status?.dispatch?.id === id && p?.stage?.dispatch === "completed" &&
    (p.stage.worker === "succeeded" || p.stage.worker === "completed") && p.outcome === "succeeded" &&
    p.attention?.requiresAction === false && Array.isArray(p.attention.categories) &&
    p.attention.categories.every(category => category === "root_completion");
}

export const buildWorkerReadArgs = (req: OrcaWorkerReadRequest): string[] => [
  "orchestration", "worker-read", "--environment", req.environment ?? "local", "--dispatch", req.dispatchId, "--json",
  ...(req.source ? ["--source", req.source] : []), ...(req.cursor !== undefined ? ["--cursor", String(req.cursor)] : []),
  ...(req.limit !== undefined ? ["--limit", String(req.limit)] : []),
];

export const buildCheckMessagesArgs = (req: OrcaCheckMessagesRequest): string[] => [
  "orchestration", "check", ...(req.environment ? ["--environment", req.environment] : []),
  ...(req.peek || req.waitForDone ? ["--peek", "--full"] : []),
  ...(req.waitForDone ? ["--wait", "--types", "worker_done", "--timeout-ms", String(req.waitForDone.timeoutMs)] : []),
  "--run", req.runId, ...(req.terminal ? ["--terminal", req.terminal] : []), "--json",
];

export const buildWorkerReleaseArgs = (req: OrcaWorkerReleaseRequest): string[] =>
  ["orchestration", "worker-release", "--environment", req.environment ?? "local", "--dispatch", req.dispatchId, "--json"];

export const buildWorkerStopArgs = (req: OrcaWorkerStopRequest): string[] =>
  ["orchestration", "worker-stop", "--environment", req.environment ?? "local", "--dispatch", req.dispatchId, "--json"];
