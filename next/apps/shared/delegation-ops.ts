import { reviewDecision, type DecisionReviewRequest } from "../../usecases/delegation/review-decision.js";
import { describeDecisionReview } from "../cli/commands/decide-review-cmd.js";

/** The old call of `reviewDecision`. It goes away with its last importer in src/. */
export type ExecuteDecideReviewInput = DecisionReviewRequest;
export function executeDecideReview(input: DecisionReviewRequest) {
  const result = reviewDecision(input);
  return result.ok ? { ...result, plainText: describeDecisionReview(result.data) } : result;
}
