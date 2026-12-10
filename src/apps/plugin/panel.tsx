import {
  atom, Badge, Box, Button, Callout, CodeView, Collapsible, env, Field, files, Heading, IconButton,
  Image, Input, List, ListItem, plugin, read, RelativeTime, Row, Select, Separator, set, Skeleton,
  Stack, Switch, Text, type Atom, type PanelContext, type ReadonlyAtom,
} from "orca";
import type { OrcaAgentQuotaSnapshot } from "../../ports/orca.js";
import type {
  GuidanceAgentState, GuidanceStatusPayload, HostOptionView, ModelOptionView, PipelineStepView,
  PolicyCandidateView, PolicyFieldSource, PolicySavePatch, PolicySummaryView, PolicyTestView,
  V1ActionResult, V1ConfigShowResponse, V1DelegationLeaseActionResult, V1DelegationTestScriptResponse,
  V1DiagnosticsExportResponse, V1DiagnosticsListResponse,
  V1GuidanceActionResponse, V1GuidanceStatusResponse, V1JumpResult, V1ModelsListResponse,
  V1OpenFileResponse, V1PanelSnapshot, V1PingResult, V1QuotasListResponse, V1WorkspaceHostResponse,
  WorktreeBadgeConfig, WorktreeBadgeStyle,
} from "./v1-panel-service.js";
import { TimelineView, type TimelineScope } from "./panel/timeline.js";
import { formatTokensCompact } from "./panel/format.js";
import {
  buildDelegationTimezoneOptions, CUSTOM_TIMEZONE_OPTION, DEFAULT_DELEGATION_DRAFT,
  DEFAULT_DELEGATION_TIMEZONE, DELEGATION_SCRIPT_DEMOS, detectSystemTimezone, diffDelegationPatch,
  formatDelegationSectionSummary, formatRemainingLeaseMs, LEASE_TTL_PRESETS, normalizeDelegationDraft,
  rebaseDelegationDraft, validateDelegationDraft,
  type DelegationDraftState, type DelegationScriptDemo, type DelegationScriptDemoId, type LeaseTtlPresetId,
} from "./panel/delegation.js";
import {
  buildQuotaWindowOptions, diffQuotaPatch, evaluateCandidateQuotaHint, formatAgentQuotaLines,
  formatQuotaSectionSummary, getQuotaRule, normalizeQuotaMap, rebaseQuotaMap, type QuotaDraftMap,
} from "./panel/quota.js";
import { normalizeWorktreePath } from "./worktree-path.js";

export { normalizeWorktreePath };

type PanelTab = "timeline" | "settings";
type SettingsTab = "review" | "system";
type Tone = "neutral" | "accent" | "success" | "warning" | "danger";

const SEMVER_LOCAL_RE = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z]+(?:\.[0-9A-Za-z]+)*))?$/;

function compareSemverLocal(a: string, b: string): number {
  const ma = SEMVER_LOCAL_RE.exec(a.trim()), mb = SEMVER_LOCAL_RE.exec(b.trim());
  if (!ma || !mb) return a.localeCompare(b);
  for (let i = 1; i <= 3; i += 1) { const d = Number.parseInt(ma[i]!, 10) - Number.parseInt(mb[i]!, 10); if (d !== 0) return d; }
  const [pa, pb] = [ma[4] ? ma[4].split(".") : [], mb[4] ? mb[4].split(".") : []];
  if (pa.length === 0 && pb.length === 0) return 0;
  if (pa.length === 0) return 1;
  if (pb.length === 0) return -1;
  for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) {
    const [ai, bi] = [pa[i], pb[i]];
    if (ai === undefined) return -1;
    if (bi === undefined) return 1;
    if (ai === bi) continue;
    const [an, bn] = [/^\d+$/.test(ai), /^\d+$/.test(bi)];
    if (an && bn) return Number.parseInt(ai, 10) - Number.parseInt(bi, 10);
    return an ? -1 : bn ? 1 : ai.localeCompare(bi);
  }
  return 0;
}
type Effort = "low" | "medium" | "high" | "xhigh";
type ReviewerFamilyMode = "prefer_cross" | "require_cross" | "any";
type RoleKey = "reviewer" | "oracle";
type ModelKind = "model" | "alias" | "group";

interface CandidateDraft { readonly agent: string; readonly model: string; readonly effort: Effort; readonly enabled?: boolean; }
interface NoticeView { readonly tone: Tone; readonly title?: string; readonly text: string; }
interface ScopedPolicyEntry { readonly hostId: string; readonly scopeKey: string; readonly policy: PolicySummaryView; }
interface DraftState {
  readonly dirty: boolean; readonly scope: string; readonly baseline: ScopedPolicyEntry | null;
  readonly reviewerFamily: ReviewerFamilyMode; readonly oracleFamily: ReviewerFamilyMode;
  readonly arbitrateAfter: string; readonly maxRounds: string; readonly rotateRounds: string; readonly rotateTokens: string;
  readonly quota: QuotaDraftMap;
  readonly delegation: DelegationDraftState;
  readonly oracle: readonly CandidateDraft[]; readonly reviewer: readonly CandidateDraft[];
}
interface PickerState { readonly open: { readonly role: RoleKey; readonly index: number } | null; readonly agent: string; readonly query: string; }
interface ModelsHostState { readonly hostId: string | null; readonly loading: boolean; readonly fetchedAt: number | null; readonly warnings: readonly string[]; readonly error: string | null; }
interface QuotasHostState { readonly hostId: string | null; readonly loading: boolean; readonly fetchedAt: number | null; readonly agents: readonly OrcaAgentQuotaSnapshot[]; readonly installedAgents: readonly string[]; readonly unsupported: boolean; readonly error: string | null; }
interface CachedQuotasEntry { readonly agents: readonly OrcaAgentQuotaSnapshot[]; readonly installedAgents: readonly string[]; readonly fetchedAt: number; readonly unsupported: boolean; }
interface ActiveWorktreeView { readonly hostId: string; readonly workspaceId?: string | null; readonly path: string; readonly repoRoot?: string | null; readonly displayName: string; readonly branch?: string | null; }
interface PanelHostCacheEntry { readonly snapshot: V1PanelSnapshot; readonly liveAtMs: number | null; }
interface DiagHostState { readonly hostId: string | null; readonly loading: boolean; readonly count: number; readonly warnCount: number; readonly reportText: string; }
interface GuidanceHostState { readonly hostId: string | null; readonly loading: boolean; readonly status: GuidanceStatusPayload | null; readonly error: string | null; }
interface CachedScopedPolicy { readonly policy: PolicySummaryView; readonly fetchedAtMs: number; }
interface CachedGuidanceEntry { readonly status: GuidanceStatusPayload; readonly fetchedAtMs: number; }
interface InFlightConfigSaveEntry {
  readonly seq: number; readonly patch: PolicySavePatch; readonly fallbackOk: string;
  settled: boolean; ok?: boolean; conflict?: boolean; conflictKind?: "content_hash" | "target_path";
  error?: string; message?: string; policy?: PolicySummaryView; snapshot?: V1PanelSnapshot;
}
type CachedModelsEntry = Omit<ModelsHostState, "hostId" | "loading"> & { readonly models: readonly ModelOptionView[] };
interface SwitchTrack<T> {
  readonly reqSeq: Map<string, number>; readonly confirmedSeq: Map<string, number>;
  readonly rollback: Map<string, T>; readonly optimistic: Map<string, T>;
}

const OWLGATE_ICON_PATH = "assets/icon.png", GLOBAL_SCOPE = "__global__";
const REQ_TIMEOUT_MS = 60_000, INSTALL_TIMEOUT_MS = 120_000;
const VISIBLE_KEEPALIVE_MS = 60_000, VISIBLE_REMOTE_TIMELINE_POLL_MS = 15_000;
const RUNNING_LOCAL_POLL_MS = 5_000, RUNNING_REMOTE_POLL_MS = 8_000;
const REMOTE_AGENT_DEBOUNCE_MS = 1_500, REMOTE_AGENT_MIN_INTERVAL_MS = 6_000;
const PANEL_MODEL_TTL_MS = 600_000, PANEL_GUIDANCE_TTL_MS = 600_000, PANEL_QUOTA_TTL_MS = 120_000, STALE_RED_BANNER_MS = 60_000;
const SNAPSHOT_FRESHNESS_TTL_MS = 45_000, LOADING_INDICATOR_DELAY_MS = 150, AUTO_FOLLOW_DEBOUNCE_MS = 600;
const PANEL_HOST_CACHE_MAX = 6, PANEL_SCOPED_POLICY_CACHE_MAX = 16;

const DEFAULT_HOSTS: readonly HostOptionView[] = [{ hostId: "local", label: "本地", kind: "local", reachable: true, stale: false }];
const AGENT_LABELS: Record<string, string> = { claude: "Claude", codex: "Codex", antigravity: "Antigravity", opencode: "OpenCode" };
const KNOWN_AGENTS = ["claude", "codex", "antigravity", "opencode"] as const;
const EFFORT_VALUES: readonly Effort[] = ["low", "medium", "high", "xhigh"];
const FAMILY_MODE_OPTIONS: readonly { readonly value: ReviewerFamilyMode; readonly label: string }[] = [
  { value: "prefer_cross", label: "优先跨家族" }, { value: "require_cross", label: "必须跨家族" }, { value: "any", label: "不限家族" },
];
const KIND_ORDER: Record<ModelKind, number> = { model: 0, alias: 1, group: 2 };
const KIND_BADGES: Record<ModelKind, string | undefined> = { model: undefined, alias: "跟随最新", group: "路由组" };
const CARD_BASE = { direction: "column", gap: "xs", border: true, padding: "sm" } as const;
const PICKER_BOX = { ...CARD_BASE, radius: "sm", background: "card" } as const;
const RESULT_BOX = { ...CARD_BASE, radius: "sm", background: "muted" } as const;
const UNINSTALLABLE_GUIDANCE_STATES = new Set<GuidanceAgentState>(["active", "needs_trust", "disabled_by_user", "paused_by_switch"]);
const AGENT_STATE_BADGES: Record<GuidanceAgentState, { readonly tone: Tone; readonly label: string }> = {
  active: { tone: "success", label: "已安装" }, needs_trust: { tone: "warning", label: "待确认信任" },
  disabled_by_user: { tone: "neutral", label: "已被禁用" }, partial: { tone: "warning", label: "部分生效" },
  paused_by_switch: { tone: "neutral", label: "已关闭" }, not_installed: { tone: "neutral", label: "未安装" },
  unsupported: { tone: "neutral", label: "暂不支持" },
};
const EMPTY_DRAFT: DraftState = {
  dirty: false, scope: GLOBAL_SCOPE, baseline: null,
  reviewerFamily: "prefer_cross", oracleFamily: "prefer_cross",
  arbitrateAfter: "3", maxRounds: "6", rotateRounds: "3", rotateTokens: "400000", quota: {}, delegation: DEFAULT_DELEGATION_DRAFT, oracle: [], reviewer: [],
};
const CLOSED_PICKER: PickerState = { open: null, agent: "", query: "" };
const PLACEHOLDER_REPO_POLICY: PolicySummaryView = {
  source: "default", path: "", crossFamily: { reviewer: "prefer_cross", oracle: "prefer_cross" },
  review: { arbitrate_after: 3, max_rounds: 6, rotate_after_rounds: 3, rotate_after_tokens: 400_000, timeout_minutes: 30 },
  quota: { agents: {} }, oracleCandidates: [], reviewerCandidates: [], rules: [],
};

const activeTab = atom<string>("panelTab", "timeline", { persist: "storage" });
const settingsTabAtom = atom<string>("settingsTab", "review", { persist: "storage" });
const settingsScopeAtom = atom<string>("settingsScope", GLOBAL_SCOPE, { persist: "storage" });
const followWorkspaceAtom = atom<boolean>("followWorkspace", true, { persist: "storage" });
const activeWorktreeAtom = atom<ActiveWorktreeView | null>("panel.activeWorktree", null, { persist: "plugin" });
const listScopeAtom = atom<string>("listScope", "worktree", { persist: "storage" });
const expandedStepAtom = atom<string | null>(null);
const selectedWorktreeAtom = atom<string | null>(null);
const emptyPreviewAtom = atom<{ readonly key: string; readonly preview: PolicyTestView | null }>({ key: "", preview: null });
const conflictRetryAtom = atom<{ readonly hostId: string; readonly scopeKey: string; readonly patch: PolicySavePatch } | null>(null);
const selectedHostAtom = atom<string>("activeHost", "local", { persist: "storage" });
const pendingScopeAtom = atom<string | null>(null);
const scopedLoadingAtom = atom<boolean>(false);
const scopedPolicyAtom = atom<ScopedPolicyEntry | null>(null);
const selectedRepoAtom = atom<string>("");
const knownHostsAtom = atom<readonly HostOptionView[]>(DEFAULT_HOSTS);
const snapshotAtom = atom<V1PanelSnapshot | null>("panel.snapshot", null, { persist: "plugin" });
const displayOverlaySnapshotAtom = atom<V1PanelSnapshot | null>(null);
const loadingAtom = atom<boolean>(false);
const refreshingAtom = atom<boolean>(false);
const staleSnapshotAtom = atom<boolean>(false);
const liveSnapshotAtom = atom<boolean>(false);
const staleClockTickAtom = atom<number>(0);
const lastFetchErrorAtom = atom<string | null>(null);
const pendingActionAtom = atom<string | null>(null);
const jumpingStepKeyAtom = atom<string | null>(null);
const reviewingCaseIdAtom = atom<string | null>(null);
const leaseDrawerOpenAtom = atom<boolean>(false);
const leaseTtlPresetAtom = atom<LeaseTtlPresetId>("4h");
const leaseScopeAtom = atom<"repo" | "global">("repo");
const leaseSyncRemoteAtom = atom<boolean>(false);
interface ScriptTestState {
  readonly testing: boolean;
  readonly script: string;
  readonly ok: boolean | null;
  readonly state?: "online" | "resting" | "default";
  readonly reason?: string | null;
  readonly error?: string | null;
}
const IDLE_SCRIPT_TEST: ScriptTestState = { testing: false, script: "", ok: null };
const scriptTestStateAtom = atom<ScriptTestState>(IDLE_SCRIPT_TEST);
const scriptDemoOpenAtom = atom<boolean>(false);
const scriptDemoIdAtom = atom<DelegationScriptDemoId>("weekend");
const customTzModeAtom = atom<boolean>(false);
const worktreeBadgeTipOpenAtom = atom<boolean>(false);
const guidanceBusyAtom = atom<string | null>(null);
const pingingAtom = atom<boolean>(false);
const checkingUpdateAtom = atom<boolean>(false);
const configSaveInFlightAtom = atom<number>(0);
const noticeAtom = atom<NoticeView | null>(null);
const modelsAtom = atom<readonly ModelOptionView[]>([]);
const modelsStateAtom = atom<ModelsHostState>({ hostId: null, loading: false, fetchedAt: null, warnings: [], error: null });
const quotasStateAtom = atom<QuotasHostState>({ hostId: null, loading: false, fetchedAt: null, agents: [], installedAgents: [], unsupported: false, error: null });
const diagStateAtom = atom<DiagHostState>({ hostId: null, loading: false, count: 0, warnCount: 0, reportText: "" });
const guidanceStateAtom = atom<GuidanceHostState>({ hostId: null, loading: false, status: null, error: null });
const draftAtom = atom<DraftState>(EMPTY_DRAFT);
const pickerAtom = atom<PickerState>(CLOSED_PICKER);
const panelHostCacheAtom = atom<Record<string, PanelHostCacheEntry>>("panel.hostCache", {}, { persist: "plugin" });
const guidanceCacheAtom = atom<Record<string, CachedGuidanceEntry>>("panel.guidanceCache", {}, { persist: "plugin" });
const scopedPolicyCacheAtom = atom<Record<string, CachedScopedPolicy>>("panel.scopedPolicyCache", {}, { persist: "plugin" });
const modelsCacheAtom = atom<Record<string, CachedModelsEntry>>("panel.modelsCache", {}, { persist: "plugin" });
const quotasCacheAtom = atom<Record<string, CachedQuotasEntry>>("panel.quotasCache", {}, { persist: "plugin" });

function putBoundedRecord<V>(targetAtom: Atom<Record<string, V>>, key: string, value: V, maxEntries: number): void {
  const entries = Object.entries(read(targetAtom)).filter(([k]) => k !== key);
  entries.push([key, value]);
  set(targetAtom, Object.fromEntries(entries.length > maxEntries ? entries.slice(entries.length - maxEntries) : entries));
}
function deleteRecordKey<V>(targetAtom: Atom<Record<string, V>>, key: string): void {
  const cur = read(targetAtom);
  if (!Object.prototype.hasOwnProperty.call(cur, key)) return;
  set(targetAtom, Object.fromEntries(Object.entries(cur).filter(([k]) => k !== key)));
}

const isPlainObj = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const isValidPolicySummary = (v: unknown): v is PolicySummaryView =>
  isPlainObj(v) && typeof v["source"] === "string" && isPlainObj(v["crossFamily"])
  && typeof v["crossFamily"]["reviewer"] === "string" && typeof v["crossFamily"]["oracle"] === "string"
  && Array.isArray(v["oracleCandidates"]) && Array.isArray(v["reviewerCandidates"]);
const isValidCachedSnap = (s: V1PanelSnapshot | null | undefined): s is V1PanelSnapshot =>
  Boolean(s && isValidPolicySummary(s.policy) && (s.globalPolicy === undefined || isValidPolicySummary(s.globalPolicy)));

const mkCache = <V,>(a: Atom<Record<string, V>>, max: number) => ({
  get: (k: string): V | undefined => read(a)[k],
  set: (k: string, v: V): void => putBoundedRecord(a, k, v, max),
  del: (k: string): void => deleteRecordKey(a, k),
});
const rawHostCache = mkCache(panelHostCacheAtom, PANEL_HOST_CACHE_MAX);
const hostCache = {
  ...rawHostCache,
  get: (k: string): PanelHostCacheEntry | undefined => {
    const entry = rawHostCache.get(k);
    return entry && isValidCachedSnap(entry.snapshot) ? entry : undefined;
  },
};
const guidanceCache = mkCache(guidanceCacheAtom, PANEL_HOST_CACHE_MAX);
const modelsCache = mkCache(modelsCacheAtom, PANEL_HOST_CACHE_MAX);
const quotasCache = mkCache(quotasCacheAtom, PANEL_HOST_CACHE_MAX);

const mkSwitchTrack = <T,>(): SwitchTrack<T> => ({
  reqSeq: new Map(), confirmedSeq: new Map(), rollback: new Map(), optimistic: new Map(),
});
const pauseTrack = mkSwitchTrack<boolean>();
const worktreeBadgeTrack = mkSwitchTrack<WorktreeBadgeConfig>();
const DEFAULT_BADGE_CFG: WorktreeBadgeConfig = { enabled: true, style: "emoji" };
function formatWorktreeBadgeTooltip(style: WorktreeBadgeStyle): string {
  if (style === "minimal") return "方案中 ◇ · 审核中 ◎ · 仲裁中 ◈ · 需人工 ❗（自动显示在工作区标题前，结束自动还原；当前为 CLI 极简符号样式）";
  if (style === "text") return "方案中 [方案] · 审核中 [审] · 仲裁中 [裁] · 需人工 [!]（自动显示在工作区标题前，结束自动还原；当前为 CLI 短文字样式）";
  return "方案中 💡 · 审核中 🔦 · 仲裁中 🧭 · 需人工 ❗（自动显示在工作区标题前，结束自动还原）";
}
const guidanceToggleSeqByHost = new Map<string, number>();
const guidanceRollbackByHost = new Map<string, GuidanceStatusPayload>();
const configSaveSeqByLane = new Map<string, number>();
const configInFlightCountByLane = new Map<string, number>();
const configInFlightEntriesByLane = new Map<string, InFlightConfigSaveEntry[]>();
const configRollbackByLane = new Map<string, { readonly policy: PolicySummaryView; readonly snapshot: V1PanelSnapshot | null }>();
const configOptimisticPolicyByLane = new Map<string, PolicySummaryView>();
const repoFallbackInvalidatedHosts = new Set<string>();
const cachedDiagByHost = new Map<string, { readonly count: number; readonly warnCount: number; readonly reportText: string }>();

const seqs = { snapshot: 0, hostSwitch: 0, workspaceLookup: 0, hostSwitchApplied: 0, models: 0, quotas: 0, diag: 0, guidance: 0, scoped: 0 };
type TimerKey = "stale" | "loading" | "autoFollow" | "keepAlive" | "agentRefresh";
const timers: Partial<Record<TimerKey, ReturnType<typeof setTimeout> | ReturnType<typeof setInterval>>> = {};
let pendingAutoFollowRefresh: {
  readonly hostId: string; readonly switchSeq: number; repoRoot: string | null; readonly silent: boolean; awaitingCache: boolean;
} | null = null;
let panelVisibleAtom: ReadonlyAtom<boolean> | null = null;
let keepAliveIntervalMs: number | null = null;
let lastRemoteRefreshAtMs = 0;
let agentRefreshDeferred = false;

function clearTimer(key: TimerKey): void {
  const handle = timers[key];
  if (key === "keepAlive") keepAliveIntervalMs = null;
  if (handle === undefined) return;
  if (key === "keepAlive") clearInterval(handle);
  else clearTimeout(handle);
  delete timers[key];
}

function setTimer(key: TimerKey, fn: () => void, ms: number, interval = false): void {
  clearTimer(key);
  const handle = interval
    ? setInterval(fn, ms)
    : setTimeout(() => { delete timers[key]; fn(); }, ms);
  if (typeof handle === "object" && handle !== null && "unref" in handle) (handle as { unref?: () => void }).unref?.();
  timers[key] = handle;
}

const clearAutoFollowRefresh = () => { clearTimer("autoFollow"); pendingAutoFollowRefresh = null; };
const clearRemoteAgentRefresh = () => { clearTimer("agentRefresh"); agentRefreshDeferred = false; };
const clearAllTimers = () => {
  clearTimer("stale"); clearTimer("loading"); clearAutoFollowRefresh();
  clearTimer("keepAlive"); clearRemoteAgentRefresh(); lastRemoteRefreshAtMs = 0;
};

const curHost = (): string => read(selectedHostAtom) || "local";
const curScopeRaw = (): string => read(settingsScopeAtom) || GLOBAL_SCOPE;
const normalizeTab = (raw: string): PanelTab => (raw === "settings" ? "settings" : "timeline");
const isSettingsTabActive = (): boolean => normalizeTab(read(activeTab)) === "settings";
const normalizeSettingsTab = (raw: string): SettingsTab => (raw === "system" ? "system" : "review");
const normalizeListScope = (raw: unknown): TimelineScope => (raw === "project" ? "project" : raw === "host" ? "host" : "worktree");
const normalizeEffort = (raw: string | undefined, fallback: Effort): Effort =>
  raw === "low" || raw === "medium" || raw === "high" || raw === "xhigh" ? raw : fallback;
const normalizeFamilyMode = (raw: string | undefined): ReviewerFamilyMode =>
  raw === "require_cross" || raw === "any" ? raw : "prefer_cross";
const errMsg = (err: unknown, fallback: string): string => (err instanceof Error ? err.message : fallback);
const agentLabel = (agent: string): string => (Object.hasOwn(AGENT_LABELS, agent) ? AGENT_LABELS[agent]! : agent);
const isHostSnap = (s: V1PanelSnapshot | null | undefined, hostId: string): s is V1PanelSnapshot => Boolean(isValidCachedSnap(s) && (!s.hostId || s.hostId === hostId));
const isSnapValid = (s: V1PanelSnapshot | null | undefined): boolean => Boolean(isValidCachedSnap(s) && !s.cliMissing && !s.dataStale && !s.hostError);
const isFreshAge = (ms: number | null, ttl = SNAPSHOT_FRESHNESS_TTL_MS): boolean =>
  ms !== null && Number.isFinite(ms) && Date.now() - ms >= 0 && Date.now() - ms < ttl;
const parseSnapMs = (s: Pick<V1PanelSnapshot, "lastSuccessAt" | "refreshedAt">): number => Date.parse(s.lastSuccessAt ?? s.refreshedAt ?? "");
const scopedMatches = (entry: ScopedPolicyEntry | null, hostId: string, scopeKey: string): entry is ScopedPolicyEntry =>
  Boolean(entry && entry.hostId === hostId && entry.scopeKey === scopeKey);
const isLaneBusy = (laneKey: string): boolean => (configInFlightCountByLane.get(laneKey) ?? 0) > 0;
const readDisplayedSnapshot = (): V1PanelSnapshot | null => {
  const ov = read(displayOverlaySnapshotAtom);
  if (isValidCachedSnap(ov)) return ov;
  const sn = read(snapshotAtom);
  return isValidCachedSnap(sn) ? sn : null;
};

function patchHostSnapshotsInPlace(
  targetHost: string,
  patchFn: (s: V1PanelSnapshot) => V1PanelSnapshot,
  opts: { readonly includePanelAtoms?: boolean } = {},
): void {
  if (opts.includePanelAtoms ?? curHost() === targetHost) {
    const ov = read(displayOverlaySnapshotAtom);
    if (isHostSnap(ov, targetHost)) set(displayOverlaySnapshotAtom, patchFn(ov));
    const sn = read(snapshotAtom);
    if (isHostSnap(sn, targetHost)) set(snapshotAtom, patchFn(sn));
  }
  const prevCache = hostCache.get(targetHost);
  if (prevCache) hostCache.set(targetHost, { ...prevCache, snapshot: patchFn(prevCache.snapshot) });
}

function overlayHostCacheForRepo(hostId: string, base: V1PanelSnapshot, requestedRepo: string | null | undefined): V1PanelSnapshot {
  if (!requestedRepo || (base.repoRoot && sameScopePath(base.repoRoot, requestedRepo))) return base;
  const hit = lookupCachedScopedPolicy(hostId, requestedRepo, null);
  return hit && hit.policy.source !== "error"
    ? { ...base, repoRoot: requestedRepo, policy: hit.policy, overlay: true }
    : { ...base, repoRoot: requestedRepo, policy: PLACEHOLDER_REPO_POLICY, overlay: true, policyPlaceholder: true };
}

function applyOptimisticGuidanceEnabled(prev: GuidanceStatusPayload, enabled: boolean): GuidanceStatusPayload {
  return {
    enabled,
    agents: prev.agents.map((a) =>
      a.state === "active" && !enabled
        ? { ...a, state: "paused_by_switch", reason: "钩子已安装，但全局提醒开关已关闭", actionHint: "打开「启用自动提醒」开关或运行 owlgate guidance on" }
        : a.state === "paused_by_switch" && enabled
          ? { ...a, state: "active", reason: "已生效（会话启动、压缩后与每轮开始按需提醒）", actionHint: null }
          : a,
    ),
  };
}

function scheduleDelayedLoading(seq: number, hostId: string): void {
  clearTimer("loading");
  if (isHostSnap(readDisplayedSnapshot(), hostId)) return;
  setTimer("loading", () => {
    if (seq === seqs.snapshot && curHost() === hostId && !isHostSnap(readDisplayedSnapshot(), hostId)) set(loadingAtom, true);
  }, LOADING_INDICATOR_DELAY_MS);
}

function syncWorkerActiveHost(hostId: string, repoRoot?: string | null): void {
  void plugin.request("v1.activeHost.set", { hostId, ...(repoRoot ? { repoRoot } : {}) }, { timeoutMs: 3_000 }).catch(() => {});
}

function isPanelVisible(): boolean {
  if (!panelVisibleAtom) return false;
  try { return Boolean(read(panelVisibleAtom)); } catch { return false; }
}

const hasRunningPipeline = (snap: V1PanelSnapshot | null | undefined, hostId: string): boolean =>
  Boolean(isHostSnap(snap, hostId) && snap.pipelines?.some((p) => p.state === "running"));

function resolveKeepAliveIntervalMs(visible: boolean): number | null {
  if (!visible) return null;
  const host = curHost(), running = hasRunningPipeline(readDisplayedSnapshot(), host);
  if (host === "local") return running ? RUNNING_LOCAL_POLL_MS : null;
  if (running) return RUNNING_REMOTE_POLL_MS;
  return isSettingsTabActive() ? VISIBLE_KEEPALIVE_MS : VISIBLE_REMOTE_TIMELINE_POLL_MS;
}

function syncKeepAliveTimer(visible: boolean): void {
  const desiredMs = resolveKeepAliveIntervalMs(visible);
  if (desiredMs === null) { clearTimer("keepAlive"); return; }
  if (timers.keepAlive !== undefined && keepAliveIntervalMs === desiredMs) return;
  setTimer("keepAlive", () => {
    if (!isPanelVisible()) { clearTimer("keepAlive"); return; }
    const h = curHost();
    if ((h !== "local" || hasRunningPipeline(readDisplayedSnapshot(), h)) && !read(refreshingAtom)) {
      void refreshSnapshot(undefined, false, { silent: true });
    }
  }, desiredMs, true);
  keepAliveIntervalMs = desiredMs;
}

function scheduleRemoteAgentRefresh(expectedHostId?: string): void {
  if (!isPanelVisible()) return;
  const host = curHost();
  if (host === "local") return;
  if (expectedHostId && expectedHostId !== host) return;
  if (timers.agentRefresh !== undefined) return;
  const waitForCooldown = lastRemoteRefreshAtMs > 0 ? Math.max(0, lastRemoteRefreshAtMs + REMOTE_AGENT_MIN_INTERVAL_MS - Date.now()) : 0;
  const delayMs = Math.max(REMOTE_AGENT_DEBOUNCE_MS, waitForCooldown);
  setTimer("agentRefresh", () => {
    if (!isPanelVisible() || curHost() !== host) return;
    if (read(refreshingAtom)) { agentRefreshDeferred = true; return; }
    void refreshSnapshot(undefined, false, { silent: true });
  }, delayMs);
}

function resolveWorktreeDisplayName(path: string, explicitDisplayName?: string | null, snap?: V1PanelSnapshot | null): string {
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

export function modelIconPath(agent: string, model: string, isDark: boolean): string | null {
  const a = agent.trim().toLowerCase(), m = model.trim().toLowerCase();
  const themed = (base: string) => `assets/icons/${base}-${isDark ? "dark" : "light"}.png`;
  if (a === "antigravity") return "assets/icons/antigravity.png";
  if (a === "claude" || /claude|opus|sonnet|haiku/.test(m)) return "assets/icons/claude.png";
  if (a === "codex" || /gpt|codex|(?:^|[/-])o[134](?:$|[.-])/.test(m)) return themed("openai");
  for (const name of ["gemini", "deepseek", "qwen"] as const) if (m.includes(name)) return `assets/icons/${name}.png`;
  if (a === "grok" || m.includes("grok")) return themed("grok");
  return a === "opencode" ? themed("opencode") : null;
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

function parseCatalogWarnings(res: V1ModelsListResponse | null | undefined): readonly string[] {
  if (!res) return [];
  if (Array.isArray(res.warnings) && res.warnings.length > 0) return res.warnings.map(cleanCatalogWarningLine).filter(Boolean);
  if (typeof res.error === "string" && res.error.trim()) return res.error.split(";").map(cleanCatalogWarningLine).filter(Boolean);
  return [];
}

const modelKind = (m: ModelOptionView): ModelKind =>
  m.model.startsWith("group/") || m.model.includes("/group/") ? "group"
    : !/\d/.test(m.model) && !m.model.includes("-") && !m.model.includes("/") ? "alias" : "model";
const sortModels = (list: readonly ModelOptionView[]): ModelOptionView[] =>
  [...list].sort((a, b) => KIND_ORDER[modelKind(a)] - KIND_ORDER[modelKind(b)]);
const modelDisplayName = (m: ModelOptionView): string =>
  (m.label ?? m.model).replace(/\s*·\s*routing group$/i, "").replace(/^Group\s+/i, "").trim() || m.model;

function mergePatchForPanel(base: PolicySavePatch, next: PolicySavePatch): PolicySavePatch {
  const mergedQuotaAgents = base.quota?.agents || next.quota?.agents
    ? { ...(base.quota?.agents ?? {}), ...(next.quota?.agents ?? {}) }
    : undefined;
  const mergedDelegation = base.delegation || next.delegation
    ? { ...(base.delegation ?? {}), ...(next.delegation ?? {}) }
    : undefined;
  return {
    ...base,
    ...(next.cross_family ? { cross_family: { ...(base.cross_family ?? {}), ...next.cross_family } } : {}),
    ...(next.roles ? { roles: { ...(base.roles ?? {}), ...next.roles } } : {}),
    ...(next.review ? { review: { ...(base.review ?? {}), ...next.review } } : {}),
    ...(mergedQuotaAgents ? { quota: { agents: mergedQuotaAgents } } : {}),
    ...(mergedDelegation ? { delegation: mergedDelegation } : {}),
  };
}

function omitSubKeys(src: Record<string, unknown> | undefined, sup: Record<string, unknown> | undefined): Record<string, unknown> | undefined {
  if (!src) return undefined;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(src)) if (v !== undefined && sup?.[k] === undefined) out[k] = v;
  return Object.keys(out).length > 0 ? out : undefined;
}

function subtractPatch(failed: PolicySavePatch, supersededBy: PolicySavePatch): PolicySavePatch {
  const out: Record<string, unknown> = {};
  for (const key of ["cross_family", "roles", "review", "delegation"] as const) {
    const rem = omitSubKeys(failed[key] as Record<string, unknown> | undefined, supersededBy[key] as Record<string, unknown> | undefined);
    if (rem) out[key] = rem;
  }
  const remQuota = omitSubKeys(failed.quota?.agents as Record<string, unknown> | undefined, supersededBy.quota?.agents as Record<string, unknown> | undefined);
  if (remQuota) out["quota"] = { agents: remQuota };
  return out as PolicySavePatch;
}

const normCandidates = (
  list: readonly { readonly agent: string; readonly model: string; readonly effort?: string | undefined; readonly enabled?: boolean | undefined }[],
  fallback: Effort,
): CandidateDraft[] =>
  list.map((c) => ({
    agent: c.agent.trim(), model: c.model.trim(), effort: normalizeEffort(c.effort, fallback),
    ...(c.enabled === false ? { enabled: false } : {}),
  }));

function buildDraftFromPolicy(pol: PolicySummaryView, scopeKey: string, hostId: string): DraftState {
  return {
    dirty: false, scope: scopeKey, baseline: { hostId, scopeKey, policy: pol },
    reviewerFamily: normalizeFamilyMode(pol.crossFamily?.reviewer),
    oracleFamily: normalizeFamilyMode(pol.crossFamily?.oracle),
    arbitrateAfter: String(pol.review?.arbitrate_after ?? 3), maxRounds: String(pol.review?.max_rounds ?? 6),
    rotateRounds: String(pol.review?.rotate_after_rounds ?? 3), rotateTokens: String(pol.review?.rotate_after_tokens ?? 400_000),
    quota: normalizeQuotaMap(pol.quota?.agents),
    delegation: normalizeDelegationDraft(pol.delegation),
    oracle: normCandidates(pol.oracleCandidates ?? [], "xhigh"), reviewer: normCandidates(pol.reviewerCandidates ?? [], "high"),
  };
}

function rebaseDirtyDraftOntoPolicy(curDraft: DraftState, nextPol: PolicySummaryView, hostId: string, scopeKey: string): DraftState {
  const oldBase = curDraft.baseline?.policy ? buildDraftFromPolicy(curDraft.baseline.policy, scopeKey, hostId) : null;
  const nextBase = buildDraftFromPolicy(nextPol, scopeKey, hostId);
  const pick = <K extends keyof DraftState>(f: K): DraftState[K] => !oldBase ? curDraft[f]
    : (f === "oracle" || f === "reviewer"
      ? sameCandidates(curDraft[f] as readonly CandidateDraft[], oldBase[f] as readonly CandidateDraft[])
      : curDraft[f] === oldBase[f]) ? nextBase[f] : curDraft[f];
  return {
    ...curDraft, dirty: true, scope: scopeKey, baseline: { hostId, scopeKey, policy: nextPol },
    reviewerFamily: pick("reviewerFamily"), oracleFamily: pick("oracleFamily"),
    arbitrateAfter: pick("arbitrateAfter"), maxRounds: pick("maxRounds"), rotateRounds: pick("rotateRounds"),
    rotateTokens: pick("rotateTokens"), quota: rebaseQuotaMap(curDraft.quota, oldBase?.quota ?? null, nextBase.quota),
    delegation: rebaseDelegationDraft(curDraft.delegation, oldBase?.delegation ?? null, nextBase.delegation),
    oracle: pick("oracle"), reviewer: pick("reviewer"),
  };
}
const sanitizePolicyForPanel = (pol: PolicySummaryView): PolicySummaryView => {
  const raw = pol as unknown as Record<string, unknown>;
  const hasEnforceField = "enforce" in raw;
  const hasEnforceSrc = Boolean(pol.fieldSources && "enforce" in pol.fieldSources);
  if (!hasEnforceField && !hasEnforceSrc) return pol;
  const next: Record<string, unknown> = { ...raw };
  delete next["enforce"];
  if (pol.fieldSources) {
    const cleanEntries = Object.entries(pol.fieldSources).filter(([k]) => k !== "enforce");
    if (cleanEntries.length > 0) next["fieldSources"] = Object.fromEntries(cleanEntries);
    else delete next["fieldSources"];
  }
  return next as unknown as PolicySummaryView;
};
const syncDraftFromPolicy = (pol: PolicySummaryView, scopeKey = curScopeRaw(), hostId = curHost()): void => {
  set(draftAtom, buildDraftFromPolicy(pol, scopeKey, hostId));
  set(customTzModeAtom, false);
};
const applyScopedHit = (hostId: string, scopeKey: string, pol: PolicySummaryView, preserveDirty = false): void => {
  const cleanPol = sanitizePolicyForPanel(pol);
  set(scopedPolicyAtom, { hostId, scopeKey, policy: cleanPol }); set(scopedLoadingAtom, false);
  const d = read(draftAtom);
  if (!(preserveDirty && d.dirty && d.scope === scopeKey)) syncDraftFromPolicy(cleanPol, scopeKey, hostId);
};
const scopedCacheKey = (hostId: string, scopeKey: string): string => `${hostId}\0${scopeKey === GLOBAL_SCOPE ? GLOBAL_SCOPE : normalizeScopePath(scopeKey)}`;
function rememberScopedPolicy(hostId: string, scopeKey: string, policy: PolicySummaryView | undefined, fetchedAtMs = Date.now()): void {
  if (policy && policy.source !== "error") putBoundedRecord(scopedPolicyCacheAtom, scopedCacheKey(hostId, scopeKey), { policy, fetchedAtMs }, PANEL_SCOPED_POLICY_CACHE_MAX);
}

function invalidateHostRepoScopedCache(hostId: string, exceptScopeKey?: string): void {
  const prefix = `${hostId}\0`, globalKey = `${prefix}${GLOBAL_SCOPE}`, keepKey = exceptScopeKey ? scopedCacheKey(hostId, exceptScopeKey) : null;
  const cur = Object.entries(read(scopedPolicyCacheAtom));
  const kept = cur.filter(([key]) => !(key.startsWith(prefix) && key !== globalKey && (!keepKey || key !== keepKey)));
  if (kept.length !== cur.length) set(scopedPolicyCacheAtom, Object.fromEntries(kept));
}

function lookupCachedScopedPolicy(hostId: string, scopeKey: string, snap?: V1PanelSnapshot | null): CachedScopedPolicy | null {
  const cached = read(scopedPolicyCacheAtom)[scopedCacheKey(hostId, scopeKey)];
  if (cached && isValidPolicySummary(cached.policy)) return { ...cached, policy: sanitizePolicyForPanel(cached.policy) };
  if (scopeKey === GLOBAL_SCOPE && isHostSnap(snap, hostId) && snap.globalPolicy && snap.globalPolicy.source !== "error" && isValidPolicySummary(snap.globalPolicy)) {
    const parsedAt = parseSnapMs(snap);
    return { policy: sanitizePolicyForPanel(snap.globalPolicy), fetchedAtMs: Number.isFinite(parsedAt) ? parsedAt : 0 };
  }
  return null;
}

function applyPatchOptimistically(base: PolicySummaryView, patch: PolicySavePatch, scope: "global" | "repo"): PolicySummaryView {
  const fieldSources: Record<string, PolicyFieldSource> = {};
  for (const [k, v] of Object.entries(base.fieldSources ?? {})) if (k !== "enforce") fieldSources[k] = v;
  const targetSource: PolicyFieldSource = scope === "repo" ? "repo" : "global";
  if (scope === "repo" || base.fieldSources) {
    const keys = [
      ...(patch.cross_family?.reviewer !== undefined ? ["cross_family.reviewer"] : []),
      ...(patch.cross_family?.oracle !== undefined ? ["cross_family.oracle"] : []),
      ...(patch.roles?.reviewer !== undefined ? ["roles.reviewer"] : []),
      ...(patch.roles?.oracle !== undefined ? ["roles.oracle"] : []),
      ...Object.keys(patch.review ?? {}).map((k) => `review.${k}`),
      ...Object.keys(patch.quota?.agents ?? {}).map((ag) => `quota.agents.${ag}`),
      ...Object.keys(patch.delegation ?? {}).map((k) => `delegation.${k}`),
    ];
    for (const k of keys) fieldSources[k] = targetSource;
  }
  const nextQuotaAgents = patch.quota?.agents
    ? { ...(base.quota?.agents ?? {}), ...patch.quota.agents }
    : base.quota?.agents;
  const nextDelegation = patch.delegation
    ? {
        enabled: patch.delegation.enabled ?? base.delegation?.enabled ?? true,
        quiet_window: patch.delegation.quiet_window !== undefined ? patch.delegation.quiet_window : (base.delegation?.quiet_window ?? null),
        script: patch.delegation.script !== undefined ? patch.delegation.script : (base.delegation?.script ?? null),
        default_lease_ttl: patch.delegation.default_lease_ttl ?? base.delegation?.default_lease_ttl ?? "8h",
        max_decisions_per_lease: patch.delegation.max_decisions_per_lease ?? base.delegation?.max_decisions_per_lease ?? 5,
        allowed_paths: patch.delegation.allowed_paths !== undefined ? patch.delegation.allowed_paths : (base.delegation?.allowed_paths ?? null),
      }
    : base.delegation;
  return {
    ...base, source: scope === "repo" ? "repo" : base.source === "default" ? "global" : base.source,
    crossFamily: { reviewer: normalizeFamilyMode(patch.cross_family?.reviewer ?? base.crossFamily?.reviewer), oracle: normalizeFamilyMode(patch.cross_family?.oracle ?? base.crossFamily?.oracle) },
    review: { ...base.review, ...(patch.review ?? {}) },
    ...(nextQuotaAgents ? { quota: { agents: nextQuotaAgents } } : {}),
    ...(nextDelegation ? { delegation: nextDelegation } : {}),
    oracleCandidates: patch.roles?.oracle ? normCandidates(patch.roles.oracle, "xhigh") : base.oracleCandidates,
    reviewerCandidates: patch.roles?.reviewer ? normCandidates(patch.roles.reviewer, "high") : base.reviewerCandidates,
    ...(Object.keys(fieldSources).length > 0 ? { fieldSources } : {}),
  };
}
function hydrateScopeFromCache(hostId: string, scopeKey: string, snap: V1PanelSnapshot | null, opts: { readonly deferLoad?: boolean; readonly preserveDirty?: boolean } = {}): boolean {
  const hit = lookupCachedScopedPolicy(hostId, scopeKey, snap);
  if (hit) {
    applyScopedHit(hostId, scopeKey, hit.policy, Boolean(opts.preserveDirty));
    if (!opts.deferLoad && !isFreshAge(hit.fetchedAtMs)) void loadScopedPolicy(scopeKey, { silent: true, preserveDirty: true });
    return true;
  }
  set(scopedPolicyAtom, null); set(scopedLoadingAtom, true);
  if (!opts.deferLoad) void loadScopedPolicy(scopeKey, opts.preserveDirty ? { preserveDirty: true } : {});
  return false;
}

async function loadScopedPolicy(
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
    : !repoFallbackInvalidatedHosts.has(hostId) && snap?.repoRoot && sameScopePath(snap.repoRoot, scopeKey) ? snap.policy : undefined;
  if (seq === seqs.scoped && fallback && curHost() === hostId && curScopeRaw() === scopeKey && !isLaneBusy(laneKey) && !keepDirty()) {
    syncDraftFromPolicy(fallback, scopeKey, hostId);
  }
}

function scheduleStaleDeadline(snap: V1PanelSnapshot | null, isStale: boolean): void {
  clearTimer("stale");
  if (!snap || !isStale) return;
  const sinceMs = parseSnapMs(snap);
  const waitMs = Number.isFinite(sinceMs) ? sinceMs + STALE_RED_BANNER_MS - Date.now() + 50 : 0;
  if (waitMs > 0) setTimer("stale", () => set(staleClockTickAtom, read(staleClockTickAtom) + 1), waitMs);
}

function formatClockTime(iso: string | null | undefined): string {
  const ms = iso ? Date.parse(iso) : Number.NaN;
  if (!Number.isFinite(ms)) return "未知时间";
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

const formatLatencySec = (ms: number | null | undefined): string =>
  ms == null || !Number.isFinite(ms) ? "—" : ms < 1_000 ? `${Math.round(ms)} ms` : `${(ms / 1_000).toFixed(1)} s`;
const abbreviateHomePath = (p: string): string =>
  p.replace(/^(?:\/home\/[^/]+|\/Users\/[^/]+)(?=\/|$)/, "~").replace(/^[A-Za-z]:[\\/]Users[\\/][^\\/]+(?=[\\/]|$)/i, "~");
function normalizeScopePath(p: string): string {
  const t = p.replace(/[\\/]+$/, "");
  return /^[A-Za-z]:[\\/]/.test(t) || t.startsWith("\\\\") || t.startsWith("//") ? t.replace(/\//g, "\\").toLowerCase() : t;
}
const sameScopePath = (a: string, b: string): boolean => a === b || normalizeScopePath(a) === normalizeScopePath(b);

function canonicalizeScopeKey(
  rawScope: string,
  repos: readonly { readonly path: string; readonly aliasPaths?: readonly string[] }[],
  hiddenRepoPaths?: readonly string[],
): string {
  if (!rawScope || rawScope === GLOBAL_SCOPE) return GLOBAL_SCOPE;
  const exact = repos.find((r) => sameScopePath(r.path, rawScope));
  if (exact) return exact.path;
  if (hiddenRepoPaths?.some((h) => sameScopePath(h, rawScope))) return GLOBAL_SCOPE;
  return repos.find((r) => r.aliasPaths?.some((a) => sameScopePath(a, rawScope)))?.path ?? rawScope;
}

function resolveActiveScope(rawScope: string, snap: V1PanelSnapshot | null, hostId: string, hostChanged: boolean) {
  const draft = read(draftAtom);
  const isRawHidden = Boolean(rawScope !== GLOBAL_SCOPE && snap?.hiddenRepoPaths?.some((h) => sameScopePath(h, rawScope)));
  const dirtyForRawScope = Boolean(!hostChanged && !isRawHidden && draft.dirty && draft.scope === rawScope && draft.baseline?.hostId === hostId);
  const scopeKey = dirtyForRawScope ? rawScope : canonicalizeScopeKey(rawScope, snap?.repos ?? [], snap?.hiddenRepoPaths);
  return { scopeKey, dirtyForRawScope };
}

function applySnapshot(next: V1PanelSnapshot, fromPush = false, opts: { readonly stale?: boolean; readonly fromCache?: boolean } = {}): void {
  const nextHost = next.hostId || "local", hostEntry = next.hosts?.find((h) => h.hostId === nextHost);
  const isStale = opts.stale ?? Boolean(!next.cliMissing && (next.dataStale || hostEntry?.stale));
  const optGlobalPol = configOptimisticPolicyByLane.get(scopedCacheKey(nextHost, GLOBAL_SCOPE));
  const optRepoPol = next.repoRoot ? configOptimisticPolicyByLane.get(scopedCacheKey(nextHost, next.repoRoot)) : undefined;
  let effectiveNext = next;
  if (fromPush && !isStale && isSnapValid(next)) {
    const pu = pauseTrack.optimistic.get(nextHost), pb = worktreeBadgeTrack.optimistic.get(nextHost);
    if (pu !== undefined) pauseTrack.rollback.set(nextHost, next.paused);
    if (pb !== undefined) worktreeBadgeTrack.rollback.set(nextHost, next.worktreeBadge ?? DEFAULT_BADGE_CFG);
    if (pu !== undefined || pb !== undefined || optGlobalPol || optRepoPol) {
      effectiveNext = {
        ...next, ...(pu !== undefined ? { paused: pu } : {}),
        ...(pb !== undefined ? { worktreeBadge: pb } : {}),
        ...(optGlobalPol ? { globalPolicy: optGlobalPol } : {}), ...(optRepoPol ? { policy: optRepoPol } : {}),
      };
    }
  }
  const isOverlaySnap = Boolean(effectiveNext.overlay || effectiveNext.policyPlaceholder), snapIsValid = !isStale && isSnapValid(effectiveNext);
  if (!opts.fromCache && !isOverlaySnap && snapIsValid && !optGlobalPol) repoFallbackInvalidatedHosts.delete(nextHost);
  const parsedSnapAtMs = parseSnapMs(effectiveNext);
  const effectiveSnapAtMs = !opts.fromCache ? Date.now() : Number.isFinite(parsedSnapAtMs) ? parsedSnapAtMs : Date.now();
  if (snapIsValid) {
    if (effectiveNext.globalPolicy && !optGlobalPol) rememberScopedPolicy(nextHost, GLOBAL_SCOPE, effectiveNext.globalPolicy, effectiveSnapAtMs);
    if (!effectiveNext.policyPlaceholder && effectiveNext.repoRoot && effectiveNext.policy && !optGlobalPol && !optRepoPol) {
      const canonicalRepo = canonicalizeScopeKey(effectiveNext.repoRoot, effectiveNext.repos ?? [], effectiveNext.hiddenRepoPaths);
      for (const candidateScope of [effectiveNext.repoRoot, canonicalRepo]) {
        if (!candidateScope || candidateScope === GLOBAL_SCOPE) continue;
        const cKey = scopedCacheKey(nextHost, candidateScope), ex = read(scopedPolicyCacheAtom)[cKey];
        if (ex && (!isValidPolicySummary(ex.policy) || (ex.policy.hashes?.repo ?? null) !== (effectiveNext.policy.hashes?.repo ?? null) || (ex.policy.hashes?.global ?? null) !== (effectiveNext.policy.hashes?.global ?? null))) {
          deleteRecordKey(scopedPolicyCacheAtom, cKey);
        }
      }
    }
  }
  const prevCache = hostCache.get(nextHost);
  if (!isOverlaySnap) {
    if (!opts.fromCache && snapIsValid) hostCache.set(nextHost, { snapshot: effectiveNext, liveAtMs: Date.now() });
    else if (!prevCache || prevCache.liveAtMs === null) {
      hostCache.set(nextHost, { snapshot: effectiveNext, liveAtMs: prevCache?.liveAtMs ?? (opts.fromCache && snapIsValid && Number.isFinite(parsedSnapAtMs) ? parsedSnapAtMs : null) });
    }
  }
  if (fromPush && nextHost !== curHost()) return;
  clearTimer("loading");
  const prevSnap = readDisplayedSnapshot(), hostChanged = !prevSnap || prevSnap.hostId !== nextHost;
  const contextChanged = hostChanged || prevSnap.repoRoot !== effectiveNext.repoRoot;
  if (isOverlaySnap) set(displayOverlaySnapshotAtom, effectiveNext);
  else { set(displayOverlaySnapshotAtom, null); set(snapshotAtom, effectiveNext); }
  set(staleSnapshotAtom, isStale); set(liveSnapshotAtom, !isStale && opts.fromCache !== true && !effectiveNext.policyPlaceholder);
  if (!isStale) set(lastFetchErrorAtom, null);
  scheduleStaleDeadline(effectiveNext, isStale);
  if (Array.isArray(effectiveNext.hosts) && effectiveNext.hosts.length > 0) set(knownHostsAtom, effectiveNext.hosts);
  if (effectiveNext.repoRoot) set(selectedRepoAtom, effectiveNext.repoRoot); else if (hostChanged) set(selectedRepoAtom, "");
  set(loadingAtom, false);
  if (panelVisibleAtom) syncKeepAliveTimer(isPanelVisible());

  const rawScope = curScopeRaw(), { scopeKey: curScope, dirtyForRawScope } = resolveActiveScope(rawScope, effectiveNext, nextHost, hostChanged);
  const scopeRebound = curScope !== rawScope;
  if (scopeRebound) set(settingsScopeAtom, curScope);
  if (configOptimisticPolicyByLane.has(scopedCacheKey(nextHost, curScope))) return;
  if (contextChanged || scopeRebound) {
    if (!scopedMatches(read(scopedPolicyAtom), nextHost, curScope)) {
      const hit = lookupCachedScopedPolicy(nextHost, curScope, null);
      set(scopedPolicyAtom, hit ? { hostId: nextHost, scopeKey: curScope, policy: hit.policy } : null);
    }
    if (!dirtyForRawScope) set(pendingScopeAtom, null);
  }
  const draft = read(draftAtom);
  if (curScope === GLOBAL_SCOPE && effectiveNext.globalPolicy) {
    applyScopedHit(nextHost, GLOBAL_SCOPE, effectiveNext.globalPolicy, !hostChanged && !scopeRebound);
    return;
  }
  const curScoped = read(scopedPolicyAtom);
  if (scopedMatches(curScoped, nextHost, curScope)) {
    if (!dirtyForRawScope && (hostChanged || scopeRebound || !draft.dirty)) syncDraftFromPolicy(curScoped.policy, curScope, nextHost);
    return;
  }
  if (effectiveNext.policyPlaceholder) return;
  const repoMatches = curScope === GLOBAL_SCOPE || Boolean(!repoFallbackInvalidatedHosts.has(nextHost) && effectiveNext.repoRoot && sameScopePath(effectiveNext.repoRoot, curScope));
  if (repoMatches && !dirtyForRawScope && (contextChanged || scopeRebound || !draft.dirty) && !(isSettingsTabActive() && curScope === GLOBAL_SCOPE && read(scopedLoadingAtom))) {
    syncDraftFromPolicy(effectiveNext.policy, curScope, nextHost);
  }
}

async function loadDiagnostics(): Promise<void> {
  const hostId = curHost(), seq = ++seqs.diag, prev = read(diagStateAtom);
  set(diagStateAtom, prev.hostId === hostId ? { ...prev, loading: true } : { hostId, loading: true, count: 0, warnCount: 0, reportText: "" });
  try {
    const res = await plugin.request<V1DiagnosticsListResponse>("diagnostics.list", { hostId }, { timeoutMs: 10_000 });
    if (seq !== seqs.diag || curHost() !== hostId) return;
    if (res && typeof res.reportText === "string") {
      const entries = Array.isArray(res.entries) ? res.entries : [];
      const count = entries.length, warnCount = entries.filter((e) => e.level === "warn" || e.level === "error").length;
      const reportText = entries.length > 0
        ? [...entries].reverse().map((e) => `${e.at} [${e.level.toUpperCase()}] [${e.source}] ${e.event}${e.durationMs != null ? ` (${e.durationMs}ms)` : ""}: ${e.detail}`).join("\n")
        : res.reportText;
      cachedDiagByHost.set(hostId, { count, warnCount, reportText });
      set(diagStateAtom, { hostId, loading: false, count, warnCount, reportText });
      return;
    }
  } catch {}
  if (seq === seqs.diag && curHost() === hostId) set(diagStateAtom, { ...read(diagStateAtom), hostId, loading: false });
}

function buildFallbackDiagText(hostId: string, snap: V1PanelSnapshot | null, warnings: readonly string[]): string {
  const notes = [
    ...warnings.map((w) => `[WARN] [models] ${w}`),
    ...(snap?.hostError ? [`[WARN] [host] ${snap.hostError}`] : []),
    ...(snap?.policy?.error ? [`[ERROR] [policy] ${snap.policy.error}`] : []),
  ];
  return [
    "=== OwlGate Diagnostics ===", `Generated: ${new Date().toISOString()}`, `Active Host: ${hostId} (CLI=${snap?.cliVersion ?? "unknown"})`,
    ...(snap?.localCliPath ? [`CLI Path: ${snap.localCliPath}`] : []), ...(snap?.connection ? [`Connection: ${snap.connection}`] : []),
    "", `--- Events (${notes.length}) ---`, ...(notes.length > 0 ? notes : ["(no events recorded)"]), "",
  ].join("\n");
}

async function loadGuidanceStatus(force = false): Promise<void> {
  const hostId = curHost(), cached = guidanceCache.get(hostId);
  if (!force && cached && isFreshAge(cached.fetchedAtMs, PANEL_GUIDANCE_TTL_MS)) { set(guidanceStateAtom, { hostId, loading: false, status: cached.status, error: null }); return; }
  const seq = ++seqs.guidance, prev = read(guidanceStateAtom);
  set(guidanceStateAtom, { hostId, loading: true, status: prev.hostId === hostId ? prev.status : (cached?.status ?? null), error: null });
  try {
    const res = await plugin.request<V1GuidanceStatusResponse>("v1.guidance.status", { hostId, ...(force ? { force: true } : {}) }, { timeoutMs: REQ_TIMEOUT_MS });
    if (res?.ok && res.status) guidanceCache.set(hostId, { status: res.status, fetchedAtMs: Date.now() });
    if (seq !== seqs.guidance || curHost() !== hostId) return;
    set(guidanceStateAtom, res?.ok && res.status ? { hostId, loading: false, status: res.status, error: null } : { hostId, loading: false, status: null, error: res?.error ?? "读取 Agent 自动提醒状态失败" });
  } catch (err) {
    if (seq === seqs.guidance && curHost() === hostId) set(guidanceStateAtom, { hostId, loading: false, status: null, error: errMsg(err, "读取 Agent 自动提醒状态失败") });
  }
}

async function loadModels(force = false): Promise<void> {
  const hostId = curHost(), seq = ++seqs.models, prev = read(modelsStateAtom);
  set(modelsStateAtom, { hostId, loading: true, fetchedAt: prev.hostId === hostId ? prev.fetchedAt : null, warnings: prev.hostId === hostId ? prev.warnings : [], error: null });
  try {
    const res = await plugin.request<V1ModelsListResponse>("v1.models.list", { hostId, force }, { timeoutMs: REQ_TIMEOUT_MS });
    if (seq !== seqs.models || curHost() !== hostId) return;
    const list = Array.isArray(res?.models) ? res.models : [], warnings = parseCatalogWarnings(res), fetchedAt = Date.now();
    const error = warnings.length > 0 ? warnings.join("; ") : null;
    modelsCache.set(hostId, { models: list, fetchedAt, warnings, error });
    set(modelsAtom, list); set(modelsStateAtom, { hostId, loading: false, fetchedAt, warnings, error });
  } catch (err) {
    if (seq !== seqs.models || curHost() !== hostId) return;
    const msg = errMsg(err, "读取模型列表失败");
    set(modelsStateAtom, { hostId, loading: false, fetchedAt: Date.now(), warnings: [msg], error: msg });
  }
}

async function loadQuotas(force = false): Promise<void> {
  const hostId = curHost(), cached = quotasCache.get(hostId);
  if (!force && cached && isFreshAge(cached.fetchedAt, PANEL_QUOTA_TTL_MS)) {
    set(quotasStateAtom, { hostId, loading: false, fetchedAt: cached.fetchedAt, agents: cached.agents, installedAgents: cached.installedAgents ?? [], unsupported: cached.unsupported, error: null });
    return;
  }
  const seq = ++seqs.quotas, prev = read(quotasStateAtom);
  set(quotasStateAtom, {
    hostId, loading: true,
    fetchedAt: prev.hostId === hostId ? prev.fetchedAt : (cached?.fetchedAt ?? null),
    agents: prev.hostId === hostId ? prev.agents : (cached?.agents ?? []),
    installedAgents: prev.hostId === hostId ? prev.installedAgents : (cached?.installedAgents ?? []),
    unsupported: prev.hostId === hostId ? prev.unsupported : (cached?.unsupported ?? false),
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
      quotasCache.set(hostId, { agents, installedAgents, fetchedAt, unsupported: false });
      set(quotasStateAtom, { hostId, loading: false, fetchedAt, agents, installedAgents, unsupported: false, error: null });
      return;
    }
    const unsupported = Boolean(res?.unsupported);
    if (unsupported) quotasCache.set(hostId, { agents: [], installedAgents: [], fetchedAt, unsupported: true });
    set(quotasStateAtom, {
      hostId, loading: false, fetchedAt,
      agents: prev.hostId === hostId ? prev.agents : (cached?.agents ?? []),
      installedAgents: prev.hostId === hostId ? prev.installedAgents : (cached?.installedAgents ?? []),
      unsupported, error: unsupported ? null : (res?.error ?? "额度暂不可用"),
    });
  } catch (err) {
    if (seq !== seqs.quotas || curHost() !== hostId) return;
    set(quotasStateAtom, { ...read(quotasStateAtom), hostId, loading: false, error: errMsg(err, "额度暂不可用") });
  }
}

function hydrateSettingsSubTab(subTab: SettingsTab, hostId: string, forceModels: boolean): void {
  if (subTab === "review") {
    if (forceModels || needsModelRefresh(hostId)) void loadModels(false);
    void loadQuotas(false);
  } else {
    void loadDiagnostics();
    void loadGuidanceStatus();
  }
}

function hydrateSettingsAfterLiveSnap(hostId: string, liveSnap: V1PanelSnapshot | null): void {
  if (!isSettingsTabActive()) return;
  const curScope = curScopeRaw();
  if (liveSnap && !liveSnap.cliMissing && !liveSnap.dataStale && !(curScope === GLOBAL_SCOPE && liveSnap.globalPolicy)) {
    const curDraft = read(draftAtom);
    const silent = Boolean((curDraft.dirty && curDraft.scope === curScope) || scopedMatches(read(scopedPolicyAtom), hostId, curScope));
    void loadScopedPolicy(curScope, { preserveDirty: true, ...(silent ? { silent: true } : {}) });
  }
  hydrateSettingsSubTab(normalizeSettingsTab(read(settingsTabAtom)), hostId, false);
}

async function refreshSnapshot(
  repoOverride?: string | null,
  force = false,
  opts: { readonly silent?: boolean; readonly markStaleOnError?: boolean; readonly maxAgeMs?: number } = {},
): Promise<V1PanelSnapshot | null> {
  clearAutoFollowRefresh();
  const hostId = curHost(), seq = ++seqs.snapshot;
  if (hostId !== "local") { clearRemoteAgentRefresh(); lastRemoteRefreshAtMs = Date.now(); }
  set(refreshingAtom, true);
  if (!opts.silent && !isHostSnap(readDisplayedSnapshot(), hostId)) scheduleDelayedLoading(seq, hostId);
  try {
    const repoRoot = repoOverride !== undefined ? repoOverride : read(selectedRepoAtom) || null;
    const snap = await plugin.request<V1PanelSnapshot>(
      "v1.snapshot",
      {
        hostId, ...(repoRoot ? { repoRoot } : {}), ...(force ? { force: true } : {}),
        ...(!force && typeof opts.maxAgeMs === "number" && opts.maxAgeMs > 0 ? { maxAgeMs: opts.maxAgeMs } : {}),
      },
      { timeoutMs: REQ_TIMEOUT_MS },
    );
    if (seq !== seqs.snapshot || curHost() !== hostId) return null;
    if (snap) {
      applySnapshot(snap, false);
      if (repoRoot && snap.repoRoot !== repoRoot) set(selectedRepoAtom, repoRoot);
    }
    if (force && isSettingsTabActive()) {
      const curScope = curScopeRaw();
      if (!(curScope === GLOBAL_SCOPE && snap?.globalPolicy)) await loadScopedPolicy(curScope, { preserveDirty: true, skipCache: true });
      if (normalizeSettingsTab(read(settingsTabAtom)) === "review") void loadQuotas(true);
    }
    return snap ?? null;
  } catch (err) {
    if (seq !== seqs.snapshot || curHost() !== hostId) return null;
    const msg = errMsg(err, "加载 OwlGate 状态失败"), cur = readDisplayedSnapshot();
    if (!opts.silent || opts.markStaleOnError) {
      if (isHostSnap(cur, hostId)) {
        set(staleSnapshotAtom, true); set(liveSnapshotAtom, false); set(lastFetchErrorAtom, msg); scheduleStaleDeadline(cur, true);
      } else set(noticeAtom, { tone: "danger", text: msg });
    }
    return null;
  } finally {
    if (seq === seqs.snapshot) {
      clearTimer("loading"); set(loadingAtom, false); set(refreshingAtom, false);
      if (agentRefreshDeferred) {
        agentRefreshDeferred = false;
        scheduleRemoteAgentRefresh(hostId);
      }
    }
  }
}

async function runPostHostSwitchSync(target: string, switchSeq: number, repoRoot: string | null, silent: boolean): Promise<void> {
  if (switchSeq !== seqs.hostSwitch || curHost() !== target) return;
  const liveSnap = await refreshSnapshot(repoRoot, false, { maxAgeMs: SNAPSHOT_FRESHNESS_TTL_MS, ...(silent ? { silent: true, markStaleOnError: true } : {}) });
  if (switchSeq !== seqs.hostSwitch || curHost() !== target) return;
  if (!isSettingsTabActive()) { if (read(scopedLoadingAtom)) set(scopedLoadingAtom, false); return; }
  const curScope = curScopeRaw(), liveReady = Boolean(liveSnap && !liveSnap.cliMissing && !liveSnap.dataStale);
  if (!liveReady) {
    set(scopedLoadingAtom, false);
  } else if (!(curScope === GLOBAL_SCOPE && liveSnap?.globalPolicy)) {
    const hit = lookupCachedScopedPolicy(target, curScope, liveSnap);
    const hasLoaded = curScope !== GLOBAL_SCOPE && scopedMatches(read(scopedPolicyAtom), target, curScope);
    if (!hit || !isFreshAge(hit.fetchedAtMs)) {
      void loadScopedPolicy(curScope, { silent: Boolean(hit || hasLoaded), preserveDirty: true });
    } else if (curScope !== GLOBAL_SCOPE) {
      applyScopedHit(target, curScope, hit.policy, true);
    } else set(scopedLoadingAtom, false);
  }
  hydrateSettingsSubTab(normalizeSettingsTab(read(settingsTabAtom)), target, false);
}

function scheduleAutoFollowRefresh(target: string, switchSeq: number, repoRoot: string | null, silent: boolean): void {
  clearAutoFollowRefresh();
  pendingAutoFollowRefresh = { hostId: target, switchSeq, repoRoot, silent, awaitingCache: false };
  setTimer("autoFollow", () => {
    const pending = pendingAutoFollowRefresh;
    pendingAutoFollowRefresh = null;
    if (pending) void runPostHostSwitchSync(pending.hostId, pending.switchSeq, pending.repoRoot, pending.silent);
  }, AUTO_FOLLOW_DEBOUNCE_MS);
}

function setActiveWorktree(
  hostId: string, wtPath: string | null,
  info: { readonly workspaceId?: string | null; readonly repoRoot?: string | null; readonly displayName?: string | null; readonly branch?: string | null },
  curSnap?: V1PanelSnapshot | null,
): void {
  if (!wtPath) { set(activeWorktreeAtom, null); return; }
  const snap = curSnap !== undefined ? curSnap : readDisplayedSnapshot();
  const hintSnap = snap?.hostId === hostId ? snap : (hostCache.get(hostId)?.snapshot ?? null);
  set(activeWorktreeAtom, {
    hostId, workspaceId: info.workspaceId ?? null, path: wtPath, repoRoot: info.repoRoot ?? null,
    displayName: resolveWorktreeDisplayName(wtPath, info.displayName, hintSnap),
    branch: info.branch ?? null,
  });
}

function applyPassiveWorktree(wsHost: V1WorkspaceHostResponse | null | undefined): void {
  if (!wsHost?.hostId || wsHost.unresolved) return;
  const wtPath = wsHost.worktreePath ?? wsHost.repoRoot ?? null;
  if (wtPath) setActiveWorktree(wsHost.hostId, wtPath, wsHost);
}

function hydrateHostSubCaches(target: string, resetOnMiss: boolean): { readonly hasModels: boolean; readonly hasDiag: boolean } {
  const cModels = modelsCache.get(target);
  if (cModels) {
    if (resetOnMiss || read(modelsStateAtom).hostId !== target) {
      set(modelsAtom, cModels.models);
      set(modelsStateAtom, { hostId: target, loading: false, fetchedAt: cModels.fetchedAt, warnings: cModels.warnings, error: cModels.error });
    }
  } else if (resetOnMiss) {
    set(modelsAtom, []);
    set(modelsStateAtom, { hostId: null, loading: false, fetchedAt: null, warnings: [], error: null });
  }
  const cDiag = cachedDiagByHost.get(target);
  if (resetOnMiss) {
    set(diagStateAtom, cDiag ? { hostId: target, loading: false, ...cDiag } : { hostId: target, loading: false, count: 0, warnCount: 0, reportText: "" });
  }
  const cGuidance = guidanceCache.get(target);
  if (cGuidance) {
    if (resetOnMiss || read(guidanceStateAtom).hostId !== target) set(guidanceStateAtom, { hostId: target, loading: false, status: cGuidance.status, error: null });
  } else if (resetOnMiss) {
    set(guidanceStateAtom, { hostId: target, loading: false, status: null, error: null });
  }
  const cQuotas = quotasCache.get(target);
  if (cQuotas) {
    if (resetOnMiss || read(quotasStateAtom).hostId !== target) {
      set(quotasStateAtom, { hostId: target, loading: false, fetchedAt: cQuotas.fetchedAt, agents: cQuotas.agents, installedAgents: cQuotas.installedAgents ?? [], unsupported: cQuotas.unsupported, error: null });
    }
  } else if (resetOnMiss) {
    set(quotasStateAtom, { hostId: null, loading: false, fetchedAt: null, agents: [], installedAgents: [], unsupported: false, error: null });
  }
  return { hasModels: Boolean(cModels), hasDiag: Boolean(cDiag) };
}

function finishFreshCacheHit(target: string, snap: V1PanelSnapshot, repoRoot: string | null | undefined, inSettings: boolean, sTab: SettingsTab, preserveDirty: boolean): void {
  if (repoRoot) set(selectedRepoAtom, repoRoot);
  set(loadingAtom, false); set(refreshingAtom, false);
  if (inSettings) { hydrateScopeFromCache(target, curScopeRaw(), snap, { preserveDirty }); hydrateSettingsSubTab(sTab, target, false); }
}

async function switchHost(
  nextHost: string,
  opts: {
    readonly manual?: boolean; readonly auto?: boolean; readonly workspaceId?: string | null;
    readonly repoRoot?: string | null; readonly worktreePath?: string | null;
    readonly displayName?: string | null; readonly branch?: string | null; readonly expectedLookupSeq?: number;
  } = {},
): Promise<void> {
  if (opts.expectedLookupSeq !== undefined && opts.expectedLookupSeq !== seqs.workspaceLookup) return;
  seqs.workspaceLookup += 1;
  const target = nextHost.trim() || "local", wtPath = opts.worktreePath ?? opts.repoRoot ?? null;
  const activeHost = curHost(), curSnap = readDisplayedSnapshot();
  if (opts.auto && target !== activeHost && read(draftAtom).dirty) {
    set(noticeAtom, { tone: "warning", text: "当前设置页有未保存修改，已暂停自动切换主机；请先保存或撤销" });
    return;
  }
  seqs.hostSwitchApplied += 1;
  const prevPendingRefresh = pendingAutoFollowRefresh;
  clearAutoFollowRefresh();
  if (opts.auto) setActiveWorktree(target, wtPath, opts, curSnap);

  if (target === activeHost && curSnap?.hostId === target) {
    const hasPendingRefresh = Boolean(prevPendingRefresh && prevPendingRefresh.hostId === target && prevPendingRefresh.switchSeq === seqs.hostSwitch);
    let handledPendingRefresh = false;
    const preservePendingRefresh = (repoRootForSync: string | null): void => {
      if (!prevPendingRefresh) return;
      if (opts.manual) void runPostHostSwitchSync(target, prevPendingRefresh.switchSeq, repoRootForSync, prevPendingRefresh.silent);
      else if (prevPendingRefresh.awaitingCache) pendingAutoFollowRefresh = { hostId: target, switchSeq: prevPendingRefresh.switchSeq, repoRoot: repoRootForSync, silent: prevPendingRefresh.silent, awaitingCache: true };
      else scheduleAutoFollowRefresh(target, prevPendingRefresh.switchSeq, repoRootForSync, prevPendingRefresh.silent);
    };
    const resetScopePending = (nextSc: string) => { set(pendingScopeAtom, null); set(settingsScopeAtom, nextSc); set(scopedPolicyAtom, null); set(scopedLoadingAtom, true); };
    const deferOrRun = (repoRoot: string, run: () => void) => {
      if (hasPendingRefresh && prevPendingRefresh) { ++seqs.scoped; preservePendingRefresh(repoRoot); handledPendingRefresh = true; }
      else run();
    };
    if (opts.auto && opts.repoRoot) {
      set(selectedRepoAtom, opts.repoRoot);
      const curScope = curScopeRaw();
      if (isSettingsTabActive() && curScope !== GLOBAL_SCOPE && !read(draftAtom).dirty) {
        const isHiddenTarget = Boolean(curSnap.hiddenRepoPaths?.some((h) => sameScopePath(h, opts.repoRoot!)));
        const aliasedRepo = curSnap.repos?.find((r) => r.aliasPaths?.some((a) => sameScopePath(a, opts.repoRoot!)));
        if (isHiddenTarget) {
          set(pendingScopeAtom, null); set(settingsScopeAtom, GLOBAL_SCOPE);
          if (curSnap.globalPolicy) applyScopedHit(target, GLOBAL_SCOPE, curSnap.globalPolicy);
          else { set(scopedPolicyAtom, null); set(scopedLoadingAtom, true); if (!hasPendingRefresh) void loadScopedPolicy(GLOBAL_SCOPE); else ++seqs.scoped; }
        } else if (aliasedRepo) {
          const sameProj = sameScopePath(curScope, aliasedRepo.path) || Boolean(aliasedRepo.aliasPaths?.some((a) => sameScopePath(a, curScope)));
          const curScoped = read(scopedPolicyAtom);
          const loaded = Boolean(sameProj && !read(scopedLoadingAtom) && curScoped?.hostId === target && sameScopePath(curScoped.scopeKey, aliasedRepo.path));
          if (hasPendingRefresh && prevPendingRefresh) {
            if (!loaded) { resetScopePending(opts.repoRoot); ++seqs.scoped; }
            preservePendingRefresh(opts.repoRoot); handledPendingRefresh = true;
          } else if (!loaded) {
            resetScopePending(opts.repoRoot);
            const reqScopedSeq = ++seqs.scoped;
            void refreshSnapshot(opts.repoRoot, false).then((liveSnap) => {
              if (curHost() !== target || reqScopedSeq !== seqs.scoped) return;
              const rs = curScopeRaw();
              if (liveSnap && !liveSnap.cliMissing && !liveSnap.dataStale && isSettingsTabActive()) {
                if (rs === GLOBAL_SCOPE) { if (!liveSnap.globalPolicy) void loadScopedPolicy(GLOBAL_SCOPE); else set(scopedLoadingAtom, false); }
                else void loadScopedPolicy(rs);
              } else set(scopedLoadingAtom, false);
            });
          } else void refreshSnapshot(opts.repoRoot, false);
        } else if (normalizeScopePath(curScope) !== normalizeScopePath(opts.repoRoot)) {
          set(pendingScopeAtom, null); set(settingsScopeAtom, opts.repoRoot);
          const hit = lookupCachedScopedPolicy(target, opts.repoRoot, curSnap);
          if (hit) {
            applyScopedHit(target, opts.repoRoot, hit.policy);
            deferOrRun(opts.repoRoot, () => { if (!isFreshAge(hit.fetchedAtMs)) void loadScopedPolicy(opts.repoRoot!, { silent: true, preserveDirty: true }); });
          } else {
            set(scopedPolicyAtom, null); set(scopedLoadingAtom, true);
            deferOrRun(opts.repoRoot, () => void loadScopedPolicy(opts.repoRoot!));
          }
        }
      }
    }
    if (hasPendingRefresh && prevPendingRefresh && !handledPendingRefresh) preservePendingRefresh(opts.repoRoot ?? prevPendingRefresh.repoRoot ?? null);
    return;
  }

  const switchSeq = ++seqs.hostSwitch, seq = ++seqs.snapshot;
  const inSettings = isSettingsTabActive(), sTab = normalizeSettingsTab(read(settingsTabAtom));
  const syncAutoRepoScope = Boolean(opts.auto && inSettings && curScopeRaw() !== GLOBAL_SCOPE && !read(draftAtom).dirty && opts.repoRoot);
  const nextScope = syncAutoRepoScope && opts.repoRoot ? opts.repoRoot : GLOBAL_SCOPE;
  set(selectedHostAtom, target); set(displayOverlaySnapshotAtom, null); set(selectedRepoAtom, opts.repoRoot ?? "");
  clearRemoteAgentRefresh(); lastRemoteRefreshAtMs = 0;
  syncWorkerActiveHost(target, opts.repoRoot);
  set(settingsScopeAtom, nextScope); set(pendingScopeAtom, null); set(scopedLoadingAtom, syncAutoRepoScope);
  set(scopedPolicyAtom, null); set(noticeAtom, null); set(conflictRetryAtom, null); set(lastFetchErrorAtom, null);
  set(draftAtom, { ...read(draftAtom), dirty: false, baseline: null }); set(pickerAtom, CLOSED_PICKER);
  set(expandedStepAtom, null); set(selectedWorktreeAtom, null);
  set(leaseDrawerOpenAtom, false); set(scriptTestStateAtom, IDLE_SCRIPT_TEST); set(customTzModeAtom, false);
  const { hasModels, hasDiag } = hydrateHostSubCaches(target, true);

  const panelCachedEntry = hostCache.get(target);
  const repoPolicyMustMatch = Boolean(inSettings && nextScope !== GLOBAL_SCOPE && opts.repoRoot);
  const repoScopeOk = (s: V1PanelSnapshot) => !repoPolicyMustMatch || s.repoRoot === opts.repoRoot || Boolean(lookupCachedScopedPolicy(target, nextScope, null));
  if (panelCachedEntry && isFreshAge(panelCachedEntry.liveAtMs) && isSnapValid(panelCachedEntry.snapshot) && repoScopeOk(panelCachedEntry.snapshot)) {
    const displayedFresh = overlayHostCacheForRepo(target, panelCachedEntry.snapshot, opts.repoRoot);
    applySnapshot(displayedFresh, false, { stale: false, fromCache: true });
    finishFreshCacheHit(target, displayedFresh, opts.repoRoot, inSettings, sTab, false);
    return;
  }

  const warmSnap = panelCachedEntry && panelCachedEntry.liveAtMs !== null && isSnapValid(panelCachedEntry.snapshot) ? panelCachedEntry.snapshot : null;
  if (warmSnap) {
    const displayedWarm = overlayHostCacheForRepo(target, warmSnap, opts.repoRoot);
    applySnapshot(displayedWarm, false, { stale: false, fromCache: true });
    if (opts.repoRoot) set(selectedRepoAtom, opts.repoRoot);
    set(loadingAtom, false); set(refreshingAtom, true);
    if (inSettings) hydrateScopeFromCache(target, curScopeRaw(), displayedWarm, { deferLoad: true });
  } else {
    set(staleSnapshotAtom, true); set(liveSnapshotAtom, false); set(refreshingAtom, true);
  }
  let effectiveSilentSync = Boolean(warmSnap);
  if (opts.auto) pendingAutoFollowRefresh = { hostId: target, switchSeq, repoRoot: opts.repoRoot ?? null, silent: effectiveSilentSync, awaitingCache: true };

  const wantCachedModels = inSettings && sTab === "review" && !hasModels;
  const cachedReq = { hostId: target, ...(opts.repoRoot ? { repoRoot: opts.repoRoot } : {}), cachedOnly: true };
  let cached: V1PanelSnapshot | null = warmSnap, cachedModelsRes: V1ModelsListResponse | null = null;
  try {
    if (!warmSnap && wantCachedModels) {
      [cached, cachedModelsRes] = await Promise.all([
        plugin.request<V1PanelSnapshot | null>("v1.snapshot", cachedReq, { timeoutMs: 3_000 }).catch(() => null),
        plugin.request<V1ModelsListResponse | null>("v1.models.list", { hostId: target, cachedOnly: true }, { timeoutMs: 3_000 }).catch(() => null),
      ]);
    } else if (!warmSnap) {
      cached = await plugin.request<V1PanelSnapshot | null>("v1.snapshot", cachedReq, { timeoutMs: 3_000 });
    } else if (wantCachedModels) {
      cachedModelsRes = await plugin.request<V1ModelsListResponse | null>("v1.models.list", { hostId: target, cachedOnly: true }, { timeoutMs: 3_000 }).catch(() => null);
    }
  } catch { if (!warmSnap) cached = null; }
  if (switchSeq !== seqs.hostSwitch || seq !== seqs.snapshot || curHost() !== target) return;

  if (cachedModelsRes?.cached && Array.isArray(cachedModelsRes.models)) {
    const warnings = parseCatalogWarnings(cachedModelsRes), error = warnings.length > 0 ? warnings.join("; ") : null;
    modelsCache.set(target, { models: cachedModelsRes.models, fetchedAt: null, warnings, error });
    set(modelsAtom, cachedModelsRes.models);
    set(modelsStateAtom, { hostId: target, loading: false, fetchedAt: null, warnings, error });
  }
  if (!warmSnap) {
    if (isHostSnap(cached, target)) {
      const cachedValid = isSnapValid(cached);
      applySnapshot(cached, false, { stale: !cachedValid, fromCache: true });
      if (cachedValid && !cached.overlay && !cached.policyPlaceholder && isFreshAge(parseSnapMs(cached)) && repoScopeOk(cached)) {
        clearAutoFollowRefresh();
        finishFreshCacheHit(target, cached, opts.repoRoot, inSettings, sTab, false);
        return;
      }
      if (opts.repoRoot) set(selectedRepoAtom, opts.repoRoot);
      set(loadingAtom, false);
      if (cachedValid) { effectiveSilentSync = true; if (inSettings) hydrateScopeFromCache(target, curScopeRaw(), cached, { deferLoad: true }); }
    } else {
      set(displayOverlaySnapshotAtom, null); set(snapshotAtom, null); scheduleDelayedLoading(seq, target);
    }
  }
  if (inSettings && sTab === "system") { if (!hasDiag) void loadDiagnostics(); void loadGuidanceStatus(); }
  if (opts.auto) {
    const finalRepo = pendingAutoFollowRefresh?.hostId === target && pendingAutoFollowRefresh.switchSeq === switchSeq
      ? pendingAutoFollowRefresh.repoRoot : (opts.repoRoot ?? null);
    scheduleAutoFollowRefresh(target, switchSeq, finalRepo, effectiveSilentSync);
    return;
  }
  await runPostHostSwitchSync(target, switchSeq, opts.repoRoot ?? null, effectiveSilentSync);
}

async function handleJump(target: {
  readonly stepKey?: string; readonly workspaceId?: string | null;
  readonly sessionId: string | null; readonly terminalHandle: string | null; readonly worktreePath: string;
  readonly agent: string | null; readonly startedAt: string; readonly running: boolean; readonly allowResume?: boolean;
}): Promise<void> {
  if (read(jumpingStepKeyAtom) !== null) return;
  const lockKey = target.stepKey || target.sessionId || target.worktreePath || "__jump__";
  set(jumpingStepKeyAtom, lockKey);
  set(noticeAtom, null);
  try {
    const res = await plugin.request<V1JumpResult>("v1.jump", {
      sessionId: target.sessionId, terminalHandle: target.terminalHandle, worktreePath: target.worktreePath,
      ...(target.workspaceId ? { workspaceId: target.workspaceId } : {}),
      agent: target.agent, startedAt: target.startedAt, running: target.running,
      ...(target.allowResume !== undefined ? { allowResume: target.allowResume } : {}), hostId: curHost(),
    });
    if (res?.message) set(noticeAtom, { tone: !res.ok ? (res.mode === "error" ? "danger" : "warning") : "neutral", text: res.message });
  } catch (err) { set(noticeAtom, { tone: "danger", text: errMsg(err, "跳转会话失败") }); }
  finally { if (read(jumpingStepKeyAtom) === lockKey) set(jumpingStepKeyAtom, null); }
}

async function handleOpenFindingFile(worktreePath: string, file: string, line: number | null): Promise<void> {
  set(noticeAtom, null);
  try {
    const res = await plugin.request<V1OpenFileResponse>("v1.openFile", { hostId: curHost(), worktreePath, file, line });
    if (!res?.ok) set(noticeAtom, { tone: "warning", text: res?.message ?? "无法打开文件" });
  } catch (err) { set(noticeAtom, { tone: "warning", text: errMsg(err, "无法打开文件") }); }
}

async function runHostAction(
  key: string, method: string, payload: Record<string, unknown>, fallbackOk: string,
  opts: { readonly timeoutMs?: number; readonly busyAtom?: Atom<boolean>; readonly failText?: string; readonly reloadDiagOnHost?: boolean } = {},
): Promise<boolean> {
  const actionHost = curHost(), fail = opts.failText ?? "操作失败";
  if (opts.busyAtom) set(opts.busyAtom, true); else set(pendingActionAtom, key);
  set(noticeAtom, null);
  try {
    const res = await plugin.request<V1ActionResult>(method, { hostId: actionHost, ...payload }, { timeoutMs: opts.timeoutMs ?? REQ_TIMEOUT_MS });
    if (curHost() !== actionHost) { if (res?.snapshot) applySnapshot(res.snapshot, true); return Boolean(res?.ok); }
    if (res?.snapshot) applySnapshot(res.snapshot, false);
    set(noticeAtom, res?.ok ? { tone: "success", text: res.message ?? fallbackOk } : { tone: "danger", text: res?.error ?? res?.message ?? fail });
    return Boolean(res?.ok);
  } catch (err) {
    if (curHost() === actionHost) set(noticeAtom, { tone: "danger", text: errMsg(err, fail) });
    return false;
  } finally {
    if (opts.busyAtom) set(opts.busyAtom, false);
    else if (read(pendingActionAtom) === key) set(pendingActionAtom, null);
    if (opts.reloadDiagOnHost && curHost() === actionHost) void loadDiagnostics();
  }
}

function parsePositiveInt(raw: string): number | null {
  const t = raw.trim();
  if (!/^\d+$/.test(t)) return null;
  const n = Number.parseInt(t, 10);
  return Number.isSafeInteger(n) && n >= 1 ? n : null;
}

const sameCandidates = (a: readonly CandidateDraft[], b: readonly PolicyCandidateView[]): boolean =>
  a.length === b.length && a.every((c, i) => {
    const o = b[i]!;
    return c.agent.trim() === o.agent && c.model.trim() === o.model && c.effort === (o.effort ?? "high") && (c.enabled !== false) === (o.enabled !== false);
  });

function validateConfigDraft(
  baseline: PolicySummaryView | null,
): { readonly ok: true; readonly patch: PolicySavePatch; readonly hasChanges: boolean } | { readonly ok: false; readonly reason: string } {
  const d = read(draftAtom);
  if (d.reviewer.some((c) => !c.agent.trim() || !c.model.trim())) return { ok: false, reason: "每个 Reviewer 候选都需要选择模型" };
  if (d.oracle.some((c) => !c.agent.trim() || !c.model.trim())) return { ok: false, reason: "每个 Oracle 候选都需要选择模型" };
  const [arbitrateAfter, maxRounds, rotateRounds, rotateTokens] = [d.arbitrateAfter, d.maxRounds, d.rotateRounds, d.rotateTokens].map(parsePositiveInt);
  if (arbitrateAfter == null || maxRounds == null || rotateRounds == null || rotateTokens == null) return { ok: false, reason: "轮数和 Token 阈值必须是正整数" };
  if (maxRounds < arbitrateAfter) return { ok: false, reason: "轮数上限不能小于自动仲裁轮数" };
  const rolesPatch: { oracle?: readonly CandidateDraft[]; reviewer?: readonly CandidateDraft[] } = {};
  if (!baseline || !sameCandidates(d.oracle, baseline.oracleCandidates)) rolesPatch.oracle = normCandidates(d.oracle, "xhigh");
  if (!baseline || !sameCandidates(d.reviewer, baseline.reviewerCandidates)) rolesPatch.reviewer = normCandidates(d.reviewer, "high");
  const cfPatch: { reviewer?: ReviewerFamilyMode; oracle?: ReviewerFamilyMode } = {};
  if (!baseline || d.reviewerFamily !== normalizeFamilyMode(baseline.crossFamily?.reviewer)) cfPatch.reviewer = d.reviewerFamily;
  if (!baseline || d.oracleFamily !== normalizeFamilyMode(baseline.crossFamily?.oracle)) cfPatch.oracle = d.oracleFamily;
  const revPatch: Record<string, number> = {};
  for (const [k, nv, pv] of [
    ["arbitrate_after", arbitrateAfter, baseline?.review?.arbitrate_after], ["max_rounds", maxRounds, baseline?.review?.max_rounds],
    ["rotate_after_rounds", rotateRounds, baseline?.review?.rotate_after_rounds], ["rotate_after_tokens", rotateTokens, baseline?.review?.rotate_after_tokens],
  ] as const) if (!baseline || nv !== pv) revPatch[k] = nv;
  const quotaPatch = diffQuotaPatch(d.quota, baseline ? normalizeQuotaMap(baseline.quota?.agents) : null);
  const draftScope: "global" | "repo" = d.scope === GLOBAL_SCOPE ? "global" : "repo";
  const delValid = validateDelegationDraft(d.delegation, draftScope);
  if (!delValid.ok) return { ok: false, reason: delValid.reason };
  const delegationPatch = diffDelegationPatch(d.delegation, baseline ? normalizeDelegationDraft(baseline.delegation) : null, draftScope);
  const patch: PolicySavePatch = {
    ...(Object.keys(rolesPatch).length > 0 ? { roles: rolesPatch } : {}),
    ...(Object.keys(cfPatch).length > 0 ? { cross_family: cfPatch } : {}),
    ...(Object.keys(revPatch).length > 0 ? { review: revPatch } : {}),
    ...(quotaPatch ? { quota: quotaPatch } : {}),
    ...(delegationPatch ? { delegation: delegationPatch } : {}),
  };
  return { ok: true, patch, hasChanges: Object.keys(patch).length > 0 };
}

function filterModels(catalog: readonly ModelOptionView[], agent: string, query: string): readonly ModelOptionView[] {
  const q = query.trim().toLowerCase();
  return sortModels(q ? catalog.filter((m) => [m.agent, agentLabel(m.agent), m.model, m.family, modelDisplayName(m)].some((s) => s.toLowerCase().includes(q))) : catalog.filter((m) => m.agent === agent));
}

export function buildManualUpgradeCmd(isLocal: boolean, platform: string | null, version: string): string {
  const cmd = `npm install -g owlgate@${version}`;
  if (isLocal) return cmd;
  if (platform === "win32") {
    return [
      `${cmd}; if ($LASTEXITCODE -eq 0) {`,
      `$p = (npm prefix -g); if ($LASTEXITCODE -eq 0 -and $p) {`,
      `$g = Join-Path $p 'owlgate.cmd';`,
      `$n = (Get-Command node -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1).Source;`,
      `$nd = if ($n) { Split-Path -Parent $n } elseif (Test-Path -LiteralPath (Join-Path $p 'node.exe')) { $p } else { '' };`,
      `if ((Test-Path -LiteralPath $g -PathType Leaf) -and $nd) {`,
      `& $g version *> $null; if ($LASTEXITCODE -eq 0) {`,
      `$s = "$env:LOCALAPPDATA\\owlgate\\owlgate.cmd";`,
      `$b = "$env:LOCALAPPDATA\\owlgate\\bin\\owlgate.bundle.mjs";`,
      `$i = Get-Item -LiteralPath $s -Force -ErrorAction SilentlyContinue;`,
      `$owned = ($null -eq $i) -or ((-not $i.PSIsContainer) -and -not ($i.Attributes -band [IO.FileAttributes]::ReparsePoint)`,
      `-and (@(Get-Content -LiteralPath $s) | Where-Object { $_ -eq 'rem owlgate-plugin-shim' }));`,
      `if ($owned) {`,
      `New-Item -ItemType Directory -Force -Path "$env:LOCALAPPDATA\\owlgate" *> $null;`,
      `$t = "$env:LOCALAPPDATA\\owlgate\\owlgate.new.cmd";`,
      `[IO.File]::WriteAllLines($t, [string[]]@('@echo off', 'rem owlgate-plugin-shim', 'setlocal', 'set "NODE_USE_ENV_PROXY=1"',`,
      `"set \`"PATH=$nd;%PATH%\`"", "call \`"$g\`" %*"), (New-Object Text.UTF8Encoding $false));`,
      `$ok = $false; if ($?) { $sp = $env:PATH; try {`,
      `$env:PATH = "$env:LOCALAPPDATA\\owlgate;$env:SystemRoot\\System32"; & $t version *> $null; $ok = ($LASTEXITCODE -eq 0)`,
      `} finally { $env:PATH = $sp } };`,
      `if ($ok) { Move-Item -Force -LiteralPath $t -Destination $s;`,
      `if ($?) { Remove-Item -Force -ErrorAction SilentlyContinue $b } }`,
      `else { Remove-Item -Force -ErrorAction SilentlyContinue $t } }`,
      `elseif ((Test-Path -LiteralPath $s -PathType Leaf) -and (Test-Path -LiteralPath $b -PathType Leaf)) {`,
      `$bk = "$b.bak.$PID"; Move-Item -Force -LiteralPath $b -Destination $bk -ErrorAction SilentlyContinue;`,
      `if (Test-Path -LiteralPath $bk -PathType Leaf) { $ok = $false; $sp = $env:PATH; try {`,
      `$env:PATH = "$env:LOCALAPPDATA\\owlgate;$env:PATH"; $LASTEXITCODE = 1; & $s version *> $null; $ok = ($LASTEXITCODE -eq 0)`,
      `} catch { $ok = $false } finally { $env:PATH = $sp };`,
      `if ($ok) { Remove-Item -Force -ErrorAction SilentlyContinue $bk }`,
      `else { Move-Item -Force -LiteralPath $bk -Destination $b -ErrorAction SilentlyContinue } } } } } } }`,
    ].join(" ");
  }
  return [
    `${cmd} && { _g="$(npm prefix -g)/bin/owlgate";`,
    `_s="$HOME/.local/bin/owlgate";`,
    `_b="$HOME/.local/share/owlgate/bin/owlgate.bundle.mjs";`,
    `if [ -x "$_g" ] && "$_g" version >/dev/null 2>&1; then _r=0;`,
    `if [ ! -e "$_s" ] && [ ! -L "$_s" ]; then mkdir -p "$HOME/.local/bin" && ln -sf "$_g" "$_s" && _r=1;`,
    `elif [ -f "$_s" ] && [ ! -L "$_s" ] && grep -Fq '# owlgate-plugin-shim' "$_s" 2>/dev/null; then ln -sf "$_g" "$_s" && _r=1; fi;`,
    `if [ -f "$_b" ]; then if [ "$_r" = 1 ]; then`,
    `if PATH="$HOME/.local/bin:$PATH" owlgate version >/dev/null 2>&1; then rm -f "$_b"; fi;`,
    `else _bk="$_b.bak.$$"; if mv "$_b" "$_bk" 2>/dev/null; then`,
    `if PATH="$HOME/.local/bin:$PATH" owlgate version >/dev/null 2>&1; then rm -f "$_bk";`,
    `else mv "$_bk" "$_b" 2>/dev/null || true; fi; fi; fi; fi; fi; }`,
  ].join(" ");
}

async function syncFollowWorkspaceNow(): Promise<void> {
  if (!read(followWorkspaceAtom)) return;
  const lookupSeq = ++seqs.workspaceLookup;
  try {
    const wsHost = await plugin.request<V1WorkspaceHostResponse | null>("v1.workspaceHost", {}, { timeoutMs: 5_000 });
    if (lookupSeq !== seqs.workspaceLookup || !read(followWorkspaceAtom)) return;
    if (wsHost?.hostId && !wsHost.unresolved && wsHost.workspaceId) {
      await switchHost(wsHost.hostId, {
        manual: false, auto: true, workspaceId: wsHost.workspaceId, repoRoot: wsHost.repoRoot, worktreePath: wsHost.worktreePath ?? wsHost.repoRoot ?? null,
        displayName: wsHost.displayName ?? null, branch: wsHost.branch ?? null, expectedLookupSeq: lookupSeq,
      });
    }
  } catch {}
}

function hydrateHostViewFromPluginCaches(hostId: string): void {
  const existingSnap = read(snapshotAtom);
  if (existingSnap && !isValidCachedSnap(existingSnap)) set(snapshotAtom, null);
  if (!isHostSnap(existingSnap, hostId)) {
    const cachedHost = hostCache.get(hostId);
    if (cachedHost) applySnapshot(cachedHost.snapshot, false, { stale: Boolean(cachedHost.snapshot.dataStale), fromCache: true });
  } else {
    if (existingSnap.repoRoot && !read(selectedRepoAtom)) set(selectedRepoAtom, existingSnap.repoRoot);
    if (Array.isArray(existingSnap.hosts) && existingSnap.hosts.length > 0) set(knownHostsAtom, existingSnap.hosts);
    const curScope = curScopeRaw();
    if (!scopedMatches(read(scopedPolicyAtom), hostId, curScope)) {
      const hit = lookupCachedScopedPolicy(hostId, curScope, existingSnap);
      if (hit) {
        set(scopedPolicyAtom, { hostId, scopeKey: curScope, policy: hit.policy });
        if (!read(draftAtom).dirty) syncDraftFromPolicy(hit.policy, curScope, hostId);
      }
    }
  }
  hydrateHostSubCaches(hostId, false);
}

async function initPanel(): Promise<void> {
  const initLookupSeq = ++seqs.workspaceLookup, initSwitchSeq = seqs.hostSwitchApplied;
  hydrateHostViewFromPluginCaches(curHost());
  let initRepoRoot: string | null = null;
  if (read(followWorkspaceAtom)) {
    try {
      const wsHost = await plugin.request<V1WorkspaceHostResponse | null>("v1.workspaceHost", {}, { timeoutMs: 5_000 });
      if (initSwitchSeq !== seqs.hostSwitchApplied) return;
      if (initLookupSeq === seqs.workspaceLookup && wsHost?.hostId && !wsHost.unresolved && wsHost.workspaceId) {
        if (read(followWorkspaceAtom)) {
          const hostChanged = wsHost.hostId !== curHost();
          if (hostChanged) { set(selectedHostAtom, wsHost.hostId); hydrateHostViewFromPluginCaches(wsHost.hostId); }
          if (wsHost.repoRoot) { initRepoRoot = wsHost.repoRoot; set(selectedRepoAtom, wsHost.repoRoot); }
          if (curScopeRaw() !== GLOBAL_SCOPE) { if (wsHost.repoRoot) set(settingsScopeAtom, wsHost.repoRoot); else if (hostChanged) set(settingsScopeAtom, GLOBAL_SCOPE); }
        }
        applyPassiveWorktree(wsHost);
      }
    } catch { if (initSwitchSeq !== seqs.hostSwitchApplied) return; }
  } else {
    void plugin.request<V1WorkspaceHostResponse | null>("v1.workspaceHost", {}, { timeoutMs: 5_000 })
      .then((wsHost) => { if (initLookupSeq === seqs.workspaceLookup) applyPassiveWorktree(wsHost); }).catch(() => {});
  }
  if (initSwitchSeq !== seqs.hostSwitchApplied) return;
  const initHost = curHost(), hostCached = hostCache.get(initHost);
  let cachedSnap: V1PanelSnapshot | null = hostCached?.snapshot ?? null;
  const ageOf = (refMs: number) => (Number.isFinite(refMs) ? Date.now() - refMs : Number.POSITIVE_INFINITY);
  let cachedAgeMs = hostCached ? ageOf(hostCached.liveAtMs ?? parseSnapMs(hostCached.snapshot)) : Number.POSITIVE_INFINITY;
  if (!isSnapValid(cachedSnap) || cachedSnap?.policyPlaceholder) {
    try {
      const wc = await plugin.request<V1PanelSnapshot | null>("v1.snapshot", { hostId: initHost, ...(initRepoRoot ? { repoRoot: initRepoRoot } : {}), cachedOnly: true }, { timeoutMs: 3_000 });
      if (initSwitchSeq !== seqs.hostSwitchApplied) return;
      if (curHost() === initHost && isHostSnap(wc, initHost)) { cachedSnap = wc; cachedAgeMs = ageOf(parseSnapMs(wc)); }
    } catch { if (initSwitchSeq !== seqs.hostSwitchApplied) return; }
  }
  if (initSwitchSeq !== seqs.hostSwitchApplied || curHost() !== initHost) return;
  let silent = false;
  if (cachedSnap) {
    const displaySnap = overlayHostCacheForRepo(initHost, cachedSnap, initRepoRoot), cachedValid = isSnapValid(displaySnap);
    applySnapshot(displaySnap, false, { stale: !cachedValid, fromCache: true });
    if (initRepoRoot) set(selectedRepoAtom, initRepoRoot);
    if (cachedValid) {
      const repoPolicyMissing = Boolean(initRepoRoot && cachedSnap.repoRoot !== initRepoRoot && !lookupCachedScopedPolicy(initHost, initRepoRoot, null));
      if (!cachedSnap.overlay && !displaySnap.policyPlaceholder && !repoPolicyMissing && cachedAgeMs >= 0 && cachedAgeMs < SNAPSHOT_FRESHNESS_TTL_MS) {
        syncWorkerActiveHost(initHost, initRepoRoot ?? (read(selectedRepoAtom) || displaySnap.repoRoot || null));
        if (isSettingsTabActive()) { hydrateScopeFromCache(initHost, curScopeRaw(), displaySnap, { preserveDirty: true }); hydrateSettingsSubTab(normalizeSettingsTab(read(settingsTabAtom)), initHost, false); }
        return;
      }
      silent = true;
    }
  }
  const liveSnap = await refreshSnapshot(curHost() === initHost ? (initRepoRoot ?? undefined) : undefined, false, silent ? { silent: true, maxAgeMs: SNAPSHOT_FRESHNESS_TTL_MS } : {});
  if (initSwitchSeq === seqs.hostSwitchApplied) hydrateSettingsAfterLiveSnap(curHost(), liveSnap);
}

const Grow = (p: { readonly children?: unknown }) => <Box grow minWidth={0}>{p.children}</Box>;
const NoShrink = (p: { readonly children?: unknown }) => <Box shrink={false}>{p.children}</Box>;
const HRow = (p: { readonly wrap?: boolean; readonly children?: unknown }) => <Row gap="xs" align="center" {...(p.wrap ? { wrap: true } : {})}>{p.children}</Row>;
const SplitRow = (p: { readonly align?: "start" | "center" | "end"; readonly gap?: "xs" | "sm"; readonly wrap?: boolean; readonly children?: unknown }) =>
  <Row justify="between" align={p.align ?? "center"} gap={p.gap ?? "xs"} {...(p.wrap ? { wrap: true } : {})}>{p.children}</Row>;
const GhostIcon = (p: { readonly icon: string; readonly label: string; readonly tooltip?: string; readonly size?: "xs" | "sm"; readonly disabled?: boolean; readonly onPress: () => void }) =>
  <IconButton icon={p.icon} label={p.label} tooltip={p.tooltip ?? p.label} size={p.size ?? "xs"} variant="ghost" {...(p.disabled !== undefined ? { disabled: p.disabled } : {})} onPress={p.onPress} />;
const BrandIcon = (p: { readonly src: string | null; readonly size?: number }) => !p.src ? null :
  <Box width={p.size ?? 16} height={p.size ?? 16} shrink={false} align="center" justify="center"><Image src={p.src} alt="" size="full" fit="contain" /></Box>;
function Chip(p: { readonly tone?: Tone; readonly label: string; readonly pill?: boolean }) {
  const tone = p.tone ?? "neutral", isNeutral = tone === "neutral";
  return (
    <Box
      direction="row"
      align="center"
      shrink={false}
      paddingX={p.pill ? "sm" : "xs"}
      paddingY="none"
      radius={p.pill ? "full" : "sm"}
      border={isNeutral ? true : tone}
      background={isNeutral ? "muted" : tone}
    >
      <Text size="xs" weight="medium" tone={tone} {...(!p.pill ? { muted: isNeutral } : {})}>
        {p.label}
      </Text>
    </Box>
  );
}
const StatusPill = (p: { readonly tone: Tone; readonly label: string }) => <Chip {...p} pill />;
const Muted = (p: { readonly truncate?: boolean; readonly children?: unknown }) => <Text size="xs" muted {...(p.truncate ? { truncate: true } : {})}>{p.children}</Text>;
const Btn = (p: {
  readonly key?: string | number;
  readonly v?: "solid" | "outline" | "ghost";
  readonly tone?: Tone;
  readonly icon?: string;
  readonly tip?: string;
  readonly disabled?: boolean;
  readonly onPress: () => void;
  readonly children?: unknown;
}) => (
  <Button
    {...(p.key !== undefined ? { key: p.key } : {})}
    size="xs"
    variant={p.v ?? "ghost"}
    {...(p.tone ? { tone: p.tone } : {})}
    {...(p.icon ? { icon: p.icon } : {})}
    {...(p.tip ? { tooltip: p.tip } : {})}
    {...(p.disabled !== undefined ? { disabled: p.disabled } : {})}
    onPress={p.onPress}
  >
    {p.children}
  </Button>
);
const SysRow = (p: { readonly label: string; readonly right: unknown }) =>
  <Row align="center" gap="sm"><Box width={68} shrink={false}><Muted>{p.label}</Muted></Box><Grow>{typeof p.right === "string" ? <Text size="xs" truncate>{p.right}</Text> : p.right}</Grow></Row>;
const SysCard = (p: { readonly title: string; readonly right?: unknown; readonly children?: unknown }) =>
  <Box direction="column" gap="xs" padding="sm" radius="md" background="card" border><SplitRow><Text size="sm" weight="semibold">{p.title}</Text>{p.right ? <NoShrink>{p.right}</NoShrink> : null}</SplitRow>{p.children}</Box>;
const IconTitleRow = (p: {
  readonly icon: string | null;
  readonly title: string;
  readonly titleSize?: "xs" | "sm";
  readonly titleWeight?: "regular" | "medium" | "semibold";
  readonly badge?: string;
  readonly meta?: string | null;
  readonly warnMeta?: string | null;
  readonly right?: unknown;
}) => (
  <SplitRow>
    <Grow>
      <HRow>
        <BrandIcon src={p.icon} size={16} />
        <Grow>
          <Stack gap="none">
            <HRow>
              <Text size={p.titleSize ?? "sm"} weight={p.titleWeight ?? "semibold"} truncate>{p.title}</Text>
              {p.badge ? <Badge tone="neutral">{p.badge}</Badge> : null}
            </HRow>
            {p.meta || p.warnMeta ? (
              p.warnMeta ? (
                <HRow>
                  <Muted truncate>{p.meta ?? ""}</Muted>
                  <NoShrink><Text size="xs" tone="warning">{`· ${p.warnMeta}`}</Text></NoShrink>
                </HRow>
              ) : (
                <Muted truncate>{p.meta}</Muted>
              )
            ) : null}
          </Stack>
        </Grow>
      </HRow>
    </Grow>
    {p.right ?? null}
  </SplitRow>
);
const Segmented = (p: { readonly columns?: 2 | 3; readonly items: readonly { readonly id: string; readonly label: string; readonly active: boolean; readonly disabled?: boolean; readonly onPress: () => void }[] }) => (
  <Box columns={p.columns ?? 2} gap="xs" padding="xs" radius="md" background="muted">
    {p.items.map((it) => <Button key={it.id} variant={it.active ? "solid" : "ghost"} tone="neutral" size="xs" {...(it.disabled !== undefined ? { disabled: it.disabled } : {})} onPress={it.onPress}>{it.label}</Button>)}
  </Box>
);

export function setup(ctx: PanelContext): void {
  panelVisibleAtom = ctx?.visible ?? null;
  const snapSub = plugin.on("v1.snapshot.updated", (payload) => {
    if (payload && typeof payload === "object") applySnapshot(payload as V1PanelSnapshot, true);
  });
  const hostSub = plugin.on("v1.workspaceHost.changed", (payload) => {
    if (!payload || typeof payload !== "object") return;
    const ev = payload as V1WorkspaceHostResponse;
    if (ev.workspaceId) seqs.workspaceLookup += 1;
    if (!ev.hostId || ev.unresolved) return;
    applyPassiveWorktree(ev);
    set(selectedWorktreeAtom, null); set(expandedStepAtom, null);
    if (!read(followWorkspaceAtom)) return;
    void switchHost(ev.hostId, {
      manual: false, auto: true, workspaceId: ev.workspaceId ?? null, repoRoot: ev.repoRoot, worktreePath: ev.worktreePath ?? ev.repoRoot ?? null,
      displayName: ev.displayName ?? null, branch: ev.branch ?? null,
    });
  });
  const agentSub = plugin.on("v1.agentStatus.changed", (payload) => {
    const hostId = payload && typeof payload === "object" && typeof (payload as { hostId?: unknown }).hostId === "string"
      ? (payload as { hostId: string }).hostId
      : undefined;
    scheduleRemoteAgentRefresh(hostId);
  });
  ctx.subscriptions.push(snapSub, hostSub, agentSub, { dispose: () => { clearAllTimers(); panelVisibleAtom = null; } });
  void initPanel();
}

export default function Panel() {
  void read(staleClockTickAtom);
  if (panelVisibleAtom) syncKeepAliveTimer(Boolean(read(panelVisibleAtom)));
  const rawSnap = readDisplayedSnapshot(), hostId = curHost();
  const snap = isHostSnap(rawSnap, hostId) ? rawSnap : null;
  const isLoading = read(loadingAtom) && !snap, isRefreshing = read(refreshingAtom);
  const tab = normalizeTab(read(activeTab)), sTab = normalizeSettingsTab(read(settingsTabAtom));
  const notice = read(noticeAtom), pending = read(pendingActionAtom), isBusy = pending !== null;
  const models = read(modelsAtom), mState = read(modelsStateAtom), diag = read(diagStateAtom);
  const draft = read(draftAtom), picker = read(pickerAtom);
  const repoPath = read(selectedRepoAtom) || snap?.repoRoot || "";
  const targetCliVersion = snap?.pluginVersion ?? null;
  const cliIsOutdated = Boolean(snap && !snap.cliMissing && snap.cliVersion && targetCliVersion && compareSemverLocal(targetCliVersion, snap.cliVersion) > 0);
  const cliIsNewer = Boolean(snap && !snap.cliMissing && snap.cliVersion && targetCliVersion && compareSemverLocal(snap.cliVersion, targetCliVersion) > 0);
  const isDarkTheme = env?.theme?.colorScheme !== "light";

  const hosts = snap?.hosts?.length ? snap.hosts : read(knownHostsAtom);
  const currentHost = hosts.find((h) => h.hostId === hostId);
  const hostLabel = currentHost?.label ?? (hostId === "local" ? "本地" : hostId.replace(/^env:/, ""));
  const hostOptions = (hosts.some((h) => h.hostId === hostId)
    ? hosts : [{ hostId, label: hostLabel, kind: "environment" as const, reachable: true, stale: false }, ...hosts]
  ).map((h) => { const b = h.hostId === "local" ? "本地" : h.label; return { value: h.hostId, label: h.stale ? `${b}（离线）` : b }; });

  const rawRepos = snap?.repos ?? [];
  const { scopeKey } = resolveActiveScope(curScopeRaw(), snap, hostId, false);
  const isGlobalScope = scopeKey === GLOBAL_SCOPE, scopeRepoRoot = isGlobalScope ? null : scopeKey;
  const pendingScope = read(pendingScopeAtom);
  const scopeOptions = [
    { value: GLOBAL_SCOPE, label: "全局默认" },
    ...rawRepos.filter((r) => r.hasOverride === true).map((r) => ({ value: r.path, label: `${r.name}（有覆盖）` })),
    ...rawRepos.filter((r) => r.hasOverride !== true).map((r) => ({ value: r.path, label: r.name })),
    ...(!isGlobalScope && !rawRepos.some((r) => r.path === scopeKey) ? [{ value: scopeKey, label: scopeKey }] : []),
  ];
  const scopedEntry = read(scopedPolicyAtom), scopeLoading = read(scopedLoadingAtom);
  const livePol = scopedMatches(scopedEntry, hostId, scopeKey) ? scopedEntry.policy : scopeLoading ? null : (snap?.policy ?? null);
  const isDirty = draft.dirty && draft.scope === scopeKey;
  const activePol = isDirty && scopedMatches(draft.baseline, hostId, scopeKey) ? draft.baseline.policy : livePol;
  const isStaleSnapshot = Boolean(read(staleSnapshotAtom) || (!snap?.cliMissing && (snap?.dataStale || currentHost?.stale)));
  const lastFetchErr = read(lastFetchErrorAtom), hostReady = Boolean(snap && !snap.cliMissing && !isStaleSnapshot);
  const cliUpgradeReady = Boolean(snap && !isRefreshing && read(liveSnapshotAtom) && (snap.cliMissing || (cliIsOutdated && currentHost?.reachable !== false && !currentHost?.stale)));
  const cliActionLocked = isBusy || (isStaleSnapshot && !cliUpgradeReady);

  const effectivePresence: "online" | "resting" = snap?.delegation?.supported ? snap.delegation.presence : (snap?.presence ?? "online");
  const activeLease = snap?.delegation?.activeLease ?? null;
  const remainingLeaseText = formatRemainingLeaseMs(snap?.delegation?.remainingLeaseMs);
  const headerStatus: { readonly tone: Tone; readonly text: string } = !snap
    ? { tone: "neutral", text: isLoading ? "连接中" : "—" }
    : snap.cliMissing ? { tone: "danger", text: "未连接" }
      : isStaleSnapshot ? { tone: "warning", text: "已离线" }
        : snap.paused ? { tone: "warning", text: "已暂停" }
          : effectivePresence === "resting"
            ? { tone: "neutral", text: remainingLeaseText ? `托管中 · 剩 ${remainingLeaseText}` : "托管中" }
            : { tone: "success", text: "运行中" };

  const draftCheck = validateConfigDraft(activePol);
  const patchDraft = (update: Partial<DraftState>) => {
    const cur = read(draftAtom);
    set(draftAtom, {
      ...cur, ...update, dirty: true, scope: scopeKey,
      baseline: scopedMatches(cur.baseline, hostId, scopeKey) ? cur.baseline : livePol ? { hostId, scopeKey, policy: livePol } : cur.baseline,
    });
  };
  const updateCandidates = (role: RoleKey, fn: (prev: readonly CandidateDraft[]) => readonly CandidateDraft[]) => {
    const cur = read(draftAtom);
    patchDraft(role === "oracle" ? { oracle: fn(cur.oracle) } : { reviewer: fn(cur.reviewer) });
  };
  const fieldProps = (label: string, key: string, extra?: string) => {
    const src = !isGlobalScope ? activePol?.fieldSources?.[key] : undefined;
    const tag = src === "repo" ? "仓库覆盖" : src === "global" ? "继承全局" : src === "default" ? "继承默认" : undefined;
    const desc = [tag, extra].filter(Boolean).join(" · ");
    return desc ? { label, description: desc } : { label };
  };
  const applyScopeSwitch = (nextScope: string) => {
    set(pendingScopeAtom, null); set(conflictRetryAtom, null); set(settingsScopeAtom, nextScope);
    set(draftAtom, { ...read(draftAtom), dirty: false, baseline: null }); set(pickerAtom, CLOSED_PICKER); set(customTzModeAtom, false);
    hydrateScopeFromCache(hostId, nextScope, !isStaleSnapshot ? snap : null, { preserveDirty: false });
  };
  const expectHash = (pol: PolicySummaryView | null, layer: "global" | "repo"): string | undefined =>
    pol?.hashes ? ((layer === "global" ? pol.hashes.global : pol.hashes.repo) ?? "absent") : undefined;
  const expectRepoPath = (pol: PolicySummaryView | null): string | undefined =>
    !pol ? undefined : pol.layers !== undefined ? (pol.layers.repo ?? undefined) : pol.source === "repo" && pol.path ? pol.path : undefined;

  const extractPolicyFromRes = (res: V1ActionResult | null | undefined, actionScope: string, exactRepoMatch: boolean) => {
    const snapFresh = Boolean(res?.snapshot && !res.snapshot.dataStale && !res.snapshot.cliMissing);
    if (res?.policy) return res.policy;
    if (!snapFresh) return undefined;
    if (actionScope === GLOBAL_SCOPE) return res?.snapshot?.globalPolicy;
    const snapRepo = res?.snapshot?.repoRoot;
    return snapRepo && (exactRepoMatch ? snapRepo === actionScope : sameScopePath(snapRepo, actionScope)) ? res?.snapshot?.policy : undefined;
  };
  const bumpLaneCount = (laneKey: string, delta: 1 | -1) => {
    const nextCnt = Math.max(0, (configInFlightCountByLane.get(laneKey) ?? (delta < 0 ? 1 : 0)) + delta);
    if (nextCnt === 0) configInFlightCountByLane.delete(laneKey); else configInFlightCountByLane.set(laneKey, nextCnt);
    set(configSaveInFlightAtom, Math.max(0, read(configSaveInFlightAtom) + delta));
  };
  const applyResSnap = (nextSnap: V1PanelSnapshot, pol: PolicySummaryView | undefined, stillOnHost: boolean, okStaleGuard: boolean) => {
    if (stillOnHost && okStaleGuard && nextSnap.dataStale && !pol) {
      set(staleSnapshotAtom, true); set(liveSnapshotAtom, false);
      if (nextSnap.hostError) set(lastFetchErrorAtom, nextSnap.hostError);
    } else applySnapshot(nextSnap, !stillOnHost);
  };
  const applyScopePol = (actionHost: string, targetScope: string, pol: PolicySummaryView, preserveDirty: boolean, curDraft: DraftState) => {
    set(scopedPolicyAtom, { hostId: actionHost, scopeKey: targetScope, policy: pol });
    if (preserveDirty) set(draftAtom, rebaseDirtyDraftOntoPolicy(curDraft, pol, actionHost, targetScope));
    else syncDraftFromPolicy(pol, targetScope, actionHost);
  };

  const runConfigMutation = async (
    key: string, method: string, payload: Record<string, unknown>, fallbackOk: string, opts: { readonly nonBlocking?: boolean } = {},
  ): Promise<boolean> => {
    const actionHost = curHost(), actionScope = scopeKey, laneKey = scopedCacheKey(actionHost, actionScope);
    if (opts.nonBlocking) bumpLaneCount(laneKey, 1); else set(pendingActionAtom, key);
    set(noticeAtom, null);
    try {
      const res = await plugin.request<V1ActionResult>(method, { hostId: actionHost, ...payload }, { timeoutMs: REQ_TIMEOUT_MS });
      const nextPol = extractPolicyFromRes(res, actionScope, true);
      if (res?.ok) {
        if (method === "v1.config.promote") {
          invalidateHostRepoScopedCache(actionHost, actionScope);
          deleteRecordKey(scopedPolicyCacheAtom, scopedCacheKey(actionHost, GLOBAL_SCOPE));
          if (res.snapshot?.globalPolicy) rememberScopedPolicy(actionHost, GLOBAL_SCOPE, res.snapshot.globalPolicy);
        } else if (actionScope === GLOBAL_SCOPE) invalidateHostRepoScopedCache(actionHost);
        if (nextPol) rememberScopedPolicy(actionHost, actionScope, nextPol);
      }
      if (curHost() !== actionHost) {
        if (res?.snapshot && !(res.ok && res.snapshot.dataStale && !res.policy)) applySnapshot(res.snapshot, true);
        return Boolean(res?.ok);
      }
      const scopeBeforeSnap = curScopeRaw();
      if (res?.snapshot) applyResSnap(res.snapshot, res.policy, true, Boolean(res.ok));
      const curAfter = curScopeRaw();
      const resolvedScope = canonicalizeScopeKey(actionScope, res?.snapshot?.repos ?? readDisplayedSnapshot()?.repos ?? [], res?.snapshot?.hiddenRepoPaths ?? readDisplayedSnapshot()?.hiddenRepoPaths);
      const sameScope = scopeBeforeSnap === actionScope && (curAfter === actionScope || curAfter === resolvedScope);
      if (res?.conflict) {
        if (sameScope) {
          const curDraft = read(draftAtom), preserveDirty = Boolean(opts.nonBlocking && curDraft.dirty && curDraft.scope === curAfter);
          if (!preserveDirty) set(draftAtom, { ...curDraft, dirty: false, baseline: null });
          set(pendingScopeAtom, null); set(conflictRetryAtom, null);
          if (curAfter !== resolvedScope) set(settingsScopeAtom, resolvedScope);
          if (nextPol) { rememberScopedPolicy(actionHost, resolvedScope, nextPol); applyScopePol(actionHost, resolvedScope, nextPol, preserveDirty, curDraft); }
          else if (!preserveDirty) { set(scopedPolicyAtom, null); void loadScopedPolicy(resolvedScope, { skipCache: true }); }
        }
        set(noticeAtom, { tone: "warning", text: res.error ?? "文件已被其他地方修改，已重新读取" });
        return false;
      }
      if (res?.ok) {
        set(conflictRetryAtom, null);
        if (sameScope) {
          const curDraft = read(draftAtom), preserveDirty = Boolean(opts.nonBlocking && curDraft.dirty && curDraft.scope === curAfter);
          if (nextPol) applyScopePol(actionHost, actionScope, nextPol, preserveDirty, curDraft);
          else if (!preserveDirty) set(draftAtom, { ...curDraft, dirty: false, baseline: null });
          if (!preserveDirty) set(pickerAtom, { ...read(pickerAtom), open: null });
        }
        set(noticeAtom, { tone: "success", text: res.message ?? fallbackOk });
        return true;
      }
      set(noticeAtom, { tone: "danger", text: res?.error ?? res?.message ?? "操作失败" });
      return false;
    } catch (err) {
      if (curHost() === actionHost) set(noticeAtom, { tone: "danger", text: errMsg(err, "操作失败") });
      return false;
    } finally {
      if (opts.nonBlocking) bumpLaneCount(laneKey, -1);
      else if (read(pendingActionAtom) === key) set(pendingActionAtom, null);
    }
  };

  const runOptimisticConfigSave = (patch: PolicySavePatch, basePol: PolicySummaryView, fallbackOk: string): void => {
    const actionHost = curHost(), actionScope = scopeKey, actionIsGlobal = actionScope === GLOBAL_SCOPE;
    const actionRepoRoot = actionIsGlobal ? null : actionScope, layerScope: "global" | "repo" = actionIsGlobal ? "global" : "repo";
    const h = expectHash(basePol, layerScope), p = actionIsGlobal ? undefined : expectRepoPath(basePol);
    const laneKey = scopedCacheKey(actionHost, actionScope), reqSeq = (configSaveSeqByLane.get(laneKey) ?? 0) + 1;
    configSaveSeqByLane.set(laneKey, reqSeq);
    const entry: InFlightConfigSaveEntry = { seq: reqSeq, patch, fallbackOk, settled: false };
    const laneEntries = configInFlightEntriesByLane.get(laneKey) ?? [];
    laneEntries.push(entry); configInFlightEntriesByLane.set(laneKey, laneEntries);
    const curSnap = readDisplayedSnapshot();
    if (!configRollbackByLane.has(laneKey)) configRollbackByLane.set(laneKey, { policy: basePol, snapshot: isHostSnap(curSnap, actionHost) ? curSnap : null });
    const optimisticPol = applyPatchOptimistically(basePol, patch, layerScope);
    configOptimisticPolicyByLane.set(laneKey, optimisticPol);
    rememberScopedPolicy(actionHost, actionScope, optimisticPol);
    if (actionIsGlobal) { invalidateHostRepoScopedCache(actionHost); repoFallbackInvalidatedHosts.add(actionHost); }
    const patchSnapPolicy = (s: V1PanelSnapshot, pol: PolicySummaryView): V1PanelSnapshot =>
      actionIsGlobal ? { ...s, globalPolicy: pol } : actionRepoRoot && s.repoRoot && sameScopePath(s.repoRoot, actionRepoRoot) ? { ...s, policy: pol } : s;
    if (isHostSnap(curSnap, actionHost)) patchHostSnapshotsInPlace(actionHost, (s) => patchSnapPolicy(s, optimisticPol), { includePanelAtoms: true });
    set(scopedPolicyAtom, { hostId: actionHost, scopeKey: actionScope, policy: optimisticPol });
    syncDraftFromPolicy(optimisticPol, actionScope, actionHost);
    set(pickerAtom, { ...read(pickerAtom), open: null }); set(conflictRetryAtom, null); set(noticeAtom, null);
    bumpLaneCount(laneKey, 1);

    const finalizeLaneBatch = () => {
      const entries = configInFlightEntriesByLane.get(laneKey);
      if (!entries || !entries.every((e) => e.settled)) return;
      configInFlightEntriesByLane.delete(laneKey);
      const rollback = configRollbackByLane.get(laneKey);
      configRollbackByLane.delete(laneKey); configOptimisticPolicyByLane.delete(laneKey);
      const ordered = [...entries].sort((a, b) => a.seq - b.seq);
      const confirmed = ordered.filter((e) => e.ok === true), conflicts = ordered.filter((e) => e.conflict === true);
      const ordinaryFails = ordered.filter((e) => !e.ok && !e.conflict);
      const lastConfirmed = confirmed[confirmed.length - 1], lastConflict = conflicts[conflicts.length - 1];
      const stillOnHost = curHost() === actionHost, scopeBeforeSnap = curScopeRaw();
      const refSnap = lastConflict?.snapshot ?? lastConfirmed?.snapshot ?? readDisplayedSnapshot();
      const resolvedScope = canonicalizeScopeKey(actionScope, refSnap?.repos ?? [], refSnap?.hiddenRepoPaths);
      const sameScope = stillOnHost && (scopeBeforeSnap === actionScope || scopeBeforeSnap === resolvedScope || sameScopePath(scopeBeforeSnap, resolvedScope));

      if (lastConflict) {
        if (actionIsGlobal) repoFallbackInvalidatedHosts.delete(actionHost);
        if (lastConflict.policy) rememberScopedPolicy(actionHost, resolvedScope, lastConflict.policy);
        if (lastConflict.snapshot) {
          const curDraftPre = read(draftAtom);
          if (stillOnHost && sameScope && curDraftPre.dirty && curDraftPre.scope === scopeBeforeSnap) {
            if (lastConflict.snapshot.overlay || lastConflict.snapshot.policyPlaceholder) set(displayOverlaySnapshotAtom, lastConflict.snapshot);
            else {
              const prevCache = hostCache.get(actionHost);
              if (prevCache) hostCache.set(actionHost, { ...prevCache, snapshot: lastConflict.snapshot });
              set(displayOverlaySnapshotAtom, null); set(snapshotAtom, lastConflict.snapshot);
            }
          } else applySnapshot(lastConflict.snapshot, !stillOnHost);
        }
        if (!stillOnHost) return;
        if (sameScope) {
          const curDraft = read(draftAtom), hasNewDirty = Boolean(curDraft.dirty && curDraft.scope === curScopeRaw());
          set(pendingScopeAtom, null);
          if (lastConflict.conflictKind !== "target_path") {
            let combined: PolicySavePatch = {};
            for (const f of ordered) if (!f.ok) combined = mergePatchForPanel(combined, f.patch);
            set(conflictRetryAtom, { hostId: actionHost, scopeKey: resolvedScope, patch: combined });
          } else set(conflictRetryAtom, null);
          if (lastConflict.policy) {
            set(scopedPolicyAtom, { hostId: actionHost, scopeKey: resolvedScope, policy: lastConflict.policy });
            if (!hasNewDirty) syncDraftFromPolicy(lastConflict.policy, resolvedScope, actionHost);
          } else if (!hasNewDirty) { set(scopedPolicyAtom, null); void loadScopedPolicy(resolvedScope, { skipCache: true }); }
        }
        set(noticeAtom, { tone: "warning", text: lastConflict.error ?? "文件已被其他地方修改，已重新读取" });
        return;
      }

      if (lastConfirmed) {
        if (actionIsGlobal) { invalidateHostRepoScopedCache(actionHost); repoFallbackInvalidatedHosts.delete(actionHost); }
        if (lastConfirmed.policy) rememberScopedPolicy(actionHost, resolvedScope, lastConfirmed.policy);
        if (lastConfirmed.snapshot) applyResSnap(lastConfirmed.snapshot, lastConfirmed.policy, stillOnHost, true);
        else if (lastConfirmed.policy) patchHostSnapshotsInPlace(actionHost, (s) => patchSnapPolicy(s, lastConfirmed.policy!), { includePanelAtoms: stillOnHost });
        if (!stillOnHost) return;
        set(conflictRetryAtom, null);
        const curScopeNow = curScopeRaw(), curDraft = read(draftAtom), hasNewDirty = Boolean(curDraft.dirty && curDraft.scope === curScopeNow);
        const pol = lastConfirmed.policy;
        let recovered = false;
        if (sameScope && pol) {
          set(scopedPolicyAtom, { hostId: actionHost, scopeKey: resolvedScope, policy: pol });
          if (ordinaryFails.length === 0) {
            if (hasNewDirty && curDraft.baseline) {
              set(draftAtom, {
                ...curDraft,
                baseline: {
                  ...curDraft.baseline,
                  policy: { ...curDraft.baseline.policy, ...(pol.hashes ? { hashes: pol.hashes } : {}), ...(pol.layers ? { layers: pol.layers } : {}), path: pol.path },
                },
              });
            } else if (!hasNewDirty) syncDraftFromPolicy(pol, resolvedScope, actionHost);
          } else {
            let unpersisted: PolicySavePatch = {};
            for (const f of ordinaryFails.filter((e) => e.seq < lastConfirmed.seq)) {
              let later: PolicySavePatch = {};
              for (const c of confirmed) if (c.seq > f.seq) later = mergePatchForPanel(later, c.patch);
              const rem = subtractPatch(f.patch, later);
              if (Object.keys(rem).length > 0) unpersisted = mergePatchForPanel(unpersisted, rem);
            }
            recovered = Object.keys(unpersisted).length > 0;
            const targetPol = recovered ? applyPatchOptimistically(pol, unpersisted, layerScope) : pol;
            if (hasNewDirty) set(draftAtom, { ...rebaseDirtyDraftOntoPolicy(curDraft, targetPol, actionHost, curScopeNow), baseline: { hostId: actionHost, scopeKey: curScopeNow, policy: pol } });
            else if (recovered) set(draftAtom, { ...buildDraftFromPolicy(targetPol, resolvedScope, actionHost), dirty: true, baseline: { hostId: actionHost, scopeKey: resolvedScope, policy: pol } });
            else syncDraftFromPolicy(pol, resolvedScope, actionHost);
          }
        } else if (!sameScope && actionIsGlobal && isSettingsTabActive() && curScopeNow !== GLOBAL_SCOPE) {
          void loadScopedPolicy(curScopeNow, { silent: true, preserveDirty: true, skipCache: true });
        }
        if (ordinaryFails.length === 0) set(noticeAtom, { tone: "success", text: lastConfirmed.message ?? lastConfirmed.fallbackOk });
        else {
          const failedSummary = [...new Set(ordinaryFails.map((e) => e.error ?? "操作失败"))].join("；");
          set(noticeAtom, { tone: "danger", text: recovered ? `部分配置保存失败（${failedSummary}），未保存的改动已保留在草稿中` : failedSummary });
        }
        return;
      }

      if (rollback) {
        rememberScopedPolicy(actionHost, actionScope, rollback.policy);
        if (actionIsGlobal) repoFallbackInvalidatedHosts.delete(actionHost);
        patchHostSnapshotsInPlace(actionHost, (s) => patchSnapPolicy(s, rollback.policy));
        if (stillOnHost && (curScopeRaw() === actionScope || sameScopePath(curScopeRaw(), actionScope))) {
          set(scopedPolicyAtom, { hostId: actionHost, scopeKey: actionScope, policy: rollback.policy });
          const curDraft = read(draftAtom), curScopeNow = curScopeRaw();
          if (curDraft.dirty && curDraft.scope === curScopeNow) set(draftAtom, { ...curDraft, baseline: { hostId: actionHost, scopeKey: curScopeNow, policy: rollback.policy } });
          else syncDraftFromPolicy(rollback.policy, actionScope, actionHost);
        }
      }
      if (stillOnHost) set(noticeAtom, { tone: "danger", text: ordinaryFails[ordinaryFails.length - 1]?.error ?? "操作失败" });
    };

    void plugin.request<V1ActionResult>("v1.config.save", {
      hostId: actionHost, scope: layerScope, ...(actionRepoRoot ? { repoRoot: actionRepoRoot } : {}),
      ...(h !== undefined ? { expectHash: h } : {}), ...(p ? { expectPath: p } : {}), patch,
    }, { timeoutMs: REQ_TIMEOUT_MS }).then((res) => {
      bumpLaneCount(laneKey, -1);
      const nextPol = extractPolicyFromRes(res, actionScope, false);
      Object.assign(entry, {
        settled: true, ok: Boolean(res?.ok), conflict: Boolean(res?.conflict),
        ...(res?.conflictKind ? { conflictKind: res.conflictKind } : {}),
        ...(res?.error ? { error: res.error } : {}), ...(res?.message ? { message: res.message } : {}),
        ...(nextPol ? { policy: nextPol } : {}), ...(res?.snapshot ? { snapshot: res.snapshot } : {}),
      });
      finalizeLaneBatch();
    }).catch((err) => {
      bumpLaneCount(laneKey, -1);
      Object.assign(entry, { settled: true, ok: false, error: errMsg(err, "操作失败") });
      finalizeLaneBatch();
    });
  };

  const handleSaveConfig = () => { if (!scopeLoading && activePol && draftCheck.ok && draftCheck.hasChanges) runOptimisticConfigSave(draftCheck.patch, activePol, "配置已保存"); };
  const handleRepoKeyAction = (kind: "unset" | "promote", keys: readonly string[]) => {
    if (!scopeRepoRoot || isDirty || scopeLoading) return;
    const ep = expectRepoPath(activePol), rh = expectHash(activePol, "repo"), isUnset = kind === "unset";
    const gh = isUnset ? undefined : expectHash(activePol, "global");
    void runConfigMutation(
      isUnset ? "unset-config" : "promote-config", isUnset ? "v1.config.unset" : "v1.config.promote",
      isUnset
        ? { scope: "repo", repoRoot: scopeRepoRoot, keys, ...(rh !== undefined ? { expectHash: rh } : {}), ...(ep ? { expectPath: ep } : {}) }
        : { repoRoot: scopeRepoRoot, keys, ...(rh !== undefined ? { expectRepoHash: rh } : {}), ...(gh !== undefined ? { expectGlobalHash: gh } : {}), ...(ep ? { expectRepoPath: ep } : {}) },
      isUnset ? "已恢复继承全局设置" : "已设为全局默认并清理仓库覆盖", { nonBlocking: isUnset },
    );
  };
  const laneSaveInFlight = isLaneBusy(scopedCacheKey(hostId, scopeKey)) || isLaneBusy(scopedCacheKey(hostId, GLOBAL_SCOPE));
  const handleInstallCli = (opts?: { readonly reinstall?: boolean }) => {
    void runHostAction(
      opts?.reinstall ? "reinstall-cli" : "install-cli", "v1.installCli",
      { ...(opts?.reinstall ? { reinstall: true } : {}), ...(repoPath ? { repoRoot: repoPath } : {}) },
      opts?.reinstall ? "CLI 已重装" : "CLI 已更新", { timeoutMs: INSTALL_TIMEOUT_MS },
    ).then(() => { if (isSettingsTabActive() && normalizeSettingsTab(read(settingsTabAtom)) === "system") void loadDiagnostics(); });
  };
  const isPinging = read(pingingAtom), isCheckingUpdate = read(checkingUpdateAtom);
  const handleCheckUpdate = () => runHostAction(
    "check-update", "v1.checkUpdate", repoPath ? { repoRoot: repoPath } : {}, "检查完成",
    { busyAtom: checkingUpdateAtom, failText: "检查更新失败", reloadDiagOnHost: true },
  );
  const getCurrentDiagText = () => (diag.hostId === hostId && diag.reportText ? diag.reportText : "") || buildFallbackDiagText(hostId, snap, mState.warnings);
  const copyTextWithNotice = (text: string, okText: string) => {
    void plugin.request<{ readonly ok: boolean }>("diagnostics.copy", { text }, { timeoutMs: 10_000 })
      .then((res) => set(noticeAtom, res?.ok ? { tone: "success", text: okText } : { tone: "warning", text: "复制失败：当前环境无可用剪贴板程序。" }))
      .catch((err) => set(noticeAtom, { tone: "danger", text: `复制失败：${errMsg(err, String(err))}` }));
  };
  const handlePing = async () => {
    const targetHost = curHost();
    set(pingingAtom, true);
    try {
      const res = await plugin.request<V1PingResult>("v1.ping", { hostId: targetHost }, { timeoutMs: REQ_TIMEOUT_MS });
      if (curHost() !== targetHost) return;
      if (res?.connectionStats) patchHostSnapshotsInPlace(targetHost, (s) => ({ ...s, connectionStats: res.connectionStats! }), { includePanelAtoms: true });
      if (!res?.ok) set(noticeAtom, { tone: "warning", text: res?.error ?? "测速失败" });
    } catch (err) { if (curHost() === targetHost) set(noticeAtom, { tone: "danger", text: `测速失败：${errMsg(err, String(err))}` }); }
    finally { set(pingingAtom, false); }
  };
  const handleExportDiagnostics = () => {
    const exportHost = hostId, reportData = getCurrentDiagText();
    const suggestedName = `owlgate-diag-${new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19)}.log`;
    const exportViaWorker = () => plugin.request<V1DiagnosticsExportResponse>("diagnostics.export", { hostId: exportHost, text: reportData }, { timeoutMs: 10_000 })
      .then((r) => { if (curHost() === exportHost) set(noticeAtom, r?.ok && r.path ? { tone: "success", text: `日志已导出到 ${r.path}` } : { tone: "danger", text: r?.error ?? "导出日志失败" }); })
      .catch((err) => { if (curHost() === exportHost) set(noticeAtom, { tone: "danger", text: `导出失败：${errMsg(err, String(err))}` }); });
    if (files && typeof files.saveAs === "function") {
      void files.saveAs({ suggestedName, mimeType: "text/plain", data: reportData })
        .then((res) => { if (res?.status === "saved" && curHost() === exportHost) set(noticeAtom, { tone: "success", text: `已导出日志（${suggestedName}）` }); })
        .catch(() => void exportViaWorker());
      return;
    }
    void exportViaWorker();
  };

  const runOptimisticHostSwitch = <T extends "online" | "resting" | boolean | WorktreeBadgeConfig>(opts: {
    readonly method: "v1.presence.set" | "v1.pause.set" | "v1.worktreeBadge.set"; readonly payload: Record<string, unknown>;
    readonly value: T; readonly track: SwitchTrack<T>; readonly readField: (s: V1PanelSnapshot) => T;
    readonly patchField: (s: V1PanelSnapshot, v: T) => V1PanelSnapshot; readonly okText: string; readonly failText: string;
  }) => {
    const actionHost = curHost(), { reqSeq, confirmedSeq, rollback, optimistic } = opts.track;
    const reqId = (reqSeq.get(actionHost) ?? 0) + 1;
    reqSeq.set(actionHost, reqId);
    const prevSnap = readDisplayedSnapshot();
    if (!rollback.has(actionHost) && isHostSnap(prevSnap, actionHost)) rollback.set(actionHost, opts.readField(prevSnap));
    optimistic.set(actionHost, opts.value);
    if (isHostSnap(prevSnap, actionHost)) patchHostSnapshotsInPlace(actionHost, (s) => opts.patchField(s, opts.value), { includePanelAtoms: true });
    set(noticeAtom, null);
    const failRollback = (text: string) => {
      const rv = rollback.has(actionHost) ? rollback.get(actionHost)! : null;
      rollback.delete(actionHost); optimistic.delete(actionHost);
      if (rv !== null) patchHostSnapshotsInPlace(actionHost, (s) => opts.patchField(s, rv));
      if (curHost() === actionHost) set(noticeAtom, { tone: "danger", text });
    };
    void plugin.request<V1ActionResult>(opts.method, { hostId: actionHost, ...opts.payload, ...(repoPath ? { repoRoot: repoPath } : {}) }, { timeoutMs: REQ_TIMEOUT_MS })
      .then((res) => {
        if (reqSeq.get(actionHost) !== reqId) {
          if (res?.ok && optimistic.has(actionHost) && reqId > (confirmedSeq.get(actionHost) ?? 0)) {
            confirmedSeq.set(actionHost, reqId);
            rollback.set(actionHost, res.snapshot ? opts.readField(res.snapshot) : opts.value);
          }
          return;
        }
        if (!res?.ok) { failRollback(res?.error ?? res?.message ?? opts.failText); return; }
        rollback.delete(actionHost); optimistic.delete(actionHost);
        if (reqId > (confirmedSeq.get(actionHost) ?? 0)) confirmedSeq.set(actionHost, reqId);
        const stillOnHost = curHost() === actionHost;
        if (res.snapshot) applySnapshot(res.snapshot, !stillOnHost);
        else { const pc = hostCache.get(actionHost); if (pc) hostCache.set(actionHost, { ...pc, snapshot: opts.patchField(pc.snapshot, opts.value) }); }
        if (stillOnHost) set(noticeAtom, { tone: "success", text: res.message ?? opts.okText });
      })
      .catch((err) => { if (reqSeq.get(actionHost) === reqId) failRollback(errMsg(err, opts.failText)); });
  };
  const handleSetPaused = (paused: boolean) => runOptimisticHostSwitch({
    method: "v1.pause.set", payload: { paused }, value: paused, track: pauseTrack,
    readField: (s) => s.paused, patchField: (s, v) => ({ ...s, paused: v }),
    okText: paused ? "已暂停派发" : "已恢复派发", failText: "切换暂停状态失败",
  });
  const handleSaveScriptDemo = (demo: DelegationScriptDemo) => {
    if (files && typeof files.saveAs === "function") {
      void files.saveAs({ suggestedName: demo.fileName, mimeType: "text/javascript", data: demo.code })
        .then((res) => {
          if (res?.status === "saved") {
            set(noticeAtom, { tone: "success", text: `已保存 ${demo.fileName}；若保存到 ~/.config/owlgate/probes/，可点「填入路径」再点「测试」` });
          }
        })
        .catch(() => copyTextWithNotice(demo.code, `保存失败，已复制 ${demo.fileName} 到剪贴板`));
      return;
    }
    copyTextWithNotice(demo.code, `已复制 ${demo.fileName} 到剪贴板`);
  };
  const handleTestDelegationScript = async () => {
    const actionHost = curHost();
    const curDel = read(draftAtom).delegation;
    const scriptPath = curDel.script.trim();
    if (!scriptPath) return;
    set(scriptTestStateAtom, { testing: true, script: scriptPath, ok: null });
    try {
      const res = await plugin.request<V1DelegationTestScriptResponse>(
        "v1.delegation.testScript",
        { hostId: actionHost, script: scriptPath, timezone: curDel.timezone.trim() || "Asia/Shanghai" },
        { timeoutMs: 10_000 },
      );
      if (curHost() !== actionHost) return;
      if (res?.ok) {
        set(scriptTestStateAtom, {
          testing: false, script: scriptPath, ok: true,
          ...(res.state ? { state: res.state } : {}),
          ...(res.reason !== undefined ? { reason: res.reason } : {}),
        });
      } else {
        set(scriptTestStateAtom, { testing: false, script: scriptPath, ok: false, error: res?.error ?? "脚本检测失败" });
      }
    } catch (err) {
      if (curHost() === actionHost) set(scriptTestStateAtom, { testing: false, script: scriptPath, ok: false, error: errMsg(err, "脚本检测失败") });
    }
  };
  const handleGrantLease = async () => {
    const actionHost = curHost();
    const preset = LEASE_TTL_PRESETS.find((p) => p.id === read(leaseTtlPresetAtom)) ?? LEASE_TTL_PRESETS[1]!;
    const chosenScope: "repo" | "global" = read(leaseScopeAtom) === "repo" && repoPath ? "repo" : "global";
    const syncRemoteHosts = read(leaseSyncRemoteAtom);
    set(pendingActionAtom, "grant-lease");
    set(noticeAtom, null);
    try {
      const res = await plugin.request<V1DelegationLeaseActionResult>(
        "v1.delegation.grantLease",
        {
          hostId: actionHost,
          ...(repoPath ? { repoRoot: repoPath } : {}),
          scopeType: chosenScope,
          ...(preset.forDuration ? { forDuration: preset.forDuration } : {}),
          ...(preset.untilClock ? { untilClock: preset.untilClock } : {}),
          ...(syncRemoteHosts ? { syncRemoteHosts: true } : {}),
        },
        { timeoutMs: REQ_TIMEOUT_MS },
      );
      if (curHost() !== actionHost) { if (res?.snapshot) applySnapshot(res.snapshot, true); return; }
      if (res?.snapshot) applySnapshot(res.snapshot, false);
      if (res?.ok) {
        set(leaseDrawerOpenAtom, false);
        if (res.skippedHosts && res.skippedHosts.length > 0) {
          set(noticeAtom, {
            tone: "warning",
            title: `已签发租约，${res.skippedHosts.length} 台远端主机已跳过`,
            text: res.skippedHosts.map((s) => `${s.label}：${s.reason}`).join("；"),
          });
        } else {
          set(noticeAtom, { tone: "success", text: res.message ?? "已签发托管租约" });
        }
      } else {
        set(noticeAtom, { tone: "danger", text: res?.error ?? res?.message ?? "签发托管租约失败" });
      }
    } catch (err) {
      if (curHost() === actionHost) set(noticeAtom, { tone: "danger", text: errMsg(err, "签发托管租约失败") });
    } finally {
      if (read(pendingActionAtom) === "grant-lease") set(pendingActionAtom, null);
    }
  };
  const handleRevokeLease = async () => {
    const actionHost = curHost();
    set(pendingActionAtom, "revoke-lease");
    set(noticeAtom, null);
    try {
      const res = await plugin.request<V1ActionResult>(
        "v1.delegation.revokeLease",
        { hostId: actionHost, ...(repoPath ? { repoRoot: repoPath } : {}) },
        { timeoutMs: REQ_TIMEOUT_MS },
      );
      if (curHost() !== actionHost) { if (res?.snapshot) applySnapshot(res.snapshot, true); return; }
      if (res?.snapshot) applySnapshot(res.snapshot, false);
      set(leaseDrawerOpenAtom, false);
      set(noticeAtom, res?.ok ? { tone: "success", text: res.message ?? "已撤销托管租约，切回在线模式" } : { tone: "danger", text: res?.error ?? res?.message ?? "撤销托管租约失败" });
    } catch (err) {
      if (curHost() === actionHost) set(noticeAtom, { tone: "danger", text: errMsg(err, "撤销托管租约失败") });
    } finally {
      if (read(pendingActionAtom) === "revoke-lease") set(pendingActionAtom, null);
    }
  };
  const handleReviewDecision = async (caseId: string, action: "accept" | "rollback") => {
    const actionHost = curHost();
    set(reviewingCaseIdAtom, caseId);
    set(noticeAtom, null);
    try {
      const res = await plugin.request<V1ActionResult>(
        "v1.delegation.reviewDecision",
        { hostId: actionHost, caseId, action, ...(repoPath ? { repoRoot: repoPath } : {}) },
        { timeoutMs: REQ_TIMEOUT_MS },
      );
      if (curHost() !== actionHost) { if (res?.snapshot) applySnapshot(res.snapshot, true); return; }
      if (res?.snapshot) applySnapshot(res.snapshot, false);
      set(noticeAtom, res?.ok
        ? { tone: "success", text: res.message ?? (action === "accept" ? "已确认采纳该决策" : "已推翻并回滚该决策") }
        : {
          tone: (res?.error ?? "").includes("需人工执行") ? "warning" : "danger",
          text: res?.error ?? res?.message ?? "提交决策反馈失败",
        });
    } catch (err) {
      if (curHost() === actionHost) set(noticeAtom, { tone: "danger", text: errMsg(err, "提交决策反馈失败") });
    } finally {
      if (read(reviewingCaseIdAtom) === caseId) set(reviewingCaseIdAtom, null);
    }
  };
  const handleSetWorktreeBadge = (patch: { readonly enabled?: boolean; readonly style?: WorktreeBadgeStyle }) => {
    const cur = snap?.worktreeBadge ?? DEFAULT_BADGE_CFG;
    const nextCfg: WorktreeBadgeConfig = {
      enabled: patch.enabled !== undefined ? patch.enabled : cur.enabled,
      style: patch.style !== undefined ? patch.style : cur.style,
    };
    const okText = patch.style !== undefined && patch.enabled === undefined
      ? "已更新工作区状态图标样式"
      : nextCfg.enabled ? "已开启工作区状态图标" : "已关闭工作区状态图标";
    runOptimisticHostSwitch({
      method: "v1.worktreeBadge.set",
      payload: patch,
      value: nextCfg,
      track: worktreeBadgeTrack,
      readField: (s) => s.worktreeBadge ?? DEFAULT_BADGE_CFG,
      patchField: (s, v) => ({ ...s, worktreeBadge: v }),
      okText,
      failText: "更新工作区状态图标失败",
    });
  };
  const buildUpgradeAction = () => ({
    label: pending === "install-cli" ? "升级中…" : `升级至 v${targetCliVersion ?? snap?.pluginVersion ?? ""}`,
    icon: "upload", tone: "accent" as const, onPress: () => handleInstallCli(),
  });
  const renderSourceBadgeOrReset = (keys: readonly string[], disabled: boolean) => {
    if (isGlobalScope) return null;
    if (!keys.some((k) => activePol?.fieldSources?.[k] === "repo")) return <Muted>继承全局</Muted>;
    return (
      <Button variant="ghost" tone="accent" size="xs" disabled={disabled || isDirty || scopeLoading || laneSaveInFlight}
        tooltip={isDirty ? "请先保存或撤销当前修改" : "恢复继承全局默认"} onPress={() => handleRepoKeyAction("unset", keys)}>
        仓库覆盖 ↺
      </Button>
    );
  };

  const renderCandidateEditor = (role: RoleKey, title: string, roleDesc: string, quotaSnapshots: readonly OrcaAgentQuotaSnapshot[]) => {
    const list = role === "oracle" ? draft.oracle : draft.reviewer;
    const defaultEffort: Effort = role === "oracle" ? "xhigh" : "high", locked = isBusy || !hostReady || scopeLoading;
    const familyMode = role === "oracle" ? draft.oracleFamily : draft.reviewerFamily;
    const catalogLoaded = (mState.hostId === hostId && mState.fetchedAt !== null) || models.length > 0;
    const catalogComplete = catalogLoaded && !(models.length === 0 && (mState.error || mState.warnings.length > 0));
    const discoveredAgents = Array.from(new Set(models.map((m) => m.agent)));
    const orderedAgents = Array.from(new Set([...(discoveredAgents.length > 0 ? discoveredAgents : [...KNOWN_AGENTS]), ...list.map((c) => c.agent)])).sort((a, b) => {
      const ia = KNOWN_AGENTS.indexOf(a as (typeof KNOWN_AGENTS)[number]), ib = KNOWN_AGENTS.indexOf(b as (typeof KNOWN_AGENTS)[number]);
      return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
    });
    const patchItem = (idx: number, fn: (it: CandidateDraft) => CandidateDraft) => updateCandidates(role, (prev) => prev.map((it, j) => (j === idx ? fn(it) : it)));
    const togglePicker = (index: number, item: CandidateDraft) => {
      const cur = read(pickerAtom);
      set(pickerAtom, cur.open?.role === role && cur.open.index === index ? CLOSED_PICKER : { open: { role, index }, agent: item.agent, query: "" });
    };
    const moveItem = (index: number, delta: -1 | 1) => {
      const next = index + delta;
      if (next < 0 || next >= list.length) return;
      const cur = read(pickerAtom);
      if (cur.open?.role === role && (cur.open.index === index || cur.open.index === next)) set(pickerAtom, { ...cur, open: { role, index: cur.open.index === index ? next : index } });
      updateCandidates(role, (prev) => { const c = [...prev]; [c[index], c[next]] = [c[next]!, c[index]!]; return c; });
    };
    const removeItem = (index: number) => {
      const cur = read(pickerAtom);
      if (cur.open?.role === role) set(pickerAtom, cur.open.index === index ? { ...cur, open: null } : cur.open.index > index ? { ...cur, open: { role, index: cur.open.index - 1 } } : cur);
      updateCandidates(role, (prev) => prev.filter((_, i) => i !== index));
    };
    const addItem = () => {
      const pool = discoveredAgents.length > 0 ? discoveredAgents : ["claude", "codex"];
      const curList = role === "oracle" ? read(draftAtom).oracle : read(draftAtom).reviewer, last = curList[curList.length - 1];
      const nextAgent = last && pool.includes(last.agent) ? pool[(pool.indexOf(last.agent) + 1) % pool.length]! : pool[0]!;
      const firstModel = sortModels(models.filter((m) => m.agent === nextAgent))[0]?.model ?? "";
      updateCandidates(role, (prev) => [...prev, { agent: nextAgent, model: firstModel, effort: defaultEffort }]);
      set(pickerAtom, { open: { role, index: curList.length }, agent: nextAgent, query: "" });
    };
    const nowMs = Date.now();

    return (
      <Stack key={role} gap="xs">
        <SplitRow>
          <HRow><Text size="sm" weight="semibold">{title}</Text><Muted>{roleDesc}</Muted></HRow>
          {renderSourceBadgeOrReset([`roles.${role}`, `cross_family.${role}`], locked)}
        </SplitRow>
        <SplitRow>
          <Muted>按顺序选第一个可用的</Muted>
          <Box maxWidth={148} shrink={false}>
            <Select label={`${title} 跨家族策略`} labelHidden value={familyMode} options={FAMILY_MODE_OPTIONS} disabled={locked}
              onChange={(v: string) => patchDraft(role === "oracle" ? { oracleFamily: normalizeFamilyMode(v) } : { reviewerFamily: normalizeFamilyMode(v) })} />
          </Box>
        </SplitRow>
        {list.map((cand, idx) => {
          const isOpen = Boolean(picker.open?.role === role && picker.open.index === idx);
          const tabAgent = picker.agent || cand.agent, q = picker.query.trim();
          const filtered = isOpen ? filterModels(models, tabAgent, picker.query) : [];
          const modelMeta = models.find((m) => m.agent === cand.agent && m.model === cand.model);
          const candIcon = modelIconPath(cand.agent, cand.model, isDarkTheme) ?? OWLGATE_ICON_PATH;
          const candName = modelMeta ? modelDisplayName(modelMeta) : cand.model || "选择模型";
          const provUnavail = mState.warnings.some((w) => { const l = w.toLowerCase(); return l.startsWith(`${cand.agent.toLowerCase()}:`) || l.startsWith("orca:"); });
          const availWarn = catalogLoaded && !modelMeta ? (!catalogComplete || provUnavail ? "模型目录暂不可用" : "当前主机未安装") : null;
          const candMeta = [agentLabel(cand.agent), cand.effort, availWarn].filter(Boolean).join(" · ");
          const qHint = !availWarn ? evaluateCandidateQuotaHint(cand.agent, cand.model, modelMeta?.family, quotaSnapshots, draft.quota, nowMs) : { state: "healthy" as const };
          const allowedEfforts: readonly Effort[] = modelMeta?.efforts?.length ? EFFORT_VALUES.filter((e) => modelMeta.efforts!.includes(e) || e === cand.effort) : EFFORT_VALUES;
          const hasCurrentInList = filtered.some((m) => m.agent === cand.agent && m.model === cand.model);
          return (
            <Stack key={`${role}-${idx}`} gap="xs">
              <HRow>
                <Text size="xs" muted weight={idx === 0 ? "semibold" : "regular"}>{idx + 1}</Text>
                <Box grow minWidth={0} {...(isOpen ? { border: "accent", radius: "md" } : {})}>
                  <List label={`${title} 候选 ${idx + 1}`}>
                    <ListItem current={isOpen} disabled={locked} onPress={() => togglePicker(idx, cand)}>
                      <IconTitleRow icon={candIcon} title={candName} {...(idx === 0 ? { badge: "首选" } : {})} meta={candMeta}
                        {...(qHint.hint ? { warnMeta: qHint.hint } : {})}
                        right={isOpen ? <NoShrink><Text size="xs" tone="accent">收起 ▴</Text></NoShrink> : null} />
                    </ListItem>
                  </List>
                </Box>
                {!isOpen ? (
                  <NoShrink>
                    <HRow>
                      <GhostIcon icon="collapse" label={`上移 ${title} 候选 ${idx + 1}`} tooltip="上移一位" disabled={locked || idx === 0} onPress={() => moveItem(idx, -1)} />
                      <GhostIcon icon="expand" label={`下移 ${title} 候选 ${idx + 1}`} tooltip="下移一位" disabled={locked || idx === list.length - 1} onPress={() => moveItem(idx, 1)} />
                      <GhostIcon icon="delete" label={`删除 ${title} 候选 ${idx + 1}`} tooltip="删除候选" disabled={locked} onPress={() => removeItem(idx)} />
                    </HRow>
                  </NoShrink>
                ) : null}
              </HRow>
              {isOpen ? (
                <Box {...PICKER_BOX}>
                  <HRow>
                    <Grow><Input type="search" label={`${title} 候选 ${idx + 1} 搜索模型`} labelHidden value={picker.query} placeholder="搜索所有 Agent 和模型…" disabled={locked} onChange={(v: string) => set(pickerAtom, { ...read(pickerAtom), query: v })} /></Grow>
                    <GhostIcon icon="refresh" label="刷新模型目录" tooltip="重新读取模型目录" disabled={mState.loading} onPress={() => void loadModels(true)} />
                    <GhostIcon icon="close" label="收起模型选择" tooltip="收起" onPress={() => set(pickerAtom, CLOSED_PICKER)} />
                  </HRow>
                  <HRow wrap>
                    {orderedAgents.map((ag) => (
                      <Btn key={ag} v={!q && tabAgent === ag ? "solid" : "ghost"} disabled={locked} onPress={() => set(pickerAtom, { ...read(pickerAtom), agent: ag, query: "" })}>{agentLabel(ag)}</Btn>
                    ))}
                  </HRow>
                  {models.length === 0 && !mState.loading ? (
                    <Input label={`${title} 候选 ${idx + 1} 模型 ID`} labelHidden value={cand.model} placeholder="输入模型名称（如 gpt-6.2-astra）" disabled={locked}
                      onChange={(v: string) => patchItem(idx, (it) => ({ ...it, agent: tabAgent, model: v }))} />
                  ) : (
                    <Box maxHeight={200} scroll="y">
                      {filtered.length === 0 && (q || !cand.model) ? <Muted>{mState.loading ? "读取模型中…" : "无匹配模型"}</Muted> : (
                        <List label={`${title} 候选 ${idx + 1} 可选模型`}>
                          {!q && tabAgent === cand.agent && cand.model && !hasCurrentInList ? (
                            <ListItem key={`cur-${cand.agent}-${cand.model}`} title={cand.model} description="当前配置" icon="check" current disabled={locked} onPress={() => {}} />
                          ) : null}
                          {filtered.map((m) => {
                            const isSelected = m.agent === cand.agent && m.model === cand.model;
                            const badge = KIND_BADGES[modelKind(m)], desc = q ? [agentLabel(m.agent), badge].filter(Boolean).join(" · ") : badge;
                            const iconSrc = modelIconPath(m.agent, m.model, isDarkTheme);
                            return (
                              <ListItem key={m.id} {...(!iconSrc ? { icon: isSelected ? "check" : "bot" } : {})} current={isSelected} disabled={locked}
                                onPress={() => patchItem(idx, (it) => ({
                                  ...it, agent: m.agent, model: m.model,
                                  effort: m.efforts?.length && !m.efforts.includes(it.effort) ? m.efforts[m.efforts.length - 1]! : it.effort,
                                }))}>
                                <IconTitleRow icon={iconSrc} title={modelDisplayName(m)} titleSize="xs" titleWeight={isSelected ? "semibold" : "regular"} meta={desc ?? null}
                                  right={isSelected ? <StatusPill tone="accent" label="当前" /> : null} />
                              </ListItem>
                            );
                          })}
                        </List>
                      )}
                    </Box>
                  )}
                  <Separator />
                  <SplitRow>
                    <NoShrink><Muted>思考强度</Muted></NoShrink>
                    <HRow wrap>
                      {allowedEfforts.map((eff) => (
                        <Btn key={eff} v={cand.effort === eff ? "solid" : "ghost"} tone={cand.effort === eff ? "accent" : "neutral"} disabled={locked}
                          onPress={() => patchItem(idx, (it) => ({ ...it, effort: eff }))}>{eff}</Btn>
                      ))}
                    </HRow>
                  </SplitRow>
                </Box>
              ) : null}
              {idx < list.length - 1 ? <Separator /> : null}
            </Stack>
          );
        })}
        <Row><Btn icon="add" disabled={locked} onPress={addItem}>添加候选</Btn></Row>
      </Stack>
    );
  };

  const followWorkspace = read(followWorkspaceAtom), activeWt = read(activeWorktreeAtom);
  const requestedScope = normalizeListScope(read(listScopeAtom)), selectedWtPath = read(selectedWorktreeAtom);
  const expandedStepKey = read(expandedStepAtom), emptyPreviewState = read(emptyPreviewAtom);

  const handleTabChange = (nextRaw: string) => {
    const next = normalizeTab(nextRaw);
    set(activeTab, next);
    if (panelVisibleAtom) syncKeepAliveTimer(isPanelVisible());
    if (next !== "settings") { set(pickerAtom, CLOSED_PICKER); set(pendingScopeAtom, null); return; }
    let curScope = curScopeRaw();
    const curDraft = read(draftAtom);
    if (curScope !== GLOBAL_SCOPE && !curDraft.dirty && activeWt && activeWt.hostId === hostId && snap) {
      const candidatePath = activeWt.repoRoot || activeWt.path;
      if (candidatePath && !snap.hiddenRepoPaths?.some((h) => sameScopePath(h, candidatePath))) {
        const canonicalTarget = canonicalizeScopeKey(candidatePath, snap.repos ?? [], snap.hiddenRepoPaths);
        if (canonicalTarget !== GLOBAL_SCOPE && !sameScopePath(canonicalTarget, curScope)) {
          curScope = canonicalTarget; set(settingsScopeAtom, canonicalTarget); set(pendingScopeAtom, null);
        }
      }
    }
    if (!(curDraft.dirty && curDraft.scope === curScope)) hydrateScopeFromCache(hostId, curScope, snap, { preserveDirty: true });
    hydrateSettingsSubTab(normalizeSettingsTab(read(settingsTabAtom)), hostId, false);
  };

  const jumpingStepKey = read(jumpingStepKeyAtom);
  const handleJumpPipelineStep = (
    step: PipelineStepView, worktreePath: string,
    mode: "open" | "resume" = step.verdict === "running" || step.sessionAlive ? "open" : "resume",
  ) => void handleJump({
    stepKey: step.key,
    workspaceId: activeWt && activeWt.hostId === hostId && normalizeWorktreePath(activeWt.path) === normalizeWorktreePath(worktreePath) ? (activeWt.workspaceId ?? null) : null,
    sessionId: step.sessionId, terminalHandle: step.terminalHandle, worktreePath,
    agent: step.agent, startedAt: step.startedAt, running: mode === "open", allowResume: mode !== "open",
  });

  const activeWtSummary = activeWt
    ? { hostId: activeWt.hostId, path: activeWt.path, repoRoot: activeWt.repoRoot ?? null, displayName: activeWt.displayName, branch: activeWt.branch ?? null }
    : null;
  const previewTargetWt = selectedWtPath || (activeWtSummary?.hostId === hostId ? activeWtSummary.path : (snap?.repoRoot ?? null));
  const previewKey = previewTargetWt ? `${hostId}::${normalizeWorktreePath(previewTargetWt)}` : "";
  const hasCurrentWtSteps = Boolean(previewTargetWt && snap?.pipelines?.some((p) => normalizeWorktreePath(p.worktreePath) === normalizeWorktreePath(previewTargetWt) && p.steps.length > 0));
  if (tab === "timeline" && requestedScope === "worktree" && hostReady && previewTargetWt && !hasCurrentWtSteps && emptyPreviewState.key !== previewKey) {
    const reqKey = previewKey, reqHost = hostId, reqPath = previewTargetWt;
    void Promise.resolve().then(async () => {
      if (read(emptyPreviewAtom).key === reqKey) return;
      set(emptyPreviewAtom, { key: reqKey, preview: null });
      try {
        const res = await plugin.request<PolicyTestView>("v1.policyTest", { hostId: reqHost, repoRoot: reqPath }, { timeoutMs: reqHost === "local" ? 8_000 : 25_000 });
        if (read(emptyPreviewAtom).key === reqKey && res?.ok) set(emptyPreviewAtom, { key: reqKey, preview: res });
      } catch {}
    });
  }

  const reviewingCaseId = read(reviewingCaseIdAtom);
  const renderTimeline = () => (
    <TimelineView
      snap={snap} isLoading={isLoading} hostId={hostId} hostLabel={hostLabel} scope={requestedScope}
      activeWt={activeWtSummary} selectedWorktreePath={selectedWtPath} expandedStepKey={expandedStepKey}
      jumpingStepKey={jumpingStepKey} reviewingCaseId={reviewingCaseId} models={models} isStaleSnapshot={isStaleSnapshot}
      lastSuccessClock={snap?.lastSuccessAt ? formatClockTime(snap.lastSuccessAt) : null}
      emptyPreview={emptyPreviewState.key === previewKey ? emptyPreviewState.preview : null}
      onScopeChange={(next) => { set(listScopeAtom, next); set(expandedStepAtom, null); }}
      onSelectWorktree={(wtPath) => { set(selectedWorktreeAtom, wtPath); set(listScopeAtom, "worktree"); set(expandedStepAtom, null); }}
      onToggleStep={(stepKey) => set(expandedStepAtom, read(expandedStepAtom) === stepKey ? null : stepKey)}
      onJumpStep={handleJumpPipelineStep}
      onOpenFile={(worktreePath, file, line) => void handleOpenFindingFile(worktreePath, file, line)}
      onOpenPolicySettings={() => { set(settingsTabAtom, "review"); handleTabChange("settings"); }}
      onReviewDecision={(caseId, action) => void handleReviewDecision(caseId, action)}
    />
  );

  const renderCopyPathRow = (label: string, fullPath: string | null, emptyText: string, copyLabel: string, okMsg: string) => (
    <SplitRow>
      <NoShrink><Muted>{label}</Muted></NoShrink>
      <Grow>
        <Row justify="end" align="center" gap="xs">
          <Grow><Text size="xs" muted={!fullPath} truncate>{fullPath ? abbreviateHomePath(fullPath) : emptyText}</Text></Grow>
          {fullPath ? <GhostIcon icon="copy" label={copyLabel} onPress={() => copyTextWithNotice(fullPath, okMsg)} /> : null}
        </Row>
      </Grow>
    </SplitRow>
  );

  const renderGuidanceCard = () => {
    const gState = read(guidanceStateAtom), gStatus = gState.hostId === hostId ? gState.status : null;
    const gLoading = gState.loading && gState.hostId === hostId, gAgents = gStatus?.agents ?? [];
    const activeCount = gAgents.filter((a) => a.state === "active").length;
    const supportedCount = gAgents.filter((a) => a.supported).length;
    const gBadge: { readonly tone: Tone; readonly label: string } =
      gLoading && !gStatus ? { tone: "neutral", label: "读取中…" }
        : gState.error && gState.hostId === hostId ? { tone: "warning", label: "不可用" }
          : !gStatus ? { tone: "neutral", label: "—" }
            : !gStatus.enabled ? { tone: "neutral", label: "已关闭" }
              : supportedCount > 0 && activeCount === supportedCount ? { tone: "success", label: `${activeCount}/${supportedCount} 已生效` }
                : activeCount > 0 ? { tone: "warning", label: `${activeCount}/${supportedCount} 已生效` }
                  : { tone: "neutral", label: "未安装" };
    const gBusy = read(guidanceBusyAtom), gDisabled = isBusy || gBusy !== null || gLoading || !hostReady;
    const applyGuidance = (h: string, st: GuidanceStatusPayload) => {
      guidanceCache.set(h, { status: st, fetchedAtMs: Date.now() });
      if (curHost() === h) set(guidanceStateAtom, { hostId: h, loading: false, status: st, error: null });
    };
    const setGuidanceNotice = (res: V1GuidanceActionResponse, fallbackOk: string) =>
      set(noticeAtom, { tone: Array.isArray(res.warnings) && res.warnings.length > 0 ? "warning" : "success", text: res.message ?? fallbackOk });
    const toggleGuidanceEnabled = (nextEnabled: boolean) => {
      const actionHost = hostId, curSt = read(guidanceStateAtom);
      const baseStatus = (curSt.hostId === actionHost ? curSt.status : null) ?? guidanceCache.get(actionHost)?.status ?? null;
      if (!baseStatus) return;
      const reqSeq = (guidanceToggleSeqByHost.get(actionHost) ?? 0) + 1;
      guidanceToggleSeqByHost.set(actionHost, reqSeq);
      if (!guidanceRollbackByHost.has(actionHost)) guidanceRollbackByHost.set(actionHost, baseStatus);
      const optimistic = applyOptimisticGuidanceEnabled(baseStatus, nextEnabled);
      applyGuidance(actionHost, optimistic); set(noticeAtom, null);
      const rollbackOnErr = (text: string) => {
        const rb = guidanceRollbackByHost.get(actionHost); guidanceRollbackByHost.delete(actionHost);
        if (rb) applyGuidance(actionHost, rb);
        if (curHost() === actionHost) set(noticeAtom, { tone: "danger", text });
      };
      void plugin.request<V1GuidanceActionResponse>("v1.guidance.action", { hostId: actionHost, action: nextEnabled ? "on" : "off" }, { timeoutMs: REQ_TIMEOUT_MS })
        .then((res) => {
          if (guidanceToggleSeqByHost.get(actionHost) !== reqSeq) return;
          if (!res?.ok) { rollbackOnErr(res?.error ?? "更新 Agent 自动提醒失败"); return; }
          guidanceRollbackByHost.delete(actionHost);
          if (res.status) applyGuidance(actionHost, res.status);
          if (curHost() === actionHost) setGuidanceNotice(res, nextEnabled ? "已开启自动提醒" : "已关闭自动提醒");
        })
        .catch((err) => { if (guidanceToggleSeqByHost.get(actionHost) === reqSeq) rollbackOnErr(errMsg(err, "更新 Agent 自动提醒失败")); });
    };
    const runGuidance = async (action: "install" | "uninstall", agent?: string) => {
      const actionHost = hostId, pKey = `guidance-${action}-${agent ?? "all"}`;
      set(guidanceBusyAtom, pKey); set(noticeAtom, null);
      try {
        const res = await plugin.request<V1GuidanceActionResponse>("v1.guidance.action", { hostId: actionHost, action, ...(agent ? { agent } : {}) }, { timeoutMs: REQ_TIMEOUT_MS });
        if (curHost() !== actionHost) return;
        if (res?.ok) {
          if (res.status) applyGuidance(actionHost, res.status); else { guidanceCache.del(actionHost); void loadGuidanceStatus(true); }
          setGuidanceNotice(res, "已更新 Agent 自动提醒");
        } else set(noticeAtom, { tone: "danger", text: res?.error ?? "更新 Agent 自动提醒失败" });
      } catch (err) { if (curHost() === actionHost) set(noticeAtom, { tone: "danger", text: errMsg(err, "更新 Agent 自动提醒失败") }); }
      finally { if (read(guidanceBusyAtom) === pKey) set(guidanceBusyAtom, null); }
    };

    return (
      <SysCard title="Agent 自动提醒" right={<HRow><StatusPill tone={gBadge.tone} label={gBadge.label} /><GhostIcon icon="refresh" label="刷新 Agent 提醒状态" disabled={gLoading || !hostReady} onPress={() => void loadGuidanceStatus(true)} /></HRow>}>
        <Muted>会话开始时提醒先审方案再审查，不拦截操作</Muted>
        {gState.error && gState.hostId === hostId ? <Text size="xs" tone="warning">{gState.error}</Text>
          : gLoading && !gStatus ? <Skeleton shape="text" lines={2} label="读取 Agent 自动提醒状态" />
            : gStatus ? (
              <Stack gap="xs">
                <Switch label="启用自动提醒" checked={gStatus.enabled} disabled={gDisabled} onChange={(c: boolean) => toggleGuidanceEnabled(c)} />
                <Row gap="xs" wrap>
                  <Btn v="outline" disabled={gDisabled || supportedCount === 0} onPress={() => void runGuidance("install")}>{gBusy === "guidance-install-all" ? "安装中…" : "一键安装"}</Btn>
                  <Btn disabled={gDisabled || supportedCount === 0} onPress={() => void runGuidance("uninstall")}>{gBusy === "guidance-uninstall-all" ? "移除中…" : "全部移除"}</Btn>
                </Row>
                {gAgents.length === 0 ? <Muted>当前主机未检测到已安装 Agent。</Muted> : (
                  <Stack gap="xs">
                    {gAgents.map((ag) => {
                      const badge = AGENT_STATE_BADGES[ag.state], canInstall = ag.supported && (ag.state === "not_installed" || ag.state === "partial");
                      const canUninstall = ag.supported && UNINSTALLABLE_GUIDANCE_STATES.has(ag.state);
                      const subText = ag.state === "active" || (ag.state === "not_installed" && canInstall) ? null : (ag.actionHint ?? ag.reason);
                      return (
                        <Stack key={ag.id} gap="none">
                          <SplitRow>
                            <HRow><BrandIcon src={modelIconPath(ag.id, "", isDarkTheme)} size={16} /><Text size="sm" weight="medium">{ag.name}</Text></HRow>
                            <HRow>
                              <StatusPill tone={badge.tone} label={badge.label} />
                              {canInstall ? <Btn disabled={gDisabled} onPress={() => void runGuidance("install", ag.id)}>{ag.state === "partial" ? "补齐" : "安装"}</Btn>
                                : canUninstall ? <Btn disabled={gDisabled} onPress={() => void runGuidance("uninstall", ag.id)}>移除</Btn> : null}
                            </HRow>
                          </SplitRow>
                          {subText ? <Muted>{subText}</Muted> : null}
                        </Stack>
                      );
                    })}
                  </Stack>
                )}
              </Stack>
            ) : null}
      </SysCard>
    );
  };

  const renderWorktreeBadgeCard = () => {
    const badgeCfg = snap?.worktreeBadge ?? DEFAULT_BADGE_CFG;
    const disabled = !hostReady || Boolean(snap?.cliMissing);
    const tipText = formatWorktreeBadgeTooltip(badgeCfg.style);
    const tipOpen = read(worktreeBadgeTipOpenAtom);
    return (
      <Box direction="column" gap="xs" padding="sm" radius="md" background="card" border>
        <SplitRow>
          <HRow>
            <Text size="sm" weight="medium">工作区状态图标</Text>
            <GhostIcon
              icon="info"
              label="工作区状态图标说明"
              tooltip={tipText}
              onPress={() => set(worktreeBadgeTipOpenAtom, !tipOpen)}
            />
          </HRow>
          <NoShrink>
            <Switch
              label={badgeCfg.enabled ? "已开启" : "已关闭"}
              checked={badgeCfg.enabled}
              disabled={disabled}
              onChange={(checked: boolean) => handleSetWorktreeBadge({ enabled: checked })}
            />
          </NoShrink>
        </SplitRow>
        {tipOpen ? <Muted>{tipText}</Muted> : null}
      </Box>
    );
  };

  const renderSystemTab = (diagnostics: readonly string[]) => {
    const isLocal = hostId === "local", stats = snap?.connectionStats;
    const connPlatform = stats?.platform ?? currentHost?.platform ?? null;
    const parsedLastOk = snap?.lastSuccessAt ? Date.parse(snap.lastSuccessAt) : Number.NaN;
    const snapLastOkAtMs = Number.isFinite(parsedLastOk) ? parsedLastOk : null;
    const connLastOkAtMs = stats?.lastOkAt ?? snapLastOkAtMs;
    const syncLastOkAtMs = snapLastOkAtMs ?? connLastOkAtMs;
    const connError = lastFetchErr ?? snap?.hostError ?? stats?.lastError ?? null;
    const connFailed = Boolean(!isLocal && (isStaleSnapshot || stats?.lastError) && connError);
    const connBadge: { readonly tone: Tone; readonly label: string } = !snap ? { tone: "neutral", label: "连接中" }
      : connFailed || snap.cliMissing || isStaleSnapshot ? { tone: "danger", label: "已离线" } : { tone: "success", label: "正常" };
    const chKind = stats?.transport === "host_api" || stats?.transport === "in_process" ? "进程内调用" : "orca 子进程";
    const connChannel = isLocal ? "本机 CLI" : `${chKind}${stats?.spawnsPerCall != null ? `（${stats.spawnsPerCall} 进程/次）` : ""}`;
    const hasLatency = stats?.lastRoundTripMs != null || stats?.medianRoundTripMs != null;
    const manualUpgradeCmd = buildManualUpgradeCmd(isLocal, connPlatform, targetCliVersion ?? snap?.pluginVersion ?? "latest");
    const globalPolicyPath = snap?.policy?.layers?.global ?? null;
    const repoPolicyPath = snap?.policyPlaceholder ? null : snap?.policy?.layers ? (snap.policy.layers.repo ?? null)
      : snap?.policy?.source === "repo" || snap?.policy?.source === "error" ? (snap.policy.path || null) : null;
    const useLocalModels = mState.hostId === hostId && mState.fetchedAt !== null;
    const catalogFetchedAt = useLocalModels ? mState.fetchedAt : (snap?.modelCatalog?.fetchedAt ?? null);
    const catalogCount = useLocalModels ? models.length : (snap?.modelCatalog?.count ?? 0);
    const catalogWarnings = useLocalModels ? mState.warnings.length : (snap?.modelCatalog?.warningCount ?? 0);
    const cliVersionText = snap?.cliMissing ? "未安装"
      : snap?.cliVersion
        ? cliIsOutdated && targetCliVersion ? `v${snap.cliVersion} → v${targetCliVersion}`
          : cliIsNewer && targetCliVersion ? `v${snap.cliVersion}（高于插件 v${targetCliVersion}）` : `v${snap.cliVersion}`
        : "—";
    const diagCount = diag.hostId === hostId ? diag.count : 0;
    const diagWarnCount = (diag.hostId === hostId ? diag.warnCount : 0) + diagnostics.length;
    const diagDesc = diagCount > 0 || diagWarnCount > 0 ? `${diagCount} 条${diagWarnCount > 0 ? ` · ${diagWarnCount} 条警告` : ""} · 最近在上` : "暂无记录";

    return (
      <Stack gap="sm">
        <SysCard title="连接" right={<StatusPill tone={connBadge.tone} label={connBadge.label} />}>
          {connFailed ? (
            <Stack gap="none">
              <Text size="xs" tone="warning">{syncLastOkAtMs != null ? `未更新 · 最后同步 ${formatClockTime(new Date(syncLastOkAtMs).toISOString())}` : "未更新 · 尚未连接成功"}</Text>
              <Text size="xs" tone="danger" truncate>{connError}</Text>
            </Stack>
          ) : null}
          <SysRow label="主机" right={`${hostLabel}${connPlatform ? `（${connPlatform}）` : ""}`} />
          <SysRow
            label="延时"
            right={
              isLocal ? (
                <Text size="xs">本机</Text>
              ) : isLoading || (isRefreshing && !hasLatency) ? (
                <Skeleton shape="text" lines={1} label="读取延时" />
              ) : (
                <HRow>
                  <Text size="xs">
                    {hasLatency
                      ? stats?.medianRoundTripMs != null
                        ? `最近 ${formatLatencySec(stats?.lastRoundTripMs)} · 中位 ${formatLatencySec(stats.medianRoundTripMs)}`
                        : `${formatLatencySec(stats?.lastRoundTripMs)}`
                      : "—"}
                  </Text>
                  <Button
                    variant="ghost"
                    tone="accent"
                    size="xs"
                    disabled={isBusy || isRefreshing || isPinging}
                    onPress={() => void handlePing()}
                  >
                    {isPinging ? "测速中…" : "测速"}
                  </Button>
                </HRow>
              )
            }
          />
          <SysRow label="最近通信" right={isLoading ? <Skeleton shape="text" lines={1} label="读取最近通信时间" /> : connLastOkAtMs != null ? <RelativeTime at={connLastOkAtMs} format="short" /> : <Muted>—</Muted>} />
          <SysRow label="通道" right={connChannel} />
          <Separator />
          <Switch label="跟随 Orca 自动切主机" checked={followWorkspace} onChange={(c: boolean) => { set(followWorkspaceAtom, c); if (c) void syncFollowWorkspaceNow(); else seqs.workspaceLookup += 1; }} />
        </SysCard>
        {renderGuidanceCard()}
        {renderWorktreeBadgeCard()}
        <SysCard title="版本" right={cliIsOutdated ? <StatusPill tone="warning" label="版本过旧" /> : cliIsNewer ? <StatusPill tone="neutral" label="CLI 较新" /> : snap && !snap.cliMissing ? <StatusPill tone="success" label="最新" /> : null}>
          <SysRow label="插件" right={`v${snap?.pluginVersion ?? "—"}`} />
          <SysRow label="CLI" right={cliVersionText} />
          {snap?.localCliPath ? renderCopyPathRow("路径", snap.localCliPath, "—", "复制 CLI 路径", "CLI 路径已复制") : null}
          {cliIsOutdated ? (
            <SplitRow><Grow><Muted truncate>{manualUpgradeCmd}</Muted></Grow><GhostIcon icon="copy" label="复制升级命令" onPress={() => copyTextWithNotice(manualUpgradeCmd, "升级命令已复制到剪贴板")} /></SplitRow>
          ) : null}
          <Row gap="xs" wrap>
            {snap?.cliMissing ? <Btn v="solid" tone="accent" icon="download" disabled={cliActionLocked} onPress={() => handleInstallCli()}>{pending === "install-cli" ? "安装中…" : "安装 CLI"}</Btn>
              : cliIsOutdated && targetCliVersion ? <Btn v="solid" tone="accent" icon="upload" disabled={cliActionLocked} onPress={() => handleInstallCli()}>{pending === "install-cli" ? "升级中…" : `升级至 v${targetCliVersion}`}</Btn> : null}
            <Btn v="outline" disabled={isBusy || isCheckingUpdate} onPress={() => void handleCheckUpdate()}>{isCheckingUpdate ? "检查中…" : "检查更新"}</Btn>
            {snap && !snap.cliMissing ? <Btn icon="download" disabled={cliActionLocked} onPress={() => handleInstallCli({ reinstall: true })}>{pending === "reinstall-cli" ? "重装中…" : "重装 CLI"}</Btn> : null}
          </Row>
        </SysCard>
        <Collapsible title="排查日志" description={diagDesc}>
          <Stack gap="xs">
            <HRow>
              <Btn v="outline" icon="download" disabled={diag.loading && diag.hostId !== hostId} onPress={handleExportDiagnostics}>导出</Btn>
              <Btn v="outline" icon="copy" disabled={diag.loading && diag.hostId !== hostId} onPress={() => copyTextWithNotice(getCurrentDiagText(), "日志已复制到剪贴板")}>复制</Btn>
              <GhostIcon icon="refresh" label="刷新日志" disabled={diag.loading} onPress={() => void loadDiagnostics()} />
              <GhostIcon icon="delete" label="清空日志" tooltip="清空当前主机日志" disabled={diag.count === 0}
                onPress={() => { void plugin.request<{ readonly ok: boolean }>("diagnostics.clear", { hostId }, { timeoutMs: 10_000 }).then(() => loadDiagnostics()).catch(() => {}); }} />
            </HRow>
            <CodeView code={getCurrentDiagText()} language="log" maxHeight="md" wrap />
          </Stack>
        </Collapsible>
        <Collapsible title="环境详情" description={catalogFetchedAt != null ? `策略路径 · ${catalogCount} 个模型` : "策略路径与模型目录"}>
          <Stack gap="xs">
            {renderCopyPathRow("全局策略", globalPolicyPath, "未配置（内置默认）", "复制全局策略路径", "全局策略路径已复制")}
            {renderCopyPathRow("仓库覆盖", repoPolicyPath, "无覆盖", "复制仓库策略路径", "仓库策略路径已复制")}
            <Separator />
            <SysRow label="模型数量" right={catalogFetchedAt != null ? `${catalogCount} 个` : <Muted>—</Muted>} />
            <SysRow label="上次读取" right={catalogFetchedAt != null ? <RelativeTime at={catalogFetchedAt} format="short" /> : <Muted>—</Muted>} />
            <SysRow label="告警" right={`${catalogWarnings} 条`} />
          </Stack>
        </Collapsible>
      </Stack>
    );
  };

  const renderSettings = () => {
    const locked = isBusy || !hostReady || scopeLoading;
    const qState = read(quotasStateAtom);
    const quotaSnapshots = qState.hostId === hostId ? qState.agents : (quotasCache.get(hostId)?.agents ?? []);
    const quotaInstalledAgents = qState.hostId === hostId ? qState.installedAgents : (quotasCache.get(hostId)?.installedAgents ?? []);
    const quotaLoading = qState.hostId === hostId && qState.loading && quotaSnapshots.length === 0;
    const quotaUnavailable = Boolean(
      !hostReady || isStaleSnapshot
      || (qState.hostId === hostId && !qState.loading && (qState.unsupported || Boolean(qState.error)) && quotaSnapshots.length === 0),
    );
    const discoveredAgents = Array.from(new Set(models.map((m) => m.agent.trim().toLowerCase()).filter(Boolean)));
    const liveOkQuotaAgents = quotaSnapshots.filter((s) => s.status === "ok").map((s) => s.agent.trim().toLowerCase()).filter(Boolean);
    const baseDiscovered = Array.from(new Set([...quotaInstalledAgents, ...discoveredAgents, ...liveOkQuotaAgents]));
    const orderedQuotaAgents = Array.from(new Set([
      ...(baseDiscovered.length > 0 ? baseDiscovered : [...KNOWN_AGENTS]),
      ...draft.reviewer.map((c) => c.agent.trim().toLowerCase()).filter(Boolean),
      ...draft.oracle.map((c) => c.agent.trim().toLowerCase()).filter(Boolean),
      ...Object.keys(draft.quota),
      ...Object.keys(activePol?.quota?.agents ?? {}),
    ])).sort((a, b) => {
      const ia = KNOWN_AGENTS.indexOf(a as (typeof KNOWN_AGENTS)[number]), ib = KNOWN_AGENTS.indexOf(b as (typeof KNOWN_AGENTS)[number]);
      return ia !== ib ? (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib) : a.localeCompare(b);
    });
    const quotaFieldKeys = Array.from(new Set([
      ...orderedQuotaAgents.map((ag) => `quota.agents.${ag}`),
      ...Object.keys(activePol?.fieldSources ?? {}).filter((k) => k.startsWith("quota.agents.")),
    ]));
    const setAgentQuota = (ag: string, field: "session" | "weekly", raw: string) => {
      const parsed = Number.parseInt(raw, 10);
      const val = Number.isFinite(parsed) ? Math.max(0, Math.min(100, parsed)) : 0;
      const cur = read(draftAtom).quota;
      const prevRule = getQuotaRule(cur, ag);
      patchDraft({ quota: { ...cur, [ag]: { ...prevRule, [field]: val } } });
    };
    const rotTokensNum = parsePositiveInt(draft.rotateTokens);
    const rotTokensDisplay = rotTokensNum ? formatTokensCompact(rotTokensNum) : draft.rotateTokens;
    const diagnostics = [
      ...mState.warnings,
      ...(snap?.hostError ? [`主机: ${snap.hostError}`] : []),
      ...(activePol?.error ? [`策略: ${activePol.error}`] : []),
    ];
    const selectSettingsTab = (next: SettingsTab) => { set(settingsTabAtom, next); hydrateSettingsSubTab(next, hostId, false); };
    const loopFieldRows = [
      [{ label: "自动仲裁（轮）", key: "review.arbitrate_after", field: "arbitrateAfter" as const, placeholder: "3" },
       { label: "轮数上限（轮）", key: "review.max_rounds", field: "maxRounds" as const, placeholder: "6" }],
      [{ label: "轮换间隔（轮）", key: "review.rotate_after_rounds", field: "rotateRounds" as const, placeholder: "3" },
       { label: "轮换 Token", key: "review.rotate_after_tokens", field: "rotateTokens" as const, placeholder: "400000" }],
    ] as const;
    const canSave = Boolean(isDirty && activePol && draftCheck.ok && draftCheck.hasChanges && !locked && (isGlobalScope || scopeRepoRoot));
    const findRepoOption = (p: string | null | undefined) => {
      const normP = normalizeWorktreePath(p);
      if (!normP) return null;
      return scopeOptions.find((o) => {
        if (o.value === GLOBAL_SCOPE) return false;
        const normO = normalizeWorktreePath(o.value);
        if (normO === normP) return true;
        return Boolean(rawRepos.find((r) => normalizeWorktreePath(r.path) === normO)?.aliasPaths?.some((a) => normalizeWorktreePath(a) === normP));
      }) ?? null;
    };
    const stripRepoName = (label: string) => label.replace(/^项目：\s*/, "").replace(/（(?:有|已)覆盖）$/, "").trim();
    const workspaceRepoOption =
      (activeWtSummary?.hostId === hostId ? (findRepoOption(activeWtSummary.path) ?? findRepoOption(activeWtSummary.repoRoot)) : null) ??
      findRepoOption(snap?.repoRoot) ??
      (rawRepos[0] ? (scopeOptions.find((o) => o.value === rawRepos[0]!.path) ?? null) : null);
    const currentRepoOption = !isGlobalScope
      ? (findRepoOption(scopeKey) ?? { value: scopeKey, label: resolveWorktreeDisplayName(scopeKey, null) })
      : workspaceRepoOption;
    const activeRepoScopeKey = currentRepoOption?.value ?? null;
    const activeRepoDisplayName = currentRepoOption ? stripRepoName(currentRepoOption.label) : null;
    const switchableWorkspaceRepo = !isGlobalScope && workspaceRepoOption && !sameScopePath(workspaceRepoOption.value, scopeKey)
      ? { value: workspaceRepoOption.value, name: stripRepoName(workspaceRepoOption.label) } : null;
    const overriddenKeys = isGlobalScope ? [] : Object.entries(activePol?.fieldSources ?? {}).filter(([k, src]) => k !== "enforce" && src === "repo").map(([k]) => k);
    const switchScopeSegment = (nextScope: string) => {
      if (nextScope === scopeKey) return;
      if (isDirty) set(pendingScopeAtom, nextScope);
      else applyScopeSwitch(nextScope);
    };

    return (
      <Stack gap="sm">
        <SplitRow>
          <HRow><Button variant="ghost" size="xs" onPress={() => handleTabChange("timeline")}>← 时间线</Button><Text size="sm" weight="semibold">{isDirty ? "设置 •" : "设置"}</Text></HRow>
          <HRow>{read(configSaveInFlightAtom) > 0 ? <StatusPill tone="neutral" label="同步中…" /> : null}{isDirty ? <StatusPill tone="warning" label="未保存" /> : null}</HRow>
        </SplitRow>
        <Segmented items={[
          { id: "review", label: isDirty ? "策略 •" : "策略", active: sTab === "review", onPress: () => selectSettingsTab("review") },
          { id: "system", label: "主机与系统", active: sTab === "system", onPress: () => selectSettingsTab("system") },
        ]} />
        {sTab === "review" ? (
          !snap ? (isLoading ? <Stack gap="sm"><Skeleton shape="text" lines={2} label="加载设置" /><Separator /><Skeleton shape="block" lines={3} label="加载策略配置" /></Stack> : <Box />) : (
            <Stack gap="sm">
              <Stack gap="xs">
                <Muted>作用于</Muted>
                <Segmented items={[
                  { id: "repo", label: activeRepoDisplayName ? `本仓库 ${activeRepoDisplayName}` : "本仓库", active: !isGlobalScope, disabled: isBusy || !activeRepoScopeKey, onPress: () => { if (activeRepoScopeKey) switchScopeSegment(activeRepoScopeKey); } },
                  { id: "global", label: "全局默认", active: isGlobalScope, disabled: isBusy, onPress: () => switchScopeSegment(GLOBAL_SCOPE) },
                ]} />
                {switchableWorkspaceRepo ? (
                  <SplitRow wrap>
                    <Muted>{`当前编辑：${activeRepoDisplayName ?? scopeKey}`}</Muted>
                    <Button variant="ghost" tone="accent" size="xs" disabled={isBusy} onPress={() => switchScopeSegment(switchableWorkspaceRepo.value)}>{`切换到 ${switchableWorkspaceRepo.name}`}</Button>
                  </SplitRow>
                ) : null}
                {!isGlobalScope ? (
                  <SplitRow wrap>
                    <Muted>{overriddenKeys.length > 0 ? `本仓库覆盖 ${overriddenKeys.length} 项，其余继承全局` : "当前仓库全部继承全局默认"}</Muted>
                    {overriddenKeys.length > 0 ? <Button variant="ghost" tone="danger" size="xs" disabled={locked || isDirty || laneSaveInFlight} onPress={() => handleRepoKeyAction("unset", overriddenKeys)}>清除覆盖</Button> : null}
                  </SplitRow>
                ) : null}
              </Stack>
              {pendingScope ? (
                <Box {...RESULT_BOX}>
                  <Text size="xs" weight="medium">当前范围有未保存的修改，放弃修改？</Text>
                  <Row gap="xs"><Btn v="solid" tone="warning" onPress={() => applyScopeSwitch(pendingScope)}>放弃修改</Btn><Btn onPress={() => set(pendingScopeAtom, null)}>取消</Btn></Row>
                </Box>
              ) : null}
              <Separator />
              {models.length === 0 && !mState.loading && mState.warnings.length > 0 ? <Muted>未读取到可用模型，详情见「主机与系统」中的排查日志。</Muted> : null}
              {renderCandidateEditor("reviewer", "Reviewer", "审查代码", quotaSnapshots)}
              <Separator />
              {renderCandidateEditor("oracle", "Oracle", "方案 · 决策 · 仲裁", quotaSnapshots)}
              <Separator />
              {(() => {
                const scriptTest = read(scriptTestStateAtom);
                const curScript = draft.delegation.script.trim();
                const testMatches = curScript.length > 0 && scriptTest.script === curScript;
                const snapProbe = snap?.delegation?.scriptProbe;
                const stateLabel = (st: "online" | "resting" | "default" | undefined): string =>
                  st === "resting" ? "当前托管" : st === "online" ? "当前在线" : "回退默认时段";
                let scriptStatusText = "未配置时按默认时段判断";
                let scriptStatusTone: Tone = "neutral";
                if (curScript) {
                  if (testMatches && scriptTest.testing) {
                    scriptStatusText = "正在测试脚本…";
                  } else if (testMatches && scriptTest.ok === true) {
                    scriptStatusTone = "success";
                    scriptStatusText = `脚本正常 · ${stateLabel(scriptTest.state)}${scriptTest.reason ? `（${scriptTest.reason}）` : ""}`;
                  } else if (testMatches && scriptTest.ok === false) {
                    scriptStatusTone = "warning";
                    scriptStatusText = `脚本异常 · ${scriptTest.error ?? "已回退默认时段"}`;
                  } else if (snapProbe && snapProbe.ok && snapProbe.state) {
                    scriptStatusTone = "success";
                    scriptStatusText = `脚本正常 · ${stateLabel(snapProbe.state)}${snapProbe.reason ? `（${snapProbe.reason}）` : ""}`;
                  } else if (snapProbe && !snapProbe.ok && snapProbe.error) {
                    scriptStatusTone = "warning";
                    scriptStatusText = `脚本异常 · ${snapProbe.error}`;
                  } else {
                    scriptStatusText = "尚未测试 · 返回 online / resting / default";
                  }
                }
                const customTzMode = read(customTzModeAtom);
                const tzOptions = buildDelegationTimezoneOptions({
                  currentTz: draft.delegation.timezone,
                  systemTz: detectSystemTimezone(),
                  includeCurrent: !customTzMode,
                });
                const selectedTzValue = customTzMode
                  ? CUSTOM_TIMEZONE_OPTION
                  : (draft.delegation.timezone.trim() || DEFAULT_DELEGATION_TIMEZONE);
                const demoOpen = read(scriptDemoOpenAtom);
                const activeDemo = DELEGATION_SCRIPT_DEMOS.find((d) => d.id === read(scriptDemoIdAtom)) ?? DELEGATION_SCRIPT_DEMOS[0]!;
                return (
                  <Collapsible
                    title="托管"
                    description={formatDelegationSectionSummary(draft.delegation, isGlobalScope ? "global" : "repo", snap?.delegation)}
                    defaultOpen={false}
                  >
                    {isGlobalScope ? (
                      <Stack gap="xs">
                        <Row gap="xs">
                          <Box grow minWidth={0}>
                            <Field label="默认托管时段">
                              <Input
                                label="默认托管时段"
                                labelHidden
                                value={draft.delegation.quietWindowText}
                                placeholder="23:00-08:30"
                                disabled={locked}
                                onChange={(v: string) => patchDraft({ delegation: { ...read(draftAtom).delegation, quietWindowText: v } })}
                              />
                            </Field>
                          </Box>
                          <Box grow minWidth={0}>
                            <Field label="时区">
                              <Select
                                label="时区"
                                labelHidden
                                value={selectedTzValue}
                                options={tzOptions}
                                disabled={locked}
                                onChange={(val: string) => {
                                  if (val === CUSTOM_TIMEZONE_OPTION) {
                                    set(customTzModeAtom, true);
                                    return;
                                  }
                                  set(customTzModeAtom, false);
                                  patchDraft({ delegation: { ...read(draftAtom).delegation, timezone: val } });
                                }}
                              />
                            </Field>
                          </Box>
                        </Row>
                        {customTzMode ? (
                          <Field label="自定义 IANA 时区">
                            <Input
                              label="自定义 IANA 时区"
                              labelHidden
                              value={draft.delegation.timezone}
                              placeholder="如 Europe/Amsterdam"
                              disabled={locked}
                              onChange={(v: string) => patchDraft({ delegation: { ...read(draftAtom).delegation, timezone: v } })}
                            />
                          </Field>
                        ) : null}
                        <Stack gap="xs">
                          <Field label="自定义脚本（可选，覆盖默认时段）">
                            <Input
                              label="自定义脚本路径"
                              labelHidden
                              value={draft.delegation.script}
                              placeholder="~/.config/owlgate/probes/holiday-cn.mjs"
                              disabled={locked}
                              onChange={(v: string) => {
                                patchDraft({ delegation: { ...read(draftAtom).delegation, script: v } });
                                if (read(scriptTestStateAtom).script !== v.trim()) set(scriptTestStateAtom, IDLE_SCRIPT_TEST);
                              }}
                            />
                          </Field>
                          <SplitRow>
                            <Grow>
                              <Text size="xs" tone={scriptStatusTone} muted={scriptStatusTone === "neutral"} truncate>{scriptStatusText}</Text>
                            </Grow>
                            <NoShrink>
                              <HRow>
                                <Btn onPress={() => set(scriptDemoOpenAtom, !demoOpen)}>
                                  {demoOpen ? "收起示例" : "查看示例"}
                                </Btn>
                                <Btn v="outline" disabled={locked || !curScript || (testMatches && scriptTest.testing)} onPress={() => void handleTestDelegationScript()}>
                                  {testMatches && scriptTest.testing ? "测试中…" : "测试"}
                                </Btn>
                              </HRow>
                            </NoShrink>
                          </SplitRow>
                          {demoOpen ? (
                            <Box direction="column" gap="xs" padding="sm" radius="md" background="muted" border>
                              <SplitRow wrap>
                                <HRow>
                                  {DELEGATION_SCRIPT_DEMOS.map((d) => (
                                    <Btn
                                      key={d.id}
                                      v={activeDemo.id === d.id ? "outline" : "ghost"}
                                      tone={activeDemo.id === d.id ? "accent" : "neutral"}
                                      onPress={() => set(scriptDemoIdAtom, d.id)}
                                    >
                                      {d.label}
                                    </Btn>
                                  ))}
                                </HRow>
                                <HRow>
                                  <Btn icon="copy" onPress={() => copyTextWithNotice(activeDemo.code, `已复制 ${activeDemo.fileName}`)}>复制代码</Btn>
                                  {files && typeof files.saveAs === "function" ? (
                                    <Btn icon="download" onPress={() => handleSaveScriptDemo(activeDemo)}>保存文件</Btn>
                                  ) : null}
                                  <Btn
                                    tone="accent"
                                    disabled={locked}
                                    onPress={() => {
                                      patchDraft({ delegation: { ...read(draftAtom).delegation, script: activeDemo.suggestedPath } });
                                      set(scriptTestStateAtom, IDLE_SCRIPT_TEST);
                                    }}
                                  >
                                    填入路径
                                  </Btn>
                                </HRow>
                              </SplitRow>
                              <Muted>{`${activeDemo.summary}。支持 .mjs / .js / .py / .ps1 或可执行脚本，2 秒内向 stdout 输出 resting / online / default 或单行 JSON {"state":"resting","reason":"..."}（可读 OWLGATE_TIMEZONE、OWLGATE_NOW_ISO）。`}</Muted>
                              <Muted>{`建议保存到 ${activeDemo.suggestedPath} 后点「填入路径」再点「测试」；若保存到其他目录，请改为实际路径。`}</Muted>
                              <CodeView code={activeDemo.code} language="javascript" maxHeight="sm" wrap />
                            </Box>
                          ) : null}
                        </Stack>
                      </Stack>
                    ) : (
                      <Stack gap="xs">
                        <SplitRow>
                          <Switch
                            label="允许本仓库托管"
                            checked={draft.delegation.enabled}
                            disabled={locked}
                            onChange={(c: boolean) => patchDraft({ delegation: { ...read(draftAtom).delegation, enabled: c } })}
                          />
                          <NoShrink>{renderSourceBadgeOrReset(["delegation.enabled"], locked)}</NoShrink>
                        </SplitRow>
                        <Muted>时段与脚本继承全局设置；关闭后本仓库所有决策转人工。L2 红线（policy/l2-rules.yaml）永不代决。</Muted>
                      </Stack>
                    )}
                  </Collapsible>
                );
              })()}
              <Separator />
              <Collapsible title="额度保底" description={formatQuotaSectionSummary(draft.quota, agentLabel, orderedQuotaAgents)} defaultOpen={false}>
                <Stack gap="xs">
                  <SplitRow>
                    <Grow><Muted>任一窗口低于所设阈值时，跳过该 Agent</Muted></Grow>
                    <NoShrink>
                      <HRow>
                        {renderSourceBadgeOrReset(quotaFieldKeys, locked)}
                        <GhostIcon icon="refresh" label="刷新额度" tooltip="重新读取各 Agent 剩余额度" disabled={!hostReady || (qState.hostId === hostId && qState.loading)} onPress={() => void loadQuotas(true)} />
                      </HRow>
                    </NoShrink>
                  </SplitRow>
                  {orderedQuotaAgents.map((ag, agIdx) => {
                    const rule = getQuotaRule(draft.quota, ag);
                    const lines = quotaUnavailable
                      ? [{ text: "额度暂不可用", warning: false }]
                      : formatAgentQuotaLines(ag, quotaSnapshots, rule, Date.now());
                    return (
                      <Stack key={ag} gap="xs">
                        {agIdx > 0 ? <Separator /> : null}
                        <Stack gap="none">
                          <HRow>
                            <BrandIcon src={modelIconPath(ag, "", isDarkTheme) ?? OWLGATE_ICON_PATH} size={16} />
                            <Text size="sm" weight="medium" truncate>{agentLabel(ag)}</Text>
                          </HRow>
                          {quotaLoading ? <Skeleton shape="text" lines={1} label={`读取 ${agentLabel(ag)} 额度`} /> : (
                            <Stack gap="none">
                              {lines.map((ln, lnIdx) => (
                                <Text key={lnIdx} size="xs" muted={!ln.warning} {...(ln.warning ? { tone: "warning" as const } : {})} truncate>{ln.text}</Text>
                              ))}
                            </Stack>
                          )}
                        </Stack>
                        <Row gap="xs">
                          <Box grow minWidth={0}>
                            <Select label={`${agentLabel(ag)} 5 小时额度阈值`} labelHidden value={String(rule.session)} options={buildQuotaWindowOptions("session", rule.session)} disabled={locked}
                              onChange={(v: string) => setAgentQuota(ag, "session", v)} />
                          </Box>
                          <Box grow minWidth={0}>
                            <Select label={`${agentLabel(ag)} 周额度阈值`} labelHidden value={String(rule.weekly)} options={buildQuotaWindowOptions("weekly", rule.weekly)} disabled={locked}
                              onChange={(v: string) => setAgentQuota(ag, "weekly", v)} />
                          </Box>
                        </Row>
                      </Stack>
                    );
                  })}
                </Stack>
              </Collapsible>
              <Separator />
              <Collapsible title="循环与轮换" description={`${draft.arbitrateAfter || "3"} 轮仲裁 · 上限 ${draft.maxRounds || "6"} 轮`} defaultOpen={false}>
                <Stack gap="xs">
                  <SplitRow>
                    <Grow><Text size="xs" muted>{`连续拦截 ${draft.arbitrateAfter || "3"} 轮后交 Oracle 仲裁，最多 ${draft.maxRounds || "6"} 轮；每 ${draft.rotateRounds || "3"} 轮或 ${rotTokensDisplay} Token 轮换会话。`}</Text></Grow>
                    {renderSourceBadgeOrReset(["review.arbitrate_after", "review.max_rounds", "review.rotate_after_rounds", "review.rotate_after_tokens"], locked)}
                  </SplitRow>
                  {loopFieldRows.map((rowItems, rowIdx) => (
                    <Row key={rowIdx} gap="xs">
                      {rowItems.map((item) => (
                        <Box key={item.key} grow minWidth={0}>
                          <Field {...fieldProps(item.label, item.key)}>
                            <Input label={item.label} labelHidden value={draft[item.field]} placeholder={item.placeholder} disabled={locked} onChange={(v: string) => patchDraft({ [item.field]: v })} />
                          </Field>
                        </Box>
                      ))}
                    </Row>
                  ))}
                </Stack>
              </Collapsible>
              {isDirty ? (
                <Stack gap="xs">
                  <Separator />
                  <HRow>
                    <Btn v="solid" tone="accent" disabled={!canSave} onPress={handleSaveConfig}>保存</Btn>
                    <Btn disabled={isBusy} onPress={() => { const resetPol = livePol ?? activePol; if (resetPol) syncDraftFromPolicy(resetPol, scopeKey, hostId); set(pickerAtom, { ...read(pickerAtom), open: null }); }}>撤销</Btn>
                  </HRow>
                  {!draftCheck.ok ? <Text size="xs" tone="warning">{draftCheck.reason}</Text> : null}
                </Stack>
              ) : null}
            </Stack>
          )
        ) : renderSystemTab(diagnostics)}
      </Stack>
    );
  };

  const hasPriorSuccess = Boolean(snap && snap.lastSuccessAt !== null);
  const staleSinceIso = snap ? (snap.lastSuccessAt ?? snap.refreshedAt) : null;
  const staleSinceMs = staleSinceIso ? Date.parse(staleSinceIso) : Number.NaN;
  const isOverOneMinuteStale = Boolean(snap && isStaleSnapshot && Number.isFinite(staleSinceMs) && Date.now() - staleSinceMs > STALE_RED_BANNER_MS);
  const staleClock = formatClockTime(staleSinceIso), staleErr = lastFetchErr ?? snap?.hostError ?? null;
  const staleTitle = hasPriorSuccess ? `未更新 · 最后成功 ${staleClock}` : "未更新 · 尚未连接成功";
  const staleUpgradeAction = cliUpgradeReady && cliIsOutdated ? buildUpgradeAction() : undefined;
  const staleLead = hasPriorSuccess ? `数据自 ${staleClock} 起已超过 1 分钟未更新` : `自 ${staleClock} 起超过 1 分钟尚未连接成功`;
  const staleNotice = isOverOneMinuteStale ? {
    tone: "danger" as const, title: staleTitle, text: staleErr ? `${staleLead}：${staleErr}` : `${staleLead}，正在连接 ${hostLabel}…`,
    ...(staleUpgradeAction ? { action: staleUpgradeAction } : {}),
  } : snap && isStaleSnapshot && staleErr && !snap.cliMissing ? {
    tone: "warning" as const, title: staleTitle, text: staleErr, ...(staleUpgradeAction ? { action: staleUpgradeAction } : {}),
  } : null;

  const conflictRetry = read(conflictRetryAtom);
  const conflictRetryReady = Boolean(conflictRetry && conflictRetry.hostId === hostId && conflictRetry.scopeKey === scopeKey && hostReady && !isBusy && !scopeLoading && activePol);
  const unifiedNotice: {
    readonly tone: Tone; readonly title?: string; readonly text: string; readonly dismissible?: boolean;
    readonly action?: { readonly label: string; readonly icon?: string; readonly tone?: Tone; readonly onPress: () => void };
  } | null = notice ? {
    tone: notice.tone, ...(notice.title ? { title: notice.title } : {}), text: notice.text, dismissible: true,
    ...(conflictRetryReady && conflictRetry ? {
      action: {
        label: "用我的修改覆盖", tone: "warning" as const,
        onPress: () => {
          const base = livePol ?? activePol;
          if (!base) return;
          if (isDirty) {
            const later = validateConfigDraft(draft.baseline?.policy ?? base);
            if (!later.ok) { set(noticeAtom, { tone: "warning", text: later.reason }); return; }
            const combined = mergePatchForPanel(conflictRetry.patch, later.patch);
            if (Object.keys(combined).length === 0) {
              set(conflictRetryAtom, null); syncDraftFromPolicy(base, scopeKey, hostId);
              set(noticeAtom, { tone: "success", text: "配置已与最新内容一致" }); return;
            }
            runOptimisticConfigSave(combined, base, "配置已覆盖保存"); return;
          }
          runOptimisticConfigSave(conflictRetry.patch, base, "配置已覆盖保存");
        },
      },
    } : {}),
  } : staleNotice ?? (snap?.cliMissing ? {
    tone: "warning", title: `${hostLabel} 尚未安装 owlgate CLI`,
    text: snap.hostError ?? "安装后即可在该主机查看记录并保存策略。",
    action: { label: pending === "install-cli" ? "安装中…" : "一键安装 CLI", icon: "download", onPress: () => handleInstallCli() },
  } : snap?.hostError ? {
    tone: "warning", title: cliIsOutdated ? `${hostLabel} CLI 需要升级` : `主机 ${hostLabel} 连接异常`,
    text: snap.hostError, ...(cliIsOutdated ? { action: buildUpgradeAction() } : {}),
  } : snap?.policy?.error ? { tone: "danger", title: "策略配置错误", text: snap.policy.error } : null);

  return (
    <Box direction="column" gap="xs" height="100%" minHeight={0}>
      <Box direction="column" gap="xs" shrink={false}>
        <SplitRow>
          <HRow><Heading level={2}>OwlGate</Heading><StatusPill tone={headerStatus.tone} label={headerStatus.text} /></HRow>
          <HRow>
            <Box maxWidth={168} shrink={false}><Select label="服务器主机" labelHidden value={hostId} options={hostOptions} onChange={(v: string) => void switchHost(v, { manual: true })} /></Box>
            <GhostIcon icon="refresh" label="刷新" tooltip="刷新当前主机状态" size="sm" disabled={isRefreshing} onPress={() => void refreshSnapshot(undefined, true)} />
            <IconButton icon="settings" label="设置" tooltip={tab === "settings" ? "返回时间线" : "打开设置"} size="sm" variant={tab === "settings" ? "solid" : "ghost"} tone={tab === "settings" ? "accent" : "neutral"} onPress={() => handleTabChange(tab === "settings" ? "timeline" : "settings")} />
          </HRow>
        </SplitRow>
        {unifiedNotice ? (
          <Callout tone={unifiedNotice.tone} {...(unifiedNotice.title ? { title: unifiedNotice.title } : {})}>
            <SplitRow wrap>
              <Grow><Text size="xs">{unifiedNotice.text}</Text></Grow>
              {unifiedNotice.action ? (
                <Btn
                  v="solid"
                  {...(unifiedNotice.action.tone ? { tone: unifiedNotice.action.tone } : {})}
                  {...(unifiedNotice.action.icon ? { icon: unifiedNotice.action.icon } : {})}
                  disabled={cliActionLocked}
                  onPress={unifiedNotice.action.onPress}
                >
                  {unifiedNotice.action.label}
                </Btn>
              ) : null}
              {unifiedNotice.dismissible ? <Btn onPress={() => { set(noticeAtom, null); set(conflictRetryAtom, null); }}>关闭</Btn> : null}
            </SplitRow>
          </Callout>
        ) : null}
      </Box>
      <Box direction="column" gap="sm" grow minHeight={0} scroll="y">{tab === "settings" ? renderSettings() : renderTimeline()}</Box>
      <Box direction="column" gap="xs" shrink={false}>
        {hostReady && read(leaseDrawerOpenAtom) ? (() => {
          const leasePreset = read(leaseTtlPresetAtom);
          const leaseScope = read(leaseScopeAtom);
          const leaseSyncRemote = read(leaseSyncRemoteAtom);
          const hasPairedRemotes = hosts.some((h) => h.hostId !== hostId && h.kind === "environment");
          return (
            <Box direction="column" gap="xs" padding="sm" radius="md" background="muted" border>
              <SplitRow>
                <Text size="xs" weight="semibold">签发托管租约</Text>
                <GhostIcon icon="close" label="关闭托管抽屉" onPress={() => set(leaseDrawerOpenAtom, false)} />
              </SplitRow>
              <HRow wrap>
                {LEASE_TTL_PRESETS.map((p) => (
                  <Btn key={p.id} v={leasePreset === p.id ? "solid" : "outline"} tone="neutral" disabled={isBusy} onPress={() => set(leaseTtlPresetAtom, p.id)}>
                    {p.label}
                  </Btn>
                ))}
              </HRow>
              <Segmented items={[
                { id: "repo", label: "仅当前仓库", active: leaseScope === "repo" && Boolean(repoPath), disabled: isBusy || !repoPath, onPress: () => set(leaseScopeAtom, "repo") },
                { id: "global", label: "当前主机全部仓库", active: leaseScope === "global" || !repoPath, disabled: isBusy, onPress: () => set(leaseScopeAtom, "global") },
              ]} />
              {hasPairedRemotes ? (
                <Switch label="同时下发到已连接远端主机" checked={leaseSyncRemote} disabled={isBusy} onChange={(c: boolean) => set(leaseSyncRemoteAtom, c)} />
              ) : null}
              <Muted>到期自动切回在线，L2 红线永不代决</Muted>
              <HRow>
                <Btn v="solid" tone="accent" disabled={isBusy} onPress={() => void handleGrantLease()}>{pending === "grant-lease" ? "签发中…" : "签发租约"}</Btn>
                <Btn v="outline" disabled={isBusy} onPress={() => set(leaseDrawerOpenAtom, false)}>取消</Btn>
              </HRow>
            </Box>
          );
        })() : null}
        <Separator />
        <SplitRow>
          <Grow>
            <HRow>
              {snap?.cliMissing ? (
                <HRow>
                  <Muted truncate>{`v${snap.pluginVersion}`}</Muted><StatusPill tone="danger" label="CLI 未装" />
                  <Btn v="solid" icon="download" tip={`安装 CLI v${targetCliVersion ?? snap.pluginVersion}`} disabled={cliActionLocked} onPress={() => handleInstallCli()}>{pending === "install-cli" ? "安装中…" : "安装"}</Btn>
                </HRow>
              ) : snap?.cliVersion && cliIsOutdated ? (
                <HRow>
                  <Muted truncate>{`v${snap.pluginVersion} · CLI ${snap.cliVersion}`}</Muted>
                  <Btn v="solid" tone="accent" icon="upload" tip={`升级 CLI 至 v${targetCliVersion ?? snap.pluginVersion}`} disabled={cliActionLocked} onPress={() => handleInstallCli()}>{pending === "install-cli" ? "升级中…" : "升级"}</Btn>
                </HRow>
              ) : (
                <Muted truncate>{snap?.cliVersion && snap.cliVersion === snap.pluginVersion ? `v${snap.pluginVersion}` : snap?.cliVersion ? `插件 v${snap.pluginVersion} · CLI v${snap.cliVersion}` : `v${snap?.pluginVersion ?? "—"}`}</Muted>
              )}
            </HRow>
          </Grow>
          {hostReady ? (
            <NoShrink>
              <HRow>
                {effectivePresence === "resting" ? (
                  <Btn
                    v="solid"
                    tone="accent"
                    tip={activeLease ? "托管租约生效中，点击撤销并切回在线" : "托管中，点击切回在线"}
                    disabled={isBusy}
                    onPress={() => void handleRevokeLease()}
                  >
                    {pending === "revoke-lease" ? "撤销中…" : activeLease ? "撤销租约" : "切回在线"}
                  </Btn>
                ) : (
                  <Btn
                    v={read(leaseDrawerOpenAtom) ? "ghost" : "outline"}
                    tone="neutral"
                    tip="签发带过期时间的托管租约"
                    disabled={isBusy}
                    onPress={() => {
                      const next = !read(leaseDrawerOpenAtom);
                      if (next) set(leaseScopeAtom, repoPath ? "repo" : "global");
                      set(leaseDrawerOpenAtom, next);
                    }}
                  >
                    托管
                  </Btn>
                )}
                <IconButton
                  icon={snap?.paused ? "play" : "pause"}
                  label={snap?.paused ? "恢复派发" : "暂停派发"}
                  tooltip={snap?.paused ? "恢复派发" : "暂停派发"}
                  size="xs"
                  variant={snap?.paused ? "solid" : "ghost"}
                  tone={snap?.paused ? "warning" : "neutral"}
                  disabled={isBusy}
                  onPress={() => handleSetPaused(!snap?.paused)}
                />
              </HRow>
            </NoShrink>
          ) : null}
        </SplitRow>
      </Box>
    </Box>
  );
}
