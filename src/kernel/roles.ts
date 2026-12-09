import {
  validateReviewerConclusion,
  type ReviewerConclusion,
  type ReviewerFinding,
} from "../contracts/index.js";
import {
  appendJsonFormatSection,
  appendRetryErrorsSection,
  appendSpecMetaHeader,
  formatFindingLoc,
  hydrateBlockerAcceptanceCriteria,
  restoreUnresolvedBlockers,
  runConvergenceFreezeCore,
  validateBlockerVerdictConsistency,
} from "./oracle-roles.js";
import { isGeneratedArtifactPath } from "./policy.js";

export interface ReviewerConclusionValidation {
  readonly ok: true;
  readonly conclusion: ReviewerConclusion;
}

export interface ReviewerConclusionInvalid {
  readonly ok: false;
  readonly errors: readonly string[];
}

export type ReviewerConclusionCheckResult = ReviewerConclusionValidation | ReviewerConclusionInvalid;

export interface PriorFindingContext {
  readonly id: string;
  readonly severity: "blocker" | "major" | "minor";
  readonly file: string | null;
  readonly line: number | null;
  readonly claim: string;
  readonly acceptanceCriteria?: string | null;
  readonly status?: "open" | "upheld";
  readonly rulingReason?: string | null;
}

export interface OverruledFindingContext {
  readonly id: string;
  readonly severity: "blocker" | "major" | "minor";
  readonly file: string | null;
  readonly line: number | null;
  readonly claim: string;
  readonly rulingReason?: string | null;
}

export interface PlanAdvisoryWatchpoint {
  readonly id: string;
  readonly section: string | null;
  readonly claim: string;
  readonly acceptanceCriteria?: string | null;
}

export interface ReviewerSpecInput {
  readonly template: string;
  readonly caseId: string;
  readonly round: number;
  readonly baseSha: string;
  readonly headSha: string;
  readonly lastReviewedSha?: string | null;
  readonly incrementalScope?: boolean;
  readonly changedFiles: readonly string[];
  readonly incrementalChangedFiles?: readonly string[];
  readonly conclusionPath: string;
  readonly approvedPlanPath?: string | null;
  readonly planAdvisoryWatchpoints?: readonly PlanAdvisoryWatchpoint[];
  readonly priorFindings?: readonly PriorFindingContext[];
  readonly reservedFindingIds?: readonly string[];
  readonly overruledFindings?: readonly OverruledFindingContext[];
  readonly initialDiff?: string | null;
  readonly incrementalDiff?: string | null;
  readonly retryErrors?: readonly string[];
}

export interface FilterOverruledResult {
  readonly conclusion: ReviewerConclusion;
  readonly ignoredOverruledIds: readonly string[];
}

export interface RawDiffEntry {
  readonly path: string;
  readonly oldMode: string;
  readonly newMode: string;
  readonly oldBlob: string;
  readonly newBlob: string;
  readonly status: string;
}

export interface CleanSyncCheckInput {
  readonly prevRaw: readonly RawDiffEntry[];
  readonly currRaw: readonly RawDiffEntry[];
  readonly upstreamRaw: readonly RawDiffEntry[];
  readonly prevUnifiedDiff: string;
  readonly currUnifiedDiff: string;
  readonly binaryPaths: ReadonlySet<string>;
}

export interface CleanSyncCheckResult {
  readonly ok: boolean;
  readonly reason: string;
  readonly sourceFileCount: number;
}

export interface MergeTreeCleanSyncInput {
  readonly prevRaw: readonly RawDiffEntry[];
  readonly currRaw: readonly RawDiffEntry[];
  readonly upstreamRaw: readonly RawDiffEntry[];
  readonly conflictedPaths: readonly string[];
  readonly postMergeDiffRaw: readonly RawDiffEntry[];
}

export interface LineRange {
  readonly start: number;
  readonly end: number;
}

export interface ConvergenceFreezeInput {
  readonly round: number;
  readonly lastReviewedSha: string | null;
  readonly incrementalScope?: boolean;
  readonly sameReviewedSha: boolean;
  readonly incrementalDiff: string | null;
  readonly incrementalChangedFiles?: readonly string[];
  readonly repoRoot?: string | null;
  readonly priorFindings: readonly PriorFindingContext[];
  readonly priorNonBlockers: readonly PriorFindingContext[];
  readonly reservedFindingIds?: ReadonlySet<string>;
  readonly overruledIds: ReadonlySet<string>;
  readonly marginLines?: number;
}

export type ConvergenceDowngradeReason =
  | "promoted_non_blocker"
  | "no_incremental_diff"
  | "untouched_file"
  | "outside_incremental_hunk";

export interface DowngradedFindingNote {
  readonly id: string;
  readonly reason: ConvergenceDowngradeReason;
}

export interface ConvergenceFreezeResult {
  readonly conclusion: ReviewerConclusion;
  readonly downgraded: readonly DowngradedFindingNote[];
  readonly rekeyedIds: readonly { readonly from: string; readonly to: string }[];
}

type FindingPathResolution =
  | { readonly status: "empty" }
  | { readonly status: "relative"; readonly path: string }
  | { readonly status: "unresolvable_absolute" };

const DOWNGRADE_REASON_TEXT: Readonly<Record<ConvergenceDowngradeReason, string>> = {
  promoted_non_blocker: "prior non-blocker cannot escalate to blocker on re-review",
  no_incremental_diff: "no incremental diff on re-review",
  untouched_file: "file untouched in incremental diff",
  outside_incremental_hunk: "line outside incremental diff hunks",
};

const normalizeComparePath = (p: string | null): string =>
  p ? p.replace(/^\/+/, "").replace(/\\/g, "/").trim() : "";

const isBinaryDiffSection = (section: string): boolean =>
  /^(?:Binary files .+ differ|GIT binary patch)\r?$/m.test(section);

const rawBlobKey = (e: RawDiffEntry): string =>
  `${e.oldMode}|${e.newMode}|${e.oldBlob}|${e.newBlob}|${e.status}`;

const rawMetaKey = (e: RawDiffEntry): string => `${e.oldMode}|${e.newMode}|${e.status}`;

function isSameFindingSubject(finding: ReviewerFinding, overruled: OverruledFindingContext): boolean {
  const fFile = normalizeComparePath(finding.file);
  const oFile = normalizeComparePath(overruled.file);
  if (fFile && oFile && fFile === oFile) return true;
  return finding.claim.trim().toLowerCase() === overruled.claim.trim().toLowerCase();
}

function isUnchangedOverruledDuplicate(finding: ReviewerFinding, overruled: OverruledFindingContext): boolean {
  return (
    normalizeComparePath(finding.file) === normalizeComparePath(overruled.file) &&
    finding.line === overruled.line &&
    finding.claim.trim().toLowerCase() === overruled.claim.trim().toLowerCase()
  );
}

function buildRestoredPriorBlocker(b: PriorFindingContext): ReviewerFinding {
  return {
    id: b.id,
    severity: "blocker",
    file: b.file,
    line: b.line,
    claim: b.claim,
    evidence: b.rulingReason
      ? `Outstanding prior blocker (${b.status ?? "open"}): ${b.rulingReason}`
      : `Outstanding prior blocker (${b.status ?? "open"}) not listed in resolved_prior_ids.`,
    repro: null,
    acceptance_criteria: b.acceptanceCriteria ?? "Resolve the prior blocker and add a regression test.",
    prior_id: b.id,
  };
}

export function validateReviewerConclusionSemantics(
  raw: unknown,
  expectedHeadSha: string,
): ReviewerConclusionCheckResult {
  const checked = validateReviewerConclusion(raw);
  if (!checked.ok) {
    return { ok: false, errors: checked.issues.map((i) => `${i.path}: ${i.message}`) };
  }
  const conclusion = checked.value;
  const errors: string[] = [];
  if (conclusion.head_sha.toLowerCase() !== expectedHeadSha.toLowerCase()) {
    errors.push(`head_sha mismatch: expected "${expectedHeadSha}", got "${conclusion.head_sha}"`);
  }
  validateBlockerVerdictConsistency(errors, conclusion.verdict, "verdict", "BLOCK", "PASS", conclusion.findings, {
    criteriaSuffix: " (pass condition, all affected sibling entry points, and required regression tests)",
  });
  return errors.length > 0 ? { ok: false, errors } : { ok: true, conclusion };
}

function extractDiffSectionPath(section: string): string | null {
  const lines = section.split("\n", 8).map((l) => l.replace(/\r$/, ""));
  let minusPath: string | null = null;
  for (const line of lines) {
    if (line.startsWith("+++ b/")) return line.slice(6).trim();
    if (line.startsWith('+++ "b/') && line.endsWith('"')) return line.slice(7, -1);
    if (line.startsWith("rename to ")) return line.slice(10).trim();
    if (line.startsWith("--- a/")) minusPath = line.slice(6).trim();
    if (line.startsWith('--- "a/') && line.endsWith('"')) minusPath = line.slice(7, -1);
  }
  if (minusPath) return minusPath;
  const m = /^diff --git (?:"a\/(.+?)"|a\/(.+?)) (?:"b\/(.+?)"|b\/(.+))$/.exec(lines[0] ?? "");
  return m?.[3] ?? m?.[4] ?? m?.[1] ?? m?.[2] ?? null;
}

function splitDiffSections(rawDiff: string): string[] {
  return rawDiff && rawDiff.includes("diff --git ")
    ? rawDiff.split(/(?=^diff --git )/m).filter((s) => s.length > 0)
    : [];
}

export function normalizeSourceDiffSections(rawDiff: string): ReadonlyMap<string, string> {
  const out = new Map<string, string>();
  for (const section of splitDiffSections(rawDiff)) {
    const normPath = normalizeComparePath(extractDiffSectionPath(section));
    if (!normPath || isGeneratedArtifactPath(normPath)) continue;
    const keptLines: string[] = [];
    for (const line of section.split("\n")) {
      const noCr = line.replace(/\r$/, "");
      if (/^index [0-9a-f]+\.\.[0-9a-f]+(?: \d+)?$/.test(noCr)) continue;
      keptLines.push(/^@@ -\d+(?:,\d+)? \+\d+(?:,\d+)? @@/.test(noCr) ? "@@" : line);
    }
    out.set(normPath, keptLines.join("\n"));
  }
  return out;
}

function partitionRawEntries(entries: readonly RawDiffEntry[]) {
  const source = new Map<string, RawDiffEntry>();
  const gen = new Map<string, RawDiffEntry>();
  for (const e of entries) {
    const p = normalizeComparePath(e.path);
    (isGeneratedArtifactPath(p) ? gen : source).set(p, e);
  }
  return { source, gen };
}

export function canCarryForwardCleanSync(input: CleanSyncCheckInput): CleanSyncCheckResult {
  if (input.currRaw.length === 0) return { ok: false, reason: "empty_current_diff", sourceFileCount: 0 };

  const prev = partitionRawEntries(input.prevRaw);
  const curr = partitionRawEntries(input.currRaw);
  const upstreamPaths = new Set(input.upstreamRaw.map((e) => normalizeComparePath(e.path)));
  const binaryNorm = new Set(Array.from(input.binaryPaths, normalizeComparePath));
  const sc = curr.source.size;

  if (prev.source.size !== sc) return { ok: false, reason: "source_file_set_changed", sourceFileCount: sc };

  if (sc === 0) {
    if (prev.gen.size !== curr.gen.size) return { ok: false, reason: "generated_only_set_changed", sourceFileCount: 0 };
    for (const [p, currEntry] of curr.gen) {
      const prevEntry = prev.gen.get(p);
      if (!prevEntry || rawBlobKey(prevEntry) !== rawBlobKey(currEntry)) {
        return { ok: false, reason: "generated_only_blob_changed", sourceFileCount: 0 };
      }
    }
    return { ok: true, reason: "clean_sync_identical_generated_blobs", sourceFileCount: 0 };
  }

  const prevSections = normalizeSourceDiffSections(input.prevUnifiedDiff);
  const currSections = normalizeSourceDiffSections(input.currUnifiedDiff);

  for (const [p, currEntry] of curr.source) {
    const prevEntry = prev.source.get(p);
    if (!prevEntry || rawMetaKey(prevEntry) !== rawMetaKey(currEntry)) {
      return { ok: false, reason: `source_mode_or_status_changed:${p}`, sourceFileCount: sc };
    }
    const prevSec = prevSections.get(p);
    const currSec = currSections.get(p);
    const isBinary =
      binaryNorm.has(p) ||
      (prevSec !== undefined && isBinaryDiffSection(prevSec)) ||
      (currSec !== undefined && isBinaryDiffSection(currSec));
    if (isBinary) {
      if (rawBlobKey(prevEntry) !== rawBlobKey(currEntry)) {
        return { ok: false, reason: `binary_blob_changed:${p}`, sourceFileCount: sc };
      }
    } else if (prevSec === undefined || currSec === undefined) {
      if (rawBlobKey(prevEntry) !== rawBlobKey(currEntry)) {
        return { ok: false, reason: `source_diff_missing:${p}`, sourceFileCount: sc };
      }
    } else if (prevSec !== currSec) {
      return { ok: false, reason: `source_patch_changed:${p}`, sourceFileCount: sc };
    }
  }

  for (const [label, left, right] of [
    ["unexpected_generated_change", curr.gen, prev.gen],
    ["unexpected_generated_removal", prev.gen, curr.gen],
  ] as const) {
    for (const [p, entry] of left) {
      const other = right.get(p);
      if ((!other || rawBlobKey(other) !== rawBlobKey(entry)) && !upstreamPaths.has(p)) {
        return { ok: false, reason: `${label}:${p}`, sourceFileCount: sc };
      }
    }
  }
  return { ok: true, reason: "clean_sync_identical_source_diff", sourceFileCount: sc };
}

export function evaluateMergeTreeCleanSync(input: MergeTreeCleanSyncInput): CleanSyncCheckResult {
  if (input.currRaw.length === 0) return { ok: false, reason: "empty_current_diff", sourceFileCount: 0 };

  const prev = partitionRawEntries(input.prevRaw);
  const curr = partitionRawEntries(input.currRaw);
  const postMerge = partitionRawEntries(input.postMergeDiffRaw);
  const upstreamPaths = new Set(input.upstreamRaw.map((e) => normalizeComparePath(e.path)));
  const sc = curr.source.size;

  if (sc === 0 || prev.source.size === 0) {
    return { ok: false, reason: "generated_only_requires_blob_check", sourceFileCount: sc };
  }

  for (const rawPath of input.conflictedPaths) {
    const p = normalizeComparePath(rawPath);
    if (p && !isGeneratedArtifactPath(p)) {
      return { ok: false, reason: `merge_tree_source_conflict:${p}`, sourceFileCount: sc };
    }
  }

  for (const [p] of postMerge.source) {
    return { ok: false, reason: `post_merge_source_changed:${p}`, sourceFileCount: sc };
  }

  for (const [p] of postMerge.gen) {
    if (!upstreamPaths.has(p)) {
      return { ok: false, reason: `unexpected_generated_change:${p}`, sourceFileCount: sc };
    }
  }

  for (const [label, left, right] of [
    ["unexpected_generated_change", curr.gen, prev.gen],
    ["unexpected_generated_removal", prev.gen, curr.gen],
  ] as const) {
    for (const [p, entry] of left) {
      const other = right.get(p);
      if ((!other || rawBlobKey(other) !== rawBlobKey(entry)) && !upstreamPaths.has(p)) {
        return { ok: false, reason: `${label}:${p}`, sourceFileCount: sc };
      }
    }
  }

  return { ok: true, reason: "clean_sync_merge_tree_identical", sourceFileCount: sc };
}

export function filterAlreadyOverruledFindings(
  conclusion: ReviewerConclusion,
  overruledIds: ReadonlySet<string>,
  priorOpenBlockers: readonly PriorFindingContext[] = [],
  options?: {
    readonly sameReviewedSha?: boolean;
    readonly overruledById?: ReadonlyMap<string, OverruledFindingContext>;
  },
): FilterOverruledResult {
  const resolvedSet = new Set(conclusion.resolved_prior_ids);
  const unresolvedUpheldById = new Map(
    priorOpenBlockers
      .filter(
        (b) =>
          b.severity === "blocker" &&
          b.status === "upheld" &&
          !overruledIds.has(b.id) &&
          !resolvedSet.has(b.id),
      )
      .map((b) => [b.id, b]),
  );

  if ((overruledIds.size === 0 && unresolvedUpheldById.size === 0) || conclusion.findings.length === 0) {
    return { conclusion, ignoredOverruledIds: [] };
  }

  const sameReviewedSha = options?.sameReviewedSha === true;
  const overruledById = options?.overruledById;
  const kept: ReviewerFinding[] = [];
  const ignoredIds: string[] = [];
  let restoredUpheldSeverity = false;

  for (const f of conclusion.findings) {
    if (overruledIds.has(f.id)) {
      const priorOverruled = overruledById?.get(f.id);
      if (!priorOverruled || f.prior_id === f.id || isSameFindingSubject(f, priorOverruled)) {
        ignoredIds.push(f.id);
        continue;
      }
    }
    if (sameReviewedSha && f.prior_id && overruledIds.has(f.prior_id)) {
      const priorOverruled = overruledById?.get(f.prior_id);
      if (priorOverruled && isUnchangedOverruledDuplicate(f, priorOverruled)) {
        ignoredIds.push(f.prior_id);
        continue;
      }
    }
    if (f.severity !== "blocker" && unresolvedUpheldById.has(f.id)) {
      const upheldPrior = unresolvedUpheldById.get(f.id)!;
      restoredUpheldSeverity = true;
      kept.push({
        ...f,
        severity: "blocker",
        acceptance_criteria:
          typeof f.acceptance_criteria === "string" && f.acceptance_criteria.trim().length > 0
            ? f.acceptance_criteria
            : (upheldPrior.acceptanceCriteria ?? "Resolve the upheld blocker and add a regression test."),
      });
      continue;
    }
    kept.push(f);
  }

  if (ignoredIds.length === 0 && !restoredUpheldSeverity) return { conclusion, ignoredOverruledIds: [] };

  const effectiveFindings = restoreUnresolvedBlockers(
    kept,
    priorOpenBlockers,
    resolvedSet,
    overruledIds,
    ignoredIds.length > 0,
    false,
    buildRestoredPriorBlocker,
  );
  const summarySuffix =
    ignoredIds.length > 0
      ? ` [ignored ${ignoredIds.length} already-overruled finding(s): ${ignoredIds.join(", ")}]`
      : "";
  return {
    conclusion: {
      ...conclusion,
      verdict: effectiveFindings.some((f) => f.severity === "blocker") ? "BLOCK" : "PASS",
      findings: effectiveFindings,
      summary: `${conclusion.summary}${summarySuffix}`,
    },
    ignoredOverruledIds: ignoredIds,
  };
}

export function parseUnifiedDiffChangedRanges(
  rawDiff: string,
  marginLines = 15,
): ReadonlyMap<string, readonly LineRange[]> {
  const out = new Map<string, LineRange[]>();
  for (const section of splitDiffSections(rawDiff)) {
    const normPath = normalizeComparePath(extractDiffSectionPath(section));
    if (!normPath) continue;
    const ranges = out.get(normPath) ?? [];
    let foundHunk = false;
    const isDeleted = /^\+\+\+ \/dev\/null\r?$/m.test(section);
    for (const line of section.split("\n")) {
      const m = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(line.replace(/\r$/, ""));
      if (!m) continue;
      foundHunk = true;
      const newStart = Number.parseInt(m[1]!, 10);
      const newCount = m[2] !== undefined ? Number.parseInt(m[2], 10) : 1;
      ranges.push({
        start: Math.max(1, newStart - marginLines),
        end: newStart + Math.max(newCount, 1) - 1 + marginLines,
      });
    }
    if (!foundHunk || isDeleted) ranges.push({ start: 1, end: Number.MAX_SAFE_INTEGER });
    out.set(normPath, ranges);
  }
  return out;
}

const stripLeadingDotSlash = (p: string): string => p.replace(/^(?:\.\/)+/, "");
const isAbsoluteFilePath = (p: string): boolean => p.startsWith("/") || /^[a-zA-Z]:\//.test(p);

export function resolveFindingPathForDiff(filePath: string | null, repoRoot?: string | null): FindingPathResolution {
  if (!filePath) return { status: "empty" };
  const slashNorm = filePath.trim().replace(/\\/g, "/");
  if (!slashNorm) return { status: "empty" };

  if (isAbsoluteFilePath(slashNorm)) {
    if (repoRoot?.trim()) {
      const rootNorm = repoRoot.trim().replace(/\\/g, "/").replace(/\/+$/, "");
      const isWinPath = /^[a-zA-Z]:\//.test(rootNorm);
      const cmpPath = isWinPath ? slashNorm.toLowerCase() : slashNorm;
      const cmpRoot = isWinPath ? rootNorm.toLowerCase() : rootNorm;
      if (cmpPath.startsWith(`${cmpRoot}/`)) {
        const rel = stripLeadingDotSlash(slashNorm.slice(rootNorm.length + 1));
        return rel ? { status: "relative", path: rel } : { status: "empty" };
      }
    }
    return { status: "unresolvable_absolute" };
  }
  const rel = stripLeadingDotSlash(slashNorm);
  return rel ? { status: "relative", path: rel } : { status: "empty" };
}

export function hydratePriorBlockerAcceptanceCriteria(
  raw: unknown,
  priorOpenBlockers: readonly PriorFindingContext[],
): unknown {
  return hydrateBlockerAcceptanceCriteria(raw, priorOpenBlockers);
}

export function enforceRoundConvergenceFreeze(
  conclusion: ReviewerConclusion,
  input: ConvergenceFreezeInput,
): ConvergenceFreezeResult {
  if ((!input.incrementalScope && input.round < 2) || !input.lastReviewedSha || conclusion.findings.length === 0) {
    return { conclusion, downgraded: [], rekeyedIds: [] };
  }

  const activePriorBlockerIds = new Set(
    input.priorFindings.filter((b) => b.severity === "blocker" && !input.overruledIds.has(b.id)).map((b) => b.id),
  );
  const reservedIds = new Set<string>(input.reservedFindingIds ?? []);
  for (const nb of input.priorNonBlockers) reservedIds.add(nb.id);
  for (const ov of input.overruledIds) reservedIds.add(ov);

  const normalizedChangedFiles = (input.incrementalChangedFiles ?? []).map(normalizeComparePath).filter(Boolean);
  const hasRawIncrementalDiff = !input.sameReviewedSha && Boolean(input.incrementalDiff?.trim());
  const hasIncrementalChanges = !input.sameReviewedSha && (hasRawIncrementalDiff || normalizedChangedFiles.length > 0);

  let touchedRanges: Map<string, readonly LineRange[]> | null = null;
  let skipLocationDowngrades = false;
  if (hasIncrementalChanges) {
    const parsed = hasRawIncrementalDiff
      ? parseUnifiedDiffChangedRanges(input.incrementalDiff!, input.marginLines ?? 15)
      : new Map<string, readonly LineRange[]>();
    if (parsed.size === 0) {
      skipLocationDowngrades = true;
    } else {
      touchedRanges = new Map(parsed);
      for (const changedPath of normalizedChangedFiles) {
        if (!touchedRanges.has(changedPath)) {
          touchedRanges.set(changedPath, [{ start: 1, end: Number.MAX_SAFE_INTEGER }]);
        }
      }
    }
  }

  const checkLocationReason = (
    file: string | null,
    line: number | null,
  ): "untouched_file" | "outside_incremental_hunk" | null => {
    if (skipLocationDowngrades || !touchedRanges || file === null) return null;
    const resolvedPath = resolveFindingPathForDiff(file, input.repoRoot);
    if (resolvedPath.status !== "relative") return null;
    const fileRanges = touchedRanges.get(resolvedPath.path);
    if (!fileRanges) return "untouched_file";
    if (line !== null && !fileRanges.some((r) => line >= r.start && line <= r.end)) return "outside_incremental_hunk";
    return null;
  };

  const { nextFindings, downgraded, rekeyedIds } = runConvergenceFreezeCore<
    ReviewerFinding,
    PriorFindingContext,
    ConvergenceDowngradeReason
  >({
    round: input.round,
    findings: conclusion.findings,
    activePriorBlockerIds,
    priorNonBlockers: input.priorNonBlockers,
    reservedIds,
    classifyPromoted: (f, prior) =>
      !hasIncrementalChanges || checkLocationReason(f.file ?? prior.file ?? null, f.line ?? prior.line ?? null) !== null
        ? "promoted_non_blocker"
        : null,
    classifyNew: (f) => (!hasIncrementalChanges ? "no_incremental_diff" : checkLocationReason(f.file, f.line)),
    applyDowngrade: (f, reason) => ({
      ...f,
      severity: "major",
      evidence: `${f.evidence} [downgraded: ${DOWNGRADE_REASON_TEXT[reason]}]`,
    }),
    withId: (f, id) => ({ ...f, id }),
  });

  if (downgraded.length === 0 && rekeyedIds.length === 0) return { conclusion, downgraded: [], rekeyedIds: [] };

  const effectiveFindings = restoreUnresolvedBlockers(
    nextFindings,
    input.priorFindings,
    new Set(conclusion.resolved_prior_ids),
    input.overruledIds,
    downgraded.length > 0,
    false,
    buildRestoredPriorBlocker,
  );
  const downgradeSummary = downgraded.map((d) => `${d.id}(${d.reason})`).join(", ");
  const summarySuffix =
    downgraded.length > 0
      ? ` [downgraded ${downgraded.length} out-of-scope R${input.round} blocker(s): ${downgradeSummary}]`
      : "";
  return {
    conclusion: {
      ...conclusion,
      verdict: effectiveFindings.some((f) => f.severity === "blocker") ? "BLOCK" : "PASS",
      findings: effectiveFindings,
      summary: `${conclusion.summary}${summarySuffix}`,
    },
    downgraded,
    rekeyedIds,
  };
}

export function filterGeneratedUnifiedDiff(rawDiff: string): string {
  const trimmed = rawDiff.trim();
  if (!trimmed) return "";
  if (!trimmed.startsWith("diff --git ")) return rawDiff;
  const kept: string[] = [];
  const omitted: string[] = [];
  for (const section of splitDiffSections(rawDiff)) {
    const path = extractDiffSectionPath(section);
    if (path && isGeneratedArtifactPath(path)) omitted.push(path);
    else kept.push(section);
  }
  if (omitted.length === 0 || kept.length === 0) return rawDiff;
  return `${kept.join("").trimEnd()}\n# Omitted generated artifact diff(s): ${omitted.join(", ")}\n`;
}

export function buildReviewerSpec(input: ReviewerSpecInput): string {
  const isReReview = input.round >= 2 && Boolean(input.lastReviewedSha);
  const isIncrementalFollowUp = !isReReview && input.incrementalScope === true && Boolean(input.lastReviewedSha);
  const useIncrementalScope = isReReview || isIncrementalFollowUp;
  const lines = appendSpecMetaHeader(input.template, "## Review Task Metadata", [
    `- case_id: \`${input.caseId}\``,
    `- round: \`${input.round}\``,
    `- base_sha: \`${input.baseSha}\``,
    `- head_sha: \`${input.headSha}\``,
    ...(input.lastReviewedSha ? [`- last_reviewed_sha: \`${input.lastReviewedSha}\``] : []),
    `- conclusion_path: \`${input.conclusionPath}\``,
    ...(input.approvedPlanPath ? [`- approved_plan_path: \`${input.approvedPlanPath}\``] : []),
  ]);

  if (!useIncrementalScope && input.planAdvisoryWatchpoints && input.planAdvisoryWatchpoints.length > 0) {
    lines.push(
      "",
      "## Plan Advisory Watchpoints (Non-Binding)",
      "The following items remained open when pre-coding plan review soft-landed at its round cap. Inspect them only as hints against the actual diff; apply the normal Blocker Admission Gate with concrete code evidence and NEVER block solely because a watchpoint was raised during planning:",
    );
    for (const w of input.planAdvisoryWatchpoints) {
      lines.push(`- [${w.id}]${w.section ? ` \`${w.section}\`` : ""}: ${w.claim}`);
      if (w.acceptanceCriteria?.trim()) lines.push(`  - expected_check: ${w.acceptanceCriteria.trim()}`);
    }
  }

  if (useIncrementalScope) {
    if (isReReview) {
      lines.push(
        "",
        `## Re-Review Mode (Round ${input.round} — Strict Checklist)`,
        "- Verify ONLY the listed prior open/upheld blockers against their `acceptance_criteria` and the incremental diff below.",
        "- Do NOT re-scan `base_sha..head_sha` or untouched files/hunks.",
        "- Do NOT promote prior `major`/`minor` findings to `blocker` unless the incremental diff materially worsened them (in which case report them under a NEW finding ID anchored at the incremental line).",
        "- If the incremental diff introduces a real regression (including breaking an untouched caller), anchor `file`/`line` at the incremental-diff line that introduced it and cite affected callers in `evidence` and `acceptance_criteria`.",
        "- Out-of-scope new blockers and promoted prior non-blockers are automatically downgraded to `major` by OwlGate.",
      );
    } else {
      lines.push(
        "",
        `## Incremental Follow-Up Review (Since \`${input.lastReviewedSha!.slice(0, 7)}\`)`,
        "- This branch already passed review at `last_reviewed_sha`; review EVERY incremental hunk below in full because these new changes or conflict resolutions have not been reviewed yet.",
        "- Report every genuine blocker introduced by the incremental changes (including breaking an untouched caller: anchor `file`/`line` at the incremental-diff line that introduced it and cite affected callers in `evidence` and `acceptance_criteria`).",
        "- Do NOT re-scan untouched files or unchanged hunks from `base_sha..last_reviewed_sha` that already passed review.",
        "- Out-of-scope blockers targeting untouched files or lines outside the incremental hunks are automatically downgraded to `major` by OwlGate.",
      );
    }
    if (input.reservedFindingIds && input.reservedFindingIds.length > 0) {
      lines.push(
        "",
        "## Reserved Finding IDs (Do Not Reuse for New Findings)",
        `These IDs already exist on this case (including resolved, non-blocking, and overruled findings): ${input.reservedFindingIds.map((id) => `\`${id}\``).join(", ")}. Assign a fresh ID not in this list for any new finding.`,
      );
    }
    const incFiles =
      input.incrementalChangedFiles && input.incrementalChangedFiles.length > 0
        ? input.incrementalChangedFiles
        : input.incrementalDiff
          ? Array.from(parseUnifiedDiffChangedRanges(input.incrementalDiff, 0).keys())
          : [];
    lines.push(
      "",
      "## Incremental Changed Files",
      ...(incFiles.length === 0
        ? ["- (none — same commit or empty incremental diff)"]
        : incFiles.map((f) => `- \`${f}\``)),
    );
  } else {
    lines.push(
      "",
      "## Changed Files",
      ...(input.changedFiles.length === 0 ? ["- (none)"] : input.changedFiles.map((f) => `- \`${f}\``)),
    );
  }

  if (input.priorFindings && input.priorFindings.length > 0) {
    lines.push("", "## Prior Round Open Findings (Re-Review)");
    for (const f of input.priorFindings) {
      const statusTag = f.status === "upheld" ? ", upheld by Oracle" : "";
      const rulingNote = f.rulingReason ? ` — Oracle ruling: ${f.rulingReason}` : "";
      const loc = formatFindingLoc(f.file, f.line);
      lines.push(`- [${f.id}] (${f.severity}${statusTag}) \`${loc}\`: ${f.claim}${rulingNote}`);
      if (f.acceptanceCriteria?.trim()) lines.push(`  - acceptance_criteria: ${f.acceptanceCriteria.trim()}`);
    }
  }

  if (input.overruledFindings && input.overruledFindings.length > 0) {
    const scopeNote = input.lastReviewedSha
      ? "unless the new incremental diff introduces a materially new regression"
      : "unless this commit introduces a materially new regression";
    lines.push(
      "",
      "## Oracle Overruled Findings (Do Not Re-Raise)",
      `The following findings were already arbitrated and ruled non-blocking (\`overruled\`) by Oracle on this branch against the same base commit. Do NOT re-raise them ${scopeNote}:`,
      ...input.overruledFindings.map((f) => {
        const rulingNote = f.rulingReason ? ` — Oracle ruling: ${f.rulingReason}` : "";
        return `- [${f.id}] (${f.severity}) \`${formatFindingLoc(f.file, f.line)}\`: ${f.claim}${rulingNote}`;
      }),
    );
  }

  if (!useIncrementalScope && input.initialDiff?.trim()) {
    const filtered = filterGeneratedUnifiedDiff(input.initialDiff);
    const title = `## Diff (\`${input.baseSha.slice(0, 7)}..${input.headSha.slice(0, 7)}\`)`;
    lines.push(
      "",
      title,
      ...(filtered.length <= 16_000
        ? ["<<<UNTRUSTED_DIFF>>>", "```diff", filtered, "```", "<<<END_UNTRUSTED_DIFF>>>"]
        : [
            `Filtered source diff exceeds 16,000 characters (${filtered.length} chars); inspect changed source files directly via \`git diff ${input.baseSha}..${input.headSha}\`.`,
          ]),
    );
  }

  if (input.incrementalDiff?.trim()) {
    const filtered = filterGeneratedUnifiedDiff(input.incrementalDiff);
    const diffHint = `git diff ${input.lastReviewedSha ?? input.baseSha}..${input.headSha}`;
    const trimmed =
      filtered.length > 16_000
        ? `${filtered.slice(0, 16_000)}\n... (truncated; run \`${diffHint}\` for full changes)`
        : filtered;
    lines.push(
      "",
      "## Incremental Diff Since Last Reviewed Commit",
      "<<<UNTRUSTED_DIFF>>>",
      "```diff",
      trimmed,
      "```",
      "<<<END_UNTRUSTED_DIFF>>>",
    );
  }

  appendRetryErrorsSection(lines, input.retryErrors, "## Previous Conclusion Format Errors (Fix and Re-Write)");
  appendJsonFormatSection(
    lines,
    `Write a single valid JSON object to \`${input.conclusionPath}\` (do NOT modify any repository files):`,
    {
      verdict: "PASS | BLOCK",
      head_sha: input.headSha,
      summary: "One-sentence verdict summary",
      findings: [
        {
          id: "F1",
          severity: "blocker | major | minor",
          file: "src/example.ts",
          line: 42,
          claim: "What the defect is",
          evidence: "Why it is broken",
          repro: null,
          acceptance_criteria:
            "Exact pass condition, all sibling entry points to update, and required regression test(s) (REQUIRED non-empty for blocker; null allowed for major/minor)",
          prior_id: null,
        },
      ],
      resolved_prior_ids: [],
    },
    `Rules: \`verdict\` MUST be \`BLOCK\` iff at least one finding has \`severity: "blocker"\`; if only \`major\`/\`minor\` or empty findings, \`verdict\` MUST be \`PASS\`. Every \`blocker\` MUST provide non-empty \`acceptance_criteria\`. \`file\` MUST be a repository-relative path (e.g. \`src/example.ts\`, no leading \`./\` or absolute path) or \`null\`. \`head_sha\` MUST equal \`${input.headSha}\`.`,
  );
  return `${lines.join("\n")}\n`;
}

export * from "./oracle-roles.js";

export function formatFindingsForDisplay(findings: readonly ReviewerFinding[]): string {
  if (findings.length === 0) return "No findings.";
  const blockers = findings.filter((f) => f.severity === "blocker");
  const nonBlockers = findings.filter((f) => f.severity !== "blocker");
  const formatDetailed = (f: ReviewerFinding, includeCriteria: boolean): string => {
    const criteria =
      includeCriteria && f.acceptance_criteria?.trim() ? `\n    acceptance_criteria: ${f.acceptance_criteria.trim()}` : "";
    const repro = f.repro ? `\n    repro: ${f.repro}` : "";
    return `  - [${f.id}] (${f.severity}) ${formatFindingLoc(f.file, f.line)}: ${f.claim}\n    evidence: ${f.evidence}${criteria}${repro}`;
  };

  if (blockers.length > 0) {
    return [
      "Blockers (must fix — satisfy acceptance_criteria and add regression tests):",
      ...blockers.map((f) => formatDetailed(f, true)),
      ...(nonBlockers.length > 0
        ? [
            "",
            "Non-blocking notes (major/minor — DO NOT modify in this fix commit; extra edits widen the incremental diff and can trigger extra review rounds):",
            ...nonBlockers.map((f) => `  - [${f.id}] (${f.severity}) ${formatFindingLoc(f.file, f.line)}: ${f.claim}`),
          ]
        : []),
    ].join("\n");
  }
  return findings.map((f) => formatDetailed(f, false)).join("\n");
}
