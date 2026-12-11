import { resolveBlockerCounts } from "../../shared/pipeline-view.js";
import { DEFAULT_LOCALE, m, type SupportedLocale } from "../i18n/index.js";
import type {
  FindingView, GuidanceAgentStatus, ModelOptionView, PipelineGroupState, PipelineStepView, PipelineTotals, StepVerdict, WorktreePipelineView,
} from "../v1-panel-service.js";
import { normalizeWorktreePath } from "../worktree-path.js";

export type PanelTone = "neutral" | "accent" | "success" | "warning" | "danger";

export const PANEL_STATUS_TONE_MAP: Readonly<Record<string, PanelTone>> = {
  running: "neutral", block: "neutral", revise: "neutral", idle: "neutral",
  pass: "success", approve: "success", decided: "success", ruled: "success",
  skipped: "warning", human: "danger", error: "danger", tampered: "danger",
};

const COMMON_BRANCH_PREFIXES = new Set([
  "feat", "fix", "chore", "docs", "refactor", "test", "perf", "ci", "build", "release", "hotfix", "bugfix", "style",
]);
const AGENT_DISPLAY: Readonly<Record<string, string>> = {
  claude: "Claude", codex: "Codex", antigravity: "Antigravity", opencode: "OpenCode", pi: "Pi", gemini: "Gemini", cursor: "Cursor",
};
const SEVERITY_TONE: Readonly<Record<FindingView["severity"], PanelTone>> = { blocker: "danger", major: "warning", minor: "neutral" };

function stepVerdictText(verdict: StepVerdict, locale: SupportedLocale): string {
  const o = { locale };
  switch (verdict) {
    case "running": return m.status_running({}, o);
    case "block": return m.status_block({}, o);
    case "revise": return m.status_revise({}, o);
    case "pass": return m.status_pass({}, o);
    case "approve": return m.status_approve({}, o);
    case "decided": return m.status_decided({}, o);
    case "ruled": return m.status_ruled({}, o);
    case "skipped": return m.status_skipped({}, o);
    case "human": return m.status_human({}, o);
    case "error": return m.status_error({}, o);
    case "tampered": return m.status_tampered({}, o);
  }
}

export function formatStepLabel(
  step: Pick<PipelineStepView, "role" | "kind" | "round">,
  locale: SupportedLocale = DEFAULT_LOCALE,
): string {
  const o = { locale };
  if (step.role === "reviewer") return m.step_review({ round: Math.max(1, step.round) }, o);
  if (step.kind === "decide") return m.step_decide({}, o);
  if (step.kind === "arbitrate") return m.step_arbitrate({}, o);
  return m.step_plan({}, o);
}

export function formatGuidanceAgentReason(
  ag: Pick<GuidanceAgentStatus, "state" | "configPaths" | "reason" | "reasonCode" | "reasonParams">,
  locale: SupportedLocale = DEFAULT_LOCALE,
): string {
  const code = ag.reasonCode;
  if (!code) return ag.reason;
  const o = { locale };
  switch (code) {
    case "unsupported": return m.guidance_reason_unsupported({}, o);
    case "not_installed": return m.guidance_reason_not_installed({}, o);
    case "partial": {
      const total = typeof ag.reasonParams?.["total"] === "number" ? ag.reasonParams["total"] : ag.configPaths.length;
      const installed = typeof ag.reasonParams?.["installed"] === "number"
        ? ag.reasonParams["installed"]
        : ag.configPaths.filter((p) => p.installed).length;
      return total > 0 ? m.guidance_reason_partial({ installed, total }, o) : ag.reason;
    }
    case "disabled_by_user": return m.guidance_reason_disabled({}, o);
    case "needs_trust": return m.guidance_reason_needs_trust({}, o);
    case "paused_by_switch": return m.guidance_reason_paused({}, o);
    case "active": return m.guidance_reason_active({}, o);
    default: return ag.reason;
  }
}

export function formatGuidanceAgentActionHint(
  ag: Pick<GuidanceAgentStatus, "state" | "id" | "actionHint" | "actionHintCode" | "actionHintParams">,
  locale: SupportedLocale = DEFAULT_LOCALE,
): string | null {
  if (!ag.actionHint) return null;
  const code = ag.actionHintCode;
  if (!code) return ag.actionHint;
  const o = { locale };
  const targetId = typeof ag.actionHintParams?.["id"] === "string" && ag.actionHintParams["id"]
    ? ag.actionHintParams["id"]
    : ag.id;
  switch (code) {
    case "install": return m.guidance_action_hint_install({ id: targetId }, o);
    case "partial": return m.guidance_action_hint_partial({ id: targetId }, o);
    case "disabled_by_user": return m.guidance_action_hint_disabled({}, o);
    case "needs_trust": return m.guidance_action_hint_needs_trust({}, o);
    case "paused_by_switch": return m.guidance_action_hint_paused({}, o);
    default: return ag.actionHint;
  }
}

export function formatDelegationReason(
  d: {
    readonly reason?: string | null;
    readonly reasonCode?: string | null;
    readonly reasonParams?: Readonly<Record<string, string | number>> | null;
  },
  locale: SupportedLocale = DEFAULT_LOCALE,
): string {
  const fallback = d.reason ?? "";
  const code = d.reasonCode;
  if (!code) return fallback;
  const p = d.reasonParams ?? {};
  const o = { locale };
  const str = (k: string): string => (p[k] !== undefined && p[k] !== null ? String(p[k]) : "");
  switch (code) {
    case "paused": return m.delegation_reason_paused({}, o);
    case "disabled_in_repo": return m.delegation_reason_disabled_in_repo({}, o);
    case "lease_active": {
      const leaseId = str("leaseId"), remaining = str("remaining"), max = str("max");
      return leaseId && remaining && max ? m.delegation_reason_lease_active({ leaseId, remaining, max }, o) : fallback;
    }
    case "lease_budget_exhausted": {
      const leaseId = str("leaseId"), used = str("used"), max = str("max");
      return leaseId && used && max ? m.delegation_reason_lease_budget_exhausted({ leaseId, used, max }, o) : fallback;
    }
    case "script_resting": {
      const detail = str("detail");
      return detail ? m.delegation_reason_script_resting_detail({ detail }, o) : m.delegation_reason_script_resting({}, o);
    }
    case "script_online": {
      const detail = str("detail");
      return detail ? m.delegation_reason_script_online_detail({ detail }, o) : m.delegation_reason_script_online({}, o);
    }
    case "quiet_window": {
      const start = str("start"), end = str("end"), timezone = str("timezone");
      return start && end && timezone ? m.delegation_reason_quiet_window({ start, end, timezone }, o) : fallback;
    }
    case "online_default": return m.delegation_reason_online_default({}, o);
    case "pep_blocked": return m.delegation_reason_pep_blocked({}, o);
    case "pep_invalid_path": {
      const detail = str("detail");
      return detail ? m.delegation_reason_pep_invalid_path({ detail }, o) : fallback;
    }
    case "pep_l2_risk": {
      const rules = str("rules");
      return rules ? m.delegation_reason_pep_l2_risk({ rules }, o) : fallback;
    }
    case "pep_outside_allowed_paths": {
      const paths = str("paths");
      return paths ? m.delegation_reason_pep_outside_allowed_paths({ paths }, o) : fallback;
    }
    default: return fallback;
  }
}

export const stepVerdictTone = (verdict: StepVerdict | string): PanelTone =>
  Object.hasOwn(PANEL_STATUS_TONE_MAP, verdict) ? PANEL_STATUS_TONE_MAP[verdict]! : "neutral";

export function stepVerdictLabel(verdict: StepVerdict, conclusion?: string | null, locale: SupportedLocale = DEFAULT_LOCALE): string {
  if (verdict !== "decided") return stepVerdictText(verdict, locale);
  const opt = conclusion?.replace(/^DECIDE\s+/i, "").trim();
  return opt && opt.toUpperCase() !== "DECIDED" && opt.toUpperCase() !== "DECIDE"
    ? m.status_decided_opt({ option: opt }, { locale })
    : m.status_decided({}, { locale });
}

export const pipelineStateTone = (state: PipelineGroupState): PanelTone =>
  state === "pass" ? "success" : state === "human" ? "danger" : "neutral";

export function pipelineStateLabel(
  state: PipelineGroupState,
  latestStep?: PipelineStepView | null,
  locale: SupportedLocale = DEFAULT_LOCALE,
): string {
  const o = { locale };
  const v = latestStep?.verdict;
  if (state === "running") return m.status_running({}, o);
  if (state === "human") return v === "error" || v === "tampered" ? stepVerdictText(v, locale) : m.status_human({}, o);
  if (state === "pass") return v === "approve" || v === "decided" || v === "ruled" || v === "skipped" ? stepVerdictLabel(v, latestStep?.conclusion, locale) : m.status_pass({}, o);
  if (state === "blocked") return v === "revise" ? m.status_revise({}, o) : m.status_block({}, o);
  return m.status_idle({}, o);
}

export const findingSeverityTone = (sev: FindingView["severity"]): PanelTone => SEVERITY_TONE[sev] ?? "neutral";
export const findingSeverityLabel = (sev: FindingView["severity"], locale: SupportedLocale = DEFAULT_LOCALE): string => {
  const o = { locale };
  if (sev === "blocker") return m.timeline_sev_blocker({}, o);
  if (sev === "major") return m.timeline_sev_major({}, o);
  return m.timeline_sev_minor({}, o);
};
export const findingStatusInfo = (
  f: FindingView,
  opts?: { readonly advisoryStep?: boolean; readonly approvedPlanStep?: boolean; readonly locale?: SupportedLocale },
): { readonly label: string; readonly tone: PanelTone } | null => {
  const o = { locale: opts?.locale ?? DEFAULT_LOCALE };
  return f.status === "resolved" ? { label: m.timeline_finding_resolved_round({ round: f.lastRound }, o), tone: "success" }
    : f.status === "overruled" ? { label: m.timeline_finding_overruled({}, o), tone: "success" }
      : f.status === "upheld" ? { label: m.timeline_finding_upheld({}, o), tone: "danger" }
        : (opts?.approvedPlanStep || (opts?.advisoryStep && f.severity !== "blocker")) ? { label: m.timeline_finding_advisory({}, o), tone: "neutral" }
          : null;
};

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

export function formatStepResultSnippet(step: PipelineStepView, locale: SupportedLocale = DEFAULT_LOCALE): string {
  const o = { locale };
  const sum = step.summary?.trim();
  if (sum) return sum;
  if (step.verdict === "running") {
    if (step.kind === "plan") return m.step_running_plan({}, o);
    if (step.kind === "decide") return m.step_running_decide({}, o);
    if (step.kind === "arbitrate") return m.step_running_arbitrate({}, o);
    return m.step_running_review({}, o);
  }
  if (step.raised.length > 0 && step.resolved.length > 0) return m.timeline_snippet_fixed_found({ resolved: step.resolved.length, raised: step.raised.length }, o);
  if (step.resolved.length > 0) return m.timeline_snippet_fixed({ count: step.resolved.length }, o);
  if (step.raised.length > 0) return step.verdict === "approve" || step.verdict === "pass"
    ? m.timeline_advisories_count({ count: step.raised.length }, o)
    : m.timeline_snippet_found({ count: step.raised.length }, o);
  return step.verdict === "skipped" && step.trigger.reason ? step.trigger.reason : "";
}

export function formatCompactStepPill(step: PipelineStepView, locale: SupportedLocale = DEFAULT_LOCALE): { readonly label: string; readonly tone: PanelTone } {
  const o = { locale };
  const shortKind = step.role === "reviewer" ? `R${Math.max(1, step.round)}` : formatStepLabel(step, locale);
  if (step.verdict === "pass" || step.verdict === "approve") return { label: `${shortKind} ✓`, tone: "success" };
  if (step.verdict === "block") {
    return {
      label: step.raised.length > 0 ? m.timeline_pill_block_count({ short: shortKind, count: step.raised.length }, o) : m.timeline_pill_block({ short: shortKind }, o),
      tone: "neutral",
    };
  }
  return { label: `${shortKind} ${stepVerdictLabel(step.verdict, step.conclusion, locale)}`, tone: stepVerdictTone(step.verdict) };
}

export function formatWorktreeBriefSummary(p: WorktreePipelineView, locale: SupportedLocale = DEFAULT_LOCALE): string {
  const o = { locale };
  if (p.steps.length === 0) return m.status_idle({}, o);
  const latest = p.steps[0]!, stepLbl = formatStepLabel(latest, locale), stateLbl = pipelineStateLabel(p.state, latest, locale);
  if (p.state === "running") return m.timeline_brief_running({ step: stepLbl }, o);
  if (p.state === "human") return `${stateLbl} · ${stepLbl}`;
  const bc = resolveBlockerCounts(p.totals, p.findings, p.steps);
  if (p.state === "pass" && bc.blockers > 0 && bc.open === 0) return m.timeline_brief_pass_fixed({ count: bc.blockers }, o);
  return p.state !== "pass" && bc.open > 0
    ? m.timeline_brief_open({ step: stepLbl, state: stateLbl, open: bc.open }, o)
    : m.timeline_brief_state({ step: stepLbl, state: stateLbl }, o);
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

export function formatTotalsInline(
  totals: PipelineTotals,
  findings?: readonly FindingView[],
  steps?: readonly PipelineStepView[],
  locale: SupportedLocale = DEFAULT_LOCALE,
): string {
  const o = { locale };
  const parts: string[] = [];
  if (totals.durationMs !== null) parts.push(formatDurationCompact(totals.durationMs));
  if (totals.tokens !== null) parts.push(`${formatTokensCompact(totals.tokens)} tok`);
  const bc = resolveBlockerCounts(totals, findings, steps);
  if (bc.open > 0) parts.push(bc.resolved > 0 ? m.timeline_inline_open_fixed({ open: bc.open, resolved: bc.resolved }, o) : m.timeline_inline_open({ open: bc.open }, o));
  else if (bc.blockers > 0) parts.push(m.timeline_inline_all_fixed({ count: bc.blockers }, o));
  else if (bc.advisories > 0) parts.push(m.timeline_inline_advisories({ count: bc.advisories }, o));
  return parts.join(" · ") || "—";
}
