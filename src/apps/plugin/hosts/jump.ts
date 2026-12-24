import { resultOf, rowsIn, type RunOrcaJson } from "../../../adapters/orca-cli/async.js";
import { extractExecErrorDetail } from "../../../adapters/orca-cli/failure.js";
import { resolveOrcaCliBin } from "../../../adapters/orca-cli/index.js";
import { normalizeWorktreePathKey } from "../../../kernel/path-key.js";
import { isPlainObject } from "../../../kernel/utils.js";
import { DEFAULT_LOCALE, m, type SupportedLocale } from "../i18n/index.js";
import { runOrcaJson } from "./lifetime.js";
import { terminalArgs } from "./open-terminals.js";

/** Brings the owner to the terminal of an agent on another host. */
const CALL_MS = 8_000, CREATE_MS = 12_000;
/** It becomes a part of a command, so nothing else may be in it. */
const SAFE_SESSION_ID = /^[A-Za-z0-9_.:-]{1,160}$/;
const RESUME: Readonly<Record<string, string>> = { claude: "claude --resume", codex: "codex resume", antigravity: "agy --resume", agy: "agy --resume", opencode: "opencode --session", pi: "pi --session" };

export interface JumpRequest {
  readonly sessionId?: string | null; readonly terminalHandle?: string | null; readonly worktreePath: string; readonly agent?: string | null;
  /** An agent that still runs is never started a second time. */
  readonly running?: boolean; readonly allowResume?: boolean;
}
export interface JumpResult { readonly ok: boolean; readonly mode: "focused" | "resumed" | "workspace_focused" | "workspace_fallback" | "error"; readonly message?: string }
export interface JumpOptions { readonly orcaBin?: string; readonly runJson?: RunOrcaJson; readonly locale?: SupportedLocale }

const textOf = (value: unknown): string => (typeof value === "string" ? value.trim() : "");
function resumeCommand(agent: string, sessionId: string): string | null {
  const command = Object.hasOwn(RESUME, agent) ? RESUME[agent] : undefined;
  return command && SAFE_SESSION_ID.test(sessionId) ? `${command} ${sessionId}` : null;
}

/** Tries the terminal that is still open, then a new one that goes on with the session, and then at least the workspace. */
export async function jumpPairedEnvViaCli(envName: string, request: JumpRequest, { orcaBin = resolveOrcaCliBin(), runJson = runOrcaJson, locale = DEFAULT_LOCALE }: JumpOptions = {}): Promise<JumpResult> {
  const { running, allowResume } = request, path = request.worktreePath.trim(), agent = textOf(request.agent).toLowerCase(), sessionId = textOf(request.sessionId), isOpenOnly = allowResume === false || running === true;
  const orca = new JumpCalls(envName, path, orcaBin, runJson), command = !isOpenOnly && path ? resumeCommand(agent, sessionId) : null, hasEnded = running === false && allowResume === true;
  if (!(hasEnded && command) && await orca.focusOpenTerminal(textOf(request.terminalHandle), sessionId)) return { ok: true, mode: "focused" };
  const error = command ? await orca.resume(agent, command) : null, detail = error ?? "";
  if (command && error === null) return { ok: true, mode: "resumed" };
  if (path && await orca.activateWorkspace()) {
    if (isOpenOnly) return { ok: true, mode: "workspace_focused", message: m.worker_remote_jump_running_focused({ envName }, { locale }) };
    return { ok: true, mode: "workspace_focused", message: error ? m.worker_remote_jump_focused_resume_err({ envName, detail }, { locale }) : m.worker_remote_jump_focused({ envName }, { locale }) };
  }
  return { ok: false, mode: "workspace_fallback", message: error ? m.worker_remote_jump_fallback_err({ envName, detail }, { locale }) : m.worker_remote_jump_fallback({ envName }, { locale }) };
}

class JumpCalls {
  constructor(private readonly envName: string, private readonly path: string, private readonly orcaBin: string, private readonly runJson: RunOrcaJson) {}

  /** By its id, or by the session when exactly one terminal has it. */
  async focusOpenTerminal(terminalId: string, sessionId: string): Promise<boolean> {
    if (terminalId && await this.focus(terminalId)) return true;
    if (!this.path || !sessionId) return false;
    const reply = await this.call(["terminal", "list", "--environment", this.envName, "--worktree", `path:${this.path}`]), wanted = normalizeWorktreePathKey(this.path);
    const matches = (rowsIn(reply, "terminals") ?? []).filter((row) => {
      const path = normalizeWorktreePathKey(textOf(row["worktreePath"])), session = ["sessionId", "agentSessionId", "externalSessionId"].map((key) => textOf(row[key])).find(Boolean);
      return textOf(row["handle"]) && !/^\[owlgate\b/i.test(textOf(row["title"])) && (!path || path === wanted) && session === sessionId;
    });
    return matches.length === 1 && this.focus(textOf(matches[0]!["handle"]));
  }

  /** Null when it worked, otherwise the reason. */
  async resume(agent: string, command: string): Promise<string | null> {
    try {
      const reply = await this.runJson(this.orcaBin, ["terminal", "create", "--environment", this.envName, "--worktree", `path:${this.path}`, "--title", `OwlGate · ${agent}`, "--command", command, "--focus"], CREATE_MS);
      if (reply?.["ok"] !== true) return extractExecErrorDetail(reply?.["error"] ?? "terminal create failed");
      const { terminal, focus, handle } = resultOf(reply) ?? {}, id = isPlainObject(terminal) && typeof terminal["handle"] === "string" ? textOf(terminal["handle"]) : textOf(handle);
      if (id && !(isPlainObject(focus) && focus["navigated"] === true)) await this.focus(id);
      return null;
    } catch (err) { return extractExecErrorDetail(err); }
  }

  /** False also when Orca has no window open there. */
  async activateWorkspace(): Promise<boolean> {
    const reply = await this.call(["worktree", "activate", "--environment", this.envName, "--worktree", `path:${this.path}`]), window = resultOf(reply)?.["hostWindow"];
    return reply?.["ok"] === true && typeof window === "string" && window !== "" && window !== "none";
  }

  private async focus(terminalId: string): Promise<boolean> {
    const reply = await this.call(terminalArgs("switch", this.envName, terminalId)), focus = resultOf(reply)?.["focus"];
    return reply?.["ok"] === true && !(isPlainObject(focus) && focus["navigated"] === false);
  }
  private call(args: readonly string[]): Promise<Record<string, unknown> | null> { return this.runJson(this.orcaBin, args, CALL_MS).catch(() => null); }
}
