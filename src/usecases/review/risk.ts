import { collectUniqueMatchedPaths, formatRiskRuleMatchInline, type RiskAssessment, type RiskRuleMatch } from "../../kernel/risk.js";

/** The risk rules that a change touched, in the forms that a round, a commit status and the caller need. */
export const summarizeMatches = (matches: readonly RiskRuleMatch[]) => ({ ids: matches.map((m) => m.id), files: collectUniqueMatchedPaths(matches), reasons: matches.map(formatRiskRuleMatchInline) });

export function storedRisk({ tier }: RiskAssessment, matches: readonly RiskRuleMatch[], isBlocking: boolean, reasons: readonly string[] = summarizeMatches(matches).reasons) {
  const { ids, files } = summarizeMatches(matches);
  return { risk: tier, review_blocking: isBlocking, matched_rule_ids: ids, risk_reasons: [...reasons], ...(isBlocking ? {} : { risk_warnings: matches }), risk_matches: matches, matched_files: files };
}
export const storedWarnings = (risk: RiskAssessment) => (risk.warningMatches.length > 0 ? storedRisk(risk, risk.warningMatches, false) : {});
export const withRiskPrefix = ({ warningMatches }: RiskAssessment, summary: string): string => (warningMatches.length > 0 ? `[Risk: ${warningMatches.map((m) => m.id).join(",")}] ${summary}` : summary);
