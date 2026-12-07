import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { NodeHmacSigner } from "../../../adapters/crypto/hmac.js";
import { ensureRepoKey } from "../../../adapters/crypto/keys.js";
import { defaultLedgerPath, loadRepoConfig } from "../../../adapters/fs/config.js";
import {
  computePatchId,
  computeWorktreeQuad,
  getDiffStats,
  getMergeBase,
  parseRepoSlugFromUrl,
  resolvePrimaryRepoName,
  resolveDefaultBranch,
  resolveOriginUrl,
  resolveRepoRoot,
  writeAttestationTag,
} from "../../../adapters/git/index.js";
import { SqliteLedger } from "../../../adapters/sqlite/ledger.js";
import type { Verdict } from "../../../contracts/index.js";
import { BUILTIN_PRESETS } from "../../../extensions/presets/index.js";
import { issueAttestation } from "../../../kernel/attestation.js";
import { canInitiateGate, PRE_DISPATCH_ROUND } from "../../../kernel/events.js";
import { evaluateSettlement } from "../../../kernel/settle.js";
import { PicomatchGlobMatcher } from "../../../adapters/fs/l2-rules.js";
import { classifyRisk } from "../../../kernel/classify.js";
import { loadDefaultL2Rules } from "./preflight.js";
import { errorOutput, okOutput, stringFlag, rejectInjectionFlags, type ParsedArgs } from "../args.js";
import type { CliRuntimeContext } from "./init-doctor.js";
import { loadPackagedPrompt, persistFinalVerdict, runGateWithModelFallback, workerUsagePayload } from "./worker-runner.js";

export async function handleDispute(args: ParsedArgs, ctx: CliRuntimeContext, allowVerdictInjection?: boolean) {
  const injected = rejectInjectionFlags("dispute", args, allowVerdictInjection);
  if (injected) return injected;
  const rec = canInitiateGate(process.env);
  if (!rec.allowed) return errorOutput("dispute", "RECURSIVE_GATE_BLOCKED", rec.reason, 1);
  const runId = args.positionals[1];
  const findingId = stringFlag(args.flags, "finding");
  const reason = stringFlag(args.flags, "reason");
  if (!runId || !findingId || !reason) {
    return errorOutput("dispute", "INVALID_ARGS", "Usage: owlgate dispute <run_id> --finding <id> --reason <text>", 1);
  }

  const repoRoot = resolveRepoRoot(stringFlag(args.flags, "repo-root") ?? ctx.cwd);
  const config = loadRepoConfig(repoRoot);
  const preset = BUILTIN_PRESETS[config?.preset ?? "balanced-overnight"];
  const repoSlug = parseRepoSlugFromUrl(resolveOriginUrl(repoRoot), resolvePrimaryRepoName(repoRoot));
  const defaultBranch = config?.defaultBranch ?? resolveDefaultBranch(repoRoot);
  const ledger = new SqliteLedger(ctx.ledgerPath ?? defaultLedgerPath());

  try {
    const targetRun = ledger.getRun(runId);
    if (!targetRun) return errorOutput("dispute", "RUN_NOT_FOUND", `Run ${runId} not found.`, 1);

    const priorEvents = ledger.listEvents(runId);
    const isL2Stop =
      priorEvents.some((e) => e.result === "L2_REQUIRES_HUMAN") ||
      targetRun.round === PRE_DISPATCH_ROUND;
    if (isL2Stop) {
      return errorOutput(
        "dispute",
        "L2_REQUIRES_HUMAN",
        `Run ${runId} is an L2 stop; arbitration cannot waive it.`,
        1,
        `owlgate attest --manual --sha ${targetRun.head_sha} --reason <text>`,
      );
    }
    if (targetRun.gate !== "release-qa") {
      return errorOutput(
        "dispute",
        "INVALID_DISPUTE_TARGET",
        `Run ${runId} is a "${targetRun.gate}" run; only rejected release-qa runs can be disputed.`,
        1,
      );
    }
    if (targetRun.decision !== "REJECTED") {
      return errorOutput(
        "dispute",
        "INVALID_DISPUTE_TARGET",
        `Run ${runId} has decision "${targetRun.decision ?? targetRun.status}"; only settled REJECTED release-qa runs can be disputed.`,
        1,
      );
    }

    const quad = computeWorktreeQuad(repoRoot);
    const signBase = getMergeBase(repoRoot, defaultBranch, quad.head_sha);
    if (signBase === quad.head_sha) {
      return errorOutput("dispute", "EMPTY_REVIEW_RANGE", `Base equals HEAD (default branch "${defaultBranch}"); set defaultBranch in .owlgate/config.json or fetch it.`, 1);
    }
    const l2 = classifyRisk(
      { changedPaths: getDiffStats(repoRoot, signBase, quad.head_sha).changedPaths, commands: [], changeTypes: [] },
      loadDefaultL2Rules(repoRoot),
      new PicomatchGlobMatcher(),
    );
    if (l2.tier === "L2") {
      return errorOutput(
        "dispute",
        "L2_REQUIRES_HUMAN",
        `Current head hits L2 (${l2.matchedRuleIds.join(", ")}); arbitration cannot waive it.`,
        1,
        `owlgate attest --manual --sha ${quad.head_sha} --reason <text>`,
      );
    }
    if (targetRun.repo !== repoSlug) {
      return errorOutput(
        "dispute",
        "INVALID_DISPUTE_TARGET",
        `Run ${runId} belongs to repo "${targetRun.repo}", not "${repoSlug}".`,
        1,
      );
    }

    const maxExtendedRounds = config?.limits.maxExtendedRounds ?? preset.limits.maxExtendedRounds;
    const branchRounds = ledger.countRoundsForBranchBase(targetRun.repo, targetRun.branch, targetRun.base_sha);
    const effectiveRounds = Math.max(targetRun.round, branchRounds);
    const arbId = `arb-${randomUUID().slice(0, 8)}`;
    const priorFamily =
      (priorEvents.find((e) => typeof e.payload["model_family"] === "string")?.payload["model_family"] as
        | string
        | undefined) ?? null;

    ledger.appendEvent({
      run_id: arbId,
      at: new Date().toISOString(),
      phase: "running",
      kind: "run_created",
      decision: "",
      reason: `Arbitration for ${runId}/${findingId}`,
      evidence_ref: runId,
      result: "dispatched",
      rollback_plan: "",
      payload: {
        repo: repoSlug,
        branch: targetRun.branch,
        base_sha: targetRun.base_sha,
        head_sha: quad.head_sha,
        gate: "arbitration",
        round: targetRun.round,
        author_session_id: targetRun.author_session_id,
      },
    });

    let arbFinalized = false;
    const recordDisputeFailure = (result: string, errReason: string) => {
      if (arbFinalized) return;
      arbFinalized = true;
      ledger.appendEvent({
        run_id: arbId,
        at: new Date().toISOString(),
        phase: "failed",
        kind: "failed",
        decision: "",
        reason: errReason,
        evidence_ref: runId,
        result,
        rollback_plan: "",
        payload: { gate: "arbitration", disputed_run_id: runId, finding_id: findingId, round: targetRun.round },
      });
    };

    const allowedDecisions: readonly Verdict["decision"][] =
      effectiveRounds >= maxExtendedRounds ? ["ESCALATE_HUMAN"] : ["WAIVE_AND_MERGE", "EXTEND", "ESCALATE_HUMAN"];

    let nonce: string = randomUUID();
    let rawVerdict: unknown;
    let usage: Record<string, unknown> = {};
    const verdictFile = stringFlag(args.flags, "verdict-file");
    try {
      if (verdictFile) {
        const loaded = JSON.parse(readFileSync(verdictFile, "utf8")) as Record<string, unknown>;
        nonce = typeof loaded["nonce"] === "string" ? loaded["nonce"] : nonce;
        rawVerdict = { ...loaded, schema_version: 1, run_id: arbId, nonce, gate: "arbitration", head_sha: quad.head_sha };
      } else {
        const expAgent = stringFlag(args.flags, "agent");
        const expModel = stringFlag(args.flags, "model");
        const arbCharter = loadPackagedPrompt("arbitration.md");
        const ran = await runGateWithModelFallback({
          gate: "arbitration",
          role: "arbitrator",
          runId: arbId,
          headSha: quad.head_sha,
          cwd: repoRoot,
          allowedDecisions,
          untrustedSections: [
            { label: "dispute_reason", content: `Finding ${findingId}: ${reason}` },
            { label: "prior_run_events", content: JSON.stringify(priorEvents, null, 2) },
          ],
          ...(arbCharter ? { extraInstructions: arbCharter } : {}),
          config,
          ledger,
          authorFamily: priorFamily,
          ...(expAgent ? { explicitAgent: expAgent } : {}),
          ...(expModel ? { explicitModel: expModel } : {}),
        });
        if (!ran.ok || !ran.verdict) {
          recordDisputeFailure("WORKER_FAILED", ran.error ?? "arbitration worker failed");
          return errorOutput("dispute", "WORKER_FAILED", ran.error ?? "arbitration worker failed", 1);
        }
        nonce = ran.nonce;
        rawVerdict = ran.verdict;
        usage = workerUsagePayload(ran);
      }

      const settleToken = randomUUID();
      ledger.acquireSettleLease(arbId, settleToken, new Date().toISOString());
      const settled = evaluateSettlement({
        run: ledger.getRun(arbId)!,
        expectedNonce: nonce,
        lockedQuad: quad,
        currentQuad: computeWorktreeQuad(repoRoot),
        settleToken,
        verdict: rawVerdict,
        reviewerSessionId: `arbitrator-${arbId}`,
        maxWaiveFollowUps: config?.limits.maxWaiveFollowUps ?? preset.limits.maxWaiveFollowUps,
        minSafetyProofLevel: preset.minSafetyProofLevel,
        empiricalChecks: new Map(),
        owlgateActiveEnv: process.env["OWLGATE_ACTIVE"] === "1",
      });
      if (!settled.ok) {
        recordDisputeFailure(settled.code, settled.reason);
        return errorOutput("dispute", settled.code, settled.reason, 1);
      }
      if (verdictFile) persistFinalVerdict(arbId, rawVerdict);

      const rawWaived =
        rawVerdict && typeof rawVerdict === "object" && Array.isArray((rawVerdict as Record<string, unknown>)["waived_finding_ids"])
          ? ((rawVerdict as Record<string, unknown>)["waived_finding_ids"] as unknown[]).filter(
              (x): x is string => typeof x === "string" && /^F[1-9][0-9]*$/.test(x),
            )
          : [];
      const settledAt = new Date().toISOString();
      const settledArb = ledger.settleArbitrationUnderRoundCap({
        repo: targetRun.repo,
        branch: targetRun.branch,
        baseSha: targetRun.base_sha,
        targetRound: targetRun.round,
        maxExtendedRounds,
        candidateDecision: settled.effectiveDecision ?? "ESCALATE_HUMAN",
        event: {
          run_id: arbId,
          at: settledAt,
          phase: "completed",
          kind: "settled",
          decision: settled.effectiveDecision ?? "ESCALATE_HUMAN",
          reason: settled.reason,
          evidence_ref: runId,
          result: settled.code,
          rollback_plan: `git revert ${quad.head_sha}`,
          payload: {
            gate: "arbitration",
            disputed_run_id: runId,
            finding_id: findingId,
            round: targetRun.round,
            ...usage,
            ...(rawWaived.length > 0 ? { waived_finding_ids: rawWaived } : {}),
          },
        },
      });
      arbFinalized = true;
      const effective = settledArb.effectiveDecision;

      let tagName: string | null = null;
      if (effective === "WAIVE_AND_MERGE" && settled.canIssueAttestation) {
        const baseSha = signBase;
        const patchId = computePatchId(repoRoot, baseSha, quad.head_sha);
        const signer = new NodeHmacSigner();
        const { key } = ensureRepoKey(repoSlug);
        const issued = issueAttestation(
          {
            source: "settled",
            repo: repoSlug,
            head_sha: quad.head_sha,
            tree_sha: quad.tree_sha,
            patch_id: patchId,
            base_sha: baseSha,
            verdict: "WAIVE_AND_MERGE",
            run_id: arbId,
            ledger_seq: settledArb.ledgerSeq,
            issued_at: settledAt,
            settledRunApproved: true,
          },
          key,
          signer,
        );
        if (issued.ok) {
          tagName = writeAttestationTag(repoRoot, quad.head_sha, issued.attestation);
        }
      }

      return okOutput("dispute", {
        arbitrationRunId: arbId,
        disputedRunId: runId,
        findingId,
        decision: effective,
        attested: tagName !== null,
        tagName,
      });
    } catch (err) {
      recordDisputeFailure("UNEXPECTED_ERROR", err instanceof Error ? err.message : String(err));
      throw err;
    }
  } finally {
    ledger.close();
  }
}
