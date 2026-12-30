import { existsSync } from "node:fs";
import { join } from "node:path";
import { resolveLocalCliPath } from "../../../../adapters/fs/cli-shim.js";
import type { PolicyLoadResult } from "../../../../adapters/fs/policy.js";
import { readWorktreeChange } from "../../../../adapters/git/changes-async.js";
import { resolveEffectivePrimaryRoot, resolvePrimaryRepoRoot } from "../../../../adapters/git/index.js";
import { defaultV1DbPath, SqliteV1Store } from "../../../../adapters/sqlite/store.js";
import { compact } from "../../../../kernel/compact.js";
import type { WorktreeDiffSummaryView } from "../../../../kernel/pipeline/types.js";
import { delegationScope } from "../../../../usecases/delegation/scope.js";
import { syncAndResolveDelegationSync } from "../../../../usecases/delegation/state.js";
import { buildStatusSnapshot, oncePerFolder } from "../../../../usecases/status/snapshot.js";
import { sumChanges } from "../../../../usecases/status/worktree-diff.js";
import type { HostRpcTarget } from "../../host-rpc.js";
import { DEFAULT_LOCALE, m, type SupportedLocale } from "../../i18n/index.js";
import { PLUGIN_VERSION } from "../../plugin-version.js";
import { loadCachedGlobalScopedPolicy, loadPolicyFor, summarizeLoadedPolicy } from "../../policy/scoped.js";
import type { HostOptionView, V1PanelSnapshot } from "../../views/snapshot.js";
import type { RepoOptionView } from "../types.js";
import { describeCase, needsWorkspaces } from "./cases.js";
import { listSessions } from "./sessions.js";
import { chooseProjects, slugOf } from "./projects.js";
import { listLocalProjects, NO_PROJECTS } from "./workspaces.js";

/** Everything that the panel shows about this machine. */
export interface LocalSnapshotRequest {
  /** The repository that the panel shows, and the one in which the owner works now. */
  readonly repoRoot?: string | null; readonly activeWorkspaceRepo?: string | null;
  readonly hosts?: readonly HostOptionView[]; /** Known projects. Without them Orca is asked. */ readonly repos?: readonly RepoOptionView[];
  readonly v1DbPath?: string; readonly homeDir?: string; readonly nowMs?: number; readonly locale?: SupportedLocale; readonly bypassScriptCache?: boolean;
}

export async function readLocalSnapshot(host: HostRpcTarget, request: LocalSnapshotRequest = {}): Promise<V1PanelSnapshot> {
  const { nowMs, locale = DEFAULT_LOCALE } = request, early = request.activeWorkspaceRepo ?? request.repoRoot ?? null;
  const [sessions, listed, earlyDiff] = await Promise.all([listSessions(host), request.repos ? null : listLocalProjects(host), early ? readWorktreeDiff(early) : null]);
  const store = new SqliteV1Store(request.v1DbPath ?? defaultV1DbPath());
  try {
    const history = store.readStatusHistory(), primaryOf = oncePerFolder(resolvePrimaryRepoRoot), projects = listed ?? (needsWorkspaces(history, sessions) ? await listLocalProjects(host) : NO_PROJECTS);
    const { repoRoot, repos, hiddenPaths, active } = chooseProjects(request, projects, history, primaryOf), loaded = loadPolicyFor(repoRoot), pipelineInputs = history.map((entry) => describeCase(entry, { sessions, paths: projects.paths, homeDir: request.homeDir, primaryOf }));
    const delegation = syncAndResolveDelegationSync({ store, policy: loaded.ok ? loaded.policy : null, ...delegationScope(repoRoot, repoRoot ? slugOf(repoRoot, history) : null), ...compact({ nowMs, bypassScriptCache: request.bypassScriptCache || undefined }) });
    // Without a named repository, the one to compare was not known before.
    const worktreeDiff = early ? earlyDiff : await readWorktreeDiff(active ?? repoRoot ?? "");
    const { snapshotVersion: _version, projectReports, ...status } = buildStatusSnapshot(store, {
      pipelineInputs, delegation, liveCheckouts: repos.map(({ path }) => path), resolveEffectivePrimary: resolveEffectivePrimaryRoot, rubrics: { repoRoot, repoMode: repoRoot ? "worktree" : "none" }, nowMs,
    });
    return {
      ...describeHost(request.hosts, locale), ...status, repoRoot, repos, refreshedAt: new Date(nowMs ?? Date.now()).toISOString(), ...describePolicies(loaded, repoRoot, locale),
      ...(hiddenPaths.length > 0 ? { hiddenRepoPaths: hiddenPaths } : {}), ...(projectReports.length > 0 ? { projectReports } : {}), ...(worktreeDiff ? { worktreeDiff } : {}),
    };
  } finally { store.close(); }
}

const describeHost = (hosts: readonly HostOptionView[] | undefined, locale: SupportedLocale) => ({
  hostId: "local", hosts: hosts?.length ? hosts : [{ hostId: "local", label: m.common_local({}, { locale }), kind: "local", reachable: true, stale: false } as const], connection: m.common_local_cli({}, { locale }),
  pluginVersion: PLUGIN_VERSION, cliVersion: PLUGIN_VERSION, cliMissing: false, cliUpdateAvailable: false, localCliPath: resolveLocalCliPath(),
});
/** The owner's own policy is read again only when the repository adds something to it. */
function describePolicies(loaded: PolicyLoadResult, repoRoot: string | null, locale: SupportedLocale): Pick<V1PanelSnapshot, "policy" | "globalPolicy"> {
  const policy = summarizeLoadedPolicy(loaded, locale), hasOwnLayer = !loaded.ok || loaded.source === "repo" || Boolean(loaded.layers.repo);
  return { policy, globalPolicy: repoRoot && hasOwnLayer ? loadCachedGlobalScopedPolicy({ locale }) : policy };
}

/** Limits for a read that happens on every poll. */
const DIFF_LIMITS = { timeoutMs: 5_000, maxUntrackedFiles: 64, maxUntrackedBytes: 1_048_576, requireKnownBase: true };
export async function readWorktreeDiff(worktreePath: string): Promise<WorktreeDiffSummaryView | null> {
  if (!worktreePath || !existsSync(join(worktreePath, ".git"))) return null;
  try {
    const { files, target, baseRef } = await readWorktreeChange(worktreePath, DIFF_LIMITS);
    // Before the first commit a staged addition can be absent from disk but still in the index.
    const clean = baseRef !== null && files.length === 0;
    return target && sumChanges(worktreePath, clean ? "clean" : target === "WORKING" ? "working" : "branch", files);
  } catch { return null; }
}
