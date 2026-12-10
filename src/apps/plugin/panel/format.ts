import { resolveBlockerCounts } from "../../shared/pipeline-view.js";
import type {
  FindingView, ModelOptionView, PipelineGroupState, PipelineStepView, PipelineTotals, StepVerdict, WorktreePipelineView,
} from "../v1-panel-service.js";
import { normalizeWorktreePath } from "../worktree-path.js";

export type PanelTone = "neutral" | "accent" | "success" | "warning" | "danger";

export const PANEL_STATUS_TONE_MAP: Readonly<Record<string, PanelTone>> = {
  running: "neutral", block: "neutral", revise: "neutral", idle: "neutral",
  pass: "success", approve: "success", decided: "success", ruled: "success",
  skipped: "warning", human: "danger", error: "danger", tampered: "danger",
};

const STEP_VERDICT_LABELS: Readonly<Record<StepVerdict, string>> = {
  running: "进行中", block: "拦截", revise: "打回", pass: "放行", approve: "批准",
  decided: "已决策", ruled: "已裁决", skipped: "跳过", human: "需人工", error: "出错", tampered: "被篡改",
};
const RUNNING_KIND_LABELS: Readonly<Record<string, string>> = { plan: "方案评审中", decide: "决策中", arbitrate: "仲裁中" };
const COMMON_BRANCH_PREFIXES = new Set([
  "feat", "fix", "chore", "docs", "refactor", "test", "perf", "ci", "build", "release", "hotfix", "bugfix", "style",
]);
const AGENT_DISPLAY: Readonly<Record<string, string>> = {
  claude: "Claude", codex: "Codex", antigravity: "Antigravity", opencode: "OpenCode", gemini: "Gemini", cursor: "Cursor",
};
const SEVERITY_TONE: Readonly<Record<FindingView["severity"], PanelTone>> = { blocker: "danger", major: "warning", minor: "neutral" };
const SEVERITY_LABEL: Readonly<Record<FindingView["severity"], string>> = { blocker: "高", major: "中", minor: "低" };

export const stepVerdictTone = (verdict: StepVerdict | string): PanelTone =>
  Object.hasOwn(PANEL_STATUS_TONE_MAP, verdict) ? PANEL_STATUS_TONE_MAP[verdict]! : "neutral";

export function stepVerdictLabel(verdict: StepVerdict, conclusion?: string | null): string {
  if (verdict !== "decided") return STEP_VERDICT_LABELS[verdict];
  const opt = conclusion?.replace(/^DECIDE\s+/i, "").trim();
  return opt && opt.toUpperCase() !== "DECIDED" && opt.toUpperCase() !== "DECIDE" ? `选 ${opt}` : "已决策";
}

export const pipelineStateTone = (state: PipelineGroupState): PanelTone =>
  state === "pass" ? "success" : state === "human" ? "danger" : "neutral";

export function pipelineStateLabel(state: PipelineGroupState, latestStep?: PipelineStepView | null): string {
  const v = latestStep?.verdict;
  if (state === "running") return "进行中";
  if (state === "human") return v === "error" || v === "tampered" ? STEP_VERDICT_LABELS[v] : "需人工";
  if (state === "pass") return v === "approve" || v === "decided" || v === "ruled" || v === "skipped" ? stepVerdictLabel(v, latestStep?.conclusion) : "放行";
  if (state === "blocked") return v === "revise" ? "打回" : "拦截";
  return "无记录";
}

export const findingSeverityTone = (sev: FindingView["severity"]): PanelTone => SEVERITY_TONE[sev] ?? "neutral";
export const findingSeverityLabel = (sev: FindingView["severity"]): string => SEVERITY_LABEL[sev] ?? "低";
export const findingStatusInfo = (
  f: FindingView,
  opts?: { readonly advisoryStep?: boolean; readonly approvedPlanStep?: boolean },
): { readonly label: string; readonly tone: PanelTone } | null =>
  f.status === "resolved" ? { label: `R${f.lastRound} 已修`, tone: "success" }
    : f.status === "overruled" ? { label: "已驳回", tone: "success" }
      : f.status === "upheld" ? { label: "维持", tone: "danger" }
        : (opts?.approvedPlanStep || (opts?.advisoryStep && f.severity !== "blocker")) ? { label: "参考", tone: "neutral" }
          : null;

export function formatDurationCompact(ms: number | null | undefined): string {
  if (ms == null || !Number.isFinite(ms) || ms <= 0) return "—";
  const sec = Math.max(1, Math.round(ms / 1000));
  if (sec < 60) return `${sec}s`;
  const min = Math.floor(sec / 60);
  return min < 60 ? `${min}m${String(sec % 60).padStart(2, "0")}s` : `${Math.floor(min / 60)}h${String(min % 60).padStart(2, "0")}m`;
}

export const formatTokensCompact = (n: number | null | undefined): string =>
  n == null || !Number.isFinite(n) || n <= 0 ? "—"
    : n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M`
      : n >= 1_000 ? `${(n / 1_000).toFixed(1)}K` : String(Math.round(n));

export const shortSha7 = (sha: string | null | undefined): string => (sha ?? "").trim().slice(0, 7);

export function shortBranchLabel(branch: string | null | undefined): string {
  const b = (branch ?? "").trim();
  if (!b || b === "(detached)") return "";
  const idx = b.indexOf("/");
  return idx <= 0 || COMMON_BRANCH_PREFIXES.has(b.slice(0, idx).toLowerCase()) ? b : (b.slice(idx + 1) || b);
}

export function worktreeLeafLabel(path: string | null | undefined): string {
  const norm = normalizeWorktreePath(path);
  return norm ? (norm.split("/").filter(Boolean).pop() ?? norm) : "";
}

export function formatAgentName(agent: string | null | undefined): string {
  const k = (agent ?? "").trim().toLowerCase();
  return !k ? "" : (AGENT_DISPLAY[k] ?? k[0]!.toUpperCase() + k.slice(1));
}

export function resolveShortModelName(agent: string | null | undefined, model: string | null | undefined, catalog: readonly ModelOptionView[]): string {
  const m = (model ?? "").trim();
  if (!m) return "";
  const found = catalog.find((c) => (!agent || c.agent.toLowerCase() === agent.toLowerCase()) && c.model === m);
  return found?.label ? found.label.replace(/^Claude\s+/i, "").trim() : m.replace(/^claude-/i, "").trim();
}

export const formatStepAgentModel = (step: Pick<PipelineStepView, "agent" | "model">, catalog: readonly ModelOptionView[]): string =>
  [formatAgentName(step.agent), resolveShortModelName(step.agent, step.model, catalog)].filter(Boolean).join(" · ");

export function formatStepResultSnippet(step: PipelineStepView): string {
  const sum = step.summary?.trim();
  if (sum) return sum;
  if (step.verdict === "running") return RUNNING_KIND_LABELS[step.kind] ?? "审查运行中";
  if (step.raised.length > 0 && step.resolved.length > 0) return `修 ${step.resolved.length} · 发现 ${step.raised.length}`;
  if (step.resolved.length > 0) return `修 ${step.resolved.length}`;
  if (step.raised.length > 0) return step.verdict === "approve" || step.verdict === "pass" ? `${step.raised.length} 条建议` : `发现 ${step.raised.length}`;
  return step.verdict === "skipped" && step.trigger.reason ? step.trigger.reason : "";
}

export function formatCompactStepPill(step: PipelineStepView): { readonly label: string; readonly tone: PanelTone } {
  const shortKind = step.role === "reviewer" ? `R${Math.max(1, step.round)}` : step.label;
  if (step.verdict === "pass" || step.verdict === "approve") return { label: `${shortKind} ✓`, tone: "success" };
  if (step.verdict === "block") return { label: step.raised.length > 0 ? `${shortKind} 拦 ${step.raised.length}` : `${shortKind} 拦截`, tone: "neutral" };
  return { label: `${shortKind} ${stepVerdictLabel(step.verdict, step.conclusion)}`, tone: stepVerdictTone(step.verdict) };
}

export function formatWorktreeBriefSummary(p: WorktreePipelineView): string {
  if (p.steps.length === 0) return "无记录";
  const latest = p.steps[0]!, stateLbl = pipelineStateLabel(p.state, latest);
  if (p.state === "running") return `${latest.label} · 进行中`;
  if (p.state === "human") return `${stateLbl} · ${latest.label}`;
  const bc = resolveBlockerCounts(p.totals, p.findings, p.steps);
  if (p.state === "pass" && bc.blockers > 0 && bc.open === 0) return `放行 · ${bc.blockers} 阻断全修`;
  return p.state !== "pass" && bc.open > 0 ? `${latest.label} · ${stateLbl} · ${bc.open} 待修` : `${latest.label} · ${stateLbl}`;
}

export const localMidnightMs = (nowMs = Date.now()): number => {
  const d = new Date(nowMs);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
};

export function computeTodayTotals(pipelines: readonly WorktreePipelineView[], nowMs = Date.now()): PipelineTotals {
  const startMs = localMidnightMs(nowMs);
  let durationMs = 0, tokens = 0, findings = 0, resolved = 0, open = 0;
  let blockers = 0, blockersResolved = 0, blockersOpen = 0, advisories = 0;
  let hasDuration = false, hasTokens = false;
  for (const p of pipelines) {
    const updMs = Date.parse(p.updatedAt);
    if (!Number.isFinite(updMs) || updMs < startMs) continue;
    if (p.totals.durationMs != null && p.totals.durationMs > 0) { durationMs += p.totals.durationMs; hasDuration = true; }
    if (p.totals.tokens != null && p.totals.tokens > 0) { tokens += p.totals.tokens; hasTokens = true; }
    findings += p.totals.findings; resolved += p.totals.resolved; open += p.totals.open;
    const bc = resolveBlockerCounts(p.totals, p.findings, p.steps);
    blockers += bc.blockers; blockersResolved += bc.resolved; blockersOpen += bc.open; advisories += bc.advisories;
  }
  return {
    durationMs: hasDuration ? durationMs : null, tokens: hasTokens ? tokens : null,
    findings, resolved, open, blockers, blockersResolved, blockersOpen, advisories,
  };
}

export function formatTotalsInline(totals: PipelineTotals, findings?: readonly FindingView[], steps?: readonly PipelineStepView[]): string {
  const parts: string[] = [];
  if (totals.durationMs !== null) parts.push(formatDurationCompact(totals.durationMs));
  if (totals.tokens !== null) parts.push(`${formatTokensCompact(totals.tokens)} tok`);
  const bc = resolveBlockerCounts(totals, findings, steps);
  if (bc.open > 0) parts.push(bc.resolved > 0 ? `剩 ${bc.open} 阻断 · 修 ${bc.resolved}` : `剩 ${bc.open} 阻断`);
  else if (bc.blockers > 0) parts.push(`${bc.blockers} 阻断全修`);
  else if (bc.advisories > 0) parts.push(`无阻断 · ${bc.advisories} 建议`);
  return parts.join(" · ") || "—";
}
