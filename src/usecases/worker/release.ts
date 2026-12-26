import type { RecoveredInterruptedRound, SqliteV1Store } from "../../adapters/sqlite/store.js";
import { decodeRoundOutcome } from "../../kernel/round-outcome.js";
import type { OrcaPort } from "../../ports/orca.js";
import type { RoundRecord } from "../../ports/store.js";
import { drainOwnedRunInbox } from "./mail.js";

const ORPHAN_STOP_TIMEOUT_MS = 3_000;
const uniqueIds = (ids: readonly (string | null | undefined)[]): string[] => [...new Set(ids.map((id) => id?.trim() ?? "").filter(Boolean))];

export interface WorkerToRelease {
  readonly dispatchIds: readonly string[]; readonly activeDispatchId?: string;
  /** True when the worker has given its answer. Otherwise it is stopped first. */
  readonly settled: boolean;
}

/** Only Orca can verify terminal ownership. An uncertain stop or release never authorizes a tab close. */
export async function teardownWorker(orca: Pick<OrcaPort, "workerStop" | "workerRelease">, worker: WorkerToRelease): Promise<void> {
  const ids = uniqueIds([...worker.dispatchIds, worker.activeDispatchId]);
  if (!worker.settled && orca.workerStop) {
    const active = worker.activeDispatchId?.trim() || ids.at(-1);
    if (!active) return;
    const stopped = await orca.workerStop({ dispatchId: active }).catch(() => null);
    if (!stopped?.alreadySettled || stopped.processAction === "closed_agent_terminal") return;
  }
  for (const dispatchId of ids) {
    await orca.workerRelease?.({ dispatchId }).catch(() => {});
  }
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
      dispatchIds: collectTerminalDispatchIds(store, caseId, handle, handle === lastHandle ? extraDispatchIds : []),
      settled: rounds.every((r) => r.endedAt && decodeRoundOutcome(r.result)?.attention !== "reviewer_question"),
    });
  }
}
