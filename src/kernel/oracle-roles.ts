import { hasOwnerQuestionFields, ownerQuestionExample, validateOwnerQuestion } from "./owner-question.js";
import { validateOracleConclusion, type OracleConclusion, type OraclePlanFinding } from "../contracts/index.js";
import type { FindingSeverity } from "../ports/store.js";
import { assertNever } from "./assert-never.js";
import { isPlainObject } from "./utils.js";

export type OracleValidationContext = { readonly kind: "plan" } | { readonly kind: "decide"; readonly validOptionIds: readonly string[] } | { readonly kind: "arbitrate"; readonly openFindingIds: readonly string[] };
export type OracleConclusionCheckResult = { readonly ok: true; readonly conclusion: OracleConclusion } | { readonly ok: false; readonly errors: readonly string[] };
export interface PriorPlanFindingContext { readonly id: string; readonly severity: FindingSeverity; readonly section: string | null; readonly claim: string; readonly acceptanceCriteria?: string | null; }
export interface PlanSection { readonly level: number; readonly heading: string; readonly normalizedHeading: string; readonly pathKey: string; readonly body: string; }
export interface PlanSectionDiff { readonly changedHeadingKeys: ReadonlySet<string>; readonly unchangedHeadingKeys: ReadonlySet<string>; readonly changedSectionNames: readonly string[]; readonly hasChanges: boolean; readonly hasStructuredHeadings: boolean; readonly diffMarkdown: string; }
export type PlanConvergenceDowngradeReason = "promoted_non_blocker" | "no_plan_diff" | "untouched_section";
export interface PlanDowngradedFindingNote { readonly id: string; readonly reason: PlanConvergenceDowngradeReason; }
export interface PlanConvergenceFreezeInput { readonly round: number; readonly planDiff: PlanSectionDiff | null; readonly priorOpenBlockers: readonly PriorPlanFindingContext[]; readonly priorNonBlockers: readonly PriorPlanFindingContext[]; readonly reservedFindingIds?: ReadonlySet<string>; }
export interface PlanConvergenceFreezeResult { readonly conclusion: OracleConclusion; readonly downgraded: readonly PlanDowngradedFindingNote[]; readonly rekeyedIds: readonly { readonly from: string; readonly to: string }[]; }
export interface OraclePlanSpecInput {
  readonly template: string; readonly caseId: string; readonly round?: number; readonly planMaxRounds?: number;
  readonly planPath: string; readonly planHash: string; readonly repo: string; readonly branch: string; readonly conclusionPath: string;
  readonly priorFindings?: readonly PriorPlanFindingContext[]; readonly reservedFindingIds?: readonly string[];
  readonly planDiff?: PlanSectionDiff | null; readonly authorNote?: string | null; readonly rubricsSection?: string | null; readonly retryErrors?: readonly string[];
}
export interface DecisionOptionInput { readonly id: string; readonly label?: string; readonly description?: string; }
export interface OracleDecideSpecInput { readonly template: string; readonly caseId: string; readonly question: string; readonly context?: string; readonly baseSha?: string | null; readonly options: readonly DecisionOptionInput[]; readonly conclusionPath: string; readonly rubricsSection?: string | null; readonly retryErrors?: readonly string[]; }
export interface ArbitrationFindingContext { readonly id: string; readonly severity: FindingSeverity; readonly file: string | null; readonly line: number | null; readonly claim: string; readonly dispute: string | null; }
export interface OracleArbitrateSpecInput { readonly template: string; readonly oracleCaseId: string; readonly reviewCaseId: string; readonly baseSha: string | null; readonly headSha: string | null; readonly findings: readonly ArbitrationFindingContext[]; readonly diffExcerpt: string | null; readonly conclusionPath: string; readonly retryErrors?: readonly string[]; }

const PLAN_DOWNGRADE_REASON_TEXT: Readonly<Record<PlanConvergenceDowngradeReason, string>> = {
  promoted_non_blocker: "prior non-blocker cannot escalate to blocker on plan re-review",
  no_plan_diff: "no plan edits since prior round",
  untouched_section: "section untouched in plan diff",
};

export const formatFindingLoc = (file: string | null, line: number | null): string => file ? (line ? `${file}:${line}` : file) : "general";

export function hydrateBlockerAcceptanceCriteria(raw: unknown, priorOpenBlockers: readonly { readonly id: string; readonly acceptanceCriteria?: string | null }[]): unknown {
  if (!isPlainObject(raw) || priorOpenBlockers.length === 0) return raw;
  const rawFindings = raw["findings"];
  if (!Array.isArray(rawFindings)) return raw;
  const priorById = new Map(priorOpenBlockers.map((b) => [b.id, b]));
  let changed = false;
  const nextFindings = rawFindings.map((item: unknown) => {
    if (!isPlainObject(item)) return item;
    if (item["severity"] !== "blocker" || (typeof item["acceptance_criteria"] === "string" && item["acceptance_criteria"].trim())) return item;
    const matched = (typeof item["prior_id"] === "string" ? priorById.get(item["prior_id"]) : undefined) ?? (typeof item["id"] === "string" ? priorById.get(item["id"]) : undefined);
    if (!matched?.acceptanceCriteria?.trim()) return item;
    changed = true;
    return { ...item, acceptance_criteria: matched.acceptanceCriteria };
  });
  return changed ? { ...raw, findings: nextFindings } : raw;
}

export function validateBlockerVerdictConsistency(
  errors: string[], verdict: string, fieldName: "verdict" | "result", blockLabel: string, passLabel: string,
  findings: readonly { readonly id: string; readonly severity: string; readonly acceptance_criteria?: string | null }[],
  opts: { readonly checkDuplicateIds?: boolean; readonly conclusionLabel?: string; readonly criteriaSuffix?: string } = {},
): void {
  const hasBlocker = findings.some((f) => f.severity === "blocker");
  if (verdict === blockLabel && !hasBlocker) errors.push(`${fieldName} is "${blockLabel}" but no finding has severity "blocker"; findings with only major/minor must return "${passLabel}"`);
  if (verdict === passLabel && hasBlocker) errors.push(`${fieldName} is "${passLabel}" but findings contain severity "blocker"; blocker findings must return "${blockLabel}"`);
  const seen = opts.checkDuplicateIds ? new Set<string>() : null;
  const label = opts.conclusionLabel ?? "plan conclusion";
  for (const f of findings) {
    if (seen) { if (seen.has(f.id)) errors.push(`duplicate finding id "${f.id}" in ${label}; every finding must have a unique "id"`); else seen.add(f.id); }
    if (f.severity === "blocker" && (typeof f.acceptance_criteria !== "string" || !f.acceptance_criteria.trim())) {
      errors.push(`finding "${f.id}" has severity "blocker" and must include non-empty "acceptance_criteria"${opts.criteriaSuffix ?? ""}`);
    }
  }
}

export function allocateFreshId(baseId: string, round: number, usedIds: Set<string>): string {
  const first = `${baseId}-r${round}`;
  let next = first;
  for (let seq = 2; usedIds.has(next); seq += 1) next = `${first}-${seq}`;
  usedIds.add(next);
  return next;
}

export function restoreUnresolvedBlockers<TFinding extends { readonly id: string; readonly severity: string; readonly prior_id?: string | null }, TPrior extends { readonly id: string; readonly severity: string }>(
  findings: readonly TFinding[], priorBlockers: readonly TPrior[], resolvedIds: ReadonlySet<string>, overruledIds: ReadonlySet<string> | null,
  shouldRestore: boolean, matchByPriorId: boolean, buildFinding: (prior: TPrior) => TFinding,
): TFinding[] {
  const effective = [...findings];
  if (!shouldRestore || effective.some((f) => f.severity === "blocker")) return effective;
  const keptIds = new Set(effective.filter((f) => f.severity === "blocker").map((f) => f.id));
  const keptPrior = matchByPriorId ? new Set(effective.filter((f) => f.severity === "blocker" && f.prior_id).map((f) => f.prior_id!)) : null;
  const missing = priorBlockers.filter((b) => b.severity === "blocker" && !overruledIds?.has(b.id) && !resolvedIds.has(b.id) && !keptIds.has(b.id) && !keptPrior?.has(b.id));
  if (missing.length === 0) return effective;
  const missingIds = new Set(missing.map((b) => b.id));
  return [...effective.filter((f) => !missingIds.has(f.id)), ...missing.map(buildFinding)];
}

export function runConvergenceFreezeCore<
  TFinding extends { readonly id: string; readonly severity: string; readonly claim: string; readonly prior_id?: string | null },
  TPrior extends { readonly id: string; readonly severity: string; readonly claim: string },
  TReason extends string,
>(opts: {
  readonly round: number; readonly findings: readonly TFinding[]; readonly activePriorBlockerIds: ReadonlySet<string>;
  readonly priorNonBlockers: readonly TPrior[]; readonly reservedIds: ReadonlySet<string>;
  readonly classifyPromoted: (finding: TFinding, prior: TPrior) => TReason | null; readonly classifyNew: (finding: TFinding) => TReason | null;
  readonly applyDowngrade: (finding: TFinding, reason: TReason) => TFinding; readonly withId: (finding: TFinding, id: string) => TFinding;
}): { readonly nextFindings: TFinding[]; readonly downgraded: readonly { readonly id: string; readonly reason: TReason }[]; readonly rekeyedIds: readonly { readonly from: string; readonly to: string }[] } {
  const priorNbById = new Map(opts.priorNonBlockers.map((nb) => [nb.id, nb])), usedIds = new Set<string>([...opts.reservedIds, ...opts.findings.map((f) => f.id)]);
  const downgraded: { readonly id: string; readonly reason: TReason }[] = [], rekeyedIds: { readonly from: string; readonly to: string }[] = [], nextFindings: TFinding[] = [];
  const rekey = (f: TFinding): TFinding => { const id = allocateFreshId(f.id, opts.round, usedIds); rekeyedIds.push({ from: f.id, to: id }); return opts.withId(f, id); };
  for (let f of opts.findings) {
    if (opts.activePriorBlockerIds.has(f.id) || (Boolean(f.prior_id) && opts.activePriorBlockerIds.has(f.prior_id!))) { nextFindings.push(f); continue; }
    const byId = priorNbById.get(f.id);
    const matchedNb = (f.prior_id ? priorNbById.get(f.prior_id) : undefined) ?? (byId && f.claim.trim().toLowerCase() === byId.claim.trim().toLowerCase() ? byId : undefined);
    if (f.severity !== "blocker") { if (!matchedNb && opts.reservedIds.has(f.id) && f.prior_id !== f.id) f = rekey(f); nextFindings.push(f); continue; }
    let reason: TReason | null;
    if (matchedNb) { reason = opts.classifyPromoted(f, matchedNb); if (reason === null && opts.reservedIds.has(f.id)) f = rekey(f); }
    else { if (opts.reservedIds.has(f.id) && f.prior_id !== f.id) f = rekey(f); reason = opts.classifyNew(f); }
    if (reason) { downgraded.push({ id: f.id, reason }); nextFindings.push(opts.applyDowngrade(f, reason)); } else nextFindings.push(f);
  }
  return { nextFindings, downgraded, rekeyedIds };
}

export const appendSpecMetaHeader = (template: string, heading: string, meta: readonly string[]): string[] => [template.trim(), "", "---", "", heading, ...meta];
export const appendRetryErrorsSection = (lines: string[], retryErrors: readonly string[] | undefined, heading = "## Previous Format Errors (Fix and Re-Write)"): void => {
  if (retryErrors?.length) lines.push("", heading, ...retryErrors.map((err) => `- ${err}`));
};
export const appendJsonFormatSection = (lines: string[], intro: string, schemaExample: unknown, rulesLine?: string): void => {
  lines.push("", "## Required Conclusion JSON Format", intro, "```json", JSON.stringify(schemaExample, null, 2), "```", ...(rulesLine ? ["", rulesLine] : []));
};
export const appendUntrustedBlock = (lines: string[], heading: string, tag: string, body: string, fence?: string): void => {
  lines.push("", heading, `<<<UNTRUSTED_${tag}>>>`, ...(fence ? [`\`\`\`${fence}`, body, "```"] : [body]), `<<<END_UNTRUSTED_${tag}>>>`);
};
export const hydratePriorPlanBlockerAcceptanceCriteria: (raw: unknown, priorOpenBlockers: readonly PriorPlanFindingContext[]) => unknown = hydrateBlockerAcceptanceCriteria;

export function validateOracleConclusionSemantics(raw: unknown, context: OracleValidationContext): OracleConclusionCheckResult {
  const checked = validateOracleConclusion(raw);
  if (!checked.ok) return { ok: false, errors: checked.issues.map((i) => `${i.path}: ${i.message}`) };
  const c = checked.value, errors: string[] = [];
  if (c.kind !== context.kind) errors.push(`kind mismatch: expected "${context.kind}", got "${c.kind}"`);
  switch (context.kind) {
    case "plan":
      if (c.result === "ASK_OWNER") { validateOwnerQuestion(errors, c, null, true); validateBlockerVerdictConsistency(errors, c.result, "result", "REVISE", "APPROVE", c.findings ?? [], { checkDuplicateIds: true }); }
      else if (c.result !== "APPROVE" && c.result !== "REVISE") errors.push(`plan oracle must return "APPROVE", "REVISE" or "ASK_OWNER", got "${c.result}"`);
      else if (c.findings !== undefined) validateBlockerVerdictConsistency(errors, c.result, "result", "REVISE", "APPROVE", c.findings, { checkDuplicateIds: true });
      else if (c.result === "REVISE") errors.push('plan "REVISE" must include structured "findings" array with at least one severity "blocker" and non-empty "acceptance_criteria"');
      break;
    case "decide":
      if (c.result !== "DECIDE" && c.result !== "ESCALATE_HUMAN") errors.push(`decide oracle must return "DECIDE" or "ESCALATE_HUMAN", got "${c.result}"`);
      if (c.result === "DECIDE") {
        const optId = typeof c.option_id === "string" ? c.option_id.trim() : "";
        if (!optId) errors.push('DECIDE result requires non-empty "option_id"');
        else if (!context.validOptionIds.includes(optId)) errors.push(`option_id "${optId}" is not in allowed options [${context.validOptionIds.join(", ")}]`);
        const hasRollback = typeof c.rollback_plan === "string" && c.rollback_plan.trim().length > 0;
        const compSummary = typeof c.compensation?.summary === "string" ? c.compensation.summary.trim() : "";
        if (!hasRollback && !compSummary) errors.push('DECIDE result requires non-empty "rollback_plan" or structured "compensation.summary"');
        if (c.compensation && c.compensation.kind === "command" && (!c.compensation.command || !c.compensation.command.trim())) {
          errors.push('compensation with kind "command" requires non-empty "command"');
        }
        if (c.compensation && c.compensation.kind === "git_revert" && c.compensation.base_sha !== undefined && c.compensation.base_sha !== null && !/^[0-9a-f]{7,40}$/i.test(c.compensation.base_sha.trim())) {
          errors.push('compensation "base_sha" must be a valid git commit SHA (7-40 hex chars)');
        }
      }
      if (c.result === "ESCALATE_HUMAN") validateOwnerQuestion(errors, c, context.validOptionIds, false);
      else if (hasOwnerQuestionFields(c)) errors.push('owner-question fields are allowed only with "ESCALATE_HUMAN"');
      break;
    case "arbitrate": {
      if (hasOwnerQuestionFields(c)) errors.push("arbitrate conclusions do not carry owner-question fields");
      if (c.result !== "RULED") errors.push(`arbitrate oracle must return "RULED", got "${c.result}"`);
      const rulings = c.rulings ?? [];
      if (rulings.length === 0) errors.push('arbitrate oracle must include non-empty "rulings" array');
      else {
        const seenIds = new Set<string>();
        for (const r of rulings) {
          if (seenIds.has(r.finding_id)) errors.push(`duplicate ruling for finding_id "${r.finding_id}" in arbitrate conclusion; each open finding must be ruled on once`);
          else seenIds.add(r.finding_id);
        }
        for (const id of context.openFindingIds) if (!seenIds.has(id)) errors.push(`missing ruling for open finding "${id}"`);
      }
      break;
    }
    default: assertNever(context, "unexpected OracleValidationContext");
  }
  return errors.length > 0 ? { ok: false, errors } : { ok: true, conclusion: c };
}

export const normalizePlanSectionHeading = (raw: string): string =>
  raw.trim().replace(/^#{1,6}\s+/, "").replace(/\s+#+$/, "").replace(/\s+/g, " ").toLowerCase();

function isClosingMarkdownFence(trimmedLine: string, ch: "`" | "~", minLen: number): boolean {
  let run = 0;
  while (run < trimmedLine.length && trimmedLine[run] === ch) run += 1;
  return run >= minLen && trimmedLine.slice(run).trim().length === 0;
}

export function parsePlanMarkdownSections(markdown: string, maxLevel = 6): readonly PlanSection[] {
  const sections: PlanSection[] = [], stack: { level: number; norm: string }[] = [], counts = new Map<string, number>();
  let fence: { char: "`" | "~"; len: number } | null = null;
  let cur: { heading: string; norm: string; pathKey: string; lines: string[] } = { heading: "(preamble)", norm: "(preamble)", pathKey: "(preamble)", lines: [] };
  const flush = (): void => {
    if (cur.heading !== "(preamble)" || cur.lines.some((l) => l.trim())) sections.push({ level: stack.at(-1)?.level ?? 0, heading: cur.heading, normalizedHeading: cur.norm, pathKey: cur.pathKey, body: cur.lines.join("\n").trim() });
  };
  for (const line of markdown.replace(/\r\n/g, "\n").split("\n")) {
    const trimmed = line.trimStart();
    if (!fence) {
      const open = /^(`{3,}|~{3,})/.exec(trimmed);
      if (open) { fence = { char: open[1]!.startsWith("~") ? "~" : "`", len: open[1]!.length }; cur.lines.push(line); continue; }
    } else {
      if (isClosingMarkdownFence(trimmed, fence.char, fence.len)) fence = null;
      cur.lines.push(line); continue;
    }
    const hm = /^(#{1,6})\s+(.+?)\s*#*$/.exec(line);
    if (hm && hm[1]!.length <= maxLevel) {
      flush();
      const level = hm[1]!.length, heading = hm[2]!.trim(), norm = normalizePlanSectionHeading(heading);
      while (stack.length > 0 && stack[stack.length - 1]!.level >= level) stack.pop();
      stack.push({ level, norm });
      const basePath = stack.map((h) => h.norm).join(" > "), count = (counts.get(basePath) ?? 0) + 1;
      counts.set(basePath, count);
      cur = { heading, norm, pathKey: count > 1 ? `${basePath}#${count}` : basePath, lines: [] };
      continue;
    }
    cur.lines.push(line);
  }
  flush();
  return sections;
}

function buildCompactSectionLineDiff(prevBody: string, currBody: string): string {
  const prev = prevBody ? prevBody.split("\n") : [], curr = currBody ? currBody.split("\n") : [];
  if (prev.length > 350 || curr.length > 350) {
    return [...prev.slice(0, 60).map((l) => `- ${l}`), ...(prev.length > 60 ? [`- ... (${prev.length - 60} more removed lines)`] : []), ...curr.slice(0, 80).map((l) => `+ ${l}`), ...(curr.length > 80 ? [`+ ... (${curr.length - 80} more added lines)`] : [])].join("\n");
  }
  const m = prev.length, n = curr.length, dp = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1));
  for (let i = m - 1; i >= 0; i--) for (let j = n - 1; j >= 0; j--) dp[i]![j] = prev[i] === curr[j] ? dp[i + 1]![j + 1]! + 1 : Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!);
  const ops: [prefix: "  " | "- " | "+ ", line: string][] = [];
  let i = 0, j = 0;
  while (i < m && j < n) { if (prev[i] === curr[j]) { ops.push(["  ", prev[i++]!]); j++; } else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) ops.push(["- ", prev[i++]!]); else ops.push(["+ ", curr[j++]!]); }
  while (i < m) ops.push(["- ", prev[i++]!]);
  while (j < n) ops.push(["+ ", curr[j++]!]);
  const keep = new Uint8Array(ops.length);
  for (let k = 0; k < ops.length; k++) if (ops[k]![0] !== "  ") for (let c = Math.max(0, k - 2); c <= Math.min(ops.length - 1, k + 2); c++) keep[c] = 1;
  const out: string[] = [];
  let skipped = false;
  for (let k = 0; k < ops.length; k++) {
    if (!keep[k]) { skipped = true; continue; }
    if (skipped && out.length > 0) out.push("  ...");
    skipped = false; out.push(`${ops[k]![0]}${ops[k]![1]}`);
  }
  return out.join("\n");
}

export function computePlanSectionDiff(prevPlan: string, currPlan: string, maxChars = 16_000): PlanSectionDiff {
  const prevSections = parsePlanMarkdownSections(prevPlan), currSections = parsePlanMarkdownSections(currPlan);
  const prevByPath = new Map(prevSections.map((s) => [s.pathKey, s])), currByPath = new Map(currSections.map((s) => [s.pathKey, s]));
  const changedHeadingKeys = new Set<string>(), unchangedCandidates = new Set<string>(), changedSectionNames: string[] = [], diffChunks: string[] = [];
  for (const curr of currSections) {
    const prev = prevByPath.get(curr.pathKey);
    if (!prev || prev.body !== curr.body) {
      changedHeadingKeys.add(curr.normalizedHeading).add(curr.pathKey); changedSectionNames.push(curr.heading);
      diffChunks.push(!prev ? `### [ADDED] ${curr.heading}\n${curr.body ? curr.body.split("\n").map((l) => `+ ${l}`).join("\n") : "+ (empty section)"}` : `### [MODIFIED] ${curr.heading}\n${buildCompactSectionLineDiff(prev.body, curr.body)}`);
    } else unchangedCandidates.add(curr.normalizedHeading).add(curr.pathKey);
  }
  for (const prev of prevSections) {
    if (currByPath.has(prev.pathKey)) continue;
    changedHeadingKeys.add(prev.normalizedHeading).add(prev.pathKey); changedSectionNames.push(`${prev.heading} (removed)`);
    diffChunks.push(`### [REMOVED] ${prev.heading}\n${prev.body ? prev.body.split("\n").slice(0, 40).map((l) => `- ${l}`).join("\n") : "- (empty section)"}`);
  }
  const rawDiff = diffChunks.join("\n\n");
  return {
    changedHeadingKeys, unchangedHeadingKeys: new Set([...unchangedCandidates].filter((k) => !changedHeadingKeys.has(k))),
    changedSectionNames, hasChanges: changedSectionNames.length > 0 || prevPlan.replace(/\r\n/g, "\n").trim() !== currPlan.replace(/\r\n/g, "\n").trim(),
    hasStructuredHeadings: currSections.filter((s) => s.heading !== "(preamble)").length >= 2,
    diffMarkdown: rawDiff.length > maxChars ? `${rawDiff.slice(0, maxChars)}\n... (truncated at ${maxChars} characters; inspect full plan file for remaining edits)` : rawDiff,
  };
}

export function enforcePlanConvergenceFreeze(conclusion: OracleConclusion, input: PlanConvergenceFreezeInput): PlanConvergenceFreezeResult {
  const rawFindings = conclusion.findings ?? [];
  if (input.round < 2 || rawFindings.length === 0) return { conclusion, downgraded: [], rekeyedIds: [] };
  const activePriorBlockerIds = new Set(input.priorOpenBlockers.filter((b) => b.severity === "blocker").map((b) => b.id));
  const reservedIds = new Set<string>([...(input.reservedFindingIds ?? []), ...input.priorNonBlockers.map((nb) => nb.id)]);
  const planDiff = input.planDiff, hasPlanDiff = planDiff === null ? true : planDiff.hasChanges, canCheck = Boolean(planDiff?.hasChanges && planDiff.hasStructuredHeadings);
  const isUnchanged = (section: string | null): boolean => {
    if (!canCheck || !planDiff || !section) return false;
    const norm = normalizePlanSectionHeading(section);
    return Boolean(norm) && !planDiff.changedHeadingKeys.has(norm) && planDiff.unchangedHeadingKeys.has(norm);
  };
  const { nextFindings, downgraded, rekeyedIds } = runConvergenceFreezeCore<OraclePlanFinding, PriorPlanFindingContext, PlanConvergenceDowngradeReason>({
    round: input.round, findings: rawFindings, activePriorBlockerIds, priorNonBlockers: input.priorNonBlockers, reservedIds,
    classifyPromoted: (f, prior) => (!hasPlanDiff || isUnchanged(f.section ?? prior.section ?? null) ? "promoted_non_blocker" : null),
    classifyNew: (f) => (!hasPlanDiff ? "no_plan_diff" : isUnchanged(f.section) ? "untouched_section" : null),
    applyDowngrade: (f, reason) => ({ ...f, severity: "major", claim: `${f.claim} [downgraded: ${PLAN_DOWNGRADE_REASON_TEXT[reason]}]` }),
    withId: (f, id) => ({ ...f, id }),
  });
  if (downgraded.length === 0 && rekeyedIds.length === 0) return { conclusion, downgraded: [], rekeyedIds: [] };
  const effectiveFindings = restoreUnresolvedBlockers(
    nextFindings, input.priorOpenBlockers, new Set(conclusion.resolved_prior_ids ?? []), null, downgraded.length > 0, true,
    (b): OraclePlanFinding => ({ id: b.id, severity: "blocker", section: b.section, claim: `${b.claim} [outstanding prior blocker not listed in resolved_prior_ids]`, acceptance_criteria: b.acceptanceCriteria ?? "Address the prior blocker in the plan.", prior_id: b.id }),
  );
  const result = conclusion.result === "ASK_OWNER" ? conclusion.result : effectiveFindings.some((f) => f.severity === "blocker") ? "REVISE" : "APPROVE";
  return { conclusion: { ...conclusion, result, findings: effectiveFindings }, downgraded, rekeyedIds };
}

export function buildOraclePlanSpec(input: OraclePlanSpecInput): string {
  const round = input.round ?? 1, maxRounds = input.planMaxRounds ?? 2;
  const lines = appendSpecMetaHeader(input.template, "## Plan Review Task", [
    `- case_id: \`${input.caseId}\``, `- round: \`${round}\` of \`${maxRounds}\``, `- repo: \`${input.repo}\` (branch \`${input.branch}\`)`,
    `- plan_path: \`${input.planPath}\``, `- plan_hash: \`${input.planHash}\``, `- conclusion_path: \`${input.conclusionPath}\``,
  ]);
  if (round >= 2) {
    lines.push("", `## Re-Review Mode (Round ${round} of ${maxRounds} — Strict Checklist)`,
      "- Verify ONLY the listed prior open blockers against their `acceptance_criteria`, the plan diff below, and any author note.",
      "- List every resolved prior blocker ID in `resolved_prior_ids`.",
      "- Do NOT re-scan untouched sections of the plan to invent new blockers.",
      "- Do NOT promote prior `major`/`minor` items to `blocker` unless the plan diff materially worsened them.",
      "- For any new regression introduced by the plan revision, set `section` to the exact modified Markdown heading text (copied verbatim from the plan) or `null` if plan-wide.",
      "- Out-of-scope new blockers targeting unchanged sections and promoted prior non-blockers are deterministically downgraded to `major` by OwlGate.",
      round >= maxRounds ? `- Note: Round ${round} is the final advisory round (\`plan_max_rounds=${maxRounds}\`); any remaining blockers will be recorded as non-blocking advisory watchpoints forwarded to \`owlgate review\`. An open owner-level question still returns \`ASK_OWNER\`; it never soft-lands.` : "");
    if (input.reservedFindingIds?.length) lines.push("", "## Reserved Finding IDs (Do Not Reuse for New Findings)", `These IDs already exist on this plan case: ${input.reservedFindingIds.map((id) => `\`${id}\``).join(", ")}. Pick a fresh ID (e.g., \`P10\`, \`P11\`) for any brand-new finding.`);
    if (input.priorFindings?.length) {
      lines.push("", "## Prior Round Open Blockers (Verify Each Item)");
      for (const f of input.priorFindings) {
        lines.push(`- [${f.id}] (${f.severity}) ${f.section ? `\`${f.section}\`` : "plan-wide"}: ${f.claim}`);
        if (f.acceptanceCriteria?.trim()) lines.push(`  - acceptance_criteria: ${f.acceptanceCriteria.trim()}`);
      }
    }
    if (input.planDiff) {
      lines.push("", "## Changed Plan Sections Since Previous Round", ...(input.planDiff.changedSectionNames.length === 0 ? ["- (no section text changes — check author note below)"] : input.planDiff.changedSectionNames.map((n) => `- \`${n}\``)));
      if (input.planDiff.diffMarkdown.trim()) appendUntrustedBlock(lines, "## Plan Diff Since Previous Round", "PLAN_DIFF", input.planDiff.diffMarkdown, "diff");
    }
  } else lines.push("", `Read the full plan document at \`${input.planPath}\` and inspect only directly relevant repository files (read-only).`);
  if (input.authorNote?.trim()) appendUntrustedBlock(lines, "## Author Response / Trade-off Note", "AUTHOR_NOTE", input.authorNote.trim());
  if (input.rubricsSection?.trim()) lines.push("", input.rubricsSection.trim());
  appendRetryErrorsSection(lines, input.retryErrors);
  appendJsonFormatSection(lines, `Write valid JSON to \`${input.conclusionPath}\`:`, {
    kind: "plan", result: "APPROVE | REVISE | ASK_OWNER",
    summary: "Concise one-sentence summary of the plan assessment",
    findings: [{ id: "P1", severity: "blocker | major | minor", section: "Exact Markdown heading text (or null if plan-wide)", claim: "Concise architectural issue or advisory note", acceptance_criteria: "Exact verifiable revision condition and all affected components (REQUIRED non-empty for blocker; null allowed for major/minor)", prior_id: null, rubric_id: null }],
    resolved_prior_ids: [],
    ...ownerQuestionExample("ASK_OWNER", [{ id: "adopt" }, { id: "reject" }]), ledger: "Responsibilities added or removed, plain text (optional)",
  }, 'Rules, in order: (1) If an owner-level question (scope change, new responsibility outside the Project Scope, cost shifted to users, low confidence, red line) is open and not settled by a `## Owner decision` section quoting the owner, `result` MUST be `"ASK_OWNER"` regardless of other findings, with `ask_owner_reason`, at least 2 `owner_options`, a `recommendation` among their ids and `if_no_decision`. (2) Otherwise `result` MUST be `"REVISE"` iff at least one finding has `severity: "blocker"`; if only `major`/`minor` or `findings` is empty, `result` MUST be `"APPROVE"`, and `owner_options` is omitted. Provide a concise one-sentence `summary` of the plan assessment (especially on clean `APPROVE` with no findings). Every `blocker` MUST provide non-empty `acceptance_criteria`. Copy the exact Markdown heading text into `section` (or `null` if plan-wide). Set `rubric_id` ONLY when a finding comes specifically from an active rubric (leave `null` for core defects).');
  return `${lines.filter((line, idx, arr) => !(line === "" && arr[idx - 1] === "")).join("\n")}\n`;
}

export function formatPlanFindingsForDisplay(
  findings: readonly OraclePlanFinding[],
  options?: { readonly softLanded?: boolean; readonly summary?: string | null; readonly notes?: readonly string[] },
): string {
  const summaryLine = typeof options?.summary === "string" && options.summary.trim() ? options.summary.trim() : null;
  const noteLines = (options?.notes ?? []).map((n) => `- ${n}`);
  if (findings.length === 0) return [...(summaryLine ? [`Summary: ${summaryLine}`] : []), ...noteLines].join("\n");
  const blockers = findings.filter((f) => f.severity === "blocker"), nonBlockers = findings.filter((f) => f.severity !== "blocker"), sections: string[] = [];
  if (summaryLine) sections.push(`Summary: ${summaryLine}`);
  const fmt = (f: OraclePlanFinding, withCriteria: boolean) => `  - [${f.id}] (${f.severity}, ${f.rubric_id ?? "core"})${f.section ? ` [${f.section}]` : ""}: ${f.claim}${withCriteria && f.acceptance_criteria?.trim() ? `\n    acceptance_criteria: ${f.acceptance_criteria.trim()}` : ""}`;
  if (blockers.length > 0) sections.push(...(sections.length > 0 ? [""] : []), options?.softLanded ? "Advisory watchpoints (unresolved at round cap — auto soft-landed; review during coding & forwarded to owlgate review):" : "Blockers (address ONLY these before re-running `owlgate oracle plan`):", ...blockers.map((f) => fmt(f, true)));
  if (nonBlockers.length > 0) sections.push(...(sections.length > 0 ? [""] : []), blockers.length > 0 && !options?.softLanded ? "Non-blocking notes (major/minor — DO NOT expand the plan to chase these; keep edits scoped to blockers):" : "Non-blocking advisory notes (major/minor — optional reference during implementation):", ...nonBlockers.map((f) => fmt(f, false)));
  if (noteLines.length > 0) sections.push("", ...noteLines);
  return sections.join("\n");
}

export function buildOracleDecideSpec(input: OracleDecideSpecInput): string {
  const lines = appendSpecMetaHeader(input.template, "## L1 Decision Request", [
    `- case_id: \`${input.caseId}\``,
    ...(input.baseSha ? [`- pre_decision_base_sha: \`${input.baseSha}\` (HEAD before any delegated change; use as \`compensation.base_sha\` for \`git_revert\`)`] : []),
    `- conclusion_path: \`${input.conclusionPath}\``, "", "### Question", input.question,
    ...(input.context ? ["", "### Context", input.context] : []), "", "### Options",
    ...input.options.map((opt) => { const d = [opt.label, opt.description].filter(Boolean).join(" — "); return `- \`${opt.id}\`${d ? `: ${d}` : ""}`; }),
  ]);
  if (input.rubricsSection?.trim()) lines.push("", input.rubricsSection.trim());
  appendRetryErrorsSection(lines, input.retryErrors);
  appendJsonFormatSection(lines, `Write valid JSON to \`${input.conclusionPath}\`:`, {
    kind: "decide", result: "DECIDE | ESCALATE_HUMAN", option_id: input.options[0]?.id ?? "opt_a",
    confidence: "high | medium | low", rationale: "One-sentence concrete engineering rationale",
    rollback_plan: "Concrete reversible rollback steps (REQUIRED and non-empty when DECIDE)",
    compensation: {
      kind: "git_revert | command | manual_steps",
      base_sha: input.baseSha ?? null,
      command: null,
      summary: "Concise description of how to undo the delegated change",
    },
    ...ownerQuestionExample("ESCALATE_HUMAN", input.options.slice(0, 2)),
  }, 'Rules: For `git_revert`, set `base_sha` to `pre_decision_base_sha` (the commit BEFORE the delegated edits). When `ESCALATE_HUMAN`, also fill `ask_owner_reason`, `recommendation`, `owner_options` (use only the option ids above) and `if_no_decision` so the owner can choose; when `DECIDE`, omit them.');
  return `${lines.join("\n")}\n`;
}

export function buildOracleArbitrateSpec(input: OracleArbitrateSpecInput): string {
  const lines = appendSpecMetaHeader(input.template, "## Arbitration Task", [
    `- oracle_case_id: \`${input.oracleCaseId}\``, `- review_case_id: \`${input.reviewCaseId}\``,
    `- base_sha: \`${input.baseSha ?? "unknown"}\``, `- head_sha: \`${input.headSha ?? "unknown"}\``,
    `- conclusion_path: \`${input.conclusionPath}\``, "", "## Open Findings to Rule On",
  ]);
  for (const f of input.findings) {
    lines.push(`- [${f.id}] (${f.severity}) \`${formatFindingLoc(f.file, f.line)}\`: ${f.claim}`);
    if (f.dispute) lines.push(`  - Author dispute: ${f.dispute}`);
  }
  if (input.diffExcerpt?.trim()) {
    appendUntrustedBlock(lines, "## Relevant Diff", "DIFF", input.diffExcerpt.length > 16_000 ? `${input.diffExcerpt.slice(0, 16_000)}\n... (truncated; run git diff for full changes)` : input.diffExcerpt, "diff");
  }
  appendRetryErrorsSection(lines, input.retryErrors);
  appendJsonFormatSection(lines, `Write valid JSON to \`${input.conclusionPath}\` with a ruling for EVERY finding ID listed above:`, {
    kind: "arbitrate", result: "RULED", rulings: input.findings.map((f) => ({ finding_id: f.id, ruling: "upheld | overruled", reason: "Concise evidence-based reason" })),
  });
  return `${lines.join("\n")}\n`;
}
