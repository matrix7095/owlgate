import type { OrcaAgentStatusChangedEvent, OrcaWorkerApi, OrcaWorkspaceChangedEvent, OrcaWorkspaceCreatedEvent, OrcaWorkspaceRemovedEvent } from "orca/worker";
import { normalizeWorktreePathKey } from "../../../kernel/path-key.js";
import { isPlainObject } from "../../../kernel/utils.js";
import { invalidateHostApiWorkspaceCache } from "../hosts/paired-host.js";
import type { LiveUpdates } from "../snapshots/live-updates.js";
import type { SnapshotReader } from "../snapshots/reader.js";
import type { V1WorkspaceHostResponse } from "../views/replies.js";
import type { StatusBar } from "../status-bar/widget.js";
import type { DiagnosticsLog } from "./diagnostics-log.js";
import type { LiveTerminals } from "./live-terminals.js";
import type { WorkerSession } from "./session.js";
import type { SnapshotCache } from "./snapshot-cache.js";
import type { WorkspaceIndex } from "./workspace-index.js";
import type { WorkspaceLocator } from "./workspace-locator.js";

const AGENT_WAIT_MS = 500, LIST_WAIT_MS = 200, SAME_PLACE_MS = 1_500;
interface Parts {
  readonly orca: OrcaWorkerApi; readonly session: WorkerSession; readonly index: WorkspaceIndex; readonly locator: WorkspaceLocator; readonly terminals: LiveTerminals; readonly snapshots: SnapshotCache;
  readonly reader: SnapshotReader; readonly statusBar: StatusBar; readonly live: LiveUpdates; readonly log: DiagnosticsLog; readonly now: () => number; readonly agentWaitMs?: number | undefined;
}
const textOf = (value: unknown): string | null => (typeof value === "string" && value.trim() ? value : null);
const idsOf = ({ workspaceListId, workspaceId }: { readonly workspaceListId?: string; readonly workspaceId?: string }): string[] => [workspaceListId, workspaceId].flatMap((id) => textOf(id) ?? []);

/** What Orca reports by itself: agents that start and stop, workspaces that come and go, and the workspace that the owner looks at. */
export class OrcaEvents {
  private listTimer: NodeJS.Timeout | undefined;
  constructor(private readonly parts: Parts) {}

  /** Orca can send an event without data, and can still send one after the plugin was unloaded. */
  listen(track: (disposable: unknown) => void): void {
    const { orca: { events }, session } = this.parts, guarded = <E extends object>(handle: (event: Partial<E>) => void | Promise<void>) => (raw: unknown) => (session.isDisposed ? undefined : handle((isPlainObject(raw) ? raw : {}) as Partial<E>));
    track(events?.on("agent.status.changed", guarded<OrcaAgentStatusChangedEvent>((event) => this.onAgent(event))));
    track(events?.on("workspace.created", guarded<OrcaWorkspaceCreatedEvent>((event) => this.onCreated(event))));
    track(events?.on("workspace.removed", guarded<OrcaWorkspaceRemovedEvent>((event) => this.onRemoved(event))));
    this.parts.locator.onResolved = (focus) => this.showWorkspace(focus, session.focusSeq);
    track(events?.on("workspace.changed", guarded<OrcaWorkspaceChangedEvent>((event) => this.onFocus(event))));
  }
  stop(): void { clearTimeout(this.listTimer); }

  private onAgent(event: Partial<OrcaAgentStatusChangedEvent>): void {
    const { session, locator, terminals, live, agentWaitMs = AGENT_WAIT_MS } = this.parts, ids = idsOf(event), hostId = locator.hostOfEvent(ids), state = textOf(event.state), sessionId = textOf(event.sessionId), terminalId = textOf(event.terminalId), isBusy = state === "working" || state === "blocked" || state === "waiting";
    if (hostId !== null && sessionId) {
      if (state === "done") terminals.drop(hostId, sessionId);
      else if (isBusy && terminalId) terminals.add(hostId, sessionId, terminalId, ids[0] ?? null);
    }
    if (hostId !== null && hostId !== session.activeHost) return;
    live.afterEvents(agentWaitMs, () => {
      if (!session.isDisposed) this.showAgent({ workspaceId: textOf(event.workspaceId), workspaceListId: textOf(event.workspaceListId), state, terminalId, sessionId }, isBusy || state === "done");
    });
  }
  /** The panel reads a paired host by itself when it hears of the change. */
  private showAgent(told: Readonly<Record<string, string | null>>, isKnownState: boolean): void {
    const { orca, session, live } = this.parts, { activeHost } = session;
    if (activeHost === "local") return void live.pushLocal();
    orca.panels.post("v1.agentStatus.changed", { activeHostId: activeHost, ...Object.fromEntries(Object.entries(told).filter(([, value]) => value !== null)) });
    if (isKnownState) live.refreshPaired(activeHost);
  }

  private onCreated(event: Partial<OrcaWorkspaceCreatedEvent>): void {
    invalidateHostApiWorkspaceCache();
    this.parts.index.addWorkspace(idsOf(event), textOf(event.path), "hostId" in event ? textOf(event.hostId) ?? "local" : null);
    this.readListSoon();
  }
  private onRemoved(event: Partial<OrcaWorkspaceRemovedEvent>): void {
    const { session, index, terminals } = this.parts, ids = new Set(idsOf(event));
    invalidateHostApiWorkspaceCache();
    index.removeWorkspaces(ids);
    terminals.dropWorkspaces(ids);
    if (session.focusedWorkspaceId && ids.has(session.focusedWorkspaceId)) session.focusedWorkspaceId = null;
    this.readListSoon();
  }
  private readListSoon(): void {
    this.stop();
    this.listTimer = setTimeout(() => void this.parts.locator.refresh(), LIST_WAIT_MS).unref();
  }

  private async onFocus(event: Partial<OrcaWorkspaceChangedEvent>): Promise<void> {
    const { session, locator, log, now, statusBar } = this.parts, startedAt = now();
    if ("context" in event) session.focusedWorkspaceId = textOf(event.context?.workspaceId);
    const seq = session.nextFocus(), isLate = () => session.isDisposed || session.isOutdated(seq);
    if (session.isFollowing) {
      statusBar.awaitingFocus = true;
      statusBar.draw();
    }
    await Promise.all([locator.refresh(), session.readFollow()]);
    if (isLate()) return;
    const focus = await locator.locate({ isListFresh: true });
    if (isLate()) return;
    const { repoRoot, unresolved } = focus, hostId = focus.hostId ?? session.activeHost;
    log.add({
      level: unresolved ? "warn" : "info", event: "workspace.changed", hostId, durationMs: now() - startedAt,
      detail: `seq=${seq} resolved=${!unresolved} hostChanged=${hostId !== session.activeHost} repoChanged=${Boolean(repoRoot && session.chosenRepo(hostId) !== repoRoot)}`,
    });
    await this.showWorkspace(focus, seq);
  }

  private async showWorkspace(focus: V1WorkspaceHostResponse, seq: number): Promise<void> {
    const { session, orca, reader, statusBar } = this.parts, { hostId, repoRoot, workspaceId } = focus;
    if (session.isDisposed || session.isOutdated(seq)) return;
    orca.panels.post("v1.workspaceHost.changed", focus);
    if (!session.isFollowing) {
      statusBar.awaitingFocus = false;
      statusBar.draw();
      return;
    }
    if (!hostId || !repoRoot || !workspaceId || focus.unresolved) {
      statusBar.awaitingFocus = true;
      statusBar.draw();
      return;
    }
    session.setActiveHost(hostId, repoRoot);
    const current = () => !session.isDisposed && session.isFollowing && !session.isOutdated(seq) && session.activeHost === hostId && session.chosenRepo(hostId) === repoRoot;
    if (hostId === "local") {
      session.nextLocalFocus();
      reader.abandon(hostId);
      await this.showFocus(focus, seq);
    } else if (orca.host.has?.("statusBar.update")) {
      const snap = await reader.read({ hostId, repoRoot, focus, focusSeq: seq, skipUpdate: true }).catch(() => null);
      if (!current()) return;
      if (snap) orca.panels.post("v1.snapshot.updated", snap);
    }
    if (current()) {
      statusBar.awaitingFocus = false;
      statusBar.draw();
    }
  }
  /** When the panel shows this place already, a state that was read a moment ago is good enough. */
  private showFocus(focus: V1WorkspaceHostResponse, focusSeq: number): Promise<void> {
    const { snapshots, reader, live } = this.parts, known = snapshots.good("local")?.snap, place = normalizeWorktreePathKey(focus.repoRoot ?? focus.worktreePath), isShown = place !== "" && place === normalizeWorktreePathKey(known?.worktreeDiff?.worktreePath ?? known?.repoRoot);
    return live.pushLocal({ focus, focusSeq, skipUpdate: true, ...(isShown && !reader.running("local") ? { maxAgeMs: SAME_PLACE_MS } : {}) });
  }
}
