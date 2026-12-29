import { existsSync } from "node:fs";
import { booleanOf, compact, stringOf, textOf } from "../../kernel/compact.js";
import type {
  OrcaAgentInfo, OrcaAgentQuotaSnapshot, OrcaCheckMessagesRequest, OrcaCheckMessagesResult, OrcaCloseTerminalResult, OrcaInboxMessage, OrcaModelInfo, OrcaModelListOutcome, OrcaPort,
  OrcaSendMessageRequest, OrcaSendMessageResult, OrcaTerminalInfo, OrcaWorkerReadRequest, OrcaWorkerReadResult, OrcaWorkerReleaseRequest, OrcaWorkerReleaseResult, OrcaWorkerStartRequest,
  OrcaWorkerStartResult, OrcaWorkerStopRequest, OrcaWorkerStopResult, OrcaWorktreeAgent, OrcaWorktreeDisplayInfo, OrcaWorktreeDisplayUpdateRequest,
} from "../../ports/orca.js";
import { type ProcessOutcome, runAsync, runSyncWithStatus } from "../process.js";
import { resolveOrcaCliBin } from "./bin.js";
import {
  buildCheckMessagesArgs, buildSendMessageArgs, buildWorkerKeepOpenArgs, buildWorkerReadArgs, buildWorkerReleaseArgs, buildWorkerShowArgs, buildWorkerStartArgs, buildWorkerStopArgs, buildWorktreeSetArgs,
} from "./commands.js";
import { readRateLimits } from "./rate-limits.js";
import { workerStartResult } from "./receipt.js";
import {
  confirmedWorkerSuccess, type OrcaReply, parseAgentModelsOutcome, parseInstalledAgents, parseOrcaInboxMessages, parseReply, parseTerminal, parseWorkerRead, parseWorktreeAgents, parseWorktreeInfo,
} from "./replies.js";

export interface OrcaCliPortOptions { readonly cliBin?: string; readonly defaultCwd?: string; readonly stdinTimeoutMs?: number; readonly killGraceMs?: number; readonly maxBufferBytes?: number; }
interface CallOptions { readonly cwd?: string | undefined; readonly timeoutMs?: number | undefined; readonly signal?: AbortSignal | undefined; readonly input?: string }

const CALL_TIMEOUT_MS = 15_000, WORKER_TIMEOUT_MS = 20_000, START_TIMEOUT_MS = 120_000, QUOTA_TIMEOUT_MS = 6_000, VERSION_TIMEOUT_MS = 10_000, LABEL_TIMEOUT_MS = 5_000;
const inEnvironment = (environment: string | undefined): string[] => (environment ? ["--environment", environment] : []);

export class OrcaCliPort implements OrcaPort {
  private readonly cliBin: string;

  constructor(private readonly options: OrcaCliPortOptions = {}) {
    this.cliBin = options.cliBin ?? resolveOrcaCliBin();
  }

  private run(args: readonly string[], { cwd = this.options.defaultCwd, timeoutMs = CALL_TIMEOUT_MS, signal, input }: CallOptions = {}): Promise<ProcessOutcome> {
    const { killGraceMs, maxBufferBytes: maxOutputBytes } = this.options;
    return runAsync(this.cliBin, args, { cwd: cwd && existsSync(cwd) ? cwd : undefined, timeoutMs, signal, input, killGraceMs, maxOutputBytes });
  }

  /** The text that a successful call printed, or null. */
  private async text(args: readonly string[], options?: CallOptions): Promise<string | null> {
    const { exitCode, stdout } = await this.run(args, options);
    return exitCode === 0 && stdout.trim() ? stdout : null;
  }

  /** The result of a successful call, or null for any failure. */
  private async result(args: readonly string[], options?: CallOptions): Promise<Record<string, unknown> | null> {
    const text = await this.text(args, options);
    try {
      const reply = text ? parseReply(text) : null;
      return reply?.ok ? reply.result : null;
    } catch { return null; }
  }

  /** The reply of a call whose failure the caller has to explain. Orca can print a reply and still exit with an error. */
  private async reply(args: readonly string[], label: string, options: CallOptions = { timeoutMs: WORKER_TIMEOUT_MS }): Promise<OrcaReply> {
    const { stdout, stderr, exitCode } = await this.run(args, options);
    if (!stdout.trim()) return { ok: false, result: null, errorMessage: stderr.trim() || `${label} exited with ${String(exitCode)}` };
    try { return parseReply(stdout); } catch (err) { return { ok: false, result: null, errorMessage: (err as Error).message }; }
  }

  /** For a command that older versions of Orca answer without JSON: then the exit code counts. */
  private async acknowledged(args: readonly string[], options?: CallOptions): Promise<OrcaReply & { readonly exitCode: ProcessOutcome["exitCode"] }> {
    const { stdout, stderr, exitCode, startError } = await this.run(args, options);
    try { return { ...parseReply(stdout), exitCode }; } catch { return { ok: exitCode === 0, result: null, errorMessage: startError ?? textOf(stderr), exitCode }; }
  }

  private async succeeds(args: readonly string[], options?: CallOptions): Promise<boolean> {
    const { ok, exitCode } = await this.acknowledged(args, options);
    return ok && exitCode === 0;
  }

  async version(): Promise<string | null> {
    return (await this.text(["--version"], { timeoutMs: VERSION_TIMEOUT_MS }))?.trim() ?? null;
  }

  async listInstalledAgents(environment?: string): Promise<readonly OrcaAgentInfo[]> {
    const text = await this.text(["agent", "installed", ...inEnvironment(environment), "--json"]);
    try { return text ? parseInstalledAgents(text) : []; } catch { return []; }
  }

  async listModelsDetailed(agent: string, environment?: string): Promise<OrcaModelListOutcome> {
    const { stdout, stderr, exitCode, timedOut } = await this.run(["agent", "models", "--agent", agent, ...inEnvironment(environment), "--json"]);
    const problem = stderr.trim() || (timedOut ? "orca agent models timed out" : `orca agent models exited with ${String(exitCode)}`);
    const parsed = stdout.trim() ? parseAgentModelsOutcome(agent, stdout, problem) : null;
    return !parsed || (parsed.ok && exitCode !== 0) ? { ok: false, models: [], errorMessage: problem } : parsed;
  }

  async listModels(agent: string, environment?: string): Promise<readonly OrcaModelInfo[]> {
    return (await this.listModelsDetailed(agent, environment)).models;
  }

  async listAgents(worktree = "current"): Promise<readonly OrcaWorktreeAgent[]> {
    return parseWorktreeAgents(await this.text(["agent", "list", "--worktree", worktree, "--json"]) ?? "");
  }

  async listRateLimits(): Promise<readonly OrcaAgentQuotaSnapshot[]> {
    const { exitCode, timedOut, stdout } = await this.run(["account", "list", "--json"], { timeoutMs: QUOTA_TIMEOUT_MS });
    const agents = exitCode === 0 && !timedOut ? readRateLimits(stdout) : null;
    if (!agents) throw new Error("Failed to read quotas from Orca.");
    return agents;
  }

  async workerStart(req: OrcaWorkerStartRequest): Promise<OrcaWorkerStartResult> {
    return workerStartResult(await this.run(buildWorkerStartArgs(req), { cwd: req.cwd, timeoutMs: req.timeoutMs ?? START_TIMEOUT_MS }), req);
  }

  async workerSucceeded(dispatchId: string): Promise<boolean> {
    return confirmedWorkerSuccess(await this.result(buildWorkerShowArgs(dispatchId)), dispatchId);
  }

  async workerRead(req: OrcaWorkerReadRequest): Promise<OrcaWorkerReadResult> {
    const { dispatchId } = req, { ok, result, errorMessage = "worker-read returned ok=false" } = await this.reply(buildWorkerReadArgs(req), "worker-read");
    return ok && result ? parseWorkerRead(dispatchId, result) : { ok: false, dispatchId, attention: [], errorMessage };
  }

  async sendMessage(req: OrcaSendMessageRequest): Promise<OrcaSendMessageResult> {
    const { ok, result, errorMessage } = await this.acknowledged(buildSendMessageArgs(req), { input: req.body, timeoutMs: this.options.stdinTimeoutMs });
    return compact({ ok, messageId: textOf(result?.["messageId"]), errorMessage });
  }

  async readInbox(terminal: string): Promise<readonly OrcaInboxMessage[]> {
    return parseOrcaInboxMessages((await this.result(["orchestration", "inbox", "--terminal", terminal, "--full", "--json"]))?.["messages"]);
  }

  async checkMessages(req: OrcaCheckMessagesRequest): Promise<OrcaCheckMessagesResult> {
    const wait = req.waitForDone, options = { timeoutMs: wait ? wait.timeoutMs + 5_000 : WORKER_TIMEOUT_MS, signal: wait?.signal };
    const { ok, result, errorMessage = "check returned ok=false" } = await this.reply(buildCheckMessagesArgs(req), "check", options);
    return ok && result ? compact({ ok, deliveryId: stringOf(result["deliveryId"]), messages: parseOrcaInboxMessages(result["messages"]) }) : { ok: false, messages: [], errorMessage };
  }

  async workerKeepOpen(dispatchId: string): Promise<boolean> {
    return (await this.result(buildWorkerKeepOpenArgs(dispatchId))) !== null;
  }

  async workerRelease(req: OrcaWorkerReleaseRequest): Promise<OrcaWorkerReleaseResult> {
    const { ok, result, errorMessage } = await this.reply(buildWorkerReleaseArgs(req), "worker-release");
    return compact({ ok, dispatchId: req.dispatchId, state: stringOf(result?.["state"]), processAction: stringOf(result?.["processAction"]), errorMessage });
  }

  async workerStop(req: OrcaWorkerStopRequest): Promise<OrcaWorkerStopResult> {
    const { ok, result, errorMessage } = await this.reply(buildWorkerStopArgs(req), "worker-stop");
    return compact({
      ok, dispatchId: req.dispatchId, state: stringOf(result?.["state"]), alreadySettled: booleanOf(result?.["alreadySettled"]), processAction: stringOf(result?.["processAction"]), errorMessage,
    });
  }

  /** Blocks, because the process that asks is about to exit. */
  stopOnExit(dispatchId: string): void {
    const cwd = this.options.defaultCwd;
    runSyncWithStatus(this.cliBin, buildWorkerStopArgs({ dispatchId }), { cwd, timeoutMs: 5_000, killSignal: "SIGKILL" });
    runSyncWithStatus(this.cliBin, buildWorkerReleaseArgs({ dispatchId }), { cwd, timeoutMs: 3_000, killSignal: "SIGKILL" });
  }

  async showTerminal(terminal: string): Promise<OrcaTerminalInfo | null> {
    const result = await this.result(["terminal", "show", "--terminal", terminal, "--json"]);
    return result && parseTerminal(terminal, result);
  }

  async closeTerminal(terminal: string, options?: { readonly tab?: boolean }): Promise<OrcaCloseTerminalResult> {
    const { ok, errorMessage } = await this.acknowledged(["terminal", "close", "--terminal", terminal, ...(options?.tab !== false ? ["--tab"] : []), "--json"]);
    return compact({ ok, handle: terminal, errorMessage });
  }

  async renameTerminal(terminal: string, title: string): Promise<boolean> {
    return Boolean(terminal.trim()) && (await this.succeeds(["terminal", "rename", "--terminal", terminal, "--title", title, "--json"], { timeoutMs: LABEL_TIMEOUT_MS }));
  }

  async getWorktreeInfo(worktree: string, cwd?: string): Promise<OrcaWorktreeDisplayInfo | null> {
    const which = worktree === "current" ? ["current"] : ["show", "--worktree", worktree], result = await this.result(["worktree", ...which, "--json"], { cwd, timeoutMs: LABEL_TIMEOUT_MS });
    return result && parseWorktreeInfo(result);
  }

  setWorktreeDisplay(req: OrcaWorktreeDisplayUpdateRequest): Promise<boolean> {
    return this.succeeds(buildWorktreeSetArgs(req), { cwd: req.cwd, timeoutMs: 10_000 });
  }
}
