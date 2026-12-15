import { parseWorktreeAgents, resolveOrcaCliBin } from "../../../adapters/orca-cli/index.js";
import type { OrcaWorktreeAgent } from "../../../ports/orca.js";
import { hasHostMethod } from "../host-capabilities.js";
import { callHost } from "../host-rpc.js";
import { normRepoPathKey } from "../policy-utils.js";
import { forwardDirectory } from "./status-forward.js";
import { environmentsConfigFingerprint } from "./hosts.js";
import { extractExecErrorDetail, isTimeoutErrorDetail, runOrcaJsonAsync } from "./local-cli.js";
import {
  collapseWorktreesToProjects, dedupeAliasPaths, inferWorktreeProjectName, isNestedWorktreePath,
  normalizeProjectListToRepos, toWorktreeEntries,
} from "./projects.js";
import {
  coalesceObjKey, envProjectSetupsCache, envReposStale, envState, envWorktreeCache, hostApiNoPairedProjects,
  hostApiNoPairedWorkspaces, hostApiProjectCache, hostApiWorkspaceCache, pathSegments, withCallTimeout,
} from "./state.js";
import {
  HOST_API_WORKSPACES_TTL_MS, type CachedHostList, type HostApiBridge, type HostApiPairedWorktree,
  type HostApiRemoteContext, type NoPairedCache, type PairedEnvWorktreeEntry, type PersistedEnvWorktree,
  type RepoOptionView, type RunOrcaJsonFn,
} from "./types.js";

function parsePairedEnvWorktrees(
  parsed: {
    readonly result?: {
      readonly worktrees?: ReadonlyArray<{
        readonly id?: string;
        readonly path?: string;
        readonly kind?: "git" | "folder" | string;
        readonly projectKind?: "git" | "folder" | string;
        readonly isArchived?: boolean;
        readonly isMainWorktree?: boolean;
        readonly displayName?: string;
        readonly project?: string | null;
        readonly projectId?: string | null;
        readonly repoId?: string | null;
        readonly repoName?: string | null;
        readonly branch?: string | null;
      }>;
    };
  },
  stamp: string | null,
): PersistedEnvWorktree | null {
  const wts = parsed?.result?.worktrees ?? [];
  const active = wts.filter((w) => w.id && w.path && !w.isArchived);
  const target = active.find((w) => w.kind !== "folder" && w.projectKind !== "folder") ?? active[0] ?? wts.find((w) => w.id);
  if (!target?.id) return null;
  const [seen, hiddenPaths, projectWorktrees, deduped] = [new Set<string>(), [] as string[], [] as NonNullable<PersistedEnvWorktree["projectWorktrees"]>[number][], [] as Array<Parameters<typeof collapseWorktreesToProjects>[0][number]>];
  for (const w of active) {
    if (!w.path || seen.has(w.path)) continue;
    seen.add(w.path);
    if (w.kind === "folder" || w.projectKind === "folder") { hiddenPaths.push(w.path); continue; }
    projectWorktrees.push({ path: w.path, ...(w.project !== undefined ? { project: w.project } : {}), ...(w.projectId !== undefined ? { projectId: w.projectId } : {}), ...(w.repoId !== undefined ? { repoId: w.repoId } : {}) });
    deduped.push({ ...w, path: w.path });
  }
  return {
    selector: `id:${target.id}`, isWindows: Boolean(target.path && /^[A-Za-z]:[\\/]/.test(target.path)),
    repos: collapseWorktreesToProjects(deduped), ...(hiddenPaths.length > 0 ? { hiddenPaths } : {}), projectWorktrees, worktrees: toWorktreeEntries(wts, false), stamp,
  };
}

const discoveryReads = new Map<string, Promise<Record<string, unknown>>>();

function discover(orcaBin: string, envName: string, run: RunOrcaJsonFn, kind: "worktree" | "project", stamp: string | null, timeoutMs = 10_000) {
  const key = JSON.stringify([orcaBin, envName, coalesceObjKey(run), stamp, envState.hostApiWorkspaceCacheEpoch, kind]);
  let pending = discoveryReads.get(key);
  if (!pending) {
    pending = run(orcaBin, [kind, kind === "worktree" ? "list" : "setups", "--environment", envName], Math.max(500, timeoutMs))
      .finally(() => discoveryReads.delete(key));
    discoveryReads.set(key, pending);
  }
  return pending;
}

export async function resolvePairedEnvWorktreeDetailedAsync(
  orcaBin: string, envName: string, runJson: RunOrcaJsonFn = runOrcaJsonAsync, refreshRepos = false, onWorktrees?: (envName: string, worktrees: readonly PairedEnvWorktreeEntry[]) => void, timeoutMs = 10_000,
): Promise<{ readonly wt: PersistedEnvWorktree | null; readonly error?: string; readonly timedOut?: boolean }> {
  const [stamp, cached] = [environmentsConfigFingerprint(), envWorktreeCache.get(envName)];
  const epoch = envState.hostApiWorkspaceCacheEpoch;
  if (!refreshRepos && cached?.selector && (stamp === null || cached.stamp === stamp)) {
    if (cached.worktrees.length > 0) onWorktrees?.(envName, cached.worktrees);
    return { wt: cached };
  }
  try {
    const raw = (await discover(orcaBin, envName, runJson, "worktree", stamp, timeoutMs)) as Parameters<typeof parsePairedEnvWorktrees>[0] & { readonly ok?: boolean; readonly error?: unknown };
    if (stamp !== environmentsConfigFingerprint()) return { wt: null, error: "Orca environment configuration changed during workspace lookup." };
    const info = parsePairedEnvWorktrees(raw, stamp);
    if (info) {
      const keepSel = Boolean(cached && refreshRepos && (raw?.result?.worktrees ?? []).some((w) => w?.id && `id:${w.id}` === cached.selector));
      const next = keepSel ? { ...info, selector: cached!.selector, isWindows: cached!.isWindows } : info;
      if (epoch !== envState.hostApiWorkspaceCacheEpoch) return { wt: next };
      envWorktreeCache.set(envName, next);
      if (next.worktrees.length > 0) onWorktrees?.(envName, next.worktrees);
      return { wt: next };
    }
    if (raw?.ok !== false && Array.isArray(raw?.result?.worktrees)) {
      if (epoch === envState.hostApiWorkspaceCacheEpoch) envWorktreeCache.delete(envName);
      return { wt: null };
    }
    if (refreshRepos && cached) return { wt: cached };
    return { wt: null, error: raw?.ok === false ? extractExecErrorDetail(raw.error ?? "worktree list failed") : "worktree list returned no result" };
  } catch (err) {
    if (refreshRepos && cached) return { wt: cached };
    return { wt: null, error: extractExecErrorDetail(err), ...(isTimeoutErrorDetail(err) ? { timedOut: true } : {}) };
  }
}

export async function resolvePairedEnvWorktreeAsync(
  orcaBin: string, envName: string, runJson: RunOrcaJsonFn = runOrcaJsonAsync, refreshRepos = false, onWorktrees?: (envName: string, worktrees: readonly PairedEnvWorktreeEntry[]) => void,
): Promise<PersistedEnvWorktree | null> {
  return (await resolvePairedEnvWorktreeDetailedAsync(orcaBin, envName, runJson, refreshRepos, onWorktrees)).wt;
}

const matchesPairedHostIdByExactId = (rawHostId: string | null | undefined, envId?: string | null, runtimeId?: string | null): boolean => {
  const raw = (rawHostId ?? "").trim();
  return Boolean(raw && raw !== "local") && [runtimeId, envId].some((c) => { const id = (c ?? "").trim(); return Boolean(id) && (raw === `runtime:${id}` || raw === `env:${id}` || raw === id); });
};
const matchesPairedHostIdByName = (rawHostId: string | null | undefined, envName: string, allowSsh = true): boolean => {
  const [raw, envLow] = [(rawHostId ?? "").trim().toLowerCase(), envName.trim().toLowerCase()];
  return Boolean(raw && envLow && raw !== "local") && (raw === `env:${envLow}` || raw === `runtime:${envLow}` || raw === envLow || (allowSsh && raw === `ssh:${envLow}`));
};

export const isReadOnlyRemoteArgs = (args: readonly string[]): boolean => {
  const [cmd = "", sub = ""] = args;
  return cmd === "status" || cmd === "version" || (cmd === "policy" && sub === "test") || (cmd === "config" && (sub === "show" || sub === "path"));
};
const isPairedHostApiWorkspaceHost = (rawHostId: string | null | undefined): boolean => { const h = (rawHostId ?? "").trim().toLowerCase(); return Boolean(h && h !== "local" && !h.startsWith("ssh:")); };
const summarizeRowHostIds = (rows: readonly { readonly hostId?: string | null }[]): string => {
  const counts = new Map<string, number>();
  for (const r of rows) { const k = (r.hostId ?? "").trim() || "local"; counts.set(k, (counts.get(k) ?? 0) + 1); }
  return Array.from(counts.entries()).sort((a, b) => a[0].localeCompare(b[0])).map(([k, n]) => `${k}:${n}`).join(", ");
};

async function fetchHostApiMatchedRows<T extends { readonly hostId?: string | null }>(opts: {
  readonly hostApi: HostApiBridge; readonly cache: WeakMap<HostApiBridge, CachedHostList<T>>; readonly noPairedCache: NoPairedCache;
  readonly method: "workspace.list" | "project.list"; readonly listKey: "workspaces" | "projects"; readonly isValid: (row: T) => boolean;
  readonly envName: string; readonly envId?: string | null | undefined; readonly runtimeId?: string | null | undefined;
  readonly timeoutMs: number; readonly force?: boolean | undefined; readonly markShortCircuitLogged?: boolean | undefined;
}): Promise<{ readonly matched: readonly T[]; readonly shortCircuited?: false } | { readonly matched: readonly []; readonly shortCircuited: true; readonly firstShortCircuit: boolean; readonly hostIdsSummary: string }> {
  const consumeShortCircuit = () => {
    const entry = opts.noPairedCache.get(opts.hostApi);
    if (!entry || entry.epoch !== envState.hostApiWorkspaceCacheEpoch) return null;
    const firstShortCircuit = !entry.logged;
    if (opts.markShortCircuitLogged) entry.logged = true;
    return { matched: [] as const, shortCircuited: true as const, firstShortCircuit, hostIdsSummary: entry.hostIdsSummary };
  };
  if (!opts.force) { const existing = consumeShortCircuit(); if (existing) return existing; }
  const hasExplicitId = Boolean((opts.envId ?? "").trim() || (opts.runtimeId ?? "").trim());
  const match = (rows: readonly T[]) => {
    const exact = hasExplicitId ? rows.filter((r) => matchesPairedHostIdByExactId(r.hostId, opts.envId, opts.runtimeId)) : [];
    return exact.length > 0 ? exact : rows.filter((r) => matchesPairedHostIdByName(r.hostId, opts.envName, !hasExplicitId));
  };
  const fetchFresh = async (): Promise<readonly T[]> => {
    const epochBefore = envState.hostApiWorkspaceCacheEpoch;
    const listed = await withCallTimeout(callHost(opts.hostApi, opts.method, {}), opts.timeoutMs, opts.method);
    const rawList = listed && opts.listKey in listed ? (listed as Record<string, readonly T[] | undefined>)[opts.listKey] : undefined;
    const rows = (rawList ?? []).filter(opts.isValid);
    if (envState.hostApiWorkspaceCacheEpoch === epochBefore) {
      opts.cache.set(opts.hostApi, { epoch: epochBefore, atMs: Date.now(), rows });
      if (rows.length > 0 && !rows.some((r) => isPairedHostApiWorkspaceHost(r.hostId))) opts.noPairedCache.set(opts.hostApi, { epoch: epochBefore, hostIdsSummary: summarizeRowHostIds(rows), logged: false });
      else opts.noPairedCache.delete(opts.hostApi);
    }
    return rows;
  };
  const cached = !opts.force ? opts.cache.get(opts.hostApi) : undefined;
  const cacheValid = Boolean(cached && cached.epoch === envState.hostApiWorkspaceCacheEpoch && Date.now() - cached.atMs < HOST_API_WORKSPACES_TTL_MS);
  const initialRows = cacheValid ? cached!.rows : await fetchFresh();
  const afterInitial = consumeShortCircuit();
  if (afterInitial) return afterInitial;
  let matched = match(initialRows);
  if (matched.length === 0 && cacheValid) {
    const refreshed = await fetchFresh();
    const afterRefresh = consumeShortCircuit();
    if (afterRefresh) return afterRefresh;
    matched = match(refreshed);
  }
  return { matched };
}

export function enrichProjectsWithWorktrees(
  projects: ReadonlyArray<{ readonly id?: string; readonly name?: string; readonly kind?: string; readonly path?: string; readonly hidden?: boolean }>,
  worktrees: readonly { readonly path?: string; readonly projectId?: string | null; readonly project?: string | null }[],
  opts: { readonly extraHiddenPaths?: readonly string[]; readonly isInvalidWorktree?: (path: string) => boolean; readonly resolvePrimaryRoot?: (path: string) => string | null } = {},
): { readonly repos: readonly RepoOptionView[]; readonly hiddenPaths: readonly string[]; readonly ambiguousNames: readonly string[]; readonly coveredPaths: ReadonlySet<string> } {
  const rawName = (p: { readonly name?: string; readonly path?: string }) => p.name?.trim().toLowerCase() || (p.path ? (pathSegments(p.path).pop() ?? "").toLowerCase() : "");
  const nameCounts = new Map<string, number>();
  for (const p of projects) { const rn = rawName(p); if (rn) nameCounts.set(rn, (nameCounts.get(rn) ?? 0) + 1); }
  const [hiddenIds, hiddenUniqueNames, seenHiddenKeys, coveredPaths, hiddenPathsRaw] = [new Set<string>(), new Set<string>(), new Set<string>(), new Set<string>(), [] as string[]];
  const addHidden = (rawPath: string | undefined) => {
    if (!rawPath?.trim()) return;
    const k = normRepoPathKey(rawPath);
    if (!k) return;
    coveredPaths.add(k);
    if (!seenHiddenKeys.has(k)) { seenHiddenKeys.add(k); hiddenPathsRaw.push(rawPath); }
  };
  const [idByPath, uniqueNameByPath] = [new Map<string, string>(), new Map<string, string>()];
  for (const p of projects) {
    const [rn, pid] = [rawName(p), (p.id ?? "").trim()];
    const isUnique = Boolean(rn && nameCounts.get(rn) === 1);
    if (p.hidden === true || p.kind === "folder") { if (pid) hiddenIds.add(pid); addHidden(p.path); if (isUnique) hiddenUniqueNames.add(rn); }
    else if (p.path) { const pk = normRepoPathKey(p.path); if (pk) coveredPaths.add(pk); if (pid) idByPath.set(pk, pid); if (isUnique) uniqueNameByPath.set(pk, rn); }
  }
  for (const hp of opts.extraHiddenPaths ?? []) addHidden(hp);
  const [wsByProjectId, wsByPrimaryNorm, wsByUniqueName] = [new Map<string, string[]>(), new Map<string, string[]>(), new Map<string, string[]>()];
  const pushTo = (map: Map<string, string[]>, key: string, val: string) => { const list = map.get(key) ?? []; list.push(val); map.set(key, list); };
  for (const w of worktrees) {
    if (!w.path) continue;
    if (opts.isInvalidWorktree?.(w.path)) { addHidden(w.path); continue; }
    const [normW, pid, primary] = [normRepoPathKey(w.path), (w.projectId ?? "").trim(), opts.resolvePrimaryRoot ? opts.resolvePrimaryRoot(w.path) : null];
    const normPrimary = primary ? normRepoPathKey(primary) : "";
    const effectiveName = (w.project ?? "").trim().toLowerCase() || (!pid && !normPrimary && isNestedWorktreePath(w.path) ? inferWorktreeProjectName({ path: w.path }).toLowerCase() : "");
    if ((pid && hiddenIds.has(pid)) || (normPrimary && seenHiddenKeys.has(normPrimary)) || seenHiddenKeys.has(normW) || (!pid && !normPrimary && effectiveName && hiddenUniqueNames.has(effectiveName))) { addHidden(w.path); continue; }
    if (pid) pushTo(wsByProjectId, pid, w.path);
    if (normPrimary) pushTo(wsByPrimaryNorm, normPrimary, w.path);
    if (!pid && !normPrimary && effectiveName && nameCounts.get(effectiveName) === 1) pushTo(wsByUniqueName, effectiveName, w.path);
  }
  const repos = normalizeProjectListToRepos(projects).map((r) => {
    const rk = normRepoPathKey(r.path);
    const [pid, uniqueName] = [idByPath.get(rk), uniqueNameByPath.get(rk)];
    const aliases = dedupeAliasPaths(r.path, [...(r.aliasPaths ?? []), ...(pid ? (wsByProjectId.get(pid) ?? []) : []), ...(rk ? (wsByPrimaryNorm.get(rk) ?? []) : []), ...(uniqueName ? (wsByUniqueName.get(uniqueName) ?? []) : [])]);
    for (const a of aliases ?? []) { const na = normRepoPathKey(a); if (na) coveredPaths.add(na); }
    return aliases ? { ...r, aliasPaths: aliases } : r;
  });
  return { repos, hiddenPaths: hiddenPathsRaw, ambiguousNames: Array.from(nameCounts.entries()).filter(([, c]) => c > 1).map(([n]) => n), coveredPaths };
}

const fetchHostApiWorkspaces = (
  hostApi: HostApiBridge,
  envName: string,
  envId: string | null | undefined,
  timeoutMs: number,
  opts: { readonly runtimeId?: string | null; readonly force?: boolean; readonly markShortCircuitLogged?: boolean },
) =>
  fetchHostApiMatchedRows({
    hostApi,
    cache: hostApiWorkspaceCache,
    noPairedCache: hostApiNoPairedWorkspaces,
    method: "workspace.list",
    listKey: "workspaces",
    isValid: (w) => Boolean(w?.id && w.path),
    envName,
    envId,
    runtimeId: opts.runtimeId,
    timeoutMs,
    force: opts.force,
    markShortCircuitLogged: opts.markShortCircuitLogged,
  });

export async function resolvePairedEnvViaHostApi(
  hostApi: HostApiBridge, envName: string, envId?: string | null, timeoutMs = 10_000, opts: { readonly runtimeId?: string | null; readonly force?: boolean } = {},
): Promise<{ readonly ok: true; readonly wt: HostApiPairedWorktree } | { readonly ok: false; readonly reason: string; readonly shortCircuited?: boolean; readonly firstShortCircuit?: boolean }> {
  if (!hasHostMethod(hostApi, "workspace.list")) return { ok: false, reason: "workspace.list not supported by host" };
  try {
    const fetched = await fetchHostApiWorkspaces(hostApi, envName, envId, timeoutMs, { ...opts, markShortCircuitLogged: true });
    if (fetched.shortCircuited) return { ok: false, reason: `workspace.list has no paired host workspaces (hostIds: ${fetched.hostIdsSummary})`, shortCircuited: true, firstShortCircuit: fetched.firstShortCircuit };
    if (fetched.matched.length === 0) return { ok: false, reason: `workspace.list returned no workspaces for ${envName}` };
    const parsed = parsePairedEnvWorktrees({ result: { worktrees: fetched.matched.map((w) => ({ ...w, id: w.id!, path: w.path!, ...(w.name ? { displayName: w.name } : {}), project: w.project ?? null, branch: w.branch ?? null })) } }, null);
    return parsed ? { ok: true, wt: { ...parsed, workspaceId: parsed.selector.replace(/^id:/, "") } } : { ok: false, reason: `workspace.list workspaces for ${envName} missing id/path` };
  } catch (err) { return { ok: false, reason: `workspace.list failed: ${extractExecErrorDetail(err)}` }; }
}

export async function listPairedEnvProjectsViaHostApi(
  hostApi: HostApiBridge,
  envName: string,
  envId?: string | null,
  timeoutMs = 10_000,
  opts: { readonly runtimeId?: string | null; readonly force?: boolean } = {},
): Promise<
  | {
      readonly ok: true;
      readonly repos: readonly RepoOptionView[];
      readonly hiddenPaths: readonly string[];
      readonly ambiguousNames: readonly string[];
      readonly worktrees: readonly PairedEnvWorktreeEntry[];
      readonly authoritative: boolean;
    }
  | { readonly ok: false; readonly reason: string }
> {
  if (!hasHostMethod(hostApi, "project.list")) return { ok: false, reason: "project.list not supported by host" };
  try {
    const fetched = await fetchHostApiMatchedRows({ hostApi, cache: hostApiProjectCache, noPairedCache: hostApiNoPairedProjects, method: "project.list", listKey: "projects", isValid: (p) => Boolean(p?.path), envName, envId, runtimeId: opts.runtimeId, timeoutMs, force: opts.force });
    if (fetched.shortCircuited) return { ok: false, reason: "project.list has no paired host projects" };
    if (fetched.matched.length === 0) return { ok: false, reason: `project.list returned no projects for ${envName}` };
    const hostWorkspaces = hasHostMethod(hostApi, "workspace.list") ? (await fetchHostApiWorkspaces(hostApi, envName, envId, timeoutMs, opts).catch(() => ({ matched: [] as const }))).matched : [];
    const { repos, hiddenPaths, ambiguousNames } = enrichProjectsWithWorktrees(fetched.matched, hostWorkspaces);
    return { ok: true, repos, hiddenPaths, ambiguousNames, worktrees: toWorktreeEntries(hostWorkspaces, true), authoritative: true };
  } catch (err) { return { ok: false, reason: `project.list failed: ${extractExecErrorDetail(err)}` }; }
}

export async function listPairedEnvWorktreesAsync(
  envName: string, orcaBin = resolveOrcaCliBin(), runJson: RunOrcaJsonFn = runOrcaJsonAsync, hostCtx: HostApiRemoteContext = {}, opts: { readonly force?: boolean } = {},
): Promise<readonly PairedEnvWorktreeEntry[]> {
  if (hostCtx.hostApi) {
    const viaHost = await resolvePairedEnvViaHostApi(hostCtx.hostApi, envName, hostCtx.envId, 10_000, { runtimeId: hostCtx.runtimeId ?? null, ...(opts.force ? { force: true } : {}) });
    if (viaHost.ok) { if (viaHost.wt.worktrees.length > 0) hostCtx.onWorktrees?.(envName, viaHost.wt.worktrees); return viaHost.wt.worktrees; }
  }
  const refresh = Boolean(opts.force) || envReposStale.delete(envName);
  return (await resolvePairedEnvWorktreeAsync(orcaBin, envName, runJson, refresh, hostCtx.onWorktrees))?.worktrees ?? [];
}

export function canOverlapPairedStatus(envName: string, ctx: HostApiRemoteContext): boolean {
  const { hostApi, envId, runtimeId } = ctx;
  if (envId && forwardDirectory(runtimeId)) return true;
  if (hostApi && hasHostMethod(hostApi, "workspace.list") && hostApiNoPairedWorkspaces.get(hostApi)?.epoch !== envState.hostApiWorkspaceCacheEpoch) {
    const cached = hostApiWorkspaceCache.get(hostApi);
    if (!cached || cached.epoch !== envState.hostApiWorkspaceCacheEpoch || Date.now() - cached.atMs >= HOST_API_WORKSPACES_TTL_MS) return false;
    return cached.rows.some((row) => envId || runtimeId
      ? matchesPairedHostIdByExactId(row.hostId, envId, runtimeId)
      : matchesPairedHostIdByName(row.hostId, envName));
  }
  if (envReposStale.has(envName)) return false;
  const cached = envWorktreeCache.get(envName);
  if (!cached?.selector) return false;
  const stamp = environmentsConfigFingerprint();
  return stamp === null || stamp === cached.stamp;
}

export async function listPairedEnvReposWithMetaAsync(
  envName: string, orcaBin = resolveOrcaCliBin(), runJson: RunOrcaJsonFn = runOrcaJsonAsync, hostCtx: HostApiRemoteContext = {},
): Promise<{ readonly repos: readonly RepoOptionView[]; readonly hiddenPaths: readonly string[]; readonly ambiguousNames: readonly string[]; readonly fromWorkspaceFallback: boolean }> {
  if (hostCtx.hostApi) {
    const viaProjects = await listPairedEnvProjectsViaHostApi(hostCtx.hostApi, envName, hostCtx.envId, 10_000, { runtimeId: hostCtx.runtimeId ?? null });
    if (viaProjects.ok && viaProjects.authoritative) {
      if (viaProjects.worktrees.length > 0) hostCtx.onWorktrees?.(envName, viaProjects.worktrees);
      return { repos: viaProjects.repos, hiddenPaths: viaProjects.hiddenPaths, ambiguousNames: viaProjects.ambiguousNames, fromWorkspaceFallback: false };
    }
    const viaHost = await resolvePairedEnvViaHostApi(hostCtx.hostApi, envName, hostCtx.envId, 10_000, { runtimeId: hostCtx.runtimeId ?? null });
    if (viaHost.ok) {
      if (viaHost.wt.worktrees.length > 0) hostCtx.onWorktrees?.(envName, viaHost.wt.worktrees);
      return { repos: viaHost.wt.repos, hiddenPaths: viaHost.wt.hiddenPaths ?? [], ambiguousNames: [], fromWorkspaceFallback: true };
    }
  }
  const [refresh, stamp] = [envReposStale.delete(envName), environmentsConfigFingerprint()];
  const cachedMeta = !refresh ? envProjectSetupsCache.get(envName) : undefined;
  if (cachedMeta && (stamp === null || cachedMeta.stamp === stamp)) {
    const cachedWt = envWorktreeCache.get(envName);
    if (cachedWt && cachedWt.worktrees.length > 0) hostCtx.onWorktrees?.(envName, cachedWt.worktrees);
    return { repos: cachedMeta.repos, hiddenPaths: cachedMeta.hiddenPaths, ambiguousNames: cachedMeta.ambiguousNames, fromWorkspaceFallback: cachedMeta.fromWorkspaceFallback };
  }
  const epoch = envState.hostApiWorkspaceCacheEpoch;
  const canStore = () => epoch === envState.hostApiWorkspaceCacheEpoch && environmentsConfigFingerprint() === stamp;
  const worktrees = resolvePairedEnvWorktreeAsync(orcaBin, envName, runJson, refresh, hostCtx.onWorktrees);
  try {
    const setupRaw = (await discover(orcaBin, envName, runJson, "project", stamp)) as {
      readonly result?: {
        readonly setups?: ReadonlyArray<{
          readonly id?: string; readonly projectId?: string; readonly hostId?: string | null; readonly path?: string;
          readonly displayName?: string; readonly kind?: string; readonly projectKind?: string; readonly hidden?: boolean; readonly setupState?: string;
        }>;
      };
    };
    const setups = (setupRaw?.result?.setups ?? []).filter((s) => Boolean(s?.path) && (!s.hostId || s.hostId === "local") && s.setupState !== "missing");
    if (setups.length > 0) {
      const wtInfo = await worktrees;
      const { repos, hiddenPaths, ambiguousNames } = enrichProjectsWithWorktrees(
        setups.map((s) => ({
          ...(s.projectId || s.id ? { id: s.projectId ?? s.id! } : {}),
          ...(s.displayName ? { name: s.displayName } : {}),
          ...(s.kind || s.projectKind ? { kind: s.kind ?? s.projectKind! } : {}),
          ...(s.hidden !== undefined ? { hidden: s.hidden } : {}),
          ...(s.path ? { path: s.path } : {}),
        })),
        wtInfo?.projectWorktrees ?? [],
        { extraHiddenPaths: wtInfo?.hiddenPaths ?? [] },
      );
      const setupsMeta = { repos, hiddenPaths, ambiguousNames, fromWorkspaceFallback: false };
      if (canStore()) envProjectSetupsCache.set(envName, { ...setupsMeta, stamp });
      return setupsMeta;
    }
  } catch {}
  const wtFallback = await worktrees;
  const fallbackMeta = { repos: wtFallback?.repos ?? [], hiddenPaths: wtFallback?.hiddenPaths ?? [], ambiguousNames: [] as readonly string[], fromWorkspaceFallback: true };
  if (wtFallback && canStore()) envProjectSetupsCache.set(envName, { ...fallbackMeta, stamp });
  return fallbackMeta;
}

export async function listWorktreeAgentsAsync(worktree = "current", orcaBin = resolveOrcaCliBin(), runJson: RunOrcaJsonFn = runOrcaJsonAsync): Promise<readonly OrcaWorktreeAgent[]> {
  try { return parseWorktreeAgents(JSON.stringify(await runJson(orcaBin, ["agent", "list", "--worktree", worktree], 10_000))); } catch { return []; }
}
