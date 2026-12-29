import { DEFAULT_WORKTREE_BADGE_CONFIG, type WorktreeBadgeConfig } from "../../../../kernel/worktree-badge.js";
import type { PolicySavePatch, PolicySummaryView } from "../../views/policy.js";
import type { V1ActionResult } from "../../views/replies.js";
import type { V1PanelSnapshot } from "../../views/snapshot.js";
import { type DraftState, GLOBAL_SCOPE } from "../policy/draft.js";
import { scopedCacheKey } from "./caches.js";

/** Changes that the panel already shows, although the host has not confirmed them. */

interface Choice<T> { newest: number; confirmed: number; /** What to show again when the change fails. */ before?: { readonly value: T }; shown?: { readonly value: T } }
/** A switch that each host has. The owner can flip it again before the host answers. */
export class HostSwitch<T> {
  private readonly hosts = new Map<string, Choice<T>>();
  constructor(readonly readFrom: (snap: V1PanelSnapshot) => T, readonly writeTo: (snap: V1PanelSnapshot, value: T) => V1PanelSnapshot) {}
  /** Starts a change and returns its number. */
  choose(hostId: string, value: T, snap: V1PanelSnapshot | null): number {
    const choice = this.hosts.get(hostId) ?? { newest: 0, confirmed: 0 };
    this.hosts.set(hostId, choice);
    if (!choice.before && snap) choice.before = { value: this.readFrom(snap) };
    choice.shown = { value };
    return ++choice.newest;
  }
  isNewest(hostId: string, id: number): boolean { return this.hosts.get(hostId)?.newest === id; }
  /** An older change was saved while a newer one runs. If the newer one fails, this is what the host has. */
  confirmOlder(hostId: string, id: number, value: T): void {
    const choice = this.hosts.get(hostId);
    if (!choice?.shown || id <= choice.confirmed) return;
    choice.confirmed = id;
    choice.before = { value };
  }
  /** The newest change was answered. Returns what the panel showed before it. */
  settle(hostId: string, id: number, wasSaved: boolean): { readonly value: T } | undefined {
    const choice = this.hosts.get(hostId), before = choice?.before;
    if (!choice) return undefined;
    delete choice.before;
    delete choice.shown;
    if (wasSaved) choice.confirmed = Math.max(choice.confirmed, id);
    return before;
  }
  /** Puts the choice of the owner into a snapshot that the host made before it knew the choice. */
  keepChoice(hostId: string, snap: V1PanelSnapshot, isLive = true): V1PanelSnapshot {
    const choice = this.hosts.get(hostId);
    if (!choice?.shown) return snap;
    if (isLive) choice.before = { value: this.readFrom(snap) };
    return this.writeTo(snap, choice.shown.value);
  }
}
export const badgeOf = (snap: Pick<V1PanelSnapshot, "worktreeBadge"> | null): WorktreeBadgeConfig => snap?.worktreeBadge ?? DEFAULT_WORKTREE_BADGE_CONFIG;
export const pauseSwitch = new HostSwitch<boolean>(({ paused }) => paused, (snap, paused) => ({ ...snap, paused }));
export const badgeSwitch = new HostSwitch<WorktreeBadgeConfig>(badgeOf, (snap, worktreeBadge) => ({ ...snap, worktreeBadge }));
export const autoUpdateSwitch = new HostSwitch<boolean>(({ cliAutoUpdate }) => cliAutoUpdate?.enabled ?? true, (snap, enabled) => ({ ...snap, cliAutoUpdate: { ...snap.cliAutoUpdate, enabled } }));

export interface PolicySave { readonly patch: PolicySavePatch; readonly okText: string; /** Null while the host has not answered. */ answer: V1ActionResult | null }
/** The writes to one policy file. They can overlap, and are judged together when all are answered. */
export interface Lane { failed?: { draft: DraftState; text: string }; running: number; saves: PolicySave[]; before: PolicySummaryView | null; shown: PolicySummaryView | null }
const lanes = new Map<string, Lane>();
export function laneOf(hostId: string, scopeKey: string): Lane {
  const key = scopedCacheKey(hostId, scopeKey), lane = lanes.get(key) ?? { running: 0, saves: [], before: null, shown: null };
  lanes.set(key, lane);
  return lane;
}
export function takeFailedDraft(hostId: string, scopeKey: string): Lane["failed"] {
  const lane = lanes.get(scopedCacheKey(hostId, scopeKey)), failed = lane?.failed;
  if (lane) delete lane.failed;
  return failed;
}
export const isSaving = (hostId: string, scopeKey: string): boolean => (lanes.get(scopedCacheKey(hostId, scopeKey))?.running ?? 0) > 0;
export const policyBeingSaved = (hostId: string, scopeKey: string): PolicySummaryView | null => lanes.get(scopedCacheKey(hostId, scopeKey))?.shown ?? null;
/** After a change of the global policy, what the snapshot says about a project is too old. */
export const outdatedRepoPolicies = new Set<string>();
export const isGlobalSaving = (hostId: string): boolean => isSaving(hostId, GLOBAL_SCOPE);
