import type { OrcaWorkerStartRequest, OrcaWorkerStartResult } from "../../src/ports/orca.js";
import type { RoundRecord } from "../../src/ports/store.js";
import { runWorker, type WorkerJob, type WorkerPick, type WorkerSessionResult } from "../../src/usecases/worker/run.js";

/** The old call of `runWorker`, for the commands and tests that still use it. */
export function runWorkerSessionLoop<T>(input: Omit<WorkerJob<T>, "identity" | "retrySeed" | "from" | "deadlineMs" | "label" | "title" | "resume" | "missing" | "malformed" | "render" | "check" | "mayRetry"> & {
  readonly startWorker: (request: OrcaWorkerStartRequest) => Promise<OrcaWorkerStartResult>; readonly pick: WorkerPick; readonly retrySeedPrefix: string;
  readonly fromTerminal: string | undefined; readonly deadlineMs?: number; readonly workerTitle?: string; readonly workerLabel?: string;
  readonly initialTerminal?: string | null; readonly initialRunId?: string | undefined; readonly initialSessionId?: string | null;
  readonly missingConclusionError: WorkerJob<T>["missing"]; readonly invalidJsonError: WorkerJob<T>["malformed"]; readonly renderSpec: WorkerJob<T>["render"];
  readonly validateConclusion: WorkerJob<T>["check"]; readonly canRetryInvalid: WorkerJob<T>["mayRetry"];
} & Pick<RoundRecord, "caseId" | "round" | "headSha" | "trigger" | "ruleIndex" | "reason" | "cliVersion" | "promptHash" | "startedAt">): Promise<WorkerSessionResult<T>> {
  const { caseId, round, headSha, trigger, ruleIndex, reason, pick, cliVersion, promptHash, startedAt, orca, startWorker } = input;
  return runWorker<T>({
    ...input, orca: new Proxy(orca, { get: (target, name) => name === "workerStart" ? startWorker : bound(target, name) }),
    identity: { caseId, round, headSha, trigger, ruleIndex, reason, pick, cliVersion: cliVersion ?? null, promptHash: promptHash ?? null, startedAt }, retrySeed: input.retrySeedPrefix, from: input.fromTerminal,
    deadlineMs: input.deadlineMs ?? Date.now() + Math.round(input.timeoutMinutes * 60_000), label: input.workerLabel ?? "reviewer", ...(input.workerTitle ? { title: input.workerTitle } : {}),
    resume: { terminal: input.initialTerminal ?? null, runId: input.initialRunId, sessionId: input.initialSessionId ?? null },
    missing: input.missingConclusionError, malformed: input.invalidJsonError, render: input.renderSpec, check: input.validateConclusion, mayRetry: input.canRetryInvalid,
  });
}
const bound = (target: object, name: string | symbol): unknown => {
  const value: unknown = Reflect.get(target, name);
  return typeof value === "function" ? value.bind(target) : value;
};
