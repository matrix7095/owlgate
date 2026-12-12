export function normalizeWorktreePath(p: string | null | undefined): string {
  if (typeof p !== "string") return "";
  let s = p.trim().replace(/\\/g, "/");
  if (!s) return "";
  if (/^\/\/\?\/UNC\//i.test(s)) {
    s = `//${s.slice(8)}`;
  } else if (/^\/\/\?\/[A-Za-z]:/.test(s)) {
    s = s.slice(4);
  }
  const isUnc = s.startsWith("//") && !/^\/+$/.test(s);
  if (/^\/+$/.test(s)) return "/";
  s = isUnc ? `//${s.slice(2).replace(/\/+/g, "/")}` : s.replace(/\/+/g, "/");
  if (/^[A-Za-z]:\/+$/.test(s)) return `${s[0]!.toLowerCase()}:/`;
  if (s !== "//") s = s.replace(/\/+$/, "");
  if (/^[A-Za-z]:(\/|$)/.test(s) || isUnc) {
    s = s.toLowerCase();
  }
  return s;
}

export function extractRepoIdFromWorktreeId(wsId: string | null | undefined): string | null {
  if (typeof wsId !== "string") return null;
  const idx = wsId.indexOf("::");
  if (idx <= 0) return null;
  const repoId = wsId.slice(0, idx).trim();
  return repoId || null;
}

export function extractPathFromWorktreeId(wsId: string | null | undefined): string | null {
  if (typeof wsId !== "string") return null;
  const idx = wsId.indexOf("::");
  if (idx === -1) return null;
  const rawPath = wsId.slice(idx + 2).trim();
  return rawPath || null;
}
