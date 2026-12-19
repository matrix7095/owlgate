import type { CliOutput } from "../../../contracts/index.js";
import { STATUS_FRAME_LIMIT } from "../../shared/panel-status.js";

export const DNS_RESULT_ORDER_FLAG = "--dns-result-order=ipv4first";
export const HAPPY_EYEBALLS_TIMEOUT_FLAG = "--network-family-autoselection-attempt-timeout=2000";

export const RELEASE_TAG_RE = /^v\d+\.\d+\.\d+(?:-[0-9A-Za-z]+(?:\.[0-9A-Za-z]+)*)?$/;
export const GATE_EFFORTS = new Set(["low", "medium", "high", "xhigh"]);
export const FALLBACK_GATE_AGENTS = ["claude", "codex"] as const;
export const CLI_HOSTS_CACHE_TTL_MS = 120_000;
export const HOST_API_WORKSPACES_TTL_MS = 60_000;
export const HOST_API_SCROLLBACK_ROTATE_LINES = 1_800;
export const MAX_WIN_ENCODED_CMD_CHARS = 3_500;
export const MAX_TERMINAL_LINES = 20_000;
export const CHUNK_INLINE_MAX_B64_CHARS = STATUS_FRAME_LIMIT;
export const CHUNK_SLICE_CHARS = 90_000;
export const CHUNK_MAX_SLICES = 40;
export const POSIX_SEND_MAX_INLINE_BYTES = 768;
export const POSIX_SEND_B64_CHUNK_CHARS = 384;
export const LARGE_OUTPUT_COMMANDS = new Set(["status", "report"]);
export const STATUS_TITLE = "[owlgate · status]";
export const INSTALL_TITLE = "[owlgate · install]";
export const SYNC_TERMINAL_IDLE_MS = 5 * 60_000;
export const MANAGED_SYNC_TITLES = new Set(["[owlgate · sync]", "[owlgate · models]", STATUS_TITLE]);
export const UNIX_SHIM_MARKER = "# owlgate-plugin-shim";
export const WIN_SHIM_MARKER = "rem owlgate-plugin-shim";
export const INSTALL_READY_MARKER = "@@OG-INSTALL-READY";
export const PAYLOAD_BEGIN_MARKER = "@@OG-PAYLOAD-BEGIN";
export const PAYLOAD_END_MARKER = "@@OG-PAYLOAD-END";
export const SHA256_HEX_RE = /^[0-9a-f]{64}$/;
export const INSTALL_OK_RE = /^@@OG-INSTALL-OK(?:\s+(.*))?$/;
export const INSTALL_ERR_RE = /^@@OG-INSTALL-ERR\b/;
export const SAFE_RESUME_SESSION_ID_RE = /^[A-Za-z0-9_.:-]{1,160}$/;
export const ORCA_PLUGINS_DIR_RE = /[\\/](?:appdata[\\/](?:roaming|local)|\.config|library[\\/]application support)[\\/]orca[\\/]plugins[\\/][^\\/]*owlgate[^\\/]*(?:[\\/][^\\/]+)?[\\/]bin[\\/]owlgate\.mjs$/i;
export const BUNDLED_CLI_REQUIRED_FILES = ["bin/owlgate.mjs", "bin/owlgate.bundle.mjs", "policy/default.yaml", "policy/l2-rules.yaml"] as const;
export const BUNDLED_CLI_OPTIONAL_FILES = [
  "prompts/reviewer.md", "prompts/oracle-plan.md", "prompts/oracle-decide.md", "prompts/oracle-arbitrate.md",
  "policy/rubrics/reviewer-lean-diff.md", "policy/rubrics/reviewer-new-comments.md",
  "policy/rubrics/oracle-plan-sharpen.md", "policy/rubrics/oracle-decide-premortem.md",
  "policy/rubrics/responsibility-ledger.md",
] as const;
export const HANDLE_GONE_CODE_RE = /^(?:terminal_handle_stale|terminal_not_found|not_found|unknown_terminal)$/i;
export const HANDLE_GONE_MSG_RE = /\b(?:terminal_handle_stale|terminal_not_found|no such terminal|terminal (?:not found|does not exist|is closed|already closed)|unknown terminal)\b/i;

export interface OrcaCliHostEntry { readonly hostId: string; readonly label: string; readonly kind: "local" | "environment"; readonly envName?: string; readonly envId?: string; readonly runtimeId?: string; readonly platform?: string }
export interface RepoOptionView { readonly path: string; readonly name: string; readonly hasOverride?: boolean; readonly aliasPaths?: readonly string[] }
export interface PairedEnvWorktreeEntry { readonly id: string; readonly repoId: string | null; readonly path: string; readonly displayName?: string; readonly branch?: string | null }
export interface ModelOptionView { readonly id: string; readonly agent: string; readonly model: string; readonly family: string; readonly label?: string; readonly efforts?: readonly ("low" | "medium" | "high" | "xhigh")[] }
export interface RemoteCliResult { readonly forwarded?: boolean; readonly ok: boolean; readonly output: CliOutput | null; readonly error?: string; readonly cliMissing?: boolean; readonly statusSessionMs?: number }
export type RunOrcaJsonFn = (bin: string, args: readonly string[], timeoutMs: number) => Promise<Record<string, unknown>>;
export type EnvCommandPriority = "high" | "low";
export interface HostApiBridge { readonly call: (method: string, params?: Record<string, unknown>) => Promise<unknown>; readonly has?: (method: string) => boolean; readonly api?: { readonly major: number; readonly minor: number } }
export interface HostApiRemoteContext { readonly hostApi?: HostApiBridge; readonly envId?: string | null; readonly runtimeId?: string | null; readonly onWorktrees?: (envName: string, worktrees: readonly PairedEnvWorktreeEntry[]) => void }
export interface RemoteExecDiag {
  readonly bytes?: number; readonly computeMs?: number; readonly delta?: boolean;
  readonly envName: string; readonly command: string; readonly transport: "host_api" | "orca_subprocess" | "forward"; readonly queueMs?: number; readonly mode: "create" | "send" | "recreate";
  readonly stageMs: number; readonly readPolls: number; readonly readMs: number; readonly totalMs: number; readonly spawns: number; readonly ok: boolean; readonly error?: string;
}
export interface OrcaModelListRaw { readonly ok?: boolean; readonly error?: unknown; readonly result?: { readonly models?: ReadonlyArray<Record<string, unknown>> } }
export interface BundledCliPayload { readonly version: string; readonly sha256: string; readonly base64: string; readonly fileNames: readonly string[] }

export interface PersistedEnvWorktree {
  readonly selector: string; readonly isWindows: boolean; readonly repos: readonly RepoOptionView[]; readonly hiddenPaths?: readonly string[];
  readonly projectWorktrees?: readonly { readonly path: string; readonly project?: string | null; readonly projectId?: string | null; readonly repoId?: string | null }[];
  readonly worktrees: readonly PairedEnvWorktreeEntry[]; readonly stamp: string | null;
}
export interface OrcaEnvironmentRecord { readonly id?: string; readonly name?: string; readonly runtimeId?: string }
export interface SyncTerminalHandle { readonly handle: string; readonly selector: string; readonly isWindows: boolean; readonly orcaBin: string; readonly runJson: RunOrcaJsonFn; cursor: number | null }
export interface HostApiSyncTerminalHandle { readonly terminalId: string; readonly workspaceId: string; readonly isWindows: boolean; readonly hostApi: HostApiBridge }
export interface HostApiWorkspaceRow {
  readonly id?: string; readonly name?: string; readonly kind?: "git" | "folder" | string; readonly projectKind?: "git" | "folder" | string;
  readonly project?: string | null; readonly projectId?: string | null; readonly repoId?: string | null; readonly repoName?: string | null;
  readonly isMainWorktree?: boolean; readonly path?: string; readonly branch?: string | null; readonly hostId?: string | null;
}
export interface HostApiProjectRow { readonly id?: string; readonly name?: string; readonly kind?: "git" | "folder" | string; readonly hostId?: string | null; readonly path?: string; readonly hidden?: boolean }
export interface HostApiPairedWorktree extends PersistedEnvWorktree { readonly workspaceId: string }
export interface TermMetrics { readonly mode: "create" | "send" | "recreate"; readonly stageMs: number; readonly readPolls: number; readonly readMs: number; readonly totalMs: number; readonly spawns: number }
export interface CachedHostList<T> { readonly epoch: number; readonly atMs: number; readonly rows: readonly T[] }
export interface TerminalReadResult { readonly ok?: boolean; readonly result?: { readonly terminal?: { readonly status?: string; readonly tail?: readonly string[]; readonly limited?: boolean; readonly oldestCursor?: number | null; readonly nextCursor?: number | null; readonly latestCursor?: number | null } } }
export type HostDiscoveryIssue = "orca_cli_missing" | "host_list_failed";
export type CliHostsRes = { readonly hosts: readonly OrcaCliHostEntry[]; readonly error?: HostDiscoveryIssue };
export type InFlightSyncTerminal = { readonly envName: string; readonly handle: string; readonly orcaBin: string; readonly runJson: RunOrcaJsonFn };
export type NoPairedCache = WeakMap<HostApiBridge, { readonly epoch: number; readonly hostIdsSummary: string; logged: boolean }>;
export interface StatusSession { readonly scope: string; readonly expiry: ReturnType<typeof setTimeout> }
export interface EnvQueueState { running: boolean; readonly high: Array<() => void>; readonly low: Array<() => void> }
export interface CoalescedReadOnlyEntry {
  readonly envName: string;
  readonly promise: Promise<RemoteCliResult>;
  readonly diagListeners: Array<(diag: RemoteExecDiag) => void>;
}
export type UnifiedTermResult = (
  | { readonly ok: true; readonly lines: readonly string[]; readonly truncated: boolean; readonly timedOut?: boolean }
  | { readonly ok: false; readonly fallback: boolean; readonly error: string; readonly timedOut?: boolean }
) & { readonly metrics: TermMetrics };
