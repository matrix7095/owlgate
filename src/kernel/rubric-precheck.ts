import { assertNever } from "./assert-never.js";
import { extractDiffPath, formatNewCommentPrecheckSection, scanUnifiedDiffNewComments, type NewCommentScanResult } from "./comment-scan.js";
import { isGeneratedArtifactPath } from "./policy.js";
import type { GlobMatcher } from "./risk.js";
import type { RubricDocument, RubricNamespace, RubricPrecheck, RubricStage } from "./rubrics.js";
import { isPlainObject, normalizeRepoPath, splitUnifiedDiffSections } from "./utils.js";

const MAX_PRECHECK_GLOBS = 20;
const MAX_MIN_ADDED_LINES = 100_000;
const isNonEmptyString = (v: unknown): v is string => typeof v === "string" && v.trim().length > 0;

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
  const rawKind = isPlainObject(rawPre) ? rawPre["kind"] : null;
  if (!isPlainObject(rawPre) || typeof rawKind !== "string") {
    return { ok: false, error: `${sourcePath}: rubric "${rawId}" precheck must be a mapping with a string kind.` };
  }
  const kind = rawKind.trim();
  if (kind === "review_behavior" && expectedNamespace === "owlgate") return { ok: true, precheck: { kind } };
  if (kind === "diff_new_comments") {
    if (expectedNamespace !== "owlgate") {
      return { ok: false, error: `${sourcePath}: rubric "${rawId}" cannot declare diff_new_comments precheck outside built-in owlgate/* rubrics.` };
    }
    return { ok: true, precheck: { kind: "diff_new_comments" } };
  }
  if (kind === "missing_companion_path") {
    const rawGlobs = rawPre["globs"];
    if (
      !Array.isArray(rawGlobs)
      || rawGlobs.length === 0
      || rawGlobs.length > MAX_PRECHECK_GLOBS
      || !rawGlobs.every(isNonEmptyString)
    ) {
      return { ok: false, error: `${sourcePath}: rubric "${rawId}" missing_companion_path precheck requires globs (1-${MAX_PRECHECK_GLOBS} non-empty glob strings).` };
    }
    return { ok: true, precheck: { kind: "missing_companion_path", globs: rawGlobs.map((g) => g.trim()) } };
  }
  if (kind === "min_added_lines") {
    const rawThreshold = rawPre["threshold"];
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
  readonly extraGeneratedPaths?: readonly string[];
}

export interface EvaluateRubricPrechecksResult {
  readonly skippedIds: ReadonlySet<string>;
  readonly sections: ReadonlyMap<string, string>;
}

export function countUnifiedDiffAddedLines(unifiedDiff: string, extraGeneratedPaths?: readonly string[], glob?: GlobMatcher): number {
  const sections = splitUnifiedDiffSections(unifiedDiff);
  if (sections.length === 0) return 0;
  let total = 0;
  for (const section of sections) {
    const file = extractDiffPath(section);
    if (!file || isGeneratedArtifactPath(file, extraGeneratedPaths, glob)) continue;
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
  extraGeneratedPaths?: readonly string[],
  glob?: GlobMatcher,
): number {
  let total = 0;
  for (const file of files) {
    if (!isGeneratedArtifactPath(file.path, extraGeneratedPaths, glob) && Number.isFinite(file.added) && file.added > 0) {
      total += file.added;
    }
  }
  return total;
}

const behaviorSignals = [
  ["Delivery", /send|deliver|notify|acknowledg|retry|retries|webhook|alert/i],
  ["State", /persist|state|cache|store|save|rollback|restart|snapshot|pending|session/i],
  ["Inputs", /config|default|parse|normaliz|currency|amount|\bunits?\b|format|validat|options?|exitCode/i],
  ["UI", /setState|useEffect|render|onClick|onPress|navigate|selected|setView|setData/i],
] as const;

function behaviorChecks(body: string, diff: string, extra: readonly string[] | undefined, glob: GlobMatcher) {
  const hits = new Set<string>();
  for (const section of splitUnifiedDiffSections(diff)) {
    const path = extractDiffPath(section);
    if (!path || isGeneratedArtifactPath(path, extra, glob) || /\.(mdx?|rst)$/i.test(path)) continue;
    for (const line of section.split("\n")) {
      if (!/^[+-]/.test(line) || /^(\+\+\+|---) /.test(line)) continue;
      for (const [key, pattern] of behaviorSignals) if (pattern.test(line)) hits.add(key);
    }
    if (hits.size === behaviorSignals.length) break;
  }
  return hits.size ? body.split("\n").filter(line => !line.startsWith("- ") || hits.has(line.slice(2, line.indexOf(":")))).join("\n") : null;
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
  const companionNorm = input.companionPaths?.map(normalizeRepoPath).filter(Boolean);

  for (const doc of input.docs) {
    const precheck = doc.precheck;
    if (!precheck) continue;

    switch (precheck.kind) {
      case "review_behavior": {
        if (input.unifiedDiff === undefined) break;
        const checks = behaviorChecks(doc.body, input.unifiedDiff, input.extraGeneratedPaths, glob);
        if (checks) sections.set(doc.id, checks);
        else skippedIds.add(doc.id);
        break;
      }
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
          if (diffAddedLines === null) diffAddedLines = countUnifiedDiffAddedLines(input.unifiedDiff, input.extraGeneratedPaths, glob);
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
