import {
  isCommitAncestor, readGitBlobTextAtRef, readLineStats, readRawDiff, readRawDiffWithBinaries, readUnifiedDiff, type LineStats, type MergeTreeWriteResult,
} from "../../adapters/git/index.js";
import type { SqliteV1Store } from "../../adapters/sqlite/store.js";
import type { OwlGatePolicy } from "../../contracts/index.js";
import type { RawDiffRow } from "../../kernel/git-output.js";
import { isGeneratedArtifactPath, matchesPathOnlySkipRule, type PolicyEvent } from "../../kernel/policy.js";
import type { GlobMatcher, RiskTier } from "../../kernel/risk.js";
import { canCarryForwardCleanSync, evaluateMergeTreeCleanSync } from "../../kernel/clean-sync.js";
import { isAdditiveConflictEligiblePath, isPureAdditiveDiff3Resolution } from "../../kernel/clean-sync-diff3.js";
import { normalizeRepoPath } from "../../kernel/utils.js";
import type { CaseRecord } from "../../ports/store.js";
import { findEffectiveLatestReviewCase } from "./lineage.js";
import { findOwnChanges, mergeReviewedWithBase, type ReviewedRange } from "./own-changes.js";

/** Whether an earlier PASS still covers the branch after it took in its base. If in doubt, there is no match and the branch is reviewed again. */
export interface CleanSyncCandidateInput {
  readonly repoRoot: string; readonly store: SqliteV1Store; readonly repo: string; readonly branch: string;
  readonly worktreePath?: string; readonly baseSha: string; readonly headSha: string; readonly riskTier: RiskTier;
  readonly usedRollingParentFallback: boolean; readonly hasExplicitBase: boolean;
  readonly policy?: OwlGatePolicy; readonly event?: PolicyEvent;
  readonly extraGeneratedPaths?: readonly string[]; readonly glob?: GlobMatcher;
}
export interface CleanSyncMatch { readonly passedCase: CaseRecord; readonly sourceFileCount: number; readonly reason: string }
/** Both states of the branch, each compared with its own base, and what changed between the bases. */
interface Comparison { readonly prevRaw: readonly RawDiffRow[]; readonly currRaw: readonly RawDiffRow[]; readonly upstreamRaw: readonly RawDiffRow[]; readonly binaryPaths: ReadonlySet<string> }

export function findCleanSyncPassedCase(input: CleanSyncCandidateInput): CleanSyncMatch | null {
  try {
    const found = findPassedRange(input);
    if (!found) return null;
    const { passedCase, range } = found, { repoRoot } = input, match = (check: { readonly sourceFileCount: number; readonly reason: string }) => ({ passedCase, sourceFileCount: check.sourceFileCount, reason: check.reason });
    const files = compareWithBases(repoRoot, range);
    if (files.currRaw.length === 0) return isCommitAncestor(repoRoot, range.oldHead, range.newHead) ? match({ sourceFileCount: 0, reason: "clean_sync_empty_diff_landed" }) : null;

    const merged = range.oldBase === range.newBase ? undefined : mergeReviewedWithBase(repoRoot, range, { conflictStyle: "diff3" });
    const byMerge = merged?.ok ? checkMerge(input, range, files, merged) : null;
    if (byMerge?.ok) return match(byMerge);
    // The merge cannot vouch for generated files, but the patch can.
    const byPatch = !byMerge || byMerge.reason === "generated_only_requires_blob_check" ? checkPatch(input, range, files) : null;
    if (byPatch?.ok) return match(byPatch);
    const skipped = countSkippableFiles(input, range, files, merged);
    return skipped ? match({ sourceFileCount: skipped, reason: "clean_sync_incremental_policy_skip" }) : null;
  } catch { return null; }
}

function findPassedRange(input: CleanSyncCandidateInput): { readonly passedCase: CaseRecord; readonly range: ReviewedRange } | null {
  const { repoRoot, repo, branch, worktreePath, baseSha: newBase, headSha: newHead } = input;
  if (input.riskTier === "L2" || input.usedRollingParentFallback || input.hasExplicitBase || !branch || branch === "HEAD") return null;
  const passedCase = findEffectiveLatestReviewCase(input.store, repoRoot, { repo, branch, ...(worktreePath ? { worktreePath } : {}), headSha: newHead });
  const oldBase = passedCase?.baseSha, oldHead = passedCase?.lastReviewedSha;
  if (passedCase?.status !== "pass" || !oldBase || !oldHead || oldHead === newHead) return null;
  const isSameLine = (oldBase === newBase || isCommitAncestor(repoRoot, oldBase, newBase)) && (newBase === newHead || isCommitAncestor(repoRoot, newBase, newHead));
  return isSameLine ? { passedCase, range: { oldBase, oldHead, newBase, newHead } } : null;
}

function compareWithBases(repoRoot: string, r: ReviewedRange): Comparison {
  const prev = readRawDiffWithBinaries(repoRoot, r.oldBase, r.oldHead), curr = readRawDiffWithBinaries(repoRoot, r.newBase, r.newHead);
  return {
    prevRaw: prev.rows, currRaw: curr.rows, upstreamRaw: curr.rows.length === 0 || r.oldBase === r.newBase ? [] : readRawDiff(repoRoot, r.oldBase, r.newBase),
    binaryPaths: new Set([...prev.binaryPaths, ...curr.binaryPaths].map(normalizeRepoPath)),
  };
}

const generatedOptions = ({ extraGeneratedPaths, glob }: CleanSyncCandidateInput) => ({ ...(extraGeneratedPaths?.length ? { extraGeneratedPaths } : {}), ...(glob ? { glob } : {}) });

function checkMerge(input: CleanSyncCandidateInput, { newHead }: ReviewedRange, files: Comparison, merged: Extract<MergeTreeWriteResult, { ok: true }>) {
  const { treeOid, conflictedPaths } = merged, additive = conflictedPaths.length > 0 ? findPureAdditions(input, newHead, files, treeOid, conflictedPaths) : new Set<string>();
  return evaluateMergeTreeCleanSync({
    prevRaw: files.prevRaw, currRaw: files.currRaw, upstreamRaw: files.upstreamRaw, conflictedPaths, postMergeDiffRaw: readRawDiff(input.repoRoot, treeOid, newHead),
    ...(additive.size > 0 ? { verifiedAdditiveConflicts: additive } : {}), ...generatedOptions(input),
  });
}

/** Conflicts in tests and documents where both sides only added text and the result keeps all of it. */
function findPureAdditions(input: CleanSyncCandidateInput, headSha: string, files: Comparison, treeOid: string, conflictedPaths: readonly string[]): ReadonlySet<string> {
  const modesOf = (rows: readonly RawDiffRow[]) => new Map(rows.map((row) => [normalizeRepoPath(row.path), row.newMode])), before = modesOf(files.prevRaw), after = modesOf(files.currRaw);
  return new Set(conflictedPaths.map(normalizeRepoPath).filter((path) => {
    if (!path || isGeneratedArtifactPath(path, input.extraGeneratedPaths, input.glob) || !isAdditiveConflictEligiblePath(path) || files.binaryPaths.has(path)) return false;
    if (before.has(path) && after.has(path) && before.get(path) !== after.get(path)) return false;
    const conflict = readGitBlobTextAtRef(input.repoRoot, treeOid, path), resolved = readGitBlobTextAtRef(input.repoRoot, headSha, path);
    return conflict !== null && resolved !== null && isPureAdditiveDiff3Resolution(conflict, resolved).ok;
  }));
}

const checkPatch = (input: CleanSyncCandidateInput, r: ReviewedRange, files: Comparison) => canCarryForwardCleanSync({
  ...files, prevUnifiedDiff: readUnifiedDiff(input.repoRoot, r.oldBase, r.oldHead), currUnifiedDiff: readUnifiedDiff(input.repoRoot, r.newBase, r.newHead), ...generatedOptions(input),
});

/** How many files the branch changed since its PASS, if the policy lets all of them go without a review. Otherwise zero. */
function countSkippableFiles(input: CleanSyncCandidateInput, r: ReviewedRange, files: Comparison, merged: MergeTreeWriteResult | undefined): number {
  const { repoRoot, policy, glob } = input;
  if (!policy || !glob || !isCommitAncestor(repoRoot, r.oldHead, r.newHead)) return 0;
  const upstream = new Set(files.upstreamRaw.map((row) => normalizeRepoPath(row.path)));
  const own = findOwnChanges(repoRoot, r, (path) => upstream.has(normalizeRepoPath(path)) && isGeneratedArtifactPath(path, input.extraGeneratedPaths, glob), merged);
  if (!own) return 0;
  const expected = own.conflicted.paths.length + own.clean.paths.length;
  const stats = own.mode === "same_base" ? [readLineStats(repoRoot, r.oldHead, r.newHead)]
    : [own.conflicted, own.clean].filter((c) => c.paths.length > 0).map((c): LineStats => readLineStats(repoRoot, c.from, r.newHead, c.paths));
  const changedFiles = stats.flatMap((s) => s.files);
  if (expected === 0 || changedFiles.length !== expected) return 0;
  return matchesPathOnlySkipRule(policy, { event: input.event ?? "manual", changedFiles, risk: input.riskTier, hasBinary: stats.some((s) => s.hasBinary) }, glob).matched ? expected : 0;
}
