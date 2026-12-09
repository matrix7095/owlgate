import { execFile } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { basename, join } from "node:path";
import type { OrcaWorkerApi } from "orca/worker";
import { parse as parseYaml } from "yaml";
import { PicomatchGlobMatcher } from "../../adapters/fs/l2-rules.js";
import { normalizeWorktreePath } from "../../adapters/fs/path.js";
import { loadBundledL2Rules, loadPolicy, resolveEffectiveRepoPolicyPath } from "../../adapters/fs/policy.js";
import { applyPolicyPatch } from "../../adapters/fs/policy-writer.js";
import { computeRoundsDurationMs, LocalTranscriptTokenResolver } from "../../adapters/fs/session-tokens.js";
import { parseNumstatZ, resolvePrimaryRepoRoot, resolveRepoRoot } from "../../adapters/git/index.js";
import { defaultV1DbPath, SqliteV1Store } from "../../adapters/sqlite/store.js";
import type { OwlGatePolicy } from "../../contracts/index.js";
import { extractOracleSummary, extractReviewerSummary } from "../../kernel/case-summary.js";
import type { GuidanceAgentState, GuidanceAgentStatus, GuidanceStatusPayload } from "../../kernel/guidance.js";
import {
  DEFAULT_REVIEW_CONFIG,
  decide,
  inferAuthorFamily,
  resolveCrossFamilyConfig,
  resolveReviewConfig,
  type ChangedFileStat,
} from "../../kernel/policy.js";
import { assessRisk } from "../../kernel/risk.js";
import type { OrcaWorktreeAgent } from "../../ports/orca.js";
import type { CaseRecord, RoundRecord } from "../../ports/store.js";
import { resolvePolicyDiffForRange } from "../cli/commands/review-helpers.js";
import {
  collapseWorktreesToProjects,
  enrichProjectsWithWorktrees,
  listModelsViaOrca,
  listWorktreeAgentsAsync,
  normRepoPathKey,
  PLUGIN_VERSION,
  reconcileActiveRepoIntoProjects,
  resolveLocalCliPath,
  type ModelOptionView,
  type RepoOptionView,
} from "./orca-env.js";
import type { DiagnosticLogEntry, HostTimingSnapshot } from "./diagnostics.js";
import { formatPolicyRuleZh, type RuleActionTone } from "./policy-format.js";
import {
  buildLegacyPipelinesFromRows,
  buildWorktreePipelines,
  type FindingView,
  type PipelineCaseInput,
  type PipelineGroupState,
  type PipelineStepRulingView,
  type PipelineStepTriggerView,
  type PipelineStepView,
  type PipelineTotals,
  type StepVerdict,
  type WorktreeDiffSummaryView,
  type WorktreePipelineView,
} from "../shared/pipeline-view.js";

export type { HostTimingSnapshot as HostConnectionStatsView, ModelOptionView, RepoOptionView };
export type { GuidanceAgentState, GuidanceAgentStatus, GuidanceStatusPayload };
export { buildLegacyPipelinesFromRows, buildWorktreePipelines };
export type {
  FindingView,
  PipelineGroupState,
  PipelineStepRulingView,
  PipelineStepTriggerView,
  PipelineStepView,
  PipelineTotals,
  StepVerdict,
  WorktreeDiffSummaryView,
  WorktreePipelineView,
};

export type PolicyFieldSource = "default" | "global" | "repo";
type FamilyMode = "prefer_cross" | "require_cross" | "any";

export interface HostOptionView {
  readonly hostId: string;
  readonly label: string;
  readonly kind: "local" | "environment";
  readonly reachable: boolean;
  readonly stale: boolean;
  readonly platform?: string;
  readonly errorMessage?: string | null;
}

export interface PolicyReviewConfigView {
  readonly reviewer_family: FamilyMode;
  readonly arbitrate_after: number;
  readonly max_rounds: number;
  readonly rotate_after_rounds: number;
  readonly rotate_after_tokens: number;
  readonly timeout_minutes: number;
}

export interface PolicyCandidateView {
  readonly agent: string;
  readonly model: string;
  readonly effort: string;
  readonly enabled?: boolean;
}

export interface PolicyCrossFamilyView {
  readonly reviewer: FamilyMode;
  readonly oracle: FamilyMode;
}

interface PatchCandidate {
  readonly agent: string;
  readonly model: string;
  readonly effort?: "low" | "medium" | "high" | "xhigh";
  readonly enabled?: boolean;
}

export interface PolicySavePatch {
  readonly enforce?: boolean;
  readonly cross_family?: { readonly reviewer?: FamilyMode; readonly oracle?: FamilyMode };
  readonly roles?: { readonly oracle?: readonly PatchCandidate[]; readonly reviewer?: readonly PatchCandidate[] };
  readonly review?: {
    readonly reviewer_family?: FamilyMode;
    readonly arbitrate_after?: number;
    readonly max_rounds?: number;
    readonly rotate_after_rounds?: number;
    readonly rotate_after_tokens?: number;
  };
}

export interface V1ModelsListResponse {
  readonly ok: boolean;
  readonly hostId: string;
  readonly models: readonly ModelOptionView[];
  readonly warnings?: readonly string[];
  readonly error?: string;
  readonly cached?: boolean;
}

export interface V1WorkspaceHostResponse {
  readonly hostId: string | null;
  readonly workspaceId: string | null;
  readonly repoRoot: string | null;
  readonly worktreePath?: string | null;
  readonly displayName?: string | null;
  readonly branch?: string | null;
  readonly unresolved?: boolean;
}

export interface V1DiagnosticsListResponse {
  readonly entries: readonly DiagnosticLogEntry[];
  readonly reportText: string;
}

export interface V1DiagnosticsExportResponse {
  readonly ok: boolean;
  readonly path?: string;
  readonly error?: string;
}

export interface V1CheckUpdateResponse {
  readonly ok: boolean;
  readonly latestVersion?: string | null;
  readonly currentVersion?: string | null;
  readonly updateAvailable?: boolean;
  readonly message: string;
  readonly snapshot?: V1PanelSnapshot;
}

export interface PromptTemplateView {
  readonly id: "reviewer" | "oracle-plan" | "oracle-decide" | "oracle-arbitrate";
  readonly file: string;
  readonly role: string;
  readonly purpose: string;
  readonly source: "repo" | "bundled";
  readonly path: string;
}

export type PolicyConflictKind = "content_hash" | "target_path";

export interface V1ActionResult {
  readonly ok: boolean;
  readonly conflict?: boolean;
  readonly conflictKind?: PolicyConflictKind;
  readonly message?: string;
  readonly error?: string;
  readonly policy?: PolicySummaryView;
  readonly snapshot?: V1PanelSnapshot;
}

export interface V1ConfigShowResponse {
  readonly ok: boolean;
  readonly scope: "global" | "repo";
  readonly policy: PolicySummaryView;
  readonly error?: string;
  readonly cached?: boolean;
}

export interface V1GuidanceStatusResponse {
  readonly ok: boolean;
  readonly hostId: string;
  readonly status?: GuidanceStatusPayload;
  readonly error?: string;
  readonly cached?: boolean;
}

export interface V1GuidanceActionResponse {
  readonly ok: boolean;
  readonly hostId: string;
  readonly status?: GuidanceStatusPayload;
  readonly message?: string;
  readonly warnings?: readonly string[];
  readonly error?: string;
}

export interface OrcaSessionSummary {
  readonly sessionId: string;
  readonly agent: string;
  readonly workspaceId?: string;
  readonly branch?: string;
  readonly messageCount?: number;
  readonly totalTokens?: number;
  readonly running?: boolean;
  readonly terminalId?: string;
  readonly createdAt?: string | number;
  readonly updatedAt?: string | number;
}

interface BaseCaseRowView {
  readonly caseId: string;
  readonly status: string;
  readonly worktreePath: string;
  readonly modelLabel: string;
  readonly agent: string | null;
  readonly totalTokens: number | null;
  readonly durationMs?: number | null;
  readonly endedAt?: string | null;
  readonly running: boolean;
  readonly sessionId: string | null;
  readonly terminalHandle: string | null;
  readonly startedAt: string;
  readonly updatedAt: string;
}

export interface ReviewerRowView extends BaseCaseRowView {
  readonly repo: string;
  readonly branch: string;
  readonly verdictLabel: string;
  readonly round: number;
  readonly arbitrated: boolean;
  readonly sameFamily: boolean;
  readonly userSkipped: boolean;
  readonly summary?: string | null;
  readonly reason?: string | null;
  readonly openFindings?: number;
  readonly lastReviewedSha?: string | null;
}

export interface OracleRowView extends BaseCaseRowView {
  readonly repo?: string;
  readonly round?: number;
  readonly summary?: string | null;
  readonly title: string;
  readonly kind: "plan" | "decide" | "arbitrate";
  readonly kindLabel: "方案" | "决策" | "仲裁";
  readonly conclusion: string;
}

export interface PolicyRuleSummaryView {
  readonly index: number;
  readonly when: string;
  readonly then: string;
  readonly title: string;
  readonly subtitle?: string;
  readonly actionLabel: string;
  readonly actionTone: RuleActionTone;
}

export interface PolicySummaryView {
  readonly source: "repo" | "global" | "default" | "error";
  readonly path: string;
  readonly layers?: { readonly global?: string | null; readonly repo?: string | null };
  readonly fieldSources?: Readonly<Record<string, PolicyFieldSource>>;
  readonly hashes?: { readonly global: string | null; readonly repo: string | null };
  readonly crossFamily?: PolicyCrossFamilyView;
  readonly error?: string;
  readonly enforce: boolean;
  readonly reviewerFamily: FamilyMode;
  readonly review: PolicyReviewConfigView;
  readonly oracleCandidates: readonly PolicyCandidateView[];
  readonly reviewerCandidates: readonly PolicyCandidateView[];
  readonly rules: readonly PolicyRuleSummaryView[];
}

export interface ModelCatalogSummaryView {
  readonly count: number;
  readonly fetchedAt: number | null;
  readonly warningCount: number;
}

export interface V1PingResult {
  readonly ok: boolean;
  readonly durationMs: number;
  readonly cliVersion?: string | null;
  readonly error?: string;
  readonly connectionStats?: HostTimingSnapshot;
}

export interface PolicyTestView {
  readonly ok: boolean;
  readonly action?: string;
  readonly ruleIndex?: number | null;
  readonly reason?: string;
  readonly agent?: string;
  readonly model?: string;
  readonly effort?: string;
  readonly family?: string;
  readonly crossFamily?: boolean | null;
  readonly error?: string;
}

export interface V1PanelSnapshot {
  readonly hostId: string;
  readonly hosts: readonly HostOptionView[];
  readonly repos: readonly RepoOptionView[];
  readonly hiddenRepoPaths?: readonly string[];
  readonly repoRoot: string | null;
  readonly pluginVersion: string;
  readonly cliVersion: string | null;
  readonly latestCliVersion?: string | null;
  readonly cliMissing: boolean;
  readonly cliUpdateAvailable: boolean;
  readonly localCliPath?: string | null;
  readonly connection?: string | null;
  readonly presence: "online" | "resting";
  readonly paused: boolean;
  readonly hostError?: string | null;
  readonly reviewers: readonly ReviewerRowView[];
  readonly oracles: readonly OracleRowView[];
  readonly pipelines?: readonly WorktreePipelineView[];
  readonly legacyPipelines?: boolean;
  readonly worktreeDiff?: WorktreeDiffSummaryView | null;
  readonly policy: PolicySummaryView;
  readonly globalPolicy?: PolicySummaryView;
  readonly prompts?: readonly PromptTemplateView[];
  readonly connectionStats?: HostTimingSnapshot;
  readonly modelCatalog?: ModelCatalogSummaryView;
  readonly dataStale?: boolean;
  readonly policyPlaceholder?: boolean;
  readonly overlay?: boolean;
  readonly lastSuccessAt?: string | null;
  readonly refreshedAt: string;
}

export interface V1JumpRequest {
  readonly sessionId?: string | null;
  readonly terminalHandle?: string | null;
  readonly worktreePath: string;
  readonly agent?: string | null;
  readonly startedAt?: string | null;
  readonly running?: boolean;
  readonly allowResume?: boolean;
}

export interface V1JumpResult {
  readonly ok: boolean;
  readonly mode: "focused" | "resumed" | "workspace_focused" | "workspace_fallback" | "error";
  readonly message?: string;
}

export const SESSION_MISSING_MESSAGE = "会话已不在 Orca 历史中";
const RUNNING_WORKSPACE_FOCUSED_MESSAGE = "会话运行中，已切换到对应工作区";
const RUNNING_UNREACHABLE_MESSAGE = "会话运行中，但未找到可聚焦的终端或工作区";

const PROMPT_TEMPLATE_SPECS: readonly {
  readonly id: PromptTemplateView["id"];
  readonly file: string;
  readonly role: string;
  readonly purpose: string;
}[] = [
  { id: "reviewer", file: "reviewer.md", role: "Reviewer", purpose: "独立审查 base..head 差异、复现阻断问题并输出 PASS/BLOCK" },
  { id: "oracle-plan", file: "oracle-plan.md", role: "Oracle · 方案", purpose: "编码前方案审查（owlgate oracle plan），输出 APPROVE/REVISE" },
  { id: "oracle-decide", file: "oracle-decide.md", role: "Oracle · 决策", purpose: "托管期间代理可逆 L1 决策（owlgate oracle decide）" },
  { id: "oracle-arbitrate", file: "oracle-arbitrate.md", role: "Oracle · 仲裁", purpose: "争议或连续 BLOCK 仲裁（owlgate oracle arbitrate）" },
];

export function formatReviewerVerdict(status: string, sameFamily: boolean, userSkipped: boolean): string {
  const map: Record<string, string> = {
    pass: sameFamily ? "PASS (同家族)" : "PASS",
    block: "BLOCK",
    running: "审查中",
    skipped: userSkipped ? "用户跳过" : "策略跳过",
    human: "需人工",
    tampered: "工作区被改",
    error: "异常",
  };
  return Object.hasOwn(map, status) ? map[status]! : status.toUpperCase();
}

export function policyHasRepoOverride(pol: PolicySummaryView | null | undefined): boolean | undefined {
  if (!pol) return undefined;
  return pol.layers !== undefined ? Boolean(pol.layers.repo) : pol.source === "repo" ? true : undefined;
}

const firstStr = (o: Record<string, unknown>, ...keys: string[]): string => {
  for (const k of keys) {
    if (typeof o[k] === "string" && o[k]) return o[k];
  }
  return "";
};

const extractList = (raw: unknown, key: string): readonly unknown[] =>
  Array.isArray(raw)
    ? raw
    : raw && typeof raw === "object" && Array.isArray((raw as Record<string, unknown>)[key])
      ? ((raw as Record<string, unknown>)[key] as readonly unknown[])
      : [];

export function normalizeSessions(raw: unknown): OrcaSessionSummary[] {
  const parseTs = (v: unknown) =>
    (typeof v === "number" && Number.isFinite(v)) || (typeof v === "string" && v.trim().length > 0) ? v : undefined;
  const out: OrcaSessionSummary[] = [];
  for (const item of extractList(raw, "sessions")) {
    if (!item || typeof item !== "object") continue;
    const s = item as Record<string, unknown>;
    const sessionId = firstStr(s, "sessionId", "id");
    if (!sessionId) continue;
    const createdAt = parseTs(s["createdAt"]);
    const updatedAt = parseTs(s["updatedAt"]);
    out.push({
      sessionId,
      agent: typeof s["agent"] === "string" ? s["agent"] : "",
      ...(typeof s["workspaceId"] === "string" ? { workspaceId: s["workspaceId"] } : {}),
      ...(typeof s["branch"] === "string" ? { branch: s["branch"] } : {}),
      ...(typeof s["messageCount"] === "number" ? { messageCount: s["messageCount"] } : {}),
      ...(typeof s["totalTokens"] === "number" && Number.isFinite(s["totalTokens"])
        ? { totalTokens: s["totalTokens"] }
        : {}),
      ...(typeof s["running"] === "boolean" ? { running: s["running"] } : {}),
      ...(typeof s["terminalId"] === "string" ? { terminalId: s["terminalId"] } : {}),
      ...(createdAt !== undefined ? { createdAt } : {}),
      ...(updatedAt !== undefined ? { updatedAt } : {}),
    });
  }
  return out;
}

async function listOrcaSessionsSafe(orca: OrcaWorkerApi): Promise<readonly OrcaSessionSummary[]> {
  try {
    return normalizeSessions(await orca.host.call("agent.listSessions", { limit: 200 }));
  } catch {
    return [];
  }
}

function canonicalLocalPathKey(dirPath: string): string {
  if (!dirPath.trim()) return "";
  try {
    return normRepoPathKey(realpathSync.native(dirPath));
  } catch {
    return normRepoPathKey(dirPath);
  }
}

function isNonExactLocalGitRoot(dirPath: string): boolean {
  if (!dirPath.trim() || !existsSync(dirPath)) return false;
  try {
    return canonicalLocalPathKey(resolveRepoRoot(dirPath)) !== canonicalLocalPathKey(dirPath);
  } catch {
    return true;
  }
}

interface LocalWorkspacesScan {
  readonly pathsById: ReadonlyMap<string, string>;
  readonly repos: readonly RepoOptionView[];
  readonly coveredPaths: ReadonlySet<string>;
  readonly hiddenPaths: ReadonlySet<string>;
  readonly hiddenRawPaths: readonly string[];
  readonly ambiguousNames: ReadonlySet<string>;
}

async function listLocalWorkspacesSafe(
  orca: OrcaWorkerApi,
  opts: { readonly includeProjects?: boolean } = {},
): Promise<LocalWorkspacesScan> {
  const pathsById = new Map<string, string>();
  const localWorkspaces: Array<Parameters<typeof collapseWorktreesToProjects>[0][number]> = [];
  const seenPaths = new Set<string>();
  try {
    const listed = (await orca.host.call("workspace.list", {})) as {
      readonly workspaces?: readonly (Partial<Parameters<typeof collapseWorktreesToProjects>[0][number]> & {
        readonly hostId?: string | null;
      })[];
    } | null;
    for (const w of listed?.workspaces ?? []) {
      if (!w?.path) continue;
      const norm = normalizeWorktreePath(w.path);
      if (w.id && norm) pathsById.set(w.id, norm);
      if ((!w.hostId || w.hostId === "local") && !seenPaths.has(w.path)) {
        seenPaths.add(w.path);
        localWorkspaces.push({ ...w, path: w.path });
      }
    }
  } catch {
  }

  if (opts.includeProjects !== false && (!orca.host.has || orca.host.has("project.list"))) {
    try {
      const listedProjects = (await orca.host.call("project.list", {})) as {
        readonly projects?: readonly {
          readonly id?: string;
          readonly name?: string;
          readonly kind?: "git" | "folder";
          readonly hostId?: string | null;
          readonly path?: string;
          readonly hidden?: boolean;
        }[];
      } | null;
      const allLocal = (listedProjects?.projects ?? []).filter(
        (p) => Boolean(p?.path) && (!p.hostId || p.hostId === "local"),
      );
      if (allLocal.length > 0) {
        const filtered = allLocal.map((p) =>
          p.path && p.kind !== "folder" && isNonExactLocalGitRoot(p.path) ? { ...p, kind: "folder" as const } : p,
        );
        const enriched = enrichProjectsWithWorktrees(filtered, localWorkspaces, {
          isInvalidWorktree: isNonExactLocalGitRoot,
          resolvePrimaryRoot: resolvePrimaryRepoRoot,
        });
        return {
          pathsById,
          repos: enriched.repos,
          coveredPaths: enriched.coveredPaths,
          hiddenPaths: new Set(enriched.hiddenPaths.map(normRepoPathKey).filter(Boolean)),
          hiddenRawPaths: enriched.hiddenPaths,
          ambiguousNames: new Set(enriched.ambiguousNames),
        };
      }
    } catch {
    }
  }

  const coveredPaths = new Set<string>();
  const hiddenPaths = new Set<string>();
  const hiddenRawPaths: string[] = [];
  const gitWorkspaces = localWorkspaces.filter((w) => {
    if (!isNonExactLocalGitRoot(w.path)) return true;
    const k = normRepoPathKey(w.path);
    if (k) {
      coveredPaths.add(k);
      if (!hiddenPaths.has(k)) {
        hiddenPaths.add(k);
        hiddenRawPaths.push(w.path);
      }
    }
    return false;
  });
  const repos = collapseWorktreesToProjects(gitWorkspaces, { resolvePrimaryRoot: resolvePrimaryRepoRoot });
  for (const r of repos) {
    for (const p of [r.path, ...(r.aliasPaths ?? [])]) {
      const nk = normRepoPathKey(p);
      if (nk) coveredPaths.add(nk);
    }
  }
  return { pathsById, repos, coveredPaths, hiddenPaths, hiddenRawPaths, ambiguousNames: new Set() };
}

function matchOrcaSession(
  sessions: readonly OrcaSessionSummary[],
  query: {
    readonly sessionId?: string | null;
    readonly worktreePath?: string | null;
    readonly agent?: string | null;
    readonly startedAt?: string | null;
  },
  workspacePathsById?: ReadonlyMap<string, string>,
): OrcaSessionSummary | null {
  if (query.sessionId) {
    const exact = sessions.find((s) => s.sessionId === query.sessionId);
    if (exact) return exact;
  }
  if (!query.agent || !query.worktreePath) return null;
  const targetAgent = query.agent.toLowerCase();
  const targetPath = normalizeWorktreePath(query.worktreePath);
  const startedMs = query.startedAt ? Date.parse(query.startedAt) : Number.NaN;
  let best: OrcaSessionSummary | null = null;
  let bestDelta = 5 * 60_000;
  for (const s of sessions) {
    if (s.agent.toLowerCase() !== targetAgent) continue;
    if (s.workspaceId && !workspaceIdMatchesPath(s.workspaceId, targetPath, workspacePathsById)) continue;
    const ts = s.createdAt ?? s.updatedAt;
    if (Number.isNaN(startedMs) || ts === undefined) {
      if (!best) best = s;
      continue;
    }
    const createdMs = typeof ts === "number" ? (Number.isFinite(ts) ? ts : Number.NaN) : Date.parse(ts);
    const delta = Math.abs(createdMs - startedMs);
    if (!Number.isNaN(createdMs) && delta <= bestDelta) {
      bestDelta = delta;
      best = s;
    }
  }
  return best;
}

function formatRuleWhen(rule: Record<string, unknown>): string {
  if ("default" in rule) return "default";
  const w = (rule["when"] as Record<string, unknown> | undefined) ?? {};
  return (
    [
      w["risk"] ? `risk=${String(w["risk"])}` : "",
      w["event"] ? `event=${String(w["event"])}` : "",
      Array.isArray(w["paths"]) ? `paths=${JSON.stringify(w["paths"])}${w["only"] ? " (only)" : ""}` : "",
      w["lines_changed"] ? `lines ${String(w["lines_changed"])}` : "",
    ]
      .filter(Boolean)
      .join(" & ") || "when"
  );
}

function formatRuleThen(rule: Record<string, unknown>): string {
  const t = (rule["then"] as Record<string, unknown> | undefined) ?? {};
  return [
    String(t["action"] ?? "review"),
    ...(t["effort"] ? [`effort=${String(t["effort"])}`] : []),
    ...(t["model"] ? [`model=${String(t["model"])}`] : []),
  ].join(" ");
}

export function policyObjectToSummaryView(
  policy: OwlGatePolicy,
  source: "repo" | "global" | "default",
  path: string,
): PolicySummaryView {
  const cfg = resolveReviewConfig(policy);
  const cf = resolveCrossFamilyConfig(policy);
  const mapCands = (list: readonly PatchCandidate[], def: string) =>
    list.map((c) => ({
      agent: c.agent,
      model: c.model,
      effort: c.effort ?? def,
      ...(c.enabled !== undefined ? { enabled: c.enabled } : {}),
    }));
  return {
    source,
    path,
    enforce: policy.enforce ?? true,
    reviewerFamily: cf.reviewer,
    crossFamily: cf,
    review: { ...cfg, reviewer_family: cf.reviewer },
    oracleCandidates: mapCands(policy.roles.oracle, "xhigh"),
    reviewerCandidates: mapCands(policy.roles.reviewer, "high"),
    rules: policy.rules.map((r, index) => {
      const raw = r as unknown as Record<string, unknown>;
      const zh = formatPolicyRuleZh(raw);
      return {
        index,
        when: formatRuleWhen(raw),
        then: formatRuleThen(raw),
        title: zh.title,
        ...(zh.subtitle ? { subtitle: zh.subtitle } : {}),
        actionLabel: zh.actionLabel,
        actionTone: zh.actionTone,
      };
    }),
  };
}

export const emptyPolicySummary = (source: "default" | "error", path: string, error?: string): PolicySummaryView => ({
  source,
  path,
  ...(error ? { error } : {}),
  enforce: true,
  reviewerFamily: DEFAULT_REVIEW_CONFIG.reviewer_family,
  review: { ...DEFAULT_REVIEW_CONFIG },
  oracleCandidates: [],
  reviewerCandidates: [],
  rules: [],
});

function buildPromptTemplatesSummary(repoRoot: string | null): readonly PromptTemplateView[] {
  return PROMPT_TEMPLATE_SPECS.map((spec) => {
    const isRepo = Boolean(repoRoot && existsSync(join(repoRoot, ".owlgate", "prompts", spec.file)));
    return {
      ...spec,
      source: isRepo ? ("repo" as const) : ("bundled" as const),
      path: `${isRepo ? ".owlgate/" : ""}prompts/${spec.file}`,
    };
  });
}

function buildPolicySummary(repoRoot: string | null): PolicySummaryView {
  if (!repoRoot) return emptyPolicySummary("default", "policy/default.yaml");
  const loaded = loadPolicy(repoRoot);
  return loaded.ok
    ? policyObjectToSummaryView(loaded.policy, loaded.source, loaded.path)
    : emptyPolicySummary("error", loaded.path, loaded.error);
}

export function saveLocalPolicyPatch(
  repoPath: string,
  patch: PolicySavePatch,
): { readonly ok: true; readonly path: string } | { readonly ok: false; readonly error: string } {
  try {
    const repoRoot = resolveRepoRoot(repoPath);
    if (isNonExactLocalGitRoot(repoPath)) return { ok: false, error: `所选目录 ${repoPath} 不是独立的 Git 仓库根目录。` };
    const policyPath = resolveEffectiveRepoPolicyPath(repoRoot);
    const loaded = loadPolicy(repoRoot);
    if (!loaded.ok) return { ok: false, error: loaded.error };

    const asObj = (v: unknown): Record<string, unknown> =>
      v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
    const baseObj = existsSync(policyPath) ? asObj(parseYaml(readFileSync(policyPath, "utf8"))) : {};
    const currentReview = resolveReviewConfig(loaded.policy);
    const sameCands = (a: readonly PatchCandidate[], b: readonly PatchCandidate[], def: string) =>
      a.length === b.length &&
      a.every((x, i) => {
        const y = b[i]!;
        return (
          x.agent === y.agent &&
          x.model === y.model &&
          (x.effort ?? def) === (y.effort ?? def) &&
          (x.enabled !== false) === (y.enabled !== false)
        );
      });

    const filteredPatch: Record<string, unknown> = {};
    if (
      typeof patch.enforce === "boolean" &&
      (baseObj["enforce"] !== undefined || patch.enforce !== (loaded.policy.enforce ?? true))
    ) {
      filteredPatch["enforce"] = patch.enforce;
    }
    if (patch.roles) {
      const baseRoles = asObj(baseObj["roles"]);
      const nextRoles: Record<string, unknown> = {};
      for (const [role, defEffort] of [["oracle", "xhigh"], ["reviewer", "high"]] as const) {
        const inc = patch.roles[role];
        if (inc && (baseRoles[role] !== undefined || !sameCands(inc, loaded.policy.roles[role], defEffort))) {
          nextRoles[role] = inc.map((c) => ({
            agent: c.agent,
            model: c.model,
            ...(c.effort ? { effort: c.effort } : {}),
            ...(c.enabled !== undefined ? { enabled: c.enabled } : {}),
          }));
        }
      }
      if (Object.keys(nextRoles).length > 0) filteredPatch["roles"] = nextRoles;
    }
    if (patch.review) {
      const baseReview = asObj(baseObj["review"]);
      const baseCf = asObj(baseObj["cross_family"]);
      const nextReview: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(patch.review)) {
        if (v === undefined || k === "reviewer_family") continue;
        if (baseReview[k] !== undefined || v !== (currentReview as unknown as Record<string, unknown>)[k]) {
          nextReview[k] = v;
        }
      }
      if (
        patch.review.reviewer_family !== undefined &&
        (baseCf["reviewer"] !== undefined ||
          baseReview["reviewer_family"] !== undefined ||
          patch.review.reviewer_family !== currentReview.reviewer_family)
      ) {
        nextReview["reviewer_family"] = patch.review.reviewer_family;
      }
      if (Object.keys(nextReview).length > 0) filteredPatch["review"] = nextReview;
    }
    const written = applyPolicyPatch({ repoRoot, scope: "repo", patch: filteredPatch });
    return written.ok ? { ok: true, path: written.path } : { ok: false, error: written.error };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

function oracleConclusionLabel(c: CaseRecord, lastRound: RoundRecord | null): string {
  if (lastRound?.result) {
    try {
      const p = JSON.parse(lastRound.result) as { result?: string; option_id?: string };
      if (p.result === "DECIDE" && p.option_id) return `DECIDE ${p.option_id}`;
      if (p.result) return p.result;
    } catch {
    }
  }
  return c.status.toUpperCase();
}

export async function buildV1PanelSnapshot(
  orca: OrcaWorkerApi,
  options: {
    readonly repoRoot?: string | null;
    readonly activeWorkspaceRepo?: string | null;
    readonly v1DbPath?: string;
    readonly hosts?: readonly HostOptionView[];
    readonly repos?: readonly RepoOptionView[];
  } = {},
): Promise<V1PanelSnapshot> {
  const sessions = await listOrcaSessionsSafe(orca);
  const store = new SqliteV1Store(options.v1DbPath ?? defaultV1DbPath());
  try {
    const allCases = store.listCases({ limit: 100 });
    const presence = store.getSetting("presence") === "resting" ? "resting" : "online";
    const paused = store.getSetting("paused") === "1";
    const arbitratedIds = new Set(
      allCases.filter((c) => c.role === "oracle" && c.kind === "arbitrate" && c.planPath).map((c) => c.planPath!),
    );
    const casesWithLast = allCases.map((c) => {
      const rounds = store.listRounds(c.caseId);
      return { c, rounds, lastRound: rounds[rounds.length - 1] ?? null };
    });
    const tokenResolver = new LocalTranscriptTokenResolver();
    const needsWs =
      options.repos === undefined ||
      casesWithLast.some(
        ({ lastRound }) => !lastRound?.sessionId || !sessions.some((s) => s.sessionId === lastRound.sessionId),
      );
    const wsScan: LocalWorkspacesScan = needsWs
      ? await listLocalWorkspacesSafe(orca)
      : {
          pathsById: new Map(),
          repos: [],
          coveredPaths: new Set(),
          hiddenPaths: new Set(),
          hiddenRawPaths: [],
          ambiguousNames: new Set(),
        };

    const reviewers: ReviewerRowView[] = [];
    const oracles: OracleRowView[] = [];
    const pipelineInputs: PipelineCaseInput[] = [];
    for (const { c, rounds, lastRound } of casesWithLast) {
      const matched = matchOrcaSession(
        sessions,
        {
          sessionId: lastRound?.sessionId ?? null,
          worktreePath: c.worktreePath,
          agent: lastRound?.agent ?? null,
          startedAt: lastRound?.startedAt ?? c.createdAt,
        },
        wsScan.pathsById,
      );
      const running = matched?.running ?? c.status === "running";
      const tokInfo =
        c.status === "skipped"
          ? { caseTokens: null, roundTokens: rounds.map(() => null) }
          : tokenResolver.resolveCaseRoundTokens(c.worktreePath, rounds);
      const caseTokens = c.status === "skipped" ? null : (matched?.totalTokens ?? tokInfo.caseTokens);
      const common: BaseCaseRowView = {
        caseId: c.caseId,
        status: c.status,
        worktreePath: c.worktreePath,
        modelLabel: lastRound?.agent && lastRound?.model ? `${lastRound.agent}/${lastRound.model}` : "—",
        agent: lastRound?.agent ?? null,
        totalTokens: caseTokens,
        durationMs: c.status === "skipped" ? null : computeRoundsDurationMs(rounds, { running }),
        endedAt: lastRound?.endedAt ?? null,
        running,
        sessionId: matched?.sessionId ?? lastRound?.sessionId ?? null,
        terminalHandle: lastRound?.terminalHandle ?? null,
        startedAt: lastRound?.startedAt ?? c.createdAt,
        updatedAt: c.updatedAt,
      };
      const findings = store.listFindings(c.caseId);
      const roundMatches = rounds.map((r) =>
        matchOrcaSession(
          sessions,
          {
            sessionId: r.sessionId ?? null,
            worktreePath: c.worktreePath,
            agent: r.agent ?? null,
            startedAt: r.startedAt,
          },
          wsScan.pathsById,
        ),
      );
      const resolvedPrimaryRepo = resolvePrimaryRepoRoot(c.worktreePath);
      pipelineInputs.push({
        caseRecord: c,
        rounds,
        findings,
        caseTokens,
        roundTokens: tokInfo.roundTokens,
        sessionAliveByRound: rounds.map((r, idx) => Boolean(roundMatches[idx]?.running || (idx === rounds.length - 1 && running && !r.endedAt))),
        matchedSessionIdByRound: roundMatches.map((m, idx) => m?.sessionId ?? rounds[idx]?.sessionId ?? null),
        repoRoot: resolvedPrimaryRepo,
      });
      if (c.role === "reviewer") {
        const reason = lastRound?.reason ?? "";
        const sameFamily = reason.includes("已用同家族");
        const userSkipped = c.status === "skipped" && reason.startsWith("用户跳过");
        reviewers.push({
          ...common,
          repo: c.repo,
          branch: c.branch ?? "(detached)",
          verdictLabel: formatReviewerVerdict(c.status, sameFamily, userSkipped),
          round: c.round,
          arbitrated: arbitratedIds.has(c.caseId),
          sameFamily,
          userSkipped,
          summary: extractReviewerSummary(lastRound),
          reason: lastRound?.reason?.trim() || null,
          openFindings: findings.filter((f) => f.status === "open" || f.status === "upheld").length,
          lastReviewedSha: c.lastReviewedSha,
        });
      } else {
        const kind: "plan" | "decide" | "arbitrate" = c.kind === "decide" || c.kind === "arbitrate" ? c.kind : "plan";
        const kindLabel = kind === "plan" ? "方案" : kind === "decide" ? "决策" : "仲裁";
        const title =
          kind === "plan" && c.planPath
            ? basename(c.planPath)
            : kind === "arbitrate" && c.planPath
              ? `仲裁 ${c.planPath}`
              : lastRound?.reason || c.caseId;
        oracles.push({
          ...common,
          repo: c.repo,
          round: c.round,
          summary: extractOracleSummary(lastRound, findings),
          title,
          kind,
          kindLabel,
          conclusion: oracleConclusionLabel(c, lastRound),
        });
      }
    }

    const rawBaseRepos = options.repos ?? wsScan.repos;
    const repoRoot =
      options.repoRoot ?? options.activeWorkspaceRepo ?? rawBaseRepos[0]?.path ?? allCases[0]?.worktreePath ?? null;
    const activeWorkspace = options.activeWorkspaceRepo !== undefined ? options.activeWorkspaceRepo : repoRoot;
    const primaryOfActive = activeWorkspace ? resolvePrimaryRepoRoot(activeWorkspace) : null;
    const normPrimary = primaryOfActive ? canonicalLocalPathKey(primaryOfActive) : "";
    const effectiveHidden = new Set<string>(wsScan.hiddenPaths);
    const effectiveHiddenRaw = [...wsScan.hiddenRawPaths];
    const hidePath = (p: string | null) => {
      if (!p) return;
      const k = normRepoPathKey(p);
      if (!effectiveHidden.has(k)) {
        effectiveHidden.add(k);
        effectiveHiddenRaw.push(p);
      }
    };
    if (activeWorkspace && isNonExactLocalGitRoot(activeWorkspace)) hidePath(activeWorkspace);
    if (repoRoot && repoRoot !== activeWorkspace && isNonExactLocalGitRoot(repoRoot)) hidePath(repoRoot);
    if (
      activeWorkspace &&
      normPrimary &&
      (effectiveHidden.has(normPrimary) || effectiveHiddenRaw.some((hp) => canonicalLocalPathKey(hp) === normPrimary))
    ) {
      hidePath(activeWorkspace);
    }
    const linkedBase =
      activeWorkspace && normPrimary
        ? rawBaseRepos.map((r) =>
            canonicalLocalPathKey(r.path) === normPrimary
              ? { ...r, aliasPaths: Array.from(new Set([...(r.aliasPaths ?? []), activeWorkspace])) }
              : r,
          )
        : rawBaseRepos;
    const activePolicyPath = activeWorkspace ? resolveEffectiveRepoPolicyPath(activeWorkspace) : null;
    const activeHasPolicy = Boolean(activePolicyPath && existsSync(activePolicyPath));
    const reconciled = reconcileActiveRepoIntoProjects(linkedBase, activeWorkspace, {
      activePolicyRepoPath: activeHasPolicy ? activePolicyPath : null,
      activeRepoOverride: activeWorkspace ? activeHasPolicy : undefined,
      coveredPaths: wsScan.coveredPaths,
      hiddenPaths: effectiveHidden,
      ambiguousNames: wsScan.ambiguousNames,
    });
    const repos = reconciled.map((r) => ({
      ...r,
      hasOverride: r.hasOverride ?? existsSync(resolveEffectiveRepoPolicyPath(r.path)),
    }));
    const hosts =
      options.hosts && options.hosts.length > 0
        ? options.hosts
        : [{ hostId: "local", label: "本地", kind: "local" as const, reachable: true, stale: false }];
    const diffTarget = activeWorkspace ?? repoRoot;
    const worktreeDiff = diffTarget ? await collectWorktreeDiffSummaryAsync(diffTarget) : null;

    return {
      hostId: "local",
      hosts,
      repos,
      ...(effectiveHiddenRaw.length > 0 ? { hiddenRepoPaths: effectiveHiddenRaw } : {}),
      repoRoot,
      pluginVersion: PLUGIN_VERSION,
      cliVersion: PLUGIN_VERSION,
      cliMissing: false,
      cliUpdateAvailable: false,
      localCliPath: resolveLocalCliPath(),
      connection: "本机 CLI",
      presence,
      paused,
      reviewers,
      oracles,
      pipelines: buildWorktreePipelines(pipelineInputs),
      ...(worktreeDiff ? { worktreeDiff } : {}),
      policy: buildPolicySummary(repoRoot),
      prompts: buildPromptTemplatesSummary(repoRoot),
      refreshedAt: new Date().toISOString(),
    };
  } finally {
    store.close();
  }
}

function workspaceIdMatchesPath(
  workspaceId: string,
  normalizedTarget: string,
  workspacePathsById?: ReadonlyMap<string, string>,
): boolean {
  const mapped = workspacePathsById?.get(workspaceId);
  if (mapped) return mapped === normalizedTarget;
  const sep = workspaceId.indexOf("::");
  const candidate = sep !== -1 ? workspaceId.slice(sep + 2) : workspaceId;
  return (
    normalizeWorktreePath(candidate) === normalizedTarget ||
    normalizeWorktreePath(workspaceId).endsWith(normalizedTarget)
  );
}

function findWorkspaceIdInMap(workspacePathsById: ReadonlyMap<string, string>, worktreePath: string): string | null {
  const target = normalizeWorktreePath(worktreePath);
  if (!target) return null;
  for (const [id, path] of workspacePathsById) {
    if (path === target || workspaceIdMatchesPath(id, target)) return id;
  }
  return null;
}

async function findRunningTerminalIdSafe(
  orca: OrcaWorkerApi,
  opts: {
    readonly workspaceId: string | null;
    readonly worktreePath: string;
    readonly agent: string | null;
    readonly sessionId?: string | null;
    readonly workspacePathsById: ReadonlyMap<string, string>;
    readonly requireAgentMatch?: boolean;
  },
): Promise<string | null> {
  try {
    const raw = await orca.host.call("terminal.list", opts.workspaceId ? { workspaceId: opts.workspaceId } : {});
    const targetPath = normalizeWorktreePath(opts.worktreePath);
    const targetAgent = opts.agent?.trim().toLowerCase() ?? "";
    const targetSessionId = opts.sessionId?.trim().toLowerCase() ?? "";
    const matching: {
      readonly id: string;
      readonly agent: string;
      readonly title: string;
      readonly sessionId: string;
    }[] = [];
    for (const item of extractList(raw, "terminals")) {
      if (!item || typeof item !== "object") continue;
      const t = item as Record<string, unknown>;
      const id = firstStr(t, "id", "terminalId", "handle");
      if (!id) continue;
      const tWsId = firstStr(t, "workspaceId", "worktreeId");
      const tPath = typeof t["worktreePath"] === "string" ? normalizeWorktreePath(t["worktreePath"]) : "";
      const wsMatches =
        (opts.workspaceId !== null && (tWsId === opts.workspaceId || (tWsId === "" && tPath === ""))) ||
        (tPath !== "" && targetPath !== "" && tPath === targetPath) ||
        (tWsId !== "" && targetPath !== "" && workspaceIdMatchesPath(tWsId, targetPath, opts.workspacePathsById));
      if (!wsMatches) continue;
      matching.push({
        id,
        agent: firstStr(t, "agent", "agentIdentity").toLowerCase(),
        title: typeof t["title"] === "string" ? t["title"].toLowerCase() : "",
        sessionId: firstStr(t, "sessionId", "session").toLowerCase(),
      });
    }
    if (matching.length === 0) return null;
    if (targetSessionId) {
      const bySession = matching.filter(
        (t) => t.sessionId === targetSessionId || t.title.includes(targetSessionId),
      );
      if (bySession.length === 1) return bySession[0]!.id;
    }
    if (matching.length === 1) {
      const only = matching[0]!;
      if (targetAgent) {
        if (only.agent === targetAgent || only.title.includes(targetAgent)) return only.id;
        return !opts.requireAgentMatch && only.agent === "" ? only.id : null;
      }
      return only.id;
    }
    if (targetAgent && matching.every((t) => t.agent !== "")) {
      const byAgent = matching.filter((t) => t.agent === targetAgent);
      if (byAgent.length === 1) return byAgent[0]!.id;
    }
    return null;
  } catch {
    return null;
  }
}

async function tryFocusTerminalSafe(orca: OrcaWorkerApi, terminalId: string): Promise<boolean> {
  try {
    const res = (await orca.host.call("terminal.focus", { terminalId })) as { readonly focused?: boolean } | null;
    return res?.focused !== false;
  } catch {
    return false;
  }
}

export async function jumpToV1Session(
  orca: OrcaWorkerApi,
  req: V1JumpRequest,
  opts: {
    readonly hostId?: string;
    readonly workspaceIdHint?: string | null;
  } = {},
): Promise<V1JumpResult> {
  const tryNotify = (body: string) => orca.host.call("notifications.show", { title: "OwlGate", body }).catch(() => {});

  if (opts.hostId && opts.hostId !== "local") {
    const workspaceId = opts.workspaceIdHint?.trim() || null;
    const workspacePathsById =
      workspaceId && req.worktreePath
        ? new Map<string, string>([[workspaceId, normalizeWorktreePath(req.worktreePath)]])
        : new Map<string, string>();
    const agent = (req.agent ?? "").trim();
    const sessionId = (req.sessionId ?? "").trim();

    if (req.running === true) {
      const directTid = req.terminalHandle?.trim() || null;
      if (directTid && (await tryFocusTerminalSafe(orca, directTid))) {
        return { ok: true, mode: "focused" };
      }
      if (workspaceId || req.worktreePath) {
        const activeTid = await findRunningTerminalIdSafe(orca, {
          workspaceId,
          worktreePath: req.worktreePath,
          agent: agent || null,
          sessionId: sessionId || null,
          workspacePathsById,
          requireAgentMatch: Boolean(agent),
        });
        if (activeTid && (await tryFocusTerminalSafe(orca, activeTid))) {
          return { ok: true, mode: "focused" };
        }
      }
    }

    let resumeError: string | null = null;
    if (workspaceId && agent && sessionId) {
      try {
        const resumed = (await orca.host.call("agent.resume", {
          workspaceId,
          agent,
          sessionId,
        })) as { terminalId?: string; terminal?: string; handle?: string; started?: boolean } | null;
        const terminalId = resumed?.terminalId ?? resumed?.terminal ?? resumed?.handle;
        if (terminalId) await orca.host.call("terminal.focus", { terminalId }).catch(() => {});
        return { ok: true, mode: resumed?.started === false ? "focused" : "resumed" };
      } catch (err) {
        resumeError = err instanceof Error ? err.message : String(err);
      }
    }

    if (workspaceId) {
      try {
        await orca.host.call("workspace.open", { workspaceId });
        const message = resumeError
          ? `已切换到远端工作区（未能直接恢复会话：${resumeError}）`
          : req.running === true
            ? RUNNING_WORKSPACE_FOCUSED_MESSAGE
            : "已切换到远端工作区";
        return { ok: true, mode: req.running === true ? "workspace_focused" : "workspace_fallback", message };
      } catch (err) {
        const message = `无法打开远端工作区：${err instanceof Error ? err.message : String(err)}`;
        await tryNotify(message);
        return { ok: false, mode: "error", message };
      }
    }

    const missingMsg = "未找到对应的远端工作区，请先在 Orca 左侧打开对应远端项目";
    await tryNotify(missingMsg);
    return { ok: false, mode: "workspace_fallback", message: missingMsg };
  }

  const sessions = await listOrcaSessionsSafe(orca);
  let cachedWsPaths: ReadonlyMap<string, string> | null = null;
  const getWsPaths = async () =>
    (cachedWsPaths ??= (await listLocalWorkspacesSafe(orca, { includeProjects: false })).pathsById);
  const resolveWsId = async (p: string) => (await findWorkspaceIdInMap(await getWsPaths(), p)) ?? opts.workspaceIdHint ?? null;

  let matched = req.sessionId ? (sessions.find((s) => s.sessionId === req.sessionId) ?? null) : null;
  if (!matched && req.agent && req.worktreePath) {
    matched = matchOrcaSession(
      sessions,
      { sessionId: null, worktreePath: req.worktreePath, agent: req.agent, startedAt: req.startedAt ?? null },
      await getWsPaths(),
    );
  }

  if (matched) {
    if (matched.running === true) {
      const directTid = matched.terminalId || req.terminalHandle || null;
      if (directTid) {
        try {
          await orca.host.call("terminal.focus", { terminalId: directTid });
          return { ok: true, mode: "focused" };
        } catch (err) {
          return { ok: false, mode: "error", message: `无法聚焦运行中的终端：${err instanceof Error ? err.message : String(err)}` };
        }
      }
      const workspaceId = matched.workspaceId ?? (await resolveWsId(req.worktreePath));
      const activeTid = await findRunningTerminalIdSafe(orca, {
        workspaceId,
        worktreePath: req.worktreePath,
        agent: matched.agent || req.agent || null,
        sessionId: matched.sessionId || req.sessionId || null,
        workspacePathsById: cachedWsPaths ?? new Map(),
      });
      if (activeTid) {
        try {
          await orca.host.call("terminal.focus", { terminalId: activeTid });
          return { ok: true, mode: "focused" };
        } catch {
        }
      }
      if (workspaceId) {
        try {
          await orca.host.call("workspace.open", { workspaceId });
          return { ok: true, mode: "workspace_focused", message: RUNNING_WORKSPACE_FOCUSED_MESSAGE };
        } catch (err) {
          return { ok: false, mode: "error", message: `无法打开运行中的工作区：${err instanceof Error ? err.message : String(err)}` };
        }
      }
      return { ok: false, mode: "error", message: RUNNING_UNREACHABLE_MESSAGE };
    }

    const workspaceId = matched.workspaceId ?? (await resolveWsId(req.worktreePath));
    const agent = (matched.agent || req.agent || "").trim();
    if (workspaceId && agent) {
      try {
        const resumed = (await orca.host.call("agent.resume", {
          workspaceId,
          agent,
          sessionId: matched.sessionId,
        })) as { terminalId?: string; terminal?: string; handle?: string } | null;
        const terminalId = resumed?.terminalId ?? resumed?.terminal ?? resumed?.handle;
        if (terminalId) await orca.host.call("terminal.focus", { terminalId }).catch(() => {});
        return { ok: true, mode: "resumed" };
      } catch (err) {
        const message = `无法恢复会话：${err instanceof Error ? err.message : String(err)}`;
        await tryNotify(message);
        return { ok: false, mode: "error", message };
      }
    }
  }

  const workspaceId = await resolveWsId(req.worktreePath).catch(() => null);
  if (workspaceId) await orca.host.call("workspace.open", { workspaceId }).catch(() => {});
  await tryNotify(SESSION_MISSING_MESSAGE);
  return { ok: false, mode: "workspace_fallback", message: SESSION_MISSING_MESSAGE };
}

const execGitAsync = (cwd: string, args: readonly string[]): Promise<string> =>
  new Promise((res, rej) => {
    execFile("git", [...args], { cwd, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 }, (err, stdout) =>
      err ? rej(err) : res(String(stdout)),
    );
  });

function countBufferLines(buf: Buffer): number {
  if (buf.length === 0) return 0;
  let count = 1;
  for (let i = 0; i < buf.length; i += 1) {
    if (buf[i] === 0) return 0;
    if (buf[i] === 0x0a) count += 1;
  }
  return buf[buf.length - 1] === 0x0a ? count - 1 : count;
}

async function collectChangedFileStatsAsync(repoRoot: string): Promise<{
  readonly changedFiles: readonly ChangedFileStat[];
  readonly baseRef: string | null;
  readonly targetRef: "WORKING" | "HEAD" | null;
}> {
  if ((await execGitAsync(repoRoot, ["status", "--porcelain"])).trim().length > 0) {
    const byPath = new Map<string, { added: number; deleted: number }>();
    const hasHead = await execGitAsync(repoRoot, ["rev-parse", "--verify", "--quiet", "HEAD"]).then(
      () => true,
      () => false,
    );
    const trackedRaw = await execGitAsync(repoRoot, ["diff", "-z", "--numstat", hasHead ? "HEAD" : "--cached"]);
    for (const s of parseNumstatZ(trackedRaw)) {
      const prev = byPath.get(s.path);
      byPath.set(s.path, { added: (prev?.added ?? 0) + s.added, deleted: (prev?.deleted ?? 0) + s.deleted });
    }
    const untrackedRaw = await execGitAsync(repoRoot, ["ls-files", "-z", "--others", "--exclude-standard"]);
    for (const rel of untrackedRaw.split("\0").filter(Boolean)) {
      if (byPath.has(rel)) continue;
      const buf = await readFile(join(repoRoot, rel)).catch(() => Buffer.alloc(0));
      byPath.set(rel, { added: countBufferLines(buf), deleted: 0 });
    }
    return {
      changedFiles: Array.from(byPath.entries(), ([path, s]) => ({ path, added: s.added, deleted: s.deleted })),
      baseRef: hasHead ? "HEAD" : null,
      targetRef: "WORKING",
    };
  }
  const allRefsRaw = await execGitAsync(repoRoot, [
    "for-each-ref",
    "--format=%(refname)\t%(symref)\t%(objectname)",
    "refs/remotes/origin/HEAD",
    "refs/heads/main",
    "refs/heads/master",
    "refs/remotes/origin/main",
    "refs/remotes/origin/master",
  ]).catch(() => "");
  const refMap = new Map<string, { readonly sym: string; readonly sha: string }>();
  for (const line of allRefsRaw.split(/\r?\n/)) {
    const [ref, sym = "", sha = ""] = line.split("\t");
    if (ref) refMap.set(ref, { sym, sha });
  }
  const ohSym = refMap.get("refs/remotes/origin/HEAD")?.sym ?? "";
  const branch =
    (ohSym.startsWith("refs/remotes/origin/") ? ohSym.slice("refs/remotes/origin/".length) : "") ||
    ["main", "master"].find((c) => refMap.has(`refs/heads/${c}`)) ||
    ["main", "master"].find((c) => refMap.has(`refs/remotes/origin/${c}`)) ||
    (await execGitAsync(repoRoot, ["rev-parse", "--abbrev-ref", "HEAD"]).catch(() => "main")).trim() ||
    "main";
  let targetRef = branch;
  if (!branch.includes("/")) {
    let localSha = refMap.get(`refs/heads/${branch}`)?.sha ?? "";
    let remoteSha = refMap.get(`refs/remotes/origin/${branch}`)?.sha ?? "";
    if (!localSha && !remoteSha) {
      const extra = await execGitAsync(repoRoot, [
        "for-each-ref",
        "--format=%(refname)\t%(objectname)",
        `refs/heads/${branch}`,
        `refs/remotes/origin/${branch}`,
      ]).catch(() => "");
      for (const line of extra.split(/\r?\n/)) {
        const [ref, sha = ""] = line.split("\t");
        if (ref === `refs/heads/${branch}`) localSha = sha;
        if (ref === `refs/remotes/origin/${branch}`) remoteSha = sha;
      }
    }
    targetRef = remoteSha ? `refs/remotes/origin/${branch}` : branch;
    if (localSha && remoteSha && localSha !== remoteSha) {
      const isAnc = (a: string, b: string) =>
        execGitAsync(repoRoot, ["merge-base", "--is-ancestor", a, b]).then(
          () => true,
          () => false,
        );
      const localAnc = await isAnc(localSha, remoteSha);
      targetRef = !localAnc && (await isAnc(remoteSha, localSha)) ? branch : `refs/remotes/origin/${branch}`;
    }
  }
  const baseSha = (await execGitAsync(repoRoot, ["merge-base", targetRef, "HEAD"]).catch(() => "")).trim();
  const changedFiles = baseSha
    ? parseNumstatZ(await execGitAsync(repoRoot, ["diff", "-z", "--numstat", baseSha, "HEAD"]))
    : [];
  return { changedFiles, baseRef: baseSha || null, targetRef: baseSha ? "HEAD" : null };
}

export async function collectWorktreeDiffSummaryAsync(worktreePath: string): Promise<WorktreeDiffSummaryView | null> {
  if (!worktreePath || !existsSync(join(worktreePath, ".git"))) return null;
  try {
    const stats = await collectChangedFileStatsAsync(worktreePath);
    let added = 0;
    let deleted = 0;
    for (const f of stats.changedFiles) {
      added += f.added;
      deleted += f.deleted;
    }
    if (stats.changedFiles.length === 0) {
      return { worktreePath, scope: "clean", files: 0, added: 0, deleted: 0 };
    }
    return {
      worktreePath,
      scope: stats.targetRef === "WORKING" ? "working" : "branch",
      files: stats.changedFiles.length,
      added,
      deleted,
    };
  } catch {
    return null;
  }
}

export async function runV1PolicyTest(
  repoPath: string,
  deps: {
    readonly availableModels?: readonly ModelOptionView[];
    readonly listModels?: () => Promise<readonly ModelOptionView[]>;
    readonly listWorktreeAgents?: () => Promise<readonly OrcaWorktreeAgent[]>;
  } = {},
): Promise<PolicyTestView> {
  try {
    const repoRoot = (await execGitAsync(repoPath, ["rev-parse", "--show-toplevel"])).trim();
    const loaded = loadPolicy(repoRoot);
    if (!loaded.ok) return { ok: false, error: loaded.error };
    const glob = new PicomatchGlobMatcher();
    const l2Rules = loadBundledL2Rules(repoRoot);
    const [diffStats, modelsList, wtAgents] = await Promise.all([
      collectChangedFileStatsAsync(repoRoot),
      deps.availableModels
        ? Promise.resolve(deps.availableModels)
        : deps.listModels
          ? deps.listModels().catch(() => [] as readonly ModelOptionView[])
          : listModelsViaOrca(null).then((r) => r.models).catch(() => [] as readonly ModelOptionView[]),
      deps.listWorktreeAgents
        ? deps.listWorktreeAgents().catch(() => [] as readonly OrcaWorktreeAgent[])
        : listWorktreeAgentsAsync("current"),
    ]);
    const policyDiff =
      diffStats.targetRef === null
        ? undefined
        : resolvePolicyDiffForRange(
            repoRoot,
            diffStats.baseRef,
            diffStats.targetRef === "HEAD" ? "HEAD" : null,
            diffStats.targetRef === "WORKING" ? loaded.policy : undefined,
          );
    const risk = assessRisk(
      { changedPaths: diffStats.changedFiles.map((f) => f.path), ...(policyDiff ? { policyDiff } : {}) },
      l2Rules,
      glob,
    );
    const author = wtAgents.find((a) => a.state === "working") ?? wtAgents[0];
    const decision = decide(
      loaded.policy,
      {
        event: "manual",
        changedFiles: diffStats.changedFiles,
        risk: risk.tier,
        authorAgent: author?.agent ?? null,
        authorFamily: inferAuthorFamily(author?.agent ?? null, author?.model ?? null),
        available: modelsList.map((m) => ({ agent: m.agent, model: m.model, family: m.family })),
        reviewState: null,
      },
      glob,
    );
    if (decision.action === "review") {
      return {
        ok: true,
        action: decision.action,
        ruleIndex: decision.ruleIndex,
        reason: decision.reason,
        agent: decision.pick.agent,
        model: decision.pick.model,
        effort: decision.pick.effort,
        family: decision.pick.family,
        crossFamily: decision.pick.crossFamily,
      };
    }
    return {
      ok: true,
      action: decision.action,
      ruleIndex: "ruleIndex" in decision ? (decision.ruleIndex ?? null) : null,
      reason: decision.reason,
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}
