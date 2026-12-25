import { CATALOG_CLI_MISSING_RE, CATALOG_RENEWAL_DUE_RE, CATALOG_SIGNED_OUT_RE } from "../../../../kernel/model-catalog.js";
import { type AgentQuotaThreshold, clampPct, classifyModelQuota, computeRemainingPctFromUsed, getAgentQuotaThreshold, isWindowActive, resolveModelQuotaFromSnapshots, resolveQuotaConfig } from "../../../../kernel/quota.js";
import type { OrcaAgentQuotaSnapshot, OrcaQuotaWindow } from "../../../../ports/orca.js";
import { DEFAULT_LOCALE, m, type SupportedLocale } from "../../i18n/index.js";
import type { PolicyAgentQuotaRuleView } from "../../views/policy.js";

/** For each agent, how much of a window has to be left. Zero means no limit. */
export type QuotaDraftMap = Readonly<Record<string, AgentQuotaThreshold>>;
const PRESETS = [0, 10, 15, 20, 30], keyOf = (agent: string) => agent.trim().toLowerCase();

export const normalizeQuotaMap = (agents: Readonly<Record<string, PolicyAgentQuotaRuleView>> | undefined): QuotaDraftMap => resolveQuotaConfig(agents ? { quota: { agents } } : undefined).agents;
export const getQuotaRule = (agents: QuotaDraftMap, agent: string): AgentQuotaThreshold => getAgentQuotaThreshold({ agents }, agent);

const namesOf = (...maps: readonly QuotaDraftMap[]) => new Set(maps.flatMap((map) => Object.keys(map)));
const isLimited = ({ session, weekly }: AgentQuotaThreshold) => session > 0 || weekly > 0, isSame = (a: AgentQuotaThreshold, b: AgentQuotaThreshold) => a.session === b.session && a.weekly === b.weekly;
/** Keeps what the owner changed, and takes the rest from the policy that is saved now. */
export function rebaseQuotaMap(draft: QuotaDraftMap, before: QuotaDraftMap | null, now: QuotaDraftMap): QuotaDraftMap {
  if (!before) return draft;
  const rebased: Record<string, AgentQuotaThreshold> = {};
  for (const agent of namesOf(draft, before, now)) {
    const [mine, old, next] = [getQuotaRule(draft, agent), getQuotaRule(before, agent), getQuotaRule(now, agent)], rule = { session: mine.session === old.session ? next.session : mine.session, weekly: mine.weekly === old.weekly ? next.weekly : mine.weekly };
    // The owner can take a limit away. Then the zero has to stay, to be saved.
    if (isLimited(rule) || agent in now || !isSame(mine, old)) rebased[agent] = rule;
  }
  return rebased;
}
export function diffQuotaPatch(draft: QuotaDraftMap, baseline: QuotaDraftMap | null): { readonly agents: QuotaDraftMap } | undefined {
  const before = baseline ?? {}, changed = [...namesOf(draft, before)].map((agent) => [agent, getQuotaRule(draft, agent)] as const).filter(([agent, rule]) => (baseline ? !isSame(rule, getQuotaRule(before, agent)) : isLimited(rule)));
  return changed.length > 0 ? { agents: Object.fromEntries(changed) } : undefined;
}

export function buildQuotaWindowOptions(kind: "session" | "weekly", current: number, locale: SupportedLocale = DEFAULT_LOCALE): readonly { readonly value: string; readonly label: string }[] {
  const o = { locale }, prefix = kind === "session" ? m.quota_prefix_5h({}, o) : m.quota_prefix_weekly({}, o);
  return [...new Set([...PRESETS, clampPct(current)])].sort((a, b) => a - b).map((pct) => ({ value: String(pct), label: pct === 0 ? m.quota_opt_unlimited({ prefix }, o) : m.quota_opt_below({ prefix, pct }, o) }));
}
export function formatQuotaSectionSummary(quota: QuotaDraftMap, agentLabel: (agent: string) => string, orderedAgents: readonly string[] = [], locale: SupportedLocale = DEFAULT_LOCALE): string {
  const o = { locale }, limited = [...new Set([...orderedAgents, ...Object.keys(quota)].map(keyOf))].filter(Boolean).map((agent) => ({ agent, ...getQuotaRule(quota, agent) })).filter(isLimited);
  if (limited.length === 0) return m.quota_summary_unlimited({}, o);
  if (limited.length > 2) return m.quota_summary_many({ count: limited.length }, o);
  return limited.map(({ agent, session, weekly }) => `${agentLabel(agent)} ${[session > 0 ? `5h<${session}%` : "", weekly > 0 ? m.quota_summary_weekly_short({ pct: weekly }, o) : ""].filter(Boolean).join(" ")}`).join(" · ");
}

/** Whether a candidate can run now, under the limits that the owner sees. */
export function evaluateCandidateQuotaHint(agent: string, model: string, family: string | undefined, snapshots: readonly OrcaAgentQuotaSnapshot[], draft: QuotaDraftMap, nowMs: number, locale: SupportedLocale = DEFAULT_LOCALE): { readonly state: "healthy" | "degraded" | "exhausted"; readonly hint?: string } {
  const o = { locale }, { state, window, remainingPct } = classifyModelQuota(resolveModelQuotaFromSnapshots(agent, model, family, snapshots, nowMs), getQuotaRule(draft, agent));
  if (state === "exhausted") return { state, hint: m.quota_exhausted_hint({}, o) };
  if (state === "degraded") return { state, hint: m.quota_degraded_hint({ window: window === "session" ? m.quota_short_5h({}, o) : m.quota_short_weekly({}, o), pct: remainingPct ?? 0 }, o) };
  return { state: "healthy" };
}

interface QuotaLine { readonly text: string; readonly warning: boolean }
type Windows = { readonly [name in "session" | "weekly" | "monthly"]?: OrcaQuotaWindow | null };
function formatWindows(name: string, { session, weekly, monthly }: Windows, rule: AgentQuotaThreshold, nowMs: number, locale: SupportedLocale): QuotaLine | null {
  const o = { locale };
  const read = (window: OrcaQuotaWindow | null | undefined, limit: number) => {
    if (!isWindowActive(window, nowMs)) return null;
    const { remainingPct: pct, exhausted } = computeRemainingPctFromUsed(window.usedPercent), isLow = !exhausted && limit > 0 && pct < limit;
    return { pct, tag: exhausted ? m.quota_tag_exhausted({}, o) : isLow ? m.quota_tag_below({}, o) : "", warning: exhausted || isLow };
  };
  // The policy has no limit for a month.
  const five = read(session, rule.session), week = read(weekly, rule.weekly), month = read(monthly, 0);
  if (!five && !week && !month) return null;
  const parts = [
    five ? (name && locale === "zh-CN" ? `5h 剩 ${five.pct}%${five.tag}` : m.quota_line_5h({ pct: five.pct, tag: five.tag }, o)) : "",
    week ? m.quota_line_weekly({ pct: week.pct, tag: week.tag }, o) : "", month ? m.quota_line_monthly({ pct: month.pct, tag: month.tag }, o) : "",
  ].filter(Boolean).join(" · ");
  return { text: name ? `${name} ${parts}` : parts, warning: [five, week, month].some((window) => window?.warning) };
}
/** What is left for an agent. Antigravity has a pool for each group of models. */
export function formatAgentQuotaLines(agent: string, snapshots: readonly OrcaAgentQuotaSnapshot[], rule: AgentQuotaThreshold, nowMs: number, locale: SupportedLocale = DEFAULT_LOCALE): readonly QuotaLine[] {
  const o = { locale }, key = keyOf(agent), snap = snapshots.find((item) => keyOf(item.agent) === key), nothing = [{ text: m.quota_no_data({}, o), warning: false }];
  if (snap?.status === "error" && snap.failureKind === "stale-token") return [{ text: m.quota_stale_token({}, o), warning: true }];
  if (snap?.status !== "ok") return nothing;
  const pools = key === "antigravity" ? (snap.pools ?? []).flatMap((pool) => formatWindows(pool.label ?? pool.poolId, pool, rule, nowMs, locale) ?? []) : [], whole = pools.length === 0 ? formatWindows("", snap, rule, nowMs, locale) : null;
  return whole ? [whole] : pools.length > 0 ? pools : nothing;
}

export type AgentCatalogIssue = "stale_token" | "not_signed_in" | "cli_missing" | "catalog_unavailable" | null;
/** Why the models of an agent are missing or old, from the warnings of the host. */
export function classifyAgentCatalogIssue(agent: string, warnings: readonly string[], snapshots: readonly OrcaAgentQuotaSnapshot[]): AgentCatalogIssue {
  const key = keyOf(agent), about = (name: string) => warnings.find((warning) => keyOf(warning).startsWith(`${name}:`)), own = key ? about(key) : undefined;
  if (!key || (!own && !about("orca"))) return null;
  if (own && CATALOG_CLI_MISSING_RE.test(own)) return "cli_missing";
  if (own && CATALOG_SIGNED_OUT_RE.test(own)) return "not_signed_in";
  const snap = snapshots.find((item) => keyOf(item.agent) === key);
  return (own && CATALOG_RENEWAL_DUE_RE.test(own)) || (snap?.status === "error" && snap.failureKind === "stale-token") ? "stale_token" : "catalog_unavailable";
}
