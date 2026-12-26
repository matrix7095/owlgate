import { isWorktreeTampered } from "../../adapters/git/dirty.js";
import type { OrcaPort, OrcaWorkerReadResult } from "../../ports/orca.js";

type WorkerStates = Pick<OrcaWorkerReadResult, "outcome" | "workerState" | "dispatchState">;
const FAILURES: readonly (readonly [state: string, meaning: string])[] = [
  ["cancelled", "cancelled"], ["canceled", "cancelled"], ["stopped", "stopped"], ["lost", "lost"], ["abandoned", "abandoned"],
  ["circuit_broken", "blocked by Orca after repeated failures"], ["failed", "failed"],
];
const SETTLED_WORKERS = new Set(["succeeded", "failed", "completed", "stopped", "lost", "abandoned", "cancelled", "canceled"]);
const SETTLED_DISPATCHES = new Set(["completed", "failed", "closed", "circuit_broken", "cancelled", "canceled", "stopped"]);
const STARTING = new Set(["starting", "awaiting_agent", "terminal_readying"]);

/** What Orca says went wrong, or null. The first match in the table wins. */
export function workerFailure({ outcome, workerState, dispatchState }: WorkerStates): string | null {
  const states = [outcome, workerState, dispatchState];
  return FAILURES.find(([state]) => states.includes(state))?.[1] ?? null;
}

/** The dispatch state decides. Older Orcas do not report it, so then the outcome does, and last the worker state. */
export function isSettled(read: OrcaWorkerReadResult): boolean {
  if (!read.ok) return false;
  if (read.dispatchState) return SETTLED_DISPATCHES.has(read.dispatchState);
  if (read.outcome) return read.outcome === "succeeded" || workerFailure({ outcome: read.outcome }) !== null;
  return SETTLED_WORKERS.has(read.workerState ?? "");
}

const isConfirmedRunning = (read: OrcaWorkerReadResult): boolean => read.ok && !workerFailure(read) &&
  (read.activity === "working" || read.outcome === "in_progress" || read.workerState === "running" || STARTING.has(read.workerState ?? ""));

function waitHint(read: OrcaWorkerReadResult): string | undefined {
  if (!read.ok) return "Orca status unavailable";
  if (read.attention.includes("input")) return "check Orca for input";
  if (STARTING.has(read.workerState ?? "")) return "starting agent";
  return read.activity === "working" ? "agent working" : undefined;
}

export interface PollWorkerOutcome { readonly kind: "settled" | "tampered" | "timeout" | "question"; readonly read?: OrcaWorkerReadResult; readonly questionBody?: string }
export interface PollWorkerInput {
  readonly onConfirmed?: (at: number) => void;
  readonly onWait?: (elapsedMs: number, remainingMs: number, hint?: string) => void;
  readonly orca: OrcaPort; readonly dispatchId: string; readonly runId: string | undefined; readonly repoRoot: string;
  readonly headSha: string; readonly checkTamper?: boolean; readonly timeoutMs: number; readonly pollIntervalMs: number;
  /** A round's budget also covers the work done before polling starts. */
  readonly deadlineMs?: number;
  /** Minimum gap between full worktree scans; HEAD is still compared on every poll. Defaults to one scan per poll. */
  readonly tamperStatusIntervalMs?: number;
}

/** Waits until the worker ends, asks or runs out of time. The caller checks the worktree once more before it trusts the answer. */
export async function pollWorkerUntilDone(input: PollWorkerInput): Promise<PollWorkerOutcome> {
  if (input.timeoutMs <= 0) return { kind: "timeout" };
  const deadline = input.deadlineMs ?? Date.now() + input.timeoutMs, isTampered = tamperCheck(input);
  while (Date.now() < deadline) {
    if (isTampered()) return { kind: "tampered" };
    const read = await readWorker(input);
    if (Date.now() >= deadline) break;
    if (isSettled(read)) return { kind: "settled", read };
    const question = await findQuestion(input, read);
    if (question !== null) return { kind: "question", read, questionBody: question };
    const remaining = deadline - Date.now();
    if (remaining <= 0) break;
    if (isConfirmedRunning(read)) try { input.onConfirmed?.(Date.now()); } catch {}
    input.onWait?.(input.timeoutMs - remaining, remaining, waitHint(read));
    await new Promise<void>((resolve) => setTimeout(resolve, Math.min(input.pollIntervalMs, remaining)));
  }
  return { kind: "timeout" };
}

function tamperCheck({ repoRoot, headSha, checkTamper = true, tamperStatusIntervalMs = 0 }: PollWorkerInput): () => boolean {
  let lastFullScan = Number.NEGATIVE_INFINITY;
  return () => {
    if (!checkTamper) return false;
    const now = Date.now(), full = now - lastFullScan >= tamperStatusIntervalMs;
    if (full) lastFullScan = now;
    return isWorktreeTampered(repoRoot, headSha, { headOnly: !full });
  };
}

/** An answer about another dispatch counts as no answer. */
async function readWorker({ orca, dispatchId }: PollWorkerInput): Promise<OrcaWorkerReadResult> {
  const read = await orca.workerRead({ dispatchId, limit: 1 }).catch(() => null);
  return read?.dispatchId === dispatchId ? read : { ok: false, dispatchId, attention: [] };
}

async function findQuestion({ orca, dispatchId, runId }: PollWorkerInput, read: OrcaWorkerReadResult): Promise<string | null> {
  if (!read.ok || !read.attention.includes("input") || !runId) return null;
  const asked = (await orca.readInbox(`run:${runId}`)).find((m) => m.type === "question" && (!m.dispatchId || m.dispatchId === dispatchId));
  return asked ? asked.body ?? "" : null;
}
