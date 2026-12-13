import {
  isCommitAncestor, localBranchExists, parseNumstatZ, readGitBlobTextAtRef, runGitRaw, runMergeTreeWriteTree, tryGetCommitMergeBase,
  type MergeTreeWriteResult,
} from "../../adapters/git/index.js";
import type { SqliteV1Store } from "../../adapters/sqlite/store.js";
import type { OwlGatePolicy } from "../../contracts/index.js";
import { isGeneratedArtifactPath, matchesPathOnlySkipRule, type ChangedFileStat, type PolicyEvent } from "../../kernel/policy.js";
import type { GlobMatcher, RiskTier } from "../../kernel/risk.js";
import {
  canCarryForwardCleanSync, evaluateMergeTreeCleanSync, isAdditiveConflictEligiblePath,
  isPureAdditiveDiff3Resolution, type RawDiffEntry,
} from "../../kernel/roles.js";
import { normalizeRepoPath } from "../../kernel/utils.js";
import type { CaseRecord } from "../../ports/store.js";

export interface CleanSyncCandidateInput {
  readonly repoRoot: string; readonly store: SqliteV1Store; readonly repo: string; readonly branch: string;
  readonly worktreePath?: string; readonly baseSha: string; readonly headSha: string; readonly riskTier: RiskTier;
  readonly usedRollingParentFallback: boolean; readonly hasExplicitBase: boolean;
  readonly policy?: OwlGatePolicy; readonly event?: PolicyEvent;
  readonly extraGeneratedPaths?: readonly string[]; readonly glob?: GlobMatcher;
}
export interface CleanSyncMatch { readonly passedCase: CaseRecord; readonly sourceFileCount: number; readonly reason: string; }
export interface IncrementalDeltaResult {
  readonly ok: boolean; readonly mode: "same_base" | "merge_tree_delta" | "fallback_full_diff";
  readonly nonGeneratedFiles: readonly string[]; readonly diff: string;
}

export const isRenamedWorktreeLineage = (
  repoRoot: string, c: Pick<CaseRecord, "branch" | "lastReviewedSha">, headSha: string | null,
): boolean => Boolean(headSha && c.branch && c.branch !== "HEAD" && c.lastReviewedSha &&
  !localBranchExists(repoRoot, c.branch) && isCommitAncestor(repoRoot, c.lastReviewedSha, headSha));

const isEffective = (c: CaseRecord): boolean => !(c.status === "error" && !c.lastReviewedSha);

export function findEffectiveLatestReviewCase(
  store: SqliteV1Store, repoRoot: string,
  q: { readonly repo: string; readonly branch: string; readonly worktreePath?: string; readonly headSha: string },
): CaseRecord | null {
  const byBr = store.listCases({ role: "reviewer", kind: "review", repo: q.repo, branch: q.branch, limit: 10 }).find(isEffective);
  if (byBr || !q.worktreePath) return byBr ?? null;
  const byWt = store.listCases({ role: "reviewer", kind: "review", repo: q.repo, worktreePath: q.worktreePath, limit: 10 }).find(isEffective);
  return byWt && isRenamedWorktreeLineage(repoRoot, byWt, q.headSha) ? byWt : null;
}

export const runPinnedDiff = (repoRoot: string, fromRef: string, toRef: string, paths?: readonly string[]): string =>
  runGitRaw(repoRoot, ["--no-optional-locks", "-c", "core.quotePath=false", "diff", "--no-ext-diff", "--no-textconv", "--no-color",
    "--src-prefix=a/", "--dst-prefix=b/", fromRef, toRef, ...(paths?.length ? ["--", ...paths] : [])], undefined, 60_000);

export function parseRawDiffZ(raw: string): readonly RawDiffEntry[] {
  if (!raw) return [];
  const t = raw.split("\0"), out: RawDiffEntry[] = [];
  for (let i = 0; i + 1 < t.length; i += 2) {
    const meta = t[i], path = t[i + 1];
    if (!meta || !path) continue;
    const p = (meta.startsWith(":") ? meta.slice(1) : meta).trim().split(/\s+/);
    if (p.length >= 5) out.push({ path, oldMode: p[0]!, newMode: p[1]!, oldBlob: p[2]!, newBlob: p[3]!, status: p[4]! });
  }
  return out;
}

export function parseBinaryPathsFromNumstatZ(raw: string): ReadonlySet<string> {
  const out = new Set<string>();
  for (const e of raw ? raw.split("\0") : []) {
    const p = e.split("\t");
    if (p.length >= 3 && p[0] === "-" && p[1] === "-") { const f = p.slice(2).join("\t"); if (f) out.add(f); }
  }
  return out;
}

export function parseRawAndNumstatZ(raw: string): { readonly raw: readonly RawDiffEntry[]; readonly binaryPaths: ReadonlySet<string> } {
  const entries: RawDiffEntry[] = [], binaryPaths = new Set<string>();
  if (!raw) return { raw: entries, binaryPaths };
  const t = raw.split("\0");
  let inNumstat = false;
  for (let i = 0; i < t.length; i++) {
    const cur = t[i];
    if (!cur) continue;
    if (!inNumstat && cur.startsWith(":")) {
      const path = t[i + 1];
      if (!path) break;
      const p = cur.slice(1).trim().split(/\s+/);
      if (p.length >= 5) entries.push({ path, oldMode: p[0]!, newMode: p[1]!, oldBlob: p[2]!, newBlob: p[3]!, status: p[4]! });
      i += 1;
      continue;
    }
    inNumstat = true;
    const p = cur.split("\t");
    if (p.length >= 3 && p[0] === "-" && p[1] === "-") {
      const f = p.slice(2).join("\t");
      if (f) binaryPaths.add(f);
    }
  }
  return { raw: entries, binaryPaths };
}

const rawDiffZ = (repoRoot: string, a: string, b: string) =>
  parseRawDiffZ(runGitRaw(repoRoot, ["--no-optional-locks", "diff", "--no-renames", "--no-ext-diff", "--raw", "-z", a, b]));
const rawAndNumstatDiffZ = (repoRoot: string, a: string, b: string) =>
  parseRawAndNumstatZ(runGitRaw(repoRoot, ["--no-optional-locks", "diff", "--no-renames", "--no-ext-diff", "--raw", "--numstat", "-z", a, b]));
const numstatDiffZ = (repoRoot: string, a: string, b: string, paths?: readonly string[]): { readonly files: readonly ChangedFileStat[]; readonly hasBinary: boolean } => {
  const raw = runGitRaw(repoRoot, [
    "--no-optional-locks", "diff", "--no-renames", "--no-ext-diff", "--numstat", "-z", a, b,
    ...(paths?.length ? ["--", ...paths] : []),
  ]);
  return { files: parseNumstatZ(raw), hasBinary: parseBinaryPathsFromNumstatZ(raw).size > 0 };
};

export function computeIncrementalDeltaSinceReviewed(
  repoRoot: string, oldBaseSha: string, oldHeadSha: string, newBaseSha: string, newHeadSha: string,
  extraGeneratedPaths?: readonly string[], glob?: GlobMatcher,
): IncrementalDeltaResult {
  const isGen = (p: string) => isGeneratedArtifactPath(p, extraGeneratedPaths, glob);
  try {
    if (oldBaseSha === newBaseSha) {
      const files = rawDiffZ(repoRoot, oldHeadSha, newHeadSha).map((e) => e.path).filter((p) => !isGen(p));
      return { ok: true, mode: "same_base", nonGeneratedFiles: files, diff: files.length ? runPinnedDiff(repoRoot, oldHeadSha, newHeadSha, files) : "" };
    }
    if (isCommitAncestor(repoRoot, oldHeadSha, newHeadSha) && isCommitAncestor(repoRoot, newBaseSha, newHeadSha) &&
      tryGetCommitMergeBase(repoRoot, oldHeadSha, newBaseSha) === oldBaseSha) {
      const mt = runMergeTreeWriteTree(repoRoot, oldHeadSha, newBaseSha);
      if (mt.ok) {
        const conflicted = [...new Set(mt.conflictedPaths.filter((p) => !isGen(p)))];
        const cSet = new Set(conflicted);
        const clean = [...new Set(rawDiffZ(repoRoot, mt.treeOid, newHeadSha).map((e) => e.path).filter((p) => !isGen(p) && !cSet.has(p)))];
        const parts = [
          ...(clean.length ? [runPinnedDiff(repoRoot, mt.treeOid, newHeadSha, clean)] : []),
          ...(conflicted.length ? [runPinnedDiff(repoRoot, newBaseSha, newHeadSha, conflicted)] : []),
        ].filter((s) => s.trim().length > 0);
        return { ok: true, mode: "merge_tree_delta", nonGeneratedFiles: [...conflicted, ...clean], diff: parts.join("\n") };
      }
    }
  } catch {}
  return { ok: false, mode: "fallback_full_diff", nonGeneratedFiles: [], diff: "" };
}

function verifyPureAdditiveConflicts(input: {
  readonly repoRoot: string; readonly mergedTreeOid: string; readonly headSha: string;
  readonly conflictedPaths: readonly string[]; readonly prevRaw: readonly RawDiffEntry[]; readonly currRaw: readonly RawDiffEntry[];
  readonly binaryPaths: ReadonlySet<string>; readonly extraGeneratedPaths?: readonly string[]; readonly glob?: GlobMatcher;
}): ReadonlySet<string> {
  const verified = new Set<string>();
  const prevByPath = new Map(input.prevRaw.map((e) => [normalizeRepoPath(e.path), e]));
  const currByPath = new Map(input.currRaw.map((e) => [normalizeRepoPath(e.path), e]));
  for (const rawPath of input.conflictedPaths) {
    const p = normalizeRepoPath(rawPath);
    if (!p || isGeneratedArtifactPath(p, input.extraGeneratedPaths, input.glob)) continue;
    if (!isAdditiveConflictEligiblePath(p) || input.binaryPaths.has(p)) continue;
    const prevEntry = prevByPath.get(p), currEntry = currByPath.get(p);
    if (prevEntry && currEntry && prevEntry.newMode !== currEntry.newMode) continue;
    const diff3Blob = readGitBlobTextAtRef(input.repoRoot, input.mergedTreeOid, p);
    const resolvedBlob = readGitBlobTextAtRef(input.repoRoot, input.headSha, p);
    if (diff3Blob === null || resolvedBlob === null) continue;
    if (isPureAdditiveDiff3Resolution(diff3Blob, resolvedBlob).ok) verified.add(p);
  }
  return verified;
}

function tryIncrementalPolicySkipCarryForward(
  input: CleanSyncCandidateInput,
  latest: CaseRecord,
  upstreamPaths: ReadonlySet<string>,
  existingMergeTree?: MergeTreeWriteResult,
): CleanSyncMatch | null {
  if (!input.policy || !input.glob || !latest.baseSha || !latest.lastReviewedSha) return null;
  if (!isCommitAncestor(input.repoRoot, latest.lastReviewedSha, input.headSha)) return null;
  let deltaFiles: readonly ChangedFileStat[] = [];
  let hasBinary = false;
  if (latest.baseSha === input.baseSha) {
    const rawCount = rawDiffZ(input.repoRoot, latest.lastReviewedSha, input.headSha).length;
    const stats = numstatDiffZ(input.repoRoot, latest.lastReviewedSha, input.headSha);
    if (stats.files.length === 0 || stats.files.length !== rawCount) return null;
    deltaFiles = stats.files;
    hasBinary = stats.hasBinary;
  } else {
    if (!isCommitAncestor(input.repoRoot, input.baseSha, input.headSha) ||
      tryGetCommitMergeBase(input.repoRoot, latest.lastReviewedSha, input.baseSha) !== latest.baseSha) return null;
    const mt = existingMergeTree ?? runMergeTreeWriteTree(input.repoRoot, latest.lastReviewedSha, input.baseSha);
    if (!mt.ok) return null;
    const isUpstreamGen = (p: string) => isGeneratedArtifactPath(p, input.extraGeneratedPaths, input.glob) && upstreamPaths.has(normalizeRepoPath(p));
    const conflicted = [...new Set(mt.conflictedPaths.filter((p) => !isUpstreamGen(p)))];
    const cSet = new Set(conflicted.map(normalizeRepoPath));
    const clean = [...new Set(
      rawDiffZ(input.repoRoot, mt.treeOid, input.headSha).map((e) => e.path)
        .filter((p) => !isUpstreamGen(p) && !cSet.has(normalizeRepoPath(p))),
    )];
    const expectedCount = conflicted.length + clean.length;
    if (expectedCount === 0) return null;
    const conflictStats = conflicted.length ? numstatDiffZ(input.repoRoot, input.baseSha, input.headSha, conflicted) : { files: [], hasBinary: false };
    const cleanStats = clean.length ? numstatDiffZ(input.repoRoot, mt.treeOid, input.headSha, clean) : { files: [], hasBinary: false };
    deltaFiles = [...conflictStats.files, ...cleanStats.files];
    hasBinary = conflictStats.hasBinary || cleanStats.hasBinary;
    if (deltaFiles.length !== expectedCount) return null;
  }
  const matched = matchesPathOnlySkipRule(
    input.policy,
    { event: input.event ?? "manual", changedFiles: deltaFiles, risk: input.riskTier, hasBinary },
    input.glob,
  );
  return matched.matched ? { passedCase: latest, sourceFileCount: deltaFiles.length, reason: "clean_sync_incremental_policy_skip" } : null;
}

export function findCleanSyncPassedCase(input: CleanSyncCandidateInput): CleanSyncMatch | null {
  try {
    if (input.riskTier === "L2" || input.usedRollingParentFallback || input.hasExplicitBase || !input.branch || input.branch === "HEAD") return null;
    const latest = findEffectiveLatestReviewCase(input.store, input.repoRoot, {
      repo: input.repo, branch: input.branch, ...(input.worktreePath ? { worktreePath: input.worktreePath } : {}), headSha: input.headSha,
    });
    if (!latest || latest.status !== "pass" || !latest.baseSha || !latest.lastReviewedSha || latest.lastReviewedSha === input.headSha) return null;
    if ((latest.baseSha !== input.baseSha && !isCommitAncestor(input.repoRoot, latest.baseSha, input.baseSha)) ||
      (input.baseSha !== input.headSha && !isCommitAncestor(input.repoRoot, input.baseSha, input.headSha))) return null;

    const gitDiff = (flags: readonly string[], a: string, b: string) =>
      runGitRaw(input.repoRoot, ["--no-optional-locks", "diff", "--no-renames", "--no-ext-diff", ...flags, a, b]);
    const prev = rawAndNumstatDiffZ(input.repoRoot, latest.baseSha, latest.lastReviewedSha);
    const curr = rawAndNumstatDiffZ(input.repoRoot, input.baseSha, input.headSha);
    const prevRaw = prev.raw, currRaw = curr.raw;
    if (currRaw.length === 0) {
      return isCommitAncestor(input.repoRoot, latest.lastReviewedSha, input.headSha)
        ? { passedCase: latest, sourceFileCount: 0, reason: "clean_sync_empty_diff_landed" }
        : null;
    }
    const upstreamRaw = latest.baseSha === input.baseSha ? [] : rawDiffZ(input.repoRoot, latest.baseSha, input.baseSha);
    const upstreamPaths = new Set(upstreamRaw.map((e) => normalizeRepoPath(e.path)));
    const binaryPaths = new Set([...prev.binaryPaths, ...curr.binaryPaths].map(normalizeRepoPath));
    const genOpts = {
      ...(input.extraGeneratedPaths?.length ? { extraGeneratedPaths: input.extraGeneratedPaths } : {}),
      ...(input.glob ? { glob: input.glob } : {}),
    };

    let mergeTreeResult: MergeTreeWriteResult | undefined;
    if (latest.baseSha !== input.baseSha && isCommitAncestor(input.repoRoot, latest.lastReviewedSha, input.headSha) &&
      tryGetCommitMergeBase(input.repoRoot, latest.lastReviewedSha, input.baseSha) === latest.baseSha) {
      const mt = runMergeTreeWriteTree(input.repoRoot, latest.lastReviewedSha, input.baseSha, { conflictStyle: "diff3" });
      mergeTreeResult = mt;
      if (mt.ok) {
        const verifiedAdditiveConflicts = mt.conflictedPaths.length > 0
          ? verifyPureAdditiveConflicts({
              repoRoot: input.repoRoot, mergedTreeOid: mt.treeOid, headSha: input.headSha,
              conflictedPaths: mt.conflictedPaths, prevRaw, currRaw, binaryPaths, ...genOpts,
            })
          : undefined;
        const mc = evaluateMergeTreeCleanSync({
          prevRaw, currRaw, upstreamRaw, conflictedPaths: mt.conflictedPaths,
          postMergeDiffRaw: rawDiffZ(input.repoRoot, mt.treeOid, input.headSha),
          ...(verifiedAdditiveConflicts?.size ? { verifiedAdditiveConflicts } : {}),
          ...genOpts,
        });
        if (mc.ok) return { passedCase: latest, sourceFileCount: mc.sourceFileCount, reason: mc.reason };
        if (mc.reason !== "generated_only_requires_blob_check") return tryIncrementalPolicySkipCarryForward(input, latest, upstreamPaths, mt);
      }
    }
    const check = canCarryForwardCleanSync({
      prevRaw, currRaw, upstreamRaw,
      prevUnifiedDiff: gitDiff(["-U3"], latest.baseSha, latest.lastReviewedSha),
      currUnifiedDiff: gitDiff(["-U3"], input.baseSha, input.headSha),
      binaryPaths,
      ...genOpts,
    });
    if (check.ok) return { passedCase: latest, sourceFileCount: check.sourceFileCount, reason: check.reason };
    return tryIncrementalPolicySkipCarryForward(input, latest, upstreamPaths, mergeTreeResult);
  } catch { return null; }
}
