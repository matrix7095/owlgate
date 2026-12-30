import type { OrcaWorkerApi } from "orca/worker";
import { normRepoPathKey } from "../../../kernel/path-key.js";
import { resolveLocalCliPath } from "../../../adapters/fs/cli-shim.js";
import { parseHostKey } from "../host-key.js";
import { m } from "../i18n/index.js";
import { PLUGIN_VERSION } from "../plugin-version.js";
import { repoPolicyPathOf } from "../policy/summary.js";
import type { RepoOptionView } from "../hosts/types.js";
import { isCliOutdated, type UpdateState } from "../updates/state.js";
import type { HostOptionView, ModelCatalogSummaryView, V1PanelSnapshot } from "../views/snapshot.js";
import type { DiagnosticsLog } from "../worker/diagnostics-log.js";
import type { HostDirectory } from "../worker/host-directory.js";
import type { PolicyCache } from "../worker/policy-cache.js";
import type { WorkerSession } from "../worker/session.js";
import type { SnapshotCache } from "../worker/snapshot-cache.js";

/** The policy of an owner repository, read a moment ago, is not replaced by the one that its worktree reported. */
const OWNER_POLICY_MS = 15_000;
type Health = Pick<V1PanelSnapshot, "dataStale" | "hostError" | "lastSuccessAt" | "refreshedAt">;
interface Parts {
  readonly orca: OrcaWorkerApi; readonly session: WorkerSession; readonly snapshots: SnapshotCache; readonly policies: PolicyCache; readonly directory: HostDirectory;
  readonly updates: UpdateState; readonly log: DiagnosticsLog; readonly now: () => number; readonly modelsOf: (hostId: string) => ModelCatalogSummaryView;
  /** Whether a change of this repository's policy is on its way. What a snapshot says about it can then be old. */
  readonly isPolicyWriting: (hostId: string, repoRoot: string, repos: readonly RepoOptionView[]) => boolean;
}

/** Completes a snapshot with what only the worker knows, remembers it, and shows it in the panel. */
export class SnapshotBoard {
  private readonly platforms = new Map<string, string>();
  private readonly listeners: Array<(snap: V1PanelSnapshot) => void> = [];
  constructor(private readonly parts: Parts) {}

  /** Called for each new state of the host in use. */
  onChange(listener: (snap: V1PanelSnapshot) => void): void { this.listeners.push(listener); }
  notify(snap: V1PanelSnapshot): void { if (snap.hostId === this.parts.session.activeHost) for (const listener of this.listeners) listener(snap); }

  /** Only the reader knows which live response is still current. */
  commitPairedStatus(raw: V1PanelSnapshot): V1PanelSnapshot {
    this.parts.updates.observePairedStatus(raw);
    return this.commit(raw);
  }

  /** Remembers a snapshot as the newest one of its host. */
  commit(raw: V1PanelSnapshot): V1PanelSnapshot {
    const snap = this.complete(raw);
    if (this.parts.snapshots.put(snap)) this.keepPolicies(snap);
    this.notify(snap);
    return this.withIssue(snap);
  }
  /** Completes a snapshot, but remembers nothing. */
  describe(raw: V1PanelSnapshot): V1PanelSnapshot { return this.withIssue(this.complete(raw)); }
  withIssue(snap: V1PanelSnapshot): V1PanelSnapshot {
    const { issue } = this.parts.directory;
    return issue ? { ...snap, hostDiscoveryIssue: issue } : snap;
  }

  post(snap: V1PanelSnapshot): void { this.parts.orca.panels.post("v1.snapshot.updated", snap); }
  /** Shows the known state again, because something around it changed, such as an update. */
  repost(hostId: string): V1PanelSnapshot | undefined {
    const { session, snapshots } = this.parts, known = snapshots.current(hostId), snap = known && this.describe(known);
    if (snap && !session.isDisposed && session.activeHost === hostId) this.post(snap);
    return snap;
  }

  private complete({ hostDiscoveryIssue: _old, ...snap }: V1PanelSnapshot): V1PanelSnapshot {
    const { policies, updates, modelsOf } = this.parts, { hostId, hosts, cliVersion, cliMissing, dataStale, hostError } = snap;
    policies.noteOverride(hostId, snap.repoRoot, snap.policy);
    return {
      ...snap, pluginVersion: PLUGIN_VERSION, repos: policies.markOverrides(hostId, snap.repos), ...updates.describe(snap),
      cliUpdateAvailable: isCliOutdated(cliVersion, cliMissing) || Boolean(!cliMissing && !dataStale && hostError && snap.cliUpdateAvailable),
      localCliPath: snap.localCliPath ?? (hostId === "local" ? resolveLocalCliPath() : null), connection: snap.connection ?? this.nameConnection(hostId),
      connectionStats: this.connectionStats(hostId, hosts, snap), modelCatalog: modelsOf(hostId),
    };
  }
  private nameConnection(hostId: string): string {
    const host = parseHostKey(hostId), lo = { locale: this.parts.session.locale };
    return host.kind === "paired" ? m.common_paired_env({ envName: host.envName }, lo) : m.common_local_cli({}, lo);
  }

  connectionStats(hostId: string, hosts: readonly HostOptionView[], snap?: Health): NonNullable<V1PanelSnapshot["connectionStats"]> {
    const { log, now } = this.parts, isLocal = hostId === "local", listed = hosts.find((host) => host.hostId === hostId)?.platform;
    if (listed) this.platforms.set(hostId, listed);
    const platform = listed ?? this.platforms.get(hostId) ?? (isLocal ? process.platform : null), timeOf = ({ lastSuccessAt, refreshedAt }: Health) => finiteOr(Date.parse(lastSuccessAt ?? refreshedAt), null);
    if (isLocal) return { lastRoundTripMs: null, medianRoundTripMs: null, lastOkAt: snap ? timeOf(snap) : now(), lastError: snap?.hostError ?? null, spawnsPerCall: null, platform };
    const stats = log.timings.snapshot(hostId, { platform, transport: "orca_subprocess" }), isHealthy = snap !== undefined && !snap.dataStale && !snap.hostError;
    return { ...stats, lastOkAt: stats.lastOkAt ?? (isHealthy ? timeOf(snap) : null), lastError: isHealthy ? null : stats.lastError ?? snap?.hostError ?? null };
  }

  private keepPolicies({ hostId, repoRoot, repos, policy, globalPolicy }: V1PanelSnapshot): void {
    const { policies, isPolicyWriting } = this.parts;
    policies.put(hostId, null, globalPolicy);
    if (repoRoot && !isPolicyWriting(hostId, repoRoot, repos)) {
      policies.put(hostId, repoRoot, policy);
      const key = normRepoPathKey(repoRoot), owner = repos.find(({ path, aliasPaths }) => normRepoPathKey(path) !== key && aliasPaths?.some((alias) => normRepoPathKey(alias) === key));
      // A worktree shares the policy of its repository, unless it has a file of its own.
      if (owner && policy.source !== "error" && !isPolicyWriting(hostId, owner.path, repos) && !policies.fresh(hostId, owner.path, OWNER_POLICY_MS)) {
        const layer = repoPolicyPathOf(policy), isShared = layer ? normRepoPathKey(layer) === normRepoPathKey(`${owner.path.replace(/[\\/]+$/, "")}/.owlgate/policy.yaml`) : owner.hasOverride !== true;
        if (isShared) policies.put(hostId, owner.path, policy);
      }
    }
    policies.save();
  }
}
/** Marks a state that the host has just confirmed. */
export function confirmedAt(ms: number): Pick<V1PanelSnapshot, "refreshedAt" | "lastSuccessAt" | "dataStale" | "hostError"> {
  const at = new Date(ms).toISOString();
  return { refreshedAt: at, lastSuccessAt: at, dataStale: false, hostError: null };
}
const finiteOr = <T>(value: number, other: T): number | T => (Number.isFinite(value) ? value : other);
