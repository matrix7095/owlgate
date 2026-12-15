import { plugin, read, set } from "orca";
import { STATUSBAR_SCRIPT_POLL_MS } from "../host-capabilities.js";
import { m } from "../i18n/index.js";
import type {
  V1ConfigShowResponse, V1DiagnosticsListResponse, V1GuidanceStatusResponse,
  V1ModelsListResponse, V1PanelSnapshot, V1QuotasListResponse,
} from "../v1-panel-service.js";
import { normalizeWorktreePath } from "../worktree-path.js";
import { isLaneBusy, isRepoFallbackInvalidated, scopedCacheKey } from "./config-save.js";
import { GLOBAL_SCOPE, sameScopePath } from "./policy-draft.js";
import { alias, traceSwitch } from "./sync-trace.js";
import { applySnapshot } from "./panel-snapshot.js";
import {
  applyScopedHit, cachedDiagByHost, clearAutoFollowRefresh,
  clearRemoteAgentRefresh, clearTimer, curHost, curLocale, curScopeRaw,
  diagStateAtom, draftAtom, errMsg, guidanceCache, guidanceStateAtom,
  hasAutoRefreshDelegationScript, hasRunningPipeline, isFreshAge, isHostSnap, isPanelVisible, isSettingsTabActive,
  lastFetchErrorAtom, liveSnapshotAtom, loadingAtom, LOADING_INDICATOR_DELAY_MS,
  lookupCachedScopedPolicy, modelsAtom, modelsCache, modelsStateAtom,
  normalizeSettingsTab, PANEL_GUIDANCE_TTL_MS, PANEL_MODEL_TTL_MS,
  PANEL_QUOTA_TTL_MS, quotasCache, quotasStateAtom, readDisplayedSnapshot,
  previewAtom, refreshingAtom, rememberScopedPolicy, REMOTE_AGENT_DEBOUNCE_MS,
  REMOTE_AGENT_MIN_INTERVAL_MS, REQ_TIMEOUT_MS,
  scopedLoadingAtom, scopedMatches, scopedPolicyAtom, selectedRepoAtom, seqs,
  setTimer, settingsTabAtom, SNAPSHOT_FRESHNESS_TTL_MS, staleSnapshotAtom,
  syncDraftFromPolicy, syncEmptyWorktreePreview, timerRuntime, timers,
  type SettingsTab,
} from "./panel-store.js";

export function scheduleDelayedLoading(seq: number, hostId: string): void {
  clearTimer("loading");
  if (isHostSnap(readDisplayedSnapshot(), hostId)) return;
  setTimer("loading", () => {
    if (seq === seqs.snapshot && curHost() === hostId && !isHostSnap(readDisplayedSnapshot(), hostId)) set(loadingAtom, true);
  }, LOADING_INDICATOR_DELAY_MS);
}

export function syncWorkerActiveHost(hostId: string, repoRoot?: string | null): void {
  void plugin.request("v1.activeHost.set", { hostId, ...(repoRoot ? { repoRoot } : {}) }, { timeoutMs: 3_000 }).catch(() => {});
}

export function scheduleRemoteAgentRefresh(expectedHostId?: string, changed = false): void {
  if (!isPanelVisible()) return;
  const host = curHost();
  if (host === "local" || (expectedHostId && expectedHostId !== host) || (!changed && timers.agentRefresh !== undefined)) return;
  const waitForCooldown = timerRuntime.lastRemoteRefreshAtMs > 0
    ? Math.max(0, timerRuntime.lastRemoteRefreshAtMs + REMOTE_AGENT_MIN_INTERVAL_MS - Date.now())
    : 0;
  const delayMs = changed ? Math.max(150, timerRuntime.lastRemoteRefreshAtMs + 1000 - Date.now()) : Math.max(REMOTE_AGENT_DEBOUNCE_MS, waitForCooldown);
  setTimer("agentRefresh", () => {
    if (!isPanelVisible() || curHost() !== host) return;
    if (read(refreshingAtom)) { timerRuntime.agentRefreshDeferred = true; timerRuntime.statusChangeDeferred ||= changed; return; }
    void refreshSnapshot(undefined, false, { silent: true });
  }, delayMs);
}

export function resolveWorktreeDisplayName(path: string, explicitDisplayName?: string | null, snap?: V1PanelSnapshot | null): string {
  const trimmed = explicitDisplayName?.trim();
  if (trimmed) return trimmed;
  const norm = normalizeWorktreePath(path);
  const matched = norm ? snap?.repos?.find((r) => normalizeWorktreePath(r.path) === norm) : undefined;
  if (matched?.name) return matched.name;
  const parts = norm.split("/").filter(Boolean);
  return parts[parts.length - 1] ?? path;
}

function needsModelRefresh(hostId: string): boolean {
  const ms = read(modelsStateAtom);
  if (ms.loading && ms.hostId === hostId) return false;
  return ms.hostId !== hostId || ms.fetchedAt === null || Date.now() - ms.fetchedAt >= PANEL_MODEL_TTL_MS;
}

function cleanCatalogWarningLine(raw: string): string {
  const trimmed = raw.trim();
  const match = /^([a-z0-9_-]+)\s*[:：]\s*(.+)$/i.exec(trimmed);
  if (!match) return trimmed;
  const prefix = match[1]!;
  let rest = match[2]!.trim();
  const dupRe = new RegExp(`^${prefix.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*[:：]\\s*`, "i");
  while (dupRe.test(rest)) rest = rest.replace(dupRe, "").trim();
  return `${prefix}: ${rest}`;
}

export function parseCatalogWarnings(res: V1ModelsListResponse | null | undefined): readonly string[] {
  if (!res) return [];
  if (Array.isArray(res.warnings) && res.warnings.length > 0) return res.warnings.map(cleanCatalogWarningLine).filter(Boolean);
  if (typeof res.error === "string" && res.error.trim()) return res.error.split(";").map(cleanCatalogWarningLine).filter(Boolean);
  return [];
}

export function hydrateScopeFromCache(hostId: string, scopeKey: string, snap: V1PanelSnapshot | null, opts: { readonly deferLoad?: boolean; readonly preserveDirty?: boolean } = {}): boolean {
  const hit = lookupCachedScopedPolicy(hostId, scopeKey, snap);
  if (hit) {
    applyScopedHit(hostId, scopeKey, hit.policy, Boolean(opts.preserveDirty));
    if (!opts.deferLoad && !isFreshAge(hit.fetchedAtMs)) void loadScopedPolicy(scopeKey, { silent: true, preserveDirty: true });
    return true;
  }
  set(scopedPolicyAtom, null);
  set(scopedLoadingAtom, true);
  if (!opts.deferLoad) void loadScopedPolicy(scopeKey, opts.preserveDirty ? { preserveDirty: true } : {});
  return false;
}

export async function loadScopedPolicy(
  scopeKey: string,
  opts: { readonly preserveDirty?: boolean; readonly silent?: boolean; readonly skipCache?: boolean } = {},
): Promise<void> {
  const hostId = curHost(), seq = ++seqs.scoped, isGlobal = scopeKey === GLOBAL_SCOPE;
  const laneKey = scopedCacheKey(hostId, scopeKey), globalLaneKey = scopedCacheKey(hostId, GLOBAL_SCOPE);
  const globalInFlightAtStart = isLaneBusy(globalLaneKey);
  const keepDirty = () => { const d = read(draftAtom); return Boolean(opts.preserveDirty && d.dirty && d.scope === scopeKey); };
  if (!opts.silent) set(scopedLoadingAtom, true);
  try {
    const res = await plugin.request<V1ConfigShowResponse | null>(
      "v1.config.show",
      {
        hostId, scope: isGlobal ? "global" : "repo",
        ...(!isGlobal ? { repoRoot: scopeKey } : {}),
        ...(!opts.skipCache && !(!isGlobal && globalInFlightAtStart) ? { maxAgeMs: SNAPSHOT_FRESHNESS_TTL_MS } : {}),
      },
      { timeoutMs: REQ_TIMEOUT_MS },
    );
    if (res?.policy && res.policy.source !== "error" && (isGlobal || !isLaneBusy(globalLaneKey)) && !isLaneBusy(laneKey)) {
      rememberScopedPolicy(hostId, scopeKey, res.policy);
    }
    if (seq !== seqs.scoped || curHost() !== hostId || curScopeRaw() !== scopeKey) return;
    if (res?.policy) {
      if (isLaneBusy(laneKey)) return;
      set(scopedPolicyAtom, { hostId, scopeKey, policy: res.policy });
      if (!keepDirty()) syncDraftFromPolicy(res.policy, scopeKey, hostId);
      return;
    }
  } catch {} finally {
    if (seq === seqs.scoped) set(scopedLoadingAtom, false);
  }
  const snap = readDisplayedSnapshot();
  const fallback = isGlobal
    ? (snap?.globalPolicy ?? snap?.policy)
    : !isRepoFallbackInvalidated(hostId) && snap?.repoRoot && sameScopePath(snap.repoRoot, scopeKey) ? snap.policy : undefined;
  if (seq === seqs.scoped && fallback && curHost() === hostId && curScopeRaw() === scopeKey && !isLaneBusy(laneKey) && !keepDirty()) {
    syncDraftFromPolicy(fallback, scopeKey, hostId);
  }
}

export async function loadDiagnostics(): Promise<void> {
  const hostId = curHost(), seq = ++seqs.diag, prev = read(diagStateAtom);
  set(diagStateAtom, prev.hostId === hostId ? { ...prev, loading: true } : { hostId, loading: true, count: 0, warnCount: 0, reportText: "" });
  try {
    const res = await plugin.request<V1DiagnosticsListResponse>("diagnostics.list", { hostId }, { timeoutMs: 10_000 });
    if (seq !== seqs.diag || curHost() !== hostId) return;
    if (res && typeof res.reportText === "string") {
      const entries = Array.isArray(res.entries) ? res.entries : [];
      const count = entries.length, warnCount = entries.filter((e) => e.level === "warn" || e.level === "error").length;
      const reportText = res.reportText;
      cachedDiagByHost.set(hostId, { count, warnCount, reportText });
      set(diagStateAtom, { hostId, loading: false, count, warnCount, reportText });
      return;
    }
  } catch {}
  if (seq === seqs.diag && curHost() === hostId) set(diagStateAtom, { ...read(diagStateAtom), hostId, loading: false });
}

export async function loadGuidanceStatus(force = false): Promise<void> {
  const hostId = curHost(), cached = guidanceCache.get(hostId);
  if (!force && cached && isFreshAge(cached.fetchedAtMs, PANEL_GUIDANCE_TTL_MS)) {
    set(guidanceStateAtom, { hostId, loading: false, status: cached.status, error: null });
    return;
  }
  const seq = ++seqs.guidance, prev = read(guidanceStateAtom);
  set(guidanceStateAtom, { hostId, loading: true, status: prev.hostId === hostId ? prev.status : (cached?.status ?? null), error: null });
  try {
    const res = await plugin.request<V1GuidanceStatusResponse>("v1.guidance.status", { hostId, ...(force ? { force: true } : {}) }, { timeoutMs: REQ_TIMEOUT_MS });
    if (res?.ok && res.status) guidanceCache.set(hostId, { status: res.status, fetchedAtMs: Date.now() });
    if (seq !== seqs.guidance || curHost() !== hostId) return;
    set(guidanceStateAtom, res?.ok && res.status ? { hostId, loading: false, status: res.status, error: null } : { hostId, loading: false, status: null, error: res?.error ?? m.guidance_load_failed({}, { locale: curLocale() }) });
  } catch (err) {
    if (seq === seqs.guidance && curHost() === hostId) set(guidanceStateAtom, { hostId, loading: false, status: null, error: errMsg(err, m.guidance_load_failed({}, { locale: curLocale() })) });
  }
}

export async function loadModels(force = false): Promise<void> {
  const hostId = curHost(), seq = ++seqs.models, prev = read(modelsStateAtom);
  set(modelsStateAtom, { hostId, loading: true, fetchedAt: prev.hostId === hostId ? prev.fetchedAt : null, warnings: prev.hostId === hostId ? prev.warnings : [], error: null });
  try {
    const res = await plugin.request<V1ModelsListResponse>("v1.models.list", { hostId, force }, { timeoutMs: REQ_TIMEOUT_MS });
    if (seq !== seqs.models || curHost() !== hostId) return;
    const list = Array.isArray(res?.models) ? res.models : [], warnings = parseCatalogWarnings(res), fetchedAt = Date.now();
    const error = warnings.length > 0 ? warnings.join("; ") : null;
    modelsCache.set(hostId, { models: list, fetchedAt, warnings, error });
    set(modelsAtom, list);
    set(modelsStateAtom, { hostId, loading: false, fetchedAt, warnings, error });
  } catch (err) {
    if (seq !== seqs.models || curHost() !== hostId) return;
    const msg = errMsg(err, m.notice_models_failed({}, { locale: curLocale() }));
    set(modelsStateAtom, { hostId, loading: false, fetchedAt: Date.now(), warnings: [msg], error: msg });
  }
}

export async function loadQuotas(force = false): Promise<void> {
  const hostId = curHost(), cached = quotasCache.get(hostId);
  if (!force && cached && isFreshAge(cached.fetchedAt, PANEL_QUOTA_TTL_MS)) {
    set(quotasStateAtom, { hostId, loading: false, fetchedAt: cached.fetchedAt, agents: cached.agents, installedAgents: cached.installedAgents ?? [], error: null });
    return;
  }
  const seq = ++seqs.quotas, prev = read(quotasStateAtom);
  set(quotasStateAtom, {
    hostId, loading: true,
    fetchedAt: prev.hostId === hostId ? prev.fetchedAt : (cached?.fetchedAt ?? null),
    agents: prev.hostId === hostId ? prev.agents : (cached?.agents ?? []),
    installedAgents: prev.hostId === hostId ? prev.installedAgents : (cached?.installedAgents ?? []),
    error: null,
  });
  try {
    const res = await plugin.request<V1QuotasListResponse>("v1.quotas.list", { hostId, ...(force ? { force: true } : {}) }, { timeoutMs: REQ_TIMEOUT_MS });
    if (seq !== seqs.quotas || curHost() !== hostId) return;
    const fetchedAt = Date.now();
    if (res?.ok) {
      const agents = Array.isArray(res.agents) ? res.agents : [];
      const installedAgents = Array.isArray(res.installedAgents)
        ? res.installedAgents.filter((x): x is string => typeof x === "string" && x.trim().length > 0).map((x) => x.trim().toLowerCase())
        : [];
      quotasCache.set(hostId, { agents, installedAgents, fetchedAt });
      set(quotasStateAtom, { hostId, loading: false, fetchedAt, agents, installedAgents, error: null });
      return;
    }
    set(quotasStateAtom, {
      hostId, loading: false, fetchedAt,
      agents: prev.hostId === hostId ? prev.agents : (cached?.agents ?? []),
      installedAgents: prev.hostId === hostId ? prev.installedAgents : (cached?.installedAgents ?? []),
      error: res?.error ?? m.quota_unavailable({}, { locale: curLocale() }),
    });
  } catch (err) {
    if (seq !== seqs.quotas || curHost() !== hostId) return;
    set(quotasStateAtom, { ...read(quotasStateAtom), hostId, loading: false, error: errMsg(err, m.quota_unavailable({}, { locale: curLocale() })) });
  }
}

export function hydrateSettingsSubTab(subTab: SettingsTab, hostId: string, forceModels: boolean): void {
  if (subTab === "review") {
    if (forceModels || needsModelRefresh(hostId)) void loadModels(false);
    void loadQuotas(false);
  } else {
    void loadDiagnostics();
    void loadGuidanceStatus();
  }
}

export function hydrateSettingsAfterLiveSnap(hostId: string, liveSnap: V1PanelSnapshot | null): void {
  if (!isSettingsTabActive()) return;
  const curScope = curScopeRaw();
  if (liveSnap && !liveSnap.cliMissing && !liveSnap.dataStale && !(curScope === GLOBAL_SCOPE && liveSnap.globalPolicy)) {
    const curDraft = read(draftAtom);
    const silent = Boolean((curDraft.dirty && curDraft.scope === curScope) || scopedMatches(read(scopedPolicyAtom), hostId, curScope));
    void loadScopedPolicy(curScope, { preserveDirty: true, ...(silent ? { silent: true } : {}) });
  }
  hydrateSettingsSubTab(normalizeSettingsTab(read(settingsTabAtom)), hostId, false);
}

export async function refreshSnapshot(
  repoOverride?: string | null,
  force = false,
  opts: { readonly silent?: boolean; readonly maxAgeMs?: number } = {},
): Promise<V1PanelSnapshot | null> {
  clearAutoFollowRefresh();
  const hostId = curHost(), seq = ++seqs.snapshot, started = Date.now();
  if (hostId !== "local") { clearRemoteAgentRefresh(); timerRuntime.lastRemoteRefreshAtMs = Date.now(); }
  set(refreshingAtom, true);
  if (!opts.silent && !isHostSnap(readDisplayedSnapshot(), hostId)) scheduleDelayedLoading(seq, hostId);
  try {
    const repoRoot = repoOverride !== undefined ? repoOverride : read(selectedRepoAtom) || null;
    traceSwitch(hostId, `read #${seq} repo=${alias(hostId, repoRoot)} mode=${force ? "manual" : opts.silent ? "background" : "live"}`);
    const snap = await plugin.request<V1PanelSnapshot>(
      "v1.snapshot",
      {
        hostId, ...(repoRoot ? { repoRoot } : {}), ...(force ? { force: true } : {}),
        ...(hostId !== "local" && repoRoot && !isHostSnap(readDisplayedSnapshot(), hostId) ? { previewId: seq } : {}),
        ...(!force && typeof opts.maxAgeMs === "number" && opts.maxAgeMs > 0 ? { maxAgeMs: opts.maxAgeMs } : {}),
      },
      { timeoutMs: REQ_TIMEOUT_MS },
    );
    const obsolete = seq !== seqs.snapshot || curHost() !== hostId;
    traceSwitch(hostId, `reply #${seq} ${Date.now() - started}ms result=${obsolete ? "superseded" : !snap ? "empty" : snap.hostId !== hostId ? "wrong-host" : snap.hostError ? "error" : snap.dataStale ? "stale" : "ok"}`);
    if (obsolete) return null;
    if (!snap || snap.hostId !== hostId) throw new Error(m.notice_load_failed({}, { locale: curLocale() }));
    applySnapshot(snap, false);
    if (repoRoot && snap.repoRoot !== repoRoot) set(selectedRepoAtom, repoRoot);
    if (force) syncEmptyWorktreePreview({ force: true });
    if (force && isSettingsTabActive()) {
      const curScope = curScopeRaw();
      if (!(curScope === GLOBAL_SCOPE && snap?.globalPolicy)) await loadScopedPolicy(curScope, { preserveDirty: true, skipCache: true });
      if (normalizeSettingsTab(read(settingsTabAtom)) === "review") void loadQuotas(true);
    }
    return snap ?? null;
  } catch (err) {
    if (seq !== seqs.snapshot || curHost() !== hostId) {
      traceSwitch(hostId, `failed #${seq} result=superseded`);
      return null;
    }
    const msg = errMsg(err, m.notice_load_failed({}, { locale: curLocale() })), cur = readDisplayedSnapshot();
    traceSwitch(hostId, `failed #${seq} ${Date.now() - started}ms reason=${/timed? ?out|超时/i.test(msg) ? "timeout" : "request"}`);
    if (isHostSnap(cur, hostId)) {
      set(staleSnapshotAtom, true); set(liveSnapshotAtom, false);
    }
    set(lastFetchErrorAtom, msg);
    return null;
  } finally {
    if (seq === seqs.snapshot) {
      clearTimer("loading"); set(loadingAtom, false); set(refreshingAtom, false); set(previewAtom, null);
      if (timerRuntime.agentRefreshDeferred) {
        const changed = timerRuntime.statusChangeDeferred;
        clearRemoteAgentRefresh();
        scheduleRemoteAgentRefresh(hostId, changed);
      }
    }
  }
}

timerRuntime.onKeepAliveTick = () => {
  const h = curHost(), snap = readDisplayedSnapshot();
  if (read(refreshingAtom) || timerRuntime.pendingAutoFollowRefresh) return;
  if (h !== "local" || hasRunningPipeline(snap, h)) {
    void refreshSnapshot(undefined, false, { silent: true });
    return;
  }
  if (hasAutoRefreshDelegationScript(snap, h) && Date.now() - timerRuntime.snapshotReceivedAtMs >= STATUSBAR_SCRIPT_POLL_MS) {
    void refreshSnapshot(undefined, false, { silent: true });
  }
};
