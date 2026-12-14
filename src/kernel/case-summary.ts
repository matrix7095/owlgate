import type { FindingRecord, RoundRecord } from "../ports/store.js";
import { isPlainObject } from "./utils.js";

export function parseRoundResultJson(raw: string | null | undefined): Record<string, unknown> | null {
  if (!raw) return null;
  try {
    const v: unknown = JSON.parse(raw);
    return isPlainObject(v) ? v : null;
  } catch { return null; }
}

export const nonEmptyString = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);

export const extractReviewerSummary = (lastRound: RoundRecord | null): string | null => {
  const parsed = parseRoundResultJson(lastRound?.result);
  return parsed ? nonEmptyString(parsed["summary"]) : null;
};

export function extractOracleSummary(lastRound: RoundRecord | null, findings: readonly FindingRecord[]): string | null {
  const parsed = parseRoundResultJson(lastRound?.result);
  if (parsed?.["effective_result"] === "ESCALATE_HUMAN") {
    const escalatedReason = nonEmptyString(parsed["escalated_reason"]);
    if (escalatedReason) return escalatedReason;
  }
  const summary = parsed ? nonEmptyString(parsed["summary"]) : null;
  if (summary) return summary;
  for (const f of findings) {
    if (f.status === "open" || f.status === "upheld") {
      const claim = nonEmptyString(f.claim);
      if (claim) return claim;
    }
  }
  for (const [arrKey, field] of [["findings", "claim"], ["rulings", "reason"]] as const) {
    const rawArr = parsed ? parsed[arrKey] : null;
    const first: unknown = Array.isArray(rawArr) ? rawArr[0] : null;
    if (isPlainObject(first)) {
      const val = nonEmptyString(first[field]);
      if (val) return val;
    }
  }
  return parsed ? nonEmptyString(parsed["rationale"]) : null;
}
