import { randomUUID } from "node:crypto";
import { join } from "node:path";
import type { CliOutput, ReviewerConclusion } from "../../../contracts/index.js";
import {
  formatReviewStatusDescription,
  OWLGATE_REVIEW_CONTEXT,
  resolveRepoForgePort,
} from "../../../adapters/forge/status-port.js";
import { PicomatchGlobMatcher } from "../../../adapters/fs/l2-rules.js";
import { normalizeWorktreePath } from "../../../adapters/fs/path.js";
import { loadBundledL2Rules } from "../../../adapters/fs/policy.js";
import {
  isCommitAncestor,
  parseRepoSlugFromUrl,
  resolveCurrentBranch,
  resolveOriginUrl,
  resolvePrimaryRepoName,
  resolveRepoRoot,
  runGit,
  runGitRaw,
} from "../../../adapters/git/index.js";
import { defaultV1DbPath, defaultV1StateDir, SqliteV1Store } from "../../../adapters/sqlite/store.js";
import { decide, resolveReviewConfig } from "../../../kernel/policy.js";
import { stepReviewLoop, type ReviewState } from "../../../kernel/review-loop.js";
import { assessRisk } from "../../../kernel/risk.js";
import {
  buildReviewerSpec,
  enforceRoundConvergenceFreeze,
  filterAlreadyOverruledFindings,
  formatFindingsForDisplay,
  hydratePriorBlockerAcceptanceCriteria,
  validateReviewerConclusionSemantics,
  type OverruledFindingContext,
} from "../../../kernel/roles.js";
import type { CommitStatusState, ForgeKind, ForgePort } from "../../../ports/forge.js";
import type { CaseRecord } from "../../../ports/store.js";
import { boolFlag, errorOutput, okOutput, stringFlag, type ParsedArgs } from "../args.js";
import type { CliRuntimeContext } from "../context.js";
import {
  computeIncrementalDeltaSinceReviewed,
  findCleanSyncPassedCase,
  findEffectiveLatestReviewCase,
  isRenamedWorktreeLineage,
} from "../../shared/clean-sync.js";
import { checkGateInitiationWithDb } from "./guidance-cmd.js";
import { runOracleArbitration } from "./oracle-cmd.js";
import {
  closeCaseLastTerminal,
  collectRangeChangedFiles,
  collectTerminalDispatchIds,
  countDecidedArbitrations,
  drainOwnedRunInbox,
  hashPromptTemplate,
  listAvailableModels,
  loadPolicyForRef,
  loadReviewerPromptTemplate,
  resolveAuthor,
  resolveOrcaPort,
  resolvePolicyDiffForRange,
  resolveReviewBaseDetails,
  runWorkerSessionLoop,
  SKIP_ESCAPE_COMMAND,
  teardownWorker,
  withSkipFooter,
} from "./review-helpers.js";

export interface ReviewCommandResult {
  readonly exitCode: number;
  readonly output: CliOutput;
  readonly plainText?: string;
}

const OVERRULED_LOOKBACK_MS = 14 * 24 * 60 * 60 * 1000;
const MAX_BRANCH_CASES_FOR_OVERRULED = 5;
const MAX_OVERRULED_CONTEXT_ITEMS = 30;

const normalizeFindingPath = (p: string | null): string | null =>
  p ? p.replace(/^\/+/, "").replace(/\\/g, "/") : null;

function failReview(
  code: string,
  message: string,
  exitCode: number,
  details?: Record<string, unknown>,
  extraLines: readonly string[] = [],
): ReviewCommandResult {
  return {
    ...errorOutput("review", code, message, exitCode, SKIP_ESCAPE_COMMAND, details),
    plainText: withSkipFooter([`owlgate review [${code}]: ${message}`, ...extraLines]),
  };
}

function collectBranchOverruledContext(
  store: SqliteV1Store,
  repoRoot: string,
  repo: string,
  branch: string,
  worktreePath: string,
  baseSha: string,
  headSha: string,
  hasExplicitBase: boolean,
  reusableCaseId: string | null,
  changedPathSet: ReadonlySet<string>,
): {
  readonly overruledContext: readonly OverruledFindingContext[];
  readonly caseOverruledIds: ReadonlySet<string>;
  readonly caseOverruledById: ReadonlyMap<string, OverruledFindingContext>;
} {
  const caseOverruledIds = new Set<string>();
  const caseOverruledById = new Map<string, OverruledFindingContext>();
  const seenKeys = new Set<string>();
  const out: OverruledFindingContext[] = [];
  const cutoffMs = Date.now() - OVERRULED_LOOKBACK_MS;
  const toCtx = (f: ReturnType<SqliteV1Store["listFindings"]>[number]): OverruledFindingContext => ({
    id: f.findingId,
    severity: f.severity,
    file: f.file,
    line: f.line,
    claim: f.claim,
    rulingReason: f.rulingReason,
  });
  const pushFinding = (ctx: OverruledFindingContext): void => {
    if (out.length >= MAX_OVERRULED_CONTEXT_ITEMS) return;
    const key = `${normalizeFindingPath(ctx.file) ?? ""}::${ctx.claim.trim().toLowerCase()}`;
    if (seenKeys.has(key)) return;
    seenKeys.add(key);
    out.push(ctx);
  };
  if (reusableCaseId) {
    for (const f of store.listFindings(reusableCaseId, "overruled")) {
      const ctx = toCtx(f);
      caseOverruledIds.add(f.findingId);
      caseOverruledById.set(f.findingId, ctx);
      pushFinding(ctx);
    }
  }
  const byBranch = store.listCases({
    role: "reviewer",
    kind: "review",
    repo,
    branch,
    limit: MAX_BRANCH_CASES_FOR_OVERRULED,
  });
  const seenCaseIds = new Set(byBranch.map((c) => c.caseId));
  const renamedWtCases = store
    .listCases({
      role: "reviewer",
      kind: "review",
      repo,
      worktreePath,
      limit: MAX_BRANCH_CASES_FOR_OVERRULED,
    })
    .filter((c) => !seenCaseIds.has(c.caseId) && isRenamedWorktreeLineage(repoRoot, c, headSha));
  const branchCases = [...byBranch, ...renamedWtCases];
  for (const prevCase of branchCases) {
    const sameOrAncestorBase =
      prevCase.baseSha === baseSha ||
      (!hasExplicitBase && Boolean(prevCase.baseSha && isCommitAncestor(repoRoot, prevCase.baseSha, baseSha)));
    if (prevCase.caseId === reusableCaseId || !sameOrAncestorBase) continue;
    const updatedMs = Date.parse(prevCase.updatedAt);
    if (Number.isFinite(updatedMs) && updatedMs < cutoffMs) continue;
    for (const f of store.listFindings(prevCase.caseId, "overruled")) {
      const nf = normalizeFindingPath(f.file);
      if (nf !== null && !changedPathSet.has(nf)) continue;
      pushFinding(toCtx(f));
    }
  }
  return { overruledContext: out, caseOverruledIds, caseOverruledById };
}

const runPinnedUnifiedDiff = (repoRoot: string, fromSha: string, toSha: string): string =>
  runGitRaw(repoRoot, [
    "-c", "core.quotePath=false", "diff", "--no-ext-diff", "--no-textconv", "--no-color",
    "--src-prefix=a/", "--dst-prefix=b/", fromSha, toSha,
  ]);

function persistFindingsFromConclusion(
  store: SqliteV1Store,
  caseId: string,
  round: number,
  conclusion: ReviewerConclusion,
): void {
  for (const id of conclusion.resolved_prior_ids) {
    const prev = store.getFinding(caseId, id);
    if (prev && prev.status !== "overruled") store.upsertFinding({ ...prev, lastRound: round, status: "resolved" });
  }
  for (const f of conclusion.findings) {
    const prev = store.getFinding(caseId, f.id);
    if (prev?.status === "overruled") continue;
    store.upsertFinding({
      caseId,
      findingId: f.id,
      firstRound: prev?.firstRound ?? round,
      lastRound: round,
      severity: prev?.status === "upheld" && prev.severity === "blocker" ? "blocker" : f.severity,
      file: f.file,
      line: f.line,
      claim: f.claim,
      acceptanceCriteria: f.acceptance_criteria ?? prev?.acceptanceCriteria ?? null,
      status: prev?.status === "upheld" ? "upheld" : "open",
      dispute: prev?.dispute ?? null,
      rulingReason: prev?.rulingReason ?? null,
    });
  }
}

interface ForgeStatusWriteSummary {
  readonly written: boolean;
  readonly kind: ForgeKind;
  readonly state: CommitStatusState;
  readonly message?: string;
}

async function resolveForge(ctx: CliRuntimeContext, repoRoot: string): Promise<ForgePort> {
  if (ctx.forge) return ctx.forge;
  try {
    return (await resolveRepoForgePort(repoRoot)).forge;
  } catch {
    return {
      kind: "generic-git",
      setCommitStatus: async () => ({ ok: false, message: "forge unavailable" }),
      getCommitStatus: async () => null,
      requireStatus: async () => ({ configured: false, manualSteps: [] }),
      getPullRequest: async () => null,
    };
  }
}

async function writeCommitStatusSafe(
  forge: ForgePort,
  sha: string,
  state: CommitStatusState,
  description: string,
): Promise<ForgeStatusWriteSummary> {
  try {
    const res = await forge.setCommitStatus({ sha, context: OWLGATE_REVIEW_CONTEXT, state, description });
    return { written: res.ok, kind: forge.kind, state, ...(res.message ? { message: res.message } : {}) };
  } catch (err) {
    return { written: false, kind: forge.kind, state, message: err instanceof Error ? err.message : String(err) };
  }
}

export async function handleReview(args: ParsedArgs, ctx: CliRuntimeContext): Promise<ReviewCommandResult> {
  const gateCheck = checkGateInitiationWithDb(ctx);
  if (!gateCheck.allowed) return failReview("RECURSIVE_GATE_BLOCKED", gateCheck.reason, 2);
  const repoRoot = resolveRepoRoot(stringFlag(args.flags, "repo-root") ?? ctx.cwd);
  const worktreePath = normalizeWorktreePath(repoRoot);
  const repo = parseRepoSlugFromUrl(resolveOriginUrl(repoRoot), resolvePrimaryRepoName(repoRoot));
  const branch = resolveCurrentBranch(repoRoot);
  const store = new SqliteV1Store(ctx.v1DbPath ?? defaultV1DbPath());
  const { orca, isFake } = resolveOrcaPort(ctx, repoRoot);
  const forge = await resolveForge(ctx, repoRoot);
  const cliVersion = ctx.cliVersion ?? null;

  const recordNonDispatched = (p: {
    readonly caseId: string;
    readonly status: CaseRecord["status"];
    readonly round: number;
    readonly baseSha: string | null;
    readonly lastReviewedSha: string | null;
    readonly planPath: string | null;
    readonly planHash: string | null;
    readonly createdAt: string;
    readonly now: string;
    readonly headSha: string;
    readonly ruleIndex: number | null;
    readonly reason: string;
    readonly result: string | null;
  }) => {
    store.upsertCase({
      caseId: p.caseId,
      role: "reviewer",
      kind: "review",
      repo,
      branch,
      worktreePath,
      status: p.status,
      round: p.round,
      baseSha: p.baseSha,
      lastReviewedSha: p.lastReviewedSha,
      planPath: p.planPath,
      planHash: p.planHash,
      createdAt: p.createdAt,
      updatedAt: p.now,
    });
    store.upsertRound({
      caseId: p.caseId,
      round: p.round,
      headSha: p.headSha,
      trigger: "manual",
      ruleIndex: p.ruleIndex,
      reason: p.reason,
      agent: null,
      model: null,
      effort: null,
      family: null,
      cliVersion,
      promptHash: null,
      orcaRunId: null,
      orcaTaskId: null,
      orcaDispatchId: null,
      terminalHandle: null,
      sessionId: null,
      result: p.result,
      startedAt: p.now,
      endedAt: p.now,
    });
  };

  try {
    if (boolFlag(args.flags, "skip")) {
      const reason = stringFlag(args.flags, "reason")?.trim();
      if (!reason) {
        return failReview("SKIP_REASON_REQUIRED", "`owlgate review --skip` requires non-empty `--reason <text>`.", 2);
      }
      const headSha = runGit(repoRoot, ["rev-parse", "HEAD"]);
      const now = new Date().toISOString();
      const existing = store.findLatestCase({ role: "reviewer", kind: "review", repo, branch });
      const caseId = existing?.caseId ?? `rev-${randomUUID().slice(0, 8)}`;
      const skipDesc = `用户跳过：${reason}`;
      recordNonDispatched({
        caseId,
        status: "skipped",
        round: (existing?.round ?? 0) + 1,
        baseSha: existing?.baseSha ?? null,
        lastReviewedSha: headSha,
        planPath: existing?.planPath ?? null,
        planHash: existing?.planHash ?? null,
        createdAt: existing?.createdAt ?? now,
        now,
        headSha,
        ruleIndex: null,
        reason: skipDesc,
        result: JSON.stringify({ skipped: true, reason }),
      });
      if (existing) await closeCaseLastTerminal(store, orca, existing.caseId);
      const forgeStatus = await writeCommitStatusSafe(forge, headSha, "success", skipDesc);
      return {
        ...okOutput("review", { caseId, status: "skipped", headSha, description: skipDesc, forgeStatus }),
        plainText: `owlgate review: ${skipDesc} (${caseId}, ${headSha.slice(0, 7)})\n`,
      };
    }

    if (store.getSetting("paused") === "1") {
      return failReview("PAUSED", "owlgate dispatches are paused; run `owlgate resume` or use `--skip`.", 2);
    }
    if (runGitRaw(repoRoot, ["status", "--porcelain"]).trim().length > 0) {
      return failReview(
        "DIRTY_WORKTREE",
        "Working tree is not clean. Commit or stash changes before running `owlgate review`.",
        2,
      );
    }
    const headSha = runGit(repoRoot, ["rev-parse", "HEAD"]);
    let explicitBase = stringFlag(args.flags, "base");
    const prRef = stringFlag(args.flags, "pr");
    if (!explicitBase && prRef) {
      explicitBase = (await forge.getPullRequest(prRef).catch(() => null))?.baseBranch ?? explicitBase;
    }
    const { baseSha: resolvedBaseSha, usedRollingParentFallback } = resolveReviewBaseDetails(
      repoRoot,
      headSha,
      explicitBase,
      branch,
    );
    if (!resolvedBaseSha) {
      return failReview("BASE_UNRESOLVABLE", "Cannot determine base commit for diff. Push or pass `--base <ref>`.", 2);
    }

    const loadedPolicy = loadPolicyForRef(repoRoot, headSha, ctx.env ? { env: ctx.env } : undefined);
    if (!loadedPolicy.ok) {
      return failReview("POLICY_CONFIG_ERROR", loadedPolicy.error, 2, {
        path: loadedPolicy.path,
        issues: loadedPolicy.issues,
      });
    }
    const policy = loadedPolicy.policy;
    const reviewCfg = resolveReviewConfig(policy);
    const timeoutRaw = stringFlag(args.flags, "timeout");
    const timeoutMinutes = timeoutRaw ? Number.parseFloat(timeoutRaw) : reviewCfg.timeout_minutes;
    if (!Number.isFinite(timeoutMinutes) || timeoutMinutes <= 0) {
      return failReview("INVALID_TIMEOUT", `Invalid --timeout "${timeoutRaw ?? ""}".`, 2);
    }

    const latestBranchCase = findEffectiveLatestReviewCase(store, repoRoot, {
      repo,
      branch,
      worktreePath,
      headSha,
    });
    const hasExplicitBase = Boolean(explicitBase);
    let reusableCase: CaseRecord | null = null;
    let baseSha = resolvedBaseSha;
    if (latestBranchCase?.status === "block" && latestBranchCase.baseSha) {
      if (latestBranchCase.baseSha === resolvedBaseSha) {
        reusableCase = latestBranchCase;
      } else if (
        !hasExplicitBase &&
        latestBranchCase.lastReviewedSha &&
        isCommitAncestor(repoRoot, latestBranchCase.baseSha, resolvedBaseSha) &&
        isCommitAncestor(repoRoot, latestBranchCase.lastReviewedSha, headSha)
      ) {
        reusableCase = latestBranchCase;
        baseSha = usedRollingParentFallback ? latestBranchCase.baseSha : resolvedBaseSha;
      }
    }
    if (latestBranchCase?.status === "block" && !reusableCase) {
      await closeCaseLastTerminal(store, orca, latestBranchCase.caseId);
    }

    const changedFiles = collectRangeChangedFiles(repoRoot, baseSha, headSha);
    const changedPaths = changedFiles.map((f) => f.path);
    const changedPathSet = new Set(changedPaths.map(normalizeFindingPath).filter((p): p is string => Boolean(p)));
    const glob = new PicomatchGlobMatcher();
    const policyDiff = resolvePolicyDiffForRange(
      repoRoot,
      baseSha,
      headSha,
      undefined,
      ctx.env ? { env: ctx.env } : undefined,
    );
    const riskAssessment = assessRisk(
      { changedPaths, ...(policyDiff ? { policyDiff } : {}) },
      loadBundledL2Rules(repoRoot),
      glob,
    );

    const available = await listAvailableModels(orca);
    const explicitFrom = stringFlag(args.flags, "from");
    const fromTerminal = explicitFrom ?? (ctx.env ?? process.env)["ORCA_TERMINAL_HANDLE"]?.trim();
    const { authorAgent, authorFamily } = await resolveAuthor({ ...ctx, orca }, explicitFrom);

    const prevRounds = reusableCase ? store.listRounds(reusableCase.caseId) : [];
    const lastRound = prevRounds[prevRounds.length - 1] ?? null;
    const prevTerminalHandle = lastRound?.terminalHandle ?? null;
    const termInfo = prevTerminalHandle ? await orca.showTerminal(prevTerminalHandle) : null;
    const reviewerAlive = termInfo !== null && termInfo.status !== "closed";

    const decision = decide(
      policy,
      {
        event: "manual",
        changedFiles,
        risk: riskAssessment.tier,
        authorAgent,
        authorFamily,
        available,
        reviewState: reusableCase
          ? {
              round: reusableCase.round,
              reviewerAlive,
              totalTokens: null,
              agent: lastRound?.agent ?? null,
              model: lastRound?.model ?? null,
            }
          : null,
      },
      glob,
    );

    const now = new Date().toISOString();
    const caseId = reusableCase?.caseId ?? `rev-${randomUUID().slice(0, 8)}`;

    if (decision.action === "skip") {
      const desc = `策略跳过：${decision.reason}`;
      recordNonDispatched({
        caseId,
        status: "skipped",
        round: (reusableCase?.round ?? 0) + 1,
        baseSha,
        lastReviewedSha: headSha,
        planPath: reusableCase?.planPath ?? null,
        planHash: reusableCase?.planHash ?? null,
        createdAt: reusableCase?.createdAt ?? now,
        now,
        headSha,
        ruleIndex: decision.ruleIndex,
        reason: desc,
        result: JSON.stringify({ skipped: true, policySkip: true }),
      });
      const forgeStatus = await writeCommitStatusSafe(forge, headSha, "success", desc);
      return {
        ...okOutput("review", { caseId, status: "skipped", headSha, reason: decision.reason, forgeStatus }),
        plainText: `owlgate review: ${desc}\n`,
      };
    }

    if (decision.action === "human") {
      recordNonDispatched({
        caseId,
        status: "human",
        round: (reusableCase?.round ?? 0) + 1,
        baseSha,
        lastReviewedSha: reusableCase?.lastReviewedSha ?? null,
        planPath: reusableCase?.planPath ?? null,
        planHash: reusableCase?.planHash ?? null,
        createdAt: reusableCase?.createdAt ?? now,
        now,
        headSha,
        ruleIndex: decision.ruleIndex,
        reason: decision.reason,
        result: null,
      });
      const forgeStatus = await writeCommitStatusSafe(
        forge,
        headSha,
        "pending",
        formatReviewStatusDescription(`需人工处理：${decision.reason}`, caseId),
      );
      return failReview("ESCALATE_HUMAN", `Requires human review: ${decision.reason}`, 3, {
        caseId,
        ruleIndex: decision.ruleIndex,
        risk: riskAssessment.tier,
        forgeStatus,
      });
    }

    if (decision.action === "no_model" || decision.action !== "review") {
      return failReview("NO_AVAILABLE_MODEL", decision.reason, 4, { role: decision.role });
    }

    const forceReview = boolFlag(args.flags, "force");
    if (
      !forceReview &&
      !hasExplicitBase &&
      latestBranchCase?.status === "pass" &&
      latestBranchCase.lastReviewedSha === headSha &&
      latestBranchCase.baseSha === baseSha
    ) {
      const forgeStatus = await writeCommitStatusSafe(
        forge,
        headSha,
        "success",
        formatReviewStatusDescription("已通过审查（同步状态）", latestBranchCase.caseId),
      );
      const shortSha = headSha.slice(0, 7);
      return {
        ...okOutput("review", {
          caseId: latestBranchCase.caseId,
          round: latestBranchCase.round,
          verdict: "PASS",
          headSha,
          alreadyPassed: true,
          summary: `Commit ${shortSha} already passed review (${latestBranchCase.caseId}); synced forge status.`,
          findings: [],
          resolvedPriorIds: [],
          forgeStatus,
        }),
        plainText: `owlgate review: PASS (${latestBranchCase.caseId}, already reviewed ${shortSha}, synced status)\n`,
      };
    }

    if (!forceReview && !reusableCase) {
      const carry = findCleanSyncPassedCase({
        repoRoot,
        store,
        repo,
        branch,
        worktreePath,
        baseSha,
        headSha,
        riskTier: riskAssessment.tier,
        usedRollingParentFallback,
        hasExplicitBase,
      });
      if (carry && carry.passedCase.lastReviewedSha) {
        const fromCaseId = carry.passedCase.caseId;
        const fromSha = carry.passedCase.lastReviewedSha;
        const fromSha7 = fromSha.slice(0, 7);
        const carrySummary =
          `Carried forward PASS from ${fromCaseId} (${fromSha7}); ` +
          `${carry.sourceFileCount} non-generated file(s) identical.`;
        recordNonDispatched({
          caseId,
          status: "pass",
          round: 1,
          baseSha,
          lastReviewedSha: headSha,
          planPath: carry.passedCase.planPath,
          planHash: carry.passedCase.planHash,
          createdAt: now,
          now,
          headSha,
          ruleIndex: decision.ruleIndex,
          reason: `同步主干后当前分支源码补丁未变化，沿用已通过审查 ${fromCaseId} (${fromSha7})`,
          result: JSON.stringify({
            verdict: "PASS",
            head_sha: headSha,
            summary: carrySummary,
            findings: [],
            resolved_prior_ids: [],
            carried_forward_from: fromCaseId,
            carried_forward_from_sha: fromSha,
          }),
        });
        for (const f of store.listFindings(fromCaseId, "overruled")) {
          const nf = normalizeFindingPath(f.file);
          if (nf !== null && !changedPathSet.has(nf)) continue;
          store.upsertFinding({ ...f, caseId, firstRound: 1, lastRound: 1 });
        }
        const forgeStatus = await writeCommitStatusSafe(
          forge,
          headSha,
          "success",
          formatReviewStatusDescription(`carried forward from ${fromSha7}`, caseId),
        );
        return {
          ...okOutput("review", {
            caseId,
            round: 1,
            verdict: "PASS",
            headSha,
            carriedForward: true,
            carriedForwardFrom: fromCaseId,
            carriedForwardFromSha: fromSha,
            sourceFileCount: carry.sourceFileCount,
            summary: carrySummary,
            findings: [],
            resolvedPriorIds: [],
            forgeStatus,
          }),
          plainText: `owlgate review: PASS (${caseId}, carried forward from ${fromCaseId} ${fromSha7})\n`,
        };
      }
    }

    if (!isFake && !fromTerminal) {
      return failReview(
        "NO_ORCA_TERMINAL",
        "Must run inside an Orca terminal (ORCA_TERMINAL_HANDLE) or pass `--from <terminal_handle>`.",
        2,
      );
    }

    const allReusable = reusableCase ? store.listFindings(reusableCase.caseId) : [];
    const activePrior = allReusable.filter((f) => f.status === "open" || f.status === "upheld");
    const { overruledContext, caseOverruledIds, caseOverruledById } = collectBranchOverruledContext(
      store,
      repoRoot,
      repo,
      branch,
      worktreePath,
      baseSha,
      headSha,
      hasExplicitBase,
      reusableCase?.caseId ?? null,
      changedPathSet,
    );
    const approvedPlan =
      store.findLatestCase({ role: "oracle", kind: "plan", repo, branch, status: "approve" }) ??
      store
        .listCases({ role: "oracle", kind: "plan", repo, worktreePath, status: "approve", limit: 10 })
        .find((c) => isRenamedWorktreeLineage(repoRoot, c, headSha)) ??
      null;
    const planAdvisoryWatchpoints = approvedPlan
      ? store
          .listFindings(approvedPlan.caseId, "open")
          .filter((f) => f.severity === "blocker")
          .map((f) => ({
            id: f.findingId,
            section: f.file,
            claim: f.claim,
            acceptanceCriteria: f.acceptanceCriteria ?? null,
          }))
      : [];

    let loopState: ReviewState = {
      caseId,
      repo,
      branch,
      worktreePath,
      round: reusableCase?.round ?? 0,
      lastReviewedSha: reusableCase?.lastReviewedSha ?? null,
      lastVerdict: reusableCase ? "BLOCK" : null,
      openFindings: activePrior.map((f) => ({
        id: f.findingId,
        severity: f.severity,
        file: f.file,
        line: f.line,
        claim: f.claim,
        status: f.status,
      })),
      reviewer: prevTerminalHandle
        ? {
            agent: lastRound?.agent ?? decision.pick.agent,
            model: lastRound?.model ?? decision.pick.model,
            family: lastRound?.family ?? decision.pick.family,
            terminalHandle: prevTerminalHandle,
            sessionId: lastRound?.sessionId ?? null,
            dispatchId: lastRound?.orcaDispatchId ?? null,
          }
        : null,
      arbitrations: reusableCase ? countDecidedArbitrations(store, repo, reusableCase.caseId) : 0,
    };
    const loopCfg = {
      arbitrateAfter: reviewCfg.arbitrate_after,
      maxRounds: reviewCfg.max_rounds,
      rotateAfterRounds: reviewCfg.rotate_after_rounds,
      rotateAfterTokens: reviewCfg.rotate_after_tokens,
    };
    const startStep = stepReviewLoop(
      loopState,
      {
        type: "start_round",
        headSha,
        reviewerAlive,
        totalTokens: null,
        selectedAgent: decision.pick.agent,
        selectedModel: decision.pick.model,
      },
      loopCfg,
    );
    loopState = startStep.nextState;
    const round = loopState.round;
    if (startStep.action.kind === "dispatch_new" && startStep.action.closePreviousTerminal) {
      const prevDispatchIds = reusableCase
        ? collectTerminalDispatchIds(store, reusableCase.caseId, startStep.action.closePreviousTerminal)
        : [];
      await teardownWorker(orca, {
        dispatchIds: prevDispatchIds,
        terminalHandle: startStep.action.closePreviousTerminal,
        settled: false,
      });
    }

    const stateDir = ctx.stateDir ?? defaultV1StateDir();
    const template = loadReviewerPromptTemplate(repoRoot);
    let initialDiff: string | null = null;
    let incrementalDiff: string | null = null;
    let incrementalChangedFiles: readonly string[] = [];
    let incrementalScope = false;
    let effectiveLastReviewedSha: string | null = reusableCase?.lastReviewedSha ?? null;

    if (reusableCase) {
      const hasInc = Boolean(reusableCase.lastReviewedSha && reusableCase.lastReviewedSha !== headSha);
      if (hasInc && reusableCase.lastReviewedSha) {
        if (reusableCase.baseSha && reusableCase.baseSha !== baseSha) {
          const delta = computeIncrementalDeltaSinceReviewed(
            repoRoot,
            reusableCase.baseSha,
            reusableCase.lastReviewedSha,
            baseSha,
            headSha,
          );
          if (delta.ok) {
            incrementalDiff = delta.diff;
            incrementalChangedFiles = delta.nonGeneratedFiles;
          } else {
            incrementalDiff = runPinnedUnifiedDiff(repoRoot, reusableCase.lastReviewedSha, headSha);
            incrementalChangedFiles = collectRangeChangedFiles(repoRoot, reusableCase.lastReviewedSha, headSha).map(
              (f) => f.path,
            );
          }
        } else {
          incrementalDiff = runPinnedUnifiedDiff(repoRoot, reusableCase.lastReviewedSha, headSha);
          incrementalChangedFiles = collectRangeChangedFiles(repoRoot, reusableCase.lastReviewedSha, headSha).map(
            (f) => f.path,
          );
        }
      }
    } else if (
      !forceReview &&
      !hasExplicitBase &&
      !usedRollingParentFallback &&
      riskAssessment.tier !== "L2" &&
      latestBranchCase?.status === "pass" &&
      latestBranchCase.baseSha &&
      latestBranchCase.lastReviewedSha &&
      latestBranchCase.lastReviewedSha !== headSha &&
      isCommitAncestor(repoRoot, latestBranchCase.baseSha, baseSha) &&
      isCommitAncestor(repoRoot, latestBranchCase.lastReviewedSha, headSha)
    ) {
      const delta = computeIncrementalDeltaSinceReviewed(
        repoRoot,
        latestBranchCase.baseSha,
        latestBranchCase.lastReviewedSha,
        baseSha,
        headSha,
      );
      if (delta.ok && delta.nonGeneratedFiles.length > 0 && delta.diff.trim().length > 0) {
        incrementalScope = true;
        effectiveLastReviewedSha = latestBranchCase.lastReviewedSha;
        incrementalDiff = delta.diff;
        incrementalChangedFiles = delta.nonGeneratedFiles;
      }
    }

    if (!reusableCase && !incrementalScope) {
      try {
        initialDiff = runPinnedUnifiedDiff(repoRoot, baseSha, headSha);
      } catch {
      }
    }
    const priorOpenBlockers = activePrior
      .filter((f) => f.severity === "blocker")
      .map((f) => ({
        id: f.findingId,
        severity: f.severity,
        file: f.file,
        line: f.line,
        claim: f.claim,
        acceptanceCriteria: f.acceptanceCriteria ?? null,
        status: (f.status === "upheld" ? "upheld" : "open") as "open" | "upheld",
        rulingReason: f.rulingReason,
      }));
    const priorNonBlockers = allReusable
      .filter((f) => f.severity !== "blocker")
      .map((f) => ({
        id: f.findingId,
        severity: f.severity,
        file: f.file,
        line: f.line,
        claim: f.claim,
        acceptanceCriteria: f.acceptanceCriteria ?? null,
      }));
    const reservedFindingIds = Array.from(new Set([...allReusable.map((f) => f.findingId), ...caseOverruledIds]));

    const caseBaseRecord: CaseRecord = {
      caseId,
      role: "reviewer",
      kind: "review",
      repo,
      branch,
      worktreePath,
      status: "running",
      round,
      baseSha,
      lastReviewedSha: reusableCase?.lastReviewedSha ?? null,
      planPath: approvedPlan?.planPath ?? reusableCase?.planPath ?? null,
      planHash: approvedPlan?.planHash ?? reusableCase?.planHash ?? null,
      createdAt: reusableCase?.createdAt ?? now,
      updatedAt: now,
    };
    store.upsertCase(caseBaseRecord);

    const isReuse = startStep.action.kind === "dispatch_reuse";
    const session = await runWorkerSessionLoop<ReviewerConclusion>({
      orca,
      startWorker: async (req) => await orca.workerStart(req),
      store,
      repoRoot,
      roundDir: join(stateDir, "cases", caseId, `round-${round}`),
      caseId,
      round,
      headSha,
      trigger: "manual",
      ruleIndex: decision.ruleIndex,
      reason: decision.reason,
      pick: decision.pick,
      cliVersion,
      promptHash: hashPromptTemplate(template),
      startedAt: now,
      fromTerminal,
      checkTamper: true,
      timeoutMinutes,
      pollIntervalMs: ctx.pollIntervalMs ?? 2_000,
      retrySeedPrefix: `${caseId}:${round}:${randomUUID().slice(0, 8)}`,
      initialTerminal: isReuse ? startStep.action.terminalHandle : null,
      initialRunId: isReuse ? (lastRound?.orcaRunId ?? undefined) : undefined,
      initialSessionId: isReuse ? (lastRound?.sessionId ?? null) : null,
      missingConclusionError: (p) => `conclusion file missing at ${p}`,
      invalidJsonError: (msg) => `conclusion file is not valid JSON: ${msg}`,
      renderSpec: (conclusionPath, retryErrors) =>
        buildReviewerSpec({
          template,
          caseId,
          round,
          baseSha,
          headSha,
          lastReviewedSha: effectiveLastReviewedSha,
          ...(incrementalScope ? { incrementalScope: true } : {}),
          changedFiles: changedPaths,
          ...(effectiveLastReviewedSha ? { incrementalChangedFiles } : {}),
          conclusionPath,
          approvedPlanPath: caseBaseRecord.planPath,
          ...(planAdvisoryWatchpoints.length > 0 ? { planAdvisoryWatchpoints } : {}),
          priorFindings: priorOpenBlockers,
          ...(reusableCase ? { reservedFindingIds } : {}),
          overruledFindings: overruledContext,
          initialDiff,
          incrementalDiff,
          ...(retryErrors ? { retryErrors } : {}),
        }),
      validateConclusion: (parsed) =>
        validateReviewerConclusionSemantics(hydratePriorBlockerAcceptanceCriteria(parsed, priorOpenBlockers), headSha),
      canRetryInvalid: (retryCount, errors) =>
        stepReviewLoop(loopState, { type: "conclusion_invalid", retryCount, errors }, loopCfg).action.kind ===
        "retry_same_round",
    });

    if (!session.ok) {
      const endIso = new Date().toISOString();
      if (session.kind === "dispatch_failed") {
        store.upsertCase(
          reusableCase ? { ...reusableCase, updatedAt: endIso } : { ...caseBaseRecord, status: "error", updatedAt: endIso },
        );
        return failReview(
          "ORCA_DISPATCH_FAILED",
          session.errorMessage ?? `Failed to start reviewer worker (${session.notes.join("; ")})`,
          10,
          { caseId, round, notes: session.notes },
        );
      }
      const tamperedStep =
        session.kind === "tampered" ? stepReviewLoop(loopState, { type: "tampered" }, loopCfg) : null;
      const failSpec = {
        tampered: {
          status: "tampered" as const,
          reason: `${decision.reason} [tampered]`,
          close: Boolean(tamperedStep?.action.kind === "tampered" && tamperedStep.action.closeTerminal),
          code: "WORKTREE_TAMPERED",
          message: "Working tree or HEAD changed during review; round voided.",
          exitCode: 5,
          details: { caseId, round, headSha },
        },
        timeout: {
          status: "error" as const,
          reason: session.roundRecord.reason,
          close: true,
          code: "REVIEW_TIMEOUT",
          message: `Reviewer timed out after ${timeoutMinutes}m.`,
          exitCode: 10,
          details: { caseId, round, dispatchId: session.kind === "timeout" ? session.dispatchId : "" },
        },
        question: {
          status: "human" as const,
          reason: session.roundRecord.reason,
          close: false,
          code: "REVIEWER_QUESTION",
          message: `Reviewer asked a question requiring human input: ${
            session.kind === "question" ? session.questionBody : ""
          }`,
          exitCode: 3,
          details: {
            caseId,
            round,
            dispatchId: session.kind === "question" ? session.dispatchId : "",
            runId: session.kind === "question" ? session.runId : undefined,
          },
        },
        invalid: {
          status: "human" as const,
          reason: session.roundRecord.reason,
          close: true,
          code: "INVALID_CONCLUSION",
          message: `Reviewer conclusion invalid after retry: ${
            session.kind === "invalid" ? session.errors.join("; ") : ""
          }`,
          exitCode: 3,
          details: { caseId, round, errors: session.kind === "invalid" ? session.errors : [] },
        },
      }[session.kind];
      store.upsertCase(
        reusableCase && session.kind === "timeout"
          ? { ...reusableCase, updatedAt: endIso }
          : { ...caseBaseRecord, status: failSpec.status, updatedAt: endIso },
      );
      store.upsertRound({ ...session.roundRecord, endedAt: endIso, reason: failSpec.reason });
      if (failSpec.close) {
        const settled = session.kind === "invalid";
        const allIds = collectTerminalDispatchIds(store, caseId, session.terminalHandle, session.ownedDispatchIds);
        await teardownWorker(orca, {
          dispatchIds: allIds,
          activeDispatchId: session.dispatchId,
          terminalHandle: session.terminalHandle,
          settled,
        });
        if (!settled) {
          await drainOwnedRunInbox(orca, {
            runId: session.runId,
            fromTerminal,
            ownedDispatchIds: new Set(session.ownedDispatchIds),
            repeekDelayMs: Math.min(300, Math.max(ctx.pollIntervalMs ?? 2_000, 10)),
          });
        }
      }
      return failReview(failSpec.code, failSpec.message, failSpec.exitCode, failSpec.details);
    }

    const activeTerminal = session.terminalHandle;
    const sameReviewedSha = effectiveLastReviewedSha === headSha;
    const filtered = filterAlreadyOverruledFindings(session.conclusion, caseOverruledIds, priorOpenBlockers, {
      sameReviewedSha,
      overruledById: caseOverruledById,
    });
    const frozen = enforceRoundConvergenceFreeze(filtered.conclusion, {
      round,
      lastReviewedSha: effectiveLastReviewedSha,
      ...(incrementalScope ? { incrementalScope: true } : {}),
      sameReviewedSha,
      incrementalDiff,
      incrementalChangedFiles,
      repoRoot,
      priorFindings: priorOpenBlockers,
      priorNonBlockers,
      reservedFindingIds: new Set(reservedFindingIds),
      overruledIds: caseOverruledIds,
    });
    const conclusion = frozen.conclusion;
    const endIso = new Date().toISOString();
    const verdictStep = stepReviewLoop(
      loopState,
      {
        type: "conclusion_valid",
        conclusion,
        reviewer: {
          agent: decision.pick.agent,
          model: decision.pick.model,
          family: decision.pick.family,
          terminalHandle: activeTerminal,
          sessionId: session.sessionId,
          dispatchId: session.dispatchId,
        },
      },
      loopCfg,
    );
    persistFindingsFromConclusion(store, caseId, round, conclusion);
    const persistedResult =
      frozen.downgraded.length > 0 || frozen.rekeyedIds.length > 0
        ? {
            ...conclusion,
            ...(frozen.downgraded.length > 0 ? { convergence_downgrades: frozen.downgraded } : {}),
            ...(frozen.rekeyedIds.length > 0 ? { rekeyed_finding_ids: frozen.rekeyedIds } : {}),
          }
        : conclusion;
    store.upsertRound({ ...session.roundRecord, result: JSON.stringify(persistedResult), endedAt: endIso });

    const baseResultData = {
      caseId,
      round,
      headSha,
      summary: conclusion.summary,
      findings: conclusion.findings,
      resolvedPriorIds: conclusion.resolved_prior_ids,
      agent: decision.pick.agent,
      model: decision.pick.model,
      family: decision.pick.family,
      crossFamily: decision.pick.crossFamily,
      terminalHandle: activeTerminal,
      reusedSession: isReuse,
    };

    if (verdictStep.action.kind === "pass") {
      store.upsertCase({ ...caseBaseRecord, status: "pass", lastReviewedSha: headSha, updatedAt: endIso });
      const forgeStatus = await writeCommitStatusSafe(
        forge,
        headSha,
        "success",
        formatReviewStatusDescription(conclusion.summary, caseId, decision.pick.crossFamily),
      );
      if (verdictStep.action.closeTerminal) {
        const allIds = collectTerminalDispatchIds(store, caseId, activeTerminal, session.ownedDispatchIds);
        await teardownWorker(orca, {
          dispatchIds: allIds,
          terminalHandle: activeTerminal,
          settled: true,
        });
      }
      const downgradedBlock =
        frozen.downgraded.length > 0 && conclusion.findings.length > 0
          ? `\n${formatFindingsForDisplay(conclusion.findings)}`
          : "";
      const head = `owlgate review: PASS (${caseId}, round ${round}, ${decision.pick.agent}/${decision.pick.model})`;
      return {
        ...okOutput("review", { ...baseResultData, verdict: "PASS", forgeStatus }),
        plainText: `${head}\n${conclusion.summary}${downgradedBlock}\n`,
      };
    }

    if (verdictStep.action.kind === "escalate_human") {
      store.upsertCase({ ...caseBaseRecord, status: "human", lastReviewedSha: headSha, updatedAt: endIso });
      const desc = formatReviewStatusDescription(conclusion.summary, caseId);
      const forgeStatus = await writeCommitStatusSafe(forge, headSha, "failure", desc);
      if (verdictStep.action.closeTerminal) {
        const allIds = collectTerminalDispatchIds(store, caseId, activeTerminal, session.ownedDispatchIds);
        await teardownWorker(orca, {
          dispatchIds: allIds,
          terminalHandle: activeTerminal,
          settled: true,
        });
      }
      return failReview(
        "MAX_ROUNDS_REACHED",
        verdictStep.action.reason,
        3,
        { caseId, round, verdict: "BLOCK", findings: conclusion.findings, forgeStatus },
        [conclusion.summary, formatFindingsForDisplay(conclusion.findings)],
      );
    }

    store.upsertCase({ ...caseBaseRecord, status: "block", lastReviewedSha: headSha, updatedAt: endIso });

    if (verdictStep.action.kind === "trigger_arbitration") {
      const arb = await runOracleArbitration({
        reviewCaseId: caseId,
        repoRoot,
        trigger: "auto_arbitrate",
        store,
        orca,
        forge,
        isFakeOrca: isFake,
        fromTerminal,
        stateDir,
        authorFamily,
        cliVersion,
        ...(ctx.env ? { env: ctx.env } : {}),
        timeoutMinutes,
        ...(ctx.pollIntervalMs !== undefined ? { pollIntervalMs: ctx.pollIntervalMs } : {}),
      });
      if (arb.outcome === "pass_by_arbitration") {
        return {
          ...okOutput("review", {
            caseId,
            round,
            verdict: "PASS",
            overruledByOracle: true,
            oracleCaseId: arb.oracleCaseId,
            rulings: arb.rulings,
            headSha,
            summary: arb.message,
          }),
          plainText: `owlgate review: PASS (${arb.message})\n`,
        };
      }
      if (arb.outcome === "escalate_human") {
        return failReview(
          "ARBITRATION_ESCALATE_HUMAN",
          arb.message,
          3,
          { caseId, round, oracleCaseId: arb.oracleCaseId, rulings: arb.rulings },
          [conclusion.summary, formatFindingsForDisplay(conclusion.findings)],
        );
      }
      return {
        exitCode: arb.exitCode === 0 ? 1 : arb.exitCode,
        output: okOutput("review", {
          caseId,
          round,
          verdict: "BLOCK",
          headSha,
          summary: conclusion.summary,
          findings: conclusion.findings,
          oracleCaseId: arb.oracleCaseId,
          arbitrationOutcome: arb.outcome,
          rulings: arb.rulings,
          skipCommand: SKIP_ESCAPE_COMMAND,
        }).output,
        plainText: withSkipFooter([
          `owlgate review: BLOCK after Oracle arbitration (${arb.oracleCaseId})`,
          arb.message,
          formatFindingsForDisplay(conclusion.findings),
        ]),
      };
    }

    const desc = formatReviewStatusDescription(conclusion.summary, caseId);
    const forgeStatus = await writeCommitStatusSafe(forge, headSha, "failure", desc);
    const blockOut = okOutput("review", {
      ...baseResultData,
      verdict: "BLOCK",
      arbitrationPending: false,
      forgeStatus,
      skipCommand: SKIP_ESCAPE_COMMAND,
    });
    return {
      exitCode: 1,
      output: blockOut.output,
      plainText: withSkipFooter([
        `owlgate review: BLOCK (${caseId}, round ${round}, ${decision.pick.agent}/${decision.pick.model})`,
        conclusion.summary,
        formatFindingsForDisplay(conclusion.findings),
      ]),
    };
  } finally {
    store.close();
  }
}
