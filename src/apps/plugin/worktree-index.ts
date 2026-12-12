import { isPlainObject as isObj } from "../../kernel/utils.js";
import { toHostKey } from "./host-key.js";
import type { PairedEnvWorktreeEntry } from "./orca-env.js";
import { extractRepoIdFromWorktreeId, normalizeWorktreePath } from "./worktree-path.js";

type WorktreeHostIndex = { readonly byWorktreeId: Record<string, string>; readonly byRepoId: Record<string, string>; readonly byPath: Record<string, string> };

export function createWorktreeIndex(onPersist: () => void) {
  const workspacePathById = new Map<string, string>(), workspaceHostById = new Map<string, string>();
  const localRepoIdSet = new Set<string>(), byWorktreeId = new Map<string, string>(), pathByWorktreeId = new Map<string, string>();
  const byRepoId = new Map<string, string>(), byPath = new Map<string, string>();
  const pathOwnersByNorm = new Map<string, Set<string>>(), hostPathsTracked = new Map<string, Set<string>>();
  const indexedPairedHosts = new Set<string>(), warmingPairedHosts = new Set<string>(), unresolvedRefreshInFlight = new Map<string, Promise<void>>();

  const replaceHostPaths = (hostId: string, normPaths: readonly string[]): boolean => {
    const prev = hostPathsTracked.get(hostId), nextSet = new Set(normPaths.filter(Boolean));
    if (prev && prev.size === nextSet.size && [...nextSet].every((p) => prev.has(p))) return false;
    if (prev) for (const p of prev) {
      const owners = pathOwnersByNorm.get(p);
      if (owners) { owners.delete(hostId); if (owners.size === 0) pathOwnersByNorm.delete(p); }
    }
    for (const norm of nextSet) (pathOwnersByNorm.get(norm) ?? pathOwnersByNorm.set(norm, new Set()).get(norm)!).add(hostId);
    hostPathsTracked.set(hostId, nextSet);
    byPath.clear();
    for (const [norm, owners] of pathOwnersByNorm) if (owners.size === 1) { const [only] = owners; if (only) byPath.set(norm, only); }
    return true;
  };

  const recordPairedWorktrees = (hostId: string, worktrees: readonly PairedEnvWorktreeEntry[]): void => {
    if (!hostId || hostId === "local" || worktrees.length === 0) return;
    indexedPairedHosts.add(hostId);
    let changed = false;
    const normPaths: string[] = [];
    for (const wt of worktrees) {
      if (wt.id) {
        if (byWorktreeId.get(wt.id) !== hostId) { byWorktreeId.set(wt.id, hostId); changed = true; }
        if (wt.path) pathByWorktreeId.set(wt.id, wt.path);
      }
      for (const repoId of [extractRepoIdFromWorktreeId(wt.id), wt.repoId]) {
        if (repoId && byRepoId.get(repoId) !== hostId) { byRepoId.set(repoId, hostId); changed = true; }
      }
      const norm = normalizeWorktreePath(wt.path);
      if (norm) normPaths.push(norm);
    }
    if (replaceHostPaths(hostId, normPaths) || changed) onPersist();
  };

  const hydrate = (raw: unknown): void => {
    if (!isObj(raw)) return;
    const idx = raw as Partial<WorktreeHostIndex>;
    const seed = (src: unknown, dest: Map<string, string>) => {
      if (!isObj(src)) return;
      for (const [k, v] of Object.entries(src)) {
        if (typeof v !== "string" || !v.trim() || dest.has(k)) continue;
        const hk = toHostKey(v);
        dest.set(k, hk);
        if (hk !== "local") indexedPairedHosts.add(hk);
      }
    };
    seed(idx.byWorktreeId, byWorktreeId);
    seed(idx.byRepoId, byRepoId);
    if (isObj(idx.byPath)) {
      const byHost = new Map<string, string[]>();
      for (const [rawP, v] of Object.entries(idx.byPath)) {
        if (typeof v !== "string" || !v.trim()) continue;
        const hk = toHostKey(v), norm = hk === "local" ? null : normalizeWorktreePath(rawP);
        if (!norm) continue;
        indexedPairedHosts.add(hk);
        (byHost.get(hk) ?? byHost.set(hk, []).get(hk)!).push(norm);
      }
      for (const [hk, paths] of byHost) if (!hostPathsTracked.has(hk)) replaceHostPaths(hk, paths);
    }
  };

  return {
    workspacePathById, workspaceHostById, localRepoIdSet, byWorktreeId, pathByWorktreeId, byRepoId, byPath,
    pathOwnersByNorm, indexedPairedHosts, warmingPairedHosts, unresolvedRefreshInFlight, workspaceLoaded: false,
    replaceHostPaths, recordPairedWorktrees, hydrate,
    toPayload: (): WorktreeHostIndex => ({
      byWorktreeId: Object.fromEntries(byWorktreeId),
      byRepoId: Object.fromEntries(byRepoId),
      byPath: Object.fromEntries([...byPath].filter(([, v]) => v !== "local")),
    }),
  };
}
