import { resultOf, type RunOrcaJson } from "../../../adapters/orca-cli/async.js";
import { extractExecErrorDetail, isExecTimeoutError, isTimeoutErrorDetail, OrcaCallError, timeoutError } from "../../../adapters/orca-cli/failure.js";
import { isPlainObject } from "../../../kernel/utils.js";
import { CliOutputReader, pageOf, parseTerminalCursor } from "./cli-output.js";
import { isOver, trackCreate } from "./lifetime.js";
import { type CliTerminal, cliTerminal, closeTerminal, isInUse, markInUse, releaseTerminal, terminalArgs, type TerminalSlot } from "./open-terminals.js";
import type { PairedHost, PersistedEnvWorktree } from "./paired-host.js";
import { sweepOrphanSyncTerminals } from "./sweep.js";
import { isConfirmedHandleGoneError } from "./terminal-errors.js";
import { failure, type Failure, type RunMeter, type Sent, type TerminalCommand, type TerminalDriver, type TerminalLimits } from "./terminal-run.js";
import { computePollSleepMs, sleep } from "./wait.js";

/** Runs a command on another host through the `orca` command of this one. */
const STEP_MS = 12_000, MIN_STEP_MS = 500, BETWEEN_LINES_MS = 25, REFRESH_HEAD_START_MS = 1_000;

interface Orca { readonly orcaBin: string; readonly runJson: RunOrcaJson }
export interface CliRoute extends Orca { readonly host: PairedHost; readonly workspace: PersistedEnvWorktree; readonly startEpoch: number; /** False for a terminal that is closed after one command. */ readonly reuse: boolean; readonly sweepOrphans: boolean }

/** Null when Orca names no terminal. Until it is released, the terminal is closed when the plugin is unloaded. */
export function openCliTerminal({ orcaBin, runJson }: Orca, envName: string, { selector, isWindows }: PersistedEnvWorktree, title: string, command: string, timeoutMs: number): Promise<CliTerminal | null> {
  const shell = isWindows ? ["--shell", "powershell.exe"] : [];
  return trackCreate((async () => {
    const reply = await runJson(orcaBin, ["terminal", "create", "--environment", envName, "--worktree", selector, "--title", title, "--keep-open", ...shell, "--command", command], timeoutMs);
    if (reply["ok"] === false) throw new Error(extractExecErrorDetail(reply["error"] ?? "terminal create failed"));
    const created = resultOf(reply)?.["terminal"], id = isPlainObject(created) ? created["handle"] : null;
    if (typeof id !== "string" || !id) return null;
    const terminal = cliTerminal(envName, id, selector, isWindows, orcaBin, runJson);
    markInUse(terminal);
    return terminal;
  })());
}

export class CliTerminalDriver implements TerminalDriver {
  readonly notOpened: string;
  readonly closedAgain: string;
  private readonly slot: TerminalSlot;
  private current: CliTerminal | null = null;
  /** A status process answers in the terminal, often before Orca confirms that it was asked. */
  private refresh: Promise<Record<string, unknown>> | undefined;

  constructor(private readonly route: CliRoute, private readonly command: TerminalCommand, private readonly limits: TerminalLimits, private readonly meter: RunMeter) {
    const { name } = route.host;
    [this.notOpened, this.closedAgain] = [`Plugin unloaded; cancelled opening terminal on ${name}.`, `Plugin unloaded; closed terminal on ${name}.`];
    this.slot = command.statusToken ? route.host.status : route.host.sync;
  }

  unavailable(): null { return null; }

  takeCached(): string | null {
    const { host, workspace, reuse } = this.route, open = reuse ? this.slot.cli : null;
    if (!open) return null;
    if (!this.command.statusToken) host.keepSyncOpen();
    if (open.workspace === workspace.selector && open.isWindows === workspace.isWindows) {
      this.current = open;
      return open.id;
    }
    this.close(open);
    return null;
  }

  async send(id: string): Promise<Sent> {
    const { name } = this.route.host, terminal = this.current!;
    if (!await this.mayStart()) return this.late();
    let wasSent = false;
    try {
      terminal.cursor ??= await this.findEnd(id);
      const { statusToken, send, create } = this.command, startedMs = Date.now();
      try { await this.sendLines(id, statusToken ? [statusToken] : send?.length ? send : [create], () => { wasSent = true; }); }
      finally { this.meter.stageMs = Date.now() - startedMs; }
      return "sent";
    } catch (err) {
      this.slot.cli = null;
      const timedOut = isExecTimeoutError(err);
      if (wasSent && !isConfirmedHandleGoneError(err)) {
        this.close(terminal);
        return failure(`Failed to send command to reused terminal on ${name}: ${extractExecErrorDetail(err)}`, { timedOut });
      }
      if (!isConfirmedHandleGoneError(err)) this.close(terminal);
      return timedOut && this.isLate() ? this.late() : "retry";
    }
  }
  /** Where the output of the next command begins, when the last read did not tell. */
  private async findEnd(id: string): Promise<number | null> {
    const page = pageOf(await this.call("read", id, "--limit", "1"));
    return parseTerminalCursor(page?.latestCursor) ?? parseTerminalCursor(page?.nextCursor);
  }
  private async sendLines(id: string, lines: readonly string[], onSend: () => void): Promise<void> {
    for (const [i, line] of lines.entries()) {
      if (i > 0) await sleep(BETWEEN_LINES_MS);
      if (this.isLate()) throw timeoutError("Command timed out");
      onSend();
      // A carriage return at the end keeps Orca from treating the line as a prompt for an agent, which takes seconds longer.
      const sending = this.call("send", id, "--text", `${line}\r`);
      if (await (this.command.statusToken ? Promise.race([sending, sleep(REFRESH_HEAD_START_MS, { unref: true })]) : sending)) continue;
      this.refresh = sending;
      return;
    }
  }
  /** Throws also when Orca answers that it did not do it. */
  private async call(operation: string, id: string, ...args: readonly string[]): Promise<Record<string, unknown>> {
    const { orcaBin, runJson, host } = this.route;
    this.meter.spawns += 1;
    const reply = await runJson(orcaBin, terminalArgs(operation, host.name, id, ...args), this.stepMs());
    if (reply?.["ok"] !== false) return reply;
    throw new OrcaCallError(extractExecErrorDetail(reply["error"] ?? `terminal ${operation} failed`), { stdout: JSON.stringify(reply), stderr: "", killed: false, code: null, signal: null });
  }

  async create(): ReturnType<TerminalDriver["create"]> {
    if (!await this.mayStart()) return this.late();
    const { host, workspace, reuse } = this.route, startedMs = Date.now();
    this.meter.spawns += 1;
    try {
      this.current = await openCliTerminal(this.route, host.name, workspace, this.command.title, this.command.create, this.stepMs());
      if (this.current) {
        this.current.cursor = 0;
        return { ok: true, id: this.current.id, canReuse: reuse };
      }
      host.forgetWorkspace();
      return failure(`Host ${host.name} did not return a terminal handle.`);
    } catch (err) {
      const timedOut = isTimeoutErrorDetail(err);
      if (!timedOut) host.forgetWorkspace();
      return failure(`Unable to open terminal on ${host.name}: ${extractExecErrorDetail(err)}`, { timedOut });
    } finally { this.meter.stageMs = Date.now() - startedMs; }
  }

  async read(id: string, canReuse: boolean): ReturnType<TerminalDriver["read"]> {
    const { orcaBin, runJson, host, startEpoch } = this.route, { timeoutMs, deadlineMs = Infinity, pollIntervalMs } = this.limits, startedMs = Date.now();
    const reader = new CliOutputReader({
      orcaBin, envName: host.name, id, runJson, cursor: this.current!.cursor, firstLine: 0, isDone: this.command.isDone, deadline: Math.min(startedMs + timeoutMs, deadlineMs), pollIntervalMs,
      pause: (attempt) => (this.command.statusToken ? Math.min([80, 150][attempt] ?? pollIntervalMs, pollIntervalMs) : computePollSleepMs(attempt, Date.now() - startedMs, pollIntervalMs)),
      assertActive: () => { if (isOver(startEpoch)) throw new Error("Plugin unloaded; remote read aborted."); },
      onRead: (ms) => { this.meter.spawns += 1; this.meter.addRead(ms); },
    });
    try {
      const [{ done, timedOut, hasCursors, truncated }] = await Promise.all([reader.read(), this.refresh]);
      this.current!.cursor = reader.cursor;
      return { ok: true, lines: reader.lines, truncated, ...(timedOut ? { timedOut } : {}), keepOpen: canReuse && done && hasCursors && reader.cursor !== null && !isOver(startEpoch) };
    } catch (err) { return failure(extractExecErrorDetail(err), { timedOut: isExecTimeoutError(err) }); }
  }

  keep(id: string): void {
    const { host, orcaBin, runJson, startEpoch, sweepOrphans } = this.route;
    releaseTerminal(id);
    this.slot.cli = this.current;
    if (!this.command.statusToken) host.keepSyncOpen();
    if (!sweepOrphans || host.sweptEpoch === startEpoch) return;
    host.sweptEpoch = startEpoch;
    void sweepOrphanSyncTerminals(host.name, { activeHandle: id, orcaBin, runJson, startEpoch });
  }

  discard(id: string): void {
    const isOpen = this.slot.cli?.id === id;
    if (isOpen) this.slot.cli = null;
    if (isOpen || isInUse(id)) void closeTerminal(this.current!);
  }

  private close(terminal: CliTerminal): void {
    if (this.slot.cli === terminal) this.slot.cli = null;
    this.meter.spawns += 1;
    void closeTerminal(terminal);
  }
  private async mayStart(): Promise<boolean> {
    const { host, startEpoch } = this.route;
    return !this.isLate() && await host.waitForLimit(Math.min(Date.now() + STEP_MS, this.limits.deadlineMs ?? Infinity)) && !isOver(startEpoch);
  }
  private isLate(): boolean { return this.limits.deadlineMs !== undefined && Date.now() >= this.limits.deadlineMs; }
  private late(): Failure { return failure(`Remote command timed out on ${this.route.host.name}.`, { timedOut: true }); }
  private stepMs(): number { return this.limits.deadlineMs === undefined ? STEP_MS : Math.min(STEP_MS, Math.max(MIN_STEP_MS, this.limits.deadlineMs - Date.now())); }
}
