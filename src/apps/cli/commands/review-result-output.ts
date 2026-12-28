import type { RiskRuleMatch } from "../../../kernel/risk.js";
import { formatFindingsForDisplay } from "../../../kernel/review-spec.js";
import { scopeProblem } from "../../../usecases/evidence/project-scope.js";
import type { ReviewBasis } from "../../../usecases/review/basis.js";
import type { OwnerRequired, Skipped } from "../../../usecases/review/instant.js";
import type { ReviewResult } from "../../../usecases/review/review.js";
import { shortSha, type AlreadyPassed, type CarriedForward } from "../../../usecases/review/reuse.js";
import { summarizeMatches } from "../../../usecases/review/risk.js";
import type { ReviewVerdict } from "../../../usecases/review/verdict.js";
import { okOutput, type CommandResult } from "../output.js";
import { arbitrationPublishNote, failReview, FIX_BLOCKERS, publishNote, showReviewRefusal, SKIP_ESCAPE_COMMAND, withSkipFooter } from "./review-output.js";

/** How `owlgate review` shows its result, as data and as text. */
type Of<K extends ReviewVerdict["kind"]> = Extract<ReviewVerdict, { kind: K }>;

export function showReview(result: ReviewResult): CommandResult {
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

const ok = (data: Record<string, unknown>, plainText: string, warnings?: readonly string[], exitCode = 0): CommandResult => ({ exitCode, output: okOutput("review", data, warnings).output, plainText });

function showSkipped({ by, caseId, headSha, reason, description, forgeStatus }: Skipped): CommandResult {
  const isOwner = by === "owner";
  return ok({ caseId, status: "skipped", headSha, ...(isOwner ? { description } : { reason }), forgeStatus }, `owlgate review: ${description}${isOwner ? ` (${caseId}, ${shortSha(headSha)})` : ""}\n`);
}

const matchLines = (heading: string, matches: readonly RiskRuleMatch[]): readonly string[] =>
  matches.length === 0 ? [] : [heading, ...matches.map((m) => `  - ${m.id}: ${m.reason}${m.matchedPaths.length > 0 ? ` [${m.matchedPaths.join(", ")}]` : ""}`)];

function showOwnerRequired({ caseId, ruleIndex, reason, tier, matches, riskReasons, forgeStatus }: OwnerRequired): CommandResult {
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

function showAlreadyPassed({ isArbitrated, basis, passed: { caseId, round }, scope, forgeStatus }: AlreadyPassed): CommandResult {
  const { headSha } = basis, sha = shortSha(headSha), risk = describeWarnings(basis), note = isArbitrated ? arbitrationPublishNote({ outcome: "pass_by_arbitration", forgeStatus }) : publishNote(forgeStatus);
  const summary = `Commit ${sha} already passed review (${caseId}).${forgeStatus.written ? " Synced forge status." : ` ${note.trim()}`}`;
  return ok({ caseId, round, verdict: "PASS", headSha, scope, alreadyPassed: true, ...evidenceOf(basis), ...risk.data, summary, findings: [], resolvedPriorIds: [], forgeStatus },
    `owlgate review: PASS (${caseId}, already reviewed ${sha})${risk.text}${note}\n`, risk.warnings);
}

function showCarried({ caseId, round, headSha, fromSha, match, scope, forgeStatus }: CarriedForward): CommandResult {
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

function passNotes(current: number, prior: number) {
  const count = current ? `\n${current} non-blocking note${current === 1 ? "" : "s"}.` : "";
  const history = prior ? `\n${prior} earlier non-blocking note${prior === 1 ? "" : "s"} not verified this round.` : "";
  return { data: prior ? { unverifiedPriorNoteCount: prior } : {}, text: count + history };
}

function showPass(result: Of<"judged">): CommandResult {
  const { basis, caseId, round, conclusion, pick, forgeStatus, hasDowngrades } = result, { findings, summary } = conclusion, risk = describeWarnings(basis);
  const shown = hasDowngrades && findings.length > 0 ? `\n${formatFindingsForDisplay(findings)}` : "", notes = passNotes(findings.length, result.unverifiedPriorNoteCount);
  return ok({ ...judgedData(result), ...notes.data, verdict: "PASS", forgeStatus },
    `${recoveryNote(result)}owlgate review: PASS (${caseId}, round ${round}, ${shortSha(basis.headSha)}, ${pick.agent}/${pick.model})\n${summary}${risk.text}${shown}${notes.text}${publishNote(forgeStatus)}\n`, risk.warnings);
}

function showBlock(result: Of<"judged">): CommandResult {
  const { basis, caseId, round, conclusion, pick, forgeStatus } = result, risk = describeWarnings(basis);
  const text = withSkipFooter([`${recoveryNote(result)}owlgate review: BLOCK (${caseId}, round ${round}, ${pick.agent}/${pick.model})`, conclusion.summary, ...risk.lines, formatFindingsForDisplay(conclusion.findings)], FIX_BLOCKERS);
  return ok({ ...judgedData(result), verdict: "BLOCK", arbitrationPending: false, forgeStatus, recovery: FIX_BLOCKERS, skipCommand: SKIP_ESCAPE_COMMAND }, text, risk.warnings, 1);
}

function showExhausted({ basis, caseId, round, scope, conclusion, reason, forgeStatus }: Of<"exhausted">): CommandResult {
  const risk = describeWarnings(basis), { findings, summary } = conclusion;
  return failReview("MAX_ROUNDS_REACHED", reason, 3, { caseId, round, scope, verdict: "BLOCK", findings, ...risk.data, forgeStatus }, [summary, ...risk.lines, formatFindingsForDisplay(findings)]);
}

function showArbitrated({ basis, caseId, round, scope, conclusion, arbitration, unverifiedPriorNoteCount }: Of<"arbitrated">): CommandResult {
  const { oracleCaseId, rulings, message, outcome, exitCode, forgeStatus } = arbitration, { headSha } = basis, { findings, summary } = conclusion, risk = describeWarnings(basis), common = { caseId, round, scope, oracleCaseId, rulings, ...risk.data };
  if (outcome === "pass_by_arbitration") {
    const current = findings.filter((f) => f.severity !== "blocker"), notes = passNotes(current.length, unverifiedPriorNoteCount);
    return ok({ ...common, verdict: "PASS", overruledByOracle: true, ...evidenceOf(basis), headSha, summary: message, ...(current.length ? { findings: current } : {}), ...notes.data, ...(forgeStatus ? { forgeStatus } : {}) },
      `owlgate review: PASS (${shortSha(headSha)}, ${message})${risk.text}${notes.text}${arbitrationPublishNote(arbitration)}\n`, risk.warnings);
  }
  const lines = [...risk.lines, formatFindingsForDisplay(findings)];
  if (outcome === "escalate_human") return failReview("ARBITRATION_ESCALATE_HUMAN", message, 3, common, [summary, ...lines]);
  const recovery = outcome === "error" ? "Check the arbitration result with `owlgate status`." : FIX_BLOCKERS;
  return ok({ ...common, verdict: "BLOCK", recovery, headSha, summary, findings, arbitrationOutcome: outcome, skipCommand: SKIP_ESCAPE_COMMAND },
    withSkipFooter([`owlgate review: BLOCK after Oracle arbitration (${oracleCaseId})`, message, ...lines], recovery), risk.warnings, exitCode === 0 ? 1 : exitCode);
}
