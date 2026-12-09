import type { FindingRecord, RoundRecord } from "../ports/store.js";

export function parseRoundResultJson(raw: string | null | undefined): Record<string, unknown> | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw);
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch { return null; }
}

const nonEmptyString = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);

export const extractReviewerSummary = (lastRound: RoundRecord | null): string | null => {
  const parsed = parseRoundResultJson(lastRound?.result);
  return parsed ? nonEmptyString(parsed["summary"]) : null;
};

export function extractOracleSummary(lastRound: RoundRecord | null, findings: readonly FindingRecord[]): string | null {
  const parsed = parseRoundResultJson(lastRound?.result);
  if (parsed && Array.isArray(parsed["points"])) {
    const first = nonEmptyString(parsed["points"][0]);
    if (first) return first;
  }
  for (const f of findings) {
    if (f.status === "open" || f.status === "upheld") {
      const claim = nonEmptyString(f.claim);
      if (claim) return claim;
    }
  }
  for (const [arrKey, field] of [["findings", "claim"], ["rulings", "reason"]] as const) {
    const first = parsed && Array.isArray(parsed[arrKey]) ? parsed[arrKey][0] : null;
    if (first && typeof first === "object" && !Array.isArray(first)) {
      const val = nonEmptyString((first as Record<string, unknown>)[field]);
      if (val) return val;
    }
  }
  return null;
}
