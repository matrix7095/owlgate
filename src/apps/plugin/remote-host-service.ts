import { extractRoundRiskDetails } from "../../kernel/round-outcome.js";
import { parseCodexTrustReceipt, type AgentSkillState, type CodexTrustReceipt, type GuidanceAgentState, type GuidanceAgentStatus, type GuidanceStatusPayload } from "../../kernel/guidance.js";
import { isValidDelegationRouteState, type ActiveDelegationLeaseView, type DelegationScriptProbeResult } from "../../kernel/delegation.js";
import { isPlainObject as isPlainObj } from "../../kernel/utils.js";
import { DEFAULT_WORKTREE_BADGE_CONFIG, isWorktreeBadgeStyle, type WorktreeBadgeStyle } from "../../kernel/worktree-badge.js";
import type { OrcaAgentQuotaSnapshot } from "../../ports/orca.js";
import type { DelegationDecisionRecord } from "../../ports/store.js";
import {
  canOverlapPairedStatus, compareSemver, installCliOnPairedEnv, listPairedEnvReposWithMetaAsync, normalizeVersion, normRepoPathKey, PLUGIN_VERSION, reconcileActiveRepoIntoProjects, runBatchConfigPathOnPairedEnv, runCliOnPairedEnv,
  type HostApiBridge, type PairedEnvWorktreeEntry, type RemoteCliResult, type RemoteExecDiag, type RepoOptionView,
} from "./orca-env.js";
import { DEFAULT_LOCALE, m, type SupportedLocale } from "./i18n/index.js";
import { mergeScopedPolicyOverlays, parsePolicyObject, type PolicyScope } from "./policy-scope-store.js";
import { cleanPolicyFieldSources } from "./policy-utils.js";
import { resolveBlockerCounts } from "../shared/pipeline-view.js";
import { PANEL_STATUS_ARGS } from "../shared/panel-status.js";
import { readStatusSnapshot } from "../shared/status-snapshot.js";
import {
  emptyPolicySummary, policyHasRepoOverride,
  type DelegationSnapshotView, type FindingView, type HostOptionView, type PipelineGroupState, type PipelineStepRiskView, type PipelineStepRulingView, type PipelineStepView, type PolicyConflictKind,
  type PolicySavePatch, type PolicySummaryView, type PolicyTestView, type RubricCatalogItemView, type StepVerdict, type V1DelegationTestScriptResponse, type V1PanelSnapshot, type WorktreeDiffSummaryView, type WorktreePipelineView,
} from "./v1-panel-service.js";

const REMOTE_ROOT_PROBE_TTL_MS = 5 * 60 * 1000;
const remoteTargetConflictMsg = (locale?: SupportedLocale) => m.worker_target_conflict({}, { locale: locale ?? DEFAULT_LOCALE });
const VALID_GUIDANCE_STATES = new Set<GuidanceAgentState>(["active", "paused_by_switch", "not_installed", "partial", "needs_trust", "disabled_by_user", "unsupported"]);
const VALID_STEP_VERDICTS = new Set<StepVerdict>(["running", "block", "pass", "approve", "revise", "decided", "ruled", "skipped", "human", "error", "tampered"]);
const VALID_PIPELINE_STATES = new Set<PipelineGroupState>(["running", "pass", "blocked", "human", "idle"]);

export interface RemoteHostOps {
  readonly runRemote?: (envName: string, args: readonly string[]) => Promise<RemoteCliResult>;
  readonly probeRepoRoots?: (envName: string, paths: readonly string[]) => Promise<ReadonlyMap<string, RemoteCliResult> | null>;
  readonly listRepos?: (envName: string) => Promise<readonly RepoOptionView[]>;
  readonly listWorktrees?: (envName: string, opts?: { readonly force?: boolean }) => Promise<readonly PairedEnvWorktreeEntry[]>;
  readonly installCli?: (envName: string) => Promise<{ readonly ok: boolean; readonly message: string }>;
  readonly orcaBin?: string;
  readonly hostApi?: HostApiBridge; readonly resolveEnvId?: (envName: string) => string | null; readonly resolveRuntimeId?: (envName: string) => string | null;
  readonly watch?: (name: string, root: string) => (() => void) | undefined;
  readonly onExecDiag?: (diag: RemoteExecDiag) => void;
  readonly onDiag?: (level: "info" | "warn" | "error", event: string, hostId: string, detail: string) => void;
  readonly onWorktrees?: (envName: string, worktrees: readonly PairedEnvWorktreeEntry[]) => void;
  readonly locale?: SupportedLocale;
}
export interface RemoteConfigMutationResult {
  readonly ok: boolean; readonly conflict?: boolean; readonly conflictKind?: PolicyConflictKind; readonly error?: string;
  readonly hash?: string | null; readonly globalHash?: string | null; readonly repoHash?: string | null;
  readonly path?: string | null; readonly globalPath?: string | null; readonly repoPath?: string | null; readonly policy?: unknown;
}

const remoteRootProbeCache = new Map<string, { readonly valid: boolean; readonly atMs: number }>();
export function clearRemoteRootProbeCache(): void { remoteRootProbeCache.clear(); }

export function defaultRunRemote(ops?: RemoteHostOps): (envName: string, args: readonly string[]) => Promise<RemoteCliResult> {
  return ops?.runRemote ?? ((e, a) => runCliOnPairedEnv(e, a, {
    ...(ops?.watch ? { watch: ops.watch } : {}),
    ...(ops?.hostApi ? { hostApi: ops.hostApi } : {}), ...(ops?.resolveEnvId ? { envId: ops.resolveEnvId(e) } : {}),
    ...(ops?.resolveRuntimeId ? { runtimeId: ops.resolveRuntimeId(e) } : {}), ...(ops?.onExecDiag ? { onExecDiag: ops.onExecDiag } : {}),
    ...(ops?.onDiag ? { onDiag: (level, detail) => ops.onDiag!(level, "remote.transport", `env:${e}`, detail) } : {}),
    ...(ops?.onWorktrees ? { onWorktrees: ops.onWorktrees } : {}),
  }));
}

const asStr = (v: unknown): string | null => (typeof v === "string" && v.trim().length > 0 ? v : null);
const asNumOrNull = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const asCount = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? Math.max(0, Math.round(v)) : 0);
const mapObjList = <T,>(raw: unknown, fn: (r: Record<string, unknown>) => T | null): T[] =>
  (Array.isArray(raw) ? raw : []).filter(isPlainObj).map(fn).filter((x): x is T => x !== null);
const strArr = (v: unknown): readonly string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.length > 0) : []);
const isPolicyConflict = (res: RemoteCliResult): boolean => res.output?.error?.code === "POLICY_CONFLICT" || Boolean(res.error?.includes("POLICY_CONFLICT"));
const isStrictSubdirOf = (child: string, parent: string): boolean => {
  const [nc, np] = [normRepoPathKey(child), normRepoPathKey(parent)];
  return Boolean(nc && np) && nc !== np && (nc.startsWith(`${np}/`) || nc.startsWith(`${np}\\`));
};
const policyRepoPathOf = (p: PolicySummaryView | null | undefined): string | null => p?.layers?.repo ?? (p?.source === "repo" ? p.path : null);
const matchesHiddenPolicyPath = (policyPath: string | null, hiddenSet: ReadonlySet<string>): boolean => {
  const normPol = policyPath ? normRepoPathKey(policyPath) : "";
  return Boolean(normPol) && Array.from(hiddenSet).some((h) => normPol === normRepoPathKey(`${h}/.owlgate/policy.yaml`));
};

function mapRemoteFinding(raw: Record<string, unknown>): FindingView | null {
  const [id, claim] = [asStr(raw["id"]), asStr(raw["claim"])];
  if (!id || !claim) return null;
  const caseId = asStr(raw["caseId"]);
  return {
    ...(caseId ? { caseId } : {}), id, claim,
    severity: raw["severity"] === "blocker" || raw["severity"] === "minor" ? raw["severity"] : "major",
    file: asStr(raw["file"]), line: asNumOrNull(raw["line"]), acceptanceCriteria: asStr(raw["acceptanceCriteria"]),
    evidence: asStr(raw["evidence"]), repro: asStr(raw["repro"]),
    status: raw["status"] === "resolved" || raw["status"] === "overruled" || raw["status"] === "upheld" ? raw["status"] : "open",
    firstRound: asNumOrNull(raw["firstRound"]) ?? 1, lastRound: asNumOrNull(raw["lastRound"]) ?? 1,
    dispute: asStr(raw["dispute"]), rulingReason: asStr(raw["rulingReason"]),
  };
}

function parseRemoteStepRisk(raw: unknown): PipelineStepRiskView | undefined {
  if (!isPlainObj(raw)) return undefined;
  const parsed = extractRoundRiskDetails({
    risk: raw["tier"] ?? raw["risk"],
    reviewBlocking: raw["reviewBlocking"] ?? raw["review_blocking"],
    riskRuleIds: raw["ruleIds"] ?? raw["riskRuleIds"] ?? raw["matchedRuleIds"] ?? raw["matched_rule_ids"],
    riskReasons: raw["reasons"] ?? raw["riskReasons"] ?? raw["risk_reasons"],
    matchedFiles: raw["matchedFiles"] ?? raw["matched_files"],
    riskMatches: raw["matches"] ?? raw["riskMatches"] ?? raw["risk_matches"],
  });
  return parsed ?? undefined;
}

function mapRemotePipelineStep(raw: Record<string, unknown>): PipelineStepView | null {
  const [key, caseId] = [asStr(raw["key"]), asStr(raw["caseId"])];
  if (!key || !caseId) return null;
  const role: "reviewer" | "oracle" = raw["role"] === "oracle" ? "oracle" : "reviewer";
  const vRaw = asStr(raw["verdict"]) as StepVerdict | null;
  const trig = isPlainObj(raw["trigger"]) ? raw["trigger"] : {};
  const rulings = mapObjList<PipelineStepRulingView>(raw["rulings"], (r) => {
    const findingId = asStr(r["findingId"]) ?? asStr(r["finding_id"]);
    return findingId ? { findingId, ruling: asStr(r["ruling"]) ?? "", reason: asStr(r["reason"]) ?? "" } : null;
  });
  const [ruledIds, remaining, targetCaseId, round] = [strArr(raw["ruledFindingIds"]), strArr(raw["remaining"]), asStr(raw["targetCaseId"]), asNumOrNull(raw["round"]) ?? 1];
  const attention = raw["role"] === "reviewer" && raw["kind"] === "review" && vRaw === "human" ? raw["attention"] : null;
  const risk = parseRemoteStepRisk(raw["risk"]);
  return {
    ...(attention === "reviewer_question" || attention === "invalid_conclusion" ? { attention } : {}),
    key, caseId, role, round, kind: asStr(raw["kind"]) ?? (role === "reviewer" ? "review" : "plan"),
    label: asStr(raw["label"]) ?? (role === "reviewer" ? `Review R${round}` : "Plan"),
    agent: asStr(raw["agent"]), model: asStr(raw["model"]), effort: asStr(raw["effort"]), family: asStr(raw["family"]),
    startedAt: asStr(raw["startedAt"]) ?? "", endedAt: asStr(raw["endedAt"]), durationMs: asNumOrNull(raw["durationMs"]), tokens: asNumOrNull(raw["tokens"]),
    verdict: vRaw && VALID_STEP_VERDICTS.has(vRaw) ? vRaw : "block", conclusion: asStr(raw["conclusion"]), summary: asStr(raw["summary"]),
    trigger: { kind: asStr(trig["kind"]) ?? "manual", ruleIndex: asNumOrNull(trig["ruleIndex"]), reason: asStr(trig["reason"]) ?? "", headSha: asStr(trig["headSha"]) },
    raised: strArr(raw["raised"]), resolved: strArr(raw["resolved"]), ...(remaining.length > 0 ? { remaining } : {}),
    ...(targetCaseId ? { targetCaseId } : {}), ...(ruledIds.length > 0 ? { ruledFindingIds: ruledIds } : {}), ...(rulings.length > 0 ? { rulings } : {}),
    ...(risk ? { risk } : {}),
    ...(vRaw === "running" && typeof raw["unconfirmedSince"] === "string" && Number.isFinite(Date.parse(raw["unconfirmedSince"]))
      ? { unconfirmedSince: raw["unconfirmedSince"] } : {}),
    sessionId: asStr(raw["sessionId"]), terminalHandle: asStr(raw["terminalHandle"]), sessionAlive: raw["sessionAlive"] === true,
  };
}

function mapRemotePipeline(raw: Record<string, unknown>): WorktreePipelineView | null {
  const worktreePath = asStr(raw["worktreePath"]);
  if (!worktreePath) return null;
  const sRaw = asStr(raw["state"]) as PipelineGroupState | null;
  const tot = isPlainObj(raw["totals"]) ? raw["totals"] : {};
  const steps = mapObjList(raw["steps"], mapRemotePipelineStep);
  const findings = mapObjList(raw["findings"], mapRemoteFinding);
  const baseTotals = {
    durationMs: asNumOrNull(tot["durationMs"]), tokens: asNumOrNull(tot["tokens"]),
    findings: asNumOrNull(tot["findings"]) ?? findings.length,
    resolved: asNumOrNull(tot["resolved"]) ?? 0,
    open: asNumOrNull(tot["open"]) ?? 0,
    ...(typeof tot["blockers"] === "number" && Number.isFinite(tot["blockers"]) ? {
      blockers: asCount(tot["blockers"]),
      blockersResolved: asCount(tot["blockersResolved"]),
      blockersOpen: asCount(tot["blockersOpen"]),
      advisories: asCount(tot["advisories"]),
    } : {}),
  };
  const bc = resolveBlockerCounts(baseTotals, findings, steps);
  return {
    worktreePath, repo: asStr(raw["repo"]) ?? "", branch: asStr(raw["branch"]), updatedAt: asStr(raw["updatedAt"]) ?? "",
    state: sRaw && VALID_PIPELINE_STATES.has(sRaw) ? sRaw : "idle",
    totals: { ...baseTotals, blockers: bc.blockers, blockersResolved: bc.resolved, blockersOpen: bc.open, advisories: bc.advisories },
    steps, findings,
  };
}

const parsePolicyLayers = (raw: unknown): { readonly global?: string | null; readonly repo?: string | null } | undefined => {
  if (!isPlainObj(raw)) return undefined;
  const global = typeof raw["global"] === "string" || raw["global"] === null ? (raw["global"] as string | null) : undefined;
  const repo = typeof raw["repo"] === "string" || raw["repo"] === null ? (raw["repo"] as string | null) : undefined;
  return global === undefined && repo === undefined ? undefined : { ...(global !== undefined ? { global } : {}), ...(repo !== undefined ? { repo } : {}) };
};
const parseLayerHashes = (raw: unknown): { readonly global: string | null; readonly repo: string | null } | undefined =>
  isPlainObj(raw) ? { global: typeof raw["global"] === "string" ? raw["global"] : null, repo: typeof raw["repo"] === "string" ? raw["repo"] : null } : undefined;

function parsePolicyPayload(raw: unknown): PolicySummaryView | null {
  if (!isPlainObj(raw)) return null;
  const [path, layers, fieldSources, hashes] = [asStr(raw["path"]) ?? ".owlgate/policy.yaml", parsePolicyLayers(raw["layers"]), cleanPolicyFieldSources(raw["fieldSources"]), parseLayerHashes(raw["hashes"])];
  if (raw["ok"] === false) {
    const errRepoLayer = layers?.repo ?? (raw["source"] === "repo" ? (asStr(raw["path"]) ?? undefined) : undefined);
    const errLayers = errRepoLayer ? { ...(layers ?? {}), repo: errRepoLayer } : layers;
    return { ...emptyPolicySummary("error", path, asStr(raw["error"]) ?? "Policy config error"), ...(errLayers ? { layers: errLayers } : {}), ...(hashes ? { hashes } : {}) };
  }
  const source: "repo" | "global" | "default" = raw["source"] === "repo" ? "repo" : raw["source"] === "global" ? "global" : "default";
  return parsePolicyObject(raw["policy"], source, path, { ...(layers ? { layers } : {}), ...(fieldSources ? { fieldSources } : {}), ...(hashes ? { hashes } : {}) });
}

function parseGlobalPolicyPayload(raw: unknown): PolicySummaryView | null {
  if (!isPlainObj(raw) || raw["scope"] !== "global") return null;
  const globalPath = asStr(raw["path"]) ?? "~/.config/owlgate/policy.yaml";
  const hashes = parseLayerHashes(raw["hashes"]) ?? { global: asStr(raw["hash"]), repo: null };
  if (raw["ok"] === false) return { ...emptyPolicySummary("error", globalPath, asStr(raw["error"]) ?? "Global policy config error"), hashes };
  return mergeScopedPolicyOverlays(isPlainObj(raw["layer"]) ? raw["layer"] : {}, {}, { globalPath, repoPath: null, globalExists: raw["exists"] === true, repoExists: false, hashes });
}

function parseRemoteLease(raw: unknown): ActiveDelegationLeaseView | null {
  if (!isPlainObj(raw)) return null;
  const leaseId = asStr(raw["leaseId"]);
  const expiresAt = asStr(raw["expiresAt"]);
  const scopeType = raw["scopeType"] === "repo" || raw["scopeType"] === "global" ? raw["scopeType"] : null;
  const maxDecisions = typeof raw["maxDecisions"] === "number" && Number.isInteger(raw["maxDecisions"]) && raw["maxDecisions"] >= 1
    ? raw["maxDecisions"]
    : null;
  const usedDecisions = raw["usedDecisions"] === undefined
    ? 0
    : (typeof raw["usedDecisions"] === "number" && Number.isInteger(raw["usedDecisions"]) && raw["usedDecisions"] >= 0 ? raw["usedDecisions"] : null);
  if (!leaseId || !expiresAt || !Number.isFinite(Date.parse(expiresAt)) || !scopeType || maxDecisions === null || usedDecisions === null || usedDecisions > maxDecisions) {
    return null;
  }
  const repo = asStr(raw["repo"]);
  if (scopeType === "repo" && !repo) return null;
  return {
    leaseId,
    scopeType,
    repo: scopeType === "repo" ? repo : null,
    maxDecisions,
    usedDecisions,
    grantedAt: asStr(raw["grantedAt"]) ?? "",
    expiresAt,
  };
}

function mapRemoteDelegation(raw: unknown): DelegationSnapshotView | null {
  if (!isPlainObj(raw) || raw["supported"] === false) return null;
  const presence = raw["presence"] === "online" || raw["presence"] === "resting" ? raw["presence"] : null;
  if (!presence) return null;
  if (raw["enabled"] !== undefined && typeof raw["enabled"] !== "boolean") return null;
  if (raw["pendingDecisions"] !== undefined && !Array.isArray(raw["pendingDecisions"])) return null;
  let activeLease: ActiveDelegationLeaseView | null = null;
  if (raw["activeLease"] !== undefined && raw["activeLease"] !== null) {
    activeLease = parseRemoteLease(raw["activeLease"]);
    if (!activeLease) return null;
  }
  const route = raw["route"];
  if (!isValidDelegationRouteState(presence, route, Boolean(activeLease))) return null;
  const rawProbe = isPlainObj(raw["scriptProbe"]) ? raw["scriptProbe"] : null;
  const scriptProbe: DelegationScriptProbeResult | null = rawProbe
    ? {
      ok: rawProbe["ok"] === true,
      ...(rawProbe["state"] === "online" || rawProbe["state"] === "resting" || rawProbe["state"] === "default" ? { state: rawProbe["state"] } : {}),
      ...(typeof rawProbe["reason"] === "string" || rawProbe["reason"] === null ? { reason: rawProbe["reason"] as string | null } : {}),
      ...(typeof rawProbe["error"] === "string" ? { error: rawProbe["error"] } : {}),
      ...(typeof rawProbe["durationMs"] === "number" ? { durationMs: rawProbe["durationMs"] } : {}),
    }
    : null;
  const mapDecisionList = (rawList: unknown): DelegationDecisionRecord[] =>
    Array.isArray(rawList)
      ? rawList.filter(isPlainObj).map((d) => ({
        caseId: asStr(d["caseId"]) ?? "",
        leaseId: asStr(d["leaseId"]),
        route: asStr(d["route"]) ?? "lease",
        optionId: asStr(d["optionId"]),
        confidence: asStr(d["confidence"]),
        rationale: asStr(d["rationale"]),
        compensationJson: asStr(d["compensationJson"]),
        reviewStatus: (d["reviewStatus"] === "accepted" || d["reviewStatus"] === "rolled_back" ? d["reviewStatus"] : "pending") as DelegationDecisionRecord["reviewStatus"],
        reviewedAt: asStr(d["reviewedAt"]),
        createdAt: asStr(d["createdAt"]) ?? "",
      })).filter((d) => Boolean(d.caseId))
      : [];
  const pendingDecisions = mapDecisionList(raw["pendingDecisions"]);
  const recentDecisions = Array.isArray(raw["recentDecisions"]) ? mapDecisionList(raw["recentDecisions"]) : undefined;
  const rawReasonParams = isPlainObj(raw["reasonParams"])
    ? Object.fromEntries(Object.entries(raw["reasonParams"]).filter(([, v]) => typeof v === "string" || typeof v === "number")) as Record<string, string | number>
    : null;
  const rawQw = isPlainObj(raw["quietWindow"]) ? raw["quietWindow"] : null;
  const qwStart = rawQw ? asStr(rawQw["start"]) : null;
  const qwEnd = rawQw ? asStr(rawQw["end"]) : null;
  const qwTz = rawQw ? asStr(rawQw["timezone"]) : null;
  const quietWindow = qwStart && qwEnd && qwTz ? { start: qwStart, end: qwEnd, timezone: qwTz } : null;
  const onlineOverrideUntil = asStr(raw["onlineOverrideUntil"]);
  const hasScriptField = raw["script"] === null || typeof raw["script"] === "string";
  const script = hasScriptField ? (raw["script"] === null ? null : asStr(raw["script"])) : undefined;
  return {
    presence,
    route,
    ...(typeof raw["reason"] === "string" ? { reason: raw["reason"] } : {}),
    ...(typeof raw["reasonCode"] === "string" && raw["reasonCode"].trim() ? { reasonCode: raw["reasonCode"].trim() } : {}),
    ...(rawReasonParams && Object.keys(rawReasonParams).length > 0 ? { reasonParams: rawReasonParams } : {}),
    ...(typeof raw["enabled"] === "boolean" ? { enabled: raw["enabled"] } : {}),
    activeLease,
    remainingLeaseMs: asNumOrNull(raw["remainingLeaseMs"]),
    remainingBudget: asNumOrNull(raw["remainingBudget"]),
    ...(onlineOverrideUntil ? { onlineOverrideUntil } : {}),
    ...(quietWindow ? { quietWindow } : {}),
    ...(script !== undefined ? { script } : {}),
    scriptProbe,
    pendingDecisions,
    ...(recentDecisions ? { recentDecisions } : {}),
  };
}

function mapRemoteWorktreeDiff(raw: unknown): WorktreeDiffSummaryView | null {
  if (!isPlainObj(raw)) return null;
  const [worktreePath, scope] = [asStr(raw["worktreePath"]), asStr(raw["scope"])];
  return worktreePath && (scope === "working" || scope === "branch" || scope === "clean")
    ? { worktreePath, scope, files: asCount(raw["files"]), added: asCount(raw["added"]), deleted: asCount(raw["deleted"]) }
    : null;
}

function mapRemoteProjectQualityReport(raw: Record<string, unknown>) {
  const [repo, worktreePath] = [asStr(raw["repo"]), asStr(raw["worktreePath"])];
  if (!repo && !worktreePath) return null;
  const reviewedCases = asCount(raw["reviewedCases"]);
  if (reviewedCases <= 0) return null;
  const avgRaw = raw["averageRounds"];
  const averageRounds = typeof avgRaw === "number" && Number.isFinite(avgRaw) && avgRaw > 0 ? Math.round(avgRaw * 10) / 10 : null;
  return {
    repo: repo ?? "",
    repoRoot: asStr(raw["repoRoot"]),
    worktreePath: worktreePath ?? "",
    worktreePaths: strArr(raw["worktreePaths"]),
    windowDays: asCount(raw["windowDays"]) || 30,
    reviewedCases,
    firstPassCount: asCount(raw["firstPassCount"]),
    averageRounds,
    medianRoundDurationMs: asNumOrNull(raw["medianRoundDurationMs"]),
    multiRoundBlockers: asCount(raw["multiRoundBlockers"]),
    hotspotFiles: mapObjList(raw["hotspotFiles"], (hf) => {
      const file = asStr(hf["file"]);
      return file ? { file, casesCount: asCount(hf["casesCount"]), findingsCount: asCount(hf["findingsCount"]), blockerCount: asCount(hf["blockerCount"]) } : null;
    }),
    rubricStats: mapObjList(raw["rubricStats"], (rs) => {
      const rubricId = asStr(rs["rubricId"]);
      if (!rubricId) return null;
      const total = asCount(rs["total"]);
      const overruled = asCount(rs["overruled"]);
      const rawRate = rs["effectiveFalsePositiveRate"];
      const effectiveFalsePositiveRate = typeof rawRate === "number" && Number.isFinite(rawRate)
        ? rawRate
        : (total > 0 ? overruled / total : 0);
      return { rubricId, total, overruled, effectiveFalsePositiveRate };
    }),
  };
}

function parseRemoteRubricsCatalog(raw: unknown): readonly RubricCatalogItemView[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: RubricCatalogItemView[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const o = item as Record<string, unknown>;
    const id = asStr(o["id"]), ns = asStr(o["namespace"]), desc = asStr(o["description"]), sourcePath = asStr(o["sourcePath"]);
    if (!id || (ns !== "owlgate" && ns !== "user" && ns !== "repo")) continue;
    const roles = Array.isArray(o["roles"]) ? o["roles"].filter((r): r is "reviewer" | "oracle" => r === "reviewer" || r === "oracle") : [];
    const stages = Array.isArray(o["stages"]) ? o["stages"].filter((s): s is "review" | "plan" | "decide" | "arbitrate" => s === "review" || s === "plan" || s === "decide" || s === "arbitrate") : [];
    const paths = Array.isArray(o["paths"]) ? o["paths"].filter((p): p is string => typeof p === "string") : ["**/*"];
    const defEnf = o["defaultEnforcement"] === "off" || o["defaultEnforcement"] === "advisory" || o["defaultEnforcement"] === "blocking" ? o["defaultEnforcement"] : "advisory";
    out.push({
      id, namespace: ns, version: typeof o["version"] === "number" ? o["version"] : 1,
      description: desc ?? "", roles, stages, paths, defaultEnforcement: defEnf,
      estimatedTokens: typeof o["estimatedTokens"] === "number" ? o["estimatedTokens"] : 0,
      sourcePath: sourcePath ?? "", hasPrecheck: o["hasPrecheck"] === true,
      preview: asStr(o["preview"]) ?? "",
    });
  }
  return out;
}

type RemoteStatus = Pick<V1PanelSnapshot, "pipelines" | "projectReports" | "worktreeDiff" | "delegation" | "worktreeBadge" | "rubricsCatalog" | "rubricsWarnings">;
type RemoteStatusReading = { readonly status: RemoteStatus | null; readonly problem: string | null; readonly pluginOutdated?: boolean };

function readRemoteStatus(data: Readonly<Record<string, unknown>>): RemoteStatusReading {
  const reading = readStatusSnapshot(data);
  if (reading.kind === "unversioned") return readUnversionedStatus(data);
  if (reading.kind === "newer") return { status: null, problem: `uses status format ${reading.version}, which this plugin cannot read`, pluginOutdated: true };
  if (reading.kind === "invalid") return { status: null, problem: `sent status data that this plugin cannot read (${reading.path})` };
  const { pipelines, projectReports, worktreeDiff, delegation, worktreeBadge, rubricsCatalog, rubricsWarnings } = reading.snapshot;
  return {
    problem: null,
    status: {
      pipelines, delegation: delegation as DelegationSnapshotView, worktreeBadge,
      ...(projectReports ? { projectReports } : {}), ...(worktreeDiff ? { worktreeDiff } : {}), ...(rubricsCatalog ? { rubricsCatalog } : {}), ...(rubricsWarnings ? { rubricsWarnings } : {}),
    },
  };
}

function readUnversionedStatus(data: Readonly<Record<string, unknown>>): RemoteStatusReading {
  const delegation = mapRemoteDelegation(data["delegation"]), worktreeDiff = mapRemoteWorktreeDiff(data["worktreeDiff"]);
  const missing = [...(Array.isArray(data["pipelines"]) ? [] : ["pipelines"]), ...(delegation ? [] : ["delegation"])];
  const badge = isPlainObj(data["worktreeBadge"]) ? data["worktreeBadge"] : {}, rubricsCatalog = parseRemoteRubricsCatalog(data["rubricsCatalog"]);
  return {
    problem: missing.length > 0 ? `lacks ${missing.join(", ")} data` : null,
    status: {
      pipelines: mapObjList(data["pipelines"], mapRemotePipeline), projectReports: mapObjList(data["projectReports"], mapRemoteProjectQualityReport),
      ...(delegation ? { delegation } : {}), ...(worktreeDiff ? { worktreeDiff } : {}), ...(rubricsCatalog ? { rubricsCatalog } : {}), rubricsWarnings: strArr(data["rubricsWarnings"]),
      worktreeBadge: {
        enabled: typeof badge["enabled"] === "boolean" ? badge["enabled"] : DEFAULT_WORKTREE_BADGE_CONFIG.enabled,
        style: isWorktreeBadgeStyle(badge["style"]) ? badge["style"] : DEFAULT_WORKTREE_BADGE_CONFIG.style,
      },
    },
  };
}

export async function buildPairedEnvSnapshot(
  envName: string,
  options: {
    readonly hostId: string;
    readonly hosts: readonly HostOptionView[];
    readonly repoRoot?: string | null;
    readonly activeWorkspaceRepo?: string | null;
    readonly knownCliVersion?: string | null;
    readonly onPreview?: (preview: V1PanelSnapshot) => void;
    readonly cachedActiveWorkspacePolicy?: PolicySummaryView | null;
    readonly onActiveWorkspacePolicy?: (repoRoot: string, policy: PolicySummaryView) => void;
    readonly ops?: RemoteHostOps;
  },
): Promise<V1PanelSnapshot> {
  const runRemote = defaultRunRemote(options.ops);
  const emptyDiscovery = { repos: [] as readonly RepoOptionView[], hiddenPaths: [] as readonly string[], ambiguousNames: [] as readonly string[], fromWorkspaceFallback: false };
  const selected = options.repoRoot ?? options.activeWorkspaceRepo;
  const hostCtx = {
    ...(options.ops?.hostApi ? { hostApi: options.ops.hostApi } : {}), ...(options.ops?.resolveEnvId ? { envId: options.ops.resolveEnvId(envName) } : {}),
    ...(options.ops?.resolveRuntimeId ? { runtimeId: options.ops.resolveRuntimeId(envName) } : {}), ...(options.ops?.onWorktrees ? { onWorktrees: options.ops.onWorktrees } : {}),
  };
  const overlap = selected && (options.ops?.listRepos || options.ops?.runRemote || canOverlapPairedStatus(envName, hostCtx));
  const discovery = (options.ops?.listRepos
    ? options.ops.listRepos(envName).then((repos) => ({ ...emptyDiscovery, repos }))
    : listPairedEnvReposWithMetaAsync(envName, undefined, undefined, hostCtx)
  ).catch((err) => { options.ops?.onDiag?.("warn", "remote.repos", options.hostId, `listRepos failed: ${err instanceof Error ? err.message : String(err)}`); return emptyDiscovery; });
  const readStatus = (repo: string | null) => runRemote(envName, [...PANEL_STATUS_ARGS, ...(repo ? ["--repo-root", repo] : [])]);
  const status = overlap && selected ? readStatus(selected) : discovery.then(({ repos }) => readStatus(selected ?? repos[0]?.path ?? null));
  if (options.onPreview && selected && overlap) {
    let discovering = true;
    void discovery.then(() => { discovering = false; });
    void status.then((result) => {
      const data = result.output?.data;
      if (!discovering || !result.forwarded || !result.ok || data?.["repoRoot"] !== selected ||
          data["cliVersion"] !== PLUGIN_VERSION || !Array.isArray(data["pipelines"])) return;
      const pipeline = readRemoteStatus(data).status?.pipelines.find((p) => p.worktreePath === selected);
      if (!pipeline) return;
      options.onPreview?.({
        hostId: options.hostId, repoRoot: selected, hosts: [], repos: [], pipelines: [pipeline],
        pluginVersion: PLUGIN_VERSION, cliVersion: PLUGIN_VERSION, cliMissing: false, cliUpdateAvailable: false,
        presence: "online", paused: false, policy: emptyPolicySummary("default", ""), policyPlaceholder: true,
        dataStale: true, overlay: true, refreshedAt: new Date().toISOString(),
      });
    }).catch(() => {});
  }
  const [repoDiscovery, statusRes] = await Promise.all([discovery, status]);
  const { repos, hiddenPaths: hiddenPathsRaw } = repoDiscovery;
  const hiddenPathsSet = new Set(hiddenPathsRaw.map(normRepoPathKey).filter(Boolean));
  const ambiguousNamesSet = new Set(repoDiscovery.ambiguousNames.map((n) => n.toLowerCase()));
  const targetRepo = selected ?? repos[0]?.path ?? null;
  const nowIso = new Date().toISOString();
  const baseSnap = (hostPatch: Partial<HostOptionView>) => ({
    hostId: options.hostId, hosts: options.hosts.map((h) => (h.hostId === options.hostId ? { ...h, ...hostPatch } : h)),
    pluginVersion: PLUGIN_VERSION, localCliPath: null, connection: m.common_paired_env({ envName }, { locale: options.ops?.locale ?? DEFAULT_LOCALE }), refreshedAt: nowIso,
  });

  if (!statusRes.ok || !statusRes.output?.data) {
    const cliMissing = Boolean(statusRes.cliMissing);
    const cliVersion = normalizeVersion(asStr(statusRes.output?.data?.["cliVersion"]));
    const cliUpdateAvailable = Boolean(cliVersion && compareSemver(PLUGIN_VERSION, cliVersion) > 0);
    const errText = cliUpdateAvailable ? `Remote host ${envName} CLI is outdated (v${cliVersion}); upgrade to v${PLUGIN_VERSION}.` : (statusRes.error ?? m.worker_host_unreachable({ envName }, { locale: options.ops?.locale ?? DEFAULT_LOCALE }));
    return {
      ...baseSnap({ reachable: Boolean(cliVersion) || cliMissing, stale: !cliVersion && !cliMissing, errorMessage: errText }),
      repos, ...(hiddenPathsRaw.length > 0 ? { hiddenRepoPaths: hiddenPathsRaw } : {}), repoRoot: targetRepo, cliVersion, cliMissing, cliUpdateAvailable,
      presence: "online", paused: false, hostError: errText, pipelines: [], policy: emptyPolicySummary("default", "policy/default.yaml"), dataStale: !cliMissing, lastSuccessAt: null,
    };
  }

  const data = statusRes.output.data;
  const { status: remote, problem, pluginOutdated } = readRemoteStatus(data);
  const { pipelines = [], projectReports, worktreeDiff, delegation, worktreeBadge = DEFAULT_WORKTREE_BADGE_CONFIG, rubricsCatalog, rubricsWarnings } = remote ?? {};
  const liveCliVersion = normalizeVersion(asStr(data["cliVersion"]));
  const cliVersion = liveCliVersion;
  const [policy, globalPolicy] = [parsePolicyPayload(data["policy"]), parseGlobalPolicyPayload(data["globalPolicy"])];

  const effectiveRepo = targetRepo ?? asStr(data["repoRoot"]) ?? pipelines[0]?.worktreePath ?? null;
  const [activeRepoOverride, activePolicyRepoPath] = [policyHasRepoOverride(policy), policyRepoPathOf(policy)];
  const effectiveHiddenPaths = new Set(hiddenPathsSet);
  const effectiveHiddenRawPaths = [...hiddenPathsRaw];
  const markHiddenPath = (rawPath: string) => { const n = normRepoPathKey(rawPath); if (n && !effectiveHiddenPaths.has(n)) { effectiveHiddenPaths.add(n); effectiveHiddenRawPaths.push(rawPath); } };
  const remoteReportedRepoRoot = "repoRoot" in data ? asStr(data["repoRoot"]) : undefined;
  const activeIsNonGitOrNestedSubdir = Boolean(effectiveRepo && "repoRoot" in data && (data["repoRoot"] === null || (remoteReportedRepoRoot && isStrictSubdirOf(effectiveRepo, remoteReportedRepoRoot))));
  if (effectiveRepo && (activeIsNonGitOrNestedSubdir || matchesHiddenPolicyPath(activePolicyRepoPath, hiddenPathsSet))) markHiddenPath(effectiveRepo);

  if (repoDiscovery.fromWorkspaceFallback && repos.length > 0) {
    const [normTarget, nowMs] = [targetRepo ? normRepoPathKey(targetRepo) : "", Date.now()];
    const uncachedRepos: RepoOptionView[] = [];
    for (const r of repos) {
      const normR = normRepoPathKey(r.path);
      if (effectiveHiddenPaths.has(normR)) continue;
      const cacheKey = `${options.hostId}\0${normR}`;
      if (normTarget && normR === normTarget) {
        if (activeIsNonGitOrNestedSubdir) { markHiddenPath(r.path); remoteRootProbeCache.set(cacheKey, { valid: false, atMs: nowMs }); }
        else if ("repoRoot" in data) remoteRootProbeCache.set(cacheKey, { valid: true, atMs: nowMs });
        continue;
      }
      const cached = remoteRootProbeCache.get(cacheKey);
      if (cached && nowMs - cached.atMs < REMOTE_ROOT_PROBE_TTL_MS) { if (!cached.valid) markHiddenPath(r.path); continue; }
      uncachedRepos.push(r);
    }
    const batchProbed = uncachedRepos.length >= 2 && (options.ops?.probeRepoRoots || !options.ops?.runRemote)
      ? await (options.ops?.probeRepoRoots
          ? options.ops.probeRepoRoots(envName, uncachedRepos.map((r) => r.path))
          : runBatchConfigPathOnPairedEnv(envName, uncachedRepos.map((r) => r.path), {
              ...(options.ops?.orcaBin ? { orcaBin: options.ops.orcaBin } : {}),
              ...(options.ops?.hostApi ? { hostApi: options.ops.hostApi } : {}),
              ...(options.ops?.resolveEnvId ? { envId: options.ops.resolveEnvId(envName) } : {}),
              ...(options.ops?.resolveRuntimeId ? { runtimeId: options.ops.resolveRuntimeId(envName) } : {}),
              ...(options.ops?.onExecDiag ? { onExecDiag: options.ops.onExecDiag } : {}),
              ...(options.ops?.onDiag ? { onDiag: (level, detail) => options.ops!.onDiag!(level, "remote.transport", options.hostId, detail) } : {}),
              ...(options.ops?.onWorktrees ? { onWorktrees: options.ops.onWorktrees } : {}),
            })
        ).catch(() => null)
      : null;
    for (const r of uncachedRepos) {
      const normR = normRepoPathKey(r.path);
      const cacheKey = `${options.hostId}\0${normR}`;
      const batchRow = batchProbed?.get(r.path);
      const probe = batchRow && batchRow.output !== null
        ? batchRow
        : (await runRemote(envName, ["config", "path", "--scope", "repo", "--repo-root", r.path]).catch(() => null));
      if (!probe || probe.output === null) continue;
      const reported = probe.ok && probe.output.ok !== false ? asStr(probe.output.data?.["repoRoot"]) : null;
      const valid = probe.ok && probe.output.ok !== false && (!reported || !isStrictSubdirOf(r.path, reported));
      if (!valid) markHiddenPath(r.path);
      remoteRootProbeCache.set(cacheKey, { valid, atMs: nowMs });
    }
  }

  const reconcileRepo = options.activeWorkspaceRepo ?? effectiveRepo;
  let [reconcilePolicyRepoPath, reconcileRepoOverride] = [activePolicyRepoPath, activeRepoOverride];
  if (reconcileRepo && (!effectiveRepo || normRepoPathKey(reconcileRepo) !== normRepoPathKey(effectiveRepo))) {
    reconcilePolicyRepoPath = null; reconcileRepoOverride = undefined;
    const normReconcile = normRepoPathKey(reconcileRepo);
    const skipLookup =
      effectiveHiddenPaths.has(normReconcile) ||
      repos.some((r) => normRepoPathKey(r.path) === normReconcile);
    if (!skipLookup) {
      const cachedPol =
        options.cachedActiveWorkspacePolicy && options.cachedActiveWorkspacePolicy.source !== "error"
          ? options.cachedActiveWorkspacePolicy
          : null;
      const activePol =
        cachedPol ??
        (await loadRemoteScopedPolicy(envName, "repo", reconcileRepo, options.ops)
          .then((r) => {
            if (r.ok && r.policy.source !== "error") {
              options.onActiveWorkspacePolicy?.(reconcileRepo, r.policy);
              return r.policy;
            }
            return null;
          })
          .catch(() => null));
      if (activePol) {
        reconcilePolicyRepoPath = policyRepoPathOf(activePol);
        reconcileRepoOverride = policyHasRepoOverride(activePol);
        if (matchesHiddenPolicyPath(reconcilePolicyRepoPath, effectiveHiddenPaths)) markHiddenPath(reconcileRepo);
      }
    }
  }

  let effectiveRepos = reconcileActiveRepoIntoProjects(repos, reconcileRepo, {
    activePolicyRepoPath: reconcilePolicyRepoPath, activeRepoOverride: reconcileRepoOverride, hiddenPaths: effectiveHiddenPaths, ambiguousNames: ambiguousNamesSet,
  });
  if (effectiveRepo && activeRepoOverride !== undefined && reconcileRepo && normRepoPathKey(effectiveRepo) !== normRepoPathKey(reconcileRepo)) {
    const normEff = normRepoPathKey(effectiveRepo);
    effectiveRepos = effectiveRepos.map((r) => (normRepoPathKey(r.path) === normEff && r.hasOverride === undefined ? { ...r, hasOverride: activeRepoOverride } : r));
  }
  const rawPresence: "online" | "resting" = data["presence"] === "resting" ? "resting" : "online";
  const pluginBehind = pluginOutdated || Boolean(liveCliVersion && compareSemver(liveCliVersion, PLUGIN_VERSION) > 0);
  const incompatible = problem ?? (liveCliVersion ? null : "lacks cliVersion data");
  const cliUpdateAvailable = Boolean(incompatible && !pluginBehind) || Boolean(liveCliVersion && compareSemver(PLUGIN_VERSION, liveCliVersion) > 0);
  const hostError = incompatible
    ? `Remote host ${envName}${liveCliVersion ? ` (v${liveCliVersion})` : ""} ${incompatible}; ${pluginBehind ? "update the OwlGate plugin" : `upgrade remote owlgate CLI to v${PLUGIN_VERSION}`}.`
    : null;
  return {
    ...baseSnap({ reachable: true, stale: false, errorMessage: hostError }),
    ...(!hostError && Array.isArray(data["pipelines"]) && data["pipelines"].length === pipelines.length ? { timelineSyncedAt: nowIso } : {}),
    ...(statusRes.statusSessionMs !== undefined && !hostError ? { statusSessionMs: statusRes.statusSessionMs } : {}),
    repos: effectiveRepos, ...(effectiveHiddenRawPaths.length > 0 ? { hiddenRepoPaths: effectiveHiddenRawPaths } : {}),
    repoRoot: effectiveRepo, cliVersion, cliMissing: false, cliUpdateAvailable,
    presence: delegation ? delegation.presence : rawPresence, ...(delegation ? { delegation } : {}), paused: data["paused"] === true, worktreeBadge, hostError, pipelines,
    ...(projectReports && projectReports.length > 0 ? { projectReports } : {}),
    ...(worktreeDiff ? { worktreeDiff } : {}), policy: policy ?? emptyPolicySummary("default", "policy/default.yaml"),
    ...(globalPolicy ? { globalPolicy } : {}),
    ...(rubricsCatalog ? { rubricsCatalog } : {}),
    ...(rubricsWarnings && rubricsWarnings.length > 0 ? { rubricsWarnings } : {}),
    dataStale: false, lastSuccessAt: nowIso,
  };
}

export async function loadRemoteScopedPolicy(
  envName: string, scope: PolicyScope, repoRoot: string | null, ops: RemoteHostOps = {},
): Promise<{ readonly ok: boolean; readonly policy: PolicySummaryView; readonly error?: string }> {
  const args = scope === "global" ? ["config", "show", "--scope", "global"] : ["config", "show", "--scope", "effective", ...(repoRoot ? ["--repo-root", repoRoot] : [])];
  const res = await defaultRunRemote(ops)(envName, args);
  if (!res.ok || !res.output?.data) { const err = res.error ?? `Failed to load policy from remote ${envName}`; return { ok: false, policy: emptyPolicySummary("error", "", err), error: err }; }
  if (scope === "global") {
    const parsedGlobal = parseGlobalPolicyPayload(res.output.data);
    if (!parsedGlobal) { const err = `Remote ${envName} CLI is outdated and does not support global default policy; upgrade CLI to v${PLUGIN_VERSION}.`; return { ok: false, policy: emptyPolicySummary("error", "", err), error: err }; }
    return { ok: parsedGlobal.source !== "error", policy: parsedGlobal, ...(parsedGlobal.error ? { error: parsedGlobal.error } : {}) };
  }
  const parsed = parsePolicyPayload({ ok: true, ...res.output.data });
  const parseErr = `Unable to parse policy payload returned by remote ${envName}`;
  return parsed ? { ok: true, policy: parsed } : { ok: false, policy: emptyPolicySummary("error", "", parseErr), error: parseErr };
}

async function runRemoteConfigMutation(
  envName: string, args: readonly string[], failMsg: string, ops: RemoteHostOps,
  expectTarget?: { readonly repoRoot: string | null; readonly expectPath: string | undefined },
): Promise<RemoteConfigMutationResult> {
  if (expectTarget?.repoRoot && expectTarget.expectPath?.trim()) {
    const probe = await defaultRunRemote(ops)(envName, ["config", "path", "--scope", "repo", "--repo-root", expectTarget.repoRoot]).catch(() => null);
    const actualPath = probe?.ok && probe.output?.data ? asStr(probe.output.data["path"]) : null;
    if (actualPath && normRepoPathKey(actualPath) !== normRepoPathKey(expectTarget.expectPath)) return { ok: false, conflict: true, conflictKind: "target_path", error: remoteTargetConflictMsg(ops.locale) };
  }
  const res = await defaultRunRemote(ops)(envName, args);
  if (res.ok) {
    const d = res.output?.data;
    return {
      ok: true,
      ...(typeof d?.["hash"] === "string" ? { hash: d["hash"] } : {}), ...(typeof d?.["globalHash"] === "string" ? { globalHash: d["globalHash"] } : {}),
      ...(typeof d?.["repoHash"] === "string" || d?.["repoHash"] === null ? { repoHash: d["repoHash"] as string | null } : {}),
      ...(typeof d?.["path"] === "string" ? { path: d["path"] } : {}), ...(typeof d?.["globalPath"] === "string" ? { globalPath: d["globalPath"] } : {}),
      ...(typeof d?.["repoPath"] === "string" ? { repoPath: d["repoPath"] } : {}), ...(d?.["policy"] && typeof d["policy"] === "object" ? { policy: d["policy"] } : {}),
    };
  }
  if (!isPolicyConflict(res)) return { ok: false, error: res.error ?? failMsg };
  const isTarget = Boolean(res.error?.includes("Policy target changed"));
  return { ok: false, conflict: true, conflictKind: isTarget ? "target_path" : "content_hash", error: isTarget ? remoteTargetConflictMsg(ops.locale) : m.notice_conflict_reloaded({}, { locale: ops.locale ?? DEFAULT_LOCALE }) };
}

const scopedTargetArgs = (scope: PolicyScope, repoRoot: string | null, expectHash?: string, expectPath?: string): string[] => [
  ...(scope === "repo" && repoRoot ? ["--repo-root", repoRoot] : []), ...(expectHash ? ["--expect-hash", expectHash] : []), ...(scope === "repo" && expectPath ? ["--expect-path", expectPath] : []),
];

export const saveRemotePolicyPatch = (envName: string, repoRoot: string | null, patch: PolicySavePatch, ops: RemoteHostOps = {}, scopeOpts: { readonly scope?: PolicyScope; readonly expectHash?: string; readonly expectPath?: string } = {}) => {
  const scope = scopeOpts.scope ?? "repo";
  return runRemoteConfigMutation(
    envName, ["config", "set", ...(scopeOpts.scope ? ["--scope", scope] : []), ...scopedTargetArgs(scope, repoRoot, scopeOpts.expectHash, scopeOpts.expectPath), "--patch", JSON.stringify(patch)],
    `Failed to save policy on remote ${envName}`, ops, scope === "repo" ? { repoRoot, expectPath: scopeOpts.expectPath } : undefined,
  );
};
export const unsetRemotePolicyKeys = (envName: string, scope: PolicyScope, repoRoot: string | null, keys: readonly string[], expectHash: string | undefined, ops: RemoteHostOps = {}, expectPath?: string) =>
  runRemoteConfigMutation(envName, ["config", "unset", "--scope", scope, ...scopedTargetArgs(scope, repoRoot, expectHash, expectPath), ...keys], `Failed to reset inheritance on remote ${envName}`, ops, scope === "repo" ? { repoRoot, expectPath } : undefined);
export const promoteRemotePolicyKeys = (envName: string, repoRoot: string, keys: readonly string[], expectHashes: { readonly repo?: string; readonly global?: string; readonly repoPath?: string }, ops: RemoteHostOps = {}) =>
  runRemoteConfigMutation(
    envName,
    ["config", "promote", "--repo-root", repoRoot, ...(expectHashes.repo ? ["--expect-repo-hash", expectHashes.repo] : []), ...(expectHashes.global ? ["--expect-global-hash", expectHashes.global] : []), ...(expectHashes.repoPath ? ["--expect-repo-path", expectHashes.repoPath] : []), ...keys],
    `Failed to promote to global default on remote ${envName}`, ops, { repoRoot, expectPath: expectHashes.repoPath },
  );

export async function runRemotePolicyTest(envName: string, repoRoot: string, ops: RemoteHostOps = {}): Promise<PolicyTestView> {
  const res = await defaultRunRemote(ops)(envName, ["policy", "test", "--repo-root", repoRoot]);
  if (!res.ok || !res.output?.data) return { ok: false, error: res.error ?? `Policy test failed on remote ${envName}` };
  const d = res.output.data;
  const out: Record<string, unknown> = { ok: true };
  for (const k of ["action", "reason", "agent", "model", "effort", "family"] as const) if (typeof d[k] === "string") out[k] = d[k];
  if (typeof d["ruleIndex"] === "number" || d["ruleIndex"] === null) out["ruleIndex"] = d["ruleIndex"];
  if (typeof d["crossFamily"] === "boolean" || d["crossFamily"] === null) out["crossFamily"] = d["crossFamily"];
  if (d["risk"] === "L0" || d["risk"] === "L1" || d["risk"] === "L2") out["risk"] = d["risk"];
  if (typeof d["reviewBlocking"] === "boolean") out["reviewBlocking"] = d["reviewBlocking"];
  const parsedRisk = extractRoundRiskDetails(d);
  if (parsedRisk) {
    out["risk"] = parsedRisk.tier;
    out["reviewBlocking"] = parsedRisk.reviewBlocking;
    out["riskRuleIds"] = parsedRisk.ruleIds;
    out["riskReasons"] = parsedRisk.reasons;
    out["riskMatches"] = parsedRisk.matches;
    out["riskWarnings"] = parsedRisk.matches.filter((m) => m.reviewMode === "warn");
    out["matchedFiles"] = parsedRisk.matchedFiles;
  } else {
    if (Array.isArray(d["riskRuleIds"])) out["riskRuleIds"] = strArr(d["riskRuleIds"]);
    if (Array.isArray(d["riskReasons"])) out["riskReasons"] = strArr(d["riskReasons"]);
    if (Array.isArray(d["matchedFiles"])) out["matchedFiles"] = strArr(d["matchedFiles"]);
  }
  return out as unknown as PolicyTestView;
}

const runRemoteSimpleCmd = async (envName: string, args: readonly string[], failMsg: string, ops: RemoteHostOps = {}) => {
  const res = await defaultRunRemote(ops)(envName, args);
  return res.ok ? { ok: true } : { ok: false, error: res.error ?? failMsg };
};
export const setRemotePaused = (envName: string, paused: boolean, ops: RemoteHostOps = {}) => runRemoteSimpleCmd(envName, [paused ? "pause" : "resume"], "Failed to toggle pause state", ops);
export async function setRemoteWorktreeBadge(
  envName: string,
  patch: { readonly enabled?: boolean; readonly style?: WorktreeBadgeStyle },
  ops: RemoteHostOps = {},
): Promise<{ readonly ok: boolean; readonly error?: string }> {
  const args = ["badge", "set"];
  if (patch.enabled !== undefined) args.push("--enabled", patch.enabled ? "on" : "off");
  if (patch.style !== undefined) args.push("--style", patch.style);
  const res = await defaultRunRemote(ops)(envName, args);
  if (res.ok) return { ok: true };
  const msg = res.output?.error?.message ?? res.error ?? "";
  if (res.output?.error?.code === "UNKNOWN_COMMAND" || msg.includes('Unknown command "badge"')) {
    return { ok: false, error: `Remote ${envName} CLI is outdated; upgrade CLI below to use worktree status badges.` };
  }
  return { ok: false, error: msg || m.notice_badge_failed({}, { locale: ops.locale ?? DEFAULT_LOCALE }) };
}

export async function grantRemoteDelegationLease(
  envName: string,
  opts: { readonly scopeType: "repo" | "global"; readonly repoRoot?: string | null; readonly forDuration?: string | null; readonly untilClock?: string | null; readonly maxDecisions?: number | null },
  ops: RemoteHostOps = {},
): Promise<{ readonly ok: boolean; readonly lease?: ActiveDelegationLeaseView | null; readonly error?: string }> {
  if (opts.scopeType === "repo" && !opts.repoRoot?.trim()) {
    return { ok: false, error: `Remote ${envName} is missing target repo path; refusing repo-scoped lease` };
  }
  const args = [
    "presence", "resting",
    opts.scopeType === "repo" ? "--repo" : "--global",
    ...(opts.scopeType === "repo" && opts.repoRoot?.trim() ? ["--repo-root", opts.repoRoot.trim()] : []),
    ...(opts.untilClock ? ["--until", opts.untilClock] : opts.forDuration ? ["--for", opts.forDuration] : []),
    ...(opts.maxDecisions !== undefined && opts.maxDecisions !== null ? ["--max-decisions", String(opts.maxDecisions)] : []),
  ];
  const res = await defaultRunRemote(ops)(envName, args);
  if (!res.ok) return { ok: false, error: res.error ?? `Failed to grant delegation lease on remote ${envName}` };
  const lease = parseRemoteLease(res.output?.data?.["lease"]);
  if (!lease || lease.scopeType !== opts.scopeType) {
    return {
      ok: false,
      error: `Remote host ${envName} CLI did not return a valid bounded delegation lease receipt; upgrade remote owlgate CLI to v${PLUGIN_VERSION}.`,
    };
  }
  return { ok: true, lease };
}

export const revokeRemoteDelegationLease = (envName: string, repoRoot?: string | null, ops: RemoteHostOps = {}) =>
  runRemoteSimpleCmd(envName, ["presence", "online", ...(repoRoot ? ["--repo", "--repo-root", repoRoot] : [])], `Failed to revoke delegation lease on remote ${envName}`, ops);

export async function testRemoteDelegationScript(
  envName: string,
  script: string | null | undefined,
  ops: RemoteHostOps = {},
  timezone?: string | null,
  quietWindow?: { readonly start: string; readonly end: string; readonly timezone?: string } | null,
): Promise<V1DelegationTestScriptResponse> {
  const args = [
    "presence", "test-script",
    ...(script?.trim() ? ["--script", script.trim()] : []),
    ...(timezone?.trim() ? ["--timezone", timezone.trim()] : []),
    ...(quietWindow === null
      ? ["--quiet-window", "none"]
      : quietWindow?.start?.trim() && quietWindow?.end?.trim()
        ? ["--quiet-window", `${quietWindow.start.trim()}-${quietWindow.end.trim()}`]
        : []),
  ];
  const res = await defaultRunRemote(ops)(envName, args);
  const d = res.output?.data;
  if (!d) return { ok: false, error: res.error ?? `Script test failed on remote ${envName}` };
  return {
    ok: d["ok"] === true,
    ...(typeof d["script"] === "string" ? { script: d["script"] } : {}),
    ...(d["state"] === "online" || d["state"] === "resting" || d["state"] === "default" ? { state: d["state"] } : {}),
    ...(typeof d["reason"] === "string" || d["reason"] === null ? { reason: d["reason"] as string | null } : {}),
    ...(typeof d["error"] === "string" ? { error: d["error"] } : {}),
    ...(typeof d["durationMs"] === "number" ? { durationMs: d["durationMs"] } : {}),
  };
}

const DECISION_MANUAL_REASONS: readonly [
  string,
  readonly string[],
  RegExp,
  (v: readonly string[], o: { locale: SupportedLocale }) => string,
][] = [
  ["no_direct_shell", [], /^Model-generated commands or manual steps are never executed directly in a shell$/, (_v, o) => m.worker_decision_reason_no_direct_shell({}, o)],
  ["base_sha_mismatch", ["recorded", "baseline"], /^Recorded base_sha \(([^)]+)\) does not match pre-decision baseline \(([^)]+)\)$/, ([recorded = "", baseline = ""], o) => m.worker_decision_reason_base_sha_mismatch({ recorded, baseline }, o)],
  ["repo_mismatch", ["current", "expected"], /^Current repository \(([^)]+)\) does not match decision repository \(([^)]+)\)$/, ([current = "", expected = ""], o) => m.worker_decision_reason_repo_mismatch({ current, expected }, o)],
  ["worktree_unverified", ["worktree"], /^Unable to verify repository ownership for worktree (.+)$/, ([worktree = ""], o) => m.worker_decision_reason_worktree_unverified({ worktree }, o)],
  ["branch_mismatch", ["current", "expected"], /^Current branch \(([^)]+)\) does not match decision branch \(([^)]+)\)$/, ([current = "", expected = ""], o) => m.worker_decision_reason_branch_mismatch({ current, expected }, o)],
  ["missing_attribution_trailer", ["count", "baseSha7", "caseId"], /^None of the (\d+) commit\(s\) in ([^\s]+)\.\.HEAD contain the attribution trailer \(OwlGate-Decision: ([^)]+)\); refusing to blindly revert the range$/, ([count = "", baseSha7 = "", caseId = ""], o) => m.worker_decision_reason_missing_trailer({ count, baseSha7, caseId }, o)],
  ["revert_conflict", ["commits", "detail"], /^Automatic revert of attributed commit\(s\) \(([^)]+)\) hit a conflict and was aborted: ([\s\S]+)$/, ([commits = "", detail = ""], o) => m.worker_decision_reason_revert_conflict({ commits, detail }, o)],
];

function localizeDecisionManualReason(data: Record<string, unknown>, locale: SupportedLocale): string {
  const o = { locale };
  const raw = typeof data["reason"] === "string" ? data["reason"].trim() : "";
  const code = typeof data["reasonCode"] === "string" ? data["reasonCode"].trim() : "";
  const params = isPlainObj(data["reasonParams"]) ? data["reasonParams"] : null;
  if (code) {
    const entry = DECISION_MANUAL_REASONS.find(([c]) => c === code);
    if (entry) {
      const vals = entry[1].map((k) => { const v = params?.[k]; return typeof v === "string" || typeof v === "number" ? String(v) : ""; });
      if (vals.every(Boolean)) return entry[3](vals, o);
    }
  }
  if (!raw) return "";
  for (const [, , re, fmt] of DECISION_MANUAL_REASONS) {
    const hit = re.exec(raw);
    if (hit) return fmt(hit.slice(1), o);
  }
  return raw;
}

export function formatDecisionReviewOutcome(
  caseId: string,
  action: "accept" | "rollback",
  data: Record<string, unknown> | null,
  locale: SupportedLocale = DEFAULT_LOCALE,
): { readonly ok: boolean; readonly message?: string; readonly error?: string; readonly manualRequired?: boolean; readonly alreadyRolledBack?: boolean } | null {
  const o = { locale };
  if (action === "accept" && data?.["alreadyAccepted"] === true) {
    return { ok: true, message: m.worker_decision_already_accepted({ caseId }, o) };
  }
  if (data?.["alreadyRolledBack"] === true) {
    return { ok: true, alreadyRolledBack: true, message: m.worker_decision_already_rolled_back({ caseId }, o) };
  }
  if (data?.["manualRequired"] === true || (action === "rollback" && data?.["executed"] === false)) {
    const comp = isPlainObj(data["compensation"]) ? data["compensation"] : null;
    const summaryText = typeof comp?.["summary"] === "string" ? comp["summary"].trim() : "";
    const commandText = typeof comp?.["command"] === "string" ? comp["command"].trim() : "";
    const summary = summaryText && commandText && summaryText !== commandText
      ? m.worker_decision_manual_summary_cmd({ summary: summaryText, command: commandText }, o)
      : (summaryText || commandText || m.worker_decision_manual_fallback({}, o));
    const reasonText = localizeDecisionManualReason(data, locale);
    const reason = reasonText ? (locale === "zh-CN" ? `（${reasonText}）` : ` (${reasonText})`) : "";
    const nextCmd = typeof data["nextCommand"] === "string" && data["nextCommand"].trim()
      ? m.worker_decision_manual_next({ cmd: data["nextCommand"].trim() }, o)
      : "";
    return { ok: false, manualRequired: true, error: m.worker_decision_manual_rollback({ reason, summary, next: nextCmd }, o) };
  }
  if (action === "accept") {
    const decObj = isPlainObj(data?.["decision"]) ? data!["decision"] : null;
    const optionId = asStr(decObj?.["optionId"]) ?? asStr(data?.["optionId"]);
    return {
      ok: true,
      message: optionId
        ? m.worker_decision_accepted_opt({ caseId, optionId }, o)
        : m.worker_decision_accepted({ caseId }, o),
    };
  }
  if (data?.["executed"] === true) {
    const commits = strArr(data["revertedCommits"]).map((s) => s.slice(0, 7)).join(", ");
    return {
      ok: true,
      message: commits
        ? m.worker_decision_rolled_back_commits({ caseId, commits }, o)
        : m.worker_decision_rolled_back({ caseId }, o),
    };
  }
  return null;
}

export async function reviewRemoteDelegationDecision(
  envName: string,
  caseId: string,
  action: "accept" | "rollback",
  ops: RemoteHostOps = {},
): Promise<{ readonly ok: boolean; readonly message?: string; readonly error?: string; readonly manualRequired?: boolean; readonly alreadyRolledBack?: boolean }> {
  const locale = ops.locale ?? DEFAULT_LOCALE;
  const args = ["decide-review", caseId, action === "accept" ? "--accept" : "--rollback"];
  const res = await defaultRunRemote(ops)(envName, args);
  const data = isPlainObj(res.output?.data) ? res.output!.data! : null;
  if (data?.["alreadyRolledBack"] === true || data?.["manualRequired"] === true || (action === "rollback" && data?.["executed"] === false) || (res.ok && (action === "accept" || data?.["executed"] === true))) {
    const formatted = formatDecisionReviewOutcome(caseId, action, data, locale);
    if (formatted) return formatted;
  }
  return { ok: false, error: res.error ?? m.delegation_review_failed({}, { locale }) };
}

export async function loadRemoteQuotas(
  envName: string,
  ops: RemoteHostOps = {},
): Promise<{ readonly ok: boolean; readonly agents: readonly OrcaAgentQuotaSnapshot[]; readonly installedAgents?: readonly string[]; readonly fetchedAt?: string; readonly error?: string }> {
  const res = await defaultRunRemote(ops)(envName, ["quotas"]);
  if (res.output?.error?.code === "UNKNOWN_COMMAND") {
    return { ok: false, agents: [], error: `Remote host ${envName} CLI is outdated; upgrade remote owlgate CLI to v${PLUGIN_VERSION}.` };
  }
  if (!res.ok || !res.output?.data) {
    return { ok: false, agents: [], error: res.error ?? `Failed to load quotas from remote ${envName}` };
  }
  const rawAgents = res.output.data["agents"];
  const agents = Array.isArray(rawAgents) ? (rawAgents as OrcaAgentQuotaSnapshot[]) : [];
  const rawInstalled = res.output.data["installedAgents"];
  const installedAgents = Array.isArray(rawInstalled)
    ? Array.from(new Set(rawInstalled.filter((x): x is string => typeof x === "string" && x.trim().length > 0).map((x) => x.trim().toLowerCase())))
    : undefined;
  const fetchedAt = typeof res.output.data["fetchedAt"] === "string" ? res.output.data["fetchedAt"] : undefined;
  return { ok: true, agents, ...(installedAgents ? { installedAgents } : {}), ...(fetchedAt ? { fetchedAt } : {}) };
}
export async function installRemoteCli(
  envName: string,
  ops: RemoteHostOps = {},
): Promise<{ readonly ok: boolean; readonly message: string }> {
  return (ops.installCli ?? ((e) => installCliOnPairedEnv(e, {
    ...(ops.locale ? { locale: ops.locale } : {}),
    ...(ops.orcaBin ? { orcaBin: ops.orcaBin } : {}),
  })))(envName);
}

const VALID_SKILL_STATES: readonly AgentSkillState[] = ["ready", "external", "outdated", "missing"];
const VALID_GUIDANCE_HINT_CODES = new Set(["install", "partial", "disabled_by_user", "needs_trust", "paused_by_switch"]);
function parseGuidanceStatusData(data: Record<string, unknown>): GuidanceStatusPayload | null {
  if (typeof data["enabled"] !== "boolean" || !Array.isArray(data["agents"])) return null;
  const pickParams = (raw: unknown): Record<string, string | number> | null => {
    if (!isPlainObj(raw)) return null;
    const entries = Object.entries(raw).filter(([, v]) => typeof v === "string" || typeof v === "number");
    return entries.length > 0 ? Object.fromEntries(entries) as Record<string, string | number> : null;
  };
  const agents = mapObjList<GuidanceAgentStatus>(data["agents"], (item) => {
    const id = typeof item["id"] === "string" ? item["id"] : null;
    const name = typeof item["name"] === "string" ? item["name"] : id;
    const rawState = typeof item["state"] === "string" ? item["state"] : "";
    if (!id || !name || !VALID_GUIDANCE_STATES.has(rawState as GuidanceAgentState)) return null;
    const configPaths = mapObjList(item["configPaths"], (p) => {
      const path = typeof p["path"] === "string" ? p["path"] : "";
      return path ? { path, installed: p["installed"] === true, ...(typeof p["trusted"] === "boolean" ? { trusted: p["trusted"] } : {}), ...(p["disabled"] === true ? { disabled: true } : {}) } : null;
    });
    const rawReasonCode = typeof item["reasonCode"] === "string" && VALID_GUIDANCE_STATES.has(item["reasonCode"] as GuidanceAgentState)
      ? (item["reasonCode"] as GuidanceAgentState)
      : undefined;
    const reasonParams = pickParams(item["reasonParams"]);
    const rawHintCode = item["actionHintCode"] === null
      ? null
      : typeof item["actionHintCode"] === "string" && VALID_GUIDANCE_HINT_CODES.has(item["actionHintCode"])
        ? (item["actionHintCode"] as GuidanceAgentStatus["actionHintCode"])
        : undefined;
    const actionHintParams = pickParams(item["actionHintParams"]);
    const rawSkill = item["skill"];
    const skillState = isPlainObj(rawSkill) ? VALID_SKILL_STATES.find((s) => s === rawSkill["state"]) : undefined;
    const skill = isPlainObj(rawSkill) && skillState && typeof rawSkill["path"] === "string" ? { state: skillState, path: rawSkill["path"] } : null;
    return {
      id,
      name,
      supported: item["supported"] === true,
      state: rawState as GuidanceAgentState,
      reason: typeof item["reason"] === "string" ? item["reason"] : "",
      ...(rawReasonCode ? { reasonCode: rawReasonCode } : {}),
      ...(reasonParams ? { reasonParams } : {}),
      actionHint: typeof item["actionHint"] === "string" ? item["actionHint"] : null,
      ...(rawHintCode !== undefined ? { actionHintCode: rawHintCode } : {}),
      ...(actionHintParams ? { actionHintParams } : {}),
      configPaths,
      ...(skill ? { skill } : {}),
    };
  });
  return { enabled: data["enabled"], agents };
}

const formatRemoteGuidanceError = (envName: string, res: RemoteCliResult, fallback: string, locale: SupportedLocale = DEFAULT_LOCALE): string => {
  const msg = res.output?.error?.message ?? res.error ?? "";
  return res.output?.error?.code === "UNKNOWN_COMMAND" || msg.includes('Unknown command "guidance"')
    ? m.worker_remote_guidance_outdated({ envName }, { locale })
    : msg || fallback;
};

export async function loadRemoteGuidanceStatus(envName: string, ops: RemoteHostOps = {}): Promise<{ readonly ok: boolean; readonly status?: GuidanceStatusPayload; readonly error?: string }> {
  const locale = ops.locale ?? DEFAULT_LOCALE;
  const res = await defaultRunRemote(ops)(envName, ["guidance", "status"]);
  if (!res.ok || !res.output?.data) return { ok: false, error: formatRemoteGuidanceError(envName, res, m.guidance_load_failed({}, { locale }), locale) };
  const parsed = parseGuidanceStatusData(res.output.data);
  return parsed ? { ok: true, status: parsed } : { ok: false, error: m.guidance_load_failed({}, { locale }) };
}

export async function runRemoteGuidanceAction(
  envName: string, action: "install" | "uninstall" | "on" | "off", agent: string | undefined, ops: RemoteHostOps = {},
): Promise<{ readonly ok: boolean; readonly status?: GuidanceStatusPayload; readonly warnings?: readonly string[]; readonly codexTrust?: CodexTrustReceipt; readonly error?: string }> {
  const locale = ops.locale ?? DEFAULT_LOCALE;
  const res = await defaultRunRemote(ops)(envName, ["guidance", action, ...(agent ? ["--agent", agent] : [])]);
  if (!res.ok || !res.output?.data) return { ok: false, error: formatRemoteGuidanceError(envName, res, m.worker_guidance_remote_failed({}, { locale }), locale) };
  const [parsed, warnings, codexTrust] = [parseGuidanceStatusData(res.output.data), Array.isArray(res.output.warnings) ? res.output.warnings.filter((w): w is string => typeof w === "string") : [], parseCodexTrustReceipt(res.output.data["codexTrust"])];
  return { ok: true, ...(parsed ? { status: parsed } : {}), ...(warnings.length > 0 ? { warnings } : {}), ...(codexTrust ? { codexTrust } : {}) };
}
