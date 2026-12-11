import { randomUUID } from "node:crypto";
import type { OwlGatePolicy } from "../../contracts/index.js";
import {
  DEFAULT_DELEGATION_TTL, DEFAULT_MAX_DECISIONS_PER_LEASE, parseDurationMs, parseUntilMs,
  resolveDelegationConfig, resolveDelegationRoute,
  type ActiveDelegationLeaseView, type DelegationPepResult, type DelegationReasonCode, type DelegationRouteResult,
  type DelegationScriptProbeResult, type EffectivePresenceMode,
} from "../../kernel/delegation.js";
import type { DelegationDecisionRecord, DelegationLeaseRecord, DelegationLeaseScope, StorePort } from "../../ports/store.js";
import { runDelegationScriptProbe, runDelegationScriptProbeSync } from "../../adapters/probe/index.js";

export interface DelegationStatusView {
  readonly supported: true;
  readonly presence: EffectivePresenceMode;
  readonly route: DelegationRouteResult["route"];
  readonly reason: string;
  readonly reasonCode?: DelegationReasonCode;
  readonly reasonParams?: Readonly<Record<string, string | number>>;
  readonly allowOracleDecide: boolean;
  readonly enabled: boolean;
  readonly activeLease: ActiveDelegationLeaseView | null;
  readonly remainingLeaseMs: number | null;
  readonly remainingBudget: number | null;
  readonly quietWindow: { readonly start: string; readonly end: string; readonly timezone: string } | null;
  readonly script: string | null;
  readonly scriptProbe: DelegationScriptProbeResult | null;
  readonly pendingDecisions: readonly DelegationDecisionRecord[];
}

const toLeaseView = (r: DelegationLeaseRecord): ActiveDelegationLeaseView => ({
  leaseId: r.leaseId, scopeType: r.scopeType, repo: r.repo,
  maxDecisions: r.maxDecisions, usedDecisions: r.usedDecisions,
  grantedAt: r.grantedAt, expiresAt: r.expiresAt,
});

/**
 * Single source of truth for effective presence (Oracle plan P1):
 * - Reads active unexpired lease from `delegation_leases`.
 * - Clears any stale or pre-upgrade legacy `settings.presence = "resting"` row to `"online"` when no live lease exists.
 * - Keeps `settings.presence` synced to `"resting"` strictly while a live lease exists.
 */
export function syncPresenceMirror(
  store: StorePort,
  nowMs = Date.now(),
  repo?: string | null,
): ActiveDelegationLeaseView | null {
  const nowIso = new Date(nowMs).toISOString();
  const active = store.getActiveDelegationLease(nowIso, repo ?? null);
  const mirror = store.getSetting("presence");
  const expected: EffectivePresenceMode = active ? "resting" : "online";
  if (mirror !== expected) {
    try { store.setSetting("presence", expected); } catch {}
  }
  return active ? toLeaseView(active) : null;
}

export function syncAndResolveDelegationSync(input: {
  readonly store: StorePort;
  readonly policy: OwlGatePolicy | null;
  readonly repo?: string | null;
  readonly nowMs?: number;
  readonly env?: NodeJS.ProcessEnv;
}): DelegationStatusView {
  const nowMs = input.nowMs ?? Date.now();
  const effectivePolicy: OwlGatePolicy = input.policy ?? {
    version: 1,
    roles: { oracle: [], reviewer: [] },
    rules: [{ default: true, then: { action: "review" } }],
  };
  const cfg = resolveDelegationConfig(effectivePolicy);
  const paused = input.store.getSetting("paused") === "1";
  const activeLease = syncPresenceMirror(input.store, nowMs, input.repo ?? null);
  const scriptProbe = cfg.script && !activeLease && !paused
    ? runDelegationScriptProbeSync({
      script: cfg.script,
      nowMs,
      timezone: cfg.quiet_window?.timezone ?? "UTC",
      repo: input.repo ?? null,
      ...(input.env ? { env: input.env } : {}),
    })
    : null;
  const routeRes = resolveDelegationRoute({
    policy: effectivePolicy,
    nowMs,
    paused,
    activeLease,
    scriptProbe,
  });
  const pendingDecisions = input.store.listDelegationDecisions({ reviewStatus: "pending", limit: 20 });
  return {
    supported: true,
    presence: routeRes.presence,
    route: routeRes.route,
    reason: routeRes.reason,
    ...(routeRes.reasonCode ? { reasonCode: routeRes.reasonCode } : {}),
    ...(routeRes.reasonParams ? { reasonParams: routeRes.reasonParams } : {}),
    allowOracleDecide: routeRes.allowOracleDecide,
    enabled: cfg.enabled,
    activeLease: routeRes.activeLease,
    remainingLeaseMs: routeRes.remainingLeaseMs,
    remainingBudget: routeRes.remainingBudget,
    quietWindow: cfg.quiet_window,
    script: cfg.script,
    scriptProbe,
    pendingDecisions,
  };
}

export async function syncAndResolveDelegation(input: {
  readonly store: StorePort;
  readonly policy: OwlGatePolicy;
  readonly repo?: string | null;
  readonly nowMs?: number;
  readonly pep?: DelegationPepResult | null;
  readonly runScript?: boolean;
  readonly bypassScriptCache?: boolean;
  readonly env?: NodeJS.ProcessEnv;
}): Promise<DelegationStatusView> {
  const nowMs = input.nowMs ?? Date.now();
  const cfg = resolveDelegationConfig(input.policy);
  const paused = input.store.getSetting("paused") === "1";
  const activeLease = syncPresenceMirror(input.store, nowMs, input.repo ?? null);

  let scriptProbe: DelegationScriptProbeResult | null = null;
  if (input.runScript !== false && cfg.script && !activeLease && !paused) {
    scriptProbe = await runDelegationScriptProbe({
      script: cfg.script,
      nowMs,
      timezone: cfg.quiet_window?.timezone ?? "UTC",
      repo: input.repo ?? null,
      bypassCache: input.bypassScriptCache === true,
      ...(input.env ? { env: input.env } : {}),
    });
  }

  const routeRes = resolveDelegationRoute({
    policy: input.policy,
    nowMs,
    paused,
    activeLease,
    scriptProbe,
    pep: input.pep ?? null,
  });

  const pendingDecisions = input.store.listDelegationDecisions({ reviewStatus: "pending", limit: 20 });

  return {
    supported: true,
    presence: routeRes.presence,
    route: routeRes.route,
    reason: routeRes.reason,
    ...(routeRes.reasonCode ? { reasonCode: routeRes.reasonCode } : {}),
    ...(routeRes.reasonParams ? { reasonParams: routeRes.reasonParams } : {}),
    allowOracleDecide: routeRes.allowOracleDecide,
    enabled: cfg.enabled,
    activeLease: routeRes.activeLease,
    remainingLeaseMs: routeRes.remainingLeaseMs,
    remainingBudget: routeRes.remainingBudget,
    quietWindow: cfg.quiet_window,
    script: cfg.script,
    scriptProbe,
    pendingDecisions,
  };
}

export function grantBoundedDelegationLease(input: {
  readonly store: StorePort;
  readonly policy: OwlGatePolicy | null;
  readonly scopeType: DelegationLeaseScope;
  readonly repo: string | null;
  readonly forDuration?: string | null;
  readonly untilClock?: string | null;
  readonly maxDecisions?: number | null;
  readonly nowMs?: number;
}): { readonly ok: true; readonly lease: ActiveDelegationLeaseView } | { readonly ok: false; readonly error: string } {
  const nowMs = input.nowMs ?? Date.now();
  const cfg = resolveDelegationConfig(input.policy);
  let expiresAtMs: number | null = null;

  if (input.untilClock?.trim()) {
    const tz = cfg.quiet_window?.timezone || "Asia/Shanghai";
    expiresAtMs = parseUntilMs(input.untilClock.trim(), tz, nowMs);
    if (expiresAtMs === null) return { ok: false, error: `Invalid --until time "${input.untilClock}" (expected HH:MM).` };
  } else {
    const ttlSpec = input.forDuration?.trim() || cfg.default_lease_ttl || DEFAULT_DELEGATION_TTL;
    const ttlMs = parseDurationMs(ttlSpec);
    if (ttlMs === null) return { ok: false, error: `Invalid lease duration "${ttlSpec}" (expected e.g. 2h, 8h, 30m).` };
    expiresAtMs = nowMs + ttlMs;
  }

  const maxDecisions = input.maxDecisions !== undefined && input.maxDecisions !== null
    ? Math.floor(input.maxDecisions)
    : cfg.max_decisions_per_lease ?? DEFAULT_MAX_DECISIONS_PER_LEASE;
  if (!Number.isFinite(maxDecisions) || maxDecisions < 1) {
    return { ok: false, error: `Invalid maxDecisions "${input.maxDecisions}" (must be >= 1).` };
  }
  if (input.scopeType === "repo" && !input.repo) {
    return { ok: false, error: "Repo scope lease requires an active repository." };
  }

  const nowIso = new Date(nowMs).toISOString();
  input.store.revokeActiveDelegationLeases(nowIso, input.scopeType === "repo" ? input.repo : null);
  const record: DelegationLeaseRecord = {
    leaseId: `lease-${randomUUID().slice(0, 8)}`,
    scopeType: input.scopeType,
    repo: input.scopeType === "repo" ? input.repo : null,
    maxDecisions,
    usedDecisions: 0,
    grantedAt: nowIso,
    expiresAt: new Date(expiresAtMs).toISOString(),
    revokedAt: null,
  };
  input.store.grantDelegationLease(record);
  syncPresenceMirror(input.store, nowMs, record.repo);
  return { ok: true, lease: toLeaseView(record) };
}

export function revokeBoundedDelegationLeases(
  store: StorePort,
  repo?: string | null,
  nowMs = Date.now(),
): { readonly revoked: number; readonly activeLease: ActiveDelegationLeaseView | null } {
  const nowIso = new Date(nowMs).toISOString();
  const revoked = store.revokeActiveDelegationLeases(nowIso, repo ?? null);
  const activeLease = syncPresenceMirror(store, nowMs, repo ?? null);
  return { revoked, activeLease };
}
