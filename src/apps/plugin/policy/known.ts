import { normRepoPathKey } from "../../../kernel/path-key.js";
import { toHostKey } from "../host-key.js";
import type { RepoOptionView } from "../hosts/types.js";
import { confirmedAt, type SnapshotBoard } from "../snapshots/board.js";
import type { PolicySummaryView } from "../views/policy.js";
import type { V1PanelSnapshot } from "../views/snapshot.js";
import { pathsOfRepo, type PolicyCache } from "../worker/policy-cache.js";
import type { SnapshotCache } from "../worker/snapshot-cache.js";
import { policyHasRepoOverride, repoPolicyPathOf } from "./summary.js";
import type { PolicyTests } from "./tests.js";

export interface Parts { readonly policies: PolicyCache; readonly snapshots: SnapshotCache; readonly board: SnapshotBoard; readonly tests: PolicyTests; readonly now: () => number }
export interface RepoChange {
  readonly repoRoot: string; readonly policy: PolicySummaryView; /** The global policy changed too. */ readonly isPromoted: boolean;
  /** The policy file that was written. */ readonly file: string | null; /** False when the repository had no file before. */ readonly hadFile: boolean;
}

const fileOf = (repoRoot: string): string => normRepoPathKey(`${repoRoot.replace(/[\\/]+$/, "")}/.owlgate/policy.yaml`);
const isSame = (a: string, b: string): boolean => normRepoPathKey(a) === normRepoPathKey(b);

/** Brings all that is remembered about policies in line with a change, so that no view shows the old one again. */
export class KnownPolicies {
  constructor(private readonly parts: Parts) {}

  /** The paths under which the same repository can be shown. */
  familyOf(hostId: string, repoRoot: string, repos: readonly RepoOptionView[] = []): readonly string[] { return pathsOfRepo(repoRoot, [...repos, ...this.parts.snapshots.knownRepos(hostId)]); }
  policyOf(base: V1PanelSnapshot, repoRoot: string): PolicySummaryView | undefined {
    const { snapshots, policies } = this.parts, { hostId } = base;
    return base.repoRoot === repoRoot ? base.policy : snapshots.goodRepo(hostId, repoRoot)?.snap.policy ?? policies.get(hostId, repoRoot)?.policy;
  }

  /** The other paths of a repository. */
  forgetFamily(hostId: string, repoRoot: string): void {
    const { snapshots, policies, tests } = this.parts, family = this.familyOf(hostId, repoRoot);
    tests.forget(toHostKey(hostId), family);
    for (const path of family) {
      if (path === repoRoot) continue;
      snapshots.dropRepo(hostId, path);
      policies.drop(hostId, path);
    }
  }
  /** Every repository of a host, because the layer below them changed. */
  forgetRepos(hostId: string, except: string | null = null): void {
    const { snapshots, policies, tests } = this.parts;
    tests.forget(toHostKey(hostId));
    snapshots.dropRepos(hostId, except);
    policies.dropRepos(hostId, except);
    policies.save();
  }

  /** `policy` is the one that counts in the repository that is shown. */
  changeGlobal(base: V1PanelSnapshot, policy: PolicySummaryView, globalPolicy: PolicySummaryView): V1PanelSnapshot {
    const { policies, board } = this.parts, { hostId, repoRoot } = base, snap = board.commit({ ...base, policy, globalPolicy, ...confirmedAt(this.parts.now()) });
    this.forgetRepos(hostId, repoRoot);
    policies.put(hostId, null, globalPolicy);
    if (repoRoot) policies.put(hostId, repoRoot, policy);
    policies.save();
    return snap;
  }

  /** The panel can show another path of the same repository, or another repository. */
  changeRepo(base: V1PanelSnapshot, change: RepoChange): V1PanelSnapshot {
    const { policies, snapshots, board } = this.parts, { repoRoot, policy, isPromoted } = change, { hostId, repoRoot: shown } = base;
    const file = normRepoPathKey(change.file ?? repoPolicyPathOf(policy) ?? "") || fileOf(repoRoot), owner = base.repos.find(({ path }) => fileOf(path) === file), isRelated = shown !== null && !isSame(shown, repoRoot) && this.familyOf(hostId, repoRoot, base.repos).some((path) => isSame(path, shown));
    const isShared = isRelated && usesFile(base, shown, file, change.hadFile ? undefined : owner), isOther = shown !== repoRoot && !isShared, sharers = [repoRoot, ...(owner && !isSame(owner.path, repoRoot) ? [owner.path] : []), ...(isShared ? [shown] : [])];
    const { globalPolicy, ...rest } = base, repos = markOverride(base.repos, file, policy);
    for (const path of sharers) policies.noteOverride(hostId, path, policy);
    const snap = board.commit({ ...rest, repos, ...(isOther && !isPromoted ? {} : { policy }), ...(isPromoted ? (isOther ? { repoRoot } : {}) : globalPolicy && { globalPolicy }), ...confirmedAt(this.parts.now()) });
    this.forgetFamily(hostId, repoRoot);
    if (isPromoted) {
      policies.drop(hostId, null);
      this.forgetRepos(hostId, repoRoot);
    }
    for (const path of sharers) policies.put(hostId, path, policy);
    // The shown path has a file of its own, so what is known about it still holds.
    if (isRelated && !isShared && !isPromoted) policies.put(hostId, shown, base.policy);
    policies.save();
    if (snap.repoRoot !== repoRoot) snapshots.putRepo(hostId, repoRoot, { ...snap, repoRoot, policy });
    return snap;
  }
}

function markOverride(repos: readonly RepoOptionView[], file: string, policy: PolicySummaryView): readonly RepoOptionView[] {
  const hasOverride = policyHasRepoOverride(policy);
  return hasOverride === undefined ? repos : repos.map((repo) => (fileOf(repo.path) === file ? { ...repo, hasOverride } : repo));
}
/** Whether the shown path gets its policy from this file: it is its own, or that of the repository to which it belongs. */
function usesFile({ policy }: V1PanelSnapshot, shown: string, file: string, newOwner: RepoOptionView | undefined): boolean {
  const layer = normRepoPathKey(repoPolicyPathOf(policy) ?? "");
  if (file === fileOf(shown) || layer === file) return true;
  return !layer && newOwner !== undefined && newOwner.hasOverride !== true && !isSame(newOwner.path, shown) && Boolean(newOwner.aliasPaths?.some((alias) => isSame(alias, shown)));
}
