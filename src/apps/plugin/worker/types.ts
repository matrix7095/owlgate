import type { OrcaWorkerApi } from "orca/worker";
import type { WorktreeBadgeConfig } from "../../../kernel/worktree-badge.js";
import type { OrcaAgentQuotaSnapshot } from "../../../ports/orca.js";
import type { DiagnosticLogEntry, DiagnosticRingBuffer, HostTimingTracker } from "../diagnostics.js";
import type { parseHostKey } from "../host-key.js";
import type { SupportedLocale } from "../i18n/index.js";
import type { CliHostsRes, HostDiscoveryIssue } from "../orca-env/types.js";
import type {
  ModelOptionView, OrcaCliHostEntry, PairedEnvWorktreeEntry, repairStaleManagedLocalCliShim,
} from "../orca-env.js";
import type { PolicyScope } from "../policy-scope-store.js";
import type { RemoteHostOps } from "../remote-host-service.js";
import type {
  GuidanceStatusPayload, HostOptionView, PolicySavePatch, PolicySummaryView, PolicyTestView,
  V1ActionResult, V1GuidanceStatusResponse, V1JumpRequest, V1JumpResult, V1ModelsListResponse,
  V1PanelSnapshot, V1QuotasListResponse, V1UpdatePluginResult, V1WorkspaceHostResponse,
} from "../v1-panel-service.js";
import type { createWorktreeIndex } from "../worktree-index.js";
import type {
  CliAutoUpdateBreakerEntry, InstalledOwlGatePlugin, PluginUpdateOutcome,
} from "./cli-auto-update.js";

export const STORAGE = {
  activeHost: "activeHost", locale: "locale:v1", diagLogs: "diagnosticLogs",
  snapshot: "snapshotCache:v1", snapshotIndex: "snapshotCache:index:v1", snapshotHostPrefix: "snapshotCache:v1:",
  model: "modelCache:v1", scopedPolicy: "scopedPolicyCache:v1", guidance: "guidanceCache:v1", wtIndex: "worktreeHostIndex:v1",
  cliAutoUpdate: "cliAutoUpdate:v1", latestReleaseCache: "latestReleaseCache:v1",
} as const;
export const GLOBAL_SCOPE_KEY = "__global__";
export const MAX_PERSISTED_HOSTS = 12;
export const MAX_SCOPED_REPOS = 10;
export const MAX_PERSISTED_PIPELINES = 50;
export const DIAG_COPY_MAX_CHARS = 256_000;
export const MODEL_TTL_MS = 600_000;
export const GUIDANCE_TTL_MS = 600_000;
export const QUOTA_TTL_MS = 120_000;
export const POLICY_TEST_TTL_MS = 30_000;
export const AGENT_DEBOUNCE_MS = 500;
export const WORKSPACE_INDEX_REFRESH_DEBOUNCE_MS = 200;
export const DIAG_FLUSH_MS = 1_000;
export const REMOTE_BG_STATUS_COOLDOWN_MS = 5_000;
export const MAX_LIVE_TERMINAL_ENTRIES = 200;
export const FAIL_COOLDOWN_MS = 10_000;
export const MAX_FAIL_BACKOFF_MS = 300_000;
export const REVIEW_FIELDS = ["arbitrate_after", "max_rounds", "rotate_after_rounds", "rotate_after_tokens", "timeout_minutes"] as const;

export const activeWorkerCleanups = new Set<() => Promise<void> | void>();

export type CachedModelEntry = { readonly atMs: number; readonly ttlMs: number; readonly models: readonly ModelOptionView[]; readonly warnings?: readonly string[]; readonly error?: string };
export type CachedScopedPolicy = { readonly policy: PolicySummaryView; readonly fetchedAtMs: number };
export type PersistedHostPolicies = { readonly global?: CachedScopedPolicy; readonly repos?: Record<string, CachedScopedPolicy> };
export type CachedGuidanceEntry = { readonly atMs: number; readonly status: GuidanceStatusPayload };
export type CachedQuotaEntry = { readonly atMs: number; readonly agents: readonly OrcaAgentQuotaSnapshot[]; readonly installedAgents?: readonly string[]; readonly fetchedAt?: string };
export type GoodSnapEntry = { readonly snap: V1PanelSnapshot; readonly liveAt?: number };
export type PendingConfigSave = { patch: PolicySavePatch; readonly reqScope: PolicyScope | undefined; readonly expectHash: string | undefined; readonly expectPath: string | undefined; readonly locale: SupportedLocale; readonly resolveList: Array<(r: V1ActionResult) => void> };
export type ConfigWriteLane = { inFlight: boolean; inFlightBaseHash?: string | undefined; latestKnownHash: string | null; pendingSaves: PendingConfigSave[]; idlePromise?: Promise<void> | undefined; resolveIdle?: (() => void) | undefined };
export type SwitchWriteLane<T> = { inFlight: boolean; pending?: { value: T; repoRoot?: string | null; readonly resolves: Array<(r: V1ActionResult) => void> } | undefined };
export type ConfigMutation = { readonly kind: "save"; readonly patch: PolicySavePatch } | { readonly kind: "unset" | "promote"; readonly keys: readonly string[] };
export type ModelsFetchRes = { readonly models: readonly ModelOptionView[]; readonly warnings?: readonly string[]; readonly error?: string };
export type ConfigCtxReq = { readonly hostId?: string; readonly scope?: PolicyScope; readonly repoRoot?: string | null; readonly locale?: SupportedLocale };
export type ResolvedConfigCtx = { readonly targetHost: string; readonly parsed: ReturnType<typeof parseHostKey>; readonly scope: PolicyScope; readonly repoRoot: string | null };
export interface CoalescedPersistSlot { pendingBuilder: (() => unknown) | null; scheduled: boolean; inFlight: Promise<void> | null }

export interface PluginWorkerDeps {
  readonly v1DbPath?: string;
  readonly discoverHosts?: (opts?: { readonly force?: boolean }) => Promise<CliHostsRes>;
  readonly listModels?: (environment: string | null) => Promise<ModelsFetchRes>;
  readonly listRateLimits?: () => Promise<readonly OrcaAgentQuotaSnapshot[]>;
  readonly listInstalledAgents?: () => Promise<readonly { readonly id: string; readonly name: string }[]>;
  readonly remoteOps?: RemoteHostOps;
  readonly jumpPairedEnv?: (envName: string, req: V1JumpRequest, opts?: { readonly locale?: SupportedLocale }) => Promise<V1JumpResult>;
  readonly installLocalCli?: () => { readonly installedPath: string | null; readonly created: boolean; readonly preserved?: boolean; readonly error?: string };
  readonly repairLocalCliShim?: () => ReturnType<typeof repairStaleManagedLocalCliShim>;
  readonly autoRepairLocalCliShim?: boolean;
  readonly autoSyncCli?: boolean;
  readonly autoCheckLatestRelease?: boolean;
  readonly inspectLocalPlugin?: () => Promise<InstalledOwlGatePlugin | null>;
  readonly updateLocalPlugin?: (pluginKey: string) => Promise<PluginUpdateOutcome>;
  readonly fetchLatestReleaseTag?: () => Promise<{ readonly ok: boolean; readonly tag?: string; readonly error?: string }>;
  readonly copyToClipboard?: (text: string) => Promise<boolean>;
  readonly exportLogsDir?: string;
  readonly now?: () => number;
  readonly existsSync?: (path: string) => boolean;
  readonly agentDebounceMs?: number;
  readonly env?: Readonly<Record<string, string | undefined>>;
}

export interface WorkerMutableState {
  workspaceChangedSeq: number;
  localWorkspaceSeq: number;
  workerDisposed: boolean;
  diagDirty: boolean;
  cacheHydrated: boolean;
  activeHostExplicitlySet: boolean;
  diagFlushTimer: ReturnType<typeof setTimeout> | null;
  agentStatusTimer: ReturnType<typeof setTimeout> | null;
  wsIndexRefreshTimer: ReturnType<typeof setTimeout> | null;
  statusBarTickTimer: ReturnType<typeof setTimeout> | null;
  localAgentsCache: { readonly atMs: number; readonly agents: readonly { readonly id: string; readonly name: string }[]; readonly fromModelCatalog: boolean } | null;
  cacheHydratePromise: Promise<void> | null;
  latestRemoteVersion: string | null;
  latestRemoteCheckedAtMs: number | null;
  installedPluginInfo: InstalledOwlGatePlugin | null;
  pluginApprovalCommand: string | null;
  cliAutoUpdateEnabled: boolean;
  cliAutoUpdateExplicitlySet: boolean;
  cliAutoUpdateEnvDisabled: boolean;
  localShimRepairPending: boolean;
  activeHostId: string;
  lastStatusBarKey: string;
  lastFocusedWorkspaceId: string | null;
  cachedHostEntries: readonly OrcaCliHostEntry[];
  hostDiscoveryIssue: HostDiscoveryIssue | undefined;
  currentLocale: SupportedLocale;
  localeExplicitlySet: boolean;
}

export interface WorkerStorageHelpers {
  readonly syncStatusBar: (snap: V1PanelSnapshot | null) => void;
  readonly setActiveHost: (hostId?: string, repoRoot?: string | null) => string;
  readonly enqueuePersist: (key: string, buildPayload: () => unknown) => void;
  readonly flushPendingPersists: () => Promise<void>;
  readonly persistSnapshotCache: (hostId?: string) => void;
  readonly persistModelCache: () => void;
  readonly persistGuidanceCache: () => void;
  readonly persistScopedPolicyCache: () => void;
  readonly storeScopedPolicyCache: (hostId: string, scope: PolicyScope, repoRoot: string | null, policy: PolicySummaryView | undefined, persist?: boolean) => void;
  readonly ensureCacheHydrated: () => Promise<void>;
  readonly storeModelCache: (targetHost: string, res: ModelsFetchRes) => CachedModelEntry;
  readonly formatModelsRes: (hostId: string, res: ModelsFetchRes, cached?: boolean) => V1ModelsListResponse;
  readonly ensureDiagHydrated: () => Promise<void>;
  readonly flushDiagToStorage: () => Promise<void>;
  readonly logDiag: (entry: Omit<DiagnosticLogEntry, "at" | "source"> & { readonly source?: DiagnosticLogEntry["source"] }) => void;
  readonly resolveLocalInstalledAgentsAsync: (force?: boolean, opts?: { readonly allowModelDerived?: boolean }) => Promise<readonly { readonly id: string; readonly name: string }[]>;
  readonly describeHostConnection: (hostId: string) => string;
  readonly buildHostDiagReport: (targetHost: string) => { readonly entries: readonly DiagnosticLogEntry[]; readonly reportText: string };
  readonly buildConnectionStats: (hostId: string, hosts: readonly HostOptionView[], snap?: Pick<V1PanelSnapshot, "dataStale" | "hostError" | "lastSuccessAt" | "refreshedAt">) => NonNullable<V1PanelSnapshot["connectionStats"]>;
  readonly recordRepoOverride: (hostId: string, repoRoot: string | null | undefined, pol?: PolicySummaryView) => void;
  readonly relatedRepoRootsFor: (hostId: string, repoRoot: string | null | undefined, extraRepos?: readonly { readonly path: string; readonly aliasPaths?: readonly string[] }[]) => string[];
  readonly isRepoFamilyWriteInFlight: (hostId: string, repoRoot: string | null | undefined, extraRepos?: readonly { readonly path: string; readonly aliasPaths?: readonly string[] }[]) => boolean;
  readonly invalidatePolicyTestCache: (hostId: string, repoRoot?: string | null) => void;
  readonly invalidateRelatedRepoPolicyCaches: (hostId: string, targetRepoRoot: string | null | undefined, keepExact?: boolean) => void;
  readonly setGuidanceCache: (hostId: string, status: GuidanceStatusPayload | null) => void;
}

export interface WorkerHostHelpers {
  readonly effectiveRemoteOps: RemoteHostOps;
  readonly remoteOpsFor: (locale: SupportedLocale) => RemoteHostOps;
  readonly discoverHostEntries: (force?: boolean) => Promise<readonly OrcaCliHostEntry[]>;
  readonly loadHostsWithEntries: (force?: boolean) => Promise<{ readonly hosts: HostOptionView[]; readonly entries: readonly OrcaCliHostEntry[] }>;
  readonly ensurePairedHostIdentity: (parsed: ReturnType<typeof parseHostKey>) => Promise<void>;
  readonly refreshWorkspaceIndex: () => Promise<void>;
  readonly listWorktreesForEnv: (envName: string, force?: boolean) => Promise<readonly PairedEnvWorktreeEntry[]>;
  readonly warmUnindexedPairedHosts: (entries: readonly OrcaCliHostEntry[]) => Promise<void>;
  readonly scheduleUnresolvedIndexRefresh: (unresolvedWsId: string, displayName: string | null) => void;
  readonly resolveActiveWorkspaceHost: (opts?: { readonly skipWorkspaceListRefresh?: boolean; readonly skipUnresolvedRefresh?: boolean; readonly preloadedHosts?: readonly OrcaCliHostEntry[] }) => Promise<V1WorkspaceHostResponse>;
  readonly resolveCurrentRepoRoot: () => Promise<string | null>;
  readonly resolveWorkspaceIdForHost: (targetHost: string, worktreePath: string, workspaceIdHint?: string | null) => Promise<string | null>;
}

export interface WorkerSnapshotHelpers {
  readonly withDiscoveryIssue: (snap: V1PanelSnapshot) => V1PanelSnapshot;
  readonly decorateSnapshot: (snap: V1PanelSnapshot, persist?: boolean, updateStatusBar?: boolean) => V1PanelSnapshot;
  readonly dedupeInFlight: <T>(map: Map<string, Promise<T>>, key: string, force: boolean, run: () => Promise<T>) => Promise<T>;
  readonly matchCachedRepoSnap: (targetHost: string, base: V1PanelSnapshot, repo: string | null) => V1PanelSnapshot | undefined;
  readonly applyCachedRepoOverlay: (targetHost: string, base: V1PanelSnapshot, requestedRepo: string | null, opts?: { readonly maxPolicyAgeMs?: number }) => { readonly exact: boolean; readonly snapshot: V1PanelSnapshot };
  readonly loadScopedPolicyForHost: (parsed: ReturnType<typeof parseHostKey>, scope: PolicyScope, repoRoot: string | null) => Promise<{ readonly ok: boolean; readonly policy: PolicySummaryView }>;
  readonly buildSnapshotForHost: (req: { readonly previewId?: number; readonly hostId?: string; readonly repoRoot?: string | null; readonly force?: boolean; readonly bypassScriptCache?: boolean; readonly maxAgeMs?: number; readonly updateActiveHost?: boolean; readonly rememberRepo?: boolean; readonly preloadedWsHost?: V1WorkspaceHostResponse; readonly workspaceSeq?: number; readonly skipAutoSync?: boolean }) => Promise<V1PanelSnapshot>;
  readonly refreshAndPost: (hostId: string, repoRoot?: string | null, opts?: { readonly skipAutoSync?: boolean }) => Promise<V1PanelSnapshot>;
  readonly findInFlightSnapshotForHost: (targetHost: string) => Promise<V1PanelSnapshot> | null;
  readonly schedulePairedBackgroundStatusRefresh: (targetHost: string) => void;
  readonly pushSnapshotUpdate: (opts?: { readonly preloadedWsHost?: V1WorkspaceHostResponse; readonly maxAgeMs?: number; readonly workspaceSeq?: number; readonly bypassScriptCache?: boolean }) => Promise<void>;
}

export interface WorkerContext {
  readonly orca: OrcaWorkerApi;
  readonly deps: PluginWorkerDeps;
  readonly on: OrcaWorkerApi["panels"]["handle"];
  readonly state: WorkerMutableState;
  readonly localDbOpts: { readonly v1DbPath?: string };
  readonly envIdByName: Map<string, string>;
  readonly runtimeIdByName: Map<string, string>;
  readonly discoveredEnvNames: Set<string>;
  readonly knownHostEntryByKey: Map<string, OrcaCliHostEntry>;
  readonly repoOverrideByHost: Map<string, Map<string, boolean>>;
  readonly selectedRepoByHost: Map<string, string>;
  readonly activeWorkspaceByHost: Map<string, string>;
  readonly configWriteLanes: Map<string, ConfigWriteLane>;
  readonly pauseWriteLanes: Map<string, SwitchWriteLane<boolean>>;
  readonly badgeWriteLanes: Map<string, SwitchWriteLane<WorktreeBadgeConfig>>;
  readonly lastRemoteBgRefreshAtByHost: Map<string, number>;
  readonly pendingRemoteBgRefreshHosts: Set<string>;
  readonly remoteBgRefreshTimers: Map<string, ReturnType<typeof setTimeout>>;
  readonly watchedInFlightHosts: Set<string>;
  readonly modelCacheByHost: Map<string, CachedModelEntry>;
  readonly guidanceCacheByHost: Map<string, CachedGuidanceEntry>;
  readonly quotaCacheByHost: Map<string, CachedQuotaEntry>;
  readonly inFlightQuotas: Map<string, Promise<V1QuotasListResponse>>;
  readonly lastSnapshotByHost: Map<string, V1PanelSnapshot>;
  readonly goodHostSnap: Map<string, GoodSnapEntry>;
  readonly goodRepoSnap: Map<string, GoodSnapEntry>;
  readonly lastScopedPolicyByHostRepo: Map<string, CachedScopedPolicy>;
  readonly inFlightSnapshot: Map<string, Promise<V1PanelSnapshot>>;
  readonly inFlightModels: Map<string, Promise<V1ModelsListResponse>>;
  readonly inFlightGuidance: Map<string, Promise<V1GuidanceStatusResponse>>;
  readonly inFlightPolicyTest: Map<string, Promise<PolicyTestView>>;
  readonly inFlightCliInstall: Map<string, Promise<V1ActionResult>>;
  readonly inFlightPluginUpdate: Map<string, Promise<V1UpdatePluginResult>>;
  readonly cliAutoUpdateBreakerByHost: Map<string, CliAutoUpdateBreakerEntry>;
  readonly cliAutoUpdateDeferredHosts: Set<string>;
  readonly policyTestCache: Map<string, { readonly atMs: number; readonly result: PolicyTestView }>;
  readonly policyTestCacheGenByHost: Map<string, number>;
  readonly hostFetchSeq: Map<string, number>;
  readonly hostPlatformById: Map<string, string>;
  readonly execDiagSeqByHost: Map<string, number>;
  readonly hostBackoff: Map<string, { consecutiveFailures: number; nextRetryAtMs: number; lastError: string; reachableOutdatedCli?: boolean }>;
  readonly persistSlots: Map<string, CoalescedPersistSlot>;
  readonly workerDisposables: Array<{ dispose(): void }>;
  readonly liveTerminalBySessionId: Map<string, { readonly terminalId: string; readonly workspaceId?: string }>;
  readonly diagBuffer: DiagnosticRingBuffer;
  readonly timingTracker: HostTimingTracker;
  readonly wtIdx: ReturnType<typeof createWorktreeIndex>;
  readonly nowFn: () => number;
  readonly existsSyncFn: (path: string) => boolean;
  readonly discoverHostsFn: (opts?: { readonly force?: boolean }) => Promise<CliHostsRes>;
  readonly listModelsFn: (environment: string | null) => Promise<ModelsFetchRes>;
  readonly installLocalCliFn: () => { readonly installedPath: string | null; readonly created: boolean; readonly preserved?: boolean; readonly error?: string };
  readonly repairLocalCliShimFn: (() => ReturnType<typeof repairStaleManagedLocalCliShim>) | null;
  readonly listInstalledAgentsFn: () => Promise<readonly { readonly id: string; readonly name: string }[]>;
  readonly fetchLatestTagFn: () => Promise<{ readonly ok: boolean; readonly tag?: string; readonly error?: string }>;
  readonly inspectLocalPluginFn: () => Promise<InstalledOwlGatePlugin | null>;
  readonly updateLocalPluginFn: (pluginKey: string) => Promise<PluginUpdateOutcome>;
  readonly copyClipboardFn: (text: string) => Promise<boolean>;
  readonly trackDisposable: (d: unknown) => void;
  readonly isObsoleteWsReq: (wsSeq?: number) => boolean;
  readonly bumpLocalFetchSeq: () => void;
  readonly resolveTargetHost: (hostId?: string) => string;
  readonly isFresh: (atMs: number | undefined, ttlMs: number) => boolean;
  readonly freshMeta: (nowIso: string) => { readonly refreshedAt: string; readonly lastSuccessAt: string; readonly dataStale: false; readonly hostError: null };
  readonly latestCliVer: () => string;
  readonly lo: (locale?: SupportedLocale) => { readonly locale: SupportedLocale };
  readonly reqLocale: (req?: { readonly locale?: string | null }) => SupportedLocale;
  readonly storage: WorkerStorageHelpers;
  readonly hosts: WorkerHostHelpers;
  readonly snapshots: WorkerSnapshotHelpers;
  readonly fetchHostQuotas: (targetHost: string, force: boolean, cachedOnly?: boolean) => Promise<V1QuotasListResponse>;
  readonly runInstallCliSingleflight: (
    targetHost: string,
    opts?: { readonly repoRoot?: string | null; readonly locale?: SupportedLocale; readonly trigger?: "manual" | "auto" },
  ) => Promise<V1ActionResult>;
  readonly maybeTriggerCliAutoUpdate: (
    targetHost: string,
    snap: V1PanelSnapshot,
    opts?: { readonly reachable?: boolean },
  ) => void;
  readonly maybeRepairLocalCliShim: (opts?: { readonly liveSnap?: V1PanelSnapshot }) => Promise<void>;
  readonly schedulePairedAutoUpdateChecks: (entries: readonly OrcaCliHostEntry[]) => void;
}
