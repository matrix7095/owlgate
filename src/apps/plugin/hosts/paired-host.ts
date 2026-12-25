import { CommandQueue } from "./command-queue.js";
import { closeSlot, newSlot } from "./open-terminals.js";
import { sleep } from "./wait.js";
import type { EnvCommandPriority, PairedEnvWorktreeEntry, RemoteCliResult, RemoteExecDiag, RepoOptionView } from "./types.js";

/** Everything that OwlGate remembers about one paired host while the plugin runs. No other module keeps state by the name of a host. */
export const SYNC_TERMINAL_IDLE_MS = 5 * 60_000;
/** Protects against a senseless wait. */
const MAX_LIMIT_MS = 10 * 60_000;

/** The folder in which OwlGate opens its terminals on the host, and the projects around it. */
export interface PersistedEnvWorktree {
  readonly selector: string; readonly isWindows: boolean; readonly repos: readonly RepoOptionView[]; readonly hiddenPaths?: readonly string[];
  readonly projectWorktrees?: readonly { readonly path: string; readonly project?: string | null; readonly projectId?: string | null; readonly repoId?: string | null }[];
  readonly worktrees: readonly PairedEnvWorktreeEntry[]; readonly stamp: string | null;
}
export interface ProjectList { readonly repos: readonly RepoOptionView[]; readonly hiddenPaths: readonly string[]; readonly ambiguousNames: readonly string[]; readonly fromWorkspaceFallback: boolean }
/** A read that is on its way. A second caller with the same question waits for the same answer. */
export interface PendingRead { readonly promise: Promise<RemoteCliResult>; readonly listeners: Array<(diag: RemoteExecDiag) => void> }

export class PairedHost {
  readonly reads = new Map<string, PendingRead>();
  readonly lookups = new Map<string, Promise<Record<string, unknown>>>();
  /** The terminal for commands, and the one in which `owlgate status` stays open. */
  readonly sync = newSlot();
  readonly status = newSlot();
  /** The question that the open status process answers. */
  session: { readonly scope: string; readonly expiry: NodeJS.Timeout } | null = null;
  /** Set when the CLI there can keep a status process open. `identity` is the host that said so. */
  sessionSupport: { readonly identity: string; retryAt: number } | null = null;
  /** Orca takes no more commands for this host before this time. */
  private limitedUntilMs = 0;
  /** The epoch in which tabs of an earlier run were last looked for. */
  sweptEpoch: number | null = null;
  workspace: PersistedEnvWorktree | null = null;
  projects: (ProjectList & { readonly stamp: string | null }) | null = null;
  /** Whether a folder is the root of a repository, by its path key. */
  readonly rootChecks = new Map<string, { readonly isRoot: boolean; readonly atMs: number }>();
  /** The lists above are out of date, and are read again when somebody next needs them. */
  isStale = false;
  private readonly commands = new CommandQueue();
  /** Asking for models takes up to a minute, so it does not wait behind commands, nor they behind it. */
  readonly modelQueue = new CommandQueue();
  private idleTimer: NodeJS.Timeout | undefined;

  constructor(readonly name: string) {}

  enqueue<T>(work: () => Promise<T>, priority: EnvCommandPriority, isReadOnly: boolean): Promise<T> {
    if (!isReadOnly) this.reads.clear();
    return this.commands.add(work, priority);
  }

  limitFor(waitMs: number): void { this.limitedUntilMs = Date.now() + Math.min(waitMs, MAX_LIMIT_MS); }
  get isLimited(): boolean { return Date.now() < this.limitedUntilMs; }
  /** The limit counts for the host, so another terminal or another way to ask does not get around it. False when it ends too late. */
  async waitForLimit(deadline: number): Promise<boolean> {
    const waitMs = this.limitedUntilMs - Date.now();
    if (waitMs <= 0) return true;
    if (waitMs >= deadline - Date.now()) return false;
    await sleep(waitMs);
    return Date.now() < deadline;
  }

  /** Closes the command terminal after a time without use, but never under a running command. */
  keepSyncOpen(): void {
    clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => (this.commands.isBusy ? this.keepSyncOpen() : closeSlot(this.sync)), SYNC_TERMINAL_IDLE_MS).unref();
  }

  /** Forgets the status process without closing its terminal. */
  dropSession(): void {
    clearTimeout(this.session?.expiry);
    this.session = null;
  }
  closeSession(): void {
    this.dropSession();
    closeSlot(this.status);
  }
  /** Closes both terminals. The next status finds out again what the CLI there can do. */
  closeTerminals(): void {
    this.closeSession();
    this.sessionSupport = null;
    clearTimeout(this.idleTimer);
    closeSlot(this.sync);
  }
  /** The epoch ended. The caller closes the terminals. */
  endEpoch(): void {
    this.reads.clear();
    this.dropSession();
    clearTimeout(this.idleTimer);
  }
  forgetWorkspace(): void { [this.workspace, this.projects] = [null, null]; }
}

const hosts = new Map<string, PairedHost>();
export function pairedHost(name: string): PairedHost {
  const known = hosts.get(name) ?? new PairedHost(name);
  hosts.set(name, known);
  return known;
}
export const allHosts = (): readonly PairedHost[] => [...hosts.values()];

/** A list that was asked for before this number changed must not be stored. */
let listEpoch = 0;
export const currentListEpoch = (): number => listEpoch;
export function invalidateHostApiWorkspaceCache(): void { listEpoch += 1; }

/** Tells two fakes, or two connections, apart in the key of a read. */
const objectIds = new WeakMap<object, number>();
let nextObjectId = 1;
export function objectId(object: object | undefined): number {
  if (!object) return 0;
  const id = objectIds.get(object) ?? nextObjectId++;
  objectIds.set(object, id);
  return id;
}
