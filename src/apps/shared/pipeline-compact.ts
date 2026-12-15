import type { FindingView, PipelineStepView, PipelineTotals, WorktreePipelineView } from "./pipeline-view.js";

/** Browser-safe pure path-key normalizer (zero `node:*` imports so Orca panel sandbox can import `pipeline-view.ts`). */
export function normalizeWorktreePathKey(p: string | null | undefined): string {
  if (typeof p !== "string") return "";
  let s = p.trim().replace(/\\/g, "/");
  if (!s) return "";
  if (/^\/\/\?\/UNC\//i.test(s)) s = `//${s.slice(8)}`;
  else if (/^\/\/\?\/[A-Za-z]:/.test(s)) s = s.slice(4);
  if (/^\/+$/.test(s)) return "/";
  const isUnc = s.startsWith("//");
  s = isUnc ? `//${s.slice(2).replace(/\/+/g, "/")}` : s.replace(/\/+/g, "/");
  if (/^[A-Za-z]:\/+$/.test(s)) return `${s[0]!.toLowerCase()}:/`;
  if (s !== "//") s = s.replace(/\/+$/, "");
  return /^[A-Za-z]:(\/|$)/.test(s) || isUnc ? s.toLowerCase() : s;
}

export interface BlockerFindingCounts {
  readonly blockers: number; readonly resolved: number; readonly open: number; readonly advisories: number;
}

function estimateLegacyBlockerCountsFromFindings(findings: readonly FindingView[], steps?: readonly PipelineStepView[]): BlockerFindingCounts {
  const approvedPlanCases = new Set((steps ?? []).filter((s) => s.kind === "plan" && s.verdict === "approve").map((s) => s.caseId));
  let blockers = 0, resolved = 0, open = 0, advisories = 0;
  for (const f of findings) {
    const isSoftLandedPlanNote = f.status === "open" && Boolean(f.caseId && approvedPlanCases.has(f.caseId));
    if (f.severity === "blocker" && !isSoftLandedPlanNote) {
      blockers += 1;
      if (f.status === "resolved" || f.status === "overruled") resolved += 1;
      else if (f.status === "open" || f.status === "upheld") open += 1;
    } else advisories += 1;
  }
  return { blockers, resolved, open, advisories };
}

export function resolveBlockerCounts(totals: PipelineTotals, findings?: readonly FindingView[], steps?: readonly PipelineStepView[]): BlockerFindingCounts {
  if (typeof totals.blockers === "number") {
    return { blockers: totals.blockers, resolved: totals.blockersResolved ?? 0, open: totals.blockersOpen ?? 0, advisories: totals.advisories ?? 0 };
  }
  if (findings && findings.length > 0) return estimateLegacyBlockerCountsFromFindings(findings, steps);
  return { blockers: totals.findings, resolved: totals.resolved, open: totals.open, advisories: 0 };
}

export const COMPACT_MAX_PIPELINES = 20;
const COMPACT_MAX_STEPS = 16, COMPACT_MAX_TEXT_CHARS = 400;
const truncateCompactText = (text: string | null, maxChars = COMPACT_MAX_TEXT_CHARS): string | null =>
  text === null || text.length <= maxChars ? text : `${text.slice(0, Math.max(1, maxChars - 1))}…`;

export interface CompactPipelinesOptions {
  readonly activeRepoRoot?: string | null;
  readonly maxPipelines?: number;
  readonly maxStepsPerPipeline?: number;
  readonly maxTextChars?: number;
}

export function selectCompactPipelines(pipelines: readonly WorktreePipelineView[], options: CompactPipelinesOptions = {}): readonly WorktreePipelineView[] {
  const maxPipelines = options.maxPipelines ?? COMPACT_MAX_PIPELINES;
  if (pipelines.length <= maxPipelines) return pipelines;
  const activeNorm = options.activeRepoRoot ? normalizeWorktreePathKey(options.activeRepoRoot) : "";
  const isPinned = (p: WorktreePipelineView): boolean => {
    if (p.state === "running" || p.state === "human") return true;
    if (!activeNorm) return false;
    const wtNorm = normalizeWorktreePathKey(p.worktreePath), repoNorm = normalizeWorktreePathKey(p.repo);
    return wtNorm === activeNorm || repoNorm === activeNorm || wtNorm.startsWith(`${activeNorm}/`);
  };
  const pinned: WorktreePipelineView[] = [], rest: WorktreePipelineView[] = [];
  for (const p of pipelines) (isPinned(p) ? pinned : rest).push(p);
  const selectedSet = new Set<WorktreePipelineView>([...pinned, ...rest.slice(0, Math.max(0, maxPipelines - pinned.length))]);
  return pipelines.filter((p) => selectedSet.has(p));
}

export function compactWorktreePipelines(pipelines: readonly WorktreePipelineView[], options: CompactPipelinesOptions = {}): readonly WorktreePipelineView[] {
  const maxSteps = options.maxStepsPerPipeline ?? COMPACT_MAX_STEPS;
  const maxText = options.maxTextChars ?? COMPACT_MAX_TEXT_CHARS;
  return selectCompactPipelines(pipelines, options).map((p) => {
    let keptSteps: readonly PipelineStepView[];
    if (p.steps.length <= maxSteps) keptSteps = p.steps;
    else {
      const urgent = p.steps.filter((s) => s.verdict === "running" || s.verdict === "human"), urgentSet = new Set(urgent);
      const nonUrgent = p.steps.filter((s) => !urgentSet.has(s));
      const selected = new Set<PipelineStepView>([...urgent, ...nonUrgent.slice(0, Math.max(0, maxSteps - urgent.length))]);
      keptSteps = p.steps.filter((s) => selected.has(s));
    }
    const referencedFindingIds = new Set<string>();
    const compactSteps = keptSteps.map((s) => {
      for (const id of s.raised) referencedFindingIds.add(`${s.caseId}:${id}`);
      for (const id of s.resolved) referencedFindingIds.add(`${s.caseId}:${id}`);
      for (const id of s.remaining ?? []) referencedFindingIds.add(`${s.caseId}:${id}`);
      if (s.ruledFindingIds) {
        const targetCase = s.targetCaseId ?? s.caseId;
        for (const id of s.ruledFindingIds) { referencedFindingIds.add(`${targetCase}:${id}`); referencedFindingIds.add(`${s.caseId}:${id}`); }
      }
      const trimmedReason = truncateCompactText(s.trigger.reason, maxText) ?? "";
      return {
        ...s, summary: truncateCompactText(s.summary, maxText),
        trigger: trimmedReason === s.trigger.reason ? s.trigger : { ...s.trigger, reason: trimmedReason },
        ...(s.rulings ? { rulings: s.rulings.map((r) => ({ ...r, reason: truncateCompactText(r.reason, maxText) ?? "" })) } : {}),
      };
    });
    const compactFindings = p.findings
      .filter((f) => f.status === "open" || f.status === "upheld" || Boolean(f.caseId && referencedFindingIds.has(`${f.caseId}:${f.id}`)) || referencedFindingIds.has(`:${f.id}`))
      .map((f) => ({
        ...f, claim: truncateCompactText(f.claim, maxText) ?? f.claim,
        acceptanceCriteria: truncateCompactText(f.acceptanceCriteria, maxText),
        ...(f.evidence !== undefined ? { evidence: truncateCompactText(f.evidence ?? null, maxText) } : {}),
        ...(f.repro !== undefined ? { repro: truncateCompactText(f.repro ?? null, maxText) } : {}),
        dispute: truncateCompactText(f.dispute, maxText), rulingReason: truncateCompactText(f.rulingReason, maxText),
      }));
    return { ...p, steps: compactSteps, findings: compactFindings };
  });
}
