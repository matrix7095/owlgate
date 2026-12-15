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
export const COMPACT_MAX_PIPELINES_BYTES = 180_000;
const COMPACT_MAX_STEPS = 16, COMPACT_MAX_TEXT_CHARS = 400;
const truncateCompactText = (text: string | null, maxChars = COMPACT_MAX_TEXT_CHARS): string | null =>
  text === null || text.length <= maxChars ? text : `${text.slice(0, Math.max(1, maxChars - 1))}…`;

const compactStepRisk = (
  risk: PipelineStepView["risk"],
  maxText: number,
): PipelineStepView["risk"] => {
  if (!risk) return undefined;
  return {
    ...risk,
    reasons: risk.reasons.map((r) => truncateCompactText(r, maxText) ?? ""),
    matches: risk.matches.map((m) => ({ ...m, reason: truncateCompactText(m.reason, maxText) ?? "" })),
  };
};

function utf8ByteLen(text: string): number {
  let bytes = 0;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code <= 0x7f) bytes += 1;
    else if (code <= 0x7ff) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) { bytes += 4; i += 1; } else bytes += 3;
    } else bytes += 3;
  }
  return bytes;
}

export interface CompactPipelinesOptions {
  readonly activeRepoRoot?: string | null;
  readonly maxPipelines?: number;
  readonly maxStepsPerPipeline?: number;
  readonly maxTextChars?: number;
  readonly maxJsonBytes?: number;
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

function materializePipelineTotals(p: WorktreePipelineView): WorktreePipelineView {
  if (typeof p.totals.blockers === "number") return p;
  const bc = resolveBlockerCounts(p.totals, p.findings, p.steps);
  return {
    ...p,
    totals: {
      ...p.totals,
      blockers: bc.blockers,
      blockersResolved: bc.resolved,
      blockersOpen: bc.open,
      advisories: bc.advisories,
    },
  };
}

function trimPipelineDetail(
  pipeline: WorktreePipelineView,
  opts: { readonly maxSteps?: number; readonly maxText?: number; readonly stripSecondary?: boolean; readonly dropFindings?: boolean },
): WorktreePipelineView {
  const base = opts.maxSteps !== undefined || opts.dropFindings ? materializePipelineTotals(pipeline) : pipeline;
  let keptSteps = base.steps;
  if (opts.maxSteps !== undefined && keptSteps.length > opts.maxSteps) {
    const urgent = keptSteps.filter((s) => s.verdict === "running" || s.verdict === "human"), urgentSet = new Set(urgent);
    const nonUrgent = keptSteps.filter((s) => !urgentSet.has(s));
    const selected = new Set<PipelineStepView>([...urgent, ...nonUrgent.slice(0, Math.max(0, opts.maxSteps - urgent.length))]);
    keptSteps = keptSteps.filter((s) => selected.has(s));
  }
  const refs = new Set<string>();
  const steps = keptSteps.map((s) => {
    for (const id of s.raised) refs.add(`${s.caseId}:${id}`);
    for (const id of s.resolved) refs.add(`${s.caseId}:${id}`);
    for (const id of s.remaining ?? []) refs.add(`${s.caseId}:${id}`);
    if (s.ruledFindingIds) {
      const targetCase = s.targetCaseId ?? s.caseId;
      for (const id of s.ruledFindingIds) { refs.add(`${targetCase}:${id}`); refs.add(`${s.caseId}:${id}`); }
    }
    if (opts.maxText === undefined) return s;
    const trimmedReason = truncateCompactText(s.trigger.reason, opts.maxText) ?? "";
    const risk = compactStepRisk(s.risk, opts.maxText);
    return {
      ...s,
      summary: truncateCompactText(s.summary, opts.maxText),
      trigger: trimmedReason === s.trigger.reason ? s.trigger : { ...s.trigger, reason: trimmedReason },
      ...(s.rulings ? { rulings: s.rulings.map((r) => ({ ...r, reason: truncateCompactText(r.reason, opts.maxText!) ?? "" })) } : {}),
      ...(risk ? { risk } : {}),
    };
  });
  if (opts.dropFindings) return { ...base, steps, findings: [] };
  const stepsDropped = keptSteps.length < base.steps.length;
  const keptFindings = stepsDropped
    ? base.findings.filter((f) => Boolean(f.caseId && refs.has(`${f.caseId}:${f.id}`)) || refs.has(`:${f.id}`))
    : base.findings;
  const findings = keptFindings.map((f) => ({
    ...f,
    claim: opts.maxText !== undefined ? (truncateCompactText(f.claim, opts.maxText) ?? f.claim) : f.claim,
    acceptanceCriteria: opts.stripSecondary ? null : (opts.maxText !== undefined ? truncateCompactText(f.acceptanceCriteria, opts.maxText) : f.acceptanceCriteria),
    ...(f.evidence !== undefined ? { evidence: opts.stripSecondary ? null : (opts.maxText !== undefined ? truncateCompactText(f.evidence ?? null, opts.maxText) : f.evidence) } : {}),
    ...(f.repro !== undefined ? { repro: opts.stripSecondary ? null : (opts.maxText !== undefined ? truncateCompactText(f.repro ?? null, opts.maxText) : f.repro) } : {}),
    dispute: opts.maxText !== undefined ? truncateCompactText(f.dispute, opts.maxText) : f.dispute,
    rulingReason: opts.maxText !== undefined ? truncateCompactText(f.rulingReason, opts.maxText) : f.rulingReason,
  }));
  return { ...base, steps, findings };
}

export function compactWorktreePipelines(pipelines: readonly WorktreePipelineView[], options: CompactPipelinesOptions = {}): readonly WorktreePipelineView[] {
  const maxSteps = options.maxStepsPerPipeline ?? COMPACT_MAX_STEPS;
  const maxText = options.maxTextChars ?? COMPACT_MAX_TEXT_CHARS;
  const compacted = selectCompactPipelines(pipelines, options).map((p) => {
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
      const risk = compactStepRisk(s.risk, maxText);
      return {
        ...s, summary: truncateCompactText(s.summary, maxText),
        trigger: trimmedReason === s.trigger.reason ? s.trigger : { ...s.trigger, reason: trimmedReason },
        ...(s.rulings ? { rulings: s.rulings.map((r) => ({ ...r, reason: truncateCompactText(r.reason, maxText) ?? "" })) } : {}),
        ...(risk ? { risk } : {}),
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
  const maxJsonBytes = options.maxJsonBytes ?? COMPACT_MAX_PIPELINES_BYTES;
  if (maxJsonBytes <= 0 || utf8ByteLen(JSON.stringify(compacted)) <= maxJsonBytes) return compacted;

  const activeNorm = options.activeRepoRoot ? normalizeWorktreePathKey(options.activeRepoRoot) : "";
  const isSelectedWorktree = (p: WorktreePipelineView): boolean =>
    Boolean(activeNorm && normalizeWorktreePathKey(p.worktreePath) === activeNorm);
  const isUrgent = (p: WorktreePipelineView): boolean => p.state === "running" || p.state === "human" || p.state === "blocked";
  const isHistorical = (p: WorktreePipelineView): boolean => !isSelectedWorktree(p) && !isUrgent(p);
  const tightText = Math.min(maxText, 160);
  const compactText = Math.min(maxText, 120);
  const stages: Array<(list: readonly WorktreePipelineView[]) => readonly WorktreePipelineView[]> = [
    (list) => list.map((p) => (isHistorical(p) ? trimPipelineDetail(p, { stripSecondary: true }) : p)),
    (list) => list.map((p) => (isHistorical(p) ? trimPipelineDetail(p, { maxSteps: Math.min(maxSteps, 6), maxText: tightText, stripSecondary: true }) : p)),
    (list) => list.map((p) => (isHistorical(p) ? trimPipelineDetail(p, { maxSteps: Math.min(maxSteps, 3), maxText: tightText, dropFindings: true }) : p)),
    (list) => list.map((p) => (!isSelectedWorktree(p) ? trimPipelineDetail(p, { maxSteps: Math.min(maxSteps, 6), maxText: tightText, stripSecondary: true }) : p)),
    (list) => list.map((p) => (!isSelectedWorktree(p) ? trimPipelineDetail(p, { maxSteps: Math.min(maxSteps, 6), maxText: compactText, stripSecondary: true }) : p)),
    (list) => list.map((p) => (!isSelectedWorktree(p) ? trimPipelineDetail(p, { maxSteps: Math.min(maxSteps, 3), maxText: compactText, dropFindings: true }) : p)),
    (list) => list.map((p) => trimPipelineDetail(p, { maxSteps: Math.min(maxSteps, 8), maxText: tightText, stripSecondary: true })),
    (list) => list.map((p) => trimPipelineDetail(p, { maxSteps: Math.min(maxSteps, 8), maxText: compactText, stripSecondary: true })),
    (list) => list.map((p) => trimPipelineDetail(p, { maxSteps: Math.min(maxSteps, 4), maxText: compactText, dropFindings: true })),
  ];
  let current: readonly WorktreePipelineView[] = compacted;
  for (const applyStage of stages) {
    current = applyStage(current);
    if (utf8ByteLen(JSON.stringify(current)) <= maxJsonBytes) return current;
  }
  return current;
}
