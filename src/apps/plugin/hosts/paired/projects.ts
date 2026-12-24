import { normRepoPathKey } from "../../../../kernel/path-key.js";
import { policyHasRepoOverride, repoPolicyPathOf } from "../../policy/summary.js";
import type { PolicySummaryView } from "../../views/policy.js";
import { HiddenPaths } from "../hidden-paths.js";
import { type ProjectList, pairedHost } from "../paired-host.js";
import { reconcileActiveRepoIntoProjects, samePath } from "../projects.js";
import type { RepoOptionView } from "../types.js";
import type { PairedAccess } from "./access.js";
import { type Data, text } from "./fields.js";
import { showPolicy } from "./policy.js";

/** The project list of another host, corrected by what the status says: which folders are no repository, and which one is active. */
export interface ActivePolicyCache {
  readonly cachedActiveWorkspacePolicy?: PolicySummaryView | null | undefined;
  readonly onActiveWorkspacePolicy?: ((repoRoot: string, policy: PolicySummaryView) => void) | undefined;
}
interface Known extends ActivePolicyCache {
  readonly list: ProjectList; readonly data: Data; readonly policy: PolicySummaryView | null;
  /** The repository that was asked for, the one that the panel will show, and the one in which the owner works now. */
  readonly target: string | null; readonly shown: string | null; readonly active: string | null;
}
const ROOT_CHECK_MS = 5 * 60_000;

function isBelow(child: string, parent: string): boolean {
  const [inner, outer] = [normRepoPathKey(child), normRepoPathKey(parent)];
  return outer !== "" && (inner.startsWith(`${outer}/`) || inner.startsWith(`${outer}\\`));
}

export async function settleProjects(host: PairedAccess, known: Known): Promise<{ readonly repos: readonly RepoOptionView[]; readonly hiddenPaths: readonly string[] }> {
  const { list, data, policy, target, shown } = known, hidden = new HiddenPaths(list.hiddenPaths), root = text(data["repoRoot"]), layer = { path: repoPolicyPathOf(policy), hasOverride: policyHasRepoOverride(policy) };
  const isNoRoot = Boolean(shown) && (data["repoRoot"] === null || (root !== null && isBelow(shown!, root)));
  if (shown && (isNoRoot || hidden.holdPolicy(layer.path))) hidden.add(shown);
  if (list.fromWorkspaceFallback) await hideFoldersInRepos(host, list.repos, hidden, target, "repoRoot" in data ? !isNoRoot : null);
  const active = known.active ?? shown, isShownActive = !active || Boolean(shown && samePath(active, shown)), activeLayer = isShownActive ? layer : await readActiveLayer(host, known, active, hidden);
  const repos = reconcileActiveRepoIntoProjects(list.repos, active, {
    activePolicyRepoPath: activeLayer.path, activeRepoOverride: activeLayer.hasOverride, hiddenPaths: hidden.keys, ambiguousNames: new Set(list.ambiguousNames.map((name) => name.toLowerCase())),
  });
  const { hasOverride } = layer, isOwnLayer = !isShownActive && shown && hasOverride !== undefined;
  return { hiddenPaths: hidden.paths, repos: isOwnLayer ? repos.map((repo) => (samePath(repo.path, shown) && repo.hasOverride === undefined ? { ...repo, hasOverride } : repo)) : repos };
}

/**
 * An older Orca lists every open folder as a project. The CLI says which ones are inside of a repository. `isTargetRoot` is what the
 * status has said about the target, or null.
 */
async function hideFoldersInRepos(host: PairedAccess, repos: readonly RepoOptionView[], hidden: HiddenPaths, target: string | null, isTargetRoot: boolean | null): Promise<void> {
  const { rootChecks } = pairedHost(host.name), atMs = Date.now(), unknown: string[] = [];
  const note = (path: string, isRoot: boolean) => {
    if (!isRoot) hidden.add(path);
    rootChecks.set(normRepoPathKey(path), { isRoot, atMs });
  };
  for (const { path } of repos) {
    const before = rootChecks.get(normRepoPathKey(path));
    if (hidden.has(path)) continue;
    if (target && samePath(path, target)) { if (isTargetRoot !== null) note(path, isTargetRoot); } else if (!before || atMs - before.atMs >= ROOT_CHECK_MS) unknown.push(path);
    else if (!before.isRoot) hidden.add(path);
  }
  const replies = await host.checkRoots(unknown);
  for (const path of unknown) {
    const early = replies?.get(path), reply = early?.output ? early : await host.run(["config", "path", "--scope", "repo", "--repo-root", path]).catch(() => null);
    if (!reply?.output) continue;
    const isOk = reply.ok && reply.output.ok !== false, root = isOk ? text(reply.output.data?.["repoRoot"]) : null;
    note(path, isOk && !(root && isBelow(path, root)));
  }
}

/** The policy layer of the active worktree when the panel shows another repository. It is read only for a worktree that is not in the list yet. */
async function readActiveLayer(host: PairedAccess, { list, cachedActiveWorkspacePolicy: cached, onActiveWorkspacePolicy }: Known, active: string, hidden: HiddenPaths): Promise<{ readonly path: string | null; readonly hasOverride: boolean | undefined }> {
  const unknown = { path: null, hasOverride: undefined };
  if (hidden.has(active) || list.repos.some((repo) => samePath(repo.path, active))) return unknown;
  let policy = cached && cached.source !== "error" ? cached : null;
  if (!policy) {
    const read = await showPolicy(host, "repo", active).catch(() => null);
    if (!read?.ok || read.policy.source === "error") return unknown;
    policy = read.policy;
    onActiveWorkspacePolicy?.(active, policy);
  }
  const path = repoPolicyPathOf(policy);
  if (hidden.holdPolicy(path)) hidden.add(active);
  return { path, hasOverride: policyHasRepoOverride(policy) };
}
