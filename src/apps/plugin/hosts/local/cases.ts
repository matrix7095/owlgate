import { homedir } from "node:os";
import { type CaseTranscripts, getSharedTranscriptTokenResolver } from "../../../../adapters/fs/session-tokens.js";
import { BoundedMap } from "../../../../adapters/fs/stat-cache.js";
import type { PipelineCaseInput } from "../../../../kernel/pipeline/types.js";
import type { CaseEntry } from "../../../../usecases/status/rows.js";
import { matchSession, type OrcaSessionSummary, type WorkspacePaths } from "./sessions.js";

/** The cases of the ledger with the sessions in which they run, for the timeline of the panel. */
interface Known { readonly sessions: readonly OrcaSessionSummary[]; readonly paths: WorkspacePaths; readonly homeDir: string | undefined; readonly primaryOf: (worktreePath: string) => string | null }

/** The transcripts of a case that is over do not change, and the panel asks for all of them each time. */
const FINISHED = new BoundedMap<string, CaseTranscripts>(256);
const HOME_KEYS = ["CLAUDE_CONFIG_DIR", "CODEX_HOME", "PI_CODING_AGENT_DIR", "PI_SESSION_DIR"];

function readTranscripts({ c, rounds }: CaseEntry, isRunning: boolean, givenHome: string | undefined): CaseTranscripts {
  if (c.status === "skipped") return { caseTokens: null, roundTokens: rounds.map(() => null), roundSessionIds: rounds.map(() => null) };
  const home = givenHome?.trim() || process.env["HOME"]?.trim() || process.env["USERPROFILE"]?.trim() || homedir(), isOver = !isRunning && c.status !== "running" && rounds.length > 0 && rounds.every(({ endedAt }) => endedAt);
  const key = isOver ? JSON.stringify([home, HOME_KEYS.map((name) => process.env[name]), c.caseId, c.worktreePath, rounds.map((r) => [r.round, r.agent, r.sessionId, r.terminalHandle, r.orcaTaskId, r.orcaDispatchId, r.startedAt, r.endedAt])]) : null;
  const known = key ? FINISHED.get(key) : undefined, found = known ?? getSharedTranscriptTokenResolver(home).resolveCaseRoundTranscripts(c.worktreePath, rounds);
  if (key && !known && found.caseTokens !== null) FINISHED.set(key, found);
  return found;
}

export function describeCase(entry: CaseEntry, { sessions, paths, homeDir, primaryOf }: Known): PipelineCaseInput {
  const { c, rounds, findings } = entry, { worktreePath } = c, last = rounds.at(-1);
  const current = matchSession(sessions, { sessionId: last?.sessionId ?? null, worktreePath, agent: last?.agent ?? null, startedAt: last?.startedAt ?? c.createdAt }, paths), isRunning = current?.running ?? c.status === "running";
  const { caseTokens, roundTokens, roundSessionIds } = readTranscripts(entry, isRunning, homeDir);
  // A reused session can have its only measurement on an earlier round.
  const measuredSessions = roundSessionIds.filter((_, i) => roundTokens[i] != null);
  const useCaseTotal = current && measuredSessions.length > 1 && measuredSessions.includes(current.sessionId);
  const matches = rounds.map(({ sessionId, agent, startedAt }, i) => matchSession(sessions, { sessionId: roundSessionIds[i] ?? sessionId ?? null, worktreePath, agent: agent ?? null, startedAt }, paths));
  return {
    caseRecord: c, rounds, findings, roundTokens, repoRoot: primaryOf(worktreePath),
    caseTokens: c.status === "skipped" || useCaseTotal ? caseTokens : current?.totalTokens ?? caseTokens,
    sessionAliveByRound: rounds.map((round, i) => Boolean(matches[i]?.running || (round === last && isRunning && !round.endedAt))),
    matchedSessionIdByRound: rounds.map(({ sessionId }, i) => matches[i]?.sessionId ?? roundSessionIds[i] ?? sessionId ?? null),
  };
}
/** True when a case can only be matched to its session by its worktree, so that the workspaces of Orca are needed. */
export const needsWorkspaces = (history: readonly CaseEntry[], sessions: readonly OrcaSessionSummary[]): boolean => history.some(({ rounds }) => !sessions.some(({ sessionId }) => sessionId === rounds.at(-1)?.sessionId));
