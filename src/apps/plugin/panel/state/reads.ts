import { atom, env, read, set } from "orca";
import { isLocalePreference, type LocalePreference, resolveLocale, type SupportedLocale } from "../../i18n/index.js";
import { calibrateCachedSnapshot, isPluginVersionMismatched } from "../../snapshot-persist.js";
import { isValidPanelSnap } from "../../views/checks.js";
import type { HostOptionView, V1PanelSnapshot } from "../../views/snapshot.js";
import { GLOBAL_SCOPE, type ScopedPolicyEntry } from "../policy/draft.js";
import type { TimelineScope } from "../timeline/scope.js";
import { knownHostsAtom, localePrefAtom, overlaySnapshotAtom, selectedHostAtom, selectedRepoAtom, settingsScopeAtom, settingsTabAtom, snapshotAtom, staleSnapshotAtom, storedSnapshotAtom, tabAtom, timelineScopeAtom } from "./atoms.js";

/** After this time a snapshot is read again. */
export const FRESH_MS = 45_000;

// A storage notification from the worker must not move an open, dirty editor.
const panelHost = atom<string | null>(null);
export const curHost = (): string => read(panelHost) ?? (read(selectedHostAtom) || "local");
export function selectHost(hostId: string): void {
  set(panelHost, hostId);
  if (read(selectedHostAtom) !== hostId) set(selectedHostAtom, hostId);
}
export const curScope = (): string => read(settingsScopeAtom) || GLOBAL_SCOPE;
export const curTab = (): "timeline" | "settings" => (read(tabAtom) === "settings" ? "settings" : "timeline");
export const isInSettings = (): boolean => curTab() === "settings";
export const curSettingsTab = (): "review" | "system" => (read(settingsTabAtom) === "system" ? "system" : "review");
export function curTimelineScope(): TimelineScope {
  const scope = read(timelineScopeAtom);
  return scope === "project" || scope === "host" ? scope : "worktree";
}
export function curLocalePref(): LocalePreference {
  const preference = read(localePrefAtom);
  return isLocalePreference(preference) ? preference : "auto";
}
export const curLocale = (): SupportedLocale => resolveLocale(curLocalePref(), env?.locale);

type MaybeSnap = V1PanelSnapshot | null | undefined;
export const isHostSnap = (snap: MaybeSnap, hostId: string): snap is V1PanelSnapshot => isValidPanelSnap(snap) && (!snap.hostId || snap.hostId === hostId);
/** True when the host itself gave the data and nothing is missing. */
export const isGoodSnap = (snap: MaybeSnap): snap is V1PanelSnapshot => isValidPanelSnap(snap) && !snap.cliMissing && !snap.dataStale && !snap.hostError;
/** When the host answered. Not a number when that is not known. */
export const snapshotTime = ({ lastSuccessAt, refreshedAt }: Pick<V1PanelSnapshot, "lastSuccessAt" | "refreshedAt">): number => Date.parse(lastSuccessAt ?? refreshedAt ?? "");
export function isFresh(atMs: number | null | undefined, ttlMs = FRESH_MS): boolean {
  const ageMs = Date.now() - (atMs ?? NaN);
  return ageMs >= 0 && ageMs < ttlMs;
}

/** What the panel showed before it was closed. Large lists are not in it. */
export function readStoredSnapshot(): V1PanelSnapshot | null {
  const stored = read(storedSnapshotAtom);
  return isValidPanelSnap(stored) && !isPluginVersionMismatched(stored) ? { ...calibrateCachedSnapshot(stored), persistPruned: true } : null;
}
export function shownSnapshot(): V1PanelSnapshot | null {
  const overlay = read(overlaySnapshotAtom), memory = read(snapshotAtom), stored = memory ? null : readStoredSnapshot();
  if (isValidPanelSnap(overlay)) return overlay;
  if (memory) return isValidPanelSnap(memory.value) ? memory.value : null;
  return isHostSnap(stored, curHost()) ? stored : null;
}
/** The shown snapshot, if it is about the selected host. */
export function hostSnapshot(): V1PanelSnapshot | null {
  const snap = shownSnapshot();
  return isHostSnap(snap, curHost()) ? snap : null;
}
export function listedHosts(): readonly HostOptionView[] {
  const hosts = hostSnapshot()?.hosts;
  return hosts?.length ? hosts : read(knownHostsAtom);
}
/** The panel shows data that the host did not just give. */
export function isSnapshotOld(): boolean {
  const snap = hostSnapshot(), hostId = curHost();
  return Boolean(read(staleSnapshotAtom) || (!snap?.cliMissing && (snap?.dataStale || snap?.persistPruned || listedHosts().find((host) => host.hostId === hostId)?.stale)));
}
/** The project that the timeline and most actions are about. Empty when there is none. */
export const curRepo = (): string => read(selectedRepoAtom) || hostSnapshot()?.repoRoot || "";
export const isScopedPolicy = (entry: ScopedPolicyEntry | null, hostId: string, scopeKey: string): entry is ScopedPolicyEntry => entry?.hostId === hostId && entry.scopeKey === scopeKey;
export const messageOf = (err: unknown, fallback: string): string => (err instanceof Error ? err.message : fallback);
