import { statSync } from "node:fs";
import { resolve } from "node:path";
import { normalizeWorktreePathKey } from "../../kernel/path-key.js";
import { latestCaseSteps, needsAttention, resolvePipelineAttention } from "../../kernel/pipeline/attention.js";
import { buildPipelines } from "../../kernel/pipeline/build.js";
import type { PipelineStepView, StepVerdict, WorktreePipelineView } from "../../kernel/pipeline/types.js";
import { formatRiskMatchesInline } from "../../kernel/risk.js";
import { whyCommand } from "../desk.js";
import type { RuntimeContext } from "../runtime.js";
import { historyScope } from "./history.js";
import { readLedger } from "./ledger.js";
import { locateProject, type LocatedProject } from "./locate.js";

/** One line per worktree: its state, and what a person has to do about it. */
export interface BriefQuery { readonly dir?: string | undefined; readonly includeAll: boolean; readonly onlyAttention: boolean; readonly limit: number | "all" }
export type BriefRow = ReturnType<typeof describeWorktree>;
export interface BriefStatus {
  readonly repo: string | null; readonly casesRead: number; readonly hasMore: boolean; readonly totalWorktrees: number; readonly attentionCount: number; readonly worktrees: readonly BriefRow[];
}

/** Null when the folder is not in a repository although one is needed. */
export function readBriefStatus({ dir, includeAll, onlyAttention, limit }: BriefQuery, ctx: RuntimeContext, nowMs = Date.now()): BriefStatus | null {
  const project = tryLocate(resolve(ctx.cwd, dir ?? ".")), current = normalizeWorktreePathKey(project?.repoRoot), repo = includeAll ? null : project?.repo ?? null;
  if (!project && (dir !== undefined || !includeAll)) return null;
  const scope = project && !includeAll ? historyScope(project) : null;
  const { entries, hasMore } = readLedger(ctx, (store) => store.readStatusWindow(scope, limit)), all = buildPipelines(entries.map(({ c, rounds, findings }) => ({ caseRecord: c, rounds, findings })), nowMs), waiting = all.filter(needsAttention);
  return { repo, casesRead: entries.length, hasMore, totalWorktrees: all.length, attentionCount: waiting.length, worktrees: (onlyAttention ? waiting : all).map((p) => describeWorktree(p, current)) };
}

function tryLocate(dir: string): LocatedProject | null {
  try { return statSync(dir).isDirectory() ? locateProject(dir) : null; } catch { return null; }
}

const LET_THROUGH: readonly StepVerdict[] = ["pass", "approve", "ruled", "decided", "skipped"];

function describeWorktree(p: WorktreePipelineView, current: string) {
  const attention = resolvePipelineAttention(p), group = attention?.verdict ?? p.state, step = attention ? attention.step : latestCaseSteps(p).find((s) => explains(s.verdict, group)), risk = step?.risk;
  const state = group !== "pass" || !step ? group : step.kind === "plan" && step.conclusion === "NO_CHANGE" ? "no_change" : step.verdict;
  return {
    repo: p.repo, branch: p.branch, worktree: p.worktreePath, updatedAt: p.updatedAt, current: Boolean(current && normalizeWorktreePathKey(p.worktreePath) === current),
    ...(step?.unconfirmedSince ? { unconfirmedSince: step.unconfirmedSince } : {}), state, caseId: step?.caseId ?? null, kind: step?.kind ?? null, round: step?.round ?? null,
    headSha: step?.trigger.headSha ?? null, needsAttention: needsAttention(p), ...(risk ? { risk } : {}), next: nextAction(state, step), inspect: whyCommand(step?.caseId) ?? null,
  };
}

const explains = (verdict: StepVerdict, group: string): boolean => (group === "blocked" ? verdict === "block" || verdict === "revise" : group === "pass" ? LET_THROUGH.includes(verdict) : verdict === group);

function nextAction(state: string, step: PipelineStepView | undefined): string | null {
  const isPlan = step?.kind === "plan", question = step?.attention;
  if (step?.unconfirmedSince) return `Orca status unconfirmed since ${step.unconfirmedSince}. Inspect before retrying.`;
  if (state === "tampered") return "Inspect HEAD and local changes before retrying.";
  if (isPlan && question === "reviewer_question") return "Read Oracle's question in the round. Answer it in the plan or with --note, then run owlgate oracle plan on the same file again.";
  if (isPlan && question) return "Oracle's answer was not usable. Run owlgate oracle plan on the same file again. The plan does not need an edit.";
  if (state === "error" || question === "invalid_conclusion") return "Inspect the failed round before retrying.";
  if (state === "human") return ownerAction(step);
  if (state === "no_change") return `Stopped: ${step?.summary ?? "no reason recorded"} Look again when: ${step?.revisitWhen ?? "not recorded"}`;
  if (state === "blocked") return isPlan ? "Revise the plan and rerun Oracle." : "Resolve the blockers before another review.";
  return null;
}

function ownerAction(step: PipelineStepView | undefined): string {
  if (step?.attention === "reviewer_question") return "If a question is pending, answer in the reviewer terminal. Rerun the original owlgate review command as soon as the reviewer finishes. Keep any --base or --pr option.";
  if (step?.risk?.reviewBlocking && step.risk.matches.length > 0) return `L2 human review required: ${formatRiskMatchesInline(step.risk.matches)}`;
  if (step?.kind === "plan" && step.conclusion === "CONFIRM") return "Confirm the plan in the original conversation.";
  return step?.kind === "plan" && step.conclusion === "ASK_OWNER" ? "Review the options and decide in the original conversation." : "Review the request in Orca.";
}
