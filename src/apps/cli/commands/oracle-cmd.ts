import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parse as parseYaml } from "yaml";
import type { CliOutput, OracleConclusion, OraclePlanFinding, OwlGatePolicy } from "../../../contracts/index.js";
import { formatReviewStatusDescription, resolveRepoForgePort } from "../../../adapters/forge/status-port.js";
import { PicomatchGlobMatcher } from "../../../adapters/fs/l2-rules.js";
import { normalizeWorktreePath } from "../../../adapters/fs/path.js";
import { loadBundledL2Rules, loadPolicy } from "../../../adapters/fs/policy.js";
import { loadRubricCatalog } from "../../../adapters/fs/rubrics.js";
import { isCommitAncestor, readProjectSource, resolveCurrentBranch, resolveHeadSha } from "../../../adapters/git/index.js";
import { defaultV1DbPath, resolveV1StateDir, SqliteV1Store, type RecoveredInterruptedRound } from "../../../adapters/sqlite/store.js";
import { decodeRoundOutcome, encodeConfirmedPlan, encodeRoundResult, isJudgedPlan, nonEmptyString } from "../../../kernel/round-outcome.js";
import { canonicalizeRepoRelativePath, evaluateDelegationPep } from "../../../kernel/delegation.js";
import {
  buildOracleArbitrateSpec, buildOracleDecideSpec, buildOraclePlanSpec,
  blockersReachedRoundCap, enforcePlanConvergenceFreeze, formatPlanFindingsForDisplay, hydratePriorPlanBlockerAcceptanceCriteria, omittedBlockers, outstandingBlocker, replayBlockers,
  validateOracleConclusionSemantics, type DecisionOptionInput, type OracleValidationContext, type PriorPlanFindingContext,
} from "../../../kernel/oracle-roles.js";
import { computePlanSectionDiff, planWordsKept } from "../../../kernel/plan-sections.js";
import { formatOwnerQuestion, ownerQuestionView } from "../../../kernel/owner-question.js";
import { confirmationState, confirmLine, confirmNextHint, confirmPlanQuestion, keepsOwnerDecisions, oracleVerdictLabel, ownerDecisions } from "../../../kernel/plan-confirmation.js";
import { formatPickNotes, formatUnavailableCandidatesNote } from "../../../kernel/model-catalog.js";
import { resolveOrcaCallerHandle } from "../../../kernel/orca-handle.js";
import { DEFAULT_REVIEW_CONFIG, pickOracleModel, resolveCrossFamilyConfig, resolveOracleConfig, resolveReviewConfig } from "../../../kernel/policy.js";
import { shouldAutoArbitrateRound, stepReviewLoop } from "../../../kernel/review-loop.js";
import { collectUniqueMatchedPaths, type RiskChangeType } from "../../../kernel/risk.js";
import { advisoryRubricIds, enforcePlanRubricSeverityCap, resolveEffectiveRubrics } from "../../../kernel/rubrics.js";
import { formatWorkerTerminalTitle } from "../../../kernel/worktree-badge.js";
import { acquireWorktreeBadge, settleWorktreeBadge } from "../worktree-badge-service.js";
import { filterGeneratedUnifiedDiff } from "../../../kernel/roles.js";
import type { CommitStatusState, ForgePort } from "../../../ports/forge.js";
import type { OrcaPort } from "../../../ports/orca.js";
import type { CaseRecord, FindingRecord, RoundRecord, RoundTrigger } from "../../../ports/store.js";
import { isRenamedWorktreeLineage, runPinnedDiff } from "../../shared/clean-sync.js";
import { inspectPlanGate, hasPlanReceipt, heldPlanAnswer, ownerRequired, planStillHolds, PLAN_RECOVERY, PLAN_UNAVAILABLE } from "../../shared/plan-evidence.js";
import { caseProject, collectPlanHistory } from "../../shared/plan-history.js";
import { caseRoundDir, judgedUnderRules, judgedUnderScope, planConfirmationOn, readPlanRules, readPlanSnapshot, readProjectScope, scopeBasis, scopeProblem, type ProjectScope } from "../../shared/project-scope.js";
import { syncAndResolveDelegation, syncPresenceMirror } from "../../shared/delegation-state.js";
import { boolFlag, okOutput, stringFlag, type ParsedArgs } from "../args.js";
import type { CliRuntimeContext } from "../context.js";
import { ORCA_TERMINAL_REQUIRED_MSG } from "../text-format.js";
import { checkGateInitiationWithDb } from "./guidance-cmd.js";
import type { ReviewRecovery } from "./review-recovery.js";
import { arbitrationPublishNote, trackingLine, failOracle, reviewProgress } from "./review-output.js";
import {
  closeCaseTerminals, countDecidedArbitrations, discoverAvailableModels, hashPromptTemplate, isWorkerHandleAlive, isWorktreeTampered, loadPolicyForRef, loadPromptTemplate,
  makeCaseRecord, mergeFindings, parseTimeoutFlag, PAUSED, resolveAuthor, resolveModelCatalogStateDir, resolveOrcaPort, resolveReviewBaseDetails, runWorkerSessionLoop,
  stopRecoveredInterruptedWorkers, teardownAndDrainWorker, teardownWorker, tryResolveRepoContext, tryResolveRepoRoot, withV1Store, type WorkerPick,
  writeCommitStatusSafe, type ForgeStatusWriteSummary,
} from "./review-helpers.js";

const fileHolds = (path: string, text: string): boolean => { try { return readFileSync(path, "utf8") === text; } catch { return false; } };
const sameBlockers = (open: readonly string[], stored: readonly FindingRecord[]): boolean => {
  const ids = stored.filter((f) => f.severity === "blocker").map((f) => f.findingId);
  return ids.length === open.length && open.every((id) => ids.includes(id));
};
const PLAN_REUSE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const loadOracleTemplate = (repoRoot: string, name: "oracle-plan.md" | "oracle-decide.md" | "oracle-arbitrate.md", scope?: ProjectScope): string =>
  loadPromptTemplate(repoRoot, name, `# OwlGate Oracle (${name})\nStay read-only, write valid JSON to conclusion_path, and run worker_done without stating a verdict.`, scope);

function sameFamilySuffix(oracleMode: string, pick: { readonly family: string; readonly model: string; readonly crossFamily: boolean | null }, style: "arbitrate" | "reason" | "tag"): string {
  if (oracleMode !== "prefer_cross" || pick.crossFamily !== false) return "";
  const unk = pick.family === "unknown";
  if (style === "tag") return unk ? ` [unknown family ${pick.model}]` : ` [same-family ${pick.model}]`;
  if (style === "arbitrate") return unk ? ` (could not verify cross-family; using unknown family ${pick.model})` : ` (no cross-family model available; using same-family ${pick.model})`;
  return unk ? ` (no cross-family model available; using unknown family ${pick.model})` : ` (no cross-family model available; using same-family ${pick.model})`;
}

const toPriorPlan = (f: FindingRecord): PriorPlanFindingContext => ({ id: f.findingId, severity: f.severity, section: f.file, claim: f.claim, acceptanceCriteria: f.acceptanceCriteria ?? null });

function collectPriorPlanHashes(store: SqliteV1Store, priorCase: CaseRecord): ReadonlySet<string> {
  const hashes = new Set<string>(priorCase.planHash ? [priorCase.planHash] : []);
  for (const r of store.listRounds(priorCase.caseId)) {
    const ph = decodeRoundOutcome(r.result)?.planHash;
    if (ph) hashes.add(ph);
  }
  return hashes;
}

/** At least this share of the words in the changed sections must survive before a rework can count as the same plan. Real reworks keep 80% or more. */
const MIN_REWORK_WORDS_KEPT = 0.5;
const SAME_PLAN_REQUIRED = 'a re-review must state "same_plan": true only if the goal, beneficiaries, actor, external effects and long-term duties are unchanged from the previous version, otherwise false';
const BASIS_CHANGED = "The project scope, the plan rules, the remote, the branch or the judged commit changed while Oracle was running. Its verdict was not recorded. Run the same command again.";
const PLAN_FILE_CHANGED = "The plan file changed while Oracle was running. Oracle read the earlier text, so its approval was not recorded. Run the same command again to have the current text judged.";
const REOPEN_REASON_REQUIRED = 'an earlier stop is linked to this plan, so "reopen_reason" must say which condition changed, which fact was wrong or how this approach differs';
const OWNER_DECISION_NOTICE = "This plan quotes an owner decision. OwlGate checked its text, not its validity. Before you act or write outside the repository, confirm that it is still in force and covers this object and action. If you cannot, stop and ask the owner.";

const stopText = (summary: string | null, revisitWhen: string | null): string =>
  `Stopped: ${summary ?? "no reason recorded"}\nLook again when: ${revisitWhen ?? "not recorded"}\nNext: do not implement or resubmit this plan. Report the reason and the condition.`;

const CASE_CHANGED = "This case was replaced while Oracle was running. Its result was not recorded.";

type OracleDispatchResult =
  | { readonly ok: true; readonly recoveredFrom?: string; readonly running: CaseRecord; readonly conclusion: OracleConclusion; readonly terminalHandle: string; readonly sessionId: string | null; readonly roundRecord: RoundRecord }
  | { readonly ok: false; readonly exitCode: number; readonly code: string; readonly message: string; readonly busyCase?: string };

async function dispatchOracleSession(input: {
  readonly orca: OrcaPort; readonly store: SqliteV1Store; readonly repoRoot: string; readonly stateDir: string;
  readonly caseRecord: CaseRecord; readonly round?: number; readonly restoreOnFailure?: { readonly status: CaseRecord["status"]; readonly round: number };
  readonly trigger: RoundTrigger; readonly reason: string; readonly pick: WorkerPick; readonly headSha: string | null;
  readonly checkTamper: boolean; readonly fromTerminal: string | undefined; readonly cliVersion?: string | null;
  readonly promptHash?: string | null; readonly timeoutMinutes: number; readonly pollIntervalMs: number;
  readonly isFakeOrca?: boolean;
  readonly progress?: (line: string) => void;
  readonly requireSamePlan?: boolean;
  readonly linkedStops?: readonly string[];
  readonly openBlockers?: readonly PriorPlanFindingContext[];
  readonly validationContext: OracleValidationContext; readonly hydrateRaw?: (raw: unknown) => unknown;
  readonly recovery?: ReviewRecovery;
  /** The case as it was when this round was prepared. */
  readonly observed?: CaseRecord;
  /** Runs once this process owns the round, before a worker starts. */
  readonly onOwned?: () => void;
  readonly renderSpec: (conclusionPath: string, retryErrors?: readonly string[]) => string;
}): Promise<OracleDispatchResult> {
  const round = input.round ?? input.caseRecord.round ?? 1, startedAt = new Date().toISOString();
  const running: CaseRecord = { ...input.caseRecord, status: "running", round, updatedAt: startedAt };
  const persistFail = (status: CaseRecord["status"], endIso: string, record?: RoundRecord) => {
    const restore = status === "human" ? undefined : input.restoreOnFailure;
    return input.store.commitCase({
      expected: running, ...(record ? { round: record } : {}),
      next: { ...input.caseRecord, status: restore?.status ?? status, round: restore?.round ?? round, updatedAt: endIso },
    });
  };
  let corrections = 0;
  const validateConclusion = (parsed: unknown) => {
    const checked = validateOracleConclusionSemantics(input.hydrateRaw ? input.hydrateRaw(parsed) : parsed, input.validationContext);
    const unanswered = checked.ok && checked.conclusion.result === "APPROVE" && checked.conclusion.same_plan !== false ? omittedBlockers(checked.conclusion, input.openBlockers ?? []) : [];
    const missing = !checked.ok || corrections > 0 ? [] : [
      ...(unanswered.length ? [`an approval must answer every prior open blocker, but ${unanswered.map((b) => b.id).join(", ")} is missing: list it in "resolved_prior_ids" if the plan resolves it, otherwise return "REVISE" and repeat it`] : []),
      ...(input.requireSamePlan && typeof checked.conclusion.same_plan !== "boolean" ? [SAME_PLAN_REQUIRED] : []),
      ...(input.linkedStops?.length && ["APPROVE", "REVISE"].includes(checked.conclusion.result) && !nonEmptyString(checked.conclusion.reopen_reason) ? [REOPEN_REASON_REQUIRED] : []),
    ];
    if (checked.ok && missing.length === 0) return checked;
    corrections += 1;
    return checked.ok ? { ok: false as const, errors: missing } : checked;
  };
  const stage = input.caseRecord.kind === "arbitrate" ? "arbitrate" : input.caseRecord.kind === "decide" ? "decide" : "plan";
  const workerTitle = formatWorkerTerminalTitle(stage, round);
  input.progress?.(`Oracle ${stage} round ${round} · ${input.pick.agent}/${input.pick.model}`);
  input.progress?.(trackingLine(input.caseRecord.caseId));
  const busyCase = input.store.beginRunningCase(running, { agent: input.pick.agent, observed: input.observed ?? null });
  if (busyCase && input.store.getCase(busyCase)?.status !== "running") return { ok: false, busyCase, exitCode: 2, code: "CASE_CHANGED", message: "Another run changed this case meanwhile. Oracle was not started. Run the same command again." };
  if (busyCase) return { ok: false, busyCase, exitCode: 2, code: "PLAN_IN_PROGRESS",
    message: `This plan is already running. Inspect owlgate why ${busyCase} before retrying.` };
  await acquireWorktreeBadge(input.store, input.orca, {
    repoRoot: input.repoRoot, worktreePath: input.caseRecord.worktreePath, caseId: input.caseRecord.caseId,
    stage, round, timeoutMinutes: input.timeoutMinutes,
  }).catch(() => {});

  let badgeHandled = false;
  const settleBadge = async (outcome: "clear" | "human") => {
    badgeHandled = true;
    await settleWorktreeBadge(input.store, input.orca, {
      repoRoot: input.repoRoot, worktreePath: input.caseRecord.worktreePath, caseId: input.caseRecord.caseId, outcome, round,
    }).catch(() => {});
  };
  try {
    input.onOwned?.();
    const session = await runWorkerSessionLoop<OracleConclusion>({
      orca: input.orca, startWorker: async (req) => await input.orca.workerStart(req), store: input.store,
      repoRoot: input.repoRoot, roundDir: join(input.stateDir, "cases", input.caseRecord.caseId, `round-${round}`),
      caseId: input.caseRecord.caseId, round, headSha: input.headSha, trigger: input.trigger, ruleIndex: null,
      reason: input.reason, pick: input.pick, cliVersion: input.cliVersion ?? null, promptHash: input.promptHash ?? null,
      startedAt, fromTerminal: input.fromTerminal, checkTamper: input.checkTamper, timeoutMinutes: input.timeoutMinutes,
      pollIntervalMs: input.pollIntervalMs, retrySeedPrefix: `${input.caseRecord.caseId}:${round}:${randomUUID().slice(0, 8)}`,
      workerTitle, workerLabel: "Oracle", ...(input.progress ? { progress: input.progress } : {}), keepOpen: true,
      missingConclusionError: (p) => `Oracle conclusion file missing at ${p}`,
      invalidJsonError: (msg) => `Invalid JSON in Oracle conclusion: ${msg}`,
      renderSpec: input.renderSpec, ...(input.recovery ? { recovery: input.recovery } : {}),
      validateConclusion,
      canRetryInvalid: (retryCount) => retryCount < 1,
    });

    const endIso = new Date().toISOString();
    if (!session.ok) {
      const timeout = { status: "error" as const, exitCode: 10, code: "ORACLE_TIMEOUT", message: `Oracle timed out after ${input.timeoutMinutes}m.` };
      if (session.kind === "dispatch_failed" || session.kind === "budget_exhausted" || session.kind === "paused") {
        persistFail("error", endIso);
        await settleBadge("clear");
        return session.kind === "paused" ? { ok: false, exitCode: 2, code: "PAUSED", message: PAUSED } : session.kind === "budget_exhausted" ? { ok: false, exitCode: 10, code: timeout.code, message: timeout.message }
          : { ok: false, exitCode: 10, code: "ORCA_DISPATCH_FAILED", message: session.errorMessage ?? `Failed to start Oracle worker (${session.notes.join("; ")})` };
      }
      const fail = {
        worker_failed: { status: "error" as const, exitCode: 10, code: "ORCA_WORKER_FAILED", message: session.kind === "worker_failed" ? `Oracle ${session.failure} in Orca.` : "" },
        tampered: { status: "tampered" as const, exitCode: 5, code: "WORKTREE_TAMPERED", message: "Worktree changed during Oracle run." },
        timeout,
        question: { status: "human" as const, exitCode: 3, code: "ORACLE_QUESTION", message: `Oracle asked a question requiring human input: ${session.kind === "question" ? session.questionBody : ""}` },
        invalid: { status: "human" as const, exitCode: 3, code: "INVALID_ORACLE_CONCLUSION", message: `Oracle conclusion invalid after retry: ${session.kind === "invalid" ? session.errors.join("; ") : ""}` },
      }[session.kind];
      const owned = persistFail(fail.status, endIso, { ...session.roundRecord, endedAt: endIso,
        ...(session.kind === "question" || session.kind === "invalid"
          ? { result: encodeRoundResult({ attention: session.kind === "question" ? "reviewer_question" : "invalid_conclusion", summary: fail.message, ...(input.linkedStops?.length ? { linked_stops: input.linkedStops } : {}) }) }
          : { reason: `${session.roundRecord.reason} [${fail.message}]` }) });
      if (!owned) input.store.closeRound(session.roundRecord, " [superseded]");
      await settleBadge(fail.status === "human" ? "human" : "clear");
      await teardownAndDrainWorker(input.orca, {
        dispatchIds: session.ownedDispatchIds, activeDispatchId: session.dispatchId, terminalHandle: session.terminalHandle,
        settled: session.kind === "invalid" || session.kind === "worker_failed", runId: session.runId, fromTerminal: input.fromTerminal,
        ownedDispatchIds: session.ownedDispatchIds, pollIntervalMs: input.pollIntervalMs,
      });
      return { ok: false, exitCode: fail.exitCode, code: fail.code, message: fail.message };
    }

    const completedRound: RoundRecord = { ...session.roundRecord, result: encodeRoundResult(session.conclusion), endedAt: endIso };
    const owned = input.store.commitCase({ expected: running, next: running, round: completedRound });
    if (!session.recoveredFrom) await teardownWorker(input.orca, { dispatchIds: session.ownedDispatchIds, terminalHandle: session.terminalHandle, settled: true });
    if (!owned) {
      input.store.closeRound(completedRound, " [superseded]");
      return { ok: false, exitCode: 2, code: "CASE_CHANGED", message: CASE_CHANGED };
    }
    badgeHandled = true;
    return { ok: true, running, ...(session.recoveredFrom ? { recoveredFrom: session.recoveredFrom } : {}), conclusion: session.conclusion, terminalHandle: session.terminalHandle, sessionId: session.sessionId, roundRecord: completedRound };
  } finally {
    if (!badgeHandled) await settleBadge("clear");
  }
}

export interface ArbitrationRunResult {
  readonly exitCode: number; readonly oracleCaseId: string; readonly reviewCaseId: string;
  readonly outcome: "pass_by_arbitration" | "block" | "escalate_human" | "error";
  readonly rulings: readonly { readonly finding_id: string; readonly ruling: "upheld" | "overruled"; readonly reason: string }[];
  readonly arbitrationsCount: number;
  readonly model?: { readonly agent: string; readonly model: string; readonly family: string; readonly crossFamily: boolean | null };
  readonly message: string;
  readonly forgeStatus?: ForgeStatusWriteSummary;
}

export async function runOracleArbitration(input: {
  readonly reviewCaseId: string; readonly repoRoot: string; readonly trigger: RoundTrigger; readonly store: SqliteV1Store;
  readonly orca: OrcaPort; readonly forge: ForgePort; readonly isFakeOrca: boolean; readonly fromTerminal: string | undefined;
  readonly stateDir: string; readonly authorFamily?: string | null; readonly cliVersion?: string | null;
  readonly env?: NodeJS.ProcessEnv; readonly timeoutMinutes?: number; readonly pollIntervalMs?: number;
  readonly progress?: (line: string) => void;
}): Promise<ArbitrationRunResult> {
  const arbErr = (exitCode: number, message: string, reviewCaseId = input.reviewCaseId, oracleCaseId = "", arbitrationsCount = 0): ArbitrationRunResult =>
    ({ exitCode, oracleCaseId, reviewCaseId, outcome: "error", rulings: [], arbitrationsCount, message });

  const isPaused = () => input.store.getSetting("paused") === "1";
  if (isPaused()) return arbErr(2, PAUSED);
  const reviewCase = input.store.getCase(input.reviewCaseId);
  if (!reviewCase) return arbErr(2, `Review case "${input.reviewCaseId}" not found.`);
  if (reviewCase.branch) {
    const latest = input.store.findLatestCase({ role: "reviewer", kind: "review", repo: reviewCase.repo, branch: reviewCase.branch });
    if (latest && latest.caseId !== reviewCase.caseId) return arbErr(2, `Review case "${reviewCase.caseId}" has been superseded by "${latest.caseId}".`, reviewCase.caseId);
  }

  const checkPlan = () => {
    if (!reviewCase.lastReviewedSha) return null;
    if (!judgedUnderScope(input, input.store.getRound(reviewCase.caseId, reviewCase.round), readProjectScope(input.repoRoot))) {
      return arbErr(2, "The project scope changed after this review. Run `owlgate review` again; a ruling on the old findings would not apply.");
    }
    const gate = inspectPlanGate(input.repoRoot, reviewCase.lastReviewedSha);
    if (gate.kind === "unknown") return arbErr(2, PLAN_UNAVAILABLE);
    if (gate.kind === "owner") return arbErr(3, ownerRequired(gate));
    if (gate.kind === "required" && !hasPlanReceipt({ repoRoot: input.repoRoot, stateDir: input.stateDir, ...(input.env ? { env: input.env } : {}),
      repo: reviewCase.repo, branch: reviewCase.branch ?? "" }, input.store, gate, reviewCase)) return arbErr(2, PLAN_RECOVERY);
    return null;
  };
  const error = checkPlan();
  if (error) return error;
  const openFindings = input.store.listFindings(reviewCase.caseId).filter((f) => (f.status === "open" || f.status === "upheld") && f.severity === "blocker");
  // Arbitration can run for many minutes. A newer round, pass or skip owns the case from then on.
  let expected = reviewCase;
  const settleReviewCase = (status: CaseRecord["status"], updatedAt: string, findings: readonly FindingRecord[] = []) => {
    const next = { ...reviewCase, status, updatedAt };
    if (!input.store.commitCase({ expected, next, findings })) return false;
    expected = next;
    return true;
  };
  const changed = (oracleCaseId = "") => arbErr(2, `Review case "${reviewCase.caseId}" changed during arbitration. The ruling was not applied.`, reviewCase.caseId, oracleCaseId);
  const setStatus = async (state: CommitStatusState, text: string): Promise<ForgeStatusWriteSummary | undefined> => {
    if (!reviewCase.lastReviewedSha || !input.store.isCaseUnchanged(expected)) return undefined;
    if (state === "success" && isPaused()) return { written: false, kind: input.forge.kind, state, message: "OwlGate is paused." };
    return writeCommitStatusSafe(input.forge, reviewCase.lastReviewedSha, state, formatReviewStatusDescription(text, reviewCase.caseId));
  };

  if (openFindings.length === 0) {
    let forgeStatus: ForgeStatusWriteSummary | undefined;
    if (reviewCase.status === "block") {
      if (!settleReviewCase("pass", new Date().toISOString())) return changed();
      await closeCaseTerminals(input.store, input.orca, reviewCase.caseId);
      forgeStatus = await setStatus("success", "No open blockers remaining; review passed");
    }
    return { ...(forgeStatus ? { forgeStatus } : {}), exitCode: 0, oracleCaseId: "", reviewCaseId: reviewCase.caseId, outcome: "pass_by_arbitration", rulings: [], arbitrationsCount: 0, message: "No open blocking findings remaining." };
  }

  const loadedPolicy = loadPolicy(input.repoRoot, input.env ? { env: input.env } : undefined);
  if (!loadedPolicy.ok) {
    await setStatus("error", "Oracle arbitration failed to load policy");
    return arbErr(2, loadedPolicy.error, reviewCase.caseId);
  }
  if (!input.isFakeOrca && !input.fromTerminal) {
    await setStatus("error", "Missing Orca terminal or chat session context; arbitration failed");
    return arbErr(2, ORCA_TERMINAL_REQUIRED_MSG, reviewCase.caseId);
  }
  input.progress?.("Selecting Oracle model");
  const discovery = await discoverAvailableModels(input.orca, { stateDir: input.stateDir, supportedOnly: !input.isFakeOrca });
  const pick = pickOracleModel(loadedPolicy.policy, discovery.available, {
    authorFamily: input.authorFamily ?? null, avoidFamily: input.store.listRounds(reviewCase.caseId).at(-1)?.family ?? null,
    unavailableAgents: discovery.unavailableAgents,
  });
  if (!pick) {
    const unavailNote = formatUnavailableCandidatesNote(
      loadedPolicy.policy.roles.oracle, discovery.unavailableAgents,
      resolveCrossFamilyConfig(loadedPolicy.policy).oracle === "require_cross" ? input.authorFamily : null,
    );
    await setStatus("error", "No available Oracle model; arbitration failed");
    return arbErr(4, `No available model matches \`roles.oracle\` candidates.${unavailNote ? ` (${unavailNote})` : ""}`, reviewCase.caseId);
  }
  if (pick.catalogNote) input.progress?.(pick.catalogNote);

  const priorArbs = countDecidedArbitrations(input.store, reviewCase.repo, reviewCase.caseId);
  const oracleCaseId = `arb-${randomUUID().slice(0, 8)}`;
  const oracleCase = makeCaseRecord({
    caseId: oracleCaseId, role: "oracle", kind: "arbitrate", repo: reviewCase.repo, branch: reviewCase.branch,
    worktreePath: normalizeWorktreePath(input.repoRoot), status: "running", round: 1,
    baseSha: reviewCase.baseSha, lastReviewedSha: reviewCase.lastReviewedSha, planPath: reviewCase.caseId,
  });

  let diffExcerpt: string | null = null;
  if (reviewCase.baseSha && reviewCase.lastReviewedSha) {
    const basePol = loadPolicyForRef(input.repoRoot, reviewCase.baseSha, input.env ? { env: input.env } : undefined);
    const trustedGeneratedPaths = basePol.ok ? resolveReviewConfig(basePol.policy).generated_paths : [];
    const glob = trustedGeneratedPaths.length > 0 ? new PicomatchGlobMatcher() : undefined;
    try { diffExcerpt = filterGeneratedUnifiedDiff(runPinnedDiff(input.repoRoot, reviewCase.baseSha, reviewCase.lastReviewedSha), trustedGeneratedPaths, glob); } catch {}
  }
  const template = loadOracleTemplate(input.repoRoot, "oracle-arbitrate.md"), reviewCfg = resolveReviewConfig(loadedPolicy.policy);
  const sameFam = sameFamilySuffix(resolveCrossFamilyConfig(loadedPolicy.policy).oracle, pick, "arbitrate");
  const pickNotes = formatPickNotes(pick);
  const quotaSuffix = pickNotes ? ` (${pickNotes})` : "";
  const dispatched = await dispatchOracleSession({
    orca: input.orca, store: input.store, repoRoot: input.repoRoot, stateDir: input.stateDir, caseRecord: oracleCase,
    trigger: input.trigger, reason: `Oracle arbitration for ${reviewCase.caseId}${sameFam}${quotaSuffix}`, pick,
    headSha: reviewCase.lastReviewedSha, checkTamper: false, fromTerminal: input.fromTerminal, cliVersion: input.cliVersion ?? null,
    promptHash: hashPromptTemplate(template), timeoutMinutes: input.timeoutMinutes ?? reviewCfg.timeout_minutes,
    pollIntervalMs: input.pollIntervalMs ?? 2_000, isFakeOrca: input.isFakeOrca,
    ...(input.progress ? { progress: input.progress } : {}),
    validationContext: { kind: "arbitrate", openFindingIds: openFindings.map((f) => f.findingId) },
    renderSpec: (conclusionPath, retryErrors) => buildOracleArbitrateSpec({
      template, oracleCaseId, reviewCaseId: reviewCase.caseId, baseSha: reviewCase.baseSha, headSha: reviewCase.lastReviewedSha,
      findings: openFindings.map((f) => ({ id: f.findingId, severity: f.severity, file: f.file, line: f.line, claim: f.claim, dispute: f.dispute })),
      diffExcerpt, conclusionPath, ...(retryErrors ? { retryErrors } : {}),
    }),
  });
  if (!dispatched.ok) {
    if (dispatched.code === "ORACLE_QUESTION" || dispatched.code === "INVALID_ORACLE_CONCLUSION") {
      await setStatus("pending", "Oracle arbitration requires human input");
    } else {
      await setStatus("error", `Oracle arbitration failed (${dispatched.code})`);
    }
    return arbErr(dispatched.exitCode, dispatched.message, reviewCase.caseId, oracleCaseId, priorArbs);
  }

  const stale = checkPlan();
  const settleOracleCase = (status: CaseRecord["status"], updatedAt: string) =>
    input.store.commitCase({ expected: dispatched.running, next: { ...oracleCase, status, updatedAt } });
  if (stale) {
    settleOracleCase("error", new Date().toISOString());
    await setStatus("error", "Plan evidence changed during arbitration");
    return stale;
  }
  const abandon = async () => {
    settleOracleCase("error", new Date().toISOString());
    await settleWorktreeBadge(input.store, input.orca, {
      repoRoot: input.repoRoot, worktreePath: oracleCase.worktreePath, caseId: oracleCaseId, outcome: "clear", round: 1,
    }).catch(() => {});
    return changed(oracleCaseId);
  };
  const rulings = dispatched.conclusion.rulings ?? [];
  const ruled = rulings.flatMap((r) => { const prev = input.store.getFinding(reviewCase.caseId, r.finding_id); return prev ? [{ ...prev, status: r.ruling, rulingReason: r.reason }] : []; });
  const step = stepReviewLoop({
    caseId: reviewCase.caseId, repo: reviewCase.repo, branch: reviewCase.branch ?? "",
    worktreePath: normalizeWorktreePath(reviewCase.worktreePath), round: reviewCase.round,
    lastReviewedSha: reviewCase.lastReviewedSha, lastVerdict: "BLOCK",
    openFindings: openFindings.map((f) => ({ id: f.findingId, severity: f.severity, file: f.file, line: f.line, claim: f.claim, status: f.status })),
    reviewer: null, arbitrations: priorArbs,
  }, { type: "arbitration_ruled", rulings: rulings.map((r) => ({ findingId: r.finding_id, ruling: r.ruling, reason: r.reason })) }, {
    arbitrateAfter: reviewCfg.arbitrate_after, maxRounds: reviewCfg.max_rounds, rotateAfterRounds: reviewCfg.rotate_after_rounds, rotateAfterTokens: reviewCfg.rotate_after_tokens,
  });
  const endIso = new Date().toISOString();
  const spec = step.action.kind === "pass_by_arbitration"
    ? { status: "pass" as const, close: true, forge: "success" as const, desc: "Passed via Oracle arbitration", exitCode: 0, outcome: "pass_by_arbitration" as const, message: `Passed via Oracle arbitration (${oracleCaseId})${sameFam}` }
    : step.action.kind === "escalate_human"
      ? { status: "human" as const, close: true, forge: "failure" as const, desc: "Findings still upheld after second arbitration; escalating to human", exitCode: 3, outcome: "escalate_human" as const, message: `${step.action.reason}${sameFam}` }
      : { status: "block" as const, close: true, forge: "failure" as const, desc: "Oracle arbitration upheld findings", exitCode: 1, outcome: "block" as const, message: `Oracle arbitration upheld ${step.nextState.openFindings.length} finding(s) (${oracleCaseId}).${sameFam}` };

  if (!settleReviewCase(spec.status, endIso, ruled)) return abandon();
  settleOracleCase("decided", endIso);
  await settleWorktreeBadge(input.store, input.orca, {
    repoRoot: input.repoRoot, worktreePath: oracleCase.worktreePath,
    caseId: spec.status === "human" ? reviewCase.caseId : oracleCaseId,
    outcome: spec.status === "human" ? "human" : "clear", round: reviewCase.round,
  }).catch(() => {});
  if (spec.close) await closeCaseTerminals(input.store, input.orca, reviewCase.caseId);
  const forgeStatus = await setStatus(spec.forge, spec.desc);
  return {
    ...(forgeStatus ? { forgeStatus } : {}), exitCode: spec.exitCode, oracleCaseId, reviewCaseId: reviewCase.caseId, outcome: spec.outcome, rulings,
    arbitrationsCount: step.nextState.arbitrations,
    model: { agent: pick.agent, model: pick.model, family: pick.family, crossFamily: pick.crossFamily }, message: spec.message,
  };
}

const VALID_CHANGE_TYPES = new Set<RiskChangeType>(["schema_change", "data_deletion", "external_send", "secret_file", "gate_relaxation", "regular"]);

type ParsedOptionsResult =
  | {
    readonly ok: true;
    readonly question: string; readonly context?: string; readonly options: readonly DecisionOptionInput[];
    readonly affectedPaths: readonly string[]; readonly commands: readonly string[]; readonly changeTypes: readonly RiskChangeType[];
  }
  | { readonly ok: false; readonly code: string; readonly error: string };

function parseStrictStringArrayField(obj: Record<string, unknown>, field: string): { readonly ok: true; readonly values: readonly string[] } | { readonly ok: false; readonly error: string } {
  const raw = obj[field];
  if (raw === undefined) return { ok: true, values: [] };
  if (!Array.isArray(raw)) {
    return { ok: false, error: `Field \`${field}\` must be a YAML list of non-empty strings (got ${typeof raw}).` };
  }
  const out: string[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    const item = raw[i];
    if (typeof item !== "string" || !item.trim()) {
      return { ok: false, error: `Field \`${field}[${i}]\` must be a non-empty string.` };
    }
    out.push(item.trim());
  }
  return { ok: true, values: out };
}

function parseOptionsFile(filePath: string): ParsedOptionsResult {
  let parsed: unknown;
  try {
    parsed = parseYaml(readFileSync(filePath, "utf8")) as unknown;
  } catch (err) {
    return { ok: false, code: "INVALID_OPTIONS_FILE", error: `Failed to parse YAML options file: ${err instanceof Error ? err.message : String(err)}` };
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { ok: false, code: "INVALID_OPTIONS_FILE", error: "Options file must be a YAML mapping." };
  }
  const obj = parsed as Record<string, unknown>;
  if (!Array.isArray(obj["options"])) {
    return { ok: false, code: "INSUFFICIENT_OPTIONS", error: "Oracle L1 decide requires at least 2 distinct options with non-empty `id`." };
  }
  const options: DecisionOptionInput[] = [], seen = new Set<string>();
  for (const item of obj["options"]) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const o = item as Record<string, unknown>, id = typeof o["id"] === "string" ? o["id"].trim() : "";
    if (!id || seen.has(id)) continue;
    seen.add(id);
    options.push({ id, ...(typeof o["label"] === "string" ? { label: o["label"] } : {}), ...(typeof o["description"] === "string" ? { description: o["description"] } : {}) });
  }
  if (options.length < 2) {
    return { ok: false, code: "INSUFFICIENT_OPTIONS", error: "Oracle L1 decide requires at least 2 distinct options with non-empty `id`." };
  }
  const rawPaths = parseStrictStringArrayField(obj, "affected_paths");
  if (!rawPaths.ok) return { ok: false, code: "INVALID_OPTIONS_METADATA", error: rawPaths.error };
  const affectedPaths: string[] = [];
  for (const p of rawPaths.values) {
    const canon = canonicalizeRepoRelativePath(p);
    if (!canon.ok) return { ok: false, code: "INVALID_OPTIONS_METADATA", error: `Invalid \`affected_paths\` entry: ${canon.reason}` };
    affectedPaths.push(canon.path);
  }
  const rawCommands = parseStrictStringArrayField(obj, "commands");
  if (!rawCommands.ok) return { ok: false, code: "INVALID_OPTIONS_METADATA", error: rawCommands.error };
  const rawTypes = parseStrictStringArrayField(obj, "change_types");
  if (!rawTypes.ok) return { ok: false, code: "INVALID_OPTIONS_METADATA", error: rawTypes.error };
  const changeTypes: RiskChangeType[] = [];
  for (const ct of rawTypes.values) {
    if (!VALID_CHANGE_TYPES.has(ct as RiskChangeType)) {
      return { ok: false, code: "INVALID_OPTIONS_METADATA", error: `Invalid \`change_types\` entry "${ct}". Expected one of: ${[...VALID_CHANGE_TYPES].join(", ")}.` };
    }
    changeTypes.push(ct as RiskChangeType);
  }
  const rawQ = typeof obj["question"] === "string" ? obj["question"].trim() : "", rawC = typeof obj["context"] === "string" ? obj["context"].trim() : "";
  return { ok: true, question: rawQ || "Select the best reversible option", ...(rawC ? { context: rawC } : {}), options, affectedPaths, commands: rawCommands.values, changeTypes };
}

async function prepareOracleDispatch(
  command: string, store: SqliteV1Store | null, repoRoot: string, ctx: CliRuntimeContext, orca: OrcaPort,
  isFake: boolean, explicitFrom: string | undefined, fromTerminal: string | undefined, progress?: (line: string) => void,
): Promise<
  | { readonly ok: true; readonly policy: OwlGatePolicy; readonly pick: NonNullable<ReturnType<typeof pickOracleModel>>; readonly oracleMode: ReturnType<typeof resolveCrossFamilyConfig>["oracle"] }
  | { readonly ok: false; readonly result: ReturnType<typeof failOracle> }
> {
  const err = (code: string, msg: string, ec = 2) => ({ ok: false as const, result: failOracle(command, code, msg, ec) });
  if (store?.getSetting("paused") === "1") return err("PAUSED", PAUSED);
  const loaded = loadPolicy(repoRoot, ctx.env ? { env: ctx.env } : undefined);
  if (!loaded.ok) return err("POLICY_CONFIG_ERROR", loaded.error);
  if (!isFake && !fromTerminal) return err("NO_ORCA_TERMINAL", ORCA_TERMINAL_REQUIRED_MSG);
  progress?.("Selecting Oracle model");
  const [discovery, { authorFamily }] = await Promise.all([
    discoverAvailableModels(orca, { stateDir: resolveModelCatalogStateDir(ctx), supportedOnly: !isFake }),
    resolveAuthor({ ...ctx, orca }, explicitFrom),
  ]);
  const pick = pickOracleModel(loaded.policy, discovery.available, { authorFamily, unavailableAgents: discovery.unavailableAgents });
  if (!pick) {
    const unavailNote = formatUnavailableCandidatesNote(
      loaded.policy.roles.oracle, discovery.unavailableAgents,
      resolveCrossFamilyConfig(loaded.policy).oracle === "require_cross" ? authorFamily : null,
    );
    return err("NO_AVAILABLE_MODEL", `No available model matches \`roles.oracle\`.${unavailNote ? ` (${unavailNote})` : ""}`, 4);
  }
  if (pick.catalogNote) progress?.(pick.catalogNote);
  return { ok: true, policy: loaded.policy, pick, oracleMode: resolveCrossFamilyConfig(loaded.policy).oracle };
}

async function runManualArbitration(
  reviewCaseId: string, repoRoot: string, store: SqliteV1Store, orca: OrcaPort, isFake: boolean,
  ctx: CliRuntimeContext, explicitFrom: string | undefined, fromTerminal: string | undefined,
  timeoutOverride?: number, progress?: (line: string) => void,
) {
  const forge = ctx.forge ?? (await resolveRepoForgePort(repoRoot, undefined, { cacheDir: resolveV1StateDir(ctx) })).forge;
  const { authorFamily } = await resolveAuthor({ ...ctx, orca }, explicitFrom);
  return runOracleArbitration({
    reviewCaseId, repoRoot, trigger: "manual", store, orca, forge, isFakeOrca: isFake, fromTerminal,
    stateDir: resolveV1StateDir(ctx), authorFamily, cliVersion: ctx.cliVersion ?? null,
    ...(ctx.env ? { env: ctx.env } : {}), ...(timeoutOverride !== undefined ? { timeoutMinutes: timeoutOverride } : {}),
    ...(ctx.pollIntervalMs !== undefined ? { pollIntervalMs: ctx.pollIntervalMs } : {}),
    ...(progress ? { progress } : {}),
  });
}

export async function handleOracle(
  args: ParsedArgs, ctx: CliRuntimeContext,
): Promise<{ readonly exitCode: number; readonly output: CliOutput; readonly plainText?: string }> {
  const progress = reviewProgress(args.json ? undefined : (ctx.progress ?? ctx.reviewProgress));
  const gate = checkGateInitiationWithDb(ctx);
  if (!gate.allowed) return failOracle("oracle", "RECURSIVE_GATE_BLOCKED", gate.reason, 2);
  const [, sub, target] = args.positionals;
  const isKnownSub = sub === "plan" || sub === "decide" || sub === "arbitrate";
  const cmdName = isKnownSub ? `oracle ${sub}` : "oracle";
  const parsedTimeout = parseTimeoutFlag(args.flags.get("timeout"));
  if (!parsedTimeout.ok) return failOracle(cmdName, "INVALID_TIMEOUT", parsedTimeout.message, 2);
  if (!isKnownSub) return failOracle("oracle", "INVALID_SUBCOMMAND", `Unsupported oracle subcommand "${sub ?? ""}". Expected: plan | decide | arbitrate`, 2);
  if (sub === "plan" && !target) return failOracle("oracle plan", "MISSING_PLAN_FILE", "Usage: owlgate oracle plan <file>", 2);
  if (sub === "decide" && !target) return failOracle("oracle decide", "MISSING_OPTIONS_FILE", "Usage: owlgate oracle decide <options-file>", 2);
  if (sub === "arbitrate" && !target) return failOracle("oracle arbitrate", "MISSING_CASE_ID", "Usage: owlgate oracle arbitrate <case_id>", 2);
  progress(`Checking Oracle ${sub} prerequisites`);
  const repoCtx = tryResolveRepoContext(stringFlag(args.flags, "repo-root") ?? ctx.cwd);
  if (!repoCtx.ok) return failOracle(cmdName, "NOT_A_GIT_REPO", repoCtx.message, 2);
  const { repoRoot, worktreePath, repo, branch } = repoCtx;
  const dbPath = ctx.v1DbPath ?? defaultV1DbPath();
  let lazyStore = null as SqliteV1Store | null, storeRecovered = false;
  const recoveredOrphans: RecoveredInterruptedRound[] = [];
  const getStore = (recover = true): SqliteV1Store => {
    lazyStore ??= new SqliteV1Store(dbPath);
    if (recover && !storeRecovered) {
      recoveredOrphans.push(...lazyStore.recoverInterruptedCases());
      storeRecovered = true;
    }
    return lazyStore;
  };
  const { orca, isFake } = resolveOrcaPort(ctx, repoRoot), stateDir = resolveV1StateDir(ctx);
  const flushRecoveredOrphans = (): Promise<void> =>
    recoveredOrphans.length > 0 ? stopRecoveredInterruptedWorkers(orca, recoveredOrphans.splice(0)) : Promise.resolve();
  const explicitFrom = stringFlag(args.flags, "from"), fromTerminal = resolveOrcaCallerHandle(ctx.env ?? process.env, explicitFrom);
  const timeoutOverride = parsedTimeout.minutes;
  const pickFields = (p: NonNullable<ReturnType<typeof pickOracleModel>>) => ({
    agent: p.agent, model: p.model, effort: p.effort, family: p.family, crossFamily: p.crossFamily,
    ...(p.catalogNote ? { catalogNote: p.catalogNote } : {}),
    ...(p.quotaNote ? { quotaNote: p.quotaNote } : {}),
  });
  const resolveStageRubrics = (stage: "plan" | "decide", rules: { readonly policy: OwlGatePolicy; readonly ref: string | null }, round: number, glob = new PicomatchGlobMatcher()) => {
    const catalog = loadRubricCatalog({ repoRoot, repoMode: rules.ref ? "git_ref" : "none", gitRef: rules.ref, ...(ctx.env ? { env: ctx.env } : {}) });
    return resolveEffectiveRubrics({ policy: rules.policy, catalog: catalog.docs, role: "oracle", stage, round }, glob);
  };

  try {
    if (sub === "plan") {
      const planAbs = resolve(ctx.cwd, target!);
      if (!existsSync(planAbs)) return failOracle("oracle plan", "PLAN_NOT_FOUND", `Plan file not found: ${planAbs}`, 2);
      const planContent = readFileSync(planAbs, "utf8"), planHash = createHash("sha256").update(planContent).digest("hex");
      const authorNote = stringFlag(args.flags, "note")?.trim() || null, forcePlan = boolFlag(args.flags, "force");
      const normPlan = normalizeWorktreePath(planAbs), hasDb = existsSync(dbPath);
      let headSha: string | null = null;
      try { headSha = resolveHeadSha(repoRoot); } catch {}
      const roStore = hasDb ? getStore(isFake || Boolean(fromTerminal)) : null, projectSource = readProjectSource(repoRoot);
      const matchesPlan = (c: CaseRecord) => c.planPath !== null && normalizeWorktreePath(c.planPath) === normPlan && caseProject(repoRoot, projectSource, roStore!.listRounds(c.caseId)) !== "elsewhere";
      if (roStore?.getSetting("paused") === "1") return failOracle("oracle plan", "PAUSED", PAUSED, 2);
      const onBranch = roStore?.listCases({ role: "oracle", kind: "plan", repo, branch, worktreePath }).filter(matchesPlan) ?? [];
      const planCases = onBranch.length ? onBranch
        : roStore?.listCases({ role: "oracle", kind: "plan", repo, worktreePath }).filter((c) => matchesPlan(c) && isRenamedWorktreeLineage(repoRoot, c, headSha)) ?? [];
      const latestPlan = planCases[0] ?? null;

      const earlyPolicy = loadPolicy(repoRoot, ctx.env ? { env: ctx.env } : undefined);
      const confirmOn = earlyPolicy.ok && resolveOracleConfig(earlyPolicy.policy).confirm_plans;
      const scope = readProjectScope(repoRoot), rules = readPlanRules(repoRoot, scope, ctx.env), planRules = rules.key;
      if (!rules.ok) return failOracle("oracle plan", "POLICY_CONFIG_ERROR", rules.error, 2);
      const planWarnings = [...(scopeProblem(scope) ? [scopeProblem(scope)!] : []), ...(ownerDecisions(planContent) ? [OWNER_DECISION_NOTICE] : [])];
      const warn = { list: planWarnings.length ? planWarnings : undefined, text: planWarnings.map((w) => `Warning: ${w}\n`).join("") };
      const judged = latestPlan && roStore ? roStore.listRounds(latestPlan.caseId).flatMap((r) => {
        const outcome = decodeRoundOutcome(r.result);
        return isJudgedPlan(outcome) ? [{ record: r, outcome }] : [];
      }) : [];
      const last = judged.at(-1), latestOutcome = latestPlan && last?.record.round === latestPlan.round ? last.outcome : null;
      const lastSnapshot = latestPlan && last ? readPlanSnapshot(stateDir, latestPlan, last.record.round, last.outcome.planHash) : null;
      const planIdentity = { repo, repoRoot, branch, stateDir, ...(ctx.env ? { env: ctx.env } : {}) };
      const basisHolds = Boolean(last && lastSnapshot !== null && judgedUnderScope({ repoRoot, stateDir }, last.record, scope) && judgedUnderRules(last.outcome, rules));
      if (!forcePlan && !authorNote && latestPlan?.status === "approve" && latestPlan.planHash === planHash && earlyPolicy.ok &&
        planStillHolds(planIdentity, roStore!, latestPlan, headSha)) {
        const storedSummary = latestOutcome?.summary ?? null;
        return {
          ...okOutput("oracle plan", { caseId: latestPlan.caseId, round: latestPlan.round, result: "APPROVE", alreadyApproved: true, commitTrailer: `OwlGate-Plan: ${latestPlan.caseId}`, planPath: planAbs, planHash, summary: storedSummary }, warn.list),
          plainText: `APPROVE (${latestPlan.caseId}, already approved unchanged plan)\nOwlGate-Plan: ${latestPlan.caseId}${storedSummary ? `\nSummary: ${storedSummary}` : ""}\n${warn.text}`,
        };
      }

      if (!forcePlan && !authorNote && latestPlan?.status === "decided" && latestOutcome?.effectiveResult === "NO_CHANGE" && latestOutcome.projectSource && nonEmptyString(latestOutcome.summary) && nonEmptyString(latestOutcome.revisitWhen) && latestPlan.planHash === planHash &&
        latestPlan.lastReviewedSha === headSha && basisHolds && latestOutcome.planRules === planRules) {
        const { caseId, round } = latestPlan, { summary, revisitWhen } = latestOutcome;
        return {
          exitCode: 1, output: okOutput("oracle plan", { caseId, round, result: "NO_CHANGE", reused: true, planPath: planAbs, planHash, summary, revisitWhen }, warn.list).output,
          plainText: `NO_CHANGE (${caseId}, same plan and conditions as before)\n${stopText(summary, revisitWhen)}\n${warn.text}`,
        };
      }

      const answer = confirmOn && !forcePlan && latestPlan?.status === "human" && latestOutcome?.confirmPending && heldPlanAnswer(planIdentity, roStore!, latestPlan, headSha)
        ? confirmationState(lastSnapshot!, planContent, latestPlan) : "changed";
      if (answer === "confirmed" && latestPlan && latestOutcome && roStore) {
        const store = getStore(true), caseId = latestPlan.caseId, from = latestPlan.round, round = from + 1, now = new Date().toISOString();
        const roundDir = join(stateDir, "cases", caseId, `round-${round}`);
        mkdirSync(roundDir, { recursive: true });
        writeFileSync(join(roundDir, "plan-snapshot.md"), planContent, "utf8");
        const { softLanded, summary, findings } = latestOutcome, pendingRound = roStore.getRound(caseId, from)!;
        const confirmed = store.commitCase({ expected: latestPlan, next: { ...latestPlan, planHash, status: "approve", round, lastReviewedSha: headSha, updatedAt: now }, round: {
          ...pendingRound, round, headSha, startedAt: now, endedAt: now, reason: `Owner confirmed ${caseId}/r${from}`,
          orcaRunId: null, orcaTaskId: null, orcaDispatchId: null, terminalHandle: null, sessionId: null,
          result: encodeConfirmedPlan(pendingRound.result!, { planHash, from: `${caseId}/r${from}` }),
        } });
        if (!confirmed) return failOracle("oracle plan", "CASE_CHANGED", CASE_CHANGED, 2, { caseId });
        await settleWorktreeBadge(store, orca, { repoRoot, worktreePath, caseId, outcome: "clear", round }).catch(() => {});
        const advisoryWatchpointIds = softLanded ? (findings ?? []).filter((f) => f["severity"] === "blocker").map((f) => String(f["id"])) : [];
        return {
          ...okOutput("oracle plan", { caseId, round, result: "APPROVE", confirmed: true, confirmedFrom: `${caseId}/r${from}`, commitTrailer: `OwlGate-Plan: ${caseId}`, planPath: planAbs, planHash, summary, softLanded, advisoryWatchpointIds }, warn.list),
          plainText: `APPROVE (owner confirmed ${caseId}/r${from})\nOwlGate-Plan: ${caseId}${summary ? `\nSummary: ${summary}` : ""}\n${warn.text}`,
        };
      }

      if (answer === "waiting" && !authorNote && latestPlan && latestOutcome) {
        const { softLanded, summary, result: rawResult } = latestOutcome, caseId = latestPlan.caseId, round = latestPlan.round;
        const findings = (latestOutcome.findings ?? []) as unknown as OraclePlanFinding[];
        const advisoryWatchpointIds = softLanded ? findings.filter((f) => f.severity === "blocker").map((f) => f.id) : [];
        const confirmView = confirmPlanQuestion(caseId, round, advisoryWatchpointIds.length);
        const findingsText = formatPlanFindingsForDisplay(findings, { softLanded });
        return {
          exitCode: 3,
          output: okOutput("oracle plan", { caseId, round, result: "CONFIRM", rawResult, softLanded, planPath: planAbs, planHash, summary, findings, advisoryWatchpointIds, recommendation: confirmView.recommendation, options: confirmView.options, confirmLine: confirmLine(caseId, round) }).output,
          plainText: `CONFIRM (${oracleVerdictLabel(rawResult, softLanded)}, ${caseId}, round ${round})\n${formatOwnerQuestion(confirmView, summary)}${findingsText ? `\n\n${findingsText}` : ""}\n${confirmNextHint(caseId, round, target!)}\n`,
        };
      }

      const latestMs = latestPlan ? Date.parse(latestPlan.updatedAt) : Number.NaN;
      const unanswered = latestPlan?.status === "human" && !latestOutcome;
      const declined = latestPlan && roStore ? decodeRoundOutcome(roStore.listRounds(latestPlan.caseId).at(-1)?.result) : null;
      const reusableCase = latestPlan && (latestPlan.status === "revise" || unanswered) && Number.isFinite(latestMs) && Date.now() - latestMs <= PLAN_REUSE_MAX_AGE_MS &&
        basisHolds && lastSnapshot !== null && sameBlockers(replayBlockers(judged.map((j) => j.outcome)).open, roStore!.listFindings(latestPlan.caseId, "open")) && !(declined?.samePlan === false && declined.planHash === planHash) &&
        keepsOwnerDecisions(lastSnapshot, planContent) && planWordsKept(lastSnapshot, planContent) >= MIN_REWORK_WORDS_KEPT ? latestPlan : null;
      if (reusableCase && roStore && !authorNote && collectPriorPlanHashes(roStore, reusableCase).has(planHash)) {
        return failOracle("oracle plan", "UNCHANGED_PLAN", `Plan file "${target!}" is unchanged from a prior round of ${reusableCase.caseId}. Revise the plan to address blockers or pass \`--note "<rationale>"\` before re-running.`, 2);
      }
      const { records: history, linkedStops } = roStore
        ? collectPlanHistory({ repoRoot, stateDir, source: projectSource, scope, plan: planContent, note: authorNote, reworking: reusableCase !== null, sameFile: planCases }, roStore)
        : { records: [], linkedStops: [] };
      const linkedStop = linkedStops.length > 0, links = linkedStop ? { linked_stops: linkedStops } : {};

      const prep = await prepareOracleDispatch("oracle plan", roStore, repoRoot, ctx, orca, isFake, explicitFrom, fromTerminal, progress);
      if (!prep.ok) return prep.result;
      const store = getStore(true), { policy, pick, oracleMode } = prep, planMaxRounds = resolveOracleConfig(rules.policy).plan_max_rounds;
      await flushRecoveredOrphans();
      const caseId = reusableCase?.caseId ?? `plan-${randomUUID().slice(0, 8)}`, round = reusableCase ? reusableCase.round + 1 : 1;
      const allPrior = reusableCase ? store.listFindings(caseId) : [];
      const priorOpenBlockers = allPrior.filter((f) => f.status === "open" && f.severity === "blocker").map(toPriorPlan);
      const priorNonBlockers = allPrior.filter((f) => f.severity !== "blocker").map(toPriorPlan);
      const reservedFindingIds = [...new Set(allPrior.map((f) => f.findingId))];
      const snapshotPath = (id: string) => join(caseRoundDir(stateDir, id, round), "plan-snapshot.md");
      const planDiff = reusableCase && lastSnapshot !== null ? computePlanSectionDiff(lastSnapshot, planContent) : null;

      const caseRec = makeCaseRecord({
        caseId, role: "oracle", kind: "plan", repo, branch, worktreePath, status: "running", round,
        lastReviewedSha: headSha, planPath: planAbs, planHash: reusableCase?.planHash ?? planHash,
        createdAt: reusableCase?.createdAt ?? new Date().toISOString(),
      });
      const template = loadOracleTemplate(repoRoot, "oracle-plan.md", scope);
      const planRubrics = resolveStageRubrics("plan", rules, round);
      const planPromptHash = hashPromptTemplate(planRubrics.fingerprintSource ? `${template}\n<!--rubrics-->\n${planRubrics.fingerprintSource}` : template);
      const renderPlan = (conclusionPath: string, retryErrors?: readonly string[], specId = caseId) => buildOraclePlanSpec({
          template, caseId: specId, round, planMaxRounds, planPath: snapshotPath(specId), planHash, repo, branch, conclusionPath,
          ...(priorOpenBlockers.length ? { priorFindings: priorOpenBlockers } : {}), ...(reservedFindingIds.length ? { reservedFindingIds } : {}),
          ...(planDiff ? { planDiff, previousPlanPath: join(caseRoundDir(stateDir, caseId, last!.record.round), "plan-snapshot.md") } : {}), ...(authorNote ? { authorNote } : {}),
          ...(history.length ? { history, linkedStop } : {}),
          ...(planRubrics.renderedSection ? { rubricsSection: planRubrics.renderedSection } : {}),
          ...(retryErrors ? { retryErrors } : {}),
        });
      const planPickNotes = formatPickNotes(pick);
      const dispatched = await dispatchOracleSession({
        orca, store, repoRoot, stateDir, caseRecord: caseRec, round,
        ...(reusableCase ? { observed: reusableCase, restoreOnFailure: { status: reusableCase.status, round: reusableCase.round }, requireSamePlan: true } : {}),
        trigger: "manual", reason: `Oracle plan review (${target!}, R${round}/${planMaxRounds})${sameFamilySuffix(oracleMode, pick, "reason")}${planPickNotes ? ` (${planPickNotes})` : ""}`,
        pick, headSha, checkTamper: false, fromTerminal, cliVersion: ctx.cliVersion ?? null, promptHash: planPromptHash,
        timeoutMinutes: timeoutOverride ?? resolveReviewConfig(policy).timeout_minutes, pollIntervalMs: ctx.pollIntervalMs ?? 2_000,
        isFakeOrca: isFake, progress, linkedStops, openBlockers: priorOpenBlockers,
        validationContext: { kind: "plan", advisoryRubricIds: advisoryRubricIds(planRubrics.active) }, hydrateRaw: (raw) => hydratePriorPlanBlockerAcceptanceCriteria(raw, priorOpenBlockers),
        onOwned: () => { mkdirSync(caseRoundDir(stateDir, caseId, round), { recursive: true }); writeFileSync(snapshotPath(caseId), planContent, "utf8"); },
        renderSpec: renderPlan,
        ...(round === 1 && headSha && !forcePlan && !authorNote && !isWorktreeTampered(repoRoot, headSha) ? {
          recovery: {
            current: caseRec, stateDir, policy: JSON.stringify([policy, pick, planHash, planRules, scope.key, projectSource, history]),
            render: (id, path) => renderPlan(path, undefined, id),
            clean: () => {
              try { return resolveCurrentBranch(repoRoot) === branch && !isWorktreeTampered(repoRoot, headSha) && readFileSync(planAbs, "utf8") === planContent; }
              catch { return false; }
            },
          },
        } : {}),
      });
      if (!dispatched.ok) return failOracle("oracle plan", dispatched.code, dispatched.message, dispatched.exitCode, { caseId: dispatched.busyCase ?? caseId });

      /** The project and the branch, or its new name, are the same, and the judged commit is still in the history. */
      const samePlace = (): boolean => {
        try {
          const { origin, common_dir } = readProjectSource(repoRoot), head = headSha && resolveHeadSha(repoRoot);
          return origin === projectSource.origin && common_dir === projectSource.common_dir &&
            (!headSha || !head || head === headSha || isCommitAncestor(repoRoot, headSha, head)) &&
            (resolveCurrentBranch(repoRoot) === branch || isRenamedWorktreeLineage(repoRoot, caseRec, head));
        } catch { return false; }
      };
      const abandon = async (result: string, unusable = false) => {
        const at = new Date().toISOString();
        store.commitCase({ expected: dispatched.running, round: { ...dispatched.roundRecord, endedAt: at, result },
          next: { ...caseRec, status: unusable ? "human" : reusableCase?.status ?? "error", round: unusable ? round : reusableCase?.round ?? round, updatedAt: at } });
        await settleWorktreeBadge(store, orca, { repoRoot, worktreePath, caseId, outcome: unusable ? "human" : "clear", round }).catch(() => {});
      };
      const nowScope = readProjectScope(repoRoot);
      if ((nowScope.sha !== scope.sha && (!scope.key || nowScope.key !== scope.key)) || readPlanRules(repoRoot, nowScope, ctx.env).key !== planRules || !samePlace()) {
        await abandon(encodeRoundResult({ summary: BASIS_CHANGED, ...links }));
        return failOracle("oracle plan", "PLAN_BASIS_CHANGED", BASIS_CHANGED, 2, { caseId });
      }
      if (reusableCase && dispatched.conclusion.same_plan !== true) {
        await abandon(encodeRoundResult({ same_plan: false, plan_hash: planHash, summary: "Oracle did not confirm that this is still the same plan.", ...links }));
        progress("This is no longer the same plan. Starting a full first review in a new case.");
        return await handleOracle(args, ctx);
      }

      const frozen = enforcePlanConvergenceFreeze(dispatched.conclusion, { round, planDiff, priorOpenBlockers, priorNonBlockers, reservedFindingIds: new Set(reservedFindingIds) });
      const capped = enforcePlanRubricSeverityCap(frozen.conclusion, planRubrics.active);
      const omitted = ["APPROVE", "REVISE"].includes(capped.conclusion.result) ? omittedBlockers(capped.conclusion, priorOpenBlockers) : [];
      const answered = capped.conclusion, rework = answered.result === "REVISE" || omitted.length > 0;
      const softLanded = rework && blockersReachedRoundCap(answered, {
        earlier: reusableCase ? judged.map((j) => j.outcome.findings ?? []) : [], open: priorOpenBlockers, planMaxRounds,
      });
      const conclusion = softLanded && omitted.length ? { ...answered, findings: [...(answered.findings ?? []), ...omitted.map(outstandingBlocker)] } : answered, findings = conclusion.findings ?? [];
      const oracleAsk = conclusion.result === "ASK_OWNER", stopped = conclusion.result === "NO_CHANGE";
      const oracleApproved = softLanded || (conclusion.result === "APPROVE" && !rework);
      if (oracleApproved && linkedStop && !nonEmptyString(conclusion.reopen_reason)) {
        const message = `Oracle conclusion invalid after retry: ${REOPEN_REASON_REQUIRED}.`;
        await abandon(encodeRoundResult({ attention: "invalid_conclusion", summary: message, ...links }), true);
        return failOracle("oracle plan", "INVALID_ORACLE_CONCLUSION", message, 3, { caseId });
      }
      if (oracleApproved && (readPlanSnapshot(stateDir, caseRec, round, planHash) === null || !fileHolds(planAbs, planContent))) {
        await abandon(encodeRoundResult({ summary: PLAN_FILE_CHANGED, ...links }));
        return failOracle("oracle plan", "PLAN_BASIS_CHANGED", PLAN_FILE_CHANGED, 2, { caseId });
      }
      const confirmAsk = oracleApproved && planConfirmationOn(repoRoot, ctx.env);
      const askOwner = oracleAsk || confirmAsk, approved = oracleApproved && !confirmAsk;
      const blockerFindings = findings.filter((f) => f.severity === "blocker");
      const ownerView = oracleAsk ? ownerQuestionView(conclusion) : confirmAsk ? confirmPlanQuestion(caseId, round, softLanded ? blockerFindings.length : 0) : null;
      const effectiveResult = confirmAsk ? "CONFIRM" : oracleAsk ? "ASK_OWNER" : stopped ? "NO_CHANGE" : approved ? "APPROVE" : "REVISE";
      const advisoryWatchpointIds = softLanded ? findings.filter((f) => f.severity === "blocker").map((f) => f.id) : [];
      const stillOpen = softLanded ? [] : omitted;
      const planNotes = [...stillOpen.map((b) => `Still open from an earlier round, not repeated by Oracle: [${b.id}]${b.section ? ` [${b.section}]` : ""}: ${b.claim}${b.acceptanceCriteria ? `\n    acceptance_criteria: ${b.acceptanceCriteria}` : ""}`), ...(capped.downgraded.length > 0
        ? [`Downgraded ${capped.downgraded.length} advisory rubric finding(s) from blocker to major: ${capped.downgraded.map((d) => `${d.id}(${d.rubricId})`).join(", ")}`]
        : [])];

      const endIso = new Date().toISOString();
      const planFindings = mergeFindings(store.listFindings(caseId), caseId, round, conclusion.resolved_prior_ids ?? [],
        findings.map((f) => ({ ...f, file: f.section, line: null })));
      const saved = store.commitCase({ expected: dispatched.running, findings: planFindings,
        next: { ...caseRec, planHash, status: askOwner ? "human" : approved ? "approve" : stopped ? "decided" : "revise", round, updatedAt: endIso }, round: {
        ...dispatched.roundRecord, endedAt: endIso,
        result: encodeRoundResult({
          ...conclusion, same_plan: reusableCase ? true : null, plan_hash: planHash, plan_max_rounds: planMaxRounds, plan_rules: planRules, project_scope: scopeBasis(scope), project_source: projectSource, ...links,
          ...(dispatched.recoveredFrom ? { recovered_from: dispatched.recoveredFrom } : {}),
          ...(softLanded ? { effective_result: "APPROVE", soft_landed: true } : rework && conclusion.result === "APPROVE" ? { effective_result: "REVISE" } : {}),
          ...(confirmAsk ? { effective_result: "CONFIRM" } : {}),
          ...(frozen.downgraded.length ? { convergence_downgrades: frozen.downgraded } : {}),
          ...(frozen.rekeyedIds.length ? { rekeyed_finding_ids: frozen.rekeyedIds } : {}),
          ...(capped.downgraded.length ? { rubric_downgrades: capped.downgraded } : {}),
        }),
      } });
      if (!saved) return failOracle("oracle plan", "CASE_CHANGED", CASE_CHANGED, 2, { caseId });
      await settleWorktreeBadge(store, orca, { repoRoot, worktreePath, caseId, outcome: askOwner ? "human" : "clear", round }).catch(() => {});

      const summary = nonEmptyString(conclusion.summary), revisitWhen = nonEmptyString(conclusion.revisit_when);
      const bodyText = stopped ? [stopText(summary, revisitWhen), formatPlanFindingsForDisplay(findings, { notes: planNotes })].filter(Boolean).join("\n\n") : confirmAsk && ownerView
        ? [formatOwnerQuestion(ownerView, summary), formatPlanFindingsForDisplay(findings, { softLanded, notes: planNotes })].filter(Boolean).join("\n\n")
        : ownerView ? formatOwnerQuestion(ownerView, summary) : formatPlanFindingsForDisplay(findings, { softLanded, summary, notes: planNotes });
      const nextHint = confirmAsk ? `\n${confirmNextHint(caseId, round, target!)}` : askOwner ? `\nNext: ask the owner, record the owner's choice and words under "## Owner decision" in "${target!}", then re-run \`owlgate oracle plan ${target!}\`.` : !approved && !stopped ? `\nNext: address ONLY blockers in "${target!}" and re-run \`owlgate oracle plan ${target!}\` (optionally pass \`--note "<rationale>"\`).` : "";
      const sources = [...blockerFindings.reduce((m, f) => m.set(f.rubric_id ?? "core", (m.get(f.rubric_id ?? "core") ?? 0) + 1), new Map<string, number>())].map(([k, n]) => `${n} ${k}`).join(", ");
      const cause = confirmAsk ? `${oracleVerdictLabel(conclusion.result, false)}, ` : oracleAsk ? "owner question, " : !approved && blockerFindings.length > 0 ? `${blockerFindings.length} blocker(s): ${sources}; ` : "";
      const head = `${effectiveResult} (${cause}${caseId}${softLanded ? `, soft-landed at round ${round}/${planMaxRounds}` : `, round ${round}/${planMaxRounds}`}, ${pick.agent}/${pick.model}${sameFamilySuffix(oracleMode, pick, "tag")})`;
      return {
        exitCode: askOwner ? 3 : approved ? 0 : 1,
        output: okOutput("oracle plan", {
          caseId, round, planMaxRounds, ...(dispatched.recoveredFrom ? { recoveredFrom: dispatched.recoveredFrom } : {}), ...(approved ? { commitTrailer: `OwlGate-Plan: ${caseId}` } : {}), result: effectiveResult, rawResult: conclusion.result, softLanded, planPath: planAbs, planHash,
          summary, ...(stopped ? { revisitWhen } : {}), findings, ...(stillOpen.length ? { stillOpen } : {}), resolvedPriorIds: conclusion.resolved_prior_ids ?? [], advisoryWatchpointIds, downgraded: frozen.downgraded,
          ...(capped.downgraded.length ? { rubricDowngrades: capped.downgraded } : {}), ...(oracleAsk && ownerView ? { askOwner: ownerView } : {}), ...(confirmAsk && ownerView ? { recommendation: ownerView.recommendation, options: ownerView.options, confirmLine: confirmLine(caseId, round) } : {}), ...pickFields(pick),
        }, warn.list).output,
        plainText: `${dispatched.recoveredFrom ? `Recovered from ${dispatched.recoveredFrom} after revalidation.\n` : ""}${head}${approved ? `\nOwlGate-Plan: ${caseId}` : ""}${bodyText ? `\n${bodyText}` : ""}${nextHint}\n${warn.text}`,
      };
    }

    if (sub === "decide") {
      const optAbs = resolve(ctx.cwd, target!);
      if (!existsSync(optAbs)) return failOracle("oracle decide", "OPTIONS_NOT_FOUND", `Options file not found: ${optAbs}`, 2);
      const parsedOpts = parseOptionsFile(optAbs);
      if (!parsedOpts.ok) return failOracle("oracle decide", parsedOpts.code, parsedOpts.error, 2);

      const loadedPol = loadPolicy(repoRoot, ctx.env ? { env: ctx.env } : undefined);
      if (!loadedPol.ok) return failOracle("oracle decide", "POLICY_CONFIG_ERROR", loadedPol.error, 2);
      let l2Rules: ReturnType<typeof loadBundledL2Rules>;
      try {
        l2Rules = loadBundledL2Rules(repoRoot);
      } catch (err) {
        return failOracle("oracle decide", "L2_RULES_INVALID", err instanceof Error ? err.message : String(err), 2);
      }
      if (existsSync(dbPath) && getStore(false).getSetting("paused") === "1") {
        return failOracle("oracle decide", "PAUSED", PAUSED, 2);
      }
      const store = getStore(true), glob = new PicomatchGlobMatcher(), nowMs = Date.now();
      await flushRecoveredOrphans();
      const preRoute = await syncAndResolveDelegation({ store, policy: loadedPol.policy, repo, nowMs, ...(ctx.env ? { env: ctx.env } : {}) });
      const pep = evaluateDelegationPep({
        policy: loadedPol.policy,
        affectedPaths: parsedOpts.affectedPaths,
        commands: parsedOpts.commands,
        changeTypes: parsedOpts.changeTypes,
        activeLease: preRoute.activeLease,
        nowMs,
      }, l2Rules, glob);

      if (!pep.allowed) {
        const caseId = `dec-${randomUUID().slice(0, 8)}`, nowIso = new Date(nowMs).toISOString();
        const blockedCase = makeCaseRecord({ caseId, role: "oracle", kind: "decide", repo, branch, worktreePath, status: "human", round: 1, planPath: optAbs, createdAt: nowIso, updatedAt: nowIso });
        const matchedFiles = collectUniqueMatchedPaths(pep.risk.matches);
        store.commitCase({ expected: null, next: blockedCase, round: {
          caseId, round: 1, headSha: null, trigger: "manual", ruleIndex: null, reason: pep.reason ?? "PEP blocked",
          agent: null, model: null, effort: null, family: null, cliVersion: ctx.cliVersion ?? null, promptHash: null,
          orcaRunId: null, orcaTaskId: null, orcaDispatchId: null, terminalHandle: null, sessionId: null,
          result: encodeRoundResult({
            kind: "decide", result: "ESCALATE_HUMAN", rationale: pep.reason, blocked_by: pep.blockedBy,
            matched_rule_ids: pep.matchedRuleIds,
            ...(pep.risk.matches.length > 0 ? {
              risk: pep.risk.tier, review_blocking: true, risk_reasons: pep.risk.reasons,
              risk_matches: pep.risk.matches, matched_files: matchedFiles,
            } : {}),
          }),
          startedAt: nowIso, endedAt: nowIso,
        } });
        return {
          exitCode: 3,
          output: okOutput("oracle decide", {
            caseId, presence: preRoute.presence, route: "pep_blocked", result: "ESCALATE_HUMAN",
            blockedBy: pep.blockedBy, matchedRuleIds: pep.matchedRuleIds,
            ...(pep.risk.matches.length > 0 ? { risk: pep.risk.tier, riskReasons: pep.risk.reasons, riskMatches: pep.risk.matches, matchedFiles } : {}),
            reason: pep.reason,
          }).output,
          plainText: `ESCALATE_HUMAN (pep_blocked: ${pep.reason})\n`,
        };
      }

      if (!preRoute.allowOracleDecide) {
        return {
          exitCode: 3,
          output: okOutput("oracle decide", { presence: preRoute.presence, route: preRoute.route, result: "ask_human", reason: preRoute.reason }).output,
          plainText: `ask_human (presence=${preRoute.presence}, route=${preRoute.route})\n`,
        };
      }

      const prep = await prepareOracleDispatch("oracle decide", store, repoRoot, ctx, orca, isFake, explicitFrom, fromTerminal, progress);
      if (!prep.ok) return prep.result;
      const { policy, pick, oracleMode } = prep, caseId = `dec-${randomUUID().slice(0, 8)}`;
      let preBaseSha: string | null = null;
      try { preBaseSha = resolveHeadSha(repoRoot); } catch {}
      const caseRec = makeCaseRecord({ caseId, role: "oracle", kind: "decide", repo, branch, worktreePath, status: "running", round: 1, baseSha: preBaseSha, planPath: optAbs });
      const template = loadOracleTemplate(repoRoot, "oracle-decide.md");
      const decideBase = preBaseSha ? resolveReviewBaseDetails(repoRoot, preBaseSha, undefined, branch).baseSha : null;
      const decidePolicy = decideBase ? loadPolicyForRef(repoRoot, decideBase, ctx.env ? { env: ctx.env } : undefined) : null;
      const decideRubrics = resolveStageRubrics("decide", { policy: decidePolicy?.ok ? decidePolicy.policy : policy, ref: decideBase }, 1, glob);
      const decidePromptHash = hashPromptTemplate(decideRubrics.fingerprintSource ? `${template}\n<!--rubrics-->\n${decideRubrics.fingerprintSource}` : template);
      const decidePickNotes = formatPickNotes(pick);
      const dispatched = await dispatchOracleSession({
        orca, store, repoRoot, stateDir, caseRecord: caseRec, trigger: "manual",
        reason: `Oracle L1 decide (${parsedOpts.question})${sameFamilySuffix(oracleMode, pick, "reason")}${decidePickNotes ? ` (${decidePickNotes})` : ""}`,
        pick, headSha: preBaseSha, checkTamper: false, fromTerminal, cliVersion: ctx.cliVersion ?? null, promptHash: decidePromptHash,
        timeoutMinutes: timeoutOverride ?? resolveReviewConfig(policy).timeout_minutes, pollIntervalMs: ctx.pollIntervalMs ?? 2_000,
        isFakeOrca: isFake, progress,
        validationContext: { kind: "decide", validOptionIds: parsedOpts.options.map((o) => o.id) },
        renderSpec: (conclusionPath, retryErrors) => buildOracleDecideSpec({
          template, caseId, question: parsedOpts.question, ...(parsedOpts.context ? { context: parsedOpts.context } : {}),
          baseSha: preBaseSha, options: parsedOpts.options, conclusionPath,
          ...(decideRubrics.renderedSection ? { rubricsSection: decideRubrics.renderedSection } : {}),
          ...(retryErrors ? { retryErrors } : {}),
        }),
      });
      if (!dispatched.ok) return failOracle("oracle decide", dispatched.code, dispatched.message, dispatched.exitCode, { caseId });

      const c = dispatched.conclusion, tag = sameFamilySuffix(oracleMode, pick, "tag");
      const compCmdHit = c.compensation?.command ? l2Rules.command_patterns.find((r) => new RegExp(r.regex, "i").test(c.compensation!.command!)) : undefined;
      const forcedEscalate = c.result === "DECIDE" && (c.confidence === "low" || Boolean(compCmdHit));
      const wantDecided = c.result === "DECIDE" && !forcedEscalate;
      const endMs = Date.now(), endIso = new Date(endMs).toISOString();
      let decided = false;
      let staleAuthReason: string | undefined;
      if (wantDecided) {
        const compObj = c.compensation ?? (c.rollback_plan ? { kind: "manual_steps" as const, summary: c.rollback_plan } : null);
        const settled = store.settleDelegatedDecisionAtomically({
          leaseId: preRoute.route === "lease" ? (preRoute.activeLease?.leaseId ?? null) : null,
          nowIso: endIso,
          caseRecord: caseRec,
          decisionRecord: {
            caseId,
            leaseId: preRoute.route === "lease" ? (preRoute.activeLease?.leaseId ?? null) : null,
            route: preRoute.route,
            optionId: c.option_id ?? null,
            confidence: c.confidence ?? null,
            rationale: c.rationale ?? null,
            compensationJson: compObj ? JSON.stringify(compObj) : null,
            reviewStatus: "pending",
            reviewedAt: null,
            createdAt: endIso,
          },
        });
        if (settled.settled) {
          decided = true;
        } else {
          staleAuthReason = settled.reason;
          syncPresenceMirror(store, endMs, repo);
        }
      }
      const effectiveResult = decided ? "DECIDE" : "ESCALATE_HUMAN", decideOwner = decided ? null : ownerQuestionView(c);
      const escReason = staleAuthReason
        ?? (forcedEscalate
          ? (compCmdHit ? `Compensation command blocked by ${compCmdHit.id}` : "Oracle confidence is low; forced escalation to human")
          : undefined);
      if (!decided) {
        // A decision that lost its authority was already set to human in the same transaction as the lease check.
        const human: CaseRecord = { ...caseRec, status: "human", updatedAt: endIso };
        store.commitCase({ expected: wantDecided ? human : dispatched.running, next: human, ...(c.result === "DECIDE" ? { round: {
          ...dispatched.roundRecord,
          endedAt: endIso,
          result: encodeRoundResult({
            ...c,
            effective_result: "ESCALATE_HUMAN",
            ...(escReason ? { escalated_reason: escReason } : {}),
          }),
        } } : {}) });
      }
      await settleWorktreeBadge(store, orca, { repoRoot, worktreePath, caseId, outcome: decided ? "clear" : "human", round: 1 }).catch(() => {});
      return {
        exitCode: decided ? 0 : 3,
        output: okOutput("oracle decide", {
          caseId, presence: preRoute.presence, route: preRoute.route, result: effectiveResult,
          ...(c.option_id && decided ? { option_id: c.option_id } : {}),
          ...(c.confidence ? { confidence: c.confidence } : {}),
          ...(c.rationale ? { rationale: c.rationale } : {}),
          ...(c.rollback_plan ? { rollback_plan: c.rollback_plan } : {}),
          ...(c.compensation ? { compensation: c.compensation } : {}),
          ...(escReason ? { reason: escReason } : {}),
          ...(decideOwner ? { askOwner: decideOwner } : {}),
          ...pickFields(pick),
        }).output,
        plainText: decided
          ? `DECIDE ${c.option_id} (${caseId}, ${pick.agent}/${pick.model}${tag})\nrollback_plan: ${c.rollback_plan ?? c.compensation?.summary ?? ""}\ncommit_trailer: OwlGate-Decision: ${caseId}\n`
          : `ESCALATE_HUMAN (${caseId}${tag})${escReason ? ` — ${escReason}` : ""}\n${decideOwner ? `${formatOwnerQuestion(decideOwner, nonEmptyString(c.summary) ?? null)}\n` : ""}`,
      };
    }

    if (!existsSync(dbPath)) return failOracle("oracle arbitrate", "ARBITRATION_ERROR", `Review case "${target!}" not found.`, 2);
    const arbStore = getStore(true);
    await flushRecoveredOrphans();
    const arb = await runManualArbitration(target!, repoRoot, arbStore, orca, isFake, ctx, explicitFrom, fromTerminal, timeoutOverride, progress);
    if (arb.outcome === "error") return failOracle("oracle arbitrate", "ARBITRATION_ERROR", arb.message, arb.exitCode);
    return { exitCode: arb.exitCode, output: okOutput("oracle arbitrate", { ...arb }).output, plainText: `owlgate oracle arbitrate: ${arb.outcome} — ${arb.message}${arbitrationPublishNote(arb)}\n` };
  } finally {
    await flushRecoveredOrphans().catch(() => {});
    lazyStore?.close();
  }
}

export async function handleV1Dispute(args: ParsedArgs, ctx: CliRuntimeContext): Promise<{ readonly exitCode: number; readonly output: CliOutput }> {
  const progress = reviewProgress(args.json ? undefined : (ctx.progress ?? ctx.reviewProgress));
  const [, caseId, findingId] = args.positionals, reason = stringFlag(args.flags, "reason")?.trim();
  // A dispute can start Oracle arbitration, so it follows the same recursion guard as `oracle` (INV-07).
  const gate = checkGateInitiationWithDb(ctx);
  if (!gate.allowed) return failOracle("dispute", "RECURSIVE_GATE_BLOCKED", gate.reason, 2);
  if (!caseId || !findingId || !reason) return failOracle("dispute", "INVALID_DISPUTE_ARGS", "Usage: owlgate dispute <case_id> <finding_id> --reason <text> [--arbitrate]", 2);
  const rootRes = tryResolveRepoRoot(stringFlag(args.flags, "repo-root") ?? ctx.cwd);
  if (!rootRes.ok) return failOracle("dispute", "NOT_A_GIT_REPO", rootRes.message, 2);
  const { repoRoot } = rootRes, dbPath = ctx.v1DbPath ?? defaultV1DbPath();
  if (!existsSync(dbPath)) return failOracle("dispute", "FINDING_NOT_FOUND", `Finding ${findingId} not found on case ${caseId}.`, 2);
  const store = new SqliteV1Store(dbPath), { orca, isFake } = resolveOrcaPort(ctx, repoRoot);
  const explicitFrom = stringFlag(args.flags, "from"), fromTerminal = resolveOrcaCallerHandle(ctx.env ?? process.env, explicitFrom);
  try {
    const recovered = store.recoverInterruptedCases();
    if (recovered.length > 0) await stopRecoveredInterruptedWorkers(orca, recovered);
    const reviewCase = store.getCase(caseId), finding = store.getFinding(caseId, findingId);
    if (!reviewCase || !finding) return failOracle("dispute", "FINDING_NOT_FOUND", `Finding ${findingId} not found on case ${caseId}.`, 2);
    store.recordDispute(caseId, findingId, reason);
    const lastRound = store.listRounds(caseId).at(-1) ?? null;
    const lastHandle = lastRound?.terminalHandle ?? null;
    let forwarded = false;
    if (lastHandle && await isWorkerHandleAlive(orca, lastHandle)) {
      forwarded = (await orca.sendMessage({ to: lastHandle, type: "handoff", subject: `Author dispute on ${findingId}`, body: `Case ${caseId}, finding ${findingId}: ${reason}`, ...(fromTerminal ? { fromTerminal } : {}) })).ok;
    }
    const loaded = loadPolicy(repoRoot, ctx.env ? { env: ctx.env } : undefined);
    const reviewCfg = loaded.ok ? resolveReviewConfig(loaded.policy) : DEFAULT_REVIEW_CONFIG;
    const shouldArb = boolFlag(args.flags, "arbitrate") || shouldAutoArbitrateRound(reviewCase.round, countDecidedArbitrations(store, reviewCase.repo, caseId), { arbitrateAfter: reviewCfg.arbitrate_after, maxRounds: reviewCfg.max_rounds });
    const baseData = { caseId, findingId, dispute: reason, forwardedToReviewer: forwarded };
    if (shouldArb) {
      const arb = await runManualArbitration(caseId, repoRoot, store, orca, isFake, ctx, explicitFrom, fromTerminal, undefined, progress);
      return { exitCode: arb.exitCode, output: okOutput("dispute", { ...baseData, arbitration: arb }).output };
    }
    return okOutput("dispute", { ...baseData, arbitrationTriggered: false });
  } finally { store.close(); }
}

export const handleV1PauseResume = (action: "pause" | "resume", ctx: CliRuntimeContext): { readonly exitCode: number; readonly output: CliOutput } =>
  withV1Store(ctx, (store) => {
    const paused = action === "pause";
    store.setSetting("paused", paused ? "1" : "0");
    return okOutput(action, { paused });
  });
