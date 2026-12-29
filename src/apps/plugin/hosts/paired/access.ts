import { compact } from "../../../../kernel/compact.js";
import { DEFAULT_LOCALE, type SupportedLocale } from "../../i18n/index.js";
import { installCliOnPairedEnv, type InstallResult } from "../install.js";
import type { ProjectList } from "../paired-host.js";
import { canOverlapPairedStatus, listPairedEnvReposWithMetaAsync, listPairedEnvWorktreesAsync } from "../project-lists.js";
import { type RemoteCliOptions, runBatchConfigPathOnPairedEnv, runCliOnPairedEnv } from "../run-cli.js";
import type { HostApiBridge, HostApiRemoteContext, PairedEnvWorktreeEntry, RemoteCliResult, RemoteExecDiag, RepoOptionView } from "../types.js";

/** How the worker reaches its paired hosts. A test replaces the functions that would leave this machine. */
export interface RemoteHostOps {
  readonly statusVisit?: number;
  readonly runRemote?: (envName: string, args: readonly string[]) => Promise<RemoteCliResult>;
  readonly probeRepoRoots?: (envName: string, paths: readonly string[]) => Promise<ReadonlyMap<string, RemoteCliResult> | null>;
  readonly listRepos?: (envName: string) => Promise<readonly RepoOptionView[]>;
  readonly listWorktrees?: (envName: string, opts?: { readonly force?: boolean }) => Promise<readonly PairedEnvWorktreeEntry[]>;
  readonly installCli?: (envName: string) => Promise<{ readonly ok: boolean; readonly message: string }>;
  readonly orcaBin?: string;
  readonly hostApi?: HostApiBridge; readonly resolveEnvId?: (envName: string) => string | null; readonly resolveRuntimeId?: (envName: string) => string | null;
  readonly watch?: (name: string, root: string) => (() => void) | undefined;
  readonly onExecDiag?: (diag: RemoteExecDiag) => void;
  readonly onDiag?: (level: "info" | "warn" | "error", event: string, hostId: string, detail: string) => void;
  readonly onWorktrees?: (envName: string, worktrees: readonly PairedEnvWorktreeEntry[]) => void;
  readonly locale?: SupportedLocale;
}

const NO_PROJECTS: ProjectList = { repos: [], hiddenPaths: [], ambiguousNames: [], fromWorkspaceFallback: false };

/** The calls to one paired host. */
export class PairedAccess {
  readonly locale: { readonly locale: SupportedLocale };
  constructor(readonly name: string, private readonly ops: RemoteHostOps = {}) { this.locale = { locale: ops.locale ?? DEFAULT_LOCALE }; }

  run(args: readonly string[]): Promise<RemoteCliResult> {
    const { runRemote, watch, statusVisit } = this.ops;
    return runRemote ? runRemote(this.name, args) : runCliOnPairedEnv(this.name, args, { ...this.options(), ...compact({ watch, statusVisit }) });
  }

  installCli(): Promise<InstallResult> {
    const { installCli, locale, orcaBin } = this.ops;
    return installCli ? installCli(this.name) : installCliOnPairedEnv(this.name, compact({ locale, orcaBin }));
  }

  /** Asks for the root of several folders with one command. Null when it has to be one command for each. */
  async checkRoots(paths: readonly string[]): Promise<ReadonlyMap<string, RemoteCliResult> | null> {
    const { probeRepoRoots, runRemote, orcaBin } = this.ops;
    if (paths.length < 2 || (runRemote && !probeRepoRoots)) return null;
    try { return await (probeRepoRoots ? probeRepoRoots(this.name, paths) : runBatchConfigPathOnPairedEnv(this.name, paths, { ...this.options(), ...compact({ orcaBin }) })); } catch { return null; }
  }

  async listProjects(): Promise<ProjectList> {
    const { listRepos } = this.ops;
    try { return listRepos ? { ...NO_PROJECTS, repos: await listRepos(this.name) } : await listPairedEnvReposWithMetaAsync(this.name, undefined, undefined, this.context()); } catch (err) {
      this.log("warn", "remote.repos", `listRepos failed: ${err instanceof Error ? err.message : String(err)}`);
      return NO_PROJECTS;
    }
  }
  listWorktrees(force: boolean): Promise<readonly PairedEnvWorktreeEntry[]> {
    const { listWorktrees, listRepos, runRemote } = this.ops;
    if (listWorktrees) return listWorktrees(this.name, { force });
    return listRepos || runRemote ? Promise.resolve([]) : listPairedEnvWorktreesAsync(this.name, undefined, undefined, this.context(), { force });
  }
  /** True when a status can be read before the projects are known. */
  canReadEarly(): boolean { return Boolean(this.ops.listRepos ?? this.ops.runRemote) || canOverlapPairedStatus(this.name, this.context()); }

  private context(): HostApiRemoteContext {
    const { hostApi, resolveEnvId, resolveRuntimeId, onWorktrees } = this.ops;
    return compact({ hostApi, envId: resolveEnvId?.(this.name), runtimeId: resolveRuntimeId?.(this.name), onWorktrees });
  }
  private options(): RemoteCliOptions {
    return { ...this.context(), ...compact({ onExecDiag: this.ops.onExecDiag }), onDiag: (level, detail) => this.log(level, "remote.transport", detail) };
  }
  private log(level: "info" | "warn" | "error", event: string, detail: string): void { this.ops.onDiag?.(level, event, `env:${this.name}`, detail); }
}
