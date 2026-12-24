import { isPlainObject } from "../../kernel/utils.js";
import { openLineSession } from "../process.js";

export interface CodexRpcSession { request(method: string, params: unknown): Promise<unknown>; close(): void }

function parseMessage(line: string): Record<string, unknown> | null {
  try {
    const message: unknown = JSON.parse(line);
    return isPlainObject(message) ? message : null;
  } catch { return null; }
}

/** Starts `codex app-server` and says hello. After the deadline or the end of the program, every request fails. */
export async function openCodexAppServerSession(opts: {
  readonly codexPath: string; readonly codexHome: string; readonly env: Readonly<Record<string, string | undefined>>; readonly timeoutMs: number;
}): Promise<CodexRpcSession> {
  const waiting = new Map<unknown, { readonly resolve: (v: unknown) => void; readonly reject: (e: Error) => void }>();
  let nextId = 0, ended: Error | null = null;
  const end = (reason: Error | "timeout" | "exit") => {
    const error = reason instanceof Error ? reason : new Error(reason === "timeout" ? `codex app-server timed out (${opts.timeoutMs}ms)` : "codex app-server exited");
    ended ??= error;
    for (const { reject } of waiting.values()) reject(error);
    waiting.clear();
  };
  const receive = (line: string) => {
    const message = parseMessage(line), request = waiting.get(message?.["id"]);
    if (!message || !request) return;
    waiting.delete(message["id"]);
    const error = message["error"];
    if (error) request.reject(new Error(String((error as { message?: unknown }).message ?? "codex app-server returned an error")));
    else request.resolve(message["result"]);
  };
  const lines = openLineSession(opts.codexPath, ["app-server"], { cwd: opts.codexHome, env: { ...opts.env, CODEX_HOME: opts.codexHome }, timeoutMs: opts.timeoutMs }, { line: receive, end });
  const session: CodexRpcSession = {
    request: (method, params) => ended ? Promise.reject(ended) : new Promise((resolve, reject) => {
      const id = ++nextId;
      waiting.set(id, { resolve, reject });
      lines.send(JSON.stringify({ id, method, params }));
    }),
    close: lines.close,
  };
  try {
    await session.request("initialize", { clientInfo: { name: "owlgate", version: "1" } });
    lines.send(JSON.stringify({ method: "initialized" }));
  } catch (err) {
    session.close();
    throw err;
  }
  return session;
}
