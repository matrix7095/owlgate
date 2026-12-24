import type { RecoveredInterruptedRound, SqliteV1Store } from "../../adapters/sqlite/store.js";
import { isOrcaSessionHandle } from "../../kernel/orca-handle.js";
import { decodeRoundOutcome } from "../../kernel/round-outcome.js";
import type { OrcaPort } from "../../ports/orca.js";
import type { RoundRecord } from "../../ports/store.js";
import { drainOwnedRunInbox } from "./mail.js";

/** Gives a worker's terminal back to Orca. A retained terminal can belong to the user or to another dispatch, so it is never closed by its handle. */
const HANDLED_RELEASE_STATES = new Set(["released", "already_released", "release_pending", "retained"]);
const ORPHAN_STOP_TIMEOUT_MS = 3_000;
const uniqueIds = (ids: readonly (string | null | undefined)[]): string[] => [...new Set(ids.map((id) => id?.trim() ?? "").filter(Boolean))];

export interface WorkerToRelease {
  readonly dispatchIds: readonly string[]; readonly activeDispatchId?: string; readonly terminalHandle: string;
  /** True when the worker has given its answer. Otherwise it is stopped first. */
  readonly settled: boolean;
}

export async function teardownWorker(orca: OrcaPort, worker: WorkerToRelease): Promise<void> {
  const ids = uniqueIds([...worker.dispatchIds, worker.activeDispatchId]);
  const handled = worker.settled ? await releaseAll(orca, ids) : await stopWorker(orca, ids, worker.activeDispatchId?.trim() || ids.at(-1));
  if (!handled && !isOrcaSessionHandle(worker.terminalHandle)) await orca.closeTerminal(worker.terminalHandle, { tab: true }).catch(() => {});
}

/** True when Orca took over at least one of the dispatches. */
async function releaseAll(orca: OrcaPort, dispatchIds: readonly string[]): Promise<boolean> {
  let handled = false;
  for (const dispatchId of dispatchIds) {
    const released = await orca.workerRelease?.({ dispatchId }).catch(() => null);
    if (released?.ok && released.state && HANDLED_RELEASE_STATES.has(released.state)) handled = true;
  }
  return handled;
}

async function stopWorker(orca: OrcaPort, dispatchIds: readonly string[], active: string | undefined): Promise<boolean> {
  if (!orca.workerStop) return releaseAll(orca, dispatchIds);
  if (!active) return false;
  const stopped = await orca.workerStop({ dispatchId: active }).catch(() => null);
  return stopped?.processAction === "closed_agent_terminal" || (stopped?.alreadySettled === true && await releaseAll(orca, dispatchIds));
}

export interface DrainAfterRelease { readonly runId: string | undefined; readonly fromTerminal: string | undefined; readonly ownedDispatchIds: readonly string[]; readonly pollIntervalMs: number }

/** A stopped worker can still send its last message, so the mail is collected after it. */
export async function teardownAndDrainWorker(orca: OrcaPort, worker: WorkerToRelease & DrainAfterRelease): Promise<void> {
  await teardownWorker(orca, worker);
  if (worker.settled) return;
  await drainOwnedRunInbox(orca, {
    runId: worker.runId, fromTerminal: worker.fromTerminal, ownedDispatchIds: new Set(worker.ownedDispatchIds),
    repeekDelayMs: Math.min(300, Math.max(worker.pollIntervalMs, 10)),
  });
}

/** Stops the workers of rounds that an earlier process left behind. Orca gets a short time only, because the user waits for another command. */
export async function stopRecoveredInterruptedWorkers(
  orca: Pick<OrcaPort, "workerStop" | "workerRelease">, recovered: readonly RecoveredInterruptedRound[], timeoutMs = ORPHAN_STOP_TIMEOUT_MS,
): Promise<void> {
  await Promise.allSettled(uniqueIds(recovered.map((r) => r.orcaDispatchId)).map(async (dispatchId) => {
    if (orca.workerStop) await settledWithin(orca.workerStop({ dispatchId }), timeoutMs);
    if (orca.workerRelease) await settledWithin(orca.workerRelease({ dispatchId }), timeoutMs);
  }));
}

async function settledWithin(task: Promise<unknown>, timeoutMs: number): Promise<void> {
  const done = task.then(() => {}, () => {});
  if (timeoutMs <= 0) return done;
  let timer: NodeJS.Timeout | undefined;
  const expired = new Promise<void>((resolve) => { timer = setTimeout(resolve, timeoutMs).unref(); });
  await Promise.race([done, expired]).finally(() => clearTimeout(timer));
}

export function collectTerminalDispatchIds(store: SqliteV1Store, caseId: string, terminalHandle: string, extraDispatchIds: readonly string[] = []): readonly string[] {
  const extra = uniqueIds(extraDispatchIds), earlier = store.listRounds(caseId).filter((r) => r.terminalHandle === terminalHandle).map((r) => r.orcaDispatchId);
  return uniqueIds([...earlier.filter((id) => id && !extra.includes(id.trim())), ...extra]);
}

/** Releases every terminal of a case. One whose reviewer still waits for an answer is stopped, not just released. */
export async function closeCaseTerminals(store: SqliteV1Store, orca: OrcaPort, caseId: string, extraDispatchIds: readonly string[] = []): Promise<void> {
  const byHandle = new Map<string, RoundRecord[]>();
  let lastHandle: string | undefined;
  for (const round of store.listRounds(caseId)) {
    if (!round.terminalHandle) continue;
    lastHandle = round.terminalHandle;
    byHandle.set(lastHandle, [...(byHandle.get(lastHandle) ?? []), round]);
  }
  for (const [handle, rounds] of byHandle) {
    await teardownWorker(orca, {
      terminalHandle: handle, dispatchIds: collectTerminalDispatchIds(store, caseId, handle, handle === lastHandle ? extraDispatchIds : []),
      settled: rounds.every((r) => r.endedAt && decodeRoundOutcome(r.result)?.attention !== "reviewer_question"),
    });
  }
}
