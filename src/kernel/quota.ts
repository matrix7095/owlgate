import type { OwlGatePolicy } from "../contracts/index.js";
import type { OrcaAgentQuotaSnapshot, OrcaQuotaPool, OrcaQuotaWindow } from "../ports/orca.js";
import { inferModelFamily } from "./model-family.js";

export interface AgentQuotaThreshold {
  readonly session: number;
  readonly weekly: number;
}

export interface ResolvedQuotaConfig {
  readonly agents: Readonly<Record<string, AgentQuotaThreshold>>;
}

export const EMPTY_AGENT_QUOTA_THRESHOLD: AgentQuotaThreshold = { session: 0, weekly: 0 };
export const EMPTY_QUOTA_CONFIG: ResolvedQuotaConfig = { agents: {} };

export interface ModelQuotaInfo {
  readonly sessionRemainingPct?: number;
  readonly sessionExhausted?: boolean;
  readonly sessionResetsAt?: number | null;
  readonly weeklyRemainingPct?: number;
  readonly weeklyExhausted?: boolean;
  readonly weeklyResetsAt?: number | null;
  readonly monthlyRemainingPct?: number;
  readonly monthlyExhausted?: boolean;
  readonly monthlyResetsAt?: number | null;
  readonly poolLabel?: string;
}

export type ModelQuotaState = "healthy" | "degraded" | "exhausted";

export type ModelQuotaWindowKind = "session" | "weekly" | "monthly";

export interface ModelQuotaClassification {
  readonly state: ModelQuotaState;
  readonly detail?: string;
  readonly shortHint?: string;
  readonly window?: ModelQuotaWindowKind;
  readonly remainingPct?: number;
  readonly limitPct?: number;
  readonly poolLabel?: string;
}

export const clampPct = (v: unknown): number =>
  typeof v === "number" && Number.isFinite(v) ? Math.max(0, Math.min(100, Math.round(v))) : 0;

export function normalizeQuotaAgentKey(agent: string): string {
  return agent.trim().toLowerCase();
}

export function resolveQuotaConfig(
  policy: Pick<OwlGatePolicy, "quota"> | null | undefined,
): ResolvedQuotaConfig {
  const rawAgents = policy?.quota?.agents;
  if (!rawAgents || typeof rawAgents !== "object") return EMPTY_QUOTA_CONFIG;
  const agents: Record<string, AgentQuotaThreshold> = {};
  for (const [key, rule] of Object.entries(rawAgents)) {
    const norm = normalizeQuotaAgentKey(key);
    if (!norm || !rule || typeof rule !== "object") continue;
    agents[norm] = {
      session: clampPct(rule.session),
      weekly: clampPct(rule.weekly),
    };
  }
  return { agents };
}

export function getAgentQuotaThreshold(
  config: ResolvedQuotaConfig | undefined,
  agent: string,
): AgentQuotaThreshold {
  if (!config) return EMPTY_AGENT_QUOTA_THRESHOLD;
  return config.agents[normalizeQuotaAgentKey(agent)] ?? EMPTY_AGENT_QUOTA_THRESHOLD;
}

export function computeRemainingPctFromUsed(usedPercent: number): { readonly remainingPct: number; readonly exhausted: boolean } {
  if (!Number.isFinite(usedPercent)) return { remainingPct: 100, exhausted: false };
  if (usedPercent >= 100) return { remainingPct: 0, exhausted: true };
  if (usedPercent <= 0) return { remainingPct: 100, exhausted: false };
  return { remainingPct: Math.max(1, Math.min(100, Math.round(100 - usedPercent))), exhausted: false };
}

export function isWindowActive(win: OrcaQuotaWindow | null | undefined, nowMs?: number): win is OrcaQuotaWindow {
  if (!win || !Number.isFinite(win.usedPercent)) return false;
  if (nowMs !== undefined && typeof win.resetsAt === "number" && Number.isFinite(win.resetsAt) && win.resetsAt <= nowMs) {
    return false;
  }
  return true;
}

interface SelectedQuotaSource {
  readonly session?: OrcaQuotaWindow | null;
  readonly weeklyWindows: readonly (OrcaQuotaWindow | null | undefined)[];
  readonly monthly?: OrcaQuotaWindow | null;
  readonly poolLabel?: string;
}

function toPoolSource(p: OrcaQuotaPool): SelectedQuotaSource {
  return {
    ...(p.session !== undefined ? { session: p.session } : {}),
    weeklyWindows: [p.weekly],
    ...(p.monthly !== undefined ? { monthly: p.monthly } : {}),
    ...(p.label ? { poolLabel: p.label } : {}),
  };
}

function selectQuotaPool(
  agent: string,
  model: string,
  family: string | undefined,
  snapshot: OrcaAgentQuotaSnapshot,
): SelectedQuotaSource | null {
  const normAgent = normalizeQuotaAgentKey(agent);
  const pools = snapshot.pools ?? [];
  if (normAgent === "antigravity" && pools.length > 0) {
    const fam = (family?.trim() ? family.trim().toLowerCase() : inferModelFamily(model)).toLowerCase();
    const targetPoolId = fam === "gemini" ? "gemini" : "3p";
    const matched = pools.find((p: OrcaQuotaPool) => p.poolId === targetPoolId);
    return matched ? toPoolSource(matched) : null;
  }
  const isClaudeFable = normAgent === "claude" && model.toLowerCase().includes("fable");
  return {
    ...(snapshot.session !== undefined ? { session: snapshot.session } : {}),
    weeklyWindows: isClaudeFable ? [snapshot.weekly, snapshot.fableWeekly] : [snapshot.weekly],
    ...(snapshot.monthly !== undefined ? { monthly: snapshot.monthly } : {}),
  };
}

function pickMostRestrictiveActiveWindow(
  windows: readonly (OrcaQuotaWindow | null | undefined)[],
  nowMs?: number,
): OrcaQuotaWindow | null {
  let best: OrcaQuotaWindow | null = null;
  for (const w of windows) {
    if (!isWindowActive(w, nowMs)) continue;
    if (!best || w.usedPercent > best.usedPercent) best = w;
  }
  return best;
}

export function resolveModelQuotaFromSnapshots(
  agent: string,
  model: string,
  family: string | undefined,
  snapshots: readonly OrcaAgentQuotaSnapshot[],
  nowMs?: number,
): ModelQuotaInfo | undefined {
  const normAgent = normalizeQuotaAgentKey(agent);
  const snap = snapshots.find((s) => normalizeQuotaAgentKey(s.agent) === normAgent && s.status === "ok");
  const source = snap ? selectQuotaPool(normAgent, model, family, snap) : null;
  if (!source) return undefined;
  const sessionWin = isWindowActive(source.session, nowMs) ? source.session : null;
  const weeklyWin = pickMostRestrictiveActiveWindow(source.weeklyWindows, nowMs);
  const monthlyWin = isWindowActive(source.monthly, nowMs) ? source.monthly : null;
  if (!sessionWin && !weeklyWin && !monthlyWin) return undefined;
  const sessionRem = sessionWin ? computeRemainingPctFromUsed(sessionWin.usedPercent) : null;
  const weeklyRem = weeklyWin ? computeRemainingPctFromUsed(weeklyWin.usedPercent) : null;
  const monthlyRem = monthlyWin ? computeRemainingPctFromUsed(monthlyWin.usedPercent) : null;
  return {
    ...(sessionWin && sessionRem ? { sessionRemainingPct: sessionRem.remainingPct, sessionExhausted: sessionRem.exhausted, sessionResetsAt: sessionWin.resetsAt ?? null } : {}),
    ...(weeklyWin && weeklyRem ? { weeklyRemainingPct: weeklyRem.remainingPct, weeklyExhausted: weeklyRem.exhausted, weeklyResetsAt: weeklyWin.resetsAt ?? null } : {}),
    ...(monthlyWin && monthlyRem ? { monthlyRemainingPct: monthlyRem.remainingPct, monthlyExhausted: monthlyRem.exhausted, monthlyResetsAt: monthlyWin.resetsAt ?? null } : {}),
    ...(source.poolLabel ? { poolLabel: source.poolLabel } : {}),
  };
}

export function classifyModelQuota(
  quota: ModelQuotaInfo | undefined,
  threshold: AgentQuotaThreshold,
): ModelQuotaClassification {
  if (!quota) return { state: "healthy" };
  const prefix = quota.poolLabel ? `${quota.poolLabel} ` : "";
  const poolProp = quota.poolLabel ? { poolLabel: quota.poolLabel } : {};
  const exhaustedSpecs: readonly [ModelQuotaWindowKind, string, boolean | undefined, number | undefined][] = [
    ["session", "5h", quota.sessionExhausted, quota.sessionRemainingPct],
    ["weekly", "weekly", quota.weeklyExhausted, quota.weeklyRemainingPct],
    ["monthly", "monthly", quota.monthlyExhausted, quota.monthlyRemainingPct],
  ];
  for (const [window, label, exhausted, remaining] of exhaustedSpecs) {
    if (exhausted || remaining === 0) {
      return {
        state: "exhausted", window, remainingPct: 0, ...poolProp,
        detail: `${prefix}${label} quota exhausted (0%)`, shortHint: "Quota exhausted",
      };
    }
  }
  const violations: Array<{
    readonly window: ModelQuotaWindowKind; readonly label: string;
    readonly shortLabel: string; readonly remaining: number; readonly limit: number;
  }> = [];
  if (threshold.session > 0 && quota.sessionRemainingPct !== undefined && quota.sessionRemainingPct < threshold.session) {
    violations.push({ window: "session", label: "5h", shortLabel: "5h left", remaining: quota.sessionRemainingPct, limit: threshold.session });
  }
  if (threshold.weekly > 0 && quota.weeklyRemainingPct !== undefined && quota.weeklyRemainingPct < threshold.weekly) {
    violations.push({ window: "weekly", label: "weekly", shortLabel: "Weekly left", remaining: quota.weeklyRemainingPct, limit: threshold.weekly });
  }
  if (violations.length === 0) return { state: "healthy" };
  violations.sort((a, b) => a.remaining - b.remaining);
  const worst = violations[0]!;
  return {
    state: "degraded", window: worst.window, remainingPct: worst.remaining, limitPct: worst.limit, ...poolProp,
    detail: `${prefix}${worst.label} left ${worst.remaining}% < ${worst.limit}%`,
    shortHint: `${worst.shortLabel} ${worst.remaining}%, skip preferred`,
  };
}
