import {
  clampPct, classifyModelQuota, computeRemainingPctFromUsed, getAgentQuotaThreshold, isWindowActive,
  resolveModelQuotaFromSnapshots, resolveQuotaConfig, type AgentQuotaThreshold,
} from "../../../kernel/quota.js";
import type { OrcaAgentQuotaSnapshot, OrcaQuotaWindow } from "../../../ports/orca.js";
import { DEFAULT_LOCALE, m, type SupportedLocale } from "../i18n/index.js";
import type { PolicyAgentQuotaRuleView } from "../v1-panel-service.js";

export type QuotaDraftRule = AgentQuotaThreshold;
export type QuotaDraftMap = Readonly<Record<string, QuotaDraftRule>>;

export const QUOTA_PRESET_VALUES = [0, 10, 15, 20, 30] as const;

export const normalizeQuotaMap = (
  raw: Readonly<Record<string, PolicyAgentQuotaRuleView>> | undefined,
): QuotaDraftMap => resolveQuotaConfig(raw ? { quota: { agents: raw } } : undefined).agents;

export const getQuotaRule = (map: QuotaDraftMap, agent: string): QuotaDraftRule =>
  getAgentQuotaThreshold({ agents: map }, agent);

export function rebaseQuotaMap(
  curDraft: QuotaDraftMap,
  oldBase: QuotaDraftMap | null,
  nextBase: QuotaDraftMap,
): QuotaDraftMap {
  if (!oldBase) return curDraft;
  const out: Record<string, QuotaDraftRule> = {};
  const keys = new Set([...Object.keys(curDraft), ...Object.keys(oldBase), ...Object.keys(nextBase)]);
  for (const k of keys) {
    const cur = getQuotaRule(curDraft, k);
    const oldR = getQuotaRule(oldBase, k);
    const nextR = getQuotaRule(nextBase, k);
    const session = cur.session === oldR.session ? nextR.session : cur.session;
    const weekly = cur.weekly === oldR.weekly ? nextR.weekly : cur.weekly;
    if (session > 0 || weekly > 0 || k in nextBase || cur.session !== oldR.session || cur.weekly !== oldR.weekly) {
      out[k] = { session, weekly };
    }
  }
  return out;
}

export function diffQuotaPatch(
  draft: QuotaDraftMap,
  baseline: QuotaDraftMap | null,
): { readonly agents: Readonly<Record<string, QuotaDraftRule>> } | undefined {
  const agents: Record<string, QuotaDraftRule> = {};
  const keys = new Set([...Object.keys(draft), ...(baseline ? Object.keys(baseline) : [])]);
  for (const k of keys) {
    const cur = getQuotaRule(draft, k);
    const prev = baseline ? getQuotaRule(baseline, k) : { session: 0, weekly: 0 };
    if (!baseline) {
      if (cur.session > 0 || cur.weekly > 0) agents[k] = cur;
    } else if (cur.session !== prev.session || cur.weekly !== prev.weekly) {
      agents[k] = cur;
    }
  }
  return Object.keys(agents).length > 0 ? { agents } : undefined;
}

export function buildQuotaWindowOptions(
  kind: "session" | "weekly",
  currentVal: number,
  locale: SupportedLocale = DEFAULT_LOCALE,
): readonly { readonly value: string; readonly label: string }[] {
  const o = { locale };
  const prefix = kind === "session" ? m.quota_prefix_5h({}, o) : m.quota_prefix_weekly({}, o);
  const values = new Set<number>(QUOTA_PRESET_VALUES);
  const clamped = clampPct(currentVal);
  values.add(clamped);
  return [...values]
    .sort((a, b) => a - b)
    .map((v) => ({ value: String(v), label: v === 0 ? m.quota_opt_unlimited({ prefix }, o) : m.quota_opt_below({ prefix, pct: v }, o) }));
}

export function formatQuotaSectionSummary(
  quota: QuotaDraftMap,
  agentLabel: (agent: string) => string,
  orderedAgents?: readonly string[],
  locale: SupportedLocale = DEFAULT_LOCALE,
): string {
  const o = { locale };
  const keys = orderedAgents && orderedAgents.length > 0
    ? [...orderedAgents, ...Object.keys(quota).filter((k) => !orderedAgents.includes(k))]
    : Object.keys(quota);
  const active: Array<{ readonly agent: string; readonly rule: QuotaDraftRule }> = [];
  const seen = new Set<string>();
  for (const rawKey of keys) {
    const k = rawKey.trim().toLowerCase();
    if (!k || seen.has(k)) continue;
    seen.add(k);
    const rule = getQuotaRule(quota, k);
    if (rule.session > 0 || rule.weekly > 0) active.push({ agent: k, rule });
  }
  if (active.length === 0) return m.quota_summary_unlimited({}, o);
  if (active.length > 2) return m.quota_summary_many({ count: active.length }, o);
  return active
    .map(({ agent, rule }) => {
      const parts = [
        rule.session > 0 ? `5h<${rule.session}%` : "",
        rule.weekly > 0 ? m.quota_summary_weekly_short({ pct: rule.weekly }, o) : "",
      ].filter(Boolean);
      return `${agentLabel(agent)} ${parts.join(" ")}`;
    })
    .join(" · ");
}

const windowRemaining = (win: OrcaQuotaWindow) => computeRemainingPctFromUsed(win.usedPercent);

export function evaluateCandidateQuotaHint(
  agent: string,
  model: string,
  family: string | undefined,
  snapshots: readonly OrcaAgentQuotaSnapshot[],
  draftQuota: QuotaDraftMap,
  nowMs: number,
  locale: SupportedLocale = DEFAULT_LOCALE,
): { readonly state: "healthy" | "degraded" | "exhausted"; readonly hint?: string } {
  const o = { locale };
  const quota = resolveModelQuotaFromSnapshots(agent, model, family, snapshots, nowMs);
  const cls = classifyModelQuota(quota, getQuotaRule(draftQuota, agent));
  if (cls.state === "exhausted") return { state: "exhausted", hint: m.quota_exhausted_hint({}, o) };
  if (cls.state === "degraded") {
    const winLabel = cls.window === "session" ? m.quota_short_5h({}, o) : m.quota_short_weekly({}, o);
    return { state: "degraded", hint: m.quota_degraded_hint({ window: winLabel, pct: cls.remainingPct ?? 0 }, o) };
  }
  return { state: "healthy" };
}

function formatWindowPairLine(
  prefix: string,
  sessionWin: OrcaQuotaWindow | null | undefined,
  weeklyWin: OrcaQuotaWindow | null | undefined,
  monthlyWin: OrcaQuotaWindow | null | undefined,
  rule: QuotaDraftRule,
  nowMs: number,
  locale: SupportedLocale,
): { readonly text: string; readonly warning: boolean } | null {
  const o = { locale };
  const sess = isWindowActive(sessionWin, nowMs) ? windowRemaining(sessionWin) : null;
  const week = isWindowActive(weeklyWin, nowMs) ? windowRemaining(weeklyWin) : null;
  const mon = isWindowActive(monthlyWin, nowMs) ? windowRemaining(monthlyWin) : null;
  if (!sess && !week && !mon) return null;

  const exhausted = Boolean(sess?.exhausted || week?.exhausted || mon?.exhausted);
  const sessLow = Boolean(sess && !sess.exhausted && rule.session > 0 && sess.remainingPct < rule.session);
  const weekLow = Boolean(week && !week.exhausted && rule.weekly > 0 && week.remainingPct < rule.weekly);
  const warning = exhausted || sessLow || weekLow;
  const sessTag = sess?.exhausted ? m.quota_tag_exhausted({}, o) : sessLow ? m.quota_tag_below({}, o) : "";
  const weekTag = week?.exhausted ? m.quota_tag_exhausted({}, o) : weekLow ? m.quota_tag_below({}, o) : "";
  const monTag = mon?.exhausted ? m.quota_tag_exhausted({}, o) : "";

  const parts = [
    sess ? (prefix && locale === "zh-CN" ? `5h 剩 ${sess.remainingPct}%${sessTag}` : m.quota_line_5h({ pct: sess.remainingPct, tag: sessTag }, o)) : "",
    week ? m.quota_line_weekly({ pct: week.remainingPct, tag: weekTag }, o) : "",
    mon ? m.quota_line_monthly({ pct: mon.remainingPct, tag: monTag }, o) : "",
  ].filter(Boolean);
  return { text: prefix ? `${prefix} ${parts.join(" · ")}` : parts.join(" · "), warning };
}

export type AgentCatalogIssue = "stale_token" | "not_signed_in" | "cli_missing" | "catalog_unavailable" | null;

export const CATALOG_CLI_MISSING_RE = /\bcliMissing\b|\bcli\s+(?:is\s+(?:missing|not\s+(?:installed|found))|not\s+(?:installed|found))\b|\bexecutable\s+(?:is\s+(?:missing|not\s+(?:installed|found))|not\s+(?:installed|found))\b|\bnot\s+installed\b/i;
const CATALOG_SIGNED_OUT_RE = /account is signed out|not signed in|\bnotSignedIn\b/i;

export function classifyAgentCatalogIssue(
  agent: string,
  warnings: readonly string[],
  snapshots: readonly OrcaAgentQuotaSnapshot[],
): AgentCatalogIssue {
  const norm = agent.trim().toLowerCase();
  if (!norm || warnings.length === 0) return null;
  const agentWarn = warnings.find((w) => w.trim().toLowerCase().startsWith(`${norm}:`));
  const orcaWarn = warnings.find((w) => w.trim().toLowerCase().startsWith("orca:"));
  if (!agentWarn && !orcaWarn) return null;
  if (agentWarn) {
    if (CATALOG_CLI_MISSING_RE.test(agentWarn)) return "cli_missing";
    if (CATALOG_SIGNED_OUT_RE.test(agentWarn)) return "not_signed_in";
  }
  const snap = snapshots.find((s) => s.agent.trim().toLowerCase() === norm);
  if (snap?.status === "error" && snap.failureKind === "stale-token") return "stale_token";
  return "catalog_unavailable";
}

export function formatAgentQuotaLines(
  agent: string,
  snapshots: readonly OrcaAgentQuotaSnapshot[],
  rule: QuotaDraftRule,
  nowMs: number,
  locale: SupportedLocale = DEFAULT_LOCALE,
): readonly { readonly text: string; readonly warning: boolean }[] {
  const o = { locale };
  const norm = agent.trim().toLowerCase();
  const rawSnap = snapshots.find((s) => s.agent.trim().toLowerCase() === norm);
  if (!rawSnap || rawSnap.status !== "ok") {
    if (rawSnap?.status === "error" && rawSnap.failureKind === "stale-token") {
      return [{ text: m.quota_stale_token({}, o), warning: true }];
    }
    return [{ text: m.quota_no_data({}, o), warning: false }];
  }
  const snap = rawSnap;
  if (norm === "antigravity" && snap.pools && snap.pools.length > 0) {
    const lines = snap.pools
      .map((p) => formatWindowPairLine(p.label ?? p.poolId, p.session, p.weekly, p.monthly, rule, nowMs, locale))
      .filter((x): x is { readonly text: string; readonly warning: boolean } => x !== null);
    if (lines.length > 0) return lines;
  }
  const single = formatWindowPairLine("", snap.session, snap.weekly, snap.monthly, rule, nowMs, locale);
  return single ? [single] : [{ text: m.quota_no_data({}, o), warning: false }];
}
