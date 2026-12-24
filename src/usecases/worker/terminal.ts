import { normalizeWorktreePath } from "../../adapters/fs/path.js";
import { LocalTranscriptTokenResolver } from "../../adapters/fs/session-tokens.js";
import { isWorktreeTampered } from "../../adapters/git/dirty.js";
import type { SqliteV1Store } from "../../adapters/sqlite/store.js";
import { matchesOrcaSessionAgent, parseOrcaSessionHandle } from "../../kernel/orca-handle.js";
import type { OrcaPort } from "../../ports/orca.js";
import type { RoundRecord } from "../../ports/store.js";

/** What runs behind a worker's handle. A handle names a terminal, or the chat session itself when it starts with `orca_session_id:`. */

const CLOSED_STATES = new Set(["closed", "stopped", "exited", "released"]);

export async function isWorkerHandleAlive(orca: Pick<OrcaPort, "showTerminal" | "listAgents">, handle: string): Promise<boolean> {
  const sessionId = parseOrcaSessionHandle(handle);
  if (!sessionId) return ((await orca.showTerminal(handle).catch(() => null))?.status ?? "closed") !== "closed";
  const agent = (await orca.listAgents("current").catch(() => [])).find((a) => matchesOrcaSessionAgent(a, sessionId));
  return agent !== undefined && !CLOSED_STATES.has((agent.state ?? "").trim().toLowerCase());
}

export interface WorkerPlace { readonly sessionId: string | null; readonly worktreePath: string | null }

export async function inspectWorkerTerminal(orca: OrcaPort, handle: string): Promise<WorkerPlace> {
  try {
    const orcaSession = parseOrcaSessionHandle(handle);
    if (orcaSession) return { sessionId: (await orca.listAgents("current")).find((a) => matchesOrcaSessionAgent(a, orcaSession))?.sessionId ?? null, worktreePath: null };
    const terminal = await orca.showTerminal(handle), worktreePath = terminal?.worktreePath?.trim() || null;
    if (!terminal?.paneKey) return { sessionId: null, worktreePath };
    return { sessionId: (await orca.listAgents("current")).find((a) => a.paneKey === terminal.paneKey)?.sessionId ?? null, worktreePath };
  } catch { return { sessionId: null, worktreePath: null }; }
}

export const resolveProviderSessionIdForTerminal = async (orca: OrcaPort, handle: string): Promise<string | null> => (await inspectWorkerTerminal(orca, handle)).sessionId;

/** Finds the session in the transcripts, for agents that do not tell Orca. A transcript of another worktree must match for certain. */
export function resolveProviderSessionIdForRound(
  repoRoot: string, store: SqliteV1Store, caseId: string, current: RoundRecord, workerWorktreePath?: string | null, resolver = new LocalTranscriptTokenResolver(),
): string | null {
  try {
    const rounds = [...store.listRounds(caseId).filter((r) => r.round !== current.round), { ...current, endedAt: current.endedAt ?? new Date().toISOString() }];
    const own = resolver.resolveCaseRoundTranscripts(repoRoot, rounds).roundSessionIds.at(-1), other = workerWorktreePath?.trim();
    if (own) return own;
    if (!other || normalizeWorktreePath(other) === normalizeWorktreePath(repoRoot)) return null;
    return resolver.resolveCaseRoundTranscripts(other, rounds, { requireVerifiedMatch: true }).roundSessionIds.at(-1) ?? null;
  } catch { return null; }
}

export interface IdleWait { readonly terminalHandle: string; readonly maxWaitMs: number; readonly pollIntervalMs: number; readonly repoRoot: string; readonly headSha: string | null; readonly checkTamper: boolean }

/** Waits until the agent has ended its turn, so that a correction does not interrupt it. */
export async function waitForTerminalTurnIdle(orca: OrcaPort, wait: IdleWait): Promise<"idle" | "tampered"> {
  const isBusy = await turnProbe(orca, wait.terminalHandle);
  if (!isBusy) return "idle";
  const deadline = Date.now() + Math.max(0, wait.maxWaitMs), stepMs = Math.max(1, Math.min(wait.pollIntervalMs, 500));
  while (true) {
    if (wait.checkTamper && wait.headSha && isWorktreeTampered(wait.repoRoot, wait.headSha)) return "tampered";
    const busy = await isBusy(), remaining = deadline - Date.now();
    if (!busy || remaining <= 0) return "idle";
    await new Promise<void>((resolve) => setTimeout(resolve, Math.min(stepMs, remaining)));
  }
}

/** Null when the terminal is gone. */
async function turnProbe(orca: OrcaPort, handle: string): Promise<(() => Promise<boolean>) | null> {
  const sessionId = parseOrcaSessionHandle(handle), terminal = sessionId ? null : await orca.showTerminal(handle).catch(() => null);
  if (!sessionId && (!terminal?.paneKey || terminal.status === "closed")) return null;
  return async () => {
    const agents = await orca.listAgents(terminal?.worktreeId ?? "current").catch(() => []);
    return agents.find((a) => sessionId ? matchesOrcaSessionAgent(a, sessionId) : a.paneKey === terminal?.paneKey)?.state === "working";
  };
}
