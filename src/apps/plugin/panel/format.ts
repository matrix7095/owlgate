import type {
  FindingView,
  ModelOptionView,
  PipelineGroupState,
  PipelineStepView,
  PipelineTotals,
  PolicySummaryView,
  StepVerdict,
  WorktreePipelineView,
} from "../v1-panel-service.js";
import { normalizeWorktreePath } from "../worktree-path.js";

export type PanelTone = "neutral" | "accent" | "success" | "warning" | "danger";

export const PANEL_STATUS_TONE_MAP: Readonly<Record<string, PanelTone>> = {
  running: "neutral",
  block: "neutral",
  revise: "neutral",
  pass: "success",
  approve: "success",
  decided: "success",
  ruled: "success",
  skipped: "warning",
  human: "danger",
  error: "danger",
  tampered: "danger",
  idle: "neutral",
};

export function stepVerdictTone(verdict: StepVerdict | string): PanelTone {
  return Object.hasOwn(PANEL_STATUS_TONE_MAP, verdict) ? PANEL_STATUS_TONE_MAP[verdict]! : "neutral";
}

export function stepVerdictLabel(verdict: StepVerdict, conclusion?: string | null): string {
  switch (verdict) {
    case "running":
      return "进行中";
    case "block":
      return "拦截";
    case "revise":
      return "打回";
    case "pass":
      return "放行";
    case "approve":
      return "批准";
    case "decided": {
      const opt = conclusion?.replace(/^DECIDE\s+/i, "").trim();
      return opt && opt.toUpperCase() !== "DECIDED" && opt.toUpperCase() !== "DECIDE" ? `选 ${opt}` : "已决策";
    }
    case "ruled":
      return "已裁决";
    case "skipped":
      return "跳过";
    case "human":
      return "需人工";
    case "error":
      return "出错";
    case "tampered":
      return "被篡改";
  }
}

export function pipelineStateTone(state: PipelineGroupState): PanelTone {
  if (state === "pass") return "success";
  if (state === "human") return "danger";
  return "neutral";
}

export function pipelineStateLabel(state: PipelineGroupState, latestStep?: PipelineStepView | null): string {
  if (state === "running") return "进行中";
  if (state === "human") {
    if (latestStep?.verdict === "error") return "出错";
    if (latestStep?.verdict === "tampered") return "被篡改";
    return "需人工";
  }
  if (state === "pass") {
    if (latestStep?.verdict === "approve") return "批准";
    if (latestStep?.verdict === "decided") return stepVerdictLabel("decided", latestStep.conclusion);
    if (latestStep?.verdict === "ruled") return "已裁决";
    if (latestStep?.verdict === "skipped") return "跳过";
    return "放行";
  }
  if (state === "blocked") {
    return latestStep?.verdict === "revise" ? "打回" : "拦截";
  }
  return "无记录";
}

export function findingSeverityTone(sev: FindingView["severity"]): PanelTone {
  if (sev === "blocker") return "danger";
  if (sev === "major") return "warning";
  return "neutral";
}

export function findingSeverityLabel(sev: FindingView["severity"]): string {
  if (sev === "blocker") return "高";
  if (sev === "major") return "中";
  return "低";
}

export function findingStatusInfo(f: FindingView): { readonly label: string; readonly tone: PanelTone } | null {
  if (f.status === "resolved") return { label: `R${f.lastRound} 已修`, tone: "success" };
  if (f.status === "overruled") return { label: "已驳回", tone: "success" };
  if (f.status === "upheld") return { label: "维持", tone: "danger" };
  return null;
}

export function formatDurationCompact(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms) || ms <= 0) return "—";
  const sec = Math.max(1, Math.round(ms / 1000));
  if (sec < 60) return `${sec}s`;
  const min = Math.floor(sec / 60);
  if (min < 60) {
    const remSec = sec % 60;
    return `${min}m${String(remSec).padStart(2, "0")}s`;
  }
  const hr = Math.floor(min / 60);
  const remMin = min % 60;
  return `${hr}h${String(remMin).padStart(2, "0")}m`;
}

export function formatTokensCompact(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n) || n <= 0) return "—";
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(Math.round(n));
}

export function shortSha7(sha: string | null | undefined): string {
  const s = (sha ?? "").trim();
  return s ? s.slice(0, 7) : "";
}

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

export function shortBranchLabel(branch: string | null | undefined): string {
  const b = (branch ?? "").trim();
  if (!b || b === "(detached)") return "";
  const idx = b.indexOf("/");
  if (idx <= 0) return b;
  const head = b.slice(0, idx).toLowerCase();
  if (COMMON_BRANCH_PREFIXES.has(head)) return b;
  return b.slice(idx + 1) || b;
}

export function worktreeLeafLabel(path: string | null | undefined): string {
  const norm = normalizeWorktreePath(path);
  if (!norm) return "";
  const parts = norm.split("/").filter(Boolean);
  return parts[parts.length - 1] ?? norm;
}

const AGENT_DISPLAY: Readonly<Record<string, string>> = {
  claude: "Claude",
  codex: "Codex",
  antigravity: "Antigravity",
  opencode: "OpenCode",
  gemini: "Gemini",
  cursor: "Cursor",
};

export function formatAgentName(agent: string | null | undefined): string {
  const k = (agent ?? "").trim().toLowerCase();
  if (!k) return "";
  return AGENT_DISPLAY[k] ?? (k[0]!.toUpperCase() + k.slice(1));
}

export function resolveShortModelName(
  agent: string | null | undefined,
  model: string | null | undefined,
  catalog: readonly ModelOptionView[],
): string {
  const m = (model ?? "").trim();
  if (!m) return "";
  const found = catalog.find(
    (c) => (!agent || c.agent.toLowerCase() === agent.toLowerCase()) && c.model === m,
  );
  if (found?.label) return found.label.replace(/^Claude\s+/i, "").trim();
  return m.replace(/^claude-/i, "").trim();
}

export function formatStepAgentModel(
  step: Pick<PipelineStepView, "agent" | "model">,
  catalog: readonly ModelOptionView[],
): string {
  const ag = formatAgentName(step.agent);
  const md = resolveShortModelName(step.agent, step.model, catalog);
  return [ag, md].filter(Boolean).join(" · ");
}

export function formatStepResultSnippet(step: PipelineStepView): string {
  if (step.verdict === "running") {
    if (step.summary?.trim()) return step.summary.trim();
    if (step.kind === "plan") return "方案评审中";
    if (step.kind === "decide") return "决策中";
    if (step.kind === "arbitrate") return "仲裁中";
    return "审查运行中";
  }
  if (step.summary?.trim()) return step.summary.trim();
  if (step.raised.length > 0 && step.resolved.length > 0) {
    return `修 ${step.resolved.length} · 发现 ${step.raised.length}`;
  }
  if (step.resolved.length > 0) return `修 ${step.resolved.length}`;
  if (step.raised.length > 0) return `发现 ${step.raised.length}`;
  if (step.verdict === "skipped" && step.trigger.reason) return step.trigger.reason;
  return "";
}

export function formatCompactStepPill(step: PipelineStepView): { readonly label: string; readonly tone: PanelTone } {
  const shortKind = step.role === "reviewer" ? `R${Math.max(1, step.round)}` : step.label;
  if (step.verdict === "pass" || step.verdict === "approve") {
    return { label: `${shortKind} ✓`, tone: "success" };
  }
  if (step.verdict === "block") {
    return {
      label: step.raised.length > 0 ? `${shortKind} 拦 ${step.raised.length}` : `${shortKind} 拦截`,
      tone: "neutral",
    };
  }
  const vLabel = stepVerdictLabel(step.verdict, step.conclusion);
  return {
    label: `${shortKind} ${vLabel}`,
    tone: stepVerdictTone(step.verdict),
  };
}

export function formatWorktreeBriefSummary(p: WorktreePipelineView): string {
  if (p.steps.length === 0) return "无记录";
  const latest = p.steps[0]!;
  if (p.state === "running") return `${latest.label} · 进行中`;
  if (p.state === "human") return `${pipelineStateLabel(p.state, latest)} · ${latest.label}`;
  if (p.state === "pass") {
    if (p.totals.findings > 0 && p.totals.open === 0) {
      return `放行 · ${p.totals.findings} 问题全修`;
    }
    return `${latest.label} · ${pipelineStateLabel(p.state, latest)}`;
  }
  if (p.totals.open > 0) {
    return `${latest.label} · ${pipelineStateLabel(p.state, latest)} · ${p.totals.open} 待修`;
  }
  return `${latest.label} · ${pipelineStateLabel(p.state, latest)}`;
}

export function formatPolicyDigest(policy: PolicySummaryView | null | undefined, catalog: readonly ModelOptionView[]): string {
  if (!policy) return "使用默认策略";
  const rev = policy.reviewerCandidates[0];
  const ora = policy.oracleCandidates[0];
  const revName = rev ? resolveShortModelName(rev.agent, rev.model, catalog) || rev.model : "自动";
  const oraName = ora ? resolveShortModelName(ora.agent, ora.model, catalog) || ora.model : "自动";
  const gateText = policy.enforce ? "禁止未过审推送" : "仅提示未审查";
  return `Reviewer ${revName} · Oracle ${oraName} · ${gateText}`;
}

export function localMidnightMs(nowMs = Date.now()): number {
  const d = new Date(nowMs);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

export function computeTodayTotals(
  pipelines: readonly WorktreePipelineView[],
  nowMs = Date.now(),
): PipelineTotals {
  const startMs = localMidnightMs(nowMs);
  let durationMs = 0;
  let hasDuration = false;
  let tokens = 0;
  let hasTokens = false;
  let findings = 0;
  let resolved = 0;
  let open = 0;

  for (const p of pipelines) {
    const updMs = Date.parse(p.updatedAt);
    if (!Number.isFinite(updMs) || updMs < startMs) continue;
    if (p.totals.durationMs !== null && p.totals.durationMs > 0) {
      durationMs += p.totals.durationMs;
      hasDuration = true;
    }
    if (p.totals.tokens !== null && p.totals.tokens > 0) {
      tokens += p.totals.tokens;
      hasTokens = true;
    }
    findings += p.totals.findings;
    resolved += p.totals.resolved;
    open += p.totals.open;
  }

  return {
    durationMs: hasDuration ? durationMs : null,
    tokens: hasTokens ? tokens : null,
    findings,
    resolved,
    open,
  };
}

export function formatTotalsInline(totals: PipelineTotals): string {
  const parts: string[] = [];
  if (totals.durationMs !== null) parts.push(formatDurationCompact(totals.durationMs));
  if (totals.tokens !== null) parts.push(`${formatTokensCompact(totals.tokens)} tok`);
  if (totals.findings > 0) {
    parts.push(
      totals.open === 0 && totals.resolved >= totals.findings
        ? `${totals.findings} 问题全修`
        : `${totals.findings} 问题 · 修 ${totals.resolved}`,
    );
  }
  return parts.join(" · ") || "—";
}
