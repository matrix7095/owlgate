import { read, set } from "orca";
import type { V1PanelSnapshot } from "../../views/snapshot.js";
import { GLOBAL_SCOPE, sameScopePath } from "../policy/draft.js";
import { draftAtom, pendingScopeAtom, refreshingAtom, scopedLoadingAtom, scopedPolicyAtom, selectedRepoAtom, settingsScopeAtom, staleSnapshotAtom } from "../state/atoms.js";
import { findPolicy, snapshotCache } from "../state/caches.js";
import { curHost, curScope, isFresh, isInSettings } from "../state/reads.js";
import { sequences } from "../state/sequences.js";
import { showPolicy } from "./draft.js";
import { readAfterMove, readSoon } from "./follow-read.js";
import { type FollowRead, followRead, refreshSnapshot } from "./refresh.js";
import { loadPolicy, waitForPolicy } from "./scoped-policy.js";

/** A move to another project or worktree of the host that is shown already. */
export interface SameHostMove { readonly hostId: string; readonly isAuto: boolean; readonly repoRoot: string | null; readonly snap: V1PanelSnapshot; /** The project before the move. */ readonly oldRepo: string | null }

function openScope(scopeKey: string): void {
  set(pendingScopeAtom, null);
  set(settingsScopeAtom, scopeKey);
}
/** Another path of a project of the list. The snapshot tells which project that is. */
async function readAlias(hostId: string, repoRoot: string): Promise<void> {
  const id = sequences.scopedPolicy.next(), snap = await refreshSnapshot(repoRoot);
  if (curHost() !== hostId || !sequences.scopedPolicy.isNewest(id)) return;
  const scopeKey = curScope(), isUsable = snap && !snap.cliMissing && !snap.dataStale && isInSettings();
  if (!isUsable || (scopeKey === GLOBAL_SCOPE && snap.globalPolicy)) set(scopedLoadingAtom, false);
  else void loadPolicy(scopeKey);
}
/** Shows the settings of the new project. If a read waits already, it will bring what is missing here. */
function followRepo(hostId: string, repoRoot: string, snap: V1PanelSnapshot, isReadWaiting: boolean): void {
  const oldScope = curScope(), isRepo = (path: string) => sameScopePath(path, repoRoot), listed = snap.repos?.find(({ aliasPaths }) => aliasPaths?.some(isRepo));
  const ask = (run: () => void) => {
    if (isReadWaiting) sequences.scopedPolicy.next();
    else run();
  };
  if (snap.hiddenRepoPaths?.some(isRepo)) {
    openScope(GLOBAL_SCOPE);
    if (snap.globalPolicy) {
      showPolicy(hostId, GLOBAL_SCOPE, snap.globalPolicy);
      return;
    }
    waitForPolicy();
    ask(() => void loadPolicy(GLOBAL_SCOPE));
  } else if (listed) {
    const isSameProject = [listed.path, ...(listed.aliasPaths ?? [])].some((path) => sameScopePath(path, oldScope)), scoped = read(scopedPolicyAtom);
    if (isSameProject && !read(scopedLoadingAtom) && scoped?.hostId === hostId && sameScopePath(scoped.scopeKey, listed.path)) {
      if (!isReadWaiting) void refreshSnapshot(repoRoot);
      return;
    }
    openScope(repoRoot);
    waitForPolicy();
    ask(() => void readAlias(hostId, repoRoot));
  } else if (!isRepo(oldScope)) {
    const known = findPolicy(hostId, repoRoot, snap);
    openScope(repoRoot);
    if (known) showPolicy(hostId, repoRoot, known.policy);
    else waitForPolicy();
    ask(() => { if (!isFresh(known?.fetchedAtMs)) void loadPolicy(repoRoot, known ? { isSilent: true, keepsChanges: true } : {}); });
  }
}

function keepWaiting(pending: FollowRead, repoRoot: string | null, isAuto: boolean): void {
  const next = { ...pending, repoRoot };
  if (!isAuto) void readAfterMove(next);
  else if (pending.awaitsCache) followRead.pending = next;
  else readSoon(next);
}

/** True when the shown data is old, or too old for a project that it is not about. */
function needsRead(hostId: string, snap: V1PanelSnapshot, isNewRepo: boolean): boolean {
  return Boolean(read(staleSnapshotAtom) || snap.persistPruned || snap.dataStale || snap.hostError || (isNewRepo && !isFresh(snapshotCache.get(hostId)?.liveAtMs)));
}
export async function moveOnHost({ hostId, isAuto, repoRoot, snap, oldRepo }: SameHostMove, before: FollowRead | null): Promise<void> {
  const pending = before?.hostId === hostId && sequences.host.isNewest(before.hostSeq) ? before : null, isNewRepo = isAuto && Boolean(repoRoot && (!oldRepo || !sameScopePath(repoRoot, oldRepo)));
  const isObsolete = isNewRepo && read(refreshingAtom) && !pending;
  if (isObsolete) {
    sequences.snapshot.next();
    set(refreshingAtom, false);
  }
  const readId = sequences.snapshot.value;
  if (isAuto && repoRoot) {
    set(selectedRepoAtom, repoRoot);
    if (isInSettings() && curScope() !== GLOBAL_SCOPE && !read(draftAtom).dirty) followRepo(hostId, repoRoot, snap, pending !== null);
  }
  if (pending) {
    keepWaiting(pending, repoRoot ?? pending.repoRoot, isAuto);
    return;
  }
  if (hostId === "local" || !sequences.snapshot.isNewest(readId) || read(refreshingAtom)) return;
  if (!isObsolete && !needsRead(hostId, snap, isNewRepo)) return;
  const next = { hostId, hostSeq: sequences.host.value, repoRoot: repoRoot ?? oldRepo, isSilent: true };
  set(refreshingAtom, true);
  if (isAuto) readSoon(next);
  else await readAfterMove(next);
}
