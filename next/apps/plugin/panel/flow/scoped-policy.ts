import { plugin, set } from "orca";
import type { V1ConfigShowResponse } from "../../views/replies.js";
import type { V1PanelSnapshot } from "../../views/snapshot.js";
import { GLOBAL_SCOPE, layerOf, sameScopePath } from "../policy/draft.js";
import { scopedLoadingAtom, scopedPolicyAtom } from "../state/atoms.js";
import { findPolicy, rememberPolicy } from "../state/caches.js";
import { isGlobalSaving, isSaving, outdatedRepoPolicies } from "../state/pending-writes.js";
import { curHost, curScope, FRESH_MS, isFresh, shownSnapshot } from "../state/reads.js";
import { sequences } from "../state/sequences.js";
import { hasChanges, resetDraft, showPolicy } from "./draft.js";

/** Reads the policy of the scope that the settings show. */
interface LoadOptions { readonly keepsChanges?: boolean; /** The panel shows something already. */ readonly isSilent?: boolean; readonly skipsCache?: boolean }

export function waitForPolicy(): void {
  set(scopedPolicyAtom, null);
  set(scopedLoadingAtom, true);
}
/** Shows the policy that is known, and reads it again when it is old. */
export function showKnownPolicy(hostId: string, scopeKey: string, snap: V1PanelSnapshot | null, { keepsChanges = false, isLater = false }: { readonly keepsChanges?: boolean; /** Something else will read it. */ readonly isLater?: boolean } = {}): void {
  const known = findPolicy(hostId, scopeKey, snap);
  if (known) showPolicy(hostId, scopeKey, known.policy, keepsChanges);
  else waitForPolicy();
  if (isLater || isFresh(known?.fetchedAtMs)) return;
  void loadPolicy(scopeKey, known ? { isSilent: true, keepsChanges: true } : { keepsChanges });
}

function policyInSnapshot(hostId: string, scopeKey: string) {
  const snap = shownSnapshot();
  if (scopeKey === GLOBAL_SCOPE) return snap?.globalPolicy ?? snap?.policy;
  return !outdatedRepoPolicies.has(hostId) && snap?.repoRoot && sameScopePath(snap.repoRoot, scopeKey) ? snap.policy : undefined;
}
export async function loadPolicy(scopeKey: string, { keepsChanges = false, isSilent = false, skipsCache = false }: LoadOptions = {}): Promise<void> {
  const hostId = curHost(), id = sequences.scopedPolicy.next(), isRepo = scopeKey !== GLOBAL_SCOPE, needsNew = skipsCache || (isRepo && isGlobalSaving(hostId));
  const isWanted = () => sequences.scopedPolicy.isNewest(id) && curHost() === hostId && curScope() === scopeKey, mayReset = () => !(keepsChanges && hasChanges(scopeKey));
  if (!isSilent) set(scopedLoadingAtom, true);
  try {
    const reply = await plugin.request<V1ConfigShowResponse | null>("v1.config.show", { hostId, scope: layerOf(scopeKey), ...(isRepo ? { repoRoot: scopeKey } : {}), ...(needsNew ? {} : { maxAgeMs: FRESH_MS }) }, { timeoutMs: 60_000 });
    const policy = reply?.policy, isBeingSaved = isSaving(hostId, scopeKey);
    if (!isBeingSaved && !(isRepo && isGlobalSaving(hostId))) rememberPolicy(hostId, scopeKey, policy);
    if (!isWanted() || (policy && isBeingSaved)) return;
    if (policy) {
      set(scopedPolicyAtom, { hostId, scopeKey, policy });
      if (mayReset()) resetDraft(policy, scopeKey, hostId);
      return;
    }
  } catch {
    // The snapshot may have the policy.
  } finally {
    if (sequences.scopedPolicy.isNewest(id)) set(scopedLoadingAtom, false);
  }
  const fallback = policyInSnapshot(hostId, scopeKey);
  if (fallback && isWanted() && !isSaving(hostId, scopeKey) && mayReset()) resetDraft(fallback, scopeKey, hostId);
}
