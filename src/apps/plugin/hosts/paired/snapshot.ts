import { PANEL_STATUS_ARGS } from "../../../../kernel/panel-status.js";
import { compareSemver, normalizeVersion } from "../../../../kernel/utils.js";
import { DEFAULT_WORKTREE_BADGE_CONFIG } from "../../../../kernel/worktree-badge.js";
import { m } from "../../i18n/index.js";
import { PLUGIN_VERSION } from "../../plugin-version.js";
import { emptyPolicySummary } from "../../policy/summary.js";
import type { HostOptionView, V1PanelSnapshot } from "../../views/snapshot.js";
import type { ProjectList } from "../paired-host.js";
import type { RemoteCliResult } from "../types.js";
import type { PairedAccess } from "./access.js";
import { type Data, oneOf, text } from "./fields.js";
import { readGlobalPolicyReply, readPolicyReply } from "./policy.js";
import { type ActivePolicyCache, settleProjects } from "./projects.js";
import { readStatusReply, type StatusReading } from "./status.js";

/** Everything that the panel shows about another host, from one `owlgate status` there. */
export interface PairedSnapshotRequest extends ActivePolicyCache {
  readonly hostId: string; readonly hosts: readonly HostOptionView[];
  /** The repository that the panel shows, and the one in which the owner works now. */
  readonly repoRoot?: string | null | undefined; readonly activeWorkspaceRepo?: string | null | undefined;
  /** Gets the row of the shown worktree when it is known before the rest. */
  readonly onPreview?: ((preview: V1PanelSnapshot) => void) | undefined;
}
const isOlder = (version: string | null): boolean => version !== null && compareSemver(PLUGIN_VERSION, version) > 0;

export async function readPairedSnapshot(host: PairedAccess, request: PairedSnapshotRequest): Promise<V1PanelSnapshot> {
  const { activeWorkspaceRepo, onPreview } = request, selected = request.repoRoot ?? activeWorkspaceRepo, isEarly = Boolean(selected) && host.canReadEarly();
  const listing = host.listProjects(), ask = (repo: string | null) => host.run([...PANEL_STATUS_ARGS, ...(repo ? ["--repo-root", repo] : [])]);
  const asking = isEarly ? ask(selected!) : listing.then(({ repos }) => ask(selected ?? repos[0]?.path ?? null));
  if (onPreview && isEarly) offerPreview(request.hostId, selected!, listing, asking, onPreview);
  const [list, reply] = await Promise.all([listing, asking]), target = selected ?? list.repos[0]?.path ?? null, data = reply.output?.data;
  return reply.ok && data ? describeHost(host, request, { list, target, data, reply }) : describeFailure(host, request, list, target, reply);
}

/** A forwarded status can come seconds before the project list. Then the panel shows the row of the worktree right away. */
function offerPreview(hostId: string, repoRoot: string, listing: Promise<unknown>, asking: Promise<RemoteCliResult>, onPreview: (preview: V1PanelSnapshot) => void): void {
  let isListed = false;
  void listing.then(() => { isListed = true; });
  void asking.then(({ ok, forwarded, output }) => {
    const data = output?.data;
    if (isListed || !forwarded || !ok || data?.["repoRoot"] !== repoRoot || data["cliVersion"] !== PLUGIN_VERSION || !Array.isArray(data["pipelines"])) return;
    const pipeline = readStatusReply(data).status?.pipelines.find((row) => row.worktreePath === repoRoot);
    if (pipeline) onPreview({
      hostId, repoRoot, hosts: [], repos: [], pipelines: [pipeline], pluginVersion: PLUGIN_VERSION, cliVersion: PLUGIN_VERSION, cliMissing: false, cliUpdateAvailable: false,
      presence: "online", paused: false, policy: emptyPolicySummary("default", ""), policyPlaceholder: true, dataStale: true, overlay: true, refreshedAt: new Date().toISOString(),
    });
  }).catch(() => {});
}

const describeBase = (host: PairedAccess, { hostId, hosts }: PairedSnapshotRequest, state: Pick<HostOptionView, "reachable" | "stale" | "errorMessage">) => ({
  hostId, hosts: hosts.map((entry) => (entry.hostId === hostId ? { ...entry, ...state } : entry)), pluginVersion: PLUGIN_VERSION, localCliPath: null,
  connection: m.common_paired_env({ envName: host.name }, host.locale), refreshedAt: new Date().toISOString(),
});
const withHidden = (paths: readonly string[]) => (paths.length > 0 ? { hiddenRepoPaths: paths } : {});

function describeFailure(host: PairedAccess, request: PairedSnapshotRequest, { repos, hiddenPaths }: ProjectList, repoRoot: string | null, reply: RemoteCliResult): V1PanelSnapshot {
  const cliMissing = Boolean(reply.cliMissing), cliVersion = normalizeVersion(text(reply.output?.data?.["cliVersion"])), cliUpdateAvailable = isOlder(cliVersion), isReached = cliMissing || cliVersion !== null;
  const hostError = cliUpdateAvailable ? `Remote host ${host.name} CLI is outdated (v${cliVersion}); upgrade to v${PLUGIN_VERSION}.` : reply.error ?? m.worker_host_unreachable({ envName: host.name }, host.locale);
  return {
    ...describeBase(host, request, { reachable: isReached, stale: !isReached, errorMessage: hostError }), repos, ...withHidden(hiddenPaths), repoRoot, cliVersion, cliMissing, cliUpdateAvailable, hostError,
    presence: "online", paused: false, pipelines: [], policy: emptyPolicySummary("default", "policy/default.yaml"), dataStale: !cliMissing, lastSuccessAt: null,
  };
}

interface Answer { readonly list: ProjectList; readonly target: string | null; readonly data: Data; readonly reply: RemoteCliResult }
async function describeHost(host: PairedAccess, request: PairedSnapshotRequest, { list, target, data, reply }: Answer): Promise<V1PanelSnapshot> {
  const reading = readStatusReply(data), { pipelines = [], projectReports, worktreeDiff, delegation, worktreeBadge = DEFAULT_WORKTREE_BADGE_CONFIG, rubricsCatalog, rubricsWarnings } = reading.status ?? {};
  const policy = readPolicyReply(data["policy"]), globalPolicy = readGlobalPolicyReply(data["globalPolicy"]), cliVersion = normalizeVersion(text(data["cliVersion"])), { hostError, cliUpdateAvailable } = judgeVersion(host.name, cliVersion, reading);
  const repoRoot = target ?? text(data["repoRoot"]) ?? pipelines[0]?.worktreePath ?? null, base = describeBase(host, request, { reachable: true, stale: false, errorMessage: hostError });
  const { repos, hiddenPaths } = await settleProjects(host, { ...request, list, data, policy, target, shown: repoRoot, active: request.activeWorkspaceRepo ?? null });
  const isComplete = !hostError && Array.isArray(data["pipelines"]) && data["pipelines"].length === pipelines.length, { statusSessionMs } = reply;
  return {
    ...base, repos, ...withHidden(hiddenPaths), repoRoot, cliVersion, supportsTimedGrant: reading.supportsTimedGrant === true, cliMissing: false, cliUpdateAvailable, hostError, pipelines, worktreeBadge, paused: data["paused"] === true,
    presence: delegation?.presence ?? oneOf(data["presence"], ["resting"]) ?? "online", ...(delegation ? { delegation } : {}), policy: policy ?? emptyPolicySummary("default", "policy/default.yaml"), ...(globalPolicy ? { globalPolicy } : {}),
    ...(isComplete ? { timelineSyncedAt: base.refreshedAt } : {}), ...(statusSessionMs !== undefined && !hostError ? { statusSessionMs } : {}), ...(projectReports?.length ? { projectReports } : {}), ...(worktreeDiff ? { worktreeDiff } : {}),
    ...(rubricsCatalog ? { rubricsCatalog } : {}), ...(rubricsWarnings?.length ? { rubricsWarnings } : {}), dataStale: false, lastSuccessAt: base.refreshedAt,
  };
}

/** What the owner has to update when the two sides do not understand each other: the older one. */
function judgeVersion(name: string, version: string | null, { problem, pluginOutdated }: StatusReading): { readonly hostError: string | null; readonly cliUpdateAvailable: boolean } {
  const isPluginBehind = pluginOutdated === true || (version !== null && compareSemver(version, PLUGIN_VERSION) > 0), trouble = problem ?? (version ? null : "lacks cliVersion data");
  const remedy = isPluginBehind ? "update the OwlGate plugin" : `upgrade remote owlgate CLI to v${PLUGIN_VERSION}`;
  return { hostError: trouble ? `Remote host ${name}${version ? ` (v${version})` : ""} ${trouble}; ${remedy}.` : null, cliUpdateAvailable: (trouble !== null && !isPluginBehind) || isOlder(version) };
}
