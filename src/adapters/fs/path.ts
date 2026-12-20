import { lstatSync, readlinkSync, realpathSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

export function expandLeadingTilde(input: string, homeDir: string, platform: NodeJS.Platform = process.platform): string {
  const trimmed = input.trim();
  if (trimmed === "~") return homeDir;
  if (trimmed.startsWith("~/") || (platform === "win32" && trimmed.startsWith("~\\"))) {
    return join(homeDir, trimmed.slice(2));
  }
  return trimmed;
}

export function normalizePathFormat(input: string): string {
  if (!input) return "";
  let p = input.replace(/\\/g, "/");

  if (/^\/\/\?\/UNC\//i.test(p)) {
    p = `//${p.slice(8)}`;
  } else if (/^\/\/\?\/[A-Za-z]:/.test(p)) {
    p = p.slice(4);
  }

  const isUnc = p.startsWith("//");
  p = isUnc ? `//${p.slice(2).replace(/\/+/g, "/")}` : p.replace(/\/+/g, "/");

  if (/^[a-z]:(\/|$)/.test(p)) {
    p = `${p[0]!.toUpperCase()}${p.slice(1)}`;
  }

  if (p.length > 1 && p !== "//" && !/^[A-Z]:\/$/.test(p)) {
    p = p.replace(/\/+$/, "");
  }
  return p;
}

/**
 * Canonicalizes a worktree path before persisting or querying it:
 * resolves symlinks, Windows 8.3 short paths (e.g. `RUNNER~1`), and on-disk casing
 * via `realpathSync.native` when the path exists, then applies `normalizePathFormat`.
 */
export function normalizeWorktreePath(input: string): string {
  if (!input) return "";
  let resolved = input;
  try {
    resolved = realpathSync.native(input);
  } catch {
    resolved = input;
  }
  return normalizePathFormat(resolved);
}

/** Pure string key normalizer (no `realpathSync`): lower-cases Windows drive letters and UNC paths (unlike `normalizePathFormat`). */
export function normalizeWorktreePathKey(p: string | null | undefined): string {
  if (typeof p !== "string") return "";
  let s = p.trim().replace(/\\/g, "/");
  if (!s) return "";
  if (/^\/\/\?\/UNC\//i.test(s)) s = `//${s.slice(8)}`;
  else if (/^\/\/\?\/[A-Za-z]:/.test(s)) s = s.slice(4);
  if (/^\/+$/.test(s)) return "/";
  const isUnc = s.startsWith("//");
  s = isUnc ? `//${s.slice(2).replace(/\/+/g, "/")}` : s.replace(/\/+/g, "/");
  if (/^[A-Za-z]:\/+$/.test(s)) return `${s[0]!.toLowerCase()}:/`;
  if (s !== "//") s = s.replace(/\/+$/, "");
  return /^[A-Za-z]:(\/|$)/.test(s) || isUnc ? s.toLowerCase() : s;
}

/**
 * Where a write to `filePath` should land: the file a symlink points to (so dotfile-managed configs keep
 * their link), or `filePath` itself. A dangling link resolves to its target path.
 */
export function resolveWriteTarget(filePath: string): string {
  try { if (!lstatSync(filePath).isSymbolicLink()) return filePath; } catch { return filePath; }
  try { return realpathSync(filePath); } catch {}
  try { return resolve(dirname(filePath), readlinkSync(filePath)); } catch { return filePath; }
}
