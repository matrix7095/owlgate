import { validateReviewerConclusion, type ReviewerConclusion } from "../contracts/index.js";
import { validateBlockerVerdictConsistency } from "./findings.js";

export interface ReviewerConclusionValidation { readonly ok: true; readonly conclusion: ReviewerConclusion; }
export interface ReviewerConclusionInvalid { readonly ok: false; readonly errors: readonly string[]; }
export type ReviewerConclusionCheckResult = ReviewerConclusionValidation | ReviewerConclusionInvalid;

export function validateReviewerConclusionSemantics(raw: unknown, expectedHeadSha: string): ReviewerConclusionCheckResult {
  const checked = validateReviewerConclusion(raw);
  if (!checked.ok) return { ok: false, errors: checked.issues.map((i) => `${i.path}: ${i.message}`) };
  const conclusion = checked.value, errors: string[] = [];
  if (conclusion.head_sha.toLowerCase() !== expectedHeadSha.toLowerCase()) errors.push(`head_sha mismatch: expected "${expectedHeadSha}", got "${conclusion.head_sha}"`);
  validateBlockerVerdictConsistency(errors, conclusion.verdict, "verdict", "BLOCK", "PASS", conclusion.findings, {
    checkDuplicateIds: true,
    conclusionLabel: "reviewer conclusion",
    criteriaSuffix: " (pass condition, all affected sibling entry points, and required regression tests)",
  });
  return errors.length > 0 ? { ok: false, errors } : { ok: true, conclusion };
}
