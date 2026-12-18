import { realpathSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { nonEmptyString, parseRoundResultJson } from "../../kernel/case-summary.js";
import type { CaseRecord, FindingRecord, RoundRecord } from "../../ports/store.js";
import { normalizeWorktreePathKey as normalizeWorktreePath } from "../../adapters/fs/path.js";

const CANONICAL_PATH_CACHE_LIMIT = 2048;
const canonicalPathCache = new Map<string, string>();

function resolvePathWithExistingAncestor(input: string): string {
  if (process.platform === "darwin" && (input === "/home" || input.startsWith("/home/"))) {
    return input;
  }
  if (process.platform !== "win32" && (/^[A-Za-z]:[\\/]/.test(input) || input.startsWith("\\\\"))) {
    return input;
  }
  try {
    return realpathSync.native(input);
  } catch {
    const segments: string[] = [];
    let cur = input;
    for (let depth = 0; depth < 8; depth += 1) {
      const parent = dirname(cur);
      const base = basename(cur);
      if (!parent || parent === cur || !base) break;
      if (process.platform === "darwin" && parent === "/home") break;
      segments.unshift(base);
      cur = parent;
      try {
        const realParent = realpathSync.native(cur);
        return join(realParent, ...segments);
      } catch {}
    }
    return input;
  }
}

export function canonicalProjectPathKey(raw: string | null | undefined): string {
  if (typeof raw !== "string") return "";
  const trimmed = raw.trim();
  if (!trimmed) return "";
  const cached = canonicalPathCache.get(trimmed);
  if (cached !== undefined) return cached;
  const normalized = normalizeWorktreePath(resolvePathWithExistingAncestor(trimmed));
  if (canonicalPathCache.size >= CANONICAL_PATH_CACHE_LIMIT) canonicalPathCache.clear();
  canonicalPathCache.set(trimmed, normalized);
  return normalized;
}

export const isVerifiedRepoSlug = (repo: string | null | undefined): boolean =>
  Boolean(repo && /^[^/\\:\s]+\/[^/\\:\s]+$/.test(repo) && !/^local\//i.test(repo));

const isExplicitFilesystemRoot = (repo: string | null | undefined): boolean =>
  Boolean(repo && (repo.startsWith("/") || repo.startsWith("\\\\") || /^[A-Za-z]:[\\/]/.test(repo)));

export interface ReportProjectScope {
  readonly repo: string;
  readonly verifiedOrigin: boolean;
  readonly repoRoot: string;
  readonly primaryRoot: string;
  readonly registeredWorktreeKeys?: ReadonlySet<string>;
}

export interface HotspotFileStat {
  readonly file: string;
  readonly casesCount: number;
  readonly findingsCount: number;
  readonly blockerCount: number;
}

export interface ProjectRubricBriefStat {
  readonly rubricId: string;
  readonly total: number;
  readonly overruled: number;
  readonly effectiveFalsePositiveRate: number;
}

export interface ReviewerQualitySummary {
  readonly reviewedCases: number;
  readonly firstPassCount: number;
  readonly averageRounds: number | null;
  readonly medianRoundDurationMs: number | null;
  readonly multiRoundBlockers: number;
  readonly hotspotFiles: readonly HotspotFileStat[];
  readonly rubricStats: readonly ProjectRubricBriefStat[];
}

export interface ProjectQualityReportView extends ReviewerQualitySummary {
  readonly repo: string;
  readonly repoRoot: string | null;
  readonly worktreePath: string;
  readonly worktreePaths: readonly string[];
  readonly windowDays: number;
  readonly rubricStats: readonly ProjectRubricBriefStat[];
}

export interface ReviewerCaseHistoryEntry {
  readonly c: CaseRecord;
  readonly rounds: readonly RoundRecord[];
  readonly findings: readonly FindingRecord[];
}

export function matchesReportProjectScope(
  target: { readonly repo: string; readonly worktreePath: string },
  scope: ReportProjectScope,
  opts: {
    readonly resolveEffectivePrimary?: (worktreePath: string) => string | null;
    readonly pathExists?: (worktreePath: string) => boolean;
    readonly onUnprovenRemovedWorktree?: (worktreePath: string) => void;
  } = {},
): boolean {
  const scopePrimaryKey = canonicalProjectPathKey(scope.primaryRoot);
  const scopeRepoKey = canonicalProjectPathKey(scope.repoRoot);
  const wtKey = canonicalProjectPathKey(target.worktreePath);

  const hasVerifiedWorktreeLineage = (): boolean => {
    if (!wtKey || !scopePrimaryKey) return false;
    if (wtKey === scopePrimaryKey || (scopeRepoKey && wtKey === scopeRepoKey)) return true;
    if (scope.registeredWorktreeKeys?.has(wtKey)) return true;
    const resolved = opts.resolveEffectivePrimary ? canonicalProjectPathKey(opts.resolveEffectivePrimary(target.worktreePath)) : "";
    return Boolean(resolved && resolved === scopePrimaryKey);
  };

  if (scope.verifiedOrigin) {
    if (target.repo.toLowerCase() === scope.repo.toLowerCase()) return true;
    if (target.repo === "" || /^local\//i.test(target.repo)) {
      if (hasVerifiedWorktreeLineage()) return true;
      const expectedLocal = `local/${scope.repo.split("/").pop()?.toLowerCase() ?? ""}`;
      if (target.repo.toLowerCase() === expectedLocal && opts.pathExists && !opts.pathExists(target.worktreePath)) {
        opts.onUnprovenRemovedWorktree?.(target.worktreePath);
      }
      return false;
    }
    return false;
  }

  const targetRepoLower = target.repo.toLowerCase();
  const scopeRepoLower = scope.repo.toLowerCase();
  if ((targetRepoLower === scopeRepoLower || !isVerifiedRepoSlug(target.repo)) && hasVerifiedWorktreeLineage()) {
    return true;
  }
  if (targetRepoLower === scopeRepoLower && opts.pathExists && !opts.pathExists(target.worktreePath)) {
    opts.onUnprovenRemovedWorktree?.(target.worktreePath);
  }
  return false;
}

const normFindingFile = (raw: string | null | undefined): string | null => {
  const trimmed = nonEmptyString(raw);
  if (!trimmed) return null;
  const cleaned = trimmed.replace(/\\/g, "/").replace(/^\.\/+/, "").replace(/^\/+/, "");
  return cleaned || null;
};

function computeMedianMs(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? Math.round(sorted[mid]!)
    : Math.round((sorted[mid - 1]! + sorted[mid]!) / 2);
}

export function computeReviewerQualitySummary(
  entries: readonly ReviewerCaseHistoryEntry[],
  maxHotspotFiles = 5,
): ReviewerQualitySummary {
  let reviewedCases = 0, firstPassCount = 0, totalValidRounds = 0, multiRoundBlockers = 0;
  const timedDurations: number[] = [];
  const fileMap = new Map<string, { readonly cases: Set<string>; findingsCount: number; blockerCount: number }>();
  const rubricMap = new Map<string, { total: number; overruled: number }>();

  for (const { c, rounds, findings } of entries) {
    if (c.role !== "reviewer" || c.kind !== "review") continue;
    const orderedRounds = [...rounds].sort((a, b) => a.round - b.round);
    const validVerdictRounds: Array<{ readonly round: number; readonly verdict: "PASS" | "BLOCK" }> = [];
    for (const r of orderedRounds) {
      const parsed = parseRoundResultJson(r.result);
      if (parsed?.["skipped"] === true || nonEmptyString(parsed?.["carried_forward_from"])) continue;
      const verdict = parsed?.["verdict"];
      const isVerdict = verdict === "PASS" || verdict === "BLOCK";
      if (isVerdict) validVerdictRounds.push({ round: r.round, verdict });
      if ((r.agent || isVerdict) && r.endedAt && !parsed?.["recovered_from"]) {
        const startMs = Date.parse(r.startedAt), endMs = Date.parse(r.endedAt);
        if (Number.isFinite(startMs) && Number.isFinite(endMs) && endMs > startMs) {
          timedDurations.push(endMs - startMs);
        }
      }
    }
    if (validVerdictRounds.length > 0) {
      reviewedCases += 1;
      totalValidRounds += validVerdictRounds.length;
      if (c.status === "pass" && validVerdictRounds.length === 1 && validVerdictRounds[0]!.round === 1 && validVerdictRounds[0]!.verdict === "PASS") {
        firstPassCount += 1;
      }
    }

    const seenFindingIds = new Set<string>();
    for (const f of findings) {
      if (seenFindingIds.has(f.findingId)) continue;
      seenFindingIds.add(f.findingId);
      const rid = nonEmptyString(f.rubricId);
      if (rid) {
        const cur = rubricMap.get(rid) ?? { total: 0, overruled: 0 };
        cur.total += 1;
        if (f.status === "overruled") cur.overruled += 1;
        rubricMap.set(rid, cur);
      }
      if (f.status === "overruled") continue;
      if (f.severity === "blocker" && f.lastRound > f.firstRound) multiRoundBlockers += 1;
      const normFile = normFindingFile(f.file);
      if (!normFile) continue;
      const bucket = fileMap.get(normFile) ?? { cases: new Set<string>(), findingsCount: 0, blockerCount: 0 };
      bucket.cases.add(c.caseId);
      bucket.findingsCount += 1;
      if (f.severity === "blocker") bucket.blockerCount += 1;
      fileMap.set(normFile, bucket);
    }
  }

  const hotspotFiles: HotspotFileStat[] = [...fileMap.entries()]
    .filter(([, b]) => b.cases.size >= 2)
    .map(([file, b]) => ({ file, casesCount: b.cases.size, findingsCount: b.findingsCount, blockerCount: b.blockerCount }))
    .sort((a, b) => b.casesCount - a.casesCount || b.findingsCount - a.findingsCount || a.file.localeCompare(b.file))
    .slice(0, Math.max(1, maxHotspotFiles));

  const rubricStats: ProjectRubricBriefStat[] = [...rubricMap.entries()]
    .map(([rubricId, s]) => ({
      rubricId,
      total: s.total,
      overruled: s.overruled,
      effectiveFalsePositiveRate: s.total > 0 ? s.overruled / s.total : 0,
    }))
    .sort((a, b) => b.overruled - a.overruled || b.total - a.total || a.rubricId.localeCompare(b.rubricId))
    .slice(0, 5);

  return {
    reviewedCases,
    firstPassCount,
    averageRounds: reviewedCases > 0 ? Math.round((totalValidRounds / reviewedCases) * 10) / 10 : null,
    medianRoundDurationMs: computeMedianMs(timedDurations),
    multiRoundBlockers,
    hotspotFiles,
    rubricStats,
  };
}

export function buildProjectQualityReportViews(
  entries: readonly ReviewerCaseHistoryEntry[],
  opts: {
    readonly windowDays?: number;
    readonly resolveEffectivePrimary?: (worktreePath: string) => string | null;
    readonly registeredPrimaryByWorktreeKey?: ReadonlyMap<string, string>;
  } = {},
): readonly ProjectQualityReportView[] {
  const windowDays = opts.windowDays ?? 30;
  const reviewerEntries = entries.filter((e) => e.c.role === "reviewer" && e.c.kind === "review");
  const resolvedPrimaryByEntry = new Map<ReviewerCaseHistoryEntry, string | null>();
  const verifiedSlugByPrimaryKey = new Map<string, string | "ambiguous">();
  const primaryPathByVerifiedSlug = new Map<string, string>();
  const canonicalSlugByLower = new Map<string, string>();

  for (const entry of reviewerEntries) {
    const wtKey = canonicalProjectPathKey(entry.c.worktreePath);
    const livePrim = opts.resolveEffectivePrimary ? opts.resolveEffectivePrimary(entry.c.worktreePath) : null;
    const regPrim = !livePrim && wtKey ? (opts.registeredPrimaryByWorktreeKey?.get(wtKey) ?? null) : null;
    const explicitPrim = !livePrim && !regPrim && isExplicitFilesystemRoot(entry.c.repo) ? entry.c.repo : null;
    const effPrim = livePrim ?? regPrim ?? explicitPrim;
    resolvedPrimaryByEntry.set(entry, effPrim);
    const primKey = canonicalProjectPathKey(effPrim);
    if (isVerifiedRepoSlug(entry.c.repo)) {
      const slugLower = entry.c.repo.toLowerCase();
      if (!canonicalSlugByLower.has(slugLower)) canonicalSlugByLower.set(slugLower, entry.c.repo);
      if (effPrim && !primaryPathByVerifiedSlug.has(slugLower)) {
        primaryPathByVerifiedSlug.set(slugLower, effPrim);
      }
      if (primKey) {
        const prev = verifiedSlugByPrimaryKey.get(primKey);
        if (prev === undefined) verifiedSlugByPrimaryKey.set(primKey, slugLower);
        else if (prev !== slugLower) verifiedSlugByPrimaryKey.set(primKey, "ambiguous");
      }
    }
  }

  const groups = new Map<string, {
    repo: string;
    repoRoot: string | null;
    worktreePaths: Map<string, string>;
    entries: ReviewerCaseHistoryEntry[];
  }>();

  for (const entry of reviewerEntries) {
    const { c } = entry;
    const effPrim = resolvedPrimaryByEntry.get(entry) ?? null;
    const primKey = canonicalProjectPathKey(effPrim);
    const wtKey = canonicalProjectPathKey(c.worktreePath);
    let groupKey: string;
    let groupRepo: string;
    let groupRoot: string | null;

    if (isVerifiedRepoSlug(c.repo)) {
      const slugLower = c.repo.toLowerCase();
      groupKey = `repo:${slugLower}`;
      groupRepo = canonicalSlugByLower.get(slugLower) ?? c.repo;
      groupRoot = primaryPathByVerifiedSlug.get(slugLower) ?? effPrim;
    } else {
      if (!primKey) {
        // Unproven removed local/* worktree without Git worktree ancestry — exclude rather than fabricating or polluting a live local/* project
        continue;
      }
      const mappedSlug = verifiedSlugByPrimaryKey.get(primKey);
      if (mappedSlug && mappedSlug !== "ambiguous") {
        groupKey = `repo:${mappedSlug}`;
        groupRepo = canonicalSlugByLower.get(mappedSlug) ?? mappedSlug;
        groupRoot = primaryPathByVerifiedSlug.get(mappedSlug) ?? effPrim;
      } else {
        groupKey = `root:${primKey}`;
        groupRepo = c.repo;
        groupRoot = effPrim;
      }
    }

    let bucket = groups.get(groupKey);
    if (!bucket) {
      bucket = {
        repo: groupRepo,
        repoRoot: groupRoot,
        worktreePaths: new Map<string, string>(),
        entries: [],
      };
      groups.set(groupKey, bucket);
    }
    if (!bucket.repoRoot && groupRoot) bucket.repoRoot = groupRoot;
    if (groupRoot) {
      const rk = canonicalProjectPathKey(groupRoot);
      if (rk && !bucket.worktreePaths.has(rk)) bucket.worktreePaths.set(rk, groupRoot);
    }
    if (wtKey && !bucket.worktreePaths.has(wtKey)) bucket.worktreePaths.set(wtKey, c.worktreePath);
    bucket.entries.push(entry);
  }

  const out: ProjectQualityReportView[] = [];
  for (const bucket of groups.values()) {
    const summary = computeReviewerQualitySummary(bucket.entries, 5);
    if (summary.reviewedCases === 0) continue;
    const orderedWorktrees = [...bucket.worktreePaths.entries()]
      .sort(([ka], [kb]) => ka.localeCompare(kb))
      .map(([, v]) => v);
    const primaryWorktree = bucket.repoRoot ?? orderedWorktrees[0] ?? "";
    out.push({
      ...summary,
      repo: bucket.repo,
      repoRoot: bucket.repoRoot,
      worktreePath: primaryWorktree,
      worktreePaths: orderedWorktrees,
      windowDays,
    });
  }
  return out;
}
