import { PicomatchGlobMatcher } from "../../adapters/fs/l2-rules.js";
import { loadBundledL2Rules } from "../../adapters/fs/policy.js";
import { collectRangeChangedFiles } from "../../adapters/git/diff.js";
import { hasLocalChanges, hasLocalCommit, isCommitAncestor, resolveHeadSha } from "../../adapters/git/index.js";
import type { OwlGatePolicy } from "../../contracts/index.js";
import { decide, resolveReviewConfig, type PolicyInput } from "../../kernel/policy.js";
import { assessFileRisk, type L2RuleSet, type RiskAssessment } from "../../kernel/risk.js";
import type { ForgePort } from "../../ports/forge.js";
import type { CaseRecord } from "../../ports/store.js";
import { envOption, type Desk } from "../desk.js";
import { resolveReviewBaseDetails, type ResolvedReviewBase } from "../evidence/base.js";
import { findEffectiveLatestReviewCase, latestReviewAt } from "../evidence/lineage.js";
import { hasPlanReceipt, verifyPlanCommits } from "../evidence/plan-approval.js";
import { inspectPlanGate, ownerRequired, PLAN_RECOVERY, PLAN_UNAVAILABLE, type PlanGate } from "../evidence/plan-gate.js";
import { loadPolicyForRef, resolvePolicyDiffForRange } from "../evidence/policy-at-ref.js";
import { judgedUnderScope, readProjectScope } from "../evidence/project-scope.js";
import { refuseReview, syncMiss, type ReviewRefusal } from "./refusal.js";

/** What a review is about: the commits, the rules in force, their risk and the earlier review. It is read once, before anything is changed. */
export interface ReviewRequest {
  /** Only publish a PASS that exists already. */
  readonly isSyncOnly: boolean; readonly isForced: boolean;
  readonly base: string | undefined; readonly pr: string | undefined; readonly baseSource: "explicit" | "pr" | "default";
  readonly timeoutMinutes: number | undefined;
}
export interface ReviewDesk extends Desk { readonly forge: () => Promise<ForgePort> }
export type ReviewBasis = Exclude<Awaited<ReturnType<typeof readReviewBasis>>, ReviewRefusal>;

/** The commit under review and what the plan rules ask of it. */
export function readGate({ repoRoot }: Desk): { readonly kind: "gate"; readonly headSha: string; readonly gate: PlanGate } | ReviewRefusal {
  const headSha = resolveHeadSha(repoRoot), gate = inspectPlanGate(repoRoot, headSha);
  if (gate.kind === "unknown") return refuseReview("PLAN_POLICY_UNAVAILABLE", PLAN_UNAVAILABLE);
  return gate.kind === "owner" ? refuseReview("SCOPE_OWNER_REQUIRED", ownerRequired(gate), 3) : { kind: "gate", headSha, gate };
}

export async function readReviewBasis(desk: ReviewDesk, request: ReviewRequest) {
  const { repoRoot, ledger } = desk, start = readGate(desk);
  if (start.kind === "refused") return start;
  const { headSha, gate } = start;
  if (request.isSyncOnly && !ledger.exists()) return syncMiss("no_history");
  if (ledger.isPaused()) return refuseReview("PAUSED", "OwlGate dispatches are paused.");
  if (hasLocalChanges(repoRoot)) return refuseReview("DIRTY_WORKTREE", "Working tree is not clean.");
  const range = await resolveRange(desk, request, headSha, gate);
  if ("kind" in range) return range;
  const loaded = loadPolicyForRef(repoRoot, headSha, envOption(desk));
  if (!loaded.ok) return refuseReview("POLICY_CONFIG_ERROR", loaded.error, 2, { path: loaded.path, issues: loaded.issues });
  const { policy } = loaded, config = resolveReviewConfig(policy), earlier = readEarlierReview(desk, request, headSha);
  const continued = gate.kind === "required" ? null : findContinuedCase(desk, range, earlier, headSha), baseSha = continued?.baseSha ?? range.baseSha;
  const change = readChange(desk, baseSha, headSha);
  if ("kind" in change) return change;

  const facts = { ...change, policy, gate, glob: new PicomatchGlobMatcher() };
  const decision = decide(policy, policyInput(facts, { authorAgent: null, authorFamily: null, available: [], reviewState: null }), facts.glob);
  const needsProof = gate.kind === "required" && decision.action !== "human", proof = needsProof ? verifyPlanCommits(desk, ledger.open(), gate) : null;
  if (needsProof && (!proof || decision.action === "skip")) return refuseReview("PLAN_REQUIRED", PLAN_RECOVERY, 2, { headSha, policySha: gate.policySha });
  const rework = continued?.rework ?? (proof && gate.kind === "required" && continuesPlan(desk, gate, proof.receipt.planHash, earlier, headSha) ? earlier.latest : null);
  return {
    kind: "basis", ...facts, ...earlier, headSha, baseSha, decision, proof, config, rework, isRollingParent: range.usedRollingParentFallback, hasExplicitBase: range.isExplicit,
    timeoutMinutes: request.timeoutMinutes ?? config.timeout_minutes, startedAt: new Date().toISOString(),
  } as const;
}

type Range = ResolvedReviewBase & { readonly baseSha: string; readonly isExplicit: boolean };

async function resolveRange(desk: ReviewDesk, request: ReviewRequest, headSha: string, gate: PlanGate): Promise<Range | ReviewRefusal> {
  const named = request.base || !request.pr ? { base: request.base } : await findPullRequestBase(desk, request.pr, request.isSyncOnly, headSha);
  if ("kind" in named) return named;
  const isExplicit = Boolean(named.base), isCovered = gate.kind === "required", derived = resolveReviewBaseDetails(desk.repoRoot, headSha, named.base, desk.branch);
  const { baseSha, usedRollingParentFallback } = isCovered && !isExplicit ? { baseSha: gate.baseSha, usedRollingParentFallback: false } : derived;
  if (!baseSha) return refuseReview("BASE_UNRESOLVABLE", "Cannot determine the base commit for the diff.");
  if (isCovered && baseSha !== gate.baseSha) return refuseReview("PLAN_BASE_MISMATCH", "Review the full default-branch range without --base or --pr.", 2, { expectedBase: gate.baseSha });
  return { baseSha, usedRollingParentFallback, isExplicit };
}

/** The base of a pull request. Publishing without a review needs proof that the request is open and about this commit. */
async function findPullRequestBase(desk: ReviewDesk, ref: string, isSyncOnly: boolean, headSha: string): Promise<{ readonly base: string } | ReviewRefusal> {
  if (isSyncOnly && !/^[1-9]\d*$/.test(ref)) return syncMiss("invalid_pr_number");
  const pr = await (await desk.forge()).getPullRequest(ref).catch(() => null);
  if (!isSyncOnly) return typeof pr?.baseBranch === "string" && pr.baseBranch.trim()
    ? { base: pr.baseBranch }
    : refuseReview("BASE_UNRESOLVABLE", "Cannot determine the base branch for --pr. Check the pull request and forge access.");
  const isVerified = pr?.number === ref && pr.state === "open" && pr.headSha === headSha && pr.baseBranch && pr.baseSha && /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/.test(pr.baseSha);
  return isVerified ? { base: pr.baseSha } : syncMiss("unverified_pr");
}

/** The last review of this branch, and whether the scope that it judged under is still in force. */
function readEarlierReview(desk: Desk, { isSyncOnly }: ReviewRequest, headSha: string) {
  const { repoRoot, repo, branch, worktreePath, ledger } = desk, scope = readProjectScope(repoRoot);
  if (!ledger.exists()) return { scope, observed: null, latest: null, isCurrent: false };
  const store = desk.canDispatch && !isSyncOnly ? ledger.openForWork() : ledger.open();
  const observed = store.findLatestCase({ repo, branch, worktreePath, kind: "review" });
  const candidate = findEffectiveLatestReviewCase(store, repoRoot, { repo, branch, worktreePath, headSha });
  const latest = isSyncOnly || !candidate ? candidate : availableReview(desk, candidate, observed);
  return { scope, observed, latest, isCurrent: latest !== null && judgedUnderScope(desk, store.getRound(latest.caseId, latest.round), scope) };
}
type EarlierReview = ReturnType<typeof readEarlierReview>;

const canCarryBlock = ({ status }: CaseRecord) => status === "block" || status === "tampered" || status === "human";

/** An interrupted re-review or a round limit can leave the blocked commit on a held case. */
export function isUnavailableBlock(repoRoot: string, c: CaseRecord): boolean {
  if (!c.lastReviewedSha) return c.status === "block";
  return canCarryBlock(c) && !hasLocalCommit(repoRoot, c.lastReviewedSha);
}

/** A review in an independent clone must not reset this worktree's outstanding BLOCK or interrupted re-review. */
function availableReview({ repoRoot, repo, branch, worktreePath, ledger }: Desk, candidate: CaseRecord, observed: CaseRecord | null) {
  if (candidate.status !== "pass" && candidate.status !== "running" && !canCarryBlock(candidate)) return candidate;
  const here = candidate.worktreePath === worktreePath ? null : observed;
  const local = here?.status === "error" && !here.lastReviewedSha ? latestReviewAt(ledger.open(), repo, { branch, worktreePath }) : here;
  const fallback = local && canCarryBlock(local) ? local : null;
  if (candidate.status === "block") {
    if (!isUnavailableBlock(repoRoot, candidate)) return candidate;
  } else {
    if (!fallback) return candidate;
    // An interrupted first round records its head on the round. A running first round has no verdict to supersede a local BLOCK.
    const sha = candidate.lastReviewedSha ?? ledger.open().getRound(candidate.caseId, candidate.round)?.headSha;
    if (sha ? hasLocalCommit(repoRoot, sha) : candidate.status !== "running") return candidate;
  }
  return fallback && !isUnavailableBlock(repoRoot, fallback) ? fallback : null;
}

/** The blocked case that this review continues. When the branch took in its base meanwhile, the comparison goes on from the new base. */
function findContinuedCase({ repoRoot }: Desk, range: Range, { latest, isCurrent }: EarlierReview, headSha: string): { readonly rework: CaseRecord; readonly baseSha: string } | null {
  if (!isCurrent || latest?.status !== "block" || !latest.baseSha) return null;
  if (latest.baseSha === range.baseSha) return { rework: latest, baseSha: range.baseSha };
  const isSameLine = !range.isExplicit && latest.lastReviewedSha && isCommitAncestor(repoRoot, latest.baseSha, range.baseSha) && isCommitAncestor(repoRoot, latest.lastReviewedSha, headSha);
  return isSameLine ? { rework: latest, baseSha: range.usedRollingParentFallback ? latest.baseSha : range.baseSha } : null;
}

/** A change that needs a plan continues a blocked case only if both rest on the same plan. */
function continuesPlan(desk: Desk, gate: Extract<PlanGate, { kind: "required" }>, planHash: string, { latest, isCurrent }: EarlierReview, headSha: string): boolean {
  return isCurrent && latest?.status === "block" && latest.lastReviewedSha !== null && latest.planHash === planHash && isCommitAncestor(desk.repoRoot, latest.lastReviewedSha, headSha)
    && hasPlanReceipt(desk, desk.ledger.open(), { ...gate, headSha: latest.lastReviewedSha }, latest);
}

/** The changed files and their risk. The policy of the base commit says which files are generated, so a change cannot hide its own. */
function readChange(desk: Desk, baseSha: string, headSha: string) {
  const { repoRoot } = desk, env = envOption(desk), changedFiles = collectRangeChangedFiles(repoRoot, baseSha, headSha), changedPaths = changedFiles.map((f) => f.path);
  const policyDiff = resolvePolicyDiffForRange(repoRoot, baseSha, headSha, undefined, env), trusted = loadPolicyForRef(repoRoot, baseSha, env), trustedPolicy: OwlGatePolicy | null = trusted.ok ? trusted.policy : null;
  let l2Rules: L2RuleSet;
  try { l2Rules = loadBundledL2Rules(repoRoot); }
  catch (err) { return refuseReview("L2_RULES_INVALID", err instanceof Error ? err.message : String(err)); }
  const risk = assessFileRisk(changedFiles, l2Rules, new PicomatchGlobMatcher(), policyDiff);
  return { changedFiles, changedPaths, trustedPolicy, generated: trustedPolicy ? resolveReviewConfig(trustedPolicy).generated_paths : [], l2Rules, risk };
}

interface PolicyFacts { readonly changedFiles: PolicyInput["changedFiles"]; readonly gate: PlanGate; readonly risk: RiskAssessment; readonly generated: readonly string[] }
export const policyInput = ({ changedFiles, gate, risk, generated }: PolicyFacts, who: Pick<PolicyInput, "authorAgent" | "authorFamily" | "available" | "reviewState" | "busyAgents" | "unavailableAgents">): PolicyInput => ({
  event: "manual", changedFiles, planRequired: gate.kind === "required", risk: risk.tier, riskAssessment: risk, extraGeneratedPaths: generated, ...who,
});
