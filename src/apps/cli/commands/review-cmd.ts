import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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
import { deriveRetryRequestUUID, OrcaCliPort } from "../../../adapters/orca-cli/index.js";
import { defaultV1DbPath, defaultV1StateDir, SqliteV1Store } from "../../../adapters/sqlite/store.js";
import {
  decide,
  resolveReviewConfig,
  type AvailableModel,
} from "../../../kernel/policy.js";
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
import type { OrcaPort } from "../../../ports/orca.js";
import type { CaseRecord, RoundRecord } from "../../../ports/store.js";
import { boolFlag, errorOutput, okOutput, stringFlag, type ParsedArgs } from "../args.js";
import type { CliRuntimeContext } from "../context.js";
import { checkGateInitiationWithDb } from "./guidance-cmd.js";
import { runOracleArbitration } from "./oracle-cmd.js";
import { findCleanSyncPassedCase } from "../../shared/clean-sync.js";
import {
  collectRangeChangedFiles,
  isWorktreeTampered,
  loadPolicyForRef,
  loadReviewerPromptTemplate,
  pollWorkerUntilDone,
  resolveAuthor,
  resolvePolicyDiffForRange,
  resolveReviewBaseDetails,
  resolveSessionIdForTerminal,
  SKIP_ESCAPE_COMMAND,
  withSkipFooter,
} from "./review-helpers.js";

export interface ReviewCommandResult {
  readonly exitCode: number;
  readonly output: CliOutput;
  readonly plainText?: string;
}

function failReview(
  code: string,
  message: string,
  exitCode: number,
  details?: Record<string, unknown>,
  extraLines: readonly string[] = [],
): ReviewCommandResult {
  const err = errorOutput("review", code, message, exitCode, SKIP_ESCAPE_COMMAND, details);
  return {
    ...err,
    plainText: withSkipFooter([`owlgate review [${code}]: ${message}`, ...extraLines]),
  };
}

function resolveOrcaPort(ctx: CliRuntimeContext, repoRoot: string): {
  readonly orca: OrcaPort;
  readonly isFake: boolean;
} {
  if (ctx.orca) {
    const fallback = new OrcaCliPort({ defaultCwd: repoRoot });
    const partial = ctx.orca;
    const orca: OrcaPort = {
      version: () => (partial.version ? partial.version() : fallback.version()),
      listInstalledAgents: (env) =>
        partial.listInstalledAgents ? partial.listInstalledAgents(env) : fallback.listInstalledAgents(env),
      listModels: (agent, env) =>
        partial.listModels ? partial.listModels(agent, env) : fallback.listModels(agent, env),
      listAgents: (wt) => (partial.listAgents ? partial.listAgents(wt) : fallback.listAgents(wt)),
      workerStart: (req) =>
        partial.workerStart ? partial.workerStart(req) : fallback.workerStart(req),
      workerRead: (req) => (partial.workerRead ? partial.workerRead(req) : fallback.workerRead(req)),
      sendMessage: (req) =>
        partial.sendMessage ? partial.sendMessage(req) : fallback.sendMessage(req),
      readInbox: (t) => (partial.readInbox ? partial.readInbox(t) : fallback.readInbox(t)),
      replyMessage: (req) =>
        partial.replyMessage ? partial.replyMessage(req) : fallback.replyMessage(req),
      showTerminal: (t) =>
        partial.showTerminal ? partial.showTerminal(t) : fallback.showTerminal(t),
      closeTerminal: (t, opts) =>
        partial.closeTerminal ? partial.closeTerminal(t, opts) : fallback.closeTerminal(t, opts),
    };
    return { orca, isFake: true };
  }
  return { orca: new OrcaCliPort({ defaultCwd: repoRoot }), isFake: false };
}

const OVERRULED_LOOKBACK_MS = 14 * 24 * 60 * 60 * 1000;
const MAX_BRANCH_CASES_FOR_OVERRULED = 5;
const MAX_OVERRULED_CONTEXT_ITEMS = 30;

function normalizeFindingPath(p: string | null): string | null {
  return p ? p.replace(/^\/+/, "").replace(/\\/g, "/") : null;
}

function collectBranchOverruledContext(
  store: SqliteV1Store,
  repo: string,
  branch: string,
  baseSha: string,
  reusableCaseId: string | null,
  changedFiles: readonly { readonly path: string }[],
): {
  readonly overruledContext: readonly OverruledFindingContext[];
  readonly caseOverruledIds: ReadonlySet<string>;
  readonly caseOverruledById: ReadonlyMap<string, OverruledFindingContext>;
} {
  const changedPathSet = new Set(
    changedFiles.map((f) => normalizeFindingPath(f.path)).filter((p): p is string => Boolean(p)),
  );
  const caseOverruledIds = new Set<string>();
  const caseOverruledById = new Map<string, OverruledFindingContext>();
  const seenKeys = new Set<string>();
  const out: OverruledFindingContext[] = [];
  const cutoffMs = Date.now() - OVERRULED_LOOKBACK_MS;

  const pushFinding = (f: {
    readonly findingId: string;
    readonly severity: "blocker" | "major" | "minor";
    readonly file: string | null;
    readonly line: number | null;
    readonly claim: string;
    readonly rulingReason: string | null;
  }): void => {
    if (out.length >= MAX_OVERRULED_CONTEXT_ITEMS) return;
    const normFile = normalizeFindingPath(f.file) ?? "";
    const dedupeKey = `${normFile}::${f.claim.trim().toLowerCase()}`;
    if (seenKeys.has(dedupeKey)) return;
    seenKeys.add(dedupeKey);
    out.push({
      id: f.findingId,
      severity: f.severity,
      file: f.file,
      line: f.line,
      claim: f.claim,
      rulingReason: f.rulingReason,
    });
  };

  if (reusableCaseId) {
    for (const f of store.listFindings(reusableCaseId, "overruled")) {
      caseOverruledIds.add(f.findingId);
      caseOverruledById.set(f.findingId, {
        id: f.findingId,
        severity: f.severity,
        file: f.file,
        line: f.line,
        claim: f.claim,
        rulingReason: f.rulingReason,
      });
      pushFinding(f);
    }
  }

  const branchCases = store.listCases({
    role: "reviewer",
    kind: "review",
    repo,
    branch,
    limit: MAX_BRANCH_CASES_FOR_OVERRULED,
  });
  for (const prevCase of branchCases) {
    if (prevCase.caseId === reusableCaseId) continue;
    // Scope cross-case Oracle rulings to the exact base commit they were ruled against,
    // so retargeting a PR to an older base cannot suppress newly included defects.
    if (prevCase.baseSha !== baseSha) continue;
    const updatedMs = Date.parse(prevCase.updatedAt);
    if (Number.isFinite(updatedMs) && updatedMs < cutoffMs) continue;
    for (const f of store.listFindings(prevCase.caseId, "overruled")) {
      const normFile = normalizeFindingPath(f.file);
      if (normFile !== null && !changedPathSet.has(normFile)) continue;
      pushFinding(f);
    }
  }

  return { overruledContext: out, caseOverruledIds, caseOverruledById };
}

function runPinnedUnifiedDiff(repoRoot: string, fromSha: string, toSha: string): string {
  return runGitRaw(repoRoot, [
    "-c",
    "core.quotePath=false",
    "diff",
    "--no-ext-diff",
    "--no-textconv",
    "--no-color",
    "--src-prefix=a/",
    "--dst-prefix=b/",
    fromSha,
    toSha,
  ]);
}

function hashPromptTemplate(template: string): string {
  return createHash("sha256").update(template).digest("hex").slice(0, 12);
}

function persistFindingsFromConclusion(
  store: SqliteV1Store,
  caseId: string,
  round: number,
  conclusion: ReviewerConclusion,
): void {
  for (const resolvedId of conclusion.resolved_prior_ids) {
    const prev = store.getFinding(caseId, resolvedId);
    if (prev && prev.status !== "overruled") {
      store.upsertFinding({ ...prev, lastRound: round, status: "resolved" });
    }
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
    const resolved = await resolveRepoForgePort(repoRoot);
    return resolved.forge;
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
    const res = await forge.setCommitStatus({
      sha,
      context: OWLGATE_REVIEW_CONTEXT,
      state,
      description,
    });
    return {
      written: res.ok,
      kind: forge.kind,
      state,
      ...(res.message ? { message: res.message } : {}),
    };
  } catch (err) {
    return {
      written: false,
      kind: forge.kind,
      state,
      message: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function handleReview(
  args: ParsedArgs,
  ctx: CliRuntimeContext,
): Promise<ReviewCommandResult> {
  const gateCheck = checkGateInitiationWithDb(ctx);
  if (!gateCheck.allowed) {
    return failReview("RECURSIVE_GATE_BLOCKED", gateCheck.reason, 2);
  }
  const repoRoot = resolveRepoRoot(stringFlag(args.flags, "repo-root") ?? ctx.cwd);
  const worktreePath = normalizeWorktreePath(repoRoot);
  const repo = parseRepoSlugFromUrl(resolveOriginUrl(repoRoot), resolvePrimaryRepoName(repoRoot));
  const branch = resolveCurrentBranch(repoRoot);
  const store = new SqliteV1Store(ctx.v1DbPath ?? defaultV1DbPath());
  const { orca, isFake } = resolveOrcaPort(ctx, repoRoot);
  const forge = await resolveForge(ctx, repoRoot);
  const cliVersion = ctx.cliVersion ?? null;

  try {
    // Step 0: --skip --reason <text>
    if (boolFlag(args.flags, "skip")) {
      const reason = stringFlag(args.flags, "reason")?.trim();
      if (!reason) {
        return failReview(
          "SKIP_REASON_REQUIRED",
          "`owlgate review --skip` requires non-empty `--reason <text>`.",
          2,
        );
      }
      const headSha = runGit(repoRoot, ["rev-parse", "HEAD"]);
      const now = new Date().toISOString();
      const existing = store.findLatestCase({ role: "reviewer", kind: "review", repo, branch });
      const caseId = existing?.caseId ?? `rev-${randomUUID().slice(0, 8)}`;
      const nextRound = (existing?.round ?? 0) + 1;
      const prevRounds = existing ? store.listRounds(existing.caseId) : [];
      const prevHandle = prevRounds[prevRounds.length - 1]?.terminalHandle ?? null;

      store.upsertCase({
        caseId,
        role: "reviewer",
        kind: "review",
        repo,
        branch,
        worktreePath,
        status: "skipped",
        round: nextRound,
        baseSha: existing?.baseSha ?? null,
        lastReviewedSha: headSha,
        planPath: existing?.planPath ?? null,
        planHash: existing?.planHash ?? null,
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
      });
      store.upsertRound({
        caseId,
        round: nextRound,
        headSha,
        trigger: "manual",
        ruleIndex: null,
        reason: `用户跳过：${reason}`,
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
        result: JSON.stringify({ skipped: true, reason }),
        startedAt: now,
        endedAt: now,
      });
      if (prevHandle) {
        await orca.closeTerminal(prevHandle, { tab: true }).catch(() => {});
      }
      const skipDesc = `用户跳过：${reason}`;
      const forgeStatus = await writeCommitStatusSafe(forge, headSha, "success", skipDesc);
      const ok = okOutput("review", {
        caseId,
        status: "skipped",
        headSha,
        description: skipDesc,
        forgeStatus,
      });
      return { ...ok, plainText: `owlgate review: ${skipDesc} (${caseId}, ${headSha.slice(0, 7)})\n` };
    }

    // Step 1: Precondition checks
    if (store.getSetting("paused") === "1") {
      return failReview(
        "PAUSED",
        "owlgate dispatches are paused; run `owlgate resume` or use `--skip`.",
        2,
      );
    }
    const porcelain = runGitRaw(repoRoot, ["status", "--porcelain"]).trim();
    if (porcelain.length > 0) {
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
      const prInfo = await forge.getPullRequest(prRef).catch(() => null);
      if (prInfo?.baseBranch) explicitBase = prInfo.baseBranch;
    }
    const { baseSha: resolvedBaseSha, usedRollingParentFallback } = resolveReviewBaseDetails(
      repoRoot,
      headSha,
      explicitBase,
      branch,
    );
    if (!resolvedBaseSha) {
      return failReview(
        "BASE_UNRESOLVABLE",
        "Cannot determine base commit for diff. Push or pass `--base <ref>`.",
        2,
      );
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

    const latestBranchCase = store.findLatestCase({ role: "reviewer", kind: "review", repo, branch });
    const hasExplicitBase = Boolean(explicitBase);
    let reusableCase: CaseRecord | null = null;
    let baseSha = resolvedBaseSha;
    if (latestBranchCase?.status === "block" && latestBranchCase.baseSha) {
      if (latestBranchCase.baseSha === resolvedBaseSha) {
        reusableCase = latestBranchCase;
      } else if (
        !hasExplicitBase &&
        usedRollingParentFallback &&
        latestBranchCase.lastReviewedSha &&
        isCommitAncestor(repoRoot, latestBranchCase.baseSha, resolvedBaseSha) &&
        isCommitAncestor(repoRoot, latestBranchCase.lastReviewedSha, headSha)
      ) {
        // Only when base resolution actually used the rolling HEAD~1 fallback (local default branch):
        // ordinary follow-up commits advance HEAD~1 along linear history, so preserve the original base.
        reusableCase = latestBranchCase;
        baseSha = latestBranchCase.baseSha;
      }
    }
    if (latestBranchCase?.status === "block" && !reusableCase) {
      const staleRounds = store.listRounds(latestBranchCase.caseId);
      const staleHandle = staleRounds[staleRounds.length - 1]?.terminalHandle ?? null;
      if (staleHandle) {
        await orca.closeTerminal(staleHandle, { tab: true }).catch(() => {});
      }
    }

    // Step 2 & 3: Policy decision
    const changedFiles = collectRangeChangedFiles(repoRoot, baseSha, headSha);
    const glob = new PicomatchGlobMatcher();
    const l2Rules = loadBundledL2Rules(repoRoot);
    const changedPaths = changedFiles.map((f) => f.path);
    const policyDiff = resolvePolicyDiffForRange(
      repoRoot,
      baseSha,
      headSha,
      undefined,
      ctx.env ? { env: ctx.env } : undefined,
    );
    const riskAssessment = assessRisk(
      { changedPaths, ...(policyDiff ? { policyDiff } : {}) },
      l2Rules,
      glob,
    );

    const installed = await orca.listInstalledAgents();
    const available: AvailableModel[] = [];
    for (const a of installed) {
      const models = await orca.listModels(a.id);
      for (const m of models) {
        available.push({ agent: m.agent, model: m.model, family: m.family });
      }
    }
    const explicitFrom = stringFlag(args.flags, "from");
    const fromTerminal = explicitFrom ?? (ctx.env ?? process.env)["ORCA_TERMINAL_HANDLE"]?.trim();
    const { authorAgent, authorFamily } = await resolveAuthor({ ...ctx, orca }, explicitFrom);

    const prevRounds = reusableCase ? store.listRounds(reusableCase.caseId) : [];
    const lastRound = prevRounds[prevRounds.length - 1] ?? null;
    const prevTerminalHandle = lastRound?.terminalHandle ?? null;
    const prevRunId = lastRound?.orcaRunId ?? undefined;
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
      const roundNum = (reusableCase?.round ?? 0) + 1;
      store.upsertCase({
        caseId, role: "reviewer", kind: "review", repo, branch, worktreePath,
        status: "skipped", round: roundNum, baseSha, lastReviewedSha: headSha,
        planPath: reusableCase?.planPath ?? null, planHash: reusableCase?.planHash ?? null,
        createdAt: reusableCase?.createdAt ?? now, updatedAt: now,
      });
      store.upsertRound({
        caseId, round: roundNum, headSha, trigger: "manual", ruleIndex: decision.ruleIndex,
        reason: `策略跳过：${decision.reason}`, agent: null, model: null, effort: null, family: null,
        cliVersion, promptHash: null,
        orcaRunId: null, orcaTaskId: null, orcaDispatchId: null, terminalHandle: null,
        sessionId: null, result: JSON.stringify({ skipped: true, policySkip: true }),
        startedAt: now, endedAt: now,
      });
      const policySkipDesc = `策略跳过：${decision.reason}`;
      const forgeStatus = await writeCommitStatusSafe(forge, headSha, "success", policySkipDesc);
      const ok = okOutput("review", {
        caseId, status: "skipped", headSha, reason: decision.reason, forgeStatus,
      });
      return { ...ok, plainText: `owlgate review: ${policySkipDesc}\n` };
    }

    if (decision.action === "human") {
      const roundNum = (reusableCase?.round ?? 0) + 1;
      store.upsertCase({
        caseId, role: "reviewer", kind: "review", repo, branch, worktreePath,
        status: "human", round: roundNum, baseSha, lastReviewedSha: reusableCase?.lastReviewedSha ?? null,
        planPath: reusableCase?.planPath ?? null, planHash: reusableCase?.planHash ?? null,
        createdAt: reusableCase?.createdAt ?? now, updatedAt: now,
      });
      store.upsertRound({
        caseId, round: roundNum, headSha, trigger: "manual", ruleIndex: decision.ruleIndex,
        reason: decision.reason, agent: null, model: null, effort: null, family: null,
        cliVersion, promptHash: null,
        orcaRunId: null, orcaTaskId: null, orcaDispatchId: null, terminalHandle: null,
        sessionId: null, result: null, startedAt: now, endedAt: now,
      });
      const forgeStatus = await writeCommitStatusSafe(
        forge,
        headSha,
        "pending",
        formatReviewStatusDescription(`需人工处理：${decision.reason}`, caseId),
      );
      return failReview("ESCALATE_HUMAN", `Requires human review: ${decision.reason}`, 3, {
        caseId, ruleIndex: decision.ruleIndex, risk: riskAssessment.tier, forgeStatus,
      });
    }

    if (decision.action === "no_model" || decision.action !== "review") {
      return failReview("NO_AVAILABLE_MODEL", decision.reason, 4, {
        role: decision.role,
      });
    }

    const forceReview = boolFlag(args.flags, "force");

    // Fast path A: HEAD already passed on this exact base; re-sync forge status without re-running Reviewer.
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
      const ok = okOutput("review", {
        caseId: latestBranchCase.caseId,
        round: latestBranchCase.round,
        verdict: "PASS",
        headSha,
        alreadyPassed: true,
        summary: `Commit ${headSha.slice(0, 7)} already passed review (${latestBranchCase.caseId}); synced forge status.`,
        findings: [],
        resolvedPriorIds: [],
        forgeStatus,
      });
      return {
        ...ok,
        plainText: `owlgate review: PASS (${latestBranchCase.caseId}, already reviewed ${headSha.slice(0, 7)}, synced status)\n`,
      };
    }

    // Fast path B (INV-16): clean merge/rebase/amend with identical whitespace-sensitive source diff.
    if (!forceReview && !reusableCase) {
      const carry = findCleanSyncPassedCase({
        repoRoot,
        store,
        repo,
        branch,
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
        const carryReason = `同步主干后当前分支源码补丁未变化，沿用已通过审查 ${fromCaseId} (${fromSha7})`;
        const carrySummary = `Carried forward PASS from ${fromCaseId} (${fromSha7}); ${carry.sourceFileCount} non-generated file(s) identical.`;
        store.upsertCase({
          caseId,
          role: "reviewer",
          kind: "review",
          repo,
          branch,
          worktreePath,
          status: "pass",
          round: 1,
          baseSha,
          lastReviewedSha: headSha,
          planPath: carry.passedCase.planPath,
          planHash: carry.passedCase.planHash,
          createdAt: now,
          updatedAt: now,
        });
        store.upsertRound({
          caseId,
          round: 1,
          headSha,
          trigger: "manual",
          ruleIndex: decision.ruleIndex,
          reason: carryReason,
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
          result: JSON.stringify({
            verdict: "PASS",
            head_sha: headSha,
            summary: carrySummary,
            findings: [],
            resolved_prior_ids: [],
            carried_forward_from: fromCaseId,
            carried_forward_from_sha: fromSha,
          }),
          startedAt: now,
          endedAt: now,
        });
        const changedPathSet = new Set(
          changedFiles.map((f) => normalizeFindingPath(f.path)).filter((p): p is string => Boolean(p)),
        );
        for (const f of store.listFindings(fromCaseId, "overruled")) {
          const normFile = normalizeFindingPath(f.file);
          if (normFile !== null && !changedPathSet.has(normFile)) continue;
          store.upsertFinding({
            ...f,
            caseId,
            firstRound: 1,
            lastRound: 1,
          });
        }
        const forgeStatus = await writeCommitStatusSafe(
          forge,
          headSha,
          "success",
          formatReviewStatusDescription(`carried forward from ${fromSha7}`, caseId),
        );
        const ok = okOutput("review", {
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
        });
        return {
          ...ok,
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

    // Step 4 & 5: Prepare review-loop state, spec, and dispatch
    const allReusableFindings = reusableCase ? store.listFindings(reusableCase.caseId) : [];
    const activePriorFindings = allReusableFindings.filter(
      (f) => f.status === "open" || f.status === "upheld",
    );
    const { overruledContext, caseOverruledIds, caseOverruledById } = collectBranchOverruledContext(
      store,
      repo,
      branch,
      baseSha,
      reusableCase?.caseId ?? null,
      changedFiles,
    );
    const priorArbs = reusableCase
      ? store
          .listCases({ role: "oracle", kind: "arbitrate", repo })
          .filter((c) => c.planPath === reusableCase.caseId && c.status === "decided").length
      : 0;
    const approvedPlan = store.findLatestCase({
      role: "oracle",
      kind: "plan",
      repo,
      branch,
      status: "approve",
    });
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
      openFindings: activePriorFindings.map((f) => ({
        id: f.findingId, severity: f.severity, file: f.file, line: f.line, claim: f.claim, status: f.status,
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
      arbitrations: priorArbs,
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
      await orca.closeTerminal(startStep.action.closePreviousTerminal, { tab: true }).catch(() => {});
    }

    const stateDir = ctx.stateDir ?? defaultV1StateDir();
    const roundDir = join(stateDir, "cases", caseId, `round-${round}`);
    mkdirSync(roundDir, { recursive: true });
    const specPath = join(roundDir, "spec.md");
    const conclusionPath = join(roundDir, "conclusion.json");
    const template = loadReviewerPromptTemplate(repoRoot);
    const promptHash = hashPromptTemplate(template);
    const initialDiff = !reusableCase
      ? (() => {
          try {
            return runPinnedUnifiedDiff(repoRoot, baseSha, headSha);
          } catch {
            return null;
          }
        })()
      : null;
    const incrementalDiff =
      reusableCase?.lastReviewedSha && reusableCase.lastReviewedSha !== headSha
        ? runPinnedUnifiedDiff(repoRoot, reusableCase.lastReviewedSha, headSha)
        : null;
    const incrementalChangedFiles =
      reusableCase?.lastReviewedSha && reusableCase.lastReviewedSha !== headSha
        ? collectRangeChangedFiles(repoRoot, reusableCase.lastReviewedSha, headSha).map((f) => f.path)
        : [];
    const priorOpenBlockers = activePriorFindings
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
    const priorNonBlockers = allReusableFindings
      .filter((f) => f.severity !== "blocker")
      .map((f) => ({
        id: f.findingId,
        severity: f.severity,
        file: f.file,
        line: f.line,
        claim: f.claim,
        acceptanceCriteria: f.acceptanceCriteria ?? null,
      }));
    const reservedFindingIds = Array.from(
      new Set([...allReusableFindings.map((f) => f.findingId), ...caseOverruledIds]),
    );
    const reservedFindingIdSet = new Set(reservedFindingIds);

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

    let activeTerminal: string | null =
      startStep.action.kind === "dispatch_reuse" ? startStep.action.terminalHandle : null;
    let activeRunId: string | undefined =
      startStep.action.kind === "dispatch_reuse" ? prevRunId : undefined;
    let lastDispatchId: string | null = null;
    let lastTaskId: string | null = null;
    let sessionId: string | null =
      startStep.action.kind === "dispatch_reuse" ? (lastRound?.sessionId ?? null) : null;
    let retryCount = 0;
    let retryErrors: readonly string[] | undefined;

    while (true) {
      if (existsSync(conclusionPath)) rmSync(conclusionPath, { force: true });
      const specText = buildReviewerSpec({
        template,
        caseId,
        round,
        baseSha,
        headSha,
        lastReviewedSha: reusableCase?.lastReviewedSha ?? null,
        changedFiles: changedFiles.map((f) => f.path),
        ...(reusableCase?.lastReviewedSha ? { incrementalChangedFiles } : {}),
        conclusionPath,
        approvedPlanPath: caseBaseRecord.planPath,
        ...(planAdvisoryWatchpoints.length > 0 ? { planAdvisoryWatchpoints } : {}),
        priorFindings: priorOpenBlockers,
        ...(reusableCase ? { reservedFindingIds } : {}),
        overruledFindings: overruledContext,
        initialDiff,
        incrementalDiff,
        ...(retryErrors ? { retryErrors } : {}),
      });
      writeFileSync(specPath, specText, "utf8");

      const retrySeed = retryCount === 0 ? `${caseId}:${round}` : `${caseId}:${round}:retry${retryCount}`;
      const startRes = await orca.workerStart({
        specPath,
        agent: decision.pick.agent,
        ...(activeTerminal
          ? { terminal: activeTerminal }
          : { worktree: "current", model: decision.pick.model, effort: decision.pick.effort }),
        ...(activeRunId ? { runId: activeRunId } : {}),
        retryRequestId: deriveRetryRequestUUID(retrySeed),
        keepOpen: true,
        ...(fromTerminal ? { fromTerminal } : {}),
        cwd: repoRoot,
      });

      const accepted =
        (startRes.status === "ready" || startRes.recoverableStartUnknown) &&
        Boolean(startRes.dispatchId) &&
        Boolean(startRes.terminal);
      if (!accepted || !startRes.dispatchId || !startRes.terminal) {
        store.upsertCase({ ...caseBaseRecord, status: "error", updatedAt: new Date().toISOString() });
        return failReview(
          "ORCA_DISPATCH_FAILED",
          startRes.errorMessage ?? `Failed to start reviewer worker (${startRes.notes.join("; ")})`,
          10,
          { caseId, round, notes: startRes.notes },
        );
      }

      activeTerminal = startRes.terminal;
      activeRunId = startRes.runId ?? activeRunId;
      lastDispatchId = startRes.dispatchId;
      lastTaskId = startRes.taskId ?? null;
      sessionId = (await resolveSessionIdForTerminal(orca, activeTerminal)) ?? sessionId;

      const roundRecord: RoundRecord = {
        caseId,
        round,
        headSha,
        trigger: "manual",
        ruleIndex: decision.ruleIndex,
        reason: decision.reason,
        agent: decision.pick.agent,
        model: decision.pick.model,
        effort: decision.pick.effort,
        family: decision.pick.family,
        cliVersion,
        promptHash,
        orcaRunId: activeRunId ?? null,
        orcaTaskId: lastTaskId,
        orcaDispatchId: lastDispatchId,
        terminalHandle: activeTerminal,
        sessionId,
        result: null,
        startedAt: now,
        endedAt: null,
      };
      store.upsertRound(roundRecord);

      // Step 6: Poll until worker finishes or tamper/timeout/question
      const poll = await pollWorkerUntilDone({
        orca,
        dispatchId: lastDispatchId,
        runId: activeRunId,
        repoRoot,
        headSha,
        timeoutMs: Math.round(timeoutMinutes * 60_000),
        pollIntervalMs: ctx.pollIntervalMs ?? 2_000,
      });

      // Step 7: Post-review tamper verification
      if (poll.kind === "tampered" || isWorktreeTampered(repoRoot, headSha)) {
        const tamperedStep = stepReviewLoop(loopState, { type: "tampered" }, loopCfg);
        const endIso = new Date().toISOString();
        store.upsertCase({ ...caseBaseRecord, status: "tampered", updatedAt: endIso });
        store.upsertRound({ ...roundRecord, endedAt: endIso, reason: `${decision.reason} [tampered]` });
        if (tamperedStep.action.kind === "tampered" && tamperedStep.action.closeTerminal) {
          await orca.closeTerminal(activeTerminal, { tab: true }).catch(() => {});
        }
        return failReview(
          "WORKTREE_TAMPERED",
          "Working tree or HEAD changed during review; round voided.",
          5,
          { caseId, round, headSha },
        );
      }

      if (poll.kind === "timeout") {
        const endIso = new Date().toISOString();
        store.upsertCase({ ...caseBaseRecord, status: "error", updatedAt: endIso });
        store.upsertRound({ ...roundRecord, endedAt: endIso });
        await orca.closeTerminal(activeTerminal, { tab: true }).catch(() => {});
        return failReview("REVIEW_TIMEOUT", `Reviewer timed out after ${timeoutMinutes}m.`, 10, {
          caseId, round, dispatchId: lastDispatchId,
        });
      }

      if (poll.kind === "question") {
        const endIso = new Date().toISOString();
        store.upsertCase({ ...caseBaseRecord, status: "human", updatedAt: endIso });
        store.upsertRound({ ...roundRecord, endedAt: endIso });
        return failReview(
          "REVIEWER_QUESTION",
          `Reviewer asked a question requiring human input: ${poll.questionBody ?? ""}`,
          3,
          { caseId, round, dispatchId: lastDispatchId, runId: activeRunId },
        );
      }

      // Step 8: Read & validate conclusion JSON (retry once if missing/invalid)
      let parsedConclusion: unknown = null;
      let parseErrors: string[] = [];
      if (!existsSync(conclusionPath)) {
        parseErrors = [`conclusion file missing at ${conclusionPath}`];
      } else {
        try {
          parsedConclusion = JSON.parse(readFileSync(conclusionPath, "utf8"));
        } catch (err) {
          parseErrors = [`conclusion file is not valid JSON: ${err instanceof Error ? err.message : String(err)}`];
        }
      }

      const validated =
        parseErrors.length === 0
          ? validateReviewerConclusionSemantics(
              hydratePriorBlockerAcceptanceCriteria(parsedConclusion, priorOpenBlockers),
              headSha,
            )
          : ({ ok: false, errors: parseErrors } as const);

      if (!validated.ok) {
        const invalidStep = stepReviewLoop(
          loopState,
          { type: "conclusion_invalid", retryCount, errors: validated.errors },
          loopCfg,
        );
        if (invalidStep.action.kind === "retry_same_round") {
          retryCount += 1;
          retryErrors = validated.errors;
          continue;
        }
        const endIso = new Date().toISOString();
        store.upsertCase({ ...caseBaseRecord, status: "human", updatedAt: endIso });
        store.upsertRound({ ...roundRecord, endedAt: endIso });
        await orca.closeTerminal(activeTerminal, { tab: true }).catch(() => {});
        return failReview(
          "INVALID_CONCLUSION",
          `Reviewer conclusion invalid after retry: ${validated.errors.join("; ")}`,
          3,
          { caseId, round, errors: validated.errors },
        );
      }

      // Step 9, 10, 11: Apply valid conclusion & persist (preserving binding Oracle rulings and R2+ convergence freeze)
      const sameReviewedSha = reusableCase?.lastReviewedSha === headSha;
      const filteredConclusion = filterAlreadyOverruledFindings(
        validated.conclusion,
        caseOverruledIds,
        priorOpenBlockers,
        {
          sameReviewedSha,
          overruledById: caseOverruledById,
        },
      );
      const frozenConclusion = enforceRoundConvergenceFreeze(filteredConclusion.conclusion, {
        round,
        lastReviewedSha: reusableCase?.lastReviewedSha ?? null,
        sameReviewedSha,
        incrementalDiff,
        incrementalChangedFiles,
        repoRoot,
        priorFindings: priorOpenBlockers,
        priorNonBlockers,
        reservedFindingIds: reservedFindingIdSet,
        overruledIds: caseOverruledIds,
      });
      const conclusion = frozenConclusion.conclusion;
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
            sessionId,
            dispatchId: lastDispatchId,
          },
        },
        loopCfg,
      );
      persistFindingsFromConclusion(store, caseId, round, conclusion);
      const persistedResult =
        frozenConclusion.downgraded.length > 0 || frozenConclusion.rekeyedIds.length > 0
          ? {
              ...conclusion,
              ...(frozenConclusion.downgraded.length > 0
                ? { convergence_downgrades: frozenConclusion.downgraded }
                : {}),
              ...(frozenConclusion.rekeyedIds.length > 0
                ? { rekeyed_finding_ids: frozenConclusion.rekeyedIds }
                : {}),
            }
          : conclusion;
      store.upsertRound({
        ...roundRecord,
        result: JSON.stringify(persistedResult),
        endedAt: endIso,
      });

      if (verdictStep.action.kind === "pass") {
        store.upsertCase({
          ...caseBaseRecord,
          status: "pass",
          lastReviewedSha: headSha,
          updatedAt: endIso,
        });
        const forgeStatus = await writeCommitStatusSafe(
          forge,
          headSha,
          "success",
          formatReviewStatusDescription(conclusion.summary, caseId, decision.pick.crossFamily),
        );
        if (verdictStep.action.closeTerminal) {
          await orca.closeTerminal(activeTerminal, { tab: true }).catch(() => {});
        }
        const ok = okOutput("review", {
          caseId,
          round,
          verdict: "PASS",
          headSha,
          summary: conclusion.summary,
          findings: conclusion.findings,
          resolvedPriorIds: conclusion.resolved_prior_ids,
          agent: decision.pick.agent,
          model: decision.pick.model,
          family: decision.pick.family,
          crossFamily: decision.pick.crossFamily,
          terminalHandle: activeTerminal,
          reusedSession: startStep.action.kind === "dispatch_reuse",
          forgeStatus,
        });
        const downgradedBlock =
          frozenConclusion.downgraded.length > 0 && conclusion.findings.length > 0
            ? `\n${formatFindingsForDisplay(conclusion.findings)}`
            : "";
        return {
          ...ok,
          plainText: `owlgate review: PASS (${caseId}, round ${round}, ${decision.pick.agent}/${decision.pick.model})\n${conclusion.summary}${downgradedBlock}\n`,
        };
      }

      if (verdictStep.action.kind === "escalate_human") {
        store.upsertCase({
          ...caseBaseRecord,
          status: "human",
          lastReviewedSha: headSha,
          updatedAt: endIso,
        });
        const forgeStatus = await writeCommitStatusSafe(
          forge,
          headSha,
          "failure",
          formatReviewStatusDescription(conclusion.summary, caseId),
        );
        if (verdictStep.action.closeTerminal) {
          await orca.closeTerminal(activeTerminal, { tab: true }).catch(() => {});
        }
        return failReview(
          "MAX_ROUNDS_REACHED",
          verdictStep.action.reason,
          3,
          { caseId, round, verdict: "BLOCK", findings: conclusion.findings, forgeStatus },
          [conclusion.summary, formatFindingsForDisplay(conclusion.findings)],
        );
      }

      // Auto-arbitrate when BLOCK reaches arbitrate_after (and arbitrations < 2)
      store.upsertCase({
        ...caseBaseRecord,
        status: "block",
        lastReviewedSha: headSha,
        updatedAt: endIso,
      });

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
          const okArb = okOutput("review", {
            caseId,
            round,
            verdict: "PASS",
            overruledByOracle: true,
            oracleCaseId: arb.oracleCaseId,
            rulings: arb.rulings,
            headSha,
            summary: arb.message,
          });
          return {
            ...okArb,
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
        const arbBlock = okOutput("review", {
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
        });
        return {
          exitCode: arb.exitCode === 0 ? 1 : arb.exitCode,
          output: arbBlock.output,
          plainText: withSkipFooter([
            `owlgate review: BLOCK after Oracle arbitration (${arb.oracleCaseId})`,
            arb.message,
            formatFindingsForDisplay(conclusion.findings),
          ]),
        };
      }

      const forgeStatus = await writeCommitStatusSafe(
        forge,
        headSha,
        "failure",
        formatReviewStatusDescription(conclusion.summary, caseId),
      );
      const blockPayload = okOutput("review", {
        caseId,
        round,
        verdict: "BLOCK",
        headSha,
        summary: conclusion.summary,
        findings: conclusion.findings,
        resolvedPriorIds: conclusion.resolved_prior_ids,
        agent: decision.pick.agent,
        model: decision.pick.model,
        family: decision.pick.family,
        crossFamily: decision.pick.crossFamily,
        terminalHandle: activeTerminal,
        reusedSession: startStep.action.kind === "dispatch_reuse",
        arbitrationPending: false,
        forgeStatus,
        skipCommand: SKIP_ESCAPE_COMMAND,
      });
      return {
        exitCode: 1,
        output: blockPayload.output,
        plainText: withSkipFooter([
          `owlgate review: BLOCK (${caseId}, round ${round}, ${decision.pick.agent}/${decision.pick.model})`,
          conclusion.summary,
          formatFindingsForDisplay(conclusion.findings),
        ]),
      };
    }
  } finally {
    store.close();
  }
}
