import { atom, env, plugin, read, set, type Atom, type ReadonlyAtom } from "orca";
import { computeQuietWindowRemainingMs } from "../../../kernel/delegation.js";
import type { OrcaAgentQuotaSnapshot } from "../../../ports/orca.js";
import { isDelegationScriptPollingActive, STATUSBAR_SCRIPT_POLL_MS } from "../host-capabilities.js";
import { isLocalePreference, resolveLocale, type LocalePreference, type SupportedLocale } from "../i18n/index.js";
import { isValidPanelSnap as isValidCachedSnap, isValidPolicySummary } from "../policy-utils.js";
import { calibrateCachedSnapshot, isPluginVersionMismatched, pruneSnapshotForPersistence } from "../snapshot-persist.js";
import type {
  GuidanceStatusPayload, HostOptionView, ModelOptionView, PolicySavePatch,
  PolicySummaryView, PolicyTestView, V1PanelSnapshot, WorktreeBadgeConfig,
} from "../v1-panel-service.js";
import { normalizeWorktreePath } from "../worktree-path.js";
import { CLOSED_PICKER, type PickerState } from "./candidate-editor.js";
import { scopedCacheKey } from "./config-save.js";
import { type DelegationScriptDemoId, type LeaseTtlPresetId } from "./delegation.js";
import { IDLE_SCRIPT_TEST, type ScriptTestState } from "./delegation-section.js";
import { type GuidanceHostState } from "./guidance-card.js";
import {
  buildDraftFromPolicy, canonicalizeScopeKey, EMPTY_DRAFT, GLOBAL_SCOPE,
  sameScopePath, type DraftState, type ScopedPolicyEntry,
} from "./policy-draft.js";
import type { NoticeView } from "./primitives.js";
import type { RubricGroup } from "./rubrics.js";
import type { DiagHostState } from "./system-tab.js";
import type { TimelineScope } from "./timeline.js";

export type PanelTab = "timeline" | "settings";
export type SettingsTab = "review" | "system";

export interface ModelsHostState { readonly hostId: string | null; readonly loading: boolean; readonly fetchedAt: number | null; readonly warnings: readonly string[]; readonly error: string | null; }
export interface QuotasHostState { readonly hostId: string | null; readonly loading: boolean; readonly fetchedAt: number | null; readonly agents: readonly OrcaAgentQuotaSnapshot[]; readonly installedAgents: readonly string[]; readonly error: string | null; }
export interface CachedQuotasEntry { readonly agents: readonly OrcaAgentQuotaSnapshot[]; readonly installedAgents: readonly string[]; readonly fetchedAt: number; }
export interface ActiveWorktreeView { readonly hostId: string; readonly workspaceId?: string | null; readonly path: string; readonly repoRoot?: string | null; readonly displayName: string; readonly branch?: string | null; }
export interface PanelHostCacheEntry { readonly snapshot: V1PanelSnapshot; readonly liveAtMs: number | null; }
export interface CachedScopedPolicy { readonly policy: PolicySummaryView; readonly fetchedAtMs: number; }
export interface CachedGuidanceEntry { readonly status: GuidanceStatusPayload; readonly fetchedAtMs: number; }
export type CachedModelsEntry = Omit<ModelsHostState, "hostId" | "loading"> & { readonly models: readonly ModelOptionView[] };
export interface SwitchTrack<T> {
  readonly reqSeq: Map<string, number>; readonly confirmedSeq: Map<string, number>;
  readonly rollback: Map<string, T>; readonly optimistic: Map<string, T>;
}
export interface PanelCheckSeed {
  readonly leaseDrawerOpen?: boolean;
  readonly reviewDrawerOpen?: boolean;
  readonly draftPatch?: Partial<Pick<DraftState, "arbitrateAfter" | "maxRounds" | "rotateRounds" | "rotateTokens">>;
}

export const REQ_TIMEOUT_MS = 60_000, INSTALL_TIMEOUT_MS = 120_000;
export const VISIBLE_KEEPALIVE_MS = 60_000, VISIBLE_REMOTE_TIMELINE_POLL_MS = 15_000;
export const LOCAL_SCRIPT_KEEPALIVE_MS = STATUSBAR_SCRIPT_POLL_MS + 1_000;
export const RUNNING_LOCAL_POLL_MS = 5_000, RUNNING_REMOTE_POLL_MS = 8_000;
export const REMOTE_AGENT_DEBOUNCE_MS = 1_500, REMOTE_AGENT_MIN_INTERVAL_MS = 6_000;
export const PANEL_MODEL_TTL_MS = 600_000, PANEL_GUIDANCE_TTL_MS = 600_000, PANEL_QUOTA_TTL_MS = 120_000;
export const SNAPSHOT_FRESHNESS_TTL_MS = 45_000, LOADING_INDICATOR_DELAY_MS = 150, AUTO_FOLLOW_DEBOUNCE_MS = 600;
const PANEL_HOST_CACHE_MAX = 6, PANEL_SCOPED_POLICY_CACHE_MAX = 16;

const DEFAULT_HOSTS: readonly HostOptionView[] = [{ hostId: "local", label: "Local", kind: "local", reachable: true, stale: false }];
export const PLACEHOLDER_REPO_POLICY: PolicySummaryView = {
  source: "default", path: "", crossFamily: { reviewer: "prefer_cross", oracle: "prefer_cross" },
  review: { arbitrate_after: 3, max_rounds: 6, rotate_after_rounds: 3, rotate_after_tokens: 400_000, timeout_minutes: 30 },
  quota: { agents: {} }, oracleCandidates: [], reviewerCandidates: [], rules: [],
};

export const activeTab = atom<string>("panelTab", "timeline", { persist: "storage" });
export const settingsTabAtom = atom<string>("settingsTab", "review", { persist: "storage" });
export const settingsScopeAtom = atom<string>("settingsScope", GLOBAL_SCOPE, { persist: "storage" });
export const followWorkspaceAtom = atom<boolean>("followWorkspace", true, { persist: "storage" });
export const localePrefAtom = atom<LocalePreference>("panel.locale", "auto", { persist: "storage" });
export const checkSeedAtom = atom<PanelCheckSeed | null>("panel.checkSeed", null, { persist: "storage" });
export const activeWorktreeAtom = atom<ActiveWorktreeView | null>("panel.activeWorktree", null, { persist: "plugin" });
export const listScopeAtom = atom<string>("listScope", "worktree", { persist: "storage" });
export const focusScopeAtom = atom<{ host: string; scope: TimelineScope } | null>(null);
export const returnScopeAtom = atom<TimelineScope | null>(null);
export const pendingHostAtom = atom<string | null>(null);
export const expandedStepAtom = atom<string | null>(null);
export const selectedWorktreeAtom = atom<string | null>(null);
export const emptyPreviewAtom = atom<{ readonly key: string; readonly preview: PolicyTestView | null }>({ key: "", preview: null });
export const conflictRetryAtom = atom<{ readonly hostId: string; readonly scopeKey: string; readonly patch: PolicySavePatch } | null>(null);
export const selectedHostAtom = atom<string>("activeHost", "local", { persist: "storage" });
export const pendingScopeAtom = atom<string | null>(null);
export const scopedLoadingAtom = atom<boolean>(false);
export const scopedPolicyAtom = atom<ScopedPolicyEntry | null>(null);
export const selectedRepoAtom = atom<string>("");
export const knownHostsAtom = atom<readonly HostOptionView[]>(DEFAULT_HOSTS);
export const persistedSnapshotAtom = atom<V1PanelSnapshot | null>("panel.snapshot", null, { persist: "plugin" });
export const snapshotAtom = atom<V1PanelSnapshot | null>(null);
const memorySnapshotWrittenAtom = atom<boolean>(false);
export const displayOverlaySnapshotAtom = atom<V1PanelSnapshot | null>(null);
export const loadingAtom = atom<boolean>(false);
export const previewAtom = atom<{ id: number; preview: V1PanelSnapshot } | null>(null);
export const refreshingAtom = atom<boolean>(false);
export const staleSnapshotAtom = atom<boolean>(false);
export const liveSnapshotAtom = atom<boolean>(false);
export const delegationClockTickAtom = atom<number>(0);
export const lastFetchErrorAtom = atom<string | null>(null);
export const pendingActionAtom = atom<string | null>(null);
export const jumpingStepKeyAtom = atom<string | null>(null);
export const reviewingCaseIdAtom = atom<string | null>(null);
export const leaseDrawerOpenAtom = atom<boolean>(false);
export const leaseTtlPresetAtom = atom<LeaseTtlPresetId>("4h");
export const leaseScopeAtom = atom<"repo" | "global">("repo");
export const scriptTestStateAtom = atom<ScriptTestState>(IDLE_SCRIPT_TEST);
export const scriptDemoOpenAtom = atom<boolean>(false);
export const scriptDemoIdAtom = atom<DelegationScriptDemoId>("weekend");
export const customTzModeAtom = atom<boolean>(false);
export interface RubricsView {
  readonly group: RubricGroup;
  readonly expandedId: string | null;
  readonly usageOpen: boolean;
  readonly helpOpen: boolean;
  readonly newOpen: boolean;
  readonly newSlug: string;
}
const defaultRubricsView: RubricsView = {
  group: "reviewer", expandedId: null, usageOpen: false, helpOpen: false, newOpen: false, newSlug: "",
};
const rubricsViewAtom = atom<{ key: string; view: RubricsView } | null>(null);
export function scopedRubricsView(hostId: string, scope: string) {
  const key = scopedCacheKey(hostId, scope);
  const current = () => {
    const stored = read(rubricsViewAtom);
    return stored?.key === key ? stored.view : defaultRubricsView;
  };
  return {
    view: current(),
    isCurrentScope: () => curHost() === hostId && resolveActiveScope(curScopeRaw(), readDisplayedSnapshot(), hostId, false).scopeKey === scope,
    readNewSlug: () => current().newSlug,
    updateView: (patch: Partial<RubricsView>) => set(rubricsViewAtom, { key, view: { ...current(), ...patch } }),
  };
}
export const worktreeBadgeTipOpenAtom = atom<boolean>(false);
export const cliAutoUpdateTipOpenAtom = atom<boolean>(false);
export const guidanceBusyAtom = atom<string | null>(null);
export const pingingAtom = atom<boolean>(false);
export const checkingUpdateAtom = atom<boolean>(false);
export const configSaveInFlightAtom = atom<number>(0);
export const noticeAtom = atom<NoticeView | null>(null);
export const modelsAtom = atom<readonly ModelOptionView[]>([]);
export const modelsStateAtom = atom<ModelsHostState>({ hostId: null, loading: false, fetchedAt: null, warnings: [], error: null });
export const quotasStateAtom = atom<QuotasHostState>({ hostId: null, loading: false, fetchedAt: null, agents: [], installedAgents: [], error: null });
export const diagStateAtom = atom<DiagHostState>({ hostId: null, loading: false, count: 0, warnCount: 0, reportText: "" });
export const guidanceStateAtom = atom<GuidanceHostState>({ hostId: null, loading: false, status: null, error: null });
export const draftAtom = atom<DraftState>(EMPTY_DRAFT);
export const pickerAtom = atom<PickerState>(CLOSED_PICKER);
const legacyPersistedHostCacheAtom = atom<Record<string, unknown>>("panel.hostCache", {}, { persist: "plugin" });
const panelHostCacheAtom = atom<Record<string, PanelHostCacheEntry>>({});
const guidanceCacheAtom = atom<Record<string, CachedGuidanceEntry>>("panel.guidanceCache", {}, { persist: "plugin" });
export const scopedPolicyCacheAtom = atom<Record<string, CachedScopedPolicy>>("panel.scopedPolicyCache", {}, { persist: "plugin" });
const modelsCacheAtom = atom<Record<string, CachedModelsEntry>>("panel.modelsCache", {}, { persist: "plugin" });
const quotasCacheAtom = atom<Record<string, CachedQuotasEntry>>("panel.quotasCache", {}, { persist: "plugin" });

export function putBoundedRecord<V>(targetAtom: Atom<Record<string, V>>, key: string, value: V, maxEntries: number): void {
  const entries = Object.entries(read(targetAtom)).filter(([k]) => k !== key);
  entries.push([key, value]);
  set(targetAtom, Object.fromEntries(entries.length > maxEntries ? entries.slice(entries.length - maxEntries) : entries));
}
export function deleteRecordKey<V>(targetAtom: Atom<Record<string, V>>, key: string): void {
  const cur = read(targetAtom);
  if (!Object.prototype.hasOwnProperty.call(cur, key)) return;
  set(targetAtom, Object.fromEntries(Object.entries(cur).filter(([k]) => k !== key)));
}

const mkCache = <V,>(a: Atom<Record<string, V>>, max: number) => ({
  get: (k: string): V | undefined => read(a)[k],
  set: (k: string, v: V): void => putBoundedRecord(a, k, v, max),
  del: (k: string): void => deleteRecordKey(a, k),
});
const rawHostCache = mkCache(panelHostCacheAtom, PANEL_HOST_CACHE_MAX);
export const hostCache = {
  ...rawHostCache,
  get: (k: string): PanelHostCacheEntry | undefined => {
    const entry = rawHostCache.get(k);
    if (!entry || !isValidCachedSnap(entry.snapshot)) return undefined;
    return entry;
  },
};
export function purgeLegacyPersistedHostCache(): void {
  const raw = read(legacyPersistedHostCacheAtom);
  if (raw && typeof raw === "object" && Object.keys(raw).length > 0) {
    set(legacyPersistedHostCacheAtom, {});
  }
}
export function readPersistedSnapshot(): V1PanelSnapshot | null {
  const raw = read(persistedSnapshotAtom);
  if (!isValidCachedSnap(raw) || isPluginVersionMismatched(raw)) return null;
  return { ...calibrateCachedSnapshot(raw), persistPruned: true };
}
export function writeSnapshotAtoms(snap: V1PanelSnapshot | null): void {
  set(memorySnapshotWrittenAtom, true);
  set(snapshotAtom, snap);
  set(persistedSnapshotAtom, snap ? pruneSnapshotForPersistence(snap) : null);
}
export function clearMemorySnapshotAtom(): void {
  set(memorySnapshotWrittenAtom, true);
  set(snapshotAtom, null);
}
export const guidanceCache = mkCache(guidanceCacheAtom, PANEL_HOST_CACHE_MAX);
export const modelsCache = mkCache(modelsCacheAtom, PANEL_HOST_CACHE_MAX);
export const quotasCache = mkCache(quotasCacheAtom, PANEL_HOST_CACHE_MAX);

const mkSwitchTrack = <T,>(): SwitchTrack<T> => ({
  reqSeq: new Map(), confirmedSeq: new Map(), rollback: new Map(), optimistic: new Map(),
});
export const pauseTrack = mkSwitchTrack<boolean>();
export const worktreeBadgeTrack = mkSwitchTrack<WorktreeBadgeConfig>();
export const cliAutoUpdateTrack = mkSwitchTrack<boolean>();
export const cachedDiagByHost = new Map<string, { readonly count: number; readonly warnCount: number; readonly reportText: string }>();

export const seqs = { snapshot: 0, hostSwitch: 0, workspaceLookup: 0, hostSwitchApplied: 0, navigation: 0, models: 0, quotas: 0, diag: 0, guidance: 0, scoped: 0 };
export function invalidateNavigation(): void {
  ++seqs.navigation;
  if (read(jumpingStepKeyAtom) !== null) set(jumpingStepKeyAtom, null);
}
export type TimerKey = "loading" | "autoFollow" | "keepAlive" | "agentRefresh" | "delegationTick";
export const timers: Partial<Record<TimerKey, ReturnType<typeof setTimeout> | ReturnType<typeof setInterval>>> = {};
export const timerRuntime = {
  pendingAutoFollowRefresh: null as { readonly hostId: string; readonly switchSeq: number; repoRoot: string | null; readonly silent: boolean; awaitingCache: boolean } | null,
  panelVisibleAtom: null as ReadonlyAtom<boolean> | null,
  keepAliveIntervalMs: null as number | null,
  lastRemoteRefreshAtMs: 0,
  snapshotReceivedAtMs: 0,
  agentRefreshDeferred: false,
  statusChangeDeferred: false,
  dirtyHost: null as string | null,
  emptyPreviewInFlightKey: "",
  onKeepAliveTick: null as (() => void) | null,
};

export function clearTimer(key: TimerKey): void {
  const handle = timers[key];
  if (key === "keepAlive") timerRuntime.keepAliveIntervalMs = null;
  if (handle === undefined) return;
  if (key === "keepAlive") clearInterval(handle);
  else clearTimeout(handle);
  delete timers[key];
}

export function setTimer(key: TimerKey, fn: () => void, ms: number, interval = false): void {
  clearTimer(key);
  const handle = interval ? setInterval(fn, ms) : setTimeout(() => { delete timers[key]; fn(); }, ms);
  if (typeof handle === "object" && handle !== null && "unref" in handle) (handle as { unref?: () => void }).unref?.();
  timers[key] = handle;
}

export const clearAutoFollowRefresh = () => { clearTimer("autoFollow"); timerRuntime.pendingAutoFollowRefresh = null; };
export const clearRemoteAgentRefresh = () => { clearTimer("agentRefresh"); timerRuntime.agentRefreshDeferred = false; timerRuntime.statusChangeDeferred = false; };
export const clearAllTimers = () => {
  invalidateNavigation();
  ++seqs.snapshot; ++seqs.hostSwitch; ++seqs.hostSwitchApplied; ++seqs.workspaceLookup; ++seqs.scoped; ++seqs.diag;
  clearTimer("loading"); clearAutoFollowRefresh();
  clearTimer("keepAlive"); clearRemoteAgentRefresh(); clearTimer("delegationTick");
  timerRuntime.lastRemoteRefreshAtMs = 0; timerRuntime.snapshotReceivedAtMs = 0; timerRuntime.emptyPreviewInFlightKey = "";
};

export const curHost = (): string => read(selectedHostAtom) || "local";
export const curScopeRaw = (): string => read(settingsScopeAtom) || GLOBAL_SCOPE;
export const curLocalePref = (): LocalePreference => {
  const raw = read(localePrefAtom);
  return isLocalePreference(raw) ? raw : "auto";
};
export const curLocale = (): SupportedLocale => resolveLocale(curLocalePref(), env?.locale);
export const syncWorkerLocale = (preference: LocalePreference, locale: SupportedLocale): Promise<unknown> =>
  plugin.request("v1.setLocale", { preference, locale }, { timeoutMs: 3_000 }).catch(() => {});
export const normalizeTab = (raw: string): PanelTab => (raw === "settings" ? "settings" : "timeline");
export const isSettingsTabActive = (): boolean => normalizeTab(read(activeTab)) === "settings";
export const normalizeSettingsTab = (raw: string): SettingsTab => (raw === "system" ? "system" : "review");
export const normalizeListScope = (raw: unknown): TimelineScope => (raw === "project" ? "project" : raw === "host" ? "host" : "worktree");
export const errMsg = (err: unknown, fallback: string): string => (err instanceof Error ? err.message : fallback);
export const isHostSnap = (s: V1PanelSnapshot | null | undefined, hostId: string): s is V1PanelSnapshot => Boolean(isValidCachedSnap(s) && (!s.hostId || s.hostId === hostId));
export const isSnapValid = (s: V1PanelSnapshot | null | undefined): boolean => Boolean(isValidCachedSnap(s) && !s.cliMissing && !s.dataStale && !s.hostError);
export const isFreshAge = (ms: number | null, ttl = SNAPSHOT_FRESHNESS_TTL_MS): boolean =>
  ms !== null && Number.isFinite(ms) && Date.now() - ms >= 0 && Date.now() - ms < ttl;
export const parseSnapMs = (s: Pick<V1PanelSnapshot, "lastSuccessAt" | "refreshedAt">): number => Date.parse(s.lastSuccessAt ?? s.refreshedAt ?? "");
export const scopedMatches = (entry: ScopedPolicyEntry | null, hostId: string, scopeKey: string): entry is ScopedPolicyEntry =>
  Boolean(entry && entry.hostId === hostId && entry.scopeKey === scopeKey);
export const readDisplayedSnapshot = (): V1PanelSnapshot | null => {
  const ov = read(displayOverlaySnapshotAtom);
  if (isValidCachedSnap(ov)) return ov;
  const sn = read(snapshotAtom);
  if (isValidCachedSnap(sn)) return sn;
  if (!read(memorySnapshotWrittenAtom)) {
    const persisted = readPersistedSnapshot();
    if (isHostSnap(persisted, curHost())) return persisted;
  }
  return null;
};
export const clearTransientReceipt = (): void => {
  const cur = read(noticeAtom);
  if (cur && !cur.title && (cur.tone === "success" || cur.tone === "neutral") && !read(conflictRetryAtom)) {
    set(noticeAtom, null);
  }
};

export function isPanelVisible(): boolean {
  if (!timerRuntime.panelVisibleAtom) return false;
  try { return Boolean(read(timerRuntime.panelVisibleAtom)); } catch { return false; }
}

export const hasRunningPipeline = (snap: V1PanelSnapshot | null | undefined, hostId: string): boolean =>
  Boolean(isHostSnap(snap, hostId) && snap.pipelines?.some((p) => p.state === "running"));

export const hasAutoRefreshDelegationScript = (
  snap: V1PanelSnapshot | null | undefined,
  hostId: string,
  nowMs = Date.now(),
): boolean => Boolean(isHostSnap(snap, hostId) && isDelegationScriptPollingActive(snap, nowMs));

export function syncKeepAliveTimer(visible: boolean): void {
  const desiredMs = !visible ? null : (() => {
    const host = curHost(), snapshot = readDisplayedSnapshot(), running = hasRunningPipeline(snapshot, host);
    if (host === "local") {
      if (running) return RUNNING_LOCAL_POLL_MS;
      return hasAutoRefreshDelegationScript(snapshot, host) ? LOCAL_SCRIPT_KEEPALIVE_MS : null;
    }
    if (read(staleSnapshotAtom) || read(lastFetchErrorAtom)) return 10_000;
    if (running && snapshot?.statusSessionMs !== undefined && !snapshot.dataStale) {
      if (snapshot.statusSessionMs < 1_000) return 2_000;
      if (snapshot.statusSessionMs < 3_500) return 4_000;
    }
    if (running) return RUNNING_REMOTE_POLL_MS;
    if (isSettingsTabActive()) return VISIBLE_KEEPALIVE_MS;
    const medianMs = snapshot?.connectionStats?.medianRoundTripMs ?? null;
    return medianMs !== null && medianMs >= 6_000
      ? Math.max(VISIBLE_REMOTE_TIMELINE_POLL_MS, Math.min(VISIBLE_KEEPALIVE_MS, Math.round(medianMs * 3)))
      : VISIBLE_REMOTE_TIMELINE_POLL_MS;
  })();
  if (desiredMs === null) { clearTimer("keepAlive"); return; }
  if (timerRuntime.dirtyHost === curHost()) {
    timerRuntime.dirtyHost = null;
    setTimer("agentRefresh", () => { if (isPanelVisible()) timerRuntime.onKeepAliveTick?.(); }, 100);
  }
  if (timers.keepAlive !== undefined && timerRuntime.keepAliveIntervalMs === desiredMs) return;
  setTimer("keepAlive", () => {
    if (!isPanelVisible()) { clearTimer("keepAlive"); return; }
    timerRuntime.onKeepAliveTick?.();
  }, desiredMs, true);
  timerRuntime.keepAliveIntervalMs = desiredMs;
}

export function patchHostSnapshotsInPlace(
  targetHost: string,
  patchFn: (s: V1PanelSnapshot) => V1PanelSnapshot,
  opts: { readonly includePanelAtoms?: boolean } = {},
): void {
  if (opts.includePanelAtoms ?? curHost() === targetHost) {
    const ov = read(displayOverlaySnapshotAtom);
    if (isHostSnap(ov, targetHost)) set(displayOverlaySnapshotAtom, patchFn(ov));
    const sn = read(snapshotAtom);
    if (isHostSnap(sn, targetHost)) writeSnapshotAtoms(patchFn(sn));
    else if (!read(memorySnapshotWrittenAtom)) {
      const persisted = read(persistedSnapshotAtom);
      if (isHostSnap(persisted, targetHost) && !isPluginVersionMismatched(persisted)) {
        set(persistedSnapshotAtom, pruneSnapshotForPersistence(patchFn(calibrateCachedSnapshot(persisted))));
      }
    }
  }
  const prevCache = hostCache.get(targetHost);
  if (prevCache) hostCache.set(targetHost, { ...prevCache, snapshot: patchFn(prevCache.snapshot) });
}

export function syncDraftFromPolicy(pol: PolicySummaryView, scopeKey = curScopeRaw(), hostId = curHost()): void {
  set(draftAtom, buildDraftFromPolicy(pol, scopeKey, hostId));
  set(customTzModeAtom, false);
}

export function applyScopedHit(hostId: string, scopeKey: string, pol: PolicySummaryView, preserveDirty = false): void {
  set(scopedPolicyAtom, { hostId, scopeKey, policy: pol });
  set(scopedLoadingAtom, false);
  const d = read(draftAtom);
  if (!(preserveDirty && d.dirty && d.scope === scopeKey)) syncDraftFromPolicy(pol, scopeKey, hostId);
}

export function rememberScopedPolicy(hostId: string, scopeKey: string, policy: PolicySummaryView | undefined, fetchedAtMs = Date.now()): void {
  if (policy && policy.source !== "error") putBoundedRecord(scopedPolicyCacheAtom, scopedCacheKey(hostId, scopeKey), { policy, fetchedAtMs }, PANEL_SCOPED_POLICY_CACHE_MAX);
}

export function invalidateHostRepoScopedCache(hostId: string, exceptScopeKey?: string): void {
  const prefix = `${hostId}\0`, globalKey = `${prefix}${GLOBAL_SCOPE}`, keepKey = exceptScopeKey ? scopedCacheKey(hostId, exceptScopeKey) : null;
  const cur = Object.entries(read(scopedPolicyCacheAtom));
  const kept = cur.filter(([key]) => !(key.startsWith(prefix) && key !== globalKey && (!keepKey || key !== keepKey)));
  if (kept.length !== cur.length) set(scopedPolicyCacheAtom, Object.fromEntries(kept));
}

export function lookupCachedScopedPolicy(hostId: string, scopeKey: string, snap?: V1PanelSnapshot | null): CachedScopedPolicy | null {
  const cached = read(scopedPolicyCacheAtom)[scopedCacheKey(hostId, scopeKey)];
  if (cached && isValidPolicySummary(cached.policy)) return cached;
  if (scopeKey === GLOBAL_SCOPE && isHostSnap(snap, hostId) && snap.globalPolicy && snap.globalPolicy.source !== "error" && isValidPolicySummary(snap.globalPolicy)) {
    const parsedAt = parseSnapMs(snap);
    return { policy: snap.globalPolicy, fetchedAtMs: Number.isFinite(parsedAt) ? parsedAt : 0 };
  }
  return null;
}

export function overlayHostCacheForRepo(hostId: string, base: V1PanelSnapshot, requestedRepo: string | null | undefined): V1PanelSnapshot {
  if (!requestedRepo || (base.repoRoot && sameScopePath(base.repoRoot, requestedRepo))) return base;
  const hit = lookupCachedScopedPolicy(hostId, requestedRepo, null);
  return hit && hit.policy.source !== "error"
    ? { ...base, repoRoot: requestedRepo, policy: hit.policy, overlay: true }
    : { ...base, repoRoot: requestedRepo, policy: PLACEHOLDER_REPO_POLICY, overlay: true, policyPlaceholder: true };
}

export function computeDelegationHeaderRemainingMs(
  snap: V1PanelSnapshot | null,
  nowMs: number,
  receivedAtMs: number,
): number | null {
  const del = snap?.delegation;
  if (!snap || !del || del.presence !== "resting") return null;
  const elapsedMs = receivedAtMs > 0 && Number.isFinite(nowMs) ? Math.max(0, nowMs - receivedAtMs) : 0;
  if (del.route === "lease" || del.activeLease) {
    if (typeof del.remainingLeaseMs === "number" && Number.isFinite(del.remainingLeaseMs)) {
      const rem = del.remainingLeaseMs - elapsedMs;
      return rem > 0 ? rem : null;
    }
    if (del.activeLease?.expiresAt) {
      const expMs = Date.parse(del.activeLease.expiresAt);
      const refMs = parseSnapMs(snap);
      const effectiveNow = Number.isFinite(refMs) ? refMs + elapsedMs : nowMs;
      if (Number.isFinite(expMs) && Number.isFinite(effectiveNow)) {
        const rem = expMs - effectiveNow;
        return rem > 0 ? rem : null;
      }
    }
    return null;
  }
  if (del.route === "quiet_window") {
    const rp = del.reasonParams;
    const fromParams = rp && typeof rp["start"] === "string" && typeof rp["end"] === "string" && typeof rp["timezone"] === "string"
      ? { start: rp["start"], end: rp["end"], timezone: rp["timezone"] }
      : null;
    const qw = del.quietWindow ?? snap.policy?.delegation?.quiet_window ?? snap.globalPolicy?.delegation?.quiet_window ?? fromParams;
    const refMs = parseSnapMs(snap);
    const effectiveNow = Number.isFinite(refMs) ? refMs + elapsedMs : nowMs;
    return computeQuietWindowRemainingMs(effectiveNow, qw);
  }
  return null;
}

export function scheduleDelegationCountdownTick(snap: V1PanelSnapshot | null, isStale: boolean): void {
  clearTimer("delegationTick");
  if (!snap || isStale || snap.cliMissing || snap.paused || snap.delegation?.presence !== "resting") return;
  const remMs = computeDelegationHeaderRemainingMs(snap, Date.now(), timerRuntime.snapshotReceivedAtMs);
  if (remMs === null || remMs <= 0) return;
  const mod = remMs % 60_000;
  const waitMs = Math.min(60_000, mod === 0 ? 60_000 : mod) + 50;
  setTimer("delegationTick", () => {
    set(delegationClockTickAtom, read(delegationClockTickAtom) + 1);
    scheduleDelegationCountdownTick(readDisplayedSnapshot(), read(staleSnapshotAtom));
  }, waitMs);
}


export function resolveActiveScope(rawScope: string, snap: V1PanelSnapshot | null, hostId: string, hostChanged: boolean) {
  const draft = read(draftAtom);
  const isRawHidden = Boolean(rawScope !== GLOBAL_SCOPE && snap?.hiddenRepoPaths?.some((h) => sameScopePath(h, rawScope)));
  const dirtyForRawScope = Boolean(!hostChanged && !isRawHidden && draft.dirty && draft.scope === rawScope && draft.baseline?.hostId === hostId);
  const scopeKey = dirtyForRawScope ? rawScope : canonicalizeScopeKey(rawScope, snap?.repos ?? [], snap?.hiddenRepoPaths);
  return { scopeKey, dirtyForRawScope };
}

export function syncEmptyWorktreePreview(opts: { readonly force?: boolean } = {}): void {
  if (normalizeTab(read(activeTab)) !== "timeline" || normalizeListScope(read(listScopeAtom)) !== "worktree") return;
  const hostId = curHost(), rawSnap = readDisplayedSnapshot();
  const snap = isHostSnap(rawSnap, hostId) ? rawSnap : null;
  if (!snap || snap.cliMissing || snap.hostError) return;
  const hosts = snap.hosts?.length ? snap.hosts : read(knownHostsAtom);
  if (read(staleSnapshotAtom) || snap.dataStale || hosts.find((h) => h.hostId === hostId)?.stale) return;
  const activeWt = read(activeWorktreeAtom), selectedWtPath = read(selectedWorktreeAtom);
  const targetPath = selectedWtPath || (activeWt?.hostId === hostId ? activeWt.path : (snap.repoRoot ?? null));
  if (!targetPath) return;
  const targetNorm = normalizeWorktreePath(targetPath);
  if (snap.pipelines?.some((p) => normalizeWorktreePath(p.worktreePath) === targetNorm && p.steps.length > 0)) return;
  const key = `${hostId}::${targetNorm}`;
  if (timerRuntime.emptyPreviewInFlightKey === key) return;
  const cur = read(emptyPreviewAtom);
  if (!opts.force && cur.key === key) return;
  timerRuntime.emptyPreviewInFlightKey = key;
  set(emptyPreviewAtom, { key, preview: !opts.force && cur.key === key ? cur.preview : null });
  void plugin.request<PolicyTestView>(
    "v1.policyTest",
    { hostId, repoRoot: targetPath, ...(opts.force ? { force: true } : {}) },
    { timeoutMs: hostId === "local" ? 8_000 : 25_000 },
  ).then((res) => {
    if (timerRuntime.emptyPreviewInFlightKey === key) timerRuntime.emptyPreviewInFlightKey = "";
    if (read(emptyPreviewAtom).key === key) set(emptyPreviewAtom, { key, preview: res?.ok ? res : null });
  }).catch(() => {
    if (timerRuntime.emptyPreviewInFlightKey === key) timerRuntime.emptyPreviewInFlightKey = "";
    if (read(emptyPreviewAtom).key === key) set(emptyPreviewAtom, { key: "", preview: null });
  });
}
