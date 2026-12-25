import { basename } from "node:path";
import { computeRoundsDurationMs, type CaseTranscripts, type LocalTranscriptTokenResolver } from "../../adapters/fs/session-tokens.js";
import { extractOracleSummary, extractReviewerSummary } from "../../kernel/case-summary.js";
import { isOpen } from "../../kernel/pipeline/blockers.js";
import type { PipelineCaseInput } from "../../kernel/pipeline/types.js";
import { decodeRoundOutcome, isSameFamily, type StoredRiskDetails } from "../../kernel/round-outcome.js";
import type { CaseKind, CaseRecord, CaseStatus, FindingRecord, RoundRecord } from "../../ports/store.js";

/** The cases of the ledger as the lists that `owlgate status` shows. */
interface CaseRow {
  readonly unconfirmedSince?: string;
  readonly caseId: string; readonly repo: string; readonly branch: string | null; readonly worktreePath: string;
  readonly status: CaseStatus; readonly agent: string | null; readonly model: string | null; readonly sameFamily: boolean;
  readonly sessionId: string | null; readonly terminalHandle: string | null; readonly startedAt: string;
  readonly endedAt: string | null; readonly durationMs: number | null; readonly totalTokens: number | null; readonly updatedAt: string;
}
export interface StatusReviewerRow extends CaseRow {
  readonly round: number; readonly arbitrated: boolean; readonly lastReviewedSha: string | null; readonly userSkipped: boolean;
  readonly openFindings: number; readonly summary: string | null; readonly reason: string | null; readonly risk?: StoredRiskDetails;
}
export interface StatusOracleRow extends CaseRow {
  readonly kind: CaseKind; readonly title: string; readonly conclusion: string; readonly planPath: string | null;
  readonly round: number; readonly summary: string | null; readonly risk?: StoredRiskDetails;
}
export interface CaseEntry { readonly c: CaseRecord; readonly rounds: readonly RoundRecord[]; readonly findings: readonly FindingRecord[] }
/** Null leaves the tokens out, because reading the transcripts is the slow part. */
type Transcripts = LocalTranscriptTokenResolver | null;

const isSkippedReview = ({ role, status }: CaseRecord): boolean => role === "reviewer" && status === "skipped";

function readTranscripts({ c, rounds }: CaseEntry, transcripts: Transcripts): CaseTranscripts {
  const nothing = () => rounds.map(() => null);
  return isSkippedReview(c) || !transcripts ? { caseTokens: null, roundTokens: nothing(), roundSessionIds: nothing() } : transcripts.resolveCaseRoundTranscripts(c.worktreePath, rounds);
}

export function buildStatusRows(history: readonly CaseEntry[], transcripts: Transcripts, resolveLinkedPrimary: (worktreePath: string) => string | null) {
  const arbitrated = new Set(history.filter(({ c }) => c.role === "oracle" && c.kind === "arbitrate").map(({ c }) => c.planPath));
  const pipelineInputs: PipelineCaseInput[] = [], reviewers: StatusReviewerRow[] = [], oracles: StatusOracleRow[] = [];
  for (const entry of history) {
    const found = readTranscripts(entry, transcripts), row = describeCase(entry, found);
    pipelineInputs.push(pipelineInput(entry, found, resolveLinkedPrimary));
    if (entry.c.role === "reviewer") reviewers.push({ ...row, ...describeReview(entry, arbitrated.has(entry.c.caseId)) });
    else oracles.push({ ...row, ...describeOracle(entry) });
  }
  return { pipelineInputs, reviewers, oracles } as const;
}

const pipelineInput = ({ c, rounds, findings }: CaseEntry, { caseTokens, roundTokens, roundSessionIds }: CaseTranscripts, resolveLinkedPrimary: (worktreePath: string) => string | null): PipelineCaseInput => ({
  caseRecord: c, rounds, findings, caseTokens, roundTokens, sessionAliveByRound: rounds.map((r, i) => i === rounds.length - 1 && c.status === "running" && !c.unconfirmedSince && !r.endedAt),
  matchedSessionIdByRound: roundSessionIds, repoRoot: resolveLinkedPrimary(c.worktreePath),
});

function describeCase({ c, rounds }: CaseEntry, { caseTokens, roundSessionIds }: CaseTranscripts): CaseRow {
  const last = rounds.at(-1);
  return {
    ...(c.unconfirmedSince ? { unconfirmedSince: c.unconfirmedSince } : {}), caseId: c.caseId, repo: c.repo, branch: c.branch, worktreePath: c.worktreePath, status: c.status,
    agent: last?.agent ?? null, model: last?.agent && last.model ? `${last.agent}/${last.model}` : null, sameFamily: isSameFamily(last), sessionId: roundSessionIds.at(-1) ?? last?.sessionId ?? null,
    terminalHandle: last?.terminalHandle ?? null, startedAt: last?.startedAt ?? c.createdAt, endedAt: last?.endedAt ?? null,
    durationMs: isSkippedReview(c) ? null : computeRoundsDurationMs(rounds, { running: c.status === "running" }), totalTokens: caseTokens, updatedAt: c.updatedAt,
  };
}

function describeRisk(last: RoundRecord | undefined): { readonly risk?: StoredRiskDetails } {
  const risk = decodeRoundOutcome(last?.result)?.risk;
  return risk ? { risk } : {};
}

function describeReview({ c, rounds, findings }: CaseEntry, arbitrated: boolean): Omit<StatusReviewerRow, keyof CaseRow> {
  const last = rounds.at(-1), reason = last?.reason.trim() || null;
  return {
    round: c.round, arbitrated, lastReviewedSha: c.lastReviewedSha, userSkipped: isSkippedReview(c) && Boolean(last?.reason.startsWith("User skipped")), openFindings: findings.filter(isOpen).length,
    summary: extractReviewerSummary(last ?? null), reason, ...describeRisk(last),
  };
}

function describeOracle({ c, rounds, findings }: CaseEntry): Omit<StatusOracleRow, keyof CaseRow> {
  const last = rounds.at(-1), outcome = decodeRoundOutcome(last?.result), result = outcome?.effectiveResult, { kind, planPath } = c;
  const title = planPath && kind === "plan" ? basename(planPath) : planPath && kind === "arbitrate" ? `Arbitrate ${planPath}` : last?.reason || c.caseId;
  return {
    kind, title, conclusion: result === "DECIDE" && outcome?.optionId ? `DECIDE ${outcome.optionId}` : result ?? c.status.toUpperCase(), planPath, round: c.round,
    summary: extractOracleSummary(last ?? null, findings), ...describeRisk(last),
  };
}
