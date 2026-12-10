import { parseCodexTrustReceipt, type CodexTrustReceipt, type GuidanceAgentState, type GuidanceAgentStatus, type GuidanceStatusPayload } from "../../kernel/guidance.js";
import type { ActiveDelegationLeaseView, DelegationScriptProbeResult } from "../../kernel/delegation.js";
import type { OrcaAgentQuotaSnapshot } from "../../ports/orca.js";
import type { DelegationDecisionRecord } from "../../ports/store.js";
import {
  closeSyncTerminalForEnv, compareSemver, installCliOnPairedEnv, listPairedEnvReposWithMetaAsync, normalizeVersion, normRepoPathKey, PLUGIN_VERSION, reconcileActiveRepoIntoProjects, runCliOnPairedEnv,
  type HostApiBridge, type PairedEnvWorktreeEntry, type RemoteCliResult, type RemoteExecDiag, type RepoOptionView,
} from "./orca-env.js";
import { mergeScopedPolicyOverlays, parsePolicyObject, type PolicyScope } from "./policy-scope-store.js";
import { resolveBlockerCounts } from "../shared/pipeline-view.js";
import {
  emptyPolicySummary, policyHasRepoOverride,
  type DelegationSnapshotView, type FindingView, type HostOptionView, type PipelineGroupState, type PipelineStepRulingView, type PipelineStepView, type PolicyConflictKind,
  type PolicyFieldSource, type PolicySavePatch, type PolicySummaryView, type PolicyTestView, type StepVerdict, type V1DelegationTestScriptResponse, type V1PanelSnapshot, type WorktreeDiffSummaryView, type WorktreePipelineView,
} from "./v1-panel-service.js";

const REMOTE_ROOT_PROBE_TTL_MS = 5 * 60 * 1000;
const REMOTE_TARGET_CONFLICT_MESSAGE = "策略目标文件已变更，已重新读取当前有效策略";
const VALID_GUIDANCE_STATES = new Set<GuidanceAgentState>(["active", "paused_by_switch", "not_installed", "partial", "needs_trust", "disabled_by_user", "unsupported"]);
const VALID_STEP_VERDICTS = new Set<StepVerdict>(["running", "block", "pass", "approve", "revise", "decided", "ruled", "skipped", "human", "error", "tampered"]);
const VALID_PIPELINE_STATES = new Set<PipelineGroupState>(["running", "pass", "blocked", "human", "idle"]);

export interface RemoteHostOps {
  readonly runRemote?: (envName: string, args: readonly string[]) => Promise<RemoteCliResult>;
  readonly listRepos?: (envName: string) => Promise<readonly RepoOptionView[]>;
  readonly listWorktrees?: (envName: string, opts?: { readonly force?: boolean }) => Promise<readonly PairedEnvWorktreeEntry[]>;
  readonly installCli?: (envName: string) => Promise<{ readonly ok: boolean; readonly message: string }>;
  readonly hostApi?: HostApiBridge; readonly resolveEnvId?: (envName: string) => string | null; readonly resolveRuntimeId?: (envName: string) => string | null;
  readonly onExecDiag?: (diag: RemoteExecDiag) => void;
  readonly onDiag?: (level: "info" | "warn" | "error", event: string, hostId: string, detail: string) => void;
  readonly onWorktrees?: (envName: string, worktrees: readonly PairedEnvWorktreeEntry[]) => void;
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
    ...(ops?.hostApi ? { hostApi: ops.hostApi } : {}), ...(ops?.resolveEnvId ? { envId: ops.resolveEnvId(e) } : {}),
    ...(ops?.resolveRuntimeId ? { runtimeId: ops.resolveRuntimeId(e) } : {}), ...(ops?.onExecDiag ? { onExecDiag: ops.onExecDiag } : {}),
    ...(ops?.onDiag ? { onDiag: (level, detail) => ops.onDiag!(level, "remote.transport", `env:${e}`, detail) } : {}),
    ...(ops?.onWorktrees ? { onWorktrees: ops.onWorktrees } : {}),
  }));
}

const asStr = (v: unknown): string | null => (typeof v === "string" && v.trim().length > 0 ? v : null);
const asNumOrNull = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const asCount = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? Math.max(0, Math.round(v)) : 0);
const isPlainObj = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === "object" && !Array.isArray(v);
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
    status: raw["status"] === "resolved" || raw["status"] === "overruled" || raw["status"] === "upheld" ? raw["status"] : "open",
    firstRound: asNumOrNull(raw["firstRound"]) ?? 1, lastRound: asNumOrNull(raw["lastRound"]) ?? 1,
    dispute: asStr(raw["dispute"]), rulingReason: asStr(raw["rulingReason"]),
  };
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
  const [ruledIds, targetCaseId, round] = [strArr(raw["ruledFindingIds"]), asStr(raw["targetCaseId"]), asNumOrNull(raw["round"]) ?? 1];
  return {
    key, caseId, role, round, kind: asStr(raw["kind"]) ?? (role === "reviewer" ? "review" : "plan"),
    label: asStr(raw["label"]) ?? (role === "reviewer" ? `审查 R${round}` : "方案"),
    agent: asStr(raw["agent"]), model: asStr(raw["model"]), effort: asStr(raw["effort"]), family: asStr(raw["family"]),
    startedAt: asStr(raw["startedAt"]) ?? "", endedAt: asStr(raw["endedAt"]), durationMs: asNumOrNull(raw["durationMs"]), tokens: asNumOrNull(raw["tokens"]),
    verdict: vRaw && VALID_STEP_VERDICTS.has(vRaw) ? vRaw : "block", conclusion: asStr(raw["conclusion"]), summary: asStr(raw["summary"]),
    trigger: { kind: asStr(trig["kind"]) ?? "manual", ruleIndex: asNumOrNull(trig["ruleIndex"]), reason: asStr(trig["reason"]) ?? "", headSha: asStr(trig["headSha"]) },
    raised: strArr(raw["raised"]), resolved: strArr(raw["resolved"]),
    ...(targetCaseId ? { targetCaseId } : {}), ...(ruledIds.length > 0 ? { ruledFindingIds: ruledIds } : {}), ...(rulings.length > 0 ? { rulings } : {}),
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
const parseFieldSources = (raw: unknown): Readonly<Record<string, PolicyFieldSource>> | undefined => {
  if (!isPlainObj(raw)) return undefined;
  const entries = Object.entries(raw).filter(([k, v]) => k !== "enforce" && (v === "default" || v === "global" || v === "repo"));
  return entries.length > 0 ? (Object.fromEntries(entries) as Record<string, PolicyFieldSource>) : undefined;
};
const parseLayerHashes = (raw: unknown): { readonly global: string | null; readonly repo: string | null } | undefined =>
  isPlainObj(raw) ? { global: typeof raw["global"] === "string" ? raw["global"] : null, repo: typeof raw["repo"] === "string" ? raw["repo"] : null } : undefined;

function parsePolicyPayload(raw: unknown): PolicySummaryView | null {
  if (!isPlainObj(raw)) return null;
  const [path, layers, fieldSources, hashes] = [asStr(raw["path"]) ?? ".owlgate/policy.yaml", parsePolicyLayers(raw["layers"]), parseFieldSources(raw["fieldSources"]), parseLayerHashes(raw["hashes"])];
  if (raw["ok"] === false) {
    const errRepoLayer = layers?.repo ?? (raw["source"] === "repo" ? (asStr(raw["path"]) ?? undefined) : undefined);
    const errLayers = errRepoLayer ? { ...(layers ?? {}), repo: errRepoLayer } : layers;
    return { ...emptyPolicySummary("error", path, asStr(raw["error"]) ?? "策略配置错误"), ...(errLayers ? { layers: errLayers } : {}), ...(hashes ? { hashes } : {}) };
  }
  const source: "repo" | "global" | "default" = raw["source"] === "repo" ? "repo" : raw["source"] === "global" ? "global" : "default";
  return parsePolicyObject(raw["policy"], source, path, { ...(layers ? { layers } : {}), ...(fieldSources ? { fieldSources } : {}), ...(hashes ? { hashes } : {}) });
}

function parseGlobalPolicyPayload(raw: unknown): PolicySummaryView | null {
  if (!isPlainObj(raw) || raw["scope"] !== "global") return null;
  const globalPath = asStr(raw["path"]) ?? "~/.config/owlgate/policy.yaml";
  const hashes = parseLayerHashes(raw["hashes"]) ?? { global: asStr(raw["hash"]), repo: null };
  if (raw["ok"] === false) return { ...emptyPolicySummary("error", globalPath, asStr(raw["error"]) ?? "全局策略配置错误"), hashes };
  return mergeScopedPolicyOverlays(isPlainObj(raw["layer"]) ? raw["layer"] : {}, {}, { globalPath, repoPath: null, globalExists: raw["exists"] === true, repoExists: false, hashes });
}

async function probeRemoteVersion(runRemote: (envName: string, args: readonly string[]) => Promise<RemoteCliResult>, envName: string, hostId: string, ops?: RemoteHostOps): Promise<string | null> {
  const verRes = await runRemote(envName, ["version"]).catch((err) => { ops?.onDiag?.("warn", "remote.version", hostId, `version probe failed: ${err instanceof Error ? err.message : String(err)}`); return null; });
  return verRes?.ok && verRes.output?.data ? normalizeVersion(asStr(verRes.output.data["version"])) : null;
}

function mapRemoteDelegation(raw: unknown, fallbackPresence: "online" | "resting"): DelegationSnapshotView {
  if (!isPlainObj(raw) || raw["supported"] !== true) {
    return { supported: false, presence: fallbackPresence, route: "legacy" };
  }
  const presence: "online" | "resting" = raw["presence"] === "resting" ? "resting" : "online";
  const rawLease = isPlainObj(raw["activeLease"]) ? raw["activeLease"] : null;
  const activeLease: ActiveDelegationLeaseView | null = rawLease && typeof rawLease["leaseId"] === "string" && typeof rawLease["expiresAt"] === "string"
    ? {
      leaseId: rawLease["leaseId"],
      scopeType: rawLease["scopeType"] === "repo" ? "repo" : "global",
      repo: asStr(rawLease["repo"]),
      maxDecisions: asNumOrNull(rawLease["maxDecisions"]) ?? 5,
      usedDecisions: asNumOrNull(rawLease["usedDecisions"]) ?? 0,
      grantedAt: asStr(rawLease["grantedAt"]) ?? "",
      expiresAt: rawLease["expiresAt"],
    }
    : null;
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
  const pendingDecisions: DelegationDecisionRecord[] = Array.isArray(raw["pendingDecisions"])
    ? raw["pendingDecisions"].filter(isPlainObj).map((d) => ({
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
  return {
    supported: true,
    presence,
    route: asStr(raw["route"]) ?? (presence === "resting" ? "lease" : "default_online"),
    ...(typeof raw["reason"] === "string" ? { reason: raw["reason"] } : {}),
    ...(typeof raw["enabled"] === "boolean" ? { enabled: raw["enabled"] } : {}),
    activeLease,
    remainingLeaseMs: asNumOrNull(raw["remainingLeaseMs"]),
    remainingBudget: asNumOrNull(raw["remainingBudget"]),
    scriptProbe,
    pendingDecisions,
  };
}

function mapRemoteWorktreeDiff(raw: unknown): WorktreeDiffSummaryView | null {
  if (!isPlainObj(raw)) return null;
  const [worktreePath, scope] = [asStr(raw["worktreePath"]), asStr(raw["scope"])];
  return worktreePath && (scope === "working" || scope === "branch" || scope === "clean")
    ? { worktreePath, scope, files: asCount(raw["files"]), added: asCount(raw["added"]), deleted: asCount(raw["deleted"]) }
    : null;
}

export async function buildPairedEnvSnapshot(
  envName: string,
  options: { readonly hostId: string; readonly hosts: readonly HostOptionView[]; readonly repoRoot?: string | null; readonly activeWorkspaceRepo?: string | null; readonly knownCliVersion?: string | null; readonly ops?: RemoteHostOps },
): Promise<V1PanelSnapshot> {
  const runRemote = defaultRunRemote(options.ops);
  const emptyDiscovery = { repos: [] as readonly RepoOptionView[], hiddenPaths: [] as readonly string[], ambiguousNames: [] as readonly string[], fromWorkspaceFallback: false };
  const repoDiscovery = await (options.ops?.listRepos
    ? options.ops.listRepos(envName).then((repos) => ({ ...emptyDiscovery, repos }))
    : listPairedEnvReposWithMetaAsync(envName, undefined, undefined, {
        ...(options.ops?.hostApi ? { hostApi: options.ops.hostApi } : {}), ...(options.ops?.resolveEnvId ? { envId: options.ops.resolveEnvId(envName) } : {}),
        ...(options.ops?.resolveRuntimeId ? { runtimeId: options.ops.resolveRuntimeId(envName) } : {}), ...(options.ops?.onWorktrees ? { onWorktrees: options.ops.onWorktrees } : {}),
      })
  ).catch((err) => { options.ops?.onDiag?.("warn", "remote.repos", options.hostId, `listRepos failed: ${err instanceof Error ? err.message : String(err)}`); return emptyDiscovery; });
  const { repos, hiddenPaths: hiddenPathsRaw } = repoDiscovery;
  const hiddenPathsSet = new Set(hiddenPathsRaw.map(normRepoPathKey).filter(Boolean));
  const ambiguousNamesSet = new Set(repoDiscovery.ambiguousNames.map((n) => n.toLowerCase()));
  const targetRepo = options.repoRoot ?? options.activeWorkspaceRepo ?? repos[0]?.path ?? null;

  const statusRes = await runRemote(envName, ["status", "--all", "--include-policy", "--compact", ...(targetRepo ? ["--repo-root", targetRepo] : [])]);
  const nowIso = new Date().toISOString();
  const baseSnap = (hostPatch: Partial<HostOptionView>) => ({
    hostId: options.hostId, hosts: options.hosts.map((h) => (h.hostId === options.hostId ? { ...h, ...hostPatch } : h)),
    pluginVersion: PLUGIN_VERSION, localCliPath: null, connection: `配对环境 ${envName}`, refreshedAt: nowIso,
  });

  if (!statusRes.ok || !statusRes.output?.data) {
    const cliMissing = Boolean(statusRes.cliMissing);
    let cliVersion = normalizeVersion(asStr(statusRes.output?.data?.["cliVersion"]));
    if (!cliMissing && !cliVersion && statusRes.output !== null) cliVersion = await probeRemoteVersion(runRemote, envName, options.hostId, options.ops);
    const cliUpdateAvailable = Boolean(cliVersion && compareSemver(PLUGIN_VERSION, cliVersion) > 0);
    const errText = cliUpdateAvailable ? `远端主机 ${envName} CLI 版本过旧（v${cliVersion}），请升级至 v${PLUGIN_VERSION}。` : (statusRes.error ?? `无法连接主机 ${envName}`);
    return {
      ...baseSnap({ reachable: Boolean(cliVersion) || cliMissing, stale: !cliVersion && !cliMissing, errorMessage: errText }),
      repos, ...(hiddenPathsRaw.length > 0 ? { hiddenRepoPaths: hiddenPathsRaw } : {}), repoRoot: targetRepo, cliVersion, cliMissing, cliUpdateAvailable,
      presence: "online", paused: false, hostError: errText, pipelines: [], policy: emptyPolicySummary("default", "policy/default.yaml"), dataStale: !cliMissing, lastSuccessAt: null,
    };
  }

  const data = statusRes.output.data;
  const hasRemotePipelines = Array.isArray(data["pipelines"]);
  const pipelines = hasRemotePipelines ? mapObjList(data["pipelines"], mapRemotePipeline) : [];
  let cliVersion = normalizeVersion(asStr(data["cliVersion"])) ?? normalizeVersion(options.knownCliVersion);
  const [policy, globalPolicy] = [parsePolicyPayload(data["policy"]), parseGlobalPolicyPayload(data["globalPolicy"])];
  if (!cliVersion) cliVersion = await probeRemoteVersion(runRemote, envName, options.hostId, options.ops);

  const cliUpdateAvailable = Boolean(cliVersion && compareSemver(PLUGIN_VERSION, cliVersion) > 0);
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
      const probe = await runRemote(envName, ["config", "path", "--scope", "repo", "--repo-root", r.path]).catch(() => null);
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
    if (!repos.some((r) => normRepoPathKey(r.path) === normRepoPathKey(reconcileRepo))) {
      const activePolRes = await loadRemoteScopedPolicy(envName, "repo", reconcileRepo, options.ops).catch(() => null);
      if (activePolRes?.ok && activePolRes.policy.source !== "error") {
        reconcilePolicyRepoPath = policyRepoPathOf(activePolRes.policy);
        reconcileRepoOverride = policyHasRepoOverride(activePolRes.policy);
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
  const worktreeDiff = mapRemoteWorktreeDiff(data["worktreeDiff"]);
  const rawPresence: "online" | "resting" = data["presence"] === "resting" ? "resting" : "online";
  const delegation = mapRemoteDelegation(data["delegation"], rawPresence);
  const hostError = !hasRemotePipelines ? `远端主机 ${envName} CLI 版本过旧${cliVersion ? `（v${cliVersion}）` : ""}，缺少流水线数据，请升级至 v${PLUGIN_VERSION}。` : null;

  return {
    ...baseSnap({ reachable: true, stale: false, errorMessage: null }),
    repos: effectiveRepos, ...(effectiveHiddenRawPaths.length > 0 ? { hiddenRepoPaths: effectiveHiddenRawPaths } : {}),
    repoRoot: effectiveRepo, cliVersion, cliMissing: false, cliUpdateAvailable,
    presence: delegation.presence, delegation, paused: data["paused"] === true, hostError, pipelines,
    ...(worktreeDiff ? { worktreeDiff } : {}), policy: policy ?? emptyPolicySummary("default", "policy/default.yaml"),
    ...(globalPolicy ? { globalPolicy } : {}), dataStale: false, lastSuccessAt: nowIso,
  };
}

export async function loadRemoteScopedPolicy(
  envName: string, scope: PolicyScope, repoRoot: string | null, ops: RemoteHostOps = {},
): Promise<{ readonly ok: boolean; readonly policy: PolicySummaryView; readonly error?: string }> {
  const args = scope === "global" ? ["config", "show", "--scope", "global"] : ["config", "show", "--scope", "effective", ...(repoRoot ? ["--repo-root", repoRoot] : [])];
  const res = await defaultRunRemote(ops)(envName, args);
  if (!res.ok || !res.output?.data) { const err = res.error ?? `远端 ${envName} 读取策略失败`; return { ok: false, policy: emptyPolicySummary("error", "", err), error: err }; }
  if (scope === "global") {
    const parsedGlobal = parseGlobalPolicyPayload(res.output.data);
    if (!parsedGlobal) { const err = `远端 ${envName} CLI 版本过旧，不支持全局默认策略，请在「系统」页升级 CLI 至 v${PLUGIN_VERSION}。`; return { ok: false, policy: emptyPolicySummary("error", "", err), error: err }; }
    return { ok: parsedGlobal.source !== "error", policy: parsedGlobal, ...(parsedGlobal.error ? { error: parsedGlobal.error } : {}) };
  }
  const parsed = parsePolicyPayload({ ok: true, ...res.output.data });
  const parseErr = `远端 ${envName} 返回的策略格式无法解析`;
  return parsed ? { ok: true, policy: parsed } : { ok: false, policy: emptyPolicySummary("error", "", parseErr), error: parseErr };
}

async function runRemoteConfigMutation(
  envName: string, args: readonly string[], failMsg: string, ops: RemoteHostOps,
  expectTarget?: { readonly repoRoot: string | null; readonly expectPath: string | undefined },
): Promise<RemoteConfigMutationResult> {
  if (expectTarget?.repoRoot && expectTarget.expectPath?.trim()) {
    const probe = await defaultRunRemote(ops)(envName, ["config", "path", "--scope", "repo", "--repo-root", expectTarget.repoRoot]).catch(() => null);
    const actualPath = probe?.ok && probe.output?.data ? asStr(probe.output.data["path"]) : null;
    if (actualPath && normRepoPathKey(actualPath) !== normRepoPathKey(expectTarget.expectPath)) return { ok: false, conflict: true, conflictKind: "target_path", error: REMOTE_TARGET_CONFLICT_MESSAGE };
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
  return { ok: false, conflict: true, conflictKind: isTarget ? "target_path" : "content_hash", error: isTarget ? REMOTE_TARGET_CONFLICT_MESSAGE : "文件已被其他地方修改，已重新读取" };
}

const scopedTargetArgs = (scope: PolicyScope, repoRoot: string | null, expectHash?: string, expectPath?: string): string[] => [
  ...(scope === "repo" && repoRoot ? ["--repo-root", repoRoot] : []), ...(expectHash ? ["--expect-hash", expectHash] : []), ...(scope === "repo" && expectPath ? ["--expect-path", expectPath] : []),
];

export const saveRemotePolicyPatch = (envName: string, repoRoot: string | null, patch: PolicySavePatch, ops: RemoteHostOps = {}, scopeOpts: { readonly scope?: PolicyScope; readonly expectHash?: string; readonly expectPath?: string } = {}) => {
  const scope = scopeOpts.scope ?? "repo";
  return runRemoteConfigMutation(
    envName, ["config", "set", ...(scopeOpts.scope ? ["--scope", scope] : []), ...scopedTargetArgs(scope, repoRoot, scopeOpts.expectHash, scopeOpts.expectPath), "--patch", JSON.stringify(patch)],
    `远端 ${envName} 保存策略失败`, ops, scope === "repo" ? { repoRoot, expectPath: scopeOpts.expectPath } : undefined,
  );
};
export const unsetRemotePolicyKeys = (envName: string, scope: PolicyScope, repoRoot: string | null, keys: readonly string[], expectHash: string | undefined, ops: RemoteHostOps = {}, expectPath?: string) =>
  runRemoteConfigMutation(envName, ["config", "unset", "--scope", scope, ...scopedTargetArgs(scope, repoRoot, expectHash, expectPath), ...keys], `远端 ${envName} 恢复继承失败`, ops, scope === "repo" ? { repoRoot, expectPath } : undefined);
export const promoteRemotePolicyKeys = (envName: string, repoRoot: string, keys: readonly string[], expectHashes: { readonly repo?: string; readonly global?: string; readonly repoPath?: string }, ops: RemoteHostOps = {}) =>
  runRemoteConfigMutation(
    envName,
    ["config", "promote", "--repo-root", repoRoot, ...(expectHashes.repo ? ["--expect-repo-hash", expectHashes.repo] : []), ...(expectHashes.global ? ["--expect-global-hash", expectHashes.global] : []), ...(expectHashes.repoPath ? ["--expect-repo-path", expectHashes.repoPath] : []), ...keys],
    `远端 ${envName} 设为全局默认失败`, ops, { repoRoot, expectPath: expectHashes.repoPath },
  );

export async function runRemotePolicyTest(envName: string, repoRoot: string, ops: RemoteHostOps = {}): Promise<PolicyTestView> {
  const res = await defaultRunRemote(ops)(envName, ["policy", "test", "--repo-root", repoRoot]);
  if (!res.ok || !res.output?.data) return { ok: false, error: res.error ?? `远端 ${envName} 策略试跑失败` };
  const d = res.output.data;
  const out: Record<string, unknown> = { ok: true };
  for (const k of ["action", "reason", "agent", "model", "effort", "family"] as const) if (typeof d[k] === "string") out[k] = d[k];
  if (typeof d["ruleIndex"] === "number" || d["ruleIndex"] === null) out["ruleIndex"] = d["ruleIndex"];
  if (typeof d["crossFamily"] === "boolean" || d["crossFamily"] === null) out["crossFamily"] = d["crossFamily"];
  return out as unknown as PolicyTestView;
}

const runRemoteSimpleCmd = async (envName: string, args: readonly string[], failMsg: string, ops: RemoteHostOps = {}) => {
  const res = await defaultRunRemote(ops)(envName, args);
  return res.ok ? { ok: true } : { ok: false, error: res.error ?? failMsg };
};
export const setRemotePresence = (envName: string, mode: "online" | "resting", ops: RemoteHostOps = {}) => runRemoteSimpleCmd(envName, ["presence", mode], "切换托管状态失败", ops);
export const setRemotePaused = (envName: string, paused: boolean, ops: RemoteHostOps = {}) => runRemoteSimpleCmd(envName, [paused ? "pause" : "resume"], "切换暂停状态失败", ops);

export async function grantRemoteDelegationLease(
  envName: string,
  opts: { readonly scopeType: "repo" | "global"; readonly repoRoot?: string | null; readonly forDuration?: string | null; readonly untilClock?: string | null; readonly maxDecisions?: number | null },
  ops: RemoteHostOps = {},
): Promise<{ readonly ok: boolean; readonly lease?: ActiveDelegationLeaseView | null; readonly error?: string }> {
  if (opts.scopeType === "repo" && !opts.repoRoot?.trim()) {
    return { ok: false, error: `远端 ${envName} 缺少目标仓库路径，拒绝签发仓库级租约` };
  }
  const args = [
    "presence", "resting",
    opts.scopeType === "repo" ? "--repo" : "--global",
    ...(opts.scopeType === "repo" && opts.repoRoot?.trim() ? ["--repo-root", opts.repoRoot.trim()] : []),
    ...(opts.untilClock ? ["--until", opts.untilClock] : opts.forDuration ? ["--for", opts.forDuration] : []),
    ...(opts.maxDecisions !== undefined && opts.maxDecisions !== null ? ["--max-decisions", String(opts.maxDecisions)] : []),
  ];
  const res = await defaultRunRemote(ops)(envName, args);
  if (!res.ok) return { ok: false, error: res.error ?? `远端 ${envName} 签发托管租约失败` };
  const rawLease = isPlainObj(res.output?.data?.["lease"]) ? res.output!.data!["lease"] as Record<string, unknown> : null;
  const lease: ActiveDelegationLeaseView | null = rawLease && typeof rawLease["leaseId"] === "string" && typeof rawLease["expiresAt"] === "string"
    ? {
      leaseId: rawLease["leaseId"],
      scopeType: rawLease["scopeType"] === "repo" ? "repo" : "global",
      repo: asStr(rawLease["repo"]),
      maxDecisions: asNumOrNull(rawLease["maxDecisions"]) ?? 5,
      usedDecisions: asNumOrNull(rawLease["usedDecisions"]) ?? 0,
      grantedAt: asStr(rawLease["grantedAt"]) ?? "",
      expiresAt: rawLease["expiresAt"],
    }
    : null;
  return { ok: true, lease };
}

export const revokeRemoteDelegationLease = (envName: string, repoRoot?: string | null, ops: RemoteHostOps = {}) =>
  runRemoteSimpleCmd(envName, ["presence", "online", ...(repoRoot ? ["--repo", "--repo-root", repoRoot] : [])], `远端 ${envName} 撤销托管租约失败`, ops);

export async function testRemoteDelegationScript(
  envName: string,
  script: string | null | undefined,
  ops: RemoteHostOps = {},
): Promise<V1DelegationTestScriptResponse> {
  const args = ["presence", "test-script", ...(script?.trim() ? ["--script", script.trim()] : [])];
  const res = await defaultRunRemote(ops)(envName, args);
  const d = res.output?.data;
  if (!d) return { ok: false, error: res.error ?? `远端 ${envName} 测试脚本失败` };
  return {
    ok: d["ok"] === true,
    ...(typeof d["script"] === "string" ? { script: d["script"] } : {}),
    ...(d["state"] === "online" || d["state"] === "resting" || d["state"] === "default" ? { state: d["state"] } : {}),
    ...(typeof d["reason"] === "string" || d["reason"] === null ? { reason: d["reason"] as string | null } : {}),
    ...(typeof d["error"] === "string" ? { error: d["error"] } : {}),
    ...(typeof d["durationMs"] === "number" ? { durationMs: d["durationMs"] } : {}),
  };
}

export async function reviewRemoteDelegationDecision(
  envName: string,
  caseId: string,
  action: "accept" | "rollback",
  ops: RemoteHostOps = {},
): Promise<{ readonly ok: boolean; readonly message?: string; readonly error?: string; readonly manualRequired?: boolean; readonly alreadyRolledBack?: boolean }> {
  const args = ["decide-review", caseId, action === "accept" ? "--accept" : "--rollback"];
  const res = await defaultRunRemote(ops)(envName, args);
  const data = isPlainObj(res.output?.data) ? res.output!.data! : null;
  if (data?.["alreadyRolledBack"] === true) {
    return { ok: true, alreadyRolledBack: true, message: `决策 ${caseId} 已回滚，跳过重复操作` };
  }
  if (data?.["manualRequired"] === true || (action === "rollback" && data?.["executed"] === false)) {
    const comp = isPlainObj(data["compensation"]) ? data["compensation"] : null;
    const summary = typeof comp?.["command"] === "string" && comp["command"].trim()
      ? comp["command"].trim()
      : typeof comp?.["summary"] === "string" && comp["summary"].trim()
        ? comp["summary"].trim()
        : "需人工执行补偿动作";
    const reason = typeof data["reason"] === "string" && data["reason"].trim() ? `（${data["reason"].trim()}）` : "";
    const nextCmd = typeof data["nextCommand"] === "string" && data["nextCommand"].trim() ? `；完成后运行 ${data["nextCommand"].trim()}` : "";
    return { ok: false, manualRequired: true, error: `需人工执行回滚${reason}：${summary}${nextCmd}` };
  }
  if (res.ok && (action === "accept" || data?.["executed"] === true)) {
    return { ok: true, message: action === "accept" ? `已确认采纳 ${caseId}` : `已执行补偿回滚 ${caseId}` };
  }
  return { ok: false, error: res.error ?? `远端 ${envName} 提交决策反馈失败` };
}

export async function loadRemoteQuotas(
  envName: string,
  ops: RemoteHostOps = {},
): Promise<{ readonly ok: boolean; readonly agents: readonly OrcaAgentQuotaSnapshot[]; readonly installedAgents?: readonly string[]; readonly fetchedAt?: string; readonly unsupported?: boolean; readonly error?: string }> {
  const res = await defaultRunRemote(ops)(envName, ["quotas"]);
  if (res.output?.error?.code === "UNKNOWN_COMMAND") {
    return { ok: false, agents: [], unsupported: true };
  }
  if (!res.ok || !res.output?.data) {
    return { ok: false, agents: [], error: res.error ?? `远端 ${envName} 读取配额失败` };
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
export interface RemoteInstallOptions {
  readonly reinstall?: boolean;
  readonly cliMissing?: boolean;
  readonly skipSelfUpgrade?: boolean;
}

const isAllowedSelfUpgradeFallback = (res: RemoteCliResult): boolean => {
  if (res.cliMissing) return true;
  const code = res.output?.error?.code ?? "";
  return code === "UNKNOWN_COMMAND" || code === "UPGRADE_DOWNLOAD_FAILED";
};

const isUncertainSelfUpgradeOutcome = (res: RemoteCliResult): boolean => {
  if (res.cliMissing) return false;
  const code = res.output?.error?.code ?? "";
  if (code === "INSTALL_LOCKED" || res.output === null) return true;
  const msg = `${res.error ?? ""} ${res.output?.error?.message ?? ""}`;
  return /Another OwlGate install is already in progress|timed out|ETIMEDOUT|未收到远端 CLI 结束标记/i.test(msg);
};

export async function installRemoteCli(
  envName: string, ops: RemoteHostOps = {}, installOpts: RemoteInstallOptions = {},
): Promise<{ readonly ok: boolean; readonly message: string }> {
  const hostId = `env:${envName}`;
  const runFallback = () => (ops.installCli ?? ((e) => installCliOnPairedEnv(e)))(envName);
  if (!installOpts.skipSelfUpgrade && !installOpts.cliMissing) {
    const runUpgrade = (args: readonly string[], timeoutMs: number) =>
      ops.runRemote
        ? ops.runRemote(envName, args)
        : runCliOnPairedEnv(envName, args, {
            timeoutMs,
            ...(ops.hostApi ? { hostApi: ops.hostApi } : {}), ...(ops.resolveEnvId ? { envId: ops.resolveEnvId(envName) } : {}),
            ...(ops.resolveRuntimeId ? { runtimeId: ops.resolveRuntimeId(envName) } : {}), ...(ops.onExecDiag ? { onExecDiag: ops.onExecDiag } : {}),
            ...(ops.onDiag ? { onDiag: (level, detail) => ops.onDiag!(level, "remote.upgrade", hostId, detail) } : {}),
            ...(ops.onWorktrees ? { onWorktrees: ops.onWorktrees } : {}),
          });
    const upgradeArgs = ["upgrade", "--version", PLUGIN_VERSION, ...(installOpts.reinstall ? ["--force"] : [])];
    const selfRes = await runUpgrade(upgradeArgs, 60_000).catch(
      (err): RemoteCliResult => ({ ok: false, output: null, error: err instanceof Error ? err.message : String(err) }),
    );
    if (selfRes.ok) {
      closeSyncTerminalForEnv(envName);
      const shimPreserved = selfRes.output?.data?.["shimPreserved"] === true;
      return {
        ok: true,
        message: shimPreserved ? `${envName} CLI 已自升级至 v${PLUGIN_VERSION}（已保留现有的非插件管理 shim）` : `${envName} CLI 已自升级至 v${PLUGIN_VERSION}`,
      };
    }
    if (isAllowedSelfUpgradeFallback(selfRes)) {
      ops.onDiag?.("info", "remote.upgrade", hostId, `self-upgrade fallback to bundled push: ${selfRes.cliMissing ? "CLI_MISSING" : (selfRes.output?.error?.code ?? "ERR")} ${selfRes.error ?? ""}`.trim());
      return runFallback();
    }
    if (isUncertainSelfUpgradeOutcome(selfRes)) {
      const probe = await runUpgrade(["version"], 12_000).catch(() => null);
      const probedVer = normalizeVersion(asStr(probe?.output?.data?.["version"]));
      if (probedVer === PLUGIN_VERSION) {
        closeSyncTerminalForEnv(envName);
        return { ok: true, message: `${envName} CLI 已完成升级至 v${PLUGIN_VERSION}` };
      }
      const errMsg = selfRes.error ?? `${envName} 自升级结果未确认（超时、通信中断或正在进行中），请稍后刷新状态。`;
      ops.onDiag?.("warn", "remote.upgrade", hostId, `self-upgrade uncertain outcome without fallback: ${errMsg}`);
      return { ok: false, message: errMsg };
    }
    const errMsg = selfRes.output?.error?.message ?? selfRes.error ?? `${envName} CLI 自升级失败`;
    ops.onDiag?.("warn", "remote.upgrade", hostId, `self-upgrade failed without fallback (${selfRes.output?.error?.code ?? "ERR"}): ${errMsg}`);
    return { ok: false, message: errMsg };
  }
  return runFallback();
}

function parseGuidanceStatusData(data: Record<string, unknown>): GuidanceStatusPayload | null {
  if (typeof data["enabled"] !== "boolean" || !Array.isArray(data["agents"])) return null;
  const agents = mapObjList<GuidanceAgentStatus>(data["agents"], (item) => {
    const id = typeof item["id"] === "string" ? item["id"] : null;
    const name = typeof item["name"] === "string" ? item["name"] : id;
    const rawState = typeof item["state"] === "string" ? item["state"] : "";
    if (!id || !name || !VALID_GUIDANCE_STATES.has(rawState as GuidanceAgentState)) return null;
    const configPaths = mapObjList(item["configPaths"], (p) => {
      const path = typeof p["path"] === "string" ? p["path"] : "";
      return path ? { path, installed: p["installed"] === true, ...(typeof p["trusted"] === "boolean" ? { trusted: p["trusted"] } : {}), ...(p["disabled"] === true ? { disabled: true } : {}) } : null;
    });
    return { id, name, supported: item["supported"] === true, state: rawState as GuidanceAgentState, reason: typeof item["reason"] === "string" ? item["reason"] : "", actionHint: typeof item["actionHint"] === "string" ? item["actionHint"] : null, configPaths };
  });
  return { enabled: data["enabled"], agents };
}

const formatRemoteGuidanceError = (envName: string, res: RemoteCliResult, fallback: string): string => {
  const msg = res.output?.error?.message ?? res.error ?? "";
  return res.output?.error?.code === "UNKNOWN_COMMAND" || msg.includes('未知命令 "guidance"')
    ? `远端 ${envName} CLI 版本过旧，请先在下方升级 CLI 后使用 Agent 自动提醒。`
    : msg || fallback;
};

export async function loadRemoteGuidanceStatus(envName: string, ops: RemoteHostOps = {}): Promise<{ readonly ok: boolean; readonly status?: GuidanceStatusPayload; readonly error?: string }> {
  const res = await defaultRunRemote(ops)(envName, ["guidance", "status"]);
  if (!res.ok || !res.output?.data) return { ok: false, error: formatRemoteGuidanceError(envName, res, `读取远端 ${envName} 自动提醒状态失败`) };
  const parsed = parseGuidanceStatusData(res.output.data);
  return parsed ? { ok: true, status: parsed } : { ok: false, error: `远端 ${envName} 返回的自动提醒状态格式无法解析` };
}

export async function runRemoteGuidanceAction(
  envName: string, action: "install" | "uninstall" | "on" | "off", agent: string | undefined, ops: RemoteHostOps = {},
): Promise<{ readonly ok: boolean; readonly status?: GuidanceStatusPayload; readonly warnings?: readonly string[]; readonly codexTrust?: CodexTrustReceipt; readonly error?: string }> {
  const res = await defaultRunRemote(ops)(envName, ["guidance", action, ...(agent ? ["--agent", agent] : [])]);
  if (!res.ok || !res.output?.data) return { ok: false, error: formatRemoteGuidanceError(envName, res, `远端 ${envName} 执行 guidance ${action} 失败`) };
  const [parsed, warnings, codexTrust] = [parseGuidanceStatusData(res.output.data), Array.isArray(res.output.warnings) ? res.output.warnings.filter((w): w is string => typeof w === "string") : [], parseCodexTrustReceipt(res.output.data["codexTrust"])];
  return { ok: true, ...(parsed ? { status: parsed } : {}), ...(warnings.length > 0 ? { warnings } : {}), ...(codexTrust ? { codexTrust } : {}) };
}
