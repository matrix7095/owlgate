import { normalizeRepoPath } from "./utils.js";

export interface PureAdditiveDiff3Result {
  readonly ok: boolean;
  readonly blocks: number;
  readonly reason: string;
}

export function isAdditiveConflictEligiblePath(filePath: string): boolean {
  const norm = normalizeRepoPath(filePath);
  if (!norm) return false;
  const lower = norm.toLowerCase();
  const origBase = norm.slice(norm.lastIndexOf("/") + 1);
  const base = origBase.toLowerCase();
  if (lower.endsWith(".md") || lower.endsWith(".mdx")) return true;
  if (/^docs\/.+\.(?:rst|adoc|txt)$/.test(lower)) return true;
  if (
    lower.startsWith("tests/")
    || lower.startsWith("test/")
    || lower.startsWith("__tests__/")
    || lower.startsWith("src/test/")
    || lower.includes("/__tests__/")
    || lower.includes("/src/test/")
  ) return true;
  return /\.(?:test|spec)\.[a-z0-9]+$/.test(base)
    || /^test_.*\.py$/.test(base)
    || /_test\.(?:py|go|rs|ts|tsx|js|jsx|mjs|cjs)$/.test(base)
    || /^[A-Za-z0-9_]+(?:Test|Tests|Spec)\.(?:java|kt|cs)$/.test(origBase)
    || /^Test[A-Z][A-Za-z0-9_]*\.(?:java|kt|cs)$/.test(origBase);
}

export function isPureAdditiveDiff3Resolution(diff3Text: string, resolvedText: string): PureAdditiveDiff3Result {
  const lines = diff3Text.match(/[^\n]*\n|[^\n]+/g) ?? [];
  let i = 0, pos = 0, blocks = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    const openMatch = /^(<{7,}) /.exec(line);
    if (!openMatch) {
      if (!resolvedText.startsWith(line, pos)) return { ok: false, blocks, reason: "non_conflict_line_modified" };
      pos += line.length;
      i += 1;
      continue;
    }
    const mlen = openMatch[1]!.length;
    const baseMarkerRe = new RegExp(`^\\|{${mlen}} `);
    const sepMarkerRe = new RegExp(`^={${mlen}}\\r?\\n?$`);
    const endMarkerRe = new RegExp(`^>{${mlen}} `);
    i += 1;
    let ours = "", base = "", theirs = "";
    while (i < lines.length && !baseMarkerRe.test(lines[i]!)) {
      if (sepMarkerRe.test(lines[i]!)) return { ok: false, blocks, reason: "missing_diff3_base_marker" };
      ours += lines[i]!;
      i += 1;
    }
    if (i >= lines.length) return { ok: false, blocks, reason: "unterminated_conflict_block" };
    i += 1;
    while (i < lines.length && !sepMarkerRe.test(lines[i]!)) {
      base += lines[i]!;
      i += 1;
    }
    if (i >= lines.length) return { ok: false, blocks, reason: "unterminated_conflict_block" };
    i += 1;
    while (i < lines.length && !endMarkerRe.test(lines[i]!)) {
      theirs += lines[i]!;
      i += 1;
    }
    if (i >= lines.length) return { ok: false, blocks, reason: "unterminated_conflict_block" };
    i += 1;
    blocks += 1;
    if (base.length > 0) return { ok: false, blocks, reason: "non_empty_conflict_base" };
    if (ours.length === 0 || theirs.length === 0) return { ok: false, blocks, reason: "empty_conflict_side" };
    const oursFirst = ours + theirs, theirsFirst = theirs + ours;
    if (resolvedText.startsWith(oursFirst, pos)) pos += oursFirst.length;
    else if (resolvedText.startsWith(theirsFirst, pos)) pos += theirsFirst.length;
    else return { ok: false, blocks, reason: "conflict_resolution_modified" };
  }
  if (pos !== resolvedText.length) return { ok: false, blocks, reason: "trailing_resolved_content" };
  return blocks > 0 ? { ok: true, blocks, reason: "pure_additive_diff3_verified" } : { ok: false, blocks: 0, reason: "no_conflict_blocks" };
}
