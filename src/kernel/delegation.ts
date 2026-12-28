import type {
  DelegationPolicy, DelegationQuietWindow, OwlGatePolicy, OwlGatePolicyOverlay,
} from "../contracts/index.js";
import { assertNever } from "./assert-never.js";
import { isOnlineOverrideLive, isWithinQuietWindow, type AvailabilityScriptState, type OnlineOverrideView } from "./delegation-time.js";
import {
  assessRisk, detectDelegationRelaxation, type GlobMatcher, type L2RuleSet, type RiskAssessment, type RiskChangeType,
} from "./risk.js";
import { isPlainObject } from "./utils.js";

export * from "./delegation-time.js";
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
    default:
      return assertNever(route, "unexpected DelegationRouteKind");
  }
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
  | "online_override"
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
  readonly unresolvedScope?: boolean;
  readonly nowMs: number;
  readonly paused?: boolean;
  readonly activeLease?: ActiveDelegationLeaseView | null;
  readonly onlineOverride?: OnlineOverrideView | null;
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
  readonly onlineOverrideUntil?: string | null;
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
  const raw: unknown = "delegation" in overlay ? overlay.delegation : undefined;
  if (!isPlainObject(raw)) return [];
  const found: string[] = [];
  for (const key of GLOBAL_ONLY_DELEGATION_KEYS) {
    if (raw[key] !== undefined) found.push(`delegation.${key}`);
  }
  return found;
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
      const invalidMatch = { id: "L2-INVALID-PATH", reason: canon.reason, matchedPaths: [], reviewMode: "block" as const };
      const invalidRisk: RiskAssessment = {
        tier: "L2",
        deterministicTier: "L2",
        autoDecisionAllowed: false,
        reviewBlocking: true,
        matchedRuleIds: ["L2-INVALID-PATH"],
        reasons: [canon.reason],
        matches: [invalidMatch],
        blockingMatches: [invalidMatch],
        warningMatches: [],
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
    return deny("disabled", risk, "Delegation is disabled in this repository (delegation.enabled = false); escalating to human.", "disabled_in_repo");
  }
  if (cfg.allowed_paths && cfg.allowed_paths.length > 0) {
    if (canonicalPaths.length === 0) {
      return deny("allowed_paths", risk, "PEP blocked: delegation.allowed_paths is configured, so affected_paths must be non-empty.", "pep_outside_allowed_paths", { reasonParams: { paths: "(empty)" } });
    }
    const outside = canonicalPaths.filter((norm) => !cfg.allowed_paths!.some((pat) => glob.match(pat, norm)));
    if (outside.length > 0) {
      const paths = outside.slice(0, 3).join(", ");
      return deny("allowed_paths", risk, `PEP blocked: paths outside delegation.allowed_paths (${paths}).`, "pep_outside_allowed_paths", { reasonParams: { paths } });
    }
  }
  const lease = isLeaseLive(input.activeLease, input.nowMs) ? input.activeLease : null;
  if (lease && lease.usedDecisions >= lease.maxDecisions) {
    return deny("lease_budget", risk, `Active delegation lease quota exhausted (${lease.usedDecisions}/${lease.maxDecisions}); escalating to human.`, "lease_budget_exhausted", { reasonParams: { used: lease.usedDecisions, max: lease.maxDecisions } });
  }
  return { allowed: true, blockedBy: null, risk, matchedRuleIds: [], reason: null };
}

interface RouteChoice {
  readonly presence: EffectivePresenceMode; readonly route: DelegationRouteKind; readonly reason: string; readonly reasonCode: DelegationReasonCode;
  readonly params?: Readonly<Record<string, string | number>> | undefined;
  readonly allowOracleDecide?: boolean; readonly showLease?: boolean; readonly onlineUntil?: string;
}

const ONLINE: RouteChoice = { presence: "online", route: "default_online", reason: "Online; L1 decisions require human confirmation.", reasonCode: "online_default" };
const budgetLeft = (lease: ActiveDelegationLeaseView): number => Math.max(0, lease.maxDecisions - lease.usedDecisions);

/** A pause, a failed enforcement check or a disabled policy wins over every reason to delegate. */
function blockedRoute({ paused, pep, policy, unresolvedScope }: DelegationRouteInput, lease: ActiveDelegationLeaseView | null): RouteChoice | null {
  const presence = lease ? "resting" : "online";
  if (paused) return { presence, route: "paused", reason: "OwlGate dispatch is paused.", reasonCode: "paused", showLease: true };
  if (unresolvedScope) return { presence: "online", route: "pep_blocked", reason: "Cannot verify this repository’s delegation scope.", reasonCode: "pep_blocked" };
  if (pep && !pep.allowed) return { presence, route: "pep_blocked", reason: pep.reason ?? "PEP rejected automatic delegation.", reasonCode: pep.reasonCode ?? "pep_blocked", params: pep.reasonParams, showLease: true };
  if (resolveDelegationConfig(policy).enabled) return null;
  return { presence: "online", route: "pep_blocked", reason: "Delegation is disabled in this repository (delegation.enabled = false).", reasonCode: "disabled_in_repo", showLease: true };
}

function leaseRoute(lease: ActiveDelegationLeaseView | null): RouteChoice | null {
  if (!lease) return null;
  const remaining = budgetLeft(lease), { leaseId, maxDecisions: max } = lease;
  return {
    presence: "resting", route: "lease", reason: `Matched active delegation lease ${leaseId} (remaining quota ${remaining}/${max}).`, reasonCode: "lease_active",
    params: { leaseId, remaining, max }, allowOracleDecide: remaining > 0, showLease: true,
  };
}

function overrideRoute({ onlineOverride, nowMs }: DelegationRouteInput): RouteChoice | null {
  if (!onlineOverride || !isOnlineOverrideLive(onlineOverride, nowMs)) return null;
  const { expiresAt } = onlineOverride;
  return { presence: "online", route: "default_online", reason: `Online override active until ${expiresAt}.`, reasonCode: "online_override", params: { expiresAt }, onlineUntil: expiresAt };
}

function scriptRoute(probe: DelegationRouteInput["scriptProbe"]): RouteChoice | null {
  if (!probe?.ok || (probe.state !== "resting" && probe.state !== "online")) return null;
  const { state, reason: detail } = probe, route = state === "resting" ? "script_resting" : "script_online";
  return {
    presence: state, route, reasonCode: route, allowOracleDecide: state === "resting",
    reason: detail ? `Custom script selected ${state}: ${detail}` : `Custom script selected ${state} mode.`, params: detail ? { detail } : undefined,
  };
}

function quietRoute({ policy, nowMs }: DelegationRouteInput): RouteChoice | null {
  const quiet = resolveDelegationConfig(policy).quiet_window;
  if (!quiet || !isWithinQuietWindow(nowMs, quiet)) return null;
  const { start, end, timezone } = quiet;
  return { presence: "resting", route: "quiet_window", reason: `Within default quiet window (${start}-${end} ${timezone}).`, reasonCode: "quiet_window", params: { start, end, timezone }, allowOracleDecide: true };
}

/** Decides who answers a reversible question now. The first route that applies wins. */
export function resolveDelegationRoute(input: DelegationRouteInput): DelegationRouteResult {
  const live = input.activeLease && isLeaseLive(input.activeLease, input.nowMs) ? input.activeLease : null;
  const choice = blockedRoute(input, live) ?? leaseRoute(live) ?? overrideRoute(input) ?? scriptRoute(input.scriptProbe) ?? quietRoute(input)
    ?? ONLINE;
  const lease = choice.showLease ? live : null;
  return {
    presence: choice.presence, route: choice.route, reason: choice.reason, reasonCode: choice.reasonCode,
    ...(choice.params ? { reasonParams: choice.params } : {}),
    allowOracleDecide: choice.allowOracleDecide ?? false,
    activeLease: lease,
    remainingLeaseMs: lease ? Math.max(0, Date.parse(lease.expiresAt) - input.nowMs) : null,
    remainingBudget: lease ? budgetLeft(lease) : null,
    ...(choice.onlineUntil !== undefined ? { onlineOverrideUntil: choice.onlineUntil } : {}),
  };
}
