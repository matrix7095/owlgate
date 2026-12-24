import type { OrcaWorkerApi } from "orca/worker";
import { envNameOf, toHostKey } from "../host-key.js";
import type { HostClient } from "../hosts/client.js";
import { LocalClient, type LocalClientOptions } from "../hosts/local/client.js";
import { PairedAccess, type RemoteHostOps } from "../hosts/paired/access.js";
import { pairedClient } from "../hosts/paired/client.js";
import type { PairedEnvWorktreeEntry } from "../hosts/types.js";
import type { SupportedLocale } from "../i18n/index.js";
import type { BackoffTable } from "../snapshots/fallback.js";
import type { DiagnosticsLog } from "./diagnostics-log.js";
import type { HostDirectory } from "./host-directory.js";
import type { WorkerSession } from "./session.js";
import type { SnapshotCache } from "./snapshot-cache.js";
import type { WorkspaceIndex } from "./workspace-index.js";

interface Parts {
  readonly orca: OrcaWorkerApi; readonly session: WorkerSession; readonly directory: HostDirectory; readonly index: WorkspaceIndex; readonly snapshots: SnapshotCache; readonly backoff: BackoffTable; readonly log: DiagnosticsLog;
  readonly given: RemoteHostOps | undefined; readonly local: Omit<LocalClientOptions, "locale">;
}

/** Gives the client of a host. This is the only place in the worker that chooses between this machine and a paired host. */
export class HostClients {
  constructor(private readonly parts: Parts) {}

  async for(hostId: string, locale = this.parts.session.locale): Promise<HostClient> {
    const { directory, local } = this.parts, envName = envNameOf(hostId);
    if (!envName) return new LocalClient({ ...local, locale });
    await directory.needIds(envName);
    return pairedClient(envName, this.remoteOps(locale));
  }

  async worktrees(envName: string, force: boolean): Promise<readonly PairedEnvWorktreeEntry[]> {
    const worktrees = await new PairedAccess(envName, this.remoteOps()).listWorktrees(force);
    this.parts.index.addWorktrees(toHostKey(`env:${envName}`), worktrees);
    return worktrees;
  }

  /** What the calls to paired hosts need from the worker, and what they report to it. */
  remoteOps(locale: SupportedLocale = this.parts.session.locale): RemoteHostOps {
    const { orca, directory, index, log, given } = this.parts;
    return {
      resolveEnvId: (name) => directory.envId(name), resolveRuntimeId: (name) => directory.runtimeId(name), hostApi: orca.host, ...given, locale,
      onDiag: (level, event, hostId, detail) => {
        given?.onDiag?.(level, event, hostId, detail);
        log.add({ level, event, hostId, detail });
      },
      onWorktrees: (envName, worktrees) => {
        given?.onWorktrees?.(envName, worktrees);
        index.addWorktrees(toHostKey(`env:${envName}`), worktrees);
      },
      onExecDiag: (diag) => {
        given?.onExecDiag?.(diag);
        log.addCommand(toHostKey(`env:${diag.envName}`), diag);
      },
      watch: (name, root) => this.watch(toHostKey(`env:${name}`), root),
    };
  }
  /** A host can tell by itself that its state changed. That is useful only for the repository that is shown now. */
  private watch(hostId: string, root: string): (() => void) | undefined {
    const { orca, session, snapshots, backoff, log } = this.parts, isShown = () => !session.isDisposed && session.activeHost === hostId && (session.chosenRepo(hostId) ?? session.focusedRepo(hostId) ?? root) === root;
    return isShown() ? () => {
      if (!isShown()) return;
      backoff.clear(hostId);
      snapshots.expire(hostId);
      log.add({ level: "info", event: "status.changed", hostId, detail: "transport=forward" });
      orca.panels.post("v1.status.changed", { hostId });
    } : undefined;
  }
}
