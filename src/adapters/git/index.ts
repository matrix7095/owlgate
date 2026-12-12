import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";

const GIT_MAX_BUFFER = 64 * 1024 * 1024, INCLUDE_RE = /^\s*\[(?:include|includeIf)\b/im, HEX_SHA_RE = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/i;
const EXTERNAL_ORIGIN_RISK_RE = /(?:^\s*\[(?:include|includeIf)\b|^\s*\[remote\s+"?origin"?\s*\]|\b(?:insteadOf|pushInsteadOf)\b)/im;

export const runGit = (cwd: string, args: readonly string[], input?: string): string => runGitRaw(cwd, args, input).trim();
export const runGitRaw = (cwd: string, args: readonly string[], input?: string): string =>
  execFileSync("git", [...args], { cwd, input, encoding: "utf8", maxBuffer: GIT_MAX_BUFFER, stdio: [input !== undefined ? "pipe" : "ignore", "pipe", "pipe"] });
const tryRunGit = (cwd: string, args: readonly string[]): string | null => { try { return runGit(cwd, args); } catch { return null; } };

export function normalizeFsPath(p: string): string {
  let resolved = resolve(p);
  try { resolved = realpathSync.native(resolved); } catch {}
  return process.platform === "win32" ? resolved.replace(/\//g, "\\").toLowerCase() : resolved;
}
export const isSameFsPath = (a: string, b: string): boolean => normalizeFsPath(a) === normalizeFsPath(b);

export function parseNumstatZ(raw: string): Array<{ readonly path: string; readonly added: number; readonly deleted: number }> {
  const tokens = raw.split("\0"), out: Array<{ readonly path: string; readonly added: number; readonly deleted: number }> = [];
  for (let i = 0; i < tokens.length; i++) {
    const entry = tokens[i]; if (!entry) continue;
    const parts = entry.split("\t"); if (parts.length < 3) continue;
    const added = parts[0] === "-" ? 0 : Number.parseInt(parts[0] ?? "0", 10) || 0;
    const deleted = parts[1] === "-" ? 0 : Number.parseInt(parts[1] ?? "0", 10) || 0;
    const pathPart = parts.slice(2).join("\t"), path = pathPart === "" ? (tokens[i + 2] || tokens[i + 1]) : pathPart;
    if (pathPart === "") i += 2;
    if (path) out.push({ path, added, deleted });
  }
  return out;
}

const hasGitConfigEnv = (includeWorkTree = false): boolean => {
  if (
    process.env["GIT_DIR"] ||
    process.env["GIT_COMMON_DIR"] ||
    (includeWorkTree && process.env["GIT_WORK_TREE"]) ||
    process.env["GIT_CONFIG_GLOBAL"] ||
    process.env["GIT_CONFIG_SYSTEM"] ||
    process.env["GIT_CONFIG_NOSYSTEM"] ||
    process.env["GIT_CONFIG_PARAMETERS"] ||
    process.env["GIT_CONFIG_COUNT"]
  ) {
    return true;
  }
  for (const k of Object.keys(process.env)) {
    if (k.startsWith("GIT_CONFIG_KEY_")) return true;
  }
  return false;
};

function packedRefsHas(commonDir: string, fullRef: string): boolean {
  const packedPath = join(commonDir, "packed-refs");
  if (!existsSync(packedPath)) return false;
  try {
    const raw = readFileSync(packedPath, "utf8");
    for (const line of raw.split(/\r?\n/)) {
      if (!line || line.startsWith("#") || line.startsWith("^")) continue;
      const space = line.indexOf(" ");
      if (space !== -1 && line.slice(space + 1).trim() === fullRef) return true;
    }
  } catch {}
  return false;
}

function resolveGitDirsFast(cwd: string): { readonly gitDir: string; readonly commonDir: string } | null {
  try {
    for (let cur = resolve(cwd); ; ) {
      if (basename(cur) === ".git") return null;
      const dotGit = join(cur, ".git");
      if (existsSync(dotGit)) {
        const st = statSync(dotGit);
        if (st.isDirectory()) {
          if (!isNonBarePrimaryGitDir(dotGit, cur)) return null;
          return { gitDir: dotGit, commonDir: dotGit };
        }
        if (st.isFile()) return readLinkedGitDirs(cur);
        return null;
      }
      if (existsSync(join(cur, "HEAD")) && existsSync(join(cur, "objects"))) {
        return { gitDir: cur, commonDir: cur };
      }
      const parent = dirname(cur);
      if (parent === cur) return null;
      cur = parent;
    }
  } catch {
    return null;
  }
}

type FastHeadInfo =
  | { readonly kind: "detached"; readonly sha: string }
  | { readonly kind: "branch"; readonly branch: string; readonly sha: string; readonly hasTagCollision: boolean };

function readHeadInfoFast(cwd: string): FastHeadInfo | null {
  if (hasGitConfigEnv(true)) return null;
  const dirs = resolveGitDirsFast(cwd);
  if (!dirs) return null;
  try {
    const headPath = join(dirs.gitDir, "HEAD");
    if (!existsSync(headPath)) return null;
    const headRaw = readFileSync(headPath, "utf8").trim();
    if (HEX_SHA_RE.test(headRaw)) return { kind: "detached", sha: headRaw.toLowerCase() };
    if (headRaw.startsWith("ref: refs/heads/")) {
      const branch = headRaw.slice("ref: refs/heads/".length).trim();
      if (!branch || branch.includes("..") || branch.includes("\\")) return null;
      const refPath = join(dirs.commonDir, "refs", "heads", ...branch.split("/"));
      if (!existsSync(refPath) || !statSync(refPath).isFile()) return null;
      const sha = readFileSync(refPath, "utf8").trim();
      if (!HEX_SHA_RE.test(sha)) return null;
      const tagPath = join(dirs.commonDir, "refs", "tags", ...branch.split("/"));
      const hasTagCollision = existsSync(tagPath) || packedRefsHas(dirs.commonDir, `refs/tags/${branch}`);
      return { kind: "branch", branch, sha: sha.toLowerCase(), hasTagCollision };
    }
  } catch {}
  return null;
}

function refDefinitelyAbsentFast(repoRoot: string, fullRef: string): boolean {
  if (hasGitConfigEnv(true) || !fullRef.startsWith("refs/") || fullRef.includes("..") || fullRef.includes("\\")) return false;
  const dirs = resolveGitDirsFast(repoRoot);
  if (!dirs) return false;
  if (existsSync(join(dirs.commonDir, "reftable")) || !existsSync(join(dirs.commonDir, "refs"))) return false;
  if (existsSync(join(dirs.commonDir, ...fullRef.split("/")))) return false;
  if (packedRefsHas(dirs.commonDir, fullRef)) return false;
  return true;
}

export function resolveHeadSha(cwd: string): string {
  return readHeadInfoFast(cwd)?.sha ?? runGit(cwd, ["rev-parse", "HEAD"]);
}

export function resolveCurrentBranch(cwd: string): string {
  const info = readHeadInfoFast(cwd);
  if (info?.kind === "detached") return "HEAD";
  if (info?.kind === "branch" && !info.hasTagCollision) return info.branch;
  return runGit(cwd, ["rev-parse", "--abbrev-ref", "HEAD"]);
}

function readGitConfigSection(configPath: string, sectionRe: RegExp, abortRe?: RegExp, firstWins = false): ReadonlyMap<string, string> | null {
  const raw = readFileSync(configPath, "utf8");
  if (INCLUDE_RE.test(raw) || (abortRe && abortRe.test(raw))) return null;
  let active = false;
  const entries = new Map<string, string>();
  for (const line of raw.split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith("#") || t.startsWith(";")) continue;
    if (t.startsWith("[")) { active = sectionRe.test(t); continue; }
    if (!active) continue;
    const eq = t.indexOf("="); if (eq === -1) continue;
    const key = t.slice(0, eq).trim().toLowerCase();
    let val = t.slice(eq + 1).trim();
    if (val.startsWith('"') && val.endsWith('"') && val.length >= 2) { if (val.includes("\\")) return null; val = val.slice(1, -1); }
    else val = val.replace(/\s+[#;].*$/, "").trim();
    if (firstWins && (!val || entries.has(key))) continue;
    entries.set(key, val);
  }
  return entries;
}

function isNonBarePrimaryGitDir(dotGitDir: string, primaryDir: string): boolean {
  try {
    if (!existsSync(dotGitDir) || !statSync(dotGitDir).isDirectory() || !existsSync(join(dotGitDir, "HEAD"))) return false;
    const cfgPath = join(dotGitDir, "config");
    if (!hasGitConfigEnv(true) && existsSync(cfgPath)) {
      const core = readGitConfigSection(cfgPath, /^\[core\]$/i);
      if (core) {
        const bareRaw = core.get("bare")?.toLowerCase();
        const bare = /^(?:true|yes|on|1)$/.test(bareRaw ?? "") ? true : /^(?:false|no|off|0)$/.test(bareRaw ?? "") ? false : null;
        if (bare === true) return false;
        const wt = core.get("worktree");
        if (wt !== undefined && !isSameFsPath(resolve(dotGitDir, wt), primaryDir)) return false;
        if (bare === false) return true;
      }
    }
    return runGit(primaryDir, ["rev-parse", "--is-bare-repository"]).toLowerCase() === "false" && isSameFsPath(runGit(primaryDir, ["rev-parse", "--show-toplevel"]), primaryDir);
  } catch { return false; }
}

export function resolveRepoRoot(cwd: string): string {
  if (!process.env["GIT_DIR"] && !process.env["GIT_WORK_TREE"]) {
    for (let cur = resolve(cwd); ; ) {
      if (basename(cur) === ".git") break;
      const dotGit = join(cur, ".git");
      if (existsSync(dotGit)) { try { if (statSync(dotGit).isDirectory() && !isNonBarePrimaryGitDir(dotGit, cur)) break; } catch { break; } return cur; }
      if (existsSync(join(cur, "HEAD")) && existsSync(join(cur, "objects"))) break;
      const parent = dirname(cur); if (parent === cur) break; cur = parent;
    }
  }
  return runGit(cwd, ["rev-parse", "--show-toplevel"]);
}

export function detectDefaultBranch(refs: ReadonlyMap<string, string>): string | null {
  const originHead = refs.get("refs/remotes/origin/HEAD");
  const prefix = "refs/remotes/origin/";
  if (originHead?.startsWith(prefix) && originHead.length > prefix.length) return originHead.slice(prefix.length);
  for (const root of ["refs/heads/", prefix]) {
    for (const name of ["main", "master"]) if (refs.has(root + name)) return name;
  }
  return null;
}

export function resolveDefaultBranch(cwd: string, fallbackBranch?: string): string {
  const raw = tryRunGit(cwd, ["for-each-ref", "--format=%(refname)\t%(symref)", "refs/remotes/origin/HEAD", "refs/heads/main", "refs/heads/master", "refs/remotes/origin/main", "refs/remotes/origin/master"]);
  if (raw !== null) {
    const refs = new Map<string, string>();
    for (const line of raw.split(/\r?\n/)) { const [refname, symref = ""] = line.split("\t"); if (refname) refs.set(refname, symref); }
    const detected = detectDefaultBranch(refs);
    if (detected) return detected;
  }
  return fallbackBranch || tryRunGit(cwd, ["rev-parse", "--abbrev-ref", "HEAD"]) || "main";
}

export function resolveDefaultBranchAndTarget(cwd: string, fallbackBranch?: string): { readonly defaultBranch: string; readonly targetRef: string; readonly fallback?: true } {
  const raw = tryRunGit(cwd, ["for-each-ref", "--format=%(refname)\t%(symref)\t%(objectname)", "refs/remotes/origin/HEAD", "refs/heads/main", "refs/heads/master", "refs/remotes/origin/main", "refs/remotes/origin/master"]);
  if (raw !== null) {
    const symrefs = new Map<string, string>();
    const oids = new Map<string, string>();
    for (const line of raw.split(/\r?\n/)) {
      const [refname, symref = "", oid = ""] = line.split("\t");
      if (refname) { symrefs.set(refname, symref); if (oid) oids.set(refname, oid); }
    }
    let defaultBranch = detectDefaultBranch(symrefs);
    const source = defaultBranch ? {} : { fallback: true as const };
    if (!defaultBranch) defaultBranch = fallbackBranch || (() => { try { return resolveCurrentBranch(cwd); } catch { return null; } })() || "main";
    if (defaultBranch === "main" || defaultBranch === "master") {
      const localSha = oids.get(`refs/heads/${defaultBranch}`) ?? null;
      const remoteSha = oids.get(`refs/remotes/origin/${defaultBranch}`) ?? null;
      if (localSha && remoteSha) {
        return { ...source, defaultBranch, targetRef: pickPreferredLocalOrRemote(cwd, localSha, remoteSha, defaultBranch, `origin/${defaultBranch}`) };
      }
      return { ...source, defaultBranch, targetRef: remoteSha ? `origin/${defaultBranch}` : defaultBranch };
    }
    return { ...source, defaultBranch, targetRef: resolveDefaultTargetRef(cwd, defaultBranch) };
  }
  const defaultBranch = fallbackBranch || (() => { try { return resolveCurrentBranch(cwd); } catch { return null; } })() || "main";
  return { fallback: true, defaultBranch, targetRef: resolveDefaultTargetRef(cwd, defaultBranch) };
}

function readLinkedGitDirs(repoRoot: string): { readonly gitDir: string; readonly commonDir: string } | null {
  try {
    const dotGit = join(repoRoot, ".git");
    if (!existsSync(dotGit) || !statSync(dotGit).isFile()) return null;
    const m = /^gitdir:\s*(.+)$/m.exec(readFileSync(dotGit, "utf8"));
    if (!m?.[1]) return null;
    const gitDir = resolve(repoRoot, m[1].trim()), commonFile = join(gitDir, "commondir");
    return { gitDir, commonDir: existsSync(commonFile) ? resolve(gitDir, readFileSync(commonFile, "utf8").trim()) : gitDir };
  } catch { return null; }
}

function resolveGitConfigPath(cwd: string): string | null {
  const dotGit = join(cwd, ".git");
  if (existsSync(dotGit)) {
    const st = statSync(dotGit), dir = st.isDirectory() ? dotGit : st.isFile() ? readLinkedGitDirs(cwd)?.commonDir : null;
    const cfg = dir ? join(dir, "config") : null;
    return cfg && existsSync(cfg) ? cfg : null;
  }
  return existsSync(join(cwd, "HEAD")) && existsSync(join(cwd, "config")) ? join(cwd, "config") : null;
}

export function resolvePrimaryRepoRoot(repoRoot: string): string | null {
  try {
    const linked = readLinkedGitDirs(repoRoot);
    if (!linked || linked.gitDir === linked.commonDir || basename(linked.commonDir) !== ".git") return null;
    const primary = dirname(linked.commonDir), norm = (p: string) => (process.platform === "win32" ? resolve(p).toLowerCase() : resolve(p));
    return norm(primary) === norm(repoRoot) ? null : isNonBarePrimaryGitDir(join(primary, ".git"), primary) ? primary : null;
  } catch { return null; }
}

const canonicalDiskPath = (p: string): string => {
  try { return realpathSync.native(p); } catch { return resolve(p); }
};

export interface CheckoutRootInspection {
  readonly linkedPrimary: string | null;
  readonly effectivePrimary: string | null;
}

export function inspectCheckoutRoots(checkoutPath: string): CheckoutRootInspection {
  try {
    const trimmed = checkoutPath.trim();
    if (!trimmed || (process.platform === "darwin" && (trimmed === "/home" || trimmed.startsWith("/home/")))) {
      return { linkedPrimary: null, effectivePrimary: null };
    }
    const dotGit = join(trimmed, ".git");
    const st = statSync(dotGit, { throwIfNoEntry: false });
    if (!st) return { linkedPrimary: null, effectivePrimary: null };
    if (st.isFile()) {
      const prim = resolvePrimaryRepoRoot(trimmed);
      return { linkedPrimary: prim, effectivePrimary: prim ? canonicalDiskPath(prim) : null };
    }
    if (st.isDirectory() && isNonBarePrimaryGitDir(dotGit, trimmed)) {
      return { linkedPrimary: null, effectivePrimary: canonicalDiskPath(trimmed) };
    }
    return { linkedPrimary: null, effectivePrimary: null };
  } catch {
    return { linkedPrimary: null, effectivePrimary: null };
  }
}

export function resolveEffectivePrimaryRoot(checkoutPath: string): string | null {
  return inspectCheckoutRoots(checkoutPath).effectivePrimary;
}

export function readRegisteredLinkedWorktreePaths(primaryRoot: string): readonly string[] {
  try {
    const wtDir = join(primaryRoot, ".git", "worktrees");
    if (!existsSync(wtDir) || !statSync(wtDir).isDirectory()) return [];
    const out = new Set<string>();
    for (const entry of readdirSync(wtDir)) {
      const entryDir = join(wtDir, entry);
      const gitdirFile = join(entryDir, "gitdir");
      if (!existsSync(gitdirFile) || !statSync(gitdirFile).isFile()) continue;
      const raw = readFileSync(gitdirFile, "utf8").trim();
      if (!raw) continue;
      const resolvedGit = resolve(entryDir, raw);
      const wtPath = basename(resolvedGit) === ".git" ? dirname(resolvedGit) : resolvedGit;
      out.add(wtPath);
      if (existsSync(wtPath)) out.add(canonicalDiskPath(wtPath));
    }
    return [...out];
  } catch {
    return [];
  }
}

function stripGitDirName(dirPath: string, fallback: string): string {
  const base = basename(dirPath);
  if (base === ".git") return basename(dirname(dirPath)) || fallback;
  return base.toLowerCase().endsWith(".git") && base.length > 4 ? base.slice(0, -4) : (base || fallback);
}

export function resolvePrimaryRepoName(repoRoot: string): string {
  const fallback = basename(repoRoot);
  try {
    if (existsSync(join(repoRoot, ".git"))) { const linked = readLinkedGitDirs(repoRoot); if (linked) return stripGitDirName(linked.commonDir, fallback); }
    else return stripGitDirName(repoRoot, fallback);
  } catch {}
  return fallback;
}

export function collectExternalGitConfigCandidates(
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
): { readonly paths: readonly string[]; readonly indeterminate: boolean } {
  const candidates = new Set<string>();
  const homes = [env["HOME"], env["USERPROFILE"]].filter((h): h is string => Boolean(h));
  if (homes.length === 0) {
    try { const hd = homedir(); if (hd) homes.push(hd); } catch {}
  }
  for (const h of homes) {
    candidates.add(join(h, ".gitconfig"));
    candidates.add(join(h, ".config", "git", "config"));
  }
  if (env["XDG_CONFIG_HOME"]) candidates.add(join(env["XDG_CONFIG_HOME"], "git", "config"));
  if (platform !== "win32") {
    candidates.add("/etc/gitconfig");
    candidates.add("/usr/local/etc/gitconfig");
    candidates.add("/opt/homebrew/etc/gitconfig");
    return { paths: [...candidates], indeterminate: false };
  }
  const programData = env["PROGRAMDATA"] || env["ProgramData"] || "C:\\ProgramData";
  candidates.add(join(programData, "Git", "config"));
  const pathVal = env["PATH"] ?? env["Path"] ?? "";
  let foundGit = false;
  for (const rawDir of pathVal.split(";")) {
    const dir = rawDir.trim().replace(/^"|"$/g, "");
    if (!dir) continue;
    const gitExe = join(dir, "git.exe");
    if (!existsSync(gitExe)) continue;
    foundGit = true;
    const baseLower = basename(dir).toLowerCase();
    const parent = dirname(dir);
    const parentLower = basename(parent).toLowerCase();
    const prefix = (baseLower === "bin" && (parentLower === "mingw64" || parentLower === "mingw32" || parentLower === "usr"))
      ? dirname(parent)
      : (baseLower === "cmd" || baseLower === "bin") ? parent : dir;
    candidates.add(join(prefix, "etc", "gitconfig"));
    candidates.add(join(prefix, "mingw64", "etc", "gitconfig"));
    candidates.add(join(prefix, "mingw32", "etc", "gitconfig"));
    break;
  }
  return { paths: [...candidates], indeterminate: !foundGit };
}

export function hasExternalOriginOrUrlRewriteConfig(
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  const { paths, indeterminate } = collectExternalGitConfigCandidates(platform, env);
  if (indeterminate) return true;
  for (const p of paths) {
    if (!existsSync(p)) continue;
    try {
      if (EXTERNAL_ORIGIN_RISK_RE.test(readFileSync(p, "utf8"))) return true;
    } catch {
      return true;
    }
  }
  return false;
}

export function resolveOriginUrl(cwd: string): string | null {
  if (!hasGitConfigEnv() && !hasExternalOriginOrUrlRewriteConfig()) {
    try {
      const dirs = resolveGitDirsFast(cwd);
      const cfg = dirs ? join(dirs.commonDir, "config") : resolveGitConfigPath(cwd);
      const hasWorktreeCfg = Boolean(dirs && existsSync(join(dirs.gitDir, "config.worktree")));
      const section = !hasWorktreeCfg && cfg && existsSync(cfg)
        ? readGitConfigSection(cfg, /^\[remote\s+"origin"\]$/i, /\b(?:insteadOf|pushInsteadOf|worktreeconfig)\b/i, true)
        : null;
      if (section !== null) {
        const url = section.get("url");
        if (url !== undefined) return url;
        if (dirs && !existsSync(join(dirs.commonDir, "remotes", "origin")) && !existsSync(join(dirs.commonDir, "branches", "origin"))) {
          return null;
        }
      }
    } catch {}
  }
  return tryRunGit(cwd, ["remote", "get-url", "origin"]);
}

export function parseRepoSlugFromUrl(remoteUrl: string | null, fallbackName: string): string {
  if (!remoteUrl) return `local/${fallbackName}`;
  const cleaned = remoteUrl.replace(/\.git$/, "").replace(/\/+$/, ""), ssh = /^[^@]+@[^:]+:(.+)$/.exec(cleaned);
  if (ssh?.[1]) return ssh[1];
  try { const parts = new URL(cleaned).pathname.replace(/^\/+/, "").split("/").filter(Boolean); if (parts.length >= 2) return parts.slice(-2).join("/"); } catch {}
  return `local/${fallbackName}`;
}

export const isCommitAncestor = (repoRoot: string, ancestorRef: string, descendantRef: string): boolean =>
  tryRunGit(repoRoot, ["merge-base", "--is-ancestor", ancestorRef, descendantRef]) !== null;
export function localBranchExists(repoRoot: string, branch: string): boolean {
  if (!branch || branch === "HEAD") return false;
  if (!hasGitConfigEnv(true) && !branch.includes("..") && !branch.includes("\\")) {
    const dirs = resolveGitDirsFast(repoRoot);
    if (dirs) {
      const refPath = join(dirs.commonDir, "refs", "heads", ...branch.split("/"));
      try {
        if (existsSync(refPath) && statSync(refPath).isFile() && HEX_SHA_RE.test(readFileSync(refPath, "utf8").trim())) {
          return true;
        }
      } catch {}
      if (!existsSync(join(dirs.commonDir, "reftable")) && existsSync(join(dirs.commonDir, "refs"))) {
        return packedRefsHas(dirs.commonDir, `refs/heads/${branch}`);
      }
    }
  }
  const res = spawnSync("git", ["show-ref", "--verify", "--quiet", `refs/heads/${branch}`], { cwd: repoRoot, stdio: "ignore" });
  return !res.error && res.status === 0;
}
export const tryGetCommitMergeBase = (repoRoot: string, commitA: string, commitB: string): string | null => tryRunGit(repoRoot, ["merge-base", commitA, commitB]);
export type MergeTreeWriteResult = { readonly ok: true; readonly treeOid: string; readonly conflictedPaths: readonly string[] } | { readonly ok: false };

export function runMergeTreeWriteTree(repoRoot: string, branch1: string, branch2: string): MergeTreeWriteResult {
  const res = spawnSync("git", ["merge-tree", "--write-tree", "--name-only", "--no-messages", "-z", branch1, branch2], { cwd: repoRoot, encoding: "utf8", maxBuffer: GIT_MAX_BUFFER, stdio: ["ignore", "pipe", "pipe"] });
  if (res.error || (res.status !== 0 && res.status !== 1)) return { ok: false };
  const tokens = (typeof res.stdout === "string" ? res.stdout : "").split("\0"), treeOid = tokens[0]?.trim() ?? "";
  if (!/^[0-9a-f]{40,64}$/i.test(treeOid)) return { ok: false };
  return { ok: true, treeOid, conflictedPaths: res.status === 1 ? tokens.slice(1).filter(Boolean) : [] };
}

const pickPreferredLocalOrRemote = <T>(repoRoot: string, localSha: string, remoteSha: string, localVal: T, remoteVal: T): T =>
  localSha === remoteSha ? localVal : isCommitAncestor(repoRoot, localSha, remoteSha) ? remoteVal : isCommitAncestor(repoRoot, remoteSha, localSha) ? localVal : remoteVal;

export function resolveDefaultTargetRef(repoRoot: string, targetRef: string): string {
  if (targetRef.includes("/")) return targetRef;
  const localRef = `refs/heads/${targetRef}`, remoteRef = `refs/remotes/origin/${targetRef}`, shortRemoteRef = `origin/${targetRef}`;
  let localSha: string | null = null, remoteSha: string | null = null;
  const raw = tryRunGit(repoRoot, ["for-each-ref", "--format=%(refname)\t%(objectname)", localRef, remoteRef]);
  if (raw) for (const line of raw.split(/\r?\n/)) { const [r, s] = line.split("\t"); if (r === localRef && s) localSha = s; if (r === remoteRef && s) remoteSha = s; }
  if (!localSha && !remoteSha) localSha = tryRunGit(repoRoot, ["rev-parse", "--verify", `${targetRef}^{commit}`]);
  return localSha && remoteSha ? pickPreferredLocalOrRemote(repoRoot, localSha, remoteSha, targetRef, shortRemoteRef) : remoteSha ? shortRemoteRef : targetRef;
}

export function getMergeBase(repoRoot: string, targetRef: string, headRef = "HEAD"): string {
  if (targetRef.includes("/")) {
    const mb = tryRunGit(repoRoot, ["merge-base", targetRef, headRef]);
    if (mb) return mb;
    throw new Error(`Cannot find the merge-base of ${headRef} with ${targetRef}; fetch the default branch first.`);
  }
  const remoteRef = `refs/remotes/origin/${targetRef}`;
  const localMb = tryRunGit(repoRoot, ["merge-base", targetRef, headRef]);
  const remoteMb = refDefinitelyAbsentFast(repoRoot, remoteRef) ? null : tryRunGit(repoRoot, ["merge-base", remoteRef, headRef]);
  if (localMb && remoteMb) return pickPreferredLocalOrRemote(repoRoot, localMb, remoteMb, localMb, remoteMb);
  if (remoteMb || localMb) return (remoteMb ?? localMb)!;
  throw new Error(`Cannot find the merge-base of ${headRef} with ${targetRef} or ${remoteRef}; fetch the default branch first.`);
}

const resolvePrePushHook = (repoRoot: string): string =>
  resolve(repoRoot, runGit(repoRoot, ["rev-parse", "--git-path", "hooks/pre-push"]));

const OWLGATE_HOOK = '#!/bin/sh\nexec owlgate check-push --stdin "$@"\n';

export function inspectPrePushHook(repoRoot: string): { installed: boolean; path: string } {
  const path = resolvePrePushHook(repoRoot);
  try {
    const hook = readFileSync(path, "utf8");
    const executable = process.platform === "win32" || (statSync(path).mode & 0o111) !== 0;
    const active = (s: string) => s.split(/\r?\n/).filter((line) => !line.trimStart().startsWith("#")).join("\n");
    const invokes = (s: string) => /\bowlgate\s+check-push\b/.test(active(s));
    if (executable && (invokes(hook) || (/\blefthook\b/.test(active(hook)) && invokes(readFileSync(join(repoRoot, "lefthook.yml"), "utf8"))))) {
      return { installed: true, path };
    }
  } catch {}
  return { installed: false, path };
}

export function installPrePushHook(repoRoot: string): { readonly mode: "lefthook" | "git-hook"; readonly path: string } {
  const lefthookPath = join(repoRoot, "lefthook.yml");
  if (existsSync(lefthookPath)) {
    const raw = readFileSync(lefthookPath, "utf8");
    if (!raw.includes("owlgate check-push")) writeFileSync(lefthookPath, `${raw.trimEnd()}\npre-push:\n  commands:\n    owlgate:\n      run: owlgate check-push --stdin\n`, "utf8");
    return { mode: "lefthook", path: lefthookPath };
  }
  const { path: hookPath, installed } = inspectPrePushHook(repoRoot);
  if (!installed) {
    if (existsSync(hookPath)) {
      if (readFileSync(hookPath, "utf8") !== OWLGATE_HOOK) {
        throw new Error(`Existing pre-push hook at ${hookPath}. Integrate owlgate check-push --stdin manually.`);
      }
    } else {
      mkdirSync(dirname(hookPath), { recursive: true });
      writeFileSync(hookPath, OWLGATE_HOOK, { encoding: "utf8", mode: 0o755, flag: "wx" });
    }
    chmodSync(hookPath, 0o755);
  }
  return { mode: "git-hook", path: hookPath };
}
