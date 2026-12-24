import { canonicalProjectPathKey } from "../../adapters/fs/project-path.js";
import { computeReviewerQualitySummary, isReviewEntry, type ReviewerCaseHistoryEntry, type ReviewerQualitySummary } from "../../kernel/review-quality.js";
import { isVerifiedRepoSlug } from "./same-project.js";

/** The quality of the reviews, per project. */
export interface ProjectQualityReportView extends ReviewerQualitySummary {
  readonly repo: string; readonly repoRoot: string | null; readonly worktreePath: string; readonly worktreePaths: readonly string[]; readonly windowDays: number;
}
export interface ProjectReportOptions {
  readonly windowDays?: number; readonly resolveEffectivePrimary?: (worktreePath: string) => string | null; readonly registeredPrimaryByWorktreeKey?: ReadonlyMap<string, string>;
}
interface Located { readonly entry: ReviewerCaseHistoryEntry; readonly primary: string | null; readonly primaryKey: string; readonly name: string | null }

const isFolder = (repo: string): boolean => repo.startsWith("/") || repo.startsWith("\\\\") || /^[A-Za-z]:[\\/]/.test(repo);

export function buildProjectQualityReportViews(entries: readonly ReviewerCaseHistoryEntry[], opts: ProjectReportOptions = {}): readonly ProjectQualityReportView[] {
  const { windowDays = 30, resolveEffectivePrimary, registeredPrimaryByWorktreeKey } = opts;
  const located = entries.filter(isReviewEntry).map((entry): Located => {
    const { repo, worktreePath } = entry.c, primary = resolveEffectivePrimary?.(worktreePath) || registeredPrimaryByWorktreeKey?.get(canonicalProjectPathKey(worktreePath)) || (isFolder(repo) ? repo : null);
    return { entry, primary, primaryKey: canonicalProjectPathKey(primary), name: isVerifiedRepoSlug(repo) ? repo.toLowerCase() : null };
  });
  const names = findNames(located);
  // A removed worktree without a name proves no project, so it is left out. A guess could put it into another one.
  const projects = Map.groupBy(located.filter((l) => l.name || l.primaryKey), (l) => { const name = l.name ?? names.get(l.primaryKey); return name ? `repo:${name}` : `root:${l.primaryKey}`; });
  return [...projects.values()].flatMap((own) => describeProject(own, windowDays) ?? []);
}

/** The name of each primary checkout, from the cases that have one. Two names for one checkout prove nothing. */
function findNames(located: readonly Located[]): ReadonlyMap<string, string> {
  const byKey = Map.groupBy(located.filter((l) => l.name && l.primaryKey), (l) => l.primaryKey);
  return new Map([...byKey].flatMap(([key, own]) => { const names = new Set(own.map((l) => l.name!)); return names.size === 1 ? [[key, own[0]!.name!] as const] : []; }));
}

function describeProject(own: readonly Located[], windowDays: number): ProjectQualityReportView | null {
  const summary = computeReviewerQualitySummary(own.map((l) => l.entry));
  if (summary.reviewedCases === 0) return null;
  const named = own.find((l) => l.name) ?? own[0]!, repoRoot = (own.find((l) => l.name && l.primary) ?? own.find((l) => l.primary))?.primary ?? null;
  const folders = new Map<string, string>();
  for (const path of own.flatMap((l) => [repoRoot, l.entry.c.worktreePath])) {
    const key = canonicalProjectPathKey(path);
    if (path && key && !folders.has(key)) folders.set(key, path);
  }
  const worktreePaths = [...folders].sort(([a], [b]) => a.localeCompare(b)).map(([, path]) => path);
  return { ...summary, repo: named.entry.c.repo, repoRoot, worktreePath: repoRoot ?? worktreePaths[0] ?? "", worktreePaths, windowDays };
}
