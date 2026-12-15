import type { FindingRecord, RoundRecord } from "../ports/store.js";
import { collectUniqueMatchedPaths, type L2ReviewMode, type RiskRuleMatch, type RiskTier } from "./risk.js";
import { isPlainObject } from "./utils.js";

export interface StoredRiskDetails {
  readonly tier: RiskTier;
  readonly reviewBlocking: boolean;
  readonly ruleIds: readonly string[];
  readonly reasons: readonly string[];
  readonly matchedFiles: readonly string[];
  readonly matches: readonly RiskRuleMatch[];
}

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

const cleanStringArray = (raw: unknown): readonly string[] => {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [], seen = new Set<string>();
  for (const item of raw) {
    const s = nonEmptyString(item);
    if (s && !seen.has(s)) { seen.add(s); out.push(s); }
  }
  return out;
};

const parseRiskMatchEntry = (raw: unknown, defaultMode: L2ReviewMode): RiskRuleMatch | null => {
  if (!isPlainObject(raw)) return null;
  const id = nonEmptyString(raw["id"]);
  if (!id) return null;
  const reason = typeof raw["reason"] === "string" ? raw["reason"].trim() : "";
  const matchedPaths = cleanStringArray(raw["matchedPaths"] ?? raw["matched_paths"]);
  const modeRaw = raw["reviewMode"] ?? raw["review_mode"];
  const reviewMode: L2ReviewMode = modeRaw === "warn" || modeRaw === "block" ? modeRaw : defaultMode;
  return { id, reason, matchedPaths, reviewMode };
};

export function extractRoundRiskDetails(parsed: Record<string, unknown> | null): StoredRiskDetails | null {
  if (!parsed) return null;
  const rawTier = parsed["risk"];
  const hasTier = rawTier === "L0" || rawTier === "L1" || rawTier === "L2";
  const rawBlocking = parsed["review_blocking"] ?? parsed["reviewBlocking"];
  const defaultMode: L2ReviewMode = rawBlocking === false ? "warn" : "block";
  const rawMatches = Array.isArray(parsed["risk_matches"])
    ? parsed["risk_matches"]
    : Array.isArray(parsed["riskMatches"])
      ? parsed["riskMatches"]
      : Array.isArray(parsed["risk_warnings"])
        ? parsed["risk_warnings"]
        : Array.isArray(parsed["riskWarnings"])
          ? parsed["riskWarnings"]
          : [];
  const matches: RiskRuleMatch[] = [];
  const seenIds = new Set<string>();
  for (const item of rawMatches) {
    const m = parseRiskMatchEntry(item, defaultMode);
    if (m && !seenIds.has(`${m.id}\0${m.reviewMode}`)) {
      seenIds.add(`${m.id}\0${m.reviewMode}`);
      matches.push(m);
    }
  }
  const rawRuleIds = cleanStringArray(parsed["matched_rule_ids"] ?? parsed["matchedRuleIds"] ?? parsed["riskRuleIds"]);
  const rawReasons = cleanStringArray(parsed["risk_reasons"] ?? parsed["riskReasons"]);
  const rawFiles = cleanStringArray(parsed["matched_files"] ?? parsed["matchedFiles"]);
  if (matches.length === 0 && rawRuleIds.length === 0) return null;
  if (matches.length === 0 && rawRuleIds.length > 0) {
    const fallbackReason = rawReasons[0] ?? nonEmptyString(parsed["rationale"]) ?? nonEmptyString(parsed["summary"]) ?? "";
    for (let i = 0; i < rawRuleIds.length; i += 1) {
      matches.push({
        id: rawRuleIds[i]!,
        reason: rawReasons[i] ?? fallbackReason,
        matchedPaths: i === 0 ? rawFiles : [],
        reviewMode: defaultMode,
      });
    }
  }
  const ruleIds = rawRuleIds.length > 0 ? rawRuleIds : matches.map((m) => m.id);
  const matchedFiles = rawFiles.length > 0 ? rawFiles : collectUniqueMatchedPaths(matches);
  const reasons = rawReasons.length > 0
    ? rawReasons
    : matches.map((m) => `${m.id}${m.reason ? `: ${m.reason}` : ""}${m.matchedPaths.length ? ` (${m.matchedPaths.join(", ")})` : ""}`);
  const reviewBlocking = typeof rawBlocking === "boolean"
    ? rawBlocking
    : matches.some((m) => m.reviewMode === "block");
  const tier: RiskTier = hasTier ? rawTier : "L2";
  return { tier, reviewBlocking, ruleIds, reasons, matchedFiles, matches };
}
