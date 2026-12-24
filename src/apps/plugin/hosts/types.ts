import type { RunOrcaJson } from "../../../adapters/orca-cli/async.js";
import type { CliOutput } from "../../../contracts/index.js";

/** What the modules of this folder pass to each other and to the worker. */
export type RunOrcaJsonFn = RunOrcaJson;
export type EnvCommandPriority = "high" | "low";
export type HostDiscoveryIssue = "orca_cli_missing" | "host_list_failed";

export interface OrcaCliHostEntry { readonly hostId: string; readonly label: string; readonly kind: "local" | "environment"; readonly envName?: string; readonly envId?: string; readonly runtimeId?: string; readonly platform?: string }
export interface CliHostsRes { readonly hosts: readonly OrcaCliHostEntry[]; readonly error?: HostDiscoveryIssue }
export interface RepoOptionView { readonly path: string; readonly name: string; readonly hasOverride?: boolean; readonly aliasPaths?: readonly string[] }
export interface PairedEnvWorktreeEntry { readonly id: string; readonly repoId: string | null; readonly path: string; readonly displayName?: string; readonly branch?: string | null }
export interface ModelOptionView { readonly id: string; readonly agent: string; readonly model: string; readonly family: string; readonly label?: string; readonly efforts?: readonly ("low" | "medium" | "high" | "xhigh")[] }

/** The part of Orca's plugin interface that reaches another host. */
export interface HostApiBridge { readonly call: (method: string, params?: Record<string, unknown>) => Promise<unknown>; readonly has?: (method: string) => boolean; readonly api?: { readonly major: number; readonly minor: number } }
type OnWorktrees = (envName: string, worktrees: readonly PairedEnvWorktreeEntry[]) => void;
export interface HostApiRemoteContext { readonly hostApi?: HostApiBridge; readonly envId?: string | null; readonly runtimeId?: string | null; readonly onWorktrees?: OnWorktrees }

/** `cliMissing` is set only when the host itself says so. A connection that fails says nothing about the CLI. */
export interface RemoteCliResult { readonly forwarded?: boolean; readonly ok: boolean; readonly output: CliOutput | null; readonly error?: string; readonly cliMissing?: boolean; readonly statusSessionMs?: number }
export type TerminalMode = "create" | "send" | "recreate";
export interface TermMetrics { readonly mode: TerminalMode; readonly stageMs: number; readonly readPolls: number; readonly readMs: number; readonly totalMs: number; readonly spawns: number }
/** One finished call, for the diagnostics. */
export interface RemoteExecDiag extends TermMetrics {
  readonly bytes?: number; readonly computeMs?: number; readonly delta?: boolean;
  readonly envName: string; readonly command: string; readonly transport: "host_api" | "orca_subprocess" | "forward"; readonly queueMs?: number; readonly ok: boolean; readonly error?: string;
}
