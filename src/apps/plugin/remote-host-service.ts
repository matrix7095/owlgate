import { basename } from "node:path";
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
  isNestedWorktreePath,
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
import { mergeScopedPolicyOverlays, parsePolicyObjectCompat, type PolicyScope } from "./policy-scope-store.js";
import {
  emptyPolicySummary,
  type HostOptionView,
  type OracleRowView,
  type PolicyFieldSource,
  type PolicySavePatch,
  type PolicySummaryView,
  type PolicyTestView,
  type ReviewerRowView,
  type V1PanelSnapshot,
} from "./v1-panel-service.js";

export interface RemoteHostOps {
  readonly runRemote?: (envName: string, args: readonly string[]) => Promise<RemoteCliResult>;
  readonly listRepos?: (envName: string) => Promise<readonly RepoOptionView[]>;
  readonly listWorktrees?: (envName: string, opts?: { readonly force?: boolean }) => Promise<readonly PairedEnvWorktreeEntry[]>;
  readonly installCli?: (
    envName: string,
  ) => Promise<{ readonly ok: boolean; readonly message: string }>;
  readonly hostApi?: HostApiBridge;
  readonly resolveEnvId?: (envName: string) => string | null;
  readonly resolveRuntimeId?: (envName: string) => string | null;
  readonly onExecDiag?: (diag: RemoteExecDiag) => void;
  readonly onDiag?: (level: "info" | "warn" | "error", event: string, hostId: string, detail: string) => void;
  readonly onWorktrees?: (envName: string, worktrees: readonly PairedEnvWorktreeEntry[]) => void;
}

function defaultRunRemote(ops?: RemoteHostOps): (envName: string, args: readonly string[]) => Promise<RemoteCliResult> {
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

function asStr(v: unknown): string | null {
  return typeof v === "string" && v.trim().length > 0 ? v : null;
}

function asBool(v: unknown): boolean {
  return v === true;
}

function asNum(v: unknown, fallback = 0): number {
  return typeof v === "number" && Number.isFinite(v) ? v : fallback;
}

function asNumOrNull(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

function fallbackDurationMs(
  rawDuration: unknown,
  status: string,
  startedAt: string,
  endedAt: string | null,
  updatedAt: string,
): number | null {
  const explicit = asNumOrNull(rawDuration);
  if (explicit !== null) return explicit >= 0 ? explicit : null;
  if (status === "skipped" || status === "running") return null;
  const sMs = Date.parse(startedAt);
  const eMs = Date.parse(endedAt ?? updatedAt);
  if (!Number.isFinite(sMs) || !Number.isFinite(eMs) || eMs <= sMs) return null;
  return eMs - sMs;
}

function mapRemoteReviewer(raw: Record<string, unknown>): ReviewerRowView | null {
  const caseId = asStr(raw["caseId"]);
  if (!caseId) return null;
  const status = asStr(raw["status"]) ?? "unknown";
  const sameFamily = asBool(raw["sameFamily"]);
  const userSkipped = asBool(raw["userSkipped"]);
  const verdictMap: Record<string, string> = {
    pass: sameFamily ? "PASS (同家族)" : "PASS",
    block: "BLOCK",
    running: "审查中",
    skipped: userSkipped ? "用户跳过" : "策略跳过",
    human: "需人工",
    tampered: "工作区被改",
    error: "异常",
  };
  const modelLabel = asStr(raw["model"]) ?? "—";
  const agent = asStr(raw["agent"]) ?? (modelLabel.includes("/") ? modelLabel.split("/")[0]! : null);
  const startedAt = asStr(raw["startedAt"]) ?? asStr(raw["updatedAt"]) ?? "";
  const endedAt = asStr(raw["endedAt"]);
  const updatedAt = asStr(raw["updatedAt"]) ?? "";
  return {
    caseId,
    repo: asStr(raw["repo"]) ?? "",
    branch: asStr(raw["branch"]) ?? "(detached)",
    worktreePath: asStr(raw["worktreePath"]) ?? "",
    status,
    verdictLabel: verdictMap[status] ?? status.toUpperCase(),
    round: asNum(raw["round"], 0),
    arbitrated: asBool(raw["arbitrated"]),
    sameFamily,
    userSkipped,
    modelLabel,
    agent,
    totalTokens: asNumOrNull(raw["totalTokens"]),
    durationMs: fallbackDurationMs(raw["durationMs"], status, startedAt, endedAt, updatedAt),
    endedAt,
    running: status === "running",
    sessionId: asStr(raw["sessionId"]),
    terminalHandle: asStr(raw["terminalHandle"]),
    startedAt,
    updatedAt,
  };
}

function mapRemoteOracle(raw: Record<string, unknown>): OracleRowView | null {
  const caseId = asStr(raw["caseId"]);
  if (!caseId) return null;
  const rawKind = asStr(raw["kind"]);
  const kind: "plan" | "decide" | "arbitrate" =
    rawKind === "decide" || rawKind === "arbitrate" ? rawKind : "plan";
  const kindLabel = kind === "plan" ? "方案" : kind === "decide" ? "决策" : "仲裁";
  const planPath = asStr(raw["planPath"]);
  const title =
    asStr(raw["title"]) ??
    (kind === "plan" && planPath
      ? basename(planPath)
      : kind === "arbitrate" && planPath
        ? `仲裁 ${planPath}`
        : asStr(raw["branch"]) ?? caseId);
  const status = asStr(raw["status"]) ?? "unknown";
  const modelLabel = asStr(raw["model"]) ?? "—";
  const agent = asStr(raw["agent"]) ?? (modelLabel.includes("/") ? modelLabel.split("/")[0]! : null);
  const startedAt = asStr(raw["startedAt"]) ?? asStr(raw["updatedAt"]) ?? "";
  const endedAt = asStr(raw["endedAt"]);
  const updatedAt = asStr(raw["updatedAt"]) ?? "";
  return {
    caseId,
    title,
    kind,
    kindLabel,
    conclusion: asStr(raw["conclusion"]) ?? status.toUpperCase(),
    status,
    worktreePath: asStr(raw["worktreePath"]) ?? "",
    modelLabel,
    agent,
    totalTokens: asNumOrNull(raw["totalTokens"]),
    durationMs: fallbackDurationMs(raw["durationMs"], status, startedAt, endedAt, updatedAt),
    endedAt,
    running: status === "running",
    sessionId: asStr(raw["sessionId"]),
    terminalHandle: asStr(raw["terminalHandle"]),
    startedAt,
    updatedAt,
  };
}

function parsePolicyLayers(raw: unknown): { readonly global?: string | null; readonly repo?: string | null } | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const o = raw as Record<string, unknown>;
  const global = typeof o["global"] === "string" ? o["global"] : o["global"] === null ? null : undefined;
  const repo = typeof o["repo"] === "string" ? o["repo"] : o["repo"] === null ? null : undefined;
  if (global === undefined && repo === undefined) return undefined;
  return { ...(global !== undefined ? { global } : {}), ...(repo !== undefined ? { repo } : {}) };
}

function parseFieldSources(raw: unknown): Readonly<Record<string, PolicyFieldSource>> | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const out: Record<string, PolicyFieldSource> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) if (v === "default" || v === "global" || v === "repo") out[k] = v;
  return Object.keys(out).length > 0 ? out : undefined;
}

function parseLayerHashes(raw: unknown): { readonly global: string | null; readonly repo: string | null } | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const o = raw as Record<string, unknown>;
  return { global: typeof o["global"] === "string" ? o["global"] : null, repo: typeof o["repo"] === "string" ? o["repo"] : null };
}

function parsePolicyPayload(raw: unknown): PolicySummaryView | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const path = asStr(obj["path"]) ?? ".owlgate/policy.yaml";
  const layers = parsePolicyLayers(obj["layers"]);
  const fieldSources = parseFieldSources(obj["fieldSources"]);
  const hashes = parseLayerHashes(obj["hashes"]);
  if (obj["ok"] === false) {
    const errRepoLayer =
      layers?.repo ??
      (obj["source"] === "repo" && asStr(obj["path"]) ? asStr(obj["path"])! : undefined);
    const errLayers = errRepoLayer ? { ...(layers ?? {}), repo: errRepoLayer } : layers;
    return {
      ...emptyPolicySummary("error", path, asStr(obj["error"]) ?? "策略配置错误"),
      ...(errLayers ? { layers: errLayers } : {}),
      ...(hashes ? { hashes } : {}),
    };
  }
  const source: "repo" | "global" | "default" = obj["source"] === "repo" ? "repo" : obj["source"] === "global" ? "global" : "default";
  return parsePolicyObjectCompat(obj["policy"], source, path, { ...(layers ? { layers } : {}), ...(fieldSources ? { fieldSources } : {}), ...(hashes ? { hashes } : {}) });
}

function parseGlobalPolicyPayload(raw: unknown): PolicySummaryView | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  if (obj["scope"] !== "global") return null;
  const globalPath = asStr(obj["path"]) ?? "~/.config/owlgate/policy.yaml";
  const hashes = parseLayerHashes(obj["hashes"]) ?? { global: asStr(obj["hash"]), repo: null };
  if (obj["ok"] === false) {
    return {
      ...emptyPolicySummary("error", globalPath, asStr(obj["error"]) ?? "全局策略配置错误"),
      hashes,
    };
  }
  const layerObj =
    obj["layer"] && typeof obj["layer"] === "object" && !Array.isArray(obj["layer"])
      ? (obj["layer"] as Record<string, unknown>)
      : {};
  return mergeScopedPolicyOverlays(layerObj, {}, {
    globalPath,
    repoPath: null,
    globalExists: obj["exists"] === true,
    repoExists: false,
    hashes,
  });
}

const isPolicyConflict = (res: RemoteCliResult): boolean => res.output?.error?.code === "POLICY_CONFLICT" || Boolean(res.error?.includes("POLICY_CONFLICT"));

const REMOTE_ROOT_PROBE_TTL_MS = 5 * 60 * 1000;
const remoteRootProbeCache = new Map<string, { readonly valid: boolean; readonly atMs: number }>();

export function clearRemoteRootProbeCache(): void {
  remoteRootProbeCache.clear();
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
  const listReposMeta = options.ops?.listRepos
    ? async (e: string) => ({
        repos: await options.ops!.listRepos!(e),
        hiddenPaths: [] as readonly string[],
        ambiguousNames: [] as readonly string[],
        fromWorkspaceFallback: false,
      })
    : (e: string) =>
        listPairedEnvReposWithMetaAsync(e, undefined, undefined, {
          ...(options.ops?.hostApi ? { hostApi: options.ops.hostApi } : {}),
          ...(options.ops?.resolveEnvId ? { envId: options.ops.resolveEnvId(e) } : {}),
          ...(options.ops?.resolveRuntimeId ? { runtimeId: options.ops.resolveRuntimeId(e) } : {}),
          ...(options.ops?.onWorktrees ? { onWorktrees: options.ops.onWorktrees } : {}),
        });

  const repoDiscovery = await listReposMeta(envName).catch((err) => {
    options.ops?.onDiag?.("warn", "remote.repos", options.hostId, `listRepos failed: ${err instanceof Error ? err.message : String(err)}`);
    return {
      repos: [] as readonly RepoOptionView[],
      hiddenPaths: [] as readonly string[],
      ambiguousNames: [] as readonly string[],
      fromWorkspaceFallback: false,
    };
  });
  const repos = repoDiscovery.repos;
  const hiddenPathsRaw = repoDiscovery.hiddenPaths;
  const hiddenPathsSet = new Set<string>(hiddenPathsRaw.map((p) => normRepoPathKey(p)).filter(Boolean));
  const ambiguousNamesSet = new Set<string>(repoDiscovery.ambiguousNames.map((n) => n.toLowerCase()));
  const targetRepo = options.repoRoot ?? options.activeWorkspaceRepo ?? repos[0]?.path ?? null;

  const statusArgs = [
    "status",
    "--all",
    "--include-policy",
    ...(targetRepo ? ["--repo-root", targetRepo] : []),
  ];
  const statusRes = await runRemote(envName, statusArgs);
  const nowIso = new Date().toISOString();

  if (!statusRes.ok || !statusRes.output?.data) {
    const cliMissing = Boolean(statusRes.cliMissing);
    let cliVersion: string | null = normalizeVersion(asStr(statusRes.output?.data?.["cliVersion"]));
    // Only probe `version` when the remote CLI actually answered with a structured CLI error (not a transport/timeout failure).
    if (!cliMissing && !cliVersion && statusRes.output !== null) {
      const verRes = await runRemote(envName, ["version"]).catch((err) => {
        options.ops?.onDiag?.("warn", "remote.version", options.hostId, `version probe failed: ${err instanceof Error ? err.message : String(err)}`);
        return null;
      });
      if (verRes?.ok && verRes.output?.data) {
        cliVersion = normalizeVersion(asStr(verRes.output.data["version"]));
      }
    }
    const cliUpdateAvailable = Boolean(cliVersion && compareSemver(PLUGIN_VERSION, cliVersion) > 0);
    const errText = cliUpdateAvailable
      ? `远端主机 ${envName} CLI 版本过旧（v${cliVersion}），请升级至 v${PLUGIN_VERSION}。`
      : (statusRes.error ?? `无法连接主机 ${envName}`);
    const updatedHosts = options.hosts.map((h) =>
      h.hostId === options.hostId
        ? { ...h, reachable: Boolean(cliVersion) || cliMissing, stale: !cliVersion && !cliMissing, errorMessage: errText }
        : h,
    );
    return {
      hostId: options.hostId,
      hosts: updatedHosts,
      repos,
      ...(hiddenPathsRaw.length > 0 ? { hiddenRepoPaths: hiddenPathsRaw } : {}),
      repoRoot: targetRepo,
      pluginVersion: PLUGIN_VERSION,
      cliVersion,
      cliMissing,
      cliUpdateAvailable,
      localCliPath: null,
      connection: `配对环境 ${envName}`,
      presence: "online",
      paused: false,
      hostError: errText,
      reviewers: [],
      oracles: [],
      policy: emptyPolicySummary("default", "policy/default.yaml"),
      dataStale: !cliMissing,
      lastSuccessAt: null,
      refreshedAt: nowIso,
    };
  }

  const data = statusRes.output.data;
  const rawReviewers = Array.isArray(data["reviewers"]) ? data["reviewers"] : [];
  const rawOracles = Array.isArray(data["oracles"]) ? data["oracles"] : [];
  let reviewers = rawReviewers
    .filter((r): r is Record<string, unknown> => Boolean(r) && typeof r === "object")
    .map(mapRemoteReviewer)
    .filter((r): r is ReviewerRowView => r !== null);
  let oracles = rawOracles
    .filter((o): o is Record<string, unknown> => Boolean(o) && typeof o === "object")
    .map(mapRemoteOracle)
    .filter((o): o is OracleRowView => o !== null);

  // Best-effort token hydration via Orca Host API when remote CLI does not return totalTokens yet
  const needsTokens =
    options.ops?.hostApi &&
    (reviewers.some((r) => r.status !== "skipped" && r.sessionId && r.totalTokens === null) ||
      oracles.some((o) => o.sessionId && o.totalTokens === null));
  if (needsTokens) {
    try {
      const rawSessions = await Promise.race([
        options.ops!.hostApi!.call("agent.listSessions", { limit: 200 }),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 1_500)),
      ]);
      const list = Array.isArray(rawSessions)
        ? rawSessions
        : rawSessions &&
            typeof rawSessions === "object" &&
            Array.isArray((rawSessions as { sessions?: unknown[] }).sessions)
          ? (rawSessions as { sessions: unknown[] }).sessions
          : [];
      const tokensBySession = new Map<string, number>();
      for (const item of list) {
        if (!item || typeof item !== "object") continue;
        const s = item as Record<string, unknown>;
        const sid = typeof s["sessionId"] === "string" ? s["sessionId"] : typeof s["id"] === "string" ? s["id"] : "";
        const tok = typeof s["totalTokens"] === "number" && Number.isFinite(s["totalTokens"]) ? s["totalTokens"] : null;
        if (sid && tok !== null && tok > 0) tokensBySession.set(sid, tok);
      }
      if (tokensBySession.size > 0) {
        reviewers = reviewers.map((r) =>
          r.totalTokens === null && r.sessionId && tokensBySession.has(r.sessionId)
            ? { ...r, totalTokens: tokensBySession.get(r.sessionId)! }
            : r,
        );
        oracles = oracles.map((o) =>
          o.totalTokens === null && o.sessionId && tokensBySession.has(o.sessionId)
            ? { ...o, totalTokens: tokensBySession.get(o.sessionId)! }
            : o,
        );
      }
    } catch {
    }
  }

  const presence = data["presence"] === "resting" ? "resting" : "online";
  const paused = data["paused"] === true;
  let cliVersion = normalizeVersion(asStr(data["cliVersion"])) ?? normalizeVersion(options.knownCliVersion);
  let policy = parsePolicyPayload(data["policy"]);
  const globalPolicy = parseGlobalPolicyPayload(data["globalPolicy"]);

  // Backwards-compatible fallback when remote host still runs v1.0.x CLI (without cliVersion/policy in status)
  if (!cliVersion) {
    const verRes = await runRemote(envName, ["version"]).catch((err) => {
      options.ops?.onDiag?.("warn", "remote.version", options.hostId, `version probe failed: ${err instanceof Error ? err.message : String(err)}`);
      return null;
    });
    if (verRes?.ok && verRes.output?.data) {
      cliVersion = normalizeVersion(asStr(verRes.output.data["version"]));
    }
  }
  const cliUpdateAvailable = Boolean(
    cliVersion && compareSemver(PLUGIN_VERSION, cliVersion) > 0,
  );
  const isLegacyV0Cli = Boolean(cliVersion && compareSemver(cliVersion, "1.0.0") < 0);
  const effectiveRepo = targetRepo ?? asStr(data["repoRoot"]) ?? reviewers[0]?.worktreePath ?? null;
  if (!isLegacyV0Cli && !policy && effectiveRepo) {
    const cfgRes = await runRemote(envName, ["config", "show", "--repo-root", effectiveRepo]).catch((err) => {
      options.ops?.onDiag?.("warn", "remote.config", options.hostId, `config show fallback failed: ${err instanceof Error ? err.message : String(err)}`);
      return null;
    });
    if (cfgRes?.ok && cfgRes.output?.data) {
      policy = parsePolicyPayload({ ok: true, ...cfgRes.output.data });
    } else if (cfgRes && !cfgRes.ok && cfgRes.error) {
      policy = emptyPolicySummary("error", `${effectiveRepo}/.owlgate/policy.yaml`, cfgRes.error);
    }
  }

  const updatedHosts = options.hosts.map((h) =>
    h.hostId === options.hostId
      ? { ...h, reachable: true, stale: false, errorMessage: null }
      : h,
  );
  const activeRepoOverride =
    policy?.layers !== undefined
      ? Boolean(policy.layers.repo)
      : policy?.source === "repo"
        ? true
        : undefined;
  const activePolicyRepoPath =
    policy?.layers?.repo ?? (policy?.source === "repo" ? policy.path : null);
  const normActivePolicy = activePolicyRepoPath ? normRepoPathKey(activePolicyRepoPath) : "";
  const activeInheritsHidden =
    Boolean(effectiveRepo && normActivePolicy) &&
    Array.from(hiddenPathsSet).some(
      (h) => normActivePolicy === normRepoPathKey(`${h}/.owlgate/policy.yaml`),
    );
  const effectiveHiddenPaths = new Set<string>(hiddenPathsSet);
  const effectiveHiddenRawPaths = [...hiddenPathsRaw];
  const markHiddenPath = (rawPath: string) => {
    const normP = normRepoPathKey(rawPath);
    if (!normP || effectiveHiddenPaths.has(normP)) return;
    effectiveHiddenPaths.add(normP);
    effectiveHiddenRawPaths.push(rawPath);
  };
  const isStrictSubdirOf = (childPath: string, parentPath: string): boolean => {
    const normChild = normRepoPathKey(childPath);
    const normParent = normRepoPathKey(parentPath);
    return (
      Boolean(normChild && normParent) &&
      normChild !== normParent &&
      (normChild.startsWith(`${normParent}/`) || normChild.startsWith(`${normParent}\\`))
    );
  };
  const remoteReportedRepoRoot = "repoRoot" in data ? asStr(data["repoRoot"]) : undefined;
  const activeIsNonGitOrNestedSubdir = (() => {
    if (!effectiveRepo || !("repoRoot" in data)) return false;
    if (data["repoRoot"] === null) return true;
    if (!remoteReportedRepoRoot) return false;
    return isStrictSubdirOf(effectiveRepo, remoteReportedRepoRoot);
  })();
  if (effectiveRepo && (activeInheritsHidden || activeIsNonGitOrNestedSubdir)) {
    markHiddenPath(effectiveRepo);
  }
  // When project.list was unavailable and discovery fell back to workspace.list, confirm non-active
  // candidates are exact Git repository roots (cached per host+path) so non-Git or nested folders
  // cannot be offered for writes while avoiding repeated per-snapshot round trips.
  if (repoDiscovery.fromWorkspaceFallback && !isLegacyV0Cli && repos.length > 0) {
    const normTarget = targetRepo ? normRepoPathKey(targetRepo) : "";
    const nowMs = Date.now();
    for (const r of repos) {
      const normR = normRepoPathKey(r.path);
      if (effectiveHiddenPaths.has(normR)) continue;
      if (normTarget && normR === normTarget) {
        if (activeIsNonGitOrNestedSubdir) {
          markHiddenPath(r.path);
          remoteRootProbeCache.set(`${options.hostId}\0${normR}`, { valid: false, atMs: nowMs });
        } else if ("repoRoot" in data) {
          remoteRootProbeCache.set(`${options.hostId}\0${normR}`, { valid: true, atMs: nowMs });
        }
        continue;
      }
      const cacheKey = `${options.hostId}\0${normR}`;
      const cached = remoteRootProbeCache.get(cacheKey);
      if (cached && nowMs - cached.atMs < REMOTE_ROOT_PROBE_TTL_MS) {
        if (!cached.valid) markHiddenPath(r.path);
        continue;
      }
      const probe = await runRemote(envName, ["config", "path", "--scope", "repo", "--repo-root", r.path]).catch(
        () => null,
      );
      if (!probe || probe.output === null) continue;
      if (!probe.ok || probe.output.ok === false) {
        markHiddenPath(r.path);
        remoteRootProbeCache.set(cacheKey, { valid: false, atMs: nowMs });
        continue;
      }
      const reportedRepoRoot = asStr(probe.output.data?.["repoRoot"]);
      if (reportedRepoRoot) {
        const valid = !isStrictSubdirOf(r.path, reportedRepoRoot);
        if (!valid) markHiddenPath(r.path);
        remoteRootProbeCache.set(cacheKey, { valid, atMs: nowMs });
        continue;
      }
      const reportedPath = asStr(probe.output.data?.["path"]);
      const policyRoot = reportedPath ? reportedPath.replace(/[\\/]\.owlgate[\\/]policy\.yaml$/i, "") : "";
      const isLegacySubdir =
        Boolean(policyRoot) &&
        isStrictSubdirOf(r.path, policyRoot) &&
        !isNestedWorktreePath(r.path) &&
        !/[\\/]\.worktrees[\\/]/i.test(r.path);
      if (isLegacySubdir) {
        markHiddenPath(r.path);
        remoteRootProbeCache.set(cacheKey, { valid: false, atMs: nowMs });
      } else {
        remoteRootProbeCache.set(cacheKey, { valid: true, atMs: nowMs });
      }
    }
  }

  const reconcileRepo = options.activeWorkspaceRepo ?? effectiveRepo;
  let reconcilePolicyRepoPath = activePolicyRepoPath;
  let reconcileRepoOverride = activeRepoOverride;
  const reconcileAlreadyPrimary = Boolean(
    reconcileRepo && repos.some((r) => normRepoPathKey(r.path) === normRepoPathKey(reconcileRepo)),
  );
  if (
    reconcileRepo &&
    !isLegacyV0Cli &&
    (!effectiveRepo || normRepoPathKey(reconcileRepo) !== normRepoPathKey(effectiveRepo))
  ) {
    if (reconcileAlreadyPrimary) {
      reconcilePolicyRepoPath = null;
      reconcileRepoOverride = undefined;
    } else {
      const activePolRes = await loadRemoteScopedPolicy(envName, "repo", reconcileRepo, options.ops).catch(() => null);
      if (activePolRes?.ok && activePolRes.policy.source !== "error") {
        reconcilePolicyRepoPath =
          activePolRes.policy.layers?.repo ??
          (activePolRes.policy.source === "repo" ? activePolRes.policy.path : null);
        reconcileRepoOverride =
          activePolRes.policy.layers !== undefined
            ? Boolean(activePolRes.policy.layers.repo)
            : activePolRes.policy.source === "repo"
              ? true
              : undefined;
        if (
          reconcilePolicyRepoPath &&
          Array.from(effectiveHiddenPaths).some(
            (h) => normRepoPathKey(reconcilePolicyRepoPath!) === normRepoPathKey(`${h}/.owlgate/policy.yaml`),
          )
        ) {
          markHiddenPath(reconcileRepo);
        }
      } else {
        reconcilePolicyRepoPath = null;
        reconcileRepoOverride = undefined;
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
      normRepoPathKey(r.path) === normEff && r.hasOverride === undefined
        ? { ...r, hasOverride: activeRepoOverride }
        : r,
    );
  }

  return {
    hostId: options.hostId,
    hosts: updatedHosts,
    repos: effectiveRepos,
    ...(effectiveHiddenRawPaths.length > 0 ? { hiddenRepoPaths: effectiveHiddenRawPaths } : {}),
    repoRoot: effectiveRepo,
    pluginVersion: PLUGIN_VERSION,
    cliVersion,
    cliMissing: false,
    cliUpdateAvailable,
    localCliPath: null,
    connection: `配对环境 ${envName}`,
    presence,
    paused,
    hostError: isLegacyV0Cli
      ? `远端主机 ${envName} CLI 版本为 v${cliVersion}（v0），请升级至 v${PLUGIN_VERSION} 以启用 v1 面板。`
      : null,
    reviewers,
    oracles,
    policy: policy ?? emptyPolicySummary("default", "policy/default.yaml"),
    ...(globalPolicy ? { globalPolicy } : {}),
    dataStale: false,
    lastSuccessAt: nowIso,
    refreshedAt: nowIso,
  };
}

export const ROLE_CROSS_FAMILY_MIN_CLI_VERSION = "1.3.0";
export const LAYERED_POLICY_MIN_CLI_VERSION = "1.5.0";

export function toLegacyPolicyPatch(
  patch: PolicySavePatch,
  envName: string,
  cliVersion: string,
): { readonly ok: true; readonly patch: PolicySavePatch } | { readonly ok: false; readonly error: string } {
  if (patch.cross_family?.oracle !== undefined) {
    return { ok: false, error: `远端 ${envName} CLI（v${cliVersion}）不支持 Oracle 跨家族策略，请在「系统」页升级 CLI 至 ${ROLE_CROSS_FAMILY_MIN_CLI_VERSION}+。` };
  }
  const hasDisabled = [...(patch.roles?.oracle ?? []), ...(patch.roles?.reviewer ?? [])].some((c) => c.enabled === false);
  if (hasDisabled) {
    return { ok: false, error: `远端 ${envName} CLI（v${cliVersion}）不支持停用候选模型，请在「系统」页升级 CLI 至 ${ROLE_CROSS_FAMILY_MIN_CLI_VERSION}+。` };
  }
  const nextReview = patch.cross_family?.reviewer
    ? { ...(patch.review ?? {}), reviewer_family: patch.cross_family.reviewer }
    : patch.review;
  const legacyPatch: PolicySavePatch = {
    ...(patch.enforce !== undefined ? { enforce: patch.enforce } : {}),
    ...(patch.roles ? {
      roles: {
        ...(patch.roles.oracle ? { oracle: patch.roles.oracle.map(({ enabled: _e, ...c }) => c) } : {}),
        ...(patch.roles.reviewer ? { reviewer: patch.roles.reviewer.map(({ enabled: _e, ...c }) => c) } : {}),
      },
    } : {}),
    ...(nextReview ? { review: nextReview } : {}),
  };
  return { ok: true, patch: legacyPatch };
}

export async function loadRemoteScopedPolicy(envName: string, scope: PolicyScope, repoRoot: string | null, ops: RemoteHostOps = {}): Promise<{ readonly ok: boolean; readonly policy: PolicySummaryView; readonly error?: string }> {
  const args = scope === "global" ? ["config", "show", "--scope", "global"] : ["config", "show", "--scope", "effective", ...(repoRoot ? ["--repo-root", repoRoot] : [])];
  const res = await defaultRunRemote(ops)(envName, args);
  if (!res.ok || !res.output?.data) { const err = res.error ?? `远端 ${envName} 读取策略失败`; return { ok: false, policy: emptyPolicySummary("error", "", err), error: err }; }
  const d = res.output.data;
  if (scope === "global") {
    const parsedGlobal = parseGlobalPolicyPayload(d);
    if (!parsedGlobal) {
      const err = `远端 ${envName} CLI 版本过旧，不支持全局默认策略，请在「系统」页升级 CLI 至 ${LAYERED_POLICY_MIN_CLI_VERSION}+。`;
      return { ok: false, policy: emptyPolicySummary("error", "", err), error: err };
    }
    return { ok: parsedGlobal.source !== "error", policy: parsedGlobal, ...(parsedGlobal.error ? { error: parsedGlobal.error } : {}) };
  }
  const parsed = parsePolicyPayload({ ok: true, ...d });
  return parsed ? { ok: true, policy: parsed } : { ok: false, policy: emptyPolicySummary("error", "", `远端 ${envName} 返回的策略格式无法解析`), error: `远端 ${envName} 返回的策略格式无法解析` };
}

export interface RemoteConfigMutationResult {
  readonly ok: boolean;
  readonly conflict?: boolean;
  readonly error?: string;
  readonly hash?: string | null;
  readonly globalHash?: string | null;
  readonly repoHash?: string | null;
  readonly path?: string | null;
  readonly globalPath?: string | null;
  readonly repoPath?: string | null;
  readonly policy?: unknown;
}

const REMOTE_TARGET_CONFLICT_MESSAGE = "策略目标文件已变更，已重新读取当前有效策略";

async function verifyRemoteExpectedRepoPath(
  envName: string,
  repoRoot: string | null,
  expectPath: string | undefined,
  ops: RemoteHostOps,
): Promise<{ readonly ok: true } | { readonly ok: false; readonly conflict: true; readonly error: string }> {
  if (!repoRoot || !expectPath?.trim()) return { ok: true };
  const probe = await defaultRunRemote(ops)(envName, ["config", "path", "--scope", "repo", "--repo-root", repoRoot]).catch(() => null);
  if (!probe || !probe.ok || !probe.output?.data) return { ok: true };
  const actualPath = asStr(probe.output.data["path"]);
  if (actualPath && normRepoPathKey(actualPath) !== normRepoPathKey(expectPath)) {
    return { ok: false, conflict: true, error: REMOTE_TARGET_CONFLICT_MESSAGE };
  }
  return { ok: true };
}

async function runRemoteConfigMutation(envName: string, args: readonly string[], failMsg: string, ops: RemoteHostOps): Promise<RemoteConfigMutationResult> {
  const res = await defaultRunRemote(ops)(envName, args);
  if (!res.ok) {
    return isPolicyConflict(res)
      ? {
          ok: false,
          conflict: true,
          error: res.error?.includes("Policy target changed")
            ? REMOTE_TARGET_CONFLICT_MESSAGE
            : "文件已被其他地方修改，已重新读取",
        }
      : { ok: false, error: res.error ?? failMsg };
  }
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

export async function saveRemotePolicyPatch(envName: string, repoRoot: string | null, patch: PolicySavePatch, ops: RemoteHostOps = {}, scopeOpts: { readonly scope?: PolicyScope; readonly expectHash?: string; readonly expectPath?: string } = {}): Promise<RemoteConfigMutationResult> {
  const scope = scopeOpts.scope ?? "repo";
  if (scope === "repo" && scopeOpts.expectPath) {
    const check = await verifyRemoteExpectedRepoPath(envName, repoRoot, scopeOpts.expectPath, ops);
    if (!check.ok) return check;
  }
  return runRemoteConfigMutation(envName, ["config", "set", ...(scopeOpts.scope ? ["--scope", scope] : []), ...(scope === "repo" && repoRoot ? ["--repo-root", repoRoot] : []), ...(scopeOpts.expectHash ? ["--expect-hash", scopeOpts.expectHash] : []), ...(scope === "repo" && scopeOpts.expectPath ? ["--expect-path", scopeOpts.expectPath] : []), "--patch", JSON.stringify(patch)], `远端 ${envName} 保存策略失败`, ops);
}

export async function unsetRemotePolicyKeys(envName: string, scope: PolicyScope, repoRoot: string | null, keys: readonly string[], expectHash: string | undefined, ops: RemoteHostOps = {}, expectPath?: string): Promise<RemoteConfigMutationResult> {
  if (scope === "repo" && expectPath) {
    const check = await verifyRemoteExpectedRepoPath(envName, repoRoot, expectPath, ops);
    if (!check.ok) return check;
  }
  return runRemoteConfigMutation(envName, ["config", "unset", "--scope", scope, ...(scope === "repo" && repoRoot ? ["--repo-root", repoRoot] : []), ...(expectHash ? ["--expect-hash", expectHash] : []), ...(scope === "repo" && expectPath ? ["--expect-path", expectPath] : []), ...keys], `远端 ${envName} 恢复继承失败`, ops);
}

export async function promoteRemotePolicyKeys(envName: string, repoRoot: string, keys: readonly string[], expectHashes: { readonly repo?: string; readonly global?: string; readonly repoPath?: string }, ops: RemoteHostOps = {}): Promise<RemoteConfigMutationResult> {
  if (expectHashes.repoPath) {
    const check = await verifyRemoteExpectedRepoPath(envName, repoRoot, expectHashes.repoPath, ops);
    if (!check.ok) return check;
  }
  return runRemoteConfigMutation(envName, ["config", "promote", "--repo-root", repoRoot, ...(expectHashes.repo ? ["--expect-repo-hash", expectHashes.repo] : []), ...(expectHashes.global ? ["--expect-global-hash", expectHashes.global] : []), ...(expectHashes.repoPath ? ["--expect-repo-path", expectHashes.repoPath] : []), ...keys], `远端 ${envName} 设为全局默认失败`, ops);
}

export async function runRemotePolicyTest(
  envName: string,
  repoRoot: string,
  ops: RemoteHostOps = {},
): Promise<PolicyTestView> {
  const runRemote = defaultRunRemote(ops);
  const res = await runRemote(envName, ["policy", "test", "--repo-root", repoRoot]);
  if (!res.ok || !res.output?.data) {
    return { ok: false, error: res.error ?? `远端 ${envName} 策略试跑失败` };
  }
  const d = res.output.data;
  return {
    ok: true,
    ...(typeof d["action"] === "string" ? { action: d["action"] } : {}),
    ...(typeof d["ruleIndex"] === "number" || d["ruleIndex"] === null
      ? { ruleIndex: d["ruleIndex"] as number | null }
      : {}),
    ...(typeof d["reason"] === "string" ? { reason: d["reason"] } : {}),
    ...(typeof d["agent"] === "string" ? { agent: d["agent"] } : {}),
    ...(typeof d["model"] === "string" ? { model: d["model"] } : {}),
    ...(typeof d["effort"] === "string" ? { effort: d["effort"] } : {}),
    ...(typeof d["family"] === "string" ? { family: d["family"] } : {}),
    ...(typeof d["crossFamily"] === "boolean" || d["crossFamily"] === null
      ? { crossFamily: d["crossFamily"] as boolean | null }
      : {}),
  };
}

export async function setRemotePresence(
  envName: string,
  mode: "online" | "resting",
  ops: RemoteHostOps = {},
): Promise<{ readonly ok: boolean; readonly error?: string }> {
  const runRemote = defaultRunRemote(ops);
  const res = await runRemote(envName, ["presence", mode]);
  return res.ok ? { ok: true } : { ok: false, error: res.error ?? "切换托管状态失败" };
}

export async function setRemotePaused(
  envName: string,
  paused: boolean,
  ops: RemoteHostOps = {},
): Promise<{ readonly ok: boolean; readonly error?: string }> {
  const runRemote = defaultRunRemote(ops);
  const res = await runRemote(envName, [paused ? "pause" : "resume"]);
  return res.ok ? { ok: true } : { ok: false, error: res.error ?? "切换暂停状态失败" };
}

export async function installRemoteCli(
  envName: string,
  ops: RemoteHostOps = {},
): Promise<{ readonly ok: boolean; readonly message: string }> {
  const install = ops.installCli ?? ((e) => installCliOnPairedEnv(e));
  return install(envName);
}

const VALID_GUIDANCE_STATES = new Set<GuidanceAgentState>([
  "active",
  "paused_by_switch",
  "not_installed",
  "partial",
  "needs_trust",
  "disabled_by_user",
  "unsupported",
]);

function parseGuidanceStatusData(data: Record<string, unknown>): GuidanceStatusPayload | null {
  if (typeof data["enabled"] !== "boolean" || !Array.isArray(data["agents"])) return null;
  const agents: GuidanceAgentStatus[] = [];
  for (const item of data["agents"]) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const o = item as Record<string, unknown>;
    const id = typeof o["id"] === "string" ? o["id"] : null;
    const name = typeof o["name"] === "string" ? o["name"] : id;
    const rawState = typeof o["state"] === "string" ? o["state"] : "";
    if (!id || !name || !VALID_GUIDANCE_STATES.has(rawState as GuidanceAgentState)) continue;
    const configPaths = Array.isArray(o["configPaths"])
      ? o["configPaths"]
          .filter((p): p is Record<string, unknown> => Boolean(p) && typeof p === "object")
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
      supported: o["supported"] === true,
      state: rawState as GuidanceAgentState,
      reason: typeof o["reason"] === "string" ? o["reason"] : "",
      actionHint: typeof o["actionHint"] === "string" ? o["actionHint"] : null,
      configPaths,
    });
  }
  return { enabled: data["enabled"], agents };
}

function formatRemoteGuidanceError(
  envName: string,
  res: RemoteCliResult,
  fallback: string,
): string {
  const code = res.output?.error?.code;
  const msg = res.output?.error?.message ?? res.error ?? "";
  if (code === "UNKNOWN_COMMAND" || msg.includes('未知命令 "guidance"')) {
    return `远端 ${envName} CLI 版本过旧，请先在下方升级 CLI 后使用 Agent 自动提醒。`;
  }
  return msg || fallback;
}

export async function loadRemoteGuidanceStatus(
  envName: string,
  ops: RemoteHostOps = {},
): Promise<{ readonly ok: boolean; readonly status?: GuidanceStatusPayload; readonly error?: string }> {
  const runRemote = defaultRunRemote(ops);
  const res = await runRemote(envName, ["guidance", "status"]);
  if (!res.ok || !res.output?.data) {
    return { ok: false, error: formatRemoteGuidanceError(envName, res, `读取远端 ${envName} 自动提醒状态失败`) };
  }
  const parsed = parseGuidanceStatusData(res.output.data);
  if (!parsed) {
    return { ok: false, error: `远端 ${envName} 返回的自动提醒状态格式无法解析` };
  }
  return { ok: true, status: parsed };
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
  const runRemote = defaultRunRemote(ops);
  const args = ["guidance", action, ...(agent ? ["--agent", agent] : [])];
  const res = await runRemote(envName, args);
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
