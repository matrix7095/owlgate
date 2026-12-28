import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import type { OracleConclusion } from "../../contracts/index.js";
import { PicomatchGlobMatcher } from "../../adapters/fs/l2-rules.js";
import { loadBundledL2Rules, loadPolicy } from "../../adapters/fs/policy.js";
import { resolveHeadSha } from "../../adapters/git/index.js";
import { evaluateDelegationPep, type DelegationPepResult } from "../../kernel/delegation.js";
import { buildOracleDecideSpec } from "../../kernel/oracle-specs.js";
import { validateOracleConclusionSemantics } from "../../kernel/oracle-check.js";
import { resolveReviewConfig } from "../../kernel/policy.js";
import { collectUniqueMatchedPaths, type L2RuleSet } from "../../kernel/risk.js";
import { encodeRoundResult } from "../../kernel/round-outcome.js";
import { delegationScope } from "../delegation/scope.js";
import { syncAndResolveDelegation, syncPresenceMirror, type DelegationStatusView } from "../delegation/state.js";
import { envOption, refuse, type Desk, type Refusal } from "../desk.js";
import { resolveReviewBaseDetails } from "../evidence/base.js";
import { loadPolicyForRef } from "../evidence/policy-at-ref.js";
import { hashPrompt, loadOracleRubrics, loadOracleTemplate } from "../prompts.js";
import { makeCaseRecord, makeRoundRecord } from "../records.js";
import { PAUSED } from "../worker/run.js";
import { chooseOracle, familySentence, pickNotes, type OracleChoice } from "./model.js";
import { readQuestion, type Question } from "./options-file.js";
import { attempt } from "./plan-basis.js";
import { HeldDecision, runOracleRound } from "./round.js";

/** Oracle chooses between reversible options while the owner is away. What it may not decide goes to the owner. */
export interface DecideRequest { readonly path: string; readonly timeoutMinutes: number | undefined }
type Authority = Pick<DelegationStatusView, "presence" | "route">;
export type DecideResult = Refusal
  | (Authority & { readonly kind: "not_delegated"; readonly reason: string })
  | (Authority & { readonly kind: "blocked"; readonly caseId: string; readonly pep: DelegationPepResult; readonly matchedFiles: readonly string[] })
  | (Authority & { readonly kind: "answered"; readonly caseId: string; readonly isDecided: boolean; readonly conclusion: OracleConclusion; readonly escalatedReason: string | undefined; readonly choice: OracleChoice });

export async function decide(desk: Desk, { path, timeoutMinutes }: DecideRequest): Promise<DecideResult> {
  if (!existsSync(path)) return refuse("OPTIONS_NOT_FOUND", `Options file not found: ${path}`);
  const question = readQuestion(path);
  if (question.kind === "refused") return question;
  const loaded = loadPolicy(desk.repoRoot, envOption(desk));
  if (!loaded.ok) return refuse("POLICY_CONFIG_ERROR", loaded.error);
  let rules: L2RuleSet;
  try { rules = loadBundledL2Rules(desk.repoRoot); }
  catch (err) { return refuse("L2_RULES_INVALID", err instanceof Error ? err.message : String(err)); }
  if (desk.ledger.isPaused()) return refuse("PAUSED", PAUSED);

  const store = desk.ledger.openForWork(), nowMs = Date.now(), { policy } = loaded;
  await desk.ledger.stopOrphans();
  const scope = delegationScope(desk.repoRoot, desk.repo);
  const authority = await syncAndResolveDelegation({ store, policy, ...scope, nowMs, ...envOption(desk) }), { presence, route } = authority;
  const pep = evaluateDelegationPep({ ...question, policy, activeLease: authority.activeLease, nowMs }, rules, new PicomatchGlobMatcher());
  if (!pep.allowed) return { kind: "blocked", presence, route, ...recordBlocked(desk, path, pep, nowMs) };
  if (!authority.allowOracleDecide) return { kind: "not_delegated", presence, route, reason: authority.reason };

  const choice = await chooseOracle(desk);
  if (choice.kind === "refused") return choice;
  const held = await askToChoose(desk, { path, timeoutMinutes }, question, choice);
  if (held.kind === "refused") return held;
  return { kind: "answered", presence, route, caseId: held.round.caseId, conclusion: held.conclusion, choice, ...await settleDecision(desk, held, authority, rules, scope.repo) };
}

/** A question that the rules keep for the owner. It is recorded without asking Oracle. */
function recordBlocked(desk: Desk, path: string, pep: DelegationPepResult, nowMs: number) {
  const caseId = `dec-${randomUUID().slice(0, 8)}`, at = new Date(nowMs).toISOString(), { risk } = pep, matchedFiles = collectUniqueMatchedPaths(risk.matches);
  desk.ledger.open().commitCase({
    expected: null, next: makeCaseRecord({ ...caseOf(desk, caseId, path), status: "human", createdAt: at, updatedAt: at }),
    round: makeRoundRecord({ caseId, round: 1, trigger: "manual", reason: pep.reason ?? "PEP blocked", cliVersion: desk.ctx.cliVersion ?? null, startedAt: at, endedAt: at, result: encodeRoundResult({
      kind: "decide", result: "ESCALATE_HUMAN", rationale: pep.reason, blocked_by: pep.blockedBy, matched_rule_ids: pep.matchedRuleIds,
      ...(risk.matches.length > 0 ? { risk: risk.tier, review_blocking: true, risk_reasons: risk.reasons, risk_matches: risk.matches, matched_files: matchedFiles } : {}),
    }) }),
  });
  return { caseId, pep, matchedFiles };
}

const caseOf = ({ repo, branch, worktreePath }: Desk, caseId: string, planPath: string) => ({ caseId, role: "oracle", kind: "decide", repo, branch, worktreePath, round: 1, planPath }) as const;

function askToChoose(desk: Desk, { path, timeoutMinutes }: DecideRequest, { question, context, options }: Question, choice: OracleChoice): Promise<HeldDecision | Refusal> {
  const { repoRoot, branch } = desk, caseId = `dec-${randomUUID().slice(0, 8)}`, headSha = attempt(() => resolveHeadSha(repoRoot), null);
  const template = loadOracleTemplate(repoRoot, "decide"), ref = headSha && resolveReviewBaseDetails(repoRoot, headSha, undefined, branch).baseSha, trusted = ref ? loadPolicyForRef(repoRoot, ref, envOption(desk)) : null;
  const rubrics = loadOracleRubrics(repoRoot, "decide", { policy: trusted?.ok ? trusted.policy : choice.policy, ref, round: 1, ...envOption(desk) });
  return runOracleRound(desk, {
    record: makeCaseRecord({ ...caseOf(desk, caseId, path), status: "running", baseSha: headSha }), pick: choice.pick, headSha, promptHash: hashPrompt(template, rubrics),
    reason: `Oracle L1 decide (${question})${familySentence(choice)}${pickNotes(choice)}`, timeoutMinutes: timeoutMinutes ?? resolveReviewConfig(choice.policy).timeout_minutes,
    check: (parsed) => validateOracleConclusionSemantics(parsed, { kind: "decide", validOptionIds: options.map((o) => o.id) }),
    render: (conclusionPath, retryErrors) => buildOracleDecideSpec({
      template, caseId, question, ...(context ? { context } : {}), baseSha: headSha, options, conclusionPath,
      ...(rubrics.renderedSection ? { rubricsSection: rubrics.renderedSection } : {}), ...(retryErrors ? { retryErrors } : {}),
    }),
  }, HeldDecision);
}

/** A choice counts only if Oracle is sure, its undo command is harmless and Oracle may still decide now. */
async function settleDecision(desk: Desk, held: HeldDecision, { route, activeLease }: DelegationStatusView, rules: L2RuleSet, scopeRepo: string | null): Promise<{ readonly isDecided: boolean; readonly escalatedReason: string | undefined }> {
  const { conclusion: c } = held, isChoice = c.result === "DECIDE", undo = c.compensation ?? (c.rollback_plan ? { kind: "manual_steps", summary: c.rollback_plan } : null);
  let escalatedReason = isChoice ? doubtAbout(c, rules) : undefined;
  if (isChoice && !escalatedReason) {
    const lost = held.decide({
      route, leaseId: route === "lease" ? activeLease?.leaseId ?? null : null, optionId: c.option_id ?? null, confidence: c.confidence ?? null, rationale: c.rationale ?? null, compensationJson: undo && JSON.stringify(undo),
    }, scopeRepo);
    if (lost !== null) syncPresenceMirror(desk.ledger.open(), Date.now(), scopeRepo);
    escalatedReason = lost ?? undefined;
  }
  const isDecided = isChoice && escalatedReason === undefined;
  if (!isDecided) held.escalate(isChoice ? encodeRoundResult({ ...c, effective_result: "ESCALATE_HUMAN", ...(escalatedReason ? { escalated_reason: escalatedReason } : {}) }) : undefined);
  await held.badge(isDecided ? "clear" : "human");
  return { isDecided, escalatedReason };
}

function doubtAbout({ confidence, compensation }: OracleConclusion, rules: L2RuleSet): string | undefined {
  const command = compensation?.command, hit = command ? rules.command_patterns.find((r) => new RegExp(r.regex, "i").test(command)) : undefined;
  if (hit) return `Compensation command blocked by ${hit.id}`;
  return confidence === "low" ? "Oracle confidence is low; forced escalation to human" : undefined;
}
