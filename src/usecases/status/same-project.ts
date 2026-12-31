import { canonicalProjectPathKey } from "../../adapters/fs/project-path.js";

/** Which cases belong to one project. A case is stored under the name of its remote, or as `local/<folder>` when it had none at the time. */
export interface ReportProjectScope {
  readonly repo: string;
  /** The legacy two-part label used by status can be shared by different origins. */
  readonly verifiedOrigin: boolean;
  readonly origin: string | null;
  readonly repoRoot: string; readonly primaryRoot: string; readonly registeredWorktreeKeys?: ReadonlySet<string>;
}
export interface ProjectLookup {
  readonly resolveEffectivePrimary?: (worktreePath: string) => string | null; readonly pathExists?: (worktreePath: string) => boolean;
  /** A live checkout can contradict a registration that Git has not pruned yet. */
  readonly isLiveSibling?: (worktreePath: string) => boolean;
  /** Called for a case that has the project's name, but whose worktree is gone and cannot prove that it belonged here. */
  readonly onUnprovenRemovedWorktree?: (worktreePath: string) => void;
}
interface Target { readonly repo: string; readonly worktreePath: string }

export const isVerifiedRepoSlug = (repo: string | null | undefined): boolean => Boolean(repo && /^[^/\\:\s]+\/[^/\\:\s]+$/.test(repo) && !/^local\//i.test(repo));

export function matchesReportProjectScope(target: Target, scope: ReportProjectScope, lookup: ProjectLookup = {}): boolean {
  const repo = target.repo.toLowerCase(), own = scope.repo.toLowerCase(), isUnnamed = repo === "" || repo.startsWith("local/");
  if (scope.verifiedOrigin && !isUnnamed) return repo === own;
  const localName = scope.verifiedOrigin ? `local/${own.split("/").pop() ?? ""}` : own;
  if ((repo === own || !isVerifiedRepoSlug(target.repo)) && isInCheckouts(target, scope, lookup)) return true;
  if (repo === localName && lookup.pathExists && !lookup.pathExists(target.worktreePath)) lookup.onUnprovenRemovedWorktree?.(target.worktreePath);
  return false;
}

function isInCheckouts({ worktreePath }: Target, scope: ReportProjectScope, { resolveEffectivePrimary, pathExists, isLiveSibling }: ProjectLookup): boolean {
  const primary = canonicalProjectPathKey(scope.primaryRoot), worktree = canonicalProjectPathKey(worktreePath);
  if (!primary || !worktree) return false;
  if (worktree === canonicalProjectPathKey(scope.repoRoot)) return true;
  if (isLiveSibling && pathExists?.(worktreePath)) return isLiveSibling(worktreePath);
  if (worktree === primary || scope.registeredWorktreeKeys?.has(worktree)) return true;
  return canonicalProjectPathKey(resolveEffectivePrimary?.(worktreePath)) === primary;
}
