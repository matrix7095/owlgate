import { read, set } from "orca";
import { m } from "../../i18n/index.js";
import type { V1PanelSnapshot } from "../../views/snapshot.js";
import { previewKey, shownWorktreePath } from "../flow/empty-preview.js";
import { reviewDecision } from "../flow/host-actions.js";
import { changeTimelineScope, copyText, filterAttention, jumpTo, openFile, openWorktree, returnToScope, toggleStep } from "../flow/navigation.js";
import { openTab } from "../flow/tabs.js";
import { formatClockTime } from "../format/values.js";
import { activeWorktreeAtom, attentionFilterAtom, emptyPreviewAtom, expandedStepAtom, jumpingStepAtom, modelsAtom, previewAtom, returnScopeAtom, reviewingCaseAtom, selectedWorktreeAtom, settingsTabAtom } from "../state/atoms.js";
import { curRepo, curTimelineScope } from "../state/reads.js";
import { sequences } from "../state/sequences.js";
import type { TimelineProps } from "../timeline/context.js";
import type { ActiveWorktreeSummary } from "../timeline/scope.js";
import type { HostView } from "./host-view.js";

export function readActiveWorktree(): ActiveWorktreeSummary | null {
  const active = read(activeWorktreeAtom);
  return active ? { hostId: active.hostId, path: active.path, repoRoot: active.repoRoot ?? null, displayName: active.displayName, branch: active.branch ?? null } : null;
}
/** The time of the last good answer, for a panel that shows old data. */
export function lastSyncClock({ snap, locale }: HostView): string | null {
  const { timelineSyncedAt, lastSuccessAt } = snap ?? {}, at = timelineSyncedAt && Number.isFinite(Date.parse(timelineSyncedAt)) ? timelineSyncedAt : lastSuccessAt;
  return at ? formatClockTime(at, locale) : null;
}
/** The worker can send the rows of one worktree before it has the rest. It is only of use for the worktree in front. */
function readEarlySnapshot({ snap, hostId, isRefreshing }: HostView): V1PanelSnapshot | null {
  const { id = null, preview = null } = read(previewAtom) ?? {}, active = read(activeWorktreeAtom), repo = curRepo();
  if (snap || !isRefreshing || !preview || id !== sequences.snapshot.value || preview.hostId !== hostId || preview.repoRoot !== repo) return null;
  return curTimelineScope() === "worktree" && !read(selectedWorktreeAtom) && active?.hostId === hostId && active.path === repo ? preview : null;
}

export function readTimelineProps(view: HostView, { suppressAccentPrimary, hidesStaleLine }: Pick<TimelineProps, "suppressAccentPrimary" | "hidesStaleLine">): TimelineProps {
  const { hostId, label, locale, localePref, snap, isLoading, isReady, isStale } = view, early = readEarlySnapshot(view), scope = curTimelineScope(), selectedWorktreePath = read(selectedWorktreeAtom), filter = read(attentionFilterAtom), empty = read(emptyPreviewAtom);
  return {
    locale, localePref, snap: snap ?? early, isLoading: isLoading && !early, hostId, hostLabel: label, models: read(modelsAtom).models, scope, returnScope: selectedWorktreePath ? read(returnScopeAtom) : null, activeWt: readActiveWorktree(), selectedWorktreePath,
    attentionOnly: filter?.host === hostId && filter.scope === scope, expandedStepKey: early ? null : read(expandedStepAtom), jumpingStepKey: read(jumpingStepAtom), reviewingCaseId: read(reviewingCaseAtom),
    emptyPreview: empty.key === previewKey(hostId, shownWorktreePath()) ? empty.preview : null, isStale: early !== null || isStale, hidesStaleLine: early !== null || hidesStaleLine, lastSuccessClock: lastSyncClock(view), suppressAccentPrimary,
    actions: {
      filter: (isOn) => filterAttention(scope, isOn), changeScope: changeTimelineScope, returnTo: returnToScope, selectWorktree: (path) => openWorktree(path, scope), toggleStep,
      jump: (step, path, mode) => void jumpTo(step, path, mode), openFile: (path, file, line) => void openFile(path, file, line), copyCommand: (cmd) => void copyText(cmd, m.timeline_why_copied({ cmd }, { locale })),
      copyAnswer: (text) => void copyText(text, m.timeline_owner_copied({}, { locale })),
      openPolicySettings: () => {
        set(settingsTabAtom, "review");
        openTab("settings");
      },
      ...(isReady ? { reviewDecision: (caseId: string, action: "accept" | "rollback") => void reviewDecision(caseId, action) } : {}),
    },
  };
}
