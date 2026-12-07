import {
  atom, Badge, Box, Button, Callout, Code, CodeView, Collapsible, EmptyState, env, files, Grid, Heading, IconButton, Image, Input,
  KeyValue, List, ListItem, plugin, read, Row, Select, Separator, set, Slider, Spinner, Stack, Switch, Tab, Tabs, Text,
  type PanelContext,
} from "orca";
import type {
  ActiveRunView,
  ChainEntryView,
  CockpitSnapshot,
  DiagnosticLogEntry,
  DiagnosticsListResponse,
  GateRole,
  HostCheckUpdateResponse,
  HostStatusView,
  ModelOptionView,
  ModelsListResponse,
  PendingEscalationView,
  RecentRunView,
  RoleChainView,
  SnapshotCachedResponse,
  VerdictDetailView,
  VerdictGetResponse,
  WorkspaceHostChangedEvent,
  WorkspaceHostResponse,
} from "./protocol.js";

type Tone = "neutral" | "accent" | "success" | "warning" | "danger";
type PanelTab = "overview" | "history";
type SettingsTab = "models" | "defense" | "system";
interface ActionResult { readonly ok: boolean; readonly message?: string; readonly error?: string }
interface VerdictViewState {
  readonly runId: string;
  readonly loading: boolean;
  readonly detail: VerdictDetailView | null;
  readonly error: string | null;
}

const DEFAULT_HOSTS: readonly HostStatusView[] = [
  { hostId: "local", label: "本地", reachable: true, stale: false, lastSuccessIso: null, errorMessage: null },
];
const activeTab = atom<string>("panelTab", "overview", { persist: "storage" });
const settingsOpen = atom<boolean>(false);
const settingsTab = atom<SettingsTab>("models");
const selectedHost = atom<string>("host", "local", { persist: "storage" });
const selectedRepo = atom<string>("");
const snapshot = atom<CockpitSnapshot | null>(null);
const knownHosts = atom<readonly HostStatusView[]>(DEFAULT_HOSTS);
const loading = atom<boolean>(true);
const refreshing = atom<boolean>(false);
const freshHosts = atom<Readonly<Record<string, boolean>>>({});
const nowTick = atom<number>(Date.now());
const pendingAction = atom<string | null>(null);
const feedback = atom<{ tone: Tone; text: string } | null>(null);
const confirmForge = atom<{ readonly hostId: string; readonly repoPath: string } | null>(null);
const draftScheduleEnabled = atom<boolean>(true);
const draftStart = atom<string>("23:00");
const draftEnd = atom<string>("09:00");
const draftTimezone = atom<string>("UTC");
const EMPTY_ROLE: RoleChainView = { crossFamily: true, chain: [] };
const NO_TOUCHED_ROLES: Record<GateRole, boolean> = { reviewer: false, oracle: false };
const draftChains = atom<Record<GateRole, RoleChainView>>({ reviewer: EMPTY_ROLE, oracle: EMPTY_ROLE });
const touchedRoles = atom<Record<GateRole, boolean>>(NO_TOUCHED_ROLES);
const orcaModels = atom<readonly ModelOptionView[]>([]);
const modelsState = atom<{ loading: boolean; error: string | null }>({ loading: false, error: null });
const openPicker = atom<{ readonly role: GateRole; readonly index: number } | null>(null);
const pickerAgent = atom<string>("");
const pickerQuery = atom<string>("");
const verdictState = atom<VerdictViewState | null>(null);
const diagState = atom<{ hostId: string | null; loading: boolean; count: number; reportText: string }>({
  hostId: null,
  loading: false,
  count: 0,
  reportText: "",
});
const panelLogTail: DiagnosticLogEntry[] = [];

const AGENTS = [
  { value: "claude", label: "Claude" },
  { value: "codex", label: "Codex" },
  { value: "antigravity", label: "Antigravity" },
  { value: "opencode", label: "OpenCode" },
];
const EFFORTS = [
  { value: "low", label: "低" },
  { value: "medium", label: "中" },
  { value: "high", label: "高" },
  { value: "xhigh", label: "超高" },
];
const ROLES: readonly { role: GateRole; title: string }[] = [
  { role: "reviewer", title: "Reviewer" },
  { role: "oracle", title: "Oracle" },
];
const SNAPSHOT_TIMEOUT_MS = 90_000;
const ACTION_TIMEOUT_MS = 90_000;

export function mergeModelCatalogs(
  fromOrca: readonly ModelOptionView[],
  fromHost: readonly ModelOptionView[],
): readonly ModelOptionView[] {
  if (fromOrca.length === 0) return fromHost;
  if (fromHost.length === 0) return fromOrca;
  const orcaAgents = new Set(fromOrca.map((m) => m.agent));
  return [...fromOrca, ...fromHost.filter((m) => !orcaAgents.has(m.agent))];
}

const COMMON_TIMEZONES: readonly string[] = [
  "Asia/Shanghai",
  "Asia/Hong_Kong",
  "Asia/Tokyo",
  "Asia/Singapore",
  "UTC",
  "America/Los_Angeles",
  "America/New_York",
  "Europe/London",
  "Europe/Berlin",
  "Australia/Sydney",
];
export const localIanaTimezone = (): string => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
};
const pad2 = (n: number): string => String(n).padStart(2, "0");
export function formatUtcOffset(date: Date): string {
  const offsetMin = -date.getTimezoneOffset();
  if (offsetMin === 0) return "UTC";
  const sign = offsetMin > 0 ? "+" : "-";
  const abs = Math.abs(offsetMin);
  const h = Math.floor(abs / 60);
  const m = abs % 60;
  return m === 0 ? `UTC${sign}${h}` : `UTC${sign}${h}:${pad2(m)}`;
}
const normalizeTab = (raw: string): PanelTab => (raw === "history" ? "history" : "overview");
export function formatShortTime(iso: string): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}
export function formatFullTime(iso: string): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())} (${formatUtcOffset(d)})`;
}
export function formatLocalClock(iso: string, includeSeconds = true): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return includeSeconds
    ? `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`
    : `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}
function formatTimezoneLabel(tz: string): string {
  try {
    const parts = new Intl.DateTimeFormat("en-US", { timeZone: tz, timeZoneName: "shortOffset" }).formatToParts(new Date());
    const off = parts.find((p) => p.type === "timeZoneName")?.value?.replace(/^GMT/, "UTC");
    return off ? `${tz} (${off})` : tz;
  } catch {
    return tz;
  }
}
const GATE_LABELS: Record<string, string> = { "release-qa": "发布审查", "plan-review": "方案审查", decision: "决策", arbitration: "仲裁" };
const DECISION_LABELS: Record<string, string> = {
  APPROVED: "通过", PASS: "通过", REJECTED: "驳回", DENY: "拒绝", FAILED: "失败", ESCALATE_HUMAN: "待人工", ESCALATED: "待人工",
  WAIVE_AND_MERGE: "豁免合入", EXTEND: "延长复审", RUNNING: "运行中", SETTLING: "结算中", COMPLETED: "完成", PENDING: "排队中",
};
export const gateLabel = (g: string) => GATE_LABELS[g] ?? g;
export const repoName = (slug: string) => slug.split("/").pop() || slug;
export const runDisplayRepo = (run: { readonly repo?: string; readonly repoDisplay?: string }) => run.repoDisplay || repoName(run.repo ?? "");
export const decisionLabel = (d: string) => (d.toUpperCase().startsWith("DECIDE") ? "已决策" : (DECISION_LABELS[d.toUpperCase()] ?? d));
export const formatTokens = (n?: number) => (n === undefined ? null : n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}k` : String(n));
export function formatDuration(ms?: number): string | null {
  if (ms === undefined) return null;
  const sec = Math.round(ms / 1000);
  return sec < 60 ? `${sec}s` : sec < 3600 ? `${Math.floor(sec / 60)}m ${sec % 60}s` : `${Math.floor(sec / 3600)}h ${Math.floor((sec % 3600) / 60)}m`;
}
/** Primary title for an execution record: outcome (with blocking findings count), repo name, and branch. */
export function runTitle(run: RecentRunView): string {
  const dec = decisionLabel(run.decision);
  const head = run.findings && run.findings > 0 ? `${dec}(${run.findings})` : dec;
  const repo = runDisplayRepo(run);
  const target = run.branch ? `${repo} / ${run.branch}` : repo;
  return `${head} · ${target}`;
}
/** Secondary line for an execution record: gate type, model, duration, tokens, and local timestamp with seconds. */
export function runSummaryLine(run: RecentRunView): string {
  const tokens = formatTokens(run.tokens);
  return [gateLabel(run.gate), run.model, formatDuration(run.durationMs), tokens ? `${tokens} tok` : null, formatShortTime(run.updatedAt)]
    .filter(Boolean)
    .join(" · ");
}
/** Resolve a bundled official brand PNG icon path for an agent/model, adapting monochrome marks to light/dark themes. */
export function modelIconPath(agent: string, model: string, isDark: boolean): string | null {
  const a = agent.trim().toLowerCase();
  const m = model.trim().toLowerCase();
  if (a === "antigravity") return "assets/icons/antigravity.png";
  if (a === "claude" || m.includes("claude") || m.includes("opus") || m.includes("sonnet") || m.includes("haiku")) return "assets/icons/claude.png";
  if (a === "codex" || m.includes("gpt") || m.includes("codex") || /(?:^|[/-])o[134](?:$|[.-])/.test(m)) return isDark ? "assets/icons/openai-dark.png" : "assets/icons/openai-light.png";
  if (m.includes("gemini")) return "assets/icons/gemini.png";
  if (m.includes("deepseek")) return "assets/icons/deepseek.png";
  if (m.includes("qwen")) return "assets/icons/qwen.png";
  if (a === "grok" || m.includes("grok")) return isDark ? "assets/icons/grok-dark.png" : "assets/icons/grok-light.png";
  if (a === "opencode") return isDark ? "assets/icons/opencode-dark.png" : "assets/icons/opencode-light.png";
  return null;
}
const AGENT_LABELS: Record<string, string> = {
  claude: "Claude",
  codex: "Codex",
  antigravity: "Antigravity",
  opencode: "OpenCode",
};
const EFFORT_LABELS: Record<string, string> = { default: "默认", low: "低", medium: "中", high: "高", xhigh: "超高" };
type Effort = NonNullable<ChainEntryView["effort"]>;
const DEFAULT_EFFORT = "default";
type ModelKind = "model" | "alias" | "group";
/** Versioned/named models first, then bare "latest" aliases (opus, sonnet…), then routing groups. */
export const modelKind = (m: ModelOptionView): ModelKind =>
  m.model.startsWith("group/") || m.model.includes("/group/")
    ? "group"
    : !/\d/.test(m.model) && !m.model.includes("-") && !m.model.includes("/")
      ? "alias"
      : "model";
const KIND_ORDER: Record<ModelKind, number> = { model: 0, alias: 1, group: 2 };
export const sortModels = (list: readonly ModelOptionView[]) => [...list].sort((a, b) => KIND_ORDER[modelKind(a)] - KIND_ORDER[modelKind(b)]);
/** Short display name: the catalog label without its id or "routing group" suffix. */
export const modelName = (m: ModelOptionView) => (m.label ?? m.model).replace(/\s*·\s*routing group$/i, "").replace(/^Group\s+/i, "").trim() || m.model;
const KIND_BADGES: Record<ModelKind, string | undefined> = { model: undefined, alias: "跟随最新", group: "路由组" };
const KIND_HEADINGS: Record<ModelKind, string> = { model: "", alias: "── 跟随最新 ──", group: "── 路由组 ──" };
/** One agent's models, grouped with disabled heading rows (kept for programmatic compatibility). */
export function modelSelectOptions(list: readonly ModelOptionView[], current: string): { value: string; label: string; disabled?: boolean }[] {
  const out: { value: string; label: string; disabled?: boolean }[] = [];
  let lastKind: ModelKind | null = null;
  for (const m of sortModels(list)) {
    const kind = modelKind(m);
    if (kind !== lastKind && KIND_HEADINGS[kind] && out.length > 0) out.push({ value: `__heading_${kind}`, label: KIND_HEADINGS[kind], disabled: true });
    lastKind = kind;
    out.push({ value: m.model, label: modelName(m) });
  }
  return current && !out.some((o) => o.value === current) ? [{ value: current, label: `${current}（当前）` }, ...out] : out;
}
/** Filter models for the unified Bot-style picker: empty query narrows to activeAgent, non-empty searches all agents & models. */
export function filterModelsForPicker(
  allModels: readonly ModelOptionView[],
  activeAgent: string,
  query: string,
): readonly ModelOptionView[] {
  const q = query.trim().toLowerCase();
  if (!q) return sortModels(allModels.filter((m) => m.agent === activeAgent));
  return sortModels(
    allModels.filter((m) => {
      const aLabel = (AGENT_LABELS[m.agent] ?? m.agent).toLowerCase();
      return (
        m.agent.toLowerCase().includes(q) ||
        aLabel.includes(q) ||
        m.model.toLowerCase().includes(q) ||
        modelName(m).toLowerCase().includes(q)
      );
    }),
  );
}
export function candidateSummary(entryView: ChainEntryView, catalog: readonly ModelOptionView[]): string {
  const found = catalog.find((m) => m.agent === entryView.agent && m.model === entryView.model);
  const name = found ? modelName(found) : entryView.model || "选择模型";
  const aLabel = AGENT_LABELS[entryView.agent] ?? entryView.agent;
  const eLabel = EFFORT_LABELS[entryView.effort ?? DEFAULT_EFFORT] ?? entryView.effort ?? "默认";
  return `${aLabel} · ${name} · ${eLabel}`;
}
const AGENT_STATE_LABELS: Record<string, string> = { working: "工作中", blocked: "等待处理", waiting: "等待处理", done: "已完成" };
export function formatAgeSince(iso: string | undefined, nowMs = Date.now()): string {
  if (!iso) return "";
  const parsed = Date.parse(iso);
  if (!Number.isFinite(parsed)) return "";
  const sec = Math.max(0, Math.floor((nowMs - parsed) / 1000));
  if (sec < 60) return `更新于 ${sec} 秒前`;
  if (sec < 3600) return `更新于 ${Math.floor(sec / 60)} 分钟前`;
  return `更新于 ${Math.floor(sec / 3600)} 小时前`;
}
export function computeRunElapsedSec(
  run: Pick<ActiveRunView, "startedAt" | "updatedAt" | "elapsedSec">,
  nowMs = Date.now(),
): number {
  const refIso = run.startedAt || run.updatedAt;
  if (refIso) {
    const parsed = Date.parse(refIso);
    if (Number.isFinite(parsed)) return Math.max(0, Math.floor((nowMs - parsed) / 1000));
  }
  return Math.max(0, run.elapsedSec);
}
/** Active run line: branch, the coding agent Orca sees there, and how long the run has been going. */
export function activeRunLine(run: ActiveRunView, nowMs = Date.now()): string {
  const author = run.authorAgent ? `${AGENT_LABELS[run.authorAgent] ?? run.authorAgent} ${AGENT_STATE_LABELS[run.authorState ?? ""] ?? run.authorState ?? ""}`.trim() : null;
  const elapsedSec = computeRunElapsedSec(run, nowMs);
  return [run.branch, author, elapsedSec > 0 ? `已运行 ${formatDuration(elapsedSec * 1000)}` : null].filter(Boolean).join(" · ") || "审查中";
}
function decisionTone(d: string): Tone {
  const u = d.toUpperCase();
  return u === "APPROVED" || u === "WAIVE_AND_MERGE" || u.startsWith("DECIDE") || u === "PASS"
    ? "success"
    : u === "REJECTED" || u === "FAILED" || u === "DENY"
      ? "danger"
      : u === "ESCALATE_HUMAN" || u === "ESCALATED"
        ? "warning"
        : u === "EXTEND"
          ? "accent"
          : "neutral";
}
function decisionIcon(d: string): string {
  const u = d.toUpperCase();
  return u === "APPROVED" || u === "WAIVE_AND_MERGE" || u.startsWith("DECIDE") || u === "PASS"
    ? "check"
    : u === "REJECTED" || u === "FAILED" || u === "DENY"
      ? "error"
      : u === "ESCALATE_HUMAN" || u === "ESCALATED"
        ? "warning"
        : u === "EXTEND"
          ? "refresh"
          : "file-text";
}

let snapshotReqSeq = 0;
let snapshotReqHost: string | null = null;
let modelsReqSeq = 0;
let modelsReqHost: string | null = null;
let verdictReqSeq = 0;
let diagReqSeq = 0;
let actionSeq = 0;
let panelOpenAtMs: number | null = null;
let recordedFirstPaint = false;
let recordedInteractive = false;
let lastPresenceExpiryRefreshKey = "";
let hostSyncSeq = 0;
let currentWorkspaceId: string | null = null;
let lastSyncedWorkspaceId: string | null = null;
let lastSyncedHostId: string | null = null;
let manualPinnedWorkspaceId: string | null = null;
let startupHostResolved = false;
let manualOverrideBeforeStartup = false;
let deferredHostChange: WorkspaceHostChangedEvent | null = null;
const lastSnapSeqByHost = new Map<string, number>();

// Keep panel.tsx free of relative runtime imports (Orca compiles panel as a standalone single file).
// Parity with src/apps/plugin/diagnostics.ts is enforced by tests/unit/review-convergence.test.ts.
const PANEL_SENSITIVE_KEY =
  "(?:[\"'])?[A-Za-z0-9_-]*(?:TOKEN|SECRET|PASSWORD|PASSWD|API[-_]?KEY|PRIVATE[-_]?KEY|ACCESS[-_]?KEY|AUTH[-_]?KEY|CREDENTIAL|COOKIE|SESSION[-_]?ID|AUTHORIZATION)[A-Za-z0-9_-]*(?:[\"'])?";
const PANEL_KV_PREFIX = `${PANEL_SENSITIVE_KEY}\\s*[:=]\\s*`;
const PANEL_LINE_HEADER =
  "(?:Proxy-)?Authorization|(?:Set-)?Cookie|X-API-Key|X-Auth-Token|X-Access-Token";
const PANEL_SECRET_PATTERNS: readonly (readonly [RegExp, string])[] = [
  [/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g, "[REDACTED_PRIVATE_KEY]"],
  [/\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/g, "[REDACTED_GH_TOKEN]"],
  [/\bgithub_pat_[A-Za-z0-9_]{20,}\b/g, "[REDACTED_GH_PAT]"],
  [/\bglpat-[A-Za-z0-9_-]{16,}\b/g, "[REDACTED_GL_TOKEN]"],
  [/\bsk-[A-Za-z0-9_-]{20,}\b/g, "[REDACTED_API_KEY]"],
  [/\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g, "[REDACTED_SLACK_TOKEN]"],
  [/\bAKIA[0-9A-Z]{16}\b/g, "[REDACTED_AWS_KEY]"],
  [/([a-z][a-z0-9+.-]*:\/\/[^:\s/@]+:)[^@\s/]+(@)/gi, "$1[REDACTED]$2"],
  [new RegExp(`(${PANEL_KV_PREFIX})(["'])(?:\\\\.|(?!\\2)[^\\\\])*\\2`, "gi"), "$1$2[REDACTED]$2"],
  [/(\b(?:Bearer|Basic|Digest|Negotiate|NTLM|Token|AWS4-HMAC-SHA256)\s+)[^\s"',;}\r\n]+/gi, "$1[REDACTED]"],
  [new RegExp(`(\\b(?:${PANEL_LINE_HEADER})\\s*[:=]\\s*)(?:(?:["'])\\[REDACTED\\](?:["'])\\s*;[^\\r\\n]*|(?!["'])[^\\r\\n]+)`, "gi"), "$1[REDACTED]"],
  [/([?&][A-Za-z0-9_-]*(?:token|secret|password|passwd|api[-_]?key|access[-_]?key|auth[-_]?key|credential|cookie|session[-_]?id)[A-Za-z0-9_-]*=)[^&\s"'#]+/gi, "$1[REDACTED]"],
  [new RegExp(`(${PANEL_KV_PREFIX})[^\\s"',;}\\]]+`, "gi"), "$1[REDACTED]"],
];

function applyPanelSecretPatterns(raw: string): string {
  let out = raw;
  for (const [re, rep] of PANEL_SECRET_PATTERNS) out = out.replace(re, rep);
  return out;
}

export function redactPanelText(raw: string): string {
  let text = raw;
  const trimmed = raw.trim();
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      const keyRe = /(?:token|secret|password|passwd|api[-_]?key|private[-_]?key|access[-_]?key|auth[-_]?key|credential|cookie|session[-_]?id|authorization)/i;
      const scrub = (node: unknown, sensitive = false): unknown => {
        if (Array.isArray(node)) return node.map((item) => scrub(item, sensitive));
        if (node && typeof node === "object") {
          const out: Record<string, unknown> = {};
          for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
            const childSensitive = sensitive || keyRe.test(k);
            out[k] = childSensitive && typeof v === "string" ? "[REDACTED]" : scrub(v, childSensitive);
          }
          return out;
        }
        if (typeof node === "string") return sensitive ? "[REDACTED]" : applyPanelSecretPatterns(node);
        return node;
      };
      text = JSON.stringify(scrub(parsed));
    } catch {
    }
  }
  return applyPanelSecretPatterns(text).replace(/\s+/g, " ").trim();
}

function recordPanelLog(level: DiagnosticLogEntry["level"], event: string, detail: string, hostId?: string): void {
  const safeDetail = redactPanelText(detail).slice(0, 600);
  panelLogTail.push({ at: new Date().toISOString(), level, source: "panel", event, ...(hostId ? { hostId } : {}), detail: safeDetail });
  if (panelLogTail.length > 40) panelLogTail.splice(0, panelLogTail.length - 40);
  void plugin.request("diagnostics.record", { level, event, detail: safeDetail, ...(hostId ? { hostId } : {}) }).catch(() => {});
}

async function loadDiagnostics(): Promise<void> {
  const seq = ++diagReqSeq;
  const hostId = read(selectedHost);
  const prev = read(diagState);
  set(diagState, prev.hostId === hostId ? { ...prev, loading: true } : { hostId, loading: true, count: 0, reportText: "" });
  try {
    const res = await plugin.request<DiagnosticsListResponse>("diagnostics.list", { hostId }, { timeoutMs: 10_000 });
    if (seq !== diagReqSeq || read(selectedHost) !== hostId) return;
    if (res && typeof res.reportText === "string") {
      set(diagState, { hostId, loading: false, count: Array.isArray(res.entries) ? res.entries.length : 0, reportText: res.reportText });
      return;
    }
  } catch {}
  if (seq === diagReqSeq && read(selectedHost) === hostId) set(diagState, { ...read(diagState), hostId, loading: false });
}

function buildFallbackDiagText(hostId: string, snap: CockpitSnapshot | null): string {
  const scoped = panelLogTail.filter((e) => !e.hostId || e.hostId === hostId);
  const header = ["=== OwlGate Diagnostics (panel fallback) ===", `Generated: ${new Date().toISOString()}`, `Active Host: ${redactPanelText(hostId)} (CLI=${snap?.cliVersion ?? "unknown"})`, ...(snap?.discoverySummary ? [`Discovery: ${redactPanelText(snap.discoverySummary)}`] : []), ...(snap?.connection ? [`Connection: ${redactPanelText(snap.connection)}`] : []), "", `--- Panel Events (${scoped.length}) ---`];
  const lines = scoped.map((e) => `${e.at} [${e.level.toUpperCase()}] [panel] ${e.event}${e.hostId ? ` (${redactPanelText(e.hostId)})` : ""}: ${redactPanelText(e.detail)}`);
  return [...header, ...(lines.length > 0 ? lines : ["(no events recorded)"]), ""].join("\n");
}

export function applySnapshot(next: CockpitSnapshot): void {
  const currentSnap = read(snapshot);
  if (next.fromCache === true && currentSnap && currentSnap.hostId === next.hostId && currentSnap.fromCache !== true) {
    return;
  }
  const prevHost = read(selectedHost);
  const hostChanged = Boolean(next.hostId && next.hostId !== prevHost);
  const prevHostPruned = Boolean(!next.fromCache && next.hosts.length > 0 && !next.hosts.some((h) => h.hostId === prevHost));
  const localHealthy = Boolean(
    prevHost === "local" &&
      currentSnap &&
      currentSnap.hostId === "local" &&
      !currentSnap.fromCache &&
      !currentSnap.cliMissing &&
      currentSnap.protocolCompatible &&
      !currentSnap.hosts.find((h) => h.hostId === "local")?.stale,
  );
  if (hostChanged && (next.fromCache || (prevHost !== "local" && !prevHostPruned) || localHealthy)) return;
  if (!next.fromCache && typeof next.seq === "number") {
    if (next.seq < (lastSnapSeqByHost.get(next.hostId) ?? 0)) return;
    lastSnapSeqByHost.set(next.hostId, next.seq);
  }
  set(snapshot, next);
  if (next.hosts.length > 0) set(knownHosts, next.hosts);
  set(loading, false);
  const nextHostStale = Boolean(next.hosts.find((h) => h.hostId === next.hostId)?.stale);
  if (!next.fromCache) {
    const prevFresh = read(freshHosts);
    if (!prevFresh[next.hostId]) {
      set(freshHosts, { ...prevFresh, [next.hostId]: true });
    }
  }
  if (panelOpenAtMs !== null && !recordedFirstPaint) {
    recordedFirstPaint = true;
    const ms = Math.max(0, Date.now() - panelOpenAtMs);
    recordPanelLog("info", "panel.firstPaint", `ms=${ms} fromCache=${String(Boolean(next.fromCache))}`, next.hostId);
  }
  if (hostChanged) {
    set(selectedHost, next.hostId);
    set(orcaModels, []);
    set(modelsState, { loading: false, error: null });
    set(openPicker, null);
    set(pickerQuery, "");
    set(touchedRoles, NO_TOUCHED_ROLES);
    verdictReqSeq += 1;
    set(verdictState, null);
    set(diagState, { hostId: next.hostId, loading: false, count: 0, reportText: "" });
  }
  const prevForge = read(confirmForge);
  if (prevForge && (prevForge.hostId !== next.hostId || prevForge.repoPath !== (next.selectedRepo ?? ""))) {
    set(confirmForge, null);
  }
  set(selectedRepo, next.selectedRepo ?? "");
  set(draftScheduleEnabled, next.overnightWindow.enabled !== false);
  set(draftStart, next.overnightWindow.start);
  set(draftEnd, next.overnightWindow.end);
  set(draftTimezone, next.overnightWindow.timezone || localIanaTimezone());
  const touched = read(touchedRoles);
  const prevDrafts = read(draftChains);
  set(draftChains, {
    reviewer: touched.reviewer ? prevDrafts.reviewer : next.roleChains.reviewer,
    oracle: touched.oracle ? prevDrafts.oracle : next.roleChains.oracle,
  });
  if (
    panelOpenAtMs !== null &&
    !recordedInteractive &&
    !next.fromCache &&
    !nextHostStale &&
    !next.cliMissing &&
    next.protocolCompatible
  ) {
    recordedInteractive = true;
    const ms = Math.max(0, Date.now() - panelOpenAtMs);
    recordPanelLog("info", "panel.interactive", `ms=${ms}`, next.hostId);
  }
  if (hostChanged) {
    void loadModels();
    void loadDiagnostics();
  }
}

async function loadCachedSnapshot(hostId: string): Promise<void> {
  try {
    const cached = await plugin.request<SnapshotCachedResponse>("snapshot.cached", { hostId }, { timeoutMs: 5_000 });
    if (!cached || typeof cached !== "object") return;
    if (Array.isArray(cached.hosts) && cached.hosts.length > 0 && read(knownHosts).length <= 1) set(knownHosts, cached.hosts);
    if (read(selectedHost) !== hostId) return;
    if (Array.isArray(cached.models) && cached.models.length > 0 && read(orcaModels).length === 0) set(orcaModels, cached.models);
    const cur = read(snapshot);
    if ((!cur || cur.hostId !== hostId) && cached.snapshot?.hostId === hostId) applySnapshot({ ...cached.snapshot, fromCache: true });
  } catch {}
}

async function refreshSnapshot(
  repoOverride?: string | null,
  force = false,
  opts: { readonly allowLocalFallback?: boolean } = {},
): Promise<void> {
  const hostId = read(selectedHost);
  if (!force && read(refreshing) && snapshotReqHost === hostId) return;
  const seq = ++snapshotReqSeq;
  snapshotReqHost = hostId;
  set(refreshing, true);
  try {
    const repoPath = repoOverride !== undefined ? repoOverride : read(selectedRepo) || null;
    const next = await plugin.request<CockpitSnapshot>(
      "snapshot.get",
      {
        hostId,
        repoPath,
        ...(force ? { force: true } : {}),
        ...(opts.allowLocalFallback !== undefined ? { allowLocalFallback: opts.allowLocalFallback } : {}),
      },
      { timeoutMs: SNAPSHOT_TIMEOUT_MS },
    );
    if (seq !== snapshotReqSeq || read(selectedHost) !== hostId) return;
    applySnapshot(next);
    void loadDiagnostics();
  } catch (err) {
    if (seq !== snapshotReqSeq || read(selectedHost) !== hostId) return;
    const msg = err instanceof Error ? err.message : String(err);
    recordPanelLog("error", "snapshot.get", msg, hostId);
    set(loading, false);
    set(feedback, { tone: "danger", text: `刷新失败：${msg}` });
    void loadDiagnostics();
  } finally {
    if (seq === snapshotReqSeq) set(refreshing, false);
  }
}

async function loadModels(force = false): Promise<void> {
  const hostId = read(selectedHost);
  if (!force && read(modelsState).loading && modelsReqHost === hostId) return;
  const seq = ++modelsReqSeq;
  modelsReqHost = hostId;
  set(modelsState, { loading: true, error: null });
  try {
    const res = await plugin.request<ModelsListResponse>("models.list", { hostId, force }, { timeoutMs: SNAPSHOT_TIMEOUT_MS });
    if (seq !== modelsReqSeq || read(selectedHost) !== hostId) return;
    if (res.source === "unsupported") set(orcaModels, []);
    else if (res.error) set(orcaModels, mergeModelCatalogs(res.models, read(orcaModels)));
    else set(orcaModels, res.models);
    const errText = res.error ?? (res.ok || res.source === "unsupported" ? null : "未读到模型");
    if (errText) {
      recordPanelLog("warn", "models.list", errText, hostId);
      void loadDiagnostics();
    }
    set(modelsState, { loading: false, error: errText });
  } catch (err) {
    if (seq !== modelsReqSeq || read(selectedHost) !== hostId) return;
    const msg = err instanceof Error ? err.message : String(err);
    recordPanelLog("error", "models.list", msg, hostId);
    set(modelsState, { loading: false, error: msg });
    void loadDiagnostics();
  }
}

function ensureKnownHost(hostId: string, hostLabel?: string | null): void {
  const cur = read(knownHosts);
  if (cur.some((h) => h.hostId === hostId)) return;
  const fallback = hostId === "local" ? "本地" : hostId.replace(/^(?:env:|direct-ssh:|ssh:)/, "");
  const label = hostLabel?.trim() || fallback;
  set(knownHosts, [...cur, { hostId, label, reachable: true, stale: false, lastSuccessIso: null, errorMessage: null }]);
}

async function switchHost(
  next: string,
  opts: { readonly manual?: boolean; readonly hostLabel?: string | null } = {},
): Promise<void> {
  if (opts.manual) {
    hostSyncSeq += 1;
    if (currentWorkspaceId) {
      manualPinnedWorkspaceId = currentWorkspaceId;
      manualOverrideBeforeStartup = false;
      deferredHostChange = null;
    } else if (!startupHostResolved) {
      manualOverrideBeforeStartup = true;
      deferredHostChange = null;
    }
  }
  if (opts.hostLabel) ensureKnownHost(next, opts.hostLabel);
  if (
    next === read(selectedHost) &&
    ((read(snapshot)?.hostId === next && !read(snapshot)?.fromCache) || (read(refreshing) && snapshotReqHost === next))
  ) {
    return;
  }
  set(selectedHost, next);
  set(snapshot, null);
  set(freshHosts, { ...read(freshHosts), [next]: false });
  set(selectedRepo, "");
  set(pendingAction, null);
  set(feedback, null);
  set(confirmForge, null);
  verdictReqSeq += 1;
  set(verdictState, null);
  set(touchedRoles, NO_TOUCHED_ROLES);
  set(draftChains, { reviewer: EMPTY_ROLE, oracle: EMPTY_ROLE });
  set(orcaModels, []);
  set(modelsState, { loading: false, error: null });
  set(openPicker, null);
  set(pickerQuery, "");
  set(diagState, { hostId: next, loading: true, count: 0, reportText: "" });
  set(loading, true);
  void loadCachedSnapshot(next);
  void loadDiagnostics();
  void loadModels();
  // Not forced: reuse the worker's host list, CLI version and recent-snapshot caches; the cached snapshot paints first.
  await refreshSnapshot(null, false, { allowLocalFallback: false });
}

function applyWorkspaceHostEvent(ev: WorkspaceHostChangedEvent): void {
  const nextWs = typeof ev.workspaceId === "string" && ev.workspaceId ? ev.workspaceId : null;
  if (!ev.hostId) {
    if (nextWs !== currentWorkspaceId) {
      currentWorkspaceId = nextWs;
      lastSyncedWorkspaceId = null;
      lastSyncedHostId = null;
      manualPinnedWorkspaceId = null;
    }
    return;
  }
  if (nextWs && nextWs === manualPinnedWorkspaceId) return;
  if (nextWs && nextWs === lastSyncedWorkspaceId && ev.hostId === lastSyncedHostId) return;
  currentWorkspaceId = nextWs;
  lastSyncedWorkspaceId = nextWs;
  lastSyncedHostId = ev.hostId;
  manualPinnedWorkspaceId = null;
  hostSyncSeq += 1;
  void switchHost(ev.hostId, { manual: false, ...(ev.hostLabel !== undefined ? { hostLabel: ev.hostLabel } : {}) });
}

async function initPanelHost(): Promise<void> {
  const startSeq = hostSyncSeq;
  let initialHost = read(selectedHost);
  let resolvedHostLabel: string | null | undefined = undefined;
  try {
    const resolved = await plugin.request<WorkspaceHostResponse>("workspace.host", {}, { timeoutMs: 20_000 });
    startupHostResolved = true;
    const startupWsId = resolved && typeof resolved === "object" && typeof resolved.workspaceId === "string" && resolved.workspaceId
      ? resolved.workspaceId
      : null;
    const startupHostId = resolved && typeof resolved === "object" && typeof resolved.hostId === "string" && resolved.hostId
      ? resolved.hostId
      : null;
    if (manualOverrideBeforeStartup) {
      const pendingEv = deferredHostChange;
      deferredHostChange = null;
      manualOverrideBeforeStartup = false;
      const pinWs = startupWsId ?? (pendingEv && typeof pendingEv.workspaceId === "string" && pendingEv.workspaceId ? pendingEv.workspaceId : null);
      if (pinWs && currentWorkspaceId === null) currentWorkspaceId = pinWs;
      if (pinWs && manualPinnedWorkspaceId === null) manualPinnedWorkspaceId = pinWs;
      if (pinWs && lastSyncedWorkspaceId === null) lastSyncedWorkspaceId = pinWs;
      if (pendingEv && startupWsId !== null && pendingEv.workspaceId !== startupWsId) {
        applyWorkspaceHostEvent(pendingEv);
      }
      return;
    }
    if (hostSyncSeq !== startSeq) return;
    currentWorkspaceId = startupWsId;
    if (startupHostId) {
      lastSyncedWorkspaceId = startupWsId;
      lastSyncedHostId = startupHostId;
      resolvedHostLabel = resolved.hostLabel;
      initialHost = startupHostId;
    }
  } catch {
    startupHostResolved = true;
    const pendingEv = deferredHostChange;
    deferredHostChange = null;
    const wasManual = manualOverrideBeforeStartup;
    manualOverrideBeforeStartup = false;
    if (wasManual) {
      const pinWs = pendingEv && typeof pendingEv.workspaceId === "string" && pendingEv.workspaceId ? pendingEv.workspaceId : null;
      if (pinWs && currentWorkspaceId === null) currentWorkspaceId = pinWs;
      if (pinWs && manualPinnedWorkspaceId === null) manualPinnedWorkspaceId = pinWs;
      if (pinWs && lastSyncedWorkspaceId === null) lastSyncedWorkspaceId = pinWs;
    }
    if (hostSyncSeq !== startSeq) return;
  }
  if (hostSyncSeq !== startSeq) return;
  if (read(selectedHost) !== initialHost) {
    await switchHost(initialHost, { manual: false, ...(resolvedHostLabel !== undefined ? { hostLabel: resolvedHostLabel } : {}) });
    return;
  }
  if (resolvedHostLabel) ensureKnownHost(initialHost, resolvedHostLabel);
  void loadCachedSnapshot(initialHost);
  void loadDiagnostics();
  void refreshSnapshot();
  void loadModels();
}

export function setup(ctx: PanelContext): void {
  panelOpenAtMs = Date.now();
  recordedFirstPaint = false;
  recordedInteractive = false;
  set(freshHosts, {});
  set(nowTick, panelOpenAtMs);
  currentWorkspaceId = null;
  lastSyncedWorkspaceId = null;
  lastSyncedHostId = null;
  manualPinnedWorkspaceId = null;
  startupHostResolved = false;
  manualOverrideBeforeStartup = false;
  deferredHostChange = null;
  ctx.subscriptions.push(
    plugin.on("snapshot.updated", (payload) => {
      const next = payload as CockpitSnapshot;
      const prevHost = read(selectedHost);
      const cur = read(snapshot);
      const hostChanged = Boolean(next.hostId && next.hostId !== prevHost);
      const prevHostPruned = Boolean(!next.fromCache && next.hosts.length > 0 && !next.hosts.some((h) => h.hostId === prevHost));
      const localHealthy = Boolean(
        prevHost === "local" &&
          cur &&
          cur.hostId === "local" &&
          !cur.fromCache &&
          !cur.cliMissing &&
          cur.protocolCompatible &&
          !cur.hosts.find((h) => h.hostId === "local")?.stale,
      );
      if (hostChanged && (next.fromCache || (prevHost !== "local" && !prevHostPruned) || localHealthy)) return;
      if (read(refreshing) && read(selectedRepo) && next.selectedRepo !== read(selectedRepo)) return;
      applySnapshot(next);
    }),
    plugin.on("workspace.host.changed", (payload) => {
      const ev = payload as WorkspaceHostChangedEvent | null;
      if (!ev || typeof ev !== "object") return;
      if (manualOverrideBeforeStartup) {
        deferredHostChange = ev;
        return;
      }
      applyWorkspaceHostEvent(ev);
    }),
  );
  // Local 1s clock updates active run elapsed time and "更新于 N 秒前" without remote polling.
  const clockTimer = setInterval(() => {
    const cur = read(snapshot);
    if (!read(ctx.visible) || !cur) return;
    const now = Date.now();
    set(nowTick, now);
    if (cur.presenceExpiresAt && !read(pendingAction)) {
      const expMs = Date.parse(cur.presenceExpiresAt);
      const expKey = `${cur.hostId}|${cur.presenceExpiresAt}`;
      if (Number.isFinite(expMs) && now >= expMs && lastPresenceExpiryRefreshKey !== expKey) {
        lastPresenceExpiryRefreshKey = expKey;
        void refreshSnapshot(undefined, true);
      }
    }
  }, 1_000);
  ctx.subscriptions.push({ dispose: () => clearInterval(clockTimer) });
  // Only poll when live event channel is down (backoff / one-shot SSH fallback); write buttons stay enabled.
  const pollTimer = setInterval(() => {
    const cur = read(snapshot);
    if (read(ctx.visible) && !read(pendingAction) && cur && cur.liveEvents === false) void refreshSnapshot();
  }, 30_000);
  ctx.subscriptions.push({ dispose: () => clearInterval(pollTimer) });
  void initPanelHost();
}

async function runAction(key: string, fn: () => Promise<ActionResult>, okText: string): Promise<boolean> {
  const actionHost = read(selectedHost);
  const seq = ++actionSeq;
  set(pendingAction, key);
  set(feedback, null);
  try {
    const res = await fn();
    if (!res.ok) {
      const errMsg = res.message ?? res.error ?? "操作失败";
      recordPanelLog("error", `action.${key}`, errMsg, actionHost);
      if (/timeout|超时/i.test(errMsg) && read(selectedHost) === actionHost) {
        void refreshSnapshot(undefined, true);
      }
    }
    if (read(selectedHost) === actionHost) {
      set(
        feedback,
        res.ok
          ? { tone: "success", text: res.message ?? okText }
          : { tone: "danger", text: res.message ?? res.error ?? "操作失败" },
      );
      void loadDiagnostics();
    }
    return res.ok;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    recordPanelLog("error", `action.${key}`, msg, actionHost);
    if (read(selectedHost) === actionHost) {
      set(feedback, { tone: "danger", text: msg });
      void loadDiagnostics();
    }
    return false;
  } finally {
    if (seq === actionSeq && read(selectedHost) === actionHost) set(pendingAction, null);
  }
}

function normalizeRoleChain(rc: RoleChainView): RoleChainView {
  return {
    crossFamily: rc.crossFamily,
    chain: rc.chain.map((e) => ({ ...e, model: e.model.trim() })),
  };
}

function editChain(role: GateRole, fn: (prev: RoleChainView) => RoleChainView): void {
  const cur = read(snapshot);
  const curHost = read(selectedHost);
  const curRepo = read(selectedRepo);
  const hasFresh = Boolean(read(freshHosts)[curHost]);
  if (
    !cur ||
    !hasFresh ||
    cur.hostId !== curHost ||
    cur.cliMissing ||
    !cur.protocolCompatible ||
    !cur.configLoaded ||
    (curRepo && cur.selectedRepo !== curRepo)
  ) {
    return;
  }
  const all = read(draftChains);
  const nextRole = fn(all[role]);
  set(draftChains, { ...all, [role]: nextRole });
  const isModified = JSON.stringify(normalizeRoleChain(nextRole)) !== JSON.stringify(cur.roleChains[role]);
  set(touchedRoles, { ...read(touchedRoles), [role]: isModified });
}

const CARD = { direction: "column", gap: "xs", border: true, radius: "md", background: "card", padding: "sm" } as const;
const SUBCARD = { direction: "column", gap: "xs", border: true, radius: "sm", background: "card", padding: "xs" } as const;
const RB = { justify: "between", align: "center" } as const;
const RA = { gap: "xs", align: "center" } as const;
const BG = { size: "xs", variant: "ghost" } as const;
const BS = { size: "xs", variant: "solid" } as const;
const BO = { size: "xs", variant: "outline" } as const;
const MX = { muted: true, size: "xs" } as const;

function StepRow(props: { n: number; done: boolean; title: string; hint?: string; action?: unknown }) {
  return (
    <Row {...RB} gap="xs">
      <Stack gap="none">
        <Text size="xs">{props.done ? "✓" : `${props.n}.`} {props.title}</Text>
        {props.hint ? <Text muted size="xs">{props.hint}</Text> : null}
      </Stack>
      {props.done ? <Badge tone="success">完成</Badge> : (props.action ?? null)}
    </Row>
  );
}

function CheckRow(props: { label: string; ok: boolean; badText?: string }) {
  return (
    <Row {...RB}>
      <Text size="xs">{props.label}</Text>
      <Badge tone={props.ok ? "success" : "warning"}>{props.ok ? "正常" : (props.badText ?? "缺失")}</Badge>
    </Row>
  );
}

export default function Panel() {
  const rawSnap = read(snapshot);
  const tab = normalizeTab(read(activeTab));
  const inSettings = read(settingsOpen);
  const sTab = read(settingsTab);
  const hostId = read(selectedHost);
  const snap = rawSnap && rawSnap.hostId === hostId ? rawSnap : null;
  const repoPath = read(selectedRepo);
  const pending = read(pendingAction);
  const isBusy = pending !== null;
  const note = read(feedback);
  const isLoading = read(loading) && !snap;
  const chains = read(draftChains);
  const verdictView = read(verdictState);

  const hosts = snap?.hosts && snap.hosts.length > 0 ? snap.hosts : read(knownHosts);
  const currentHost = hosts.find((host) => host.hostId === hostId);
  const hostLabel = currentHost?.label ?? hostId;
  const hostButtonLabel = currentHost ? (currentHost.hostId === "local" ? "本地" : currentHost.label) : hostId;
  const repoOptions = (snap?.repos ?? []).map((r) => ({ value: r.path, label: r.name }));
  const defense = snap?.defenseDetail;
  const fromOrca = read(orcaModels);
  const models = mergeModelCatalogs(fromOrca, snap?.availableModels ?? []);
  const mState = read(modelsState);

  const currentHostStale = Boolean(currentHost?.stale);
  const cliOk = Boolean(snap && !snap.cliMissing && snap.protocolCompatible);
  const hasFreshForHost = Boolean(read(freshHosts)[hostId]);
  const repoSynced = !repoPath || snap?.selectedRepo === repoPath;
  const liveReady = Boolean(cliOk && repoSynced && hasFreshForHost && !currentHostStale);
  const configOk = Boolean(liveReady && snap?.configLoaded);
  const nowMs = read(nowTick);
  if (liveReady && panelOpenAtMs !== null && !recordedInteractive) {
    recordedInteractive = true;
    recordPanelLog("info", "panel.interactive", `ms=${Math.max(0, Date.now() - panelOpenAtMs)}`, hostId);
  }
  const reviewerSet = (snap?.roleChains.reviewer.chain.length ?? 0) > 0;
  const setupDone = cliOk && reviewerSet;
  const targetCliVersion = snap?.latestCliVersion ?? snap?.pluginVersion ?? null;
  const canUpgrade = Boolean(snap?.cliCanUpgrade ?? (hostId === "local" || hostId.startsWith("env:") || hostId.startsWith("direct-ssh:")));
  const diag = read(diagState);

  const status: { tone: Tone; text: string } = !snap
    ? { tone: "warning", text: "连接中" }
    : snap.fromCache
      ? { tone: "accent", text: "同步中" }
      : !cliOk
        ? { tone: "danger", text: "未连接" }
        : currentHostStale
          ? { tone: "warning", text: currentHost?.lastSuccessIso ? `已离线 · ${formatShortTime(currentHost.lastSuccessIso)}` : "已离线" }
          : snap.paused
            ? { tone: "warning", text: "已暂停" }
            : !snap.configLoaded
              ? { tone: "warning", text: "配置未读" }
              : snap.presenceMode === "resting"
                ? { tone: "accent", text: "托管中" }
                : { tone: "success", text: "运行中" };

  const req = (method: string, payload: Record<string, unknown>) =>
    plugin.request<ActionResult>(method, payload, { timeoutMs: ACTION_TIMEOUT_MS });
  const label = (key: string, idle: string, busyText = "处理中…") => (pending === key ? busyText : idle);

  const exportDiagnostics = () => {
    const exportHost = hostId, reportData = (diag.hostId === exportHost ? diag.reportText : "") || buildFallbackDiagText(exportHost, snap);
    const suggestedName = `owlgate-diagnostics-${new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19)}.log`;
    if (!files || typeof files.saveAs !== "function") return set(feedback, { tone: "warning", text: "当前客户端不支持直接保存文件，请在「设置 → 系统」中复制。" });
    void files.saveAs({ suggestedName, mimeType: "text/plain", data: reportData })
      .then((res) => { if (res?.status === "saved" && read(selectedHost) === exportHost) set(feedback, { tone: "success", text: `已导出日志（${suggestedName}）` }); })
      .catch((err) => { if (read(selectedHost) === exportHost) set(feedback, { tone: "danger", text: `导出失败：${err instanceof Error ? err.message : String(err)}` }); });
  };

  const copyDiagnostics = () => {
    const text = (diag.hostId === hostId ? diag.reportText : "") || buildFallbackDiagText(hostId, snap);
    void plugin.request<{ ok: boolean }>("diagnostics.copy", { text }, { timeoutMs: 10_000 })
      .then((res) => set(feedback, res?.ok ? { tone: "success", text: "日志已复制到剪贴板" } : { tone: "warning", text: "复制失败：这台电脑没有可用的剪贴板程序，请改用导出。" }))
      .catch((err) => set(feedback, { tone: "danger", text: `复制失败：${err instanceof Error ? err.message : String(err)}` }));
  };

  const installCli = (opts?: { readonly versionTag?: string; readonly reinstall?: boolean }) =>
    void runAction("install", () => req("hosts.installCli", { hostId, ...(opts?.versionTag ? { versionTag: opts.versionTag } : {}), ...(opts?.reinstall ? { reinstall: true } : {}) }), opts?.versionTag ? `CLI 已更新至 ${opts.versionTag}` : "CLI 已就绪");

  const checkUpdate = () =>
    void runAction("check-update", async () => { const res = await plugin.request<HostCheckUpdateResponse>("hosts.checkUpdate", { hostId }, { timeoutMs: ACTION_TIMEOUT_MS }); return { ok: res.ok, message: res.message }; }, "检查完成");

  const openVerdict = async (runId: string, switchToHistory = false) => {
    const targetHost = hostId, seq = ++verdictReqSeq;
    set(settingsOpen, false);
    if (switchToHistory) set(activeTab, "history");
    set(verdictState, { runId, loading: true, detail: null, error: null });
    try {
      const res = await plugin.request<VerdictGetResponse>("verdict.get", { hostId: targetHost, runId }, { timeoutMs: ACTION_TIMEOUT_MS });
      if (seq !== verdictReqSeq || read(selectedHost) !== targetHost) return;
      if (res.ok && res.detail) set(verdictState, { runId, loading: false, detail: res.detail, error: null });
      else {
        const errText = res.error ?? "读取裁决报告失败";
        recordPanelLog("error", "verdict.get", `${runId}: ${errText}`, targetHost);
        set(verdictState, { runId, loading: false, detail: null, error: errText });
        void loadDiagnostics();
      }
    } catch (err) {
      if (seq !== verdictReqSeq || read(selectedHost) !== targetHost) return;
      const errText = err instanceof Error ? err.message : String(err);
      recordPanelLog("error", "verdict.get", `${runId}: ${errText}`, targetHost);
      set(verdictState, { runId, loading: false, detail: null, error: errText });
      void loadDiagnostics();
    }
  };

  const openVerdictInEditor = (runId: string) =>
    void runAction("open-editor", () => req("verdict.open", { hostId, runId, repoPath: snap?.selectedRepo ?? null }), "已在编辑器打开");

  const jumpToEscalation = (esc: PendingEscalationView) =>
    void runAction(
      `jump-${esc.runId}`,
      () => req("jump.open", { terminalId: esc.terminalId ?? null, workspaceId: esc.workspaceId ?? null }),
      "已跳转到主会话",
    );

  const dismissEscalation = (runId: string, repo?: string) =>
    void runAction(
      `dismiss-${runId}`,
      async () => {
        const res = await req("escalation.dismiss", { hostId, runId, ...(repo ? { repo } : {}), repoPath: snap?.selectedRepo ?? null });
        if (res.ok && read(verdictState)?.runId === runId) {
          verdictReqSeq += 1;
          set(verdictState, null);
        }
        return res;
      },
      "已标记处理",
    );

  const repoAction = (action: "init" | "doctor" | "forge-protect", okText: string, explicitRepo?: string) => {
    const targetRepo = explicitRepo ?? repoPath;
    if (!targetRepo) return set(feedback, { tone: "warning", text: "请先选择仓库" });
    void runAction(action, () => req("repo.action", { hostId, repoPath: targetRepo, action }), okText);
  };
  const setPresence = (mode: "online" | "resting") =>
    void runAction(
      `presence-${mode}`,
      () => req("presence.set", { hostId, mode, ...(mode === "resting" ? { duration: "8h" } : {}), requestId: `p-${Date.now()}` }),
      mode === "resting" ? "已开启托管 (8h)" : "已切回在线",
    );
  const togglePause = () =>
    void runAction("pause", () => req("dispatch.pause", { hostId, action: snap?.paused ? "resume" : "pause" }), snap?.paused ? "已恢复" : "已暂停");

  const touched = read(touchedRoles);
  const changedRoles = (): Partial<Record<GateRole, RoleChainView>> => {
    if (!snap) return {};
    const out: Partial<Record<GateRole, RoleChainView>> = {};
    for (const r of ROLES) {
      if (!touched[r.role]) continue;
      const normalized = normalizeRoleChain(chains[r.role]);
      if (JSON.stringify(normalized) !== JSON.stringify(snap.roleChains[r.role])) out[r.role] = normalized;
    }
    return out;
  };
  const dirtyRoles = configOk ? changedRoles() : {};
  const chainsDirty = Object.keys(dirtyRoles).length > 0;
  const chainsValid = ROLES.every((r) => !touched[r.role] || chains[r.role].chain.every((e) => e.agent && e.model.trim().length > 0));
  const saveChains = async () => {
    if (!snap || !configOk) return;
    const rolesToSave = changedRoles();
    const savedKeys = Object.keys(rolesToSave) as GateRole[];
    if (savedKeys.length === 0) return;
    const targetHost = hostId;
    const activeRepo = snap.selectedRepo;
    const ok = await runAction(
      "models",
      () => req("config.update", { hostId: targetHost, repoPath: activeRepo, roles: rolesToSave }),
      "已保存",
    );
    if (ok && read(selectedHost) === targetHost) {
      const nextTouched = { ...read(touchedRoles) };
      for (const k of savedKeys) nextTouched[k] = false;
      set(touchedRoles, nextTouched);
    }
  };
  const windowDirty = Boolean(
    snap &&
      configOk &&
      (read(draftScheduleEnabled) !== (snap.overnightWindow.enabled !== false) ||
        read(draftStart) !== snap.overnightWindow.start ||
        read(draftEnd) !== snap.overnightWindow.end ||
        read(draftTimezone) !== (snap.overnightWindow.timezone || "UTC")),
  );
  const isDarkTheme = env?.theme?.colorScheme !== "light";
  const currentLocalTz = localIanaTimezone();
  const tzOptions = Array.from(new Set([currentLocalTz, read(draftTimezone), ...(snap?.overnightWindow.timezone ? [snap.overnightWindow.timezone] : []), ...COMMON_TIMEZONES]))
    .filter(Boolean)
    .map((tz) => ({ value: tz, label: tz === currentLocalTz ? `${formatTimezoneLabel(tz)} · 本机` : formatTimezoneLabel(tz) }));

  const agentModels = (agent: string) => models.filter((m) => m.agent === agent);
  const defaultModel = (agent: string) => sortModels(agentModels(agent))[0]?.model ?? "";
  const effortOptions = (agent: string, model: string, _current?: Effort) => {
    const entryMeta = models.find((m) => m.agent === agent && m.model === model);
    const allowed = entryMeta?.efforts;
    // OpenCode rejects unknown #variant suffixes; only offer variants explicitly advertised by discovery.
    const listed =
      allowed !== undefined
        ? EFFORTS.filter((e) => allowed.includes(e.value as Effort))
        : agent === "opencode"
          ? []
          : EFFORTS;
    return [{ value: DEFAULT_EFFORT, label: "默认" }, ...listed];
  };
  // Keep the chosen effort only if the new model supports it; otherwise fall back to the agent's default.
  const keepEffort = (agent: string, model: string, effort?: Effort): Effort | undefined => {
    const allowed = models.find((m) => m.agent === agent && m.model === model)?.efforts;
    if (!effort) return undefined;
    if (allowed !== undefined) return allowed.includes(effort) ? effort : undefined;
    return agent === "opencode" ? undefined : effort;
  };
  const entry = (agent: string, model: string, effort?: Effort): ChainEntryView => ({ agent, model, ...(effort ? { effort } : {}) });

  const ChainEditor = (role: GateRole, title: string) => {
    const rc = chains[role];
    const locked = !configOk || isBusy;
    const activePicker = read(openPicker);
    const curPickerAgent = read(pickerAgent);
    const curQuery = read(pickerQuery);
    const setEntry = (i: number, next: ChainEntryView) =>
      editChain(role, (p) => ({ ...p, chain: p.chain.map((e, j) => (j === i ? next : e)) }));
    const moveUp = (i: number) => {
      if (activePicker && activePicker.role === role) {
        if (activePicker.index === i) set(openPicker, { role, index: i - 1 });
        else if (activePicker.index === i - 1) set(openPicker, { role, index: i });
      }
      editChain(role, (p) => {
        const next = [...p.chain];
        [next[i - 1], next[i]] = [next[i]!, next[i - 1]!];
        return { ...p, chain: next };
      });
    };
    const removeEntry = (i: number) => {
      if (activePicker && activePicker.role === role) {
        if (activePicker.index === i) set(openPicker, null);
        else if (activePicker.index > i) set(openPicker, { role, index: activePicker.index - 1 });
      }
      editChain(role, (p) => ({ ...p, chain: p.chain.filter((_, j) => j !== i) }));
    };
    const togglePicker = (i: number, e: ChainEntryView) => {
      if (activePicker && activePicker.role === role && activePicker.index === i) {
        set(openPicker, null);
        set(pickerQuery, "");
      } else {
        set(openPicker, { role, index: i });
        set(pickerAgent, e.agent);
        set(pickerQuery, "");
      }
    };
    const catalogEmpty = models.length === 0 && !mState.loading;
    const discoveredAgents = Array.from(new Set(models.map((m) => m.agent)));
    const orderedAgents = Array.from(
      new Set([
        ...(discoveredAgents.length > 0 ? discoveredAgents : AGENTS.map((a) => a.value)),
        ...rc.chain.map((e) => e.agent),
      ]),
    ).sort((a, b) => {
      const ia = AGENTS.findIndex((x) => x.value === a);
      const ib = AGENTS.findIndex((x) => x.value === b);
      return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
    });
    return (
      <Stack key={role} gap="xs">
        <Row {...RB} gap="xs">
          <Row {...RA}>
            <Text size="xs" weight="semibold">{title}</Text>
            <Text {...MX}>{rc.chain.length > 0 ? `${rc.chain.length} 个候选` : "自动选择"}</Text>
          </Row>
          <Switch label="跨家族优先" checked={rc.crossFamily} disabled={locked} onChange={(checked: boolean) => editChain(role, (p) => ({ ...p, crossFamily: checked }))} />
        </Row>
        {rc.chain.map((e, i) => {
          const n = `${title} 候选 ${i + 1}`;
          const isOpen = Boolean(activePicker && activePicker.role === role && activePicker.index === i);
          const tabAgent = curPickerAgent || e.agent;
          const q = curQuery.trim();
          const filtered = isOpen ? filterModelsForPicker(models, tabAgent, curQuery) : [];
          const levels = effortOptions(e.agent, e.model, e.effort);
          const effortIdx = Math.max(0, levels.findIndex((lv) => lv.value === (e.effort ?? DEFAULT_EFFORT)));
          const hasCurrentInList = filtered.some((m) => m.agent === e.agent && m.model === e.model);
          const candIcon = modelIconPath(e.agent, e.model, isDarkTheme);
          const candFound = models.find((m) => m.agent === e.agent && m.model === e.model);
          const candModelName = candFound ? modelName(candFound) : e.model || "选择模型";
          const candMeta = `${AGENT_LABELS[e.agent] ?? e.agent} · ${EFFORT_LABELS[e.effort ?? DEFAULT_EFFORT] ?? e.effort ?? "默认"}`;
          return (
            <Stack key={`${role}-${i}`} gap="xs">
              <Row gap="xs" align="center">
                <Text {...MX} weight={i === 0 ? "semibold" : "regular"}>{i + 1}</Text>
                <Box grow minWidth={0} border={isOpen ? "accent" : true} radius="sm" background={isOpen ? "muted" : "card"}>
                  <List label={n}>
                    <ListItem
                      current={isOpen}
                      onPress={() => togglePicker(i, e)}
                    >
                      <Row {...RB} gap="xs">
                        <Row {...RA}>
                          {candIcon ? <Image src={candIcon} alt="" size="xs" /> : null}
                          <Stack gap="none">
                            <Text size="xs" weight="medium" truncate>{candModelName}</Text>
                            <Text {...MX} truncate>{candMeta}</Text>
                          </Stack>
                        </Row>
                        <Text {...MX}>{isOpen ? "收起" : "切换"}</Text>
                      </Row>
                    </ListItem>
                  </List>
                </Box>
                <IconButton icon="collapse" label="上移" tooltip="上移一位" {...BG} disabled={locked || i === 0} onPress={() => moveUp(i)} />
                <IconButton icon="delete" label="删除" tooltip="删除候选" {...BG} disabled={locked} onPress={() => removeEntry(i)} />
              </Row>
              {isOpen ? (
                <Box {...CARD}>
                  <Row gap="xs" align="center">
                    <Box grow minWidth={0}>
                      <Input
                        type="search"
                        label={`${n} 搜索模型`}
                        labelHidden
                        value={curQuery}
                        placeholder="搜索所有 Agent 和模型…"
                        disabled={locked}
                        onChange={(v: string) => set(pickerQuery, v)}
                      />
                    </Box>
                    <IconButton icon="refresh" label="刷新模型" tooltip="重新读取模型目录" {...BG} disabled={mState.loading} onPress={() => void loadModels(true)} />
                    <IconButton icon="close" label="收起选择器" tooltip="收起" {...BG} onPress={() => { set(openPicker, null); set(pickerQuery, ""); }} />
                  </Row>
                  <Row gap="xs" wrap align="center">
                    {orderedAgents.map((ag) => {
                      const active = !q && tabAgent === ag;
                      return (
                        <Button
                          key={ag}
                          size="xs"
                          variant={active ? "solid" : "ghost"}
                          disabled={locked}
                          onPress={() => { set(pickerAgent, ag); set(pickerQuery, ""); }}
                        >
                          {AGENT_LABELS[ag] ?? ag}
                        </Button>
                      );
                    })}
                  </Row>
                  {catalogEmpty ? (
                    <Stack gap="xs">
                      <Input
                        label={`${n} 模型 ID`}
                        labelHidden
                        value={e.model}
                        placeholder="输入模型 ID"
                        disabled={locked}
                        onChange={(v: string) => setEntry(i, entry(tabAgent, v.trim(), e.effort))}
                      />
                    </Stack>
                  ) : (
                    <Box maxHeight={200} scroll="y">
                      {filtered.length === 0 && (q || !e.model) ? (
                        <Text {...MX}>{mState.loading ? "读取模型中…" : "无匹配模型"}</Text>
                      ) : (
                        <List label={`${n} 模型`}>
                          {!q && tabAgent === e.agent && e.model && !hasCurrentInList ? (
                            <ListItem
                              key={`cur-${e.agent}-${e.model}`}
                              title={e.model}
                              description="当前配置"
                              icon="check"
                              current
                              disabled={locked}
                              onPress={() => setEntry(i, entry(e.agent, e.model, e.effort))}
                            />
                          ) : null}
                          {filtered.map((m) => {
                            const selected = m.agent === e.agent && m.model === e.model;
                            const badge = KIND_BADGES[modelKind(m)];
                            const desc = q
                              ? [AGENT_LABELS[m.agent] ?? m.agent, badge].filter(Boolean).join(" · ")
                              : badge;
                            const iconSrc = modelIconPath(m.agent, m.model, isDarkTheme);
                            return (
                              <ListItem
                                key={m.id}
                                {...(!iconSrc ? { icon: selected ? "check" : "bot" } : {})}
                                current={selected}
                                disabled={locked}
                                onPress={() => setEntry(i, entry(m.agent, m.model, keepEffort(m.agent, m.model, e.effort)))}
                              >
                                <Row {...RB} gap="xs">
                                  <Row {...RA}>
                                    {iconSrc ? <Image src={iconSrc} alt="" size="xs" /> : null}
                                    <Stack gap="none">
                                      <Text size="xs" weight={selected ? "semibold" : "regular"} truncate>{modelName(m)}</Text>
                                      {desc ? <Text {...MX}>{desc}</Text> : null}
                                    </Stack>
                                  </Row>
                                  {selected ? <Badge tone="accent">当前</Badge> : null}
                                </Row>
                              </ListItem>
                            );
                          })}
                        </List>
                      )}
                    </Box>
                  )}
                  <Separator />
                  <Stack gap="none">
                    <Row {...RA}>
                      <Text {...MX}>思考强度</Text>
                      <Text size="xs" weight="semibold">{levels[effortIdx]?.label ?? "默认"}</Text>
                      <Box grow minWidth={0}>
                        <Slider
                          label={`${n} 强度`}
                          labelHidden
                          min={0}
                          max={Math.max(0, levels.length - 1)}
                          step={1}
                          value={effortIdx}
                          disabled={locked || levels.length <= 1}
                          onChange={(idx: number) => {
                            const picked = levels[Math.round(idx)];
                            if (picked) setEntry(i, entry(e.agent, e.model, picked.value === DEFAULT_EFFORT ? undefined : (picked.value as Effort)));
                          }}
                        />
                      </Box>
                    </Row>
                    <Row {...RB}>
                      {levels.map((lv) => (
                        <Text
                          key={lv.value}
                          size="xs"
                          muted={lv.value !== (e.effort ?? DEFAULT_EFFORT)}
                          weight={lv.value === (e.effort ?? DEFAULT_EFFORT) ? "semibold" : "regular"}
                        >
                          {lv.label}
                        </Text>
                      ))}
                    </Row>
                  </Stack>
                </Box>
              ) : null}
            </Stack>
          );
        })}
        <Row>
          <Button {...BG} icon="add" disabled={locked} onPress={() => {
            const pool = discoveredAgents.length > 0 ? discoveredAgents : ["claude", "codex"];
            const last = rc.chain[rc.chain.length - 1];
            const lastIdx = last ? pool.indexOf(last.agent) : -1;
            const nextAgent = pool[(lastIdx + 1) % pool.length] ?? "claude";
            const nextIndex = rc.chain.length;
            editChain(role, (p) => ({ ...p, chain: [...p.chain, entry(nextAgent, defaultModel(nextAgent))] }));
            set(openPicker, { role, index: nextIndex });
            set(pickerAgent, nextAgent);
            set(pickerQuery, "");
          }}>添加候选</Button>
        </Row>
      </Stack>
    );
  };

  const renderVerdictDetail = (vv: VerdictViewState) => {
    const run = snap?.recentRuns.find((r) => r.runId === vv.runId);
    const activeRun = snap?.activeRuns.find((r) => r.runId === vv.runId);
    const activeEsc = snap?.pendingEscalations.find((e) => e.runId === vv.runId);
    const tokens = formatTokens(run?.tokens);
    const authorTokens = formatTokens(run?.authorTokens);
    const canOpen = Boolean(vv.detail && snap?.repoSlug && vv.detail.repo.toLowerCase() === snap.repoSlug.toLowerCase());
    const detailRepoLabel = run?.repoDisplay || activeRun?.repoDisplay || (vv.detail ? repoName(vv.detail.repo) : "");
    return (
    <Stack gap="sm">
      <Row {...RB} gap="xs">
        <Button {...BG} onPress={() => { verdictReqSeq += 1; set(verdictState, null); }}>← 记录</Button>
        {/* Only offered when the selected workspace is this run's repo; otherwise the in-panel detail is the whole story. */}
        {canOpen ? <IconButton icon="open-external" label="在编辑器打开" tooltip="在编辑器打开完整报告" {...BG} disabled={isBusy} onPress={() => openVerdictInEditor(vv.runId)} /> : null}
      </Row>
      {activeEsc ? (
        <Row {...RA} wrap>
          {activeEsc.terminalId || activeEsc.workspaceId ? (
            <Button {...BS} tone="accent" disabled={isBusy} onPress={() => jumpToEscalation(activeEsc)}>
              {label(`jump-${activeEsc.runId}`, "回到主会话", "跳转中…")}
            </Button>
          ) : null}
          <Button {...BO} disabled={isBusy || !liveReady} onPress={() => dismissEscalation(activeEsc.runId, activeEsc.repo)}>
            {label(`dismiss-${activeEsc.runId}`, "标记已处理", "处理中…")}
          </Button>
        </Row>
      ) : activeRun && (activeRun.terminalId || activeRun.workspaceId) ? (
        <Row {...RA} wrap>
          <Button {...BS} tone="accent" disabled={isBusy} onPress={() => void runAction(`jump-${activeRun.runId}`, () => req("jump.open", { terminalId: activeRun.terminalId, workspaceId: activeRun.workspaceId }), "已跳转到主会话")}>
            {label(`jump-${activeRun.runId}`, "回到主会话", "跳转中…")}
          </Button>
        </Row>
      ) : null}
      {vv.loading ? (
        <Row {...RA}><Spinner label="读取报告" labelHidden /><Text {...MX}>读取裁决详情…</Text></Row>
      ) : vv.error ? (
        <Callout tone="danger" title={redactPanelText(vv.error)}><Button {...BG} onPress={() => void openVerdict(vv.runId)}>重试</Button></Callout>
      ) : vv.detail ? (
        <Stack gap="sm">
          <Box {...CARD}>
            <Row {...RB} gap="xs">
              <Text size="sm" weight="semibold" truncate>{detailRepoLabel} · {gateLabel(vv.detail.gate)}</Text>
              <Badge tone={decisionTone(vv.detail.decision)}>{decisionLabel(vv.detail.decision)}</Badge>
            </Row>
            {vv.detail.summary ? <Text size="xs">{vv.detail.summary}</Text> : null}
            <KeyValue items={[
              { label: "仓库", value: detailRepoLabel !== repoName(vv.detail.repo) ? `${detailRepoLabel} (${vv.detail.repo})` : vv.detail.repo },
              { label: "状态", value: decisionLabel(vv.detail.status) },
              ...(run?.model ? [{ label: "模型", value: run.agent ? `${AGENT_LABELS[run.agent] ?? run.agent} · ${run.model}` : run.model }] : []),
              ...(tokens ? [{ label: "审查消耗", value: `${tokens} tokens` }] : []),
              ...(authorTokens ? [{ label: "开发消耗", value: `${authorTokens} tokens · ${run!.authorMessages ?? 0} 条消息 · ${run!.authorSessions ?? 0} 个会话` }] : []),
              ...(run?.durationMs !== undefined ? [{ label: "耗时", value: formatDuration(run.durationMs)! }] : []),
              ...(run?.findings !== undefined ? [{ label: "阻塞问题", value: String(run.findings) }] : []),
              ...(vv.detail.branch ? [{ label: "分支", value: vv.detail.branch, code: true }] : []),
              ...(vv.detail.headSha ? [{ label: "提交", value: vv.detail.headSha.slice(0, 8), code: true }] : []),
              ...(run?.round !== undefined ? [{ label: "轮次", value: `第 ${run.round} 轮` }] : []),
              ...(run?.startedAt ? [{ label: "开始", value: formatFullTime(run.startedAt) }] : []),
              { label: "更新", value: formatFullTime(vv.detail.updatedAt) },
              { label: "Run", value: vv.detail.runId, code: true },
            ]} />
          </Box>
          {(vv.detail.findings?.length ?? 0) > 0 ? (
            <Stack gap="xs">
              <Text size="xs" weight="semibold">问题 ({vv.detail.findings.length})</Text>
              {vv.detail.findings.map((f) => (
                <Box key={f.id} {...SUBCARD} border="warning">
                  <Row {...RB} gap="xs">
                    <Text size="xs" weight="semibold">{f.id} · {f.title}</Text>
                    <Badge tone={f.severity === "P0" || f.severity === "P1" ? "danger" : "warning"}>{f.severity}</Badge>
                  </Row>
                  {f.location ? <CodeView code={f.location} wrap /> : null}
                  {f.trace.map((line, idx) => <Text key={`${f.id}-t-${idx}`} {...MX}>{line}</Text>)}
                  {f.reproCmd ? <Code>{f.reproCmd}</Code> : null}
                  {f.reproExpect ? <Text {...MX}>预期：{f.reproExpect}</Text> : null}
                  {f.reproFiles?.map((rf) => <Collapsible key={`${f.id}-rf-${rf.path}`} title={rf.path}><CodeView code={rf.content} maxHeight="sm" wrap /></Collapsible>)}
                </Box>
              ))}
            </Stack>
          ) : null}
          {(vv.detail.safetyFacts?.length ?? 0) > 0 ? (
            <Stack gap="xs">
              <Text size="xs" weight="semibold">批准依据 ({vv.detail.safetyFacts!.length})</Text>
              {vv.detail.safetyFacts!.map((sf, idx) => (
                <Box key={`sf-${idx}`} {...SUBCARD}>
                  <Row {...RB} gap="xs"><Text size="xs">{sf.fact}</Text><Badge tone="success">证据 {sf.proofLevel}/5</Badge></Row>
                  {sf.ref ? <CodeView code={sf.ref} wrap /> : null}
                </Box>
              ))}
            </Stack>
          ) : null}
          {(vv.detail.followUps?.length ?? 0) > 0 ? (
            <Stack gap="xs">
              <Text size="xs" weight="semibold">后续事项 ({vv.detail.followUps!.length})</Text>
              {vv.detail.followUps!.map((fu, idx) => (
                <Box key={`fu-${idx}`} {...SUBCARD}>
                  <Row {...RB} gap="xs"><Text size="xs" weight="semibold">{fu.title}</Text><Badge tone="neutral">{fu.category}</Badge></Row>
                  {fu.location ? <CodeView code={fu.location} wrap /> : null}
                  {fu.details ? <Text {...MX}>{fu.details}</Text> : null}
                </Box>
              ))}
            </Stack>
          ) : null}
          {vv.detail.events.length > 0 ? (
            <Collapsible title={`过程 (${vv.detail.events.length})`}>
              <Stack gap="xs">
              {vv.detail.events.map((ev) => (
                <Box key={ev.seq} {...SUBCARD}>
                  <Row {...RB} gap="xs">
                    <Row {...RA}>
                      <Text size="xs" weight="semibold">#{ev.seq}</Text>
                      {ev.decision ? <Badge tone={decisionTone(ev.decision)}>{decisionLabel(ev.decision)}</Badge> : null}
                      {ev.kind ? <Text {...MX}>{ev.kind}</Text> : null}
                    </Row>
                    <Text {...MX}>{formatShortTime(ev.at)}</Text>
                  </Row>
                  {ev.reason ? <Text size="xs">{ev.reason}</Text> : null}
                  {ev.evidenceRef ? <CodeView code={ev.evidenceRef} wrap /> : null}
                  {ev.rollbackPlan ? <Text {...MX}>回滚：{ev.rollbackPlan}</Text> : null}
                </Box>
              ))}
              </Stack>
            </Collapsible>
          ) : <Text {...MX}>无事件明细</Text>}
        </Stack>
      ) : null}
    </Stack>
    );
  };

  const renderSettings = () => (
    <Stack gap="sm">
      <Row {...RB} gap="xs">
        <Button {...BG} onPress={() => { set(settingsOpen, false); set(openPicker, null); set(pickerQuery, ""); }}>← 设置</Button>
        {chainsDirty || windowDirty ? <Badge tone="accent">未保存</Badge> : null}
      </Row>
      <Tabs label="设置项" value={sTab} onChange={(v: string) => { const nextTab = v as SettingsTab; set(settingsTab, nextTab); if (nextTab === "system") void loadDiagnostics(); }}>
        <Tab value="models" icon="bot" label={chainsDirty ? "模型 •" : "模型"}>
          <Stack gap="sm">
            <Row {...RB} gap="xs">
              <Text {...MX}>{mState.loading ? "读取模型中…" : `${models.length} 个模型`}</Text>
              <IconButton icon="refresh" label="刷新模型" tooltip="重新读取模型目录" {...BG} disabled={mState.loading} onPress={() => void loadModels(true)} />
            </Row>
            {mState.error ? <Callout tone="warning" title={models.length === 0 ? "未读到模型" : "部分模型未读全"}><Text size="xs">{redactPanelText(mState.error)}</Text></Callout> : null}
            {!snap ? (isLoading ? null : <EmptyState icon="activity" title="配置读取失败" description="请点右上角刷新后重试" />) : !snap.configLoaded || !repoSynced ? (
              <EmptyState icon="activity" title={!repoSynced && (read(loading) || read(refreshing)) ? "读取配置中…" : "配置读取失败"} {...(!repoSynced && (read(loading) || read(refreshing)) ? {} : { description: "请点右上角刷新后重试" })} />
            ) : (
              <Stack gap="sm">
                {snap.fromCache ? <Text {...MX}>正在同步最新配置，完成后可保存…</Text> : null}
                {ROLES.flatMap((r, idx) => [...(idx > 0 ? [<Separator key={`sep-${r.role}`} />] : []), ChainEditor(r.role, r.title)])}
              </Stack>
            )}
            {chainsDirty || pending === "models" ? (
              <Row {...RA}>
                <Button {...BS} tone="accent" disabled={isBusy || !configOk || !chainsValid} onPress={() => void saveChains()}>{label("models", "保存", "保存中…")}</Button>
                <Button {...BG} disabled={isBusy} onPress={() => { set(touchedRoles, NO_TOUCHED_ROLES); if (snap) set(draftChains, { ...snap.roleChains }); }}>撤销</Button>
              </Row>
            ) : null}
            {!chainsValid ? <Text {...MX} tone="warning">每个候选都需要选择模型</Text> : null}
          </Stack>
        </Tab>
        <Tab value="defense" icon="layers" label={windowDirty ? "托管与防线 •" : "托管与防线"}>
          <Stack gap="sm">
            <Box {...CARD}>
              <Row {...RB} gap="xs">
                <Text size="xs" weight="semibold">定时托管</Text>
                <Badge tone={read(draftScheduleEnabled) ? "accent" : "neutral"}>
                  {read(draftScheduleEnabled) ? `${read(draftStart)}–${read(draftEnd)}` : "已关闭"}
                </Badge>
              </Row>
              <Text {...MX}>设定时段内自动代理可逆 L1 决策，L2 风险仍停下等人。</Text>
              <Switch
                label="启用定时托管"
                checked={read(draftScheduleEnabled)}
                disabled={isBusy || !configOk}
                onChange={(checked: boolean) => set(draftScheduleEnabled, checked)}
              />
              <Row gap="xs">
                <Input label="开始" value={read(draftStart)} placeholder="23:00" disabled={isBusy || !configOk || !read(draftScheduleEnabled)} onChange={(v: string) => set(draftStart, v)} />
                <Input label="结束" value={read(draftEnd)} placeholder="09:00" disabled={isBusy || !configOk || !read(draftScheduleEnabled)} onChange={(v: string) => set(draftEnd, v)} />
              </Row>
              <Select
                label="生效时区"
                value={read(draftTimezone)}
                options={tzOptions}
                disabled={isBusy || !configOk || !read(draftScheduleEnabled)}
                onChange={(v: string) => set(draftTimezone, v)}
              />
              <Row {...RB} gap="xs" wrap>
                {read(draftTimezone) !== currentLocalTz ? (
                  <Button {...BG} disabled={isBusy || !configOk || !read(draftScheduleEnabled)} onPress={() => set(draftTimezone, currentLocalTz)}>
                    使用本机时区 ({currentLocalTz})
                  </Button>
                ) : <Text {...MX}>当前已与本机时区同步</Text>}
                <Button
                  {...BS}
                  disabled={isBusy || !configOk || !windowDirty}
                  onPress={() => {
                    if (snap && configOk) {
                      void runAction(
                        "window",
                        () =>
                          req("config.update", {
                            hostId,
                            repoPath: snap.selectedRepo,
                            overnightEnabled: read(draftScheduleEnabled),
                            overnightStart: read(draftStart),
                            overnightEnd: read(draftEnd),
                            timezone: read(draftTimezone),
                          }),
                        "已保存",
                      );
                    }
                  }}
                >
                  {label("window", "保存定时设置", "保存中…")}
                </Button>
              </Row>
            </Box>
            <Box {...CARD}>
              <Text size="xs" weight="semibold">仓库防线</Text>
              {repoOptions.length > 0 ? (
                <Select label="仓库" value={repoPath} placeholder="选择仓库" options={repoOptions} onChange={(v: string) => { if (v === read(selectedRepo)) return; set(selectedRepo, v); set(confirmForge, null); set(touchedRoles, NO_TOUCHED_ROLES); void refreshSnapshot(v, true); }} />
              ) : <Text {...MX}>无已打开仓库</Text>}
              {repoPath ? (() => {
                const activeDefense = repoSynced ? defense : undefined;
                const repoReady = liveReady;
                const forgeReady = Boolean(repoReady && activeDefense?.forgeTokenPresent);
                const forgeTarget = read(confirmForge);
                const forgeConfirming = Boolean(forgeTarget && forgeTarget.hostId === hostId && forgeTarget.repoPath === repoPath && forgeReady);
                const repoLabel = repoOptions.find((r) => r.value === repoPath)?.label ?? repoPath;
                return (
                  <Stack gap="xs">
                    <CheckRow label="pre-push 钩子" ok={Boolean(activeDefense?.prePushHookInstalled)} />
                    <CheckRow label="签名密钥" ok={Boolean(activeDefense?.keyExists && activeDefense.keyModeOk)} badText={activeDefense?.keyExists ? "权限过宽" : "缺失"} />
                    <CheckRow label={`平台 Token (${activeDefense?.forgeType ?? "auto"})`} ok={Boolean(activeDefense?.forgeTokenPresent)} />
                    <Separator />
                    <Row gap="xs" wrap>
                      <Button {...BO} disabled={isBusy || !repoReady} onPress={() => repoAction("init", "已安装")}>{label("init", "安装钩子", "安装中…")}</Button>
                      <Button {...BG} disabled={isBusy || !repoReady} onPress={() => repoAction("doctor", "体检完成")}>{label("doctor", "体检")}</Button>
                      {!forgeConfirming ? <Button {...BG} disabled={isBusy || !forgeReady} onPress={() => set(confirmForge, { hostId, repoPath })}>{label("forge-protect", "分支保护…")}</Button> : null}
                    </Row>
                    {forgeConfirming ? (
                      <Stack gap="xs">
                        <Text {...MX}>将修改远端分支保护（{repoLabel}）</Text>
                        <Row gap="xs">
                          <Button {...BS} tone="warning" disabled={isBusy || !forgeReady} onPress={() => { const t = read(confirmForge); set(confirmForge, null); if (t && t.hostId === hostId && t.repoPath === repoPath && forgeReady) repoAction("forge-protect", "分支保护已开启", t.repoPath); }}>确认开启</Button>
                          <Button {...BG} onPress={() => set(confirmForge, null)}>取消</Button>
                        </Row>
                      </Stack>
                    ) : null}
                  </Stack>
                );
              })() : null}
            </Box>
          </Stack>
        </Tab>
        <Tab value="system" icon="terminal" label="系统">
          <Stack gap="sm">
            <Box {...CARD}>
              <KeyValue items={[
                { label: "插件", value: `v${snap?.pluginVersion ?? "—"}` },
                { label: "CLI", value: snap?.cliMissing ? "未安装" : snap?.cliVersion ? `v${snap.cliVersion}${snap.cliUpdateAvailable && targetCliVersion ? ` → v${targetCliVersion}` : ""}` : "—" },
                ...(snap?.localCliPath ? [{ label: "路径", value: snap.localCliPath, code: true }] : []),
                ...(snap?.connection ? [{ label: "连接", value: snap.connection }] : []),
              ]} />
              {snap?.cliUpdateAvailable && !canUpgrade && hostId === "local" ? <Text {...MX}>本机 CLI 随插件打包，请在 Orca 插件管理中更新插件</Text> : null}
              <Row gap="xs" wrap>
                {snap?.cliMissing && canUpgrade ? <Button {...BS} icon="download" disabled={isBusy || !hasFreshForHost} onPress={() => installCli()}>{label("install", "安装 CLI", "安装中…")}</Button>
                  : snap?.cliUpdateAvailable && canUpgrade && targetCliVersion ? <Button {...BS} tone="accent" icon="upload" disabled={isBusy || !liveReady} onPress={() => installCli({ versionTag: `v${targetCliVersion}` })}>{label("install", `升级至 v${targetCliVersion}`, "升级中…")}</Button> : null}
                <Button {...BO} disabled={isBusy} onPress={() => void checkUpdate()}>{label("check-update", "检查更新", "检查中…")}</Button>
                {canUpgrade && snap && !snap.cliMissing ? <Button {...BG} icon="download" disabled={isBusy || !liveReady} onPress={() => installCli({ reinstall: true })}>重装</Button> : null}
              </Row>
            </Box>
            <Collapsible title="排查日志" description={diag.count > 0 ? `${diag.count} 条` : "暂无记录"}>
              <Stack gap="xs">
                <Row gap="xs" align="center">
                  <Button {...BO} icon="download" disabled={diag.loading && diag.hostId !== hostId} onPress={exportDiagnostics}>导出</Button>
                  <Button {...BO} icon="copy" disabled={diag.loading && diag.hostId !== hostId} onPress={copyDiagnostics}>复制</Button>
                  <IconButton icon="refresh" label="刷新日志" {...BG} disabled={diag.loading} onPress={() => void loadDiagnostics()} />
                  <IconButton icon="delete" label="清空日志" {...BG} disabled={diag.count === 0} onPress={() => { for (let i = panelLogTail.length - 1; i >= 0; i -= 1) { if (!panelLogTail[i]!.hostId || panelLogTail[i]!.hostId === hostId) panelLogTail.splice(i, 1); } void plugin.request("diagnostics.clear", { hostId }).then(() => void loadDiagnostics()); }} />
                </Row>
                {snap?.discoverySummary ? <Text {...MX}>{redactPanelText(snap.discoverySummary)}</Text> : null}
                <CodeView code={(diag.hostId === hostId ? diag.reportText : "") || buildFallbackDiagText(hostId, snap)} language="log" maxHeight="md" wrap />
              </Stack>
            </Collapsible>
          </Stack>
        </Tab>
      </Tabs>
    </Stack>
  );

  const renderMain = () => (
    <Tabs label="视图" value={tab} onChange={(v: string) => set(activeTab, v)}>
      <Tab value="overview" icon="activity" label={snap && snap.pendingEscalations.length > 0 ? `总览 · ${snap.pendingEscalations.length}` : "总览"}>
        <Stack gap="sm">
          {snap && cliOk && currentHostStale && !snap.fromCache ? (
            <Callout tone="warning" title={currentHost?.lastSuccessIso ? `连接中断 · 上次同步 ${formatShortTime(currentHost.lastSuccessIso)}` : "连接中断"}>
              {currentHost?.errorMessage ? redactPanelText(currentHost.errorMessage) : "当前显示缓存状态，重连成功后恢复操作。"}
            </Callout>
          ) : null}
          {snap && snap.pendingEscalations.length > 0 ? (
            <Box {...CARD} border="warning">
              <Row {...RB}><Text size="xs" weight="semibold">待决定</Text><Badge tone="danger">{snap.pendingEscalations.length}</Badge></Row>
              <Stack gap="xs">
                {snap.pendingEscalations.map((esc) => {
                  const meta = [esc.gate ? gateLabel(esc.gate) : null, esc.headSha ? esc.headSha.slice(0, 8) : null, esc.updatedAt ? formatShortTime(esc.updatedAt) : null].filter(Boolean).join(" · ");
                  return (
                    <Collapsible
                      key={esc.id}
                      title={`${repoName(esc.repo)} · ${esc.branch ? esc.branch : esc.tier}`}
                      description={`${esc.tier} · ${esc.summary}`}
                    >
                      <Stack gap="xs">
                        <Text size="xs">{esc.summary}</Text>
                        {meta ? <Text {...MX}>{meta}</Text> : null}
                        <Row {...RA} wrap>
                          {esc.terminalId || esc.workspaceId ? (
                            <Button {...BS} tone="accent" disabled={isBusy} onPress={() => jumpToEscalation(esc)}>
                              {label(`jump-${esc.runId}`, "回到主会话", "跳转中…")}
                            </Button>
                          ) : null}
                          <Button {...BO} disabled={isBusy} onPress={() => void openVerdict(esc.runId, true)}>查看详情</Button>
                          <Button {...BG} disabled={isBusy || !liveReady} onPress={() => dismissEscalation(esc.runId, esc.repo)}>
                            {label(`dismiss-${esc.runId}`, "标记已处理", "处理中…")}
                          </Button>
                        </Row>
                      </Stack>
                    </Collapsible>
                  );
                })}
              </Stack>
            </Box>
          ) : null}
          {snap && snap.activeRuns.length > 0 ? (
            <Box {...CARD}>
              <Row {...RB}><Text size="xs" weight="semibold">运行中</Text><Badge tone="accent">{snap.activeRuns.length}</Badge></Row>
              <List label="运行中">{snap.activeRuns.map((run) => <ListItem key={run.runId} title={`${runDisplayRepo(run) ? `${runDisplayRepo(run)} · ` : ""}${run.gateLabel}`} description={activeRunLine(run, nowMs)} icon="activity" onPress={() => void openVerdict(run.runId, true)} />)}</List>
            </Box>
          ) : null}
          {snap && cliOk ? (
            <Box background="muted" radius="md" padding="sm">
              <Grid columns={2} gap="md">
                <Row {...RB}>
                  <Text {...MX}>7 天首轮通过</Text>
                  <Text size="xs" weight="semibold" {...(snap.firstRoundPassRate7d >= 0.8 ? { tone: "success" } : {})}>{Math.round(snap.firstRoundPassRate7d * 100)}%</Text>
                </Row>
                <Row {...RB}>
                  <Text {...MX}>已合入</Text>
                  <Text size="xs" weight="semibold">{snap.ketchupBanner.mergedPrs}</Text>
                </Row>
                <Row {...RB}>
                  <Text {...MX}>代理决策</Text>
                  <Text size="xs" weight="semibold">{snap.ketchupBanner.delegatedDecisions}</Text>
                </Row>
                <Row {...RB}>
                  <Text {...MX}>未审查合入</Text>
                  <Text size="xs" weight="semibold" {...(snap.unauditedMergedCount > 0 ? { tone: "warning" } : {})}>{snap.unauditedMergedCount}</Text>
                </Row>
              </Grid>
            </Box>
          ) : null}
          {snap && cliOk && snap.activeRuns.length === 0 && snap.recentRuns.length === 0 && snap.pendingEscalations.length === 0 ? (
            <EmptyState icon="check" title="当前空闲" description="触发审查或门禁后，运行进度和执行记录会显示在这里。" />
          ) : null}
          {snap && cliOk && snap.recentRuns.length > 0 ? (
            <Box {...CARD}>
              <Row {...RB}><Text size="xs" weight="semibold">最近记录</Text><Button {...BG} onPress={() => set(activeTab, "history")}>全部</Button></Row>
              <List label="最近记录预览">{snap.recentRuns.slice(0, 5).map((run) => <ListItem key={run.runId} title={runTitle(run)} description={runSummaryLine(run)} icon={decisionIcon(run.decision)} onPress={() => void openVerdict(run.runId, true)} />)}</List>
            </Box>
          ) : null}
        </Stack>
      </Tab>
      <Tab value="history" icon="file-text" label="记录">
        <Stack gap="sm">
          {verdictView ? renderVerdictDetail(verdictView) : snap && snap.recentRuns.length > 0 ? (
            <List label="最近记录">{snap.recentRuns.map((run) => <ListItem key={run.runId} title={runTitle(run)} description={runSummaryLine(run)} icon={decisionIcon(run.decision)} onPress={() => void openVerdict(run.runId)} />)}</List>
          ) : <EmptyState icon="book" title="暂无记录" />}
        </Stack>
      </Tab>
    </Tabs>
  );

  const hostOptions = hosts.map((h) => ({ value: h.hostId, label: h.stale ? `${h.hostId === "local" ? "本地" : h.label}（离线）` : h.hostId === "local" ? "本地" : h.label }));
  return (
    // minHeight 100% + a growing body keeps versions and controls pinned to the panel bottom.
    <Box direction="column" gap="sm" minHeight="100%">
      <Row {...RB} gap="xs">
        <Row {...RA}>
          <Heading level={3}>OwlGate</Heading>
          <Badge tone={status.tone}>{status.text}</Badge>
        </Row>
        <Row gap="none" align="center">
          <Box maxWidth={140}>
            <Select label="主机" labelHidden value={hostId} options={hostOptions.some((o) => o.value === hostId) ? hostOptions : [{ value: hostId, label: hostButtonLabel }, ...hostOptions]} onChange={(v: string) => void switchHost(v, { manual: true })} />
          </Box>
          <IconButton icon="refresh" label="刷新" tooltip="刷新" {...BG} onPress={() => void refreshSnapshot(undefined, true)} />
        </Row>
      </Row>
      {snap?.refreshedAt || read(refreshing) ? (
        <Row {...RA}>
          {snap?.refreshedAt ? <Text {...MX}>{formatAgeSince(snap.refreshedAt, nowMs)}</Text> : null}
          {read(refreshing) || snap?.fromCache ? <Spinner label="同步中" labelHidden /> : null}
        </Row>
      ) : null}
      {note ? (
        <Callout tone={note.tone} title={redactPanelText(note.text)}>
          <Row {...RA}>
            {note.tone === "danger" || note.tone === "warning" ? <Button {...BG} icon="download" onPress={exportDiagnostics}>导出日志</Button> : null}
            <Button {...BG} onPress={() => set(feedback, null)}>关闭</Button>
          </Row>
        </Callout>
      ) : null}
      {isLoading ? <Row {...RA}><Spinner label="连接中" labelHidden /><Text {...MX}>连接 {hostLabel}…</Text></Row> : null}
      {snap && !setupDone && !inSettings ? (
        <Box {...CARD}>
          <Text size="xs" weight="semibold">初始化</Text>
          <StepRow n={1} done={cliOk} title="安装 CLI" {...(!cliOk ? { hint: redactPanelText(snap.protocolNotice ?? "未检测到 owlgate") } : {})} action={<Button {...BS} disabled={isBusy || !hasFreshForHost} onPress={() => installCli()}>{label("install", "安装", "安装中…")}</Button>} />
          <StepRow n={2} done={reviewerSet} title="配置审查模型" action={<Button {...BS} disabled={!cliOk} onPress={() => { set(settingsTab, "models"); set(settingsOpen, true); }}>去配置</Button>} />
        </Box>
      ) : null}
      <Box direction="column" gap="sm" grow>{inSettings ? renderSettings() : renderMain()}</Box>
      <Separator />
      <Row {...RB} gap="xs" wrap>
        <Row {...RA}>
          <Text {...MX}>插件 v{snap?.pluginVersion ?? "—"}</Text>
          {snap?.cliMissing ? (
            <Row {...RA}>
              <Badge tone="danger">CLI 未安装</Badge>
              {canUpgrade ? <Button {...BS} icon="download" disabled={isBusy || !hasFreshForHost} onPress={() => installCli()}>{label("install", "安装", "安装中…")}</Button> : null}
            </Row>
          ) : snap?.cliVersion ? (
            <Row {...RA}>
              <Text {...MX}>· CLI v{snap.cliVersion}</Text>
              {snap.cliUpdateAvailable && canUpgrade && targetCliVersion ? <Button {...BS} tone="accent" icon="upload" disabled={isBusy || !liveReady} onPress={() => installCli({ versionTag: `v${targetCliVersion}` })}>{label("install", "升级", "升级中…")}</Button>
                : snap.cliUpdateAvailable && !canUpgrade && hostId === "local" ? <Badge tone="accent">有新版</Badge> : null}
            </Row>
          ) : <Text {...MX}>{snap ? "CLI —" : "…"}</Text>}
        </Row>
        <Row {...RA}>
          {snap && cliOk ? (
            <Row gap="none" align="center">
              {!snap.configLoaded ? <Button {...BG} disabled tooltip="配置读取失败，无法确认托管状态">托管未知</Button>
                : snap.presenceMode === "resting" ? (
                  <Button
                    {...BS}
                    tone="accent"
                    tooltip={
                      snap.presenceExpiresAt
                        ? `手动托管中（至本机 ${formatShortTime(snap.presenceExpiresAt)}），点击切回在线`
                        : snap.overnightWindow.enabled !== false
                          ? `定时托管中（${snap.overnightWindow.start}–${snap.overnightWindow.end} · ${snap.overnightWindow.timezone || "UTC"}），点击切回在线`
                          : "托管中，点击切回在线"
                    }
                    disabled={isBusy || !liveReady}
                    onPress={() => setPresence("online")}
                  >
                    {label(
                      "presence-online",
                      snap.presenceExpiresAt ? `托管至 ${formatLocalClock(snap.presenceExpiresAt, false)}` : snap.presenceSource === "overnight_window" ? "定时托管中" : "托管中",
                    )}
                  </Button>
                )
                : (
                  <Button
                    {...BO}
                    tooltip={
                      snap.overnightWindow.enabled !== false
                        ? `开启 8 小时临时托管（定时托管：${snap.overnightWindow.start}–${snap.overnightWindow.end} · ${snap.overnightWindow.timezone || "UTC"}）`
                        : "开启 8 小时临时托管（定时托管已关闭）"
                    }
                    disabled={isBusy || !liveReady}
                    onPress={() => setPresence("resting")}
                  >
                    {label("presence-resting", "托管 8h")}
                  </Button>
                )}
              <IconButton icon={snap.paused ? "play" : "pause"} label={snap.paused ? "恢复派发" : "暂停派发"} tooltip={snap.paused ? "恢复派发" : "暂停派发"} variant={snap.paused ? "solid" : "ghost"} tone={snap.paused ? "warning" : "neutral"} size="xs" disabled={isBusy || !liveReady} onPress={togglePause} />
            </Row>
          ) : null}
          <IconButton icon="settings" label="设置" tooltip={inSettings ? "返回主界面" : "设置"} variant={inSettings ? "solid" : "ghost"} tone={chainsDirty || windowDirty ? "accent" : "neutral"} size="xs" onPress={() => { const nextOpen = !inSettings; set(settingsOpen, nextOpen); if (!nextOpen) { set(openPicker, null); set(pickerQuery, ""); } if (nextOpen && read(settingsTab) === "system") void loadDiagnostics(); }} />
        </Row>
      </Row>
    </Box>
  );
}
