import { extractExecErrorDetail, isExecTimeoutError } from "../../../adapters/orca-cli/failure.js";
import { callHost, hasHostMethod } from "../host-rpc.js";
import { isOver, trackCreate } from "./lifetime.js";
import { closeTerminal, type HostApiTerminal, hostApiTerminal, isInUse, markInUse, releaseTerminal, type TerminalSlot } from "./open-terminals.js";
import { invalidateHostApiWorkspaceCache, type PairedHost } from "./paired-host.js";
import { extractRateLimitRetryAfterMs, isCallTimeout, isConfirmedHostApiHandleGoneError, isHostApiUnsupportedError, isPermanentHostApiMethodUnsupportedError } from "./terminal-errors.js";
import { failure, type Failure, type Output, type RunMeter, type Sent, type TerminalCommand, type TerminalDriver, type TerminalLimits } from "./terminal-run.js";
import type { HostApiBridge } from "./types.js";
import { computePollSleepMs, sleep, withCallTimeout } from "./wait.js";

/** Runs a command on another host through Orca's plugin interface, without starting a program here. */
const STEP_MS = 12_000, MIN_STEP_MS = 50, MIN_READ_MS = 1_000, MAX_LINES = 2_000, MAX_SENDS = 3, MAX_TIMEOUTS_IN_A_ROW = 2, MAX_LIMIT_MS = 60_000;
/** With less time than this left, a new terminal would not answer any more. */
const MIN_RECREATE_MS = 4_000;
/** The interface returns only the last lines of a terminal, so one with many lines is replaced before its output would be cut off. */
const MAX_KEPT_LINES = 1_800;

const withoutSendText = new WeakSet<HostApiBridge>();
/** Without it, each command needs a terminal of its own. */
export const canSendText = (hostApi: HostApiBridge): boolean => !withoutSendText.has(hostApi) && hasHostMethod(hostApi, "terminal.sendText");

export interface HostApiRoute { readonly host: PairedHost; readonly hostApi: HostApiBridge; readonly workspaceId: string; readonly isWindows: boolean; readonly startEpoch: number; readonly isReadOnly: boolean }

export class HostApiTerminalDriver implements TerminalDriver {
  readonly notOpened = "Plugin unloaded; cancelled opening remote terminal.";
  readonly closedAgain = "Plugin unloaded; closed remote terminal.";
  private readonly slot: TerminalSlot;
  private current: HostApiTerminal | null = null;

  constructor(private readonly route: HostApiRoute, private readonly command: TerminalCommand, private readonly limits: TerminalLimits, private readonly meter: RunMeter) {
    this.slot = command.statusToken ? route.host.status : route.host.sync;
  }

  unavailable(): Failure | null {
    const { hostApi } = this.route;
    return ["terminal.create", "terminal.read", "terminal.close"].every((method) => hasHostMethod(hostApi, method)) ? null : failure("Host API terminal methods unavailable", { fallback: true });
  }

  takeCached(): string | null {
    const { host, hostApi, workspaceId, isWindows } = this.route, open = this.slot.hostApi;
    if (!open) return null;
    if (!this.command.statusToken) host.keepSyncOpen();
    this.current = open;
    if (open.hostApi === hostApi && open.workspace === workspaceId && open.isWindows === isWindows && canSendText(hostApi)) return open.id;
    this.discard(open.id);
    return null;
  }

  send(id: string): Promise<Sent> { return this.sendText(id, true); }

  private async sendText(id: string, wasOpen: boolean): Promise<Sent> {
    const { hostApi, isReadOnly } = this.route, startedMs = Date.now();
    if (this.isLate()) return failure(`Host API terminal.sendText timed out on ${this.route.host.name}.`, { timedOut: true });
    try {
      const accepted = await this.trySend(id, wasOpen && this.command.statusToken ? this.command.statusToken : this.command.create);
      if (accepted === true) return "sent";
      this.giveUp(id);
      if (accepted === "late") return this.limited();
      return accepted === false || isReadOnly ? "retry" : failure("Host API terminal.sendText returned an unexpected state; aborted to avoid duplicating write operations.");
    } catch (err) {
      if (isConfirmedHostApiHandleGoneError(err) && wasOpen) {
        invalidateHostApiWorkspaceCache();
        this.slot.hostApi = null;
        return "retry";
      }
      this.giveUp(id);
      if (isConfirmedHostApiHandleGoneError(err)) return "retry";
      if (isPermanentHostApiMethodUnsupportedError(err)) {
        withoutSendText.add(hostApi);
        return "retry";
      }
      const timedOut = isCallTimeout(err) || isExecTimeoutError(err);
      if (wasOpen && isReadOnly && this.remainingMs() >= MIN_RECREATE_MS) return "retry";
      return failure(`Host API terminal.sendText failed: ${extractExecErrorDetail(err)}`, { fallback: !wasOpen && isReadOnly && !timedOut, timedOut });
    } finally { this.meter.stageMs += Date.now() - startedMs; }
  }

  /** True or false as Orca answers, null for another answer. "late" when Orca limits the calls for longer than there is time: a line sent later would run with nobody waiting for it. */
  private async trySend(terminalId: string, text: string): Promise<boolean | "late" | null> {
    const { host, hostApi, startEpoch } = this.route, deadline = Date.now() + this.stepMs();
    for (let attempt = 1; ; attempt += 1) {
      if (!await this.waitForLimit(deadline)) return "late";
      try {
        const reply = await withCallTimeout(callHost(hostApi, "terminal.sendText", { terminalId, text, enter: true }), deadline - Date.now(), "terminal.sendText"), accepted = reply?.accepted;
        return typeof accepted === "boolean" ? accepted : null;
      } catch (err) {
        const waitMs = extractRateLimitRetryAfterMs(err);
        if (waitMs !== null) host.limitedUntilMs = Date.now() + Math.min(waitMs, MAX_LIMIT_MS);
        if (waitMs === null || attempt >= MAX_SENDS || isOver(startEpoch)) throw err;
      }
    }
  }
  /** The limit counts for the host, so another terminal or another way to ask does not get around it. False when it ends too late. */
  private async waitForLimit(deadline: number): Promise<boolean> {
    const waitMs = this.route.host.limitedUntilMs - Date.now();
    if (waitMs <= 0) return true;
    if (waitMs >= deadline - Date.now()) return false;
    await sleep(waitMs);
    return Date.now() < deadline && !isOver(this.route.startEpoch);
  }
  private limited(): Failure { return failure("Host API terminal.sendText timed out while Orca limited the calls.", { timedOut: true }); }

  async create(): ReturnType<TerminalDriver["create"]> {
    const { command: { title, create: command }, route: { hostApi, startEpoch } } = this;
    if (canSendText(hostApi)) {
      const open = await this.open({ title });
      if (!open.ok) return open;
      if (isOver(startEpoch)) {
        this.discard(open.id);
        return failure(this.closedAgain);
      }
      const sent = await this.sendText(open.id, false);
      if (sent === "sent") return { ...open, canReuse: true };
      if (sent !== "retry") return sent;
    }
    const open = await this.open({ title, command });
    return open.ok ? { ...open, canReuse: false } : open;
  }

  private async open(params: { readonly title: string; readonly command?: string }): Promise<{ readonly ok: true; readonly id: string } | Failure> {
    const { host, hostApi, workspaceId, isWindows, isReadOnly } = this.route, startedMs = Date.now();
    if (this.isLate()) return failure(`Host API terminal.create timed out on ${host.name}.`, { timedOut: true });
    if (!await this.waitForLimit(Date.now() + this.stepMs())) return this.limited();
    const toTerminal = (reply: { readonly terminalId?: string } | null) => {
      const id = typeof reply?.terminalId === "string" ? reply.terminalId.trim() : "";
      return id ? hostApiTerminal(hostApi, id, workspaceId, isWindows) : null;
    };
    const creating = callHost(hostApi, "terminal.create", { workspaceId, ...params });
    try {
      this.current = await trackCreate((async () => {
        const terminal = toTerminal(await withCallTimeout(creating, this.stepMs(), "terminal.create"));
        if (terminal) markInUse(terminal);
        return terminal;
      })());
      if (this.current) return { ok: true, id: this.current.id };
      invalidateHostApiWorkspaceCache();
      return failure("Host API terminal.create did not return terminalId.", { fallback: isReadOnly });
    } catch (err) {
      const timedOut = isCallTimeout(err);
      if (timedOut) {
        void creating.then((late) => {
          const terminal = toTerminal(late);
          if (terminal) void closeTerminal(terminal);
        }, () => {});
      }
      invalidateHostApiWorkspaceCache();
      return failure(`Host API terminal.create failed: ${extractExecErrorDetail(err)}`, { fallback: isReadOnly || isHostApiUnsupportedError(err), timedOut });
    } finally { this.meter.stageMs += Date.now() - startedMs; }
  }

  async read(terminalId: string, canReuse: boolean): ReturnType<TerminalDriver["read"]> {
    const { hostApi, startEpoch, isReadOnly } = this.route, { timeoutMs, pollIntervalMs } = this.limits, startedMs = Date.now(), deadline = Math.min(startedMs + timeoutMs, startedMs + this.remainingMs());
    const pause = (attempt: number) => Math.max(0, Math.min(this.command.statusToken ? Math.min([40, 80, 120][attempt] ?? 200, pollIntervalMs) : computePollSleepMs(attempt, Date.now() - startedMs, pollIntervalMs), deadline - Date.now()));
    let last: Output = { ok: true, lines: [], truncated: false }, timeouts = 0, attempt = 0;
    for (;;) {
      if (isOver(startEpoch)) return failure("Plugin unloaded; remote read aborted.");
      const remainingMs = deadline - Date.now(), readAtMs = Date.now();
      if (remainingMs <= 0) return { ...last, timedOut: true, keepOpen: false };
      try {
        const reply = await withCallTimeout(callHost(hostApi, "terminal.read", { terminalId, maxLines: MAX_LINES }), Math.min(STEP_MS, Math.max(MIN_READ_MS, remainingMs)), "terminal.read");
        last = { ok: true, lines: Array.isArray(reply?.lines) ? reply.lines : [], truncated: Boolean(reply?.truncated) };
      } catch (err) {
        this.meter.addRead(Date.now() - readAtMs);
        const mayGoOn = Date.now() < deadline && !isOver(startEpoch), waitMs = extractRateLimitRetryAfterMs(err), timedOut = isCallTimeout(err) || isExecTimeoutError(err);
        if (waitMs !== null && mayGoOn) await sleep(Math.min(waitMs, Math.max(MIN_STEP_MS, deadline - Date.now())));
        else if (timedOut && mayGoOn && timeouts < MAX_TIMEOUTS_IN_A_ROW) {
          timeouts += 1;
          await sleep(pause(attempt++));
        } else return failure(`Host API terminal.read failed: ${extractExecErrorDetail(err)}`, { fallback: isReadOnly && this.meter.readPolls === 1 && isHostApiUnsupportedError(err), timedOut });
        continue;
      }
      timeouts = 0;
      this.meter.addRead(Date.now() - readAtMs);
      const isDone = this.command.isDone(last.lines);
      if (isDone) return { ...last, keepOpen: canReuse && !last.truncated && last.lines.length < MAX_KEPT_LINES && !isOver(startEpoch) };
      if (Date.now() >= deadline) return { ...last, timedOut: true, keepOpen: false };
      if (isOver(startEpoch)) return failure("Plugin unloaded; remote read aborted.");
      if (pollIntervalMs <= 0) return { ...last, keepOpen: false };
      await sleep(pause(attempt++));
    }
  }

  keep(id: string): void {
    releaseTerminal(id);
    this.slot.hostApi = this.current;
    if (!this.command.statusToken) this.route.host.keepSyncOpen();
  }

  discard(id: string): void {
    const isOpen = this.slot.hostApi?.id === id;
    if (isOpen) this.slot.hostApi = null;
    if (isOpen || isInUse(id)) void closeTerminal(this.current!);
  }
  /** Something is wrong with the terminal, and perhaps with the workspace it is in. */
  private giveUp(id: string): void {
    invalidateHostApiWorkspaceCache();
    this.discard(id);
  }
  private remainingMs(): number { return (this.limits.deadlineMs ?? Infinity) - Date.now(); }
  private isLate(): boolean { return this.remainingMs() <= 0; }
  private stepMs(): number { return Math.min(this.limits.createTimeoutMs ?? STEP_MS, Math.max(MIN_STEP_MS, this.remainingMs())); }
}
