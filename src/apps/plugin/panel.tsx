import {
  atom,
  Badge,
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
  KeyValue,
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
} from "orca";
import type {
  HostOptionView,
  ModelOptionView,
  OracleRowView,
  PolicyCandidateView,
  PolicyRuleSummaryView,
  PolicySavePatch,
  PolicySummaryView,
  PolicyTestView,
  PromptTemplateView,
  ReviewerRowView,
  V1ActionResult,
  V1ConfigShowResponse,
  V1DiagnosticsExportResponse,
  V1DiagnosticsListResponse,
  V1JumpResult,
  V1ModelsListResponse,
  V1PanelSnapshot,
  V1PingResult,
  V1WorkspaceHostResponse,
} from "./v1-panel-service.js";

type PanelTab = "reviewer" | "oracle";
type SettingsTab = "review" | "rules" | "system";
type Tone = "neutral" | "accent" | "success" | "warning" | "danger";
type Effort = "low" | "medium" | "high" | "xhigh";
type ReviewerFamilyMode = "prefer_cross" | "require_cross" | "any";
type RoleKey = "reviewer" | "oracle";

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

const EFFORT_LABELS: Record<Effort, string> = {
  low: "低",
  medium: "中",
  high: "高",
  xhigh: "超高",
};

const EFFORT_OPTIONS: readonly { readonly value: Effort; readonly label: string }[] = [
  { value: "low", label: "低（快速）" },
  { value: "medium", label: "中（均衡）" },
  { value: "high", label: "高（深入）" },
  { value: "xhigh", label: "超高（最深）" },
];

const FAMILY_MODE_OPTIONS: readonly { readonly value: ReviewerFamilyMode; readonly label: string }[] = [
  { value: "prefer_cross", label: "优先跨家族" },
  { value: "require_cross", label: "必须跨家族" },
  { value: "any", label: "不限家族" },
];

const PRESENCE_OPTIONS: readonly { readonly value: "online" | "resting"; readonly label: string }[] = [
  { value: "online", label: "在线（人工拍板）" },
  { value: "resting", label: "休息托管（L1 交 Oracle 代理）" },
];

const DEFAULT_PROMPTS: readonly PromptTemplateView[] = [
  {
    id: "reviewer",
    file: "reviewer.md",
    role: "Reviewer",
    purpose: "独立审查代码差异、复现阻断问题并给出通过或驳回结论",
    source: "bundled",
    path: "prompts/reviewer.md",
  },
  {
    id: "oracle-plan",
    file: "oracle-plan.md",
    role: "Oracle · 方案",
    purpose: "编码前方案评审，判断方案是否通过或需要修改",
    source: "bundled",
    path: "prompts/oracle-plan.md",
  },
  {
    id: "oracle-decide",
    file: "oracle-decide.md",
    role: "Oracle · 决策",
    purpose: "休息托管期间代理可逆 L1 决策，附回滚方案或升级人工",
    source: "bundled",
    path: "prompts/oracle-decide.md",
  },
  {
    id: "oracle-arbitrate",
    file: "oracle-arbitrate.md",
    role: "Oracle · 仲裁",
    purpose: "争议或连续驳回后介入仲裁，逐条维持或驳回阻断意见",
    source: "bundled",
    path: "prompts/oracle-arbitrate.md",
  },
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

const GLOBAL_SCOPE = "__global__";
const activeTab = atom<string>("panelTab", "reviewer", { persist: "storage" });
const settingsOpenAtom = atom<boolean>("settingsOpen", false, { persist: "storage" });
const settingsTabAtom = atom<string>("settingsTab", "review", { persist: "storage" });
const settingsScopeAtom = atom<string>("settingsScope", GLOBAL_SCOPE, { persist: "storage" });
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
const testingPolicyAtom = atom<boolean>(false);
const policyTestAtom = atom<PolicyTestView | null>(null);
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

const draftDirtyAtom = atom<boolean>(false);
const draftScopeAtom = atom<string>(GLOBAL_SCOPE);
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
let scopedSeq = 0;
let manualHostSelected = false;

const cachedModelsByHost = new Map<
  string,
  {
    readonly models: readonly ModelOptionView[];
    readonly fetchedAt: number | null;
    readonly warnings: readonly string[];
    readonly error: string | null;
  }
>();
const cachedDiagByHost = new Map<string, { readonly count: number; readonly reportText: string }>();

const normalizeTab = (raw: string): PanelTab => (raw === "oracle" ? "oracle" : "reviewer");

const normalizeSettingsTab = (raw: string): SettingsTab =>
  raw === "rules" || raw === "policy" ? "rules" : raw === "system" ? "system" : "review";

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

function formatReviewerBadge(row: ReviewerRowView): string {
  if (row.running) return "审查中";
  const st = row.status.toLowerCase();
  if (st === "pass") return row.sameFamily ? "通过 · 同家族" : "通过";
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
  if (up.startsWith("DECIDE ")) return `已决策 · ${c.slice(7).trim()}`;
  if (up === "DECIDE" || up === "DECIDED") return "已决策";
  if (up === "ERROR" || up === "FAILED") return "异常";
  const st = row.status.toLowerCase();
  if (st === "approve") return "通过";
  if (st === "revise") return "需修改";
  if (st === "decided") return "已决策";
  if (st === "human") return "待人工";
  if (st === "error") return "异常";
  return c || "完成";
}

function reviewerSubtitle(row: ReviewerRowView, catalog: readonly ModelOptionView[]): string {
  const parsed = parseAgentAndModel(row.agent, row.modelLabel);
  const found = catalog.find((m) => m.agent === parsed.agent && m.model === parsed.model);
  const mName = found ? modelDisplayName(found) : parsed.model || row.modelLabel;
  const parts = [`第 ${row.round} 轮`];
  if (row.arbitrated) parts.push("已仲裁");
  if (mName && mName !== "—") parts.push(mName);
  const tok = formatTokens(row.totalTokens);
  if (tok !== "—") parts.push(`${tok} tok`);
  return parts.join(" · ");
}

function oracleSubtitle(row: OracleRowView, catalog: readonly ModelOptionView[]): string {
  const parsed = parseAgentAndModel(row.agent, row.modelLabel);
  const found = catalog.find((m) => m.agent === parsed.agent && m.model === parsed.model);
  const mName = found ? modelDisplayName(found) : parsed.model || row.modelLabel;
  const parts: string[] = [];
  if (mName && mName !== "—") parts.push(mName);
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

function fallbackRuleDisplay(r: PolicyRuleSummaryView): {
  readonly title: string;
  readonly subtitle?: string;
  readonly actionLabel: string;
  readonly actionTone: Tone;
} {
  if (r.title && r.actionLabel) {
    return {
      title: r.title,
      ...(r.subtitle ? { subtitle: r.subtitle } : {}),
      actionLabel: r.actionLabel,
      actionTone: r.actionTone ?? "neutral",
    };
  }
  const when = (r.when ?? "").trim();
  const thenStr = (r.then ?? "").trim();
  let title = "自定义条件";
  let subtitle: string | undefined;
  if (when === "default") {
    title = "其余代码改动（兜底）";
  } else if (when.includes("risk=L2")) {
    title = "高风险改动（L2 红线）";
  } else if (when.includes("paths=")) {
    const only = when.includes("(only)");
    const m = /paths=(\[[^\]]+\])/.exec(when);
    if (m) {
      try {
        const arr = JSON.parse(m[1]!) as string[];
        subtitle = arr.join(" · ");
      } catch {
        subtitle = m[1];
      }
    }
    title = only ? "仅改动文档或指定路径" : "涉及关键路径";
  } else if (when.includes("lines")) {
    const m = /lines\s*(>=|<=|>|<)?\s*(\d+)/.exec(when);
    title = m ? `单次改动超过 ${m[2]} 行` : "按改动行数匹配";
  }

  let actionLabel = "标准审查";
  let actionTone: Tone = "success";
  if (thenStr.startsWith("skip")) {
    actionLabel = "跳过审查";
    actionTone = "neutral";
  } else if (thenStr.startsWith("human")) {
    actionLabel = "人工确认";
    actionTone = "warning";
  } else if (thenStr.includes("effort=xhigh")) {
    actionLabel = "深度审查 · 超高";
    actionTone = "accent";
  } else if (thenStr.includes("effort=high")) {
    actionLabel = "深度审查 · 高";
    actionTone = "accent";
  } else if (thenStr.includes("effort=low")) {
    actionLabel = "快速审查 · 低";
    actionTone = "success";
  }
  return { title, ...(subtitle ? { subtitle } : {}), actionLabel, actionTone };
}

function formatPolicyTestActionZh(res: PolicyTestView): { readonly label: string; readonly tone: Tone } {
  const action = (res.action ?? "").toLowerCase();
  const effort = (res.effort ?? "").toLowerCase();
  if (action === "skip") return { label: "跳过审查", tone: "neutral" };
  if (action === "human") return { label: "人工确认", tone: "warning" };
  if (action === "no_model") return { label: "无可用模型", tone: "warning" };
  if (effort === "xhigh") return { label: "深度审查 · 超高", tone: "accent" };
  if (effort === "high") return { label: "深度审查 · 高", tone: "accent" };
  if (effort === "low") return { label: "快速审查 · 低", tone: "success" };
  return { label: "标准审查", tone: "success" };
}

function syncDraftFromPolicy(pol: PolicySummaryView, scopeKey?: string): void {
  set(draftEnforceAtom, pol.enforce);
  set(draftReviewerFamilyAtom, normalizeFamilyMode(pol.crossFamily?.reviewer ?? pol.review?.reviewer_family ?? pol.reviewerFamily));
  set(draftOracleFamilyAtom, normalizeFamilyMode(pol.crossFamily?.oracle ?? "prefer_cross"));
  set(draftArbitrateAfterAtom, String(pol.review?.arbitrate_after ?? 3));
  set(draftMaxRoundsAtom, String(pol.review?.max_rounds ?? 6));
  set(draftRotateRoundsAtom, String(pol.review?.rotate_after_rounds ?? 3));
  set(draftRotateTokensAtom, String(pol.review?.rotate_after_tokens ?? 400_000));
  set(draftOracleAtom, pol.oracleCandidates.map((c) => ({ agent: c.agent, model: c.model, effort: normalizeEffort(c.effort, "xhigh"), ...(c.enabled === false ? { enabled: false } : {}) })));
  set(draftReviewerAtom, pol.reviewerCandidates.map((c) => ({ agent: c.agent, model: c.model, effort: normalizeEffort(c.effort, "high"), ...(c.enabled === false ? { enabled: false } : {}) })));
  set(draftScopeAtom, scopeKey ?? (read(settingsScopeAtom) || GLOBAL_SCOPE));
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
        syncDraftFromPolicy(res.policy, scopeKey);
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
      syncDraftFromPolicy(fallback, scopeKey);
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

function applySnapshot(
  next: V1PanelSnapshot,
  fromPush = false,
  opts: { readonly stale?: boolean } = {},
): void {
  const curHost = read(selectedHostAtom) || "local";
  const nextHost = next.hostId || "local";
  if (fromPush && nextHost !== curHost) return;
  const prevSnap = read(snapshotAtom);
  const hostChanged = !prevSnap || prevSnap.hostId !== nextHost;
  const contextChanged = hostChanged || prevSnap.repoRoot !== next.repoRoot;
  const hostEntry = next.hosts?.find((h) => h.hostId === nextHost);
  const isStale = opts.stale ?? Boolean(!next.cliMissing && (next.dataStale || hostEntry?.stale));
  set(snapshotAtom, next);
  set(staleSnapshotAtom, isStale);
  set(liveSnapshotAtom, opts.stale !== true);
  if (!isStale) set(lastFetchErrorAtom, null);
  scheduleStaleDeadline(next, isStale);
  if (Array.isArray(next.hosts) && next.hosts.length > 0) {
    set(knownHostsAtom, next.hosts);
  }
  set(selectedRepoAtom, next.repoRoot ?? "");
  set(loadingAtom, false);
  const curScope = read(settingsScopeAtom) || GLOBAL_SCOPE;
  const prevScoped = read(scopedPolicyAtom);
  const preserveScoped = Boolean(
    prevScoped && prevScoped.hostId === nextHost && prevScoped.scopeKey === curScope,
  );
  if (contextChanged) {
    set(policyTestAtom, null);
    if (!preserveScoped) set(scopedPolicyAtom, null);
    set(pendingScopeAtom, null);
  }
  if (curScope === GLOBAL_SCOPE && next.globalPolicy) {
    set(scopedPolicyAtom, { hostId: nextHost, scopeKey: GLOBAL_SCOPE, policy: next.globalPolicy });
    set(scopedLoadingAtom, false);
    if (hostChanged || !(read(draftDirtyAtom) && read(draftScopeAtom) === GLOBAL_SCOPE)) {
      syncDraftFromPolicy(next.globalPolicy, GLOBAL_SCOPE);
    }
    return;
  }
  const curScoped = read(scopedPolicyAtom);
  const scopedMatchesActive = Boolean(
    curScoped && curScoped.hostId === nextHost && curScoped.scopeKey === curScope,
  );
  if (
    (contextChanged || !read(draftDirtyAtom)) &&
    !scopedMatchesActive &&
    !(read(settingsOpenAtom) && curScope === GLOBAL_SCOPE && read(scopedLoadingAtom))
  ) {
    syncDraftFromPolicy(next.policy);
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

async function refreshSnapshot(repoOverride?: string | null, force = false): Promise<V1PanelSnapshot | null> {
  const hostId = read(selectedHostAtom) || "local";
  const seq = ++snapshotSeq;
  set(refreshingAtom, true);
  const existingSnap = read(snapshotAtom);
  if (!existingSnap || (existingSnap.hostId && existingSnap.hostId !== hostId)) {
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
      },
      { timeoutMs: REQUEST_TIMEOUT_MS },
    );
    if (seq !== snapshotSeq || (read(selectedHostAtom) || "local") !== hostId) return null;
    if (snap) applySnapshot(snap, false);
    if (force && read(settingsOpenAtom)) {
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
      set(staleSnapshotAtom, true);
      set(liveSnapshotAtom, false);
      set(lastFetchErrorAtom, msg);
      scheduleStaleDeadline(cur, true);
    } else {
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

async function switchHost(
  nextHost: string,
  opts: { readonly manual?: boolean; readonly repoRoot?: string | null } = {},
): Promise<void> {
  if (opts.manual) manualHostSelected = true;
  const target = nextHost.trim() || "local";
  if (target === (read(selectedHostAtom) || "local") && read(snapshotAtom)?.hostId === target) {
    return;
  }
  const switchSeq = ++hostSwitchSeq;
  const seq = ++snapshotSeq;
  set(selectedHostAtom, target);
  set(selectedRepoAtom, opts.repoRoot ?? "");
  set(settingsScopeAtom, GLOBAL_SCOPE);
  set(pendingScopeAtom, null);
  set(scopedLoadingAtom, false);
  set(scopedPolicyAtom, null);
  set(policyTestAtom, null);
  set(noticeAtom, null);
  set(lastFetchErrorAtom, null);
  set(draftDirtyAtom, false);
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
  set(staleSnapshotAtom, true);
  set(liveSnapshotAtom, false);
  set(refreshingAtom, true);

  const inSettings = read(settingsOpenAtom);
  const sTab = normalizeSettingsTab(read(settingsTabAtom));
  const wantCachedModels = inSettings && sTab === "review" && !panelCachedModels;

  let cached: V1PanelSnapshot | null = null;
  let cachedModelsRes: V1ModelsListResponse | null = null;
  try {
    if (wantCachedModels) {
      [cached, cachedModelsRes] = await Promise.all([
        plugin
          .request<V1PanelSnapshot | null>("v1.snapshot", { hostId: target, cachedOnly: true }, { timeoutMs: 3_000 })
          .catch(() => null),
        plugin
          .request<V1ModelsListResponse | null>(
            "v1.models.list",
            { hostId: target, cachedOnly: true },
            { timeoutMs: 3_000 },
          )
          .catch(() => null),
      ]);
    } else {
      cached = await plugin.request<V1PanelSnapshot | null>(
        "v1.snapshot",
        { hostId: target, cachedOnly: true },
        { timeoutMs: 3_000 },
      );
    }
  } catch {
    cached = null;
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
  if (cached) {
    applySnapshot(opts.repoRoot ? { ...cached, repoRoot: opts.repoRoot } : cached, false, { stale: true });
    set(loadingAtom, false);
  } else {
    set(snapshotAtom, null);
    set(loadingAtom, true);
  }
  if (inSettings && sTab === "system") {
    void loadDiagnostics();
  }
  const liveSnap = await refreshSnapshot(opts.repoRoot ?? null, false);
  if (switchSeq !== hostSwitchSeq || (read(selectedHostAtom) || "local") !== target) return;
  if (read(settingsOpenAtom)) {
    const curScope = read(settingsScopeAtom) || GLOBAL_SCOPE;
    const liveReady = Boolean(liveSnap && !liveSnap.cliMissing && !liveSnap.dataStale);
    if (curScope === GLOBAL_SCOPE) {
      if (liveReady && !liveSnap?.globalPolicy) void loadScopedPolicy(GLOBAL_SCOPE);
    } else if (liveReady) {
      void loadScopedPolicy(curScope);
    }
    const nextTab = normalizeSettingsTab(read(settingsTabAtom));
    if (nextTab === "review") void loadModels(false);
    else if (nextTab === "system") void loadDiagnostics();
  }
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

async function handlePolicyTest(repoOverride?: string | null): Promise<void> {
  set(testingPolicyAtom, true);
  set(noticeAtom, null);
  try {
    const hostId = read(selectedHostAtom) || "local";
    const snap = read(snapshotAtom);
    const repoRoot = repoOverride ?? (read(selectedRepoAtom) || snap?.repoRoot || null);
    const res = await plugin.request<PolicyTestView>(
      "v1.policyTest",
      { hostId, ...(repoRoot ? { repoRoot } : {}) },
      { timeoutMs: REQUEST_TIMEOUT_MS },
    );
    if (!res || !res.ok) {
      set(policyTestAtom, null);
      set(noticeAtom, {
        tone: "danger",
        title: "试跑失败",
        text: res?.error ?? "策略试跑未返回结果",
      });
    } else {
      set(policyTestAtom, res);
    }
  } catch (err) {
    set(policyTestAtom, null);
    set(noticeAtom, {
      tone: "danger",
      title: "试跑失败",
      text: err instanceof Error ? err.message : "策略试跑失败",
    });
  } finally {
    set(testingPolicyAtom, false);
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
    if ((read(selectedHostAtom) || "local") !== actionHost) return Boolean(res?.ok);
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
    set(pendingActionAtom, null);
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

async function initPanel(): Promise<void> {
  try {
    const wsHost = await plugin.request<V1WorkspaceHostResponse | null>(
      "v1.workspaceHost",
      {},
      { timeoutMs: 5_000 },
    );
    if (!manualHostSelected && wsHost?.hostId && wsHost.workspaceId) {
      if (wsHost.hostId !== (read(selectedHostAtom) || "local")) {
        set(selectedHostAtom, wsHost.hostId);
      }
      if (wsHost.repoRoot) {
        set(selectedRepoAtom, wsHost.repoRoot);
      }
    }
  } catch {
  }
  const initHost = read(selectedHostAtom) || "local";
  if (initHost !== "local") {
    try {
      const cached = await plugin.request<V1PanelSnapshot | null>(
        "v1.snapshot",
        { hostId: initHost, cachedOnly: true },
        { timeoutMs: 3_000 },
      );
      if (cached && (read(selectedHostAtom) || "local") === initHost) {
        applySnapshot(cached, false, { stale: true });
      }
    } catch {
    }
  }
  const liveSnap = await refreshSnapshot(undefined, false);
  if (read(settingsOpenAtom)) {
    const curScope = read(settingsScopeAtom) || GLOBAL_SCOPE;
    const liveReady = Boolean(liveSnap && !liveSnap.cliMissing && !liveSnap.dataStale);
    if (liveReady && !(curScope === GLOBAL_SCOPE && liveSnap?.globalPolicy)) {
      void loadScopedPolicy(curScope);
    }
    const sTab = normalizeSettingsTab(read(settingsTabAtom));
    if (sTab === "review") void loadModels(false);
    else if (sTab === "system") void loadDiagnostics();
  }
}

function BrandIcon(props: { readonly src: string | null }) {
  if (!props.src) return null;
  return (
    <Box width={18} height={18} shrink={false} align="center" justify="center">
      <Image src={props.src} alt="" size="full" fit="contain" />
    </Box>
  );
}

export function setup(ctx: PanelContext): void {
  const snapSub = plugin.on("v1.snapshot.updated", (payload) => {
    if (payload && typeof payload === "object") {
      applySnapshot(payload as V1PanelSnapshot, true);
    }
  });
  const hostSub = plugin.on("v1.workspaceHost.changed", (payload) => {
    if (manualHostSelected || !payload || typeof payload !== "object") return;
    const ev = payload as V1WorkspaceHostResponse;
    if (ev.hostId && ev.hostId !== (read(selectedHostAtom) || "local")) {
      void switchHost(ev.hostId, { manual: false, repoRoot: ev.repoRoot });
    }
  });
  ctx.subscriptions.push(snapSub, hostSub, { dispose: clearStaleDeadlineTimer });
  void initPanel();
}

export default function Panel() {
  void read(staleClockTickAtom);
  const rawSnap = read(snapshotAtom);
  const hostId = read(selectedHostAtom) || "local";
  const snap = rawSnap && (!rawSnap.hostId || rawSnap.hostId === hostId) ? rawSnap : null;
  const isLoading = read(loadingAtom) && !snap;
  const isRefreshing = read(refreshingAtom);
  const tab = normalizeTab(read(activeTab));
  const inSettings = read(settingsOpenAtom);
  const sTab = normalizeSettingsTab(read(settingsTabAtom));
  const notice = read(noticeAtom);
  const pending = read(pendingActionAtom);
  const isBusy = pending !== null;
  const testingPolicy = read(testingPolicyAtom);
  const policyTest = read(policyTestAtom);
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
  const scopeKey = read(settingsScopeAtom) || GLOBAL_SCOPE;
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
  const activePol = scopeMatches ? scopedEntry!.policy : scopeLoading ? null : (snap?.policy ?? null);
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
  const prompts =
    snap?.prompts && snap.prompts.length > 0 ? snap.prompts : DEFAULT_PROMPTS;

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
  const isDirty = read(draftDirtyAtom) && read(draftScopeAtom) === scopeKey;
  const reviewerFamilyDraft = read(draftReviewerFamilyAtom);
  const oracleFamilyDraft = read(draftOracleFamilyAtom);

  const markDraftDirty = () => {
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
    set(settingsScopeAtom, nextScope);
    if (nextScope !== GLOBAL_SCOPE) set(selectedRepoAtom, nextScope);
    set(policyTestAtom, null);
    set(draftDirtyAtom, false);
    set(openPickerAtom, null);
    set(pickerQueryAtom, "");
    if (nextScope === GLOBAL_SCOPE && snap?.globalPolicy && !isStaleSnapshot) {
      set(scopedPolicyAtom, { hostId, scopeKey: GLOBAL_SCOPE, policy: snap.globalPolicy });
      set(scopedLoadingAtom, false);
      syncDraftFromPolicy(snap.globalPolicy, GLOBAL_SCOPE);
      return;
    }
    set(scopedPolicyAtom, null);
    set(scopedLoadingAtom, true);
    void loadScopedPolicy(nextScope);
  };

  const resolveExpectHash = (layer: "global" | "repo"): string | undefined =>
    activePol?.hashes ? ((layer === "global" ? activePol.hashes.global : activePol.hashes.repo) ?? "absent") : undefined;

  const runConfigMutation = async (key: string, method: string, payload: Record<string, unknown>, fallbackOk: string): Promise<boolean> => {
    const actionHost = read(selectedHostAtom) || "local";
    const actionScope = scopeKey;
    set(pendingActionAtom, key);
    set(noticeAtom, null);
    try {
      const res = await plugin.request<V1ActionResult>(method, { hostId: actionHost, ...payload }, { timeoutMs: REQUEST_TIMEOUT_MS });
      if ((read(selectedHostAtom) || "local") !== actionHost) return Boolean(res?.ok);
      if (res?.snapshot) applySnapshot(res.snapshot, false);
      const sameScope = (read(settingsScopeAtom) || GLOBAL_SCOPE) === actionScope;
      const nextPol = res?.policy ?? res?.snapshot?.policy;
      if (res?.conflict) {
        if (sameScope) {
          if (nextPol) { set(scopedPolicyAtom, { hostId: actionHost, scopeKey: actionScope, policy: nextPol }); syncDraftFromPolicy(nextPol, actionScope); }
          else void loadScopedPolicy(actionScope);
        }
        set(noticeAtom, { tone: "warning", text: res.error ?? "文件已被其他地方修改，已重新读取" });
        return false;
      }
      if (res?.ok) {
        if (sameScope) {
          if (nextPol) { set(scopedPolicyAtom, { hostId: actionHost, scopeKey: actionScope, policy: nextPol }); syncDraftFromPolicy(nextPol, actionScope); }
          else set(draftDirtyAtom, false);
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
      set(pendingActionAtom, null);
    }
  };

  const handleSaveConfig = async () => {
    if (scopeLoading || !activePol || !draftCheck.ok || !draftCheck.hasChanges) return;
    const expectHash = resolveExpectHash(isGlobalScope ? "global" : "repo");
    await runConfigMutation(
      "save-config",
      "v1.config.save",
      { scope: isGlobalScope ? "global" : "repo", ...(scopeRepoRoot ? { repoRoot: scopeRepoRoot } : {}), ...(expectHash !== undefined ? { expectHash } : {}), patch: draftCheck.patch },
      "配置已保存",
    );
  };

  const handleUnsetKeys = (keys: readonly string[]) => {
    if (!scopeRepoRoot || isDirty || scopeLoading) return;
    const expectHash = resolveExpectHash("repo");
    void runConfigMutation(
      "unset-config",
      "v1.config.unset",
      { scope: "repo", repoRoot: scopeRepoRoot, keys, ...(expectHash !== undefined ? { expectHash } : {}) },
      "已恢复继承全局设置",
    );
  };

  const handlePromoteKeys = (keys: readonly string[]) => {
    if (!scopeRepoRoot || isDirty || scopeLoading) return;
    const expectRepoHash = resolveExpectHash("repo");
    const expectGlobalHash = resolveExpectHash("global");
    void runConfigMutation(
      "promote-config",
      "v1.config.promote",
      { repoRoot: scopeRepoRoot, keys, ...(expectRepoHash !== undefined ? { expectRepoHash } : {}), ...(expectGlobalHash !== undefined ? { expectGlobalHash } : {}) },
      "已设为全局默认并清理仓库覆盖",
    );
  };

  const renderFieldActions = (keys: readonly string[], disabled: boolean) => {
    if (isGlobalScope || !keys.some((k) => activePol?.fieldSources?.[k] === "repo")) return null;
    const actionDisabled = disabled || isDirty || scopeLoading;
    const tip = isDirty ? "请先保存或撤销当前修改" : undefined;
    return (
      <Row gap="xs">
        <Button size="xs" variant="ghost" disabled={actionDisabled} {...(tip ? { tooltip: tip } : {})} onPress={() => handleUnsetKeys(keys)}>恢复继承</Button>
        <Button size="xs" variant="ghost" disabled={actionDisabled} {...(tip ? { tooltip: tip } : {})} onPress={() => handlePromoteKeys(keys)}>设为全局默认</Button>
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
      if (read(settingsOpenAtom) && normalizeSettingsTab(read(settingsTabAtom)) === "system") {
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

  const handleSetPresence = (mode: "online" | "resting") =>
    void runHostAction(
      "presence",
      "v1.presence.set",
      { mode, ...(repoPath ? { repoRoot: repoPath } : {}) },
      mode === "resting" ? "已切为休息托管" : "已切回在线模式",
    );

  const handleSetPaused = (paused: boolean) =>
    void runHostAction(
      "pause",
      "v1.pause.set",
      { paused, ...(repoPath ? { repoRoot: repoPath } : {}) },
      paused ? "已暂停派发" : "已恢复派发",
    );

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
              if (activePol) syncDraftFromPolicy(activePol, scopeKey);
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
    const roleRows = role === "oracle" ? (snap?.oracles ?? []) : (snap?.reviewers ?? []);
    const scopedRows = scopeRepoRoot ? roleRows.filter((r) => r.worktreePath === scopeRepoRoot) : roleRows;
    const lastRow = scopedRows[0];
    const lastRunText = lastRow?.modelLabel ? `上次使用：${lastRow.modelLabel}` : null;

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

    return (
      <Box key={role} {...SYSTEM_CARD}>
        <Row justify="between" align="center" gap="xs">
          <Row gap="xs" align="center">
            <Text size="xs" weight="semibold">{title}</Text>
            <Text size="xs" muted>{list.length > 0 ? `${list.length} 个候选` : "自动选择"}</Text>
          </Row>
          {fieldSourceDesc(`roles.${role}`) ? <Text size="xs" muted>{fieldSourceDesc(`roles.${role}`)}</Text> : null}
        </Row>
        {renderFieldActions([`roles.${role}`], locked)}

        <Field {...fieldProps("跨家族", `cross_family.${role}`)}>
          <Select
            label={`${title} 跨家族`}
            labelHidden
            value={familyMode}
            options={FAMILY_MODE_OPTIONS}
            disabled={locked}
            onChange={(v: string) => {
              set(role === "oracle" ? draftOracleFamilyAtom : draftReviewerFamilyAtom, normalizeFamilyMode(v));
              markDraftDirty();
            }}
          />
        </Field>
        {renderFieldActions([`cross_family.${role}`], locked)}

        {list.map((cand, idx) => {
          const isOpen = Boolean(
            activePicker && activePicker.role === role && activePicker.index === idx,
          );
          const tabAgent = curAgent || cand.agent;
          const q = curQuery.trim();
          const filtered = isOpen ? filterModels(models, tabAgent, curQuery) : [];
          const modelMeta = models.find((m) => m.agent === cand.agent && m.model === cand.model);
          const candIcon = modelIconPath(cand.agent, cand.model, isDarkTheme);
          const candName = modelMeta ? modelDisplayName(modelMeta) : cand.model || "选择模型";
          const candEnabled = cand.enabled !== false;
          const providerUnavailable = mState.warnings.some((w) => {
            const low = w.toLowerCase();
            return low.startsWith(`${cand.agent.toLowerCase()}:`) || low.startsWith("orca:");
          });
          const availText = catalogLoaded
            ? modelMeta
              ? "可用"
              : !catalogComplete || providerUnavailable
                ? "模型目录暂不可用"
                : "当前主机未安装此模型"
            : null;
          const candMeta = [AGENT_LABELS[cand.agent] ?? cand.agent, EFFORT_LABELS[cand.effort], !candEnabled ? "已停用" : null, availText].filter(Boolean).join(" · ");
          const allowedEfforts =
            modelMeta?.efforts && modelMeta.efforts.length > 0
              ? EFFORT_OPTIONS.filter(
                  (opt) => modelMeta.efforts!.includes(opt.value) || opt.value === cand.effort,
                )
              : EFFORT_OPTIONS;
          const hasCurrentInList = filtered.some(
            (m) => m.agent === cand.agent && m.model === cand.model,
          );

          return (
            <Stack key={`${role}-${idx}`} gap="xs">
              <Box
                direction="column"
                gap="xs"
                border={isOpen ? "accent" : true}
                radius="sm"
                background={isOpen || !candEnabled ? "muted" : "card"}
                padding="xs"
              >
                <Row justify="between" align="center" gap="xs">
                  <Row gap="xs" align="center">
                    <Badge tone={candEnabled ? (idx === 0 ? "accent" : "neutral") : "neutral"}>{`#${idx + 1}`}</Badge>
                    {!candEnabled ? <Badge tone="warning">已停用</Badge> : null}
                  </Row>
                  <Row gap="none" align="center">
                    <Switch
                      label={`启用 ${title} 候选 ${idx + 1}`}
                      checked={candEnabled}
                      disabled={locked}
                      onChange={(checked: boolean) =>
                        updateCandidates(role, (prev) => prev.map((item, j) => (j === idx ? { ...item, enabled: checked } : item)))
                      }
                    />
                  </Row>
                </Row>
                <List label={`${title} 候选 ${idx + 1}`}>
                  <ListItem current={isOpen} disabled={locked} onPress={() => togglePicker(idx, cand)}>
                    <Row justify="between" align="center" gap="xs">
                      <Box grow minWidth={0}>
                        <Row gap="xs" align="center">
                          <BrandIcon src={candIcon} />
                          <Box grow minWidth={0}>
                            <Stack gap="none">
                              <Text size="xs" weight="medium" muted={!candEnabled} truncate>{candName}</Text>
                              <Text size="xs" muted truncate>{candMeta}</Text>
                            </Stack>
                          </Box>
                        </Row>
                      </Box>
                      <Text size="xs" muted>{isOpen ? "收起" : "切换"}</Text>
                    </Row>
                  </ListItem>
                </List>
                <Row justify="end" gap="xs" align="center">
                  <Button size="xs" variant="ghost" disabled={locked || idx === 0} onPress={() => moveItem(idx, -1)}>上移</Button>
                  <Button size="xs" variant="ghost" disabled={locked || idx === list.length - 1} onPress={() => moveItem(idx, 1)}>下移</Button>
                  <Button size="xs" variant="ghost" disabled={locked} onPress={() => removeItem(idx)}>删除</Button>
                </Row>
              </Box>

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
                                      <BrandIcon src={iconSrc} />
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
                                  {isSelected ? <Badge tone="accent">当前</Badge> : null}
                                </Row>
                              </ListItem>
                            );
                          })}
                        </List>
                      )}
                    </Box>
                  )}

                  <Separator />
                  <Select
                    label={`${title} 候选 ${idx + 1} 思考强度`}
                    value={cand.effort}
                    options={allowedEfforts}
                    disabled={locked}
                    onChange={(v: string) =>
                      updateCandidates(role, (prev) =>
                        prev.map((item, j) =>
                          j === idx
                            ? { ...item, effort: normalizeEffort(v, defaultEffort) }
                            : item,
                        ),
                      )
                    }
                  />
                </Box>
              ) : null}
            </Stack>
          );
        })}

        <Row justify="between" align="center" gap="xs">
          <Button size="xs" variant="ghost" icon="add" disabled={locked} onPress={addItem}>添加候选</Button>
        </Row>
        {lastRunText ? <Text size="xs" muted truncate>{lastRunText}</Text> : null}
      </Box>
    );
  };

  const renderReviewerTab = () => {
    const rows = snap?.reviewers ?? [];
    if (rows.length === 0) {
      return (
        <EmptyState
          icon="check"
          title="暂无审查记录"
          description="在 Orca 终端运行 owlgate review 启动代码审查。"
        />
      );
    }
    return (
      <List label="Reviewer 记录">
        {rows.map((row) => {
          const parsed = parseAgentAndModel(row.agent, row.modelLabel);
          const rowIcon = modelIconPath(parsed.agent, parsed.model, isDarkTheme);
          return (
            <ListItem key={row.caseId} onPress={() => void handleJump(row)}>
              <Row justify="between" align="center" gap="xs">
                <Box grow minWidth={0}>
                  <Row gap="xs" align="center">
                    <BrandIcon src={rowIcon} />
                    <Box grow minWidth={0}>
                      <Stack gap="none">
                        <Text size="sm" weight="medium" truncate>
                          {row.branch}
                        </Text>
                        <Text size="xs" muted truncate>
                          {reviewerSubtitle(row, models)}
                        </Text>
                      </Stack>
                    </Box>
                  </Row>
                </Box>
                <Badge tone={row.running ? "accent" : statusTone(row.status)}>
                  {formatReviewerBadge(row)}
                </Badge>
              </Row>
            </ListItem>
          );
        })}
      </List>
    );
  };

  const renderOracleTab = () => {
    const rows = snap?.oracles ?? [];
    if (rows.length === 0) {
      return (
        <EmptyState
          icon="bot"
          title="暂无 Oracle 记录"
          description="运行 owlgate oracle plan|decide|arbitrate 发起方案评审、决策或仲裁。"
        />
      );
    }
    return (
      <List label="Oracle 记录">
        {rows.map((row) => {
          const parsed = parseAgentAndModel(row.agent, row.modelLabel);
          const rowIcon = modelIconPath(parsed.agent, parsed.model, isDarkTheme);
          return (
            <ListItem key={row.caseId} onPress={() => void handleJump(row)}>
              <Row justify="between" align="center" gap="xs">
                <Box grow minWidth={0}>
                  <Row gap="xs" align="center">
                    <BrandIcon src={rowIcon} />
                    <Box grow minWidth={0}>
                      <Stack gap="none">
                        <Text size="sm" weight="medium" truncate>
                          {`[${row.kindLabel}] ${row.title}`}
                        </Text>
                        <Text size="xs" muted truncate>
                          {oracleSubtitle(row, models)}
                        </Text>
                      </Stack>
                    </Box>
                  </Row>
                </Box>
                <Badge tone={row.running ? "accent" : statusTone(row.status)}>
                  {formatOracleBadge(row)}
                </Badge>
              </Row>
            </ListItem>
          );
        })}
      </List>
    );
  };

  const renderMain = () => (
    <Tabs
      value={tab}
      label="OwlGate 视图"
      onChange={(next: string) => set(activeTab, normalizeTab(next))}
    >
      <Tab value="reviewer" icon="check" label="Reviewer">
        {renderReviewerTab()}
      </Tab>
      <Tab value="oracle" icon="bot" label="Oracle">
        {renderOracleTab()}
      </Tab>
    </Tabs>
  );

  const renderPolicyDryRunResult = (res: PolicyTestView, rules: readonly PolicyRuleSummaryView[]) => {
    const actionInfo = formatPolicyTestActionZh(res);
    const matchedRule =
      typeof res.ruleIndex === "number"
        ? rules.find((r) => r.index === res.ruleIndex)
        : undefined;
    const matchedLabel = matchedRule
      ? fallbackRuleDisplay(matchedRule).title
      : typeof res.ruleIndex === "number"
        ? res.ruleIndex >= 0
          ? `规则 #${res.ruleIndex + 1}`
          : res.action === "human"
            ? "内核 L2 强制"
            : "默认规则"
        : "默认规则";
    const testIcon =
      res.agent && res.model ? modelIconPath(res.agent, res.model, isDarkTheme) : null;
    const foundModel =
      res.agent && res.model
        ? models.find((m) => m.agent === res.agent && m.model === res.model)
        : undefined;
    const modelNameText = foundModel ? modelDisplayName(foundModel) : res.model ?? "";
    const effortZh =
      EFFORT_LABELS[normalizeEffort(res.effort, "high")] ?? "高";
    const crossLabel =
      res.crossFamily === true ? "跨家族" : res.crossFamily === false ? "同家族" : null;

    return (
      <Box {...RESULT_BOX}>
        <Row justify="between" align="center" gap="xs">
          <Row gap="xs" align="center">
            <Text size="xs" weight="semibold">
              试跑结果
            </Text>
            <Badge tone={actionInfo.tone}>{actionInfo.label}</Badge>
          </Row>
          <Button size="xs" variant="ghost" onPress={() => set(policyTestAtom, null)}>
            收起
          </Button>
        </Row>
        <Text size="xs" muted>
          {`命中规则：${matchedLabel}`}
        </Text>
        {res.agent && res.model ? (
          <Row gap="xs" align="center">
            <BrandIcon src={testIcon} />
            <Box grow minWidth={0}>
              <Text size="xs" truncate>
                {`${AGENT_LABELS[res.agent] ?? res.agent} · ${modelNameText} · 强度 ${effortZh}`}
              </Text>
            </Box>
            {crossLabel ? (
              <Badge tone={res.crossFamily ? "success" : "neutral"}>{crossLabel}</Badge>
            ) : null}
          </Row>
        ) : null}
        {res.reason ? (
          <Text size="xs" muted>
            {res.reason}
          </Text>
        ) : null}
      </Box>
    );
  };

  const renderSettings = () => {
    const locked = isBusy || !hostReady || scopeLoading;
    const pol = activePol;
    const rules = pol?.rules ?? [];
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
      if (next === "review" && read(modelsStateAtom).hostId !== hostId) void loadModels(false);
      if (next === "system") void loadDiagnostics();
    };
    const enforceHint = read(draftEnforceAtom)
      ? "已开启：推送未过审代码会被拦截（可用 --skip 强制跳过）。"
      : "已关闭：仅提示未审查，不阻止推送。";

    return (
      <Stack gap="sm">
        <Row justify="between" align="center" gap="xs">
          <Button
            size="xs"
            variant="ghost"
            onPress={() => {
              set(settingsOpenAtom, false);
              set(openPickerAtom, null);
              set(pickerQueryAtom, "");
              set(pendingScopeAtom, null);
            }}
          >
            ← 设置
          </Button>
          {isDirty ? <Badge tone="accent">未保存</Badge> : null}
        </Row>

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

        {pendingScope ? (
          <Box {...RESULT_BOX}>
            <Text size="xs" weight="medium">当前范围有未保存的修改，放弃修改？</Text>
            <Row gap="xs">
              <Button size="xs" variant="solid" tone="warning" onPress={() => applyScopeSwitch(pendingScope)}>放弃修改</Button>
              <Button size="xs" variant="ghost" onPress={() => set(pendingScopeAtom, null)}>取消</Button>
            </Row>
          </Box>
        ) : null}

        <Toolbar label="设置项" gap="xs">
          <Button size="xs" variant={sTab === "review" ? "solid" : "ghost"} onPress={() => selectSettingsTab("review")}>
            {isDirty ? "审查 •" : "审查"}
          </Button>
          <Button size="xs" variant={sTab === "rules" ? "solid" : "ghost"} onPress={() => selectSettingsTab("rules")}>
            {isDirty ? "规则 •" : "规则"}
          </Button>
          <Button size="xs" variant={sTab === "system" ? "solid" : "ghost"} onPress={() => selectSettingsTab("system")}>
            系统
          </Button>
        </Toolbar>

        {sTab === "review" ? (
            <Stack gap="sm">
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
                  未读取到可用模型，详情见「系统」中的诊断提示。
                </Text>
              ) : null}

              {renderCandidateEditor("reviewer", "Reviewer")}
              {renderCandidateEditor("oracle", "Oracle")}

              <Box {...SYSTEM_CARD}>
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
              </Box>
              {renderSaveBar()}
            </Stack>
        ) : null}

        {sTab === "rules" ? (
            <Stack gap="sm">
              <Stack gap="xs">
                <Row justify="between" align="center" gap="xs">
                  <Text size="xs" weight="semibold">匹配规则（按顺序生效）</Text>
                  <Button
                    size="xs"
                    variant="solid"
                    disabled={testingPolicy || !hostReady || isGlobalScope || !scopeRepoRoot}
                    onPress={() => void handlePolicyTest(scopeRepoRoot)}
                  >
                    {testingPolicy ? "试跑中…" : "试跑当前改动"}
                  </Button>
                </Row>
                {isGlobalScope ? <Text size="xs" muted>选择一个仓库后可试跑</Text> : null}

                {rules.length > 0 ? (
                  <List label="审查规则">
                    {rules.map((r) => {
                      const view = fallbackRuleDisplay(r);
                      return (
                        <ListItem key={`rule-${r.index}`}>
                          <Row justify="between" align="center" gap="xs">
                            <Box grow minWidth={0}>
                              <Stack gap="none">
                                <Text size="xs" weight="medium" truncate>{`${r.index + 1}. ${view.title}`}</Text>
                                {view.subtitle ? <Text size="xs" muted truncate>{view.subtitle}</Text> : null}
                              </Stack>
                            </Box>
                            <Badge tone={view.actionTone}>{view.actionLabel}</Badge>
                          </Row>
                        </ListItem>
                      );
                    })}
                  </List>
                ) : (
                  <Text size="xs" muted>暂无规则</Text>
                )}

                {policyTest && policyTest.ok ? renderPolicyDryRunResult(policyTest, rules) : null}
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
                      <Field {...fieldProps("轮换阈值（Token）", "review.rotate_after_tokens")}>
                        <Input label="轮换阈值（Token）" labelHidden value={read(draftRotateTokensAtom)} placeholder="400000" disabled={locked} onChange={(v: string) => { set(draftRotateTokensAtom, v); markDraftDirty(); }} />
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
              const renderSysRow = (label: string, right: unknown) => (
                <Row justify="between" align="center" gap="xs"><Text size="xs" muted>{label}</Text><Box minWidth={0}>{right}</Box></Row>
              );
              const renderCopyPathRow = (label: string, fullPath: string | null, emptyText: string, copyLabel: string, okMsg: string) => (
                <Row justify="between" align="center" gap="xs">
                  <Text size="xs" muted>{label}</Text>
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
                    <Row justify="between" align="center" gap="xs"><Text size="xs" weight="semibold">连接</Text><Badge tone={connBadge.tone}>{connBadge.label}</Badge></Row>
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
                    <Select label="休息托管" value={snap?.presence ?? "online"} options={PRESENCE_OPTIONS} disabled={locked} onChange={(v: string) => handleSetPresence(v === "resting" ? "resting" : "online")} />
                    {!isLocal ? <Row gap="xs"><Button size="xs" variant="outline" icon="zap" disabled={isBusy || isRefreshing} onPress={() => void handlePing()}>{pending === "ping" ? "测速中…" : "测速"}</Button></Row> : null}
                  </Box>

                  <Box {...SYSTEM_CARD}>
                    <Row justify="between" align="center" gap="xs">
                      <Text size="xs" weight="semibold">版本</Text>
                      {snap && !snap.cliMissing && snap.cliUpdateAvailable ? <Badge tone="warning">版本过旧</Badge> : null}
                    </Row>
                    <KeyValue items={[
                      { label: "插件", value: `v${snap?.pluginVersion ?? "—"}` },
                      { label: "CLI", value: snap?.cliMissing ? "未安装" : snap?.cliVersion ? `v${snap.cliVersion}${snap.cliUpdateAvailable && targetCliVersion ? ` → v${targetCliVersion}` : ""}` : "—" },
                      ...(snap?.localCliPath ? [{ label: "路径", value: abbreviateHomePath(snap.localCliPath), code: true }] : []),
                    ]} />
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

                  <Box {...SYSTEM_CARD}>
                    <Text size="xs" weight="semibold">策略来源</Text>
                    {renderCopyPathRow("全局", globalPolicyPath, "未配置（内置默认）", "复制全局策略路径", "全局策略路径已复制")}
                    {renderCopyPathRow("仓库覆盖", repoPolicyPath, "无覆盖", "复制仓库策略路径", "仓库策略路径已复制")}
                  </Box>

                  <Box {...SYSTEM_CARD}>
                    <Text size="xs" weight="semibold">模型目录</Text>
                    {renderSysRow("模型数量", <Text size="xs" muted={catalogFetchedAt == null}>{catalogFetchedAt != null ? `${catalogCount} 个` : "—"}</Text>)}
                    {renderSysRow("上次读取", catalogFetchedAt != null ? <RelativeTime at={catalogFetchedAt} /> : <Text size="xs" muted>—</Text>)}
                    {renderSysRow("告警", <Text size="xs">{`${catalogWarnings} 条`}</Text>)}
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
                title="提示词模板"
                description={`${prompts.length} 个模板`}
              >
                <Stack gap="xs">
                  <List label="提示词模板">
                    {prompts.map((p) => (
                      <ListItem
                        key={p.id}
                        title={`${p.role} · ${p.path}`}
                        description={p.purpose}
                        icon="file-text"
                      />
                    ))}
                  </List>
                  <Text size="xs" muted>
                    可在仓库 .owlgate/prompts/ 覆盖默认提示词模板。
                  </Text>
                </Stack>
              </Collapsible>
            </Stack>
              );
            })()
        ) : null}
      </Stack>
    );
  };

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
    <Box direction="column" gap="sm" minHeight="100%">
      <Row justify="between" align="center" gap="xs">
        <Row gap="xs" align="center">
          <Heading level={3}>OwlGate</Heading>
          <Badge tone={headerStatus.tone}>{headerStatus.text}</Badge>
        </Row>
        <Row gap="none" align="center">
          <Box maxWidth={140}>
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
            size="xs"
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
              <Button size="xs" variant="ghost" onPress={() => set(noticeAtom, null)}>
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

      <Box direction="column" gap="sm" grow>
        {inSettings ? renderSettings() : renderMain()}
      </Box>

      <Separator />
      <Row justify="between" align="center" gap="xs">
        <Box grow minWidth={0}>
          <Row gap="xs" align="center">
            {snap?.cliMissing ? (
              <Row gap="xs" align="center">
                <Text size="xs" muted truncate>
                  {`v${snap.pluginVersion}`}
                </Text>
                <Badge tone="danger">CLI 未装</Badge>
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
        <Box shrink={false}>
          <Row gap="none" align="center">
            {hostReady ? (
              <Row gap="none" align="center">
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
            ) : null}
            <IconButton
              icon="settings"
              label="设置"
              tooltip={inSettings ? "返回主界面" : "设置"}
              variant={inSettings ? "solid" : "ghost"}
              tone={isDirty ? "accent" : "neutral"}
              size="xs"
              onPress={() => {
                const nextOpen = !inSettings;
                set(settingsOpenAtom, nextOpen);
                if (!nextOpen) {
                  set(openPickerAtom, null);
                  set(pickerQueryAtom, "");
                }
                if (nextOpen) {
                  const nextTab = normalizeSettingsTab(read(settingsTabAtom));
                  const curScope = read(settingsScopeAtom) || GLOBAL_SCOPE;
                  const keepDirtyDraft = read(draftDirtyAtom) && read(draftScopeAtom) === curScope;
                  if (!keepDirtyDraft) {
                    if (curScope === GLOBAL_SCOPE && snap?.globalPolicy) {
                      set(scopedPolicyAtom, { hostId, scopeKey: GLOBAL_SCOPE, policy: snap.globalPolicy });
                      set(scopedLoadingAtom, false);
                      syncDraftFromPolicy(snap.globalPolicy, GLOBAL_SCOPE);
                    } else {
                      void loadScopedPolicy(curScope, { preserveDirty: true });
                    }
                  }
                  if (nextTab === "review" && read(modelsStateAtom).hostId !== hostId) {
                    void loadModels(false);
                  } else if (nextTab === "system") {
                    void loadDiagnostics();
                  }
                }
              }}
            />
          </Row>
        </Box>
      </Row>
    </Box>
  );
}
