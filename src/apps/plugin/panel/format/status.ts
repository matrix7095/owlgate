import { formatRiskMatchesCompact } from "../../../../kernel/risk.js";
import { resolveBlockerCounts } from "../../../../kernel/pipeline/blockers.js";
import { resolvePipelineAttentionVerdict } from "../../../../kernel/pipeline/attention.js";
import { type FindingView, type PipelineGroupState, type PipelineStepView, type PipelineTotals, type StepVerdict, type WorktreePipelineView } from "../../../../kernel/pipeline/types.js";
import { DEFAULT_LOCALE, m, type SupportedLocale } from "../../i18n/index.js";
import type { PolicySavePatch } from "../../views/policy.js";
import { formatDurationCompact, formatTokensCompact } from "./values.js";

export type Tone = "neutral" | "accent" | "success" | "warning" | "danger";
export interface NoticeView {
  readonly tone: Tone; readonly title?: string; readonly text: string;
  /** Settings that the last click dropped, and the change that brings them back. */
  readonly undo?: { readonly hostId: string; readonly scopeKey: string; readonly patch: PolicySavePatch };
}
type Message = (params: Record<string, never>, options: { readonly locale: SupportedLocale }) => string;

const VERDICTS: Readonly<Record<StepVerdict, readonly [Tone, Message]>> = {
  running: ["neutral", m.status_running], block: ["neutral", m.status_block], revise: ["neutral", m.status_revise],
  pass: ["success", m.status_pass], approve: ["success", m.status_approve], decided: ["success", m.status_decided], ruled: ["success", m.status_ruled],
  skipped: ["warning", m.status_skipped], human: ["danger", m.status_human], error: ["danger", m.status_error], tampered: ["danger", m.status_tampered],
};
const verdictText = (verdict: StepVerdict, locale: SupportedLocale): string => VERDICTS[verdict][1]({}, { locale });
/** Oracle found the plan not worth doing. The plan ends there, but nothing was let through. */
type Ending = Pick<PipelineStepView, "verdict"> & Partial<Pick<PipelineStepView, "conclusion">>;
export const isStopped = ({ verdict, conclusion }: Ending): boolean => verdict === "decided" && conclusion === "NO_CHANGE";
export const stepTone = (step: Ending): Tone => (isStopped(step) || !Object.hasOwn(VERDICTS, step.verdict) ? "neutral" : VERDICTS[step.verdict][0]);
export function stepVerdictLabel(verdict: StepVerdict, conclusion?: string | null, locale: SupportedLocale = DEFAULT_LOCALE): string {
  if (isStopped({ verdict, conclusion: conclusion ?? null })) return m.status_not_worth({}, { locale });
  const option = verdict === "decided" ? conclusion?.replace(/^DECIDE\s+/i, "").trim() : undefined;
  return option && !/^decided?$/i.test(option) ? m.status_decided_opt({ option }, { locale }) : verdictText(verdict, locale);
}

export function formatStepLabel({ role, kind, round }: Pick<PipelineStepView, "role" | "kind" | "round">, locale: SupportedLocale = DEFAULT_LOCALE): string {
  if (role === "reviewer") return m.step_review({ round: Math.max(1, round) }, { locale });
  if (kind === "decide") return m.step_decide({}, { locale });
  return kind === "arbitrate" ? m.step_arbitrate({}, { locale }) : m.step_plan({}, { locale });
}

/** All that runs has not been heard of for a while. */
export function unconfirmedActivity(steps: readonly PipelineStepView[]): boolean {
  const active = steps.filter(({ verdict }) => verdict === "running");
  return active.length > 0 && active.every(({ unconfirmedSince }) => unconfirmedSince);
}
export function pipelineStateTone(state: PipelineGroupState, latestStep?: Ending | null): Tone {
  if (state === "pass") return latestStep?.verdict === "skipped" ? "warning" : latestStep && isStopped(latestStep) ? "neutral" : "success";
  return state === "human" ? "danger" : "neutral";
}
export function pipelineStateLabel(state: PipelineGroupState, latestStep?: PipelineStepView | null, locale: SupportedLocale = DEFAULT_LOCALE, steps?: readonly PipelineStepView[]): string {
  const options = { locale }, verdict = latestStep?.verdict;
  switch (state) {
    case "running": return (steps ? unconfirmedActivity(steps) : latestStep?.unconfirmedSince) ? m.status_unconfirmed({}, options) : m.status_running({}, options);
    case "human": {
      const cause = steps && steps.length > 0 ? resolvePipelineAttentionVerdict({ state, steps }) : verdict;
      return cause === "error" || cause === "tampered" ? verdictText(cause, locale) : m.status_human({}, options);
    }
    case "pass": return verdict === "approve" || verdict === "decided" || verdict === "ruled" || verdict === "skipped" ? stepVerdictLabel(verdict, latestStep?.conclusion, locale) : m.status_pass({}, options);
    case "blocked": return verdict === "revise" ? m.status_revise({}, options) : m.status_block({}, options);
    default: return m.status_idle({}, options);
  }
}

const SEVERITIES = new Map<string, readonly [Tone, Message]>([["blocker", ["danger", m.timeline_sev_blocker]], ["major", ["warning", m.timeline_sev_major]]]);
export const findingSeverityTone = (severity: FindingView["severity"]): Tone => SEVERITIES.get(severity)?.[0] ?? "neutral";
export const findingSeverityLabel = (severity: FindingView["severity"], locale: SupportedLocale = DEFAULT_LOCALE): string => (SEVERITIES.get(severity)?.[1] ?? m.timeline_sev_minor)({}, { locale });
export function findingStatusInfo({ status, lastRound, severity }: FindingView, { kind, verdict }: Pick<PipelineStepView, "kind" | "verdict">, locale: SupportedLocale): { readonly label: string; readonly tone: Tone } | null {
  if (status === "resolved") return { label: m.timeline_finding_resolved_round({ round: lastRound }, { locale }), tone: "success" };
  if (status === "overruled") return { label: m.timeline_finding_overruled({}, { locale }), tone: "success" };
  if (status === "upheld") return { label: m.timeline_finding_upheld({}, { locale }), tone: "danger" };
  const isAdvice = (verdict === "approve" && kind === "plan") || ((verdict === "approve" || verdict === "pass") && severity !== "blocker");
  return isAdvice ? { label: m.timeline_finding_advisory({}, { locale }), tone: "neutral" } : null;
}

export function formatStepResultSnippet({ summary, verdict, kind, raised, resolved, risk, trigger }: PipelineStepView, locale: SupportedLocale = DEFAULT_LOCALE): string {
  const options = { locale }, given = summary?.trim(), foundCount = raised.length, fixedCount = resolved.length;
  if (given) return given;
  if (verdict === "running") {
    if (kind === "plan") return m.step_running_plan({}, options);
    if (kind === "decide") return m.step_running_decide({}, options);
    return kind === "arbitrate" ? m.step_running_arbitrate({}, options) : m.step_running_review({}, options);
  }
  if (foundCount > 0 && fixedCount > 0) return m.timeline_snippet_fixed_found({ resolved: fixedCount, raised: foundCount }, options);
  if (fixedCount > 0) return m.timeline_snippet_fixed({ count: fixedCount }, options);
  if (foundCount > 0) return verdict === "approve" || verdict === "pass" ? m.timeline_advisories_count({ count: foundCount }, options) : m.timeline_snippet_found({ count: foundCount }, options);
  if (verdict === "human" && risk?.reviewBlocking === true && risk.matches.length > 0) return formatRiskMatchesCompact(risk.matches);
  return verdict === "human" || verdict === "skipped" ? trigger.reason || "" : "";
}
/** `saidState` is the state that the row shows already, so the step does not say it again. */
export function formatCompactStepPill(step: PipelineStepView, locale: SupportedLocale = DEFAULT_LOCALE, saidState?: string): { readonly label: string; readonly tone: Tone } {
  const { role, round, verdict, raised, conclusion, unconfirmedSince } = step, options = { locale }, short = role === "reviewer" ? `R${Math.max(1, round)}` : formatStepLabel(step, locale);
  const word = unconfirmedSince ? m.status_unconfirmed({}, options) : stepVerdictLabel(verdict, conclusion, locale), tone = unconfirmedSince || verdict === "block" ? "neutral" : stepTone(step);
  if (!unconfirmedSince && verdict === "block" && raised.length > 0) return { label: m.timeline_pill_block_count({ short, count: raised.length }, options), tone };
  return { label: word === saidState ? short : `${short} ${word}`, tone };
}

const GOOD_ENDS: readonly StepVerdict[] = ["pass", "approve", "decided", "ruled", "skipped"];
/** The step that explains the state. The newest step can be an error that a later look at the group has settled. */
function tellingStep({ state, steps }: WorktreePipelineView): PipelineStepView {
  const latest = steps[0]!, cause = state === "human" ? resolvePipelineAttentionVerdict({ state, steps }) : null;
  if (state === "pass" && latest.verdict === "error") return steps.find(({ verdict }) => GOOD_ENDS.includes(verdict)) ?? latest;
  return (cause && steps.find(({ verdict }) => verdict === cause)) || latest;
}
export function formatWorktreeBriefSummary(pipeline: WorktreePipelineView, locale: SupportedLocale = DEFAULT_LOCALE): string {
  const { state, steps, totals, findings } = pipeline, options = { locale };
  if (steps.length === 0) return m.status_idle({}, options);
  const shown = tellingStep(pipeline), step = formatStepLabel(shown, locale), stateText = pipelineStateLabel(state, shown, locale, steps);
  if (state === "running") return unconfirmedActivity(steps) ? stateText : m.timeline_brief_running({ step }, options);
  if (state === "human") return `${stateText} · ${step}`;
  const { blockers, open } = resolveBlockerCounts(totals, findings, steps);
  if (state === "pass" && blockers > 0 && open === 0) return m.timeline_brief_pass_fixed({ count: blockers }, options);
  return state !== "pass" && open > 0 ? m.timeline_brief_open({ step, state: stateText, open }, options) : m.timeline_brief_state({ step, state: stateText }, options);
}
export function formatTotalsInline(totals: PipelineTotals, findings?: readonly FindingView[], steps?: readonly PipelineStepView[], locale: SupportedLocale = DEFAULT_LOCALE): string {
  const options = { locale }, { open, resolved, blockers, advisories } = resolveBlockerCounts(totals, findings, steps);
  const describeIssues = () => {
    if (open > 0) return resolved > 0 ? m.timeline_inline_open_fixed({ open, resolved }, options) : m.timeline_inline_open({ open }, options);
    if (blockers > 0) return m.timeline_inline_all_fixed({ count: blockers }, options);
    return advisories > 0 ? m.timeline_inline_advisories({ count: advisories }, options) : null;
  };
  return [totals.durationMs !== null ? formatDurationCompact(totals.durationMs) : null, totals.tokens !== null ? `${formatTokensCompact(totals.tokens)} tok` : null, describeIssues()].filter(Boolean).join(" · ") || "—";
}

/** The sum over the worktrees that changed since midnight, in local time. */
export function computeTodayTotals(pipelines: readonly WorktreePipelineView[], nowMs = Date.now()): PipelineTotals {
  const midnight = new Date(nowMs).setHours(0, 0, 0, 0), today = pipelines.filter(({ updatedAt }) => Date.parse(updatedAt) >= midnight), counts = today.map(({ totals, findings, steps }) => resolveBlockerCounts(totals, findings, steps));
  const sum = (values: readonly number[]) => values.reduce((total, value) => total + value, 0);
  const sumKnown = (values: ReadonlyArray<number | null>) => { const known = values.filter((value): value is number => value != null && value > 0); return known.length > 0 ? sum(known) : null; };
  return {
    durationMs: sumKnown(today.map(({ totals }) => totals.durationMs)), tokens: sumKnown(today.map(({ totals }) => totals.tokens)),
    findings: sum(today.map(({ totals }) => totals.findings)), resolved: sum(today.map(({ totals }) => totals.resolved)), open: sum(today.map(({ totals }) => totals.open)),
    blockers: sum(counts.map(({ blockers }) => blockers)), blockersResolved: sum(counts.map(({ resolved }) => resolved)), blockersOpen: sum(counts.map(({ open }) => open)), advisories: sum(counts.map(({ advisories }) => advisories)),
  };
}
