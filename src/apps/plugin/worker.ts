import { existsSync, statSync, watch, type FSWatcher } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import type { OrcaWorkerApi, OrcaWorkspaceChangedEvent, OrcaWorkspaceContext } from "orca/worker";
import { PROTOCOL_VERSION } from "../../kernel/ports.js";
import type {
  CockpitSnapshot,
  ConfigUpdateRequest,
  DiagnosticLogEntry,
  DiagnosticsCopyRequest,
  DiagnosticsListRequest,
  DiagnosticsListResponse,
  DiagnosticsRecordRequest,
  EscalationDismissRequest,
  HostCheckUpdateRequest,
  HostCheckUpdateResponse,
  HostInstallCliRequest,
  HostStatusView,
  JumpRequest,
  ModelOptionView,
  ModelsListRequest,
  ModelsListResponse,
  PauseToggleRequest,
  PendingEscalationView,
  PresenceSetRequest,
  RemoteHostAddRequest,
  RemoteHostRemoveRequest,
  RepoActionRequest,
  RepoOptionView,
  SnapshotCachedRequest,
  SnapshotCachedResponse,
  SnapshotGetRequest,
  VerdictDetailView,
  VerdictEventView,
  VerdictFindingView,
  VerdictGetRequest,
  VerdictGetResponse,
  VerdictOpenRequest,
  WorkspaceHostChangedEvent,
  WorkspaceHostRequest,
  WorkspaceHostResponse,
} from "./protocol.js";
import { DiagnosticRingBuffer, formatDiagnosticReport, redactSecrets } from "./diagnostics.js";
import { hostKeyLabel, hostKeyMatchesEffectiveHost, parseHostKey } from "./host-key.js";
import { LatestRequestTracker } from "./request-tracker.js";
import {
  clearEnvWorktreeCache,
  clearOrcaCliHostsCache,
  compareSemver,
  copyToSystemClipboard,
  discoverOrcaCliHostsAsync,
  ensureLocalCliAutoInstalled,
  fetchLatestReleaseTag,
  getCachedEnvWorktree,
  installCliOnPairedEnv,
  isValidReleaseTag,
  listModelsViaOrca,
  listPairedEnvReposAsync,
  listPairedEnvironmentsAsync,
  normalizeVersion,
  PAIRED_ENV_PREFIX,
  PLUGIN_VERSION,
  seedEnvWorktreeCache,
  seedSshAliasCache,
  setEnvCacheListeners,
  type OrcaCliHostEntry,
  type PairedEnvironmentMeta,
  type PersistedEnvWorktree,
  type PersistedSshAlias,
} from "./orca-env.js";
import { attachOrcaContext, buildLiveSnapshot, buildStaleSnapshot, matchEscalationWorkspace, matchRunWorkspace, type OrcaAgentView, type OrcaRunContext } from "./snapshot.js";
import {
  DIRECT_SSH_PREFIX,
  discoverOrcaHosts,
  evaluateToolBeforeHook,
  formatCliErrorHint,
  installCliOverSsh,
  isProtocolVersionCompatible,
  isRemoteServeChannelLive,
  isValidSshTarget,
  describeHostConnection,
  resetDirectSshChannel,
  resetPairedEnvChannel,
  runLocalCliAsync,
  runRemoteCliViaOrca,
  setServeCloseHandler,
  setServeEventHandler,
  type CliTransportResult,
  type DiscoveredHostWorkspace,
  type RemoteCliOptions,
} from "./transport.js";

const CUSTOM_HOSTS_KEY = "customSshHosts";
const KNOWN_HOSTS_KEY = "knownHosts";
const ACTIVE_HOST_KEY = "activeHost";
const DIAG_LOGS_KEY = "diagnostics:logs";
const DIAG_COPY_MAX_CHARS = 1_000_000;
const LOCAL_SNAPSHOT_REUSE_MS = 5_000;
const REMOTE_SNAPSHOT_REUSE_MS = 15_000;
const SESSIONS_CACHE_TTL_MS = 60_000;
const EVENT_REFRESH_MIN_GAP_MS = 20_000;
const LEDGER_EVENT_MIN_GAP_MS = 1_000;
const LEDGER_WATCH_DEBOUNCE_MS = 500;
const LEDGER_WATCH_FILES = new Set(["ledger.v1.sqlite", "ledger.v1.sqlite-wal"]);
const MODEL_CACHE_TTL_MS = 10 * 60_000;
const MODEL_DISK_CACHE_TTL_MS = 30 * 60_000;
const ACTION_TIMEOUT_MS = 50_000;

export interface WorkerDeps {
  readonly runLocal?: (args: readonly string[]) => CliTransportResult | Promise<CliTransportResult>;
  readonly runRemote?: (
    orca: OrcaWorkerApi,
    hostId: string,
    args: readonly string[],
    requestId?: string,
    opts?: RemoteCliOptions,
  ) => Promise<CliTransportResult>;
  readonly discoverCliHosts?: () =>
    | { readonly hosts: readonly OrcaCliHostEntry[]; readonly error?: string }
    | Promise<{ readonly hosts: readonly OrcaCliHostEntry[]; readonly error?: string }>;
  readonly listPairedEnvironments?: () =>
    | readonly PairedEnvironmentMeta[]
    | Promise<readonly PairedEnvironmentMeta[]>;
  readonly listEnvRepos?: (envName: string) => readonly RepoOptionView[] | Promise<readonly RepoOptionView[]>;
  readonly installPairedEnvCli?: (envName: string, versionTag?: string) => Promise<{ readonly ok: boolean; readonly message: string }>;
  readonly installSshCli?: (target: string, versionTag?: string) => Promise<{ readonly ok: boolean; readonly message: string }>;
  readonly fetchLatestTag?: () => Promise<{ readonly ok: boolean; readonly tag?: string; readonly error?: string }>;
  readonly skipAutoInstallLocal?: boolean;
  readonly listModels?: (environment: string | null) => Promise<{ readonly models: readonly ModelOptionView[]; readonly error?: string }>;
  readonly localStateDir?: string | null;
}

function isPathInside(root: string, target: string): boolean {
  const normRoot = root.replace(/[\\/]+$/, ""), normTarget = target.replace(/[\\/]+$/, "");
  return Boolean(normRoot) && (normTarget === normRoot || normTarget.startsWith(`${normRoot}/`) || normTarget.startsWith(`${normRoot}\\`));
}

function workspaceMatchesHost(hostId: string, w: DiscoveredHostWorkspace): boolean {
  return hostKeyMatchesEffectiveHost(hostId, w.effectiveHostId);
}

function findWorkspaceForHostPath(hostId: string, exportedPath: string, workspaces: readonly DiscoveredHostWorkspace[], preferredRepoRoot?: string | null): DiscoveredHostWorkspace | undefined {
  const hostMatches = workspaces.filter((w) => isPathInside(w.path, exportedPath) && workspaceMatchesHost(hostId, w));
  if (hostMatches.length === 0) return undefined;
  const norm = (p: string) => p.replace(/[\\/]+$/, "");
  const pref = preferredRepoRoot ? norm(preferredRepoRoot) : null;
  const direct = pref ? hostMatches.find((w) => norm(w.path) === pref && isPathInside(`${pref}/.owlgate`, exportedPath)) : undefined;
  return direct ?? [...hostMatches].sort((a, b) => norm(b.path).length - norm(a.path).length)[0];
}

type Rec = Record<string, unknown>;
function parseVerdictDetail(runId: string, data: Rec): VerdictDetailView {
  const str = (o: Rec | null | undefined, k: string) => (o && typeof o[k] === "string" && (o[k] as string).trim() ? (o[k] as string).trim() : undefined);
  const opt = <K extends string>(k: K, v: string | undefined): Record<string, string> => (v !== undefined ? { [k]: v } : {});
  const arr = (o: Rec | null | undefined, k: string): Rec[] => (o && Array.isArray(o[k]) ? (o[k] as Rec[]) : []);
  const loc = (o: Rec) => { const f = str(o, "file"); return f ? (typeof o["line"] === "number" ? `${f}:${o["line"]}` : f) : undefined; };
  const rawRun = (data["run"] as Rec | null | undefined) ?? {}, rawV = (data["verdict"] as Rec | null | undefined) ?? null;
  const rawEvents = arr(data, "events");
  const firstPayload = [...rawEvents].reverse().map((ev) => (ev["payload"] && typeof ev["payload"] === "object" ? (ev["payload"] as Rec) : null)).find((p) => Boolean(p)) ?? null;
  const events: VerdictEventView[] = rawEvents.map((ev, i) => ({
    seq: typeof ev["seq"] === "number" ? ev["seq"] : i + 1, at: typeof ev["at"] === "string" ? ev["at"] : "",
    ...opt("phase", str(ev, "phase")), ...opt("kind", str(ev, "kind")), ...opt("decision", str(ev, "decision")),
    ...opt("reason", str(ev, "reason")), ...opt("evidenceRef", str(ev, "evidence_ref")),
    ...opt("result", str(ev, "result")), ...opt("rollbackPlan", str(ev, "rollback_plan")),
  }));
  const findings: VerdictFindingView[] = arr(rawV, "findings").map((f, i) => {
    const trace = Array.isArray(f["trace"]) ? f["trace"].filter((t): t is string => typeof t === "string" && t.length > 0) : [];
    const repro = f["repro"] && typeof f["repro"] === "object" ? (f["repro"] as Rec) : null;
    const reproFiles = arr(repro, "files").filter((rf) => Boolean(str(rf, "path"))).map((rf) => ({ path: str(rf, "path")!, content: typeof rf["content"] === "string" ? rf["content"] : "" }));
    const ex = repro?.["expect"] && typeof repro["expect"] === "object" ? (repro["expect"] as Rec) : null;
    const exParts = [ex && (typeof ex["exit"] === "number" || str(ex, "exit")) ? `exit=${ex["exit"]}` : "", str(ex, "output_regex") ? `match=${str(ex, "output_regex")}` : ""].filter(Boolean);
    return { id: str(f, "id") ?? `F${i + 1}`, severity: str(f, "severity") ?? "P1", title: str(f, "title") ?? "Finding", ...opt("location", loc(f)), trace, ...opt("reproCmd", str(repro, "cmd")), ...opt("reproExpect", exParts.length ? exParts.join(" · ") : undefined), ...(reproFiles.length ? { reproFiles } : {}) };
  });
  const safetyFacts = arr(rawV, "safety_facts").filter((sf) => Boolean(str(sf, "fact"))).map((sf) => ({ fact: str(sf, "fact")!, proofLevel: typeof sf["proof_level"] === "number" ? sf["proof_level"] : 1, ...opt("ref", str(sf, "ref")) }));
  const followUps = arr(rawV, "follow_ups").filter((fu) => Boolean(str(fu, "title"))).map((fu) => ({ title: str(fu, "title")!, category: str(fu, "category") ?? "follow-up", details: str(fu, "details") ?? "", ...opt("location", loc(fu)) }));
  const round = typeof rawRun["round"] === "number" ? rawRun["round"] : undefined;
  const fallbackQuestion = str(firstPayload, "question");
  const fallbackOptions = arr(firstPayload, "options")
    .map((o) => {
      const id = str(o, "id");
      const lbl = str(o, "label");
      return id ? (lbl ? `${id} (${lbl})` : id) : "";
    })
    .filter(Boolean);
  const lastEventReason = [...events].reverse().find((e) => Boolean(e.reason))?.reason;
  const fallbackSummary = (() => {
    const parts: string[] = [];
    if (fallbackQuestion) parts.push(fallbackQuestion);
    if (fallbackOptions.length > 0) parts.push(`选项：${fallbackOptions.join(" / ")}`);
    if (lastEventReason && !parts.some((p) => p.includes(lastEventReason)) && (!fallbackQuestion || !lastEventReason.includes(fallbackQuestion))) {
      parts.push(lastEventReason);
    } else if (!fallbackQuestion && lastEventReason) {
      parts.push(lastEventReason);
    }
    return parts.length > 0 ? parts.join(" · ") : undefined;
  })();
  const summary = str(rawV, "summary") ?? fallbackSummary;
  return {
    runId: str(rawRun, "run_id") ?? runId,
    repo: str(rawRun, "repo") ?? str(firstPayload, "repo") ?? "repo",
    ...opt("branch", str(rawRun, "branch") ?? str(firstPayload, "branch")),
    gate: str(rawRun, "gate") ?? str(firstPayload, "gate") ?? "gate",
    ...(round !== undefined ? { round } : {}),
    decision: str(rawRun, "decision") ?? [...events].reverse().find((e) => e.decision)?.decision ?? str(rawRun, "status") ?? "unknown",
    status: str(rawRun, "status") ?? [...events].reverse().find((e) => e.phase)?.phase ?? "unknown",
    headSha: typeof rawRun["head_sha"] === "string" ? rawRun["head_sha"] : (str(firstPayload, "head_sha") ?? ""),
    updatedAt: typeof rawRun["updated_at"] === "string" ? rawRun["updated_at"] : (events.at(-1)?.at ?? ""),
    ...opt("summary", summary), findings, ...(safetyFacts.length ? { safetyFacts } : {}), ...(followUps.length ? { followUps } : {}), events,
  };
}

export async function presentL2Escalation(
  orca: OrcaWorkerApi,
  item: PendingEscalationView,
): Promise<{ readonly channel: "orchestration_gate" | "cockpit_and_notification" }> {
  if (item.orchestrationTaskId) return { channel: "orchestration_gate" };
  try {
    await orca.host.call("notifications.show", { title: `Needs You · ${item.repo}`, body: item.summary });
  } catch {
  }
  return { channel: "cockpit_and_notification" };
}

async function loadCustomSshHosts(orca: OrcaWorkerApi): Promise<{ readonly targets: string[]; readonly failed: boolean }> {
  try {
    const raw = await orca.storage.get(CUSTOM_HOSTS_KEY);
    return { targets: Array.isArray(raw) ? raw.filter((x): x is string => typeof x === "string" && isValidSshTarget(x)) : [], failed: false };
  } catch { return { targets: [], failed: true }; }
}

async function loadCachedHosts(orca: OrcaWorkerApi): Promise<readonly HostStatusView[]> {
  try {
    const raw = await orca.storage.get(KNOWN_HOSTS_KEY);
    return Array.isArray(raw) ? raw.filter((x): x is HostStatusView => Boolean(x) && typeof x === "object" && typeof (x as HostStatusView).hostId === "string" && typeof (x as HostStatusView).label === "string").map((h) => ({ ...h, errorMessage: h.errorMessage ? redactSecrets(h.errorMessage) : null })) : [];
  } catch { return []; }
}

function sanitizeSnapshot(s: CockpitSnapshot): CockpitSnapshot {
  return {
    ...s,
    hosts: s.hosts.map((h) => ({ ...h, errorMessage: h.errorMessage ? redactSecrets(h.errorMessage) : null })),
    ...(s.protocolNotice ? { protocolNotice: redactSecrets(s.protocolNotice) } : {}),
    ...(s.discoverySummary ? { discoverySummary: redactSecrets(s.discoverySummary) } : {}),
  };
}

const fallbackHostLabel = (id: string) => hostKeyLabel(id);

function normalizeGitBranch(branch: string | null | undefined): string {
  return (branch ?? "").trim().replace(/^refs\/heads\//, "");
}

function pathBasename(p: string): string {
  const parts = p.replace(/[\\/]+$/, "").split(/[\\/]/).filter(Boolean);
  return parts.at(-1) ?? "";
}

function canonicalizeDiscoveredHostId(
  rawHostId: string,
  pairedEnvs: readonly PairedEnvironmentMeta[],
  cliHosts: readonly OrcaCliHostEntry[],
): string {
  if (rawHostId === "local") return "local";
  if (rawHostId.startsWith(PAIRED_ENV_PREFIX)) {
    const rawName = rawHostId.slice(PAIRED_ENV_PREFIX.length);
    const exact = cliHosts.find((h) => h.hostId === rawHostId);
    if (exact) return exact.hostId;
    const byName = cliHosts.find((h) => h.kind === "environment" && h.envName?.toLowerCase() === rawName.toLowerCase());
    return byName?.hostId ?? rawHostId;
  }
  if (rawHostId.startsWith("runtime:")) {
    const rawId = rawHostId.slice("runtime:".length);
    const isAmbiguousEnvName = (envName: string | undefined): boolean => {
      if (!envName) return true;
      const cliCount = cliHosts.filter((h) => h.kind === "environment" && h.envName === envName).length;
      const envCount = pairedEnvs.filter((e) => e.name === envName).length;
      return cliCount > 1 || envCount > 1;
    };
    const matchedEnv =
      pairedEnvs.find((e) => e.runtimeId === rawId) ??
      pairedEnvs.find((e) => Boolean(e.id) && e.id === rawId);
    if (matchedEnv) {
      if (isAmbiguousEnvName(matchedEnv.name)) return rawHostId;
      const cliMatch = cliHosts.find((h) => {
        if (h.kind !== "environment" || h.envName !== matchedEnv.name) return false;
        return !matchedEnv.id || !h.envId || h.envId === matchedEnv.id;
      });
      if (cliMatch && !isAmbiguousEnvName(cliMatch.envName)) return cliMatch.hostId;
      return rawHostId;
    }
    const cliMatch = cliHosts.find((h) => h.kind === "environment" && Boolean(h.envId) && h.envId === rawId);
    if (cliMatch && !isAmbiguousEnvName(cliMatch.envName)) {
      const nameReused = pairedEnvs.some(
        (e) => e.name === cliMatch.envName && ((Boolean(e.id) && e.id !== cliMatch.envId) || (Boolean(e.runtimeId) && e.runtimeId !== rawId)),
      );
      if (!nameReused) return cliMatch.hostId;
    }
    return rawHostId;
  }
  return rawHostId;
}

function extractHostPrefixFromWorkspaceId(workspaceId: string): string | null {
  for (const sep of ["|", "::"]) {
    const idx = workspaceId.indexOf(sep);
    if (idx <= 0) continue;
    const prefix = workspaceId.slice(0, idx);
    if (prefix === "local" || prefix.startsWith("runtime:") || prefix.startsWith(PAIRED_ENV_PREFIX) || prefix.startsWith("ssh:")) {
      return prefix;
    }
  }
  return null;
}

function resolveRawHostForContext(
  context: { readonly workspaceId?: string | null; readonly branch?: string | null; readonly displayName?: string | null },
  workspaces: readonly DiscoveredHostWorkspace[],
  opts: { readonly knownPrefixes?: ReadonlySet<string>; readonly discoveryFailed?: boolean } = {},
): string | null {
  const wsId = typeof context.workspaceId === "string" && context.workspaceId.trim() ? context.workspaceId.trim() : null;
  if (wsId) {
    const exact = workspaces.find((w) => w.id === wsId);
    if (exact?.effectiveHostId) return exact.effectiveHostId;

    const prefixed = extractHostPrefixFromWorkspaceId(wsId);
    if (prefixed) {
      return !opts.knownPrefixes || opts.knownPrefixes.has(prefixed) ? prefixed : null;
    }

    if (!opts.discoveryFailed) {
      const suffixMatches = workspaces.filter(
        (w) =>
          w.id.endsWith(`|${wsId}`) ||
          wsId.endsWith(`|${w.id}`) ||
          w.id.endsWith(`::${wsId}`) ||
          wsId.endsWith(`::${w.id}`),
      );
      if (suffixMatches.length > 0 && suffixMatches.every((w) => Boolean(w.effectiveHostId))) {
        const suffixHosts = new Set(suffixMatches.map((w) => w.effectiveHostId!));
        if (suffixHosts.size === 1) return [...suffixHosts][0]!;
      }
    }
    return null;
  }

  if (opts.discoveryFailed) return null;
  const normBranch = normalizeGitBranch(context.branch);
  if (normBranch && normBranch !== "HEAD") {
    let matches = workspaces.filter((w) => normalizeGitBranch(w.branch) === normBranch);
    const displayName = (context.displayName ?? "").trim().toLowerCase();
    if (displayName) {
      matches = matches.filter(
        (w) => (w.name ?? "").trim().toLowerCase() === displayName || pathBasename(w.path).toLowerCase() === displayName,
      );
    }
    if (matches.length > 0 && matches.every((w) => Boolean(w.effectiveHostId))) {
      const hosts = new Set(matches.map((w) => w.effectiveHostId!));
      if (hosts.size === 1) return [...hosts][0]!;
    }
  }
  return null;
}

function workspaceContextKey(
  context: { readonly workspaceId?: string | null; readonly branch?: string | null; readonly displayName?: string | null },
): string | null {
  const wsId = typeof context.workspaceId === "string" && context.workspaceId.trim() ? context.workspaceId.trim() : null;
  if (wsId) return wsId;
  const branch = normalizeGitBranch(context.branch);
  const displayName = (context.displayName ?? "").trim();
  return branch || displayName ? `ctx:${displayName}|${branch}` : null;
}

export function createPluginWorker(deps: WorkerDeps = {}) {
  const execLocal = deps.runLocal ?? runLocalCliAsync;
  const execRemote = deps.runRemote ?? runRemoteCliViaOrca;
  const getCliHosts = (force = false) =>
    deps.discoverCliHosts ? Promise.resolve(deps.discoverCliHosts()) : discoverOrcaCliHostsAsync(undefined, { force });
  const getPairedEnvironments = (force = false): Promise<readonly PairedEnvironmentMeta[]> =>
    deps.listPairedEnvironments
      ? Promise.resolve(deps.listPairedEnvironments())
      : deps.discoverCliHosts
        ? Promise.resolve([])
        : listPairedEnvironmentsAsync(undefined, { force });
  const getEnvRepos = (envName: string) =>
    deps.listEnvRepos ? Promise.resolve(deps.listEnvRepos(envName)) : listPairedEnvReposAsync(envName);
  const installPaired = deps.installPairedEnvCli ?? installCliOnPairedEnv;
  const installSsh = deps.installSshCli ?? installCliOverSsh;
  const getLatestTag = deps.fetchLatestTag ?? fetchLatestReleaseTag;
  const listModels = deps.listModels ?? listModelsViaOrca;
  const modelCache = new Map<string, { readonly atMs: number; readonly models: readonly ModelOptionView[] }>();
  const modelsInFlight = new Map<string, Promise<ModelsListResponse>>();
  const modelReqTracker = new LatestRequestTracker();
  const lastSuccessByHost = new Map<string, string>();
  const lastSnapshotByHost = new Map<string, CockpitSnapshot>();
  const latestResultByHost = new Map<string, CockpitSnapshot>();
  const persistedEnvWorktrees = new Map<string, PersistedEnvWorktree>();
  const envWorktreeChecked = new Set<string>();
  const installQueueByHost = new Map<string, Promise<unknown>>();
  const selectedRepoByHost = new Map<string, string>();
  const lastLedgerRefreshDoneByHost = new Map<string, number>();
  const ledgerTrailingTimerByHost = new Map<string, NodeJS.Timeout>();
  const ledgerInFlightHosts = new Set<string>();
  const ledgerPendingHosts = new Set<string>();
  const pairedIdentityByHost = new Map<string, string>();
  const diagBuffer = new DiagnosticRingBuffer(150);
  let sessionsCache: { readonly atMs: number; readonly sessions: OrcaRunContext["sessions"] } | null = null;
  let localWatcherActive = false;
  let hydrationReady: Promise<void> = Promise.resolve();
  // Escalation ids already seen per host; a host's first snapshot only seeds it, so a restart never replays the backlog.
  const seenEscalations = new Map<string, Set<string>>();
  let lastBadge = "";

  async function onFreshSnapshot(orca: OrcaWorkerApi, snap: CockpitSnapshot): Promise<void> {
    const needs = snap.pendingEscalations.length, running = snap.activeRuns.length;
    const badge = needs > 0
      ? { id: "owlgate", text: `Needs You ${needs}`, icon: "bell", tone: "warning", tooltip: `OwlGate: ${needs} escalation(s) need your decision` }
      : running > 0
        ? { id: "owlgate", text: `OwlGate · ${running} running`, icon: "activity", tone: "accent", tooltip: `OwlGate: ${running} review(s) running` }
        : { id: "owlgate", text: "OwlGate", icon: "gauge", tone: "neutral", tooltip: "OwlGate: toggle the sidebar" };
    const key = JSON.stringify(badge);
    if (key !== lastBadge) {
      try { await orca.host.call("statusBar.update", badge); lastBadge = key; }
      catch (err) { logDiag(orca, { level: "warn", event: "statusBar.update", detail: err instanceof Error ? err.message : String(err) }); }
    }
    const seen = seenEscalations.get(snap.hostId);
    seenEscalations.set(snap.hostId, new Set(snap.pendingEscalations.map((e) => e.id)));
    const fresh = seen ? snap.pendingEscalations.filter((e) => !seen.has(e.id)) : [];
    if (!fresh.length) return;
    const notify = await Promise.resolve(orca.settings?.get("notifyNeedsYou")).catch(() => undefined);
    if (notify === false) return;
    for (const item of fresh) await presentL2Escalation(orca, item);
  }

  /** Agent Session History is per computer and needs `history:read`; without it, author usage just stays empty. */
  async function listAgentSessions(orca: OrcaWorkerApi): Promise<OrcaRunContext["sessions"]> {
    if (sessionsCache && Date.now() - sessionsCache.atMs < SESSIONS_CACHE_TTL_MS) return sessionsCache.sessions;
    if (orca.host.has && !orca.host.has("agent.listSessions")) return [];
    try {
      const res = (await orca.host.call("agent.listSessions", { limit: 200 })) as { sessions?: OrcaRunContext["sessions"] } | null;
      const sessions = Array.isArray(res?.sessions) ? res.sessions : [];
      sessionsCache = { atMs: Date.now(), sessions };
      return sessions;
    } catch (err) {
      logDiag(orca, { level: "warn", event: "agent.listSessions", detail: err instanceof Error ? err.message : String(err) });
      sessionsCache = { atMs: Date.now(), sessions: [] };
      return [];
    }
  }

  async function withOrcaContext(orca: OrcaWorkerApi, snap: CockpitSnapshot, discovered: Awaited<ReturnType<typeof discoverOrcaHosts>>): Promise<CockpitSnapshot> {
    if (snap.activeRuns.length === 0 && snap.recentRuns.length === 0 && snap.pendingEscalations.length === 0) return snap;
    const normPath = (p: string) => p.replace(/[\\/]+$/, "");
    const selPath = snap.selectedRepo ? normPath(snap.selectedRepo) : null;
    const workspaces = discovered.workspaces
      .filter((w) => Boolean(w.path) && workspaceMatchesHost(snap.hostId, w))
      .map((w) => ({
        ...w,
        ...(selPath && snap.repoSlug && normPath(w.path) === selPath ? { repoSlug: snap.repoSlug } : {}),
      }));
    if (workspaces.length === 0) return snap;
    const base: OrcaRunContext = { workspaces, agentsByWorkspace: new Map(), sessions: [] };
    const activeWs = [...new Set([
      ...snap.activeRuns.map((r) => matchRunWorkspace(base, r.repo ?? "", r.branch)),
      ...snap.pendingEscalations.map((e) => matchEscalationWorkspace(base, e.repo, e.branch)),
    ].filter((id): id is string => Boolean(id)))];
    const [sessions, agentLists] = await Promise.all([
      listAgentSessions(orca),
      Promise.all(activeWs.map(async (workspaceId): Promise<readonly [string, readonly OrcaAgentView[]]> => {
        try {
          const res = (await orca.host.call("agents.list", { workspaceId })) as { agents?: readonly OrcaAgentView[] } | null;
          return [workspaceId, Array.isArray(res?.agents) ? res.agents : []];
        } catch {
          return [workspaceId, []];
        }
      })),
    ]);
    return attachOrcaContext(snap, { ...base, sessions, agentsByWorkspace: new Map(agentLists) });
  }

  function serializeHostInstall<T>(hostId: string, task: () => Promise<T>): Promise<T> {
    const next = (installQueueByHost.get(hostId) ?? Promise.resolve()).catch(() => undefined).then(task);
    const cleanup = next.finally(() => { if (installQueueByHost.get(hostId) === cleanup) installQueueByHost.delete(hostId); });
    installQueueByHost.set(hostId, cleanup);
    return next;
  }
  let diagHydrated = false, latestRemoteVersion: string | null = null, localCliPath: string | null = null, activeHostId = "local", focusedHostId: string | null = null, hostSelectionSeq = 0;

  async function ensureDiagHydrated(orca: OrcaWorkerApi): Promise<void> {
    if (diagHydrated) return;
    diagHydrated = true;
    try {
      const saved = await orca.storage.get(DIAG_LOGS_KEY);
      if (Array.isArray(saved) && saved.length > 0) diagBuffer.seed([...(saved as DiagnosticLogEntry[]), ...diagBuffer.list()]);
    } catch {}
  }

  function logDiag(orca: OrcaWorkerApi, input: { readonly level: DiagnosticLogEntry["level"]; readonly source?: DiagnosticLogEntry["source"]; readonly event: string; readonly hostId?: string; readonly durationMs?: number; readonly detail: string }): void {
    const entry = diagBuffer.record({ level: input.level, source: input.source ?? "worker", event: input.event, ...(input.hostId ? { hostId: input.hostId } : {}), ...(input.durationMs !== undefined ? { durationMs: input.durationMs } : {}), detail: input.detail });
    try {
      const ctx = [entry.hostId, entry.durationMs !== undefined ? `${entry.durationMs}ms` : undefined].filter(Boolean).join(", ");
      orca.log(`[${entry.level}] ${entry.event}${ctx ? ` (${ctx})` : ""}: ${entry.detail}`);
    } catch {}
    void orca.storage.set(DIAG_LOGS_KEY, diagBuffer.list().slice(-120)).catch(() => {});
  }

  const resolveTargetCliVersion = () => (latestRemoteVersion && compareSemver(latestRemoteVersion, PLUGIN_VERSION) > 0 ? latestRemoteVersion : PLUGIN_VERSION);

  function canUpgradeHost(hostId: string, cliVersion: string | null, targetVersion: string): boolean {
    const parsed = parseHostKey(hostId);
    if (parsed.kind === "paired" || parsed.kind === "direct_ssh") return true;
    if (parsed.kind === "local") return compareSemver(PLUGIN_VERSION, targetVersion) >= 0 && (!cliVersion || compareSemver(cliVersion, PLUGIN_VERSION) <= 0);
    return false;
  }

  async function callHostCli(
    orca: OrcaWorkerApi,
    hostId: string,
    args: readonly string[],
    requestId?: string,
    opts?: RemoteCliOptions,
  ): Promise<CliTransportResult> {
    return hostId === "local" ? execLocal(args) : execRemote(orca, hostId, args, requestId, opts);
  }

  function isLiveEventsForHost(targetHost: string): boolean {
    return targetHost === "local" ? localWatcherActive : isRemoteServeChannelLive(targetHost);
  }

  function parsePersistedEnvWorktree(raw: unknown): PersistedEnvWorktree | null {
    if (!raw || typeof raw !== "object") return null;
    const obj = raw as { selector?: unknown; isWindows?: unknown; repos?: unknown; identity?: unknown };
    if (!Array.isArray(obj.repos)) return null;
    const repos = obj.repos
      .filter((r): r is { path: string; name: string } => Boolean(r) && typeof r === "object" && typeof (r as { path?: unknown }).path === "string" && typeof (r as { name?: unknown }).name === "string")
      .map((r) => ({ path: r.path, name: r.name }));
    const selector = typeof obj.selector === "string" ? obj.selector : "";
    if (repos.length === 0 && !selector) return null;
    return {
      selector,
      isWindows: Boolean(obj.isWindows),
      repos,
      ...(typeof obj.identity === "string" && obj.identity ? { identity: obj.identity } : {}),
    };
  }

  function parsePersistedSshAlias(raw: unknown): PersistedSshAlias | null {
    if (!raw || typeof raw !== "object") return null;
    const obj = raw as { alias?: unknown; isWindows?: unknown; atMs?: unknown; targetHash?: unknown };
    if (typeof obj.atMs !== "number" || typeof obj.targetHash !== "string" || !obj.targetHash) return null;
    const alias = typeof obj.alias === "string" && obj.alias ? obj.alias : null;
    return { alias, isWindows: Boolean(obj.isWindows), atMs: obj.atMs, targetHash: obj.targetHash };
  }

  function defaultLocalStateDir(): string {
    return process.env["OWLGATE_STATE_DIR"] ?? join(homedir(), ".local", "state", "owlgate");
  }

  function isPersistedWorktreeFreshForEnv(envName: string, wt: PersistedEnvWorktree): boolean {
    const expectedIdentity = pairedIdentityByHost.get(`${PAIRED_ENV_PREFIX}${envName}`);
    if (wt.identity) return expectedIdentity === wt.identity;
    return !expectedIdentity;
  }

  function invalidatePersistedEnvWorktree(envName: string, orca?: OrcaWorkerApi): void {
    persistedEnvWorktrees.delete(envName);
    envWorktreeChecked.add(envName);
    clearEnvWorktreeCache(envName);
    if (orca) void orca.storage.set(`envWorktree:${envName}`, null).catch(() => {});
  }

  async function readPersistedEnvWorktree(orca: OrcaWorkerApi, envName: string): Promise<PersistedEnvWorktree | null> {
    const mem = persistedEnvWorktrees.get(envName);
    if (mem) {
      if (isPersistedWorktreeFreshForEnv(envName, mem)) {
        seedEnvWorktreeCache(envName, mem);
        return mem;
      }
      invalidatePersistedEnvWorktree(envName, orca);
      return null;
    }
    if (envWorktreeChecked.has(envName)) return null;
    envWorktreeChecked.add(envName);
    try {
      const parsed = parsePersistedEnvWorktree(await orca.storage.get(`envWorktree:${envName}`));
      if (parsed) {
        if (!isPersistedWorktreeFreshForEnv(envName, parsed)) {
          invalidatePersistedEnvWorktree(envName, orca);
          return null;
        }
        persistedEnvWorktrees.set(envName, parsed);
        seedEnvWorktreeCache(envName, parsed);
      }
      return parsed;
    } catch {
      return null;
    }
  }

  async function resolveReposForHost(
    orca: OrcaWorkerApi,
    hostId: string,
    discovered: Awaited<ReturnType<typeof discoverOrcaHosts>>,
    forceRefresh = false,
  ): Promise<readonly RepoOptionView[]> {
    if (hostId.startsWith(PAIRED_ENV_PREFIX)) {
      const envName = hostId.slice(PAIRED_ENV_PREFIX.length);
      await hydrationReady;
      if (forceRefresh) {
        persistedEnvWorktrees.delete(envName);
        if (!deps.listEnvRepos) clearEnvWorktreeCache(envName);
      } else {
        const persisted = await readPersistedEnvWorktree(orca, envName);
        if (persisted) return persisted.repos;
      }
      const repos = await getEnvRepos(envName);
      const cachedWt = getCachedEnvWorktree(envName);
      const identity = pairedIdentityByHost.get(`${PAIRED_ENV_PREFIX}${envName}`);
      const toSave: PersistedEnvWorktree = cachedWt
        ? {
            selector: cachedWt.selector,
            isWindows: cachedWt.isWindows,
            repos: cachedWt.repos.map((r) => ({ path: r.path, name: r.name })),
            ...(identity ? { identity } : {}),
          }
        : {
            selector: "",
            isWindows: false,
            repos: repos.map((r) => ({ path: r.path, name: r.name })),
            ...(identity ? { identity } : {}),
          };
      if (toSave.repos.length > 0 || toSave.selector) {
        persistedEnvWorktrees.set(envName, toSave);
        envWorktreeChecked.add(envName);
        seedEnvWorktreeCache(envName, toSave);
        void orca.storage.set(`envWorktree:${envName}`, toSave).catch(() => {});
      } else if (forceRefresh) {
        persistedEnvWorktrees.delete(envName);
        envWorktreeChecked.add(envName);
        clearEnvWorktreeCache(envName);
        void orca.storage.set(`envWorktree:${envName}`, null).catch(() => {});
      }
      return repos;
    }
    const seen = new Set<string>();
    const out: RepoOptionView[] = [];
    for (const w of discovered.workspaces) {
      if (w.effectiveHostId !== hostId || !w.path || seen.has(w.path)) continue;
      seen.add(w.path);
      const parts = w.path.replace(/[\\/]+$/, "").split(/[\\/]/);
      out.push({ path: w.path, name: parts[parts.length - 1] || w.name || w.path });
    }
    return out;
  }

  const inFlight = new Map<string, { readonly seq: number; readonly allowLocalFallback: boolean; readonly promise: Promise<CockpitSnapshot> }>();
  const recent = new Map<string, { readonly atMs: number; readonly snap: CockpitSnapshot }>();
  const snapshotTracker = new LatestRequestTracker();

  function isLatestSeq(seq: number, hostId: string, key?: string): boolean {
    return snapshotTracker.isLatest(seq, hostId, key);
  }

  function clearHostCaches(targetHost: string, orca?: OrcaWorkerApi): void {
    if (targetHost.startsWith(DIRECT_SSH_PREFIX)) resetDirectSshChannel(targetHost.slice(DIRECT_SSH_PREFIX.length));
    if (targetHost.startsWith(PAIRED_ENV_PREFIX)) {
      const envName = targetHost.slice(PAIRED_ENV_PREFIX.length);
      resetPairedEnvChannel(envName);
      if (orca) void orca.storage.set(`sshAlias:${envName}`, null).catch(() => {});
    }
    snapshotTracker.invalidate(targetHost);
    for (const key of recent.keys()) {
      if (key.startsWith(`${targetHost}|`)) recent.delete(key);
    }
  }

  function seedFromStorage(id: string, raw: unknown): CockpitSnapshot | undefined {
    if (!raw || typeof raw !== "object" || (raw as CockpitSnapshot).hostId !== id) return undefined;
    const s = sanitizeSnapshot(raw as CockpitSnapshot);
    if (!s.cliMissing && (s.cliVersion || s.recentRuns.length > 0)) {
      if (!lastSnapshotByHost.has(id)) lastSnapshotByHost.set(id, s);
      if (!lastSuccessByHost.has(id)) {
        const h = s.hosts.find((x) => x.hostId === id);
        const ts = h?.lastSuccessIso ?? (!h?.stale && s.refreshedAt ? s.refreshedAt : null);
        if (ts) lastSuccessByHost.set(id, ts);
      }
    }
    return lastSnapshotByHost.get(id);
  }

  interface UncachedSnapshotResult {
    readonly snapshot: CockpitSnapshot;
    readonly discovered: Awaited<ReturnType<typeof discoverOrcaHosts>> | null;
    readonly timings: { readonly hostsMs: number; readonly reposMs: number; readonly cliMs: number };
    readonly canAttachContext: boolean;
  }

  function reconcilePairedHostIdentities(
    pairedEnvs: readonly PairedEnvironmentMeta[],
    orca?: OrcaWorkerApi,
    preserveSeqForHost?: string,
  ): void {
    const counts = new Map<string, number>();
    for (const e of pairedEnvs) counts.set(e.name, (counts.get(e.name) ?? 0) + 1);
    for (const e of pairedEnvs) {
      if (!e.name || (counts.get(e.name) ?? 0) > 1) continue;
      const hostKey = `${PAIRED_ENV_PREFIX}${e.name}`;
      const identity = `${e.id}|${e.runtimeId}`;
      const prev = pairedIdentityByHost.get(hostKey);
      pairedIdentityByHost.set(hostKey, identity);
      const existingWt = persistedEnvWorktrees.get(e.name);
      if (existingWt && existingWt.identity !== identity) {
        invalidatePersistedEnvWorktree(e.name, orca);
      }
      if (prev !== undefined && prev !== identity) {
        resetPairedEnvChannel(e.name);
        invalidatePersistedEnvWorktree(e.name, orca);
        if (orca) {
          void orca.storage.set(`sshAlias:${e.name}`, null).catch(() => {});
          void orca.storage.set(`snapshot:${hostKey}`, null).catch(() => {});
        }
        if (hostKey !== preserveSeqForHost) snapshotTracker.invalidate(hostKey);
        for (const k of recent.keys()) {
          if (k.startsWith(`${hostKey}|`)) recent.delete(k);
        }
        selectedRepoByHost.delete(hostKey);
        latestResultByHost.delete(hostKey);
        lastSnapshotByHost.delete(hostKey);
      }
    }
  }

  function fetchSnapshot(
    orca: OrcaWorkerApi,
    requestedHostId: string,
    requestedRepoPath?: string | null,
    opts: { readonly force?: boolean; readonly publish?: boolean; readonly background?: boolean; readonly allowLocalFallback?: boolean; readonly selectHost?: boolean; readonly selSeq?: number } = {},
  ): Promise<CockpitSnapshot> {
    if (requestedRepoPath) selectedRepoByHost.set(requestedHostId, requestedRepoPath);
    const selectHost = opts.selectHost ?? !opts.background;
    const selSeq = opts.selSeq !== undefined ? opts.selSeq : (selectHost ? ++hostSelectionSeq : -1);
    const key = `${requestedHostId}|${requestedRepoPath ?? ""}`;
    const reuseMs = requestedHostId === "local" ? LOCAL_SNAPSHOT_REUSE_MS : REMOTE_SNAPSHOT_REUSE_MS;
    const allowLocalFallback = opts.allowLocalFallback !== false && focusedHostId === null;
    if (opts.force) {
      for (const k of recent.keys()) if (k.startsWith(`${requestedHostId}|`)) recent.delete(k);
    } else {
      const running = inFlight.get(key);
      if (running && isLatestSeq(running.seq, requestedHostId, key) && (!running.allowLocalFallback || allowLocalFallback)) {
        return running.promise.then((s) => {
          if (selectHost && selSeq === hostSelectionSeq) activeHostId = s.hostId;
          if (opts.publish && isLatestSeq(running.seq, s.hostId)) orca.panels.post("snapshot.updated", s);
          return s;
        });
      }
      const hit = recent.get(key);
      if (hit && Date.now() - hit.atMs < reuseMs && (hit.snap.hostId === requestedHostId || allowLocalFallback)) {
        const reusedSeq = hit.snap.seq ?? snapshotTracker.begin(requestedHostId, key).seq;
        const stamped: CockpitSnapshot = { ...hit.snap, seq: reusedSeq, liveEvents: isLiveEventsForHost(hit.snap.hostId) };
        latestResultByHost.set(requestedHostId, stamped);
        if (!opts.background) {
          if (selectHost && selSeq === hostSelectionSeq) activeHostId = stamped.hostId;
          const hostStale = Boolean(stamped.hosts.find((h) => h.hostId === stamped.hostId)?.stale);
          if (!hostStale && !stamped.cliMissing) {
            if (selectHost) void orca.storage.set(ACTIVE_HOST_KEY, stamped.hostId).catch(() => {});
            void onFreshSnapshot(orca, stamped);
          }
        }
        if (opts.publish && !opts.background) orca.panels.post("snapshot.updated", stamped);
        return Promise.resolve(stamped);
      }
    }
    const { seq } = snapshotTracker.begin(requestedHostId, key);
    const p = fetchSnapshotUncached(orca, requestedHostId, requestedRepoPath, opts.force, seq, Boolean(opts.background), allowLocalFallback, selSeq, selectHost)
      .then(({ snapshot: snap, discovered, timings, canAttachContext }) => {
        if (!isLatestSeq(seq, requestedHostId, key) || !isLatestSeq(seq, snap.hostId)) {
          const latest = latestResultByHost.get(snap.hostId);
          return latest && (!requestedRepoPath || latest.selectedRepo === requestedRepoPath) ? latest : snap;
        }
        const connection = describeHostConnection(snap.hostId);
        const stamped: CockpitSnapshot = sanitizeSnapshot({ ...snap, seq, ...(connection ? { connection } : {}) });
        snapshotTracker.markScopeSeq(snap.hostId, seq);
        latestResultByHost.set(snap.hostId, stamped);
        for (const k of recent.keys()) {
          if (k.startsWith(`${snap.hostId}|`) && k !== key) recent.delete(k);
        }
        recent.set(key, { atMs: Date.now(), snap: stamped });
        const hostStale = Boolean(stamped.hosts.find((h) => h.hostId === stamped.hostId)?.stale);
        if (!hostStale || stamped.cliMissing) {
          void orca.storage.set(`snapshot:${snap.hostId}`, stamped).catch(() => {});
        }
        if (!hostStale && !stamped.cliMissing) {
          lastSnapshotByHost.set(snap.hostId, stamped);
          if (selectHost && selSeq === hostSelectionSeq) void orca.storage.set(ACTIVE_HOST_KEY, snap.hostId).catch(() => {});
        }
        if (opts.publish && (!opts.background || snap.hostId === activeHostId)) orca.panels.post("snapshot.updated", stamped);
        // A stale or CLI-less snapshot carries empty lists, which would read as "everything resolved".
        if (!hostStale && !stamped.cliMissing && (!opts.background || snap.hostId === activeHostId)) void onFreshSnapshot(orca, stamped);

        if (canAttachContext && !hostStale && !stamped.cliMissing && discovered) {
          const ctxStart = Date.now();
          void withOrcaContext(orca, stamped, discovered)
            .then((enriched) => {
              const ctxMs = Date.now() - ctxStart;
              if (!isLatestSeq(seq, enriched.hostId)) return;
              const finalSnap = sanitizeSnapshot({ ...enriched, seq, liveEvents: isLiveEventsForHost(enriched.hostId) });
              const contextChanged =
                enriched !== stamped &&
                (JSON.stringify(finalSnap.activeRuns) !== JSON.stringify(stamped.activeRuns) ||
                  JSON.stringify(finalSnap.recentRuns) !== JSON.stringify(stamped.recentRuns) ||
                  JSON.stringify(finalSnap.pendingEscalations) !== JSON.stringify(stamped.pendingEscalations));
              if (contextChanged) {
                latestResultByHost.set(finalSnap.hostId, finalSnap);
                lastSnapshotByHost.set(finalSnap.hostId, finalSnap);
                recent.set(key, { atMs: Date.now(), snap: finalSnap });
                void orca.storage.set(`snapshot:${finalSnap.hostId}`, finalSnap).catch(() => {});
                if (finalSnap.hostId === activeHostId) orca.panels.post("snapshot.updated", finalSnap);
              }
              logDiag(orca, {
                level: "info",
                event: "snapshot.get",
                hostId: finalSnap.hostId,
                detail: `hosts=${timings.hostsMs}ms repos=${timings.reposMs}ms cli=${timings.cliMs}ms ctx=${ctxMs}ms`,
              });
            })
            .catch(() => {
              logDiag(orca, {
                level: "info",
                event: "snapshot.get",
                hostId: stamped.hostId,
                detail: `hosts=${timings.hostsMs}ms repos=${timings.reposMs}ms cli=${timings.cliMs}ms ctx=${Date.now() - ctxStart}ms`,
              });
            });
        }
        return stamped;
      })
      .finally(() => {
        if (inFlight.get(key)?.seq === seq) inFlight.delete(key);
      });
    inFlight.set(key, { seq, allowLocalFallback, promise: p });
    return p;
  }

  /** Actions answer the panel as soon as the CLI has; the fresh snapshot follows as a `snapshot.updated` push. */
  function refreshAfterAction(orca: OrcaWorkerApi, hostId: string, repoPath: string | null | undefined): Promise<unknown> {
    return fetchSnapshot(orca, hostId, repoPath, { force: true, publish: true }).catch((err: unknown) => {
      logDiag(orca, { level: "warn", event: "snapshot.afterAction", hostId, detail: err instanceof Error ? err.message : String(err) });
    });
  }

  async function fetchSnapshotUncached(
    orca: OrcaWorkerApi,
    requestedHostId: string,
    requestedRepoPath?: string | null,
    forceHosts = false,
    seq = Number.MAX_SAFE_INTEGER,
    background = false,
    allowLocalFallback = true,
    selSeq = hostSelectionSeq,
    selectHost = !background,
  ): Promise<UncachedSnapshotResult> {
    const startedAt = Date.now();
    const nowIso = new Date().toISOString();
    // A forced refresh must see hosts paired or removed since the cached list.
    const cliHostsPromise = getCliHosts(forceHosts);
    const [discovered, cliHostsRes, customTargets, cachedHosts] = await Promise.all([
      discoverOrcaHosts(orca),
      cliHostsPromise,
      loadCustomSshHosts(orca),
      loadCachedHosts(orca),
    ]);
    const hostsMs = Date.now() - startedAt;

    const hasRuntimeHosts =
      requestedHostId.startsWith("runtime:") ||
      requestedHostId.startsWith(PAIRED_ENV_PREFIX) ||
      discovered.hostIds.some((id) => id.startsWith("runtime:")) ||
      cliHostsRes.hosts.some((h) => h.kind === "environment");
    const pairedEnvs = hasRuntimeHosts ? await getPairedEnvironments(forceHosts) : [];
    if (pairedEnvs.length > 0) reconcilePairedHostIdentities(pairedEnvs, orca, requestedHostId);

    const isAmbiguousEnvName = (envName: string | undefined): boolean => {
      if (!envName) return true;
      const cliCount = cliHostsRes.hosts.filter((h) => h.kind === "environment" && h.envName === envName).length;
      const envCount = pairedEnvs.filter((e) => e.name === envName).length;
      return cliCount > 1 || envCount > 1;
    };

    const labelByHost = new Map<string, string>(discovered.labelByHost);
    const hostOrder: string[] = [];
    const addHost = (id: string, label?: string): void => {
      if (!hostOrder.includes(id)) hostOrder.push(id);
      if (label) labelByHost.set(id, label);
    };
    addHost("local", "本地");
    for (const h of cliHostsRes.hosts) {
      if (h.kind === "environment" && isAmbiguousEnvName(h.envName)) continue;
      addHost(h.hostId, h.label);
    }
    for (const id of discovered.hostIds) {
      if (id.startsWith("runtime:")) {
        const canonical = canonicalizeDiscoveredHostId(id, pairedEnvs, cliHostsRes.hosts);
        if (canonical !== id && hostOrder.includes(canonical)) continue;
      }
      addHost(id, labelByHost.get(id));
    }
    for (const t of customTargets.targets) addHost(`${DIRECT_SSH_PREFIX}${t}`, t);
    const canRestoreHost = (id: string): boolean =>
      (Boolean(cliHostsRes.error) && id.startsWith(PAIRED_ENV_PREFIX)) ||
      (Boolean(discovered.failed) && (id.startsWith("ssh:") || id.startsWith("runtime:"))) ||
      (customTargets.failed && id.startsWith(DIRECT_SSH_PREFIX));
    if (cliHostsRes.error || discovered.failed || customTargets.failed) {
      for (const ch of cachedHosts) if (canRestoreHost(ch.hostId) && !hostOrder.includes(ch.hostId)) addHost(ch.hostId, ch.label);
      for (const id of lastSnapshotByHost.keys()) if (canRestoreHost(id) && !hostOrder.includes(id)) addHost(id, labelByHost.get(id) ?? fallbackHostLabel(id));
      if (canRestoreHost(requestedHostId) && !hostOrder.includes(requestedHostId)) addHost(requestedHostId, labelByHost.get(requestedHostId) ?? fallbackHostLabel(requestedHostId));
    }

    const remoteHostIds = hostOrder.filter((id) => id !== "local");
    const effectiveRequestedHostId = requestedHostId.startsWith("runtime:")
      ? canonicalizeDiscoveredHostId(requestedHostId, pairedEnvs, cliHostsRes.hosts)
      : requestedHostId;
    let hostId = hostOrder.includes(effectiveRequestedHostId) ? effectiveRequestedHostId : "local";

    const buildConfigShowArgs = (targetHost: string, repo: string | null): string[] => {
      const hasFullModelCatalog = Boolean(modelCache.get(targetHost)?.models.length);
      return [
        "config",
        "show",
        ...(repo ? ["--repo-root", repo] : []),
        ...(hasFullModelCatalog ? ["--no-models=true"] : []),
      ];
    };

    const pickRepo = (targetHost: string, list: readonly RepoOptionView[]): string | null => {
      const savedRepo = selectedRepoByHost.get(targetHost);
      const picked =
        (requestedRepoPath && list.some((r) => r.path === requestedRepoPath) ? requestedRepoPath : null) ??
        (savedRepo && list.some((r) => r.path === savedRepo) ? savedRepo : null) ??
        list[0]?.path ??
        null;
      if (isLatestSeq(seq, targetHost)) {
        if (picked) selectedRepoByHost.set(targetHost, picked);
        else selectedRepoByHost.delete(targetHost);
      }
      return picked;
    };

    const tRepos = Date.now();
    let repos = await resolveReposForHost(orca, hostId, discovered, forceHosts);
    let pickedRepo = pickRepo(hostId, repos);
    let reposMs = Date.now() - tRepos;

    const tCli = Date.now();
    let cfgRes = await callHostCli(orca, hostId, buildConfigShowArgs(hostId, pickedRepo));
    if (hostId === "local" && allowLocalFallback && !cfgRes.ok && /ENOENT/i.test(cfgRes.error ?? "") && remoteHostIds.length > 0) {
      const candidate = remoteHostIds[0]!;
      const tCandRepos = Date.now();
      const candRepos = await resolveReposForHost(orca, candidate, discovered, forceHosts);
      reposMs += Date.now() - tCandRepos;
      const candPicked = pickRepo(candidate, candRepos);
      const candCfg = await callHostCli(orca, candidate, buildConfigShowArgs(candidate, candPicked));
      if (candCfg.ok || (!candCfg.cliMissing && !/ENOENT/i.test(candCfg.error ?? ""))) {
        hostId = candidate;
        repos = candRepos;
        pickedRepo = candPicked;
        cfgRes = candCfg;
      }
    }

    if (selectHost && selSeq === hostSelectionSeq) activeHostId = hostId;

    const discoverySummary = [
      `orca-hosts=${cliHostsRes.hosts.map((h) => h.label).join(",") || "none"}`,
      `repos=${repos.length}`,
      ...(cliHostsRes.error ? [`orca-cli: ${redactSecrets(cliHostsRes.error)}`] : []),
    ].join(" · ");

    const targetCliVersion = resolveTargetCliVersion();

    const buildOfflineFallback = async (rawError: string | undefined, cliMissing: boolean): Promise<CockpitSnapshot> => {
      let prev = lastSnapshotByHost.get(hostId);
      if (!prev && !cliMissing) prev = seedFromStorage(hostId, await orca.storage.get(`snapshot:${hostId}`).catch(() => null));
      if (cliMissing && isLatestSeq(seq, hostId)) lastSnapshotByHost.delete(hostId);
      const friendlyError = redactSecrets(formatCliErrorHint(rawError, hostId));
      const hosts: HostStatusView[] = hostOrder.map((id) => ({
        hostId: id, label: labelByHost.get(id) ?? id, reachable: id !== hostId, stale: id === hostId,
        lastSuccessIso: lastSuccessByHost.get(id) ?? null, errorMessage: id === hostId ? friendlyError : null,
      }));
      if (isLatestSeq(seq, hostId)) void orca.storage.set(KNOWN_HOSTS_KEY, hosts).catch(() => {});
      const liveEvents = isLiveEventsForHost(hostId);
      if (prev && !cliMissing) {
        return {
          ...prev, hosts, repos, selectedRepo: pickedRepo, configLoaded: false, cliMissing: false,
          pluginVersion: PLUGIN_VERSION, latestCliVersion: targetCliVersion,
          cliUpdateAvailable: Boolean(prev.cliVersion && compareSemver(prev.cliVersion, targetCliVersion) < 0),
          cliCanUpgrade: canUpgradeHost(hostId, prev.cliVersion ?? null, targetCliVersion),
          liveEvents, localCliPath, discoverySummary, refreshedAt: nowIso,
        };
      }
      return buildStaleSnapshot({
        hostId, hosts, repos, selectedRepo: pickedRepo, protocolNotice: friendlyError, cliMissing, cliVersion: null,
        pluginVersion: PLUGIN_VERSION, latestCliVersion: targetCliVersion, cliUpdateAvailable: false,
        cliCanUpgrade: canUpgradeHost(hostId, null, targetCliVersion), liveEvents, localCliPath, discoverySummary, refreshedAt: nowIso,
      });
    };

    let fallbackRuns: readonly Record<string, unknown>[] = [];
    let fallbackPaused: boolean | undefined;
    let statusRes: CliTransportResult | null = null;
    if (!cfgRes.ok) {
      logDiag(orca, { level: "warn", event: "snapshot.configShow", hostId, detail: `config show failed: ${cfgRes.error ?? cfgRes.output?.error?.message ?? "unknown"}` });
      if (!cfgRes.cliMissing && !/ENOENT/i.test(cfgRes.error ?? "")) {
        statusRes = await callHostCli(orca, hostId, ["status"]);
      }
      if (!statusRes || !statusRes.ok) {
        const cliMs = Date.now() - tCli;
        logDiag(orca, {
          level: "warn",
          event: "snapshot.get",
          hostId,
          detail: `hosts=${hostsMs}ms repos=${reposMs}ms cli=${cliMs}ms ctx=0ms err=${formatCliErrorHint(cfgRes.error ?? statusRes?.error, hostId)}`,
        });
        const offline = await buildOfflineFallback(cfgRes.error ?? statusRes?.error, Boolean(cfgRes.cliMissing || statusRes?.cliMissing));
        return { snapshot: offline, discovered: null, timings: { hostsMs, reposMs, cliMs }, canAttachContext: false };
      }
      fallbackRuns = (statusRes.output?.data?.["runs"] as Array<Record<string, unknown>> | undefined) ?? [];
      if (typeof statusRes.output?.data?.["paused"] === "boolean") fallbackPaused = statusRes.output.data["paused"];
    }
    const cliMs = Date.now() - tCli;

    const configLoaded = Boolean(cfgRes.ok && cfgRes.output?.data);
    const rawCliVersion = configLoaded
      ? (typeof cfgRes.output!.data!["cliVersion"] === "string" ? cfgRes.output!.data!["cliVersion"] : null)
      : (lastSnapshotByHost.get(hostId)?.cliVersion ?? null);
    const cliVersion = normalizeVersion(rawCliVersion);
    const cliUpdateAvailable = Boolean(cliVersion && compareSemver(cliVersion, targetCliVersion) < 0);
    const cliCanUpgrade = canUpgradeHost(hostId, cliVersion, targetCliVersion);
    const statusProtocolRange = !configLoaded && typeof statusRes?.output?.data?.["protocolRange"] === "string"
      ? statusRes.output.data["protocolRange"]
      : "";
    const protocolRange = configLoaded && typeof cfgRes.output!.data!["protocolRange"] === "string"
      ? cfgRes.output!.data!["protocolRange"]
      : statusProtocolRange;
    const compatible = configLoaded
      ? isProtocolVersionCompatible(protocolRange)
      : statusProtocolRange
        ? isProtocolVersionCompatible(statusProtocolRange)
        : statusRes?.output?.protocol_version === PROTOCOL_VERSION;
    const protocolNotice = compatible ? null : `请升级 CLI 到兼容版本（当前协议范围: ${protocolRange || "unknown"}）。`;

    if (isLatestSeq(seq, hostId)) lastSuccessByHost.set(hostId, nowIso);
    const hosts: HostStatusView[] = hostOrder.map((id) => ({
      hostId: id, label: labelByHost.get(id) ?? id, reachable: true, stale: false,
      lastSuccessIso: lastSuccessByHost.get(id) ?? null, errorMessage: null,
    }));
    if (isLatestSeq(seq, hostId)) void orca.storage.set(KNOWN_HOSTS_KEY, hosts).catch(() => {});

    const liveEvents = isLiveEventsForHost(hostId);
    const liveSnapshot = buildLiveSnapshot({
      hostId, hosts, repos, selectedRepo: pickedRepo, configLoaded, compatible, protocolNotice,
      configShowData: (configLoaded ? cfgRes.output!.data : fallbackPaused !== undefined ? { paused: fallbackPaused } : {}) as Record<string, unknown>, fallbackRuns,
      cliVersion, pluginVersion: PLUGIN_VERSION, latestCliVersion: targetCliVersion, cliUpdateAvailable, cliCanUpgrade,
      liveEvents, localCliPath, discoverySummary, refreshedAt: nowIso,
    });
    const canonicalWorkspaces = hasRuntimeHosts
      ? discovered.workspaces.map((w) => ({
          ...w,
          effectiveHostId: w.effectiveHostId
            ? canonicalizeDiscoveredHostId(w.effectiveHostId, pairedEnvs, cliHostsRes.hosts)
            : null,
        }))
      : discovered.workspaces;
    const canonicalDiscovered = { ...discovered, workspaces: canonicalWorkspaces };
    const hasHostWorkspaces = canonicalWorkspaces.some((w) => Boolean(w.path) && workspaceMatchesHost(hostId, w));
    if (!hasHostWorkspaces) {
      logDiag(orca, {
        level: "info",
        event: "snapshot.get",
        hostId,
        detail: `hosts=${hostsMs}ms repos=${reposMs}ms cli=${cliMs}ms ctx=0ms`,
      });
    }
    return {
      snapshot: liveSnapshot,
      discovered: hasHostWorkspaces ? canonicalDiscovered : null,
      timings: { hostsMs, reposMs, cliMs },
      canAttachContext: hasHostWorkspaces,
    };
  }

  async function resolveFocusedWorkspaceHost(
    orca: OrcaWorkerApi,
    contextOverride?: { readonly workspaceId?: string | null; readonly branch?: string | null; readonly displayName?: string | null } | null,
  ): Promise<WorkspaceHostResponse> {
    let ctx = contextOverride;
    if (ctx === undefined) {
      if (orca.host.has && !orca.host.has("workspace.readContext")) {
        return { hostId: null, workspaceId: null };
      }
      try {
        ctx = (await orca.host.call("workspace.readContext", {})) as OrcaWorkspaceContext | null;
      } catch {
        return { hostId: null, workspaceId: null };
      }
    }
    if (!ctx) return { hostId: null, workspaceId: null };
    const focusKey = workspaceContextKey(ctx);
    const [discovered, cliHostsRes, pairedEnvs] = await Promise.all([
      discoverOrcaHosts(orca),
      getCliHosts(false),
      getPairedEnvironments(false),
    ]);
    if (pairedEnvs.length > 0) reconcilePairedHostIdentities(pairedEnvs, orca);
    const isAmbiguousEnvName = (envName: string | undefined): boolean => {
      if (!envName) return true;
      const cliCount = cliHostsRes.hosts.filter((h) => h.kind === "environment" && h.envName === envName).length;
      const envCount = pairedEnvs.filter((e) => e.name === envName).length;
      return cliCount > 1 || envCount > 1;
    };
    const usableCliHosts = cliHostsRes.hosts.filter((h) => h.kind !== "environment" || !isAmbiguousEnvName(h.envName));
    const cliHostSet = new Set<string>(usableCliHosts.map((h) => h.hostId));
    const discoveredSet = new Set<string>(discovered.hostIds);
    const knownPrefixes = new Set<string>(["local", ...discovered.hostIds, ...usableCliHosts.map((h) => h.hostId)]);
    for (const candidate of [
      ...usableCliHosts.filter((h) => h.envId).map((h) => `runtime:${h.envId!}`),
      ...pairedEnvs.filter((e) => e.runtimeId).map((e) => `runtime:${e.runtimeId}`),
      ...pairedEnvs.filter((e) => e.id).map((e) => `runtime:${e.id}`),
    ]) {
      const canonical = canonicalizeDiscoveredHostId(candidate, pairedEnvs, cliHostsRes.hosts);
      if (discoveredSet.has(candidate) || cliHostSet.has(canonical)) {
        knownPrefixes.add(candidate);
      }
    }
    const rawHostId = resolveRawHostForContext(ctx, discovered.workspaces, {
      knownPrefixes,
      discoveryFailed: Boolean(discovered.failed),
    });
    if (!rawHostId) return { hostId: null, workspaceId: focusKey };
    const hostId = canonicalizeDiscoveredHostId(rawHostId, pairedEnvs, cliHostsRes.hosts);
    if (hostId !== "local" && !discoveredSet.has(hostId) && !cliHostSet.has(hostId)) {
      return { hostId: null, workspaceId: focusKey };
    }
    const cliLabel = cliHostsRes.hosts.find((h) => h.hostId === hostId)?.label;
    const hostLabel = hostId === "local" ? "本地" : (cliLabel ?? discovered.labelByHost.get(hostId) ?? fallbackHostLabel(hostId));
    return { hostId, workspaceId: focusKey, hostLabel };
  }

  return function activate(orca: OrcaWorkerApi): void {
    if (!deps.skipAutoInstallLocal) localCliPath = ensureLocalCliAutoInstalled().installedPath;
    orca.hooks.on("agent.tool.before", (ev) => evaluateToolBeforeHook(ev));

    setEnvCacheListeners({
      onEnvWorktree: (envName, info) => {
        const identity = pairedIdentityByHost.get(`${PAIRED_ENV_PREFIX}${envName}`) ?? info.identity;
        const sanitized: PersistedEnvWorktree = {
          selector: info.selector,
          isWindows: info.isWindows,
          repos: info.repos.map((r) => ({ path: r.path, name: r.name })),
          ...(identity ? { identity } : {}),
        };
        persistedEnvWorktrees.set(envName, sanitized);
        envWorktreeChecked.add(envName);
        void orca.storage.set(`envWorktree:${envName}`, sanitized).catch(() => {});
      },
      onSshAlias: (envName, entry) => {
        const sanitized: PersistedSshAlias = {
          alias: entry.alias,
          isWindows: entry.isWindows,
          atMs: entry.atMs,
          targetHash: entry.targetHash,
        };
        void orca.storage.set(`sshAlias:${envName}`, sanitized).catch(() => {});
      },
    });

    const notifyLiveEventsLost = (lostHostId: string): void => {
      const latest = latestResultByHost.get(lostHostId);
      if (!latest || !latest.liveEvents) return;
      const updated: CockpitSnapshot = { ...latest, liveEvents: false };
      latestResultByHost.set(lostHostId, updated);
      if (lostHostId === activeHostId) orca.panels.post("snapshot.updated", updated);
    };

    const runLedgerRefresh = (changedHostId: string): void => {
      if (ledgerInFlightHosts.has(changedHostId)) {
        ledgerPendingHosts.add(changedHostId);
        return;
      }
      ledgerInFlightHosts.add(changedHostId);
      const isBg = changedHostId !== activeHostId;
      void fetchSnapshot(orca, changedHostId, selectedRepoByHost.get(changedHostId), {
        force: true,
        publish: true,
        background: isBg,
        selectHost: false,
      })
        .catch((err: unknown) => {
          logDiag(orca, { level: "warn", event: "ledger.changed", hostId: changedHostId, detail: err instanceof Error ? err.message : String(err) });
        })
        .finally(() => {
          ledgerInFlightHosts.delete(changedHostId);
          lastLedgerRefreshDoneByHost.set(changedHostId, Date.now());
          if (ledgerPendingHosts.delete(changedHostId)) {
            handleLedgerChanged(changedHostId);
          }
        });
    };

    const handleLedgerChanged = (changedHostId: string): void => {
      if (ledgerInFlightHosts.has(changedHostId)) {
        ledgerPendingHosts.add(changedHostId);
        return;
      }
      const now = Date.now();
      const prevDone = lastLedgerRefreshDoneByHost.get(changedHostId) ?? 0;
      const elapsed = now - prevDone;
      if (elapsed >= LEDGER_EVENT_MIN_GAP_MS) {
        const existing = ledgerTrailingTimerByHost.get(changedHostId);
        if (existing) {
          clearTimeout(existing);
          ledgerTrailingTimerByHost.delete(changedHostId);
        }
        runLedgerRefresh(changedHostId);
        return;
      }
      if (!ledgerTrailingTimerByHost.has(changedHostId)) {
        const waitMs = Math.max(50, LEDGER_EVENT_MIN_GAP_MS - elapsed);
        const t = setTimeout(() => {
          ledgerTrailingTimerByHost.delete(changedHostId);
          runLedgerRefresh(changedHostId);
        }, waitMs);
        t.unref?.();
        ledgerTrailingTimerByHost.set(changedHostId, t);
      }
    };

    setServeEventHandler((eventHostId, ev) => {
      if (ev.event === "ledger.changed") handleLedgerChanged(eventHostId);
    });
    setServeCloseHandler((closedHostId) => {
      notifyLiveEventsLost(closedHostId);
    });

    const localWatchDir = deps.localStateDir !== undefined ? deps.localStateDir : defaultLocalStateDir();
    if (localWatchDir && existsSync(localWatchDir)) {
      let localWatcher: FSWatcher | null = null;
      let localDebounce: NodeJS.Timeout | null = null;
      let localMaxWait: NodeJS.Timeout | null = null;
      const statLocalStamp = (file: string): { readonly size: number; readonly stamp: string } | null => {
        try {
          const st = statSync(join(localWatchDir, file));
          return { size: st.size, stamp: `${st.mtimeMs}:${st.size}` };
        } catch {
          return null;
        }
      };
      let lastLocalDbStamp = statLocalStamp("ledger.v1.sqlite")?.stamp ?? "";
      let lastLocalWalStamp = statLocalStamp("ledger.v1.sqlite-wal")?.stamp ?? "";
      const fireLocalLedger = (): void => {
        if (localDebounce) { clearTimeout(localDebounce); localDebounce = null; }
        if (localMaxWait) { clearTimeout(localMaxWait); localMaxWait = null; }
        handleLedgerChanged("local");
      };
      try {
        localWatcher = watch(localWatchDir, (_eventType, filename) => {
          const name = typeof filename === "string" ? filename : filename ? String(filename) : "";
          if (!name || !LEDGER_WATCH_FILES.has(basename(name))) return;
          const db = statLocalStamp("ledger.v1.sqlite");
          const wal = statLocalStamp("ledger.v1.sqlite-wal");
          const dbStamp = db?.stamp ?? "";
          const walStamp = wal?.stamp ?? "";
          const walHasData = Boolean(wal && wal.size > 0 && walStamp !== lastLocalWalStamp);
          const dbChanged = dbStamp !== lastLocalDbStamp;
          if (!walHasData && !dbChanged) return;
          lastLocalDbStamp = dbStamp;
          lastLocalWalStamp = walStamp;
          if (localDebounce) clearTimeout(localDebounce);
          localDebounce = setTimeout(fireLocalLedger, LEDGER_WATCH_DEBOUNCE_MS);
          localDebounce.unref?.();
          if (!localMaxWait) {
            localMaxWait = setTimeout(fireLocalLedger, LEDGER_WATCH_DEBOUNCE_MS * 3);
            localMaxWait.unref?.();
          }
        });
        localWatcher.on("error", () => {
          localWatcherActive = false;
          notifyLiveEventsLost("local");
        });
        localWatcher.unref?.();
        localWatcherActive = true;
      } catch {
        localWatcherActive = false;
        try { localWatcher?.close(); } catch {}
      }
    }

    hydrationReady = (async () => {
      try {
        const cachedHosts = await loadCachedHosts(orca);
        const envNames = new Set<string>();
        for (const h of cachedHosts) {
          if (h.hostId.startsWith(PAIRED_ENV_PREFIX)) envNames.add(h.hostId.slice(PAIRED_ENV_PREFIX.length));
        }
        const savedActive = await orca.storage.get(ACTIVE_HOST_KEY).catch(() => null);
        if (typeof savedActive === "string" && savedActive.startsWith(PAIRED_ENV_PREFIX)) {
          envNames.add(savedActive.slice(PAIRED_ENV_PREFIX.length));
        }
        await Promise.all(
          [...envNames].map(async (envName) => {
            const [rawWt, rawAlias] = await Promise.all([
              orca.storage.get(`envWorktree:${envName}`).catch(() => null),
              orca.storage.get(`sshAlias:${envName}`).catch(() => null),
            ]);
            const wt = parsePersistedEnvWorktree(rawWt);
            if (wt) {
              persistedEnvWorktrees.set(envName, wt);
              envWorktreeChecked.add(envName);
            }
            const aliasEntry = parsePersistedSshAlias(rawAlias);
            if (aliasEntry) seedSshAliasCache(envName, aliasEntry);
          }),
        );
      } catch {}
    })();

    let lastObservedFocusKey: string | null | undefined = undefined;
    let lastPostedFocusKey: string | null | undefined = undefined;
    let lastPostedHostId: string | null = null;
    let workspaceChangeSeq = 0;
    let focusMutationSeq = 0;

    orca.panels.handle<WorkspaceHostRequest, WorkspaceHostResponse>("workspace.host", async (req) => {
      const hasOverride = Boolean(req && (req.workspaceId || req.branch || req.displayName));
      const startMutationSeq = focusMutationSeq;
      const startedAt = Date.now();
      const res = await resolveFocusedWorkspaceHost(orca, hasOverride ? req : undefined);
      if (!hasOverride && startMutationSeq !== focusMutationSeq) {
        return { hostId: null, workspaceId: null };
      }
      if (res.hostId) focusedHostId = res.hostId;
      if (!hasOverride && lastPostedFocusKey === undefined && res.hostId && res.workspaceId && Date.now() - startedAt < 18_000) {
        lastObservedFocusKey = res.workspaceId;
        lastPostedFocusKey = res.workspaceId;
        lastPostedHostId = res.hostId;
      }
      return res;
    });
    orca.panels.handle<SnapshotCachedRequest, SnapshotCachedResponse>("snapshot.cached", async (req) => {
      const hostId = req?.hostId ?? activeHostId;
      const [rawSnap, hosts, rawModels] = await Promise.all([orca.storage.get(`snapshot:${hostId}`).catch(() => null), loadCachedHosts(orca), orca.storage.get(`models:${hostId}`).catch(() => null)]);
      const cachedSnap = rawSnap && typeof rawSnap === "object" && (rawSnap as CockpitSnapshot).hostId === hostId ? sanitizeSnapshot({ ...(rawSnap as CockpitSnapshot), fromCache: true }) : null;
      if (cachedSnap) seedFromStorage(hostId, rawSnap);
      const rm = rawModels as { models?: unknown; atMs?: unknown } | null;
      const cachedModels = rm && typeof rm === "object" && Array.isArray(rm.models) && typeof rm.atMs === "number" && Date.now() - rm.atMs < MODEL_DISK_CACHE_TTL_MS ? (rm.models as readonly ModelOptionView[]) : (modelCache.get(hostId)?.models ?? []);
      return { snapshot: cachedSnap, hosts, models: cachedModels };
    });

    orca.panels.handle<SnapshotGetRequest, CockpitSnapshot>("snapshot.get", async (req) => {
      const targetHost = req?.hostId ?? activeHostId;
      const requestedRepo = req?.repoPath;
      const reqSelSeq = ++hostSelectionSeq;
      const fallbackOpt = req?.allowLocalFallback !== undefined ? { allowLocalFallback: req.allowLocalFallback } : {};
      if (req?.force === true) {
        return fetchSnapshot(orca, targetHost, requestedRepo, { force: true, selSeq: reqSelSeq, ...fallbackOpt });
      }
      const key = `${targetHost}|${requestedRepo ?? ""}`;
      const reuseMs = targetHost === "local" ? LOCAL_SNAPSHOT_REUSE_MS : REMOTE_SNAPSHOT_REUSE_MS;
      const recentHit = recent.get(key);
      if (recentHit && Date.now() - recentHit.atMs < reuseMs) {
        if (targetHost.startsWith(PAIRED_ENV_PREFIX)) {
          const pairedEnvs = await getPairedEnvironments(false);
          if (pairedEnvs.length > 0) reconcilePairedHostIdentities(pairedEnvs, orca);
        }
        if (recent.has(key)) {
          return fetchSnapshot(orca, targetHost, requestedRepo, { selSeq: reqSelSeq, ...fallbackOpt });
        }
      }

      let cached: CockpitSnapshot | undefined = latestResultByHost.get(targetHost) ?? lastSnapshotByHost.get(targetHost);
      if (!cached) {
        const raw = await orca.storage.get(`snapshot:${targetHost}`).catch(() => null);
        if (raw && typeof raw === "object" && (raw as CockpitSnapshot).hostId === targetHost) {
          seedFromStorage(targetHost, raw);
          cached = sanitizeSnapshot(raw as CockpitSnapshot);
        }
      }
      if (cached && (!requestedRepo || cached.selectedRepo === requestedRepo)) {
        void fetchSnapshot(orca, targetHost, requestedRepo, { publish: true, selSeq: reqSelSeq, ...fallbackOpt }).catch((err: unknown) => {
          logDiag(orca, { level: "warn", event: "snapshot.revalidate", hostId: targetHost, detail: err instanceof Error ? err.message : String(err) });
        });
        return sanitizeSnapshot({ ...cached, fromCache: true });
      }
      return fetchSnapshot(orca, targetHost, requestedRepo, { selSeq: reqSelSeq, ...fallbackOpt });
    });

    orca.panels.handle<ModelsListRequest, ModelsListResponse>("models.list", async (req) => {
      const startedAt = Date.now();
      const hostId = req?.hostId ?? activeHostId;
      // Orca can query its own host and paired servers; plain SSH hosts keep the CLI-reported list.
      const environment = hostId === "local" ? null : hostId.startsWith(PAIRED_ENV_PREFIX) ? hostId.slice(PAIRED_ENV_PREFIX.length) : undefined;
      if (environment === undefined) return { ok: false, models: [], source: "unsupported" };
      const hit = modelCache.get(hostId);
      if (!req?.force && hit && Date.now() - hit.atMs < MODEL_CACHE_TTL_MS) return { ok: true, models: hit.models, source: "orca" };
      if (!req?.force) {
        try {
          const disk = (await orca.storage.get(`models:${hostId}`)) as { atMs?: number; models?: readonly ModelOptionView[] } | null;
          if (disk && Array.isArray(disk.models) && disk.models.length > 0 && typeof disk.atMs === "number" && Date.now() - disk.atMs < MODEL_CACHE_TTL_MS) {
            modelCache.set(hostId, { atMs: disk.atMs, models: disk.models });
            return { ok: true, models: disk.models, source: "orca" };
          }
        } catch {
        }
      }
      const fetchNow = async (): Promise<ModelsListResponse> => {
        const token = modelReqTracker.begin(hostId);
        const res = await listModels(environment);
        const ok = !res.error && res.models.length > 0;
        if (ok && token.isLatest()) {
          const nowMs = Date.now();
          modelCache.set(hostId, { atMs: nowMs, models: res.models });
          void orca.storage.set(`models:${hostId}`, { atMs: nowMs, models: res.models }).catch(() => {});
        }
        logDiag(orca, { level: res.error ? "warn" : "info", event: "models.list", hostId, durationMs: Date.now() - startedAt, detail: res.error ? `partial/error (${res.models.length} models): ${res.error}` : `ok (${res.models.length} models)` });
        return { ok, models: res.models, source: "orca", ...(res.error ? { error: redactSecrets(res.error) } : {}) };
      };
      if (req?.force) return fetchNow();
      const pending = modelsInFlight.get(hostId);
      if (pending) return pending;
      const p = fetchNow().finally(() => {
        if (modelsInFlight.get(hostId) === p) modelsInFlight.delete(hostId);
      });
      modelsInFlight.set(hostId, p);
      return p;
    });

    orca.panels.handle<ConfigUpdateRequest, { ok: boolean; message: string }>("config.update", async (req) => {
      const effectiveRepo = req.repoPath !== undefined ? req.repoPath : (selectedRepoByHost.get(req.hostId) ?? null);
      const args = ["config", "set", ...(effectiveRepo ? ["--repo-root", effectiveRepo] : [])];
      if (typeof req.overnightEnabled === "boolean") args.push("--overnight-enabled", String(req.overnightEnabled));
      if (req.overnightStart) args.push("--overnight-start", req.overnightStart);
      if (req.overnightEnd) args.push("--overnight-end", req.overnightEnd);
      if (req.timezone) args.push("--timezone", req.timezone);
      if (req.roles) {
        const roles: Record<string, unknown> = {};
        for (const [role, v] of Object.entries(req.roles)) {
          if (v === undefined) continue;
          const [head, ...rest] = v?.chain ?? [];
          roles[role] = head ? { ...head, crossFamily: v!.crossFamily, ...(rest.length > 0 ? { fallbacks: rest } : {}) } : null;
        }
        args.push("--roles-json", JSON.stringify(roles));
      }
      const res = await callHostCli(orca, req.hostId, args, undefined, { timeoutMs: ACTION_TIMEOUT_MS });
      logDiag(orca, {
        level: res.ok ? "info" : "error",
        event: "config.update",
        hostId: req.hostId,
        detail: res.ok ? "saved" : (res.output?.error?.message ?? res.error ?? "failed"),
      });
      if (res.ok) void refreshAfterAction(orca, req.hostId, effectiveRepo);
      return {
        ok: res.ok,
        message: res.ok ? "已保存" : (res.output?.error?.message ?? res.error ?? "保存失败"),
      };
    });

    orca.panels.handle<RepoActionRequest, { ok: boolean; message: string }>("repo.action", async (req) => {
      const cmdArgs =
        req.action === "init"
          ? ["init", "--repo-root", req.repoPath]
          : req.action === "doctor"
            ? ["doctor", "--repo-root", req.repoPath]
            : ["forge", "protect", "--repo-root", req.repoPath];
      const res = await callHostCli(orca, req.hostId, cmdArgs, undefined, { timeoutMs: ACTION_TIMEOUT_MS });
      logDiag(orca, { level: res.ok ? "info" : "error", event: `repo.${req.action}`, hostId: req.hostId, detail: res.ok ? req.repoPath : (res.output?.error?.message ?? res.error ?? "failed") });
      void refreshAfterAction(orca, req.hostId, req.repoPath);
      return {
        ok: res.ok,
        message: res.ok ? `${req.action} 执行成功` : (res.output?.error?.message ?? res.error ?? `${req.action} 失败`),
      };
    });

    orca.panels.handle<PauseToggleRequest, { ok: boolean; error?: string }>("dispatch.pause", async (req) => {
      const res = await callHostCli(orca, req.hostId, [req.action], undefined, { timeoutMs: ACTION_TIMEOUT_MS });
      if (res.ok) {
        void refreshAfterAction(orca, req.hostId, req.repoPath);
      } else if (/timeout/i.test(res.error ?? "")) {
        void fetchSnapshot(orca, req.hostId, req.repoPath, { force: true, publish: true, selectHost: false }).catch(() => {});
      }
      return { ok: res.ok, ...(res.error ? { error: redactSecrets(res.error) } : {}) };
    });

    const extractVer = (r: CliTransportResult) =>
      r.ok && typeof r.output?.data?.["version"] === "string" ? normalizeVersion(r.output.data["version"]) : null;

    orca.panels.handle<HostInstallCliRequest, { ok: boolean; message: string }>("hosts.installCli", async (req) => {
      const targetHost = req?.hostId ?? activeHostId;
      const requestedTag = req?.versionTag?.trim();
      if (requestedTag && !isValidReleaseTag(requestedTag)) return { ok: false, message: `版本标签无效：${requestedTag}` };
      return serializeHostInstall(targetHost, async () => {
        let targetTag = requestedTag || `v${resolveTargetCliVersion()}`;
        if (req?.reinstall) {
          const liveVer = extractVer(await callHostCli(orca, targetHost, ["version"]));
          if (!liveVer) return { ok: false, message: "无法读取当前运行的 CLI 版本，已保留现有安装。" };
          targetTag = `v${liveVer}`;
        }
        if (targetHost === "local") {
          const targetVer = normalizeVersion(targetTag);
          if (targetVer && compareSemver(PLUGIN_VERSION, targetVer) < 0) {
            return { ok: false, message: `本机 CLI 随插件打包 (v${PLUGIN_VERSION})，无法单独升级至 ${targetTag}；请在 Orca 插件管理中更新插件。` };
          }
          const res = ensureLocalCliAutoInstalled();
          localCliPath = res.installedPath;
          clearHostCaches("local", orca);
          const postVer = !deps.runLocal && res.installedPath ? await runLocalCliAsync(["version"], res.installedPath) : await callHostCli(orca, "local", ["version"]);
          await fetchSnapshot(orca, "local", selectedRepoByHost.get("local"), { force: true, publish: true });
          if (!res.installedPath) return { ok: false, message: res.error ?? "本机安装失败" };
          if (!postVer.ok || !postVer.output?.data) return { ok: false, message: `本机安装后无法验证 CLI 版本（${res.installedPath}）：${postVer.error ?? "检测失败"}` };
          const actualVer = extractVer(postVer);
          if (targetVer && (!actualVer || compareSemver(actualVer, targetVer) < 0)) {
            return { ok: false, message: `本机终端入口 (${res.installedPath}) 仍为 ${actualVer ? `v${actualVer}` : "未知版本"}（目标 ${targetTag}），请检查是否存在非插件安装的旧版 owlgate。` };
          }
          return { ok: true, message: `本机 CLI 已就绪 (v${actualVer ?? PLUGIN_VERSION})` };
        }
        if (targetHost.startsWith(PAIRED_ENV_PREFIX) || targetHost.startsWith(DIRECT_SSH_PREFIX)) {
          const startedAt = Date.now();
          const isPaired = targetHost.startsWith(PAIRED_ENV_PREFIX);
          const hostName = isPaired ? targetHost.slice(PAIRED_ENV_PREFIX.length) : targetHost.slice(DIRECT_SSH_PREFIX.length);
          const targetVer = normalizeVersion(targetTag);
          if (!req?.reinstall && targetVer) {
            const preVer = await callHostCli(orca, targetHost, ["version"]);
            if (!preVer.ok && !preVer.cliMissing) {
              const msg = `${hostName} 升级前无法读取当前版本（${preVer.error ?? "连接超时"}），已保留现有安装。`;
              logDiag(orca, { level: "warn", event: "hosts.installCli", hostId: targetHost, durationMs: Date.now() - startedAt, detail: msg });
              return { ok: false, message: msg };
            }
            if (preVer.ok) {
              const liveVer = extractVer(preVer);
              if (!liveVer) {
                const msg = `${hostName} 当前版本无法识别，已保留现有安装。`;
                logDiag(orca, { level: "warn", event: "hosts.installCli", hostId: targetHost, durationMs: Date.now() - startedAt, detail: msg });
                return { ok: false, message: msg };
              }
              if (compareSemver(liveVer, targetVer) >= 0) {
                clearHostCaches(targetHost, orca);
                await fetchSnapshot(orca, targetHost, selectedRepoByHost.get(targetHost), { force: true, publish: true });
                const msg = `${hostName} 当前已是 v${liveVer}，已跳过旧版本 ${targetTag}`;
                logDiag(orca, { level: "info", event: "hosts.installCli", hostId: targetHost, durationMs: Date.now() - startedAt, detail: msg });
                return { ok: true, message: msg };
              }
            }
          }
          const res = isPaired ? await installPaired(hostName, targetTag) : await installSsh(hostName, targetTag);
          clearHostCaches(targetHost, orca);
          const postVer = await callHostCli(orca, targetHost, ["version"]);
          await fetchSnapshot(orca, targetHost, selectedRepoByHost.get(targetHost), { force: true, publish: true });
          let verifiedRes = res;
          if (res.ok) {
            if (!postVer.ok || !postVer.output?.data) {
              verifiedRes = { ok: false, message: `${hostName} 安装后无法验证 CLI（${postVer.error ?? "连接失败或 Node < 24"}）` };
            } else {
              const postRange = String(postVer.output.data["protocolRange"] ?? "");
              const actualVer = extractVer(postVer);
              if (!isProtocolVersionCompatible(postRange)) verifiedRes = { ok: false, message: `${hostName} 安装后协议不兼容（${postRange || "unknown"}）` };
              else if (targetVer && (!actualVer || compareSemver(actualVer, targetVer) < 0)) verifiedRes = { ok: false, message: `${hostName} CLI 仍为 ${actualVer ? `v${actualVer}` : "未知版本"}（目标 ${targetTag}），请检查远端 PATH。` };
            }
          }
          logDiag(orca, { level: verifiedRes.ok ? "info" : "error", event: "hosts.installCli", hostId: targetHost, durationMs: Date.now() - startedAt, detail: `${targetTag}: ${verifiedRes.message}` });
          return verifiedRes;
        }
        return { ok: false, message: `暂不支持在 ${targetHost} 自动安装` };
      });
    });

    orca.panels.handle<HostCheckUpdateRequest, HostCheckUpdateResponse>("hosts.checkUpdate", async (req) => {
      const targetHost = req?.hostId ?? activeHostId;
      const prevKnownVersion = lastSnapshotByHost.get(targetHost)?.cliVersion ?? null;
      const prevKnownAt = lastSuccessByHost.get(targetHost) ?? null;
      clearHostCaches(targetHost, orca);
      const [latestRes, hostVerRes] = await Promise.all([getLatestTag(), callHostCli(orca, targetHost, ["version"])]);
      const parsedLatest = latestRes.ok && latestRes.tag ? normalizeVersion(latestRes.tag) : null;
      if (parsedLatest) latestRemoteVersion = parsedLatest;
      await fetchSnapshot(orca, targetHost, selectedRepoByHost.get(targetHost), { force: true, publish: true });
      const latestVersion = resolveTargetCliVersion();
      const currentVersion = extractVer(hostVerRes);
      const hostOffline = !hostVerRes.ok && !hostVerRes.cliMissing;
      const updateAvailable = Boolean(currentVersion && compareSemver(currentVersion, latestVersion) < 0);
      logDiag(orca, {
        level: latestRes.ok && !hostOffline ? "info" : "warn", event: "hosts.checkUpdate", hostId: targetHost,
        detail: `latest=${latestRes.ok ? latestVersion : `err(${latestRes.error ?? "failed"})`} host=${hostVerRes.ok ? (currentVersion ?? "unknown") : hostVerRes.cliMissing ? "missing" : `err(${hostVerRes.error ?? "offline"})`} updateAvailable=${String(updateAvailable)}`,
      });
      if (hostOffline) {
        const lastSeen = prevKnownVersion ? `（上次读取 v${prevKnownVersion}${prevKnownAt ? ` @ ${prevKnownAt}` : ""}）` : "";
        const hostErr = hostVerRes.error ?? "连接失败";
        return {
          ok: false, currentVersion: null, latestVersion, updateAvailable: false,
          message: latestRes.ok ? `最新版本 v${latestVersion}；无法读取主机当前版本（${hostErr}）${lastSeen}` : `检查更新失败：GitHub（${latestRes.error ?? "无法连接"}）；主机（${hostErr}）${lastSeen}`,
        };
      }
      if (!latestRes.ok) {
        return { ok: false, currentVersion, latestVersion, updateAvailable, message: `检查更新失败：${latestRes.error ?? "无法连接 GitHub"}${hostVerRes.cliMissing ? "（主机未安装 CLI）" : ""}` };
      }
      return {
        ok: true, currentVersion, latestVersion, updateAvailable,
        message: updateAvailable
          ? `发现新版本 v${latestVersion}（当前 v${currentVersion}）`
          : currentVersion ? `已是最新 (v${currentVersion})` : hostVerRes.cliMissing ? `最新版本 v${latestVersion}（当前主机未安装 CLI）` : `最新版本 v${latestVersion}`,
      };
    });

    orca.panels.handle<RemoteHostAddRequest, { ok: boolean; hostId?: string; error?: string }>("hosts.addSsh", async (req) => {
      const target = (req?.target ?? "").trim();
      if (!isValidSshTarget(target)) return { ok: false, error: "SSH 地址格式无效。" };
      const current = await loadCustomSshHosts(orca);
      if (current.failed) return { ok: false, error: "读取自定义主机配置失败。" };
      await orca.storage.set(CUSTOM_HOSTS_KEY, Array.from(new Set([...current.targets, target])));
      clearOrcaCliHostsCache();
      const hostId = `${DIRECT_SSH_PREFIX}${target}`;
      const snap = await fetchSnapshot(orca, hostId, undefined, { force: true, publish: true });
      return { ok: snap.protocolCompatible || snap.hosts.some((h) => h.hostId === hostId && !h.stale), hostId };
    });

    orca.panels.handle<RemoteHostRemoveRequest, { ok: boolean }>("hosts.removeSsh", async (req) => {
      const target = (req?.hostId ?? "").replace(DIRECT_SSH_PREFIX, "");
      const removedHostId = `${DIRECT_SSH_PREFIX}${target}`;
      const current = await loadCustomSshHosts(orca);
      if (current.failed) return { ok: false };
      await orca.storage.set(CUSTOM_HOSTS_KEY, current.targets.filter((t) => t !== target));
      const remainingHosts = (await loadCachedHosts(orca)).filter((h) => h.hostId !== removedHostId);
      await orca.storage.set(KNOWN_HOSTS_KEY, remainingHosts);
      await orca.storage.set(`snapshot:${removedHostId}`, null).catch(() => {});
      lastSnapshotByHost.delete(removedHostId);
      latestResultByHost.delete(removedHostId);
      clearHostCaches(removedHostId, orca);
      clearOrcaCliHostsCache();
      await fetchSnapshot(orca, "local", undefined, { force: true, publish: true });
      return { ok: true };
    });

    orca.panels.handle<PresenceSetRequest, { ok: boolean; error?: string }>("presence.set", async (req) => {
      const args = ["presence", "set", req.mode, ...(req.duration ? ["--for", req.duration] : [])];
      const res = await callHostCli(orca, req.hostId, args, req.requestId, { timeoutMs: ACTION_TIMEOUT_MS });
      if (res.ok) {
        void refreshAfterAction(orca, req.hostId, req.repoPath);
      } else if (/timeout/i.test(res.error ?? "")) {
        void fetchSnapshot(orca, req.hostId, req.repoPath, { force: true, publish: true, selectHost: false }).catch(() => {});
      }
      return { ok: res.ok, ...(res.error ? { error: redactSecrets(res.error) } : {}) };
    });

    orca.panels.handle<JumpRequest, { ok: boolean }>("jump.open", async (req) => {
      if (req.terminalId) {
        try {
          await orca.host.call("terminal.focus", { terminalId: req.terminalId });
          return { ok: true };
        } catch {
          // Terminal may have closed since the snapshot; fall back to opening the workspace.
        }
      }
      if (req.workspaceId) {
        try {
          await orca.host.call("workspace.open", { workspaceId: req.workspaceId });
          return { ok: true };
        } catch {
          return { ok: false };
        }
      }
      return { ok: false };
    });

    orca.panels.handle<EscalationDismissRequest, { ok: boolean; error?: string }>("escalation.dismiss", async (req) => {
      if (!req?.runId) return { ok: false, error: "缺少 runId" };
      const t0 = Date.now();
      const args = [
        "dismiss",
        req.runId,
        ...(req.repo ? ["--repo", req.repo] : []),
        ...(req.reason ? ["--reason", req.reason] : []),
      ];
      const res = await callHostCli(orca, req.hostId, args, undefined, { timeoutMs: ACTION_TIMEOUT_MS });
      if (!res.ok) {
        const isUnknownCmd = res.output?.error?.code === "UNKNOWN_COMMAND";
        const err = isUnknownCmd
          ? "远程主机 CLI 版本较旧，不支持标记处理，请先在底部升级 CLI"
          : (res.output?.error?.message ?? res.error ?? "标记已处理失败");
        logDiag(orca, { level: "error", event: "escalation.dismiss", hostId: req.hostId, durationMs: Date.now() - t0, detail: `${req.runId}: ${err}` });
        return { ok: false, error: err };
      }
      logDiag(orca, { level: "info", event: "escalation.dismiss", hostId: req.hostId, durationMs: Date.now() - t0, detail: `ok ${req.runId}` });
      void refreshAfterAction(orca, req.hostId, req.repoPath);
      return { ok: true };
    });

    orca.panels.handle<VerdictGetRequest, VerdictGetResponse>("verdict.get", async (req) => {
      if (!req?.runId) return { ok: false, error: "缺少 runId" };
      const t0 = Date.now(), res = await callHostCli(orca, req.hostId, ["show", req.runId], undefined, { timeoutMs: ACTION_TIMEOUT_MS });
      if (!res.ok || !res.output?.data) {
        const err = res.output?.error?.message ?? res.error ?? "读取裁决报告失败";
        logDiag(orca, { level: "error", event: "verdict.get", hostId: req.hostId, durationMs: Date.now() - t0, detail: `${req.runId}: ${err}` });
        return { ok: false, error: err };
      }
      logDiag(orca, { level: "info", event: "verdict.get", hostId: req.hostId, durationMs: Date.now() - t0, detail: `ok ${req.runId}` });
      return { ok: true, detail: parseVerdictDetail(req.runId, res.output.data) };
    });

    orca.panels.handle<VerdictOpenRequest, { ok: boolean; path?: string; error?: string }>("verdict.open", async (req) => {
      if (!req?.runId) return { ok: false, error: "缺少 runId" };
      const t0 = Date.now(), logOpen = (level: "info" | "warn" | "error", detail: string) => logDiag(orca, { level, event: "verdict.open", hostId: req.hostId, durationMs: Date.now() - t0, detail });
      const [discovered, metaRes] = await Promise.all([discoverOrcaHosts(orca), callHostCli(orca, req.hostId, ["show", req.runId], undefined, { timeoutMs: ACTION_TIMEOUT_MS })]);
      if (!metaRes.ok || !metaRes.output?.data) { const err = metaRes.output?.error?.message ?? metaRes.error ?? "读取裁决失败"; logOpen("error", `${req.runId}: ${err}`); return { ok: false, error: err }; }
      const rawRun = metaRes.output.data["run"] as Record<string, unknown> | null | undefined;
      const runRepo = typeof rawRun?.["repo"] === "string" && rawRun["repo"].trim() ? rawRun["repo"].trim() : null;
      if (!runRepo) { logOpen("warn", `${req.runId}: missing run.repo`); return { ok: false, error: "无法确认裁决所属仓库，请在面板内查看" }; }
      const hasRuntimeWs = req.hostId.startsWith(PAIRED_ENV_PREFIX) && discovered.workspaces.some((w) => w.effectiveHostId?.startsWith("runtime:"));
      let workspacesForOpen = discovered.workspaces;
      if (hasRuntimeWs) {
        const [cliHostsRes, pairedEnvs] = await Promise.all([getCliHosts(false), getPairedEnvironments(false)]);
        workspacesForOpen = discovered.workspaces.map((w) => ({
          ...w,
          effectiveHostId: w.effectiveHostId?.startsWith("runtime:")
            ? canonicalizeDiscoveredHostId(w.effectiveHostId, pairedEnvs, cliHostsRes.hosts)
            : w.effectiveHostId,
        }));
      }
      const hostWs = workspacesForOpen.filter((w) => Boolean(w.path) && workspaceMatchesHost(req.hostId, w));
      if (hostWs.length === 0) { logOpen("warn", `${req.runId}: no open workspace`); return { ok: false, error: "当前窗口未打开对应主机的该工作区，无法在编辑器打开" }; }
      const norm = (p: string) => p.replace(/[\\/]+$/, ""), pref = req.repoPath ?? selectedRepoByHost.get(req.hostId) ?? null, seen = new Set<string>();
      const candidates = [...(pref ? hostWs.filter((w) => norm(w.path) === norm(pref)) : []), ...hostWs].filter((w) => { const np = norm(w.path); return seen.has(np) ? false : (seen.add(np), true); });
      const matchedRoots = new Set<string>();
      let hadUnverified = false;
      for (const w of candidates) {
        const cfg = await callHostCli(orca, req.hostId, ["config", "show", "--repo-root", w.path, "--no-models=true"], undefined, { timeoutMs: ACTION_TIMEOUT_MS });
        if (!cfg.ok) { hadUnverified = true; continue; }
        const slug = typeof cfg.output?.data?.["repoSlug"] === "string" ? cfg.output.data["repoSlug"].trim() : "";
        const root = (typeof cfg.output?.data?.["repoRoot"] === "string" ? cfg.output.data["repoRoot"].trim() : "") || w.path;
        if (slug.toLowerCase() === runRepo.toLowerCase() && isPathInside(w.path, root)) matchedRoots.add(norm(root));
        // Worktrees of one repo share its slug: the selected one is a verified, unambiguous choice.
        if (pref && norm(w.path) === norm(pref) && matchedRoots.size === 1) break;
      }
      if (matchedRoots.size > 1 || (matchedRoots.size === 1 && hadUnverified)) { logOpen("warn", `${req.runId}: ambiguous repo ${runRepo}`); return { ok: false, error: `当前打开了多个同名或未核验仓库，无法确认裁决归属（${runRepo}），请在面板内查看` }; }
      const verifiedRoot = matchedRoots.size === 1 ? [...matchedRoots][0]! : null;
      if (!verifiedRoot) { logOpen("warn", `${req.runId}: no workspace for ${runRepo}`); return { ok: false, error: `当前窗口未打开属于仓库 ${runRepo} 的工作区，请在面板内查看` }; }
      const res = await callHostCli(orca, req.hostId, ["show", req.runId, "--open", "--repo-root", verifiedRoot], undefined, { timeoutMs: ACTION_TIMEOUT_MS });
      if (!res.ok || !res.output?.data) { const err = res.output?.error?.message ?? res.error ?? "导出裁决文件失败"; logOpen("error", `${req.runId}: ${err}`); return { ok: false, error: err }; }
      const exportedPath = res.output.data["exportedPath"];
      if (typeof exportedPath !== "string" || !exportedPath || !isPathInside(verifiedRoot, exportedPath)) { logOpen("warn", `${req.runId}: invalid exportedPath`); return { ok: false, error: "CLI 返回的导出文件路径无效" }; }
      const match = findWorkspaceForHostPath(req.hostId, exportedPath, hostWs, verifiedRoot);
      if (!match) { logOpen("warn", `${req.runId}: no workspace for ${exportedPath}`); return { ok: false, path: exportedPath, error: "当前窗口未打开对应主机的该工作区，无法在编辑器打开" }; }
      try { await orca.host.call("editor.open", { workspaceId: match.id, path: exportedPath }); logOpen("info", `opened ${req.runId} in ${match.id}`); return { ok: true, path: exportedPath }; }
      catch (err) { const msg = err instanceof Error ? err.message : "编辑器打开失败"; logOpen("error", `${req.runId}: ${msg}`); return { ok: false, path: exportedPath, error: msg }; }
    });

    orca.panels.handle<DiagnosticsListRequest, DiagnosticsListResponse>("diagnostics.list", async (req) => {
      await ensureDiagHydrated(orca);
      const targetHost = req?.hostId ?? activeHostId;
      const snap = lastSnapshotByHost.get(targetHost) ?? null;
      const entries = diagBuffer.list().filter((e) => !e.hostId || e.hostId === targetHost);
      const reportText = formatDiagnosticReport({
        generatedAt: new Date().toISOString(), pluginVersion: PLUGIN_VERSION, platform: process.platform, nodeVersion: process.version,
        activeHostId: targetHost, cliVersion: snap?.cliVersion ?? null, protocolCompatible: snap ? snap.protocolCompatible : null,
        hostsSummary: (snap?.hosts ?? []).map((h) => `${h.label}(${h.stale ? "stale" : "ok"})`).join(", "),
        discoverySummary: snap?.discoverySummary ?? null, connection: describeHostConnection(targetHost), entries,
      });
      return { entries, reportText };
    });

    orca.panels.handle<DiagnosticsRecordRequest, { ok: boolean }>("diagnostics.record", async (req) => {
      await ensureDiagHydrated(orca);
      if (!req?.event || !req?.detail) return { ok: false };
      logDiag(orca, { level: req.level ?? "error", source: "panel", event: req.event, ...(req.hostId ? { hostId: req.hostId } : {}), ...(req.durationMs !== undefined ? { durationMs: req.durationMs } : {}), detail: req.detail });
      return { ok: true };
    });

    orca.panels.handle<DiagnosticsCopyRequest, { ok: boolean }>("diagnostics.copy", async (req) => {
      const text = typeof req?.text === "string" ? req.text : "";
      if (!text || text.length > DIAG_COPY_MAX_CHARS) return { ok: false };
      return { ok: await copyToSystemClipboard(redactSecrets(text)) };
    });

    orca.panels.handle<DiagnosticsListRequest, { ok: boolean }>("diagnostics.clear", async (req) => {
      await ensureDiagHydrated(orca);
      if (req?.hostId) diagBuffer.clearHost(req.hostId); else diagBuffer.clear();
      diagHydrated = true;
      void orca.storage.set(DIAG_LOGS_KEY, diagBuffer.list()).catch(() => {});
      return { ok: true };
    });

    // Agent status events fire constantly while agents work; one refresh per gap is enough.
    let lastEventRefreshMs = 0;
    const refreshActive = async () => {
      if (Date.now() - lastEventRefreshMs < EVENT_REFRESH_MIN_GAP_MS) return;
      lastEventRefreshMs = Date.now();
      await fetchSnapshot(orca, activeHostId, selectedRepoByHost.get(activeHostId), { publish: true, selectHost: false });
    };
    const onWorkspaceChanged = async (payload: unknown) => {
      if (!payload || typeof payload !== "object" || !("context" in payload)) {
        await refreshActive();
        return;
      }
      const ctx = (payload as OrcaWorkspaceChangedEvent).context ?? null;
      const seq = ++workspaceChangeSeq;
      if (!ctx) {
        focusMutationSeq += 1;
        focusedHostId = null;
        const hadFocus = lastObservedFocusKey !== null || lastPostedFocusKey !== null;
        lastObservedFocusKey = null;
        lastPostedFocusKey = null;
        lastPostedHostId = null;
        if (hadFocus) {
          orca.panels.post("workspace.host.changed", { hostId: null, workspaceId: null } satisfies WorkspaceHostChangedEvent);
        }
        return;
      }
      const focusKey = workspaceContextKey(ctx);
      const sameResolvedWorkspace = Boolean(focusKey && focusKey === lastObservedFocusKey && focusKey === lastPostedFocusKey);
      if (!sameResolvedWorkspace) {
        focusMutationSeq += 1;
        lastObservedFocusKey = focusKey;
      }
      const resolved = await resolveFocusedWorkspaceHost(orca, ctx);
      if (seq !== workspaceChangeSeq) return;
      if (sameResolvedWorkspace) {
        if (resolved.hostId && resolved.hostId !== lastPostedHostId) {
          const prevPostedHost = lastPostedHostId;
          lastPostedHostId = resolved.hostId;
          focusedHostId = resolved.hostId;
          if (activeHostId === prevPostedHost) activeHostId = resolved.hostId;
          const event: WorkspaceHostChangedEvent = {
            hostId: resolved.hostId,
            workspaceId: resolved.workspaceId ?? focusKey,
            ...(resolved.hostLabel ? { hostLabel: resolved.hostLabel } : {}),
          };
          orca.panels.post("workspace.host.changed", event);
          await fetchSnapshot(orca, activeHostId, null, { publish: true });
          return;
        }
        await refreshActive();
        return;
      }
      if (resolved.hostId) {
        if (focusKey) lastPostedFocusKey = focusKey;
        lastPostedHostId = resolved.hostId;
        focusedHostId = resolved.hostId;
        const prevHost = activeHostId;
        activeHostId = resolved.hostId;
        const event: WorkspaceHostChangedEvent = {
          hostId: resolved.hostId,
          workspaceId: resolved.workspaceId ?? focusKey,
          ...(resolved.hostLabel ? { hostLabel: resolved.hostLabel } : {}),
        };
        orca.panels.post("workspace.host.changed", event);
        if (resolved.hostId !== prevHost) {
          await fetchSnapshot(orca, resolved.hostId, null, { publish: true });
          return;
        }
      } else {
        lastPostedFocusKey = null;
        lastPostedHostId = null;
        focusedHostId = null;
        orca.panels.post("workspace.host.changed", {
          hostId: null,
          workspaceId: resolved.workspaceId ?? focusKey,
        } satisfies WorkspaceHostChangedEvent);
      }
      await refreshActive();
    };
    orca.events?.on("agent.status.changed", refreshActive);
    orca.events?.on("workspace.changed", onWorkspaceChanged);

    void hydrationReady
      .then(async () => {
        if (hostSelectionSeq > 0 || focusedHostId !== null) return;
        const savedHost = await orca.storage.get(ACTIVE_HOST_KEY).catch(() => null);
        if (typeof savedHost !== "string" || !savedHost) return;
        if (hostSelectionSeq > 0 || focusedHostId !== null) return;
        await fetchSnapshot(orca, savedHost, null, { publish: false, background: true, selectHost: false });
      })
      .catch((err: unknown) => {
        logDiag(orca, { level: "warn", event: "worker.warmup", detail: err instanceof Error ? err.message : String(err) });
      });
  };
}

export default createPluginWorker();
