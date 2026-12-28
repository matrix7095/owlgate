import { collectRangeChangedFiles, collectRangeSurvivingPaths, runPinnedDiff } from "../../adapters/git/diff.js";
import { isCommitAncestor } from "../../adapters/git/index.js";
import { buildReviewerSpec, reviewDiffMode } from "../../kernel/review-spec.js";
import { countNonGeneratedAddedLines, evaluateRubricPrechecks } from "../../kernel/rubric-precheck.js";
import { resolveEffectiveRubrics } from "../../kernel/rubrics.js";
import type { CaseRecord } from "../../ports/store.js";
import type { Desk } from "../desk.js";
import { resolveApprovedPlanPath } from "../evidence/case-files.js";
import { computeIncrementalDeltaSinceReviewed } from "../evidence/own-changes.js";
import { hashPrompt, loadReviewerPromptTemplate } from "../prompts.js";
import type { ReviewBasis, ReviewRequest } from "./basis.js";
import { findWatchpoints, readEarlierFindings, readPriorKnowledge } from "./prior.js";
import type { ReviewClaim } from "./queue.js";
import { loadTrustedRubrics, shortSha, type ReviewScope } from "./reuse.js";

/** What the reviewer is asked to do: the part of the change to read, the rubrics that apply and what is known already. */
interface Reading {
  /** The commit that was reviewed before, when only what came after it is to be read. */
  readonly since: string | null; readonly isIncremental: boolean;
  readonly fullDiff: string | null; readonly newDiff: string | null; readonly newFiles: readonly string[];
}
export type Assignment = ReturnType<typeof prepareAssignment>;

export function prepareAssignment(desk: Desk, request: ReviewRequest, basis: ReviewBasis, claim: ReviewClaim, plan: CaseRecord | null) {
  const { round } = claim.record, reading = chooseReading(desk, request, basis), { since, isIncremental } = reading;
  const kind = reviewDiffMode({ round, lastReviewedSha: since, incrementalScope: isIncremental }), scope = describeReading(request, basis, reading, kind, claim.sequence?.blocks);
  const { docs, rubrics } = applyRubrics(desk, basis, reading, round), template = loadReviewerPromptTemplate(desk.repoRoot, basis.scope), prior = readPriorKnowledge(desk, basis, claim);
  const { latest } = basis, replaced = kind === "full" && latest && isSamePass(desk, basis, latest, claim.record.planHash) ? latest : null;
  const earlierFindings = readEarlierFindings(desk, basis, claim.sequence?.source ?? replaced ?? (latest?.status === "block" && !basis.isCurrent ? latest : null), Boolean(claim.sequence));
  const approvedPlanPath = plan && resolveApprovedPlanPath(desk.stateDir, plan), watchpoints = findWatchpoints(desk.ledger.open(), plan), { warningMatches } = basis.risk;
  const render = (conclusionPath: string, retryErrors?: readonly string[], caseId = claim.record.caseId) => buildReviewerSpec({
    template, caseId, round, baseSha: basis.baseSha, headSha: basis.headSha, lastReviewedSha: since, ...(isIncremental ? { incrementalScope: true } : {}), changedFiles: basis.changedPaths,
    ...(since ? { incrementalChangedFiles: reading.newFiles } : {}), conclusionPath, approvedPlanPath, ...(watchpoints.length ? { planAdvisoryWatchpoints: watchpoints } : {}),
    priorFindings: prior.blockers, earlierFindings, ...(basis.rework ? { reservedFindingIds: prior.ids } : {}), overruledFindings: prior.overruled, initialDiff: reading.fullDiff, incrementalDiff: reading.newDiff,
    extraGeneratedPaths: basis.generated, glob: basis.glob, ...(warningMatches.length > 0 ? { riskWarnings: warningMatches } : {}),
    ...(rubrics.renderedSection ? { rubricsSection: rubrics.renderedSection } : {}), ...(retryErrors ? { retryErrors } : {}),
  });
  return { ...reading, scope, template, rubrics, rubricDocs: docs, promptHash: hashPrompt(template, rubrics), prior, replaced, render } as const;
}

function chooseReading(desk: Desk, request: ReviewRequest, basis: ReviewBasis): Reading {
  const { repoRoot } = desk, { rework, latest, baseSha, headSha, generated, glob } = basis, since = rework?.lastReviewedSha ?? null;
  const changesSince = (base: string, sha: string) => computeIncrementalDeltaSinceReviewed(repoRoot, base, sha, baseSha, headSha, generated, glob);
  const none = { isIncremental: false, fullDiff: null, newDiff: null, newFiles: [] };
  if (rework && (!since || since === headSha)) return { ...none, since };
  if (rework && since) {
    const own = rework.baseSha && rework.baseSha !== baseSha ? changesSince(rework.baseSha, since) : null;
    return own?.ok ? { ...none, since, newDiff: own.diff, newFiles: own.nonGeneratedFiles }
      : { ...none, since, newDiff: runPinnedDiff(repoRoot, since, headSha), newFiles: collectRangeChangedFiles(repoRoot, since, headSha).map((f) => f.path) };
  }
  if (latest && mayReadOnlyNew(desk, request, basis, latest)) {
    const own = changesSince(latest.baseSha!, latest.lastReviewedSha!);
    if (own.ok && own.nonGeneratedFiles.length > 0 && own.diff.trim().length > 0) return { since: latest.lastReviewedSha, isIncremental: true, fullDiff: null, newDiff: own.diff, newFiles: own.nonGeneratedFiles };
  }
  let fullDiff: string | null = null;
  try { fullDiff = runPinnedDiff(repoRoot, baseSha, headSha); } catch {}
  return { ...none, since: null, fullDiff };
}

/** True when the last review passed an earlier state of this change, so that only the rest needs a reviewer. */
function mayReadOnlyNew({ repoRoot }: Desk, { isForced }: ReviewRequest, basis: ReviewBasis, { status, baseSha: oldBase, lastReviewedSha: reviewed }: CaseRecord): boolean {
  const { baseSha, headSha } = basis;
  if (basis.proof || !basis.isCurrent || isForced || basis.hasExplicitBase || basis.isRollingParent || basis.risk.reviewBlocking) return false;
  return status === "pass" && oldBase !== null && reviewed !== null && reviewed !== headSha && isCommitAncestor(repoRoot, oldBase, baseSha) && isCommitAncestor(repoRoot, reviewed, headSha);
}

function describeReading(request: ReviewRequest, basis: ReviewBasis, { since, newFiles }: Reading, kind: ReturnType<typeof reviewDiffMode>, blocks?: number): ReviewScope {
  if (kind === "full") {
    const reason = blocks ? `Full review · ${blocks} earlier BLOCK round(s). Recheck the whole change independently.` : request.isForced ? "Full review · requested with --force." : basis.hasExplicitBase ? "Full review · an explicit comparison base was supplied." : "Full review · no eligible prior review covers this range.";
    return { kind, priorSha: null, fileCount: basis.changedPaths.length, reason };
  }
  const previous = since && shortSha(since);
  return { kind, priorSha: since, fileCount: newFiles.length, reason: kind === "re_review" ? `Re-review · verify prior blockers and changes since ${previous}.` : `Incremental review · ${previous} passed. Only subsequent changes need review.` };
}

/** A PASS of exactly this change that a full review now replaces. */
const isSamePass = ({ branch, worktreePath }: Desk, { headSha, baseSha }: ReviewBasis, c: CaseRecord, planHash: string | null): boolean =>
  c.status === "pass" && c.lastReviewedSha === headSha && c.baseSha === baseSha && c.branch === branch && c.worktreePath === worktreePath && c.planHash === planHash;

/** The rubrics and the policy come from the base commit. */
function applyRubrics(desk: Desk, basis: ReviewBasis, { newDiff, fullDiff, newFiles }: Reading, round: number) {
  const { baseSha, generated, glob, changedFiles, changedPaths } = basis, { docs } = loadTrustedRubrics(desk, baseSha), unifiedDiff = newDiff ?? fullDiff;
  const prechecks = evaluateRubricPrechecks({
    docs, stage: "review", ...(unifiedDiff === null ? { addedLines: countNonGeneratedAddedLines(changedFiles, generated, glob) } : { unifiedDiff }),
    companionPaths: collectRangeSurvivingPaths(desk.repoRoot, baseSha, basis.headSha), extraGeneratedPaths: generated,
  }, glob);
  const rubrics = resolveEffectiveRubrics({
    policy: basis.trustedPolicy ?? basis.policy, catalog: docs, role: "reviewer", stage: "review", round, changedPaths: newFiles.length > 0 ? newFiles : changedPaths,
    precheckSkippedIds: prechecks.skippedIds, precheckSections: prechecks.sections,
  }, glob);
  return { docs, rubrics };
}
