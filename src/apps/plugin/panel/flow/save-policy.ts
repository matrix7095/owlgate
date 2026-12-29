import { plugin, read, set } from "orca";
import { m } from "../../i18n/index.js";
import { mergePolicySavePatch, subtractPolicySavePatch } from "../../policy/patch.js";
import { patchToRestore } from "../../policy/restore.js";
import type { PolicySavePatch, PolicySummaryView } from "../../views/policy.js";
import type { V1ActionResult } from "../../views/replies.js";
import type { V1PanelSnapshot } from "../../views/snapshot.js";
import { resolveDelegationSaveNotice } from "../policy/delegation-hints.js";
import { buildDraftFromPolicy, canonicalizeScopeKey, expectHash, expectRepoPath, GLOBAL_SCOPE, layerOf, rebaseDirtyDraftOntoPolicy, sameScopePath } from "../policy/draft.js";
import { applyPatchOptimistically } from "../policy/optimistic.js";
import { validateConfigDraft } from "../policy/validate.js";
import type { NoticeView } from "../format/status.js";
import { conflictAtom, draftAtom, fetchErrorAtom, IDLE_SCRIPT_TEST, liveSnapshotAtom, noticeAtom, overlaySnapshotAtom, pendingHostAtom, pendingScopeAtom, pickerAtom, savesInFlightAtom, scopedPolicyAtom, scriptTestAtom, settingsScopeAtom, staleSnapshotAtom } from "../state/atoms.js";
import { forgetRepoPolicies, patchSnapshots, rememberPolicy, snapshotCache, writeSnapshot } from "../state/caches.js";
import { type Lane, laneOf, outdatedRepoPolicies, type PolicySave } from "../state/pending-writes.js";
import { curHost, curLocale, curRepo, curScope, hostSnapshot, isInSettings, messageOf, shownSnapshot } from "../state/reads.js";
import { applySnapshot } from "./apply-snapshot.js";
import { dropDraft, hasChanges, readEditedPolicy, resetDraft } from "./draft.js";
import { loadPolicy, showKnownPolicy } from "./scoped-policy.js";
import { resumeFollowing } from "./switch-host.js";

/** Writes the draft to the policy file of the host. The panel shows the result before the host answers. */

interface Target { readonly hostId: string; readonly scopeKey: string }
const TIMEOUT_MS = 60_000;
const failedText = (): string => m.common_operation_failed({}, { locale: curLocale() });
const closePicker = (): void => set(pickerAtom, { ...read(pickerAtom), open: null });
function countRunning(lane: Lane, change: 1 | -1): void {
  lane.running += change;
  set(savesInFlightAtom, Math.max(0, read(savesInFlightAtom) + change));
}

/** Old CLIs answer with a snapshot only. */
function policyIn({ policy, snapshot: snap }: V1ActionResult, scopeKey: string): PolicySummaryView | undefined {
  if (policy || !snap || snap.dataStale || snap.cliMissing) return policy;
  if (scopeKey === GLOBAL_SCOPE) return snap.globalPolicy;
  return snap.repoRoot && sameScopePath(snap.repoRoot, scopeKey) ? snap.policy : undefined;
}
function showAnswer(snap: V1PanelSnapshot, hasPolicy: boolean, isShown: boolean): void {
  if (!isShown || !snap.dataStale || hasPolicy) {
    applySnapshot(snap, { isPush: true });
    return;
  }
  set(staleSnapshotAtom, true);
  set(liveSnapshotAtom, false);
  if (snap.hostError) set(fetchErrorAtom, snap.hostError);
}
const putPolicy = ({ scopeKey }: Target, policy: PolicySummaryView) => (snap: V1PanelSnapshot): V1PanelSnapshot => {
  if (scopeKey === GLOBAL_SCOPE) return { ...snap, globalPolicy: policy };
  return snap.repoRoot && sameScopePath(snap.repoRoot, scopeKey) ? { ...snap, policy } : snap;
};

export function savePolicy(patch: PolicySavePatch, base: PolicySummaryView, okText: string): void {
  const hostId = curHost(), { scopeKey, isGlobal } = readEditedPolicy(), target = { hostId, scopeKey }, layer = layerOf(scopeKey), lane = laneOf(hostId, scopeKey), save: PolicySave = { patch, okText, answer: null };
  const expected = expectHash(base, layer), expectPath = isGlobal ? undefined : expectRepoPath(base), policy = applyPatchOptimistically(base, patch, layer);
  lane.saves.push(save);
  lane.before ??= base;
  lane.shown = policy;
  rememberPolicy(hostId, scopeKey, policy);
  if (isGlobal) {
    forgetRepoPolicies(hostId);
    outdatedRepoPolicies.add(hostId);
  }
  if (hostSnapshot()) patchSnapshots(hostId, putPolicy(target, policy));
  set(scopedPolicyAtom, { hostId, scopeKey, policy });
  resetDraft(policy, scopeKey, hostId);
  closePicker();
  set(conflictAtom, null);
  set(noticeAtom, null);
  countRunning(lane, 1);
  const request = { hostId, scope: layer, ...(isGlobal ? {} : { repoRoot: scopeKey }), ...(expected !== undefined ? { expectHash: expected } : {}), ...(expectPath ? { expectPath } : {}), patch, locale: curLocale() };
  void plugin.request<V1ActionResult | null>("v1.config.save", request, { timeoutMs: TIMEOUT_MS }).catch((err: unknown) => ({ ok: false, error: messageOf(err, failedText()) })).then((reply: V1ActionResult | null) => {
    countRunning(lane, -1);
    const saved = reply ? policyIn(reply, scopeKey) : undefined;
    save.answer = { ...reply, ok: Boolean(reply?.ok), ...(saved ? { policy: saved } : {}) };
    settle(target, lane);
  });
}

interface Answered { readonly patch: PolicySavePatch; readonly okText: string; readonly answer: V1ActionResult }
const isAnswered = (save: PolicySave): save is Answered => save.answer !== null;
/** Judges the writes of a lane when none of them runs any more. */
function settle(target: Target, lane: Lane): void {
  const saves = lane.saves.filter(isAnswered), { before } = lane;
  if (saves.length < lane.saves.length) return;
  Object.assign(lane, { saves: [], before: null, shown: null });
  const conflict = saves.findLast(({ answer }) => answer.conflict), saved = saves.findLast(({ answer }) => answer.ok);
  if (target.scopeKey === GLOBAL_SCOPE) outdatedRepoPolicies.delete(target.hostId);
  if (conflict) settleConflict(target, saves, conflict.answer, saved?.answer.snapshot);
  else if (saved) settleSaved(target, saves, saved);
  else if (before) settleFailed(target, before, saves);
}
/** The project list of the answer can name the project differently. */
function place({ hostId, scopeKey }: Target, snap: V1PanelSnapshot | null | undefined) {
  const isShown = curHost() === hostId, { repos, hiddenRepoPaths } = snap ?? (isShown ? shownSnapshot() : null) ?? {}, scope = curScope();
  const canonical = canonicalizeScopeKey(scopeKey, repos ?? [], hiddenRepoPaths), listed = canonical === GLOBAL_SCOPE ? scopeKey : canonical;
  return { listed, isShown, isOpen: isShown && (scope === scopeKey || sameScopePath(scope, listed)) };
}

/** Somebody else changed the file. An older answer can still name the project. The owner sees the new policy and can write the own change again. */
function settleConflict(target: Target, saves: readonly Answered[], { policy, snapshot: snap, conflictKind, error }: V1ActionResult, savedSnap: V1PanelSnapshot | undefined): void {
  const { hostId } = target, { listed, isShown, isOpen } = place(target, snap ?? savedSnap);
  if (policy) rememberPolicy(hostId, listed, policy);
  if (snap) showConflict(hostId, snap, isOpen && hasChanges(curScope()));
  if (!isShown) return;
  if (isOpen) {
    const isEdited = hasChanges(curScope()), lost = saves.filter(({ answer }) => !answer.ok).reduce<PolicySavePatch>((all, { patch }) => mergePolicySavePatch(all, patch), {});
    set(pendingScopeAtom, null);
    set(conflictAtom, conflictKind === "target_path" ? null : { hostId, scopeKey: listed, patch: lost });
    if (policy) {
      set(scopedPolicyAtom, { hostId, scopeKey: listed, policy });
      if (!isEdited) resetDraft(policy, listed, hostId);
    } else if (!isEdited) {
      set(scopedPolicyAtom, null);
      void loadPolicy(listed, { skipsCache: true });
    }
  }
  set(noticeAtom, { tone: "warning", text: error ?? m.notice_conflict_reloaded({}, { locale: curLocale() }) });
}
/** New changes of the owner stay. A normal update of the snapshot could replace them. */
function showConflict(hostId: string, snap: V1PanelSnapshot, isEdited: boolean): void {
  if (!isEdited) {
    applySnapshot(snap, { isPush: true });
    return;
  }
  if (snap.repoRoot && curRepo() && !sameScopePath(snap.repoRoot, curRepo())) return;
  const isOverlay = snap.overlay || snap.policyPlaceholder, cached = snapshotCache.get(hostId);
  set(overlaySnapshotAtom, isOverlay ? snap : null);
  if (isOverlay) return;
  if (cached) snapshotCache.set(hostId, { ...cached, snapshot: snap });
  writeSnapshot(snap);
}

/** What the host does not have: changes that failed and that no later save made again. */
function lostChanges(saves: readonly Answered[]): PolicySavePatch {
  let lost: PolicySavePatch = {};
  saves.forEach(({ patch, answer }, index) => {
    if (answer.ok) return;
    const later = saves.slice(index + 1).filter((save) => save.answer.ok).reduce<PolicySavePatch>((all, save) => mergePolicySavePatch(all, save.patch), {});
    lost = mergePolicySavePatch(lost, subtractPolicySavePatch(patch, later));
  });
  return lost;
}
const isEmpty = (patch: PolicySavePatch): boolean => Object.keys(patch).length === 0;

function settleSaved(target: Target, saves: readonly Answered[], last: Answered): void {
  const { hostId, scopeKey } = target, { answer: { policy, snapshot: snap, message } } = last, { listed, isShown, isOpen } = place(target, snap), locale = curLocale(), failed = saves.filter(({ answer }) => !answer.ok), lost = lostChanges(saves);
  const detail = [...new Set(failed.map(({ answer }) => answer.error ?? failedText()))].join("; ");
  if (!isOpen && policy && !isEmpty(lost)) keepFailed(target, policy, lost, detail);
  if (scopeKey === GLOBAL_SCOPE) forgetRepoPolicies(hostId);
  if (policy) rememberPolicy(hostId, listed, policy);
  if (snap) showAnswer(snap, Boolean(policy), isShown);
  // A host may answer a global save with a snapshot of a different project.
  if (policy && (!snap || scopeKey === GLOBAL_SCOPE)) patchSnapshots(hostId, putPolicy(target, policy));
  if (!isShown) return;
  if (isOpen) set(conflictAtom, null);
  if (isOpen && policy) showSaved({ hostId, scopeKey: listed }, policy, failed.length > 0, lost);
  else if (!isOpen && scopeKey === GLOBAL_SCOPE && isInSettings() && curScope() !== GLOBAL_SCOPE) void loadPolicy(curScope(), { isSilent: true, keepsChanges: true, skipsCache: true });
  if (saves.some(({ patch, answer }) => answer.ok && patch.delegation)) set(scriptTestAtom, IDLE_SCRIPT_TEST);
  if (failed.length === 0) {
    set(noticeAtom, resolveDelegationSaveNotice({ confirmedPatches: saves.map(({ patch }) => patch), snapshot: snap, fallbackMessage: message ?? last.okText, locale }));
    resumeFollowing();
    return;
  }
  set(noticeAtom, { tone: "danger", text: isOpen && policy && !isEmpty(lost) ? m.notice_partial_save_failed({ detail }, { locale }) : detail });
}
/** Changes that were lost stay in the draft, so the owner can save them again. */
function showSaved({ hostId, scopeKey }: Target, policy: PolicySummaryView, hasFailed: boolean, lost: PolicySavePatch): void {
  const draft = read(draftAtom), scope = curScope(), isEdited = hasChanges(scope), wanted = isEmpty(lost) ? policy : applyPatchOptimistically(policy, lost, layerOf(scopeKey));
  set(scopedPolicyAtom, { hostId, scopeKey, policy });
  if (isEdited && hasFailed) set(draftAtom, { ...rebaseDirtyDraftOntoPolicy(draft, wanted, hostId, scope), baseline: { hostId, scopeKey: scope, policy } });
  else if (isEdited) {
    const { hashes, layers, path } = policy, { baseline } = draft;
    if (baseline) set(draftAtom, { ...draft, baseline: { ...baseline, policy: { ...baseline.policy, ...(hashes ? { hashes } : {}), ...(layers ? { layers } : {}), path } } });
  } else if (!isEmpty(lost)) set(draftAtom, { ...buildDraftFromPolicy(wanted, scopeKey, hostId), dirty: true, baseline: { hostId, scopeKey, policy } });
  else resetDraft(policy, scopeKey, hostId);
}

function keepFailed({ hostId, scopeKey }: Target, policy: PolicySummaryView, patch: PolicySavePatch, text: string): void {
  const wanted = applyPatchOptimistically(policy, patch, layerOf(scopeKey));
  laneOf(hostId, scopeKey).failed = { draft: { ...buildDraftFromPolicy(wanted, scopeKey, hostId), dirty: true, baseline: { hostId, scopeKey, policy } }, text };
}

/** Nothing was saved. The changes stay in the draft, so the owner can save them again. */
function settleFailed(target: Target, before: PolicySummaryView, saves: readonly Answered[]): void {
  const { hostId, scopeKey } = target, scope = curScope(), isShown = curHost() === hostId, isOpen = sameScopePath(scope, scopeKey), text = saves.at(-1)?.answer.error ?? failedText();
  rememberPolicy(hostId, scopeKey, before);
  patchSnapshots(hostId, putPolicy(target, before));
  const lost = lostChanges(saves);
  if (!isShown || !isOpen) {
    keepFailed(target, before, lost, text);
    return;
  }
  const draft = hasChanges(scope) ? read(draftAtom) : buildDraftFromPolicy(applyPatchOptimistically(before, lost, layerOf(scopeKey)), scope, hostId);
  set(scopedPolicyAtom, { hostId, scopeKey, policy: before });
  set(draftAtom, { ...draft, dirty: true, baseline: { hostId, scopeKey: scope, policy: before } });
  set(noticeAtom, { tone: "danger", text, title: m.notice_save_failed_kept({}, { locale: curLocale() }) });
}

export function saveDraft(): void {
  const { policy, isLoading, isDirty } = readEditedPolicy(), locale = curLocale(), check = validateConfigDraft(read(draftAtom), policy, locale);
  set(pendingHostAtom, null);
  if (isDirty && !isLoading && policy && check.ok && check.hasChanges) savePolicy(check.patch, policy, m.notice_saved({}, { locale }));
}
export function discardDraft(): void {
  const { hostId, scopeKey, saved, policy } = readEditedPolicy(), base = saved ?? policy;
  set(pendingHostAtom, null);
  set(pendingScopeAtom, null);
  // Once the draft is discarded, a hidden or aliased scope can resolve differently.
  dropDraft();
  const snap = hostSnapshot(), resolved = canonicalizeScopeKey(scopeKey, snap?.repos ?? [], snap?.hiddenRepoPaths);
  if (resolved === scopeKey && base) resetDraft(base, scopeKey, hostId);
  else {
    set(settingsScopeAtom, resolved);
    showKnownPolicy(hostId, resolved, snap);
  }
  set(scriptTestAtom, IDLE_SCRIPT_TEST);
  closePicker();
  resumeFollowing();
}
/** Writes the change that lost against another one, together with what the owner changed since. */
export function saveOverConflict(): void {
  const { hostId, scopeKey, saved, policy, isDirty } = readEditedPolicy(), locale = curLocale(), base = saved ?? policy, draft = read(draftAtom), conflict = read(conflictAtom);
  if (!base || !conflict || conflict.hostId !== hostId || conflict.scopeKey !== scopeKey) return;
  const later = isDirty ? validateConfigDraft(draft, draft.baseline?.policy ?? base, locale) : null;
  if (later && !later.ok) {
    set(noticeAtom, { tone: "warning", text: later.reason });
    return;
  }
  const patch = later ? mergePolicySavePatch(conflict.patch, later.patch) : conflict.patch;
  if (!later || !isEmpty(patch)) {
    savePolicy(patch, base, m.notice_saved_overwrite({}, { locale }));
    return;
  }
  set(conflictAtom, null);
  resetDraft(base, scopeKey, hostId);
  set(noticeAtom, { tone: "success", text: m.notice_conflict_up_to_date({}, { locale }) });
}

/** Takes settings out of the file of the project, so the global ones count again. */
export async function unsetKeys(keys: readonly string[]): Promise<void> {
  const { hostId, scopeKey, isGlobal, isDirty, isLoading, policy } = readEditedPolicy(), expected = expectHash(policy, "repo"), expectPath = expectRepoPath(policy), locale = curLocale(), lane = laneOf(hostId, scopeKey);
  if (isGlobal || isDirty || isLoading || !policy) return;
  countRunning(lane, 1);
  set(noticeAtom, null);
  try {
    const request = { hostId, locale, scope: "repo", repoRoot: scopeKey, keys, ...(expected !== undefined ? { expectHash: expected } : {}), ...(expectPath ? { expectPath } : {}) };
    showUnset({ hostId, scopeKey }, policy, keys, (await plugin.request<V1ActionResult | null>("v1.config.unset", request, { timeoutMs: TIMEOUT_MS })) ?? { ok: false });
  } catch (err) {
    if (curHost() === hostId) set(noticeAtom, { tone: "danger", text: messageOf(err, failedText()) });
  } finally {
    countRunning(lane, -1);
  }
}
function showUnset({ hostId, scopeKey }: Target, before: PolicySummaryView | null, keys: readonly string[], reply: V1ActionResult): void {
  const { ok, conflict, snapshot: snap, message, error } = reply, locale = curLocale(), isExact = reply.policy !== undefined || snap?.repoRoot === scopeKey, policy = isExact ? policyIn(reply, scopeKey) : undefined, scope = curScope();
  if (ok) rememberPolicy(hostId, scopeKey, policy);
  if (curHost() !== hostId) {
    if (snap && !(ok && snap.dataStale && !reply.policy)) applySnapshot(snap, { isPush: true });
    return;
  }
  if (snap) showAnswer(snap, Boolean(reply.policy) || !ok, true);
  const { listed } = place({ hostId, scopeKey }, snap), isOpen = scope === scopeKey && (curScope() === scopeKey || curScope() === listed);
  if (conflict) {
    if (isOpen) reopenAfterConflict({ hostId, scopeKey: listed }, policy);
    set(noticeAtom, { tone: "warning", text: error ?? m.notice_conflict_reloaded({}, { locale }) });
    return;
  }
  if (ok) set(conflictAtom, null);
  if (ok && isOpen) showUnsetDone({ hostId, scopeKey }, policy);
  set(noticeAtom, ok ? unsetReceipt({ hostId, scopeKey: listed }, message, isOpen && before ? patchToRestore(before, keys) : null) : { tone: "danger", text: error ?? message ?? failedText() });
}
const unsetReceipt = (target: Target, message: string | undefined, patch: PolicySavePatch | null): NoticeView => ({ tone: "success", text: message ?? m.settings_unset_ok({}, { locale: curLocale() }), ...(patch ? { undo: { ...target, patch } } : {}) });
/** True while the settings that lost their own values are on the screen. */
export function isUndoOpen({ undo }: NoticeView): boolean {
  const { hostId, scopeKey } = readEditedPolicy();
  return undo?.hostId === hostId && undo.scopeKey === scopeKey;
}
/** Writes the values back that `unsetKeys` dropped. */
export function undoUnset(notice: NoticeView): void {
  const { undo } = notice, { policy, isDirty, isLoading } = readEditedPolicy();
  if (undo && isUndoOpen(notice) && policy && !isDirty && !isLoading) savePolicy(undo.patch, policy, m.settings_unset_undone({}, { locale: curLocale() }));
}
function showUnsetDone(target: Target, policy: PolicySummaryView | undefined): void {
  const isEdited = hasChanges(curScope());
  if (policy) showUnsetPolicy(target, policy, isEdited);
  else if (!isEdited) dropDraft();
  if (!isEdited) closePicker();
}
function reopenAfterConflict(target: Target, policy: PolicySummaryView | undefined): void {
  const { hostId, scopeKey } = target, isEdited = hasChanges(curScope());
  if (!isEdited) dropDraft();
  set(pendingScopeAtom, null);
  set(conflictAtom, null);
  if (curScope() !== scopeKey) set(settingsScopeAtom, scopeKey);
  if (policy) {
    rememberPolicy(hostId, scopeKey, policy);
    showUnsetPolicy(target, policy, isEdited);
  } else if (!isEdited) {
    set(scopedPolicyAtom, null);
    void loadPolicy(scopeKey, { skipsCache: true });
  }
}
function showUnsetPolicy({ hostId, scopeKey }: Target, policy: PolicySummaryView, isEdited: boolean): void {
  set(scopedPolicyAtom, { hostId, scopeKey, policy });
  if (isEdited) set(draftAtom, rebaseDirtyDraftOntoPolicy(read(draftAtom), policy, hostId, scopeKey));
  else resetDraft(policy, scopeKey, hostId);
}
