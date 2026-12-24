import { hasCommit } from "../../adapters/git/index.js";
import type { EarlierPlanRecord } from "../../kernel/oracle-roles.js";
import { wordOverlap } from "../../kernel/plan-sections.js";
import { decodeRoundOutcome, type ProjectSource } from "../../kernel/round-outcome.js";
import type { CaseRecord, RoundRecord, StorePort } from "../../ports/store.js";
import { readPlanSnapshot } from "./case-files.js";
import { judgedUnderScope, type ProjectScope } from "./project-scope.js";

const MAX_RECORDS = 3, MAX_TEXT = 600;
/** Versions of one plan share 87% or more of their words. Unrelated plans of one project stay under 34% in 95 of 100 pairs. */
const SAME_TEXT = 0.85, RELATED_TEXT = 0.35;
const clip = (text: string): string => text.slice(0, MAX_TEXT);

/** Equal remotes, or no remote on either side and the same Git directory that still has the judged commit. Unknown is never equal. */
function isSameProject(repoRoot: string, current: ProjectSource, stored: ProjectSource | null, judgedSha: string | null): boolean {
  if (!stored || (stored.origin === null) !== (current.origin === null)) return false;
  return stored.origin !== null ? stored.origin === current.origin : stored.common_dir === current.common_dir && judgedSha !== null && hasCommit(repoRoot, judgedSha);
}

/** Where a case was judged. `unknown` when no round recorded a project, as in cases from before plans could be stopped. */
export function caseProject(repoRoot: string, current: ProjectSource, rounds: readonly RoundRecord[]): "here" | "elsewhere" | "unknown" {
  for (const round of rounds.toReversed()) {
    const source = decodeRoundOutcome(round.result)?.projectSource;
    if (source) return isSameProject(repoRoot, current, source, round.headSha) ? "here" : "elsewhere";
  }
  return "unknown";
}

type Ledger = Pick<StorePort, "getRound" | "listRounds" | "listCases" | "listFindings">;
export interface PlanInProject {
  readonly repoRoot: string; readonly stateDir: string; readonly source: ProjectSource; readonly scope: ProjectScope;
  readonly plan: string; readonly note: string | null; readonly reworking: boolean;
  /** The cases of this plan file in this worktree line, newest first. */
  readonly sameFile: readonly CaseRecord[];
}
interface EarlierStop { readonly link: number; readonly overlap: number; readonly record: EarlierPlanRecord & { readonly caseId: string } }

/**
 * Earlier stops of this project, and the open blockers of this plan file, for Oracle to weigh. A stop is linked when the plan or the
 * note cites it, when it stopped this file or was linked to it since its last approval, or when it stopped nearly the same text.
 */
export function collectPlanHistory(input: PlanInProject, db: Ledger): { readonly records: readonly EarlierPlanRecord[]; readonly linkedStops: readonly string[] } {
  const approvedAt = input.sameFile.findIndex((c) => c.status === "approve"), sinceApproval = approvedAt < 0 ? input.sameFile : input.sameFile.slice(0, approvedAt);
  const stops = collectStops(input, db, sinceApproval), linked = stops.filter((s) => s.link > 0), others = stops.filter((s) => s.link === 0);
  const blockers = input.reworking ? [] : collectOpenBlockers(input, db, sinceApproval);
  return {
    records: [...linked.map((s) => s.record), ...blockers, ...others.map((s) => s.record)].slice(0, MAX_RECORDS),
    linkedStops: linked.map((s) => s.record.caseId),
  };
}

function collectStops(input: PlanInProject, db: Ledger, sinceApproval: readonly CaseRecord[]): readonly EarlierStop[] {
  const cited = new Set(`${input.plan}\n${input.note ?? ""}`.match(/\bplan-[0-9a-f]{8}\b/g));
  const carried = new Set(sinceApproval.flatMap((c) => [c.caseId, ...db.listRounds(c.caseId).flatMap((r) => decodeRoundOutcome(r.result)?.linkedStops ?? [])]));
  const linkOf = (caseId: string, overlap: number): number => (cited.has(caseId) ? 3 : carried.has(caseId) ? 2 : overlap >= SAME_TEXT ? 1 : 0);
  return db.listCases({ role: "oracle", kind: "plan", status: "decided" }).flatMap((c): EarlierStop[] => {
    const { caseId } = c, round = db.getRound(caseId, c.round), outcome = decodeRoundOutcome(round?.result);
    if (!round || outcome?.effectiveResult !== "NO_CHANGE" || !outcome.summary || !outcome.revisitWhen) return [];
    if (!isSameProject(input.repoRoot, input.source, outcome.projectSource, round.headSha)) return [];
    const stopped = readPlanSnapshot(input.stateDir, c, c.round, outcome.planHash), overlap = stopped === null ? 0 : wordOverlap(stopped, input.plan), link = linkOf(caseId, overlap);
    if (link === 0 && overlap < RELATED_TEXT) return [];
    return [{ link, overlap, record: {
      caseId, round: c.round, kind: "stopped", linked: link > 0, reason: clip(outcome.summary), revisitWhen: clip(outcome.revisitWhen),
      ...(judgedUnderScope(input, round, input.scope) ? {} : { scopeChangedSince: true }),
    } }];
  }).sort((a, b) => b.link - a.link || b.overlap - a.overlap);
}

/** The open blockers of the newest case that has any. */
function collectOpenBlockers(input: PlanInProject, db: Ledger, sinceApproval: readonly CaseRecord[]): readonly EarlierPlanRecord[] {
  for (const c of sinceApproval) {
    if (caseProject(input.repoRoot, input.source, db.listRounds(c.caseId)) !== "here") continue;
    const open = db.listFindings(c.caseId, "open").filter((f) => f.severity === "blocker");
    if (open.length > 0) return open.map((f) => ({
      caseId: f.caseId, round: f.lastRound, kind: "open_blocker", linked: true, id: f.findingId, section: f.file, reason: clip(f.claim),
      ...(f.acceptanceCriteria ? { acceptanceCriteria: clip(f.acceptanceCriteria) } : {}),
    }));
  }
  return [];
}
