import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isWorktreeTampered } from "../../adapters/git/dirty.js";
import { deriveRetryRequestUUID, OrcaCliPort } from "../../adapters/orca-cli/index.js";
import type { SqliteV1Store } from "../../adapters/sqlite/store.js";
import { isOrcaSessionHandle } from "../../kernel/orca-handle.js";
import type { ModelPick } from "../../kernel/policy.js";
import { encodeRoundResult, type StoredRoundResult } from "../../kernel/round-outcome.js";
import type { OrcaPort, OrcaWorkerStartRequest } from "../../ports/orca.js";
import type { RoundRecord } from "../../ports/store.js";
import { makeRoundRecord } from "../records.js";
import { drainOwnedRunInbox, watchCompletion } from "./mail.js";
import { pollWorkerUntilDone, workerFailure, type PollWorkerInput, type PollWorkerOutcome } from "./poll.js";
import { pinInterruptedReview, readPriorAnswer, type ReviewRecovery } from "./recovery.js";
import { inspectWorkerTerminal, resolveProviderSessionIdForRound, waitForTerminalTurnIdle } from "./terminal.js";
import type { ReviewTiming } from "./timing.js";

export const PAUSED = "owlgate dispatches are paused; run `owlgate resume`.";
/** Node cannot time longer waits. */
const MAX_WATCH_MS = 2_000_000;
const PROGRESS_EVERY_MS = 30_000;

export type WorkerPick = Pick<ModelPick, "agent" | "model" | "effort" | "family">;
export type Checked<T> = { readonly ok: true; readonly conclusion: T } | { readonly ok: false; readonly errors: readonly string[] };
/** What a round is before a worker is attached to it. */
export type RoundIdentity = Pick<RoundRecord, "caseId" | "round" | "trigger" | "reason" | "startedAt" | "headSha" | "cliVersion" | "promptHash"> & { readonly ruleIndex?: number | null; readonly pick: WorkerPick };

export interface WorkerJob<T> {
  readonly orca: OrcaPort; readonly store: SqliteV1Store; readonly repoRoot: string; readonly roundDir: string;
  readonly identity: RoundIdentity; readonly retrySeed: string; readonly from: string | undefined;
  readonly checkTamper: boolean; readonly timeoutMinutes: number; readonly deadlineMs: number; readonly pollIntervalMs: number;
  readonly label: string; readonly title?: string; readonly keepOpen: boolean;
  readonly correctByDispatch?: boolean;
  readonly recordOpeningEffort?: boolean;
  /** An earlier session that this round continues. */
  readonly resume?: { readonly terminal: string | null; readonly runId?: string | undefined; readonly sessionId?: string | null };
  readonly recovery?: ReviewRecovery; readonly timing?: ReviewTiming; readonly progress?: (line: string) => void;
  readonly missing: (path: string) => string; readonly malformed: (error: string) => string;
  readonly render: (conclusionPath: string, retryErrors?: readonly string[]) => string;
  readonly check: (parsed: unknown) => Checked<T>;
  readonly mayRetry: (retries: number, errors: readonly string[]) => boolean;
}

type Opening = Pick<StoredRoundResult, "requested_effort">;
export interface SessionBase { readonly terminalHandle: string; readonly roundRecord: RoundRecord; readonly dispatchId: string; readonly ownedDispatchIds: readonly string[]; readonly runId: string | undefined; readonly opening: Opening }
/** No worker answered, and no round needs closing. */
export type Unstarted = { readonly ok: false } & (
  | { readonly kind: "dispatch_failed"; readonly errorMessage: string | undefined; readonly notes: readonly string[] }
  | { readonly kind: "budget_exhausted" | "paused" });
export type Stopped = SessionBase & { readonly ok: false } & (
  | { readonly kind: "tampered" | "timeout" } | { readonly kind: "worker_failed"; readonly failure: string }
  | { readonly kind: "question"; readonly questionBody: string } | { readonly kind: "invalid"; readonly errors: readonly string[] });
export type Answered<T> = SessionBase & { readonly ok: true; readonly recoveredFrom?: string; readonly conclusion: T; readonly sessionId: string | null };
export type WorkerSessionResult<T> = Answered<T> | Unstarted | Stopped;

/** The session as it goes on over retries. */
interface Thread { terminal: string | null; runId: string | undefined; sessionId: string | null; worktreePath: string | null; readonly owned: string[]; opening: Opening }
interface Attempt { readonly base: SessionBase; readonly rendered: string; readonly answerPath: string; readonly correction: boolean }
type AttemptInput = Pick<OrcaWorkerStartRequest, "followUpOf"> & { readonly errors?: readonly string[] };
type Retry = { readonly retry: AttemptInput };

const left = (job: WorkerJob<unknown>): number => job.deadlineMs - Date.now();
const conclusionPath = (job: WorkerJob<unknown>): string => join(job.roundDir, "conclusion.json");
const drain = (job: WorkerJob<unknown>, t: Thread) => drainOwnedRunInbox(job.orca, { runId: t.runId, fromTerminal: job.from, ownedDispatchIds: new Set(t.owned) });
const messageOf = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/** Runs one worker until it gives a valid conclusion. An invalid answer goes back to it, and a recoverable round whose worker failed is started once more. */
export async function runWorker<T>(job: WorkerJob<T>): Promise<WorkerSessionResult<T>> {
  mkdirSync(job.roundDir, { recursive: true });
  const recovered = await recover(job);
  if (recovered) return recovered;
  const thread: Thread = { terminal: job.resume?.terminal ?? null, runId: job.resume?.runId, sessionId: job.resume?.sessionId ?? null, worktreePath: null, owned: [], opening: {} };
  let next: AttemptInput = {}, last: SessionBase | undefined;
  for (let retries = 0; ; retries += 1) {
    const refused = refuseAttempt(job, last, next.errors);
    if (refused) return refused;
    const started = await start(job, thread, retries, next);
    if ("ok" in started) return started;
    const poll = await wait(job, thread, started, retries);
    if (!poll) return { ok: false, kind: "timeout", ...started.base };
    // Before anything slow: Orca reminds the caller of this mail about two seconds after it arrived (ADR 0013).
    if (poll.kind === "settled") await drain(job, thread);
    last = identifySession(job, thread, started.base);
    const result = await judge(job, thread, { ...started, base: last }, poll, retries);
    if (!("retry" in result)) return result;
    next = result.retry;
  }
}

async function recover<T>(job: WorkerJob<T>): Promise<Answered<T> | null> {
  if (!job.recovery) return null;
  const prior = await readPriorAnswer(job.store, job.orca, job.recovery, { ...job.identity, ...job.identity.pick });
  const checked = prior && left(job) > 0 ? job.check(prior.parsed) : null;
  if (!prior || !checked?.ok) return null;
  const { source } = prior;
  job.timing?.enter("validation");
  job.progress?.(`Revalidating ${prior.retained ? "answered" : "interrupted"} ${job.recovery.current.kind} ${source.caseId}`);
  return {
    ok: true, recoveredFrom: source.caseId, conclusion: checked.conclusion, sessionId: null, terminalHandle: source.terminalHandle!, dispatchId: source.orcaDispatchId!, opening: {},
    ownedDispatchIds: prior.retained ? [source.orcaDispatchId!] : [], runId: undefined, roundRecord: makeRoundRecord({ ...job.identity, ...job.identity.pick, family: source.family }),
  };
}

function refuseAttempt(job: WorkerJob<unknown>, last: SessionBase | undefined, errors: readonly string[] | undefined): Unstarted | Stopped | null {
  if (left(job) <= 0) return last ? { ok: false, kind: "timeout", ...last } : { ok: false, kind: "budget_exhausted" };
  if (job.store.getSetting("paused") !== "1") return null;
  if (!last) return { ok: false, kind: "paused" };
  return errors ? { ok: false, kind: "invalid", errors: [...errors, PAUSED], ...last } : { ok: false, kind: "worker_failed", failure: "failed", ...last };
}

function prepareAttempt(job: WorkerJob<unknown>, t: Thread, retries: number, { errors, followUpOf }: AttemptInput) {
  const { agent, model, effort } = job.identity.pick;
  const retryRequestId = deriveRetryRequestUUID(retries ? `${job.retrySeed}:retry${retries}` : job.retrySeed);
  // A late write by the original reviewer must never stand in for the corrected answer.
  const dir = followUpOf ? join(job.roundDir, `correction-${retryRequestId}`) : job.roundDir;
  const specPath = join(dir, "spec.md"), answerPath = join(dir, "conclusion.json");
  if (followUpOf) mkdirSync(dir);
  else rmSync(answerPath, { force: true });
  const rendered = job.render(answerPath, errors);
  writeFileSync(specPath, rendered, "utf8");
  const request: OrcaWorkerStartRequest = {
    specPath, agent, ...(t.terminal ? { terminal: t.terminal } : { worktree: "current", model, effort }),
    ...(followUpOf ? { followUpOf, model, effort } : {}),
    ...(job.title ? { taskTitle: job.title } : {}), ...(t.runId ? { runId: t.runId } : {}), ...(job.from ? { fromTerminal: job.from } : {}),
    retryRequestId, keepOpen: job.keepOpen, cwd: job.repoRoot,
  };
  return { request, rendered, answerPath };
}

async function start(job: WorkerJob<unknown>, t: Thread, retries: number, input: AttemptInput): Promise<Attempt | Unstarted> {
  const { request, rendered, answerPath } = prepareAttempt(job, t, retries, input);
  job.progress?.(input.errors ? "Retrying an invalid response in the same round" : `Starting ${job.label}`);
  job.timing?.enter("start");
  const res = await job.orca.workerStart(request);
  if (!(res.status === "ready" || res.status === "starting" || res.recoverableStartUnknown) || !res.dispatchId || !res.terminal) {
    if (res.status === "starting" && res.dispatchId) await job.orca.workerStop?.({ dispatchId: res.dispatchId }).catch(() => {});
    if (t.owned.length > 0) await drain(job, t);
    job.store.closeRound(job.identity, " [retry dispatch failed]");
    return { ok: false, kind: "dispatch_failed", errorMessage: res.errorMessage, notes: res.notes };
  }
  // A correction carries the expected worker settings for receipt checks, not a new --effort.
  if (job.recordOpeningEffort && retries === 0) t.opening = { requested_effort: request.effort ?? null };
  if (input.followUpOf && t.terminal !== res.terminal) t.sessionId = t.worktreePath = null;
  t.terminal = res.terminal;
  t.runId = res.runId ?? t.runId;
  if (!t.owned.includes(res.dispatchId)) t.owned.push(res.dispatchId);
  if (res.status === "starting") {
    job.progress?.(res.blockedReason
      ? `Worker ${res.dispatchId} is live but blocked on ${res.blockedReason}; waiting for ${job.label} agent readiness`
      : `Worker ${res.dispatchId} is live; waiting for ${job.label} agent readiness`);
  }
  await nameAndInspect(job, t, res.terminal);
  const roundRecord = makeRoundRecord({
    ...job.identity, ...job.identity.pick, orcaRunId: t.runId ?? null, orcaTaskId: res.taskId ?? null, orcaDispatchId: res.dispatchId, terminalHandle: res.terminal, sessionId: t.sessionId,
    result: t.opening.requested_effort === undefined ? null : encodeRoundResult(t.opening),
  });
  job.store.upsertRound(roundRecord);
  const base = { terminalHandle: res.terminal, roundRecord, dispatchId: res.dispatchId, ownedDispatchIds: [...t.owned], runId: t.runId, opening: t.opening };
  return { rendered, answerPath, correction: Boolean(input.followUpOf), base };
}

async function nameAndInspect(job: WorkerJob<unknown>, t: Thread, terminal: string): Promise<void> {
  if (job.title && !isOrcaSessionHandle(terminal)) await job.orca.renameTerminal?.(terminal, job.title).catch(() => {});
  const place = await inspectWorkerTerminal(job.orca, terminal);
  t.sessionId = place.sessionId ?? t.sessionId;
  t.worktreePath = place.worktreePath ?? t.worktreePath;
}

/** Null when no time is left to wait. */
async function wait(job: WorkerJob<unknown>, t: Thread, { base, rendered }: Attempt, retries: number): Promise<PollWorkerOutcome | null> {
  const timeoutMs = left(job), { dispatchId, runId } = base, { caseId, round, headSha } = base.roundRecord;
  if (timeoutMs <= 0) return null;
  const stop = new AbortController();
  const onExit = () => {
    stop.abort();
    if (job.recovery && !retries) pinInterruptedReview(job.store, job.recovery, base.roundRecord, rendered);
    if (job.orca instanceof OrcaCliPort) job.orca.stopOnExit(dispatchId);
  };
  process.once("exit", onExit);
  const watcher = runId && job.from ? watchCompletion(job.orca, runId, job.from, new Set(t.owned), stop.signal, Math.min(timeoutMs, MAX_WATCH_MS)).catch(() => {}) : undefined;
  job.progress?.(`Waiting for ${job.label} · timeout ${job.timeoutMinutes} min`);
  job.timing?.enter("worker");
  try {
    return await pollWorkerUntilDone({
      orca: job.orca, dispatchId, runId, repoRoot: job.repoRoot, headSha: headSha ?? "", checkTamper: job.checkTamper,
      timeoutMs, deadlineMs: job.deadlineMs, pollIntervalMs: job.pollIntervalMs,
      onConfirmed: (at) => job.store.recordWorkerCheck(caseId, round, at, job.deadlineMs), ...(job.progress ? { onWait: waitingProgress(job.progress, job.label) } : {}),
    });
  } finally {
    process.off("exit", onExit);
    stop.abort();
    await watcher;
    job.timing?.enter("validation");
  }
}

function identifySession(job: WorkerJob<unknown>, t: Thread, base: SessionBase): SessionBase {
  const { roundRecord } = base;
  t.sessionId = resolveProviderSessionIdForRound(job.repoRoot, job.store, roundRecord.caseId, roundRecord, t.worktreePath) || t.sessionId;
  return { ...base, roundRecord: { ...roundRecord, sessionId: t.sessionId } };
}

async function judge<T>(job: WorkerJob<T>, t: Thread, { base, answerPath, correction }: Attempt, poll: PollWorkerOutcome, retries: number): Promise<Answered<T> | Stopped | Retry> {
  const { headSha } = base.roundRecord;
  if (job.checkTamper && headSha && (poll.kind === "tampered" || isWorktreeTampered(job.repoRoot, headSha))) return { ok: false, kind: "tampered", ...base };
  if (poll.kind === "timeout") return { ok: false, kind: "timeout", ...base };
  if (poll.kind === "question") return { ok: false, kind: "question", questionBody: poll.questionBody ?? "", ...base };
  const failure = poll.read && workerFailure(poll.read);
  if (failure) return !retries && await releaseUnanswered(job, t, base, poll) ? { retry: {} } : { ok: false, kind: "worker_failed", failure, ...base };

  job.progress?.(`Validating ${job.label} response`);
  const checked = readConclusion(job, answerPath);
  if (correction && left(job) <= 0) return { ok: false, kind: "timeout", ...base };
  if (!checked.ok && job.mayRetry(retries, checked.errors)) return awaitCorrection(job, base, checked.errors);
  await drain(job, t);
  return checked.ok ? { ok: true, conclusion: checked.conclusion, sessionId: t.sessionId, ...base } : { ok: false, kind: "invalid", errors: checked.errors, ...base };
}

/** Lets the agent end its turn before the correction is sent to it. */
async function awaitCorrection(job: WorkerJob<unknown>, base: SessionBase, errors: readonly string[]): Promise<Stopped | Retry> {
  const timeout: Stopped = { ok: false, kind: "timeout", ...base };
  if (left(job) <= 0) return timeout;
  const turn = await waitForTerminalTurnIdle(job.orca, {
    terminalHandle: base.terminalHandle, maxWaitMs: Math.min(15_000, Math.max(job.pollIntervalMs * 8, 20), left(job)),
    pollIntervalMs: job.pollIntervalMs, repoRoot: job.repoRoot, headSha: base.roundRecord.headSha, checkTamper: job.checkTamper,
  });
  if (turn === "tampered") return { ok: false, kind: "tampered", ...base };
  if (left(job) <= 0) return timeout;
  if (!job.correctByDispatch) return { retry: { errors } };
  const taskId = base.roundRecord.orcaTaskId;
  if (!taskId || !base.runId) return { ok: false, kind: "invalid", ...base, errors: [...errors, "Missing Orca run or task ID for the correction."] };
  return { retry: { errors, followUpOf: { dispatchId: base.dispatchId, taskId } } };
}

function readConclusion<T>(job: WorkerJob<T>, path: string): Checked<T> {
  if (!existsSync(path)) return { ok: false, errors: [job.missing(path)] };
  let parsed: unknown;
  try { parsed = JSON.parse(readFileSync(path, "utf8")); } catch (err) { return { ok: false, errors: [job.malformed(messageOf(err))] }; }
  return job.check(parsed);
}

/** True when Orca confirms that a failed worker is gone and left no answer. Only then may a new one start. */
async function releaseUnanswered(job: WorkerJob<unknown>, t: Thread, { dispatchId }: SessionBase, { read }: PollWorkerOutcome): Promise<boolean> {
  const isUnanswered = () => !existsSync(conclusionPath(job));
  const failedAlone = read?.dispatchId === dispatchId && read.attention.length === 0 && [read.outcome, read.workerState, read.dispatchState].every((s) => s === "failed");
  if (!failedAlone || !job.recovery || !isUnanswered() || !job.mayRetry(0, ["missing conclusion"])) return false;
  const release = await job.orca.workerRelease?.({ dispatchId }).catch(() => null);
  const isGone = release?.ok && release.dispatchId === dispatchId && (release.state === "released" || release.state === "already_released");
  if (!isGone || left(job) <= 0 || !isUnanswered() || !job.recovery.clean()) return false;
  t.terminal = t.sessionId = null;
  job.progress?.("Failed dispatch released without a conclusion. Retrying once.");
  return true;
}

/** Tells the user every half minute that the worker is still at it. */
export function waitingProgress(write: (line: string) => void, workerLabel = "reviewer"): NonNullable<PollWorkerInput["onWait"]> {
  let lastUpdate = 0;
  return (elapsedMs, remainingMs, hint) => {
    if (elapsedMs - lastUpdate < PROGRESS_EVERY_MS) return;
    lastUpdate = elapsedMs;
    write(`Waiting for ${workerLabel}${hint ? ` · ${hint}` : ""} · ${Math.floor(elapsedMs / 1000)}s elapsed · ${Math.ceil(remainingMs / 1000)}s until timeout`);
  };
}
