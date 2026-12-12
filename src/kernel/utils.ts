const VERSION_RE = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z]+(?:\.[0-9A-Za-z]+)*))?$/;

export const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  Boolean(v) && typeof v === "object" && !Array.isArray(v);

export const normalizeRepoPath = (p: string): string => p.replace(/^\/+/, "").replace(/\\/g, "/").trim();
export const splitUnifiedDiffSections = (rawDiff: string): string[] =>
  rawDiff?.includes("diff --git ") ? rawDiff.split(/(?=^diff --git )/m).filter(Boolean) : [];

export function extractUnifiedDiffPath(section: string, opts?: { readonly skipDeleted?: boolean }): string | null {
  const skipDel = opts?.skipDeleted === true, lines = section.split("\n", 8).map((l) => l.replace(/\r$/, ""));
  let minusPath: string | null = null;
  for (const l of lines) {
    if (l === "+++ /dev/null") { if (skipDel) return null; continue; }
    if (l.startsWith("+++ b/")) return l.slice(6).trim();
    if (l.startsWith('+++ "b/') && l.endsWith('"')) return l.slice(7, -1);
    if (!skipDel && l.startsWith("rename to ")) return l.slice(10).trim();
    if (!skipDel && l.startsWith("--- a/")) minusPath = l.slice(6).trim();
    if (!skipDel && l.startsWith('--- "a/') && l.endsWith('"')) minusPath = l.slice(7, -1);
  }
  if (skipDel || minusPath) return skipDel ? null : minusPath;
  const m = /^diff --git (?:"a\/(.+?)"|a\/(.+?)) (?:"b\/(.+?)"|b\/(.+))$/.exec(lines[0] ?? "");
  return m?.[3] ?? m?.[4] ?? m?.[1] ?? m?.[2] ?? null;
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
