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
type Tone = "neutral" | "accent" | "success" | "warning" | "danger";
type Effort = "low" | "medium" | "high" | "xhigh";
type ReviewerFamilyMode = "prefer_cross" | "require_cross" | "any";
type RoleKey = "reviewer" | "oracle";

const OWLGATE_ICON_PATH = "assets/icon.png";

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

const PRESENCE_OPTIONS: readonly { readonly value: "online" | "resting"; readonly label: string }[] = [
  { value: "online", label: "在线（人工拍板）" },
  { value: "resting", label: "休息托管（Oracle 代理 L1）" },
];

const PICKER_BOX = {
  direction: "column",
  gap: "xs",
  border: true,
  radius: "sm",
  background: "card",
  padding: "sm",
} as const;

const RESULT_BOX = {
  direction: "column",
  gap: "xs",
  border: true,
  radius: "sm",
  background: "muted",
  padding: "sm",
} as const;

const SYSTEM_CARD = {
  direction: "column",
  gap: "xs",
  border: true,
  radius: "md",
  background: "card",
  padding: "sm",
} as const;

const REQUEST_TIMEOUT_MS = 60_000;
const INSTALL_REQUEST_TIMEOUT_MS = 120_000;
const SNAPSHOT_FRESHNESS_TTL_MS = 45_000;
const AUTO_FOLLOW_DEBOUNCE_MS = 600;
const VISIBLE_KEEPALIVE_MS = 60_000;

export function normalizeWorktreePath(p: string | null | undefined): string {
  if (typeof p !== "string") return "";
  let s = p.trim().replace(/\\/g, "/");
  if (!s) return "";
  if (/^\/+$/.test(s)) return "/";
  if (/^[A-Za-z]:\/+$/.test(s)) return `${s[0]!.toLowerCase()}:/`;
  s = s.replace(/\/+$/, "");
  if (/^[A-Za-z]:(\/|$)/.test(s)) {
    s = s.toLowerCase();
  }
  return s;
}

const GLOBAL_SCOPE = "__global__";
const activeTab = atom<string>("panelTab", "reviewer", { persist: "storage" });
const settingsTabAtom = atom<string>("settingsTab", "review", { persist: "storage" });
const settingsScopeAtom = atom<string>("settingsScope", GLOBAL_SCOPE, { persist: "storage" });
const followWorkspaceAtom = atom<boolean>("followWorkspace", false, { persist: "storage" });
const activeWorktreeAtom = atom<{
  readonly hostId: string;
  readonly path: string;
  readonly displayName: string;
} | null>(null);
const showAllWorktreesAtom = atom<boolean>(false);
const conflictRetryAtom = atom<{
  readonly hostId: string;
  readonly scopeKey: string;
  readonly patch: PolicySavePatch;
} | null>(null);
const pendingScopeAtom = atom<string | null>(null);
const scopedLoadingAtom = atom<boolean>(false);
const scopedPolicyAtom = atom<{ readonly hostId: string; readonly scopeKey: string; readonly policy: PolicySummaryView } | null>(null);
const selectedHostAtom = atom<string>("activeHost", "local", { persist: "storage" });
const selectedRepoAtom = atom<string>("");
const knownHostsAtom = atom<readonly HostOptionView[]>(DEFAULT_HOSTS);
const snapshotAtom = atom<V1PanelSnapshot | null>(null);
const loadingAtom = atom<boolean>(true);
const refreshingAtom = atom<boolean>(false);
const staleSnapshotAtom = atom<boolean>(false);
const liveSnapshotAtom = atom<boolean>(false);
const staleClockTickAtom = atom<number>(0);
const lastFetchErrorAtom = atom<string | null>(null);
let staleDeadlineTimer: ReturnType<typeof setTimeout> | null = null;
const pendingActionAtom = atom<string | null>(null);
const noticeAtom = atom<NoticeView | null>(null);

const modelsAtom = atom<readonly ModelOptionView[]>([]);
const modelsStateAtom = atom<{
  readonly hostId: string | null;
  readonly loading: boolean;
  readonly fetchedAt: number | null;
  readonly warnings: readonly string[];
  readonly error: string | null;
}>({
  hostId: null,
  loading: false,
  fetchedAt: null,
  warnings: [],
  error: null,
});

const diagStateAtom = atom<{
  readonly hostId: string | null;
  readonly loading: boolean;
  readonly count: number;
  readonly reportText: string;
}>({
  hostId: null,
  loading: false,
  count: 0,
  reportText: "",
});

const guidanceStateAtom = atom<{
  readonly hostId: string | null;
  readonly loading: boolean;
  readonly status: GuidanceStatusPayload | null;
  readonly error: string | null;
}>({
  hostId: null,
  loading: false,
  status: null,
  error: null,
});

const draftDirtyAtom = atom<boolean>(false);
const draftScopeAtom = atom<string>(GLOBAL_SCOPE);
const draftBaselineAtom = atom<{
  readonly hostId: string;
  readonly scopeKey: string;
  readonly policy: PolicySummaryView;
} | null>(null);
const draftEnforceAtom = atom<boolean>(true);
const draftReviewerFamilyAtom = atom<ReviewerFamilyMode>("prefer_cross");
const draftOracleFamilyAtom = atom<ReviewerFamilyMode>("prefer_cross");
const draftArbitrateAfterAtom = atom<string>("3");
const draftMaxRoundsAtom = atom<string>("6");
const draftRotateRoundsAtom = atom<string>("3");
const draftRotateTokensAtom = atom<string>("400000");
const draftOracleAtom = atom<readonly CandidateDraft[]>([]);
const draftReviewerAtom = atom<readonly CandidateDraft[]>([]);
const openPickerAtom = atom<{ readonly role: RoleKey; readonly index: number } | null>(null);
const pickerAgentAtom = atom<string>("");
const pickerQueryAtom = atom<string>("");

let snapshotSeq = 0;
let hostSwitchSeq = 0;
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

const panelSnapshotCacheByHost = new Map<
  string,
  {
    readonly snapshot: V1PanelSnapshot;
    readonly liveAtMs: number | null;
  }
>();

function clearAutoFollowRefreshTimer(): void {
  if (autoFollowRefreshTimer !== null) {
    clearTimeout(autoFollowRefreshTimer);
    autoFollowRefreshTimer = null;
  }
  pendingAutoFollowRefresh = null;
}

function syncWorkerActiveHost(hostId: string, repoRoot?: string | null): void {
  void plugin
    .request(
      "v1.activeHost.set",
      { hostId, ...(repoRoot ? { repoRoot } : {}) },
      { timeoutMs: 3_000 },
    )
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
    const curHost = read(selectedHostAtom) || "local";
    if (curHost === "local" || read(refreshingAtom)) return;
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

const cachedModelsByHost = new Map<
  string,
  {
    readonly models: readonly ModelOptionView[];
    readonly fetchedAt: number | null;
    readonly warnings: readonly string[];
    readonly error: string | null;
  }
>();
const PANEL_MODEL_TTL_MS = 10 * 60_000;
const cachedDiagByHost = new Map<string, { readonly count: number; readonly reportText: string }>();

function needsModelRefresh(hostId: string): boolean {
  const ms = read(modelsStateAtom);
  if (ms.loading && ms.hostId === hostId) return false;
  if (ms.hostId !== hostId) return true;
  if (ms.fetchedAt === null) return true;
  return Date.now() - ms.fetchedAt >= PANEL_MODEL_TTL_MS;
}

const normalizeTab = (raw: string): PanelTab =>
  raw === "oracle" || raw === "settings" ? raw : "reviewer";

const isSettingsTabActive = (): boolean => normalizeTab(read(activeTab)) === "settings";

const normalizeSettingsTab = (raw: string): SettingsTab =>
  raw === "system" ? "system" : "review";

function normalizeEffort(raw: string | undefined, fallback: Effort): Effort {
  if (raw === "low" || raw === "medium" || raw === "high" || raw === "xhigh") return raw;
  return fallback;
}

function normalizeFamilyMode(raw: string | undefined): ReviewerFamilyMode {
  if (raw === "require_cross" || raw === "any") return raw;
  return "prefer_cross";
}

/** Resolve a bundled official brand PNG icon path for an agent/model, adapting monochrome marks to light/dark themes. */
export function modelIconPath(agent: string, model: string, isDark: boolean): string | null {
  const a = agent.trim().toLowerCase();
  const m = model.trim().toLowerCase();
  if (a === "antigravity") return "assets/icons/antigravity.png";
  if (
    a === "claude" ||
    m.includes("claude") ||
    m.includes("opus") ||
    m.includes("sonnet") ||
    m.includes("haiku")
  ) {
    return "assets/icons/claude.png";
  }
  if (
    a === "codex" ||
    m.includes("gpt") ||
    m.includes("codex") ||
    /(?:^|[/-])o[134](?:$|[.-])/.test(m)
  ) {
    return isDark ? "assets/icons/openai-dark.png" : "assets/icons/openai-light.png";
  }
  if (m.includes("gemini")) return "assets/icons/gemini.png";
  if (m.includes("deepseek")) return "assets/icons/deepseek.png";
  if (m.includes("qwen")) return "assets/icons/qwen.png";
  if (a === "grok" || m.includes("grok")) {
    return isDark ? "assets/icons/grok-dark.png" : "assets/icons/grok-light.png";
  }
  if (a === "opencode") {
    return isDark ? "assets/icons/opencode-dark.png" : "assets/icons/opencode-light.png";
  }
  return null;
}

function parseAgentAndModel(
  agent: string | null | undefined,
  modelLabel: string | null | undefined,
): { readonly agent: string; readonly model: string } {
  const rawLabel = (modelLabel ?? "").trim();
  const slashIdx = rawLabel.indexOf("/");
  if (slashIdx > 0) {
    return {
      agent: (agent ?? rawLabel.slice(0, slashIdx)).trim(),
      model: rawLabel.slice(slashIdx + 1).trim(),
    };
  }
  return { agent: (agent ?? "").trim(), model: rawLabel };
}

function cleanCatalogWarningLine(raw: string): string {
  const trimmed = raw.trim();
  const match = /^([a-z0-9_-]+)\s*[:：]\s*(.+)$/i.exec(trimmed);
  if (!match) return trimmed;
  const prefix = match[1]!;
  let rest = match[2]!.trim();
  const escaped = prefix.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const dupRe = new RegExp(`^${escaped}\\s*[:：]\\s*`, "i");
  while (dupRe.test(rest)) {
    rest = rest.replace(dupRe, "").trim();
  }
  return `${prefix}: ${rest}`;
}

function parseCatalogWarnings(res: V1ModelsListResponse | null | undefined): readonly string[] {
  if (!res) return [];
  if (Array.isArray(res.warnings) && res.warnings.length > 0) {
    return res.warnings.map(cleanCatalogWarningLine).filter(Boolean);
  }
  if (typeof res.error === "string" && res.error.trim().length > 0) {
    return res.error
      .split(";")
      .map(cleanCatalogWarningLine)
      .filter(Boolean);
  }
  return [];
}

type ModelKind = "model" | "alias" | "group";

const modelKind = (m: ModelOptionView): ModelKind =>
  m.model.startsWith("group/") || m.model.includes("/group/")
    ? "group"
    : !/\d/.test(m.model) && !m.model.includes("-") && !m.model.includes("/")
      ? "alias"
      : "model";

const KIND_ORDER: Record<ModelKind, number> = { model: 0, alias: 1, group: 2 };
const KIND_BADGES: Record<ModelKind, string | undefined> = {
  model: undefined,
  alias: "跟随最新",
  group: "路由组",
};

function sortModels(list: readonly ModelOptionView[]): ModelOptionView[] {
  return [...list].sort((a, b) => KIND_ORDER[modelKind(a)] - KIND_ORDER[modelKind(b)]);
}

function modelDisplayName(m: ModelOptionView): string {
  return (
    (m.label ?? m.model)
      .replace(/\s*·\s*routing group$/i, "")
      .replace(/^Group\s+/i, "")
      .trim() || m.model
  );
}

function formatTokens(tokens: number | null | undefined): string {
  if (tokens === null || tokens === undefined || !Number.isFinite(tokens)) return "—";
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(1)}M`;
  if (tokens >= 1_000) return `${(tokens / 1_000).toFixed(1)}k`;
  return String(Math.round(tokens));
}

function formatDurationMs(ms: number | null | undefined): string | null {
  if (ms === null || ms === undefined || !Number.isFinite(ms) || ms < 1_000) return null;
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
  if (row.running) {
    const elapsed = Date.now() - startMs;
    return elapsed >= 1_000 ? elapsed : null;
  }
  const endMs = Date.parse(row.endedAt ?? row.updatedAt);
  if (!Number.isFinite(endMs) || endMs <= startMs) return null;
  return endMs - startMs;
}

function formatReviewerBadge(row: ReviewerRowView): string {
  if (row.running) return "审查中";
  const st = row.status.toLowerCase();
  if (st === "pass") return "通过";
  if (st === "block") return "驳回";
  if (st === "skipped") return row.userSkipped ? "用户跳过" : "已跳过";
  if (st === "human") return "待人工";
  if (st === "tampered") return "工作区已改";
  if (st === "error") return "异常";
  return "待处理";
}

function formatOracleBadge(row: OracleRowView): string {
  if (row.running) return "运行中";
  const c = row.conclusion.trim();
  const up = c.toUpperCase();
  if (up === "APPROVE" || up === "APPROVED" || up === "PASS") return "通过";
  if (up === "REVISE" || up === "REJECTED" || up === "DENY") return "需修改";
  if (up === "RULED") return "已裁决";
  if (up === "ESCALATE_HUMAN" || up === "ESCALATED" || up === "HUMAN") return "待人工";
  if (up.startsWith("DECIDE ") || up === "DECIDE" || up === "DECIDED") return "已决策";
  if (up === "ERROR" || up === "FAILED") return "异常";
  const st = row.status.toLowerCase();
  if (st === "approve") return "通过";
  if (st === "revise") return "需修改";
  if (st === "decided") return "已决策";
  if (st === "human") return "待人工";
  if (st === "error") return "异常";
  return c || "完成";
}

function oracleKindTone(kind: OracleRowView["kind"]): Tone {
  if (kind === "plan") return "accent";
  if (kind === "arbitrate") return "warning";
  return "neutral";
}

function formatOracleTitle(row: OracleRowView): string {
  const raw = row.title.trim();
  if (row.kind === "arbitrate") {
    return raw.replace(/^仲裁\s+/, "") || raw;
  }
  return raw;
}

function reviewerMetaText(row: ReviewerRowView, catalog: readonly ModelOptionView[]): string {
  const parsed = parseAgentAndModel(row.agent, row.modelLabel);
  const found = catalog.find((m) => m.agent === parsed.agent && m.model === parsed.model);
  const mName = found ? modelDisplayName(found) : parsed.model || row.modelLabel;
  const parts: string[] = [];
  if (mName && mName !== "—") parts.push(mName);
  const dur = formatDurationMs(resolveRowDurationMs(row));
  if (dur) parts.push(dur);
  const tok = formatTokens(row.totalTokens);
  if (tok !== "—") parts.push(`${tok} tok`);
  return parts.join(" · ");
}

function oracleSubtitle(row: OracleRowView, catalog: readonly ModelOptionView[]): string {
  const parsed = parseAgentAndModel(row.agent, row.modelLabel);
  const found = catalog.find((m) => m.agent === parsed.agent && m.model === parsed.model);
  const mName = found ? modelDisplayName(found) : parsed.model || row.modelLabel;
  const parts: string[] = [];
  const c = row.conclusion.trim();
  if (c.toUpperCase().startsWith("DECIDE ")) {
    const optId = c.slice(7).trim();
    if (optId) parts.push(optId);
  }
  if (mName && mName !== "—") parts.push(mName);
  const dur = formatDurationMs(resolveRowDurationMs(row));
  if (dur) parts.push(dur);
  const tok = formatTokens(row.totalTokens);
  if (tok !== "—") parts.push(`${tok} tok`);
  return parts.join(" · ") || row.kindLabel;
}

function statusTone(status: string): Tone {
  if (status === "pass" || status === "approve" || status === "decided") return "success";
  if (status === "block" || status === "revise" || status === "tampered" || status === "error") {
    return "danger";
  }
  if (status === "human" || status === "skipped") return "warning";
  if (status === "running") return "accent";
  return "neutral";
}

function syncDraftFromPolicy(pol: PolicySummaryView, scopeKey?: string, hostId?: string): void {
  const effectiveScope = scopeKey ?? (read(settingsScopeAtom) || GLOBAL_SCOPE);
  const effectiveHost = hostId ?? (read(selectedHostAtom) || "local");
  set(draftEnforceAtom, pol.enforce);
  set(draftReviewerFamilyAtom, normalizeFamilyMode(pol.crossFamily?.reviewer ?? pol.review?.reviewer_family ?? pol.reviewerFamily));
  set(draftOracleFamilyAtom, normalizeFamilyMode(pol.crossFamily?.oracle ?? "prefer_cross"));
  set(draftArbitrateAfterAtom, String(pol.review?.arbitrate_after ?? 3));
  set(draftMaxRoundsAtom, String(pol.review?.max_rounds ?? 6));
  set(draftRotateRoundsAtom, String(pol.review?.rotate_after_rounds ?? 3));
  set(draftRotateTokensAtom, String(pol.review?.rotate_after_tokens ?? 400_000));
  set(draftOracleAtom, pol.oracleCandidates.map((c) => ({ agent: c.agent, model: c.model, effort: normalizeEffort(c.effort, "xhigh"), ...(c.enabled === false ? { enabled: false } : {}) })));
  set(draftReviewerAtom, pol.reviewerCandidates.map((c) => ({ agent: c.agent, model: c.model, effort: normalizeEffort(c.effort, "high"), ...(c.enabled === false ? { enabled: false } : {}) })));
  set(draftScopeAtom, effectiveScope);
  set(draftBaselineAtom, { hostId: effectiveHost, scopeKey: effectiveScope, policy: pol });
  set(draftDirtyAtom, false);
}

async function loadScopedPolicy(scopeKey: string, opts: { readonly preserveDirty?: boolean } = {}): Promise<void> {
  const hostId = read(selectedHostAtom) || "local";
  const seq = ++scopedSeq;
  const isGlobal = scopeKey === GLOBAL_SCOPE;
  set(scopedLoadingAtom, true);
  try {
    const res = await plugin.request<V1ConfigShowResponse | null>(
      "v1.config.show",
      { hostId, scope: isGlobal ? "global" : "repo", ...(!isGlobal ? { repoRoot: scopeKey } : {}) },
      { timeoutMs: REQUEST_TIMEOUT_MS },
    );
    if (seq !== scopedSeq || (read(selectedHostAtom) || "local") !== hostId || (read(settingsScopeAtom) || GLOBAL_SCOPE) !== scopeKey) return;
    if (res?.policy) {
      set(scopedPolicyAtom, { hostId, scopeKey, policy: res.policy });
      if (!(opts.preserveDirty && read(draftDirtyAtom) && read(draftScopeAtom) === scopeKey)) {
        syncDraftFromPolicy(res.policy, scopeKey, hostId);
      }
      return;
    }
  } catch {
  } finally {
    if (seq === scopedSeq) set(scopedLoadingAtom, false);
  }
  const fallback = read(snapshotAtom)?.policy;
  if (seq === scopedSeq && fallback && (read(selectedHostAtom) || "local") === hostId && (read(settingsScopeAtom) || GLOBAL_SCOPE) === scopeKey) {
    if (!(opts.preserveDirty && read(draftDirtyAtom) && read(draftScopeAtom) === scopeKey)) {
      syncDraftFromPolicy(fallback, scopeKey, hostId);
    }
  }
}

const STALE_RED_BANNER_MS = 60_000;

function clearStaleDeadlineTimer(): void {
  if (staleDeadlineTimer !== null) { clearTimeout(staleDeadlineTimer); staleDeadlineTimer = null; }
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
  if (!iso) return "未知时间";
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "未知时间";
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

function formatLatencySec(ms: number | null | undefined): string {
  if (ms == null || !Number.isFinite(ms)) return "—";
  if (ms < 1_000) return `${Math.round(ms)} ms`;
  return `${(ms / 1_000).toFixed(1)} s`;
}

function abbreviateHomePath(p: string): string {
  return p
    .replace(/^(?:\/home\/[^/]+|\/Users\/[^/]+)(?=\/|$)/, "~")
    .replace(/^[A-Za-z]:[\\/]Users[\\/][^\\/]+(?=[\\/]|$)/i, "~");
}

function normalizeScopePath(p: string): string {
  const trimmed = p.replace(/[\\/]+$/, "");
  const isWin = /^[A-Za-z]:[\\/]/.test(trimmed) || trimmed.startsWith("\\\\") || trimmed.startsWith("//");
  return isWin ? trimmed.replace(/\//g, "\\").toLowerCase() : trimmed;
}

function canonicalizeScopeKey(
  rawScope: string,
  repos: readonly { readonly path: string; readonly aliasPaths?: readonly string[] }[],
  hiddenRepoPaths?: readonly string[],
): string {
  if (!rawScope || rawScope === GLOBAL_SCOPE) return GLOBAL_SCOPE;
  const norm = normalizeScopePath(rawScope);
  const exact = repos.find((r) => r.path === rawScope || normalizeScopePath(r.path) === norm);
  if (exact) return exact.path;
  if (hiddenRepoPaths?.some((h) => h === rawScope || normalizeScopePath(h) === norm)) {
    return GLOBAL_SCOPE;
  }
  const aliased = repos.find((r) =>
    r.aliasPaths?.some((a) => a === rawScope || normalizeScopePath(a) === norm),
  );
  return aliased ? aliased.path : rawScope;
}

function formatRepoPolicyFilePath(scopeRoot: string, layerRepoPath: string | null | undefined): string {
  if (layerRepoPath && layerRepoPath.trim()) return abbreviateHomePath(layerRepoPath);
  const sep = /^[A-Za-z]:[\\/]/.test(scopeRoot) || scopeRoot.startsWith("\\\\") ? "\\" : "/";
  const base = scopeRoot.replace(/[\\/]+$/, "");
  return abbreviateHomePath(`${base}${sep}.owlgate${sep}policy.yaml`);
}

function applySnapshot(
  next: V1PanelSnapshot,
  fromPush = false,
  opts: { readonly stale?: boolean; readonly fromCache?: boolean } = {},
): void {
  const curHost = read(selectedHostAtom) || "local";
  const nextHost = next.hostId || "local";
  const hostEntry = next.hosts?.find((h) => h.hostId === nextHost);
  const isStale = opts.stale ?? Boolean(!next.cliMissing && (next.dataStale || hostEntry?.stale));
  let effectiveNext = next;
  if (fromPush && !isStale && !next.cliMissing && !next.dataStale && !next.hostError) {
    const pendingPresence = presenceOptimisticTargetByHost.get(nextHost);
    const pendingPaused = pauseOptimisticTargetByHost.get(nextHost);
    if (pendingPresence !== undefined) {
      presenceRollbackBaselineByHost.set(nextHost, next.presence);
    }
    if (pendingPaused !== undefined) {
      pauseRollbackBaselineByHost.set(nextHost, next.paused);
    }
    if (pendingPresence !== undefined || pendingPaused !== undefined) {
      effectiveNext = {
        ...next,
        ...(pendingPresence !== undefined ? { presence: pendingPresence } : {}),
        ...(pendingPaused !== undefined ? { paused: pendingPaused } : {}),
      };
    }
  }
  const prevCache = panelSnapshotCacheByHost.get(nextHost);
  if (!opts.fromCache && !isStale && !effectiveNext.cliMissing && !effectiveNext.dataStale && !effectiveNext.hostError) {
    panelSnapshotCacheByHost.set(nextHost, { snapshot: effectiveNext, liveAtMs: Date.now() });
  } else if (!prevCache || prevCache.liveAtMs === null) {
    panelSnapshotCacheByHost.set(nextHost, { snapshot: effectiveNext, liveAtMs: prevCache?.liveAtMs ?? null });
  }
  if (fromPush && nextHost !== curHost) return;
  const prevSnap = read(snapshotAtom);
  const hostChanged = !prevSnap || prevSnap.hostId !== nextHost;
  const contextChanged = hostChanged || prevSnap.repoRoot !== effectiveNext.repoRoot;
  set(snapshotAtom, effectiveNext);
  set(staleSnapshotAtom, isStale);
  set(liveSnapshotAtom, opts.stale !== true);
  if (!isStale) set(lastFetchErrorAtom, null);
  scheduleStaleDeadline(effectiveNext, isStale);
  if (Array.isArray(effectiveNext.hosts) && effectiveNext.hosts.length > 0) {
    set(knownHostsAtom, effectiveNext.hosts);
  }
  set(selectedRepoAtom, effectiveNext.repoRoot ?? "");
  set(loadingAtom, false);
  const rawScope = read(settingsScopeAtom) || GLOBAL_SCOPE;
  const isRawHidden = Boolean(
    rawScope !== GLOBAL_SCOPE &&
      next.hiddenRepoPaths?.some(
        (h) => h === rawScope || normalizeScopePath(h) === normalizeScopePath(rawScope),
      ),
  );
  const dirtyForRawScope = Boolean(
    !hostChanged &&
      !isRawHidden &&
      read(draftDirtyAtom) &&
      read(draftScopeAtom) === rawScope &&
      read(draftBaselineAtom)?.hostId === nextHost,
  );
  const curScope = dirtyForRawScope
    ? rawScope
    : canonicalizeScopeKey(rawScope, next.repos ?? [], next.hiddenRepoPaths);
  const scopeRebound = curScope !== rawScope;
  if (scopeRebound) set(settingsScopeAtom, curScope);
  const prevScoped = read(scopedPolicyAtom);
  const preserveScoped = Boolean(
    prevScoped && prevScoped.hostId === nextHost && prevScoped.scopeKey === curScope,
  );
  if (contextChanged || scopeRebound) {
    if (!preserveScoped) set(scopedPolicyAtom, null);
    if (!dirtyForRawScope) set(pendingScopeAtom, null);
  }
  if (curScope === GLOBAL_SCOPE && next.globalPolicy) {
    set(scopedPolicyAtom, { hostId: nextHost, scopeKey: GLOBAL_SCOPE, policy: next.globalPolicy });
    set(scopedLoadingAtom, false);
    if (hostChanged || scopeRebound || !(read(draftDirtyAtom) && read(draftScopeAtom) === GLOBAL_SCOPE)) {
      syncDraftFromPolicy(next.globalPolicy, GLOBAL_SCOPE, nextHost);
    }
    return;
  }
  const curScoped = read(scopedPolicyAtom);
  const scopedMatchesActive = Boolean(
    curScoped && curScoped.hostId === nextHost && curScoped.scopeKey === curScope,
  );
  if (
    !dirtyForRawScope &&
    (contextChanged || scopeRebound || !read(draftDirtyAtom)) &&
    !scopedMatchesActive &&
    !(isSettingsTabActive() && curScope === GLOBAL_SCOPE && read(scopedLoadingAtom))
  ) {
    syncDraftFromPolicy(next.policy, curScope, nextHost);
  }
}

async function loadDiagnostics(): Promise<void> {
  const hostId = read(selectedHostAtom) || "local";
  const seq = ++diagSeq;
  const prev = read(diagStateAtom);
  set(
    diagStateAtom,
    prev.hostId === hostId
      ? { ...prev, loading: true }
      : { hostId, loading: true, count: 0, reportText: "" },
  );
  try {
    const res = await plugin.request<V1DiagnosticsListResponse>(
      "diagnostics.list",
      { hostId },
      { timeoutMs: 10_000 },
    );
    if (seq !== diagSeq || (read(selectedHostAtom) || "local") !== hostId) return;
    if (res && typeof res.reportText === "string") {
      const count = Array.isArray(res.entries) ? res.entries.length : 0;
      cachedDiagByHost.set(hostId, { count, reportText: res.reportText });
      set(diagStateAtom, {
        hostId,
        loading: false,
        count,
        reportText: res.reportText,
      });
      return;
    }
  } catch {
  }
  if (seq === diagSeq && (read(selectedHostAtom) || "local") === hostId) {
    set(diagStateAtom, { ...read(diagStateAtom), hostId, loading: false });
  }
}

function buildFallbackDiagText(
  hostId: string,
  snap: V1PanelSnapshot | null,
  warnings: readonly string[],
): string {
  const header = [
    "=== OwlGate Diagnostics ===",
    `Generated: ${new Date().toISOString()}`,
    `Active Host: ${hostId} (CLI=${snap?.cliVersion ?? "unknown"})`,
    ...(snap?.localCliPath ? [`CLI Path: ${snap.localCliPath}`] : []),
    ...(snap?.connection ? [`Connection: ${snap.connection}`] : []),
    "",
  ];
  const notes = [
    ...warnings.map((w) => `[WARN] [models] ${w}`),
    ...(snap?.hostError ? [`[WARN] [host] ${snap.hostError}`] : []),
    ...(snap?.policy?.error ? [`[ERROR] [policy] ${snap.policy.error}`] : []),
  ];
  return [
    ...header,
    `--- Events (${notes.length}) ---`,
    ...(notes.length > 0 ? notes : ["(no events recorded)"]),
    "",
  ].join("\n");
}

async function loadGuidanceStatus(): Promise<void> {
  const hostId = read(selectedHostAtom) || "local";
  const seq = ++guidanceSeq;
  const prev = read(guidanceStateAtom);
  set(guidanceStateAtom, {
    hostId,
    loading: true,
    status: prev.hostId === hostId ? prev.status : null,
    error: null,
  });
  try {
    const res = await plugin.request<V1GuidanceStatusResponse>(
      "v1.guidance.status",
      { hostId },
      { timeoutMs: REQUEST_TIMEOUT_MS },
    );
    if (seq !== guidanceSeq || (read(selectedHostAtom) || "local") !== hostId) return;
    if (res?.ok && res.status) {
      set(guidanceStateAtom, { hostId, loading: false, status: res.status, error: null });
    } else {
      set(guidanceStateAtom, {
        hostId,
        loading: false,
        status: null,
        error: res?.error ?? "读取 Agent 自动提醒状态失败",
      });
    }
  } catch (err) {
    if (seq !== guidanceSeq || (read(selectedHostAtom) || "local") !== hostId) return;
    set(guidanceStateAtom, {
      hostId,
      loading: false,
      status: null,
      error: err instanceof Error ? err.message : "读取 Agent 自动提醒状态失败",
    });
  }
}

async function loadModels(force = false): Promise<void> {
  const hostId = read(selectedHostAtom) || "local";
  const seq = ++modelsSeq;
  const prevState = read(modelsStateAtom);
  set(modelsStateAtom, {
    hostId,
    loading: true,
    fetchedAt: prevState.hostId === hostId ? prevState.fetchedAt : null,
    warnings: prevState.hostId === hostId ? prevState.warnings : [],
    error: null,
  });
  try {
    const res = await plugin.request<V1ModelsListResponse>(
      "v1.models.list",
      { hostId, force },
      { timeoutMs: REQUEST_TIMEOUT_MS },
    );
    if (seq !== modelsSeq || (read(selectedHostAtom) || "local") !== hostId) return;
    const list = Array.isArray(res?.models) ? res.models : [];
    const warnings = parseCatalogWarnings(res);
    const fetchedAt = Date.now();
    const error = warnings.length > 0 ? warnings.join("; ") : null;
    cachedModelsByHost.set(hostId, { models: list, fetchedAt, warnings, error });
    set(modelsAtom, list);
    set(modelsStateAtom, {
      hostId,
      loading: false,
      fetchedAt,
      warnings,
      error,
    });
  } catch (err) {
    if (seq !== modelsSeq || (read(selectedHostAtom) || "local") !== hostId) return;
    const msg = err instanceof Error ? err.message : "读取模型列表失败";
    set(modelsStateAtom, {
      hostId,
      loading: false,
      fetchedAt: Date.now(),
      warnings: [msg],
      error: msg,
    });
  }
}

async function refreshSnapshot(
  repoOverride?: string | null,
  force = false,
  opts: { readonly silent?: boolean; readonly maxAgeMs?: number } = {},
): Promise<V1PanelSnapshot | null> {
  clearAutoFollowRefreshTimer();
  const hostId = read(selectedHostAtom) || "local";
  const seq = ++snapshotSeq;
  set(refreshingAtom, true);
  const existingSnap = read(snapshotAtom);
  if (!opts.silent && (!existingSnap || (existingSnap.hostId && existingSnap.hostId !== hostId))) {
    set(loadingAtom, true);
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
      { timeoutMs: REQUEST_TIMEOUT_MS },
    );
    if (seq !== snapshotSeq || (read(selectedHostAtom) || "local") !== hostId) return null;
    if (snap) applySnapshot(snap, false);
    if (force && isSettingsTabActive()) {
      const curScope = read(settingsScopeAtom) || GLOBAL_SCOPE;
      if (!(curScope === GLOBAL_SCOPE && snap?.globalPolicy)) {
        await loadScopedPolicy(curScope, { preserveDirty: true });
      }
    }
    return snap ?? null;
  } catch (err) {
    if (seq !== snapshotSeq || (read(selectedHostAtom) || "local") !== hostId) return null;
    const msg = err instanceof Error ? err.message : "加载 OwlGate 状态失败";
    const cur = read(snapshotAtom);
    if (cur && (!cur.hostId || cur.hostId === hostId)) {
      if (!opts.silent) {
        set(staleSnapshotAtom, true);
        set(liveSnapshotAtom, false);
        set(lastFetchErrorAtom, msg);
        scheduleStaleDeadline(cur, true);
      }
    } else if (!opts.silent) {
      set(noticeAtom, { tone: "danger", text: msg });
    }
    return null;
  } finally {
    if (seq === snapshotSeq) {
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
    if (switchSeq !== hostSwitchSeq || (read(selectedHostAtom) || "local") !== target) return;
    const liveSnap = await refreshSnapshot(repoRoot, false, {
      maxAgeMs: SNAPSHOT_FRESHNESS_TTL_MS,
      ...(silent ? { silent: true } : {}),
    });
    if (switchSeq !== hostSwitchSeq || (read(selectedHostAtom) || "local") !== target) return;
    if (isSettingsTabActive()) {
      const curScope = read(settingsScopeAtom) || GLOBAL_SCOPE;
      const liveReady = Boolean(liveSnap && !liveSnap.cliMissing && !liveSnap.dataStale);
      if (curScope === GLOBAL_SCOPE) {
        if (liveReady && !liveSnap?.globalPolicy) void loadScopedPolicy(GLOBAL_SCOPE);
        else if (!liveReady) set(scopedLoadingAtom, false);
      } else if (liveReady) {
        void loadScopedPolicy(curScope);
      } else {
        set(scopedLoadingAtom, false);
      }
      const nextTab = normalizeSettingsTab(read(settingsTabAtom));
      if (nextTab === "review") void loadModels(false);
      else if (nextTab === "system") {
        void loadDiagnostics();
        void loadGuidanceStatus();
      }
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

async function switchHost(
  nextHost: string,
  opts: {
    readonly manual?: boolean;
    readonly auto?: boolean;
    readonly repoRoot?: string | null;
    readonly worktreePath?: string | null;
    readonly displayName?: string | null;
  } = {},
): Promise<void> {
  const target = nextHost.trim() || "local";
  const wtPath = opts.worktreePath ?? opts.repoRoot ?? null;
  const curHost = read(selectedHostAtom) || "local";
  const curSnap = read(snapshotAtom);

  // Cross-host auto-follow while any unsaved Settings draft exists (including when viewing Reviewer or Oracle):
  // preserve dirty draft, host, scope, edit baseline, activeWorktreeAtom, and any pending refresh on curHost!
  if (opts.auto && target !== curHost && read(draftDirtyAtom)) {
    set(noticeAtom, {
      tone: "warning",
      text: "当前设置页有未保存修改，已暂停自动切换主机；请先保存或撤销",
    });
    return;
  }

  const prevPendingRefresh = pendingAutoFollowRefresh;
  clearAutoFollowRefreshTimer();

  if (opts.manual) {
    set(activeWorktreeAtom, null);
    set(showAllWorktreesAtom, false);
  } else if (opts.auto) {
    set(showAllWorktreesAtom, false);
    if (wtPath) {
      const hintSnap = curSnap?.hostId === target ? curSnap : panelSnapshotCacheByHost.get(target)?.snapshot ?? null;
      set(activeWorktreeAtom, {
        hostId: target,
        path: wtPath,
        displayName: resolveWorktreeDisplayName(wtPath, opts.displayName, hintSnap),
      });
    } else {
      set(activeWorktreeAtom, null);
    }
  }

  // Same-host switch: 0 status requests on list tabs (unless a debounced host refresh is still pending); on Settings repo scope, update scope or reconcile linked-worktree sibling.
  if (target === curHost && curSnap?.hostId === target) {
    const hasPendingRefresh = Boolean(
      prevPendingRefresh &&
        prevPendingRefresh.hostId === target &&
        prevPendingRefresh.switchSeq === hostSwitchSeq,
    );
    const nextPendingRepoRoot = opts.repoRoot ?? prevPendingRefresh?.repoRoot ?? null;
    let handledPendingRefresh = false;
    const preservePendingRefresh = (repoRootForSync: string | null): void => {
      if (!prevPendingRefresh) return;
      if (opts.manual) {
        void runPostHostSwitchSync(
          target,
          prevPendingRefresh.switchSeq,
          repoRootForSync,
          prevPendingRefresh.silent,
        );
      } else if (prevPendingRefresh.awaitingCache) {
        pendingAutoFollowRefresh = {
          hostId: target,
          switchSeq: prevPendingRefresh.switchSeq,
          repoRoot: repoRootForSync,
          silent: prevPendingRefresh.silent,
          awaitingCache: true,
        };
      } else {
        scheduleAutoFollowRefresh(
          target,
          prevPendingRefresh.switchSeq,
          repoRootForSync,
          prevPendingRefresh.silent,
        );
      }
    };

    if (opts.auto && opts.repoRoot) {
      set(selectedRepoAtom, opts.repoRoot);
      const inSettingsNow = isSettingsTabActive();
      const curScope = read(settingsScopeAtom) || GLOBAL_SCOPE;
      if (inSettingsNow && curScope !== GLOBAL_SCOPE && !read(draftDirtyAtom)) {
        const normRepo = normalizeScopePath(opts.repoRoot);
        const isHiddenTarget = Boolean(
          curSnap.hiddenRepoPaths?.some(
            (h) => h === opts.repoRoot || normalizeScopePath(h) === normRepo,
          ),
        );
        const aliasedRepo = curSnap.repos?.find((r) =>
          r.aliasPaths?.some((a) => a === opts.repoRoot || normalizeScopePath(a) === normRepo),
        );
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
            if (!hasPendingRefresh) {
              void loadScopedPolicy(GLOBAL_SCOPE);
            } else {
              ++scopedSeq;
            }
          }
        } else if (aliasedRepo) {
          const normCurScope = normalizeScopePath(curScope);
          const sameProject =
            curScope === aliasedRepo.path ||
            normCurScope === normalizeScopePath(aliasedRepo.path) ||
            Boolean(
              aliasedRepo.aliasPaths?.some((a) => a === curScope || normalizeScopePath(a) === normCurScope),
            );
          const curScoped = read(scopedPolicyAtom);
          const scopedLoadedForProject = Boolean(
            sameProject &&
              !read(scopedLoadingAtom) &&
              curScoped &&
              curScoped.hostId === target &&
              (curScoped.scopeKey === aliasedRepo.path ||
                normalizeScopePath(curScoped.scopeKey) === normalizeScopePath(aliasedRepo.path)),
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
              if ((read(selectedHostAtom) || "local") !== target || reqScopedSeq !== scopedSeq) return;
              const resolvedScope = read(settingsScopeAtom) || GLOBAL_SCOPE;
              const liveReady = Boolean(liveSnap && !liveSnap.cliMissing && !liveSnap.dataStale);
              if (liveReady && isSettingsTabActive()) {
                if (resolvedScope === GLOBAL_SCOPE) {
                  if (!liveSnap?.globalPolicy) {
                    void loadScopedPolicy(GLOBAL_SCOPE);
                  } else {
                    set(scopedLoadingAtom, false);
                  }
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

    if (hasPendingRefresh && prevPendingRefresh && !handledPendingRefresh) {
      preservePendingRefresh(nextPendingRepoRoot);
    }
    return;
  }

  const switchSeq = ++hostSwitchSeq;
  const seq = ++snapshotSeq;
  const inSettings = isSettingsTabActive();
  const sTab = normalizeSettingsTab(read(settingsTabAtom));
  const prevScope = read(settingsScopeAtom) || GLOBAL_SCOPE;
  const syncAutoRepoScope = Boolean(
    opts.auto && inSettings && prevScope !== GLOBAL_SCOPE && !read(draftDirtyAtom) && opts.repoRoot,
  );
  const nextScope = syncAutoRepoScope && opts.repoRoot ? opts.repoRoot : GLOBAL_SCOPE;

  set(selectedHostAtom, target);
  set(selectedRepoAtom, opts.repoRoot ?? "");
  syncWorkerActiveHost(target, opts.repoRoot);
  set(settingsScopeAtom, nextScope);
  set(pendingScopeAtom, null);
  set(scopedLoadingAtom, syncAutoRepoScope);
  set(scopedPolicyAtom, null);
  set(noticeAtom, null);
  set(conflictRetryAtom, null);
  set(lastFetchErrorAtom, null);
  set(draftDirtyAtom, false);
  set(draftBaselineAtom, null);
  set(openPickerAtom, null);
  set(pickerQueryAtom, "");

  const panelCachedModels = cachedModelsByHost.get(target);
  if (panelCachedModels) {
    set(modelsAtom, panelCachedModels.models);
    set(modelsStateAtom, {
      hostId: target,
      loading: false,
      fetchedAt: panelCachedModels.fetchedAt,
      warnings: panelCachedModels.warnings,
      error: panelCachedModels.error,
    });
  } else {
    set(modelsAtom, []);
    set(modelsStateAtom, { hostId: null, loading: false, fetchedAt: null, warnings: [], error: null });
  }
  const panelCachedDiag = cachedDiagByHost.get(target);
  set(
    diagStateAtom,
    panelCachedDiag
      ? { hostId: target, loading: false, count: panelCachedDiag.count, reportText: panelCachedDiag.reportText }
      : { hostId: target, loading: false, count: 0, reportText: "" },
  );
  set(guidanceStateAtom, { hostId: target, loading: false, status: null, error: null });

  // Fast path: panel already holds a fresh live snapshot within Freshness TTL -> 0 remote requests!
  // On main view or global Settings scope, `status --all` already holds all worktrees & globalPolicy for the host.
  const panelCachedEntry = panelSnapshotCacheByHost.get(target);
  const repoPolicyMustMatch = Boolean(inSettings && nextScope !== GLOBAL_SCOPE && opts.repoRoot);
  const panelCacheFresh = Boolean(
    panelCachedEntry &&
      panelCachedEntry.liveAtMs !== null &&
      Date.now() - panelCachedEntry.liveAtMs >= 0 &&
      Date.now() - panelCachedEntry.liveAtMs < SNAPSHOT_FRESHNESS_TTL_MS &&
      !panelCachedEntry.snapshot.dataStale &&
      !panelCachedEntry.snapshot.cliMissing &&
      !panelCachedEntry.snapshot.hostError &&
      (!repoPolicyMustMatch || panelCachedEntry.snapshot.repoRoot === opts.repoRoot),
  );
  if (panelCacheFresh && panelCachedEntry) {
    applySnapshot(panelCachedEntry.snapshot, false, { stale: false, fromCache: true });
    if (opts.repoRoot) set(selectedRepoAtom, opts.repoRoot);
    set(loadingAtom, false);
    set(refreshingAtom, false);
    if (inSettings) {
      const resolvedScope = read(settingsScopeAtom) || GLOBAL_SCOPE;
      if (resolvedScope !== GLOBAL_SCOPE) {
        void loadScopedPolicy(resolvedScope);
      } else if (!panelCachedEntry.snapshot.globalPolicy) {
        void loadScopedPolicy(GLOBAL_SCOPE);
      } else {
        set(scopedLoadingAtom, false);
      }
      if (sTab === "review" && needsModelRefresh(target)) void loadModels(false);
      else if (sTab === "system") {
        void loadDiagnostics();
        void loadGuidanceStatus();
      }
    }
    return;
  }

  const warmNonStalePanelSnap =
    panelCachedEntry &&
    panelCachedEntry.liveAtMs !== null &&
    !panelCachedEntry.snapshot.dataStale &&
    !panelCachedEntry.snapshot.cliMissing &&
    !panelCachedEntry.snapshot.hostError &&
    (!opts.repoRoot || panelCachedEntry.snapshot.repoRoot === opts.repoRoot)
      ? panelCachedEntry.snapshot
      : null;

  if (warmNonStalePanelSnap) {
    applySnapshot(warmNonStalePanelSnap, false, { stale: false, fromCache: true });
    set(loadingAtom, false);
    set(refreshingAtom, true);
  } else {
    set(staleSnapshotAtom, true);
    set(liveSnapshotAtom, false);
    set(refreshingAtom, true);
  }
  const silentLiveSync = Boolean(warmNonStalePanelSnap);
  if (opts.auto) {
    pendingAutoFollowRefresh = {
      hostId: target,
      switchSeq,
      repoRoot: opts.repoRoot ?? null,
      silent: silentLiveSync,
      awaitingCache: true,
    };
  }
  const wantCachedModels = inSettings && sTab === "review" && !panelCachedModels;
  let cached: V1PanelSnapshot | null = warmNonStalePanelSnap;
  let cachedModelsRes: V1ModelsListResponse | null = null;
  const cachedReq = { hostId: target, ...(opts.repoRoot ? { repoRoot: opts.repoRoot } : {}), cachedOnly: true };
  try {
    if (!warmNonStalePanelSnap && wantCachedModels) {
      [cached, cachedModelsRes] = await Promise.all([
        plugin
          .request<V1PanelSnapshot | null>("v1.snapshot", cachedReq, { timeoutMs: 3_000 })
          .catch(() => null),
        plugin
          .request<V1ModelsListResponse | null>(
            "v1.models.list",
            { hostId: target, cachedOnly: true },
            { timeoutMs: 3_000 },
          )
          .catch(() => null),
      ]);
    } else if (!warmNonStalePanelSnap) {
      cached = await plugin.request<V1PanelSnapshot | null>(
        "v1.snapshot",
        cachedReq,
        { timeoutMs: 3_000 },
      );
    } else if (wantCachedModels) {
      cachedModelsRes = await plugin
        .request<V1ModelsListResponse | null>(
          "v1.models.list",
          { hostId: target, cachedOnly: true },
          { timeoutMs: 3_000 },
        )
        .catch(() => null);
    }
  } catch {
    if (!warmNonStalePanelSnap) cached = null;
  }
  if (switchSeq !== hostSwitchSeq || seq !== snapshotSeq || (read(selectedHostAtom) || "local") !== target) return;
  if (cachedModelsRes && cachedModelsRes.cached && Array.isArray(cachedModelsRes.models)) {
    const warnings = parseCatalogWarnings(cachedModelsRes);
    const error = warnings.length > 0 ? warnings.join("; ") : null;
    const entry = { models: cachedModelsRes.models, fetchedAt: null, warnings, error };
    cachedModelsByHost.set(target, entry);
    set(modelsAtom, cachedModelsRes.models);
    set(modelsStateAtom, { hostId: target, loading: false, fetchedAt: null, warnings, error });
  }
  if (!warmNonStalePanelSnap) {
    if (cached && (!opts.repoRoot || cached.repoRoot === opts.repoRoot)) {
      applySnapshot(cached, false, { stale: true, fromCache: true });
      set(loadingAtom, false);
    } else {
      set(snapshotAtom, null);
      set(loadingAtom, true);
    }
  }
  if (inSettings && sTab === "system") {
    if (!panelCachedDiag) void loadDiagnostics();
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
    scheduleAutoFollowRefresh(target, switchSeq, finalRepoRoot, silentLiveSync);
    return;
  }
  await runPostHostSwitchSync(target, switchSeq, opts.repoRoot ?? null, silentLiveSync);
}

async function handleJump(target: {
  readonly sessionId: string | null;
  readonly terminalHandle: string | null;
  readonly worktreePath: string;
  readonly agent: string | null;
  readonly startedAt: string;
}): Promise<void> {
  set(noticeAtom, null);
  try {
    const hostId = read(selectedHostAtom) || "local";
    const res = await plugin.request<V1JumpResult>("v1.jump", { ...target, hostId });
    if (!res?.ok && res?.message) {
      set(noticeAtom, { tone: res.mode === "error" ? "danger" : "warning", text: res.message });
    } else if (res?.ok && res?.message) {
      set(noticeAtom, { tone: "neutral", text: res.message });
    }
  } catch (err) {
    set(noticeAtom, {
      tone: "danger",
      text: err instanceof Error ? err.message : "跳转会话失败",
    });
  }
}

async function runHostAction(
  key: string,
  method: string,
  payload: Record<string, unknown>,
  fallbackOk: string,
  timeoutMs = REQUEST_TIMEOUT_MS,
): Promise<boolean> {
  const actionHost = read(selectedHostAtom) || "local";
  set(pendingActionAtom, key);
  set(noticeAtom, null);
  try {
    const res = await plugin.request<V1ActionResult>(
      method,
      { hostId: actionHost, ...payload },
      { timeoutMs },
    );
    if ((read(selectedHostAtom) || "local") !== actionHost) {
      if (res?.snapshot) {
        applySnapshot(res.snapshot, true);
      }
      return Boolean(res?.ok);
    }
    if (res?.snapshot) {
      applySnapshot(res.snapshot, false);
    }
    if (res?.ok) {
      set(noticeAtom, { tone: "success", text: res.message ?? fallbackOk });
      return true;
    }
    set(noticeAtom, { tone: "danger", text: res?.error ?? res?.message ?? "操作失败" });
    return false;
  } catch (err) {
    if ((read(selectedHostAtom) || "local") === actionHost) {
      set(noticeAtom, {
        tone: "danger",
        text: err instanceof Error ? err.message : "操作失败",
      });
    }
    return false;
  } finally {
    if (read(pendingActionAtom) === key) set(pendingActionAtom, null);
  }
}

function parsePositiveInt(raw: string): number | null {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const n = Number.parseInt(trimmed, 10);
  return Number.isSafeInteger(n) && n >= 1 ? n : null;
}

function sameCandidates(a: readonly CandidateDraft[], b: readonly PolicyCandidateView[]): boolean {
  if (a.length !== b.length) return false;
  return a.every((c, i) => {
    const o = b[i]!;
    return c.agent.trim() === o.agent && c.model.trim() === o.model && c.effort === (o.effort ?? "high") && (c.enabled !== false) === (o.enabled !== false);
  });
}

function validateConfigDraft(
  baseline: PolicySummaryView | null,
): { readonly ok: true; readonly patch: PolicySavePatch; readonly hasChanges: boolean } | { readonly ok: false; readonly reason: string } {
  const oracle = read(draftOracleAtom);
  const reviewer = read(draftReviewerAtom);
  if (reviewer.some((c) => !c.agent.trim() || !c.model.trim())) return { ok: false, reason: "每个 Reviewer 候选都需要选择模型" };
  if (oracle.some((c) => !c.agent.trim() || !c.model.trim())) return { ok: false, reason: "每个 Oracle 候选都需要选择模型" };
  const arbitrateAfter = parsePositiveInt(read(draftArbitrateAfterAtom));
  const maxRounds = parsePositiveInt(read(draftMaxRoundsAtom));
  const rotateRounds = parsePositiveInt(read(draftRotateRoundsAtom));
  const rotateTokens = parsePositiveInt(read(draftRotateTokensAtom));
  if (arbitrateAfter === null || maxRounds === null || rotateRounds === null || rotateTokens === null) {
    return { ok: false, reason: "轮数和 Token 阈值必须是正整数" };
  }
  if (maxRounds < arbitrateAfter) return { ok: false, reason: "轮数上限不能小于自动仲裁轮数" };

  const enforce = read(draftEnforceAtom);
  const revFam = read(draftReviewerFamilyAtom);
  const oraFam = read(draftOracleFamilyAtom);
  const baseRevFam = normalizeFamilyMode(baseline?.crossFamily?.reviewer ?? baseline?.review?.reviewer_family ?? baseline?.reviewerFamily);
  const baseOraFam = normalizeFamilyMode(baseline?.crossFamily?.oracle ?? "prefer_cross");
  const rolesPatch: { oracle?: readonly CandidateDraft[]; reviewer?: readonly CandidateDraft[] } = {};
  const mapCands = (list: readonly CandidateDraft[]): CandidateDraft[] =>
    list.map((c) => ({ agent: c.agent.trim(), model: c.model.trim(), effort: c.effort, ...(c.enabled === false ? { enabled: false } : {}) }));
  if (!baseline || !sameCandidates(oracle, baseline.oracleCandidates)) rolesPatch.oracle = mapCands(oracle);
  if (!baseline || !sameCandidates(reviewer, baseline.reviewerCandidates)) rolesPatch.reviewer = mapCands(reviewer);
  const cfPatch: { reviewer?: ReviewerFamilyMode; oracle?: ReviewerFamilyMode } = {};
  if (!baseline || revFam !== baseRevFam) cfPatch.reviewer = revFam;
  if (!baseline || oraFam !== baseOraFam) cfPatch.oracle = oraFam;
  const revPatch: Record<string, number> = {};
  const numDiffs: readonly [string, number, number | undefined][] = [
    ["arbitrate_after", arbitrateAfter, baseline?.review?.arbitrate_after],
    ["max_rounds", maxRounds, baseline?.review?.max_rounds],
    ["rotate_after_rounds", rotateRounds, baseline?.review?.rotate_after_rounds],
    ["rotate_after_tokens", rotateTokens, baseline?.review?.rotate_after_tokens],
  ];
  for (const [k, nextVal, prevVal] of numDiffs) if (!baseline || nextVal !== prevVal) revPatch[k] = nextVal;
  const patch: PolicySavePatch = {
    ...(!baseline || enforce !== baseline.enforce ? { enforce } : {}),
    ...(Object.keys(rolesPatch).length > 0 ? { roles: rolesPatch } : {}),
    ...(Object.keys(cfPatch).length > 0 ? { cross_family: cfPatch } : {}),
    ...(Object.keys(revPatch).length > 0 ? { review: revPatch } : {}),
  };
  return { ok: true, patch, hasChanges: Object.keys(patch).length > 0 };
}

function filterModels(
  catalog: readonly ModelOptionView[],
  agent: string,
  query: string,
): readonly ModelOptionView[] {
  const q = query.trim().toLowerCase();
  if (!q) return sortModels(catalog.filter((m) => m.agent === agent));
  return sortModels(
    catalog.filter((m) => {
      const aLabel = (AGENT_LABELS[m.agent] ?? m.agent).toLowerCase();
      return (
        m.agent.toLowerCase().includes(q) ||
        aLabel.includes(q) ||
        m.model.toLowerCase().includes(q) ||
        m.family.toLowerCase().includes(q) ||
        modelDisplayName(m).toLowerCase().includes(q)
      );
    }),
  );
}

async function syncFollowWorkspaceNow(): Promise<void> {
  if (!read(followWorkspaceAtom)) return;
  try {
    const wsHost = await plugin.request<V1WorkspaceHostResponse | null>(
      "v1.workspaceHost",
      {},
      { timeoutMs: 5_000 },
    );
    if (!read(followWorkspaceAtom)) return;
    if (wsHost?.hostId && !wsHost.unresolved && wsHost.workspaceId) {
      await switchHost(wsHost.hostId, {
        manual: false,
        auto: true,
        repoRoot: wsHost.repoRoot,
        worktreePath: wsHost.worktreePath ?? wsHost.repoRoot ?? null,
        displayName: wsHost.displayName ?? null,
      });
    }
  } catch {
  }
}

async function initPanel(): Promise<void> {
  let initRepoRoot: string | null = null;
  if (read(followWorkspaceAtom)) {
    try {
      const wsHost = await plugin.request<V1WorkspaceHostResponse | null>(
        "v1.workspaceHost",
        {},
        { timeoutMs: 5_000 },
      );
      if (read(followWorkspaceAtom) && wsHost?.hostId && !wsHost.unresolved && wsHost.workspaceId) {
        const prevHost = read(selectedHostAtom) || "local";
        const hostChanged = wsHost.hostId !== prevHost;
        if (hostChanged) {
          set(selectedHostAtom, wsHost.hostId);
        }
        if (wsHost.repoRoot) {
          initRepoRoot = wsHost.repoRoot;
          set(selectedRepoAtom, wsHost.repoRoot);
        }
        const curScope = read(settingsScopeAtom) || GLOBAL_SCOPE;
        if (curScope !== GLOBAL_SCOPE) {
          if (wsHost.repoRoot) {
            set(settingsScopeAtom, wsHost.repoRoot);
          } else if (hostChanged) {
            set(settingsScopeAtom, GLOBAL_SCOPE);
          }
        }
        const wtPath = wsHost.worktreePath ?? wsHost.repoRoot ?? null;
        if (wtPath) {
          set(activeWorktreeAtom, {
            hostId: wsHost.hostId,
            path: wtPath,
            displayName: resolveWorktreeDisplayName(wtPath, wsHost.displayName, null),
          });
          set(showAllWorktreesAtom, false);
        }
      }
    } catch {
    }
  }
  const initHost = read(selectedHostAtom) || "local";
  if (initHost !== "local") {
    try {
      const cached = await plugin.request<V1PanelSnapshot | null>(
        "v1.snapshot",
        { hostId: initHost, ...(initRepoRoot ? { repoRoot: initRepoRoot } : {}), cachedOnly: true },
        { timeoutMs: 3_000 },
      );
      if (
        cached &&
        (read(selectedHostAtom) || "local") === initHost &&
        (!initRepoRoot || cached.repoRoot === initRepoRoot)
      ) {
        applySnapshot(cached, false, { stale: true, fromCache: true });
      }
    } catch {
    }
  }
  const liveRepoOverride = (read(selectedHostAtom) || "local") === initHost ? (initRepoRoot ?? undefined) : undefined;
  const liveSnap = await refreshSnapshot(liveRepoOverride, false);
  if (isSettingsTabActive()) {
    const curScope = read(settingsScopeAtom) || GLOBAL_SCOPE;
    const liveReady = Boolean(liveSnap && !liveSnap.cliMissing && !liveSnap.dataStale);
    if (liveReady && !(curScope === GLOBAL_SCOPE && liveSnap?.globalPolicy)) {
      void loadScopedPolicy(curScope);
    }
    const sTab = normalizeSettingsTab(read(settingsTabAtom));
    if (sTab === "review") void loadModels(false);
    else if (sTab === "system") {
      void loadDiagnostics();
      void loadGuidanceStatus();
    }
  }
}

function BrandIcon(props: { readonly src: string | null; readonly size?: number }) {
  if (!props.src) return null;
  const px = props.size ?? 16;
  return (
    <Box width={px} height={px} shrink={false} align="center" justify="center">
      <Image src={props.src} alt="" size="full" fit="contain" />
    </Box>
  );
}

/** Unified status pill rendered with Box surface + border tokens so every status tone shares one visual weight. */
function StatusPill(props: { readonly tone: Tone; readonly label: string }) {
  const isNeutral = props.tone === "neutral";
  return (
    <Box
      direction="row"
      align="center"
      shrink={false}
      paddingX="sm"
      paddingY="none"
      radius="full"
      border={isNeutral ? true : props.tone}
      background={isNeutral ? "muted" : props.tone}
    >
      <Text size="xs" weight="medium" tone={props.tone}>
        {props.label}
      </Text>
    </Box>
  );
}

/** Compact square-rounded metadata chip for record types (方案/决策/仲裁) and round tags (R1/同家族). */
function KindTag(props: { readonly label: string; readonly tone?: Tone }) {
  const tone = props.tone ?? "neutral";
  const isNeutral = tone === "neutral";
  return (
    <Box
      direction="row"
      align="center"
      shrink={false}
      paddingX="xs"
      paddingY="none"
      radius="sm"
      border={isNeutral ? true : tone}
      background={isNeutral ? "muted" : tone}
    >
      <Text size="xs" weight="medium" tone={tone} muted={isNeutral}>
        {props.label}
      </Text>
    </Box>
  );
}

export function setup(ctx: PanelContext): void {
  panelVisibleAtom = ctx?.visible ?? null;
  const snapSub = plugin.on("v1.snapshot.updated", (payload) => {
    if (payload && typeof payload === "object") {
      applySnapshot(payload as V1PanelSnapshot, true);
    }
  });
  const hostSub = plugin.on("v1.workspaceHost.changed", (payload) => {
    if (!read(followWorkspaceAtom) || !payload || typeof payload !== "object") return;
    const ev = payload as V1WorkspaceHostResponse;
    if (!ev.hostId || ev.unresolved) return;
    void switchHost(ev.hostId, {
      manual: false,
      auto: true,
      repoRoot: ev.repoRoot,
      worktreePath: ev.worktreePath ?? ev.repoRoot ?? null,
      displayName: ev.displayName ?? null,
    });
  });
  ctx.subscriptions.push(snapSub, hostSub, {
    dispose: () => {
      clearStaleDeadlineTimer();
      clearAutoFollowRefreshTimer();
      clearKeepAliveTimer();
      panelVisibleAtom = null;
    },
  });
  void initPanel();
}

export default function Panel() {
  void read(staleClockTickAtom);
  if (panelVisibleAtom) {
    syncKeepAliveTimer(Boolean(read(panelVisibleAtom)));
  }
  const rawSnap = read(snapshotAtom);
  const hostId = read(selectedHostAtom) || "local";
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
  const repoPath = read(selectedRepoAtom) || snap?.repoRoot || "";
  const targetCliVersion = snap?.pluginVersion ?? null;
  const isDarkTheme = env?.theme?.colorScheme !== "light";

  const hosts = snap?.hosts && snap.hosts.length > 0 ? snap.hosts : read(knownHostsAtom);
  const currentHost = hosts.find((h) => h.hostId === hostId);
  const hostLabel =
    currentHost?.label ?? (hostId === "local" ? "本地" : hostId.replace(/^env:/, ""));
  const hostOptions = (
    hosts.some((h) => h.hostId === hostId)
      ? hosts
      : [{ hostId, label: hostLabel, kind: "environment" as const, reachable: true, stale: false }, ...hosts]
  ).map((h) => ({
    value: h.hostId,
    label: h.stale
      ? `${h.hostId === "local" ? "本地" : h.label}（离线）`
      : h.hostId === "local"
        ? "本地"
        : h.label,
  }));

  const rawRepos = snap?.repos ?? [];
  const rawRenderScope = read(settingsScopeAtom) || GLOBAL_SCOPE;
  const isRawRenderHidden = Boolean(
    rawRenderScope !== GLOBAL_SCOPE &&
      snap?.hiddenRepoPaths?.some(
        (h) => h === rawRenderScope || normalizeScopePath(h) === normalizeScopePath(rawRenderScope),
      ),
  );
  const keepDirtyRawScope = Boolean(
    !isRawRenderHidden &&
      read(draftDirtyAtom) &&
      read(draftScopeAtom) === rawRenderScope &&
      read(draftBaselineAtom)?.hostId === hostId,
  );
  const scopeKey = keepDirtyRawScope
    ? rawRenderScope
    : canonicalizeScopeKey(rawRenderScope, rawRepos, snap?.hiddenRepoPaths);
  const isGlobalScope = scopeKey === GLOBAL_SCOPE;
  const scopeRepoRoot = isGlobalScope ? null : scopeKey;
  const pendingScope = read(pendingScopeAtom);
  const overrideRepos = rawRepos.filter((r) => r.hasOverride === true);
  const otherRepos = rawRepos.filter((r) => r.hasOverride !== true);
  const scopeOptions: readonly { readonly value: string; readonly label: string }[] = [
    { value: GLOBAL_SCOPE, label: "全局默认" },
    ...overrideRepos.map((r) => ({ value: r.path, label: `${r.name}（有覆盖）` })),
    ...otherRepos.map((r) => ({ value: r.path, label: r.name })),
    ...(!isGlobalScope && !rawRepos.some((r) => r.path === scopeKey) ? [{ value: scopeKey, label: scopeKey }] : []),
  ];
  const scopedEntry = read(scopedPolicyAtom);
  const scopeLoading = read(scopedLoadingAtom);
  const scopeMatches = Boolean(scopedEntry && scopedEntry.hostId === hostId && scopedEntry.scopeKey === scopeKey);
  const livePol = scopeMatches ? scopedEntry!.policy : scopeLoading ? null : (snap?.policy ?? null);
  const isDirty = read(draftDirtyAtom) && read(draftScopeAtom) === scopeKey;
  const draftBase = read(draftBaselineAtom);
  const draftBaseMatches = Boolean(draftBase && draftBase.hostId === hostId && draftBase.scopeKey === scopeKey);
  const activePol = isDirty && draftBaseMatches ? draftBase!.policy : livePol;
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
    ? { tone: "warning", text: "连接中…" }
    : isStaleSnapshot && isRefreshing && !lastFetchErr && !snap.hostError
      ? { tone: "warning", text: "连接中…" }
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
  const reviewerFamilyDraft = read(draftReviewerFamilyAtom);
  const oracleFamilyDraft = read(draftOracleFamilyAtom);

  const markDraftDirty = () => {
    const curBase = read(draftBaselineAtom);
    if ((!curBase || curBase.hostId !== hostId || curBase.scopeKey !== scopeKey) && livePol) {
      set(draftBaselineAtom, { hostId, scopeKey, policy: livePol });
    }
    set(draftScopeAtom, scopeKey);
    set(draftDirtyAtom, true);
  };

  const updateCandidates = (
    role: RoleKey,
    fn: (prev: readonly CandidateDraft[]) => readonly CandidateDraft[],
  ) => {
    const targetAtom = role === "oracle" ? draftOracleAtom : draftReviewerAtom;
    set(targetAtom, fn(read(targetAtom)));
    markDraftDirty();
  };

  const fieldSourceDesc = (key: string, extra?: string): string | undefined => {
    const src = !isGlobalScope ? activePol?.fieldSources?.[key] : undefined;
    const tag = src === "repo" ? "仓库覆盖" : src === "global" ? "继承全局" : src === "default" ? "继承默认" : undefined;
    return [tag, extra].filter(Boolean).join(" · ") || undefined;
  };
  const fieldProps = (label: string, key: string, extra?: string): { readonly label: string; readonly description?: string } => {
    const desc = fieldSourceDesc(key, extra);
    return desc ? { label, description: desc } : { label };
  };

  const applyScopeSwitch = (nextScope: string) => {
    set(pendingScopeAtom, null);
    set(conflictRetryAtom, null);
    set(settingsScopeAtom, nextScope);
    set(draftDirtyAtom, false);
    set(draftBaselineAtom, null);
    set(openPickerAtom, null);
    set(pickerQueryAtom, "");
    if (nextScope === GLOBAL_SCOPE && snap?.globalPolicy && !isStaleSnapshot) {
      set(scopedPolicyAtom, { hostId, scopeKey: GLOBAL_SCOPE, policy: snap.globalPolicy });
      set(scopedLoadingAtom, false);
      syncDraftFromPolicy(snap.globalPolicy, GLOBAL_SCOPE, hostId);
      return;
    }
    set(scopedPolicyAtom, null);
    set(scopedLoadingAtom, true);
    void loadScopedPolicy(nextScope);
  };

  const resolveExpectHash = (layer: "global" | "repo"): string | undefined =>
    activePol?.hashes ? ((layer === "global" ? activePol.hashes.global : activePol.hashes.repo) ?? "absent") : undefined;

  const resolveExpectRepoPath = (): string | undefined => {
    if (!activePol) return undefined;
    if (activePol.layers !== undefined) return activePol.layers.repo ?? undefined;
    return activePol.source === "repo" && activePol.path ? activePol.path : undefined;
  };

  const runConfigMutation = async (key: string, method: string, payload: Record<string, unknown>, fallbackOk: string): Promise<boolean> => {
    const actionHost = read(selectedHostAtom) || "local";
    const actionScope = scopeKey;
    set(pendingActionAtom, key);
    set(noticeAtom, null);
    try {
      const res = await plugin.request<V1ActionResult>(method, { hostId: actionHost, ...payload }, { timeoutMs: REQUEST_TIMEOUT_MS });
      if ((read(selectedHostAtom) || "local") !== actionHost) {
        if (res?.snapshot && !(res.ok && res.snapshot.dataStale && !res.policy)) {
          applySnapshot(res.snapshot, true);
        }
        return Boolean(res?.ok);
      }
      const snapFresh = Boolean(res?.snapshot && !res.snapshot.dataStale && !res.snapshot.cliMissing);
      const scopeBeforeSnap = read(settingsScopeAtom) || GLOBAL_SCOPE;
      if (res?.snapshot) {
        if (res.ok && res.snapshot.dataStale && !res.policy) {
          set(staleSnapshotAtom, true);
          set(liveSnapshotAtom, false);
          if (res.snapshot.hostError) set(lastFetchErrorAtom, res.snapshot.hostError);
        } else {
          applySnapshot(res.snapshot, false);
        }
      }
      const nextRepos = res?.snapshot?.repos ?? read(snapshotAtom)?.repos ?? [];
      const nextHidden = res?.snapshot?.hiddenRepoPaths ?? read(snapshotAtom)?.hiddenRepoPaths;
      const resolvedActionScope = canonicalizeScopeKey(actionScope, nextRepos, nextHidden);
      const curAfterSnap = read(settingsScopeAtom) || GLOBAL_SCOPE;
      const sameScope =
        scopeBeforeSnap === actionScope &&
        (curAfterSnap === actionScope || curAfterSnap === resolvedActionScope);
      const nextPol =
        res?.policy ??
        (snapFresh
          ? actionScope === GLOBAL_SCOPE
            ? res?.snapshot?.globalPolicy
            : res?.snapshot?.repoRoot === actionScope
              ? res?.snapshot?.policy
              : undefined
          : undefined);
      if (res?.conflict) {
        if (sameScope) {
          set(draftDirtyAtom, false);
          set(draftBaselineAtom, null);
          set(pendingScopeAtom, null);
          if (curAfterSnap !== resolvedActionScope) {
            set(settingsScopeAtom, resolvedActionScope);
          }
          if (
            method === "v1.config.save" &&
            payload["patch"] &&
            typeof payload["patch"] === "object" &&
            !res.error?.includes("策略目标文件已变更")
          ) {
            set(conflictRetryAtom, {
              hostId: actionHost,
              scopeKey: resolvedActionScope,
              patch: payload["patch"] as PolicySavePatch,
            });
          } else {
            set(conflictRetryAtom, null);
          }
          if (nextPol) {
            set(scopedPolicyAtom, { hostId: actionHost, scopeKey: resolvedActionScope, policy: nextPol });
            syncDraftFromPolicy(nextPol, resolvedActionScope, actionHost);
          } else {
            set(scopedPolicyAtom, null);
            void loadScopedPolicy(resolvedActionScope);
          }
        }
        set(noticeAtom, { tone: "warning", text: res.error ?? "文件已被其他地方修改，已重新读取" });
        return false;
      }
      if (res?.ok) {
        set(conflictRetryAtom, null);
        if (sameScope) {
          if (nextPol) { set(scopedPolicyAtom, { hostId: actionHost, scopeKey: actionScope, policy: nextPol }); syncDraftFromPolicy(nextPol, actionScope, actionHost); }
          else { set(draftDirtyAtom, false); set(draftBaselineAtom, null); }
          set(openPickerAtom, null);
        }
        set(noticeAtom, { tone: "success", text: res.message ?? fallbackOk });
        return true;
      }
      set(noticeAtom, { tone: "danger", text: res?.error ?? res?.message ?? "操作失败" });
      return false;
    } catch (err) {
      if ((read(selectedHostAtom) || "local") === actionHost) set(noticeAtom, { tone: "danger", text: err instanceof Error ? err.message : "操作失败" });
      return false;
    } finally {
      if (read(pendingActionAtom) === key) set(pendingActionAtom, null);
    }
  };

  const handleSaveConfig = async () => {
    if (scopeLoading || !activePol || !draftCheck.ok || !draftCheck.hasChanges) return;
    const expectHash = resolveExpectHash(isGlobalScope ? "global" : "repo");
    const expectPath = isGlobalScope ? undefined : resolveExpectRepoPath();
    await runConfigMutation(
      "save-config",
      "v1.config.save",
      {
        scope: isGlobalScope ? "global" : "repo",
        ...(scopeRepoRoot ? { repoRoot: scopeRepoRoot } : {}),
        ...(expectHash !== undefined ? { expectHash } : {}),
        ...(expectPath ? { expectPath } : {}),
        patch: draftCheck.patch,
      },
      "配置已保存",
    );
  };

  const handleUnsetKeys = (keys: readonly string[]) => {
    if (!scopeRepoRoot || isDirty || scopeLoading) return;
    const expectHash = resolveExpectHash("repo");
    const expectPath = resolveExpectRepoPath();
    void runConfigMutation(
      "unset-config",
      "v1.config.unset",
      {
        scope: "repo",
        repoRoot: scopeRepoRoot,
        keys,
        ...(expectHash !== undefined ? { expectHash } : {}),
        ...(expectPath ? { expectPath } : {}),
      },
      "已恢复继承全局设置",
    );
  };

  const handlePromoteKeys = (keys: readonly string[]) => {
    if (!scopeRepoRoot || isDirty || scopeLoading) return;
    const expectRepoHash = resolveExpectHash("repo");
    const expectGlobalHash = resolveExpectHash("global");
    const expectRepoPath = resolveExpectRepoPath();
    void runConfigMutation(
      "promote-config",
      "v1.config.promote",
      {
        repoRoot: scopeRepoRoot,
        keys,
        ...(expectRepoHash !== undefined ? { expectRepoHash } : {}),
        ...(expectGlobalHash !== undefined ? { expectGlobalHash } : {}),
        ...(expectRepoPath ? { expectRepoPath } : {}),
      },
      "已设为全局默认并清理仓库覆盖",
    );
  };

  const renderFieldActions = (keys: readonly string[], disabled: boolean, label?: string) => {
    if (isGlobalScope || !keys.some((k) => activePol?.fieldSources?.[k] === "repo")) return null;
    const actionDisabled = disabled || isDirty || scopeLoading;
    const tip = isDirty ? "请先保存或撤销当前修改" : undefined;
    const buttons = (
      <Row gap="xs">
        <Button size="xs" variant="ghost" disabled={actionDisabled} {...(tip ? { tooltip: tip } : {})} onPress={() => handleUnsetKeys(keys)}>恢复继承</Button>
        <Button size="xs" variant="ghost" disabled={actionDisabled} {...(tip ? { tooltip: tip } : {})} onPress={() => handlePromoteKeys(keys)}>设为全局默认</Button>
      </Row>
    );
    if (!label) return buttons;
    return (
      <Row justify="between" align="center" gap="xs">
        <Box shrink={false}><Text size="xs" muted>{label}</Text></Box>
        {buttons}
      </Row>
    );
  };

  const handleInstallCli = (opts?: { readonly reinstall?: boolean }) => {
    void runHostAction(
      opts?.reinstall ? "reinstall-cli" : "install-cli",
      "v1.installCli",
      {
        ...(opts?.reinstall ? { reinstall: true } : {}),
        ...(repoPath ? { repoRoot: repoPath } : {}),
      },
      opts?.reinstall ? "CLI 已重装" : "CLI 已更新",
      INSTALL_REQUEST_TIMEOUT_MS,
    ).then(() => {
      if (isSettingsTabActive() && normalizeSettingsTab(read(settingsTabAtom)) === "system") {
        void loadDiagnostics();
      }
    });
  };

  const handleCheckUpdate = () => {
    void runHostAction(
      "check-update",
      "v1.checkUpdate",
      { ...(repoPath ? { repoRoot: repoPath } : {}) },
      "检查完成",
    ).then(() => {
      void loadDiagnostics();
    });
  };

  const getCurrentDiagText = () =>
    (diag.hostId === hostId && diag.reportText ? diag.reportText : "") ||
    buildFallbackDiagText(hostId, snap, mState.warnings);

  const copyTextWithNotice = (text: string, okText: string) => {
    void plugin.request<{ readonly ok: boolean }>("diagnostics.copy", { text }, { timeoutMs: 10_000 })
      .then((res) => set(noticeAtom, res?.ok ? { tone: "success", text: okText } : { tone: "warning", text: "复制失败：当前环境无可用剪贴板程序。" }))
      .catch((err) => set(noticeAtom, { tone: "danger", text: `复制失败：${err instanceof Error ? err.message : String(err)}` }));
  };
  const handleCopyDiagnostics = () => copyTextWithNotice(getCurrentDiagText(), "日志已复制到剪贴板");

  const handlePing = async () => {
    const targetHost = read(selectedHostAtom) || "local";
    set(pendingActionAtom, "ping");
    try {
      const res = await plugin.request<V1PingResult>("v1.ping", { hostId: targetHost }, { timeoutMs: REQUEST_TIMEOUT_MS });
      if ((read(selectedHostAtom) || "local") !== targetHost) return;
      const cur = read(snapshotAtom);
      if (cur && cur.hostId === targetHost && res?.connectionStats) set(snapshotAtom, { ...cur, connectionStats: res.connectionStats });
      if (!res?.ok) set(noticeAtom, { tone: "warning", text: res?.error ?? "测速失败" });
    } catch (err) {
      if ((read(selectedHostAtom) || "local") !== targetHost) return;
      set(noticeAtom, { tone: "danger", text: `测速失败：${err instanceof Error ? err.message : String(err)}` });
    } finally {
      if (read(pendingActionAtom) === "ping") set(pendingActionAtom, null);
    }
  };

  const handleExportDiagnostics = () => {
    const exportHost = hostId;
    const reportData = getCurrentDiagText();
    const suggestedName = `owlgate-diag-${new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19)}.log`;
    if (files && typeof files.saveAs === "function") {
      void files
        .saveAs({ suggestedName, mimeType: "text/plain", data: reportData })
        .then((res) => {
          if (res?.status === "saved" && (read(selectedHostAtom) || "local") === exportHost) {
            set(noticeAtom, { tone: "success", text: `已导出日志（${suggestedName}）` });
          }
        })
        .catch(() => {
          void plugin
            .request<V1DiagnosticsExportResponse>(
              "diagnostics.export",
              { hostId: exportHost, text: reportData },
              { timeoutMs: 10_000 },
            )
            .then((r) => {
              if ((read(selectedHostAtom) || "local") !== exportHost) return;
              set(
                noticeAtom,
                r?.ok && r.path
                  ? { tone: "success", text: `日志已导出到 ${r.path}` }
                  : { tone: "danger", text: r?.error ?? "导出日志失败" },
              );
            });
        });
      return;
    }
    void plugin
      .request<V1DiagnosticsExportResponse>(
        "diagnostics.export",
        { hostId: exportHost, text: reportData },
        { timeoutMs: 10_000 },
      )
      .then((r) => {
        if ((read(selectedHostAtom) || "local") !== exportHost) return;
        set(
          noticeAtom,
          r?.ok && r.path
            ? { tone: "success", text: `日志已导出到 ${r.path}` }
            : { tone: "danger", text: r?.error ?? "导出日志失败" },
        );
      })
      .catch((err) => {
        if ((read(selectedHostAtom) || "local") === exportHost) {
          set(noticeAtom, {
            tone: "danger",
            text: `导出失败：${err instanceof Error ? err.message : String(err)}`,
          });
        }
      });
  };

  const handleClearDiagnostics = () => {
    void plugin
      .request<{ readonly ok: boolean }>("diagnostics.clear", { hostId }, { timeoutMs: 10_000 })
      .then(() => loadDiagnostics())
      .catch(() => {});
  };

  const handleSetPresence = (mode: "online" | "resting") => {
    const actionHost = read(selectedHostAtom) || "local";
    const reqId = (presenceReqSeqByHost.get(actionHost) ?? 0) + 1;
    presenceReqSeqByHost.set(actionHost, reqId);
    const prevSnap = read(snapshotAtom);
    if (!presenceRollbackBaselineByHost.has(actionHost) && prevSnap && (!prevSnap.hostId || prevSnap.hostId === actionHost)) {
      presenceRollbackBaselineByHost.set(actionHost, prevSnap.presence);
    }
    presenceOptimisticTargetByHost.set(actionHost, mode);
    if (prevSnap && (!prevSnap.hostId || prevSnap.hostId === actionHost)) {
      const optimistic: V1PanelSnapshot = { ...prevSnap, presence: mode };
      set(snapshotAtom, optimistic);
      const prevCache = panelSnapshotCacheByHost.get(actionHost);
      if (prevCache) panelSnapshotCacheByHost.set(actionHost, { ...prevCache, snapshot: optimistic });
    }
    set(noticeAtom, null);
    void plugin
      .request<V1ActionResult>(
        "v1.presence.set",
        { hostId: actionHost, mode, ...(repoPath ? { repoRoot: repoPath } : {}) },
        { timeoutMs: REQUEST_TIMEOUT_MS },
      )
      .then((res) => {
        if (presenceReqSeqByHost.get(actionHost) !== reqId) {
          if (
            res?.ok &&
            presenceOptimisticTargetByHost.has(actionHost) &&
            reqId > (presenceConfirmedSeqByHost.get(actionHost) ?? 0)
          ) {
            presenceConfirmedSeqByHost.set(actionHost, reqId);
            presenceRollbackBaselineByHost.set(actionHost, res.snapshot?.presence ?? mode);
          }
          return;
        }
        const rollbackVal = presenceRollbackBaselineByHost.get(actionHost) ?? null;
        presenceRollbackBaselineByHost.delete(actionHost);
        presenceOptimisticTargetByHost.delete(actionHost);
        const stillOnHost = (read(selectedHostAtom) || "local") === actionHost;
        if (res?.ok) {
          if (reqId > (presenceConfirmedSeqByHost.get(actionHost) ?? 0)) {
            presenceConfirmedSeqByHost.set(actionHost, reqId);
          }
          if (res.snapshot) {
            applySnapshot(res.snapshot, !stillOnHost);
          } else {
            const prevCache = panelSnapshotCacheByHost.get(actionHost);
            if (prevCache) {
              panelSnapshotCacheByHost.set(actionHost, {
                ...prevCache,
                snapshot: { ...prevCache.snapshot, presence: mode },
              });
            }
          }
          if (stillOnHost) {
            set(noticeAtom, {
              tone: "success",
              text: res.message ?? (mode === "resting" ? "已切为休息托管" : "已切回在线模式"),
            });
          }
          return;
        }
        if (rollbackVal) {
          const prevCache = panelSnapshotCacheByHost.get(actionHost);
          if (prevCache) {
            panelSnapshotCacheByHost.set(actionHost, {
              ...prevCache,
              snapshot: { ...prevCache.snapshot, presence: rollbackVal },
            });
          }
        }
        if (!stillOnHost) return;
        const cur = read(snapshotAtom);
        if (rollbackVal && cur && (!cur.hostId || cur.hostId === actionHost)) {
          set(snapshotAtom, { ...cur, presence: rollbackVal });
        }
        set(noticeAtom, { tone: "danger", text: res?.error ?? res?.message ?? "切换托管状态失败" });
      })
      .catch((err) => {
        if (presenceReqSeqByHost.get(actionHost) !== reqId) return;
        const rollbackVal = presenceRollbackBaselineByHost.get(actionHost) ?? null;
        presenceRollbackBaselineByHost.delete(actionHost);
        presenceOptimisticTargetByHost.delete(actionHost);
        if (rollbackVal) {
          const prevCache = panelSnapshotCacheByHost.get(actionHost);
          if (prevCache) {
            panelSnapshotCacheByHost.set(actionHost, {
              ...prevCache,
              snapshot: { ...prevCache.snapshot, presence: rollbackVal },
            });
          }
        }
        if ((read(selectedHostAtom) || "local") !== actionHost) return;
        const cur = read(snapshotAtom);
        if (rollbackVal && cur && (!cur.hostId || cur.hostId === actionHost)) {
          set(snapshotAtom, { ...cur, presence: rollbackVal });
        }
        set(noticeAtom, { tone: "danger", text: err instanceof Error ? err.message : "切换托管状态失败" });
      });
  };

  const handleSetPaused = (paused: boolean) => {
    const actionHost = read(selectedHostAtom) || "local";
    const reqId = (pauseReqSeqByHost.get(actionHost) ?? 0) + 1;
    pauseReqSeqByHost.set(actionHost, reqId);
    const prevSnap = read(snapshotAtom);
    if (!pauseRollbackBaselineByHost.has(actionHost) && prevSnap && (!prevSnap.hostId || prevSnap.hostId === actionHost)) {
      pauseRollbackBaselineByHost.set(actionHost, prevSnap.paused);
    }
    pauseOptimisticTargetByHost.set(actionHost, paused);
    if (prevSnap && (!prevSnap.hostId || prevSnap.hostId === actionHost)) {
      const optimistic: V1PanelSnapshot = { ...prevSnap, paused };
      set(snapshotAtom, optimistic);
      const prevCache = panelSnapshotCacheByHost.get(actionHost);
      if (prevCache) panelSnapshotCacheByHost.set(actionHost, { ...prevCache, snapshot: optimistic });
    }
    set(noticeAtom, null);
    void plugin
      .request<V1ActionResult>(
        "v1.pause.set",
        { hostId: actionHost, paused, ...(repoPath ? { repoRoot: repoPath } : {}) },
        { timeoutMs: REQUEST_TIMEOUT_MS },
      )
      .then((res) => {
        if (pauseReqSeqByHost.get(actionHost) !== reqId) {
          if (
            res?.ok &&
            pauseOptimisticTargetByHost.has(actionHost) &&
            reqId > (pauseConfirmedSeqByHost.get(actionHost) ?? 0)
          ) {
            pauseConfirmedSeqByHost.set(actionHost, reqId);
            pauseRollbackBaselineByHost.set(actionHost, res.snapshot?.paused ?? paused);
          }
          return;
        }
        const rollbackVal = pauseRollbackBaselineByHost.get(actionHost) ?? null;
        pauseRollbackBaselineByHost.delete(actionHost);
        pauseOptimisticTargetByHost.delete(actionHost);
        const stillOnHost = (read(selectedHostAtom) || "local") === actionHost;
        if (res?.ok) {
          if (reqId > (pauseConfirmedSeqByHost.get(actionHost) ?? 0)) {
            pauseConfirmedSeqByHost.set(actionHost, reqId);
          }
          if (res.snapshot) {
            applySnapshot(res.snapshot, !stillOnHost);
          } else {
            const prevCache = panelSnapshotCacheByHost.get(actionHost);
            if (prevCache) {
              panelSnapshotCacheByHost.set(actionHost, {
                ...prevCache,
                snapshot: { ...prevCache.snapshot, paused },
              });
            }
          }
          if (stillOnHost) {
            set(noticeAtom, {
              tone: "success",
              text: res.message ?? (paused ? "已暂停派发" : "已恢复派发"),
            });
          }
          return;
        }
        if (rollbackVal !== null) {
          const prevCache = panelSnapshotCacheByHost.get(actionHost);
          if (prevCache) {
            panelSnapshotCacheByHost.set(actionHost, {
              ...prevCache,
              snapshot: { ...prevCache.snapshot, paused: rollbackVal },
            });
          }
        }
        if (!stillOnHost) return;
        const cur = read(snapshotAtom);
        if (rollbackVal !== null && cur && (!cur.hostId || cur.hostId === actionHost)) {
          set(snapshotAtom, { ...cur, paused: rollbackVal });
        }
        set(noticeAtom, { tone: "danger", text: res?.error ?? res?.message ?? "切换暂停状态失败" });
      })
      .catch((err) => {
        if (pauseReqSeqByHost.get(actionHost) !== reqId) return;
        const rollbackVal = pauseRollbackBaselineByHost.get(actionHost) ?? null;
        pauseRollbackBaselineByHost.delete(actionHost);
        pauseOptimisticTargetByHost.delete(actionHost);
        if (rollbackVal !== null) {
          const prevCache = panelSnapshotCacheByHost.get(actionHost);
          if (prevCache) {
            panelSnapshotCacheByHost.set(actionHost, {
              ...prevCache,
              snapshot: { ...prevCache.snapshot, paused: rollbackVal },
            });
          }
        }
        if ((read(selectedHostAtom) || "local") !== actionHost) return;
        const cur = read(snapshotAtom);
        if (rollbackVal !== null && cur && (!cur.hostId || cur.hostId === actionHost)) {
          set(snapshotAtom, { ...cur, paused: rollbackVal });
        }
        set(noticeAtom, { tone: "danger", text: err instanceof Error ? err.message : "切换暂停状态失败" });
      });
  };

  const renderSaveBar = () => {
    const locked = isBusy || !hostReady || scopeLoading;
    const canSave = Boolean(isDirty && activePol && draftCheck.ok && draftCheck.hasChanges && !locked && (isGlobalScope || scopeRepoRoot));
    if (!isDirty && pending !== "save-config") return null;
    return (
      <Stack gap="xs">
        <Separator />
        <Row gap="xs" align="center">
          <Button
            size="xs"
            variant="solid"
            tone="accent"
            disabled={!canSave}
            onPress={() => void handleSaveConfig()}
          >
            {pending === "save-config" ? "保存中…" : "保存"}
          </Button>
          <Button
            size="xs"
            variant="ghost"
            disabled={isBusy}
            onPress={() => {
              const resetPol = livePol ?? activePol;
              if (resetPol) syncDraftFromPolicy(resetPol, scopeKey, hostId);
              set(openPickerAtom, null);
            }}
          >
            撤销
          </Button>
        </Row>
        {!draftCheck.ok ? (
          <Text size="xs" tone="warning">
            {draftCheck.reason}
          </Text>
        ) : null}
      </Stack>
    );
  };

  const renderCandidateEditor = (role: RoleKey, title: string) => {
    const list = role === "oracle" ? read(draftOracleAtom) : read(draftReviewerAtom);
    const defaultEffort: Effort = role === "oracle" ? "xhigh" : "high";
    const activePicker = read(openPickerAtom);
    const curAgent = read(pickerAgentAtom);
    const curQuery = read(pickerQueryAtom);
    const locked = isBusy || !hostReady || scopeLoading;
    const familyMode = role === "oracle" ? oracleFamilyDraft : reviewerFamilyDraft;
    const catalogLoaded = (mState.hostId === hostId && mState.fetchedAt !== null) || models.length > 0;
    const catalogComplete = catalogLoaded && !(models.length === 0 && (mState.error || mState.warnings.length > 0));

    const discoveredAgents = Array.from(new Set(models.map((m) => m.agent)));
    const orderedAgents = Array.from(
      new Set([
        ...(discoveredAgents.length > 0 ? discoveredAgents : [...KNOWN_AGENTS]),
        ...list.map((c) => c.agent),
      ]),
    ).sort((a, b) => {
      const ia = KNOWN_AGENTS.indexOf(a as (typeof KNOWN_AGENTS)[number]);
      const ib = KNOWN_AGENTS.indexOf(b as (typeof KNOWN_AGENTS)[number]);
      return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
    });

    const togglePicker = (index: number, item: CandidateDraft) => {
      if (activePicker && activePicker.role === role && activePicker.index === index) {
        set(openPickerAtom, null);
        set(pickerQueryAtom, "");
      } else {
        set(openPickerAtom, { role, index });
        set(pickerAgentAtom, item.agent);
        set(pickerQueryAtom, "");
      }
    };

    const moveItem = (index: number, delta: -1 | 1) => {
      const nextIndex = index + delta;
      if (nextIndex < 0 || nextIndex >= list.length) return;
      if (activePicker && activePicker.role === role) {
        if (activePicker.index === index) set(openPickerAtom, { role, index: nextIndex });
        else if (activePicker.index === nextIndex) set(openPickerAtom, { role, index });
      }
      updateCandidates(role, (prev) => {
        const copy = [...prev];
        [copy[index], copy[nextIndex]] = [copy[nextIndex]!, copy[index]!];
        return copy;
      });
    };

    const removeItem = (index: number) => {
      if (activePicker && activePicker.role === role) {
        if (activePicker.index === index) set(openPickerAtom, null);
        else if (activePicker.index > index) {
          set(openPickerAtom, { role, index: activePicker.index - 1 });
        }
      }
      updateCandidates(role, (prev) => prev.filter((_, i) => i !== index));
    };

    const addItem = () => {
      const pool = discoveredAgents.length > 0 ? discoveredAgents : ["claude", "codex"];
      const last = list[list.length - 1];
      const nextAgent =
        last && pool.includes(last.agent)
          ? pool[(pool.indexOf(last.agent) + 1) % pool.length]!
          : pool[0]!;
      const firstModel = sortModels(models.filter((m) => m.agent === nextAgent))[0]?.model ?? "";
      const nextIdx = list.length;
      updateCandidates(role, (prev) => [
        ...prev,
        { agent: nextAgent, model: firstModel, effort: defaultEffort },
      ]);
      set(openPickerAtom, { role, index: nextIdx });
      set(pickerAgentAtom, nextAgent);
      set(pickerQueryAtom, "");
    };

    const roleSourceTag = fieldSourceDesc(`roles.${role}`) ?? fieldSourceDesc(`cross_family.${role}`);

    return (
      <Stack key={role} gap="xs">
        <Row justify="between" align="center" gap="xs">
          <Row gap="xs" align="center">
            <Text size="sm" weight="semibold">{title}</Text>
            <Text size="xs" muted>{list.length > 0 ? `${list.length} 个候选` : "自动选择"}</Text>
            {roleSourceTag ? <KindTag label={roleSourceTag} /> : null}
          </Row>
        </Row>
        <Row justify="between" align="center" gap="xs">
          <Box shrink={false}>
            <Text size="xs" muted>跨家族</Text>
          </Box>
          <Row gap="xs" align="center" wrap>
            {FAMILY_MODE_OPTIONS.map((opt) => (
              <Button
                key={opt.value}
                size="xs"
                variant={familyMode === opt.value ? "solid" : "ghost"}
                tone={familyMode === opt.value ? "accent" : "neutral"}
                disabled={locked}
                onPress={() => {
                  set(role === "oracle" ? draftOracleFamilyAtom : draftReviewerFamilyAtom, opt.value);
                  markDraftDirty();
                }}
              >
                {opt.label}
              </Button>
            ))}
          </Row>
        </Row>
        {renderFieldActions([`roles.${role}`], locked, "模型列表已覆盖")}
        {renderFieldActions([`cross_family.${role}`], locked, "跨家族已覆盖")}

        {list.map((cand, idx) => {
          const isOpen = Boolean(
            activePicker && activePicker.role === role && activePicker.index === idx,
          );
          const tabAgent = curAgent || cand.agent;
          const q = curQuery.trim();
          const filtered = isOpen ? filterModels(models, tabAgent, curQuery) : [];
          const modelMeta = models.find((m) => m.agent === cand.agent && m.model === cand.model);
          const candIcon = modelIconPath(cand.agent, cand.model, isDarkTheme) ?? OWLGATE_ICON_PATH;
          const candName = modelMeta ? modelDisplayName(modelMeta) : cand.model || "选择模型";
          const providerUnavailable = mState.warnings.some((w) => {
            const low = w.toLowerCase();
            return low.startsWith(`${cand.agent.toLowerCase()}:`) || low.startsWith("orca:");
          });
          const availWarn =
            catalogLoaded && !modelMeta
              ? !catalogComplete || providerUnavailable
                ? "模型目录暂不可用"
                : "当前主机未安装"
              : null;
          const candMeta = [AGENT_LABELS[cand.agent] ?? cand.agent, cand.effort, availWarn]
            .filter(Boolean)
            .join(" · ");
          const allowedEfforts: readonly Effort[] =
            modelMeta?.efforts && modelMeta.efforts.length > 0
              ? EFFORT_VALUES.filter(
                  (eff) => modelMeta.efforts!.includes(eff) || eff === cand.effort,
                )
              : EFFORT_VALUES;
          const hasCurrentInList = filtered.some(
            (m) => m.agent === cand.agent && m.model === cand.model,
          );

          return (
            <Stack key={`${role}-${idx}`} gap="xs">
              <Row gap="xs" align="center">
                <Text size="xs" muted weight={idx === 0 ? "semibold" : "regular"}>
                  {idx + 1}
                </Text>
                <Box
                  grow
                  minWidth={0}
                  border={isOpen ? "accent" : true}
                  radius="sm"
                  background={isOpen ? "muted" : "card"}
                >
                  <List label={`${title} 候选 ${idx + 1}`}>
                    <ListItem current={isOpen} disabled={locked} onPress={() => togglePicker(idx, cand)}>
                      <Row justify="between" align="center" gap="xs">
                        <Box grow minWidth={0}>
                          <Row gap="xs" align="center">
                            <BrandIcon src={candIcon} size={16} />
                            <Box grow minWidth={0}>
                              <Stack gap="none">
                                <Text size="sm" weight="medium" truncate>{candName}</Text>
                                <Text size="xs" muted truncate>{candMeta}</Text>
                              </Stack>
                            </Box>
                          </Row>
                        </Box>
                        <Box shrink={false}>
                          <Text size="xs" muted>{isOpen ? "收起" : "切换"}</Text>
                        </Box>
                      </Row>
                    </ListItem>
                  </List>
                </Box>
                <IconButton
                  icon="collapse"
                  label={`上移 ${title} 候选 ${idx + 1}`}
                  tooltip="上移一位"
                  size="xs"
                  variant="ghost"
                  disabled={locked || idx === 0}
                  onPress={() => moveItem(idx, -1)}
                />
                <IconButton
                  icon="delete"
                  label={`删除 ${title} 候选 ${idx + 1}`}
                  tooltip="删除候选"
                  size="xs"
                  variant="ghost"
                  disabled={locked}
                  onPress={() => removeItem(idx)}
                />
              </Row>

              {isOpen ? (
                <Box {...PICKER_BOX}>
                  <Row gap="xs" align="center">
                    <Box grow minWidth={0}>
                      <Input
                        type="search"
                        label={`${title} 候选 ${idx + 1} 搜索模型`}
                        labelHidden
                        value={curQuery}
                        placeholder="搜索所有 Agent 和模型…"
                        disabled={locked}
                        onChange={(v: string) => set(pickerQueryAtom, v)}
                      />
                    </Box>
                    <IconButton
                      icon="refresh"
                      label="刷新模型目录"
                      tooltip="重新读取模型目录"
                      size="xs"
                      variant="ghost"
                      disabled={mState.loading}
                      onPress={() => void loadModels(true)}
                    />
                    <IconButton
                      icon="close"
                      label="收起模型选择"
                      tooltip="收起"
                      size="xs"
                      variant="ghost"
                      onPress={() => {
                        set(openPickerAtom, null);
                        set(pickerQueryAtom, "");
                      }}
                    />
                  </Row>

                  <Row gap="xs" wrap align="center">
                    {orderedAgents.map((ag) => (
                      <Button
                        key={ag}
                        size="xs"
                        variant={!q && tabAgent === ag ? "solid" : "ghost"}
                        disabled={locked}
                        onPress={() => {
                          set(pickerAgentAtom, ag);
                          set(pickerQueryAtom, "");
                        }}
                      >
                        {AGENT_LABELS[ag] ?? ag}
                      </Button>
                    ))}
                  </Row>

                  {models.length === 0 && !mState.loading ? (
                    <Input
                      label={`${title} 候选 ${idx + 1} 模型 ID`}
                      labelHidden
                      value={cand.model}
                      placeholder="输入模型名称（如 gpt-6.2-astra）"
                      disabled={locked}
                      onChange={(v: string) =>
                        updateCandidates(role, (prev) =>
                          prev.map((item, j) =>
                            j === idx ? { ...item, agent: tabAgent, model: v } : item,
                          ),
                        )
                      }
                    />
                  ) : (
                    <Box maxHeight={200} scroll="y">
                      {filtered.length === 0 && (q || !cand.model) ? (
                        <Text size="xs" muted>
                          {mState.loading ? "读取模型中…" : "无匹配模型"}
                        </Text>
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
                            const desc = q
                              ? [AGENT_LABELS[m.agent] ?? m.agent, badge].filter(Boolean).join(" · ")
                              : badge;
                            const iconSrc = modelIconPath(m.agent, m.model, isDarkTheme);
                            return (
                              <ListItem
                                key={m.id}
                                {...(!iconSrc ? { icon: isSelected ? "check" : "bot" } : {})}
                                current={isSelected}
                                disabled={locked}
                                onPress={() =>
                                  updateCandidates(role, (prev) =>
                                    prev.map((item, j) =>
                                      j === idx
                                        ? {
                                            ...item,
                                            agent: m.agent,
                                            model: m.model,
                                            effort:
                                              m.efforts &&
                                              m.efforts.length > 0 &&
                                              !m.efforts.includes(item.effort)
                                                ? m.efforts[m.efforts.length - 1]!
                                                : item.effort,
                                          }
                                        : item,
                                    ),
                                  )
                                }
                              >
                                <Row justify="between" align="center" gap="xs">
                                  <Box grow minWidth={0}>
                                    <Row gap="xs" align="center">
                                      <BrandIcon src={iconSrc} size={16} />
                                      <Box grow minWidth={0}>
                                        <Stack gap="none">
                                          <Text
                                            size="xs"
                                            weight={isSelected ? "semibold" : "regular"}
                                            truncate
                                          >
                                            {modelDisplayName(m)}
                                          </Text>
                                          {desc ? (
                                            <Text size="xs" muted truncate>
                                              {desc}
                                            </Text>
                                          ) : null}
                                        </Stack>
                                      </Box>
                                    </Row>
                                  </Box>
                                  {isSelected ? <StatusPill tone="accent" label="当前" /> : null}
                                </Row>
                              </ListItem>
                            );
                          })}
                        </List>
                      )}
                    </Box>
                  )}

                  <Separator />
                  <Row justify="between" align="center" gap="xs">
                    <Box shrink={false}>
                      <Text size="xs" muted>思考强度</Text>
                    </Box>
                    <Row gap="xs" align="center" wrap>
                      {allowedEfforts.map((eff) => (
                        <Button
                          key={eff}
                          size="xs"
                          variant={cand.effort === eff ? "solid" : "ghost"}
                          tone={cand.effort === eff ? "accent" : "neutral"}
                          disabled={locked}
                          onPress={() =>
                            updateCandidates(role, (prev) =>
                              prev.map((item, j) => (j === idx ? { ...item, effort: eff } : item)),
                            )
                          }
                        >
                          {eff}
                        </Button>
                      ))}
                    </Row>
                  </Row>
                </Box>
              ) : null}
            </Stack>
          );
        })}

        <Row>
          <Button size="xs" variant="ghost" icon="add" disabled={locked} onPress={addItem}>添加候选</Button>
        </Row>
      </Stack>
    );
  };

  const followWorkspace = read(followWorkspaceAtom);
  const activeWt = read(activeWorktreeAtom);
  const showAllWorktrees = read(showAllWorktreesAtom);
  const worktreeFilterActive = Boolean(
    followWorkspace && activeWt && activeWt.hostId === hostId && activeWt.path,
  );
  const activeWorktreeNorm = worktreeFilterActive ? normalizeWorktreePath(activeWt!.path) : "";

  const renderWorktreeContextBar = (totalCount: number) => {
    if (!worktreeFilterActive || !activeWt) return null;
    return (
      <Row justify="between" align="center" gap="xs">
        <Box grow minWidth={0}>
          <Text size="xs" muted truncate>
            {`当前：${activeWt.displayName}`}
          </Text>
        </Box>
        <Box shrink={false}>
          <Button
            size="xs"
            variant="ghost"
            onPress={() => set(showAllWorktreesAtom, !showAllWorktrees)}
          >
            {showAllWorktrees ? "仅看当前" : `查看全部（${totalCount}）`}
          </Button>
        </Box>
      </Row>
    );
  };

  const renderReviewerTab = () => {
    const allRows = snap?.reviewers ?? [];
    const rows =
      worktreeFilterActive && !showAllWorktrees
        ? allRows.filter(
            (row) => Boolean(row.worktreePath) && normalizeWorktreePath(row.worktreePath) === activeWorktreeNorm,
          )
        : allRows;
    if (rows.length === 0) {
      if (worktreeFilterActive && !showAllWorktrees && allRows.length > 0) {
        return (
          <Stack gap="xs">
            {renderWorktreeContextBar(allRows.length)}
            <EmptyState
              icon="check"
              title={`当前工作区暂无审查记录（该主机共有 ${allRows.length} 条其他记录）`}
              description="点击下方按钮可临时查看该主机的全部审查记录。"
            />
            <Row justify="center">
              <Button size="xs" variant="solid" tone="accent" onPress={() => set(showAllWorktreesAtom, true)}>
                {`查看该主机全部（${allRows.length}）`}
              </Button>
            </Row>
          </Stack>
        );
      }
      return (
        <Stack gap="xs">
          {renderWorktreeContextBar(allRows.length)}
          <EmptyState
            icon="check"
            title="暂无审查记录"
            description="在 Orca 终端运行 owlgate review 启动代码审查。"
          />
        </Stack>
      );
    }
    return (
      <Stack gap="xs">
        {renderWorktreeContextBar(allRows.length)}
        <List label="Reviewer 记录">
          {rows.map((row) => {
            const parsed = parseAgentAndModel(row.agent, row.modelLabel);
            const rowIcon =
              row.status === "skipped"
                ? OWLGATE_ICON_PATH
                : (modelIconPath(parsed.agent, parsed.model, isDarkTheme) ?? OWLGATE_ICON_PATH);
            const metaText = reviewerMetaText(row, models);
            return (
              <ListItem key={row.caseId} onPress={() => void handleJump(row)}>
                <Row justify="between" align="start" gap="sm">
                  <Box grow minWidth={0}>
                    <Row gap="sm" align="start">
                      <Box paddingY="xs" shrink={false}>
                        <BrandIcon src={rowIcon} size={16} />
                      </Box>
                      <Box grow minWidth={0}>
                        <Stack gap="xs">
                          <Text size="sm" weight="medium" truncate>
                            {row.branch}
                          </Text>
                          <Row gap="xs" align="center">
                            <KindTag label={`R${row.round}`} />
                            {row.arbitrated ? <KindTag label="仲裁" tone="warning" /> : null}
                            {row.sameFamily ? <KindTag label="同家族" tone="warning" /> : null}
                            {metaText ? (
                              <Box grow minWidth={0}>
                                <Text size="xs" muted truncate>
                                  {metaText}
                                </Text>
                              </Box>
                            ) : null}
                          </Row>
                        </Stack>
                      </Box>
                    </Row>
                  </Box>
                  <StatusPill
                    tone={row.running ? "accent" : statusTone(row.status)}
                    label={formatReviewerBadge(row)}
                  />
                </Row>
              </ListItem>
            );
          })}
        </List>
      </Stack>
    );
  };

  const renderOracleTab = () => {
    const allRows = snap?.oracles ?? [];
    const rows =
      worktreeFilterActive && !showAllWorktrees
        ? allRows.filter(
            (row) => Boolean(row.worktreePath) && normalizeWorktreePath(row.worktreePath) === activeWorktreeNorm,
          )
        : allRows;
    if (rows.length === 0) {
      if (worktreeFilterActive && !showAllWorktrees && allRows.length > 0) {
        return (
          <Stack gap="xs">
            {renderWorktreeContextBar(allRows.length)}
            <EmptyState
              icon="bot"
              title={`当前工作区暂无 Oracle 记录（该主机共有 ${allRows.length} 条其他记录）`}
              description="点击下方按钮可临时查看该主机的全部 Oracle 记录。"
            />
            <Row justify="center">
              <Button size="xs" variant="solid" tone="accent" onPress={() => set(showAllWorktreesAtom, true)}>
                {`查看该主机全部（${allRows.length}）`}
              </Button>
            </Row>
          </Stack>
        );
      }
      return (
        <Stack gap="xs">
          {renderWorktreeContextBar(allRows.length)}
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
        {renderWorktreeContextBar(allRows.length)}
        <List label="Oracle 记录">
          {rows.map((row) => {
            const parsed = parseAgentAndModel(row.agent, row.modelLabel);
            const rowIcon = modelIconPath(parsed.agent, parsed.model, isDarkTheme) ?? OWLGATE_ICON_PATH;
            return (
              <ListItem key={row.caseId} onPress={() => void handleJump(row)}>
                <Row justify="between" align="start" gap="sm">
                  <Box grow minWidth={0}>
                    <Row gap="sm" align="start">
                      <Box paddingY="xs" shrink={false}>
                        <BrandIcon src={rowIcon} size={16} />
                      </Box>
                      <Box grow minWidth={0}>
                        <Stack gap="xs">
                          <Row gap="xs" align="center">
                            <KindTag label={row.kindLabel} tone={oracleKindTone(row.kind)} />
                            <Box grow minWidth={0}>
                              <Text size="sm" weight="medium" truncate>
                                {formatOracleTitle(row)}
                              </Text>
                            </Box>
                          </Row>
                          <Text size="xs" muted truncate>
                            {oracleSubtitle(row, models)}
                          </Text>
                        </Stack>
                      </Box>
                    </Row>
                  </Box>
                  <StatusPill
                    tone={row.running ? "accent" : statusTone(row.status)}
                    label={formatOracleBadge(row)}
                  />
                </Row>
              </ListItem>
            );
          })}
        </List>
      </Stack>
    );
  };

  const handleTabChange = (nextRaw: string) => {
    const next = normalizeTab(nextRaw);
    set(activeTab, next);
    if (next !== "settings") {
      set(openPickerAtom, null);
      set(pickerQueryAtom, "");
      set(pendingScopeAtom, null);
      return;
    }
    const nextSubTab = normalizeSettingsTab(read(settingsTabAtom));
    const curScope = read(settingsScopeAtom) || GLOBAL_SCOPE;
    const keepDirtyDraft = read(draftDirtyAtom) && read(draftScopeAtom) === curScope;
    if (!keepDirtyDraft) {
      if (curScope === GLOBAL_SCOPE && snap?.globalPolicy) {
        set(scopedPolicyAtom, { hostId, scopeKey: GLOBAL_SCOPE, policy: snap.globalPolicy });
        set(scopedLoadingAtom, false);
        syncDraftFromPolicy(snap.globalPolicy, GLOBAL_SCOPE, hostId);
      } else {
        void loadScopedPolicy(curScope, { preserveDirty: true });
      }
    }
    if (nextSubTab === "review" && needsModelRefresh(hostId)) {
      void loadModels(false);
    } else if (nextSubTab === "system") {
      void loadDiagnostics();
      void loadGuidanceStatus();
    }
  };

  const renderSettings = () => {
    const locked = isBusy || !hostReady || scopeLoading;
    const pol = activePol;
    const arbVal = read(draftArbitrateAfterAtom) || "3";
    const maxVal = read(draftMaxRoundsAtom) || "6";
    const rotRoundsVal = read(draftRotateRoundsAtom) || "3";
    const rotTokensNum = parsePositiveInt(read(draftRotateTokensAtom));
    const rotTokensDisplay = rotTokensNum ? formatTokens(rotTokensNum) : read(draftRotateTokensAtom);
    const diagnostics: string[] = [
      ...mState.warnings,
      ...(snap?.hostError ? [`主机: ${snap.hostError}`] : []),
      ...(pol?.error ? [`策略: ${pol.error}`] : []),
    ];
    const selectSettingsTab = (next: SettingsTab) => {
      set(settingsTabAtom, next);
      if (next === "review" && needsModelRefresh(hostId)) void loadModels(false);
      if (next === "system") {
        void loadDiagnostics();
        void loadGuidanceStatus();
      }
    };
    const enforceHint = read(draftEnforceAtom)
      ? "未过审拦截推送（可用 --skip 跳过）"
      : "仅提示未审查，不阻止推送";

    return (
      <Stack gap="sm">
        <Row justify="between" align="center" gap="xs">
          <Toolbar label="设置项" gap="xs">
            <Button size="xs" variant={sTab === "review" ? "solid" : "ghost"} onPress={() => selectSettingsTab("review")}>
              {isDirty ? "审查 •" : "审查"}
            </Button>
            <Button size="xs" variant={sTab === "system" ? "solid" : "ghost"} onPress={() => selectSettingsTab("system")}>
              系统
            </Button>
          </Toolbar>
          {isDirty ? <StatusPill tone="accent" label="未保存" /> : null}
        </Row>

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
              <Text size="xs" muted truncate>
                {`策略文件：${formatRepoPolicyFilePath(scopeKey, activePol?.layers?.repo)}`}
              </Text>
            ) : null}

            {pendingScope ? (
              <Box {...RESULT_BOX}>
                <Text size="xs" weight="medium">当前范围有未保存的修改，放弃修改？</Text>
                <Row gap="xs">
                  <Button size="xs" variant="solid" tone="warning" onPress={() => applyScopeSwitch(pendingScope)}>放弃修改</Button>
                  <Button size="xs" variant="ghost" onPress={() => set(pendingScopeAtom, null)}>取消</Button>
                </Row>
              </Box>
            ) : null}

            <Row justify="between" align="center" gap="xs">
              <Text size="xs" muted>
                {mState.loading ? "读取模型中…" : `${models.length} 个模型`}
              </Text>
              <IconButton
                icon="refresh"
                label="刷新模型"
                tooltip="重新读取模型目录"
                size="xs"
                variant="ghost"
                disabled={mState.loading}
                onPress={() => void loadModels(true)}
              />
            </Row>

            {models.length === 0 && !mState.loading && mState.warnings.length > 0 ? (
              <Text size="xs" muted>
                未读取到可用模型，详情见「系统」中的排查日志。
              </Text>
            ) : null}

            {renderCandidateEditor("reviewer", "Reviewer")}
            <Separator />
            {renderCandidateEditor("oracle", "Oracle")}
            <Separator />

            <Stack gap="xs">
              <Field {...fieldProps("推送防线", "enforce", enforceHint)}>
                <Switch
                  label="未过审禁止推送"
                  checked={read(draftEnforceAtom)}
                  disabled={locked}
                  onChange={(checked: boolean) => {
                    set(draftEnforceAtom, checked);
                    markDraftDirty();
                  }}
                />
              </Field>
              {renderFieldActions(["enforce"], locked)}
            </Stack>

            <Collapsible title="高级：循环控制" defaultOpen={false}>
              <Stack gap="xs">
                <Text size="xs" muted>
                  {`连续驳回 ${arbVal} 轮后交 Oracle 仲裁，最多 ${maxVal} 轮；每 ${rotRoundsVal} 轮或 ${rotTokensDisplay} Token 轮换会话。`}
                </Text>
                <Row gap="xs">
                  <Box grow minWidth={0}>
                    <Field {...fieldProps("自动仲裁（轮）", "review.arbitrate_after")}>
                      <Input label="自动仲裁（轮）" labelHidden value={read(draftArbitrateAfterAtom)} placeholder="3" disabled={locked} onChange={(v: string) => { set(draftArbitrateAfterAtom, v); markDraftDirty(); }} />
                    </Field>
                  </Box>
                  <Box grow minWidth={0}>
                    <Field {...fieldProps("轮数上限（轮）", "review.max_rounds")}>
                      <Input label="轮数上限（轮）" labelHidden value={read(draftMaxRoundsAtom)} placeholder="6" disabled={locked} onChange={(v: string) => { set(draftMaxRoundsAtom, v); markDraftDirty(); }} />
                    </Field>
                  </Box>
                </Row>
                <Row gap="xs">
                  <Box grow minWidth={0}>
                    <Field {...fieldProps("轮换间隔（轮）", "review.rotate_after_rounds")}>
                      <Input label="轮换间隔（轮）" labelHidden value={read(draftRotateRoundsAtom)} placeholder="3" disabled={locked} onChange={(v: string) => { set(draftRotateRoundsAtom, v); markDraftDirty(); }} />
                    </Field>
                  </Box>
                  <Box grow minWidth={0}>
                    <Field {...fieldProps("轮换 Token", "review.rotate_after_tokens")}>
                      <Input label="轮换 Token" labelHidden value={read(draftRotateTokensAtom)} placeholder="400000" disabled={locked} onChange={(v: string) => { set(draftRotateTokensAtom, v); markDraftDirty(); }} />
                    </Field>
                  </Box>
                </Row>
                {renderFieldActions(["review.arbitrate_after", "review.max_rounds", "review.rotate_after_rounds", "review.rotate_after_tokens"], locked)}
              </Stack>
            </Collapsible>

            {renderSaveBar()}
          </Stack>
        ) : null}

        {sTab === "system" ? (
          (() => {
            const isLocal = hostId === "local";
            const stats = snap?.connectionStats;
            const connPlatform = stats?.platform ?? currentHost?.platform ?? null;
            const parsedLastOk = snap?.lastSuccessAt ? Date.parse(snap.lastSuccessAt) : Number.NaN;
            const connLastOkAtMs = stats?.lastOkAt ?? (Number.isFinite(parsedLastOk) ? parsedLastOk : null);
            const connError = lastFetchErr ?? snap?.hostError ?? stats?.lastError ?? null;
            const connFailed = Boolean(!isLocal && (isStaleSnapshot || stats?.lastError) && connError);
            const connBadge: { readonly tone: Tone; readonly label: string } =
              !snap || (isRefreshing && isStaleSnapshot && !connError) ? { tone: "warning", label: "连接中…" }
              : connFailed || snap.cliMissing ? { tone: "danger", label: "失败" }
              : { tone: "success", label: "已连接" };
            const connChannel = isLocal ? "本机 CLI" : `${stats?.transport === "host_api" || stats?.transport === "in_process" ? "进程内调用" : "orca 子进程"}${stats?.spawnsPerCall != null ? `（${stats.spawnsPerCall} 进程/次）` : ""}`;
            const hasLatency = stats?.lastRoundTripMs != null || stats?.medianRoundTripMs != null;
            const showLatencySkeleton = !isLocal && (isLoading || (isRefreshing && !hasLatency));
            const modeBadge: { readonly tone: Tone; readonly label: string } = snap?.paused
              ? { tone: "warning", label: "已暂停" }
              : snap?.presence === "resting"
                ? { tone: "accent", label: "托管中" }
                : { tone: "success", label: "在线" };
            const npmUpgradeCmd = `npm install -g owlgate@${targetCliVersion ?? snap?.pluginVersion ?? "latest"}`;
            const manualUpgradeCmd = isLocal
              ? npmUpgradeCmd
              : connPlatform === "win32"
                ? `${npmUpgradeCmd}; if ($LASTEXITCODE -eq 0) { $p = (npm prefix -g); if ($LASTEXITCODE -eq 0 -and $p) { $g = Join-Path $p 'owlgate.cmd'; $n = (Get-Command node -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1).Source; $nd = if ($n) { Split-Path -Parent $n } elseif (Test-Path -LiteralPath (Join-Path $p 'node.exe')) { $p } else { '' }; if ((Test-Path -LiteralPath $g -PathType Leaf) -and $nd) { & $g version *> $null; if ($LASTEXITCODE -eq 0) { $s = "$env:LOCALAPPDATA\\owlgate\\owlgate.cmd"; $i = Get-Item -LiteralPath $s -Force -ErrorAction SilentlyContinue; $owned = ($null -eq $i) -or ((-not $i.PSIsContainer) -and -not ($i.Attributes -band [IO.FileAttributes]::ReparsePoint) -and (@(Get-Content -LiteralPath $s) | Where-Object { $_ -eq 'rem owlgate-plugin-shim' -or $_ -like '*\\owlgate\\bin\\owlgate.mjs*' })); if ($owned) { New-Item -ItemType Directory -Force -Path "$env:LOCALAPPDATA\\owlgate" *> $null; $t = "$env:LOCALAPPDATA\\owlgate\\owlgate.new.cmd"; [IO.File]::WriteAllLines($t, [string[]]@('@echo off', 'rem owlgate-plugin-shim', 'setlocal', 'set "NODE_USE_ENV_PROXY=1"', "set \`"PATH=$nd;%PATH%\`"", "call \`"$g\`" %*"), (New-Object Text.UTF8Encoding $false)); $ok = $false; if ($?) { $sp = $env:PATH; try { $env:PATH = "$env:LOCALAPPDATA\\owlgate;$env:SystemRoot\\System32"; & $t version *> $null; $ok = ($LASTEXITCODE -eq 0) } finally { $env:PATH = $sp } }; if ($ok) { Move-Item -Force -LiteralPath $t -Destination $s; if ($?) { Remove-Item -Force -ErrorAction SilentlyContinue "$env:LOCALAPPDATA\\owlgate\\bin\\owlgate.bundle.mjs" } } else { Remove-Item -Force -ErrorAction SilentlyContinue $t } } elseif (Test-Path -LiteralPath $s -PathType Leaf) { $sp = $env:PATH; try { $env:PATH = "$env:LOCALAPPDATA\\owlgate;$env:SystemRoot\\System32"; & $s version *> $null; $ok = ($LASTEXITCODE -eq 0) } finally { $env:PATH = $sp }; if ($ok) { Remove-Item -Force -ErrorAction SilentlyContinue "$env:LOCALAPPDATA\\owlgate\\bin\\owlgate.bundle.mjs" } } } } } }`
                : `${npmUpgradeCmd} && { _g="$(npm prefix -g)/bin/owlgate"; _s="$HOME/.local/bin/owlgate"; [ -x "$_g" ] && "$_g" version >/dev/null 2>&1 && { if [ ! -e "$_s" ] && [ ! -L "$_s" ]; then mkdir -p "$HOME/.local/bin" && ln -sf "$_g" "$_s"; elif [ -f "$_s" ] && [ ! -L "$_s" ] && (grep -Fq '# owlgate-plugin-shim' "$_s" 2>/dev/null || grep -Fq '/share/owlgate/bin/owlgate.mjs' "$_s" 2>/dev/null); then ln -sf "$_g" "$_s"; fi; } && PATH="$HOME/.local/bin:$PATH" owlgate version >/dev/null 2>&1 && rm -f ~/.local/share/owlgate/bin/owlgate.bundle.mjs; }`;
            const globalPolicyPath = snap?.policy?.layers?.global ?? null;
            const repoPolicyPath = snap?.policy?.layers ? (snap.policy.layers.repo ?? null) : (snap?.policy?.source === "repo" || snap?.policy?.source === "error" ? (snap.policy.path || null) : null);
            const useLocalModels = mState.hostId === hostId && mState.fetchedAt !== null;
            const catalogFetchedAt = useLocalModels ? mState.fetchedAt : (snap?.modelCatalog?.fetchedAt ?? null);
            const catalogCount = useLocalModels ? models.length : (snap?.modelCatalog?.count ?? 0);
            const catalogWarnings = useLocalModels ? mState.warnings.length : (snap?.modelCatalog?.warningCount ?? 0);
            const cliVersionText = snap?.cliMissing
              ? "未安装"
              : snap?.cliVersion
                ? `v${snap.cliVersion}${snap.cliUpdateAvailable && targetCliVersion ? ` → v${targetCliVersion}` : ""}`
                : "—";
            const renderSysRow = (label: string, right: unknown) => (
              <Row justify="between" align="center" gap="xs">
                <Box shrink={false}><Text size="xs" muted>{label}</Text></Box>
                <Box minWidth={0}>{right}</Box>
              </Row>
            );
            const renderCopyPathRow = (label: string, fullPath: string | null, emptyText: string, copyLabel: string, okMsg: string) => (
              <Row justify="between" align="center" gap="xs">
                <Box shrink={false}><Text size="xs" muted>{label}</Text></Box>
                <Box grow minWidth={0}>
                  <Row justify="end" align="center" gap="xs">
                    <Box grow minWidth={0}><Text size="xs" muted={!fullPath} truncate>{fullPath ? abbreviateHomePath(fullPath) : emptyText}</Text></Box>
                    {fullPath ? <IconButton icon="copy" label={copyLabel} tooltip={copyLabel} size="xs" variant="ghost" onPress={() => copyTextWithNotice(fullPath, okMsg)} /> : null}
                  </Row>
                </Box>
              </Row>
            );
            return (
              <Stack gap="sm">
                <Box {...SYSTEM_CARD}>
                  <Row justify="between" align="center" gap="xs">
                    <Text size="sm" weight="semibold">主机连接</Text>
                    <StatusPill tone={connBadge.tone} label={connBadge.label} />
                  </Row>
                  {connFailed ? (
                    <Stack gap="none">
                      <Text size="xs" tone="warning">{connLastOkAtMs != null ? `未更新 · 最后成功 ${formatClockTime(new Date(connLastOkAtMs).toISOString())}` : "未更新 · 尚未连接成功"}</Text>
                      <Text size="xs" tone="danger" truncate>{connError}</Text>
                    </Stack>
                  ) : null}
                  {renderSysRow("主机", <Text size="xs" truncate>{`${hostLabel}${connPlatform ? `（${connPlatform}）` : ""}`}</Text>)}
                  {renderSysRow("延时", isLocal ? <Text size="xs">本机</Text> : showLatencySkeleton ? <Skeleton shape="text" lines={1} label="读取延时" /> : hasLatency ? <Text size="xs">{`最近 ${formatLatencySec(stats?.lastRoundTripMs)} · 中位 ${formatLatencySec(stats?.medianRoundTripMs)}`}</Text> : <Text size="xs" muted>—</Text>)}
                  {renderSysRow("上次成功", isLoading ? <Skeleton shape="text" lines={1} label="读取上次成功时间" /> : connLastOkAtMs != null ? <RelativeTime at={connLastOkAtMs} /> : <Text size="xs" muted>—</Text>)}
                  {renderSysRow("通道", <Text size="xs" truncate>{connChannel}</Text>)}
                  {!isLocal ? (
                    <Row gap="xs">
                      <Button size="xs" variant="outline" icon="zap" disabled={isBusy || isRefreshing} onPress={() => void handlePing()}>
                        {pending === "ping" ? "测速中…" : "测速"}
                      </Button>
                    </Row>
                  ) : null}
                </Box>

                <Box {...SYSTEM_CARD}>
                  <Row justify="between" align="center" gap="xs">
                    <Text size="sm" weight="semibold">运行模式</Text>
                    <StatusPill tone={modeBadge.tone} label={modeBadge.label} />
                  </Row>
                  <Select
                    label="休息托管"
                    value={snap?.presence ?? "online"}
                    options={PRESENCE_OPTIONS}
                    disabled={locked}
                    onChange={(v: string) => handleSetPresence(v === "resting" ? "resting" : "online")}
                  />
                  <Switch
                    label="暂停自动派发"
                    checked={Boolean(snap?.paused)}
                    disabled={locked}
                    onChange={(checked: boolean) => handleSetPaused(checked)}
                  />
                  <Separator />
                  <Stack gap="none">
                    <Switch
                      label="跟随左侧工作区"
                      checked={followWorkspace}
                      onChange={(checked: boolean) => {
                        set(followWorkspaceAtom, checked);
                        if (checked) {
                          void syncFollowWorkspaceNow();
                        } else {
                          set(activeWorktreeAtom, null);
                          set(showAllWorktreesAtom, false);
                        }
                      }}
                    />
                    <Text size="xs" muted>
                      关闭时保持手动切换；开启后点击左侧工作区自动切主机，列表仅展示当前 worktree 记录
                    </Text>
                  </Stack>
                </Box>

                {(() => {
                  const gState = read(guidanceStateAtom);
                  const gReady = gState.hostId === hostId && gState.status !== null;
                  const gStatus = gReady ? gState.status : null;
                  const gLoading = gState.loading && gState.hostId === hostId;
                  const gAgents = gStatus?.agents ?? [];
                  const activeCount = gAgents.filter((a) => a.state === "active").length;
                  const supportedCount = gAgents.filter((a) => a.supported).length;
                  const gBadge: { readonly tone: Tone; readonly label: string } = gLoading && !gStatus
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

                  const agentBadgeInfo = (state: GuidanceAgentState): { readonly tone: Tone; readonly label: string } => {
                    switch (state) {
                      case "active":
                        return { tone: "success", label: "已生效" };
                      case "needs_trust":
                        return { tone: "warning", label: "待确认信任" };
                      case "disabled_by_user":
                        return { tone: "neutral", label: "已被禁用" };
                      case "partial":
                        return { tone: "warning", label: "部分生效" };
                      case "paused_by_switch":
                        return { tone: "neutral", label: "已关闭" };
                      case "not_installed":
                        return { tone: "neutral", label: "未安装" };
                      case "unsupported":
                        return { tone: "neutral", label: "暂不支持" };
                    }
                  };

                  const runGuidance = async (action: "install" | "uninstall" | "on" | "off", agent?: string) => {
                    const actionHost = hostId;
                    const pKey = `guidance-${action}-${agent ?? "all"}`;
                    set(pendingActionAtom, pKey);
                    set(noticeAtom, null);
                    try {
                      const res = await plugin.request<V1GuidanceActionResponse>(
                        "v1.guidance.action",
                        { hostId: actionHost, action, ...(agent ? { agent } : {}) },
                        { timeoutMs: REQUEST_TIMEOUT_MS },
                      );
                      if ((read(selectedHostAtom) || "local") !== actionHost) return;
                      if (res?.ok) {
                        if (res.status) {
                          set(guidanceStateAtom, { hostId: actionHost, loading: false, status: res.status, error: null });
                        } else {
                          void loadGuidanceStatus();
                        }
                        const hasWarn = Array.isArray(res.warnings) && res.warnings.length > 0;
                        set(noticeAtom, {
                          tone: hasWarn ? "warning" : "success",
                          text: res.message ?? "已更新 Agent 自动提醒",
                        });
                      } else {
                        set(noticeAtom, { tone: "danger", text: res?.error ?? "更新 Agent 自动提醒失败" });
                      }
                    } catch (err) {
                      if ((read(selectedHostAtom) || "local") === actionHost) {
                        set(noticeAtom, {
                          tone: "danger",
                          text: err instanceof Error ? err.message : "更新 Agent 自动提醒失败",
                        });
                      }
                    } finally {
                      if (read(pendingActionAtom) === pKey) set(pendingActionAtom, null);
                    }
                  };

                  const gActionDisabled = isBusy || gLoading || !hostReady;
                  return (
                    <Box {...SYSTEM_CARD}>
                      <Row justify="between" align="center" gap="xs">
                        <Text size="sm" weight="semibold">Agent 自动提醒</Text>
                        <Row gap="xs" align="center">
                          <StatusPill tone={gBadge.tone} label={gBadge.label} />
                          <IconButton
                            icon="refresh"
                            label="刷新 Agent 提醒状态"
                            tooltip="刷新 Agent 提醒状态"
                            size="xs"
                            variant="ghost"
                            disabled={gLoading || !hostReady}
                            onPress={() => void loadGuidanceStatus()}
                          />
                        </Row>
                      </Row>
                      <Text size="xs" muted>
                        会话启动、压缩后与每轮开始按需提醒先审方案再审查，不拦截操作、不污染仓库。
                      </Text>
                      {gState.error && gState.hostId === hostId ? (
                        <Text size="xs" tone="warning">{gState.error}</Text>
                      ) : gLoading && !gStatus ? (
                        <Skeleton shape="text" lines={2} label="读取 Agent 自动提醒状态" />
                      ) : gStatus ? (
                        <Stack gap="xs">
                          <Switch
                            label="启用自动提醒"
                            checked={gStatus.enabled}
                            disabled={gActionDisabled}
                            onChange={(checked: boolean) => void runGuidance(checked ? "on" : "off")}
                          />
                          <Row gap="xs" wrap>
                            <Button
                              size="xs"
                              variant="outline"
                              disabled={gActionDisabled || supportedCount === 0}
                              onPress={() => void runGuidance("install")}
                            >
                              {pending === "guidance-install-all" ? "安装中…" : "一键安装"}
                            </Button>
                            <Button
                              size="xs"
                              variant="ghost"
                              disabled={gActionDisabled || supportedCount === 0}
                              onPress={() => void runGuidance("uninstall")}
                            >
                              {pending === "guidance-uninstall-all" ? "移除中…" : "全部移除"}
                            </Button>
                          </Row>
                          {gAgents.length === 0 ? (
                            <Text size="xs" muted>当前主机未检测到已安装 Agent。</Text>
                          ) : (
                            <Stack gap="xs">
                              {gAgents.map((ag) => {
                                const badge = agentBadgeInfo(ag.state);
                                const iconSrc = modelIconPath(ag.id, "", isDarkTheme);
                                const subText =
                                  ag.state === "active"
                                    ? null
                                    : ag.actionHint ?? ag.reason;
                                return (
                                  <Stack key={ag.id} gap="none">
                                    <Row justify="between" align="center" gap="xs">
                                      <Row gap="xs" align="center">
                                        <BrandIcon src={iconSrc} size={16} />
                                        <Text size="sm" weight="medium">{ag.name}</Text>
                                      </Row>
                                      <Row gap="xs" align="center">
                                        <StatusPill tone={badge.tone} label={badge.label} />
                                        {ag.supported && (ag.state === "not_installed" || ag.state === "partial") ? (
                                          <Button
                                            size="xs"
                                            variant="ghost"
                                            disabled={gActionDisabled}
                                            onPress={() => void runGuidance("install", ag.id)}
                                          >
                                            {ag.state === "partial" ? "补齐" : "安装"}
                                          </Button>
                                        ) : ag.supported && (ag.state === "active" || ag.state === "needs_trust" || ag.state === "disabled_by_user" || ag.state === "paused_by_switch") ? (
                                          <Button
                                            size="xs"
                                            variant="ghost"
                                            disabled={gActionDisabled}
                                            onPress={() => void runGuidance("uninstall", ag.id)}
                                          >
                                            移除
                                          </Button>
                                        ) : null}
                                      </Row>
                                    </Row>
                                    {subText ? (
                                      <Text size="xs" muted>{subText}</Text>
                                    ) : null}
                                  </Stack>
                                );
                              })}
                            </Stack>
                          )}
                        </Stack>
                      ) : null}
                    </Box>
                  );
                })()}

                <Box {...SYSTEM_CARD}>
                  <Row justify="between" align="center" gap="xs">
                    <Text size="sm" weight="semibold">版本与维护</Text>
                    {snap && !snap.cliMissing && snap.cliUpdateAvailable ? <StatusPill tone="warning" label="版本过旧" /> : null}
                  </Row>
                  {renderSysRow("插件", <Text size="xs">{`v${snap?.pluginVersion ?? "—"}`}</Text>)}
                  {renderSysRow("CLI", <Text size="xs">{cliVersionText}</Text>)}
                  {snap?.localCliPath
                    ? renderCopyPathRow("路径", snap.localCliPath, "—", "复制 CLI 路径", "CLI 路径已复制")
                    : null}
                  {snap && !snap.cliMissing && snap.cliUpdateAvailable ? (
                    <Row justify="between" align="center" gap="xs">
                      <Box grow minWidth={0}><Text size="xs" muted truncate>{manualUpgradeCmd}</Text></Box>
                      <IconButton icon="copy" label="复制升级命令" tooltip="复制升级命令" size="xs" variant="ghost" onPress={() => copyTextWithNotice(manualUpgradeCmd, "升级命令已复制到剪贴板")} />
                    </Row>
                  ) : null}
                  <Row gap="xs" wrap>
                    {snap?.cliMissing ? (
                      <Button size="xs" variant="solid" icon="download" disabled={cliActionLocked} onPress={() => handleInstallCli()}>{pending === "install-cli" ? "安装中…" : "安装 CLI"}</Button>
                    ) : snap?.cliUpdateAvailable && targetCliVersion ? (
                      <Button size="xs" variant="solid" tone="accent" icon="upload" disabled={cliActionLocked} onPress={() => handleInstallCli()}>{pending === "install-cli" ? "升级中…" : `升级至 v${targetCliVersion}`}</Button>
                    ) : null}
                    <Button size="xs" variant="outline" disabled={isBusy} onPress={handleCheckUpdate}>{pending === "check-update" ? "检查中…" : "检查更新"}</Button>
                    {snap && !snap.cliMissing ? <Button size="xs" variant="ghost" icon="download" disabled={cliActionLocked} onPress={() => handleInstallCli({ reinstall: true })}>{pending === "reinstall-cli" ? "重装中…" : "重装"}</Button> : null}
                  </Row>
                </Box>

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
                      <Button
                        size="xs"
                        variant="outline"
                        icon="download"
                        disabled={diag.loading && diag.hostId !== hostId}
                        onPress={handleExportDiagnostics}
                      >
                        导出
                      </Button>
                      <Button
                        size="xs"
                        variant="outline"
                        icon="copy"
                        disabled={diag.loading && diag.hostId !== hostId}
                        onPress={handleCopyDiagnostics}
                      >
                        复制
                      </Button>
                      <IconButton
                        icon="refresh"
                        label="刷新日志"
                        tooltip="刷新日志"
                        size="xs"
                        variant="ghost"
                        disabled={diag.loading}
                        onPress={() => void loadDiagnostics()}
                      />
                      <IconButton
                        icon="delete"
                        label="清空日志"
                        tooltip="清空当前主机日志"
                        size="xs"
                        variant="ghost"
                        disabled={diag.count === 0}
                        onPress={handleClearDiagnostics}
                      />
                    </Row>
                    <CodeView
                      code={getCurrentDiagText()}
                      language="log"
                      maxHeight="md"
                      wrap
                    />
                  </Stack>
                </Collapsible>

                <Collapsible
                  title="环境详情"
                  description={catalogFetchedAt != null ? `${catalogCount} 个模型` : "策略路径与模型目录"}
                >
                  <Stack gap="xs">
                    {renderCopyPathRow("全局策略", globalPolicyPath, "未配置（内置默认）", "复制全局策略路径", "全局策略路径已复制")}
                    {renderCopyPathRow("仓库覆盖", repoPolicyPath, "无覆盖", "复制仓库策略路径", "仓库策略路径已复制")}
                    <Separator />
                    {renderSysRow("模型数量", <Text size="xs" muted={catalogFetchedAt == null}>{catalogFetchedAt != null ? `${catalogCount} 个` : "—"}</Text>)}
                    {renderSysRow("上次读取", catalogFetchedAt != null ? <RelativeTime at={catalogFetchedAt} /> : <Text size="xs" muted>—</Text>)}
                    {renderSysRow("告警", <Text size="xs">{`${catalogWarnings} 条`}</Text>)}
                  </Stack>
                </Collapsible>
              </Stack>
            );
          })()
        ) : null}
      </Stack>
    );
  };

  const renderMain = () => (
    <Tabs
      value={tab}
      label="OwlGate 视图"
      onChange={handleTabChange}
    >
      <Tab value="reviewer" icon="check" label="Reviewer">
        {renderReviewerTab()}
      </Tab>
      <Tab value="oracle" icon="bot" label="Oracle">
        {renderOracleTab()}
      </Tab>
      <Tab value="settings" icon="settings" label={isDirty ? "设置 •" : "设置"}>
        {renderSettings()}
      </Tab>
    </Tabs>
  );

  // ONE single unified notice bar at the top of the panel (no scattered Callouts inside tabs/pickers).
  const hasPriorSuccess = Boolean(snap && snap.lastSuccessAt !== null);
  const staleSinceIso = snap ? (snap.lastSuccessAt ?? snap.refreshedAt) : null;
  const staleSinceMs = staleSinceIso ? Date.parse(staleSinceIso) : Number.NaN;
  const isOverOneMinuteStale = Boolean(
    snap && isStaleSnapshot && Number.isFinite(staleSinceMs) && Date.now() - staleSinceMs > STALE_RED_BANNER_MS,
  );
  const staleClock = formatClockTime(staleSinceIso);
  const staleErr = lastFetchErr ?? snap?.hostError ?? null;
  const staleTitle = hasPriorSuccess ? `未更新 · 最后成功 ${staleClock}` : "未更新 · 尚未连接成功";
  const staleUpgradeAction =
    cliUpgradeReady && snap?.cliUpdateAvailable
      ? {
          label: pending === "install-cli" ? "升级中…" : `升级至 v${targetCliVersion ?? snap.pluginVersion}`,
          icon: "upload",
          tone: "accent" as const,
          onPress: () => handleInstallCli(),
        }
      : undefined;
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
      ? { tone: "warning" as const, title: staleTitle, text: staleErr, ...(staleUpgradeAction ? { action: staleUpgradeAction } : {}) }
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

  const unifiedNotice:
    | {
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
      }
    | null = notice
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
                  const expectHash = resolveExpectHash(isGlobalScope ? "global" : "repo");
                  const expectPath = isGlobalScope ? undefined : resolveExpectRepoPath();
                  void runConfigMutation(
                    "save-config",
                    "v1.config.save",
                    {
                      scope: isGlobalScope ? "global" : "repo",
                      ...(scopeRepoRoot ? { repoRoot: scopeRepoRoot } : {}),
                      ...(expectHash !== undefined ? { expectHash } : {}),
                      ...(expectPath ? { expectPath } : {}),
                      patch: conflictRetry.patch,
                    },
                    "配置已覆盖保存",
                  );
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
            title: snap.cliUpdateAvailable
              ? `${hostLabel} CLI 需要升级`
              : `主机 ${hostLabel} 连接异常`,
            text: snap.hostError,
            ...(snap.cliUpdateAvailable
              ? {
                  action: {
                    label:
                      pending === "install-cli"
                        ? "升级中…"
                        : `升级至 v${targetCliVersion ?? snap.pluginVersion}`,
                    icon: "upload",
                    tone: "accent" as const,
                    onPress: () => handleInstallCli(),
                  },
                }
              : {}),
          }
        : snap?.policy?.error
          ? {
              tone: "danger",
              title: "策略配置错误",
              text: snap.policy.error,
            }
          : null;

  return (
    <Box direction="column" gap="xs" height="100%" minHeight={0}>
      <Box direction="column" gap="xs" shrink={false}>
        <Row justify="between" align="center" gap="xs">
          <Row gap="xs" align="center">
            <Heading level={2}>OwlGate</Heading>
            <StatusPill tone={headerStatus.tone} label={headerStatus.text} />
          </Row>
          <Row gap="xs" align="center">
            <Box maxWidth={168} shrink={false}>
              <Select
                label="服务器主机"
                labelHidden
                value={hostId}
                options={hostOptions}
                onChange={(v: string) => void switchHost(v, { manual: true })}
              />
            </Box>
            <IconButton
              icon="refresh"
              label="刷新"
              tooltip="刷新当前主机状态"
              size="sm"
              variant="ghost"
              disabled={isRefreshing}
              onPress={() => void refreshSnapshot(undefined, true)}
            />
          </Row>
        </Row>

        {unifiedNotice ? (
          <Callout
            tone={unifiedNotice.tone}
            {...(unifiedNotice.title ? { title: unifiedNotice.title } : {})}
          >
            <Row justify="between" align="center" gap="xs" wrap>
              <Box grow minWidth={0}>
                <Text size="xs">{unifiedNotice.text}</Text>
              </Box>
              {unifiedNotice.action ? (
                <Button
                  size="xs"
                  variant="solid"
                  {...(unifiedNotice.action.tone ? { tone: unifiedNotice.action.tone } : {})}
                  {...(unifiedNotice.action.icon ? { icon: unifiedNotice.action.icon } : {})}
                  disabled={cliActionLocked}
                  onPress={unifiedNotice.action.onPress}
                >
                  {unifiedNotice.action.label}
                </Button>
              ) : null}
              {unifiedNotice.dismissible ? (
                <Button
                  size="xs"
                  variant="ghost"
                  onPress={() => {
                    set(noticeAtom, null);
                    set(conflictRetryAtom, null);
                  }}
                >
                  关闭
                </Button>
              ) : null}
            </Row>
          </Callout>
        ) : null}

        {isLoading ? (
          <Row gap="xs" align="center">
            <Spinner label={`正在连接 ${hostLabel}…`} labelHidden />
            <Text size="xs" muted>{`连接 ${hostLabel}…`}</Text>
          </Row>
        ) : null}
      </Box>

      <Box direction="column" gap="sm" grow minHeight={0} scroll="y">
        {renderMain()}
      </Box>

      <Box direction="column" gap="xs" shrink={false}>
        <Separator />
        <Row justify="between" align="center" gap="xs">
          <Box grow minWidth={0}>
            <Row gap="xs" align="center">
              {snap?.cliMissing ? (
                <Row gap="xs" align="center">
                  <Text size="xs" muted truncate>
                    {`v${snap.pluginVersion}`}
                  </Text>
                  <StatusPill tone="danger" label="CLI 未装" />
                  <Button
                    size="xs"
                    variant="solid"
                    icon="download"
                    tooltip={`安装 CLI v${targetCliVersion ?? snap.pluginVersion}`}
                    disabled={cliActionLocked}
                    onPress={() => handleInstallCli()}
                  >
                    {pending === "install-cli" ? "安装中…" : "安装"}
                  </Button>
                </Row>
              ) : snap?.cliVersion && snap.cliUpdateAvailable ? (
                <Row gap="xs" align="center">
                  <Text size="xs" muted truncate>
                    {`v${snap.pluginVersion} · CLI ${snap.cliVersion}`}
                  </Text>
                  <Button
                    size="xs"
                    variant="solid"
                    tone="accent"
                    icon="upload"
                    tooltip={`升级 CLI 至 v${targetCliVersion ?? snap.pluginVersion}`}
                    disabled={cliActionLocked}
                    onPress={() => handleInstallCli()}
                  >
                    {pending === "install-cli" ? "升级中…" : "升级"}
                  </Button>
                </Row>
              ) : (
                <Text size="xs" muted truncate>
                  {snap?.cliVersion
                    ? `插件 v${snap.pluginVersion} · CLI v${snap.cliVersion}`
                    : `插件 v${snap?.pluginVersion ?? "—"} · CLI —`}
                </Text>
              )}
            </Row>
          </Box>
          {hostReady ? (
            <Box shrink={false}>
              <Row gap="xs" align="center">
                <Button
                  size="xs"
                  variant={snap?.presence === "resting" ? "solid" : "outline"}
                  tone={snap?.presence === "resting" ? "accent" : "neutral"}
                  tooltip={snap?.presence === "resting" ? "休息托管中，点击切回在线" : "开启休息托管"}
                  disabled={isBusy}
                  onPress={() =>
                    handleSetPresence(snap?.presence === "resting" ? "online" : "resting")
                  }
                >
                  {snap?.presence === "resting" ? "托管中" : "托管"}
                </Button>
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
              </Row>
            </Box>
          ) : null}
        </Row>
      </Box>
    </Box>
  );
}
