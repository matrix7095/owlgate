import { PicomatchGlobMatcher } from "../../adapters/fs/l2-rules.js";
import { normalizeWorktreePath } from "../../adapters/fs/path.js";
import { parseOverlayRaw, POLICY_REL_PATH } from "../../adapters/fs/policy.js";
import { isCommitAncestor, readProjectSource, runGitRaw } from "../../adapters/git/index.js";
import { decodeRoundOutcome, isJudgedPlan, type RoundOutcome } from "../../kernel/round-outcome.js";
import { needsPlan, selectDeliveryPlan, samePlanReceipt, type PlanReceipt } from "../../kernel/plan-evidence.js";
import { replayBlockers } from "../../kernel/oracle-roles.js";
import { confirmationState } from "../../kernel/plan-confirmation.js";
import { parseProjectScope } from "../../kernel/project-scope.js";
import type { CaseRecord, StorePort } from "../../ports/store.js";
import { isRenamedWorktreeLineage } from "./clean-sync.js";
import { caseProject } from "./plan-history.js";
import { judgedUnderRules, judgedUnderScope, planConfirmationOn, readPlanRules, readPlanSnapshot, readProjectScope } from "./project-scope.js";

const glob = new PicomatchGlobMatcher();
type Ledger = Pick<StorePort, "getCase" | "getRound" | "listCases" | "listRounds">;
type Guard = { kind: "required"; policySha: string; baseSha: string; headSha: string; patterns: readonly string[] };
export type PlanGate = Guard | { kind: "off" | "clear" | "unknown" } | { kind: "owner"; reason?: string };
export const PLAN_RECOVERY = "Run owlgate oracle plan <file> in the implementing worktree. Include its OwlGate-Plan trailer on each covered commit, then run owlgate review. While oracle.confirm_plans is on, an approval counts only after the owner confirmed it.";
export const OWNER_REQUIRED = "A project scope or plan policy change needs owner review. After the owner agrees in the conversation, add an `OwlGate-Scope-Approved: <owner's words>` trailer to the latest commit that sets the scope.";
export const ownerRequired = (gate: { readonly reason?: string }): string =>
  gate.reason ? `The proposed project scope is not valid: ${gate.reason}. The scope on the default branch stays in force. Fix the proposed text before asking the owner to approve it.` : OWNER_REQUIRED;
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

function scopeAt(root: string, ref: string) {
  return parseProjectScope((path) => { const text = file(root, ref, path); return text === undefined ? { problem: "absent" } : { text }; });
}

function scopeApproved(root: string, baseSha: string, headSha: string, headBasis: string): boolean {
  const raw = git(root, "log", `--format=%H%x00%(trailers:key=${SCOPE_TRAILER},valueonly,separator=%x1f)%x1e`, `${baseSha}..${headSha}`);
  return raw.split("\x1e").some(record => {
    const [sha, value] = record.replace(/^\s+/, "").split("\0");
    return !!sha && !!value?.split("\x1f").some(v => v.trim()) && scopeAt(root, sha).basis === headBasis;
  });
}

function hasNoMergeBase(root: string, a: string, b: string): boolean {
  try { git(root, "merge-base", a, b); return false; }
  catch (err) { return (err as { status?: unknown }).status === 1; }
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
      let changed: string[];
      try { changed = git(root, "diff", "--no-renames", "--name-only", "-z", `${policySha}...${headSha}`).split("\0"); }
      catch (err) { if (hasNoMergeBase(root, policySha, headSha)) return { kind: "off" }; throw err; }
      if (!changed.some(p => /\.md$/i.test(p))) return { kind: "off" };
    }
    const baseSha = git(root, "merge-base", policySha, headSha).trim();
    const paths = git(root, "diff", "--no-renames", "--name-only", "-z", baseSha, headSha).split("\0").filter(Boolean);
    if (patterns.length && paths.includes(POLICY_REL_PATH)) {
      const next = patternsAt(root, headSha);
      if (patterns.some(p => !next.includes(p))) return { kind: "owner" };
    }
    const { linked } = scopeAt(root, policySha), next = scopeAt(root, headSha);
    if ((linked && paths.includes(linked)) || next.basis !== scopeAt(root, baseSha).basis) {
      if (next.status === "invalid") return { kind: "owner", reason: next.reason };
      if (!scopeApproved(root, baseSha, headSha, next.basis)) return { kind: "owner" };
    }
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
  readonly env?: NodeJS.ProcessEnv;
}

/**
 * The latest answer to `plan`, or null unless it can be used again at `headSha`. Its rounds must show that Oracle answered every open
 * blocker. It was given for this project on a commit that is still in the history, it has its snapshot, its scope and its plan rules, and no
 * later version of the same file was judged. A confirmed answer is checked through the round that waited for the owner.
 */
export function heldPlanAnswer(input: PlanIdentity, db: Ledger, plan: CaseRecord, headSha: string | null): RoundOutcome | null {
  const round = db.getRound(plan.caseId, plan.round), outcome = decodeRoundOutcome(round?.result), scope = readProjectScope(input.repoRoot);
  const text = readPlanSnapshot(input.stateDir, plan, plan.round, plan.planHash);
  if (!round?.endedAt || !outcome?.planHash || outcome.planHash !== plan.planHash || text === null) return null;
  const judged = db.listRounds(plan.caseId).flatMap((record) => {
    const answer = decodeRoundOutcome(record.result);
    return isJudgedPlan(answer) && !answer.confirmed ? [{ record, answer }] : [];
  });
  const last = judged.at(-1);
  if (!last || replayBlockers(judged.map((j) => j.answer)).unanswered.length > 0) return null;
  const { record, answer } = last;
  if (outcome.confirmed) {
    const asked = readPlanSnapshot(input.stateDir, plan, record.round, answer.planHash);
    if (!answer.confirmPending || outcome.confirmedFrom !== `${plan.caseId}/r${record.round}` || asked === null ||
      confirmationState(asked, text, { caseId: plan.caseId, round: record.round }) !== "confirmed") return null;
  } else if (record.round !== plan.round) return null;
  const inHistory = (sha: string | null) => sha === headSha || (!!sha && !!headSha && isCommitAncestor(input.repoRoot, sha, headSha));
  const path = plan.planPath && normalizeWorktreePath(plan.planPath), judgedAt = Date.parse(record.endedAt ?? "");
  const holds = inHistory(round.headSha) && inHistory(record.headSha) && Number.isFinite(judgedAt) &&
    caseProject(input.repoRoot, readProjectSource(input.repoRoot), [record]) === "here" && judgedUnderScope(input, round, scope) &&
    judgedUnderRules(outcome, readPlanRules(input.repoRoot, scope, input.env)) &&
    !db.listCases({ role: "oracle", kind: "plan", repo: input.repo, worktreePath: plan.worktreePath }).some((other) =>
      other.caseId !== plan.caseId && other.planPath && normalizeWorktreePath(other.planPath) === path &&
      db.listRounds(other.caseId).some((r) => isJudgedPlan(decodeRoundOutcome(r.result)) && Date.parse(r.endedAt ?? "") > judgedAt));
  return holds ? outcome : null;
}

/** True while the approval of `plan` can be used at `headSha`. While the owner confirms plans, only a confirmed one can. */
export function planStillHolds(input: PlanIdentity, db: Ledger, plan: CaseRecord, headSha: string | null): boolean {
  if (plan.status !== "approve") return false;
  const outcome = heldPlanAnswer(input, db, plan, headSha);
  return outcome?.effectiveResult === "APPROVE" && (outcome.confirmed || !planConfirmationOn(input.repoRoot, input.env));
}

const PLAN_ID = /^plan-[0-9a-f]{8}$/;

/** The approved plan `id` of this repository and worktree line, with the commit it was approved at, while it still holds. */
function approvedPlan(input: PlanIdentity, db: Ledger, headSha: string, id: string) {
  if (!PLAN_ID.test(id)) return null;
  const c = db.getCase(id);
  if (!c || c.kind !== "plan" || c.role !== "oracle" || c.repo !== input.repo ||
    !c.planPath || !c.planHash || c.worktreePath !== normalizeWorktreePath(input.repoRoot) ||
    (c.branch !== input.branch && !isRenamedWorktreeLineage(input.repoRoot, c, headSha))) return null;
  const round = db.getRound(id, c.round);
  if (!round?.headSha || !/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/.test(round.headSha) || c.lastReviewedSha !== round.headSha || !planStillHolds(input, db, c, headSha)) return null;
  return { plan: c, planHash: c.planHash, planHead: round.headSha };
}

function lookup(input: PlanIdentity, db: Ledger, gate: Guard, id: string) {
  const found = approvedPlan(input, db, gate.headSha, id);
  if (!found) return null;
  const receipt: PlanReceipt = { caseId: id, planHash: found.planHash, planHead: found.planHead, policySha: gate.policySha, baseSha: gate.baseSha, headSha: gate.headSha };
  return { plan: found.plan, receipt };
}

/**
 * The plan named by the newest commit in `baseSha..headSha` that names one. Commits that passed review in this worktree do not count.
 * Undefined when no commit names a plan. Null when the named plan does not hold: another plan would be the wrong one.
 * A hint for the reviewer, never evidence for a required plan. So the line may stand in any paragraph:
 * Git reads trailers only in the last one, and authors often add a separate Co-Authored-By paragraph.
 */
export function findNamedPlan(input: PlanIdentity, db: Ledger, baseSha: string, headSha: string): CaseRecord | null | undefined {
  try {
    const passed = db.listCases({ role: "reviewer", kind: "review", repo: input.repo, worktreePath: normalizeWorktreePath(input.repoRoot), status: "pass" })
      .find((c) => c.lastReviewedSha && c.lastReviewedSha !== headSha && isCommitAncestor(input.repoRoot, c.lastReviewedSha, headSha));
    const messages = git(input.repoRoot, "log", "--no-show-signature", "--format=%B", `${baseSha}..${headSha}`, ...(passed ? [`^${passed.lastReviewedSha}`] : []), "--");
    const id = /^OwlGate-Plan:[ \t]*(plan-[0-9a-f]{8})\s*$/m.exec(messages)?.[1];
    return id ? approvedPlan(input, db, headSha, id)?.plan ?? null : undefined;
  } catch { return undefined; }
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
    const raw = decodeRoundOutcome(round?.result)?.planEvidence;
    if (round?.headSha !== gate.headSha || typeof raw?.["caseId"] !== "string") return false;
    const proof = lookup(input, db, gate, raw["caseId"]);
    return !!proof && review.planHash === proof.receipt.planHash && samePlanReceipt(raw, proof.receipt);
  } catch { return false; }
}
