import { stripManagedWorktreeBadgePrefix } from "../../../kernel/worktree-badge.js";
import { normRepoPathKey } from "../policy-utils.js";
import { extractRepoIdFromWorktreeId } from "../worktree-path.js";
import { nestedWorktreeParent, pathSegments } from "./state.js";
import type { PairedEnvWorktreeEntry, RepoOptionView } from "./types.js";

function disambiguateRepoNames(items: readonly RepoOptionView[]): RepoOptionView[] {
  const counts = new Map<string, number>();
  for (const item of items) counts.set(item.name, (counts.get(item.name) ?? 0) + 1);
  return items.map((item) => {
    if ((counts.get(item.name) ?? 0) <= 1) return item;
    const parts = pathSegments(item.path);
    const parent = parts.length >= 2 ? parts[parts.length - 2]! : "";
    const hint = parent && !/^(home|users|root|var|opt|tmp)$/i.test(parent) ? parent : (parts[parts.length - 1] ?? "");
    return hint && hint.toLowerCase() !== item.name.toLowerCase() ? { ...item, name: `${item.name} (${hint})` } : item;
  });
}

export function normalizeProjectListToRepos(projects: ReadonlyArray<{ readonly id?: string; readonly name?: string; readonly kind?: "git" | "folder" | string; readonly path?: string; readonly hidden?: boolean }>): RepoOptionView[] {
  const [seenPaths, seenIds, raw] = [new Set<string>(), new Set<string>(), [] as RepoOptionView[]];
  for (const p of projects) {
    if (p.hidden === true || p.kind === "folder" || !p.path?.trim()) continue;
    const [pathKey, idKey] = [normRepoPathKey(p.path), p.id?.trim() ?? ""];
    if (seenPaths.has(pathKey) || (idKey && seenIds.has(idKey))) continue;
    seenPaths.add(pathKey);
    if (idKey) seenIds.add(idKey);
    raw.push({ path: p.path, name: p.name?.trim() || pathSegments(p.path).pop() || p.path });
  }
  return disambiguateRepoNames(raw);
}

export const inferWorktreeProjectName = (w: { readonly path: string; readonly displayName?: string; readonly name?: string; readonly project?: string | null; readonly repoName?: string | null }): string =>
  (w.project ?? w.repoName ?? "").trim() || nestedWorktreeParent(w.path) || stripManagedWorktreeBadgePrefix((w.displayName ?? w.name ?? "").trim()) || pathSegments(w.path).pop() || w.path;
export const isNestedWorktreePath = (p: string): boolean => nestedWorktreeParent(p).length > 0;
const worktreeRankForProject = (w: { readonly path: string; readonly isMainWorktree?: boolean }, projectName: string): number =>
  (w.isMainWorktree === true ? -1000 : 0) + (!isNestedWorktreePath(w.path) ? -200 : 0) + ((pathSegments(w.path).pop() ?? "").toLowerCase() === projectName.toLowerCase() ? -50 : 0) + Math.min(w.path.length, 400) / 1000;
const extractRepoIdFromWorkspaceId = (id?: string): string => { const sep = id ? id.indexOf("::") : -1; return sep > 0 ? id!.slice(0, sep).trim() : ""; };
const parentDirOfPath = (p: string): string => { const t = p.replace(/[\\/]+$/, ""); const s = Math.max(t.lastIndexOf("/"), t.lastIndexOf("\\")); return s > 0 ? t.slice(0, s) : ""; };

export function dedupeAliasPaths(primaryPath: string, candidates: readonly string[]): readonly string[] | undefined {
  const [seen, out] = [new Set<string>([normRepoPathKey(primaryPath)]), [] as string[]];
  for (const c of candidates) { if (!c?.trim()) continue; const k = normRepoPathKey(c); if (!seen.has(k)) { seen.add(k); out.push(c); } }
  return out.length > 0 ? out : undefined;
}

export function collapseWorktreesToProjects(
  worktrees: ReadonlyArray<{
    readonly id?: string;
    readonly path: string;
    readonly displayName?: string;
    readonly name?: string;
    readonly project?: string | null;
    readonly projectId?: string | null;
    readonly repoId?: string | null;
    readonly repoName?: string | null;
    readonly isMainWorktree?: boolean;
  }>,
  opts: { readonly resolvePrimaryRoot?: (path: string) => string | null } = {},
): RepoOptionView[] {
  const projectIdByRepoId = new Map<string, string>();
  for (const w of worktrees) {
    const [repoId, projectId] = [(w.repoId ?? "").trim() || extractRepoIdFromWorkspaceId(w.id), (w.projectId ?? "").trim()];
    if (repoId && projectId && !projectIdByRepoId.has(repoId)) projectIdByRepoId.set(repoId, projectId);
  }
  const groups = new Map<string, { explicitName: string; nestedProjectName: string; confirmedPrimaryPath: string | null; best: { readonly path: string; readonly rank: number; readonly fallbackName: string }; readonly memberPaths: string[] }>();
  const order: string[] = [];
  for (const w of worktrees) {
    if (!w.path?.trim()) continue;
    const repoId = (w.repoId ?? "").trim() || extractRepoIdFromWorkspaceId(w.id);
    const canonicalId = (w.projectId ?? "").trim() || (repoId ? (projectIdByRepoId.get(repoId) ?? repoId) : "");
    const explicitName = (w.project ?? w.repoName ?? "").trim();
    const parts = pathSegments(w.path);
    const [leaf, parent, nestedProjectName] = [parts[parts.length - 1] || w.path, parts.length >= 2 ? parts[parts.length - 2]! : "", nestedWorktreeParent(w.path)];
    const fallbackName = explicitName || nestedProjectName || leaf || stripManagedWorktreeBadgePrefix((w.displayName ?? w.name ?? "").trim());
    const localPrimary = opts.resolvePrimaryRoot ? opts.resolvePrimaryRoot(w.path) : null;
    const parentDir = parentDirOfPath(w.path);
    const parentMatchesExplicit = Boolean(parentDir && explicitName && parent.toLowerCase() === explicitName.toLowerCase() && leaf.toLowerCase() !== explicitName.toLowerCase());
    const key = canonicalId ? `id:${canonicalId}` : localPrimary ? `path:${normRepoPathKey(localPrimary)}` : parentDir && (nestedProjectName || parentMatchesExplicit) ? `parent:${normRepoPathKey(parentDir)}` : `path:${normRepoPathKey(w.path)}`;
    const rank = worktreeRankForProject(w, explicitName || nestedProjectName || leaf);
    const ex = groups.get(key);
    if (!ex) { groups.set(key, { explicitName, nestedProjectName, confirmedPrimaryPath: localPrimary ?? null, best: { path: w.path, rank, fallbackName }, memberPaths: [w.path] }); order.push(key); }
    else {
      ex.memberPaths.push(w.path);
      if (!ex.explicitName && explicitName) ex.explicitName = explicitName;
      if (!ex.nestedProjectName && nestedProjectName) ex.nestedProjectName = nestedProjectName;
      if (!ex.confirmedPrimaryPath && localPrimary) ex.confirmedPrimaryPath = localPrimary;
      if (rank < ex.best.rank) ex.best = { path: w.path, rank, fallbackName };
    }
  }
  const merged = new Map<string, { readonly path: string; explicitName: string; nestedProjectName: string; fallbackName: string; readonly memberPaths: string[] }>();
  const mergedOrder: string[] = [];
  for (const k of order) {
    const g = groups.get(k)!;
    const ck = g.confirmedPrimaryPath ? normRepoPathKey(g.confirmedPrimaryPath) : null;
    const primaryPath = (ck ? g.memberPaths.find((p) => normRepoPathKey(p) === ck) : undefined) ?? g.confirmedPrimaryPath ?? g.best.path;
    const pk = normRepoPathKey(primaryPath);
    const ex = merged.get(pk);
    if (!ex) { merged.set(pk, { path: primaryPath, explicitName: g.explicitName, nestedProjectName: g.nestedProjectName, fallbackName: g.best.fallbackName, memberPaths: [...g.memberPaths] }); mergedOrder.push(pk); }
    else { ex.memberPaths.push(...g.memberPaths); if (!ex.explicitName && g.explicitName) ex.explicitName = g.explicitName; if (!ex.nestedProjectName && g.nestedProjectName) ex.nestedProjectName = g.nestedProjectName; }
  }
  return disambiguateRepoNames(mergedOrder.map((pk) => {
    const g = merged.get(pk)!;
    const aliasPaths = dedupeAliasPaths(g.path, g.memberPaths);
    return { path: g.path, name: g.explicitName || g.nestedProjectName || pathSegments(g.path).pop() || g.path || g.fallbackName, ...(aliasPaths ? { aliasPaths } : {}) };
  }));
}

export function reconcileActiveRepoIntoProjects(
  repos: readonly RepoOptionView[],
  effectiveRepo: string | null,
  opts: { readonly activePolicyRepoPath?: string | null; readonly activeRepoOverride?: boolean | undefined; readonly coveredPaths?: ReadonlySet<string>; readonly hiddenPaths?: ReadonlySet<string>; readonly ambiguousNames?: ReadonlySet<string> } = {},
): RepoOptionView[] {
  const visibleRepos = opts.hiddenPaths?.size ? repos.filter((r) => !opts.hiddenPaths!.has(normRepoPathKey(r.path))) : [...repos];
  if (!effectiveRepo?.trim()) return visibleRepos;
  const normEff = normRepoPathKey(effectiveRepo);
  if (opts.hiddenPaths?.has(normEff)) return visibleRepos;
  const matchesPolicyPath = (rootPath: string, policyPath: string | null | undefined): boolean => {
    if (!policyPath?.trim()) return false;
    const [normPol, normRoot] = [normRepoPathKey(policyPath), normRepoPathKey(rootPath)];
    return normPol === normRoot || normPol.startsWith(`${normRoot}/`) || normPol.startsWith(`${normRoot}\\`);
  };
  let matchIdx = visibleRepos.findIndex((r) => normRepoPathKey(r.path) === normEff || r.aliasPaths?.some((a) => normRepoPathKey(a) === normEff));
  if (matchIdx === -1 && isNestedWorktreePath(effectiveRepo)) {
    const inferred = inferWorktreeProjectName({ path: effectiveRepo }).toLowerCase();
    if (!opts.ambiguousNames?.has(inferred)) {
      const cands = visibleRepos.map((r, i) => (r.name.toLowerCase() === inferred || (pathSegments(r.path).pop() ?? "").toLowerCase() === inferred ? i : -1)).filter((i) => i >= 0);
      if (cands.length === 1) matchIdx = cands[0]!;
    }
  }
  if (matchIdx === -1 && opts.activePolicyRepoPath?.trim()) {
    const normActivePol = normRepoPathKey(opts.activePolicyRepoPath);
    const cands = visibleRepos.map((r, i) => (normRepoPathKey(`${r.path.replace(/[\\/]+$/, "")}/.owlgate/policy.yaml`) === normActivePol ? i : -1)).filter((i) => i >= 0);
    if (cands.length === 1) matchIdx = cands[0]!;
  }
  if (matchIdx >= 0) {
    return visibleRepos.map((r, i) => {
      if (i !== matchIdx) return r;
      const nextPath = normRepoPathKey(r.path) !== normEff && matchesPolicyPath(effectiveRepo, opts.activePolicyRepoPath) ? effectiveRepo : r.path;
      const nextAliases = dedupeAliasPaths(nextPath, [...(r.aliasPaths ?? []), r.path, effectiveRepo]);
      const overrideApplies = opts.activeRepoOverride !== undefined && (normRepoPathKey(nextPath) === normEff || !opts.activePolicyRepoPath || matchesPolicyPath(nextPath, opts.activePolicyRepoPath));
      return { ...r, path: nextPath, ...(nextAliases ? { aliasPaths: nextAliases } : {}), ...(overrideApplies ? { hasOverride: opts.activeRepoOverride } : {}) };
    });
  }
  if (opts.coveredPaths?.has(normEff)) return visibleRepos;
  return [{ path: effectiveRepo, name: pathSegments(effectiveRepo).pop() || effectiveRepo, ...(opts.activeRepoOverride !== undefined ? { hasOverride: opts.activeRepoOverride } : {}) }, ...visibleRepos];
}

export function toWorktreeEntries(
  rows: ReadonlyArray<{ readonly id?: string; readonly path?: string; readonly repoId?: string | null; readonly displayName?: string; readonly name?: string; readonly branch?: string | null }>,
  preferRowRepoId = false,
): PairedEnvWorktreeEntry[] {
  const [out, seen] = [[] as PairedEnvWorktreeEntry[], new Set<string>()];
  for (const w of rows) {
    if (!w.id || !w.path || seen.has(w.id)) continue;
    seen.add(w.id);
    const rawDisplayName = w.displayName ?? w.name;
    const displayName = typeof rawDisplayName === "string" ? stripManagedWorktreeBadgePrefix(rawDisplayName) : undefined;
    const repoId = preferRowRepoId ? ((w.repoId ?? "").trim() || extractRepoIdFromWorktreeId(w.id)) : (extractRepoIdFromWorktreeId(w.id) ?? ((w.repoId ?? "").trim() || null));
    out.push({ id: w.id, repoId, path: w.path, ...(displayName ? { displayName } : {}), ...(w.branch !== undefined ? { branch: w.branch } : {}) });
  }
  return out;
}
