import {
  atom,
  Badge,
  Box,
  Button,
  Callout,
  EmptyState,
  Heading,
  IconButton,
  Input,
  List,
  ListItem,
  plugin,
  read,
  Row,
  Select,
  Separator,
  set,
  Spinner,
  Stack,
  Switch,
  Tab,
  Tabs,
  Text,
  type PanelContext,
} from "orca";
import type {
  HostOptionView,
  ModelOptionView,
  OracleRowView,
  PolicySavePatch,
  PolicySummaryView,
  PolicyTestView,
  ReviewerRowView,
  V1ActionResult,
  V1JumpResult,
  V1ModelsListResponse,
  V1PanelSnapshot,
} from "./v1-panel-service.js";

type PanelTab = "reviewer" | "oracle" | "policy" | "config";
type Tone = "neutral" | "accent" | "success" | "warning" | "danger";
type Effort = "low" | "medium" | "high" | "xhigh";
type ReviewerFamilyMode = "prefer_cross" | "require_cross" | "any";
type RoleKey = "oracle" | "reviewer";

interface CandidateDraft {
  readonly agent: string;
  readonly model: string;
  readonly effort: Effort;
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

const EFFORT_OPTIONS: readonly { readonly value: Effort; readonly label: string }[] = [
  { value: "low", label: "low（低）" },
  { value: "medium", label: "medium（中）" },
  { value: "high", label: "high（高）" },
  { value: "xhigh", label: "xhigh（超高）" },
];

const FAMILY_MODE_OPTIONS: readonly { readonly value: ReviewerFamilyMode; readonly label: string }[] = [
  { value: "prefer_cross", label: "prefer_cross · 优先跨家族" },
  { value: "require_cross", label: "require_cross · 必须跨家族" },
  { value: "any", label: "any · 不限家族" },
];

const PRESENCE_OPTIONS: readonly { readonly value: "online" | "resting"; readonly label: string }[] = [
  { value: "online", label: "在线（L1 决策交给人）" },
  { value: "resting", label: "托管中（L1 决策由 Oracle 代理）" },
];

const CARD = {
  direction: "column",
  gap: "xs",
  border: true,
  radius: "md",
  background: "card",
  padding: "sm",
} as const;

const REQUEST_TIMEOUT_MS = 60_000;

const activeTab = atom<string>("panelTab", "reviewer", { persist: "storage" });
const selectedHostAtom = atom<string>("activeHost", "local", { persist: "storage" });
const selectedRepoAtom = atom<string>("");
const knownHostsAtom = atom<readonly HostOptionView[]>(DEFAULT_HOSTS);
const snapshotAtom = atom<V1PanelSnapshot | null>(null);
const loadingAtom = atom<boolean>(true);
const refreshingAtom = atom<boolean>(false);
const pendingActionAtom = atom<string | null>(null);
const testingPolicyAtom = atom<boolean>(false);
const policyTestAtom = atom<PolicyTestView | null>(null);
const noticeAtom = atom<{ readonly tone: Tone; readonly text: string } | null>(null);

const modelsAtom = atom<readonly ModelOptionView[]>([]);
const modelsStateAtom = atom<{ readonly loading: boolean; readonly error: string | null }>({
  loading: false,
  error: null,
});

const draftDirtyAtom = atom<boolean>(false);
const draftEnforceAtom = atom<boolean>(true);
const draftReviewerFamilyAtom = atom<ReviewerFamilyMode>("prefer_cross");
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
let modelsSeq = 0;

const normalizeTab = (raw: string): PanelTab =>
  raw === "oracle"
    ? "oracle"
    : raw === "policy"
      ? "policy"
      : raw === "config"
        ? "config"
        : "reviewer";

function normalizeEffort(raw: string | undefined, fallback: Effort): Effort {
  if (raw === "low" || raw === "medium" || raw === "high" || raw === "xhigh") return raw;
  return fallback;
}

function normalizeFamilyMode(raw: string | undefined): ReviewerFamilyMode {
  if (raw === "require_cross" || raw === "any") return raw;
  return "prefer_cross";
}

function inferFamilyLabel(model: string, catalog: readonly ModelOptionView[]): string {
  const hit = catalog.find((m) => m.model === model);
  if (hit?.family) return hit.family;
  const low = model.toLowerCase();
  if (low.includes("claude") || low.includes("opus") || low.includes("sonnet") || low.includes("haiku")) {
    return "claude";
  }
  if (low.includes("gpt") || low.includes("codex") || low.includes("o1") || low.includes("o3") || low.includes("o4")) {
    return "openai";
  }
  if (low.includes("gemini")) return "gemini";
  return "unknown";
}

function formatTokens(tokens: number | null | undefined): string {
  if (tokens === null || tokens === undefined || !Number.isFinite(tokens)) return "— tokens";
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(1)}M tokens`;
  if (tokens >= 1_000) return `${(tokens / 1_000).toFixed(1)}k tokens`;
  return `${Math.round(tokens)} tokens`;
}

function reviewerSubtitle(row: ReviewerRowView): string {
  const parts = [`第 ${row.round} 轮`];
  if (row.arbitrated) parts.push("已仲裁");
  if (row.sameFamily) parts.push("同家族");
  if (row.userSkipped) parts.push("用户跳过");
  parts.push(row.modelLabel);
  parts.push(formatTokens(row.totalTokens));
  return parts.join(" · ");
}

function oracleSubtitle(row: OracleRowView): string {
  return `${row.conclusion} · ${row.modelLabel} · ${formatTokens(row.totalTokens)}`;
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

function formatPolicyTestCallout(res: PolicyTestView): { readonly tone: Tone; readonly text: string } {
  if (!res.ok) {
    return { tone: "danger", text: res.error ?? "策略试跑失败" };
  }
  const parts: string[] = [
    `动作: ${res.action ?? "unknown"}`,
    `规则: ${typeof res.ruleIndex === "number" ? `#${res.ruleIndex}` : "默认"}`,
  ];
  if (res.agent && res.model) {
    const fam =
      res.crossFamily === true ? "跨家族" : res.crossFamily === false ? "同家族" : "家族未定";
    parts.push(`模型: ${res.agent}/${res.model} (${res.effort ?? "high"}, ${fam})`);
  }
  if (res.reason) parts.push(`说明: ${res.reason}`);
  const tone: Tone =
    res.action === "skip"
      ? "neutral"
      : res.action === "human" || res.action === "no_model"
        ? "warning"
        : "success";
  return { tone, text: parts.join(" | ") };
}

function syncDraftFromPolicy(pol: PolicySummaryView): void {
  set(draftEnforceAtom, pol.enforce);
  set(draftReviewerFamilyAtom, normalizeFamilyMode(pol.review?.reviewer_family ?? pol.reviewerFamily));
  set(draftArbitrateAfterAtom, String(pol.review?.arbitrate_after ?? 3));
  set(draftMaxRoundsAtom, String(pol.review?.max_rounds ?? 6));
  set(draftRotateRoundsAtom, String(pol.review?.rotate_after_rounds ?? 3));
  set(draftRotateTokensAtom, String(pol.review?.rotate_after_tokens ?? 400_000));
  set(
    draftOracleAtom,
    pol.oracleCandidates.map((c) => ({
      agent: c.agent,
      model: c.model,
      effort: normalizeEffort(c.effort, "xhigh"),
    })),
  );
  set(
    draftReviewerAtom,
    pol.reviewerCandidates.map((c) => ({
      agent: c.agent,
      model: c.model,
      effort: normalizeEffort(c.effort, "high"),
    })),
  );
  set(draftDirtyAtom, false);
}

function applySnapshot(next: V1PanelSnapshot, fromPush = false): void {
  const curHost = read(selectedHostAtom) || "local";
  const nextHost = next.hostId || "local";
  if (fromPush && nextHost !== curHost) return;
  const prevSnap = read(snapshotAtom);
  const contextChanged =
    !prevSnap || prevSnap.hostId !== nextHost || prevSnap.repoRoot !== next.repoRoot;
  set(snapshotAtom, next);
  if (Array.isArray(next.hosts) && next.hosts.length > 0) {
    set(knownHostsAtom, next.hosts);
  }
  set(selectedRepoAtom, next.repoRoot ?? "");
  set(loadingAtom, false);
  if (contextChanged || !read(draftDirtyAtom)) {
    syncDraftFromPolicy(next.policy);
  }
}

async function loadModels(force = false): Promise<void> {
  const hostId = read(selectedHostAtom) || "local";
  const seq = ++modelsSeq;
  set(modelsStateAtom, { loading: true, error: null });
  try {
    const res = await plugin.request<V1ModelsListResponse>(
      "v1.models.list",
      { hostId, force },
      { timeoutMs: REQUEST_TIMEOUT_MS },
    );
    if (seq !== modelsSeq || (read(selectedHostAtom) || "local") !== hostId) return;
    set(modelsAtom, Array.isArray(res?.models) ? res.models : []);
    set(modelsStateAtom, { loading: false, error: res?.error ?? null });
  } catch (err) {
    if (seq !== modelsSeq || (read(selectedHostAtom) || "local") !== hostId) return;
    set(modelsStateAtom, {
      loading: false,
      error: err instanceof Error ? err.message : "读取模型列表失败",
    });
  }
}

async function refreshSnapshot(repoOverride?: string | null, force = false): Promise<void> {
  const hostId = read(selectedHostAtom) || "local";
  const seq = ++snapshotSeq;
  set(refreshingAtom, true);
  if (!read(snapshotAtom)) set(loadingAtom, true);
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
    if (seq !== snapshotSeq || (read(selectedHostAtom) || "local") !== hostId) return;
    if (snap) applySnapshot(snap, false);
  } catch (err) {
    if (seq !== snapshotSeq || (read(selectedHostAtom) || "local") !== hostId) return;
    set(noticeAtom, {
      tone: "danger",
      text: err instanceof Error ? err.message : "加载 OwlGate 状态失败",
    });
  } finally {
    if (seq === snapshotSeq) {
      set(loadingAtom, false);
      set(refreshingAtom, false);
    }
  }
}

async function switchHost(nextHost: string): Promise<void> {
  const target = nextHost.trim() || "local";
  if (target === (read(selectedHostAtom) || "local") && read(snapshotAtom)?.hostId === target) {
    return;
  }
  set(selectedHostAtom, target);
  set(selectedRepoAtom, "");
  set(snapshotAtom, null);
  set(policyTestAtom, null);
  set(noticeAtom, null);
  set(draftDirtyAtom, false);
  set(openPickerAtom, null);
  set(pickerQueryAtom, "");
  set(modelsAtom, []);
  set(modelsStateAtom, { loading: false, error: null });
  set(loadingAtom, true);
  void loadModels(false);
  await refreshSnapshot(null, false);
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

async function handlePolicyTest(): Promise<void> {
  set(testingPolicyAtom, true);
  set(noticeAtom, null);
  try {
    const hostId = read(selectedHostAtom) || "local";
    const snap = read(snapshotAtom);
    const repoRoot = read(selectedRepoAtom) || snap?.repoRoot || null;
    const res = await plugin.request<PolicyTestView>(
      "v1.policyTest",
      { hostId, ...(repoRoot ? { repoRoot } : {}) },
      { timeoutMs: REQUEST_TIMEOUT_MS },
    );
    set(policyTestAtom, res);
  } catch (err) {
    set(policyTestAtom, {
      ok: false,
      error: err instanceof Error ? err.message : "策略试跑失败",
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
): Promise<boolean> {
  const actionHost = read(selectedHostAtom) || "local";
  set(pendingActionAtom, key);
  set(noticeAtom, null);
  try {
    const res = await plugin.request<V1ActionResult>(
      method,
      { hostId: actionHost, ...payload },
      { timeoutMs: REQUEST_TIMEOUT_MS },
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

function validateConfigDraft():
  | { readonly ok: true; readonly patch: PolicySavePatch }
  | { readonly ok: false; readonly reason: string } {
  const oracle = read(draftOracleAtom);
  const reviewer = read(draftReviewerAtom);
  if (oracle.some((c) => !c.agent.trim() || !c.model.trim())) {
    return { ok: false, reason: "每个 Oracle 候选都需要选择模型" };
  }
  if (reviewer.some((c) => !c.agent.trim() || !c.model.trim())) {
    return { ok: false, reason: "每个 Reviewer 候选都需要选择模型" };
  }
  const arbitrateAfter = parsePositiveInt(read(draftArbitrateAfterAtom));
  const maxRounds = parsePositiveInt(read(draftMaxRoundsAtom));
  const rotateRounds = parsePositiveInt(read(draftRotateRoundsAtom));
  const rotateTokens = parsePositiveInt(read(draftRotateTokensAtom));
  if (arbitrateAfter === null || maxRounds === null || rotateRounds === null || rotateTokens === null) {
    return { ok: false, reason: "轮数和 Token 阈值必须是正整数" };
  }
  if (maxRounds < arbitrateAfter) {
    return { ok: false, reason: "最大审查轮数不能小于触发仲裁轮数" };
  }
  return {
    ok: true,
    patch: {
      enforce: read(draftEnforceAtom),
      roles: {
        oracle: oracle.map((c) => ({ agent: c.agent.trim(), model: c.model.trim(), effort: c.effort })),
        reviewer: reviewer.map((c) => ({ agent: c.agent.trim(), model: c.model.trim(), effort: c.effort })),
      },
      review: {
        reviewer_family: read(draftReviewerFamilyAtom),
        arbitrate_after: arbitrateAfter,
        max_rounds: maxRounds,
        rotate_after_rounds: rotateRounds,
        rotate_after_tokens: rotateTokens,
      },
    },
  };
}

function filterModels(
  catalog: readonly ModelOptionView[],
  agent: string,
  query: string,
): readonly ModelOptionView[] {
  const q = query.trim().toLowerCase();
  if (!q) return catalog.filter((m) => m.agent === agent);
  return catalog.filter((m) => {
    const aLabel = (AGENT_LABELS[m.agent] ?? m.agent).toLowerCase();
    return (
      m.agent.toLowerCase().includes(q) ||
      aLabel.includes(q) ||
      m.model.toLowerCase().includes(q) ||
      m.family.toLowerCase().includes(q) ||
      (m.label ?? "").toLowerCase().includes(q)
    );
  });
}

export function setup(ctx: PanelContext): void {
  const sub = plugin.on("v1.snapshot.updated", (payload) => {
    if (payload && typeof payload === "object") {
      applySnapshot(payload as V1PanelSnapshot, true);
    }
  });
  ctx.subscriptions.push(sub);
  void refreshSnapshot(undefined, false);
  void loadModels(false);
}

export default function Panel() {
  const rawSnap = read(snapshotAtom);
  const hostId = read(selectedHostAtom) || "local";
  const snap = rawSnap && (!rawSnap.hostId || rawSnap.hostId === hostId) ? rawSnap : null;
  const isLoading = read(loadingAtom) && !snap;
  const isRefreshing = read(refreshingAtom);
  const tab = normalizeTab(read(activeTab));
  const notice = read(noticeAtom);
  const pending = read(pendingActionAtom);
  const isBusy = pending !== null;
  const testingPolicy = read(testingPolicyAtom);
  const policyTest = read(policyTestAtom);
  const models = read(modelsAtom);
  const mState = read(modelsStateAtom);
  const repoPath = read(selectedRepoAtom) || snap?.repoRoot || "";

  const hosts = snap?.hosts && snap.hosts.length > 0 ? snap.hosts : read(knownHostsAtom);
  const currentHost = hosts.find((h) => h.hostId === hostId);
  const hostLabel = currentHost?.label ?? (hostId === "local" ? "本地" : hostId.replace(/^env:/, ""));
  const hostOptions = (
    hosts.some((h) => h.hostId === hostId)
      ? hosts
      : [{ hostId, label: hostLabel, kind: "environment" as const, reachable: true, stale: false }, ...hosts]
  ).map((h) => ({
    value: h.hostId,
    label: h.stale ? `${h.hostId === "local" ? "本地" : h.label}（离线）` : h.hostId === "local" ? "本地" : h.label,
  }));

  const repoOptions = (snap?.repos ?? []).map((r) => ({ value: r.path, label: r.name }));
  const hostReady = Boolean(snap && !snap.cliMissing && !currentHost?.stale);

  const headerStatus: { readonly tone: Tone; readonly text: string } = !snap
    ? { tone: "warning", text: "连接中" }
    : snap.cliMissing
      ? { tone: "danger", text: "未装 CLI" }
      : currentHost?.stale
        ? { tone: "warning", text: "离线" }
        : snap.paused
          ? { tone: "warning", text: "已暂停" }
          : snap.presence === "resting"
            ? { tone: "accent", text: "托管中" }
            : { tone: "success", text: "在线" };

  const draftCheck = validateConfigDraft();
  const isDirty = read(draftDirtyAtom);

  const updateCandidates = (role: RoleKey, fn: (prev: readonly CandidateDraft[]) => readonly CandidateDraft[]) => {
    const targetAtom = role === "oracle" ? draftOracleAtom : draftReviewerAtom;
    set(targetAtom, fn(read(targetAtom)));
    set(draftDirtyAtom, true);
  };

  const handleSaveConfig = async () => {
    if (!draftCheck.ok || !repoPath) return;
    const ok = await runHostAction(
      "save-config",
      "v1.config.save",
      { repoRoot: repoPath, patch: draftCheck.patch },
      "配置已保存",
    );
    if (ok) {
      set(draftDirtyAtom, false);
      set(openPickerAtom, null);
    }
  };

  const handleInstallCli = () => {
    const targetTag = snap?.pluginVersion ? `v${snap.pluginVersion}` : undefined;
    void runHostAction(
      "install-cli",
      "v1.installCli",
      { ...(targetTag ? { versionTag: targetTag } : {}), ...(repoPath ? { repoRoot: repoPath } : {}) },
      "CLI 已更新",
    );
  };

  const handleSetPresence = (mode: "online" | "resting") =>
    void runHostAction(
      "presence",
      "v1.presence.set",
      { mode, ...(repoPath ? { repoRoot: repoPath } : {}) },
      mode === "resting" ? "已切为托管模式" : "已切回在线模式",
    );

  const handleSetPaused = (paused: boolean) =>
    void runHostAction(
      "pause",
      "v1.pause.set",
      { paused, ...(repoPath ? { repoRoot: repoPath } : {}) },
      paused ? "已暂停派发" : "已恢复派发",
    );

  const renderCandidateEditor = (role: RoleKey, title: string) => {
    const list = role === "oracle" ? read(draftOracleAtom) : read(draftReviewerAtom);
    const defaultEffort: Effort = role === "oracle" ? "xhigh" : "high";
    const activePicker = read(openPickerAtom);
    const curAgent = read(pickerAgentAtom);
    const curQuery = read(pickerQueryAtom);
    const locked = isBusy || !hostReady || !repoPath;

    const discoveredAgents = Array.from(new Set(models.map((m) => m.agent)));
    const orderedAgents = Array.from(
      new Set([
        ...(discoveredAgents.length > 0 ? discoveredAgents : [...KNOWN_AGENTS]),
        ...list.map((c) => c.agent),
      ]),
    );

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
      const firstModel = models.find((m) => m.agent === nextAgent)?.model ?? "";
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
      <Stack key={role} gap="xs">
        <Row justify="between" align="center" gap="xs">
          <Text size="xs" weight="semibold">
            {title}
          </Text>
          <Text size="xs" muted>
            {list.length > 0 ? `${list.length} 个候选` : "未配置"}
          </Text>
        </Row>

        {list.map((cand, idx) => {
          const isOpen = Boolean(activePicker && activePicker.role === role && activePicker.index === idx);
          const tabAgent = curAgent || cand.agent;
          const filtered = isOpen ? filterModels(models, tabAgent, curQuery) : [];
          const fam = inferFamilyLabel(cand.model, models);
          const modelMeta = models.find((m) => m.agent === cand.agent && m.model === cand.model);
          const allowedEfforts =
            modelMeta?.efforts && modelMeta.efforts.length > 0
              ? EFFORT_OPTIONS.filter(
                  (opt) => modelMeta.efforts!.includes(opt.value) || opt.value === cand.effort,
                )
              : EFFORT_OPTIONS;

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
                          <Stack gap="none">
                            <Text size="xs" weight="medium" truncate>
                              {cand.model ? `${cand.agent}/${cand.model}` : `${cand.agent} · 请选择模型`}
                            </Text>
                            <Text size="xs" muted truncate>
                              {`${cand.effort} · ${fam}`}
                            </Text>
                          </Stack>
                        </Box>
                        <Box minWidth={32}>
                          <Text size="xs" muted truncate>
                            {isOpen ? "收起" : "切换"}
                          </Text>
                        </Box>
                      </Row>
                    </ListItem>
                  </List>
                </Box>
                <Button
                  size="xs"
                  variant="ghost"
                  tooltip="上移优先级"
                  disabled={locked || idx === 0}
                  onPress={() => moveItem(idx, -1)}
                >
                  ↑
                </Button>
                <Button
                  size="xs"
                  variant="ghost"
                  tooltip="下移优先级"
                  disabled={locked || idx === list.length - 1}
                  onPress={() => moveItem(idx, 1)}
                >
                  ↓
                </Button>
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
                <Box {...CARD}>
                  <Row gap="xs" align="center">
                    <Box grow minWidth={0}>
                      <Input
                        type="search"
                        label={`${title} 候选 ${idx + 1} 搜索模型`}
                        labelHidden
                        value={curQuery}
                        placeholder="搜索 Agent、模型或家族…"
                        disabled={locked}
                        onChange={(v: string) => set(pickerQueryAtom, v)}
                      />
                    </Box>
                    <IconButton
                      icon="refresh"
                      label="刷新模型目录"
                      tooltip="重新读取该主机可用模型"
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
                        variant={!curQuery.trim() && tabAgent === ag ? "solid" : "ghost"}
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
                      placeholder="输入模型 ID（如 gpt-6.2-astra）"
                      disabled={locked}
                      onChange={(v: string) =>
                        updateCandidates(role, (prev) =>
                          prev.map((item, j) => (j === idx ? { ...item, agent: tabAgent, model: v } : item)),
                        )
                      }
                    />
                  ) : (
                    <Box maxHeight={180} scroll="y">
                      {filtered.length === 0 ? (
                        <Text size="xs" muted>
                          {mState.loading ? "读取模型中…" : "无匹配模型"}
                        </Text>
                      ) : (
                        <List label={`${title} 候选 ${idx + 1} 可选模型`}>
                          {filtered.map((m) => {
                            const isSelected = m.agent === cand.agent && m.model === cand.model;
                            return (
                              <ListItem
                                key={m.id}
                                current={isSelected}
                                disabled={locked}
                                onPress={() =>
                                  updateCandidates(role, (prev) =>
                                    prev.map((item, j) =>
                                      j === idx
                                        ? {
                                            agent: m.agent,
                                            model: m.model,
                                            effort:
                                              m.efforts && m.efforts.length > 0 && !m.efforts.includes(item.effort)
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
                                    <Stack gap="none">
                                      <Text size="xs" weight={isSelected ? "semibold" : "regular"} truncate>
                                        {`${m.agent}/${m.model}`}
                                      </Text>
                                      <Text size="xs" muted truncate>
                                        {m.label ? `${m.label} · ${m.family}` : `family: ${m.family}`}
                                      </Text>
                                    </Stack>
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

                  <Select
                    label={`${title} 候选 ${idx + 1} 思考强度`}
                    value={cand.effort}
                    options={allowedEfforts}
                    disabled={locked}
                    onChange={(v: string) =>
                      updateCandidates(role, (prev) =>
                        prev.map((item, j) =>
                          j === idx ? { ...item, effort: normalizeEffort(v, defaultEffort) } : item,
                        ),
                      )
                    }
                  />
                </Box>
              ) : null}
            </Stack>
          );
        })}

        <Row>
          <Button size="xs" variant="ghost" icon="add" disabled={locked} onPress={addItem}>
            {`添加 ${role === "oracle" ? "Oracle" : "Reviewer"} 候选`}
          </Button>
        </Row>
      </Stack>
    );
  };

  const renderReviewerTab = () => {
    const rows = snap?.reviewers ?? [];
    if (rows.length === 0) {
      return (
        <EmptyState
          title="暂无 Reviewer 记录"
          description="在 Orca 终端运行 `owlgate review` 启动代码审查。"
        />
      );
    }
    return (
      <List label="Reviewer 记录">
        {rows.map((row) => (
          <ListItem key={row.caseId} onPress={() => void handleJump(row)}>
            <Row justify="between" align="center" gap="xs">
              <Box grow minWidth={0}>
                <Stack gap="none">
                  <Text size="sm" weight="medium" truncate>
                    {`${row.branch} · ${row.verdictLabel}`}
                  </Text>
                  <Text size="xs" muted truncate>
                    {reviewerSubtitle(row)}
                  </Text>
                </Stack>
              </Box>
              <Badge tone={row.running ? "accent" : statusTone(row.status)}>
                {row.running ? "运行中" : row.verdictLabel}
              </Badge>
            </Row>
          </ListItem>
        ))}
      </List>
    );
  };

  const renderOracleTab = () => {
    const rows = snap?.oracles ?? [];
    if (rows.length === 0) {
      return (
        <EmptyState
          title="暂无 Oracle 记录"
          description="运行 `owlgate oracle plan|decide|arbitrate` 发起方案评审、决策或仲裁。"
        />
      );
    }
    return (
      <List label="Oracle 记录">
        {rows.map((row) => (
          <ListItem key={row.caseId} onPress={() => void handleJump(row)}>
            <Row justify="between" align="center" gap="xs">
              <Box grow minWidth={0}>
                <Stack gap="none">
                  <Text size="sm" weight="medium" truncate>
                    {`[${row.kindLabel}] ${row.title}`}
                  </Text>
                  <Text size="xs" muted truncate>
                    {oracleSubtitle(row)}
                  </Text>
                </Stack>
              </Box>
              <Badge tone={row.running ? "accent" : statusTone(row.status)}>
                {row.running ? "运行中" : row.conclusion}
              </Badge>
            </Row>
          </ListItem>
        ))}
      </List>
    );
  };

  const renderPolicyTab = () => {
    const pol = snap?.policy;
    const testCallout = policyTest ? formatPolicyTestCallout(policyTest) : null;
    return (
      <Stack gap="sm">
        <Row justify="between" align="center" gap="xs" wrap>
          <Text size="xs">
            {pol
              ? `模式: ${pol.enforce ? "强制拦截" : "仅提醒"} · 家族策略: ${pol.reviewerFamily}`
              : "策略未加载"}
          </Text>
          <Row gap="xs" align="center">
            <Button
              size="xs"
              variant="ghost"
              onPress={() => set(activeTab, "config")}
            >
              编辑配置
            </Button>
            <Button
              size="xs"
              variant="solid"
              disabled={testingPolicy || !hostReady}
              onPress={() => void handlePolicyTest()}
            >
              {testingPolicy ? "试跑中…" : "用当前改动试跑"}
            </Button>
          </Row>
        </Row>

        {pol?.error ? (
          <Callout tone="danger" title="策略配置错误">
            {pol.error}
          </Callout>
        ) : null}
        {testCallout ? (
          <Callout tone={testCallout.tone} title="试跑结果">
            {testCallout.text}
          </Callout>
        ) : null}

        <Separator />
        <Heading level={3}>Oracle 候选表</Heading>
        {pol && pol.oracleCandidates.length > 0 ? (
          <List label="Oracle 候选表">
            {pol.oracleCandidates.map((c, idx) => (
              <ListItem
                key={`oracle-${idx}`}
                title={`${idx + 1}. ${c.agent}/${c.model}`}
                description={`effort: ${c.effort}`}
              />
            ))}
          </List>
        ) : (
          <Text size="xs" muted>
            暂无 Oracle 候选模型
          </Text>
        )}

        <Heading level={3}>Reviewer 候选表</Heading>
        {pol && pol.reviewerCandidates.length > 0 ? (
          <List label="Reviewer 候选表">
            {pol.reviewerCandidates.map((c, idx) => (
              <ListItem
                key={`reviewer-${idx}`}
                title={`${idx + 1}. ${c.agent}/${c.model}`}
                description={`effort: ${c.effort}`}
              />
            ))}
          </List>
        ) : (
          <Text size="xs" muted>
            暂无 Reviewer 候选模型
          </Text>
        )}

        <Heading level={3}>规则列表</Heading>
        {pol && pol.rules.length > 0 ? (
          <List label="规则列表">
            {pol.rules.map((r) => (
              <ListItem
                key={`rule-${r.index}`}
                title={`#${r.index} ${r.when}`}
                description={`-> ${r.then}`}
              />
            ))}
          </List>
        ) : (
          <Text size="xs" muted>
            暂无规则
          </Text>
        )}
      </Stack>
    );
  };

  const renderConfigTab = () => {
    const locked = isBusy || !hostReady;
    const canSave = Boolean(isDirty && draftCheck.ok && !locked && repoPath);

    return (
      <Stack gap="sm">
        <Box {...CARD}>
          <Text size="xs" weight="semibold">
            工作区与运行状态
          </Text>
          {repoOptions.length > 0 ? (
            <Select
              label="仓库工作区"
              value={repoPath}
              placeholder="选择仓库"
              options={repoOptions}
              disabled={isBusy}
              onChange={(nextRepo: string) => {
                if (nextRepo === read(selectedRepoAtom)) return;
                set(selectedRepoAtom, nextRepo);
                set(policyTestAtom, null);
                set(draftDirtyAtom, false);
                set(openPickerAtom, null);
                void refreshSnapshot(nextRepo, false);
              }}
            />
          ) : (
            <Text size="xs" muted>
              当前主机暂无已打开的仓库工作区
            </Text>
          )}
          <Select
            label="托管模式"
            value={snap?.presence ?? "online"}
            options={PRESENCE_OPTIONS}
            disabled={locked}
            onChange={(v: string) => handleSetPresence(v === "resting" ? "resting" : "online")}
          />
          <Switch
            label="暂停新派发（Reviewer / Oracle）"
            checked={Boolean(snap?.paused)}
            disabled={locked}
            onChange={(checked: boolean) => handleSetPaused(checked)}
          />
        </Box>

        <Box {...CARD}>
          <Row justify="between" align="center" gap="xs">
            <Text size="xs" weight="semibold">
              模型候选表
            </Text>
            <Row gap="xs" align="center">
              <Text size="xs" muted>
                {mState.loading ? "读取中…" : `${models.length} 个可用模型`}
              </Text>
              <IconButton
                icon="refresh"
                label="刷新可用模型"
                tooltip="重新从 Orca 读取当前主机的可用模型"
                size="xs"
                variant="ghost"
                disabled={mState.loading}
                onPress={() => void loadModels(true)}
              />
            </Row>
          </Row>
          {mState.error ? (
            <Callout tone="warning" title="模型目录读取提示">
              {mState.error}
            </Callout>
          ) : null}
          {renderCandidateEditor("oracle", "Oracle 候选模型")}
          <Separator />
          {renderCandidateEditor("reviewer", "Reviewer 候选模型")}
        </Box>

        <Box {...CARD}>
          <Text size="xs" weight="semibold">
            审查策略与循环阈值
          </Text>
          <Switch
            label="强制拦截（enforce，关闭时仅提醒）"
            checked={read(draftEnforceAtom)}
            disabled={locked || !repoPath}
            onChange={(checked: boolean) => {
              set(draftEnforceAtom, checked);
              set(draftDirtyAtom, true);
            }}
          />
          <Select
            label="Reviewer 家族策略"
            value={read(draftReviewerFamilyAtom)}
            options={FAMILY_MODE_OPTIONS}
            disabled={locked || !repoPath}
            onChange={(v: string) => {
              set(draftReviewerFamilyAtom, normalizeFamilyMode(v));
              set(draftDirtyAtom, true);
            }}
          />
          <Row gap="xs">
            <Box grow minWidth={0}>
              <Input
                label="仲裁轮数"
                value={read(draftArbitrateAfterAtom)}
                placeholder="3"
                disabled={locked || !repoPath}
                onChange={(v: string) => {
                  set(draftArbitrateAfterAtom, v);
                  set(draftDirtyAtom, true);
                }}
              />
            </Box>
            <Box grow minWidth={0}>
              <Input
                label="最大轮数"
                value={read(draftMaxRoundsAtom)}
                placeholder="6"
                disabled={locked || !repoPath}
                onChange={(v: string) => {
                  set(draftMaxRoundsAtom, v);
                  set(draftDirtyAtom, true);
                }}
              />
            </Box>
          </Row>
          <Row gap="xs">
            <Box grow minWidth={0}>
              <Input
                label="轮换轮数"
                value={read(draftRotateRoundsAtom)}
                placeholder="3"
                disabled={locked || !repoPath}
                onChange={(v: string) => {
                  set(draftRotateRoundsAtom, v);
                  set(draftDirtyAtom, true);
                }}
              />
            </Box>
            <Box grow minWidth={0}>
              <Input
                label="轮换 Token"
                value={read(draftRotateTokensAtom)}
                placeholder="400000"
                disabled={locked || !repoPath}
                onChange={(v: string) => {
                  set(draftRotateTokensAtom, v);
                  set(draftDirtyAtom, true);
                }}
              />
            </Box>
          </Row>
        </Box>

        {isDirty || pending === "save-config" ? (
          <Box {...CARD} border="accent">
            <Row justify="between" align="center" gap="xs">
              <Badge tone="accent">未保存改动</Badge>
              <Row gap="xs" align="center">
                <Button
                  size="xs"
                  variant="ghost"
                  disabled={isBusy}
                  onPress={() => {
                    if (snap) syncDraftFromPolicy(snap.policy);
                    set(openPickerAtom, null);
                  }}
                >
                  撤销
                </Button>
                <Button
                  size="xs"
                  variant="solid"
                  tone="accent"
                  disabled={!canSave}
                  onPress={() => void handleSaveConfig()}
                >
                  {pending === "save-config" ? "保存中…" : "保存配置"}
                </Button>
              </Row>
            </Row>
            {!draftCheck.ok ? (
              <Text size="xs" tone="warning">
                {draftCheck.reason}
              </Text>
            ) : null}
          </Box>
        ) : null}
      </Stack>
    );
  };

  return (
    <Box direction="column" gap="sm" padding="sm" minHeight="100%">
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
              onChange={(v: string) => void switchHost(v)}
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

      {notice ? (
        <Callout tone={notice.tone}>
          <Row justify="between" align="center" gap="xs">
            <Box grow minWidth={0}>
              <Text size="xs">{notice.text}</Text>
            </Box>
            <Button size="xs" variant="ghost" onPress={() => set(noticeAtom, null)}>
              关闭
            </Button>
          </Row>
        </Callout>
      ) : null}

      {snap?.cliMissing ? (
        <Callout tone="warning" title={`${hostLabel} 尚未安装 owlgate CLI`}>
          <Row justify="between" align="center" gap="xs" wrap>
            <Text size="xs">{snap.hostError ?? "安装后即可在该主机查看记录并保存策略。"}</Text>
            <Button
              size="xs"
              variant="solid"
              icon="download"
              disabled={isBusy}
              onPress={handleInstallCli}
            >
              {pending === "install-cli" ? "安装中…" : "一键安装 CLI"}
            </Button>
          </Row>
        </Callout>
      ) : snap?.hostError ? (
        <Callout tone="warning" title={snap.cliUpdateAvailable ? `${hostLabel} CLI 需要升级` : `主机 ${hostLabel} 连接异常`}>
          <Row justify="between" align="center" gap="xs" wrap>
            <Text size="xs">{snap.hostError}</Text>
            {snap.cliUpdateAvailable ? (
              <Button
                size="xs"
                variant="solid"
                tone="accent"
                icon="upload"
                disabled={isBusy}
                onPress={handleInstallCli}
              >
                {pending === "install-cli" ? "升级中…" : `升级至 v${snap.pluginVersion}`}
              </Button>
            ) : null}
          </Row>
        </Callout>
      ) : null}

      {isLoading ? <Spinner label={`正在连接 ${hostLabel}…`} /> : null}

      <Box direction="column" gap="sm" grow>
        <Tabs
          value={tab}
          label="OwlGate 视图"
          onChange={(next: string) => set(activeTab, normalizeTab(next))}
        >
          <Tab value="reviewer" label="Reviewer">
            {renderReviewerTab()}
          </Tab>
          <Tab value="oracle" label="Oracle">
            {renderOracleTab()}
          </Tab>
          <Tab value="policy" label="策略">
            {renderPolicyTab()}
          </Tab>
          <Tab value="config" label={isDirty ? "配置 •" : "配置"}>
            {renderConfigTab()}
          </Tab>
        </Tabs>
      </Box>

      <Separator />
      <Row justify="between" align="center" gap="xs" wrap>
        <Row gap="xs" align="center">
          <Text size="xs" muted>
            {`插件 v${snap?.pluginVersion ?? "—"}`}
          </Text>
          {snap?.cliMissing ? (
            <Button
              size="xs"
              variant="solid"
              icon="download"
              disabled={isBusy}
              onPress={handleInstallCli}
            >
              {pending === "install-cli" ? "安装中…" : "安装 CLI"}
            </Button>
          ) : snap?.cliVersion ? (
            <Row gap="xs" align="center">
              <Text size="xs" muted>
                {`· CLI v${snap.cliVersion}`}
              </Text>
              {snap.cliUpdateAvailable ? (
                <Button
                  size="xs"
                  variant="solid"
                  tone="accent"
                  icon="upload"
                  disabled={isBusy}
                  onPress={handleInstallCli}
                >
                  {pending === "install-cli" ? "升级中…" : `升级 v${snap.pluginVersion}`}
                </Button>
              ) : null}
            </Row>
          ) : (
            <Text size="xs" muted>
              · CLI —
            </Text>
          )}
        </Row>
        {hostReady ? (
          <Row gap="none" align="center">
            <Button
              size="xs"
              variant={snap?.presence === "resting" ? "solid" : "outline"}
              tone={snap?.presence === "resting" ? "accent" : "neutral"}
              disabled={isBusy}
              onPress={() => handleSetPresence(snap?.presence === "resting" ? "online" : "resting")}
            >
              {snap?.presence === "resting" ? "托管中" : "在线"}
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
      </Row>
    </Box>
  );
}
