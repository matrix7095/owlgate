export const ORCA_SESSION_HANDLE_PREFIX = "orca_session_id:";
const STRUCTURED_CHAT_PANE_PREFIX = "structured-agent-session-";

export function parseOrcaSessionHandle(handle: string | null | undefined): string | null {
  const trimmed = handle?.trim();
  if (!trimmed || !trimmed.startsWith(ORCA_SESSION_HANDLE_PREFIX)) return null;
  const id = trimmed.slice(ORCA_SESSION_HANDLE_PREFIX.length).trim();
  return id || null;
}

export const isOrcaSessionHandle = (handle: string | null | undefined): boolean =>
  parseOrcaSessionHandle(handle) !== null;

export function formatOrcaSessionHandle(sessionId: string | null | undefined): string | undefined {
  const trimmed = sessionId?.trim();
  if (!trimmed) return undefined;
  const parsed = parseOrcaSessionHandle(trimmed);
  if (parsed) return `${ORCA_SESSION_HANDLE_PREFIX}${parsed}`;
  return trimmed.startsWith(ORCA_SESSION_HANDLE_PREFIX) ? undefined : `${ORCA_SESSION_HANDLE_PREFIX}${trimmed}`;
}

export function resolveOrcaCallerHandle(
  env: Readonly<Record<string, string | undefined>>,
  explicitFrom?: string,
): string | undefined {
  const explicit = explicitFrom?.trim();
  if (explicit) return explicit;
  const term = env["ORCA_TERMINAL_HANDLE"]?.trim();
  if (term) return term;
  return formatOrcaSessionHandle(env["ORCA_AGENT_SESSION_ID"]);
}

export function listOrcaEnvHandles(env: Readonly<Record<string, string | undefined>>): readonly string[] {
  const out: string[] = [];
  const term = env["ORCA_TERMINAL_HANDLE"]?.trim();
  if (term) out.push(term);
  const chat = formatOrcaSessionHandle(env["ORCA_AGENT_SESSION_ID"]);
  if (chat && !out.includes(chat)) out.push(chat);
  return out;
}

export function matchesOrcaSessionAgent(
  agent: { readonly orcaSessionId?: string; readonly paneKey?: string },
  sessionId: string,
): boolean {
  const id = sessionId.trim();
  if (!id) return false;
  return agent.orcaSessionId === id || Boolean(agent.paneKey?.startsWith(`${STRUCTURED_CHAT_PANE_PREFIX}${id}:`));
}
