import type { DefenseTier } from "../../kernel/ports.js";
import type {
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
    paused: false,
    overnightWindow: { start: "23:00", end: "09:00", progressPct: 0 },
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
  readonly localCliPath: string | null;
  readonly discoverySummary: string;
  readonly refreshedAt: string;
}): CockpitSnapshot {
  const d = input.configShowData;
  const cfg = (d["config"] as Record<string, unknown> | undefined) ?? {};
  const modelsObj = (cfg["models"] as Record<string, unknown> | undefined) ?? {};
  type RawTarget = { agent?: string; model?: string; effort?: string };
  const rolesObj = (modelsObj["roles"] as Record<string, RawTarget & { crossFamily?: boolean; fallbacks?: RawTarget[] }> | undefined) ?? {};
  const winObj = (cfg["overnightWindow"] as { start?: string; end?: string } | undefined) ?? {};
  const defObj = (d["defense"] as Record<string, unknown> | undefined) ?? {};
  const afkObj = (d["afkPrerequisites"] as { unlocked?: boolean; missing?: string[] } | undefined) ?? {};
  const presObj = (d["presence"] as { mode?: "online" | "resting" } | undefined) ?? {};
  const ketObj = (d["ketchup"] as { mergedPrs?: number; delegatedDecisions?: number; pendingEscalations?: number } | undefined) ?? {};
  const runs = (d["runs"] as Array<Record<string, unknown>> | undefined) ?? input.fallbackRuns;
  const availableModels = ((d["discoveredModels"] as ModelOptionView[] | undefined) ?? []).filter(
    (m) => m && typeof m.id === "string",
  );
  const toChain = (r?: RawTarget & { crossFamily?: boolean; fallbacks?: RawTarget[] }): RoleChainView => ({
    crossFamily: r?.crossFamily ?? true,
    chain: (r ? [r, ...(r.fallbacks ?? [])] : [])
      .filter((t) => t.agent && t.model)
      .map((t) => ({ agent: t.agent!, model: t.model!, effort: (t.effort as RoleChainView["chain"][number]["effort"] | undefined) ?? "medium" })),
  });

  const activeRuns = runs
    .filter((r) => r["status"] === "running" || r["status"] === "settling")
    .map((r) => ({
      runId: String(r["run_id"] ?? ""),
      role: (r["gate"] === "decision" ? "Oracle" : "Reviewer") as "Oracle" | "Reviewer",
      gateLabel: `${String(r["gate"] ?? "release-qa")} R${String(r["round"] ?? 1)}`,
      agentModel: "auto",
      crossVendor: true,
      elapsedSec: 0,
      terminalId: null,
      workspaceId: null,
    }));
  const pendingEscalations: PendingEscalationView[] = runs
    .filter((r) => r["status"] === "escalated" || r["decision"] === "ESCALATE_HUMAN")
    .map((r) => ({
      id: String(r["run_id"] ?? ""),
      repo: String(r["repo"] ?? "repo"),
      tier: "L2" as const,
      summary: `Needs human decision (${String(r["gate"] ?? "gate")})`,
      runId: String(r["run_id"] ?? ""),
      orchestrationTaskId: null,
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
    }));

  return {
    hostId: input.hostId,
    hosts: input.hosts,
    repos: input.repos,
    selectedRepo:
      input.repos.length === 0
        ? null
        : (input.selectedRepo ?? (typeof d["repoRoot"] === "string" ? d["repoRoot"] : null)),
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
    paused: Boolean(d["paused"]),
    overnightWindow: { start: winObj.start ?? "23:00", end: winObj.end ?? "09:00", progressPct: 0 },
    roleChains: { reviewer: toChain(rolesObj["reviewer"]), oracle: toChain(rolesObj["oracle"]) },
    availableModels,
    firstRoundPassRate7d: typeof d["firstRoundPassRate7d"] === "number" ? d["firstRoundPassRate7d"] : 0,
    unauditedMergedCount: typeof d["unauditedMergedCount"] === "number" ? d["unauditedMergedCount"] : 0,
    ketchupBanner: {
      mergedPrs: ketObj.mergedPrs ?? 0,
      delegatedDecisions: ketObj.delegatedDecisions ?? 0,
      pendingEscalations: ketObj.pendingEscalations ?? pendingEscalations.length,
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
    localCliPath: input.localCliPath,
    discoverySummary: input.discoverySummary,
    refreshedAt: input.refreshedAt,
  };
}
