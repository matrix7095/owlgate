import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";

const GIT_MAX_BUFFER = 64 * 1024 * 1024;

export function runGit(cwd: string, args: readonly string[], input?: string): string {
  return execFileSync("git", [...args], {
    cwd,
    input,
    encoding: "utf8",
    maxBuffer: GIT_MAX_BUFFER,
    stdio: [input !== undefined ? "pipe" : "ignore", "pipe", "pipe"],
  }).trim();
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

export function resolveGitDir(cwd: string): string {
  return runGit(cwd, ["rev-parse", "--absolute-git-dir"]);
}

function isBareGitDir(dir: string): boolean {
  return existsSync(join(dir, "HEAD")) && existsSync(join(dir, "objects"));
}

function normGitPath(p: string): string {
  let resolved = resolve(p);
  try {
    resolved = realpathSync.native(resolved);
  } catch {
  }
  return process.platform === "win32" ? resolved.replace(/\//g, "\\").toLowerCase() : resolved;
}

function parseCoreBareAndWorktree(
  configPath: string,
): { readonly hasIncludes: boolean; readonly bare: boolean | null; readonly worktree: string | null } {
  const raw = readFileSync(configPath, "utf8");
  if (/^\s*\[(?:include|includeIf)\b/im.test(raw)) {
    return { hasIncludes: true, bare: null, worktree: null };
  }
  let inCore = false;
  let bare: boolean | null = null;
  let worktree: string | null = null;
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#") || trimmed.startsWith(";")) continue;
    if (trimmed.startsWith("[")) {
      inCore = /^\[core\]$/i.test(trimmed);
      continue;
    }
    if (!inCore) continue;
    const eqIdx = trimmed.indexOf("=");
    if (eqIdx === -1) continue;
    const key = trimmed.slice(0, eqIdx).trim().toLowerCase();
    let val = trimmed.slice(eqIdx + 1).trim();
    if (val.startsWith('"') && val.endsWith('"') && val.length >= 2) {
      if (val.includes("\\")) return { hasIncludes: true, bare: null, worktree: null };
      val = val.slice(1, -1);
    } else {
      val = val.replace(/\s+[#;].*$/, "").trim();
    }
    if (key === "bare") {
      const lower = val.toLowerCase();
      if (lower === "true" || lower === "yes" || lower === "on" || lower === "1") bare = true;
      else if (lower === "false" || lower === "no" || lower === "off" || lower === "0") bare = false;
    } else if (key === "worktree") {
      worktree = val;
    }
  }
  return { hasIncludes: false, bare, worktree };
}

function isNonBarePrimaryGitDir(dotGitDir: string, primaryDir: string): boolean {
  try {
    if (!existsSync(dotGitDir) || !statSync(dotGitDir).isDirectory()) return false;
    if (!existsSync(join(dotGitDir, "HEAD"))) return false;
    const cfgPath = join(dotGitDir, "config");
    if (
      !process.env["GIT_DIR"] &&
      !process.env["GIT_WORK_TREE"] &&
      !process.env["GIT_CONFIG_GLOBAL"] &&
      !process.env["GIT_CONFIG_PARAMETERS"] &&
      existsSync(cfgPath)
    ) {
      const parsed = parseCoreBareAndWorktree(cfgPath);
      if (!parsed.hasIncludes) {
        if (parsed.bare === true) return false;
        if (parsed.worktree !== null) {
          const wtPath = resolve(dotGitDir, parsed.worktree);
          if (normGitPath(wtPath) !== normGitPath(primaryDir)) return false;
        }
        if (parsed.bare === false) return true;
      }
    }
    if (runGit(primaryDir, ["rev-parse", "--is-bare-repository"]).toLowerCase() !== "false") {
      return false;
    }
    const top = runGit(primaryDir, ["rev-parse", "--show-toplevel"]);
    return normGitPath(top) === normGitPath(primaryDir);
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
          if (statSync(dotGit).isDirectory() && !isNonBarePrimaryGitDir(dotGit, cur)) {
            break;
          }
        } catch {
          break;
        }
        return cur;
      }
      if (isBareGitDir(cur)) {
        break;
      }
      const parent = dirname(cur);
      if (parent === cur) break;
      cur = parent;
    }
  }
  return runGit(cwd, ["rev-parse", "--show-toplevel"]);
}

export function resolveDefaultBranch(cwd: string, fallbackBranch?: string): string {
  try {
    const raw = runGit(cwd, [
      "for-each-ref",
      "--format=%(refname)\t%(symref)",
      "refs/remotes/origin/HEAD",
      "refs/heads/main",
      "refs/heads/master",
      "refs/remotes/origin/main",
      "refs/remotes/origin/master",
    ]);
    const refs = new Map<string, string>();
    for (const line of raw.split(/\r?\n/)) {
      if (!line) continue;
      const [refname, symref = ""] = line.split("\t");
      if (refname) refs.set(refname, symref);
    }
    const originHead = refs.get("refs/remotes/origin/HEAD");
    if (originHead?.startsWith("refs/remotes/origin/")) {
      const name = originHead.slice("refs/remotes/origin/".length);
      if (name) return name;
    }
    for (const candidate of ["main", "master"]) {
      if (refs.has(`refs/heads/${candidate}`)) return candidate;
    }
    for (const candidate of ["main", "master"]) {
      if (refs.has(`refs/remotes/origin/${candidate}`)) return candidate;
    }
  } catch {
  }
  if (fallbackBranch) return fallbackBranch;
  try {
    return runGit(cwd, ["rev-parse", "--abbrev-ref", "HEAD"]) || "main";
  } catch {
    return "main";
  }
}

export function resolveCurrentBranch(cwd: string): string {
  return runGit(cwd, ["rev-parse", "--abbrev-ref", "HEAD"]);
}

function readLinkedGitDirs(repoRoot: string): { readonly gitDir: string; readonly commonDir: string } | null {
  const dotGit = join(repoRoot, ".git");
  try {
    if (!existsSync(dotGit)) return null;
    const st = statSync(dotGit);
    if (!st.isFile()) return null;
    const content = readFileSync(dotGit, "utf8");
    const m = /^gitdir:\s*(.+)$/m.exec(content);
    if (!m?.[1]) return null;
    const gitDir = resolve(repoRoot, m[1].trim());
    const commonDirFile = join(gitDir, "commondir");
    const commonDir = existsSync(commonDirFile)
      ? resolve(gitDir, readFileSync(commonDirFile, "utf8").trim())
      : gitDir;
    return { gitDir, commonDir };
  } catch {
    return null;
  }
}

function resolveGitConfigPath(cwd: string): string | null {
  const dotGit = join(cwd, ".git");
  if (existsSync(dotGit)) {
    const st = statSync(dotGit);
    if (st.isDirectory()) {
      const cfg = join(dotGit, "config");
      return existsSync(cfg) ? cfg : null;
    }
    if (st.isFile()) {
      const linked = readLinkedGitDirs(cwd);
      if (!linked) return null;
      const cfg = join(linked.commonDir, "config");
      return existsSync(cfg) ? cfg : null;
    }
  }
  if (existsSync(join(cwd, "HEAD")) && existsSync(join(cwd, "config"))) {
    return join(cwd, "config");
  }
  return null;
}

function readOriginUrlFromConfigFile(
  configPath: string,
): { readonly found: boolean; readonly url: string | null } {
  const raw = readFileSync(configPath, "utf8");
  if (/^\s*\[(?:include|includeIf)\b/im.test(raw) || /\b(?:insteadOf|pushInsteadOf)\b/i.test(raw)) {
    return { found: false, url: null };
  }
  let inOrigin = false;
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#") || trimmed.startsWith(";")) continue;
    if (trimmed.startsWith("[")) {
      inOrigin = /^\[remote\s+"origin"\]$/i.test(trimmed);
      continue;
    }
    if (inOrigin) {
      const m = /^url\s*=\s*(.+)$/i.exec(trimmed);
      if (m?.[1]) {
        const val = m[1].trim();
        if (val.startsWith('"') && val.endsWith('"')) {
          if (val.includes("\\")) return { found: false, url: null };
          return { found: true, url: val.slice(1, -1) };
        }
        return { found: true, url: val };
      }
    }
  }
  return { found: false, url: null };
}

export function resolvePrimaryRepoRoot(repoRoot: string): string | null {
  try {
    const linked = readLinkedGitDirs(repoRoot);
    if (!linked || linked.gitDir === linked.commonDir) return null;
    if (basename(linked.commonDir) !== ".git") return null;
    const primary = dirname(linked.commonDir);
    const norm = (p: string) => {
      const r = resolve(p);
      return process.platform === "win32" ? r.toLowerCase() : r;
    };
    if (norm(primary) === norm(repoRoot)) return null;
    const primaryDotGit = join(primary, ".git");
    if (!isNonBarePrimaryGitDir(primaryDotGit, primary)) return null;
    return primary;
  } catch {
    return null;
  }
}

export function resolvePrimaryRepoName(repoRoot: string): string {
  const dotGit = join(repoRoot, ".git");
  try {
    if (existsSync(dotGit)) {
      const linked = readLinkedGitDirs(repoRoot);
      if (linked) {
        const base = basename(linked.commonDir);
        if (base === ".git") return basename(dirname(linked.commonDir)) || basename(repoRoot);
        if (base.toLowerCase().endsWith(".git") && base.length > 4) return base.slice(0, -4);
        return base || basename(repoRoot);
      }
    } else {
      const base = basename(repoRoot);
      if (base === ".git") return basename(dirname(repoRoot)) || base;
      if (base.toLowerCase().endsWith(".git") && base.length > 4) return base.slice(0, -4);
    }
  } catch {
  }
  return basename(repoRoot);
}

export function resolveOriginUrl(cwd: string): string | null {
  if (
    !process.env["GIT_DIR"] &&
    !process.env["GIT_CONFIG_GLOBAL"] &&
    !process.env["GIT_CONFIG_PARAMETERS"]
  ) {
    try {
      const cfg = resolveGitConfigPath(cwd);
      if (cfg) {
        const parsed = readOriginUrlFromConfigFile(cfg);
        if (parsed.found) return parsed.url;
      }
    } catch {
    }
  }
  try {
    return runGit(cwd, ["remote", "get-url", "origin"]);
  } catch {
    return null;
  }
}

export function parseRepoSlugFromUrl(remoteUrl: string | null, fallbackName: string): string {
  if (!remoteUrl) return `local/${fallbackName}`;
  const cleaned = remoteUrl.replace(/\.git$/, "").replace(/\/+$/, "");
  const ssh = /^[^@]+@[^:]+:(.+)$/.exec(cleaned);
  if (ssh?.[1]) return ssh[1];
  try {
    const u = new URL(cleaned);
    const parts = u.pathname.replace(/^\/+/, "").split("/").filter(Boolean);
    if (parts.length >= 2) {
      return parts.slice(-2).join("/");
    }
  } catch {
  }
  return `local/${fallbackName}`;
}

export function isCommitAncestor(repoRoot: string, ancestorRef: string, descendantRef: string): boolean {
  try {
    runGit(repoRoot, ["merge-base", "--is-ancestor", ancestorRef, descendantRef]);
    return true;
  } catch {
    return false;
  }
}

export function resolveDefaultTargetRef(repoRoot: string, targetRef: string): string {
  if (targetRef.includes("/")) return targetRef;
  const localRef = `refs/heads/${targetRef}`;
  const remoteRef = `refs/remotes/origin/${targetRef}`;
  const shortRemoteRef = `origin/${targetRef}`;
  let localSha: string | null = null;
  let remoteSha: string | null = null;
  try {
    const raw = runGit(repoRoot, [
      "for-each-ref",
      "--format=%(refname)\t%(objectname)",
      localRef,
      remoteRef,
    ]);
    for (const line of raw.split(/\r?\n/)) {
      if (!line) continue;
      const [refname, sha] = line.split("\t");
      if (refname === localRef && sha) localSha = sha;
      if (refname === remoteRef && sha) remoteSha = sha;
    }
  } catch {
  }
  if (!localSha && !remoteSha) {
    try {
      localSha = runGit(repoRoot, ["rev-parse", "--verify", `${targetRef}^{commit}`]);
    } catch {
    }
  }
  if (localSha && remoteSha) {
    if (localSha === remoteSha) return targetRef;
    if (isCommitAncestor(repoRoot, localSha, remoteSha)) return shortRemoteRef;
    if (isCommitAncestor(repoRoot, remoteSha, localSha)) return targetRef;
    // When local and origin default branches have diverged, prefer origin so PRs align with the remote target.
    return shortRemoteRef;
  }
  if (remoteSha) return shortRemoteRef;
  return targetRef;
}

export function getMergeBase(repoRoot: string, targetRef: string, headRef = "HEAD"): string {
  if (targetRef.includes("/")) {
    try {
      return runGit(repoRoot, ["merge-base", targetRef, headRef]);
    } catch {
      throw new Error(`Cannot find the merge-base of ${headRef} with ${targetRef}; fetch the default branch first.`);
    }
  }
  const remoteRef = `refs/remotes/origin/${targetRef}`;
  let localMb: string | null = null;
  let remoteMb: string | null = null;
  try {
    localMb = runGit(repoRoot, ["merge-base", targetRef, headRef]);
  } catch {
  }
  try {
    remoteMb = runGit(repoRoot, ["merge-base", remoteRef, headRef]);
  } catch {
  }
  if (localMb && remoteMb) {
    if (localMb === remoteMb) return localMb;
    if (isCommitAncestor(repoRoot, localMb, remoteMb)) return remoteMb;
    if (isCommitAncestor(repoRoot, remoteMb, localMb)) return localMb;
    // When local and origin default branches have diverged, prefer origin so PRs align with the remote target.
    return remoteMb;
  }
  if (remoteMb) return remoteMb;
  if (localMb) return localMb;
  throw new Error(`Cannot find the merge-base of ${headRef} with ${targetRef} or ${remoteRef}; fetch the default branch first.`);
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

  const gitDir = resolveGitDir(repoRoot);
  const hooksDir = join(gitDir, "hooks");
  mkdirSync(hooksDir, { recursive: true });
  const hookPath = join(hooksDir, "pre-push");
  const script = `#!/bin/sh\nexec owlgate check-push --stdin "$@"\n`;
  writeFileSync(hookPath, script, { encoding: "utf8", mode: 0o755 });
  chmodSync(hookPath, 0o755);
  return { mode: "git-hook", path: hookPath };
}
