import { evaluateEscalations, type EscalationCandidateRun, type EscalationSupersedeReason } from "../../kernel/escalations.js";
import type { DefenseTier } from "../../kernel/ports.js";
import type {
  ActiveRunView,
  AfkPrerequisitesView,
  CockpitSnapshot,
  DefenseDetailView,
  HostStatusView,
  ModelOptionView,
  PendingEscalationView,
  RecentRunView,
  RepoOptionView,
  RoleChainView,
} from "./protocol.js";

const EMPTY_DEFENSE: DefenseDetailView = {
  prePushHookInstalled: false,
  keyExists: false,
  keyModeOk: false,
  forgeType: "auto",
  forgeTokenPresent: false,
};
const EMPTY_CHAIN: RoleChainView = { crossFamily: true, chain: [] };
const EMPTY_AFK: AfkPrerequisitesView = { unlocked: false, missing: [] };

export function buildStaleSnapshot(input: {
  readonly hostId: string;
  readonly hosts: readonly HostStatusView[];
  readonly repos: readonly RepoOptionView[];
  readonly selectedRepo: string | null;
  readonly protocolNotice: string;
  readonly cliMissing: boolean;
  readonly cliVersion?: string | null;
  readonly pluginVersion?: string;
  readonly latestCliVersion?: string | null;
  readonly cliUpdateAvailable?: boolean;
  readonly cliCanUpgrade?: boolean;
  readonly liveEvents?: boolean;
  readonly localCliPath: string | null;
  readonly discoverySummary: string;
  readonly refreshedAt: string;
}): CockpitSnapshot {
  return {
    hostId: input.hostId,
    hosts: input.hosts,
    repos: input.repos,
    selectedRepo: input.selectedRepo,
    repoInitialized: false,
    configLoaded: false,
    protocolCompatible: false,
    protocolNotice: input.protocolNotice,
    defenseTier: "detect",
    defenseDetail: EMPTY_DEFENSE,
    afkPrerequisites: EMPTY_AFK,
    presenceMode: "online",
    presenceExpiresAt: null,
    paused: false,
    overnightWindow: { enabled: true, start: "23:00", end: "09:00", timezone: "UTC", progressPct: 0 },
    roleChains: { reviewer: EMPTY_CHAIN, oracle: EMPTY_CHAIN },
    availableModels: [],
    firstRoundPassRate7d: 0,
    unauditedMergedCount: 0,
    ketchupBanner: { mergedPrs: 0, delegatedDecisions: 0, pendingEscalations: 0 },
    pendingEscalations: [],
    activeRuns: [],
    recentRuns: [],
    cliMissing: input.cliMissing,
    ...(input.cliVersion !== undefined ? { cliVersion: input.cliVersion } : {}),
    ...(input.pluginVersion !== undefined ? { pluginVersion: input.pluginVersion } : {}),
    ...(input.latestCliVersion !== undefined ? { latestCliVersion: input.latestCliVersion } : {}),
    ...(input.cliUpdateAvailable !== undefined ? { cliUpdateAvailable: input.cliUpdateAvailable } : {}),
    ...(input.cliCanUpgrade !== undefined ? { cliCanUpgrade: input.cliCanUpgrade } : {}),
    liveEvents: input.liveEvents ?? false,
    localCliPath: input.localCliPath,
    discoverySummary: input.discoverySummary,
    refreshedAt: input.refreshedAt,
  };
}

export function buildLiveSnapshot(input: {
  readonly hostId: string;
  readonly hosts: readonly HostStatusView[];
  readonly repos: readonly RepoOptionView[];
  readonly selectedRepo: string | null;
  readonly configLoaded?: boolean;
  readonly compatible: boolean;
  readonly protocolNotice: string | null;
  readonly configShowData: Record<string, unknown>;
  readonly fallbackRuns: readonly Record<string, unknown>[];
  readonly cliVersion?: string | null;
  readonly pluginVersion?: string;
  readonly latestCliVersion?: string | null;
  readonly cliUpdateAvailable?: boolean;
  readonly cliCanUpgrade?: boolean;
  readonly liveEvents?: boolean;
  readonly localCliPath: string | null;
  readonly discoverySummary: string;
  readonly refreshedAt: string;
}): CockpitSnapshot {
  const d = input.configShowData;
  const cfg = (d["config"] as Record<string, unknown> | undefined) ?? {};
  const modelsObj = (cfg["models"] as Record<string, unknown> | undefined) ?? {};
  type RawTarget = { agent?: string; model?: string; effort?: string };
  const rolesObj = (modelsObj["roles"] as Record<string, RawTarget & { crossFamily?: boolean; fallbacks?: RawTarget[] }> | undefined) ?? {};
  const winObj = (cfg["overnightWindow"] as { enabled?: boolean; start?: string; end?: string } | undefined) ?? {};
  const tzVal = typeof cfg["timezone"] === "string" && cfg["timezone"].trim() ? cfg["timezone"].trim() : "UTC";
  const defObj = (d["defense"] as Record<string, unknown> | undefined) ?? {};
  const afkObj = (d["afkPrerequisites"] as { unlocked?: boolean; missing?: string[] } | undefined) ?? {};
  const presObj = (d["presence"] as {
    mode?: "online" | "resting";
    source?: "manual_override" | "afk_autopilot" | "overnight_window" | "default_online";
    expiresAt?: string | null;
  } | undefined) ?? {};
  const ketObj = (d["ketchup"] as { mergedPrs?: number; delegatedDecisions?: number; pendingEscalations?: number } | undefined) ?? {};
  const runs = (d["runs"] as Array<Record<string, unknown>> | undefined) ?? input.fallbackRuns;
  const availableModels = ((d["discoveredModels"] as ModelOptionView[] | undefined) ?? []).filter(
    (m) => m && typeof m.id === "string",
  );
  const toChain = (r?: RawTarget & { crossFamily?: boolean; fallbacks?: RawTarget[] }): RoleChainView => ({
    crossFamily: r?.crossFamily ?? true,
    chain: (r ? [r, ...(r.fallbacks ?? [])] : [])
      .filter((t) => t.agent && t.model)
      .map((t) => ({ agent: t.agent!, model: t.model!, ...(t.effort ? { effort: t.effort as NonNullable<RoleChainView["chain"][number]["effort"]> } : {}) })),
  });

  const nowMs = Date.parse(input.refreshedAt);
  const activeRuns = runs
    .filter((r) => r["status"] === "running" || r["status"] === "settling")
    .map((r) => ({
      runId: String(r["run_id"] ?? ""),
      role: (r["gate"] === "decision"
        ? "Oracle"
        : r["gate"] === "arbitration"
          ? "Arbitrator"
          : r["gate"] === "plan-review"
            ? "Planner"
            : "Reviewer") as ActiveRunView["role"],
      gateLabel: `${String(r["gate"] ?? "release-qa")} R${String(r["round"] ?? 1)}`,
      agentModel: "auto",
      crossVendor: true,
      elapsedSec: typeof r["created_at"] === "string" && Number.isFinite(nowMs) ? Math.max(0, Math.round((nowMs - Date.parse(r["created_at"])) / 1000)) || 0 : 0,
      ...(typeof r["created_at"] === "string" && r["created_at"] ? { startedAt: r["created_at"] } : {}),
      ...(typeof r["updated_at"] === "string" && r["updated_at"] ? { updatedAt: r["updated_at"] } : {}),
      terminalId: null,
      workspaceId: null,
      ...(typeof r["branch"] === "string" && r["branch"] ? { branch: r["branch"] } : {}),
      repo: String(r["repo"] ?? ""),
    }));
  const candidateRuns: EscalationCandidateRun[] = runs.map((r) => ({
    run_id: String(r["run_id"] ?? ""),
    repo: String(r["repo"] ?? ""),
    branch: typeof r["branch"] === "string" ? r["branch"] : "",
    head_sha: typeof r["head_sha"] === "string" ? r["head_sha"] : "",
    gate: String(r["gate"] ?? "release-qa"),
    status: String(r["status"] ?? "unknown"),
    decision: typeof r["decision"] === "string" ? r["decision"] : null,
    updated_at: String(r["updated_at"] ?? ""),
    ...(typeof r["created_at"] === "string" ? { created_at: r["created_at"] } : {}),
    ...(typeof r["created_seq"] === "number" ? { created_seq: r["created_seq"] } : {}),
    ...(typeof r["author_session_id"] === "string" ? { author_session_id: r["author_session_id"] } : {}),
    ...(r["superseded"] === true ? { superseded: true } : {}),
    ...(typeof r["superseded_reason"] === "string" ? { superseded_reason: r["superseded_reason"] as EscalationSupersedeReason } : {}),
    ...(typeof r["escalation_reason"] === "string" ? { escalation_reason: r["escalation_reason"] } : {}),
  }));
  const escalationEval = evaluateEscalations(candidateRuns);
  const pendingEscalations: PendingEscalationView[] = escalationEval.active.map((e) => ({
    id: e.runId,
    repo: e.repo,
    tier: e.tier,
    summary: e.reason,
    runId: e.runId,
    orchestrationTaskId: null,
    ...(e.branch ? { branch: e.branch } : {}),
    ...(e.headSha ? { headSha: e.headSha } : {}),
    gate: e.gate,
    ...(e.updatedAt ? { updatedAt: e.updatedAt } : {}),
    ...(e.authorSessionId ? { authorSessionId: e.authorSessionId } : {}),
    workspaceId: null,
    terminalId: null,
  }));
  const recentRuns: RecentRunView[] = [...runs]
    .sort((a, b) => String(b["updated_at"] ?? "").localeCompare(String(a["updated_at"] ?? "")))
    .slice(0, 12)
    .map((r) => ({
      runId: String(r["run_id"] ?? ""),
      repo: String(r["repo"] ?? "repo"),
      gate: String(r["gate"] ?? "release-qa"),
      decision: String(r["decision"] ?? r["status"] ?? "unknown"),
      status: String(r["status"] ?? "unknown"),
      updatedAt: String(r["updated_at"] ?? ""),
      ...(typeof r["branch"] === "string" && r["branch"] ? { branch: r["branch"] } : {}),
      ...(typeof r["head_sha"] === "string" && r["head_sha"] ? { headSha: r["head_sha"] } : {}),
      ...(typeof r["round"] === "number" ? { round: r["round"] } : {}),
      ...(typeof r["created_at"] === "string" ? { startedAt: r["created_at"] } : {}),
      ...(typeof r["agent"] === "string" ? { agent: r["agent"] } : {}),
      ...(typeof r["model"] === "string" ? { model: r["model"] } : typeof r["model_family"] === "string" ? { model: r["model_family"] } : {}),
      ...(typeof r["tokens"] === "number" ? { tokens: r["tokens"] } : {}),
      ...(typeof r["duration_ms"] === "number" ? { durationMs: r["duration_ms"] } : {}),
      ...(typeof r["findings"] === "number" ? { findings: r["findings"] } : {}),
    }));

  return {
    hostId: input.hostId,
    hosts: input.hosts,
    repos: input.repos,
    selectedRepo:
      input.repos.length === 0
        ? null
        : (input.selectedRepo ?? (typeof d["repoRoot"] === "string" ? d["repoRoot"] : null)),
    repoSlug: typeof d["repoSlug"] === "string" ? d["repoSlug"] : null,
    repoInitialized: Boolean(d["initialized"]),
    configLoaded: input.configLoaded ?? true,
    protocolCompatible: input.compatible,
    protocolNotice: input.protocolNotice,
    defenseTier: (defObj["defenseTier"] as DefenseTier | undefined) ?? "detect",
    defenseDetail: {
      prePushHookInstalled: Boolean(defObj["prePushHookInstalled"]),
      keyExists: Boolean(defObj["keyExists"]),
      keyModeOk: Boolean(defObj["keyModeOk"]),
      forgeType: String(defObj["forgeType"] ?? "auto"),
      forgeTokenPresent: Boolean(defObj["forgeTokenPresent"]),
    },
    afkPrerequisites: { unlocked: Boolean(afkObj.unlocked), missing: afkObj.missing ?? [] },
    presenceMode: presObj.mode ?? "online",
    ...(presObj.source ? { presenceSource: presObj.source } : {}),
    presenceExpiresAt: presObj.expiresAt ?? null,
    paused: Boolean(d["paused"]),
    overnightWindow: {
      enabled: winObj.enabled !== false,
      start: winObj.start ?? "23:00",
      end: winObj.end ?? "09:00",
      timezone: tzVal,
      progressPct: 0,
    },
    roleChains: { reviewer: toChain(rolesObj["reviewer"]), oracle: toChain(rolesObj["oracle"]) },
    availableModels,
    firstRoundPassRate7d: typeof d["firstRoundPassRate7d"] === "number" ? d["firstRoundPassRate7d"] : 0,
    unauditedMergedCount: typeof d["unauditedMergedCount"] === "number" ? d["unauditedMergedCount"] : 0,
    ketchupBanner: {
      mergedPrs: ketObj.mergedPrs ?? 0,
      delegatedDecisions: ketObj.delegatedDecisions ?? 0,
      pendingEscalations: runs.length > 0 ? pendingEscalations.length : (ketObj.pendingEscalations ?? pendingEscalations.length),
    },
    pendingEscalations,
    activeRuns,
    recentRuns,
    cliMissing: false,
    ...(input.cliVersion !== undefined ? { cliVersion: input.cliVersion } : {}),
    ...(input.pluginVersion !== undefined ? { pluginVersion: input.pluginVersion } : {}),
    ...(input.latestCliVersion !== undefined ? { latestCliVersion: input.latestCliVersion } : {}),
    ...(input.cliUpdateAvailable !== undefined ? { cliUpdateAvailable: input.cliUpdateAvailable } : {}),
    ...(input.cliCanUpgrade !== undefined ? { cliCanUpgrade: input.cliCanUpgrade } : {}),
    liveEvents: input.liveEvents ?? false,
    localCliPath: input.localCliPath,
    discoverySummary: input.discoverySummary,
    refreshedAt: input.refreshedAt,
  };
}

export interface OrcaAgentView { readonly terminalId: string | null; readonly agent: string | null; readonly state: string }

export interface OrcaRunContext {
  /** Orca workspaces on the snapshot's host. */
  readonly workspaces: readonly {
    readonly id: string;
    readonly path: string;
    readonly branch?: string | null;
    readonly project?: string | null;
    readonly repoSlug?: string | null;
  }[];
  readonly agentsByWorkspace: ReadonlyMap<string, readonly OrcaAgentView[]>;
  readonly sessions: readonly { readonly workspaceId: string | null; readonly createdAt: number | null; readonly updatedAt: number; readonly messageCount: number; readonly totalTokens: number }[];
}

/** The one Orca workspace a run belongs to: same branch, verified against repo identity when repo is known. */
export function matchRunWorkspace(ctx: OrcaRunContext, repo: string, branch: string | undefined): string | null {
  if (!branch) return null;
  const sameBranch = ctx.workspaces.filter((w) => w.branch === branch);
  if (sameBranch.length === 0) return null;
  const name = repo.trim() ? repo.split("/").pop()!.toLowerCase() : "";
  if (!name) return sameBranch.length === 1 ? sameBranch[0]!.id : null;
  const named = sameBranch.filter((w) => {
    const project = (w.project ?? "").trim().toLowerCase();
    if (project) return project === name;
    const parts = w.path.replace(/[\\/]+$/, "").split(/[\\/]/).filter(Boolean).map((p) => p.toLowerCase());
    return parts.at(-1) === name || parts.at(-2) === name;
  });
  return named.length === 1 ? named[0]!.id : null;
}

/** Strict repo+branch match for interactive escalation handoff: requires verified owner/repo identity, never local folder names. */
export function matchEscalationWorkspace(ctx: OrcaRunContext, repo: string, branch: string | undefined): string | null {
  if (!branch || branch === "HEAD") return null;
  const sameBranch = ctx.workspaces.filter((w) => w.branch === branch);
  if (sameBranch.length === 0) return null;
  const slug = repo.trim().toLowerCase();
  if (!slug) return null;
  if (!slug.includes("/")) return matchRunWorkspace(ctx, repo, branch);
  const verified = sameBranch.filter((w) => {
    const wsSlug = (w.repoSlug ?? "").trim().toLowerCase();
    if (wsSlug) return wsSlug === slug;
    const project = (w.project ?? "").trim().toLowerCase();
    return project.includes("/") && project === slug;
  });
  return verified.length === 1 ? verified[0]!.id : null;
}

/** Fill what only Orca knows: the coding agent behind an active run, and the coding sessions' usage behind a finished one. */
export function attachOrcaContext(snap: CockpitSnapshot, ctx: OrcaRunContext): CockpitSnapshot {
  const wsById = new Map(ctx.workspaces.map((w) => [w.id, w]));
  const projectDisplayFor = (repo: string | undefined, wsId: string | null): string | undefined => {
    if (!wsId) return undefined;
    const project = (wsById.get(wsId)?.project ?? "").trim();
    if (!project) return undefined;
    const raw = (repo ?? "").trim();
    if (!raw || raw.startsWith("local/") || !raw.includes("/")) return project;
    return undefined;
  };
  const activeRuns = snap.activeRuns.map((run) => {
    const wsId = matchRunWorkspace(ctx, run.repo ?? "", run.branch);
    if (!wsId) return run;
    const agents = ctx.agentsByWorkspace.get(wsId) ?? [];
    const agent = agents.find((a) => a.state === "working") ?? agents[0];
    const repoDisplay = projectDisplayFor(run.repo, wsId);
    return {
      ...run,
      workspaceId: wsId,
      ...(repoDisplay ? { repoDisplay } : {}),
      ...(agent ? { terminalId: agent.terminalId, ...(agent.agent ? { authorAgent: agent.agent } : {}), authorState: agent.state } : {}),
    };
  });
  const recentRuns = snap.recentRuns.map((run) => {
    const wsId = matchRunWorkspace(ctx, run.repo, run.branch);
    const repoDisplay = projectDisplayFor(run.repo, wsId);
    const endMs = Date.parse(run.updatedAt);
    const sessions = wsId ? ctx.sessions.filter((s) => s.workspaceId === wsId && (!Number.isFinite(endMs) || (s.createdAt ?? s.updatedAt) <= endMs)) : [];
    if (sessions.length === 0 && !repoDisplay) return run;
    return {
      ...run,
      ...(repoDisplay ? { repoDisplay } : {}),
      ...(sessions.length > 0
        ? {
            authorTokens: sessions.reduce((n, s) => n + s.totalTokens, 0),
            authorMessages: sessions.reduce((n, s) => n + s.messageCount, 0),
            authorSessions: sessions.length,
          }
        : {}),
    };
  });
  const pendingEscalations = snap.pendingEscalations.map((esc) => {
    const wsId = matchEscalationWorkspace(ctx, esc.repo, esc.branch);
    if (!wsId) return { ...esc, workspaceId: null, terminalId: null };
    const agents = ctx.agentsByWorkspace.get(wsId) ?? [];
    // Only bind a terminal when unambiguous (single agent in the verified repo workspace); otherwise open the workspace safely.
    const agent = agents.length === 1 ? agents[0] : undefined;
    return {
      ...esc,
      workspaceId: wsId,
      ...(agent ? { terminalId: agent.terminalId, ...(agent.agent ? { authorAgent: agent.agent } : {}), authorState: agent.state } : { terminalId: null }),
    };
  });
  return { ...snap, activeRuns, pendingEscalations, recentRuns };
}
