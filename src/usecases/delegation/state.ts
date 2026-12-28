import type { OwlGatePolicy } from "../../contracts/index.js";
import { runDelegationScriptProbe, runDelegationScriptProbeSync, type RunDelegationScriptOptions } from "../../adapters/probe/index.js";
import {
  DEFAULT_DELEGATION_TIMEZONE, isOnlineOverrideLive, onlineOverrideSettingKey, parseOnlineOverrideSetting, resolveDelegationConfig, resolveDelegationRoute,
  type ActiveDelegationLeaseView, type DelegationPepResult, type DelegationReasonCode, type DelegationRouteResult, type DelegationScriptProbeResult, type EffectivePresenceMode, type OnlineOverrideView,
} from "../../kernel/delegation.js";
import type { DelegationDecisionRecord, DelegationLeaseRecord, StorePort } from "../../ports/store.js";

/** Whether Oracle may decide in place of the owner now, and why. */
export interface DelegationStatusView {
  readonly presence: EffectivePresenceMode; readonly route: DelegationRouteResult["route"];
  readonly reason: string; readonly reasonCode?: DelegationReasonCode; readonly reasonParams?: Readonly<Record<string, string | number>>;
  readonly allowOracleDecide: boolean; readonly enabled: boolean;
  readonly activeLease: ActiveDelegationLeaseView | null; readonly remainingLeaseMs: number | null; readonly remainingBudget: number | null; readonly onlineOverrideUntil?: string | null;
  readonly quietWindow: { readonly start: string; readonly end: string; readonly timezone: string } | null;
  readonly script: string | null; readonly scriptProbe: DelegationScriptProbeResult | null;
  readonly pendingDecisions: readonly DelegationDecisionRecord[]; readonly recentDecisions?: readonly DelegationDecisionRecord[];
}

/** Stands for a policy that cannot be read. It delegates nothing. */
export const DEFAULT_EMPTY_POLICY: OwlGatePolicy = { version: 1, roles: { oracle: [], reviewer: [] }, rules: [{ default: true, then: { action: "review" } }] };

export const toLeaseView = ({ revokedAt: _revoked, ...lease }: DelegationLeaseRecord): ActiveDelegationLeaseView => lease;
const readLease = (store: StorePort, nowMs: number, repo: string | null): ActiveDelegationLeaseView | null => {
  const lease = store.getActiveDelegationLease(new Date(nowMs).toISOString(), repo);
  return lease && toLeaseView(lease);
};
/** Settings that only repeat what the lease table says. Failing to write one changes no answer. */
export const tryWrite = (write: () => void): void => { try { write(); } catch {} };

/** The lease decides who is present. The `presence` setting only repeats it for older readers, so it is corrected on every read. */
export function syncPresenceMirror(store: StorePort, nowMs = Date.now(), repo?: string | null): ActiveDelegationLeaseView | null {
  const lease = readLease(store, nowMs, repo ?? null), expected: EffectivePresenceMode = lease ? "resting" : "online";
  if (store.getSetting("presence") !== expected) tryWrite(() => store.setSetting("presence", expected));
  return lease;
}

/** The time until which the owner said to be back, for this repository or for all. */
function readOnlineOverride(store: StorePort, nowMs: number, repo: string | null, slug: string | null, cleansUp: boolean): OnlineOverrideView | null {
  for (const key of new Set([repo, slug, null].map(onlineOverrideSettingKey))) {
    const raw = store.getSetting(key), override = raw ? parseOnlineOverrideSetting(raw) : null;
    if (isOnlineOverrideLive(override, nowMs)) return override;
    if (raw && cleansUp) tryWrite(() => store.deleteSetting(key));
  }
  return null;
}

interface Facts {
  readonly unresolvedScope: boolean;
  readonly policy: OwlGatePolicy; readonly nowMs: number; readonly repo: string | null; readonly isPaused: boolean;
  readonly lease: ActiveDelegationLeaseView | null; readonly override: OnlineOverrideView | null;
}
export interface DelegationQuery { readonly store: StorePort; readonly policy: OwlGatePolicy | null; readonly repo?: string | null; readonly slug?: string | null; readonly nowMs?: number; readonly bypassScriptCache?: boolean; readonly env?: NodeJS.ProcessEnv }

function gatherFacts({ store, policy, repo = null, slug = repo, nowMs = Date.now() }: DelegationQuery, readOnly = false): Facts {
  const unresolvedScope = repo === null && slug !== null;
  const lookup = readOnly ? readLease : syncPresenceMirror;
  return {
    policy: policy ?? DEFAULT_EMPTY_POLICY, nowMs, repo: slug, unresolvedScope, isPaused: store.getSetting("paused") === "1",
    lease: unresolvedScope ? null : lookup(store, nowMs, repo),
    override: unresolvedScope ? null : readOnlineOverride(store, nowMs, repo, slug, !readOnly),
  };
}

/** The call of the owner's availability script, or null when the policy names none. */
export function probeRequest(q: Pick<DelegationQuery, "bypassScriptCache" | "env">, { policy, nowMs, repo }: Pick<Facts, "policy" | "nowMs" | "repo">): RunDelegationScriptOptions | null {
  const { script, quiet_window: quietWindow } = resolveDelegationConfig(policy);
  if (!script) return null;
  return { script, nowMs, quietWindow, repo, timezone: quietWindow?.timezone ?? DEFAULT_DELEGATION_TIMEZONE, ...(q.bypassScriptCache ? { bypassCache: true } : {}), ...(q.env ? { env: q.env } : {}) };
}
/** The script is asked only when nothing else has decided. */
const openProbe = (q: DelegationQuery, facts: Facts) => (facts.unresolvedScope || facts.lease || facts.override || facts.isPaused ? null : probeRequest(q, facts));

function describe(store: StorePort, { policy, nowMs, isPaused, lease, override, unresolvedScope }: Facts, scriptProbe: DelegationScriptProbeResult | null, pep: DelegationPepResult | null = null): DelegationStatusView {
  const cfg = resolveDelegationConfig(policy), r = resolveDelegationRoute({ policy, nowMs, unresolvedScope, paused: isPaused, activeLease: lease, onlineOverride: override, scriptProbe, pep });
  return {
    presence: r.presence, route: r.route, reason: r.reason, ...(r.reasonCode ? { reasonCode: r.reasonCode } : {}), ...(r.reasonParams ? { reasonParams: r.reasonParams } : {}),
    allowOracleDecide: r.allowOracleDecide, enabled: cfg.enabled, activeLease: r.activeLease, remainingLeaseMs: r.remainingLeaseMs, remainingBudget: r.remainingBudget,
    ...(r.onlineOverrideUntil ? { onlineOverrideUntil: r.onlineOverrideUntil } : {}), quietWindow: cfg.quiet_window, script: cfg.script, scriptProbe,
    pendingDecisions: store.listDelegationDecisions({ reviewStatus: "pending", limit: 20 }), recentDecisions: store.listDelegationDecisions({ limit: 30 }),
  };
}

/** The state for another host that asked for it. This read writes nothing and runs no script. */
export function readForwardedDelegation(store: StorePort, policy: OwlGatePolicy | null, repo: string | null = null, slug = repo): DelegationStatusView {
  const facts = gatherFacts({ store, policy, repo, slug }, true);
  if (!facts.unresolvedScope && resolveDelegationConfig(facts.policy).script) throw new Error("Script-based delegation requires regular status");
  return describe(store, facts, null);
}

export function syncAndResolveDelegationSync(q: DelegationQuery): DelegationStatusView {
  const facts = gatherFacts(q), probe = openProbe(q, facts);
  return describe(q.store, facts, probe && runDelegationScriptProbeSync(probe));
}

export async function syncAndResolveDelegation(q: DelegationQuery & { readonly pep?: DelegationPepResult | null; readonly runScript?: boolean }): Promise<DelegationStatusView> {
  const facts = gatherFacts(q), probe = q.runScript === false ? null : openProbe(q, facts);
  return describe(q.store, facts, probe && await runDelegationScriptProbe(probe), q.pep);
}
