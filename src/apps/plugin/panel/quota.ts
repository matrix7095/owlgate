import type { OrcaAgentQuotaSnapshot, OrcaQuotaPool, OrcaQuotaWindow } from "../../../ports/orca.js";
import { DEFAULT_LOCALE, m, type SupportedLocale } from "../i18n/index.js";
import type { PolicyAgentQuotaRuleView } from "../v1-panel-service.js";

export interface QuotaDraftRule {
  readonly session: number;
  readonly weekly: number;
}

export type QuotaDraftMap = Readonly<Record<string, QuotaDraftRule>>;

export const QUOTA_PRESET_VALUES = [0, 10, 15, 20, 30] as const;

const clampPct = (v: unknown): number =>
  typeof v === "number" && Number.isFinite(v) ? Math.max(0, Math.min(100, Math.round(v))) : 0;

export function normalizeQuotaMap(raw: Readonly<Record<string, PolicyAgentQuotaRuleView>> | undefined): QuotaDraftMap {
  if (!raw || typeof raw !== "object") return {};
  const out: Record<string, QuotaDraftRule> = {};
  for (const [k, v] of Object.entries(raw)) {
    const key = k.trim().toLowerCase();
    if (!key || !v || typeof v !== "object") continue;
    out[key] = { session: clampPct(v.session), weekly: clampPct(v.weekly) };
  }
  return out;
}

export function getQuotaRule(map: QuotaDraftMap, agent: string): QuotaDraftRule {
  return map[agent.trim().toLowerCase()] ?? { session: 0, weekly: 0 };
}

export function sameQuotaMaps(a: QuotaDraftMap, b: QuotaDraftMap): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const k of keys) {
    const ra = getQuotaRule(a, k), rb = getQuotaRule(b, k);
    if (ra.session !== rb.session || ra.weekly !== rb.weekly) return false;
  }
  return true;
}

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

function isWindowActive(win: OrcaQuotaWindow | null | undefined, nowMs: number): win is OrcaQuotaWindow {
  if (!win || !Number.isFinite(win.usedPercent)) return false;
  if (typeof win.resetsAt === "number" && Number.isFinite(win.resetsAt) && win.resetsAt <= nowMs) return false;
  return true;
}

function windowRemaining(win: OrcaQuotaWindow): { readonly remainingPct: number; readonly exhausted: boolean } {
  if (win.usedPercent >= 100) return { remainingPct: 0, exhausted: true };
  if (win.usedPercent <= 0) return { remainingPct: 100, exhausted: false };
  return { remainingPct: Math.max(1, Math.min(100, Math.round(100 - win.usedPercent))), exhausted: false };
}

function inferFamilySimple(model: string, family?: string): string {
  if (family?.trim()) return family.trim().toLowerCase();
  const low = model.trim().toLowerCase();
  if (low.includes("gemini")) return "gemini";
  if (low.includes("claude") || low.includes("opus") || low.includes("sonnet") || low.includes("haiku") || low.includes("fable")) return "claude";
  if (low.includes("gpt") || low.includes("codex") || low.startsWith("o1-") || low.startsWith("o3-") || low.startsWith("o4-")) return "openai";
  return "unknown";
}

function pickPoolForModel(
  agent: string,
  model: string,
  family: string | undefined,
  snap: OrcaAgentQuotaSnapshot,
): { readonly session?: OrcaQuotaWindow | null; readonly weeklyWindows: readonly (OrcaQuotaWindow | null | undefined)[]; readonly monthly?: OrcaQuotaWindow | null } | null {
  const norm = agent.trim().toLowerCase();
  const pools = snap.pools ?? [];
  if (norm === "antigravity" && pools.length > 0) {
    const fam = inferFamilySimple(model, family);
    const matched = pools.find((p: OrcaQuotaPool) => p.poolId === (fam === "gemini" ? "gemini" : "3p"));
    return matched
      ? {
          ...(matched.session !== undefined ? { session: matched.session } : {}),
          weeklyWindows: [matched.weekly],
          ...(matched.monthly !== undefined ? { monthly: matched.monthly } : {}),
        }
      : null;
  }
  const isClaudeFable = norm === "claude" && model.toLowerCase().includes("fable");
  return {
    ...(snap.session !== undefined ? { session: snap.session } : {}),
    weeklyWindows: isClaudeFable ? [snap.weekly, snap.fableWeekly] : [snap.weekly],
    ...(snap.monthly !== undefined ? { monthly: snap.monthly } : {}),
  };
}

function pickMostRestrictiveActive(
  windows: readonly (OrcaQuotaWindow | null | undefined)[],
  nowMs: number,
): OrcaQuotaWindow | null {
  let best: OrcaQuotaWindow | null = null;
  for (const w of windows) {
    if (!isWindowActive(w, nowMs)) continue;
    if (!best || w.usedPercent > best.usedPercent) best = w;
  }
  return best;
}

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
  const norm = agent.trim().toLowerCase();
  const snap = snapshots.find((s) => s.agent.trim().toLowerCase() === norm && s.status === "ok");
  if (!snap) return { state: "healthy" };
  const src = pickPoolForModel(norm, model, family, snap);
  if (!src) return { state: "healthy" };
  const sess = isWindowActive(src.session, nowMs) ? windowRemaining(src.session) : null;
  const activeWeekly = pickMostRestrictiveActive(src.weeklyWindows, nowMs);
  const week = activeWeekly ? windowRemaining(activeWeekly) : null;
  const mon = isWindowActive(src.monthly, nowMs) ? windowRemaining(src.monthly) : null;
  if (sess?.exhausted || week?.exhausted || mon?.exhausted) return { state: "exhausted", hint: m.quota_exhausted_hint({}, o) };
  const rule = getQuotaRule(draftQuota, norm);
  const violations: Array<{ readonly shortLabel: string; readonly remaining: number }> = [];
  if (rule.session > 0 && sess && sess.remainingPct < rule.session) violations.push({ shortLabel: m.quota_short_5h({}, o), remaining: sess.remainingPct });
  if (rule.weekly > 0 && week && week.remainingPct < rule.weekly) violations.push({ shortLabel: m.quota_short_weekly({}, o), remaining: week.remainingPct });
  if (violations.length === 0) return { state: "healthy" };
  violations.sort((a, b) => a.remaining - b.remaining);
  const worst = violations[0]!;
  return { state: "degraded", hint: m.quota_degraded_hint({ window: worst.shortLabel, pct: worst.remaining }, o) };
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

const CATALOG_CLI_MISSING_RE = /\bcliMissing\b|\bcli\s+(?:is\s+(?:missing|not\s+(?:installed|found))|not\s+(?:installed|found))\b|\bexecutable\s+(?:is\s+(?:missing|not\s+(?:installed|found))|not\s+(?:installed|found))\b|\bnot\s+installed\b/i;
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
