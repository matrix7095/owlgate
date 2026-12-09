import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";

const GIT_MAX_BUFFER = 64 * 1024 * 1024;
const INCLUDE_RE = /^\s*\[(?:include|includeIf)\b/im;

export function runGit(cwd: string, args: readonly string[], input?: string): string {
  return runGitRaw(cwd, args, input).trim();
}

export function runGitRaw(cwd: string, args: readonly string[], input?: string): string {
  return execFileSync("git", [...args], {
    cwd,
    input,
    encoding: "utf8",
    maxBuffer: GIT_MAX_BUFFER,
    stdio: [input !== undefined ? "pipe" : "ignore", "pipe", "pipe"],
  });
}

function tryRunGit(cwd: string, args: readonly string[]): string | null {
  try {
    return runGit(cwd, args);
  } catch {
    return null;
  }
}

export function normalizeFsPath(p: string): string {
  let resolved = resolve(p);
  try {
    resolved = realpathSync.native(resolved);
  } catch {
  }
  return process.platform === "win32" ? resolved.replace(/\//g, "\\").toLowerCase() : resolved;
}

export function isSameFsPath(a: string, b: string): boolean {
  return normalizeFsPath(a) === normalizeFsPath(b);
}

export function parseNumstatZ(
  raw: string,
): Array<{ readonly path: string; readonly added: number; readonly deleted: number }> {
  const tokens = raw.split("\0");
  const out: Array<{ readonly path: string; readonly added: number; readonly deleted: number }> = [];
  for (let i = 0; i < tokens.length; i++) {
    const entry = tokens[i];
    if (!entry) continue;
    const parts = entry.split("\t");
    if (parts.length < 3) continue;
    const added = parts[0] === "-" ? 0 : Number.parseInt(parts[0] ?? "0", 10) || 0;
    const deleted = parts[1] === "-" ? 0 : Number.parseInt(parts[1] ?? "0", 10) || 0;
    const pathPart = parts.slice(2).join("\t");
    const path = pathPart === "" ? (tokens[i + 2] || tokens[i + 1]) : pathPart;
    if (pathPart === "") i += 2;
    if (path) out.push({ path, added, deleted });
  }
  return out;
}

export const resolveGitDir = (cwd: string): string => runGit(cwd, ["rev-parse", "--absolute-git-dir"]);
export const resolveCurrentBranch = (cwd: string): string => runGit(cwd, ["rev-parse", "--abbrev-ref", "HEAD"]);

const hasGitConfigEnv = (includeWorkTree = false): boolean =>
  Boolean(
    process.env["GIT_DIR"] ||
      (includeWorkTree && process.env["GIT_WORK_TREE"]) ||
      process.env["GIT_CONFIG_GLOBAL"] ||
      process.env["GIT_CONFIG_PARAMETERS"],
  );

function readGitConfigSection(
  configPath: string,
  sectionRe: RegExp,
  abortRe?: RegExp,
  firstWins = false,
): ReadonlyMap<string, string> | null {
  const raw = readFileSync(configPath, "utf8");
  if (INCLUDE_RE.test(raw) || (abortRe && abortRe.test(raw))) return null;
  let active = false;
  const entries = new Map<string, string>();
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#") || trimmed.startsWith(";")) continue;
    if (trimmed.startsWith("[")) {
      active = sectionRe.test(trimmed);
      continue;
    }
    if (!active) continue;
    const eq = trimmed.indexOf("=");
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim().toLowerCase();
    let val = trimmed.slice(eq + 1).trim();
    if (val.startsWith('"') && val.endsWith('"') && val.length >= 2) {
      if (val.includes("\\")) return null;
      val = val.slice(1, -1);
    } else {
      val = val.replace(/\s+[#;].*$/, "").trim();
    }
    if (firstWins && (!val || entries.has(key))) continue;
    entries.set(key, val);
  }
  return entries;
}

function isNonBarePrimaryGitDir(dotGitDir: string, primaryDir: string): boolean {
  try {
    if (!existsSync(dotGitDir) || !statSync(dotGitDir).isDirectory() || !existsSync(join(dotGitDir, "HEAD"))) {
      return false;
    }
    const cfgPath = join(dotGitDir, "config");
    if (!hasGitConfigEnv(true) && existsSync(cfgPath)) {
      const core = readGitConfigSection(cfgPath, /^\[core\]$/i);
      if (core) {
        const bareRaw = core.get("bare")?.toLowerCase();
        const bare =
          bareRaw === "true" || bareRaw === "yes" || bareRaw === "on" || bareRaw === "1"
            ? true
            : bareRaw === "false" || bareRaw === "no" || bareRaw === "off" || bareRaw === "0"
              ? false
              : null;
        if (bare === true) return false;
        const wt = core.get("worktree");
        if (wt !== undefined && !isSameFsPath(resolve(dotGitDir, wt), primaryDir)) return false;
        if (bare === false) return true;
      }
    }
    if (runGit(primaryDir, ["rev-parse", "--is-bare-repository"]).toLowerCase() !== "false") return false;
    return isSameFsPath(runGit(primaryDir, ["rev-parse", "--show-toplevel"]), primaryDir);
  } catch {
    return false;
  }
}

export function resolveRepoRoot(cwd: string): string {
  if (!process.env["GIT_DIR"] && !process.env["GIT_WORK_TREE"]) {
    let cur = resolve(cwd);
    while (true) {
      if (basename(cur) === ".git") break;
      const dotGit = join(cur, ".git");
      if (existsSync(dotGit)) {
        try {
          if (statSync(dotGit).isDirectory() && !isNonBarePrimaryGitDir(dotGit, cur)) break;
        } catch {
          break;
        }
        return cur;
      }
      if (existsSync(join(cur, "HEAD")) && existsSync(join(cur, "objects"))) break;
      const parent = dirname(cur);
      if (parent === cur) break;
      cur = parent;
    }
  }
  return runGit(cwd, ["rev-parse", "--show-toplevel"]);
}

export function resolveDefaultBranch(cwd: string, fallbackBranch?: string): string {
  const raw = tryRunGit(cwd, [
    "for-each-ref",
    "--format=%(refname)\t%(symref)",
    "refs/remotes/origin/HEAD",
    "refs/heads/main",
    "refs/heads/master",
    "refs/remotes/origin/main",
    "refs/remotes/origin/master",
  ]);
  if (raw !== null) {
    const refs = new Map<string, string>();
    for (const line of raw.split(/\r?\n/)) {
      const [refname, symref = ""] = line.split("\t");
      if (refname) refs.set(refname, symref);
    }
    const originHead = refs.get("refs/remotes/origin/HEAD");
    if (originHead?.startsWith("refs/remotes/origin/")) {
      const name = originHead.slice("refs/remotes/origin/".length);
      if (name) return name;
    }
    for (const prefix of ["refs/heads/", "refs/remotes/origin/"]) {
      for (const candidate of ["main", "master"]) {
        if (refs.has(`${prefix}${candidate}`)) return candidate;
      }
    }
  }
  return fallbackBranch || tryRunGit(cwd, ["rev-parse", "--abbrev-ref", "HEAD"]) || "main";
}

function readLinkedGitDirs(repoRoot: string): { readonly gitDir: string; readonly commonDir: string } | null {
  try {
    const dotGit = join(repoRoot, ".git");
    if (!existsSync(dotGit) || !statSync(dotGit).isFile()) return null;
    const m = /^gitdir:\s*(.+)$/m.exec(readFileSync(dotGit, "utf8"));
    if (!m?.[1]) return null;
    const gitDir = resolve(repoRoot, m[1].trim());
    const commonFile = join(gitDir, "commondir");
    const commonDir = existsSync(commonFile) ? resolve(gitDir, readFileSync(commonFile, "utf8").trim()) : gitDir;
    return { gitDir, commonDir };
  } catch {
    return null;
  }
}

function resolveGitConfigPath(cwd: string): string | null {
  const dotGit = join(cwd, ".git");
  if (existsSync(dotGit)) {
    const st = statSync(dotGit);
    const dir = st.isDirectory() ? dotGit : st.isFile() ? readLinkedGitDirs(cwd)?.commonDir : null;
    const cfg = dir ? join(dir, "config") : null;
    return cfg && existsSync(cfg) ? cfg : null;
  }
  return existsSync(join(cwd, "HEAD")) && existsSync(join(cwd, "config")) ? join(cwd, "config") : null;
}

export function resolvePrimaryRepoRoot(repoRoot: string): string | null {
  try {
    const linked = readLinkedGitDirs(repoRoot);
    if (!linked || linked.gitDir === linked.commonDir || basename(linked.commonDir) !== ".git") return null;
    const primary = dirname(linked.commonDir);
    const norm = (p: string) => (process.platform === "win32" ? resolve(p).toLowerCase() : resolve(p));
    if (norm(primary) === norm(repoRoot)) return null;
    return isNonBarePrimaryGitDir(join(primary, ".git"), primary) ? primary : null;
  } catch {
    return null;
  }
}

function stripGitDirName(dirPath: string, fallback: string): string {
  const base = basename(dirPath);
  if (base === ".git") return basename(dirname(dirPath)) || fallback;
  if (base.toLowerCase().endsWith(".git") && base.length > 4) return base.slice(0, -4);
  return base || fallback;
}

export function resolvePrimaryRepoName(repoRoot: string): string {
  const fallback = basename(repoRoot);
  try {
    if (existsSync(join(repoRoot, ".git"))) {
      const linked = readLinkedGitDirs(repoRoot);
      if (linked) return stripGitDirName(linked.commonDir, fallback);
    } else {
      return stripGitDirName(repoRoot, fallback);
    }
  } catch {
  }
  return fallback;
}

export function resolveOriginUrl(cwd: string): string | null {
  if (!hasGitConfigEnv()) {
    try {
      const cfg = resolveGitConfigPath(cwd);
      const url = cfg
        ? readGitConfigSection(cfg, /^\[remote\s+"origin"\]$/i, /\b(?:insteadOf|pushInsteadOf)\b/i, true)?.get("url")
        : undefined;
      if (url !== undefined) return url;
    } catch {
    }
  }
  return tryRunGit(cwd, ["remote", "get-url", "origin"]);
}

export function parseRepoSlugFromUrl(remoteUrl: string | null, fallbackName: string): string {
  if (!remoteUrl) return `local/${fallbackName}`;
  const cleaned = remoteUrl.replace(/\.git$/, "").replace(/\/+$/, "");
  const ssh = /^[^@]+@[^:]+:(.+)$/.exec(cleaned);
  if (ssh?.[1]) return ssh[1];
  try {
    const parts = new URL(cleaned).pathname.replace(/^\/+/, "").split("/").filter(Boolean);
    if (parts.length >= 2) return parts.slice(-2).join("/");
  } catch {
  }
  return `local/${fallbackName}`;
}

export function isCommitAncestor(repoRoot: string, ancestorRef: string, descendantRef: string): boolean {
  return tryRunGit(repoRoot, ["merge-base", "--is-ancestor", ancestorRef, descendantRef]) !== null;
}

export function localBranchExists(repoRoot: string, branch: string): boolean {
  if (!branch || branch === "HEAD") return false;
  const res = spawnSync("git", ["show-ref", "--verify", "--quiet", `refs/heads/${branch}`], {
    cwd: repoRoot,
    stdio: "ignore",
  });
  return !res.error && res.status === 0;
}

export function tryGetCommitMergeBase(repoRoot: string, commitA: string, commitB: string): string | null {
  return tryRunGit(repoRoot, ["merge-base", commitA, commitB]);
}

export type MergeTreeWriteResult =
  | { readonly ok: true; readonly treeOid: string; readonly conflictedPaths: readonly string[] }
  | { readonly ok: false };

export function runMergeTreeWriteTree(repoRoot: string, branch1: string, branch2: string): MergeTreeWriteResult {
  const res = spawnSync(
    "git",
    ["merge-tree", "--write-tree", "--name-only", "--no-messages", "-z", branch1, branch2],
    {
      cwd: repoRoot,
      encoding: "utf8",
      maxBuffer: GIT_MAX_BUFFER,
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  if (res.error || (res.status !== 0 && res.status !== 1)) return { ok: false };
  const stdout = typeof res.stdout === "string" ? res.stdout : "";
  const tokens = stdout.split("\0");
  const treeOid = tokens[0]?.trim() ?? "";
  if (!/^[0-9a-f]{40,64}$/i.test(treeOid)) return { ok: false };
  const conflictedPaths = res.status === 1 ? tokens.slice(1).filter((p) => p.length > 0) : [];
  return { ok: true, treeOid, conflictedPaths };
}

function pickPreferredLocalOrRemote<T>(
  repoRoot: string,
  localSha: string,
  remoteSha: string,
  localVal: T,
  remoteVal: T,
): T {
  if (localSha === remoteSha) return localVal;
  if (isCommitAncestor(repoRoot, localSha, remoteSha)) return remoteVal;
  if (isCommitAncestor(repoRoot, remoteSha, localSha)) return localVal;
  return remoteVal;
}

export function resolveDefaultTargetRef(repoRoot: string, targetRef: string): string {
  if (targetRef.includes("/")) return targetRef;
  const localRef = `refs/heads/${targetRef}`;
  const remoteRef = `refs/remotes/origin/${targetRef}`;
  const shortRemoteRef = `origin/${targetRef}`;
  let localSha: string | null = null;
  let remoteSha: string | null = null;
  const raw = tryRunGit(repoRoot, ["for-each-ref", "--format=%(refname)\t%(objectname)", localRef, remoteRef]);
  if (raw) {
    for (const line of raw.split(/\r?\n/)) {
      const [refname, sha] = line.split("\t");
      if (refname === localRef && sha) localSha = sha;
      if (refname === remoteRef && sha) remoteSha = sha;
    }
  }
  if (!localSha && !remoteSha) localSha = tryRunGit(repoRoot, ["rev-parse", "--verify", `${targetRef}^{commit}`]);
  if (localSha && remoteSha) {
    return pickPreferredLocalOrRemote(repoRoot, localSha, remoteSha, targetRef, shortRemoteRef);
  }
  return remoteSha ? shortRemoteRef : targetRef;
}

export function getMergeBase(repoRoot: string, targetRef: string, headRef = "HEAD"): string {
  if (targetRef.includes("/")) {
    const mb = tryRunGit(repoRoot, ["merge-base", targetRef, headRef]);
    if (mb) return mb;
    throw new Error(`Cannot find the merge-base of ${headRef} with ${targetRef}; fetch the default branch first.`);
  }
  const remoteRef = `refs/remotes/origin/${targetRef}`;
  const localMb = tryRunGit(repoRoot, ["merge-base", targetRef, headRef]);
  const remoteMb = tryRunGit(repoRoot, ["merge-base", remoteRef, headRef]);
  if (localMb && remoteMb) return pickPreferredLocalOrRemote(repoRoot, localMb, remoteMb, localMb, remoteMb);
  if (remoteMb || localMb) return (remoteMb ?? localMb)!;
  throw new Error(
    `Cannot find the merge-base of ${headRef} with ${targetRef} or ${remoteRef}; fetch the default branch first.`,
  );
}

export function installPrePushHook(repoRoot: string): {
  readonly mode: "lefthook" | "git-hook";
  readonly path: string;
} {
  const lefthookPath = join(repoRoot, "lefthook.yml");
  if (existsSync(lefthookPath)) {
    const raw = readFileSync(lefthookPath, "utf8");
    if (!raw.includes("owlgate check-push")) {
      const addition = `\npre-push:\n  commands:\n    owlgate:\n      run: owlgate check-push --stdin\n`;
      writeFileSync(lefthookPath, `${raw.trimEnd()}${addition}`, "utf8");
    }
    return { mode: "lefthook", path: lefthookPath };
  }
  const hooksDir = join(resolveGitDir(repoRoot), "hooks");
  mkdirSync(hooksDir, { recursive: true });
  const hookPath = join(hooksDir, "pre-push");
  writeFileSync(hookPath, `#!/bin/sh\nexec owlgate check-push --stdin "$@"\n`, { encoding: "utf8", mode: 0o755 });
  chmodSync(hookPath, 0o755);
  return { mode: "git-hook", path: hookPath };
}
