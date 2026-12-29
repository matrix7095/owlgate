import { realpathSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { normalizeWorktreePathKey } from "../../kernel/path-key.js";
import { BoundedMap } from "./stat-cache.js";

const KEYS = new BoundedMap<string, string>(2048), MAX_MISSING_PARENTS = 8;

/** One key for a folder, whatever link leads to it. It also works for a worktree that was removed, through the nearest parent that still exists. */
export function canonicalProjectPathKey(path: string | null | undefined): string {
  if (!path?.trim()) return "";
  const known = KEYS.get(path);
  if (known !== undefined) return known;
  const resolved = resolveLinks(path);
  // Spaces and backslashes can be part of a POSIX directory name.
  const key = process.platform === "win32" || isWindowsPath(resolved)
    ? normalizeWorktreePathKey(resolved) : resolve(resolved);
  KEYS.set(path, key);
  return key;
}

/** macOS mounts `/home` on demand, so a look at a path there can hang. A Windows path means nothing on another system. */
const cannotLookUp = (path: string): boolean =>
  process.platform === "darwin" ? path === "/home" || path.startsWith("/home/") || isWindowsPath(path) : process.platform !== "win32" && isWindowsPath(path);
const isWindowsPath = (path: string): boolean => /^(?:[A-Za-z]:[\\/]|\\\\|\/\/[^/])/.test(path);

function resolveLinks(path: string): string {
  if (cannotLookUp(path)) return path;
  let parent = path, missing: readonly string[] = [];
  for (let depth = 0; depth <= MAX_MISSING_PARENTS; depth += 1) {
    try { return join(realpathSync.native(parent), ...missing); } catch {}
    const name = basename(parent), above = dirname(parent);
    if (!name || above === parent || (process.platform === "darwin" && above === "/home")) break;
    missing = [name, ...missing];
    parent = above;
  }
  return path;
}
