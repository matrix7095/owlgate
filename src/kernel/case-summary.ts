import type { FindingRecord, RoundRecord } from "../ports/store.js";

export function parseRoundResultJson(raw: string | null | undefined): Record<string, unknown> | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw);
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function nonEmptyString(v: unknown): string | null {
  return typeof v === "string" && v.trim().length > 0 ? v.trim() : null;
}

export function extractReviewerSummary(lastRound: RoundRecord | null): string | null {
  const parsed = parseRoundResultJson(lastRound?.result);
  return parsed ? nonEmptyString(parsed["summary"]) : null;
}

export function extractOracleSummary(
  lastRound: RoundRecord | null,
  findings: readonly FindingRecord[],
): string | null {
  const parsed = parseRoundResultJson(lastRound?.result);

  if (parsed && Array.isArray(parsed["points"])) {
    const firstPoint = nonEmptyString(parsed["points"][0]);
    if (firstPoint) return firstPoint;
  }

  for (const f of findings) {
    if (f.status === "open" || f.status === "upheld") {
      const claim = nonEmptyString(f.claim);
      if (claim) return claim;
    }
  }

  if (parsed && Array.isArray(parsed["findings"]) && parsed["findings"].length > 0) {
    const first = parsed["findings"][0];
    if (first && typeof first === "object" && !Array.isArray(first)) {
      const claim = nonEmptyString((first as Record<string, unknown>)["claim"]);
      if (claim) return claim;
    }
  }

  if (parsed && Array.isArray(parsed["rulings"]) && parsed["rulings"].length > 0) {
    const first = parsed["rulings"][0];
    if (first && typeof first === "object" && !Array.isArray(first)) {
      const reason = nonEmptyString((first as Record<string, unknown>)["reason"]);
      if (reason) return reason;
    }
  }

  return null;
}
