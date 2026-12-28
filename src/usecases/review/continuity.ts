import { isCommitAncestor, runGit, runGitRaw } from "../../adapters/git/index.js";
import { isObjectId } from "../../kernel/git-output.js";
import { decodeRoundOutcome } from "../../kernel/round-outcome.js";
import type { CaseRecord } from "../../ports/store.js";
import { judgedUnderScope } from "../evidence/project-scope.js";
import { countDecidedArbitrations } from "../records.js";
import type { ReviewBasis, ReviewDesk, ReviewRequest } from "./basis.js";

export interface BlockSequence {
  readonly source: CaseRecord;
  readonly round: number;
  readonly arbitrations: number;
}

/** The old patch must occur in full before any later repairs. Compare blobs and modes, including whitespace. */
function replayed(root: string, base: string, head: string, newBase: string, newHead: string): boolean {
  if (base === newBase || !isCommitAncestor(root, newBase, newHead)) return false;
  const line = (from: string, to: string) => runGit(root, ["rev-list", "--reverse", "--first-parent", "--parents", `${from}..${to}`]).split("\n");
  const linear = (rows: string[], from: string) => rows.every((row, i) => {
    const [id, parent, other] = row.split(" ");
    return isObjectId(id) && !other && parent === (i ? rows[i - 1]!.split(" ")[0] : from);
  });
  const old = line(base, head), prefix = line(newBase, newHead).slice(0, old.length);
  if (prefix.length !== old.length || !linear(old, base) || !linear(prefix, newBase)) return false;
  const raw = (from: string, to: string) => runGitRaw(root, ["diff", "--raw", "--no-renames", "--no-abbrev", "--no-ext-diff", "--ignore-submodules=none", "-z", from, to]);
  const before = raw(base, head);
  return before !== "" && !before.includes("\ufffd") && before === raw(newBase, prefix.at(-1)!.split(" ")[0]!);
}

function follows({ repoRoot }: ReviewDesk, { baseSha, headSha }: ReviewBasis, base: string, head: string): boolean {
  if (!isObjectId(base) || !isObjectId(head) || !isCommitAncestor(repoRoot, base, baseSha)) return false;
  if (isCommitAncestor(repoRoot, head, baseSha)) return false;
  try { return isCommitAncestor(repoRoot, head, headSha) || replayed(repoRoot, base, head, baseSha, headSha); }
  catch { return false; }
}

/** The attempt may be void, but the preceding judgment must still be a BLOCK. */
function blockedRound(desk: ReviewDesk, source: CaseRecord): number | null {
  if (source.status === "block") return source.round;
  if (source.status === "tampered") return source.round - 1;
  if (source.status !== "human") return null;
  const last = desk.ledger.open().getRound(source.caseId, source.round);
  return decodeRoundOutcome(last?.result)?.attention === "invalid_conclusion" ? source.round - 1 : null;
}

function lastBlock(desk: ReviewDesk, source: CaseRecord, round: number) {
  if (!source.lastReviewedSha || source.planHash || source.kind !== "review" || source.repo !== desk.repo || source.branch !== desk.branch || source.worktreePath !== desk.worktreePath) return null;
  const judged = desk.ledger.open().getRound(source.caseId, round), outcome = decodeRoundOutcome(judged?.result), scope = outcome?.reviewScope;
  if (!judged?.endedAt || judged.headSha !== source.lastReviewedSha || outcome?.verdict !== "BLOCK" || outcome.reviewerConclusion.head_sha !== judged.headSha || !outcome.baseSha || outcome.planEvidence) return null;
  if (scope?.["force"] !== false || scope["baseSource"] !== "default" || scope["rollingParent"] !== false) return null;
  return { source, round, judged, base: outcome.baseSha, head: judged.headSha };
}

/** A second interruption in a fresh case points straight to the original case. Never follow a chain of pointers. */
function precedingBlock(desk: ReviewDesk, latest: CaseRecord) {
  const round = blockedRound(desk, latest);
  if (!round) return null;
  if (latest.lastReviewedSha) return lastBlock(desk, latest, round);
  const store = desk.ledger.open(), last = store.getRound(latest.caseId, latest.round);
  const id = decodeRoundOutcome(last?.result)?.reviewScope?.["blockedCaseId"];
  const source = typeof id === "string" ? store.getCase(id) : null;
  return source && blockedRound(desk, source) === round ? lastBlock(desk, source, round) : null;
}

/** Only progress and advisory leads cross into a fresh full review. The new case owns all its findings. */
export function priorBlocks(desk: ReviewDesk, basis: ReviewBasis, request: ReviewRequest): BlockSequence | null {
  const { latest, observed, scope } = basis;
  if (basis.rework || basis.proof || basis.hasExplicitBase || basis.isRollingParent || request.isForced || request.baseSource !== "default") return null;
  if (!latest || latest.caseId !== observed?.caseId || !desk.branch || desk.branch === "HEAD" || latest.planHash || (scope.status !== "present" && scope.status !== "missing")) return null;
  const previous = precedingBlock(desk, latest);
  if (!previous || !judgedUnderScope(desk, previous.judged, scope) || !follows(desk, basis, previous.base, previous.head)) return null;
  const { source, round } = previous, store = desk.ledger.open();
  if (!store.listFindings(source.caseId).some(f => f.severity === "blocker" && (f.status === "open" || f.status === "upheld"))) return null;
  return { source, round, arbitrations: countDecidedArbitrations(store, desk.repo, source.caseId) };
}
