import { existsSync, mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type {
  OrcaToolBeforeEvent,
  OrcaWorkerApi,
  OrcaWorkspaceContext,
} from "orca/worker";
import { defaultV1DbPath, SqliteV1Store } from "../../adapters/sqlite/store.js";
import { parseCliArgs } from "../cli/args.js";
import { buildGuidanceStatus, handleGuidance } from "../cli/commands/guidance-cmd.js";
import { guidanceActionMessage, parseCodexTrustReceipt } from "../../kernel/guidance.js";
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
  listModelsViaOrca,
  listPairedEnvWorktreesAsync,
  listWorktreeAgentsAsync,
  normalizeVersion,
  PLUGIN_VERSION,
  resolveLocalCliPath,
  runCliOnPairedEnv,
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
  runV1PolicyTest,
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

const ACTIVE_HOST_STORAGE_KEY = "activeHost";
const DIAG_LOGS_STORAGE_KEY = "diagnosticLogs";
const SNAPSHOT_CACHE_STORAGE_KEY = "snapshotCache:v1";
const MODEL_CACHE_STORAGE_KEY = "modelCache:v1";
const WORKTREE_HOST_INDEX_STORAGE_KEY = "worktreeHostIndex:v1";
const PERSISTED_CACHE_MAX_HOSTS = 12;
const PERSISTED_SNAPSHOT_MAX_ITEMS = 50;
const DIAG_COPY_MAX_CHARS = 256_000;
const MODEL_CACHE_TTL_MS = 10 * 60_000;
const FAILURE_COOLDOWN_MS = 60_000;
const MAX_FAILURE_BACKOFF_MS = 5 * 60_000;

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

function mergePolicySavePatch(base: PolicySavePatch, next: PolicySavePatch): PolicySavePatch {
  const merged: Record<string, unknown> = { ...base };
  if (next.enforce !== undefined) merged["enforce"] = next.enforce;
  if (next.review) {
    merged["review"] = { ...(base.review ?? {}), ...next.review };
  }
  if (next.cross_family) {
    merged["cross_family"] = { ...(base.cross_family ?? {}), ...next.cross_family };
  }
  if (next.roles) {
    merged["roles"] = { ...(base.roles ?? {}), ...next.roles };
  }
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
      if (k === "reviewer_family") keys.push("cross_family.reviewer");
      else keys.push(`review.${k}`);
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
  readonly remoteOps?: RemoteHostOps;
  readonly installLocalCli?: () => {
    readonly installedPath: string | null;
    readonly created: boolean;
    readonly preserved?: boolean;
    readonly error?: string;
  };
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

function buildHostOptions(
  entries: readonly OrcaCliHostEntry[],
  activeHostId: string,
): HostOptionView[] {
  const out: HostOptionView[] = [];
  const seen = new Set<string>();
  const add = (host: HostOptionView) => {
    if (seen.has(host.hostId)) return;
    seen.add(host.hostId);
    out.push(host);
  };

  const localEntry = entries.find((e) => e.hostId === "local");
  add({
    hostId: "local",
    label: localEntry?.label ?? "本地",
    kind: "local",
    reachable: true,
    stale: false,
    platform: localEntry?.platform ?? process.platform,
  });

  for (const e of entries) {
    if (e.hostId === "local") continue;
    add({
      hostId: e.hostId,
      label: e.label,
      kind: "environment",
      reachable: true,
      stale: false,
      ...(e.platform ? { platform: e.platform } : {}),
    });
  }

  if (activeHostId !== "local" && !seen.has(activeHostId)) {
    add({
      hostId: activeHostId,
      label: hostKeyLabel(activeHostId),
      kind: "environment",
      reachable: true,
      stale: false,
    });
  }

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
    const presenceWriteLanes = new Map<
      string,
      {
        inFlight: boolean;
        pending?: {
          mode: "online" | "resting";
          repoRoot?: string | null;
          readonly resolves: Array<(r: V1ActionResult) => void>;
        } | undefined;
      }
    >();
    const pauseWriteLanes = new Map<
      string,
      {
        inFlight: boolean;
        pending?: {
          paused: boolean;
          repoRoot?: string | null;
          readonly resolves: Array<(r: V1ActionResult) => void>;
        } | undefined;
      }
    >();
    const modelCacheByHost = new Map<
      string,
      {
        readonly atMs: number;
        readonly ttlMs: number;
        readonly models: readonly ModelOptionView[];
        readonly warnings?: readonly string[];
        readonly error?: string;
      }
    >();
    const lastSnapshotByHost = new Map<string, V1PanelSnapshot>();
    const lastGoodSnapshotByHost = new Map<string, V1PanelSnapshot>();
    const lastGoodByHostRepo = new Map<string, V1PanelSnapshot>();
    const lastScopedPolicyByHostRepo = new Map<string, PolicySummaryView>();
    const inFlightSnapshot = new Map<string, Promise<V1PanelSnapshot>>();
    const inFlightModels = new Map<string, Promise<V1ModelsListResponse>>();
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
    let cacheHydrated = false;
    let cacheHydratePromise: Promise<void> | null = null;
    let snapshotPersistChain: Promise<void> = Promise.resolve();
    let modelPersistChain: Promise<void> = Promise.resolve();
    let worktreeIndexPersistChain: Promise<void> = Promise.resolve();
    let latestRemoteVersion: string | null = null;
    let activeHostId = "local";
    let activeHostExplicitlySet = false;

    const nowFn = deps.now ?? Date.now;
    const existsSyncFn = deps.existsSync ?? existsSync;
    const discoverHostsFn =
      deps.discoverHosts ?? ((opts) => discoverOrcaCliHostsAsync(undefined, opts));
    const listModelsFn =
      deps.listModels ??
      ((env) =>
        listModelsViaOrca(env, undefined, undefined, {
          hostApi: orca.host,
          envId: env ? (envIdByName.get(env.toLowerCase()) ?? null) : null,
          runtimeId: env ? (runtimeIdByName.get(env.toLowerCase()) ?? null) : null,
        }));
    const installLocalCliFn = deps.installLocalCli ?? (() => ensureLocalCliAutoInstalled());
    const fetchLatestTagFn = deps.fetchLatestReleaseTag ?? (() => fetchLatestReleaseTag());
    const copyClipboardFn = deps.copyToClipboard ?? ((text) => copyToSystemClipboard(text));

    const compactSnapshotForStorage = (snap: V1PanelSnapshot): V1PanelSnapshot => ({
      ...snap,
      reviewers: snap.reviewers.slice(0, PERSISTED_SNAPSHOT_MAX_ITEMS),
      oracles: snap.oracles.slice(0, PERSISTED_SNAPSHOT_MAX_ITEMS),
    });

    const persistSnapshotCache = (): void => {
      snapshotPersistChain = snapshotPersistChain
        .then(() => ensureCacheHydrated())
        .then(async () => {
          const out: Record<string, V1PanelSnapshot> = {};
          let count = 0;
          for (const [hostId, snap] of lastGoodSnapshotByHost.entries()) {
            if (count >= PERSISTED_CACHE_MAX_HOSTS) break;
            out[hostId] = compactSnapshotForStorage(snap);
            count += 1;
          }
          await orca.storage.set(SNAPSHOT_CACHE_STORAGE_KEY, out);
        })
        .catch(() => {});
    };

    const persistModelCache = (): void => {
      modelPersistChain = modelPersistChain
        .then(() => ensureCacheHydrated())
        .then(async () => {
          const out: Record<
            string,
            {
              readonly atMs: number;
              readonly ttlMs: number;
              readonly models: readonly ModelOptionView[];
              readonly warnings?: readonly string[];
              readonly error?: string;
            }
          > = {};
          let count = 0;
          for (const [hostId, entry] of modelCacheByHost.entries()) {
            if (count >= PERSISTED_CACHE_MAX_HOSTS) break;
            if (entry.models.length === 0 && (entry.error || (entry.warnings && entry.warnings.length > 0))) continue;
            out[hostId] = entry;
            count += 1;
          }
          await orca.storage.set(MODEL_CACHE_STORAGE_KEY, out);
        })
        .catch(() => {});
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
          await orca.storage.set(WORKTREE_HOST_INDEX_STORAGE_KEY, payload);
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
        const repoId = wt.repoId ?? extractRepoIdFromWorktreeId(wt.id);
        if (repoId && indexByRepoId.get(repoId) !== hostId) {
          indexByRepoId.set(repoId, hostId);
          changed = true;
        }
        const norm = normalizeWorktreePath(wt.path);
        if (norm) normPaths.push(norm);
      }
      if (replaceHostPaths(hostId, normPaths)) changed = true;
      if (changed) persistWorktreeHostIndex();
    };

    const ensureCacheHydrated = (): Promise<void> => {
      if (cacheHydratePromise) return cacheHydratePromise;
      cacheHydratePromise = (async () => {
        try {
          const [storedSnaps, storedModels, storedWtIndex] = await Promise.all([
            orca.storage.get(SNAPSHOT_CACHE_STORAGE_KEY).catch(() => null),
            orca.storage.get(MODEL_CACHE_STORAGE_KEY).catch(() => null),
            orca.storage.get(WORKTREE_HOST_INDEX_STORAGE_KEY).catch(() => null),
          ]);
          if (storedWtIndex && typeof storedWtIndex === "object" && !Array.isArray(storedWtIndex)) {
            const idx = storedWtIndex as Partial<WorktreeHostIndex>;
            if (idx.byWorktreeId && typeof idx.byWorktreeId === "object") {
              for (const [k, v] of Object.entries(idx.byWorktreeId)) {
                if (typeof v === "string" && v.trim() && !indexByWorktreeId.has(k)) {
                  const hostKey = toHostKey(v);
                  indexByWorktreeId.set(k, hostKey);
                  if (hostKey !== "local") indexedPairedHosts.add(hostKey);
                }
              }
            }
            if (idx.byRepoId && typeof idx.byRepoId === "object") {
              for (const [k, v] of Object.entries(idx.byRepoId)) {
                if (typeof v === "string" && v.trim() && !indexByRepoId.has(k)) {
                  const hostKey = toHostKey(v);
                  indexByRepoId.set(k, hostKey);
                  if (hostKey !== "local") indexedPairedHosts.add(hostKey);
                }
              }
            }
            if (idx.byPath && typeof idx.byPath === "object") {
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
                if (!hostPathsTracked.has(hostKey)) {
                  replaceHostPaths(hostKey, paths);
                }
              }
            }
          }
          if (storedSnaps && typeof storedSnaps === "object" && !Array.isArray(storedSnaps)) {
            for (const [hostId, raw] of Object.entries(storedSnaps as Record<string, unknown>)) {
              if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
              const snap = raw as Partial<V1PanelSnapshot>;
              if (
                typeof snap.hostId !== "string" ||
                typeof snap.refreshedAt !== "string" ||
                !snap.policy ||
                typeof snap.policy !== "object" ||
                !Array.isArray(snap.reviewers) ||
                !Array.isArray(snap.oracles) ||
                !Array.isArray(snap.hosts) ||
                !Array.isArray(snap.repos)
              ) {
                continue;
              }
              const typed = snap as V1PanelSnapshot;
              if (!lastSnapshotByHost.has(hostId)) lastSnapshotByHost.set(hostId, typed);
              if (!lastGoodSnapshotByHost.has(hostId)) lastGoodSnapshotByHost.set(hostId, typed);
              if (typed.repoRoot) {
                const key = `${hostId}\0${typed.repoRoot}`;
                if (!lastGoodByHostRepo.has(key)) lastGoodByHostRepo.set(key, typed);
              }
            }
          }
          if (storedModels && typeof storedModels === "object" && !Array.isArray(storedModels)) {
            for (const [hostId, raw] of Object.entries(storedModels as Record<string, unknown>)) {
              if (!raw || typeof raw !== "object" || Array.isArray(raw) || modelCacheByHost.has(hostId)) continue;
              const entry = raw as {
                readonly atMs?: unknown;
                readonly ttlMs?: unknown;
                readonly models?: unknown;
                readonly warnings?: unknown;
                readonly error?: unknown;
              };
              if (typeof entry.atMs !== "number" || !Array.isArray(entry.models)) continue;
              const warnings = Array.isArray(entry.warnings)
                ? entry.warnings.filter((w): w is string => typeof w === "string")
                : undefined;
              const error = typeof entry.error === "string" ? entry.error : undefined;
              modelCacheByHost.set(hostId, {
                atMs: entry.atMs,
                ttlMs: typeof entry.ttlMs === "number" ? entry.ttlMs : MODEL_CACHE_TTL_MS,
                models: entry.models as readonly ModelOptionView[],
                ...(warnings && warnings.length > 0 ? { warnings } : {}),
                ...(error ? { error } : {}),
              });
            }
          }
        } catch {
        } finally {
          cacheHydrated = true;
        }
      })();
      return cacheHydratePromise;
    };

    const computeModelCacheTtlMs = (res: { readonly models: readonly ModelOptionView[]; readonly warnings?: readonly string[]; readonly error?: string }): number => {
      const hasWarn = Boolean(res.error || (res.warnings && res.warnings.length > 0));
      if (res.models.length === 0) return hasWarn ? 0 : 15_000;
      return hasWarn ? 60_000 : MODEL_CACHE_TTL_MS;
    };

    const storeModelCache = (
      targetHost: string,
      res: { readonly models: readonly ModelOptionView[]; readonly warnings?: readonly string[]; readonly error?: string },
    ): void => {
      modelCacheByHost.set(targetHost, {
        atMs: nowFn(),
        ttlMs: computeModelCacheTtlMs(res),
        models: res.models,
        ...(res.warnings && res.warnings.length > 0 ? { warnings: res.warnings } : {}),
        ...(res.error ? { error: res.error } : {}),
      });
      if (res.models.length > 0 || !(res.error || (res.warnings && res.warnings.length > 0))) {
        persistModelCache();
      }
    };

    const ensureDiagHydrated = async (): Promise<void> => {
      if (diagHydrated) return;
      diagHydrated = true;
      try {
        const stored = await orca.storage.get(DIAG_LOGS_STORAGE_KEY);
        if (Array.isArray(stored)) {
          diagBuffer.seed(stored as readonly DiagnosticLogEntry[]);
        }
      } catch {
      }
    };

    const logDiag = (
      entry: Omit<DiagnosticLogEntry, "at" | "source"> & {
        readonly source?: DiagnosticLogEntry["source"];
      },
    ): void => {
      diagBuffer.record({ source: entry.source ?? "worker", ...entry });
      void orca.storage.set(DIAG_LOGS_STORAGE_KEY, diagBuffer.list()).catch(() => {});
    };

    const describeHostConnection = (hostId: string): string => {
      const parsed = parseHostKey(hostId);
      return parsed.kind === "paired" ? `配对环境 ${parsed.envName}` : "本机 CLI";
    };

    const buildConnectionStats = (
      hostId: string,
      hosts: readonly HostOptionView[],
      snap?: Pick<V1PanelSnapshot, "dataStale" | "hostError" | "lastSuccessAt" | "refreshedAt">,
    ) => {
      const hostEntry = hosts.find((h) => h.hostId === hostId);
      const platform = hostEntry?.platform ?? hostPlatformById.get(hostId) ?? (hostId === "local" ? process.platform : null);
      if (hostEntry?.platform) hostPlatformById.set(hostId, hostEntry.platform);
      if (hostId === "local") {
        const okMs = snap ? Date.parse(snap.lastSuccessAt ?? snap.refreshedAt) : nowFn();
        return { lastRoundTripMs: null, medianRoundTripMs: null, lastOkAt: Number.isFinite(okMs) ? okMs : null, lastError: snap?.hostError ?? null, spawnsPerCall: null, platform };
      }
      const stats = timingTracker.snapshot(hostId, { platform, transport: "orca_subprocess" });
      const fallbackOk = stats.lastOkAt === null && snap && !snap.dataStale && !snap.hostError ? Date.parse(snap.lastSuccessAt ?? snap.refreshedAt) : Number.NaN;
      return {
        ...stats,
        lastOkAt: stats.lastOkAt ?? (Number.isFinite(fallbackOk) ? fallbackOk : null),
        lastError: snap && !snap.dataStale && !snap.hostError ? null : (stats.lastError ?? snap?.hostError ?? null),
      };
    };

    const buildModelCatalogSummary = (hostId: string) => {
      const cached = modelCacheByHost.get(hostId);
      return cached
        ? { count: cached.models.length, fetchedAt: cached.atMs, warningCount: cached.warnings?.length ?? (cached.error ? 1 : 0) }
        : { count: 0, fetchedAt: null, warningCount: 0 };
    };

    const recordRepoOverrideFromPolicy = (hostId: string, repoRoot: string | null | undefined, pol: PolicySummaryView | undefined): void => {
      if (!repoRoot || !pol) return;
      const hasOv = pol.layers !== undefined ? Boolean(pol.layers.repo) : pol.source === "repo" ? true : undefined;
      if (hasOv === undefined) return;
      let m = repoOverrideByHost.get(hostId);
      if (!m) { m = new Map<string, boolean>(); repoOverrideByHost.set(hostId, m); }
      m.set(repoRoot, hasOv);
    };

    const decorateSnapshot = (snap: V1PanelSnapshot, persist = true): V1PanelSnapshot => {
      recordRepoOverrideFromPolicy(snap.hostId, snap.repoRoot, snap.policy);
      const ovMap = repoOverrideByHost.get(snap.hostId);
      const repos = ovMap
        ? snap.repos.map((r) => (r.hasOverride === undefined && ovMap.has(r.path) ? { ...r, hasOverride: ovMap.get(r.path)! } : r))
        : snap.repos;
      const latestVersion =
        latestRemoteVersion && compareSemver(latestRemoteVersion, PLUGIN_VERSION) > 0
          ? latestRemoteVersion
          : PLUGIN_VERSION;
      const cliUpdateAvailable =
        snap.cliUpdateAvailable ||
        Boolean(snap.cliVersion && compareSemver(PLUGIN_VERSION, snap.cliVersion) > 0);
      const decorated: V1PanelSnapshot = {
        ...snap,
        repos,
        latestCliVersion: latestVersion,
        cliUpdateAvailable,
        localCliPath: snap.localCliPath ?? (snap.hostId === "local" ? resolveLocalCliPath() : null),
        connection: snap.connection ?? describeHostConnection(snap.hostId),
        connectionStats: buildConnectionStats(snap.hostId, snap.hosts, snap),
        modelCatalog: buildModelCatalogSummary(snap.hostId),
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
          persistSnapshotCache();
        }
      }
      return decorated;
    };

    const effectiveRemoteOps: RemoteHostOps = {
      ...deps.remoteOps,
      hostApi: deps.remoteOps?.hostApi ?? orca.host,
      resolveEnvId: deps.remoteOps?.resolveEnvId ?? ((envName) => envIdByName.get(envName.toLowerCase()) ?? null),
      resolveRuntimeId: deps.remoteOps?.resolveRuntimeId ?? ((envName) => runtimeIdByName.get(envName.toLowerCase()) ?? null),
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
        timingTracker.record(diagHostId, { durationMs: diag.totalMs, spawns: diag.spawns, ok: diag.ok, atMs: nowFn(), transport: diag.transport, ...(diag.error ? { error: diag.error } : {}) });
        logDiag({
          level: diag.ok ? "info" : "warn",
          event: "remote.exec",
          hostId: diagHostId,
          durationMs: diag.totalMs,
          detail: `cmd=${diag.command} transport=${diag.transport} mode=${diag.mode} stageMs=${diag.stageMs} readPolls=${diag.readPolls} readMs=${diag.readMs} spawns=${diag.spawns} ok=${diag.ok}${diag.error ? ` err=${diag.error}` : ""}`,
        });
      },
    };

    const refreshWorkspaceIndex = async (): Promise<void> => {
      try {
        const listed = (await orca.host.call("workspace.list", {})) as {
          readonly workspaces?: readonly {
            readonly id?: string;
            readonly projectId?: string | null;
            readonly path?: string;
            readonly hostId?: string | null;
          }[];
        } | null;
        if (!Array.isArray(listed?.workspaces)) return;
        workspaceIndexLoaded = true;
        workspacePathById.clear();
        workspaceHostById.clear();
        localRepoIdSet.clear();
        const localNormPaths: string[] = [];
        for (const ws of listed.workspaces) {
          const host = ws?.hostId?.trim() || "local";
          if (ws?.id && ws.path) {
            workspacePathById.set(ws.id, ws.path);
          }
          if (ws?.id) {
            workspaceHostById.set(ws.id, host);
          }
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
        logDiag({ level: "warn", event: "workspace.list", hostId: "local", detail: err instanceof Error ? err.message : String(err) });
      }
    };

    const canonicalizeWorkspaceHost = (
      rawHostId: string | null | undefined,
      entries: readonly OrcaCliHostEntry[],
    ): string => {
      const raw = (rawHostId ?? "").trim();
      if (!raw || raw === "local") return "local";
      if (raw.startsWith("env:")) {
        const name = raw.slice("env:".length);
        const exact = entries.find((e) => e.hostId === raw);
        if (exact) return exact.hostId;
        const ci = entries.find(
          (e) => e.kind === "environment" && e.envName?.toLowerCase() === name.toLowerCase(),
        );
        return ci?.hostId ?? raw;
      }
      const idToken = raw.startsWith("runtime:") ? raw.slice("runtime:".length) : raw;
      const byExactId = entries.find(
        (e) =>
          e.kind === "environment" &&
          ((Boolean(e.runtimeId) && e.runtimeId === idToken) || (Boolean(e.envId) && e.envId === idToken)),
      );
      if (byExactId) return byExactId.hostId;
      const byEnvName = entries.find(
        (e) => e.kind === "environment" && e.envName?.toLowerCase() === idToken.toLowerCase(),
      );
      if (byEnvName) return byEnvName.hostId;
      return "local";
    };

    const indexDiscoveredHostIds = (entries: readonly OrcaCliHostEntry[]): void => {
      for (const h of entries) {
        if (h.kind === "environment" && h.envName) {
          const key = h.envName.toLowerCase();
          discoveredEnvNames.add(key);
          if (h.envId) envIdByName.set(key, h.envId);
          if (h.runtimeId) runtimeIdByName.set(key, h.runtimeId);
        }
      }
    };

    const ensurePairedHostIdentity = async (parsed: ReturnType<typeof parseHostKey>): Promise<void> => {
      if (parsed.kind !== "paired") return;
      const key = parsed.envName.toLowerCase();
      if (!runtimeIdByName.has(key) && !discoveredEnvNames.has(key)) {
        await loadHosts(false);
      }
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
      if (deps.remoteOps?.listRepos || deps.remoteOps?.runRemote) {
        return [];
      }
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
          await Promise.all(
            pairedEnvs.map((h) => listWorktreesForEnv(h.envName!, true).catch(() => [])),
          );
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
        if (res.hostId && res.repoRoot) {
          activeWorkspaceByHost.set(res.hostId, res.repoRoot);
        }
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
        if (!wsId) {
          return { hostId: activeHostId, workspaceId: null, repoRoot: null };
        }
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

        // Step 1: Exact workspaceId match in workspace.list (local or Host API paired workspace)
        if (workspaceHostById.has(wsId)) {
          const rawHost = workspaceHostById.get(wsId)!;
          const wsPath = workspacePathById.get(wsId) ?? parsedRawPath;
          if (rawHost === "local") {
            const localWtPath = canonicalizeLocalWorktreePath(wsPath);
            return recordResolved({
              hostId: "local",
              workspaceId: wsId,
              repoRoot: wsPath,
              ...(localWtPath ? { worktreePath: localWtPath } : {}),
              ...(displayName ? { displayName } : {}),
            });
          }
          const hostEntries = opts.preloadedHosts ?? (await loadHostEntries());
          const resolvedHost = canonicalizeWorkspaceHost(rawHost, hostEntries);
          return recordResolved({
            hostId: resolvedHost,
            workspaceId: wsId,
            repoRoot: wsPath,
            ...(wsPath ? { worktreePath: wsPath } : {}),
            ...(displayName ? { displayName } : {}),
          });
        }

        // Step 2: Local repoId match from workspace.list
        if (parsedRepoId && localRepoIdSet.has(parsedRepoId)) {
          const localWtPath = canonicalizeLocalWorktreePath(parsedRawPath);
          return recordResolved({
            hostId: "local",
            workspaceId: wsId,
            repoRoot: parsedRawPath,
            ...(localWtPath ? { worktreePath: localWtPath } : {}),
            ...(displayName ? { displayName } : {}),
          });
        }

        // Step 3: Exact worktreeId lookup in persisted paired index (< 1 ms)
        const indexedById = indexByWorktreeId.get(wsId);
        if (indexedById) {
          const wtPath = parsedRawPath ?? indexPathByWorktreeId.get(wsId) ?? null;
          return recordResolved({
            hostId: indexedById,
            workspaceId: wsId,
            repoRoot: wtPath,
            ...(wtPath ? { worktreePath: wtPath } : {}),
            ...(displayName ? { displayName } : {}),
          });
        }

        // Step 4: Exact repoId UUID lookup in persisted paired index (< 1 ms, recognizes brand-new worktrees)
        if (parsedRepoId) {
          const indexedByRepo = indexByRepoId.get(parsedRepoId);
          if (indexedByRepo) {
            return recordResolved({
              hostId: indexedByRepo,
              workspaceId: wsId,
              repoRoot: parsedRawPath,
              ...(parsedRawPath ? { worktreePath: parsedRawPath } : {}),
              ...(displayName ? { displayName } : {}),
            });
          }
        }

        // Step 5: Unique normalized path lookup (never misattributes colliding local/Mini paths)
        if (normRawPath) {
          const uniqueOwner = indexByPath.get(normRawPath);
          if (uniqueOwner) {
            return recordResolved({
              hostId: uniqueOwner,
              workspaceId: wsId,
              repoRoot: parsedRawPath,
              ...(parsedRawPath ? { worktreePath: parsedRawPath } : {}),
              ...(displayName ? { displayName } : {}),
            });
          }
        }

        // Step 6: Legacy host|wsId prefix format
        if (wsId.includes("|")) {
          const hostEntries = opts.preloadedHosts ?? (await loadHostEntries());
          const prefix = wsId.slice(0, wsId.indexOf("|"));
          const resolvedHost = canonicalizeWorkspaceHost(prefix, hostEntries);
          if (resolvedHost !== "local") {
            return recordResolved({
              hostId: resolvedHost,
              workspaceId: wsId,
              repoRoot: parsedRawPath,
              ...(parsedRawPath ? { worktreePath: parsedRawPath } : {}),
              ...(displayName ? { displayName } : {}),
            });
          }
        }

        // Step 7: Local filesystem guard; never misclassify remote paths as local
        if (parsedRawPath && existsSyncFn(parsedRawPath)) {
          const pathOwners = normRawPath ? pathOwnersByNorm.get(normRawPath) : undefined;
          const ownedOnlyByPaired = Boolean(pathOwners && pathOwners.size > 0 && !pathOwners.has("local"));
          if (!ownedOnlyByPaired) {
            const localWtPath = canonicalizeLocalWorktreePath(parsedRawPath) ?? parsedRawPath;
            return recordResolved({
              hostId: "local",
              workspaceId: wsId,
              repoRoot: parsedRawPath,
              worktreePath: localWtPath,
              ...(displayName ? { displayName } : {}),
            });
          }
        }

        if (!opts.skipUnresolvedRefresh) {
          scheduleUnresolvedIndexRefresh(wsId, displayName);
        }
        return {
          hostId: null,
          workspaceId: wsId,
          repoRoot: parsedRawPath,
          ...(parsedRawPath ? { worktreePath: parsedRawPath } : {}),
          ...(displayName ? { displayName } : {}),
          unresolved: true,
        };
      } catch {
        return { hostId: activeHostId, workspaceId: null, repoRoot: null };
      }
    };

    const resolveCurrentRepoRoot = async (): Promise<string | null> => {
      const wsHost = await resolveActiveWorkspaceHost({ skipUnresolvedRefresh: true });
      return wsHost.hostId === "local" ? wsHost.repoRoot : null;
    };

    const loadHostsWithEntries = async (
      force = false,
    ): Promise<{ readonly hosts: readonly HostOptionView[]; readonly entries: readonly OrcaCliHostEntry[] }> => {
      try {
        const discovered = await discoverHostsFn({ force });
        indexDiscoveredHostIds(discovered.hosts);
        return { hosts: buildHostOptions(discovered.hosts, activeHostId), entries: discovered.hosts };
      } catch (err) {
        logDiag({ level: "warn", event: "hosts.discover", hostId: "local", detail: err instanceof Error ? err.message : String(err) });
        return { hosts: buildHostOptions([], activeHostId), entries: [] };
      }
    };

    const loadHosts = async (force = false): Promise<readonly HostOptionView[]> =>
      (await loadHostsWithEntries(force)).hosts;

    const retainLastGoodOnFailure = (
      targetHost: string,
      requestedRepo: string | null,
      rawSnap: V1PanelSnapshot,
      errText: string,
    ): V1PanelSnapshot => {
      const prevGood = lastGoodSnapshotByHost.get(targetHost);
      if (!prevGood || rawSnap.cliMissing) return rawSnap;
      const repoMatch =
        requestedRepo && prevGood.repoRoot !== requestedRepo
          ? lastGoodByHostRepo.get(`${targetHost}\0${requestedRepo}`)
          : prevGood;
      return {
        ...prevGood,
        repoRoot: requestedRepo ?? prevGood.repoRoot,
        policy: repoMatch ? repoMatch.policy : rawSnap.policy,
        hosts: rawSnap.hosts,
        cliVersion: rawSnap.cliVersion ?? prevGood.cliVersion,
        cliMissing: rawSnap.cliMissing,
        cliUpdateAvailable: rawSnap.cliVersion !== null ? rawSnap.cliUpdateAvailable : prevGood.cliUpdateAvailable,
        latestCliVersion: rawSnap.latestCliVersion ?? prevGood.latestCliVersion ?? null,
        hostError: errText,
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
      if (parsed.kind === "local") {
        const wsHost = await resolveActiveWorkspaceHost({ preloadedHosts: hostEntries });
        const liveLocalWorkspace = wsHost.hostId === "local" ? wsHost.repoRoot : null;
        if (liveLocalWorkspace) {
          activeWorkspaceByHost.set("local", liveLocalWorkspace);
        }
        const activeWorkspaceRepo =
          liveLocalWorkspace ?? activeWorkspaceByHost.get("local") ?? req.repoRoot ?? selectedRepoByHost.get("local") ?? null;
        const repoRoot =
          req.repoRoot ?? liveLocalWorkspace ?? activeWorkspaceByHost.get("local") ?? selectedRepoByHost.get("local") ?? null;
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
          hostFetchSeq.get(targetHost) === fetchSeq,
        );
        logDiag({
          level: snap.policy.error ? "warn" : "info",
          event: "v1.snapshot",
          hostId: targetHost,
          durationMs: nowFn() - startedAt,
          detail: `reviewers=${snap.reviewers.length} oracles=${snap.oracles.length} repo=${snap.repoRoot ?? "none"}${snap.policy.error ? ` policyErr=${snap.policy.error}` : ""}`,
        });
        return snap;
      }

      const wsHost = await resolveActiveWorkspaceHost({ preloadedHosts: hostEntries });
      if (wsHost.hostId === targetHost && wsHost.repoRoot) {
        activeWorkspaceByHost.set(targetHost, wsHost.repoRoot);
      } else if (!activeWorkspaceByHost.has(targetHost) && req.repoRoot) {
        activeWorkspaceByHost.set(targetHost, req.repoRoot);
      }
      const activeWorkspaceRepo =
        activeWorkspaceByHost.get(targetHost) ?? req.repoRoot ?? selectedRepoByHost.get(targetHost) ?? null;
      const repoRoot = req.repoRoot ?? activeWorkspaceRepo ?? selectedRepoByHost.get(targetHost) ?? null;
      const knownCliVersion = lastSnapshotByHost.get(targetHost)?.cliVersion ?? lastGoodSnapshotByHost.get(targetHost)?.cliVersion ?? null;
      const rawSnap = await buildPairedEnvSnapshot(parsed.envName, {
        hostId: targetHost,
        hosts,
        repoRoot,
        activeWorkspaceRepo,
        knownCliVersion,
        ops: effectiveRemoteOps,
      });
      const isLatest = hostFetchSeq.get(targetHost) === fetchSeq;
      const hostEntry = rawSnap.hosts.find((h) => h.hostId === targetHost);
      const failed = Boolean(rawSnap.dataStale || (hostEntry?.stale && rawSnap.hostError));
      let snap: V1PanelSnapshot;
      if (failed) {
        const errText = rawSnap.hostError ?? `无法连接主机 ${parsed.envName}`;
        const reachableLegacyCli = Boolean(rawSnap.cliUpdateAvailable && hostEntry?.reachable && !hostEntry.stale);
        if (isLatest) {
          const fails = (hostBackoff.get(targetHost)?.consecutiveFailures ?? 0) + 1;
          hostBackoff.set(targetHost, {
            consecutiveFailures: fails,
            nextRetryAtMs: nowFn() + Math.min(MAX_FAILURE_BACKOFF_MS, FAILURE_COOLDOWN_MS * 2 ** (fails - 1)),
            lastError: errText,
            reachableLegacyCli,
          });
        }
        snap = decorateSnapshot(retainLastGoodOnFailure(targetHost, repoRoot, rawSnap, errText), isLatest);
      } else {
        if (isLatest) hostBackoff.delete(targetHost);
        snap = decorateSnapshot(rawSnap, isLatest);
      }
      logDiag({
        level: snap.hostError || snap.cliMissing ? "warn" : "info",
        event: "v1.snapshot",
        hostId: targetHost,
        durationMs: nowFn() - startedAt,
        detail: snap.hostError
          ? snap.hostError
          : `reviewers=${snap.reviewers.length} oracles=${snap.oracles.length} cli=${snap.cliVersion ?? "missing"}`,
      });
      return snap;
    };

    const buildSnapshotForHost = async (req: {
      readonly hostId?: string;
      readonly repoRoot?: string | null;
      readonly force?: boolean;
      readonly maxAgeMs?: number;
    }): Promise<V1PanelSnapshot> => {
      const targetHost = toHostKey(req.hostId ?? activeHostId);
      if (req.hostId !== undefined) activeHostExplicitlySet = true;
      if (targetHost !== activeHostId) {
        activeHostId = targetHost;
        void orca.storage.set(ACTIVE_HOST_STORAGE_KEY, targetHost).catch(() => {});
      }
      if (req.repoRoot) {
        selectedRepoByHost.set(targetHost, req.repoRoot);
      }
      if (!cacheHydrated) await ensureCacheHydrated();
      const parsed = parseHostKey(targetHost);
      const effectiveRepo = req.repoRoot ?? selectedRepoByHost.get(targetHost) ?? null;
      const dedupeKey = `${targetHost}\0${effectiveRepo ?? ""}`;

      if (!req.force && typeof req.maxAgeMs === "number" && req.maxAgeMs > 0) {
        const cached = effectiveRepo
          ? (lastGoodByHostRepo.get(dedupeKey) ??
              (lastGoodSnapshotByHost.get(targetHost)?.repoRoot === effectiveRepo
                ? lastGoodSnapshotByHost.get(targetHost)
                : undefined))
          : lastGoodSnapshotByHost.get(targetHost);
        const lastOkAt = effectiveRepo
          ? (lastLiveSuccessAtMsByHostRepo.get(dedupeKey) ??
              (lastGoodSnapshotByHost.get(targetHost)?.repoRoot === effectiveRepo
                ? lastLiveSuccessAtMsByHost.get(targetHost)
                : undefined))
          : lastLiveSuccessAtMsByHost.get(targetHost);
        if (
          cached &&
          !cached.dataStale &&
          !cached.cliMissing &&
          !cached.hostError &&
          lastOkAt !== undefined &&
          nowFn() - lastOkAt >= 0 &&
          nowFn() - lastOkAt < req.maxAgeMs
        ) {
          return cached;
        }
      }

      if (parsed.kind === "paired" && !req.force) {
        const bo = hostBackoff.get(targetHost);
        if (bo && nowFn() < bo.nextRetryAtMs) {
          const prevGood = lastGoodSnapshotByHost.get(targetHost);
          const latestSnap = lastSnapshotByHost.get(targetHost);
          const cached = prevGood ?? latestSnap;
          if (cached) {
            const repoMatch =
              effectiveRepo && cached.repoRoot !== effectiveRepo
                ? lastGoodByHostRepo.get(`${targetHost}\0${effectiveRepo}`)
                : cached;
            const liveLegacy = Boolean(bo.reachableLegacyCli && latestSnap?.cliUpdateAvailable);
            return decorateSnapshot({
              ...cached,
              repoRoot: effectiveRepo ?? cached.repoRoot,
              policy: repoMatch ? repoMatch.policy : emptyPolicySummary("error", "", bo.lastError),
              cliVersion: liveLegacy && latestSnap?.cliVersion ? latestSnap.cliVersion : cached.cliVersion,
              cliUpdateAvailable: liveLegacy ? true : cached.cliUpdateAvailable,
              hosts: cached.hosts.map((h) =>
                h.hostId === targetHost
                  ? liveLegacy
                    ? { ...h, reachable: true, stale: false, errorMessage: bo.lastError }
                    : { ...h, reachable: false, stale: true, errorMessage: bo.lastError }
                  : h,
              ),
              hostError: bo.lastError,
              dataStale: true,
              lastSuccessAt: prevGood ? (prevGood.lastSuccessAt ?? prevGood.refreshedAt) : (cached.lastSuccessAt ?? null),
            }, false);
          }
        }
      }

      if (parsed.kind === "paired" && req.force) {
        invalidatePairedEnvRepos(parsed.envName);
      }
      const existing = !req.force ? inFlightSnapshot.get(dedupeKey) : undefined;
      if (existing) return existing;
      const fetchSeq = (hostFetchSeq.get(targetHost) ?? 0) + 1;
      hostFetchSeq.set(targetHost, fetchSeq);
      const task = fetchSnapshotForHost(targetHost, parsed, req, fetchSeq);
      inFlightSnapshot.set(dedupeKey, task);
      try {
        return await task;
      } finally {
        if (inFlightSnapshot.get(dedupeKey) === task) inFlightSnapshot.delete(dedupeKey);
      }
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
      const discovered = await discoverHostsFn({ force: false }).catch(() => ({
        hosts: [] as readonly OrcaCliHostEntry[],
      }));
      indexDiscoveredHostIds(discovered.hosts);
      await warmUnindexedPairedHosts(discovered.hosts);
    });
    void orca.storage
      .get(ACTIVE_HOST_STORAGE_KEY)
      .then((saved) => {
        if (!activeHostExplicitlySet && typeof saved === "string" && saved.trim()) {
          activeHostId = toHostKey(saved);
        }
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

    orca.panels.handle<Record<string, never>, V1WorkspaceHostResponse>(
      "v1.workspaceHost",
      async () => resolveActiveWorkspaceHost(),
    );

    orca.panels.handle<
      { readonly hostId?: string; readonly repoRoot?: string | null },
      { readonly ok: boolean; readonly hostId: string }
    >("v1.activeHost.set", async (req) => {
      const targetHost = toHostKey(req?.hostId ?? activeHostId);
      if (req?.hostId !== undefined) activeHostExplicitlySet = true;
      if (targetHost !== activeHostId) {
        activeHostId = targetHost;
        void orca.storage.set(ACTIVE_HOST_STORAGE_KEY, targetHost).catch(() => {});
      }
      if (req?.repoRoot) {
        selectedRepoByHost.set(targetHost, req.repoRoot);
      }
      return { ok: true, hostId: targetHost };
    });

    orca.panels.handle<
      { readonly hostId?: string; readonly repoRoot?: string | null; readonly force?: boolean; readonly cachedOnly?: boolean; readonly maxAgeMs?: number },
      V1PanelSnapshot | null
    >("v1.snapshot", async (req) => {
      if (req?.cachedOnly) {
        await ensureCacheHydrated();
        const targetHost = toHostKey(req.hostId ?? activeHostId);
        if (req.repoRoot) {
          const exactRepo = lastGoodByHostRepo.get(`${targetHost}\0${req.repoRoot}`);
          if (exactRepo) return exactRepo;
          const latest = lastSnapshotByHost.get(targetHost);
          return latest && latest.repoRoot === req.repoRoot ? latest : null;
        }
        return lastSnapshotByHost.get(targetHost) ?? null;
      }
      return buildSnapshotForHost(req ?? {});
    });

    orca.panels.handle<{ readonly hostId?: string }, V1PingResult>("v1.ping", async (req) => {
      const targetHost = toHostKey(req?.hostId ?? activeHostId);
      const parsed = parseHostKey(targetHost);
      const prevSnap = lastSnapshotByHost.get(targetHost);
      if (parsed.kind === "local") {
        return { ok: true, durationMs: 0, cliVersion: prevSnap?.cliVersion ?? null, connectionStats: buildConnectionStats("local", prevSnap?.hosts ?? []) };
      }
      await ensurePairedHostIdentity(parsed);
      const startedAt = nowFn();
      const beforeSeq = execDiagSeqByHost.get(targetHost) ?? 0;
      const runRemote =
        effectiveRemoteOps.runRemote ??
        ((envName, args) =>
          runCliOnPairedEnv(envName, args, {
            ...(effectiveRemoteOps.hostApi ? { hostApi: effectiveRemoteOps.hostApi } : {}),
            ...(effectiveRemoteOps.resolveEnvId ? { envId: effectiveRemoteOps.resolveEnvId(envName) } : {}),
            ...(effectiveRemoteOps.resolveRuntimeId ? { runtimeId: effectiveRemoteOps.resolveRuntimeId(envName) } : {}),
            ...(effectiveRemoteOps.onExecDiag ? { onExecDiag: effectiveRemoteOps.onExecDiag } : {}),
            ...(effectiveRemoteOps.onDiag ? { onDiag: (level, detail) => effectiveRemoteOps.onDiag!(level, "remote.transport", `env:${envName}`, detail) } : {}),
          }));
      const res = await runRemote(parsed.envName, ["version"]).catch((err) => ({ ok: false as const, output: null, error: err instanceof Error ? err.message : String(err) }));
      const durationMs = Math.max(0, Math.round(nowFn() - startedAt));
      const rawVer = res.ok && res.output?.data ? res.output.data["version"] : null;
      const cliVersion = typeof rawVer === "string" ? normalizeVersion(rawVer) : null;
      if ((execDiagSeqByHost.get(targetHost) ?? 0) === beforeSeq) {
        timingTracker.record(targetHost, { durationMs, spawns: null, ok: res.ok, atMs: nowFn(), ...(res.error ? { error: res.error } : {}) });
      }
      logDiag({ level: res.ok ? "info" : "warn", event: "v1.ping", hostId: targetHost, durationMs, detail: res.ok ? `version=${cliVersion ?? "ok"}` : (res.error ?? "ping failed") });
      if (res.ok) hostBackoff.delete(targetHost);
      const latestSnap = lastSnapshotByHost.get(targetHost);
      const connectionStats = buildConnectionStats(targetHost, latestSnap?.hosts ?? prevSnap?.hosts ?? []);
      if (latestSnap) lastSnapshotByHost.set(targetHost, { ...latestSnap, connectionStats });
      const lastGood = lastGoodSnapshotByHost.get(targetHost);
      if (lastGood) lastGoodSnapshotByHost.set(targetHost, { ...lastGood, connectionStats });
      return { ok: res.ok, durationMs, cliVersion, ...(res.error ? { error: res.error } : {}), connectionStats };
    });

    orca.panels.handle<{ readonly hostId?: string; readonly force?: boolean; readonly cachedOnly?: boolean }, V1ModelsListResponse>(
      "v1.models.list",
      async (req) => {
        await ensureCacheHydrated();
        const targetHost = toHostKey(req?.hostId ?? activeHostId);
        const force = Boolean(req?.force);
        const cached = modelCacheByHost.get(targetHost);
        if (req?.cachedOnly) {
          if (cached) {
            return {
              ok: cached.models.length > 0 || !cached.error,
              hostId: targetHost,
              models: cached.models,
              cached: true,
              ...(cached.warnings && cached.warnings.length > 0 ? { warnings: cached.warnings } : {}),
              ...(cached.error ? { error: cached.error } : {}),
            };
          }
          return { ok: true, hostId: targetHost, models: [], cached: false };
        }
        if (!force && cached && cached.ttlMs > 0 && nowFn() - cached.atMs < cached.ttlMs) {
          return {
            ok: cached.models.length > 0 || !cached.error,
            hostId: targetHost,
            models: cached.models,
            cached: true,
            ...(cached.warnings && cached.warnings.length > 0 ? { warnings: cached.warnings } : {}),
            ...(cached.error ? { error: cached.error } : {}),
          };
        }
        const existingModels = !force ? inFlightModels.get(targetHost) : undefined;
        if (existingModels) return existingModels;
        const fetchTask = fetchModelsForHost(targetHost);
        inFlightModels.set(targetHost, fetchTask);
        try {
          return await fetchTask;
        } finally {
          if (inFlightModels.get(targetHost) === fetchTask) inFlightModels.delete(targetHost);
        }
      },
    );

    const fetchModelsForHost = async (targetHost: string): Promise<V1ModelsListResponse> => {
        const parsed = parseHostKey(targetHost);
        await ensurePairedHostIdentity(parsed);
        const startedAt = nowFn();
        const res = await listModelsFn(parsed.kind === "paired" ? parsed.envName : null);
        storeModelCache(targetHost, res);
        logDiag({
          level: res.warnings && res.warnings.length > 0 ? "warn" : "info",
          event: "v1.models.list",
          hostId: targetHost,
          durationMs: nowFn() - startedAt,
          detail: `models=${res.models.length}${res.error ? ` warnings=${res.error}` : ""}`,
        });
        return {
          ok: res.models.length > 0 || !res.error,
          hostId: targetHost,
          models: res.models,
          ...(res.warnings && res.warnings.length > 0 ? { warnings: res.warnings } : {}),
          ...(res.error ? { error: res.error } : {}),
        };
    };

    const legacyRemoteCliVersion = (targetHost: string, parsed: ReturnType<typeof parseHostKey>): string | null => {
      if (parsed.kind !== "paired") return null;
      const ver = lastSnapshotByHost.get(targetHost)?.cliVersion ?? lastGoodSnapshotByHost.get(targetHost)?.cliVersion ?? null;
      return ver && compareSemver(ver, LAYERED_POLICY_MIN_CLI_VERSION) < 0 ? ver : null;
    };

    const legacyLayeredErr = (envName: string, ver: string) =>
      `远端 ${envName} CLI（v${ver}）不支持分层策略，请在「系统」页升级 CLI 至 ${LAYERED_POLICY_MIN_CLI_VERSION}+。`;

    const loadScopedPolicyForHost = async (targetHost: string, parsed: ReturnType<typeof parseHostKey>, scope: PolicyScope, repoRoot: string | null) => {
      if (parsed.kind === "local") return { ok: true, policy: loadLocalScopedPolicy(scope, repoRoot) };
      await ensurePairedHostIdentity(parsed);
      const legacyVer = legacyRemoteCliVersion(targetHost, parsed);
      if (scope === "global" && legacyVer) {
        const err = legacyLayeredErr(parsed.envName, legacyVer);
        return { ok: false, policy: emptyPolicySummary("error", "", err), error: err };
      }
      return loadRemoteScopedPolicy(parsed.envName, scope, repoRoot, effectiveRemoteOps);
    };

    const resolveConfigContext = async (req?: { readonly hostId?: string; readonly scope?: PolicyScope; readonly repoRoot?: string | null }) => {
      const targetHost = toHostKey(req?.hostId ?? activeHostId);
      const parsed = parseHostKey(targetHost);
      await ensurePairedHostIdentity(parsed);
      const scope: PolicyScope = req?.scope === "global" ? "global" : "repo";
      const repoRoot = scope === "global" ? null : (req?.repoRoot ?? selectedRepoByHost.get(targetHost) ?? (parsed.kind === "local" ? await resolveCurrentRepoRoot() : null));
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
      for (const k of Array.from(lastGoodByHostRepo.keys())) {
        if (!k.startsWith(prefix)) continue;
        if (exceptRepoRoot && k === `${prefix}${exceptRepoRoot}`) continue;
        lastGoodByHostRepo.delete(k);
        lastLiveSuccessAtMsByHostRepo.delete(k);
      }
      for (const k of Array.from(lastScopedPolicyByHostRepo.keys())) {
        if (!k.startsWith(prefix)) continue;
        if (exceptRepoRoot && k === `${prefix}${exceptRepoRoot}`) continue;
        lastScopedPolicyByHostRepo.delete(k);
      }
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
        // Keep baseSnap.repoRoot's freshly merged effective policy, while invalidating all other repos on this host.
        invalidateHostRepoPolicyCaches(ctx.targetHost, baseSnap.repoRoot);
        if (baseSnap.repoRoot) {
          lastScopedPolicyByHostRepo.set(`${ctx.targetHost}\0${baseSnap.repoRoot}`, nextRepoPolicy);
        }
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
        (repoKey ? lastScopedPolicyByHostRepo.get(repoKey) : undefined) ??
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
      recordRepoOverrideFromPolicy(ctx.targetHost, ctx.repoRoot, parsedRepo);
      if (repoKey) {
        lastScopedPolicyByHostRepo.set(repoKey, parsedRepo);
      }
      if (mutation.kind === "promote") {
        invalidateHostRepoPolicyCaches(ctx.targetHost, ctx.repoRoot);
      }
      const { globalPolicy: prevGlobalPol, ...baseWithoutGlobal } = baseSnap;
      const nextSnap = decorateSnapshot(
        {
          ...baseWithoutGlobal,
          ...(ctx.repoRoot && baseSnap.repoRoot === ctx.repoRoot ? { policy: parsedRepo } : {}),
          // On promote, omit cached globalPolicy so switching to 全局默认 loads the exact promoted global values instead of stale fields with a new hash.
          ...(mutation.kind !== "promote" && prevGlobalPol ? { globalPolicy: prevGlobalPol } : {}),
          refreshedAt: nowIso,
          lastSuccessAt: nowIso,
          dataStale: false,
          hostError: null,
        },
        true,
      );
      if (ctx.repoRoot && baseSnap.repoRoot !== ctx.repoRoot) {
        lastGoodByHostRepo.set(`${ctx.targetHost}\0${ctx.repoRoot}`, {
          ...nextSnap,
          repoRoot: ctx.repoRoot,
          policy: parsedRepo,
        });
        lastLiveSuccessAtMsByHostRepo.set(`${ctx.targetHost}\0${ctx.repoRoot}`, nowFn());
      }
      return { policy: parsedRepo, snapshot: nextSnap };
    };

    const finishConfigMutation = async (
      ctx: { readonly targetHost: string; readonly parsed: ReturnType<typeof parseHostKey>; readonly scope: PolicyScope; readonly repoRoot: string | null },
      res: RemoteConfigMutationResult,
      okMsg: string,
      failMsg: string,
      mutation?:
        | { readonly kind: "save"; readonly patch: PolicySavePatch }
        | { readonly kind: "unset"; readonly keys: readonly string[] }
        | { readonly kind: "promote"; readonly keys: readonly string[] },
    ): Promise<V1ActionResult> => {
      if (!res.ok && !res.conflict) return { ok: false, error: res.error ?? failMsg };
      // On paired hosts, avoid serial full `status --all` re-fetch when write response already carries written.hash & policy.
      if (ctx.parsed.kind === "paired" && res.ok && mutation) {
        const baseSnap = lastSnapshotByHost.get(ctx.targetHost) ?? lastGoodSnapshotByHost.get(ctx.targetHost);
        if (baseSnap && !baseSnap.cliMissing) {
          const inPlace = buildInPlaceUpdatedPolicy(ctx, res, mutation, baseSnap);
          if (inPlace) {
            orca.panels.post("v1.snapshot.updated", inPlace.snapshot);
            return {
              ok: true,
              message: okMsg,
              policy: inPlace.policy,
              snapshot: inPlace.snapshot,
            };
          }
          // When target-repo metadata was unavailable for in-place synthesis (or global mutation lacks fieldSources),
          // reload only the affected scope instead of falling back to an unrelated repo's metadata.
          const reloadTargetRepo = res.policy ? (ctx.scope === "repo" ? ctx.repoRoot : baseSnap.repoRoot) : null;
          if (reloadTargetRepo) {
            const reloadedRepo = await loadScopedPolicyForHost(ctx.targetHost, ctx.parsed, "repo", reloadTargetRepo);
            if (reloadedRepo.ok && reloadedRepo.policy.source !== "error") {
              recordRepoOverrideFromPolicy(ctx.targetHost, reloadTargetRepo, reloadedRepo.policy);
              lastScopedPolicyByHostRepo.set(`${ctx.targetHost}\0${reloadTargetRepo}`, reloadedRepo.policy);
              const nowIso = new Date(nowFn()).toISOString();
              if (ctx.scope === "repo") {
                if (mutation.kind === "promote") invalidateHostRepoPolicyCaches(ctx.targetHost, ctx.repoRoot);
                const { globalPolicy: prevGlobalPol, ...baseWithoutGlobal } = baseSnap;
                const nextSnap = decorateSnapshot(
                  {
                    ...baseWithoutGlobal,
                    ...(baseSnap.repoRoot === reloadTargetRepo ? { policy: reloadedRepo.policy } : {}),
                    ...(mutation.kind !== "promote" && prevGlobalPol ? { globalPolicy: prevGlobalPol } : {}),
                    refreshedAt: nowIso,
                    lastSuccessAt: nowIso,
                    dataStale: false,
                    hostError: null,
                  },
                  true,
                );
                if (baseSnap.repoRoot !== reloadTargetRepo) {
                  lastGoodByHostRepo.set(`${ctx.targetHost}\0${reloadTargetRepo}`, {
                    ...nextSnap,
                    repoRoot: reloadTargetRepo,
                    policy: reloadedRepo.policy,
                  });
                  lastLiveSuccessAtMsByHostRepo.set(`${ctx.targetHost}\0${reloadTargetRepo}`, nowFn());
                }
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
                lastScopedPolicyByHostRepo.set(`${ctx.targetHost}\0${reloadTargetRepo}`, reloadedRepo.policy);
                orca.panels.post("v1.snapshot.updated", nextSnap);
                return { ok: true, message: okMsg, policy: reloadedGlobal.policy, snapshot: nextSnap };
              }
            }
          }
        }
      }

      // On paired-host content-hash conflict when we already have a snapshot, reload only the affected scope via `config show`.
      // For target-path conflicts (`策略目标文件已变更`), fall through to full snapshot refresh so `repos` rebinds accurately.
      if (ctx.parsed.kind === "paired" && res.conflict && !res.error?.includes("策略目标文件已变更")) {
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
      const applyMutatedRepoOverride = (pol: PolicySummaryView): void => {
        if (ctx.scope !== "repo" || !ctx.repoRoot) return;
        recordRepoOverrideFromPolicy(ctx.targetHost, ctx.repoRoot, pol);
        const hasOv = pol.layers !== undefined ? Boolean(pol.layers.repo) : pol.source === "repo" ? true : undefined;
        if (hasOv === undefined) return;
        effectiveSnapshot = {
          ...effectiveSnapshot,
          repos: effectiveSnapshot.repos.map((r) => (r.path === ctx.repoRoot ? { ...r, hasOverride: hasOv } : r)),
        };
      };
      if (snapshotFresh) {
        if (ctx.scope === "global") {
          if (snapshot.globalPolicy) {
            resolvedPolicy = snapshot.globalPolicy;
          } else {
            const reloaded = await loadScopedPolicyForHost(ctx.targetHost, ctx.parsed, "global", null);
            if (reloaded.ok && reloaded.policy.source !== "error") {
              resolvedPolicy = reloaded.policy;
              effectiveSnapshot = { ...snapshot, globalPolicy: reloaded.policy };
            }
          }
        } else if (ctx.repoRoot && snapshot.repoRoot === ctx.repoRoot) {
          resolvedPolicy = snapshot.policy;
        } else {
          const reloaded = await loadScopedPolicyForHost(ctx.targetHost, ctx.parsed, ctx.scope, ctx.repoRoot);
          if (reloaded.ok && reloaded.policy.source !== "error") {
            resolvedPolicy = reloaded.policy;
            applyMutatedRepoOverride(reloaded.policy);
          }
        }
      } else {
        const reloaded = await loadScopedPolicyForHost(ctx.targetHost, ctx.parsed, ctx.scope, ctx.repoRoot);
        if (reloaded.ok && reloaded.policy.source !== "error") {
          resolvedPolicy = reloaded.policy;
          applyMutatedRepoOverride(reloaded.policy);
          effectiveSnapshot =
            ctx.scope === "global"
              ? { ...effectiveSnapshot, globalPolicy: reloaded.policy }
              : ctx.repoRoot && effectiveSnapshot.repoRoot === ctx.repoRoot
                ? { ...effectiveSnapshot, policy: reloaded.policy }
                : effectiveSnapshot;
        } else if (snapshot.globalPolicy) {
          const { globalPolicy: _staleGlobal, ...withoutStaleGlobal } = snapshot;
          effectiveSnapshot = withoutStaleGlobal;
        }
      }
      if (!res.ok) {
        return {
          ok: false,
          conflict: true,
          error: res.error ?? "文件已被其他地方修改，已重新读取",
          ...(resolvedPolicy ? { policy: resolvedPolicy } : {}),
          snapshot: effectiveSnapshot,
        };
      }
      if (snapshotFresh || resolvedPolicy) {
        orca.panels.post("v1.snapshot.updated", effectiveSnapshot);
      }
      return {
        ok: true,
        message: okMsg,
        ...(resolvedPolicy ? { policy: resolvedPolicy } : {}),
        snapshot: effectiveSnapshot,
      };
    };

    const executeConfigSaveOnce = async (
      ctx: { readonly targetHost: string; readonly parsed: ReturnType<typeof parseHostKey>; readonly scope: PolicyScope; readonly repoRoot: string | null },
      reqScope: PolicyScope | undefined,
      patch: PolicySavePatch,
      expectHash: string | undefined,
      expectPath: string | undefined,
    ): Promise<{ readonly result: V1ActionResult; readonly writtenHash: string | null; readonly writtenPath?: string; readonly conflict?: boolean }> => {
      const legacyVer = legacyRemoteCliVersion(ctx.targetHost, ctx.parsed);
      if (ctx.parsed.kind === "paired" && legacyVer) {
        if (ctx.scope === "global") {
          return { result: { ok: false, error: legacyLayeredErr(ctx.parsed.envName, legacyVer) }, writtenHash: null };
        }
        let patchToSend = patch;
        if (compareSemver(legacyVer, ROLE_CROSS_FAMILY_MIN_CLI_VERSION) < 0) {
          const converted = toLegacyPolicyPatch(patch, ctx.parsed.envName, legacyVer);
          if (!converted.ok) return { result: { ok: false, error: converted.error }, writtenHash: null };
          patchToSend = converted.patch;
        }
        const startedAt = nowFn();
        const saved = await saveRemotePolicyPatch(ctx.parsed.envName, ctx.repoRoot, patchToSend, effectiveRemoteOps);
        logDiag({ level: saved.ok ? "info" : "error", event: "v1.config.save", hostId: ctx.targetHost, durationMs: nowFn() - startedAt, detail: saved.ok ? "saved legacy repo policy" : (saved.error ?? "failed") });
        const result = await finishConfigMutation(ctx, saved, `${ctx.parsed.envName} 策略配置已保存`, "保存策略失败", { kind: "save", patch: patchToSend });
        const legacyWrittenPath = saved.ok ? (saved.repoPath ?? saved.path ?? undefined) : undefined;
        return {
          result,
          writtenHash: saved.ok && typeof saved.hash === "string" && saved.hash.trim() ? saved.hash : null,
          ...(legacyWrittenPath !== undefined ? { writtenPath: legacyWrittenPath } : {}),
          ...(saved.conflict ? { conflict: true } : {}),
        };
      }
      const startedAt = nowFn();
      const saved: RemoteConfigMutationResult = ctx.parsed.kind === "local"
        ? saveLocalScopedPolicyPatch({ scope: ctx.scope, repoRoot: ctx.repoRoot, patch, ...(expectHash !== undefined ? { expectHash } : {}), ...(ctx.scope === "repo" && expectPath !== undefined ? { expectPath } : {}) })
        : await saveRemotePolicyPatch(ctx.parsed.envName, ctx.repoRoot, patch, effectiveRemoteOps, { ...(reqScope ? { scope: ctx.scope } : {}), ...(expectHash !== undefined ? { expectHash } : {}), ...(ctx.scope === "repo" && expectPath !== undefined ? { expectPath } : {}) });
      logDiag({ level: saved.ok ? "info" : "error", event: "v1.config.save", hostId: ctx.targetHost, durationMs: nowFn() - startedAt, detail: saved.ok ? `saved ${ctx.scope} policy` : (saved.error ?? "failed") });
      const okMsg = ctx.scope === "global" ? "全局默认策略已保存" : ctx.parsed.kind === "local" ? "策略配置已保存到 .owlgate/policy.yaml" : `${ctx.parsed.envName} 策略配置已保存`;
      const result = await finishConfigMutation(ctx, saved, okMsg, "保存策略失败", { kind: "save", patch });
      // Chain ONLY from the hash/path returned by the write itself; never read from a later snapshot refresh
      // that may reflect an intervening external editor.
      const resolvedHash =
        saved.ok && typeof saved.hash === "string" && saved.hash.trim() ? saved.hash : null;
      const resolvedPath =
        saved.ok && ctx.scope === "repo" ? (saved.repoPath ?? saved.path ?? undefined) : undefined;
      return {
        result,
        writtenHash: resolvedHash,
        ...(resolvedPath !== undefined ? { writtenPath: resolvedPath } : {}),
        ...(saved.conflict ? { conflict: true } : {}),
      };
    };

    orca.panels.handle<{ readonly hostId?: string; readonly scope?: PolicyScope; readonly repoRoot?: string | null }, V1ConfigShowResponse>("v1.config.show", async (req) => {
      const ctx = await resolveConfigContext(req);
      const res = await loadScopedPolicyForHost(ctx.targetHost, ctx.parsed, ctx.scope, ctx.repoRoot);
      if (ctx.scope === "repo") {
        recordRepoOverrideFromPolicy(ctx.targetHost, ctx.repoRoot, res.policy);
        if (res.ok && ctx.repoRoot && res.policy.source !== "error") {
          lastScopedPolicyByHostRepo.set(`${ctx.targetHost}\0${ctx.repoRoot}`, res.policy);
        }
      }
      const h = ctx.scope === "global" ? res.policy.hashes?.global : res.policy.hashes?.repo;
      if (res.ok && h) getConfigWriteLane(configLaneKey(ctx.targetHost, ctx.scope, ctx.repoRoot)).latestKnownHash = h;
      return { ok: res.ok && res.policy.source !== "error", scope: ctx.scope, policy: res.policy, ...(res.policy.error ? { error: res.policy.error } : {}) };
    });

    orca.panels.handle<{ readonly hostId?: string; readonly scope?: PolicyScope; readonly repoRoot?: string | null; readonly expectHash?: string; readonly expectPath?: string; readonly patch: PolicySavePatch }, V1ActionResult>("v1.config.save", async (req) => {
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

    orca.panels.handle<{ readonly hostId?: string; readonly scope?: PolicyScope; readonly repoRoot?: string | null; readonly keys: readonly string[]; readonly expectHash?: string; readonly expectPath?: string }, V1ActionResult>("v1.config.unset", async (req) => {
      const ctx = await resolveConfigContext(req);
      if (ctx.scope === "repo" && !ctx.repoRoot) return { ok: false, error: "请先选择一个仓库工作区。" };
      if (!Array.isArray(req?.keys) || req.keys.length === 0) return { ok: false, error: "未指定要恢复继承的字段。" };
      const legacyVer = legacyRemoteCliVersion(ctx.targetHost, ctx.parsed);
      if (ctx.parsed.kind === "paired" && legacyVer) return { ok: false, error: legacyLayeredErr(ctx.parsed.envName, legacyVer) };
      const laneKey = configLaneKey(ctx.targetHost, ctx.scope, ctx.repoRoot);
      await waitConfigLaneIdle(laneKey);
      const res: RemoteConfigMutationResult = ctx.parsed.kind === "local"
        ? unsetLocalPolicyKeys({ scope: ctx.scope, repoRoot: ctx.repoRoot, keys: req.keys, ...(req.expectHash !== undefined ? { expectHash: req.expectHash } : {}), ...(ctx.scope === "repo" && req.expectPath !== undefined ? { expectPath: req.expectPath } : {}) })
        : await unsetRemotePolicyKeys(ctx.parsed.envName, ctx.scope, ctx.repoRoot, req.keys, req.expectHash, effectiveRemoteOps, ctx.scope === "repo" ? req.expectPath : undefined);
      const result = await finishConfigMutation(ctx, res, "已恢复继承全局设置", "恢复继承失败", { kind: "unset", keys: req.keys });
      if (res.ok) {
        const nextHash =
          res.hash ??
          (ctx.scope === "global" ? result.policy?.hashes?.global : result.policy?.hashes?.repo) ??
          null;
        getConfigWriteLane(laneKey).latestKnownHash = nextHash;
      }
      return result;
    });

    orca.panels.handle<{ readonly hostId?: string; readonly repoRoot?: string | null; readonly keys: readonly string[]; readonly expectRepoHash?: string; readonly expectGlobalHash?: string; readonly expectRepoPath?: string }, V1ActionResult>("v1.config.promote", async (req) => {
      const ctx = await resolveConfigContext({ ...req, scope: "repo" });
      if (!ctx.repoRoot) return { ok: false, error: "请先选择一个仓库工作区。" };
      if (!Array.isArray(req?.keys) || req.keys.length === 0) return { ok: false, error: "未指定要设为全局默认的字段。" };
      const legacyVer = legacyRemoteCliVersion(ctx.targetHost, ctx.parsed);
      if (ctx.parsed.kind === "paired" && legacyVer) return { ok: false, error: legacyLayeredErr(ctx.parsed.envName, legacyVer) };
      const repoLaneKey = configLaneKey(ctx.targetHost, "repo", ctx.repoRoot);
      const globalLaneKey = configLaneKey(ctx.targetHost, "global", null);
      await Promise.all([waitConfigLaneIdle(repoLaneKey), waitConfigLaneIdle(globalLaneKey)]);
      const res: RemoteConfigMutationResult = ctx.parsed.kind === "local"
        ? promoteLocalPolicyKeys({ repoRoot: ctx.repoRoot, keys: req.keys, ...(req.expectRepoHash !== undefined ? { expectRepoHash: req.expectRepoHash } : {}), ...(req.expectGlobalHash !== undefined ? { expectGlobalHash: req.expectGlobalHash } : {}), ...(req.expectRepoPath !== undefined ? { expectRepoPath: req.expectRepoPath } : {}) })
        : await promoteRemotePolicyKeys(ctx.parsed.envName, ctx.repoRoot, req.keys, { ...(req.expectRepoHash !== undefined ? { repo: req.expectRepoHash } : {}), ...(req.expectGlobalHash !== undefined ? { global: req.expectGlobalHash } : {}), ...(req.expectRepoPath !== undefined ? { repoPath: req.expectRepoPath } : {}) }, effectiveRemoteOps);
      const result = await finishConfigMutation(ctx, res, "已设为全局默认并清理仓库覆盖", "设为全局默认失败", { kind: "promote", keys: req.keys });
      if (res.ok) {
        const nextRepoHash = res.repoHash !== undefined ? (res.repoHash || null) : (result.policy?.hashes?.repo ?? null);
        const nextGlobalHash = res.globalHash !== undefined ? (res.globalHash || null) : (result.policy?.hashes?.global ?? null);
        getConfigWriteLane(repoLaneKey).latestKnownHash = nextRepoHash;
        getConfigWriteLane(globalLaneKey).latestKnownHash = nextGlobalHash;
      }
      return result;
    });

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

    orca.panels.handle<
      { readonly hostId?: string; readonly mode: "online" | "resting"; readonly repoRoot?: string | null },
      V1ActionResult
    >("v1.presence.set", async (req) => {
      const targetHost = toHostKey(req?.hostId ?? activeHostId);
      const mode = req?.mode === "resting" ? "resting" : "online";
      const parsed = parseHostKey(targetHost);
      if (parsed.kind === "local") {
        const store = new SqliteV1Store(deps.v1DbPath ?? defaultV1DbPath());
        try {
          store.setSetting("presence", mode);
        } finally {
          store.close();
        }
        const snapshot = await buildSnapshotForHost({
          hostId: targetHost,
          ...(req?.repoRoot !== undefined ? { repoRoot: req.repoRoot } : {}),
          force: true,
        });
        syncHostSwitchInRepoCaches(targetHost, { presence: mode }, snapshot.refreshedAt);
        orca.panels.post("v1.snapshot.updated", snapshot);
        return {
          ok: true,
          message: mode === "resting" ? "已切为休息托管" : "已切回在线模式",
          snapshot,
        };
      }

      let lane = presenceWriteLanes.get(targetHost);
      if (!lane) {
        lane = { inFlight: false };
        presenceWriteLanes.set(targetHost, lane);
      }
      if (lane.inFlight) {
        return new Promise<V1ActionResult>((resolve) => {
          if (lane!.pending) {
            lane!.pending.mode = mode;
            if (req?.repoRoot !== undefined) lane!.pending.repoRoot = req.repoRoot;
            lane!.pending.resolves.push(resolve);
          } else {
            lane!.pending = {
              mode,
              ...(req?.repoRoot !== undefined ? { repoRoot: req.repoRoot } : {}),
              resolves: [resolve],
            };
          }
        });
      }

      const executePresence = async (targetMode: "online" | "resting"): Promise<V1ActionResult> => {
        if (!cacheHydrated) await ensureCacheHydrated();
        await ensurePairedHostIdentity(parsed);
        const res = await setRemotePresence(parsed.envName, targetMode, effectiveRemoteOps);
        if (!res.ok) return { ok: false, error: res.error ?? "切换托管状态失败" };
        const updatedSnap = applyInPlaceSwitchSnapshot(targetHost, { presence: targetMode });
        return {
          ok: true,
          message: targetMode === "resting" ? "已切为休息托管" : "已切回在线模式",
          ...(updatedSnap ? { snapshot: updatedSnap } : {}),
        };
      };

      lane.inFlight = true;
      let firstResult: V1ActionResult;
      try {
        firstResult = await executePresence(mode);
        let lastAppliedMode: "online" | "resting" | null = firstResult.ok ? mode : null;
        let lastResult = firstResult;
        while (lane.pending) {
          const pending = lane.pending;
          lane.pending = undefined;
          if (lastAppliedMode === pending.mode) {
            for (const r of pending.resolves) r(lastResult);
            continue;
          }
          const nextRes = await executePresence(pending.mode);
          if (nextRes.ok) lastAppliedMode = pending.mode;
          lastResult = nextRes;
          for (const r of pending.resolves) r(nextRes);
        }
      } finally {
        lane.inFlight = false;
      }
      return firstResult;
    });

    orca.panels.handle<
      { readonly hostId?: string; readonly paused: boolean; readonly repoRoot?: string | null },
      V1ActionResult
    >("v1.pause.set", async (req) => {
      const targetHost = toHostKey(req?.hostId ?? activeHostId);
      const paused = Boolean(req?.paused);
      const parsed = parseHostKey(targetHost);
      if (parsed.kind === "local") {
        const store = new SqliteV1Store(deps.v1DbPath ?? defaultV1DbPath());
        try {
          store.setSetting("paused", paused ? "1" : "0");
        } finally {
          store.close();
        }
        const snapshot = await buildSnapshotForHost({
          hostId: targetHost,
          ...(req?.repoRoot !== undefined ? { repoRoot: req.repoRoot } : {}),
          force: true,
        });
        syncHostSwitchInRepoCaches(targetHost, { paused }, snapshot.refreshedAt);
        orca.panels.post("v1.snapshot.updated", snapshot);
        return {
          ok: true,
          message: paused ? "已暂停新的审查与 Oracle 派发" : "已恢复审查与 Oracle 派发",
          snapshot,
        };
      }

      let lane = pauseWriteLanes.get(targetHost);
      if (!lane) {
        lane = { inFlight: false };
        pauseWriteLanes.set(targetHost, lane);
      }
      if (lane.inFlight) {
        return new Promise<V1ActionResult>((resolve) => {
          if (lane!.pending) {
            lane!.pending.paused = paused;
            if (req?.repoRoot !== undefined) lane!.pending.repoRoot = req.repoRoot;
            lane!.pending.resolves.push(resolve);
          } else {
            lane!.pending = {
              paused,
              ...(req?.repoRoot !== undefined ? { repoRoot: req.repoRoot } : {}),
              resolves: [resolve],
            };
          }
        });
      }

      const executePause = async (targetPaused: boolean): Promise<V1ActionResult> => {
        if (!cacheHydrated) await ensureCacheHydrated();
        await ensurePairedHostIdentity(parsed);
        const res = await setRemotePaused(parsed.envName, targetPaused, effectiveRemoteOps);
        if (!res.ok) return { ok: false, error: res.error ?? "切换暂停状态失败" };
        const updatedSnap = applyInPlaceSwitchSnapshot(targetHost, { paused: targetPaused });
        return {
          ok: true,
          message: targetPaused ? "已暂停新的审查与 Oracle 派发" : "已恢复审查与 Oracle 派发",
          ...(updatedSnap ? { snapshot: updatedSnap } : {}),
        };
      };

      lane.inFlight = true;
      let firstResult: V1ActionResult;
      try {
        firstResult = await executePause(paused);
        let lastAppliedPaused: boolean | null = firstResult.ok ? paused : null;
        let lastResult = firstResult;
        while (lane.pending) {
          const pending = lane.pending;
          lane.pending = undefined;
          if (lastAppliedPaused === pending.paused) {
            for (const r of pending.resolves) r(lastResult);
            continue;
          }
          const nextRes = await executePause(pending.paused);
          if (nextRes.ok) lastAppliedPaused = pending.paused;
          lastResult = nextRes;
          for (const r of pending.resolves) r(nextRes);
        }
      } finally {
        lane.inFlight = false;
      }
      return firstResult;
    });

    orca.panels.handle<{ readonly hostId?: string }, V1GuidanceStatusResponse>(
      "v1.guidance.status",
      async (req) => {
        const targetHost = toHostKey(req?.hostId ?? activeHostId);
        const parsed = parseHostKey(targetHost);
        if (parsed.kind === "local") {
          try {
            const status = buildGuidanceStatus({
              ...(deps.v1DbPath ? { v1DbPath: deps.v1DbPath } : {}),
            });
            return { ok: true, hostId: targetHost, status };
          } catch (err) {
            return {
              ok: false,
              hostId: targetHost,
              error: err instanceof Error ? err.message : "读取本机自动提醒状态失败",
            };
          }
        }
        await ensurePairedHostIdentity(parsed);
        const remote = await loadRemoteGuidanceStatus(parsed.envName, effectiveRemoteOps);
        return {
          ok: remote.ok,
          hostId: targetHost,
          ...(remote.status ? { status: remote.status } : {}),
          ...(remote.error ? { error: remote.error } : {}),
        };
      },
    );

    orca.panels.handle<
      { readonly hostId?: string; readonly action: "install" | "uninstall" | "on" | "off"; readonly agent?: string },
      V1GuidanceActionResponse
    >("v1.guidance.action", async (req) => {
      const targetHost = toHostKey(req?.hostId ?? activeHostId);
      const action = req?.action;
      const agent = typeof req?.agent === "string" && req.agent.trim() ? req.agent.trim() : undefined;
      if (action !== "install" && action !== "uninstall" && action !== "on" && action !== "off") {
        return { ok: false, hostId: targetHost, error: "无效的自动提醒操作" };
      }
      const parsed = parseHostKey(targetHost);
      const okLabels: Readonly<Record<typeof action, string>> = {
        install: agent ? `已为 ${agent} 安装自动提醒钩子` : "已安装自动提醒钩子",
        uninstall: agent ? `已移除 ${agent} 自动提醒钩子` : "已移除自动提醒钩子",
        on: "已开启自动提醒",
        off: "已关闭自动提醒",
      };
      if (parsed.kind === "local") {
        try {
          const argv = ["guidance", action, ...(agent ? ["--agent", agent] : [])];
          const res = await handleGuidance(parseCliArgs(argv), {
            cwd: process.cwd(),
            ...(deps.v1DbPath ? { v1DbPath: deps.v1DbPath } : {}),
          });
          if (res.exitCode !== 0 || !res.output.ok) {
            return {
              ok: false,
              hostId: targetHost,
              error: res.output.error?.message ?? "更新自动提醒配置失败",
            };
          }
          const status = buildGuidanceStatus({
            ...(deps.v1DbPath ? { v1DbPath: deps.v1DbPath } : {}),
          });
          const warnings = res.output.warnings ?? [];
          const data = res.output.data as Record<string, unknown> | undefined;
          return {
            ok: true,
            hostId: targetHost,
            status,
            message: guidanceActionMessage(okLabels[action], parseCodexTrustReceipt(data?.["codexTrust"]), warnings),
            ...(warnings.length > 0 ? { warnings } : {}),
          };
        } catch (err) {
          return {
            ok: false,
            hostId: targetHost,
            error: err instanceof Error ? err.message : "更新自动提醒配置失败",
          };
        }
      }
      await ensurePairedHostIdentity(parsed);
      const remote = await runRemoteGuidanceAction(parsed.envName, action, agent, effectiveRemoteOps);
      if (!remote.ok) {
        return { ok: false, hostId: targetHost, error: remote.error ?? "远端更新自动提醒失败" };
      }
      const warnings = remote.warnings ?? [];
      return {
        ok: true,
        hostId: targetHost,
        ...(remote.status ? { status: remote.status } : {}),
        message: guidanceActionMessage(okLabels[action], remote.codexTrust ?? null, warnings),
        ...(warnings.length > 0 ? { warnings } : {}),
      };
    });

    orca.panels.handle<
      { readonly hostId?: string; readonly reinstall?: boolean; readonly repoRoot?: string | null },
      V1ActionResult
    >("v1.installCli", async (req) => {
      const targetHost = toHostKey(req?.hostId ?? activeHostId);
      const parsed = parseHostKey(targetHost);
      const startedAt = Date.now();
      if (parsed.kind === "local") {
        const installed = installLocalCliFn();
        logDiag({
          level: installed.installedPath ? "info" : "error",
          event: "v1.installCli",
          hostId: "local",
          durationMs: Date.now() - startedAt,
          detail: installed.installedPath
            ? `local cli ready at ${installed.installedPath}`
            : (installed.error ?? "install failed"),
        });
        if (!installed.installedPath) {
          return { ok: false, error: installed.error ?? "本机 CLI 安装失败" };
        }
        const snapshot = await buildSnapshotForHost({
          hostId: "local",
          ...(req?.repoRoot !== undefined ? { repoRoot: req.repoRoot } : {}),
          force: true,
        });
        return {
          ok: true,
          message: installed.preserved
            ? `已保留现有的非插件管理 CLI（${installed.installedPath}），未覆盖`
            : `本机 CLI 已就绪（${installed.installedPath}）`,
          snapshot,
        };
      }

      const res = await installRemoteCli(parsed.envName, effectiveRemoteOps);
      logDiag({
        level: res.ok ? "info" : "error",
        event: "v1.installCli",
        hostId: targetHost,
        durationMs: Date.now() - startedAt,
        detail: `v${PLUGIN_VERSION}: ${res.message}`,
      });
      if (!res.ok) return { ok: false, error: res.message };
      // If install took most of the 120s panel RPC budget, return the committed install result
      // immediately and push the refreshed snapshot asynchronously so the panel never times out.
      if (Date.now() - startedAt >= 85_000) {
        void buildSnapshotForHost({
          hostId: targetHost,
          ...(req?.repoRoot !== undefined ? { repoRoot: req.repoRoot } : {}),
          force: true,
        })
          .then((snapshot) => orca.panels.post("v1.snapshot.updated", snapshot))
          .catch(() => {});
        return { ok: true, message: res.message };
      }
      const snapshot = await buildSnapshotForHost({
        hostId: targetHost,
        ...(req?.repoRoot !== undefined ? { repoRoot: req.repoRoot } : {}),
        force: true,
      });
      orca.panels.post("v1.snapshot.updated", snapshot);
      return { ok: true, message: res.message, snapshot };
    });

    orca.panels.handle<{ readonly hostId?: string; readonly repoRoot?: string | null }, V1CheckUpdateResponse>(
      "v1.checkUpdate",
      async (req) => {
        const targetHost = toHostKey(req?.hostId ?? activeHostId);
        const startedAt = Date.now();
        const latestRes = await fetchLatestTagFn();
        const parsedLatest = latestRes.ok && latestRes.tag ? normalizeVersion(latestRes.tag) : null;
        if (parsedLatest) latestRemoteVersion = parsedLatest;
        const snapshot = await buildSnapshotForHost({
          hostId: targetHost,
          ...(req?.repoRoot !== undefined ? { repoRoot: req.repoRoot } : {}),
          force: true,
        });
        const latestVersion =
          latestRemoteVersion && compareSemver(latestRemoteVersion, PLUGIN_VERSION) > 0
            ? latestRemoteVersion
            : PLUGIN_VERSION;
        const currentVersion = snapshot.cliVersion;
        const updateAvailable = Boolean(
          currentVersion && compareSemver(latestVersion, currentVersion) > 0,
        );
        const pluginUpdateAvailable = compareSemver(latestVersion, PLUGIN_VERSION) > 0;
        const message = !latestRes.ok
          ? `检查更新失败：${latestRes.error ?? "网络异常"}`
          : snapshot.cliMissing
            ? `插件内置 CLI v${PLUGIN_VERSION}，当前主机尚未安装 CLI`
            : pluginUpdateAvailable
              ? `发现新版本 v${latestVersion}（当前插件 v${PLUGIN_VERSION}），请在 Orca 插件管理中更新插件后同步 CLI`
              : updateAvailable
                ? `发现可同步的内置 CLI v${PLUGIN_VERSION}（当前 v${currentVersion}）`
                : `当前已是最新版本（v${currentVersion ?? PLUGIN_VERSION}）`;
        logDiag({
          level: latestRes.ok ? "info" : "warn",
          event: "v1.checkUpdate",
          hostId: targetHost,
          durationMs: Date.now() - startedAt,
          detail: `latest=${latestVersion} current=${currentVersion ?? "missing"} updateAvailable=${String(updateAvailable)}${latestRes.error ? ` err=${latestRes.error}` : ""}`,
        });
        return {
          ok: latestRes.ok,
          latestVersion,
          currentVersion,
          updateAvailable,
          message,
          snapshot,
        };
      },
    );

    orca.panels.handle<{ readonly hostId?: string }, V1DiagnosticsListResponse>(
      "diagnostics.list",
      async (req) => {
        await ensureDiagHydrated();
        const targetHost = toHostKey(req?.hostId ?? activeHostId);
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
      },
    );

    orca.panels.handle<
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

    orca.panels.handle<{ readonly text?: string }, { readonly ok: boolean }>(
      "diagnostics.copy",
      async (req) => {
        const text = typeof req?.text === "string" ? req.text : "";
        if (!text || text.length > DIAG_COPY_MAX_CHARS) return { ok: false };
        return { ok: await copyClipboardFn(redactSecrets(text)) };
      },
    );

    orca.panels.handle<{ readonly hostId?: string; readonly text?: string }, V1DiagnosticsExportResponse>(
      "diagnostics.export",
      async (req) => {
        await ensureDiagHydrated();
        try {
          const targetHost = toHostKey(req?.hostId ?? activeHostId);
          const snap = lastSnapshotByHost.get(targetHost) ?? null;
          const entries = diagBuffer.list().filter((e) => !e.hostId || e.hostId === targetHost);
          const content =
            typeof req?.text === "string" && req.text.trim().length > 0
              ? redactSecrets(req.text)
              : formatDiagnosticReport({
                  generatedAt: new Date().toISOString(),
                  pluginVersion: PLUGIN_VERSION,
                  platform: process.platform,
                  nodeVersion: process.version,
                  activeHostId: targetHost,
                  cliVersion: snap?.cliVersion ?? null,
                  localCliPath:
                    snap?.localCliPath ?? (targetHost === "local" ? resolveLocalCliPath() : null),
                  connection: snap?.connection ?? describeHostConnection(targetHost),
                  hostsSummary: (snap?.hosts ?? []).map((h) => `${h.label}(${h.stale ? "stale" : "ok"})`).join(", "),
                  entries,
                });
          const logsDir =
            deps.exportLogsDir ?? join(homedir(), ".local", "state", "owlgate", "logs");
          mkdirSync(logsDir, { recursive: true });
          const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
          const filePath = join(logsDir, `owlgate-diag-${stamp}.log`);
          writeFileSync(filePath, content, "utf8");
          logDiag({
            level: "info",
            event: "diagnostics.export",
            hostId: targetHost,
            detail: `exported to ${filePath}`,
          });
          return { ok: true, path: filePath };
        } catch (err) {
          return { ok: false, error: err instanceof Error ? err.message : String(err) };
        }
      },
    );

    orca.panels.handle<{ readonly hostId?: string }, { readonly ok: boolean }>(
      "diagnostics.clear",
      async (req) => {
        await ensureDiagHydrated();
        if (req?.hostId) diagBuffer.clearHost(req.hostId);
        else diagBuffer.clear();
        void orca.storage.set(DIAG_LOGS_STORAGE_KEY, diagBuffer.list()).catch(() => {});
        return { ok: true };
      },
    );

    orca.panels.handle<V1JumpRequest & { readonly hostId?: string }, V1JumpResult>(
      "v1.jump",
      async (req) => {
        const targetHost = toHostKey(req?.hostId ?? activeHostId);
        const parsed = parseHostKey(targetHost);
        if (parsed.kind === "paired") {
          return {
            ok: false,
            mode: "workspace_fallback",
            message: `远端主机 ${parsed.envName} 的会话请在对应 Orca 远程工作区中查看。`,
          };
        }
        return jumpToV1Session(orca, req);
      },
    );

    orca.panels.handle<{ readonly hostId?: string; readonly repoRoot?: string }, PolicyTestView>(
      "v1.policyTest",
      async (req) => {
        const targetHost = toHostKey(req?.hostId ?? activeHostId);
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
        const cachedModels = modelCacheByHost.get("local");
        const freshModels =
          cachedModels && cachedModels.ttlMs > 0 && nowFn() - cachedModels.atMs < cachedModels.ttlMs
            ? cachedModels.models
            : undefined;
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
                  .filter((a) => {
                    if (typeof a?.agent !== "string" || a.agent.trim().length === 0) return false;
                    if (a.workspaceId && a.workspaceId !== targetWsId) return false;
                    if (a.worktreePath && a.worktreePath !== repoRoot) return false;
                    return true;
                  })
                  .map((a) => ({ agent: a.agent!.trim(), ...(a.state ? { state: a.state } : {}) }));
                if (mapped.length > 0) return mapped;
              } catch {
              }
            }
            return listWorktreeAgentsAsync(repoRoot ? `path:${repoRoot}` : "current");
          },
        });
      },
    );

    let workspaceChangedSeq = 0;
    orca.events?.on("agent.status.changed", pushSnapshotUpdate);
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
      if (wsHost.workspaceId) {
        orca.panels.post("v1.workspaceHost.changed", wsHost);
      }
      if (wsHost.hostId === "local" && activeHostId === "local") {
        await pushSnapshotUpdate();
      }
    });
  };
}

export async function deactivate(): Promise<void> {
  await clearSyncTerminals({ deactivate: true });
}

export default createPluginWorker();
