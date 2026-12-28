import { compact, finiteOf, stringOf, textOf } from "../../kernel/compact.js";
import { computeRemainingPctFromUsed } from "../../kernel/quota.js";
import { isPlainObject } from "../../kernel/utils.js";
import type { OrcaAgentQuotaSnapshot, OrcaQuotaPool, OrcaQuotaWindow } from "../../ports/orca.js";
import { parseReply } from "./replies.js";

const DAY_MINUTES = 24 * 60;
const PROVIDER_ALIASES: Readonly<Record<string, string>> = { opencodego: "opencode", "opencode-go": "opencode" };

function parseWindow(raw: unknown): OrcaQuotaWindow | null {
  const used = isPlainObject(raw) ? finiteOf(raw["usedPercent"]) : undefined;
  if (!isPlainObject(raw) || used === undefined) return null;
  return compact({ remainingPct: computeRemainingPctFromUsed(used).remainingPct, usedPercent: used, windowMinutes: finiteOf(raw["windowMinutes"]), resetsAt: finiteOf(raw["resetsAt"]) ?? null });
}

const POOLS = [
  { poolId: "gemini", label: "Gemini", owns: (id: string, group: string) => id.startsWith("gemini-") || group.includes("gemini") },
  { poolId: "3p", label: "Claude/GPT", owns: (id: string, group: string) => id.startsWith("3p-") || group.includes("claude") || group.includes("gpt") },
] as const;

function periodOf(id: string, minutes: number | null | undefined): "weekly" | "session" | null {
  if (id.includes("weekly") || (minutes ?? 0) >= DAY_MINUTES) return "weekly";
  return id.includes("5h") || id.includes("session") || (minutes ?? 0) > 0 ? "session" : null;
}

/** Antigravity reports its limits as a flat list of buckets for two groups of models. */
function parseAntigravityPools(raw: unknown): readonly OrcaQuotaPool[] {
  const buckets = (Array.isArray(raw) ? raw.filter(isPlainObject) : []).flatMap((bucket) => {
    const window = parseWindow(bucket), id = stringOf(bucket["id"])?.toLowerCase() ?? "", group = stringOf(bucket["group"])?.toLowerCase() ?? "";
    return window ? [{ window, period: periodOf(id, window.windowMinutes), pool: POOLS.find((p) => p.owns(id, group)) }] : [];
  });
  return POOLS.flatMap((pool) => {
    const own = buckets.filter((b) => b.pool === pool), last = (period: string) => own.findLast((b) => b.period === period)?.window ?? null;
    return own.length > 0 ? [{ poolId: pool.poolId, label: pool.label, session: last("session"), weekly: last("weekly") }] : [];
  });
}

function parseProvider(key: string, entry: Record<string, unknown>): OrcaAgentQuotaSnapshot {
  const name = (textOf(entry["provider"]) ?? key.trim()).toLowerCase(), agent = PROVIDER_ALIASES[name] ?? name, { status, usageMetadata } = entry;
  const pools = agent === "antigravity" ? parseAntigravityPools(entry["buckets"]) : [];
  return compact({
    agent, status: status === "ok" || status === "error" ? status : "unavailable", failureKind: isPlainObject(usageMetadata) ? textOf(usageMetadata["failureKind"]) : undefined,
    session: parseWindow(entry["session"]), weekly: parseWindow(entry["weekly"]), fableWeekly: (agent === "claude" && parseWindow(entry["fableWeekly"])) || undefined,
    monthly: parseWindow(entry["monthly"]), pools: pools.length > 0 ? pools : undefined, updatedAt: finiteOf(entry["updatedAt"]) ?? null,
  });
}

/** `orca account list --json`. The first entry of an agent counts. */
export function parseOrcaRateLimits(jsonRaw: string): readonly OrcaAgentQuotaSnapshot[] {
  return readRateLimits(jsonRaw) ?? [];
}

/** A failed account read has no snapshot. An empty rateLimits object is a snapshot. */
export function readRateLimits(jsonRaw: string): readonly OrcaAgentQuotaSnapshot[] | null {
  let limits: unknown;
  try {
    const { ok, result } = parseReply(jsonRaw);
    limits = ok ? result?.["rateLimits"] : null;
  } catch { return null; }
  if (!isPlainObject(limits)) return null;
  const byAgent = new Map<string, OrcaAgentQuotaSnapshot>();
  for (const [key, entry] of Object.entries(limits)) {
    if (!isPlainObject(entry) || (typeof entry["provider"] !== "string" && typeof entry["status"] !== "string")) continue;
    const parsed = parseProvider(key, entry);
    if (parsed.agent && !byAgent.has(parsed.agent)) byAgent.set(parsed.agent, parsed);
  }
  return [...byAgent.values()];
}
