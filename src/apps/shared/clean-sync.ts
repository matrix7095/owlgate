import { isCommitAncestor, runGitRaw } from "../../adapters/git/index.js";
import type { SqliteV1Store } from "../../adapters/sqlite/store.js";
import type { RiskTier } from "../../kernel/risk.js";
import { canCarryForwardCleanSync, type RawDiffEntry } from "../../kernel/roles.js";
import type { CaseRecord } from "../../ports/store.js";

export interface CleanSyncCandidateInput {
  readonly repoRoot: string;
  readonly store: SqliteV1Store;
  readonly repo: string;
  readonly branch: string;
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

export function parseRawDiffZ(raw: string): readonly RawDiffEntry[] {
  if (!raw) return [];
  const tokens = raw.split("\0");
  const out: RawDiffEntry[] = [];
  for (let i = 0; i + 1 < tokens.length; i += 2) {
    const meta = tokens[i];
    const path = tokens[i + 1];
    if (!meta || !path) continue;
    const trimmed = meta.startsWith(":") ? meta.slice(1) : meta;
    const parts = trimmed.trim().split(/\s+/);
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
  if (!raw) return out;
  for (const entry of raw.split("\0")) {
    if (!entry) continue;
    const parts = entry.split("\t");
    if (parts.length >= 3 && parts[0] === "-" && parts[1] === "-") {
      const pathPart = parts.slice(2).join("\t");
      if (pathPart) out.add(pathPart);
    }
  }
  return out;
}

function collectRawDiffEntries(repoRoot: string, baseSha: string, headSha: string): readonly RawDiffEntry[] {
  const raw = runGitRaw(repoRoot, ["diff", "--raw", "-z", "--no-renames", "--no-ext-diff", baseSha, headSha]);
  return parseRawDiffZ(raw);
}

function collectBinaryPaths(repoRoot: string, baseSha: string, headSha: string): ReadonlySet<string> {
  const raw = runGitRaw(repoRoot, ["diff", "-z", "--numstat", "--no-renames", "--no-ext-diff", baseSha, headSha]);
  return parseBinaryPathsFromNumstatZ(raw);
}

/**
 * Fail-closed clean-sync PASS carry-forward matcher (INV-16).
 * Catches all git/storage errors internally and returns `null` on any uncertainty so
 * callers always fall through to normal review / `unreviewed_head` deny (never fail-open).
 */
export function findCleanSyncPassedCase(input: CleanSyncCandidateInput): CleanSyncMatch | null {
  try {
    if (input.riskTier === "L2") return null;
    if (input.usedRollingParentFallback || input.hasExplicitBase) return null;
    if (!input.branch || input.branch === "HEAD") return null;

    // Look up strictly by (repo, branch) — never via worktreePath fallback — and require the
    // LATEST case to be a genuine `pass` (never bypass a newer `block`/`human`/`running` case).
    const latest = input.store.findLatestCase({
      role: "reviewer",
      kind: "review",
      repo: input.repo,
      branch: input.branch,
    });
    if (!latest || latest.status !== "pass") return null;
    if (!latest.baseSha || !latest.lastReviewedSha) return null;
    if (latest.lastReviewedSha === input.headSha) return null;

    // Base must not move backward, and newBase must be an ancestor of headSha.
    if (!isCommitAncestor(input.repoRoot, latest.baseSha, input.baseSha)) return null;
    if (!isCommitAncestor(input.repoRoot, input.baseSha, input.headSha)) return null;

    const prevRaw = collectRawDiffEntries(input.repoRoot, latest.baseSha, latest.lastReviewedSha);
    const currRaw = collectRawDiffEntries(input.repoRoot, input.baseSha, input.headSha);
    const upstreamRaw =
      latest.baseSha === input.baseSha
        ? []
        : collectRawDiffEntries(input.repoRoot, latest.baseSha, input.baseSha);

    const prevBinaries = collectBinaryPaths(input.repoRoot, latest.baseSha, latest.lastReviewedSha);
    const currBinaries = collectBinaryPaths(input.repoRoot, input.baseSha, input.headSha);
    const binaryPaths = new Set<string>([...prevBinaries, ...currBinaries]);

    const prevUnifiedDiff = runGitRaw(input.repoRoot, [
      "diff",
      "--no-ext-diff",
      "--no-renames",
      "-U3",
      latest.baseSha,
      latest.lastReviewedSha,
    ]);
    const currUnifiedDiff = runGitRaw(input.repoRoot, [
      "diff",
      "--no-ext-diff",
      "--no-renames",
      "-U3",
      input.baseSha,
      input.headSha,
    ]);

    const check = canCarryForwardCleanSync({
      prevRaw,
      currRaw,
      upstreamRaw,
      prevUnifiedDiff,
      currUnifiedDiff,
      binaryPaths,
    });
    if (!check.ok) return null;

    return {
      passedCase: latest,
      sourceFileCount: check.sourceFileCount,
      reason: check.reason,
    };
  } catch {
    return null;
  }
}
