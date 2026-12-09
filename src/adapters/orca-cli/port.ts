import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import type {
  OrcaAgentInfo,
  OrcaCheckMessagesRequest,
  OrcaCheckMessagesResult,
  OrcaCloseTerminalResult,
  OrcaInboxMessage,
  OrcaModelInfo,
  OrcaPort,
  OrcaReplyMessageRequest,
  OrcaReplyMessageResult,
  OrcaSendMessageRequest,
  OrcaSendMessageResult,
  OrcaTerminalInfo,
  OrcaWorkerReadRequest,
  OrcaWorkerReadResult,
  OrcaWorkerReleaseRequest,
  OrcaWorkerReleaseResult,
  OrcaWorkerStartRequest,
  OrcaWorkerStartResult,
  OrcaWorkerStopRequest,
  OrcaWorkerStopResult,
  OrcaWorktreeAgent,
} from "../../ports/orca.js";
import {
  parseAgentModels,
  parseInstalledAgents,
  parseWorktreeAgents,
  resolveOrcaCliBin,
} from "./index.js";
import {
  buildCheckMessagesArgs,
  buildWorkerReadArgs,
  buildWorkerReleaseArgs,
  buildWorkerStartArgs,
  buildWorkerStopArgs,
  classifyReceipt,
  isRecoverableStartUnknown,
} from "./receipt.js";

const execFileAsync = promisify(execFile);
const MAX_BUFFER = 16 * 1024 * 1024;

interface ExecOutcome {
  readonly stdout: string;
  readonly stderr: string;
  readonly exitCode: number | string | null;
  readonly signal: NodeJS.Signals | null;
  readonly timedOut: boolean;
}

interface RawOrcaMessagePayload {
  options?: unknown[];
  taskId?: string;
  dispatchId?: string;
}

interface RawOrcaMessage {
  id?: string;
  type?: string;
  from_handle?: string;
  subject?: string;
  body?: string;
  delivered_at?: string | null;
  payload?: string | RawOrcaMessagePayload | null;
}

function parseRawPayload(payload: RawOrcaMessage["payload"]): RawOrcaMessagePayload | undefined {
  if (!payload) return undefined;
  if (typeof payload === "string") {
    try {
      const parsed: unknown = JSON.parse(payload);
      return parsed && typeof parsed === "object" ? (parsed as RawOrcaMessagePayload) : undefined;
    } catch {
      return undefined;
    }
  }
  return typeof payload === "object" ? payload : undefined;
}

export function parseOrcaInboxMessages(rawMessages: unknown): readonly OrcaInboxMessage[] {
  if (!Array.isArray(rawMessages)) return [];
  const out: OrcaInboxMessage[] = [];
  for (const item of rawMessages) {
    if (!item || typeof item !== "object") continue;
    const m = item as RawOrcaMessage;
    if (!m.id || !m.type) continue;
    const payload = parseRawPayload(m.payload);
    const options = Array.isArray(payload?.options)
      ? payload.options.filter((o): o is string => typeof o === "string")
      : undefined;
    const taskId = typeof payload?.taskId === "string" && payload.taskId.trim() ? payload.taskId.trim() : undefined;
    const dispatchId =
      typeof payload?.dispatchId === "string" && payload.dispatchId.trim() ? payload.dispatchId.trim() : undefined;
    out.push({
      id: m.id,
      type: m.type,
      ...(m.from_handle ? { fromHandle: m.from_handle } : {}),
      ...(m.subject ? { subject: m.subject } : {}),
      body: typeof m.body === "string" ? m.body : "",
      ...(options ? { options } : {}),
      ...(taskId ? { taskId } : {}),
      ...(dispatchId ? { dispatchId } : {}),
      ...(m.delivered_at !== undefined ? { deliveredAt: m.delivered_at } : {}),
    });
  }
  return out;
}

export interface OrcaCliPortOptions {
  readonly cliBin?: string;
  readonly defaultCwd?: string;
}

export class OrcaCliPort implements OrcaPort {
  private readonly cliBin: string;
  private readonly defaultCwd: string | undefined;

  constructor(options: OrcaCliPortOptions = {}) {
    this.cliBin = options.cliBin ?? resolveOrcaCliBin();
    this.defaultCwd = options.defaultCwd;
  }

  private async run(
    args: readonly string[],
    opts: { readonly cwd?: string; readonly timeoutMs?: number } = {},
  ): Promise<ExecOutcome> {
    try {
      const { stdout, stderr } = await execFileAsync(this.cliBin, [...args], {
        shell: false,
        encoding: "utf8",
        maxBuffer: MAX_BUFFER,
        windowsHide: true,
        cwd: opts.cwd ?? this.defaultCwd,
        timeout: opts.timeoutMs ?? 15_000,
      });
      return { stdout, stderr, exitCode: 0, signal: null, timedOut: false };
    } catch (err) {
      const e = err as {
        stdout?: unknown;
        stderr?: unknown;
        code?: unknown;
        signal?: NodeJS.Signals | null;
        killed?: boolean;
      };
      return {
        stdout: typeof e.stdout === "string" ? e.stdout : "",
        stderr: typeof e.stderr === "string" ? e.stderr : "",
        exitCode:
          typeof e.code === "number" || typeof e.code === "string" ? e.code : 1,
        signal: e.signal ?? null,
        timedOut: e.code === "ETIMEDOUT" || e.killed === true,
      };
    }
  }

  private async runWithStdin(
    args: readonly string[],
    stdinBody: string,
    timeoutMs = 15_000,
  ): Promise<ExecOutcome> {
    return new Promise((resolve) => {
      const child = spawn(this.cliBin, [...args], {
        shell: false,
        windowsHide: true,
        cwd: this.defaultCwd,
        stdio: ["pipe", "pipe", "pipe"],
      });
      let stdout = "";
      let stderr = "";
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        child.kill("SIGTERM");
      }, timeoutMs);

      child.stdout.setEncoding("utf8");
      child.stderr.setEncoding("utf8");
      child.stdout.on("data", (chunk: string) => {
        stdout += chunk;
      });
      child.stderr.on("data", (chunk: string) => {
        stderr += chunk;
      });
      child.on("close", (code, signal) => {
        clearTimeout(timer);
        resolve({ stdout, stderr, exitCode: code, signal, timedOut });
      });
      child.on("error", (err) => {
        clearTimeout(timer);
        resolve({ stdout, stderr: err.message, exitCode: 1, signal: null, timedOut });
      });
      child.stdin.end(stdinBody, "utf8");
    });
  }

  private parseMessageOutcome(res: ExecOutcome): {
    readonly ok: boolean;
    readonly messageId?: string;
    readonly errorMessage?: string;
  } {
    try {
      const parsed = JSON.parse(res.stdout.trim()) as {
        ok?: boolean;
        result?: { messageId?: string };
        error?: { message?: string };
      };
      return {
        ok: Boolean(parsed.ok),
        ...(parsed.result?.messageId ? { messageId: parsed.result.messageId } : {}),
        ...(parsed.error?.message ? { errorMessage: parsed.error.message } : {}),
      };
    } catch {
      return {
        ok: res.exitCode === 0,
        ...(res.stderr.trim() ? { errorMessage: res.stderr.trim() } : {}),
      };
    }
  }

  private async runJsonOk<T>(args: readonly string[]): Promise<T | null> {
    const res = await this.run(args);
    if (res.exitCode !== 0 || !res.stdout.trim()) return null;
    try {
      const parsed = JSON.parse(res.stdout.trim()) as { ok?: boolean; result?: T };
      return parsed.ok && parsed.result ? parsed.result : null;
    } catch {
      return null;
    }
  }

  private async runParsedList<T>(
    args: readonly string[],
    parse: (stdout: string) => readonly T[],
  ): Promise<readonly T[]> {
    const res = await this.run(args);
    if (res.exitCode !== 0 || !res.stdout.trim()) return [];
    try {
      return parse(res.stdout);
    } catch {
      return [];
    }
  }

  async version(): Promise<string | null> {
    const res = await this.run(["--version"], { timeoutMs: 10_000 });
    return res.exitCode === 0 && res.stdout.trim() ? res.stdout.trim() : null;
  }

  async listInstalledAgents(environment?: string): Promise<readonly OrcaAgentInfo[]> {
    return this.runParsedList(
      ["agent", "installed", ...(environment ? ["--environment", environment] : []), "--json"],
      parseInstalledAgents,
    );
  }

  async listModels(agent: string, environment?: string): Promise<readonly OrcaModelInfo[]> {
    return this.runParsedList(
      ["agent", "models", "--agent", agent, ...(environment ? ["--environment", environment] : []), "--json"],
      (stdout) => parseAgentModels(agent, stdout),
    );
  }

  async listAgents(worktree = "current"): Promise<readonly OrcaWorktreeAgent[]> {
    return this.runParsedList(["agent", "list", "--worktree", worktree, "--json"], parseWorktreeAgents);
  }

  async workerStart(req: OrcaWorkerStartRequest): Promise<OrcaWorkerStartResult> {
    const proc = await this.run(buildWorkerStartArgs(req), {
      ...(req.cwd ? { cwd: req.cwd } : {}),
      timeoutMs: req.timeoutMs ?? 120_000,
    });
    const classification = classifyReceipt(proc);
    const recoverable = isRecoverableStartUnknown({
      timedOut: proc.timedOut,
      classification,
      receipt: classification.receipt,
      process: { exit_code: proc.exitCode, timed_out: proc.timedOut, signal: proc.signal },
    });
    const result = classification.result;
    const rawErr = classification.receipt?.["error"];
    const errObj = rawErr && typeof rawErr === "object" ? (rawErr as Record<string, unknown>) : null;
    const str = (obj: Record<string, unknown> | null, key: string): string | undefined =>
      typeof obj?.[key] === "string" && (obj[key] as string).trim() ? (obj[key] as string).trim() : undefined;

    const runId = recoverable?.runId ?? str(result, "runId");
    const taskId = recoverable?.taskId ?? str(result, "taskId");
    const dispatchId = recoverable?.dispatchId ?? str(result, "dispatchId");
    const terminal = recoverable?.terminal ?? str(result, "terminal");
    const workspace = str(result, "workspace");
    const state = recoverable?.state ?? str(result, "state");
    const errorCode = str(errObj, "code");
    const errorMessage = str(errObj, "message") ?? str(result, "lastError") ?? (proc.stderr.trim() || undefined);

    return {
      status: classification.status,
      recoverableStartUnknown: recoverable !== null,
      ...(runId ? { runId } : {}),
      ...(taskId ? { taskId } : {}),
      ...(dispatchId ? { dispatchId } : {}),
      ...(terminal ? { terminal } : {}),
      ...(workspace ? { workspace } : {}),
      ...(state ? { state } : {}),
      ...(typeof result?.["keptOpen"] === "boolean" ? { keptOpen: result["keptOpen"] } : {}),
      ...(errorCode ? { errorCode } : {}),
      ...(errorMessage ? { errorMessage } : {}),
      notes: classification.notes,
    };
  }

  async workerRead(req: OrcaWorkerReadRequest): Promise<OrcaWorkerReadResult> {
    const failRead = (errorMessage: string): OrcaWorkerReadResult => ({
      ok: false,
      dispatchId: req.dispatchId,
      attention: [],
      errorMessage,
    });
    const res = await this.run(buildWorkerReadArgs(req), { timeoutMs: 20_000 });
    if (!res.stdout.trim()) return failRead(res.stderr.trim() || `worker-read exited with ${String(res.exitCode)}`);
    try {
      const parsed = JSON.parse(res.stdout.trim()) as {
        ok?: boolean;
        error?: { message?: string };
        result?: {
          status?: { worker?: string; liveness?: string; terminal?: string };
          projection?: { outcome?: string | null; stage?: { worker?: string; dispatch?: string; activity?: string } };
          attention?: unknown[];
          sourceIdentity?: string | null;
          autoReleaseAt?: string | null;
        };
      };
      if (!parsed.ok || !parsed.result) return failRead(parsed.error?.message ?? "worker-read returned ok=false");
      const r = parsed.result;
      const stage = r.projection?.stage;
      const workerState = stage?.worker ?? r.status?.worker;
      return {
        ok: true,
        dispatchId: req.dispatchId,
        ...(workerState ? { workerState } : {}),
        ...(stage?.dispatch ? { dispatchState: stage.dispatch } : {}),
        ...(stage?.activity ? { activity: stage.activity } : {}),
        ...(r.projection?.outcome !== undefined ? { outcome: r.projection.outcome } : {}),
        ...(r.status?.liveness ? { liveness: r.status.liveness } : {}),
        ...(r.status?.terminal ? { terminalState: r.status.terminal } : {}),
        attention: Array.isArray(r.attention) ? r.attention.filter((x): x is string => typeof x === "string") : [],
        ...(r.sourceIdentity !== undefined ? { sourceIdentity: r.sourceIdentity } : {}),
        ...(r.autoReleaseAt !== undefined ? { autoReleaseAt: r.autoReleaseAt } : {}),
      };
    } catch (err) {
      return failRead(err instanceof Error ? err.message : String(err));
    }
  }

  async sendMessage(req: OrcaSendMessageRequest): Promise<OrcaSendMessageResult> {
    const args = [
      "orchestration",
      "send",
      "--to",
      req.to,
      "--type",
      req.type,
      "--body-file",
      "-",
      ...(req.subject ? ["--subject", req.subject] : []),
      ...(req.fromTerminal ? ["--from", req.fromTerminal] : []),
      ...(req.taskId ? ["--task-id", req.taskId] : []),
      ...(req.dispatchId ? ["--dispatch-id", req.dispatchId] : []),
      ...(req.outcome ? ["--outcome", req.outcome] : []),
      "--json",
    ];
    return this.parseMessageOutcome(await this.runWithStdin(args, req.body));
  }

  async readInbox(terminal: string): Promise<readonly OrcaInboxMessage[]> {
    const r = await this.runJsonOk<{ messages?: unknown[] }>([
      "orchestration",
      "inbox",
      "--terminal",
      terminal,
      "--full",
      "--json",
    ]);
    return parseOrcaInboxMessages(r?.messages);
  }

  async checkMessages(req: OrcaCheckMessagesRequest): Promise<OrcaCheckMessagesResult> {
    const res = await this.run(buildCheckMessagesArgs(req), { timeoutMs: 20_000 });
    if (!res.stdout.trim()) {
      return {
        ok: false,
        messages: [],
        errorMessage: res.stderr.trim() || `check exited with ${String(res.exitCode)}`,
      };
    }
    try {
      const parsed = JSON.parse(res.stdout.trim()) as {
        ok?: boolean;
        error?: { message?: string };
        result?: { deliveryId?: string; messages?: unknown[] };
      };
      if (!parsed.ok || !parsed.result) {
        return {
          ok: false,
          messages: [],
          errorMessage: parsed.error?.message ?? "check returned ok=false",
        };
      }
      return {
        ok: true,
        ...(typeof parsed.result.deliveryId === "string" ? { deliveryId: parsed.result.deliveryId } : {}),
        messages: parseOrcaInboxMessages(parsed.result.messages),
      };
    } catch (err) {
      return {
        ok: false,
        messages: [],
        errorMessage: err instanceof Error ? err.message : String(err),
      };
    }
  }

  async workerRelease(req: OrcaWorkerReleaseRequest): Promise<OrcaWorkerReleaseResult> {
    const res = await this.run(buildWorkerReleaseArgs(req), { timeoutMs: 20_000 });
    if (!res.stdout.trim()) {
      return {
        ok: false,
        dispatchId: req.dispatchId,
        errorMessage: res.stderr.trim() || `worker-release exited with ${String(res.exitCode)}`,
      };
    }
    try {
      const parsed = JSON.parse(res.stdout.trim()) as {
        ok?: boolean;
        error?: { message?: string };
        result?: { state?: string; processAction?: string };
      };
      return {
        ok: Boolean(parsed.ok),
        dispatchId: req.dispatchId,
        ...(typeof parsed.result?.state === "string" ? { state: parsed.result.state } : {}),
        ...(typeof parsed.result?.processAction === "string" ? { processAction: parsed.result.processAction } : {}),
        ...(parsed.error?.message ? { errorMessage: parsed.error.message } : {}),
      };
    } catch (err) {
      return {
        ok: false,
        dispatchId: req.dispatchId,
        errorMessage: err instanceof Error ? err.message : String(err),
      };
    }
  }

  async workerStop(req: OrcaWorkerStopRequest): Promise<OrcaWorkerStopResult> {
    const res = await this.run(buildWorkerStopArgs(req), { timeoutMs: 20_000 });
    if (!res.stdout.trim()) {
      return {
        ok: false,
        dispatchId: req.dispatchId,
        errorMessage: res.stderr.trim() || `worker-stop exited with ${String(res.exitCode)}`,
      };
    }
    try {
      const parsed = JSON.parse(res.stdout.trim()) as {
        ok?: boolean;
        error?: { message?: string };
        result?: { state?: string; alreadySettled?: boolean; processAction?: string };
      };
      return {
        ok: Boolean(parsed.ok),
        dispatchId: req.dispatchId,
        ...(typeof parsed.result?.state === "string" ? { state: parsed.result.state } : {}),
        ...(typeof parsed.result?.alreadySettled === "boolean"
          ? { alreadySettled: parsed.result.alreadySettled }
          : {}),
        ...(typeof parsed.result?.processAction === "string" ? { processAction: parsed.result.processAction } : {}),
        ...(parsed.error?.message ? { errorMessage: parsed.error.message } : {}),
      };
    } catch (err) {
      return {
        ok: false,
        dispatchId: req.dispatchId,
        errorMessage: err instanceof Error ? err.message : String(err),
      };
    }
  }

  async replyMessage(req: OrcaReplyMessageRequest): Promise<OrcaReplyMessageResult> {
    return this.parseMessageOutcome(
      await this.run([
        "orchestration",
        "reply",
        "--id",
        req.messageId,
        "--body",
        req.body,
        "--run",
        req.runId,
        ...(req.fromTerminal ? ["--from", req.fromTerminal] : []),
        "--json",
      ]),
    );
  }

  async showTerminal(terminal: string): Promise<OrcaTerminalInfo | null> {
    type TermRow = {
      handle?: string;
      tabId?: string;
      leafId?: string;
      worktreeId?: string;
      status?: string;
      connected?: boolean;
      orphaned?: boolean;
    };
    const r = await this.runJsonOk<TermRow & { terminal?: TermRow }>([
      "terminal",
      "show",
      "--terminal",
      terminal,
      "--json",
    ]);
    if (!r) return null;
    const t = r.terminal ?? r;
    const paneKey = t.tabId && t.leafId ? `${t.tabId}:${t.leafId}` : undefined;
    return {
      handle: t.handle ?? terminal,
      ...(t.tabId ? { tabId: t.tabId } : {}),
      ...(t.leafId ? { leafId: t.leafId } : {}),
      ...(paneKey ? { paneKey } : {}),
      ...(t.worktreeId ? { worktreeId: t.worktreeId } : {}),
      status: t.orphaned === true || t.connected === false ? "closed" : (t.status ?? "running"),
    };
  }

  async closeTerminal(terminal: string, options?: { readonly tab?: boolean }): Promise<OrcaCloseTerminalResult> {
    const args = ["terminal", "close", "--terminal", terminal, ...(options?.tab !== false ? ["--tab"] : []), "--json"];
    const outcome = this.parseMessageOutcome(await this.run(args));
    return {
      ok: outcome.ok,
      handle: terminal,
      ...(outcome.errorMessage ? { errorMessage: outcome.errorMessage } : {}),
    };
  }
}
