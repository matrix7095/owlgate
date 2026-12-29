import { plugin, read, set } from "orca";
import { m } from "../../i18n/index.js";
import type { V1ModelsListResponse, V1WorkspaceHostResponse } from "../../views/replies.js";
import type { V1PanelSnapshot } from "../../views/snapshot.js";
import { GLOBAL_SCOPE } from "../policy/draft.js";
import {
  activeWorktreeAtom, attentionFilterAtom, CLOSED_PICKER, conflictAtom, customTimezoneAtom, draftAtom, expandedStepAtom, fetchErrorAtom, followStateAtom, followWorkspaceAtom, IDLE_SCRIPT_TEST, leaseDrawerAtom, liveSnapshotAtom, loadingAtom, noticeAtom, overlaySnapshotAtom,
  pendingHostAtom, pendingScopeAtom, pickerAtom, refreshingAtom, returnScopeAtom, savesInFlightAtom, scopedLoadingAtom, scopedPolicyAtom, scriptTestAtom, selectedRepoAtom, selectedWorktreeAtom, settingsScopeAtom, snapshotAtom, staleSnapshotAtom,
} from "../state/atoms.js";
import { findPolicy, snapshotCache } from "../state/caches.js";
import { curHost, curLocale, curScope, curSettingsTab, isFresh, isGoodSnap, isHostSnap, isInSettings, selectHost, shownSnapshot, snapshotTime } from "../state/reads.js";
import { sequences } from "../state/sequences.js";
import { alias, traceSwitch } from "../state/trace.js";
import { applySnapshot, snapshotForRepo } from "./apply-snapshot.js";
import { dropDraft } from "./draft.js";
import { syncEmptyPreview } from "./empty-preview.js";
import { readAfterMove, readSoon } from "./follow-read.js";
import { followRead, refreshSnapshot, resetRemoteRefresh, showLoadingSoon, tellActiveHost } from "./refresh.js";
import { closeReviewDrawer } from "./review-drawer.js";
import { moveOnHost } from "./same-host.js";
import { showKnownPolicy } from "./scoped-policy.js";
import { loadDiagnostics, loadGuidance, loadSettingsData, showCachedCatalog, showKnownData } from "./settings-data.js";
import { leaveNavigation, pathOf, setActiveWorktree, type WorktreeInfo } from "./worktree.js";

/** Shows another host. It shows what is known at once, and then reads the host. */

/** How long to wait for what the worker has kept. */
const CACHE_LOOKUP_MS = 800;
export const askWorker = <T>(method: "v1.snapshot" | "v1.models.list", request: { readonly hostId: string; readonly repoRoot?: string }): Promise<T | null> => plugin.request<T | null>(method, { ...request, cachedOnly: true }, { timeoutMs: CACHE_LOOKUP_MS }).catch(() => null);
export const askWorkspace = (): Promise<V1WorkspaceHostResponse | null> => plugin.request<V1WorkspaceHostResponse | null>("v1.workspaceHost", {}, { timeoutMs: 5_000 }).catch(() => null);

/** Nothing of the old host may stay on the panel. */
function clearView(hostId: string, repoRoot: string | null, scopeKey: string): void {
  set(pendingHostAtom, null);
  set(returnScopeAtom, null);
  set(attentionFilterAtom, null);
  selectHost(hostId);
  set(overlaySnapshotAtom, null);
  set(selectedRepoAtom, repoRoot ?? "");
  resetRemoteRefresh();
  tellActiveHost(hostId, repoRoot, read(followWorkspaceAtom));
  set(settingsScopeAtom, scopeKey);
  set(pendingScopeAtom, null);
  set(scopedLoadingAtom, scopeKey !== GLOBAL_SCOPE);
  set(scopedPolicyAtom, null);
  set(noticeAtom, null);
  set(conflictAtom, null);
  set(fetchErrorAtom, null);
  dropDraft();
  set(pickerAtom, CLOSED_PICKER);
  set(expandedStepAtom, null);
  set(selectedWorktreeAtom, null);
  set(leaseDrawerAtom, { ...read(leaseDrawerAtom), isOpen: false });
  set(scriptTestAtom, IDLE_SCRIPT_TEST);
  set(customTimezoneAtom, false);
  syncEmptyPreview();
}

/** One change to another host. */
class HostChange {
  private readonly hostSeq = sequences.host.next();
  private readonly snapshotId = sequences.snapshot.next();
  private readonly startedAt = Date.now();
  private readonly inSettings = isInSettings();
  private readonly tab = curSettingsTab();
  private readonly scopeKey: string;
  private readonly cached;
  constructor(private readonly hostId: string, private readonly repoRoot: string | null, private readonly isAuto: boolean) {
    this.scopeKey = isAuto && this.inSettings && repoRoot && curScope() !== GLOBAL_SCOPE && !read(draftAtom).dirty ? repoRoot : GLOBAL_SCOPE;
    this.cached = snapshotCache.get(hostId);
  }

  async run(): Promise<void> {
    const { hostId, repoRoot, hostSeq, cached } = this;
    clearView(hostId, repoRoot, this.scopeKey);
    const { hasModels, hasDiagnostics } = showKnownData(hostId, true), warm = cached && isGoodSnap(cached.snapshot) ? cached.snapshot : null, isWarmFresh = Boolean(warm && !warm.persistPruned && isFresh(cached?.liveAtMs));
    traceSwitch(hostId, `cache #${hostSeq} source=panel hit=${Boolean(cached)} ageMs=${cached?.liveAtMs ? Date.now() - cached.liveAtMs : "-"}`);
    if (warm) {
      if (this.showWarm(warm, isWarmFresh)) return;
    } else {
      set(staleSnapshotAtom, true);
      set(liveSnapshotAtom, false);
    }
    set(refreshingAtom, true);
    if (this.isAuto) followRead.pending = { hostId, hostSeq, repoRoot, isSilent: warm !== null, awaitsCache: true };
    const kept = await this.askWorker(!isWarmFresh, this.inSettings && this.tab === "review" && !hasModels);
    if (!kept) return;
    showCachedCatalog(hostId, kept.models);
    const shown = isWarmFresh ? "nothing" : this.showKept(kept.snap, warm);
    if (shown === "fresh") return;
    if (this.inSettings && this.tab === "system") {
      if (!hasDiagnostics) void loadDiagnostics();
      void loadGuidance();
    }
    const { pending } = followRead, next = { hostId, hostSeq, repoRoot: this.isAuto && pending?.hostId === hostId && pending.hostSeq === hostSeq ? pending.repoRoot : repoRoot, isSilent: warm !== null || shown === "old" };
    if (this.isAuto) readSoon(next);
    else await readAfterMove(next);
  }

  private showWarm(warm: V1PanelSnapshot, isWarmFresh: boolean): boolean {
    const shown = snapshotForRepo(this.hostId, warm, this.repoRoot), isEnough = isWarmFresh && !shown.overlay && this.hasPolicy(warm);
    applySnapshot(shown, { cache: "panel", isStale: !isWarmFresh || Boolean(shown.overlay) });
    if (isEnough) this.finish(shown);
    else this.showUntilRead(shown);
    return isEnough;
  }

  /** The settings of a project need the policy of that project. */
  private hasPolicy(snap: V1PanelSnapshot): boolean { return this.scopeKey === GLOBAL_SCOPE || snap.repoRoot === this.repoRoot || findPolicy(this.hostId, this.scopeKey) !== null; }
  private showUntilRead(snap: V1PanelSnapshot): void {
    if (this.repoRoot) set(selectedRepoAtom, this.repoRoot);
    set(loadingAtom, false);
    if (this.inSettings && isGoodSnap(snap)) showKnownPolicy(this.hostId, curScope(), snap, { isLater: true });
  }
  /** What was kept is new enough, so the host is not asked. */
  private finish(snap: V1PanelSnapshot): void {
    if (this.repoRoot) set(selectedRepoAtom, this.repoRoot);
    set(loadingAtom, false);
    set(refreshingAtom, false);
    if (!this.inSettings) {
      syncEmptyPreview();
      return;
    }
    showKnownPolicy(this.hostId, curScope(), snap);
    loadSettingsData(this.tab);
  }
  /** Null when the owner has moved on. */
  private async askWorker(needsSnapshot: boolean, needsModels: boolean): Promise<{ readonly snap: V1PanelSnapshot | null; readonly models: V1ModelsListResponse | null } | null> {
    const { hostId, repoRoot, hostSeq } = this;
    const [snap, models] = await Promise.all([needsSnapshot ? askWorker<V1PanelSnapshot>("v1.snapshot", { hostId, ...(repoRoot ? { repoRoot } : {}) }) : null, needsModels ? askWorker<V1ModelsListResponse>("v1.models.list", { hostId }) : null]);
    if (!sequences.host.isNewest(hostSeq) || !sequences.snapshot.isNewest(this.snapshotId) || curHost() !== hostId) return null;
    traceSwitch(hostId, `cache #${hostSeq} source=worker hit=${Boolean(snap)} cacheMs=${Date.now() - this.startedAt}`);
    const { pending } = followRead;
    if (!this.isAuto || !pending?.repoRoot || pending.repoRoot === repoRoot) return { snap, models };
    readSoon({ ...pending, hostId, hostSeq });
    return null;
  }
  /** Shows what the worker kept if it is newer than what the panel kept. */
  private showKept(snap: V1PanelSnapshot | null, warm: V1PanelSnapshot | null): "nothing" | "old" | "fresh" {
    const { hostId, repoRoot } = this;
    if (!isHostSnap(snap, hostId)) {
      if (warm) return "nothing";
      set(overlaySnapshotAtom, null);
      set(snapshotAtom, { value: null });
      showLoadingSoon(this.snapshotId, hostId);
      return "nothing";
    }
    const warmAt = warm ? (this.cached?.liveAtMs ?? snapshotTime(warm)) : NaN, readAt = snapshotTime(snap);
    if (Number.isFinite(warmAt) && !(readAt >= warmAt) && !(warm?.persistPruned && !snap.persistPruned)) return "nothing";
    const isUsable = isGoodSnap(snap), isNew = isUsable && !snap.persistPruned && !snap.overlay && (!repoRoot || snap.repoRoot === repoRoot) && isFresh(readAt);
    applySnapshot(snapshotForRepo(hostId, snap, repoRoot), { cache: "worker", isStale: !isNew });
    if (isNew && !snap.overlay && !snap.policyPlaceholder && this.hasPolicy(snap)) {
      followRead.take();
      this.finish(snap);
      return "fresh";
    }
    this.showUntilRead(snap);
    return isUsable ? "old" : "nothing";
  }
}

export interface HostMove extends WorktreeInfo { readonly hostId: string; /** Orca reported it. Otherwise the owner chose the host in the menu. */ readonly isAuto: boolean }
export async function switchHost({ hostId: wanted, isAuto, ...info }: HostMove): Promise<void> {
  const hostId = wanted.trim() || "local", repoRoot = info.repoRoot ?? null, path = pathOf(info), oldHost = curHost(), snap = shownSnapshot(), oldRepo = read(selectedRepoAtom) || snap?.repoRoot || null, oldWorktree = read(activeWorktreeAtom);
  sequences.workspace.next();
  traceSwitch(hostId, `switch #${sequences.move.value + 1} via=${isAuto ? "workspace" : "picker"} host=${oldHost === hostId ? "same" : "changed"} from=${oldWorktree ? alias(oldWorktree.hostId, oldWorktree.path) : "-"} to=${alias(hostId, path)} repo=${alias(hostId, repoRoot)}`);
  if (isAuto && hostId !== oldHost && (read(draftAtom).dirty || (read(followStateAtom) === "paused" && (read(savesInFlightAtom) || read(conflictAtom))))) {
    set(followStateAtom, "paused");
    set(leaseDrawerAtom, { ...read(leaseDrawerAtom), isOpen: false });
    set(noticeAtom, { tone: "warning", text: m.notice_host_switch_paused({}, { locale: curLocale() }) });
    return;
  }
  set(followStateAtom, "ready");
  if (isAuto && oldRepo !== repoRoot) set(leaseDrawerAtom, { ...read(leaseDrawerAtom), isOpen: false });
  sequences.move.next();
  if (hostId !== oldHost) {
    closeReviewDrawer();
    leaveNavigation();
  }
  const waiting = followRead.take();
  if (isAuto) setActiveWorktree(hostId, info);
  if (hostId === oldHost && snap?.hostId === hostId) await moveOnHost({ hostId, isAuto, repoRoot, snap, oldRepo }, waiting);
  else await new HostChange(hostId, repoRoot, isAuto).run();
}

export function resumeFollowing(): void {
  if (read(followStateAtom) === "paused" && !read(draftAtom).dirty && !read(savesInFlightAtom) && !read(conflictAtom)) void followWorkspaceNow();
}

/** The owner turned following on, so the panel goes to the workspace in front. */
export async function followWorkspaceNow(): Promise<void> {
  if (!read(followWorkspaceAtom)) return;
  const id = sequences.workspace.next(), found = await askWorkspace();
  if (!sequences.workspace.isNewest(id) || !read(followWorkspaceAtom) || !found?.hostId || found.unresolved || !found.workspaceId || !found.repoRoot) return;
  // Unlike a workspace event, returning to Follow has no matching local snapshot push.
  const same = found.hostId === curHost();
  if (same) tellActiveHost(found.hostId, found.repoRoot, true);
  const moved = switchHost({ ...found, hostId: found.hostId, isAuto: true });
  if (same && found.hostId === "local" && !read(refreshingAtom)) await refreshSnapshot(found.repoRoot);
  await moved;
}
