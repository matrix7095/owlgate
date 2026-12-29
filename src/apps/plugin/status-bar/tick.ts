import type { V1PanelSnapshot } from "../views/snapshot.js";
import { hasConfiguredDelegationScript, readDelegation, type StatusBarDelegation, type StatusBarDelegationKind } from "./delegation.js";

/** When the text in the status bar will be wrong next, so that it is drawn again just then. */
export interface StatusBarTickPlan { readonly kind: StatusBarDelegationKind | null; /** Null when only a new snapshot can change the text. */ readonly delayMs: number | null; /** The owner's script has to be asked again too. */ readonly refreshScript?: boolean }

const MINUTE_MS = 60_000, MARGIN_MS = 50, MAX_WAIT_MS = 300_000;
export const STATUSBAR_SCRIPT_POLL_MS = 60_000;
const SCRIPT_WAIT_MS = STATUSBAR_SCRIPT_POLL_MS + MARGIN_MS;

const untilNextMinute = (remainingMs: number): number => (remainingMs % MINUTE_MS || MINUTE_MS) + MARGIN_MS;

function delayFor(state: StatusBarDelegation): number | null {
  if (state.kind === "delegated_lease" || state.kind === "delegated_quiet_window") return untilNextMinute(state.remainingMs);
  if (state.kind === "online_override" || state.kind === "lease_requires_renewal") return Math.min(MAX_WAIT_MS, state.remainingMs + MARGIN_MS);
  return state.kind === "online_scheduled" && state.msUntilStart ? Math.min(MAX_WAIT_MS, state.msUntilStart + MARGIN_MS) : null;
}

export function computeNextStatusBarTick(snap: V1PanelSnapshot | null, nowMs: number): StatusBarTickPlan {
  if (!snap || !Number.isFinite(nowMs) || snap.cliMissing || snap.dataStale || snap.paused || snap.hosts.find(({ hostId }) => hostId === snap.hostId)?.stale) return { kind: null, delayMs: null };
  const state = readDelegation(snap, nowMs), { kind } = state, delayMs = delayFor(state);
  // The script counts only where nothing stronger than it has decided.
  const asksScript = kind === "delegated_script" || kind === "online_script" || (hasConfiguredDelegationScript(snap) && (kind === "online" || (delayMs !== null && (kind === "delegated_quiet_window" || kind === "online_scheduled"))));
  return asksScript ? { kind, delayMs: Math.min(delayMs ?? SCRIPT_WAIT_MS, SCRIPT_WAIT_MS), refreshScript: true } : { kind, delayMs };
}
export const isDelegationScriptPollingActive = (snap: V1PanelSnapshot | null | undefined, nowMs: number): boolean => computeNextStatusBarTick(snap ?? null, nowMs).refreshScript === true;
