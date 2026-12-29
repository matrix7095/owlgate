import type { OrcaCheckMessagesRequest, OrcaSendMessageRequest, OrcaWorkerReadRequest, OrcaWorkerReleaseRequest, OrcaWorkerStartRequest, OrcaWorkerStopRequest, OrcaWorktreeDisplayUpdateRequest } from "../../ports/orca.js";

/** The command lines of the Orca CLI. */

/** `--name value`, or nothing without a value. */
const option = (name: string, value: string | number | undefined): string[] => (value === undefined || value === "" ? [] : [name, String(value)]);

export const buildWorkerStartArgs = (req: OrcaWorkerStartRequest): string[] => req.followUpOf ? [
  "orchestration", "send", "--environment", req.environment ?? "local", "--to", `dispatch:${req.followUpOf.dispatchId}`,
  "--type", "handoff", "--subject", req.taskTitle ?? "Correct the reviewer conclusion", "--body-file", req.specPath,
  ...option("--run", req.runId), ...option("--from", req.fromTerminal), ...option("--retry-request", req.retryRequestId), "--json",
] : [
  "orchestration", "worker-start", "--environment", req.environment ?? "local",
  ...(req.terminal ? ["--terminal", req.terminal] : ["--worktree", req.worktree ?? "current", "--agent", req.agent, ...option("--model", req.model), ...option("--effort", req.effort)]),
  ...(req.taskId && req.retryOf ? ["--task", req.taskId, "--retry-of", req.retryOf] : ["--spec-file", req.specPath]),
  ...option("--task-title", req.taskTitle), ...option("--run", req.runId), ...option("--retry-request", req.retryRequestId),
  ...(req.keepOpen ?? true ? ["--keep-open"] : []), ...option("--from", req.fromTerminal), "--json",
];

const forDispatch = (verb: string, { dispatchId, environment = "local" }: { readonly dispatchId: string; readonly environment?: string }): string[] =>
  ["orchestration", verb, "--environment", environment, "--dispatch", dispatchId];
export const buildWorkerShowArgs = (dispatchId: string): string[] => [...forDispatch("worker-show", { dispatchId }), "--full", "--json"];
export const buildWorkerKeepOpenArgs = (dispatchId: string): string[] => [...forDispatch("worker-keep-open", { dispatchId }), "--json"];
export const buildWorkerReleaseArgs = (req: OrcaWorkerReleaseRequest): string[] => [...forDispatch("worker-release", req), "--json"];
export const buildWorkerStopArgs = (req: OrcaWorkerStopRequest): string[] => [...forDispatch("worker-stop", req), "--json"];
export const buildWorkerReadArgs = (req: OrcaWorkerReadRequest): string[] =>
  [...forDispatch("worker-read", req), "--json", ...option("--source", req.source), ...option("--cursor", req.cursor), ...option("--limit", req.limit)];

export const buildCheckMessagesArgs = (req: OrcaCheckMessagesRequest): string[] => [
  "orchestration", "check", ...option("--environment", req.environment),
  ...(req.peek || req.waitForDone ? ["--peek", "--full"] : []),
  ...(req.waitForDone ? ["--wait", ...(req.waitForDone.anyType ? [] : ["--types", "worker_done"]), "--timeout-ms", String(req.waitForDone.timeoutMs)] : []),
  "--run", req.runId, ...option("--terminal", req.terminal), "--json",
];

/** The body goes over standard input. */
export const buildSendMessageArgs = (req: OrcaSendMessageRequest): string[] => [
  "orchestration", "send", "--to", req.to, "--type", req.type, "--body-file", "-", ...option("--subject", req.subject), ...option("--from", req.fromTerminal),
  ...option("--task-id", req.taskId), ...option("--dispatch-id", req.dispatchId), ...option("--outcome", req.outcome), "--json",
];

export const buildWorktreeSetArgs = (req: OrcaWorktreeDisplayUpdateRequest): string[] => [
  "worktree", "set", "--worktree", req.worktree, ...(req.displayName === undefined ? [] : ["--display-name", req.displayName]),
  ...(req.unread === undefined ? [] : [req.unread ? "--unread" : "--read"]), "--json",
];
