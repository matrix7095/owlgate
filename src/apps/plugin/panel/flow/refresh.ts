import { env, plugin, read, set } from "orca";
import { STATUSBAR_SCRIPT_POLL_MS } from "../../status-bar/tick.js";
import { type LocalePreference, m, resolveLocale } from "../../i18n/index.js";
import type { V1PanelSnapshot } from "../../views/snapshot.js";
import { GLOBAL_SCOPE } from "../policy/draft.js";
import { fetchErrorAtom, followStateAtom, liveSnapshotAtom, loadingAtom, previewAtom, refreshingAtom, selectedRepoAtom, staleSnapshotAtom } from "../state/atoms.js";
import { curHost, curLocale, curScope, curSettingsTab, hostSnapshot, isInSettings, messageOf, shownSnapshot } from "../state/reads.js";
import { sequences } from "../state/sequences.js";
import { timers, visibility } from "../state/timers.js";
import { alias, traceSwitch } from "../state/trace.js";
import { applySnapshot } from "./apply-snapshot.js";
import { sinceReceivedMs } from "./countdown.js";
import { syncEmptyPreview } from "./empty-preview.js";
import { asksScript, hasRunningReview, whenDue } from "./keep-alive.js";
import { loadPolicy } from "./scoped-policy.js";
import { loadQuotas, retryModels } from "./settings-data.js";

/** Asks the selected host for a new snapshot. */
const LOADING_DELAY_MS = 150, EVENT_DELAY_MS = 1_500, EVENT_INTERVAL_MS = 6_000;

/** A read that waits, because the owner may still be changing the workspace. */
export interface FollowRead { readonly hostId: string; readonly hostSeq: number; readonly repoRoot: string | null; readonly isSilent: boolean; /** The host change that asked for it still looks for cached data. */ readonly awaitsCache: boolean }
export const followRead = {
  pending: null as FollowRead | null,
  take(): FollowRead | null {
    const { pending } = this;
    timers.follow.stop();
    this.pending = null;
    return pending;
  },
};

/** When a remote host was asked last, and the event that came while the panel was reading. */
const remote = { lastAtMs: 0, waiting: null as { readonly hasChanged: boolean } | null };
function stopRemoteRefresh(): void {
  timers.remoteRefresh.stop();
  remote.waiting = null;
}
export function resetRemoteRefresh(): void {
  stopRemoteRefresh();
  remote.lastAtMs = 0;
}
/** Something happened on a remote host. Many events can come at once, and each read costs a session on the host. */
export function refreshRemoteSoon(expectedHost?: string, hasChanged = false): void {
  const hostId = curHost(), dueInMs = (ms: number) => remote.lastAtMs + ms - Date.now();
  if (!visibility.isVisible() || hostId === "local" || (expectedHost && expectedHost !== hostId) || (!hasChanged && timers.remoteRefresh.isRunning)) return;
  timers.remoteRefresh.start(() => {
    if (!visibility.isVisible() || curHost() !== hostId) return;
    if (read(refreshingAtom)) remote.waiting = { hasChanged: hasChanged || Boolean(remote.waiting?.hasChanged) };
    else void refreshSnapshot(undefined, { isSilent: true });
  }, hasChanged ? Math.max(150, dueInMs(1_000)) : Math.max(EVENT_DELAY_MS, dueInMs(EVENT_INTERVAL_MS)));
}

/** A read that is fast must not flash the loading picture. */
export function showLoadingSoon(id: number, hostId: string): void {
  timers.loading.stop();
  if (hostSnapshot()) return;
  timers.loading.start(() => { if (sequences.snapshot.isNewest(id) && curHost() === hostId && !hostSnapshot()) set(loadingAtom, true); }, LOADING_DELAY_MS);
}
/** Tells the worker which host the panel shows. Its status bar follows. */
export const tellActiveHost = (hostId: string, repoRoot: string | null, followWorkspace?: boolean): void => { void plugin.request("v1.activeHost.set", { hostId, ...(followWorkspace === undefined ? {} : { followWorkspace }), ...(repoRoot ? { repoRoot } : {}) }, { timeoutMs: 3_000 }).catch(() => {}); };

export const tellLocale = (preference: LocalePreference): Promise<unknown> => plugin.request("v1.setLocale", { preference, locale: resolveLocale(preference, env?.locale) }, { timeoutMs: 3_000 }).catch(() => {});

function resultOf(hostId: string, snap: V1PanelSnapshot | null, isObsolete: boolean): string {
  if (isObsolete) return "superseded";
  if (!snap) return "empty";
  if (snap.hostId !== hostId) return "wrong-host";
  return snap.hostError ? "error" : snap.dataStale ? "stale" : "ok";
}
/** The owner pressed the button, so the open settings are read again too. */
async function refreshSettings(snap: V1PanelSnapshot): Promise<void> {
  const scopeKey = curScope();
  syncEmptyPreview({ force: true });
  if (!isInSettings()) return;
  if (scopeKey !== GLOBAL_SCOPE || !snap.globalPolicy) await loadPolicy(scopeKey, { keepsChanges: true, skipsCache: true });
  if (curSettingsTab() === "review") { retryModels(); void loadQuotas(true); }
}

export interface RefreshOptions { /** The owner pressed the button. */ readonly isForced?: boolean; /** The panel shows something already. */ readonly isSilent?: boolean; readonly maxAgeMs?: number }
/** Returns the snapshot, or null when it failed or came too late. Without a project it reads the selected one. */
export async function refreshSnapshot(repo?: string | null, { isForced = false, isSilent = false, maxAgeMs }: RefreshOptions = {}): Promise<V1PanelSnapshot | null> {
  followRead.take();
  const hostId = curHost(), id = sequences.snapshot.next(), startedAt = Date.now(), isRemote = hostId !== "local", isObsolete = () => !sequences.snapshot.isNewest(id) || curHost() !== hostId;
  if (isRemote) {
    stopRemoteRefresh();
    remote.lastAtMs = startedAt;
  }
  set(refreshingAtom, true);
  if (!isSilent && !hostSnapshot()) showLoadingSoon(id, hostId);
  try {
    const repoRoot = repo !== undefined ? repo : read(selectedRepoAtom) || null;
    traceSwitch(hostId, `read #${id} repo=${alias(hostId, repoRoot)} mode=${isForced ? "manual" : isSilent ? "background" : "live"}`);
    const snap = await plugin.request<V1PanelSnapshot | null>("v1.snapshot", {
      hostId, ...(read(followStateAtom) !== "ready" ? { isProbe: true } : {}), ...(repoRoot ? { repoRoot, exactRepo: true } : {}), ...(isForced ? { force: true } : {}), ...(isRemote && repoRoot && !hostSnapshot() ? { previewId: id } : {}), ...(!isForced && maxAgeMs ? { maxAgeMs } : {}),
    }, { timeoutMs: 60_000 });
    traceSwitch(hostId, `reply #${id} ${Date.now() - startedAt}ms result=${resultOf(hostId, snap, isObsolete())}`);
    if (isObsolete()) return null;
    if (!snap || snap.hostId !== hostId) throw new Error(m.notice_load_failed({}, { locale: curLocale() }));
    applySnapshot(snap);
    if (repoRoot && snap.repoRoot !== repoRoot) set(selectedRepoAtom, repoRoot);
    if (isForced) await refreshSettings(snap);
    return snap;
  } catch (err) {
    if (isObsolete()) {
      traceSwitch(hostId, `failed #${id} result=superseded`);
      return null;
    }
    showFailure(hostId, messageOf(err, m.notice_load_failed({}, { locale: curLocale() })), `#${id} ${Date.now() - startedAt}ms`);
    return null;
  } finally {
    if (sequences.snapshot.isNewest(id)) finishRefresh(hostId);
  }
}
function showFailure(hostId: string, message: string, trace: string): void {
  traceSwitch(hostId, `failed ${trace} reason=${/timed? ?out|超时/i.test(message) ? "timeout" : "request"}`);
  if (hostSnapshot()) {
    set(staleSnapshotAtom, true);
    set(liveSnapshotAtom, false);
  }
  set(fetchErrorAtom, message);
}
function finishRefresh(hostId: string): void {
  const { waiting } = remote;
  timers.loading.stop();
  set(loadingAtom, false);
  set(refreshingAtom, false);
  set(previewAtom, null);
  if (!waiting) return;
  stopRemoteRefresh();
  refreshRemoteSoon(hostId, waiting.hasChanged);
}

whenDue(() => {
  const hostId = curHost(), snap = shownSnapshot();
  if (read(refreshingAtom) || followRead.pending) return;
  if (hostId !== "local" || hasRunningReview(snap, hostId) || (asksScript(snap, hostId) && sinceReceivedMs() >= STATUSBAR_SCRIPT_POLL_MS)) void refreshSnapshot(undefined, { isSilent: true });
});
