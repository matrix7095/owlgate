import { isValidDelegationRouteState, parseClockMinutes, parseDurationMs } from "../../../kernel/delegation.js";
import { isWorktreeBadgeStyle, type WorktreeBadgeConfig, type WorktreeBadgeStyle } from "../../../kernel/worktree-badge.js";
import { hostKeyLabel } from "../host-key.js";
import type { DecisionAction, Done, HostClient, LeaseTerms } from "../hosts/client.js";
import { m, type SupportedLocale } from "../i18n/index.js";
import { PLUGIN_VERSION } from "../plugin-version.js";
import { confirmedAt, type SnapshotBoard } from "../snapshots/board.js";
import type { SnapshotReader } from "../snapshots/reader.js";
import type { V1ActionResult, V1DelegationLeaseActionResult } from "../views/replies.js";
import type { V1PanelSnapshot } from "../views/snapshot.js";
import type { HostClients } from "./host-clients.js";
import type { HostDirectory } from "./host-directory.js";
import { LatestWins } from "./latest-wins.js";
import type { WorkerSession } from "./session.js";
import type { SnapshotCache } from "./snapshot-cache.js";

export interface HostRequest { readonly hostId?: string; readonly repoRoot?: string | null; readonly locale?: SupportedLocale }
type Switches = Partial<Pick<V1PanelSnapshot, "presence" | "paused" | "worktreeBadge">>;
interface Parts { readonly session: WorkerSession; readonly directory: HostDirectory; readonly snapshots: SnapshotCache; readonly board: SnapshotBoard; readonly reader: SnapshotReader; readonly clients: HostClients; readonly now: () => number }

/** The switches of a host: the pause, the icons, and who decides while the owner is away. */
export class Presence {
  private readonly pauses = new Map<string, LatestWins<boolean, V1ActionResult>>();
  private readonly badges = new Map<string, LatestWins<WorktreeBadgeConfig, V1ActionResult>>();
  constructor(private readonly parts: Parts) {}

  setPaused({ paused, ...request }: HostRequest & { readonly paused: boolean }): Promise<V1ActionResult> {
    const { hostId, lo } = this.about(request), lane = laneOf(this.pauses, hostId, (a: boolean, b) => a === b);
    return lane.set(paused, (value) => this.flip(hostId, request, { paused: value }, (client) => client.setPaused(value), value ? m.worker_pause_on({}, lo) : m.worker_pause_off({}, lo), m.notice_pause_failed({}, lo)));
  }
  setBadge({ enabled, style, ...request }: HostRequest & { readonly enabled?: boolean; readonly style?: WorktreeBadgeStyle }): Promise<V1ActionResult> {
    const { hostId, lo } = this.about(request), now = this.parts.snapshots.current(hostId)?.worktreeBadge ?? { enabled: true, style: "emoji" }, lane = laneOf(this.badges, hostId, (a: WorktreeBadgeConfig, b) => a.enabled === b.enabled && a.style === b.style);
    const next: WorktreeBadgeConfig = { enabled: typeof enabled === "boolean" ? enabled : now.enabled, style: isWorktreeBadgeStyle(style) ? style : now.style }, isStyleOnly = style !== undefined && enabled === undefined;
    return lane.set(next, (value) => this.flip(hostId, request, { worktreeBadge: value }, (client) => client.setBadge(value), isStyleOnly ? m.notice_badge_style_updated({}, lo) : value.enabled ? m.notice_badge_enabled({}, lo) : m.notice_badge_disabled({}, lo), m.notice_badge_failed({}, lo)));
  }
  private async flip(hostId: string, { repoRoot, locale }: HostRequest, switches: Switches, write: (client: HostClient) => Promise<Done>, message: string, failure: string): Promise<V1ActionResult> {
    const { clients, snapshots, board, now } = this.parts, client = await clients.for(hostId, locale), { ok, error } = await write(client);
    if (!ok) return { ok, error: error ?? failure };
    if (!client.isRemote) return withSnapshot({ ok, message }, await this.reread(hostId, repoRoot, () => switches));
    const known = snapshots.current(hostId);
    if (!known || known.cliMissing) return { ok, message };
    const confirmed = confirmedAt(now()), snapshot = board.commit({ ...known, ...switches, ...confirmed });
    snapshots.updateRepos(hostId, switches, confirmed.refreshedAt);
    board.post(snapshot);
    return { ok, message, snapshot };
  }

  async grant({ scopeType: scope, forDuration, untilClock, ...request }: HostRequest & Partial<LeaseTerms>): Promise<V1DelegationLeaseActionResult> {
    const { hostId, locale, lo } = this.about(request), { repoRoot } = request;
    if ((scope !== "repo" && scope !== "global") || "maxDecisions" in request ||
        (forDuration != null && (untilClock != null || typeof forDuration !== "string" || parseDurationMs(forDuration) === null)) ||
        (untilClock != null && (typeof untilClock !== "string" || parseClockMinutes(untilClock) === null))) {
      return { ok: false, error: m.delegation_grant_failed({}, lo) };
    }
    const client = await this.parts.clients.for(hostId, locale), refusal = client.isRemote ? await this.refuseLease(hostId) : null;
    if (refusal) return { ok: false, error: refusal };
    const { ok, lease, error } = await client.grantLease({ scopeType: scope, repoRoot: repoRoot ?? null, forDuration: forDuration ?? null, untilClock: untilClock ?? null });
    if (!ok || !lease) return { ok: false, error: error ?? m.worker_lease_remote_failed({}, lo) };
    return withSnapshot({ ok, lease, message: m.delegation_granted({}, lo) }, await this.reread(hostId, repoRoot, ({ presence }) => ({ presence })));
  }
  /** Only a live status in the matching format authorizes a remote grant. */
  private async refuseLease(hostId: string): Promise<string | null> {
    const { snapshots, reader, directory } = this.parts, good = snapshots.good(hostId), live = good?.liveAt !== undefined && snapshots.last(hostId) === good.snap ? good.snap : null;
    if (live && knowsLeases(live)) return null;
    const fresh = await reader.read({ hostId, force: true, isProbe: true }).catch(() => null);
    if (fresh && knowsLeases(fresh)) return null;
    const version = fresh?.cliVersion ?? live?.cliVersion, label = directory.find(hostId)?.label ?? hostKeyLabel(hostId);
    return fresh?.hostError ?? `Remote host ${label} CLI is outdated${version ? ` (v${version})` : ""} and does not support time-only delegation; upgrade remote owlgate CLI to v${PLUGIN_VERSION}.`;
  }

  async revoke({ repoOnly = false, ...request }: HostRequest & { readonly repoOnly?: boolean }): Promise<V1ActionResult> {
    const { hostId, locale, lo } = this.about(request), repoRoot = request.repoRoot ?? null;
    if (repoOnly && !repoRoot) return { ok: false, error: "Repo scope requires an active repository." };
    const { ok, error } = await (await this.parts.clients.for(hostId, locale)).revokeLease({ repoRoot, repoOnly });
    if (!ok) return { ok, error: error ?? m.delegation_revoke_failed({}, lo) };
    const snapshot = await this.reread(hostId, request.repoRoot, ({ presence }) => ({ presence })), { presence, route } = snapshot?.delegation ?? {};
    return withSnapshot(presence === "resting" && route ? { ok: false, error: m.delegation_still_resting({ route }, lo) } : { ok, message: m.delegation_revoked({}, lo) }, snapshot);
  }

  async review({ caseId, action, ...request }: HostRequest & { readonly caseId: string; readonly action: DecisionAction }): Promise<V1ActionResult> {
    const { hostId, locale, lo } = this.about(request);
    if (!caseId?.trim()) return { ok: false, error: m.worker_decision_missing_id({}, lo) };
    const outcome = await (await this.parts.clients.for(hostId, locale)).reviewDecision(caseId, action === "rollback" ? action : "accept"), snapshot = await this.reread(hostId, request.repoRoot);
    return withSnapshot(outcome.ok ? outcome : { ...outcome, error: outcome.error ?? m.delegation_review_failed({}, lo) }, snapshot);
  }

  private about(request: HostRequest) {
    const { session } = this.parts, locale = session.localeOf(request);
    return { hostId: session.hostOf(request.hostId), locale, lo: { locale } };
  }
  /** The change is done, so a state that cannot be read now is no failure. */
  private async reread(hostId: string, repoRoot: string | null | undefined, switchesOf?: (snap: V1PanelSnapshot) => Switches): Promise<V1PanelSnapshot | undefined> {
    const { reader, snapshots, board } = this.parts, snap = await reader.read({ hostId, repoRoot, force: true }).catch(() => undefined);
    if (!snap) return undefined;
    if (switchesOf) snapshots.updateRepos(hostId, switchesOf(snap), snap.refreshedAt);
    board.post(snap);
    return snap;
  }
}

function laneOf<T>(lanes: Map<string, LatestWins<T, V1ActionResult>>, hostId: string, isSame: (a: T, b: T) => boolean): LatestWins<T, V1ActionResult> {
  const lane = lanes.get(hostId) ?? new LatestWins<T, V1ActionResult>(isSame);
  lanes.set(hostId, lane);
  return lane;
}
const withSnapshot = <R extends object>(reply: R, snapshot: V1PanelSnapshot | undefined): R & { readonly snapshot?: V1PanelSnapshot } => (snapshot ? { ...reply, snapshot } : reply);
const knowsLeases = ({ cliMissing, dataStale, hostError, cliVersion, supportsTimedGrant, delegation: d }: V1PanelSnapshot): boolean => !cliMissing && !dataStale && !hostError && Boolean(cliVersion && supportsTimedGrant && d && isValidDelegationRouteState(d.presence, d.route, Boolean(d.activeLease)));
