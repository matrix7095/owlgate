import { randomUUID } from "node:crypto";
import type { OwlGatePolicy } from "../../contracts/index.js";
import { runDelegationScriptProbe } from "../../adapters/probe/index.js";
import {
  computeQuietWindowRemainingMs, DEFAULT_DELEGATION_TIMEZONE, DEFAULT_DELEGATION_TTL, DEFAULT_MAX_DECISIONS_PER_LEASE, ONLINE_OVERRIDE_REPO_PREFIX, onlineOverrideSettingKey,
  parseDurationMs, parseUntilMs, resolveDelegationConfig, resolveDelegationRoute, type ActiveDelegationLeaseView, type OnlineOverrideView,
} from "../../kernel/delegation.js";
import type { DelegationLeaseRecord, DelegationLeaseScope, StorePort } from "../../ports/store.js";
import { DEFAULT_EMPTY_POLICY, probeRequest, syncAndResolveDelegation, syncPresenceMirror, toLeaseView, tryWrite, type DelegationStatusView } from "./state.js";

/** The owner hands decisions over for a time, and takes them back. */
type Failed = { readonly ok: false; readonly error: string };
type Config = ReturnType<typeof resolveDelegationConfig>;
const failed = (error: string): Failed => ({ ok: false, error });
const FALLBACK_REST_MS = 8 * 3_600_000;

interface ExpirySpec { readonly untilClock?: string | null; readonly nowMs: number; readonly cfg: Config; readonly what: "lease" | "override"; readonly duration: string | null | undefined }
/** Null when neither a clock time nor a duration was given. */
function readExpiry({ untilClock, nowMs, cfg, what, duration }: ExpirySpec): { readonly ok: true; readonly atMs: number | null } | Failed {
  if (untilClock?.trim()) {
    const atMs = parseUntilMs(untilClock.trim(), cfg.quiet_window?.timezone || DEFAULT_DELEGATION_TIMEZONE, nowMs);
    return atMs === null ? failed(`Invalid --until time "${untilClock}" (expected HH:MM).`) : { ok: true, atMs };
  }
  if (!duration) return { ok: true, atMs: null };
  const lastsMs = parseDurationMs(duration.trim());
  return lastsMs === null ? failed(`Invalid ${what} duration "${duration}" (expected e.g. 2h, 8h, 30m; at most 36500d).`) : { ok: true, atMs: nowMs + lastsMs };
}

interface LeaseTerms { readonly scopeType: DelegationLeaseScope; readonly repo: string | null; readonly forDuration?: string | null; readonly untilClock?: string | null; readonly maxDecisions?: number | null }

export function grantBoundedDelegationLease(
  { store, policy, nowMs = Date.now(), ...terms }: LeaseTerms & { readonly store: StorePort; readonly policy: OwlGatePolicy | null; readonly nowMs?: number },
): { readonly ok: true; readonly lease: ActiveDelegationLeaseView } | Failed {
  const cfg = resolveDelegationConfig(policy), isRepo = terms.scopeType === "repo", repo = isRepo ? terms.repo : null;
  if (!cfg.enabled) return failed(`Delegation is disabled ${isRepo ? "in this repository" : "by policy"} (delegation.enabled = false).`);
  const expiry = readExpiry({ ...terms, nowMs, cfg, what: "lease", duration: terms.forDuration?.trim() || cfg.default_lease_ttl || DEFAULT_DELEGATION_TTL });
  if (!expiry.ok) return expiry;
  const maxDecisions = Math.floor(terms.maxDecisions ?? cfg.max_decisions_per_lease ?? DEFAULT_MAX_DECISIONS_PER_LEASE);
  if (!Number.isFinite(maxDecisions) || maxDecisions < 1) return failed(`Invalid maxDecisions "${terms.maxDecisions}" (must be >= 1).`);
  if (isRepo && !repo) return failed("Repo scope lease requires an active repository.");

  const grantedAt = new Date(nowMs).toISOString();
  const lease: DelegationLeaseRecord = {
    leaseId: `lease-${randomUUID().slice(0, 8)}`, scopeType: terms.scopeType, repo, maxDecisions, usedDecisions: 0, grantedAt, expiresAt: new Date(expiry.atMs!).toISOString(), revokedAt: null,
  };
  store.revokeActiveDelegationLeases(grantedAt, repo);
  store.grantDelegationLease(lease);
  clearOnlineOverrides(store, isRepo, repo);
  syncPresenceMirror(store, nowMs, repo);
  return { ok: true, lease: toLeaseView(lease) };
}

/** A new lease means that the owner left again. A lease for all repositories ends the return to any of them. */
function clearOnlineOverrides(store: StorePort, isRepo: boolean, repo: string | null): void {
  if (isRepo) {
    if (repo?.trim()) tryWrite(() => store.deleteSetting(onlineOverrideSettingKey(repo)));
    return;
  }
  tryWrite(() => store.deleteSetting(onlineOverrideSettingKey(null)));
  tryWrite(() => { for (const { key } of store.listSettingsByPrefix(ONLINE_OVERRIDE_REPO_PREFIX)) store.deleteSetting(key); });
}

export function revokeBoundedDelegationLeases(store: StorePort, repo: string | null = null, nowMs = Date.now()): { readonly revoked: number; readonly activeLease: ActiveDelegationLeaseView | null } {
  const revoked = store.revokeActiveDelegationLeases(new Date(nowMs).toISOString(), repo);
  return { revoked, activeLease: syncPresenceMirror(store, nowMs, repo) };
}

export interface ReturnOnline {
  readonly store: StorePort; readonly policy: OwlGatePolicy | null; readonly repo?: string | null; readonly slug?: string | null; readonly repoOnly?: boolean;
  readonly forDuration?: string | null; readonly untilClock?: string | null; readonly nowMs?: number; readonly env?: NodeJS.ProcessEnv;
}

/** Ends the lease. If the policy would still count the owner as resting now, an override holds until that time is over. */
export async function returnOnlineDelegation(
  { store, policy: given, repo = null, slug = repo, repoOnly = false, nowMs = Date.now(), forDuration, untilClock, env }: ReturnOnline,
): Promise<{ readonly ok: true; readonly revoked: number; readonly overrideExpiresAt: string | null; readonly state: DelegationStatusView } | Failed> {
  const policy = given ?? DEFAULT_EMPTY_POLICY, cfg = resolveDelegationConfig(policy), envOpt = env ? { env } : {}, scopeRepo = repoOnly ? repo : null;
  if (repoOnly && !repo) return failed("Repo scope requires an active repository.");
  const asked = readExpiry({ ...(untilClock ? { untilClock } : {}), nowMs, cfg, what: "override", duration: forDuration?.trim() ? forDuration : null });
  if (!asked.ok) return asked;
  const { revoked, activeLease } = revokeBoundedDelegationLeases(store, scopeRepo, nowMs), isPaused = store.getSetting("paused") === "1";
  const untilMs = asked.atMs ?? (activeLease || isPaused || !cfg.enabled ? null : await restEndsAt({ policy, cfg, nowMs, repo: slug, ...envOpt }));
  const overrideExpiresAt = untilMs === null ? null : new Date(untilMs).toISOString();
  if (overrideExpiresAt) {
    const override: OnlineOverrideView = { scopeType: repoOnly ? "repo" : "global", repo: scopeRepo, createdAt: new Date(nowMs).toISOString(), expiresAt: overrideExpiresAt };
    store.setSetting(onlineOverrideSettingKey(scopeRepo), JSON.stringify(override));
  }
  return { ok: true, revoked, overrideExpiresAt, state: await syncAndResolveDelegation({ store, policy, repo, slug, nowMs, ...envOpt }) };
}

/** When the rest ends that the quiet window or the owner's script reports now. Null when neither does. */
async function restEndsAt({ policy, cfg, nowMs, repo, env }: { readonly policy: OwlGatePolicy; readonly cfg: Config; readonly nowMs: number; readonly repo: string | null; readonly env?: NodeJS.ProcessEnv }): Promise<number | null> {
  const probe = probeRequest(env ? { env } : {}, { policy, nowMs, repo });
  const { route } = resolveDelegationRoute({ policy, nowMs, paused: false, activeLease: null, onlineOverride: null, scriptProbe: probe && await runDelegationScriptProbe(probe) });
  if (route !== "quiet_window" && route !== "script_resting") return null;
  const windowMs = computeQuietWindowRemainingMs(nowMs, cfg.quiet_window), defaultMs = parseDurationMs(cfg.default_lease_ttl || DEFAULT_DELEGATION_TTL) ?? FALLBACK_REST_MS;
  return nowMs + (route === "quiet_window" ? windowMs ?? defaultMs : Math.max(windowMs ?? 0, defaultMs));
}
