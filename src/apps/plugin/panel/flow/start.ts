import { read, set } from "orca";
import type { V1WorkspaceHostResponse } from "../../views/replies.js";
import type { V1PanelSnapshot } from "../../views/snapshot.js";
import { buildDraftFromPolicy, GLOBAL_SCOPE, sameScopePath } from "../policy/draft.js";
import { checkSeedAtom, draftAtom, expandedStepAtom, followWorkspaceAtom, knownHostsAtom, leaseDrawerAtom, liveSnapshotAtom, scopedPolicyAtom, selectedRepoAtom, settingsScopeAtom, snapshotAtom, staleSnapshotAtom } from "../state/atoms.js";
import { dropOldStores, findPolicy, snapshotCache } from "../state/caches.js";
import { curHost, curLocalePref, curScope, FRESH_MS, isFresh, isGoodSnap, isHostSnap, isInSettings, isScopedPolicy, readStoredSnapshot, selectHost, shownSnapshot, snapshotTime } from "../state/reads.js";
import { sequences } from "../state/sequences.js";
import { applySnapshot, snapshotForRepo } from "./apply-snapshot.js";
import { hasChanges, resetDraft } from "./draft.js";
import { refreshSnapshot, tellActiveHost, tellLocale } from "./refresh.js";
import { drawerHost, toggleReviewDrawer } from "./review-drawer.js";
import { patchRubricsView } from "./rubrics.js";
import { loadPolicy, showKnownPolicy } from "./scoped-policy.js";
import { loadSettingsData, showKnownData } from "./settings-data.js";
import { askWorker, askWorkspace } from "./switch-host.js";
import { noteWorktree } from "./worktree.js";

/** What happens when Orca opens the panel. */

function resumeSnapshot(hostId: string, snap: V1PanelSnapshot): void {
  const scopeKey = curScope(), known = isScopedPolicy(read(scopedPolicyAtom), hostId, scopeKey) ? null : findPolicy(hostId, scopeKey, snap);
  if (snap.persistPruned || !isFresh(snapshotTime(snap)) || !isGoodSnap(snap)) {
    set(staleSnapshotAtom, true);
    set(liveSnapshotAtom, false);
  }
  if (snap.repoRoot && !read(selectedRepoAtom)) set(selectedRepoAtom, snap.repoRoot);
  if (Array.isArray(snap.hosts) && snap.hosts.length > 0) set(knownHostsAtom, snap.hosts);
  if (!known) return;
  set(scopedPolicyAtom, { hostId, scopeKey, policy: known.policy });
  if (!read(draftAtom).dirty) resetDraft(known.policy, scopeKey, hostId);
}
/** Shows what the panel knew before it was closed. */
function showKnown(hostId: string): void {
  dropOldStores();
  const memory = read(snapshotAtom)?.value, stored = readStoredSnapshot(), shown = [memory, stored].find((snap) => isHostSnap(snap, hostId)), cached = snapshotCache.get(hostId);
  if (shown) resumeSnapshot(hostId, shown);
  else if (cached) applySnapshot(cached.snapshot, { cache: "panel", isStale: cached.snapshot.persistPruned === true || !isFresh(cached.liveAtMs ?? snapshotTime(cached.snapshot)) || !isGoodSnap(cached.snapshot) });
  showKnownData(hostId, false);
}

/** Goes to the host of the workspace in front. Returns its project. */
function adoptWorkspace(found: V1WorkspaceHostResponse, hostId: string): string | null {
  const { repoRoot } = found, isOther = hostId !== curHost();
  if (isOther) {
    selectHost(hostId);
    showKnown(hostId);
  }
  if (repoRoot) set(selectedRepoAtom, repoRoot);
  if (curScope() !== GLOBAL_SCOPE && (repoRoot || isOther)) set(settingsScopeAtom, repoRoot || GLOBAL_SCOPE);
  return repoRoot || null;
}

interface Known { readonly snap: V1PanelSnapshot; readonly ageMs: number; readonly cache: "panel" | "worker" }
const known = (snap: V1PanelSnapshot, atMs: number, cache: Known["cache"]): Known => ({ snap, ageMs: Number.isFinite(atMs) ? Date.now() - atMs : Infinity, cache });
const isNew = ({ snap, ageMs }: Known): boolean => isGoodSnap(snap) && !snap.persistPruned && ageMs >= 0 && ageMs < FRESH_MS;
function knownByPanel(hostId: string): Known | null {
  const cached = snapshotCache.get(hostId), stored = cached ? null : readStoredSnapshot();
  if (cached) return known(cached.snapshot, cached.liveAtMs ?? snapshotTime(cached.snapshot), "panel");
  return isHostSnap(stored, hostId) ? known(stored, snapshotTime(stored), "panel") : null;
}
function better(own: Known | null, snap: V1PanelSnapshot | null, hostId: string): Known | null {
  if (!isHostSnap(snap, hostId)) return own;
  const kept = known(snap, snapshotTime(snap), "worker");
  return !own || (own.snap.persistPruned && !snap.persistPruned) || !isGoodSnap(own.snap) || kept.ageMs <= own.ageMs ? kept : own;
}
/** The panel was closed on another project than the one in front now. */
function showOtherRepo(hostId: string, repoRoot: string, snap: V1PanelSnapshot, isStale: boolean): void {
  if (snap.repoRoot && sameScopePath(snap.repoRoot, repoRoot)) return;
  applySnapshot(snapshotForRepo(hostId, snap, repoRoot), { cache: "panel", isStale });
  set(selectedRepoAtom, repoRoot);
}
/** Shows what is known. Returns true when that is new enough and complete. */
function showBest(hostId: string, repoRoot: string | null, { snap, cache, ageMs }: Known): boolean {
  const shown = snapshotForRepo(hostId, snap, repoRoot), isFreshEnough = isNew({ snap: shown, ageMs, cache }), hasPolicy = !repoRoot || snap.repoRoot === repoRoot || findPolicy(hostId, repoRoot) !== null;
  applySnapshot(shown, { cache, isStale: !isFreshEnough });
  if (repoRoot) set(selectedRepoAtom, repoRoot);
  if (!isFreshEnough || shown.overlay || shown.policyPlaceholder || !hasPolicy) return false;
  tellActiveHost(hostId, repoRoot ?? (read(selectedRepoAtom) || shown.repoRoot || null));
  if (isInSettings()) {
    showKnownPolicy(hostId, curScope(), shown, { keepsChanges: true });
    loadSettingsData();
  }
  applyCheckSeed(shown);
  return true;
}

/** Reads what the open settings still need after the first read of the host. */
function loadSettings(snap: V1PanelSnapshot | null): void {
  const scopeKey = curScope();
  if (!isInSettings()) return;
  if (snap && !snap.cliMissing && !snap.dataStale && !(scopeKey === GLOBAL_SCOPE && snap.globalPolicy)) void loadPolicy(scopeKey, { keepsChanges: true, isSilent: hasChanges(scopeKey) || isScopedPolicy(read(scopedPolicyAtom), curHost(), scopeKey) });
  loadSettingsData();
}
/** The panel check starts the panel in a certain state to take a picture of it. */
function applyCheckSeed(snap: V1PanelSnapshot | null): void {
  const { reviewDrawerOpen, leaseDrawerOpen, stepOpen, rubricOpen, draftPatch } = read(checkSeedAtom) ?? {}, scopeKey = curScope(), draft = read(draftAtom);
  if (reviewDrawerOpen && snap && !drawerHost()) void toggleReviewDrawer(snap.hostId);
  if (leaseDrawerOpen) set(leaseDrawerAtom, { ...read(leaseDrawerAtom), isOpen: true });
  if (stepOpen) set(expandedStepAtom, stepOpen);
  if (rubricOpen) patchRubricsView({ expandedId: rubricOpen });
  if (!draftPatch) return;
  const policy = (scopeKey === GLOBAL_SCOPE ? snap?.globalPolicy : undefined) ?? snap?.policy;
  set(draftAtom, { ...(draft.baseline || !policy ? draft : buildDraftFromPolicy(policy, scopeKey, curHost())), ...draftPatch, dirty: true, scope: scopeKey });
}

export async function startPanel(): Promise<void> {
  selectHost(curHost());
  void tellLocale(curLocalePref());
  const lookup = sequences.workspace.next(), moves = sequences.move.value, isCurrent = () => sequences.move.isNewest(moves), isLookupNewest = () => sequences.workspace.isNewest(lookup);
  let repoRoot: string | null = null;
  showKnown(curHost());
  if (read(followWorkspaceAtom)) {
    const found = await askWorkspace();
    if (!isCurrent()) return;
    if (isLookupNewest() && found?.hostId && !found.unresolved && found.workspaceId) {
      if (read(followWorkspaceAtom)) repoRoot = adoptWorkspace(found, found.hostId);
      noteWorktree(found);
    }
  } else void askWorkspace().then((found) => { if (isLookupNewest()) noteWorktree(found); });

  const hostId = curHost(), own = knownByPanel(hostId), isEnough = own !== null && isNew(own) && !own.snap.policyPlaceholder;
  if (own && repoRoot) showOtherRepo(hostId, repoRoot, own.snap, !isEnough);
  const best = isEnough ? own : better(own, await askWorker<V1PanelSnapshot>("v1.snapshot", { hostId, ...(repoRoot ? { repoRoot } : {}) }), hostId);
  if (!isCurrent() || curHost() !== hostId) return;
  if (best && showBest(hostId, repoRoot, best)) return;
  const snap = await refreshSnapshot(repoRoot ?? undefined, best && isGoodSnap(best.snap) ? { isSilent: true, maxAgeMs: FRESH_MS } : {});
  if (!isCurrent()) return;
  loadSettings(snap);
  applyCheckSeed(snap ?? shownSnapshot());
}
