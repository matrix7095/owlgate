import {
  parseCodexTrustReceipt,
  type CodexTrustReceipt,
  type GuidanceAgentState,
  type GuidanceAgentStatus,
  type GuidanceStatusPayload,
} from "../../kernel/guidance.js";
import {
  compareSemver,
  installCliOnPairedEnv,
  listPairedEnvReposWithMetaAsync,
  normalizeVersion,
  normRepoPathKey,
  PLUGIN_VERSION,
  reconcileActiveRepoIntoProjects,
  runCliOnPairedEnv,
  type HostApiBridge,
  type PairedEnvWorktreeEntry,
  type RemoteCliResult,
  type RemoteExecDiag,
  type RepoOptionView,
} from "./orca-env.js";
import { mergeScopedPolicyOverlays, parsePolicyObject, type PolicyScope } from "./policy-scope-store.js";
import {
  emptyPolicySummary,
  policyHasRepoOverride,
  type FindingView,
  type HostOptionView,
  type PipelineGroupState,
  type PipelineStepRulingView,
  type PipelineStepView,
  type PolicyConflictKind,
  type PolicyFieldSource,
  type PolicySavePatch,
  type PolicySummaryView,
  type PolicyTestView,
  type StepVerdict,
  type V1PanelSnapshot,
  type WorktreeDiffSummaryView,
  type WorktreePipelineView,
} from "./v1-panel-service.js";

const REMOTE_ROOT_PROBE_TTL_MS = 5 * 60 * 1000;
const REMOTE_TARGET_CONFLICT_MESSAGE = "策略目标文件已变更，已重新读取当前有效策略";
const VALID_GUIDANCE_STATES = new Set<GuidanceAgentState>([
  "active",
  "paused_by_switch",
  "not_installed",
  "partial",
  "needs_trust",
  "disabled_by_user",
  "unsupported",
]);

export interface RemoteHostOps {
  readonly runRemote?: (envName: string, args: readonly string[]) => Promise<RemoteCliResult>;
  readonly listRepos?: (envName: string) => Promise<readonly RepoOptionView[]>;
  readonly listWorktrees?: (envName: string, opts?: { readonly force?: boolean }) => Promise<readonly PairedEnvWorktreeEntry[]>;
  readonly installCli?: (envName: string) => Promise<{ readonly ok: boolean; readonly message: string }>;
  readonly hostApi?: HostApiBridge;
  readonly resolveEnvId?: (envName: string) => string | null;
  readonly resolveRuntimeId?: (envName: string) => string | null;
  readonly onExecDiag?: (diag: RemoteExecDiag) => void;
  readonly onDiag?: (level: "info" | "warn" | "error", event: string, hostId: string, detail: string) => void;
  readonly onWorktrees?: (envName: string, worktrees: readonly PairedEnvWorktreeEntry[]) => void;
}

const remoteRootProbeCache = new Map<string, { readonly valid: boolean; readonly atMs: number }>();

export function clearRemoteRootProbeCache(): void {
  remoteRootProbeCache.clear();
}

export function defaultRunRemote(ops?: RemoteHostOps): (envName: string, args: readonly string[]) => Promise<RemoteCliResult> {
  return (
    ops?.runRemote ??
    ((e, a) =>
      runCliOnPairedEnv(e, a, {
        ...(ops?.hostApi ? { hostApi: ops.hostApi } : {}),
        ...(ops?.resolveEnvId ? { envId: ops.resolveEnvId(e) } : {}),
        ...(ops?.resolveRuntimeId ? { runtimeId: ops.resolveRuntimeId(e) } : {}),
        ...(ops?.onExecDiag ? { onExecDiag: ops.onExecDiag } : {}),
        ...(ops?.onDiag ? { onDiag: (level, detail) => ops.onDiag!(level, "remote.transport", `env:${e}`, detail) } : {}),
        ...(ops?.onWorktrees ? { onWorktrees: ops.onWorktrees } : {}),
      }))
  );
}

const asStr = (v: unknown): string | null => (typeof v === "string" && v.trim().length > 0 ? v : null);
const asNumOrNull = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const isPlainObj = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const isPolicyConflict = (res: RemoteCliResult): boolean =>
  res.output?.error?.code === "POLICY_CONFLICT" || Boolean(res.error?.includes("POLICY_CONFLICT"));

const VALID_STEP_VERDICTS = new Set<StepVerdict>([
  "running",
  "block",
  "pass",
  "approve",
  "revise",
  "decided",
  "ruled",
  "skipped",
  "human",
  "error",
  "tampered",
]);
const VALID_PIPELINE_STATES = new Set<PipelineGroupState>(["running", "pass", "blocked", "human", "idle"]);

function mapRemoteFinding(raw: Record<string, unknown>): FindingView | null {
  const id = asStr(raw["id"]);
  const claim = asStr(raw["claim"]);
  if (!id || !claim) return null;
  const sev = raw["severity"] === "blocker" || raw["severity"] === "minor" ? raw["severity"] : "major";
  const st =
    raw["status"] === "resolved" || raw["status"] === "overruled" || raw["status"] === "upheld"
      ? raw["status"]
      : "open";
  const caseId = asStr(raw["caseId"]);
  return {
    ...(caseId ? { caseId } : {}),
    id,
    severity: sev,
    claim,
    file: asStr(raw["file"]),
    line: asNumOrNull(raw["line"]),
    acceptanceCriteria: asStr(raw["acceptanceCriteria"]),
    status: st,
    firstRound: asNumOrNull(raw["firstRound"]) ?? 1,
    lastRound: asNumOrNull(raw["lastRound"]) ?? 1,
    dispute: asStr(raw["dispute"]),
    rulingReason: asStr(raw["rulingReason"]),
  };
}

function mapRemotePipelineStep(raw: Record<string, unknown>): PipelineStepView | null {
  const key = asStr(raw["key"]);
  const caseId = asStr(raw["caseId"]);
  if (!key || !caseId) return null;
  const role: "reviewer" | "oracle" = raw["role"] === "oracle" ? "oracle" : "reviewer";
  const verdictRaw = asStr(raw["verdict"]) as StepVerdict | null;
  const verdict: StepVerdict = verdictRaw && VALID_STEP_VERDICTS.has(verdictRaw) ? verdictRaw : "block";
  const trig = isPlainObj(raw["trigger"]) ? raw["trigger"] : {};
  const strArr = (v: unknown): readonly string[] =>
    Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.length > 0) : [];
  const rawRulings = Array.isArray(raw["rulings"])
    ? raw["rulings"]
        .filter(isPlainObj)
        .map((r): PipelineStepRulingView | null => {
          const findingId = asStr(r["findingId"]) ?? asStr(r["finding_id"]);
          if (!findingId) return null;
          return {
            findingId,
            ruling: asStr(r["ruling"]) ?? "",
            reason: asStr(r["reason"]) ?? "",
          };
        })
        .filter((x): x is PipelineStepRulingView => x !== null)
    : [];
  const ruledIds = strArr(raw["ruledFindingIds"]);
  return {
    key,
    caseId,
    role,
    kind: asStr(raw["kind"]) ?? (role === "reviewer" ? "review" : "plan"),
    label: asStr(raw["label"]) ?? (role === "reviewer" ? `审查 R${asNumOrNull(raw["round"]) ?? 1}` : "方案"),
    round: asNumOrNull(raw["round"]) ?? 1,
    agent: asStr(raw["agent"]),
    model: asStr(raw["model"]),
    effort: asStr(raw["effort"]),
    family: asStr(raw["family"]),
    startedAt: asStr(raw["startedAt"]) ?? "",
    endedAt: asStr(raw["endedAt"]),
    durationMs: asNumOrNull(raw["durationMs"]),
    tokens: asNumOrNull(raw["tokens"]),
    verdict,
    conclusion: asStr(raw["conclusion"]),
    summary: asStr(raw["summary"]),
    trigger: {
      kind: asStr(trig["kind"]) ?? "manual",
      ruleIndex: asNumOrNull(trig["ruleIndex"]),
      reason: asStr(trig["reason"]) ?? "",
      headSha: asStr(trig["headSha"]),
    },
    raised: strArr(raw["raised"]),
    resolved: strArr(raw["resolved"]),
    ...(asStr(raw["targetCaseId"]) ? { targetCaseId: asStr(raw["targetCaseId"])! } : {}),
    ...(ruledIds.length > 0 ? { ruledFindingIds: ruledIds } : {}),
    ...(rawRulings.length > 0 ? { rulings: rawRulings } : {}),
    sessionId: asStr(raw["sessionId"]),
    terminalHandle: asStr(raw["terminalHandle"]),
    sessionAlive: raw["sessionAlive"] === true,
  };
}

function mapRemotePipeline(raw: Record<string, unknown>): WorktreePipelineView | null {
  const worktreePath = asStr(raw["worktreePath"]);
  if (!worktreePath) return null;
  const stateRaw = asStr(raw["state"]) as PipelineGroupState | null;
  const state: PipelineGroupState = stateRaw && VALID_PIPELINE_STATES.has(stateRaw) ? stateRaw : "idle";
  const totalsObj = isPlainObj(raw["totals"]) ? raw["totals"] : {};
  const steps = (Array.isArray(raw["steps"]) ? raw["steps"] : [])
    .filter(isPlainObj)
    .map(mapRemotePipelineStep)
    .filter((x): x is PipelineStepView => x !== null);
  const findings = (Array.isArray(raw["findings"]) ? raw["findings"] : [])
    .filter(isPlainObj)
    .map(mapRemoteFinding)
    .filter((x): x is FindingView => x !== null);
  return {
    worktreePath,
    repo: asStr(raw["repo"]) ?? "",
    branch: asStr(raw["branch"]),
    updatedAt: asStr(raw["updatedAt"]) ?? "",
    state,
    totals: {
      durationMs: asNumOrNull(totalsObj["durationMs"]),
      tokens: asNumOrNull(totalsObj["tokens"]),
      findings: asNumOrNull(totalsObj["findings"]) ?? findings.length,
      resolved: asNumOrNull(totalsObj["resolved"]) ?? 0,
      open: asNumOrNull(totalsObj["open"]) ?? 0,
    },
    steps,
    findings,
  };
}

function parsePolicyLayers(raw: unknown): { readonly global?: string | null; readonly repo?: string | null } | undefined {
  if (!isPlainObj(raw)) return undefined;
  const global = typeof raw["global"] === "string" || raw["global"] === null ? (raw["global"] as string | null) : undefined;
  const repo = typeof raw["repo"] === "string" || raw["repo"] === null ? (raw["repo"] as string | null) : undefined;
  if (global === undefined && repo === undefined) return undefined;
  return { ...(global !== undefined ? { global } : {}), ...(repo !== undefined ? { repo } : {}) };
}

function parseFieldSources(raw: unknown): Readonly<Record<string, PolicyFieldSource>> | undefined {
  if (!isPlainObj(raw)) return undefined;
  const out: Record<string, PolicyFieldSource> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (v === "default" || v === "global" || v === "repo") out[k] = v;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function parseLayerHashes(raw: unknown): { readonly global: string | null; readonly repo: string | null } | undefined {
  if (!isPlainObj(raw)) return undefined;
  return {
    global: typeof raw["global"] === "string" ? raw["global"] : null,
    repo: typeof raw["repo"] === "string" ? raw["repo"] : null,
  };
}

function parsePolicyPayload(raw: unknown): PolicySummaryView | null {
  if (!isPlainObj(raw)) return null;
  const path = asStr(raw["path"]) ?? ".owlgate/policy.yaml";
  const layers = parsePolicyLayers(raw["layers"]);
  const fieldSources = parseFieldSources(raw["fieldSources"]);
  const hashes = parseLayerHashes(raw["hashes"]);
  if (raw["ok"] === false) {
    const errRepoLayer = layers?.repo ?? (raw["source"] === "repo" ? (asStr(raw["path"]) ?? undefined) : undefined);
    const errLayers = errRepoLayer ? { ...(layers ?? {}), repo: errRepoLayer } : layers;
    return {
      ...emptyPolicySummary("error", path, asStr(raw["error"]) ?? "策略配置错误"),
      ...(errLayers ? { layers: errLayers } : {}),
      ...(hashes ? { hashes } : {}),
    };
  }
  const source: "repo" | "global" | "default" = raw["source"] === "repo" ? "repo" : raw["source"] === "global" ? "global" : "default";
  return parsePolicyObject(raw["policy"], source, path, {
    ...(layers ? { layers } : {}),
    ...(fieldSources ? { fieldSources } : {}),
    ...(hashes ? { hashes } : {}),
  });
}

function parseGlobalPolicyPayload(raw: unknown): PolicySummaryView | null {
  if (!isPlainObj(raw) || raw["scope"] !== "global") return null;
  const globalPath = asStr(raw["path"]) ?? "~/.config/owlgate/policy.yaml";
  const hashes = parseLayerHashes(raw["hashes"]) ?? { global: asStr(raw["hash"]), repo: null };
  if (raw["ok"] === false) {
    return { ...emptyPolicySummary("error", globalPath, asStr(raw["error"]) ?? "全局策略配置错误"), hashes };
  }
  return mergeScopedPolicyOverlays(isPlainObj(raw["layer"]) ? raw["layer"] : {}, {}, {
    globalPath,
    repoPath: null,
    globalExists: raw["exists"] === true,
    repoExists: false,
    hashes,
  });
}

async function probeRemoteVersion(
  runRemote: (envName: string, args: readonly string[]) => Promise<RemoteCliResult>,
  envName: string,
  hostId: string,
  ops?: RemoteHostOps,
): Promise<string | null> {
  const verRes = await runRemote(envName, ["version"]).catch((err) => {
    const detail = err instanceof Error ? err.message : String(err);
    ops?.onDiag?.("warn", "remote.version", hostId, `version probe failed: ${detail}`);
    return null;
  });
  return verRes?.ok && verRes.output?.data ? normalizeVersion(asStr(verRes.output.data["version"])) : null;
}

function isStrictSubdirOf(childPath: string, parentPath: string): boolean {
  const normChild = normRepoPathKey(childPath);
  const normParent = normRepoPathKey(parentPath);
  return (
    Boolean(normChild && normParent) &&
    normChild !== normParent &&
    (normChild.startsWith(`${normParent}/`) || normChild.startsWith(`${normParent}\\`))
  );
}

const policyRepoPathOf = (p: PolicySummaryView | null | undefined): string | null =>
  p?.layers?.repo ?? (p?.source === "repo" ? p.path : null);
const matchesHiddenPolicyPath = (policyPath: string | null, hiddenSet: ReadonlySet<string>): boolean => {
  const normPol = policyPath ? normRepoPathKey(policyPath) : "";
  return Boolean(normPol) && Array.from(hiddenSet).some((h) => normPol === normRepoPathKey(`${h}/.owlgate/policy.yaml`));
};

function mapRemoteWorktreeDiff(raw: unknown): WorktreeDiffSummaryView | null {
  if (!isPlainObj(raw)) return null;
  const worktreePath = asStr(raw["worktreePath"]);
  const scopeRaw = asStr(raw["scope"]);
  if (!worktreePath || (scopeRaw !== "working" && scopeRaw !== "branch" && scopeRaw !== "clean")) return null;
  const files = typeof raw["files"] === "number" && Number.isFinite(raw["files"]) ? Math.max(0, Math.round(raw["files"])) : 0;
  const added = typeof raw["added"] === "number" && Number.isFinite(raw["added"]) ? Math.max(0, Math.round(raw["added"])) : 0;
  const deleted = typeof raw["deleted"] === "number" && Number.isFinite(raw["deleted"]) ? Math.max(0, Math.round(raw["deleted"])) : 0;
  return { worktreePath, scope: scopeRaw, files, added, deleted };
}

export async function buildPairedEnvSnapshot(
  envName: string,
  options: {
    readonly hostId: string;
    readonly hosts: readonly HostOptionView[];
    readonly repoRoot?: string | null;
    readonly activeWorkspaceRepo?: string | null;
    readonly knownCliVersion?: string | null;
    readonly ops?: RemoteHostOps;
  },
): Promise<V1PanelSnapshot> {
  const runRemote = defaultRunRemote(options.ops);
  const emptyDiscovery = {
    repos: [] as readonly RepoOptionView[],
    hiddenPaths: [] as readonly string[],
    ambiguousNames: [] as readonly string[],
    fromWorkspaceFallback: false,
  };
  const repoDiscovery = await (options.ops?.listRepos
    ? options.ops.listRepos(envName).then((repos) => ({ ...emptyDiscovery, repos }))
    : listPairedEnvReposWithMetaAsync(envName, undefined, undefined, {
        ...(options.ops?.hostApi ? { hostApi: options.ops.hostApi } : {}),
        ...(options.ops?.resolveEnvId ? { envId: options.ops.resolveEnvId(envName) } : {}),
        ...(options.ops?.resolveRuntimeId ? { runtimeId: options.ops.resolveRuntimeId(envName) } : {}),
        ...(options.ops?.onWorktrees ? { onWorktrees: options.ops.onWorktrees } : {}),
      })
  ).catch((err) => {
    options.ops?.onDiag?.("warn", "remote.repos", options.hostId, `listRepos failed: ${err instanceof Error ? err.message : String(err)}`);
    return emptyDiscovery;
  });
  const { repos, hiddenPaths: hiddenPathsRaw } = repoDiscovery;
  const hiddenPathsSet = new Set(hiddenPathsRaw.map(normRepoPathKey).filter(Boolean));
  const ambiguousNamesSet = new Set(repoDiscovery.ambiguousNames.map((n) => n.toLowerCase()));
  const targetRepo = options.repoRoot ?? options.activeWorkspaceRepo ?? repos[0]?.path ?? null;

  const statusRes = await runRemote(envName, [
    "status",
    "--all",
    "--include-policy",
    ...(targetRepo ? ["--repo-root", targetRepo] : []),
  ]);
  const nowIso = new Date().toISOString();
  const baseSnap = (hostPatch: Partial<HostOptionView>) => ({
    hostId: options.hostId,
    hosts: options.hosts.map((h) => (h.hostId === options.hostId ? { ...h, ...hostPatch } : h)),
    pluginVersion: PLUGIN_VERSION,
    localCliPath: null,
    connection: `配对环境 ${envName}`,
    refreshedAt: nowIso,
  });

  if (!statusRes.ok || !statusRes.output?.data) {
    const cliMissing = Boolean(statusRes.cliMissing);
    let cliVersion = normalizeVersion(asStr(statusRes.output?.data?.["cliVersion"]));
    if (!cliMissing && !cliVersion && statusRes.output !== null) {
      cliVersion = await probeRemoteVersion(runRemote, envName, options.hostId, options.ops);
    }
    const cliUpdateAvailable = Boolean(cliVersion && compareSemver(PLUGIN_VERSION, cliVersion) > 0);
    const errText = cliUpdateAvailable
      ? `远端主机 ${envName} CLI 版本过旧（v${cliVersion}），请升级至 v${PLUGIN_VERSION}。`
      : (statusRes.error ?? `无法连接主机 ${envName}`);
    return {
      ...baseSnap({ reachable: Boolean(cliVersion) || cliMissing, stale: !cliVersion && !cliMissing, errorMessage: errText }),
      repos,
      ...(hiddenPathsRaw.length > 0 ? { hiddenRepoPaths: hiddenPathsRaw } : {}),
      repoRoot: targetRepo,
      cliVersion,
      cliMissing,
      cliUpdateAvailable,
      presence: "online",
      paused: false,
      hostError: errText,
      pipelines: [],
      policy: emptyPolicySummary("default", "policy/default.yaml"),
      dataStale: !cliMissing,
      lastSuccessAt: null,
    };
  }

  const data = statusRes.output.data;
  const mapRows = <T,>(raw: unknown, fn: (r: Record<string, unknown>) => T | null): T[] =>
    (Array.isArray(raw) ? raw : []).filter(isPlainObj).map(fn).filter((x): x is T => x !== null);
  const hasRemotePipelines = Array.isArray(data["pipelines"]);
  const pipelines = hasRemotePipelines ? mapRows(data["pipelines"], mapRemotePipeline) : [];

  let cliVersion = normalizeVersion(asStr(data["cliVersion"])) ?? normalizeVersion(options.knownCliVersion);
  const policy = parsePolicyPayload(data["policy"]);
  const globalPolicy = parseGlobalPolicyPayload(data["globalPolicy"]);
  if (!cliVersion) cliVersion = await probeRemoteVersion(runRemote, envName, options.hostId, options.ops);

  const cliUpdateAvailable = Boolean(cliVersion && compareSemver(PLUGIN_VERSION, cliVersion) > 0);
  const effectiveRepo = targetRepo ?? asStr(data["repoRoot"]) ?? pipelines[0]?.worktreePath ?? null;

  const activeRepoOverride = policyHasRepoOverride(policy);
  const activePolicyRepoPath = policyRepoPathOf(policy);
  const effectiveHiddenPaths = new Set(hiddenPathsSet);
  const effectiveHiddenRawPaths = [...hiddenPathsRaw];
  const markHiddenPath = (rawPath: string) => {
    const normP = normRepoPathKey(rawPath);
    if (!normP || effectiveHiddenPaths.has(normP)) return;
    effectiveHiddenPaths.add(normP);
    effectiveHiddenRawPaths.push(rawPath);
  };
  const remoteReportedRepoRoot = "repoRoot" in data ? asStr(data["repoRoot"]) : undefined;
  const activeIsNonGitOrNestedSubdir = Boolean(
    effectiveRepo &&
      "repoRoot" in data &&
      (data["repoRoot"] === null || (remoteReportedRepoRoot && isStrictSubdirOf(effectiveRepo, remoteReportedRepoRoot))),
  );
  if (effectiveRepo && (activeIsNonGitOrNestedSubdir || matchesHiddenPolicyPath(activePolicyRepoPath, hiddenPathsSet))) {
    markHiddenPath(effectiveRepo);
  }

  if (repoDiscovery.fromWorkspaceFallback && repos.length > 0) {
    const normTarget = targetRepo ? normRepoPathKey(targetRepo) : "";
    const nowMs = Date.now();
    for (const r of repos) {
      const normR = normRepoPathKey(r.path);
      if (effectiveHiddenPaths.has(normR)) continue;
      const cacheKey = `${options.hostId}\0${normR}`;
      if (normTarget && normR === normTarget) {
        if (activeIsNonGitOrNestedSubdir) {
          markHiddenPath(r.path);
          remoteRootProbeCache.set(cacheKey, { valid: false, atMs: nowMs });
        } else if ("repoRoot" in data) {
          remoteRootProbeCache.set(cacheKey, { valid: true, atMs: nowMs });
        }
        continue;
      }
      const cached = remoteRootProbeCache.get(cacheKey);
      if (cached && nowMs - cached.atMs < REMOTE_ROOT_PROBE_TTL_MS) {
        if (!cached.valid) markHiddenPath(r.path);
        continue;
      }
      const probe = await runRemote(envName, ["config", "path", "--scope", "repo", "--repo-root", r.path]).catch(() => null);
      if (!probe || probe.output === null) continue;
      if (!probe.ok || probe.output.ok === false) {
        markHiddenPath(r.path);
        remoteRootProbeCache.set(cacheKey, { valid: false, atMs: nowMs });
        continue;
      }
      const reportedRepoRoot = asStr(probe.output.data?.["repoRoot"]);
      const valid = reportedRepoRoot ? !isStrictSubdirOf(r.path, reportedRepoRoot) : true;
      if (!valid) markHiddenPath(r.path);
      remoteRootProbeCache.set(cacheKey, { valid, atMs: nowMs });
    }
  }

  const reconcileRepo = options.activeWorkspaceRepo ?? effectiveRepo;
  let reconcilePolicyRepoPath = activePolicyRepoPath;
  let reconcileRepoOverride = activeRepoOverride;
  if (
    reconcileRepo &&
    (!effectiveRepo || normRepoPathKey(reconcileRepo) !== normRepoPathKey(effectiveRepo))
  ) {
    reconcilePolicyRepoPath = null;
    reconcileRepoOverride = undefined;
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
    activePolicyRepoPath: reconcilePolicyRepoPath,
    activeRepoOverride: reconcileRepoOverride,
    hiddenPaths: effectiveHiddenPaths,
    ambiguousNames: ambiguousNamesSet,
  });
  if (
    effectiveRepo &&
    activeRepoOverride !== undefined &&
    reconcileRepo &&
    normRepoPathKey(effectiveRepo) !== normRepoPathKey(reconcileRepo)
  ) {
    const normEff = normRepoPathKey(effectiveRepo);
    effectiveRepos = effectiveRepos.map((r) =>
      normRepoPathKey(r.path) === normEff && r.hasOverride === undefined ? { ...r, hasOverride: activeRepoOverride } : r,
    );
  }

  const worktreeDiff = mapRemoteWorktreeDiff(data["worktreeDiff"]);
  const hostError = !hasRemotePipelines
    ? `远端主机 ${envName} CLI 版本过旧${cliVersion ? `（v${cliVersion}）` : ""}，缺少流水线数据，请升级至 v${PLUGIN_VERSION}。`
    : null;

  return {
    ...baseSnap({ reachable: true, stale: false, errorMessage: null }),
    repos: effectiveRepos,
    ...(effectiveHiddenRawPaths.length > 0 ? { hiddenRepoPaths: effectiveHiddenRawPaths } : {}),
    repoRoot: effectiveRepo,
    cliVersion,
    cliMissing: false,
    cliUpdateAvailable,
    presence: data["presence"] === "resting" ? "resting" : "online",
    paused: data["paused"] === true,
    hostError,
    pipelines,
    ...(worktreeDiff ? { worktreeDiff } : {}),
    policy: policy ?? emptyPolicySummary("default", "policy/default.yaml"),
    ...(globalPolicy ? { globalPolicy } : {}),
    dataStale: false,
    lastSuccessAt: nowIso,
  };
}

export async function loadRemoteScopedPolicy(
  envName: string,
  scope: PolicyScope,
  repoRoot: string | null,
  ops: RemoteHostOps = {},
): Promise<{ readonly ok: boolean; readonly policy: PolicySummaryView; readonly error?: string }> {
  const args =
    scope === "global"
      ? ["config", "show", "--scope", "global"]
      : ["config", "show", "--scope", "effective", ...(repoRoot ? ["--repo-root", repoRoot] : [])];
  const res = await defaultRunRemote(ops)(envName, args);
  if (!res.ok || !res.output?.data) {
    const err = res.error ?? `远端 ${envName} 读取策略失败`;
    return { ok: false, policy: emptyPolicySummary("error", "", err), error: err };
  }
  const d = res.output.data;
  if (scope === "global") {
    const parsedGlobal = parseGlobalPolicyPayload(d);
    if (!parsedGlobal) {
      const err = `远端 ${envName} CLI 版本过旧，不支持全局默认策略，请在「系统」页升级 CLI 至 v${PLUGIN_VERSION}。`;
      return { ok: false, policy: emptyPolicySummary("error", "", err), error: err };
    }
    return { ok: parsedGlobal.source !== "error", policy: parsedGlobal, ...(parsedGlobal.error ? { error: parsedGlobal.error } : {}) };
  }
  const parsed = parsePolicyPayload({ ok: true, ...d });
  const parseErr = `远端 ${envName} 返回的策略格式无法解析`;
  return parsed ? { ok: true, policy: parsed } : { ok: false, policy: emptyPolicySummary("error", "", parseErr), error: parseErr };
}

export interface RemoteConfigMutationResult {
  readonly ok: boolean;
  readonly conflict?: boolean;
  readonly conflictKind?: PolicyConflictKind;
  readonly error?: string;
  readonly hash?: string | null;
  readonly globalHash?: string | null;
  readonly repoHash?: string | null;
  readonly path?: string | null;
  readonly globalPath?: string | null;
  readonly repoPath?: string | null;
  readonly policy?: unknown;
}

async function runRemoteConfigMutation(
  envName: string,
  args: readonly string[],
  failMsg: string,
  ops: RemoteHostOps,
  expectTarget?: { readonly repoRoot: string | null; readonly expectPath: string | undefined },
): Promise<RemoteConfigMutationResult> {
  if (expectTarget?.repoRoot && expectTarget.expectPath?.trim()) {
    const probeArgs = ["config", "path", "--scope", "repo", "--repo-root", expectTarget.repoRoot];
    const probe = await defaultRunRemote(ops)(envName, probeArgs).catch(() => null);
    const actualPath = probe?.ok && probe.output?.data ? asStr(probe.output.data["path"]) : null;
    if (actualPath && normRepoPathKey(actualPath) !== normRepoPathKey(expectTarget.expectPath)) {
      return { ok: false, conflict: true, conflictKind: "target_path", error: REMOTE_TARGET_CONFLICT_MESSAGE };
    }
  }
  const res = await defaultRunRemote(ops)(envName, args);
  if (res.ok) {
    const d = res.output?.data;
    return {
      ok: true,
      ...(typeof d?.["hash"] === "string" ? { hash: d["hash"] } : {}),
      ...(typeof d?.["globalHash"] === "string" ? { globalHash: d["globalHash"] } : {}),
      ...(typeof d?.["repoHash"] === "string" || d?.["repoHash"] === null ? { repoHash: d["repoHash"] as string | null } : {}),
      ...(typeof d?.["path"] === "string" ? { path: d["path"] } : {}),
      ...(typeof d?.["globalPath"] === "string" ? { globalPath: d["globalPath"] } : {}),
      ...(typeof d?.["repoPath"] === "string" ? { repoPath: d["repoPath"] } : {}),
      ...(d?.["policy"] && typeof d["policy"] === "object" ? { policy: d["policy"] } : {}),
    };
  }
  if (!isPolicyConflict(res)) return { ok: false, error: res.error ?? failMsg };
  const isTargetChanged = Boolean(res.error?.includes("Policy target changed"));
  return {
    ok: false,
    conflict: true,
    conflictKind: isTargetChanged ? "target_path" : "content_hash",
    error: isTargetChanged ? REMOTE_TARGET_CONFLICT_MESSAGE : "文件已被其他地方修改，已重新读取",
  };
}

const scopedTargetArgs = (
  scope: PolicyScope,
  repoRoot: string | null,
  expectHash: string | undefined,
  expectPath: string | undefined,
): string[] => [
  ...(scope === "repo" && repoRoot ? ["--repo-root", repoRoot] : []),
  ...(expectHash ? ["--expect-hash", expectHash] : []),
  ...(scope === "repo" && expectPath ? ["--expect-path", expectPath] : []),
];

export function saveRemotePolicyPatch(
  envName: string,
  repoRoot: string | null,
  patch: PolicySavePatch,
  ops: RemoteHostOps = {},
  scopeOpts: { readonly scope?: PolicyScope; readonly expectHash?: string; readonly expectPath?: string } = {},
) {
  const scope = scopeOpts.scope ?? "repo";
  return runRemoteConfigMutation(
    envName,
    [
      "config",
      "set",
      ...(scopeOpts.scope ? ["--scope", scope] : []),
      ...scopedTargetArgs(scope, repoRoot, scopeOpts.expectHash, scopeOpts.expectPath),
      "--patch",
      JSON.stringify(patch),
    ],
    `远端 ${envName} 保存策略失败`,
    ops,
    scope === "repo" ? { repoRoot, expectPath: scopeOpts.expectPath } : undefined,
  );
}

export function unsetRemotePolicyKeys(
  envName: string,
  scope: PolicyScope,
  repoRoot: string | null,
  keys: readonly string[],
  expectHash: string | undefined,
  ops: RemoteHostOps = {},
  expectPath?: string,
) {
  return runRemoteConfigMutation(
    envName,
    ["config", "unset", "--scope", scope, ...scopedTargetArgs(scope, repoRoot, expectHash, expectPath), ...keys],
    `远端 ${envName} 恢复继承失败`,
    ops,
    scope === "repo" ? { repoRoot, expectPath } : undefined,
  );
}

export function promoteRemotePolicyKeys(
  envName: string,
  repoRoot: string,
  keys: readonly string[],
  expectHashes: { readonly repo?: string; readonly global?: string; readonly repoPath?: string },
  ops: RemoteHostOps = {},
) {
  return runRemoteConfigMutation(
    envName,
    [
      "config",
      "promote",
      "--repo-root",
      repoRoot,
      ...(expectHashes.repo ? ["--expect-repo-hash", expectHashes.repo] : []),
      ...(expectHashes.global ? ["--expect-global-hash", expectHashes.global] : []),
      ...(expectHashes.repoPath ? ["--expect-repo-path", expectHashes.repoPath] : []),
      ...keys,
    ],
    `远端 ${envName} 设为全局默认失败`,
    ops,
    { repoRoot, expectPath: expectHashes.repoPath },
  );
}

export async function runRemotePolicyTest(
  envName: string,
  repoRoot: string,
  ops: RemoteHostOps = {},
): Promise<PolicyTestView> {
  const res = await defaultRunRemote(ops)(envName, ["policy", "test", "--repo-root", repoRoot]);
  if (!res.ok || !res.output?.data) return { ok: false, error: res.error ?? `远端 ${envName} 策略试跑失败` };
  const d = res.output.data;
  const out: Record<string, unknown> = { ok: true };
  for (const k of ["action", "reason", "agent", "model", "effort", "family"] as const) {
    if (typeof d[k] === "string") out[k] = d[k];
  }
  if (typeof d["ruleIndex"] === "number" || d["ruleIndex"] === null) out["ruleIndex"] = d["ruleIndex"];
  if (typeof d["crossFamily"] === "boolean" || d["crossFamily"] === null) out["crossFamily"] = d["crossFamily"];
  return out as unknown as PolicyTestView;
}

async function runRemoteSimpleCmd(envName: string, args: readonly string[], failMsg: string, ops: RemoteHostOps = {}) {
  const res = await defaultRunRemote(ops)(envName, args);
  return res.ok ? { ok: true } : { ok: false, error: res.error ?? failMsg };
}

export const setRemotePresence = (envName: string, mode: "online" | "resting", ops: RemoteHostOps = {}) =>
  runRemoteSimpleCmd(envName, ["presence", mode], "切换托管状态失败", ops);

export const setRemotePaused = (envName: string, paused: boolean, ops: RemoteHostOps = {}) =>
  runRemoteSimpleCmd(envName, [paused ? "pause" : "resume"], "切换暂停状态失败", ops);

export const installRemoteCli = (envName: string, ops: RemoteHostOps = {}) =>
  (ops.installCli ?? ((e) => installCliOnPairedEnv(e)))(envName);

function parseGuidanceStatusData(data: Record<string, unknown>): GuidanceStatusPayload | null {
  if (typeof data["enabled"] !== "boolean" || !Array.isArray(data["agents"])) return null;
  const agents: GuidanceAgentStatus[] = [];
  for (const item of data["agents"]) {
    if (!isPlainObj(item)) continue;
    const id = typeof item["id"] === "string" ? item["id"] : null;
    const name = typeof item["name"] === "string" ? item["name"] : id;
    const rawState = typeof item["state"] === "string" ? item["state"] : "";
    if (!id || !name || !VALID_GUIDANCE_STATES.has(rawState as GuidanceAgentState)) continue;
    const configPaths = Array.isArray(item["configPaths"])
      ? item["configPaths"]
          .filter(isPlainObj)
          .map((p) => ({
            path: typeof p["path"] === "string" ? p["path"] : "",
            installed: p["installed"] === true,
            ...(typeof p["trusted"] === "boolean" ? { trusted: p["trusted"] } : {}),
            ...(p["disabled"] === true ? { disabled: true } : {}),
          }))
          .filter((p) => p.path.length > 0)
      : [];
    agents.push({
      id,
      name,
      supported: item["supported"] === true,
      state: rawState as GuidanceAgentState,
      reason: typeof item["reason"] === "string" ? item["reason"] : "",
      actionHint: typeof item["actionHint"] === "string" ? item["actionHint"] : null,
      configPaths,
    });
  }
  return { enabled: data["enabled"], agents };
}

function formatRemoteGuidanceError(envName: string, res: RemoteCliResult, fallback: string): string {
  const msg = res.output?.error?.message ?? res.error ?? "";
  if (res.output?.error?.code === "UNKNOWN_COMMAND" || msg.includes('未知命令 "guidance"')) {
    return `远端 ${envName} CLI 版本过旧，请先在下方升级 CLI 后使用 Agent 自动提醒。`;
  }
  return msg || fallback;
}

export async function loadRemoteGuidanceStatus(
  envName: string,
  ops: RemoteHostOps = {},
): Promise<{ readonly ok: boolean; readonly status?: GuidanceStatusPayload; readonly error?: string }> {
  const res = await defaultRunRemote(ops)(envName, ["guidance", "status"]);
  if (!res.ok || !res.output?.data) {
    return { ok: false, error: formatRemoteGuidanceError(envName, res, `读取远端 ${envName} 自动提醒状态失败`) };
  }
  const parsed = parseGuidanceStatusData(res.output.data);
  return parsed ? { ok: true, status: parsed } : { ok: false, error: `远端 ${envName} 返回的自动提醒状态格式无法解析` };
}

export async function runRemoteGuidanceAction(
  envName: string,
  action: "install" | "uninstall" | "on" | "off",
  agent: string | undefined,
  ops: RemoteHostOps = {},
): Promise<{
  readonly ok: boolean;
  readonly status?: GuidanceStatusPayload;
  readonly warnings?: readonly string[];
  readonly codexTrust?: CodexTrustReceipt;
  readonly error?: string;
}> {
  const res = await defaultRunRemote(ops)(envName, ["guidance", action, ...(agent ? ["--agent", agent] : [])]);
  if (!res.ok || !res.output?.data) {
    return { ok: false, error: formatRemoteGuidanceError(envName, res, `远端 ${envName} 执行 guidance ${action} 失败`) };
  }
  const parsed = parseGuidanceStatusData(res.output.data);
  const warnings = Array.isArray(res.output.warnings)
    ? res.output.warnings.filter((w): w is string => typeof w === "string")
    : [];
  const codexTrust = parseCodexTrustReceipt(res.output.data["codexTrust"]);
  return {
    ok: true,
    ...(parsed ? { status: parsed } : {}),
    ...(warnings.length > 0 ? { warnings } : {}),
    ...(codexTrust ? { codexTrust } : {}),
  };
}
