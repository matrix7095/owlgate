import { basename } from "node:path";
import { validateOwlGatePolicy, type OwlGatePolicy } from "../../contracts/index.js";
import {
  compareSemver,
  installCliOnPairedEnv,
  listPairedEnvReposAsync,
  normalizeVersion,
  PLUGIN_VERSION,
  runCliOnPairedEnv,
  type RemoteCliResult,
  type RemoteExecDiag,
  type RepoOptionView,
} from "./orca-env.js";
import {
  emptyPolicySummary,
  policyObjectToSummaryView,
  type HostOptionView,
  type OracleRowView,
  type PolicySavePatch,
  type PolicySummaryView,
  type PolicyTestView,
  type ReviewerRowView,
  type V1PanelSnapshot,
} from "./v1-panel-service.js";

export interface RemoteHostOps {
  readonly runRemote?: (envName: string, args: readonly string[]) => Promise<RemoteCliResult>;
  readonly listRepos?: (envName: string) => Promise<readonly RepoOptionView[]>;
  readonly installCli?: (
    envName: string,
  ) => Promise<{ readonly ok: boolean; readonly message: string }>;
  readonly onExecDiag?: (diag: RemoteExecDiag) => void;
}

function defaultRunRemote(ops?: RemoteHostOps): (envName: string, args: readonly string[]) => Promise<RemoteCliResult> {
  return ops?.runRemote ?? ((e, a) => runCliOnPairedEnv(e, a, ops?.onExecDiag ? { onExecDiag: ops.onExecDiag } : {}));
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
    totalTokens: null,
    running: status === "running",
    sessionId: asStr(raw["sessionId"]),
    terminalHandle: asStr(raw["terminalHandle"]),
    startedAt: asStr(raw["startedAt"]) ?? asStr(raw["updatedAt"]) ?? "",
    updatedAt: asStr(raw["updatedAt"]) ?? "",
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
    totalTokens: null,
    running: status === "running",
    sessionId: asStr(raw["sessionId"]),
    terminalHandle: asStr(raw["terminalHandle"]),
    startedAt: asStr(raw["startedAt"]) ?? asStr(raw["updatedAt"]) ?? "",
    updatedAt: asStr(raw["updatedAt"]) ?? "",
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

function parsePolicyPayload(raw: unknown): PolicySummaryView | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const path = asStr(obj["path"]) ?? ".owlgate/policy.yaml";
  const layers = parsePolicyLayers(obj["layers"]);
  if (obj["ok"] === false) {
    const errView = emptyPolicySummary("error", path, asStr(obj["error"]) ?? "策略配置错误");
    return layers ? { ...errView, layers } : errView;
  }
  const checked = validateOwlGatePolicy(obj["policy"]);
  if (!checked.ok) return null;
  const source: "repo" | "default" = obj["source"] === "repo" ? "repo" : "default";
  const summary = policyObjectToSummaryView(checked.value as OwlGatePolicy, source, path);
  return layers ? { ...summary, layers } : summary;
}

export async function buildPairedEnvSnapshot(
  envName: string,
  options: {
    readonly hostId: string;
    readonly hosts: readonly HostOptionView[];
    readonly repoRoot?: string | null;
    readonly ops?: RemoteHostOps;
  },
): Promise<V1PanelSnapshot> {
  const runRemote = defaultRunRemote(options.ops);
  const listRepos = options.ops?.listRepos ?? ((e) => listPairedEnvReposAsync(e));

  const repos = await listRepos(envName).catch(() => [] as readonly RepoOptionView[]);
  const targetRepo = options.repoRoot ?? repos[0]?.path ?? null;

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
    let cliVersion: string | null = null;
    if (!cliMissing) {
      const verRes = await runRemote(envName, ["version"]).catch(() => null);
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
  const reviewers = rawReviewers
    .filter((r): r is Record<string, unknown> => Boolean(r) && typeof r === "object")
    .map(mapRemoteReviewer)
    .filter((r): r is ReviewerRowView => r !== null);
  const oracles = rawOracles
    .filter((o): o is Record<string, unknown> => Boolean(o) && typeof o === "object")
    .map(mapRemoteOracle)
    .filter((o): o is OracleRowView => o !== null);

  const presence = data["presence"] === "resting" ? "resting" : "online";
  const paused = data["paused"] === true;
  let cliVersion = normalizeVersion(asStr(data["cliVersion"]));
  let policy = parsePolicyPayload(data["policy"]);

  // Backwards-compatible fallback when remote host still runs v1.0.x CLI (without cliVersion/policy in status)
  if (!cliVersion) {
    const verRes = await runRemote(envName, ["version"]).catch(() => null);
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
    const cfgRes = await runRemote(envName, ["config", "show", "--repo-root", effectiveRepo]).catch(
      () => null,
    );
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
  const effectiveRepos =
    effectiveRepo && !repos.some((r) => r.path === effectiveRepo)
      ? [{ path: effectiveRepo, name: basename(effectiveRepo.replace(/[\\/]+$/, "")) || effectiveRepo }, ...repos]
      : repos;

  return {
    hostId: options.hostId,
    hosts: updatedHosts,
    repos: effectiveRepos,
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
    dataStale: false,
    lastSuccessAt: nowIso,
    refreshedAt: nowIso,
  };
}

export async function saveRemotePolicyPatch(
  envName: string,
  repoRoot: string,
  patch: PolicySavePatch,
  ops: RemoteHostOps = {},
): Promise<{ readonly ok: boolean; readonly error?: string }> {
  const runRemote = defaultRunRemote(ops);
  const res = await runRemote(envName, [
    "config",
    "set",
    "--repo-root",
    repoRoot,
    "--patch",
    JSON.stringify(patch),
  ]);
  if (!res.ok) {
    return { ok: false, error: res.error ?? `远端 ${envName} 保存策略失败` };
  }
  return { ok: true };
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
