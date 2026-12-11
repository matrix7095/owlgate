import type {
  DelegationPolicy, DelegationQuietWindow, OwlGatePolicy, OwlGatePolicyOverlay,
} from "../contracts/index.js";
import {
  assessRisk, detectDelegationRelaxation, type GlobMatcher, type L2RuleSet, type RiskAssessment, type RiskChangeType,
} from "./risk.js";

export { detectDelegationRelaxation };

export type EffectivePresenceMode = "online" | "resting";
export type DelegationRouteKind =
  | "paused"
  | "pep_blocked"
  | "lease"
  | "script_resting"
  | "script_online"
  | "quiet_window"
  | "default_online";

export type AvailabilityScriptState = "online" | "resting" | "default";

export interface ParsedScriptAvailability {
  readonly state: AvailabilityScriptState;
  readonly reason: string | null;
}

export interface DelegationScriptProbeResult {
  readonly ok: boolean;
  readonly state?: AvailabilityScriptState;
  readonly reason?: string | null;
  readonly error?: string;
  readonly durationMs?: number;
}

export interface ResolvedDelegationConfig {
  readonly enabled: boolean;
  readonly quiet_window: DelegationQuietWindow | null;
  readonly script: string | null;
  readonly default_lease_ttl: string;
  readonly max_decisions_per_lease: number;
  readonly allowed_paths: readonly string[] | null;
}

export interface ActiveDelegationLeaseView {
  readonly leaseId: string;
  readonly scopeType: "repo" | "global";
  readonly repo: string | null;
  readonly maxDecisions: number;
  readonly usedDecisions: number;
  readonly grantedAt: string;
  readonly expiresAt: string;
}

export interface DelegationPepInput {
  readonly policy: OwlGatePolicy;
  readonly affectedPaths: readonly string[];
  readonly commands?: readonly string[];
  readonly changeTypes?: readonly RiskChangeType[];
  readonly activeLease?: ActiveDelegationLeaseView | null;
  readonly nowMs: number;
}

export type DelegationReasonCode =
  | "pep_invalid_path"
  | "pep_l2_risk"
  | "disabled_in_repo"
  | "pep_outside_allowed_paths"
  | "lease_budget_exhausted"
  | "paused"
  | "pep_blocked"
  | "lease_active"
  | "script_resting"
  | "script_online"
  | "quiet_window"
  | "online_default";

export interface DelegationPepResult {
  readonly allowed: boolean;
  readonly reason: string | null;
  readonly reasonCode?: DelegationReasonCode;
  readonly reasonParams?: Readonly<Record<string, string | number>>;
  readonly risk: RiskAssessment;
  readonly matchedRuleIds: readonly string[];
  readonly blockedBy: "disabled" | "l2_risk" | "allowed_paths" | "lease_budget" | null;
}

export interface DelegationRouteInput {
  readonly policy: OwlGatePolicy;
  readonly nowMs: number;
  readonly paused?: boolean;
  readonly activeLease?: ActiveDelegationLeaseView | null;
  readonly scriptProbe?: DelegationScriptProbeResult | null;
  readonly pep?: DelegationPepResult | null;
}

export interface DelegationRouteResult {
  readonly presence: EffectivePresenceMode;
  readonly route: DelegationRouteKind;
  readonly reason: string;
  readonly reasonCode?: DelegationReasonCode;
  readonly reasonParams?: Readonly<Record<string, string | number>>;
  readonly allowOracleDecide: boolean;
  readonly activeLease: ActiveDelegationLeaseView | null;
  readonly remainingLeaseMs: number | null;
  readonly remainingBudget: number | null;
}

export const DEFAULT_DELEGATION_TTL = "8h";
export const DEFAULT_MAX_DECISIONS_PER_LEASE = 5;
export const GLOBAL_ONLY_DELEGATION_KEYS = [
  "quiet_window",
  "script",
  "default_lease_ttl",
  "max_decisions_per_lease",
] as const;

export function resolveDelegationConfig(policy: OwlGatePolicy | null | undefined): ResolvedDelegationConfig {
  const d: DelegationPolicy | undefined = policy?.delegation;
  const rawScript = typeof d?.script === "string" ? d.script.trim() : "";
  return {
    enabled: d?.enabled !== false,
    quiet_window: d?.quiet_window ? { ...d.quiet_window } : null,
    script: rawScript.length > 0 ? rawScript : null,
    default_lease_ttl: d?.default_lease_ttl?.trim() || DEFAULT_DELEGATION_TTL,
    max_decisions_per_lease: d?.max_decisions_per_lease ?? DEFAULT_MAX_DECISIONS_PER_LEASE,
    allowed_paths: Array.isArray(d?.allowed_paths) && d.allowed_paths.length > 0 ? [...d.allowed_paths] : null,
  };
}

export function findForbiddenRepoDelegationKeys(overlay: OwlGatePolicyOverlay | Record<string, unknown>): readonly string[] {
  const raw = (overlay as { delegation?: unknown }).delegation;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return [];
  const d = raw as Record<string, unknown>;
  const found: string[] = [];
  for (const key of GLOBAL_ONLY_DELEGATION_KEYS) {
    if (d[key] !== undefined) found.push(`delegation.${key}`);
  }
  return found;
}

export function parseDurationMs(spec: string): number | null {
  const m = /^(\d+)\s*(s|m|h|d)$/i.exec(spec.trim());
  if (!m) return null;
  const value = Number.parseInt(m[1]!, 10);
  if (!Number.isFinite(value) || value <= 0) return null;
  const unit = m[2]!.toLowerCase();
  const mult = unit === "s" ? 1_000 : unit === "m" ? 60_000 : unit === "h" ? 3_600_000 : 86_400_000;
  return value * mult;
}

export function isValidIanaTimezone(timezone: string): boolean {
  const tz = timezone.trim();
  if (!tz) return false;
  try {
    new Intl.DateTimeFormat("en-GB", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export function parseClockMinutes(hhmm: string): number | null {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(hhmm.trim());
  if (!m) return null;
  return Number.parseInt(m[1]!, 10) * 60 + Number.parseInt(m[2]!, 10);
}

export function getMinutesInTimezone(nowMs: number, timezone: string): number {
  const safeTz = isValidIanaTimezone(timezone) ? timezone.trim() : "UTC";
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: safeTz, hour: "2-digit", minute: "2-digit", hour12: false,
  }).formatToParts(new Date(nowMs));
  const hour = Number.parseInt(parts.find((p) => p.type === "hour")?.value ?? "0", 10) % 24;
  const minute = Number.parseInt(parts.find((p) => p.type === "minute")?.value ?? "0", 10);
  return hour * 60 + minute;
}

export function isWithinQuietWindow(nowMs: number, window: DelegationQuietWindow | null | undefined): boolean {
  if (!window) return false;
  const start = parseClockMinutes(window.start);
  const end = parseClockMinutes(window.end);
  if (start === null || end === null || start === end) return false;
  const current = getMinutesInTimezone(nowMs, window.timezone);
  return start < end ? current >= start && current < end : current >= start || current < end;
}

export function parseUntilMs(hhmm: string, timezone: string, nowMs: number): number | null {
  const targetMin = parseClockMinutes(hhmm);
  if (targetMin === null || !isValidIanaTimezone(timezone)) return null;
  const safeTz = timezone.trim();
  const baseMin = getMinutesInTimezone(nowMs, safeTz);
  const approxDeltaMin = targetMin > baseMin ? targetMin - baseMin : 24 * 60 - baseMin + targetMin;
  const approxMs = Math.floor(nowMs / 60_000) * 60_000 + approxDeltaMin * 60_000;
  for (let offsetMin = -180; offsetMin <= 180; offsetMin += 1) {
    const cand = approxMs + offsetMin * 60_000;
    if (cand <= nowMs) continue;
    if (getMinutesInTimezone(cand, safeTz) === targetMin) return cand;
  }
  return approxMs > nowMs ? approxMs : nowMs + 60_000;
}

export function parseAvailabilityScriptOutput(stdout: string): ParsedScriptAvailability | null {
  const lines = stdout.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const last = lines.at(-1);
  if (!last) return null;
  const lower = last.toLowerCase();
  if (lower === "online" || lower === "resting" || lower === "default") {
    return { state: lower, reason: null };
  }
  try {
    const parsed = JSON.parse(last) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const obj = parsed as Record<string, unknown>;
    const rawState = typeof obj["state"] === "string" ? obj["state"].trim().toLowerCase() : "";
    if (rawState !== "online" && rawState !== "resting" && rawState !== "default") return null;
    const reason = typeof obj["reason"] === "string" && obj["reason"].trim() ? obj["reason"].trim() : null;
    return { state: rawState, reason };
  } catch {
    return null;
  }
}

export function isLeaseLive(lease: ActiveDelegationLeaseView | null | undefined, nowMs: number): lease is ActiveDelegationLeaseView {
  if (!lease) return false;
  const expMs = Date.parse(lease.expiresAt);
  return Number.isFinite(expMs) && expMs > nowMs;
}

export function canonicalizeRepoRelativePath(raw: string): { readonly ok: true; readonly path: string } | { readonly ok: false; readonly reason: string } {
  const trimmed = raw.trim();
  if (!trimmed) return { ok: false, reason: "empty path" };
  if (trimmed.includes("\0")) return { ok: false, reason: "path contains NUL byte" };
  const slashNorm = trimmed.replace(/\\/g, "/");
  if (slashNorm.startsWith("/") || /^[A-Za-z]:\//.test(slashNorm)) {
    return { ok: false, reason: `absolute path is not allowed: "${raw}"` };
  }
  const stack: string[] = [];
  for (const part of slashNorm.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") {
      if (stack.length === 0) return { ok: false, reason: `path escapes repository root: "${raw}"` };
      stack.pop();
      continue;
    }
    stack.push(part);
  }
  if (stack.length === 0) return { ok: false, reason: `ambiguous repository root path: "${raw}"` };
  return { ok: true, path: stack.join("/") };
}

export function evaluateDelegationPep(
  input: DelegationPepInput,
  l2Rules: L2RuleSet,
  glob: GlobMatcher,
): DelegationPepResult {
  const cfg = resolveDelegationConfig(input.policy);
  const canonicalPaths: string[] = [];
  for (const rawPath of input.affectedPaths) {
    const canon = canonicalizeRepoRelativePath(rawPath);
    if (!canon.ok) {
      return {
        allowed: false,
        blockedBy: "l2_risk",
        risk: { tier: "L2", deterministicTier: "L2", autoDecisionAllowed: false, matchedRuleIds: ["L2-INVALID-PATH"], reasons: [canon.reason] },
        matchedRuleIds: ["L2-INVALID-PATH"],
        reason: `PEP rejected invalid path: ${canon.reason}`,
        reasonCode: "pep_invalid_path",
        reasonParams: { detail: canon.reason },
      };
    }
    canonicalPaths.push(canon.path);
  }
  const risk = assessRisk(
    {
      changedPaths: canonicalPaths,
      ...(input.commands ? { commands: input.commands } : {}),
      ...(input.changeTypes ? { changeTypes: input.changeTypes } : {}),
    },
    l2Rules,
    glob,
  );
  if (risk.tier === "L2") {
    const detail = risk.reasons.join("; ");
    return {
      allowed: false,
      blockedBy: "l2_risk",
      risk,
      matchedRuleIds: risk.matchedRuleIds,
      reason: `PEP deterministic block (L2 red line): ${detail}`,
      reasonCode: "pep_l2_risk",
      reasonParams: { detail },
    };
  }
  if (!cfg.enabled) {
    return {
      allowed: false,
      blockedBy: "disabled",
      risk,
      matchedRuleIds: [],
      reason: "Delegation is disabled in this repository (delegation.enabled = false); escalating to human.",
      reasonCode: "disabled_in_repo",
    };
  }
  if (cfg.allowed_paths && cfg.allowed_paths.length > 0 && canonicalPaths.length > 0) {
    const outside = canonicalPaths.filter((norm) => !cfg.allowed_paths!.some((pat) => glob.match(pat, norm)));
    if (outside.length > 0) {
      const paths = outside.slice(0, 3).join(", ");
      return {
        allowed: false,
        blockedBy: "allowed_paths",
        risk,
        matchedRuleIds: [],
        reason: `PEP blocked: paths outside delegation.allowed_paths (${paths}).`,
        reasonCode: "pep_outside_allowed_paths",
        reasonParams: { paths },
      };
    }
  }
  const lease = isLeaseLive(input.activeLease, input.nowMs) ? input.activeLease : null;
  if (lease && lease.usedDecisions >= lease.maxDecisions) {
    return {
      allowed: false,
      blockedBy: "lease_budget",
      risk,
      matchedRuleIds: [],
      reason: `Active delegation lease quota exhausted (${lease.usedDecisions}/${lease.maxDecisions}); escalating to human.`,
      reasonCode: "lease_budget_exhausted",
      reasonParams: { used: lease.usedDecisions, max: lease.maxDecisions },
    };
  }
  return { allowed: true, blockedBy: null, risk, matchedRuleIds: [], reason: null };
}

export function resolveDelegationRoute(input: DelegationRouteInput): DelegationRouteResult {
  const cfg = resolveDelegationConfig(input.policy);
  const liveLease = isLeaseLive(input.activeLease, input.nowMs) ? input.activeLease : null;
  const remainingLeaseMs = liveLease ? Math.max(0, Date.parse(liveLease.expiresAt) - input.nowMs) : null;
  const remainingBudget = liveLease ? Math.max(0, liveLease.maxDecisions - liveLease.usedDecisions) : null;

  if (input.paused) {
    return {
      presence: liveLease ? "resting" : "online",
      route: "paused",
      reason: "OwlGate dispatch is paused.",
      reasonCode: "paused",
      allowOracleDecide: false,
      activeLease: liveLease,
      remainingLeaseMs,
      remainingBudget,
    };
  }
  if (input.pep && !input.pep.allowed) {
    return {
      presence: liveLease ? "resting" : "online",
      route: "pep_blocked",
      reason: input.pep.reason ?? "PEP rejected automatic delegation.",
      reasonCode: input.pep.reasonCode ?? "pep_blocked",
      ...(input.pep.reasonParams ? { reasonParams: input.pep.reasonParams } : {}),
      allowOracleDecide: false,
      activeLease: liveLease,
      remainingLeaseMs,
      remainingBudget,
    };
  }
  if (!cfg.enabled) {
    return {
      presence: "online",
      route: "pep_blocked",
      reason: "Delegation is disabled in this repository (delegation.enabled = false).",
      reasonCode: "disabled_in_repo",
      allowOracleDecide: false,
      activeLease: liveLease,
      remainingLeaseMs,
      remainingBudget,
    };
  }
  if (liveLease) {
    return {
      presence: "resting",
      route: "lease",
      reason: `Matched active delegation lease ${liveLease.leaseId} (remaining quota ${remainingBudget}/${liveLease.maxDecisions}).`,
      reasonCode: "lease_active",
      reasonParams: { leaseId: liveLease.leaseId, remaining: remainingBudget ?? 0, max: liveLease.maxDecisions },
      allowOracleDecide: (remainingBudget ?? 0) > 0,
      activeLease: liveLease,
      remainingLeaseMs,
      remainingBudget,
    };
  }
  const probe = input.scriptProbe;
  if (probe?.ok && probe.state === "resting") {
    return {
      presence: "resting",
      route: "script_resting",
      reason: probe.reason ? `Custom script selected resting: ${probe.reason}` : "Custom script selected resting mode.",
      reasonCode: "script_resting",
      ...(probe.reason ? { reasonParams: { detail: probe.reason } } : {}),
      allowOracleDecide: true,
      activeLease: null,
      remainingLeaseMs: null,
      remainingBudget: null,
    };
  }
  if (probe?.ok && probe.state === "online") {
    return {
      presence: "online",
      route: "script_online",
      reason: probe.reason ? `Custom script selected online: ${probe.reason}` : "Custom script selected online mode.",
      reasonCode: "script_online",
      ...(probe.reason ? { reasonParams: { detail: probe.reason } } : {}),
      allowOracleDecide: false,
      activeLease: null,
      remainingLeaseMs: null,
      remainingBudget: null,
    };
  }
  if (isWithinQuietWindow(input.nowMs, cfg.quiet_window)) {
    return {
      presence: "resting",
      route: "quiet_window",
      reason: `Within default quiet window (${cfg.quiet_window!.start}-${cfg.quiet_window!.end} ${cfg.quiet_window!.timezone}).`,
      reasonCode: "quiet_window",
      reasonParams: { start: cfg.quiet_window!.start, end: cfg.quiet_window!.end, timezone: cfg.quiet_window!.timezone },
      allowOracleDecide: true,
      activeLease: null,
      remainingLeaseMs: null,
      remainingBudget: null,
    };
  }
  return {
    presence: "online",
    route: "default_online",
    reason: "Online; L1 decisions require human confirmation.",
    reasonCode: "online_default",
    allowOracleDecide: false,
    activeLease: null,
    remainingLeaseMs: null,
    remainingBudget: null,
  };
}
