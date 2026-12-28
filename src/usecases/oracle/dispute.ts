import { loadPolicy } from "../../adapters/fs/policy.js";
import { DEFAULT_REVIEW_CONFIG, resolveReviewConfig } from "../../kernel/policy.js";
import { shouldAutoArbitrateRound } from "../../kernel/review-loop.js";
import { resolveAuthor } from "../author.js";
import { envOption, refuse, type Desk, type Refusal } from "../desk.js";
import { resolveForgeSafe } from "../publish.js";
import { countDecidedArbitrations, earlierBlocks } from "../records.js";
import { isWorkerHandleAlive } from "../worker/terminal.js";
import { arbitrate, type ArbitrationResult } from "./arbitrate.js";

/** The author objects to a finding. The reviewer hears of it, and Oracle rules when the author asks for that or the rounds are used up. */
export interface Dispute { readonly caseId: string; readonly findingId: string; readonly reason: string; readonly arbitrate: boolean }

export async function disputeFinding(desk: Desk, { caseId, findingId, reason, arbitrate: isAsked }: Dispute): Promise<Refusal | { readonly kind: "disputed"; readonly isForwarded: boolean; readonly arbitration: ArbitrationResult | null }> {
  const unknown = refuse("FINDING_NOT_FOUND", `Finding ${findingId} not found on case ${caseId}.`), { ledger, orca, repoRoot, from } = desk;
  if (!ledger.exists()) return unknown;
  const store = ledger.openForWork();
  await ledger.stopOrphans();
  const review = store.getCase(caseId);
  if (!review || !store.getFinding(caseId, findingId)) return unknown;
  store.recordDispute(caseId, findingId, reason);
  const reviewer = store.listRounds(caseId).at(-1)?.terminalHandle;
  const isForwarded = Boolean(reviewer && await isWorkerHandleAlive(orca, reviewer)
    && (await orca.sendMessage({ to: reviewer, type: "handoff", subject: `Author dispute on ${findingId}`, body: `Case ${caseId}, finding ${findingId}: ${reason}`, ...(from ? { fromTerminal: from } : {}) })).ok);
  const loaded = loadPolicy(repoRoot, envOption(desk)), { arbitrate_after: arbitrateAfter, max_rounds: maxRounds } = loaded.ok ? resolveReviewConfig(loaded.policy) : DEFAULT_REVIEW_CONFIG;
  const isDue = isAsked || shouldAutoArbitrateRound(review.round + earlierBlocks(store, caseId), countDecidedArbitrations(store, review.repo, caseId), { arbitrateAfter, maxRounds });
  return { kind: "disputed", isForwarded, arbitration: isDue ? await arbitrateByHand(desk, caseId) : null };
}

/** Arbitration that a person or an agent asked for, instead of the review loop. */
export async function arbitrateByHand(desk: Desk, reviewCaseId: string, timeoutMinutes?: number): Promise<ArbitrationResult> {
  const { ctx, orca, repoRoot } = desk, [forge, { authorFamily }] = await Promise.all([resolveForgeSafe(ctx, repoRoot), resolveAuthor({ ...ctx, orca }, desk.namedAuthor)]);
  return arbitrate(desk, { reviewCaseId, trigger: "manual", forge, authorFamily: authorFamily ?? null, timeoutMinutes });
}
