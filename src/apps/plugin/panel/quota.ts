import type { OrcaAgentQuotaSnapshot, OrcaQuotaPool, OrcaQuotaWindow } from "../../../ports/orca.js";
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
): readonly { readonly value: string; readonly label: string }[] {
  const prefix = kind === "session" ? "5 小时" : "周";
  const values = new Set<number>(QUOTA_PRESET_VALUES);
  const clamped = clampPct(currentVal);
  values.add(clamped);
  return [...values]
    .sort((a, b) => a - b)
    .map((v) => ({ value: String(v), label: v === 0 ? `${prefix} 不限` : `${prefix} < ${v}%` }));
}

export function formatQuotaSectionSummary(
  quota: QuotaDraftMap,
  agentLabel: (agent: string) => string,
  orderedAgents?: readonly string[],
): string {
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
  if (active.length === 0) return "未限制";
  if (active.length > 2) return `已配置 ${active.length} 个 Agent`;
  return active
    .map(({ agent, rule }) => {
      const parts = [rule.session > 0 ? `5h<${rule.session}%` : "", rule.weekly > 0 ? `周<${rule.weekly}%` : ""].filter(Boolean);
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
): { readonly state: "healthy" | "degraded" | "exhausted"; readonly hint?: string } {
  const norm = agent.trim().toLowerCase();
  const snap = snapshots.find((s) => s.agent.trim().toLowerCase() === norm && s.status === "ok");
  if (!snap) return { state: "healthy" };
  const src = pickPoolForModel(norm, model, family, snap);
  if (!src) return { state: "healthy" };
  const sess = isWindowActive(src.session, nowMs) ? windowRemaining(src.session) : null;
  const activeWeekly = pickMostRestrictiveActive(src.weeklyWindows, nowMs);
  const week = activeWeekly ? windowRemaining(activeWeekly) : null;
  const mon = isWindowActive(src.monthly, nowMs) ? windowRemaining(src.monthly) : null;
  if (sess?.exhausted || week?.exhausted || mon?.exhausted) return { state: "exhausted", hint: "额度已耗尽" };
  const rule = getQuotaRule(draftQuota, norm);
  const violations: Array<{ readonly shortLabel: string; readonly remaining: number }> = [];
  if (rule.session > 0 && sess && sess.remainingPct < rule.session) violations.push({ shortLabel: "5 小时剩", remaining: sess.remainingPct });
  if (rule.weekly > 0 && week && week.remainingPct < rule.weekly) violations.push({ shortLabel: "周剩", remaining: week.remainingPct });
  if (violations.length === 0) return { state: "healthy" };
  violations.sort((a, b) => a.remaining - b.remaining);
  const worst = violations[0]!;
  return { state: "degraded", hint: `${worst.shortLabel} ${worst.remaining}%，优先跳过` };
}

function formatWindowPairLine(
  prefix: string,
  sessionWin: OrcaQuotaWindow | null | undefined,
  weeklyWin: OrcaQuotaWindow | null | undefined,
  monthlyWin: OrcaQuotaWindow | null | undefined,
  rule: QuotaDraftRule,
  nowMs: number,
): { readonly text: string; readonly warning: boolean } | null {
  const sess = isWindowActive(sessionWin, nowMs) ? windowRemaining(sessionWin) : null;
  const week = isWindowActive(weeklyWin, nowMs) ? windowRemaining(weeklyWin) : null;
  const mon = isWindowActive(monthlyWin, nowMs) ? windowRemaining(monthlyWin) : null;
  if (!sess && !week && !mon) return null;

  const exhausted = Boolean(sess?.exhausted || week?.exhausted || mon?.exhausted);
  const sessLow = Boolean(sess && !sess.exhausted && rule.session > 0 && sess.remainingPct < rule.session);
  const weekLow = Boolean(week && !week.exhausted && rule.weekly > 0 && week.remainingPct < rule.weekly);
  const warning = exhausted || sessLow || weekLow;
  const sessTag = sess?.exhausted ? "（已耗尽）" : sessLow ? "（低于阈值）" : "";
  const weekTag = week?.exhausted ? "（已耗尽）" : weekLow ? "（低于阈值）" : "";
  const monTag = mon?.exhausted ? "（已耗尽）" : "";

  const parts = [
    sess ? `${prefix ? "5h 剩" : "5 小时剩"} ${sess.remainingPct}%${sessTag}` : "",
    week ? `周剩 ${week.remainingPct}%${weekTag}` : "",
    mon ? `月剩 ${mon.remainingPct}%${monTag}` : "",
  ].filter(Boolean);
  return { text: prefix ? `${prefix} ${parts.join(" · ")}` : parts.join(" · "), warning };
}

export function formatAgentQuotaLines(
  agent: string,
  snapshots: readonly OrcaAgentQuotaSnapshot[],
  rule: QuotaDraftRule,
  nowMs: number,
): readonly { readonly text: string; readonly warning: boolean }[] {
  const norm = agent.trim().toLowerCase();
  const snap = snapshots.find((s) => s.agent.trim().toLowerCase() === norm && s.status === "ok");
  if (!snap) return [{ text: "暂无额度数据（默认放行）", warning: false }];
  if (norm === "antigravity" && snap.pools && snap.pools.length > 0) {
    const lines = snap.pools
      .map((p) => formatWindowPairLine(p.label ?? p.poolId, p.session, p.weekly, p.monthly, rule, nowMs))
      .filter((x): x is { readonly text: string; readonly warning: boolean } => x !== null);
    if (lines.length > 0) return lines;
  }
  const single = formatWindowPairLine("", snap.session, snap.weekly, snap.monthly, rule, nowMs);
  return single ? [single] : [{ text: "暂无额度数据（默认放行）", warning: false }];
}
