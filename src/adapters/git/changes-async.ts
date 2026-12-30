import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { parseNumstatZ, parseRefs, parseStatusZ, type RefRow, REFS_FORMAT } from "../../kernel/git-output.js";
import type { ChangedFileStat } from "../../kernel/policy.js";
import { runAsync } from "../process.js";
import { countLines, EMPTY_TREE_ARGS, sumNumstat } from "./dirty.js";
import { DEFAULT_BRANCH_REFS, detectDefaultBranch } from "./refs.js";

/**
 * The change in a worktree, read without blocking, for a process that has other work to do meanwhile. It only looks: Git may not refresh
 * the index, because an agent can be running its own Git commands in the same worktree.
 */
export interface ChangeLimits {
  readonly timeoutMs?: number;
  /** New files over these limits count as files without lines. */
  readonly maxUntrackedFiles?: number; readonly maxUntrackedBytes?: number;
}
export interface WorktreeChange { readonly files: readonly ChangedFileStat[]; /** Null when Git does not know a base. */ readonly baseRef: string | null; readonly target: "WORKING" | "HEAD" | null }
type Git = (...args: readonly string[]) => Promise<string>;

const TIMEOUT_MS = 15_000, READS_AT_ONCE = 8, LOCAL = "refs/heads/", ORIGIN = "refs/remotes/origin/";
const UNKNOWN: WorktreeChange = { files: [], baseRef: null, target: null };

const gitIn = (cwd: string, timeoutMs = TIMEOUT_MS): Git => async (...args) => {
  const { exitCode, stdout, stderr, startError } = await runAsync("git", ["--no-optional-locks", ...args], { cwd, timeoutMs });
  if (exitCode !== 0) throw new Error(startError ?? `Command failed: git --no-optional-locks ${args.join(" ")}\n${stderr}`);
  return stdout;
};
const succeeds = (run: Promise<string>): Promise<boolean> => run.then(() => true, () => false);

export const resolveRepoRootAsync = async (dir: string): Promise<string> => (await gitIn(dir)("rev-parse", "--show-toplevel")).trim();
export const parseStatusUntrackedZ = (raw: string): string[] => parseStatusZ(raw).flatMap(({ code, path }) => (code === "??" ? [path] : []));

/** The local edits, or else the commits since the default branch. `requireKnownBase` refuses to guess which branch that is. */
export async function readWorktreeChange(repoRoot: string, { requireKnownBase = false, ...limits }: ChangeLimits & { readonly requireKnownBase?: boolean } = {}): Promise<WorktreeChange> {
  const git = gitIn(repoRoot, limits.timeoutMs), status = await git("status", "--porcelain=v1", "-z", "--untracked-files=all");
  return status ? readLocalEdits(repoRoot, git, status, limits) : readBranch(git, requireKnownBase);
}

async function readLocalEdits(repoRoot: string, git: Git, status: string, { maxUntrackedFiles = Infinity, maxUntrackedBytes = Infinity }: ChangeLimits): Promise<WorktreeChange> {
  const head = (await git("rev-parse", "--revs-only", "HEAD")).trim();
  const base = head || (await git(...EMPTY_TREE_ARGS)).trim();
  const stats = sumNumstat(await git("diff", "-z", "--numstat", base, "--"));
  const added = parseStatusUntrackedZ(status).filter((path) => !stats.has(path));
  for (let start = 0; start < added.length; start += READS_AT_ONCE) {
    const batch = added.slice(start, start + READS_AT_ONCE), counts = await Promise.all(batch.map((path, i) => (start + i < maxUntrackedFiles ? countLinesOf(join(repoRoot, path), maxUntrackedBytes) : 0)));
    batch.forEach((path, i) => stats.set(path, { path, added: counts[i]!, deleted: 0 }));
  }
  return { files: [...stats.values()], baseRef: head ? "HEAD" : null, target: "WORKING" };
}
async function countLinesOf(path: string, maxBytes: number): Promise<number> {
  try {
    const info = await stat(path);
    return info.isFile() && info.size <= maxBytes ? countLines(await readFile(path)) : 0;
  } catch { return 0; }
}

async function readBranch(git: Git, requireKnownBase: boolean): Promise<WorktreeChange> {
  const refs = await readRefs(git, DEFAULT_BRANCH_REFS), detected = detectDefaultBranch(new Map(Array.from(refs, ([name, { target }]) => [name, target])));
  if (!detected && requireKnownBase) return UNKNOWN;
  const branch = detected ?? ((await git("rev-parse", "--abbrev-ref", "HEAD").catch(() => "")).trim() || "main"), nearest = branch.includes("/") ? branch : await pickSide(git, branch, refs);
  // The full name, because a tag can have the same short name as the branch.
  const base = (await git("merge-base", requireKnownBase && nearest === branch ? LOCAL + branch : nearest, "HEAD").catch(() => "")).trim();
  return base ? { files: parseNumstatZ(await git("diff", "-z", "--numstat", base, "HEAD")), baseRef: base, target: "HEAD" } : UNKNOWN;
}
const readRefs = async (git: Git, names: readonly string[]): Promise<ReadonlyMap<string, RefRow>> => parseRefs(await git("for-each-ref", REFS_FORMAT, ...names).catch(() => ""));

/** The local branch only when it holds everything that the remote one has, and more. */
async function pickSide(git: Git, branch: string, known: ReadonlyMap<string, RefRow>): Promise<string> {
  const names = [LOCAL + branch, ORIGIN + branch] as const, refs = names.some((name) => known.get(name)?.sha) ? known : await readRefs(git, names), [local, remote] = names.map((name) => refs.get(name)?.sha);
  if (!remote) return branch;
  const contains = (older: string, newer: string) => succeeds(git("merge-base", "--is-ancestor", older, newer));
  return local && local !== remote && !(await contains(local, remote)) && await contains(remote, local) ? branch : names[1];
}
