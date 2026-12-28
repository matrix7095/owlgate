import type { SqliteV1Store } from "../adapters/sqlite/store.js";
import { decodeRoundOutcome } from "../kernel/round-outcome.js";
import type { CaseRecord, RoundRecord } from "../ports/store.js";

type CaseCore = "caseId" | "role" | "kind" | "repo" | "branch" | "worktreePath" | "status" | "round";
type RoundCore = "caseId" | "round" | "trigger" | "reason" | "startedAt";

export function makeCaseRecord(p: Pick<CaseRecord, CaseCore> & Partial<Omit<CaseRecord, CaseCore>>): CaseRecord {
  const now = p.updatedAt ?? new Date().toISOString();
  return {
    caseId: p.caseId, role: p.role, kind: p.kind, repo: p.repo, branch: p.branch, worktreePath: p.worktreePath,
    status: p.status, round: p.round, baseSha: p.baseSha ?? null, lastReviewedSha: p.lastReviewedSha ?? null,
    planPath: p.planPath ?? null, planHash: p.planHash ?? null, createdAt: p.createdAt ?? now, updatedAt: now,
  };
}

const EMPTY_ROUND: Omit<RoundRecord, RoundCore> = {
  headSha: null, ruleIndex: null, agent: null, model: null, effort: null, family: null, cliVersion: null, promptHash: null,
  orcaRunId: null, orcaTaskId: null, orcaDispatchId: null, terminalHandle: null, sessionId: null, result: null, endedAt: null,
};

export function makeRoundRecord(p: Pick<RoundRecord, RoundCore> & Partial<Omit<RoundRecord, RoundCore>>): RoundRecord {
  const optional = Object.fromEntries(Object.entries(EMPTY_ROUND).map(([key, none]) => [key, p[key as keyof typeof EMPTY_ROUND] ?? none])) as typeof EMPTY_ROUND;
  return { caseId: p.caseId, round: p.round, trigger: p.trigger, reason: p.reason, startedAt: p.startedAt, ...optional };
}

/** A fresh full review has its own round one, even when the same change has already been blocked. */
function inheritedCount(store: SqliteV1Store, caseId: string, key: "earlierBlocks" | "earlierArbitrations"): number {
  const first = decodeRoundOutcome(store.getRound(caseId, 1)?.result);
  const value = first?.reviewScope?.[key];
  return first?.verdict === "BLOCK" && typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : 0;
}

export const earlierBlocks = (store: SqliteV1Store, caseId: string) => inheritedCount(store, caseId, "earlierBlocks");

export const countDecidedArbitrations = (store: SqliteV1Store, repo: string, reviewCaseId: string): number => {
  const earlier = inheritedCount(store, reviewCaseId, "earlierArbitrations");
  const here = store.listCases({ role: "oracle", kind: "arbitrate", repo }).filter((c) => c.planPath === reviewCaseId && c.status === "decided").length;
  return here + earlier;
};
