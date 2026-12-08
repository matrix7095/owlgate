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

/** Fail-closed clean-sync PASS carry-forward matcher (INV-16). */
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
    const latest = input.store.findLatestCase({
      role: "reviewer",
      kind: "review",
      repo: input.repo,
      branch: input.branch,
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
    const binPaths = (a: string, b: string) => parseBinaryPathsFromNumstatZ(gitDiff(["-z", "--numstat"], a, b));
    const binaryPaths = new Set([
      ...binPaths(latest.baseSha, latest.lastReviewedSha),
      ...binPaths(input.baseSha, input.headSha),
    ]);
    const check = canCarryForwardCleanSync({
      prevRaw: rawDiff(latest.baseSha, latest.lastReviewedSha),
      currRaw: rawDiff(input.baseSha, input.headSha),
      upstreamRaw: latest.baseSha === input.baseSha ? [] : rawDiff(latest.baseSha, input.baseSha),
      prevUnifiedDiff: gitDiff(["-U3"], latest.baseSha, latest.lastReviewedSha),
      currUnifiedDiff: gitDiff(["-U3"], input.baseSha, input.headSha),
      binaryPaths,
    });
    return check.ok ? { passedCase: latest, sourceFileCount: check.sourceFileCount, reason: check.reason } : null;
  } catch {
    return null;
  }
}
