import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parse as parseYaml } from "yaml";
import type { CliOutput, OracleConclusion } from "../../../contracts/index.js";
import {
  formatReviewStatusDescription,
  OWLGATE_REVIEW_CONTEXT,
  resolveRepoForgePort,
} from "../../../adapters/forge/status-port.js";
import { resolvePackagedAsset } from "../../../adapters/fs/package-asset.js";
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
import { deriveRetryRequestUUID, OrcaCliPort } from "../../../adapters/orca-cli/index.js";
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
  type AvailableModel,
} from "../../../kernel/policy.js";
import {
  shouldAutoArbitrateRound,
  stepReviewLoop,
  type ReviewState,
} from "../../../kernel/review-loop.js";
import type { ForgePort } from "../../../ports/forge.js";
import type { OrcaPort } from "../../../ports/orca.js";
import type { CaseRecord, RoundRecord, RoundTrigger } from "../../../ports/store.js";
import { boolFlag, errorOutput, okOutput, stringFlag, type ParsedArgs } from "../args.js";
import type { CliRuntimeContext } from "../context.js";
import { checkGateInitiationWithDb } from "./guidance-cmd.js";
import {
  isWorktreeTampered,
  pollWorkerUntilDone,
  resolveAuthor,
  resolveSessionIdForTerminal,
} from "./review-helpers.js";

function loadOraclePromptTemplate(repoRoot: string, name: "oracle-plan.md" | "oracle-decide.md" | "oracle-arbitrate.md"): string {
  const local = join(repoRoot, "prompts", name);
  if (existsSync(local)) return readFileSync(local, "utf8");
  const packaged = resolvePackagedAsset("prompts", name);
  if (packaged && existsSync(packaged)) return readFileSync(packaged, "utf8");
  return `# OwlGate Oracle (${name})\nStay read-only, write valid JSON to conclusion_path, and run worker_done.`;
}

function buildOrcaPort(ctx: CliRuntimeContext, repoRoot: string): { readonly orca: OrcaPort; readonly isFake: boolean } {
  if (!ctx.orca) return { orca: new OrcaCliPort({ defaultCwd: repoRoot }), isFake: false };
  const fb = new OrcaCliPort({ defaultCwd: repoRoot });
  const p = ctx.orca;
  return {
    isFake: true,
    orca: {
      version: () => (p.version ? p.version() : fb.version()),
      listInstalledAgents: (e) => (p.listInstalledAgents ? p.listInstalledAgents(e) : fb.listInstalledAgents(e)),
      listModels: (a, e) => (p.listModels ? p.listModels(a, e) : fb.listModels(a, e)),
      listAgents: (w) => (p.listAgents ? p.listAgents(w) : fb.listAgents(w)),
      workerStart: (r) => (p.workerStart ? p.workerStart(r) : fb.workerStart(r)),
      workerRead: (r) => (p.workerRead ? p.workerRead(r) : fb.workerRead(r)),
      sendMessage: (r) => (p.sendMessage ? p.sendMessage(r) : fb.sendMessage(r)),
      readInbox: (t) => (p.readInbox ? p.readInbox(t) : fb.readInbox(t)),
      replyMessage: (r) => (p.replyMessage ? p.replyMessage(r) : fb.replyMessage(r)),
      showTerminal: (t) => (p.showTerminal ? p.showTerminal(t) : fb.showTerminal(t)),
      closeTerminal: (t, o) => (p.closeTerminal ? p.closeTerminal(t, o) : fb.closeTerminal(t, o)),
    },
  };
}

async function listAvailableModels(orca: OrcaPort): Promise<AvailableModel[]> {
  const installed = await orca.listInstalledAgents();
  const out: AvailableModel[] = [];
  for (const a of installed) {
    const models = await orca.listModels(a.id);
    for (const m of models) out.push({ agent: m.agent, model: m.model, family: m.family });
  }
  return out;
}

const PLAN_CASE_REUSE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

function persistPlanFindings(
  store: SqliteV1Store,
  caseId: string,
  round: number,
  conclusion: OracleConclusion,
  options: { readonly cleanApprove: boolean },
): void {
  const existing = store.listFindings(caseId);
  const existingById = new Map(existing.map((f) => [f.findingId, f]));

  for (const resolvedId of conclusion.resolved_prior_ids ?? []) {
    const prev = existingById.get(resolvedId);
    if (prev) {
      store.upsertFinding({ ...prev, lastRound: round, status: "resolved" });
      existingById.set(resolvedId, { ...prev, lastRound: round, status: "resolved" });
    }
  }

  for (const f of conclusion.findings ?? []) {
    const prev = existingById.get(f.id);
    const nextRec = {
      caseId,
      findingId: f.id,
      firstRound: prev?.firstRound ?? round,
      lastRound: round,
      severity: f.severity,
      file: f.section,
      line: null,
      claim: f.claim,
      acceptanceCriteria: f.acceptance_criteria ?? prev?.acceptanceCriteria ?? null,
      status: "open" as const,
      dispute: prev?.dispute ?? null,
      rulingReason: prev?.rulingReason ?? null,
    };
    store.upsertFinding(nextRec);
    existingById.set(f.id, nextRec);
  }

  if (options.cleanApprove) {
    for (const prev of existingById.values()) {
      if (prev.status === "open" && prev.severity === "blocker") {
        store.upsertFinding({ ...prev, lastRound: round, status: "resolved" });
      }
    }
  }
}

function collectPriorPlanHashes(store: SqliteV1Store, priorCase: CaseRecord): ReadonlySet<string> {
  const hashes = new Set<string>();
  if (priorCase.planHash) hashes.add(priorCase.planHash);
  for (const r of store.listRounds(priorCase.caseId)) {
    if (!r.result) continue;
    try {
      const parsed = JSON.parse(r.result) as { plan_hash?: unknown };
      if (typeof parsed.plan_hash === "string" && parsed.plan_hash.trim().length > 0) {
        hashes.add(parsed.plan_hash.trim());
      }
    } catch {
    }
  }
  return hashes;
}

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
  readonly pick: { readonly agent: string; readonly model: string; readonly effort: "low" | "medium" | "high" | "xhigh"; readonly family: string };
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
}): Promise<
  | {
      readonly ok: true;
      readonly conclusion: OracleConclusion;
      readonly terminalHandle: string;
      readonly sessionId: string | null;
      readonly roundRecord: RoundRecord;
    }
  | { readonly ok: false; readonly exitCode: number; readonly code: string; readonly message: string }
> {
  const round = input.round ?? input.caseRecord.round ?? 1;
  const roundDir = join(input.stateDir, "cases", input.caseRecord.caseId, `round-${round}`);
  mkdirSync(roundDir, { recursive: true });
  const specPath = join(roundDir, "spec.md");
  const conclusionPath = join(roundDir, "conclusion.json");
  const startedAt = new Date().toISOString();

  const persistFailureCase = (fallbackStatus: CaseRecord["status"], endIso: string): void => {
    if (input.restoreOnFailure) {
      input.store.upsertCase({
        ...input.caseRecord,
        status: input.restoreOnFailure.status,
        round: input.restoreOnFailure.round,
        updatedAt: endIso,
      });
    } else {
      input.store.upsertCase({
        ...input.caseRecord,
        status: fallbackStatus,
        round,
        updatedAt: endIso,
      });
    }
  };

  input.store.upsertCase({ ...input.caseRecord, status: "running", round, updatedAt: startedAt });

  const attemptSeed = randomUUID().slice(0, 8);
  let retryCount = 0;
  let retryErrors: readonly string[] | undefined;
  let activeTerminal: string | null = null;
  let activeRunId: string | undefined;
  let sessionId: string | null = null;

  while (true) {
    if (existsSync(conclusionPath)) rmSync(conclusionPath, { force: true });
    writeFileSync(specPath, input.renderSpec(conclusionPath, retryErrors), "utf8");

    const seed =
      retryCount === 0
        ? `${input.caseRecord.caseId}:${round}:${attemptSeed}`
        : `${input.caseRecord.caseId}:${round}:${attemptSeed}:retry${retryCount}`;
    const startRes = await input.orca.workerStart({
      specPath,
      agent: input.pick.agent,
      ...(activeTerminal
        ? { terminal: activeTerminal }
        : { worktree: "current", model: input.pick.model, effort: input.pick.effort }),
      ...(activeRunId ? { runId: activeRunId } : {}),
      retryRequestId: deriveRetryRequestUUID(seed),
      keepOpen: true,
      ...(input.fromTerminal ? { fromTerminal: input.fromTerminal } : {}),
      cwd: input.repoRoot,
    });

    const accepted =
      (startRes.status === "ready" || startRes.recoverableStartUnknown) &&
      Boolean(startRes.dispatchId) &&
      Boolean(startRes.terminal);
    if (!accepted || !startRes.dispatchId || !startRes.terminal) {
      persistFailureCase("error", new Date().toISOString());
      return {
        ok: false,
        exitCode: 10,
        code: "ORCA_DISPATCH_FAILED",
        message: startRes.errorMessage ?? `Failed to start Oracle worker (${startRes.notes.join("; ")})`,
      };
    }

    activeTerminal = startRes.terminal;
    activeRunId = startRes.runId ?? activeRunId;
    sessionId = (await resolveSessionIdForTerminal(input.orca, activeTerminal)) ?? sessionId;

    const roundRec: RoundRecord = {
      caseId: input.caseRecord.caseId,
      round,
      headSha: input.headSha,
      trigger: input.trigger,
      ruleIndex: null,
      reason: input.reason,
      agent: input.pick.agent,
      model: input.pick.model,
      effort: input.pick.effort,
      family: input.pick.family,
      cliVersion: input.cliVersion ?? null,
      promptHash: input.promptHash ?? null,
      orcaRunId: activeRunId ?? null,
      orcaTaskId: startRes.taskId ?? null,
      orcaDispatchId: startRes.dispatchId,
      terminalHandle: activeTerminal,
      sessionId,
      result: null,
      startedAt,
      endedAt: null,
    };
    input.store.upsertRound(roundRec);

    const poll = await pollWorkerUntilDone({
      orca: input.orca,
      dispatchId: startRes.dispatchId,
      runId: activeRunId,
      repoRoot: input.repoRoot,
      headSha: input.headSha ?? "",
      checkTamper: input.checkTamper,
      timeoutMs: Math.round(input.timeoutMinutes * 60_000),
      pollIntervalMs: input.pollIntervalMs,
    });

    if (input.checkTamper && input.headSha && (poll.kind === "tampered" || isWorktreeTampered(input.repoRoot, input.headSha))) {
      const endIso = new Date().toISOString();
      persistFailureCase("tampered", endIso);
      input.store.upsertRound({ ...roundRec, endedAt: endIso });
      await input.orca.closeTerminal(activeTerminal, { tab: true }).catch(() => {});
      return { ok: false, exitCode: 5, code: "WORKTREE_TAMPERED", message: "Worktree changed during Oracle run." };
    }
    if (poll.kind === "timeout") {
      const endIso = new Date().toISOString();
      persistFailureCase("error", endIso);
      input.store.upsertRound({ ...roundRec, endedAt: endIso });
      await input.orca.closeTerminal(activeTerminal, { tab: true }).catch(() => {});
      return { ok: false, exitCode: 10, code: "ORACLE_TIMEOUT", message: `Oracle timed out after ${input.timeoutMinutes}m.` };
    }
    if (poll.kind === "question") {
      const endIso = new Date().toISOString();
      persistFailureCase("human", endIso);
      input.store.upsertRound({ ...roundRec, endedAt: endIso });
      await input.orca.closeTerminal(activeTerminal, { tab: true }).catch(() => {});
      return {
        ok: false,
        exitCode: 3,
        code: "ORACLE_QUESTION",
        message: `Oracle asked a question requiring human input: ${poll.questionBody ?? ""}`,
      };
    }

    let parsed: unknown = null;
    let parseErrors: string[] = [];
    if (!existsSync(conclusionPath)) {
      parseErrors = [`Oracle conclusion file missing at ${conclusionPath}`];
    } else {
      try {
        parsed = JSON.parse(readFileSync(conclusionPath, "utf8"));
      } catch (err) {
        parseErrors = [`Invalid JSON in Oracle conclusion: ${err instanceof Error ? err.message : String(err)}`];
      }
    }

    const hydrated = parseErrors.length === 0 && input.hydrateRaw ? input.hydrateRaw(parsed) : parsed;
    const validated =
      parseErrors.length === 0
        ? validateOracleConclusionSemantics(hydrated, input.validationContext)
        : ({ ok: false, errors: parseErrors } as const);

    if (!validated.ok) {
      if (retryCount < 1) {
        retryCount += 1;
        retryErrors = validated.errors;
        continue;
      }
      const endIso = new Date().toISOString();
      persistFailureCase("human", endIso);
      input.store.upsertRound({ ...roundRec, endedAt: endIso });
      await input.orca.closeTerminal(activeTerminal, { tab: true }).catch(() => {});
      return {
        ok: false,
        exitCode: 3,
        code: "INVALID_ORACLE_CONCLUSION",
        message: `Oracle conclusion invalid after retry: ${validated.errors.join("; ")}`,
      };
    }

    const endIso = new Date().toISOString();
    const completedRound: RoundRecord = {
      ...roundRec,
      result: JSON.stringify(validated.conclusion),
      endedAt: endIso,
    };
    input.store.upsertRound(completedRound);
    await input.orca.closeTerminal(activeTerminal, { tab: true }).catch(() => {});
    return {
      ok: true,
      conclusion: validated.conclusion,
      terminalHandle: activeTerminal,
      sessionId,
      roundRecord: completedRound,
    };
  }
}

export interface ArbitrationRunResult {
  readonly exitCode: number;
  readonly oracleCaseId: string;
  readonly reviewCaseId: string;
  readonly outcome: "pass_by_arbitration" | "block" | "escalate_human" | "error";
  readonly rulings: readonly { readonly finding_id: string; readonly ruling: "upheld" | "overruled"; readonly reason: string }[];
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
  const reviewCase = input.store.getCase(input.reviewCaseId);
  if (!reviewCase) {
    return {
      exitCode: 2,
      oracleCaseId: "",
      reviewCaseId: input.reviewCaseId,
      outcome: "error",
      rulings: [],
      arbitrationsCount: 0,
      message: `Review case "${input.reviewCaseId}" not found.`,
    };
  }

  if (reviewCase.branch) {
    const latestForBranch = input.store.findLatestCase({
      role: "reviewer",
      kind: "review",
      repo: reviewCase.repo,
      branch: reviewCase.branch,
    });
    if (latestForBranch && latestForBranch.caseId !== reviewCase.caseId) {
      return {
        exitCode: 2,
        oracleCaseId: "",
        reviewCaseId: reviewCase.caseId,
        outcome: "error",
        rulings: [],
        arbitrationsCount: 0,
        message: `Review case "${reviewCase.caseId}" has been superseded by "${latestForBranch.caseId}".`,
      };
    }
  }

  const allFindings = input.store.listFindings(reviewCase.caseId);
  const openFindings = allFindings.filter(
    (f) => (f.status === "open" || f.status === "upheld") && f.severity === "blocker",
  );
  if (openFindings.length === 0) {
    if (reviewCase.status === "block") {
      const endIso = new Date().toISOString();
      input.store.upsertCase({ ...reviewCase, status: "pass", updatedAt: endIso });
      const rounds = input.store.listRounds(reviewCase.caseId);
      const lastRevTerminal = rounds[rounds.length - 1]?.terminalHandle ?? null;
      if (lastRevTerminal) {
        await input.orca.closeTerminal(lastRevTerminal, { tab: true }).catch(() => {});
      }
      if (reviewCase.lastReviewedSha) {
        await input.forge
          .setCommitStatus({
            sha: reviewCase.lastReviewedSha,
            context: OWLGATE_REVIEW_CONTEXT,
            state: "success",
            description: formatReviewStatusDescription("无剩余阻断项，审查通过", reviewCase.caseId),
          })
          .catch(() => {});
      }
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
  if (!loadedPolicy.ok) {
    return {
      exitCode: 2,
      oracleCaseId: "",
      reviewCaseId: reviewCase.caseId,
      outcome: "error",
      rulings: [],
      arbitrationsCount: 0,
      message: loadedPolicy.error,
    };
  }

  const available = await listAvailableModels(input.orca);
  const reviewRounds = input.store.listRounds(reviewCase.caseId);
  const blockingReviewerFamily = reviewRounds[reviewRounds.length - 1]?.family ?? null;
  const pick = pickOracleModel(loadedPolicy.policy, available, {
    authorFamily: input.authorFamily ?? null,
    avoidFamily: blockingReviewerFamily,
  });
  const oracleMode = resolveCrossFamilyConfig(loadedPolicy.policy).oracle;
  if (!pick) {
    return {
      exitCode: 4,
      oracleCaseId: "",
      reviewCaseId: reviewCase.caseId,
      outcome: "error",
      rulings: [],
      arbitrationsCount: 0,
      message: "No available model matches `roles.oracle` candidates.",
    };
  }

  if (!input.isFakeOrca && !input.fromTerminal) {
    return {
      exitCode: 2,
      oracleCaseId: "",
      reviewCaseId: reviewCase.caseId,
      outcome: "error",
      rulings: [],
      arbitrationsCount: 0,
      message: "Must run inside an Orca terminal (ORCA_TERMINAL_HANDLE) or pass `--from <handle>`.",
    };
  }

  const priorArbs = input.store
    .listCases({ role: "oracle", kind: "arbitrate", repo: reviewCase.repo })
    .filter((c) => c.planPath === reviewCase.caseId && c.status === "decided").length;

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
      diffExcerpt = runGitRaw(input.repoRoot, ["diff", reviewCase.baseSha, reviewCase.lastReviewedSha]);
    } catch {
      diffExcerpt = null;
    }
  }

  const template = loadOraclePromptTemplate(input.repoRoot, "oracle-arbitrate.md");
  const promptHash = createHash("sha256").update(template).digest("hex").slice(0, 12);
  const reviewCfg = resolveReviewConfig(loadedPolicy.policy);
  const sameFamSuffix =
    oracleMode === "prefer_cross" && pick.crossFamily === false
      ? pick.family === "unknown"
        ? `（未能确认跨家族，已选用未知家族 ${pick.model}）`
        : `（无可用跨家族模型，已用同家族 ${pick.model}）`
      : "";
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
    promptHash,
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
    return {
      exitCode: dispatched.exitCode,
      oracleCaseId,
      reviewCaseId: reviewCase.caseId,
      outcome: "error",
      rulings: [],
      arbitrationsCount: priorArbs,
      message: dispatched.message,
    };
  }

  const rulings = dispatched.conclusion.rulings ?? [];
  for (const r of rulings) {
    const prev = input.store.getFinding(reviewCase.caseId, r.finding_id);
    if (prev) {
      input.store.upsertFinding({
        ...prev,
        status: r.ruling,
        rulingReason: r.reason,
      });
    }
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

  const rounds = input.store.listRounds(reviewCase.caseId);
  const lastRevTerminal = rounds[rounds.length - 1]?.terminalHandle ?? null;

  if (step.action.kind === "pass_by_arbitration") {
    input.store.upsertCase({ ...reviewCase, status: "pass", updatedAt: endIso });
    if (lastRevTerminal) {
      await input.orca.closeTerminal(lastRevTerminal, { tab: true }).catch(() => {});
    }
    if (reviewCase.lastReviewedSha) {
      await input.forge
        .setCommitStatus({
          sha: reviewCase.lastReviewedSha,
          context: OWLGATE_REVIEW_CONTEXT,
          state: "success",
          description: formatReviewStatusDescription("经 Oracle 仲裁通过", reviewCase.caseId),
        })
        .catch(() => {});
    }
    return {
      exitCode: 0,
      oracleCaseId,
      reviewCaseId: reviewCase.caseId,
      outcome: "pass_by_arbitration",
      rulings,
      arbitrationsCount: step.nextState.arbitrations,
      model: { agent: pick.agent, model: pick.model, family: pick.family, crossFamily: pick.crossFamily },
      message: `经 Oracle 仲裁通过 (${oracleCaseId})${sameFamSuffix}`,
    };
  }

  if (step.action.kind === "escalate_human") {
    input.store.upsertCase({ ...reviewCase, status: "human", updatedAt: endIso });
    if (lastRevTerminal) {
      await input.orca.closeTerminal(lastRevTerminal, { tab: true }).catch(() => {});
    }
    if (reviewCase.lastReviewedSha) {
      await input.forge
        .setCommitStatus({
          sha: reviewCase.lastReviewedSha,
          context: OWLGATE_REVIEW_CONTEXT,
          state: "failure",
          description: formatReviewStatusDescription("二次仲裁仍有成立项，转人工处理", reviewCase.caseId),
        })
        .catch(() => {});
    }
    return {
      exitCode: 3,
      oracleCaseId,
      reviewCaseId: reviewCase.caseId,
      outcome: "escalate_human",
      rulings,
      arbitrationsCount: step.nextState.arbitrations,
      model: { agent: pick.agent, model: pick.model, family: pick.family, crossFamily: pick.crossFamily },
      message: `${step.action.reason}${sameFamSuffix}`,
    };
  }

  input.store.upsertCase({ ...reviewCase, status: "block", updatedAt: endIso });
  if (reviewCase.lastReviewedSha) {
    await input.forge
      .setCommitStatus({
        sha: reviewCase.lastReviewedSha,
        context: OWLGATE_REVIEW_CONTEXT,
        state: "failure",
        description: formatReviewStatusDescription("Oracle 仲裁维持部分问题", reviewCase.caseId),
      })
      .catch(() => {});
  }
  return {
    exitCode: 1,
    oracleCaseId,
    reviewCaseId: reviewCase.caseId,
    outcome: "block",
    rulings,
    arbitrationsCount: step.nextState.arbitrations,
    model: { agent: pick.agent, model: pick.model, family: pick.family, crossFamily: pick.crossFamily },
    message: `Oracle arbitration upheld ${step.nextState.openFindings.length} finding(s) (${oracleCaseId}).${sameFamSuffix}`,
  };
}

function parseOptionsFile(filePath: string): {
  readonly question: string;
  readonly context?: string;
  readonly options: readonly DecisionOptionInput[];
} | null {
  const raw = readFileSync(filePath, "utf8");
  const parsed = parseYaml(raw) as unknown;
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const obj = parsed as Record<string, unknown>;
  const rawOpts = obj["options"];
  if (!Array.isArray(rawOpts)) return null;
  const options: DecisionOptionInput[] = [];
  const seen = new Set<string>();
  for (const item of rawOpts) {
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
  const question = typeof obj["question"] === "string" && obj["question"].trim() ? obj["question"].trim() : "Select the best reversible option";
  const context = typeof obj["context"] === "string" && obj["context"].trim() ? obj["context"].trim() : undefined;
  return { question, ...(context ? { context } : {}), options };
}

export async function handleOracle(
  args: ParsedArgs,
  ctx: CliRuntimeContext,
): Promise<{ readonly exitCode: number; readonly output: CliOutput; readonly plainText?: string }> {
  const gateCheck = checkGateInitiationWithDb(ctx);
  if (!gateCheck.allowed) {
    return errorOutput("oracle", "RECURSIVE_GATE_BLOCKED", gateCheck.reason, 2);
  }
  const sub = args.positionals[1];
  const target = args.positionals[2];
  const repoRoot = resolveRepoRoot(stringFlag(args.flags, "repo-root") ?? ctx.cwd);
  const repo = parseRepoSlugFromUrl(resolveOriginUrl(repoRoot), resolvePrimaryRepoName(repoRoot));
  const branch = resolveCurrentBranch(repoRoot);
  const store = new SqliteV1Store(ctx.v1DbPath ?? defaultV1DbPath());
  const { orca, isFake } = buildOrcaPort(ctx, repoRoot);
  const stateDir = ctx.stateDir ?? defaultV1StateDir();
  const explicitFrom = stringFlag(args.flags, "from");
  const fromTerminal = explicitFrom ?? (ctx.env ?? process.env)["ORCA_TERMINAL_HANDLE"]?.trim();
  const timeoutRaw = stringFlag(args.flags, "timeout");
  const timeoutOverride = timeoutRaw ? Number.parseFloat(timeoutRaw) : undefined;

  try {
    if (sub === "plan") {
      if (!target) {
        return errorOutput("oracle plan", "MISSING_PLAN_FILE", "Usage: owlgate oracle plan <file>", 2);
      }
      const planAbs = resolve(ctx.cwd, target);
      if (!existsSync(planAbs)) {
        return errorOutput("oracle plan", "PLAN_NOT_FOUND", `Plan file not found: ${planAbs}`, 2);
      }
      if (store.getSetting("paused") === "1") {
        return errorOutput("oracle plan", "PAUSED", "owlgate dispatches are paused; run `owlgate resume`.", 2);
      }
      const loadedPolicy = loadPolicy(repoRoot, ctx.env ? { env: ctx.env } : undefined);
      if (!loadedPolicy.ok) {
        return errorOutput("oracle plan", "POLICY_CONFIG_ERROR", loadedPolicy.error, 2);
      }
      const available = await listAvailableModels(orca);
      const { authorFamily } = await resolveAuthor(ctx, explicitFrom);
      const pick = pickOracleModel(loadedPolicy.policy, available, { authorFamily });
      const oracleMode = resolveCrossFamilyConfig(loadedPolicy.policy).oracle;
      if (!pick) {
        return errorOutput("oracle plan", "NO_AVAILABLE_MODEL", "No available model matches `roles.oracle`.", 4);
      }
      if (!isFake && !fromTerminal) {
        return errorOutput("oracle plan", "NO_ORCA_TERMINAL", "Must run inside an Orca terminal or pass `--from`.", 2);
      }

      const planContent = readFileSync(planAbs, "utf8");
      const planHash = createHash("sha256").update(planContent).digest("hex");
      const authorNote = stringFlag(args.flags, "note")?.trim() || null;
      const oracleCfg = resolveOracleConfig(loadedPolicy.policy);
      const planMaxRounds = oracleCfg.plan_max_rounds;

      const normPlanPath = normalizeWorktreePath(planAbs);
      const latestPlanCase =
        store
          .listCases({ role: "oracle", kind: "plan", repo, branch, limit: 20 })
          .find((c) => c.planPath !== null && normalizeWorktreePath(c.planPath) === normPlanPath) ?? null;
      const nowMs = Date.now();
      const latestUpdatedMs = latestPlanCase ? Date.parse(latestPlanCase.updatedAt) : Number.NaN;
      const candidateReusable =
        latestPlanCase &&
        latestPlanCase.status === "revise" &&
        Number.isFinite(latestUpdatedMs) &&
        nowMs - latestUpdatedMs <= PLAN_CASE_REUSE_MAX_AGE_MS
          ? latestPlanCase
          : null;
      const candidateHasStructuredContext = candidateReusable
        ? store
            .listFindings(candidateReusable.caseId)
            .some((f) => f.status === "open" && f.severity === "blocker") ||
          existsSync(
            join(
              stateDir,
              "cases",
              candidateReusable.caseId,
              `round-${candidateReusable.round}`,
              "plan-snapshot.md",
            ),
          )
        : false;
      const reusableCase = candidateHasStructuredContext ? candidateReusable : null;

      if (reusableCase && !authorNote) {
        const priorHashes = collectPriorPlanHashes(store, reusableCase);
        if (priorHashes.has(planHash)) {
          return errorOutput(
            "oracle plan",
            "UNCHANGED_PLAN",
            `Plan file "${target}" is unchanged from a prior round of ${reusableCase.caseId}. Revise the plan to address blockers or pass \`--note "<rationale>"\` before re-running.`,
            2,
          );
        }
      }

      const caseId = reusableCase?.caseId ?? `plan-${randomUUID().slice(0, 8)}`;
      const round = reusableCase ? reusableCase.round + 1 : 1;
      const now = new Date().toISOString();
      const headSha = (() => {
        try {
          return runGit(repoRoot, ["rev-parse", "HEAD"]);
        } catch {
          return null;
        }
      })();

      const allPriorFindings = reusableCase ? store.listFindings(caseId) : [];
      const priorOpenBlockers: PriorPlanFindingContext[] = allPriorFindings
        .filter((f) => f.status === "open" && f.severity === "blocker")
        .map((f) => ({
          id: f.findingId,
          severity: f.severity,
          section: f.file,
          claim: f.claim,
          acceptanceCriteria: f.acceptanceCriteria ?? null,
        }));
      const priorNonBlockers: PriorPlanFindingContext[] = allPriorFindings
        .filter((f) => f.severity !== "blocker")
        .map((f) => ({
          id: f.findingId,
          severity: f.severity,
          section: f.file,
          claim: f.claim,
          acceptanceCriteria: f.acceptanceCriteria ?? null,
        }));
      const reservedFindingIds = Array.from(new Set(allPriorFindings.map((f) => f.findingId)));

      const roundDir = join(stateDir, "cases", caseId, `round-${round}`);
      mkdirSync(roundDir, { recursive: true });
      writeFileSync(join(roundDir, "plan-snapshot.md"), planContent, "utf8");
      const prevSnapshotPath =
        round >= 2 ? join(stateDir, "cases", caseId, `round-${round - 1}`, "plan-snapshot.md") : null;
      const planDiff =
        prevSnapshotPath && existsSync(prevSnapshotPath)
          ? computePlanSectionDiff(readFileSync(prevSnapshotPath, "utf8"), planContent)
          : null;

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
      const promptHash = createHash("sha256").update(template).digest("hex").slice(0, 12);
      const reviewCfg = resolveReviewConfig(loadedPolicy.policy);
      const dispatched = await dispatchOracleSession({
        orca,
        store,
        repoRoot,
        stateDir,
        caseRecord: caseRec,
        round,
        ...(reusableCase ? { restoreOnFailure: { status: "revise" as const, round: reusableCase.round } } : {}),
        trigger: "manual",
        reason:
          oracleMode === "prefer_cross" && pick.crossFamily === false
            ? pick.family === "unknown"
              ? `Oracle plan review (${target}, R${round}/${planMaxRounds})（无可用跨家族模型，已用未知家族模型 ${pick.model}）`
              : `Oracle plan review (${target}, R${round}/${planMaxRounds})（无可用跨家族模型，已用同家族 ${pick.model}）`
            : `Oracle plan review (${target}, R${round}/${planMaxRounds})`,
        pick,
        headSha,
        checkTamper: false,
        fromTerminal,
        cliVersion: ctx.cliVersion ?? null,
        promptHash,
        timeoutMinutes: timeoutOverride ?? reviewCfg.timeout_minutes,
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
      if (!dispatched.ok) {
        return errorOutput("oracle plan", dispatched.code, dispatched.message, dispatched.exitCode);
      }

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

      persistPlanFindings(store, caseId, round, conclusion, { cleanApprove: approved && !softLanded });

      const endIso = new Date().toISOString();
      const persistedResult = {
        ...conclusion,
        plan_hash: planHash,
        plan_max_rounds: planMaxRounds,
        ...(softLanded ? { effective_result: "APPROVE", soft_landed: true } : {}),
        ...(frozen.downgraded.length > 0 ? { convergence_downgrades: frozen.downgraded } : {}),
        ...(frozen.rekeyedIds.length > 0 ? { rekeyed_finding_ids: frozen.rekeyedIds } : {}),
      };
      store.upsertRound({
        ...dispatched.roundRecord,
        result: JSON.stringify(persistedResult),
        endedAt: endIso,
      });
      store.upsertCase({
        ...caseRec,
        planHash,
        status: approved ? "approve" : "revise",
        round,
        updatedAt: endIso,
      });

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
        agent: pick.agent,
        model: pick.model,
        effort: pick.effort,
        family: pick.family,
        crossFamily: pick.crossFamily,
      });
      const sameFamNote =
        oracleMode === "prefer_cross" && pick.crossFamily === false
          ? pick.family === "unknown"
            ? ` [未知家族 ${pick.model}]`
            : ` [已用同家族 ${pick.model}]`
          : "";
      const softLandTag = softLanded ? `, soft-landed at round ${round}/${planMaxRounds}` : `, round ${round}/${planMaxRounds}`;
      const bodyText = formatPlanFindingsForDisplay(findings, { softLanded, legacyPoints: points });
      const nextHint =
        !approved
          ? `\nNext: address ONLY blockers in "${target}" and re-run \`owlgate oracle plan ${target}\` (optionally pass \`--note "<rationale>"\`).`
          : "";
      return {
        exitCode: approved ? 0 : 1,
        output: payload.output,
        plainText: `${effectiveResult} (${caseId}${softLandTag}, ${pick.agent}/${pick.model}${sameFamNote})${bodyText ? `\n${bodyText}` : ""}${nextHint}\n`,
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

      if (store.getSetting("paused") === "1") {
        return errorOutput("oracle decide", "PAUSED", "owlgate dispatches are paused; run `owlgate resume`.", 2);
      }
      const loadedPolicy = loadPolicy(repoRoot, ctx.env ? { env: ctx.env } : undefined);
      if (!loadedPolicy.ok) {
        return errorOutput("oracle decide", "POLICY_CONFIG_ERROR", loadedPolicy.error, 2);
      }
      const available = await listAvailableModels(orca);
      const { authorFamily } = await resolveAuthor(ctx, explicitFrom);
      const pick = pickOracleModel(loadedPolicy.policy, available, { authorFamily });
      const oracleMode = resolveCrossFamilyConfig(loadedPolicy.policy).oracle;
      if (!pick) {
        return errorOutput("oracle decide", "NO_AVAILABLE_MODEL", "No available model matches `roles.oracle`.", 4);
      }
      if (!isFake && !fromTerminal) {
        return errorOutput("oracle decide", "NO_ORCA_TERMINAL", "Must run inside an Orca terminal or pass `--from`.", 2);
      }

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
      const promptHash = createHash("sha256").update(template).digest("hex").slice(0, 12);
      const reviewCfg = resolveReviewConfig(loadedPolicy.policy);
      const dispatched = await dispatchOracleSession({
        orca,
        store,
        repoRoot,
        stateDir,
        caseRecord: caseRec,
        trigger: "manual",
        reason:
          oracleMode === "prefer_cross" && pick.crossFamily === false
            ? pick.family === "unknown"
              ? `Oracle L1 decide (${parsedOpts.question})（无可用跨家族模型，已用未知家族模型 ${pick.model}）`
              : `Oracle L1 decide (${parsedOpts.question})（无可用跨家族模型，已用同家族 ${pick.model}）`
            : `Oracle L1 decide (${parsedOpts.question})`,
        pick,
        headSha: null,
        checkTamper: false,
        fromTerminal,
        cliVersion: ctx.cliVersion ?? null,
        promptHash,
        timeoutMinutes: timeoutOverride ?? reviewCfg.timeout_minutes,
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
      store.upsertCase({
        ...caseRec,
        status: decided ? "decided" : "human",
        updatedAt: new Date().toISOString(),
      });
      const payload = okOutput("oracle decide", {
        caseId,
        presence,
        result: c.result,
        ...(c.option_id ? { option_id: c.option_id } : {}),
        ...(c.rollback_plan ? { rollback_plan: c.rollback_plan } : {}),
        agent: pick.agent,
        model: pick.model,
        effort: pick.effort,
        family: pick.family,
        crossFamily: pick.crossFamily,
      });
      const sameFamNote =
        oracleMode === "prefer_cross" && pick.crossFamily === false
          ? pick.family === "unknown"
            ? ` [未知家族 ${pick.model}]`
            : ` [已用同家族 ${pick.model}]`
          : "";
      return {
        exitCode: decided ? 0 : 3,
        output: payload.output,
        plainText: decided
          ? `DECIDE ${c.option_id} (${caseId}, ${pick.agent}/${pick.model}${sameFamNote})\nrollback_plan: ${c.rollback_plan}\n`
          : `ESCALATE_HUMAN (${caseId}${sameFamNote})\n`,
      };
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
      const payload = okOutput("oracle arbitrate", { ...arb });
      return {
        exitCode: arb.exitCode,
        output: payload.output,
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
  const caseId = args.positionals[1];
  const findingId = args.positionals[2];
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
  const { orca, isFake } = buildOrcaPort(ctx, repoRoot);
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
        const sent = await orca.sendMessage({
          to: lastHandle,
          type: "handoff",
          subject: `Author dispute on ${findingId}`,
          body: `Case ${caseId}, finding ${findingId}: ${reason}`,
          ...(fromTerminal ? { fromTerminal } : {}),
        });
        forwarded = sent.ok;
      }
    }

    const loadedPolicy = loadPolicy(repoRoot, ctx.env ? { env: ctx.env } : undefined);
    const reviewCfg = loadedPolicy.ok ? resolveReviewConfig(loadedPolicy.policy) : null;
    const priorDecidedArbs = store
      .listCases({ role: "oracle", kind: "arbitrate", repo: reviewCase.repo })
      .filter((c) => c.planPath === caseId && c.status === "decided").length;
    const shouldArbitrate =
      boolFlag(args.flags, "arbitrate") ||
      shouldAutoArbitrateRound(reviewCase.round, priorDecidedArbs, {
        arbitrateAfter: reviewCfg?.arbitrate_after ?? 3,
        maxRounds: reviewCfg?.max_rounds ?? 6,
      });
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
      return {
        exitCode: arb.exitCode,
        output: okOutput("dispute", {
          caseId,
          findingId,
          dispute: reason,
          forwardedToReviewer: forwarded,
          arbitration: arb,
        }).output,
      };
    }

    return okOutput("dispute", {
      caseId,
      findingId,
      dispute: reason,
      forwardedToReviewer: forwarded,
      arbitrationTriggered: false,
    });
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
    const p1 = args.positionals[1];
    const modeArg = p1 === "set" ? args.positionals[2] : p1;
    if (!modeArg || modeArg === "show" || modeArg === "status") {
      const current = store.getSetting("presence") === "resting" ? "resting" : "online";
      return okOutput("presence", { presence: current });
    }
    if (modeArg !== "online" && modeArg !== "resting") {
      return errorOutput("presence", "INVALID_PRESENCE", 'Usage: owlgate presence online|resting', 2);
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
