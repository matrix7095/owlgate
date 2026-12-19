import { execFile } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import type { OrcaWorkerApi } from "orca/worker";
import { PicomatchGlobMatcher } from "../../adapters/fs/l2-rules.js";
import { normalizeWorktreePath } from "../../adapters/fs/path.js";
import { loadBundledL2Rules, loadPolicy, resolveEffectiveRepoPolicyPath } from "../../adapters/fs/policy.js";
import { formatRubricCatalogViews, loadRubricCatalog } from "../../adapters/fs/rubrics.js";
import { LocalTranscriptTokenResolver } from "../../adapters/fs/session-tokens.js";
import {
  detectDefaultBranch, parseNumstatZ, parseRepoSlugFromUrl, readRegisteredLinkedWorktreePaths,
  resolveEffectivePrimaryRoot, resolveOriginUrl, resolvePrimaryRepoName, resolvePrimaryRepoRoot, resolveRepoRoot,
} from "../../adapters/git/index.js";
import { defaultV1DbPath, SqliteV1Store } from "../../adapters/sqlite/store.js";
import type { OwlGatePolicy } from "../../contracts/index.js";
import type { GuidanceAgentState, GuidanceAgentStatus, GuidanceStatusPayload } from "../../kernel/guidance.js";
import { resolveDelegationConfig, type ActiveDelegationLeaseView, type DelegationRouteKind, type DelegationScriptProbeResult } from "../../kernel/delegation.js";
import { DEFAULT_CROSS_FAMILY_CONFIG, DEFAULT_REVIEW_CONFIG, decide, inferAuthorFamily, resolveCrossFamilyConfig, resolveOracleConfig, resolveReviewConfig, type ChangedFileStat } from "../../kernel/policy.js";
import { resolveModelQuotaFromSnapshots, resolveQuotaConfig } from "../../kernel/quota.js";
import { assessRisk, collectUniqueMatchedPaths } from "../../kernel/risk.js";
import { DEFAULT_MAX_TOKENS_PER_STAGE, resolveRubricsConfig, type RubricEnforcement, type RubricNamespace, type RubricRole, type RubricStage } from "../../kernel/rubrics.js";
import type { WorktreeBadgeConfig, WorktreeBadgeStyle } from "../../kernel/worktree-badge.js";
import { OrcaCliPort } from "../../adapters/orca-cli/index.js";
import type { OrcaAgentQuotaSnapshot, OrcaWorktreeAgent } from "../../ports/orca.js";
import type { DelegationDecisionRecord } from "../../ports/store.js";
import { resolvePolicyDiffForRange } from "../shared/git-policy-ref.js";
import { syncAndResolveDelegationSync } from "../shared/delegation-state.js";
import { loadWorktreeBadgeConfig } from "../shared/worktree-badge-service.js";
import { collapseWorktreesToProjects, enrichProjectsWithWorktrees, listModelsViaOrca, listWorktreeAgentsAsync, normRepoPathKey, PLUGIN_VERSION, reconcileActiveRepoIntoProjects, resolveLocalCliPath, type ModelOptionView, type RepoOptionView } from "./orca-env.js";
import type { DiagnosticLogEntry, HostTimingSnapshot } from "./diagnostics.js";
import type { HostDiscoveryIssue } from "./orca-env/types.js";
import { callHost } from "./host-rpc.js";
import { DEFAULT_LOCALE, m, type SupportedLocale } from "./i18n/index.js";
import { formatPolicyRule, type RuleActionTone } from "./policy-format.js";
import { loadCachedGlobalScopedPolicy } from "./policy-scope-store.js";
import { buildWorktreePipelines, classifyPipelineAttention, resolvePipelineAttentionVerdict, type FindingView, type PipelineAttentionKind, type PipelineCaseInput, type PipelineGroupState, type PipelineStepRiskMatchView, type PipelineStepRiskView, type PipelineStepRulingView, type PipelineStepTriggerView, type PipelineStepView, type PipelineTotals, type StepVerdict, type WorktreeDiffSummaryView, type WorktreePipelineView } from "../shared/pipeline-view.js";
import { buildProjectQualityReportViews, canonicalProjectPathKey, type HotspotFileStat, type ProjectQualityReportView, type ProjectRubricBriefStat } from "../shared/project-report.js";

export { buildWorktreePipelines, classifyPipelineAttention, resolvePipelineAttentionVerdict };
export type {
  HostTimingSnapshot as HostConnectionStatsView, ModelOptionView, RepoOptionView, GuidanceAgentState, GuidanceAgentStatus, GuidanceStatusPayload,
  FindingView, HotspotFileStat, PipelineAttentionKind, PipelineGroupState, PipelineStepRiskMatchView, PipelineStepRiskView, PipelineStepRulingView, PipelineStepTriggerView, PipelineStepView, PipelineTotals, ProjectQualityReportView, ProjectRubricBriefStat, StepVerdict, WorktreeBadgeConfig, WorktreeBadgeStyle, WorktreeDiffSummaryView, WorktreePipelineView,
};

export type PolicyFieldSource = "default" | "global" | "repo";
export type PolicyConflictKind = "content_hash" | "target_path";
type FamilyMode = "prefer_cross" | "require_cross" | "any";
interface PatchCandidate { readonly agent: string; readonly model: string; readonly effort?: "low" | "medium" | "high" | "xhigh"; readonly enabled?: boolean }
export interface HostOptionView { readonly hostId: string; readonly label: string; readonly kind: "local" | "environment"; readonly reachable: boolean; readonly stale: boolean; readonly platform?: string; readonly errorMessage?: string | null }
export interface PolicyReviewConfigView { readonly arbitrate_after: number; readonly max_rounds: number; readonly rotate_after_rounds: number; readonly rotate_after_tokens: number; readonly timeout_minutes: number }
export interface PolicyCandidateView { readonly agent: string; readonly model: string; readonly effort: string; readonly enabled?: boolean }
export interface PolicyCrossFamilyView { readonly reviewer: FamilyMode; readonly oracle: FamilyMode }
export interface PolicyAgentQuotaRuleView { readonly session?: number; readonly weekly?: number }
export interface PolicyQuotaView { readonly agents: Readonly<Record<string, PolicyAgentQuotaRuleView>> }
export interface PolicyDelegationQuietWindowView {
  readonly start: string;
  readonly end: string;
  readonly timezone: string;
}
export interface PolicyDelegationView {
  readonly enabled: boolean;
  readonly quiet_window: PolicyDelegationQuietWindowView | null;
  readonly script: string | null;
  readonly default_lease_ttl: string;
  readonly max_decisions_per_lease: number;
  readonly allowed_paths: readonly string[] | null;
}
export interface DelegationSnapshotView {
  readonly presence: "online" | "resting";
  readonly route: DelegationRouteKind;
  readonly reason?: string;
  readonly reasonCode?: string;
  readonly reasonParams?: Readonly<Record<string, string | number>>;
  readonly enabled?: boolean;
  readonly activeLease?: ActiveDelegationLeaseView | null;
  readonly remainingLeaseMs?: number | null;
  readonly remainingBudget?: number | null;
  readonly onlineOverrideUntil?: string | null;
  readonly quietWindow?: PolicyDelegationQuietWindowView | null;
  readonly script?: string | null;
  readonly scriptProbe?: DelegationScriptProbeResult | null;
  readonly pendingDecisions?: readonly DelegationDecisionRecord[];
  readonly recentDecisions?: readonly DelegationDecisionRecord[];
}
export interface V1DelegationTestScriptResponse {
  readonly ok: boolean;
  readonly script?: string;
  readonly state?: "online" | "resting" | "default";
  readonly reason?: string | null;
  readonly error?: string;
  readonly durationMs?: number;
}
export interface V1DelegationLeaseActionResult extends V1ActionResult {
  readonly lease?: ActiveDelegationLeaseView | null;
}
export interface PolicyRubricItemView {
  readonly enforcement?: RubricEnforcement;
  readonly paths?: readonly string[];
}
export interface PolicyRubricsView {
  readonly max_tokens_per_stage: number;
  readonly items: Readonly<Record<string, PolicyRubricItemView>>;
}
export interface RubricCatalogItemView {
  readonly id: string;
  readonly namespace: RubricNamespace;
  readonly version: number;
  readonly description: string;
  readonly roles: readonly RubricRole[];
  readonly stages: readonly RubricStage[];
  readonly paths: readonly string[];
  readonly defaultEnforcement: RubricEnforcement;
  readonly estimatedTokens: number;
  readonly sourcePath: string;
  readonly hasPrecheck: boolean;
  readonly preview: string;
}
export interface PolicySavePatch {
  readonly cross_family?: { readonly reviewer?: FamilyMode; readonly oracle?: FamilyMode };
  readonly roles?: { readonly oracle?: readonly PatchCandidate[]; readonly reviewer?: readonly PatchCandidate[] };
  readonly review?: { readonly arbitrate_after?: number; readonly max_rounds?: number; readonly rotate_after_rounds?: number; readonly rotate_after_tokens?: number };
  readonly quota?: { readonly agents?: Readonly<Record<string, PolicyAgentQuotaRuleView>> };
  readonly delegation?: {
    readonly enabled?: boolean;
    readonly quiet_window?: PolicyDelegationQuietWindowView | null;
    readonly script?: string | null;
    readonly default_lease_ttl?: string;
    readonly max_decisions_per_lease?: number;
    readonly allowed_paths?: readonly string[];
  };
  readonly rubrics?: {
    readonly max_tokens_per_stage?: number;
    readonly items?: Readonly<Record<string, PolicyRubricItemView | null>>;
  };
  readonly oracle?: { readonly confirm_plans?: boolean };
}
export interface V1QuotasListResponse {
  readonly ok: boolean; readonly hostId: string; readonly agents: readonly OrcaAgentQuotaSnapshot[];
  readonly installedAgents?: readonly string[];
  readonly fetchedAt?: string; readonly error?: string; readonly cached?: boolean;
}
export interface V1ModelsListResponse { readonly ok: boolean; readonly hostId: string; readonly models: readonly ModelOptionView[]; readonly warnings?: readonly string[]; readonly error?: string; readonly cached?: boolean }
export interface V1WorkspaceHostResponse { readonly hostId: string | null; readonly workspaceId: string | null; readonly repoRoot: string | null; readonly worktreePath?: string | null; readonly displayName?: string | null; readonly branch?: string | null; readonly unresolved?: boolean }
export interface V1DiagnosticsListResponse { readonly entries: readonly DiagnosticLogEntry[]; readonly reportText: string }
export interface V1DiagnosticsExportResponse { readonly ok: boolean; readonly path?: string; readonly error?: string }
export interface V1CheckUpdateResponse { readonly ok: boolean; readonly latestVersion?: string | null; readonly currentVersion?: string | null; readonly updateAvailable?: boolean; readonly message: string; readonly snapshot?: V1PanelSnapshot }
export interface V1ActionResult { readonly ok: boolean; readonly conflict?: boolean; readonly conflictKind?: PolicyConflictKind; readonly message?: string; readonly error?: string; readonly policy?: PolicySummaryView; readonly snapshot?: V1PanelSnapshot }
export interface V1ConfigShowResponse { readonly ok: boolean; readonly scope: "global" | "repo"; readonly policy: PolicySummaryView; readonly error?: string; readonly cached?: boolean }
export interface V1GuidanceStatusResponse { readonly ok: boolean; readonly hostId: string; readonly status?: GuidanceStatusPayload; readonly error?: string; readonly cached?: boolean }
export interface V1GuidanceActionResponse { readonly ok: boolean; readonly hostId: string; readonly status?: GuidanceStatusPayload; readonly message?: string; readonly warnings?: readonly string[]; readonly error?: string }
export interface OrcaSessionSummary {
  readonly sessionId: string; readonly agent: string; readonly workspaceId?: string; readonly branch?: string;
  readonly messageCount?: number; readonly totalTokens?: number; readonly running?: boolean; readonly terminalId?: string; readonly createdAt?: string | number; readonly updatedAt?: string | number;
}
export interface PolicyRuleSummaryView { readonly index: number; readonly when: string; readonly then: string; readonly title: string; readonly subtitle?: string; readonly actionLabel: string; readonly actionTone: RuleActionTone }
export interface PolicySummaryView {
  readonly source: "repo" | "global" | "default" | "error"; readonly path: string;
  readonly layers?: { readonly global?: string | null; readonly repo?: string | null };
  readonly fieldSources?: Readonly<Record<string, PolicyFieldSource>>;
  readonly hashes?: { readonly global: string | null; readonly repo: string | null };
  readonly crossFamily: PolicyCrossFamilyView; readonly error?: string;
  readonly review: PolicyReviewConfigView; readonly quota?: PolicyQuotaView; readonly delegation?: PolicyDelegationView; readonly rubrics?: PolicyRubricsView; readonly oracle?: { readonly confirm_plans: boolean }; readonly oracleCandidates: readonly PolicyCandidateView[];
  readonly reviewerCandidates: readonly PolicyCandidateView[]; readonly rules: readonly PolicyRuleSummaryView[];
}
export interface ModelCatalogSummaryView { readonly count: number; readonly fetchedAt: number | null; readonly warningCount: number }
export interface V1PingResult { readonly ok: boolean; readonly durationMs: number; readonly cliVersion?: string | null; readonly error?: string; readonly connectionStats?: HostTimingSnapshot }
export interface PolicyTestView {
  readonly ok: boolean; readonly action?: string; readonly ruleIndex?: number | null; readonly reason?: string;
  readonly risk?: "L0" | "L1" | "L2"; readonly reviewBlocking?: boolean;
  readonly riskRuleIds?: readonly string[]; readonly riskReasons?: readonly string[];
  readonly riskMatches?: readonly PipelineStepRiskMatchView[]; readonly riskWarnings?: readonly PipelineStepRiskMatchView[];
  readonly matchedFiles?: readonly string[];
  readonly agent?: string; readonly model?: string; readonly effort?: string; readonly family?: string; readonly crossFamily?: boolean | null; readonly error?: string;
}
export interface CliAutoUpdateView {
  readonly enabled: boolean;
  readonly envDisabled?: boolean;
  readonly status?: "idle" | "syncing" | "deferred_busy" | "skipped_unmanaged" | "tripped";
  readonly detail?: string;
}
export interface PluginUpdateView {
  readonly latestVersion: string;
  readonly updateAvailable: boolean;
  readonly pluginKey?: string | null;
  readonly isDevInstall?: boolean;
  readonly command: string;
  readonly approvalCommand?: string;
}
export interface V1UpdatePluginResult extends V1ActionResult {
  readonly status?: "updated" | "up_to_date" | "approval_required" | "dev_install" | "unsupported" | "error";
  readonly pluginKey?: string;
  readonly command?: string;
  readonly approvalCommand?: string;
}
export interface V1PanelSnapshot {
  readonly hostDiscoveryIssue?: HostDiscoveryIssue;
  readonly timelineSyncedAt?: string;
  readonly hostId: string; readonly hosts: readonly HostOptionView[]; readonly repos: readonly RepoOptionView[];
  readonly hiddenRepoPaths?: readonly string[]; readonly repoRoot: string | null; readonly pluginVersion: string;
  readonly cliVersion: string | null; readonly cliMissing: boolean; readonly cliUpdateAvailable: boolean;
  readonly cliAutoUpdate?: CliAutoUpdateView;
  readonly pluginUpdate?: PluginUpdateView;
  readonly localCliPath?: string | null; readonly connection?: string | null; readonly presence: "online" | "resting";
  readonly delegation?: DelegationSnapshotView;
  readonly paused: boolean; readonly worktreeBadge?: WorktreeBadgeConfig; readonly hostError?: string | null; readonly pipelines: readonly WorktreePipelineView[];
  readonly projectReports?: readonly ProjectQualityReportView[];
  readonly worktreeDiff?: WorktreeDiffSummaryView | null; readonly policy: PolicySummaryView; readonly globalPolicy?: PolicySummaryView;
  readonly rubricsCatalog?: readonly RubricCatalogItemView[]; readonly rubricsWarnings?: readonly string[];
  readonly connectionStats?: HostTimingSnapshot; readonly modelCatalog?: ModelCatalogSummaryView;
  readonly statusSessionMs?: number;
  readonly dataStale?: boolean; readonly persistPruned?: boolean; readonly policyPlaceholder?: boolean; readonly overlay?: boolean; readonly lastSuccessAt?: string | null; readonly refreshedAt: string;
}
export interface V1JumpRequest {
  readonly sessionId?: string | null; readonly terminalHandle?: string | null; readonly worktreePath: string;
  readonly workspaceId?: string | null; readonly agent?: string | null; readonly startedAt?: string | null;
  readonly running?: boolean; readonly allowResume?: boolean;
}
export interface V1JumpResult { readonly ok: boolean; readonly mode: "focused" | "resumed" | "workspace_focused" | "workspace_fallback" | "error"; readonly message?: string }
export interface V1OpenFileRequest {
  readonly hostId?: string;
  readonly worktreePath: string;
  readonly file: string;
  readonly line?: number | null;
}
export interface V1OpenFileResponse {
  readonly ok: boolean;
  readonly message?: string;
}

export const policyHasRepoOverride = (pol: PolicySummaryView | null | undefined): boolean | undefined =>
  !pol ? undefined : pol.layers !== undefined ? Boolean(pol.layers.repo) : pol.source === "repo" ? true : undefined;

const firstStr = (o: Record<string, unknown>, ...keys: string[]): string => { for (const k of keys) if (typeof o[k] === "string" && o[k]) return o[k]; return ""; };
const extractList = (raw: unknown, key: string): readonly unknown[] =>
  Array.isArray(raw) ? raw : raw && typeof raw === "object" && Array.isArray((raw as Record<string, unknown>)[key]) ? ((raw as Record<string, unknown>)[key] as readonly unknown[]) : [];
const canonicalLocalPathKey = (dirPath: string): string => {
  if (!dirPath.trim()) return "";
  try { return normRepoPathKey(realpathSync.native(dirPath)); } catch { return normRepoPathKey(dirPath); }
};
const isNonExactLocalGitRoot = (dirPath: string): boolean => {
  if (!dirPath.trim() || !existsSync(dirPath)) return false;
  try { return canonicalLocalPathKey(resolveRepoRoot(dirPath)) !== canonicalLocalPathKey(dirPath); } catch { return true; }
};

export function normalizeSessions(raw: unknown): OrcaSessionSummary[] {
  const parseTs = (v: unknown) => ((typeof v === "number" && Number.isFinite(v)) || (typeof v === "string" && v.trim().length > 0) ? v : undefined);
  const out: OrcaSessionSummary[] = [];
  for (const item of extractList(raw, "sessions")) {
    if (!item || typeof item !== "object") continue;
    const s = item as Record<string, unknown>;
    const sessionId = firstStr(s, "sessionId", "id");
    if (!sessionId) continue;
    const [createdAt, updatedAt] = [parseTs(s["createdAt"]), parseTs(s["updatedAt"])];
    out.push({
      sessionId, agent: typeof s["agent"] === "string" ? s["agent"] : "",
      ...(typeof s["workspaceId"] === "string" ? { workspaceId: s["workspaceId"] } : {}), ...(typeof s["branch"] === "string" ? { branch: s["branch"] } : {}),
      ...(typeof s["messageCount"] === "number" ? { messageCount: s["messageCount"] } : {}),
      ...(typeof s["totalTokens"] === "number" && Number.isFinite(s["totalTokens"]) ? { totalTokens: s["totalTokens"] } : {}),
      ...(typeof s["running"] === "boolean" ? { running: s["running"] } : {}), ...(typeof s["terminalId"] === "string" ? { terminalId: s["terminalId"] } : {}),
      ...(createdAt !== undefined ? { createdAt } : {}), ...(updatedAt !== undefined ? { updatedAt } : {}),
    });
  }
  return out;
}

const listOrcaSessionsSafe = async (orca: OrcaWorkerApi): Promise<readonly OrcaSessionSummary[]> => {
  try { return normalizeSessions(await callHost(orca.host, "agent.listSessions", { limit: 200 })); } catch { return []; }
};

interface LocalWorkspacesScan {
  readonly pathsById: ReadonlyMap<string, string>; readonly repos: readonly RepoOptionView[]; readonly coveredPaths: ReadonlySet<string>;
  readonly hiddenPaths: ReadonlySet<string>; readonly hiddenRawPaths: readonly string[]; readonly ambiguousNames: ReadonlySet<string>;
}

async function listLocalWorkspacesSafe(orca: OrcaWorkerApi, opts: { readonly includeProjects?: boolean } = {}): Promise<LocalWorkspacesScan> {
  const pathsById = new Map<string, string>();
  const localWorkspaces: Array<Parameters<typeof collapseWorktreesToProjects>[0][number]> = [];
  const seenPaths = new Set<string>();
  const wantProjects = opts.includeProjects !== false && (!orca.host.has || orca.host.has("project.list"));
  const [listed, listedProjects] = await Promise.all([
    callHost(orca.host, "workspace.list", {}).catch(() => null),
    wantProjects ? callHost(orca.host, "project.list", {}).catch(() => null) : Promise.resolve(null),
  ]);
  for (const w of listed?.workspaces ?? []) {
    if (!w?.path) continue;
    const rawHost = typeof w.hostId === "string" ? w.hostId.trim() : "";
    if (rawHost && rawHost !== "local") continue;
    const norm = normalizeWorktreePath(w.path);
    if (w.id && norm) pathsById.set(w.id, norm);
    if (!seenPaths.has(w.path)) { seenPaths.add(w.path); localWorkspaces.push({ ...w, path: w.path }); }
  }
  if (wantProjects) {
    const allLocal = (listedProjects?.projects ?? []).filter((p) => Boolean(p?.path) && (!p.hostId || p.hostId === "local"));
    if (allLocal.length > 0) {
      const filtered = allLocal.map((p) => (p.path && p.kind !== "folder" && isNonExactLocalGitRoot(p.path) ? { ...p, kind: "folder" as const } : p));
      const enriched = enrichProjectsWithWorktrees(filtered, localWorkspaces, { isInvalidWorktree: isNonExactLocalGitRoot, resolvePrimaryRoot: resolvePrimaryRepoRoot });
      return { pathsById, repos: enriched.repos, coveredPaths: enriched.coveredPaths, hiddenPaths: new Set(enriched.hiddenPaths.map(normRepoPathKey).filter(Boolean)), hiddenRawPaths: enriched.hiddenPaths, ambiguousNames: new Set(enriched.ambiguousNames) };
    }
  }
  const [coveredPaths, hiddenPaths, hiddenRawPaths] = [new Set<string>(), new Set<string>(), [] as string[]];
  const gitWorkspaces = localWorkspaces.filter((w) => {
    if (!isNonExactLocalGitRoot(w.path)) return true;
    const k = normRepoPathKey(w.path);
    if (k) { coveredPaths.add(k); if (!hiddenPaths.has(k)) { hiddenPaths.add(k); hiddenRawPaths.push(w.path); } }
    return false;
  });
  const repos = collapseWorktreesToProjects(gitWorkspaces, { resolvePrimaryRoot: resolvePrimaryRepoRoot });
  for (const r of repos) for (const p of [r.path, ...(r.aliasPaths ?? [])]) { const nk = normRepoPathKey(p); if (nk) coveredPaths.add(nk); }
  return { pathsById, repos, coveredPaths, hiddenPaths, hiddenRawPaths, ambiguousNames: new Set() };
}

function matchOrcaSession(
  sessions: readonly OrcaSessionSummary[],
  query: { readonly sessionId?: string | null; readonly worktreePath?: string | null; readonly agent?: string | null; readonly startedAt?: string | null },
  workspacePathsById?: ReadonlyMap<string, string>,
): OrcaSessionSummary | null {
  if (query.sessionId) { const exact = sessions.find((s) => s.sessionId === query.sessionId); if (exact) return exact; }
  if (!query.agent || !query.worktreePath) return null;
  const [targetAgent, targetPath, startedMs] = [query.agent.toLowerCase(), normalizeWorktreePath(query.worktreePath), query.startedAt ? Date.parse(query.startedAt) : Number.NaN];
  let best: OrcaSessionSummary | null = null;
  let bestDelta = 5 * 60_000;
  for (const s of sessions) {
    if (s.agent.toLowerCase() !== targetAgent) continue;
    if (s.workspaceId && !workspaceIdMatchesPath(s.workspaceId, targetPath, workspacePathsById)) continue;
    const ts = s.createdAt ?? s.updatedAt;
    if (Number.isNaN(startedMs) || ts === undefined) { if (!best) best = s; continue; }
    const createdMs = typeof ts === "number" ? (Number.isFinite(ts) ? ts : Number.NaN) : Date.parse(ts);
    const delta = Math.abs(createdMs - startedMs);
    if (!Number.isNaN(createdMs) && delta <= bestDelta) { bestDelta = delta; best = s; }
  }
  return best;
}

const formatRuleWhen = (rule: Record<string, unknown>): string => {
  if ("default" in rule) return "default";
  const w = (rule["when"] as Record<string, unknown> | undefined) ?? {};
  return [
    w["risk"] ? `risk=${String(w["risk"])}` : "", w["event"] ? `event=${String(w["event"])}` : "",
    Array.isArray(w["paths"]) ? `paths=${JSON.stringify(w["paths"])}${w["only"] ? " (only)" : ""}` : "",
    w["lines_changed"] ? `lines ${String(w["lines_changed"])}` : "",
  ].filter(Boolean).join(" & ") || "when";
};
const formatRuleThen = (rule: Record<string, unknown>): string => {
  const t = (rule["then"] as Record<string, unknown> | undefined) ?? {};
  return [String(t["action"] ?? "review"), ...(t["effort"] ? [`effort=${String(t["effort"])}`] : []), ...(t["model"] ? [`model=${String(t["model"])}`] : [])].join(" ");
};

export function policyObjectToSummaryView(
  policy: OwlGatePolicy,
  source: "repo" | "global" | "default",
  path: string,
  locale: SupportedLocale = DEFAULT_LOCALE,
): PolicySummaryView {
  const mapCands = (list: readonly PatchCandidate[], def: string) =>
    list.map((c) => ({ agent: c.agent, model: c.model, effort: c.effort ?? def, ...(c.enabled !== undefined ? { enabled: c.enabled } : {}) }));
  const resolvedQuota = resolveQuotaConfig(policy);
  const resolvedDelegation = resolveDelegationConfig(policy);
  const resolvedRubrics = resolveRubricsConfig(policy);
  return {
    source, path, crossFamily: resolveCrossFamilyConfig(policy), review: { ...resolveReviewConfig(policy) },
    quota: { agents: resolvedQuota.agents },
    delegation: {
      enabled: resolvedDelegation.enabled,
      quiet_window: resolvedDelegation.quiet_window,
      script: resolvedDelegation.script,
      default_lease_ttl: resolvedDelegation.default_lease_ttl,
      max_decisions_per_lease: resolvedDelegation.max_decisions_per_lease,
      allowed_paths: resolvedDelegation.allowed_paths,
    },
    rubrics: {
      max_tokens_per_stage: resolvedRubrics.maxTokensPerStage,
      items: resolvedRubrics.items,
    },
    oracle: { confirm_plans: resolveOracleConfig(policy).confirm_plans },
    oracleCandidates: mapCands(policy.roles.oracle, "xhigh"), reviewerCandidates: mapCands(policy.roles.reviewer, "high"),
    rules: policy.rules.map((r, index) => {
      const raw = r as unknown as Record<string, unknown>;
      const fmt = formatPolicyRule(raw, locale);
      return { index, when: formatRuleWhen(raw), then: formatRuleThen(raw), title: fmt.title, ...(fmt.subtitle ? { subtitle: fmt.subtitle } : {}), actionLabel: fmt.actionLabel, actionTone: fmt.actionTone };
    }),
  };
}

export const emptyPolicySummary = (source: "default" | "error", path: string, error?: string): PolicySummaryView => ({
  source, path, ...(error ? { error } : {}), crossFamily: { ...DEFAULT_CROSS_FAMILY_CONFIG },
  review: { ...DEFAULT_REVIEW_CONFIG }, quota: { agents: {} }, rubrics: { max_tokens_per_stage: DEFAULT_MAX_TOKENS_PER_STAGE, items: {} }, oracle: { confirm_plans: false }, oracleCandidates: [], reviewerCandidates: [], rules: [],
});

const TOKEN_RESOLVER_TTL_MS = 2_500, COMPLETED_TRANSCRIPT_CACHE_MAX = 256;
type ResolvedCaseTranscript = ReturnType<LocalTranscriptTokenResolver["resolveCaseRoundTranscripts"]>;
let sharedTokenResolverState: { readonly envKey: string; readonly createdAtMs: number; readonly resolver: LocalTranscriptTokenResolver } | null = null;
const completedCaseTranscriptCache = new Map<string, ResolvedCaseTranscript>();

function getSharedTranscriptResolver(nowMs: number, homeOverride?: string): { readonly envKey: string; readonly resolver: LocalTranscriptTokenResolver } {
  const home = homeOverride?.trim() || process.env["HOME"]?.trim() || process.env["USERPROFILE"]?.trim() || homedir();
  const envKey = [home, process.env["CLAUDE_CONFIG_DIR"] ?? "", process.env["CODEX_HOME"] ?? "", process.env["PI_CODING_AGENT_DIR"] ?? "", process.env["PI_SESSION_DIR"] ?? ""].join("\0");
  if (!sharedTokenResolverState || sharedTokenResolverState.envKey !== envKey || nowMs - sharedTokenResolverState.createdAtMs >= TOKEN_RESOLVER_TTL_MS || nowMs < sharedTokenResolverState.createdAtMs) {
    sharedTokenResolverState = { envKey, createdAtMs: nowMs, resolver: new LocalTranscriptTokenResolver(home) };
  }
  return { envKey, resolver: sharedTokenResolverState.resolver };
}

const REPO_SLUG_CACHE_TTL_MS = 30_000, REPO_SLUG_CACHE_MAX = 64;
const localRepoSlugCache = new Map<string, { readonly slug: string | null; readonly atMs: number }>();

function resolveCachedLocalRepoSlug(repoRoot: string, nowMs = Date.now()): string | null {
  const key = canonicalLocalPathKey(repoRoot);
  if (!key) return null;
  const cached = localRepoSlugCache.get(key);
  if (cached && nowMs >= cached.atMs && nowMs - cached.atMs < REPO_SLUG_CACHE_TTL_MS) {
    return cached.slug;
  }
  let slug: string | null = null;
  try {
    const root = resolveRepoRoot(repoRoot);
    const originUrl = resolveOriginUrl(root);
    slug = parseRepoSlugFromUrl(originUrl, resolvePrimaryRepoName(root));
  } catch {
    slug = null;
  }
  if (localRepoSlugCache.size >= REPO_SLUG_CACHE_MAX) {
    const firstKey = localRepoSlugCache.keys().next().value;
    if (firstKey !== undefined) localRepoSlugCache.delete(firstKey);
  }
  localRepoSlugCache.set(key, { slug, atMs: nowMs });
  return slug;
}

const EMPTY_WS_SCAN: LocalWorkspacesScan = { pathsById: new Map(), repos: [], coveredPaths: new Set(), hiddenPaths: new Set(), hiddenRawPaths: [], ambiguousNames: new Set() };

const buildPolicySummary = (loaded: ReturnType<typeof loadPolicy>, locale: SupportedLocale): PolicySummaryView =>
  loaded.ok
    ? { ...policyObjectToSummaryView(loaded.policy, loaded.source, loaded.path, locale), layers: { global: loaded.layers.global ?? null, repo: loaded.layers.repo ?? null }, fieldSources: loaded.fieldSources, hashes: loaded.hashes }
    : emptyPolicySummary("error", loaded.path, loaded.error);

export async function buildV1PanelSnapshot(
  orca: OrcaWorkerApi,
  options: { readonly repoRoot?: string | null; readonly activeWorkspaceRepo?: string | null; readonly v1DbPath?: string; readonly homeDir?: string; readonly hosts?: readonly HostOptionView[]; readonly repos?: readonly RepoOptionView[]; readonly nowMs?: number; readonly locale?: SupportedLocale; readonly bypassScriptCache?: boolean } = {},
): Promise<V1PanelSnapshot> {
  const earlyDiffTarget = options.activeWorkspaceRepo !== undefined ? (options.activeWorkspaceRepo ?? options.repoRoot ?? null) : (options.repoRoot ?? null);
  const [sessions, earlyWsScan, earlyDiff] = await Promise.all([listOrcaSessionsSafe(orca), options.repos === undefined ? listLocalWorkspacesSafe(orca) : Promise.resolve(null), earlyDiffTarget ? collectWorktreeDiffSummaryAsync(earlyDiffTarget) : Promise.resolve(null)]);
  const store = new SqliteV1Store(options.v1DbPath ?? defaultV1DbPath());
  try {
    const history = store.readStatusHistory();
    const primaryRoots = new Map<string, string | null>();
    const primaryRoot = (path: string) => {
      const key = canonicalLocalPathKey(path);
      if (!primaryRoots.has(key)) primaryRoots.set(key, resolvePrimaryRepoRoot(path));
      return primaryRoots.get(key) ?? null;
    };
    const paused: boolean = store.getSetting("paused") === "1";
    const worktreeBadge = loadWorktreeBadgeConfig(store);
    const casesWithLast = history.map((entry) => ({ ...entry, lastRound: entry.rounds.at(-1) ?? null }));
    const { envKey: transcriptEnvKey, resolver: tokenResolver } = getSharedTranscriptResolver(Date.now(), options.homeDir);
    const needsWs = options.repos === undefined || casesWithLast.some(({ lastRound }) => !lastRound?.sessionId || !sessions.some((s) => s.sessionId === lastRound.sessionId));
    const wsScan: LocalWorkspacesScan = earlyWsScan ?? (needsWs ? await listLocalWorkspacesSafe(orca) : EMPTY_WS_SCAN);

    const pipelineInputs: PipelineCaseInput[] = casesWithLast.map(({ c, rounds, lastRound, findings }) => {
      const matched = matchOrcaSession(sessions, { sessionId: lastRound?.sessionId ?? null, worktreePath: c.worktreePath, agent: lastRound?.agent ?? null, startedAt: lastRound?.startedAt ?? c.createdAt }, wsScan.pathsById);
      const running = matched?.running ?? c.status === "running";
      const isCompletedCase = !running && c.status !== "running" && rounds.length > 0 && rounds.every((r) => Boolean(r.endedAt));
      const memoKey = isCompletedCase
        ? `${transcriptEnvKey}\0${c.caseId}\0${c.worktreePath}\0${rounds.map((r) => `${r.round}:${r.agent ?? ""}:${r.sessionId ?? ""}:${r.terminalHandle ?? ""}:${r.orcaTaskId ?? ""}:${r.orcaDispatchId ?? ""}:${r.startedAt}:${r.endedAt ?? ""}`).join("|")}`
        : null;
      let tokInfo: ResolvedCaseTranscript;
      if (c.status === "skipped") {
        tokInfo = { caseTokens: null, roundTokens: rounds.map(() => null), roundSessionIds: rounds.map(() => null) };
      } else if (memoKey && completedCaseTranscriptCache.has(memoKey)) {
        tokInfo = completedCaseTranscriptCache.get(memoKey)!;
      } else {
        tokInfo = tokenResolver.resolveCaseRoundTranscripts(c.worktreePath, rounds);
        if (memoKey && tokInfo.caseTokens !== null) {
          if (completedCaseTranscriptCache.size >= COMPLETED_TRANSCRIPT_CACHE_MAX) {
            const oldest = completedCaseTranscriptCache.keys().next().value;
            if (oldest !== undefined) completedCaseTranscriptCache.delete(oldest);
          }
          completedCaseTranscriptCache.set(memoKey, tokInfo);
        }
      }
      const roundMatches = rounds.map((r, idx) => matchOrcaSession(sessions, { sessionId: tokInfo.roundSessionIds[idx] ?? r.sessionId ?? null, worktreePath: c.worktreePath, agent: r.agent ?? null, startedAt: r.startedAt }, wsScan.pathsById));
      return {
        caseRecord: c, rounds, findings,
        caseTokens: c.status === "skipped" ? null : (matched?.totalTokens ?? tokInfo.caseTokens), roundTokens: tokInfo.roundTokens,
        sessionAliveByRound: rounds.map((r, idx) => Boolean(roundMatches[idx]?.running || (idx === rounds.length - 1 && running && !r.endedAt))),
        matchedSessionIdByRound: roundMatches.map((m, idx) => m?.sessionId ?? tokInfo.roundSessionIds[idx] ?? rounds[idx]?.sessionId ?? null),
        repoRoot: primaryRoot(c.worktreePath),
      };
    });

    const rawBaseRepos = options.repos ?? wsScan.repos;
    const repoRoot = options.repoRoot ?? options.activeWorkspaceRepo ?? rawBaseRepos[0]?.path ?? history[0]?.c.worktreePath ?? null;
    const activeWorkspace = options.activeWorkspaceRepo !== undefined ? options.activeWorkspaceRepo : repoRoot;
    const primaryOfActive = activeWorkspace ? primaryRoot(activeWorkspace) : null;
    const normPrimary = primaryOfActive ? canonicalLocalPathKey(primaryOfActive) : "";
    const [effectiveHidden, effectiveHiddenRaw] = [new Set<string>(wsScan.hiddenPaths), [...wsScan.hiddenRawPaths]];
    const hidePath = (p: string | null) => { if (!p) return; const k = normRepoPathKey(p); if (!effectiveHidden.has(k)) { effectiveHidden.add(k); effectiveHiddenRaw.push(p); } };
    if (activeWorkspace && isNonExactLocalGitRoot(activeWorkspace)) hidePath(activeWorkspace);
    if (repoRoot && repoRoot !== activeWorkspace && isNonExactLocalGitRoot(repoRoot)) hidePath(repoRoot);
    if (activeWorkspace && normPrimary && (effectiveHidden.has(normPrimary) || effectiveHiddenRaw.some((hp) => canonicalLocalPathKey(hp) === normPrimary))) hidePath(activeWorkspace);
    const linkedBase = activeWorkspace && normPrimary
      ? rawBaseRepos.map((r) => (canonicalLocalPathKey(r.path) === normPrimary ? { ...r, aliasPaths: Array.from(new Set([...(r.aliasPaths ?? []), activeWorkspace])) } : r))
      : rawBaseRepos;
    const activePolicyPath = activeWorkspace ? resolveEffectiveRepoPolicyPath(activeWorkspace) : null;
    const activeHasPolicy = Boolean(activePolicyPath && existsSync(activePolicyPath));
    const repos = reconcileActiveRepoIntoProjects(linkedBase, activeWorkspace, {
      activePolicyRepoPath: activeHasPolicy ? activePolicyPath : null, activeRepoOverride: activeWorkspace ? activeHasPolicy : undefined,
      coveredPaths: wsScan.coveredPaths, hiddenPaths: effectiveHidden, ambiguousNames: wsScan.ambiguousNames,
    }).map((r) => {
      const extraAliases: string[] = [...(r.aliasPaths ?? [])];
      try {
        const realR = realpathSync.native(r.path);
        if (realR && realR !== r.path) extraAliases.push(realR);
        for (const lw of readRegisteredLinkedWorktreePaths(realR || r.path)) {
          if (lw && lw !== r.path) extraAliases.push(lw);
        }
      } catch {}
      const uniqueAliases = Array.from(new Set(extraAliases));
      return {
        ...r,
        ...(uniqueAliases.length > 0 ? { aliasPaths: uniqueAliases } : {}),
        hasOverride: r.hasOverride ?? existsSync(resolveEffectiveRepoPolicyPath(r.path)),
      };
    });
    const locale = options.locale ?? DEFAULT_LOCALE;
    const hosts = options.hosts && options.hosts.length > 0 ? options.hosts : [{ hostId: "local", label: m.common_local({}, { locale }), kind: "local" as const, reachable: true, stale: false }];
    let resolvedPolicyRepo = join(tmpdir(), "owlgate-global-only-nonexistent");
    if (repoRoot) {
      try { resolvedPolicyRepo = resolveRepoRoot(repoRoot); } catch { resolvedPolicyRepo = repoRoot; }
    }
    const loadedPolicyForDelegation = repoRoot
      ? loadPolicy(resolvedPolicyRepo)
      : loadPolicy(resolvedPolicyRepo, { repoPolicyOverride: null });
    const repoSlugForDelegation = repoRoot
      ? (resolveCachedLocalRepoSlug(resolvedPolicyRepo)
        ?? history.find(({ c }) => canonicalLocalPathKey(c.worktreePath) === canonicalLocalPathKey(repoRoot))?.c.repo
        ?? null)
      : null;
    const delegation = syncAndResolveDelegationSync({
      store,
      policy: loadedPolicyForDelegation.ok ? loadedPolicyForDelegation.policy : null,
      repo: repoSlugForDelegation,
      ...(options.nowMs !== undefined ? { nowMs: options.nowMs } : {}),
      ...(options.bypassScriptCache ? { bypassScriptCache: true } : {}),
    });
    const presence = delegation.presence;
    const diffTarget = activeWorkspace ?? repoRoot;
    const worktreeDiff = !diffTarget
      ? null
      : earlyDiffTarget && normRepoPathKey(diffTarget) === normRepoPathKey(earlyDiffTarget)
        ? earlyDiff
        : await collectWorktreeDiffSummaryAsync(diffTarget);
    const rubricCat = loadRubricCatalog({ repoRoot, repoMode: repoRoot ? "worktree" : "none" });
    const rubricsCatalog: RubricCatalogItemView[] = formatRubricCatalogViews(rubricCat.docs);
    const since30d = new Date((options.nowMs ?? Date.now()) - 30 * 86_400_000).toISOString();
    const entries30d = store.readReviewerCasesHistory({ sinceIso: since30d });
    const effPrimaryRoots = new Map<string, string | null>();
    const cachedEffectivePrimary = (wt: string): string | null => {
      const k = canonicalProjectPathKey(wt);
      if (!effPrimaryRoots.has(k)) effPrimaryRoots.set(k, resolveEffectivePrimaryRoot(wt));
      return effPrimaryRoots.get(k) ?? null;
    };
    const livePrimarySet = new Set<string>();
    for (const r of repos) {
      const p = cachedEffectivePrimary(r.path);
      if (p) livePrimarySet.add(p);
    }
    for (const { c } of entries30d) {
      const p = cachedEffectivePrimary(c.worktreePath);
      if (p) livePrimarySet.add(p);
    }
    const registeredPrimaryByWorktreeKey = new Map<string, string>();
    for (const prim of livePrimarySet) {
      for (const linked of readRegisteredLinkedWorktreePaths(prim)) {
        const lk = canonicalProjectPathKey(linked);
        if (lk && !registeredPrimaryByWorktreeKey.has(lk)) registeredPrimaryByWorktreeKey.set(lk, prim);
      }
    }
    const projectReports = buildProjectQualityReportViews(entries30d, {
      windowDays: 30,
      resolveEffectivePrimary: cachedEffectivePrimary,
      registeredPrimaryByWorktreeKey,
    });
    const policy = buildPolicySummary(loadedPolicyForDelegation, locale);
    const globalPolicy = !repoRoot || (loadedPolicyForDelegation.ok && loadedPolicyForDelegation.source !== "repo" && !loadedPolicyForDelegation.layers.repo)
      ? policy
      : loadCachedGlobalScopedPolicy({ locale });
    return {
      hostId: "local", hosts, repos, ...(effectiveHiddenRaw.length > 0 ? { hiddenRepoPaths: effectiveHiddenRaw } : {}),
      repoRoot, pluginVersion: PLUGIN_VERSION, cliVersion: PLUGIN_VERSION, cliMissing: false, cliUpdateAvailable: false,
      localCliPath: resolveLocalCliPath(), connection: m.common_local_cli({}, { locale }), presence, delegation, paused, worktreeBadge,
      pipelines: buildWorktreePipelines(pipelineInputs), ...(projectReports.length > 0 ? { projectReports } : {}), ...(worktreeDiff ? { worktreeDiff } : {}),
      policy, globalPolicy,
      rubricsCatalog, ...(rubricCat.warnings.length > 0 ? { rubricsWarnings: rubricCat.warnings } : {}),
      refreshedAt: new Date(options.nowMs ?? Date.now()).toISOString(),
    };
  } finally { store.close(); }
}

function workspaceIdMatchesPath(workspaceId: string, normalizedTarget: string, workspacePathsById?: ReadonlyMap<string, string>): boolean {
  const mapped = workspacePathsById?.get(workspaceId);
  if (mapped) return mapped === normalizedTarget;
  const sep = workspaceId.indexOf("::");
  return normalizeWorktreePath(sep !== -1 ? workspaceId.slice(sep + 2) : workspaceId) === normalizedTarget || normalizeWorktreePath(workspaceId).endsWith(normalizedTarget);
}

function findWorkspaceIdInMap(workspacePathsById: ReadonlyMap<string, string>, worktreePath: string): string | null {
  const target = normalizeWorktreePath(worktreePath);
  if (!target) return null;
  for (const [id, path] of workspacePathsById) if (path === target || workspaceIdMatchesPath(id, target)) return id;
  return null;
}

async function findRunningTerminalIdSafe(
  orca: OrcaWorkerApi,
  opts: { readonly workspaceId: string | null; readonly worktreePath: string; readonly agent: string | null; readonly sessionId?: string | null; readonly workspacePathsById: ReadonlyMap<string, string>; readonly requireAgentMatch?: boolean; readonly exactSessionOnly?: boolean },
): Promise<string | null> {
  try {
    const raw = await orca.host.call("terminal.list", opts.workspaceId ? { workspaceId: opts.workspaceId } : {});
    const [targetPath, targetAgent, targetSessionId] = [normalizeWorktreePath(opts.worktreePath), opts.agent?.trim().toLowerCase() ?? "", opts.sessionId?.trim() ?? ""];
    const matching: { readonly id: string; readonly agent: string; readonly title: string; readonly sessionId: string }[] = [];
    for (const item of extractList(raw, "terminals")) {
      if (!item || typeof item !== "object") continue;
      const t = item as Record<string, unknown>;
      if (t["orphaned"] === true || t["connected"] === false) continue;
      const id = firstStr(t, "id", "terminalId", "handle");
      if (!id) continue;
      const tWsId = firstStr(t, "workspaceId", "worktreeId");
      const tPath = typeof t["worktreePath"] === "string" ? normalizeWorktreePath(t["worktreePath"]) : "";
      if (
        (opts.workspaceId !== null && (tWsId === opts.workspaceId || (tWsId === "" && tPath === ""))) ||
        (tPath !== "" && targetPath !== "" && tPath === targetPath) ||
        (tWsId !== "" && targetPath !== "" && workspaceIdMatchesPath(tWsId, targetPath, opts.workspacePathsById))
      ) {
        matching.push({ id, agent: firstStr(t, "agent", "agentIdentity").toLowerCase(), title: typeof t["title"] === "string" ? t["title"].toLowerCase() : "", sessionId: firstStr(t, "sessionId", "agentSessionId", "externalSessionId", "session") });
      }
    }
    if (matching.length === 0) return null;
    if (targetSessionId) {
      const bySession = matching.filter((t) => t.sessionId === targetSessionId);
      if (bySession.length === 1) return bySession[0]!.id;
      if (matching.some((t) => t.sessionId)) return null;
    }
    if (opts.exactSessionOnly) return null;
    if (matching.length === 1) {
      const only = matching[0]!;
      return !targetAgent || only.agent === targetAgent || only.title.includes(targetAgent) ? only.id : !opts.requireAgentMatch && only.agent === "" ? only.id : null;
    }
    if (targetAgent && matching.every((t) => t.agent !== "")) {
      const byAgent = matching.filter((t) => t.agent === targetAgent);
      if (byAgent.length === 1) return byAgent[0]!.id;
    }
    return null;
  } catch { return null; }
}

const tryFocusTerminalSafe = async (orca: OrcaWorkerApi, terminalId: string): Promise<boolean> => {
  try { return (await callHost(orca.host, "terminal.focus", { terminalId }))?.focused !== false; } catch { return false; }
};

async function resumeOrcaSession(orca: OrcaWorkerApi, workspaceId: string, agent: string, sessionId: string) {
  const resumed = await callHost(orca.host, "agent.resume", { workspaceId, agent, sessionId });
  const terminalId = resumed?.terminalId ?? resumed?.terminal ?? resumed?.handle;
  if (terminalId) await callHost(orca.host, "terminal.focus", { terminalId }).catch(() => {});
  return resumed;
}

export async function jumpToV1Session(
  orca: OrcaWorkerApi,
  req: V1JumpRequest,
  opts: { readonly hostId?: string; readonly workspaceIdHint?: string | null; readonly locale?: SupportedLocale } = {},
): Promise<V1JumpResult> {
  const o = { locale: opts.locale ?? DEFAULT_LOCALE };
  const tryNotify = (body: string) => orca.host.call("notifications.show", { title: "OwlGate", body }).catch(() => {});
  const errStr = (err: unknown) => (err instanceof Error ? err.message : String(err));
  const openOnly = req.allowResume === false;
  const remote = opts.hostId && opts.hostId !== "local";
  const handle = req.terminalHandle?.trim();
  if ((openOnly || (remote && req.running)) && handle && await tryFocusTerminalSafe(orca, handle)) return { ok: true, mode: "focused" };

  if (remote) {
    const workspaceId = opts.workspaceIdHint?.trim() || null;
    const workspacePathsById = workspaceId && req.worktreePath ? new Map([[workspaceId, normalizeWorktreePath(req.worktreePath)]]) : new Map<string, string>();
    const [agent, sessionId] = [(req.agent ?? "").trim(), (req.sessionId ?? "").trim()];
    if (openOnly || req.running === true) {
      if (workspaceId || req.worktreePath) {
        const activeTid = await findRunningTerminalIdSafe(orca, { workspaceId, worktreePath: req.worktreePath, agent: agent || null, sessionId: sessionId || null, workspacePathsById, requireAgentMatch: Boolean(agent), exactSessionOnly: openOnly });
        if (activeTid && (await tryFocusTerminalSafe(orca, activeTid))) return { ok: true, mode: "focused" };
      }
    }
    let resumeError: string | null = null;
    if (!openOnly && workspaceId && agent && sessionId) {
      try { return { ok: true, mode: (await resumeOrcaSession(orca, workspaceId, agent, sessionId))?.started === false ? "focused" : "resumed" }; }
      catch (err) { resumeError = errStr(err); }
    }
    if (workspaceId) {
      try {
        await orca.host.call("workspace.open", { workspaceId });
        const message = resumeError ? m.worker_session_remote_focused_resume_err({ detail: resumeError }, o) : req.running === true ? m.worker_session_running_focused({}, o) : m.worker_session_remote_focused({}, o);
        return { ok: true, mode: req.running === true ? "workspace_focused" : "workspace_fallback", message };
      } catch (err) { const message = m.worker_session_remote_err({ detail: errStr(err) }, o); await tryNotify(message); return { ok: false, mode: "error", message }; }
    }
    const missingMsg = m.worker_session_remote_missing({}, o);
    await tryNotify(missingMsg);
    return { ok: false, mode: "workspace_fallback", message: missingMsg };
  }

  const sessions = await listOrcaSessionsSafe(orca);
  let cachedWsPaths: ReadonlyMap<string, string> | null = null;
  const getWsPaths = async () => (cachedWsPaths ??= (await listLocalWorkspacesSafe(orca, { includeProjects: false })).pathsById);
  const resolveWsId = async (p: string) => findWorkspaceIdInMap(await getWsPaths(), p) ?? opts.workspaceIdHint ?? null;
  let matched = req.sessionId ? (sessions.find((s) => s.sessionId === req.sessionId) ?? null) : null;
  if (!openOnly && !matched && req.agent && req.worktreePath) {
    matched = matchOrcaSession(sessions, { sessionId: null, worktreePath: req.worktreePath, agent: req.agent, startedAt: req.startedAt ?? null }, await getWsPaths());
  }
  if (matched || openOnly) {
    const workspaceId = matched?.workspaceId ?? (await resolveWsId(req.worktreePath));
    if (openOnly || matched?.running === true) {
      const directTid = matched?.running ? matched.terminalId || handle : null;
      if (directTid && (!openOnly || directTid !== handle) && await tryFocusTerminalSafe(orca, directTid)) return { ok: true, mode: "focused" };
      const activeTid = await findRunningTerminalIdSafe(orca, { workspaceId, worktreePath: req.worktreePath, agent: matched?.agent || req.agent || null, sessionId: matched?.sessionId || req.sessionId || null, workspacePathsById: cachedWsPaths ?? new Map(), exactSessionOnly: openOnly });
      if (activeTid && await tryFocusTerminalSafe(orca, activeTid)) return { ok: true, mode: "focused" };
      if (workspaceId) {
        try { await orca.host.call("workspace.open", { workspaceId }); return { ok: true, mode: "workspace_focused", message: m.worker_session_running_focused({}, o) }; }
        catch (err) { return { ok: false, mode: "error", message: m.worker_session_ws_err({ detail: errStr(err) }, o) }; }
      }
      return { ok: false, mode: "error", message: m.worker_session_running_unreachable({}, o) };
    }
    const agent = (matched?.agent || req.agent || "").trim();
    if (workspaceId && agent && matched) {
      try { await resumeOrcaSession(orca, workspaceId, agent, matched.sessionId); return { ok: true, mode: "resumed" }; }
      catch (err) { const message = m.worker_session_resume_err({ detail: errStr(err) }, o); await tryNotify(message); return { ok: false, mode: "error", message }; }
    }
  }
  const workspaceId = await resolveWsId(req.worktreePath).catch(() => null);
  if (workspaceId) await orca.host.call("workspace.open", { workspaceId }).catch(() => {});
  const missingLocal = m.worker_session_missing({}, o);
  await tryNotify(missingLocal);
  return { ok: false, mode: "workspace_fallback", message: missingLocal };
}

const DEFAULT_GIT_TIMEOUT_MS = 15_000, SNAPSHOT_DIFF_GIT_TIMEOUT_MS = 5_000;
const SNAPSHOT_MAX_UNTRACKED_FILES = 64, SNAPSHOT_MAX_UNTRACKED_BYTES = 1_048_576, UNTRACKED_READ_CONCURRENCY = 8;

// The panel only reads: --no-optional-locks keeps `git status` from refreshing and rewriting
// .git/index on every poll, which would race the agent's own git commands in the worktree.
const execGitAsync = (cwd: string, args: readonly string[], timeoutMs = DEFAULT_GIT_TIMEOUT_MS): Promise<string> =>
  new Promise((res, rej) => { execFile("git", ["--no-optional-locks", ...args], { cwd, encoding: "utf8", maxBuffer: 16 * 1024 * 1024, timeout: timeoutMs, windowsHide: true }, (err, stdout) => (err ? rej(err) : res(String(stdout)))); });

/** Untracked paths from `git status --porcelain=v1 -z`; rename/copy entries carry an extra source path field. */
export function parseStatusUntrackedZ(raw: string): string[] {
  const fields = raw.split("\0"), out: string[] = [];
  for (let i = 0; i < fields.length; i += 1) {
    const entry = fields[i]!;
    if (entry.length < 4) continue;
    const xy = entry.slice(0, 2);
    if (xy === "??") out.push(entry.slice(3));
    else if (xy[0] === "R" || xy[0] === "C") i += 1;
  }
  return out;
}

function countBufferLines(buf: Buffer): number {
  if (buf.length === 0) return 0;
  let count = 1;
  for (let i = 0; i < buf.length; i += 1) { if (buf[i] === 0) return 0; if (buf[i] === 0x0a) count += 1; }
  return buf[buf.length - 1] === 0x0a ? count - 1 : count;
}

interface CollectDiffStatsOptions { readonly timeoutMs?: number; readonly maxUntrackedFiles?: number; readonly maxUntrackedBytes?: number; }

async function countUntrackedLinesSafe(fullPath: string, maxBytes?: number): Promise<number> {
  try {
    if (maxBytes !== undefined) { const st = await stat(fullPath); if (!st.isFile() || st.size > maxBytes) return 0; }
    return countBufferLines(await readFile(fullPath));
  } catch { return 0; }
}

async function collectChangedFileStatsAsync(repoRoot: string, requireKnownBase = false, opts: CollectDiffStatsOptions = {}): Promise<{ readonly changedFiles: readonly ChangedFileStat[]; readonly baseRef: string | null; readonly targetRef: "WORKING" | "HEAD" | null }> {
  const timeoutMs = opts.timeoutMs ?? DEFAULT_GIT_TIMEOUT_MS;
  // One worktree scan answers both "is it dirty?" and "which files are untracked?" (was status + ls-files).
  const statusRaw = await execGitAsync(repoRoot, ["status", "--porcelain=v1", "-z", "--untracked-files=all"], timeoutMs);
  if (statusRaw.length > 0) {
    const byPath = new Map<string, { added: number; deleted: number }>();
    const hasHead = await execGitAsync(repoRoot, ["rev-parse", "--verify", "--quiet", "HEAD"], timeoutMs).then(() => true, () => false);
    for (const s of parseNumstatZ(await execGitAsync(repoRoot, ["diff", "-z", "--numstat", hasHead ? "HEAD" : "--cached"], timeoutMs))) {
      const prev = byPath.get(s.path);
      byPath.set(s.path, { added: (prev?.added ?? 0) + s.added, deleted: (prev?.deleted ?? 0) + s.deleted });
    }
    const untracked = parseStatusUntrackedZ(statusRaw).filter((rel) => !byPath.has(rel));
    const readCap = opts.maxUntrackedFiles ?? untracked.length;
    for (let start = 0; start < untracked.length; start += UNTRACKED_READ_CONCURRENCY) {
      const batch = untracked.slice(start, start + UNTRACKED_READ_CONCURRENCY);
      const counts = await Promise.all(
        batch.map((rel, idx) => (start + idx < readCap ? countUntrackedLinesSafe(join(repoRoot, rel), opts.maxUntrackedBytes) : Promise.resolve(0))),
      );
      for (let j = 0; j < batch.length; j += 1) {
        byPath.set(batch[j]!, { added: counts[j]!, deleted: 0 });
      }
    }
    return { changedFiles: Array.from(byPath.entries(), ([path, s]) => ({ path, added: s.added, deleted: s.deleted })), baseRef: hasHead ? "HEAD" : null, targetRef: "WORKING" };
  }
  const allRefsRaw = await execGitAsync(repoRoot, ["for-each-ref", "--format=%(refname)\t%(symref)\t%(objectname)", "refs/remotes/origin/HEAD", "refs/heads/main", "refs/heads/master", "refs/remotes/origin/main", "refs/remotes/origin/master"], timeoutMs).catch(() => "");
  const refMap = new Map<string, { readonly sym: string; readonly sha: string }>();
  for (const line of allRefsRaw.split(/\r?\n/)) { const [ref, sym = "", sha = ""] = line.split("\t"); if (ref) refMap.set(ref, { sym, sha }); }
  const detected = detectDefaultBranch(new Map(Array.from(refMap, ([name, ref]) => [name, ref.sym])));
  if (!detected && requireKnownBase) return { changedFiles: [], baseRef: null, targetRef: null };
  const branch = detected ||
    (await execGitAsync(repoRoot, ["rev-parse", "--abbrev-ref", "HEAD"], timeoutMs).catch(() => "main")).trim() || "main";
  let targetRef = branch;
  if (!branch.includes("/")) {
    let [localSha, remoteSha] = [refMap.get(`refs/heads/${branch}`)?.sha ?? "", refMap.get(`refs/remotes/origin/${branch}`)?.sha ?? ""];
    if (!localSha && !remoteSha) {
      const extra = await execGitAsync(repoRoot, ["for-each-ref", "--format=%(refname)\t%(objectname)", `refs/heads/${branch}`, `refs/remotes/origin/${branch}`], timeoutMs).catch(() => "");
      for (const line of extra.split(/\r?\n/)) { const [ref, sha = ""] = line.split("\t"); if (ref === `refs/heads/${branch}`) localSha = sha; if (ref === `refs/remotes/origin/${branch}`) remoteSha = sha; }
    }
    targetRef = remoteSha ? `refs/remotes/origin/${branch}` : branch;
    if (localSha && remoteSha && localSha !== remoteSha) {
      const isAnc = (a: string, b: string) => execGitAsync(repoRoot, ["merge-base", "--is-ancestor", a, b], timeoutMs).then(() => true, () => false);
      targetRef = !(await isAnc(localSha, remoteSha)) && (await isAnc(remoteSha, localSha)) ? branch : `refs/remotes/origin/${branch}`;
    }
  }
  const comparisonRef = requireKnownBase && targetRef === branch ? `refs/heads/${branch}` : targetRef;
  const baseSha = (await execGitAsync(repoRoot, ["merge-base", comparisonRef, "HEAD"], timeoutMs).catch(() => "")).trim();
  const changedFiles = baseSha ? parseNumstatZ(await execGitAsync(repoRoot, ["diff", "-z", "--numstat", baseSha, "HEAD"], timeoutMs)) : [];
  return { changedFiles, baseRef: baseSha || null, targetRef: baseSha ? "HEAD" : null };
}

export async function collectWorktreeDiffSummaryAsync(worktreePath: string): Promise<WorktreeDiffSummaryView | null> {
  if (!worktreePath || !existsSync(join(worktreePath, ".git"))) return null;
  try {
    const stats = await collectChangedFileStatsAsync(worktreePath, true, {
      timeoutMs: SNAPSHOT_DIFF_GIT_TIMEOUT_MS,
      maxUntrackedFiles: SNAPSHOT_MAX_UNTRACKED_FILES,
      maxUntrackedBytes: SNAPSHOT_MAX_UNTRACKED_BYTES,
    });
    if (!stats.targetRef) return null;
    if (stats.changedFiles.length === 0) return { worktreePath, scope: "clean", files: 0, added: 0, deleted: 0 };
    return { worktreePath, scope: stats.targetRef === "WORKING" ? "working" : "branch", files: stats.changedFiles.length, added: stats.changedFiles.reduce((s, f) => s + f.added, 0), deleted: stats.changedFiles.reduce((s, f) => s + f.deleted, 0) };
  } catch { return null; }
}

export async function runV1PolicyTest(
  repoPath: string,
  deps: {
    readonly availableModels?: readonly ModelOptionView[]; readonly listModels?: () => Promise<readonly ModelOptionView[]>;
    readonly listWorktreeAgents?: () => Promise<readonly OrcaWorktreeAgent[]>;
    readonly listRateLimits?: () => Promise<readonly OrcaAgentQuotaSnapshot[]>;
  } = {},
): Promise<PolicyTestView> {
  try {
    const repoRoot = (await execGitAsync(repoPath, ["rev-parse", "--show-toplevel"])).trim();
    const loaded = loadPolicy(repoRoot);
    if (!loaded.ok) return { ok: false, error: loaded.error };
    const [glob, l2Rules] = [new PicomatchGlobMatcher(), loadBundledL2Rules(repoRoot)];
    const [diffStats, modelsList, wtAgents, quotas] = await Promise.all([
      collectChangedFileStatsAsync(repoRoot),
      deps.availableModels ? Promise.resolve(deps.availableModels) : deps.listModels ? deps.listModels().catch(() => [] as readonly ModelOptionView[]) : listModelsViaOrca(null).then((r) => r.models).catch(() => [] as readonly ModelOptionView[]),
      deps.listWorktreeAgents ? deps.listWorktreeAgents().catch(() => [] as readonly OrcaWorktreeAgent[]) : listWorktreeAgentsAsync("current"),
      deps.listRateLimits ? deps.listRateLimits().catch(() => [] as readonly OrcaAgentQuotaSnapshot[]) : deps.availableModels ? Promise.resolve([] as readonly OrcaAgentQuotaSnapshot[]) : new OrcaCliPort({ defaultCwd: repoRoot }).listRateLimits().catch(() => [] as readonly OrcaAgentQuotaSnapshot[]),
    ]);
    const policyDiff = diffStats.targetRef === null ? undefined : resolvePolicyDiffForRange(repoRoot, diffStats.baseRef, diffStats.targetRef === "HEAD" ? "HEAD" : null, diffStats.targetRef === "WORKING" ? loaded.policy : undefined);
    const risk = assessRisk({ changedPaths: diffStats.changedFiles.map((f) => f.path), ...(policyDiff ? { policyDiff } : {}) }, l2Rules, glob);
    const author = wtAgents.find((a) => a.state === "working") ?? wtAgents[0];
    const nowMs = Date.now();
    const decision = decide(loaded.policy, {
      event: "manual", changedFiles: diffStats.changedFiles, risk: risk.tier, riskAssessment: risk, authorAgent: author?.agent ?? null,
      authorFamily: inferAuthorFamily(author?.agent ?? null, author?.model ?? null),
      available: modelsList.map((m) => {
        const quota = resolveModelQuotaFromSnapshots(m.agent, m.model, m.family, quotas, nowMs);
        return { agent: m.agent, model: m.model, family: m.family, ...(quota ? { quota } : {}) };
      }),
      reviewState: null,
    }, glob);
    const riskFields = {
      risk: risk.tier,
      reviewBlocking: risk.reviewBlocking,
      riskRuleIds: risk.matchedRuleIds,
      riskReasons: risk.reasons,
      riskMatches: risk.matches,
      riskWarnings: risk.warningMatches,
      matchedFiles: collectUniqueMatchedPaths(risk.matches),
    };
    return decision.action === "review"
      ? { ok: true, action: decision.action, ruleIndex: decision.ruleIndex, reason: decision.reason, ...riskFields, agent: decision.pick.agent, model: decision.pick.model, effort: decision.pick.effort, family: decision.pick.family, crossFamily: decision.pick.crossFamily }
      : { ok: true, action: decision.action, ruleIndex: "ruleIndex" in decision ? (decision.ruleIndex ?? null) : null, reason: decision.reason, ...riskFields };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}
