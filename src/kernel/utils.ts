const VERSION_RE = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z]+(?:\.[0-9A-Za-z]+)*))?$/;

export const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  Boolean(v) && typeof v === "object" && !Array.isArray(v);

export const normalizeRepoPath = (p: string): string => p.trim().replace(/\\/g, "/").replace(/^(?:\.?\/)+/, "");
export const splitUnifiedDiffSections = (rawDiff: string): string[] =>
  rawDiff?.includes("diff --git ") ? rawDiff.split(/(?=^diff --git )/m).filter(Boolean) : [];

const GIT_QUOTE_ESCAPES: Readonly<Record<string, number>> = { a: 7, b: 8, t: 9, n: 10, v: 11, f: 12, r: 13, '"': 34, "\\": 92 };
const UTF8_DECODER = new TextDecoder(), UTF8_ENCODER = new TextEncoder();

/** Decodes a path git wrote in C-style quotes (`"b/\303\251.txt"`), or returns null when the escape is malformed. */
export function unquoteGitPath(quoted: string): string | null {
  const bytes: number[] = [];
  let i = 0;
  while (i < quoted.length) {
    const slash = quoted.indexOf("\\", i);
    const run = quoted.slice(i, slash === -1 ? quoted.length : slash);
    for (const b of UTF8_ENCODER.encode(run)) bytes.push(b);
    if (slash === -1) break;
    const next = quoted[slash + 1];
    const oct = /^[0-7]{3}/.exec(quoted.slice(slash + 1, slash + 4));
    if (oct) { bytes.push(Number.parseInt(oct[0], 8) & 0xff); i = slash + 4; }
    else if (next !== undefined && next in GIT_QUOTE_ESCAPES) { bytes.push(GIT_QUOTE_ESCAPES[next]!); i = slash + 2; }
    else return null;
  }
  return UTF8_DECODER.decode(new Uint8Array(bytes));
}

const quotedSide = (line: string, marker: string): string | null =>
  line.startsWith(`${marker} "`) && line.endsWith('"') ? unquoteGitPath(line.slice(marker.length + 2, -1)) : null;
const stripSidePrefix = (path: string | null, prefix: string): string | null => (path?.startsWith(prefix) ? path.slice(prefix.length) : null);

export function extractUnifiedDiffPath(section: string, opts?: { readonly skipDeleted?: boolean }): string | null {
  const skipDel = opts?.skipDeleted === true, lines = section.split("\n", 8).map((l) => l.replace(/\r$/, ""));
  let minusPath: string | null = null;
  for (const l of lines) {
    if (l === "+++ /dev/null") { if (skipDel) return null; continue; }
    if (l.startsWith("+++ b/")) return l.slice(6).trim();
    const plusQuoted = stripSidePrefix(quotedSide(l, "+++"), "b/");
    if (plusQuoted !== null) return plusQuoted;
    if (!skipDel && l.startsWith("rename to ")) return (l.startsWith('rename to "') ? quotedSide(l, "rename to") : null) ?? l.slice(10).trim();
    if (!skipDel && l.startsWith("--- a/")) minusPath = l.slice(6).trim();
    const minusQuoted = skipDel ? null : stripSidePrefix(quotedSide(l, "---"), "a/");
    if (minusQuoted !== null) minusPath = minusQuoted;
  }
  if (skipDel || minusPath) return skipDel ? null : minusPath;
  const m = /^diff --git (?:"a\/(.+?)"|a\/(.+?)) (?:"b\/(.+?)"|b\/(.+))$/.exec(lines[0] ?? "");
  if (!m) return null;
  return (m[3] !== undefined ? unquoteGitPath(m[3]) : m[4]) ?? (m[1] !== undefined ? unquoteGitPath(m[1]) : m[2]) ?? null;
}

export function normalizeVersion(raw: string | null | undefined): string | null {
  const t = raw?.trim() ?? "";
  return VERSION_RE.test(t) ? (t.startsWith("v") ? t.slice(1) : t) : null;
}

export function compareSemver(a: string, b: string): number {
  const ma = VERSION_RE.exec(a.trim());
  const mb = VERSION_RE.exec(b.trim());
  if (!ma || !mb) return a.localeCompare(b);
  for (let i = 1; i <= 3; i += 1) {
    const diff = Number.parseInt(ma[i]!, 10) - Number.parseInt(mb[i]!, 10);
    if (diff !== 0) return diff;
  }
  const pa = ma[4] ? ma[4].split(".") : [];
  const pb = mb[4] ? mb[4].split(".") : [];
  if (pa.length === 0 && pb.length === 0) return 0;
  if (pa.length === 0) return 1;
  if (pb.length === 0) return -1;
  for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) {
    const xa = pa[i];
    const xb = pb[i];
    if (xa === undefined) return -1;
    if (xb === undefined) return 1;
    if (xa === xb) continue;
    const na = /^\d+$/.test(xa) ? Number.parseInt(xa, 10) : null;
    const nb = /^\d+$/.test(xb) ? Number.parseInt(xb, 10) : null;
    if (na !== null && nb !== null) return na - nb;
    if (na !== null) return -1;
    if (nb !== null) return 1;
    return xa.localeCompare(xb);
  }
  return 0;
}
