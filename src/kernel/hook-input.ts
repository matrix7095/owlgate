import { isPlainObject } from "./utils.js";

/** What an agent's hook passes on standard input. Each agent spells the fields in its own way, and none of them is certain to be there. */
export interface HookInput {
  readonly cwd?: string; readonly sessionId?: string;
  /** Why the session starts: `startup`, `resume`, `clear` or `compact`. */
  readonly source?: string;
  /** Antigravity runs its hook on every model call of a turn, and counts them from 0. */
  readonly invocationNum?: number; readonly promptText?: string;
}

export function parseHookInput(stdin: string | undefined): HookInput {
  let raw: unknown;
  try { raw = JSON.parse(stdin ?? ""); } catch { return {}; }
  if (!isPlainObject(raw)) return {};
  const fields = raw, text = (...keys: string[]) => keys.map((k) => fields[k]).find((v): v is string => typeof v === "string" && v.trim() !== "")?.trim();
  const cwd = text("cwd"), sessionId = text("session_id", "conversationId"), source = text("source")?.toLowerCase(), { invocationNum } = fields;
  const promptText = [fields["prompt"], fields["lastUserInput"]].find((v): v is string => typeof v === "string");
  return {
    ...(cwd ? { cwd } : {}), ...(sessionId ? { sessionId } : {}), ...(source ? { source } : {}),
    ...(typeof invocationNum === "number" && Number.isFinite(invocationNum) ? { invocationNum } : {}), ...(promptText !== undefined ? { promptText } : {}),
  };
}
