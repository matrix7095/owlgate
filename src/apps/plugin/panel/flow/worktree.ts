import { read, set } from "orca";
import type { V1WorkspaceHostResponse } from "../../views/replies.js";
import type { V1PanelSnapshot } from "../../views/snapshot.js";
import { normalizeWorktreePath } from "../../worktree-path.js";
import { activeWorktreeAtom, expandedStepAtom, jumpingStepAtom, returnScopeAtom, selectedWorktreeAtom } from "../state/atoms.js";
import { snapshotCache } from "../state/caches.js";
import { sequences } from "../state/sequences.js";
import { shownSnapshot } from "../state/reads.js";
import { showDrawerPage } from "./review-drawer.js";
import { syncEmptyPreview } from "./empty-preview.js";

/** The worktree that is in front in Orca. */

export function worktreeName(path: string, given?: string | null, snap?: V1PanelSnapshot | null): string {
  const key = normalizeWorktreePath(path), listed = key ? snap?.repos?.find((repo) => normalizeWorktreePath(repo.path) === key) : undefined;
  return given?.trim() || listed?.name || key.split("/").findLast(Boolean) || path;
}
export type WorktreeInfo = Partial<Pick<V1WorkspaceHostResponse, "workspaceId" | "repoRoot" | "worktreePath" | "displayName" | "branch">>;
export const pathOf = ({ worktreePath, repoRoot }: WorktreeInfo): string | null => worktreePath ?? repoRoot ?? null;
export function setActiveWorktree(hostId: string, info: WorktreeInfo): void {
  const path = pathOf(info), shown = shownSnapshot(), snap = shown?.hostId === hostId ? shown : snapshotCache.get(hostId)?.snapshot;
  set(activeWorktreeAtom, path ? { hostId, workspaceId: info.workspaceId ?? null, path, repoRoot: info.repoRoot ?? null, displayName: worktreeName(path, info.displayName, snap), branch: info.branch ?? null } : null);
  syncEmptyPreview();
}
/** Notes the worktree without a move of the panel. */
export function noteWorktree(reply: V1WorkspaceHostResponse | null): void {
  if (reply?.hostId && !reply.unresolved && pathOf(reply)) setActiveWorktree(reply.hostId, reply);
}
export function isActiveWorktree({ hostId, workspaceId, ...info }: V1WorkspaceHostResponse): boolean {
  const active = read(activeWorktreeAtom);
  return active !== null && active.hostId === hostId && active.workspaceId === workspaceId && normalizeWorktreePath(active.path) === normalizeWorktreePath(pathOf(info));
}

/** The owner looks at something else now. */
export function leaveNavigation(): void {
  sequences.navigation.next();
  if (read(jumpingStepAtom) !== null) set(jumpingStepAtom, null);
}
export function forgetSelection(): void {
  showDrawerPage();
  leaveNavigation();
  set(selectedWorktreeAtom, null);
  set(returnScopeAtom, null);
  set(expandedStepAtom, null);
}
