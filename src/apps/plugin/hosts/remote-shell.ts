import type { RunOrcaJson } from "../../../adapters/orca-cli/async.js";
import { CliTerminalDriver } from "./cli-terminal.js";
import { canSendText, HostApiTerminalDriver } from "./host-api-terminal.js";
import type { TerminalSlot } from "./open-terminals.js";
import type { PairedHost, PersistedEnvWorktree } from "./paired-host.js";
import { wrapWindowsHostApiCommand } from "./scripts/index.js";
import { RunMeter, runInTerminal, type TerminalCommand, type TerminalLimits, type TerminalResult } from "./terminal-run.js";
import type { HostApiBridge } from "./types.js";

/** Runs commands in one workspace of another host. There are two ways to get there, and callers need not know which one it is. */
export interface RemoteShell {
  readonly via: "host_api" | "orca_subprocess";
  readonly host: PairedHost;
  readonly isWindows: boolean;
  /** Differs for each workspace and each way to get there. */
  readonly place: string;
  /** False when each command needs a terminal of its own. */
  readonly canReuse: boolean;
  isOpen(slot: TerminalSlot): boolean;
  /** Null when the command is too long for this way. */
  run(command: TerminalCommand, limits: TerminalLimits): Promise<TerminalResult | null>;
}

export interface CliShellOptions { readonly orcaBin: string; readonly runJson: RunOrcaJson; readonly startEpoch: number; readonly reuse?: boolean; readonly sweepOrphans?: boolean | undefined }
export function cliShell(host: PairedHost, workspace: PersistedEnvWorktree, { orcaBin, runJson, startEpoch, reuse = true, sweepOrphans = true }: CliShellOptions): RemoteShell {
  const { isWindows, selector, stamp } = workspace;
  return {
    via: "orca_subprocess", host, isWindows, place: JSON.stringify(["cli", selector, stamp]), canReuse: reuse, isOpen: ({ cli }) => cli !== null,
    run(command, limits) {
      const meter = new RunMeter();
      return runInTerminal(startEpoch, new CliTerminalDriver({ orcaBin, runJson, host, workspace, startEpoch, reuse, sweepOrphans }, command, limits, meter), meter);
    },
  };
}

export interface HostApiShellOptions { readonly startEpoch: number; readonly isReadOnly: boolean }
export function hostApiShell(host: PairedHost, hostApi: HostApiBridge, { workspaceId, isWindows }: { readonly workspaceId: string; readonly isWindows: boolean }, { startEpoch, isReadOnly }: HostApiShellOptions): RemoteShell {
  return {
    via: "host_api", host, isWindows, place: JSON.stringify(["host", workspaceId]), get canReuse() { return canSendText(hostApi); }, isOpen: (slot) => slot.hostApi !== null,
    async run(command, limits) {
      const create = isWindows ? wrapWindowsHostApiCommand(command.create) : command.create, meter = new RunMeter();
      return create === null ? null : runInTerminal(startEpoch, new HostApiTerminalDriver({ host, hostApi, workspaceId, isWindows, startEpoch, isReadOnly }, { ...command, create }, limits, meter), meter);
    },
  };
}
