import { reviewDecision, type DecisionReviewRequest } from "../../src/usecases/delegation/review-decision.js";
import { describeDecisionReview } from "../../src/apps/cli/commands/decide-review-cmd.js";

export type ExecuteDecideReviewInput = DecisionReviewRequest;
export function executeDecideReview(input: DecisionReviewRequest) {
  const result = reviewDecision(input);
  return result.ok ? { ...result, plainText: describeDecisionReview(result.data) } : result;
}
