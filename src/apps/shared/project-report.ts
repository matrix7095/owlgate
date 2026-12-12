import { nonEmptyString, parseRoundResultJson } from "../../kernel/case-summary.js";
import type { CaseRecord, FindingRecord, RoundRecord } from "../../ports/store.js";
import { normalizeWorktreePath } from "../plugin/worktree-path.js";

export interface ReportProjectScope {
  readonly repo: string;
  readonly verifiedOrigin: boolean;
  readonly repoRoot: string;
  readonly primaryRoot: string;
  readonly hasConflictingLocalSlug?: boolean;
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
}

export interface ReviewerQualitySummary {
  readonly reviewedCases: number;
  readonly firstPassCount: number;
  readonly averageRounds: number | null;
  readonly medianRoundDurationMs: number | null;
  readonly multiRoundBlockers: number;
  readonly hotspotFiles: readonly HotspotFileStat[];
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
    readonly resolvePrimary?: (worktreePath: string) => string | null;
    readonly pathExists?: (worktreePath: string) => boolean;
    readonly onAmbiguousRemovedWorktree?: (worktreePath: string) => void;
  } = {},
): boolean {
  const normWt = normalizeWorktreePath(target.worktreePath);
  const matchesLineage = (): boolean => {
    if (!normWt) return false;
    if (normWt === scope.primaryRoot || normWt === scope.repoRoot) return true;
    if (scope.primaryRoot && normWt.startsWith(`${scope.primaryRoot}/`)) return true;
    const resolved = opts.resolvePrimary ? normalizeWorktreePath(opts.resolvePrimary(target.worktreePath)) : "";
    return Boolean(resolved && resolved === scope.primaryRoot);
  };

  if (scope.verifiedOrigin) {
    if (target.repo === scope.repo) return true;
    return (target.repo === "" || /^local\//i.test(target.repo)) && matchesLineage();
  }

  if (matchesLineage()) return true;
  if (target.repo === scope.repo && opts.pathExists && !opts.pathExists(target.worktreePath)) {
    if (!scope.hasConflictingLocalSlug) return true;
    opts.onAmbiguousRemovedWorktree?.(target.worktreePath);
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
      if ((r.agent || isVerdict) && r.endedAt) {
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
      if (seenFindingIds.has(f.findingId) || f.status === "overruled") continue;
      seenFindingIds.add(f.findingId);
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
    .sort((a, b) => b.casesCount - a.casesCount || b.findingsCount - a.findingsCount || b.blockerCount - a.blockerCount || a.file.localeCompare(b.file))
    .slice(0, Math.max(1, maxHotspotFiles));

  return {
    reviewedCases,
    firstPassCount,
    averageRounds: reviewedCases > 0 ? Math.round((totalValidRounds / reviewedCases) * 10) / 10 : null,
    medianRoundDurationMs: computeMedianMs(timedDurations),
    multiRoundBlockers,
    hotspotFiles,
  };
}

export function buildProjectQualityReportViews(
  entries: readonly ReviewerCaseHistoryEntry[],
  opts: {
    readonly windowDays?: number;
    readonly resolvePrimary?: (worktreePath: string) => string | null;
  } = {},
): readonly ProjectQualityReportView[] {
  const windowDays = opts.windowDays ?? 30;
  const groups = new Map<string, {
    repo: string;
    repoRoot: string | null;
    worktreePath: string;
    worktreePaths: Set<string>;
    entries: ReviewerCaseHistoryEntry[];
  }>();

  for (const entry of entries) {
    const { c } = entry;
    if (c.role !== "reviewer" || c.kind !== "review") continue;
    const primary = opts.resolvePrimary ? opts.resolvePrimary(c.worktreePath) : null;
    const normPrimary = primary ? normalizeWorktreePath(primary) : "";
    const normWt = normalizeWorktreePath(c.worktreePath);
    const verifiedRepo = Boolean(c.repo && !/^local\//i.test(c.repo));
    const groupKey = normPrimary || (verifiedRepo ? `repo:${c.repo.toLowerCase()}` : (normWt || c.repo));
    let bucket = groups.get(groupKey);
    if (!bucket) {
      bucket = {
        repo: c.repo,
        repoRoot: primary ?? null,
        worktreePath: primary ?? c.worktreePath,
        worktreePaths: new Set<string>(),
        entries: [],
      };
      groups.set(groupKey, bucket);
    }
    if (!bucket.repoRoot && primary) {
      bucket.repoRoot = primary;
      bucket.worktreePath = primary;
    }
    if (normWt) bucket.worktreePaths.add(c.worktreePath);
    if (primary) bucket.worktreePaths.add(primary);
    bucket.entries.push(entry);
  }

  const out: ProjectQualityReportView[] = [];
  for (const bucket of groups.values()) {
    const summary = computeReviewerQualitySummary(bucket.entries, 5);
    if (summary.reviewedCases === 0) continue;
    const rubricMap = new Map<string, { total: number; overruled: number }>();
    for (const { findings } of bucket.entries) {
      const seen = new Set<string>();
      for (const f of findings) {
        if (seen.has(f.findingId)) continue;
        seen.add(f.findingId);
        const rid = nonEmptyString(f.rubricId);
        if (!rid) continue;
        const cur = rubricMap.get(rid) ?? { total: 0, overruled: 0 };
        cur.total += 1;
        if (f.status === "overruled") cur.overruled += 1;
        rubricMap.set(rid, cur);
      }
    }
    const rubricStats: ProjectRubricBriefStat[] = [...rubricMap.entries()]
      .map(([rubricId, s]) => ({ rubricId, total: s.total, overruled: s.overruled }))
      .sort((a, b) => b.overruled - a.overruled || b.total - a.total || a.rubricId.localeCompare(b.rubricId))
      .slice(0, 5);
    out.push({
      ...summary,
      repo: bucket.repo,
      repoRoot: bucket.repoRoot,
      worktreePath: bucket.worktreePath,
      worktreePaths: [...bucket.worktreePaths],
      windowDays,
      rubricStats,
    });
  }
  return out;
}
