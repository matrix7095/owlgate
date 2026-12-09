import { existsSync, mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { OrcaToolBeforeEvent, OrcaWorkerApi, OrcaWorkspaceContext } from "orca/worker";
import { defaultV1DbPath, SqliteV1Store } from "../../adapters/sqlite/store.js";
import { guidanceActionMessage, parseCodexTrustReceipt } from "../../kernel/guidance.js";
import { parseCliArgs } from "../cli/args.js";
import { buildGuidanceStatus, handleGuidance } from "../cli/commands/guidance-cmd.js";
import {
  DiagnosticRingBuffer,
  formatDiagnosticReport,
  HostTimingTracker,
  redactSecrets,
  type DiagnosticLogEntry,
} from "./diagnostics.js";
import { hostKeyLabel, parseHostKey, toHostKey } from "./host-key.js";
import { evaluateToolBeforeHook } from "./hook.js";
import {
  activateSyncTerminals,
  clearSyncTerminals,
  compareSemver,
  copyToSystemClipboard,
  discoverOrcaCliHostsAsync,
  ensureLocalCliAutoInstalled,
  fetchLatestReleaseTag,
  invalidatePairedEnvRepos,
  jumpPairedEnvViaCli,
  listInstalledOrcaAgentsAsync,
  listModelsViaOrca,
  listPairedEnvWorktreesAsync,
  listWorktreeAgentsAsync,
  normalizeVersion,
  PLUGIN_VERSION,
  repairStaleManagedLocalCliShim,
  resolveLocalCliPath,
  type ModelOptionView,
  type OrcaCliHostEntry,
  type PairedEnvWorktreeEntry,
} from "./orca-env.js";
import {
  loadLocalScopedPolicy,
  parsePolicyObjectCompat,
  promoteLocalPolicyKeys,
  saveLocalScopedPolicyPatch,
  unsetLocalPolicyKeys,
  type PolicyScope,
} from "./policy-scope-store.js";
import {
  buildPairedEnvSnapshot,
  defaultRunRemote,
  installRemoteCli,
  LAYERED_POLICY_MIN_CLI_VERSION,
  loadRemoteGuidanceStatus,
  loadRemoteScopedPolicy,
  promoteRemotePolicyKeys,
  ROLE_CROSS_FAMILY_MIN_CLI_VERSION,
  runRemoteGuidanceAction,
  runRemotePolicyTest,
  saveRemotePolicyPatch,
  setRemotePaused,
  setRemotePresence,
  toLegacyPolicyPatch,
  unsetRemotePolicyKeys,
  type RemoteConfigMutationResult,
  type RemoteHostOps,
} from "./remote-host-service.js";
import {
  buildV1PanelSnapshot,
  emptyPolicySummary,
  jumpToV1Session,
  policyHasRepoOverride,
  runV1PolicyTest,
  type GuidanceStatusPayload,
  type HostOptionView,
  type PolicyFieldSource,
  type PolicySavePatch,
  type PolicySummaryView,
  type PolicyTestView,
  type V1ActionResult,
  type V1CheckUpdateResponse,
  type V1ConfigShowResponse,
  type V1DiagnosticsExportResponse,
  type V1DiagnosticsListResponse,
  type V1GuidanceActionResponse,
  type V1GuidanceStatusResponse,
  type V1JumpRequest,
  type V1JumpResult,
  type V1ModelsListResponse,
  type V1PanelSnapshot,
  type V1PingResult,
  type V1WorkspaceHostResponse,
} from "./v1-panel-service.js";
import {
  extractPathFromWorktreeId,
  extractRepoIdFromWorktreeId,
  normalizeWorktreePath,
} from "./worktree-path.js";

const ACTIVE_HOST_KEY = "activeHost";
const DIAG_LOGS_KEY = "diagnosticLogs";
const SNAPSHOT_CACHE_KEY = "snapshotCache:v1";
const MODEL_CACHE_KEY = "modelCache:v1";
const SCOPED_POLICY_CACHE_KEY = "scopedPolicyCache:v1";
const GUIDANCE_CACHE_KEY = "guidanceCache:v1";
const WORKTREE_HOST_INDEX_KEY = "worktreeHostIndex:v1";
const GLOBAL_SCOPE_CACHE_KEY = "__global__";
const PERSISTED_CACHE_MAX_HOSTS = 12;
const SCOPED_POLICY_MAX_REPOS_PER_HOST = 10;
const PERSISTED_SNAPSHOT_MAX_ITEMS = 50;
const DIAG_COPY_MAX_CHARS = 256_000;
const MODEL_CACHE_TTL_MS = 10 * 60_000;
const GUIDANCE_CACHE_TTL_MS = 10 * 60_000;
const AGENT_STATUS_DEBOUNCE_MS = 500;
const DIAG_FLUSH_DEBOUNCE_MS = 1_000;
const FAILURE_COOLDOWN_MS = 60_000;
const MAX_FAILURE_BACKOFF_MS = 5 * 60_000;

const PROTECTED_STORAGE_KEYS = new Set<string>([
  ACTIVE_HOST_KEY,
  DIAG_LOGS_KEY,
  SNAPSHOT_CACHE_KEY,
  MODEL_CACHE_KEY,
  WORKTREE_HOST_INDEX_KEY,
  SCOPED_POLICY_CACHE_KEY,
  GUIDANCE_CACHE_KEY,
  "followWorkspace",
  "panelTab",
  "settingsOpen",
  "settingsTab",
  "settingsScope",
  "listScope",
]);
const LEGACY_EXACT_STORAGE_KEYS = new Set<string>(["diagnostics:logs", "knownHosts", "host"]);
const LOCAL_AGENT_DISPLAY_NAMES: Readonly<Record<string, string>> = {
  claude: "Claude",
  codex: "Codex",
  antigravity: "Antigravity",
  opencode: "OpenCode",
};

function isLegacyDeprecatedStorageKey(key: string): boolean {
  if (PROTECTED_STORAGE_KEYS.has(key) || key.startsWith("panel.")) return false;
  return LEGACY_EXACT_STORAGE_KEYS.has(key) || key.startsWith("snapshot:") || key.startsWith("models:");
}

function flipGuidanceStatusEnabled(prev: GuidanceStatusPayload, enabled: boolean): GuidanceStatusPayload {
  return {
    enabled,
    agents: prev.agents.map((a) => {
      if (a.state === "active" && !enabled) {
        return {
          ...a,
          state: "paused_by_switch",
          reason: "钩子已安装，但全局提醒开关已关闭",
          actionHint: "打开「启用自动提醒」开关或运行 owlgate guidance on",
        };
      }
      if (a.state === "paused_by_switch" && enabled) {
        return {
          ...a,
          state: "active",
          reason: "已生效（会话启动、压缩后与每轮开始按需提醒）",
          actionHint: null,
        };
      }
      return a;
    }),
  };
}

const activeWorkerCleanups = new Set<() => Promise<void> | void>();

interface CachedModelEntry {
  readonly atMs: number;
  readonly ttlMs: number;
  readonly models: readonly ModelOptionView[];
  readonly warnings?: readonly string[];
  readonly error?: string;
}

interface CachedScopedPolicyEntry {
  readonly policy: PolicySummaryView;
  readonly fetchedAtMs: number;
}

interface PersistedHostScopedPolicies {
  readonly global?: CachedScopedPolicyEntry;
  readonly repos?: Record<string, CachedScopedPolicyEntry>;
}

interface CachedGuidanceEntry {
  readonly atMs: number;
  readonly status: GuidanceStatusPayload;
}

interface WorktreeHostIndex {
  readonly byWorktreeId: Record<string, string>;
  readonly byRepoId: Record<string, string>;
  readonly byPath: Record<string, string>;
}

interface PendingConfigSave {
  patch: PolicySavePatch;
  readonly reqScope: PolicyScope | undefined;
  readonly expectHash: string | undefined;
  readonly expectPath: string | undefined;
  readonly resolveList: Array<(res: V1ActionResult) => void>;
}

interface ConfigWriteLane {
  inFlight: boolean;
  inFlightBaseHash?: string | undefined;
  latestKnownHash: string | null;
  pendingSaves: PendingConfigSave[];
  idlePromise?: Promise<void> | undefined;
  resolveIdle?: (() => void) | undefined;
}

interface SwitchWriteLane<T> {
  inFlight: boolean;
  pending?: {
    value: T;
    repoRoot?: string | null;
    readonly resolves: Array<(r: V1ActionResult) => void>;
  } | undefined;
}

function mergePolicySavePatch(base: PolicySavePatch, next: PolicySavePatch): PolicySavePatch {
  const merged: Record<string, unknown> = { ...base };
  if (next.enforce !== undefined) merged["enforce"] = next.enforce;
  if (next.review) merged["review"] = { ...(base.review ?? {}), ...next.review };
  if (next.cross_family) merged["cross_family"] = { ...(base.cross_family ?? {}), ...next.cross_family };
  if (next.roles) merged["roles"] = { ...(base.roles ?? {}), ...next.roles };
  return merged as PolicySavePatch;
}

function patchedPolicyKeys(patch: PolicySavePatch): string[] {
  const keys: string[] = [];
  if (patch.enforce !== undefined) keys.push("enforce");
  if (patch.cross_family?.reviewer !== undefined) keys.push("cross_family.reviewer");
  if (patch.cross_family?.oracle !== undefined) keys.push("cross_family.oracle");
  if (patch.roles?.reviewer !== undefined) keys.push("roles.reviewer");
  if (patch.roles?.oracle !== undefined) keys.push("roles.oracle");
  if (patch.review) {
    for (const k of Object.keys(patch.review)) {
      keys.push(k === "reviewer_family" ? "cross_family.reviewer" : `review.${k}`);
    }
  }
  return keys;
}

function canonicalizeLocalWorktreePath(p: string | null | undefined): string | null {
  if (!p) return null;
  try {
    return realpathSync.native(p);
  } catch {
    return p;
  }
}

export interface PluginWorkerDeps {
  readonly v1DbPath?: string;
  readonly discoverHosts?: (opts?: { readonly force?: boolean }) => Promise<{
    readonly hosts: readonly OrcaCliHostEntry[];
    readonly error?: string;
  }>;
  readonly listModels?: (environment: string | null) => Promise<{
    readonly models: readonly ModelOptionView[];
    readonly warnings?: readonly string[];
    readonly error?: string;
  }>;
  readonly listInstalledAgents?: () => Promise<readonly { readonly id: string; readonly name: string }[]>;
  readonly remoteOps?: RemoteHostOps;
  readonly jumpPairedEnv?: (envName: string, req: V1JumpRequest) => Promise<V1JumpResult>;
  readonly installLocalCli?: () => {
    readonly installedPath: string | null;
    readonly created: boolean;
    readonly preserved?: boolean;
    readonly error?: string;
  };
  readonly repairLocalCliShim?: () => ReturnType<typeof repairStaleManagedLocalCliShim>;
  readonly autoRepairLocalCliShim?: boolean;
  readonly fetchLatestReleaseTag?: () => Promise<{
    readonly ok: boolean;
    readonly tag?: string;
    readonly error?: string;
  }>;
  readonly copyToClipboard?: (text: string) => Promise<boolean>;
  readonly exportLogsDir?: string;
  readonly now?: () => number;
  readonly existsSync?: (path: string) => boolean;
}

const isObj = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const errText = (err: unknown, fallback?: string): string =>
  err instanceof Error ? err.message : (fallback ?? String(err));

function buildHostOptions(entries: readonly OrcaCliHostEntry[], activeHostId: string): HostOptionView[] {
  const out: HostOptionView[] = [];
  const seen = new Set<string>();
  const add = (hostId: string, label: string, kind: "local" | "environment", platform?: string) => {
    if (seen.has(hostId)) return;
    seen.add(hostId);
    out.push({ hostId, label, kind, reachable: true, stale: false, ...(platform ? { platform } : {}) });
  };
  const local = entries.find((e) => e.hostId === "local");
  add("local", local?.label ?? "本地", "local", local?.platform ?? process.platform);
  for (const e of entries) if (e.hostId !== "local") add(e.hostId, e.label, "environment", e.platform);
  if (activeHostId !== "local") add(activeHostId, hostKeyLabel(activeHostId), "environment");
  return out;
}

export function createPluginWorker(deps: PluginWorkerDeps = {}): (orca: OrcaWorkerApi) => void {
  return (orca: OrcaWorkerApi): void => {
    activateSyncTerminals();
    const workspacePathById = new Map<string, string>();
    const workspaceHostById = new Map<string, string>();
    let workspaceIndexLoaded = false;
    const localRepoIdSet = new Set<string>();
    const indexByWorktreeId = new Map<string, string>();
    const indexPathByWorktreeId = new Map<string, string>();
    const indexByRepoId = new Map<string, string>();
    const indexByPath = new Map<string, string>();
    const pathOwnersByNorm = new Map<string, Set<string>>();
    const hostPathsTracked = new Map<string, Set<string>>();
    const indexedPairedHosts = new Set<string>();
    const warmingPairedHosts = new Set<string>();
    const unresolvedRefreshInFlight = new Map<string, Promise<void>>();
    const envIdByName = new Map<string, string>();
    const runtimeIdByName = new Map<string, string>();
    const discoveredEnvNames = new Set<string>();
    const repoOverrideByHost = new Map<string, Map<string, boolean>>();
    const selectedRepoByHost = new Map<string, string>();
    const activeWorkspaceByHost = new Map<string, string>();
    const lastLiveSuccessAtMsByHost = new Map<string, number>();
    const lastLiveSuccessAtMsByHostRepo = new Map<string, number>();
    const configWriteLanes = new Map<string, ConfigWriteLane>();
    const presenceWriteLanes = new Map<string, SwitchWriteLane<"online" | "resting">>();
    const pauseWriteLanes = new Map<string, SwitchWriteLane<boolean>>();
    const modelCacheByHost = new Map<string, CachedModelEntry>();
    const lastSnapshotByHost = new Map<string, V1PanelSnapshot>();
    const lastGoodSnapshotByHost = new Map<string, V1PanelSnapshot>();
    const lastGoodByHostRepo = new Map<string, V1PanelSnapshot>();
    const lastScopedPolicyByHostRepo = new Map<string, CachedScopedPolicyEntry>();
    const guidanceCacheByHost = new Map<string, CachedGuidanceEntry>();
    const inFlightSnapshot = new Map<string, Promise<V1PanelSnapshot>>();
    const inFlightModels = new Map<string, Promise<V1ModelsListResponse>>();
    const inFlightGuidance = new Map<string, Promise<V1GuidanceStatusResponse>>();
    const hostFetchSeq = new Map<string, number>();
    const hostBackoff = new Map<
      string,
      { consecutiveFailures: number; nextRetryAtMs: number; lastError: string; reachableLegacyCli?: boolean }
    >();
    const diagBuffer = new DiagnosticRingBuffer(150);
    const timingTracker = new HostTimingTracker(20);
    const hostPlatformById = new Map<string, string>();
    const execDiagSeqByHost = new Map<string, number>();
    let diagHydrated = false;
    let diagDirty = false;
    let diagFlushTimer: ReturnType<typeof setTimeout> | null = null;
    let agentStatusTimer: ReturnType<typeof setTimeout> | null = null;
    let localInstalledAgentsCache: {
      readonly atMs: number;
      readonly agents: readonly { readonly id: string; readonly name: string }[];
    } | null = null;
    let cacheHydrated = false;
    let cacheHydratePromise: Promise<void> | null = null;
    let snapshotPersistChain: Promise<void> = Promise.resolve();
    let modelPersistChain: Promise<void> = Promise.resolve();
    let scopedPolicyPersistChain: Promise<void> = Promise.resolve();
    let guidancePersistChain: Promise<void> = Promise.resolve();
    let worktreeIndexPersistChain: Promise<void> = Promise.resolve();
    let latestRemoteVersion: string | null = null;
    let activeHostId = "local";
    let activeHostExplicitlySet = false;

    const nowFn = deps.now ?? Date.now;
    const existsSyncFn = deps.existsSync ?? existsSync;
    const discoverHostsFn = deps.discoverHosts ?? ((opts) => discoverOrcaCliHostsAsync(undefined, opts));
    const listModelsFn =
      deps.listModels ??
      ((env) =>
        listModelsViaOrca(env, undefined, undefined, {
          hostApi: orca.host,
          envId: env ? (envIdByName.get(env.toLowerCase()) ?? null) : null,
          runtimeId: env ? (runtimeIdByName.get(env.toLowerCase()) ?? null) : null,
        }));
    const installLocalCliFn = deps.installLocalCli ?? (() => ensureLocalCliAutoInstalled());
    const repairLocalCliShimFn =
      deps.repairLocalCliShim ?? (deps.autoRepairLocalCliShim ? () => repairStaleManagedLocalCliShim() : null);
    const listInstalledAgentsFn = deps.listInstalledAgents ?? (() => listInstalledOrcaAgentsAsync());
    const fetchLatestTagFn = deps.fetchLatestReleaseTag ?? (() => fetchLatestReleaseTag());
    const copyClipboardFn = deps.copyToClipboard ?? ((text) => copyToSystemClipboard(text));
    const resolveTargetHost = (hostId?: string) => toHostKey(hostId ?? activeHostId);
    const latestCliVer = () =>
      latestRemoteVersion && compareSemver(latestRemoteVersion, PLUGIN_VERSION) > 0
        ? latestRemoteVersion
        : PLUGIN_VERSION;
    const isCliOutdated = (cliVersion: string | null | undefined, cliMissing?: boolean): boolean =>
      Boolean(!cliMissing && cliVersion && compareSemver(PLUGIN_VERSION, cliVersion) > 0);

    const persistBoundedMap = <V, O>(key: string, map: Map<string, V>, mapVal: (v: V) => O | null) =>
      ensureCacheHydrated()
        .then(async () => {
          const out: Record<string, O> = {};
          for (const [k, v] of map) {
            if (Object.keys(out).length >= PERSISTED_CACHE_MAX_HOSTS) break;
            const mapped = mapVal(v);
            if (mapped !== null) out[k] = mapped;
          }
          await orca.storage.set(key, out);
        })
        .catch(() => {});

    const persistSnapshotCache = (): void => {
      snapshotPersistChain = snapshotPersistChain.then(() =>
        persistBoundedMap(SNAPSHOT_CACHE_KEY, lastGoodSnapshotByHost, (snap) => ({
          ...snap,
          reviewers: snap.reviewers.slice(0, PERSISTED_SNAPSHOT_MAX_ITEMS),
          oracles: snap.oracles.slice(0, PERSISTED_SNAPSHOT_MAX_ITEMS),
        })),
      );
    };

    const persistModelCache = (): void => {
      modelPersistChain = modelPersistChain.then(() =>
        persistBoundedMap(MODEL_CACHE_KEY, modelCacheByHost, (e) =>
          e.models.length === 0 && (e.error || e.warnings?.length) ? null : e,
        ),
      );
    };

    const scopedPolicyKey = (hostId: string, scope: PolicyScope, repoRoot: string | null): string | null =>
      scope === "global" ? `${hostId}\0${GLOBAL_SCOPE_CACHE_KEY}` : repoRoot ? `${hostId}\0${repoRoot}` : null;

    const persistScopedPolicyCache = (): void => {
      scopedPolicyPersistChain = scopedPolicyPersistChain
        .then(() => ensureCacheHydrated())
        .then(async () => {
          const byHost = new Map<
            string,
            { global?: CachedScopedPolicyEntry; repos: Array<readonly [string, CachedScopedPolicyEntry]> }
          >();
          for (const [k, entry] of lastScopedPolicyByHostRepo.entries()) {
            const sep = k.indexOf("\0");
            if (sep <= 0) continue;
            const hostId = k.slice(0, sep);
            const scopePart = k.slice(sep + 1);
            let bucket = byHost.get(hostId);
            if (!bucket) {
              if (byHost.size >= PERSISTED_CACHE_MAX_HOSTS) continue;
              bucket = { repos: [] };
              byHost.set(hostId, bucket);
            }
            if (scopePart === GLOBAL_SCOPE_CACHE_KEY) bucket.global = entry;
            else if (scopePart) bucket.repos.push([scopePart, entry]);
          }
          const out: Record<string, PersistedHostScopedPolicies> = {};
          for (const [hostId, bucket] of byHost.entries()) {
            bucket.repos.sort((a, b) => b[1].fetchedAtMs - a[1].fetchedAtMs);
            const repos: Record<string, CachedScopedPolicyEntry> = {};
            for (const [repoRoot, entry] of bucket.repos.slice(0, SCOPED_POLICY_MAX_REPOS_PER_HOST)) {
              repos[repoRoot] = entry;
            }
            out[hostId] = {
              ...(bucket.global ? { global: bucket.global } : {}),
              ...(Object.keys(repos).length > 0 ? { repos } : {}),
            };
          }
          await orca.storage.set(SCOPED_POLICY_CACHE_KEY, out);
        })
        .catch(() => {});
    };

    const storeScopedPolicyCache = (
      hostId: string,
      scope: PolicyScope,
      repoRoot: string | null,
      policy: PolicySummaryView | undefined,
      persist = true,
    ): void => {
      if (!policy || policy.source === "error") return;
      const key = scopedPolicyKey(hostId, scope, repoRoot);
      if (!key) return;
      lastScopedPolicyByHostRepo.set(key, { policy, fetchedAtMs: nowFn() });
      if (persist) persistScopedPolicyCache();
    };

    const persistGuidanceCache = (): void => {
      guidancePersistChain = guidancePersistChain.then(() =>
        persistBoundedMap(GUIDANCE_CACHE_KEY, guidanceCacheByHost, (e) => e),
      );
    };

    const rebuildUniquePathIndex = (): void => {
      indexByPath.clear();
      for (const [norm, owners] of pathOwnersByNorm.entries()) {
        if (owners.size === 1) {
          const [onlyOwner] = owners;
          if (onlyOwner) indexByPath.set(norm, onlyOwner);
        }
      }
    };

    const replaceHostPaths = (hostId: string, normPaths: readonly string[]): boolean => {
      const prev = hostPathsTracked.get(hostId);
      const nextSet = new Set<string>();
      for (const norm of normPaths) {
        if (norm) nextSet.add(norm);
      }
      const samePaths =
        prev !== undefined &&
        prev.size === nextSet.size &&
        Array.from(nextSet).every((p) => prev.has(p));
      if (samePaths) return false;
      if (prev) {
        for (const p of prev) {
          const owners = pathOwnersByNorm.get(p);
          if (owners) {
            owners.delete(hostId);
            if (owners.size === 0) pathOwnersByNorm.delete(p);
          }
        }
      }
      for (const norm of nextSet) {
        let owners = pathOwnersByNorm.get(norm);
        if (!owners) {
          owners = new Set<string>();
          pathOwnersByNorm.set(norm, owners);
        }
        owners.add(hostId);
      }
      hostPathsTracked.set(hostId, nextSet);
      rebuildUniquePathIndex();
      return true;
    };

    const persistWorktreeHostIndex = (): void => {
      worktreeIndexPersistChain = worktreeIndexPersistChain
        .then(() => ensureCacheHydrated())
        .then(async () => {
          const byWorktreeId: Record<string, string> = {};
          const byRepoId: Record<string, string> = {};
          const byPath: Record<string, string> = {};
          for (const [k, v] of indexByWorktreeId.entries()) byWorktreeId[k] = v;
          for (const [k, v] of indexByRepoId.entries()) byRepoId[k] = v;
          for (const [k, v] of indexByPath.entries()) {
            if (v !== "local") byPath[k] = v;
          }
          const payload: WorktreeHostIndex = { byWorktreeId, byRepoId, byPath };
          await orca.storage.set(WORKTREE_HOST_INDEX_KEY, payload);
        })
        .catch(() => {});
    };

    const recordPairedWorktrees = (hostId: string, worktrees: readonly PairedEnvWorktreeEntry[]): void => {
      if (!hostId || hostId === "local" || worktrees.length === 0) return;
      indexedPairedHosts.add(hostId);
      let changed = false;
      const normPaths: string[] = [];
      for (const wt of worktrees) {
        if (wt.id) {
          if (indexByWorktreeId.get(wt.id) !== hostId) {
            indexByWorktreeId.set(wt.id, hostId);
            changed = true;
          }
          if (wt.path) indexPathByWorktreeId.set(wt.id, wt.path);
        }
        for (const repoId of [extractRepoIdFromWorktreeId(wt.id), wt.repoId]) {
          if (repoId && indexByRepoId.get(repoId) !== hostId) {
            indexByRepoId.set(repoId, hostId);
            changed = true;
          }
        }
        const norm = normalizeWorktreePath(wt.path);
        if (norm) normPaths.push(norm);
      }
      if (replaceHostPaths(hostId, normPaths)) changed = true;
      if (changed) persistWorktreeHostIndex();
    };

    const ensureCacheHydrated = (): Promise<void> =>
      (cacheHydratePromise ??= (async () => {
        try {
          const [storedSnaps, storedModels, storedWtIndex, storedScopedPolicies, storedGuidance] = await Promise.all([
            orca.storage.get(SNAPSHOT_CACHE_KEY).catch(() => null),
            orca.storage.get(MODEL_CACHE_KEY).catch(() => null),
            orca.storage.get(WORKTREE_HOST_INDEX_KEY).catch(() => null),
            orca.storage.get(SCOPED_POLICY_CACHE_KEY).catch(() => null),
            orca.storage.get(GUIDANCE_CACHE_KEY).catch(() => null),
          ]);
          if (isObj(storedWtIndex)) {
            const idx = storedWtIndex as Partial<WorktreeHostIndex>;
            if (isObj(idx.byWorktreeId)) {
              for (const [k, v] of Object.entries(idx.byWorktreeId)) {
                if (typeof v === "string" && v.trim() && !indexByWorktreeId.has(k)) {
                  const hostKey = toHostKey(v);
                  indexByWorktreeId.set(k, hostKey);
                  if (hostKey !== "local") indexedPairedHosts.add(hostKey);
                }
              }
            }
            if (isObj(idx.byRepoId)) {
              for (const [k, v] of Object.entries(idx.byRepoId)) {
                if (typeof v === "string" && v.trim() && !indexByRepoId.has(k)) {
                  const hostKey = toHostKey(v);
                  indexByRepoId.set(k, hostKey);
                  if (hostKey !== "local") indexedPairedHosts.add(hostKey);
                }
              }
            }
            if (isObj(idx.byPath)) {
              const pathsByHost = new Map<string, string[]>();
              for (const [rawP, v] of Object.entries(idx.byPath)) {
                if (typeof v !== "string" || !v.trim()) continue;
                const hostKey = toHostKey(v);
                if (hostKey === "local") continue;
                const norm = normalizeWorktreePath(rawP);
                if (!norm) continue;
                indexedPairedHosts.add(hostKey);
                const list = pathsByHost.get(hostKey) ?? [];
                list.push(norm);
                pathsByHost.set(hostKey, list);
              }
              for (const [hostKey, paths] of pathsByHost.entries()) {
                if (!hostPathsTracked.has(hostKey)) replaceHostPaths(hostKey, paths);
              }
            }
          }
          if (isObj(storedSnaps)) {
            for (const [hostId, raw] of Object.entries(storedSnaps)) {
              if (!isObj(raw)) continue;
              const s = raw as Partial<V1PanelSnapshot>;
              if (
                typeof s.hostId !== "string" ||
                typeof s.refreshedAt !== "string" ||
                !isObj(s.policy) ||
                ![s.reviewers, s.oracles, s.hosts, s.repos].every(Array.isArray)
              ) {
                continue;
              }
              const rawTyped = s as V1PanelSnapshot;
              const typed: V1PanelSnapshot = {
                ...rawTyped,
                pluginVersion: PLUGIN_VERSION,
                cliUpdateAvailable: isCliOutdated(rawTyped.cliVersion, rawTyped.cliMissing),
              };
              if (!lastSnapshotByHost.has(hostId)) lastSnapshotByHost.set(hostId, typed);
              if (!lastGoodSnapshotByHost.has(hostId)) lastGoodSnapshotByHost.set(hostId, typed);
              if (typed.repoRoot && !lastGoodByHostRepo.has(`${hostId}\0${typed.repoRoot}`)) {
                lastGoodByHostRepo.set(`${hostId}\0${typed.repoRoot}`, typed);
              }
            }
          }
          if (isObj(storedModels)) {
            for (const [hostId, raw] of Object.entries(storedModels)) {
              if (!isObj(raw) || modelCacheByHost.has(hostId) || typeof raw["atMs"] !== "number" || !Array.isArray(raw["models"])) {
                continue;
              }
              const warnings = Array.isArray(raw["warnings"])
                ? raw["warnings"].filter((w): w is string => typeof w === "string")
                : undefined;
              const error = typeof raw["error"] === "string" ? raw["error"] : undefined;
              modelCacheByHost.set(hostId, {
                atMs: raw["atMs"],
                ttlMs: typeof raw["ttlMs"] === "number" ? raw["ttlMs"] : MODEL_CACHE_TTL_MS,
                models: raw["models"] as readonly ModelOptionView[],
                ...(warnings?.length ? { warnings } : {}),
                ...(error ? { error } : {}),
              });
            }
          }
          if (isObj(storedScopedPolicies)) {
            const isValidScopedEntry = (v: unknown): v is CachedScopedPolicyEntry =>
              isObj(v) && typeof v["fetchedAtMs"] === "number" && isObj(v["policy"]) && typeof v["policy"]["source"] === "string";
            for (const [hostId, rawHost] of Object.entries(storedScopedPolicies)) {
              if (!isObj(rawHost)) continue;
              const hostObj = rawHost as Partial<PersistedHostScopedPolicies>;
              const gKey = `${hostId}\0${GLOBAL_SCOPE_CACHE_KEY}`;
              if (isValidScopedEntry(hostObj.global) && !lastScopedPolicyByHostRepo.has(gKey)) {
                lastScopedPolicyByHostRepo.set(gKey, hostObj.global);
              }
              if (isObj(hostObj.repos)) {
                for (const [repoRoot, rawEntry] of Object.entries(hostObj.repos)) {
                  const rKey = `${hostId}\0${repoRoot}`;
                  if (repoRoot && isValidScopedEntry(rawEntry) && !lastScopedPolicyByHostRepo.has(rKey)) {
                    lastScopedPolicyByHostRepo.set(rKey, rawEntry);
                  }
                }
              }
            }
          }
          if (isObj(storedGuidance)) {
            for (const [hostId, raw] of Object.entries(storedGuidance)) {
              if (!isObj(raw) || guidanceCacheByHost.has(hostId) || typeof raw["atMs"] !== "number" || !isObj(raw["status"])) {
                continue;
              }
              guidanceCacheByHost.set(hostId, {
                atMs: raw["atMs"],
                status: raw["status"] as unknown as GuidanceStatusPayload,
              });
            }
          }
        } catch {
        } finally {
          cacheHydrated = true;
        }
      })());

    type ModelsFetchRes = {
      readonly models: readonly ModelOptionView[];
      readonly warnings?: readonly string[];
      readonly error?: string;
    };

    const storeModelCache = (targetHost: string, res: ModelsFetchRes): void => {
      const hasWarn = Boolean(res.error || res.warnings?.length);
      const ttlMs = res.models.length === 0 ? (hasWarn ? 0 : 15_000) : hasWarn ? 60_000 : MODEL_CACHE_TTL_MS;
      modelCacheByHost.set(targetHost, {
        atMs: nowFn(),
        ttlMs,
        models: res.models,
        ...(res.warnings?.length ? { warnings: res.warnings } : {}),
        ...(res.error ? { error: res.error } : {}),
      });
      if (res.models.length > 0 || !hasWarn) persistModelCache();
    };

    const formatModelsRes = (hostId: string, res: ModelsFetchRes, cached?: boolean): V1ModelsListResponse => ({
      ok: res.models.length > 0 || !res.error,
      hostId,
      models: res.models,
      ...(cached !== undefined ? { cached } : {}),
      ...(res.warnings?.length ? { warnings: res.warnings } : {}),
      ...(res.error ? { error: res.error } : {}),
    });

    const ensureDiagHydrated = async (): Promise<void> => {
      if (diagHydrated) return;
      diagHydrated = true;
      try {
        const stored = await orca.storage.get(DIAG_LOGS_KEY);
        if (Array.isArray(stored)) diagBuffer.seed(stored as readonly DiagnosticLogEntry[]);
      } catch {
      }
    };

    const flushDiagToStorage = async (): Promise<void> => {
      if (diagFlushTimer !== null) {
        clearTimeout(diagFlushTimer);
        diagFlushTimer = null;
      }
      if (!diagDirty) return;
      diagDirty = false;
      await orca.storage.set(DIAG_LOGS_KEY, diagBuffer.list()).catch(() => {});
    };

    const logDiag = (
      entry: Omit<DiagnosticLogEntry, "at" | "source"> & { readonly source?: DiagnosticLogEntry["source"] },
    ): void => {
      diagBuffer.record({ source: entry.source ?? "worker", ...entry });
      diagDirty = true;
      if (diagFlushTimer !== null) clearTimeout(diagFlushTimer);
      diagFlushTimer = setTimeout(() => {
        diagFlushTimer = null;
        void flushDiagToStorage();
      }, DIAG_FLUSH_DEBOUNCE_MS);
      if (typeof diagFlushTimer === "object" && diagFlushTimer !== null && "unref" in diagFlushTimer) {
        (diagFlushTimer as { unref?: () => void }).unref?.();
      }
    };

    const cleanupLegacyStorageKeys = async (): Promise<void> => {
      if (typeof orca.storage.keys !== "function" || typeof orca.storage.delete !== "function") return;
      try {
        const keys = await orca.storage.keys();
        if (!Array.isArray(keys)) return;
        for (const key of keys) {
          if (typeof key === "string" && isLegacyDeprecatedStorageKey(key)) {
            await orca.storage.delete(key).catch(() => {});
          }
        }
      } catch {
      }
    };

    const resolveLocalInstalledAgentsAsync = async (
      force = false,
    ): Promise<readonly { readonly id: string; readonly name: string }[]> => {
      if (
        !force &&
        localInstalledAgentsCache &&
        nowFn() - localInstalledAgentsCache.atMs >= 0 &&
        nowFn() - localInstalledAgentsCache.atMs < MODEL_CACHE_TTL_MS
      ) {
        return localInstalledAgentsCache.agents;
      }
      if (!force && !deps.listInstalledAgents) {
        const mc = modelCacheByHost.get("local");
        if (
          mc &&
          mc.ttlMs > 0 &&
          nowFn() - mc.atMs >= 0 &&
          nowFn() - mc.atMs < mc.ttlMs &&
          mc.models.length > 0 &&
          !mc.error &&
          !mc.warnings?.length
        ) {
          const seen = new Set<string>();
          const derived: { readonly id: string; readonly name: string }[] = [];
          for (const m of mc.models) {
            const id = m.agent.trim().toLowerCase();
            if (!id || seen.has(id)) continue;
            seen.add(id);
            derived.push({ id, name: LOCAL_AGENT_DISPLAY_NAMES[id] ?? m.agent });
          }
          if (derived.length > 0) {
            localInstalledAgentsCache = { atMs: nowFn(), agents: derived };
            return derived;
          }
        }
      }
      const agents = await listInstalledAgentsFn().catch(() => [] as readonly { readonly id: string; readonly name: string }[]);
      localInstalledAgentsCache = { atMs: nowFn(), agents };
      return agents;
    };

    activeWorkerCleanups.add(async () => {
      if (agentStatusTimer !== null) {
        clearTimeout(agentStatusTimer);
        agentStatusTimer = null;
      }
      await flushDiagToStorage();
    });

    const describeHostConnection = (hostId: string): string => {
      const parsed = parseHostKey(hostId);
      return parsed.kind === "paired" ? `配对环境 ${parsed.envName}` : "本机 CLI";
    };

    const buildHostDiagReport = (targetHost: string) => {
      const snap = lastSnapshotByHost.get(targetHost) ?? null;
      const entries = diagBuffer.list().filter((e) => !e.hostId || e.hostId === targetHost);
      const reportText = formatDiagnosticReport({
        generatedAt: new Date().toISOString(),
        pluginVersion: PLUGIN_VERSION,
        platform: process.platform,
        nodeVersion: process.version,
        activeHostId: targetHost,
        cliVersion: snap?.cliVersion ?? null,
        localCliPath: snap?.localCliPath ?? (targetHost === "local" ? resolveLocalCliPath() : null),
        connection: snap?.connection ?? describeHostConnection(targetHost),
        hostsSummary: (snap?.hosts ?? []).map((h) => `${h.label}(${h.stale ? "stale" : "ok"})`).join(", "),
        entries,
      });
      return { entries, reportText };
    };

    const buildConnectionStats = (
      hostId: string,
      hosts: readonly HostOptionView[],
      snap?: Pick<V1PanelSnapshot, "dataStale" | "hostError" | "lastSuccessAt" | "refreshedAt">,
    ) => {
      const hostEntry = hosts.find((h) => h.hostId === hostId);
      const platform =
        hostEntry?.platform ?? hostPlatformById.get(hostId) ?? (hostId === "local" ? process.platform : null);
      if (hostEntry?.platform) hostPlatformById.set(hostId, hostEntry.platform);
      if (hostId === "local") {
        const okMs = snap ? Date.parse(snap.lastSuccessAt ?? snap.refreshedAt) : nowFn();
        return {
          lastRoundTripMs: null,
          medianRoundTripMs: null,
          lastOkAt: Number.isFinite(okMs) ? okMs : null,
          lastError: snap?.hostError ?? null,
          spawnsPerCall: null,
          platform,
        };
      }
      const stats = timingTracker.snapshot(hostId, { platform, transport: "orca_subprocess" });
      const snapHealthy = Boolean(snap && !snap.dataStale && !snap.hostError);
      const fallbackOk =
        stats.lastOkAt === null && snapHealthy ? Date.parse(snap!.lastSuccessAt ?? snap!.refreshedAt) : Number.NaN;
      return {
        ...stats,
        lastOkAt: stats.lastOkAt ?? (Number.isFinite(fallbackOk) ? fallbackOk : null),
        lastError: snapHealthy ? null : (stats.lastError ?? snap?.hostError ?? null),
      };
    };

    const recordRepoOverride = (hostId: string, repoRoot: string | null | undefined, pol?: PolicySummaryView) => {
      const hasOv = repoRoot ? policyHasRepoOverride(pol) : undefined;
      if (!repoRoot || hasOv === undefined) return;
      let m = repoOverrideByHost.get(hostId);
      if (!m) repoOverrideByHost.set(hostId, (m = new Map()));
      m.set(repoRoot, hasOv);
    };

    const decorateSnapshot = (snap: V1PanelSnapshot, persist = true): V1PanelSnapshot => {
      recordRepoOverride(snap.hostId, snap.repoRoot, snap.policy);
      const ovMap = repoOverrideByHost.get(snap.hostId);
      const repos = ovMap
        ? snap.repos.map((r) =>
            r.hasOverride === undefined && ovMap.has(r.path) ? { ...r, hasOverride: ovMap.get(r.path)! } : r,
          )
        : snap.repos;
      const cachedModels = modelCacheByHost.get(snap.hostId);
      const decorated: V1PanelSnapshot = {
        ...snap,
        pluginVersion: PLUGIN_VERSION,
        repos,
        latestCliVersion: latestCliVer(),
        cliUpdateAvailable: isCliOutdated(snap.cliVersion, snap.cliMissing),
        localCliPath: snap.localCliPath ?? (snap.hostId === "local" ? resolveLocalCliPath() : null),
        connection: snap.connection ?? describeHostConnection(snap.hostId),
        connectionStats: buildConnectionStats(snap.hostId, snap.hosts, snap),
        modelCatalog: cachedModels
          ? {
              count: cachedModels.models.length,
              fetchedAt: cachedModels.atMs,
              warningCount: cachedModels.warnings?.length ?? (cachedModels.error ? 1 : 0),
            }
          : { count: 0, fetchedAt: null, warningCount: 0 },
      };
      if (persist) {
        lastSnapshotByHost.set(decorated.hostId, decorated);
        const hostEntry = decorated.hosts.find((h) => h.hostId === decorated.hostId);
        if (!decorated.dataStale && !hostEntry?.stale && !decorated.cliMissing) {
          const okAt = nowFn();
          lastLiveSuccessAtMsByHost.set(decorated.hostId, okAt);
          lastGoodSnapshotByHost.set(decorated.hostId, decorated);
          if (decorated.repoRoot) {
            const rk = `${decorated.hostId}\0${decorated.repoRoot}`;
            lastGoodByHostRepo.set(rk, decorated);
            lastLiveSuccessAtMsByHostRepo.set(rk, okAt);
          }
          let scopedUpdated = false;
          if (decorated.globalPolicy && decorated.globalPolicy.source !== "error") {
            storeScopedPolicyCache(decorated.hostId, "global", null, decorated.globalPolicy, false);
            scopedUpdated = true;
          }
          if (
            decorated.repoRoot &&
            decorated.policy &&
            decorated.policy.source !== "error" &&
            !configWriteLanes.get(`${decorated.hostId}\0global\0`)?.inFlight
          ) {
            storeScopedPolicyCache(decorated.hostId, "repo", decorated.repoRoot, decorated.policy, false);
            scopedUpdated = true;
          }
          if (scopedUpdated) persistScopedPolicyCache();
          persistSnapshotCache();
        }
      }
      return decorated;
    };

    const effectiveRemoteOps: RemoteHostOps = {
      ...deps.remoteOps,
      hostApi: deps.remoteOps?.hostApi ?? orca.host,
      resolveEnvId: deps.remoteOps?.resolveEnvId ?? ((e) => envIdByName.get(e.toLowerCase()) ?? null),
      resolveRuntimeId: deps.remoteOps?.resolveRuntimeId ?? ((e) => runtimeIdByName.get(e.toLowerCase()) ?? null),
      onDiag: (level, event, hostId, detail) => {
        deps.remoteOps?.onDiag?.(level, event, hostId, detail);
        logDiag({ level, event, hostId, detail });
      },
      onWorktrees: (envName, worktrees) => {
        deps.remoteOps?.onWorktrees?.(envName, worktrees);
        recordPairedWorktrees(toHostKey(`env:${envName}`), worktrees);
      },
      onExecDiag: (diag) => {
        deps.remoteOps?.onExecDiag?.(diag);
        const diagHostId = toHostKey(`env:${diag.envName}`);
        execDiagSeqByHost.set(diagHostId, (execDiagSeqByHost.get(diagHostId) ?? 0) + 1);
        timingTracker.record(diagHostId, {
          durationMs: diag.totalMs,
          spawns: diag.spawns,
          ok: diag.ok,
          atMs: nowFn(),
          transport: diag.transport,
          ...(diag.error ? { error: diag.error } : {}),
        });
        const errPart = diag.error ? ` err=${diag.error}` : "";
        logDiag({
          level: diag.ok ? "info" : "warn",
          event: "remote.exec",
          hostId: diagHostId,
          durationMs: diag.totalMs,
          detail:
            `cmd=${diag.command} transport=${diag.transport} mode=${diag.mode} stageMs=${diag.stageMs} ` +
            `readPolls=${diag.readPolls} readMs=${diag.readMs} spawns=${diag.spawns} ok=${diag.ok}${errPart}`,
        });
      },
    };

    const refreshWorkspaceIndex = async (): Promise<void> => {
      try {
        const listed = (await orca.host.call("workspace.list", {})) as {
          readonly workspaces?: ReadonlyArray<{
            readonly id?: string;
            readonly projectId?: string | null;
            readonly path?: string;
            readonly hostId?: string | null;
          }>;
        } | null;
        if (!Array.isArray(listed?.workspaces)) return;
        workspaceIndexLoaded = true;
        workspacePathById.clear();
        workspaceHostById.clear();
        localRepoIdSet.clear();
        const localNormPaths: string[] = [];
        for (const ws of listed.workspaces) {
          const host = ws?.hostId?.trim() || "local";
          if (ws?.id && ws.path) workspacePathById.set(ws.id, ws.path);
          if (ws?.id) workspaceHostById.set(ws.id, host);
          if (host === "local") {
            const norm = normalizeWorktreePath(ws?.path);
            if (norm) localNormPaths.push(norm);
            const projId = typeof ws?.projectId === "string" && ws.projectId.trim() ? ws.projectId.trim() : null;
            if (projId) localRepoIdSet.add(projId);
            const idRepo = extractRepoIdFromWorktreeId(ws?.id);
            if (idRepo) localRepoIdSet.add(idRepo);
          }
        }
        replaceHostPaths("local", localNormPaths);
      } catch (err) {
        logDiag({ level: "warn", event: "workspace.list", hostId: "local", detail: errText(err) });
      }
    };

    const canonicalizeWorkspaceHost = (
      rawHostId: string | null | undefined,
      entries: readonly OrcaCliHostEntry[],
    ): string | null => {
      const raw = (rawHostId ?? "").trim();
      if (!raw || raw === "local") return "local";
      if (raw.startsWith("env:")) {
        const name = raw.slice(4).toLowerCase();
        return (
          entries.find((e) => e.hostId === raw)?.hostId ??
          entries.find((e) => e.kind === "environment" && e.envName?.toLowerCase() === name)?.hostId ??
          raw
        );
      }
      if (raw.startsWith("ssh:")) {
        const sshName = raw.slice(4).toLowerCase();
        return (
          entries.find(
            (e) =>
              e.kind === "environment" &&
              !e.runtimeId &&
              !e.envId &&
              e.envName?.toLowerCase() === sshName,
          )?.hostId ?? null
        );
      }
      const idToken = raw.startsWith("runtime:") ? raw.slice(8) : raw;
      return (
        entries.find((e) => e.kind === "environment" && (e.runtimeId === idToken || e.envId === idToken))?.hostId ??
        entries.find((e) => e.kind === "environment" && e.envName?.toLowerCase() === idToken.toLowerCase())?.hostId ??
        "local"
      );
    };

    const indexDiscoveredHostIds = (entries: readonly OrcaCliHostEntry[]): void => {
      for (const h of entries) {
        if (h.kind !== "environment" || !h.envName) continue;
        const key = h.envName.toLowerCase();
        discoveredEnvNames.add(key);
        if (h.envId) envIdByName.set(key, h.envId);
        if (h.runtimeId) runtimeIdByName.set(key, h.runtimeId);
      }
    };

    const loadHostsWithEntries = async (force = false) => {
      try {
        const discovered = await discoverHostsFn({ force });
        indexDiscoveredHostIds(discovered.hosts);
        return { hosts: buildHostOptions(discovered.hosts, activeHostId), entries: discovered.hosts };
      } catch (err) {
        logDiag({ level: "warn", event: "hosts.discover", hostId: "local", detail: errText(err) });
        return { hosts: buildHostOptions([], activeHostId), entries: [] as readonly OrcaCliHostEntry[] };
      }
    };

    const ensurePairedHostIdentity = async (parsed: ReturnType<typeof parseHostKey>): Promise<void> => {
      if (parsed.kind !== "paired") return;
      const key = parsed.envName.toLowerCase();
      if (!runtimeIdByName.has(key) && !discoveredEnvNames.has(key)) await loadHostsWithEntries(false);
    };

    const listWorktreesForEnv = async (
      envName: string,
      force = false,
    ): Promise<readonly PairedEnvWorktreeEntry[]> => {
      if (deps.remoteOps?.listWorktrees) {
        const list = await deps.remoteOps.listWorktrees(envName, { force });
        if (list.length > 0) recordPairedWorktrees(toHostKey(`env:${envName}`), list);
        return list;
      }
      if (deps.remoteOps?.listRepos || deps.remoteOps?.runRemote) return [];
      const list = await listPairedEnvWorktreesAsync(
        envName,
        undefined,
        undefined,
        {
          hostApi: orca.host,
          envId: envIdByName.get(envName.toLowerCase()) ?? null,
          runtimeId: runtimeIdByName.get(envName.toLowerCase()) ?? null,
          ...(effectiveRemoteOps.onWorktrees ? { onWorktrees: effectiveRemoteOps.onWorktrees } : {}),
        },
        { force },
      );
      if (list.length > 0) recordPairedWorktrees(toHostKey(`env:${envName}`), list);
      return list;
    };

    const warmUnindexedPairedHosts = async (entries: readonly OrcaCliHostEntry[]): Promise<void> => {
      await ensureCacheHydrated();
      for (const h of entries) {
        if (h.kind !== "environment" || !h.envName) continue;
        if (indexedPairedHosts.has(h.hostId) || warmingPairedHosts.has(h.hostId)) continue;
        warmingPairedHosts.add(h.hostId);
        void listWorktreesForEnv(h.envName, false)
          .catch(() => {})
          .finally(() => {
            warmingPairedHosts.delete(h.hostId);
          });
      }
    };

    const scheduleUnresolvedIndexRefresh = (unresolvedWsId: string, displayName: string | null): void => {
      if (unresolvedRefreshInFlight.has(unresolvedWsId)) return;
      const task = (async () => {
        try {
          const discovered = await discoverHostsFn({ force: false }).catch(() => ({
            hosts: [] as readonly OrcaCliHostEntry[],
          }));
          indexDiscoveredHostIds(discovered.hosts);
          const pairedEnvs = discovered.hosts.filter((h) => h.kind === "environment" && Boolean(h.envName));
          await Promise.all(pairedEnvs.map((h) => listWorktreesForEnv(h.envName!, true).catch(() => [])));
          const currentCtx = (await orca.host.call("workspace.readContext", {}).catch(() => null)) as OrcaWorkspaceContext | null;
          if (currentCtx?.workspaceId?.trim() !== unresolvedWsId) return;
          const resolved = await resolveActiveWorkspaceHost({ skipUnresolvedRefresh: true, preloadedHosts: discovered.hosts });
          if (resolved.hostId && !resolved.unresolved && resolved.workspaceId === unresolvedWsId) {
            orca.panels.post("v1.workspaceHost.changed", {
              ...resolved,
              ...(displayName && !resolved.displayName ? { displayName } : {}),
            });
          }
        } catch {
        } finally {
          unresolvedRefreshInFlight.delete(unresolvedWsId);
        }
      })();
      unresolvedRefreshInFlight.set(unresolvedWsId, task);
    };

    const resolveActiveWorkspaceHost = async (
      opts: {
        readonly skipWorkspaceListRefresh?: boolean;
        readonly skipUnresolvedRefresh?: boolean;
        readonly preloadedHosts?: readonly OrcaCliHostEntry[];
      } = {},
    ): Promise<V1WorkspaceHostResponse> => {
      const recordResolved = (res: V1WorkspaceHostResponse): V1WorkspaceHostResponse => {
        if (res.hostId && res.repoRoot) activeWorkspaceByHost.set(res.hostId, res.repoRoot);
        return res;
      };
      const loadHostEntries = async (): Promise<readonly OrcaCliHostEntry[]> => {
        const discovered = await discoverHostsFn({ force: false }).catch(() => ({
          hosts: [] as readonly OrcaCliHostEntry[],
        }));
        indexDiscoveredHostIds(discovered.hosts);
        return discovered.hosts;
      };
      try {
        const ctx = (await orca.host.call("workspace.readContext", {})) as OrcaWorkspaceContext | null;
        const wsId = ctx?.workspaceId?.trim() || null;
        const displayName =
          typeof ctx?.displayName === "string" && ctx.displayName.trim() ? ctx.displayName.trim() : null;
        const branch = typeof ctx?.branch === "string" && ctx.branch.trim() ? ctx.branch.trim() : null;
        if (!wsId) return { hostId: activeHostId, workspaceId: null, repoRoot: null, ...(branch ? { branch } : {}) };
        const parsedRepoId = extractRepoIdFromWorktreeId(wsId);
        const parsedRawPath = extractPathFromWorktreeId(wsId);
        const normRawPath = normalizeWorktreePath(parsedRawPath);

        if (!workspaceHostById.has(wsId)) {
          if (!cacheHydrated) await ensureCacheHydrated();
          const knownInPairedIndex =
            indexByWorktreeId.has(wsId) || Boolean(parsedRepoId && indexByRepoId.has(parsedRepoId));
          if (
            !opts.skipWorkspaceListRefresh &&
            (!workspaceIndexLoaded || (!workspaceHostById.has(wsId) && !knownInPairedIndex))
          ) {
            await refreshWorkspaceIndex();
          }
        }

        const buildWorkspaceHostResponse = (
          hostId: string,
          repoRoot: string | null,
          worktreePath: string | null,
        ): V1WorkspaceHostResponse =>
          recordResolved({
            hostId,
            workspaceId: wsId,
            repoRoot,
            ...(worktreePath ? { worktreePath } : {}),
            ...(displayName ? { displayName } : {}),
            ...(branch ? { branch } : {}),
          });

        let hostEntriesCache: readonly OrcaCliHostEntry[] | undefined = opts.preloadedHosts;

        const resolveFromWorkspaceList = (
          hostEntries: readonly OrcaCliHostEntry[],
        ): V1WorkspaceHostResponse | null => {
          const rawHost = workspaceHostById.get(wsId);
          if (!rawHost) return null;
          const wsPath = workspacePathById.get(wsId) ?? parsedRawPath;
          if (rawHost === "local") {
            return buildWorkspaceHostResponse("local", wsPath, canonicalizeLocalWorktreePath(wsPath));
          }
          const resolvedHost = canonicalizeWorkspaceHost(rawHost, hostEntries);
          if (!resolvedHost) return null;
          return buildWorkspaceHostResponse(resolvedHost, wsPath, wsPath);
        };

        const resolveFromLocalRepoId = (): V1WorkspaceHostResponse | null => {
          if (!parsedRepoId || !localRepoIdSet.has(parsedRepoId)) return null;
          return buildWorkspaceHostResponse("local", parsedRawPath, canonicalizeLocalWorktreePath(parsedRawPath));
        };

        const resolveFromIndexedWorktreeId = (): V1WorkspaceHostResponse | null => {
          const indexedById = indexByWorktreeId.get(wsId);
          if (!indexedById) return null;
          const wtPath = parsedRawPath ?? indexPathByWorktreeId.get(wsId) ?? null;
          return buildWorkspaceHostResponse(indexedById, wtPath, wtPath);
        };

        const resolveFromIndexedRepoId = (): V1WorkspaceHostResponse | null => {
          if (!parsedRepoId) return null;
          const indexedByRepo = indexByRepoId.get(parsedRepoId);
          if (!indexedByRepo) return null;
          return buildWorkspaceHostResponse(indexedByRepo, parsedRawPath, parsedRawPath);
        };

        const resolveFromExplicitRemoteHostPrefix = (
          explicitHostCandidate: string,
          hostEntries: readonly OrcaCliHostEntry[],
        ): V1WorkspaceHostResponse | null => {
          const resolvedHost = canonicalizeWorkspaceHost(explicitHostCandidate, hostEntries);
          if (!resolvedHost || resolvedHost === "local") return null;
          return buildWorkspaceHostResponse(resolvedHost, parsedRawPath, parsedRawPath);
        };

        const resolveFromUniqueNormalizedPath = (): V1WorkspaceHostResponse | null => {
          if (!normRawPath) return null;
          const uniqueOwner = indexByPath.get(normRawPath);
          if (!uniqueOwner) return null;
          return buildWorkspaceHostResponse(uniqueOwner, parsedRawPath, parsedRawPath);
        };

        const resolveFromLocalFilesystemIfNotPairedOnly = (): V1WorkspaceHostResponse | null => {
          if (!parsedRawPath || !existsSyncFn(parsedRawPath)) return null;
          const pathOwners = normRawPath ? pathOwnersByNorm.get(normRawPath) : undefined;
          const ownedOnlyByPaired = Boolean(pathOwners && pathOwners.size > 0 && !pathOwners.has("local"));
          if (ownedOnlyByPaired) return null;
          const localWtPath = canonicalizeLocalWorktreePath(parsedRawPath) ?? parsedRawPath;
          return buildWorkspaceHostResponse("local", parsedRawPath, localWtPath);
        };

        if (workspaceHostById.has(wsId)) {
          const rawHost = workspaceHostById.get(wsId)!;
          const hostEntries = rawHost === "local" ? [] : (hostEntriesCache ??= await loadHostEntries());
          const fromWorkspaceList = resolveFromWorkspaceList(hostEntries);
          if (fromWorkspaceList) return fromWorkspaceList;
          if (rawHost.startsWith("ssh:")) {
            const sshPath = workspacePathById.get(wsId) ?? parsedRawPath;
            return {
              hostId: null,
              workspaceId: wsId,
              repoRoot: sshPath,
              ...(sshPath ? { worktreePath: sshPath } : {}),
              ...(displayName ? { displayName } : {}),
              ...(branch ? { branch } : {}),
              unresolved: true,
            };
          }
        }

        const fromFastIndex =
          resolveFromLocalRepoId() ?? resolveFromIndexedWorktreeId() ?? resolveFromIndexedRepoId();
        if (fromFastIndex) return fromFastIndex;

        const explicitHostCandidate =
          (wsId.includes("|") ? wsId.slice(0, wsId.indexOf("|")).trim() : null) || parsedRepoId;
        if (explicitHostCandidate) {
          const hostEntries = hostEntriesCache ??= await loadHostEntries();
          const fromExplicitHost = resolveFromExplicitRemoteHostPrefix(explicitHostCandidate, hostEntries);
          if (fromExplicitHost) return fromExplicitHost;
        }

        const fromPathFallback =
          resolveFromUniqueNormalizedPath() ?? resolveFromLocalFilesystemIfNotPairedOnly();
        if (fromPathFallback) return fromPathFallback;

        if (!opts.skipUnresolvedRefresh) {
          scheduleUnresolvedIndexRefresh(wsId, displayName);
        }
        return {
          hostId: null,
          workspaceId: wsId,
          repoRoot: parsedRawPath,
          ...(parsedRawPath ? { worktreePath: parsedRawPath } : {}),
          ...(displayName ? { displayName } : {}),
          ...(branch ? { branch } : {}),
          unresolved: true,
        };
      } catch {
        return { hostId: activeHostId, workspaceId: null, repoRoot: null };
      }
    };

    const knownCliVersionFor = (hostId: string): string | null =>
      lastSnapshotByHost.get(hostId)?.cliVersion ?? lastGoodSnapshotByHost.get(hostId)?.cliVersion ?? null;

    const dedupeInFlight = async <T>(
      map: Map<string, Promise<T>>,
      key: string,
      force: boolean,
      run: () => Promise<T>,
    ): Promise<T> => {
      const existing = !force ? map.get(key) : undefined;
      if (existing) return existing;
      const task = run();
      map.set(key, task);
      try {
        return await task;
      } finally {
        if (map.get(key) === task) map.delete(key);
      }
    };

    const matchCachedRepoSnap = (targetHost: string, base: V1PanelSnapshot, repo: string | null) =>
      repo && base.repoRoot !== repo ? lastGoodByHostRepo.get(`${targetHost}\0${repo}`) : base;

    // Note: hiddenRepoPaths is mostly host-level (from repo discovery), though remote-host-service may also mark a
    // nested/non-git target repo; overlays keep host-level hiddenRepoPaths until the next live refresh for that repo.
    const applyCachedRepoOverlay = (
      targetHost: string,
      base: V1PanelSnapshot,
      requestedRepo: string | null,
      opts: { readonly maxPolicyAgeMs?: number } = {},
    ): { readonly exact: boolean; readonly snapshot: V1PanelSnapshot } => {
      if (!requestedRepo || base.repoRoot === requestedRepo) {
        return { exact: true, snapshot: base };
      }
      const scopedEntry = lastScopedPolicyByHostRepo.get(`${targetHost}\0${requestedRepo}`);
      const policyFresh =
        opts.maxPolicyAgeMs === undefined ||
        (scopedEntry !== undefined &&
          nowFn() - scopedEntry.fetchedAtMs >= 0 &&
          nowFn() - scopedEntry.fetchedAtMs < opts.maxPolicyAgeMs);
      const { prompts: _dropPrompts, ...rest } = base;
      if (scopedEntry && scopedEntry.policy.source !== "error" && policyFresh) {
        return {
          exact: true,
          snapshot: {
            ...rest,
            repoRoot: requestedRepo,
            policy: scopedEntry.policy,
            overlay: true,
          },
        };
      }
      return {
        exact: false,
        snapshot: {
          ...rest,
          repoRoot: requestedRepo,
          policy: emptyPolicySummary("default", ""),
          overlay: true,
          policyPlaceholder: true,
        },
      };
    };

    const resolveOverlayPolicyForRepo = async (
      targetHost: string,
      parsed: ReturnType<typeof parseHostKey>,
      hostSnap: V1PanelSnapshot,
      effectiveRepo: string,
    ): Promise<V1PanelSnapshot | null> => {
      if (parsed.kind === "local") {
        const pol = loadLocalScopedPolicy("repo", effectiveRepo);
        if (pol.source === "error") return null;
        storeScopedPolicyCache(targetHost, "repo", effectiveRepo, pol);
        const { prompts: _dropPrompts, ...rest } = hostSnap;
        return { ...rest, repoRoot: effectiveRepo, policy: pol, overlay: true };
      }
      await ensurePairedHostIdentity(parsed);
      const res = await loadRemoteScopedPolicy(parsed.envName, "repo", effectiveRepo, effectiveRemoteOps).catch(() => null);
      if (!res?.ok || !res.policy || res.policy.source === "error") return null;
      storeScopedPolicyCache(targetHost, "repo", effectiveRepo, res.policy);
      const { prompts: _dropPrompts, ...rest } = hostSnap;
      return { ...rest, repoRoot: effectiveRepo, policy: res.policy, overlay: true };
    };

    const retainLastGoodOnFailure = (
      targetHost: string,
      requestedRepo: string | null,
      rawSnap: V1PanelSnapshot,
      errMsg: string,
    ): V1PanelSnapshot => {
      const prevGood = lastGoodSnapshotByHost.get(targetHost);
      if (!prevGood || rawSnap.cliMissing) return rawSnap;
      const repoMatch = matchCachedRepoSnap(targetHost, prevGood, requestedRepo);
      const crossRepo = Boolean(requestedRepo && prevGood.repoRoot !== requestedRepo);
      const { prompts: prevPrompts, ...prevRest } = prevGood;
      const resolvedCliVersion = rawSnap.cliVersion ?? prevGood.cliVersion;
      return {
        ...prevRest,
        ...(!crossRepo && prevPrompts !== undefined ? { prompts: prevPrompts } : {}),
        pluginVersion: PLUGIN_VERSION,
        repoRoot: requestedRepo ?? prevGood.repoRoot,
        policy: repoMatch ? repoMatch.policy : rawSnap.policy,
        hosts: rawSnap.hosts,
        cliVersion: resolvedCliVersion,
        cliMissing: rawSnap.cliMissing,
        cliUpdateAvailable: isCliOutdated(resolvedCliVersion, rawSnap.cliMissing),
        latestCliVersion: rawSnap.latestCliVersion ?? prevGood.latestCliVersion ?? null,
        hostError: errMsg,
        dataStale: true,
        lastSuccessAt: prevGood.lastSuccessAt ?? prevGood.refreshedAt,
      };
    };

    const fetchSnapshotForHost = async (
      targetHost: string,
      parsed: ReturnType<typeof parseHostKey>,
      req: { readonly repoRoot?: string | null },
      fetchSeq: number,
    ): Promise<V1PanelSnapshot> => {
      const { hosts, entries: hostEntries } = await loadHostsWithEntries(false);
      const startedAt = nowFn();
      const wsHost = await resolveActiveWorkspaceHost({ preloadedHosts: hostEntries });
      const isLatest = () => hostFetchSeq.get(targetHost) === fetchSeq;
      const liveWsRepo = wsHost.hostId === targetHost ? wsHost.repoRoot : null;
      if (liveWsRepo) activeWorkspaceByHost.set(targetHost, liveWsRepo);
      else if (parsed.kind === "paired" && !activeWorkspaceByHost.has(targetHost) && req.repoRoot) {
        activeWorkspaceByHost.set(targetHost, req.repoRoot);
      }
      const activeWorkspaceRepo =
        liveWsRepo ?? activeWorkspaceByHost.get(targetHost) ?? req.repoRoot ?? selectedRepoByHost.get(targetHost) ?? null;
      const repoRoot = req.repoRoot ?? activeWorkspaceRepo ?? selectedRepoByHost.get(targetHost) ?? null;

      if (parsed.kind === "local") {
        const rawLocal = await buildV1PanelSnapshot(orca, {
          repoRoot,
          activeWorkspaceRepo,
          hosts,
          ...(deps.v1DbPath ? { v1DbPath: deps.v1DbPath } : {}),
        });
        const snap = decorateSnapshot(
          {
            ...rawLocal,
            policy: loadLocalScopedPolicy(rawLocal.repoRoot ? "repo" : "global", rawLocal.repoRoot),
            globalPolicy: loadLocalScopedPolicy("global", null),
          },
          isLatest(),
        );
        const polErr = snap.policy.error ? ` policyErr=${snap.policy.error}` : "";
        logDiag({
          level: snap.policy.error ? "warn" : "info",
          event: "v1.snapshot",
          hostId: targetHost,
          durationMs: nowFn() - startedAt,
          detail: `reviewers=${snap.reviewers.length} oracles=${snap.oracles.length} repo=${snap.repoRoot ?? "none"}${polErr}`,
        });
        return snap;
      }

      const rawSnap = await buildPairedEnvSnapshot(parsed.envName, {
        hostId: targetHost,
        hosts,
        repoRoot,
        activeWorkspaceRepo,
        knownCliVersion: knownCliVersionFor(targetHost),
        ops: effectiveRemoteOps,
      });
      const latestNow = isLatest();
      const hostEntry = rawSnap.hosts.find((h) => h.hostId === targetHost);
      const failed = Boolean(rawSnap.dataStale || (hostEntry?.stale && rawSnap.hostError));
      let snap: V1PanelSnapshot;
      if (failed) {
        const msg = rawSnap.hostError ?? `无法连接主机 ${parsed.envName}`;
        if (latestNow) {
          const fails = (hostBackoff.get(targetHost)?.consecutiveFailures ?? 0) + 1;
          hostBackoff.set(targetHost, {
            consecutiveFailures: fails,
            nextRetryAtMs: nowFn() + Math.min(MAX_FAILURE_BACKOFF_MS, FAILURE_COOLDOWN_MS * 2 ** (fails - 1)),
            lastError: msg,
            reachableLegacyCli: Boolean(rawSnap.cliUpdateAvailable && hostEntry?.reachable && !hostEntry.stale),
          });
        }
        snap = decorateSnapshot(retainLastGoodOnFailure(targetHost, repoRoot, rawSnap, msg), latestNow);
      } else {
        if (latestNow) hostBackoff.delete(targetHost);
        snap = decorateSnapshot(rawSnap, latestNow);
      }
      logDiag({
        level: snap.hostError || snap.cliMissing ? "warn" : "info",
        event: "v1.snapshot",
        hostId: targetHost,
        durationMs: nowFn() - startedAt,
        detail: snap.hostError
          ? snap.hostError
          : `pipelines=${snap.pipelines?.length ?? 0} reviewers=${snap.reviewers.length} oracles=${snap.oracles.length} cli=${snap.cliVersion ?? "missing"}`,
      });
      return snap;
    };

    const buildSnapshotForHost = async (req: {
      readonly hostId?: string;
      readonly repoRoot?: string | null;
      readonly force?: boolean;
      readonly maxAgeMs?: number;
    }): Promise<V1PanelSnapshot> => {
      const targetHost = resolveTargetHost(req.hostId);
      if (req.hostId !== undefined) activeHostExplicitlySet = true;
      if (targetHost !== activeHostId) {
        activeHostId = targetHost;
        void orca.storage.set(ACTIVE_HOST_KEY, targetHost).catch(() => {});
      }
      if (req.repoRoot) selectedRepoByHost.set(targetHost, req.repoRoot);
      if (!cacheHydrated) await ensureCacheHydrated();
      const parsed = parseHostKey(targetHost);
      const effectiveRepo = req.repoRoot ?? selectedRepoByHost.get(targetHost) ?? null;
      const dedupeKey = `${targetHost}\0${effectiveRepo ?? ""}`;

      if (!req.force && typeof req.maxAgeMs === "number" && req.maxAgeMs > 0) {
        const exactCached = effectiveRepo
          ? lastGoodByHostRepo.get(dedupeKey)
          : lastGoodSnapshotByHost.get(targetHost);
        const exactOkAt = effectiveRepo
          ? lastLiveSuccessAtMsByHostRepo.get(dedupeKey)
          : lastLiveSuccessAtMsByHost.get(targetHost);
        if (
          exactCached &&
          !exactCached.dataStale &&
          !exactCached.cliMissing &&
          !exactCached.hostError &&
          exactOkAt !== undefined &&
          nowFn() - exactOkAt >= 0 &&
          nowFn() - exactOkAt < req.maxAgeMs
        ) {
          return exactCached;
        }
        if (effectiveRepo) {
          const hostCached = lastGoodSnapshotByHost.get(targetHost);
          const hostOkAt = lastLiveSuccessAtMsByHost.get(targetHost);
          if (
            hostCached &&
            !hostCached.dataStale &&
            !hostCached.cliMissing &&
            !hostCached.hostError &&
            hostOkAt !== undefined &&
            nowFn() - hostOkAt >= 0 &&
            nowFn() - hostOkAt < req.maxAgeMs
          ) {
            const overlaid = applyCachedRepoOverlay(targetHost, hostCached, effectiveRepo, {
              maxPolicyAgeMs: req.maxAgeMs,
            });
            if (overlaid.exact) return overlaid.snapshot;
            const resolved = await resolveOverlayPolicyForRepo(targetHost, parsed, hostCached, effectiveRepo);
            if (resolved) return resolved;
          }
        }
      }

      if (parsed.kind === "paired" && !req.force) {
        const bo = hostBackoff.get(targetHost);
        const prevGood = lastGoodSnapshotByHost.get(targetHost);
        const latestSnap = lastSnapshotByHost.get(targetHost);
        const cached = prevGood ?? latestSnap;
        if (bo && nowFn() < bo.nextRetryAtMs && cached) {
          const repoMatch = matchCachedRepoSnap(targetHost, cached, effectiveRepo);
          const liveLegacy = Boolean(bo.reachableLegacyCli && latestSnap?.cliUpdateAvailable);
          const crossRepo = Boolean(effectiveRepo && cached.repoRoot !== effectiveRepo);
          const { prompts: cachedPrompts, ...cachedRest } = cached;
          const resolvedCliVersion = liveLegacy && latestSnap?.cliVersion ? latestSnap.cliVersion : cached.cliVersion;
          return decorateSnapshot(
            {
              ...cachedRest,
              ...(!crossRepo && cachedPrompts !== undefined ? { prompts: cachedPrompts } : {}),
              pluginVersion: PLUGIN_VERSION,
              repoRoot: effectiveRepo ?? cached.repoRoot,
              policy: repoMatch ? repoMatch.policy : emptyPolicySummary("error", "", bo.lastError),
              cliVersion: resolvedCliVersion,
              cliUpdateAvailable: isCliOutdated(resolvedCliVersion, cached.cliMissing),
              hosts: cached.hosts.map((h) =>
                h.hostId === targetHost
                  ? { ...h, reachable: liveLegacy, stale: !liveLegacy, errorMessage: bo.lastError }
                  : h,
              ),
              hostError: bo.lastError,
              dataStale: true,
              lastSuccessAt: prevGood ? (prevGood.lastSuccessAt ?? prevGood.refreshedAt) : (cached.lastSuccessAt ?? null),
            },
            false,
          );
        }
      }

      if (parsed.kind === "paired" && req.force) invalidatePairedEnvRepos(parsed.envName);
      if (parsed.kind === "paired") {
        if (!req.force) {
          const existingHostTask = inFlightSnapshot.get(targetHost);
          if (existingHostTask) {
            const baseSnap = await existingHostTask;
            const overlaid = applyCachedRepoOverlay(targetHost, baseSnap, effectiveRepo);
            if (overlaid.exact) return overlaid.snapshot;
            if (effectiveRepo) {
              const resolved = await resolveOverlayPolicyForRepo(targetHost, parsed, baseSnap, effectiveRepo);
              if (resolved) return resolved;
              return dedupeInFlight(inFlightSnapshot, dedupeKey, false, () => {
                const fetchSeq = (hostFetchSeq.get(targetHost) ?? 0) + 1;
                hostFetchSeq.set(targetHost, fetchSeq);
                return fetchSnapshotForHost(targetHost, parsed, req, fetchSeq);
              });
            }
            return overlaid.snapshot;
          }
        }
        return dedupeInFlight(inFlightSnapshot, targetHost, Boolean(req.force), () => {
          const fetchSeq = (hostFetchSeq.get(targetHost) ?? 0) + 1;
          hostFetchSeq.set(targetHost, fetchSeq);
          return fetchSnapshotForHost(targetHost, parsed, req, fetchSeq);
        });
      }
      return dedupeInFlight(inFlightSnapshot, dedupeKey, Boolean(req.force), () => {
        const fetchSeq = (hostFetchSeq.get(targetHost) ?? 0) + 1;
        hostFetchSeq.set(targetHost, fetchSeq);
        return fetchSnapshotForHost(targetHost, parsed, req, fetchSeq);
      });
    };

    const refreshAndPost = async (hostId: string, repoRoot?: string | null): Promise<V1PanelSnapshot> => {
      const snapshot = await buildSnapshotForHost({
        hostId,
        ...(repoRoot !== undefined ? { repoRoot } : {}),
        force: true,
      });
      orca.panels.post("v1.snapshot.updated", snapshot);
      return snapshot;
    };

    const pushSnapshotUpdate = async (): Promise<void> => {
      if (activeHostId !== "local") return;
      try {
        const snap = await buildSnapshotForHost({ hostId: "local" });
        if (activeHostId !== "local") return;
        orca.panels.post("v1.snapshot.updated", snap);
      } catch {
      }
    };

    void refreshWorkspaceIndex();
    void ensureCacheHydrated().then(async () => {
      void cleanupLegacyStorageKeys();
      const discovered = await discoverHostsFn({ force: false }).catch(() => ({
        hosts: [] as readonly OrcaCliHostEntry[],
      }));
      indexDiscoveredHostIds(discovered.hosts);
      await warmUnindexedPairedHosts(discovered.hosts);
    });
    if (repairLocalCliShimFn) {
      void Promise.resolve()
        .then(() => {
          const res = repairLocalCliShimFn();
          if (res.repaired) {
            logDiag({
              level: "info",
              event: "localCli.repair",
              hostId: "local",
              detail: `repaired stale managed shim at ${res.installedPath ?? "default"}`,
            });
          } else if (res.reason === "error" && res.error) {
            logDiag({
              level: "warn",
              event: "localCli.repair",
              hostId: "local",
              detail: res.error,
            });
          }
        })
        .catch((err) => {
          logDiag({
            level: "warn",
            event: "localCli.repair",
            hostId: "local",
            detail: errText(err),
          });
        });
    }
    void orca.storage
      .get(ACTIVE_HOST_KEY)
      .then((saved) => {
        if (!activeHostExplicitlySet && typeof saved === "string" && saved.trim()) activeHostId = toHostKey(saved);
      })
      .catch(() => {});

    orca.hooks.on("agent.tool.before", (event: OrcaToolBeforeEvent) => {
      const res = evaluateToolBeforeHook(event, {
        ...(deps.v1DbPath ? { v1DbPath: deps.v1DbPath } : {}),
        resolveWorkspacePath: (wsId) => workspacePathById.get(wsId),
        onNotify: (title, body) => {
          void orca.host.call("notifications.show", { title, body }).catch(() => {});
        },
      });
      if (res?.deny) {
        logDiag({
          level: "warn",
          event: "agent.tool.before",
          hostId: "local",
          detail: `denied ${event.tool ?? event.toolName ?? "tool"}: ${res.deny}`,
        });
      }
      return res;
    });

    const on = orca.panels.handle.bind(orca.panels);

    on<Record<string, never>, V1WorkspaceHostResponse>("v1.workspaceHost", () => resolveActiveWorkspaceHost());

    on<{ readonly hostId?: string; readonly repoRoot?: string | null }, { readonly ok: boolean; readonly hostId: string }>(
      "v1.activeHost.set",
      async (req) => {
        const targetHost = resolveTargetHost(req?.hostId);
        if (req?.hostId !== undefined) activeHostExplicitlySet = true;
        if (targetHost !== activeHostId) {
          activeHostId = targetHost;
          void orca.storage.set(ACTIVE_HOST_KEY, targetHost).catch(() => {});
        }
        if (req?.repoRoot) selectedRepoByHost.set(targetHost, req.repoRoot);
        return { ok: true, hostId: targetHost };
      },
    );

    on<
      {
        readonly hostId?: string;
        readonly repoRoot?: string | null;
        readonly force?: boolean;
        readonly cachedOnly?: boolean;
        readonly maxAgeMs?: number;
      },
      V1PanelSnapshot | null
    >("v1.snapshot", async (req) => {
      if (req?.cachedOnly) {
        await ensureCacheHydrated();
        const targetHost = resolveTargetHost(req.hostId);
        if (req.repoRoot) {
          const exact = lastGoodByHostRepo.get(`${targetHost}\0${req.repoRoot}`);
          if (exact) return exact;
          const hostBase = lastGoodSnapshotByHost.get(targetHost) ?? lastSnapshotByHost.get(targetHost);
          if (!hostBase) return null;
          return applyCachedRepoOverlay(targetHost, hostBase, req.repoRoot).snapshot;
        }
        return lastGoodSnapshotByHost.get(targetHost) ?? lastSnapshotByHost.get(targetHost) ?? null;
      }
      return buildSnapshotForHost(req ?? {});
    });

    on<{ readonly hostId?: string }, V1PingResult>("v1.ping", async (req) => {
      const targetHost = resolveTargetHost(req?.hostId);
      const parsed = parseHostKey(targetHost);
      const prevSnap = lastSnapshotByHost.get(targetHost);
      if (parsed.kind === "local") {
        return {
          ok: true,
          durationMs: 0,
          cliVersion: prevSnap?.cliVersion ?? null,
          connectionStats: buildConnectionStats("local", prevSnap?.hosts ?? []),
        };
      }
      await ensurePairedHostIdentity(parsed);
      const startedAt = nowFn();
      const beforeSeq = execDiagSeqByHost.get(targetHost) ?? 0;
      const res = await defaultRunRemote(effectiveRemoteOps)(parsed.envName, ["version"]).catch((err) => ({
        ok: false as const,
        output: null,
        error: errText(err),
      }));
      const durationMs = Math.max(0, Math.round(nowFn() - startedAt));
      const rawVer = res.ok && res.output?.data ? res.output.data["version"] : null;
      const cliVersion = typeof rawVer === "string" ? normalizeVersion(rawVer) : null;
      if ((execDiagSeqByHost.get(targetHost) ?? 0) === beforeSeq) {
        timingTracker.record(targetHost, {
          durationMs,
          spawns: null,
          ok: res.ok,
          atMs: nowFn(),
          ...(res.error ? { error: res.error } : {}),
        });
      }
      logDiag({
        level: res.ok ? "info" : "warn",
        event: "v1.ping",
        hostId: targetHost,
        durationMs,
        detail: res.ok ? `version=${cliVersion ?? "ok"}` : (res.error ?? "ping failed"),
      });
      if (res.ok) hostBackoff.delete(targetHost);
      const latestSnap = lastSnapshotByHost.get(targetHost);
      const connectionStats = buildConnectionStats(targetHost, latestSnap?.hosts ?? prevSnap?.hosts ?? []);
      if (latestSnap) lastSnapshotByHost.set(targetHost, { ...latestSnap, connectionStats });
      const lastGood = lastGoodSnapshotByHost.get(targetHost);
      if (lastGood) lastGoodSnapshotByHost.set(targetHost, { ...lastGood, connectionStats });
      return { ok: res.ok, durationMs, cliVersion, ...(res.error ? { error: res.error } : {}), connectionStats };
    });

    on<{ readonly hostId?: string; readonly force?: boolean; readonly cachedOnly?: boolean }, V1ModelsListResponse>(
      "v1.models.list",
      async (req) => {
        await ensureCacheHydrated();
        const targetHost = resolveTargetHost(req?.hostId);
        const force = Boolean(req?.force);
        const cached = modelCacheByHost.get(targetHost);
        if (req?.cachedOnly) {
          return cached ? formatModelsRes(targetHost, cached, true) : { ok: true, hostId: targetHost, models: [], cached: false };
        }
        if (!force && cached && cached.ttlMs > 0 && nowFn() - cached.atMs < cached.ttlMs) {
          return formatModelsRes(targetHost, cached, true);
        }
        return dedupeInFlight(inFlightModels, targetHost, force, async () => {
          const parsed = parseHostKey(targetHost);
          await ensurePairedHostIdentity(parsed);
          const startedAt = nowFn();
          const res = await listModelsFn(parsed.kind === "paired" ? parsed.envName : null);
          storeModelCache(targetHost, res);
          logDiag({
            level: res.warnings?.length ? "warn" : "info",
            event: "v1.models.list",
            hostId: targetHost,
            durationMs: nowFn() - startedAt,
            detail: `models=${res.models.length}${res.error ? ` warnings=${res.error}` : ""}`,
          });
          return formatModelsRes(targetHost, res);
        });
      },
    );

    const legacyRemoteCliVersion = (targetHost: string, parsed: ReturnType<typeof parseHostKey>): string | null => {
      if (parsed.kind !== "paired") return null;
      const ver = knownCliVersionFor(targetHost);
      return ver && compareSemver(ver, LAYERED_POLICY_MIN_CLI_VERSION) < 0 ? ver : null;
    };
    const legacyLayeredErr = (envName: string, ver: string) =>
      `远端 ${envName} CLI（v${ver}）不支持分层策略，请在「系统」页升级 CLI 至 ${LAYERED_POLICY_MIN_CLI_VERSION}+。`;

    const loadScopedPolicyForHost = async (
      targetHost: string,
      parsed: ReturnType<typeof parseHostKey>,
      scope: PolicyScope,
      repoRoot: string | null,
    ) => {
      if (parsed.kind === "local") return { ok: true, policy: loadLocalScopedPolicy(scope, repoRoot) };
      await ensurePairedHostIdentity(parsed);
      const legacyVer = legacyRemoteCliVersion(targetHost, parsed);
      if (scope === "global" && legacyVer) {
        const err = legacyLayeredErr(parsed.envName, legacyVer);
        return { ok: false, policy: emptyPolicySummary("error", "", err), error: err };
      }
      return loadRemoteScopedPolicy(parsed.envName, scope, repoRoot, effectiveRemoteOps);
    };

    type ConfigCtxReq = { readonly hostId?: string; readonly scope?: PolicyScope; readonly repoRoot?: string | null };
    type ResolvedConfigCtx = {
      readonly targetHost: string;
      readonly parsed: ReturnType<typeof parseHostKey>;
      readonly scope: PolicyScope;
      readonly repoRoot: string | null;
    };

    const resolveCurrentRepoRoot = async (): Promise<string | null> => {
      const wsHost = await resolveActiveWorkspaceHost({ skipUnresolvedRefresh: true });
      return wsHost.hostId === "local" ? wsHost.repoRoot : null;
    };

    const resolveConfigContext = async (req?: ConfigCtxReq): Promise<ResolvedConfigCtx> => {
      const targetHost = resolveTargetHost(req?.hostId);
      const parsed = parseHostKey(targetHost);
      await ensurePairedHostIdentity(parsed);
      const scope: PolicyScope = req?.scope === "global" ? "global" : "repo";
      const repoRoot =
        scope === "global"
          ? null
          : (req?.repoRoot ??
            selectedRepoByHost.get(targetHost) ??
            (parsed.kind === "local" ? await resolveCurrentRepoRoot() : null));
      return { targetHost, parsed, scope, repoRoot };
    };

    const configLaneKey = (targetHost: string, scope: PolicyScope, repoRoot: string | null): string =>
      `${targetHost}\0${scope}\0${scope === "repo" ? (repoRoot ?? "") : ""}`;

    const getConfigWriteLane = (key: string): ConfigWriteLane => {
      let lane = configWriteLanes.get(key);
      if (!lane) {
        lane = { inFlight: false, latestKnownHash: null, pendingSaves: [] };
        configWriteLanes.set(key, lane);
      }
      return lane;
    };

    const waitConfigLaneIdle = async (key: string): Promise<void> => {
      while (true) {
        const lane = configWriteLanes.get(key);
        if (!lane?.inFlight || !lane.idlePromise) return;
        await lane.idlePromise;
      }
    };

    const invalidateHostRepoPolicyCaches = (hostId: string, exceptRepoRoot?: string | null): void => {
      const prefix = `${hostId}\0`;
      const globalKey = `${prefix}${GLOBAL_SCOPE_CACHE_KEY}`;
      for (const k of Array.from(lastGoodByHostRepo.keys())) {
        if (!k.startsWith(prefix)) continue;
        if (exceptRepoRoot && k === `${prefix}${exceptRepoRoot}`) continue;
        lastGoodByHostRepo.delete(k);
        lastLiveSuccessAtMsByHostRepo.delete(k);
      }
      let deletedScoped = false;
      for (const k of Array.from(lastScopedPolicyByHostRepo.keys())) {
        if (!k.startsWith(prefix) || k === globalKey) continue;
        if (exceptRepoRoot && k === `${prefix}${exceptRepoRoot}`) continue;
        lastScopedPolicyByHostRepo.delete(k);
        deletedScoped = true;
      }
      if (deletedScoped) persistScopedPolicyCache();
    };

    const mergeGlobalIntoRepoPolicy = (
      repoPol: PolicySummaryView,
      globalPol: PolicySummaryView,
    ): PolicySummaryView | null => {
      const prevSources = repoPol.fieldSources;
      if (!prevSources) return null;
      const isRepoOwned = (k: string): boolean => prevSources[k] === "repo";
      const revCfOwned = isRepoOwned("cross_family.reviewer") || isRepoOwned("review.reviewer_family");
      const revCf = revCfOwned
        ? (repoPol.crossFamily?.reviewer ?? repoPol.reviewerFamily)
        : (globalPol.crossFamily?.reviewer ?? globalPol.reviewerFamily);
      const oraCf = isRepoOwned("cross_family.oracle")
        ? (repoPol.crossFamily?.oracle ?? "prefer_cross")
        : (globalPol.crossFamily?.oracle ?? "prefer_cross");
      const nextGlobalHasLayer = Boolean(globalPol.hashes?.global);
      const inheritedSource = (k: string): PolicyFieldSource =>
        globalPol.fieldSources?.[k] ?? (nextGlobalHasLayer ? "global" : "default");
      const mergedSources: Record<string, PolicyFieldSource> = { ...(globalPol.fieldSources ?? {}) };
      for (const [k, src] of Object.entries(prevSources)) {
        mergedSources[k] = src === "repo" ? "repo" : inheritedSource(k);
      }
      return {
        ...repoPol,
        layers: {
          global: globalPol.layers?.global ?? null,
          repo: repoPol.layers?.repo ?? repoPol.path,
        },
        fieldSources: mergedSources,
        hashes: {
          global: globalPol.hashes?.global ?? null,
          repo: repoPol.hashes?.repo ?? null,
        },
        crossFamily: { reviewer: revCf, oracle: oraCf },
        enforce: isRepoOwned("enforce") ? repoPol.enforce : globalPol.enforce,
        reviewerFamily: revCf,
        review: {
          reviewer_family: revCf,
          arbitrate_after: isRepoOwned("review.arbitrate_after")
            ? repoPol.review.arbitrate_after
            : globalPol.review.arbitrate_after,
          max_rounds: isRepoOwned("review.max_rounds")
            ? repoPol.review.max_rounds
            : globalPol.review.max_rounds,
          rotate_after_rounds: isRepoOwned("review.rotate_after_rounds")
            ? repoPol.review.rotate_after_rounds
            : globalPol.review.rotate_after_rounds,
          rotate_after_tokens: isRepoOwned("review.rotate_after_tokens")
            ? repoPol.review.rotate_after_tokens
            : globalPol.review.rotate_after_tokens,
          timeout_minutes: isRepoOwned("review.timeout_minutes")
            ? repoPol.review.timeout_minutes
            : globalPol.review.timeout_minutes,
        },
        oracleCandidates: isRepoOwned("roles.oracle") ? repoPol.oracleCandidates : globalPol.oracleCandidates,
        reviewerCandidates: isRepoOwned("roles.reviewer") ? repoPol.reviewerCandidates : globalPol.reviewerCandidates,
        rules: isRepoOwned("rules") ? repoPol.rules : globalPol.rules,
      };
    };

    const buildRepoMutationSnapshot = (
      targetHost: string,
      baseSnap: V1PanelSnapshot,
      targetRepoRoot: string | null,
      nextRepoPolicy: PolicySummaryView,
      opts: { readonly invalidateGlobalPolicy: boolean; readonly nowIso: string },
    ): V1PanelSnapshot => {
      const { globalPolicy: prevGlobalPol, ...baseWithoutGlobal } = baseSnap;
      const promoteCrossRepo = Boolean(
        opts.invalidateGlobalPolicy && targetRepoRoot && baseSnap.repoRoot !== targetRepoRoot,
      );
      const nextSnap = decorateSnapshot(
        {
          ...baseWithoutGlobal,
          ...(promoteCrossRepo
            ? { repoRoot: targetRepoRoot, policy: nextRepoPolicy }
            : targetRepoRoot && baseSnap.repoRoot === targetRepoRoot
              ? { policy: nextRepoPolicy }
              : {}),
          ...(!opts.invalidateGlobalPolicy && prevGlobalPol ? { globalPolicy: prevGlobalPol } : {}),
          refreshedAt: opts.nowIso,
          lastSuccessAt: opts.nowIso,
          dataStale: false,
          hostError: null,
        },
        true,
      );
      if (targetRepoRoot && baseSnap.repoRoot !== targetRepoRoot && !promoteCrossRepo) {
        lastGoodByHostRepo.set(`${targetHost}\0${targetRepoRoot}`, {
          ...nextSnap,
          repoRoot: targetRepoRoot,
          policy: nextRepoPolicy,
        });
        lastLiveSuccessAtMsByHostRepo.set(`${targetHost}\0${targetRepoRoot}`, nowFn());
      }
      return nextSnap;
    };

    const buildInPlaceUpdatedPolicy = (
      ctx: { readonly targetHost: string; readonly scope: PolicyScope; readonly repoRoot: string | null },
      res: RemoteConfigMutationResult,
      mutation:
        | { readonly kind: "save"; readonly patch: PolicySavePatch }
        | { readonly kind: "unset"; readonly keys: readonly string[] }
        | { readonly kind: "promote"; readonly keys: readonly string[] },
      baseSnap: V1PanelSnapshot,
    ): { readonly policy: PolicySummaryView; readonly snapshot: V1PanelSnapshot } | null => {
      if (!res.policy) return null;
      const nowIso = new Date(nowFn()).toISOString();
      const nonEmptyHash = (v: string | null | undefined): string | null =>
        typeof v === "string" && v.trim() ? v : null;
      if (ctx.scope === "global") {
        const prevGlobal = baseSnap.globalPolicy ?? baseSnap.policy;
        const nextHash =
          res.hash !== undefined ? nonEmptyHash(res.hash) : nonEmptyHash(prevGlobal?.hashes?.global);
        const nextPath = res.path ?? prevGlobal?.layers?.global ?? prevGlobal?.path ?? "~/.config/owlgate/policy.yaml";
        const fieldSources: Record<string, PolicyFieldSource> = { ...(prevGlobal?.fieldSources ?? {}) };
        if (mutation.kind === "save") {
          for (const k of patchedPolicyKeys(mutation.patch)) fieldSources[k] = "global";
        } else if (mutation.kind === "unset") {
          for (const k of mutation.keys) fieldSources[k] = "default";
        }
        const parsedGlobal = parsePolicyObjectCompat(res.policy, nextHash ? "global" : "default", nextPath, {
          layers: { global: nextHash ? nextPath : null, repo: null },
          ...(Object.keys(fieldSources).length > 0 ? { fieldSources } : {}),
          hashes: { global: nextHash, repo: null },
        });
        if (!parsedGlobal) return null;
        let nextRepoPolicy: PolicySummaryView = parsedGlobal;
        if (baseSnap.policy.source === "repo") {
          const mergedRepo = mergeGlobalIntoRepoPolicy(baseSnap.policy, parsedGlobal);
          if (!mergedRepo) return null;
          nextRepoPolicy = mergedRepo;
        }
        const nextSnap = decorateSnapshot(
          {
            ...baseSnap,
            policy: nextRepoPolicy,
            globalPolicy: parsedGlobal,
            refreshedAt: nowIso,
            lastSuccessAt: nowIso,
            dataStale: false,
            hostError: null,
          },
          true,
        );
        invalidateHostRepoPolicyCaches(ctx.targetHost, baseSnap.repoRoot);
        storeScopedPolicyCache(ctx.targetHost, "global", null, parsedGlobal, false);
        if (baseSnap.repoRoot) {
          storeScopedPolicyCache(ctx.targetHost, "repo", baseSnap.repoRoot, nextRepoPolicy, false);
        }
        persistScopedPolicyCache();
        return { policy: parsedGlobal, snapshot: nextSnap };
      }

      const repoKey = ctx.repoRoot ? `${ctx.targetHost}\0${ctx.repoRoot}` : null;
      const prevRepoSnap =
        ctx.repoRoot && baseSnap.repoRoot === ctx.repoRoot
          ? baseSnap
          : repoKey
            ? lastGoodByHostRepo.get(repoKey)
            : undefined;
      const prevPol =
        prevRepoSnap?.policy ??
        (repoKey ? lastScopedPolicyByHostRepo.get(repoKey)?.policy : undefined) ??
        (!ctx.repoRoot ? baseSnap.policy : undefined);
      if (!prevPol) return null;
      const nextGlobalHash =
        res.globalHash !== undefined
          ? nonEmptyHash(res.globalHash)
          : nonEmptyHash(prevPol?.hashes?.global ?? baseSnap.globalPolicy?.hashes?.global);
      const nextRepoHash =
        res.repoHash !== undefined
          ? nonEmptyHash(res.repoHash)
          : res.hash !== undefined
            ? nonEmptyHash(res.hash)
            : nonEmptyHash(prevPol?.hashes?.repo);
      const nextGlobalPath = res.globalPath ?? prevPol?.layers?.global ?? baseSnap.globalPolicy?.layers?.global ?? null;
      const nextRepoPath =
        res.repoPath ??
        res.path ??
        prevPol?.layers?.repo ??
        (ctx.repoRoot ? `${ctx.repoRoot}/.owlgate/policy.yaml` : prevPol?.path ?? ".owlgate/policy.yaml");
      const fieldSources: Record<string, PolicyFieldSource> = { ...(prevPol?.fieldSources ?? {}) };
      if (mutation.kind === "save") {
        for (const k of patchedPolicyKeys(mutation.patch)) fieldSources[k] = "repo";
      } else if (mutation.kind === "unset") {
        for (const k of mutation.keys) {
          fieldSources[k] = baseSnap.globalPolicy?.fieldSources?.[k] ?? (nextGlobalPath ? "global" : "default");
        }
      } else if (mutation.kind === "promote") {
        for (const k of mutation.keys) fieldSources[k] = "global";
      }
      const source: "repo" | "global" | "default" = nextRepoHash ? "repo" : nextGlobalPath ? "global" : "default";
      const parsedRepo = parsePolicyObjectCompat(res.policy, source, source === "repo" ? nextRepoPath : (nextGlobalPath ?? nextRepoPath), {
        layers: { global: nextGlobalPath, repo: nextRepoHash ? nextRepoPath : null },
        ...(Object.keys(fieldSources).length > 0 ? { fieldSources } : {}),
        hashes: { global: nextGlobalHash, repo: nextRepoHash },
      });
      if (!parsedRepo) return null;
      recordRepoOverride(ctx.targetHost, ctx.repoRoot, parsedRepo);
      if (ctx.repoRoot) storeScopedPolicyCache(ctx.targetHost, "repo", ctx.repoRoot, parsedRepo, false);
      if (mutation.kind === "promote") {
        lastScopedPolicyByHostRepo.delete(`${ctx.targetHost}\0${GLOBAL_SCOPE_CACHE_KEY}`);
        invalidateHostRepoPolicyCaches(ctx.targetHost, ctx.repoRoot);
      }
      persistScopedPolicyCache();
      const nextSnap = buildRepoMutationSnapshot(ctx.targetHost, baseSnap, ctx.repoRoot, parsedRepo, {
        invalidateGlobalPolicy: mutation.kind === "promote",
        nowIso,
      });
      return { policy: parsedRepo, snapshot: nextSnap };
    };

    const finishConfigMutation = async (
      ctx: ResolvedConfigCtx,
      res: RemoteConfigMutationResult,
      okMsg: string,
      failMsg: string,
      mutation?:
        | { readonly kind: "save"; readonly patch: PolicySavePatch }
        | { readonly kind: "unset"; readonly keys: readonly string[] }
        | { readonly kind: "promote"; readonly keys: readonly string[] },
    ): Promise<V1ActionResult> => {
      if (!res.ok && !res.conflict) return { ok: false, error: res.error ?? failMsg };
      if (ctx.parsed.kind === "paired" && res.ok && mutation) {
        const baseSnap = lastSnapshotByHost.get(ctx.targetHost) ?? lastGoodSnapshotByHost.get(ctx.targetHost);
        if (baseSnap && !baseSnap.cliMissing) {
          const inPlace = buildInPlaceUpdatedPolicy(ctx, res, mutation, baseSnap);
          if (inPlace) {
            orca.panels.post("v1.snapshot.updated", inPlace.snapshot);
            return { ok: true, message: okMsg, policy: inPlace.policy, snapshot: inPlace.snapshot };
          }
          const reloadTargetRepo = res.policy ? (ctx.scope === "repo" ? ctx.repoRoot : baseSnap.repoRoot) : null;
          if (reloadTargetRepo) {
            const reloadedRepo = await loadScopedPolicyForHost(ctx.targetHost, ctx.parsed, "repo", reloadTargetRepo);
            if (reloadedRepo.ok && reloadedRepo.policy.source !== "error") {
              recordRepoOverride(ctx.targetHost, reloadTargetRepo, reloadedRepo.policy);
              storeScopedPolicyCache(ctx.targetHost, "repo", reloadTargetRepo, reloadedRepo.policy, false);
              const nowIso = new Date(nowFn()).toISOString();
              if (ctx.scope === "repo") {
                if (mutation.kind === "promote") {
                  lastScopedPolicyByHostRepo.delete(`${ctx.targetHost}\0${GLOBAL_SCOPE_CACHE_KEY}`);
                  invalidateHostRepoPolicyCaches(ctx.targetHost, ctx.repoRoot);
                }
                persistScopedPolicyCache();
                const nextSnap = buildRepoMutationSnapshot(
                  ctx.targetHost,
                  baseSnap,
                  reloadTargetRepo,
                  reloadedRepo.policy,
                  { invalidateGlobalPolicy: mutation.kind === "promote", nowIso },
                );
                orca.panels.post("v1.snapshot.updated", nextSnap);
                return { ok: true, message: okMsg, policy: reloadedRepo.policy, snapshot: nextSnap };
              }
              const reloadedGlobal = await loadScopedPolicyForHost(ctx.targetHost, ctx.parsed, "global", null);
              if (reloadedGlobal.ok && reloadedGlobal.policy.source !== "error") {
                const nextSnap = decorateSnapshot(
                  {
                    ...baseSnap,
                    policy: reloadedRepo.policy,
                    globalPolicy: reloadedGlobal.policy,
                    refreshedAt: nowIso,
                    lastSuccessAt: nowIso,
                    dataStale: false,
                    hostError: null,
                  },
                  true,
                );
                invalidateHostRepoPolicyCaches(ctx.targetHost, baseSnap.repoRoot);
                storeScopedPolicyCache(ctx.targetHost, "global", null, reloadedGlobal.policy, false);
                storeScopedPolicyCache(ctx.targetHost, "repo", reloadTargetRepo, reloadedRepo.policy, false);
                persistScopedPolicyCache();
                orca.panels.post("v1.snapshot.updated", nextSnap);
                return { ok: true, message: okMsg, policy: reloadedGlobal.policy, snapshot: nextSnap };
              }
            }
          }
        }
      }

      if (ctx.parsed.kind === "paired" && res.conflict && res.conflictKind !== "target_path") {
        const baseSnap = lastSnapshotByHost.get(ctx.targetHost) ?? lastGoodSnapshotByHost.get(ctx.targetHost);
        if (baseSnap && !baseSnap.cliMissing) {
          const reloaded = await loadScopedPolicyForHost(ctx.targetHost, ctx.parsed, ctx.scope, ctx.repoRoot);
          if (reloaded.ok && reloaded.policy.source !== "error") {
            const nextSnap = decorateSnapshot(
              ctx.scope === "global"
                ? { ...baseSnap, globalPolicy: reloaded.policy }
                : ctx.repoRoot && baseSnap.repoRoot === ctx.repoRoot
                  ? { ...baseSnap, policy: reloaded.policy }
                  : baseSnap,
              true,
            );
            return {
              ok: false,
              conflict: true,
              ...(res.conflictKind ? { conflictKind: res.conflictKind } : {}),
              error: res.error ?? "文件已被其他地方修改，已重新读取",
              policy: reloaded.policy,
              snapshot: nextSnap,
            };
          }
        }
      }

      const snapshot = await buildSnapshotForHost({ hostId: ctx.targetHost, force: true });
      const snapshotFresh = !snapshot.dataStale && !snapshot.cliMissing;
      let resolvedPolicy: PolicySummaryView | undefined;
      let effectiveSnapshot: V1PanelSnapshot = snapshot;
      if (snapshotFresh && ctx.scope === "global" && snapshot.globalPolicy) {
        resolvedPolicy = snapshot.globalPolicy;
      } else if (snapshotFresh && ctx.scope === "repo" && ctx.repoRoot && snapshot.repoRoot === ctx.repoRoot) {
        resolvedPolicy = snapshot.policy;
      } else {
        const reloaded = await loadScopedPolicyForHost(ctx.targetHost, ctx.parsed, ctx.scope, ctx.repoRoot);
        if (reloaded.ok && reloaded.policy.source !== "error") {
          resolvedPolicy = reloaded.policy;
          if (ctx.scope === "repo" && ctx.repoRoot) {
            recordRepoOverride(ctx.targetHost, ctx.repoRoot, reloaded.policy);
            const hasOv = policyHasRepoOverride(reloaded.policy);
            if (hasOv !== undefined) {
              effectiveSnapshot = {
                ...effectiveSnapshot,
                repos: effectiveSnapshot.repos.map((r) => (r.path === ctx.repoRoot ? { ...r, hasOverride: hasOv } : r)),
              };
            }
          }
          if (ctx.scope === "global") effectiveSnapshot = { ...effectiveSnapshot, globalPolicy: reloaded.policy };
          else if (!snapshotFresh && ctx.repoRoot && effectiveSnapshot.repoRoot === ctx.repoRoot) {
            effectiveSnapshot = { ...effectiveSnapshot, policy: reloaded.policy };
          }
        } else if (!snapshotFresh && snapshot.globalPolicy) {
          const { globalPolicy: _staleGlobal, ...rest } = snapshot;
          effectiveSnapshot = rest;
        }
      }
      if (!res.ok) {
        return {
          ok: false,
          conflict: true,
          ...(res.conflictKind ? { conflictKind: res.conflictKind } : {}),
          error: res.error ?? "文件已被其他地方修改，已重新读取",
          ...(resolvedPolicy ? { policy: resolvedPolicy } : {}),
          snapshot: effectiveSnapshot,
        };
      }
      if (ctx.scope === "global" || mutation?.kind === "promote") {
        invalidateHostRepoPolicyCaches(
          ctx.targetHost,
          ctx.scope === "repo" ? ctx.repoRoot : effectiveSnapshot.repoRoot,
        );
      }
      if (effectiveSnapshot.globalPolicy && effectiveSnapshot.globalPolicy.source !== "error") {
        storeScopedPolicyCache(ctx.targetHost, "global", null, effectiveSnapshot.globalPolicy, false);
      }
      if (resolvedPolicy && resolvedPolicy.source !== "error") {
        storeScopedPolicyCache(ctx.targetHost, ctx.scope, ctx.repoRoot, resolvedPolicy, false);
      }
      persistScopedPolicyCache();
      if (snapshotFresh || resolvedPolicy) orca.panels.post("v1.snapshot.updated", effectiveSnapshot);
      return { ok: true, message: okMsg, ...(resolvedPolicy ? { policy: resolvedPolicy } : {}), snapshot: effectiveSnapshot };
    };

    const executeConfigSaveOnce = async (
      ctx: ResolvedConfigCtx,
      reqScope: PolicyScope | undefined,
      patch: PolicySavePatch,
      expectHash: string | undefined,
      expectPath: string | undefined,
    ): Promise<{
      readonly result: V1ActionResult;
      readonly writtenHash: string | null;
      readonly writtenPath?: string;
      readonly conflict?: boolean;
    }> => {
      const legacyVer = legacyRemoteCliVersion(ctx.targetHost, ctx.parsed);
      const startedAt = nowFn();
      let saved: RemoteConfigMutationResult;
      let detailLabel = `saved ${ctx.scope} policy`;
      let appliedPatch = patch;
      if (ctx.parsed.kind === "paired" && legacyVer) {
        if (ctx.scope === "global") {
          return { result: { ok: false, error: legacyLayeredErr(ctx.parsed.envName, legacyVer) }, writtenHash: null };
        }
        if (compareSemver(legacyVer, ROLE_CROSS_FAMILY_MIN_CLI_VERSION) < 0) {
          const converted = toLegacyPolicyPatch(patch, ctx.parsed.envName, legacyVer);
          if (!converted.ok) return { result: { ok: false, error: converted.error }, writtenHash: null };
          appliedPatch = converted.patch;
        }
        saved = await saveRemotePolicyPatch(ctx.parsed.envName, ctx.repoRoot, appliedPatch, effectiveRemoteOps);
        detailLabel = "saved legacy repo policy";
      } else {
        const expectOpts = {
          ...(expectHash !== undefined ? { expectHash } : {}),
          ...(ctx.scope === "repo" && expectPath !== undefined ? { expectPath } : {}),
        };
        saved =
          ctx.parsed.kind === "local"
            ? saveLocalScopedPolicyPatch({ scope: ctx.scope, repoRoot: ctx.repoRoot, patch, ...expectOpts })
            : await saveRemotePolicyPatch(ctx.parsed.envName, ctx.repoRoot, patch, effectiveRemoteOps, {
                ...(reqScope ? { scope: ctx.scope } : {}),
                ...expectOpts,
              });
      }
      logDiag({
        level: saved.ok ? "info" : "error",
        event: "v1.config.save",
        hostId: ctx.targetHost,
        durationMs: nowFn() - startedAt,
        detail: saved.ok ? detailLabel : (saved.error ?? "failed"),
      });
      const okMsg =
        ctx.scope === "global"
          ? "全局默认策略已保存"
          : ctx.parsed.kind === "local"
            ? "策略配置已保存到 .owlgate/policy.yaml"
            : `${ctx.parsed.envName} 策略配置已保存`;
      const result = await finishConfigMutation(ctx, saved, okMsg, "保存策略失败", { kind: "save", patch: appliedPatch });
      const resolvedHash = saved.ok && typeof saved.hash === "string" && saved.hash.trim() ? saved.hash : null;
      const resolvedPath = saved.ok && ctx.scope === "repo" ? (saved.repoPath ?? saved.path ?? undefined) : undefined;
      return {
        result,
        writtenHash: resolvedHash,
        ...(resolvedPath !== undefined ? { writtenPath: resolvedPath } : {}),
        ...(saved.conflict ? { conflict: true } : {}),
      };
    };

    on<ConfigCtxReq & { readonly cachedOnly?: boolean; readonly maxAgeMs?: number }, V1ConfigShowResponse>(
      "v1.config.show",
      async (req) => {
        await ensureCacheHydrated();
        const ctx = await resolveConfigContext(req);
        const globalLaneKey = configLaneKey(ctx.targetHost, "global", null);
        const globalLaneInFlight = Boolean(configWriteLanes.get(globalLaneKey)?.inFlight);
        const cacheKey = scopedPolicyKey(ctx.targetHost, ctx.scope, ctx.repoRoot);
        let cachedEntry = cacheKey ? lastScopedPolicyByHostRepo.get(cacheKey) : undefined;
        if (!cachedEntry && ctx.scope === "global") {
          const goodSnap = lastGoodSnapshotByHost.get(ctx.targetHost);
          if (goodSnap?.globalPolicy && goodSnap.globalPolicy.source !== "error") {
            const parsedAt = Date.parse(goodSnap.lastSuccessAt ?? goodSnap.refreshedAt ?? "");
            cachedEntry = {
              policy: goodSnap.globalPolicy,
              fetchedAtMs: lastLiveSuccessAtMsByHost.get(ctx.targetHost) ?? (Number.isFinite(parsedAt) ? parsedAt : 0),
            };
          }
        }
        if (ctx.scope === "repo" && globalLaneInFlight) cachedEntry = undefined;
        if (req?.cachedOnly) {
          return cachedEntry
            ? { ok: true, scope: ctx.scope, policy: cachedEntry.policy, cached: true }
            : { ok: false, scope: ctx.scope, policy: emptyPolicySummary("default", ""), cached: false };
        }
        if (
          !globalLaneInFlight &&
          typeof req?.maxAgeMs === "number" &&
          req.maxAgeMs > 0 &&
          cachedEntry &&
          nowFn() - cachedEntry.fetchedAtMs >= 0 &&
          nowFn() - cachedEntry.fetchedAtMs < req.maxAgeMs
        ) {
          return { ok: true, scope: ctx.scope, policy: cachedEntry.policy, cached: true };
        }
        if (ctx.scope === "repo" && globalLaneInFlight) {
          await waitConfigLaneIdle(globalLaneKey);
        }
        const res = await loadScopedPolicyForHost(ctx.targetHost, ctx.parsed, ctx.scope, ctx.repoRoot);
        if (ctx.scope === "repo") recordRepoOverride(ctx.targetHost, ctx.repoRoot, res.policy);
        if (res.ok && res.policy.source !== "error") {
          storeScopedPolicyCache(ctx.targetHost, ctx.scope, ctx.repoRoot, res.policy);
        }
        const h = ctx.scope === "global" ? res.policy.hashes?.global : res.policy.hashes?.repo;
        if (res.ok && h) getConfigWriteLane(configLaneKey(ctx.targetHost, ctx.scope, ctx.repoRoot)).latestKnownHash = h;
        return {
          ok: res.ok && res.policy.source !== "error",
          scope: ctx.scope,
          policy: res.policy,
          ...(res.policy.error ? { error: res.policy.error } : {}),
        };
      },
    );

    on<
      ConfigCtxReq & { readonly expectHash?: string; readonly expectPath?: string; readonly patch: PolicySavePatch },
      V1ActionResult
    >("v1.config.save", async (req) => {
      const ctx = await resolveConfigContext(req);
      if (ctx.scope === "repo" && !ctx.repoRoot) return { ok: false, error: "请先选择一个仓库工作区再保存配置。" };
      if (!req?.patch || typeof req.patch !== "object") return { ok: false, error: "配置更新内容为空。" };
      const laneKey = configLaneKey(ctx.targetHost, ctx.scope, ctx.repoRoot);
      const lane = getConfigWriteLane(laneKey);
      const reqExpectPath =
        ctx.scope === "repo" && typeof req.expectPath === "string" && req.expectPath.trim()
          ? req.expectPath.trim()
          : undefined;

      const sameExpectPath = (a: string | undefined, b: string | undefined): boolean => {
        if (ctx.scope !== "repo") return true;
        if (a === b) return true;
        if (a === undefined || b === undefined) return false;
        return normalizeWorktreePath(a) === normalizeWorktreePath(b);
      };

      if (ctx.scope === "global") invalidateHostRepoPolicyCaches(ctx.targetHost);
      if (lane.inFlight) {
        return new Promise<V1ActionResult>((resolve) => {
          const tail = lane.pendingSaves[lane.pendingSaves.length - 1];
          if (
            tail &&
            tail.reqScope === req.scope &&
            tail.expectHash === req.expectHash &&
            sameExpectPath(tail.expectPath, reqExpectPath)
          ) {
            tail.patch = mergePolicySavePatch(tail.patch, req.patch);
            tail.resolveList.push(resolve);
          } else {
            lane.pendingSaves.push({
              patch: req.patch,
              reqScope: req.scope,
              expectHash: req.expectHash,
              expectPath: reqExpectPath,
              resolveList: [resolve],
            });
          }
        });
      }

      lane.inFlight = true;
      lane.inFlightBaseHash = req.expectHash;
      lane.idlePromise = new Promise<void>((resolve) => {
        lane.resolveIdle = resolve;
      });
      let firstResult: V1ActionResult;
      try {
        let activeChainHash: string | null = null;
        const chainBaseHashes = new Set<string>();
        const chainPaths = new Set<string>();
        let brokenChainResult: V1ActionResult | null = null;
        const brokenChainHashes = new Set<string>();
        let brokenChainPath: string | undefined = undefined;

        const addChainPath = (p: string | undefined): void => {
          if (ctx.scope !== "repo" || !p) return;
          const norm = normalizeWorktreePath(p);
          if (norm) chainPaths.add(norm);
        };
        const isPathCompatibleWithChain = (reqPath: string | undefined): boolean => {
          if (ctx.scope !== "repo" || reqPath === undefined) return true;
          const norm = normalizeWorktreePath(reqPath);
          return Boolean(norm && chainPaths.has(norm));
        };

        const first = await executeConfigSaveOnce(ctx, req.scope, req.patch, req.expectHash, reqExpectPath);
        firstResult = first.result;
        if (first.result.ok) {
          if (first.writtenHash) {
            lane.latestKnownHash = first.writtenHash;
            activeChainHash = first.writtenHash;
            if (req.expectHash !== undefined) chainBaseHashes.add(req.expectHash);
            chainBaseHashes.add(first.writtenHash);
            addChainPath(reqExpectPath);
            addChainPath(first.writtenPath);
          }
        } else if (first.conflict && req.expectHash !== undefined) {
          brokenChainResult = firstResult;
          brokenChainHashes.add(req.expectHash);
          brokenChainPath = reqExpectPath;
        }

        while (lane.pendingSaves.length > 0) {
          const pending = lane.pendingSaves.shift()!;
          if (
            brokenChainResult &&
            pending.expectHash !== undefined &&
            brokenChainHashes.has(pending.expectHash) &&
            sameExpectPath(pending.expectPath, brokenChainPath)
          ) {
            for (const r of pending.resolveList) r(brokenChainResult);
            continue;
          }

          const canChain = Boolean(
            activeChainHash &&
              pending.expectHash !== undefined &&
              (chainBaseHashes.has(pending.expectHash) || pending.expectHash === activeChainHash) &&
              isPathCompatibleWithChain(pending.expectPath),
          );
          const effectiveExpectHash = canChain ? activeChainHash! : pending.expectHash;
          lane.inFlightBaseHash = effectiveExpectHash;
          const next = await executeConfigSaveOnce(
            ctx,
            pending.reqScope,
            pending.patch,
            effectiveExpectHash,
            pending.expectPath,
          );
          if (next.result.ok) {
            if (next.writtenHash) {
              lane.latestKnownHash = next.writtenHash;
              if (canChain || activeChainHash === null) {
                activeChainHash = next.writtenHash;
                if (pending.expectHash !== undefined) chainBaseHashes.add(pending.expectHash);
                if (effectiveExpectHash !== undefined) chainBaseHashes.add(effectiveExpectHash);
                chainBaseHashes.add(next.writtenHash);
                addChainPath(pending.expectPath);
                addChainPath(next.writtenPath);
              } else {
                chainBaseHashes.clear();
                chainPaths.clear();
                activeChainHash = next.writtenHash;
                if (pending.expectHash !== undefined) chainBaseHashes.add(pending.expectHash);
                chainBaseHashes.add(next.writtenHash);
                addChainPath(pending.expectPath);
                addChainPath(next.writtenPath);
              }
            } else {
              activeChainHash = null;
              chainBaseHashes.clear();
              chainPaths.clear();
            }
            brokenChainResult = null;
            brokenChainHashes.clear();
            brokenChainPath = undefined;
          } else if (next.conflict && canChain) {
            brokenChainResult = next.result;
            brokenChainHashes.clear();
            for (const h of chainBaseHashes) brokenChainHashes.add(h);
            if (pending.expectHash !== undefined) brokenChainHashes.add(pending.expectHash);
            brokenChainPath = pending.expectPath;
            chainBaseHashes.clear();
            chainPaths.clear();
            activeChainHash = null;
          }
          for (const r of pending.resolveList) r(next.result);
        }
      } finally {
        const done = lane.resolveIdle;
        lane.inFlight = false;
        lane.inFlightBaseHash = undefined;
        lane.idlePromise = undefined;
        lane.resolveIdle = undefined;
        done?.();
      }
      return firstResult;
    });

    const runLayeredKeyMutation = async (
      req: (ConfigCtxReq & { readonly keys?: readonly string[] }) | undefined,
      emptyKeysErr: string,
      okMsg: string,
      failMsg: string,
      kind: "unset" | "promote",
      exec: (ctx: ResolvedConfigCtx, keys: readonly string[]) => Promise<RemoteConfigMutationResult>,
    ): Promise<V1ActionResult> => {
      const ctx = await resolveConfigContext(req);
      if (ctx.scope === "repo" && !ctx.repoRoot) return { ok: false, error: "请先选择一个仓库工作区。" };
      if (!Array.isArray(req?.keys) || req.keys.length === 0) return { ok: false, error: emptyKeysErr };
      const legacyVer = legacyRemoteCliVersion(ctx.targetHost, ctx.parsed);
      if (ctx.parsed.kind === "paired" && legacyVer) return { ok: false, error: legacyLayeredErr(ctx.parsed.envName, legacyVer) };
      const laneKey = configLaneKey(ctx.targetHost, ctx.scope, ctx.repoRoot);
      const globalLaneKey = configLaneKey(ctx.targetHost, "global", null);
      if (kind === "promote") {
        invalidateHostRepoPolicyCaches(ctx.targetHost, ctx.repoRoot);
        await Promise.all([waitConfigLaneIdle(laneKey), waitConfigLaneIdle(globalLaneKey)]);
      } else {
        await waitConfigLaneIdle(laneKey);
      }
      const res = await exec(ctx, req.keys);
      const result = await finishConfigMutation(ctx, res, okMsg, failMsg, { kind, keys: req.keys });
      if (res.ok) {
        if (kind === "promote") {
          const nextRepoHash = res.repoHash !== undefined ? (res.repoHash || null) : (result.policy?.hashes?.repo ?? null);
          const nextGlobalHash = res.globalHash !== undefined ? (res.globalHash || null) : (result.policy?.hashes?.global ?? null);
          getConfigWriteLane(laneKey).latestKnownHash = nextRepoHash;
          getConfigWriteLane(globalLaneKey).latestKnownHash = nextGlobalHash;
        } else {
          const nextHash =
            res.hash ??
            (ctx.scope === "global" ? result.policy?.hashes?.global : result.policy?.hashes?.repo) ??
            null;
          getConfigWriteLane(laneKey).latestKnownHash = nextHash;
        }
      }
      return result;
    };

    on<
      ConfigCtxReq & { readonly keys: readonly string[]; readonly expectHash?: string; readonly expectPath?: string },
      V1ActionResult
    >("v1.config.unset", (req) =>
      runLayeredKeyMutation(req, "未指定要恢复继承的字段。", "已恢复继承全局设置", "恢复继承失败", "unset", async (ctx, keys) =>
        ctx.parsed.kind === "local"
          ? unsetLocalPolicyKeys({
              scope: ctx.scope,
              repoRoot: ctx.repoRoot,
              keys,
              ...(req.expectHash !== undefined ? { expectHash: req.expectHash } : {}),
              ...(ctx.scope === "repo" && req.expectPath !== undefined ? { expectPath: req.expectPath } : {}),
            })
          : unsetRemotePolicyKeys(
              ctx.parsed.envName,
              ctx.scope,
              ctx.repoRoot,
              keys,
              req.expectHash,
              effectiveRemoteOps,
              ctx.scope === "repo" ? req.expectPath : undefined,
            ),
      ),
    );

    on<
      {
        readonly hostId?: string;
        readonly repoRoot?: string | null;
        readonly keys: readonly string[];
        readonly expectRepoHash?: string;
        readonly expectGlobalHash?: string;
        readonly expectRepoPath?: string;
      },
      V1ActionResult
    >("v1.config.promote", (req) =>
      runLayeredKeyMutation(
        { ...req, scope: "repo" },
        "未指定要设为全局默认的字段。",
        "已设为全局默认并清理仓库覆盖",
        "设为全局默认失败",
        "promote",
        async (ctx, keys) =>
          ctx.parsed.kind === "local"
            ? promoteLocalPolicyKeys({
                repoRoot: ctx.repoRoot!,
                keys,
                ...(req.expectRepoHash !== undefined ? { expectRepoHash: req.expectRepoHash } : {}),
                ...(req.expectGlobalHash !== undefined ? { expectGlobalHash: req.expectGlobalHash } : {}),
                ...(req.expectRepoPath !== undefined ? { expectRepoPath: req.expectRepoPath } : {}),
              })
            : promoteRemotePolicyKeys(
                ctx.parsed.envName,
                ctx.repoRoot!,
                keys,
                {
                  ...(req.expectRepoHash !== undefined ? { repo: req.expectRepoHash } : {}),
                  ...(req.expectGlobalHash !== undefined ? { global: req.expectGlobalHash } : {}),
                  ...(req.expectRepoPath !== undefined ? { repoPath: req.expectRepoPath } : {}),
                },
                effectiveRemoteOps,
              ),
      ),
    );

    const syncHostSwitchInRepoCaches = (
      targetHost: string,
      patch: { readonly presence?: "online" | "resting"; readonly paused?: boolean },
      atIso: string,
    ): void => {
      const prefix = `${targetHost}\0`;
      for (const [k, snap] of lastGoodByHostRepo.entries()) {
        if (!k.startsWith(prefix)) continue;
        lastGoodByHostRepo.set(k, {
          ...snap,
          ...(patch.presence !== undefined ? { presence: patch.presence } : {}),
          ...(patch.paused !== undefined ? { paused: patch.paused } : {}),
          refreshedAt: atIso,
          lastSuccessAt: atIso,
        });
      }
    };

    const applyInPlaceSwitchSnapshot = (
      targetHost: string,
      patch: { readonly presence?: "online" | "resting"; readonly paused?: boolean },
    ): V1PanelSnapshot | null => {
      const baseSnap = lastSnapshotByHost.get(targetHost) ?? lastGoodSnapshotByHost.get(targetHost);
      if (!baseSnap || baseSnap.cliMissing) return null;
      const nowIso = new Date(nowFn()).toISOString();
      const updated = decorateSnapshot(
        {
          ...baseSnap,
          ...(patch.presence !== undefined ? { presence: patch.presence } : {}),
          ...(patch.paused !== undefined ? { paused: patch.paused } : {}),
          refreshedAt: nowIso,
          lastSuccessAt: nowIso,
          dataStale: false,
          hostError: null,
        },
        true,
      );
      syncHostSwitchInRepoCaches(targetHost, patch, nowIso);
      orca.panels.post("v1.snapshot.updated", updated);
      return updated;
    };

    const handleSettingToggle = async <T extends "online" | "resting" | boolean>(
      req: { readonly hostId?: string; readonly repoRoot?: string | null } | undefined,
      value: T,
      lanes: Map<string, SwitchWriteLane<T>>,
      settingKey: "presence" | "paused",
      toLocalValue: (v: T) => string,
      toPatch: (v: T) => { readonly presence?: "online" | "resting"; readonly paused?: boolean },
      runRemoteToggle: (envName: string, v: T) => Promise<{ readonly ok: boolean; readonly error?: string }>,
      failMsg: string,
      okMsg: (v: T) => string,
    ): Promise<V1ActionResult> => {
      const targetHost = resolveTargetHost(req?.hostId);
      const parsed = parseHostKey(targetHost);
      if (parsed.kind === "local") {
        const store = new SqliteV1Store(deps.v1DbPath ?? defaultV1DbPath());
        try {
          store.setSetting(settingKey, toLocalValue(value));
        } finally {
          store.close();
        }
        const snapshot = await buildSnapshotForHost({
          hostId: targetHost,
          ...(req?.repoRoot !== undefined ? { repoRoot: req.repoRoot } : {}),
          force: true,
        });
        syncHostSwitchInRepoCaches(targetHost, toPatch(value), snapshot.refreshedAt);
        orca.panels.post("v1.snapshot.updated", snapshot);
        return { ok: true, message: okMsg(value), snapshot };
      }

      let lane = lanes.get(targetHost);
      if (!lane) {
        lane = { inFlight: false };
        lanes.set(targetHost, lane);
      }
      if (lane.inFlight) {
        return new Promise<V1ActionResult>((resolve) => {
          if (lane!.pending) {
            lane!.pending.value = value;
            if (req?.repoRoot !== undefined) lane!.pending.repoRoot = req.repoRoot;
            lane!.pending.resolves.push(resolve);
          } else {
            lane!.pending = {
              value,
              ...(req?.repoRoot !== undefined ? { repoRoot: req.repoRoot } : {}),
              resolves: [resolve],
            };
          }
        });
      }

      const executeRemote = async (targetValue: T): Promise<V1ActionResult> => {
        if (!cacheHydrated) await ensureCacheHydrated();
        await ensurePairedHostIdentity(parsed);
        const res = await runRemoteToggle(parsed.envName, targetValue);
        if (!res.ok) return { ok: false, error: res.error ?? failMsg };
        const updatedSnap = applyInPlaceSwitchSnapshot(targetHost, toPatch(targetValue));
        return { ok: true, message: okMsg(targetValue), ...(updatedSnap ? { snapshot: updatedSnap } : {}) };
      };

      lane.inFlight = true;
      let firstResult: V1ActionResult;
      try {
        firstResult = await executeRemote(value);
        let lastApplied: T | null = firstResult.ok ? value : null;
        let lastResult = firstResult;
        while (lane.pending) {
          const pending = lane.pending;
          lane.pending = undefined;
          if (lastApplied === pending.value) {
            for (const r of pending.resolves) r(lastResult);
            continue;
          }
          const nextRes = await executeRemote(pending.value);
          if (nextRes.ok) lastApplied = pending.value;
          lastResult = nextRes;
          for (const r of pending.resolves) r(nextRes);
        }
      } finally {
        lane.inFlight = false;
      }
      return firstResult;
    };

    on<{ readonly hostId?: string; readonly mode: "online" | "resting"; readonly repoRoot?: string | null }, V1ActionResult>(
      "v1.presence.set",
      (req) => {
        const mode = req?.mode === "resting" ? "resting" : "online";
        return handleSettingToggle(
          req,
          mode,
          presenceWriteLanes,
          "presence",
          (m) => m,
          (m) => ({ presence: m }),
          (env, m) => setRemotePresence(env, m, effectiveRemoteOps),
          "切换托管状态失败",
          (m) => (m === "resting" ? "已切为休息托管" : "已切回在线模式"),
        );
      },
    );

    on<{ readonly hostId?: string; readonly paused: boolean; readonly repoRoot?: string | null }, V1ActionResult>(
      "v1.pause.set",
      (req) => {
        const paused = Boolean(req?.paused);
        return handleSettingToggle(
          req,
          paused,
          pauseWriteLanes,
          "paused",
          (p) => (p ? "1" : "0"),
          (p) => ({ paused: p }),
          (env, p) => setRemotePaused(env, p, effectiveRemoteOps),
          "切换暂停状态失败",
          (p) => (p ? "已暂停新的审查与 Oracle 派发" : "已恢复审查与 Oracle 派发"),
        );
      },
    );

    on<{ readonly hostId?: string; readonly force?: boolean; readonly cachedOnly?: boolean }, V1GuidanceStatusResponse>(
      "v1.guidance.status",
      async (req) => {
        await ensureCacheHydrated();
        const targetHost = resolveTargetHost(req?.hostId);
        const parsed = parseHostKey(targetHost);
        const cached = guidanceCacheByHost.get(targetHost);
        if (req?.cachedOnly) {
          return cached
            ? { ok: true, hostId: targetHost, status: cached.status, cached: true }
            : { ok: false, hostId: targetHost, cached: false };
        }
        const force = Boolean(req?.force);
        if (!force && cached && nowFn() - cached.atMs >= 0 && nowFn() - cached.atMs < GUIDANCE_CACHE_TTL_MS) {
          return { ok: true, hostId: targetHost, status: cached.status, cached: true };
        }
        if (parsed.kind === "local") {
          return dedupeInFlight(inFlightGuidance, targetHost, force, async () => {
            try {
              const installedAgents = await resolveLocalInstalledAgentsAsync(force);
              const status = buildGuidanceStatus({
                ...(deps.v1DbPath ? { v1DbPath: deps.v1DbPath } : {}),
                installedAgents,
              });
              guidanceCacheByHost.set(targetHost, { atMs: nowFn(), status });
              persistGuidanceCache();
              return { ok: true, hostId: targetHost, status };
            } catch (err) {
              return { ok: false, hostId: targetHost, error: errText(err, "读取本机自动提醒状态失败") };
            }
          });
        }
        return dedupeInFlight(inFlightGuidance, targetHost, force, async () => {
          await ensurePairedHostIdentity(parsed);
          const r = await loadRemoteGuidanceStatus(parsed.envName, effectiveRemoteOps);
          if (r.ok && r.status) {
            guidanceCacheByHost.set(targetHost, { atMs: nowFn(), status: r.status });
            persistGuidanceCache();
          }
          return {
            ok: r.ok,
            hostId: targetHost,
            ...(r.status ? { status: r.status } : {}),
            ...(r.error ? { error: r.error } : {}),
          };
        });
      },
    );

    on<
      { readonly hostId?: string; readonly action: "install" | "uninstall" | "on" | "off"; readonly agent?: string },
      V1GuidanceActionResponse
    >("v1.guidance.action", async (req) => {
      const targetHost = resolveTargetHost(req?.hostId);
      const action = req?.action;
      const agent = typeof req?.agent === "string" && req.agent.trim() ? req.agent.trim() : undefined;
      if (action !== "install" && action !== "uninstall" && action !== "on" && action !== "off") {
        return { ok: false, hostId: targetHost, error: "无效的自动提醒操作" };
      }
      const okLabel = {
        install: agent ? `已为 ${agent} 安装自动提醒钩子` : "已安装自动提醒钩子",
        uninstall: agent ? `已移除 ${agent} 自动提醒钩子` : "已移除自动提醒钩子",
        on: "已开启自动提醒",
        off: "已关闭自动提醒",
      }[action];
      const parsed = parseHostKey(targetHost);
      if (parsed.kind === "local") {
        try {
          await ensureCacheHydrated();
          if (action === "on" || action === "off") {
            const dbPath = deps.v1DbPath ?? defaultV1DbPath();
            const store = new SqliteV1Store(dbPath);
            try {
              store.setSetting("guidance", action === "on" ? "1" : "0");
            } finally {
              store.close();
            }
            const existingCached = guidanceCacheByHost.get(targetHost);
            const status = existingCached
              ? flipGuidanceStatusEnabled(existingCached.status, action === "on")
              : buildGuidanceStatus({
                  ...(deps.v1DbPath ? { v1DbPath: deps.v1DbPath } : {}),
                  installedAgents: await resolveLocalInstalledAgentsAsync(false),
                });
            guidanceCacheByHost.set(targetHost, { atMs: nowFn(), status });
            persistGuidanceCache();
            return { ok: true, hostId: targetHost, status, message: okLabel };
          }
          const installedAgents = await resolveLocalInstalledAgentsAsync(false);
          const res = await handleGuidance(
            parseCliArgs(["guidance", action, ...(agent ? ["--agent", agent] : [])]),
            {
              cwd: process.cwd(),
              ...(deps.v1DbPath ? { v1DbPath: deps.v1DbPath } : {}),
            },
            { installedAgents },
          );
          if (res.exitCode !== 0 || !res.output.ok) {
            return { ok: false, hostId: targetHost, error: res.output.error?.message ?? "更新自动提醒配置失败" };
          }
          const warnings = res.output.warnings ?? [];
          const data = res.output.data as Record<string, unknown> | undefined;
          const status: GuidanceStatusPayload =
            data && typeof data["enabled"] === "boolean" && Array.isArray(data["agents"])
              ? { enabled: data["enabled"], agents: data["agents"] as GuidanceStatusPayload["agents"] }
              : buildGuidanceStatus({
                  ...(deps.v1DbPath ? { v1DbPath: deps.v1DbPath } : {}),
                  installedAgents,
                });
          guidanceCacheByHost.set(targetHost, { atMs: nowFn(), status });
          persistGuidanceCache();
          return {
            ok: true,
            hostId: targetHost,
            status,
            message: guidanceActionMessage(okLabel, parseCodexTrustReceipt(data?.["codexTrust"]), warnings),
            ...(warnings.length > 0 ? { warnings } : {}),
          };
        } catch (err) {
          return { ok: false, hostId: targetHost, error: errText(err, "更新自动提醒配置失败") };
        }
      }
      await ensurePairedHostIdentity(parsed);
      const r = await runRemoteGuidanceAction(parsed.envName, action, agent, effectiveRemoteOps);
      if (!r.ok) return { ok: false, hostId: targetHost, error: r.error ?? "远端更新自动提醒失败" };
      if (r.status) guidanceCacheByHost.set(targetHost, { atMs: nowFn(), status: r.status });
      else guidanceCacheByHost.delete(targetHost);
      persistGuidanceCache();
      const warnings = r.warnings ?? [];
      return {
        ok: true,
        hostId: targetHost,
        ...(r.status ? { status: r.status } : {}),
        message: guidanceActionMessage(okLabel, r.codexTrust ?? null, warnings),
        ...(warnings.length > 0 ? { warnings } : {}),
      };
    });

    on<{ readonly hostId?: string; readonly reinstall?: boolean; readonly repoRoot?: string | null }, V1ActionResult>(
      "v1.installCli",
      async (req) => {
        const targetHost = resolveTargetHost(req?.hostId);
        const parsed = parseHostKey(targetHost);
        const startedAt = Date.now();
        if (parsed.kind === "local") {
          const inst = installLocalCliFn();
          logDiag({
            level: inst.installedPath ? "info" : "error",
            event: "v1.installCli",
            hostId: "local",
            durationMs: Date.now() - startedAt,
            detail: inst.installedPath ? `local cli ready at ${inst.installedPath}` : (inst.error ?? "install failed"),
          });
          if (!inst.installedPath) return { ok: false, error: inst.error ?? "本机 CLI 安装失败" };
          const snapshot = await buildSnapshotForHost({
            hostId: "local",
            ...(req?.repoRoot !== undefined ? { repoRoot: req.repoRoot } : {}),
            force: true,
          });
          return {
            ok: true,
            message: inst.preserved
              ? `已保留现有的非插件管理 CLI（${inst.installedPath}），未覆盖`
              : `本机 CLI 已就绪（${inst.installedPath}）`,
            snapshot,
          };
        }
        const currentCachedSnap = lastSnapshotByHost.get(targetHost);
        const res = await installRemoteCli(parsed.envName, effectiveRemoteOps, {
          reinstall: req?.reinstall === true,
          cliMissing: currentCachedSnap?.cliMissing === true,
        });
        logDiag({
          level: res.ok ? "info" : "error",
          event: "v1.installCli",
          hostId: targetHost,
          durationMs: Date.now() - startedAt,
          detail: `v${PLUGIN_VERSION}: ${res.message}`,
        });
        if (!res.ok) return { ok: false, error: res.message };
        if (Date.now() - startedAt >= 85_000) {
          void refreshAndPost(targetHost, req?.repoRoot).catch(() => {});
          return { ok: true, message: res.message };
        }
        return { ok: true, message: res.message, snapshot: await refreshAndPost(targetHost, req?.repoRoot) };
      },
    );

    on<{ readonly hostId?: string; readonly repoRoot?: string | null }, V1CheckUpdateResponse>(
      "v1.checkUpdate",
      async (req) => {
        const targetHost = resolveTargetHost(req?.hostId);
        const startedAt = nowFn();
        const latestRes = await fetchLatestTagFn();
        const parsedLatest = latestRes.ok && latestRes.tag ? normalizeVersion(latestRes.tag) : null;
        if (parsedLatest) latestRemoteVersion = parsedLatest;
        const snapshot = await buildSnapshotForHost({
          hostId: targetHost,
          ...(req?.repoRoot !== undefined ? { repoRoot: req.repoRoot } : {}),
          force: true,
        });
        const latestVersion = latestCliVer();
        const currentVersion = snapshot.cliVersion;
        const updateAvailable = Boolean(currentVersion && compareSemver(latestVersion, currentVersion) > 0);
        const message = !latestRes.ok
          ? `检查更新失败：${latestRes.error ?? "网络异常"}`
          : snapshot.cliMissing
            ? `插件内置 CLI v${PLUGIN_VERSION}，当前主机尚未安装 CLI`
            : compareSemver(latestVersion, PLUGIN_VERSION) > 0
              ? `发现新版本 v${latestVersion}（当前插件 v${PLUGIN_VERSION}），请在 Orca 插件管理中更新插件后同步 CLI`
              : updateAvailable
                ? `发现可同步的内置 CLI v${PLUGIN_VERSION}（当前 v${currentVersion}）`
                : `当前已是最新版本（v${currentVersion ?? PLUGIN_VERSION}）`;
        logDiag({
          level: latestRes.ok ? "info" : "warn",
          event: "v1.checkUpdate",
          hostId: targetHost,
          durationMs: nowFn() - startedAt,
          detail:
            `latest=${latestVersion} current=${currentVersion ?? "missing"} ` +
            `updateAvailable=${String(updateAvailable)}${latestRes.error ? ` err=${latestRes.error}` : ""}`,
        });
        return { ok: latestRes.ok, latestVersion, currentVersion, updateAvailable, message, snapshot };
      },
    );

    on<{ readonly hostId?: string }, V1DiagnosticsListResponse>("diagnostics.list", async (req) => {
      await ensureDiagHydrated();
      return buildHostDiagReport(resolveTargetHost(req?.hostId));
    });

    on<
      { readonly level?: DiagnosticLogEntry["level"]; readonly event?: string; readonly detail?: string; readonly hostId?: string },
      { readonly ok: boolean }
    >("diagnostics.record", async (req) => {
      await ensureDiagHydrated();
      if (!req?.event || !req?.detail) return { ok: false };
      logDiag({
        level: req.level ?? "error",
        source: "panel",
        event: req.event,
        ...(req.hostId ? { hostId: req.hostId } : {}),
        detail: req.detail,
      });
      return { ok: true };
    });

    on<{ readonly text?: string }, { readonly ok: boolean }>("diagnostics.copy", async (req) => {
      const text = typeof req?.text === "string" ? req.text : "";
      return { ok: text.length > 0 && text.length <= DIAG_COPY_MAX_CHARS ? await copyClipboardFn(redactSecrets(text)) : false };
    });

    on<{ readonly hostId?: string; readonly text?: string }, V1DiagnosticsExportResponse>("diagnostics.export", async (req) => {
      await ensureDiagHydrated();
      try {
        const targetHost = resolveTargetHost(req?.hostId);
        const content =
          typeof req?.text === "string" && req.text.trim()
            ? redactSecrets(req.text)
            : buildHostDiagReport(targetHost).reportText;
        const logsDir = deps.exportLogsDir ?? join(homedir(), ".local", "state", "owlgate", "logs");
        mkdirSync(logsDir, { recursive: true });
        const filePath = join(logsDir, `owlgate-diag-${new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19)}.log`);
        writeFileSync(filePath, content, "utf8");
        logDiag({ level: "info", event: "diagnostics.export", hostId: targetHost, detail: `exported to ${filePath}` });
        return { ok: true, path: filePath };
      } catch (err) {
        return { ok: false, error: errText(err) };
      }
    });

    on<{ readonly hostId?: string }, { readonly ok: boolean }>("diagnostics.clear", async (req) => {
      await ensureDiagHydrated();
      if (req?.hostId) diagBuffer.clearHost(req.hostId);
      else diagBuffer.clear();
      if (diagFlushTimer !== null) {
        clearTimeout(diagFlushTimer);
        diagFlushTimer = null;
      }
      diagDirty = false;
      void orca.storage.set(DIAG_LOGS_KEY, diagBuffer.list()).catch(() => {});
      return { ok: true };
    });

    const resolveWorkspaceIdForHost = async (targetHost: string, worktreePath: string): Promise<string | null> => {
      const targetNorm = normalizeWorktreePath(worktreePath);
      if (!targetNorm) return null;
      await ensureCacheHydrated();
      const loadEntries = async (): Promise<readonly OrcaCliHostEntry[]> => {
        if (targetHost === "local") return [];
        const discovered = await discoverHostsFn({ force: false }).catch(() => ({
          hosts: [] as readonly OrcaCliHostEntry[],
        }));
        indexDiscoveredHostIds(discovered.hosts);
        return discovered.hosts;
      };
      const scanMaps = (entries: readonly OrcaCliHostEntry[]): string | null => {
        for (const [id, rawPath] of workspacePathById.entries()) {
          if (normalizeWorktreePath(rawPath) !== targetNorm) continue;
          const canonHost = canonicalizeWorkspaceHost(workspaceHostById.get(id), entries);
          if (canonHost === targetHost) return id;
        }
        return null;
      };
      let entries = await loadEntries();
      const hit = scanMaps(entries);
      if (hit) return hit;
      await refreshWorkspaceIndex();
      if (targetHost !== "local" && entries.length === 0) entries = await loadEntries();
      return scanMaps(entries);
    };

    on<V1JumpRequest & { readonly hostId?: string }, V1JumpResult>("v1.jump", async (req) => {
      const targetHost = resolveTargetHost(req?.hostId);
      const parsed = parseHostKey(targetHost);
      const workspaceIdHint = await resolveWorkspaceIdForHost(targetHost, req?.worktreePath ?? "");
      if (parsed.kind === "paired" && !workspaceIdHint) {
        const jumpPaired = deps.jumpPairedEnv ?? ((envName, r) => jumpPairedEnvViaCli(envName, r));
        return jumpPaired(parsed.envName, req);
      }
      return jumpToV1Session(orca, req, { hostId: targetHost, workspaceIdHint });
    });

    on<{ readonly hostId?: string; readonly repoRoot?: string }, PolicyTestView>("v1.policyTest", async (req) => {
      const targetHost = resolveTargetHost(req?.hostId);
      const parsed = parseHostKey(targetHost);
      const repoRoot =
        req?.repoRoot ??
        selectedRepoByHost.get(targetHost) ??
        (parsed.kind === "local" ? await resolveCurrentRepoRoot() : null);
      if (!repoRoot) return { ok: false, error: "当前没有打开的仓库工作区。" };
      if (parsed.kind === "paired") {
        await ensurePairedHostIdentity(parsed);
        return runRemotePolicyTest(parsed.envName, repoRoot, effectiveRemoteOps);
      }
      const cached = modelCacheByHost.get("local");
      const freshModels = cached && cached.ttlMs > 0 && nowFn() - cached.atMs < cached.ttlMs ? cached.models : undefined;
      return runV1PolicyTest(repoRoot, {
        ...(freshModels ? { availableModels: freshModels } : {}),
        listModels: async () => {
          const res = await listModelsFn(null);
          storeModelCache("local", res);
          return res.models;
        },
        listWorktreeAgents: async () => {
          const targetWsId = Array.from(workspacePathById.entries()).find(
            ([id, p]) => p === repoRoot && (workspaceHostById.get(id) ?? "local") === "local",
          )?.[0];
          if (targetWsId) {
            try {
              const raw = (await orca.host.call("agents.list", { workspaceId: targetWsId })) as {
                readonly agents?: ReadonlyArray<{
                  readonly agent?: string | null;
                  readonly state?: string;
                  readonly workspaceId?: string;
                  readonly worktreePath?: string;
                }>;
              } | null;
              const mapped = (raw?.agents ?? [])
                .filter(
                  (a) =>
                    typeof a?.agent === "string" &&
                    a.agent.trim().length > 0 &&
                    (!a.workspaceId || a.workspaceId === targetWsId) &&
                    (!a.worktreePath || a.worktreePath === repoRoot),
                )
                .map((a) => ({ agent: a.agent!.trim(), ...(a.state ? { state: a.state } : {}) }));
              if (mapped.length > 0) return mapped;
            } catch {
            }
          }
          return listWorktreeAgentsAsync(`path:${repoRoot}`);
        },
      });
    });

    let workspaceChangedSeq = 0;
    const scheduleAgentStatusPush = (): void => {
      if (agentStatusTimer !== null) clearTimeout(agentStatusTimer);
      agentStatusTimer = setTimeout(() => {
        agentStatusTimer = null;
        void pushSnapshotUpdate();
      }, AGENT_STATUS_DEBOUNCE_MS);
      if (typeof agentStatusTimer === "object" && agentStatusTimer !== null && "unref" in agentStatusTimer) {
        (agentStatusTimer as { unref?: () => void }).unref?.();
      }
    };
    orca.events?.on("agent.status.changed", scheduleAgentStatusPush);
    orca.events?.on("workspace.changed", async () => {
      const seq = ++workspaceChangedSeq;
      await refreshWorkspaceIndex();
      if (seq !== workspaceChangedSeq) return;
      const wsHost = await resolveActiveWorkspaceHost({ skipWorkspaceListRefresh: true });
      if (seq !== workspaceChangedSeq) return;
      if (wsHost.hostId && wsHost.repoRoot) {
        activeWorkspaceByHost.set(wsHost.hostId, wsHost.repoRoot);
        selectedRepoByHost.set(wsHost.hostId, wsHost.repoRoot);
      }
      if (wsHost.workspaceId) orca.panels.post("v1.workspaceHost.changed", wsHost);
      if (wsHost.hostId === "local" && activeHostId === "local") await pushSnapshotUpdate();
    });
  };
}

export async function deactivate(): Promise<void> {
  const cleanups = Array.from(activeWorkerCleanups);
  activeWorkerCleanups.clear();
  await Promise.allSettled(cleanups.map((fn) => Promise.resolve(fn())));
  await clearSyncTerminals({ deactivate: true });
}

export default createPluginWorker({ autoRepairLocalCliShim: true });
