export interface NewCommentHit {
  readonly file: string;
  readonly line: number;
  readonly text: string;
}

export interface NewCommentScanResult {
  readonly hits: readonly NewCommentHit[];
  readonly totalHits: number;
  readonly truncated: boolean;
}

type CommentSyntax = "slash" | "hash" | "css";

const MAX_HITS = 40;
const EXT_SYNTAX: Readonly<Record<string, CommentSyntax>> = {
  ".ts": "slash",
  ".tsx": "slash",
  ".js": "slash",
  ".mjs": "slash",
  ".py": "hash",
  ".sh": "hash",
  ".ps1": "hash",
  ".css": "css",
};

const DIRECTIVE_RE = /^(?:#!|#\s*requires\b|#\s*(?:noqa|type:\s*ignore|pragma:|pylint:|pyright:|mypy:|shellcheck\s+disable|fmt:|ruff:)|(?:\/\/|\/\*)\s*(?:eslint-(?:disable|enable)|@ts-(?:expect-error|ignore|nocheck)|biome-ignore|prettier-ignore|istanbul\s+ignore|c8\s+ignore|v8\s+ignore|stylelint-disable|SPDX-License-Identifier))/i;

function getFileSyntax(filePath: string): CommentSyntax | null {
  const lower = filePath.toLowerCase();
  const dot = lower.lastIndexOf(".");
  if (dot < 0) return null;
  return EXT_SYNTAX[lower.slice(dot)] ?? null;
}

export function extractDiffPath(section: string): string | null {
  const lines = section.split("\n", 8).map((l) => l.replace(/\r$/, ""));
  for (const line of lines) {
    if (line.startsWith("+++ b/")) return line.slice(6).trim();
    if (line.startsWith('+++ "b/') && line.endsWith('"')) return line.slice(7, -1);
    if (line === "+++ /dev/null") return null;
  }
  return null;
}

function stripQuotedLiterals(code: string, syntax: CommentSyntax): string {
  let out = "";
  let quote: string | null = null;
  for (let i = 0; i < code.length; i += 1) {
    const ch = code[i]!;
    if (quote) {
      if (ch === "\\" && i + 1 < code.length) { i += 1; out += "  "; continue; }
      if (ch === quote) quote = null;
      out += " ";
      continue;
    }
    if (ch === '"' || ch === "'" || (syntax === "slash" && ch === "`")) {
      quote = ch;
      out += " ";
      continue;
    }
    out += ch;
  }
  return out;
}

function extractAddedLineComment(rawLine: string, syntax: CommentSyntax, state: { inPyDocstring: string | null; inBlockComment: boolean }): string | null {
  const trimmed = rawLine.trim();
  if (!trimmed) return null;

  if (syntax === "hash") {
    if (state.inPyDocstring) {
      if (trimmed.includes(state.inPyDocstring)) state.inPyDocstring = null;
      return null;
    }
    if (/^(?:[rubf]{0,2})("""|''')/i.test(trimmed)) {
      const m = /^(?:[rubf]{0,2})("""|''')/i.exec(trimmed);
      const delim = m![1]!;
      const rest = trimmed.slice(m![0].length);
      if (!rest.includes(delim)) state.inPyDocstring = delim;
      return null;
    }
    const stripped = stripQuotedLiterals(rawLine, "hash");
    const idx = stripped.indexOf("#");
    if (idx < 0) return null;
    const comment = rawLine.slice(idx).trim();
    return DIRECTIVE_RE.test(comment) ? null : comment;
  }

  if (state.inBlockComment) {
    const endIdx = trimmed.indexOf("*/");
    if (endIdx >= 0) state.inBlockComment = false;
    return null;
  }

  const stripped = stripQuotedLiterals(rawLine, syntax);
  if (syntax === "slash") {
    const lineIdx = stripped.indexOf("//");
    const blockIdx = stripped.indexOf("/*");
    const idx = lineIdx >= 0 && blockIdx >= 0 ? Math.min(lineIdx, blockIdx) : Math.max(lineIdx, blockIdx);
    if (idx < 0) return null;
    const comment = rawLine.slice(idx).trim();
    if (comment.startsWith("/**")) {
      if (!comment.includes("*/")) state.inBlockComment = true;
      return null;
    }
    if (comment.startsWith("/*") && !comment.includes("*/")) state.inBlockComment = true;
    return DIRECTIVE_RE.test(comment) ? null : comment;
  }

  const blockIdx = stripped.indexOf("/*");
  if (blockIdx < 0) return null;
  const comment = rawLine.slice(blockIdx).trim();
  if (!comment.includes("*/")) state.inBlockComment = true;
  return DIRECTIVE_RE.test(comment) ? null : comment;
}

export function scanUnifiedDiffNewComments(unifiedDiff: string): NewCommentScanResult {
  if (!unifiedDiff || !unifiedDiff.includes("diff --git ")) {
    return { hits: [], totalHits: 0, truncated: false };
  }
  const sections = unifiedDiff.split(/(?=^diff --git )/m).filter(Boolean);
  const hits: NewCommentHit[] = [];
  let totalHits = 0;

  for (const section of sections) {
    const file = extractDiffPath(section);
    if (!file) continue;
    const syntax = getFileSyntax(file);
    if (!syntax) continue;

    let newLine = 0;
    let inHunk = false;
    const state = { inPyDocstring: null as string | null, inBlockComment: false };

    for (const raw of section.split("\n")) {
      const line = raw.replace(/\r$/, "");
      const hunkMatch = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
      if (hunkMatch) {
        newLine = Number.parseInt(hunkMatch[1]!, 10);
        inHunk = true;
        state.inPyDocstring = null;
        state.inBlockComment = false;
        continue;
      }
      if (!inHunk) continue;
      if (line.startsWith("+") && !line.startsWith("+++")) {
        const addedText = line.slice(1);
        const comment = extractAddedLineComment(addedText, syntax, state);
        if (comment) {
          totalHits += 1;
          if (hits.length < MAX_HITS) {
            hits.push({ file, line: newLine, text: comment.length > 140 ? `${comment.slice(0, 137)}...` : comment });
          }
        }
        newLine += 1;
      } else if (line.startsWith(" ")) {
        newLine += 1;
      }
    }
  }

  return { hits, totalHits, truncated: totalHits > hits.length };
}

export function formatNewCommentPrecheckSection(result: NewCommentScanResult): string | null {
  if (result.hits.length === 0) return null;
  const lines = [
    `#### Precheck: Newly Added Comments (${result.totalHits} hit${result.totalHits === 1 ? "" : "s"}${result.truncated ? `, showing first ${result.hits.length}` : ""})`,
    ...result.hits.map((h) => `- \`${h.file}:${h.line}\`: \`${h.text.replace(/`/g, "'")}\``),
  ];
  return lines.join("\n");
}
