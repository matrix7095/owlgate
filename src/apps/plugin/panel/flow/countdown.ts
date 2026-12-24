import { read, set } from "orca";
import { computeQuietWindowRemainingMs } from "../../../../kernel/delegation.js";
import type { DelegationSnapshotView, V1PanelSnapshot } from "../../views/snapshot.js";
import { clockAtom, staleSnapshotAtom } from "../state/atoms.js";
import { shownSnapshot, snapshotTime } from "../state/reads.js";
import { timers } from "../state/timers.js";

const MINUTE_MS = 60_000;
let receivedAtMs = 0;
export const markReceived = (): void => { receivedAtMs = Date.now(); };
export const sinceReceivedMs = (): number => Date.now() - receivedAtMs;
export const forgetReceived = (): void => { receivedAtMs = 0; };

/** Old CLIs send the window only as a part of the reason. */
function windowInReason({ reasonParams }: DelegationSnapshotView) {
  const { start, end, timezone } = reasonParams ?? {};
  return typeof start === "string" && typeof end === "string" && typeof timezone === "string" ? { start, end, timezone } : null;
}
/** How long the agents may still decide alone. The clock of the host counts, because it can differ from the clock here. */
export function remainingDelegationMs(snap: V1PanelSnapshot | null): number | null {
  const { delegation } = snap ?? {};
  if (!snap || delegation?.presence !== "resting") return null;
  const { route, activeLease, remainingLeaseMs, quietWindow } = delegation, elapsedMs = receivedAtMs > 0 ? Math.max(0, sinceReceivedMs()) : 0, readAt = snapshotTime(snap), hostNow = Number.isFinite(readAt) ? readAt + elapsedMs : Date.now();
  if (route === "lease" || activeLease) {
    const leftMs = Number.isFinite(remainingLeaseMs) ? remainingLeaseMs! - elapsedMs : Date.parse(activeLease?.expiresAt ?? "") - hostNow;
    return leftMs > 0 ? leftMs : null;
  }
  return route === "quiet_window" ? computeQuietWindowRemainingMs(hostNow, quietWindow ?? snap.policy?.delegation?.quiet_window ?? snap.globalPolicy?.delegation?.quiet_window ?? windowInReason(delegation)) : null;
}
/** Draws the panel again each time the shown minutes change. */
export function runClock(snap: V1PanelSnapshot | null, isStale: boolean): void {
  timers.clock.stop();
  if (!snap || isStale || snap.cliMissing || snap.paused) return;
  const leftMs = remainingDelegationMs(snap);
  if (leftMs === null || leftMs <= 0) return;
  timers.clock.start(() => {
    set(clockAtom, read(clockAtom) + 1);
    runClock(shownSnapshot(), read(staleSnapshotAtom));
  }, (leftMs % MINUTE_MS || MINUTE_MS) + 50);
}
