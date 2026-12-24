import type { OrcaAgentStatusChangedEvent, OrcaWorkerApi, OrcaWorkspaceChangedEvent, OrcaWorkspaceCreatedEvent, OrcaWorkspaceRemovedEvent } from "orca/worker";
import { normalizeWorktreePathKey } from "../../../kernel/path-key.js";
import { isPlainObject } from "../../../kernel/utils.js";
import { invalidateHostApiWorkspaceCache } from "../hosts/paired-host.js";
import type { LiveUpdates } from "../snapshots/live-updates.js";
import type { SnapshotReader } from "../snapshots/reader.js";
import type { V1WorkspaceHostResponse } from "../views/replies.js";
import type { DiagnosticsLog } from "./diagnostics-log.js";
import type { LiveTerminals } from "./live-terminals.js";
import type { WorkerSession } from "./session.js";
import type { SnapshotCache } from "./snapshot-cache.js";
import type { WorkspaceIndex } from "./workspace-index.js";
import type { WorkspaceLocator } from "./workspace-locator.js";

const AGENT_WAIT_MS = 500, LIST_WAIT_MS = 200, SAME_PLACE_MS = 1_500;
interface Parts {
  readonly orca: OrcaWorkerApi; readonly session: WorkerSession; readonly index: WorkspaceIndex; readonly locator: WorkspaceLocator; readonly terminals: LiveTerminals; readonly snapshots: SnapshotCache;
  readonly reader: SnapshotReader; readonly live: LiveUpdates; readonly log: DiagnosticsLog; readonly now: () => number; readonly agentWaitMs?: number | undefined;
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
    const { orca, session, locator, log, now } = this.parts, startedAt = now();
    if ("context" in event) session.focusedWorkspaceId = textOf(event.context?.workspaceId);
    const seq = session.nextFocus(), isLate = () => session.isDisposed || session.isOutdated(seq);
    await locator.refresh();
    if (isLate()) return;
    const focus = await locator.locate({ isListFresh: true });
    if (isLate()) return;
    const { workspaceId, repoRoot, unresolved } = focus, hostId = focus.hostId ?? session.activeHost;
    log.add({
      level: unresolved ? "warn" : "info", event: "workspace.changed", hostId, durationMs: now() - startedAt,
      detail: `seq=${seq} resolved=${!unresolved} hostChanged=${hostId !== session.activeHost} repoChanged=${Boolean(repoRoot && session.chosenRepo(hostId) !== repoRoot)}`,
    });
    this.takeFocus(focus);
    if (workspaceId) orca.panels.post("v1.workspaceHost.changed", focus);
    if (focus.hostId === "local" && session.activeHost === "local") await this.showFocus(focus, seq);
  }
  private takeFocus({ hostId, repoRoot, workspaceId }: V1WorkspaceHostResponse): void {
    const { session, reader } = this.parts;
    if (workspaceId) session.focusedWorkspaceId = workspaceId;
    if (hostId === "local") {
      session.nextLocalFocus();
      reader.abandon(hostId);
    }
    if (hostId && repoRoot) {
      session.focusRepo(hostId, repoRoot);
      session.chooseRepo(hostId, repoRoot);
    }
  }
  /** When the panel shows this place already, a state that was read a moment ago is good enough. */
  private showFocus(focus: V1WorkspaceHostResponse, focusSeq: number): Promise<void> {
    const { snapshots, reader, live } = this.parts, known = snapshots.good("local")?.snap, place = normalizeWorktreePathKey(focus.repoRoot ?? focus.worktreePath), isShown = place !== "" && place === normalizeWorktreePathKey(known?.worktreeDiff?.worktreePath ?? known?.repoRoot);
    return live.pushLocal({ focus, focusSeq, ...(isShown && !reader.running("local") ? { maxAgeMs: SAME_PLACE_MS } : {}) });
  }
}
