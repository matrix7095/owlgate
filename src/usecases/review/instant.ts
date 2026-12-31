import { randomUUID } from "node:crypto";
import { formatReviewStatusDescription } from "../../adapters/forge/status-port.js";
import { formatRiskMatchesInline, type RiskRuleMatch } from "../../kernel/risk.js";
import { encodeRoundResult } from "../../kernel/round-outcome.js";
import type { CaseRecord } from "../../ports/store.js";
import { settleWorktreeBadge } from "../badge.js";
import type { Desk } from "../desk.js";
import { PLAN_RECOVERY } from "../evidence/plan-gate.js";
import { writeCommitStatusSafe, type ForgeStatusWriteSummary } from "../publish.js";
import { makeCaseRecord, makeRoundRecord } from "../records.js";
import { closeCaseTerminals } from "../worker/release.js";
import { readGate, type ReviewBasis, type ReviewDesk, type ReviewRequest } from "./basis.js";
import { refuseReview, reviewChanged, syncMiss, type ReviewRefusal } from "./refusal.js";
import { storedRisk, summarizeMatches } from "./risk.js";

/** Rounds that end at once, without a reviewer: the owner's skip, a skip by policy and a change that only the owner may pass. */
export interface Skipped { readonly kind: "skipped"; readonly by: "owner" | "policy"; readonly caseId: string; readonly headSha: string; readonly reason: string; readonly description: string; readonly forgeStatus: ForgeStatusWriteSummary }
export interface OwnerRequired {
  readonly kind: "owner_required"; readonly caseId: string; readonly ruleIndex: number; readonly reason: string; readonly tier: string;
  readonly matches: readonly RiskRuleMatch[]; readonly riskReasons: readonly string[]; readonly forgeStatus: ForgeStatusWriteSummary;
}

export interface InstantRound {
  /** The case that gets another round, or null for a new case. */
  readonly from: CaseRecord | null; readonly status: CaseRecord["status"]; readonly headSha: string; readonly reason: string; readonly result: string;
  readonly baseSha?: string | null; readonly lastReviewedSha?: string | null; readonly at?: string; readonly ruleIndex?: number | null;
}
/** Null when another process changed the case meanwhile. Then nothing was recorded. */
export function recordInstantRound(desk: Desk, r: InstantRound, caseId = r.from?.caseId ?? newReviewId()): CaseRecord | null {
  const { repo, branch, worktreePath } = desk, { from, status, headSha, reason, result } = r, at = r.at ?? new Date().toISOString(), round = (from?.round ?? 0) + 1;
  const next = makeCaseRecord({
    caseId, role: "reviewer", kind: "review", repo, branch, worktreePath, status, round, baseSha: r.baseSha === undefined ? from?.baseSha ?? null : r.baseSha,
    lastReviewedSha: r.lastReviewedSha === undefined ? headSha : r.lastReviewedSha, planPath: from?.planPath ?? null, planHash: from?.planHash ?? null, createdAt: from?.createdAt ?? at, updatedAt: at,
  });
  const record = makeRoundRecord({ caseId, round, headSha, trigger: "manual", ruleIndex: r.ruleIndex ?? null, reason, cliVersion: desk.ctx.cliVersion ?? null, result, startedAt: at, endedAt: at });
  return desk.ledger.openForWork().commitCase({ expected: from, next, round: record }) ? next : null;
}
export const newReviewId = (): string => `rev-${randomUUID().slice(0, 8)}`;

/** The owner's skip wins even if the case in this checkout moved on in between. */
export async function skipReview(desk: ReviewDesk, reason: string): Promise<Skipped | ReviewRefusal> {
  const start = readGate(desk);
  if (start.kind === "refused") return start;
  if (start.gate.kind === "required") return refuseReview("PLAN_REVIEW_REQUIRED", PLAN_RECOVERY);
  const { headSha } = start, { repo, branch, worktreePath, orca } = desk, store = desk.ledger.openForWork(), description = `User skipped: ${reason}`, result = encodeRoundResult({ skipped: true, reason });
  let from: CaseRecord | null, skipped: CaseRecord | null;
  do {
    from = store.findLatestCase({ role: "reviewer", kind: "review", repo, branch, worktreePath });
    skipped = recordInstantRound(desk, { from, status: "skipped", headSha, reason: description, result });
  } while (!skipped);
  if (from) await closeCaseTerminals(store, orca, from.caseId);
  return { kind: "skipped", by: "owner", caseId: skipped.caseId, headSha, reason, description, forgeStatus: await writeCommitStatusSafe(await desk.forge(), headSha, "success", description) };
}

/** Ends the review here if the policy asks for no reviewer. Null when it asks for one. */
export async function settleByPolicy(desk: ReviewDesk, { isSyncOnly }: ReviewRequest, basis: ReviewBasis): Promise<Skipped | OwnerRequired | ReviewRefusal | null> {
  const { decision, latest } = basis;
  if (decision.action !== "skip" && decision.action !== "human") return null;
  if (isSyncOnly) return decision.action === "skip" ? syncMiss("policy_skip") : refuseReview("SYNC_OWNER_REQUIRED", "The current policy requires human review.", 3);
  const store = desk.ledger.openForWork();
  if (latest?.status === "block") await closeCaseTerminals(store, desk.orca, latest.caseId);
  return decision.action === "skip" ? skipByPolicy(desk, basis, decision) : askOwner(desk, basis, decision);
}
type Decision<A extends string> = Extract<ReviewBasis["decision"], { action: A }>;

async function skipByPolicy(desk: ReviewDesk, basis: ReviewBasis, { reason, ruleIndex }: Decision<"skip">): Promise<Skipped | ReviewRefusal> {
  const { rework: from, headSha, baseSha, startedAt: at } = basis, description = `Policy skip: ${reason}`, caseId = from?.caseId ?? newReviewId();
  if (!recordInstantRound(desk, { from, status: "skipped", headSha, reason: description, baseSha, at, ruleIndex, result: encodeRoundResult({ skipped: true, policySkip: true }) }, caseId)) return reviewChanged(caseId);
  return { kind: "skipped", by: "policy", caseId, headSha, reason, description, forgeStatus: await writeCommitStatusSafe(await desk.forge(), headSha, "success", description) };
}

async function askOwner(desk: ReviewDesk, basis: ReviewBasis, { reason, ruleIndex, riskMatches }: Decision<"human">): Promise<OwnerRequired | ReviewRefusal> {
  const { rework: from, headSha, baseSha, risk, startedAt: at } = basis, { repoRoot, worktreePath } = desk, caseId = from?.caseId ?? newReviewId();
  const matches = [riskMatches ?? [], risk.blockingMatches, risk.matches].find((m) => m.length > 0) ?? [], { ids, files, reasons } = summarizeMatches(matches);
  const riskReasons = matches.length > 0 ? reasons : risk.reasons, summary = matches.length > 0 ? formatRiskMatchesInline(matches) : reason;
  const waiting = recordInstantRound(desk, {
    from, status: "human", headSha, reason, baseSha, lastReviewedSha: from?.lastReviewedSha ?? null, at, ruleIndex, result: encodeRoundResult({ result: "ESCALATE_HUMAN", summary, ...storedRisk(risk, matches, true, riskReasons) }),
  }, caseId);
  if (!waiting) return reviewChanged(caseId);
  await settleWorktreeBadge(desk.ledger.open(), desk.orca, { repoRoot, worktreePath, caseId, outcome: "human", round: waiting.round }).catch(() => {});
  const status = ids.length > 0 ? `Human review required (${ids.join(", ")}): ${files.length > 0 ? files.join(", ") : summary}` : `Human review required: ${reason}`;
  const forgeStatus = await writeCommitStatusSafe(await desk.forge(), headSha, "pending", formatReviewStatusDescription(status, caseId));
  return { kind: "owner_required", caseId, ruleIndex, reason, tier: risk.tier, matches, riskReasons, forgeStatus };
}
