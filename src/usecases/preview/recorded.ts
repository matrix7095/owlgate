import { resolveHeadSha } from "../../adapters/git/index.js";
import type { SqliteV1Store } from "../../adapters/sqlite/store.js";
import { isOpen } from "../../kernel/pipeline/blockers.js";
import { decodeRoundOutcome, nonEmptyString, parseStored, type RoundOutcome } from "../../kernel/round-outcome.js";
import type { CaseRecord, FindingRecord, RoundRecord } from "../../ports/store.js";
import { inspectPlanGate, ownerRequired, PLAN_RECOVERY, PLAN_UNAVAILABLE } from "../evidence/plan-gate.js";
import type { RuntimeContext } from "../runtime.js";
import { historyScope } from "../status/history.js";
import { readLedger } from "../status/ledger.js";
import { locateProject, type LocatedProject } from "../status/locate.js";

/** What the ledger says about a case, or about a commit. */
export interface RecordedCase {
  readonly kind: "case"; readonly record: CaseRecord; readonly round: RoundRecord | null; readonly outcome: RoundOutcome | null;
  /** Named by its ID, so that its state now counts. A commit has the verdict that its own round gave. */
  readonly isById: boolean;
  /** The case's status, `confirm`, `no_change`, or `unknown` when the commit has no verdict. */
  readonly status: string;
  /** Set while an approved plan waits for the owner. */
  readonly awaitsOwner: boolean;
  /** Set when Oracle stopped the plan. */
  readonly isStopped: boolean;
  readonly openBlockers: readonly FindingRecord[];
  readonly delegationDecision?: ReturnType<typeof readDelegationDecision>;
}
export type Recorded =
  | RecordedCase
  | { readonly kind: "unresolved" | "ambiguous" | "none" }
  /** Nobody has reviewed HEAD, and this keeps a review from starting. */
  | { readonly kind: "plan_gate"; readonly headSha: string; readonly gate: "required" | "unknown" | "owner"; readonly summary: string };

export const findRecorded = (target: string, dir: string | undefined, ctx: RuntimeContext): Recorded => readLedger(ctx, (store) => {
  const record = store.getCase(target);
  if (record) return {
    ...describeCase(record, store.listRounds(target).at(-1) ?? null, true, listOpenBlockers(store, record)),
    delegationDecision: readDelegationDecision(store, record),
  };
  const at = tryLocate(target, dir ?? ctx.cwd);
  if (!at && (target === "HEAD" || dir)) return { kind: "unresolved" };
  const found = store.findByCommit(at?.headSha ?? target, at ? historyScope(at) : undefined);
  if (found === "ambiguous") return { kind: "ambiguous" };
  if (found) return describeCase(found.caseRecord, found.round, false, []);
  return (at?.headSha && describePlanGate(at.repoRoot, at.headSha)) || { kind: "none" };
});

function readDelegationDecision(store: SqliteV1Store, { caseId, role, kind, status }: CaseRecord) {
  if (role !== "oracle" || kind !== "decide" || status !== "decided") return null;
  const decision = store.getDelegationDecision(caseId);
  if (!decision) return null;
  const { optionId, rationale, reviewStatus, confidence, compensationJson } = decision;
  return { optionId, rationale, reviewStatus, confidence, compensationSummary: nonEmptyString(parseStored(compensationJson)?.["summary"]) };
}

/** Null outside a repository, and for `HEAD` on a branch without commits. */
function tryLocate(target: string, dir: string): (LocatedProject & { readonly headSha: string | null }) | null {
  try {
    const repo = locateProject(dir);
    return { ...repo, headSha: target === "HEAD" ? resolveHeadSha(repo.repoRoot) : null };
  } catch { return null; }
}

const listOpenBlockers = (store: SqliteV1Store, { caseId, status }: CaseRecord): readonly FindingRecord[] =>
  status === "block" || status === "revise" || status === "human" ? store.listFindings(caseId).filter((f) => f.severity === "blocker" && isOpen(f)) : [];

function describePlanGate(repoRoot: string, headSha: string): Recorded | null {
  const gate = inspectPlanGate(repoRoot, headSha), about = { kind: "plan_gate", headSha } as const;
  if (gate.kind === "required") return { ...about, gate: "required", summary: PLAN_RECOVERY };
  if (gate.kind === "unknown") return { ...about, gate: "unknown", summary: PLAN_UNAVAILABLE };
  return gate.kind === "owner" ? { ...about, gate: "owner", summary: ownerRequired(gate) } : null;
}

const PLAN_STATES: Readonly<Record<string, string>> = { APPROVE: "approve", REVISE: "revise", ASK_OWNER: "human", CONFIRM: "confirm" };

function describeCase(record: CaseRecord, round: RoundRecord | null, isById: boolean, openBlockers: readonly FindingRecord[]): RecordedCase {
  const outcome = decodeRoundOutcome(round?.result), isPlan = record.kind === "plan", result = outcome?.effectiveResult ?? "";
  const awaitsOwner = isPlan && record.status === "human" && outcome?.confirmPending === true, isStopped = isPlan && result === "NO_CHANGE" && (!isById || record.status === "decided");
  const ownStatus = isById ? record.status
    : record.role === "reviewer" ? (outcome?.skipped ? "skipped" : outcome?.verdict?.toLowerCase() ?? "unknown")
      : isPlan ? PLAN_STATES[result] ?? "unknown" : record.status;
  return { kind: "case", record, round, outcome, isById, awaitsOwner, isStopped, openBlockers, status: isStopped ? "no_change" : awaitsOwner ? "confirm" : ownStatus };
}
