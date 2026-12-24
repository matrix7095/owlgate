import type { CaseRecord } from "../../ports/store.js";
import { normalizeWorktreePathKey } from "../path-key.js";
import { decodeRoundOutcome } from "../round-outcome.js";
import { blockerTotals, countBlockers, isOpen, isSettled } from "./blockers.js";
import { readFindingNotes } from "./round-findings.js";
import { arbitratedCaseId, buildCaseSteps } from "./steps.js";
import type { FindingView, PipelineCaseInput, PipelineStepView, WorktreePipelineView } from "./types.js";
import { deriveGroupState, type CaseSummary } from "./verdict.js";

const parseMs = (iso: string | null | undefined): number => Date.parse(iso ?? "") || 0;
/** Null when nothing was measured, which is not the same as zero. */
const sumOrNull = (values: readonly (number | null | undefined)[]): number | null => {
  const measured = values.filter((v): v is number => typeof v === "number" && v > 0);
  return measured.length > 0 ? measured.reduce((a, b) => a + b, 0) : null;
};

/** One timeline per worktree, the latest first. */
export function buildPipelines(inputs: readonly PipelineCaseInput[], nowMs: number): readonly WorktreePipelineView[] {
  const byWorktree = Map.groupBy(inputs, ({ caseRecord }) => normalizeWorktreePathKey(caseRecord.worktreePath));
  byWorktree.delete("");
  return [...byWorktree.values()].map((cases) => buildPipeline(cases, nowMs)).sort((a, b) => parseMs(b.updatedAt) - parseMs(a.updatedAt) || a.worktreePath.localeCompare(b.worktreePath));
}

function buildPipeline(all: readonly PipelineCaseInput[], nowMs: number): WorktreePipelineView {
  const { branch, cases } = selectBranch(all), arbitrated = new Set(cases.flatMap(listArbitrated)), built = cases.map((input) => ({ input, steps: buildCaseSteps(input, nowMs, arbitrated.has(input.caseRecord.caseId)) }));
  const steps = built.flatMap((b) => b.steps).sort(newestFirst), findings = collectFindings(cases), { caseRecord: latest, repoRoot } = cases[0]!, lastStep = steps[0]?.endedAt || steps[0]?.startedAt || latest.updatedAt;
  const approvedPlans = new Set(cases.filter(({ caseRecord: c }) => c.kind === "plan" && c.status === "approve").map(({ caseRecord: c }) => c.caseId));
  return {
    worktreePath: latest.worktreePath, repo: repoRoot || latest.repo, branch, updatedAt: parseMs(latest.updatedAt) > parseMs(lastStep) ? latest.updatedAt : lastStep,
    state: deriveGroupState(built.map(({ input, steps: own }) => summarizeCase(input, own)), steps.some((s) => s.verdict === "running")),
    totals: {
      durationMs: sumOrNull(steps.map((s) => s.durationMs)), tokens: sumOrNull(cases.map((c) => (c.caseRecord.status === "skipped" ? null : c.caseTokens))),
      findings: findings.length, resolved: findings.filter(isSettled).length, open: findings.filter(isOpen).length, ...blockerTotals(countBlockers(findings, approvedPlans)),
    },
    steps, findings,
  };
}

/** The cases of the branch that was reviewed last, latest first. A case without a branch belongs to every branch, and so does one of Oracle. */
function selectBranch(all: readonly PipelineCaseInput[]): { readonly branch: string | null; readonly cases: readonly PipelineCaseInput[] } {
  const sorted = all.toSorted(({ caseRecord: a }, { caseRecord: b }) => parseMs(b.updatedAt) - parseMs(a.updatedAt) || a.caseId.localeCompare(b.caseId));
  const branchOf = (isWanted: (c: CaseRecord) => boolean) => sorted.find(({ caseRecord: c }) => c.branch && isWanted(c))?.caseRecord.branch, branch = branchOf((c) => c.role === "reviewer") ?? branchOf(() => true) ?? null;
  return { branch, cases: sorted.filter(({ caseRecord: c }) => c.role === "oracle" || !branch || !c.branch || c.branch === branch) };
}

const listArbitrated = ({ caseRecord: c, rounds }: PipelineCaseInput): readonly string[] =>
  [arbitratedCaseId(c, "", null), ...rounds.map((r) => arbitratedCaseId(c, r.reason, decodeRoundOutcome(r.result)))].filter((id) => id !== null);

function newestFirst(a: PipelineStepView, b: PipelineStepView): number {
  const startMs = (s: PipelineStepView) => parseMs(s.startedAt) || parseMs(s.endedAt);
  return startMs(b) - startMs(a) || (a.caseId === b.caseId ? b.round - a.round : 0) || a.key.localeCompare(b.key);
}

const summarizeCase = ({ caseRecord: c, rounds }: PipelineCaseInput, steps: readonly PipelineStepView[]): CaseSummary => ({
  role: c.role, kind: c.kind, status: c.status, isRunning: c.status === "running", updatedAtMs: Math.max(parseMs(c.updatedAt), ...steps.map((s) => parseMs(s.endedAt) || parseMs(s.startedAt))),
  baseSha: c.baseSha, lastReviewedSha: c.lastReviewedSha, attemptedHeadSha: rounds.at(-1)?.headSha ?? null,
});

function collectFindings(cases: readonly PipelineCaseInput[]): readonly FindingView[] {
  return cases.flatMap(({ rounds, findings }) => {
    const { evidence, repro } = readFindingNotes(rounds, new Map(findings.map((f) => [f.findingId, f])));
    return findings.map(({ caseId, findingId: id, severity, claim, file, line, acceptanceCriteria, status, firstRound, lastRound, dispute, rulingReason }): FindingView => ({
      caseId, id, severity, claim, file, line, acceptanceCriteria: acceptanceCriteria ?? null, evidence: evidence.get(id) ?? null, repro: repro.get(id) ?? null, status, firstRound, lastRound, dispute, rulingReason,
    }));
  });
}
