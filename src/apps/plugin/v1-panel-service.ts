import { execFile } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { basename, join } from "node:path";
import type { OrcaWorkerApi } from "orca/worker";
import { parse as parseYaml } from "yaml";
import { PicomatchGlobMatcher } from "../../adapters/fs/l2-rules.js";
import { normalizeWorktreePath } from "../../adapters/fs/path.js";
import { resolvePackagedAsset } from "../../adapters/fs/package-asset.js";
import {
  EMBEDDED_DEFAULT_POLICY_PATH,
  getEmbeddedDefaultPolicyRaw,
  loadBundledL2Rules,
  loadPolicy,
  POLICY_REL_PATH,
  resolveEffectiveRepoPolicyPath,
  resolvePolicyForHook,
  type PolicyLayerRawOverride,
} from "../../adapters/fs/policy.js";
import { applyPolicyPatch } from "../../adapters/fs/policy-writer.js";
import { computeRoundsDurationMs, LocalTranscriptTokenResolver } from "../../adapters/fs/session-tokens.js";
import { resolvePrimaryRepoRoot, resolveRepoRoot } from "../../adapters/git/index.js";
import { defaultV1DbPath, SqliteV1Store } from "../../adapters/sqlite/store.js";
import type { OwlGatePolicy } from "../../contracts/index.js";
import type { GuidanceAgentState, GuidanceAgentStatus, GuidanceStatusPayload } from "../../kernel/guidance.js";
import {
  DEFAULT_REVIEW_CONFIG,
  decide,
  inferAuthorFamily,
  resolveCrossFamilyConfig,
  resolveReviewConfig,
  type ChangedFileStat,
} from "../../kernel/policy.js";
import { assessRisk, type PolicyRelaxationInput } from "../../kernel/risk.js";
import type { OrcaWorktreeAgent } from "../../ports/orca.js";
import type { CaseRecord, RoundRecord } from "../../ports/store.js";
import {
  collapseWorktreesToProjects,
  inferWorktreeProjectName,
  isNestedWorktreePath,
  listModelsViaOrca,
  listWorktreeAgentsAsync,
  normalizeProjectListToRepos,
  normRepoPathKey,
  PLUGIN_VERSION,
  reconcileActiveRepoIntoProjects,
  resolveLocalCliPath,
  type ModelOptionView,
  type RepoOptionView,
} from "./orca-env.js";
import type { DiagnosticLogEntry, HostTimingSnapshot } from "./diagnostics.js";
import { formatPolicyRuleZh, type RuleActionTone } from "./policy-format.js";

export type { HostTimingSnapshot as HostConnectionStatsView, ModelOptionView, RepoOptionView };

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
  readonly reviewer_family: "prefer_cross" | "require_cross" | "any";
  readonly arbitrate_after: number;
  readonly max_rounds: number;
  readonly rotate_after_rounds: number;
  readonly rotate_after_tokens: number;
  readonly timeout_minutes: number;
}

export type PolicyFieldSource = "default" | "global" | "repo";

export interface PolicyCandidateView {
  readonly agent: string;
  readonly model: string;
  readonly effort: string;
  readonly enabled?: boolean;
}

export interface PolicyCrossFamilyView {
  readonly reviewer: "prefer_cross" | "require_cross" | "any";
  readonly oracle: "prefer_cross" | "require_cross" | "any";
}

export interface PolicySavePatch {
  readonly enforce?: boolean;
  readonly cross_family?: {
    readonly reviewer?: "prefer_cross" | "require_cross" | "any";
    readonly oracle?: "prefer_cross" | "require_cross" | "any";
  };
  readonly roles?: {
    readonly oracle?: readonly {
      readonly agent: string;
      readonly model: string;
      readonly effort?: "low" | "medium" | "high" | "xhigh";
      readonly enabled?: boolean;
    }[];
    readonly reviewer?: readonly {
      readonly agent: string;
      readonly model: string;
      readonly effort?: "low" | "medium" | "high" | "xhigh";
      readonly enabled?: boolean;
    }[];
  };
  readonly review?: {
    readonly reviewer_family?: "prefer_cross" | "require_cross" | "any";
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

export interface V1ActionResult {
  readonly ok: boolean;
  readonly conflict?: boolean;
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
}

export interface V1GuidanceStatusResponse {
  readonly ok: boolean;
  readonly hostId: string;
  readonly status?: GuidanceStatusPayload;
  readonly error?: string;
}

export interface V1GuidanceActionResponse {
  readonly ok: boolean;
  readonly hostId: string;
  readonly status?: GuidanceStatusPayload;
  readonly message?: string;
  readonly warnings?: readonly string[];
  readonly error?: string;
}

export type { GuidanceAgentState, GuidanceAgentStatus, GuidanceStatusPayload };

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

export interface ReviewerRowView {
  readonly caseId: string;
  readonly repo: string;
  readonly branch: string;
  readonly worktreePath: string;
  readonly status: string;
  readonly verdictLabel: string;
  readonly round: number;
  readonly arbitrated: boolean;
  readonly sameFamily: boolean;
  readonly userSkipped: boolean;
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

export interface OracleRowView {
  readonly caseId: string;
  readonly title: string;
  readonly kind: "plan" | "decide" | "arbitrate";
  readonly kindLabel: "方案" | "决策" | "仲裁";
  readonly conclusion: string;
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
  readonly reviewerFamily: "prefer_cross" | "require_cross" | "any";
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
  readonly policy: PolicySummaryView;
  readonly globalPolicy?: PolicySummaryView;
  readonly prompts?: readonly PromptTemplateView[];
  readonly connectionStats?: HostTimingSnapshot;
  readonly modelCatalog?: ModelCatalogSummaryView;
  readonly dataStale?: boolean;
  readonly lastSuccessAt?: string | null;
  readonly refreshedAt: string;
}

export interface V1JumpRequest {
  readonly sessionId?: string | null;
  readonly terminalHandle?: string | null;
  readonly worktreePath: string;
  readonly agent?: string | null;
  readonly startedAt?: string | null;
}

export interface V1JumpResult {
  readonly ok: boolean;
  readonly mode: "focused" | "resumed" | "workspace_focused" | "workspace_fallback" | "error";
  readonly message?: string;
}

export const SESSION_MISSING_MESSAGE = "会话已不在 Orca 历史中";
const RUNNING_WORKSPACE_FOCUSED_MESSAGE = "会话运行中，已切换到对应工作区";
const RUNNING_UNREACHABLE_MESSAGE = "会话运行中，但未找到可聚焦的终端或工作区";

function parseSessionTimestamp(raw: unknown): string | number | undefined {
  if (typeof raw === "number" && Number.isFinite(raw)) return raw;
  if (typeof raw === "string" && raw.trim().length > 0) return raw;
  return undefined;
}

function sessionTimeMs(value: string | number | undefined): number {
  if (typeof value === "number") return Number.isFinite(value) ? value : Number.NaN;
  if (typeof value === "string") return Date.parse(value);
  return Number.NaN;
}

function normalizeSessions(raw: unknown): OrcaSessionSummary[] {
  const list = Array.isArray(raw)
    ? raw
    : raw && typeof raw === "object" && Array.isArray((raw as { sessions?: unknown[] }).sessions)
      ? (raw as { sessions: unknown[] }).sessions
      : [];
  const out: OrcaSessionSummary[] = [];
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const s = item as Record<string, unknown>;
    const sessionId = typeof s["sessionId"] === "string" ? s["sessionId"] : typeof s["id"] === "string" ? s["id"] : "";
    const agent = typeof s["agent"] === "string" ? s["agent"] : "";
    if (!sessionId) continue;
    const createdAt = parseSessionTimestamp(s["createdAt"]);
    const updatedAt = parseSessionTimestamp(s["updatedAt"]);
    out.push({
      sessionId,
      agent,
      ...(typeof s["workspaceId"] === "string" ? { workspaceId: s["workspaceId"] } : {}),
      ...(typeof s["branch"] === "string" ? { branch: s["branch"] } : {}),
      ...(typeof s["messageCount"] === "number" ? { messageCount: s["messageCount"] } : {}),
      ...(typeof s["totalTokens"] === "number" ? { totalTokens: s["totalTokens"] } : {}),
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
    const raw = await orca.host.call("agent.listSessions", { limit: 200 });
    return normalizeSessions(raw);
  } catch {
    return [];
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
    const resolved = resolveRepoRoot(dirPath);
    return canonicalLocalPathKey(resolved) !== canonicalLocalPathKey(dirPath);
  } catch {
    return true;
  }
}

async function listLocalWorkspacesSafe(
  orca: OrcaWorkerApi,
  opts: { readonly includeProjects?: boolean } = {},
): Promise<LocalWorkspacesScan> {
  const pathsById = new Map<string, string>();
  const coveredPaths = new Set<string>();
  const hiddenPaths = new Set<string>();
  const hiddenRawPaths: string[] = [];
  const ambiguousNames = new Set<string>();
  const addHidden = (rawPath: string | undefined) => {
    if (!rawPath?.trim()) return;
    const key = normRepoPathKey(rawPath);
    if (!key) return;
    coveredPaths.add(key);
    if (!hiddenPaths.has(key)) {
      hiddenPaths.add(key);
      hiddenRawPaths.push(rawPath);
    }
  };
  const localWorkspaces: Array<{
    readonly id?: string;
    readonly path: string;
    readonly name?: string;
    readonly project?: string | null;
    readonly projectId?: string | null;
    readonly repoId?: string | null;
    readonly repoName?: string | null;
    readonly isMainWorktree?: boolean;
  }> = [];
  const seenPaths = new Set<string>();
  try {
    const listed = (await orca.host.call("workspace.list", {})) as {
      readonly workspaces?: readonly {
        readonly id?: string;
        readonly path?: string;
        readonly name?: string;
        readonly project?: string | null;
        readonly projectId?: string | null;
        readonly repoId?: string | null;
        readonly repoName?: string | null;
        readonly isMainWorktree?: boolean;
        readonly branch?: string | null;
        readonly hostId?: string | null;
      }[];
    } | null;
    for (const w of listed?.workspaces ?? []) {
      if (!w?.path) continue;
      const norm = normalizeWorktreePath(w.path);
      if (w.id && norm) pathsById.set(w.id, norm);
      const isLocal = !w.hostId || w.hostId === "local";
      if (!isLocal || seenPaths.has(w.path)) continue;
      seenPaths.add(w.path);
      localWorkspaces.push({
        ...(w.id ? { id: w.id } : {}),
        path: w.path,
        ...(w.name ? { name: w.name } : {}),
        ...(w.project !== undefined ? { project: w.project } : {}),
        ...(w.projectId !== undefined ? { projectId: w.projectId } : {}),
        ...(w.repoId !== undefined ? { repoId: w.repoId } : {}),
        ...(w.repoName !== undefined ? { repoName: w.repoName } : {}),
        ...(w.isMainWorktree !== undefined ? { isMainWorktree: w.isMainWorktree } : {}),
      });
    }
  } catch {
  }

  let repos: RepoOptionView[] = [];
  let authoritativeProjects = false;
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
      const allLocalProjects = (listedProjects?.projects ?? []).filter(
        (p) => Boolean(p?.path) && (!p.hostId || p.hostId === "local"),
      );
      if (allLocalProjects.length > 0) {
        authoritativeProjects = true;
        const projectRawName = (p: { readonly name?: string; readonly path?: string }): string => {
          const explicit = p.name?.trim();
          if (explicit) return explicit.toLowerCase();
          const cleaned = (p.path ?? "").replace(/[\\/]+$/, "");
          return (cleaned.split(/[\\/]/).pop() ?? "").toLowerCase();
        };
        const projectNameCounts = new Map<string, number>();
        for (const p of allLocalProjects) {
          const rn = projectRawName(p);
          if (rn) projectNameCounts.set(rn, (projectNameCounts.get(rn) ?? 0) + 1);
        }
        for (const [rn, cnt] of projectNameCounts.entries()) {
          if (cnt > 1) ambiguousNames.add(rn);
        }
        const hiddenIds = new Set<string>();
        const hiddenUniqueNames = new Set<string>();
        const visibleIdByNormPath = new Map<string, string>();
        const visibleUniqueNameByNormPath = new Map<string, string>();
        const filteredLocalProjects = allLocalProjects.map((p) =>
          p.path && p.kind !== "folder" && isNonExactLocalGitRoot(p.path)
            ? { ...p, kind: "folder" as const }
            : p,
        );
        for (const p of filteredLocalProjects) {
          const normP = p.path ? normRepoPathKey(p.path) : "";
          const rn = projectRawName(p);
          const isUniqueName = Boolean(rn && projectNameCounts.get(rn) === 1);
          if (p.hidden === true || p.kind === "folder") {
            if (p.id) hiddenIds.add(p.id);
            addHidden(p.path);
            if (isUniqueName) hiddenUniqueNames.add(rn);
          } else if (normP) {
            if (p.id) visibleIdByNormPath.set(normP, p.id);
            if (isUniqueName) visibleUniqueNameByNormPath.set(normP, rn);
            coveredPaths.add(normP);
          }
        }
        const normalized = normalizeProjectListToRepos(filteredLocalProjects);
        const wsByProjectId = new Map<string, string[]>();
        const wsByPrimaryNorm = new Map<string, string[]>();
        const wsByUniqueName = new Map<string, string[]>();
        for (const w of localWorkspaces) {
          const normW = normRepoPathKey(w.path);
          if (isNonExactLocalGitRoot(w.path)) {
            addHidden(w.path);
            continue;
          }
          const primary = resolvePrimaryRepoRoot(w.path);
          const normPrimary = primary ? normRepoPathKey(primary) : "";
          const explicitProjName = (w.project ?? "").trim().toLowerCase();
          const inferredBucket =
            !w.projectId && !normPrimary && !explicitProjName && isNestedWorktreePath(w.path)
              ? inferWorktreeProjectName({ path: w.path }).toLowerCase()
              : "";
          const wProjName = explicitProjName || inferredBucket;
          if (
            (w.projectId && hiddenIds.has(w.projectId)) ||
            (normPrimary && hiddenPaths.has(normPrimary)) ||
            (normW && hiddenPaths.has(normW)) ||
            (!w.projectId && !normPrimary && wProjName && hiddenUniqueNames.has(wProjName))
          ) {
            addHidden(w.path);
            continue;
          }
          if (w.projectId) {
            const list = wsByProjectId.get(w.projectId) ?? [];
            list.push(w.path);
            wsByProjectId.set(w.projectId, list);
          }
          if (normPrimary) {
            const list = wsByPrimaryNorm.get(normPrimary) ?? [];
            list.push(w.path);
            wsByPrimaryNorm.set(normPrimary, list);
          }
          if (!w.projectId && !normPrimary && wProjName && projectNameCounts.get(wProjName) === 1) {
            const list = wsByUniqueName.get(wProjName) ?? [];
            list.push(w.path);
            wsByUniqueName.set(wProjName, list);
          }
        }
        repos = normalized.map((r) => {
          const normR = normRepoPathKey(r.path);
          const pid = normR ? visibleIdByNormPath.get(normR) : undefined;
          const uniqueName = normR ? visibleUniqueNameByNormPath.get(normR) : undefined;
          const rawAliases = [
            ...(pid ? (wsByProjectId.get(pid) ?? []) : []),
            ...(normR ? (wsByPrimaryNorm.get(normR) ?? []) : []),
            ...(uniqueName ? (wsByUniqueName.get(uniqueName) ?? []) : []),
          ];
          const seenAlias = new Set<string>([normR]);
          const aliases: string[] = [];
          for (const a of rawAliases) {
            const na = normRepoPathKey(a);
            if (!na || seenAlias.has(na)) continue;
            seenAlias.add(na);
            coveredPaths.add(na);
            aliases.push(a);
          }
          return aliases.length > 0 ? { ...r, aliasPaths: aliases } : r;
        });
      }
    } catch {
    }
  }
  if (!authoritativeProjects) {
    const gitWorkspaces = localWorkspaces.filter((w) => {
      if (isNonExactLocalGitRoot(w.path)) {
        addHidden(w.path);
        return false;
      }
      return true;
    });
    repos = collapseWorktreesToProjects(gitWorkspaces, {
      resolvePrimaryRoot: resolvePrimaryRepoRoot,
    });
    for (const r of repos) {
      const nr = normRepoPathKey(r.path);
      if (nr) coveredPaths.add(nr);
      for (const a of r.aliasPaths ?? []) {
        const na = normRepoPathKey(a);
        if (na) coveredPaths.add(na);
      }
    }
  }
  return { pathsById, repos, coveredPaths, hiddenPaths, hiddenRawPaths, ambiguousNames };
}

async function listWorkspacePathsByIdSafe(
  orca: OrcaWorkerApi,
): Promise<ReadonlyMap<string, string>> {
  return (await listLocalWorkspacesSafe(orca, { includeProjects: false })).pathsById;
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
    const wsMatches =
      !s.workspaceId || workspaceIdMatchesPath(s.workspaceId, targetPath, workspacePathsById);
    if (!wsMatches) continue;
    const ts = s.createdAt ?? s.updatedAt;
    if (Number.isNaN(startedMs) || ts === undefined) {
      if (!best) best = s;
      continue;
    }
    const createdMs = sessionTimeMs(ts);
    if (Number.isNaN(createdMs)) continue;
    const delta = Math.abs(createdMs - startedMs);
    if (delta <= bestDelta) {
      bestDelta = delta;
      best = s;
    }
  }
  return best;
}

function formatRuleWhen(rule: Record<string, unknown>): string {
  if ("default" in rule) return "default";
  const w = (rule["when"] as Record<string, unknown> | undefined) ?? {};
  const parts: string[] = [];
  if (w["risk"]) parts.push(`risk=${String(w["risk"])}`);
  if (w["event"]) parts.push(`event=${String(w["event"])}`);
  if (Array.isArray(w["paths"])) {
    parts.push(`paths=${JSON.stringify(w["paths"])}${w["only"] ? " (only)" : ""}`);
  }
  if (w["lines_changed"]) parts.push(`lines ${String(w["lines_changed"])}`);
  return parts.join(" & ") || "when";
}

function formatRuleThen(rule: Record<string, unknown>): string {
  const t = (rule["then"] as Record<string, unknown> | undefined) ?? {};
  const parts = [String(t["action"] ?? "review")];
  if (t["effort"]) parts.push(`effort=${String(t["effort"])}`);
  if (t["model"]) parts.push(`model=${String(t["model"])}`);
  return parts.join(" ");
}

export function policyObjectToSummaryView(
  policy: OwlGatePolicy,
  source: "repo" | "global" | "default",
  path: string,
): PolicySummaryView {
  const cfg = resolveReviewConfig(policy);
  const cf = resolveCrossFamilyConfig(policy);
  return {
    source,
    path,
    enforce: policy.enforce ?? true,
    reviewerFamily: cf.reviewer,
    crossFamily: cf,
    review: {
      reviewer_family: cf.reviewer,
      arbitrate_after: cfg.arbitrate_after,
      max_rounds: cfg.max_rounds,
      rotate_after_rounds: cfg.rotate_after_rounds,
      rotate_after_tokens: cfg.rotate_after_tokens,
      timeout_minutes: cfg.timeout_minutes,
    },
    oracleCandidates: policy.roles.oracle.map((c) => ({
      agent: c.agent,
      model: c.model,
      effort: c.effort ?? "xhigh",
      ...(c.enabled !== undefined ? { enabled: c.enabled } : {}),
    })),
    reviewerCandidates: policy.roles.reviewer.map((c) => ({
      agent: c.agent,
      model: c.model,
      effort: c.effort ?? "high",
      ...(c.enabled !== undefined ? { enabled: c.enabled } : {}),
    })),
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

export function emptyPolicySummary(
  source: "default" | "error",
  path: string,
  error?: string,
): PolicySummaryView {
  return {
    source,
    path,
    ...(error ? { error } : {}),
    enforce: true,
    reviewerFamily: DEFAULT_REVIEW_CONFIG.reviewer_family,
    review: { ...DEFAULT_REVIEW_CONFIG },
    oracleCandidates: [],
    reviewerCandidates: [],
    rules: [],
  };
}

const PROMPT_TEMPLATE_SPECS: readonly {
  readonly id: PromptTemplateView["id"];
  readonly file: string;
  readonly role: string;
  readonly purpose: string;
}[] = [
  {
    id: "reviewer",
    file: "reviewer.md",
    role: "Reviewer",
    purpose: "独立审查 base..head 差异、复现阻断问题并输出 PASS/BLOCK",
  },
  {
    id: "oracle-plan",
    file: "oracle-plan.md",
    role: "Oracle · 方案",
    purpose: "编码前方案审查（owlgate oracle plan），输出 APPROVE/REVISE",
  },
  {
    id: "oracle-decide",
    file: "oracle-decide.md",
    role: "Oracle · 决策",
    purpose: "托管期间代理可逆 L1 决策（owlgate oracle decide）",
  },
  {
    id: "oracle-arbitrate",
    file: "oracle-arbitrate.md",
    role: "Oracle · 仲裁",
    purpose: "争议或连续 BLOCK 仲裁（owlgate oracle arbitrate）",
  },
];

function buildPromptTemplatesSummary(repoRoot: string | null): readonly PromptTemplateView[] {
  return PROMPT_TEMPLATE_SPECS.map((spec) => {
    const customPath = repoRoot ? join(repoRoot, ".owlgate", "prompts", spec.file) : null;
    if (customPath && existsSync(customPath)) {
      return {
        ...spec,
        source: "repo" as const,
        path: `.owlgate/prompts/${spec.file}`,
      };
    }
    return {
      ...spec,
      source: "bundled" as const,
      path: `prompts/${spec.file}`,
    };
  });
}

function buildPolicySummary(repoRoot: string | null): PolicySummaryView {
  if (!repoRoot) {
    return emptyPolicySummary("default", "policy/default.yaml");
  }
  const loaded = loadPolicy(repoRoot);
  if (!loaded.ok) {
    return emptyPolicySummary("error", loaded.path, loaded.error);
  }
  return policyObjectToSummaryView(loaded.policy, loaded.source, loaded.path);
}

export function saveLocalPolicyPatch(
  repoPath: string,
  patch: PolicySavePatch,
): { readonly ok: true; readonly path: string } | { readonly ok: false; readonly error: string } {
  try {
    const repoRoot = resolveRepoRoot(repoPath);
    if (isNonExactLocalGitRoot(repoPath)) {
      return { ok: false, error: `所选目录 ${repoPath} 不是独立的 Git 仓库根目录。` };
    }
    const policyPath = resolveEffectiveRepoPolicyPath(repoRoot);
    const loaded = loadPolicy(repoRoot);
    if (!loaded.ok) return { ok: false, error: loaded.error };

    const baseObj = existsSync(policyPath)
      ? ((parseYaml(readFileSync(policyPath, "utf8")) as Record<string, unknown>) ?? {})
      : {};
    const currentReview = resolveReviewConfig(loaded.policy);
    const currentEnforce = loaded.policy.enforce ?? true;
    const sameCandidates = (
      a: readonly { readonly agent: string; readonly model: string; readonly effort?: string; readonly enabled?: boolean }[],
      b: readonly { readonly agent: string; readonly model: string; readonly effort?: string; readonly enabled?: boolean }[],
      defaultEffort: string,
    ): boolean =>
      a.length === b.length &&
      a.every((x, i) => {
        const y = b[i]!;
        return (
          x.agent === y.agent &&
          x.model === y.model &&
          (x.effort ?? defaultEffort) === (y.effort ?? defaultEffort) &&
          (x.enabled !== false) === (y.enabled !== false)
        );
      });

    const filteredPatch: Record<string, unknown> = {};
    if (
      typeof patch.enforce === "boolean" &&
      (baseObj["enforce"] !== undefined || patch.enforce !== currentEnforce)
    ) {
      filteredPatch["enforce"] = patch.enforce;
    }
    if (patch.roles) {
      const baseRoles =
        baseObj["roles"] && typeof baseObj["roles"] === "object" && !Array.isArray(baseObj["roles"])
          ? (baseObj["roles"] as Record<string, unknown>)
          : {};
      const nextRoles: Record<string, unknown> = {};
      if (
        patch.roles.oracle &&
        (baseRoles["oracle"] !== undefined ||
          !sameCandidates(patch.roles.oracle, loaded.policy.roles.oracle, "xhigh"))
      ) {
        nextRoles["oracle"] = patch.roles.oracle.map((c) => ({
          agent: c.agent,
          model: c.model,
          ...(c.effort ? { effort: c.effort } : {}),
          ...(c.enabled !== undefined ? { enabled: c.enabled } : {}),
        }));
      }
      if (
        patch.roles.reviewer &&
        (baseRoles["reviewer"] !== undefined ||
          !sameCandidates(patch.roles.reviewer, loaded.policy.roles.reviewer, "high"))
      ) {
        nextRoles["reviewer"] = patch.roles.reviewer.map((c) => ({
          agent: c.agent,
          model: c.model,
          ...(c.effort ? { effort: c.effort } : {}),
          ...(c.enabled !== undefined ? { enabled: c.enabled } : {}),
        }));
      }
      if (Object.keys(nextRoles).length > 0) filteredPatch["roles"] = nextRoles;
    }
    if (patch.review) {
      const baseReview =
        baseObj["review"] && typeof baseObj["review"] === "object" && !Array.isArray(baseObj["review"])
          ? (baseObj["review"] as Record<string, unknown>)
          : {};
      const baseCf =
        baseObj["cross_family"] && typeof baseObj["cross_family"] === "object" && !Array.isArray(baseObj["cross_family"])
          ? (baseObj["cross_family"] as Record<string, unknown>)
          : null;
      const nextReview: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(patch.review)) {
        if (v === undefined || k === "reviewer_family") continue;
        const currentVal = (currentReview as unknown as Record<string, unknown>)[k];
        if (baseReview[k] !== undefined || v !== currentVal) {
          nextReview[k] = v;
        }
      }
      if (
        patch.review.reviewer_family !== undefined &&
        ((baseCf && baseCf["reviewer"] !== undefined) ||
          baseReview["reviewer_family"] !== undefined ||
          patch.review.reviewer_family !== currentReview.reviewer_family)
      ) {
        nextReview["reviewer_family"] = patch.review.reviewer_family;
      }
      if (Object.keys(nextReview).length > 0) filteredPatch["review"] = nextReview;
    }

    const written = applyPolicyPatch({
      repoRoot,
      scope: "repo",
      patch: filteredPatch,
    });
    return written.ok ? { ok: true, path: written.path } : { ok: false, error: written.error };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

function reviewerVerdictLabel(c: CaseRecord, lastRound: RoundRecord | null): {
  readonly verdictLabel: string;
  readonly sameFamily: boolean;
  readonly userSkipped: boolean;
} {
  const reason = lastRound?.reason ?? "";
  const sameFamily = reason.includes("已用同家族");
  const userSkipped = c.status === "skipped" && reason.startsWith("用户跳过");
  const map: Record<string, string> = {
    pass: sameFamily ? "PASS (同家族)" : "PASS",
    block: "BLOCK",
    running: "审查中",
    skipped: userSkipped ? "用户跳过" : "策略跳过",
    human: "需人工",
    tampered: "工作区被改",
    error: "异常",
  };
  return { verdictLabel: map[c.status] ?? c.status.toUpperCase(), sameFamily, userSkipped };
}

function oracleConclusionLabel(c: CaseRecord, lastRound: RoundRecord | null): string {
  if (lastRound?.result) {
    try {
      const parsed = JSON.parse(lastRound.result) as { result?: string; option_id?: string };
      if (parsed.result === "DECIDE" && parsed.option_id) {
        return `DECIDE ${parsed.option_id}`;
      }
      if (parsed.result) return parsed.result;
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
    const arbitratedReviewIds = new Set(
      allCases
        .filter((c) => c.role === "oracle" && c.kind === "arbitrate" && c.planPath)
        .map((c) => c.planPath!),
    );
    const casesWithLastRound = allCases.map((c) => {
      const rounds = store.listRounds(c.caseId);
      return { c, rounds, lastRound: rounds[rounds.length - 1] ?? null };
    });
    const tokenResolver = new LocalTranscriptTokenResolver();
    const needsWorkspaceMap =
      options.repos === undefined ||
      casesWithLastRound.some(({ lastRound }) => {
        const sid = lastRound?.sessionId;
        return !sid || !sessions.some((s) => s.sessionId === sid);
      });
    const wsScan = needsWorkspaceMap
      ? await listLocalWorkspacesSafe(orca)
      : {
          pathsById: new Map<string, string>(),
          repos: [],
          coveredPaths: new Set<string>(),
          hiddenPaths: new Set<string>(),
          hiddenRawPaths: [] as readonly string[],
          ambiguousNames: new Set<string>(),
        };
    const workspacePathsById = wsScan.pathsById;

    const reviewers: ReviewerRowView[] = [];
    const oracles: OracleRowView[] = [];

    for (const { c, rounds, lastRound } of casesWithLastRound) {
      const matchedSession = matchOrcaSession(
        sessions,
        {
          sessionId: lastRound?.sessionId ?? null,
          worktreePath: c.worktreePath,
          agent: lastRound?.agent ?? null,
          startedAt: lastRound?.startedAt ?? c.createdAt,
        },
        workspacePathsById,
      );
      const modelLabel =
        lastRound?.agent && lastRound?.model
          ? `${lastRound.agent}/${lastRound.model}`
          : "—";
      const running = matchedSession?.running ?? c.status === "running";
      const durationMs =
        c.status === "skipped" ? null : computeRoundsDurationMs(rounds, { running });
      const totalTokens =
        c.status === "skipped"
          ? null
          : (matchedSession?.totalTokens ?? tokenResolver.resolveCaseTokens(c.worktreePath, rounds));

      if (c.role === "reviewer") {
        const meta = reviewerVerdictLabel(c, lastRound);
        reviewers.push({
          caseId: c.caseId,
          repo: c.repo,
          branch: c.branch ?? "(detached)",
          worktreePath: c.worktreePath,
          status: c.status,
          verdictLabel: meta.verdictLabel,
          round: c.round,
          arbitrated: arbitratedReviewIds.has(c.caseId),
          sameFamily: meta.sameFamily,
          userSkipped: meta.userSkipped,
          modelLabel,
          agent: lastRound?.agent ?? null,
          totalTokens,
          durationMs,
          endedAt: lastRound?.endedAt ?? null,
          running,
          sessionId: matchedSession?.sessionId ?? lastRound?.sessionId ?? null,
          terminalHandle: lastRound?.terminalHandle ?? null,
          startedAt: lastRound?.startedAt ?? c.createdAt,
          updatedAt: c.updatedAt,
        });
      } else {
        const kind: "plan" | "decide" | "arbitrate" =
          c.kind === "plan" || c.kind === "decide" || c.kind === "arbitrate" ? c.kind : "plan";
        const kindLabel = kind === "plan" ? "方案" : kind === "decide" ? "决策" : "仲裁";
        const title =
          kind === "plan" && c.planPath
            ? basename(c.planPath)
            : kind === "arbitrate" && c.planPath
              ? `仲裁 ${c.planPath}`
              : lastRound?.reason || c.caseId;
        oracles.push({
          caseId: c.caseId,
          title,
          kind,
          kindLabel,
          conclusion: oracleConclusionLabel(c, lastRound),
          status: c.status,
          worktreePath: c.worktreePath,
          modelLabel,
          agent: lastRound?.agent ?? null,
          totalTokens,
          durationMs,
          endedAt: lastRound?.endedAt ?? null,
          running,
          sessionId: matchedSession?.sessionId ?? lastRound?.sessionId ?? null,
          terminalHandle: lastRound?.terminalHandle ?? null,
          startedAt: lastRound?.startedAt ?? c.createdAt,
          updatedAt: c.updatedAt,
        });
      }
    }

    const rawBaseRepos = options.repos ?? wsScan.repos;
    const repoRoot = options.repoRoot ?? options.activeWorkspaceRepo ?? rawBaseRepos[0]?.path ?? allCases[0]?.worktreePath ?? null;
    const activeWorkspace = options.activeWorkspaceRepo !== undefined ? options.activeWorkspaceRepo : repoRoot;
    const primaryOfActive = activeWorkspace ? resolvePrimaryRepoRoot(activeWorkspace) : null;
    const normPrimaryOfActive = primaryOfActive ? canonicalLocalPathKey(primaryOfActive) : "";
    const effectiveHiddenPaths = new Set<string>(wsScan.hiddenPaths);
    const effectiveHiddenRawPaths = [...wsScan.hiddenRawPaths];
    const hideLocalPath = (p: string | null) => {
      if (!p) return;
      const normP = normRepoPathKey(p);
      if (!effectiveHiddenPaths.has(normP)) {
        effectiveHiddenPaths.add(normP);
        effectiveHiddenRawPaths.push(p);
      }
    };
    if (activeWorkspace && isNonExactLocalGitRoot(activeWorkspace)) {
      hideLocalPath(activeWorkspace);
    }
    if (repoRoot && repoRoot !== activeWorkspace && isNonExactLocalGitRoot(repoRoot)) {
      hideLocalPath(repoRoot);
    }
    if (
      activeWorkspace &&
      normPrimaryOfActive &&
      (effectiveHiddenPaths.has(normPrimaryOfActive) ||
        effectiveHiddenRawPaths.some((hp) => canonicalLocalPathKey(hp) === normPrimaryOfActive))
    ) {
      hideLocalPath(activeWorkspace);
    }
    const linkedBaseRepos =
      activeWorkspace && normPrimaryOfActive
        ? rawBaseRepos.map((r) =>
            canonicalLocalPathKey(r.path) === normPrimaryOfActive
              ? {
                  ...r,
                  aliasPaths: Array.from(new Set([...(r.aliasPaths ?? []), activeWorkspace])),
                }
              : r,
          )
        : rawBaseRepos;
    const activeEffectivePolicyPath = activeWorkspace ? resolveEffectiveRepoPolicyPath(activeWorkspace) : null;
    const activeHasRepoPolicy = Boolean(activeEffectivePolicyPath && existsSync(activeEffectivePolicyPath));
    const reconciled = reconcileActiveRepoIntoProjects(linkedBaseRepos, activeWorkspace, {
      activePolicyRepoPath: activeHasRepoPolicy ? activeEffectivePolicyPath : null,
      activeRepoOverride: activeWorkspace ? activeHasRepoPolicy : undefined,
      coveredPaths: wsScan.coveredPaths,
      hiddenPaths: effectiveHiddenPaths,
      ambiguousNames: wsScan.ambiguousNames,
    });
    const repos: RepoOptionView[] = reconciled.map((r) => ({
      ...r,
      hasOverride: r.hasOverride ?? existsSync(resolveEffectiveRepoPolicyPath(r.path)),
    }));
    const hosts: readonly HostOptionView[] =
      options.hosts && options.hosts.length > 0
        ? options.hosts
        : [{ hostId: "local", label: "本地", kind: "local", reachable: true, stale: false }];

    return {
      hostId: "local",
      hosts,
      repos,
      ...(effectiveHiddenRawPaths.length > 0 ? { hiddenRepoPaths: effectiveHiddenRawPaths } : {}),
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
  if (mapped) {
    return mapped === normalizedTarget;
  }
  const sep = workspaceId.indexOf("::");
  const candidate = sep !== -1 ? workspaceId.slice(sep + 2) : workspaceId;
  return (
    normalizeWorktreePath(candidate) === normalizedTarget ||
    normalizeWorktreePath(workspaceId).endsWith(normalizedTarget)
  );
}

function findWorkspaceIdInMap(
  workspacePathsById: ReadonlyMap<string, string>,
  worktreePath: string,
): string | null {
  const target = normalizeWorktreePath(worktreePath);
  if (!target) return null;
  for (const [id, path] of workspacePathsById.entries()) {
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
    readonly workspacePathsById: ReadonlyMap<string, string>;
  },
): Promise<string | null> {
  try {
    const raw = await orca.host.call(
      "terminal.list",
      opts.workspaceId ? { workspaceId: opts.workspaceId } : {},
    );
    const list = Array.isArray(raw)
      ? raw
      : raw && typeof raw === "object" && Array.isArray((raw as { terminals?: unknown[] }).terminals)
        ? (raw as { terminals: unknown[] }).terminals
        : [];
    const targetPath = normalizeWorktreePath(opts.worktreePath);
    const targetAgent = opts.agent?.trim().toLowerCase() ?? "";

    const matchingWorkspace: Array<{
      readonly id: string;
      readonly agent: string;
      readonly title: string;
    }> = [];
    for (const item of list) {
      if (!item || typeof item !== "object") continue;
      const t = item as Record<string, unknown>;
      const id =
        typeof t["id"] === "string"
          ? t["id"]
          : typeof t["terminalId"] === "string"
            ? t["terminalId"]
            : typeof t["handle"] === "string"
              ? t["handle"]
              : "";
      if (!id) continue;
      const tWsId =
        typeof t["workspaceId"] === "string"
          ? t["workspaceId"]
          : typeof t["worktreeId"] === "string"
            ? t["worktreeId"]
            : "";
      const tPath =
        typeof t["worktreePath"] === "string" ? normalizeWorktreePath(t["worktreePath"]) : "";
      const wsMatches =
        (opts.workspaceId !== null && tWsId === opts.workspaceId) ||
        (tPath !== "" && targetPath !== "" && tPath === targetPath) ||
        (tWsId !== "" &&
          targetPath !== "" &&
          workspaceIdMatchesPath(tWsId, targetPath, opts.workspacePathsById));
      if (!wsMatches) continue;
      const tAgent =
        typeof t["agent"] === "string"
          ? t["agent"]
          : typeof t["agentIdentity"] === "string"
            ? t["agentIdentity"]
            : "";
      const tTitle = typeof t["title"] === "string" ? t["title"] : "";
      matchingWorkspace.push({ id, agent: tAgent.toLowerCase(), title: tTitle.toLowerCase() });
    }
    if (matchingWorkspace.length === 0) return null;
    if (targetAgent) {
      const byAgent = matchingWorkspace.find(
        (t) => t.agent === targetAgent || t.title.includes(targetAgent),
      );
      if (byAgent) return byAgent.id;
    }
    if (matchingWorkspace.length === 1) return matchingWorkspace[0]!.id;
    return null;
  } catch {
    return null;
  }
}

export async function jumpToV1Session(
  orca: OrcaWorkerApi,
  req: V1JumpRequest,
): Promise<V1JumpResult> {
  const sessions = await listOrcaSessionsSafe(orca);
  let cachedWorkspacePaths: ReadonlyMap<string, string> | null = null;
  const getWorkspacePathsById = async (): Promise<ReadonlyMap<string, string>> => {
    if (cachedWorkspacePaths === null) {
      cachedWorkspacePaths = await listWorkspacePathsByIdSafe(orca);
    }
    return cachedWorkspacePaths;
  };
  const resolveWorkspaceId = async (worktreePath: string): Promise<string | null> =>
    findWorkspaceIdInMap(await getWorkspacePathsById(), worktreePath);

  let matched = req.sessionId
    ? (sessions.find((s) => s.sessionId === req.sessionId) ?? null)
    : null;
  if (!matched && req.agent && req.worktreePath) {
    const wsMap = await getWorkspacePathsById();
    matched = matchOrcaSession(
      sessions,
      {
        sessionId: null,
        worktreePath: req.worktreePath,
        agent: req.agent,
        startedAt: req.startedAt ?? null,
      },
      wsMap,
    );
  }

  if (matched) {
    if (matched.running === true) {
      const directTerminalId = matched.terminalId || req.terminalHandle || null;
      if (directTerminalId) {
        try {
          await orca.host.call("terminal.focus", { terminalId: directTerminalId });
          return { ok: true, mode: "focused" };
        } catch (err) {
          const detail = err instanceof Error ? err.message : String(err);
          return { ok: false, mode: "error", message: `无法聚焦运行中的终端：${detail}` };
        }
      }
      const workspaceId = matched.workspaceId ?? (await resolveWorkspaceId(req.worktreePath));
      const wsMap = cachedWorkspacePaths ?? new Map<string, string>();
      const activeTerminalId = await findRunningTerminalIdSafe(orca, {
        workspaceId,
        worktreePath: req.worktreePath,
        agent: matched.agent || req.agent || null,
        workspacePathsById: wsMap,
      });
      if (activeTerminalId) {
        try {
          await orca.host.call("terminal.focus", { terminalId: activeTerminalId });
          return { ok: true, mode: "focused" };
        } catch {
        }
      }
      if (workspaceId) {
        try {
          await orca.host.call("workspace.open", { workspaceId });
          return {
            ok: true,
            mode: "workspace_focused",
            message: RUNNING_WORKSPACE_FOCUSED_MESSAGE,
          };
        } catch (err) {
          const detail = err instanceof Error ? err.message : String(err);
          return { ok: false, mode: "error", message: `无法打开运行中的工作区：${detail}` };
        }
      }
      return { ok: false, mode: "error", message: RUNNING_UNREACHABLE_MESSAGE };
    } else {
      const workspaceId = matched.workspaceId ?? (await resolveWorkspaceId(req.worktreePath));
      const agent = (matched.agent || req.agent || "").trim();
      if (workspaceId && agent) {
        try {
          const resumed = (await orca.host.call("agent.resume", {
            workspaceId,
            agent,
            sessionId: matched.sessionId,
          })) as { terminalId?: string; terminal?: string; handle?: string } | null;
          const terminalId = resumed?.terminalId ?? resumed?.terminal ?? resumed?.handle;
          if (terminalId) {
            try {
              await orca.host.call("terminal.focus", { terminalId });
            } catch {
            }
          }
          return { ok: true, mode: "resumed" };
        } catch (err) {
          const detail = err instanceof Error ? err.message : String(err);
          const message = `无法恢复会话：${detail}`;
          try {
            await orca.host.call("notifications.show", {
              title: "OwlGate",
              body: message,
            });
          } catch {
          }
          return { ok: false, mode: "error", message };
        }
      }
    }
  }

  try {
    const workspaceId = await resolveWorkspaceId(req.worktreePath);
    if (workspaceId) {
      await orca.host.call("workspace.open", { workspaceId });
    }
  } catch {
  }
  try {
    await orca.host.call("notifications.show", {
      title: "OwlGate",
      body: SESSION_MISSING_MESSAGE,
    });
  } catch {
  }
  return { ok: false, mode: "workspace_fallback", message: SESSION_MISSING_MESSAGE };
}

function execGitAsync(cwd: string, args: readonly string[]): Promise<string> {
  return new Promise((resolvePromise, reject) => {
    execFile("git", [...args], { cwd, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 }, (err, stdout) =>
      err ? reject(err) : resolvePromise(String(stdout)),
    );
  });
}

function parseNumstatZ(raw: string): ChangedFileStat[] {
  const tokens = raw.split("\0");
  const out: ChangedFileStat[] = [];
  for (let i = 0; i < tokens.length; i += 1) {
    const parts = tokens[i]?.split("\t");
    if (!parts || parts.length < 3) continue;
    const added = parts[0] === "-" ? 0 : Number.parseInt(parts[0] ?? "0", 10) || 0;
    const deleted = parts[1] === "-" ? 0 : Number.parseInt(parts[1] ?? "0", 10) || 0;
    const pathPart = parts.slice(2).join("\t");
    const target = pathPart === "" ? ((i += 2), tokens[i] || tokens[i - 1]) : pathPart;
    if (target) out.push({ path: target, added, deleted });
  }
  return out;
}

function countBufferLines(buf: Buffer): number {
  if (buf.length === 0) return 0;
  let count = 1;
  for (let i = 0; i < buf.length; i += 1) {
    if (buf[i] === 0) return 0;
    if (buf[i] === 0x0a) count += 1;
  }
  return buf[buf.length - 1] === 0x0a ? count - 1 : count;
}

async function collectChangedFileStatsAsync(
  repoRoot: string,
): Promise<{
  readonly changedFiles: readonly ChangedFileStat[];
  readonly baseRef: string | null;
  readonly targetRef: "WORKING" | "HEAD" | null;
}> {
  const statusRaw = (await execGitAsync(repoRoot, ["status", "--porcelain"])).trim();
  if (statusRaw.length > 0) {
    const byPath = new Map<string, { added: number; deleted: number }>();
    const hasHead = await execGitAsync(repoRoot, ["rev-parse", "--verify", "--quiet", "HEAD"]).then(() => true, () => false);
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
      changedFiles: Array.from(byPath.entries()).map(([path, s]) => ({ path, added: s.added, deleted: s.deleted })),
      baseRef: hasHead ? "HEAD" : null,
      targetRef: "WORKING",
    };
  }
  const allRefsRaw = await execGitAsync(repoRoot, ["for-each-ref", "--format=%(refname)\t%(symref)\t%(objectname)", "refs/remotes/origin/HEAD", "refs/heads/main", "refs/heads/master", "refs/remotes/origin/main", "refs/remotes/origin/master"]).catch(() => "");
  const refMap = new Map<string, { readonly sym: string; readonly sha: string }>();
  for (const line of allRefsRaw.split(/\r?\n/)) {
    if (!line) continue;
    const [ref, sym = "", sha = ""] = line.split("\t");
    if (ref) refMap.set(ref, { sym, sha });
  }
  const ohSym = refMap.get("refs/remotes/origin/HEAD")?.sym ?? "";
  let branch = ohSym.startsWith("refs/remotes/origin/") ? ohSym.slice("refs/remotes/origin/".length) : "";
  if (!branch) branch = ["main", "master"].find((c) => refMap.has(`refs/heads/${c}`)) ?? ["main", "master"].find((c) => refMap.has(`refs/remotes/origin/${c}`)) ?? ((await execGitAsync(repoRoot, ["rev-parse", "--abbrev-ref", "HEAD"]).catch(() => "main")).trim() || "main");
  let targetRef = branch;
  if (!branch.includes("/")) {
    let localSha = refMap.get(`refs/heads/${branch}`)?.sha ?? "";
    let remoteSha = refMap.get(`refs/remotes/origin/${branch}`)?.sha ?? "";
    if (!localSha && !remoteSha) {
      const extra = await execGitAsync(repoRoot, ["for-each-ref", "--format=%(refname)\t%(objectname)", `refs/heads/${branch}`, `refs/remotes/origin/${branch}`]).catch(() => "");
      for (const line of extra.split(/\r?\n/)) {
        const [ref, sha = ""] = line.split("\t");
        if (ref === `refs/heads/${branch}`) localSha = sha;
        if (ref === `refs/remotes/origin/${branch}`) remoteSha = sha;
      }
    }
    targetRef = remoteSha ? `refs/remotes/origin/${branch}` : branch;
    if (localSha && remoteSha && localSha !== remoteSha) {
      const localAnc = await execGitAsync(repoRoot, ["merge-base", "--is-ancestor", localSha, remoteSha]).then(() => true, () => false);
      const remoteAnc = localAnc ? false : await execGitAsync(repoRoot, ["merge-base", "--is-ancestor", remoteSha, localSha]).then(() => true, () => false);
      targetRef = remoteAnc ? branch : `refs/remotes/origin/${branch}`;
    }
  }
  const baseSha = (await execGitAsync(repoRoot, ["merge-base", targetRef, "HEAD"]).catch(() => "")).trim();
  const changedFiles = baseSha ? parseNumstatZ(await execGitAsync(repoRoot, ["diff", "-z", "--numstat", baseSha, "HEAD"])) : [];
  return { changedFiles, baseRef: baseSha || null, targetRef: baseSha ? "HEAD" : null };
}

async function readGitFileAtRefAsync(repoRoot: string, ref: string, relPath: string): Promise<string | null> {
  const parts = relPath.replace(/^\/+/, "").split("/").filter(Boolean);
  const prefix: string[] = [];
  let hops = 0;
  while (parts.length > 0) {
    const seg = parts.shift()!;
    if (seg === ".") continue;
    if (seg === "..") {
      if (prefix.length === 0) return null;
      prefix.pop();
      continue;
    }
    const candidate = [...prefix, seg].join("/");
    const line = (await execGitAsync(repoRoot, ["ls-tree", ref, "--", candidate]).catch(() => "")).trim();
    if (!line) return null;
    const m = /^(\d{6})\s+(\S+)\s+([0-9a-f]{40,})\t/.exec(line);
    if (!m) return null;
    const mode = m[1]!;
    const kind = m[2]!;
    const sha = m[3]!;
    if (mode === "120000") {
      hops += 1;
      if (hops > 8) return null;
      const linkTarget = (await execGitAsync(repoRoot, ["cat-file", "blob", sha]).catch(() => "")).trim();
      if (!linkTarget || linkTarget.startsWith("/")) return null;
      parts.unshift(...linkTarget.split("/").filter(Boolean));
      continue;
    }
    if (parts.length > 0) {
      if (kind !== "tree") return null;
      prefix.push(seg);
    } else {
      if (kind !== "blob") return null;
      return execGitAsync(repoRoot, ["cat-file", "blob", sha]).catch(() => null);
    }
  }
  return null;
}

async function isOwlgateDevCheckoutAtRefAsync(repoRoot: string, ref: string): Promise<boolean> {
  const raw = await readGitFileAtRefAsync(repoRoot, ref, "package.json");
  if (raw === null) return false;
  try {
    return (JSON.parse(raw) as { name?: unknown }).name === "owlgate";
  } catch {
    return false;
  }
}

async function resolvePolicyAtRefAsync(
  repoRoot: string,
  ref: string | null,
): Promise<OwlGatePolicy | null> {
  let repoPolicyOverride: PolicyLayerRawOverride | null = null;
  let defaultPolicyOverride: PolicyLayerRawOverride | undefined;
  const readPackaged = async (): Promise<PolicyLayerRawOverride | null> => {
    const packaged = resolvePackagedAsset("policy", "default.yaml");
    if (packaged) {
      const raw = await readFile(packaged, "utf8").catch(() => null);
      if (raw !== null) return { raw, path: packaged };
    }
    const embedded = getEmbeddedDefaultPolicyRaw();
    return embedded !== null ? { raw: embedded, path: EMBEDDED_DEFAULT_POLICY_PATH } : null;
  };
  if (ref) {
    const [repoRaw, defRaw] = await Promise.all([
      readGitFileAtRefAsync(repoRoot, ref, POLICY_REL_PATH),
      readGitFileAtRefAsync(repoRoot, ref, "policy/default.yaml"),
    ]);
    if (repoRaw !== null) {
      repoPolicyOverride = { raw: repoRaw, path: `${ref.slice(0, 7)}:${POLICY_REL_PATH}` };
    }
    if (defRaw !== null && (await isOwlgateDevCheckoutAtRefAsync(repoRoot, ref))) {
      defaultPolicyOverride = { raw: defRaw, path: `${ref.slice(0, 7)}:policy/default.yaml` };
    } else {
      const packaged = await readPackaged();
      if (!packaged) return null;
      defaultPolicyOverride = packaged;
    }
  } else {
    const packaged = await readPackaged();
    if (packaged) defaultPolicyOverride = packaged;
  }
  const hookRes = resolvePolicyForHook(repoRoot, {
    ...(defaultPolicyOverride ? { defaultPolicyOverride } : {}),
    repoPolicyOverride,
  });
  return hookRes.passThrough ? null : hookRes.policy;
}

async function readL2RulesRawAtRefAsync(repoRoot: string, ref: string | null): Promise<string | null> {
  if (ref) {
    const raw = await readGitFileAtRefAsync(repoRoot, ref, "policy/l2-rules.yaml");
    if (raw !== null) return raw;
  }
  const packaged = resolvePackagedAsset("policy", "l2-rules.yaml");
  return packaged ? readFile(packaged, "utf8").catch(() => null) : null;
}

async function resolvePolicyDiffAsync(
  repoRoot: string,
  baseRef: string | null,
  targetRef: "WORKING" | "HEAD" | null,
  workingCopyPolicy: OwlGatePolicy,
): Promise<PolicyRelaxationInput | undefined> {
  if (targetRef === null) return undefined;
  const [previous, prevL2] = await Promise.all([
    resolvePolicyAtRefAsync(repoRoot, baseRef),
    readL2RulesRawAtRefAsync(repoRoot, baseRef),
  ]);
  if (!previous) return undefined;
  if (targetRef === "HEAD") {
    const [next, nextL2] = await Promise.all([
      resolvePolicyAtRefAsync(repoRoot, "HEAD"),
      readL2RulesRawAtRefAsync(repoRoot, "HEAD"),
    ]);
    const l2Changed = prevL2 !== nextL2;
    if (!next) return undefined;
    return { previous, next, ...(l2Changed ? { l2RulesRemovedOrWeakened: true } : {}) };
  }
  const nextL2 =
    (await readFile(join(repoRoot, "policy", "l2-rules.yaml"), "utf8").catch(() => null)) ??
    (await readL2RulesRawAtRefAsync(repoRoot, null));
  const normEol = (s: string | null): string | null => (s === null ? null : s.replace(/\r\n/g, "\n"));
  const l2Changed = normEol(prevL2) !== normEol(nextL2);
  return { previous, next: workingCopyPolicy, ...(l2Changed ? { l2RulesRemovedOrWeakened: true } : {}) };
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
    if (!loaded.ok) {
      return { ok: false, error: loaded.error };
    }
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
    const { changedFiles, baseRef, targetRef } = diffStats;
    const policyDiff = await resolvePolicyDiffAsync(repoRoot, baseRef, targetRef, loaded.policy);
    const risk = assessRisk(
      { changedPaths: changedFiles.map((f) => f.path), ...(policyDiff ? { policyDiff } : {}) },
      l2Rules,
      glob,
    );
    const available = modelsList.map((m) => ({
      agent: m.agent,
      model: m.model,
      family: m.family,
    }));
    const author = wtAgents.find((a) => a.state === "working") ?? wtAgents[0];
    const authorAgent = author?.agent ?? null;
    const authorFamily = inferAuthorFamily(authorAgent, author?.model ?? null);

    const decision = decide(
      loaded.policy,
      {
        event: "manual",
        changedFiles,
        risk: risk.tier,
        authorAgent,
        authorFamily,
        available,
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
