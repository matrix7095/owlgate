import { normalizeWorktreePath } from "../../../adapters/fs/path.js";
import { callHost, type HostRpcTarget } from "../host-rpc.js";
import { DEFAULT_LOCALE, m, type SupportedLocale } from "../i18n/index.js";
import type { V1JumpRequest, V1JumpResult } from "../views/replies.js";
import { firstText, isWorkspaceAt, listSessions, matchSession, type OrcaSessionSummary, rowsOf, type WorkspacePaths } from "./local/sessions.js";
import { listWorkspacePaths } from "./local/workspaces.js";

/**
 * Takes the owner from a step in the panel to the session behind it: its terminal when it runs, else the session resumed, else the
 * workspace. `allowResume: false` asks only for what is open, so nothing may be started and no other session may be shown in its place.
 */
export interface JumpContext { readonly hostId?: string; readonly workspaceIdHint?: string | null; readonly locale?: SupportedLocale }
interface Jump { readonly host: HostRpcTarget; readonly req: V1JumpRequest; readonly hint: string | null; readonly o: { readonly locale: SupportedLocale }; readonly isOpenOnly: boolean; readonly handle: string }
const FOCUSED: V1JumpResult = { ok: true, mode: "focused" };
const messageOf = (err: unknown): string => (err instanceof Error ? err.message : String(err));

export async function jumpToSession(host: HostRpcTarget, req: V1JumpRequest, { hostId, workspaceIdHint = null, locale = DEFAULT_LOCALE }: JumpContext = {}): Promise<V1JumpResult> {
  const isRemote = Boolean(hostId) && hostId !== "local", jump: Jump = { host, req, hint: workspaceIdHint, o: { locale }, isOpenOnly: req.allowResume === false, handle: req.terminalHandle?.trim() ?? "" };
  if ((jump.isOpenOnly || (isRemote && req.running)) && jump.handle && await focus(host, jump.handle)) return FOCUSED;
  return isRemote ? jumpOnPairedHost(jump) : jumpHere(jump);
}

/** Orca lists no sessions of another host, so the request itself has to say which one it is. */
async function jumpOnPairedHost(jump: Jump): Promise<V1JumpResult> {
  const { host, req, o, isOpenOnly } = jump, workspaceId = jump.hint?.trim() || null, agent = req.agent?.trim() ?? "", sessionId = req.sessionId?.trim() ?? "";
  if ((isOpenOnly || req.running === true) && (workspaceId || req.worktreePath)) {
    const paths = new Map(workspaceId && req.worktreePath ? [[workspaceId, normalizeWorktreePath(req.worktreePath)]] : []);
    if (await focusRunning(jump, { workspaceId, agent, sessionId, paths, isAgentRequired: agent !== "" })) return FOCUSED;
  }
  let problem: string | null = null;
  if (!isOpenOnly && workspaceId && agent && sessionId) {
    try { return { ok: true, mode: (await resume(host, workspaceId, agent, sessionId))?.started === false ? "focused" : "resumed" }; } catch (err) { problem = messageOf(err); }
  }
  if (!workspaceId) return fail(jump, "workspace_fallback", m.worker_session_remote_missing({}, o));
  try { await host.call("workspace.open", { workspaceId }); } catch (err) { return fail(jump, "error", m.worker_session_remote_err({ detail: messageOf(err) }, o)); }
  const message = problem ? m.worker_session_remote_focused_resume_err({ detail: problem }, o) : req.running === true ? m.worker_session_running_focused({}, o) : m.worker_session_remote_focused({}, o);
  return { ok: true, mode: req.running === true ? "workspace_focused" : "workspace_fallback", message };
}

async function jumpHere(jump: Jump): Promise<V1JumpResult> {
  const { host, req, isOpenOnly } = jump, { worktreePath, startedAt = null } = req, agent = req.agent ?? null, sessions = await listSessions(host);
  let paths: WorkspacePaths | null = null, found = req.sessionId ? sessions.find(({ sessionId }) => sessionId === req.sessionId) ?? null : null;
  const readPaths = async () => (paths ??= await listWorkspacePaths(host));
  if (!isOpenOnly && !req.sessionId && agent && worktreePath) found = matchSession(sessions, { sessionId: null, worktreePath, agent, startedAt }, await readPaths());
  const workspaceId = found?.workspaceId ?? findWorkspace(await readPaths(), worktreePath) ?? jump.hint;
  if (isOpenOnly || found?.running === true) return showRunning(jump, found, workspaceId, paths ?? new Map());
  const resumeAs = (found?.agent || agent || "").trim();
  if (found && workspaceId && resumeAs) {
    try {
      await resume(host, workspaceId, resumeAs, found.sessionId);
      return { ok: true, mode: "resumed" };
    } catch (err) { return fail(jump, "error", m.worker_session_resume_err({ detail: messageOf(err) }, jump.o)); }
  }
  const nearest = findWorkspace(await readPaths(), worktreePath) ?? jump.hint;
  if (nearest) await host.call("workspace.open", { workspaceId: nearest }).catch(() => {});
  return fail(jump, "workspace_fallback", m.worker_session_missing({}, jump.o));
}

async function showRunning(jump: Jump, found: OrcaSessionSummary | null, workspaceId: string | null, paths: WorkspacePaths): Promise<V1JumpResult> {
  const { host, req, o, isOpenOnly, handle } = jump, known = found?.running ? found.terminalId || handle : "", wasTried = isOpenOnly && known === handle;
  if (known && !wasTried && await focus(host, known)) return FOCUSED;
  if (await focusRunning(jump, { workspaceId, agent: found?.agent || req.agent || "", sessionId: found?.sessionId || req.sessionId || "", paths })) return FOCUSED;
  if (!workspaceId) return { ok: false, mode: "error", message: m.worker_session_running_unreachable({}, o) };
  try { await host.call("workspace.open", { workspaceId }); } catch (err) { return { ok: false, mode: "error", message: m.worker_session_ws_err({ detail: messageOf(err) }, o) }; }
  return { ok: true, mode: "workspace_focused", message: m.worker_session_running_focused({}, o) };
}

async function fail({ host }: Jump, mode: V1JumpResult["mode"], message: string): Promise<V1JumpResult> {
  await host.call("notifications.show", { title: "OwlGate", body: message }).catch(() => {});
  return { ok: false, mode, message };
}
const focus = (host: HostRpcTarget, terminalId: string): Promise<boolean> => callHost(host, "terminal.focus", { terminalId }).then((reply) => reply?.focused !== false, () => false);
async function resume(host: HostRpcTarget, workspaceId: string, agent: string, sessionId: string) {
  const reply = await callHost(host, "agent.resume", { workspaceId, agent, sessionId }), terminalId = reply?.terminalId ?? reply?.terminal ?? reply?.handle;
  if (terminalId) await focus(host, terminalId);
  return reply;
}
function findWorkspace(paths: WorkspacePaths, worktreePath: string): string | null {
  const target = normalizeWorktreePath(worktreePath);
  return (target && [...paths].find(([id, path]) => path === target || isWorkspaceAt(id, target))?.[0]) || null;
}

interface Wanted { readonly workspaceId: string | null; readonly agent: string; readonly sessionId: string; readonly paths: WorkspacePaths; /** A terminal that names no agent does not count. */ readonly isAgentRequired?: boolean }
interface Terminal { readonly id: string; readonly agent: string; readonly title: string; readonly sessionId: string }

async function focusRunning(jump: Jump, wanted: Wanted): Promise<boolean> {
  const { host, req, isOpenOnly } = jump, reply = await host.call("terminal.list", wanted.workspaceId ? { workspaceId: wanted.workspaceId } : {}).catch(() => null);
  const terminal = pickTerminal(terminalsIn(reply, wanted, normalizeWorktreePath(req.worktreePath)), wanted, isOpenOnly);
  return terminal !== null && focus(host, terminal.id);
}

function terminalsIn(reply: unknown, { workspaceId, paths }: Wanted, path: string): readonly Terminal[] {
  return rowsOf(reply, "terminals").flatMap((row) => {
    const id = firstText(row, "id", "terminalId", "handle"), owner = firstText(row, "workspaceId", "worktreeId"), ownPath = normalizeWorktreePath(firstText(row, "worktreePath"));
    const isAsked = workspaceId !== null && (owner === workspaceId || (!owner && !ownPath)), isThere = path !== "" && (ownPath === path || (owner !== "" && isWorkspaceAt(owner, path, paths)));
    if (!id || row["orphaned"] === true || row["connected"] === false || !(isAsked || isThere)) return [];
    return [{ id, agent: firstText(row, "agent", "agentIdentity").toLowerCase(), title: firstText(row, "title").toLowerCase(), sessionId: firstText(row, "sessionId", "agentSessionId", "externalSessionId", "session") }];
  });
}

/** Null when it is not clear which terminal it is. A wrong one would be worse than none. */
function pickTerminal(terminals: readonly Terminal[], { agent: name, sessionId: wantedId, isAgentRequired = false }: Wanted, isExactOnly: boolean): Terminal | null {
  const agent = name.trim().toLowerCase(), session = wantedId.trim(), [first, ...others] = terminals, bySession = session ? terminals.filter(({ sessionId }) => sessionId === session) : [];
  if (bySession.length === 1) return bySession[0]!;
  if (!first || isExactOnly || (session && terminals.some(({ sessionId }) => sessionId))) return null;
  if (others.length === 0) return !agent || first.agent === agent || first.title.includes(agent) || (!isAgentRequired && !first.agent) ? first : null;
  const byAgent = agent && terminals.every((terminal) => terminal.agent) ? terminals.filter((terminal) => terminal.agent === agent) : [];
  return byAgent.length === 1 ? byAgent[0]! : null;
}
