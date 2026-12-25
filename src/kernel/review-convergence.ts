import type { ReviewerConclusion, ReviewerFinding } from "../contracts/index.js";
import type { FindingSeverity } from "../ports/store.js";
import { assertNever } from "./assert-never.js";
import { restoreUnresolvedBlockers, runConvergenceFreezeCore } from "./findings.js";
import { extractUnifiedDiffPath, normalizeRepoPath, splitUnifiedDiffSections } from "./utils.js";

export interface PriorFindingContext {
  readonly id: string; readonly severity: FindingSeverity; readonly file: string | null; readonly line: number | null;
  readonly claim: string; readonly acceptanceCriteria?: string | null; readonly status?: "open" | "upheld"; readonly rulingReason?: string | null;
}
export interface OverruledFindingContext {
  readonly id: string; readonly severity: FindingSeverity; readonly file: string | null; readonly line: number | null;
  readonly claim: string; readonly rulingReason?: string | null;
}
export interface FilterOverruledResult { readonly conclusion: ReviewerConclusion; readonly ignoredOverruledIds: readonly string[]; }
export interface LineRange { readonly start: number; readonly end: number; }
export interface ConvergenceFreezeInput {
  readonly round: number; readonly lastReviewedSha: string | null; readonly incrementalScope?: boolean; readonly sameReviewedSha: boolean;
  readonly incrementalDiff: string | null; readonly incrementalChangedFiles?: readonly string[]; readonly repoRoot?: string | null;
  readonly priorFindings: readonly PriorFindingContext[]; readonly priorNonBlockers: readonly PriorFindingContext[];
  readonly reservedFindingIds?: ReadonlySet<string>; readonly overruledIds: ReadonlySet<string>; readonly marginLines?: number;
}
export type ConvergenceDowngradeReason = "promoted_non_blocker" | "no_incremental_diff" | "untouched_file" | "outside_incremental_hunk";
export interface DowngradedFindingNote { readonly id: string; readonly reason: ConvergenceDowngradeReason; }
export interface ConvergenceFreezeResult {
  readonly conclusion: ReviewerConclusion; readonly downgraded: readonly DowngradedFindingNote[];
  readonly rekeyedIds: readonly { readonly from: string; readonly to: string }[];
}

type FindingPathResolution = { readonly status: "empty" } | { readonly status: "relative"; readonly path: string } | { readonly status: "unresolvable_absolute" };

const DOWNGRADE_REASON_TEXT: Readonly<Record<ConvergenceDowngradeReason, string>> = {
  promoted_non_blocker: "prior non-blocker cannot escalate to blocker on re-review",
  no_incremental_diff: "no incremental diff on re-review",
  untouched_file: "file untouched in incremental diff",
  outside_incremental_hunk: "line outside incremental diff hunks",
};

const normPath = (p: string | null): string => (p ? normalizeRepoPath(p) : "");
const sameText = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase();
const isSameSubject = (f: ReviewerFinding, o: OverruledFindingContext): boolean => Boolean(normPath(f.file) && normPath(f.file) === normPath(o.file)) || sameText(f.claim, o.claim);
const isUnchangedCopy = (f: ReviewerFinding, o: OverruledFindingContext): boolean => normPath(f.file) === normPath(o.file) && f.line === o.line && sameText(f.claim, o.claim);
const buildRestoredPriorBlocker = (b: PriorFindingContext): ReviewerFinding => ({
  id: b.id, severity: "blocker", file: b.file, line: b.line, claim: b.claim,
  evidence: b.rulingReason ? `Outstanding prior blocker (${b.status ?? "open"}): ${b.rulingReason}` : `Outstanding prior blocker (${b.status ?? "open"}) not listed in resolved_prior_ids.`,
  repro: null, acceptance_criteria: b.acceptanceCriteria ?? "Resolve the prior blocker and add a regression test.", prior_id: b.id,
});

/** The verdict follows from the findings that are left. */
const conclude = (c: ReviewerConclusion, findings: ReviewerFinding[], note: string): ReviewerConclusion =>
  ({ ...c, verdict: findings.some((f) => f.severity === "blocker") ? "BLOCK" : "PASS", findings, summary: `${c.summary}${note}` });

/** Drops findings that Oracle has overruled, and keeps an upheld blocker a blocker. An ID that now names another subject is a new finding. */
export function filterAlreadyOverruledFindings(
  conclusion: ReviewerConclusion, overruledIds: ReadonlySet<string>, priorOpenBlockers: readonly PriorFindingContext[] = [],
  options: { readonly sameReviewedSha?: boolean; readonly overruledById?: ReadonlyMap<string, OverruledFindingContext> } = {},
): FilterOverruledResult {
  const resolved = new Set(conclusion.resolved_prior_ids);
  const upheld = new Map(priorOpenBlockers.filter((b) => b.severity === "blocker" && b.status === "upheld" && !overruledIds.has(b.id) && !resolved.has(b.id)).map((b) => [b.id, b]));
  const overruledAs = (f: ReviewerFinding): string | null => {
    const byId = options.overruledById?.get(f.id), byPrior = f.prior_id ? options.overruledById?.get(f.prior_id) : undefined;
    if (overruledIds.has(f.id) && (!byId || f.prior_id === f.id || isSameSubject(f, byId))) return f.id;
    return options.sameReviewedSha && f.prior_id && overruledIds.has(f.prior_id) && byPrior && isUnchangedCopy(f, byPrior) ? f.prior_id : null;
  };
  const kept: ReviewerFinding[] = [], ignored: string[] = [];
  let restored = false;
  for (const f of conclusion.findings) {
    const id = overruledAs(f), lowered = f.severity === "blocker" ? undefined : upheld.get(f.id);
    if (id) ignored.push(id);
    else if (lowered) {
      restored = true;
      kept.push({ ...f, severity: "blocker", acceptance_criteria: f.acceptance_criteria?.trim() ? f.acceptance_criteria : lowered.acceptanceCriteria ?? "Resolve the upheld blocker and add a regression test." });
    } else kept.push(f);
  }
  if (ignored.length === 0 && !restored) return { conclusion, ignoredOverruledIds: [] };
  const findings = restoreUnresolvedBlockers(kept, priorOpenBlockers, resolved, overruledIds, ignored.length > 0, buildRestoredPriorBlocker);
  return { conclusion: conclude(conclusion, findings, ignored.length > 0 ? ` [ignored ${ignored.length} already-overruled finding(s): ${ignored.join(", ")}]` : ""), ignoredOverruledIds: ignored };
}

export function parseUnifiedDiffChangedRanges(rawDiff: string, marginLines = 15): ReadonlyMap<string, readonly LineRange[]> {
  const out = new Map<string, LineRange[]>();
  for (const section of splitUnifiedDiffSections(rawDiff)) {
    const p = normPath(extractUnifiedDiffPath(section));
    if (!p) continue;
    const ranges = out.get(p) ?? [];
    let foundHunk = false;
    for (const line of section.split("\n")) {
      const m = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(line.replace(/\r$/, ""));
      if (!m) continue;
      foundHunk = true;
      const start = Number.parseInt(m[1]!, 10), count = m[2] !== undefined ? Number.parseInt(m[2], 10) : 1;
      ranges.push({ start: Math.max(1, start - marginLines), end: start + Math.max(count, 1) - 1 + marginLines });
    }
    if (!foundHunk || /^\+\+\+ \/dev\/null\r?$/m.test(section)) ranges.push({ start: 1, end: Number.MAX_SAFE_INTEGER });
    out.set(p, ranges);
  }
  return out;
}

const stripDotSlash = (p: string): string => p.replace(/^(?:\.\/)+/, "");

export function resolveFindingPathForDiff(filePath: string | null, repoRoot?: string | null): FindingPathResolution {
  const slashNorm = filePath ? filePath.trim().replace(/\\/g, "/") : "";
  if (!slashNorm) return { status: "empty" };
  if (slashNorm.startsWith("/") || /^[a-zA-Z]:\//.test(slashNorm)) {
    if (repoRoot?.trim()) {
      const rootNorm = repoRoot.trim().replace(/\\/g, "/").replace(/\/+$/, ""), isWin = /^[a-zA-Z]:\//.test(rootNorm);
      if ((isWin ? slashNorm.toLowerCase() : slashNorm).startsWith(`${isWin ? rootNorm.toLowerCase() : rootNorm}/`)) {
        const rel = stripDotSlash(slashNorm.slice(rootNorm.length + 1));
        return rel ? { status: "relative", path: rel } : { status: "empty" };
      }
    }
    return { status: "unresolvable_absolute" };
  }
  const rel = stripDotSlash(slashNorm);
  return rel ? { status: "relative", path: rel } : { status: "empty" };
}

type Outside = "untouched_file" | "outside_incremental_hunk";
type Touched = ReadonlyMap<string, readonly LineRange[]>;
const WHOLE_FILE: readonly LineRange[] = [{ start: 1, end: Number.MAX_SAFE_INTEGER }];

/** The lines that changed since the last review. Null when nothing changed, and an empty map when the place of the changes is unknown. */
function touchedSince(input: ConvergenceFreezeInput): Touched | null {
  const diff = input.sameReviewedSha ? "" : input.incrementalDiff?.trim() ? input.incrementalDiff : "", files = input.sameReviewedSha ? [] : (input.incrementalChangedFiles ?? []).map(normPath).filter(Boolean);
  if (!diff && files.length === 0) return null;
  const parsed = diff ? parseUnifiedDiffChangedRanges(diff, input.marginLines ?? 15) : new Map<string, readonly LineRange[]>();
  return parsed.size === 0 ? parsed : new Map([...files.map((p) => [p, WHOLE_FILE] as const), ...parsed]);
}

function placeOutside(touched: Touched, repoRoot: string | null | undefined, file: string | null, line: number | null): Outside | null {
  if (touched.size === 0 || file === null) return null;
  const place = resolveFindingPathForDiff(file, repoRoot);
  switch (place.status) {
    case "empty": case "unresolvable_absolute": return null;
    case "relative": {
      const ranges = touched.get(place.path);
      if (!ranges) return "untouched_file";
      return line !== null && !ranges.some((r) => line >= r.start && line <= r.end) ? "outside_incremental_hunk" : null;
    }
    default: return assertNever(place, "unexpected FindingPathResolution");
  }
}

/** After a review, only the changes since then can raise a new blocker. A blocker elsewhere becomes a note, and an open one stays open. */
export function enforceRoundConvergenceFreeze(conclusion: ReviewerConclusion, input: ConvergenceFreezeInput): ConvergenceFreezeResult {
  if ((!input.incrementalScope && input.round < 2) || !input.lastReviewedSha || conclusion.findings.length === 0) return { conclusion, downgraded: [], rekeyedIds: [] };
  const touched = touchedSince(input), outside = (file: string | null, line: number | null) => (touched ? placeOutside(touched, input.repoRoot, file, line) : "no_incremental_diff");
  const { nextFindings, downgraded, rekeyedIds } = runConvergenceFreezeCore<ReviewerFinding, PriorFindingContext, ConvergenceDowngradeReason>({
    round: input.round, findings: conclusion.findings, priorNonBlockers: input.priorNonBlockers,
    activePriorBlockerIds: new Set(input.priorFindings.filter((b) => b.severity === "blocker" && !input.overruledIds.has(b.id)).map((b) => b.id)),
    reservedIds: new Set([...(input.reservedFindingIds ?? []), ...input.priorNonBlockers.map((nb) => nb.id), ...input.overruledIds]),
    classifyPromoted: (f, prior) => (outside(f.file ?? prior.file, f.line ?? prior.line) === null ? null : "promoted_non_blocker"),
    classifyNew: (f) => outside(f.file, f.line),
    applyDowngrade: (f, reason) => ({ ...f, severity: "major", evidence: `${f.evidence} [downgraded: ${DOWNGRADE_REASON_TEXT[reason]}]` }),
    withId: (f, id) => ({ ...f, id }),
  });
  if (downgraded.length === 0 && rekeyedIds.length === 0) return { conclusion, downgraded: [], rekeyedIds: [] };
  const findings = restoreUnresolvedBlockers(nextFindings, input.priorFindings, new Set(conclusion.resolved_prior_ids), input.overruledIds, downgraded.length > 0, buildRestoredPriorBlocker);
  const note = downgraded.length > 0 ? ` [downgraded ${downgraded.length} out-of-scope R${input.round} blocker(s): ${downgraded.map((d) => `${d.id}(${d.reason})`).join(", ")}]` : "";
  return { conclusion: conclude(conclusion, findings, note), downgraded, rekeyedIds };
}
