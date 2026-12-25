import { formatReviewStatusDescription } from "../../adapters/forge/status-port.js";
import type { SqliteV1Store } from "../../adapters/sqlite/store.js";
import type { CommitStatusState, ForgePort } from "../../ports/forge.js";
import type { CaseRecord, FindingRecord, RoundRecord } from "../../ports/store.js";
import { settleWorktreeBadge } from "../badge.js";
import { writeCommitStatusSafe, type ForgeStatusWriteSummary } from "../publish.js";
import type { ReviewBasis, ReviewDesk } from "./basis.js";
import type { ReviewClaim } from "./queue.js";
import { reviewChanged, type ReviewRefusal } from "./refusal.js";

const REPLACED = "This review was replaced while the reviewer was running. Its result was not recorded or published.";
const PAUSED_PUBLISH = "OwlGate is paused. Run owlgate resume, then owlgate review --sync-only.";
interface RoundEnd { readonly round?: RoundRecord; readonly findings?: readonly FindingRecord[] }

/**
 * A review round that this process owns: its case, its icon and its commit status. A skip or another command can settle the case while the
 * reviewer runs. That result stands then, and ours is dropped. `close` ends whatever the review left open, also after an exception.
 */
export class OwnedReview {
  #isSettled = false;
  #isBadgeOpen = true;
  #isStatusFinal = false;
  readonly store: SqliteV1Store;
  constructor(readonly desk: ReviewDesk, readonly basis: ReviewBasis, readonly claim: ReviewClaim, readonly forge: ForgePort) { this.store = desk.ledger.openForWork(); }
  get caseId(): string { return this.claim.record.caseId; }
  get round(): number { return this.claim.record.round; }

  /** False when the case is no longer ours. Then nothing was written. */
  settle(next: Partial<CaseRecord>, end: RoundEnd = {}): boolean { return this.#commit({ ...this.claim.record, ...next }, end); }
  /** Gives the case back as it was before this round. */
  giveBack(end: RoundEnd = {}): boolean { return this.#commit(this.basis.rework ?? { ...this.claim.record, status: "error" }, end); }
  /** Stores the round and leaves the case running. */
  saveRound(end: RoundEnd): boolean { return this.store.commitCase({ expected: this.claim.record, next: this.claim.record, ...end }); }
  #commit(next: CaseRecord, end: RoundEnd): boolean {
    this.#isSettled = true;
    return this.store.commitCase({ expected: this.claim.record, next: { ...next, updatedAt: new Date().toISOString() }, ...end });
  }

  /** Somebody else settled the case. */
  async drop(round?: RoundRecord): Promise<ReviewRefusal> {
    this.#isSettled = this.#isStatusFinal = true;
    if (round) this.store.closeRound(round, " [superseded]");
    if (this.store.getCase(this.caseId)?.status === "running") this.leaveBadge(); else await this.badge("clear");
    return reviewChanged(this.caseId, REPLACED, { round: this.round, headSha: this.basis.headSha });
  }
  async badge(outcome: "clear" | "human"): Promise<void> {
    this.leaveBadge();
    const { repoRoot, worktreePath, orca } = this.desk;
    await settleWorktreeBadge(this.store, orca, { repoRoot, worktreePath, caseId: this.caseId, outcome, round: this.round }).catch(() => {});
  }
  /** The icon now belongs to another round. */
  leaveBadge(): void { this.#isBadgeOpen = false; }
  leaveStatus(): void { this.#isStatusFinal = true; }

  announce(state: CommitStatusState, text: string, crossFamily?: boolean | null): Promise<ForgeStatusWriteSummary> {
    return writeCommitStatusSafe(this.forge, this.basis.headSha, state, formatReviewStatusDescription(text, this.caseId, crossFamily));
  }
  /** The final commit status. While OwlGate is paused, no PASS goes out. */
  async publish(state: CommitStatusState, text: string, crossFamily?: boolean | null): Promise<ForgeStatusWriteSummary> {
    const { timing } = this.claim;
    timing.enter("publish");
    const status = state === "success" && this.desk.ledger.isPaused() ? { written: false, kind: this.forge.kind, state, message: PAUSED_PUBLISH } : await this.announce(state, text, crossFamily);
    timing.enter();
    this.leaveStatus();
    try { this.store.recordPublishTime(this.caseId, this.round, timing.ms.publish!); } catch {}
    return status;
  }
  async close(): Promise<void> {
    if (!this.#isSettled) { try { if (!this.giveBack()) this.leaveStatus(); } catch {} }
    if (this.#isBadgeOpen) await this.badge("clear");
    if (!this.#isStatusFinal) await this.announce("error", "Review interrupted unexpectedly");
  }
}
