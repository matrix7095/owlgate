import { createHash } from "node:crypto";
import { formatReviewStatusDescription } from "../../adapters/forge/status-port.js";
import { loadRubricCatalog } from "../../adapters/fs/rubrics.js";
import { isWorktreeTampered, resolveCurrentBranch } from "../../adapters/git/index.js";
import { validateReviewerConclusionSemantics } from "../../kernel/review-check.js";
import { decodeRoundOutcome, encodeRoundResult } from "../../kernel/round-outcome.js";
import type { CaseRecord } from "../../ports/store.js";
import { envOption, type Desk } from "../desk.js";
import { findCleanSyncPassedCase, type CleanSyncMatch } from "../evidence/clean-sync.js";
import { hasPlanReceipt } from "../evidence/plan-approval.js";
import { scopeBasis } from "../evidence/project-scope.js";
import { loadReviewerPromptTemplate } from "../prompts.js";
import { writeCommitStatusSafe, type ForgeStatusWriteSummary } from "../publish.js";
import type { ReviewBasis, ReviewDesk, ReviewRequest } from "./basis.js";
import { recordInstantRound } from "./instant.js";
import { plainReviewMiss, refuseReview, reviewChanged, syncMiss, type ReviewRefusal } from "./refusal.js";
import { withRiskPrefix } from "./risk.js";

/** An earlier PASS that still counts: the same commit, or the same change after the branch took in its base. */
export interface ReviewScope { readonly kind: string; readonly priorSha: string | null; readonly fileCount: number; readonly reason: string }
export interface AlreadyPassed { readonly kind: "already_passed"; /** The PASS came from Oracle. */ readonly isArbitrated: boolean; readonly basis: ReviewBasis; readonly passed: CaseRecord; readonly scope: ReviewScope; readonly forgeStatus: ForgeStatusWriteSummary }
export interface CarriedForward {
  readonly kind: "carried_forward"; readonly caseId: string; readonly round: number; readonly headSha: string; readonly fromSha: string; readonly match: CleanSyncMatch;
  readonly scope: ReviewScope; readonly forgeStatus: ForgeStatusWriteSummary;
}

const ALREADY_PASSED = "The same commit and base already passed. No new review is needed.";
export const shortSha = (sha: string): string => sha.slice(0, 7);

/** Everything besides the commits that a verdict rests on. A stored PASS is published again only if this has not changed. */
export const syncFingerprint = ({ ctx }: Desk, basis: Pick<ReviewBasis, "policy" | "trustedPolicy" | "l2Rules" | "proof">, template: string, rubrics: unknown): string =>
  createHash("sha256").update(JSON.stringify([ctx.cliVersion ?? null, basis.policy, basis.trustedPolicy, basis.l2Rules, template, rubrics, basis.proof?.receipt])).digest("hex");
export const loadTrustedRubrics = (desk: Desk, baseSha: string) => loadRubricCatalog({ repoRoot: desk.repoRoot, repoMode: "git_ref", gitRef: baseSha, ...envOption(desk) });

/** Null when the change needs a reviewer. */
export async function reuseEarlierPass(desk: ReviewDesk, request: ReviewRequest, basis: ReviewBasis): Promise<AlreadyPassed | CarriedForward | ReviewRefusal | null> {
  const { latest, isCurrent, gate, headSha, baseSha } = basis, mayReuse = !request.isForced && isCurrent && (!basis.hasExplicitBase || request.isSyncOnly);
  const isSameChange = latest?.status === "pass" && latest.lastReviewedSha === headSha && latest.baseSha === baseSha;
  if (latest && mayReuse && isSameChange && (gate.kind !== "required" || hasPlanReceipt(desk, desk.ledger.open(), gate, latest))) return publishAgain(desk, request, basis, latest);
  if (request.isSyncOnly) return syncMiss(whyNotPassed(basis));
  if (basis.proof || !mayReuse || latest?.status !== "pass") return null;
  const store = desk.ledger.open();
  const match = findCleanSyncPassedCase({
    repoRoot: desk.repoRoot, store, repo: desk.repo, branch: desk.branch, worktreePath: desk.worktreePath, baseSha, headSha, riskTier: basis.risk.tier, usedRollingParentFallback: basis.isRollingParent,
    hasExplicitBase: basis.hasExplicitBase, policy: basis.policy, event: "manual", extraGeneratedPaths: basis.generated, glob: basis.glob,
  });
  if (!match?.passedCase.lastReviewedSha) return null;
  if (match.passedCase.caseId !== latest.caseId || !store.isCaseUnchanged(latest)) return reviewChanged(latest.caseId);
  return carryForward(desk, basis, match, match.passedCase.lastReviewedSha);
}

function whyNotPassed({ latest, headSha, baseSha, isCurrent }: ReviewBasis): string {
  if (!latest) return "no_review";
  if (latest.status !== "pass") return "latest_not_pass";
  if (latest.lastReviewedSha !== headSha) return "head_changed";
  if (latest.baseSha !== baseSha) return "base_changed";
  return isCurrent ? "plan_receipt_invalid" : "project_scope_changed";
}

async function publishAgain(desk: ReviewDesk, { isSyncOnly }: ReviewRequest, basis: ReviewBasis, passed: CaseRecord): Promise<AlreadyPassed | ReviewRefusal> {
  const { headSha } = basis, { caseId } = passed, forge = await desk.forge();
  const status = readPassStatus(desk, basis, passed, isSyncOnly);
  if ("kind" in status) return status;
  desk.progress(ALREADY_PASSED);
  const { summary, sameFamily, isArbitrated } = status;
  const description = formatReviewStatusDescription(withRiskPrefix(basis.risk, summary), caseId, sameFamily ? false : null);
  const forgeStatus = await writeCommitStatusSafe(forge, headSha, "success", description);
  if (isSyncOnly && !forgeStatus.written) return refuseReview("SYNC_PUBLISH_FAILED", "Local PASS verified. Commit status not published.", 10, { caseId, headSha, forgeStatus });
  return { kind: "already_passed", isArbitrated, basis, passed, forgeStatus, scope: { kind: "already_passed", priorSha: headSha, fileCount: 0, reason: ALREADY_PASSED } };
}

/** Whether the PASS is still the newest result of this branch, and the worktree is still at its commit. */
function isStillInScope({ repoRoot, repo, branch, worktreePath, ledger }: Desk, { headSha, observed }: ReviewBasis, c: CaseRecord): boolean {
  const newest = ledger.open().findLatestCase({ repo, branch, kind: "review" });
  const isNewest = newest?.caseId === c.caseId && newest.round === c.round && newest.status === "pass" && newest.updatedAt === c.updatedAt && observed?.caseId === c.caseId;
  return Boolean(branch) && branch !== "HEAD" && c.worktreePath === worktreePath && isNewest && !isWorktreeTampered(repoRoot, headSha) && resolveCurrentBranch(repoRoot) === branch;
}

function legacySameFamily(reason: string): boolean {
  // Rule paths are JSON strings and can contain the separator. Only the reviewer choice counts, never a later warning.
  const choice = reason.replace(/"(?:[^"\\]|\\.)*"/g, '""')
    .replace(/^(?:Matched default rule #\d+|Matched rule #\d+ \([^;]*\)|No explicit rule matched; defaulting to review); /, "");
  return choice.startsWith("No cross-family model available; fell back to same-family ");
}

/** Only a verified reviewer PASS has a public summary. A plain review can also reuse an arbitrated or carried PASS. */
function readPassStatus(desk: Desk, basis: ReviewBasis, c: CaseRecord, isSyncOnly: boolean) {
  if (isSyncOnly && !isStillInScope(desk, basis, c)) return syncMiss("scope_changed");
  const { headSha, baseSha } = basis;
  const round = desk.ledger.open().getRound(c.caseId, c.round), outcome = decodeRoundOutcome(round?.result);
  const isJudged = round?.endedAt && round.agent && round.headSha === headSha && outcome?.baseSha === baseSha && !outcome.skipped && !outcome.carriedForwardFrom && outcome.verdict === "PASS";
  const checked = isJudged && validateReviewerConclusionSemantics(outcome.reviewerConclusion, headSha);
  if (!checked || !checked.ok) {
    const isArbitrated = outcome?.verdict === "BLOCK";
    if (isSyncOnly) return (isArbitrated || outcome?.carriedForwardFrom ? plainReviewMiss : syncMiss)("unverified_round");
    return { summary: "Review passed (status synced)", sameFamily: false, isArbitrated };
  }
  if (isSyncOnly) {
    const isSame = basis.trustedPolicy && outcome.syncFingerprint === syncFingerprint(desk, basis, loadReviewerPromptTemplate(desk.repoRoot, basis.scope), loadTrustedRubrics(desk, baseSha).docs);
    if (!isSame) return plainReviewMiss("policy_or_evidence_changed");
  }
  const sameFamily = outcome.statusSameFamily ?? legacySameFamily(round.reason);
  return { summary: checked.conclusion.summary, sameFamily, isArbitrated: false };
}

const CARRY_TEXTS: Readonly<Record<string, (files: number) => readonly [summary: string, reason: string]>> = {
  clean_sync_empty_diff_landed: () => ["branch diff against base is empty (already landed).", "Branch diff empty after sync"],
  clean_sync_incremental_policy_skip: (n) => [`incremental delta (${n} file(s)) matches policy skip rule.`, "Incremental delta matched policy skip rule"],
  clean_sync_pure_additive_conflict: (n) => [`pure-additive test/doc conflict verified across ${n} non-generated file(s).`, "Pure-additive test/doc conflict verified"],
};
const SAME_PATCH = (n: number) => [`${n} non-generated file(s) identical.`, "Source patch unchanged after sync"] as const;

async function carryForward(desk: ReviewDesk, basis: ReviewBasis, match: CleanSyncMatch, fromSha: string): Promise<CarriedForward | ReviewRefusal> {
  const { passedCase: from, sourceFileCount, reason: carryReason } = match, { caseId } = from, { headSha, decision } = basis, source = `${caseId} (${shortSha(fromSha)})`;
  const [what, why] = (CARRY_TEXTS[carryReason] ?? SAME_PATCH)(sourceFileCount), summary = `Carried forward PASS from ${source}; ${what}`;
  desk.progress(summary);
  const carried = recordInstantRound(desk, {
    from, status: "pass", headSha, reason: `${why}; carried forward pass from ${source}`, baseSha: basis.baseSha, at: basis.startedAt, ruleIndex: "ruleIndex" in decision ? decision.ruleIndex ?? null : null,
    result: encodeRoundResult({
      verdict: "PASS", head_sha: headSha, summary, findings: [], resolved_prior_ids: [], carried_forward_from: caseId, carried_forward_from_sha: fromSha, carry_reason: carryReason, project_scope: scopeBasis(basis.scope),
    }),
  });
  if (!carried) return reviewChanged(caseId);
  const forgeStatus = await writeCommitStatusSafe(await desk.forge(), headSha, "success", formatReviewStatusDescription(`carried forward from ${shortSha(fromSha)}`, caseId));
  return { kind: "carried_forward", caseId, round: carried.round, headSha, fromSha, match, forgeStatus, scope: { kind: "carried_forward", priorSha: fromSha, fileCount: 0, reason: summary } };
}
