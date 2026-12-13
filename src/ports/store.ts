import type { OrcaEffort } from "./orca.js";

export type CaseRole = "reviewer" | "oracle";

export type CaseKind = "review" | "plan" | "decide" | "arbitrate";

export type CaseStatus =
  | "running"
  | "pass"
  | "block"
  | "approve"
  | "revise"
  | "decided"
  | "human"
  | "tampered"
  | "skipped"
  | "error";

export type RoundTrigger = "push" | "pr_create" | "pr_merge" | "manual" | "auto_arbitrate";

export type FindingSeverity = "blocker" | "major" | "minor";

export type FindingStatus = "open" | "resolved" | "overruled" | "upheld";

export type DelegationLeaseScope = "repo" | "global";
export type DelegationReviewStatus = "pending" | "accepted" | "rolled_back";
export type DelegationConfidence = "high" | "medium" | "low";

export interface DelegationLeaseRecord {
  readonly leaseId: string;
  readonly scopeType: DelegationLeaseScope;
  readonly repo: string | null;
  readonly maxDecisions: number;
  readonly usedDecisions: number;
  readonly grantedAt: string;
  readonly expiresAt: string;
  readonly revokedAt: string | null;
}

export interface DelegationDecisionRecord {
  readonly caseId: string;
  readonly leaseId: string | null;
  readonly route: string;
  readonly optionId: string | null;
  readonly confidence: DelegationConfidence | (string & {}) | null;
  readonly rationale: string | null;
  readonly compensationJson: string | null;
  readonly reviewStatus: DelegationReviewStatus;
  readonly reviewedAt: string | null;
  readonly createdAt: string;
}

export interface CaseRecord {
  readonly caseId: string;
  readonly role: CaseRole;
  readonly kind: CaseKind;
  readonly repo: string;
  readonly branch: string | null;
  readonly worktreePath: string;
  readonly status: CaseStatus;
  readonly round: number;
  readonly baseSha: string | null;
  readonly lastReviewedSha: string | null;
  readonly planPath: string | null;
  readonly planHash: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface RoundRecord {
  readonly caseId: string;
  readonly round: number;
  readonly headSha: string | null;
  readonly trigger: RoundTrigger;
  readonly ruleIndex: number | null;
  readonly reason: string;
  readonly agent: string | null;
  readonly model: string | null;
  readonly effort: OrcaEffort | (string & {}) | null;
  readonly family: string | null;
  readonly cliVersion?: string | null;
  readonly promptHash?: string | null;
  readonly orcaRunId: string | null;
  readonly orcaTaskId: string | null;
  readonly orcaDispatchId: string | null;
  readonly terminalHandle: string | null;
  readonly sessionId: string | null;
  readonly result: string | null;
  readonly startedAt: string;
  readonly endedAt: string | null;
}

export interface FindingRecord {
  readonly caseId: string;
  readonly findingId: string;
  readonly firstRound: number;
  readonly lastRound: number;
  readonly severity: FindingSeverity;
  readonly file: string | null;
  readonly line: number | null;
  readonly claim: string;
  readonly acceptanceCriteria?: string | null;
  readonly rubricId?: string | null;
  readonly status: FindingStatus;
  readonly dispute: string | null;
  readonly rulingReason: string | null;
}

export interface RubricStatsRecord {
  readonly rubricId: string;
  readonly total: number;
  readonly overruled: number;
  readonly resolved: number;
  readonly open: number;
  readonly upheld: number;
  readonly effectiveFalsePositiveRate: number;
}

export interface CaseFilter {
  readonly role?: CaseRole;
  readonly kind?: CaseKind;
  readonly repo?: string;
  readonly branch?: string;
  readonly worktreePath?: string;
  readonly status?: CaseStatus;
  readonly sinceIso?: string;
  readonly limit?: number;
}

export interface StorePort {
  upsertCase(record: CaseRecord): void;
  getCase(caseId: string): CaseRecord | null;
  findLatestCase(filter: CaseFilter): CaseRecord | null;
  listCases(filter?: CaseFilter): readonly CaseRecord[];

  upsertRound(record: RoundRecord): void;
  getRound(caseId: string, round: number): RoundRecord | null;
  listRounds(caseId: string): readonly RoundRecord[];

  upsertFinding(record: FindingRecord): void;
  getFinding(caseId: string, findingId: string): FindingRecord | null;
  listFindings(caseId: string, status?: FindingStatus): readonly FindingRecord[];
  listRubricStats?(sinceIso?: string): readonly RubricStatsRecord[];

  getSetting(key: string): string | null;
  setSetting(key: string, value: string): void;
  deleteSetting(key: string): void;
  listSettingsByPrefix(prefix: string): readonly { readonly key: string; readonly value: string }[];

  grantDelegationLease(record: DelegationLeaseRecord): void;
  getActiveDelegationLease(nowIso: string, repo?: string | null): DelegationLeaseRecord | null;
  revokeActiveDelegationLeases(nowIso: string, repo?: string | null): number;
  incrementDelegationLeaseUsed(leaseId: string): DelegationLeaseRecord | null;
  settleDelegatedDecisionAtomically(input: {
    readonly leaseId: string | null;
    readonly nowIso: string;
    readonly caseRecord: CaseRecord;
    readonly decisionRecord: DelegationDecisionRecord;
  }): { readonly settled: true; readonly lease: DelegationLeaseRecord | null } | { readonly settled: false; readonly reason: string };

  upsertDelegationDecision(record: DelegationDecisionRecord): void;
  getDelegationDecision(caseId: string): DelegationDecisionRecord | null;
  listDelegationDecisions(filter?: { readonly sinceIso?: string; readonly reviewStatus?: DelegationReviewStatus; readonly limit?: number }): readonly DelegationDecisionRecord[];
  updateDelegationDecisionReview(caseId: string, status: DelegationReviewStatus, reviewedAt: string): DelegationDecisionRecord | null;

  close(): void;
}
