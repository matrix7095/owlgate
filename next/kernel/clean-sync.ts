import { isGeneratedArtifactPath } from "./policy.js";
import type { GlobMatcher } from "./risk.js";
import { extractUnifiedDiffPath, normalizeRepoPath, splitUnifiedDiffSections } from "./utils.js";

export interface RawDiffEntry { readonly path: string; readonly oldMode: string; readonly newMode: string; readonly oldBlob: string; readonly newBlob: string; readonly status: string; }
export interface CleanSyncCheckInput {
  readonly prevRaw: readonly RawDiffEntry[]; readonly currRaw: readonly RawDiffEntry[]; readonly upstreamRaw: readonly RawDiffEntry[];
  readonly prevUnifiedDiff: string; readonly currUnifiedDiff: string; readonly binaryPaths: ReadonlySet<string>;
  readonly extraGeneratedPaths?: readonly string[]; readonly glob?: GlobMatcher;
}
export interface CleanSyncCheckResult { readonly ok: boolean; readonly reason: string; readonly sourceFileCount: number; }
export interface MergeTreeCleanSyncInput {
  readonly prevRaw: readonly RawDiffEntry[]; readonly currRaw: readonly RawDiffEntry[]; readonly upstreamRaw: readonly RawDiffEntry[];
  readonly conflictedPaths: readonly string[]; readonly postMergeDiffRaw: readonly RawDiffEntry[];
  readonly verifiedAdditiveConflicts?: ReadonlySet<string>;
  readonly extraGeneratedPaths?: readonly string[]; readonly glob?: GlobMatcher;
}

const normPath = (p: string | null): string => (p ? normalizeRepoPath(p) : "");
const isBinarySection = (s: string): boolean => /^(?:Binary files .+ differ|GIT binary patch)\r?$/m.test(s);
const rawBlobKey = (e: RawDiffEntry): string => `${e.oldMode}|${e.newMode}|${e.oldBlob}|${e.newBlob}|${e.status}`;
const rawMetaKey = (e: RawDiffEntry): string => `${e.oldMode}|${e.newMode}|${e.status}`;

export function normalizeSourceDiffSections(rawDiff: string, extraGeneratedPaths?: readonly string[], glob?: GlobMatcher): ReadonlyMap<string, string> {
  const out = new Map<string, string>();
  for (const section of splitUnifiedDiffSections(rawDiff)) {
    const p = normPath(extractUnifiedDiffPath(section));
    if (!p || isGeneratedArtifactPath(p, extraGeneratedPaths, glob)) continue;
    const kept: string[] = [];
    for (const line of section.split("\n")) {
      const noCr = line.replace(/\r$/, "");
      if (/^index [0-9a-f]+\.\.[0-9a-f]+(?: \d+)?$/.test(noCr)) continue;
      kept.push(/^@@ -\d+(?:,\d+)? \+\d+(?:,\d+)? @@/.test(noCr) ? "@@" : line);
    }
    out.set(p, kept.join("\n"));
  }
  return out;
}

function partitionRawEntries(entries: readonly RawDiffEntry[], extraGeneratedPaths?: readonly string[], glob?: GlobMatcher) {
  const source = new Map<string, RawDiffEntry>(), gen = new Map<string, RawDiffEntry>();
  for (const e of entries) { const p = normPath(e.path); (isGeneratedArtifactPath(p, extraGeneratedPaths, glob) ? gen : source).set(p, e); }
  return { source, gen };
}

function checkUnexpectedGenerated(
  currGen: ReadonlyMap<string, RawDiffEntry>, prevGen: ReadonlyMap<string, RawDiffEntry>, upstreamPaths: ReadonlySet<string>, sc: number,
): CleanSyncCheckResult | null {
  for (const [label, left, right] of [["unexpected_generated_change", currGen, prevGen], ["unexpected_generated_removal", prevGen, currGen]] as const) {
    for (const [p, entry] of left) {
      const other = right.get(p);
      if ((!other || rawBlobKey(other) !== rawBlobKey(entry)) && !upstreamPaths.has(p)) return { ok: false, reason: `${label}:${p}`, sourceFileCount: sc };
    }
  }
  return null;
}

export function canCarryForwardCleanSync(input: CleanSyncCheckInput): CleanSyncCheckResult {
  if (input.currRaw.length === 0) return { ok: false, reason: "empty_current_diff", sourceFileCount: 0 };
  const prev = partitionRawEntries(input.prevRaw, input.extraGeneratedPaths, input.glob);
  const curr = partitionRawEntries(input.currRaw, input.extraGeneratedPaths, input.glob);
  const upstreamPaths = new Set(input.upstreamRaw.map((e) => normPath(e.path))), binaryNorm = new Set(Array.from(input.binaryPaths, normPath));
  const sc = curr.source.size;
  if (prev.source.size !== sc) return { ok: false, reason: "source_file_set_changed", sourceFileCount: sc };
  if (sc === 0) {
    if (prev.gen.size !== curr.gen.size) return { ok: false, reason: "generated_only_set_changed", sourceFileCount: 0 };
    for (const [p, c] of curr.gen) { const pe = prev.gen.get(p); if (!pe || rawBlobKey(pe) !== rawBlobKey(c)) return { ok: false, reason: "generated_only_blob_changed", sourceFileCount: 0 }; }
    return { ok: true, reason: "clean_sync_identical_generated_blobs", sourceFileCount: 0 };
  }
  const prevSecMap = normalizeSourceDiffSections(input.prevUnifiedDiff, input.extraGeneratedPaths, input.glob);
  const currSecMap = normalizeSourceDiffSections(input.currUnifiedDiff, input.extraGeneratedPaths, input.glob);
  for (const [p, currEntry] of curr.source) {
    const prevEntry = prev.source.get(p);
    if (!prevEntry || rawMetaKey(prevEntry) !== rawMetaKey(currEntry)) return { ok: false, reason: `source_mode_or_status_changed:${p}`, sourceFileCount: sc };
    const prevSec = prevSecMap.get(p), currSec = currSecMap.get(p);
    const isBin = binaryNorm.has(p) || (prevSec !== undefined && isBinarySection(prevSec)) || (currSec !== undefined && isBinarySection(currSec));
    if (isBin) { if (rawBlobKey(prevEntry) !== rawBlobKey(currEntry)) return { ok: false, reason: `binary_blob_changed:${p}`, sourceFileCount: sc }; }
    else if (prevSec === undefined || currSec === undefined) { if (rawBlobKey(prevEntry) !== rawBlobKey(currEntry)) return { ok: false, reason: `source_diff_missing:${p}`, sourceFileCount: sc }; }
    else if (prevSec !== currSec) return { ok: false, reason: `source_patch_changed:${p}`, sourceFileCount: sc };
  }
  return checkUnexpectedGenerated(curr.gen, prev.gen, upstreamPaths, sc) ?? { ok: true, reason: "clean_sync_identical_source_diff", sourceFileCount: sc };
}

export function evaluateMergeTreeCleanSync(input: MergeTreeCleanSyncInput): CleanSyncCheckResult {
  if (input.currRaw.length === 0) return { ok: false, reason: "empty_current_diff", sourceFileCount: 0 };
  const prev = partitionRawEntries(input.prevRaw, input.extraGeneratedPaths, input.glob);
  const curr = partitionRawEntries(input.currRaw, input.extraGeneratedPaths, input.glob);
  const post = partitionRawEntries(input.postMergeDiffRaw, input.extraGeneratedPaths, input.glob);
  const upstreamPaths = new Set(input.upstreamRaw.map((e) => normPath(e.path))), sc = curr.source.size;
  const verifiedAdditive = new Set(Array.from(input.verifiedAdditiveConflicts ?? [], normPath));
  if (sc === 0 || prev.source.size === 0) return { ok: false, reason: "generated_only_requires_blob_check", sourceFileCount: sc };
  for (const rawPath of input.conflictedPaths) {
    const p = normPath(rawPath);
    if (p && !isGeneratedArtifactPath(p, input.extraGeneratedPaths, input.glob) && !verifiedAdditive.has(p)) {
      return { ok: false, reason: `merge_tree_source_conflict:${p}`, sourceFileCount: sc };
    }
  }
  for (const [p] of post.source) {
    if (!verifiedAdditive.has(p)) return { ok: false, reason: `post_merge_source_changed:${p}`, sourceFileCount: sc };
  }
  for (const [p] of post.gen) if (!upstreamPaths.has(p)) return { ok: false, reason: `unexpected_generated_change:${p}`, sourceFileCount: sc };
  return checkUnexpectedGenerated(curr.gen, prev.gen, upstreamPaths, sc) ?? {
    ok: true,
    reason: verifiedAdditive.size > 0 ? "clean_sync_pure_additive_conflict" : "clean_sync_merge_tree_identical",
    sourceFileCount: sc,
  };
}
