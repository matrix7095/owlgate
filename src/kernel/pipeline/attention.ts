import type { PipelineAttentionKind, PipelineStepView, WorktreePipelineView } from "./types.js";
import { ORACLE_KINDS } from "./verdict.js";

/** Why a worktree needs a person. */
type Timeline = Pick<WorktreePipelineView, "state" | "steps">;
export interface PipelineAttention { readonly verdict: "human" | "error" | "tampered"; readonly step: PipelineStepView | undefined }

const parseMs = (iso: string | null | undefined): number => Date.parse(iso ?? "") || 0;
const lastSeenMs = (s: PipelineStepView): number => Math.max(parseMs(s.endedAt), parseMs(s.startedAt));

/** The newest step of every case. The steps are listed newest first. */
export const latestCaseSteps = ({ steps }: Pick<WorktreePipelineView, "steps">): PipelineStepView[] => [...Map.groupBy(steps, (s) => s.caseId).values()].map(([newest]) => newest!);

export function resolvePipelineAttention({ state, steps }: Timeline): PipelineAttention | null {
  if (state !== "human") return null;
  const latest = latestCaseSteps({ steps }), current = findCurrent(latest), review = current.find((s) => s.role === "reviewer"), first = (verdict: PipelineStepView["verdict"]) => current.find((s) => s.verdict === verdict);
  if (first("human")) return { verdict: "human", step: first("human") };
  // Oracle has upheld a blocker, and the author has not fixed it.
  if (review?.verdict === "block" && current.some((s) => s.kind === "arbitrate" && s.verdict === "ruled")) return { verdict: "human", step: review };
  for (const verdict of ["tampered", "error"] as const) if (first(verdict)) return { verdict, step: first(verdict) };
  const [top] = latest;
  if (top?.verdict === "tampered" || top?.verdict === "error") return { verdict: top.verdict, step: top };
  return { verdict: "human", step: review?.verdict === "block" ? review : undefined };
}

/** The latest review, and the latest Oracle case of each kind that is not older. Newest first. */
function findCurrent(latest: readonly PipelineStepView[]): readonly PipelineStepView[] {
  const isReview = (s: PipelineStepView) => s.role === "reviewer", passed = new Set(latest.filter((s) => isReview(s) && s.verdict === "pass").map((s) => s.trigger.headSha));
  const counted = latest.filter((s) => !(isReview(s) && s.verdict === "error" && s.trigger.headSha && passed.has(s.trigger.headSha))), pool = counted.length > 0 ? counted : latest;
  const review = pool.find(isReview), oracles = ORACLE_KINDS.flatMap((kind) => pool.find((s) => s.kind === kind) ?? []).filter((s) => !review || lastSeenMs(s) >= lastSeenMs(review));
  return [...(review ? [review] : []), ...oracles].sort((a, b) => lastSeenMs(b) - lastSeenMs(a) || a.caseId.localeCompare(b.caseId));
}

export const resolvePipelineAttentionVerdict = (p: Timeline): PipelineAttention["verdict"] | null => resolvePipelineAttention(p)?.verdict ?? null;
export const needsAttention = ({ state }: Pick<WorktreePipelineView, "state">): boolean => state === "human" || state === "blocked";
export function classifyPipelineAttention(p: Timeline): PipelineAttentionKind | null {
  const verdict = resolvePipelineAttentionVerdict(p);
  return verdict === null || verdict === "human" ? verdict : "error";
}
