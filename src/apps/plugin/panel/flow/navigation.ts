import { plugin, read, set } from "orca";
import type { PipelineStepView } from "../../../../kernel/pipeline/types.js";
import { m } from "../../i18n/index.js";
import type { V1JumpResult, V1OpenFileResponse } from "../../views/replies.js";
import { normalizeWorktreePath } from "../../worktree-path.js";
import type { NoticeView } from "../format/status.js";
import type { TimelineScope } from "../timeline/scope.js";
import { activeWorktreeAtom, attentionFilterAtom, expandedStepAtom, jumpingStepAtom, noticeAtom, returnScopeAtom, selectedWorktreeAtom, timelineScopeAtom } from "../state/atoms.js";
import { curHost, curLocale, messageOf } from "../state/reads.js";
import { sequences } from "../state/sequences.js";
import { syncEmptyPreview } from "./empty-preview.js";
import { showDrawerPage } from "./review-drawer.js";
import { leaveNavigation } from "./worktree.js";

/** What the owner does in the timeline. An answer that comes after the owner went on says nothing. */
function noticeWhileHere(): (notice: NoticeView) => void {
  const id = sequences.navigation.value;
  return (notice) => { if (sequences.navigation.isNewest(id)) set(noticeAtom, notice); };
}

export async function jumpTo({ key, sessionId, terminalHandle, agent, startedAt }: PipelineStepView, worktreePath: string, mode: "open" | "resume"): Promise<void> {
  if (read(jumpingStepAtom) !== null) return;
  const hostId = curHost(), locale = curLocale(), id = sequences.navigation.value, lock = key || sessionId || worktreePath || "__jump__", active = read(activeWorktreeAtom), notify = noticeWhileHere();
  const workspaceId = active?.hostId === hostId && normalizeWorktreePath(active.path) === normalizeWorktreePath(worktreePath) ? active.workspaceId : null;
  set(jumpingStepAtom, lock);
  set(noticeAtom, null);
  try {
    const reply = await plugin.request<V1JumpResult | null>("v1.jump", { sessionId, terminalHandle, worktreePath, ...(workspaceId ? { workspaceId } : {}), agent, startedAt, running: mode === "open", allowResume: mode !== "open", hostId, locale });
    if (reply?.message) notify({ tone: reply.ok ? "neutral" : reply.mode === "error" ? "danger" : "warning", text: reply.message });
  } catch (err) {
    notify({ tone: "danger", text: messageOf(err, m.notice_jump_failed({}, { locale })) });
  } finally {
    if (sequences.navigation.isNewest(id) && read(jumpingStepAtom) === lock) set(jumpingStepAtom, null);
  }
}
export async function openFile(worktreePath: string, file: string, line: number | null): Promise<void> {
  const locale = curLocale(), notify = noticeWhileHere(), failed = m.notice_open_file_failed({}, { locale });
  set(noticeAtom, null);
  try {
    const reply = await plugin.request<V1OpenFileResponse | null>("v1.openFile", { hostId: curHost(), worktreePath, file, line, locale });
    if (!reply?.ok) notify({ tone: "warning", text: reply?.message ?? failed });
  } catch (err) {
    notify({ tone: "warning", text: messageOf(err, failed) });
  }
}
/** The panel itself cannot reach the clipboard, so the worker copies. */
export async function copyText(text: string, okText: string, locale = curLocale()): Promise<void> {
  const lo = { locale }, notify = noticeWhileHere();
  try {
    const reply = await plugin.request<{ readonly ok: boolean } | null>("diagnostics.copy", { text }, { timeoutMs: 10_000 });
    notify(reply?.ok ? { tone: "success", text: okText } : { tone: "warning", text: m.notice_copy_no_clipboard({}, lo) });
  } catch (err) {
    notify({ tone: "danger", text: m.notice_copy_failed({ detail: messageOf(err, String(err)) }, lo) });
  }
}

function openTimelineScope(scope: TimelineScope): void {
  showDrawerPage();
  set(timelineScopeAtom, scope);
  set(expandedStepAtom, null);
  syncEmptyPreview();
}
/** Also leaves a worktree that was opened from a wider scope. */
export function returnToScope(scope: TimelineScope): void {
  leaveNavigation();
  set(selectedWorktreeAtom, null);
  set(returnScopeAtom, null);
  openTimelineScope(scope);
}
export const changeTimelineScope = (scope: TimelineScope): void => (read(selectedWorktreeAtom) ? returnToScope(scope) : openTimelineScope(scope));
export function openWorktree(path: string, from: TimelineScope): void {
  leaveNavigation();
  set(returnScopeAtom, from);
  set(selectedWorktreeAtom, path);
  openTimelineScope("worktree");
}
export const toggleStep = (key: string): void => set(expandedStepAtom, read(expandedStepAtom) === key ? null : key);
export const filterAttention = (scope: TimelineScope, isOn: boolean): void => set(attentionFilterAtom, isOn ? { host: curHost(), scope } : null);
