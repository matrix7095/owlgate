import { env, read } from "orca";
import { formatCompactRemainingMs } from "../../../../kernel/delegation.js";
import { compareSemver } from "../../../../kernel/utils.js";
import { formatLocalHostLabel, type LocalePreference, m, type SupportedLocale } from "../../i18n/index.js";
import { syncBadge } from "../../sync-state.js";
import type { HostOptionView, V1PanelSnapshot } from "../../views/snapshot.js";
import { remainingDelegationMs } from "../flow/countdown.js";
import type { Tone } from "../format/status.js";
import { clockAtom, fetchErrorAtom, liveSnapshotAtom, loadingAtom, pendingActionAtom, refreshingAtom, scopedLoadingAtom } from "../state/atoms.js";
import { curHost, curLocale, curLocalePref, hostSnapshot, isSnapshotOld, listedHosts } from "../state/reads.js";

/** What every part of the panel needs to know about the selected host. */
export interface CliView { /** It works, but there is a newer one. */ readonly isOld: boolean; readonly isNewer: boolean; /** An install cannot start now. */ readonly isLocked: boolean; /** The version that belongs to this plugin. */ readonly wanted: string | null }
export interface HostView {
  readonly locale: SupportedLocale; readonly localePref: LocalePreference; readonly isDark: boolean;
  readonly hostId: string; readonly label: string; readonly host: HostOptionView | undefined; readonly hosts: readonly HostOptionView[];
  readonly snap: V1PanelSnapshot | null; readonly cli: CliView; readonly fetchError: string | null;
  readonly isLoading: boolean; readonly isRefreshing: boolean; readonly isStale: boolean; /** The host gave good data, so it can be changed too. */ readonly isReady: boolean;
  /** The action that runs now. */ readonly pending: string | null; readonly isBusy: boolean; /** The settings cannot be changed now. */ readonly isLocked: boolean;
  /** The agents may decide alone now. */ readonly isResting: boolean;
}

function readCli(snap: V1PanelSnapshot | null, host: HostOptionView | undefined, isStale: boolean): CliView {
  const wanted = snap?.pluginVersion ?? null, installed = snap?.cliMissing ? null : snap?.cliVersion, order = wanted && installed ? compareSemver(wanted, installed) : 0;
  const isUnusable = Boolean(snap && !snap.cliMissing && !snap.dataStale && snap.hostError && snap.cliUpdateAvailable), isOld = isUnusable || order > 0;
  // A CLI that is too old makes every snapshot stale, and only an install repairs that.
  const canRepair = Boolean(snap && !read(refreshingAtom) && read(liveSnapshotAtom) && (snap.cliMissing || (isOld && host?.reachable !== false && !host?.stale)));
  return { isOld, isNewer: order < 0, isLocked: read(pendingActionAtom) !== null || (isStale && !canRepair), wanted };
}
export function readHostView(): HostView {
  // The time that is left changes without a new snapshot.
  read(clockAtom);
  const hostId = curHost(), snap = hostSnapshot(), locale = curLocale(), listed = listedHosts(), host = listed.find((entry) => entry.hostId === hostId), isStale = isSnapshotOld(), isReady = Boolean(snap && !snap.cliMissing && !snap.hostError && !isStale), pending = read(pendingActionAtom), isBusy = pending !== null;
  const label = host ? formatLocalHostLabel(host.hostId, host.label, locale) : hostId === "local" ? m.common_local({}, { locale }) : hostId.replace(/^env:/, "");
  return {
    locale, localePref: curLocalePref(), isDark: env?.theme?.colorScheme !== "light", hostId, label, host, hosts: host ? listed : [{ hostId, label, kind: hostId === "local" ? "local" : "environment", reachable: true, stale: false }, ...listed],
    snap, cli: readCli(snap, host, isStale), fetchError: read(fetchErrorAtom), isLoading: read(loadingAtom) && !snap, isRefreshing: read(refreshingAtom), isStale, isReady,
    pending, isBusy, isLocked: isBusy || !isReady || read(scopedLoadingAtom), isResting: (snap?.delegation?.presence ?? snap?.presence) === "resting",
  };
}

export const platformOf = ({ snap, host }: HostView): string | null => snap?.connectionStats?.platform ?? host?.platform ?? null;

export interface HeaderStatus { readonly tone: Tone; readonly text: string; /** The text changes each minute, so the row must not depend on its length. */ readonly hasClock?: boolean }
export function readHeaderStatus({ locale, snap, host, fetchError, isLoading, isRefreshing, isStale, isResting }: HostView): HeaderStatus {
  const lo = { locale };
  if (!snap) return isLoading || isRefreshing || !fetchError ? { tone: "neutral", text: m.header_status_connecting({}, lo) } : syncBadge(locale, host, fetchError, false);
  if (snap.cliMissing) return { tone: "warning", text: m.header_status_disconnected({}, lo) };
  if (isRefreshing || isStale || snap.hostError) return syncBadge(locale, host, fetchError ?? snap.hostError, isRefreshing);
  if (snap.paused) return { tone: "warning", text: m.header_status_paused({}, lo) };
  if (!isResting) return { tone: "success", text: m.header_status_active({}, lo) };
  const rem = formatCompactRemainingMs(remainingDelegationMs(snap));
  return { tone: "success", text: rem ? m.header_status_delegated_rem({ rem }, lo) : m.header_status_delegated({}, lo), hasClock: Boolean(rem) };
}
