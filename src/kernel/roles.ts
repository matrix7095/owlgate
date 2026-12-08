import {
  validateReviewerConclusion,
  type ReviewerConclusion,
  type ReviewerFinding,
} from "../contracts/index.js";
import { isGeneratedArtifactPath } from "./policy.js";

export interface ReviewerConclusionValidation {
  readonly ok: true;
  readonly conclusion: ReviewerConclusion;
}

export interface ReviewerConclusionInvalid {
  readonly ok: false;
  readonly errors: readonly string[];
}

export type ReviewerConclusionCheckResult =
  | ReviewerConclusionValidation
  | ReviewerConclusionInvalid;

export function validateReviewerConclusionSemantics(
  raw: unknown,
  expectedHeadSha: string,
): ReviewerConclusionCheckResult {
  const checked = validateReviewerConclusion(raw);
  if (!checked.ok) {
    return {
      ok: false,
      errors: checked.issues.map((i) => `${i.path}: ${i.message}`),
    };
  }

  const conclusion = checked.value;
  const errors: string[] = [];

  if (conclusion.head_sha.toLowerCase() !== expectedHeadSha.toLowerCase()) {
    errors.push(
      `head_sha mismatch: expected "${expectedHeadSha}", got "${conclusion.head_sha}"`,
    );
  }

  const hasBlocker = conclusion.findings.some((f) => f.severity === "blocker");
  if (conclusion.verdict === "BLOCK" && !hasBlocker) {
    errors.push(
      'verdict is "BLOCK" but no finding has severity "blocker"; findings with only major/minor must return "PASS"',
    );
  }
  if (conclusion.verdict === "PASS" && hasBlocker) {
    errors.push(
      'verdict is "PASS" but findings contain severity "blocker"; blocker findings must return "BLOCK"',
    );
  }

  for (const f of conclusion.findings) {
    if (
      f.severity === "blocker" &&
      (typeof f.acceptance_criteria !== "string" || f.acceptance_criteria.trim().length === 0)
    ) {
      errors.push(
        `finding "${f.id}" has severity "blocker" and must include non-empty "acceptance_criteria" (pass condition, all affected sibling entry points, and required regression tests)`,
      );
    }
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }
  return { ok: true, conclusion };
}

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

function normalizeComparePath(p: string | null): string {
  return p ? p.replace(/^\/+/, "").replace(/\\/g, "/").trim() : "";
}

function isSameFindingSubject(
  finding: ReviewerFinding,
  overruled: OverruledFindingContext,
): boolean {
  const fFile = normalizeComparePath(finding.file);
  const oFile = normalizeComparePath(overruled.file);
  if (fFile && oFile && fFile === oFile) return true;
  return finding.claim.trim().toLowerCase() === overruled.claim.trim().toLowerCase();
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

function isBinaryDiffSection(section: string): boolean {
  return /^(?:Binary files .+ differ|GIT binary patch)\r?$/m.test(section);
}

/**
 * Normalize a unified diff into per-file sections keyed by normalized path, stripping ONLY
 * git `index ...` metadata lines and `@@ ... @@` hunk line-number headers while preserving
 * EVERY added, removed, and context line byte-for-byte (including all whitespace & indentation).
 * Generated artifact sections are skipped so callers compare only non-generated source patches.
 */
export function normalizeSourceDiffSections(rawDiff: string): ReadonlyMap<string, string> {
  const out = new Map<string, string>();
  if (!rawDiff || !rawDiff.includes("diff --git ")) return out;

  const sections = rawDiff.split(/(?=^diff --git )/m).filter((s) => s.length > 0);
  for (const section of sections) {
    const path = extractDiffSectionPath(section);
    if (!path) continue;
    const normPath = normalizeComparePath(path);
    if (!normPath || isGeneratedArtifactPath(normPath)) continue;

    const lines = section.split("\n");
    const keptLines: string[] = [];
    for (const line of lines) {
      const noCr = line.replace(/\r$/, "");
      if (/^index [0-9a-f]+\.\.[0-9a-f]+(?: \d+)?$/.test(noCr)) continue;
      if (/^@@ -\d+(?:,\d+)? \+\d+(?:,\d+)? @@/.test(noCr)) {
        keptLines.push("@@");
        continue;
      }
      keptLines.push(line);
    }
    out.set(normPath, keptLines.join("\n"));
  }
  return out;
}

function rawBlobKey(e: RawDiffEntry): string {
  return `${e.oldMode}|${e.newMode}|${e.oldBlob}|${e.newBlob}|${e.status}`;
}

function rawMetaKey(e: RawDiffEntry): string {
  return `${e.oldMode}|${e.newMode}|${e.status}`;
}

/**
 * Pure fail-closed check (INV-16) for carrying forward a prior `PASS` across a clean
 * merge/rebase/amend:
 * - Non-generated source file sets, modes, and statuses must match 1:1.
 * - Binary non-generated files must have identical old/new blob hashes.
 * - Text non-generated files must have byte-identical whitespace-sensitive normalized diffs.
 * - Generated artifacts may change only if upstream (`prevBase..newBase`) also changed that
 *   same artifact (legitimate rebuild); generated-only PRs require exact raw equality.
 */
export function canCarryForwardCleanSync(input: CleanSyncCheckInput): CleanSyncCheckResult {
  if (input.currRaw.length === 0) {
    return { ok: false, reason: "empty_current_diff", sourceFileCount: 0 };
  }

  const prevMap = new Map<string, RawDiffEntry>();
  for (const e of input.prevRaw) prevMap.set(normalizeComparePath(e.path), e);
  const currMap = new Map<string, RawDiffEntry>();
  for (const e of input.currRaw) currMap.set(normalizeComparePath(e.path), e);
  const upstreamPaths = new Set(input.upstreamRaw.map((e) => normalizeComparePath(e.path)));
  const binaryNorm = new Set(Array.from(input.binaryPaths, (p) => normalizeComparePath(p)));

  const prevSource = new Map<string, RawDiffEntry>();
  const currSource = new Map<string, RawDiffEntry>();
  const prevGen = new Map<string, RawDiffEntry>();
  const currGen = new Map<string, RawDiffEntry>();

  for (const [p, e] of prevMap) {
    if (isGeneratedArtifactPath(p)) prevGen.set(p, e);
    else prevSource.set(p, e);
  }
  for (const [p, e] of currMap) {
    if (isGeneratedArtifactPath(p)) currGen.set(p, e);
    else currSource.set(p, e);
  }

  if (prevSource.size !== currSource.size) {
    return { ok: false, reason: "source_file_set_changed", sourceFileCount: currSource.size };
  }

  if (currSource.size === 0) {
    if (prevGen.size !== currGen.size) {
      return { ok: false, reason: "generated_only_set_changed", sourceFileCount: 0 };
    }
    for (const [p, currEntry] of currGen) {
      const prevEntry = prevGen.get(p);
      if (!prevEntry || rawBlobKey(prevEntry) !== rawBlobKey(currEntry)) {
        return { ok: false, reason: "generated_only_blob_changed", sourceFileCount: 0 };
      }
    }
    return { ok: true, reason: "clean_sync_identical_generated_blobs", sourceFileCount: 0 };
  }

  const prevSections = normalizeSourceDiffSections(input.prevUnifiedDiff);
  const currSections = normalizeSourceDiffSections(input.currUnifiedDiff);

  for (const [p, currEntry] of currSource) {
    const prevEntry = prevSource.get(p);
    if (!prevEntry || rawMetaKey(prevEntry) !== rawMetaKey(currEntry)) {
      return { ok: false, reason: `source_mode_or_status_changed:${p}`, sourceFileCount: currSource.size };
    }
    const prevSec = prevSections.get(p);
    const currSec = currSections.get(p);
    const isBinary =
      binaryNorm.has(p) ||
      (prevSec !== undefined && isBinaryDiffSection(prevSec)) ||
      (currSec !== undefined && isBinaryDiffSection(currSec));
    if (isBinary) {
      if (rawBlobKey(prevEntry) !== rawBlobKey(currEntry)) {
        return { ok: false, reason: `binary_blob_changed:${p}`, sourceFileCount: currSource.size };
      }
      continue;
    }
    if (prevSec === undefined || currSec === undefined) {
      if (rawBlobKey(prevEntry) !== rawBlobKey(currEntry)) {
        return { ok: false, reason: `source_diff_missing:${p}`, sourceFileCount: currSource.size };
      }
      continue;
    }
    if (prevSec !== currSec) {
      return { ok: false, reason: `source_patch_changed:${p}`, sourceFileCount: currSource.size };
    }
  }

  for (const [p, currEntry] of currGen) {
    const prevEntry = prevGen.get(p);
    if (prevEntry && rawBlobKey(prevEntry) === rawBlobKey(currEntry)) continue;
    if (!upstreamPaths.has(p)) {
      return { ok: false, reason: `unexpected_generated_change:${p}`, sourceFileCount: currSource.size };
    }
  }
  for (const [p, prevEntry] of prevGen) {
    const currEntry = currGen.get(p);
    if (currEntry && rawBlobKey(prevEntry) === rawBlobKey(currEntry)) continue;
    if (!upstreamPaths.has(p)) {
      return { ok: false, reason: `unexpected_generated_removal:${p}`, sourceFileCount: currSource.size };
    }
  }

  return { ok: true, reason: "clean_sync_identical_source_diff", sourceFileCount: currSource.size };
}

function isUnchangedOverruledDuplicate(
  finding: ReviewerFinding,
  overruled: OverruledFindingContext,
): boolean {
  return (
    normalizeComparePath(finding.file) === normalizeComparePath(overruled.file) &&
    finding.line === overruled.line &&
    finding.claim.trim().toLowerCase() === overruled.claim.trim().toLowerCase()
  );
}

/**
 * Enforce binding Oracle `overruled` rulings within a review case:
 * - Always strips exact re-emissions of an already-overruled finding ID.
 * - On a same-SHA retry (`sameReviewedSha === true`), also strips renamed duplicates
 *   whose `prior_id` references an overruled finding with identical file/line/claim.
 * - Preserves fresh finding IDs on new commits so genuine regressions are never discarded.
 * - Never lowers BLOCK -> PASS while any prior open/upheld blocker remains unresolved
 *   (including if the reviewer repeated it at a lower severity), and includes outstanding
 *   blockers in `findings` so the resulting conclusion stays semantically valid.
 */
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

  if (
    (overruledIds.size === 0 && unresolvedUpheldById.size === 0) ||
    conclusion.findings.length === 0
  ) {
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
      const isConfirmedMatch =
        !priorOverruled || f.prior_id === f.id || isSameFindingSubject(f, priorOverruled);
      if (isConfirmedMatch) {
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
            : (upheldPrior.acceptanceCriteria ??
              "Resolve the upheld blocker and add a regression test."),
      });
      continue;
    }
    kept.push(f);
  }

  if (ignoredIds.length === 0 && !restoredUpheldSeverity) {
    return { conclusion, ignoredOverruledIds: [] };
  }

  const keptBlockerIds = new Set(
    kept.filter((f) => f.severity === "blocker").map((f) => f.id),
  );
  const unresolvedPriorBlockers = priorOpenBlockers.filter(
    (b) =>
      b.severity === "blocker" &&
      !overruledIds.has(b.id) &&
      !resolvedSet.has(b.id) &&
      !keptBlockerIds.has(b.id),
  );
  let effectiveFindings: ReviewerFinding[] = [...kept];
  if (
    ignoredIds.length > 0 &&
    !effectiveFindings.some((f) => f.severity === "blocker") &&
    unresolvedPriorBlockers.length > 0
  ) {
    const unresolvedIds = new Set(unresolvedPriorBlockers.map((b) => b.id));
    effectiveFindings = effectiveFindings.filter((f) => !unresolvedIds.has(f.id));
    for (const b of unresolvedPriorBlockers) {
      effectiveFindings.push({
        id: b.id,
        severity: "blocker",
        file: b.file,
        line: b.line,
        claim: b.claim,
        evidence: b.rulingReason
          ? `Outstanding prior blocker (${b.status ?? "open"}): ${b.rulingReason}`
          : `Outstanding prior blocker (${b.status ?? "open"}) not listed in resolved_prior_ids.`,
        repro: null,
        acceptance_criteria:
          b.acceptanceCriteria ?? "Resolve the prior blocker and add a regression test.",
        prior_id: b.id,
      });
    }
  }
  const hasRemainingBlocker = effectiveFindings.some((f) => f.severity === "blocker");
  const summarySuffix =
    ignoredIds.length > 0
      ? ` [ignored ${ignoredIds.length} already-overruled finding(s): ${ignoredIds.join(", ")}]`
      : "";
  return {
    conclusion: {
      ...conclusion,
      verdict: hasRemainingBlocker ? "BLOCK" : "PASS",
      findings: effectiveFindings,
      summary: `${conclusion.summary}${summarySuffix}`,
    },
    ignoredOverruledIds: ignoredIds,
  };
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
  const header = lines[0] ?? "";
  const m = /^diff --git (?:"a\/(.+?)"|a\/(.+?)) (?:"b\/(.+?)"|b\/(.+))$/.exec(header);
  return m?.[3] ?? m?.[4] ?? m?.[1] ?? m?.[2] ?? null;
}

export interface LineRange {
  readonly start: number;
  readonly end: number;
}

/**
 * Parse a unified git diff (generated with `--no-ext-diff --no-textconv --no-color
 * --src-prefix=a/ --dst-prefix=b/` and `-c core.quotePath=false`) into per-file new-side
 * line ranges expanded by `marginLines`.
 *
 * shortcut: the fixed +-15-line hunk margin heuristic may downgrade an in-function
 * regression located >15 lines from an incremental hunk in a long function; tracked via
 * structured `convergence_downgrades` telemetry on each round.
 *
 * Binary diffs, deletions, and header-only sections mark the entire file as touched so
 * genuine file-level regressions on those changes are preserved.
 */
export function parseUnifiedDiffChangedRanges(
  rawDiff: string,
  marginLines = 15,
): ReadonlyMap<string, readonly LineRange[]> {
  const out = new Map<string, LineRange[]>();
  if (!rawDiff || !rawDiff.includes("diff --git ")) return out;

  const sections = rawDiff.split(/(?=^diff --git )/m).filter((s) => s.length > 0);
  for (const section of sections) {
    const path = extractDiffSectionPath(section);
    if (!path) continue;
    const normPath = normalizeComparePath(path);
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
      const start = Math.max(1, newStart - marginLines);
      const end = newStart + Math.max(newCount, 1) - 1 + marginLines;
      ranges.push({ start, end });
    }
    if (!foundHunk || isDeleted) {
      ranges.push({ start: 1, end: Number.MAX_SAFE_INTEGER });
    }
    out.set(normPath, ranges);
  }
  return out;
}

export interface ConvergenceFreezeInput {
  readonly round: number;
  readonly lastReviewedSha: string | null;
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

const DOWNGRADE_REASON_TEXT: Readonly<Record<ConvergenceDowngradeReason, string>> = {
  promoted_non_blocker: "prior non-blocker cannot escalate to blocker on re-review",
  no_incremental_diff: "no incremental diff on re-review",
  untouched_file: "file untouched in incremental diff",
  outside_incremental_hunk: "line outside incremental diff hunks",
};

type FindingPathResolution =
  | { readonly status: "empty" }
  | { readonly status: "relative"; readonly path: string }
  | { readonly status: "unresolvable_absolute" };

function stripLeadingDotSlash(p: string): string {
  return p.replace(/^(?:\.\/)+/, "");
}

function isAbsoluteFilePath(p: string): boolean {
  return p.startsWith("/") || /^[a-zA-Z]:\//.test(p);
}

/**
 * Normalize a Reviewer finding `file` path to a repository-relative POSIX path for diff matching:
 * - Strips leading `./` prefixes.
 * - Strips `repoRoot` prefix when the Reviewer emitted an absolute path inside the worktree.
 * - Returns `unresolvable_absolute` (fail-closed: skip location downgrade) when an absolute path
 *   cannot be mapped inside `repoRoot`.
 */
export function resolveFindingPathForDiff(
  filePath: string | null,
  repoRoot?: string | null,
): FindingPathResolution {
  if (!filePath) return { status: "empty" };
  const slashNorm = filePath.trim().replace(/\\/g, "/");
  if (!slashNorm) return { status: "empty" };

  if (isAbsoluteFilePath(slashNorm)) {
    if (repoRoot && repoRoot.trim().length > 0) {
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

/**
 * Backfill `acceptance_criteria` from persisted active prior blockers when the Reviewer
 * re-emits an existing prior blocker (matching `id` or `prior_id`) without repeating it,
 * avoiding a wasted retry or escalation on a field the kernel already stored.
 */
export function hydratePriorBlockerAcceptanceCriteria(
  raw: unknown,
  priorOpenBlockers: readonly PriorFindingContext[],
): unknown {
  if (!raw || typeof raw !== "object" || priorOpenBlockers.length === 0) return raw;
  const obj = raw as Record<string, unknown>;
  if (!Array.isArray(obj["findings"])) return raw;

  const priorById = new Map(priorOpenBlockers.map((b) => [b.id, b]));
  let changed = false;
  const nextFindings = obj["findings"].map((item: unknown) => {
    if (!item || typeof item !== "object") return item;
    const f = item as Record<string, unknown>;
    if (f["severity"] !== "blocker") return item;
    const existing = f["acceptance_criteria"];
    if (typeof existing === "string" && existing.trim().length > 0) return item;
    const id = typeof f["id"] === "string" ? f["id"] : null;
    const priorId = typeof f["prior_id"] === "string" ? f["prior_id"] : null;
    const matched = (priorId ? priorById.get(priorId) : undefined) ?? (id ? priorById.get(id) : undefined);
    if (!matched?.acceptanceCriteria || matched.acceptanceCriteria.trim().length === 0) return item;
    changed = true;
    return { ...f, acceptance_criteria: matched.acceptanceCriteria };
  });

  return changed ? { ...obj, findings: nextFindings } : raw;
}

function allocateFreshFindingId(baseId: string, round: number, usedIds: Set<string>): string {
  const first = `${baseId}-r${round}`;
  if (!usedIds.has(first)) {
    usedIds.add(first);
    return first;
  }
  let seq = 2;
  while (usedIds.has(`${first}-${seq}`)) {
    seq += 1;
  }
  const next = `${first}-${seq}`;
  usedIds.add(next);
  return next;
}

/**
 * Deterministic Round 2+ convergence freeze (fail-closed on diff parsing, paths, and ID collisions):
 * - Never affects Round 1 (`round < 2`) or runs without `lastReviewedSha`.
 * - Preserves all active prior open/upheld blockers (`id` or `prior_id`).
 * - Classifies a finding as a prior non-blocker promotion ONLY when `prior_id` explicitly
 *   targets a prior non-blocker, or when `id` matches a prior non-blocker with the same
 *   normalized claim. Downgrades as `promoted_non_blocker` ONLY when there is no incremental
 *   diff or its anchor (own file/line, falling back to the prior note's file/line) lies outside
 *   the incremental touched ranges; if it sits inside a touched range (or location checks are
 *   skipped / path is unresolvable), keeps it as a `blocker` and re-keys it (`<id>-r<round>`)
 *   so the Round 1 row is not overwritten.
 * - Any other brand-new finding reusing a reserved ID is re-keyed (`<id>-r<round>`) and checked
 *   against the incremental touched ranges.
 * - Cross-checks parsed diff ranges against `incrementalChangedFiles` (from `git diff -z`):
 *   if diff parsing yields no ranges despite changed files, skips location downgrades
 *   (fail-closed); any changed file missing from parsed ranges is treated as full-file touched.
 * - Preserves file-less (`file: null`) blockers when an incremental diff exists (e.g., build break).
 * - Never flips `BLOCK -> PASS` while any unresolved prior open/upheld blocker remains.
 */
export function enforceRoundConvergenceFreeze(
  conclusion: ReviewerConclusion,
  input: ConvergenceFreezeInput,
): ConvergenceFreezeResult {
  if (input.round < 2 || !input.lastReviewedSha || conclusion.findings.length === 0) {
    return { conclusion, downgraded: [], rekeyedIds: [] };
  }

  const activePriorBlockerIds = new Set(
    input.priorFindings
      .filter((b) => b.severity === "blocker" && !input.overruledIds.has(b.id))
      .map((b) => b.id),
  );
  const priorNonBlockerById = new Map<string, PriorFindingContext>(
    input.priorNonBlockers.map((nb) => [nb.id, nb]),
  );
  const reservedIds = new Set<string>(input.reservedFindingIds ?? []);
  for (const nb of input.priorNonBlockers) reservedIds.add(nb.id);
  for (const ov of input.overruledIds) reservedIds.add(ov);

  const usedIds = new Set<string>(reservedIds);
  for (const f of conclusion.findings) usedIds.add(f.id);

  const normalizedChangedFiles = (input.incrementalChangedFiles ?? [])
    .map((p) => normalizeComparePath(p))
    .filter((p) => p.length > 0);
  const hasRawIncrementalDiff =
    !input.sameReviewedSha &&
    Boolean(input.incrementalDiff && input.incrementalDiff.trim().length > 0);
  const hasIncrementalChanges =
    !input.sameReviewedSha && (hasRawIncrementalDiff || normalizedChangedFiles.length > 0);

  let touchedRanges: Map<string, readonly LineRange[]> | null = null;
  let skipLocationDowngrades = false;
  if (hasIncrementalChanges) {
    const parsed = hasRawIncrementalDiff
      ? parseUnifiedDiffChangedRanges(input.incrementalDiff!, input.marginLines ?? 15)
      : new Map<string, readonly LineRange[]>();
    if (parsed.size === 0) {
      // Fail closed: non-empty incremental change could not be parsed (e.g., custom git diff driver).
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
    if (resolvedPath.status !== "relative") return null; // Fail closed on unresolvable absolute / empty
    const fileRanges = touchedRanges.get(resolvedPath.path);
    if (!fileRanges) return "untouched_file";
    if (line !== null && !fileRanges.some((r) => line >= r.start && line <= r.end)) {
      return "outside_incremental_hunk";
    }
    return null;
  };

  const downgraded: DowngradedFindingNote[] = [];
  const rekeyedIds: { readonly from: string; readonly to: string }[] = [];
  const nextFindings: ReviewerFinding[] = [];

  for (const rawFinding of conclusion.findings) {
    let f = rawFinding;

    const isPriorBlocker =
      activePriorBlockerIds.has(f.id) ||
      (Boolean(f.prior_id) && activePriorBlockerIds.has(f.prior_id!));
    if (isPriorBlocker) {
      nextFindings.push(f);
      continue;
    }

    const priorNbByPriorId = f.prior_id ? priorNonBlockerById.get(f.prior_id) : undefined;
    const priorNbById = priorNonBlockerById.get(f.id);
    const matchedPriorNb =
      priorNbByPriorId ??
      (priorNbById &&
      f.claim.trim().toLowerCase() === priorNbById.claim.trim().toLowerCase()
        ? priorNbById
        : undefined);
    const isPromotedNonBlocker = Boolean(matchedPriorNb);

    if (f.severity !== "blocker") {
      // Re-key a non-blocker that accidentally reused a different reserved ID
      if (!isPromotedNonBlocker && reservedIds.has(f.id) && f.prior_id !== f.id) {
        const freshId = allocateFreshFindingId(f.id, input.round, usedIds);
        rekeyedIds.push({ from: f.id, to: freshId });
        f = { ...f, id: freshId };
      }
      nextFindings.push(f);
      continue;
    }

    let reason: ConvergenceDowngradeReason | null = null;
    if (isPromotedNonBlocker) {
      if (!hasIncrementalChanges) {
        reason = "promoted_non_blocker";
      } else {
        const anchorFile = f.file ?? matchedPriorNb?.file ?? null;
        const anchorLine = f.line ?? matchedPriorNb?.line ?? null;
        const locReason = checkLocationReason(anchorFile, anchorLine);
        if (locReason !== null) {
          reason = "promoted_non_blocker";
        } else if (reservedIds.has(f.id)) {
          // Inside a touched incremental range (or fail-closed): preserve as blocker and re-key so the R1 row is not overwritten.
          const freshId = allocateFreshFindingId(f.id, input.round, usedIds);
          rekeyedIds.push({ from: f.id, to: freshId });
          f = { ...f, id: freshId };
        }
      }
    } else {
      if (reservedIds.has(f.id) && f.prior_id !== f.id) {
        const freshId = allocateFreshFindingId(f.id, input.round, usedIds);
        rekeyedIds.push({ from: f.id, to: freshId });
        f = { ...f, id: freshId };
      }
      if (!hasIncrementalChanges) {
        reason = "no_incremental_diff";
      } else {
        reason = checkLocationReason(f.file, f.line);
      }
    }

    if (reason) {
      downgraded.push({ id: f.id, reason });
      nextFindings.push({
        ...f,
        severity: "major",
        evidence: `${f.evidence} [downgraded: ${DOWNGRADE_REASON_TEXT[reason]}]`,
      });
    } else {
      nextFindings.push(f);
    }
  }

  if (downgraded.length === 0 && rekeyedIds.length === 0) {
    return { conclusion, downgraded: [], rekeyedIds: [] };
  }

  const resolvedSet = new Set(conclusion.resolved_prior_ids);
  const keptBlockerIds = new Set(
    nextFindings.filter((f) => f.severity === "blocker").map((f) => f.id),
  );
  const unresolvedPriorBlockers = input.priorFindings.filter(
    (b) =>
      b.severity === "blocker" &&
      !input.overruledIds.has(b.id) &&
      !resolvedSet.has(b.id) &&
      !keptBlockerIds.has(b.id),
  );

  let effectiveFindings: ReviewerFinding[] = [...nextFindings];
  if (
    downgraded.length > 0 &&
    !effectiveFindings.some((f) => f.severity === "blocker") &&
    unresolvedPriorBlockers.length > 0
  ) {
    const unresolvedIds = new Set(unresolvedPriorBlockers.map((b) => b.id));
    effectiveFindings = effectiveFindings.filter((f) => !unresolvedIds.has(f.id));
    for (const b of unresolvedPriorBlockers) {
      effectiveFindings.push({
        id: b.id,
        severity: "blocker",
        file: b.file,
        line: b.line,
        claim: b.claim,
        evidence: b.rulingReason
          ? `Outstanding prior blocker (${b.status ?? "open"}): ${b.rulingReason}`
          : `Outstanding prior blocker (${b.status ?? "open"}) not listed in resolved_prior_ids.`,
        repro: null,
        acceptance_criteria:
          b.acceptanceCriteria ?? "Resolve the prior blocker and add a regression test.",
        prior_id: b.id,
      });
    }
  }

  const hasRemainingBlocker = effectiveFindings.some((f) => f.severity === "blocker");
  const summarySuffix =
    downgraded.length > 0
      ? ` [downgraded ${downgraded.length} out-of-scope R${input.round} blocker(s): ${downgraded.map((d) => `${d.id}(${d.reason})`).join(", ")}]`
      : "";
  return {
    conclusion: {
      ...conclusion,
      verdict: hasRemainingBlocker ? "BLOCK" : "PASS",
      findings: effectiveFindings,
      summary: `${conclusion.summary}${summarySuffix}`,
    },
    downgraded,
    rekeyedIds,
  };
}

/**
 * Omit generated artifact hunks (bundles, lockfiles, codegen) from unified diffs
 * whenever non-generated source hunks are present, so source changes are not truncated out.
 */
export function filterGeneratedUnifiedDiff(rawDiff: string): string {
  const trimmed = rawDiff.trim();
  if (!trimmed) return "";
  if (!trimmed.startsWith("diff --git ")) return rawDiff;

  const sections = rawDiff.split(/(?=^diff --git )/m).filter((s) => s.length > 0);
  const kept: string[] = [];
  const omitted: string[] = [];
  for (const section of sections) {
    const path = extractDiffSectionPath(section);
    if (path && isGeneratedArtifactPath(path)) {
      omitted.push(path);
    } else {
      kept.push(section);
    }
  }
  if (omitted.length === 0 || kept.length === 0) {
    return rawDiff;
  }
  const body = kept.join("").trimEnd();
  return `${body}\n# Omitted generated artifact diff(s): ${omitted.join(", ")}\n`;
}

export function buildReviewerSpec(input: ReviewerSpecInput): string {
  const isReReview = input.round >= 2 && Boolean(input.lastReviewedSha);
  const lines: string[] = [
    input.template.trim(),
    "",
    "---",
    "",
    "## Review Task Metadata",
    `- case_id: \`${input.caseId}\``,
    `- round: \`${input.round}\``,
    `- base_sha: \`${input.baseSha}\``,
    `- head_sha: \`${input.headSha}\``,
    ...(input.lastReviewedSha ? [`- last_reviewed_sha: \`${input.lastReviewedSha}\``] : []),
    `- conclusion_path: \`${input.conclusionPath}\``,
  ];

  if (input.approvedPlanPath) {
    lines.push(`- approved_plan_path: \`${input.approvedPlanPath}\``);
  }

  if (!isReReview && input.planAdvisoryWatchpoints && input.planAdvisoryWatchpoints.length > 0) {
    lines.push(
      "",
      "## Plan Advisory Watchpoints (Non-Binding)",
      "The following items remained open when pre-coding plan review soft-landed at its round cap. Inspect them only as hints against the actual diff; apply the normal Blocker Admission Gate with concrete code evidence and NEVER block solely because a watchpoint was raised during planning:",
    );
    for (const w of input.planAdvisoryWatchpoints) {
      const sec = w.section ? ` \`${w.section}\`` : "";
      lines.push(`- [${w.id}]${sec}: ${w.claim}`);
      if (w.acceptanceCriteria && w.acceptanceCriteria.trim().length > 0) {
        lines.push(`  - expected_check: ${w.acceptanceCriteria.trim()}`);
      }
    }
  }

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
    lines.push("", "## Incremental Changed Files");
    if (incFiles.length === 0) {
      lines.push("- (none — same commit or empty incremental diff)");
    } else {
      for (const file of incFiles) {
        lines.push(`- \`${file}\``);
      }
    }
  } else {
    lines.push("", "## Changed Files");
    if (input.changedFiles.length === 0) {
      lines.push("- (none)");
    } else {
      for (const file of input.changedFiles) {
        lines.push(`- \`${file}\``);
      }
    }
  }

  if (input.priorFindings && input.priorFindings.length > 0) {
    lines.push("", "## Prior Round Open Findings (Re-Review)");
    for (const f of input.priorFindings) {
      const loc = f.file ? (f.line ? `${f.file}:${f.line}` : f.file) : "general";
      const statusTag = f.status === "upheld" ? ", upheld by Oracle" : "";
      const rulingNote = f.rulingReason ? ` — Oracle ruling: ${f.rulingReason}` : "";
      lines.push(`- [${f.id}] (${f.severity}${statusTag}) \`${loc}\`: ${f.claim}${rulingNote}`);
      if (f.acceptanceCriteria && f.acceptanceCriteria.trim().length > 0) {
        lines.push(`  - acceptance_criteria: ${f.acceptanceCriteria.trim()}`);
      }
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
    );
    for (const f of input.overruledFindings) {
      const loc = f.file ? (f.line ? `${f.file}:${f.line}` : f.file) : "general";
      const rulingNote = f.rulingReason ? ` — Oracle ruling: ${f.rulingReason}` : "";
      lines.push(`- [${f.id}] (${f.severity}) \`${loc}\`: ${f.claim}${rulingNote}`);
    }
  }

  if (!isReReview && input.initialDiff && input.initialDiff.trim().length > 0) {
    const filtered = filterGeneratedUnifiedDiff(input.initialDiff);
    if (filtered.length <= 16_000) {
      lines.push(
        "",
        `## Diff (\`${input.baseSha.slice(0, 7)}..${input.headSha.slice(0, 7)}\`)`,
        "<<<UNTRUSTED_DIFF>>>",
        "```diff",
        filtered,
        "```",
        "<<<END_UNTRUSTED_DIFF>>>",
      );
    } else {
      lines.push(
        "",
        `## Diff (\`${input.baseSha.slice(0, 7)}..${input.headSha.slice(0, 7)}\`)`,
        `Filtered source diff exceeds 16,000 characters (${filtered.length} chars); inspect changed source files directly via \`git diff ${input.baseSha}..${input.headSha}\`.`,
      );
    }
  }

  if (input.incrementalDiff && input.incrementalDiff.trim().length > 0) {
    const filtered = filterGeneratedUnifiedDiff(input.incrementalDiff);
    const diffHint = input.lastReviewedSha
      ? `git diff ${input.lastReviewedSha}..${input.headSha}`
      : `git diff ${input.baseSha}..${input.headSha}`;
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

  if (input.retryErrors && input.retryErrors.length > 0) {
    lines.push("", "## Previous Conclusion Format Errors (Fix and Re-Write)");
    for (const err of input.retryErrors) {
      lines.push(`- ${err}`);
    }
  }

  lines.push(
    "",
    "## Required Conclusion JSON Format",
    `Write a single valid JSON object to \`${input.conclusionPath}\` (do NOT modify any repository files):`,
    "```json",
    JSON.stringify(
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
      null,
      2,
    ),
    "```",
    "",
    "Rules: `verdict` MUST be `BLOCK` iff at least one finding has `severity: \"blocker\"`; if only `major`/`minor` or empty findings, `verdict` MUST be `PASS`. Every `blocker` MUST provide non-empty `acceptance_criteria`. `file` MUST be a repository-relative path (e.g. `src/example.ts`, no leading `./` or absolute path) or `null`. `head_sha` MUST equal `" +
      input.headSha +
      "`.",
  );

  return `${lines.join("\n")}\n`;
}

export * from "./oracle-roles.js";

export function formatFindingsForDisplay(findings: readonly ReviewerFinding[]): string {
  if (findings.length === 0) return "No findings.";
  const blockers = findings.filter((f) => f.severity === "blocker");
  const nonBlockers = findings.filter((f) => f.severity !== "blocker");

  if (blockers.length > 0) {
    const sections: string[] = [
      "Blockers (must fix — satisfy acceptance_criteria and add regression tests):",
      ...blockers.map((f) => {
        const loc = f.file ? (f.line ? `${f.file}:${f.line}` : f.file) : "general";
        const criteria =
          f.acceptance_criteria && f.acceptance_criteria.trim().length > 0
            ? `\n    acceptance_criteria: ${f.acceptance_criteria.trim()}`
            : "";
        const repro = f.repro ? `\n    repro: ${f.repro}` : "";
        return `  - [${f.id}] (blocker) ${loc}: ${f.claim}\n    evidence: ${f.evidence}${criteria}${repro}`;
      }),
    ];
    if (nonBlockers.length > 0) {
      sections.push(
        "",
        "Non-blocking notes (major/minor — DO NOT modify in this fix commit; extra edits widen the incremental diff and can trigger extra review rounds):",
        ...nonBlockers.map((f) => {
          const loc = f.file ? (f.line ? `${f.file}:${f.line}` : f.file) : "general";
          return `  - [${f.id}] (${f.severity}) ${loc}: ${f.claim}`;
        }),
      );
    }
    return sections.join("\n");
  }

  return findings
    .map((f) => {
      const loc = f.file ? (f.line ? `${f.file}:${f.line}` : f.file) : "general";
      const repro = f.repro ? `\n    repro: ${f.repro}` : "";
      return `  - [${f.id}] (${f.severity}) ${loc}: ${f.claim}\n    evidence: ${f.evidence}${repro}`;
    })
    .join("\n");
}
