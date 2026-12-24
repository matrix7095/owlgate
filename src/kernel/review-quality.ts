import type { CaseRecord, FindingRecord, RoundRecord } from "../ports/store.js";
import { decodeRoundOutcome, nonEmptyString } from "./round-outcome.js";

/** How well the reviews of a project went: how often the first round passed, how long a round took, and where the findings gather. */
export interface HotspotFileStat { readonly file: string; readonly casesCount: number; readonly findingsCount: number; readonly blockerCount: number }
export interface ProjectRubricBriefStat { readonly rubricId: string; readonly total: number; readonly overruled: number; readonly effectiveFalsePositiveRate: number }
export interface ReviewerQualitySummary {
  readonly reviewedCases: number; readonly firstPassCount: number; readonly averageRounds: number | null; readonly medianRoundDurationMs: number | null;
  readonly multiRoundBlockers: number; readonly hotspotFiles: readonly HotspotFileStat[]; readonly rubricStats: readonly ProjectRubricBriefStat[];
}
export interface ReviewerCaseHistoryEntry { readonly c: CaseRecord; readonly rounds: readonly RoundRecord[]; readonly findings: readonly FindingRecord[] }

export const isReviewEntry = ({ c }: Pick<ReviewerCaseHistoryEntry, "c">): boolean => c.role === "reviewer" && c.kind === "review";

export function computeReviewerQualitySummary(entries: readonly ReviewerCaseHistoryEntry[], maxHotspotFiles = 5): ReviewerQualitySummary {
  const reviews = entries.filter(isReviewEntry).map((e) => ({ ...e, rounds: readRounds(e.rounds), findings: uniqueFindings(e.findings) }));
  const judged = reviews.map(({ c, rounds }) => ({ c, verdicts: rounds.filter((r) => r.verdict) })).filter(({ verdicts }) => verdicts.length > 0), counted = reviews.flatMap((e) => e.findings.filter((f) => f.status !== "overruled"));
  const medianMs = median(reviews.flatMap(({ rounds }) => rounds.flatMap((r) => r.durationMs ?? [])));
  const isFirstPass = ({ c, verdicts: [first, second] }: typeof judged[number]) => c.status === "pass" && !second && first?.round === 1 && first.verdict === "PASS";
  return {
    reviewedCases: judged.length, firstPassCount: judged.filter(isFirstPass).length,
    averageRounds: judged.length > 0 ? Math.round(judged.reduce((n, { verdicts }) => n + verdicts.length, 0) / judged.length * 10) / 10 : null,
    medianRoundDurationMs: medianMs === null ? null : Math.round(medianMs),
    multiRoundBlockers: counted.filter((f) => f.severity === "blocker" && f.lastRound > f.firstRound).length,
    hotspotFiles: findHotspots(counted).slice(0, Math.max(1, maxHotspotFiles)), rubricStats: rateRubrics(reviews.flatMap((e) => e.findings)).slice(0, 5),
  };
}

/** The rounds in which a reviewer worked. One that was skipped or carried over tells nothing about reviewing. */
function readRounds(rounds: readonly RoundRecord[]) {
  return rounds.toSorted((a, b) => a.round - b.round).flatMap(({ round, agent, startedAt, endedAt, result }) => {
    const outcome = decodeRoundOutcome(result), verdict = outcome?.verdict ?? null, ms = Date.parse(endedAt ?? "") - Date.parse(startedAt);
    return outcome?.skipped || outcome?.carriedForwardFrom ? [] : [{ round, verdict, durationMs: (agent || verdict) && !outcome?.recoveredFrom && ms > 0 ? ms : null }];
  });
}

const uniqueFindings = (findings: readonly FindingRecord[]): readonly FindingRecord[] => findings.filter((f, i) => findings.findIndex((g) => g.findingId === f.findingId) === i);

export function median(values: readonly number[]): number | null {
  const sorted = values.toSorted((a, b) => a - b), n = sorted.length;
  return n > 0 ? (sorted[Math.floor((n - 1) / 2)]! + sorted[Math.floor(n / 2)]!) / 2 : null;
}

/** Files with findings in more than one review. */
function findHotspots(findings: readonly FindingRecord[]): readonly HotspotFileStat[] {
  const byFile = Map.groupBy(findings, (f) => nonEmptyString(f.file)?.replace(/\\/g, "/").replace(/^\.\/+/, "").replace(/^\/+/, "") ?? "");
  byFile.delete("");
  return [...byFile].map(([file, own]) => ({ file, casesCount: new Set(own.map((f) => f.caseId)).size, findingsCount: own.length, blockerCount: own.filter((f) => f.severity === "blocker").length }))
    .filter((f) => f.casesCount >= 2).sort((a, b) => b.casesCount - a.casesCount || b.findingsCount - a.findingsCount || a.file.localeCompare(b.file));
}

function rateRubrics(findings: readonly FindingRecord[]): readonly ProjectRubricBriefStat[] {
  const byRubric = Map.groupBy(findings, (f) => nonEmptyString(f.rubricId) ?? "");
  byRubric.delete("");
  return [...byRubric].map(([rubricId, own]) => {
    const total = own.length, overruled = own.filter((f) => f.status === "overruled").length;
    return { rubricId, total, overruled, effectiveFalsePositiveRate: overruled / total };
  }).sort((a, b) => b.overruled - a.overruled || b.total - a.total || a.rubricId.localeCompare(b.rubricId));
}
