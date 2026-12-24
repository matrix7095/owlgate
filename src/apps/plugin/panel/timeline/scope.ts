import type { ProjectQualityReportView } from "../../../../usecases/status/project-reports.js";
import type { RepoOptionView } from "../../hosts/types.js";
import type { V1PanelSnapshot } from "../../views/snapshot.js";
import type { WorktreePipelineView } from "../../../../kernel/pipeline/types.js";
import { m, type SupportedLocale } from "../../i18n/index.js";
import { normalizeWorktreePath } from "../../worktree-path.js";
import { leafOf, shortBranchLabel, worktreeLeafLabel } from "../format/values.js";

export type TimelineScope = "worktree" | "project" | "host";
export interface ActiveWorktreeSummary { readonly hostId: string; readonly path: string; readonly repoRoot: string | null; readonly displayName: string; readonly branch: string | null }
export interface ShownWorktree {
  readonly path: string | null; readonly key: string; readonly pipeline: WorktreePipelineView | null; readonly name: string; readonly branch: string;
  /** Orca works in this very worktree now. */ readonly isActive: boolean; /** The worktree in which Orca works, when it is on the shown host. */ readonly activeOnHost: ActiveWorktreeSummary | null;
}
export interface Project { readonly key: string; readonly name: string }
type Place = Pick<WorktreePipelineView, "worktreePath" | "repo">;

/** Finds the worktree to show: the selected one, else the one in which Orca works, else the one with the newest step. */
export function locateWorktree(snap: V1PanelSnapshot, hostId: string, hostLabel: string, activeWt: ActiveWorktreeSummary | null, selectedPath: string | null): ShownWorktree {
  const pipelines = snap.pipelines ?? [], activeOnHost = activeWt && activeWt.hostId === hostId && activeWt.path ? activeWt : null;
  const path = selectedPath || (activeOnHost?.path ?? pipelines[0]?.worktreePath ?? null), key = normalizeWorktreePath(path);
  const pipeline = (key && pipelines.find((group) => normalizeWorktreePath(group.worktreePath) === key)) || null, active = key && activeOnHost && normalizeWorktreePath(activeOnHost.path) === key ? activeOnHost : null;
  const name = (active ? worktreeLeafLabel(active.path) || active.displayName : worktreeLeafLabel(path)) || worktreeLeafLabel(snap.repoRoot) || hostLabel, branch = shortBranchLabel(pipeline?.branch ?? active?.branch);
  return { path, key, pipeline, name, branch: branch.toLowerCase() === name.toLowerCase() ? "" : branch, isActive: active !== null, activeOnHost };
}

const isSlug = (repo: string | null | undefined): repo is string => Boolean(repo && /^[^/\\:\s]+\/[^/\\:\s]+$/.test(repo) && !/^local\//i.test(repo));
/** A repository without a remote is stored as `local/<name>`, and two of them can have one name. */
const isLocalName = (repo: string): boolean => /^local\//i.test(repo);
const pathsOf = ({ repoRoot, worktreePath, worktreePaths }: ProjectQualityReportView): readonly string[] => [repoRoot, worktreePath, ...(worktreePaths ?? [])].filter((path): path is string => Boolean(path));

/** Says to which project a worktree belongs. The repositories that Orca lists decide first, then the name of the remote, then the path. */
export class ProjectIndex {
  /** The name of the remote by path, where a step or a report has told it. The first one wins. */
  private readonly slugs = new Map<string, string>();
  private readonly pipelines: readonly WorktreePipelineView[];
  private readonly repos: readonly RepoOptionView[];

  constructor(private readonly snap: V1PanelSnapshot, private readonly locale: SupportedLocale) {
    this.pipelines = snap.pipelines ?? [];
    this.repos = snap.repos ?? [];
    for (const { repo, worktreePath } of this.pipelines) this.learn(repo, [worktreePath]);
    for (const report of snap.projectReports ?? []) this.learn(report.repo, pathsOf(report));
  }
  private learn(repo: string, paths: readonly string[]): void {
    if (!isSlug(repo)) return;
    for (const key of paths.map(normalizeWorktreePath)) if (key && !this.slugs.has(key)) this.slugs.set(key, repo.toLowerCase());
  }

  projectOf({ worktreePath, repo }: Place): Project {
    const pathKey = normalizeWorktreePath(worktreePath), repoKey = isLocalName(repo) ? "" : normalizeWorktreePath(repo);
    const slug = this.slugs.get(pathKey) ?? this.slugs.get(repoKey) ?? (isSlug(repo) ? repo.toLowerCase() : undefined);
    const isSame = (path: string) => {
      const key = normalizeWorktreePath(path);
      return Boolean(key) && (key === pathKey || key === repoKey || (slug !== undefined && this.slugs.get(key) === slug));
    };
    const listed = this.repos.find(({ path, aliasPaths }) => isSame(path) || aliasPaths?.some(isSame));
    if (listed) return { key: normalizeWorktreePath(listed.path) || listed.name, name: listed.name || worktreeLeafLabel(listed.path) };
    if (slug) return { key: slug, name: leafOf(slug) };
    if (repo && !isLocalName(repo)) return { key: repoKey || repo.toLowerCase(), name: leafOf(repo) };
    const name = worktreeLeafLabel(worktreePath) || (repo ? leafOf(repo) : "") || m.timeline_ungrouped({}, { locale: this.locale });
    return { key: pathKey || name, name };
  }
  groups(): ReadonlyMap<string, Project & { readonly items: readonly WorktreePipelineView[] }> {
    const groups = new Map<string, Project & { readonly items: WorktreePipelineView[] }>();
    for (const pipeline of this.pipelines) {
      const project = this.projectOf(pipeline), group = groups.get(project.key) ?? { ...project, items: [] };
      group.items.push(pipeline);
      groups.set(project.key, group);
    }
    return groups;
  }
  /** The project of the shown worktree, with a row for that worktree even before its first step. */
  shown(worktree: ShownWorktree, activeWt: ActiveWorktreeSummary | null, hostLabel: string): ShownProject {
    const { path, key, pipeline, branch } = worktree, [firstRepo] = this.repos, repo = activeWt?.repoRoot ?? this.snap.repoRoot ?? "";
    const decide = (): Project => {
      if (pipeline || path) return this.projectOf(pipeline ?? { worktreePath: path!, repo });
      return firstRepo ? { key: normalizeWorktreePath(firstRepo.path) || firstRepo.name, name: firstRepo.name } : { key: "default", name: hostLabel };
    };
    const project = decide(), items = [...(this.groups().get(project.key)?.items ?? [])];
    if (key && path && !items.some(({ worktreePath }) => normalizeWorktreePath(worktreePath) === key)) {
      items.push({ worktreePath: path, repo, branch: branch || null, updatedAt: "", state: "idle", totals: { durationMs: null, tokens: null, findings: 0, resolved: 0, open: 0 }, steps: [], findings: [] });
    }
    const isIdle = ({ steps }: WorktreePipelineView) => Number(steps.length === 0), timeOf = ({ updatedAt }: WorktreePipelineView) => Date.parse(updatedAt || "0");
    items.sort((a, b) => isIdle(a) - isIdle(b) || timeOf(b) - timeOf(a));
    return { ...project, items };
  }
  contains({ key, items }: ShownProject, worktreePath: string, repo: string): boolean {
    return this.projectOf({ worktreePath, repo }).key === key || (!repo && items.some((item) => normalizeWorktreePath(item.worktreePath) === normalizeWorktreePath(worktreePath)));
  }
  /** The quality report can name the project by its remote or by any of its worktrees. */
  reportOf({ key, items }: ShownProject, { key: shownKey, activeOnHost }: ShownWorktree): ProjectQualityReportView | null {
    const repoPaths = items.map(({ repo }) => repo).filter((repo) => !isSlug(repo) && !isLocalName(repo));
    const keys = new Set([shownKey, ...[activeOnHost?.repoRoot, ...items.map(({ worktreePath }) => worktreePath), ...repoPaths].map(normalizeWorktreePath)].filter(Boolean));
    const slugs = new Set([key, ...items.map(({ repo }) => repo).filter(isSlug).map((repo) => repo.toLowerCase()), ...[...keys].map((path) => this.slugs.get(path))]);
    const isReported = (report: ProjectQualityReportView) => (isSlug(report.repo) && slugs.has(report.repo.toLowerCase())) ||
      pathsOf(report).some((path) => keys.has(normalizeWorktreePath(path)) || this.projectOf({ worktreePath: path, repo: report.repoRoot || report.repo }).key === key);
    return (this.snap.projectReports ?? []).find(isReported) ?? null;
  }
}
export interface ShownProject extends Project { readonly items: readonly WorktreePipelineView[] }
