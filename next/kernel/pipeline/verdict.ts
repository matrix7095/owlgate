import type { CaseRecord, RoundRecord } from "../../ports/store.js";
import type { RoundOutcome } from "../round-outcome.js";
import type { PipelineGroupState, StepVerdict } from "./types.js";

/** One word for what a round or a case concluded. */
const VERDICTS: Readonly<Record<string, StepVerdict>> = {
  running: "running", pass: "pass", block: "block", approve: "approve", revise: "revise", ruled: "ruled", no_change: "decided", skip: "skipped", skipped: "skipped",
  human: "human", escalate_human: "human", escalated: "human", tampered: "tampered", error: "error", failed: "error",
};
const readVerdict = (raw: string, kind: string): StepVerdict | null => {
  const word = raw.trim().toLowerCase();
  if (word === "decide" || word === "decided") return kind === "arbitrate" ? "ruled" : "decided";
  return Object.hasOwn(VERDICTS, word) ? VERDICTS[word]! : null;
};
/** A round that says nothing useful did not let the work through. */
const notLetThrough = (kind: string): StepVerdict => (kind === "plan" ? "revise" : "block");
export const statusVerdict = (status: string, kind: string): StepVerdict => readVerdict(status, kind) ?? notLetThrough(kind);

function outcomeVerdict(outcome: RoundOutcome | null, kind: string): StepVerdict | null {
  const raw = (outcome?.effectiveResult ?? outcome?.verdictText ?? "").toLowerCase();
  return raw === "running" || raw === "escalated" ? null : readVerdict(raw, kind);
}

/** The case's status speaks for its last round only, and only where it knows more than the stored result. */
export function roundVerdict(c: CaseRecord, round: RoundRecord, outcome: RoundOutcome | null, at: { readonly isLast: boolean; readonly isAlive: boolean; readonly hasArbitration: boolean }): StepVerdict {
  const own = outcomeVerdict(outcome, c.kind), { status, kind, role } = c;
  if (!at.isLast) return own ?? (role === "reviewer" ? "block" : kind === "plan" ? "revise" : statusVerdict(status, kind));
  if (status === "running" || (!round.endedAt && at.isAlive)) return "running";
  if (status === "tampered" || status === "error" || status === "skipped") return status;
  if (kind === "plan" && status === "approve" && own === "revise") return "approve";
  if (status === "human" && !at.hasArbitration) return "human";
  return own ?? statusVerdict(status, kind);
}

const STATES: Readonly<Partial<Record<StepVerdict, PipelineGroupState>>> = { running: "running", human: "human", error: "human", tampered: "human", block: "blocked", revise: "blocked" };
const groupStateOf = (status: string, kind: string): PipelineGroupState => STATES[statusVerdict(status, kind)] ?? "pass";

export interface CaseSummary {
  readonly role: "reviewer" | "oracle"; readonly kind: string; readonly status: string; readonly updatedAtMs: number; readonly isRunning: boolean;
  readonly baseSha: string | null; readonly lastReviewedSha: string | null; readonly attemptedHeadSha: string | null;
}
const latestOf = (cases: readonly CaseSummary[]): CaseSummary | null => cases.reduce<CaseSummary | null>((best, c) => (!best || c.updatedAtMs > best.updatedAtMs ? c : best), null);
export const ORACLE_KINDS = ["plan", "decide", "arbitrate"] as const;

/** True for a failed review of a range that another review has passed. */
const isReplaced = (c: CaseSummary, reviews: readonly CaseSummary[]): boolean =>
  c.status === "error" && !c.lastReviewedSha && Boolean(c.attemptedHeadSha && c.baseSha) &&
  reviews.some((other) => other !== c && other.status === "pass" && other.lastReviewedSha === c.attemptedHeadSha && other.baseSha === c.baseSha);

/** The latest review decides, unless an Oracle case that is as new says otherwise. */
export function deriveGroupState(cases: readonly CaseSummary[], hasRunningStep: boolean): PipelineGroupState {
  if (hasRunningStep || cases.some((c) => c.isRunning)) return "running";
  const reviews = cases.filter((c) => c.role === "reviewer"), review = latestOf(reviews.filter((c) => !isReplaced(c, reviews))) ?? latestOf(reviews);
  const oracles = ORACLE_KINDS.flatMap((kind) => latestOf(cases.filter((c) => c.kind === kind)) ?? []), states = (list: readonly CaseSummary[]) => list.map((c) => groupStateOf(c.status, c.kind));
  if (!review) return oracles.length === 0 ? "idle" : states(oracles).includes("human") ? "human" : states(oracles).includes("blocked") ? "blocked" : "pass";
  const state = groupStateOf(review.status, "review");
  if (states(oracles.filter((c) => c.updatedAtMs >= review.updatedAtMs)).includes("human")) return "human";
  const newPlan = oracles.find((c) => c.kind === "plan" && c.updatedAtMs > review.updatedAtMs);
  return state === "pass" && newPlan && groupStateOf(newPlan.status, "plan") === "blocked" ? "blocked" : state;
}
