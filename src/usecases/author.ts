import { readAntigravityActiveModel } from "../adapters/fs/antigravity-model.js";
import { listOrcaWorktreeAgents, OrcaCliPort } from "../adapters/orca-cli/index.js";
import { formatOrcaSessionHandle, matchesOrcaSessionAgent, parseOrcaSessionHandle } from "../kernel/orca-handle.js";
import { inferAuthorFamily } from "../kernel/policy.js";
import type { OrcaWorktreeAgent } from "../ports/orca.js";
import type { RuntimeContext } from "./runtime.js";

/** Who wrote the change, so that another model family can review it. */

export interface Author { readonly authorAgent: string | null; readonly authorFamily: string | null }
type AuthorContext = Pick<RuntimeContext, "orca" | "env"> & { readonly cwd?: string };
type Env = NonNullable<RuntimeContext["env"]>;
/** What is known of the terminal or chat session that runs the command. */
interface Caller { readonly isNamed: boolean; readonly sessionId: string | null; readonly paneKey: string | undefined; readonly worktree: string }

const valueOf = (env: Env, name: string): string | undefined => env[name]?.trim() || undefined;

export async function resolveAuthor(ctx: AuthorContext, explicitFrom?: string): Promise<Author> {
  const env = ctx.env ?? process.env, explicit = explicitFrom?.trim();
  const caller = await locateCaller(ctx, env, explicit);
  if (explicit && !caller.sessionId && !caller.paneKey) return { authorAgent: null, authorFamily: null };
  const agent = pickCallerAgent(await listAgentsNear(ctx, caller.worktree), caller);
  const authorAgent = agent?.agent ?? (explicit ? null : detectCallingAgent(env));
  const usesActiveModel = !agent?.model && !explicit && authorAgent === "antigravity" && isInsideAntigravity(env);
  return { authorAgent, authorFamily: inferAuthorFamily(authorAgent, usesActiveModel ? readAntigravityActiveModel(env) : agent?.model ?? null) };
}

/** An explicit handle wins, then the pane, the terminal and the chat session of the environment. */
async function locateCaller(ctx: AuthorContext, env: Env, explicit: string | undefined): Promise<Caller> {
  const pane = valueOf(env, "ORCA_PANE_KEY"), handle = valueOf(env, "ORCA_TERMINAL_HANDLE");
  const isNamed = Boolean(explicit || pane || handle), worktree = (!explicit && valueOf(env, "ORCA_WORKTREE_ID")) || "current";
  const sessionId = parseOrcaSessionHandle(explicit) ?? (isNamed ? null : parseOrcaSessionHandle(formatOrcaSessionHandle(env["ORCA_AGENT_SESSION_ID"])));
  if (sessionId) return { isNamed: true, sessionId, paneKey: explicit ? undefined : pane, worktree };
  const lookup = explicit ?? (pane ? undefined : handle);
  if (!lookup) return { isNamed, sessionId, paneKey: pane, worktree };
  const terminal = await showTerminal(ctx, lookup);
  return { isNamed, sessionId, paneKey: terminal?.paneKey?.trim() || undefined, worktree: terminal?.worktreeId?.trim() || worktree };
}

async function showTerminal(ctx: AuthorContext, handle: string) {
  try { return await (ctx.orca?.showTerminal ? ctx.orca.showTerminal(handle) : new OrcaCliPort(ctx.cwd ? { defaultCwd: ctx.cwd } : {}).showTerminal(handle)); }
  catch { return null; }
}

async function listAgentsNear(ctx: AuthorContext, worktree: string): Promise<readonly OrcaWorktreeAgent[]> {
  const list = async (where: string) => {
    try { return ctx.orca?.listAgents ? await ctx.orca.listAgents(where) : listOrcaWorktreeAgents(where); }
    catch { return []; }
  };
  const agents = await list(worktree);
  return agents.length === 0 && worktree !== "current" ? list("current") : agents;
}

/** A caller that is named but not found stays unknown. Only without any name does the working agent count as the caller. */
function pickCallerAgent(agents: readonly OrcaWorktreeAgent[], { isNamed, sessionId, paneKey }: Caller): OrcaWorktreeAgent | undefined {
  if (sessionId) return agents.find((a) => matchesOrcaSessionAgent(a, sessionId));
  if (isNamed) return paneKey ? agents.find((a) => a.paneKey === paneKey) : undefined;
  return agents.find((a) => a.state === "working") ?? agents[0];
}

function detectCallingAgent(env: Env): string | null {
  if (env["ANTIGRAVITY_AGENT"] === "1") return "antigravity";
  if (env["CLAUDECODE"] === "1" || valueOf(env, "CLAUDE_CODE_ENTRYPOINT")) return "claude";
  return valueOf(env, "CODEX_THREAD_ID") || valueOf(env, "CODEX_CI") ? "codex" : null;
}

const isInsideAntigravity = (env: Env): boolean =>
  env["ANTIGRAVITY_AGENT"] === "1" || Boolean(valueOf(env, "ANTIGRAVITY_CONVERSATION_ID") || valueOf(env, "ANTIGRAVITY_APP_DATA_DIR"));
