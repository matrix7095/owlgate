import { normalizeWorktreePathKey } from "../path-key.js";
import { blockerTotals, isOpen, resolveBlockerCounts } from "./blockers.js";
import type { FindingView, PipelineStepView, WorktreePipelineView } from "./types.js";

/** A smaller copy of the timelines, for a panel that reads them from another host. */
export const COMPACT_MAX_PIPELINES = 20;
export const COMPACT_MAX_PIPELINES_BYTES = 180_000;
const MAX_STEPS = 16, MAX_TEXT_CHARS = 400;
export interface CompactPipelinesOptions {
  readonly activeRepoRoot?: string | null; readonly maxPipelines?: number; readonly maxStepsPerPipeline?: number; readonly maxTextChars?: number;
  /** Zero or less means no limit. */
  readonly maxJsonBytes?: number;
}

/** Keeps the latest ones, and every one that is running, needs a person or belongs to the open project. */
export function selectCompactPipelines(pipelines: readonly WorktreePipelineView[], { maxPipelines = COMPACT_MAX_PIPELINES, activeRepoRoot }: CompactPipelinesOptions = {}): readonly WorktreePipelineView[] {
  if (pipelines.length <= maxPipelines) return pipelines;
  const active = normalizeWorktreePathKey(activeRepoRoot);
  return keepFirst(pipelines, maxPipelines, ({ state, worktreePath, repo }) => {
    if (state === "running" || state === "human") return true;
    const worktree = normalizeWorktreePathKey(worktreePath);
    return active !== "" && (worktree === active || normalizeWorktreePathKey(repo) === active || worktree.startsWith(`${active}/`));
  });
}

/** Keeps `max` entries in their order. The pinned ones stay even if they are more than that. */
function keepFirst<T>(list: readonly T[], max: number, isPinned: (item: T) => boolean): readonly T[] {
  if (list.length <= max) return list;
  const pinned = new Set(list.filter(isPinned)), kept = new Set([...pinned, ...list.filter((item) => !pinned.has(item)).slice(0, Math.max(0, max - pinned.size))]);
  return list.filter((item) => kept.has(item));
}

interface Trim {
  readonly maxSteps?: number; readonly maxText?: number;
  /** `current`: the open ones and those that a kept step names. `named`: only the latter, once steps are left out. */
  readonly findings: "current" | "named" | "none";
  /** Leaves out the parts of a finding that only its details show. */
  readonly briefly?: boolean;
}

function trimPipeline(p: WorktreePipelineView, trim: Trim): WorktreePipelineView {
  const { maxSteps, maxText, findings: mode, briefly } = trim, kept = maxSteps === undefined ? p.steps : keepFirst(p.steps, maxSteps, (s) => s.verdict === "running" || s.verdict === "human");
  const steps = maxText === undefined ? kept : kept.map((s) => trimStep(s, maxText)), named = new Set(kept.flatMap(namedFindings)), isNamed = (f: FindingView) => named.has(`${f.caseId}:${f.id}`);
  // The totals must not change with the findings that they were counted from.
  const isCounted = typeof p.totals.blockers === "number" || mode === "current" || (mode === "named" && maxSteps === undefined);
  const base = isCounted ? p : { ...p, totals: { ...p.totals, ...blockerTotals(resolveBlockerCounts(p.totals, p.findings, p.steps)) } };
  if (mode === "none") return { ...base, steps, findings: [] };
  const findings = mode === "current" ? p.findings.filter((f) => isOpen(f) || isNamed(f)) : kept.length < p.steps.length ? p.findings.filter(isNamed) : p.findings;
  return { ...base, steps, findings: findings.map((f) => trimFinding(f, maxText, briefly)) };
}

function namedFindings({ caseId, raised, resolved, remaining = [], targetCaseId, ruledFindingIds = [] }: PipelineStepView): readonly string[] {
  return [...raised, ...resolved, ...remaining, ...ruledFindingIds].map((id) => `${caseId}:${id}`).concat(targetCaseId ? ruledFindingIds.map((id) => `${targetCaseId}:${id}`) : []);
}

function shorten<T extends string | null | undefined>(text: T, max: number | undefined): T | string {
  return !text || max === undefined || text.length <= max ? text : `${text.slice(0, Math.max(1, max - 1))}…`;
}

function trimStep(s: PipelineStepView, max: number): PipelineStepView {
  const { risk, rulings, trigger, ownerQuestion: asked } = s, short = (text: string) => shorten(text, max);
  return {
    ...s, summary: shorten(s.summary, max), trigger: { ...trigger, reason: short(trigger.reason) }, ...(rulings ? { rulings: rulings.map((r) => ({ ...r, reason: short(r.reason) })) } : {}),
    ...(asked ? { ownerQuestion: { ...asked, ifNoDecision: shorten(asked.ifNoDecision, max), options: asked.options.map((o) => ({ ...o, label: short(o.label), tradeoffs: short(o.tradeoffs) })) } } : {}),
    ...(risk ? { risk: { ...risk, reasons: risk.reasons.map(short), matches: risk.matches.map((m) => ({ ...m, reason: short(m.reason) })) } } : {}),
  };
}

function trimFinding(f: FindingView, max: number | undefined, briefly = false): FindingView {
  const detail = (text: string | null) => (briefly ? null : shorten(text, max)), { evidence, repro } = f;
  return {
    ...f, claim: shorten(f.claim, max), acceptanceCriteria: detail(f.acceptanceCriteria), ...(evidence !== undefined ? { evidence: detail(evidence) } : {}), ...(repro !== undefined ? { repro: detail(repro) } : {}),
    dispute: shorten(f.dispute, max), rulingReason: shorten(f.rulingReason, max),
  };
}

/** Steps of trimming until the text fits: first the timelines that nobody waits for, then the ones that are not selected, then all. */
type Reach = "quiet" | "others" | "all";
const STAGES: readonly (readonly [Reach, Trim])[] = [
  ["quiet", { findings: "named", briefly: true }], ["quiet", { maxSteps: 6, maxText: 160, findings: "named", briefly: true }], ["quiet", { maxSteps: 3, maxText: 160, findings: "none" }],
  ["others", { maxSteps: 6, maxText: 160, findings: "named", briefly: true }], ["others", { maxSteps: 6, maxText: 120, findings: "named", briefly: true }], ["others", { maxSteps: 3, maxText: 120, findings: "none" }],
  ["all", { maxSteps: 8, maxText: 160, findings: "named", briefly: true }], ["all", { maxSteps: 8, maxText: 120, findings: "named", briefly: true }], ["all", { maxSteps: 4, maxText: 120, findings: "none" }],
];

export function compactWorktreePipelines(pipelines: readonly WorktreePipelineView[], options: CompactPipelinesOptions = {}): readonly WorktreePipelineView[] {
  const { maxStepsPerPipeline = MAX_STEPS, maxTextChars = MAX_TEXT_CHARS, maxJsonBytes = COMPACT_MAX_PIPELINES_BYTES } = options, active = normalizeWorktreePathKey(options.activeRepoRoot);
  const fits = (list: readonly WorktreePipelineView[]) => maxJsonBytes <= 0 || new TextEncoder().encode(JSON.stringify(list)).length <= maxJsonBytes;
  const isIn: Readonly<Record<Reach, (p: WorktreePipelineView) => boolean>> = {
    all: () => true, others: (p) => !active || normalizeWorktreePathKey(p.worktreePath) !== active, quiet: (p) => isIn.others(p) && p.state !== "running" && p.state !== "human" && p.state !== "blocked",
  };
  let current = selectCompactPipelines(pipelines, options).map((p) => trimPipeline(p, { maxSteps: maxStepsPerPipeline, maxText: maxTextChars, findings: "current" }));
  for (const [reach, { maxSteps, maxText, ...trim }] of STAGES) {
    if (fits(current)) break;
    const limits = maxSteps === undefined || maxText === undefined ? {} : { maxSteps: Math.min(maxStepsPerPipeline, maxSteps), maxText: Math.min(maxTextChars, maxText) };
    current = current.map((p) => (isIn[reach](p) ? trimPipeline(p, { ...trim, ...limits }) : p));
  }
  return current;
}
