import {
  atom,
  Box,
  Button,
  Callout,
  CodeView,
  Collapsible,
  EmptyState,
  env,
  Field,
  files,
  Heading,
  IconButton,
  Image,
  Input,
  List,
  ListItem,
  plugin,
  read,
  RelativeTime,
  Row,
  Select,
  Separator,
  set,
  Skeleton,
  Spinner,
  Stack,
  Switch,
  Tab,
  Tabs,
  Text,
  Toolbar,
  type Atom,
  type PanelContext,
  type ReadonlyAtom,
} from "orca";
import type {
  GuidanceAgentState,
  GuidanceStatusPayload,
  HostOptionView,
  ModelOptionView,
  OracleRowView,
  PolicyCandidateView,
  PolicyFieldSource,
  PolicySavePatch,
  PolicySummaryView,
  ReviewerRowView,
  V1ActionResult,
  V1ConfigShowResponse,
  V1DiagnosticsExportResponse,
  V1DiagnosticsListResponse,
  V1GuidanceActionResponse,
  V1GuidanceStatusResponse,
  V1JumpResult,
  V1ModelsListResponse,
  V1PanelSnapshot,
  V1PingResult,
  V1WorkspaceHostResponse,
} from "./v1-panel-service.js";

type PanelTab = "reviewer" | "oracle" | "settings";
type SettingsTab = "review" | "system";
type ListScope = "worktree" | "project" | "all";
type Tone = "neutral" | "accent" | "success" | "warning" | "danger";
type Effort = "low" | "medium" | "high" | "xhigh";
type ReviewerFamilyMode = "prefer_cross" | "require_cross" | "any";
type RoleKey = "reviewer" | "oracle";
type ModelKind = "model" | "alias" | "group";

interface CandidateDraft {
  readonly agent: string;
  readonly model: string;
  readonly effort: Effort;
  readonly enabled?: boolean;
}
interface NoticeView {
  readonly tone: Tone;
  readonly title?: string;
  readonly text: string;
}
interface ScopedPolicyEntry {
  readonly hostId: string;
  readonly scopeKey: string;
  readonly policy: PolicySummaryView;
}
interface DraftState {
  readonly dirty: boolean;
  readonly scope: string;
  readonly baseline: ScopedPolicyEntry | null;
  readonly enforce: boolean;
  readonly reviewerFamily: ReviewerFamilyMode;
  readonly oracleFamily: ReviewerFamilyMode;
  readonly arbitrateAfter: string;
  readonly maxRounds: string;
  readonly rotateRounds: string;
  readonly rotateTokens: string;
  readonly oracle: readonly CandidateDraft[];
  readonly reviewer: readonly CandidateDraft[];
}
interface PickerState {
  readonly open: { readonly role: RoleKey; readonly index: number } | null;
  readonly agent: string;
  readonly query: string;
}
interface ModelsHostState {
  readonly hostId: string | null;
  readonly loading: boolean;
  readonly fetchedAt: number | null;
  readonly warnings: readonly string[];
  readonly error: string | null;
}

const OWLGATE_ICON_PATH = "assets/icon.png";
const GLOBAL_SCOPE = "__global__";
const REQ_TIMEOUT_MS = 60_000;
const INSTALL_TIMEOUT_MS = 120_000;
const PANEL_MODEL_TTL_MS = 10 * 60_000;
const PANEL_GUIDANCE_TTL_MS = 10 * 60_000;
const STALE_RED_BANNER_MS = 60_000;
const SNAPSHOT_FRESHNESS_TTL_MS = 45_000;
const LOADING_INDICATOR_DELAY_MS = 150;
const PANEL_HOST_CACHE_MAX = 6;
const PANEL_SCOPED_POLICY_CACHE_MAX = 16;
const AUTO_FOLLOW_DEBOUNCE_MS = 600;
const VISIBLE_KEEPALIVE_MS = 60_000;

export function normalizeWorktreePath(p: string | null | undefined): string {
  if (typeof p !== "string") return "";
  let s = p.trim().replace(/\\/g, "/");
  if (!s) return "";
  if (/^\/+$/.test(s)) return "/";
  if (/^[A-Za-z]:\/+$/.test(s)) return `${s[0]!.toLowerCase()}:/`;
  s = s.replace(/\/+$/, "");
  if (/^[A-Za-z]:(\/|$)/.test(s)) s = s.toLowerCase();
  return s;
}

const DEFAULT_HOSTS: readonly HostOptionView[] = [
  { hostId: "local", label: "本地", kind: "local", reachable: true, stale: false },
];
const AGENT_LABELS: Record<string, string> = {
  claude: "Claude",
  codex: "Codex",
  antigravity: "Antigravity",
  opencode: "OpenCode",
};
const KNOWN_AGENTS = ["claude", "codex", "antigravity", "opencode"] as const;
const EFFORT_VALUES: readonly Effort[] = ["low", "medium", "high", "xhigh"];
const FAMILY_MODE_OPTIONS: readonly { readonly value: ReviewerFamilyMode; readonly label: string }[] = [
  { value: "prefer_cross", label: "优先跨家族" },
  { value: "require_cross", label: "必须跨家族" },
  { value: "any", label: "不限家族" },
];
const KIND_ORDER: Record<ModelKind, number> = { model: 0, alias: 1, group: 2 };
const KIND_BADGES: Record<ModelKind, string | undefined> = { model: undefined, alias: "跟随最新", group: "路由组" };
const CARD_BASE = { direction: "column", gap: "xs", border: true, padding: "sm" } as const;
const PICKER_BOX = { ...CARD_BASE, radius: "sm", background: "card" } as const;
const RESULT_BOX = { ...CARD_BASE, radius: "sm", background: "muted" } as const;
const SYSTEM_CARD = { ...CARD_BASE, radius: "md", background: "card" } as const;
const UNINSTALLABLE_GUIDANCE_STATES = new Set<GuidanceAgentState>([
  "active",
  "needs_trust",
  "disabled_by_user",
  "paused_by_switch",
]);

const EMPTY_DRAFT: DraftState = {
  dirty: false,
  scope: GLOBAL_SCOPE,
  baseline: null,
  enforce: true,
  reviewerFamily: "prefer_cross",
  oracleFamily: "prefer_cross",
  arbitrateAfter: "3",
  maxRounds: "6",
  rotateRounds: "3",
  rotateTokens: "400000",
  oracle: [],
  reviewer: [],
};
const CLOSED_PICKER: PickerState = { open: null, agent: "", query: "" };

interface ActiveWorktreeView {
  readonly hostId: string;
  readonly path: string;
  readonly repoRoot?: string | null;
  readonly displayName: string;
  readonly branch?: string | null;
}
interface PanelHostCacheEntry {
  readonly snapshot: V1PanelSnapshot;
  readonly liveAtMs: number | null;
}
const activeTab = atom<string>("panelTab", "reviewer", { persist: "storage" });
const settingsTabAtom = atom<string>("settingsTab", "review", { persist: "storage" });
const settingsScopeAtom = atom<string>("settingsScope", GLOBAL_SCOPE, { persist: "storage" });
const followWorkspaceAtom = atom<boolean>("followWorkspace", false, { persist: "storage" });
const activeWorktreeAtom = atom<ActiveWorktreeView | null>("panel.activeWorktree", null, { persist: "plugin" });
const listScopeAtom = atom<ListScope>("listScope", "worktree", { persist: "storage" });
const conflictRetryAtom = atom<{
  readonly hostId: string;
  readonly scopeKey: string;
  readonly patch: PolicySavePatch;
} | null>(null);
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
const guidanceBusyAtom = atom<string | null>(null);
const pingingAtom = atom<boolean>(false);
const checkingUpdateAtom = atom<boolean>(false);
const configSaveInFlightAtom = atom<number>(0);
const noticeAtom = atom<NoticeView | null>(null);
const modelsAtom = atom<readonly ModelOptionView[]>([]);
interface DiagHostState {
  readonly hostId: string | null;
  readonly loading: boolean;
  readonly count: number;
  readonly reportText: string;
}
interface GuidanceHostState {
  readonly hostId: string | null;
  readonly loading: boolean;
  readonly status: GuidanceStatusPayload | null;
  readonly error: string | null;
}
interface CachedScopedPolicy {
  readonly policy: PolicySummaryView;
  readonly fetchedAtMs: number;
}
interface CachedGuidanceEntry {
  readonly status: GuidanceStatusPayload;
  readonly fetchedAtMs: number;
}
interface InFlightConfigSaveEntry {
  readonly seq: number;
  readonly patch: PolicySavePatch;
  readonly fallbackOk: string;
  settled: boolean;
  ok?: boolean;
  conflict?: boolean;
  conflictKind?: "content_hash" | "target_path";
  error?: string;
  message?: string;
  policy?: PolicySummaryView;
  snapshot?: V1PanelSnapshot;
}
type CachedModelsEntry = Omit<ModelsHostState, "hostId" | "loading"> & { readonly models: readonly ModelOptionView[] };

const modelsStateAtom = atom<ModelsHostState>({
  hostId: null,
  loading: false,
  fetchedAt: null,
  warnings: [],
  error: null,
});
const diagStateAtom = atom<DiagHostState>({ hostId: null, loading: false, count: 0, reportText: "" });
const guidanceStateAtom = atom<GuidanceHostState>({ hostId: null, loading: false, status: null, error: null });
const draftAtom = atom<DraftState>(EMPTY_DRAFT);
const pickerAtom = atom<PickerState>(CLOSED_PICKER);

const panelHostCacheAtom = atom<Record<string, PanelHostCacheEntry>>("panel.hostCache", {}, { persist: "plugin" });
const guidanceCacheAtom = atom<Record<string, CachedGuidanceEntry>>("panel.guidanceCache", {}, { persist: "plugin" });
const scopedPolicyCacheAtom = atom<Record<string, CachedScopedPolicy>>("panel.scopedPolicyCache", {}, { persist: "plugin" });
const modelsCacheAtom = atom<Record<string, CachedModelsEntry>>("panel.modelsCache", {}, { persist: "plugin" });

function putBoundedRecord<V>(
  targetAtom: Atom<Record<string, V>>,
  key: string,
  value: V,
  maxEntries: number,
): void {
  const cur = read(targetAtom);
  const next: Record<string, V> = {};
  for (const [k, v] of Object.entries(cur)) {
    if (k !== key) next[k] = v;
  }
  next[key] = value;
  const keys = Object.keys(next);
  if (keys.length > maxEntries) {
    const trimmed: Record<string, V> = {};
    for (const k of keys.slice(keys.length - maxEntries)) trimmed[k] = next[k]!;
    set(targetAtom, trimmed);
    return;
  }
  set(targetAtom, next);
}

function deleteRecordKey<V>(targetAtom: Atom<Record<string, V>>, key: string): void {
  const cur = read(targetAtom);
  if (!Object.prototype.hasOwnProperty.call(cur, key)) return;
  const next: Record<string, V> = {};
  for (const [k, v] of Object.entries(cur)) {
    if (k !== key) next[k] = v;
  }
  set(targetAtom, next);
}

const getHostCache = (hostId: string): PanelHostCacheEntry | undefined => read(panelHostCacheAtom)[hostId];
const setHostCache = (hostId: string, entry: PanelHostCacheEntry): void =>
  putBoundedRecord(panelHostCacheAtom, hostId, entry, PANEL_HOST_CACHE_MAX);
const getGuidanceCache = (hostId: string): CachedGuidanceEntry | undefined => read(guidanceCacheAtom)[hostId];
const setGuidanceCache = (hostId: string, entry: CachedGuidanceEntry): void =>
  putBoundedRecord(guidanceCacheAtom, hostId, entry, PANEL_HOST_CACHE_MAX);
const deleteGuidanceCache = (hostId: string): void => deleteRecordKey(guidanceCacheAtom, hostId);
const getModelsCache = (hostId: string): CachedModelsEntry | undefined => read(modelsCacheAtom)[hostId];
const setModelsCache = (hostId: string, entry: CachedModelsEntry): void =>
  putBoundedRecord(modelsCacheAtom, hostId, entry, PANEL_HOST_CACHE_MAX);

const PLACEHOLDER_REPO_POLICY: PolicySummaryView = {
  source: "default",
  path: "",
  enforce: true,
  reviewerFamily: "prefer_cross",
  review: {
    reviewer_family: "prefer_cross",
    arbitrate_after: 3,
    max_rounds: 6,
    rotate_after_rounds: 3,
    rotate_after_tokens: 400_000,
    timeout_minutes: 30,
  },
  oracleCandidates: [],
  reviewerCandidates: [],
  rules: [],
};

function readDisplayedSnapshot(): V1PanelSnapshot | null {
  return read(displayOverlaySnapshotAtom) ?? read(snapshotAtom);
}

function patchHostSnapshotsInPlace(
  targetHost: string,
  patchFn: (s: V1PanelSnapshot) => V1PanelSnapshot,
  opts: { readonly includePanelAtoms?: boolean } = {},
): void {
  const includePanel = opts.includePanelAtoms ?? curHost() === targetHost;
  if (includePanel) {
    const dispOverlay = read(displayOverlaySnapshotAtom);
    if (dispOverlay && (!dispOverlay.hostId || dispOverlay.hostId === targetHost)) {
      set(displayOverlaySnapshotAtom, patchFn(dispOverlay));
    }
    const exactSnap = read(snapshotAtom);
    if (exactSnap && (!exactSnap.hostId || exactSnap.hostId === targetHost)) {
      set(snapshotAtom, patchFn(exactSnap));
    }
  }
  const prevCache = getHostCache(targetHost);
  if (prevCache) {
    setHostCache(targetHost, { ...prevCache, snapshot: patchFn(prevCache.snapshot) });
  }
}

function overlayHostCacheForRepo(
  hostId: string,
  base: V1PanelSnapshot,
  requestedRepo: string | null | undefined,
): V1PanelSnapshot {
  if (!requestedRepo || (base.repoRoot && sameScopePath(base.repoRoot, requestedRepo))) return base;
  const scopedHit = lookupCachedScopedPolicy(hostId, requestedRepo, null);
  const { prompts: _dropPrompts, ...rest } = base;
  if (scopedHit && scopedHit.policy.source !== "error") {
    return {
      ...rest,
      repoRoot: requestedRepo,
      policy: scopedHit.policy,
      overlay: true,
    };
  }
  return {
    ...rest,
    repoRoot: requestedRepo,
    policy: PLACEHOLDER_REPO_POLICY,
    overlay: true,
    policyPlaceholder: true,
  };
}

function applyOptimisticGuidanceEnabled(prev: GuidanceStatusPayload, enabled: boolean): GuidanceStatusPayload {
  return {
    enabled,
    agents: prev.agents.map((a) => {
      if (a.state === "active" && !enabled) {
        return {
          ...a,
          state: "paused_by_switch",
          reason: "钩子已安装，但全局提醒开关已关闭",
          actionHint: "打开「启用自动提醒」开关或运行 owlgate guidance on",
        };
      }
      if (a.state === "paused_by_switch" && enabled) {
        return {
          ...a,
          state: "active",
          reason: "已生效（会话启动、压缩后与每轮开始按需提醒）",
          actionHint: null,
        };
      }
      return a;
    }),
  };
}

let staleDeadlineTimer: ReturnType<typeof setTimeout> | null = null;
let delayedLoadingTimer: ReturnType<typeof setTimeout> | null = null;
let snapshotSeq = 0;
let hostSwitchSeq = 0;
let workspaceLookupSeq = 0;
let hostSwitchAppliedSeq = 0;
let modelsSeq = 0;
let diagSeq = 0;
let guidanceSeq = 0;
let scopedSeq = 0;
const presenceReqSeqByHost = new Map<string, number>();
const pauseReqSeqByHost = new Map<string, number>();
const presenceConfirmedSeqByHost = new Map<string, number>();
const pauseConfirmedSeqByHost = new Map<string, number>();
const presenceRollbackBaselineByHost = new Map<string, "online" | "resting">();
const pauseRollbackBaselineByHost = new Map<string, boolean>();
const presenceOptimisticTargetByHost = new Map<string, "online" | "resting">();
const pauseOptimisticTargetByHost = new Map<string, boolean>();
const guidanceToggleSeqByHost = new Map<string, number>();
const guidanceRollbackByHost = new Map<string, GuidanceStatusPayload>();
const configSaveSeqByLane = new Map<string, number>();
const configInFlightCountByLane = new Map<string, number>();
const configInFlightEntriesByLane = new Map<string, InFlightConfigSaveEntry[]>();
const configRollbackByLane = new Map<
  string,
  { readonly policy: PolicySummaryView; readonly snapshot: V1PanelSnapshot | null }
>();
const configOptimisticPolicyByLane = new Map<string, PolicySummaryView>();
const repoFallbackInvalidatedHosts = new Set<string>();
let autoFollowRefreshTimer: ReturnType<typeof setTimeout> | null = null;
let pendingAutoFollowRefresh: {
  readonly hostId: string;
  readonly switchSeq: number;
  repoRoot: string | null;
  readonly silent: boolean;
  awaitingCache: boolean;
} | null = null;
let keepAliveTimer: ReturnType<typeof setInterval> | null = null;
let panelVisibleAtom: ReadonlyAtom<boolean> | null = null;

function clearDelayedLoadingTimer(): void {
  if (delayedLoadingTimer !== null) {
    clearTimeout(delayedLoadingTimer);
    delayedLoadingTimer = null;
  }
}

function scheduleDelayedLoading(seq: number, hostId: string): void {
  clearDelayedLoadingTimer();
  const cur = readDisplayedSnapshot();
  if (cur && (!cur.hostId || cur.hostId === hostId)) return;
  delayedLoadingTimer = setTimeout(() => {
    delayedLoadingTimer = null;
    if (seq !== snapshotSeq || curHost() !== hostId) return;
    const latest = readDisplayedSnapshot();
    if (!latest || (latest.hostId && latest.hostId !== hostId)) set(loadingAtom, true);
  }, LOADING_INDICATOR_DELAY_MS);
  if (typeof delayedLoadingTimer === "object" && delayedLoadingTimer !== null && "unref" in delayedLoadingTimer) {
    (delayedLoadingTimer as { unref?: () => void }).unref?.();
  }
}

function clearAutoFollowRefreshTimer(): void {
  if (autoFollowRefreshTimer !== null) {
    clearTimeout(autoFollowRefreshTimer);
    autoFollowRefreshTimer = null;
  }
  pendingAutoFollowRefresh = null;
}

function syncWorkerActiveHost(hostId: string, repoRoot?: string | null): void {
  void plugin
    .request("v1.activeHost.set", { hostId, ...(repoRoot ? { repoRoot } : {}) }, { timeoutMs: 3_000 })
    .catch(() => {});
}

function clearKeepAliveTimer(): void {
  if (keepAliveTimer !== null) {
    clearInterval(keepAliveTimer);
    keepAliveTimer = null;
  }
}

function syncKeepAliveTimer(visible: boolean): void {
  if (!visible) {
    clearKeepAliveTimer();
    return;
  }
  if (keepAliveTimer !== null) return;
  keepAliveTimer = setInterval(() => {
    if (!panelVisibleAtom) return;
    let isVis = false;
    try {
      isVis = Boolean(read(panelVisibleAtom));
    } catch {
      isVis = false;
    }
    if (!isVis) {
      clearKeepAliveTimer();
      return;
    }
    if (curHost() === "local" || read(refreshingAtom)) return;
    void refreshSnapshot(undefined, false, { silent: true });
  }, VISIBLE_KEEPALIVE_MS);
  if (typeof keepAliveTimer === "object" && keepAliveTimer !== null && "unref" in keepAliveTimer) {
    (keepAliveTimer as { unref?: () => void }).unref?.();
  }
}

function resolveWorktreeDisplayName(
  path: string,
  explicitDisplayName?: string | null,
  snap?: V1PanelSnapshot | null,
): string {
  const trimmed = explicitDisplayName?.trim();
  if (trimmed) return trimmed;
  const norm = normalizeWorktreePath(path);
  if (norm && snap?.repos) {
    const matched = snap.repos.find((r) => normalizeWorktreePath(r.path) === norm);
    if (matched?.name) return matched.name;
  }
  const parts = norm.split("/").filter(Boolean);
  return parts[parts.length - 1] ?? path;
}

const cachedDiagByHost = new Map<string, { readonly count: number; readonly reportText: string }>();

const curHost = (): string => read(selectedHostAtom) || "local";
const curScopeRaw = (): string => read(settingsScopeAtom) || GLOBAL_SCOPE;
const normalizeTab = (raw: string): PanelTab => (raw === "oracle" || raw === "settings" ? raw : "reviewer");
const isSettingsTabActive = (): boolean => normalizeTab(read(activeTab)) === "settings";
const normalizeSettingsTab = (raw: string): SettingsTab => (raw === "system" ? "system" : "review");
const normalizeListScope = (raw: unknown): ListScope =>
  raw === "project" || raw === "all" ? raw : "worktree";
const normalizeEffort = (raw: string | undefined, fallback: Effort): Effort =>
  raw === "low" || raw === "medium" || raw === "high" || raw === "xhigh" ? raw : fallback;
const normalizeFamilyMode = (raw: string | undefined): ReviewerFamilyMode =>
  raw === "require_cross" || raw === "any" ? raw : "prefer_cross";
const errMsg = (err: unknown, fallback: string): string => (err instanceof Error ? err.message : fallback);
const agentLabel = (agent: string): string => (Object.hasOwn(AGENT_LABELS, agent) ? AGENT_LABELS[agent]! : agent);

function needsModelRefresh(hostId: string): boolean {
  const ms = read(modelsStateAtom);
  if (ms.loading && ms.hostId === hostId) return false;
  return ms.hostId !== hostId || ms.fetchedAt === null || Date.now() - ms.fetchedAt >= PANEL_MODEL_TTL_MS;
}

export function modelIconPath(agent: string, model: string, isDark: boolean): string | null {
  const a = agent.trim().toLowerCase();
  const m = model.trim().toLowerCase();
  const themed = (base: string) => `assets/icons/${base}-${isDark ? "dark" : "light"}.png`;
  if (a === "antigravity") return "assets/icons/antigravity.png";
  if (a === "claude" || /claude|opus|sonnet|haiku/.test(m)) return "assets/icons/claude.png";
  if (a === "codex" || /gpt|codex|(?:^|[/-])o[134](?:$|[.-])/.test(m)) return themed("openai");
  for (const name of ["gemini", "deepseek", "qwen"] as const) {
    if (m.includes(name)) return `assets/icons/${name}.png`;
  }
  if (a === "grok" || m.includes("grok")) return themed("grok");
  return a === "opencode" ? themed("opencode") : null;
}

function parseAgentAndModel(agent: string | null | undefined, modelLabel: string | null | undefined) {
  const raw = (modelLabel ?? "").trim();
  const idx = raw.indexOf("/");
  return idx > 0
    ? { agent: (agent ?? raw.slice(0, idx)).trim(), model: raw.slice(idx + 1).trim() }
    : { agent: (agent ?? "").trim(), model: raw };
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
  if (Array.isArray(res.warnings) && res.warnings.length > 0) {
    return res.warnings.map(cleanCatalogWarningLine).filter(Boolean);
  }
  if (typeof res.error === "string" && res.error.trim()) {
    return res.error.split(";").map(cleanCatalogWarningLine).filter(Boolean);
  }
  return [];
}

const modelKind = (m: ModelOptionView): ModelKind =>
  m.model.startsWith("group/") || m.model.includes("/group/")
    ? "group"
    : !/\d/.test(m.model) && !m.model.includes("-") && !m.model.includes("/")
      ? "alias"
      : "model";
const sortModels = (list: readonly ModelOptionView[]): ModelOptionView[] =>
  [...list].sort((a, b) => KIND_ORDER[modelKind(a)] - KIND_ORDER[modelKind(b)]);
const modelDisplayName = (m: ModelOptionView): string =>
  (m.label ?? m.model).replace(/\s*·\s*routing group$/i, "").replace(/^Group\s+/i, "").trim() || m.model;

function formatTokens(tokens: number | null | undefined): string {
  if (tokens == null || !Number.isFinite(tokens)) return "—";
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(1)}M`;
  if (tokens >= 1_000) return `${(tokens / 1_000).toFixed(1)}k`;
  return String(Math.round(tokens));
}

function formatDurationMs(ms: number | null | undefined): string | null {
  if (ms == null || !Number.isFinite(ms) || ms < 1_000) return null;
  const totalSec = Math.round(ms / 1_000);
  if (totalSec < 60) return `${totalSec}s`;
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  if (min < 60) return sec > 0 ? `${min}m${String(sec).padStart(2, "0")}s` : `${min}m`;
  const hr = Math.floor(min / 60);
  const remMin = min % 60;
  return remMin > 0 ? `${hr}h${String(remMin).padStart(2, "0")}m` : `${hr}h`;
}

function resolveRowDurationMs(row: {
  readonly status: string;
  readonly running: boolean;
  readonly durationMs?: number | null;
  readonly startedAt: string;
  readonly endedAt?: string | null;
  readonly updatedAt: string;
}): number | null {
  if (row.status === "skipped") return null;
  if (typeof row.durationMs === "number" && Number.isFinite(row.durationMs) && row.durationMs >= 1_000) {
    return row.durationMs;
  }
  const startMs = Date.parse(row.startedAt);
  if (!Number.isFinite(startMs)) return null;
  const delta = (row.running ? Date.now() : Date.parse(row.endedAt ?? row.updatedAt)) - startMs;
  return Number.isFinite(delta) && delta >= 1_000 ? delta : null;
}

const REVIEWER_BADGE_MAP: Record<string, string> = {
  pass: "通过",
  block: "驳回",
  human: "待人工",
  tampered: "工作区已改",
  error: "异常",
};
const ORACLE_CONCLUSION_MAP: Record<string, string> = {
  APPROVE: "批准",
  APPROVED: "批准",
  PASS: "批准",
  REVISE: "需修改",
  REJECTED: "需修改",
  DENY: "需修改",
  RULED: "已裁决",
  ESCALATE_HUMAN: "待人工",
  ESCALATED: "待人工",
  HUMAN: "待人工",
  DECIDE: "已决策",
  DECIDED: "已决策",
  ERROR: "异常",
  FAILED: "异常",
};
const ORACLE_STATUS_MAP: Record<string, string> = {
  approve: "批准",
  revise: "需修改",
  decided: "已决策",
  human: "待人工",
  error: "异常",
};
const STATUS_TONE_MAP: Record<string, Tone> = {
  pass: "success",
  approve: "success",
  decided: "success",
  block: "danger",
  revise: "danger",
  tampered: "danger",
  error: "danger",
  human: "warning",
  skipped: "warning",
  running: "accent",
};
const AGENT_STATE_BADGES: Record<GuidanceAgentState, { readonly tone: Tone; readonly label: string }> = {
  active: { tone: "success", label: "已生效" },
  needs_trust: { tone: "warning", label: "待确认信任" },
  disabled_by_user: { tone: "neutral", label: "已被禁用" },
  partial: { tone: "warning", label: "部分生效" },
  paused_by_switch: { tone: "neutral", label: "已关闭" },
  not_installed: { tone: "neutral", label: "未安装" },
  unsupported: { tone: "neutral", label: "暂不支持" },
};

const statusTone = (status: string): Tone =>
  Object.hasOwn(STATUS_TONE_MAP, status) ? STATUS_TONE_MAP[status]! : "neutral";
const formatReviewerBadge = (row: ReviewerRowView): string =>
  row.running
    ? "审查中"
    : row.status.toLowerCase() === "skipped"
      ? row.userSkipped
        ? "用户跳过"
        : "已跳过"
      : (REVIEWER_BADGE_MAP[row.status.toLowerCase()] ?? "待处理");

const COMMON_BRANCH_PREFIXES = new Set([
  "feat",
  "fix",
  "chore",
  "docs",
  "refactor",
  "test",
  "perf",
  "ci",
  "build",
  "release",
  "hotfix",
  "bugfix",
  "style",
]);

function shortBranchName(branch: string | null | undefined): string {
  const b = (branch ?? "").trim();
  if (!b) return "";
  const idx = b.indexOf("/");
  if (idx <= 0) return b;
  const head = b.slice(0, idx).toLowerCase();
  if (COMMON_BRANCH_PREFIXES.has(head)) return b;
  return b.slice(idx + 1) || b;
}

function worktreeLeafName(path: string | null | undefined): string {
  const norm = normalizeWorktreePath(path);
  if (!norm) return "";
  const parts = norm.split("/").filter(Boolean);
  return parts[parts.length - 1] ?? norm;
}

function formatOracleBadge(row: OracleRowView): string {
  if (row.running) return "运行中";
  const c = row.conclusion.trim();
  const up = c.toUpperCase();
  if (up.startsWith("DECIDE ")) {
    const opt = c.slice(7).trim();
    return opt ? `选 ${opt}` : "已决策";
  }
  if (row.kind === "arbitrate" && (up === "RULED" || up === "DECIDED" || row.status.toLowerCase() === "decided")) {
    return "已裁决";
  }
  return ORACLE_CONCLUSION_MAP[up] ?? ORACLE_STATUS_MAP[row.status.toLowerCase()] ?? (c || "完成");
}

const oracleKindTone = (kind: OracleRowView["kind"]): Tone =>
  kind === "plan" ? "accent" : kind === "arbitrate" ? "warning" : "neutral";
function formatOracleTitle(row: OracleRowView): string {
  const trimmed = row.title.trim();
  if (row.kind === "plan") return trimmed.replace(/\.md$/i, "") || trimmed;
  if (row.kind === "arbitrate") return trimmed.replace(/^仲裁\s+/, "") || trimmed;
  return trimmed;
}

function formatRowMeta(
  row: {
    readonly agent: string | null;
    readonly modelLabel: string;
    readonly totalTokens: number | null;
    readonly status: string;
    readonly running: boolean;
    readonly durationMs?: number | null;
    readonly startedAt: string;
    readonly endedAt?: string | null;
    readonly updatedAt: string;
  },
  catalog: readonly ModelOptionView[],
  prefix?: string,
): string {
  const parsed = parseAgentAndModel(row.agent, row.modelLabel);
  const found = catalog.find((m) => m.agent === parsed.agent && m.model === parsed.model);
  const mName = found ? modelDisplayName(found) : parsed.model || row.modelLabel;
  const dur = formatDurationMs(resolveRowDurationMs(row));
  const tok = formatTokens(row.totalTokens);
  return [prefix, mName && mName !== "—" ? mName : "", dur ?? "", tok !== "—" ? `${tok} tok` : ""]
    .filter(Boolean)
    .join(" · ");
}

function mergePatchForPanel(base: PolicySavePatch, next: PolicySavePatch): PolicySavePatch {
  return {
    ...base,
    ...(next.enforce !== undefined ? { enforce: next.enforce } : {}),
    ...(next.cross_family ? { cross_family: { ...(base.cross_family ?? {}), ...next.cross_family } } : {}),
    ...(next.roles ? { roles: { ...(base.roles ?? {}), ...next.roles } } : {}),
    ...(next.review ? { review: { ...(base.review ?? {}), ...next.review } } : {}),
  };
}

function subtractPatch(failed: PolicySavePatch, supersededBy: PolicySavePatch): PolicySavePatch {
  const out: Record<string, unknown> = {};
  if (failed.enforce !== undefined && supersededBy.enforce === undefined) out["enforce"] = failed.enforce;
  if (failed.cross_family) {
    const cf: Record<string, unknown> = {};
    if (
      failed.cross_family.reviewer !== undefined &&
      supersededBy.cross_family?.reviewer === undefined &&
      supersededBy.review?.reviewer_family === undefined
    ) {
      cf["reviewer"] = failed.cross_family.reviewer;
    }
    if (failed.cross_family.oracle !== undefined && supersededBy.cross_family?.oracle === undefined) {
      cf["oracle"] = failed.cross_family.oracle;
    }
    if (Object.keys(cf).length > 0) out["cross_family"] = cf;
  }
  if (failed.roles) {
    const roles: Record<string, unknown> = {};
    if (failed.roles.oracle !== undefined && supersededBy.roles?.oracle === undefined) roles["oracle"] = failed.roles.oracle;
    if (failed.roles.reviewer !== undefined && supersededBy.roles?.reviewer === undefined) {
      roles["reviewer"] = failed.roles.reviewer;
    }
    if (Object.keys(roles).length > 0) out["roles"] = roles;
  }
  if (failed.review) {
    const rev: Record<string, unknown> = {};
    const supRev = supersededBy.review as Record<string, unknown> | undefined;
    for (const [k, v] of Object.entries(failed.review)) {
      if (v === undefined) continue;
      if (supRev?.[k] !== undefined) continue;
      if (k === "reviewer_family" && supersededBy.cross_family?.reviewer !== undefined) continue;
      rev[k] = v;
    }
    if (Object.keys(rev).length > 0) out["review"] = rev;
  }
  return out as PolicySavePatch;
}

function buildDraftFromPolicy(pol: PolicySummaryView, scopeKey: string, hostId: string): DraftState {
  const toDraft = (list: readonly PolicyCandidateView[], fallback: Effort): CandidateDraft[] =>
    list.map((c) => ({
      agent: c.agent,
      model: c.model,
      effort: normalizeEffort(c.effort, fallback),
      ...(c.enabled === false ? { enabled: false } : {}),
    }));
  return {
    dirty: false,
    scope: scopeKey,
    baseline: { hostId, scopeKey, policy: pol },
    enforce: pol.enforce,
    reviewerFamily: normalizeFamilyMode(pol.crossFamily?.reviewer ?? pol.review?.reviewer_family ?? pol.reviewerFamily),
    oracleFamily: normalizeFamilyMode(pol.crossFamily?.oracle ?? "prefer_cross"),
    arbitrateAfter: String(pol.review?.arbitrate_after ?? 3),
    maxRounds: String(pol.review?.max_rounds ?? 6),
    rotateRounds: String(pol.review?.rotate_after_rounds ?? 3),
    rotateTokens: String(pol.review?.rotate_after_tokens ?? 400_000),
    oracle: toDraft(pol.oracleCandidates, "xhigh"),
    reviewer: toDraft(pol.reviewerCandidates, "high"),
  };
}

function rebaseDirtyDraftOntoPolicy(
  curDraft: DraftState,
  nextPol: PolicySummaryView,
  hostId: string,
  scopeKey: string,
): DraftState {
  const oldPol = curDraft.baseline?.policy;
  const oldBaseDraft = oldPol ? buildDraftFromPolicy(oldPol, scopeKey, hostId) : null;
  const nextBaseDraft = buildDraftFromPolicy(nextPol, scopeKey, hostId);
  const keepIfUserEdited = <K extends keyof DraftState>(field: K): DraftState[K] => {
    if (!oldBaseDraft) return curDraft[field];
    if (field === "oracle" || field === "reviewer") {
      return sameCandidates(
        curDraft[field] as readonly CandidateDraft[],
        oldBaseDraft[field] as readonly CandidateDraft[],
      )
        ? nextBaseDraft[field]
        : curDraft[field];
    }
    return curDraft[field] === oldBaseDraft[field] ? nextBaseDraft[field] : curDraft[field];
  };
  return {
    ...curDraft,
    dirty: true,
    scope: scopeKey,
    baseline: { hostId, scopeKey, policy: nextPol },
    enforce: keepIfUserEdited("enforce"),
    reviewerFamily: keepIfUserEdited("reviewerFamily"),
    oracleFamily: keepIfUserEdited("oracleFamily"),
    arbitrateAfter: keepIfUserEdited("arbitrateAfter"),
    maxRounds: keepIfUserEdited("maxRounds"),
    rotateRounds: keepIfUserEdited("rotateRounds"),
    rotateTokens: keepIfUserEdited("rotateTokens"),
    oracle: keepIfUserEdited("oracle"),
    reviewer: keepIfUserEdited("reviewer"),
  };
}

function syncDraftFromPolicy(pol: PolicySummaryView, scopeKey?: string, hostId?: string): void {
  const effectiveScope = scopeKey ?? curScopeRaw();
  const effectiveHost = hostId ?? curHost();
  set(draftAtom, buildDraftFromPolicy(pol, effectiveScope, effectiveHost));
}

function scopedCacheKey(hostId: string, scopeKey: string): string {
  return `${hostId}\0${scopeKey === GLOBAL_SCOPE ? GLOBAL_SCOPE : normalizeScopePath(scopeKey)}`;
}

function rememberScopedPolicy(
  hostId: string,
  scopeKey: string,
  policy: PolicySummaryView | undefined,
  fetchedAtMs = Date.now(),
): void {
  if (!policy || policy.source === "error") return;
  putBoundedRecord(scopedPolicyCacheAtom, scopedCacheKey(hostId, scopeKey), { policy, fetchedAtMs }, PANEL_SCOPED_POLICY_CACHE_MAX);
}

function invalidateHostRepoScopedCache(hostId: string, exceptScopeKey?: string): void {
  const prefix = `${hostId}\0`;
  const globalKey = `${prefix}${GLOBAL_SCOPE}`;
  const keepKey = exceptScopeKey ? scopedCacheKey(hostId, exceptScopeKey) : null;
  const cur = read(scopedPolicyCacheAtom);
  let changed = false;
  const next: Record<string, CachedScopedPolicy> = {};
  for (const [key, val] of Object.entries(cur)) {
    if (key.startsWith(prefix) && key !== globalKey && (!keepKey || key !== keepKey)) {
      changed = true;
      continue;
    }
    next[key] = val;
  }
  if (changed) set(scopedPolicyCacheAtom, next);
}

function lookupCachedScopedPolicy(
  hostId: string,
  scopeKey: string,
  snap?: V1PanelSnapshot | null,
): CachedScopedPolicy | null {
  const cached = read(scopedPolicyCacheAtom)[scopedCacheKey(hostId, scopeKey)];
  if (cached) return cached;
  if (scopeKey === GLOBAL_SCOPE) {
    if (snap && (!snap.hostId || snap.hostId === hostId) && snap.globalPolicy && snap.globalPolicy.source !== "error") {
      const parsedAt = Date.parse(snap.lastSuccessAt ?? snap.refreshedAt ?? "");
      return { policy: snap.globalPolicy, fetchedAtMs: Number.isFinite(parsedAt) ? parsedAt : 0 };
    }
  }
  return null;
}

function applyPatchOptimistically(
  base: PolicySummaryView,
  patch: PolicySavePatch,
  scope: "global" | "repo",
): PolicySummaryView {
  const nextRevFam = normalizeFamilyMode(
    patch.cross_family?.reviewer ??
      patch.review?.reviewer_family ??
      base.crossFamily?.reviewer ??
      base.review?.reviewer_family ??
      base.reviewerFamily,
  );
  const nextOraFam = normalizeFamilyMode(patch.cross_family?.oracle ?? base.crossFamily?.oracle ?? "prefer_cross");
  const nextOracle = patch.roles?.oracle
    ? patch.roles.oracle.map((c) => ({
        agent: c.agent,
        model: c.model,
        effort: normalizeEffort(c.effort, "xhigh"),
        ...(c.enabled === false ? { enabled: false } : {}),
      }))
    : base.oracleCandidates;
  const nextReviewer = patch.roles?.reviewer
    ? patch.roles.reviewer.map((c) => ({
        agent: c.agent,
        model: c.model,
        effort: normalizeEffort(c.effort, "high"),
        ...(c.enabled === false ? { enabled: false } : {}),
      }))
    : base.reviewerCandidates;
  const fieldSources: Record<string, PolicyFieldSource> = { ...(base.fieldSources ?? {}) };
  const targetSource: PolicyFieldSource = scope === "repo" ? "repo" : "global";
  const patchedKeys: string[] = [];
  if (patch.enforce !== undefined) patchedKeys.push("enforce");
  if (patch.cross_family?.reviewer !== undefined) patchedKeys.push("cross_family.reviewer");
  if (patch.cross_family?.oracle !== undefined) patchedKeys.push("cross_family.oracle");
  if (patch.roles?.reviewer !== undefined) patchedKeys.push("roles.reviewer");
  if (patch.roles?.oracle !== undefined) patchedKeys.push("roles.oracle");
  if (patch.review) {
    for (const k of Object.keys(patch.review)) {
      patchedKeys.push(k === "reviewer_family" ? "cross_family.reviewer" : `review.${k}`);
    }
  }
  if (scope === "repo" || base.fieldSources) {
    for (const k of patchedKeys) fieldSources[k] = targetSource;
  }
  return {
    ...base,
    source: scope === "repo" ? "repo" : base.source === "default" ? "global" : base.source,
    enforce: patch.enforce !== undefined ? patch.enforce : base.enforce,
    reviewerFamily: nextRevFam,
    crossFamily: { reviewer: nextRevFam, oracle: nextOraFam },
    review: {
      ...base.review,
      ...(patch.review ?? {}),
      reviewer_family: nextRevFam,
    },
    oracleCandidates: nextOracle,
    reviewerCandidates: nextReviewer,
    ...(Object.keys(fieldSources).length > 0 ? { fieldSources } : {}),
  };
}

function hydrateScopeFromCache(
  hostId: string,
  scopeKey: string,
  snap: V1PanelSnapshot | null,
  opts: { readonly deferLoad?: boolean; readonly preserveDirty?: boolean } = {},
): boolean {
  const hit = lookupCachedScopedPolicy(hostId, scopeKey, snap);
  if (hit) {
    set(scopedPolicyAtom, { hostId, scopeKey, policy: hit.policy });
    set(scopedLoadingAtom, false);
    const d = read(draftAtom);
    if (!(opts.preserveDirty && d.dirty && d.scope === scopeKey)) {
      syncDraftFromPolicy(hit.policy, scopeKey, hostId);
    }
    const ageMs = Date.now() - hit.fetchedAtMs;
    if (!opts.deferLoad && (ageMs < 0 || ageMs >= SNAPSHOT_FRESHNESS_TTL_MS)) {
      void loadScopedPolicy(scopeKey, { silent: true, preserveDirty: true });
    }
    return true;
  }
  set(scopedPolicyAtom, null);
  set(scopedLoadingAtom, true);
  if (!opts.deferLoad) void loadScopedPolicy(scopeKey, { ...(opts.preserveDirty ? { preserveDirty: true } : {}) });
  return false;
}

async function loadScopedPolicy(
  scopeKey: string,
  opts: { readonly preserveDirty?: boolean; readonly silent?: boolean; readonly skipCache?: boolean } = {},
): Promise<void> {
  const hostId = curHost();
  const seq = ++scopedSeq;
  const isGlobal = scopeKey === GLOBAL_SCOPE;
  const laneKey = scopedCacheKey(hostId, scopeKey);
  const globalLaneKey = scopedCacheKey(hostId, GLOBAL_SCOPE);
  const globalInFlightAtStart = (configInFlightCountByLane.get(globalLaneKey) ?? 0) > 0;
  const shouldKeepDirty = () => {
    const d = read(draftAtom);
    return Boolean(opts.preserveDirty && d.dirty && d.scope === scopeKey);
  };
  if (!opts.silent) set(scopedLoadingAtom, true);
  try {
    const res = await plugin.request<V1ConfigShowResponse | null>(
      "v1.config.show",
      {
        hostId,
        scope: isGlobal ? "global" : "repo",
        ...(!isGlobal ? { repoRoot: scopeKey } : {}),
        ...(!opts.skipCache && !(!isGlobal && globalInFlightAtStart) ? { maxAgeMs: SNAPSHOT_FRESHNESS_TTL_MS } : {}),
      },
      { timeoutMs: REQ_TIMEOUT_MS },
    );
    const hasGlobalInFlightNow = (configInFlightCountByLane.get(globalLaneKey) ?? 0) > 0;
    if (res?.policy && res.policy.source !== "error" && (isGlobal || !hasGlobalInFlightNow)) {
      if ((configInFlightCountByLane.get(laneKey) ?? 0) === 0) {
        rememberScopedPolicy(hostId, scopeKey, res.policy);
      }
    }
    if (seq !== scopedSeq || curHost() !== hostId || curScopeRaw() !== scopeKey) return;
    if (res?.policy) {
      if ((configInFlightCountByLane.get(laneKey) ?? 0) > 0) return;
      set(scopedPolicyAtom, { hostId, scopeKey, policy: res.policy });
      if (!shouldKeepDirty()) syncDraftFromPolicy(res.policy, scopeKey, hostId);
      return;
    }
  } catch {
  } finally {
    if (seq === scopedSeq) set(scopedLoadingAtom, false);
  }
  const snap = readDisplayedSnapshot();
  const fallback = isGlobal
    ? (snap?.globalPolicy ?? snap?.policy)
    : !repoFallbackInvalidatedHosts.has(hostId) && snap?.repoRoot && sameScopePath(snap.repoRoot, scopeKey)
      ? snap.policy
      : undefined;
  if (
    seq === scopedSeq &&
    fallback &&
    curHost() === hostId &&
    curScopeRaw() === scopeKey &&
    (configInFlightCountByLane.get(laneKey) ?? 0) === 0 &&
    !shouldKeepDirty()
  ) {
    syncDraftFromPolicy(fallback, scopeKey, hostId);
  }
}

function clearStaleDeadlineTimer(): void {
  if (staleDeadlineTimer !== null) {
    clearTimeout(staleDeadlineTimer);
    staleDeadlineTimer = null;
  }
}

function scheduleStaleDeadline(snap: V1PanelSnapshot | null, isStale: boolean): void {
  clearStaleDeadlineTimer();
  if (!snap || !isStale) return;
  const sinceMs = Date.parse(snap.lastSuccessAt ?? snap.refreshedAt ?? "");
  const waitMs = Number.isFinite(sinceMs) ? sinceMs + STALE_RED_BANNER_MS - Date.now() + 50 : 0;
  if (waitMs > 0) {
    staleDeadlineTimer = setTimeout(() => {
      staleDeadlineTimer = null;
      set(staleClockTickAtom, read(staleClockTickAtom) + 1);
    }, waitMs);
  }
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
  p
    .replace(/^(?:\/home\/[^/]+|\/Users\/[^/]+)(?=\/|$)/, "~")
    .replace(/^[A-Za-z]:[\\/]Users[\\/][^\\/]+(?=[\\/]|$)/i, "~");

function normalizeScopePath(p: string): string {
  const t = p.replace(/[\\/]+$/, "");
  const isWin = /^[A-Za-z]:[\\/]/.test(t) || t.startsWith("\\\\") || t.startsWith("//");
  return isWin ? t.replace(/\//g, "\\").toLowerCase() : t;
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
  const isRawHidden = Boolean(
    rawScope !== GLOBAL_SCOPE && snap?.hiddenRepoPaths?.some((h) => sameScopePath(h, rawScope)),
  );
  const dirtyForRawScope = Boolean(
    !hostChanged && !isRawHidden && draft.dirty && draft.scope === rawScope && draft.baseline?.hostId === hostId,
  );
  const scopeKey = dirtyForRawScope
    ? rawScope
    : canonicalizeScopeKey(rawScope, snap?.repos ?? [], snap?.hiddenRepoPaths);
  return { scopeKey, dirtyForRawScope };
}

function formatRepoPolicyFilePath(scopeRoot: string, layerRepoPath: string | null | undefined): string {
  if (layerRepoPath?.trim()) return abbreviateHomePath(layerRepoPath);
  const sep = /^[A-Za-z]:[\\/]/.test(scopeRoot) || scopeRoot.startsWith("\\\\") ? "\\" : "/";
  return abbreviateHomePath(`${scopeRoot.replace(/[\\/]+$/, "")}${sep}.owlgate${sep}policy.yaml`);
}

function applySnapshot(
  next: V1PanelSnapshot,
  fromPush = false,
  opts: { readonly stale?: boolean; readonly fromCache?: boolean } = {},
): void {
  const nextHost = next.hostId || "local";
  const hostEntry = next.hosts?.find((h) => h.hostId === nextHost);
  const isStale = opts.stale ?? Boolean(!next.cliMissing && (next.dataStale || hostEntry?.stale));
  const optGlobalPol = configOptimisticPolicyByLane.get(scopedCacheKey(nextHost, GLOBAL_SCOPE));
  const optRepoPol = next.repoRoot ? configOptimisticPolicyByLane.get(scopedCacheKey(nextHost, next.repoRoot)) : undefined;
  let effectiveNext = next;
  if (fromPush && !isStale && !next.cliMissing && !next.dataStale && !next.hostError) {
    const pendingPresence = presenceOptimisticTargetByHost.get(nextHost);
    const pendingPaused = pauseOptimisticTargetByHost.get(nextHost);
    if (pendingPresence !== undefined) presenceRollbackBaselineByHost.set(nextHost, next.presence);
    if (pendingPaused !== undefined) pauseRollbackBaselineByHost.set(nextHost, next.paused);
    if (pendingPresence !== undefined || pendingPaused !== undefined || optGlobalPol || optRepoPol) {
      effectiveNext = {
        ...next,
        ...(pendingPresence !== undefined ? { presence: pendingPresence } : {}),
        ...(pendingPaused !== undefined ? { paused: pendingPaused } : {}),
        ...(optGlobalPol ? { globalPolicy: optGlobalPol } : {}),
        ...(optRepoPol ? { policy: optRepoPol } : {}),
      };
    }
  }
  const isOverlaySnap = Boolean(effectiveNext.overlay || effectiveNext.policyPlaceholder);
  const snapIsValid = !isStale && !effectiveNext.cliMissing && !effectiveNext.dataStale && !effectiveNext.hostError;
  if (!opts.fromCache && !isOverlaySnap && snapIsValid && !optGlobalPol) {
    repoFallbackInvalidatedHosts.delete(nextHost);
  }
  const parsedSnapAtMs = Date.parse(effectiveNext.lastSuccessAt ?? effectiveNext.refreshedAt ?? "");
  const effectiveSnapAtMs = !opts.fromCache
    ? Date.now()
    : Number.isFinite(parsedSnapAtMs)
      ? parsedSnapAtMs
      : Date.now();
  if (snapIsValid) {
    if (effectiveNext.globalPolicy && !optGlobalPol) {
      rememberScopedPolicy(nextHost, GLOBAL_SCOPE, effectiveNext.globalPolicy, effectiveSnapAtMs);
    }
    if (
      !effectiveNext.policyPlaceholder &&
      effectiveNext.repoRoot &&
      effectiveNext.policy &&
      !optGlobalPol &&
      !optRepoPol
    ) {
      const canonicalRepo = canonicalizeScopeKey(effectiveNext.repoRoot, effectiveNext.repos ?? [], effectiveNext.hiddenRepoPaths);
      for (const candidateScope of [effectiveNext.repoRoot, canonicalRepo]) {
        if (!candidateScope || candidateScope === GLOBAL_SCOPE) continue;
        const cKey = scopedCacheKey(nextHost, candidateScope);
        const existingCached = read(scopedPolicyCacheAtom)[cKey];
        if (existingCached) {
          const prevHash = existingCached.policy.hashes?.repo ?? null;
          const nextHash = effectiveNext.policy.hashes?.repo ?? null;
          const prevGHash = existingCached.policy.hashes?.global ?? null;
          const nextGHash = effectiveNext.policy.hashes?.global ?? null;
          if (prevHash !== nextHash || prevGHash !== nextGHash) {
            deleteRecordKey(scopedPolicyCacheAtom, cKey);
          }
        }
      }
    }
  }
  const prevCache = getHostCache(nextHost);
  if (!isOverlaySnap) {
    if (!opts.fromCache && snapIsValid) {
      setHostCache(nextHost, { snapshot: effectiveNext, liveAtMs: Date.now() });
    } else if (!prevCache || prevCache.liveAtMs === null) {
      const persistedLiveAt = opts.fromCache && snapIsValid && Number.isFinite(parsedSnapAtMs) ? parsedSnapAtMs : null;
      setHostCache(nextHost, { snapshot: effectiveNext, liveAtMs: prevCache?.liveAtMs ?? persistedLiveAt });
    }
  }
  if (fromPush && nextHost !== curHost()) return;
  clearDelayedLoadingTimer();
  const prevSnap = readDisplayedSnapshot();
  const hostChanged = !prevSnap || prevSnap.hostId !== nextHost;
  const contextChanged = hostChanged || prevSnap.repoRoot !== effectiveNext.repoRoot;
  if (isOverlaySnap) {
    set(displayOverlaySnapshotAtom, effectiveNext);
  } else {
    set(displayOverlaySnapshotAtom, null);
    set(snapshotAtom, effectiveNext);
  }
  set(staleSnapshotAtom, isStale);
  set(liveSnapshotAtom, !isStale && opts.fromCache !== true && !effectiveNext.policyPlaceholder);
  if (!isStale) set(lastFetchErrorAtom, null);
  scheduleStaleDeadline(effectiveNext, isStale);
  if (Array.isArray(effectiveNext.hosts) && effectiveNext.hosts.length > 0) set(knownHostsAtom, effectiveNext.hosts);
  if (effectiveNext.repoRoot) set(selectedRepoAtom, effectiveNext.repoRoot);
  else if (hostChanged) set(selectedRepoAtom, "");
  set(loadingAtom, false);

  const rawScope = curScopeRaw();
  const { scopeKey: curScope, dirtyForRawScope } = resolveActiveScope(rawScope, effectiveNext, nextHost, hostChanged);
  const scopeRebound = curScope !== rawScope;
  if (scopeRebound) set(settingsScopeAtom, curScope);
  if (configOptimisticPolicyByLane.has(scopedCacheKey(nextHost, curScope))) return;
  const prevScoped = read(scopedPolicyAtom);
  if (contextChanged || scopeRebound) {
    if (!(prevScoped && prevScoped.hostId === nextHost && prevScoped.scopeKey === curScope)) {
      const cachedScopeHit = lookupCachedScopedPolicy(nextHost, curScope, null);
      if (cachedScopeHit) {
        set(scopedPolicyAtom, { hostId: nextHost, scopeKey: curScope, policy: cachedScopeHit.policy });
      } else {
        set(scopedPolicyAtom, null);
      }
    }
    if (!dirtyForRawScope) set(pendingScopeAtom, null);
  }
  const draft = read(draftAtom);
  if (curScope === GLOBAL_SCOPE && effectiveNext.globalPolicy) {
    set(scopedPolicyAtom, { hostId: nextHost, scopeKey: GLOBAL_SCOPE, policy: effectiveNext.globalPolicy });
    set(scopedLoadingAtom, false);
    if (hostChanged || scopeRebound || !(draft.dirty && draft.scope === GLOBAL_SCOPE)) {
      syncDraftFromPolicy(effectiveNext.globalPolicy, GLOBAL_SCOPE, nextHost);
    }
    return;
  }
  const curScoped = read(scopedPolicyAtom);
  const scopedMatchesActive = Boolean(curScoped && curScoped.hostId === nextHost && curScoped.scopeKey === curScope);
  if (scopedMatchesActive) {
    if (!dirtyForRawScope && (hostChanged || scopeRebound || !draft.dirty)) {
      syncDraftFromPolicy(curScoped!.policy, curScope, nextHost);
    }
    return;
  }
  if (effectiveNext.policyPlaceholder) return;
  const repoPolicyMatchesScope =
    curScope === GLOBAL_SCOPE ||
    Boolean(
      !repoFallbackInvalidatedHosts.has(nextHost) &&
        effectiveNext.repoRoot &&
        sameScopePath(effectiveNext.repoRoot, curScope),
    );
  if (
    repoPolicyMatchesScope &&
    !dirtyForRawScope &&
    (contextChanged || scopeRebound || !draft.dirty) &&
    !(isSettingsTabActive() && curScope === GLOBAL_SCOPE && read(scopedLoadingAtom))
  ) {
    syncDraftFromPolicy(effectiveNext.policy, curScope, nextHost);
  }
}

async function loadDiagnostics(): Promise<void> {
  const hostId = curHost();
  const seq = ++diagSeq;
  const prev = read(diagStateAtom);
  set(
    diagStateAtom,
    prev.hostId === hostId ? { ...prev, loading: true } : { hostId, loading: true, count: 0, reportText: "" },
  );
  try {
    const res = await plugin.request<V1DiagnosticsListResponse>("diagnostics.list", { hostId }, { timeoutMs: 10_000 });
    if (seq !== diagSeq || curHost() !== hostId) return;
    if (res && typeof res.reportText === "string") {
      const count = Array.isArray(res.entries) ? res.entries.length : 0;
      cachedDiagByHost.set(hostId, { count, reportText: res.reportText });
      set(diagStateAtom, { hostId, loading: false, count, reportText: res.reportText });
      return;
    }
  } catch {
  }
  if (seq === diagSeq && curHost() === hostId) set(diagStateAtom, { ...read(diagStateAtom), hostId, loading: false });
}

function buildFallbackDiagText(hostId: string, snap: V1PanelSnapshot | null, warnings: readonly string[]): string {
  const notes = [
    ...warnings.map((w) => `[WARN] [models] ${w}`),
    ...(snap?.hostError ? [`[WARN] [host] ${snap.hostError}`] : []),
    ...(snap?.policy?.error ? [`[ERROR] [policy] ${snap.policy.error}`] : []),
  ];
  return [
    "=== OwlGate Diagnostics ===",
    `Generated: ${new Date().toISOString()}`,
    `Active Host: ${hostId} (CLI=${snap?.cliVersion ?? "unknown"})`,
    ...(snap?.localCliPath ? [`CLI Path: ${snap.localCliPath}`] : []),
    ...(snap?.connection ? [`Connection: ${snap.connection}`] : []),
    "",
    `--- Events (${notes.length}) ---`,
    ...(notes.length > 0 ? notes : ["(no events recorded)"]),
    "",
  ].join("\n");
}

async function loadGuidanceStatus(force = false): Promise<void> {
  const hostId = curHost();
  const cached = getGuidanceCache(hostId);
  if (
    !force &&
    cached &&
    Date.now() - cached.fetchedAtMs >= 0 &&
    Date.now() - cached.fetchedAtMs < PANEL_GUIDANCE_TTL_MS
  ) {
    set(guidanceStateAtom, { hostId, loading: false, status: cached.status, error: null });
    return;
  }
  const seq = ++guidanceSeq;
  const prev = read(guidanceStateAtom);
  set(guidanceStateAtom, {
    hostId,
    loading: true,
    status: prev.hostId === hostId ? prev.status : (cached?.status ?? null),
    error: null,
  });
  try {
    const res = await plugin.request<V1GuidanceStatusResponse>(
      "v1.guidance.status",
      { hostId, ...(force ? { force: true } : {}) },
      { timeoutMs: REQ_TIMEOUT_MS },
    );
    if (res?.ok && res.status) {
      setGuidanceCache(hostId, { status: res.status, fetchedAtMs: Date.now() });
    }
    if (seq !== guidanceSeq || curHost() !== hostId) return;
    set(
      guidanceStateAtom,
      res?.ok && res.status
        ? { hostId, loading: false, status: res.status, error: null }
        : { hostId, loading: false, status: null, error: res?.error ?? "读取 Agent 自动提醒状态失败" },
    );
  } catch (err) {
    if (seq !== guidanceSeq || curHost() !== hostId) return;
    set(guidanceStateAtom, { hostId, loading: false, status: null, error: errMsg(err, "读取 Agent 自动提醒状态失败") });
  }
}

async function loadModels(force = false): Promise<void> {
  const hostId = curHost();
  const seq = ++modelsSeq;
  const prev = read(modelsStateAtom);
  set(modelsStateAtom, {
    hostId,
    loading: true,
    fetchedAt: prev.hostId === hostId ? prev.fetchedAt : null,
    warnings: prev.hostId === hostId ? prev.warnings : [],
    error: null,
  });
  try {
    const res = await plugin.request<V1ModelsListResponse>(
      "v1.models.list",
      { hostId, force },
      { timeoutMs: REQ_TIMEOUT_MS },
    );
    if (seq !== modelsSeq || curHost() !== hostId) return;
    const list = Array.isArray(res?.models) ? res.models : [];
    const warnings = parseCatalogWarnings(res);
    const fetchedAt = Date.now();
    const error = warnings.length > 0 ? warnings.join("; ") : null;
    setModelsCache(hostId, { models: list, fetchedAt, warnings, error });
    set(modelsAtom, list);
    set(modelsStateAtom, { hostId, loading: false, fetchedAt, warnings, error });
  } catch (err) {
    if (seq !== modelsSeq || curHost() !== hostId) return;
    const msg = errMsg(err, "读取模型列表失败");
    set(modelsStateAtom, { hostId, loading: false, fetchedAt: Date.now(), warnings: [msg], error: msg });
  }
}

function hydrateSettingsSubTab(subTab: SettingsTab, hostId: string, forceModels: boolean): void {
  if (subTab === "review") {
    if (forceModels || needsModelRefresh(hostId)) void loadModels(false);
  } else {
    void loadDiagnostics();
    void loadGuidanceStatus();
  }
}

function hydrateSettingsAfterLiveSnap(hostId: string, liveSnap: V1PanelSnapshot | null): void {
  if (!isSettingsTabActive()) return;
  const curScope = curScopeRaw();
  if (
    liveSnap &&
    !liveSnap.cliMissing &&
    !liveSnap.dataStale &&
    !(curScope === GLOBAL_SCOPE && liveSnap.globalPolicy)
  ) {
    const curDraft = read(draftAtom);
    const curScoped = read(scopedPolicyAtom);
    const preserveSilent = Boolean(
      (curDraft.dirty && curDraft.scope === curScope) ||
        (curScoped && curScoped.hostId === hostId && curScoped.scopeKey === curScope),
    );
    void loadScopedPolicy(curScope, { preserveDirty: true, ...(preserveSilent ? { silent: true } : {}) });
  }
  hydrateSettingsSubTab(normalizeSettingsTab(read(settingsTabAtom)), hostId, false);
}

async function refreshSnapshot(
  repoOverride?: string | null,
  force = false,
  opts: { readonly silent?: boolean; readonly markStaleOnError?: boolean; readonly maxAgeMs?: number } = {},
): Promise<V1PanelSnapshot | null> {
  clearAutoFollowRefreshTimer();
  const hostId = curHost();
  const seq = ++snapshotSeq;
  set(refreshingAtom, true);
  const existing = readDisplayedSnapshot();
  if (!opts.silent && (!existing || (existing.hostId && existing.hostId !== hostId))) {
    scheduleDelayedLoading(seq, hostId);
  }
  try {
    const repoRoot = repoOverride !== undefined ? repoOverride : read(selectedRepoAtom) || null;
    const snap = await plugin.request<V1PanelSnapshot>(
      "v1.snapshot",
      {
        hostId,
        ...(repoRoot ? { repoRoot } : {}),
        ...(force ? { force: true } : {}),
        ...(!force && typeof opts.maxAgeMs === "number" && opts.maxAgeMs > 0 ? { maxAgeMs: opts.maxAgeMs } : {}),
      },
      { timeoutMs: REQ_TIMEOUT_MS },
    );
    if (seq !== snapshotSeq || curHost() !== hostId) return null;
    if (snap) {
      applySnapshot(snap, false);
      if (repoRoot && snap.repoRoot !== repoRoot) set(selectedRepoAtom, repoRoot);
    }
    if (force && isSettingsTabActive()) {
      const curScope = curScopeRaw();
      if (!(curScope === GLOBAL_SCOPE && snap?.globalPolicy)) {
        await loadScopedPolicy(curScope, { preserveDirty: true, skipCache: true });
      }
    }
    return snap ?? null;
  } catch (err) {
    if (seq !== snapshotSeq || curHost() !== hostId) return null;
    const msg = errMsg(err, "加载 OwlGate 状态失败");
    const cur = readDisplayedSnapshot();
    if (cur && (!cur.hostId || cur.hostId === hostId)) {
      if (!opts.silent || opts.markStaleOnError) {
        set(staleSnapshotAtom, true);
        set(liveSnapshotAtom, false);
        set(lastFetchErrorAtom, msg);
        scheduleStaleDeadline(cur, true);
      }
    } else if (!opts.silent || opts.markStaleOnError) {
      set(noticeAtom, { tone: "danger", text: msg });
    }
    return null;
  } finally {
    if (seq === snapshotSeq) {
      clearDelayedLoadingTimer();
      set(loadingAtom, false);
      set(refreshingAtom, false);
    }
  }
}

function runPostHostSwitchSync(
  target: string,
  switchSeq: number,
  repoRoot: string | null,
  silent: boolean,
): Promise<void> {
  return (async () => {
    if (switchSeq !== hostSwitchSeq || curHost() !== target) return;
    const liveSnap = await refreshSnapshot(repoRoot, false, {
      maxAgeMs: SNAPSHOT_FRESHNESS_TTL_MS,
      ...(silent ? { silent: true, markStaleOnError: true } : {}),
    });
    if (switchSeq !== hostSwitchSeq || curHost() !== target) return;
    if (isSettingsTabActive()) {
      const curScope = curScopeRaw();
      const liveReady = Boolean(liveSnap && !liveSnap.cliMissing && !liveSnap.dataStale);
      if (curScope === GLOBAL_SCOPE) {
        if (liveReady && !liveSnap?.globalPolicy) {
          const hit = lookupCachedScopedPolicy(target, GLOBAL_SCOPE, liveSnap);
          if (!hit || Date.now() - hit.fetchedAtMs >= SNAPSHOT_FRESHNESS_TTL_MS) {
            void loadScopedPolicy(GLOBAL_SCOPE, { silent: Boolean(hit), preserveDirty: true });
          } else {
            set(scopedLoadingAtom, false);
          }
        } else if (!liveReady) {
          set(scopedLoadingAtom, false);
        }
      } else if (liveReady) {
        const hit = lookupCachedScopedPolicy(target, curScope, liveSnap);
        const curScoped = read(scopedPolicyAtom);
        const hasLoadedScoped = Boolean(curScoped && curScoped.hostId === target && curScoped.scopeKey === curScope);
        if (!hit || Date.now() - hit.fetchedAtMs >= SNAPSHOT_FRESHNESS_TTL_MS) {
          void loadScopedPolicy(curScope, { silent: Boolean(hit || hasLoadedScoped), preserveDirty: true });
        } else {
          set(scopedPolicyAtom, { hostId: target, scopeKey: curScope, policy: hit.policy });
          set(scopedLoadingAtom, false);
          const d = read(draftAtom);
          if (!(d.dirty && d.scope === curScope)) syncDraftFromPolicy(hit.policy, curScope, target);
        }
      } else {
        set(scopedLoadingAtom, false);
      }
      hydrateSettingsSubTab(normalizeSettingsTab(read(settingsTabAtom)), target, false);
    } else if (read(scopedLoadingAtom)) {
      set(scopedLoadingAtom, false);
    }
  })();
}

function scheduleAutoFollowRefresh(
  target: string,
  switchSeq: number,
  repoRoot: string | null,
  silent: boolean,
): void {
  clearAutoFollowRefreshTimer();
  pendingAutoFollowRefresh = { hostId: target, switchSeq, repoRoot, silent, awaitingCache: false };
  autoFollowRefreshTimer = setTimeout(() => {
    autoFollowRefreshTimer = null;
    const pending = pendingAutoFollowRefresh;
    pendingAutoFollowRefresh = null;
    if (!pending) return;
    void runPostHostSwitchSync(pending.hostId, pending.switchSeq, pending.repoRoot, pending.silent);
  }, AUTO_FOLLOW_DEBOUNCE_MS);
}

function applyPassiveWorktree(wsHost: V1WorkspaceHostResponse | null | undefined): void {
  if (!wsHost?.hostId || wsHost.unresolved) return;
  const wtPath = wsHost.worktreePath ?? wsHost.repoRoot ?? null;
  if (!wtPath) return;
  const curSnap = readDisplayedSnapshot();
  const hintSnap =
    curSnap?.hostId === wsHost.hostId ? curSnap : (getHostCache(wsHost.hostId)?.snapshot ?? null);
  set(activeWorktreeAtom, {
    hostId: wsHost.hostId,
    path: wtPath,
    repoRoot: wsHost.repoRoot ?? null,
    displayName: resolveWorktreeDisplayName(wtPath, wsHost.displayName, hintSnap),
    branch: wsHost.branch ?? null,
  });
}

async function switchHost(
  nextHost: string,
  opts: {
    readonly manual?: boolean;
    readonly auto?: boolean;
    readonly repoRoot?: string | null;
    readonly worktreePath?: string | null;
    readonly displayName?: string | null;
    readonly branch?: string | null;
    readonly expectedLookupSeq?: number;
  } = {},
): Promise<void> {
  if (opts.expectedLookupSeq !== undefined && opts.expectedLookupSeq !== workspaceLookupSeq) {
    return;
  }
  workspaceLookupSeq += 1;
  const target = nextHost.trim() || "local";
  const wtPath = opts.worktreePath ?? opts.repoRoot ?? null;
  const activeHost = curHost();
  const curSnap = readDisplayedSnapshot();

  if (opts.auto && target !== activeHost && read(draftAtom).dirty) {
    set(noticeAtom, {
      tone: "warning",
      text: "当前设置页有未保存修改，已暂停自动切换主机；请先保存或撤销",
    });
    return;
  }

  hostSwitchAppliedSeq += 1;

  const prevPendingRefresh = pendingAutoFollowRefresh;
  clearAutoFollowRefreshTimer();

  if (opts.auto) {
    if (wtPath) {
      const hintSnap = curSnap?.hostId === target ? curSnap : (getHostCache(target)?.snapshot ?? null);
      set(activeWorktreeAtom, {
        hostId: target,
        path: wtPath,
        repoRoot: opts.repoRoot ?? null,
        displayName: resolveWorktreeDisplayName(wtPath, opts.displayName, hintSnap),
        branch: opts.branch ?? null,
      });
    } else {
      set(activeWorktreeAtom, null);
    }
  }

  if (target === activeHost && curSnap?.hostId === target) {
    const hasPendingRefresh = Boolean(
      prevPendingRefresh && prevPendingRefresh.hostId === target && prevPendingRefresh.switchSeq === hostSwitchSeq,
    );
    const nextPendingRepoRoot = opts.repoRoot ?? prevPendingRefresh?.repoRoot ?? null;
    let handledPendingRefresh = false;
    const preservePendingRefresh = (repoRootForSync: string | null): void => {
      if (!prevPendingRefresh) return;
      if (opts.manual) {
        void runPostHostSwitchSync(target, prevPendingRefresh.switchSeq, repoRootForSync, prevPendingRefresh.silent);
      } else if (prevPendingRefresh.awaitingCache) {
        pendingAutoFollowRefresh = {
          hostId: target,
          switchSeq: prevPendingRefresh.switchSeq,
          repoRoot: repoRootForSync,
          silent: prevPendingRefresh.silent,
          awaitingCache: true,
        };
      } else {
        scheduleAutoFollowRefresh(target, prevPendingRefresh.switchSeq, repoRootForSync, prevPendingRefresh.silent);
      }
    };

    if (opts.auto && opts.repoRoot) {
      set(selectedRepoAtom, opts.repoRoot);
      const inSettingsNow = isSettingsTabActive();
      const curScope = curScopeRaw();
      if (inSettingsNow && curScope !== GLOBAL_SCOPE && !read(draftAtom).dirty) {
        const normRepo = normalizeScopePath(opts.repoRoot);
        const isHiddenTarget = Boolean(curSnap.hiddenRepoPaths?.some((h) => sameScopePath(h, opts.repoRoot!)));
        const aliasedRepo = curSnap.repos?.find((r) => r.aliasPaths?.some((a) => sameScopePath(a, opts.repoRoot!)));
        if (isHiddenTarget) {
          set(pendingScopeAtom, null);
          set(settingsScopeAtom, GLOBAL_SCOPE);
          if (curSnap.globalPolicy) {
            set(scopedPolicyAtom, { hostId: target, scopeKey: GLOBAL_SCOPE, policy: curSnap.globalPolicy });
            set(scopedLoadingAtom, false);
            syncDraftFromPolicy(curSnap.globalPolicy, GLOBAL_SCOPE, target);
          } else {
            set(scopedPolicyAtom, null);
            set(scopedLoadingAtom, true);
            if (!hasPendingRefresh) void loadScopedPolicy(GLOBAL_SCOPE);
            else ++scopedSeq;
          }
        } else if (aliasedRepo) {
          const sameProject =
            sameScopePath(curScope, aliasedRepo.path) ||
            Boolean(aliasedRepo.aliasPaths?.some((a) => sameScopePath(a, curScope)));
          const curScoped = read(scopedPolicyAtom);
          const scopedLoadedForProject = Boolean(
            sameProject &&
              !read(scopedLoadingAtom) &&
              curScoped &&
              curScoped.hostId === target &&
              sameScopePath(curScoped.scopeKey, aliasedRepo.path),
          );
          if (hasPendingRefresh && prevPendingRefresh) {
            if (!scopedLoadedForProject) {
              set(pendingScopeAtom, null);
              set(settingsScopeAtom, opts.repoRoot);
              set(scopedPolicyAtom, null);
              set(scopedLoadingAtom, true);
              ++scopedSeq;
            }
            preservePendingRefresh(opts.repoRoot);
            handledPendingRefresh = true;
          } else if (!scopedLoadedForProject) {
            set(pendingScopeAtom, null);
            set(settingsScopeAtom, opts.repoRoot);
            set(scopedPolicyAtom, null);
            set(scopedLoadingAtom, true);
            const reqScopedSeq = ++scopedSeq;
            void refreshSnapshot(opts.repoRoot, false).then((liveSnap) => {
              if (curHost() !== target || reqScopedSeq !== scopedSeq) return;
              const resolvedScope = curScopeRaw();
              const liveReady = Boolean(liveSnap && !liveSnap.cliMissing && !liveSnap.dataStale);
              if (liveReady && isSettingsTabActive()) {
                if (resolvedScope === GLOBAL_SCOPE) {
                  if (!liveSnap?.globalPolicy) void loadScopedPolicy(GLOBAL_SCOPE);
                  else set(scopedLoadingAtom, false);
                } else {
                  void loadScopedPolicy(resolvedScope);
                }
              } else {
                set(scopedLoadingAtom, false);
              }
            });
          } else {
            void refreshSnapshot(opts.repoRoot, false);
          }
        } else if (normalizeScopePath(curScope) !== normRepo) {
          set(pendingScopeAtom, null);
          set(settingsScopeAtom, opts.repoRoot);
          const cachedTargetHit = lookupCachedScopedPolicy(target, opts.repoRoot, curSnap);
          if (cachedTargetHit) {
            set(scopedPolicyAtom, { hostId: target, scopeKey: opts.repoRoot, policy: cachedTargetHit.policy });
            set(scopedLoadingAtom, false);
            syncDraftFromPolicy(cachedTargetHit.policy, opts.repoRoot, target);
            if (hasPendingRefresh && prevPendingRefresh) {
              ++scopedSeq;
              preservePendingRefresh(opts.repoRoot);
              handledPendingRefresh = true;
            } else if (Date.now() - cachedTargetHit.fetchedAtMs >= SNAPSHOT_FRESHNESS_TTL_MS) {
              void loadScopedPolicy(opts.repoRoot, { silent: true, preserveDirty: true });
            }
          } else {
            set(scopedPolicyAtom, null);
            set(scopedLoadingAtom, true);
            if (hasPendingRefresh && prevPendingRefresh) {
              ++scopedSeq;
              preservePendingRefresh(opts.repoRoot);
              handledPendingRefresh = true;
            } else {
              void loadScopedPolicy(opts.repoRoot);
            }
          }
        }
      }
    }

    if (hasPendingRefresh && prevPendingRefresh && !handledPendingRefresh) {
      preservePendingRefresh(nextPendingRepoRoot);
    }
    return;
  }

  const switchSeq = ++hostSwitchSeq;
  const seq = ++snapshotSeq;
  const inSettings = isSettingsTabActive();
  const sTab = normalizeSettingsTab(read(settingsTabAtom));
  const prevScope = curScopeRaw();
  const syncAutoRepoScope = Boolean(
    opts.auto && inSettings && prevScope !== GLOBAL_SCOPE && !read(draftAtom).dirty && opts.repoRoot,
  );
  const nextScope = syncAutoRepoScope && opts.repoRoot ? opts.repoRoot : GLOBAL_SCOPE;

  set(selectedHostAtom, target);
  set(displayOverlaySnapshotAtom, null);
  set(selectedRepoAtom, opts.repoRoot ?? "");
  syncWorkerActiveHost(target, opts.repoRoot);
  set(settingsScopeAtom, nextScope);
  set(pendingScopeAtom, null);
  set(scopedLoadingAtom, syncAutoRepoScope);
  set(scopedPolicyAtom, null);
  set(noticeAtom, null);
  set(conflictRetryAtom, null);
  set(lastFetchErrorAtom, null);
  set(draftAtom, { ...read(draftAtom), dirty: false, baseline: null });
  set(pickerAtom, CLOSED_PICKER);

  const cModels = getModelsCache(target);
  set(modelsAtom, cModels?.models ?? []);
  set(
    modelsStateAtom,
    cModels
      ? { hostId: target, loading: false, fetchedAt: cModels.fetchedAt, warnings: cModels.warnings, error: cModels.error }
      : { hostId: null, loading: false, fetchedAt: null, warnings: [], error: null },
  );
  const cDiag = cachedDiagByHost.get(target);
  set(
    diagStateAtom,
    cDiag ? { hostId: target, loading: false, ...cDiag } : { hostId: target, loading: false, count: 0, reportText: "" },
  );
  const cGuidance = getGuidanceCache(target);
  set(
    guidanceStateAtom,
    cGuidance
      ? { hostId: target, loading: false, status: cGuidance.status, error: null }
      : { hostId: target, loading: false, status: null, error: null },
  );

  const panelCachedEntry = getHostCache(target);
  const repoPolicyMustMatch = Boolean(inSettings && nextScope !== GLOBAL_SCOPE && opts.repoRoot);
  const panelCacheFresh = Boolean(
    panelCachedEntry &&
      panelCachedEntry.liveAtMs !== null &&
      Date.now() - panelCachedEntry.liveAtMs >= 0 &&
      Date.now() - panelCachedEntry.liveAtMs < SNAPSHOT_FRESHNESS_TTL_MS &&
      !panelCachedEntry.snapshot.dataStale &&
      !panelCachedEntry.snapshot.cliMissing &&
      !panelCachedEntry.snapshot.hostError &&
      (!repoPolicyMustMatch ||
        panelCachedEntry.snapshot.repoRoot === opts.repoRoot ||
        Boolean(lookupCachedScopedPolicy(target, nextScope, null))),
  );
  if (panelCacheFresh && panelCachedEntry) {
    const displayedFresh = overlayHostCacheForRepo(target, panelCachedEntry.snapshot, opts.repoRoot);
    applySnapshot(displayedFresh, false, { stale: false, fromCache: true });
    if (opts.repoRoot) set(selectedRepoAtom, opts.repoRoot);
    set(loadingAtom, false);
    set(refreshingAtom, false);
    if (inSettings) {
      hydrateScopeFromCache(target, curScopeRaw(), displayedFresh, { preserveDirty: false });
      hydrateSettingsSubTab(sTab, target, false);
    }
    return;
  }

  const warmNonStalePanelSnap =
    panelCachedEntry &&
    panelCachedEntry.liveAtMs !== null &&
    !panelCachedEntry.snapshot.dataStale &&
    !panelCachedEntry.snapshot.cliMissing &&
    !panelCachedEntry.snapshot.hostError
      ? panelCachedEntry.snapshot
      : null;

  if (warmNonStalePanelSnap) {
    const displayedWarm = overlayHostCacheForRepo(target, warmNonStalePanelSnap, opts.repoRoot);
    applySnapshot(displayedWarm, false, { stale: false, fromCache: true });
    if (opts.repoRoot) set(selectedRepoAtom, opts.repoRoot);
    set(loadingAtom, false);
    set(refreshingAtom, true);
    if (inSettings) hydrateScopeFromCache(target, curScopeRaw(), displayedWarm, { deferLoad: true });
  } else {
    set(staleSnapshotAtom, true);
    set(liveSnapshotAtom, false);
    set(refreshingAtom, true);
  }
  let effectiveSilentSync = Boolean(warmNonStalePanelSnap);
  if (opts.auto) {
    pendingAutoFollowRefresh = {
      hostId: target,
      switchSeq,
      repoRoot: opts.repoRoot ?? null,
      silent: effectiveSilentSync,
      awaitingCache: true,
    };
  }
  const wantCachedModels = inSettings && sTab === "review" && !cModels;
  const cachedReq = { hostId: target, ...(opts.repoRoot ? { repoRoot: opts.repoRoot } : {}), cachedOnly: true };
  let cached: V1PanelSnapshot | null = warmNonStalePanelSnap;
  let cachedModelsRes: V1ModelsListResponse | null = null;
  try {
    if (!warmNonStalePanelSnap && wantCachedModels) {
      [cached, cachedModelsRes] = await Promise.all([
        plugin.request<V1PanelSnapshot | null>("v1.snapshot", cachedReq, { timeoutMs: 3_000 }).catch(() => null),
        plugin
          .request<V1ModelsListResponse | null>("v1.models.list", { hostId: target, cachedOnly: true }, { timeoutMs: 3_000 })
          .catch(() => null),
      ]);
    } else if (!warmNonStalePanelSnap) {
      cached = await plugin.request<V1PanelSnapshot | null>("v1.snapshot", cachedReq, { timeoutMs: 3_000 });
    } else if (wantCachedModels) {
      cachedModelsRes = await plugin
        .request<V1ModelsListResponse | null>("v1.models.list", { hostId: target, cachedOnly: true }, { timeoutMs: 3_000 })
        .catch(() => null);
    }
  } catch {
    if (!warmNonStalePanelSnap) cached = null;
  }
  if (switchSeq !== hostSwitchSeq || seq !== snapshotSeq || curHost() !== target) return;
  if (cachedModelsRes?.cached && Array.isArray(cachedModelsRes.models)) {
    const warnings = parseCatalogWarnings(cachedModelsRes);
    const error = warnings.length > 0 ? warnings.join("; ") : null;
    setModelsCache(target, { models: cachedModelsRes.models, fetchedAt: null, warnings, error });
    set(modelsAtom, cachedModelsRes.models);
    set(modelsStateAtom, { hostId: target, loading: false, fetchedAt: null, warnings, error });
  }
  if (!warmNonStalePanelSnap) {
    if (cached && (!cached.hostId || cached.hostId === target)) {
      const cachedValid = !cached.cliMissing && !cached.dataStale && !cached.hostError;
      applySnapshot(cached, false, { stale: !cachedValid, fromCache: true });
      if (opts.repoRoot) set(selectedRepoAtom, opts.repoRoot);
      set(loadingAtom, false);
      const cachedAtMs = Date.parse(cached.lastSuccessAt ?? cached.refreshedAt ?? "");
      const persistedFresh =
        cachedValid &&
        !cached.overlay &&
        !cached.policyPlaceholder &&
        Number.isFinite(cachedAtMs) &&
        Date.now() - cachedAtMs >= 0 &&
        Date.now() - cachedAtMs < SNAPSHOT_FRESHNESS_TTL_MS &&
        (!repoPolicyMustMatch ||
          cached.repoRoot === opts.repoRoot ||
          Boolean(lookupCachedScopedPolicy(target, nextScope, null)));
      if (persistedFresh) {
        set(refreshingAtom, false);
        clearAutoFollowRefreshTimer();
        if (inSettings) {
          hydrateScopeFromCache(target, curScopeRaw(), cached, { preserveDirty: false });
          hydrateSettingsSubTab(sTab, target, false);
        }
        return;
      }
      if (cachedValid) {
        effectiveSilentSync = true;
        if (inSettings) hydrateScopeFromCache(target, curScopeRaw(), cached, { deferLoad: true });
      }
    } else {
      set(displayOverlaySnapshotAtom, null);
      set(snapshotAtom, null);
      scheduleDelayedLoading(seq, target);
    }
  }
  if (inSettings && sTab === "system") {
    if (!cDiag) void loadDiagnostics();
    void loadGuidanceStatus();
  }
  if (opts.auto) {
    const effectivePending =
      pendingAutoFollowRefresh &&
      pendingAutoFollowRefresh.hostId === target &&
      pendingAutoFollowRefresh.switchSeq === switchSeq
        ? pendingAutoFollowRefresh
        : null;
    const finalRepoRoot = effectivePending ? effectivePending.repoRoot : (opts.repoRoot ?? null);
    scheduleAutoFollowRefresh(target, switchSeq, finalRepoRoot, effectiveSilentSync);
    return;
  }
  await runPostHostSwitchSync(target, switchSeq, opts.repoRoot ?? null, effectiveSilentSync);
}

async function handleJump(target: {
  readonly sessionId: string | null;
  readonly terminalHandle: string | null;
  readonly worktreePath: string;
  readonly agent: string | null;
  readonly startedAt: string;
  readonly running: boolean;
}): Promise<void> {
  set(noticeAtom, null);
  try {
    const res = await plugin.request<V1JumpResult>("v1.jump", {
      sessionId: target.sessionId,
      terminalHandle: target.terminalHandle,
      worktreePath: target.worktreePath,
      agent: target.agent,
      startedAt: target.startedAt,
      running: target.running,
      hostId: curHost(),
    });
    if (res?.message) {
      set(noticeAtom, { tone: !res.ok ? (res.mode === "error" ? "danger" : "warning") : "neutral", text: res.message });
    }
  } catch (err) {
    set(noticeAtom, { tone: "danger", text: errMsg(err, "跳转会话失败") });
  }
}

async function runHostAction(
  key: string,
  method: string,
  payload: Record<string, unknown>,
  fallbackOk: string,
  timeoutMs = REQ_TIMEOUT_MS,
): Promise<boolean> {
  const actionHost = curHost();
  set(pendingActionAtom, key);
  set(noticeAtom, null);
  try {
    const res = await plugin.request<V1ActionResult>(method, { hostId: actionHost, ...payload }, { timeoutMs });
    if (curHost() !== actionHost) {
      if (res?.snapshot) applySnapshot(res.snapshot, true);
      return Boolean(res?.ok);
    }
    if (res?.snapshot) applySnapshot(res.snapshot, false);
    if (res?.ok) {
      set(noticeAtom, { tone: "success", text: res.message ?? fallbackOk });
      return true;
    }
    set(noticeAtom, { tone: "danger", text: res?.error ?? res?.message ?? "操作失败" });
    return false;
  } catch (err) {
    if (curHost() === actionHost) set(noticeAtom, { tone: "danger", text: errMsg(err, "操作失败") });
    return false;
  } finally {
    if (read(pendingActionAtom) === key) set(pendingActionAtom, null);
  }
}

function parsePositiveInt(raw: string): number | null {
  const t = raw.trim();
  if (!/^\d+$/.test(t)) return null;
  const n = Number.parseInt(t, 10);
  return Number.isSafeInteger(n) && n >= 1 ? n : null;
}

const sameCandidates = (a: readonly CandidateDraft[], b: readonly PolicyCandidateView[]): boolean =>
  a.length === b.length &&
  a.every((c, i) => {
    const o = b[i]!;
    return (
      c.agent.trim() === o.agent &&
      c.model.trim() === o.model &&
      c.effort === (o.effort ?? "high") &&
      (c.enabled !== false) === (o.enabled !== false)
    );
  });

function validateConfigDraft(
  baseline: PolicySummaryView | null,
):
  | { readonly ok: true; readonly patch: PolicySavePatch; readonly hasChanges: boolean }
  | { readonly ok: false; readonly reason: string } {
  const d = read(draftAtom);
  if (d.reviewer.some((c) => !c.agent.trim() || !c.model.trim())) return { ok: false, reason: "每个 Reviewer 候选都需要选择模型" };
  if (d.oracle.some((c) => !c.agent.trim() || !c.model.trim())) return { ok: false, reason: "每个 Oracle 候选都需要选择模型" };
  const arbitrateAfter = parsePositiveInt(d.arbitrateAfter);
  const maxRounds = parsePositiveInt(d.maxRounds);
  const rotateRounds = parsePositiveInt(d.rotateRounds);
  const rotateTokens = parsePositiveInt(d.rotateTokens);
  if (arbitrateAfter === null || maxRounds === null || rotateRounds === null || rotateTokens === null) {
    return { ok: false, reason: "轮数和 Token 阈值必须是正整数" };
  }
  if (maxRounds < arbitrateAfter) return { ok: false, reason: "轮数上限不能小于自动仲裁轮数" };

  const baseRevFam = normalizeFamilyMode(
    baseline?.crossFamily?.reviewer ?? baseline?.review?.reviewer_family ?? baseline?.reviewerFamily,
  );
  const baseOraFam = normalizeFamilyMode(baseline?.crossFamily?.oracle ?? "prefer_cross");
  const mapCands = (list: readonly CandidateDraft[]): CandidateDraft[] =>
    list.map((c) => ({
      agent: c.agent.trim(),
      model: c.model.trim(),
      effort: c.effort,
      ...(c.enabled === false ? { enabled: false } : {}),
    }));
  const rolesPatch: { oracle?: readonly CandidateDraft[]; reviewer?: readonly CandidateDraft[] } = {};
  if (!baseline || !sameCandidates(d.oracle, baseline.oracleCandidates)) rolesPatch.oracle = mapCands(d.oracle);
  if (!baseline || !sameCandidates(d.reviewer, baseline.reviewerCandidates)) rolesPatch.reviewer = mapCands(d.reviewer);
  const cfPatch: { reviewer?: ReviewerFamilyMode; oracle?: ReviewerFamilyMode } = {};
  if (!baseline || d.reviewerFamily !== baseRevFam) cfPatch.reviewer = d.reviewerFamily;
  if (!baseline || d.oracleFamily !== baseOraFam) cfPatch.oracle = d.oracleFamily;
  const revPatch: Record<string, number> = {};
  for (const [k, nextVal, prevVal] of [
    ["arbitrate_after", arbitrateAfter, baseline?.review?.arbitrate_after],
    ["max_rounds", maxRounds, baseline?.review?.max_rounds],
    ["rotate_after_rounds", rotateRounds, baseline?.review?.rotate_after_rounds],
    ["rotate_after_tokens", rotateTokens, baseline?.review?.rotate_after_tokens],
  ] as const) {
    if (!baseline || nextVal !== prevVal) revPatch[k] = nextVal;
  }
  const patch: PolicySavePatch = {
    ...(!baseline || d.enforce !== baseline.enforce ? { enforce: d.enforce } : {}),
    ...(Object.keys(rolesPatch).length > 0 ? { roles: rolesPatch } : {}),
    ...(Object.keys(cfPatch).length > 0 ? { cross_family: cfPatch } : {}),
    ...(Object.keys(revPatch).length > 0 ? { review: revPatch } : {}),
  };
  return { ok: true, patch, hasChanges: Object.keys(patch).length > 0 };
}

function filterModels(catalog: readonly ModelOptionView[], agent: string, query: string): readonly ModelOptionView[] {
  const q = query.trim().toLowerCase();
  if (!q) return sortModels(catalog.filter((m) => m.agent === agent));
  return sortModels(
    catalog.filter((m) =>
      [m.agent, agentLabel(m.agent), m.model, m.family, modelDisplayName(m)].some((s) => s.toLowerCase().includes(q)),
    ),
  );
}

function buildManualUpgradeCmd(isLocal: boolean, platform: string | null, version: string): string {
  const npmUpgradeCmd = `npm install -g owlgate@${version}`;
  if (isLocal) return npmUpgradeCmd;
  if (platform === "win32") {
    return [
      `${npmUpgradeCmd}; if ($LASTEXITCODE -eq 0) { $p = (npm prefix -g);`,
      "if ($LASTEXITCODE -eq 0 -and $p) { $g = Join-Path $p 'owlgate.cmd';",
      "$n = (Get-Command node -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1).Source;",
      "$nd = if ($n) { Split-Path -Parent $n } elseif (Test-Path -LiteralPath (Join-Path $p 'node.exe')) { $p } else { '' };",
      "if ((Test-Path -LiteralPath $g -PathType Leaf) -and $nd) { & $g version *> $null;",
      'if ($LASTEXITCODE -eq 0) { $s = "$env:LOCALAPPDATA\\owlgate\\owlgate.cmd";',
      "$i = Get-Item -LiteralPath $s -Force -ErrorAction SilentlyContinue;",
      "$owned = ($null -eq $i) -or ((-not $i.PSIsContainer) -and -not ($i.Attributes -band [IO.FileAttributes]::ReparsePoint)",
      "-and (@(Get-Content -LiteralPath $s) | Where-Object { $_ -eq 'rem owlgate-plugin-shim' -or $_ -like '*\\owlgate\\bin\\owlgate.mjs*' }));",
      'if ($owned) { New-Item -ItemType Directory -Force -Path "$env:LOCALAPPDATA\\owlgate" *> $null;',
      '$t = "$env:LOCALAPPDATA\\owlgate\\owlgate.new.cmd";',
      "[IO.File]::WriteAllLines($t, [string[]]@('@echo off', 'rem owlgate-plugin-shim', 'setlocal', 'set \"NODE_USE_ENV_PROXY=1\"',",
      '"set `"PATH=$nd;%PATH%`"", "call `"$g`" %*"), (New-Object Text.UTF8Encoding $false)); $ok = $false;',
      'if ($?) { $sp = $env:PATH; try { $env:PATH = "$env:LOCALAPPDATA\\owlgate;$env:SystemRoot\\System32";',
      "& $t version *> $null; $ok = ($LASTEXITCODE -eq 0) } finally { $env:PATH = $sp } };",
      'if ($ok) { Move-Item -Force -LiteralPath $t -Destination $s; if ($?) { Remove-Item -Force -ErrorAction SilentlyContinue "$env:LOCALAPPDATA\\owlgate\\bin\\owlgate.bundle.mjs" } }',
      "else { Remove-Item -Force -ErrorAction SilentlyContinue $t } }",
      'elseif (Test-Path -LiteralPath $s -PathType Leaf) { $sp = $env:PATH; try { $env:PATH = "$env:LOCALAPPDATA\\owlgate;$env:SystemRoot\\System32";',
      "& $s version *> $null; $ok = ($LASTEXITCODE -eq 0) } finally { $env:PATH = $sp };",
      'if ($ok) { Remove-Item -Force -ErrorAction SilentlyContinue "$env:LOCALAPPDATA\\owlgate\\bin\\owlgate.bundle.mjs" } } } } } }',
    ].join(" ");
  }
  return [
    `${npmUpgradeCmd} && { _g="$(npm prefix -g)/bin/owlgate"; _s="$HOME/.local/bin/owlgate";`,
    '[ -x "$_g" ] && "$_g" version >/dev/null 2>&1 && {',
    'if [ ! -e "$_s" ] && [ ! -L "$_s" ]; then mkdir -p "$HOME/.local/bin" && ln -sf "$_g" "$_s";',
    `elif [ -f "$_s" ] && [ ! -L "$_s" ] && (grep -Fq '# owlgate-plugin-shim' "$_s" 2>/dev/null || grep -Fq '/share/owlgate/bin/owlgate.mjs' "$_s" 2>/dev/null); then ln -sf "$_g" "$_s"; fi; }`,
    '&& PATH="$HOME/.local/bin:$PATH" owlgate version >/dev/null 2>&1 && rm -f ~/.local/share/owlgate/bin/owlgate.bundle.mjs; }',
  ].join(" ");
}

async function syncFollowWorkspaceNow(): Promise<void> {
  if (!read(followWorkspaceAtom)) return;
  const lookupSeq = ++workspaceLookupSeq;
  try {
    const wsHost = await plugin.request<V1WorkspaceHostResponse | null>("v1.workspaceHost", {}, { timeoutMs: 5_000 });
    if (lookupSeq !== workspaceLookupSeq || !read(followWorkspaceAtom)) return;
    if (wsHost?.hostId && !wsHost.unresolved && wsHost.workspaceId) {
      await switchHost(wsHost.hostId, {
        manual: false,
        auto: true,
        repoRoot: wsHost.repoRoot,
        worktreePath: wsHost.worktreePath ?? wsHost.repoRoot ?? null,
        displayName: wsHost.displayName ?? null,
        branch: wsHost.branch ?? null,
        expectedLookupSeq: lookupSeq,
      });
    }
  } catch {
  }
}

function hydrateHostViewFromPluginCaches(hostId: string): void {
  const existingSnap = read(snapshotAtom);
  if (!existingSnap || (existingSnap.hostId && existingSnap.hostId !== hostId)) {
    const cachedHost = getHostCache(hostId);
    if (cachedHost) {
      applySnapshot(cachedHost.snapshot, false, { stale: Boolean(cachedHost.snapshot.dataStale), fromCache: true });
    }
  } else {
    if (existingSnap.repoRoot && !read(selectedRepoAtom)) set(selectedRepoAtom, existingSnap.repoRoot);
    if (Array.isArray(existingSnap.hosts) && existingSnap.hosts.length > 0) set(knownHostsAtom, existingSnap.hosts);
    const curScope = curScopeRaw();
    const curScoped = read(scopedPolicyAtom);
    if (!(curScoped && curScoped.hostId === hostId && curScoped.scopeKey === curScope)) {
      const hit = lookupCachedScopedPolicy(hostId, curScope, existingSnap);
      if (hit) {
        set(scopedPolicyAtom, { hostId, scopeKey: curScope, policy: hit.policy });
        if (!read(draftAtom).dirty) syncDraftFromPolicy(hit.policy, curScope, hostId);
      }
    }
  }
  const cModels = getModelsCache(hostId);
  if (cModels && read(modelsStateAtom).hostId !== hostId) {
    set(modelsAtom, cModels.models);
    set(modelsStateAtom, {
      hostId,
      loading: false,
      fetchedAt: cModels.fetchedAt,
      warnings: cModels.warnings,
      error: cModels.error,
    });
  }
  const cGuidance = getGuidanceCache(hostId);
  if (cGuidance && read(guidanceStateAtom).hostId !== hostId) {
    set(guidanceStateAtom, { hostId, loading: false, status: cGuidance.status, error: null });
  }
}

async function initPanel(): Promise<void> {
  const initLookupSeq = ++workspaceLookupSeq;
  const initSwitchSeq = hostSwitchAppliedSeq;
  hydrateHostViewFromPluginCaches(curHost());
  let initRepoRoot: string | null = null;
  if (read(followWorkspaceAtom)) {
    try {
      const wsHost = await plugin.request<V1WorkspaceHostResponse | null>("v1.workspaceHost", {}, { timeoutMs: 5_000 });
      if (initSwitchSeq !== hostSwitchAppliedSeq) return;
      if (
        initLookupSeq === workspaceLookupSeq &&
        wsHost?.hostId &&
        !wsHost.unresolved &&
        wsHost.workspaceId
      ) {
        if (read(followWorkspaceAtom)) {
          const prevHost = curHost();
          const hostChanged = wsHost.hostId !== prevHost;
          if (hostChanged) {
            set(selectedHostAtom, wsHost.hostId);
            hydrateHostViewFromPluginCaches(wsHost.hostId);
          }
          if (wsHost.repoRoot) {
            initRepoRoot = wsHost.repoRoot;
            set(selectedRepoAtom, wsHost.repoRoot);
          }
          const curScope = curScopeRaw();
          if (curScope !== GLOBAL_SCOPE) {
            if (wsHost.repoRoot) set(settingsScopeAtom, wsHost.repoRoot);
            else if (hostChanged) set(settingsScopeAtom, GLOBAL_SCOPE);
          }
        }
        applyPassiveWorktree(wsHost);
      }
    } catch {
      if (initSwitchSeq !== hostSwitchAppliedSeq) return;
    }
  } else {
    void plugin
      .request<V1WorkspaceHostResponse | null>("v1.workspaceHost", {}, { timeoutMs: 5_000 })
      .then((wsHost) => {
        if (initLookupSeq === workspaceLookupSeq) applyPassiveWorktree(wsHost);
      })
      .catch(() => {});
  }
  if (initSwitchSeq !== hostSwitchAppliedSeq) return;
  const initHost = curHost();
  const hostCached = getHostCache(initHost);
  let cachedSnap: V1PanelSnapshot | null = hostCached?.snapshot ?? null;
  let cachedAgeMs = Number.POSITIVE_INFINITY;
  if (hostCached) {
    const refMs = hostCached.liveAtMs ?? Date.parse(hostCached.snapshot.lastSuccessAt ?? hostCached.snapshot.refreshedAt ?? "");
    if (Number.isFinite(refMs)) cachedAgeMs = Date.now() - refMs;
  }
  const hostCacheValid = Boolean(
    cachedSnap && !cachedSnap.cliMissing && !cachedSnap.dataStale && !cachedSnap.hostError && !cachedSnap.policyPlaceholder,
  );
  if (!hostCacheValid) {
    try {
      const workerCached = await plugin.request<V1PanelSnapshot | null>(
        "v1.snapshot",
        { hostId: initHost, ...(initRepoRoot ? { repoRoot: initRepoRoot } : {}), cachedOnly: true },
        { timeoutMs: 3_000 },
      );
      if (initSwitchSeq !== hostSwitchAppliedSeq) return;
      if (workerCached && curHost() === initHost && (!workerCached.hostId || workerCached.hostId === initHost)) {
        cachedSnap = workerCached;
        const refMs = Date.parse(workerCached.lastSuccessAt ?? workerCached.refreshedAt ?? "");
        cachedAgeMs = Number.isFinite(refMs) ? Date.now() - refMs : Number.POSITIVE_INFINITY;
      }
    } catch {
      if (initSwitchSeq !== hostSwitchAppliedSeq) return;
    }
  }
  if (initSwitchSeq !== hostSwitchAppliedSeq || curHost() !== initHost) return;
  if (cachedSnap) {
    const displaySnap = overlayHostCacheForRepo(initHost, cachedSnap, initRepoRoot);
    const cachedValid = !displaySnap.cliMissing && !displaySnap.dataStale && !displaySnap.hostError;
    applySnapshot(displaySnap, false, { stale: !cachedValid, fromCache: true });
    if (initRepoRoot) set(selectedRepoAtom, initRepoRoot);
    if (cachedValid) {
      const repoPolicyMissing = Boolean(
        initRepoRoot &&
          cachedSnap.repoRoot !== initRepoRoot &&
          !lookupCachedScopedPolicy(initHost, initRepoRoot, null),
      );
      const isFresh =
        !cachedSnap.overlay &&
        !displaySnap.policyPlaceholder &&
        !repoPolicyMissing &&
        cachedAgeMs >= 0 &&
        cachedAgeMs < SNAPSHOT_FRESHNESS_TTL_MS;
      if (isFresh) {
        syncWorkerActiveHost(initHost, initRepoRoot ?? (read(selectedRepoAtom) || displaySnap.repoRoot || null));
        if (isSettingsTabActive()) {
          hydrateScopeFromCache(initHost, curScopeRaw(), displaySnap, { preserveDirty: true });
          hydrateSettingsSubTab(normalizeSettingsTab(read(settingsTabAtom)), initHost, false);
        }
        return;
      }
      const liveSnap = await refreshSnapshot(
        curHost() === initHost ? (initRepoRoot ?? undefined) : undefined,
        false,
        { silent: true, maxAgeMs: SNAPSHOT_FRESHNESS_TTL_MS },
      );
      if (initSwitchSeq !== hostSwitchAppliedSeq) return;
      hydrateSettingsAfterLiveSnap(curHost(), liveSnap);
      return;
    }
  }
  const liveSnap = await refreshSnapshot(curHost() === initHost ? (initRepoRoot ?? undefined) : undefined, false);
  if (initSwitchSeq !== hostSwitchAppliedSeq) return;
  hydrateSettingsAfterLiveSnap(curHost(), liveSnap);
}

const Grow = (p: { readonly children?: unknown }) => <Box grow minWidth={0}>{p.children}</Box>;
const NoShrink = (p: { readonly children?: unknown }) => <Box shrink={false}>{p.children}</Box>;
const HRow = (p: { readonly wrap?: boolean; readonly children?: unknown }) => (
  <Row gap="xs" align="center" {...(p.wrap ? { wrap: true } : {})}>
    {p.children}
  </Row>
);
const SplitRow = (p: {
  readonly align?: "start" | "center" | "end";
  readonly gap?: "xs" | "sm";
  readonly wrap?: boolean;
  readonly children?: unknown;
}) => (
  <Row justify="between" align={p.align ?? "center"} gap={p.gap ?? "xs"} {...(p.wrap ? { wrap: true } : {})}>
    {p.children}
  </Row>
);
const GhostIcon = (p: {
  readonly icon: string;
  readonly label: string;
  readonly tooltip?: string;
  readonly size?: "xs" | "sm";
  readonly disabled?: boolean;
  readonly onPress: () => void;
}) => (
  <IconButton
    icon={p.icon}
    label={p.label}
    tooltip={p.tooltip ?? p.label}
    size={p.size ?? "xs"}
    variant="ghost"
    {...(p.disabled !== undefined ? { disabled: p.disabled } : {})}
    onPress={p.onPress}
  />
);

function BrandIcon(p: { readonly src: string | null; readonly size?: number }) {
  if (!p.src) return null;
  const px = p.size ?? 16;
  return (
    <Box width={px} height={px} shrink={false} align="center" justify="center">
      <Image src={p.src} alt="" size="full" fit="contain" />
    </Box>
  );
}

function Chip(p: { readonly tone?: Tone; readonly label: string; readonly pill?: boolean }) {
  const tone = p.tone ?? "neutral";
  const isNeutral = tone === "neutral";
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
const KindTag = (p: { readonly label: string; readonly tone?: Tone }) => <Chip {...p} />;

const Muted = (p: { readonly truncate?: boolean; readonly children?: unknown }) => (
  <Text size="xs" muted {...(p.truncate ? { truncate: true } : {})}>
    {p.children}
  </Text>
);
const Btn = (p: {
  readonly key?: string | number;
  readonly v?: "solid" | "outline" | "ghost";
  readonly tone?: Tone;
  readonly icon?: string;
  readonly tip?: string | undefined;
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
const SysRow = (p: { readonly label: string; readonly right: unknown }) => (
  <SplitRow>
    <NoShrink><Muted>{p.label}</Muted></NoShrink>
    <Box minWidth={0}>
      {typeof p.right === "string" ? <Text size="xs" truncate>{p.right}</Text> : p.right}
    </Box>
  </SplitRow>
);

const SysCard = (p: { readonly title: string; readonly right?: unknown; readonly children?: unknown }) => (
  <Box {...SYSTEM_CARD}>
    <SplitRow>
      <Text size="sm" weight="semibold">{p.title}</Text>
      {p.right ?? null}
    </SplitRow>
    {p.children}
  </Box>
);

function RecordCard(p: {
  readonly key: string;
  readonly listLabel: string;
  readonly border: boolean | Tone;
  readonly onPress: () => void;
  readonly children: unknown;
}) {
  return (
    <Box key={p.key} border={p.border} radius="md" background="card">
      <List label={p.listLabel}>
        <ListItem onPress={p.onPress}>{p.children}</ListItem>
      </List>
    </Box>
  );
}

export function setup(ctx: PanelContext): void {
  panelVisibleAtom = ctx?.visible ?? null;
  const snapSub = plugin.on("v1.snapshot.updated", (payload) => {
    if (payload && typeof payload === "object") applySnapshot(payload as V1PanelSnapshot, true);
  });
  const hostSub = plugin.on("v1.workspaceHost.changed", (payload) => {
    if (!payload || typeof payload !== "object") return;
    const ev = payload as V1WorkspaceHostResponse;
    if (ev.workspaceId) workspaceLookupSeq += 1;
    if (!ev.hostId || ev.unresolved) return;
    applyPassiveWorktree(ev);
    if (!read(followWorkspaceAtom)) return;
    void switchHost(ev.hostId, {
      manual: false,
      auto: true,
      repoRoot: ev.repoRoot,
      worktreePath: ev.worktreePath ?? ev.repoRoot ?? null,
      displayName: ev.displayName ?? null,
      branch: ev.branch ?? null,
    });
  });
  ctx.subscriptions.push(snapSub, hostSub, {
    dispose: () => {
      clearStaleDeadlineTimer();
      clearDelayedLoadingTimer();
      clearAutoFollowRefreshTimer();
      clearKeepAliveTimer();
      panelVisibleAtom = null;
    },
  });
  void initPanel();
}

export default function Panel() {
  void read(staleClockTickAtom);
  if (panelVisibleAtom) syncKeepAliveTimer(Boolean(read(panelVisibleAtom)));
  const rawSnap = readDisplayedSnapshot();
  const hostId = curHost();
  const snap = rawSnap && (!rawSnap.hostId || rawSnap.hostId === hostId) ? rawSnap : null;
  const isLoading = read(loadingAtom) && !snap;
  const isRefreshing = read(refreshingAtom);
  const tab = normalizeTab(read(activeTab));
  const sTab = normalizeSettingsTab(read(settingsTabAtom));
  const notice = read(noticeAtom);
  const pending = read(pendingActionAtom);
  const isBusy = pending !== null;
  const models = read(modelsAtom);
  const mState = read(modelsStateAtom);
  const diag = read(diagStateAtom);
  const draft = read(draftAtom);
  const picker = read(pickerAtom);
  const repoPath = read(selectedRepoAtom) || snap?.repoRoot || "";
  const targetCliVersion = snap?.pluginVersion ?? null;
  const isDarkTheme = env?.theme?.colorScheme !== "light";

  const hosts = snap?.hosts?.length ? snap.hosts : read(knownHostsAtom);
  const currentHost = hosts.find((h) => h.hostId === hostId);
  const hostLabel = currentHost?.label ?? (hostId === "local" ? "本地" : hostId.replace(/^env:/, ""));
  const hostOptions = (
    hosts.some((h) => h.hostId === hostId)
      ? hosts
      : [{ hostId, label: hostLabel, kind: "environment" as const, reachable: true, stale: false }, ...hosts]
  ).map((h) => {
    const base = h.hostId === "local" ? "本地" : h.label;
    return { value: h.hostId, label: h.stale ? `${base}（离线）` : base };
  });

  const rawRepos = snap?.repos ?? [];
  const { scopeKey } = resolveActiveScope(curScopeRaw(), snap, hostId, false);
  const isGlobalScope = scopeKey === GLOBAL_SCOPE;
  const scopeRepoRoot = isGlobalScope ? null : scopeKey;
  const pendingScope = read(pendingScopeAtom);
  const scopeOptions = [
    { value: GLOBAL_SCOPE, label: "全局默认" },
    ...rawRepos.filter((r) => r.hasOverride === true).map((r) => ({ value: r.path, label: `${r.name}（有覆盖）` })),
    ...rawRepos.filter((r) => r.hasOverride !== true).map((r) => ({ value: r.path, label: r.name })),
    ...(!isGlobalScope && !rawRepos.some((r) => r.path === scopeKey) ? [{ value: scopeKey, label: scopeKey }] : []),
  ];
  const scopedEntry = read(scopedPolicyAtom);
  const scopeLoading = read(scopedLoadingAtom);
  const scopeMatches = Boolean(scopedEntry && scopedEntry.hostId === hostId && scopedEntry.scopeKey === scopeKey);
  const livePol = scopeMatches ? scopedEntry!.policy : scopeLoading ? null : (snap?.policy ?? null);
  const isDirty = draft.dirty && draft.scope === scopeKey;
  const draftBaseMatches = Boolean(
    draft.baseline && draft.baseline.hostId === hostId && draft.baseline.scopeKey === scopeKey,
  );
  const activePol = isDirty && draftBaseMatches ? draft.baseline!.policy : livePol;
  const isStaleSnapshot = Boolean(
    read(staleSnapshotAtom) || (!snap?.cliMissing && (snap?.dataStale || currentHost?.stale)),
  );
  const lastFetchErr = read(lastFetchErrorAtom);
  const hostReady = Boolean(snap && !snap.cliMissing && !isStaleSnapshot);
  const cliUpgradeReady = Boolean(
    snap &&
      !isRefreshing &&
      read(liveSnapshotAtom) &&
      (snap.cliMissing || (snap.cliUpdateAvailable && currentHost?.reachable !== false && !currentHost?.stale)),
  );
  const cliActionLocked = isBusy || (isStaleSnapshot && !cliUpgradeReady);

  const headerStatus: { readonly tone: Tone; readonly text: string } = !snap
    ? isLoading
      ? { tone: "warning", text: "连接中…" }
      : { tone: "neutral", text: "—" }
    : snap.cliMissing
      ? { tone: "danger", text: "未连接" }
      : isStaleSnapshot
        ? { tone: "warning", text: "已离线" }
        : snap.paused
          ? { tone: "warning", text: "已暂停" }
          : snap.presence === "resting"
            ? { tone: "accent", text: "托管中" }
            : { tone: "success", text: "运行中" };

  const draftCheck = validateConfigDraft(activePol);

  const patchDraft = (update: Partial<DraftState>) => {
    const cur = read(draftAtom);
    const keepBase = cur.baseline && cur.baseline.hostId === hostId && cur.baseline.scopeKey === scopeKey;
    set(draftAtom, {
      ...cur,
      ...update,
      dirty: true,
      scope: scopeKey,
      baseline: keepBase ? cur.baseline : livePol ? { hostId, scopeKey, policy: livePol } : cur.baseline,
    });
  };
  const updateCandidates = (role: RoleKey, fn: (prev: readonly CandidateDraft[]) => readonly CandidateDraft[]) => {
    const cur = read(draftAtom);
    patchDraft(role === "oracle" ? { oracle: fn(cur.oracle) } : { reviewer: fn(cur.reviewer) });
  };
  const fieldSourceDesc = (key: string, extra?: string): string | undefined => {
    const src = !isGlobalScope ? activePol?.fieldSources?.[key] : undefined;
    const tag = src === "repo" ? "仓库覆盖" : src === "global" ? "继承全局" : src === "default" ? "继承默认" : undefined;
    return [tag, extra].filter(Boolean).join(" · ") || undefined;
  };
  const fieldProps = (label: string, key: string, extra?: string) => {
    const desc = fieldSourceDesc(key, extra);
    return desc ? { label, description: desc } : { label };
  };

  const applyScopeSwitch = (nextScope: string) => {
    set(pendingScopeAtom, null);
    set(conflictRetryAtom, null);
    set(settingsScopeAtom, nextScope);
    set(draftAtom, { ...read(draftAtom), dirty: false, baseline: null });
    set(pickerAtom, CLOSED_PICKER);
    hydrateScopeFromCache(hostId, nextScope, !isStaleSnapshot ? snap : null, { preserveDirty: false });
  };

  const expectHash = (layer: "global" | "repo"): string | undefined =>
    activePol?.hashes
      ? ((layer === "global" ? activePol.hashes.global : activePol.hashes.repo) ?? "absent")
      : undefined;
  const expectRepoPath = (): string | undefined =>
    !activePol
      ? undefined
      : activePol.layers !== undefined
        ? (activePol.layers.repo ?? undefined)
        : activePol.source === "repo" && activePol.path
          ? activePol.path
          : undefined;

  const runConfigMutation = async (
    key: string,
    method: string,
    payload: Record<string, unknown>,
    fallbackOk: string,
    opts: { readonly nonBlocking?: boolean } = {},
  ): Promise<boolean> => {
    const actionHost = curHost();
    const actionScope = scopeKey;
    const laneKey = scopedCacheKey(actionHost, actionScope);
    const isPromote = method === "v1.config.promote";
    if (opts.nonBlocking) {
      configInFlightCountByLane.set(laneKey, (configInFlightCountByLane.get(laneKey) ?? 0) + 1);
      set(configSaveInFlightAtom, read(configSaveInFlightAtom) + 1);
    } else {
      set(pendingActionAtom, key);
    }
    set(noticeAtom, null);
    try {
      const res = await plugin.request<V1ActionResult>(
        method,
        { hostId: actionHost, ...payload },
        { timeoutMs: REQ_TIMEOUT_MS },
      );
      const snapFresh = Boolean(res?.snapshot && !res.snapshot.dataStale && !res.snapshot.cliMissing);
      const nextPol =
        res?.policy ??
        (snapFresh
          ? actionScope === GLOBAL_SCOPE
            ? res?.snapshot?.globalPolicy
            : res?.snapshot?.repoRoot === actionScope
              ? res?.snapshot?.policy
              : undefined
          : undefined);
      if (res?.ok) {
        if (isPromote) {
          invalidateHostRepoScopedCache(actionHost, actionScope);
          deleteRecordKey(scopedPolicyCacheAtom, scopedCacheKey(actionHost, GLOBAL_SCOPE));
          if (res.snapshot?.globalPolicy) rememberScopedPolicy(actionHost, GLOBAL_SCOPE, res.snapshot.globalPolicy);
        } else if (actionScope === GLOBAL_SCOPE) {
          invalidateHostRepoScopedCache(actionHost);
        }
        if (nextPol) rememberScopedPolicy(actionHost, actionScope, nextPol);
      }
      if (curHost() !== actionHost) {
        if (res?.snapshot && !(res.ok && res.snapshot.dataStale && !res.policy)) {
          applySnapshot(res.snapshot, true);
        }
        return Boolean(res?.ok);
      }
      const scopeBeforeSnap = curScopeRaw();
      if (res?.snapshot) {
        if (res.ok && res.snapshot.dataStale && !res.policy) {
          set(staleSnapshotAtom, true);
          set(liveSnapshotAtom, false);
          if (res.snapshot.hostError) set(lastFetchErrorAtom, res.snapshot.hostError);
        } else {
          applySnapshot(res.snapshot, false);
        }
      }
      const nextRepos = res?.snapshot?.repos ?? readDisplayedSnapshot()?.repos ?? [];
      const nextHidden = res?.snapshot?.hiddenRepoPaths ?? readDisplayedSnapshot()?.hiddenRepoPaths;
      const resolvedScope = canonicalizeScopeKey(actionScope, nextRepos, nextHidden);
      const curAfter = curScopeRaw();
      const sameScope = scopeBeforeSnap === actionScope && (curAfter === actionScope || curAfter === resolvedScope);
      if (res?.conflict) {
        if (sameScope) {
          const curDraft = read(draftAtom);
          const preserveDirty = Boolean(opts.nonBlocking && curDraft.dirty && curDraft.scope === curAfter);
          if (!preserveDirty) {
            set(draftAtom, { ...curDraft, dirty: false, baseline: null });
          }
          set(pendingScopeAtom, null);
          if (curAfter !== resolvedScope) set(settingsScopeAtom, resolvedScope);
          set(conflictRetryAtom, null);
          if (nextPol) {
            rememberScopedPolicy(actionHost, resolvedScope, nextPol);
            set(scopedPolicyAtom, { hostId: actionHost, scopeKey: resolvedScope, policy: nextPol });
            if (preserveDirty) {
              set(draftAtom, rebaseDirtyDraftOntoPolicy(curDraft, nextPol, actionHost, resolvedScope));
            } else {
              syncDraftFromPolicy(nextPol, resolvedScope, actionHost);
            }
          } else if (!preserveDirty) {
            set(scopedPolicyAtom, null);
            void loadScopedPolicy(resolvedScope, { skipCache: true });
          }
        }
        set(noticeAtom, { tone: "warning", text: res.error ?? "文件已被其他地方修改，已重新读取" });
        return false;
      }
      if (res?.ok) {
        set(conflictRetryAtom, null);
        if (sameScope) {
          const curDraft = read(draftAtom);
          const preserveDirty = Boolean(opts.nonBlocking && curDraft.dirty && curDraft.scope === curAfter);
          if (nextPol) {
            set(scopedPolicyAtom, { hostId: actionHost, scopeKey: actionScope, policy: nextPol });
            if (preserveDirty) {
              set(draftAtom, rebaseDirtyDraftOntoPolicy(curDraft, nextPol, actionHost, actionScope));
            } else {
              syncDraftFromPolicy(nextPol, actionScope, actionHost);
            }
          } else if (!preserveDirty) {
            set(draftAtom, { ...curDraft, dirty: false, baseline: null });
          }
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
      if (opts.nonBlocking) {
        const nextLaneCnt = Math.max(0, (configInFlightCountByLane.get(laneKey) ?? 1) - 1);
        if (nextLaneCnt === 0) configInFlightCountByLane.delete(laneKey);
        else configInFlightCountByLane.set(laneKey, nextLaneCnt);
        set(configSaveInFlightAtom, Math.max(0, read(configSaveInFlightAtom) - 1));
      } else if (read(pendingActionAtom) === key) {
        set(pendingActionAtom, null);
      }
    }
  };

  const runOptimisticConfigSave = (
    patch: PolicySavePatch,
    basePol: PolicySummaryView,
    fallbackOk: string,
  ): void => {
    const actionHost = curHost();
    const actionScope = scopeKey;
    const actionIsGlobal = actionScope === GLOBAL_SCOPE;
    const actionRepoRoot = actionIsGlobal ? null : actionScope;
    const layerScope: "global" | "repo" = actionIsGlobal ? "global" : "repo";
    const h = basePol.hashes
      ? ((actionIsGlobal ? basePol.hashes.global : basePol.hashes.repo) ?? "absent")
      : undefined;
    const p = actionIsGlobal
      ? undefined
      : basePol.layers !== undefined
        ? (basePol.layers.repo ?? undefined)
        : basePol.source === "repo" && basePol.path
          ? basePol.path
          : undefined;
    const laneKey = scopedCacheKey(actionHost, actionScope);
    const reqSeq = (configSaveSeqByLane.get(laneKey) ?? 0) + 1;
    configSaveSeqByLane.set(laneKey, reqSeq);
    configInFlightCountByLane.set(laneKey, (configInFlightCountByLane.get(laneKey) ?? 0) + 1);
    const entry: InFlightConfigSaveEntry = { seq: reqSeq, patch, fallbackOk, settled: false };
    const laneEntries = configInFlightEntriesByLane.get(laneKey) ?? [];
    laneEntries.push(entry);
    configInFlightEntriesByLane.set(laneKey, laneEntries);
    const curSnap = readDisplayedSnapshot();
    if (!configRollbackByLane.has(laneKey)) {
      configRollbackByLane.set(laneKey, {
        policy: basePol,
        snapshot: curSnap && (!curSnap.hostId || curSnap.hostId === actionHost) ? curSnap : null,
      });
    }

    const optimisticPol = applyPatchOptimistically(basePol, patch, layerScope);
    configOptimisticPolicyByLane.set(laneKey, optimisticPol);
    rememberScopedPolicy(actionHost, actionScope, optimisticPol);
    if (actionIsGlobal) {
      invalidateHostRepoScopedCache(actionHost);
      repoFallbackInvalidatedHosts.add(actionHost);
    }

    const patchSnapshotForPolicy = (targetSnap: V1PanelSnapshot, pol: PolicySummaryView): V1PanelSnapshot => {
      if (actionIsGlobal) return { ...targetSnap, globalPolicy: pol };
      if (actionRepoRoot && targetSnap.repoRoot && sameScopePath(targetSnap.repoRoot, actionRepoRoot)) {
        return { ...targetSnap, policy: pol };
      }
      return targetSnap;
    };

    if (curSnap && (!curSnap.hostId || curSnap.hostId === actionHost)) {
      patchHostSnapshotsInPlace(actionHost, (s) => patchSnapshotForPolicy(s, optimisticPol), { includePanelAtoms: true });
    }
    set(scopedPolicyAtom, { hostId: actionHost, scopeKey: actionScope, policy: optimisticPol });
    syncDraftFromPolicy(optimisticPol, actionScope, actionHost);
    set(pickerAtom, { ...read(pickerAtom), open: null });
    set(conflictRetryAtom, null);
    set(noticeAtom, null);
    set(configSaveInFlightAtom, read(configSaveInFlightAtom) + 1);

    const releaseLaneCounts = () => {
      const nextLaneCnt = Math.max(0, (configInFlightCountByLane.get(laneKey) ?? 1) - 1);
      if (nextLaneCnt === 0) configInFlightCountByLane.delete(laneKey);
      else configInFlightCountByLane.set(laneKey, nextLaneCnt);
      set(configSaveInFlightAtom, Math.max(0, read(configSaveInFlightAtom) - 1));
    };

    const restoreRollback = (
      rollback: { readonly policy: PolicySummaryView; readonly snapshot: V1PanelSnapshot | null } | undefined,
      errTextMsg: string,
    ) => {
      if (rollback) {
        rememberScopedPolicy(actionHost, actionScope, rollback.policy);
        if (actionIsGlobal) repoFallbackInvalidatedHosts.delete(actionHost);
        patchHostSnapshotsInPlace(actionHost, (s) => patchSnapshotForPolicy(s, rollback.policy));
      }
      if (curHost() !== actionHost) return;
      if (rollback) {
        const curScopeNow = curScopeRaw();
        if (sameScopePath(curScopeNow, actionScope) || curScopeNow === actionScope) {
          set(scopedPolicyAtom, { hostId: actionHost, scopeKey: actionScope, policy: rollback.policy });
          const curDraft = read(draftAtom);
          if (curDraft.dirty && curDraft.scope === curScopeNow) {
            set(draftAtom, {
              ...curDraft,
              baseline: { hostId: actionHost, scopeKey: curScopeNow, policy: rollback.policy },
            });
          } else {
            syncDraftFromPolicy(rollback.policy, actionScope, actionHost);
          }
        }
      }
      set(noticeAtom, { tone: "danger", text: errTextMsg });
    };

    const finalizeLaneBatch = () => {
      const entries = configInFlightEntriesByLane.get(laneKey);
      if (!entries || !entries.every((e) => e.settled)) return;
      configInFlightEntriesByLane.delete(laneKey);
      const rollback = configRollbackByLane.get(laneKey);
      configRollbackByLane.delete(laneKey);
      configOptimisticPolicyByLane.delete(laneKey);

      const ordered = [...entries].sort((a, b) => a.seq - b.seq);
      const confirmed = ordered.filter((e) => e.ok === true);
      const conflicts = ordered.filter((e) => e.conflict === true);
      const ordinaryFails = ordered.filter((e) => !e.ok && !e.conflict);
      const lastConfirmed = confirmed[confirmed.length - 1];
      const lastConflict = conflicts[conflicts.length - 1];

      const stillOnHost = curHost() === actionHost;
      const scopeBeforeSnap = curScopeRaw();
      const refSnap = lastConflict?.snapshot ?? lastConfirmed?.snapshot ?? readDisplayedSnapshot();
      const nextRepos = refSnap?.repos ?? [];
      const nextHidden = refSnap?.hiddenRepoPaths;
      const resolvedScope = canonicalizeScopeKey(actionScope, nextRepos, nextHidden);
      const sameScope =
        stillOnHost &&
        (scopeBeforeSnap === actionScope ||
          scopeBeforeSnap === resolvedScope ||
          sameScopePath(scopeBeforeSnap, resolvedScope));

      const applyConfirmedPolicyAndSnap = (pol: PolicySummaryView | undefined, nextSnap: V1PanelSnapshot | undefined) => {
        if (actionIsGlobal) {
          invalidateHostRepoScopedCache(actionHost);
          repoFallbackInvalidatedHosts.delete(actionHost);
        }
        if (pol) rememberScopedPolicy(actionHost, resolvedScope, pol);
        if (nextSnap) {
          if (stillOnHost && nextSnap.dataStale && !pol) {
            set(staleSnapshotAtom, true);
            set(liveSnapshotAtom, false);
            if (nextSnap.hostError) set(lastFetchErrorAtom, nextSnap.hostError);
          } else {
            applySnapshot(nextSnap, !stillOnHost);
          }
        } else if (pol) {
          patchHostSnapshotsInPlace(actionHost, (s) => patchSnapshotForPolicy(s, pol), { includePanelAtoms: stillOnHost });
        }
      };

      if (lastConflict) {
        if (actionIsGlobal) repoFallbackInvalidatedHosts.delete(actionHost);
        if (lastConflict.policy) rememberScopedPolicy(actionHost, resolvedScope, lastConflict.policy);
        if (lastConflict.snapshot) {
          const curDraftPre = read(draftAtom);
          if (stillOnHost && sameScope && curDraftPre.dirty && curDraftPre.scope === scopeBeforeSnap) {
            const conflictIsOverlay = Boolean(lastConflict.snapshot.overlay || lastConflict.snapshot.policyPlaceholder);
            if (conflictIsOverlay) {
              set(displayOverlaySnapshotAtom, lastConflict.snapshot);
            } else {
              const prevCache = getHostCache(actionHost);
              if (prevCache) setHostCache(actionHost, { ...prevCache, snapshot: lastConflict.snapshot });
              set(displayOverlaySnapshotAtom, null);
              set(snapshotAtom, lastConflict.snapshot);
            }
          } else {
            applySnapshot(lastConflict.snapshot, !stillOnHost);
          }
        }
        if (!stillOnHost) return;
        if (sameScope) {
          const curDraft = read(draftAtom);
          const hasNewDirtyDraft = Boolean(curDraft.dirty && curDraft.scope === curScopeRaw());
          set(pendingScopeAtom, null);
          if (lastConflict.conflictKind !== "target_path") {
            let combinedPatch: PolicySavePatch = {};
            for (const f of ordered) {
              if (!f.ok) combinedPatch = mergePatchForPanel(combinedPatch, f.patch);
            }
            set(conflictRetryAtom, { hostId: actionHost, scopeKey: resolvedScope, patch: combinedPatch });
          } else {
            set(conflictRetryAtom, null);
          }
          if (lastConflict.policy) {
            set(scopedPolicyAtom, { hostId: actionHost, scopeKey: resolvedScope, policy: lastConflict.policy });
            if (!hasNewDirtyDraft) syncDraftFromPolicy(lastConflict.policy, resolvedScope, actionHost);
          } else if (!hasNewDirtyDraft) {
            set(scopedPolicyAtom, null);
            void loadScopedPolicy(resolvedScope, { skipCache: true });
          }
        }
        set(noticeAtom, { tone: "warning", text: lastConflict.error ?? "文件已被其他地方修改，已重新读取" });
        return;
      }

      if (lastConfirmed && ordinaryFails.length === 0) {
        applyConfirmedPolicyAndSnap(lastConfirmed.policy, lastConfirmed.snapshot);
        if (!stillOnHost) return;
        set(conflictRetryAtom, null);
        const curScopeNow = curScopeRaw();
        const curDraft = read(draftAtom);
        const hasNewDirtyDraft = Boolean(curDraft.dirty && curDraft.scope === curScopeNow);
        if (sameScope) {
          if (lastConfirmed.policy) {
            set(scopedPolicyAtom, { hostId: actionHost, scopeKey: resolvedScope, policy: lastConfirmed.policy });
            if (hasNewDirtyDraft && curDraft.baseline) {
              set(draftAtom, {
                ...curDraft,
                baseline: {
                  ...curDraft.baseline,
                  policy: {
                    ...curDraft.baseline.policy,
                    ...(lastConfirmed.policy.hashes ? { hashes: lastConfirmed.policy.hashes } : {}),
                    ...(lastConfirmed.policy.layers ? { layers: lastConfirmed.policy.layers } : {}),
                    path: lastConfirmed.policy.path,
                  },
                },
              });
            } else if (!hasNewDirtyDraft) {
              syncDraftFromPolicy(lastConfirmed.policy, resolvedScope, actionHost);
            }
          }
        } else if (actionIsGlobal && isSettingsTabActive() && curScopeNow !== GLOBAL_SCOPE) {
          void loadScopedPolicy(curScopeNow, { silent: true, preserveDirty: true, skipCache: true });
        }
        set(noticeAtom, { tone: "success", text: lastConfirmed.message ?? lastConfirmed.fallbackOk });
        return;
      }

      if (lastConfirmed && ordinaryFails.length > 0) {
        applyConfirmedPolicyAndSnap(lastConfirmed.policy, lastConfirmed.snapshot);
        const failedSummary = ordinaryFails
          .map((e) => e.error ?? "操作失败")
          .filter((v, i, arr) => arr.indexOf(v) === i)
          .join("；");
        if (!stillOnHost) return;
        set(conflictRetryAtom, null);
        const curScopeNow = curScopeRaw();
        const curDraft = read(draftAtom);
        const hasNewDirtyDraft = Boolean(curDraft.dirty && curDraft.scope === curScopeNow);
        let recoveredUnpersisted = false;
        if (sameScope && lastConfirmed.policy) {
          set(scopedPolicyAtom, { hostId: actionHost, scopeKey: resolvedScope, policy: lastConfirmed.policy });
          const failedBeforeConfirmed = ordinaryFails.filter((e) => e.seq < lastConfirmed.seq);
          let unpersistedPatch: PolicySavePatch = {};
          for (const f of failedBeforeConfirmed) {
            let laterConfirmedPatch: PolicySavePatch = {};
            for (const c of confirmed) {
              if (c.seq > f.seq) laterConfirmedPatch = mergePatchForPanel(laterConfirmedPatch, c.patch);
            }
            const remaining = subtractPatch(f.patch, laterConfirmedPatch);
            if (Object.keys(remaining).length > 0) {
              unpersistedPatch = mergePatchForPanel(unpersistedPatch, remaining);
            }
          }
          recoveredUnpersisted = Object.keys(unpersistedPatch).length > 0;
          if (hasNewDirtyDraft) {
            const recoveredTarget = recoveredUnpersisted
              ? applyPatchOptimistically(lastConfirmed.policy, unpersistedPatch, layerScope)
              : lastConfirmed.policy;
            const rebased = rebaseDirtyDraftOntoPolicy(curDraft, recoveredTarget, actionHost, curScopeNow);
            set(draftAtom, {
              ...rebased,
              baseline: { hostId: actionHost, scopeKey: curScopeNow, policy: lastConfirmed.policy },
            });
          } else if (recoveredUnpersisted) {
            const recoveredPol = applyPatchOptimistically(lastConfirmed.policy, unpersistedPatch, layerScope);
            set(draftAtom, {
              ...buildDraftFromPolicy(recoveredPol, resolvedScope, actionHost),
              dirty: true,
              baseline: { hostId: actionHost, scopeKey: resolvedScope, policy: lastConfirmed.policy },
            });
          } else {
            syncDraftFromPolicy(lastConfirmed.policy, resolvedScope, actionHost);
          }
        } else if (actionIsGlobal && isSettingsTabActive() && curScopeNow !== GLOBAL_SCOPE) {
          void loadScopedPolicy(curScopeNow, { silent: true, preserveDirty: true, skipCache: true });
        }
        const msg = recoveredUnpersisted
          ? `部分配置保存失败（${failedSummary}），未保存的改动已保留在草稿中`
          : failedSummary;
        set(noticeAtom, { tone: "danger", text: msg });
        return;
      }

      const lastErr = ordinaryFails[ordinaryFails.length - 1]?.error ?? "操作失败";
      restoreRollback(rollback, lastErr);
    };

    void plugin
      .request<V1ActionResult>(
        "v1.config.save",
        {
          hostId: actionHost,
          scope: layerScope,
          ...(actionRepoRoot ? { repoRoot: actionRepoRoot } : {}),
          ...(h !== undefined ? { expectHash: h } : {}),
          ...(p ? { expectPath: p } : {}),
          patch,
        },
        { timeoutMs: REQ_TIMEOUT_MS },
      )
      .then((res) => {
        releaseLaneCounts();
        const snapFresh = Boolean(res?.snapshot && !res.snapshot.dataStale && !res.snapshot.cliMissing);
        const nextPol =
          res?.policy ??
          (snapFresh
            ? actionIsGlobal
              ? res?.snapshot?.globalPolicy
              : res?.snapshot?.repoRoot && actionRepoRoot && sameScopePath(res.snapshot.repoRoot, actionRepoRoot)
                ? res?.snapshot?.policy
                : undefined
            : undefined);
        entry.settled = true;
        entry.ok = Boolean(res?.ok);
        entry.conflict = Boolean(res?.conflict);
        if (res?.conflictKind) entry.conflictKind = res.conflictKind;
        if (res?.error) entry.error = res.error;
        if (res?.message) entry.message = res.message;
        if (nextPol) entry.policy = nextPol;
        if (res?.snapshot) entry.snapshot = res.snapshot;
        finalizeLaneBatch();
      })
      .catch((err) => {
        releaseLaneCounts();
        entry.settled = true;
        entry.ok = false;
        entry.error = errMsg(err, "操作失败");
        finalizeLaneBatch();
      });
  };

  const handleSaveConfig = () => {
    if (scopeLoading || !activePol || !draftCheck.ok || !draftCheck.hasChanges) return;
    runOptimisticConfigSave(draftCheck.patch, activePol, "配置已保存");
  };

  const handleRepoKeyAction = (kind: "unset" | "promote", keys: readonly string[]) => {
    if (!scopeRepoRoot || isDirty || scopeLoading) return;
    const ep = expectRepoPath();
    const rh = expectHash("repo");
    const isUnset = kind === "unset";
    const gh = isUnset ? undefined : expectHash("global");
    void runConfigMutation(
      isUnset ? "unset-config" : "promote-config",
      isUnset ? "v1.config.unset" : "v1.config.promote",
      isUnset
        ? { scope: "repo", repoRoot: scopeRepoRoot, keys, ...(rh !== undefined ? { expectHash: rh } : {}), ...(ep ? { expectPath: ep } : {}) }
        : {
            repoRoot: scopeRepoRoot,
            keys,
            ...(rh !== undefined ? { expectRepoHash: rh } : {}),
            ...(gh !== undefined ? { expectGlobalHash: gh } : {}),
            ...(ep ? { expectRepoPath: ep } : {}),
          },
      isUnset ? "已恢复继承全局设置" : "已设为全局默认并清理仓库覆盖",
      { nonBlocking: isUnset },
    );
  };

  const laneSaveInFlight =
    (configInFlightCountByLane.get(scopedCacheKey(hostId, scopeKey)) ?? 0) > 0 ||
    (configInFlightCountByLane.get(scopedCacheKey(hostId, GLOBAL_SCOPE)) ?? 0) > 0;

  const renderFieldActions = (keys: readonly string[], disabled: boolean, label?: string) => {
    if (isGlobalScope || !keys.some((k) => activePol?.fieldSources?.[k] === "repo")) return null;
    const actDis = disabled || isDirty || scopeLoading || laneSaveInFlight;
    const tip = isDirty ? { tip: "请先保存或撤销当前修改" } : laneSaveInFlight ? { tip: "配置正在后台同步，请稍候" } : {};
    const buttons = (
      <Row gap="xs">
        <Btn disabled={actDis} {...tip} onPress={() => handleRepoKeyAction("unset", keys)}>恢复继承</Btn>
        <Btn disabled={actDis} {...tip} onPress={() => handleRepoKeyAction("promote", keys)}>设为全局默认</Btn>
      </Row>
    );
    return label ? <SplitRow><NoShrink><Muted>{label}</Muted></NoShrink>{buttons}</SplitRow> : buttons;
  };

  const handleInstallCli = (opts?: { readonly reinstall?: boolean }) => {
    void runHostAction(
      opts?.reinstall ? "reinstall-cli" : "install-cli",
      "v1.installCli",
      { ...(opts?.reinstall ? { reinstall: true } : {}), ...(repoPath ? { repoRoot: repoPath } : {}) },
      opts?.reinstall ? "CLI 已重装" : "CLI 已更新",
      INSTALL_TIMEOUT_MS,
    ).then(() => {
      if (isSettingsTabActive() && normalizeSettingsTab(read(settingsTabAtom)) === "system") void loadDiagnostics();
    });
  };
  const isPinging = read(pingingAtom);
  const isCheckingUpdate = read(checkingUpdateAtom);

  const handleCheckUpdate = async () => {
    const actionHost = curHost();
    set(checkingUpdateAtom, true);
    set(noticeAtom, null);
    try {
      const res = await plugin.request<V1ActionResult>(
        "v1.checkUpdate",
        { hostId: actionHost, ...(repoPath ? { repoRoot: repoPath } : {}) },
        { timeoutMs: REQ_TIMEOUT_MS },
      );
      if (curHost() !== actionHost) {
        if (res?.snapshot) applySnapshot(res.snapshot, true);
        return;
      }
      if (res?.snapshot) applySnapshot(res.snapshot, false);
      if (res?.ok) {
        set(noticeAtom, { tone: "success", text: res.message ?? "检查完成" });
      } else {
        set(noticeAtom, { tone: "danger", text: res?.error ?? res?.message ?? "检查更新失败" });
      }
    } catch (err) {
      if (curHost() === actionHost) set(noticeAtom, { tone: "danger", text: errMsg(err, "检查更新失败") });
    } finally {
      set(checkingUpdateAtom, false);
      if (curHost() === actionHost) void loadDiagnostics();
    }
  };
  const getCurrentDiagText = () =>
    (diag.hostId === hostId && diag.reportText ? diag.reportText : "") ||
    buildFallbackDiagText(hostId, snap, mState.warnings);

  const copyTextWithNotice = (text: string, okText: string) => {
    void plugin
      .request<{ readonly ok: boolean }>("diagnostics.copy", { text }, { timeoutMs: 10_000 })
      .then((res) =>
        set(noticeAtom, res?.ok ? { tone: "success", text: okText } : { tone: "warning", text: "复制失败：当前环境无可用剪贴板程序。" }),
      )
      .catch((err) => set(noticeAtom, { tone: "danger", text: `复制失败：${errMsg(err, String(err))}` }));
  };

  const handlePing = async () => {
    const targetHost = curHost();
    set(pingingAtom, true);
    try {
      const res = await plugin.request<V1PingResult>("v1.ping", { hostId: targetHost }, { timeoutMs: REQ_TIMEOUT_MS });
      if (curHost() !== targetHost) return;
      if (res?.connectionStats) {
        patchHostSnapshotsInPlace(targetHost, (s) => ({ ...s, connectionStats: res.connectionStats! }), {
          includePanelAtoms: true,
        });
      }
      if (!res?.ok) set(noticeAtom, { tone: "warning", text: res?.error ?? "测速失败" });
    } catch (err) {
      if (curHost() === targetHost) set(noticeAtom, { tone: "danger", text: `测速失败：${errMsg(err, String(err))}` });
    } finally {
      set(pingingAtom, false);
    }
  };

  const handleExportDiagnostics = () => {
    const exportHost = hostId;
    const reportData = getCurrentDiagText();
    const suggestedName = `owlgate-diag-${new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19)}.log`;
    const exportViaWorker = () =>
      plugin
        .request<V1DiagnosticsExportResponse>(
          "diagnostics.export",
          { hostId: exportHost, text: reportData },
          { timeoutMs: 10_000 },
        )
        .then((r) => {
          if (curHost() === exportHost) {
            set(
              noticeAtom,
              r?.ok && r.path
                ? { tone: "success", text: `日志已导出到 ${r.path}` }
                : { tone: "danger", text: r?.error ?? "导出日志失败" },
            );
          }
        })
        .catch((err) => {
          if (curHost() === exportHost) set(noticeAtom, { tone: "danger", text: `导出失败：${errMsg(err, String(err))}` });
        });
    if (files && typeof files.saveAs === "function") {
      void files
        .saveAs({ suggestedName, mimeType: "text/plain", data: reportData })
        .then((res) => {
          if (res?.status === "saved" && curHost() === exportHost) {
            set(noticeAtom, { tone: "success", text: `已导出日志（${suggestedName}）` });
          }
        })
        .catch(() => void exportViaWorker());
      return;
    }
    void exportViaWorker();
  };

  const runOptimisticHostSwitch = <T extends "online" | "resting" | boolean>(opts: {
    readonly method: "v1.presence.set" | "v1.pause.set";
    readonly payload: Record<string, unknown>;
    readonly value: T;
    readonly reqSeqMap: Map<string, number>;
    readonly confirmedSeqMap: Map<string, number>;
    readonly rollbackMap: Map<string, T>;
    readonly optimisticMap: Map<string, T>;
    readonly readField: (s: V1PanelSnapshot) => T;
    readonly patchField: (s: V1PanelSnapshot, v: T) => V1PanelSnapshot;
    readonly okText: string;
    readonly failText: string;
  }) => {
    const actionHost = curHost();
    const reqId = (opts.reqSeqMap.get(actionHost) ?? 0) + 1;
    opts.reqSeqMap.set(actionHost, reqId);
    const prevSnap = readDisplayedSnapshot();
    if (!opts.rollbackMap.has(actionHost) && prevSnap && (!prevSnap.hostId || prevSnap.hostId === actionHost)) {
      opts.rollbackMap.set(actionHost, opts.readField(prevSnap));
    }
    opts.optimisticMap.set(actionHost, opts.value);
    if (prevSnap && (!prevSnap.hostId || prevSnap.hostId === actionHost)) {
      patchHostSnapshotsInPlace(actionHost, (s) => opts.patchField(s, opts.value), { includePanelAtoms: true });
    }
    set(noticeAtom, null);
    const applyRollback = (rollbackVal: T | null, text: string) => {
      if (rollbackVal !== null) {
        patchHostSnapshotsInPlace(actionHost, (s) => opts.patchField(s, rollbackVal));
      }
      if (curHost() !== actionHost) return;
      set(noticeAtom, { tone: "danger", text });
    };
    void plugin
      .request<V1ActionResult>(
        opts.method,
        { hostId: actionHost, ...opts.payload, ...(repoPath ? { repoRoot: repoPath } : {}) },
        { timeoutMs: REQ_TIMEOUT_MS },
      )
      .then((res) => {
        if (opts.reqSeqMap.get(actionHost) !== reqId) {
          if (res?.ok && opts.optimisticMap.has(actionHost) && reqId > (opts.confirmedSeqMap.get(actionHost) ?? 0)) {
            opts.confirmedSeqMap.set(actionHost, reqId);
            opts.rollbackMap.set(actionHost, res.snapshot ? opts.readField(res.snapshot) : opts.value);
          }
          return;
        }
        const rollbackVal = opts.rollbackMap.has(actionHost) ? opts.rollbackMap.get(actionHost)! : null;
        opts.rollbackMap.delete(actionHost);
        opts.optimisticMap.delete(actionHost);
        const stillOnHost = curHost() === actionHost;
        if (res?.ok) {
          if (reqId > (opts.confirmedSeqMap.get(actionHost) ?? 0)) opts.confirmedSeqMap.set(actionHost, reqId);
          if (res.snapshot) {
            applySnapshot(res.snapshot, !stillOnHost);
          } else {
            const prevCache = getHostCache(actionHost);
            if (prevCache) {
              setHostCache(actionHost, {
                ...prevCache,
                snapshot: opts.patchField(prevCache.snapshot, opts.value),
              });
            }
          }
          if (stillOnHost) set(noticeAtom, { tone: "success", text: res.message ?? opts.okText });
          return;
        }
        applyRollback(rollbackVal, res?.error ?? res?.message ?? opts.failText);
      })
      .catch((err) => {
        if (opts.reqSeqMap.get(actionHost) !== reqId) return;
        const rollbackVal = opts.rollbackMap.has(actionHost) ? opts.rollbackMap.get(actionHost)! : null;
        opts.rollbackMap.delete(actionHost);
        opts.optimisticMap.delete(actionHost);
        applyRollback(rollbackVal, errMsg(err, opts.failText));
      });
  };

  const handleSetPresence = (mode: "online" | "resting") =>
    runOptimisticHostSwitch({
      method: "v1.presence.set",
      payload: { mode },
      value: mode,
      reqSeqMap: presenceReqSeqByHost,
      confirmedSeqMap: presenceConfirmedSeqByHost,
      rollbackMap: presenceRollbackBaselineByHost,
      optimisticMap: presenceOptimisticTargetByHost,
      readField: (s) => s.presence,
      patchField: (s, v) => ({ ...s, presence: v }),
      okText: mode === "resting" ? "已切为休息托管" : "已切回在线模式",
      failText: "切换托管状态失败",
    });

  const handleSetPaused = (paused: boolean) =>
    runOptimisticHostSwitch({
      method: "v1.pause.set",
      payload: { paused },
      value: paused,
      reqSeqMap: pauseReqSeqByHost,
      confirmedSeqMap: pauseConfirmedSeqByHost,
      rollbackMap: pauseRollbackBaselineByHost,
      optimisticMap: pauseOptimisticTargetByHost,
      readField: (s) => s.paused,
      patchField: (s, v) => ({ ...s, paused: v }),
      okText: paused ? "已暂停派发" : "已恢复派发",
      failText: "切换暂停状态失败",
    });
  const buildUpgradeAction = () => ({
    label: pending === "install-cli" ? "升级中…" : `升级至 v${targetCliVersion ?? snap?.pluginVersion ?? ""}`,
    icon: "upload",
    tone: "accent" as const,
    onPress: () => handleInstallCli(),
  });

  const renderCandidateEditor = (role: RoleKey, title: string) => {
    const list = role === "oracle" ? draft.oracle : draft.reviewer;
    const defaultEffort: Effort = role === "oracle" ? "xhigh" : "high";
    const locked = isBusy || !hostReady || scopeLoading;
    const familyMode = role === "oracle" ? draft.oracleFamily : draft.reviewerFamily;
    const catalogLoaded = (mState.hostId === hostId && mState.fetchedAt !== null) || models.length > 0;
    const catalogComplete = catalogLoaded && !(models.length === 0 && (mState.error || mState.warnings.length > 0));
    const discoveredAgents = Array.from(new Set(models.map((m) => m.agent)));
    const orderedAgents = Array.from(
      new Set([...(discoveredAgents.length > 0 ? discoveredAgents : [...KNOWN_AGENTS]), ...list.map((c) => c.agent)]),
    ).sort((a, b) => {
      const ia = KNOWN_AGENTS.indexOf(a as (typeof KNOWN_AGENTS)[number]);
      const ib = KNOWN_AGENTS.indexOf(b as (typeof KNOWN_AGENTS)[number]);
      return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
    });

    const togglePicker = (index: number, item: CandidateDraft) => {
      const cur = read(pickerAtom);
      set(
        pickerAtom,
        cur.open?.role === role && cur.open.index === index
          ? CLOSED_PICKER
          : { open: { role, index }, agent: item.agent, query: "" },
      );
    };
    const moveItem = (index: number, delta: -1 | 1) => {
      const next = index + delta;
      if (next < 0 || next >= list.length) return;
      const cur = read(pickerAtom);
      if (cur.open?.role === role && (cur.open.index === index || cur.open.index === next)) {
        set(pickerAtom, { ...cur, open: { role, index: cur.open.index === index ? next : index } });
      }
      updateCandidates(role, (prev) => {
        const copy = [...prev];
        [copy[index], copy[next]] = [copy[next]!, copy[index]!];
        return copy;
      });
    };
    const removeItem = (index: number) => {
      const cur = read(pickerAtom);
      if (cur.open?.role === role) {
        if (cur.open.index === index) set(pickerAtom, { ...cur, open: null });
        else if (cur.open.index > index) set(pickerAtom, { ...cur, open: { role, index: cur.open.index - 1 } });
      }
      updateCandidates(role, (prev) => prev.filter((_, i) => i !== index));
    };
    const addItem = () => {
      const pool = discoveredAgents.length > 0 ? discoveredAgents : ["claude", "codex"];
      const curList = role === "oracle" ? read(draftAtom).oracle : read(draftAtom).reviewer;
      const last = curList[curList.length - 1];
      const nextAgent = last && pool.includes(last.agent) ? pool[(pool.indexOf(last.agent) + 1) % pool.length]! : pool[0]!;
      const firstModel = sortModels(models.filter((m) => m.agent === nextAgent))[0]?.model ?? "";
      updateCandidates(role, (prev) => [...prev, { agent: nextAgent, model: firstModel, effort: defaultEffort }]);
      set(pickerAtom, { open: { role, index: curList.length }, agent: nextAgent, query: "" });
    };
    const roleSourceTag = fieldSourceDesc(`roles.${role}`) ?? fieldSourceDesc(`cross_family.${role}`);

    return (
      <Stack key={role} gap="xs">
        <SplitRow>
          <HRow>
            <Text size="sm" weight="semibold">{title}</Text>
            <Muted>{list.length > 0 ? `${list.length} 个候选` : "自动选择"}</Muted>
            {roleSourceTag ? <KindTag label={roleSourceTag} /> : null}
          </HRow>
        </SplitRow>
        <SplitRow>
          <NoShrink><Muted>跨家族</Muted></NoShrink>
          <HRow wrap>
            {FAMILY_MODE_OPTIONS.map((opt) => (
              <Btn
                key={opt.value}
                v={familyMode === opt.value ? "solid" : "ghost"}
                tone={familyMode === opt.value ? "accent" : "neutral"}
                disabled={locked}
                onPress={() =>
                  patchDraft(role === "oracle" ? { oracleFamily: opt.value } : { reviewerFamily: opt.value })
                }
              >
                {opt.label}
              </Btn>
            ))}
          </HRow>
        </SplitRow>
        {renderFieldActions([`roles.${role}`], locked, "模型列表已覆盖")}
        {renderFieldActions([`cross_family.${role}`], locked, "跨家族已覆盖")}

        {list.map((cand, idx) => {
          const isOpen = Boolean(picker.open?.role === role && picker.open.index === idx);
          const tabAgent = picker.agent || cand.agent;
          const q = picker.query.trim();
          const filtered = isOpen ? filterModels(models, tabAgent, picker.query) : [];
          const modelMeta = models.find((m) => m.agent === cand.agent && m.model === cand.model);
          const candIcon = modelIconPath(cand.agent, cand.model, isDarkTheme) ?? OWLGATE_ICON_PATH;
          const candName = modelMeta ? modelDisplayName(modelMeta) : cand.model || "选择模型";
          const provUnavail = mState.warnings.some((w) => {
            const low = w.toLowerCase();
            return low.startsWith(`${cand.agent.toLowerCase()}:`) || low.startsWith("orca:");
          });
          const availWarn =
            catalogLoaded && !modelMeta ? (!catalogComplete || provUnavail ? "模型目录暂不可用" : "当前主机未安装") : null;
          const candMeta = [agentLabel(cand.agent), cand.effort, availWarn].filter(Boolean).join(" · ");
          const allowedEfforts: readonly Effort[] =
            modelMeta?.efforts?.length
              ? EFFORT_VALUES.filter((e) => modelMeta.efforts!.includes(e) || e === cand.effort)
              : EFFORT_VALUES;
          const hasCurrentInList = filtered.some((m) => m.agent === cand.agent && m.model === cand.model);

          return (
            <Stack key={`${role}-${idx}`} gap="xs">
              <HRow>
                <Text size="xs" muted weight={idx === 0 ? "semibold" : "regular"}>{idx + 1}</Text>
                <Box grow minWidth={0} border={isOpen ? "accent" : true} radius="sm" background={isOpen ? "muted" : "card"}>
                  <List label={`${title} 候选 ${idx + 1}`}>
                    <ListItem current={isOpen} disabled={locked} onPress={() => togglePicker(idx, cand)}>
                      <SplitRow>
                        <Grow>
                          <HRow>
                            <BrandIcon src={candIcon} size={16} />
                            <Grow>
                              <Stack gap="none">
                                <Text size="sm" weight="medium" truncate>{candName}</Text>
                                <Muted truncate>{candMeta}</Muted>
                              </Stack>
                            </Grow>
                          </HRow>
                        </Grow>
                        <NoShrink><Muted>{isOpen ? "收起" : "切换"}</Muted></NoShrink>
                      </SplitRow>
                    </ListItem>
                  </List>
                </Box>
                <GhostIcon
                  icon="collapse"
                  label={`上移 ${title} 候选 ${idx + 1}`}
                  tooltip="上移一位"
                  disabled={locked || idx === 0}
                  onPress={() => moveItem(idx, -1)}
                />
                <GhostIcon
                  icon="delete"
                  label={`删除 ${title} 候选 ${idx + 1}`}
                  tooltip="删除候选"
                  disabled={locked}
                  onPress={() => removeItem(idx)}
                />
              </HRow>

              {isOpen ? (
                <Box {...PICKER_BOX}>
                  <HRow>
                    <Grow>
                      <Input
                        type="search"
                        label={`${title} 候选 ${idx + 1} 搜索模型`}
                        labelHidden
                        value={picker.query}
                        placeholder="搜索所有 Agent 和模型…"
                        disabled={locked}
                        onChange={(v: string) => set(pickerAtom, { ...read(pickerAtom), query: v })}
                      />
                    </Grow>
                    <GhostIcon
                      icon="refresh"
                      label="刷新模型目录"
                      tooltip="重新读取模型目录"
                      disabled={mState.loading}
                      onPress={() => void loadModels(true)}
                    />
                    <GhostIcon
                      icon="close"
                      label="收起模型选择"
                      tooltip="收起"
                      onPress={() => set(pickerAtom, CLOSED_PICKER)}
                    />
                  </HRow>
                  <HRow wrap>
                    {orderedAgents.map((ag) => (
                      <Btn
                        key={ag}
                        v={!q && tabAgent === ag ? "solid" : "ghost"}
                        disabled={locked}
                        onPress={() => set(pickerAtom, { ...read(pickerAtom), agent: ag, query: "" })}
                      >
                        {agentLabel(ag)}
                      </Btn>
                    ))}
                  </HRow>
                  {models.length === 0 && !mState.loading ? (
                    <Input
                      label={`${title} 候选 ${idx + 1} 模型 ID`}
                      labelHidden
                      value={cand.model}
                      placeholder="输入模型名称（如 gpt-6.2-astra）"
                      disabled={locked}
                      onChange={(v: string) =>
                        updateCandidates(role, (prev) =>
                          prev.map((it, j) => (j === idx ? { ...it, agent: tabAgent, model: v } : it)),
                        )
                      }
                    />
                  ) : (
                    <Box maxHeight={200} scroll="y">
                      {filtered.length === 0 && (q || !cand.model) ? (
                        <Muted>{mState.loading ? "读取模型中…" : "无匹配模型"}</Muted>
                      ) : (
                        <List label={`${title} 候选 ${idx + 1} 可选模型`}>
                          {!q && tabAgent === cand.agent && cand.model && !hasCurrentInList ? (
                            <ListItem
                              key={`cur-${cand.agent}-${cand.model}`}
                              title={cand.model}
                              description="当前配置"
                              icon="check"
                              current
                              disabled={locked}
                              onPress={() => {}}
                            />
                          ) : null}
                          {filtered.map((m) => {
                            const isSelected = m.agent === cand.agent && m.model === cand.model;
                            const badge = KIND_BADGES[modelKind(m)];
                            const desc = q ? [agentLabel(m.agent), badge].filter(Boolean).join(" · ") : badge;
                            const iconSrc = modelIconPath(m.agent, m.model, isDarkTheme);
                            return (
                              <ListItem
                                key={m.id}
                                {...(!iconSrc ? { icon: isSelected ? "check" : "bot" } : {})}
                                current={isSelected}
                                disabled={locked}
                                onPress={() =>
                                  updateCandidates(role, (prev) =>
                                    prev.map((it, j) =>
                                      j === idx
                                        ? {
                                            ...it,
                                            agent: m.agent,
                                            model: m.model,
                                            effort:
                                              m.efforts?.length && !m.efforts.includes(it.effort)
                                                ? m.efforts[m.efforts.length - 1]!
                                                : it.effort,
                                          }
                                        : it,
                                    ),
                                  )
                                }
                              >
                                <SplitRow>
                                  <Grow>
                                    <HRow>
                                      <BrandIcon src={iconSrc} size={16} />
                                      <Grow>
                                        <Stack gap="none">
                                          <Text size="xs" weight={isSelected ? "semibold" : "regular"} truncate>
                                            {modelDisplayName(m)}
                                          </Text>
                                          {desc ? <Muted truncate>{desc}</Muted> : null}
                                        </Stack>
                                      </Grow>
                                    </HRow>
                                  </Grow>
                                  {isSelected ? <StatusPill tone="accent" label="当前" /> : null}
                                </SplitRow>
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
                        <Btn
                          key={eff}
                          v={cand.effort === eff ? "solid" : "ghost"}
                          tone={cand.effort === eff ? "accent" : "neutral"}
                          disabled={locked}
                          onPress={() =>
                            updateCandidates(role, (prev) =>
                              prev.map((it, j) => (j === idx ? { ...it, effort: eff } : it)),
                            )
                          }
                        >
                          {eff}
                        </Btn>
                      ))}
                    </HRow>
                  </SplitRow>
                </Box>
              ) : null}
            </Stack>
          );
        })}

        <Row>
          <Btn icon="add" disabled={locked} onPress={addItem}>添加候选</Btn>
        </Row>
      </Stack>
    );
  };

  const followWorkspace = read(followWorkspaceAtom);
  const activeWt = read(activeWorktreeAtom);
  const requestedScope = normalizeListScope(read(listScopeAtom));
  const hostMatchesActiveWt = Boolean(activeWt && activeWt.hostId === hostId && activeWt.path);
  const effectiveScope: ListScope = hostMatchesActiveWt ? requestedScope : "all";
  const activeWorktreeNorm = hostMatchesActiveWt ? normalizeWorktreePath(activeWt!.path) : "";
  const activeRepoRootNorm = hostMatchesActiveWt && activeWt?.repoRoot ? normalizeWorktreePath(activeWt.repoRoot) : "";

  const matchedRepo = hostMatchesActiveWt
    ? rawRepos.find((r) => {
        const rp = normalizeWorktreePath(r.path);
        if ((activeWorktreeNorm && rp === activeWorktreeNorm) || (activeRepoRootNorm && rp === activeRepoRootNorm)) {
          return true;
        }
        return Boolean(
          r.aliasPaths?.some((a) => {
            const na = normalizeWorktreePath(a);
            return (activeWorktreeNorm && na === activeWorktreeNorm) || (activeRepoRootNorm && na === activeRepoRootNorm);
          }),
        );
      })
    : undefined;

  const projectPathSet = new Set<string>();
  if (hostMatchesActiveWt) {
    if (activeWorktreeNorm) projectPathSet.add(activeWorktreeNorm);
    if (activeRepoRootNorm) projectPathSet.add(activeRepoRootNorm);
    if (matchedRepo) {
      const rp = normalizeWorktreePath(matchedRepo.path);
      if (rp) projectPathSet.add(rp);
      for (const a of matchedRepo.aliasPaths ?? []) {
        const na = normalizeWorktreePath(a);
        if (na) projectPathSet.add(na);
      }
    }
  }
  const otherRepoPathSet = new Set<string>();
  for (const r of rawRepos) {
    if (matchedRepo && r === matchedRepo) continue;
    const rp = normalizeWorktreePath(r.path);
    if (rp && !projectPathSet.has(rp)) otherRepoPathSet.add(rp);
    for (const a of r.aliasPaths ?? []) {
      const na = normalizeWorktreePath(a);
      if (na && !projectPathSet.has(na)) otherRepoPathSet.add(na);
    }
  }

  const projectName = hostMatchesActiveWt
    ? matchedRepo?.name || (activeRepoRootNorm ? worktreeLeafName(activeRepoRootNorm) : activeWt!.displayName)
    : "";

  const projectSlugs = new Set<string>();
  if (hostMatchesActiveWt && snap) {
    for (const r of snap.reviewers) {
      const rn = normalizeWorktreePath(r.worktreePath);
      if (rn && projectPathSet.has(rn) && r.repo.trim()) projectSlugs.add(r.repo.trim().toLowerCase());
    }
    for (const o of snap.oracles) {
      const on = normalizeWorktreePath(o.worktreePath);
      if (on && projectPathSet.has(on) && o.repo?.trim()) projectSlugs.add(o.repo.trim().toLowerCase());
    }
  }

  const matchesWorktree = (row: { readonly worktreePath: string }): boolean =>
    Boolean(activeWorktreeNorm && row.worktreePath && normalizeWorktreePath(row.worktreePath) === activeWorktreeNorm);

  const matchesProject = (row: { readonly worktreePath: string; readonly repo?: string }): boolean => {
    if (!hostMatchesActiveWt) return false;
    const rowNorm = normalizeWorktreePath(row.worktreePath);
    if (rowNorm && projectPathSet.has(rowNorm)) return true;
    if (rowNorm && otherRepoPathSet.has(rowNorm)) return false;
    const repoLower = row.repo?.trim().toLowerCase() ?? "";
    if (!repoLower) return false;
    if (projectSlugs.size > 0) return projectSlugs.has(repoLower);
    const pnLower = projectName.trim().toLowerCase();
    return Boolean(pnLower && (repoLower === pnLower || repoLower.endsWith(`/${pnLower}`)));
  };

  const renderScopeBar = (counts: { readonly worktree: number; readonly project: number; readonly all: number }) => {
    const wtBranchShort = hostMatchesActiveWt ? shortBranchName(activeWt?.branch) : "";
    const leftContext =
      effectiveScope === "worktree" && hostMatchesActiveWt
        ? wtBranchShort
          ? `${activeWt!.displayName} · ${wtBranchShort}`
          : activeWt!.displayName
        : effectiveScope === "project" && hostMatchesActiveWt
          ? `项目 · ${projectName || activeWt!.displayName}`
          : `全部 · ${hostLabel}`;
    const scopeSelectOptions = [
      {
        value: "worktree",
        label: hostMatchesActiveWt ? `工作区 · ${activeWt!.displayName}（${counts.worktree}）` : "工作区（未匹配当前主机）",
        ...(!hostMatchesActiveWt ? { disabled: true } : {}),
      },
      {
        value: "project",
        label: hostMatchesActiveWt
          ? `项目 · ${projectName || activeWt!.displayName}（${counts.project}）`
          : "项目（未匹配当前主机）",
        ...(!hostMatchesActiveWt ? { disabled: true } : {}),
      },
      {
        value: "all",
        label: `全部 · ${hostLabel}（${counts.all}）`,
      },
    ];
    return (
      <SplitRow>
        <Grow><Muted truncate>{leftContext}</Muted></Grow>
        <Box maxWidth={184} shrink={false}>
          <Select
            label="筛选范围"
            labelHidden
            value={effectiveScope}
            options={scopeSelectOptions}
            onChange={(v: string) => set(listScopeAtom, normalizeListScope(v))}
          />
        </Box>
      </SplitRow>
    );
  };

  const renderReviewerTab = () => {
    if (!snap) {
      return (
        <Stack gap="xs">
          {hostMatchesActiveWt ? <Muted truncate>{activeWt!.displayName}</Muted> : null}
          <Skeleton shape="text" lines={2} label="加载审查记录" />
        </Stack>
      );
    }
    const allRows = snap.reviewers ?? [];
    const wtRows = hostMatchesActiveWt ? allRows.filter(matchesWorktree) : [];
    const projRows = hostMatchesActiveWt ? allRows.filter(matchesProject) : [];
    const counts = { worktree: wtRows.length, project: projRows.length, all: allRows.length };
    const rows = effectiveScope === "worktree" ? wtRows : effectiveScope === "project" ? projRows : allRows;
    if (rows.length === 0) {
      if (effectiveScope !== "all" && allRows.length > 0) {
        const scopeLabel = effectiveScope === "worktree" ? "工作区" : "项目";
        return (
          <Stack gap="xs">
            {renderScopeBar(counts)}
            <EmptyState
              icon="check"
              title={`当前${scopeLabel}暂无审查记录（该主机共有 ${allRows.length} 条其他记录）`}
              description="可切换上方筛选范围，或点击下方按钮查看该主机的全部审查记录。"
            />
            <Row justify="center" gap="xs">
              {effectiveScope === "worktree" && projRows.length > 0 ? (
                <Btn v="outline" onPress={() => set(listScopeAtom, "project")}>
                  {`查看当前项目（${projRows.length}）`}
                </Btn>
              ) : null}
              <Btn v="solid" tone="accent" onPress={() => set(listScopeAtom, "all")}>
                {`查看该主机全部（${allRows.length}）`}
              </Btn>
            </Row>
          </Stack>
        );
      }
      return (
        <Stack gap="xs">
          {renderScopeBar(counts)}
          <EmptyState icon="check" title="暂无审查记录" description="在 Orca 终端运行 owlgate review 启动代码审查。" />
        </Stack>
      );
    }
    return (
      <Stack gap="xs">
        {renderScopeBar(counts)}
        {rows.map((row) => {
          const parsed = parseAgentAndModel(row.agent, row.modelLabel);
          const isSkipped = row.status === "skipped";
          const rowIcon = isSkipped
            ? OWLGATE_ICON_PATH
            : (modelIconPath(parsed.agent, parsed.model, isDarkTheme) ?? OWLGATE_ICON_PATH);
          const branchShort = shortBranchName(row.branch) || row.branch;
          const primaryTitle =
            !row.running && !isSkipped && row.summary?.trim()
              ? row.summary.trim()
              : isSkipped
                ? row.reason?.trim() || (row.userSkipped ? "用户跳过" : "策略跳过")
                : row.running
                  ? `正在审查 · ${branchShort}`
                  : branchShort;
          const branchPrefix = effectiveScope !== "worktree" ? branchShort : undefined;
          const shortSha = row.lastReviewedSha?.trim() ? row.lastReviewedSha.trim().slice(0, 7) : "";
          const metaText = isSkipped
            ? [branchPrefix, shortSha].filter(Boolean).join(" · ")
            : formatRowMeta(row, models, branchPrefix);
          const updatedMs = Date.parse(row.updatedAt);
          const cardBorder: boolean | Tone = row.running
            ? "accent"
            : row.status === "block" || row.status === "error" || row.status === "tampered"
              ? "danger"
              : true;
          return RecordCard({
            key: row.caseId,
            listLabel: "Reviewer 记录",
            border: cardBorder,
            onPress: () => void handleJump(row),
            children: (
              <Stack gap="xs">
                <SplitRow align="start" gap="sm">
                  <Grow>
                    <Row gap="sm" align="start">
                      <Box paddingY="xs" shrink={false}><BrandIcon src={rowIcon} size={16} /></Box>
                      <Grow><Text size="sm" weight="medium" truncate>{primaryTitle}</Text></Grow>
                    </Row>
                  </Grow>
                  <StatusPill tone={row.running ? "accent" : statusTone(row.status)} label={formatReviewerBadge(row)} />
                </SplitRow>
                <SplitRow align="center" gap="sm">
                  <Grow>
                    <HRow>
                      <KindTag label={`R${row.round}`} />
                      {row.openFindings && row.openFindings > 0 ? (
                        <KindTag label={`${row.openFindings} 待修`} tone="danger" />
                      ) : null}
                      {row.arbitrated ? <KindTag label="仲裁" tone="warning" /> : null}
                      {row.sameFamily ? <KindTag label="同家族" tone="warning" /> : null}
                      {metaText ? <Grow><Muted truncate>{metaText}</Muted></Grow> : null}
                    </HRow>
                  </Grow>
                  {Number.isFinite(updatedMs) ? (
                    <NoShrink><RelativeTime at={updatedMs} format="short" muted /></NoShrink>
                  ) : null}
                </SplitRow>
              </Stack>
            ),
          });
        })}
      </Stack>
    );
  };

  const renderOracleTab = () => {
    if (!snap) {
      return (
        <Stack gap="xs">
          {hostMatchesActiveWt ? <Muted truncate>{activeWt!.displayName}</Muted> : null}
          <Skeleton shape="text" lines={2} label="加载 Oracle 记录" />
        </Stack>
      );
    }
    const allRows = snap.oracles ?? [];
    const wtRows = hostMatchesActiveWt ? allRows.filter(matchesWorktree) : [];
    const projRows = hostMatchesActiveWt ? allRows.filter(matchesProject) : [];
    const counts = { worktree: wtRows.length, project: projRows.length, all: allRows.length };
    const rows = effectiveScope === "worktree" ? wtRows : effectiveScope === "project" ? projRows : allRows;
    if (rows.length === 0) {
      if (effectiveScope !== "all" && allRows.length > 0) {
        const scopeLabel = effectiveScope === "worktree" ? "工作区" : "项目";
        return (
          <Stack gap="xs">
            {renderScopeBar(counts)}
            <EmptyState
              icon="bot"
              title={`当前${scopeLabel}暂无 Oracle 记录（该主机共有 ${allRows.length} 条其他记录）`}
              description="可切换上方筛选范围，或点击下方按钮查看该主机的全部 Oracle 记录。"
            />
            <Row justify="center" gap="xs">
              {effectiveScope === "worktree" && projRows.length > 0 ? (
                <Btn v="outline" onPress={() => set(listScopeAtom, "project")}>
                  {`查看当前项目（${projRows.length}）`}
                </Btn>
              ) : null}
              <Btn v="solid" tone="accent" onPress={() => set(listScopeAtom, "all")}>
                {`查看该主机全部（${allRows.length}）`}
              </Btn>
            </Row>
          </Stack>
        );
      }
      return (
        <Stack gap="xs">
          {renderScopeBar(counts)}
          <EmptyState
            icon="bot"
            title="暂无 Oracle 记录"
            description="运行 owlgate oracle plan|decide|arbitrate 发起方案评审、决策或仲裁。"
          />
        </Stack>
      );
    }
    return (
      <Stack gap="xs">
        {renderScopeBar(counts)}
        {rows.map((row) => {
          const parsed = parseAgentAndModel(row.agent, row.modelLabel);
          const rowIcon = modelIconPath(parsed.agent, parsed.model, isDarkTheme) ?? OWLGATE_ICON_PATH;
          const summaryText = row.summary?.trim() || null;
          const wtLeaf = effectiveScope !== "worktree" ? worktreeLeafName(row.worktreePath) : "";
          const roundLabel = row.kind === "plan" && row.round && row.round > 0 ? `R${row.round}` : "";
          const rowMeta = formatRowMeta(row, models);
          const metaLine = [wtLeaf, roundLabel, rowMeta].filter(Boolean).join(" · ") || row.kindLabel;
          const updatedMs = Date.parse(row.updatedAt);
          const cardBorder: boolean | Tone = row.running
            ? "accent"
            : row.status === "revise" || row.status === "error"
              ? "danger"
              : true;
          return RecordCard({
            key: row.caseId,
            listLabel: "Oracle 记录",
            border: cardBorder,
            onPress: () => void handleJump(row),
            children: (
              <Stack gap="xs">
                <SplitRow align="start" gap="sm">
                  <Grow>
                    <Row gap="sm" align="center">
                      <BrandIcon src={rowIcon} size={16} />
                      <KindTag label={row.kindLabel} tone={oracleKindTone(row.kind)} />
                      <Grow><Text size="sm" weight="medium" truncate>{formatOracleTitle(row)}</Text></Grow>
                    </Row>
                  </Grow>
                  <StatusPill tone={row.running ? "accent" : statusTone(row.status)} label={formatOracleBadge(row)} />
                </SplitRow>
                {summaryText ? <Muted truncate>{summaryText}</Muted> : null}
                <SplitRow align="center" gap="sm">
                  <Grow><Muted truncate>{metaLine}</Muted></Grow>
                  {Number.isFinite(updatedMs) ? (
                    <NoShrink><RelativeTime at={updatedMs} format="short" muted /></NoShrink>
                  ) : null}
                </SplitRow>
              </Stack>
            ),
          });
        })}
      </Stack>
    );
  };

  const handleTabChange = (nextRaw: string) => {
    const next = normalizeTab(nextRaw);
    set(activeTab, next);
    if (next !== "settings") {
      set(pickerAtom, CLOSED_PICKER);
      set(pendingScopeAtom, null);
      return;
    }
    const curScope = curScopeRaw();
    const curDraft = read(draftAtom);
    if (!(curDraft.dirty && curDraft.scope === curScope)) {
      hydrateScopeFromCache(hostId, curScope, snap, { preserveDirty: true });
    }
    hydrateSettingsSubTab(normalizeSettingsTab(read(settingsTabAtom)), hostId, false);
  };

  const renderCopyPathRow = (
    label: string,
    fullPath: string | null,
    emptyText: string,
    copyLabel: string,
    okMsg: string,
  ) => (
    <SplitRow>
      <NoShrink><Muted>{label}</Muted></NoShrink>
      <Grow>
        <Row justify="end" align="center" gap="xs">
          <Grow>
            <Text size="xs" muted={!fullPath} truncate>
              {fullPath ? abbreviateHomePath(fullPath) : emptyText}
            </Text>
          </Grow>
          {fullPath ? (
            <GhostIcon icon="copy" label={copyLabel} onPress={() => copyTextWithNotice(fullPath, okMsg)} />
          ) : null}
        </Row>
      </Grow>
    </SplitRow>
  );

  const renderGuidanceCard = () => {
    const gState = read(guidanceStateAtom);
    const gStatus = gState.hostId === hostId ? gState.status : null;
    const gLoading = gState.loading && gState.hostId === hostId;
    const gAgents = gStatus?.agents ?? [];
    const activeCount = gAgents.filter((a) => a.state === "active").length;
    const supportedCount = gAgents.filter((a) => a.supported).length;
    const gBadge: { readonly tone: Tone; readonly label: string } =
      gLoading && !gStatus
        ? { tone: "neutral", label: "读取中…" }
        : gState.error && gState.hostId === hostId
          ? { tone: "warning", label: "不可用" }
          : !gStatus
            ? { tone: "neutral", label: "—" }
            : !gStatus.enabled
              ? { tone: "neutral", label: "已关闭" }
              : supportedCount > 0 && activeCount === supportedCount
                ? { tone: "success", label: `${activeCount}/${supportedCount} 已生效` }
                : activeCount > 0
                  ? { tone: "warning", label: `${activeCount}/${supportedCount} 已生效` }
                  : { tone: "neutral", label: "未安装" };

    const gBusy = read(guidanceBusyAtom);
    const toggleGuidanceEnabled = (nextEnabled: boolean) => {
      const actionHost = hostId;
      const curState = read(guidanceStateAtom);
      const baseStatus =
        (curState.hostId === actionHost ? curState.status : null) ?? getGuidanceCache(actionHost)?.status ?? null;
      if (!baseStatus) return;
      const reqSeq = (guidanceToggleSeqByHost.get(actionHost) ?? 0) + 1;
      guidanceToggleSeqByHost.set(actionHost, reqSeq);
      if (!guidanceRollbackByHost.has(actionHost)) guidanceRollbackByHost.set(actionHost, baseStatus);
      const optimistic = applyOptimisticGuidanceEnabled(baseStatus, nextEnabled);
      setGuidanceCache(actionHost, { status: optimistic, fetchedAtMs: Date.now() });
      set(guidanceStateAtom, { hostId: actionHost, loading: false, status: optimistic, error: null });
      set(noticeAtom, null);
      void plugin
        .request<V1GuidanceActionResponse>(
          "v1.guidance.action",
          { hostId: actionHost, action: nextEnabled ? "on" : "off" },
          { timeoutMs: REQ_TIMEOUT_MS },
        )
        .then((res) => {
          if (guidanceToggleSeqByHost.get(actionHost) !== reqSeq) return;
          const rollback = guidanceRollbackByHost.get(actionHost);
          guidanceRollbackByHost.delete(actionHost);
          if (res?.ok) {
            if (res.status) {
              setGuidanceCache(actionHost, { status: res.status, fetchedAtMs: Date.now() });
              if (curHost() === actionHost) {
                set(guidanceStateAtom, { hostId: actionHost, loading: false, status: res.status, error: null });
              }
            }
            if (curHost() === actionHost) {
              const hasWarn = Array.isArray(res.warnings) && res.warnings.length > 0;
              set(noticeAtom, {
                tone: hasWarn ? "warning" : "success",
                text: res.message ?? (nextEnabled ? "已开启自动提醒" : "已关闭自动提醒"),
              });
            }
            return;
          }
          if (rollback) {
            setGuidanceCache(actionHost, { status: rollback, fetchedAtMs: Date.now() });
            if (curHost() === actionHost) {
              set(guidanceStateAtom, { hostId: actionHost, loading: false, status: rollback, error: null });
            }
          }
          if (curHost() === actionHost) {
            set(noticeAtom, { tone: "danger", text: res?.error ?? "更新 Agent 自动提醒失败" });
          }
        })
        .catch((err) => {
          if (guidanceToggleSeqByHost.get(actionHost) !== reqSeq) return;
          const rollback = guidanceRollbackByHost.get(actionHost);
          guidanceRollbackByHost.delete(actionHost);
          if (rollback) {
            setGuidanceCache(actionHost, { status: rollback, fetchedAtMs: Date.now() });
            if (curHost() === actionHost) {
              set(guidanceStateAtom, { hostId: actionHost, loading: false, status: rollback, error: null });
            }
          }
          if (curHost() === actionHost) {
            set(noticeAtom, { tone: "danger", text: errMsg(err, "更新 Agent 自动提醒失败") });
          }
        });
    };

    const runGuidance = async (action: "install" | "uninstall", agent?: string) => {
      const actionHost = hostId;
      const pKey = `guidance-${action}-${agent ?? "all"}`;
      set(guidanceBusyAtom, pKey);
      set(noticeAtom, null);
      try {
        const res = await plugin.request<V1GuidanceActionResponse>(
          "v1.guidance.action",
          { hostId: actionHost, action, ...(agent ? { agent } : {}) },
          { timeoutMs: REQ_TIMEOUT_MS },
        );
        if (curHost() !== actionHost) return;
        if (res?.ok) {
          if (res.status) {
            setGuidanceCache(actionHost, { status: res.status, fetchedAtMs: Date.now() });
            set(guidanceStateAtom, { hostId: actionHost, loading: false, status: res.status, error: null });
          } else {
            deleteGuidanceCache(actionHost);
            void loadGuidanceStatus(true);
          }
          const hasWarn = Array.isArray(res.warnings) && res.warnings.length > 0;
          set(noticeAtom, { tone: hasWarn ? "warning" : "success", text: res.message ?? "已更新 Agent 自动提醒" });
        } else {
          set(noticeAtom, { tone: "danger", text: res?.error ?? "更新 Agent 自动提醒失败" });
        }
      } catch (err) {
        if (curHost() === actionHost) set(noticeAtom, { tone: "danger", text: errMsg(err, "更新 Agent 自动提醒失败") });
      } finally {
        if (read(guidanceBusyAtom) === pKey) set(guidanceBusyAtom, null);
      }
    };
    const gDisabled = isBusy || gBusy !== null || gLoading || !hostReady;

    return (
      <SysCard
        title="Agent 自动提醒"
        right={
          <HRow>
            <StatusPill tone={gBadge.tone} label={gBadge.label} />
            <GhostIcon
              icon="refresh"
              label="刷新 Agent 提醒状态"
              disabled={gLoading || !hostReady}
              onPress={() => void loadGuidanceStatus(true)}
            />
          </HRow>
        }
      >
        <Muted>会话启动、压缩后与每轮开始按需提醒先审方案再审查，不拦截操作、不污染仓库。</Muted>
        {gState.error && gState.hostId === hostId ? (
          <Text size="xs" tone="warning">{gState.error}</Text>
        ) : gLoading && !gStatus ? (
          <Skeleton shape="text" lines={2} label="读取 Agent 自动提醒状态" />
        ) : gStatus ? (
          <Stack gap="xs">
            <Switch
              label="启用自动提醒"
              checked={gStatus.enabled}
              disabled={gDisabled}
              onChange={(c: boolean) => toggleGuidanceEnabled(c)}
            />
            <Row gap="xs" wrap>
              <Btn v="outline" disabled={gDisabled || supportedCount === 0} onPress={() => void runGuidance("install")}>
                {gBusy === "guidance-install-all" ? "安装中…" : "一键安装"}
              </Btn>
              <Btn disabled={gDisabled || supportedCount === 0} onPress={() => void runGuidance("uninstall")}>
                {gBusy === "guidance-uninstall-all" ? "移除中…" : "全部移除"}
              </Btn>
            </Row>
            {gAgents.length === 0 ? (
              <Muted>当前主机未检测到已安装 Agent。</Muted>
            ) : (
              <Stack gap="xs">
                {gAgents.map((ag) => {
                  const badge = AGENT_STATE_BADGES[ag.state];
                  const subText = ag.state === "active" ? null : (ag.actionHint ?? ag.reason);
                  const canInstall = ag.supported && (ag.state === "not_installed" || ag.state === "partial");
                  const canUninstall = ag.supported && UNINSTALLABLE_GUIDANCE_STATES.has(ag.state);
                  return (
                    <Stack key={ag.id} gap="none">
                      <SplitRow>
                        <HRow>
                          <BrandIcon src={modelIconPath(ag.id, "", isDarkTheme)} size={16} />
                          <Text size="sm" weight="medium">{ag.name}</Text>
                        </HRow>
                        <HRow>
                          <StatusPill tone={badge.tone} label={badge.label} />
                          {canInstall ? (
                            <Btn disabled={gDisabled} onPress={() => void runGuidance("install", ag.id)}>
                              {ag.state === "partial" ? "补齐" : "安装"}
                            </Btn>
                          ) : canUninstall ? (
                            <Btn disabled={gDisabled} onPress={() => void runGuidance("uninstall", ag.id)}>移除</Btn>
                          ) : null}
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

  const renderSystemTab = (diagnostics: readonly string[]) => {
    const isLocal = hostId === "local";
    const stats = snap?.connectionStats;
    const connPlatform = stats?.platform ?? currentHost?.platform ?? null;
    const parsedLastOk = snap?.lastSuccessAt ? Date.parse(snap.lastSuccessAt) : Number.NaN;
    const connLastOkAtMs = stats?.lastOkAt ?? (Number.isFinite(parsedLastOk) ? parsedLastOk : null);
    const connError = lastFetchErr ?? snap?.hostError ?? stats?.lastError ?? null;
    const connFailed = Boolean(!isLocal && (isStaleSnapshot || stats?.lastError) && connError);
    const connBadge: { readonly tone: Tone; readonly label: string } = !snap
      ? { tone: "warning", label: "连接中…" }
      : connFailed || snap.cliMissing || isStaleSnapshot
        ? { tone: "danger", label: "失败" }
        : { tone: "success", label: "已连接" };
    const chKind = stats?.transport === "host_api" || stats?.transport === "in_process" ? "进程内调用" : "orca 子进程";
    const connChannel = isLocal
      ? "本机 CLI"
      : `${chKind}${stats?.spawnsPerCall != null ? `（${stats.spawnsPerCall} 进程/次）` : ""}`;
    const hasLatency = stats?.lastRoundTripMs != null || stats?.medianRoundTripMs != null;
    const manualUpgradeCmd = buildManualUpgradeCmd(
      isLocal,
      connPlatform,
      targetCliVersion ?? snap?.pluginVersion ?? "latest",
    );
    const globalPolicyPath = snap?.policy?.layers?.global ?? null;
    const repoPolicyPath = snap?.policyPlaceholder
      ? null
      : snap?.policy?.layers
        ? (snap.policy.layers.repo ?? null)
        : snap?.policy?.source === "repo" || snap?.policy?.source === "error"
          ? (snap.policy.path || null)
          : null;
    const useLocalModels = mState.hostId === hostId && mState.fetchedAt !== null;
    const catalogFetchedAt = useLocalModels ? mState.fetchedAt : (snap?.modelCatalog?.fetchedAt ?? null);
    const catalogCount = useLocalModels ? models.length : (snap?.modelCatalog?.count ?? 0);
    const catalogWarnings = useLocalModels ? mState.warnings.length : (snap?.modelCatalog?.warningCount ?? 0);
    const cliVersionText = snap?.cliMissing
      ? "未安装"
      : snap?.cliVersion
        ? `v${snap.cliVersion}${snap.cliUpdateAvailable && targetCliVersion ? ` → v${targetCliVersion}` : ""}`
        : "—";

    return (
      <Stack gap="sm">
        <SysCard
          title="主机连接"
          right={
            <HRow>
              {!isLocal ? (
                <Btn v="outline" icon="zap" disabled={isBusy || isRefreshing || isPinging} onPress={() => void handlePing()}>
                  {isPinging ? "测速中…" : "测速"}
                </Btn>
              ) : null}
              <StatusPill tone={connBadge.tone} label={connBadge.label} />
            </HRow>
          }
        >
          {connFailed ? (
            <Stack gap="none">
              <Text size="xs" tone="warning">
                {connLastOkAtMs != null
                  ? `未更新 · 最后成功 ${formatClockTime(new Date(connLastOkAtMs).toISOString())}`
                  : "未更新 · 尚未连接成功"}
              </Text>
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
              ) : hasLatency ? (
                <Text size="xs">
                  {`最近 ${formatLatencySec(stats?.lastRoundTripMs)} · 中位 ${formatLatencySec(stats?.medianRoundTripMs)}`}
                </Text>
              ) : (
                <Muted>—</Muted>
              )
            }
          />
          <SysRow
            label="上次成功"
            right={
              isLoading ? (
                <Skeleton shape="text" lines={1} label="读取上次成功时间" />
              ) : connLastOkAtMs != null ? (
                <RelativeTime at={connLastOkAtMs} format="short" />
              ) : (
                <Muted>—</Muted>
              )
            }
          />
          <SysRow label="通道" right={connChannel} />
        </SysCard>

        <SysCard title="工作区联动">
          <Stack gap="none">
            <Switch
              label="跟随左侧自动切主机"
              checked={followWorkspace}
              onChange={(checked: boolean) => {
                set(followWorkspaceAtom, checked);
                if (checked) {
                  void syncFollowWorkspaceNow();
                } else {
                  workspaceLookupSeq += 1;
                }
              }}
            />
            <Muted>关闭时仍自动感知工作区筛选，仅不抢占手动选中的主机</Muted>
          </Stack>
        </SysCard>

        {renderGuidanceCard()}

        <SysCard
          title="版本与维护"
          right={snap && !snap.cliMissing && snap.cliUpdateAvailable ? <StatusPill tone="warning" label="版本过旧" /> : null}
        >
          <SysRow label="插件" right={`v${snap?.pluginVersion ?? "—"}`} />
          <SysRow label="CLI" right={cliVersionText} />
          {snap?.localCliPath ? renderCopyPathRow("路径", snap.localCliPath, "—", "复制 CLI 路径", "CLI 路径已复制") : null}
          {snap && !snap.cliMissing && snap.cliUpdateAvailable ? (
            <SplitRow>
              <Grow><Muted truncate>{manualUpgradeCmd}</Muted></Grow>
              <GhostIcon
                icon="copy"
                label="复制升级命令"
                onPress={() => copyTextWithNotice(manualUpgradeCmd, "升级命令已复制到剪贴板")}
              />
            </SplitRow>
          ) : null}
          <Row gap="xs" wrap>
            {snap?.cliMissing ? (
              <Btn v="solid" icon="download" disabled={cliActionLocked} onPress={() => handleInstallCli()}>
                {pending === "install-cli" ? "安装中…" : "安装 CLI"}
              </Btn>
            ) : snap?.cliUpdateAvailable && targetCliVersion ? (
              <Btn v="solid" tone="accent" icon="upload" disabled={cliActionLocked} onPress={() => handleInstallCli()}>
                {pending === "install-cli" ? "升级中…" : `升级至 v${targetCliVersion}`}
              </Btn>
            ) : null}
            <Btn v="outline" disabled={isBusy || isCheckingUpdate} onPress={() => void handleCheckUpdate()}>
              {isCheckingUpdate ? "检查中…" : "检查更新"}
            </Btn>
            {snap && !snap.cliMissing ? (
              <Btn icon="download" disabled={cliActionLocked} onPress={() => handleInstallCli({ reinstall: true })}>
                {pending === "reinstall-cli" ? "重装中…" : "重装 CLI"}
              </Btn>
            ) : null}
          </Row>
        </SysCard>

        <Collapsible
          title="排查日志"
          description={
            diag.hostId === hostId && diag.count > 0
              ? `${diag.count} 条`
              : diagnostics.length > 0
                ? `${diagnostics.length} 条告警`
                : "暂无记录"
          }
        >
          <Stack gap="xs">
            <Row gap="xs" align="center">
              <Btn v="outline" icon="download" disabled={diag.loading && diag.hostId !== hostId} onPress={handleExportDiagnostics}>
                导出
              </Btn>
              <Btn
                v="outline"
                icon="copy"
                disabled={diag.loading && diag.hostId !== hostId}
                onPress={() => copyTextWithNotice(getCurrentDiagText(), "日志已复制到剪贴板")}
              >
                复制
              </Btn>
              <GhostIcon icon="refresh" label="刷新日志" disabled={diag.loading} onPress={() => void loadDiagnostics()} />
              <GhostIcon
                icon="delete"
                label="清空日志"
                tooltip="清空当前主机日志"
                disabled={diag.count === 0}
                onPress={() => {
                  void plugin
                    .request<{ readonly ok: boolean }>("diagnostics.clear", { hostId }, { timeoutMs: 10_000 })
                    .then(() => loadDiagnostics())
                    .catch(() => {});
                }}
              />
            </Row>
            <CodeView code={getCurrentDiagText()} language="log" maxHeight="md" wrap />
          </Stack>
        </Collapsible>

        <Collapsible title="环境详情" description={catalogFetchedAt != null ? `${catalogCount} 个模型` : "策略路径与模型目录"}>
          <Stack gap="xs">
            {renderCopyPathRow("全局策略", globalPolicyPath, "未配置（内置默认）", "复制全局策略路径", "全局策略路径已复制")}
            {renderCopyPathRow("仓库覆盖", repoPolicyPath, "无覆盖", "复制仓库策略路径", "仓库策略路径已复制")}
            <Separator />
            <SysRow
              label="模型数量"
              right={catalogFetchedAt != null ? `${catalogCount} 个` : <Muted>—</Muted>}
            />
            <SysRow
              label="上次读取"
              right={catalogFetchedAt != null ? <RelativeTime at={catalogFetchedAt} format="short" /> : <Muted>—</Muted>}
            />
            <SysRow label="告警" right={`${catalogWarnings} 条`} />
          </Stack>
        </Collapsible>
      </Stack>
    );
  };

  const renderSettings = () => {
    const locked = isBusy || !hostReady || scopeLoading;
    const rotTokensNum = parsePositiveInt(draft.rotateTokens);
    const rotTokensDisplay = rotTokensNum ? formatTokens(rotTokensNum) : draft.rotateTokens;
    const diagnostics = [
      ...mState.warnings,
      ...(snap?.hostError ? [`主机: ${snap.hostError}`] : []),
      ...(activePol?.error ? [`策略: ${activePol.error}`] : []),
    ];
    const selectSettingsTab = (next: SettingsTab) => {
      set(settingsTabAtom, next);
      hydrateSettingsSubTab(next, hostId, false);
    };
    const loopFieldRows = [
      [
        { label: "自动仲裁（轮）", key: "review.arbitrate_after", field: "arbitrateAfter" as const, placeholder: "3" },
        { label: "轮数上限（轮）", key: "review.max_rounds", field: "maxRounds" as const, placeholder: "6" },
      ],
      [
        { label: "轮换间隔（轮）", key: "review.rotate_after_rounds", field: "rotateRounds" as const, placeholder: "3" },
        { label: "轮换 Token", key: "review.rotate_after_tokens", field: "rotateTokens" as const, placeholder: "400000" },
      ],
    ] as const;
    const canSave = Boolean(
      isDirty && activePol && draftCheck.ok && draftCheck.hasChanges && !locked && (isGlobalScope || scopeRepoRoot),
    );
    const hasRepoOverride = Boolean(
      !isGlobalScope &&
        activePol &&
        (activePol.layers !== undefined ? Boolean(activePol.layers.repo) : activePol.source === "repo"),
    );
    const scopeStatusPill: { readonly tone: Tone; readonly label: string } = isDirty
      ? { tone: "accent", label: "未保存" }
      : hasRepoOverride
        ? { tone: "accent", label: "项目覆盖" }
        : { tone: "neutral", label: "全局默认" };
    const sysConnPill: { readonly tone: Tone; readonly label: string } = !snap
      ? { tone: "warning", label: "连接中…" }
      : snap.cliMissing || isStaleSnapshot || (hostId !== "local" && Boolean(lastFetchErr ?? snap.hostError))
        ? { tone: "danger", label: "失败" }
        : { tone: "success", label: "已连接" };

    return (
      <Stack gap="sm">
        <SplitRow>
          <Toolbar label="设置项" gap="xs">
            <Btn v={sTab === "review" ? "solid" : "ghost"} onPress={() => selectSettingsTab("review")}>
              {isDirty ? "策略 •" : "策略"}
            </Btn>
            <Btn v={sTab === "system" ? "solid" : "ghost"} onPress={() => selectSettingsTab("system")}>主机与系统</Btn>
          </Toolbar>
          <HRow>
            {read(configSaveInFlightAtom) > 0 ? <StatusPill tone="neutral" label="同步中…" /> : null}
            {sTab === "review" ? (
              <StatusPill tone={scopeStatusPill.tone} label={scopeStatusPill.label} />
            ) : (
              <StatusPill tone={sysConnPill.tone} label={sysConnPill.label} />
            )}
          </HRow>
        </SplitRow>

        {sTab === "review" ? (
          <Stack gap="sm">
            <Select
              label="作用范围"
              value={scopeKey}
              options={scopeOptions}
              disabled={isBusy}
              onChange={(nextScope: string) => {
                if (nextScope === scopeKey) return;
                if (isDirty) set(pendingScopeAtom, nextScope);
                else applyScopeSwitch(nextScope);
              }}
            />
            {!isGlobalScope ? (
              <Muted truncate>{`策略文件：${formatRepoPolicyFilePath(scopeKey, activePol?.layers?.repo)}`}</Muted>
            ) : null}
            {pendingScope ? (
              <Box {...RESULT_BOX}>
                <Text size="xs" weight="medium">当前范围有未保存的修改，放弃修改？</Text>
                <Row gap="xs">
                  <Btn v="solid" tone="warning" onPress={() => applyScopeSwitch(pendingScope)}>放弃修改</Btn>
                  <Btn onPress={() => set(pendingScopeAtom, null)}>取消</Btn>
                </Row>
              </Box>
            ) : null}

            <Box {...SYSTEM_CARD}>
              <Field {...fieldProps("推送防线", "enforce", draft.enforce ? "未过审拦截推送（可用 --skip 跳过）" : "仅提示未审查，不阻止推送")}>
                <Switch
                  label="未过审禁止推送"
                  checked={draft.enforce}
                  disabled={locked}
                  onChange={(c: boolean) => patchDraft({ enforce: c })}
                />
              </Field>
              {renderFieldActions(["enforce"], locked)}
            </Box>

            <SplitRow>
              <Muted>{mState.loading ? "读取模型中…" : `${models.length} 个模型`}</Muted>
              <GhostIcon
                icon="refresh"
                label="刷新模型"
                tooltip="重新读取模型目录"
                disabled={mState.loading}
                onPress={() => void loadModels(true)}
              />
            </SplitRow>
            {models.length === 0 && !mState.loading && mState.warnings.length > 0 ? (
              <Muted>未读取到可用模型，详情见「主机与系统」中的排查日志。</Muted>
            ) : null}

            {renderCandidateEditor("reviewer", "Reviewer")}
            <Separator />
            {renderCandidateEditor("oracle", "Oracle")}

            <Collapsible
              title="高级：循环与轮换"
              description={`${draft.arbitrateAfter || "3"} 轮仲裁 · 上限 ${draft.maxRounds || "6"} 轮`}
              defaultOpen={false}
            >
              <Stack gap="xs">
                <Text size="xs" muted>
                  {[
                    `连续驳回 ${draft.arbitrateAfter || "3"} 轮后交 Oracle 仲裁，`,
                    `最多 ${draft.maxRounds || "6"} 轮；每 ${draft.rotateRounds || "3"} 轮或 ${rotTokensDisplay} Token 轮换会话。`,
                  ].join("")}
                </Text>
                {loopFieldRows.map((rowItems, rowIdx) => (
                  <Row key={rowIdx} gap="xs">
                    {rowItems.map((item) => (
                      <Box key={item.key} grow minWidth={0}>
                        <Field {...fieldProps(item.label, item.key)}>
                          <Input
                            label={item.label}
                            labelHidden
                            value={draft[item.field]}
                            placeholder={item.placeholder}
                            disabled={locked}
                            onChange={(v: string) => patchDraft({ [item.field]: v })}
                          />
                        </Field>
                      </Box>
                    ))}
                  </Row>
                ))}
                {renderFieldActions(
                  [
                    "review.arbitrate_after",
                    "review.max_rounds",
                    "review.rotate_after_rounds",
                    "review.rotate_after_tokens",
                  ],
                  locked,
                )}
              </Stack>
            </Collapsible>

            {isDirty ? (
              <Stack gap="xs">
                <Separator />
                <Row gap="xs" align="center">
                  <Btn v="solid" tone="accent" disabled={!canSave} onPress={() => handleSaveConfig()}>
                    保存
                  </Btn>
                  <Btn
                    disabled={isBusy}
                    onPress={() => {
                      const resetPol = livePol ?? activePol;
                      if (resetPol) syncDraftFromPolicy(resetPol, scopeKey, hostId);
                      set(pickerAtom, { ...read(pickerAtom), open: null });
                    }}
                  >
                    撤销
                  </Btn>
                </Row>
                {!draftCheck.ok ? <Text size="xs" tone="warning">{draftCheck.reason}</Text> : null}
              </Stack>
            ) : null}
          </Stack>
        ) : (
          renderSystemTab(diagnostics)
        )}
      </Stack>
    );
  };

  const hasPriorSuccess = Boolean(snap && snap.lastSuccessAt !== null);
  const staleSinceIso = snap ? (snap.lastSuccessAt ?? snap.refreshedAt) : null;
  const staleSinceMs = staleSinceIso ? Date.parse(staleSinceIso) : Number.NaN;
  const isOverOneMinuteStale = Boolean(
    snap && isStaleSnapshot && Number.isFinite(staleSinceMs) && Date.now() - staleSinceMs > STALE_RED_BANNER_MS,
  );
  const staleClock = formatClockTime(staleSinceIso);
  const staleErr = lastFetchErr ?? snap?.hostError ?? null;
  const staleTitle = hasPriorSuccess ? `未更新 · 最后成功 ${staleClock}` : "未更新 · 尚未连接成功";
  const staleUpgradeAction = cliUpgradeReady && snap?.cliUpdateAvailable ? buildUpgradeAction() : undefined;
  const staleNotice = isOverOneMinuteStale
    ? {
        tone: "danger" as const,
        title: staleTitle,
        text: hasPriorSuccess
          ? staleErr
            ? `数据自 ${staleClock} 起已超过 1 分钟未更新：${staleErr}`
            : `数据自 ${staleClock} 起已超过 1 分钟未更新，正在连接 ${hostLabel}…`
          : staleErr
            ? `自 ${staleClock} 起超过 1 分钟尚未连接成功：${staleErr}`
            : `自 ${staleClock} 起超过 1 分钟尚未连接成功，正在连接 ${hostLabel}…`,
        ...(staleUpgradeAction ? { action: staleUpgradeAction } : {}),
      }
    : snap && isStaleSnapshot && staleErr && !snap.cliMissing
      ? {
          tone: "warning" as const,
          title: staleTitle,
          text: staleErr,
          ...(staleUpgradeAction ? { action: staleUpgradeAction } : {}),
        }
      : null;

  const conflictRetry = read(conflictRetryAtom);
  const conflictRetryReady = Boolean(
    conflictRetry &&
      conflictRetry.hostId === hostId &&
      conflictRetry.scopeKey === scopeKey &&
      hostReady &&
      !isBusy &&
      !scopeLoading &&
      activePol,
  );

  const unifiedNotice: {
    readonly tone: Tone;
    readonly title?: string;
    readonly text: string;
    readonly dismissible?: boolean;
    readonly action?: {
      readonly label: string;
      readonly icon?: string;
      readonly tone?: Tone;
      readonly onPress: () => void;
    };
  } | null = notice
    ? {
        tone: notice.tone,
        ...(notice.title ? { title: notice.title } : {}),
        text: notice.text,
        dismissible: true,
        ...(conflictRetryReady && conflictRetry
          ? {
              action: {
                label: "用我的修改覆盖",
                tone: "warning" as const,
                onPress: () => {
                  const baseForRetry = livePol ?? activePol;
                  if (!baseForRetry) return;
                  if (isDirty) {
                    const laterBase = draft.baseline?.policy ?? baseForRetry;
                    const laterCheck = validateConfigDraft(laterBase);
                    if (!laterCheck.ok) {
                      set(noticeAtom, { tone: "warning", text: laterCheck.reason });
                      return;
                    }
                    const combinedPatch = mergePatchForPanel(conflictRetry.patch, laterCheck.patch);
                    if (Object.keys(combinedPatch).length === 0) {
                      set(conflictRetryAtom, null);
                      syncDraftFromPolicy(baseForRetry, scopeKey, hostId);
                      set(noticeAtom, { tone: "success", text: "配置已与最新内容一致" });
                      return;
                    }
                    runOptimisticConfigSave(combinedPatch, baseForRetry, "配置已覆盖保存");
                    return;
                  }
                  runOptimisticConfigSave(conflictRetry.patch, baseForRetry, "配置已覆盖保存");
                },
              },
            }
          : {}),
      }
    : staleNotice
      ? staleNotice
      : snap?.cliMissing
        ? {
            tone: "warning",
            title: `${hostLabel} 尚未安装 owlgate CLI`,
            text: snap.hostError ?? "安装后即可在该主机查看记录并保存策略。",
            action: {
              label: pending === "install-cli" ? "安装中…" : "一键安装 CLI",
              icon: "download",
              onPress: () => handleInstallCli(),
            },
          }
        : snap?.hostError
          ? {
              tone: "warning",
              title: snap.cliUpdateAvailable ? `${hostLabel} CLI 需要升级` : `主机 ${hostLabel} 连接异常`,
              text: snap.hostError,
              ...(snap.cliUpdateAvailable ? { action: buildUpgradeAction() } : {}),
            }
          : snap?.policy?.error
            ? { tone: "danger", title: "策略配置错误", text: snap.policy.error }
            : null;

  return (
    <Box direction="column" gap="xs" height="100%" minHeight={0}>
      <Box direction="column" gap="xs" shrink={false}>
        <SplitRow>
          <HRow>
            <Heading level={2}>OwlGate</Heading>
            <StatusPill tone={headerStatus.tone} label={headerStatus.text} />
          </HRow>
          <HRow>
            <Box maxWidth={168} shrink={false}>
              <Select
                label="服务器主机"
                labelHidden
                value={hostId}
                options={hostOptions}
                onChange={(v: string) => void switchHost(v, { manual: true })}
              />
            </Box>
            <GhostIcon
              icon="refresh"
              label="刷新"
              tooltip="刷新当前主机状态"
              size="sm"
              disabled={isRefreshing}
              onPress={() => void refreshSnapshot(undefined, true)}
            />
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
              {unifiedNotice.dismissible ? (
                <Btn
                  onPress={() => {
                    set(noticeAtom, null);
                    set(conflictRetryAtom, null);
                  }}
                >
                  关闭
                </Btn>
              ) : null}
            </SplitRow>
          </Callout>
        ) : null}

        {isLoading ? (
          <HRow>
            <Spinner label={`正在连接 ${hostLabel}…`} labelHidden />
            <Muted>{`连接 ${hostLabel}…`}</Muted>
          </HRow>
        ) : null}
      </Box>

      <Box direction="column" gap="sm" grow minHeight={0} scroll="y">
        <Tabs value={tab} label="OwlGate 视图" onChange={handleTabChange}>
          <Tab value="reviewer" icon="check" label="Reviewer">{renderReviewerTab()}</Tab>
          <Tab value="oracle" icon="bot" label="Oracle">{renderOracleTab()}</Tab>
          <Tab value="settings" icon="settings" label={isDirty ? "设置 •" : "设置"}>{renderSettings()}</Tab>
        </Tabs>
      </Box>

      <Box direction="column" gap="xs" shrink={false}>
        <Separator />
        <SplitRow>
          <Grow>
            <HRow>
              {snap?.cliMissing ? (
                <HRow>
                  <Muted truncate>{`v${snap.pluginVersion}`}</Muted>
                  <StatusPill tone="danger" label="CLI 未装" />
                  <Btn
                    v="solid"
                    icon="download"
                    tip={`安装 CLI v${targetCliVersion ?? snap.pluginVersion}`}
                    disabled={cliActionLocked}
                    onPress={() => handleInstallCli()}
                  >
                    {pending === "install-cli" ? "安装中…" : "安装"}
                  </Btn>
                </HRow>
              ) : snap?.cliVersion && snap.cliUpdateAvailable ? (
                <HRow>
                  <Muted truncate>{`v${snap.pluginVersion} · CLI ${snap.cliVersion}`}</Muted>
                  <Btn
                    v="solid"
                    tone="accent"
                    icon="upload"
                    tip={`升级 CLI 至 v${targetCliVersion ?? snap.pluginVersion}`}
                    disabled={cliActionLocked}
                    onPress={() => handleInstallCli()}
                  >
                    {pending === "install-cli" ? "升级中…" : "升级"}
                  </Btn>
                </HRow>
              ) : (
                <Muted truncate>
                  {snap?.cliVersion
                    ? `插件 v${snap.pluginVersion} · CLI v${snap.cliVersion}`
                    : `插件 v${snap?.pluginVersion ?? "—"} · CLI —`}
                </Muted>
              )}
            </HRow>
          </Grow>
          {hostReady ? (
            <NoShrink>
              <HRow>
                <Btn
                  v={snap?.presence === "resting" ? "solid" : "outline"}
                  tone={snap?.presence === "resting" ? "accent" : "neutral"}
                  tip={snap?.presence === "resting" ? "休息托管中，点击切回在线" : "开启休息托管"}
                  disabled={isBusy}
                  onPress={() => handleSetPresence(snap?.presence === "resting" ? "online" : "resting")}
                >
                  {snap?.presence === "resting" ? "托管中" : "托管"}
                </Btn>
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
