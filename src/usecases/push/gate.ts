import { existsSync } from "node:fs";
import { PicomatchGlobMatcher } from "../../adapters/fs/l2-rules.js";
import { collectRangeChangedFiles, getMergeBase, isCommitAncestor, resolveDefaultBranch, resolveHeadSha, resolveRepoRoot, tryRunGit } from "../../adapters/git/index.js";
import { resolveV1StateDir } from "../../adapters/sqlite/paths.js";
import { defaultV1DbPath, SqliteV1Store } from "../../adapters/sqlite/store.js";
import { isObjectId } from "../../kernel/git-output.js";
import { decide, resolveReviewConfig, type PolicyEvent } from "../../kernel/policy.js";
import { assessRisk, detectPolicyRelaxation, type RiskAssessment } from "../../kernel/risk.js";
import { decodeRoundOutcome } from "../../kernel/round-outcome.js";
import type { CaseRecord } from "../../ports/store.js";
import { resolveReviewBaseDetails, type ResolvedReviewBase } from "../evidence/base.js";
import { findCleanSyncPassedCase, type CleanSyncMatch } from "../evidence/clean-sync.js";
import { hasPlanReceipt, type PlanIdentity } from "../evidence/plan-approval.js";
import { inspectPlanGate, ownerRequired, PLAN_RECOVERY, PLAN_UNAVAILABLE, type PlanGate } from "../evidence/plan-gate.js";
import { loadPolicyForRef, resolvePolicyDiffForRange } from "../evidence/policy-at-ref.js";
import { judgedUnderScope, readProjectScope } from "../evidence/project-scope.js";
import { describeRepo } from "../repo.js";
import { readGatePolicy, readGateRules, type BrokenPolicy, type GatePolicy } from "./gate-policy.js";
import { joinBodies, notify, type GateNoticeItem, type Notice } from "./notices.js";

/** Whether a commit that is about to be pushed has a valid review. It starts nothing and stops nothing: the caller only reminds. */
export interface ReviewGateInput {
  readonly repoRoot: string; readonly event: PolicyEvent; readonly v1DbPath?: string;
  /** The pushed commit, when it is not the checkout itself. */
  readonly targetHeadSha?: string; readonly targetBaseSha?: string; readonly targetBranch?: string;
  /** Every destination advertised to pre-push, including deleted branches. */
  readonly advertisedRefs?: ReadonlyMap<string, string>;
  readonly targetRemote?: string; readonly isNewRemoteRef?: boolean; readonly env?: NodeJS.ProcessEnv;
}
export interface ReviewGateResult extends Verdict { readonly elapsedMs: number }
interface Verdict {
  readonly decision: "allow" | "deny";
  readonly reason: "head_reviewed" | "clean_sync_carry_forward" | "policy_skip" | "policy_config_error" | "error_pass_through" | "unreviewed_head" | "plan_required" | "plan_owner";
  /** The commit has a PASS of its own from a reviewer, which `--sync-only` can publish. */
  readonly isReviewerPass?: boolean;
  readonly headSha?: string; readonly carriedForwardFrom?: string; readonly carriedForwardFromSha?: string;
  readonly denyMessage?: string; readonly notifyTitle?: string; readonly notifyBody?: string;
  readonly notifyItems?: readonly GateNoticeItem[];
}
interface Push { readonly input: ReviewGateInput; readonly repoRoot: string; readonly headSha: string; readonly identity: PlanIdentity; readonly worktreePath: string; readonly plan: PlanGate; readonly history: History }

/** The ledger, opened on first use and never created. */
class History {
  #store: SqliteV1Store | null = null;
  constructor(readonly path: string) {}
  open(): SqliteV1Store | null { return this.#store ?? (existsSync(this.path) ? (this.#store = new SqliteV1Store(this.path)) : null); }
  close(): void { this.#store?.close(); }
}

const SKIP = 'or skip with `owlgate review --skip --reason "<reason>"`.', short = (sha: string): string => sha.slice(0, 7);
// The empty tree has one id per object format: SHA-1 (40 characters) and SHA-256 (64).
const EMPTY_TREES = { 40: "4b825dc642cb6eb9a060e54bf8d69288fbee4904", 64: "6ef19b41225c5369f1c104d45d8d85efa9b057b53b14b4b9b939dd74decc5321" } as const;

/** An unexpected error lets the push through without a word, except when the change needs a plan. */
export function evaluateLocalReviewGate(input: ReviewGateInput): ReviewGateResult {
  const startedAt = performance.now(), history = new History(input.v1DbPath ?? defaultV1DbPath());
  const judge = (): Verdict => { try { return judgePush(input, history); } catch { return { decision: "allow", reason: "error_pass_through" }; } finally { history.close(); } };
  return { ...judge(), elapsedMs: Math.round((performance.now() - startedAt) * 100) / 100 };
}

function judgePush(input: ReviewGateInput, history: History): Verdict {
  const repoRoot = resolveRepoRoot(input.repoRoot), headSha = input.targetHeadSha ?? resolveHeadSha(repoRoot), { repo, branch, worktreePath } = describeRepo(repoRoot, input.targetBranch);
  const plan = inspectPlanGate(repoRoot, headSha), push: Push = { input, repoRoot, headSha, worktreePath, plan, history, identity: { repoRoot, repo, branch, stateDir: resolveV1StateDir(input), ...envOf(input) } };
  if (plan.kind === "unknown") return { decision: "deny", reason: "policy_config_error", headSha, denyMessage: PLAN_UNAVAILABLE };
  if (plan.kind === "owner") return { decision: "deny", reason: "plan_owner", headSha, denyMessage: ownerRequired(plan) };
  if (plan.kind !== "required") return judgeCommit(push);
  try { return judgeCommit(push); } catch { return { decision: "deny", reason: "policy_config_error", denyMessage: PLAN_UNAVAILABLE }; }
}

function judgeCommit(push: Push): Verdict {
  const { input, repoRoot, headSha, plan } = push, rules = readGatePolicy(repoRoot, input.targetHeadSha ?? null, input.env, plan.kind === "required");
  if (rules.kind !== "policy") return judgeBrokenPolicy(headSha, rules);
  const reviewed = findHeadReview(push);
  if (reviewed) return { decision: "allow", reason: "head_reviewed", headSha, isReviewerPass: isReviewerPass(push.history.open()!, reviewed), ...notify(rules.notices) };
  if (plan.kind === "required") {
    return { decision: "deny", reason: "plan_required", headSha, denyMessage: `Missing a plan-backed review for ${short(headSha)}. Run owlgate review to verify existing evidence. ${PLAN_RECOVERY}` };
  }
  try { return judgeUnreviewed(push, rules); }
  catch (err) {
    if ((err as { readonly code?: unknown } | null)?.code !== "ETIMEDOUT") throw err;
    const what = `owlgate: Timed out inspecting git diff for HEAD ${short(headSha)}`;
    return {
      decision: "deny", reason: "unreviewed_head", headSha, denyMessage: `${what}; its review status is unknown. Run \`owlgate review\`, ${SKIP}`,
      notifyTitle: "owlgate: Git diff inspection timed out", notifyBody: joinBodies([{ body: `${what}. Run \`owlgate review\` to verify the change.` }, ...rules.notices]),
    };
  }
}

const unreviewed = (headSha: string): string => `owlgate: HEAD ${short(headSha)} has not passed Reviewer yet. Run \`owlgate review\`, ${SKIP}`;

function judgeBrokenPolicy(headSha: string, { kind, error, notice }: BrokenPolicy): Verdict {
  if (kind === "denied") return { decision: "deny", reason: "policy_config_error", headSha, denyMessage: error, notifyTitle: notice.title, notifyBody: notice.body };
  return kind === "allowed" ? { decision: "allow", reason: "policy_config_error", headSha, ...notify([notice]) } : { decision: "deny", reason: "unreviewed_head", headSha, denyMessage: unreviewed(headSha), ...notify([notice]) };
}

/** The newest review is about this very commit, and it passed or the owner skipped it. */
function findHeadReview(push: Push): CaseRecord | null {
  const { history, identity, worktreePath, headSha, plan } = push;
  const store = history.open(), reviews = { role: "reviewer", kind: "review" } as const;
  const latest = store && (store.findLatestCase({ ...reviews, repo: identity.repo, branch: identity.branch }) ?? store.findLatestCase({ ...reviews, worktreePath }));
  if (!store || latest?.lastReviewedSha !== headSha) return null;
  const scope = readProjectScope(identity.repoRoot);
  const isGood = latest.status === "skipped" ? isSkippedByOwner(store, latest) : latest.status === "pass"
    && judgedUnderScope(identity, store.getRound(latest.caseId, latest.round), scope) && coversPush(push, latest.baseSha, scope.sha);
  return isGood && (plan.kind !== "required" || hasPlanReceipt(identity, store, plan, latest)) ? latest : null;
}

/** A PASS at the tip can still omit commits between the remote tip and the reviewed base. */
function coversPush({ input, repoRoot, headSha }: Push, base: string | null, originDefault: string | null): boolean {
  const { targetBaseSha, targetRemote, advertisedRefs, isNewRemoteRef } = input;
  const covered = (tip: string) => !!base && (base === tip || isCommitAncestor(repoRoot, base, tip));
  if (targetBaseSha && covered(targetBaseSha)) return true;
  if (advertisedRefs && coveredByOtherTip(advertisedRefs, targetBaseSha, covered)) return true;
  const hasUpdate = !!targetBaseSha || isNewRemoteRef;
  if (!hasUpdate && originDefault) return covered(originDefault);
  if (hasUpdate && !advertisedRefs?.size) return false;
  const remotes = tryRunGit(repoRoot, ["remote"]);
  if (remotes === "") return !targetBaseSha && !targetRemote;
  if (remotes === null) return false;
  if (!base) return tryRunGit(repoRoot, ["rev-list", "--parents", "-1", headSha]) === headSha;
  return coveredByTrackingRef(repoRoot, input, remotes.split("\n"), base);
}

function coveredByTrackingRef(repoRoot: string, { targetRemote, advertisedRefs }: ReviewGateInput, names: string[], base: string): boolean {
  const remote = targetRemote || (names.length === 1 ? names[0] : null);
  if (!remote || !names.includes(remote)) return false;
  // Only independent refs can supplement the advertised old tip. HEAD may alias the stale destination.
  const prefix = `refs/remotes/${remote}/`;
  const refs = tryRunGit(repoRoot, ["for-each-ref", "--contains", base, "--format=%(refname)%09%(symref)", prefix]);
  return !!refs?.split("\n").some(row => {
    const [name, symbolic] = row.split("\t");
    return name?.startsWith(prefix) && !symbolic && name !== prefix + "HEAD" && !advertisedRefs?.has("refs/heads/" + name.slice(prefix.length));
  });
}

function coveredByOtherTip(refs: ReadonlyMap<string, string>, current: string | undefined, covered: (tip: string) => boolean): boolean {
  for (const [ref, tip] of refs) {
    if (ref.startsWith("refs/heads/") && tip !== current && isObjectId(tip) && !/^0+$/.test(tip) && covered(tip)) return true;
  }
  return false;
}

function isReviewerPass(store: SqliteV1Store, c: CaseRecord): boolean {
  const outcome = decodeRoundOutcome(store.getRound(c.caseId, c.round)?.result);
  return outcome?.verdict === "PASS" && !outcome.skipped && !outcome.carriedForwardFrom;
}
const isStillInScope = (store: SqliteV1Store, identity: PlanIdentity, c: CaseRecord): boolean => judgedUnderScope(identity, store.getRound(c.caseId, c.round), readProjectScope(identity.repoRoot));
function isSkippedByOwner(store: SqliteV1Store, c: CaseRecord): boolean {
  const outcome = decodeRoundOutcome(store.getRound(c.caseId, c.round)?.result);
  return outcome?.skipped === true && !outcome.policySkip;
}

/** No review covers the commit itself. A skip rule may, or an earlier PASS of the same change. */
function judgeUnreviewed(push: Push, { policy, notices, isRelaxed: wasRelaxed }: GatePolicy): Verdict {
  const { input, repoRoot, headSha, history } = push, env = envOf(input), range = findPushedRange(push), denied: Verdict = { decision: "deny", reason: "unreviewed_head", headSha, denyMessage: unreviewed(headSha), ...notify(notices) };
  if (!range.from) return denied;
  const changedFiles = collectRangeChangedFiles(repoRoot, range.from, headSha), glob = new PicomatchGlobMatcher(), { rules, isBroken } = readGateRules(repoRoot, input.targetHeadSha ?? null);
  const risk = assessRisk({ changedPaths: changedFiles.map((f) => f.path) }, rules, glob), generated = readGeneratedPaths(repoRoot, range.baseSha, env), isWeak = wasRelaxed || isBroken;
  const { action } = decide(policy, {
    event: input.event, changedFiles, authorAgent: null, authorFamily: null, available: [], reviewState: null, extraGeneratedPaths: generated, ...(isWeak ? { risk: "L2" } : { risk: risk.tier, riskAssessment: risk }),
  }, glob);
  const store = history.open();
  if (action !== "skip" && !store) return denied;
  const policyDiff = isWeak ? undefined : resolvePolicyDiffForRange(repoRoot, range.baseSha, headSha, undefined, env), isRelaxed = isWeak || (policyDiff !== undefined && detectPolicyRelaxation(policyDiff, glob).length > 0);
  if (action === "skip" && !isRelaxed) return { decision: "allow", reason: "policy_skip", headSha, ...notify(notices) };

  const { baseSha, usedRollingParentFallback } = range.branchBase ?? resolveReviewBaseDetails(repoRoot, headSha, undefined, push.identity.branch);
  if (!store || !baseSha) return denied;
  // The push may be compared with the remote branch, but a PASS is compared with the base of the branch.
  const isSameBase = baseSha === range.baseSha, assessBranch = (): RiskAssessment => {
    const diff = resolvePolicyDiffForRange(repoRoot, baseSha, headSha, undefined, env);
    return assessRisk({ changedPaths: collectRangeChangedFiles(repoRoot, baseSha, headSha).map((f) => f.path), ...(diff ? { policyDiff: diff } : {}) }, rules, glob);
  };
  const isHighRisk = isRelaxed || risk.tier === "L2" || (!isSameBase && assessBranch().tier === "L2"), { repo, branch } = push.identity;
  const match = findCleanSyncPassedCase({
    repoRoot, store, repo, branch, worktreePath: push.worktreePath, baseSha, headSha, riskTier: isHighRisk ? "L2" : risk.tier, usedRollingParentFallback, hasExplicitBase: false,
    policy, event: input.event, extraGeneratedPaths: isSameBase ? generated : readGeneratedPaths(repoRoot, baseSha, env), glob,
  });
  return match && isStillInScope(store, push.identity, match.passedCase) ? carryForward(headSha, match, notices) : denied;
}

function carryForward(headSha: string, { passedCase: { caseId, lastReviewedSha } }: CleanSyncMatch, notices: readonly Notice[]): Verdict {
  const sha7 = short(lastReviewedSha!), title = `owlgate: Carried forward review pass from ${sha7}`;
  const body = `owlgate: Branch source patch matches passed review ${caseId} (${sha7}), allowed through. If remote requires checks, run \`owlgate review\` after pushing to sync owlgate/review instantly.`;
  return { decision: "allow", reason: "clean_sync_carry_forward", headSha, carriedForwardFrom: caseId, carriedForwardFromSha: lastReviewedSha!, ...notify([{ title, body, item: { kind: "clean_sync_carry_forward", caseId, sha7 } }, ...notices], title) };
}

/** What the push adds. `from` is a commit, or the empty tree for a branch that is new on the remote and shares nothing with it. */
interface PushedRange { readonly from: string | null; readonly baseSha: string | null; readonly branchBase?: ResolvedReviewBase }

function findPushedRange({ input, repoRoot, headSha, identity: { branch } }: Push): PushedRange {
  if (input.targetBaseSha) {
    const known = tryRunGit(repoRoot, ["rev-parse", "--verify", `${input.targetBaseSha}^{commit}`]);
    return { from: known, baseSha: known };
  }
  if (input.isNewRemoteRef) {
    const baseSha = findRemoteBase(repoRoot, input.targetRemote?.trim(), headSha, branch);
    return { from: baseSha ?? EMPTY_TREES[headSha.length === 64 ? 64 : 40], baseSha };
  }
  const branchBase = resolveReviewBaseDetails(repoRoot, headSha, undefined, branch);
  return { from: branchBase.baseSha, baseSha: branchBase.baseSha, branchBase };
}

function findRemoteBase(repoRoot: string, remote: string | undefined, headSha: string, branch: string): string | null {
  if (!remote || !tryRunGit(repoRoot, ["config", "--get", `remote.${remote}.url`])) return null;
  for (const name of ["HEAD", resolveDefaultBranch(repoRoot, branch)]) {
    try { const base = getMergeBase(repoRoot, `refs/remotes/${remote}/${name}`, headSha); if (base) return base; } catch {}
  }
  return null;
}

/** The base commit says which files are generated, so a change cannot hide its own. */
function readGeneratedPaths(repoRoot: string, baseSha: string | null, env: { readonly env?: NodeJS.ProcessEnv }): readonly string[] {
  const trusted = baseSha ? loadPolicyForRef(repoRoot, baseSha, env) : null;
  return trusted?.ok ? resolveReviewConfig(trusted.policy).generated_paths : [];
}
const envOf = ({ env }: ReviewGateInput): { readonly env?: NodeJS.ProcessEnv } => (env ? { env } : {});
