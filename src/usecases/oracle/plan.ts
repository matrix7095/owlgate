import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import type { OraclePlanFinding } from "../../contracts/index.js";
import { isWorktreeTampered, resolveCurrentBranch } from "../../adapters/git/index.js";
import { mergeFindings } from "../../kernel/findings.js";
import { buildOraclePlanSpec } from "../../kernel/oracle-specs.js";
import { answersOwnerQuestion, confirmationState } from "../../kernel/plan-confirmation.js";
import { computePlanSectionDiff } from "../../kernel/plan-sections.js";
import { resolveOracleConfig, resolveReviewConfig } from "../../kernel/policy.js";
import { encodeConfirmedPlan, encodeRoundResult, nonEmptyString } from "../../kernel/round-outcome.js";
import type { CaseRecord } from "../../ports/store.js";
import { settleWorktreeBadge } from "../badge.js";
import { refuse, type Desk, type Refusal } from "../desk.js";
import { planSnapshotPath, readPlanSnapshot } from "../evidence/case-files.js";
import { heldPlanAnswer, planStillHolds } from "../evidence/plan-approval.js";
import { collectPlanHistory } from "../evidence/plan-history.js";
import { planConfirmationOn } from "../evidence/plan-rules.js";
import { scopeBasis } from "../evidence/project-scope.js";
import { hashPrompt, loadOracleRubrics, loadOracleTemplate } from "../prompts.js";
import { makeCaseRecord } from "../records.js";
import type { ReviewRecovery } from "../worker/recovery.js";
import { chooseOracle, familySentence, pickNotes, type OracleChoice } from "./model.js";
import { attempt, findReworkedCase, isBasisUnchanged, keepPlanSnapshot, readPlanBasis, wasJudgedInCase, type PlanBasis, type PlanRequest } from "./plan-basis.js";
import { blockerIds, planAnswerCheck, REOPEN_REASON_REQUIRED, toPriorFinding, weighPlanAnswer, type PlanVerdict, type PriorRounds } from "./plan-verdict.js";
import { CASE_CHANGED, HeldRound, runOracleRound } from "./round.js";

const BASIS_CHANGED = "The project scope, the plan rules, the remote, the branch or the judged commit changed while Oracle was running. Its verdict was not recorded. Run the same command again.";
const PLAN_FILE_CHANGED = "The plan file changed while Oracle was running. Oracle read the earlier text, so its approval was not recorded. Run the same command again to have the current text judged.";

interface Answer { readonly caseId: string; readonly round: number; readonly summary: string | null; readonly planHash: string; readonly warnings: readonly string[] }
export type JudgedPlan = Answer & { readonly kind: "judged"; readonly verdict: PlanVerdict; readonly result: PlanVerdict["result"] | "CONFIRM"; readonly choice: OracleChoice; readonly maxRounds: number; readonly recoveredFrom: string | undefined };
export type PlanAnswer = JudgedPlan | (Answer & (
  | { readonly kind: "approved_before" }
  | { readonly kind: "stopped_before"; readonly revisitWhen: string | null }
  | { readonly kind: "confirmed"; readonly from: string; readonly softLanded: boolean; readonly watchpoints: readonly string[] }
  | { readonly kind: "waiting"; readonly rawResult: string | null; readonly softLanded: boolean; readonly findings: readonly OraclePlanFinding[]; readonly watchpoints: readonly string[] }));
/** `another_plan`: the text is no rework of the case it was compared with. The caller asks again, and the plan gets a case of its own. */
export type PlanResult = PlanAnswer | Refusal | { readonly kind: "another_plan" };

/** Reviews a plan, or gives the earlier answer while it still holds. */
export async function reviewPlan(desk: Desk, request: PlanRequest): Promise<PlanResult> {
  if (!existsSync(request.path)) return refuse("PLAN_NOT_FOUND", `Plan file not found: ${request.path}`);
  const basis = readPlanBasis(desk, request.path);
  if ("kind" in basis) return basis;
  const earlier = findEarlierAnswer(desk, request, basis) ?? await answerFromOwner(desk, request, basis);
  if (earlier) return earlier;
  const rework = findReworkedCase(basis);
  if (rework && !request.note && wasJudgedInCase(basis.store!, rework, basis.hash)) {
    return refuse("UNCHANGED_PLAN", `Plan file "${request.shownPath}" is unchanged from a prior round of ${rework.caseId}. Revise the plan to address blockers or pass \`--note "<rationale>"\` before re-running.`);
  }
  return judgePlan(desk, request, basis, rework);
}

/** An approval or a stop of exactly this text that still counts. */
function findEarlierAnswer(desk: Desk, { note, force }: PlanRequest, basis: PlanBasis): PlanAnswer | null {
  const { latest, outcome, headSha, hash: planHash, warnings } = basis;
  if (force || note || !latest || latest.planHash !== planHash) return null;
  const { caseId, round, status } = latest, answer = { caseId, round, planHash, warnings };
  if (status === "approve" && basis.isPolicyReadable && planStillHolds(desk, basis.store!, latest, headSha)) return { ...answer, kind: "approved_before", summary: outcome?.summary ?? null };
  const isStop = status === "decided" && outcome?.effectiveResult === "NO_CHANGE" && outcome.projectSource && outcome.summary && outcome.revisitWhen;
  const holds = isStop && latest.lastReviewedSha === headSha && basis.isCurrent && outcome.planRules === basis.rules.key;
  return holds ? { ...answer, kind: "stopped_before", summary: outcome.summary, revisitWhen: outcome.revisitWhen } : null;
}

/** The answer to a plan that waits for the owner. The owner's confirmation becomes a round of its own. */
async function answerFromOwner(desk: Desk, { note, force }: PlanRequest, basis: PlanBasis): Promise<PlanAnswer | Refusal | null> {
  const { latest, outcome, headSha, hash: planHash, warnings } = basis;
  if (force || !basis.ownerConfirms || latest?.status !== "human" || !outcome?.confirmPending || !heldPlanAnswer(desk, basis.store!, latest, headSha)) return null;
  const { softLanded, summary } = outcome, findings = (outcome.findings ?? []) as unknown as readonly OraclePlanFinding[], watchpoints = softLanded ? blockerIds(findings) : [];
  const answer = { caseId: latest.caseId, planHash, warnings, summary, softLanded, watchpoints }, state = confirmationState(basis.snapshot!, basis.text, latest);
  // The notice about a quoted owner decision comes with the answer that ends the wait.
  if (state === "waiting" && !note) return { ...answer, warnings: [], kind: "waiting", round: latest.round, rawResult: outcome.result, findings };
  if (state !== "confirmed") return null;
  const from = `${latest.caseId}/r${latest.round}`, round = latest.round + 1;
  if (!recordConfirmation(desk, basis, latest, from)) return refuse("CASE_CHANGED", CASE_CHANGED, 2, latest.caseId);
  await settleWorktreeBadge(desk.ledger.open(), desk.orca, { repoRoot: desk.repoRoot, worktreePath: desk.worktreePath, caseId: latest.caseId, outcome: "clear", round }).catch(() => {});
  return { ...answer, kind: "confirmed", round, from };
}

function recordConfirmation(desk: Desk, { headSha, hash: planHash, text }: PlanBasis, latest: CaseRecord, from: string): boolean {
  const store = desk.ledger.openForWork(), { caseId } = latest, round = latest.round + 1, at = new Date().toISOString(), pending = store.getRound(caseId, latest.round)!;
  keepPlanSnapshot(desk, caseId, round, text);
  return store.commitCase({ expected: latest, next: { ...latest, planHash, status: "approve", round, lastReviewedSha: headSha, updatedAt: at }, round: {
    ...pending, round, headSha, startedAt: at, endedAt: at, reason: `Owner confirmed ${from}`,
    orcaRunId: null, orcaTaskId: null, orcaDispatchId: null, terminalHandle: null, sessionId: null, result: encodeConfirmedPlan(pending.result!, { planHash, from }),
  } });
}

/** A round of Oracle that is ready to start. */
interface Preparation {
  readonly record: CaseRecord; readonly rework: CaseRecord | null; readonly prior: PriorRounds; readonly choice: OracleChoice; readonly maxRounds: number;
  readonly rubrics: ReturnType<typeof loadOracleRubrics>; readonly history: ReturnType<typeof collectPlanHistory>;
  readonly answeredQuestions: readonly string[];
}

function answeredQuestions(desk: Desk, basis: PlanBasis, rework: CaseRecord | null): readonly string[] {
  // A rework keeps all earlier decisions, and is recorded only if Oracle verifies same_plan.
  if (rework) return basis.last?.outcome.answeredPlanQuestions ?? [];
  const { latest, outcome, snapshot, text, store, headSha } = basis;
  if (latest?.status !== "human" || outcome?.effectiveResult !== "ASK_OWNER" || !outcome.ownerQuestion || snapshot === null || !store) return [];
  if (!answersOwnerQuestion(snapshot, text, latest, outcome.ownerQuestion) || !heldPlanAnswer(desk, store, latest, headSha)) return [];
  return [...outcome.answeredPlanQuestions, `${latest.caseId}/r${latest.round}`];
}

async function judgePlan(desk: Desk, request: PlanRequest, basis: PlanBasis, rework: CaseRecord | null): Promise<PlanResult> {
  const { stateDir, repoRoot } = desk, { store, source, scope, text, sameFile, rules } = basis;
  const history = store ? collectPlanHistory({ repoRoot, stateDir, source, scope, plan: text, note: request.note, reworking: rework !== null, sameFile }, store) : { records: [], linkedStops: [] };
  const choice = await chooseOracle(desk);
  if (choice.kind === "refused") return choice;
  const round = (rework?.round ?? 0) + 1, prior = readPriorRounds(desk, basis, rework);
  await desk.ledger.stopOrphans();
  const record = makeCaseRecord({
    caseId: rework?.caseId ?? `plan-${randomUUID().slice(0, 8)}`, role: "oracle", kind: "plan", repo: desk.repo, branch: desk.branch, worktreePath: desk.worktreePath, status: "running", round,
    lastReviewedSha: basis.headSha, planPath: request.path, planHash: rework?.planHash ?? basis.hash, createdAt: rework?.createdAt ?? new Date().toISOString(),
  });
  const ready: Preparation = { record, rework, prior, choice, history, answeredQuestions: answeredQuestions(desk, basis, rework), maxRounds: resolveOracleConfig(rules.policy).plan_max_rounds, rubrics: loadOracleRubrics(repoRoot, "plan", { ...rules, round, ...(desk.env ? { env: desk.env } : {}) }) };
  const held = await askAboutPlan(desk, request, basis, ready);
  return held.kind === "refused" ? held : settlePlan(desk, request, basis, ready, held);
}

function readPriorRounds(desk: Desk, { snapshot, text, judged }: PlanBasis, rework: CaseRecord | null): PriorRounds {
  const stored = desk.ledger.openForWork().listFindings(rework?.caseId ?? "");
  if (!rework) return { open: [], nonBlockers: [], ids: [], diff: null, findings: [] };
  return {
    open: stored.filter((f) => f.status === "open" && f.severity === "blocker").map(toPriorFinding), nonBlockers: stored.filter((f) => f.severity !== "blocker").map(toPriorFinding),
    ids: [...new Set(stored.map((f) => f.findingId))], diff: computePlanSectionDiff(snapshot!, text), findings: judged.map((j) => j.outcome.findings ?? []),
  };
}

function askAboutPlan(desk: Desk, request: PlanRequest, basis: PlanBasis, ready: Preparation): Promise<HeldRound | Refusal> {
  const { record, rework, prior, choice, rubrics, history, maxRounds } = ready, { caseId, round } = record, { headSha } = basis, isLinked = history.linkedStops.length > 0;
  const template = loadOracleTemplate(desk.repoRoot, "plan", basis.scope);
  const render = (conclusionPath: string, retryErrors?: readonly string[], id = caseId) => buildOraclePlanSpec({
    template, caseId: id, round, planMaxRounds: maxRounds, planPath: planSnapshotPath(desk.stateDir, id, round), planHash: basis.hash, repo: desk.repo, branch: desk.branch, conclusionPath,
    ...(prior.open.length ? { priorFindings: prior.open } : {}), ...(prior.ids.length ? { reservedFindingIds: prior.ids } : {}), ...(request.note ? { authorNote: request.note } : {}),
    ...(prior.diff ? { planDiff: prior.diff, previousPlanPath: planSnapshotPath(desk.stateDir, caseId, basis.last!.record.round) } : {}),
    ...(history.records.length ? { history: history.records, linkedStop: isLinked } : {}), ...(rubrics.renderedSection ? { rubricsSection: rubrics.renderedSection } : {}), ...(retryErrors ? { retryErrors } : {}),
  });
  const recovery = round === 1 && !request.force && !request.note ? planRecovery(desk, request, basis, ready, (id, path) => render(path, undefined, id)) : null;
  return runOracleRound(desk, {
    record, observed: rework, pick: choice.pick, headSha, render, promptHash: hashPrompt(template, rubrics), timeoutMinutes: request.timeoutMinutes ?? resolveReviewConfig(choice.policy).timeout_minutes,
    reason: `Oracle plan review (${request.shownPath}, R${round}/${maxRounds})${familySentence(choice)}${pickNotes(choice)}`,
    check: planAnswerCheck(prior.open, { isRework: rework !== null, isLinked, rubrics: rubrics.active }), failureNotes: linksOf(ready),
    onOwned: () => keepPlanSnapshot(desk, caseId, round, basis.text), ...(recovery ? { recovery } : {}),
  }, HeldRound);
}

/** Lets the next run take over the answer of a worker whose caller died. Only for a clean checkout, because nothing else proves what Oracle saw. */
function planRecovery(desk: Desk, { path }: PlanRequest, basis: PlanBasis, { record, choice, history }: Preparation, render: ReviewRecovery["render"]): ReviewRecovery | null {
  const { headSha, text, hash, rules, scope, source } = basis, isClean = () => headSha !== null && !isWorktreeTampered(desk.repoRoot, headSha);
  if (!isClean()) return null;
  return {
    current: record, stateDir: desk.stateDir, policy: JSON.stringify([choice.policy, choice.pick, hash, rules.key, scope.key, source, history.records]), render,
    clean: () => attempt(() => resolveCurrentBranch(desk.repoRoot) === desk.branch && isClean() && readFileSync(path, "utf8") === text, false),
  };
}

const linksOf = ({ history: { linkedStops } }: Preparation): { readonly linked_stops?: readonly string[] } => (linkedStops.length > 0 ? { linked_stops: linkedStops } : {});

/** Records what the answer counts for, unless something it was based on has changed meanwhile. */
async function settlePlan(desk: Desk, request: PlanRequest, basis: PlanBasis, ready: Preparation, held: HeldRound): Promise<PlanResult> {
  const { record, rework, choice, maxRounds } = ready, { caseId, round } = record, { hash: planHash, text, warnings } = basis, links = linksOf(ready);
  const giveUp = async <T extends PlanResult>(result: T, stored: Parameters<typeof encodeRoundResult>[0], waitsForOwner = false): Promise<T> => {
    const back = rework ? { status: rework.status, round: rework.round } : { status: "error" as const };
    held.settle(waitsForOwner ? { status: "human" } : back, encodeRoundResult({ ...stored, ...links }));
    await held.badge(waitsForOwner ? "human" : "clear");
    return result;
  };
  if (!isBasisUnchanged(desk, basis, record)) return giveUp(refuse("PLAN_BASIS_CHANGED", BASIS_CHANGED, 2, caseId), { summary: BASIS_CHANGED });
  if (rework && held.conclusion.same_plan !== true) {
    return giveUp({ kind: "another_plan" }, { same_plan: false, plan_hash: planHash, summary: "Oracle did not confirm that this is still the same plan." });
  }
  const verdict = weighPlanAnswer(held.conclusion, ready.prior, { round, maxRounds, rubrics: ready.rubrics.active }), { conclusion } = verdict, isApproved = verdict.result === "APPROVE";
  if (isApproved && links.linked_stops && !nonEmptyString(conclusion.reopen_reason)) {
    const message = `Oracle conclusion invalid after retry: ${REOPEN_REASON_REQUIRED}.`;
    return giveUp(refuse("INVALID_ORACLE_CONCLUSION", message, 3, caseId), { attention: "invalid_conclusion", summary: message }, true);
  }
  const isTextKept = () => readPlanSnapshot(desk.stateDir, record, round, planHash) !== null && attempt(() => readFileSync(request.path, "utf8"), null) === text;
  if (isApproved && !isTextKept()) return giveUp(refuse("PLAN_BASIS_CHANGED", PLAN_FILE_CHANGED, 2, caseId), { summary: PLAN_FILE_CHANGED });

  const result = isApproved && planConfirmationOn(desk.repoRoot, desk.env) ? "CONFIRM" : verdict.result, status = STATUS_OF[result];
  const findings = mergeFindings(desk.ledger.open().listFindings(caseId), caseId, round, conclusion.resolved_prior_ids ?? [], verdict.findings.map((f) => ({ ...f, file: f.section, line: null })));
  if (!held.settle({ planHash, status }, encodeVerdict(basis, ready, verdict, result, held.recoveredFrom), findings)) return refuse("CASE_CHANGED", CASE_CHANGED, 2, caseId);
  await held.badge(status === "human" ? "human" : "clear");
  return { kind: "judged", caseId, round, summary: nonEmptyString(conclusion.summary), planHash, warnings, verdict, result, choice, maxRounds, recoveredFrom: held.recoveredFrom };
}

const STATUS_OF = { CONFIRM: "human", ASK_OWNER: "human", APPROVE: "approve", NO_CHANGE: "decided", REVISE: "revise" } as const;

function encodeVerdict(basis: PlanBasis, ready: Preparation, verdict: PlanVerdict, result: JudgedPlan["result"], recoveredFrom: string | undefined): string {
  const { conclusion, softLanded, downgraded, rekeyedIds, rubricDowngrades } = verdict;
  // The result that counts is stored only where it differs from the model's own.
  const effective = result === "CONFIRM" || (softLanded && result === "APPROVE") || (result === "REVISE" && conclusion.result === "APPROVE") ? { effective_result: result } : {};
  return encodeRoundResult({
    ...conclusion, same_plan: ready.rework ? true : null, plan_hash: basis.hash, plan_max_rounds: ready.maxRounds, plan_rules: basis.rules.key, project_scope: scopeBasis(basis.scope), project_source: basis.source, ...linksOf(ready),
    ...(ready.answeredQuestions.length ? { answered_plan_questions: ready.answeredQuestions } : {}),
    ...(recoveredFrom ? { recovered_from: recoveredFrom } : {}), ...effective, ...(softLanded ? { soft_landed: true as const } : {}),
    ...(downgraded.length ? { convergence_downgrades: downgraded } : {}), ...(rekeyedIds.length ? { rekeyed_finding_ids: rekeyedIds } : {}), ...(rubricDowngrades.length ? { rubric_downgrades: rubricDowngrades } : {}),
  });
}
