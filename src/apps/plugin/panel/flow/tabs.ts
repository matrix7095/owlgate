import { read, set } from "orca";
import { canonicalizeScopeKey, GLOBAL_SCOPE, sameScopePath } from "../policy/draft.js";
import { activeWorktreeAtom, CLOSED_PICKER, conflictAtom, customTimezoneAtom, draftAtom, followStateAtom, followWorkspaceAtom, noticeAtom, pendingHostAtom, pendingScopeAtom, pickerAtom, settingsScopeAtom, settingsTabAtom, tabAtom } from "../state/atoms.js";
import { curHost, curScope, hostSnapshot, isSnapshotOld } from "../state/reads.js";
import { sequences } from "../state/sequences.js";
import { visibility } from "../state/timers.js";
import { dropDraft, hasChanges, readEditedPolicy } from "./draft.js";
import { syncEmptyPreview } from "./empty-preview.js";
import { syncKeepAlive } from "./keep-alive.js";
import { tellActiveHost } from "./refresh.js";
import { closeReviewDrawer } from "./review-drawer.js";
import { showKnownPolicy } from "./scoped-policy.js";
import { loadSettingsData } from "./settings-data.js";
import { followWorkspaceNow, resumeFollowing, switchHost } from "./switch-host.js";

/** Moves between the parts of the panel. Changes that are not saved are never lost without a question. */

/** A receipt belongs to what the owner just did. A warning stays. */
function dropReceipt(): void {
  const notice = read(noticeAtom);
  if (notice && !notice.title && (notice.tone === "success" || notice.tone === "neutral") && !read(conflictAtom)) set(noticeAtom, null);
}
/** The settings open for the project of the workspace in front. */
function scopeForSettings(): string {
  const scopeKey = curScope(), snap = hostSnapshot(), active = read(activeWorktreeAtom), path = active?.hostId === curHost() ? active.repoRoot || active.path : "";
  if (scopeKey === GLOBAL_SCOPE || read(draftAtom).dirty || !snap || !path || snap.hiddenRepoPaths?.some((hidden) => sameScopePath(hidden, path))) return scopeKey;
  const wanted = canonicalizeScopeKey(path, snap.repos ?? [], snap.hiddenRepoPaths);
  if (wanted === GLOBAL_SCOPE || sameScopePath(wanted, scopeKey)) return scopeKey;
  set(settingsScopeAtom, wanted);
  set(pendingScopeAtom, null);
  return wanted;
}
export function openTab(tab: "timeline" | "settings"): void {
  closeReviewDrawer();
  dropReceipt();
  set(tabAtom, tab);
  if (visibility.atom) syncKeepAlive();
  if (tab === "timeline") {
    set(pickerAtom, CLOSED_PICKER);
    set(pendingScopeAtom, null);
    syncEmptyPreview();
    return;
  }
  const scopeKey = scopeForSettings();
  if (!hasChanges(scopeKey)) showKnownPolicy(curHost(), scopeKey, hostSnapshot(), { keepsChanges: true });
  loadSettingsData();
}
export function openSettingsTab(tab: "review" | "system"): void {
  dropReceipt();
  set(settingsTabAtom, tab);
  loadSettingsData();
}

export function openScope(scopeKey: string): void {
  const snap = hostSnapshot();
  dropReceipt();
  set(pendingScopeAtom, null);
  set(conflictAtom, null);
  set(settingsScopeAtom, scopeKey);
  dropDraft();
  set(pickerAtom, CLOSED_PICKER);
  set(customTimezoneAtom, false);
  showKnownPolicy(curHost(), scopeKey, isSnapshotOld() ? null : snap);
  resumeFollowing();
}
export function chooseScope(scopeKey: string): void {
  const { scopeKey: shown, isDirty } = readEditedPolicy();
  if (scopeKey === shown) return;
  if (isDirty) set(pendingScopeAtom, scopeKey);
  else openScope(scopeKey);
}

export function pinHost(hostId: string): void {
  set(pendingHostAtom, null);
  set(followWorkspaceAtom, false);
  set(followStateAtom, "ready");
  if (hostId === curHost()) { sequences.workspace.next(); tellActiveHost(hostId, null, false); }
  else void switchHost({ hostId, isAuto: false });
}
export function chooseHost(hostId: string): void {
  if (hostId === curHost() || !read(draftAtom).dirty) {
    pinHost(hostId);
    return;
  }
  set(pendingScopeAtom, null);
  set(pendingHostAtom, hostId);
}
export function followWorkspace(): void {
  set(pendingHostAtom, null);
  set(followWorkspaceAtom, true);
  tellActiveHost(curHost(), null, true);
  void followWorkspaceNow();
}
