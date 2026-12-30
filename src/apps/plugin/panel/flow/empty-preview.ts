import { plugin, read, set } from "orca";
import type { PolicyTestView } from "../../views/policy.js";
import { normalizeWorktreePath } from "../../worktree-path.js";
import { activeWorktreeAtom, emptyPreviewAtom, selectedWorktreeAtom, staleSnapshotAtom } from "../state/atoms.js";
import { curHost, curTab, curTimelineScope, hostSnapshot, listedHosts } from "../state/reads.js";

/** For a worktree without a review: what would a review do there now? */
let running: { readonly key: string } | null = null;
export const stopEmptyPreview = (): void => { running = null; };
/** The worktree that the timeline is about, or null when there is none. */
export function shownWorktreePath(): string | null {
  const active = read(activeWorktreeAtom);
  return read(selectedWorktreeAtom) || (active?.hostId === curHost() ? active.path : (hostSnapshot()?.repoRoot ?? null));
}
export const previewKey = (hostId: string, path: string | null): string => (path ? `${hostId}::${normalizeWorktreePath(path)}` : "");

export function syncEmptyPreview({ force = false } = {}): void {
  const hostId = curHost(), snap = hostSnapshot(), repoRoot = shownWorktreePath();
  if (curTab() !== "timeline" || curTimelineScope() !== "worktree" || !snap || !repoRoot || snap.cliMissing || snap.hostError || read(staleSnapshotAtom) || snap.dataStale) return;
  if (listedHosts().find((host) => host.hostId === hostId)?.stale) return;
  const path = normalizeWorktreePath(repoRoot), key = previewKey(hostId, repoRoot);
  if (snap.pipelines?.some(({ worktreePath, steps }) => steps.length > 0 && normalizeWorktreePath(worktreePath) === path)) return;
  if (running?.key === key || (!force && read(emptyPreviewAtom).key === key)) return;
  const request = { key, preview: null };
  const finish = (shown: { readonly key: string; readonly preview: PolicyTestView | null }): void => {
    if (running !== request) return;
    running = null;
    if (read(emptyPreviewAtom).key === key) set(emptyPreviewAtom, shown);
  };
  running = request;
  set(emptyPreviewAtom, request);
  void plugin.request<PolicyTestView>("v1.policyTest", { hostId, repoRoot, ...(force ? { force: true } : {}) }, { timeoutMs: hostId === "local" ? 8_000 : 25_000 })
    .then((reply) => finish({ key, preview: reply?.ok ? reply : null }), () => finish({ key: "", preview: null }));
}
