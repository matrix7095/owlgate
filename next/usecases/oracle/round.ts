import { randomUUID } from "node:crypto";
import type { OracleConclusion } from "../../contracts/index.js";
import type { SqliteV1Store } from "../../adapters/sqlite/store.js";
import { encodeRoundResult } from "../../kernel/round-outcome.js";
import { formatWorkerTerminalTitle } from "../../kernel/worktree-badge.js";
import type { CaseRecord, DelegationDecisionRecord, FindingRecord, RoundRecord, RoundTrigger } from "../../ports/store.js";
import { acquireWorktreeBadge, settleWorktreeBadge } from "../badge.js";
import { refuse, trackingLine, type Desk, type Refusal } from "../desk.js";
import { caseRoundDir } from "../evidence/case-files.js";
import type { ReviewRecovery } from "../worker/recovery.js";
import { teardownAndDrainWorker, teardownWorker } from "../worker/release.js";
import { PAUSED, runWorker, type Answered, type Checked, type Stopped, type Unstarted, type WorkerPick } from "../worker/run.js";

/** One round of Oracle: claim the case, run the worker, record a failure. The caller decides what a valid conclusion counts for, and settles it. */
export const CASE_CHANGED = "This case was replaced while Oracle was running. Its result was not recorded.";

export interface OracleRoundRequest {
  readonly record: CaseRecord; readonly trigger?: RoundTrigger; readonly reason: string;
  /** The case as it was when this round was prepared. A failed round gives it back. */
  readonly observed?: CaseRecord | null;
  readonly pick: WorkerPick; readonly headSha: string | null; readonly promptHash: string; readonly timeoutMinutes: number;
  readonly recovery?: ReviewRecovery;
  /** Stored with a round that ends with a question or an invalid answer. */
  readonly failureNotes?: { readonly linked_stops?: readonly string[] };
  /** Runs once this process owns the round, before a worker starts. */
  readonly onOwned?: () => void;
  readonly render: (conclusionPath: string, retryErrors?: readonly string[]) => string;
  readonly check: (parsed: unknown) => Checked<OracleConclusion>;
}

type Outcome = "clear" | "human";
interface Claim { readonly store: SqliteV1Store; readonly running: CaseRecord; readonly badge: (outcome: Outcome, about?: CaseRecord) => Promise<void> }

/** An answered round that this process still owns. Its worker is gone, and its icon stays until `badge` is called. How it may end depends on the subclass. */
abstract class Held {
  readonly kind = "held";
  protected expected: CaseRecord;
  constructor(protected readonly claim: Claim, protected readonly record: CaseRecord, readonly round: RoundRecord, readonly conclusion: OracleConclusion, readonly recoveredFrom: string | undefined) {
    this.expected = claim.running;
  }
  /** `about` names another case that the icon is about from now on. */
  badge(outcome: Outcome, about?: CaseRecord): Promise<void> { return this.claim.badge(outcome, about); }

  /** Writes the end of the case, unless another process owns the case by now. Without a `result` the round keeps the conclusion as Oracle gave it. */
  protected commit(next: Partial<CaseRecord>, result?: string, findings?: readonly FindingRecord[]): boolean {
    const at = new Date().toISOString();
    return this.claim.store.commitCase({
      expected: this.expected, next: { ...this.record, ...next, updatedAt: at },
      ...(result === undefined ? {} : { round: { ...this.round, endedAt: at, result } }), ...(findings ? { findings } : {}),
    });
  }
}

/** A plan or an arbitration. */
export class HeldRound extends Held {
  settle(next: Partial<CaseRecord>, result?: string, findings?: readonly FindingRecord[]): boolean { return this.commit(next, result, findings); }
}

/** A choice made for the owner. It counts only through `decide`, so nothing else can mark the case as decided. */
export class HeldDecision extends Held {
  /** Leaves the choice to the owner. */
  escalate(result?: string): boolean { return this.commit({ status: "human" }, result); }
  /** Lets Oracle's choice stand for the owner's, in one transaction with the check that Oracle still may decide (ADR-0022). Returns why it may not. The case then waits for the owner. */
  decide(decision: Omit<DelegationDecisionRecord, "caseId" | "reviewStatus" | "reviewedAt" | "createdAt">): string | null {
    const nowIso = new Date().toISOString(), { record } = this;
    const settled = this.claim.store.settleDelegatedDecisionAtomically({
      leaseId: decision.leaseId, nowIso, caseRecord: record, decisionRecord: { ...decision, caseId: record.caseId, reviewStatus: "pending", reviewedAt: null, createdAt: nowIso },
    });
    if (settled.settled) return null;
    this.expected = { ...record, status: "human", updatedAt: nowIso };
    return settled.reason;
  }
}
type Settlement<H extends Held> = new (...args: ConstructorParameters<typeof HeldRound>) => H;

/** `settlement` says how the answered round may end. */
export async function runOracleRound<H extends Held>(desk: Desk, request: OracleRoundRequest, settlement: Settlement<H>): Promise<H | Refusal> {
  const { record, pick } = request, { caseId, round } = record, stage = record.kind === "review" ? "plan" : record.kind;
  desk.progress(`Oracle ${stage} round ${round} · ${pick.agent}/${pick.model}`);
  desk.progress(trackingLine(caseId));
  const claim = claimRound(desk, request);
  if ("kind" in claim) return claim;
  await acquireWorktreeBadge(claim.store, desk.orca, { repoRoot: desk.repoRoot, worktreePath: record.worktreePath, caseId, round, stage, timeoutMinutes: request.timeoutMinutes }).catch(() => {});
  let isBadgeOpen = true;
  const owned: Claim = { ...claim, badge: (outcome, about) => { isBadgeOpen = false; return claim.badge(outcome, about); } };
  try {
    request.onOwned?.();
    const session = await askOracle(desk, request, claim.running, formatWorkerTerminalTitle(stage, round));
    if (!session.ok) return await recordFailure(desk, request, owned, session);
    const held = await recordAnswer(desk, request, owned, session, settlement);
    if (held.kind === "held") isBadgeOpen = false;
    return held;
  } finally {
    if (isBadgeOpen) await claim.badge("clear");
  }
}

function claimRound(desk: Desk, { record, observed = null, pick }: OracleRoundRequest): Claim | Refusal {
  const store = desk.ledger.openForWork(), running: CaseRecord = { ...record, status: "running", updatedAt: new Date().toISOString() };
  const other = store.beginRunningCase(running, { agent: pick.agent, observed }), { worktreePath } = record;
  if (other && store.getCase(other)?.status !== "running") return refuse("CASE_CHANGED", "Another run changed this case meanwhile. Oracle was not started. Run the same command again.", 2, other);
  if (other) return refuse("PLAN_IN_PROGRESS", `This plan is already running. Inspect owlgate why ${other} before retrying.`, 2, other);
  const badge = async (outcome: Outcome, about = record) => { await settleWorktreeBadge(store, desk.orca, { repoRoot: desk.repoRoot, worktreePath, caseId: about.caseId, outcome, round: about.round }).catch(() => {}); };
  return { store, running, badge };
}

function askOracle(desk: Desk, request: OracleRoundRequest, { caseId, round, updatedAt: startedAt }: CaseRecord, title: string) {
  const { timeoutMinutes, recovery, headSha, promptHash, reason, pick } = request;
  return runWorker<OracleConclusion>({
    orca: desk.orca, store: desk.ledger.open(), repoRoot: desk.repoRoot, roundDir: caseRoundDir(desk.stateDir, caseId, round), retrySeed: `${caseId}:${round}:${randomUUID().slice(0, 8)}`,
    identity: { caseId, round, pick, headSha, promptHash, reason, startedAt, trigger: request.trigger ?? "manual", cliVersion: desk.ctx.cliVersion ?? null },
    from: desk.from, checkTamper: false, timeoutMinutes, deadlineMs: Date.now() + Math.round(timeoutMinutes * 60_000), pollIntervalMs: desk.pollIntervalMs,
    label: "Oracle", title, keepOpen: true, progress: desk.progress, ...(recovery ? { recovery } : {}),
    missing: (path) => `Oracle conclusion file missing at ${path}`, malformed: (error) => `Invalid JSON in Oracle conclusion: ${error}`,
    render: request.render, check: request.check, mayRetry: (retries) => retries < 1,
  });
}

/** Stores the conclusion before anything else is checked, so that a crash from here on loses nothing. */
async function recordAnswer<H extends Held>(desk: Desk, { record }: OracleRoundRequest, claim: Claim, session: Answered<OracleConclusion>, settlement: Settlement<H>): Promise<H | Refusal> {
  const { store, running } = claim, { conclusion, recoveredFrom } = session;
  const round = { ...session.roundRecord, result: encodeRoundResult(conclusion), endedAt: new Date().toISOString() };
  const isOwned = store.commitCase({ expected: running, next: running, round });
  if (!recoveredFrom) await teardownWorker(desk.orca, { dispatchIds: session.ownedDispatchIds, terminalHandle: session.terminalHandle, settled: true });
  if (isOwned) return new settlement(claim, record, round, conclusion, recoveredFrom);
  store.closeRound(round, " [superseded]");
  return refuse("CASE_CHANGED", CASE_CHANGED, 2, record.caseId);
}

/** A question or an invalid answer waits for the owner. After any other failure the case is what it was before. */
async function recordFailure(desk: Desk, request: OracleRoundRequest, { store, running, badge }: Claim, session: Unstarted | Stopped): Promise<Refusal> {
  const { record, observed } = request, { status, attention, code, message, exitCode } = describeFailure(session, request.timeoutMinutes), at = new Date().toISOString();
  const back = observed && !attention ? { status: observed.status, round: observed.round } : { status }, stopped = "roundRecord" in session ? session : null;
  const round = stopped && { ...stopped.roundRecord, endedAt: at, ...(attention
    ? { result: encodeRoundResult({ attention, summary: message, ...request.failureNotes }) } : { reason: `${stopped.roundRecord.reason} [${message}]` }) };
  const isOwned = store.commitCase({ expected: running, next: { ...record, ...back, updatedAt: at }, ...(round ? { round } : {}) });
  if (stopped && !isOwned) store.closeRound(stopped.roundRecord, " [superseded]");
  await badge(attention ? "human" : "clear");
  if (stopped) {
    await teardownAndDrainWorker(desk.orca, {
      dispatchIds: stopped.ownedDispatchIds, activeDispatchId: stopped.dispatchId, terminalHandle: stopped.terminalHandle, settled: stopped.kind === "invalid" || stopped.kind === "worker_failed",
      runId: stopped.runId, fromTerminal: desk.from, ownedDispatchIds: stopped.ownedDispatchIds, pollIntervalMs: desk.pollIntervalMs,
    });
  }
  return refuse(code, message, exitCode, record.caseId);
}

interface Failure { readonly status: "error" | "tampered" | "human"; readonly exitCode: number; readonly code: string; readonly message: string; readonly attention?: "reviewer_question" | "invalid_conclusion" }

function describeFailure(s: Unstarted | Stopped, timeoutMinutes: number): Failure {
  switch (s.kind) {
    case "paused": return { status: "error", exitCode: 2, code: "PAUSED", message: PAUSED };
    case "dispatch_failed": return { status: "error", exitCode: 10, code: "ORCA_DISPATCH_FAILED", message: s.errorMessage ?? `Failed to start Oracle worker (${s.notes.join("; ")})` };
    case "budget_exhausted": case "timeout": return { status: "error", exitCode: 10, code: "ORACLE_TIMEOUT", message: `Oracle timed out after ${timeoutMinutes}m.` };
    case "worker_failed": return { status: "error", exitCode: 10, code: "ORCA_WORKER_FAILED", message: `Oracle ${s.failure} in Orca.` };
    case "tampered": return { status: "tampered", exitCode: 5, code: "WORKTREE_TAMPERED", message: "Worktree changed during Oracle run." };
    case "question": return { status: "human", exitCode: 3, code: "ORACLE_QUESTION", message: `Oracle asked a question requiring human input: ${s.questionBody}`, attention: "reviewer_question" };
    case "invalid": return { status: "human", exitCode: 3, code: "INVALID_ORACLE_CONCLUSION", message: `Oracle conclusion invalid after retry: ${s.errors.join("; ")}`, attention: "invalid_conclusion" };
  }
}
