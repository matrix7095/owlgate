import type { DefenseTier } from "../../kernel/ports.js";
import type { PresenceMode } from "../../kernel/presence.js";

export interface ActiveRunView {
  readonly runId: string;
  readonly role: "Oracle" | "Reviewer" | "Arbitrator" | "Planner";
  readonly gateLabel: string;
  readonly agentModel: string;
  readonly crossVendor: boolean;
  readonly elapsedSec: number;
  readonly startedAt?: string;
  readonly updatedAt?: string;
  readonly terminalId: string | null;
  readonly workspaceId: string | null;
  readonly repo?: string;
  readonly repoDisplay?: string;
  readonly branch?: string;
  /** The coding agent Orca sees in the run's workspace (from `agents.list`). */
  readonly authorAgent?: string;
  readonly authorState?: string;
}

export interface RecentRunView {
  readonly runId: string;
  readonly repo: string;
  readonly repoDisplay?: string;
  readonly gate: string;
  readonly decision: string;
  readonly status: string;
  readonly updatedAt: string;
  readonly branch?: string;
  readonly headSha?: string;
  readonly round?: number;
  readonly startedAt?: string;
  readonly agent?: string;
  readonly model?: string;
  readonly tokens?: number;
  readonly durationMs?: number;
  readonly findings?: number;
  /** Tokens/messages of the coding sessions on this branch, from Orca's Agent Session History (this computer only). */
  readonly authorTokens?: number;
  readonly authorMessages?: number;
  readonly authorSessions?: number;
}

export interface PendingEscalationView {
  readonly id: string;
  readonly repo: string;
  readonly tier: "L2" | "ARBITRATION";
  readonly summary: string;
  readonly runId: string;
  readonly orchestrationTaskId: string | null;
  readonly branch?: string;
  readonly headSha?: string;
  readonly gate?: string;
  readonly updatedAt?: string;
  readonly workspaceId?: string | null;
  readonly terminalId?: string | null;
  readonly authorSessionId?: string;
  readonly authorAgent?: string;
  readonly authorState?: string;
}

export interface HostStatusView {
  readonly hostId: string;
  readonly label: string;
  readonly reachable: boolean;
  readonly stale: boolean;
  readonly lastSuccessIso: string | null;
  readonly errorMessage: string | null;
}

export interface RepoOptionView {
  readonly path: string;
  readonly name: string;
}

export interface ModelOptionView {
  readonly id: string;
  readonly agent: string;
  readonly model: string;
  readonly family: string;
  readonly label?: string;
  readonly efforts?: readonly ("low" | "medium" | "high" | "xhigh")[];
}

export interface ModelsListRequest {
  readonly hostId: string;
  readonly force?: boolean;
}

export interface ModelsListResponse {
  readonly ok: boolean;
  readonly models: readonly ModelOptionView[];
  readonly source: "orca" | "unsupported";
  readonly error?: string;
}

export interface ChainEntryView {
  readonly agent: string;
  readonly model: string;
  /** Absent: the agent's own default effort. */
  readonly effort?: "low" | "medium" | "high" | "xhigh";
}

export interface RoleChainView {
  readonly crossFamily: boolean;
  readonly chain: readonly ChainEntryView[];
}

export type GateRole = "reviewer" | "oracle";

export interface DefenseDetailView {
  readonly prePushHookInstalled: boolean;
  readonly keyExists: boolean;
  readonly keyModeOk: boolean;
  readonly forgeType: string;
  readonly forgeTokenPresent: boolean;
}

export interface AfkPrerequisitesView {
  readonly unlocked: boolean;
  readonly missing: readonly string[];
}

export interface CockpitSnapshot {
  readonly hostId: string;
  readonly hosts: readonly HostStatusView[];
  readonly repos: readonly RepoOptionView[];
  readonly selectedRepo: string | null;
  /** owner/name of the selected repo, as the CLI resolved it; a run whose repo matches can open in the editor. */
  readonly repoSlug?: string | null;
  readonly repoInitialized: boolean;
  readonly configLoaded: boolean;
  readonly protocolCompatible: boolean;
  readonly protocolNotice: string | null;
  readonly defenseTier: DefenseTier;
  readonly defenseDetail: DefenseDetailView;
  readonly afkPrerequisites: AfkPrerequisitesView;
  readonly presenceMode: PresenceMode;
  readonly presenceSource?: "manual_override" | "afk_autopilot" | "overnight_window" | "default_online";
  readonly presenceExpiresAt?: string | null;
  readonly paused: boolean;
  readonly overnightWindow: {
    readonly enabled: boolean;
    readonly start: string;
    readonly end: string;
    readonly timezone: string;
    readonly progressPct: number;
  };
  readonly roleChains: Readonly<Record<GateRole, RoleChainView>>;
  readonly availableModels: readonly ModelOptionView[];
  readonly firstRoundPassRate7d: number;
  readonly unauditedMergedCount: number;
  readonly ketchupBanner: {
    readonly mergedPrs: number;
    readonly delegatedDecisions: number;
    readonly pendingEscalations: number;
  };
  readonly pendingEscalations: readonly PendingEscalationView[];
  readonly activeRuns: readonly ActiveRunView[];
  readonly recentRuns: readonly RecentRunView[];
  readonly cliMissing?: boolean;
  readonly cliVersion?: string | null;
  readonly pluginVersion?: string;
  readonly latestCliVersion?: string | null;
  readonly cliUpdateAvailable?: boolean;
  readonly cliCanUpgrade?: boolean;
  readonly fromCache?: boolean;
  readonly liveEvents?: boolean;
  readonly seq?: number;
  readonly localCliPath?: string | null;
  readonly discoverySummary?: string;
  /** How the last command reached this host, e.g. "SSH 长连接 · gcp-dev · 最近一次 0.41s". */
  readonly connection?: string;
  readonly refreshedAt: string;
}

export interface SnapshotCachedRequest {
  readonly hostId: string;
}

export interface SnapshotCachedResponse { readonly snapshot: CockpitSnapshot | null; readonly hosts: readonly HostStatusView[]; readonly models: readonly ModelOptionView[] }
export interface DiagnosticLogEntry { readonly at: string; readonly level: "info" | "warn" | "error"; readonly source: "worker" | "panel"; readonly event: string; readonly hostId?: string; readonly durationMs?: number; readonly detail: string }
export interface DiagnosticsListRequest { readonly hostId?: string }
export interface DiagnosticsCopyRequest { readonly text: string }
export interface DiagnosticsListResponse { readonly entries: readonly DiagnosticLogEntry[]; readonly reportText: string }
export interface DiagnosticsRecordRequest { readonly level: "info" | "warn" | "error"; readonly event: string; readonly hostId?: string; readonly durationMs?: number; readonly detail: string }

export interface VerdictEventView {
  readonly seq: number; readonly at: string; readonly phase?: string; readonly kind?: string;
  readonly decision?: string; readonly reason?: string; readonly evidenceRef?: string; readonly result?: string; readonly rollbackPlan?: string;
}
export interface VerdictReproFileView { readonly path: string; readonly content: string }
export interface VerdictSafetyFactView { readonly fact: string; readonly proofLevel: number; readonly ref?: string }
export interface VerdictFollowUpView { readonly title: string; readonly category: string; readonly details: string; readonly location?: string }
export interface VerdictFindingView {
  readonly id: string; readonly severity: string; readonly title: string; readonly location?: string;
  readonly trace: readonly string[]; readonly reproCmd?: string; readonly reproExpect?: string; readonly reproFiles?: readonly VerdictReproFileView[];
}
export interface VerdictDetailView {
  readonly runId: string; readonly repo: string; readonly branch?: string; readonly gate: string; readonly round?: number;
  readonly decision: string; readonly status: string; readonly headSha: string; readonly updatedAt: string; readonly summary?: string;
  readonly findings: readonly VerdictFindingView[]; readonly safetyFacts?: readonly VerdictSafetyFactView[];
  readonly followUps?: readonly VerdictFollowUpView[]; readonly events: readonly VerdictEventView[];
}
export interface VerdictGetRequest { readonly hostId: string; readonly runId: string }
export interface VerdictGetResponse { readonly ok: boolean; readonly detail?: VerdictDetailView; readonly error?: string }
export interface HostCheckUpdateRequest { readonly hostId: string }
export interface HostCheckUpdateResponse {
  readonly ok: boolean; readonly currentVersion: string | null; readonly latestVersion: string | null;
  readonly updateAvailable: boolean; readonly message: string;
}

export interface SnapshotGetRequest {
  readonly hostId: string;
  readonly repoPath?: string | null;
  readonly force?: boolean;
  readonly allowLocalFallback?: boolean;
}

export interface WorkspaceHostRequest {
  readonly workspaceId?: string | null;
  readonly branch?: string | null;
  readonly displayName?: string | null;
}

export interface WorkspaceHostResponse {
  readonly hostId: string | null;
  readonly workspaceId: string | null;
  readonly hostLabel?: string | null;
}

export interface WorkspaceHostChangedEvent {
  readonly hostId: string | null;
  readonly workspaceId: string | null;
  readonly hostLabel?: string | null;
}

export interface PresenceSetRequest {
  readonly hostId: string;
  readonly repoPath?: string | null;
  readonly mode: PresenceMode;
  readonly duration?: string;
  readonly requestId: string;
}

export interface PauseToggleRequest {
  readonly hostId: string;
  readonly repoPath?: string | null;
  readonly action: "pause" | "resume";
}

export interface ConfigUpdateRequest {
  readonly hostId: string;
  readonly repoPath?: string | null;
  readonly overnightEnabled?: boolean;
  readonly overnightStart?: string;
  readonly overnightEnd?: string;
  readonly timezone?: string;
  readonly roles?: Partial<Record<GateRole, RoleChainView | null>>;
}

export interface RepoActionRequest {
  readonly hostId: string;
  readonly repoPath: string;
  readonly action: "init" | "doctor" | "forge-protect";
}

export interface JumpRequest {
  readonly terminalId?: string | null;
  readonly workspaceId?: string | null;
}

export interface EscalationDismissRequest {
  readonly hostId: string;
  readonly runId: string;
  readonly repo?: string | null;
  readonly repoPath?: string | null;
  readonly reason?: string;
}

export interface VerdictOpenRequest {
  readonly hostId: string;
  readonly runId: string;
  readonly repoPath?: string | null;
}

export interface RemoteHostAddRequest {
  readonly target: string;
}

export interface RemoteHostRemoveRequest {
  readonly hostId: string;
}

export interface HostInstallCliRequest {
  readonly hostId: string;
  readonly versionTag?: string;
  readonly reinstall?: boolean;
}

export function refreshIntervalMsForHost(hostId: string): number {
  return hostId === "local" ? 5_000 : 30_000;
}

export const COCKPIT_CLICK_DEPTH: Readonly<Record<string, number>> = {
  switchHost: 2,
  jumpToOracleTerminal: 1,
  changeModel: 2,
  toggleOvernightAutopilot: 1,
};
