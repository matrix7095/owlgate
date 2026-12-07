import { validateVerdict, type Verdict } from "../contracts/index.js";
import { quadsEqual } from "./events.js";
import type { RunRecord, WorktreeQuad } from "./ports.js";

export type ReproOutcome = "reproduced" | "not_reproduced" | "error_or_timeout";

export interface EmpiricalReproCheck {
  readonly findingId: string;
  readonly headRun1: ReproOutcome;
  readonly headRun2: ReproOutcome;
  readonly baseRun: ReproOutcome;
  readonly diffAddsCallToFaultyCode: boolean;
}

export interface SettlementInput {
  readonly run: RunRecord;
  readonly expectedNonce: string;
  readonly lockedQuad: WorktreeQuad;
  readonly currentQuad: WorktreeQuad;
  readonly settleToken: string;
  readonly verdict: unknown;
  readonly reviewerSessionId: string;
  readonly maxWaiveFollowUps: number;
  readonly minSafetyProofLevel: 1 | 2 | 3 | 4 | 5;
  readonly empiricalChecks: ReadonlyMap<string, EmpiricalReproCheck>;
  readonly owlgateActiveEnv: boolean;
  readonly waivedFindingIds?: readonly string[];
  readonly verifiedPriorReproIds?: readonly string[];
  readonly inconclusivePriorReproIds?: readonly string[];
}

export function detectStagnation(rejectedBlockingCounts: readonly number[]): boolean {
  if (rejectedBlockingCounts.length < 2) return false;
  const last = rejectedBlockingCounts[rejectedBlockingCounts.length - 1]!;
  const prev = rejectedBlockingCounts[rejectedBlockingCounts.length - 2]!;
  return last > 0 && last >= prev;
}

export function detectRepeatedBlockers(
  priorBlockingIds: readonly string[],
  currentBlockingIds: readonly string[],
): readonly string[] {
  if (priorBlockingIds.length === 0 || currentBlockingIds.length === 0) return [];
  const priorSet = new Set(priorBlockingIds);
  return [...new Set(currentBlockingIds.filter((id) => priorSet.has(id)))];
}

export interface DroppedFinding {
  readonly findingId: string;
  readonly reason: string;
}

export interface SettlementDecision {
  readonly ok: boolean;
  readonly code: string;
  readonly effectiveDecision: Verdict["decision"] | null;
  readonly canIssueAttestation: boolean;
  readonly blockingFindingIds: readonly string[];
  readonly downgradedFollowUpIds: readonly string[];
  readonly dropped: readonly DroppedFinding[];
  readonly inconclusiveIds: readonly string[];
  readonly reason: string;
}

export function evaluateSettlement(input: SettlementInput): SettlementDecision {
  if (input.run.settled_at !== null) {
    return {
      ok: false,
      code: "ALREADY_SETTLED",
      effectiveDecision: null,
      canIssueAttestation: false,
      blockingFindingIds: [],
      downgradedFollowUpIds: [],
      dropped: [],
      inconclusiveIds: [],
      reason: `Run ${input.run.run_id} is already settled.`,
    };
  }
  if (input.run.settle_token !== input.settleToken) {
    return {
      ok: false,
      code: "LEASE_MISMATCH",
      effectiveDecision: null,
      canIssueAttestation: false,
      blockingFindingIds: [],
      downgradedFollowUpIds: [],
      dropped: [],
      inconclusiveIds: [],
      reason: "Concurrent settlement rejected: settle_token lease does not match.",
    };
  }

  if (!quadsEqual(input.lockedQuad, input.currentQuad)) {
    return {
      ok: false,
      code: "QUAD_CHANGED",
      effectiveDecision: null,
      canIssueAttestation: false,
      blockingFindingIds: [],
      downgradedFollowUpIds: [],
      dropped: [],
      inconclusiveIds: [],
      reason: "Worktree quad changed after dispatch; old verdict cannot settle.",
    };
  }

  if (
    input.reviewerSessionId.trim().length === 0 ||
    input.reviewerSessionId === input.run.author_session_id
  ) {
    return {
      ok: false,
      code: "SELF_REVIEW_FORBIDDEN",
      effectiveDecision: null,
      canIssueAttestation: false,
      blockingFindingIds: [],
      downgradedFollowUpIds: [],
      dropped: [],
      inconclusiveIds: [],
      reason: "Reviewer session matches author session; no attestation may be settled.",
    };
  }

  const parsed = validateVerdict(input.verdict);
  if (!parsed.ok) {
    return {
      ok: false,
      code: "VERDICT_SCHEMA_INVALID",
      effectiveDecision: null,
      canIssueAttestation: false,
      blockingFindingIds: [],
      downgradedFollowUpIds: [],
      dropped: [],
      inconclusiveIds: [],
      reason: parsed.issues.map((i) => `${i.path}: ${i.message}`).join("; "),
    };
  }
  const verdict = parsed.value;

  if (verdict.run_id !== input.run.run_id || verdict.nonce !== input.expectedNonce) {
    return {
      ok: false,
      code: "NONCE_OR_RUN_MISMATCH",
      effectiveDecision: null,
      canIssueAttestation: false,
      blockingFindingIds: [],
      downgradedFollowUpIds: [],
      dropped: [],
      inconclusiveIds: [],
      reason: "Verdict run_id or nonce does not match dispatch.",
    };
  }
  if (verdict.head_sha !== input.lockedQuad.head_sha) {
    return {
      ok: false,
      code: "HEAD_SHA_MISMATCH",
      effectiveDecision: null,
      canIssueAttestation: false,
      blockingFindingIds: [],
      downgradedFollowUpIds: [],
      dropped: [],
      inconclusiveIds: [],
      reason: "Verdict head_sha does not match locked worktree quad.",
    };
  }

  if (verdict.decision === "WAIVE_AND_MERGE") {
    const openP0 = verdict.findings.some(
      (f) => f.severity === "P0" && f.resolved !== true,
    );
    const hasHighRiskFlag =
      (verdict.risk_flags?.length ?? 0) > 0 ||
      verdict.findings.some(
        (f) => f.resolved !== true && (f.risk_flags?.length ?? 0) > 0,
      );
    const followUpCount = verdict.follow_ups?.length ?? 0;

    if (openP0 || hasHighRiskFlag || followUpCount > input.maxWaiveFollowUps) {
      return {
        ok: true,
        code: "WAIVE_ESCALATED_TO_HUMAN",
        effectiveDecision: "ESCALATE_HUMAN",
        canIssueAttestation: false,
        blockingFindingIds: verdict.findings
          .filter((f) => f.severity === "P0" && f.resolved !== true)
          .map((f) => f.id),
        downgradedFollowUpIds: [],
        dropped: [],
        inconclusiveIds: [],
        reason: openP0
          ? "Unresolved P0 finding escalates WAIVE_AND_MERGE to ESCALATE_HUMAN."
          : hasHighRiskFlag
            ? "High risk flag escalates WAIVE_AND_MERGE to ESCALATE_HUMAN."
            : `follow_ups count (${followUpCount}) exceeds limit (${input.maxWaiveFollowUps}).`,
      };
    }

    return {
      ok: true,
      code: "SETTLED_WAIVE_AND_MERGE",
      effectiveDecision: "WAIVE_AND_MERGE",
      canIssueAttestation: true,
      blockingFindingIds: [],
      downgradedFollowUpIds: [],
      dropped: [],
      inconclusiveIds: [],
      reason: "WAIVE_AND_MERGE passed safety invariants.",
    };
  }

  if (verdict.decision === "DECIDE") {
    if (!verdict.option_id || !verdict.rollback_plan?.trim()) {
      return {
        ok: false,
        code: "DECIDE_INCOMPLETE",
        effectiveDecision: null,
        canIssueAttestation: false,
        blockingFindingIds: [],
        downgradedFollowUpIds: [],
        dropped: [],
        inconclusiveIds: [],
        reason: "DECIDE verdict requires non-empty option_id and rollback_plan.",
      };
    }
    return {
      ok: true,
      code: "SETTLED_DECIDE",
      effectiveDecision: "DECIDE",
      canIssueAttestation: false,
      blockingFindingIds: [],
      downgradedFollowUpIds: [],
      dropped: [],
      inconclusiveIds: [],
      reason: "Decision settled.",
    };
  }

  if (verdict.decision === "APPROVED") {
    const waivedPriorSet = new Set(input.waivedFindingIds ?? []);
    const unaddressedPrior = (verdict.prior_finding_statuses ?? [])
      .filter((s) => s.status === "NOT_ADDRESSED" && !waivedPriorSet.has(s.id))
      .map((s) => s.id);
    const openBlocking = verdict.findings.filter(
      (f) => (f.severity === "P0" || f.severity === "P1") && f.resolved !== true,
    );
    if (openBlocking.length > 0 || unaddressedPrior.length > 0) {
      return {
        ok: false,
        code: "APPROVED_WITH_OPEN_BLOCKERS",
        effectiveDecision: null,
        canIssueAttestation: false,
        blockingFindingIds: [...new Set([...openBlocking.map((f) => f.id), ...unaddressedPrior])],
        downgradedFollowUpIds: [],
        dropped: [],
        inconclusiveIds: [],
        reason:
          unaddressedPrior.length > 0
            ? `APPROVED verdict contains unaddressed prior blocking finding(s): ${unaddressedPrior.join(", ")}.`
            : "APPROVED verdict cannot contain unresolved P0/P1 findings.",
      };
    }
    const facts = verdict.safety_facts ?? [];
    if (facts.length === 0) {
      return {
        ok: false,
        code: "MISSING_SAFETY_FACTS",
        effectiveDecision: null,
        canIssueAttestation: false,
        blockingFindingIds: [],
        downgradedFollowUpIds: [],
        dropped: [],
        inconclusiveIds: [],
        reason: "APPROVED verdict requires at least 1 safety_facts entry.",
      };
    }
    const maxProofLevel = Math.max(...facts.map((f) => f.proof_level));
    if (maxProofLevel < input.minSafetyProofLevel) {
      return {
        ok: false,
        code: "INSUFFICIENT_SAFETY_PROOF_LEVEL",
        effectiveDecision: null,
        canIssueAttestation: false,
        blockingFindingIds: [],
        downgradedFollowUpIds: [],
        dropped: [],
        inconclusiveIds: [],
        reason: `Highest safety_facts proof_level (${maxProofLevel}) < required (${input.minSafetyProofLevel}).`,
      };
    }
    const unresolvedInconclusivePrior = [
      ...new Set((input.inconclusivePriorReproIds ?? []).filter((id) => !waivedPriorSet.has(id))),
    ];
    if (unresolvedInconclusivePrior.length > 0) {
      return {
        ok: true,
        code: "PRIOR_REPRO_INCONCLUSIVE_ESCALATED",
        effectiveDecision: "ESCALATE_HUMAN",
        canIssueAttestation: false,
        blockingFindingIds: [],
        downgradedFollowUpIds: [],
        dropped: [],
        inconclusiveIds: unresolvedInconclusivePrior,
        reason: `${unresolvedInconclusivePrior.length} prior blocking repro(s) could not be verified on head (${unresolvedInconclusivePrior.join(", ")}); escalated to a human.`,
      };
    }
    return {
      ok: true,
      code: "SETTLED_APPROVED",
      effectiveDecision: "APPROVED",
      canIssueAttestation: true,
      blockingFindingIds: [],
      downgradedFollowUpIds: [],
      dropped: [],
      inconclusiveIds: [],
      reason: "Verdict settled as APPROVED.",
    };
  }

  if (verdict.decision === "REJECTED") {
    const blockingFindingIds: string[] = [];
    const downgradedFollowUpIds: string[] = [];
    const dropped: DroppedFinding[] = [];
    const inconclusiveIds: string[] = [];

    for (const f of verdict.findings) {
      if (f.resolved === true || f.severity === "P2") {
        continue;
      }

      if (f.proof_type === "file_line_trace" && !f.repro) {
        if (!f.trace || f.trace.length === 0) {
          inconclusiveIds.push(f.id);
          continue;
        }
        // Only P0 findings with high risk_flags can hard-block on static trace alone; P1 static traces without repro downgrade to follow-ups (INV-15).
        if (f.severity === "P0" && (f.risk_flags?.length ?? 0) > 0) {
          blockingFindingIds.push(f.id);
        } else {
          downgradedFollowUpIds.push(f.id);
        }
        continue;
      }

      if (!f.repro) {
        inconclusiveIds.push(f.id);
        continue;
      }
      const check = input.empiricalChecks.get(f.id);
      if (!check) {
        inconclusiveIds.push(f.id);
        continue;
      }
      if (
        check.headRun1 === "error_or_timeout" ||
        check.headRun2 === "error_or_timeout" ||
        check.baseRun === "error_or_timeout"
      ) {
        inconclusiveIds.push(f.id);
        continue;
      }
      if (check.headRun1 !== check.headRun2) {
        inconclusiveIds.push(f.id);
        continue;
      }
      if (check.headRun1 === "not_reproduced") {
        dropped.push({ findingId: f.id, reason: "not reproduced on head" });
        continue;
      }
      if (check.baseRun === "not_reproduced" || check.diffAddsCallToFaultyCode) {
        blockingFindingIds.push(f.id);
      } else {
        downgradedFollowUpIds.push(f.id);
      }
    }

    // Reconcile delta/convergence prior_finding_statuses against kernel-verified prior repro results.
    const waivedPriorSet = new Set(input.waivedFindingIds ?? []);
    const verifiedPriorReproSet = new Set(input.verifiedPriorReproIds ?? []);
    const inconclusivePriorReproSet = new Set(input.inconclusivePriorReproIds ?? []);
    const droppedIdSet = new Set(dropped.map((d) => d.findingId));
    const removeFromDowngraded = (id: string) => {
      let idx = downgradedFollowUpIds.indexOf(id);
      while (idx !== -1) {
        downgradedFollowUpIds.splice(idx, 1);
        idx = downgradedFollowUpIds.indexOf(id);
      }
    };

    for (const priorStatus of verdict.prior_finding_statuses ?? []) {
      if (priorStatus.status !== "NOT_ADDRESSED" || waivedPriorSet.has(priorStatus.id)) {
        continue;
      }
      if (blockingFindingIds.includes(priorStatus.id)) {
        continue;
      }
      if (verifiedPriorReproSet.has(priorStatus.id)) {
        // Kernel already verified the original repro passes cleanly on head; require a new verified blocker to re-block.
        if (!droppedIdSet.has(priorStatus.id) && !downgradedFollowUpIds.includes(priorStatus.id)) {
          downgradedFollowUpIds.push(priorStatus.id);
        }
        continue;
      }
      if (inconclusivePriorReproSet.has(priorStatus.id)) {
        removeFromDowngraded(priorStatus.id);
        if (!inconclusiveIds.includes(priorStatus.id)) {
          inconclusiveIds.push(priorStatus.id);
        }
        continue;
      }
      removeFromDowngraded(priorStatus.id);
      if (!inconclusiveIds.includes(priorStatus.id)) {
        blockingFindingIds.push(priorStatus.id);
      }
    }

    // Any non-waived inconclusive prior repro must escalate rather than silently clearing into APPROVED.
    for (const id of inconclusivePriorReproSet) {
      if (waivedPriorSet.has(id) || blockingFindingIds.includes(id)) continue;
      removeFromDowngraded(id);
      if (!inconclusiveIds.includes(id)) {
        inconclusiveIds.push(id);
      }
    }

    if (inconclusiveIds.length > 0) {
      return {
        ok: true,
        code: "REJECTED_INCONCLUSIVE_ESCALATED",
        effectiveDecision: "ESCALATE_HUMAN",
        canIssueAttestation: false,
        blockingFindingIds,
        downgradedFollowUpIds,
        dropped,
        inconclusiveIds,
        reason: `${inconclusiveIds.length} P0/P1 finding(s) could not be verified (timeout, env error, or missing evidence); escalated to a human.`,
      };
    }

    if (blockingFindingIds.length === 0) {
      return {
        ok: true,
        code: "REJECTED_RECLASSIFIED_APPROVED",
        effectiveDecision: "APPROVED",
        canIssueAttestation: true,
        blockingFindingIds: [],
        downgradedFollowUpIds,
        dropped,
        inconclusiveIds,
        reason: "No blocking findings remained after empirical verification; reclassified as APPROVED.",
      };
    }

    return {
      ok: true,
      code: "SETTLED_REJECTED",
      effectiveDecision: "REJECTED",
      canIssueAttestation: false,
      blockingFindingIds,
      downgradedFollowUpIds,
      dropped,
      inconclusiveIds,
      reason: `${blockingFindingIds.length} verified blocking finding(s) remain.`,
    };
  }

  return {
    ok: true,
    code: `SETTLED_${verdict.decision}`,
    effectiveDecision: verdict.decision,
    canIssueAttestation: false,
    blockingFindingIds: [],
    downgradedFollowUpIds: [],
    dropped: [],
    inconclusiveIds: [],
    reason: `Verdict settled as ${verdict.decision}.`,
  };
}
