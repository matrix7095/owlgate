import { hasLocalCommit } from "../../adapters/git/index.js";
import type { SqliteV1Store } from "../../adapters/sqlite/store.js";
import { isObjectId } from "../../kernel/git-output.js";
import { resolveFindingPathForDiff, type OverruledFindingContext } from "../../kernel/review-convergence.js";
import { decodeRoundOutcome } from "../../kernel/round-outcome.js";
import { normalizeRepoPath } from "../../kernel/utils.js";
import type { CaseRecord, FindingRecord } from "../../ports/store.js";
import type { Desk } from "../desk.js";
import { findNamedPlan, planStillHolds } from "../evidence/plan-approval.js";
import { isRenamedWorktreeLineage } from "../evidence/lineage.js";
import { judgedUnderScope } from "../evidence/project-scope.js";
import type { ReviewBasis } from "./basis.js";
import { followsChange } from "./continuity.js";
import type { ReviewClaim } from "./queue.js";

/** What earlier rounds and plans tell the reviewer. */
const OVERRULED_LOOKBACK_MS = 14 * 24 * 60 * 60 * 1000;
const MAX_OVERRULED = 30;
const MAX_EARLIER = 12;

/** The approved plan of this change: the one that its commits name, or else the latest of the worktree. */
export function findApprovedPlan(desk: Desk, { proof, baseSha, headSha }: ReviewBasis): CaseRecord | null {
  if (proof) return proof.plan;
  const { repoRoot, repo, branch, worktreePath } = desk, store = desk.ledger.openForWork(), approved = { role: "oracle", kind: "plan", repo, worktreePath, status: "approve" } as const;
  const named = findNamedPlan(desk, store, baseSha, headSha);
  const plan = named === undefined ? store.findLatestCase({ ...approved, branch }) ?? store.listCases({ ...approved, limit: 10 }).find((c) => isRenamedWorktreeLineage(repoRoot, c, headSha)) : named;
  return plan && planStillHolds(desk, store, plan, headSha) ? plan : null;
}

/** Advice that Oracle left open when it approved the plan. */
export const findWatchpoints = (store: SqliteV1Store, plan: CaseRecord | null) => (plan ? store.listFindings(plan.caseId, "open") : []).filter((f) => f.severity === "blocker")
  .map((f) => ({ id: f.findingId, section: f.file, claim: f.claim, acceptanceCriteria: f.acceptanceCriteria ?? null }));

const toOverruled = (f: FindingRecord): OverruledFindingContext => ({ id: f.findingId, severity: f.severity, file: f.file, line: f.line, claim: f.claim, rulingReason: f.rulingReason });
/** Reviewers write a file as `src/a.ts`, `./src/a.ts` or an absolute path. All of them are one path of the repository. */
function findingPath(repoRoot: string, file: string | null): string | null {
  const resolved = resolveFindingPathForDiff(file, repoRoot);
  return resolved.status === "relative" ? resolved.path : resolved.status === "empty" ? null : normalizeRepoPath(file!);
}

export type PriorKnowledge = ReturnType<typeof readPriorKnowledge>;
export function readPriorKnowledge(desk: Desk, basis: ReviewBasis, { priorFindings }: ReviewClaim) {
  const own = priorFindings.filter((f) => f.status === "overruled").map(toOverruled);
  const describe = (f: FindingRecord) => ({ id: f.findingId, severity: f.severity, file: f.file, line: f.line, claim: f.claim, acceptanceCriteria: f.acceptanceCriteria ?? null });
  return {
    blockers: priorFindings.filter((f) => (f.status === "open" || f.status === "upheld") && f.severity === "blocker").map((f) => ({ ...describe(f), status: f.status === "upheld" ? "upheld" : "open", rulingReason: f.rulingReason } as const)),
    nonBlockers: priorFindings.filter((f) => f.severity !== "blocker").map(describe), ids: [...new Set(priorFindings.map((f) => f.findingId))],
    overruledById: new Map(own.map((f) => [f.id, f])), overruled: collectOverruled(desk, basis, own),
  };
}

/** Findings that Oracle overruled here and in recent reviews of the same change. The reviewer is told not to raise them again. */
function collectOverruled(desk: Desk, basis: ReviewBasis, own: readonly OverruledFindingContext[]): readonly OverruledFindingContext[] {
  const { repoRoot, repo, branch, worktreePath } = desk, { headSha, rework } = basis, store = desk.ledger.open(), reviews = { role: "reviewer", kind: "review", repo, limit: 5 } as const;
  const here = store.listCases({ ...reviews, branch }), known = new Set(here.map((c) => c.caseId)), changed = new Set(basis.changedPaths.map(normalizeRepoPath).filter(Boolean));
  const renamed = store.listCases({ ...reviews, worktreePath }).filter((c) => !known.has(c.caseId) && isRenamedWorktreeLineage(repoRoot, c, headSha)), found = new Map<string, OverruledFindingContext>();
  const isAboutChange = (f: FindingRecord) => { const path = findingPath(repoRoot, f.file); return path === null || changed.has(path); };
  const others = [...here, ...renamed].filter(c => c.caseId !== rework?.caseId).flatMap(c => {
    const findings = store.listFindings(c.caseId, "overruled").filter(isAboutChange);
    return findings.length && isComparable(desk, basis, c) ? findings.map(toOverruled) : [];
  });
  for (const finding of [...own, ...others]) {
    const key = `${findingPath(repoRoot, finding.file) ?? ""}::${finding.claim.trim().toLowerCase()}`;
    if (!found.has(key)) found.set(key, finding);
  }
  return [...found.values()].slice(0, MAX_OVERRULED);
}

/** A skip advances the case head and timestamp without judging the change that inherited the rulings. */
function reviewedChange(store: SqliteV1Store, c: CaseRecord) {
  if (c.status !== "skipped") return { round: store.getRound(c.caseId, c.round), base: c.baseSha, head: c.lastReviewedSha, at: c.updatedAt };
  for (const round of store.listRounds(c.caseId).toReversed()) {
    const outcome = decodeRoundOutcome(round.result);
    if (round.round >= c.round || !outcome?.verdict || outcome.skipped || outcome.carriedForwardFrom) continue;
    if (!round.endedAt || !round.agent || !isObjectId(round.headSha) || round.headSha !== outcome.reviewerConclusion.head_sha) return null;
    return { round, base: outcome.baseSha, head: round.headSha, at: round.endedAt };
  }
  return null;
}

function isComparable(desk: Desk, basis: ReviewBasis, c: CaseRecord): boolean {
  const change = reviewedChange(desk.ledger.open(), c);
  if (!change?.base || !change.head || (basis.hasExplicitBase && change.base !== basis.baseSha)) return false;
  return Date.parse(change.at) >= Date.now() - OVERRULED_LOOKBACK_MS && judgedUnderScope(desk, change.round, basis.scope)
    && hasLocalCommit(desk.repoRoot, change.head) && followsChange(desk.repoRoot, basis, change.base, change.head);
}

/** Findings of a review that this full review replaces. They are shown as leads and bind nobody. */
export function readEarlierFindings(desk: Desk, basis: ReviewBasis, source: CaseRecord | null, blockersOnly = false) {
  const { repoRoot } = desk, changed = new Set(basis.changedPaths.map(normalizeRepoPath).filter(Boolean));
  if (!source) return [];
  return desk.ledger.open().listFindings(source.caseId).filter((f) => blockersOnly
    ? f.severity === "blocker" && (f.status === "open" || f.status === "upheld")
    : f.status !== "overruled" && f.file && changed.has(findingPath(repoRoot, f.file) ?? "")).slice(0, MAX_EARLIER)
    .map((f) => ({ source: source.caseId, id: f.findingId, severity: f.severity, status: f.status, file: f.file, line: f.line, claim: f.claim.slice(0, 300) }));
}
