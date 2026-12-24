import { read, set } from "orca";
import type { V1PanelSnapshot } from "../../views/snapshot.js";
import { GLOBAL_SCOPE, sameScopePath } from "../policy/draft.js";
import { scopedLoadingAtom, scopedPolicyAtom, selectedRepoAtom } from "../state/atoms.js";
import { findPolicy } from "../state/caches.js";
import { curHost, curScope, FRESH_MS, isFresh, isInSettings, isScopedPolicy } from "../state/reads.js";
import { sequences } from "../state/sequences.js";
import { timers } from "../state/timers.js";
import { showPolicy } from "./draft.js";
import { type FollowRead, followRead, refreshSnapshot } from "./refresh.js";
import { loadPolicy } from "./scoped-policy.js";
import { loadSettingsData } from "./settings-data.js";

/** Reads the host after a move of the owner. */
const DEBOUNCE_MS = 600;

function syncPolicy(hostId: string, snap: V1PanelSnapshot): void {
  const scopeKey = curScope(), isGlobal = scopeKey === GLOBAL_SCOPE;
  if (isGlobal && snap.globalPolicy) return;
  const known = findPolicy(hostId, scopeKey, snap), isShown = !isGlobal && isScopedPolicy(read(scopedPolicyAtom), hostId, scopeKey);
  if (!known || !isFresh(known.fetchedAtMs)) void loadPolicy(scopeKey, { isSilent: Boolean(known) || isShown, keepsChanges: true });
  else if (isGlobal) set(scopedLoadingAtom, false);
  else showPolicy(hostId, scopeKey, known.policy, true);
}
export async function readAfterMove({ hostId, hostSeq, repoRoot, isSilent }: Omit<FollowRead, "awaitsCache">): Promise<void> {
  const isCurrent = () => sequences.host.isNewest(hostSeq) && curHost() === hostId;
  if (!isCurrent()) return;
  const snap = await refreshSnapshot(repoRoot, { maxAgeMs: FRESH_MS, isSilent });
  if (!isCurrent() || (repoRoot && !sameScopePath(read(selectedRepoAtom), repoRoot))) return;
  if (!isInSettings()) {
    if (read(scopedLoadingAtom)) set(scopedLoadingAtom, false);
    return;
  }
  if (!snap || snap.cliMissing || snap.dataStale) set(scopedLoadingAtom, false);
  else syncPolicy(hostId, snap);
  loadSettingsData();
}
/** Orca can report several workspaces while the owner clicks through them. Only the last one is read. */
export function readSoon(next: Omit<FollowRead, "awaitsCache">): void {
  followRead.take();
  followRead.pending = { ...next, awaitsCache: false };
  timers.follow.start(() => {
    const pending = followRead.take();
    if (pending) void readAfterMove(pending);
  }, DEBOUNCE_MS);
}
