import { loadBundledL2Rules } from "../../adapters/fs/policy.js";
import { hasGitOperationInProgress, hasLocalChanges, isCommitAncestor, runGit, tryRunGit } from "../../adapters/git/index.js";
import { defaultV1DbPath, SqliteV1Store } from "../../adapters/sqlite/store.js";
import type { OracleCompensation } from "../../contracts/index.js";
import { isObjectId, isObjectIdPrefix } from "../../kernel/git-output.js";
import { isPlainObject } from "../../kernel/utils.js";
import type { CaseRecord, DelegationDecisionRecord } from "../../ports/store.js";
import { resolveRepoContext } from "../repo.js";

/** The owner accepts a decision that Oracle took for them, or takes it back. */
export interface DecisionReviewRequest { readonly caseId: string; readonly accept: boolean; readonly rollback: boolean; readonly confirmManual?: boolean; readonly v1DbPath?: string }
type Failure = { readonly ok: false; readonly exitCode: number; readonly code: string; readonly message: string; readonly nextCommand?: string };
export interface DecisionReviewData {
  readonly caseId: string; readonly reviewStatus: string; readonly decision?: DelegationDecisionRecord | null;
  readonly alreadyAccepted?: true; readonly alreadyRolledBack?: true;
  /** True only when this call executed the Git rollback. The code and parameters let the panel translate a refusal. */
  readonly executed?: boolean; readonly manualRequired?: true; readonly reason?: string; readonly reasonCode?: string; readonly reasonParams?: Readonly<Record<string, string | number>>;
  readonly compensation?: OracleCompensation; readonly revertedCommits?: readonly string[]; readonly nextCommand?: string;
}
export type DecisionReview = { readonly ok: true; readonly exitCode: 0 | 3; readonly data: DecisionReviewData } | Failure;

interface Manual {
  readonly kind: "manual"; readonly reason: string; readonly code: string;
  readonly params?: Readonly<Record<string, string | number>>; readonly instructions?: string; readonly retry?: true;
}
interface Rollback { readonly record: CaseRecord; readonly undo: OracleCompensation; readonly baseSha: string }
interface Reverted {
  readonly kind: "reverted"; readonly commits: readonly string[];
  /** A retry has already stored the receipt. */
  readonly newReceipt?: { readonly intent: string; readonly value: string };
}
interface RevertTarget extends Pick<CaseRecord, "caseId" | "repo" | "branch" | "worktreePath" | "createdAt"> {
  readonly baseSha: string; readonly commits: readonly string[];
}

const failure = (code: string, message: string, exitCode: number, nextCommand?: string): Failure => ({ ok: false, code, message, exitCode, ...(nextCommand ? { nextCommand } : {}) });
const manual = (code: string, reason: string, params?: Manual["params"]): Manual => ({ kind: "manual", code, reason, ...(params ? { params } : {}) });
const done = (data: DecisionReviewData, exitCode: 0 | 3 = 0): DecisionReview => ({ ok: true, exitCode, data });
const short = (sha: string): string => sha.slice(0, 7), messageOf = (err: unknown): string => (err instanceof Error ? err.message : String(err));

export function reviewDecision(request: DecisionReviewRequest): DecisionReview {
  const caseId = request.caseId.trim();
  if (!caseId || request.accept === request.rollback) return failure("INVALID_ARGS", "Usage: owlgate decide-review <case_id> --accept | --rollback", 2, "owlgate report");
  const store = new SqliteV1Store(request.v1DbPath ?? defaultV1DbPath());
  try {
    const decision = store.getDelegationDecision(caseId), record = store.getCase(caseId);
    if (!decision || !record) return failure("DECISION_NOT_FOUND", `Delegated decision "${caseId}" not found.`, 2, "owlgate report");
    if (decision.reviewStatus === "rolled_back") return done({ caseId, reviewStatus: decision.reviewStatus, executed: false, alreadyRolledBack: true, decision });
    return request.accept ? accept(store, decision) : rollBack(store, decision, record, Boolean(request.confirmManual));
  } finally { store.close(); }
}

const mark = (store: SqliteV1Store, caseId: string, reviewStatus: "accepted" | "rolled_back") => ({ caseId, reviewStatus, decision: store.updateDelegationDecisionReview(caseId, reviewStatus, new Date().toISOString()) });

function accept(store: SqliteV1Store, decision: DelegationDecisionRecord): DecisionReview {
  const { caseId } = decision;
  return done(decision.reviewStatus === "accepted" ? { caseId, reviewStatus: "accepted", alreadyAccepted: true, decision } : mark(store, caseId, "accepted"));
}

function rollBack(store: SqliteV1Store, decision: DelegationDecisionRecord, record: CaseRecord, isDoneByHand: boolean): DecisionReview {
  const { caseId, reviewStatus } = decision;
  const undo = parseCompensation(decision.compensationJson);
  if (!undo) return failure("NO_COMPENSATION", `Decision "${caseId}" has no structured compensation record.`, 2);
  const baseSha = record.baseSha?.trim() || undo.base_sha?.trim(), mayRevert = !isDoneByHand && undo.kind === "git_revert";
  const outcome = mayRevert && isObjectIdPrefix(baseSha) ? revertCommits(store, { record, undo, baseSha }) : checkManualSteps(record, undo);
  if (!("kind" in outcome)) return outcome;
  if (outcome.kind === "reverted") return recordRevert(store, caseId, undo, outcome);
  const { reason, code: reasonCode, params } = outcome;
  // A different checkout or missing attribution can stop a retry before we can verify the receipt.
  const instructions = outcome.instructions ?? (mayRevert && store.getRollbackAttempt(caseId) !== null ? verifyRollback : undefined);
  const compensation: OracleCompensation = instructions ? { kind: "manual_steps", summary: instructions } : undo;
  const why = { executed: false, manualRequired: true, reason, reasonCode, ...(params ? { reasonParams: params } : {}), compensation } as const;
  if (isDoneByHand) return done({ ...mark(store, caseId, "rolled_back"), ...why });
  const retry = `owlgate decide-review ${caseId} --rollback`;
  return done({ caseId, reviewStatus, ...why, nextCommand: outcome.retry ? retry : `${retry} --confirm-manual` }, 3);
}

function recordRevert(store: SqliteV1Store, caseId: string, compensation: OracleCompensation, { commits, newReceipt }: Reverted): DecisionReview {
  try {
    // Save the Git result independently so that a failed settlement leaves it available on retry.
    if (newReceipt) store.finishRollbackAttempt(caseId, newReceipt.intent, newReceipt.value);
    return done({
      ...mark(store, caseId, "rolled_back"), revertedCommits: commits, compensation,
      ...(newReceipt ? { executed: true } : { executed: false, alreadyRolledBack: true }),
    });
  } catch (err) {
    return failure("COMMAND_ERROR", `Git completed the rollback for ${caseId}. Could not record it in the ledger: ${messageOf(err)}`, 1,
      `owlgate decide-review ${caseId} --rollback`);
  }
}

/** A record that is not JSON is taken as the steps themselves. */
function parseCompensation(raw: string | null): OracleCompensation | null {
  if (!raw?.trim()) return null;
  let value: unknown;
  try { value = JSON.parse(raw); } catch { return { kind: "manual_steps", summary: raw.trim() }; }
  if (!isPlainObject(value) || typeof value["summary"] !== "string") return null;
  const { kind, summary, base_sha: baseSha, command } = value;
  if (kind !== "git_revert" && kind !== "command" && kind !== "manual_steps") return null;
  return { kind, summary, ...(typeof baseSha === "string" ? { base_sha: baseSha } : {}), ...(typeof command === "string" ? { command } : {}) };
}

/** OwlGate never runs a command that a model wrote. It only refuses to recommend a forbidden one. */
function checkManualSteps({ worktreePath }: CaseRecord, { command }: OracleCompensation): Manual | Failure {
  let patterns: ReturnType<typeof loadBundledL2Rules>["command_patterns"];
  try { patterns = loadBundledL2Rules(worktreePath).command_patterns; } catch (err) { return failure("L2_RULES_INVALID", messageOf(err), 2); }
  const hit = command ? patterns.find((r) => new RegExp(r.regex, "i").test(command)) : undefined;
  return hit ? failure("L2_COMMAND_BLOCKED", `Compensation command blocked by ${hit.id}: ${hit.reason}`, 3) : manual("no_direct_shell", "Model-generated commands or manual steps are never executed directly in a shell");
}

/** Reverts the commits that name this decision, and no others. Returns their ids. */
function revertCommits(store: SqliteV1Store, { record, undo, baseSha }: Rollback): Reverted | Manual | Failure {
  const { worktreePath: cwd, caseId } = record, git = (...args: string[]) => runGit(cwd, args), elsewhere = findOtherPlace(record, undo);
  if (elsewhere) return elsewhere;
  if (hasLocalChanges(cwd)) return failure("DIRTY_WORKTREE", `Cannot run git_revert while worktree ${cwd} has uncommitted changes.`, 2, "git status");
  const headSha = git("rev-parse", "HEAD"), base7 = short(baseSha);
  const missingHistory = (code: string, reason: string) => store.getRollbackAttempt(caseId) === null ? failure(code, reason, 2) : unverified(reason);
  if (headSha.startsWith(baseSha)) return missingHistory("NOTHING_TO_REVERT", `HEAD (${short(headSha)}) matches pre-decision base_sha (${base7}); no delegated commits to revert.`);
  if (!isCommitAncestor(cwd, baseSha, "HEAD")) return missingHistory("BASE_NOT_ANCESTOR", `Pre-decision base_sha ${base7} is not an ancestor of current HEAD (${short(headSha)}).`);
  const rows = git("log", "--format=%H%x00%(trailers:key=OwlGate-Decision,valueonly,separator=%x1f)%x1e", `${baseSha}..HEAD`).split("\x1e").map((row) => row.trim()).filter(Boolean), count = rows.length;
  if (count === 0) return missingHistory("NOTHING_TO_REVERT", `No commits found in ${base7}..HEAD.`);
  const named = rows.flatMap((row) => { const [sha, trailers = ""] = row.split("\0"); return isObjectIdPrefix(sha) && trailers.split("\x1f").some((v) => v.trim().toLowerCase() === caseId.toLowerCase()) ? [sha] : []; });
  if (named.length === 0) {
    return manual("missing_attribution_trailer", `None of the ${count} commit(s) in ${base7}..HEAD contain the attribution trailer (OwlGate-Decision: ${caseId}); refusing to blindly revert the range`, { count, baseSha7: base7, caseId });
  }
  const busy = hasGitOperationInProgress(cwd);
  if (busy === null) return {
    ...manual("git_state_unverified", "Could not check for a Git operation in progress"),
    instructions: "Check the worktree's Git state before retrying automatic rollback", retry: true,
  };
  if (busy) return {
    ...manual("git_operation_in_progress", "A Git operation is already in progress"),
    instructions: "Finish the existing Git operation before retrying automatic rollback", retry: true,
  };
  const { repo, branch, worktreePath, createdAt } = record;
  return applyOrRecover(store, { caseId, repo, branch, worktreePath, createdAt, baseSha, commits: named }, headSha);
}

const verifyRollback = "Inspect the decision's commits in the original worktree. Preserve later independent changes. Confirm only after verifying or completing the rollback.";
const unverified = (reason = "Could not verify the outcome of an earlier Git rollback"): Manual => ({
  ...manual("rollback_unverified", reason),
  instructions: verifyRollback,
});

/** A successful revert adds one commit per target, starting at the recorded HEAD. */
function revertTip(cwd: string, before: string, count: number, tip = "HEAD"): string | null {
  const [after, parent] = tryRunGit(cwd, ["rev-parse", tip, `${tip}~${count}`])?.split(/\r?\n/) ?? [];
  return isObjectId(after) && parent === before ? after : null;
}

/** Only a receipt saved after Git returned success can settle a retry. Commit messages and file contents are not evidence. */
function matchesRevert(raw: string, target: RevertTarget, head: string): boolean {
  let value: unknown;
  try { value = JSON.parse(raw); } catch { return false; }
  if (!isPlainObject(value)) return false;
  const { before, after, commits } = value;
  if (typeof before !== "string" || !isObjectId(before) || typeof after !== "string" || !isObjectId(after)) return false;
  if (!Array.isArray(commits) || commits.length !== target.commits.length || !commits.every((id, i) => id === target.commits[i])) return false;
  for (const key of ["caseId", "repo", "branch", "worktreePath", "createdAt", "baseSha"] as const) {
    if (value[key] !== target[key]) return false;
  }
  const cwd = target.worktreePath;
  return revertTip(cwd, before, commits.length, after) === after && isCommitAncestor(cwd, after, head);
}

function applyOrRecover(store: SqliteV1Store, target: RevertTarget, before: string): Reverted | Manual {
  const { caseId, worktreePath: cwd, commits } = target;
  const existing = store.getRollbackAttempt(caseId);
  if (existing !== null) return matchesRevert(existing, target, before)
    ? { kind: "reverted", commits } : unverified();

  const intent = JSON.stringify({ ...target, before });
  if (!store.beginRollbackAttempt(caseId, intent)) return unverified();
  try { runGit(cwd, ["revert", "--no-edit", ...commits]); }
  catch (err) {
    if (tryRunGit(cwd, ["revert", "--abort"]) === null || tryRunGit(cwd, ["rev-parse", "HEAD"]) !== before
      || hasGitOperationInProgress(cwd) !== false || hasLocalChanges(cwd)) return unverified();
    store.finishRollbackAttempt(caseId, intent, null);
    const ids = commits.map(short).join(", "), detail = messageOf(err);
    return manual("revert_conflict", `Automatic revert of attributed commit(s) (${ids}) hit a conflict and was aborted: ${detail}`, { commits: ids, detail });
  }
  const after = revertTip(cwd, before, commits.length);
  if (!after) return unverified();
  return { kind: "reverted", commits, newReceipt: { intent, value: JSON.stringify({ ...target, before, after }) } };
}

/** The checkout must still be the one in which the decision was taken. */
function findOtherPlace({ worktreePath, repo, branch, baseSha }: CaseRecord, { base_sha: noted }: OracleCompensation): Manual | Failure | null {
  const trusted = baseSha?.trim(), recorded = noted?.trim();
  if (trusted && recorded && !trusted.startsWith(recorded) && !recorded.startsWith(trusted)) {
    return manual("base_sha_mismatch", `Recorded base_sha (${short(recorded)}) does not match pre-decision baseline (${short(trusted)})`, { recorded: short(recorded), baseline: short(trusted) });
  }
  if (repo) {
    let current: string;
    try { current = resolveRepoContext(worktreePath).repo; } catch { return manual("worktree_unverified", `Unable to verify repository ownership for worktree ${worktreePath}`, { worktree: worktreePath }); }
    if (current !== repo) return manual("repo_mismatch", `Current repository (${current}) does not match decision repository (${repo})`, { current, expected: repo });
  }
  let current: string;
  try { current = runGit(worktreePath, ["rev-parse", "--abbrev-ref", "HEAD"]) || "detached"; } catch (err) { return failure("ROLLBACK_FAILED", `git rev-parse failed: ${messageOf(err)}`, 10); }
  if (!branch || branch === "(detached)" || current === branch) return null;
  return manual("branch_mismatch", `Current branch (${current}) does not match decision branch (${branch})`, { current, expected: branch });
}
