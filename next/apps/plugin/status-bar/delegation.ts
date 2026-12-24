import { type ActiveDelegationLeaseView, computeMsUntilQuietWindowStart, computeQuietWindowRemainingMs, isValidIanaTimezone, parseClockMinutes } from "../../../kernel/delegation.js";
import type { PolicyDelegationQuietWindowView } from "../views/policy.js";
import type { DelegationSnapshotView, V1PanelSnapshot } from "../views/snapshot.js";

/** Who decides now, and until when, as far as the last snapshot tells. The clock goes on after it, so the end of a lease is computed here. */
export type StatusBarDelegation =
  | { readonly kind: "delegated_lease"; readonly remainingMs: number; readonly activeLease: ActiveDelegationLeaseView | null; readonly remainingBudget: number | null }
  | { readonly kind: "delegated_quiet_window"; readonly remainingMs: number; readonly quietWindow: PolicyDelegationQuietWindowView }
  | { readonly kind: "online_override"; readonly remainingMs: number }
  | { readonly kind: "online_scheduled"; readonly quietWindow: PolicyDelegationQuietWindowView; readonly msUntilStart: number | null }
  | { readonly kind: "disabled_in_repo" | "delegated_script" | "delegated_other" | "online_script" | "online" };
export type StatusBarDelegationKind = StatusBarDelegation["kind"];

/** Undefined for a text that is no time. */
const timeOf = (text: unknown): number | undefined => { const ms = typeof text === "string" ? Date.parse(text) : Number.NaN; return Number.isNaN(ms) ? undefined : ms; };
const budgetOf = ({ remainingBudget }: DelegationSnapshotView): number | null => (typeof remainingBudget === "number" ? Math.max(0, remainingBudget) : null);
const isOff = (delegation: DelegationSnapshotView | undefined): boolean => delegation?.enabled === false || delegation?.reasonCode === "disabled_in_repo";

/** Without `nowMs`, the answer is for the time of the snapshot. */
export function readDelegation(snap: V1PanelSnapshot, givenMs?: number): StatusBarDelegation {
  const { delegation, presence } = snap, isLive = Number.isFinite(givenMs), nowMs = isLive ? givenMs! : timeOf(snap.refreshedAt) ?? Date.now();
  if (!delegation) return { kind: presence === "resting" ? "delegated_other" : "online" };
  if (isOff(delegation)) return { kind: "disabled_in_repo" };
  const { route } = delegation, lease = readLease(snap, delegation, nowMs, isLive);
  if (lease) return lease;
  if (route === "script_resting") return { kind: "delegated_script" };
  if (route === "script_online") return { kind: "online_script" };
  const { reasonCode, reasonParams, onlineOverrideUntil } = delegation, overrideMs = timeOf(onlineOverrideUntil ?? (reasonCode === "online_override" ? reasonParams?.["expiresAt"] : null)) ?? 0, quietWindow = findQuietWindow(snap);
  if (overrideMs > nowMs) return { kind: "online_override", remainingMs: overrideMs - nowMs };
  if (quietWindow) {
    const remainingMs = computeQuietWindowRemainingMs(nowMs, quietWindow);
    return remainingMs ? { kind: "delegated_quiet_window", remainingMs, quietWindow } : { kind: "online_scheduled", quietWindow, msUntilStart: computeMsUntilQuietWindowStart(nowMs, quietWindow) };
  }
  return { kind: route !== "lease" && route !== "quiet_window" && (delegation.presence ?? presence) === "resting" ? "delegated_other" : "online" };
}

/** An older CLI sends only the time that was left. */
function readLease({ refreshedAt }: V1PanelSnapshot, delegation: DelegationSnapshotView, nowMs: number, isLive: boolean): StatusBarDelegation | null {
  const { activeLease, route, remainingLeaseMs } = delegation, lease = activeLease ?? null;
  if (!lease && route !== "lease") return null;
  const elapsedMs = isLive ? Math.max(0, nowMs - (timeOf(refreshedAt) ?? nowMs)) : 0, remainingMs = lease?.expiresAt ? (timeOf(lease.expiresAt) ?? nowMs) - nowMs : typeof remainingLeaseMs === "number" ? remainingLeaseMs - elapsedMs : 0;
  if (!(remainingMs > 0) || remainingMs === Infinity) return null;
  return lease?.expiresAt ? { kind: "delegated_lease", remainingMs, activeLease: lease, remainingBudget: budgetOf(delegation) ?? Math.max(0, lease.maxDecisions - lease.usedDecisions) } : { kind: "delegated_lease", remainingMs, activeLease: null, remainingBudget: budgetOf(delegation) };
}

function findQuietWindow({ delegation, policy, globalPolicy }: V1PanelSnapshot): PolicyDelegationQuietWindowView | null {
  for (const source of [delegation?.quietWindow, policy?.delegation?.quiet_window, globalPolicy?.delegation?.quiet_window, delegation?.reasonParams]) {
    const found = checkQuietWindow(source);
    if (found) return found;
  }
  return null;
}
function checkQuietWindow(raw: { readonly start?: unknown; readonly end?: unknown; readonly timezone?: unknown } | null | undefined): PolicyDelegationQuietWindowView | null {
  const [start, end, timezone] = [raw?.start, raw?.end, raw?.timezone].map((v) => (typeof v === "string" ? v.trim() : "")) as [string, string, string];
  return start !== end && parseClockMinutes(start) !== null && parseClockMinutes(end) !== null && timezone && isValidIanaTimezone(timezone) ? { start, end, timezone } : null;
}

/** True when a script of the owner tells whether they rest. Only asking it again shows a change. */
export function hasConfiguredDelegationScript(snap: V1PanelSnapshot | null | undefined): boolean {
  const { delegation, policy, globalPolicy } = snap ?? {}, isScript = (v: unknown) => typeof v === "string" && v.trim() !== "";
  if (!delegation) return isScript(policy?.delegation?.script) || isScript(globalPolicy?.delegation?.script);
  return !isOff(delegation) && (delegation.route === "script_resting" || delegation.route === "script_online" || isScript(delegation.script));
}
