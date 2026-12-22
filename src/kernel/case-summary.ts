import type { FindingRecord, RoundRecord } from "../ports/store.js";
import { decodeRoundOutcome, nonEmptyString } from "./round-outcome.js";

export const extractReviewerSummary = (lastRound: RoundRecord | null): string | null => decodeRoundOutcome(lastRound?.result)?.summary ?? null;

export function extractOracleSummary(lastRound: RoundRecord | null, findings: readonly FindingRecord[]): string | null {
  const outcome = decodeRoundOutcome(lastRound?.result);
  if (outcome?.effectiveResult === "ESCALATE_HUMAN" && outcome.escalatedReason) return outcome.escalatedReason;
  if (outcome?.summary) return outcome.summary;
  for (const f of findings) {
    if (f.status === "open" || f.status === "upheld") {
      const claim = nonEmptyString(f.claim);
      if (claim) return claim;
    }
  }
  return nonEmptyString(outcome?.findings?.[0]?.["claim"]) ?? nonEmptyString(outcome?.rulings[0]?.reason) ?? outcome?.rationale ?? null;
}
