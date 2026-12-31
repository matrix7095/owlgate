import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { isObjectId, type RefRow } from "../../kernel/git-output.js";
import { findGitDirs, type GitDirs } from "./checkout.js";
import { hasGitConfigEnv, readRefs, runGit, runGitRaw, runGitWithStatus, tryRunGit } from "./run.js";

/** What the files of a repository say about a ref. `unknown` means that Git has to answer: another storage format, a symbolic ref or a damaged file. */
type RefLookup = { readonly state: "found"; readonly sha: string } | { readonly state: "absent" | "unknown" };
const ABSENT: RefLookup = { state: "absent" }, UNKNOWN: RefLookup = { state: "unknown" };
const asLookup = (sha: string): RefLookup => (isObjectId(sha) ? { state: "found", sha: sha.toLowerCase() } : UNKNOWN);

function lookupPackedRef(commonDir: string, ref: string): RefLookup {
  const path = join(commonDir, "packed-refs");
  if (!existsSync(path)) return ABSENT;
  for (const line of readFileSync(path, "utf8").split(/\r?\n/)) {
    const space = line.indexOf(" ");
    if (space > 0 && !/^[#^]/.test(line) && line.slice(space + 1).trim() === ref) return asLookup(line.slice(0, space));
  }
  return ABSENT;
}

function lookupRefIn({ commonDir }: GitDirs, ref: string): RefLookup {
  if (!ref.startsWith("refs/") || ref.includes("..") || ref.includes("\\")) return UNKNOWN;
  if (existsSync(join(commonDir, "reftable")) || !existsSync(join(commonDir, "refs"))) return UNKNOWN;
  try {
    const loose = join(commonDir, ...ref.split("/"));
    if (!existsSync(loose)) return lookupPackedRef(commonDir, ref);
    return statSync(loose).isFile() ? asLookup(readFileSync(loose, "utf8").trim()) : UNKNOWN;
  } catch { return UNKNOWN; }
}

const fastGitDirs = (cwd: string): GitDirs | null => (hasGitConfigEnv(true) ? null : findGitDirs(cwd));
function lookupRef(cwd: string, ref: string): RefLookup {
  const dirs = fastGitDirs(cwd);
  return dirs ? lookupRefIn(dirs, ref) : UNKNOWN;
}

/** The commit and branch of `HEAD` from the files. `branch` is null for a detached `HEAD`. */
function readHead(cwd: string): { readonly sha: string; readonly branch: string | null; readonly ambiguous: boolean } | null {
  const dirs = fastGitDirs(cwd);
  if (!dirs) return null;
  try {
    const raw = readFileSync(join(dirs.gitDir, "HEAD"), "utf8").trim(), branch = /^ref: refs\/heads\/(.+)$/.exec(raw)?.[1]?.trim();
    if (isObjectId(raw)) return { sha: raw.toLowerCase(), branch: null, ambiguous: false };
    const tip = branch ? lookupRefIn(dirs, `refs/heads/${branch}`) : UNKNOWN;
    // Git spells the short name in another way when a tag has the same name.
    return branch && tip.state === "found" ? { sha: tip.sha, branch, ambiguous: lookupRefIn(dirs, `refs/tags/${branch}`).state !== "absent" } : null;
  } catch { return null; }
}

export const resolveHeadSha = (cwd: string): string => readHead(cwd)?.sha ?? runGit(cwd, ["rev-parse", "HEAD"]);

export function resolveCurrentBranch(cwd: string): string {
  const head = readHead(cwd);
  return head && !head.ambiguous ? head.branch ?? "HEAD" : runGit(cwd, ["rev-parse", "--abbrev-ref", "HEAD"]);
}

/** A valid symbolic HEAD with an absent local branch, distinct from a broken ref. */
export function isUnbornHead(cwd: string): boolean {
  if (readHead(cwd)) return false;
  const ref = tryRunGit(cwd, ["symbolic-ref", "--quiet", "HEAD"]);
  if (ref?.startsWith("refs/heads/") && runGitWithStatus(cwd, ["show-ref", "--verify", "--quiet", ref])?.status === 1) return true;
  // Without --verify, rev-parse can accept a file named HEAD even when the ref is broken.
  runGit(cwd, ["rev-parse", "--verify", "HEAD"]);
  return false;
}

export function localBranchExists(repoRoot: string, branch: string): boolean {
  if (!branch || branch === "HEAD") return false;
  const ref = `refs/heads/${branch}`, { state } = lookupRef(repoRoot, ref);
  return state === "unknown" ? tryRunGit(repoRoot, ["show-ref", "--verify", "--quiet", ref]) !== null : state === "found";
}

export const hasCommit = (repoRoot: string, sha: string): boolean => tryRunGit(repoRoot, ["cat-file", "-e", `${sha}^{commit}`]) !== null;

/** Only a quiet negative lookup means the commit is absent. A broken object or a failed Git command must still stop review. */
export function hasLocalCommit(repoRoot: string, sha: string): boolean {
  if (!isObjectId(sha)) throw new Error("Expected a full Git commit ID.");
  try {
    runGitRaw(repoRoot, ["rev-parse", "--verify", "--quiet", "--end-of-options", `${sha}^{commit}`], undefined, undefined, true);
    return true;
  } catch (err) {
    const failure = err as { status?: number; stderr?: string };
    if (failure.status === 1 && failure.stderr === "") return false;
    throw err;
  }
}

export const isCommitAncestor = (repoRoot: string, ancestorRef: string, descendantRef: string): boolean =>
  tryRunGit(repoRoot, ["merge-base", "--is-ancestor", ancestorRef, descendantRef]) !== null;
export const tryGetCommitMergeBase = (repoRoot: string, commitA: string, commitB: string): string | null => tryRunGit(repoRoot, ["merge-base", commitA, commitB]);

const LOCAL = "refs/heads/", ORIGIN = "refs/remotes/origin/", MAIN_NAMES = ["main", "master"];
export const branchRefNames = (branch: string) => [LOCAL + branch, ORIGIN + branch] as const;
export const DEFAULT_BRANCH_REFS: readonly string[] = [`${ORIGIN}HEAD`, ...[LOCAL, ORIGIN].flatMap((root) => MAIN_NAMES.map((name) => root + name))];

/** `refs` maps each ref to the ref that it points at. */
export function detectDefaultBranch(refs: ReadonlyMap<string, string>): string | null {
  const head = refs.get(`${ORIGIN}HEAD`);
  if (head?.startsWith(ORIGIN) && head.length > ORIGIN.length) return head.slice(ORIGIN.length);
  return [LOCAL, ORIGIN].flatMap((root) => MAIN_NAMES.filter((name) => refs.has(root + name)))[0] ?? null;
}

/** Scope is advisory, but a local branch must never supply its own mandate. */
export function resolveOriginDefaultSha(cwd: string): string | null {
  const refs = readRefs(cwd, [`${ORIGIN}HEAD`, ...MAIN_NAMES.map((name) => ORIGIN + name)]), head = refs?.get(`${ORIGIN}HEAD`);
  if (head) return head.target.startsWith(ORIGIN) ? head.sha : null;
  const own = MAIN_NAMES.flatMap((name) => refs?.get(ORIGIN + name) ?? []).filter((ref) => !ref.target);
  return own.length === 1 ? own[0]!.sha : null;
}

const defaultBranchFrom = (refs: ReadonlyMap<string, RefRow> | null): string | null => detectDefaultBranch(new Map(Array.from(refs ?? [], ([name, ref]) => [name, ref.target])));
function guessBranch(cwd: string, fallbackBranch?: string): string {
  if (fallbackBranch) return fallbackBranch;
  try { return resolveCurrentBranch(cwd) || "main"; } catch { return "main"; }
}

export const resolveDefaultBranch = (cwd: string, fallbackBranch?: string): string => defaultBranchFrom(readRefs(cwd, DEFAULT_BRANCH_REFS)) ?? guessBranch(cwd, fallbackBranch);

/** `fallback` is set when the repository does not name a default branch, so the answer is only a guess. */
export function resolveDefaultBranchAndTarget(cwd: string, fallbackBranch?: string): { readonly defaultBranch: string; readonly targetRef: string; readonly fallback?: true } {
  const refs = readRefs(cwd, DEFAULT_BRANCH_REFS), detected = defaultBranchFrom(refs), defaultBranch = detected ?? guessBranch(cwd, fallbackBranch);
  return { ...(detected ? {} : { fallback: true }), defaultBranch, targetRef: refs && MAIN_NAMES.includes(defaultBranch) ? pickTarget(cwd, defaultBranch, refs) : resolveDefaultTargetRef(cwd, defaultBranch) };
}

/** The side that contains the other one. For two diverged sides, the remote. */
const pickAhead = <T>(repoRoot: string, localSha: string, remoteSha: string, local: T, remote: T): T =>
  localSha === remoteSha || (!isCommitAncestor(repoRoot, localSha, remoteSha) && isCommitAncestor(repoRoot, remoteSha, localSha)) ? local : remote;

function pickTarget(repoRoot: string, branch: string, refs: ReadonlyMap<string, RefRow> | null): string {
  const local = refs?.get(LOCAL + branch)?.sha, remote = refs?.get(ORIGIN + branch)?.sha;
  if (!remote) return branch;
  return local ? pickAhead(repoRoot, local, remote, branch, `origin/${branch}`) : `origin/${branch}`;
}

export const resolveDefaultTargetRef = (repoRoot: string, targetRef: string): string =>
  targetRef.includes("/") ? targetRef : pickTarget(repoRoot, targetRef, readRefs(repoRoot, branchRefNames(targetRef)));

/** A detected default is a branch name even when it contains a slash. Use the full ref so a tag cannot shadow it. */
export function resolveWorktreeTarget(cwd: string): { readonly targetRef: string; readonly fallback?: true } {
  const refs = readRefs(cwd, DEFAULT_BRANCH_REFS), branch = defaultBranchFrom(refs);
  if (!branch) return { targetRef: resolveDefaultTargetRef(cwd, guessBranch(cwd)), fallback: true };
  const names = branchRefNames(branch);
  const target = pickTarget(cwd, branch, MAIN_NAMES.includes(branch) ? refs : readRefs(cwd, names));
  return { targetRef: target === branch ? names[0] : names[1] };
}

/** True when the local and the remote branch are the same commit and nothing else has the short name. */
function isSameOnRemote(repoRoot: string, branch: string): boolean {
  const dirs = fastGitDirs(repoRoot), local = dirs && lookupRefIn(dirs, LOCAL + branch), remote = dirs && lookupRefIn(dirs, ORIGIN + branch);
  if (!dirs || local?.state !== "found" || remote?.state !== "found" || local.sha !== remote.sha) return false;
  return !existsSync(join(dirs.gitDir, branch)) && !existsSync(join(dirs.commonDir, branch)) && lookupRefIn(dirs, `refs/tags/${branch}`).state === "absent";
}

export function getMergeBase(repoRoot: string, targetRef: string, headRef = "HEAD"): string {
  const local = tryGetCommitMergeBase(repoRoot, targetRef, headRef);
  if (targetRef.includes("/")) {
    if (local) return local;
    throw new Error(`Cannot find the merge-base of ${headRef} with ${targetRef}; fetch the default branch first.`);
  }
  const remoteRef = ORIGIN + targetRef, skipRemote = isSameOnRemote(repoRoot, targetRef) || lookupRef(repoRoot, remoteRef).state === "absent";
  const remote = skipRemote ? null : tryGetCommitMergeBase(repoRoot, remoteRef, headRef), found = local && remote ? pickAhead(repoRoot, local, remote, local, remote) : remote ?? local;
  if (found) return found;
  throw new Error(`Cannot find the merge-base of ${headRef} with ${targetRef} or ${remoteRef}; fetch the default branch first.`);
}
