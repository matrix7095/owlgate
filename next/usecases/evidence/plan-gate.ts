import { PicomatchGlobMatcher } from "../../adapters/fs/l2-rules.js";
import { parseOverlayRaw, POLICY_REL_PATH } from "../../adapters/fs/policy.js";
import { runGitRaw } from "../../adapters/git/index.js";
import { parseNamesZ, parseRefs, parseTreeZ, REFS_FORMAT } from "../../kernel/git-output.js";
import { needsPlan } from "../../kernel/plan-evidence.js";
import { parseProjectScope } from "../../kernel/project-scope.js";

/**
 * Whether a change needs an approved plan or the owner. The rules come from the default branch, never from the change itself.
 * `unknown` means that they could not be read. It is never treated as "no plan needed".
 */
export type RequiredPlan = { readonly kind: "required"; readonly policySha: string; readonly baseSha: string; readonly headSha: string; readonly patterns: readonly string[] };
export type PlanGate = RequiredPlan | { readonly kind: "off" | "clear" | "unknown" } | { readonly kind: "owner"; readonly reason?: string };

export const PLAN_RECOVERY = "Run owlgate oracle plan <file> in the implementing worktree. Include its OwlGate-Plan trailer on each covered commit, then run owlgate review. While oracle.confirm_plans is on, an approval counts only after the owner confirmed it.";
export const OWNER_REQUIRED = "A project scope or plan policy change needs owner review. After the owner agrees in the conversation, add an `OwlGate-Scope-Approved: <owner's words>` trailer to the latest commit that sets the scope.";
export const PLAN_UNAVAILABLE = "Cannot verify the default-branch plan policy. Check the local default branch, fetched refs and repository policy.";
export const ownerRequired = (gate: { readonly reason?: string }): string =>
  gate.reason ? `The proposed project scope is not valid: ${gate.reason}. The scope on the default branch stays in force. Fix the proposed text before asking the owner to approve it.` : OWNER_REQUIRED;
export const planGlob = new PicomatchGlobMatcher();

/** Git without replaced objects and without fetching, so that the answer depends only on what is in this repository. */
export const readGitStrictly = (root: string, ...args: string[]): string => runGitRaw(root, ["--no-optional-locks", "--no-replace-objects", ...args], undefined, undefined, true);
const git = readGitStrictly;

/** The commit whose policy counts: origin's default branch, or the only local one when there is no origin. */
function findAuthority(root: string): string | null {
  const origin = "refs/remotes/origin/", names = ["main", "master"];
  const refs = parseRefs(git(root, "for-each-ref", REFS_FORMAT, "refs/remotes/origin", "refs/heads/main", "refs/heads/master")), head = refs.get(`${origin}HEAD`);
  if (head?.sha && head.target.startsWith(origin)) return head.sha;
  const remote = names.flatMap((name) => refs.get(origin + name) ?? []).filter((ref) => ref.sha && !ref.target).map((ref) => ref.sha);
  const local = names.flatMap((name) => refs.get(`refs/heads/${name}`)?.sha || []);
  if (remote.length === 1) return remote[0]!;
  const hasOrigin = [...refs.keys()].some((name) => name.startsWith(origin)) || git(root, "remote").split(/\r?\n/).includes("origin");
  if (!hasOrigin && local.length === 1) return local[0]!;
  if ([...remote, ...local].some((sha) => readPatternsAt(root, sha).length > 0)) throw new Error(PLAN_UNAVAILABLE);
  return null;
}

/** Undefined when the commit has no such file. A link or a folder in its place is an error. */
function readFileAt(root: string, ref: string, path: string): string | undefined {
  const raw = git(root, "ls-tree", "-z", ref, "--", path), row = parseTreeZ(raw)[0];
  if (!raw) return undefined;
  if (row?.kind !== "blob" || !/^100(?:644|755)$/.test(row.mode)) throw new Error(PLAN_UNAVAILABLE);
  return git(root, "cat-file", "blob", row.sha);
}

function readPatternsAt(root: string, ref: string): readonly string[] {
  const raw = readFileAt(root, ref, POLICY_REL_PATH);
  if (raw === undefined) return [];
  const parsed = parseOverlayRaw(raw, POLICY_REL_PATH, "repo");
  if (!parsed.ok) throw new Error(PLAN_UNAVAILABLE);
  return parsed.overlay.oracle?.require_plan_for ?? [];
}

const readScopeAt = (root: string, ref: string) => parseProjectScope((path) => {
  const text = readFileAt(root, ref, path);
  return text === undefined ? { problem: "absent" } : { text };
});

function readAuthority(root: string, headSha: string): { readonly policySha: string; readonly patterns: readonly string[] } | null {
  const policySha = findAuthority(root);
  if (policySha) return { policySha, patterns: readPatternsAt(root, policySha) };
  if ([...new Set([headSha, "HEAD"])].some((ref) => readPatternsAt(root, ref).length > 0)) throw new Error(PLAN_UNAVAILABLE);
  return null;
}

/** The plan rules in force, or null when the project has none. Throws when they cannot be read. */
export function trustedPlanRules(root: string, headSha = "HEAD") {
  const authority = readAuthority(root, headSha);
  return authority?.patterns.length ? authority : null;
}

export function inspectPlanGate(root: string, headSha: string): PlanGate {
  try {
    const authority = readAuthority(root, headSha);
    if (!authority) return { kind: "off" };
    const { policySha, patterns } = authority;
    if (patterns.length === 0 && !touchesMarkdown(root, policySha, headSha)) return { kind: "off" };
    const baseSha = git(root, "merge-base", policySha, headSha).trim(), paths = parseNamesZ(git(root, "diff", "--no-renames", "--name-only", "-z", baseSha, headSha));
    const owner = findOwnerQuestion(root, { policySha, patterns, baseSha, headSha, paths });
    if (owner) return owner;
    if (patterns.length === 0) return { kind: "off" };
    return needsPlan(paths, patterns, planGlob) ? { kind: "required", policySha, baseSha, headSha, patterns } : { kind: "clear" };
  } catch { return { kind: "unknown" }; }
}

/** Only a Markdown file can hold a project scope, so most changes end here. */
function touchesMarkdown(root: string, policySha: string, headSha: string): boolean {
  try { return parseNamesZ(git(root, "diff", "--no-renames", "--name-only", "-z", `${policySha}...${headSha}`)).some((path) => /\.md$/i.test(path)); }
  catch (err) {
    if (hasNoMergeBase(root, policySha, headSha)) return false;
    throw err;
  }
}

function hasNoMergeBase(root: string, a: string, b: string): boolean {
  try { git(root, "merge-base", a, b); return false; }
  catch (err) { return (err as { status?: unknown }).status === 1; }
}

interface ScopeChange { readonly policySha: string; readonly patterns: readonly string[]; readonly baseSha: string; readonly headSha: string; readonly paths: readonly string[] }

/** The owner decides when a change drops a plan rule, or sets another project scope without the owner's recorded words. */
function findOwnerQuestion(root: string, { policySha, patterns, baseSha, headSha, paths }: ScopeChange): PlanGate | null {
  if (patterns.length > 0 && paths.includes(POLICY_REL_PATH)) {
    const kept = readPatternsAt(root, headSha);
    if (patterns.some((pattern) => !kept.includes(pattern))) return { kind: "owner" };
  }
  const { linked } = readScopeAt(root, policySha), next = readScopeAt(root, headSha);
  if (!(linked && paths.includes(linked)) && next.basis === readScopeAt(root, baseSha).basis) return null;
  if (next.status === "invalid") return { kind: "owner", reason: next.reason };
  return isScopeApproved(root, baseSha, headSha, next.basis) ? null : { kind: "owner" };
}

function isScopeApproved(root: string, baseSha: string, headSha: string, basis: string): boolean {
  const log = git(root, "log", "--format=%H%x00%(trailers:key=OwlGate-Scope-Approved,valueonly,separator=%x1f)%x1e", `${baseSha}..${headSha}`);
  return log.split("\x1e").some((record) => {
    const [sha, words] = record.trimStart().split("\0");
    return Boolean(sha && words?.split("\x1f").some((w) => w.trim())) && readScopeAt(root, sha!).basis === basis;
  });
}
