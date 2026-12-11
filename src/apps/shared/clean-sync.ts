import {
  isCommitAncestor, localBranchExists, runGitRaw, runMergeTreeWriteTree, tryGetCommitMergeBase,
} from "../../adapters/git/index.js";
import type { SqliteV1Store } from "../../adapters/sqlite/store.js";
import { isGeneratedArtifactPath } from "../../kernel/policy.js";
import type { RiskTier } from "../../kernel/risk.js";
import { canCarryForwardCleanSync, evaluateMergeTreeCleanSync, type RawDiffEntry } from "../../kernel/roles.js";
import type { CaseRecord } from "../../ports/store.js";

export interface CleanSyncCandidateInput {
  readonly repoRoot: string; readonly store: SqliteV1Store; readonly repo: string; readonly branch: string;
  readonly worktreePath?: string; readonly baseSha: string; readonly headSha: string; readonly riskTier: RiskTier;
  readonly usedRollingParentFallback: boolean; readonly hasExplicitBase: boolean;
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
  runGitRaw(repoRoot, ["-c", "core.quotePath=false", "diff", "--no-ext-diff", "--no-textconv", "--no-color",
    "--src-prefix=a/", "--dst-prefix=b/", fromRef, toRef, ...(paths?.length ? ["--", ...paths] : [])]);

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

const rawDiffZ = (repoRoot: string, a: string, b: string) =>
  parseRawDiffZ(runGitRaw(repoRoot, ["diff", "--no-renames", "--no-ext-diff", "--raw", "-z", a, b]));

export function computeIncrementalDeltaSinceReviewed(
  repoRoot: string, oldBaseSha: string, oldHeadSha: string, newBaseSha: string, newHeadSha: string,
): IncrementalDeltaResult {
  try {
    if (oldBaseSha === newBaseSha) {
      const files = rawDiffZ(repoRoot, oldHeadSha, newHeadSha).map((e) => e.path).filter((p) => !isGeneratedArtifactPath(p));
      return { ok: true, mode: "same_base", nonGeneratedFiles: files, diff: files.length ? runPinnedDiff(repoRoot, oldHeadSha, newHeadSha, files) : "" };
    }
    if (isCommitAncestor(repoRoot, oldHeadSha, newHeadSha) && isCommitAncestor(repoRoot, newBaseSha, newHeadSha) &&
      tryGetCommitMergeBase(repoRoot, oldHeadSha, newBaseSha) === oldBaseSha) {
      const mt = runMergeTreeWriteTree(repoRoot, oldHeadSha, newBaseSha);
      if (mt.ok) {
        const conflicted = [...new Set(mt.conflictedPaths.filter((p) => !isGeneratedArtifactPath(p)))];
        const cSet = new Set(conflicted);
        const clean = [...new Set(rawDiffZ(repoRoot, mt.treeOid, newHeadSha).map((e) => e.path).filter((p) => !isGeneratedArtifactPath(p) && !cSet.has(p)))];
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

export function findCleanSyncPassedCase(input: CleanSyncCandidateInput): CleanSyncMatch | null {
  try {
    if (input.riskTier === "L2" || input.usedRollingParentFallback || input.hasExplicitBase || !input.branch || input.branch === "HEAD") return null;
    const latest = findEffectiveLatestReviewCase(input.store, input.repoRoot, {
      repo: input.repo, branch: input.branch, ...(input.worktreePath ? { worktreePath: input.worktreePath } : {}), headSha: input.headSha,
    });
    if (!latest || latest.status !== "pass" || !latest.baseSha || !latest.lastReviewedSha || latest.lastReviewedSha === input.headSha) return null;
    if (!isCommitAncestor(input.repoRoot, latest.baseSha, input.baseSha) || !isCommitAncestor(input.repoRoot, input.baseSha, input.headSha)) return null;

    const gitDiff = (flags: readonly string[], a: string, b: string) =>
      runGitRaw(input.repoRoot, ["diff", "--no-renames", "--no-ext-diff", ...flags, a, b]);
    const prevRaw = rawDiffZ(input.repoRoot, latest.baseSha, latest.lastReviewedSha);
    const currRaw = rawDiffZ(input.repoRoot, input.baseSha, input.headSha);
    const upstreamRaw = latest.baseSha === input.baseSha ? [] : rawDiffZ(input.repoRoot, latest.baseSha, input.baseSha);

    if (latest.baseSha !== input.baseSha && isCommitAncestor(input.repoRoot, latest.lastReviewedSha, input.headSha) &&
      tryGetCommitMergeBase(input.repoRoot, latest.lastReviewedSha, input.baseSha) === latest.baseSha) {
      const mt = runMergeTreeWriteTree(input.repoRoot, latest.lastReviewedSha, input.baseSha);
      if (mt.ok) {
        const mc = evaluateMergeTreeCleanSync({
          prevRaw, currRaw, upstreamRaw, conflictedPaths: mt.conflictedPaths, postMergeDiffRaw: rawDiffZ(input.repoRoot, mt.treeOid, input.headSha),
        });
        if (mc.ok) return { passedCase: latest, sourceFileCount: mc.sourceFileCount, reason: mc.reason };
        if (mc.reason !== "generated_only_requires_blob_check") return null;
      }
    }
    const bin = (a: string, b: string) => parseBinaryPathsFromNumstatZ(gitDiff(["-z", "--numstat"], a, b));
    const check = canCarryForwardCleanSync({
      prevRaw, currRaw, upstreamRaw,
      prevUnifiedDiff: gitDiff(["-U3"], latest.baseSha, latest.lastReviewedSha),
      currUnifiedDiff: gitDiff(["-U3"], input.baseSha, input.headSha),
      binaryPaths: new Set([...bin(latest.baseSha, latest.lastReviewedSha), ...bin(input.baseSha, input.headSha)]),
    });
    return check.ok ? { passedCase: latest, sourceFileCount: check.sourceFileCount, reason: check.reason } : null;
  } catch { return null; }
}
