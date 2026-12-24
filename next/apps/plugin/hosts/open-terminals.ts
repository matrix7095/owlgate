import type { RunOrcaJson } from "../../../adapters/orca-cli/async.js";
import { callHost } from "../host-rpc.js";
import { trackClose } from "./lifetime.js";
import type { HostApiBridge } from "./types.js";
import { withCallTimeout } from "./wait.js";

/** Terminals that OwlGate has opened on other hosts. The owner sees them as tabs, so each one must be closed by somebody. */
export const CLOSE_TIMEOUT_MS = 6_000;

interface OpenTerminal { readonly id: string; readonly workspace: string; readonly isWindows: boolean; readonly close: (timeoutMs: number) => Promise<unknown> }
/** Opened through the `orca` command. `cursor` is how far it has been read, null when that is not known. */
export interface CliTerminal extends OpenTerminal { cursor: number | null }
/** Opened through Orca's plugin interface. */
export interface HostApiTerminal extends OpenTerminal { readonly hostApi: HostApiBridge }

/** One terminal per way, kept open for the next command. */
export interface TerminalSlot { cli: CliTerminal | null; hostApi: HostApiTerminal | null }
export const newSlot = (): TerminalSlot => ({ cli: null, hostApi: null });

/** Terminals in which a command runs right now. No slot holds them yet. */
const inUse = new Map<string, OpenTerminal>();
export const isInUse = (id: string): boolean => inUse.has(id);
export function markInUse(terminal: OpenTerminal): void { inUse.set(terminal.id, terminal); }
export const releaseTerminal = (id: string): boolean => inUse.delete(id);

export const terminalArgs = (operation: string, envName: string, id: string, ...more: readonly string[]): string[] => ["terminal", operation, "--environment", envName, "--terminal", id, ...more];
export const cliTerminal = (envName: string, id: string, workspace: string, isWindows: boolean, orcaBin: string, runJson: RunOrcaJson): CliTerminal =>
  ({ id, workspace, isWindows, cursor: null, close: (timeoutMs) => runJson(orcaBin, terminalArgs("close", envName, id), timeoutMs) });
export const hostApiTerminal = (hostApi: HostApiBridge, id: string, workspace: string, isWindows: boolean): HostApiTerminal =>
  ({ id, workspace, isWindows, hostApi, close: (timeoutMs) => withCallTimeout(callHost(hostApi, "terminal.close", { terminalId: id }), timeoutMs, "terminal.close") });

export function closeTerminal(terminal: OpenTerminal): Promise<void> {
  inUse.delete(terminal.id);
  return trackClose(terminal.close(CLOSE_TIMEOUT_MS));
}
export function closeSlot(slot: TerminalSlot): void {
  const open = takeSlot(slot);
  open.forEach(closeTerminal);
}
/** Empties the slot and returns what was in it. */
export function takeSlot(slot: TerminalSlot): readonly OpenTerminal[] {
  const open = [slot.cli, slot.hostApi].filter((terminal) => terminal !== null);
  [slot.cli, slot.hostApi] = [null, null];
  return open;
}
export function takeInUse(): readonly OpenTerminal[] {
  const open = [...inUse.values()];
  inUse.clear();
  return open;
}
