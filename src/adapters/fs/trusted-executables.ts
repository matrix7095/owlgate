import { existsSync, realpathSync, statSync } from "node:fs";
import { delimiter, dirname, isAbsolute, join, resolve } from "node:path";

/** Finds programs that a project cannot have put there: nothing inside a Git repository counts, except the folders of known package managers. */

export const HOMEBREW_GIT_ROOTS = ["/opt/homebrew", "/usr/local/Homebrew", "/home/linuxbrew/.linuxbrew/Homebrew"] as const;
export type TrustedRoots = ReadonlySet<string>;

export const realPathOf = (path: string): string | null => { try { return realpathSync(path); } catch { return null; } };
export function realFile(path: string): string | null {
  const real = realPathOf(path);
  try { return real && statSync(real).isFile() ? real : null; } catch { return null; }
}
function realExecutable(path: string): string | null {
  const real = realFile(path);
  try { return real && (statSync(real).mode & 0o111) !== 0 ? real : null; } catch { return null; }
}

export function defaultTrustedGitRoots(homeDir: string, extraRoots: readonly string[] = []): TrustedRoots {
  const roots = [...HOMEBREW_GIT_ROOTS, join(homeDir, ".nvm"), join(homeDir, ".asdf"), join(homeDir, ".linuxbrew", "Homebrew"), ...extraRoots].filter((r) => r && isAbsolute(r)).map((r) => resolve(r));
  return new Set(roots.flatMap((root) => [root, realPathOf(root) ?? root]));
}

export function findUntrustedGitRoot(start: string, trusted?: TrustedRoots): string | null {
  for (let dir = resolve(start), parent = dirname(dir); ; dir = parent, parent = dirname(dir)) {
    if (existsSync(join(dir, ".git")) && !trusted?.has(dir) && !trusted?.has(realPathOf(dir) ?? dir)) return dir;
    if (parent === dir) return null;
  }
}
export const findGitRoot = (start: string): string | null => findUntrustedGitRoot(start);

/** The folders that a project does not control, each one once. */
export function filterTrustedDirs(dirs: readonly string[], trusted?: TrustedRoots): string[] {
  const seen = new Set<string>();
  return dirs.filter((dir) => {
    const real = dir && isAbsolute(dir) ? realPathOf(dir) : null;
    if (!real || findUntrustedGitRoot(dir, trusted) || findUntrustedGitRoot(real, trusted) || seen.has(real)) return false;
    return seen.add(real);
  });
}
export const filterTrustedPath = (pathValue: string | undefined, trusted?: TrustedRoots): string[] => filterTrustedDirs((pathValue ?? "").split(delimiter), trusted);

/** `invoked` is the path to start. For a shim of a multi-call program (mise, volta) that has to keep its own name. */
export function findExecutable(dirs: readonly string[], name: string, trusted?: TrustedRoots): { readonly invoked: string; readonly real: string } | null {
  for (const dir of dirs) {
    const invoked = join(dir, name), real = realExecutable(invoked);
    if (real && !findUntrustedGitRoot(dir, trusted) && !findUntrustedGitRoot(dirname(real), trusted)) return { invoked, real };
  }
  return null;
}

/** The repository that holds the program that is first on PATH, for the message about why it was skipped. */
export function findSkippedGitRoot(pathValue: string | undefined, name: string, trusted: TrustedRoots): string | null {
  for (const dir of (pathValue ?? "").split(delimiter)) {
    const real = dir && isAbsolute(dir) ? realExecutable(join(dir, name)) : null, root = real && (findUntrustedGitRoot(dir, trusted) ?? findUntrustedGitRoot(dirname(real), trusted));
    if (root) return root;
  }
  return null;
}

export function hasUntrustedExecutable(dir: string, name: string, trusted: TrustedRoots): boolean {
  const real = realExecutable(join(dir, name));
  return real !== null && findUntrustedGitRoot(dirname(real), trusted) !== null;
}
