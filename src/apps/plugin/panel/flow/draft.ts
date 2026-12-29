import { read, set } from "orca";
import type { PolicySummaryView } from "../../views/policy.js";
import type { V1PanelSnapshot } from "../../views/snapshot.js";
import { buildDraftFromPolicy, canonicalizeScopeKey, type DraftState, GLOBAL_SCOPE, sameScopePath } from "../policy/draft.js";
import { customTimezoneAtom, draftAtom, IDLE_SCRIPT_TEST, noticeAtom, scriptTestAtom, scopedLoadingAtom, scopedPolicyAtom } from "../state/atoms.js";
import { takeFailedDraft } from "../state/pending-writes.js";
import { m } from "../../i18n/index.js";
import { curHost, curLocale, curScope, hostSnapshot, isScopedPolicy } from "../state/reads.js";

/** The draft of the policy that the owner sees in the settings. */

export function hasChanges(scopeKey: string): boolean {
  const { dirty, scope } = read(draftAtom);
  return dirty && scope === scopeKey;
}
/** Starts the draft again from a policy. What the owner typed is lost. */
export function resetDraft(policy: PolicySummaryView, scopeKey: string, hostId: string): void {
  const failed = takeFailedDraft(hostId, scopeKey);
  if (failed) {
    const { draft, text } = failed;
    set(draftAtom, draft);
    set(noticeAtom, { tone: "danger", text, title: m.notice_save_failed_kept({}, { locale: curLocale() }) });
    return;
  }
  const draft = buildDraftFromPolicy(policy, scopeKey, hostId), previous = read(draftAtom).delegation, next = draft.delegation;
  if (previous.script !== next.script || previous.quietWindowText !== next.quietWindowText || previous.timezone !== next.timezone) set(scriptTestAtom, IDLE_SCRIPT_TEST);
  set(draftAtom, draft);
  set(customTimezoneAtom, false);
}
export const dropDraft = (): void => set(draftAtom, { ...read(draftAtom), dirty: false, baseline: null });
export function showPolicy(hostId: string, scopeKey: string, policy: PolicySummaryView, keepsChanges = false): void {
  set(scopedPolicyAtom, { hostId, scopeKey, policy });
  set(scopedLoadingAtom, false);
  if (hasChanges(scopeKey) && (keepsChanges || read(draftAtom).baseline?.hostId === hostId)) return;
  resetDraft(policy, scopeKey, hostId);
}

/** The scope as the project list of the snapshot names it. While the owner has changes there, the scope stays as it is. */
export function resolveScope(rawScope: string, snap: V1PanelSnapshot | null, hostId: string, hostChanged = false): { readonly scopeKey: string; readonly isEdited: boolean } {
  const isEdited = !hostChanged && hasChanges(rawScope) && read(draftAtom).baseline?.hostId === hostId;
  return { scopeKey: isEdited ? rawScope : canonicalizeScopeKey(rawScope, snap?.repos ?? [], snap?.hiddenRepoPaths), isEdited };
}

export interface EditedPolicy {
  readonly hostId: string; readonly scopeKey: string; readonly isGlobal: boolean; readonly isDirty: boolean; readonly isLoading: boolean;
  /** What the host has now. */ readonly saved: PolicySummaryView | null;
  /** What the draft is compared with. While there are changes, this is what they started from. */ readonly policy: PolicySummaryView | null;
}
/** Older snapshots may carry only the effective policy. A repository override is never a global baseline. */
export function globalIn(snap: V1PanelSnapshot | null): PolicySummaryView | undefined {
  return snap?.globalPolicy ?? (snap && !snap.policyPlaceholder && (snap.policy.source === "global" || snap.policy.source === "default") ? snap.policy : undefined);
}
export function readEditedPolicy(): EditedPolicy {
  const hostId = curHost(), snap = hostSnapshot(), { scopeKey } = resolveScope(curScope(), snap, hostId), scoped = read(scopedPolicyAtom), isLoading = read(scopedLoadingAtom), { baseline } = read(draftAtom), isDirty = hasChanges(scopeKey);
  const matching = snap && !snap.policyPlaceholder && snap.repoRoot && sameScopePath(snap.repoRoot, scopeKey);
  const fallback = scopeKey === GLOBAL_SCOPE ? globalIn(snap) : matching ? snap.policy : null;
  const saved = isScopedPolicy(scoped, hostId, scopeKey) ? scoped.policy : isLoading ? null : fallback ?? null;
  const policy = isDirty && isScopedPolicy(baseline, hostId, scopeKey) ? baseline.policy : saved;
  const hidden = snap?.hiddenRepoPaths?.some((path) => sameScopePath(path, scopeKey));
  return { hostId, scopeKey, isGlobal: scopeKey === GLOBAL_SCOPE, isDirty, isLoading, saved, policy: hidden ? null : policy };
}
export function patchDraft(update: Partial<DraftState>): void {
  const draft = read(draftAtom), { hostId, scopeKey, saved } = readEditedPolicy();
  if (!saved && !isScopedPolicy(draft.baseline, hostId, scopeKey)) return;
  const baseline = isScopedPolicy(draft.baseline, hostId, scopeKey) || !saved ? draft.baseline : { hostId, scopeKey, policy: saved };
  set(draftAtom, { ...draft, ...update, dirty: true, scope: scopeKey, baseline });
}
