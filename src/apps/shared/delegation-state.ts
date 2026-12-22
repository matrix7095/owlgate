import { randomUUID } from "node:crypto";
import type { OwlGatePolicy } from "../../contracts/index.js";
import {
  computeQuietWindowRemainingMs, DEFAULT_DELEGATION_TIMEZONE, DEFAULT_DELEGATION_TTL, DEFAULT_MAX_DECISIONS_PER_LEASE,
  isOnlineOverrideLive, ONLINE_OVERRIDE_REPO_PREFIX, onlineOverrideSettingKey, parseDurationMs,
  parseOnlineOverrideSetting, parseUntilMs, resolveDelegationConfig, resolveDelegationRoute,
  type ActiveDelegationLeaseView, type DelegationPepResult, type DelegationReasonCode, type DelegationRouteResult,
  type DelegationScriptProbeResult, type EffectivePresenceMode, type OnlineOverrideView,
} from "../../kernel/delegation.js";
import type { DelegationDecisionRecord, DelegationLeaseRecord, DelegationLeaseScope, StorePort } from "../../ports/store.js";
import { runDelegationScriptProbe, runDelegationScriptProbeSync } from "../../adapters/probe/index.js";

export interface DelegationStatusView {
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
  readonly onlineOverrideUntil?: string | null;
  readonly quietWindow: { readonly start: string; readonly end: string; readonly timezone: string } | null;
  readonly script: string | null;
  readonly scriptProbe: DelegationScriptProbeResult | null;
  readonly pendingDecisions: readonly DelegationDecisionRecord[];
  readonly recentDecisions?: readonly DelegationDecisionRecord[];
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

export const DEFAULT_EMPTY_POLICY: OwlGatePolicy = {
  version: 1,
  roles: { oracle: [], reviewer: [] },
  rules: [{ default: true, then: { action: "review" } }],
};

function readActiveOnlineOverride(
  store: StorePort,
  nowMs: number,
  repo?: string | null,
  cleanupExpired = false,
): OnlineOverrideView | null {
  const keys = repo && repo.trim()
    ? [onlineOverrideSettingKey(repo), onlineOverrideSettingKey(null)]
    : [onlineOverrideSettingKey(null)];
  for (const key of keys) {
    const raw = store.getSetting(key);
    if (!raw) continue;
    const parsed = parseOnlineOverrideSetting(raw);
    if (isOnlineOverrideLive(parsed, nowMs)) return parsed;
    if (cleanupExpired) {
      try { store.deleteSetting(key); } catch {}
    }
  }
  return null;
}

function clearOnlineOverrides(store: StorePort, scopeType: DelegationLeaseScope, repo: string | null): void {
  if (scopeType === "repo") {
    if (repo && repo.trim()) {
      try { store.deleteSetting(onlineOverrideSettingKey(repo)); } catch {}
    }
    return;
  }
  try { store.deleteSetting(onlineOverrideSettingKey(null)); } catch {}
  try {
    for (const entry of store.listSettingsByPrefix(ONLINE_OVERRIDE_REPO_PREFIX)) {
      store.deleteSetting(entry.key);
    }
  } catch {}
}

interface DelegationContext {
  readonly nowMs: number;
  readonly effectivePolicy: OwlGatePolicy;
  readonly cfg: ReturnType<typeof resolveDelegationConfig>;
  readonly paused: boolean;
  readonly activeLease: ActiveDelegationLeaseView | null;
  readonly onlineOverride: OnlineOverrideView | null;
}

function prepareDelegationContext(
  store: StorePort,
  policy: OwlGatePolicy | null,
  repo?: string | null,
  nowMs = Date.now(),
): DelegationContext {
  const effectivePolicy = policy ?? DEFAULT_EMPTY_POLICY;
  const cfg = resolveDelegationConfig(effectivePolicy);
  const paused = store.getSetting("paused") === "1";
  const activeLease = syncPresenceMirror(store, nowMs, repo ?? null);
  const onlineOverride = readActiveOnlineOverride(store, nowMs, repo ?? null, true);
  return { nowMs, effectivePolicy, cfg, paused, activeLease, onlineOverride };
}

function finalizeDelegationStatus(
  store: StorePort,
  ctx: DelegationContext,
  scriptProbe: DelegationScriptProbeResult | null,
  pep: DelegationPepResult | null = null,
): DelegationStatusView {
  const routeRes = resolveDelegationRoute({
    policy: ctx.effectivePolicy,
    nowMs: ctx.nowMs,
    paused: ctx.paused,
    activeLease: ctx.activeLease,
    onlineOverride: ctx.onlineOverride,
    scriptProbe,
    pep,
  });
  return {
    presence: routeRes.presence,
    route: routeRes.route,
    reason: routeRes.reason,
    ...(routeRes.reasonCode ? { reasonCode: routeRes.reasonCode } : {}),
    ...(routeRes.reasonParams ? { reasonParams: routeRes.reasonParams } : {}),
    allowOracleDecide: routeRes.allowOracleDecide,
    enabled: ctx.cfg.enabled,
    activeLease: routeRes.activeLease,
    remainingLeaseMs: routeRes.remainingLeaseMs,
    remainingBudget: routeRes.remainingBudget,
    ...(routeRes.onlineOverrideUntil ? { onlineOverrideUntil: routeRes.onlineOverrideUntil } : {}),
    quietWindow: ctx.cfg.quiet_window,
    script: ctx.cfg.script,
    scriptProbe,
    pendingDecisions: store.listDelegationDecisions({ reviewStatus: "pending", limit: 20 }),
    recentDecisions: store.listDelegationDecisions({ limit: 30 }),
  };
}

/** A forwarded read cannot run policy scripts or synchronize the presence mirror. */
export function readForwardedDelegation(
  store: StorePort,
  policy: OwlGatePolicy | null,
  repo?: string | null,
): DelegationStatusView {
  const nowMs = Date.now(), effectivePolicy = policy ?? DEFAULT_EMPTY_POLICY;
  const cfg = resolveDelegationConfig(effectivePolicy);
  if (cfg.script) throw new Error("Script-based delegation requires regular status");
  const active = store.getActiveDelegationLease(new Date(nowMs).toISOString(), repo ?? null);
  const onlineOverride = readActiveOnlineOverride(store, nowMs, repo ?? null, false);
  return finalizeDelegationStatus(store, {
    nowMs, effectivePolicy, cfg, paused: store.getSetting("paused") === "1", activeLease: active ? toLeaseView(active) : null, onlineOverride,
  }, null);
}

export function syncAndResolveDelegationSync(input: {
  readonly store: StorePort;
  readonly policy: OwlGatePolicy | null;
  readonly repo?: string | null;
  readonly nowMs?: number;
  readonly bypassScriptCache?: boolean;
  readonly env?: NodeJS.ProcessEnv;
}): DelegationStatusView {
  const ctx = prepareDelegationContext(input.store, input.policy, input.repo, input.nowMs);
  const scriptProbe = ctx.cfg.script && !ctx.activeLease && !ctx.onlineOverride && !ctx.paused
    ? runDelegationScriptProbeSync({
      script: ctx.cfg.script,
      nowMs: ctx.nowMs,
      timezone: ctx.cfg.quiet_window?.timezone ?? DEFAULT_DELEGATION_TIMEZONE,
      quietWindow: ctx.cfg.quiet_window,
      repo: input.repo ?? null,
      ...(input.bypassScriptCache ? { bypassCache: true } : {}),
      ...(input.env ? { env: input.env } : {}),
    })
    : null;
  return finalizeDelegationStatus(input.store, ctx, scriptProbe);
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
  const ctx = prepareDelegationContext(input.store, input.policy, input.repo, input.nowMs);
  const scriptProbe = input.runScript !== false && ctx.cfg.script && !ctx.activeLease && !ctx.onlineOverride && !ctx.paused
    ? await runDelegationScriptProbe({
      script: ctx.cfg.script,
      nowMs: ctx.nowMs,
      timezone: ctx.cfg.quiet_window?.timezone ?? DEFAULT_DELEGATION_TIMEZONE,
      quietWindow: ctx.cfg.quiet_window,
      repo: input.repo ?? null,
      bypassCache: input.bypassScriptCache === true,
      ...(input.env ? { env: input.env } : {}),
    })
    : null;
  return finalizeDelegationStatus(input.store, ctx, scriptProbe, input.pep ?? null);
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
  if (!cfg.enabled) {
    return {
      ok: false,
      error: input.scopeType === "repo"
        ? "Delegation is disabled in this repository (delegation.enabled = false)."
        : "Delegation is disabled by policy (delegation.enabled = false).",
    };
  }
  let expiresAtMs: number | null = null;

  if (input.untilClock?.trim()) {
    const tz = cfg.quiet_window?.timezone || DEFAULT_DELEGATION_TIMEZONE;
    expiresAtMs = parseUntilMs(input.untilClock.trim(), tz, nowMs);
    if (expiresAtMs === null) return { ok: false, error: `Invalid --until time "${input.untilClock}" (expected HH:MM).` };
  } else {
    const ttlSpec = input.forDuration?.trim() || cfg.default_lease_ttl || DEFAULT_DELEGATION_TTL;
    const ttlMs = parseDurationMs(ttlSpec);
    if (ttlMs === null) return { ok: false, error: `Invalid lease duration "${ttlSpec}" (expected e.g. 2h, 8h, 30m; at most 36500d).` };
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
  clearOnlineOverrides(input.store, input.scopeType, record.repo);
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

export async function returnOnlineDelegation(input: {
  readonly store: StorePort;
  readonly policy: OwlGatePolicy | null;
  readonly repo?: string | null;
  readonly repoOnly?: boolean;
  readonly forDuration?: string | null;
  readonly untilClock?: string | null;
  readonly nowMs?: number;
  readonly env?: NodeJS.ProcessEnv;
}): Promise<
  | { readonly ok: true; readonly revoked: number; readonly overrideExpiresAt: string | null; readonly state: DelegationStatusView }
  | { readonly ok: false; readonly error: string }
> {
  const nowMs = input.nowMs ?? Date.now();
  const effectivePolicy = input.policy ?? DEFAULT_EMPTY_POLICY;
  const cfg = resolveDelegationConfig(effectivePolicy);
  const repoOnly = input.repoOnly === true;
  if (repoOnly && !input.repo) {
    return { ok: false, error: "Repo scope requires an active repository." };
  }
  let explicitExpiresAtMs: number | null = null;
  if (input.untilClock?.trim()) {
    const tz = cfg.quiet_window?.timezone || DEFAULT_DELEGATION_TIMEZONE;
    explicitExpiresAtMs = parseUntilMs(input.untilClock.trim(), tz, nowMs);
    if (explicitExpiresAtMs === null) {
      return { ok: false, error: `Invalid --until time "${input.untilClock}" (expected HH:MM).` };
    }
  } else if (input.forDuration?.trim()) {
    const ttlMs = parseDurationMs(input.forDuration.trim());
    if (ttlMs === null) {
      return { ok: false, error: `Invalid override duration "${input.forDuration}" (expected e.g. 2h, 8h, 30m; at most 36500d).` };
    }
    explicitExpiresAtMs = nowMs + ttlMs;
  }

  const nowIso = new Date(nowMs).toISOString();
  const { revoked, activeLease } = revokeBoundedDelegationLeases(input.store, repoOnly ? (input.repo ?? null) : null, nowMs);
  const paused = input.store.getSetting("paused") === "1";

  let overrideExpiresAtMs = explicitExpiresAtMs;
  if (overrideExpiresAtMs === null && !activeLease && !paused && cfg.enabled) {
    const probe = cfg.script
      ? await runDelegationScriptProbe({
        script: cfg.script,
        nowMs,
        timezone: cfg.quiet_window?.timezone ?? DEFAULT_DELEGATION_TIMEZONE,
        quietWindow: cfg.quiet_window,
        repo: input.repo ?? null,
        ...(input.env ? { env: input.env } : {}),
      })
      : null;
    const baseRoute = resolveDelegationRoute({
      policy: effectivePolicy,
      nowMs,
      paused,
      activeLease: null,
      onlineOverride: null,
      scriptProbe: probe,
    });
    if (baseRoute.route === "quiet_window" || baseRoute.route === "script_resting") {
      const qwRemMs = computeQuietWindowRemainingMs(nowMs, cfg.quiet_window);
      const defaultTtlMs = parseDurationMs(cfg.default_lease_ttl || DEFAULT_DELEGATION_TTL) ?? 8 * 3_600_000;
      const durMs = baseRoute.route === "quiet_window"
        ? (qwRemMs ?? defaultTtlMs)
        : Math.max(qwRemMs ?? 0, defaultTtlMs);
      overrideExpiresAtMs = nowMs + durMs;
    }
  }

  let overrideExpiresAt: string | null = null;
  if (overrideExpiresAtMs !== null) {
    overrideExpiresAt = new Date(overrideExpiresAtMs).toISOString();
    const override: OnlineOverrideView = {
      scopeType: repoOnly ? "repo" : "global",
      repo: repoOnly ? (input.repo ?? null) : null,
      createdAt: nowIso,
      expiresAt: overrideExpiresAt,
    };
    input.store.setSetting(onlineOverrideSettingKey(repoOnly ? input.repo : null), JSON.stringify(override));
  }

  const state = await syncAndResolveDelegation({
    store: input.store,
    policy: effectivePolicy,
    repo: input.repo ?? null,
    nowMs,
    ...(input.env ? { env: input.env } : {}),
  });
  return { ok: true, revoked, overrideExpiresAt, state };
}
