import { type PanelContext, plugin, read, set } from "orca";
import type { V1WorkspaceHostResponse } from "../../views/replies.js";
import type { V1PanelSnapshot } from "../../views/snapshot.js";
import { followStateAtom, followWorkspaceAtom, leaseDrawerAtom, previewAtom, refreshingAtom, selectedRepoAtom } from "../state/atoms.js";
import { snapshotCache } from "../state/caches.js";
import { curHost } from "../state/reads.js";
import { sequences } from "../state/sequences.js";
import { timers, visibility } from "../state/timers.js";
import { sameScopePath } from "../policy/draft.js";
import { applySnapshot } from "./apply-snapshot.js";
import { forgetReceived } from "./countdown.js";
import { stopEmptyPreview } from "./empty-preview.js";
import { markBehind, stopKeepAlive } from "./keep-alive.js";
import { followRead, refreshRemoteSoon, resetRemoteRefresh } from "./refresh.js";
import { closeReviewDrawer } from "./review-drawer.js";
import { switchHost } from "./switch-host.js";
import { forgetSelection, isActiveWorktree, leaveNavigation, noteWorktree } from "./worktree.js";

/** What the worker tells the panel. The payload comes from another process, so each one is checked. */
const fieldOf = (payload: unknown, name: string): unknown => (payload && typeof payload === "object" ? (payload as Readonly<Record<string, unknown>>)[name] : undefined);

function onWorkspace(event: V1WorkspaceHostResponse): void {
  const { hostId, unresolved, workspaceId } = event;
  sequences.workspace.next();
  if (!hostId || unresolved || !workspaceId || !event.repoRoot) {
    if (read(followWorkspaceAtom)) {
      if (read(followStateAtom) !== "paused") set(followStateAtom, "unresolved");
      set(leaseDrawerAtom, { ...read(leaseDrawerAtom), isOpen: false });
    }
    return;
  }
  if (!isActiveWorktree(event)) forgetSelection();
  if (read(followWorkspaceAtom)) void switchHost({ ...event, hostId, isAuto: true });
  else noteWorktree(event);
}
function onSnapshot(snap: V1PanelSnapshot): void {
  const { pending } = followRead;
  // A new failure supersedes the warm snapshot that the pending lookup would reuse.
  if (pending && pending.hostId === snap.hostId && (snap.dataStale || snap.hostError || snap.cliMissing) &&
      (!pending.repoRoot || (snap.repoRoot && sameScopePath(pending.repoRoot, snap.repoRoot)))) {
    followRead.take();
    sequences.snapshot.next();
    set(refreshingAtom, false);
  }
  applySnapshot(snap, { isPush: true });
}
function onPreview(id: unknown, preview: V1PanelSnapshot): void {
  if (typeof id === "number" && sequences.snapshot.isNewest(id) && read(refreshingAtom) && preview.hostId === curHost() && preview.repoRoot === read(selectedRepoAtom)) set(previewAtom, { id, preview });
}
function onStatusChange(hostId: unknown): void {
  if (typeof hostId !== "string" || hostId === "local") return;
  const cached = snapshotCache.get(hostId);
  if (cached) snapshotCache.set(hostId, { ...cached, liveAtMs: 0 });
  if (hostId !== curHost()) return;
  if (visibility.isVisible()) refreshRemoteSoon(hostId, true);
  else markBehind(hostId);
}

export function listen(ctx: PanelContext): void {
  visibility.atom = ctx?.visible ?? null;
  ctx.subscriptions.push(
    plugin.on("v1.snapshot.updated", (payload) => { if (payload && typeof payload === "object") onSnapshot(payload as V1PanelSnapshot); }),
    plugin.on("v1.workspaceHost.changed", (payload) => { if (payload && typeof payload === "object") onWorkspace(payload as V1WorkspaceHostResponse); }),
    plugin.on("v1.agentStatus.changed", (payload) => {
      const hostId = fieldOf(payload, "activeHostId");
      refreshRemoteSoon(typeof hostId === "string" ? hostId : undefined);
    }),
    plugin.on("v1.status.changed", (payload) => onStatusChange(fieldOf(payload, "hostId"))),
    plugin.on("v1.snapshot.preview", (payload) => {
      const preview = fieldOf(payload, "preview");
      if (preview) onPreview(fieldOf(payload, "id"), preview as V1PanelSnapshot);
    }),
    { dispose: stop },
  );
}
/** Orca closed the panel. Answers that still come must not change anything. */
function stop(): void {
  const { snapshot, host, move, workspace, scopedPolicy, diagnostics } = sequences;
  closeReviewDrawer();
  leaveNavigation();
  for (const sequence of [snapshot, host, move, workspace, scopedPolicy, diagnostics]) sequence.next();
  followRead.take();
  stopKeepAlive();
  resetRemoteRefresh();
  for (const timer of Object.values(timers)) timer.stop();
  forgetReceived();
  stopEmptyPreview();
  visibility.atom = null;
}
