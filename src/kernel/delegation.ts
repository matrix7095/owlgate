import type {
  DelegationPolicy, DelegationQuietWindow, OwlGatePolicy, OwlGatePolicyOverlay,
} from "../contracts/index.js";
import {
  assessRisk, detectDelegationRelaxation, type GlobMatcher, type L2RuleSet, type RiskAssessment, type RiskChangeType,
} from "./risk.js";

export { detectDelegationRelaxation };

export type EffectivePresenceMode = "online" | "resting";
export const DELEGATION_ROUTE_KINDS = [
  "paused",
  "pep_blocked",
  "lease",
  "script_resting",
  "script_online",
  "quiet_window",
  "default_online",
] as const;

export type DelegationRouteKind = (typeof DELEGATION_ROUTE_KINDS)[number];

const DELEGATION_ROUTE_KIND_SET: ReadonlySet<string> = new Set(DELEGATION_ROUTE_KINDS);

export function isDelegationRouteKind(value: unknown): value is DelegationRouteKind {
  return typeof value === "string" && DELEGATION_ROUTE_KIND_SET.has(value);
}

export function isValidDelegationRouteState(
  presence: unknown,
  route: unknown,
  hasActiveLease: boolean,
): route is DelegationRouteKind {
  if (!isDelegationRouteKind(route)) return false;
  if (presence !== "online" && presence !== "resting") return false;
  switch (route) {
    case "lease":
      return presence === "resting" && hasActiveLease;
    case "script_resting":
    case "quiet_window":
      return presence === "resting";
    case "default_online":
    case "script_online":
      return presence === "online";
    case "paused":
    case "pep_blocked":
      return presence === "online" || hasActiveLease;
  }
}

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
  const deny = (
    blockedBy: NonNullable<DelegationPepResult["blockedBy"]>,
    risk: RiskAssessment,
    reason: string,
    reasonCode: DelegationReasonCode,
    opts?: {
      readonly matchedRuleIds?: readonly string[];
      readonly reasonParams?: Readonly<Record<string, string | number>>;
    },
  ): DelegationPepResult => ({
    allowed: false,
    blockedBy,
    risk,
    matchedRuleIds: opts?.matchedRuleIds ?? [],
    reason,
    reasonCode,
    ...(opts?.reasonParams ? { reasonParams: opts.reasonParams } : {}),
  });
  const canonicalPaths: string[] = [];
  for (const rawPath of input.affectedPaths) {
    const canon = canonicalizeRepoRelativePath(rawPath);
    if (!canon.ok) {
      const invalidRisk: RiskAssessment = {
        tier: "L2",
        deterministicTier: "L2",
        autoDecisionAllowed: false,
        matchedRuleIds: ["L2-INVALID-PATH"],
        reasons: [canon.reason],
      };
      return deny("l2_risk", invalidRisk, `PEP rejected invalid path: ${canon.reason}`, "pep_invalid_path", {
        matchedRuleIds: ["L2-INVALID-PATH"],
        reasonParams: { detail: canon.reason },
      });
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
    return deny("l2_risk", risk, `PEP deterministic block (L2 red line): ${detail}`, "pep_l2_risk", {
      matchedRuleIds: risk.matchedRuleIds,
      reasonParams: { detail },
    });
  }
  if (!cfg.enabled) {
    return deny(
      "disabled",
      risk,
      "Delegation is disabled in this repository (delegation.enabled = false); escalating to human.",
      "disabled_in_repo",
    );
  }
  if (cfg.allowed_paths && cfg.allowed_paths.length > 0 && canonicalPaths.length > 0) {
    const outside = canonicalPaths.filter((norm) => !cfg.allowed_paths!.some((pat) => glob.match(pat, norm)));
    if (outside.length > 0) {
      const paths = outside.slice(0, 3).join(", ");
      return deny("allowed_paths", risk, `PEP blocked: paths outside delegation.allowed_paths (${paths}).`, "pep_outside_allowed_paths", {
        reasonParams: { paths },
      });
    }
  }
  const lease = isLeaseLive(input.activeLease, input.nowMs) ? input.activeLease : null;
  if (lease && lease.usedDecisions >= lease.maxDecisions) {
    return deny(
      "lease_budget",
      risk,
      `Active delegation lease quota exhausted (${lease.usedDecisions}/${lease.maxDecisions}); escalating to human.`,
      "lease_budget_exhausted",
      { reasonParams: { used: lease.usedDecisions, max: lease.maxDecisions } },
    );
  }
  return { allowed: true, blockedBy: null, risk, matchedRuleIds: [], reason: null };
}

export function resolveDelegationRoute(input: DelegationRouteInput): DelegationRouteResult {
  const cfg = resolveDelegationConfig(input.policy);
  const liveLease = isLeaseLive(input.activeLease, input.nowMs) ? input.activeLease : null;
  const remainingLeaseMs = liveLease ? Math.max(0, Date.parse(liveLease.expiresAt) - input.nowMs) : null;
  const remainingBudget = liveLease ? Math.max(0, liveLease.maxDecisions - liveLease.usedDecisions) : null;
  const mk = (
    presence: EffectivePresenceMode,
    route: DelegationRouteKind,
    reason: string,
    reasonCode: DelegationReasonCode,
    allowOracleDecide: boolean,
    opts?: {
      readonly includeLease?: boolean;
      readonly reasonParams?: Readonly<Record<string, string | number>>;
    },
  ): DelegationRouteResult => ({
    presence,
    route,
    reason,
    reasonCode,
    ...(opts?.reasonParams ? { reasonParams: opts.reasonParams } : {}),
    allowOracleDecide,
    activeLease: opts?.includeLease ? liveLease : null,
    remainingLeaseMs: opts?.includeLease ? remainingLeaseMs : null,
    remainingBudget: opts?.includeLease ? remainingBudget : null,
  });

  if (input.paused) {
    return mk(liveLease ? "resting" : "online", "paused", "OwlGate dispatch is paused.", "paused", false, {
      includeLease: true,
    });
  }
  if (input.pep && !input.pep.allowed) {
    return mk(
      liveLease ? "resting" : "online",
      "pep_blocked",
      input.pep.reason ?? "PEP rejected automatic delegation.",
      input.pep.reasonCode ?? "pep_blocked",
      false,
      { includeLease: true, ...(input.pep.reasonParams ? { reasonParams: input.pep.reasonParams } : {}) },
    );
  }
  if (!cfg.enabled) {
    return mk(
      "online",
      "pep_blocked",
      "Delegation is disabled in this repository (delegation.enabled = false).",
      "disabled_in_repo",
      false,
      { includeLease: true },
    );
  }
  if (liveLease) {
    return mk(
      "resting",
      "lease",
      `Matched active delegation lease ${liveLease.leaseId} (remaining quota ${remainingBudget}/${liveLease.maxDecisions}).`,
      "lease_active",
      (remainingBudget ?? 0) > 0,
      {
        includeLease: true,
        reasonParams: { leaseId: liveLease.leaseId, remaining: remainingBudget ?? 0, max: liveLease.maxDecisions },
      },
    );
  }
  const probe = input.scriptProbe;
  if (probe?.ok && (probe.state === "resting" || probe.state === "online")) {
    const resting = probe.state === "resting";
    return mk(
      probe.state,
      resting ? "script_resting" : "script_online",
      probe.reason ? `Custom script selected ${probe.state}: ${probe.reason}` : `Custom script selected ${probe.state} mode.`,
      resting ? "script_resting" : "script_online",
      resting,
      probe.reason ? { reasonParams: { detail: probe.reason } } : undefined,
    );
  }
  if (isWithinQuietWindow(input.nowMs, cfg.quiet_window)) {
    const qw = cfg.quiet_window!;
    return mk(
      "resting",
      "quiet_window",
      `Within default quiet window (${qw.start}-${qw.end} ${qw.timezone}).`,
      "quiet_window",
      true,
      { reasonParams: { start: qw.start, end: qw.end, timezone: qw.timezone } },
    );
  }
  return mk("online", "default_online", "Online; L1 decisions require human confirmation.", "online_default", false);
}
