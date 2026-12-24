import { read } from "orca";
import type { V1PanelSnapshot } from "../../views/snapshot.js";
import { isDelegationScriptPollingActive, STATUSBAR_SCRIPT_POLL_MS } from "../../host-capabilities.js";
import { fetchErrorAtom, staleSnapshotAtom } from "../state/atoms.js";
import { curHost, isHostSnap, isInSettings, shownSnapshot } from "../state/reads.js";
import { timers, visibility } from "../state/timers.js";

/** Reads the host again while the owner looks at the panel. */
const IDLE_MS = 60_000, REMOTE_MS = 15_000, RUNNING_LOCAL_MS = 5_000, RUNNING_REMOTE_MS = 8_000, RETRY_MS = 10_000;
const SLOW_HOST_MS = 6_000;
let everyMs: number | null = null, isBehind: string | null = null, onTick = (): void => {};
export const whenDue = (tick: () => void): void => { onTick = tick; };
/** The host changed while nobody could see the panel. */
export const markBehind = (hostId: string): void => { isBehind = hostId; };

export const hasRunningReview = (snap: V1PanelSnapshot | null, hostId: string): boolean => isHostSnap(snap, hostId) && Boolean(snap.pipelines?.some(({ state }) => state === "running"));
/** A script of the owner decides if the agents may decide alone, so its answer can change at any time. */
export const asksScript = (snap: V1PanelSnapshot | null, hostId: string): boolean => isHostSnap(snap, hostId) && isDelegationScriptPollingActive(snap, Date.now());

function remoteInterval(snap: V1PanelSnapshot | null, isRunning: boolean): number {
  const sessionMs = snap?.dataStale ? undefined : snap?.statusSessionMs, roundTripMs = snap?.connectionStats?.medianRoundTripMs ?? 0;
  if (read(staleSnapshotAtom) || read(fetchErrorAtom)) return RETRY_MS;
  if (isRunning) return sessionMs === undefined || sessionMs >= 3_500 ? RUNNING_REMOTE_MS : sessionMs < 1_000 ? 2_000 : 4_000;
  if (isInSettings()) return IDLE_MS;
  return roundTripMs >= SLOW_HOST_MS ? Math.max(REMOTE_MS, Math.min(IDLE_MS, Math.round(roundTripMs * 3))) : REMOTE_MS;
}
function intervalFor(hostId: string): number | null {
  const snap = shownSnapshot(), isRunning = hasRunningReview(snap, hostId);
  if (hostId !== "local") return remoteInterval(snap, isRunning);
  if (isRunning) return RUNNING_LOCAL_MS;
  return asksScript(snap, hostId) ? STATUSBAR_SCRIPT_POLL_MS + 1_000 : null;
}
export function stopKeepAlive(): void {
  timers.keepAlive.stop();
  everyMs = null;
}
export function syncKeepAlive(isVisible = visibility.isVisible()): void {
  const wantedMs = isVisible ? intervalFor(curHost()) : null;
  if (wantedMs === null) {
    stopKeepAlive();
    return;
  }
  if (isBehind === curHost()) {
    isBehind = null;
    timers.remoteRefresh.start(() => { if (visibility.isVisible()) onTick(); }, 100);
  }
  if (timers.keepAlive.isRunning && everyMs === wantedMs) return;
  timers.keepAlive.repeat(() => {
    if (visibility.isVisible()) onTick();
    else stopKeepAlive();
  }, wantedMs);
  everyMs = wantedMs;
}
