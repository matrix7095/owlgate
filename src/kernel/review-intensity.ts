export type ReviewIntensity =
  | "reuse"
  | "skip_preflight_only"
  | "diff_review"
  | "full_review";

export interface ReviewIntensityInput {
  readonly currentPatchId: string;
  readonly previousApprovedPatchId: string | null;
  readonly docsOrCommentsOnly: boolean;
  readonly hitsL2Rule: boolean;
  readonly changedLines: number;
  readonly hasNewNonTestFiles: boolean;
  readonly diffReviewMaxLines: number;
}

export function selectReviewIntensity(input: ReviewIntensityInput): ReviewIntensity {
  if (
    input.previousApprovedPatchId !== null &&
    input.currentPatchId === input.previousApprovedPatchId
  ) {
    return "reuse";
  }
  if (input.docsOrCommentsOnly && !input.hitsL2Rule) {
    return "skip_preflight_only";
  }
  if (
    !input.hitsL2Rule &&
    !input.hasNewNonTestFiles &&
    input.changedLines <= input.diffReviewMaxLines
  ) {
    return "diff_review";
  }
  return "full_review";
}
