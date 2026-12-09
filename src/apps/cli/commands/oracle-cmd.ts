import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parse as parseYaml } from "yaml";
import type { CliOutput, OracleConclusion, OwlGatePolicy } from "../../../contracts/index.js";
import {
  formatReviewStatusDescription,
  OWLGATE_REVIEW_CONTEXT,
  resolveRepoForgePort,
} from "../../../adapters/forge/status-port.js";
import { normalizeWorktreePath } from "../../../adapters/fs/path.js";
import { loadPolicy } from "../../../adapters/fs/policy.js";
import {
  parseRepoSlugFromUrl,
  resolveCurrentBranch,
  resolveOriginUrl,
  resolvePrimaryRepoName,
  resolveRepoRoot,
  runGit,
  runGitRaw,
} from "../../../adapters/git/index.js";
import { defaultV1DbPath, defaultV1StateDir, SqliteV1Store } from "../../../adapters/sqlite/store.js";
import {
  buildOracleArbitrateSpec,
  buildOracleDecideSpec,
  buildOraclePlanSpec,
  computePlanSectionDiff,
  enforcePlanConvergenceFreeze,
  formatPlanFindingsForDisplay,
  hydratePriorPlanBlockerAcceptanceCriteria,
  validateOracleConclusionSemantics,
  type DecisionOptionInput,
  type OracleValidationContext,
  type PriorPlanFindingContext,
} from "../../../kernel/oracle-roles.js";
import {
  pickOracleModel,
  resolveCrossFamilyConfig,
  resolveOracleConfig,
  resolveReviewConfig,
} from "../../../kernel/policy.js";
import { shouldAutoArbitrateRound, stepReviewLoop, type ReviewState } from "../../../kernel/review-loop.js";
import { filterGeneratedUnifiedDiff } from "../../../kernel/roles.js";
import type { CommitStatusState, ForgePort } from "../../../ports/forge.js";
import type { OrcaPort } from "../../../ports/orca.js";
import type { CaseRecord, FindingRecord, RoundRecord, RoundTrigger } from "../../../ports/store.js";
import { boolFlag, errorOutput, okOutput, stringFlag, type ParsedArgs } from "../args.js";
import type { CliRuntimeContext } from "../context.js";
import { isRenamedWorktreeLineage } from "../../shared/clean-sync.js";
import { checkGateInitiationWithDb } from "./guidance-cmd.js";
import {
  closeCaseLastTerminal,
  countDecidedArbitrations,
  drainOwnedRunInbox,
  hashPromptTemplate,
  listAvailableModels,
  loadPromptTemplate,
  resolveAuthor,
  resolveOrcaPort,
  runWorkerSessionLoop,
  teardownWorker,
  type WorkerPick,
} from "./review-helpers.js";

type OraclePromptName = "oracle-plan.md" | "oracle-decide.md" | "oracle-arbitrate.md";
const PLAN_CASE_REUSE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

const loadOraclePromptTemplate = (repoRoot: string, name: OraclePromptName): string =>
  loadPromptTemplate(
    repoRoot,
    name,
    `# OwlGate Oracle (${name})\nStay read-only, write valid JSON to conclusion_path, and run worker_done.`,
  );

function formatSameFamilySuffix(
  oracleMode: string,
  pick: { readonly family: string; readonly model: string; readonly crossFamily: boolean | null },
  style: "arbitrate" | "reason" | "tag",
): string {
  if (oracleMode !== "prefer_cross" || pick.crossFamily !== false) return "";
  const unk = pick.family === "unknown";
  if (style === "tag") return unk ? ` [未知家族 ${pick.model}]` : ` [已用同家族 ${pick.model}]`;
  if (style === "arbitrate") {
    return unk
      ? `（未能确认跨家族，已选用未知家族 ${pick.model}）`
      : `（无可用跨家族模型，已用同家族 ${pick.model}）`;
  }
  return unk
    ? `（无可用跨家族模型，已用未知家族模型 ${pick.model}）`
    : `（无可用跨家族模型，已用同家族 ${pick.model}）`;
}

const toPriorPlanFinding = (f: FindingRecord): PriorPlanFindingContext => ({
  id: f.findingId,
  severity: f.severity,
  section: f.file,
  claim: f.claim,
  acceptanceCriteria: f.acceptanceCriteria ?? null,
});

function persistPlanFindings(
  store: SqliteV1Store,
  caseId: string,
  round: number,
  conclusion: OracleConclusion,
  cleanApprove: boolean,
): void {
  const byId = new Map(store.listFindings(caseId).map((f) => [f.findingId, f]));
  for (const id of conclusion.resolved_prior_ids ?? []) {
    const prev = byId.get(id);
    if (!prev) continue;
    const rec = { ...prev, lastRound: round, status: "resolved" as const };
    store.upsertFinding(rec);
    byId.set(id, rec);
  }
  for (const f of conclusion.findings ?? []) {
    const prev = byId.get(f.id);
    const rec: FindingRecord = {
      caseId,
      findingId: f.id,
      firstRound: prev?.firstRound ?? round,
      lastRound: round,
      severity: f.severity,
      file: f.section,
      line: null,
      claim: f.claim,
      acceptanceCriteria: f.acceptance_criteria ?? prev?.acceptanceCriteria ?? null,
      status: "open",
      dispute: prev?.dispute ?? null,
      rulingReason: prev?.rulingReason ?? null,
    };
    store.upsertFinding(rec);
    byId.set(f.id, rec);
  }
  if (cleanApprove) {
    for (const prev of byId.values()) {
      if (prev.status === "open" && prev.severity === "blocker") {
        store.upsertFinding({ ...prev, lastRound: round, status: "resolved" });
      }
    }
  }
}

function collectPriorPlanHashes(store: SqliteV1Store, priorCase: CaseRecord): ReadonlySet<string> {
  const hashes = new Set<string>(priorCase.planHash ? [priorCase.planHash] : []);
  for (const r of store.listRounds(priorCase.caseId)) {
    if (!r.result) continue;
    try {
      const ph = (JSON.parse(r.result) as { plan_hash?: unknown }).plan_hash;
      if (typeof ph === "string" && ph.trim()) hashes.add(ph.trim());
    } catch {
    }
  }
  return hashes;
}

type OracleDispatchResult =
  | {
      readonly ok: true;
      readonly conclusion: OracleConclusion;
      readonly terminalHandle: string;
      readonly sessionId: string | null;
      readonly roundRecord: RoundRecord;
    }
  | { readonly ok: false; readonly exitCode: number; readonly code: string; readonly message: string };

async function dispatchOracleSession(input: {
  readonly orca: OrcaPort;
  readonly store: SqliteV1Store;
  readonly repoRoot: string;
  readonly stateDir: string;
  readonly caseRecord: CaseRecord;
  readonly round?: number;
  readonly restoreOnFailure?: { readonly status: CaseRecord["status"]; readonly round: number };
  readonly trigger: RoundTrigger;
  readonly reason: string;
  readonly pick: WorkerPick;
  readonly headSha: string | null;
  readonly checkTamper: boolean;
  readonly fromTerminal: string | undefined;
  readonly cliVersion?: string | null;
  readonly promptHash?: string | null;
  readonly timeoutMinutes: number;
  readonly pollIntervalMs: number;
  readonly validationContext: OracleValidationContext;
  readonly hydrateRaw?: (raw: unknown) => unknown;
  readonly renderSpec: (conclusionPath: string, retryErrors?: readonly string[]) => string;
}): Promise<OracleDispatchResult> {
  const round = input.round ?? input.caseRecord.round ?? 1;
  const roundDir = join(input.stateDir, "cases", input.caseRecord.caseId, `round-${round}`);
  const startedAt = new Date().toISOString();
  const persistFailureCase = (fallbackStatus: CaseRecord["status"], endIso: string): void => {
    input.store.upsertCase({
      ...input.caseRecord,
      status: input.restoreOnFailure ? input.restoreOnFailure.status : fallbackStatus,
      round: input.restoreOnFailure ? input.restoreOnFailure.round : round,
      updatedAt: endIso,
    });
  };
  input.store.upsertCase({ ...input.caseRecord, status: "running", round, updatedAt: startedAt });

  const session = await runWorkerSessionLoop<OracleConclusion>({
    orca: input.orca,
    startWorker: async (req) => await input.orca.workerStart(req),
    store: input.store,
    repoRoot: input.repoRoot,
    roundDir,
    caseId: input.caseRecord.caseId,
    round,
    headSha: input.headSha,
    trigger: input.trigger,
    ruleIndex: null,
    reason: input.reason,
    pick: input.pick,
    cliVersion: input.cliVersion ?? null,
    promptHash: input.promptHash ?? null,
    startedAt,
    fromTerminal: input.fromTerminal,
    checkTamper: input.checkTamper,
    timeoutMinutes: input.timeoutMinutes,
    pollIntervalMs: input.pollIntervalMs,
    retrySeedPrefix: `${input.caseRecord.caseId}:${round}:${randomUUID().slice(0, 8)}`,
    missingConclusionError: (p) => `Oracle conclusion file missing at ${p}`,
    invalidJsonError: (msg) => `Invalid JSON in Oracle conclusion: ${msg}`,
    renderSpec: input.renderSpec,
    validateConclusion: (parsed) =>
      validateOracleConclusionSemantics(
        input.hydrateRaw ? input.hydrateRaw(parsed) : parsed,
        input.validationContext,
      ),
    canRetryInvalid: (retryCount) => retryCount < 1,
  });

  const endIso = new Date().toISOString();
  if (!session.ok) {
    if (session.kind === "dispatch_failed") {
      persistFailureCase("error", endIso);
      return {
        ok: false,
        exitCode: 10,
        code: "ORCA_DISPATCH_FAILED",
        message: session.errorMessage ?? `Failed to start Oracle worker (${session.notes.join("; ")})`,
      };
    }
    const failMap = {
      tampered: {
        status: "tampered" as const,
        exitCode: 5,
        code: "WORKTREE_TAMPERED",
        message: "Worktree changed during Oracle run.",
      },
      timeout: {
        status: "error" as const,
        exitCode: 10,
        code: "ORACLE_TIMEOUT",
        message: `Oracle timed out after ${input.timeoutMinutes}m.`,
      },
      question: {
        status: "human" as const,
        exitCode: 3,
        code: "ORACLE_QUESTION",
        message: `Oracle asked a question requiring human input: ${
          session.kind === "question" ? session.questionBody : ""
        }`,
      },
      invalid: {
        status: "human" as const,
        exitCode: 3,
        code: "INVALID_ORACLE_CONCLUSION",
        message: `Oracle conclusion invalid after retry: ${
          session.kind === "invalid" ? session.errors.join("; ") : ""
        }`,
      },
    }[session.kind];
    persistFailureCase(failMap.status, endIso);
    input.store.upsertRound({ ...session.roundRecord, endedAt: endIso });
    const settled = session.kind === "invalid";
    await teardownWorker(input.orca, {
      dispatchIds: session.ownedDispatchIds,
      activeDispatchId: session.dispatchId,
      terminalHandle: session.terminalHandle,
      settled,
    });
    if (!settled) {
      await drainOwnedRunInbox(input.orca, {
        runId: session.runId,
        fromTerminal: input.fromTerminal,
        ownedDispatchIds: new Set(session.ownedDispatchIds),
        repeekDelayMs: Math.min(300, Math.max(input.pollIntervalMs, 10)),
      });
    }
    return { ok: false, exitCode: failMap.exitCode, code: failMap.code, message: failMap.message };
  }

  const completedRound: RoundRecord = {
    ...session.roundRecord,
    result: JSON.stringify(session.conclusion),
    endedAt: endIso,
  };
  input.store.upsertRound(completedRound);
  await teardownWorker(input.orca, {
    dispatchIds: session.ownedDispatchIds,
    terminalHandle: session.terminalHandle,
    settled: true,
  });
  return {
    ok: true,
    conclusion: session.conclusion,
    terminalHandle: session.terminalHandle,
    sessionId: session.sessionId,
    roundRecord: completedRound,
  };
}

export interface ArbitrationRunResult {
  readonly exitCode: number;
  readonly oracleCaseId: string;
  readonly reviewCaseId: string;
  readonly outcome: "pass_by_arbitration" | "block" | "escalate_human" | "error";
  readonly rulings: readonly {
    readonly finding_id: string;
    readonly ruling: "upheld" | "overruled";
    readonly reason: string;
  }[];
  readonly arbitrationsCount: number;
  readonly model?: {
    readonly agent: string;
    readonly model: string;
    readonly family: string;
    readonly crossFamily: boolean | null;
  };
  readonly message: string;
}

export async function runOracleArbitration(input: {
  readonly reviewCaseId: string;
  readonly repoRoot: string;
  readonly trigger: RoundTrigger;
  readonly store: SqliteV1Store;
  readonly orca: OrcaPort;
  readonly forge: ForgePort;
  readonly isFakeOrca: boolean;
  readonly fromTerminal: string | undefined;
  readonly stateDir: string;
  readonly authorFamily?: string | null;
  readonly cliVersion?: string | null;
  readonly env?: NodeJS.ProcessEnv;
  readonly timeoutMinutes?: number;
  readonly pollIntervalMs?: number;
}): Promise<ArbitrationRunResult> {
  const arbError = (
    exitCode: number,
    message: string,
    reviewCaseId = input.reviewCaseId,
    oracleCaseId = "",
    arbitrationsCount = 0,
  ): ArbitrationRunResult => ({
    exitCode,
    oracleCaseId,
    reviewCaseId,
    outcome: "error",
    rulings: [],
    arbitrationsCount,
    message,
  });

  const reviewCase = input.store.getCase(input.reviewCaseId);
  if (!reviewCase) return arbError(2, `Review case "${input.reviewCaseId}" not found.`);
  if (reviewCase.branch) {
    const latest = input.store.findLatestCase({
      role: "reviewer",
      kind: "review",
      repo: reviewCase.repo,
      branch: reviewCase.branch,
    });
    if (latest && latest.caseId !== reviewCase.caseId) {
      return arbError(
        2,
        `Review case "${reviewCase.caseId}" has been superseded by "${latest.caseId}".`,
        reviewCase.caseId,
      );
    }
  }

  const openFindings = input.store
    .listFindings(reviewCase.caseId)
    .filter((f) => (f.status === "open" || f.status === "upheld") && f.severity === "blocker");
  const setReviewStatus = async (state: CommitStatusState, text: string): Promise<void> => {
    if (!reviewCase.lastReviewedSha) return;
    await input.forge
      .setCommitStatus({
        sha: reviewCase.lastReviewedSha,
        context: OWLGATE_REVIEW_CONTEXT,
        state,
        description: formatReviewStatusDescription(text, reviewCase.caseId),
      })
      .catch(() => {});
  };

  if (openFindings.length === 0) {
    if (reviewCase.status === "block") {
      input.store.upsertCase({ ...reviewCase, status: "pass", updatedAt: new Date().toISOString() });
      await closeCaseLastTerminal(input.store, input.orca, reviewCase.caseId);
      await setReviewStatus("success", "无剩余阻断项，审查通过");
    }
    return {
      exitCode: 0,
      oracleCaseId: "",
      reviewCaseId: reviewCase.caseId,
      outcome: "pass_by_arbitration",
      rulings: [],
      arbitrationsCount: 0,
      message: "No open blocking findings remaining.",
    };
  }

  const loadedPolicy = loadPolicy(input.repoRoot, input.env ? { env: input.env } : undefined);
  if (!loadedPolicy.ok) return arbError(2, loadedPolicy.error, reviewCase.caseId);
  const reviewRounds = input.store.listRounds(reviewCase.caseId);
  const pick = pickOracleModel(loadedPolicy.policy, await listAvailableModels(input.orca), {
    authorFamily: input.authorFamily ?? null,
    avoidFamily: reviewRounds[reviewRounds.length - 1]?.family ?? null,
  });
  const oracleMode = resolveCrossFamilyConfig(loadedPolicy.policy).oracle;
  if (!pick) return arbError(4, "No available model matches `roles.oracle` candidates.", reviewCase.caseId);
  if (!input.isFakeOrca && !input.fromTerminal) {
    return arbError(
      2,
      "Must run inside an Orca terminal (ORCA_TERMINAL_HANDLE) or pass `--from <handle>`.",
      reviewCase.caseId,
    );
  }

  const priorArbs = countDecidedArbitrations(input.store, reviewCase.repo, reviewCase.caseId);
  const oracleCaseId = `arb-${randomUUID().slice(0, 8)}`;
  const now = new Date().toISOString();
  const oracleCase: CaseRecord = {
    caseId: oracleCaseId,
    role: "oracle",
    kind: "arbitrate",
    repo: reviewCase.repo,
    branch: reviewCase.branch,
    worktreePath: normalizeWorktreePath(input.repoRoot),
    status: "running",
    round: 1,
    baseSha: reviewCase.baseSha,
    lastReviewedSha: reviewCase.lastReviewedSha,
    planPath: reviewCase.caseId,
    planHash: null,
    createdAt: now,
    updatedAt: now,
  };

  let diffExcerpt: string | null = null;
  if (reviewCase.baseSha && reviewCase.lastReviewedSha) {
    try {
      diffExcerpt = filterGeneratedUnifiedDiff(
        runGitRaw(input.repoRoot, ["diff", reviewCase.baseSha, reviewCase.lastReviewedSha]),
      );
    } catch {
    }
  }
  const template = loadOraclePromptTemplate(input.repoRoot, "oracle-arbitrate.md");
  const reviewCfg = resolveReviewConfig(loadedPolicy.policy);
  const sameFamSuffix = formatSameFamilySuffix(oracleMode, pick, "arbitrate");
  const dispatched = await dispatchOracleSession({
    orca: input.orca,
    store: input.store,
    repoRoot: input.repoRoot,
    stateDir: input.stateDir,
    caseRecord: oracleCase,
    trigger: input.trigger,
    reason: `Oracle arbitration for ${reviewCase.caseId}${sameFamSuffix}`,
    pick,
    headSha: reviewCase.lastReviewedSha,
    checkTamper: false,
    fromTerminal: input.fromTerminal,
    cliVersion: input.cliVersion ?? null,
    promptHash: hashPromptTemplate(template),
    timeoutMinutes: input.timeoutMinutes ?? reviewCfg.timeout_minutes,
    pollIntervalMs: input.pollIntervalMs ?? 2_000,
    validationContext: { kind: "arbitrate", openFindingIds: openFindings.map((f) => f.findingId) },
    renderSpec: (conclusionPath, retryErrors) =>
      buildOracleArbitrateSpec({
        template,
        oracleCaseId,
        reviewCaseId: reviewCase.caseId,
        baseSha: reviewCase.baseSha,
        headSha: reviewCase.lastReviewedSha,
        findings: openFindings.map((f) => ({
          id: f.findingId,
          severity: f.severity,
          file: f.file,
          line: f.line,
          claim: f.claim,
          dispute: f.dispute,
        })),
        diffExcerpt,
        conclusionPath,
        ...(retryErrors ? { retryErrors } : {}),
      }),
  });
  if (!dispatched.ok) {
    return arbError(dispatched.exitCode, dispatched.message, reviewCase.caseId, oracleCaseId, priorArbs);
  }

  const rulings = dispatched.conclusion.rulings ?? [];
  for (const r of rulings) {
    const prev = input.store.getFinding(reviewCase.caseId, r.finding_id);
    if (prev) input.store.upsertFinding({ ...prev, status: r.ruling, rulingReason: r.reason });
  }
  const state: ReviewState = {
    caseId: reviewCase.caseId,
    repo: reviewCase.repo,
    branch: reviewCase.branch ?? "",
    worktreePath: normalizeWorktreePath(reviewCase.worktreePath),
    round: reviewCase.round,
    lastReviewedSha: reviewCase.lastReviewedSha,
    lastVerdict: "BLOCK",
    openFindings: openFindings.map((f) => ({
      id: f.findingId,
      severity: f.severity,
      file: f.file,
      line: f.line,
      claim: f.claim,
      status: f.status,
    })),
    reviewer: null,
    arbitrations: priorArbs,
  };
  const step = stepReviewLoop(
    state,
    {
      type: "arbitration_ruled",
      rulings: rulings.map((r) => ({ findingId: r.finding_id, ruling: r.ruling, reason: r.reason })),
    },
    {
      arbitrateAfter: reviewCfg.arbitrate_after,
      maxRounds: reviewCfg.max_rounds,
      rotateAfterRounds: reviewCfg.rotate_after_rounds,
      rotateAfterTokens: reviewCfg.rotate_after_tokens,
    },
  );
  const endIso = new Date().toISOString();
  input.store.upsertCase({ ...oracleCase, status: "decided", round: 1, updatedAt: endIso });

  const spec =
    step.action.kind === "pass_by_arbitration"
      ? {
          status: "pass" as const,
          close: true,
          forge: "success" as const,
          desc: "经 Oracle 仲裁通过",
          exitCode: 0,
          outcome: "pass_by_arbitration" as const,
          message: `经 Oracle 仲裁通过 (${oracleCaseId})${sameFamSuffix}`,
        }
      : step.action.kind === "escalate_human"
        ? {
            status: "human" as const,
            close: true,
            forge: "failure" as const,
            desc: "二次仲裁仍有成立项，转人工处理",
            exitCode: 3,
            outcome: "escalate_human" as const,
            message: `${step.action.reason}${sameFamSuffix}`,
          }
        : {
            status: "block" as const,
            close: false,
            forge: "failure" as const,
            desc: "Oracle 仲裁维持部分问题",
            exitCode: 1,
            outcome: "block" as const,
            message: `Oracle arbitration upheld ${step.nextState.openFindings.length} finding(s) (${oracleCaseId}).${sameFamSuffix}`,
          };

  input.store.upsertCase({ ...reviewCase, status: spec.status, updatedAt: endIso });
  if (spec.close) await closeCaseLastTerminal(input.store, input.orca, reviewCase.caseId);
  await setReviewStatus(spec.forge, spec.desc);
  return {
    exitCode: spec.exitCode,
    oracleCaseId,
    reviewCaseId: reviewCase.caseId,
    outcome: spec.outcome,
    rulings,
    arbitrationsCount: step.nextState.arbitrations,
    model: { agent: pick.agent, model: pick.model, family: pick.family, crossFamily: pick.crossFamily },
    message: spec.message,
  };
}

function parseOptionsFile(filePath: string): {
  readonly question: string;
  readonly context?: string;
  readonly options: readonly DecisionOptionInput[];
} | null {
  const parsed = parseYaml(readFileSync(filePath, "utf8")) as unknown;
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const obj = parsed as Record<string, unknown>;
  if (!Array.isArray(obj["options"])) return null;
  const options: DecisionOptionInput[] = [];
  const seen = new Set<string>();
  for (const item of obj["options"]) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const o = item as Record<string, unknown>;
    const id = typeof o["id"] === "string" ? o["id"].trim() : "";
    if (!id || seen.has(id)) continue;
    seen.add(id);
    options.push({
      id,
      ...(typeof o["label"] === "string" ? { label: o["label"] } : {}),
      ...(typeof o["description"] === "string" ? { description: o["description"] } : {}),
    });
  }
  const rawQ = typeof obj["question"] === "string" ? obj["question"].trim() : "";
  const rawC = typeof obj["context"] === "string" ? obj["context"].trim() : "";
  return {
    question: rawQ || "Select the best reversible option",
    ...(rawC ? { context: rawC } : {}),
    options,
  };
}

type PreparedOracleDispatch =
  | {
      readonly ok: true;
      readonly policy: OwlGatePolicy;
      readonly pick: NonNullable<ReturnType<typeof pickOracleModel>>;
      readonly oracleMode: ReturnType<typeof resolveCrossFamilyConfig>["oracle"];
    }
  | { readonly ok: false; readonly result: ReturnType<typeof errorOutput> };

async function prepareOracleDispatch(input: {
  readonly command: string;
  readonly store: SqliteV1Store;
  readonly repoRoot: string;
  readonly ctx: CliRuntimeContext;
  readonly orca: OrcaPort;
  readonly isFake: boolean;
  readonly explicitFrom: string | undefined;
  readonly fromTerminal: string | undefined;
}): Promise<PreparedOracleDispatch> {
  const err = (code: string, msg: string, ec = 2) => ({ ok: false as const, result: errorOutput(input.command, code, msg, ec) });
  if (input.store.getSetting("paused") === "1") {
    return err("PAUSED", "owlgate dispatches are paused; run `owlgate resume`.");
  }
  const loadedPolicy = loadPolicy(input.repoRoot, input.ctx.env ? { env: input.ctx.env } : undefined);
  if (!loadedPolicy.ok) return err("POLICY_CONFIG_ERROR", loadedPolicy.error);
  const available = await listAvailableModels(input.orca);
  const { authorFamily } = await resolveAuthor(input.ctx, input.explicitFrom);
  const pick = pickOracleModel(loadedPolicy.policy, available, { authorFamily });
  if (!pick) return err("NO_AVAILABLE_MODEL", "No available model matches `roles.oracle`.", 4);
  if (!input.isFake && !input.fromTerminal) {
    return err("NO_ORCA_TERMINAL", "Must run inside an Orca terminal or pass `--from`.");
  }
  return { ok: true, policy: loadedPolicy.policy, pick, oracleMode: resolveCrossFamilyConfig(loadedPolicy.policy).oracle };
}

export async function handleOracle(
  args: ParsedArgs,
  ctx: CliRuntimeContext,
): Promise<{ readonly exitCode: number; readonly output: CliOutput; readonly plainText?: string }> {
  const gateCheck = checkGateInitiationWithDb(ctx);
  if (!gateCheck.allowed) return errorOutput("oracle", "RECURSIVE_GATE_BLOCKED", gateCheck.reason, 2);
  const [, sub, target] = args.positionals;
  const repoRoot = resolveRepoRoot(stringFlag(args.flags, "repo-root") ?? ctx.cwd);
  const repo = parseRepoSlugFromUrl(resolveOriginUrl(repoRoot), resolvePrimaryRepoName(repoRoot));
  const branch = resolveCurrentBranch(repoRoot);
  const store = new SqliteV1Store(ctx.v1DbPath ?? defaultV1DbPath());
  const { orca, isFake } = resolveOrcaPort(ctx, repoRoot);
  const stateDir = ctx.stateDir ?? defaultV1StateDir();
  const explicitFrom = stringFlag(args.flags, "from");
  const fromTerminal = explicitFrom ?? (ctx.env ?? process.env)["ORCA_TERMINAL_HANDLE"]?.trim();
  const timeoutRaw = stringFlag(args.flags, "timeout");
  const timeoutOverride = timeoutRaw ? Number.parseFloat(timeoutRaw) : undefined;
  const pickFields = (pick: NonNullable<ReturnType<typeof pickOracleModel>>) => ({
    agent: pick.agent,
    model: pick.model,
    effort: pick.effort,
    family: pick.family,
    crossFamily: pick.crossFamily,
  });

  try {
    if (sub === "plan") {
      if (!target) return errorOutput("oracle plan", "MISSING_PLAN_FILE", "Usage: owlgate oracle plan <file>", 2);
      const planAbs = resolve(ctx.cwd, target);
      if (!existsSync(planAbs)) return errorOutput("oracle plan", "PLAN_NOT_FOUND", `Plan file not found: ${planAbs}`, 2);

      const planContent = readFileSync(planAbs, "utf8");
      const planHash = createHash("sha256").update(planContent).digest("hex");
      const authorNote = stringFlag(args.flags, "note")?.trim() || null;
      const forcePlan = boolFlag(args.flags, "force");
      const normPlanPath = normalizeWorktreePath(planAbs);
      const worktreePath = normalizeWorktreePath(repoRoot);
      let headSha: string | null = null;
      try {
        headSha = runGit(repoRoot, ["rev-parse", "HEAD"]);
      } catch {
      }
      const matchesPlanPath = (c: CaseRecord): boolean =>
        c.planPath !== null && normalizeWorktreePath(c.planPath) === normPlanPath;
      const latestPlan =
        store.listCases({ role: "oracle", kind: "plan", repo, branch, limit: 20 }).find(matchesPlanPath) ??
        store
          .listCases({ role: "oracle", kind: "plan", repo, worktreePath, limit: 20 })
          .find((c) => matchesPlanPath(c) && isRenamedWorktreeLineage(repoRoot, c, headSha)) ??
        null;

      if (store.getSetting("paused") === "1") {
        return errorOutput("oracle plan", "PAUSED", "owlgate dispatches are paused; run `owlgate resume`.", 2);
      }
      if (!forcePlan && !authorNote && latestPlan?.status === "approve" && latestPlan.planHash === planHash) {
        const payload = okOutput("oracle plan", {
          caseId: latestPlan.caseId,
          round: latestPlan.round,
          result: "APPROVE",
          alreadyApproved: true,
          planPath: planAbs,
          planHash,
        });
        return {
          exitCode: 0,
          output: payload.output,
          plainText: `APPROVE (${latestPlan.caseId}, already approved unchanged plan)\n`,
        };
      }

      const prep = await prepareOracleDispatch({
        command: "oracle plan",
        store,
        repoRoot,
        ctx,
        orca,
        isFake,
        explicitFrom,
        fromTerminal,
      });
      if (!prep.ok) return prep.result;
      const { policy, pick, oracleMode } = prep;

      const planMaxRounds = resolveOracleConfig(policy).plan_max_rounds;
      const latestMs = latestPlan ? Date.parse(latestPlan.updatedAt) : Number.NaN;
      const candReuse =
        latestPlan &&
        latestPlan.status === "revise" &&
        Number.isFinite(latestMs) &&
        Date.now() - latestMs <= PLAN_CASE_REUSE_MAX_AGE_MS
          ? latestPlan
          : null;
      const hasSnap = candReuse
        ? existsSync(join(stateDir, "cases", candReuse.caseId, `round-${candReuse.round}`, "plan-snapshot.md"))
        : false;
      const reusableCase =
        candReuse &&
        (hasSnap || store.listFindings(candReuse.caseId).some((f) => f.status === "open" && f.severity === "blocker"))
          ? candReuse
          : null;

      if (reusableCase && !authorNote && collectPriorPlanHashes(store, reusableCase).has(planHash)) {
        return errorOutput(
          "oracle plan",
          "UNCHANGED_PLAN",
          `Plan file "${target}" is unchanged from a prior round of ${reusableCase.caseId}. ` +
            `Revise the plan to address blockers or pass \`--note "<rationale>"\` before re-running.`,
          2,
        );
      }

      const caseId = reusableCase?.caseId ?? `plan-${randomUUID().slice(0, 8)}`;
      const round = reusableCase ? reusableCase.round + 1 : 1;
      const now = new Date().toISOString();
      const allPrior = reusableCase ? store.listFindings(caseId) : [];
      const priorOpenBlockers = allPrior
        .filter((f) => f.status === "open" && f.severity === "blocker")
        .map(toPriorPlanFinding);
      const priorNonBlockers = allPrior.filter((f) => f.severity !== "blocker").map(toPriorPlanFinding);
      const reservedFindingIds = Array.from(new Set(allPrior.map((f) => f.findingId)));

      const roundDir = join(stateDir, "cases", caseId, `round-${round}`);
      mkdirSync(roundDir, { recursive: true });
      writeFileSync(join(roundDir, "plan-snapshot.md"), planContent, "utf8");
      const prevSnap = round >= 2 ? join(stateDir, "cases", caseId, `round-${round - 1}`, "plan-snapshot.md") : null;
      const planDiff =
        prevSnap && existsSync(prevSnap) ? computePlanSectionDiff(readFileSync(prevSnap, "utf8"), planContent) : null;

      const caseRec: CaseRecord = {
        caseId,
        role: "oracle",
        kind: "plan",
        repo,
        branch,
        worktreePath: normalizeWorktreePath(repoRoot),
        status: "running",
        round,
        baseSha: null,
        lastReviewedSha: headSha,
        planPath: planAbs,
        planHash: reusableCase?.planHash ?? planHash,
        createdAt: reusableCase?.createdAt ?? now,
        updatedAt: now,
      };
      const template = loadOraclePromptTemplate(repoRoot, "oracle-plan.md");
      const sameFamReason = formatSameFamilySuffix(oracleMode, pick, "reason");
      const dispatched = await dispatchOracleSession({
        orca,
        store,
        repoRoot,
        stateDir,
        caseRecord: caseRec,
        round,
        ...(reusableCase ? { restoreOnFailure: { status: "revise" as const, round: reusableCase.round } } : {}),
        trigger: "manual",
        reason: `Oracle plan review (${target}, R${round}/${planMaxRounds})${sameFamReason}`,
        pick,
        headSha,
        checkTamper: false,
        fromTerminal,
        cliVersion: ctx.cliVersion ?? null,
        promptHash: hashPromptTemplate(template),
        timeoutMinutes: timeoutOverride ?? resolveReviewConfig(policy).timeout_minutes,
        pollIntervalMs: ctx.pollIntervalMs ?? 2_000,
        validationContext: { kind: "plan", requireStructuredFindings: true },
        hydrateRaw: (raw) => hydratePriorPlanBlockerAcceptanceCriteria(raw, priorOpenBlockers),
        renderSpec: (conclusionPath, retryErrors) =>
          buildOraclePlanSpec({
            template,
            caseId,
            round,
            planMaxRounds,
            planPath: planAbs,
            planHash,
            repo,
            branch,
            conclusionPath,
            ...(priorOpenBlockers.length > 0 ? { priorFindings: priorOpenBlockers } : {}),
            ...(reservedFindingIds.length > 0 ? { reservedFindingIds } : {}),
            ...(planDiff ? { planDiff } : {}),
            ...(authorNote ? { authorNote } : {}),
            ...(retryErrors ? { retryErrors } : {}),
          }),
      });
      if (!dispatched.ok) return errorOutput("oracle plan", dispatched.code, dispatched.message, dispatched.exitCode);

      const frozen = enforcePlanConvergenceFreeze(dispatched.conclusion, {
        round,
        planDiff,
        priorOpenBlockers,
        priorNonBlockers,
        reservedFindingIds: new Set(reservedFindingIds),
      });
      const conclusion = frozen.conclusion;
      const findings = conclusion.findings ?? [];
      const resolvedPriorIds = conclusion.resolved_prior_ids ?? [];
      const points = conclusion.points ?? [];
      const softLanded = conclusion.result === "REVISE" && round >= planMaxRounds;
      const approved = conclusion.result === "APPROVE" || softLanded;
      const effectiveResult = approved ? "APPROVE" : "REVISE";
      const advisoryWatchpointIds = softLanded
        ? findings.filter((f) => f.severity === "blocker").map((f) => f.id)
        : [];

      persistPlanFindings(store, caseId, round, conclusion, approved && !softLanded);
      const endIso = new Date().toISOString();
      store.upsertRound({
        ...dispatched.roundRecord,
        result: JSON.stringify({
          ...conclusion,
          plan_hash: planHash,
          plan_max_rounds: planMaxRounds,
          ...(softLanded ? { effective_result: "APPROVE", soft_landed: true } : {}),
          ...(frozen.downgraded.length > 0 ? { convergence_downgrades: frozen.downgraded } : {}),
          ...(frozen.rekeyedIds.length > 0 ? { rekeyed_finding_ids: frozen.rekeyedIds } : {}),
        }),
        endedAt: endIso,
      });
      store.upsertCase({ ...caseRec, planHash, status: approved ? "approve" : "revise", round, updatedAt: endIso });

      const payload = okOutput("oracle plan", {
        caseId,
        round,
        planMaxRounds,
        result: effectiveResult,
        rawResult: conclusion.result,
        softLanded,
        planPath: planAbs,
        planHash,
        findings,
        resolvedPriorIds,
        advisoryWatchpointIds,
        downgraded: frozen.downgraded,
        points,
        ...pickFields(pick),
      });
      const sameFamNote = formatSameFamilySuffix(oracleMode, pick, "tag");
      const softTag = softLanded
        ? `, soft-landed at round ${round}/${planMaxRounds}`
        : `, round ${round}/${planMaxRounds}`;
      const bodyText = formatPlanFindingsForDisplay(findings, { softLanded, legacyPoints: points });
      const nextHint = !approved
        ? `\nNext: address ONLY blockers in "${target}" and re-run \`owlgate oracle plan ${target}\` ` +
          `(optionally pass \`--note "<rationale>"\`).`
        : "";
      const head = `${effectiveResult} (${caseId}${softTag}, ${pick.agent}/${pick.model}${sameFamNote})`;
      return {
        exitCode: approved ? 0 : 1,
        output: payload.output,
        plainText: `${head}${bodyText ? `\n${bodyText}` : ""}${nextHint}\n`,
      };
    }

    if (sub === "decide") {
      if (!target) {
        return errorOutput("oracle decide", "MISSING_OPTIONS_FILE", "Usage: owlgate oracle decide <options-file>", 2);
      }
      const optAbs = resolve(ctx.cwd, target);
      if (!existsSync(optAbs)) {
        return errorOutput("oracle decide", "OPTIONS_NOT_FOUND", `Options file not found: ${optAbs}`, 2);
      }
      const parsedOpts = parseOptionsFile(optAbs);
      if (!parsedOpts || parsedOpts.options.length < 2) {
        return errorOutput(
          "oracle decide",
          "INSUFFICIENT_OPTIONS",
          "Oracle L1 decide requires at least 2 distinct options with non-empty `id`.",
          2,
        );
      }
      const presence = store.getSetting("presence") === "resting" ? "resting" : "online";
      if (presence === "online") {
        const res = okOutput("oracle decide", {
          presence,
          result: "ask_human",
          reason: "Presence is online; deferring L1 decision to human without invoking Oracle.",
        });
        return { exitCode: 3, output: res.output, plainText: "ask_human (presence=online)\n" };
      }
      const prep = await prepareOracleDispatch({
        command: "oracle decide",
        store,
        repoRoot,
        ctx,
        orca,
        isFake,
        explicitFrom,
        fromTerminal,
      });
      if (!prep.ok) return prep.result;
      const { policy, pick, oracleMode } = prep;

      const caseId = `dec-${randomUUID().slice(0, 8)}`;
      const now = new Date().toISOString();
      const caseRec: CaseRecord = {
        caseId,
        role: "oracle",
        kind: "decide",
        repo,
        branch,
        worktreePath: normalizeWorktreePath(repoRoot),
        status: "running",
        round: 1,
        baseSha: null,
        lastReviewedSha: null,
        planPath: optAbs,
        planHash: null,
        createdAt: now,
        updatedAt: now,
      };
      const template = loadOraclePromptTemplate(repoRoot, "oracle-decide.md");
      const dispatched = await dispatchOracleSession({
        orca,
        store,
        repoRoot,
        stateDir,
        caseRecord: caseRec,
        trigger: "manual",
        reason: `Oracle L1 decide (${parsedOpts.question})${formatSameFamilySuffix(oracleMode, pick, "reason")}`,
        pick,
        headSha: null,
        checkTamper: false,
        fromTerminal,
        cliVersion: ctx.cliVersion ?? null,
        promptHash: hashPromptTemplate(template),
        timeoutMinutes: timeoutOverride ?? resolveReviewConfig(policy).timeout_minutes,
        pollIntervalMs: ctx.pollIntervalMs ?? 2_000,
        validationContext: { kind: "decide", validOptionIds: parsedOpts.options.map((o) => o.id) },
        renderSpec: (conclusionPath, retryErrors) =>
          buildOracleDecideSpec({
            template,
            caseId,
            question: parsedOpts.question,
            ...(parsedOpts.context ? { context: parsedOpts.context } : {}),
            options: parsedOpts.options,
            conclusionPath,
            ...(retryErrors ? { retryErrors } : {}),
          }),
      });
      if (!dispatched.ok) {
        return errorOutput("oracle decide", dispatched.code, dispatched.message, dispatched.exitCode);
      }

      const c = dispatched.conclusion;
      const decided = c.result === "DECIDE";
      store.upsertCase({ ...caseRec, status: decided ? "decided" : "human", updatedAt: new Date().toISOString() });
      const payload = okOutput("oracle decide", {
        caseId,
        presence,
        result: c.result,
        ...(c.option_id ? { option_id: c.option_id } : {}),
        ...(c.rollback_plan ? { rollback_plan: c.rollback_plan } : {}),
        ...pickFields(pick),
      });
      const sameFamNote = formatSameFamilySuffix(oracleMode, pick, "tag");
      const plainText = decided
        ? `DECIDE ${c.option_id} (${caseId}, ${pick.agent}/${pick.model}${sameFamNote})\n` +
          `rollback_plan: ${c.rollback_plan}\n`
        : `ESCALATE_HUMAN (${caseId}${sameFamNote})\n`;
      return { exitCode: decided ? 0 : 3, output: payload.output, plainText };
    }

    if (sub === "arbitrate") {
      if (!target) {
        return errorOutput("oracle arbitrate", "MISSING_CASE_ID", "Usage: owlgate oracle arbitrate <case_id>", 2);
      }
      const forge = ctx.forge ?? (await resolveRepoForgePort(repoRoot)).forge;
      const { authorFamily } = await resolveAuthor(ctx, explicitFrom);
      const arb = await runOracleArbitration({
        reviewCaseId: target,
        repoRoot,
        trigger: "manual",
        store,
        orca,
        forge,
        isFakeOrca: isFake,
        fromTerminal,
        stateDir,
        authorFamily,
        cliVersion: ctx.cliVersion ?? null,
        ...(ctx.env ? { env: ctx.env } : {}),
        ...(timeoutOverride !== undefined ? { timeoutMinutes: timeoutOverride } : {}),
        ...(ctx.pollIntervalMs !== undefined ? { pollIntervalMs: ctx.pollIntervalMs } : {}),
      });
      if (arb.outcome === "error") {
        return errorOutput("oracle arbitrate", "ARBITRATION_ERROR", arb.message, arb.exitCode);
      }
      return {
        exitCode: arb.exitCode,
        output: okOutput("oracle arbitrate", { ...arb }).output,
        plainText: `owlgate oracle arbitrate: ${arb.outcome} — ${arb.message}\n`,
      };
    }

    return errorOutput(
      "oracle",
      "INVALID_SUBCOMMAND",
      `Unsupported oracle subcommand "${sub ?? ""}". Expected: plan | decide | arbitrate`,
      2,
    );
  } finally {
    store.close();
  }
}

export async function handleV1Dispute(
  args: ParsedArgs,
  ctx: CliRuntimeContext,
): Promise<{ readonly exitCode: number; readonly output: CliOutput }> {
  const [, caseId, findingId] = args.positionals;
  const reason = stringFlag(args.flags, "reason")?.trim();
  if (!caseId || !findingId || !reason) {
    return errorOutput(
      "dispute",
      "INVALID_DISPUTE_ARGS",
      "Usage: owlgate dispute <case_id> <finding_id> --reason <text> [--arbitrate]",
      2,
    );
  }
  const repoRoot = resolveRepoRoot(stringFlag(args.flags, "repo-root") ?? ctx.cwd);
  const store = new SqliteV1Store(ctx.v1DbPath ?? defaultV1DbPath());
  const { orca, isFake } = resolveOrcaPort(ctx, repoRoot);
  const explicitFrom = stringFlag(args.flags, "from");
  const fromTerminal = explicitFrom ?? (ctx.env ?? process.env)["ORCA_TERMINAL_HANDLE"]?.trim();
  try {
    const reviewCase = store.getCase(caseId);
    const finding = store.getFinding(caseId, findingId);
    if (!reviewCase || !finding) {
      return errorOutput("dispute", "FINDING_NOT_FOUND", `Finding ${findingId} not found on case ${caseId}.`, 2);
    }
    store.upsertFinding({ ...finding, dispute: reason });
    const rounds = store.listRounds(caseId);
    const lastHandle = rounds[rounds.length - 1]?.terminalHandle ?? null;
    let forwarded = false;
    if (lastHandle) {
      const info = await orca.showTerminal(lastHandle);
      if (info && info.status !== "closed") {
        forwarded = (
          await orca.sendMessage({
            to: lastHandle,
            type: "handoff",
            subject: `Author dispute on ${findingId}`,
            body: `Case ${caseId}, finding ${findingId}: ${reason}`,
            ...(fromTerminal ? { fromTerminal } : {}),
          })
        ).ok;
      }
    }
    const loadedPolicy = loadPolicy(repoRoot, ctx.env ? { env: ctx.env } : undefined);
    const reviewCfg = loadedPolicy.ok ? resolveReviewConfig(loadedPolicy.policy) : null;
    const shouldArbitrate =
      boolFlag(args.flags, "arbitrate") ||
      shouldAutoArbitrateRound(reviewCase.round, countDecidedArbitrations(store, reviewCase.repo, caseId), {
        arbitrateAfter: reviewCfg?.arbitrate_after ?? 3,
        maxRounds: reviewCfg?.max_rounds ?? 6,
      });
    const baseData = { caseId, findingId, dispute: reason, forwardedToReviewer: forwarded };
    if (shouldArbitrate) {
      const forge = ctx.forge ?? (await resolveRepoForgePort(repoRoot)).forge;
      const { authorFamily } = await resolveAuthor(ctx, explicitFrom);
      const arb = await runOracleArbitration({
        reviewCaseId: caseId,
        repoRoot,
        trigger: "manual",
        store,
        orca,
        forge,
        isFakeOrca: isFake,
        fromTerminal,
        stateDir: ctx.stateDir ?? defaultV1StateDir(),
        authorFamily,
        cliVersion: ctx.cliVersion ?? null,
        ...(ctx.env ? { env: ctx.env } : {}),
        ...(ctx.pollIntervalMs !== undefined ? { pollIntervalMs: ctx.pollIntervalMs } : {}),
      });
      return { exitCode: arb.exitCode, output: okOutput("dispute", { ...baseData, arbitration: arb }).output };
    }
    return okOutput("dispute", { ...baseData, arbitrationTriggered: false });
  } finally {
    store.close();
  }
}

export function handleV1Presence(
  args: ParsedArgs,
  ctx: CliRuntimeContext,
): { readonly exitCode: number; readonly output: CliOutput } {
  const store = new SqliteV1Store(ctx.v1DbPath ?? defaultV1DbPath());
  try {
    const modeArg = args.positionals[1] === "set" ? args.positionals[2] : args.positionals[1];
    if (!modeArg || modeArg === "show" || modeArg === "status") {
      return okOutput("presence", { presence: store.getSetting("presence") === "resting" ? "resting" : "online" });
    }
    if (modeArg !== "online" && modeArg !== "resting") {
      return errorOutput("presence", "INVALID_PRESENCE", "Usage: owlgate presence online|resting", 2);
    }
    store.setSetting("presence", modeArg);
    return okOutput("presence", { presence: modeArg });
  } finally {
    store.close();
  }
}

export function handleV1PauseResume(
  action: "pause" | "resume",
  ctx: CliRuntimeContext,
): { readonly exitCode: number; readonly output: CliOutput } {
  const store = new SqliteV1Store(ctx.v1DbPath ?? defaultV1DbPath());
  try {
    const paused = action === "pause";
    store.setSetting("paused", paused ? "1" : "0");
    return okOutput(action, { paused });
  } finally {
    store.close();
  }
}
