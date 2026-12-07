import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { hostname } from "node:os";
import { NodeHmacSigner } from "../../../adapters/crypto/hmac.js";
import { ensureRepoKey } from "../../../adapters/crypto/keys.js";
import { detectForge } from "../../../adapters/forge/index.js";
import { defaultLedgerPath, loadRepoConfig } from "../../../adapters/fs/config.js";
import { PicomatchGlobMatcher } from "../../../adapters/fs/l2-rules.js";
import {
  buildPrioritizedReviewDiff,
  computePatchId,
  computeWorktreeQuad,
  getDiffStats,
  getMergeBase,
  isCommitAncestor,
  isPlainDocPath,
  isTestFilePath,
  parseRepoSlugFromUrl,
  readCommitIntentSummary,
  resolvePrimaryRepoName,
  resolveCurrentBranch,
  resolveDefaultBranch,
  resolveOriginUrl,
  resolveRepoRoot,
  runGit,
  writeAttestationTag,
} from "../../../adapters/git/index.js";
import { WorktreePool } from "../../../adapters/git/pool.js";
import { SqliteLedger, type ReleaseQaRoundCapBlockCode } from "../../../adapters/sqlite/ledger.js";
import { validateVerdict, type Verdict } from "../../../contracts/index.js";
import { BUILTIN_PRESETS } from "../../../extensions/presets/index.js";
import { issueAttestation } from "../../../kernel/attestation.js";
import { classifyRisk } from "../../../kernel/classify.js";
import { canInitiateGate } from "../../../kernel/events.js";
import { inferModelFamily } from "../../../kernel/model-family.js";
import { buildReviewScopeInstructions, type ReviewScopeMode } from "../../../kernel/prompts.js";
import { selectReviewIntensity } from "../../../kernel/review-intensity.js";
import { detectRepeatedBlockers, detectStagnation, evaluateSettlement } from "../../../kernel/settle.js";
import { boolFlag, errorOutput, okOutput, stringFlag, rejectInjectionFlags, type ParsedArgs } from "../args.js";
import type { CliRuntimeContext } from "./init-doctor.js";
import {
  fetchPrRef,
  loadDefaultL2Rules,
  postAttestPushAndRerun,
  runEmpiricalReproForVerdict,
  runPreflightCached,
  verifyPriorReprosFixed,
} from "./preflight.js";
import {
  finalVerdictPath,
  loadFinalVerdict,
  loadPackagedPrompt,
  persistFinalVerdict,
  runGateWithModelFallback,
} from "./worker-runner.js";

export interface PriorVerdictRoundEntry {
  readonly verdict: Verdict | null;
  readonly droppedIds?: ReadonlySet<string>;
  readonly downgradedIds?: ReadonlySet<string>;
  readonly blockingIds?: ReadonlySet<string>;
}

export function reconcilePriorFindings(
  roundsChronological: readonly (Verdict | PriorVerdictRoundEntry | null)[],
): Map<string, Verdict["findings"][number]> {
  const byId = new Map<string, Verdict["findings"][number]>();
  for (const entry of roundsChronological) {
    if (!entry) continue;
    const isWrapped = "verdict" in entry;
    const v = isWrapped ? entry.verdict : entry;
    const droppedIds = isWrapped ? entry.droppedIds : undefined;
    const downgradedIds = isWrapped ? entry.downgradedIds : undefined;
    if (!v) continue;
    for (const f of v.findings) {
      // Never let evidence that settlement discarded (dropped) or downgraded overwrite an active prior finding (F1).
      if (droppedIds?.has(f.id) || downgradedIds?.has(f.id)) {
        continue;
      }
      if (f.resolved === true) {
        byId.delete(f.id);
      } else if (f.severity === "P0" || f.severity === "P1") {
        const prev = byId.get(f.id);
        // A P1 static trace without repro cannot independently establish a blocker; when an earlier finding already
        // exists for this ID, ignore the non-blocking trace so it cannot strip prior severity, risk_flags, or repro (F1).
        const isNonBlockingStaticTrace =
          f.proof_type === "file_line_trace" &&
          !f.repro &&
          !(f.severity === "P0" && (f.risk_flags?.length ?? 0) > 0);
        if (prev && isNonBlockingStaticTrace) {
          continue;
        }
        // Status-only carry-overs retain the prior entry (with its repro), while a newer surviving finding replaces
        // it verbatim so an older repro cannot clear newer independent P0/static evidence.
        if (prev && (prev.severity === "P0" || (prev.risk_flags?.length ?? 0) > 0)) {
          const mergedRiskFlags = [...new Set([...(prev.risk_flags ?? []), ...(f.risk_flags ?? [])])];
          byId.set(f.id, {
            ...f,
            severity: prev.severity === "P0" ? "P0" : f.severity,
            ...(mergedRiskFlags.length > 0 ? { risk_flags: mergedRiskFlags } : {}),
          });
        } else {
          byId.set(f.id, f);
        }
      }
    }
  }
  return byId;
}

export function isIncrementalNonProdOnly(stats: {
  readonly changedPaths: readonly string[];
  readonly docsOrCommentsOnly: boolean;
}): boolean {
  if (stats.changedPaths.length === 0) return false;
  if (stats.docsOrCommentsOnly) return true;
  return stats.changedPaths.every((p) => isTestFilePath(p) || isPlainDocPath(p));
}

export async function handleSubmit(args: ParsedArgs, ctx: CliRuntimeContext, allowVerdictInjection?: boolean) {
  const injected = rejectInjectionFlags("submit", args, allowVerdictInjection);
  if (injected) return injected;
  const rec = canInitiateGate(process.env);
  if (!rec.allowed) return errorOutput("submit", "RECURSIVE_GATE_BLOCKED", rec.reason, 1);

  const repoRoot = resolveRepoRoot(stringFlag(args.flags, "repo-root") ?? ctx.cwd);
  const config = loadRepoConfig(repoRoot);
  const preset = BUILTIN_PRESETS[config?.preset ?? "balanced-overnight"];
  const defaultBranch = config?.defaultBranch ?? resolveDefaultBranch(repoRoot);
  const originUrl = resolveOriginUrl(repoRoot);
  const repoSlug = parseRepoSlugFromUrl(originUrl, resolvePrimaryRepoName(repoRoot));
  const forgeInfo = await detectForge({
    ...(config ? { configuredType: config.forge.type } : {}),
    remoteUrl: originUrl,
  });

  const prNumber = stringFlag(args.flags, "pr");
  let quad = computeWorktreeQuad(repoRoot);
  let branch = resolveCurrentBranch(repoRoot);
  if (prNumber) {
    const prHeadSha = fetchPrRef(repoRoot, prNumber, forgeInfo.type);
    const prTreeSha = runGit(repoRoot, ["rev-parse", `${prHeadSha}^{tree}`]);
    quad = { head_sha: prHeadSha, tree_sha: prTreeSha, status_hash: "pr-head", stash_hash: "pr-head" };
    branch = `pr-${prNumber}`;
  }

  const baseSha = stringFlag(args.flags, "base") ?? getMergeBase(repoRoot, defaultBranch, quad.head_sha);
  if (baseSha === quad.head_sha) {
    return errorOutput("submit", "EMPTY_REVIEW_RANGE", `Base equals HEAD (default branch "${defaultBranch}"); set defaultBranch in .owlgate/config.json or fetch it.`, 1);
  }
  const patchId = computePatchId(repoRoot, baseSha, quad.head_sha);
  const diffStats = getDiffStats(repoRoot, baseSha, quad.head_sha);
  const l2Rules = loadDefaultL2Rules(repoRoot);
  const l2Matcher = new PicomatchGlobMatcher();
  const risk = classifyRisk(
    { changedPaths: diffStats.changedPaths, commands: [], changeTypes: [] },
    l2Rules,
    l2Matcher,
  );

  const ledger = new SqliteLedger(ctx.ledgerPath ?? defaultLedgerPath());
  let recordSubmitFailure: ((result: string, reason: string) => void) | null = null;
  try {
    if (ledger.getKv("paused") === "1") {
      return errorOutput("submit", "GATE_PAUSED", "owlgate is paused; run `owlgate resume` first.", 1, "owlgate resume");
    }

    if (risk.tier === "L2") {
      const runId = `qa-${randomUUID().slice(0, 8)}`;
      const at = new Date().toISOString();
      ledger.recordPreDispatchStop({
        runId,
        at,
        repo: repoSlug,
        branch,
        baseSha,
        headSha: quad.head_sha,
        gate: "release-qa",
        authorSessionId: stringFlag(args.flags, "author-session") ?? process.env["ORCA_SESSION_ID"] ?? "unknown",
        reason: `L2 rules matched: ${risk.matchedRuleIds.join(", ")}`,
        result: "L2_REQUIRES_HUMAN",
        extraPayload: { l2_rules: risk.matchedRuleIds },
      });
      return errorOutput(
        "submit",
        "L2_REQUIRES_HUMAN",
        `Change matches L2 rules (${risk.matchedRuleIds.join(", ")}); a human must review and sign.`,
        1,
        `owlgate attest --manual --sha ${quad.head_sha} --reason <text>`,
        { runId, headSha: quad.head_sha, l2Rules: risk.matchedRuleIds },
      );
    }

    const prevApproved = ledger.findLatestApprovedRunByPatchId(repoSlug, patchId);
    const intensity = selectReviewIntensity({
      currentPatchId: patchId,
      previousApprovedPatchId: prevApproved ? patchId : null,
      docsOrCommentsOnly: diffStats.docsOrCommentsOnly,
      hitsL2Rule: false,
      changedLines: diffStats.nonTestChangedLines,
      hasNewNonTestFiles: diffStats.hasNewNonTestFiles,
      diffReviewMaxLines: config?.limits.diffReviewMaxLines ?? preset.limits.diffReviewMaxLines,
    });

    const signer = new NodeHmacSigner();
    const { key: signingKey } = ensureRepoKey(repoSlug);
    const runId = `qa-${randomUUID().slice(0, 8)}`;
    const nowIso = new Date().toISOString();
    const noPushTag = boolFlag(args.flags, "no-push-tag");

    if (intensity === "reuse" && prevApproved) {
      const issued = issueAttestation(
        {
          source: "reused",
          repo: repoSlug,
          head_sha: quad.head_sha,
          tree_sha: quad.tree_sha,
          patch_id: patchId,
          base_sha: baseSha,
          verdict: prevApproved.verdict,
          run_id: runId,
          ledger_seq: ledger.listEvents().length + 1,
          issued_at: nowIso,
          reused_from_run: prevApproved.run_id,
          previousPatchId: patchId,
        },
        signingKey,
        signer,
      );
      if (!issued.ok) return errorOutput("submit", issued.code, issued.reason, 1);
      writeAttestationTag(repoRoot, quad.head_sha, issued.attestation);
      const pushMeta = await postAttestPushAndRerun({
        repoRoot,
        repoSlug,
        headSha: quad.head_sha,
        ...(prNumber ? { prNumber } : {}),
        noPushTag,
        originUrl,
        forgeType: forgeInfo.type,
        baseUrl: forgeInfo.baseUrl,
        apiBaseUrl: forgeInfo.apiBaseUrl,
      });
      ledger.appendEvent({
        run_id: runId,
        at: nowIso,
        phase: "completed",
        kind: "attestation_issued",
        decision: prevApproved.verdict,
        reason: `Reused verdict from ${prevApproved.run_id} (identical patch-id)`,
        evidence_ref: issued.tagName,
        result: "reused",
        rollback_plan: `git revert ${quad.head_sha}`,
        payload: { repo: repoSlug, head_sha: quad.head_sha, patch_id: patchId, verdict: prevApproved.verdict, reused_from_run: prevApproved.run_id },
      });
      return okOutput("submit", {
        runId,
        intensity,
        decision: prevApproved.verdict,
        attested: true,
        tagName: issued.tagName,
        reusedFromRun: prevApproved.run_id,
        ...pushMeta,
      });
    }

    const maxExtendedRounds = config?.limits.maxExtendedRounds ?? preset.limits.maxExtendedRounds;
    const maxRounds = Math.min(config?.limits.maxQaRounds ?? preset.limits.maxQaRounds, maxExtendedRounds);
    const isExtended = boolFlag(args.flags, "extended");
    const roundCapError = (
      code: ReleaseQaRoundCapBlockCode,
      prevRounds: number,
    ) =>
      code === "MAX_EXTENDED_ROUNDS_EXCEEDED"
        ? errorOutput(
            "submit",
            "MAX_EXTENDED_ROUNDS_EXCEEDED",
            `Branch reached ${prevRounds}/${maxExtendedRounds} extended release-qa rounds; stop looping and escalate to a human (or consult Oracle via \`owlgate decision\`).`,
            1,
            `owlgate attest --manual --sha ${quad.head_sha} --reason <text>`,
            { prevRounds, maxRounds, maxExtendedRounds, headSha: quad.head_sha },
          )
        : code === "ROUND_IN_PROGRESS"
          ? errorOutput(
              "submit",
              "ROUND_IN_PROGRESS",
              `Release-QA round ${prevRounds} is still in progress; wait for it to finish before submitting an extended round.`,
              1,
              "owlgate status",
              { prevRounds, maxRounds, maxExtendedRounds },
            )
          : code === "EXTENSION_REQUIRES_ARBITRATION"
            ? errorOutput(
                "submit",
                "EXTENSION_REQUIRES_ARBITRATION",
                `Branch reached ${prevRounds}/${maxRounds} release-qa rounds; \`--extended\` requires a prior arbitration \`EXTEND\` verdict for round ${prevRounds} via \`owlgate dispute\`.`,
                1,
                "owlgate dispute",
                { prevRounds, maxRounds, maxExtendedRounds },
              )
            : errorOutput(
                "submit",
                "MAX_ROUNDS_EXCEEDED",
                `Branch reached ${prevRounds}/${maxRounds} release-qa rounds; invoke arbitration via \`owlgate dispute\`.`,
                1,
                "owlgate dispute",
                { prevRounds, maxRounds, maxExtendedRounds },
              );
    const activeRoundStaleMs = Math.max(
      (config?.limits.defaultTimeoutMinutes ?? preset.limits.defaultTimeoutMinutes) * 60_000 * 2,
      120_000,
    );
    const initialCap = ledger.checkReleaseQaRoundCap({
      repo: repoSlug,
      branch,
      baseSha,
      maxRounds,
      maxExtendedRounds,
      extended: isExtended,
      staleAfterMs: activeRoundStaleMs,
    });
    if (!initialCap.ok) return roundCapError(initialCap.code, initialCap.prevRounds);

    const preflight = runPreflightCached(
      ledger,
      repoRoot,
      baseSha,
      quad.head_sha,
      quad.tree_sha,
      config?.preflight.commands ?? [],
    );
    if (!preflight.passed) return errorOutput("submit", "PREFLIGHT_FAILED", preflight.summary, 1);

    if (intensity === "skip_preflight_only") {
      const issued = issueAttestation(
        {
          source: "settled",
          repo: repoSlug,
          head_sha: quad.head_sha,
          tree_sha: quad.tree_sha,
          patch_id: patchId,
          base_sha: baseSha,
          verdict: "APPROVED",
          run_id: runId,
          ledger_seq: ledger.listEvents().length + 1,
          issued_at: nowIso,
          settledRunApproved: true,
        },
        signingKey,
        signer,
      );
      if (!issued.ok) return errorOutput("submit", issued.code, issued.reason, 1);
      writeAttestationTag(repoRoot, quad.head_sha, issued.attestation);
      const pushMeta = await postAttestPushAndRerun({
        repoRoot,
        repoSlug,
        headSha: quad.head_sha,
        ...(prNumber ? { prNumber } : {}),
        noPushTag,
        originUrl,
        forgeType: forgeInfo.type,
        baseUrl: forgeInfo.baseUrl,
        apiBaseUrl: forgeInfo.apiBaseUrl,
      });
      ledger.appendEvent({
        run_id: runId,
        at: nowIso,
        phase: "completed",
        kind: "attestation_issued",
        decision: "APPROVED",
        reason: "Docs/comments only change passed preflight.",
        evidence_ref: issued.tagName,
        result: "attested",
        rollback_plan: `git revert ${quad.head_sha}`,
        payload: { repo: repoSlug, head_sha: quad.head_sha, patch_id: patchId, verdict: "APPROVED" },
      });
      return okOutput("submit", { runId, intensity, decision: "APPROVED", attested: true, tagName: issued.tagName, ...pushMeta });
    }

    const authorSession = stringFlag(args.flags, "author-session") ?? process.env["ORCA_SESSION_ID"] ?? "unknown";
    const authorModel = stringFlag(args.flags, "author-model") ?? process.env["ORCA_AGENT_MODEL"];
    const authorFamily = authorModel ? inferModelFamily(authorModel) : null;
    const reviewerSession = stringFlag(args.flags, "reviewer-session") ?? `worker-${runId}`;

    const verdictFile = stringFlag(args.flags, "verdict-file");
    const branchHistory = ledger.listBranchReleaseQaHistory(repoSlug, branch, baseSha);
    const priorRejectedRun = branchHistory.latestRejectedRun;
    const priorVerdict = priorRejectedRun ? loadFinalVerdict(priorRejectedRun.run_id) : null;
    const isDeltaEligible = Boolean(priorRejectedRun && priorVerdict);

    // Post-approval incremental diff_review: when the branch already has a settled APPROVED/WAIVE_AND_MERGE head on
    // the same baseSha (with no newer rejection) and the increment touches only docs, comments, or tests (non-L2),
    // narrow the fresh settled release-qa run to diff_review over approvedHead..head instead of full_review.
    let incrementalApprovedBase: {
      readonly runId: string;
      readonly headSha: string;
      readonly verdict: "APPROVED" | "WAIVE_AND_MERGE";
    } | null = null;
    if (!isDeltaEligible && intensity === "full_review") {
      const latestApproved = ledger.findLatestApprovedHeadForBranchBase(repoSlug, branch, baseSha);
      if (
        latestApproved &&
        latestApproved.headSha !== quad.head_sha &&
        isCommitAncestor(repoRoot, baseSha, latestApproved.headSha)
      ) {
        try {
          const incStats = getDiffStats(repoRoot, latestApproved.headSha, quad.head_sha);
          const incRisk = classifyRisk(
            { changedPaths: incStats.changedPaths, commands: [], changeTypes: [] },
            l2Rules,
            l2Matcher,
          );
          if (incRisk.tier !== "L2" && isIncrementalNonProdOnly(incStats)) {
            incrementalApprovedBase = latestApproved;
          }
        } catch {
          // If the previously approved commit is unreachable, fall back cleanly to full review.
        }
      }
    }

    const reviewScope: ReviewScopeMode = isDeltaEligible
      ? branchHistory.rejectedRuns.length + 1 >= 3
        ? "convergence"
        : "delta"
      : intensity === "diff_review" || incrementalApprovedBase !== null
        ? "diff_review"
        : "full";

    const priorFindingDetailsById =
      isDeltaEligible && priorRejectedRun && priorVerdict
        ? reconcilePriorFindings(
            branchHistory.rejectedRuns.map((r) => {
              const meta = branchHistory.rejectedSettlementMetaByRun.get(r.run_id);
              return {
                verdict: r.run_id === priorRejectedRun.run_id ? priorVerdict : loadFinalVerdict(r.run_id),
                ...(meta ? { droppedIds: meta.droppedIds, downgradedIds: meta.downgradedIds, blockingIds: meta.blockingIds } : {}),
              };
            }),
          )
        : new Map<string, Verdict["findings"][number]>();

    // Derive effective waivers once: never waive P0, risk-flagged, or unknown findings across replay, prompt, or settlement (F1).
    const effectiveWaivedFindingIds = branchHistory.waivedFindingIds.filter((id) => {
      const f = priorFindingDetailsById.get(id) ?? priorVerdict?.findings.find((item) => item.id === id);
      if (!f) return false;
      return f.severity !== "P0" && (f.risk_flags?.length ?? 0) === 0;
    });

    let verifiedPriorReproIds: readonly string[] = [];
    let inconclusivePriorReproIds: readonly string[] = [];
    if (!verdictFile && isDeltaEligible && priorVerdict) {
      const waivedSet = new Set(effectiveWaivedFindingIds);
      const effectivePriorBlockingIds = (
        branchHistory.latestRejectedBlockingIds.length > 0
          ? branchHistory.latestRejectedBlockingIds
          : priorVerdict.findings
              .filter((f) => f.resolved !== true && (f.severity === "P0" || f.severity === "P1"))
              .map((f) => f.id)
      ).filter((id) => !waivedSet.has(id));
      const priorReproCheck = verifyPriorReprosFixed({
        repoRoot,
        baseSha,
        headSha: quad.head_sha,
        priorVerdict,
        priorFindings: [...priorFindingDetailsById.values()],
        priorBlockingIds: effectivePriorBlockingIds,
        config,
      });
      if (priorReproCheck.stillFailingIds.length > 0) {
        return errorOutput(
          "submit",
          "PRIOR_REPRO_STILL_FAILS",
          `Prior blocking repro(s) still fail on head (${priorReproCheck.stillFailingIds.join(", ")}); fix them locally before re-submitting.`,
          1,
          undefined,
          { stillFailingIds: priorReproCheck.stillFailingIds, headSha: quad.head_sha, priorRunId: priorRejectedRun!.run_id },
        );
      }
      verifiedPriorReproIds = priorReproCheck.fixedIds;
      inconclusivePriorReproIds = priorReproCheck.inconclusiveIds;
    }

    const reserved = ledger.reserveReleaseQaRound({
      repo: repoSlug,
      branch,
      baseSha,
      maxRounds,
      maxExtendedRounds,
      extended: isExtended,
      staleAfterMs: activeRoundStaleMs,
      event: {
        run_id: runId,
        at: new Date().toISOString(),
        phase: "running",
        kind: "run_created",
        decision: "",
        reason: `release-qa (${intensity}/${reviewScope})`,
        evidence_ref: "",
        result: "dispatched",
        rollback_plan: "",
        payload: {
          repo: repoSlug,
          branch,
          base_sha: baseSha,
          head_sha: quad.head_sha,
          gate: "release-qa",
          review_scope: reviewScope,
          author_session_id: authorSession,
          owner_pid: process.pid,
          owner_host: hostname(),
        },
      },
    });
    if (!reserved.ok) return roundCapError(reserved.code, reserved.prevRounds);

    let submitFinalized = false;
    recordSubmitFailure = (result: string, reason: string) => {
      if (submitFinalized) return;
      submitFinalized = true;
      ledger.appendEvent({
        run_id: runId,
        at: new Date().toISOString(),
        phase: "failed",
        kind: "failed",
        decision: "",
        reason,
        evidence_ref: verdictFile ?? "",
        result,
        rollback_plan: "",
        payload: {
          repo: repoSlug,
          branch,
          base_sha: baseSha,
          head_sha: quad.head_sha,
          gate: "release-qa",
          round: reserved.round,
        },
      });
    };

    let nonce = stringFlag(args.flags, "nonce") ?? randomUUID();
    let rawVerdict: unknown;
    let workerMeta: { agent?: string; model?: string; family?: string; sameFamily?: boolean; durationMs?: number; tokens?: number | null } = {};
    const warnings: string[] = [];

    if (verdictFile) {
      const loaded = JSON.parse(readFileSync(verdictFile, "utf8")) as Record<string, unknown>;
      rawVerdict = { ...loaded, run_id: loaded["run_id"] ?? runId, nonce: loaded["nonce"] ?? nonce };
    } else {
      const charter = loadPackagedPrompt("release-qa.md");
      const scopeInstructions = buildReviewScopeInstructions({
        scope: reviewScope,
        round: reserved.round,
        ...(config?.preflight.commands.length ? { preflightSummary: preflight.summary } : {}),
        ...(effectiveWaivedFindingIds.length > 0 ? { waivedFindingIds: effectiveWaivedFindingIds } : {}),
        ...(verifiedPriorReproIds.length > 0 ? { verifiedPriorReproIds } : {}),
        ...(inconclusivePriorReproIds.length > 0 ? { inconclusivePriorReproIds } : {}),
      });
      const extraInstructions = [charter, scopeInstructions].filter(Boolean).join("\n\n");

      const untrustedSections: { readonly label: string; readonly content: string }[] = [];
      const explicitIntent = stringFlag(args.flags, "intent")?.trim();
      const rawChangeIntent =
        explicitIntent ||
        readCommitIntentSummary(
          repoRoot,
          incrementalApprovedBase ? incrementalApprovedBase.headSha : baseSha,
          quad.head_sha,
          4_000,
        );
      const changeIntent = incrementalApprovedBase
        ? [
            `Incremental review against previously settled ${incrementalApprovedBase.verdict} run ${incrementalApprovedBase.runId} (${incrementalApprovedBase.headSha.slice(0, 12)}..${quad.head_sha.slice(0, 12)}); this increment modifies only docs, comments, or tests.`,
            rawChangeIntent,
          ]
            .filter(Boolean)
            .join("\n\n")
        : rawChangeIntent;
      if (changeIntent) {
        untrustedSections.push({ label: "change_intent", content: changeIntent.slice(0, 4_000) });
      }
      const fixReport = stringFlag(args.flags, "fix-report")?.trim();

      if (isDeltaEligible && priorRejectedRun && priorVerdict) {
        const activeIds =
          branchHistory.latestRejectedBlockingIds.length > 0
            ? branchHistory.latestRejectedBlockingIds
            : priorVerdict.findings
                .filter((f) => f.resolved !== true && (f.severity === "P0" || f.severity === "P1"))
                .map((f) => f.id);
        const blockingFindings = activeIds.map((id) => {
          const f = priorFindingDetailsById.get(id);
          if (f) {
            return {
              id: f.id,
              severity: f.severity,
              category: f.category,
              title: f.title,
              ...(f.file ? { file: f.file } : {}),
              ...(f.line ? { line: f.line } : {}),
              ...(f.covers ? { covers: f.covers } : {}),
              ...(f.trace ? { trace: f.trace } : {}),
            };
          }
          return {
            id,
            severity: "P0",
            category: "prior_blocker",
            title: "Unaddressed prior blocking finding carried from earlier round",
          };
        });
        const priorSummary = {
          prior_run_id: priorRejectedRun.run_id,
          prior_head_sha: priorRejectedRun.head_sha,
          blocking_findings: blockingFindings,
        };
        untrustedSections.push({ label: "prior_verdict", content: JSON.stringify(priorSummary, null, 2) });
        if (fixReport) {
          untrustedSections.push({ label: "fix_report", content: fixReport.slice(0, 8_000) });
        }

        const DELTA_DIFF_CAP = 48_000;
        let fixDiffPack;
        try {
          fixDiffPack = buildPrioritizedReviewDiff({
            repoRoot,
            baseSha,
            fromSha: priorRejectedRun.head_sha,
            toSha: quad.head_sha,
            maxChars: DELTA_DIFF_CAP,
          });
        } catch {
          fixDiffPack = null;
        }
        if (!fixDiffPack || fixDiffPack.content.trim().length === 0) {
          fixDiffPack = buildPrioritizedReviewDiff({
            repoRoot,
            baseSha,
            fromSha: baseSha,
            toSha: quad.head_sha,
            maxChars: DELTA_DIFF_CAP,
          });
        }
        if (fixDiffPack.truncated) {
          warnings.push(`Fix diff is ${fixDiffPack.totalChars} chars (after excluding ${fixDiffPack.excludedGenerated.length} generated file(s)); inlined --stat plus first ${DELTA_DIFF_CAP} chars prioritized by source tier.`);
        }
        untrustedSections.push({ label: "fix_diff", content: fixDiffPack.content });
      } else {
        const FULL_DIFF_CAP = 48_000;
        const diffFromSha = incrementalApprovedBase ? incrementalApprovedBase.headSha : baseSha;
        const fullDiffPack = buildPrioritizedReviewDiff({
          repoRoot,
          baseSha,
          fromSha: diffFromSha,
          toSha: quad.head_sha,
          maxChars: FULL_DIFF_CAP,
        });
        if (fullDiffPack.truncated) {
          warnings.push(`Diff is ${fullDiffPack.totalChars} chars (after excluding ${fullDiffPack.excludedGenerated.length} generated file(s)); inlined --stat plus first ${FULL_DIFF_CAP} chars prioritized by source tier, read remaining files selectively from worktree.`);
        }
        untrustedSections.push({ label: "git_diff", content: fullDiffPack.content });
      }

      const pool = new WorktreePool(repoRoot);
      const lease = pool.acquire({ sha: quad.head_sha });
      try {
        const expAgent = stringFlag(args.flags, "agent");
        const expModel = stringFlag(args.flags, "model");
        const expEffort = stringFlag(args.flags, "effort") as "low" | "medium" | "high" | "xhigh" | undefined;
        const ran = await runGateWithModelFallback({
          gate: "release-qa",
          role: "reviewer",
          runId,
          headSha: quad.head_sha,
          cwd: lease.path,
          allowedDecisions: ["APPROVED", "REJECTED"],
          untrustedSections,
          extraInstructions,
          config,
          ledger,
          authorFamily,
          ...(expAgent ? { explicitAgent: expAgent } : {}),
          ...(expModel ? { explicitModel: expModel } : {}),
          ...(expEffort ? { explicitEffort: expEffort } : {}),
          ...(!expEffort && reviewScope !== "full" ? { effortCap: "medium" as const } : {}),
        });
        warnings.push(...ran.warnings);
        if (!ran.ok || !ran.verdict) {
          const errMsg = ran.error ?? "all model candidates failed";
          recordSubmitFailure("WORKER_FAILED", errMsg);
          return errorOutput("submit", "WORKER_FAILED", errMsg, 1);
        }
        nonce = ran.nonce;
        rawVerdict = ran.verdict;
        workerMeta = {
          agent: ran.agent,
          model: ran.model,
          family: ran.family,
          sameFamily: ran.sameFamily,
          durationMs: ran.durationMs,
          tokens: ran.tokens,
        };
      } finally {
        lease.release();
      }
    }

    const empiricalChecks = runEmpiricalReproForVerdict({
      repoRoot,
      baseSha,
      headSha: quad.head_sha,
      rawVerdict,
      config,
    });

    const settleToken = randomUUID();
    if (!ledger.acquireSettleLease(runId, settleToken, new Date().toISOString())) {
      submitFinalized = true;
      return errorOutput("submit", "LEASE_CONFLICT", "Failed to acquire settlement lease.", 1);
    }

    const currentQuad = prNumber ? quad : computeWorktreeQuad(repoRoot);
    const settled = evaluateSettlement({
      run: ledger.getRun(runId)!,
      expectedNonce: nonce,
      lockedQuad: quad,
      currentQuad,
      settleToken,
      verdict: rawVerdict,
      reviewerSessionId: reviewerSession,
      maxWaiveFollowUps: config?.limits.maxWaiveFollowUps ?? preset.limits.maxWaiveFollowUps,
      minSafetyProofLevel: preset.minSafetyProofLevel,
      empiricalChecks,
      owlgateActiveEnv: process.env["OWLGATE_ACTIVE"] === "1",
      ...(effectiveWaivedFindingIds.length > 0 ? { waivedFindingIds: effectiveWaivedFindingIds } : {}),
      ...(verifiedPriorReproIds.length > 0 ? { verifiedPriorReproIds } : {}),
      ...(inconclusivePriorReproIds.length > 0 ? { inconclusivePriorReproIds } : {}),
    });
    if (!settled.ok) {
      recordSubmitFailure(settled.code, settled.reason);
      return errorOutput("submit", settled.code, settled.reason, 1);
    }
    if (verdictFile) persistFinalVerdict(runId, rawVerdict);

    const parsedFinalVerdict = validateVerdict(rawVerdict);
    const currentFindingsById = new Map<string, Verdict["findings"][number]>();
    if (parsedFinalVerdict.ok) {
      for (const f of parsedFinalVerdict.value.findings) {
        currentFindingsById.set(f.id, f);
      }
    }
    const summarizeFinding = (id: string) => {
      const f = currentFindingsById.get(id) ?? priorFindingDetailsById.get(id);
      if (!f) return { id };
      return {
        id: f.id,
        severity: f.severity,
        category: f.category,
        title: f.title,
        ...(f.file ? { file: f.file } : {}),
        ...(f.line ? { line: f.line } : {}),
        ...(f.covers ? { covers: f.covers } : {}),
        ...(f.repro?.cmd ? { reproCmd: f.repro.cmd } : {}),
        ...(f.trace && f.trace.length > 0 ? { trace: f.trace } : {}),
        ...(f.risk_flags && f.risk_flags.length > 0 ? { riskFlags: f.risk_flags } : {}),
      };
    };

    const repeatedBlockingIds =
      settled.effectiveDecision === "REJECTED"
        ? detectRepeatedBlockers(branchHistory.latestRejectedBlockingIds, settled.blockingFindingIds)
        : [];
    if (repeatedBlockingIds.length > 0) {
      warnings.push(
        `Repeated blocker(s) across consecutive rounds (${repeatedBlockingIds.join(", ")}); stop patching symptoms, test the shared premise directly, or run \`owlgate dispute ${runId} --finding ${repeatedBlockingIds[0]} --reason "<rebuttal>"\`.`,
      );
    }

    const stagnated =
      settled.effectiveDecision === "REJECTED" &&
      detectStagnation([...branchHistory.rejectedBlockingCounts, settled.blockingFindingIds.length]);
    if (stagnated) {
      const firstId = settled.blockingFindingIds[0] ?? "F1";
      warnings.push(
        `Stagnation detected (blocking count did not decrease across consecutive rejections); run \`owlgate dispute ${runId} --finding ${firstId} --reason "<rebuttal>"\` before pushing another fix.`,
      );
    }

    const findingCategories = settled.blockingFindingIds
      .map((id) => {
        const f = currentFindingsById.get(id) ?? priorFindingDetailsById.get(id);
        return f ? { id: f.id, category: f.category, ...(f.file ? { file: f.file } : {}) } : null;
      })
      .filter((x): x is { id: string; category: string; file?: string } => x !== null);
    const primaryCategory = findingCategories[0]?.category;

    const settledAt = new Date().toISOString();
    ledger.appendEvent({
      run_id: runId,
      at: settledAt,
      phase: settled.effectiveDecision === "ESCALATE_HUMAN" ? "escalated" : "completed",
      kind: "settled",
      decision: settled.effectiveDecision ?? "",
      reason: settled.reason,
      evidence_ref: verdictFile ?? "",
      result: settled.code,
      rollback_plan: `git revert ${quad.head_sha}`,
      payload: {
        repo: repoSlug,
        patch_id: patchId,
        can_issue_attestation: settled.canIssueAttestation,
        gate: "release-qa",
        review_scope: reviewScope,
        reviewer_session_id: reviewerSession,
        decision: settled.effectiveDecision,
        model_family: workerMeta.family ?? null,
        duration_ms: workerMeta.durationMs ?? null,
        ...(workerMeta.agent ? { agent: workerMeta.agent, model: workerMeta.model ?? null } : {}),
        ...(typeof workerMeta.tokens === "number" ? { tokens: workerMeta.tokens } : {}),
        blockingCount: settled.blockingFindingIds.length,
        blockingFindingIds: settled.blockingFindingIds,
        ...(repeatedBlockingIds.length > 0 ? { repeatedBlockingIds } : {}),
        ...(primaryCategory ? { category: primaryCategory } : {}),
        ...(findingCategories.length > 0 ? { findingCategories } : {}),
        stagnated,
        dropped: settled.dropped,
        downgradedFollowUpIds: settled.downgradedFollowUpIds,
      },
    });
    submitFinalized = true;

    let tagName: string | null = null;
    let pushMeta = { tagPushed: false, checkRerun: false };
    if (
      settled.canIssueAttestation &&
      (settled.effectiveDecision === "APPROVED" || settled.effectiveDecision === "WAIVE_AND_MERGE")
    ) {
      const issued = issueAttestation(
        {
          source: "settled",
          repo: repoSlug,
          head_sha: quad.head_sha,
          tree_sha: quad.tree_sha,
          patch_id: patchId,
          base_sha: baseSha,
          verdict: settled.effectiveDecision,
          run_id: runId,
          ledger_seq: ledger.listEvents().length + 1,
          issued_at: settledAt,
          settledRunApproved: true,
        },
        signingKey,
        signer,
      );
      if (!issued.ok) return errorOutput("submit", issued.code, issued.reason, 1);
      tagName = writeAttestationTag(repoRoot, quad.head_sha, issued.attestation);
      pushMeta = await postAttestPushAndRerun({
        repoRoot,
        repoSlug,
        headSha: quad.head_sha,
        ...(prNumber ? { prNumber } : {}),
        noPushTag,
        originUrl,
        forgeType: forgeInfo.type,
        baseUrl: forgeInfo.baseUrl,
        apiBaseUrl: forgeInfo.apiBaseUrl,
      });
      ledger.appendEvent({
        run_id: runId,
        at: settledAt,
        phase: "completed",
        kind: "attestation_issued",
        decision: settled.effectiveDecision,
        reason: "Signed attestation tag written",
        evidence_ref: tagName,
        result: "attested",
        rollback_plan: `git revert ${quad.head_sha}`,
        payload: { repo: repoSlug, head_sha: quad.head_sha, patch_id: patchId, verdict: settled.effectiveDecision },
      });
    }

    const persistedPath = finalVerdictPath(runId);
    const includeFixBrief =
      settled.effectiveDecision === "REJECTED" || settled.effectiveDecision === "ESCALATE_HUMAN";
    return okOutput(
      "submit",
      {
        runId,
        intensity,
        reviewScope,
        stagnated,
        decision: settled.effectiveDecision,
        attested: tagName !== null,
        tagName,
        ...pushMeta,
        worker: workerMeta,
        blockingFindingIds: settled.blockingFindingIds,
        downgradedFollowUpIds: settled.downgradedFollowUpIds,
        dropped: settled.dropped,
        inconclusiveIds: settled.inconclusiveIds,
        ...(repeatedBlockingIds.length > 0 ? { repeatedBlockingIds } : {}),
        ...(includeFixBrief && persistedPath ? { verdictPath: persistedPath } : {}),
        ...(includeFixBrief && settled.blockingFindingIds.length > 0
          ? { blockingFindings: settled.blockingFindingIds.map(summarizeFinding) }
          : {}),
        ...(includeFixBrief && settled.downgradedFollowUpIds.length > 0
          ? { downgradedFindings: settled.downgradedFollowUpIds.map(summarizeFinding) }
          : {}),
      },
      warnings,
    );
  } catch (err) {
    try {
      recordSubmitFailure?.("UNEXPECTED_ERROR", err instanceof Error ? err.message : String(err));
    } catch {
      // Preserve the original failure when ledger persistence also fails.
    }
    throw err;
  } finally {
    ledger.close();
  }
}
