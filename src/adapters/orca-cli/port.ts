import { execFile, spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { StringDecoder } from "node:string_decoder";
import { promisify } from "node:util";
import type { OrcaAgentInfo, OrcaAgentQuotaSnapshot, OrcaCheckMessagesRequest, OrcaCheckMessagesResult, OrcaCloseTerminalResult, OrcaInboxMessage, OrcaModelInfo, OrcaModelListOutcome, OrcaPort, OrcaSendMessageRequest, OrcaSendMessageResult, OrcaTerminalInfo, OrcaWorkerReadRequest, OrcaWorkerReadResult, OrcaWorkerReleaseRequest, OrcaWorkerReleaseResult, OrcaWorkerStartRequest, OrcaWorkerStartResult, OrcaWorkerStopRequest, OrcaWorkerStopResult, OrcaWorktreeAgent, OrcaWorktreeDisplayInfo, OrcaWorktreeDisplayUpdateRequest } from "../../ports/orca.js";
import { parseAgentModelsOutcome, parseInstalledAgents, parseOrcaRateLimits, parseWorktreeAgents, resolveOrcaCliBin } from "./index.js";
import { buildWorkerShowArgs, confirmedWorkerSuccess, type WorkerStatus, buildCheckMessagesArgs, buildWorkerReadArgs, buildWorkerReleaseArgs, buildWorkerStartArgs, buildWorkerStopArgs, classifyReceipt, isRecoverableStartUnknown } from "./receipt.js";

const execFileAsync = promisify(execFile);
const MAX_BUFFER = 16 * 1024 * 1024, DEFAULT_KILL_GRACE_MS = 2_000;
interface ExecOutcome { readonly stdout: string; readonly stderr: string; readonly exitCode: number | string | null; readonly signal: NodeJS.Signals | null; readonly timedOut: boolean; }
interface RawOrcaMessagePayload { options?: unknown[]; taskId?: string; dispatchId?: string; }
interface RawOrcaMessage { id?: string; type?: string; from_handle?: string; subject?: string; body?: string; delivered_at?: string | null; payload?: string | RawOrcaMessagePayload | null; }
interface OrcaJsonEnvelope<T> { ok?: boolean; error?: { message?: string }; result?: T; }

function parseRawPayload(payload: RawOrcaMessage["payload"]): RawOrcaMessagePayload | undefined {
  if (!payload) return undefined;
  if (typeof payload === "string") { try { const p: unknown = JSON.parse(payload); return p && typeof p === "object" ? (p as RawOrcaMessagePayload) : undefined; } catch { return undefined; } }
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
    const options = Array.isArray(payload?.options) ? payload.options.filter((o): o is string => typeof o === "string") : undefined;
    const taskId = typeof payload?.taskId === "string" && payload.taskId.trim() ? payload.taskId.trim() : undefined;
    const dispatchId = typeof payload?.dispatchId === "string" && payload.dispatchId.trim() ? payload.dispatchId.trim() : undefined;
    out.push({
      id: m.id, type: m.type, body: typeof m.body === "string" ? m.body : "",
      ...(m.from_handle ? { fromHandle: m.from_handle } : {}), ...(m.subject ? { subject: m.subject } : {}),
      ...(options ? { options } : {}), ...(taskId ? { taskId } : {}), ...(dispatchId ? { dispatchId } : {}),
      ...(m.delivered_at !== undefined ? { deliveredAt: m.delivered_at } : {}),
    });
  }
  return out;
}

export interface OrcaCliPortOptions { readonly cliBin?: string; readonly defaultCwd?: string; readonly stdinTimeoutMs?: number; readonly killGraceMs?: number; readonly maxBufferBytes?: number; }

export class OrcaCliPort implements OrcaPort {
  private readonly cliBin: string;
  private readonly defaultCwd: string | undefined;
  private readonly stdinTimeoutMs: number;
  private readonly killGraceMs: number;
  private readonly maxBufferBytes: number;

  constructor(options: OrcaCliPortOptions = {}) {
    this.cliBin = options.cliBin ?? resolveOrcaCliBin();
    this.defaultCwd = options.defaultCwd;
    this.stdinTimeoutMs = options.stdinTimeoutMs ?? 15_000;
    this.killGraceMs = options.killGraceMs ?? DEFAULT_KILL_GRACE_MS;
    this.maxBufferBytes = options.maxBufferBytes ?? MAX_BUFFER;
  }

  private async run(args: readonly string[], opts: { readonly cwd?: string; readonly timeoutMs?: number; readonly signal?: AbortSignal } = {}): Promise<ExecOutcome> {
    try {
      const cwd = opts.cwd ?? this.defaultCwd;
      const { stdout, stderr } = await execFileAsync(this.cliBin, [...args], { shell: false, signal: opts.signal, encoding: "utf8", maxBuffer: this.maxBufferBytes, windowsHide: true, cwd: cwd && existsSync(cwd) ? cwd : undefined, timeout: opts.timeoutMs ?? 15_000 });
      return { stdout, stderr, exitCode: 0, signal: null, timedOut: false };
    } catch (err) {
      const e = err as { stdout?: unknown; stderr?: unknown; code?: unknown; signal?: NodeJS.Signals | null; killed?: boolean };
      return { stdout: typeof e.stdout === "string" ? e.stdout : "", stderr: typeof e.stderr === "string" ? e.stderr : "", exitCode: typeof e.code === "number" || typeof e.code === "string" ? e.code : 1, signal: e.signal ?? null, timedOut: e.code === "ETIMEDOUT" || e.killed === true };
    }
  }

  private runWithStdin(args: readonly string[], stdinBody: string, timeoutMs = this.stdinTimeoutMs): Promise<ExecOutcome> {
    return new Promise((resolve) => {
      const child = spawn(this.cliBin, [...args], { shell: false, windowsHide: true, cwd: this.defaultCwd, stdio: ["pipe", "pipe", "pipe"] });
      const cap = this.maxBufferBytes;
      const outText = new StringDecoder("utf8"), errText = new StringDecoder("utf8");
      let stdout = "", stderr = "", stdoutBytes = 0, stderrBytes = 0, timedOut = false, overflowed = false, settled = false;
      let killTimer: ReturnType<typeof setTimeout> | undefined;
      const terminate = () => {
        try { child.kill("SIGTERM"); } catch {}
        if (killTimer === undefined) { killTimer = setTimeout(() => { try { child.kill("SIGKILL"); } catch {} }, this.killGraceMs); killTimer.unref?.(); }
      };
      const finish = (outcome: ExecOutcome) => {
        if (settled) return;
        settled = true; clearTimeout(timer); if (killTimer !== undefined) clearTimeout(killTimer);
        resolve(outcome);
      };
      const timer = setTimeout(() => { timedOut = true; terminate(); }, timeoutMs);
      child.stdin.on("error", () => {});
      const onChunk = (isOut: boolean) => (buf: Buffer) => {
        if (overflowed) return;
        const used = isOut ? stdoutBytes : stderrBytes;
        if (used + buf.length > cap) {
          const head = buf.subarray(0, Math.max(0, cap - used));
          if (isOut) { stdout += outText.write(head); stdoutBytes = cap; } else { stderr += errText.write(head); stderrBytes = cap; }
          overflowed = true; terminate(); return;
        }
        if (isOut) { stdoutBytes += buf.length; stdout += outText.write(buf); }
        else { stderrBytes += buf.length; stderr += errText.write(buf); }
      };
      child.stdout.on("data", onChunk(true)); child.stderr.on("data", onChunk(false));
      child.on("close", (code, signal) => finish({
        stdout: overflowed ? "" : stdout,
        stderr: overflowed ? (stderr.trim() || `Orca CLI output exceeded ${cap} byte maxBuffer`) : stderr,
        exitCode: overflowed ? 1 : code, signal, timedOut,
      }));
      child.on("error", (err) => finish({ stdout, stderr: err.message, exitCode: 1, signal: null, timedOut }));
      try { child.stdin.end(stdinBody, "utf8"); } catch {}
    });
  }

  private parseMessageOutcome(res: ExecOutcome): { readonly ok: boolean; readonly messageId?: string; readonly errorMessage?: string } {
    try {
      const p = JSON.parse(res.stdout.trim()) as OrcaJsonEnvelope<{ messageId?: string }>;
      return { ok: Boolean(p.ok), ...(p.result?.messageId ? { messageId: p.result.messageId } : {}), ...(p.error?.message ? { errorMessage: p.error.message } : {}) };
    } catch { return { ok: res.exitCode === 0, ...(res.stderr.trim() ? { errorMessage: res.stderr.trim() } : {}) }; }
  }

  private async runEnvelope<T>(args: readonly string[], label: string, timeoutMs = 20_000, signal?: AbortSignal): Promise<{ readonly ok: true; readonly parsed: OrcaJsonEnvelope<T> } | { readonly ok: false; readonly errorMessage: string }> {
    const res = await this.run(args, { timeoutMs, ...(signal ? { signal } : {}) });
    if (!res.stdout.trim()) return { ok: false, errorMessage: res.stderr.trim() || `${label} exited with ${String(res.exitCode)}` };
    try { return { ok: true, parsed: JSON.parse(res.stdout.trim()) as OrcaJsonEnvelope<T> }; } catch (err) { return { ok: false, errorMessage: err instanceof Error ? err.message : String(err) }; }
  }

  private async runJsonOk<T>(args: readonly string[]): Promise<T | null> {
    const res = await this.run(args);
    if (res.exitCode !== 0 || !res.stdout.trim()) return null;
    try { const p = JSON.parse(res.stdout.trim()) as OrcaJsonEnvelope<T>; return p.ok && p.result ? p.result : null; } catch { return null; }
  }

  private async runParsedList<T>(args: readonly string[], parse: (stdout: string) => readonly T[]): Promise<readonly T[]> {
    const res = await this.run(args);
    if (res.exitCode !== 0 || !res.stdout.trim()) return [];
    try { return parse(res.stdout); } catch { return []; }
  }

  async version(): Promise<string | null> { const res = await this.run(["--version"], { timeoutMs: 10_000 }); return res.exitCode === 0 && res.stdout.trim() ? res.stdout.trim() : null; }
  listInstalledAgents(environment?: string): Promise<readonly OrcaAgentInfo[]> { return this.runParsedList(["agent", "installed", ...(environment ? ["--environment", environment] : []), "--json"], parseInstalledAgents); }
  async listModelsDetailed(agent: string, environment?: string): Promise<OrcaModelListOutcome> {
    const res = await this.run(["agent", "models", "--agent", agent, ...(environment ? ["--environment", environment] : []), "--json"]);
    const fallbackErr = res.stderr.trim() || (res.timedOut ? "orca agent models timed out" : `orca agent models exited with ${String(res.exitCode)}`);
    if (!res.stdout.trim()) return { ok: false, models: [], errorMessage: fallbackErr };
    const parsed = parseAgentModelsOutcome(agent, res.stdout, fallbackErr);
    if (res.exitCode !== 0 && parsed.ok) return { ok: false, models: [], errorMessage: fallbackErr };
    return parsed;
  }
  async listModels(agent: string, environment?: string): Promise<readonly OrcaModelInfo[]> {
    return (await this.listModelsDetailed(agent, environment)).models;
  }
  listAgents(worktree = "current"): Promise<readonly OrcaWorktreeAgent[]> { return this.runParsedList(["agent", "list", "--worktree", worktree, "--json"], parseWorktreeAgents); }
  async listRateLimits(): Promise<readonly OrcaAgentQuotaSnapshot[]> {
    const res = await this.run(["account", "list", "--json"], { timeoutMs: 6_000 });
    if (res.exitCode !== 0 || !res.stdout.trim()) return [];
    try { return parseOrcaRateLimits(res.stdout); } catch { return []; }
  }

  async workerStart(req: OrcaWorkerStartRequest): Promise<OrcaWorkerStartResult> {
    const proc = await this.run(buildWorkerStartArgs(req), { ...(req.cwd ? { cwd: req.cwd } : {}), timeoutMs: req.timeoutMs ?? 120_000 });
    const classification = classifyReceipt(proc);
    const rec = isRecoverableStartUnknown({ timedOut: proc.timedOut, classification, receipt: classification.receipt, process: { exit_code: proc.exitCode, timed_out: proc.timedOut, signal: proc.signal } });
    const res = classification.result, rawErr = classification.receipt?.["error"], errObj = rawErr && typeof rawErr === "object" ? (rawErr as Record<string, unknown>) : null;
    const str = (obj: Record<string, unknown> | null, key: string): string | undefined => typeof obj?.[key] === "string" && (obj[key] as string).trim() ? (obj[key] as string).trim() : undefined;
    const runId = rec?.runId ?? str(res, "runId"), taskId = rec?.taskId ?? str(res, "taskId"), dispatchId = rec?.dispatchId ?? str(res, "dispatchId");
    const terminal = rec?.terminal ?? str(res, "terminal"), workspace = str(res, "workspace"), state = rec?.state ?? str(res, "state");
    const errorCode = str(errObj, "code"), errorMessage = str(errObj, "message") ?? str(res, "lastError") ?? (proc.stderr.trim() || undefined);
    return {
      status: classification.status, recoverableStartUnknown: rec !== null,
      ...(runId ? { runId } : {}), ...(taskId ? { taskId } : {}), ...(dispatchId ? { dispatchId } : {}),
      ...(terminal ? { terminal } : {}), ...(workspace ? { workspace } : {}), ...(state ? { state } : {}),
      ...(typeof res?.["keptOpen"] === "boolean" ? { keptOpen: res["keptOpen"] } : {}),
      ...(errorCode ? { errorCode } : {}), ...(errorMessage ? { errorMessage } : {}), notes: classification.notes,
    };
  }

  async workerSucceeded(dispatchId: string): Promise<boolean> {
    return confirmedWorkerSuccess(await this.runJsonOk<WorkerStatus>(buildWorkerShowArgs(dispatchId)), dispatchId);
  }

  async workerRead(req: OrcaWorkerReadRequest): Promise<OrcaWorkerReadResult> {
    const env = await this.runEnvelope<{ status?: { worker?: string; liveness?: string; terminal?: string }; projection?: { attention?: { categories?: unknown[] }; outcome?: string | null; stage?: { worker?: string; dispatch?: string; activity?: string } }; attention?: unknown[]; sourceIdentity?: string | null; autoReleaseAt?: string | null }>(buildWorkerReadArgs(req), "worker-read");
    if (!env.ok) return { ok: false, dispatchId: req.dispatchId, attention: [], errorMessage: env.errorMessage };
    if (!env.parsed.ok || !env.parsed.result) return { ok: false, dispatchId: req.dispatchId, attention: [], errorMessage: env.parsed.error?.message ?? "worker-read returned ok=false" };
    const categories = env.parsed.result.projection?.attention?.categories;
    const attention = [env.parsed.result.attention, categories].filter(Array.isArray).flat();
    const r = env.parsed.result, stage = r.projection?.stage, workerState = stage?.worker ?? r.status?.worker;
    return {
      ok: true, dispatchId: req.dispatchId, ...(workerState ? { workerState } : {}), ...(stage?.dispatch ? { dispatchState: stage.dispatch } : {}),
      ...(stage?.activity ? { activity: stage.activity } : {}), ...(r.projection?.outcome !== undefined ? { outcome: r.projection.outcome } : {}),
      ...(r.status?.liveness ? { liveness: r.status.liveness } : {}), ...(r.status?.terminal ? { terminalState: r.status.terminal } : {}),
      attention: attention.filter((x): x is string => typeof x === "string"),
      ...(r.sourceIdentity !== undefined ? { sourceIdentity: r.sourceIdentity } : {}), ...(r.autoReleaseAt !== undefined ? { autoReleaseAt: r.autoReleaseAt } : {}),
    };
  }

  async sendMessage(req: OrcaSendMessageRequest): Promise<OrcaSendMessageResult> {
    return this.parseMessageOutcome(await this.runWithStdin([
      "orchestration", "send", "--to", req.to, "--type", req.type, "--body-file", "-",
      ...(req.subject ? ["--subject", req.subject] : []), ...(req.fromTerminal ? ["--from", req.fromTerminal] : []),
      ...(req.taskId ? ["--task-id", req.taskId] : []), ...(req.dispatchId ? ["--dispatch-id", req.dispatchId] : []),
      ...(req.outcome ? ["--outcome", req.outcome] : []), "--json",
    ], req.body));
  }

  async readInbox(terminal: string): Promise<readonly OrcaInboxMessage[]> {
    const r = await this.runJsonOk<{ messages?: unknown[] }>(["orchestration", "inbox", "--terminal", terminal, "--full", "--json"]);
    return parseOrcaInboxMessages(r?.messages);
  }

  async checkMessages(req: OrcaCheckMessagesRequest): Promise<OrcaCheckMessagesResult> {
    const env = await this.runEnvelope<{ deliveryId?: string; messages?: unknown[] }>(buildCheckMessagesArgs(req), "check",
      req.waitForDone ? req.waitForDone.timeoutMs + 5000 : undefined, req.waitForDone?.signal);
    if (!env.ok) return { ok: false, messages: [], errorMessage: env.errorMessage };
    if (!env.parsed.ok || !env.parsed.result) return { ok: false, messages: [], errorMessage: env.parsed.error?.message ?? "check returned ok=false" };
    return { ok: true, ...(typeof env.parsed.result.deliveryId === "string" ? { deliveryId: env.parsed.result.deliveryId } : {}), messages: parseOrcaInboxMessages(env.parsed.result.messages) };
  }

  async workerKeepOpen(dispatchId: string): Promise<boolean> {
    const result = await this.runJsonOk(["orchestration", "worker-keep-open", "--environment", "local", "--dispatch", dispatchId, "--json"]);
    return result !== null;
  }

  async workerRelease(req: OrcaWorkerReleaseRequest): Promise<OrcaWorkerReleaseResult> {
    const env = await this.runEnvelope<{ state?: string; processAction?: string }>(buildWorkerReleaseArgs(req), "worker-release");
    if (!env.ok) return { ok: false, dispatchId: req.dispatchId, errorMessage: env.errorMessage };
    const { parsed } = env;
    return { ok: Boolean(parsed.ok), dispatchId: req.dispatchId, ...(typeof parsed.result?.state === "string" ? { state: parsed.result.state } : {}), ...(typeof parsed.result?.processAction === "string" ? { processAction: parsed.result.processAction } : {}), ...(parsed.error?.message ? { errorMessage: parsed.error.message } : {}) };
  }

  stopOnExit(dispatchId: string): void {
    spawnSync(this.cliBin, buildWorkerStopArgs({ dispatchId }), {
      cwd: this.defaultCwd, stdio: "ignore", windowsHide: true, timeout: 5000, killSignal: "SIGKILL",
    });
    spawnSync(this.cliBin, buildWorkerReleaseArgs({ dispatchId }), {
      cwd: this.defaultCwd, stdio: "ignore", windowsHide: true, timeout: 3000, killSignal: "SIGKILL",
    });
  }

  async workerStop(req: OrcaWorkerStopRequest): Promise<OrcaWorkerStopResult> {
    const env = await this.runEnvelope<{ state?: string; alreadySettled?: boolean; processAction?: string }>(buildWorkerStopArgs(req), "worker-stop");
    if (!env.ok) return { ok: false, dispatchId: req.dispatchId, errorMessage: env.errorMessage };
    const { parsed } = env;
    return { ok: Boolean(parsed.ok), dispatchId: req.dispatchId, ...(typeof parsed.result?.state === "string" ? { state: parsed.result.state } : {}), ...(typeof parsed.result?.alreadySettled === "boolean" ? { alreadySettled: parsed.result.alreadySettled } : {}), ...(typeof parsed.result?.processAction === "string" ? { processAction: parsed.result.processAction } : {}), ...(parsed.error?.message ? { errorMessage: parsed.error.message } : {}) };
  }

  async showTerminal(terminal: string): Promise<OrcaTerminalInfo | null> {
    type TermRow = { handle?: string; tabId?: string; leafId?: string; worktreeId?: string; worktreePath?: string; status?: string; connected?: boolean; orphaned?: boolean };
    const r = await this.runJsonOk<TermRow & { terminal?: TermRow }>(["terminal", "show", "--terminal", terminal, "--json"]);
    if (!r) return null;
    const t = r.terminal ?? r, paneKey = t.tabId && t.leafId ? `${t.tabId}:${t.leafId}` : undefined;
    return {
      handle: t.handle ?? terminal, ...(t.tabId ? { tabId: t.tabId } : {}), ...(t.leafId ? { leafId: t.leafId } : {}),
      ...(paneKey ? { paneKey } : {}), ...(t.worktreeId ? { worktreeId: t.worktreeId } : {}),
      ...(t.worktreePath ? { worktreePath: t.worktreePath } : {}),
      status: t.orphaned === true || t.connected === false ? "closed" : (t.status ?? "running"),
    };
  }

  async closeTerminal(terminal: string, options?: { readonly tab?: boolean }): Promise<OrcaCloseTerminalResult> {
    const outcome = this.parseMessageOutcome(await this.run(["terminal", "close", "--terminal", terminal, ...(options?.tab !== false ? ["--tab"] : []), "--json"]));
    return { ok: outcome.ok, handle: terminal, ...(outcome.errorMessage ? { errorMessage: outcome.errorMessage } : {}) };
  }

  async renameTerminal(terminal: string, title: string): Promise<boolean> {
    if (!terminal.trim()) return false;
    const res = await this.run(["terminal", "rename", "--terminal", terminal, "--title", title, "--json"], { timeoutMs: 5_000 });
    if (res.exitCode !== 0) return false;
    try { return Boolean((JSON.parse(res.stdout.trim()) as OrcaJsonEnvelope<unknown>).ok); } catch { return res.exitCode === 0; }
  }

  async getWorktreeInfo(worktree: string, cwd?: string): Promise<OrcaWorktreeDisplayInfo | null> {
    const args = worktree === "current"
      ? ["worktree", "current", "--json"]
      : ["worktree", "show", "--worktree", worktree, "--json"];
    const res = await this.run(args, { ...(cwd ? { cwd } : {}), timeoutMs: 5_000 });
    if (res.exitCode !== 0 || !res.stdout.trim()) return null;
    try {
      const parsed = JSON.parse(res.stdout.trim()) as OrcaJsonEnvelope<{ worktree?: Record<string, unknown> } & Record<string, unknown>>;
      const raw = parsed.ok && parsed.result ? (parsed.result.worktree ?? parsed.result) : null;
      if (!raw || typeof raw !== "object") return null;
      const id = typeof raw["id"] === "string" ? raw["id"].trim() : "";
      const path = typeof raw["path"] === "string" ? raw["path"].trim() : "";
      const displayName = typeof raw["displayName"] === "string" ? raw["displayName"] : "";
      const rawMode = raw["displayNameMode"];
      const displayNameMode: "auto" | "fixed" = rawMode === "auto" || rawMode === "automatic" ? "auto" : "fixed";
      if (!id && !path) return null;
      return {
        id: id || `path:${path}`,
        path,
        displayName,
        displayNameMode,
        ...(typeof raw["isUnread"] === "boolean" ? { isUnread: raw["isUnread"] } : {}),
      };
    } catch { return null; }
  }

  async setWorktreeDisplay(req: OrcaWorktreeDisplayUpdateRequest): Promise<boolean> {
    const args = ["worktree", "set", "--worktree", req.worktree];
    if (req.displayName !== undefined) args.push("--display-name", req.displayName);
    if (req.unread === true) args.push("--unread");
    else if (req.unread === false) args.push("--read");
    args.push("--json");
    const res = await this.run(args, { ...(req.cwd ? { cwd: req.cwd } : {}), timeoutMs: 10_000 });
    if (res.exitCode !== 0) return false;
    try { return Boolean((JSON.parse(res.stdout.trim()) as OrcaJsonEnvelope<unknown>).ok); } catch { return res.exitCode === 0; }
  }
}
