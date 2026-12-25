import type { OrcaInboxMessage, OrcaPort } from "../../ports/orca.js";

/** Orca reminds the caller two seconds or more after the mail arrives. The rest of that time is for the collecting command (ADR 0013). */
const MAX_CHECK_BEFORE_COLLECT_MS = 1_300;
const MAX_BATCHES = 10;

export interface OwnedMail {
  readonly runId: string | undefined; readonly fromTerminal: string | undefined; readonly ownedDispatchIds: ReadonlySet<string>;
  /** Looks once more after this time when the first look finds nothing. */
  readonly repeekDelayMs?: number;
  /** Everything unread, when the caller has just read it. */
  readonly batch?: readonly OrcaInboxMessage[];
  readonly onForeignConsumed?: (messageIds: readonly string[], runId: string) => void;
}
interface Inbox { readonly orca: OrcaPort; readonly runId: string; readonly terminal: string; readonly isOwned: (m: OrcaInboxMessage) => boolean; readonly onForeign: (ids: readonly string[]) => void }

/** Collects the mail of our own workers, so that Orca does not remind the caller of it. Mail of others and questions stay unread. */
export async function drainOwnedRunInbox(orca: OrcaPort, mail: OwnedMail): Promise<number> {
  const { runId, fromTerminal: terminal, ownedDispatchIds: owned, repeekDelayMs = 0 } = mail;
  if (!orca.checkMessages || !runId || !terminal || owned.size === 0) return 0;
  const inbox: Inbox = {
    orca, runId, terminal, isOwned: (m) => Boolean(m.dispatchId && owned.has(m.dispatchId)) && m.type !== "question",
    onForeign: (ids) => mail.onForeignConsumed ? mail.onForeignConsumed(ids, runId)
      : void process.stderr.write(`[owlgate] consumed non-owlgate orchestration message(s) (${ids.join(", ")}) from run ${runId}; inspect with: orca orchestration inbox --terminal run:${runId} --full\n`),
  };
  try {
    const first = await collectAll(inbox, mail.batch);
    if (first > 0 || repeekDelayMs <= 0) return first;
    await new Promise<void>((resolve) => setTimeout(resolve, repeekDelayMs));
    return await collectAll(inbox);
  } catch { return 0; }
}

async function collectAll(inbox: Inbox, known?: readonly OrcaInboxMessage[]): Promise<number> {
  let count = 0;
  for (let batch = 0; batch < MAX_BATCHES; batch += 1) {
    const collected = await collectBatch(inbox, batch === 0 ? known : undefined);
    if (collected === 0) break;
    count += collected;
  }
  return count;
}

async function collectBatch({ orca, runId, terminal, isOwned, onForeign }: Inbox, known?: readonly OrcaInboxMessage[]): Promise<number> {
  const startedAt = Date.now(), peek = known ? { ok: true, messages: known } : await orca.checkMessages!({ runId, terminal, peek: true });
  if (!peek.ok || peek.messages.length === 0 || !peek.messages.every(isOwned)) return 0;
  if (!await mayCollect({ orca, runId, isOwned }, peek.messages, startedAt)) return 0;
  const { ok, messages } = await orca.checkMessages!({ runId, terminal, peek: false });
  if (!ok) return 0;
  const foreign = messages.filter((m) => !isOwned(m)).map((m) => m.id);
  if (foreign.length > 0) onForeign(foreign);
  await explainReminder(orca, runId, new Set(messages.filter(isOwned).map((m) => m.id)));
  return messages.length;
}

/** False when Orca has announced one of the messages, or may do so any moment: the caller is then told to read it, so it must stay. */
async function mayCollect({ orca, runId, isOwned }: Pick<Inbox, "orca" | "runId" | "isOwned">, messages: readonly OrcaInboxMessage[], startedAt: number): Promise<boolean> {
  const timed = messages.every((m) => m.deliveredAt !== undefined);
  if (!timed && !orca.readInbox) return true;
  const history = timed ? messages : await orca.readInbox(`run:${runId}`);
  const undelivered = new Set(history.filter((m) => m.deliveredAt === null && isOwned(m)).map((m) => m.id));
  return Date.now() - startedAt < MAX_CHECK_BEFORE_COLLECT_MS && messages.every((m) => undelivered.has(m.id));
}

/** Orca may send its reminder between the delivery check and the collection (ADR 0013). Then the caller's own check is empty, and this says why. */
async function explainReminder(orca: OrcaPort, runId: string, collected: ReadonlySet<string>): Promise<void> {
  if (collected.size === 0 || !orca.readInbox) return;
  const reminded = (await orca.readInbox(`run:${runId}`).catch(() => [])).filter((m) => collected.has(m.id) && m.deliveredAt).map((m) => m.id);
  if (reminded.length > 0) process.stderr.write(`[owlgate] Orca already sent this terminal a reminder for reviewer mail (${reminded.join(", ")}); OwlGate collected it, so \`orca orchestration check\` may print "No messages." No action needed.\n`);
}

/**
 * Waits for the message that a worker is done and collects it at once. The first wait returns everything unread with its delivery times,
 * so a batch of our own needs no second look: on a busy host each look takes most of a second, and Orca's reminder comes after two.
 */
export async function watchCompletion(orca: OrcaPort, runId: string, terminal: string, owned: ReadonlySet<string>, signal: AbortSignal, timeoutMs: number): Promise<void> {
  const endsAt = Date.now() + timeoutMs, isOwnDone = (m: OrcaInboxMessage): boolean => m.type === "worker_done" && Boolean(m.dispatchId && owned.has(m.dispatchId));
  for (const anyType of [true, false]) {
    const left = endsAt - Date.now();
    if (!orca.checkMessages || signal.aborted || left <= 0) return;
    const { ok, messages } = await orca.checkMessages({ runId, terminal, peek: true, waitForDone: { timeoutMs: left, signal, ...(anyType ? { anyType } : {}) } });
    if (!ok || signal.aborted || !messages.length) return;
    if (messages.every(isOwnDone)) return void await drainOwnedRunInbox(orca, { runId, fromTerminal: terminal, ownedDispatchIds: owned, ...(anyType ? { batch: messages } : {}) });
  }
}
