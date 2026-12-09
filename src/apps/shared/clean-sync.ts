import {
  isCommitAncestor,
  localBranchExists,
  runGitRaw,
  runMergeTreeWriteTree,
  tryGetCommitMergeBase,
} from "../../adapters/git/index.js";
import type { SqliteV1Store } from "../../adapters/sqlite/store.js";
import { isGeneratedArtifactPath } from "../../kernel/policy.js";
import type { RiskTier } from "../../kernel/risk.js";
import { canCarryForwardCleanSync, evaluateMergeTreeCleanSync, type RawDiffEntry } from "../../kernel/roles.js";
import type { CaseRecord } from "../../ports/store.js";

export interface CleanSyncCandidateInput {
  readonly repoRoot: string;
  readonly store: SqliteV1Store;
  readonly repo: string;
  readonly branch: string;
  readonly worktreePath?: string;
  readonly baseSha: string;
  readonly headSha: string;
  readonly riskTier: RiskTier;
  readonly usedRollingParentFallback: boolean;
  readonly hasExplicitBase: boolean;
}

export interface CleanSyncMatch {
  readonly passedCase: CaseRecord;
  readonly sourceFileCount: number;
  readonly reason: string;
}

export interface IncrementalDeltaResult {
  readonly ok: boolean;
  readonly mode: "same_base" | "merge_tree_delta" | "fallback_full_diff";
  readonly nonGeneratedFiles: readonly string[];
  readonly diff: string;
}

export function isRenamedWorktreeLineage(
  repoRoot: string,
  candidate: Pick<CaseRecord, "branch" | "lastReviewedSha">,
  headSha: string | null,
): boolean {
  if (!headSha || !candidate.branch || candidate.branch === "HEAD" || !candidate.lastReviewedSha) return false;
  return !localBranchExists(repoRoot, candidate.branch) && isCommitAncestor(repoRoot, candidate.lastReviewedSha, headSha);
}

const isEffectiveReviewCase = (c: CaseRecord): boolean => !(c.status === "error" && !c.lastReviewedSha);

export function findEffectiveLatestReviewCase(
  store: SqliteV1Store,
  repoRoot: string,
  query: {
    readonly repo: string;
    readonly branch: string;
    readonly worktreePath?: string;
    readonly headSha: string;
  },
): CaseRecord | null {
  const byBranch =
    store
      .listCases({ role: "reviewer", kind: "review", repo: query.repo, branch: query.branch, limit: 10 })
      .find(isEffectiveReviewCase) ?? null;
  if (byBranch) return byBranch;
  if (!query.worktreePath) return null;
  const byWt =
    store
      .listCases({ role: "reviewer", kind: "review", repo: query.repo, worktreePath: query.worktreePath, limit: 10 })
      .find(isEffectiveReviewCase) ?? null;
  return byWt && isRenamedWorktreeLineage(repoRoot, byWt, query.headSha) ? byWt : null;
}

function runPinnedDiff(repoRoot: string, fromRef: string, toRef: string, paths?: readonly string[]): string {
  const args = [
    "-c",
    "core.quotePath=false",
    "diff",
    "--no-ext-diff",
    "--no-textconv",
    "--no-color",
    "--src-prefix=a/",
    "--dst-prefix=b/",
    fromRef,
    toRef,
  ];
  if (paths && paths.length > 0) args.push("--", ...paths);
  return runGitRaw(repoRoot, args);
}

export function computeIncrementalDeltaSinceReviewed(
  repoRoot: string,
  oldBaseSha: string,
  oldHeadSha: string,
  newBaseSha: string,
  newHeadSha: string,
): IncrementalDeltaResult {
  try {
    if (oldBaseSha === newBaseSha) {
      const raw = parseRawDiffZ(
        runGitRaw(repoRoot, ["diff", "--no-renames", "--no-ext-diff", "--raw", "-z", oldHeadSha, newHeadSha]),
      );
      const nonGeneratedFiles = raw.map((e) => e.path).filter((p) => !isGeneratedArtifactPath(p));
      const diff = nonGeneratedFiles.length > 0 ? runPinnedDiff(repoRoot, oldHeadSha, newHeadSha, nonGeneratedFiles) : "";
      return { ok: true, mode: "same_base", nonGeneratedFiles, diff };
    }

    if (
      isCommitAncestor(repoRoot, oldHeadSha, newHeadSha) &&
      isCommitAncestor(repoRoot, newBaseSha, newHeadSha) &&
      tryGetCommitMergeBase(repoRoot, oldHeadSha, newBaseSha) === oldBaseSha
    ) {
      const mt = runMergeTreeWriteTree(repoRoot, oldHeadSha, newBaseSha);
      if (mt.ok) {
        const conflictedNonGen = Array.from(new Set(mt.conflictedPaths.filter((p) => !isGeneratedArtifactPath(p))));
        const conflictedSet = new Set(conflictedNonGen);
        const postRaw = parseRawDiffZ(
          runGitRaw(repoRoot, ["diff", "--no-renames", "--no-ext-diff", "--raw", "-z", mt.treeOid, newHeadSha]),
        );
        const cleanEditedNonGen = Array.from(
          new Set(postRaw.map((e) => e.path).filter((p) => !isGeneratedArtifactPath(p) && !conflictedSet.has(p))),
        );
        const nonGeneratedFiles = [...conflictedNonGen, ...cleanEditedNonGen];
        const diffParts: string[] = [];
        if (cleanEditedNonGen.length > 0) {
          diffParts.push(runPinnedDiff(repoRoot, mt.treeOid, newHeadSha, cleanEditedNonGen));
        }
        if (conflictedNonGen.length > 0) {
          diffParts.push(runPinnedDiff(repoRoot, newBaseSha, newHeadSha, conflictedNonGen));
        }
        const diff = diffParts.filter((s) => s.trim().length > 0).join("\n");
        return { ok: true, mode: "merge_tree_delta", nonGeneratedFiles, diff };
      }
    }
  } catch {
  }
  return { ok: false, mode: "fallback_full_diff", nonGeneratedFiles: [], diff: "" };
}

export function parseRawDiffZ(raw: string): readonly RawDiffEntry[] {
  if (!raw) return [];
  const tokens = raw.split("\0");
  const out: RawDiffEntry[] = [];
  for (let i = 0; i + 1 < tokens.length; i += 2) {
    const meta = tokens[i];
    const path = tokens[i + 1];
    if (!meta || !path) continue;
    const parts = (meta.startsWith(":") ? meta.slice(1) : meta).trim().split(/\s+/);
    if (parts.length < 5) continue;
    out.push({
      path,
      oldMode: parts[0]!,
      newMode: parts[1]!,
      oldBlob: parts[2]!,
      newBlob: parts[3]!,
      status: parts[4]!,
    });
  }
  return out;
}

export function parseBinaryPathsFromNumstatZ(raw: string): ReadonlySet<string> {
  const out = new Set<string>();
  for (const entry of raw ? raw.split("\0") : []) {
    const parts = entry.split("\t");
    if (parts.length >= 3 && parts[0] === "-" && parts[1] === "-") {
      const p = parts.slice(2).join("\t");
      if (p) out.add(p);
    }
  }
  return out;
}

export function findCleanSyncPassedCase(input: CleanSyncCandidateInput): CleanSyncMatch | null {
  try {
    if (
      input.riskTier === "L2" ||
      input.usedRollingParentFallback ||
      input.hasExplicitBase ||
      !input.branch ||
      input.branch === "HEAD"
    ) {
      return null;
    }
    const latest = findEffectiveLatestReviewCase(input.store, input.repoRoot, {
      repo: input.repo,
      branch: input.branch,
      ...(input.worktreePath ? { worktreePath: input.worktreePath } : {}),
      headSha: input.headSha,
    });
    if (
      !latest ||
      latest.status !== "pass" ||
      !latest.baseSha ||
      !latest.lastReviewedSha ||
      latest.lastReviewedSha === input.headSha
    ) {
      return null;
    }
    if (
      !isCommitAncestor(input.repoRoot, latest.baseSha, input.baseSha) ||
      !isCommitAncestor(input.repoRoot, input.baseSha, input.headSha)
    ) {
      return null;
    }
    const gitDiff = (flags: readonly string[], a: string, b: string) =>
      runGitRaw(input.repoRoot, ["diff", "--no-renames", "--no-ext-diff", ...flags, a, b]);
    const rawDiff = (a: string, b: string) => parseRawDiffZ(gitDiff(["--raw", "-z"], a, b));
    const prevRaw = rawDiff(latest.baseSha, latest.lastReviewedSha);
    const currRaw = rawDiff(input.baseSha, input.headSha);
    const upstreamRaw = latest.baseSha === input.baseSha ? [] : rawDiff(latest.baseSha, input.baseSha);

    if (
      latest.baseSha !== input.baseSha &&
      isCommitAncestor(input.repoRoot, latest.lastReviewedSha, input.headSha) &&
      tryGetCommitMergeBase(input.repoRoot, latest.lastReviewedSha, input.baseSha) === latest.baseSha
    ) {
      const mt = runMergeTreeWriteTree(input.repoRoot, latest.lastReviewedSha, input.baseSha);
      if (mt.ok) {
        const mtCheck = evaluateMergeTreeCleanSync({
          prevRaw,
          currRaw,
          upstreamRaw,
          conflictedPaths: mt.conflictedPaths,
          postMergeDiffRaw: rawDiff(mt.treeOid, input.headSha),
        });
        if (mtCheck.ok) {
          return { passedCase: latest, sourceFileCount: mtCheck.sourceFileCount, reason: mtCheck.reason };
        }
        if (mtCheck.reason !== "generated_only_requires_blob_check") {
          return null;
        }
      }
    }

    const binPaths = (a: string, b: string) => parseBinaryPathsFromNumstatZ(gitDiff(["-z", "--numstat"], a, b));
    const binaryPaths = new Set([
      ...binPaths(latest.baseSha, latest.lastReviewedSha),
      ...binPaths(input.baseSha, input.headSha),
    ]);
    const check = canCarryForwardCleanSync({
      prevRaw,
      currRaw,
      upstreamRaw,
      prevUnifiedDiff: gitDiff(["-U3"], latest.baseSha, latest.lastReviewedSha),
      currUnifiedDiff: gitDiff(["-U3"], input.baseSha, input.headSha),
      binaryPaths,
    });
    return check.ok ? { passedCase: latest, sourceFileCount: check.sourceFileCount, reason: check.reason } : null;
  } catch {
    return null;
  }
}
