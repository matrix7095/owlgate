import { hasCommit } from "../../adapters/git/index.js";
import type { EarlierPlanRecord } from "../../kernel/oracle-roles.js";
import { wordOverlap } from "../../kernel/plan-sections.js";
import { decodeRoundOutcome, type ProjectSource } from "../../kernel/round-outcome.js";
import type { CaseRecord, RoundRecord, StorePort } from "../../ports/store.js";
import { judgedUnderScope, readPlanSnapshot, type ProjectScope } from "./project-scope.js";

const MAX_RECORDS = 3, MAX_TEXT = 600;
/** Versions of one plan share 87% or more of their words. Unrelated plans of one project stay under 34% in 95 of 100 pairs. */
const SAME_TEXT = 0.85, RELATED_TEXT = 0.35;

const clip = (text: string): string => text.slice(0, MAX_TEXT);

/** Equal remotes, or no remote on either side and the same Git directory that still has the judged commit. Unknown is never equal. */
function sameProject(repoRoot: string, current: ProjectSource, stored: ProjectSource | null, judgedSha: string | null): boolean {
  if (!stored || (stored.origin === null) !== (current.origin === null)) return false;
  return stored.origin !== null ? stored.origin === current.origin : stored.common_dir === current.common_dir && judgedSha !== null && hasCommit(repoRoot, judgedSha);
}

/** Where a case was judged. `unknown` when no round recorded a project, as in cases from before plans could be stopped. */
export function caseProject(repoRoot: string, current: ProjectSource, rounds: readonly RoundRecord[]): "here" | "elsewhere" | "unknown" {
  const placed = rounds.flatMap((r) => { const source = decodeRoundOutcome(r.result)?.projectSource; return source ? [sameProject(repoRoot, current, source, r.headSha)] : []; }).at(-1);
  return placed === undefined ? "unknown" : placed ? "here" : "elsewhere";
}

/**
 * Earlier stops of this project, and the open blockers of this plan file, for Oracle to weigh. A stop is linked when the plan or the
 * note cites it, when it stopped this file or was linked to it since its last approval, or when it stopped nearly the same text.
 */
export function collectPlanHistory(
  input: {
    readonly repoRoot: string; readonly stateDir: string; readonly source: ProjectSource; readonly scope: ProjectScope;
    readonly plan: string; readonly note: string | null; readonly reworking: boolean;
    /** The cases of this plan file in this worktree line, newest first. */
    readonly sameFile: readonly CaseRecord[];
  },
  db: Pick<StorePort, "getRound" | "listRounds" | "listCases" | "listFindings">,
): { readonly records: readonly EarlierPlanRecord[]; readonly linkedStops: readonly string[] } {
  const cited = new Set(`${input.plan}\n${input.note ?? ""}`.match(/\bplan-[0-9a-f]{8}\b/g));
  const approvedAt = input.sameFile.findIndex((c) => c.status === "approve"), sinceApproval = approvedAt < 0 ? input.sameFile : input.sameFile.slice(0, approvedAt);
  const carried = new Set(sinceApproval.flatMap((c) => [c.caseId, ...db.listRounds(c.caseId).flatMap((r) => decodeRoundOutcome(r.result)?.linkedStops ?? [])]));
  const stops = db.listCases({ role: "oracle", kind: "plan", status: "decided" }).flatMap((c) => {
    const round = db.getRound(c.caseId, c.round), outcome = decodeRoundOutcome(round?.result);
    if (!round || outcome?.effectiveResult !== "NO_CHANGE" || !outcome.summary || !outcome.revisitWhen || !sameProject(input.repoRoot, input.source, outcome.projectSource, round.headSha)) return [];
    const stoppedText = readPlanSnapshot(input.stateDir, c, c.round, outcome.planHash), overlap = stoppedText === null ? 0 : wordOverlap(stoppedText, input.plan);
    const link = cited.has(c.caseId) ? 3 : carried.has(c.caseId) ? 2 : overlap >= SAME_TEXT ? 1 : 0;
    if (!link && overlap < RELATED_TEXT) return [];
    return [{ link, overlap, record: {
      caseId: c.caseId, round: c.round, kind: "stopped" as const, linked: link > 0, reason: clip(outcome.summary), revisitWhen: clip(outcome.revisitWhen),
      ...(judgedUnderScope(input, round, input.scope) ? {} : { scopeChangedSince: true as const }),
    } }];
  }).sort((a, b) => b.link - a.link || b.overlap - a.overlap);
  const blocked = input.reworking ? undefined : sinceApproval.filter((c) => caseProject(input.repoRoot, input.source, db.listRounds(c.caseId)) === "here").map((c) => db.listFindings(c.caseId, "open").filter((f) => f.severity === "blocker")).find((open) => open.length > 0);
  const blockers = (blocked ?? []).map((f) => ({
    caseId: f.caseId, round: f.lastRound, kind: "open_blocker" as const, linked: true, id: f.findingId, section: f.file, reason: clip(f.claim),
    ...(f.acceptanceCriteria ? { acceptanceCriteria: clip(f.acceptanceCriteria) } : {}),
  }));
  const linked = stops.filter((s) => s.link > 0);
  return {
    records: [...linked.map((s) => s.record), ...blockers, ...stops.filter((s) => s.link === 0).map((s) => s.record)].slice(0, MAX_RECORDS),
    linkedStops: linked.map((s) => s.record.caseId),
  };
}
