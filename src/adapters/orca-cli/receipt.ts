import { createHash } from "node:crypto";
import { compact, textOf } from "../../kernel/compact.js";
import { isPlainObject } from "../../kernel/utils.js";
import type { OrcaReceiptStatus, OrcaWorkerStartRequest, OrcaWorkerStartResult } from "../../ports/orca.js";

/** What a worker start or follow-up receipt proves. A start that may have happened is `unknown` and never `failed`, because a second start would run the task twice. */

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

type Fields = Record<string, unknown>;
const REQUIRED_IDS = ["runId", "taskId", "dispatchId"] as const;
const hasRequiredIds = (r: Fields | null): r is Fields => r !== null && REQUIRED_IDS.every((k) => textOf(r[k]));
const isUnobservedTurnStart = (r: Fields | null): boolean => r?.["turnStart"] === "unobserved" || r?.["stage"] === "turn_start_unobserved" || r?.["warning"] === "turn_start_unobserved";
const isUnknownState = (state: unknown): state is string => state === "outcome_unknown" || state === "start_unknown";
const resultOf = (receipt: Fields | null | undefined): Fields | null => (isPlainObject(receipt?.["result"]) ? receipt["result"] : null);

function readReceipt(stdout: string): { readonly receipt: Fields | null; readonly notes: readonly string[] } {
  if (!stdout.trim()) return { receipt: null, notes: ["receipt is empty"] };
  try {
    const parsed: unknown = JSON.parse(stdout.trim());
    return isPlainObject(parsed) ? { receipt: parsed, notes: [] } : { receipt: null, notes: ["receipt is not a JSON object"] };
  } catch { return { receipt: null, notes: ["receipt is not valid JSON"] }; }
}

/** A failure counts only when Orca itself states it. */
const statesFailure = (receipt: Fields | null, result: Fields | null): boolean =>
  result ? result["state"] === "failed" || (result["failedStage"] ?? null) !== null : receipt?.["ok"] === false && isPlainObject(receipt["error"]);

const describeProcess = ({ exitCode, signal, timedOut, stderr = "" }: RawProcessOutcome): string[] => [
  ...(timedOut ? ["command timed out"] : []), ...(exitCode !== 0 ? [`exitCode=${String(exitCode)}`] : []), ...(signal ? [`signal=${signal}`] : []),
  ...(stderr.trim() ? [`stderr: ${stderr.trim().split(/\r?\n/).slice(-3).join("\n")}`] : []),
];

export function classifyReceipt(input: RawProcessOutcome): ClassifiedReceipt {
  const { receipt, notes } = readReceipt(input.stdout ?? ""), result = resultOf(receipt), state = result?.["state"];
  const unobserved = isUnobservedTurnStart(result), turnNote = unobserved ? ["turn start was not observed"] : [];
  const as = (status: OrcaReceiptStatus, ...more: string[]): ClassifiedReceipt => ({ status, notes: [...notes, ...more], receipt, result });
  if (isUnknownState(state)) return as("unknown", `receipt state=${state}`, ...turnNote);
  if (statesFailure(receipt, result)) return as("failed");
  const ended = input.exitCode === 0 && !input.timedOut && !input.signal;
  if (ended && receipt?.["ok"] === true && (state === "ready" || state === "starting") && !unobserved && hasRequiredIds(result)) {
    const recovered = state === "ready" && textOf(result["recoveredFrom"]) ? ["recovered_from_start_unknown"] : [];
    const blocked = state === "starting" && textOf(result["blockedReason"]) ? [`blocked_reason=${textOf(result["blockedReason"])}`] : [];
    return as(state, `concise receipt state=${state} with run/task/dispatch ids`, ...recovered, ...blocked);
  }
  return as("unknown", ...turnNote, ...describeProcess(input));
}

/** The worker of an unclear start, when the receipt names one that can be asked. A terminal known only by its session cannot. */
export function isRecoverableStartUnknown(start: StartOutcomeLike | null | undefined): RecoverableStartUnknown | null {
  const { process: ended, classification, receipt } = start ?? {}, result = resultOf(receipt);
  if (start?.timedOut || ended?.exit_code !== 0 || ended.timed_out || ended.signal || classification?.status !== "unknown" || receipt?.["ok"] !== true) return null;
  if (!hasRequiredIds(result) || (result["failedStage"] ?? null) !== null) return null;
  const { terminal, state, runId, taskId, dispatchId } = result as Fields & Omit<RecoverableStartUnknown, "terminal">;
  if (typeof terminal !== "string" || !terminal.trim() || terminal.startsWith("orca_session_id:") || !(isUnknownState(state) || isUnobservedTurnStart(result))) return null;
  return { runId, taskId, dispatchId, terminal, state: typeof state === "string" ? state : "start_unknown" };
}

/** A send can be plain mail, or continue newer work that raced us. Neither gives us a dispatch to manage. */
function isContinuation(req: OrcaWorkerStartRequest, result: Fields | null): boolean {
  const prior = req.followUpOf;
  if (!prior || !hasRequiredIds(result) || result["runId"] !== req.runId || result["followUpOf"] !== prior.dispatchId) return false;
  if (textOf(result["dispatchId"]) === prior.dispatchId || textOf(result["taskId"]) === prior.taskId || !textOf(result["terminal"])) return false;
  for (const key of ["agent", "model", "effort"] as const) {
    if (result[key] !== undefined && result[key] !== req[key]) return false;
  }
  return result["delivery"] === "reopened" || (result["delivery"] === "follow_up" && result["terminal"] === req.terminal);
}

function unconfirmedCorrection(req: OrcaWorkerStartRequest, { status, notes }: ClassifiedReceipt, message: string | undefined): OrcaWorkerStartResult {
  const detail = message ?? "Orca did not confirm a follow-up with the original reviewer.";
  const inspect = req.retryRequestId
    ? `Inspect delivery with \`orca orchestration request-show --request ${req.retryRequestId} --environment local --json\`.`
    : "Inspect the original dispatch in Orca.";
  return { status: status === "failed" ? "failed" : "unknown", recoverableStartUnknown: false, notes, errorMessage: `${detail} Do not resend the correction. ${inspect}` };
}

export function workerStartResult(ended: Required<RawProcessOutcome>, req?: OrcaWorkerStartRequest): OrcaWorkerStartResult {
  const classification = classifyReceipt(ended), { receipt, result, status, notes } = classification, error = isPlainObject(receipt?.["error"]) ? receipt["error"] : null;
  const known = isRecoverableStartUnknown({ timedOut: ended.timedOut, classification, receipt, process: { exit_code: ended.exitCode, timed_out: ended.timedOut, signal: ended.signal } });
  const errorMessage = textOf(error?.["message"]) ?? textOf(result?.["lastError"]);
  if (req?.followUpOf && (!(status === "ready" || status === "starting" || known) || !isContinuation(req, result))) {
    return unconfirmedCorrection(req, classification, errorMessage);
  }
  const field = (key: keyof RecoverableStartUnknown) => known?.[key] ?? textOf(result?.[key]), keptOpen = result?.["keptOpen"];
  return compact({
    status, recoverableStartUnknown: known !== null, runId: field("runId"), taskId: field("taskId"), dispatchId: field("dispatchId"), terminal: field("terminal"),
    workspace: textOf(result?.["workspace"]), state: field("state"), blockedReason: textOf(result?.["blockedReason"]), keptOpen: typeof keptOpen === "boolean" ? keptOpen : undefined,
    errorCode: textOf(error?.["code"]), errorMessage: errorMessage ?? textOf(ended.stderr), notes,
  });
}

/** The same seed gives the same ID, so Orca can tell a repeated request from a new one. */
export function deriveRetryRequestUUID(seed: string): string {
  if (!textOf(seed)) throw new Error("retry request seed must be non-empty");
  const hex = createHash("sha256").update(`owlgate:redeliver:${seed}`).digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

