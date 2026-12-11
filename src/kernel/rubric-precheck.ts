import { assertNever } from "./assert-never.js";
import { formatNewCommentPrecheckSection, scanUnifiedDiffNewComments, type NewCommentScanResult } from "./comment-scan.js";
import { isGeneratedArtifactPath } from "./policy.js";
import type { GlobMatcher } from "./risk.js";
import type { RubricDocument, RubricNamespace, RubricPrecheck, RubricStage } from "./rubrics.js";

const MAX_PRECHECK_GLOBS = 20;
const MAX_MIN_ADDED_LINES = 100_000;

export function parseRubricPrecheck(
  rawPre: unknown,
  expectedNamespace: RubricNamespace,
  stages: readonly RubricStage[],
  rawId: string,
  sourcePath: string,
): { readonly ok: true; readonly precheck: RubricPrecheck } | { readonly ok: false; readonly error: string } {
  if (!stages.includes("review")) {
    return { ok: false, error: `${sourcePath}: rubric "${rawId}" declares precheck, which requires stages to include "review".` };
  }
  if (!rawPre || typeof rawPre !== "object" || Array.isArray(rawPre) || typeof (rawPre as Record<string, unknown>)["kind"] !== "string") {
    return { ok: false, error: `${sourcePath}: rubric "${rawId}" precheck must be a mapping with a string kind.` };
  }
  const obj = rawPre as Record<string, unknown>;
  const kind = (obj["kind"] as string).trim();
  if (kind === "diff_new_comments") {
    if (expectedNamespace !== "owlgate") {
      return { ok: false, error: `${sourcePath}: rubric "${rawId}" cannot declare diff_new_comments precheck outside built-in owlgate/* rubrics.` };
    }
    return { ok: true, precheck: { kind: "diff_new_comments" } };
  }
  if (kind === "missing_companion_path") {
    const rawGlobs = obj["globs"];
    if (
      !Array.isArray(rawGlobs)
      || rawGlobs.length === 0
      || rawGlobs.length > MAX_PRECHECK_GLOBS
      || !rawGlobs.every((g) => typeof g === "string" && g.trim().length > 0)
    ) {
      return { ok: false, error: `${sourcePath}: rubric "${rawId}" missing_companion_path precheck requires globs (1-${MAX_PRECHECK_GLOBS} non-empty glob strings).` };
    }
    return { ok: true, precheck: { kind: "missing_companion_path", globs: rawGlobs.map((g) => (g as string).trim()) } };
  }
  if (kind === "min_added_lines") {
    const rawThreshold = obj["threshold"];
    if (typeof rawThreshold !== "number" || !Number.isInteger(rawThreshold) || rawThreshold < 1 || rawThreshold > MAX_MIN_ADDED_LINES) {
      return { ok: false, error: `${sourcePath}: rubric "${rawId}" min_added_lines precheck requires an integer threshold in 1..${MAX_MIN_ADDED_LINES}.` };
    }
    return { ok: true, precheck: { kind: "min_added_lines", threshold: rawThreshold } };
  }
  return { ok: false, error: `${sourcePath}: rubric "${rawId}" has unsupported precheck kind "${kind}".` };
}

export interface EvaluateRubricPrechecksInput {
  readonly docs: readonly RubricDocument[];
  readonly stage: RubricStage;
  readonly unifiedDiff?: string;
  readonly companionPaths?: readonly string[];
  readonly addedLines?: number;
}

export interface EvaluateRubricPrechecksResult {
  readonly skippedIds: ReadonlySet<string>;
  readonly sections: ReadonlyMap<string, string>;
}

const normPath = (p: string): string => p.replace(/^\/+/, "").replace(/\\/g, "/").trim();

function extractDiffPath(section: string): string | null {
  const lines = section.split("\n", 8).map((l) => l.replace(/\r$/, ""));
  for (const line of lines) {
    if (line.startsWith("+++ b/")) return line.slice(6).trim();
    if (line.startsWith('+++ "b/') && line.endsWith('"')) return line.slice(7, -1);
    if (line === "+++ /dev/null") return null;
  }
  return null;
}

export function countUnifiedDiffAddedLines(unifiedDiff: string): number {
  if (!unifiedDiff || !unifiedDiff.includes("diff --git ")) return 0;
  const sections = unifiedDiff.split(/(?=^diff --git )/m).filter(Boolean);
  let total = 0;
  for (const section of sections) {
    const file = extractDiffPath(section);
    if (!file || isGeneratedArtifactPath(file)) continue;
    let inHunk = false;
    for (const raw of section.split("\n")) {
      const line = raw.replace(/\r$/, "");
      if (line.startsWith("@@ ")) {
        inHunk = true;
        continue;
      }
      if (!inHunk) continue;
      if (line.startsWith("+") && !line.startsWith("+++ ")) total += 1;
    }
  }
  return total;
}

export function countNonGeneratedAddedLines(
  files: readonly { readonly path: string; readonly added: number }[],
): number {
  let total = 0;
  for (const file of files) {
    if (!isGeneratedArtifactPath(file.path) && Number.isFinite(file.added) && file.added > 0) {
      total += file.added;
    }
  }
  return total;
}

export function evaluateRubricPrechecks(
  input: EvaluateRubricPrechecksInput,
  glob: GlobMatcher,
): EvaluateRubricPrechecksResult {
  const skippedIds = new Set<string>();
  const sections = new Map<string, string>();
  if (input.stage !== "review") return { skippedIds, sections };

  let commentScan: NewCommentScanResult | null = null;
  let diffAddedLines: number | null = null;
  const companionNorm = input.companionPaths?.map(normPath).filter(Boolean);

  for (const doc of input.docs) {
    const precheck = doc.precheck;
    if (!precheck) continue;

    switch (precheck.kind) {
      case "diff_new_comments": {
        if (input.unifiedDiff === undefined) break;
        if (commentScan === null) commentScan = scanUnifiedDiffNewComments(input.unifiedDiff);
        const formatted = formatNewCommentPrecheckSection(commentScan);
        if (!formatted) skippedIds.add(doc.id);
        else sections.set(doc.id, formatted);
        break;
      }
      case "missing_companion_path": {
        if (companionNorm === undefined) break;
        const hasCompanion = companionNorm.some((p) => precheck.globs.some((g) => glob.match(g, p)));
        if (hasCompanion) skippedIds.add(doc.id);
        break;
      }
      case "min_added_lines": {
        let effectiveAdded: number | undefined = input.addedLines;
        if (input.unifiedDiff !== undefined) {
          if (diffAddedLines === null) diffAddedLines = countUnifiedDiffAddedLines(input.unifiedDiff);
          effectiveAdded = diffAddedLines;
        }
        if (effectiveAdded !== undefined && effectiveAdded < precheck.threshold) {
          skippedIds.add(doc.id);
        }
        break;
      }
      default:
        assertNever(precheck);
    }
  }

  return { skippedIds, sections };
}
