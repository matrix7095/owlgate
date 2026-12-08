import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import type {
  OrcaAgentInfo,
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
  OrcaWorkerStartRequest,
  OrcaWorkerStartResult,
  OrcaWorktreeAgent,
} from "../../ports/orca.js";
import {
  parseAgentModels,
  parseInstalledAgents,
  parseWorktreeAgents,
  resolveOrcaCliBin,
} from "./index.js";
import {
  buildWorkerReadArgs,
  buildWorkerStartArgs,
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

  async version(): Promise<string | null> {
    const res = await this.run(["--version"], { timeoutMs: 10_000 });
    return res.exitCode === 0 && res.stdout.trim() ? res.stdout.trim() : null;
  }

  async listInstalledAgents(environment?: string): Promise<readonly OrcaAgentInfo[]> {
    const args = ["agent", "installed", ...(environment ? ["--environment", environment] : []), "--json"];
    const res = await this.run(args);
    if (res.exitCode !== 0 || !res.stdout.trim()) return [];
    try {
      return parseInstalledAgents(res.stdout);
    } catch {
      return [];
    }
  }

  async listModels(agent: string, environment?: string): Promise<readonly OrcaModelInfo[]> {
    const args = [
      "agent",
      "models",
      "--agent",
      agent,
      ...(environment ? ["--environment", environment] : []),
      "--json",
    ];
    const res = await this.run(args);
    if (res.exitCode !== 0 || !res.stdout.trim()) return [];
    try {
      return parseAgentModels(agent, res.stdout);
    } catch {
      return [];
    }
  }

  async listAgents(worktree = "current"): Promise<readonly OrcaWorktreeAgent[]> {
    const res = await this.run(["agent", "list", "--worktree", worktree, "--json"]);
    if (res.exitCode !== 0 || !res.stdout.trim()) return [];
    return parseWorktreeAgents(res.stdout);
  }

  async workerStart(req: OrcaWorkerStartRequest): Promise<OrcaWorkerStartResult> {
    const args = buildWorkerStartArgs(req);
    const proc = await this.run(args, {
      ...(req.cwd ? { cwd: req.cwd } : {}),
      timeoutMs: req.timeoutMs ?? 120_000,
    });
    const classification = classifyReceipt({
      exitCode: proc.exitCode,
      signal: proc.signal,
      timedOut: proc.timedOut,
      stdout: proc.stdout,
      stderr: proc.stderr,
    });
    const recoverable = isRecoverableStartUnknown({
      timedOut: proc.timedOut,
      classification,
      receipt: classification.receipt,
      process: {
        exit_code: proc.exitCode,
        timed_out: proc.timedOut,
        signal: proc.signal,
      },
    });
    const result = classification.result;
    const errObj =
      classification.receipt &&
      typeof classification.receipt["error"] === "object" &&
      classification.receipt["error"] !== null
        ? (classification.receipt["error"] as Record<string, unknown>)
        : null;

    const str = (obj: Record<string, unknown> | null, key: string): string | undefined =>
      typeof obj?.[key] === "string" && (obj[key] as string).trim()
        ? (obj[key] as string).trim()
        : undefined;

    const runId = recoverable?.runId ?? str(result, "runId");
    const taskId = recoverable?.taskId ?? str(result, "taskId");
    const dispatchId = recoverable?.dispatchId ?? str(result, "dispatchId");
    const terminal = recoverable?.terminal ?? str(result, "terminal");
    const workspace = str(result, "workspace");
    const state = recoverable?.state ?? str(result, "state");
    const errorCode = str(errObj, "code");
    const errorMessage =
      str(errObj, "message") ?? str(result, "lastError") ?? (proc.stderr.trim() || undefined);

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
    const res = await this.run(buildWorkerReadArgs(req), { timeoutMs: 20_000 });
    if (!res.stdout.trim()) {
      return {
        ok: false,
        dispatchId: req.dispatchId,
        attention: [],
        errorMessage: res.stderr.trim() || `worker-read exited with ${String(res.exitCode)}`,
      };
    }
    try {
      const parsed = JSON.parse(res.stdout.trim()) as {
        ok?: boolean;
        error?: { message?: string };
        result?: {
          status?: { worker?: string; liveness?: string; terminal?: string };
          projection?: {
            outcome?: string | null;
            stage?: { worker?: string; dispatch?: string; activity?: string };
          };
          attention?: unknown[];
          sourceIdentity?: string | null;
          autoReleaseAt?: string | null;
        };
      };
      if (!parsed.ok || !parsed.result) {
        return {
          ok: false,
          dispatchId: req.dispatchId,
          attention: [],
          errorMessage: parsed.error?.message ?? "worker-read returned ok=false",
        };
      }
      const r = parsed.result;
      const attention = Array.isArray(r.attention)
        ? r.attention.filter((x): x is string => typeof x === "string")
        : [];
      const workerState = r.projection?.stage?.worker ?? r.status?.worker;
      const dispatchState = r.projection?.stage?.dispatch;
      const activity = r.projection?.stage?.activity;
      const liveness = r.status?.liveness;
      const terminalState = r.status?.terminal;

      return {
        ok: true,
        dispatchId: req.dispatchId,
        ...(workerState ? { workerState } : {}),
        ...(dispatchState ? { dispatchState } : {}),
        ...(activity ? { activity } : {}),
        ...(r.projection?.outcome !== undefined ? { outcome: r.projection.outcome } : {}),
        ...(liveness ? { liveness } : {}),
        ...(terminalState ? { terminalState } : {}),
        attention,
        ...(r.sourceIdentity !== undefined ? { sourceIdentity: r.sourceIdentity } : {}),
        ...(r.autoReleaseAt !== undefined ? { autoReleaseAt: r.autoReleaseAt } : {}),
      };
    } catch (err) {
      return {
        ok: false,
        dispatchId: req.dispatchId,
        attention: [],
        errorMessage: err instanceof Error ? err.message : String(err),
      };
    }
  }

  async sendMessage(req: OrcaSendMessageRequest): Promise<OrcaSendMessageResult> {
    const args = ["orchestration", "send", "--to", req.to, "--type", req.type, "--body-file", "-"];
    if (req.subject) args.push("--subject", req.subject);
    if (req.fromTerminal) args.push("--from", req.fromTerminal);
    if (req.taskId) args.push("--task-id", req.taskId);
    if (req.dispatchId) args.push("--dispatch-id", req.dispatchId);
    if (req.outcome) args.push("--outcome", req.outcome);
    args.push("--json");

    const res = await this.runWithStdin(args, req.body);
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
      return { ok: res.exitCode === 0, ...(res.stderr.trim() ? { errorMessage: res.stderr.trim() } : {}) };
    }
  }

  async readInbox(terminal: string): Promise<readonly OrcaInboxMessage[]> {
    const res = await this.run(["orchestration", "inbox", "--terminal", terminal, "--full", "--json"]);
    if (res.exitCode !== 0 || !res.stdout.trim()) return [];
    try {
      const parsed = JSON.parse(res.stdout.trim()) as {
        ok?: boolean;
        result?: {
          messages?: Array<{
            id?: string;
            type?: string;
            from_handle?: string;
            subject?: string;
            body?: string;
            delivered_at?: string | null;
            payload?: { options?: unknown[]; taskId?: string; dispatchId?: string };
          }>;
        };
      };
      if (!parsed.ok || !Array.isArray(parsed.result?.messages)) return [];
      const out: OrcaInboxMessage[] = [];
      for (const m of parsed.result.messages) {
        if (!m.id || !m.type) continue;
        const options = Array.isArray(m.payload?.options)
          ? m.payload.options.filter((o): o is string => typeof o === "string")
          : undefined;
        out.push({
          id: m.id,
          type: m.type,
          ...(m.from_handle ? { fromHandle: m.from_handle } : {}),
          ...(m.subject ? { subject: m.subject } : {}),
          body: typeof m.body === "string" ? m.body : "",
          ...(options ? { options } : {}),
          ...(m.payload?.taskId ? { taskId: m.payload.taskId } : {}),
          ...(m.payload?.dispatchId ? { dispatchId: m.payload.dispatchId } : {}),
          ...(m.delivered_at !== undefined ? { deliveredAt: m.delivered_at } : {}),
        });
      }
      return out;
    } catch {
      return [];
    }
  }

  async replyMessage(req: OrcaReplyMessageRequest): Promise<OrcaReplyMessageResult> {
    const args = [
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
    ];
    const res = await this.run(args);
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
      return { ok: res.exitCode === 0, ...(res.stderr.trim() ? { errorMessage: res.stderr.trim() } : {}) };
    }
  }

  async showTerminal(terminal: string): Promise<OrcaTerminalInfo | null> {
    const res = await this.run(["terminal", "show", "--terminal", terminal, "--json"]);
    if (res.exitCode !== 0 || !res.stdout.trim()) return null;
    try {
      const parsed = JSON.parse(res.stdout.trim()) as {
        ok?: boolean;
        result?: {
          terminal?: {
            handle?: string;
            tabId?: string;
            leafId?: string;
            worktreeId?: string;
            status?: string;
            connected?: boolean;
            orphaned?: boolean;
          };
          handle?: string;
          tabId?: string;
          leafId?: string;
          worktreeId?: string;
          status?: string;
          connected?: boolean;
          orphaned?: boolean;
        };
      };
      if (!parsed.ok || !parsed.result) return null;
      const t = parsed.result.terminal ?? parsed.result;
      const handle = t.handle ?? terminal;
      const paneKey = t.tabId && t.leafId ? `${t.tabId}:${t.leafId}` : undefined;
      const status =
        t.orphaned === true || t.connected === false ? "closed" : (t.status ?? "running");
      return {
        handle,
        ...(t.tabId ? { tabId: t.tabId } : {}),
        ...(t.leafId ? { leafId: t.leafId } : {}),
        ...(paneKey ? { paneKey } : {}),
        ...(t.worktreeId ? { worktreeId: t.worktreeId } : {}),
        status,
      };
    } catch {
      return null;
    }
  }

  async closeTerminal(
    terminal: string,
    options?: { readonly tab?: boolean },
  ): Promise<OrcaCloseTerminalResult> {
    const args = [
      "terminal",
      "close",
      "--terminal",
      terminal,
      ...(options?.tab !== false ? ["--tab"] : []),
      "--json",
    ];
    const res = await this.run(args);
    try {
      const parsed = JSON.parse(res.stdout.trim()) as {
        ok?: boolean;
        error?: { message?: string };
      };
      return {
        ok: Boolean(parsed.ok),
        handle: terminal,
        ...(parsed.error?.message ? { errorMessage: parsed.error.message } : {}),
      };
    } catch {
      return {
        ok: res.exitCode === 0,
        handle: terminal,
        ...(res.stderr.trim() ? { errorMessage: res.stderr.trim() } : {}),
      };
    }
  }
}
