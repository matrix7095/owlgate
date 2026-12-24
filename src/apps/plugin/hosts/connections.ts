import { clearStatusForwards } from "../../../adapters/host-status/client.js";
import { forgetHostList } from "./discovery.js";
import { endEpoch, pendingCloses, waitForCreates } from "./lifetime.js";
import { takeInUse, takeSlot } from "./open-terminals.js";
import { allHosts, invalidateHostApiWorkspaceCache, pairedHost } from "./paired-host.js";
import type { EnvCommandPriority } from "./types.js";
import { withCallTimeout } from "./wait.js";

/** Ends or forgets what is known about every host at once. */

/** Closes every terminal and stops the work that uses them. With `deactivate`, nothing new starts until the plugin is active again. */
export async function clearSyncTerminals({ close = true, deactivate = false, timeoutMs = deactivate ? 1_800 : 6_000 }: { readonly close?: boolean; readonly deactivate?: boolean; readonly timeoutMs?: number } = {}): Promise<void> {
  const deadline = Date.now() + timeoutMs, remaining = () => Math.max(50, deadline - Date.now()), hosts = allHosts();
  endEpoch(deactivate);
  clearStatusForwards();
  hosts.forEach((host) => host.endEpoch());
  // Unloading leaves half of the time for the closes.
  await waitForCreates(deactivate ? Math.min(Math.max(50, Math.floor(timeoutMs / 2)), remaining()) : remaining());
  const open = new Map([...takeInUse(), ...hosts.flatMap((host) => [...takeSlot(host.sync), ...takeSlot(host.status)])].map((terminal) => [terminal.id, terminal]));
  for (const host of hosts) [host.sessionSupport, host.sweptEpoch] = [null, null];
  if (!close) return;
  const budget = remaining();
  await withCallTimeout(Promise.all([...[...open.values()].map((terminal) => terminal.close(budget).catch(() => {})), ...pendingCloses()]), budget, "closing terminals").catch(() => {});
}

export function closeSyncTerminalForEnv(envName: string): void { pairedHost(envName).closeTerminals(); }

/** Forgets every list, for a new start. */
export function clearOrcaEnvCaches(): void {
  forgetHostList();
  invalidateHostApiWorkspaceCache();
  for (const host of allHosts()) {
    host.forgetWorkspace();
    host.isStale = false;
    host.reads.clear();
  }
}
/** Has the lists of one host, or of all, read again when they are next needed. Until then the old ones are still good to open a terminal. */
export function invalidatePairedEnvRepos(envName?: string): void {
  invalidateHostApiWorkspaceCache();
  for (const host of envName ? [pairedHost(envName)] : allHosts().filter(({ workspace, projects }) => workspace ?? projects)) host.isStale = true;
}

export const enqueueEnvCommand = <T>(envName: string, work: () => Promise<T>, priority: EnvCommandPriority = "high", { isReadOnly = false }: { readonly isReadOnly?: boolean } = {}): Promise<T> =>
  pairedHost(envName).enqueue(work, priority, isReadOnly);
