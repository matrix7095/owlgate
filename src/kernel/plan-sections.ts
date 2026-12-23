export interface PlanSection { readonly level: number; readonly heading: string; readonly normalizedHeading: string; readonly pathKey: string; readonly body: string; }
export interface PlanSectionDiff { readonly changedHeadingKeys: ReadonlySet<string>; readonly unchangedHeadingKeys: ReadonlySet<string>; readonly changedSectionNames: readonly string[]; readonly hasChanges: boolean; readonly hasStructuredHeadings: boolean; readonly diffMarkdown: string; }

export const normalizePlanSectionHeading = (raw: string): string =>
  raw.trim().replace(/^#{1,6}\s+/, "").replace(/\s+#+$/, "").replace(/\s+/g, " ").toLowerCase();

/** The fence still open after `line`, or null. A one-line ```` ```code``` ```` span opens nothing, and a closing fence carries no text. */
export function stepMarkdownFence(open: string | null, line: string): string | null {
  const m = /^\s*(`{3,}|~{3,})([^]*)$/.exec(line), run = m?.[1] ?? "", rest = m?.[2] ?? "";
  if (open) return run[0] === open[0] && run.length >= open.length && !rest.trim() ? null : open;
  return run && !(run[0] === "`" && rest.includes("`")) ? run : null;
}

export function parsePlanMarkdownSections(markdown: string, maxLevel = 6): readonly PlanSection[] {
  const sections: PlanSection[] = [], stack: { level: number; norm: string }[] = [], counts = new Map<string, number>();
  let fence: string | null = null;
  let cur: { heading: string; norm: string; pathKey: string; lines: string[] } = { heading: "(preamble)", norm: "(preamble)", pathKey: "(preamble)", lines: [] };
  const flush = (): void => {
    if (cur.heading !== "(preamble)" || cur.lines.some((l) => l.trim())) sections.push({ level: stack.at(-1)?.level ?? 0, heading: cur.heading, normalizedHeading: cur.norm, pathKey: cur.pathKey, body: cur.lines.join("\n").trim() });
  };
  for (const line of markdown.replace(/\r\n/g, "\n").split("\n")) {
    const inFence = fence !== null;
    fence = stepMarkdownFence(fence, line);
    if (inFence || fence) { cur.lines.push(line); continue; }
    const hm = /^(#{1,6})\s+(.+?)(?:\s+#+)?\s*$/.exec(line);
    if (hm && hm[1]!.length <= maxLevel) {
      flush();
      const level = hm[1]!.length, heading = hm[2]!.trim(), norm = normalizePlanSectionHeading(heading);
      while (stack.length > 0 && stack[stack.length - 1]!.level >= level) stack.pop();
      stack.push({ level, norm });
      const basePath = stack.map((h) => h.norm).join(" > "), count = (counts.get(basePath) ?? 0) + 1;
      counts.set(basePath, count);
      cur = { heading, norm, pathKey: count > 1 ? `${basePath}#${count}` : basePath, lines: [] };
      continue;
    }
    cur.lines.push(line);
  }
  flush();
  return sections;
}

function buildCompactSectionLineDiff(prevBody: string, currBody: string): string {
  const prev = prevBody ? prevBody.split("\n") : [], curr = currBody ? currBody.split("\n") : [];
  if (prev.length > 350 || curr.length > 350) {
    return [...prev.slice(0, 60).map((l) => `- ${l}`), ...(prev.length > 60 ? [`- ... (${prev.length - 60} more removed lines)`] : []), ...curr.slice(0, 80).map((l) => `+ ${l}`), ...(curr.length > 80 ? [`+ ... (${curr.length - 80} more added lines)`] : [])].join("\n");
  }
  const m = prev.length, n = curr.length, dp = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1));
  for (let i = m - 1; i >= 0; i--) for (let j = n - 1; j >= 0; j--) dp[i]![j] = prev[i] === curr[j] ? dp[i + 1]![j + 1]! + 1 : Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!);
  const ops: [prefix: "  " | "- " | "+ ", line: string][] = [];
  let i = 0, j = 0;
  while (i < m && j < n) { if (prev[i] === curr[j]) { ops.push(["  ", prev[i++]!]); j++; } else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) ops.push(["- ", prev[i++]!]); else ops.push(["+ ", curr[j++]!]); }
  while (i < m) ops.push(["- ", prev[i++]!]);
  while (j < n) ops.push(["+ ", curr[j++]!]);
  const keep = new Uint8Array(ops.length);
  for (let k = 0; k < ops.length; k++) if (ops[k]![0] !== "  ") for (let c = Math.max(0, k - 2); c <= Math.min(ops.length - 1, k + 2); c++) keep[c] = 1;
  const out: string[] = [];
  let skipped = false;
  for (let k = 0; k < ops.length; k++) {
    if (!keep[k]) { skipped = true; continue; }
    if (skipped && out.length > 0) out.push("  ...");
    skipped = false; out.push(`${ops[k]![0]}${ops[k]![1]}`);
  }
  return out.join("\n");
}

export function computePlanSectionDiff(prevPlan: string, currPlan: string, maxChars = 16_000): PlanSectionDiff {
  const prevSections = parsePlanMarkdownSections(prevPlan), currSections = parsePlanMarkdownSections(currPlan);
  const prevByPath = new Map(prevSections.map((s) => [s.pathKey, s])), currByPath = new Map(currSections.map((s) => [s.pathKey, s]));
  const changedHeadingKeys = new Set<string>(), unchangedCandidates = new Set<string>(), changedSectionNames: string[] = [], diffChunks: string[] = [];
  for (const curr of currSections) {
    const prev = prevByPath.get(curr.pathKey);
    if (!prev || prev.body !== curr.body) {
      changedHeadingKeys.add(curr.normalizedHeading).add(curr.pathKey); changedSectionNames.push(curr.heading);
      diffChunks.push(!prev ? `### [ADDED] ${curr.heading}\n${curr.body ? curr.body.split("\n").map((l) => `+ ${l}`).join("\n") : "+ (empty section)"}` : `### [MODIFIED] ${curr.heading}\n${buildCompactSectionLineDiff(prev.body, curr.body)}`);
    } else unchangedCandidates.add(curr.normalizedHeading).add(curr.pathKey);
  }
  for (const prev of prevSections) {
    if (currByPath.has(prev.pathKey)) continue;
    changedHeadingKeys.add(prev.normalizedHeading).add(prev.pathKey); changedSectionNames.push(`${prev.heading} (removed)`);
    diffChunks.push(`### [REMOVED] ${prev.heading}\n${prev.body ? prev.body.split("\n").slice(0, 40).map((l) => `- ${l}`).join("\n") : "- (empty section)"}`);
  }
  const rawDiff = diffChunks.join("\n\n");
  return {
    changedHeadingKeys, unchangedHeadingKeys: new Set([...unchangedCandidates].filter((k) => !changedHeadingKeys.has(k))),
    changedSectionNames, hasChanges: changedSectionNames.length > 0 || prevPlan.replace(/\r\n/g, "\n").trim() !== currPlan.replace(/\r\n/g, "\n").trim(),
    hasStructuredHeadings: currSections.filter((s) => s.heading !== "(preamble)").length >= 2,
    diffMarkdown: rawDiff.length > maxChars ? `${rawDiff.slice(0, maxChars)}\n... (truncated at ${maxChars} characters; inspect full plan file for remaining edits)` : rawDiff,
  };
}

const words = (text: string): readonly string[] =>
  text.toLowerCase().match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]|[\p{L}\p{N}_]+/gu) ?? [];

const HAN_PAIR_OR_WORD = /(?=([\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]{2}))|[^\P{L}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}][\p{L}\p{N}_]{2,}/gu;

/** How much of their vocabulary two texts share, from 0 to 1. Each word counts once; Chinese and Japanese text counts by character pairs. */
export function wordOverlap(a: string, b: string): number {
  const bag = (text: string) => new Set([...text.toLowerCase().matchAll(HAN_PAIR_OR_WORD)].map((m) => m[1] ?? m[0]));
  const left = bag(a), right = bag(b);
  return left.size && right.size ? (2 * [...left].filter((w) => right.has(w)).length) / (left.size + right.size) : 0;
}

/** The share of words in the edited or removed sections that is still in the new version. 1 when only new text was added. */
export function planWordsKept(prevPlan: string, currPlan: string): number {
  const prev = parsePlanMarkdownSections(prevPlan), curr = parsePlanMarkdownSections(currPlan);
  const changed = (from: readonly PlanSection[], to: readonly PlanSection[]) => {
    const other = new Map(to.map((s) => [s.pathKey, s.body]));
    return from.filter((s) => other.get(s.pathKey) !== s.body).flatMap((s) => words(s.body));
  };
  const before = changed(prev, curr), left = new Map<string, number>();
  for (const w of changed(curr, prev)) left.set(w, (left.get(w) ?? 0) + 1);
  const kept = before.filter((w) => { const n = left.get(w) ?? 0; left.set(w, n - 1); return n > 0; }).length;
  return before.length ? kept / before.length : 1;
}
