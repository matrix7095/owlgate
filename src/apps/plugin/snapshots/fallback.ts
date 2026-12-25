import { PLUGIN_VERSION } from "../plugin-version.js";
import { emptyPolicySummary } from "../policy/summary.js";
import { isCliOutdated } from "../updates/state.js";
import type { PolicySummaryView } from "../views/policy.js";
import type { V1PanelSnapshot } from "../views/snapshot.js";

/** What the panel shows while a host does not answer, and how long the worker waits before it asks that host again. */
const FIRST_WAIT_MS = 10_000, MAX_WAIT_MS = 300_000;
export interface Backoff { readonly failures: number; readonly retryAtMs: number; readonly error: string; /** The host answers, but its CLI is too old. */ readonly isOutdated: boolean }

export class BackoffTable {
  private readonly byHost = new Map<string, Backoff>();
  constructor(private readonly now: () => number) {}
  fail(hostId: string, error: string, isOutdated: boolean): void {
    const failures = (this.byHost.get(hostId)?.failures ?? 0) + 1;
    this.byHost.set(hostId, { failures, retryAtMs: this.now() + Math.min(MAX_WAIT_MS, FIRST_WAIT_MS * 2 ** (failures - 1)), error, isOutdated });
  }
  clear(hostId: string): void { this.byHost.delete(hostId); }
  /** Undefined when the host may be asked. */
  active(hostId: string): Backoff | undefined { return this.waitMs(hostId) > 0 ? this.byHost.get(hostId) : undefined; }
  waitMs(hostId: string): number { return Math.max(0, (this.byHost.get(hostId)?.retryAtMs ?? 0) - this.now()); }
}

/** The state of a host with another repository. The rest of the state belongs to the host, so it stays. */
export const withRepo = (base: V1PanelSnapshot, repoRoot: string, policy: PolicySummaryView | undefined): V1PanelSnapshot =>
  ({ ...base, repoRoot, overlay: true, ...(policy ? { policy } : { policy: emptyPolicySummary("default", ""), policyPlaceholder: true }) });

/** `policy` is the last known one of the repository that is shown. */
export function keepGood(failed: V1PanelSnapshot, good: V1PanelSnapshot, repoRoot: string | null, policy: PolicySummaryView | undefined, error: string): V1PanelSnapshot {
  const { hosts, cliMissing } = failed, cliVersion = failed.cliVersion ?? good.cliVersion;
  return {
    ...good, pluginVersion: PLUGIN_VERSION, repoRoot: repoRoot ?? good.repoRoot, policy: policy ?? failed.policy, hosts, cliVersion, cliMissing, cliUpdateAvailable: isCliOutdated(cliVersion, cliMissing),
    hostError: error, dataStale: true, lastSuccessAt: good.lastSuccessAt ?? good.refreshedAt,
  };
}

interface Known { readonly good: V1PanelSnapshot | undefined; readonly last: V1PanelSnapshot | undefined }
export function showWaiting({ good, last }: Known, { error, isOutdated }: Backoff, repoRoot: string | null, policy: PolicySummaryView | undefined): V1PanelSnapshot | null {
  const base = good ?? last;
  if (!base) return null;
  const isReached = isOutdated && Boolean(last?.cliUpdateAvailable), cliVersion = (isReached ? last?.cliVersion : null) || base.cliVersion;
  return {
    ...base, pluginVersion: PLUGIN_VERSION, repoRoot: repoRoot ?? base.repoRoot, policy: policy ?? emptyPolicySummary("error", "", error), cliVersion, cliUpdateAvailable: isCliOutdated(cliVersion, base.cliMissing),
    hosts: base.hosts.map((host) => (host.hostId === base.hostId ? { ...host, reachable: isReached, stale: !isReached, errorMessage: error } : host)),
    hostError: error, dataStale: true, lastSuccessAt: base.lastSuccessAt ?? (good ? good.refreshedAt : null),
  };
}
