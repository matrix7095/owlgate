import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { parseGitConfigSection } from "../../kernel/git-output.js";
import { hasGitConfigEnv, runGit, runGitRaw, runGitWithStatus } from "./run.js";

/** Where a checkout and its Git directories are on disk. Reads files first, because the panel asks this for many worktrees at once. */

export interface GitDirs { readonly gitDir: string; readonly commonDir: string }

/** A stopped sequence can outlive REVERT_HEAD even with a clean index. Null means we couldn't tell. */
export function hasGitOperationInProgress(cwd: string): boolean | null {
  try {
    const gitDir = dirname(resolve(cwd, runGit(cwd, ["rev-parse", "--git-path", "sequencer"])));
    const entries = new Set(readdirSync(gitDir));
    const markers = ["sequencer", "MERGE_HEAD", "rebase-merge", "rebase-apply", "BISECT_START"];
    if (markers.some(name => entries.has(name))) return true;
    for (const ref of ["REVERT_HEAD", "CHERRY_PICK_HEAD"]) {
      if (entries.has(ref)) return true;
      // Reftable stores these per-worktree refs without loose files.
      if (!entries.has("reftable")) continue;
      const status = runGitWithStatus(cwd, ["show-ref", "--exists", ref])?.status;
      if (status === 0) return true;
      if (status !== 2) return null;
    }
    return false;
  } catch { return null; }
}

export const canonicalDiskPath = (p: string): string => {
  try { return realpathSync.native(p); } catch { return resolve(p); }
};

export function normalizeFsPath(p: string): string {
  let resolved = resolve(p);
  try { resolved = realpathSync.native(resolved); } catch {}
  return process.platform === "win32" ? resolved.replace(/\//g, "\\").toLowerCase() : resolved;
}
export const isSameFsPath = (a: string, b: string): boolean => normalizeFsPath(a) === normalizeFsPath(b);

export function readLinkedGitDirs(repoRoot: string): GitDirs | null {
  try {
    const dotGit = join(repoRoot, ".git");
    if (!existsSync(dotGit) || !statSync(dotGit).isFile()) return null;
    const m = /^gitdir:\s*(.+)$/m.exec(readFileSync(dotGit, "utf8"));
    if (!m?.[1]) return null;
    const gitDir = resolve(repoRoot, m[1].trim()), commonFile = join(gitDir, "commondir");
    return { gitDir, commonDir: existsSync(commonFile) ? resolve(gitDir, readFileSync(commonFile, "utf8").trim()) : gitDir };
  } catch { return null; }
}

export function resolveGitConfigPath(cwd: string): string | null {
  const dotGit = join(cwd, ".git");
  if (existsSync(dotGit)) {
    const st = statSync(dotGit), dir = st.isDirectory() ? dotGit : st.isFile() ? readLinkedGitDirs(cwd)?.commonDir : null;
    const cfg = dir ? join(dir, "config") : null;
    return cfg && existsSync(cfg) ? cfg : null;
  }
  return existsSync(join(cwd, "HEAD")) && existsSync(join(cwd, "config")) ? join(cwd, "config") : null;
}

export function readRegisteredLinkedWorktreePaths(primaryRoot: string): readonly string[] {
  try {
    const wtDir = join(primaryRoot, ".git", "worktrees");
    if (!existsSync(wtDir) || !statSync(wtDir).isDirectory()) return [];
    const out = new Set<string>();
    for (const entry of readdirSync(wtDir)) {
      const entryDir = join(wtDir, entry), gitdirFile = join(entryDir, "gitdir");
      if (!existsSync(gitdirFile) || !statSync(gitdirFile).isFile()) continue;
      const raw = readFileSync(gitdirFile, "utf8").trim();
      if (!raw) continue;
      const resolvedGit = resolve(entryDir, raw);
      const wtPath = basename(resolvedGit) === ".git" ? dirname(resolvedGit) : resolvedGit;
      out.add(wtPath);
      if (existsSync(wtPath)) out.add(canonicalDiskPath(wtPath));
    }
    return [...out];
  } catch { return []; }
}

function stripGitDirName(dirPath: string, fallback: string): string {
  const base = basename(dirPath);
  if (base === ".git") return basename(dirname(dirPath)) || fallback;
  return base.toLowerCase().endsWith(".git") && base.length > 4 ? base.slice(0, -4) : (base || fallback);
}

export function resolvePrimaryRepoName(repoRoot: string): string {
  const fallback = basename(repoRoot);
  try {
    if (existsSync(join(repoRoot, ".git"))) {
      const linked = readLinkedGitDirs(repoRoot);
      if (linked) return stripGitDirName(linked.commonDir, fallback);
    } else return stripGitDirName(repoRoot, fallback);
  } catch {}
  return fallback;
}

const GIT_TRUE = /^(?:true|yes|on|1)$/, GIT_FALSE = /^(?:false|no|off|0)$/;

/** What the config file says about `dotGitDir`, or null when Git has to answer. */
function configSaysPrimary(dotGitDir: string, primaryDir: string): boolean | null {
  const path = join(dotGitDir, "config");
  const core = !hasGitConfigEnv(true) && existsSync(path) ? parseGitConfigSection(readFileSync(path, "utf8"), "core", null) : null;
  if (!core) return null;
  const bare = core.get("bare")?.toLowerCase() ?? "", worktree = core.get("worktree");
  if (GIT_TRUE.test(bare) || (worktree !== undefined && !isSameFsPath(resolve(dotGitDir, worktree), primaryDir))) return false;
  return GIT_FALSE.test(bare) ? true : null;
}

function isNonBarePrimaryGitDir(dotGitDir: string, primaryDir: string): boolean {
  try {
    if (!existsSync(dotGitDir) || !statSync(dotGitDir).isDirectory() || !existsSync(join(dotGitDir, "HEAD"))) return false;
    return configSaysPrimary(dotGitDir, primaryDir)
      ?? (runGit(primaryDir, ["rev-parse", "--is-bare-repository"]).toLowerCase() === "false" && isSameFsPath(runGit(primaryDir, ["rev-parse", "--show-toplevel"]), primaryDir));
  } catch { return false; }
}

/** The first directory upward with a `.git` entry, or a bare repository. Null inside `.git` and outside a repository. */
function findRepository(cwd: string): { readonly dir: string; readonly bare: boolean } | null {
  for (let dir = resolve(cwd); basename(dir) !== ".git"; dir = dirname(dir)) {
    if (existsSync(join(dir, ".git"))) return { dir, bare: false };
    if (existsSync(join(dir, "HEAD")) && existsSync(join(dir, "objects"))) return { dir, bare: true };
    if (dirname(dir) === dir) return null;
  }
  return null;
}

/** The Git directories of `cwd` without starting Git, or null when only Git can tell. */
export function findGitDirs(cwd: string): GitDirs | null {
  try {
    const found = findRepository(cwd);
    if (!found) return null;
    const { dir, bare } = found, dotGit = join(dir, ".git");
    if (bare) return { gitDir: dir, commonDir: dir };
    if (!statSync(dotGit).isDirectory()) return readLinkedGitDirs(dir);
    return isNonBarePrimaryGitDir(dotGit, dir) ? { gitDir: dotGit, commonDir: dotGit } : null;
  } catch { return null; }
}

export function resolveRepoRoot(cwd: string): string {
  const found = process.env["GIT_DIR"] || process.env["GIT_WORK_TREE"] ? null : findRepository(cwd);
  const checkout = found && !found.bare ? found.dir : null;
  if (checkout) {
    const dotGit = join(checkout, ".git");
    // Git must validate gitfile targets and apply any per-worktree overrides.
    if (isNonBarePrimaryGitDir(dotGit, checkout) && !existsSync(join(dotGit, "config.worktree"))) return checkout;
  }
  // On POSIX even a trailing space or carriage return can belong to the directory name.
  const lineEnd = process.platform === "win32" ? /\r?\n$/ : /\n$/;
  const root = runGitRaw(cwd, ["rev-parse", "--show-toplevel"]).replace(lineEnd, "");
  return checkout && isSameFsPath(checkout, root) ? checkout : root;
}

export function resolvePrimaryRepoRoot(repoRoot: string): string | null {
  try {
    const linked = readLinkedGitDirs(repoRoot);
    if (!linked || linked.gitDir === linked.commonDir || basename(linked.commonDir) !== ".git") return null;
    const primary = dirname(linked.commonDir), norm = (p: string) => (process.platform === "win32" ? resolve(p).toLowerCase() : resolve(p));
    return norm(primary) === norm(repoRoot) ? null : isNonBarePrimaryGitDir(join(primary, ".git"), primary) ? primary : null;
  } catch { return null; }
}

export interface CheckoutRootInspection { readonly linkedPrimary: string | null; readonly effectivePrimary: string | null }

const NO_ROOTS: CheckoutRootInspection = { linkedPrimary: null, effectivePrimary: null };

export function inspectCheckoutRoots(checkoutPath: string): CheckoutRootInspection {
  try {
    const trimmed = checkoutPath.trim();
    // On macOS a look at /home can wait for the automounter.
    if (!trimmed || (process.platform === "darwin" && /^\/home(?:\/|$)/.test(trimmed))) return NO_ROOTS;
    const dotGit = join(trimmed, ".git");
    const st = statSync(dotGit, { throwIfNoEntry: false });
    if (st?.isFile()) {
      const prim = resolvePrimaryRepoRoot(trimmed);
      return { linkedPrimary: prim, effectivePrimary: prim ? canonicalDiskPath(prim) : null };
    }
    if (st?.isDirectory() && isNonBarePrimaryGitDir(dotGit, trimmed)) {
      return { linkedPrimary: null, effectivePrimary: canonicalDiskPath(trimmed) };
    }
  } catch {}
  return NO_ROOTS;
}

export function resolveEffectivePrimaryRoot(checkoutPath: string): string | null {
  return inspectCheckoutRoots(checkoutPath).effectivePrimary;
}
