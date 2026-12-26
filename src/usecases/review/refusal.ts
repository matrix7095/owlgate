import { refuse, type Refusal } from "../desk.js";

/** A review that did not run or whose result does not count. `details` goes to the caller as data. */
export interface ReviewRefusal extends Refusal { readonly details?: Readonly<Record<string, unknown>>; /** Only a plain review can publish this PASS again. */ readonly needsPlainReview?: boolean; readonly needsFreshReview?: boolean }
export const refuseReview = (code: string, message: string, exitCode = 2, details?: Readonly<Record<string, unknown>>): ReviewRefusal => ({ ...refuse(code, message, exitCode), ...(details ? { details } : {}) });

export const syncMiss = (reason: string): ReviewRefusal => refuseReview("SYNC_UNAVAILABLE", `Cannot publish an existing PASS (${reason}). No review started.`, 2, { reason });
/** The PASS counts, but `--sync-only` cannot publish it: it came from Oracle or from an earlier commit, or the rules or the OwlGate version have changed since. */
export const plainReviewMiss = (reason: string): ReviewRefusal => ({
  ...refuseReview("SYNC_UNAVAILABLE", `Cannot publish an existing PASS (${reason}). No review started. Run \`owlgate review\` without --base: it publishes this PASS for the default base, and starts a review for another one.`, 2, { reason }), needsPlainReview: true,
});
export const reviewChanged = (caseId: string, message = "Review state changed while its result was being saved. Inspect the latest case before retrying.", details: Readonly<Record<string, unknown>> = {}): ReviewRefusal =>
  refuseReview("REVIEW_CHANGED", message, 2, { caseId, ...details });
