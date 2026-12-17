import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PicomatchGlobMatcher } from "../../adapters/fs/l2-rules.js";
import { normalizeWorktreePath } from "../../adapters/fs/path.js";
import { parseOverlayRaw, POLICY_REL_PATH } from "../../adapters/fs/policy.js";
import { runGitRaw } from "../../adapters/git/index.js";
import { parseRoundResultJson } from "../../kernel/case-summary.js";
import { needsPlan, selectDeliveryPlan, samePlanReceipt, type PlanReceipt } from "../../kernel/plan-evidence.js";
import { parsePlanMarkdownSections } from "../../kernel/oracle-roles.js";
import type { CaseRecord, StorePort } from "../../ports/store.js";
import { isRenamedWorktreeLineage } from "./clean-sync.js";

const glob = new PicomatchGlobMatcher();
type Ledger = Pick<StorePort, "getCase" | "getRound">;
type Guard = { kind: "required"; policySha: string; baseSha: string; headSha: string; patterns: readonly string[] };
export type PlanGate = Guard | { kind: "off" | "clear" | "owner" | "unknown" };
export const PLAN_RECOVERY = "Run owlgate oracle plan <file> in the implementing worktree. Include its OwlGate-Plan trailer on each covered commit, then run owlgate review.";
export const OWNER_REQUIRED = "A project scope or plan policy change needs owner review. After the owner agrees in the conversation, add an `OwlGate-Scope-Approved: <owner's words>` trailer to the latest commit that sets the scope.";
const SCOPE_TRAILER = "OwlGate-Scope-Approved";
export const PLAN_UNAVAILABLE = "Cannot verify the default-branch plan policy. Check the local default branch, fetched refs and repository policy.";

function git(root: string, ...args: string[]): string {
  return runGitRaw(root, ["--no-optional-locks", "--no-replace-objects", ...args], undefined, undefined, true);
}

function authority(root: string): string | undefined {
  const prefix = "refs/remotes/origin/";
  const lines = git(root, "for-each-ref", "--format=%(refname)%09%(symref)%09%(objectname)",
    "refs/remotes/origin", "refs/heads/main", "refs/heads/master");
  const local: string[] = [], remote: string[] = [];
  let hasTrackingRefs = false;
  for (const line of lines.trimEnd().split("\n")) {
    const [name, target, oid] = line.split("\t");
    if (!name || !oid) continue;
    if (name.startsWith(prefix)) hasTrackingRefs = true;
    if (name === prefix + "HEAD" && target?.startsWith(prefix)) return oid;
    if (!target && (name === prefix + "main" || name === prefix + "master")) remote.push(oid);
    if (name === "refs/heads/main" || name === "refs/heads/master") local.push(oid);
  }
  if (remote.length === 1) return remote[0];
  const hasOrigin = hasTrackingRefs || git(root, "remote").split(/\r?\n/).includes("origin");
  if (!hasOrigin && local.length === 1) return local[0];
  if ([...remote, ...local].some(ref => patternsAt(root, ref).length > 0)) throw new Error(PLAN_UNAVAILABLE);
  return undefined;
}

function file(root: string, ref: string, path: string): string | undefined {
  const row = git(root, "ls-tree", ref, "--", path);
  if (!row) return undefined;
  const blob = /^100(?:644|755) blob ([a-f0-9]+)\t/.exec(row);
  if (!blob) throw new Error(PLAN_UNAVAILABLE);
  return git(root, "cat-file", "blob", blob[1]!);
}

function patternsAt(root: string, ref: string): readonly string[] {
  const raw = file(root, ref, POLICY_REL_PATH);
  if (raw === undefined) return [];
  const result = parseOverlayRaw(raw, POLICY_REL_PATH, "repo");
  if (!result.ok) throw new Error(PLAN_UNAVAILABLE);
  return result.overlay.oracle?.require_plan_for ?? [];
}

function scopeAt(root: string, ref: string): string {
  const parts = parsePlanMarkdownSections(file(root, ref, "AGENTS.md") ?? "", 2)
    .filter(s => s.level === 2 && s.normalizedHeading === "project scope");
  return parts.map(s => s.body).join("\n");
}

const scopeLink = (scope: string) => /^\[[^\]\n]+\]\(([^\n]*)\)$/.exec(scope)?.[1]?.replace(/^\.\//, "");

// The scope the gates judge: the inline section plus the file it links to, both read at the same ref.
function effectiveScope(root: string, ref: string): string {
  const scope = scopeAt(root, ref), linked = scopeLink(scope);
  const safe = linked && /^[\p{L}\p{N}._/-]+\.md$/iu.test(linked) && !linked.split("/").some(part => !part || part === "." || part === "..");
  return safe ? `${scope}\0${file(root, ref, linked) ?? ""}` : scope;
}

// Approval binds to content: some commit in range carries the trailer and already had the scope now at head.
function scopeApproved(root: string, baseSha: string, headSha: string, headScope: string): boolean {
  const raw = git(root, "log", `--format=%H%x00%(trailers:key=${SCOPE_TRAILER},valueonly,separator=%x1f)%x1e`, `${baseSha}..${headSha}`);
  return raw.split("\x1e").some(record => {
    const [sha, value] = record.replace(/^\s+/, "").split("\0");
    return !!sha && !!value?.split("\x1f").some(v => v.trim()) && effectiveScope(root, sha) === headScope;
  });
}

function trustedAuthority(root: string, headSha: string) {
  const policySha = authority(root);
  if (!policySha) {
    if (patternsAt(root, headSha).length || (headSha !== "HEAD" && patternsAt(root, "HEAD").length)) throw new Error(PLAN_UNAVAILABLE);
    return null;
  }
  return { policySha, patterns: patternsAt(root, policySha) };
}

export function trustedPlanRules(root: string, headSha = "HEAD") {
  const rules = trustedAuthority(root, headSha);
  return rules?.patterns.length ? rules : null;
}

export function inspectPlanGate(root: string, headSha: string): PlanGate {
  try {
    const rules = trustedAuthority(root, headSha);
    if (!rules) return { kind: "off" };
    const { policySha, patterns } = rules;
    if (!patterns.length) {
      // Fast path for repos without plan rules: only AGENTS.md or a linked .md file can change the scope.
      let changed: string[];
      try { changed = git(root, "diff", "--no-renames", "--name-only", "-z", `${policySha}...${headSha}`).split("\0"); }
      catch { return { kind: "off" }; } // no shared history: stay open as before
      if (!changed.some(p => /\.md$/i.test(p))) return { kind: "off" };
    }
    const baseSha = git(root, "merge-base", policySha, headSha).trim();
    const paths = git(root, "diff", "--no-renames", "--name-only", "-z", baseSha, headSha).split("\0").filter(Boolean);
    if (patterns.length && paths.includes(POLICY_REL_PATH)) {
      const next = patternsAt(root, headSha);
      if (patterns.some(p => !next.includes(p))) return { kind: "owner" };
    }
    const linked = scopeLink(scopeAt(root, policySha)), headScope = effectiveScope(root, headSha);
    const scopeChanged = (linked && paths.includes(linked)) || (paths.includes("AGENTS.md") && scopeAt(root, headSha) !== scopeAt(root, baseSha)) ||
      headScope !== effectiveScope(root, baseSha);
    if (scopeChanged && !scopeApproved(root, baseSha, headSha, headScope)) return { kind: "owner" };
    if (!patterns.length) return { kind: "off" };
    return needsPlan(paths, patterns, glob) ? { kind: "required", policySha, baseSha, headSha, patterns } : { kind: "clear" };
  } catch { return { kind: "unknown" }; }
}

function readChanges(root: string, gate: Guard) {
  const raw = git(root, "log", "-c", "--no-color", "--no-decorate", "--no-renames", "--no-notes", "--no-show-signature", "--name-only", "-z",
    "--pretty=tformat:%x00%H%x00%P%x00%(trailers:key=OwlGate-Plan,valueonly,separator=%x2C)", `${gate.baseSha}..${gate.headSha}`, "--");
  const tokens = raw.split("\0"), changes: { sha: string; trailer: string; paths: string[] }[] = [];
  for (let i = 0; i < tokens.length - 1;) {
    if (tokens[i++] !== "") throw new Error(PLAN_UNAVAILABLE);
    const sha = tokens[i++]!, merge = tokens[i++]!.includes(" "), trailer = tokens[i++]!;
    if (merge && tokens[i] === "") i++;
    const paths: string[] = [];
    while (tokens[i]) {
      const token = tokens[i++]!;
      paths.push(merge || paths.length ? token : token.replace(/^\n/, ""));
    }
    changes.push({ sha, trailer, paths });
  }
  return changes;
}

export interface PlanIdentity {
  readonly repo: string;
  readonly repoRoot: string;
  readonly branch: string;
  readonly stateDir: string;
}

function lookup(input: PlanIdentity, db: Ledger, gate: Guard, id: string) {
  if (!/^plan-[0-9a-f]{8}$/.test(id)) return null;
  const c = db.getCase(id);
  if (!c || c.kind !== "plan" || c.role !== "oracle" || c.status !== "approve" || c.repo !== input.repo ||
    !c.planPath || !c.planHash || c.worktreePath !== normalizeWorktreePath(input.repoRoot) ||
    (c.branch !== input.branch && !isRenamedWorktreeLineage(input.repoRoot, c, gate.headSha))) return null;
  const round = db.getRound(id, c.round);
  const result = parseRoundResultJson(round?.result);
  if (!round?.headSha || !/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/.test(round.headSha) || c.lastReviewedSha !== round.headSha || !round.endedAt || result?.["plan_hash"] !== c.planHash ||
    !(result["result"] === "APPROVE" || (result["effective_result"] === "APPROVE" && result["soft_landed"] === true))) return null;
  const path = join(input.stateDir, "cases", id, `round-${c.round}`, "plan-snapshot.md");
  if (createHash("sha256").update(readFileSync(path)).digest("hex") !== c.planHash) return null;
  const receipt: PlanReceipt = { caseId: id, planHash: c.planHash, planHead: round.headSha, policySha: gate.policySha, baseSha: gate.baseSha, headSha: gate.headSha };
  return { plan: c, receipt };
}

export function verifyPlanCommits(input: PlanIdentity, db: Ledger, gate: Guard) {
  try {
    const selected = selectDeliveryPlan(readChanges(input.repoRoot, gate), gate.patterns, glob);
    if (!selected) return null;
    const proof = lookup(input, db, gate, selected.caseId);
    if (!proof) return null;
    for (const commit of selected.commits) {
      if (proof.receipt.planHead === commit) return null;
      git(input.repoRoot, "merge-base", "--is-ancestor", proof.receipt.planHead, commit);
    }
    return proof;
  } catch { return null; }
}

export function hasPlanReceipt(input: PlanIdentity, db: Ledger, gate: Guard, review: CaseRecord): boolean {
  try {
    if (review.kind !== "review" || review.role !== "reviewer" || review.repo !== input.repo || review.baseSha !== gate.baseSha || review.lastReviewedSha !== gate.headSha ||
      review.worktreePath !== normalizeWorktreePath(input.repoRoot)) return false;
    const round = db.getRound(review.caseId, review.round);
    const raw = parseRoundResultJson(round?.result)?.["plan_evidence"];
    if (round?.headSha !== gate.headSha || !raw || typeof raw !== "object" || !("caseId" in raw) || typeof raw.caseId !== "string") return false;
    const proof = lookup(input, db, gate, raw.caseId);
    return !!proof && review.planHash === proof.receipt.planHash && samePlanReceipt(raw, proof.receipt);
  } catch { return false; }
}
