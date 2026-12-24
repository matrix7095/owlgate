import { normalizeWorktreePath } from "../../../../adapters/fs/path.js";
import { compact } from "../../../../kernel/compact.js";
import { isPlainObject } from "../../../../kernel/utils.js";
import { callHost, type HostRpcTarget } from "../../host-rpc.js";

/** The agent sessions that Orca knows on this machine. */
export interface OrcaSessionSummary {
  readonly sessionId: string; readonly agent: string; readonly workspaceId?: string; readonly branch?: string; readonly messageCount?: number; readonly totalTokens?: number;
  readonly running?: boolean; readonly terminalId?: string; readonly createdAt?: string | number; readonly updatedAt?: string | number;
}
/** The path of each Orca workspace, by its id. */
export type WorkspacePaths = ReadonlyMap<string, string>;
type Row = Readonly<Record<string, unknown>>;
const LIST_LIMIT = 200, SAME_START_MS = 5 * 60_000;

/** Orca answers with a list or with an object that holds it. */
export const rowsOf = (reply: unknown, key: string): readonly Row[] => {
  const rows = Array.isArray(reply) ? reply : isPlainObject(reply) ? reply[key] : null;
  return Array.isArray(rows) ? rows.filter((row) => row && typeof row === "object") : [];
};
/** The first of the fields that holds a text. */
export const firstText = (row: Row, ...keys: readonly string[]): string => keys.map((key) => row[key]).find((v): v is string => typeof v === "string" && v !== "") ?? "";

export function normalizeSessions(reply: unknown): OrcaSessionSummary[] {
  return rowsOf(reply, "sessions").flatMap((row) => {
    const sessionId = firstText(row, "sessionId", "id"), { agent, running, messageCount, totalTokens } = row, textOf = (key: string) => (typeof row[key] === "string" ? row[key] : undefined);
    const timeOf = (key: string) => { const v = row[key]; return (typeof v === "number" && Number.isFinite(v)) || (typeof v === "string" && v.trim()) ? v : undefined; };
    return sessionId ? [{
      sessionId, agent: typeof agent === "string" ? agent : "", ...compact({
        workspaceId: textOf("workspaceId"), branch: textOf("branch"), terminalId: textOf("terminalId"), createdAt: timeOf("createdAt"), updatedAt: timeOf("updatedAt"), running: typeof running === "boolean" ? running : undefined,
        messageCount: typeof messageCount === "number" ? messageCount : undefined, totalTokens: typeof totalTokens === "number" && Number.isFinite(totalTokens) ? totalTokens : undefined,
      }),
    }] : [];
  });
}
export const listSessions = (host: HostRpcTarget): Promise<readonly OrcaSessionSummary[]> => callHost(host, "agent.listSessions", { limit: LIST_LIMIT }).then(normalizeSessions).catch(() => []);

/** An id often ends in the path of its workspace, which helps when Orca did not list it. */
export function isWorkspaceAt(workspaceId: string, path: string, paths?: WorkspacePaths): boolean {
  const listed = paths?.get(workspaceId), mark = workspaceId.indexOf("::");
  return listed ? listed === path : normalizeWorktreePath(mark < 0 ? workspaceId : workspaceId.slice(mark + 2)) === path || normalizeWorktreePath(workspaceId).endsWith(path);
}

export interface SessionQuery { readonly sessionId: string | null; readonly worktreePath: string; readonly agent: string | null; readonly startedAt: string | null }
/** The session with that id, or else the one of the same agent and worktree that started at nearly the same time. */
export function matchSession(sessions: readonly OrcaSessionSummary[], { sessionId, worktreePath, agent, startedAt }: SessionQuery, paths: WorkspacePaths): OrcaSessionSummary | null {
  const exact = sessionId ? sessions.find((session) => session.sessionId === sessionId) : undefined;
  if (exact || !agent || !worktreePath) return exact ?? null;
  const name = agent.toLowerCase(), path = normalizeWorktreePath(worktreePath), startMs = startedAt ? Date.parse(startedAt) : Number.NaN;
  let best: OrcaSessionSummary | null = null, bestMs = SAME_START_MS;
  for (const session of sessions.filter(({ agent: other, workspaceId }) => other.toLowerCase() === name && (!workspaceId || isWorkspaceAt(workspaceId, path, paths)))) {
    const time = session.createdAt ?? session.updatedAt, apartMs = Math.abs((typeof time === "string" ? Date.parse(time) : time ?? Number.NaN) - startMs);
    if (Number.isNaN(startMs) || time === undefined) best ??= session;
    else if (apartMs <= bestMs) [best, bestMs] = [session, apartMs];
  }
  return best;
}
