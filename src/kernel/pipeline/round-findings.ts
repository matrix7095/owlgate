import type { FindingRecord, RoundRecord } from "../../ports/store.js";
import { decodeRoundOutcome, nonEmptyString, type RoundOutcome } from "../round-outcome.js";
import type { StepVerdict } from "./types.js";

/** What the rounds of a case say about its findings. A later round can repeat a finding under a new ID and name the old one as `prior_id`. */
export type FindingsById = ReadonlyMap<string, FindingRecord>;
interface Mention { readonly id: string | null; readonly priorId: string | null; readonly stored: Readonly<Record<string, unknown>> }
const readMentions = (outcome: RoundOutcome | null): readonly Mention[] | null =>
  outcome?.findings?.map((stored) => ({ stored, id: nonEmptyString(stored["id"]), priorId: nonEmptyString(stored["prior_id"]) })) ?? null;

/** The latest evidence and reproduction of each finding. */
export function readFindingNotes(rounds: readonly RoundRecord[], known: FindingsById): { readonly evidence: ReadonlyMap<string, string>; readonly repro: ReadonlyMap<string, string> } {
  const evidence = new Map<string, string>(), repro = new Map<string, string>();
  for (const round of rounds.toSorted((a, b) => a.round - b.round)) {
    const mentions = readMentions(decodeRoundOutcome(round.result)) ?? [], own = new Set(mentions.map((m) => m.id));
    for (const { id, priorId, stored } of mentions) {
      for (const target of [id, priorId && !own.has(priorId) && known.has(priorId) ? priorId : null]) {
        const texts = [[evidence, nonEmptyString(stored["evidence"])], [repro, nonEmptyString(stored["repro"])]] as const;
        if (target) for (const [notes, text] of texts) if (text) notes.set(target, text);
      }
    }
  }
  return { evidence, repro };
}

export interface RoundFindings { readonly raised: readonly string[]; readonly resolved: readonly string[]; readonly remaining: readonly string[] }

/** The findings that a round raised, settled and left open. A round without stored lists is judged by the state that the findings have now. */
export function sortRoundFindings(at: { readonly round: number; readonly isLast: boolean; readonly verdict: StepVerdict }, outcome: RoundOutcome | null, findings: readonly FindingRecord[], known: FindingsById): RoundFindings {
  const { round, isLast, verdict } = at, raised = findings.filter((f) => f.firstRound === round).map((f) => f.findingId);
  if (verdict === "skipped") return { raised, resolved: [], remaining: [] };
  const mentions = readMentions(outcome), isLetThrough = verdict === "pass" || verdict === "approve", settledNow = findings.filter((f) => f.status === "resolved" && f.lastRound === round).map((f) => f.findingId);
  const isEarlier = (id: string | null): id is string => id !== null && (known.get(id)?.firstRound ?? Infinity) < round;
  const repeated = new Set((mentions ?? []).flatMap((m) => [m.id, m.priorId].filter(isEarlier))), reported = new Set([...repeated, ...(mentions ?? []).map((m) => m.id)]);
  const claimed = outcome?.resolvedPriorIds, settled = !claimed ? settledNow : [
    ...claimed.filter((id) => known.has(id) && !reported.has(id) && (!isLast || known.get(id)!.status === "resolved")),
    ...(isLetThrough ? settledNow.filter((id) => !reported.has(id)) : []),
  ];
  const resolved = without(settled, raised);
  if (round < 2 || isLetThrough) return { raised, resolved, remaining: [] };
  const isOpenBlocker = (f: FindingRecord | undefined): boolean => f?.severity === "blocker" && f.status !== "overruled";
  const open = mentions ? [...repeated].filter((id) => isOpenBlocker(known.get(id)))
    : findings.filter((f) => isOpenBlocker(f) && f.firstRound < round && !(f.status === "resolved" && f.lastRound <= round)).map((f) => f.findingId);
  return { raised, resolved, remaining: without(open, [...raised, ...resolved]) };
}
const without = (ids: readonly string[], others: readonly string[]): readonly string[] => [...new Set(ids)].filter((id) => !others.includes(id));
