import { clearDelegationProbeCache } from "../../../adapters/probe/index.js";
import { normRepoPathKey } from "../../../kernel/path-key.js";
import type { OrcaWorkerApi } from "orca/worker";
import { hostKeyLabel, parseHostKey } from "../host-key.js";
import { m } from "../i18n/index.js";
import { readLocalSnapshot } from "../hosts/local/snapshot.js";
import { PairedAccess, type RemoteHostOps } from "../hosts/paired/access.js";
import { readPairedSnapshot } from "../hosts/paired/snapshot.js";
import { invalidatePairedEnvRepos } from "../hosts/connections.js";
import type { OrcaCliHostEntry, RepoOptionView } from "../hosts/types.js";
import type { PolicySummaryView } from "../views/policy.js";
import type { V1WorkspaceHostResponse } from "../views/replies.js";
import type { V1PanelSnapshot } from "../views/snapshot.js";
import type { DiagnosticsLog } from "../worker/diagnostics-log.js";
import { type HostDirectory, hostOptions } from "../worker/host-directory.js";
import type { PolicyCache } from "../worker/policy-cache.js";
import type { WorkerSession } from "../worker/session.js";
import type { GoodSnapshot, SnapshotCache } from "../worker/snapshot-cache.js";
import type { WorkspaceLocator } from "../worker/workspace-locator.js";
import type { SnapshotBoard } from "./board.js";
import { type BackoffTable, keepGood, showWaiting, withRepo } from "./fallback.js";

const POLICY_TTL_MS = 600_000;

export interface SnapshotRequest {
  readonly hostId?: string | undefined; readonly repoRoot?: string | null | undefined;
  /** Asks the host, whatever is known. */ readonly force?: boolean | undefined; /** A known answer of this age is good enough. */ readonly maxAgeMs?: number | undefined;
  /** Delegation depends on the repository, so a policy overlay is not enough. */
  readonly exactRepo?: boolean | undefined;
  readonly bypassScriptCache?: boolean | undefined;
  /** The workspace that has the focus, and the focus change for which this is. After another change the request fails. */
  readonly focus?: V1WorkspaceHostResponse | undefined; readonly focusSeq?: number | undefined;
  /** The owner did not choose this repository. */ readonly isProbe?: boolean | undefined;
  /** The read must not start an update of the CLI. */ readonly skipUpdate?: boolean | undefined;
  /** The panel shows the first row under this number before the rest is known. */ readonly previewId?: number | undefined;
}
export interface FreshSnapshot { readonly snap: V1PanelSnapshot; readonly isReachable: boolean }

interface Parts {
  readonly orca: OrcaWorkerApi; readonly session: WorkerSession; readonly directory: HostDirectory; readonly locator: WorkspaceLocator; readonly snapshots: SnapshotCache; readonly policies: PolicyCache;
  readonly board: SnapshotBoard; readonly backoff: BackoffTable; readonly log: DiagnosticsLog; readonly now: () => number; readonly v1DbPath?: string | undefined; readonly remoteOps: () => RemoteHostOps;
  readonly whenRead: () => Promise<void>; readonly readPolicy: (hostId: string, repoRoot: string) => Promise<PolicySummaryView | null>;
  readonly isPolicyWriting: (hostId: string, repoRoot: string, repos?: readonly RepoOptionView[]) => boolean;
}
/** One request, with what was true when it began. */
interface Task { readonly request: SnapshotRequest; readonly hostId: string; /** Null for this machine. */ readonly envName: string | null; readonly visit: number; localSeq: number }
interface Fetch extends Task { readonly isNewest: () => boolean; readonly seq: number; readonly startedAt: number; readonly repoRoot: string | null; readonly active: string | null; readonly hosts: readonly OrcaCliHostEntry[]; readonly readyAt: number }

const isSameRepo = (a: string | null | undefined, b: string | null | undefined): boolean => normRepoPathKey(a ?? "") === normRepoPathKey(b ?? "");

/** Reads the state of a host. Late answers never replace newer ones, and a question that is on its way is not asked twice. */
export class SnapshotReader {
  private readonly reads = new Map<string, Promise<V1PanelSnapshot>>();
  private readonly newest = new Map<string, number>();
  private readonly forced: Array<(hostId: string) => void> = [];
  private readonly listeners: Array<(fresh: FreshSnapshot) => void> = [];
  constructor(private readonly parts: Parts) {}

  /** Called when the owner asks for new data of a host. */
  onForce(listener: (hostId: string) => void): void { this.forced.push(listener); }
  /** Called when a host answered and nothing newer is on its way. */
  onFresh(listener: (fresh: FreshSnapshot) => void): void { this.listeners.push(listener); }

  /** The read of a host that is on its way, for any repository. */
  running(hostId: string): Promise<V1PanelSnapshot> | null {
    return this.reads.get(hostId) ?? [...this.reads].find(([key]) => key.startsWith(`${hostId}\0`))?.[1] ?? null;
  }
  /** What is being read for this host is out of date before it arrives. */
  abandon(hostId: string): void { this.newest.set(hostId, (this.newest.get(hostId) ?? 0) + 1); }

  async read(request: SnapshotRequest = {}): Promise<V1PanelSnapshot> {
    const { session, whenRead } = this.parts, hostId = session.hostOf(request.hostId), host = parseHostKey(hostId);
    this.checkFocus(request);
    const task: Task = { request, hostId, envName: host.kind === "paired" ? host.envName : null, visit: session.focusSeq, localSeq: session.localFocusSeq };
    if (request.force) for (const listener of this.forced) listener(hostId);
    if (!task.envName && (request.force || request.bypassScriptCache)) clearDelegationProbeCache();
    await whenRead();
    this.checkFocus(request);
    return await this.fromCache(task) ?? (task.envName ? this.readPaired(task, task.envName) : this.readLocal(task));
  }
  private checkFocus({ focusSeq }: SnapshotRequest): void { if (this.parts.session.isOutdated(focusSeq)) throw new Error("OBSOLETE_WORKSPACE_REQ"); }

  /** What the panel can show at once, without a question to the host. */
  async known(hostId: string, repoRoot: string | null | undefined): Promise<V1PanelSnapshot | null> {
    const { snapshots, board, whenRead } = this.parts;
    await whenRead();
    const last = snapshots.last(hostId);
    if (last && (last.dataStale || last.cliMissing || last.hostError || last.hosts.find((host) => host.hostId === hostId)?.stale)) return board.describe(last);
    const exact = repoRoot ? snapshots.goodRepo(hostId, repoRoot) : undefined, entry = exact ?? snapshots.good(hostId), base = entry?.snap ?? last;
    if (!base) return null;
    // Recovering on a sibling repository does not restore this entry's freshness.
    const known = repoRoot && base.repoRoot !== repoRoot ? withRepo(base, repoRoot, this.parts.policies.get(hostId, repoRoot)?.policy) : base;
    return board.describe(entry?.liveAt === undefined && !known.persistPruned ? { ...known, dataStale: true } : known);
  }

  /** On this machine the focus can move to another repository while the request waits. */
  private repoOf({ request, hostId, envName, localSeq }: Task): string | null {
    const { session } = this.parts, { repoRoot, focus, focusSeq } = request, chosen = session.chosenRepo(hostId);
    if (repoRoot) return repoRoot;
    if (!envName && focusSeq === undefined && session.localFocusSeq !== localSeq) return session.shownRepo(hostId);
    if (focus?.hostId === hostId && focus.repoRoot) return focus.repoRoot;
    return chosen ?? (envName ? null : session.focusedRepo(hostId));
  }
  private isOver({ request, hostId, envName, localSeq }: Task): boolean {
    const { session } = this.parts;
    const chosen = session.chosenRepo(hostId);
    return session.isOutdated(request.focusSeq) || (!envName && session.localFocusSeq !== localSeq) ||
      Boolean((request.exactRepo || request.force) && request.repoRoot && chosen && !isSameRepo(request.repoRoot, chosen));
  }

  private async fromCache(task: Task): Promise<V1PanelSnapshot | null> {
    const { snapshots, policies, now } = this.parts, { request, hostId } = task, { force, maxAgeMs = 0 } = request, repoRoot = this.repoOf(task);
    const usable = (entry: GoodSnapshot | undefined) => {
      const ageMs = entry?.liveAt === undefined ? -1 : now() - entry.liveAt;
      return entry && !entry.snap.hostError && ageMs >= 0 && ageMs < maxAgeMs ? entry.snap : undefined;
    };
    if (force || maxAgeMs <= 0) return null;
    const host = usable(snapshots.good(hostId)), exact = repoRoot ? usable(snapshots.goodRepo(hostId, repoRoot)) ?? (host?.repoRoot === repoRoot ? host : undefined) : host;
    if (exact || !host || !repoRoot || request.exactRepo) return exact ? this.adopt(task, exact) : null;
    const policy = policies.fresh(hostId, repoRoot, maxAgeMs)?.policy ?? await this.readPolicy(hostId, repoRoot);
    this.checkFocus(request);
    return policy ? this.adopt(task, withRepo(host, repoRoot, policy)) : null;
  }
  private async readPolicy(hostId: string, repoRoot: string): Promise<PolicySummaryView | undefined> {
    const { readPolicy, policies } = this.parts, policy = await readPolicy(hostId, repoRoot).catch(() => null);
    if (!policy || policy.source === "error") return undefined;
    policies.put(hostId, repoRoot, policy);
    policies.save();
    return policy;
  }
  /** A known snapshot of this machine becomes the newest one again when it shows the repository in use. */
  private adopt(task: Task, snap: V1PanelSnapshot): V1PanelSnapshot {
    const { session, snapshots, board } = this.parts, { hostId, envName } = task, shown = session.shownRepo(hostId);
    const isAdopted = !envName && !this.isOver(task) && (!shown || isSameRepo(snap.repoRoot, shown)) && snapshots.last(hostId) !== snap;
    return isAdopted ? board.commit(snap) : board.describe(snap);
  }

  private async readPaired(task: Task, envName: string): Promise<V1PanelSnapshot> {
    const { policies, log } = this.parts, { hostId, request } = task, repoRoot = this.repoOf(task), running = this.reads.get(hostId);
    if (request.force) {
      invalidatePairedEnvRepos(envName);
      return this.start(task, hostId, true);
    }
    const waiting = this.whileWaiting(hostId, repoRoot);
    if (waiting) return waiting;
    // A return to the same target needs a new observation, even with an older read still running.
    if (request.focusSeq !== undefined) {
      this.checkFocus(request);
      return this.start(task, hostId, true);
    }
    if (!running) return this.start(task, hostId, false);
    log.add({ level: "info", event: "snapshot.cache", hostId, detail: "source=inflight" });
    const base = await running;
    if (!repoRoot || base.repoRoot === repoRoot) return base;
    if (request.exactRepo) return this.start(task, `${hostId}\0${repoRoot}`, false);
    const policy = policies.get(hostId, repoRoot)?.policy ?? await this.readPolicy(hostId, repoRoot);
    return policy ? withRepo(base, repoRoot, policy) : this.start(task, `${hostId}\0${repoRoot}`, false);
  }
  /** A host that failed a moment ago is not asked again yet. */
  private whileWaiting(hostId: string, repoRoot: string | null): V1PanelSnapshot | null {
    const { snapshots, backoff, board, log } = this.parts, wait = backoff.active(hostId), good = snapshots.good(hostId)?.snap, last = snapshots.last(hostId), base = good ?? last;
    const known = wait && base ? showWaiting({ good, last }, wait, repoRoot, this.knownPolicy(base, repoRoot)) : null;
    if (!wait || !known) return null;
    log.add({ level: "info", event: "snapshot.cache", hostId, detail: `source=backoff failures=${wait.failures} retryMs=${backoff.waitMs(hostId)}` });
    const snap = board.describe(known);
    board.notify(snap);
    return snap;
  }
  private knownPolicy(base: V1PanelSnapshot, repoRoot: string | null): PolicySummaryView | undefined {
    return !repoRoot || base.repoRoot === repoRoot ? base.policy : this.parts.snapshots.goodRepo(base.hostId, repoRoot)?.snap.policy;
  }

  private async readLocal(task: Task): Promise<V1PanelSnapshot> {
    const { session } = this.parts, { request, hostId } = task, running = request.force ? null : this.running(hostId);
    if (!running) return this.start(task, `${hostId}\0${this.repoOf(task) ?? ""}`, Boolean(request.force));
    const base = await running;
    this.checkFocus(request);
    const repoRoot = this.repoOf(task), { focus } = request, compared = focus && (focus.hostId === hostId ? focus.repoRoot ?? focus.worktreePath : repoRoot);
    // The request asks for whatever has the focus now, so it is not late.
    if (!request.repoRoot && request.focusSeq === undefined) task.localSeq = session.localFocusSeq;
    const isSame = (!repoRoot || isSameRepo(base.repoRoot, repoRoot)) && (!compared || isSameRepo(base.worktreeDiff?.worktreePath ?? base.repoRoot, compared));
    return isSame ? this.adopt(task, base) : this.start(task, `${hostId}\0${repoRoot ?? ""}`, false);
  }

  private start(task: Task, key: string, force: boolean): Promise<V1PanelSnapshot> {
    const running = force ? undefined : this.reads.get(key);
    if (running) return running;
    const { hostId } = task, isOver = this.isOver(task), seq = isOver ? -1 : (this.newest.get(hostId) ?? 0) + 1;
    if (!isOver) this.newest.set(hostId, seq);
    const reading: Promise<V1PanelSnapshot> = this.fetch(task, seq).finally(() => { if (this.reads.get(key) === reading) this.reads.delete(key); });
    this.reads.set(key, reading);
    return reading;
  }

  private async fetch(task: Task, seq: number): Promise<V1PanelSnapshot> {
    const { session, directory, locator, log, now } = this.parts, { request, hostId, envName } = task, startedAt = now(), hosts = await directory.discover(), listedAt = now();
    if (directory.issue) log.add({ level: "warn", event: "hosts.discover", hostId: "local", detail: directory.issue });
    const focus = request.focus ?? await locator.locate({ hosts }), focused = focus.hostId === hostId && !this.isOver(task) ? focus.repoRoot : null, asked = request.repoRoot ?? null;
    if (focused) session.focusRepo(hostId, focused);
    else if (envName && asked && !session.focusedRepo(hostId)) session.focusRepo(hostId, asked);
    const active = focused ?? session.focusedRepo(hostId) ?? (this.isOver(task) ? null : asked) ?? session.chosenRepo(hostId), fetch = { ...task, isNewest: () => this.newest.get(hostId) === seq, seq, startedAt, repoRoot: asked ?? (session.isFollowing ? active : session.chosenRepo(hostId) ?? active), active, hosts, readyAt: now() };
    return envName ? this.fetchPaired(fetch, envName, `discoverMs=${listedAt - startedAt} workspaceMs=${fetch.readyAt - listedAt}`) : this.fetchLocal(fetch);
  }

  private async fetchLocal(task: Fetch): Promise<V1PanelSnapshot> {
    const { orca, session, board, log, now, v1DbPath } = this.parts, { request, hostId, repoRoot, startedAt } = task;
    const raw = await readLocalSnapshot(orca.host, {
      repoRoot, activeWorkspaceRepo: task.active, hosts: hostOptions(task.hosts, session.activeHost, session.locale), nowMs: now(), locale: session.locale,
      ...(request.force || request.bypassScriptCache ? { bypassScriptCache: true } : {}), ...(v1DbPath ? { v1DbPath } : {}),
    });
    const shown = session.shownRepo(hostId), isShown = !shown || !raw.repoRoot || request.repoRoot === raw.repoRoot || isSameRepo(raw.repoRoot, shown), isKept = task.isNewest() && !this.isOver(task) && isShown;
    const snap = isKept ? board.commit(raw) : board.describe(raw), { error } = snap.policy;
    log.add({ level: error ? "warn" : "info", event: "v1.snapshot", hostId, durationMs: now() - startedAt, detail: `pipelines=${snap.pipelines.length} repo=${snap.repoRoot ?? "none"}${error ? ` policyErr=${error}` : ""}` });
    if (isKept && !request.skipUpdate) this.announce({ snap, isReachable: true });
    return snap;
  }

  private async fetchPaired(task: Fetch, envName: string, timing: string): Promise<V1PanelSnapshot> {
    const { session, policies, board, log, now, isPolicyWriting, remoteOps } = this.parts, { request, hostId, repoRoot, active, seq, isNewest } = task;
    const known = active && !isPolicyWriting(hostId, active) ? policies.fresh(hostId, active, POLICY_TTL_MS)?.policy ?? null : null;
    this.checkFocus(request);
    const raw = await readPairedSnapshot(new PairedAccess(envName, { ...remoteOps(), statusVisit: task.visit }), {
      hostId, hosts: hostOptions(task.hosts, session.activeHost, session.locale), repoRoot, activeWorkspaceRepo: active, cachedActiveWorkspacePolicy: known,
      onActiveWorkspacePolicy: (repo, policy) => { if (!isPolicyWriting(hostId, repo)) policies.put(hostId, repo, policy); },
      ...(request.previewId !== undefined && request.repoRoot ? { onPreview: (preview: V1PanelSnapshot) => this.preview(task, request.previewId!, preview) } : {}),
    });
    const isNow = isNewest() && !this.isOver(task), { shown, isFailed, isReachable } = this.judge(task, raw, isNow);
    const snap = isNow ? board.commitPairedStatus(shown) : board.describe(shown);
    log.add({
      level: snap.hostError || snap.cliMissing ? "warn" : "info", event: "v1.snapshot", hostId, durationMs: now() - task.startedAt,
      detail: `seq=${seq} source=live ${timing} statusMs=${now() - task.readyAt} pipelines=${snap.pipelines.length} stale=${isFailed} ${snap.hostError ?? ""}`,
    });
    if (!isNow && request.focusSeq !== undefined) throw new Error("OBSOLETE_WORKSPACE_REQ");
    if (isNow && !request.skipUpdate) this.announce({ snap, isReachable });
    return snap;
  }
  /** A failure keeps the last good state on the screen, and makes the next question wait. */
  private judge({ hostId, repoRoot }: Fetch, raw: V1PanelSnapshot, isNow: boolean): { readonly shown: V1PanelSnapshot; readonly isFailed: boolean; readonly isReachable: boolean } {
    const { session, snapshots, backoff } = this.parts, entry = raw.hosts.find((host) => host.hostId === hostId), isFailed = Boolean(raw.dataStale || (entry?.stale && raw.hostError));
    if (!isFailed) {
      if (isNow) backoff.clear(hostId);
      return { shown: raw, isFailed, isReachable: true };
    }
    const isReachable = Boolean(raw.cliUpdateAvailable && entry?.reachable && !entry.stale), error = raw.hostError ?? m.worker_host_unreachable({ envName: hostKeyLabel(hostId) }, { locale: session.locale }), good = snapshots.good(hostId)?.snap;
    if (isNow) backoff.fail(hostId, error, isReachable);
    return { shown: good && !raw.cliMissing ? keepGood(raw, good, repoRoot, this.knownPolicy(good, repoRoot), error) : raw, isFailed, isReachable };
  }
  private preview({ hostId, isNewest, seq, startedAt }: Fetch, id: number, preview: V1PanelSnapshot): void {
    const { orca, session, log, now } = this.parts;
    if (!isNewest() || session.isDisposed || session.activeHost !== hostId || session.chosenRepo(hostId) !== preview.repoRoot) return;
    log.add({ level: "info", event: "snapshot.preview", hostId, durationMs: now() - startedAt, detail: `seq=${seq} transport=forward` });
    orca.panels.post("v1.snapshot.preview", { id, preview });
  }
  private announce(fresh: FreshSnapshot): void { for (const listener of this.listeners) listener(fresh); }
}
