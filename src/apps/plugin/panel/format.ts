import { formatRiskMatchesCompact } from "../../../kernel/risk.js";
import { resolveBlockerCounts, resolvePipelineAttentionVerdict } from "../../shared/pipeline-view.js";
import { DEFAULT_LOCALE, m, type SupportedLocale } from "../i18n/index.js";
import { AGENT_LABELS } from "../policy-utils.js";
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

const VERDICT_MSG: Readonly<Record<StepVerdict, (p: Record<string, never>, o: { locale: SupportedLocale }) => string>> = {
  running: m.status_running, block: m.status_block, revise: m.status_revise, pass: m.status_pass,
  approve: m.status_approve, decided: m.status_decided, ruled: m.status_ruled, skipped: m.status_skipped,
  human: m.status_human, error: m.status_error, tampered: m.status_tampered,
};
const stepVerdictText = (verdict: StepVerdict, locale: SupportedLocale): string => VERDICT_MSG[verdict]({}, { locale });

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

const GUIDANCE_REASON_SIMPLE: Readonly<Record<string, (p: Record<string, never>, o: { locale: SupportedLocale }) => string>> = {
  unsupported: m.guidance_reason_unsupported,
  not_installed: m.guidance_reason_not_installed,
  disabled_by_user: m.guidance_reason_disabled,
  needs_trust: m.guidance_reason_needs_trust,
  paused_by_switch: m.guidance_reason_paused,
  active: m.guidance_reason_active,
};

export function formatGuidanceAgentReason(
  ag: Pick<GuidanceAgentStatus, "state" | "configPaths" | "reason" | "reasonCode" | "reasonParams">,
  locale: SupportedLocale = DEFAULT_LOCALE,
): string {
  const code = ag.reasonCode;
  if (!code) return ag.reason;
  const o = { locale };
  if (code === "partial") {
    const total = typeof ag.reasonParams?.["total"] === "number" ? ag.reasonParams["total"] : ag.configPaths.length;
    const installed = typeof ag.reasonParams?.["installed"] === "number"
      ? ag.reasonParams["installed"]
      : ag.configPaths.filter((p) => p.installed).length;
    return total > 0 ? m.guidance_reason_partial({ installed, total }, o) : ag.reason;
  }
  return GUIDANCE_REASON_SIMPLE[code]?.({}, o) ?? ag.reason;
}

const GUIDANCE_HINT_SIMPLE: Readonly<Record<string, (p: Record<string, never>, o: { locale: SupportedLocale }) => string>> = {
  disabled_by_user: m.guidance_action_hint_disabled,
  needs_trust: m.guidance_action_hint_needs_trust,
  paused_by_switch: m.guidance_action_hint_paused,
};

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
  if (code === "install") return m.guidance_action_hint_install({ id: targetId }, o);
  if (code === "partial") return m.guidance_action_hint_partial({ id: targetId }, o);
  return GUIDANCE_HINT_SIMPLE[code]?.({}, o) ?? ag.actionHint;
}

const DELEGATION_REASON_SIMPLE: Readonly<Record<string, (p: Record<string, never>, o: { locale: SupportedLocale }) => string>> = {
  paused: m.delegation_reason_paused,
  disabled_in_repo: m.delegation_reason_disabled_in_repo,
  online_default: m.delegation_reason_online_default,
  pep_blocked: m.delegation_reason_pep_blocked,
};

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
  const simple = DELEGATION_REASON_SIMPLE[code];
  if (simple) return simple({}, o);
  if (code === "lease_active") {
    const [leaseId, remaining, max] = [str("leaseId"), str("remaining"), str("max")];
    return leaseId && remaining && max ? m.delegation_reason_lease_active({ leaseId, remaining, max }, o) : fallback;
  }
  if (code === "lease_budget_exhausted") {
    const [leaseId, used, max] = [str("leaseId"), str("used"), str("max")];
    return leaseId && used && max ? m.delegation_reason_lease_budget_exhausted({ leaseId, used, max }, o) : fallback;
  }
  if (code === "script_resting") {
    const detail = str("detail");
    return detail ? m.delegation_reason_script_resting_detail({ detail }, o) : m.delegation_reason_script_resting({}, o);
  }
  if (code === "script_online") {
    const detail = str("detail");
    return detail ? m.delegation_reason_script_online_detail({ detail }, o) : m.delegation_reason_script_online({}, o);
  }
  if (code === "quiet_window") {
    const [start, end, timezone] = [str("start"), str("end"), str("timezone")];
    return start && end && timezone ? m.delegation_reason_quiet_window({ start, end, timezone }, o) : fallback;
  }
  if (code === "online_override") {
    const expiresAt = str("expiresAt");
    return expiresAt ? m.delegation_reason_online_override({ expiresAt }, o) : fallback;
  }
  if (code === "pep_invalid_path") return str("detail") ? m.delegation_reason_pep_invalid_path({ detail: str("detail") }, o) : fallback;
  if (code === "pep_l2_risk") return str("rules") ? m.delegation_reason_pep_l2_risk({ rules: str("rules") }, o) : fallback;
  if (code === "pep_outside_allowed_paths") return str("paths") ? m.delegation_reason_pep_outside_allowed_paths({ paths: str("paths") }, o) : fallback;
  return fallback;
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

export const pipelineStateTone = (
  state: PipelineGroupState,
  latestStep?: Pick<PipelineStepView, "verdict"> | null,
): PanelTone =>
  state === "pass" ? (latestStep?.verdict === "skipped" ? "warning" : "success") : state === "human" ? "danger" : "neutral";

export function unconfirmedActivity(steps: readonly PipelineStepView[]): boolean {
  const active = steps.filter(s => s.verdict === "running");
  return active.length > 0 && active.every(s => s.unconfirmedSince);
}

export function pipelineStateLabel(
  state: PipelineGroupState,
  latestStep?: PipelineStepView | null,
  locale: SupportedLocale = DEFAULT_LOCALE,
  steps?: readonly PipelineStepView[],
): string {
  const o = { locale };
  const v = latestStep?.verdict;
  if (state === "running") return (steps ? unconfirmedActivity(steps) : latestStep?.unconfirmedSince) ? m.status_unconfirmed({}, o) : m.status_running({}, o);
  if (state === "human") {
    if (steps && steps.length > 0) {
      const av = resolvePipelineAttentionVerdict({ state, steps });
      return av === "error" || av === "tampered" ? stepVerdictText(av, locale) : m.status_human({}, o);
    }
    return v === "error" || v === "tampered" ? stepVerdictText(v, locale) : m.status_human({}, o);
  }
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
  if (step.verdict === "human") {
    if (step.risk?.reviewBlocking === true && step.risk.matches.length > 0) return formatRiskMatchesCompact(step.risk.matches);
    if (step.trigger.reason) return step.trigger.reason;
  }
  return step.verdict === "skipped" && step.trigger.reason ? step.trigger.reason : "";
}

export function formatCompactStepPill(step: PipelineStepView, locale: SupportedLocale = DEFAULT_LOCALE): { readonly label: string; readonly tone: PanelTone } {
  const o = { locale };
  const shortKind = step.role === "reviewer" ? `R${Math.max(1, step.round)}` : formatStepLabel(step, locale);
  if (step.unconfirmedSince) return { label: shortKind + " " + m.status_unconfirmed({}, o), tone: "neutral" };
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
  let latest = p.steps[0]!;
  if (p.state === "pass" && latest.verdict === "error") {
    latest = p.steps.find((s) => s.verdict === "pass" || s.verdict === "approve" || s.verdict === "decided" || s.verdict === "ruled" || s.verdict === "skipped") ?? latest;
  } else if (p.state === "human") {
    const av = resolvePipelineAttentionVerdict(p);
    if (av && latest.verdict !== av) {
      latest = p.steps.find((s) => s.verdict === av) ?? latest;
    }
  }
  const stepLbl = formatStepLabel(latest, locale), stateLbl = pipelineStateLabel(p.state, latest, locale, p.steps);
  if (p.state === "running" && unconfirmedActivity(p.steps)) return stateLbl;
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

export const agentLabel = (agent: string): string =>
  Object.hasOwn(AGENT_LABELS, agent) ? AGENT_LABELS[agent]! : agent;

export function formatClockTime(iso: string | null | undefined, locale: SupportedLocale = DEFAULT_LOCALE): string {
  const ms = iso ? Date.parse(iso) : Number.NaN;
  if (!Number.isFinite(ms)) return m.common_unknown_time({}, { locale });
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

export const formatLatencySec = (ms: number | null | undefined): string =>
  ms == null || !Number.isFinite(ms) ? "—" : ms < 1_000 ? `${Math.round(ms)} ms` : `${(ms / 1_000).toFixed(1)} s`;

export const abbreviateHomePath = (p: string): string =>
  p.replace(/^(?:\/home\/[^/]+|\/Users\/[^/]+)(?=\/|$)/, "~").replace(/^[A-Za-z]:[\\/]Users[\\/][^\\/]+(?=[\\/]|$)/i, "~");
