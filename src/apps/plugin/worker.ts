import { existsSync, mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type {
  OrcaAgentStatusChangedEvent, OrcaToolBeforeEvent, OrcaWorkerApi, OrcaWorkspaceChangedEvent,
  OrcaWorkspaceContext, OrcaWorkspaceCreatedEvent, OrcaWorkspaceRemovedEvent,
} from "orca/worker";
import { loadPolicy } from "../../adapters/fs/policy.js";
import { createStarterRubricFile } from "../../adapters/fs/rubrics.js";
import { parseRepoSlugFromUrl, resolveOriginUrl, resolvePrimaryRepoName, resolveRepoRoot } from "../../adapters/git/index.js";
import { runDelegationScriptProbe } from "../../adapters/probe/index.js";
import { defaultV1DbPath, SqliteV1Store } from "../../adapters/sqlite/store.js";
import { OrcaCliPort } from "../../adapters/orca-cli/index.js";
import type { OrcaAgentQuotaSnapshot } from "../../ports/orca.js";
import { resolveDelegationConfig } from "../../kernel/delegation.js";
import { parseCodexTrustReceipt, type CodexTrustReceipt } from "../../kernel/guidance.js";
import { isWorktreeBadgeStyle, stripManagedWorktreeBadgePrefix, type WorktreeBadgeConfig, type WorktreeBadgeStyle } from "../../kernel/worktree-badge.js";
import { parseCliArgs } from "../cli/args.js";
import { handleDecideReview } from "../cli/commands/delegation-cmd.js";
import { buildGuidanceStatus, checkGateInitiationWithDb, handleGuidance } from "../cli/commands/guidance-cmd.js";
import { grantBoundedDelegationLease, revokeBoundedDelegationLeases } from "../shared/delegation-state.js";
import { loadWorktreeBadgeConfig, reconcileWorktreeBadges, refreshActiveWorktreeBadgesForStyle, saveWorktreeBadgeConfig } from "../cli/worktree-badge-service.js";
import { DiagnosticRingBuffer, formatDiagnosticReport, HostTimingTracker, redactSecrets, type DiagnosticLogEntry } from "./diagnostics.js";
import { deriveStatusBarUpdate, normalizeFindingPathForEditor, supportsHostApiMinor } from "./host-capabilities.js";
import { hostKeyLabel, parseHostKey, toHostKey } from "./host-key.js";
import { evaluateToolBeforeHook } from "./hook.js";
import { detectRuntimeLocale, isLocalePreference, isSupportedLocale, m, resolveLocale, type LocalePreference, type SupportedLocale } from "./i18n/index.js";
import {
  activateSyncTerminals, clearSyncTerminals, compareSemver, copyToSystemClipboard, discoverOrcaCliHostsAsync,
  ensureLocalCliAutoInstalled, fetchLatestReleaseTag, invalidateHostApiWorkspaceCache, invalidatePairedEnvRepos, jumpPairedEnvViaCli,
  listInstalledOrcaAgentsAsync, listModelsViaOrca, listPairedEnvWorktreesAsync, listWorktreeAgentsAsync,
  normalizeVersion, normRepoPathKey, PLUGIN_VERSION, repairStaleManagedLocalCliShim, resolveLocalCliPath,
  type ModelOptionView, type OrcaCliHostEntry, type PairedEnvWorktreeEntry,
} from "./orca-env.js";
import { loadLocalScopedPolicy, parsePolicyObject, promoteLocalPolicyKeys, sanitizePolicySummaryView, saveLocalScopedPolicyPatch, unsetLocalPolicyKeys, type PolicyScope } from "./policy-scope-store.js";
import {
  buildPairedEnvSnapshot, defaultRunRemote, formatDecisionReviewOutcome, grantRemoteDelegationLease, installRemoteCli, loadRemoteGuidanceStatus, loadRemoteQuotas, loadRemoteScopedPolicy,
  promoteRemotePolicyKeys, reviewRemoteDelegationDecision, revokeRemoteDelegationLease, runRemoteGuidanceAction, runRemotePolicyTest, saveRemotePolicyPatch, setRemotePaused,
  setRemoteWorktreeBadge, testRemoteDelegationScript, unsetRemotePolicyKeys, type RemoteConfigMutationResult, type RemoteHostOps,
} from "./remote-host-service.js";
import {
  buildV1PanelSnapshot, emptyPolicySummary, jumpToV1Session, policyHasRepoOverride, runV1PolicyTest,
  type GuidanceStatusPayload, type HostOptionView, type PolicyAgentQuotaRuleView, type PolicyFieldSource, type PolicySavePatch, type PolicySummaryView,
  type PolicyTestView, type V1ActionResult, type V1CheckUpdateResponse, type V1ConfigShowResponse, type V1DelegationLeaseActionResult, type V1DelegationTestScriptResponse,
  type V1DiagnosticsExportResponse, type V1DiagnosticsListResponse, type V1GuidanceActionResponse,
  type V1GuidanceStatusResponse, type V1JumpRequest, type V1JumpResult, type V1ModelsListResponse,
  type V1OpenFileRequest, type V1OpenFileResponse, type V1PanelSnapshot, type V1PingResult, type V1QuotasListResponse, type V1WorkspaceHostResponse,
} from "./v1-panel-service.js";
import { extractPathFromWorktreeId, extractRepoIdFromWorktreeId, normalizeWorktreePath } from "./worktree-path.js";

const STORAGE = {
  activeHost: "activeHost", locale: "locale:v1", diagLogs: "diagnosticLogs", snapshot: "snapshotCache:v1",
  model: "modelCache:v1", scopedPolicy: "scopedPolicyCache:v1", guidance: "guidanceCache:v1", wtIndex: "worktreeHostIndex:v1",
} as const;
const GLOBAL_SCOPE_KEY = "__global__";
const MAX_PERSISTED_HOSTS = 12, MAX_SCOPED_REPOS = 10, MAX_PERSISTED_PIPELINES = 50, DIAG_COPY_MAX_CHARS = 256_000;
const MODEL_TTL_MS = 600_000, GUIDANCE_TTL_MS = 600_000, QUOTA_TTL_MS = 120_000, POLICY_TEST_TTL_MS = 30_000, AGENT_DEBOUNCE_MS = 500, WORKSPACE_INDEX_REFRESH_DEBOUNCE_MS = 200, DIAG_FLUSH_MS = 1_000, REMOTE_BG_STATUS_COOLDOWN_MS = 5_000;
const MAX_LIVE_TERMINAL_ENTRIES = 200;
const FAIL_COOLDOWN_MS = 10_000, MAX_FAIL_BACKOFF_MS = 300_000;
const REVIEW_FIELDS = ["arbitrate_after", "max_rounds", "rotate_after_rounds", "rotate_after_tokens", "timeout_minutes"] as const;
const LOCAL_AGENT_NAMES: Readonly<Record<string, string>> = { claude: "Claude", codex: "Codex", antigravity: "Antigravity", opencode: "OpenCode", pi: "Pi" };
const activeWorkerCleanups = new Set<() => Promise<void> | void>();

type CachedModelEntry = { readonly atMs: number; readonly ttlMs: number; readonly models: readonly ModelOptionView[]; readonly warnings?: readonly string[]; readonly error?: string };
type CachedScopedPolicy = { readonly policy: PolicySummaryView; readonly fetchedAtMs: number };
type PersistedHostPolicies = { readonly global?: CachedScopedPolicy; readonly repos?: Record<string, CachedScopedPolicy> };
type CachedGuidanceEntry = { readonly atMs: number; readonly status: GuidanceStatusPayload };
type CachedQuotaEntry = { readonly atMs: number; readonly agents: readonly OrcaAgentQuotaSnapshot[]; readonly installedAgents?: readonly string[]; readonly fetchedAt?: string };
type WorktreeHostIndex = { readonly byWorktreeId: Record<string, string>; readonly byRepoId: Record<string, string>; readonly byPath: Record<string, string> };
type GoodSnapEntry = { readonly snap: V1PanelSnapshot; readonly liveAt?: number };
type PendingConfigSave = { patch: PolicySavePatch; readonly reqScope: PolicyScope | undefined; readonly expectHash: string | undefined; readonly expectPath: string | undefined; readonly locale: SupportedLocale; readonly resolveList: Array<(r: V1ActionResult) => void> };
type ConfigWriteLane = { inFlight: boolean; inFlightBaseHash?: string | undefined; latestKnownHash: string | null; pendingSaves: PendingConfigSave[]; idlePromise?: Promise<void> | undefined; resolveIdle?: (() => void) | undefined };
type SwitchWriteLane<T> = { inFlight: boolean; pending?: { value: T; repoRoot?: string | null; readonly resolves: Array<(r: V1ActionResult) => void> } | undefined };
type ConfigMutation = { readonly kind: "save"; readonly patch: PolicySavePatch } | { readonly kind: "unset" | "promote"; readonly keys: readonly string[] };
type ModelsFetchRes = { readonly models: readonly ModelOptionView[]; readonly warnings?: readonly string[]; readonly error?: string };

const CLI_MISSING_WARN_RE = /\bcliMissing\b|\bcli\s+(?:is\s+(?:missing|not\s+(?:installed|found))|not\s+(?:installed|found))\b|\bexecutable\s+(?:is\s+(?:missing|not\s+(?:installed|found))|not\s+(?:installed|found))\b|\bnot\s+installed\b/i;

export function mergeModelCatalogWithCache(
  prevModels: readonly ModelOptionView[],
  nextRes: ModelsFetchRes,
): ModelsFetchRes {
  if (prevModels.length === 0) return nextRes;
  const rawWarnings = nextRes.warnings?.length
    ? nextRes.warnings
    : nextRes.error
      ? nextRes.error.split(";")
      : [];
  if (rawWarnings.length === 0) return nextRes;
  let orcaWarned = false;
  const missingCliAgents = new Set<string>();
  const retryableWarnedAgents = new Set<string>();
  for (const raw of rawWarnings) {
    const match = /^([a-z0-9_-]+)\s*[:：]\s*(.+)$/i.exec(raw.trim());
    if (!match) continue;
    const prefix = match[1]!.toLowerCase();
    const detail = match[2]!.trim();
    if (prefix === "orca") {
      orcaWarned = true;
    } else if (CLI_MISSING_WARN_RE.test(detail)) {
      missingCliAgents.add(prefix);
    } else {
      retryableWarnedAgents.add(prefix);
    }
  }
  if (!orcaWarned && retryableWarnedAgents.size === 0) return nextRes;
  const freshAgents = new Set(nextRes.models.map((m) => m.agent.trim().toLowerCase()).filter(Boolean));
  const carried = prevModels.filter((m) => {
    const agent = m.agent.trim().toLowerCase();
    return Boolean(agent) && !freshAgents.has(agent) && !missingCliAgents.has(agent) && (orcaWarned || retryableWarnedAgents.has(agent));
  });
  if (carried.length === 0) return nextRes;
  return { ...nextRes, models: [...nextRes.models, ...carried] };
}
type ConfigCtxReq = { readonly hostId?: string; readonly scope?: PolicyScope; readonly repoRoot?: string | null; readonly locale?: SupportedLocale };
type ResolvedConfigCtx = { readonly targetHost: string; readonly parsed: ReturnType<typeof parseHostKey>; readonly scope: PolicyScope; readonly repoRoot: string | null };

export interface PluginWorkerDeps {
  readonly v1DbPath?: string;
  readonly discoverHosts?: (opts?: { readonly force?: boolean }) => Promise<{ readonly hosts: readonly OrcaCliHostEntry[]; readonly error?: string }>;
  readonly listModels?: (environment: string | null) => Promise<ModelsFetchRes>;
  readonly listRateLimits?: () => Promise<readonly OrcaAgentQuotaSnapshot[]>;
  readonly listInstalledAgents?: () => Promise<readonly { readonly id: string; readonly name: string }[]>;
  readonly remoteOps?: RemoteHostOps;
  readonly jumpPairedEnv?: (envName: string, req: V1JumpRequest, opts?: { readonly locale?: SupportedLocale }) => Promise<V1JumpResult>;
  readonly installLocalCli?: () => { readonly installedPath: string | null; readonly created: boolean; readonly preserved?: boolean; readonly error?: string };
  readonly repairLocalCliShim?: () => ReturnType<typeof repairStaleManagedLocalCliShim>;
  readonly autoRepairLocalCliShim?: boolean;
  readonly fetchLatestReleaseTag?: () => Promise<{ readonly ok: boolean; readonly tag?: string; readonly error?: string }>;
  readonly copyToClipboard?: (text: string) => Promise<boolean>;
  readonly exportLogsDir?: string;
  readonly now?: () => number;
  readonly existsSync?: (path: string) => boolean;
}

const isObj = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const isValidPolicySummary = (v: unknown): v is PolicySummaryView =>
  isObj(v) && typeof v["source"] === "string" && isObj(v["crossFamily"])
  && typeof v["crossFamily"]["reviewer"] === "string" && typeof v["crossFamily"]["oracle"] === "string"
  && Array.isArray(v["oracleCandidates"]) && Array.isArray(v["reviewerCandidates"]);
const isValidCachedSnap = (s: Partial<V1PanelSnapshot>): s is V1PanelSnapshot =>
  typeof s.hostId === "string" && typeof s.refreshedAt === "string"
  && isValidPolicySummary(s.policy)
  && (s.globalPolicy === undefined || isValidPolicySummary(s.globalPolicy))
  && [s.pipelines, s.hosts, s.repos].every(Array.isArray);
const eachObj = (v: unknown, fn: (k: string, val: Record<string, unknown>) => void): void => {
  if (isObj(v)) for (const [k, x] of Object.entries(v)) if (isObj(x)) fn(k, x);
};
const errText = (err: unknown, fallback?: string): string => (err instanceof Error ? err.message : (fallback ?? String(err)));
const nonEmptyStr = (v: string | null | undefined): string | null => (typeof v === "string" && v.trim() ? v : null);
const canonicalLocalPath = (p: string | null | undefined): string | null => { try { return p ? realpathSync.native(p) : null; } catch { return p ?? null; } };
const unrefTimer = (t: ReturnType<typeof setTimeout>): void => { if (typeof t === "object" && t !== null && "unref" in t) (t as { unref?: () => void }).unref?.(); };
const withLocalStore = <T>(v1DbPath: string | undefined, fn: (store: SqliteV1Store) => T): T => {
  const store = new SqliteV1Store(v1DbPath ?? defaultV1DbPath());
  try { return fn(store); } finally { store.close(); }
};

function flipGuidanceStatusEnabled(prev: GuidanceStatusPayload, enabled: boolean, locale: SupportedLocale = "en"): GuidanceStatusPayload {
  const o = { locale };
  return {
    enabled,
    agents: prev.agents.map((a) =>
      a.state === "active" && !enabled
        ? { ...a, state: "paused_by_switch", reason: m.guidance_reason_paused({}, o), reasonCode: "paused_by_switch", actionHint: m.guidance_action_hint_paused({}, o), actionHintCode: "paused_by_switch" }
        : a.state === "paused_by_switch" && enabled
          ? { ...a, state: "active", reason: m.guidance_reason_active({}, o), reasonCode: "active", actionHint: null, actionHintCode: null }
          : a,
    ),
  };
}

function formatLocalizedCodexTrustReceipt(r: CodexTrustReceipt, locale: SupportedLocale): string[] {
  const o = { locale };
  const lines: string[] = [];
  const allDisabled = r.disabled.length > 0 && r.confirmed.length === 0 && r.unresolved.length === 0 && r.persistedOnly.length === 0;
  if (r.state === "granted") {
    const path = r.configPath ? (locale === "zh-CN" ? `：${r.configPath}` : `: ${r.configPath}`) : "";
    lines.push(m.worker_codex_trust_granted({ path }, o));
  } else if (r.state === "unchanged" && !allDisabled) {
    lines.push(m.worker_codex_trust_unchanged({}, o));
  } else if (r.state === "skipped") {
    lines.push(m.worker_codex_trust_skipped({ reason: r.reason ?? m.worker_codex_trust_unknown_reason({}, o) }, o));
  } else if (r.state === "unconfirmed") {
    lines.push(
      m.worker_codex_trust_unconfirmed({ reason: r.reason ?? m.worker_codex_trust_recheck_failed({}, o) }, o),
      ...r.persistedOnly.map((key) => m.worker_codex_trust_persisted_only({ key }, o)),
      ...r.unresolved.map((key) => m.worker_codex_trust_unresolved({ key }, o)),
    );
  }
  for (const key of r.disabled) lines.push(m.worker_codex_trust_disabled({ key }, o));
  return lines;
}

function formatLocalizedGuidanceActionMessage(
  label: string,
  receipt: CodexTrustReceipt | null,
  warnings: readonly string[],
  locale: SupportedLocale,
): string {
  const sep = locale === "zh-CN" ? "；" : "; ";
  const detail = receipt ? formatLocalizedCodexTrustReceipt(receipt, locale).join(sep) : (warnings[0] ?? "");
  if (!detail) return label;
  return locale === "zh-CN" ? `${label}（${detail}）` : `${label} (${detail})`;
}

function mergePolicySavePatch(base: PolicySavePatch, next: PolicySavePatch): PolicySavePatch {
  const mergedQuotaAgents = base.quota?.agents || next.quota?.agents
    ? { ...(base.quota?.agents ?? {}), ...(next.quota?.agents ?? {}) }
    : undefined;
  return {
    ...base,
    ...(next.review ? { review: { ...(base.review ?? {}), ...next.review } } : {}),
    ...(next.cross_family ? { cross_family: { ...(base.cross_family ?? {}), ...next.cross_family } } : {}),
    ...(next.roles ? { roles: { ...(base.roles ?? {}), ...next.roles } } : {}),
    ...(mergedQuotaAgents ? { quota: { agents: mergedQuotaAgents } } : {}),
  } as PolicySavePatch;
}

function patchedPolicyKeys(patch: PolicySavePatch): string[] {
  const keys: string[] = [];
  if (patch.cross_family?.reviewer !== undefined) keys.push("cross_family.reviewer");
  if (patch.cross_family?.oracle !== undefined) keys.push("cross_family.oracle");
  if (patch.roles?.reviewer !== undefined) keys.push("roles.reviewer");
  if (patch.roles?.oracle !== undefined) keys.push("roles.oracle");
  if (patch.review) for (const k of Object.keys(patch.review)) keys.push(`review.${k}`);
  if (patch.quota?.agents) for (const ag of Object.keys(patch.quota.agents)) keys.push(`quota.agents.${ag}`);
  return keys;
}

function buildHostOptions(entries: readonly OrcaCliHostEntry[], activeHostId: string, locale: SupportedLocale = "en"): HostOptionView[] {
  const out: HostOptionView[] = [], seen = new Set<string>();
  const add = (hostId: string, label: string, kind: "local" | "environment", platform?: string) => {
    if (!seen.has(hostId)) { seen.add(hostId); out.push({ hostId, label, kind, reachable: true, stale: false, ...(platform ? { platform } : {}) }); }
  };
  const local = entries.find((e) => e.hostId === "local");
  add("local", local?.label ?? m.common_local({}, { locale }), "local", local?.platform ?? process.platform);
  for (const e of entries) if (e.hostId !== "local") add(e.hostId, e.label, "environment", e.platform);
  if (activeHostId !== "local") add(activeHostId, hostKeyLabel(activeHostId, locale), "environment");
  return out;
}

function canonicalizeWorkspaceHost(rawHostId: string | null | undefined, entries: readonly OrcaCliHostEntry[]): string | null {
  const raw = (rawHostId ?? "").trim();
  if (!raw || raw === "local") return "local";
  if (raw.startsWith("env:")) {
    const name = raw.slice(4).toLowerCase();
    return entries.find((e) => e.hostId === raw)?.hostId
      ?? entries.find((e) => e.kind === "environment" && e.envName?.toLowerCase() === name)?.hostId ?? raw;
  }
  if (raw.startsWith("ssh:")) {
    const sshName = raw.slice(4).toLowerCase();
    return entries.find((e) => e.kind === "environment" && !e.runtimeId && !e.envId && e.envName?.toLowerCase() === sshName)?.hostId ?? null;
  }
  const idToken = raw.startsWith("runtime:") ? raw.slice(8) : raw;
  return entries.find((e) => e.kind === "environment" && (e.runtimeId === idToken || e.envId === idToken))?.hostId
    ?? entries.find((e) => e.kind === "environment" && e.envName?.toLowerCase() === idToken.toLowerCase())?.hostId ?? null;
}

function mergeGlobalIntoRepoPolicy(repoPol: PolicySummaryView, globalPol: PolicySummaryView): PolicySummaryView | null {
  const prev = repoPol.fieldSources;
  if (!prev || !isValidPolicySummary(repoPol) || !isValidPolicySummary(globalPol)) return null;
  const pick = <T>(k: string, rv: T, gv: T): T => (prev[k] === "repo" ? rv : gv);
  const hasGlobal = Boolean(globalPol.hashes?.global);
  const fieldSources: Record<string, PolicyFieldSource> = {};
  for (const [k, v] of Object.entries(globalPol.fieldSources ?? {})) if (k !== "enforce") fieldSources[k] = v;
  for (const [k, src] of Object.entries(prev)) {
    if (k === "enforce") continue;
    fieldSources[k] = src === "repo" ? "repo" : (globalPol.fieldSources?.[k] ?? (hasGlobal ? "global" : "default"));
  }
  const quotaAgents: Record<string, PolicyAgentQuotaRuleView> = {};
  const allQuotaAgentKeys = new Set([...Object.keys(globalPol.quota?.agents ?? {}), ...Object.keys(repoPol.quota?.agents ?? {})]);
  for (const ag of allQuotaAgentKeys) {
    const key = `quota.agents.${ag}`;
    const chosen = prev[key] === "repo" ? repoPol.quota?.agents?.[ag] : globalPol.quota?.agents?.[ag];
    if (chosen) quotaAgents[ag] = chosen;
  }
  return {
    ...repoPol,
    layers: { global: globalPol.layers?.global ?? null, repo: repoPol.layers?.repo ?? repoPol.path },
    fieldSources,
    hashes: { global: globalPol.hashes?.global ?? null, repo: repoPol.hashes?.repo ?? null },
    crossFamily: {
      reviewer: pick("cross_family.reviewer", repoPol.crossFamily.reviewer, globalPol.crossFamily.reviewer),
      oracle: pick("cross_family.oracle", repoPol.crossFamily.oracle, globalPol.crossFamily.oracle),
    },
    review: Object.fromEntries(REVIEW_FIELDS.map((k) => [k, pick(`review.${k}`, repoPol.review[k], globalPol.review[k])])) as unknown as PolicySummaryView["review"],
    quota: { agents: quotaAgents },
    oracleCandidates: pick("roles.oracle", repoPol.oracleCandidates, globalPol.oracleCandidates),
    reviewerCandidates: pick("roles.reviewer", repoPol.reviewerCandidates, globalPol.reviewerCandidates),
    rules: pick("rules", repoPol.rules, globalPol.rules),
  };
}

function createWorktreeIndex(onPersist: () => void) {
  const workspacePathById = new Map<string, string>(), workspaceHostById = new Map<string, string>();
  const localRepoIdSet = new Set<string>(), byWorktreeId = new Map<string, string>(), pathByWorktreeId = new Map<string, string>();
  const byRepoId = new Map<string, string>(), byPath = new Map<string, string>();
  const pathOwnersByNorm = new Map<string, Set<string>>(), hostPathsTracked = new Map<string, Set<string>>();
  const indexedPairedHosts = new Set<string>(), warmingPairedHosts = new Set<string>(), unresolvedRefreshInFlight = new Map<string, Promise<void>>();

  const replaceHostPaths = (hostId: string, normPaths: readonly string[]): boolean => {
    const prev = hostPathsTracked.get(hostId), nextSet = new Set(normPaths.filter(Boolean));
    if (prev && prev.size === nextSet.size && [...nextSet].every((p) => prev.has(p))) return false;
    if (prev) for (const p of prev) {
      const owners = pathOwnersByNorm.get(p);
      if (owners) { owners.delete(hostId); if (owners.size === 0) pathOwnersByNorm.delete(p); }
    }
    for (const norm of nextSet) (pathOwnersByNorm.get(norm) ?? pathOwnersByNorm.set(norm, new Set()).get(norm)!).add(hostId);
    hostPathsTracked.set(hostId, nextSet);
    byPath.clear();
    for (const [norm, owners] of pathOwnersByNorm) if (owners.size === 1) { const [only] = owners; if (only) byPath.set(norm, only); }
    return true;
  };

  const recordPairedWorktrees = (hostId: string, worktrees: readonly PairedEnvWorktreeEntry[]): void => {
    if (!hostId || hostId === "local" || worktrees.length === 0) return;
    indexedPairedHosts.add(hostId);
    let changed = false;
    const normPaths: string[] = [];
    for (const wt of worktrees) {
      if (wt.id) {
        if (byWorktreeId.get(wt.id) !== hostId) { byWorktreeId.set(wt.id, hostId); changed = true; }
        if (wt.path) pathByWorktreeId.set(wt.id, wt.path);
      }
      for (const repoId of [extractRepoIdFromWorktreeId(wt.id), wt.repoId]) {
        if (repoId && byRepoId.get(repoId) !== hostId) { byRepoId.set(repoId, hostId); changed = true; }
      }
      const norm = normalizeWorktreePath(wt.path);
      if (norm) normPaths.push(norm);
    }
    if (replaceHostPaths(hostId, normPaths) || changed) onPersist();
  };

  const hydrate = (raw: unknown): void => {
    if (!isObj(raw)) return;
    const idx = raw as Partial<WorktreeHostIndex>;
    const seed = (src: unknown, dest: Map<string, string>) => {
      if (!isObj(src)) return;
      for (const [k, v] of Object.entries(src)) {
        if (typeof v !== "string" || !v.trim() || dest.has(k)) continue;
        const hk = toHostKey(v);
        dest.set(k, hk);
        if (hk !== "local") indexedPairedHosts.add(hk);
      }
    };
    seed(idx.byWorktreeId, byWorktreeId);
    seed(idx.byRepoId, byRepoId);
    if (isObj(idx.byPath)) {
      const byHost = new Map<string, string[]>();
      for (const [rawP, v] of Object.entries(idx.byPath)) {
        if (typeof v !== "string" || !v.trim()) continue;
        const hk = toHostKey(v), norm = hk === "local" ? null : normalizeWorktreePath(rawP);
        if (!norm) continue;
        indexedPairedHosts.add(hk);
        (byHost.get(hk) ?? byHost.set(hk, []).get(hk)!).push(norm);
      }
      for (const [hk, paths] of byHost) if (!hostPathsTracked.has(hk)) replaceHostPaths(hk, paths);
    }
  };

  return {
    workspacePathById, workspaceHostById, localRepoIdSet, byWorktreeId, pathByWorktreeId, byRepoId, byPath,
    pathOwnersByNorm, indexedPairedHosts, warmingPairedHosts, unresolvedRefreshInFlight, workspaceLoaded: false,
    replaceHostPaths, recordPairedWorktrees, hydrate,
    toPayload: (): WorktreeHostIndex => ({
      byWorktreeId: Object.fromEntries(byWorktreeId),
      byRepoId: Object.fromEntries(byRepoId),
      byPath: Object.fromEntries([...byPath].filter(([, v]) => v !== "local")),
    }),
  };
}

export function createPluginWorker(deps: PluginWorkerDeps = {}): (orca: OrcaWorkerApi) => void {
  return (orca: OrcaWorkerApi): void => {
    activateSyncTerminals();

    const envIdByName = new Map<string, string>(), runtimeIdByName = new Map<string, string>(), discoveredEnvNames = new Set<string>();
    const knownHostEntryByKey = new Map<string, OrcaCliHostEntry>();
    const repoOverrideByHost = new Map<string, Map<string, boolean>>();
    const selectedRepoByHost = new Map<string, string>(), activeWorkspaceByHost = new Map<string, string>();
    const configWriteLanes = new Map<string, ConfigWriteLane>();
    const pauseWriteLanes = new Map<string, SwitchWriteLane<boolean>>();
    const badgeWriteLanes = new Map<string, SwitchWriteLane<WorktreeBadgeConfig>>();
    const lastRemoteBgRefreshAtByHost = new Map<string, number>();
    const pendingRemoteBgRefreshHosts = new Set<string>();
    const remoteBgRefreshTimers = new Map<string, ReturnType<typeof setTimeout>>();
    const watchedInFlightHosts = new Set<string>();
    const modelCacheByHost = new Map<string, CachedModelEntry>(), guidanceCacheByHost = new Map<string, CachedGuidanceEntry>();
    const lastSnapshotByHost = new Map<string, V1PanelSnapshot>();
    const goodHostSnap = new Map<string, GoodSnapEntry>(), goodRepoSnap = new Map<string, GoodSnapEntry>();
    const lastScopedPolicyByHostRepo = new Map<string, CachedScopedPolicy>();
    const inFlightSnapshot = new Map<string, Promise<V1PanelSnapshot>>(), inFlightModels = new Map<string, Promise<V1ModelsListResponse>>(), inFlightGuidance = new Map<string, Promise<V1GuidanceStatusResponse>>();
    const inFlightPolicyTest = new Map<string, Promise<PolicyTestView>>();
    const policyTestCache = new Map<string, { readonly atMs: number; readonly result: PolicyTestView }>();
    const policyTestCacheGenByHost = new Map<string, number>();
    const hostFetchSeq = new Map<string, number>(), hostPlatformById = new Map<string, string>(), execDiagSeqByHost = new Map<string, number>();
    const hostBackoff = new Map<string, { consecutiveFailures: number; nextRetryAtMs: number; lastError: string; reachableOutdatedCli?: boolean }>();
    const persistChains = new Map<string, Promise<void>>();
    const liveTerminalBySessionId = new Map<string, { readonly terminalId: string; readonly workspaceId?: string }>();
    const diagBuffer = new DiagnosticRingBuffer(150), timingTracker = new HostTimingTracker(20);

    let diagHydrated = false, diagDirty = false, cacheHydrated = false, activeHostExplicitlySet = false;
    let diagFlushTimer: ReturnType<typeof setTimeout> | null = null, agentStatusTimer: ReturnType<typeof setTimeout> | null = null;
    let wsIndexRefreshTimer: ReturnType<typeof setTimeout> | null = null;
    let localAgentsCache: { readonly atMs: number; readonly agents: readonly { readonly id: string; readonly name: string }[]; readonly fromModelCatalog: boolean } | null = null;
    let cacheHydratePromise: Promise<void> | null = null, latestRemoteVersion: string | null = null, activeHostId = "local";
    let lastStatusBarKey = "", lastFocusedWorkspaceId: string | null = null;
    let cachedHostEntries: readonly OrcaCliHostEntry[] = [];

    const nowFn = deps.now ?? Date.now, existsSyncFn = deps.existsSync ?? existsSync;
    const discoverHostsFn = deps.discoverHosts ?? ((opts) => discoverOrcaCliHostsAsync(undefined, opts));
    const listModelsFn = deps.listModels ?? ((env) => listModelsViaOrca(env, undefined, undefined, {
      hostApi: orca.host,
      envId: env ? (envIdByName.get(env.toLowerCase()) ?? null) : null,
      runtimeId: env ? (runtimeIdByName.get(env.toLowerCase()) ?? null) : null,
    }));
    const installLocalCliFn = deps.installLocalCli ?? (() => ensureLocalCliAutoInstalled());
    const repairLocalCliShimFn = deps.repairLocalCliShim ?? (deps.autoRepairLocalCliShim ? () => repairStaleManagedLocalCliShim() : null);
    const listInstalledAgentsFn = deps.listInstalledAgents ?? (() => listInstalledOrcaAgentsAsync());
    const fetchLatestTagFn = deps.fetchLatestReleaseTag ?? (() => fetchLatestReleaseTag());
    const copyClipboardFn = deps.copyToClipboard ?? ((text) => copyToSystemClipboard(text));

    const localDbOpts = deps.v1DbPath ? { v1DbPath: deps.v1DbPath } : {};
    const resolveTargetHost = (hostId?: string) => toHostKey(hostId ?? activeHostId);
    const isFresh = (atMs: number | undefined, ttlMs: number): boolean => atMs !== undefined && nowFn() - atMs >= 0 && nowFn() - atMs < ttlMs;
    const freshMeta = (nowIso: string) => ({ refreshedAt: nowIso, lastSuccessAt: nowIso, dataStale: false, hostError: null as null });
    const latestCliVer = () => (latestRemoteVersion && compareSemver(latestRemoteVersion, PLUGIN_VERSION) > 0 ? latestRemoteVersion : PLUGIN_VERSION);

    let currentLocale: SupportedLocale = detectRuntimeLocale();
    let localeExplicitlySet = false;
    const lo = (locale: SupportedLocale = currentLocale) => ({ locale });
    const reqLocale = (req?: { readonly locale?: string | null }): SupportedLocale =>
      isSupportedLocale(req?.locale) ? req.locale : currentLocale;
    const remoteOpsFor = (locale: SupportedLocale): RemoteHostOps => ({ ...effectiveRemoteOps, locale });

    const syncStatusBar = (snap: V1PanelSnapshot | null): void => {
      if (!orca.host.has?.("statusBar.update")) return;
      const activeWtPath = snap ? (activeWorkspaceByHost.get(snap.hostId) ?? snap.repoRoot) : null;
      const payload = deriveStatusBarUpdate(snap, activeWtPath, currentLocale);
      const key = `${payload.text ?? ""}\0${payload.tone ?? ""}\0${payload.tooltip ?? ""}\0${payload.icon ?? ""}\0${payload.visible ?? ""}`;
      if (key === lastStatusBarKey) return;
      lastStatusBarKey = key;
      void orca.host.call("statusBar.update", payload as unknown as Record<string, unknown>).catch(() => {});
    };

    const setActiveHost = (hostId?: string, repoRoot?: string | null): string => {
      const targetHost = resolveTargetHost(hostId);
      if (hostId !== undefined) activeHostExplicitlySet = true;
      if (targetHost !== activeHostId) {
        const prevHost = activeHostId;
        activeHostId = targetHost;
        pendingRemoteBgRefreshHosts.delete(prevHost);
        const prevTimer = remoteBgRefreshTimers.get(prevHost);
        if (prevTimer !== undefined) { clearTimeout(prevTimer); remoteBgRefreshTimers.delete(prevHost); }
        void orca.storage.set(STORAGE.activeHost, targetHost).catch(() => {});
      }
      if (repoRoot) selectedRepoByHost.set(targetHost, repoRoot);
      syncStatusBar(lastSnapshotByHost.get(targetHost) ?? goodHostSnap.get(targetHost)?.snap ?? null);
      return targetHost;
    };

    const enqueuePersist = (key: string, buildPayload: () => unknown): void => {
      persistChains.set(
        key,
        (persistChains.get(key) ?? Promise.resolve()).then(() => ensureCacheHydrated()).then(() => orca.storage.set(key, buildPayload())).catch(() => {}),
      );
    };

    const boundedRecord = <V, O>(map: Map<string, V>, mapVal: (v: V) => O | null): Record<string, O> => {
      const out: Record<string, O> = {};
      let n = 0;
      for (const [k, v] of map) {
        if (n >= MAX_PERSISTED_HOSTS) break;
        const mapped = mapVal(v);
        if (mapped !== null) { out[k] = mapped; n += 1; }
      }
      return out;
    };

    const persistSnapshotCache = () => enqueuePersist(STORAGE.snapshot, () => boundedRecord(goodHostSnap, ({ snap }) => ({ ...snap, pipelines: snap.pipelines.slice(0, MAX_PERSISTED_PIPELINES) })));
    const persistModelCache = () => enqueuePersist(STORAGE.model, () => boundedRecord(modelCacheByHost, (e) => (e.models.length === 0 && (e.error || e.warnings?.length) ? null : e)));
    const persistGuidanceCache = () => enqueuePersist(STORAGE.guidance, () => boundedRecord(guidanceCacheByHost, (e) => e));
    const scopedPolicyKey = (hostId: string, scope: PolicyScope, repoRoot: string | null): string | null =>
      scope === "global" ? `${hostId}\0${GLOBAL_SCOPE_KEY}` : repoRoot ? `${hostId}\0${repoRoot}` : null;

    const persistScopedPolicyCache = () => enqueuePersist(STORAGE.scopedPolicy, () => {
      const byHost = new Map<string, { global?: CachedScopedPolicy; repos: Array<readonly [string, CachedScopedPolicy]> }>();
      for (const [k, entry] of lastScopedPolicyByHostRepo) {
        const sep = k.indexOf("\0");
        if (sep <= 0) continue;
        const hostId = k.slice(0, sep), scopePart = k.slice(sep + 1);
        let bucket = byHost.get(hostId);
        if (!bucket) { if (byHost.size >= MAX_PERSISTED_HOSTS) continue; byHost.set(hostId, (bucket = { repos: [] })); }
        if (scopePart === GLOBAL_SCOPE_KEY) bucket.global = entry;
        else if (scopePart) bucket.repos.push([scopePart, entry]);
      }
      const out: Record<string, PersistedHostPolicies> = {};
      for (const [hostId, b] of byHost) {
        const repos = Object.fromEntries(b.repos.sort((a, c) => c[1].fetchedAtMs - a[1].fetchedAtMs).slice(0, MAX_SCOPED_REPOS));
        out[hostId] = { ...(b.global ? { global: b.global } : {}), ...(Object.keys(repos).length ? { repos } : {}) };
      }
      return out;
    });

    const storeScopedPolicyCache = (hostId: string, scope: PolicyScope, repoRoot: string | null, policy: PolicySummaryView | undefined, persist = true): void => {
      if (!policy || policy.source === "error") return;
      const key = scopedPolicyKey(hostId, scope, repoRoot);
      if (!key) return;
      lastScopedPolicyByHostRepo.set(key, { policy, fetchedAtMs: nowFn() });
      if (persist) persistScopedPolicyCache();
    };

    const wtIdx = createWorktreeIndex(() => enqueuePersist(STORAGE.wtIndex, () => wtIdx.toPayload()));

    const ensureCacheHydrated = (): Promise<void> =>
      (cacheHydratePromise ??= (async () => {
        try {
          const [storedSnaps, storedModels, storedWtIndex, storedScoped, storedGuidance] = await Promise.all(
            [STORAGE.snapshot, STORAGE.model, STORAGE.wtIndex, STORAGE.scopedPolicy, STORAGE.guidance].map((k) => orca.storage.get(k).catch(() => null)),
          );
          wtIdx.hydrate(storedWtIndex);
          eachObj(storedSnaps, (hostId, raw) => {
            const s = raw as Partial<V1PanelSnapshot>;
            if (!isValidCachedSnap(s)) return;
            const typed: V1PanelSnapshot = {
              ...s,
              policy: sanitizePolicySummaryView(s.policy),
              ...(s.globalPolicy ? { globalPolicy: sanitizePolicySummaryView(s.globalPolicy) } : {}),
              pluginVersion: PLUGIN_VERSION,
              cliUpdateAvailable: Boolean(!s.cliMissing && s.cliVersion && compareSemver(PLUGIN_VERSION, s.cliVersion) > 0),
            };
            if (!lastSnapshotByHost.has(hostId)) lastSnapshotByHost.set(hostId, typed);
            if (!goodHostSnap.has(hostId)) goodHostSnap.set(hostId, { snap: typed });
            if (typed.repoRoot && !goodRepoSnap.has(`${hostId}\0${typed.repoRoot}`)) goodRepoSnap.set(`${hostId}\0${typed.repoRoot}`, { snap: typed });
          });
          eachObj(storedModels, (hostId, raw) => {
            if (modelCacheByHost.has(hostId) || typeof raw["atMs"] !== "number" || !Array.isArray(raw["models"])) return;
            const warnings = Array.isArray(raw["warnings"]) ? raw["warnings"].filter((w): w is string => typeof w === "string") : undefined;
            const error = typeof raw["error"] === "string" ? raw["error"] : undefined;
            modelCacheByHost.set(hostId, {
              atMs: raw["atMs"], ttlMs: typeof raw["ttlMs"] === "number" ? raw["ttlMs"] : MODEL_TTL_MS,
              models: raw["models"] as readonly ModelOptionView[], ...(warnings?.length ? { warnings } : {}), ...(error ? { error } : {}),
            });
          });
          const isValidScoped = (v: unknown): v is CachedScopedPolicy => isObj(v) && typeof v["fetchedAtMs"] === "number" && isValidPolicySummary(v["policy"]);
          eachObj(storedScoped, (hostId, rawHost) => {
            const h = rawHost as Partial<PersistedHostPolicies>, gKey = `${hostId}\0${GLOBAL_SCOPE_KEY}`;
            if (isValidScoped(h.global) && !lastScopedPolicyByHostRepo.has(gKey)) {
              lastScopedPolicyByHostRepo.set(gKey, { ...h.global, policy: sanitizePolicySummaryView(h.global.policy) });
            }
            if (isObj(h.repos)) for (const [rr, e] of Object.entries(h.repos)) {
              const rKey = `${hostId}\0${rr}`;
              if (rr && isValidScoped(e) && !lastScopedPolicyByHostRepo.has(rKey)) {
                lastScopedPolicyByHostRepo.set(rKey, { ...e, policy: sanitizePolicySummaryView(e.policy) });
              }
            }
          });
          eachObj(storedGuidance, (hostId, raw) => {
            if (!guidanceCacheByHost.has(hostId) && typeof raw["atMs"] === "number" && isObj(raw["status"])) {
              guidanceCacheByHost.set(hostId, { atMs: raw["atMs"], status: raw["status"] as unknown as GuidanceStatusPayload });
            }
          });
        } catch {} finally { cacheHydrated = true; }
      })());

    const storeModelCache = (targetHost: string, res: ModelsFetchRes): CachedModelEntry => {
      const merged = mergeModelCatalogWithCache(modelCacheByHost.get(targetHost)?.models ?? [], res);
      const hasWarn = Boolean(merged.error || merged.warnings?.length);
      const ttlMs = merged.models.length === 0 ? (hasWarn ? 0 : 15_000) : hasWarn ? 60_000 : MODEL_TTL_MS;
      const entry: CachedModelEntry = {
        atMs: nowFn(), ttlMs, models: merged.models,
        ...(merged.warnings?.length ? { warnings: merged.warnings } : {}),
        ...(merged.error ? { error: merged.error } : {}),
      };
      modelCacheByHost.set(targetHost, entry);
      if (merged.models.length > 0 || !hasWarn) persistModelCache();
      return entry;
    };

    const formatModelsRes = (hostId: string, res: ModelsFetchRes, cached?: boolean): V1ModelsListResponse => ({
      ok: res.models.length > 0 || !res.error, hostId, models: res.models,
      ...(cached !== undefined ? { cached } : {}), ...(res.warnings?.length ? { warnings: res.warnings } : {}), ...(res.error ? { error: res.error } : {}),
    });

    const ensureDiagHydrated = async (): Promise<void> => {
      if (diagHydrated) return;
      diagHydrated = true;
      try {
        const stored = await orca.storage.get(STORAGE.diagLogs);
        if (Array.isArray(stored)) diagBuffer.seed(stored as readonly DiagnosticLogEntry[]);
      } catch {}
    };

    const flushDiagToStorage = async (): Promise<void> => {
      if (diagFlushTimer !== null) { clearTimeout(diagFlushTimer); diagFlushTimer = null; }
      if (!diagDirty) return;
      diagDirty = false;
      await orca.storage.set(STORAGE.diagLogs, diagBuffer.list()).catch(() => {});
    };

    const logDiag = (entry: Omit<DiagnosticLogEntry, "at" | "source"> & { readonly source?: DiagnosticLogEntry["source"] }): void => {
      diagBuffer.record({ source: entry.source ?? "worker", ...entry });
      diagDirty = true;
      if (diagFlushTimer !== null) clearTimeout(diagFlushTimer);
      diagFlushTimer = setTimeout(() => { diagFlushTimer = null; void flushDiagToStorage(); }, DIAG_FLUSH_MS);
      unrefTimer(diagFlushTimer);
    };

    const resolveLocalInstalledAgentsAsync = async (
      force = false,
      opts?: { readonly allowModelDerived?: boolean },
    ): Promise<readonly { readonly id: string; readonly name: string }[]> => {
      const allowModelDerived = opts?.allowModelDerived ?? true;
      if (
        !force
        && localAgentsCache
        && isFresh(localAgentsCache.atMs, MODEL_TTL_MS)
        && (allowModelDerived || !localAgentsCache.fromModelCatalog)
      ) {
        return localAgentsCache.agents;
      }
      if (!force && allowModelDerived) {
        const mc = modelCacheByHost.get("local");
        if (mc && mc.ttlMs > 0 && isFresh(mc.atMs, mc.ttlMs) && mc.models.length > 0 && !mc.error && !mc.warnings?.length) {
          const seen = new Set<string>(), derived: { readonly id: string; readonly name: string }[] = [];
          for (const m of mc.models) {
            const id = m.agent.trim().toLowerCase();
            if (id && !seen.has(id)) { seen.add(id); derived.push({ id, name: LOCAL_AGENT_NAMES[id] ?? m.agent }); }
          }
          if (derived.length > 0) return (localAgentsCache = { atMs: nowFn(), agents: derived, fromModelCatalog: true }).agents;
        }
      }
      const agents = await listInstalledAgentsFn().catch(() => [] as readonly { readonly id: string; readonly name: string }[]);
      return (localAgentsCache = { atMs: nowFn(), agents, fromModelCatalog: false }).agents;
    };

    activeWorkerCleanups.add(async () => {
      if (agentStatusTimer !== null) { clearTimeout(agentStatusTimer); agentStatusTimer = null; }
      if (wsIndexRefreshTimer !== null) { clearTimeout(wsIndexRefreshTimer); wsIndexRefreshTimer = null; }
      for (const timer of remoteBgRefreshTimers.values()) clearTimeout(timer);
      remoteBgRefreshTimers.clear();
      pendingRemoteBgRefreshHosts.clear();
      await flushDiagToStorage();
    });

    const describeHostConnection = (hostId: string): string => { const p = parseHostKey(hostId); return p.kind === "paired" ? m.common_paired_env({ envName: p.envName }, lo()) : m.common_local_cli({}, lo()); };

    const buildHostDiagReport = (targetHost: string) => {
      const snap = lastSnapshotByHost.get(targetHost) ?? null;
      const entries = diagBuffer.list().filter((e) => !e.hostId || e.hostId === targetHost);
      return {
        entries,
        reportText: formatDiagnosticReport({
          generatedAt: new Date().toISOString(), pluginVersion: PLUGIN_VERSION, platform: process.platform, nodeVersion: process.version,
          activeHostId: targetHost, cliVersion: snap?.cliVersion ?? null,
          localCliPath: snap?.localCliPath ?? (targetHost === "local" ? resolveLocalCliPath() : null),
          connection: snap?.connection ?? describeHostConnection(targetHost),
          hostsSummary: (snap?.hosts ?? []).map((h) => `${h.label}(${h.stale ? "stale" : "ok"})`).join(", "), entries,
        }),
      };
    };

    const buildConnectionStats = (hostId: string, hosts: readonly HostOptionView[], snap?: Pick<V1PanelSnapshot, "dataStale" | "hostError" | "lastSuccessAt" | "refreshedAt">) => {
      const hostEntry = hosts.find((h) => h.hostId === hostId);
      const platform = hostEntry?.platform ?? hostPlatformById.get(hostId) ?? (hostId === "local" ? process.platform : null);
      if (hostEntry?.platform) hostPlatformById.set(hostId, hostEntry.platform);
      if (hostId === "local") {
        const okMs = snap ? Date.parse(snap.lastSuccessAt ?? snap.refreshedAt) : nowFn();
        return { lastRoundTripMs: null, medianRoundTripMs: null, lastOkAt: Number.isFinite(okMs) ? okMs : null, lastError: snap?.hostError ?? null, spawnsPerCall: null, platform };
      }
      const stats = timingTracker.snapshot(hostId, { platform, transport: "orca_subprocess" });
      const snapHealthy = Boolean(snap && !snap.dataStale && !snap.hostError);
      const fallbackOk = stats.lastOkAt === null && snapHealthy ? Date.parse(snap!.lastSuccessAt ?? snap!.refreshedAt) : Number.NaN;
      return { ...stats, lastOkAt: stats.lastOkAt ?? (Number.isFinite(fallbackOk) ? fallbackOk : null), lastError: snapHealthy ? null : (stats.lastError ?? snap?.hostError ?? null) };
    };

    const recordRepoOverride = (hostId: string, repoRoot: string | null | undefined, pol?: PolicySummaryView) => {
      const hasOv = repoRoot ? policyHasRepoOverride(pol) : undefined;
      if (repoRoot && hasOv !== undefined) (repoOverrideByHost.get(hostId) ?? repoOverrideByHost.set(hostId, new Map()).get(hostId)!).set(repoRoot, hasOv);
    };

    const relatedRepoRootsFor = (hostId: string, repoRoot: string | null | undefined, extraRepos?: readonly { readonly path: string; readonly aliasPaths?: readonly string[] }[]): string[] => {
      if (!repoRoot) return [];
      const normTarget = normRepoPathKey(repoRoot);
      if (!normTarget) return [repoRoot];
      const out = new Set<string>([repoRoot]);
      const sources = [
        ...(extraRepos ?? []),
        ...(lastSnapshotByHost.get(hostId)?.repos ?? []),
        ...(goodHostSnap.get(hostId)?.snap.repos ?? []),
      ];
      for (const r of sources) {
        const matchesOwner = normRepoPathKey(r.path) === normTarget;
        const matchesAlias = Boolean(r.aliasPaths?.some((a) => normRepoPathKey(a) === normTarget));
        if (!matchesOwner && !matchesAlias) continue;
        out.add(r.path);
        for (const a of r.aliasPaths ?? []) out.add(a);
      }
      return [...out];
    };

    const isRepoFamilyWriteInFlight = (hostId: string, repoRoot: string | null | undefined, extraRepos?: readonly { readonly path: string; readonly aliasPaths?: readonly string[] }[]): boolean =>
      Boolean(configWriteLanes.get(`${hostId}\0global\0`)?.inFlight) ||
      relatedRepoRootsFor(hostId, repoRoot, extraRepos).some((p) => Boolean(configWriteLanes.get(`${hostId}\0repo\0${p}`)?.inFlight));

    const policyTestCacheKey = (hostId: string, repoRoot: string): string => `${hostId}\0${normRepoPathKey(repoRoot) || repoRoot}`;

    const invalidatePolicyTestCache = (hostId: string, repoRoot?: string | null): void => {
      policyTestCacheGenByHost.set(hostId, (policyTestCacheGenByHost.get(hostId) ?? 0) + 1);
      if (repoRoot) {
        for (const p of relatedRepoRootsFor(hostId, repoRoot)) {
          policyTestCache.delete(policyTestCacheKey(hostId, p));
        }
        return;
      }
      const prefix = `${hostId}\0`;
      for (const k of [...policyTestCache.keys()]) {
        if (k.startsWith(prefix)) policyTestCache.delete(k);
      }
    };

    const invalidateRelatedRepoPolicyCaches = (hostId: string, targetRepoRoot: string | null | undefined, keepExact = false): void => {
      if (!targetRepoRoot) return;
      invalidatePolicyTestCache(hostId, targetRepoRoot);
      for (const p of relatedRepoRootsFor(hostId, targetRepoRoot)) {
        if (keepExact && p === targetRepoRoot) continue;
        goodRepoSnap.delete(`${hostId}\0${p}`);
        const k = scopedPolicyKey(hostId, "repo", p);
        if (k) lastScopedPolicyByHostRepo.delete(k);
      }
    };

    const isCliOutdated = (cliVersion: string | null | undefined, cliMissing?: boolean): boolean =>
      Boolean(!cliMissing && cliVersion && compareSemver(PLUGIN_VERSION, cliVersion) > 0);

    const decorateSnapshot = (snap: V1PanelSnapshot, persist = true): V1PanelSnapshot => {
      recordRepoOverride(snap.hostId, snap.repoRoot, snap.policy);
      const ovMap = repoOverrideByHost.get(snap.hostId), cm = modelCacheByHost.get(snap.hostId);
      const decorated: V1PanelSnapshot = {
        ...snap,
        pluginVersion: PLUGIN_VERSION,
        repos: ovMap ? snap.repos.map((r) => (r.hasOverride === undefined && ovMap.has(r.path) ? { ...r, hasOverride: ovMap.get(r.path)! } : r)) : snap.repos,
        cliUpdateAvailable: isCliOutdated(snap.cliVersion, snap.cliMissing),
        localCliPath: snap.localCliPath ?? (snap.hostId === "local" ? resolveLocalCliPath() : null),
        connection: snap.connection ?? describeHostConnection(snap.hostId),
        connectionStats: buildConnectionStats(snap.hostId, snap.hosts, snap),
        modelCatalog: cm ? { count: cm.models.length, fetchedAt: cm.atMs, warningCount: cm.warnings?.length ?? (cm.error ? 1 : 0) } : { count: 0, fetchedAt: null, warningCount: 0 },
      };
      if (persist) {
        lastSnapshotByHost.set(decorated.hostId, decorated);
        const hostEntry = decorated.hosts.find((h) => h.hostId === decorated.hostId);
        if (!decorated.dataStale && !hostEntry?.stale && !decorated.cliMissing) {
          const okAt = nowFn();
          goodHostSnap.set(decorated.hostId, { snap: decorated, liveAt: okAt });
          if (decorated.repoRoot) goodRepoSnap.set(`${decorated.hostId}\0${decorated.repoRoot}`, { snap: decorated, liveAt: okAt });
          let scopedUpdated = false;
          if (decorated.globalPolicy && decorated.globalPolicy.source !== "error") { storeScopedPolicyCache(decorated.hostId, "global", null, decorated.globalPolicy, false); scopedUpdated = true; }
          if (decorated.repoRoot && decorated.policy && decorated.policy.source !== "error" && !isRepoFamilyWriteInFlight(decorated.hostId, decorated.repoRoot, decorated.repos)) {
            storeScopedPolicyCache(decorated.hostId, "repo", decorated.repoRoot, decorated.policy, false);
            const normDecorated = normRepoPathKey(decorated.repoRoot);
            const ownerRepo = decorated.repos.find(
              (r) => normRepoPathKey(r.path) !== normDecorated && r.aliasPaths?.some((a) => normRepoPathKey(a) === normDecorated),
            );
            if (ownerRepo && !isRepoFamilyWriteInFlight(decorated.hostId, ownerRepo.path, decorated.repos)) {
              const repoLayer = decorated.policy.layers?.repo ?? (decorated.policy.source === "repo" ? decorated.policy.path : null);
              const ownerLayer = normRepoPathKey(`${ownerRepo.path.replace(/[\\/]+$/, "")}/.owlgate/policy.yaml`);
              const sharesOwnerLayer = repoLayer ? normRepoPathKey(repoLayer) === ownerLayer : ownerRepo.hasOverride !== true;
              const ownerKey = scopedPolicyKey(decorated.hostId, "repo", ownerRepo.path);
              const existingOwner = ownerKey ? lastScopedPolicyByHostRepo.get(ownerKey) : undefined;
              if (sharesOwnerLayer && (!existingOwner || !isFresh(existingOwner.fetchedAtMs, 15_000))) {
                storeScopedPolicyCache(decorated.hostId, "repo", ownerRepo.path, decorated.policy, false);
              }
            }
            scopedUpdated = true;
          }
          if (scopedUpdated) persistScopedPolicyCache();
          persistSnapshotCache();
        }
      }
      if (decorated.hostId === activeHostId) syncStatusBar(decorated);
      return decorated;
    };

    const effectiveRemoteOps: RemoteHostOps = {
      ...deps.remoteOps,
      get locale(): SupportedLocale { return currentLocale; },
      hostApi: deps.remoteOps?.hostApi ?? orca.host,
      resolveEnvId: deps.remoteOps?.resolveEnvId ?? ((e) => envIdByName.get(e.toLowerCase()) ?? null),
      resolveRuntimeId: deps.remoteOps?.resolveRuntimeId ?? ((e) => runtimeIdByName.get(e.toLowerCase()) ?? null),
      onDiag: (level, event, hostId, detail) => { deps.remoteOps?.onDiag?.(level, event, hostId, detail); logDiag({ level, event, hostId, detail }); },
      onWorktrees: (envName, worktrees) => { deps.remoteOps?.onWorktrees?.(envName, worktrees); wtIdx.recordPairedWorktrees(toHostKey(`env:${envName}`), worktrees); },
      onExecDiag: (diag) => {
        deps.remoteOps?.onExecDiag?.(diag);
        const diagHostId = toHostKey(`env:${diag.envName}`);
        execDiagSeqByHost.set(diagHostId, (execDiagSeqByHost.get(diagHostId) ?? 0) + 1);
        timingTracker.record(diagHostId, { durationMs: diag.totalMs, spawns: diag.spawns, ok: diag.ok, atMs: nowFn(), transport: diag.transport, ...(diag.error ? { error: diag.error } : {}) });
        logDiag({
          level: diag.ok ? "info" : "warn", event: "remote.exec", hostId: diagHostId, durationMs: diag.totalMs,
          detail: `cmd=${diag.command} transport=${diag.transport} mode=${diag.mode} stageMs=${diag.stageMs} readPolls=${diag.readPolls} readMs=${diag.readMs} spawns=${diag.spawns} ok=${diag.ok}${diag.error ? ` err=${diag.error}` : ""}`,
        });
      },
    };

    const discoverHostEntries = async (force = false, logErr = false): Promise<readonly OrcaCliHostEntry[]> => {
      try {
        const { hosts } = await discoverHostsFn({ force });
        cachedHostEntries = hosts;
        if (hosts.length > 0) knownHostEntryByKey.clear();
        for (const h of hosts) {
          knownHostEntryByKey.set(h.hostId.toLowerCase(), h);
          if (h.kind !== "environment" || !h.envName) continue;
          const key = h.envName.toLowerCase();
          discoveredEnvNames.add(key);
          if (h.envId) envIdByName.set(key, h.envId);
          if (h.runtimeId) runtimeIdByName.set(key, h.runtimeId);
        }
        return hosts;
      } catch (err) {
        if (logErr) logDiag({ level: "warn", event: "hosts.discover", hostId: "local", detail: errText(err) });
        return [];
      }
    };
    const loadHostsWithEntries = async (force = false) => {
      const entries = await discoverHostEntries(force, true);
      return { hosts: buildHostOptions(entries, activeHostId, currentLocale), entries };
    };
    const ensurePairedHostIdentity = async (parsed: ReturnType<typeof parseHostKey>): Promise<void> => {
      if (parsed.kind !== "paired") return;
      const key = parsed.envName.toLowerCase();
      if (!runtimeIdByName.has(key) && !discoveredEnvNames.has(key)) await loadHostsWithEntries(false);
    };

    const refreshWorkspaceIndex = async (): Promise<void> => {
      try {
        const listed = (await orca.host.call("workspace.list", {})) as { readonly workspaces?: ReadonlyArray<{ readonly id?: string; readonly projectId?: string | null; readonly path?: string; readonly hostId?: string | null }> } | null;
        if (!Array.isArray(listed?.workspaces)) return;
        wtIdx.workspaceLoaded = true;
        wtIdx.workspacePathById.clear(); wtIdx.workspaceHostById.clear(); wtIdx.localRepoIdSet.clear();
        const localNormPaths: string[] = [];
        for (const ws of listed.workspaces) {
          const host = ws?.hostId?.trim() || "local";
          if (ws?.id && ws.path) wtIdx.workspacePathById.set(ws.id, ws.path);
          if (ws?.id) wtIdx.workspaceHostById.set(ws.id, host);
          if (host !== "local") continue;
          const norm = normalizeWorktreePath(ws?.path);
          if (norm) localNormPaths.push(norm);
          const projId = typeof ws?.projectId === "string" && ws.projectId.trim() ? ws.projectId.trim() : null;
          if (projId) wtIdx.localRepoIdSet.add(projId);
          const idRepo = extractRepoIdFromWorktreeId(ws?.id);
          if (idRepo) wtIdx.localRepoIdSet.add(idRepo);
        }
        wtIdx.replaceHostPaths("local", localNormPaths);
      } catch (err) { logDiag({ level: "warn", event: "workspace.list", hostId: "local", detail: errText(err) }); }
    };

    const listWorktreesForEnv = async (envName: string, force = false): Promise<readonly PairedEnvWorktreeEntry[]> => {
      const list = deps.remoteOps?.listWorktrees
        ? await deps.remoteOps.listWorktrees(envName, { force })
        : (deps.remoteOps?.listRepos || deps.remoteOps?.runRemote) ? []
        : await listPairedEnvWorktreesAsync(envName, undefined, undefined, {
            hostApi: orca.host, envId: envIdByName.get(envName.toLowerCase()) ?? null,
            runtimeId: runtimeIdByName.get(envName.toLowerCase()) ?? null,
            ...(effectiveRemoteOps.onWorktrees ? { onWorktrees: effectiveRemoteOps.onWorktrees } : {}),
          }, { force });
      if (list.length > 0) wtIdx.recordPairedWorktrees(toHostKey(`env:${envName}`), list);
      return list;
    };

    const warmUnindexedPairedHosts = async (entries: readonly OrcaCliHostEntry[]): Promise<void> => {
      await ensureCacheHydrated();
      for (const h of entries) {
        if (h.kind !== "environment" || !h.envName || wtIdx.indexedPairedHosts.has(h.hostId) || wtIdx.warmingPairedHosts.has(h.hostId)) continue;
        wtIdx.warmingPairedHosts.add(h.hostId);
        void listWorktreesForEnv(h.envName, false).catch(() => {}).finally(() => { wtIdx.warmingPairedHosts.delete(h.hostId); });
      }
    };

    const scheduleUnresolvedIndexRefresh = (unresolvedWsId: string, displayName: string | null): void => {
      if (wtIdx.unresolvedRefreshInFlight.has(unresolvedWsId)) return;
      wtIdx.unresolvedRefreshInFlight.set(unresolvedWsId, (async () => {
        try {
          const entries = await discoverHostEntries(false);
          await Promise.all(entries.filter((h) => h.kind === "environment" && h.envName).map((h) => listWorktreesForEnv(h.envName!, true).catch(() => [])));
          const cur = (await orca.host.call("workspace.readContext", {}).catch(() => null)) as OrcaWorkspaceContext | null;
          if (cur?.workspaceId?.trim() !== unresolvedWsId) return;
          const resolved = await resolveActiveWorkspaceHost({ skipUnresolvedRefresh: true, preloadedHosts: entries });
          if (resolved.hostId && !resolved.unresolved && resolved.workspaceId === unresolvedWsId) {
            orca.panels.post("v1.workspaceHost.changed", { ...resolved, ...(displayName && !resolved.displayName ? { displayName } : {}) });
          }
        } catch {} finally { wtIdx.unresolvedRefreshInFlight.delete(unresolvedWsId); }
      })());
    };

    const resolveActiveWorkspaceHost = async (opts: { readonly skipWorkspaceListRefresh?: boolean; readonly skipUnresolvedRefresh?: boolean; readonly preloadedHosts?: readonly OrcaCliHostEntry[] } = {}): Promise<V1WorkspaceHostResponse> => {
      try {
        const ctx = (await orca.host.call("workspace.readContext", {})) as OrcaWorkspaceContext | null;
        const wsId = ctx?.workspaceId?.trim() || null;
        lastFocusedWorkspaceId = wsId;
        const displayName = typeof ctx?.displayName === "string" && ctx.displayName.trim() ? stripManagedWorktreeBadgePrefix(ctx.displayName.trim()) : null;
        const branch = typeof ctx?.branch === "string" && ctx.branch.trim() ? ctx.branch.trim() : null;
        if (!wsId) return { hostId: activeHostId, workspaceId: null, repoRoot: null, ...(branch ? { branch } : {}) };
        const parsedRepoId = extractRepoIdFromWorktreeId(wsId), parsedRawPath = extractPathFromWorktreeId(wsId), normRawPath = normalizeWorktreePath(parsedRawPath);
        if (!wtIdx.workspaceHostById.has(wsId)) {
          if (!cacheHydrated) await ensureCacheHydrated();
          const knownInPaired = wtIdx.byWorktreeId.has(wsId) || Boolean(parsedRepoId && wtIdx.byRepoId.has(parsedRepoId));
          if (!opts.skipWorkspaceListRefresh && (!wtIdx.workspaceLoaded || (!wtIdx.workspaceHostById.has(wsId) && !knownInPaired))) await refreshWorkspaceIndex();
        }
        const makeRes = (hostId: string | null, repoRoot: string | null, worktreePath: string | null, unresolved?: boolean): V1WorkspaceHostResponse => {
          if (hostId && repoRoot) activeWorkspaceByHost.set(hostId, repoRoot);
          return { hostId, workspaceId: wsId, repoRoot, ...(worktreePath ? { worktreePath } : {}), ...(displayName ? { displayName } : {}), ...(branch ? { branch } : {}), ...(unresolved ? { unresolved: true } : {}) };
        };
        let hostEntriesCache: readonly OrcaCliHostEntry[] | undefined = opts.preloadedHosts;
        const rawWsHost = wtIdx.workspaceHostById.get(wsId);
        if (rawWsHost) {
          const wsPath = wtIdx.workspacePathById.get(wsId) ?? parsedRawPath;
          if (rawWsHost === "local") return makeRes("local", wsPath, canonicalLocalPath(wsPath));
          const resolvedHost = canonicalizeWorkspaceHost(rawWsHost, (hostEntriesCache ??= await discoverHostEntries(false)));
          if (resolvedHost) return makeRes(resolvedHost, wsPath, wsPath);
          if (rawWsHost.startsWith("ssh:")) return makeRes(null, wsPath, wsPath, true);
        }
        if (parsedRepoId && wtIdx.localRepoIdSet.has(parsedRepoId)) return makeRes("local", parsedRawPath, canonicalLocalPath(parsedRawPath));
        const indexedById = wtIdx.byWorktreeId.get(wsId);
        if (indexedById) { const wtPath = parsedRawPath ?? wtIdx.pathByWorktreeId.get(wsId) ?? null; return makeRes(indexedById, wtPath, wtPath); }
        const indexedByRepo = parsedRepoId ? wtIdx.byRepoId.get(parsedRepoId) : undefined;
        if (indexedByRepo) return makeRes(indexedByRepo, parsedRawPath, parsedRawPath);
        const explicitHost = (wsId.includes("|") ? wsId.slice(0, wsId.indexOf("|")).trim() : null) || parsedRepoId;
        if (explicitHost) {
          const resolvedHost = canonicalizeWorkspaceHost(explicitHost, (hostEntriesCache ??= await discoverHostEntries(false)));
          if (resolvedHost && resolvedHost !== "local") return makeRes(resolvedHost, parsedRawPath, parsedRawPath);
        }
        const uniqueOwner = normRawPath ? wtIdx.byPath.get(normRawPath) : undefined;
        if (uniqueOwner) return makeRes(uniqueOwner, parsedRawPath, parsedRawPath);
        if (parsedRawPath && existsSyncFn(parsedRawPath)) {
          const owners = normRawPath ? wtIdx.pathOwnersByNorm.get(normRawPath) : undefined;
          if (!owners || owners.size === 0 || owners.has("local")) return makeRes("local", parsedRawPath, canonicalLocalPath(parsedRawPath) ?? parsedRawPath);
        }
        if (!opts.skipUnresolvedRefresh) scheduleUnresolvedIndexRefresh(wsId, displayName);
        return makeRes(null, parsedRawPath, parsedRawPath, true);
      } catch { return { hostId: activeHostId, workspaceId: null, repoRoot: null }; }
    };

    const knownCliVersionFor = (hostId: string): string | null =>
      lastSnapshotByHost.get(hostId)?.cliVersion ?? goodHostSnap.get(hostId)?.snap.cliVersion ?? null;

    const dedupeInFlight = async <T>(map: Map<string, Promise<T>>, key: string, force: boolean, run: () => Promise<T>): Promise<T> => {
      const existing = !force ? map.get(key) : undefined;
      if (existing) return existing;
      const task = run();
      map.set(key, task);
      try { return await task; } finally { if (map.get(key) === task) map.delete(key); }
    };

    const matchCachedRepoSnap = (targetHost: string, base: V1PanelSnapshot, repo: string | null) =>
      repo && base.repoRoot !== repo ? goodRepoSnap.get(`${targetHost}\0${repo}`)?.snap : base;

    const applyCachedRepoOverlay = (targetHost: string, base: V1PanelSnapshot, requestedRepo: string | null, opts: { readonly maxPolicyAgeMs?: number } = {}) => {
      if (!requestedRepo || base.repoRoot === requestedRepo) return { exact: true, snapshot: base };
      const scopedEntry = lastScopedPolicyByHostRepo.get(`${targetHost}\0${requestedRepo}`);
      if (scopedEntry && scopedEntry.policy.source !== "error" && (opts.maxPolicyAgeMs === undefined || isFresh(scopedEntry.fetchedAtMs, opts.maxPolicyAgeMs))) {
        return { exact: true, snapshot: { ...base, repoRoot: requestedRepo, policy: scopedEntry.policy, overlay: true } };
      }
      return { exact: false, snapshot: { ...base, repoRoot: requestedRepo, policy: emptyPolicySummary("default", ""), overlay: true, policyPlaceholder: true } };
    };

    const loadScopedPolicyForHost = async (parsed: ReturnType<typeof parseHostKey>, scope: PolicyScope, repoRoot: string | null) => {
      if (parsed.kind === "local") return { ok: true, policy: loadLocalScopedPolicy(scope, repoRoot, { locale: currentLocale }) };
      await ensurePairedHostIdentity(parsed);
      return loadRemoteScopedPolicy(parsed.envName, scope, repoRoot, effectiveRemoteOps);
    };

    const resolveOverlayPolicyForRepo = async (
      targetHost: string, parsed: ReturnType<typeof parseHostKey>, hostSnap: V1PanelSnapshot, effectiveRepo: string,
    ): Promise<V1PanelSnapshot | null> => {
      const res = await loadScopedPolicyForHost(parsed, "repo", effectiveRepo).catch(() => null);
      if (!res?.ok || !res.policy || res.policy.source === "error") return null;
      storeScopedPolicyCache(targetHost, "repo", effectiveRepo, res.policy);
      return { ...hostSnap, repoRoot: effectiveRepo, policy: res.policy, overlay: true };
    };

    const retainLastGoodOnFailure = (targetHost: string, requestedRepo: string | null, rawSnap: V1PanelSnapshot, errMsg: string): V1PanelSnapshot => {
      const prevGood = goodHostSnap.get(targetHost)?.snap;
      if (!prevGood || rawSnap.cliMissing) return rawSnap;
      const repoMatch = matchCachedRepoSnap(targetHost, prevGood, requestedRepo);
      const resolvedCliVersion = rawSnap.cliVersion ?? prevGood.cliVersion;
      return {
        ...prevGood, pluginVersion: PLUGIN_VERSION, repoRoot: requestedRepo ?? prevGood.repoRoot, policy: repoMatch ? repoMatch.policy : rawSnap.policy,
        hosts: rawSnap.hosts, cliVersion: resolvedCliVersion, cliMissing: rawSnap.cliMissing,
        cliUpdateAvailable: isCliOutdated(resolvedCliVersion, rawSnap.cliMissing),
        hostError: errMsg, dataStale: true, lastSuccessAt: prevGood.lastSuccessAt ?? prevGood.refreshedAt,
      };
    };

    const fetchSnapshotForHost = async (
      targetHost: string, parsed: ReturnType<typeof parseHostKey>, req: { readonly repoRoot?: string | null }, fetchSeq: number,
    ): Promise<V1PanelSnapshot> => {
      const { hosts, entries: hostEntries } = await loadHostsWithEntries(false);
      const startedAt = nowFn();
      const wsHost = await resolveActiveWorkspaceHost({ preloadedHosts: hostEntries });
      const isLatest = () => hostFetchSeq.get(targetHost) === fetchSeq;
      const liveWsRepo = wsHost.hostId === targetHost ? wsHost.repoRoot : null;
      if (liveWsRepo) activeWorkspaceByHost.set(targetHost, liveWsRepo);
      else if (parsed.kind === "paired" && !activeWorkspaceByHost.has(targetHost) && req.repoRoot) activeWorkspaceByHost.set(targetHost, req.repoRoot);
      const activeWorkspaceRepo = liveWsRepo ?? activeWorkspaceByHost.get(targetHost) ?? req.repoRoot ?? selectedRepoByHost.get(targetHost) ?? null;
      const repoRoot = req.repoRoot ?? activeWorkspaceRepo ?? selectedRepoByHost.get(targetHost) ?? null;

      if (parsed.kind === "local") {
        const rawLocal = await buildV1PanelSnapshot(orca, { repoRoot, activeWorkspaceRepo, hosts, nowMs: nowFn(), locale: currentLocale, ...localDbOpts });
        const snap = decorateSnapshot({
          ...rawLocal,
          policy: loadLocalScopedPolicy(rawLocal.repoRoot ? "repo" : "global", rawLocal.repoRoot, { locale: currentLocale }),
          globalPolicy: loadLocalScopedPolicy("global", null, { locale: currentLocale }),
        }, isLatest());
        logDiag({ level: snap.policy.error ? "warn" : "info", event: "v1.snapshot", hostId: targetHost, durationMs: nowFn() - startedAt, detail: `pipelines=${snap.pipelines.length} repo=${snap.repoRoot ?? "none"}${snap.policy.error ? ` policyErr=${snap.policy.error}` : ""}` });
        return snap;
      }
      const activeWsWriting = isRepoFamilyWriteInFlight(targetHost, activeWorkspaceRepo);
      const activeWsCachedKey = !activeWsWriting && activeWorkspaceRepo ? scopedPolicyKey(targetHost, "repo", activeWorkspaceRepo) : null;
      const activeWsCachedEntry = activeWsCachedKey ? lastScopedPolicyByHostRepo.get(activeWsCachedKey) : undefined;
      const cachedActiveWorkspacePolicy =
        activeWsCachedEntry && activeWsCachedEntry.policy.source !== "error" && isFresh(activeWsCachedEntry.fetchedAtMs, MODEL_TTL_MS)
          ? activeWsCachedEntry.policy
          : null;
      const rawSnap = await buildPairedEnvSnapshot(parsed.envName, {
        hostId: targetHost,
        hosts,
        repoRoot,
        activeWorkspaceRepo,
        knownCliVersion: knownCliVersionFor(targetHost),
        cachedActiveWorkspacePolicy,
        onActiveWorkspacePolicy: (wsRepo, pol) => {
          if (!isRepoFamilyWriteInFlight(targetHost, wsRepo)) {
            storeScopedPolicyCache(targetHost, "repo", wsRepo, pol, false);
          }
        },
        ops: effectiveRemoteOps,
      });
      const latestNow = isLatest(), hostEntry = rawSnap.hosts.find((h) => h.hostId === targetHost);
      const failed = Boolean(rawSnap.dataStale || (hostEntry?.stale && rawSnap.hostError));
      let snap: V1PanelSnapshot;
      if (failed) {
        const msg = rawSnap.hostError ?? m.worker_host_unreachable({ envName: parsed.envName }, lo());
        if (latestNow) {
          const fails = (hostBackoff.get(targetHost)?.consecutiveFailures ?? 0) + 1;
          hostBackoff.set(targetHost, { consecutiveFailures: fails, nextRetryAtMs: nowFn() + Math.min(MAX_FAIL_BACKOFF_MS, FAIL_COOLDOWN_MS * 2 ** (fails - 1)), lastError: msg, reachableOutdatedCli: Boolean(rawSnap.cliUpdateAvailable && hostEntry?.reachable && !hostEntry.stale) });
        }
        snap = decorateSnapshot(retainLastGoodOnFailure(targetHost, repoRoot, rawSnap, msg), latestNow);
      } else {
        if (latestNow) hostBackoff.delete(targetHost);
        snap = decorateSnapshot(rawSnap, latestNow);
      }
      logDiag({ level: snap.hostError || snap.cliMissing ? "warn" : "info", event: "v1.snapshot", hostId: targetHost, durationMs: nowFn() - startedAt, detail: snap.hostError ?? `pipelines=${snap.pipelines.length} cli=${snap.cliVersion ?? "missing"}` });
      return snap;
    };

    const buildSnapshotForHost = async (req: { readonly hostId?: string; readonly repoRoot?: string | null; readonly force?: boolean; readonly maxAgeMs?: number }): Promise<V1PanelSnapshot> => {
      const targetHost = setActiveHost(req.hostId, req.repoRoot);
      if (req.force) invalidatePolicyTestCache(targetHost);
      if (!cacheHydrated) await ensureCacheHydrated();
      const parsed = parseHostKey(targetHost), effectiveRepo = req.repoRoot ?? selectedRepoByHost.get(targetHost) ?? null;
      const dedupeKey = `${targetHost}\0${effectiveRepo ?? ""}`;
      const isUsable = (e: GoodSnapEntry | undefined, maxAgeMs: number): e is GoodSnapEntry =>
        Boolean(e && !e.snap.dataStale && !e.snap.cliMissing && !e.snap.hostError && isFresh(e.liveAt, maxAgeMs));

      if (!req.force && typeof req.maxAgeMs === "number" && req.maxAgeMs > 0) {
        const exact = effectiveRepo ? goodRepoSnap.get(dedupeKey) : goodHostSnap.get(targetHost);
        if (isUsable(exact, req.maxAgeMs)) return exact.snap;
        if (effectiveRepo) {
          const hostCached = goodHostSnap.get(targetHost);
          if (isUsable(hostCached, req.maxAgeMs)) {
            const overlaid = applyCachedRepoOverlay(targetHost, hostCached.snap, effectiveRepo, { maxPolicyAgeMs: req.maxAgeMs });
            if (overlaid.exact) return overlaid.snapshot;
            const resolved = await resolveOverlayPolicyForRepo(targetHost, parsed, hostCached.snap, effectiveRepo);
            if (resolved) return resolved;
          }
        }
      }

      if (parsed.kind === "paired" && !req.force) {
        const bo = hostBackoff.get(targetHost), prevGood = goodHostSnap.get(targetHost)?.snap, latestSnap = lastSnapshotByHost.get(targetHost);
        const cached = prevGood ?? latestSnap;
        if (bo && nowFn() < bo.nextRetryAtMs && cached) {
          const repoMatch = matchCachedRepoSnap(targetHost, cached, effectiveRepo);
          const liveOutdated = Boolean(bo.reachableOutdatedCli && latestSnap?.cliUpdateAvailable);
          const resolvedCliVersion = liveOutdated && latestSnap?.cliVersion ? latestSnap.cliVersion : cached.cliVersion;
          return decorateSnapshot({
            ...cached, pluginVersion: PLUGIN_VERSION, repoRoot: effectiveRepo ?? cached.repoRoot,
            policy: repoMatch ? repoMatch.policy : emptyPolicySummary("error", "", bo.lastError),
            cliVersion: resolvedCliVersion,
            cliUpdateAvailable: isCliOutdated(resolvedCliVersion, cached.cliMissing),
            hosts: cached.hosts.map((h) => (h.hostId === targetHost ? { ...h, reachable: liveOutdated, stale: !liveOutdated, errorMessage: bo.lastError } : h)),
            hostError: bo.lastError, dataStale: true,
            lastSuccessAt: prevGood ? (prevGood.lastSuccessAt ?? prevGood.refreshedAt) : (cached.lastSuccessAt ?? null),
          }, false);
        }
      }

      const runFetch = (key: string, force: boolean) => dedupeInFlight(inFlightSnapshot, key, force, () => {
        const fetchSeq = (hostFetchSeq.get(targetHost) ?? 0) + 1;
        hostFetchSeq.set(targetHost, fetchSeq);
        return fetchSnapshotForHost(targetHost, parsed, req, fetchSeq);
      });

      if (parsed.kind === "paired") {
        if (req.force) invalidatePairedEnvRepos(parsed.envName);
        else {
          const existingHostTask = inFlightSnapshot.get(targetHost);
          if (existingHostTask) {
            const baseSnap = await existingHostTask;
            const overlaid = applyCachedRepoOverlay(targetHost, baseSnap, effectiveRepo);
            if (overlaid.exact || !effectiveRepo) return overlaid.snapshot;
            return (await resolveOverlayPolicyForRepo(targetHost, parsed, baseSnap, effectiveRepo)) ?? runFetch(dedupeKey, false);
          }
        }
        return runFetch(targetHost, Boolean(req.force));
      }
      return runFetch(dedupeKey, Boolean(req.force));
    };

    const refreshAndPost = async (hostId: string, repoRoot?: string | null): Promise<V1PanelSnapshot> => {
      const snapshot = await buildSnapshotForHost({ hostId, ...(repoRoot !== undefined ? { repoRoot } : {}), force: true });
      orca.panels.post("v1.snapshot.updated", snapshot);
      return snapshot;
    };

    const findInFlightSnapshotForHost = (targetHost: string): Promise<V1PanelSnapshot> | null => {
      const exact = inFlightSnapshot.get(targetHost);
      if (exact) return exact;
      const prefix = `${targetHost}\0`;
      for (const [k, p] of inFlightSnapshot) if (k.startsWith(prefix)) return p;
      return null;
    };

    const schedulePairedBackgroundStatusRefresh = (targetHost: string): void => {
      if (targetHost === "local" || activeHostId !== targetHost || !orca.host.has?.("statusBar.update")) {
        pendingRemoteBgRefreshHosts.delete(targetHost);
        const oldTimer = remoteBgRefreshTimers.get(targetHost);
        if (oldTimer !== undefined) { clearTimeout(oldTimer); remoteBgRefreshTimers.delete(targetHost); }
        return;
      }
      const inFlight = findInFlightSnapshotForHost(targetHost);
      if (inFlight) {
        pendingRemoteBgRefreshHosts.add(targetHost);
        if (!watchedInFlightHosts.has(targetHost)) {
          watchedInFlightHosts.add(targetHost);
          void inFlight.finally(() => {
            watchedInFlightHosts.delete(targetHost);
            if (pendingRemoteBgRefreshHosts.has(targetHost)) schedulePairedBackgroundStatusRefresh(targetHost);
          });
        }
        return;
      }
      const nowMs = nowFn();
      const lastBgAt = lastRemoteBgRefreshAtByHost.get(targetHost) ?? 0;
      const remaining = REMOTE_BG_STATUS_COOLDOWN_MS - (nowMs - lastBgAt);
      if (remaining > 0) {
        pendingRemoteBgRefreshHosts.add(targetHost);
        if (!remoteBgRefreshTimers.has(targetHost)) {
          const t = setTimeout(() => {
            remoteBgRefreshTimers.delete(targetHost);
            if (pendingRemoteBgRefreshHosts.has(targetHost)) schedulePairedBackgroundStatusRefresh(targetHost);
          }, remaining);
          unrefTimer(t);
          remoteBgRefreshTimers.set(targetHost, t);
        }
        return;
      }
      pendingRemoteBgRefreshHosts.delete(targetHost);
      const oldTimer = remoteBgRefreshTimers.get(targetHost);
      if (oldTimer !== undefined) { clearTimeout(oldTimer); remoteBgRefreshTimers.delete(targetHost); }
      lastRemoteBgRefreshAtByHost.set(targetHost, nowMs);
      void buildSnapshotForHost({ hostId: targetHost, force: true })
        .then((snap) => { if (activeHostId === targetHost) orca.panels.post("v1.snapshot.updated", snap); })
        .catch(() => {})
        .finally(() => {
          if (pendingRemoteBgRefreshHosts.has(targetHost)) schedulePairedBackgroundStatusRefresh(targetHost);
        });
    };

    const pushSnapshotUpdate = async (): Promise<void> => {
      if (activeHostId !== "local") return;
      try {
        const snap = await buildSnapshotForHost({ hostId: "local" });
        if (activeHostId === "local") orca.panels.post("v1.snapshot.updated", snap);
      } catch {}
    };

    void refreshWorkspaceIndex();
    void ensureCacheHydrated().then(async () => warmUnindexedPairedHosts(await discoverHostEntries(false)));
    if (repairLocalCliShimFn) {
      void Promise.resolve().then(() => {
        const res = repairLocalCliShimFn();
        if (res.repaired) logDiag({ level: "info", event: "localCli.repair", hostId: "local", detail: `repaired stale managed shim at ${res.installedPath ?? "default"}` });
        else if (res.reason === "error" && res.error) logDiag({ level: "warn", event: "localCli.repair", hostId: "local", detail: res.error });
      }).catch((err) => logDiag({ level: "warn", event: "localCli.repair", hostId: "local", detail: errText(err) }));
    }
    const activeHostReady = orca.storage.get(STORAGE.activeHost).then((saved) => {
      if (!activeHostExplicitlySet && typeof saved === "string" && saved.trim()) activeHostId = toHostKey(saved);
    }).catch(() => {});
    const localeReady = orca.storage.get(STORAGE.locale).then((saved) => {
      if (localeExplicitlySet) return;
      if (isObj(saved)) {
        const pref = isLocalePreference(saved["preference"]) ? saved["preference"] : "auto";
        const savedResolved = typeof saved["locale"] === "string" ? saved["locale"] : undefined;
        currentLocale = resolveLocale(pref, savedResolved ?? detectRuntimeLocale());
      } else if (typeof saved === "string" && saved.trim()) {
        currentLocale = resolveLocale(saved, detectRuntimeLocale());
      }
    }).catch(() => {});
    if (orca.host.has?.("statusBar.update")) {
      void Promise.all([activeHostReady, localeReady, ensureCacheHydrated()]).then(async () => {
        syncStatusBar(lastSnapshotByHost.get(activeHostId) ?? goodHostSnap.get(activeHostId)?.snap ?? null);
        if (activeHostId === "local") await buildSnapshotForHost({}).catch(() => {});
      });
    }

    orca.hooks.on("agent.tool.before", (event: OrcaToolBeforeEvent) => {
      const res = evaluateToolBeforeHook(event, {
        ...localDbOpts,
        locale: currentLocale,
        resolveWorkspacePath: (wsId) => wtIdx.workspacePathById.get(wsId),
        onNotify: (title, body) => { void orca.host.call("notifications.show", { title, body }).catch(() => {}); },
      });
      if (res?.deny) logDiag({ level: "warn", event: "agent.tool.before", hostId: "local", detail: `denied ${event.tool ?? event.toolName ?? "tool"}: ${res.deny}` });
      return res;
    });

    const on = orca.panels.handle.bind(orca.panels);

    on<Record<string, never>, V1WorkspaceHostResponse>("v1.workspaceHost", () => resolveActiveWorkspaceHost());
    on<{ readonly hostId?: string; readonly repoRoot?: string | null }, { readonly ok: boolean; readonly hostId: string }>(
      "v1.activeHost.set", async (req) => ({ ok: true, hostId: setActiveHost(req?.hostId, req?.repoRoot) }),
    );
    on<{ readonly preference?: LocalePreference; readonly locale?: string | null }, { readonly ok: boolean; readonly locale: SupportedLocale }>(
      "v1.setLocale",
      async (req) => {
        const pref: LocalePreference = isLocalePreference(req?.preference) ? req.preference : "auto";
        const nextLocale = resolveLocale(pref, req?.locale ?? detectRuntimeLocale());
        localeExplicitlySet = true;
        currentLocale = nextLocale;
        void orca.storage.set(STORAGE.locale, { preference: pref, locale: nextLocale }).catch(() => {});
        syncStatusBar(lastSnapshotByHost.get(activeHostId) ?? goodHostSnap.get(activeHostId)?.snap ?? null);
        return { ok: true, locale: nextLocale };
      },
    );
    on<{ readonly hostId?: string; readonly repoRoot?: string | null; readonly force?: boolean; readonly cachedOnly?: boolean; readonly maxAgeMs?: number }, V1PanelSnapshot | null>(
      "v1.snapshot",
      async (req) => {
        if (!req?.cachedOnly) return buildSnapshotForHost(req ?? {});
        await ensureCacheHydrated();
        const targetHost = resolveTargetHost(req.hostId);
        if (req.repoRoot) {
          const exact = goodRepoSnap.get(`${targetHost}\0${req.repoRoot}`)?.snap;
          if (exact) return exact;
          const base = goodHostSnap.get(targetHost)?.snap ?? lastSnapshotByHost.get(targetHost);
          return base ? applyCachedRepoOverlay(targetHost, base, req.repoRoot).snapshot : null;
        }
        return goodHostSnap.get(targetHost)?.snap ?? lastSnapshotByHost.get(targetHost) ?? null;
      },
    );

    on<{ readonly hostId?: string }, V1PingResult>("v1.ping", async (req) => {
      const targetHost = resolveTargetHost(req?.hostId), parsed = parseHostKey(targetHost), prevSnap = lastSnapshotByHost.get(targetHost);
      if (parsed.kind === "local") {
        return { ok: true, durationMs: 0, cliVersion: prevSnap?.cliVersion ?? null, connectionStats: buildConnectionStats("local", prevSnap?.hosts ?? []) };
      }
      await ensurePairedHostIdentity(parsed);
      const startedAt = nowFn(), beforeSeq = execDiagSeqByHost.get(targetHost) ?? 0;
      const res = await defaultRunRemote(effectiveRemoteOps)(parsed.envName, ["version"]).catch((err) => ({ ok: false as const, output: null, error: errText(err) }));
      const durationMs = Math.max(0, Math.round(nowFn() - startedAt));
      const rawVer = res.ok && res.output?.data ? res.output.data["version"] : null;
      const cliVersion = typeof rawVer === "string" ? normalizeVersion(rawVer) : null;
      if ((execDiagSeqByHost.get(targetHost) ?? 0) === beforeSeq) {
        timingTracker.record(targetHost, { durationMs, spawns: null, ok: res.ok, atMs: nowFn(), ...(res.error ? { error: res.error } : {}) });
      }
      logDiag({ level: res.ok ? "info" : "warn", event: "v1.ping", hostId: targetHost, durationMs, detail: res.ok ? `version=${cliVersion ?? "ok"}` : (res.error ?? "ping failed") });
      if (res.ok) hostBackoff.delete(targetHost);
      const latestSnap = lastSnapshotByHost.get(targetHost), connectionStats = buildConnectionStats(targetHost, latestSnap?.hosts ?? prevSnap?.hosts ?? []);
      if (latestSnap) lastSnapshotByHost.set(targetHost, { ...latestSnap, connectionStats });
      const lastGood = goodHostSnap.get(targetHost);
      if (lastGood) goodHostSnap.set(targetHost, { ...lastGood, snap: { ...lastGood.snap, connectionStats } });
      return { ok: res.ok, durationMs, cliVersion, ...(res.error ? { error: res.error } : {}), connectionStats };
    });

    on<{ readonly hostId?: string; readonly force?: boolean; readonly cachedOnly?: boolean }, V1ModelsListResponse>("v1.models.list", async (req) => {
      await ensureCacheHydrated();
      const targetHost = resolveTargetHost(req?.hostId), force = Boolean(req?.force), cached = modelCacheByHost.get(targetHost);
      if (req?.cachedOnly) return cached ? formatModelsRes(targetHost, cached, true) : { ok: true, hostId: targetHost, models: [], cached: false };
      if (!force && cached && cached.ttlMs > 0 && nowFn() - cached.atMs < cached.ttlMs) return formatModelsRes(targetHost, cached, true);
      return dedupeInFlight(inFlightModels, targetHost, force, async () => {
        const parsed = parseHostKey(targetHost);
        await ensurePairedHostIdentity(parsed);
        const startedAt = nowFn(), res = await listModelsFn(parsed.kind === "paired" ? parsed.envName : null);
        const stored = storeModelCache(targetHost, res);
        logDiag({ level: stored.warnings?.length ? "warn" : "info", event: "v1.models.list", hostId: targetHost, durationMs: nowFn() - startedAt, detail: `models=${stored.models.length}${stored.error ? ` warnings=${stored.error}` : ""}` });
        return formatModelsRes(targetHost, stored);
      });
    });

    const resolveCurrentRepoRoot = async () => { const ws = await resolveActiveWorkspaceHost({ skipUnresolvedRefresh: true }); return ws.hostId === "local" ? ws.repoRoot : null; };
    const resolveConfigContext = async (req?: ConfigCtxReq): Promise<ResolvedConfigCtx> => {
      const targetHost = resolveTargetHost(req?.hostId), parsed = parseHostKey(targetHost);
      await ensurePairedHostIdentity(parsed);
      const scope: PolicyScope = req?.scope === "global" ? "global" : "repo";
      const repoRoot = scope === "global" ? null : (req?.repoRoot ?? selectedRepoByHost.get(targetHost) ?? (parsed.kind === "local" ? await resolveCurrentRepoRoot() : null));
      return { targetHost, parsed, scope, repoRoot };
    };
    const configLaneKey = (h: string, s: PolicyScope, rr: string | null) => `${h}\0${s}\0${s === "repo" ? (rr ?? "") : ""}`;
    const getConfigWriteLane = (key: string): ConfigWriteLane =>
      configWriteLanes.get(key) ?? (configWriteLanes.set(key, { inFlight: false, latestKnownHash: null, pendingSaves: [] }), configWriteLanes.get(key)!);
    const waitConfigLaneIdle = async (key: string) => { while (configWriteLanes.get(key)?.inFlight && configWriteLanes.get(key)?.idlePromise) await configWriteLanes.get(key)!.idlePromise; };

    const invalidateHostRepoPolicyCaches = (hostId: string, exceptRepoRoot?: string | null): void => {
      invalidatePolicyTestCache(hostId);
      const prefix = `${hostId}\0`, keepKey = exceptRepoRoot ? `${prefix}${exceptRepoRoot}` : null, globalKey = `${prefix}${GLOBAL_SCOPE_KEY}`;
      for (const k of [...goodRepoSnap.keys()]) if (k.startsWith(prefix) && k !== keepKey) goodRepoSnap.delete(k);
      let deleted = false;
      for (const k of [...lastScopedPolicyByHostRepo.keys()]) if (k.startsWith(prefix) && k !== globalKey && k !== keepKey) { lastScopedPolicyByHostRepo.delete(k); deleted = true; }
      if (deleted) persistScopedPolicyCache();
    };

    const commitGlobalMutationSnap = (
      targetHost: string, baseSnap: V1PanelSnapshot, nextRepoPolicy: PolicySummaryView, nextGlobalPolicy: PolicySummaryView, repoRootToCache: string | null, nowIso: string,
    ): V1PanelSnapshot => {
      const nextSnap = decorateSnapshot({ ...baseSnap, policy: nextRepoPolicy, globalPolicy: nextGlobalPolicy, ...freshMeta(nowIso) }, true);
      invalidateHostRepoPolicyCaches(targetHost, baseSnap.repoRoot);
      storeScopedPolicyCache(targetHost, "global", null, nextGlobalPolicy, false);
      if (repoRootToCache) storeScopedPolicyCache(targetHost, "repo", repoRootToCache, nextRepoPolicy, false);
      persistScopedPolicyCache();
      return nextSnap;
    };

    const commitRepoMutationSnap = (
      targetHost: string, baseSnap: V1PanelSnapshot, targetRepoRoot: string | null, nextRepoPolicy: PolicySummaryView,
      isPromote: boolean, invalidateKeepRepo: string | null, nowIso: string,
      opts?: { readonly mutatedPolicyPath?: string | null; readonly prevTargetRepoLayer?: string | null },
    ): V1PanelSnapshot => {
      const repoPolicyFileOf = (repoPath: string): string =>
        normRepoPathKey(`${repoPath.replace(/[\\/]+$/, "")}/.owlgate/policy.yaml`);
      recordRepoOverride(targetHost, targetRepoRoot, nextRepoPolicy);
      const hasNextOv = policyHasRepoOverride(nextRepoPolicy);
      const normTarget = targetRepoRoot ? normRepoPathKey(targetRepoRoot) : "";
      const normBase = baseSnap.repoRoot ? normRepoPathKey(baseSnap.repoRoot) : "";
      const baseInFamily = Boolean(
        targetRepoRoot &&
        baseSnap.repoRoot &&
        relatedRepoRootsFor(targetHost, targetRepoRoot, baseSnap.repos).some((p) => normRepoPathKey(p) === normBase),
      );
      const baseLayer = baseSnap.policy.layers?.repo ?? (baseSnap.policy.source === "repo" ? baseSnap.policy.path : null);
      const normBaseLayer = baseLayer ? normRepoPathKey(baseLayer) : "";
      const nextLayer = nextRepoPolicy.layers?.repo ?? (nextRepoPolicy.source === "repo" ? nextRepoPolicy.path : null);
      const effectiveMutatedFile =
        normRepoPathKey(opts?.mutatedPolicyPath ?? nextLayer ?? "") || (targetRepoRoot ? repoPolicyFileOf(targetRepoRoot) : "");
      const normBaseNominal = baseSnap.repoRoot ? repoPolicyFileOf(baseSnap.repoRoot) : "";
      const ownerOfMutatedFile = effectiveMutatedFile
        ? baseSnap.repos.find((r) => repoPolicyFileOf(r.path) === effectiveMutatedFile)
        : undefined;
      const directLayerMatch = Boolean(
        effectiveMutatedFile &&
        (effectiveMutatedFile === normBaseNominal || (normBaseLayer && normBaseLayer === effectiveMutatedFile)),
      );
      const ownerToInheritingChild = Boolean(
        !normBaseLayer &&
        ownerOfMutatedFile &&
        normRepoPathKey(ownerOfMutatedFile.path) !== normBase &&
        ownerOfMutatedFile.aliasPaths?.some((a) => normRepoPathKey(a) === normBase) &&
        ownerOfMutatedFile.hasOverride !== true &&
        !opts?.prevTargetRepoLayer,
      );
      const baseSharesTargetLayer = Boolean(baseInFamily && normBase !== normTarget && (directLayerMatch || ownerToInheritingChild));
      const updatedRepos =
        hasNextOv !== undefined && effectiveMutatedFile
          ? baseSnap.repos.map((r) => (repoPolicyFileOf(r.path) === effectiveMutatedFile ? { ...r, hasOverride: hasNextOv } : r))
          : baseSnap.repos;
      if (ownerOfMutatedFile && normRepoPathKey(ownerOfMutatedFile.path) !== normTarget) {
        recordRepoOverride(targetHost, ownerOfMutatedFile.path, nextRepoPolicy);
      }
      const { globalPolicy: prevGlobalPol, ...baseWithoutGlobal } = baseSnap;
      const promoteCrossRepo = Boolean(isPromote && targetRepoRoot && baseSnap.repoRoot !== targetRepoRoot && !baseSharesTargetLayer);
      const nextSnap = decorateSnapshot({
        ...baseWithoutGlobal,
        repos: updatedRepos,
        ...(promoteCrossRepo
          ? { repoRoot: targetRepoRoot, policy: nextRepoPolicy }
          : (targetRepoRoot && baseSnap.repoRoot === targetRepoRoot) || baseSharesTargetLayer
            ? { policy: nextRepoPolicy }
            : {}),
        ...(!isPromote && prevGlobalPol ? { globalPolicy: prevGlobalPol } : {}),
        ...freshMeta(nowIso),
      }, true);
      invalidateRelatedRepoPolicyCaches(targetHost, targetRepoRoot, true);
      if (isPromote) {
        lastScopedPolicyByHostRepo.delete(`${targetHost}\0${GLOBAL_SCOPE_KEY}`);
        invalidateHostRepoPolicyCaches(targetHost, invalidateKeepRepo);
      }
      if (targetRepoRoot) storeScopedPolicyCache(targetHost, "repo", targetRepoRoot, nextRepoPolicy, false);
      if (ownerOfMutatedFile && normRepoPathKey(ownerOfMutatedFile.path) !== normTarget) {
        storeScopedPolicyCache(targetHost, "repo", ownerOfMutatedFile.path, nextRepoPolicy, false);
      }
      if (baseSharesTargetLayer && baseSnap.repoRoot) {
        recordRepoOverride(targetHost, baseSnap.repoRoot, nextRepoPolicy);
        storeScopedPolicyCache(targetHost, "repo", baseSnap.repoRoot, nextRepoPolicy, false);
      } else if (!isPromote && baseInFamily && baseSnap.repoRoot && normBase !== normTarget && baseSnap.policy.source !== "error") {
        storeScopedPolicyCache(targetHost, "repo", baseSnap.repoRoot, baseSnap.policy, false);
      }
      persistScopedPolicyCache();
      if (targetRepoRoot && baseSnap.repoRoot !== targetRepoRoot && !promoteCrossRepo) {
        goodRepoSnap.set(`${targetHost}\0${targetRepoRoot}`, { snap: { ...nextSnap, repoRoot: targetRepoRoot, policy: nextRepoPolicy }, liveAt: nowFn() });
      }
      return nextSnap;
    };

    const buildInPlaceUpdatedPolicy = (
      ctx: { readonly targetHost: string; readonly scope: PolicyScope; readonly repoRoot: string | null },
      res: RemoteConfigMutationResult, mutation: ConfigMutation, baseSnap: V1PanelSnapshot,
    ): { readonly policy: PolicySummaryView; readonly snapshot: V1PanelSnapshot } | null => {
      if (!res.policy) return null;
      const nowIso = new Date(nowFn()).toISOString();
      if (ctx.scope === "global") {
        const prevGlobal = baseSnap.globalPolicy ?? baseSnap.policy;
        const nextHash = res.hash !== undefined ? nonEmptyStr(res.hash) : nonEmptyStr(prevGlobal?.hashes?.global);
        const nextPath = res.path ?? prevGlobal?.layers?.global ?? prevGlobal?.path ?? "~/.config/owlgate/policy.yaml";
        const fieldSources: Record<string, PolicyFieldSource> = { ...(prevGlobal?.fieldSources ?? {}) };
        if (mutation.kind === "save") for (const k of patchedPolicyKeys(mutation.patch)) fieldSources[k] = "global";
        else if (mutation.kind === "unset") for (const k of mutation.keys) fieldSources[k] = "default";
        const parsedGlobal = parsePolicyObject(res.policy, nextHash ? "global" : "default", nextPath, {
          layers: { global: nextHash ? nextPath : null, repo: null }, ...(Object.keys(fieldSources).length ? { fieldSources } : {}), hashes: { global: nextHash, repo: null },
        });
        if (!parsedGlobal) return null;
        const nextRepoPolicy = baseSnap.policy.source === "repo" ? mergeGlobalIntoRepoPolicy(baseSnap.policy, parsedGlobal) : parsedGlobal;
        if (!nextRepoPolicy) return null;
        return { policy: parsedGlobal, snapshot: commitGlobalMutationSnap(ctx.targetHost, baseSnap, nextRepoPolicy, parsedGlobal, baseSnap.repoRoot, nowIso) };
      }

      const repoKey = ctx.repoRoot ? `${ctx.targetHost}\0${ctx.repoRoot}` : null;
      const prevRepoSnap = ctx.repoRoot && baseSnap.repoRoot === ctx.repoRoot ? baseSnap : repoKey ? goodRepoSnap.get(repoKey)?.snap : undefined;
      const prevPol = prevRepoSnap?.policy ?? (repoKey ? lastScopedPolicyByHostRepo.get(repoKey)?.policy : undefined) ?? (!ctx.repoRoot ? baseSnap.policy : undefined);
      if (!prevPol) return null;
      const nextGlobalHash = res.globalHash !== undefined ? nonEmptyStr(res.globalHash) : nonEmptyStr(prevPol.hashes?.global ?? baseSnap.globalPolicy?.hashes?.global);
      const nextRepoHash = res.repoHash !== undefined ? nonEmptyStr(res.repoHash) : res.hash !== undefined ? nonEmptyStr(res.hash) : nonEmptyStr(prevPol.hashes?.repo);
      const nextGlobalPath = res.globalPath ?? prevPol.layers?.global ?? baseSnap.globalPolicy?.layers?.global ?? null;
      const nextRepoPath = res.repoPath ?? res.path ?? prevPol.layers?.repo ?? (ctx.repoRoot ? `${ctx.repoRoot}/.owlgate/policy.yaml` : prevPol.path ?? ".owlgate/policy.yaml");
      const fieldSources: Record<string, PolicyFieldSource> = { ...(prevPol.fieldSources ?? {}) };
      if (mutation.kind === "save") for (const k of patchedPolicyKeys(mutation.patch)) fieldSources[k] = "repo";
      else if (mutation.kind === "unset") for (const k of mutation.keys) fieldSources[k] = baseSnap.globalPolicy?.fieldSources?.[k] ?? (nextGlobalPath ? "global" : "default");
      else if (mutation.kind === "promote") for (const k of mutation.keys) fieldSources[k] = "global";
      const source: "repo" | "global" | "default" = nextRepoHash ? "repo" : nextGlobalPath ? "global" : "default";
      const parsedRepo = parsePolicyObject(res.policy, source, source === "repo" ? nextRepoPath : (nextGlobalPath ?? nextRepoPath), {
        layers: { global: nextGlobalPath, repo: nextRepoHash ? nextRepoPath : null }, ...(Object.keys(fieldSources).length ? { fieldSources } : {}), hashes: { global: nextGlobalHash, repo: nextRepoHash },
      });
      if (!parsedRepo) return null;
      const prevTargetRepoLayer = prevPol.layers?.repo ?? (prevPol.source === "repo" ? prevPol.path : null);
      const mutatedPolicyPath = res.repoPath ?? res.path ?? prevTargetRepoLayer ?? nextRepoPath;
      return {
        policy: parsedRepo,
        snapshot: commitRepoMutationSnap(ctx.targetHost, baseSnap, ctx.repoRoot, parsedRepo, mutation.kind === "promote", ctx.repoRoot, nowIso, {
          mutatedPolicyPath,
          prevTargetRepoLayer,
        }),
      };
    };

    const conflictResult = (res: RemoteConfigMutationResult, snapshot: V1PanelSnapshot, policy?: PolicySummaryView): V1ActionResult => ({
      ok: false, conflict: true, ...(res.conflictKind ? { conflictKind: res.conflictKind } : {}),
      error: res.error ?? m.notice_conflict_reloaded({}, lo()), ...(policy ? { policy } : {}), snapshot,
    });

    const finishConfigMutation = async (
      ctx: ResolvedConfigCtx, res: RemoteConfigMutationResult, okMsg: string, failMsg: string, mutation?: ConfigMutation,
    ): Promise<V1ActionResult> => {
      if (!res.ok && !res.conflict) return { ok: false, error: res.error ?? failMsg };
      const emitOk = (policy: PolicySummaryView, snapshot: V1PanelSnapshot): V1ActionResult => {
        orca.panels.post("v1.snapshot.updated", snapshot);
        return { ok: true, message: okMsg, policy, snapshot };
      };
      const cachedBase = lastSnapshotByHost.get(ctx.targetHost) ?? goodHostSnap.get(ctx.targetHost)?.snap;
      const hasLiveBase = Boolean(cachedBase && !cachedBase.cliMissing);

      if (ctx.parsed.kind === "paired" && res.ok && mutation && hasLiveBase) {
        const baseSnap = cachedBase!, inPlace = buildInPlaceUpdatedPolicy(ctx, res, mutation, baseSnap);
        if (inPlace) return emitOk(inPlace.policy, inPlace.snapshot);
        const reloadTargetRepo = res.policy ? (ctx.scope === "repo" ? ctx.repoRoot : baseSnap.repoRoot) : null;
        if (reloadTargetRepo) {
          const prevTargetKey = `${ctx.targetHost}\0${reloadTargetRepo}`;
          const prevTargetPol =
            (baseSnap.repoRoot === reloadTargetRepo ? baseSnap.policy : undefined) ??
            goodRepoSnap.get(prevTargetKey)?.snap.policy ??
            lastScopedPolicyByHostRepo.get(prevTargetKey)?.policy;
          const reloadedRepo = await loadScopedPolicyForHost(ctx.parsed, "repo", reloadTargetRepo);
          if (reloadedRepo.ok && reloadedRepo.policy.source !== "error") {
            const nowIso = new Date(nowFn()).toISOString();
            if (ctx.scope === "repo") {
              return emitOk(
                reloadedRepo.policy,
                commitRepoMutationSnap(ctx.targetHost, baseSnap, reloadTargetRepo, reloadedRepo.policy, mutation.kind === "promote", ctx.repoRoot, nowIso, {
                  mutatedPolicyPath: res.repoPath ?? res.path ?? reloadedRepo.policy.layers?.repo ?? (reloadedRepo.policy.source === "repo" ? reloadedRepo.policy.path : null),
                  prevTargetRepoLayer: prevTargetPol?.layers?.repo ?? (prevTargetPol?.source === "repo" ? prevTargetPol.path : null),
                }),
              );
            }
            const reloadedGlobal = await loadScopedPolicyForHost(ctx.parsed, "global", null);
            if (reloadedGlobal.ok && reloadedGlobal.policy.source !== "error") {
              return emitOk(reloadedGlobal.policy, commitGlobalMutationSnap(ctx.targetHost, baseSnap, reloadedRepo.policy, reloadedGlobal.policy, reloadTargetRepo, nowIso));
            }
          }
        }
      }

      if (ctx.parsed.kind === "paired" && res.conflict && res.conflictKind !== "target_path" && hasLiveBase) {
        const baseSnap = cachedBase!, reloaded = await loadScopedPolicyForHost(ctx.parsed, ctx.scope, ctx.repoRoot);
        if (reloaded.ok && reloaded.policy.source !== "error") {
          const nextSnap = decorateSnapshot(
            ctx.scope === "global" ? { ...baseSnap, globalPolicy: reloaded.policy } : ctx.repoRoot && baseSnap.repoRoot === ctx.repoRoot ? { ...baseSnap, policy: reloaded.policy } : baseSnap, true,
          );
          return conflictResult(res, nextSnap, reloaded.policy);
        }
      }

      const snapshot = await buildSnapshotForHost({ hostId: ctx.targetHost, force: true });
      const snapshotFresh = !snapshot.dataStale && !snapshot.cliMissing;
      let resolvedPolicy: PolicySummaryView | undefined, effectiveSnapshot: V1PanelSnapshot = snapshot;
      if (snapshotFresh && ctx.scope === "global" && snapshot.globalPolicy) resolvedPolicy = snapshot.globalPolicy;
      else if (snapshotFresh && ctx.scope === "repo" && ctx.repoRoot && snapshot.repoRoot === ctx.repoRoot) resolvedPolicy = snapshot.policy;
      else {
        const reloaded = await loadScopedPolicyForHost(ctx.parsed, ctx.scope, ctx.repoRoot);
        if (reloaded.ok && reloaded.policy.source !== "error") {
          resolvedPolicy = reloaded.policy;
          if (ctx.scope === "repo" && ctx.repoRoot) {
            recordRepoOverride(ctx.targetHost, ctx.repoRoot, reloaded.policy);
            const hasOv = policyHasRepoOverride(reloaded.policy);
            if (hasOv !== undefined) effectiveSnapshot = { ...effectiveSnapshot, repos: effectiveSnapshot.repos.map((r) => (r.path === ctx.repoRoot ? { ...r, hasOverride: hasOv } : r)) };
          }
          if (ctx.scope === "global") effectiveSnapshot = { ...effectiveSnapshot, globalPolicy: reloaded.policy };
          else if (!snapshotFresh && ctx.repoRoot && effectiveSnapshot.repoRoot === ctx.repoRoot) effectiveSnapshot = { ...effectiveSnapshot, policy: reloaded.policy };
        } else if (!snapshotFresh && snapshot.globalPolicy) {
          const { globalPolicy: _staleGlobal, ...rest } = snapshot;
          effectiveSnapshot = rest;
        }
      }
      if (!res.ok) return conflictResult(res, effectiveSnapshot, resolvedPolicy);
      if (ctx.scope === "global" || mutation?.kind === "promote") invalidateHostRepoPolicyCaches(ctx.targetHost, ctx.scope === "repo" ? ctx.repoRoot : effectiveSnapshot.repoRoot);
      else if (ctx.repoRoot) invalidateRelatedRepoPolicyCaches(ctx.targetHost, ctx.repoRoot, true);
      if (effectiveSnapshot.globalPolicy && effectiveSnapshot.globalPolicy.source !== "error") storeScopedPolicyCache(ctx.targetHost, "global", null, effectiveSnapshot.globalPolicy, false);
      if (resolvedPolicy && resolvedPolicy.source !== "error") storeScopedPolicyCache(ctx.targetHost, ctx.scope, ctx.repoRoot, resolvedPolicy, false);
      persistScopedPolicyCache();
      if (snapshotFresh || resolvedPolicy) orca.panels.post("v1.snapshot.updated", effectiveSnapshot);
      return { ok: true, message: okMsg, ...(resolvedPolicy ? { policy: resolvedPolicy } : {}), snapshot: effectiveSnapshot };
    };

    const executeConfigSaveOnce = async (
      ctx: ResolvedConfigCtx, reqScope: PolicyScope | undefined, patch: PolicySavePatch, expectHash: string | undefined, expectPath: string | undefined, locale: SupportedLocale = currentLocale,
    ) => {
      const startedAt = nowFn();
      const expectOpts = { ...(expectHash !== undefined ? { expectHash } : {}), ...(ctx.scope === "repo" && expectPath !== undefined ? { expectPath } : {}) };
      const saved: RemoteConfigMutationResult = ctx.parsed.kind === "local"
        ? saveLocalScopedPolicyPatch({ scope: ctx.scope, repoRoot: ctx.repoRoot, patch, locale, ...expectOpts })
        : await saveRemotePolicyPatch(ctx.parsed.envName, ctx.repoRoot, patch, remoteOpsFor(locale), { ...(reqScope ? { scope: ctx.scope } : {}), ...expectOpts });
      logDiag({ level: saved.ok ? "info" : "error", event: "v1.config.save", hostId: ctx.targetHost, durationMs: nowFn() - startedAt, detail: saved.ok ? `saved ${ctx.scope} policy` : (saved.error ?? "failed") });
      const okMsg = ctx.scope === "global"
        ? m.worker_config_saved_global({}, lo(locale))
        : ctx.parsed.kind === "local"
          ? m.worker_config_saved_local({}, lo(locale))
          : m.worker_config_saved_remote({ envName: ctx.parsed.envName }, lo(locale));
      const result = await finishConfigMutation(ctx, saved, okMsg, m.worker_config_save_failed({}, lo(locale)), { kind: "save", patch });
      const writtenPath = saved.ok && ctx.scope === "repo" ? (saved.repoPath ?? saved.path ?? undefined) : undefined;
      return { result, writtenHash: saved.ok ? nonEmptyStr(saved.hash) : null, ...(writtenPath !== undefined ? { writtenPath } : {}), ...(saved.conflict ? { conflict: true } : {}) };
    };

    on<ConfigCtxReq & { readonly cachedOnly?: boolean; readonly maxAgeMs?: number }, V1ConfigShowResponse>("v1.config.show", async (req) => {
      await ensureCacheHydrated();
      const ctx = await resolveConfigContext(req), globalLaneKey = configLaneKey(ctx.targetHost, "global", null);
      const globalLaneInFlight = Boolean(configWriteLanes.get(globalLaneKey)?.inFlight);
      const cacheKey = scopedPolicyKey(ctx.targetHost, ctx.scope, ctx.repoRoot);
      let cachedEntry = cacheKey ? lastScopedPolicyByHostRepo.get(cacheKey) : undefined;
      if (!cachedEntry && ctx.scope === "global") {
        const good = goodHostSnap.get(ctx.targetHost);
        if (good?.snap.globalPolicy && good.snap.globalPolicy.source !== "error") {
          const parsedAt = Date.parse(good.snap.lastSuccessAt ?? good.snap.refreshedAt ?? "");
          cachedEntry = { policy: good.snap.globalPolicy, fetchedAtMs: good.liveAt ?? (Number.isFinite(parsedAt) ? parsedAt : 0) };
        }
      }
      if (ctx.scope === "repo" && globalLaneInFlight) cachedEntry = undefined;
      if (req?.cachedOnly) {
        return cachedEntry ? { ok: true, scope: ctx.scope, policy: cachedEntry.policy, cached: true } : { ok: false, scope: ctx.scope, policy: emptyPolicySummary("default", ""), cached: false };
      }
      if (!globalLaneInFlight && typeof req?.maxAgeMs === "number" && req.maxAgeMs > 0 && cachedEntry && isFresh(cachedEntry.fetchedAtMs, req.maxAgeMs)) {
        return { ok: true, scope: ctx.scope, policy: cachedEntry.policy, cached: true };
      }
      if (ctx.scope === "repo" && globalLaneInFlight) await waitConfigLaneIdle(globalLaneKey);
      const res = await loadScopedPolicyForHost(ctx.parsed, ctx.scope, ctx.repoRoot);
      if (ctx.scope === "repo") recordRepoOverride(ctx.targetHost, ctx.repoRoot, res.policy);
      if (res.ok && res.policy.source !== "error") storeScopedPolicyCache(ctx.targetHost, ctx.scope, ctx.repoRoot, res.policy);
      const h = ctx.scope === "global" ? res.policy.hashes?.global : res.policy.hashes?.repo;
      if (res.ok && h) getConfigWriteLane(configLaneKey(ctx.targetHost, ctx.scope, ctx.repoRoot)).latestKnownHash = h;
      return { ok: res.ok && res.policy.source !== "error", scope: ctx.scope, policy: res.policy, ...(res.policy.error ? { error: res.policy.error } : {}) };
    });

    on<ConfigCtxReq & { readonly expectHash?: string; readonly expectPath?: string; readonly patch: PolicySavePatch }, V1ActionResult>("v1.config.save", async (req) => {
      const locale = reqLocale(req);
      const ctx = await resolveConfigContext(req);
      if (ctx.scope === "repo" && !ctx.repoRoot) return { ok: false, error: m.worker_config_missing_repo_save({}, lo(locale)) };
      if (!req?.patch || typeof req.patch !== "object") return { ok: false, error: m.worker_config_empty({}, lo(locale)) };
      const lane = getConfigWriteLane(configLaneKey(ctx.targetHost, ctx.scope, ctx.repoRoot));
      const reqExpectPath = ctx.scope === "repo" && typeof req.expectPath === "string" && req.expectPath.trim() ? req.expectPath.trim() : undefined;
      const sameExpectPath = (a: string | undefined, b: string | undefined) =>
        ctx.scope !== "repo" || a === b || (a !== undefined && b !== undefined && normalizeWorktreePath(a) === normalizeWorktreePath(b));

      if (ctx.scope === "global") invalidateHostRepoPolicyCaches(ctx.targetHost);
      else if (ctx.repoRoot) invalidateRelatedRepoPolicyCaches(ctx.targetHost, ctx.repoRoot, true);
      if (lane.inFlight) {
        return new Promise<V1ActionResult>((resolve) => {
          const tail = lane.pendingSaves[lane.pendingSaves.length - 1];
          if (tail && tail.reqScope === req.scope && tail.expectHash === req.expectHash && sameExpectPath(tail.expectPath, reqExpectPath)) {
            tail.patch = mergePolicySavePatch(tail.patch, req.patch);
            tail.resolveList.push(resolve);
          } else {
            lane.pendingSaves.push({ patch: req.patch, reqScope: req.scope, expectHash: req.expectHash, expectPath: reqExpectPath, locale, resolveList: [resolve] });
          }
        });
      }

      lane.inFlight = true; lane.inFlightBaseHash = req.expectHash;
      lane.idlePromise = new Promise<void>((resolve) => { lane.resolveIdle = resolve; });
      let firstResult: V1ActionResult;
      try {
        let activeChainHash: string | null = null, brokenChainResult: V1ActionResult | null = null, brokenChainPath: string | undefined;
        const chainBaseHashes = new Set<string>(), chainPaths = new Set<string>(), brokenChainHashes = new Set<string>();
        const clearChain = () => { activeChainHash = null; chainBaseHashes.clear(); chainPaths.clear(); };
        const recordChain = (writtenHash: string, reset: boolean, hashes: ReadonlyArray<string | undefined>, paths: ReadonlyArray<string | undefined>) => {
          lane.latestKnownHash = writtenHash;
          if (reset) clearChain();
          activeChainHash = writtenHash;
          for (const h of hashes) if (h !== undefined) chainBaseHashes.add(h);
          chainBaseHashes.add(writtenHash);
          if (ctx.scope === "repo") for (const p of paths) { const norm = p ? normalizeWorktreePath(p) : null; if (norm) chainPaths.add(norm); }
        };
        const first = await executeConfigSaveOnce(ctx, req.scope, req.patch, req.expectHash, reqExpectPath, locale);
        firstResult = first.result;
        if (first.result.ok) { if (first.writtenHash) recordChain(first.writtenHash, false, [req.expectHash], [reqExpectPath, first.writtenPath]); }
        else if (first.conflict && req.expectHash !== undefined) { brokenChainResult = firstResult; brokenChainHashes.add(req.expectHash); brokenChainPath = reqExpectPath; }
        while (lane.pendingSaves.length > 0) {
          const pending = lane.pendingSaves.shift()!;
          if (brokenChainResult && pending.expectHash !== undefined && brokenChainHashes.has(pending.expectHash) && sameExpectPath(pending.expectPath, brokenChainPath)) {
            for (const r of pending.resolveList) r(brokenChainResult);
            continue;
          }
          const normReqPath = pending.expectPath ? normalizeWorktreePath(pending.expectPath) : null;
          const canChain = Boolean(activeChainHash && pending.expectHash !== undefined && (chainBaseHashes.has(pending.expectHash) || pending.expectHash === activeChainHash) && (ctx.scope !== "repo" || pending.expectPath === undefined || (normReqPath && chainPaths.has(normReqPath))));
          const effectiveExpectHash = canChain ? activeChainHash! : pending.expectHash;
          lane.inFlightBaseHash = effectiveExpectHash;
          const next = await executeConfigSaveOnce(ctx, pending.reqScope, pending.patch, effectiveExpectHash, pending.expectPath, pending.locale);
          if (next.result.ok) {
            if (next.writtenHash) { const ext = canChain || activeChainHash === null; recordChain(next.writtenHash, !ext, ext ? [pending.expectHash, effectiveExpectHash] : [pending.expectHash], [pending.expectPath, next.writtenPath]); }
            else clearChain();
            brokenChainResult = null; brokenChainHashes.clear(); brokenChainPath = undefined;
          } else if (next.conflict && canChain) {
            brokenChainResult = next.result; brokenChainHashes.clear();
            for (const h of chainBaseHashes) brokenChainHashes.add(h);
            if (pending.expectHash !== undefined) brokenChainHashes.add(pending.expectHash);
            brokenChainPath = pending.expectPath; clearChain();
          }
          for (const r of pending.resolveList) r(next.result);
        }
      } finally {
        const done = lane.resolveIdle;
        lane.inFlight = false; lane.inFlightBaseHash = undefined; lane.idlePromise = undefined; lane.resolveIdle = undefined;
        done?.();
      }
      return firstResult;
    });

    const runLayeredKeyMutation = async (
      req: (ConfigCtxReq & { readonly keys?: readonly string[] }) | undefined, emptyKeysErr: string, okMsg: string, failMsg: string,
      kind: "unset" | "promote", exec: (ctx: ResolvedConfigCtx, keys: readonly string[]) => Promise<RemoteConfigMutationResult>,
    ): Promise<V1ActionResult> => {
      const locale = reqLocale(req);
      const ctx = await resolveConfigContext(req);
      if (ctx.scope === "repo" && !ctx.repoRoot) return { ok: false, error: m.worker_config_missing_repo({}, lo(locale)) };
      if (!Array.isArray(req?.keys) || req.keys.length === 0) return { ok: false, error: emptyKeysErr };
      const laneKey = configLaneKey(ctx.targetHost, ctx.scope, ctx.repoRoot), globalLaneKey = configLaneKey(ctx.targetHost, "global", null);
      if (kind === "promote") { invalidateHostRepoPolicyCaches(ctx.targetHost, ctx.repoRoot); await Promise.all([waitConfigLaneIdle(laneKey), waitConfigLaneIdle(globalLaneKey)]); }
      else {
        if (ctx.scope === "global") invalidateHostRepoPolicyCaches(ctx.targetHost);
        else if (ctx.repoRoot) invalidateRelatedRepoPolicyCaches(ctx.targetHost, ctx.repoRoot, true);
        await waitConfigLaneIdle(laneKey);
      }
      const res = await exec(ctx, req.keys);
      const result = await finishConfigMutation(ctx, res, okMsg, failMsg, { kind, keys: req.keys });
      if (res.ok) {
        if (kind === "promote") {
          getConfigWriteLane(laneKey).latestKnownHash = res.repoHash !== undefined ? (res.repoHash || null) : (result.policy?.hashes?.repo ?? null);
          getConfigWriteLane(globalLaneKey).latestKnownHash = res.globalHash !== undefined ? (res.globalHash || null) : (result.policy?.hashes?.global ?? null);
        } else {
          getConfigWriteLane(laneKey).latestKnownHash = res.hash ?? (ctx.scope === "global" ? result.policy?.hashes?.global : result.policy?.hashes?.repo) ?? null;
        }
      }
      return result;
    };

    on<ConfigCtxReq & { readonly keys: readonly string[]; readonly expectHash?: string; readonly expectPath?: string }, V1ActionResult>(
      "v1.config.unset",
      (req) => {
        const locale = reqLocale(req);
        return runLayeredKeyMutation(req, m.worker_config_unset_empty({}, lo(locale)), m.settings_unset_ok({}, lo(locale)), m.worker_config_unset_failed({}, lo(locale)), "unset", async (ctx, keys) =>
          ctx.parsed.kind === "local"
            ? unsetLocalPolicyKeys({ scope: ctx.scope, repoRoot: ctx.repoRoot, keys, locale, ...(req.expectHash !== undefined ? { expectHash: req.expectHash } : {}), ...(ctx.scope === "repo" && req.expectPath !== undefined ? { expectPath: req.expectPath } : {}) })
            : unsetRemotePolicyKeys(ctx.parsed.envName, ctx.scope, ctx.repoRoot, keys, req.expectHash, remoteOpsFor(locale), ctx.scope === "repo" ? req.expectPath : undefined),
        );
      },
    );

    on<{ readonly hostId?: string; readonly repoRoot?: string | null; readonly keys: readonly string[]; readonly expectRepoHash?: string; readonly expectGlobalHash?: string; readonly expectRepoPath?: string; readonly locale?: SupportedLocale }, V1ActionResult>(
      "v1.config.promote",
      (req) => {
        const locale = reqLocale(req);
        return runLayeredKeyMutation({ ...req, scope: "repo" }, m.worker_config_promote_empty({}, lo(locale)), m.settings_promoted_ok({}, lo(locale)), m.worker_config_promote_failed({}, lo(locale)), "promote", async (ctx, keys) =>
          ctx.parsed.kind === "local"
            ? promoteLocalPolicyKeys({ repoRoot: ctx.repoRoot!, keys, locale, ...(req.expectRepoHash !== undefined ? { expectRepoHash: req.expectRepoHash } : {}), ...(req.expectGlobalHash !== undefined ? { expectGlobalHash: req.expectGlobalHash } : {}), ...(req.expectRepoPath !== undefined ? { expectRepoPath: req.expectRepoPath } : {}) })
            : promoteRemotePolicyKeys(ctx.parsed.envName, ctx.repoRoot!, keys, { ...(req.expectRepoHash !== undefined ? { repo: req.expectRepoHash } : {}), ...(req.expectGlobalHash !== undefined ? { global: req.expectGlobalHash } : {}), ...(req.expectRepoPath !== undefined ? { repoPath: req.expectRepoPath } : {}) }, remoteOpsFor(locale)),
        );
      },
    );

    const syncHostSwitchInRepoCaches = (targetHost: string, patch: { readonly presence?: "online" | "resting"; readonly paused?: boolean; readonly worktreeBadge?: WorktreeBadgeConfig }, atIso: string) => {
      const prefix = `${targetHost}\0`;
      for (const [k, e] of goodRepoSnap) if (k.startsWith(prefix)) goodRepoSnap.set(k, { ...e, snap: { ...e.snap, ...patch, refreshedAt: atIso, lastSuccessAt: atIso } });
    };

    const handleSwitchLane = async <T extends "online" | "resting" | boolean>(
      req: { readonly hostId?: string; readonly repoRoot?: string | null } | undefined, value: T, lanes: Map<string, SwitchWriteLane<T>>,
      settingKey: "presence" | "paused", toLocalValue: (v: T) => string, toPatch: (v: T) => { readonly presence?: "online" | "resting"; readonly paused?: boolean },
      runRemoteToggle: (envName: string, v: T) => Promise<{ readonly ok: boolean; readonly error?: string }>, failMsg: string, okMsg: (v: T) => string,
    ): Promise<V1ActionResult> => {
      const targetHost = resolveTargetHost(req?.hostId), parsed = parseHostKey(targetHost);
      if (parsed.kind === "local") {
        withLocalStore(deps.v1DbPath, (store) => store.setSetting(settingKey, toLocalValue(value)));
        const snapshot = await buildSnapshotForHost({ hostId: targetHost, ...(req?.repoRoot !== undefined ? { repoRoot: req.repoRoot } : {}), force: true });
        syncHostSwitchInRepoCaches(targetHost, toPatch(value), snapshot.refreshedAt);
        orca.panels.post("v1.snapshot.updated", snapshot);
        return { ok: true, message: okMsg(value), snapshot };
      }

      const lane = lanes.get(targetHost) ?? (lanes.set(targetHost, { inFlight: false }), lanes.get(targetHost)!);
      if (lane.inFlight) {
        return new Promise<V1ActionResult>((resolve) => {
          if (lane.pending) { lane.pending.value = value; if (req?.repoRoot !== undefined) lane.pending.repoRoot = req.repoRoot; lane.pending.resolves.push(resolve); }
          else lane.pending = { value, ...(req?.repoRoot !== undefined ? { repoRoot: req.repoRoot } : {}), resolves: [resolve] };
        });
      }

      const executeRemote = async (targetValue: T): Promise<V1ActionResult> => {
        if (!cacheHydrated) await ensureCacheHydrated();
        await ensurePairedHostIdentity(parsed);
        const res = await runRemoteToggle(parsed.envName, targetValue);
        if (!res.ok) return { ok: false, error: res.error ?? failMsg };
        const baseSnap = lastSnapshotByHost.get(targetHost) ?? goodHostSnap.get(targetHost)?.snap;
        let updatedSnap: V1PanelSnapshot | null = null;
        if (baseSnap && !baseSnap.cliMissing) {
          const nowIso = new Date(nowFn()).toISOString(), patch = toPatch(targetValue);
          updatedSnap = decorateSnapshot({ ...baseSnap, ...patch, ...freshMeta(nowIso) }, true);
          syncHostSwitchInRepoCaches(targetHost, patch, nowIso);
          orca.panels.post("v1.snapshot.updated", updatedSnap);
        }
        return { ok: true, message: okMsg(targetValue), ...(updatedSnap ? { snapshot: updatedSnap } : {}) };
      };
      lane.inFlight = true;
      let firstResult: V1ActionResult;
      try {
        firstResult = await executeRemote(value);
        let lastApplied: T | null = firstResult.ok ? value : null, lastResult = firstResult;
        while (lane.pending) {
          const pending = lane.pending; lane.pending = undefined;
          if (lastApplied === pending.value) { for (const r of pending.resolves) r(lastResult); continue; }
          const nextRes = await executeRemote(pending.value);
          if (nextRes.ok) lastApplied = pending.value;
          lastResult = nextRes;
          for (const r of pending.resolves) r(nextRes);
        }
      } finally { lane.inFlight = false; }
      return firstResult;
    };

    const resolveVerifiedLocalOriginSlug = (repoRoot: string | null | undefined): string | null => {
      if (!repoRoot) return null;
      try {
        const root = resolveRepoRoot(repoRoot);
        const originUrl = resolveOriginUrl(root);
        if (!originUrl) return null;
        const slug = parseRepoSlugFromUrl(originUrl, resolvePrimaryRepoName(root));
        return /^[^/\s]+\/[^/\s]+$/.test(slug) && !/^local\//i.test(slug) ? slug : null;
      } catch {
        return null;
      }
    };

    const resolveLocalRepoSlug = (repoRoot: string | null | undefined): string | null => {
      if (!repoRoot) return null;
      try {
        const root = resolveRepoRoot(repoRoot);
        return parseRepoSlugFromUrl(resolveOriginUrl(root), resolvePrimaryRepoName(root));
      } catch {
        return null;
      }
    };

    const ensureRemoteDelegationCapable = async (targetHost: string, envName: string): Promise<{ readonly supported: boolean; readonly label: string; readonly cliVersion: string | null }> => {
      const existing = lastSnapshotByHost.get(targetHost) ?? goodHostSnap.get(targetHost)?.snap ?? null;
      const label = knownHostEntryByKey.get(targetHost)?.label ?? envName;
      if (existing && !existing.cliMissing && existing.delegation !== undefined) {
        return { supported: existing.delegation.supported === true, label, cliVersion: existing.cliVersion };
      }
      const fresh = await buildSnapshotForHost({ hostId: targetHost, force: true }).catch(() => null);
      return {
        supported: Boolean(fresh && !fresh.cliMissing && fresh.delegation?.supported === true),
        label,
        cliVersion: fresh?.cliVersion ?? existing?.cliVersion ?? null,
      };
    };

    const handleGrantDelegationLease = async (req: {
      readonly hostId?: string;
      readonly repoRoot?: string | null;
      readonly scopeType?: "repo" | "global";
      readonly forDuration?: string | null;
      readonly untilClock?: string | null;
      readonly maxDecisions?: number | null;
      readonly syncRemoteHosts?: boolean;
      readonly locale?: SupportedLocale;
    } | undefined): Promise<V1DelegationLeaseActionResult> => {
      const locale = reqLocale(req);
      const targetHost = resolveTargetHost(req?.hostId);
      const scopeType = req?.scopeType === "repo" ? "repo" : "global";
      const skippedHosts: Array<{ readonly hostId: string; readonly label: string; readonly reason: string }> = [];

      const grantOneHost = async (hk: string, sType: "repo" | "global", repoRootArg: string | null | undefined) => {
        const p = parseHostKey(hk);
        if (p.kind === "local") {
          const loadedPol = repoRootArg ? loadPolicy(repoRootArg) : loadPolicy(process.cwd(), { repoPolicyOverride: null });
          if (!loadedPol.ok) return { ok: false as const, error: loadedPol.error };
          const repoSlug = sType === "repo" ? resolveLocalRepoSlug(repoRootArg) : null;
          const res = withLocalStore(deps.v1DbPath, (store) => grantBoundedDelegationLease({
            store,
            policy: loadedPol.policy,
            scopeType: sType,
            repo: repoSlug,
            ...(req?.forDuration ? { forDuration: req.forDuration } : {}),
            ...(req?.untilClock ? { untilClock: req.untilClock } : {}),
            ...(req?.maxDecisions !== undefined ? { maxDecisions: req.maxDecisions } : {}),
            nowMs: nowFn(),
          }));
          if (!res.ok) return { ok: false as const, error: res.error };
          const snapshot = await buildSnapshotForHost({ hostId: hk, ...(repoRootArg !== undefined ? { repoRoot: repoRootArg } : {}), force: true });
          syncHostSwitchInRepoCaches(hk, { presence: snapshot.presence }, snapshot.refreshedAt);
          orca.panels.post("v1.snapshot.updated", snapshot);
          return { ok: true as const, lease: res.lease, snapshot };
        }
        // Strict P2 capability guard: NEVER send bare `presence resting` to an older remote CLI lacking bounded lease support.
        if (!cacheHydrated) await ensureCacheHydrated();
        await ensurePairedHostIdentity(p);
        const cap = await ensureRemoteDelegationCapable(hk, p.envName);
        if (!cap.supported) {
          const reason = m.worker_lease_remote_unsupported({ label: cap.label, version: cap.cliVersion ? ` (v${cap.cliVersion})` : "" }, lo(locale));
          skippedHosts.push({ hostId: hk, label: cap.label, reason });
          return { ok: false as const, unsupported: true as const, error: reason };
        }
        const remoteRes = await grantRemoteDelegationLease(p.envName, {
          scopeType: sType,
          repoRoot: repoRootArg ?? null,
          forDuration: req?.forDuration ?? null,
          untilClock: req?.untilClock ?? null,
          maxDecisions: req?.maxDecisions ?? null,
        }, remoteOpsFor(locale));
        if (!remoteRes.ok) return { ok: false as const, error: remoteRes.error ?? m.worker_lease_remote_failed({}, lo(locale)) };
        const snapshot = await buildSnapshotForHost({ hostId: hk, ...(repoRootArg !== undefined ? { repoRoot: repoRootArg } : {}), force: true }).catch(() => undefined);
        if (snapshot) {
          syncHostSwitchInRepoCaches(hk, { presence: snapshot.presence }, snapshot.refreshedAt);
          orca.panels.post("v1.snapshot.updated", snapshot);
        }
        return { ok: true as const, lease: remoteRes.lease ?? null, ...(snapshot ? { snapshot } : {}) };
      };

      const primary = await grantOneHost(targetHost, scopeType, req?.repoRoot);
      if (!primary.ok) {
        return { ok: false, error: primary.error, ...(skippedHosts.length > 0 ? { skippedHosts } : {}) };
      }

      if (req?.syncRemoteHosts) {
        const discoveredHosts = await discoverHostEntries(false).catch(() => []);
        const isVerifiedOriginSlug = (s: unknown): s is string =>
          typeof s === "string" && /^[^/\s]+\/[^/\s]+$/.test(s.trim()) && !/^local\//i.test(s.trim());
        const normalizeSlug = (s: string): string => s.trim().toLowerCase();
        const resolveRemoteOriginSlug = async (envName: string, repoPath: string): Promise<string | null> => {
          const stRes = await defaultRunRemote(effectiveRemoteOps)(envName, ["status", "--repo-root", repoPath]).catch(() => null);
          const data = stRes?.ok ? stRes.output?.data : null;
          if (!data) return null;
          if ("verifiedOriginRepo" in data) {
            return isVerifiedOriginSlug(data["verifiedOriginRepo"]) ? data["verifiedOriginRepo"].trim() : null;
          }
          return isVerifiedOriginSlug(data["repo"]) ? data["repo"].trim() : null;
        };
        const resolvePrimaryRepoSlug = async (): Promise<string | null> => {
          if (scopeType !== "repo") return null;
          const parsedPrimary = parseHostKey(targetHost);
          if (parsedPrimary.kind === "local") {
            return resolveVerifiedLocalOriginSlug(req.repoRoot);
          }
          if (req.repoRoot) {
            const liveSlug = await resolveRemoteOriginSlug(parsedPrimary.envName, req.repoRoot);
            if (liveSlug) return liveSlug;
          }
          return isVerifiedOriginSlug(primary.lease?.repo) ? primary.lease!.repo!.trim() : null;
        };
        const primaryRepoSlug = await resolvePrimaryRepoSlug();
        const seenRemoteLower = new Set<string>([toHostKey(targetHost).toLowerCase()]);
        const allRemoteHostIds: string[] = [];
        for (const rawHk of [
          ...discoveredHosts.map((h) => toHostKey(h.hostId)),
          ...Array.from(knownHostEntryByKey.keys()).map((k) => toHostKey(k)),
          ...Array.from(discoveredEnvNames).map((n) => toHostKey(`env:${n}`)),
        ]) {
          const low = rawHk.toLowerCase();
          if (seenRemoteLower.has(low) || parseHostKey(rawHk).kind !== "paired") continue;
          seenRemoteLower.add(low);
          allRemoteHostIds.push(rawHk);
        }
        for (const remoteHk of allRemoteHostIds) {
          const parsedRemote = parseHostKey(remoteHk);
          const lbl = knownHostEntryByKey.get(remoteHk)?.label ?? remoteHk.replace(/^env:/, "");
          let remoteRepoRoot: string | null = null;
          if (scopeType === "repo") {
            if (!primaryRepoSlug) {
              skippedHosts.push({ hostId: remoteHk, label: lbl, reason: m.worker_lease_no_slug({}, lo(locale)) });
              continue;
            }
            const existingSnap = lastSnapshotByHost.get(remoteHk) ?? goodHostSnap.get(remoteHk)?.snap ?? null;
            let remoteRepos = existingSnap?.repos ?? [];
            if (remoteRepos.length === 0 && parsedRemote.kind === "paired") {
              remoteRepos = (await effectiveRemoteOps.listRepos?.(parsedRemote.envName).catch(() => []) ?? []).map((r) => ({ path: r.path, name: r.name }));
            }
            const matches: string[] = [];
            if (parsedRemote.kind === "paired") {
              await ensurePairedHostIdentity(parsedRemote);
              const wantSlug = normalizeSlug(primaryRepoSlug);
              for (const r of remoteRepos) {
                const slug = await resolveRemoteOriginSlug(parsedRemote.envName, r.path);
                if (slug && normalizeSlug(slug) === wantSlug) matches.push(r.path);
              }
            }
            if (matches.length !== 1) {
              const detail = matches.length === 0
                ? m.worker_lease_remote_missing_repo({ label: lbl, slug: primaryRepoSlug }, lo(locale))
                : m.worker_lease_remote_ambiguous({ label: lbl, slug: primaryRepoSlug }, lo(locale));
              skippedHosts.push({ hostId: remoteHk, label: lbl, reason: detail });
              continue;
            }
            remoteRepoRoot = matches[0]!;
          }
          const synced = await grantOneHost(remoteHk, scopeType, scopeType === "repo" ? remoteRepoRoot : null);
          if (!synced.ok && !("unsupported" in synced && synced.unsupported)) {
            skippedHosts.push({ hostId: remoteHk, label: lbl, reason: synced.error });
          }
        }
      }

      const sep = locale === "zh-CN" ? "、" : ", ";
      return {
        ok: true,
        lease: primary.lease,
        message: skippedHosts.length > 0
          ? m.delegation_granted_with_skips({ count: skippedHosts.length, hosts: skippedHosts.map((s) => s.label).join(sep) }, lo(locale))
          : m.delegation_granted({}, lo(locale)),
        ...(primary.snapshot ? { snapshot: primary.snapshot } : {}),
        ...(skippedHosts.length > 0 ? { skippedHosts } : {}),
      };
    };

    const handleRevokeDelegationLease = async (req: { readonly hostId?: string; readonly repoRoot?: string | null; readonly repoOnly?: boolean; readonly locale?: SupportedLocale } | undefined): Promise<V1ActionResult> => {
      const locale = reqLocale(req);
      const targetHost = resolveTargetHost(req?.hostId), parsed = parseHostKey(targetHost);
      if (parsed.kind === "local") {
        const repoSlug = req?.repoOnly ? resolveLocalRepoSlug(req?.repoRoot) : null;
        withLocalStore(deps.v1DbPath, (store) => revokeBoundedDelegationLeases(store, repoSlug, nowFn()));
        const snapshot = await buildSnapshotForHost({ hostId: targetHost, ...(req?.repoRoot !== undefined ? { repoRoot: req.repoRoot } : {}), force: true });
        syncHostSwitchInRepoCaches(targetHost, { presence: snapshot.presence }, snapshot.refreshedAt);
        orca.panels.post("v1.snapshot.updated", snapshot);
        return { ok: true, message: m.delegation_revoked({}, lo(locale)), snapshot };
      }
      if (!cacheHydrated) await ensureCacheHydrated();
      await ensurePairedHostIdentity(parsed);
      const res = await revokeRemoteDelegationLease(parsed.envName, req?.repoOnly ? (req?.repoRoot ?? null) : null, remoteOpsFor(locale));
      if (!res.ok) return { ok: false, error: res.error ?? m.delegation_revoke_failed({}, lo(locale)) };
      const snapshot = await buildSnapshotForHost({ hostId: targetHost, ...(req?.repoRoot !== undefined ? { repoRoot: req.repoRoot } : {}), force: true }).catch(() => undefined);
      if (snapshot) {
        syncHostSwitchInRepoCaches(targetHost, { presence: snapshot.presence }, snapshot.refreshedAt);
        orca.panels.post("v1.snapshot.updated", snapshot);
      }
      return { ok: true, message: m.delegation_revoked({}, lo(locale)), ...(snapshot ? { snapshot } : {}) };
    };

    on<{ readonly hostId?: string; readonly repoRoot?: string | null; readonly scopeType?: "repo" | "global"; readonly forDuration?: string | null; readonly untilClock?: string | null; readonly maxDecisions?: number | null; readonly syncRemoteHosts?: boolean; readonly locale?: SupportedLocale }, V1DelegationLeaseActionResult>(
      "v1.delegation.grantLease",
      (req) => handleGrantDelegationLease(req),
    );
    on<{ readonly hostId?: string; readonly repoRoot?: string | null; readonly repoOnly?: boolean; readonly locale?: SupportedLocale }, V1ActionResult>(
      "v1.delegation.revokeLease",
      (req) => handleRevokeDelegationLease(req),
    );
    on<{ readonly hostId?: string; readonly script?: string | null; readonly timezone?: string | null; readonly locale?: SupportedLocale }, V1DelegationTestScriptResponse>(
      "v1.delegation.testScript",
      async (req) => {
        const locale = reqLocale(req);
        const targetHost = resolveTargetHost(req?.hostId), parsed = parseHostKey(targetHost);
        if (parsed.kind === "local") {
          const loaded = loadPolicy(process.cwd(), { repoPolicyOverride: null });
          const cfg = loaded.ok ? resolveDelegationConfig(loaded.policy) : null;
          const scriptPath = req?.script?.trim() || cfg?.script;
          if (!scriptPath) return { ok: false, error: m.worker_script_missing({}, lo(locale)) };
          const res = await runDelegationScriptProbe({ script: scriptPath, timezone: req?.timezone?.trim() || cfg?.quiet_window?.timezone || "Asia/Shanghai", bypassCache: true });
          return { script: scriptPath, ...res };
        }
        if (!cacheHydrated) await ensureCacheHydrated();
        await ensurePairedHostIdentity(parsed);
        return testRemoteDelegationScript(parsed.envName, req?.script, remoteOpsFor(locale));
      },
    );
    on<{ readonly hostId?: string; readonly caseId: string; readonly action: "accept" | "rollback"; readonly repoRoot?: string | null; readonly locale?: SupportedLocale }, V1ActionResult>(
      "v1.delegation.reviewDecision",
      async (req) => {
        const locale = reqLocale(req);
        const targetHost = resolveTargetHost(req?.hostId), parsed = parseHostKey(targetHost);
        if (!req?.caseId?.trim()) return { ok: false, error: m.worker_decision_missing_id({}, lo(locale)) };
        const action = req.action === "rollback" ? "rollback" : "accept";
        if (parsed.kind === "local") {
          const cliRes = handleDecideReview(parseCliArgs(["decide-review", req.caseId, action === "accept" ? "--accept" : "--rollback"]), { cwd: req.repoRoot || process.cwd(), ...(deps.v1DbPath ? { v1DbPath: deps.v1DbPath } : {}) });
          const snapshot = await buildSnapshotForHost({ hostId: targetHost, ...(req.repoRoot !== undefined ? { repoRoot: req.repoRoot } : {}), force: true });
          orca.panels.post("v1.snapshot.updated", snapshot);
          const data = isObj(cliRes.output.data) ? cliRes.output.data : null;
          if (data?.["alreadyRolledBack"] === true || data?.["manualRequired"] === true || (action === "rollback" && data?.["executed"] === false) || (cliRes.exitCode === 0 && (action === "accept" || data?.["executed"] === true))) {
            const formatted = formatDecisionReviewOutcome(req.caseId, action, data, locale);
            if (formatted) return { ...formatted, snapshot };
          }
          if (cliRes.exitCode === 0) return { ok: true, message: m.worker_decision_updated({}, lo(locale)), snapshot };
          return { ok: false, error: cliRes.output.error?.message ?? cliRes.plainText?.trim() ?? m.delegation_review_failed({}, lo(locale)), snapshot };
        }
        if (!cacheHydrated) await ensureCacheHydrated();
        await ensurePairedHostIdentity(parsed);
        const res = await reviewRemoteDelegationDecision(parsed.envName, req.caseId, action, remoteOpsFor(locale));
        const snapshot = await buildSnapshotForHost({ hostId: targetHost, ...(req.repoRoot !== undefined ? { repoRoot: req.repoRoot } : {}), force: true }).catch(() => undefined);
        if (snapshot) orca.panels.post("v1.snapshot.updated", snapshot);
        return res.ok ? { ok: true, ...(res.message ? { message: res.message } : {}), ...(snapshot ? { snapshot } : {}) } : { ok: false, error: res.error ?? m.delegation_review_failed({}, lo(locale)), ...(snapshot ? { snapshot } : {}) };
      },
    );

    // Hardened legacy v1.presence.set (Oracle P2): routes resting through bounded lease + remote capability guard; never calls bare `presence resting`.
    on<{ readonly hostId?: string; readonly mode: "online" | "resting"; readonly repoRoot?: string | null; readonly locale?: SupportedLocale }, V1ActionResult>("v1.presence.set", (req) =>
      req?.mode === "resting"
        ? handleGrantDelegationLease({ ...(req.hostId ? { hostId: req.hostId } : {}), repoRoot: req.repoRoot ?? null, scopeType: "global", ...(req.locale ? { locale: req.locale } : {}) })
        : handleRevokeDelegationLease({ ...(req?.hostId ? { hostId: req.hostId } : {}), repoRoot: req?.repoRoot ?? null, ...(req?.locale ? { locale: req.locale } : {}) }),
    );
    on<{ readonly hostId?: string; readonly paused: boolean; readonly repoRoot?: string | null; readonly locale?: SupportedLocale }, V1ActionResult>("v1.pause.set", (req) => {
      const locale = reqLocale(req);
      return handleSwitchLane(req, Boolean(req?.paused), pauseWriteLanes, "paused", (p) => (p ? "1" : "0"), (p) => ({ paused: p }), (env, p) => setRemotePaused(env, p, remoteOpsFor(locale)), m.notice_pause_failed({}, lo(locale)), (p) => (p ? m.worker_pause_on({}, lo(locale)) : m.worker_pause_off({}, lo(locale))));
    });
    on<{ readonly hostId?: string; readonly enabled?: boolean; readonly style?: WorktreeBadgeStyle; readonly repoRoot?: string | null; readonly locale?: SupportedLocale }, V1ActionResult>("v1.worktreeBadge.set", async (req) => {
      const locale = reqLocale(req);
      const targetHost = resolveTargetHost(req?.hostId);
      const parsed = parseHostKey(targetHost);
      const curCfg = (lastSnapshotByHost.get(targetHost) ?? goodHostSnap.get(targetHost)?.snap)?.worktreeBadge ?? { enabled: true, style: "emoji" as const };
      const nextCfg: WorktreeBadgeConfig = {
        enabled: typeof req?.enabled === "boolean" ? req.enabled : curCfg.enabled,
        style: isWorktreeBadgeStyle(req?.style) ? req.style : curCfg.style,
      };
      const okMsg = (cfg: WorktreeBadgeConfig) => (req?.style !== undefined && req?.enabled === undefined ? m.notice_badge_style_updated({}, lo(locale)) : cfg.enabled ? m.notice_badge_enabled({}, lo(locale)) : m.notice_badge_disabled({}, lo(locale)));
      if (parsed.kind === "local") {
        const store = new SqliteV1Store(deps.v1DbPath ?? defaultV1DbPath());
        let saved: WorktreeBadgeConfig;
        try {
          const prev = loadWorktreeBadgeConfig(store);
          saved = saveWorktreeBadgeConfig(store, nextCfg);
          const localOrca = new OrcaCliPort();
          if (!saved.enabled) {
            await reconcileWorktreeBadges(store, localOrca, { forceClearAll: true }).catch(() => {});
          } else if (saved.style !== prev.style) {
            await refreshActiveWorktreeBadgesForStyle(store, localOrca, saved.style).catch(() => {});
          }
        } finally {
          store.close();
        }
        const snapshot = await buildSnapshotForHost({ hostId: targetHost, ...(req?.repoRoot !== undefined ? { repoRoot: req.repoRoot } : {}), force: true });
        syncHostSwitchInRepoCaches(targetHost, { worktreeBadge: saved }, snapshot.refreshedAt);
        orca.panels.post("v1.snapshot.updated", snapshot);
        return { ok: true, message: okMsg(saved), snapshot };
      }
      const lane = badgeWriteLanes.get(targetHost) ?? badgeWriteLanes.set(targetHost, { inFlight: false }).get(targetHost)!;
      if (lane.inFlight) {
        return new Promise<V1ActionResult>((resolve) => {
          if (lane.pending) { lane.pending.value = nextCfg; if (req?.repoRoot !== undefined) lane.pending.repoRoot = req.repoRoot; lane.pending.resolves.push(resolve); }
          else lane.pending = { value: nextCfg, ...(req?.repoRoot !== undefined ? { repoRoot: req.repoRoot } : {}), resolves: [resolve] };
        });
      }
      const executeRemote = async (cfg: WorktreeBadgeConfig): Promise<V1ActionResult> => {
        if (!cacheHydrated) await ensureCacheHydrated();
        await ensurePairedHostIdentity(parsed);
        const res = await setRemoteWorktreeBadge(parsed.envName, cfg, effectiveRemoteOps);
        if (!res.ok) return { ok: false, error: res.error ?? m.notice_badge_failed({}, lo()) };
        const baseSnap = lastSnapshotByHost.get(targetHost) ?? goodHostSnap.get(targetHost)?.snap;
        let updatedSnap: V1PanelSnapshot | null = null;
        if (baseSnap && !baseSnap.cliMissing) {
          const nowIso = new Date(nowFn()).toISOString();
          updatedSnap = decorateSnapshot({ ...baseSnap, worktreeBadge: cfg, ...freshMeta(nowIso) }, true);
          syncHostSwitchInRepoCaches(targetHost, { worktreeBadge: cfg }, nowIso);
          orca.panels.post("v1.snapshot.updated", updatedSnap);
        }
        return { ok: true, message: okMsg(cfg), ...(updatedSnap ? { snapshot: updatedSnap } : {}) };
      };
      lane.inFlight = true;
      let firstResult: V1ActionResult;
      try {
        firstResult = await executeRemote(nextCfg);
        let lastApplied: WorktreeBadgeConfig | null = firstResult.ok ? nextCfg : null, lastResult = firstResult;
        while (lane.pending) {
          const pending = lane.pending; lane.pending = undefined;
          if (lastApplied && lastApplied.enabled === pending.value.enabled && lastApplied.style === pending.value.style) {
            for (const r of pending.resolves) r(lastResult);
            continue;
          }
          const nextRes = await executeRemote(pending.value);
          if (nextRes.ok) lastApplied = pending.value;
          lastResult = nextRes;
          for (const r of pending.resolves) r(nextRes);
        }
      } finally { lane.inFlight = false; }
      return firstResult;
    });

    const setGuidanceCache = (hostId: string, status: GuidanceStatusPayload | null): void => {
      if (status) guidanceCacheByHost.set(hostId, { atMs: nowFn(), status });
      else guidanceCacheByHost.delete(hostId);
      persistGuidanceCache();
    };

    const quotaCacheByHost = new Map<string, CachedQuotaEntry>();
    const inFlightQuotas = new Map<string, Promise<V1QuotasListResponse>>();

    const fetchHostQuotas = async (targetHost: string, force: boolean, cachedOnly = false): Promise<V1QuotasListResponse> => {
      const cached = quotaCacheByHost.get(targetHost);
      if (cachedOnly) {
        return cached
          ? { ok: true, hostId: targetHost, agents: cached.agents, ...(cached.installedAgents ? { installedAgents: cached.installedAgents } : {}), ...(cached.fetchedAt ? { fetchedAt: cached.fetchedAt } : {}), cached: true }
          : { ok: false, hostId: targetHost, agents: [], cached: false };
      }
      if (!force && cached && isFresh(cached.atMs, QUOTA_TTL_MS)) {
        return { ok: true, hostId: targetHost, agents: cached.agents, ...(cached.installedAgents ? { installedAgents: cached.installedAgents } : {}), ...(cached.fetchedAt ? { fetchedAt: cached.fetchedAt } : {}), cached: true };
      }
      if (force) invalidatePolicyTestCache(targetHost);
      const parsed = parseHostKey(targetHost);
      return dedupeInFlight(inFlightQuotas, targetHost, force, async () => {
        if (parsed.kind === "local") {
          try {
            const [agents, installedRaw] = await Promise.all([
              deps.listRateLimits ? deps.listRateLimits() : new OrcaCliPort().listRateLimits(),
              resolveLocalInstalledAgentsAsync(force, { allowModelDerived: false }).catch(() => [] as readonly { readonly id: string }[]),
            ]);
            const installedAgents = Array.from(new Set(installedRaw.map((a) => a.id.trim().toLowerCase()).filter(Boolean)));
            const fetchedAt = new Date(nowFn()).toISOString();
            quotaCacheByHost.set(targetHost, { atMs: nowFn(), agents, installedAgents, fetchedAt });
            return { ok: true, hostId: targetHost, agents, installedAgents, fetchedAt };
          } catch (err) {
            return { ok: false, hostId: targetHost, agents: [], error: errText(err, m.worker_quotas_read_failed({}, lo())) };
          }
        }
        await ensurePairedHostIdentity(parsed);
        const r = await loadRemoteQuotas(parsed.envName, effectiveRemoteOps);
        if (r.ok) {
          quotaCacheByHost.set(targetHost, {
            atMs: nowFn(), agents: r.agents,
            ...(r.installedAgents ? { installedAgents: r.installedAgents } : {}),
            ...(r.fetchedAt ? { fetchedAt: r.fetchedAt } : {}),
          });
        }
        return {
          ok: r.ok, hostId: targetHost, agents: r.agents,
          ...(r.installedAgents ? { installedAgents: r.installedAgents } : {}),
          ...(r.fetchedAt ? { fetchedAt: r.fetchedAt } : {}),
          ...(r.unsupported ? { unsupported: true } : {}),
          ...(r.error ? { error: r.error } : {}),
        };
      });
    };

    on<{ readonly hostId?: string; readonly force?: boolean; readonly cachedOnly?: boolean }, V1QuotasListResponse>("v1.quotas.list", async (req) => {
      return fetchHostQuotas(resolveTargetHost(req?.hostId), Boolean(req?.force), Boolean(req?.cachedOnly));
    });

    on<{ readonly hostId?: string; readonly force?: boolean; readonly cachedOnly?: boolean }, V1GuidanceStatusResponse>("v1.guidance.status", async (req) => {
      await ensureCacheHydrated();
      const targetHost = resolveTargetHost(req?.hostId), cached = guidanceCacheByHost.get(targetHost), force = Boolean(req?.force);
      if (req?.cachedOnly) return cached ? { ok: true, hostId: targetHost, status: cached.status, cached: true } : { ok: false, hostId: targetHost, cached: false };
      if (!force && cached && isFresh(cached.atMs, GUIDANCE_TTL_MS)) return { ok: true, hostId: targetHost, status: cached.status, cached: true };
      const parsed = parseHostKey(targetHost);
      return dedupeInFlight(inFlightGuidance, targetHost, force, async () => {
        if (parsed.kind === "local") {
          try {
            const status = buildGuidanceStatus({ ...localDbOpts, installedAgents: await resolveLocalInstalledAgentsAsync(force) });
            setGuidanceCache(targetHost, status);
            return { ok: true, hostId: targetHost, status };
          } catch (err) { return { ok: false, hostId: targetHost, error: errText(err, m.worker_guidance_read_failed({}, lo())) }; }
        }
        await ensurePairedHostIdentity(parsed);
        const r = await loadRemoteGuidanceStatus(parsed.envName, effectiveRemoteOps);
        if (r.ok && r.status) setGuidanceCache(targetHost, r.status);
        return { ok: r.ok, hostId: targetHost, ...(r.status ? { status: r.status } : {}), ...(r.error ? { error: r.error } : {}) };
      });
    });

    on<{ readonly hostId?: string; readonly action: "install" | "uninstall" | "on" | "off"; readonly agent?: string; readonly locale?: SupportedLocale }, V1GuidanceActionResponse>("v1.guidance.action", async (req) => {
      const locale = reqLocale(req);
      const targetHost = resolveTargetHost(req?.hostId), action = req?.action;
      const agent = typeof req?.agent === "string" && req.agent.trim() ? req.agent.trim() : undefined;
      if (action !== "install" && action !== "uninstall" && action !== "on" && action !== "off") return { ok: false, hostId: targetHost, error: m.worker_guidance_invalid_action({}, lo(locale)) };
      const okLabel = {
        install: agent ? m.worker_guidance_install_agent({ agent }, lo(locale)) : m.worker_guidance_install_all({}, lo(locale)),
        uninstall: agent ? m.worker_guidance_uninstall_agent({ agent }, lo(locale)) : m.worker_guidance_uninstall_all({}, lo(locale)),
        on: m.guidance_on_ok({}, lo(locale)),
        off: m.guidance_off_ok({}, lo(locale)),
      }[action];
      const parsed = parseHostKey(targetHost);
      if (parsed.kind === "local") {
        try {
          await ensureCacheHydrated();
          if (action === "on" || action === "off") {
            withLocalStore(deps.v1DbPath, (store) => store.setSetting("guidance", action === "on" ? "1" : "0"));
            const existing = guidanceCacheByHost.get(targetHost);
            const status = existing ? flipGuidanceStatusEnabled(existing.status, action === "on", locale) : buildGuidanceStatus({ ...localDbOpts, installedAgents: await resolveLocalInstalledAgentsAsync(false) });
            setGuidanceCache(targetHost, status);
            return { ok: true, hostId: targetHost, status, message: okLabel };
          }
          const installedAgents = await resolveLocalInstalledAgentsAsync(false);
          const res = await handleGuidance(parseCliArgs(["guidance", action, ...(agent ? ["--agent", agent] : [])]), { cwd: process.cwd(), ...localDbOpts }, { installedAgents });
          if (res.exitCode !== 0 || !res.output.ok) return { ok: false, hostId: targetHost, error: res.output.error?.message ?? m.guidance_update_failed({}, lo(locale)) };
          const warnings = res.output.warnings ?? [], data = res.output.data as Record<string, unknown> | undefined;
          const status: GuidanceStatusPayload = data && typeof data["enabled"] === "boolean" && Array.isArray(data["agents"])
            ? { enabled: data["enabled"], agents: data["agents"] as GuidanceStatusPayload["agents"] }
            : buildGuidanceStatus({ ...localDbOpts, installedAgents });
          setGuidanceCache(targetHost, status);
          return { ok: true, hostId: targetHost, status, message: formatLocalizedGuidanceActionMessage(okLabel, parseCodexTrustReceipt(data?.["codexTrust"]), warnings, locale), ...(warnings.length ? { warnings } : {}) };
        } catch (err) { return { ok: false, hostId: targetHost, error: errText(err, m.guidance_update_failed({}, lo(locale))) }; }
      }
      await ensurePairedHostIdentity(parsed);
      const r = await runRemoteGuidanceAction(parsed.envName, action, agent, remoteOpsFor(locale));
      if (!r.ok) return { ok: false, hostId: targetHost, error: r.error ?? m.worker_guidance_remote_failed({}, lo(locale)) };
      setGuidanceCache(targetHost, r.status ?? null);
      const warnings = r.warnings ?? [];
      return { ok: true, hostId: targetHost, ...(r.status ? { status: r.status } : {}), message: formatLocalizedGuidanceActionMessage(okLabel, r.codexTrust ?? null, warnings, locale), ...(warnings.length ? { warnings } : {}) };
    });

    on<{ readonly hostId?: string; readonly reinstall?: boolean; readonly repoRoot?: string | null; readonly locale?: SupportedLocale }, V1ActionResult>("v1.installCli", async (req) => {
      const locale = reqLocale(req);
      const targetHost = resolveTargetHost(req?.hostId), parsed = parseHostKey(targetHost), startedAt = Date.now();
      if (parsed.kind === "local") {
        const inst = installLocalCliFn();
        logDiag({ level: inst.installedPath ? "info" : "error", event: "v1.installCli", hostId: "local", durationMs: Date.now() - startedAt, detail: inst.installedPath ? `local cli ready at ${inst.installedPath}` : (inst.error ?? "install failed") });
        if (!inst.installedPath) return { ok: false, error: inst.error ?? m.worker_cli_install_failed({}, lo(locale)) };
        const snapshot = await buildSnapshotForHost({ hostId: "local", ...(req?.repoRoot !== undefined ? { repoRoot: req.repoRoot } : {}), force: true });
        return { ok: true, message: inst.preserved ? m.worker_cli_preserved({ path: inst.installedPath }, lo(locale)) : m.worker_cli_ready({ path: inst.installedPath }, lo(locale)), snapshot };
      }
      const res = await installRemoteCli(parsed.envName, remoteOpsFor(locale));
      logDiag({ level: res.ok ? "info" : "error", event: "v1.installCli", hostId: targetHost, durationMs: Date.now() - startedAt, detail: `v${PLUGIN_VERSION}: ${res.message}` });
      if (!res.ok) return { ok: false, error: res.message };
      if (Date.now() - startedAt >= 85_000) { void refreshAndPost(targetHost, req?.repoRoot).catch(() => {}); return { ok: true, message: res.message }; }
      return { ok: true, message: res.message, snapshot: await refreshAndPost(targetHost, req?.repoRoot) };
    });

    on<{ readonly hostId?: string; readonly repoRoot?: string | null; readonly locale?: SupportedLocale }, V1CheckUpdateResponse>("v1.checkUpdate", async (req) => {
      const locale = reqLocale(req);
      const targetHost = resolveTargetHost(req?.hostId), startedAt = nowFn(), latestRes = await fetchLatestTagFn();
      const parsedLatest = latestRes.ok && latestRes.tag ? normalizeVersion(latestRes.tag) : null;
      if (parsedLatest) latestRemoteVersion = parsedLatest;
      const snapshot = await buildSnapshotForHost({ hostId: targetHost, ...(req?.repoRoot !== undefined ? { repoRoot: req.repoRoot } : {}), force: true });
      const latestVersion = latestCliVer(), currentVersion = snapshot.cliVersion;
      const updateAvailable = Boolean(currentVersion && compareSemver(latestVersion, currentVersion) > 0);
      const message = !latestRes.ok ? m.worker_cli_check_failed({ error: latestRes.error ?? "network error" }, lo(locale))
        : snapshot.cliMissing ? m.worker_cli_check_missing({ plugin: PLUGIN_VERSION }, lo(locale))
          : compareSemver(latestVersion, PLUGIN_VERSION) > 0 ? m.worker_cli_check_newer({ latest: latestVersion, plugin: PLUGIN_VERSION }, lo(locale))
            : updateAvailable ? m.worker_cli_check_sync({ plugin: PLUGIN_VERSION, current: currentVersion ?? "" }, lo(locale))
              : m.worker_cli_check_up_to_date({ version: currentVersion ?? PLUGIN_VERSION }, lo(locale));
      logDiag({ level: latestRes.ok ? "info" : "warn", event: "v1.checkUpdate", hostId: targetHost, durationMs: nowFn() - startedAt, detail: `latest=${latestVersion} current=${currentVersion ?? "missing"} updateAvailable=${String(updateAvailable)}${latestRes.error ? ` err=${latestRes.error}` : ""}` });
      return { ok: latestRes.ok, latestVersion, currentVersion, updateAvailable, message, snapshot };
    });

    on<{ readonly hostId?: string }, V1DiagnosticsListResponse>("diagnostics.list", async (req) => { await ensureDiagHydrated(); return buildHostDiagReport(resolveTargetHost(req?.hostId)); });
    on<{ readonly text?: string }, { readonly ok: boolean }>("diagnostics.copy", async (req) => {
      const text = typeof req?.text === "string" ? req.text : "";
      return { ok: text.length > 0 && text.length <= DIAG_COPY_MAX_CHARS ? await copyClipboardFn(redactSecrets(text)) : false };
    });
    on<{ readonly hostId?: string; readonly text?: string }, V1DiagnosticsExportResponse>("diagnostics.export", async (req) => {
      await ensureDiagHydrated();
      try {
        const targetHost = resolveTargetHost(req?.hostId);
        const content = typeof req?.text === "string" && req.text.trim() ? redactSecrets(req.text) : buildHostDiagReport(targetHost).reportText;
        const logsDir = deps.exportLogsDir ?? join(homedir(), ".local", "state", "owlgate", "logs");
        mkdirSync(logsDir, { recursive: true });
        const filePath = join(logsDir, `owlgate-diag-${new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19)}.log`);
        writeFileSync(filePath, content, "utf8");
        logDiag({ level: "info", event: "diagnostics.export", hostId: targetHost, detail: `exported to ${filePath}` });
        return { ok: true, path: filePath };
      } catch (err) { return { ok: false, error: errText(err) }; }
    });
    on<{ readonly hostId?: string }, { readonly ok: boolean }>("diagnostics.clear", async (req) => {
      await ensureDiagHydrated();
      if (req?.hostId) diagBuffer.clearHost(req.hostId); else diagBuffer.clear();
      if (diagFlushTimer !== null) { clearTimeout(diagFlushTimer); diagFlushTimer = null; }
      diagDirty = false;
      void orca.storage.set(STORAGE.diagLogs, diagBuffer.list()).catch(() => {});
      return { ok: true };
    });

    const resolveWorkspaceIdForHost = async (targetHost: string, worktreePath: string, workspaceIdHint?: string | null): Promise<string | null> => {
      const targetNorm = normalizeWorktreePath(worktreePath);
      if (!targetNorm) return null;
      await ensureCacheHydrated();
      const matchesHost = (id: string, entries: readonly OrcaCliHostEntry[]): boolean => {
        const rawWsHost = wtIdx.workspaceHostById.get(id);
        if (targetHost === "local") return rawWsHost === "local";
        return Boolean(rawWsHost) && canonicalizeWorkspaceHost(rawWsHost, entries) === targetHost;
      };
      const matchesRow = (id: string, entries: readonly OrcaCliHostEntry[]): boolean => {
        const rawPath = wtIdx.workspacePathById.get(id);
        return Boolean(rawPath && normalizeWorktreePath(rawPath) === targetNorm && matchesHost(id, entries));
      };
      const scan = (entries: readonly OrcaCliHostEntry[]): string | null => {
        const hint = workspaceIdHint?.trim() || "";
        if (hint && matchesRow(hint, entries)) return hint;
        for (const [id, rawPath] of wtIdx.workspacePathById) {
          if (normalizeWorktreePath(rawPath) === targetNorm && matchesHost(id, entries)) return id;
        }
        return null;
      };
      const hasKnownTarget = targetHost === "local" || knownHostEntryByKey.has(targetHost.toLowerCase());
      let entries: readonly OrcaCliHostEntry[] = targetHost === "local" ? [] : hasKnownTarget ? [...knownHostEntryByKey.values()] : [];
      if (hasKnownTarget) {
        const fastHit = scan(entries);
        if (fastHit) return fastHit;
        await refreshWorkspaceIndex();
        const afterRefresh = scan(entries);
        if (afterRefresh) return afterRefresh;
      }
      if (targetHost !== "local") {
        entries = await discoverHostEntries(false);
        const afterDiscover = scan(entries);
        if (afterDiscover) return afterDiscover;
        if (!hasKnownTarget) {
          await refreshWorkspaceIndex();
          return scan(entries);
        }
      }
      return null;
    };

    on<V1JumpRequest & { readonly hostId?: string; readonly locale?: SupportedLocale }, V1JumpResult>("v1.jump", async (req) => {
      const locale = reqLocale(req);
      const startedAt = nowFn(), targetHost = resolveTargetHost(req?.hostId), parsed = parseHostKey(targetHost);
      const fallbackTid = !req?.terminalHandle && req?.running !== false && req?.sessionId
        ? (liveTerminalBySessionId.get(`${targetHost}\0${req.sessionId}`)?.terminalId ?? null)
        : null;
      const effectiveReq = fallbackTid ? { ...req, terminalHandle: fallbackTid } : req;
      const workspaceIdHint = await resolveWorkspaceIdForHost(targetHost, effectiveReq?.worktreePath ?? "", effectiveReq?.workspaceId);
      const resolveWsMs = Math.max(0, Math.round(nowFn() - startedAt));
      const via = parsed.kind === "paired" && !workspaceIdHint ? "cli_fallback" : "host_api";
      const res = via === "cli_fallback" && parsed.kind === "paired"
        ? await (deps.jumpPairedEnv ?? ((e, r, o) => jumpPairedEnvViaCli(e, r, o)))(parsed.envName, effectiveReq, { locale })
        : await jumpToV1Session(orca, effectiveReq, { hostId: targetHost, workspaceIdHint, locale });
      logDiag({
        level: res.ok ? "info" : "warn", event: "v1.jump", hostId: targetHost, durationMs: Math.max(0, Math.round(nowFn() - startedAt)),
        detail: `via=${via} mode=${res.mode} resolveWsMs=${resolveWsMs} running=${Boolean(effectiveReq?.running)} allowResume=${effectiveReq?.allowResume !== false}${res.message ? ` msg=${res.message}` : ""}`,
      });
      return res;
    });

    on<V1OpenFileRequest & { readonly locale?: SupportedLocale }, V1OpenFileResponse>("v1.openFile", async (req) => {
      const locale = reqLocale(req);
      if (orca.host.has && !orca.host.has("editor.open")) {
        return { ok: false, message: m.worker_open_file_unsupported({}, lo(locale)) };
      }
      const targetHost = resolveTargetHost(req?.hostId);
      const worktreePath = typeof req?.worktreePath === "string" ? req.worktreePath : "";
      const rawFile = typeof req?.file === "string" ? req.file : "";
      const relPath = normalizeFindingPathForEditor(worktreePath, rawFile);
      if (!relPath) return { ok: false, message: m.worker_open_file_invalid_path({}, lo(locale)) };
      const workspaceId = await resolveWorkspaceIdForHost(targetHost, worktreePath);
      if (!workspaceId) return { ok: false, message: m.worker_open_file_no_ws({}, lo(locale)) };
      try {
        await orca.host.call("editor.open", { workspaceId, path: relPath });
        if (lastFocusedWorkspaceId !== workspaceId && (!orca.host.has || orca.host.has("workspace.open"))) {
          await orca.host.call("workspace.open", { workspaceId }).catch(() => {});
        }
        return { ok: true };
      } catch (err) {
        const detail = errText(err);
        logDiag({ level: "warn", event: "v1.openFile", hostId: targetHost, detail: `${relPath}: ${detail}` });
        return { ok: false, message: m.worker_open_file_failed({ detail }, lo()) };
      }
    });

    on<{ readonly hostId?: string; readonly repoRoot?: string; readonly slug: string; readonly locale?: SupportedLocale }, { readonly ok: boolean; readonly id?: string; readonly path?: string; readonly error?: string; readonly snapshot?: V1PanelSnapshot }>("v1.rubrics.createTemplate", async (req) => {
      const locale = reqLocale(req);
      const targetHost = resolveTargetHost(req?.hostId), parsed = parseHostKey(targetHost);
      if (parsed.kind !== "local") {
        return { ok: false, error: m.rubrics_remote_create_unsupported({}, lo(locale)) };
      }
      const gate = checkGateInitiationWithDb({ cwd: req?.repoRoot ?? process.cwd(), v1DbPath: defaultV1DbPath() });
      if (!gate.allowed) return { ok: false, error: gate.reason };
      const repoRoot = req?.repoRoot ?? selectedRepoByHost.get(targetHost) ?? (await resolveCurrentRepoRoot());
      if (!repoRoot) return { ok: false, error: m.worker_config_missing_repo({}, lo(locale)) };
      const created = createStarterRubricFile(repoRoot, typeof req?.slug === "string" ? req.slug : "");
      if (!created.ok) return { ok: false, error: created.error };
      if (!orca.host.has || orca.host.has("editor.open")) {
        const wsId = await resolveWorkspaceIdForHost(targetHost, repoRoot);
        const relPath = normalizeFindingPathForEditor(repoRoot, created.path);
        if (wsId && relPath) await orca.host.call("editor.open", { workspaceId: wsId, path: relPath }).catch(() => {});
      }
      const snapshot = await buildSnapshotForHost({ hostId: targetHost, repoRoot, force: true }).catch(() => undefined);
      if (snapshot) orca.panels.post("v1.snapshot.updated", snapshot);
      return { ok: true, id: created.id, path: created.path, ...(snapshot ? { snapshot } : {}) };
    });

    on<{ readonly hostId?: string; readonly repoRoot?: string; readonly force?: boolean }, PolicyTestView>("v1.policyTest", async (req) => {
      const targetHost = resolveTargetHost(req?.hostId), parsed = parseHostKey(targetHost);
      const repoRoot = req?.repoRoot ?? selectedRepoByHost.get(targetHost) ?? (parsed.kind === "local" ? await resolveCurrentRepoRoot() : null);
      if (!repoRoot) return { ok: false, error: m.worker_config_missing_repo({}, lo()) };
      const force = Boolean(req?.force);
      const cacheKey = policyTestCacheKey(targetHost, repoRoot);
      if (!force) {
        const cachedEntry = policyTestCache.get(cacheKey);
        if (cachedEntry && cachedEntry.result.ok && isFresh(cachedEntry.atMs, POLICY_TEST_TTL_MS)) {
          return cachedEntry.result;
        }
      } else {
        policyTestCache.delete(cacheKey);
        policyTestCacheGenByHost.set(targetHost, (policyTestCacheGenByHost.get(targetHost) ?? 0) + 1);
      }
      return dedupeInFlight(inFlightPolicyTest, cacheKey, force, async () => {
        const startGen = policyTestCacheGenByHost.get(targetHost) ?? 0;
        let res: PolicyTestView;
        if (parsed.kind === "paired") {
          await ensurePairedHostIdentity(parsed);
          res = await runRemotePolicyTest(parsed.envName, repoRoot, effectiveRemoteOps);
        } else {
          const cached = modelCacheByHost.get("local");
          const freshModels = cached && cached.ttlMs > 0 && nowFn() - cached.atMs < cached.ttlMs && !cached.error && !cached.warnings?.length ? cached.models : undefined;
          res = await runV1PolicyTest(repoRoot, {
            ...(freshModels ? { availableModels: freshModels } : {}),
            listModels: async () => { const r = await listModelsFn(null); storeModelCache("local", r); return r.models; },
            listRateLimits: async () => (await fetchHostQuotas("local", false)).agents,
            listWorktreeAgents: async () => {
              const targetWsId = [...wtIdx.workspacePathById].find(([id, p]) => p === repoRoot && (wtIdx.workspaceHostById.get(id) ?? "local") === "local")?.[0];
              if (targetWsId && (!orca.host.has || orca.host.has("agents.list"))) {
                try {
                  const raw = (await orca.host.call("agents.list", supportsHostApiMinor(orca.api, 10) ? { workspaceId: targetWsId } : {})) as { readonly agents?: ReadonlyArray<{ readonly agent?: string | null; readonly state?: string; readonly workspaceId?: string; readonly worktreePath?: string }> } | null;
                  const mapped = (raw?.agents ?? [])
                    .filter((a) => typeof a?.agent === "string" && a.agent.trim().length > 0 && (!a.workspaceId || a.workspaceId === targetWsId) && (!a.worktreePath || a.worktreePath === repoRoot))
                    .map((a) => ({ agent: a.agent!.trim(), ...(a.state ? { state: a.state } : {}) }));
                  if (mapped.length > 0) return mapped;
                } catch {}
              }
              return listWorktreeAgentsAsync(`path:${repoRoot}`);
            },
          });
        }
        if (res.ok && (policyTestCacheGenByHost.get(targetHost) ?? 0) === startGen) {
          policyTestCache.set(cacheKey, { atMs: nowFn(), result: res });
        }
        return res;
      });
    });

    const setLiveTerminal = (hostId: string, sessionId: string, terminalId: string, workspaceId?: string): void => {
      const key = `${hostId}\0${sessionId}`;
      if (liveTerminalBySessionId.has(key)) liveTerminalBySessionId.delete(key);
      liveTerminalBySessionId.set(key, { terminalId, ...(workspaceId ? { workspaceId } : {}) });
      while (liveTerminalBySessionId.size > MAX_LIVE_TERMINAL_ENTRIES) {
        const oldest = liveTerminalBySessionId.keys().next().value;
        if (oldest !== undefined) liveTerminalBySessionId.delete(oldest);
        else break;
      }
    };

    const resolveKnownHostToken = (rawHostId: string): string | null => {
      const raw = rawHostId.trim();
      if (!raw || raw === "local") return "local";
      if (raw.startsWith("env:")) return canonicalizeWorkspaceHost(raw, cachedHostEntries);
      if (raw.startsWith("ssh:")) {
        const sshName = raw.slice(4).toLowerCase();
        return cachedHostEntries.find((e) => e.kind === "environment" && !e.runtimeId && !e.envId && e.envName?.toLowerCase() === sshName)?.hostId ?? null;
      }
      const idToken = raw.startsWith("runtime:") ? raw.slice(8) : raw;
      return cachedHostEntries.find((e) => e.kind === "environment" && (e.runtimeId === idToken || e.envId === idToken || e.envName?.toLowerCase() === idToken.toLowerCase()))?.hostId ?? null;
    };

    const resolveKnownEventHost = (wsListId: string | null, wsId: string | null): string | null => {
      for (const id of [wsListId, wsId]) {
        if (!id) continue;
        const rawWsHost = wtIdx.workspaceHostById.get(id);
        if (rawWsHost) {
          const resolved = resolveKnownHostToken(rawWsHost);
          if (resolved) return resolved;
        }
        const byId = wtIdx.byWorktreeId.get(id);
        if (byId) return byId;
        const repoId = extractRepoIdFromWorktreeId(id);
        if (repoId) {
          if (wtIdx.localRepoIdSet.has(repoId)) return "local";
          const byRepo = wtIdx.byRepoId.get(repoId);
          if (byRepo) return byRepo;
        }
        if (id.includes("|")) {
          const resolved = resolveKnownHostToken(id.slice(0, id.indexOf("|")));
          if (resolved && resolved !== "local") return resolved;
        }
      }
      return null;
    };

    const scheduleWorkspaceIndexRefresh = (): void => {
      if (wsIndexRefreshTimer !== null) clearTimeout(wsIndexRefreshTimer);
      wsIndexRefreshTimer = setTimeout(() => {
        wsIndexRefreshTimer = null;
        void refreshWorkspaceIndex();
      }, WORKSPACE_INDEX_REFRESH_DEBOUNCE_MS);
      unrefTimer(wsIndexRefreshTimer);
    };

    let workspaceChangedSeq = 0;
    orca.events?.on("agent.status.changed", (raw) => {
      const ev = isObj(raw) ? (raw as Partial<OrcaAgentStatusChangedEvent>) : null;
      const evWsId = nonEmptyStr(ev?.workspaceId);
      const evWsListId = nonEmptyStr(ev?.workspaceListId);
      const evState = nonEmptyStr(ev?.state);
      const evSessionId = nonEmptyStr(ev?.sessionId);
      const evTerminalId = nonEmptyStr(ev?.terminalId);
      const sourceHost = resolveKnownEventHost(evWsListId, evWsId);

      if (sourceHost !== null && evSessionId) {
        if (evState === "done") liveTerminalBySessionId.delete(`${sourceHost}\0${evSessionId}`);
        else if ((evState === "working" || evState === "blocked" || evState === "waiting") && evTerminalId) {
          setLiveTerminal(sourceHost, evSessionId, evTerminalId, evWsListId ?? evWsId ?? undefined);
        }
      }

      if (sourceHost !== null && sourceHost !== activeHostId) return;

      if (agentStatusTimer !== null) clearTimeout(agentStatusTimer);
      agentStatusTimer = setTimeout(() => {
        agentStatusTimer = null;
        if (activeHostId === "local") {
          void pushSnapshotUpdate();
        } else {
          // Signal a visible panel on the active paired host.
          // hostId is the worker's activeHostId (not the event's source host) so the panel can ignore host-switch races.
          orca.panels.post("v1.agentStatus.changed", {
            hostId: activeHostId,
            ...(evWsId ? { workspaceId: evWsId } : {}),
            ...(evWsListId ? { workspaceListId: evWsListId } : {}),
            ...(evState ? { state: evState } : {}),
            ...(evTerminalId ? { terminalId: evTerminalId } : {}),
            ...(evSessionId ? { sessionId: evSessionId } : {}),
          });
          // When desktop statusBar.update is supported, coalesce qualifying events and run a
          // cooldown-throttled + trailing background refresh so the status bar stays live while collapsed.
          if (
            orca.host.has?.("statusBar.update")
            && (evState === "working" || evState === "blocked" || evState === "done")
          ) {
            schedulePairedBackgroundStatusRefresh(activeHostId);
          }
        }
      }, AGENT_DEBOUNCE_MS);
      unrefTimer(agentStatusTimer);
    });
    orca.events?.on("workspace.created", (raw) => {
      invalidateHostApiWorkspaceCache();
      const ev = isObj(raw) ? (raw as Partial<OrcaWorkspaceCreatedEvent>) : null;
      const wsPath = nonEmptyStr(ev?.path);
      const hasHostField = Boolean(ev && "hostId" in ev);
      const wsHost = hasHostField ? (nonEmptyStr(ev?.hostId) ?? "local") : null;
      for (const id of [nonEmptyStr(ev?.workspaceListId), nonEmptyStr(ev?.workspaceId)]) {
        if (!id) continue;
        if (wsPath) wtIdx.workspacePathById.set(id, wsPath);
        if (wsHost) wtIdx.workspaceHostById.set(id, wsHost);
      }
      scheduleWorkspaceIndexRefresh();
    });
    orca.events?.on("workspace.removed", (raw) => {
      invalidateHostApiWorkspaceCache();
      const ev = isObj(raw) ? (raw as Partial<OrcaWorkspaceRemovedEvent>) : null;
      const removedIds = new Set([nonEmptyStr(ev?.workspaceListId), nonEmptyStr(ev?.workspaceId)].filter((x): x is string => Boolean(x)));
      for (const id of removedIds) {
        wtIdx.workspacePathById.delete(id);
        wtIdx.workspaceHostById.delete(id);
      }
      if (removedIds.size > 0) {
        for (const [key, entry] of liveTerminalBySessionId) {
          if (entry.workspaceId && removedIds.has(entry.workspaceId)) liveTerminalBySessionId.delete(key);
        }
        if (lastFocusedWorkspaceId && removedIds.has(lastFocusedWorkspaceId)) lastFocusedWorkspaceId = null;
      }
      scheduleWorkspaceIndexRefresh();
    });
    orca.events?.on("workspace.changed", async (raw) => {
      const ev = isObj(raw) ? (raw as Partial<OrcaWorkspaceChangedEvent>) : null;
      if (ev && "context" in ev) lastFocusedWorkspaceId = nonEmptyStr(ev.context?.workspaceId);
      const seq = ++workspaceChangedSeq;
      await refreshWorkspaceIndex();
      if (seq !== workspaceChangedSeq) return;
      const wsHost = await resolveActiveWorkspaceHost({ skipWorkspaceListRefresh: true });
      if (seq !== workspaceChangedSeq) return;
      if (wsHost.workspaceId) lastFocusedWorkspaceId = wsHost.workspaceId;
      if (wsHost.hostId && wsHost.repoRoot) { activeWorkspaceByHost.set(wsHost.hostId, wsHost.repoRoot); selectedRepoByHost.set(wsHost.hostId, wsHost.repoRoot); }
      if (wsHost.workspaceId) orca.panels.post("v1.workspaceHost.changed", wsHost);
      if (wsHost.hostId === "local" && activeHostId === "local") await pushSnapshotUpdate();
    });
  };
}

export async function deactivate(): Promise<void> {
  const cleanups = [...activeWorkerCleanups];
  activeWorkerCleanups.clear();
  await Promise.allSettled(cleanups.map((fn) => Promise.resolve(fn())));
  await clearSyncTerminals({ deactivate: true });
}

export default createPluginWorker({ autoRepairLocalCliShim: true });
