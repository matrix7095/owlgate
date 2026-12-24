import type { CliOutput } from "../../../contracts/index.js";
import type { RiskRuleMatch } from "../../../kernel/risk.js";
import { formatFindingsForDisplay } from "../../../kernel/roles.js";
import { scopeProblem } from "../../../usecases/evidence/project-scope.js";
import type { ReviewBasis } from "../../../usecases/review/basis.js";
import type { OwnerRequired, Skipped } from "../../../usecases/review/instant.js";
import type { ReviewResult } from "../../../usecases/review/review.js";
import { shortSha, type AlreadyPassed, type CarriedForward } from "../../../usecases/review/reuse.js";
import { summarizeMatches } from "../../../usecases/review/risk.js";
import type { ReviewVerdict } from "../../../usecases/review/verdict.js";
import { okOutput } from "../args.js";
import { failReview, FIX_BLOCKERS, publishNote, showReviewRefusal, SKIP_ESCAPE_COMMAND, withSkipFooter } from "./review-output.js";

/** How `owlgate review` shows its result, as data and as text. */
export interface ReviewCommandResult { readonly exitCode: number; readonly output: CliOutput; readonly plainText?: string }
type Of<K extends ReviewVerdict["kind"]> = Extract<ReviewVerdict, { kind: K }>;

export function showReview(result: ReviewResult): ReviewCommandResult {
  switch (result.kind) {
    case "refused": return showReviewRefusal(result);
    case "skipped": return showSkipped(result);
    case "owner_required": return showOwnerRequired(result);
    case "already_passed": return showAlreadyPassed(result);
    case "carried_forward": return showCarried(result);
    case "judged": return result.verdict === "pass" ? showPass(result) : showBlock(result);
    case "exhausted": return showExhausted(result);
    case "arbitrated": return showArbitrated(result);
  }
}

const ok = (data: Record<string, unknown>, plainText: string, warnings?: readonly string[], exitCode = 0): ReviewCommandResult => ({ exitCode, output: okOutput("review", data, warnings).output, plainText });

function showSkipped({ by, caseId, headSha, reason, description, forgeStatus }: Skipped): ReviewCommandResult {
  const isOwner = by === "owner";
  return ok({ caseId, status: "skipped", headSha, ...(isOwner ? { description } : { reason }), forgeStatus }, `owlgate review: ${description}${isOwner ? ` (${caseId}, ${shortSha(headSha)})` : ""}\n`);
}

const matchLines = (heading: string, matches: readonly RiskRuleMatch[]): readonly string[] =>
  matches.length === 0 ? [] : [heading, ...matches.map((m) => `  - ${m.id}: ${m.reason}${m.matchedPaths.length > 0 ? ` [${m.matchedPaths.join(", ")}]` : ""}`)];

function showOwnerRequired({ caseId, ruleIndex, reason, tier, matches, riskReasons, forgeStatus }: OwnerRequired): ReviewCommandResult {
  const { ids, files } = summarizeMatches(matches);
  return failReview("ESCALATE_HUMAN", `Requires human review: ${reason}`, 3,
    { caseId, ruleIndex, risk: tier, reviewBlocking: true, matchedRuleIds: ids, riskRuleIds: ids, riskReasons, riskMatches: matches, matchedFiles: files, forgeStatus }, matchLines("Matched L2 rules (hard block):", matches));
}

/** High-risk rules that did not stop the review, for every form of the output. */
function describeWarnings({ risk, scope }: ReviewBasis) {
  const matches = risk.warningMatches, { ids, files, reasons } = summarizeMatches(matches), problem = scopeProblem(scope), lines = matchLines(`High-risk review warning (${risk.tier}: ${ids.join(", ")}):`, matches);
  return {
    data: matches.length > 0 ? { risk: risk.tier, reviewBlocking: false, riskRuleIds: ids, matchedRuleIds: ids, riskReasons: reasons, riskWarnings: matches, riskMatches: matches, matchedFiles: files } : {},
    lines, text: lines.map((line) => `\n${line}`).join(""),
    warnings: [...(problem ? [problem] : []), ...matches.map((m) => `High-risk review warning [${m.id}]: ${m.reason}${m.matchedPaths.length > 0 ? ` (${m.matchedPaths.join(", ")})` : ""}`)],
  };
}
const evidenceOf = ({ proof }: ReviewBasis) => (proof ? { planEvidence: proof.receipt } : {});

function showAlreadyPassed({ basis, passed: { caseId, round }, scope, forgeStatus }: AlreadyPassed): ReviewCommandResult {
  const { headSha } = basis, sha = shortSha(headSha), risk = describeWarnings(basis), summary = `Commit ${sha} already passed review (${caseId}).${forgeStatus.written ? " Synced forge status." : ` ${publishNote(forgeStatus).trim()}`}`;
  return ok({ caseId, round, verdict: "PASS", headSha, scope, alreadyPassed: true, ...evidenceOf(basis), ...risk.data, summary, findings: [], resolvedPriorIds: [], forgeStatus },
    `owlgate review: PASS (${caseId}, already reviewed ${sha})${risk.text}${publishNote(forgeStatus)}\n`, risk.warnings);
}

function showCarried({ caseId, round, headSha, fromSha, match, scope, forgeStatus }: CarriedForward): ReviewCommandResult {
  const { reason: carryReason, sourceFileCount } = match;
  return ok({
    caseId, round, verdict: "PASS", headSha, scope, carriedForward: true, carriedForwardFrom: caseId, carriedForwardFromSha: fromSha, carryReason, sourceFileCount, summary: scope.reason, findings: [], resolvedPriorIds: [], forgeStatus,
  }, `owlgate review: PASS (${caseId}, round ${round}, ${shortSha(headSha)} carried forward from ${shortSha(fromSha)})${publishNote(forgeStatus, true)}\n`);
}

const judgedData = ({ basis, caseId, round, scope, conclusion, pick, terminalHandle, isReusedSession, recoveredFrom }: Of<"judged">) => ({
  ...evidenceOf(basis), caseId, round, headSha: basis.headSha, summary: conclusion.summary, findings: conclusion.findings, resolvedPriorIds: conclusion.resolved_prior_ids,
  agent: pick.agent, model: pick.model, family: pick.family, crossFamily: pick.crossFamily, terminalHandle, reusedSession: isReusedSession, scope, ...(recoveredFrom ? { recoveredFrom } : {}), ...describeWarnings(basis).data,
});
const recoveryNote = ({ recoveredFrom }: Of<"judged">): string => (recoveredFrom ? `Recovered from ${recoveredFrom} after revalidation.\n` : "");

function showPass(result: Of<"judged">): ReviewCommandResult {
  const { basis, caseId, round, conclusion, pick, forgeStatus, hasDowngrades } = result, { findings, summary } = conclusion, risk = describeWarnings(basis);
  const shown = hasDowngrades && findings.length > 0 ? `\n${formatFindingsForDisplay(findings)}` : "", count = findings.length > 0 ? `\n${findings.length} non-blocking note${findings.length === 1 ? "" : "s"}.` : "";
  return ok({ ...judgedData(result), verdict: "PASS", forgeStatus },
    `${recoveryNote(result)}owlgate review: PASS (${caseId}, round ${round}, ${shortSha(basis.headSha)}, ${pick.agent}/${pick.model})\n${summary}${risk.text}${shown}${count}${publishNote(forgeStatus)}\n`, risk.warnings);
}

function showBlock(result: Of<"judged">): ReviewCommandResult {
  const { basis, caseId, round, conclusion, pick, forgeStatus } = result, risk = describeWarnings(basis);
  const text = withSkipFooter([`${recoveryNote(result)}owlgate review: BLOCK (${caseId}, round ${round}, ${pick.agent}/${pick.model})`, conclusion.summary, ...risk.lines, formatFindingsForDisplay(conclusion.findings)], FIX_BLOCKERS);
  return ok({ ...judgedData(result), verdict: "BLOCK", arbitrationPending: false, forgeStatus, recovery: FIX_BLOCKERS, skipCommand: SKIP_ESCAPE_COMMAND }, text, risk.warnings, 1);
}

function showExhausted({ basis, caseId, round, scope, conclusion, reason, forgeStatus }: Of<"exhausted">): ReviewCommandResult {
  const risk = describeWarnings(basis), { findings, summary } = conclusion;
  return failReview("MAX_ROUNDS_REACHED", reason, 3, { caseId, round, scope, verdict: "BLOCK", findings, ...risk.data, forgeStatus }, [summary, ...risk.lines, formatFindingsForDisplay(findings)]);
}

function showArbitrated({ basis, caseId, round, scope, conclusion, arbitration }: Of<"arbitrated">): ReviewCommandResult {
  const { oracleCaseId, rulings, message, outcome, exitCode } = arbitration, { headSha } = basis, { findings, summary } = conclusion, risk = describeWarnings(basis), common = { caseId, round, scope, oracleCaseId, rulings, ...risk.data };
  const lines = [...risk.lines, formatFindingsForDisplay(findings)];
  if (outcome === "pass_by_arbitration") return ok({ ...common, verdict: "PASS", overruledByOracle: true, ...evidenceOf(basis), headSha, summary: message }, `owlgate review: PASS (${shortSha(headSha)}, ${message})${risk.text}\n`, risk.warnings);
  if (outcome === "escalate_human") return failReview("ARBITRATION_ESCALATE_HUMAN", message, 3, common, [summary, ...lines]);
  const recovery = outcome === "error" ? "Check the arbitration result with `owlgate status`." : FIX_BLOCKERS;
  return ok({ ...common, verdict: "BLOCK", recovery, headSha, summary, findings, arbitrationOutcome: outcome, skipCommand: SKIP_ESCAPE_COMMAND },
    withSkipFooter([`owlgate review: BLOCK after Oracle arbitration (${oracleCaseId})`, message, ...lines], recovery), risk.warnings, exitCode === 0 ? 1 : exitCode);
}
