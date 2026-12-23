import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import {
  canonicalDiskPath, hasExternalOriginOrUrlRewriteConfig, isSameFsPath, readLinkedGitDirs, remoteIdentity, resolveDefaultGitTimeoutMs, resolveGitConfigPath,
} from "./worktree.js";
export {
  collectExternalGitConfigCandidates, hasExternalOriginOrUrlRewriteConfig, inspectPrePushHook, installPrePushHook,
  isSameFsPath, normalizeFsPath, parseRepoSlugFromUrl, readRegisteredLinkedWorktreePaths, remoteIdentity,
  resolveDefaultGitTimeoutMs, resolvePrimaryRepoName,
} from "./worktree.js";

const GIT_MAX_BUFFER = 64 * 1024 * 1024, MERGE_TREE_TIMEOUT_MS = 60_000;
const INCLUDE_RE = /^\s*\[(?:include|includeIf)\b/im, HEX_SHA_RE = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/i;

export const runGit = (cwd: string, args: readonly string[], input?: string, timeoutMs = resolveDefaultGitTimeoutMs()): string =>
  runGitRaw(cwd, args, input, timeoutMs).trim();
export const runGitRaw = (cwd: string, args: readonly string[], input?: string, timeoutMs = resolveDefaultGitTimeoutMs(), localOnly = false): string =>
  execFileSync("git", [...args], {
    ...(localOnly ? { env: { ...process.env, GIT_ALLOW_PROTOCOL: "", GIT_NO_LAZY_FETCH: "1" } } : {}),
    cwd, input, encoding: "utf8", maxBuffer: GIT_MAX_BUFFER, timeout: timeoutMs, windowsHide: true,
    stdio: [input !== undefined ? "pipe" : "ignore", "pipe", "pipe"],
  });
const tryRunGit = (cwd: string, args: readonly string[]): string | null => { try { return runGit(cwd, args); } catch { return null; } };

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

function packedRefsSha(commonDir: string, fullRef: string): string | null {
  const packedPath = join(commonDir, "packed-refs");
  if (!existsSync(packedPath)) return null;
  try {
    const raw = readFileSync(packedPath, "utf8");
    for (const line of raw.split(/\r?\n/)) {
      if (!line || line.startsWith("#") || line.startsWith("^")) continue;
      const space = line.indexOf(" ");
      if (space !== -1 && line.slice(space + 1).trim() === fullRef) {
        const sha = line.slice(0, space).trim();
        return HEX_SHA_RE.test(sha) ? sha.toLowerCase() : null;
      }
    }
  } catch {}
  return null;
}

const packedRefsHas = (commonDir: string, fullRef: string): boolean => packedRefsSha(commonDir, fullRef) !== null;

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
      const sha = existsSync(refPath) && statSync(refPath).isFile()
        ? readFileSync(refPath, "utf8").trim()
        : (!existsSync(join(dirs.commonDir, "reftable")) && existsSync(join(dirs.commonDir, "refs"))
          ? packedRefsSha(dirs.commonDir, `refs/heads/${branch}`) : null);
      if (!sha || !HEX_SHA_RE.test(sha)) return null;
      const tagPath = join(dirs.commonDir, "refs", "tags", ...branch.split("/"));
      const hasTagCollision = existsSync(tagPath) || packedRefsHas(dirs.commonDir, `refs/tags/${branch}`);
      return { kind: "branch", branch, sha: sha.toLowerCase(), hasTagCollision };
    }
  } catch {}
  return null;
}

function readRefShaFast(repoRoot: string, fullRef: string): string | null {
  if (hasGitConfigEnv(true) || !fullRef.startsWith("refs/") || fullRef.includes("..") || fullRef.includes("\\")) return null;
  const dirs = resolveGitDirsFast(repoRoot);
  if (!dirs || existsSync(join(dirs.commonDir, "reftable")) || !existsSync(join(dirs.commonDir, "refs"))) return null;
  const loosePath = join(dirs.commonDir, ...fullRef.split("/"));
  try {
    if (existsSync(loosePath) && statSync(loosePath).isFile()) {
      const raw = readFileSync(loosePath, "utf8").trim();
      return HEX_SHA_RE.test(raw) ? raw.toLowerCase() : null;
    }
  } catch { return null; }
  return packedRefsSha(dirs.commonDir, fullRef);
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

// `[section]` or `[section "subsection"]`, optionally followed by a comment.
const CONFIG_HEADER_RE = /^\[\s*([A-Za-z0-9-]+)(?:\s+"([^"\\]*)")?\s*\]\s*(?:[#;].*)?$/;
// A whole quoted value with an optional trailing comment, e.g. `"a b" # note`.
const QUOTED_VALUE_RE = /^"([^"\\]*)"\s*(?:[#;].*)?$/;

/**
 * Reads one section of a Git config file without spawning git. Returns null whenever the file
 * uses syntax this reader does not model (includes, legacy `[section.sub]` headers, a key on the
 * header line, escapes or partial quoting) so callers fall back to git itself.
 * Section names compare case-insensitively and subsection names exactly, as in git.
 */
function readGitConfigSection(
  configPath: string, section: string, subsection: string | null, abortRe?: RegExp, firstWins = false,
): ReadonlyMap<string, string> | null {
  const raw = readFileSync(configPath, "utf8");
  if (INCLUDE_RE.test(raw) || (abortRe && abortRe.test(raw))) return null;
  let active = false;
  const entries = new Map<string, string>();
  for (const line of raw.split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith("#") || t.startsWith(";")) continue;
    if (t.startsWith("[")) {
      const header = CONFIG_HEADER_RE.exec(t);
      if (!header) return null;
      active = header[1]!.toLowerCase() === section && (header[2] ?? null) === subsection;
      continue;
    }
    if (!active) continue;
    const eq = t.indexOf("="); if (eq === -1) continue;
    const key = t.slice(0, eq).trim().toLowerCase();
    let val = t.slice(eq + 1).trim();
    if (/["\\]/.test(val)) {
      const quoted = QUOTED_VALUE_RE.exec(val);
      if (!quoted) return null;
      val = quoted[1]!;
    } else val = val.replace(/[#;].*$/, "").trim();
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
      const core = readGitConfigSection(cfgPath, "core", null);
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

/** Scope is advisory, but a local branch must never supply its own mandate. */
export function resolveOriginDefaultSha(cwd: string): string | null {
  const root = "refs/remotes/origin/";
  const head = root + "HEAD", main = root + "main", master = root + "master";
  const raw = tryRunGit(cwd, ["for-each-ref", "--format=%(refname)%09%(symref)%09%(objectname)", head, main, master]);
  if (!raw) return null;
  const candidates: string[] = [];
  for (const line of raw.split(/\r?\n/)) {
    const [ref, target, sha] = line.split("\t");
    if (!ref || !sha || !HEX_SHA_RE.test(sha)) continue;
    if (ref === head) return target?.startsWith(root) ? sha : null;
    if (!target && (ref === main || ref === master)) candidates.push(sha);
  }
  return candidates.length === 1 ? candidates[0]! : null;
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

export function resolvePrimaryRepoRoot(repoRoot: string): string | null {
  try {
    const linked = readLinkedGitDirs(repoRoot);
    if (!linked || linked.gitDir === linked.commonDir || basename(linked.commonDir) !== ".git") return null;
    const primary = dirname(linked.commonDir), norm = (p: string) => (process.platform === "win32" ? resolve(p).toLowerCase() : resolve(p));
    return norm(primary) === norm(repoRoot) ? null : isNonBarePrimaryGitDir(join(primary, ".git"), primary) ? primary : null;
  } catch { return null; }
}

export interface CheckoutRootInspection { readonly linkedPrimary: string | null; readonly effectivePrimary: string | null }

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

export function resolveOriginUrl(cwd: string): string | null {
  if (!hasGitConfigEnv() && !hasExternalOriginOrUrlRewriteConfig()) {
    try {
      const dirs = resolveGitDirsFast(cwd);
      const cfg = dirs ? join(dirs.commonDir, "config") : resolveGitConfigPath(cwd);
      const hasWorktreeCfg = Boolean(dirs && existsSync(join(dirs.gitDir, "config.worktree")));
      const section = !hasWorktreeCfg && cfg && existsSync(cfg)
        ? readGitConfigSection(cfg, "remote", "origin", /\b(?:insteadOf|pushInsteadOf|worktreeconfig)\b/i, true)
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

/** What identifies this project in a stored plan round: the remote, and the shared Git directory for a project without one. */
export const readProjectSource = (repoRoot: string): { readonly origin: string | null; readonly common_dir: string } => ({
  origin: remoteIdentity(resolveOriginUrl(repoRoot)), common_dir: canonicalDiskPath(resolve(repoRoot, runGit(repoRoot, ["rev-parse", "--git-common-dir"]))),
});
export const hasCommit = (repoRoot: string, sha: string): boolean => tryRunGit(repoRoot, ["cat-file", "-e", `${sha}^{commit}`]) !== null;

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
  const res = spawnSync("git", ["show-ref", "--verify", "--quiet", `refs/heads/${branch}`], {
    cwd: repoRoot, timeout: resolveDefaultGitTimeoutMs(), windowsHide: true, stdio: "ignore",
  });
  return !res.error && res.status === 0;
}
export const tryGetCommitMergeBase = (repoRoot: string, commitA: string, commitB: string): string | null => tryRunGit(repoRoot, ["merge-base", commitA, commitB]);
export type MergeTreeWriteResult = { readonly ok: true; readonly treeOid: string; readonly conflictedPaths: readonly string[] } | { readonly ok: false };

export function runMergeTreeWriteTree(
  repoRoot: string,
  branch1: string,
  branch2: string,
  options?: { readonly conflictStyle?: "diff3" },
): MergeTreeWriteResult {
  const prefix = options?.conflictStyle === "diff3" ? ["-c", "merge.conflictStyle=diff3"] : [];
  const res = spawnSync("git", [...prefix, "merge-tree", "--write-tree", "--name-only", "--no-messages", "-z", branch1, branch2], {
    cwd: repoRoot, encoding: "utf8", maxBuffer: GIT_MAX_BUFFER, timeout: MERGE_TREE_TIMEOUT_MS, windowsHide: true, stdio: ["ignore", "pipe", "pipe"],
  });
  if (res.error || (res.status !== 0 && res.status !== 1)) return { ok: false };
  const tokens = (typeof res.stdout === "string" ? res.stdout : "").split("\0"), treeOid = tokens[0]?.trim() ?? "";
  if (!/^[0-9a-f]{40,64}$/i.test(treeOid)) return { ok: false };
  return { ok: true, treeOid, conflictedPaths: res.status === 1 ? tokens.slice(1).filter(Boolean) : [] };
}

export function readGitBlobTextAtRef(repoRoot: string, ref: string, repoRelPath: string): string | null {
  const res = spawnSync("git", ["--no-optional-locks", "show", `${ref}:${repoRelPath}`], {
    cwd: repoRoot, maxBuffer: GIT_MAX_BUFFER, timeout: resolveDefaultGitTimeoutMs(), windowsHide: true, stdio: ["ignore", "pipe", "pipe"],
  });
  if (res.error || res.status !== 0 || !Buffer.isBuffer(res.stdout)) return null;
  if (res.stdout.includes(0)) return null;
  return res.stdout.toString("utf8");
}

/** Reads one regular text file at a commit without fetching anything, and says why when it cannot. */
export function readLocalTextFileAtRef(repoRoot: string, ref: string, path: string, byteLimit: number):
  { readonly text: string } | { readonly problem: "absent" | "too_large" | "not_a_file" | "unreadable" } {
  const read = (...args: string[]) => runGitRaw(repoRoot, ["--no-optional-locks", ...args], undefined, undefined, true);
  try {
    const row = read("ls-tree", "-l", "-z", ref, "--", path);
    if (!row) return { problem: "absent" };
    const blob = /^100(?:644|755) blob ([0-9a-f]+) +(\S+)\t/.exec(row);
    if (!blob) return { problem: "not_a_file" };
    if (Number(blob[2]) > byteLimit) return { problem: "too_large" };
    const text = read("cat-file", "blob", blob[1]!);
    return text.includes("\0") ? { problem: "not_a_file" } : { text };
  } catch { return { problem: "unreadable" }; }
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
  const localSha = readRefShaFast(repoRoot, `refs/heads/${targetRef}`);
  const remoteSha = localSha ? readRefShaFast(repoRoot, remoteRef) : null;
  const dirs = localSha && localSha === remoteSha ? resolveGitDirsFast(repoRoot) : null;
  const sameLocalAndRemote = Boolean(
    dirs && !existsSync(join(dirs.gitDir, targetRef)) && !existsSync(join(dirs.commonDir, targetRef)) && refDefinitelyAbsentFast(repoRoot, `refs/tags/${targetRef}`),
  );
  const localMb = tryRunGit(repoRoot, ["merge-base", targetRef, headRef]);
  const remoteMb = sameLocalAndRemote || refDefinitelyAbsentFast(repoRoot, remoteRef) ? null : tryRunGit(repoRoot, ["merge-base", remoteRef, headRef]);
  if (localMb && remoteMb) return pickPreferredLocalOrRemote(repoRoot, localMb, remoteMb, localMb, remoteMb);
  if (remoteMb || localMb) return (remoteMb ?? localMb)!;
  throw new Error(`Cannot find the merge-base of ${headRef} with ${targetRef} or ${remoteRef}; fetch the default branch first.`);
}
